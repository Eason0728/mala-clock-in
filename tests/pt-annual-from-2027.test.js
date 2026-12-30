/* 計時同仁特休 2027/1/1 起依到職週年發放、不回溯（主管 2026-12-30；紅燈：薪資金額）。
 * 規則（白話）：
 *   ① 計時同仁的特休年度，起算日早於 2027-01-01 的那一期視為沒有：不給額度、不顯示、不折代金（週年到期與離職都不折）。
 *   ② 起算日 2027-01-01 以後的那一期照原本算法：年資級距（含滿 6 個月 3 天）× 8H × 工時比例（前面月份平均工時 ÷ 174）。
 *   ③ 新規則從計算月份 2026-12 起；2026-11 以前的薪資（解鎖重算也一樣）照改動前逐欄不變，不追回已發的。
 *      同仁看得到的剩餘特休（我的薪資、班表）不分查哪個月都照新規則＝不顯示。④ 正職完全不變。⑤ 已核准的計時特休假照給薪（pt_annual），不看額度。
 *   ⑥ 計時 2027/1/1 起送的特休單：請假日期早於第一個可發放年度的起算日 → 擋（同仁送單、主管代開、主管核准同一套）；
 *      2026/12/31 以前送的照舊看滿六個月那天，之後才核准也一樣。
 * 手算（虛構同仁；時薪 200、滿勤／年資加給 0、每月 87H → 比例 87÷174＝0.5；之前每個月都有薪資列）：
 *   H1 到職 2026-04-30：滿半年那期 2026-10-30 起 → 沒有；滿 1 年 2027-04-30 起 7 天×8×0.5＝28H；2028-04 到期折 28×200＝5,600
 *   H2 同 H1、2027-02-15 離職：0 元。2027-04-29 離職：0 元。2027-04-30 離職（剛好滿 1 年那天）：28H＝5,600
 *   H3 到職 2026-08-15：滿半年 2027-02-15 起 3 天×8×0.5＝12H；2027-08 到期折 12×200＝2,400
 *   H4 到職 2024-03-10：2027-01／02 沒有；2027-03-10 滿 3 年 14 天×8×0.5＝56H；2027-03 不折舊的那期
 *   H5 邊界：到職 2026-07-01 → 滿半年剛好 2027-01-01＝有（12H）；到職 2026-06-30 → 2026-12-30＝沒有，要等 2027-06-30（28H）
 *   H6 到職 2026-01-01：2026-12-31 到期那期不折（0 元）；2027-01-01 起 28H
 *   H7 進位：每月 100H、到職 2026-08-15、2027-03-20 離職：24×100÷174＝13.7931 → 13.79H×200＝2,758；再休 0.25H → 13.54H＝2,708
 *   （H7 與「讀不到薪資列」原本在 fx1223-pay1 B2-1／B2-2、fx1223-pay1-r7 B2 用 2026 年的計時資料守；那些年度現在沒有特休，改在這裡用 2027 年的資料守）
 * 用法：node tests/pt-annual-from-2027.test.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = require('./helpers/payroll-vm');
const GS = require('./helpers/gs-sandbox');
const NOW = fs.readFileSync(path.join(__dirname, '../apps-script/Payroll.gs'), 'utf8');
const OLD = require('./helpers/strip-pt-annual-2027')(NOW);   // 改動前的寫法
const J = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const KEY = 'k', ST = 'SSLGF';
const monthsOf = (a, b) => { const o = []; let [y, m] = a.split('-').map(Number); for (;;) { const ym = y + '-' + String(m).padStart(2, '0'); o.push(ym); if (ym === b) return o; m++; if (m > 12) { m = 1; y++; } } };
const HOL = monthsOf('2025-06', '2029-01').map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' }));
const PT = (o) => H.ptEmp(Object.assign({ emp_id: 'T1', name: '代號T1', store: ST, labor_ins: 500, health_ins: 0, wage: 200 }, o || {}));
const FT = (o) => H.ftEmp(Object.assign({ emp_id: 'T1', name: '代號T1', store: ST, health_ins: 0 }, o || {}));
const HIST = (h) => monthsOf('2025-06', '2028-12').map((ym) => ({ ym, emp_id: 'T1', name: '代號T1', store: ST, status: 'final', net: 1, total_hours: h, support_hours: 0, is_full_time: false }));
function env(emp, ym, o) {
  o = o || {};
  const data = { master: [emp], holiday: HOL, config: [{ key: 'pt_attend_plus', value: 0, note: '', store: '' }, { key: 'pt_tenure_plus', value: 0, note: '', store: '' }],
    run: HIST(o.h || 87).filter((r) => r.ym < ym || (o.locked || []).indexOf(r.ym) >= 0), item: o.item || [], input: o.input || [], bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
    store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] };
  const clock = { [ST]: { roster: [{ emp_id: 'T1', name: '代號T1', active: true }], approved: [], events: [], leave: o.leave || [], requests: [], managers: [{ key: 'MK', active: 'true' }] } };
  const s = H.load({ data, clock, today: ym + '-28', payrollSrc: o.src });
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
  return s;
}
const info = (s, ym) => J(s.call('payAnnualInfo', ym, ST).T1);
const calc = (s, ym) => { const c = J(s.call('handlePayrollCalc', { admin_key: KEY, ym, store: ST, dry_run: true })); if (!c.ok) throw new Error(ym + ' 計算失敗：' + JSON.stringify(c).slice(0, 200)); return c; };
const itemOf = (c, key) => { const r = (c.results || []).find((x) => x.emp_id === 'T1'); const it = r && r.earn.find((i) => i.item_key === key); return it ? [it.qty, it.amount] : [0, 0]; };
/** [[起算日, 天數, 額度H, 剩餘H]（沒有特休＝null）, 這個月折算 [時數, 金額]] */
function look(emp, ym, o) {
  const s = env(emp, ym, o), a = info(s, ym);
  return [a && [a.ps, a.days, a.quota_h, a.left_h], itemOf(calc(s, ym), 'annual_payout')];
}
const NONE = [null, [0, 0]];
const lv = (d, h) => ({ '日期': d, '姓名': '代號T1', '假別': '特休假', '時數': h });

