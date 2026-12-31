/* 特休未休折算兩個會多發的問題（2026-12-30 審查；紅燈：薪資金額）。
 * A：主檔「在職」還勾著、離職日在以前月份的人，到了週年結算月會冒出一列只有特休折算的薪資（還會算到離職後才開始的年度）
 *    → 離職月之後的月份不給額度、不折算（2026-11 薪資起）；離職當月照舊。
 * B：計時的工時比例只比工號，別家店同工號的另一個人的時數也算進來 → 姓名不同的列不算；同名（調店）照舊加總；姓名空白照舊。
 * 引擎＝真程式（payroll-vm），資料全部虛構（代號）；OLD＝拿掉本修正的同一份原始碼（＝疊上來之前的 #406），用來證明其他情況逐字不變。
 * 手算：正職月工資 39,000 → 時薪 39,000÷240＝162.5。
 *   H1 2023-12-15 到職、滿 2 年 10 天＝80H×162.5＝13,000（12/14 屆滿，12 月結）
 *   H2 同上、12/31 離職：80H＋新年度（滿 3 年 14 天）112H＝192H×162.5＝31,200
 *   H3 2021-02-02 到職、2027-01-28 離職：滿 5 年 15 天＝120H×162.5＝19,500，只在 2027-01 發一次
 *   H4 計時：前 11 個月每月 100H → 100÷174，滿半年 24H×100÷174＝13.79H×有效時薪 210＝2,896
 *   H5 計時混進別人 180H/月：平均 280H 封頂比例 1 → 24H×210＝5,040（多 2,144）
 *   H6 計時自己 4 個月各 100H、別人 7 個月各 20H：平均 540÷11＝49.09 → 6.77H×210＝1,422（少 1,474）
 * 計時的案例（A8、B 節）月份放在 2028 年：計時特休 2027/1/1 起算的年度才發（PAY_PT_ANNUAL_FROM），放 2026 年兩邊都是 0、驗不到東西。
 * 用法：node tests/fx1230-annual-left.test.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = require('./helpers/payroll-vm');
const NOW = fs.readFileSync(path.join(__dirname, '../apps-script/Payroll.gs'), 'utf8');
const OLD = require('./helpers/strip-fx1230-annual')(NOW);
const J = (x) => JSON.parse(JSON.stringify(x));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const KEY = 'k', ST = 'SSLGF', ST2 = 'SSLXX';
const monthsOf = (a, b) => { const o = []; let [y, m] = a.split('-').map(Number); for (;;) { const ym = y + '-' + String(m).padStart(2, '0'); o.push(ym); if (ym === b) return o; m++; if (m > 12) { m = 1; y++; } } };
const E = (id, o) => H.ftEmp(Object.assign({ emp_id: id, name: '代號' + id, health_ins: 0, store: ST }, o || {}));
const P = (id, o) => H.ptEmp(Object.assign({ emp_id: id, name: '代號' + id, health_ins: 0, labor_ins: 500, wage: 200, store: ST }, o || {}));
const PEER = () => E('B', { hire_date: '2022-03-01' });
function env(master, o) {
  o = o || {};
  const data = { master: J(master), holiday: monthsOf('2025-06', '2028-12').map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' })), config: [], run: J(o.run || []), item: J(o.item || []), input: J(o.input || []), bonus: [], audit: [],
    leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
    store: [ST, ST2].map((c, i) => ({ code: c, name: '店' + i + '（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' })) };
  const clock = {};
  [ST, ST2].forEach((c) => { clock[c] = { roster: master.filter((m) => m.store === c).map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: [], events: [], leave: [], requests: [] }; });
  const s = H.load({ data, clock, today: o.today || '2028-06-05', payrollSrc: o.src || NOW });
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY, store: ST }, body)));
  s.calc = (ym) => s.post('handlePayrollCalc', { ym });
  s.lock = (ym) => s.post('handlePayrollFinalize', { ym, lock: true, operator: 'QA' });
  return s;
}
const rowOf = (res, id) => (res.results || []).find((x) => String(x.emp_id) === id) || null;
const payOf = (row) => { if (!row) return null; const it = row.earn.find((i) => i.item_key === 'annual_payout'); return it ? [Number(it.qty), Number(it.amount)] : [0, 0]; };
/** 新舊各算一次：[新的折算（null＝沒有這一列）, 舊的折算, 新舊整包逐字相同？] */
const both = (emp, ym, o) => { const f = (src) => env([emp, PEER()], Object.assign({ src }, o || {})).calc(ym); const a = f(NOW), b = f(OLD); return [payOf(rowOf(a, 'X')), payOf(rowOf(b, 'X')), JSON.stringify(a.results) === JSON.stringify(b.results)]; };
const X = (o) => E('X', Object.assign({ hire_date: '2023-12-15' }, o || {}));