console.log('══ 一、主管的例子：到職 2026-04-30 ══');
{
  const e = (ld) => PT({ hire_date: '2026-04-30', leave_date: ld || '' });
  ['2026-12', '2027-01', '2027-02', '2027-03'].forEach((ym) => eq('1-1 ' + ym + '：不顯示、不折代金', look(e(), ym), NONE));
  eq('1-2 改動前 2026-12 有 12H（對照：這次真的改到）', look(e(), '2026-12', { src: OLD }), [['2026-10-30', 3, 12, 12], [0, 0]]);
  eq('1-3 2027-04：滿 1 年那期 2027-04-30 起 28H；10/30 那期到期不折', look(e(), '2027-04'), [['2027-04-30', 7, 28, 28], [0, 0]]);
  eq('1-4 改動前 2027-04 會折 12H＝2,400（對照）', look(e(), '2027-04', { src: OLD })[1], [12, 2400]);
  eq('1-5 2027-05：28H', look(e(), '2027-05'), [['2027-04-30', 7, 28, 28], [0, 0]]);
  eq('1-6 2028-04：第一個可發放年度到期，照常折 28H＝5,600；新年度滿 2 年 10 天 40H', look(e(), '2028-04'), [['2028-04-30', 10, 40, 40], [28, 5600]]);
  ['2026-12-01', '2026-12-31', '2027-02-15', '2027-04-29'].forEach((d) => eq('1-7 ' + d + ' 離職：離職月不折代金', look(e(d), d.slice(0, 7)), NONE));
  eq('1-8 改動前 2027-02-15 離職會折 12H＝2,400（對照）', look(e('2027-02-15'), '2027-02', { src: OLD })[1], [12, 2400]);
  eq('1-9 2027-04-30 離職（剛好滿 1 年那天）：只折新年度 28H＝5,600', look(e('2027-04-30'), '2027-04')[1], [28, 5600]);
  eq('1-10 2027-06-30 離職、已休 8H：20H＝4,000', look(e('2027-06-30'), '2027-06', { leave: [lv('2027-05-10', 8)] })[1], [20, 4000]);
}

console.log('\n══ 二、滿 6 個月那一級保留：到職 2026-08-15 ══');
{
  const e = PT({ hire_date: '2026-08-15' });
  eq('2-1 2027-01 還沒到、不顯示', look(e, '2027-01'), NONE);
  eq('2-2 2027-02-15 起 12H', look(e, '2027-02'), [['2027-02-15', 3, 12, 12], [0, 0]]);
  eq('2-3 2027-08 到期折 12H＝2,400、新年度 28H', look(e, '2027-08'), [['2027-08-15', 7, 28, 28], [12, 2400]]);
}

console.log('\n══ 三、老同仁與日期邊界 ══');
{
  const o4 = PT({ hire_date: '2024-03-10' });
  ['2026-12', '2027-01', '2027-02'].forEach((ym) => eq('3-1 到職 2024-03-10：' + ym + ' 沒有', look(o4, ym), NONE));
  eq('3-2 2027-03-10 起滿 3 年 14 天 56H；3/9 到期的舊年度不折', look(o4, '2027-03'), [['2027-03-10', 14, 56, 56], [0, 0]]);
  eq('3-3 到職 2026-07-01：滿半年剛好 2027-01-01 → 有 12H', look(PT({ hire_date: '2026-07-01' }), '2027-01'), [['2027-01-01', 3, 12, 12], [0, 0]]);
  eq('3-4 到職 2026-06-30：滿半年 2026-12-30 → 2027-01 沒有', look(PT({ hire_date: '2026-06-30' }), '2027-01'), NONE);
  eq('3-5 同上：2027-06-30 起 28H、不折', look(PT({ hire_date: '2026-06-30' }), '2027-06'), [['2027-06-30', 7, 28, 28], [0, 0]]);
  eq('3-6 到職 2026-01-01：2026-12 到期那期不折', look(PT({ hire_date: '2026-01-01' }), '2026-12'), NONE);
  eq('3-7 同上：2027-01-01 起 28H', look(PT({ hire_date: '2026-01-01' }), '2027-01'), [['2027-01-01', 7, 28, 28], [0, 0]]);
  eq('3-8 沒投保：起算日到了也沒有（原規則不變）', look(PT({ hire_date: '2026-04-30', labor_ins: 0 }), '2027-05'), NONE);
  eq('3-9 到職日空白：沒有', look(PT({ hire_date: '' }), '2027-05'), NONE);
  // 第一個可發放年度之前沒有舊年度可收 → 起算月的手動特休整筆算這一期（同 annual-first-period 的規則）
  const a = info(env(PT({ hire_date: '2026-04-30' }), '2027-05', { input: [{ ym: '2027-04', emp_id: 'T1', store: ST, hours: 87, annual_h: 4, support: '[]', hours_manual: '1' }] }), '2027-05');
  eq('3-10 2027-04 手動列休 4H：算進 2027-04-30 起那期，已用 4、剩 24', [a.used_h, a.left_h], [4, 24]);
}

console.log('\n══ 四、進位、讀不到薪資列、已核准的計時特休照給薪 ══');
{
  const e = PT({ hire_date: '2026-08-15', leave_date: '2027-03-20' });
  eq('4-1 24×100÷174＝13.7931 → 折 13.79H＝2,758；畫面 13.8', look(e, '2027-03', { h: 100 }), [['2027-02-15', 3, 13.8, 13.8], [13.79, 2758]]);
  eq('4-2 再休 0.25H → 13.54H＝2,708', look(e, '2027-03', { h: 100, leave: [lv('2027-03-16', 0.25)] })[1], [13.54, 2708]);
  ['first', 'all'].forEach((mode) => {
    const s = env(e, '2027-03');
    vm.runInContext(`var __pr0 = payRead, __F = false, __N = 0, __ai0 = payAnnualInfo;
      payRead = function (k) { if (__F && k === 'run') { __N++; if (${mode === 'all'} || __N === 1) throw new Error('讀不到'); } return __pr0(k); };
      payAnnualInfo = function () { __F = true; __N = 0; payInvalidate('run'); try { return __ai0.apply(this, arguments); } finally { __F = false; } };`, s);
    const c = calc(s, '2027-03'), r = c.results.find((x) => x.emp_id === 'T1');
    eq('4-3 讀不到薪資列（' + mode + '）：計時離職 0 元＋提醒', [itemOf(c, 'annual_payout'), /讀不到已發的折算紀錄/.test(r.annual_check || '')], [[0, 0], true]);
  });
  const inp = (ym) => [{ ym, emp_id: 'T1', store: ST, hours: 80, extra_ot: 0, annual_h: 8, deduct_days: 0, support: '[]', hours_manual: '1' }];
  ['2026-12', '2027-01'].forEach((ym) => eq('4-4 ' + ym + ' 沒有額度，但已核准的特休 8H 照給 1,600（改動前後相同）',
    [NOW, OLD].map((src) => itemOf(calc(env(PT({ hire_date: '2026-04-30' }), ym, { input: inp(ym), src }), ym), 'pt_annual')), [[8, 1600], [8, 1600]]));
}

console.log('\n══ 五、顯示：班表剩餘特休、同仁薪資單 ══');
{
  const e = PT({ hire_date: '2026-04-30' });
  const left = (ym) => J(env(e, ym).call('handlePayrollAnnualLeft', { mgr_key: 'MK', store: ST, ym })).annual;
  eq('5-1 payroll_annual_left：2026-12、2027-03 null，2027-05 有 28H', [left('2026-12'), left('2027-03'), left('2027-05').T1.left_h], [{ T1: null }, { T1: null }, 28]);
  const slip = (ym) => J(env(e, ym).call('payMyPayslipFor_', { emp_id: 'T1', name: '代號T1' }, ST, ym)).annual;
  eq('5-2 我的薪資：2026-12 annual null（畫面整行不畫），2027-05 剩 28H', [slip('2026-12'), slip('2027-05').left_h], [null, 28]);
}

console.log('\n══ 六、正職逐欄不變；計時只少掉 2027/1/1 以前起算的年度（掃描） ══');
{
  const hires = []; for (let t = Date.UTC(2022, 0, 1); t < Date.UTC(2027, 5, 1); t += 23 * 86400000) hires.push(new Date(t).toISOString().slice(0, 10));
  hires.push('2026-04-30', '2026-08-15', '2024-03-10', '2026-08-31', '2026-06-30', '2026-07-01', '2026-01-01', '2024-02-29');
  const yms = monthsOf('2026-05', '2028-06'), FROM = '2027-01-01';
  let nFt = 0, badFt = 0, nPt = 0, cut = 0, kept = 0, early = 0; const badPt = [];
  const sN = env(PT(), '2028-12'), sO = env(PT(), '2028-12', { src: OLD });
  const run = (s, m, ym) => { s.__DATA.master = [m]; return info(s, ym); };
  hires.forEach((hd, i) => yms.forEach((ym, k) => {
    const ld = (i + k) % 3 === 0 ? ym + '-' + String(1 + (i * 7 + k) % 28).padStart(2, '0') : '';
    const f = FT({ hire_date: hd, leave_date: ld }), p = PT({ hire_date: hd, leave_date: ld });
    nFt++; if (JSON.stringify(run(sN, f, ym)) !== JSON.stringify(run(sO, f, ym))) badFt++;
    const a = run(sN, p, ym), b = run(sO, p, ym); nPt++;
    let ok;
    if (ym < '2026-12') { ok = JSON.stringify(a) === JSON.stringify(b); if (b) early++; }   // 2026-11 以前：逐字不變
    else if (!a) { ok = !b || !b.ps || b.ps < FROM; if (b && b.ps) cut++; }
    else {
      kept++;
      const pick = (x) => [x.days, x.quota_h, x.used_h, x.left_h, x.ps, x.pe];
      const all = (b && b.payout_ps) || [], keep = all.filter((x) => x >= FROM);
      ok = !!b && a.ps >= FROM && JSON.stringify(pick(a)) === JSON.stringify(pick(b));
      if (ok && keep.length === all.length) ok = JSON.stringify(a) === JSON.stringify(b);   // 沒牽涉到舊年度＝整筆相同
      else if (ok) ok = ld ? JSON.stringify(a.payout_ps) === JSON.stringify([a.ps]) : a.payout_ym > ym;   // 舊年度到期：離職只折新年度、沒離職這個月不折
    }
    if (!ok) badPt.push([hd, ym, ld, a, b]);
  }));
  eq('6-1 正職 ' + nFt + ' 組（到職日×月份×離職日）payAnnualInfo 跟改動前逐字相同', badFt, 0);
  eq('6-2 計時 ' + nPt + ' 組：拿掉的都是 2027/1/1 以前起算的年度，其餘照改動前', [badPt.length, badPt.slice(0, 2)], [0, []]);
  eq('6-3 掃描真的掃到三種（拿掉、保留都超過 200 組；2026-11 以前有特休的超過 50 組）', [cut > 200, kept > 200, early > 50], [true, true, true]);
  /* 同一組人加上「第一個可發放年度起算月已鎖的折算明細」（Codex 第 1 輪）：認已發的結果要跟改動前逐字相同（不牽涉不發放的舊年度到期的月份） */
  const nx = (y, n) => { const d = new Date(Date.UTC(+y.slice(0, 4), +y.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const HISTORY = { 手動無標記: (f, q) => ['manual', q, ''], 自動無標記: (f, q) => ['auto', q, ''], 自動無標記大筆: () => ['auto', 60, ''], 標這一年: (f, q) => ['auto', q, '特休年度起算日 ' + f], 標上一年: (f, q, p) => ['auto', q, '特休年度起算日 ' + p], 標兩年: (f, q, p) => ['auto', q, '特休年度起算日 ' + p + '、' + f] };
  const badH = []; let nH = 0, paid = 0, again = 0;
  const prevOf = (s, f) => { const q = J(s.call('payAnnualQuota', s.__DATA.master[0].hire_date, nx(f.slice(0, 7), -1))); return q && q.ps ? q.ps : ''; };
  hires.filter((x, i) => i % 3 === 0 || x >= '2026-01-01').forEach((hd) => [1, 2, 7].forEach((k) => Object.keys(HISTORY).forEach((h) => {
    const f = sN.call('payAnnualFirstPs_', hd, true), ym = nx(f.slice(0, 7), k); if (ym > '2028-06') return;
    const m = PT({ hire_date: hd, leave_date: ym + '-28' }); sN.__DATA.master = [m];
    const pv = prevOf(sN, f); if (/上一年|兩年/.test(h) && !pv) return;
    const v = HISTORY[h](f, 12, pv), it = { ym: f.slice(0, 7), store: ST, emp_id: 'T1', item_key: 'annual_payout', source: v[0], qty: v[1], amount: v[1] * 200, memo: v[2] };
    const g = (s) => { s.__DATA.item = [it]; const x = run(s, m, ym); s.__DATA.item = []; return x; };
    const a = g(sN), b = g(sO); nH++; if (a.payout_paid_ym) paid++; else if (a.payout_h > 0) again++;
    if (JSON.stringify(a) !== JSON.stringify(b)) badH.push([hd, ym, h, a, b]);
  })));
  eq('6-5 起算月已有折算明細、之後離職 ' + nH + ' 組：跟改動前逐字相同', [badH.length, badH.slice(0, 1)], [0, []]);
  eq('6-6 「已發過」與「照發」兩種都掃到 50 組以上', [paid > 50, again > 50], [true, true]);
  const diff = []; let n = 0;
  ['2026-04-30', '2026-08-15', '2024-03-10', '2026-01-01'].forEach((hd) => ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-08'].forEach((ym) => ['', ym + '-20'].forEach((ld) => {
    const f = FT({ hire_date: hd, leave_date: ld }), g = (src) => JSON.stringify(calc(env(f, ym, { src }), ym).results);
    n++; if (g(NOW) !== g(OLD)) diff.push([hd, ym, ld]);
  })));
  eq('6-4 正職整條薪資計算 ' + n + ' 組跟改動前逐字相同', diff, []);
}