eq('0 本修正有裝上（NOW 與 OLD 不同）', NOW !== OLD, true);

console.log('\n══ A 離職日與計算月的關係 ══');
eq('A1 10/31 離職、主檔還勾在職，算 12 月（離職月之後）→ 沒有這一列（原本 80H＝13,000）', both(X({ leave_date: '2026-10-31' }), '2026-12'), [null, [80, 13000], false]);
eq('A2 還沒到離職月：2027-01-05 才離職，12 月週年結算照發 80H＝13,000、整包不變', both(X({ leave_date: '2027-01-05' }), '2026-12'), [[80, 13000], [80, 13000], true]);
eq('A3 離職當月（12/10，未到週年）：80H＝13,000、整包不變', both(X({ leave_date: '2026-12-10' }), '2026-12'), [[80, 13000], [80, 13000], true]);
eq('A3b 離職當月（12/31，剛過週年）：80＋112＝192H＝31,200、整包不變', both(X({ leave_date: '2026-12-31' }), '2026-12'), [[192, 31200], [192, 31200], true]);
eq('A3c 離職當月 1 號（12/01）：照發 80H、整包不變', both(X({ leave_date: '2026-12-01' }), '2026-12'), [[80, 13000], [80, 13000], true]);
eq('A3d 離職日是前一個月最後一天（11/30）→ 12 月沒有；11 月（離職當月）照發 80H、整包不變', [both(X({ leave_date: '2026-11-30' }), '2026-12')[0], both(X({ leave_date: '2026-11-30' }), '2026-11')], [null, [[80, 13000], [80, 13000], true]]);
eq('A4 復職（離職日清空）→ 照發 80H、整包不變', both(X({ leave_date: '' }), '2026-12'), [[80, 13000], [80, 13000], true]);
['2026/10/31', '2026-13-45', '2026-02-31', '115-10-31', '已離職'].forEach((d) => eq('A5 離職日不是真實日期（' + d + '）＝當沒填：照舊、整包不變', both(X({ leave_date: d }), '2026-12').slice(2), [true]));
// 2026-12-31 外部審查：前 10 個字剛好是真實日期、後面多了字的也不算（原本被截成 10/31，80H＝13,000 整列不見）
['2026-10-310', '2026-10-31x', '2026-10-31 改', '2026-10-31T00:00:00', '2026-10-30T16:00:00.000Z', '2026-10-3', '20261031'].forEach((d) => eq('A5c 離職日多打或少打字（' + d + '）＝當沒填：照發 80H＝13,000、整包不變', both(X({ leave_date: d }), '2026-12'), [[80, 13000], [80, 13000], true]));
eq('A5d 前後有空白的 2026-10-31 是真實日期 → 沒有這一列', both(X({ leave_date: ' 2026-10-31 ' }), '2026-12')[0], null);
{ // 試算表把日期存成 Date 物件：照樣認得（vm 裡的 Date 才會被認成 Date）
  const s = env([X(), PEER()]), gone = (d, ym) => vm.runInContext(`payAnnualGone_({ leave_date: ${d} }, '${ym}')`, s);
  eq('A5e Date 物件：10/31 → 12 月算已離職、10 月當月不算；壞掉的 Date、空白、null 不算', [gone('new Date(2026, 9, 31)', '2026-12'), gone('new Date(2026, 11, 31)', '2026-12'), gone('new Date(NaN)', '2026-12'), gone("''", '2026-12'), gone('null', '2026-12')], [true, false, false, false, false]);
}
eq('A5b 其中 2026/10/31（斜線）照舊發 80H', both(X({ leave_date: '2026/10/31' }), '2026-12')[0], [80, 13000]);
eq('A6 主檔已停用、10/31 離職 → 本來就沒有這一列、整包不變', both(X({ active: 'false', leave_date: '2026-10-31' }), '2026-12'), [null, null, true]);
eq('A6b 主檔已停用、12/10 離職 → 離職當月照發 80H、整包不變', both(X({ active: 'false', leave_date: '2026-12-10' }), '2026-12'), [[80, 13000], [80, 13000], true]);
eq('A7 做不到 3 個月（2026-01-05～03-31）、2027-01 → 沒有（原本把離職後才滿的半年期 24H＝3,900 發出去）', both(E('X', { hire_date: '2026-01-05', leave_date: '2026-03-31' }), '2027-01'), [null, [24, 3900], false]);
{
  const run = monthsOf('2028-01', '2028-09').map((ym) => ({ ym, emp_id: 'X', name: '代號X', store: ST, status: 'final', net: 1, total_hours: 120, support_hours: 0, is_full_time: 'false' }));
  const r = both(P('X', { hire_date: '2026-12-10', leave_date: '2028-09-30' }), '2028-12', { run });
  eq('A8 計時同一套：9/30 離職、算 12 月 → 沒有這一列（原本 56H×120÷174＝38.62H）', [r[0], r[1][0]], [null, 38.62]);
}
eq('A9 離職後月份還有別的資料（手動工時 8H）→ 那一列照樣有、只是沒有特休折算', both(X({ leave_date: '2026-10-31' }), '2026-12', { input: [{ ym: '2026-12', emp_id: 'X', store: ST, hours: 8, extra_ot: 0, deduct_days: 0, support: '[]', hours_manual: '1' }] }).slice(0, 2), [[0, 0], [80, 13000]]);
eq('A10 2026-10 以前的月份不變（離職結算 2026-11 才有）：2023-10-15 到職、8/31 離職，算 10 月照舊、整包不變', both(E('X', { hire_date: '2023-10-15', leave_date: '2026-08-31' }), '2026-10'), [[80, 13000], [80, 13000], true]);
{
  const s = env([X({ leave_date: '2026-10-31' }), PEER()]);
  eq('A11 額度：離職月之後 payAnnualInfo 回 null；同店在職的人照舊', [J(s.call('payAnnualInfo', '2026-12', ST)).X, J(s.call('payAnnualInfo', '2026-12', ST)).B.days], [null, 14]);
}
{ // H3：逐月重算→鎖定
  const go = (src) => { const s = env([E('X', { hire_date: '2021-02-02', leave_date: '2027-01-28' }), PEER()], { src }); monthsOf('2026-12', '2028-03').forEach((ym) => { s.calc(ym); s.lock(ym); }); return s.__DATA.item.filter((i) => i.emp_id === 'X' && i.item_key === 'annual_payout').map((i) => [i.ym, Number(i.qty), Number(i.amount)]); };
  eq('A12 逐月重算＋鎖定 2026-12～2028-03：只在離職當月發一次 120H＝19,500（原本 2028-02 又發一次）', [go(NOW), go(OLD).map((x) => x[0])], [[['2027-01', 120, 19500]], ['2027-01', '2028-02']]);
}
{ // 已知限制，寫成測試免得以後誤以為有補：離職月已鎖才補離職日 → 之後月份不會自動補，要解鎖離職月重算
  const s = env([X(), PEER()]);
  s.calc('2026-11'); s.lock('2026-11');
  s.__DATA.master.find((m) => m.emp_id === 'X').leave_date = '2026-11-10'; s.call('payInvalidate', 'master');
  const dec = payOf(rowOf(s.calc('2026-12'), 'X'));
  const u = s.post('handlePayrollFinalize', { ym: '2026-11', lock: false, operator: 'QA', reason: '補離職日' });
  eq('A13 11 月鎖了才補 11/10 離職：12 月不發；解鎖 11 月重算 → 80H＝13,000', [dec, u.ok, payOf(rowOf(s.calc('2026-11'), 'X'))], [null, true, [80, 13000]]);
}