console.log('\n══ 七、可以請特休的第一天（薪資端） ══');
{
  const from = (o) => { const s = env(PT(o), '2026-12'); return [s.call('payAnnualFromOf_', ST, 'T1'), s.call('payAnnualPtHalfOf_', ST, 'T1')]; };
  eq('7-1 計時 2026-04-30 → 2027-04-30（滿六個月 2026-10-30 另放）', from({ hire_date: '2026-04-30' }), ['2027-04-30', '2026-10-30']);
  eq('7-2 計時各到職日', ['2026-08-15', '2024-03-10', '2026-07-01', '2026-06-30', '2026-08-31'].map((h) => from({ hire_date: h })[0]), ['2027-02-15', '2027-03-10', '2027-01-01', '2027-06-30', '2027-02-28']);
  eq('7-3 正職 2026-04-30 → 滿六個月 2026-10-30（不變）', from({ hire_date: '2026-04-30', is_full_time: 'true' }), ['2026-10-30', '']);
  eq('7-4 身分空白＝不知道：照原本滿六個月', from({ hire_date: '2026-04-30', is_full_time: '' }), ['2026-10-30', '']);
  eq('7-5 計時到職日空白 → 空字串（不擋，不變）', from({ hire_date: '' }), ['', '']);
  const h = (o) => J(env(PT(o), '2026-12').call('handlePayrollAnnualFrom', { store: ST, mgr_key: 'MK', emp_id: 'T1' }));
  eq('7-6 payroll_annual_from：計時多帶 annual_pt_half；正職回應形狀不變', [h({ hire_date: '2026-04-30' }), h({ hire_date: '2026-04-30', is_full_time: 'true' })],
    [{ ok: true, annual_from: '2027-04-30', annual_pt_half: '2026-10-30' }, { ok: true, annual_from: '2026-10-30' }]);
}

console.log('\n══ 八、送單 ══');
{
  const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
  const TXT = '計時同仁特休自 2027/1/1 起依到職週年發放，可以請特休的第一天是 2027/04/30，這之前請改請事假', MSG = 'annual_not_eligible｜' + TXT;
  const say = (r) => (r.ok ? 'ok' : r.error + '｜' + (r.message || ''));
  const send = (m, date, type) => m.sb.handleReqSubmit_({ id_token: 'TOK_U1', kind: 'leave', leave_type: type || '特休假', date, hours: 8, reason: '測試' });
  const sub = (m, date, type) => say(send(m, date, type));
  // 光復（薪資同專案）：真的走薪資主檔 → lineHubReqQuota_ → 送單
  const hub = (ft, now) => { const x = GS.make({ now: GS.T(now), hub: true, payroll: true, self: { roster: [ME], events: [] } });
    x.run(`lineHubPayslipFor_ = function () { return { ok: true, leave_quota: [] }; }; lineHubCompFor_ = function () { return null; };
      lineHubPayPick_ = function (u) { return u === 'U1' ? { me: { emp_id: 'E01', name: '測試一' }, store: 'SSLGF' } : null; };
      payRead = function (k) { return k === 'master' ? [{ emp_id: 'E01', name: '測試一', store: 'SSLGF', hire_date: '2026-04-30', is_full_time: '${ft}' }] : []; };
      payStoreRow = function () { return { code: 'SSLGF', emp_prefix: '' }; };`); return x; };
  let m = hub('false', '2027-04-20T10:00:00');
  const q = m.sb.lineHubReqQuota_('U1');
  eq('8-1 LINE 申請頁：計時 annual_from 2027-04-30', [q.annual_from, q.annual_pt_half], ['2027-04-30', '2026-10-30']);
  m.run('lineHubMineFast_ = function () { return [{}]; }; lineHubThrottled_ = function () { return false; };');
  const w = J(m.sb.handleLineHubReqQuota_({ id_token: 'TOK_U1' }));
  eq('8-1b 別家店打光復 line_hub_req_quota 的回應：帶 annual_from 與 annual_pt_half', [w.ok, w.annual_from, w.annual_pt_half], [true, '2027-04-30', '2026-10-30']);
  eq('8-2 計時 4/29 特休 → 擋；4/30 → 可以送；4/28 事假 → 可以送', [sub(m, '2027-04-29'), sub(m, '2027-04-30'), sub(m, '2027-04-28', '事假')], [MSG, 'ok', 'ok']);
  m = hub('true', '2027-04-20T10:00:00');
  eq('8-3 正職同一到職日：4/29 特休可以送、回應不多帶欄位', [sub(m, '2027-04-29'), 'annual_pt_half' in m.sb.lineHubReqQuota_('U1')], ['ok', false]);
  eq('8-4 1/1 起新送的才擋：12/31 送 1/5 特休 → 收；1/1 送 1/5 → 擋', [sub(hub('false', '2026-12-31T23:50:00'), '2027-01-05'), sub(hub('false', '2027-01-01T00:10:00'), '2027-01-05')], ['ok', MSG]);

  // 別家店：光復用 HTTP 回日期。world＝光復現在回什麼
  const HAVE = { annual_from: '2027-04-30', annual_pt_half: '2026-10-30' };
  const other = (now, world, roster) => GS.make({ now: GS.T(now), self: { roster: [Object.assign({}, ME, roster)], events: [] }, fetch: (url, o) => { let b = {}; try { b = JSON.parse(o.payload); } catch (e) { return undefined; }
    return b.action === 'line_hub_req_quota' ? Object.assign({ ok: true, quota: [], comp: {} }, world.line) : b.action === 'payroll_annual_from' ? Object.assign({ ok: true }, world.mgr) : undefined; } });
  m = other('2027-04-20T10:00:00', { line: HAVE, mgr: HAVE });
  eq('8-5 別家店同仁送單：4/29 擋、4/30 可以', [sub(m, '2027-04-29'), sub(m, '2027-04-30')], [MSG, 'ok']);
  m = other('2027-04-20T10:00:00', { line: { annual_from: '' }, mgr: HAVE });   // 送單時查不到 → 收下；核准時再查一次
  const [a, b, c] = ['2027-04-27', '2027-04-28', '2027-05-03'].map((d) => send(m, d).request.id);
  eq('8-6 主管核准 4/27 特休 → 擋', say(J(m.sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a, decision: 'approve' }))), MSG);
  const d2 = J(m.sb.handleMgrReqDecideBatch_({ mgr_key: 'MK', ids: [b, c], decision: 'approve' }));
  eq('8-7 批次核准：4/28 略過並說明、5/3 照核', [d2.done, d2.skipped], [[c], [{ id: b, reason: TXT }]]);
  m = other('2027-05-10T10:00:00', { line: HAVE, mgr: HAVE }, { line_user_id: '' });
  const px = (d) => say(m.sb.handleMgrReqProxy_({ mgr_key: 'AK', acting_name: '店長甲', emp_id: 'E01', kind: 'leave', leave_type: '特休假', date: d, hours: 8, reason: '沒綁 LINE' }));
  eq('8-8 主管代開：4/29 擋、4/30 可以', [px('2027-04-29'), px('2027-04-30')], [MSG, 'ok']);

  // 舊單：12/31 以前送、1/1 以後才核准 → 照舊看滿六個月（2026-10-30）
  const an = { from: '2027-04-30', half: '2026-10-30' };
  const blk = (made, d, x) => m.sb.reqAnnualBlockMsg_({ kind: 'leave', leave_type: '特休假', date: d, created_at: made }, x || an);
  eq('8-9 核准時看送單日：12/31 送的 1/5 → 不擋；1/1 送的 1/5 → 擋；12/20 送、滿六個月前的 10/29 → 照舊擋（舊訊息）',
    [blk('2026-12-31T23:59:59+08:00', '2027-01-05'), blk('2027-01-01T00:00:00+08:00', '2027-01-05'), blk('2026-12-20T09:00:00+08:00', '2026-10-29')],
    ['', TXT, '到職滿六個月（2026-10-30）起才能請特休，這之前請改請事假或補休']);
  eq('8-10 正職（沒有 half）：不看送單日，訊息不變', [blk('2027-01-02T09:00:00+08:00', '2027-01-05', { from: '2027-02-01', half: '' }), blk('2027-01-02T09:00:00+08:00', '2027-02-01', { from: '2027-02-01', half: '' })],
    ['到職滿六個月（2027-02-01）起才能請特休，這之前請改請事假或補休', '']);
}