console.log('\n══ 已鎖月份與舊草稿 ══');
{
  const old = env([X({ leave_date: '2026-10-31' }), PEER()], { src: OLD });
  old.calc('2026-12');
  const draft = J({ run: old.__DATA.run, item: old.__DATA.item });
  eq('K0 前提：舊版草稿裡有那一列 13,000', draft.item.filter((i) => i.emp_id === 'X' && i.item_key === 'annual_payout').map((i) => Number(i.amount)), [13000]);
  const lk = old.lock('2026-12');
  const locked = J({ run: old.__DATA.run, item: old.__DATA.item });
  const s = env([X({ leave_date: '2026-10-31' }), PEER()], locked), snap = () => JSON.stringify([s.__DATA.run, s.__DATA.item].map((t) => t.filter((x) => x.ym === '2026-12'))), before = snap();
  const c = s.calc('2026-12');
  const m = s.post('handlePayrollMonth', { ym: '2026-12' });
  s.call('payAsOfDaily');
  eq('K1 已鎖定的月份：重算被擋（locked）、開頁與每日重算之後 run／item 一個字都沒變、開頁仍顯示鎖定當時的 13,000',
    [lk.ok, c.ok, c.error, snap() === before, m.run.status, payOf(rowOf(m.run, 'X'))], [true, false, 'locked', true, 'final', [80, 13000]]);
  const cnt = (d) => [d.__DATA.run, d.__DATA.item].map((t) => t.filter((r) => r.emp_id === 'X' && r.ym === '2026-12').length);
  const d = env([X({ leave_date: '2026-10-31' }), PEER()], draft);
  const c2 = d.calc('2026-12'), L2 = d.lock('2026-12');
  eq('K2 換版前算好的草稿：重新計算後那一列（含明細）消失、鎖得下去', [c2.ok, L2.ok, cnt(d)], [true, true, [0, 0]]);
  /* 既有規則（payLockStale_：草稿有、現在算不到的人不算差異）：沒重新計算就直接鎖，舊草稿那一列照樣鎖進去 → 換版後一定要先重新計算再鎖。
     寫在這裡是提醒；哪天鎖定比對改成會擋，這條跟著改。 */
  const g = env([X({ leave_date: '2026-10-31' }), PEER()], draft);
  eq('K3 已知限制：換版後沒有重新計算就直接鎖 → 舊草稿那一列仍會鎖進去', [g.lock('2026-12').ok, cnt(g)[0]], [true, 1]);
}