console.log('\n══ 九、2026-11 以前的薪資照改動前（解鎖重算不追回已發的） ══');
{
  /* 手算：G1 到職 2026-05-15、2026-11-20 離職、每月 100H：24×100÷174＝13.79 → 11 月先取一位 13.8H×200＝2,760（原 fx1223-pay1 B2-3）
   *       G2 到職 2025-11-15、每月 87H：滿半年那期 11/14 到期，24×0.5＝12H×200＝2,400
   *       G3 到職 2025-12-15：11 月不是折算月，畫面額度 12H；12 月到期那期照新規則不折 */
  const G1 = (ld) => PT({ hire_date: '2026-05-15', leave_date: ld }), G2 = PT({ hire_date: '2025-11-15' }), G3 = PT({ hire_date: '2025-12-15' });
  const both = (e, ym, o) => [NOW, OLD].map((src) => { const s = env(e, ym, Object.assign({ src }, o)); return JSON.stringify([info(s, ym), calc(s, ym).results]); });
  const same = (e, ym, o) => { const x = both(e, ym, o); return x[0] === x[1]; };
  eq('9-1 G1 2026-11 離職：照折 13.8H＝2,760', look(G1('2026-11-20'), '2026-11', { h: 100 })[1], [13.8, 2760]);
  eq('9-2 G1 同上、已休 0.25H：有折、跟改動前逐字相同',[look(G1('2026-11-20'), '2026-11', { h: 100, leave: [lv('2026-11-16', 0.25)] })[1][1] > 0, same(G1('2026-11-20'), '2026-11', { h: 100, leave: [lv('2026-11-16', 0.25)] })], [true, true]);
  eq('9-3 G2 2026-11 週年到期：照折 12H＝2,400', look(G2, '2026-11')[1], [12, 2400]);
  eq('9-4 G1、G2、G3 的 2026-11：特休資料與整份計算結果跟改動前逐字相同', [same(G1('2026-11-20'), '2026-11', { h: 100 }), same(G2, '2026-11'), same(G3, '2026-11')], [true, true, true]);
  eq('9-5 2026-10：三人都跟改動前逐字相同（計時本來就沒有特休）', [G1(''), G2, G3].map((e) => [same(e, '2026-10'), look(e, '2026-10')[0]]), [[true, null], [true, null], [true, null]]);
  eq('9-6 同樣的人 2026-12：不顯示、不折（G1 12/20 離職、G2 在職、G3 12/14 到期）', [look(G1('2026-12-20'), '2026-12', { h: 100 }), look(G2, '2026-12'), look(G3, '2026-12')], [NONE, NONE, NONE]);
  eq('9-7 改動前 2026-12 會折（對照）：G1 13.79H＝2,758、G3 12H＝2,400', [look(G1('2026-12-20'), '2026-12', { h: 100, src: OLD })[1], look(G3, '2026-12', { src: OLD })[1]], [[13.79, 2758], [12, 2400]]);
  // 同仁看得到的地方：查 2026-11 也不顯示
  const s = env(G3, '2026-12');
  eq('9-8 12 月時回頭查 2026-11：我的薪資、班表剩餘特休都不顯示', [J(s.call('payMyPayslipFor_', { emp_id: 'T1', name: '代號T1' }, ST, '2026-11')).annual, J(s.call('handlePayrollAnnualLeft', { mgr_key: 'MK', store: ST, ym: '2026-11' })).annual], [null, { T1: null }]);
}

console.log('\n══ 十、第一個可發放年度從月中起算、那個月有手動工時列 ══');
{
  /* 到職 2026-04-30 → 2027-04-30 起 28H。起算日之前休的不可以扣進來：
   *   有逐日紀錄 → 照日期切；沒有逐日紀錄（不知道哪天休的）→ 整筆算這一期，同正職第一期（annual-first-period A1） */
  const e = PT({ hire_date: '2026-04-30' }), man = (ym, h) => [{ ym, emp_id: 'T1', store: ST, hours: 87, extra_ot: 0, deduct_days: 0, annual_h: h, support: '[]', hours_manual: '1' }];
  const used = (emp, ym, h, leave, src) => { const a = info(env(emp, ym, { input: man(ym, h), leave, src }), ym); return [a.used_h, a.left_h]; };
  eq('10-1 逐日 4/02 8H（起算日前）＋手動 8H：已用 0、剩 28', used(e, '2027-04', 8, [lv('2027-04-02', 8)]), [0, 28]);
  eq('10-2 逐日 4/02 4H＋4/30 4H、手動 8H：只算 4/30 的 4H、剩 24', used(e, '2027-04', 8, [lv('2027-04-02', 4), lv('2027-04-30', 4)]), [4, 24]);
  eq('10-3 沒有逐日紀錄、手動 8H：整筆算這一期、剩 20', used(e, '2027-04', 8, []), [8, 20]);
  const over = (leave) => itemOf(calc(env(e, '2028-04', { input: man('2027-04', 8), leave }), '2028-04'), 'annual_payout');
  eq('10-4 2028-04 到期：逐日 4/02 那種折滿 28H＝5,600；沒有逐日的折 20H＝4,000', [over([lv('2027-04-02', 8)]), over([])], [[28, 5600], [20, 4000]]);
  eq('10-5 4/02 那 8H 的特休給薪照給 1,600', itemOf(calc(env(e, '2027-04', { input: man('2027-04', 8), leave: [lv('2027-04-02', 8)] }), '2027-04'), 'pt_annual'), [8, 1600]);
  // 真正的第一期（滿 6 個月，之前沒有任何年度）照原本規則：整筆算進來，計時、正職都跟改動前相同
  eq('10-6 滿 6 個月那期（2027-02-15 起）逐日 2/10 8H：計時已用 8；正職已用 8；都跟改動前相同', [NOW, OLD].map((src) => [PT, FT].map((mk) => used(mk({ hire_date: '2026-08-15' }), '2027-02', 8, [lv('2027-02-10', 8)], src)[0])), [[8, 8], [8, 8]]);
}

console.log('\n══ 十一、第一個可發放年度的起算月已經有折算明細（Codex 第 1 輪 BLOCKER 1）：認已發的結果跟改動前相同 ══');
{
  /* 手算（時薪 200、比例 0.5，到職 2026-04-30 → 2027-04-30 起 28H）：
   *   2027-04 剛好也是上一年度（2026-10-30 起 12H）的到期月。那個月 12H 沒標年度＝上一年度那筆，2027-05-20 離職照發 28H＝5,600；
   *   40H 沒標年度＝超過上一年度整年 12H，是新舊一起結過 → 0 元。標 2027-04-30＝這一年發過 → 0 元；標 2026-10-30＝上一年 → 照發 5,600 */
  const L = (hd, ld) => PT({ hire_date: hd, leave_date: ld }), row = (ym, source, qty, tag) => ({ ym, store: ST, emp_id: 'T1', item_key: 'annual_payout', source, qty, amount: qty * 200, memo: tag ? '特休年度起算日 ' + tag : '' });
  const two = (e, ym, o) => { const f = (src) => { const s = env(e, ym, Object.assign({ src }, o)), a = info(s, ym); return [itemOf(calc(s, ym), 'annual_payout'), a]; }; const n = f(NOW), p = f(OLD); return [n[0], JSON.stringify(n) === JSON.stringify(p) ? '同改動前' : [n, p]]; };
  const e = L('2026-04-30', '2027-05-20'), t = (name, r, want, emp, ym, o) => eq(name, two(emp || e, ym || '2027-05', Object.assign({ item: [r] }, o)), [want, '同改動前']);
  t('11-1 手動、沒標年度 12H：照發 28H＝5,600（原樣重現）', row('2027-04', 'manual', 12), [28, 5600]);
  t('11-2 沒標年度 40H（超過上一年度整年）：當成已一起結過、不發', row('2027-04', 'manual', 40), [0, 0]);
  t('11-3 系統標 2027-04-30：這一年發過、不發', row('2027-04', 'auto', 28, '2027-04-30'), [0, 0]);
  t('11-4 系統標 2026-10-30：是上一年的、照發', row('2027-04', 'auto', 12, '2026-10-30'), [28, 5600]);
  t('11-5 系統標兩年：不發', row('2027-04', 'auto', 40, '2026-10-30、2027-04-30'), [0, 0]);
  t('11-6 起算月離職已折 28H，離職日延後到 6/20：不重發', row('2027-04', 'auto', 28, '2027-04-30'), [0, 0], L('2026-04-30', '2027-06-20'), '2027-06');
  const back = [NOW, OLD].map((src) => itemOf(calc(env(L('2026-04-30', '2027-04-30'), '2027-04', { src, item: [row('2027-05', 'auto', 28, '2027-04-30')], locked: ['2027-05'] }), '2027-04'), 'annual_payout'));
  eq('11-7 5 月離職已折已鎖、離職日改早到 4/30：這一年不重發（改動前那 12H 是 4 月到期的舊年度，現在不折）', back, [[0, 0], [12, 2400]]);
  // 起算日剛好每月 1 日：上一年度的到期月是前一個月（2027-05 起算 → 2027-04 到期）
  const f1 = L('2026-05-01', '2027-06-20');
  t('11-8 起算日 1 日：前一個月（上一年度到期月）的 12H 不算這一年、照發 28H', row('2027-04', 'manual', 12), [28, 5600], f1, '2027-06');
  t('11-9 起算日 1 日：起算月的 12H 沒標年度＝這一年發過、不發', row('2027-05', 'manual', 12), [0, 0], f1, '2027-06');
  t('11-10 起算日 15 日（到職 2026-06-15）：起算月 2027-06 的 12H 照發 28H', row('2027-06', 'manual', 12), [28, 5600], L('2026-06-15', '2027-07-20'), '2027-07');
  t('11-11 滿六個月那年就是第一年（到職 2026-08-15）：起算月的 12H＝這一年發過、不發', row('2027-02', 'manual', 12), [0, 0], L('2026-08-15', '2027-03-20'), '2027-03');
  // 分界用的「上一年度剩多少」也要照改動前：2026-10（滿六個月那個月）手動列休 8H、沒有逐日紀錄 → 整筆算上一年度，剩 4H；那筆 12H 比 4H 多 → 照發＋提醒
  const inp = (ym, h) => ({ ym, emp_id: 'T1', store: ST, hours: 87, extra_ot: 0, deduct_days: 0, annual_h: h, support: '[]', hours_manual: '1' });
  t('11-12 上一年度在起算月有手動列：分界與提醒跟改動前相同', row('2027-04', 'manual', 12), [28, 5600], e, '2027-05', { input: [inp('2026-10', 8)] });
  // 起算月手動列沒有逐日紀錄：額度那邊整筆算新的一年（第十節），分界那邊照改動前（30 日起算 → 算舊年度）→ 11H 仍是上一年度那筆，折 28−8＝20H
  eq('11-13 起算月有手動列 8H：仍認得 11H 是上一年度的，折 20H＝4,000', itemOf(calc(env(e, '2027-05', { item: [row('2027-04', 'manual', 11)], input: [inp('2026-12', 12), inp('2027-04', 8)] }), '2027-05'), 'annual_payout'), [20, 4000]);
}