console.log('\n══ B 計時工時比例認人 ══');
{
  const MS = monthsOf('2028-01', '2028-11');
  const R = (ym, h, nm, st, sup) => ({ ym, emp_id: 'X', name: nm, store: st || ST, status: 'final', net: 1, total_hours: h, support_hours: sup || 0, is_full_time: 'false' });
  const me = (o) => P('X', Object.assign({ hire_date: '2027-12-15' }, o || {}));
  const own = MS.map((m) => R(m, 100, '代號X'));
  const t = (run, o) => both(me(o), '2028-12', { run });
  eq('B1 只有自己：13.79H＝2,896、整包不變', t(own), [[13.79, 2896], [13.79, 2896], true]);
  eq('B2 別家店同工號、姓名不同（180H／月）→ 不算：2,896（原本 24H＝5,040）', t(own.concat(MS.map((m) => R(m, 180, '別人', ST2)))).slice(0, 2), [[13.79, 2896], [24, 5040]]);
  eq('B3 別人的時數比較少、又補到自己沒有的月份 → 修完會變多：2,896（原本 1,422）', t(own.slice(7).concat(MS.slice(0, 7).map((m) => R(m, 20, '別人', ST2)))).slice(0, 2), [[13.79, 2896], [6.77, 1422]]);
  eq('B4 同工號同姓名（調店：前 6 個月在別家、後 5 個月本店）→ 照舊加總、整包不變', t(MS.map((m, i) => R(m, 100, '代號X', i < 6 ? ST2 : ST))), [[13.79, 2896], [13.79, 2896], true]);
  eq('B4b 同一個月兩家店各 60／40H、同名 → 加成 100H、整包不變', t(MS.map((m) => R(m, 60, '代號X')).concat(MS.map((m) => R(m, 40, '代號X', ST2)))), [[13.79, 2896], [13.79, 2896], true]);
  eq('B5 姓名只差空白、全形半形 → 同一人、整包不變', t(MS.map((m, i) => R(m, 100, i % 2 ? '代號 Ｘ' : ' 代號X ', ST2))), [[13.79, 2896], [13.79, 2896], true]);
  eq('B6 別家店的列姓名空白 → 認不出來，照舊算進來、整包不變', t(own.concat(MS.map((m) => R(m, 180, '', ST2)))), [[24, 5040], [24, 5040], true]);
  eq('B7 主檔本人姓名空白 → 照舊、整包不變', t(own.concat(MS.map((m) => R(m, 180, '別人', ST2))), { name: '' }), [[24, 5040], [24, 5040], true]);
  eq('B8 已知限制：本人在主檔改過姓名、結算過的月份全是舊名 → 比例變 0、不折算，那一列照舊有（原本 2,896）', t(MS.map((m) => R(m, 100, '舊名'))).slice(0, 2), [[0, 0], [13.79, 2896]]);
  eq('B9 正職不受影響（比例固定 1）、整包不變', both(E('X', { hire_date: '2027-12-15' }), '2028-12', { run: MS.map((m) => R(m, 180, '別人', ST2)) }), [[24, 3900], [24, 3900], true]);
  // 沒有年度標記的舊紀錄分界（payAnnualOldSplit_）照原本的比例算（只比工號），「發過沒有」跟改動前一樣；新的比例只管發幾小時（2026-12-31 外部審查）：2027-06-15 到職、2028-12-20 離職；2028-06 舊紀錄 20H
  // 原本的比例 (100＋180)÷174 封頂 1 → 分界 24H，20H 沒超過＝上一年度的結算 → 新年度照發（原本就這樣認）；發的時數只看本人：56×100÷174＝32.18H×210＝6,758（原本 56H）
  const it = [{ ym: '2028-06', emp_id: 'X', item_type: 'earning', item_key: 'annual_payout', item_label: '特休未休折算', qty: 20, rate: 210, amount: 4200, source: 'auto', memo: '', store: ST }];
  const ms2 = monthsOf('2027-07', '2028-11'), run2 = ms2.map((m) => Object.assign(R(m, 100, '代號X'), { ratio: 1 })).concat(ms2.map((m) => R(m, 180, '別人', ST2)));
  const r = both(me({ hire_date: '2027-06-15', leave_date: '2028-12-20' }), '2028-12', { run: run2, item: it });
  eq('B10 舊紀錄認法跟原本一樣、發的時數只看本人 → 32.18H＝6,758（原本 56H）', [r[0], r[1][0]], [[32.18, 6758], 56]);
}

console.log(fail ? `\n❌ ${fail} 項失敗（通過 ${pass}）` : `\n✅ 離職後不折算＋計時比例認人全部正確 (${pass}/${pass})`);
process.exit(fail ? 1 : 0);