console.log('\n══ 十二、同一支 LINE 綁正職＋計時兩個身分（Codex 第 1 輪 BLOCKER 2）：看送單那家店的身分，跟門市排序無關 ══');
{
  const { buildWorld, R, SS } = require('./helpers/gs-world');
  const MH = ['emp_id', 'name', 'is_full_time', 'hire_date', 'active', 'store'], MSG = 'annual_not_eligible', NM = '測試甲';
  /** ft＝正職在哪家（'' 光復／'mztjs' 金山）；另一家是計時。order＝薪資門市排序。真的 doPost、真的 lineHubPayPick_，別家店打光復也真的進光復 */
  const world = (ft, order, o) => {
    o = o || {};
    const w = buildWorld({ now: GS.T('2027-04-20T10:00:00'), payroll: true,
      config: { mztjs: { PAYROLL_API: 'https://script.google.com/macros/s/TEST/exec', PAYROLL_STORE: 'MZTJS' } },
      payStores: ['SSLGF', 'MZTJS', 'MZTGF'].map((c) => ({ code: c, name: c, clock_ss_id: c === 'SSLGF' ? '' : SS(c.toLowerCase()), active: 'true', sort: order.indexOf(c) < 0 ? 9 : order.indexOf(c) + 1 })),
      rosters: { mztgf: o.third ? [R({ emp_id: 'Q7', name: NM, key: 'K3', line_user_id: 'U1' })] : [], '': [R({ emp_id: 'E01', name: NM, key: 'K1', line_user_id: 'U1' }), R({ emp_id: 'E09', name: '測試乙', key: 'K9', line_user_id: 'U9' })], mztjs: [R({ emp_id: 'J01', name: NM, key: 'K2', line_user_id: 'U1' })] } });
    const m = o.master || [{ emp_id: 'E01', store: 'SSLGF', is_full_time: ft === '' }, { emp_id: 'J01', store: 'MZTJS', is_full_time: ft === 'mztjs' }];
    w.addSheet('', 'payroll_master', [MH].concat(m.map((x) => MH.map((k) => Object.assign({ name: NM, hire_date: '2026-04-30', active: true }, x)[k]))));
    const js = w.stores.mztjs.sb, f0 = js.UrlFetchApp.fetch;
    w.asked = [];
    js.UrlFetchApp = { fetch: (url, q) => { let b = null; try { b = JSON.parse(q.payload); } catch (e) { /* 不是 JSON＝LINE 驗證 */ }
      if (!b || b.action !== 'line_hub_req_quota') return f0(url, q);
      if (o.oldStore) { delete b.store; delete b.emp_id; } if (o.forge) Object.assign(b, o.forge);
      w.asked.push(b); const r = JSON.stringify(w.hubPost(b)); return { getResponseCode: () => 200, getContentText: () => r }; } };
    return w;
  };
  const send = (w, code, date) => { const r = w.post(code, { action: 'req_submit', id_token: 'TOK_U1', kind: 'leave', leave_type: '特休假', date, hours: 8, reason: '測試' }); return r.ok ? 'ok ' + r.request.emp_id : r.error; };
  const ORD = [['SSLGF', 'MZTJS'], ['MZTJS', 'SSLGF']];
  ORD.forEach((od) => {
    const n = od.join('→');
    eq('12-1 ' + n + '｜光復正職、金山計時：光復送 4/29 放行；金山送 4/29 擋、4/30 放行', [send(world('', od), '', '2027-04-29'), send(world('', od), 'mztjs', '2027-04-29'), send(world('', od), 'mztjs', '2027-04-30')], ['ok E01', MSG, 'ok J01']);
    eq('12-2 ' + n + '｜光復計時、金山正職：光復送 4/29 擋、4/30 放行；金山送 4/29 放行', [send(world('mztjs', od), '', '2027-04-29'), send(world('mztjs', od), '', '2027-04-30'), send(world('mztjs', od), 'mztjs', '2027-04-29')], [MSG, 'ok E01', 'ok J01']);
    const q = (b) => { const r = world('', od).hubPost(Object.assign({ action: 'line_hub_req_quota', id_token: 'TOK_U1' }, b)); return [r.annual_from, r.annual_pt_half]; };
    eq('12-3 ' + n + '｜光復驗工號：帶金山 J01＝計時日期；帶光復 E01＝正職日期', [q({ store: 'MZTJS', emp_id: 'J01' }), q({ store: 'SSLGF', emp_id: 'E01' })], [['2027-04-30', '2026-10-30'], ['2026-10-30', undefined]]);
    eq('12-4 ' + n + '｜沒帶店別（申請頁開頁、還沒換版的店）、帶別人的工號：兩個身分日期不同＝不知道（空白、不擋）', [q({}), q({ store: 'SSLGF', emp_id: 'E09' }), q({ store: 'MZTJS', emp_id: 'E01' })], [['', undefined], ['', undefined], ['', undefined]]);
    eq('12-5 ' + n + '｜還沒換版的金山送單：正職、計時都不會被另一個身分誤擋', [send(world('', od, { oldStore: true }), 'mztjs', '2027-04-29'), send(world('mztjs', od, { oldStore: true }), 'mztjs', '2027-04-29')], ['ok J01', 'ok J01']);
  });
  // 只有一個薪資身分：在沒有主檔的店送單（支援帳號）照舊看原單位那筆
  const solo = (ft) => ORD.map((od) => { const m = [{ emp_id: 'E01', store: 'SSLGF', is_full_time: ft }]; return [send(world('', od, { master: m }), 'mztjs', '2027-04-29'), send(world('', od, { master: m, oldStore: true }), 'mztjs', '2027-04-29')]; });
  eq('12-6 只有光復一筆主檔、在金山支援帳號送單：計時擋、正職放行（帶不帶店別都一樣）', [solo(false), solo(true)], [[[MSG, MSG], [MSG, MSG]], [['ok J01', 'ok J01'], ['ok J01', 'ok J01']]]);
  // 名冊記了原單位的支援帳號、而且另外還有別的身分：看原單位
  const sup = (ft, od) => { const w = world('', od, { third: true, master: [{ emp_id: 'E01', store: 'SSLGF', is_full_time: ft }, { emp_id: 'Q7', store: 'MZTGF', is_full_time: !ft }, { emp_id: 'J01', store: 'MZTGF', name: '別人' }] });
    const v = w.stores.mztjs.self.sh.roster.values; ['src_store', 'src_emp_id'].forEach((h) => { let c = v[0].indexOf(h); if (c < 0) { c = v[0].length; v[0].push(h); } v[1][c] = h === 'src_store' ? 'gf' : 'E01'; }); return send(w, 'mztjs', '2027-04-29'); };
  eq('12-7 支援帳號（名冊寫原單位光復 E01）：看原單位，計時擋、正職放行（另有墨竹亭光復的相反身分）', [['SSLGF', 'MZTGF'], ['MZTGF', 'SSLGF']].map((od) => [sup(false, od), sup(true, od)]), [[MSG, 'ok J01'], [MSG, 'ok J01']]);
  // 送單那家的主檔已停用、另一家是使用中的正職：不拿停用那筆來擋
  const moved = ORD.map((od) => send(world('', od, { master: [{ emp_id: 'E01', store: 'SSLGF', is_full_time: false, active: false }, { emp_id: 'J01', store: 'MZTJS', is_full_time: true }] }), '', '2027-04-29'));
  eq('12-8 光復舊主檔（計時）已停用、金山正職使用中：光復送單照使用中的看、放行', moved, ['ok E01', 'ok E01']);
}

console.log(fail ? `\n❌ 計時特休 2027/1/1 起發放：${pass} 過、${fail} 失敗` : `\n✅ 計時特休 2027/1/1 起發放：${pass}/${pass} 全過`);
process.exit(fail ? 1 : 0);
