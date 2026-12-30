/* PAY-1 第 7 輪（2026-12-25 Codex 審第 6 輪，主管：只修 B2 與 R2，都不動金額）。
 * B2：payAnnualInfo 開頭第一次讀 run 表（計時工時比例用）就丟例外 → 原本整個 payAnnualInfo 丟例外（薪資計算／開頁整個失敗、沒有提醒）。
 *     規格 7、需求第 10 節 E3：讀不到＝這個月要折算的人一律 0 元＋read_fail 提醒，計算照常完成；不是折算月的人沒有提醒。
 * R2：舊草稿（第 6 輪前算的）開頁時才補出的提醒只在回應裡，鎖定後重讀就不見 → 鎖定時把鎖定前重算算出的提醒補存進草稿列 ot_info.annual_check。
 * 引擎＝真程式（payroll-vm），資料全部虛構（代號）。手算：月工資 39,000 → 半年 3 天 24H＝24×39,000÷240＝3,900；一年 7 天 56H＝56×162.5＝9,100。
 * 用法：node tests/fx1223-pay1-r7.test.js */
'use strict';
const vm = require('vm');
const H = require('./helpers/payroll-vm');
const J = (x) => JSON.parse(JSON.stringify(x));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const KEY = 'k', ST = 'SSLGF';
const monthsOf = (a, b) => { const o = []; let [y, m] = a.split('-').map(Number); for (;;) { const ym = y + '-' + String(m).padStart(2, '0'); o.push(ym); if (ym === b) return o; m++; if (m > 12) { m = 1; y++; } } };
const E = (id, o) => H.ftEmp(Object.assign({ emp_id: id, name: '代號' + id, health_ins: 0, store: ST }, o || {}));
const P = (id, o) => H.ptEmp(Object.assign({ emp_id: id, name: '代號' + id, health_ins: 0, labor_ins: 500, wage: 200, store: ST }, o || {}));
function env(master, o) {
  o = o || {};
  const data = { master, holiday: monthsOf('2025-06', '2027-12').map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' })), config: [], run: o.run || [], item: o.item || [], input: o.input || [], bonus: [], audit: [],
    leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [], store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] };
  const clock = { [ST]: { roster: master.map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: [], events: [], leave: o.leave || [], requests: [] } };
  const s = H.load({ data, clock, today: o.today || '2027-01-05' });
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
  return s;
}
const RUN = (ym, id, o) => Object.assign({ ym, emp_id: id, name: '代號' + id, store: ST, status: 'final', net: 1 }, o || {});
const PAYOUT = (ym, id, qty, amt, memo) => ({ ym, emp_id: id, item_type: 'earning', item_key: 'annual_payout', item_label: '特休未休折算', qty, rate: 162.5, amount: amt, source: 'auto', memo: memo || '', store: ST });
const inRow = (ym, id, h) => ({ ym, emp_id: id, store: ST, hours: h, extra_ot: 0, deduct_days: 0, support: '[]', hours_manual: '1' });
const lv = (id, d, h) => ({ '日期': d, '姓名': '代號' + id, '假別': '特休假', '時數': h });
const rowOf = (res, id) => ((res && res.results) || []).find((x) => String(x.emp_id) === id) || null;
const payOf = (row) => { const it = row && row.earn.find((i) => i.item_key === 'annual_payout'); return it ? [Number(it.qty), Number(it.amount)] : [0, 0]; };
const RF = /讀不到已發的折算紀錄/;
const runRowOf = (s, ym, id) => (s.__DATA.run || []).find((r) => r.ym === ym && r.store === ST && String(r.emp_id) === id);
const otOf = (r) => { try { return JSON.parse((r && r.ot_info) || '{}') || {}; } catch (e) { return null; } };
const safe = (f) => { try { return f(); } catch (e) { return { threw: String((e && e.message) || e) }; } };

/* 讓 payAnnualInfo 裡的 run 讀取失敗（其他地方照常）。mode：'first'＝只有 payAnnualInfo 裡第一次讀 run 失敗（Codex B2 原樣）；'all'＝payAnnualInfo 裡每次讀 run 都失敗 */
function failRun(s, mode) {
  vm.runInContext(`var __pr0 = payRead, __FAIL = false, __N = 0, __MODE = ${JSON.stringify(mode)}, __ai0 = payAnnualInfo;
    payRead = function (k) { if (__FAIL && k === 'run') { __N++; if (__MODE === 'all' || __N === 1) { throw new Error('讀不到'); } } return __pr0(k); };
    payAnnualInfo = function () { __FAIL = true; __N = 0; payInvalidate('run'); try { return __ai0.apply(this, arguments); } finally { __FAIL = false; } };`, s);
}

/* ───────── B2 ───────── */
console.log('══ B2 payAnnualInfo 第一次讀 run 表就失敗 → 這個月要折算的人 0 元＋read_fail，計算照常完成 ══');
// 正職：A02（Codex 原樣：2025-11-15 到職、2026-12-31 離職、11 月已鎖半年 24H＝3,900）、V2（不是折算月）、V3（12 月週年結算）
// 計時：T1（2026-12-31 離職，過去 12 個月每月 87H＝工時比例 0.5）、T2（不是折算月）
const ptHist = (id) => monthsOf('2025-12', '2026-11').map((ym) => RUN(ym, id, { total_hours: 87, support_hours: 0 }));
const B2W = () => env([E('A02', { hire_date: '2025-11-15', leave_date: '2026-12-31' }), E('V2', { hire_date: '2024-03-10' }), E('V3', { hire_date: '2024-12-10' }),
  P('T1', { hire_date: '2024-08-01', leave_date: '2026-12-31' }), P('T2', { hire_date: '2024-08-01' })],
  { run: [RUN('2026-11', 'A02', { ratio: 1 })].concat(ptHist('T1'), ptHist('T2')), item: [PAYOUT('2026-11', 'A02', 24, 3900, '特休年度起算日 2026-05-15（到職 2025-11-15）')], input: [inRow('2026-12', 'A02', 174)] });
{
  const s0 = B2W();
  const c0 = s0.post('handlePayrollCalc', { ym: '2026-12', store: ST, dry_run: true });
  // 2026-12-30 主管改：計時特休 2027/1/1 起才發放 → T1（2026 年起算的年度）沒有折算、也沒有讀取失敗提醒；計時的 read_fail 改由 pt-annual-from-2027 4-3 守
  eq('B2-0 對照（讀得到）：A02 新年度 56H＝9,100、V3 週年結算有金額、V2 不折算、T1（計時）不折算；都沒有讀取失敗提醒',
    [c0.ok, payOf(rowOf(c0, 'A02')), payOf(rowOf(c0, 'V3'))[1] > 0, payOf(rowOf(c0, 'V2')), payOf(rowOf(c0, 'T1'))[1] > 0, c0.results.some((r) => RF.test(r.annual_check || ''))],
    [true, [56, 9100], true, [0, 0], false, false]);
  ['first', 'all'].forEach((mode) => {
    const s = B2W(); failRun(s, mode);
    const c = safe(() => s.post('handlePayrollCalc', { ym: '2026-12', store: ST, dry_run: true }));
    const g = (id) => { const r = rowOf(c, id); return r ? [payOf(r)[1], RF.test(r.annual_check || '')] : null; };
    eq('B2-1' + (mode === 'first' ? 'a 只有第一次' : 'b 每次') + '讀 run 失敗：計算照常完成；A02（離職）、V3（週年）0 元＋讀取失敗提醒；V2（不是折算月）、T1／T2（計時、2027/1/1 前沒有特休）沒有提醒',
      [c.ok === true, g('A02'), g('V3'), g('T1'), g('V2'), g('T2')], [true, [0, true], [0, true], [0, false], [0, false], [0, false]]);
    const a = safe(() => J(s.call('payAnnualInfo', '2026-12', ST)));
    eq('B2-2' + (mode === 'first' ? 'a' : 'b') + ' payAnnualInfo 不丟例外：A02 payout_h 0、payout_check read_fail、沒有 payout_ps；T2（計時、不是折算月）回 null（不給錯的 0 額度）；V2 正職照常有額度',
      [!a.threw, a.A02 && a.A02.payout_h, a.A02 && a.A02.payout_check, a.A02 && 'payout_ps' in a.A02, a.T2, !!(a.V2 && a.V2.quota_h > 0)], [true, 0, { kind: 'read_fail' }, false, null, true]);
  });
  // 開頁（payroll_month）：先存一份草稿（讀得到），再讓開頁那次的 payAnnualInfo 讀 run 失敗
  const s = B2W();
  s.post('handlePayrollCalc', { ym: '2026-12', store: ST });
  failRun(s, 'first');
  const m = safe(() => s.post('handlePayrollMonth', { ym: '2026-12', store: ST }));
  eq('B2-3 開頁時讀 run 失敗：payroll_month 照常回 ok（原本整頁丟例外）、annual 帶 A02 read_fail', [m.ok === true, m.annual && m.annual.A02 && m.annual.A02.payout_check], [true, { kind: 'read_fail' }]);
  // 同仁端（我的薪資單）不帶提醒
  const my = safe(() => J(s.call('payMyPayslipFor_', { emp_id: 'A02', name: '代號A02' }, ST, '2026-12')));
  eq('B2-4 同仁端薪資單不帶讀取失敗提醒', !my.threw && JSON.stringify(my).indexOf('payout_check') < 0 && JSON.stringify(my).indexOf('特休折算：') < 0, true);
  // 不是 ptOn 的月份（2026-10）本來就不讀：讀取失敗注入不影響
  const s10 = env([E('W1', { hire_date: '2024-10-15' })], { today: '2026-11-05' });
  const n10 = J(s10.call('payAnnualInfo', '2026-10', ST)).W1;
  failRun(s10, 'all');
  const f10 = safe(() => J(s10.call('payAnnualInfo', '2026-10', ST)));
  eq('B2-5 2026-10（計時特休開始前）：開頭不讀 run，行為照舊（週年折算的已付查核本來就在 try 裡 → read_fail）',
    [!f10.threw, n10.payout_ym === '2026-10', f10.W1 && f10.W1.payout_check], [true, true, { kind: 'read_fail' }]);
}

/* ───────── R2 ───────── */
console.log('\n══ R2 舊草稿開頁補出的提醒 → 鎖定時一起存下，鎖完重讀仍在 ══');
// Codex R2 原樣：A05 2025-11-15 到職、2026-12-31 離職；2026-11 有無標記舊折算 24H＝3,900（比例 1）；鎖後補登上一年度 0.25H 特休；2026-12 第 5 輪草稿（沒存提醒）174H、56H＝9,100
const R2W = () => env([E('A05', { hire_date: '2025-11-15', leave_date: '2026-12-31' }), E('K1', { hire_date: '2024-03-10' })],
  { run: [RUN('2026-11', 'A05', { ratio: 1 })], item: [PAYOUT('2026-11', 'A05', 24, 3900, '')], leave: [lv('A05', '2026-10-01', 0.25)], input: [inRow('2026-12', 'A05', 174), inRow('2026-12', 'K1', 174)] });
const asOldDraft = (s, id) => { const rr = runRowOf(s, '2026-12', id); const o = otOf(rr); delete o.annual_check; rr.ot_info = Object.keys(o).length ? JSON.stringify(o) : ''; };
const warnRows = (m) => ((m.run && m.run.results) || []).filter((r) => r.annual_check);
{
  const s = R2W();
  // 指紋（鎖完不重讀）要 Utilities.computeDigest：用 node 的 sha256 補上
  s.__sha = (v) => Array.from(require('crypto').createHash('sha256').update(String(v)).digest()).map((b) => (b > 127 ? b - 256 : b));
  vm.runInContext(`Utilities.DigestAlgorithm = Utilities.DigestAlgorithm || { SHA_256: 'SHA_256', MD5: 'MD5' }; Utilities.Charset = Utilities.Charset || { UTF_8: 'UTF_8' }; Utilities.computeDigest = function (a, v) { return __sha(v); };`, s);
  const c = s.post('handlePayrollCalc', { ym: '2026-12', store: ST });
  const want = rowOf(c, 'A05').annual_check;
  eq('R2-0 準備：12 月試算 A05 56H＝9,100＋舊紀錄提醒（legacy_paid：可能當時已一起發過）', [c.ok, payOf(rowOf(c, 'A05')), /2026-11/.test(want || '')], [true, [56, 9100], true]);
  asOldDraft(s, 'A05');
  const kBefore = JSON.stringify(runRowOf(s, '2026-12', 'K1'));
  const m1 = s.post('handlePayrollMonth', { ym: '2026-12', store: ST });
  eq('R2-1 開舊草稿：1 位提醒（開頁補上）', [m1.run.status, warnRows(m1).map((r) => r.emp_id), rowOf(m1.run, 'A05').annual_check], ['draft', ['A05'], want]);
  const f = s.post('handlePayrollFinalize', { ym: '2026-12', store: ST, lock: true, operator: 'QA' });
  eq('R2-2 按鎖定：ok（不擋）', f.ok, true);
  const m2 = s.post('handlePayrollMonth', { ym: '2026-12', store: ST });
  eq('R2-3 鎖完重讀：status final、仍是 1 位、同一句（原本消失）', [m2.run.status, warnRows(m2).map((r) => r.emp_id), rowOf(m2.run, 'A05') && rowOf(m2.run, 'A05').annual_check], ['final', ['A05'], want]);
  eq('R2-4 提醒存在鎖定列 ot_info.annual_check', otOf(runRowOf(s, '2026-12', 'A05')).annual_check, want);
  const money = (r) => r && [r.total_hours, r.gross, r.deduction, r.net, JSON.stringify(r.earn.map((x) => [x.item_key, x.qty, x.amount])), JSON.stringify(r.ded.map((x) => [x.item_key, x.qty, x.amount]))];
  eq('R2-5 金額、時數、明細鎖定前後逐欄相同（A05、K1）', [money(rowOf(m2.run, 'A05')), money(rowOf(m2.run, 'K1'))], [money(rowOf(m1.run, 'A05')), money(rowOf(m1.run, 'K1'))]);
  const kAfter = JSON.parse(JSON.stringify(runRowOf(s, '2026-12', 'K1'))); const kb = JSON.parse(kBefore); kb.status = 'final';
  eq('R2-6 沒有提醒的人（K1）：鎖定列除了 status 一個字都沒變', JSON.stringify(kAfter), JSON.stringify(kb));
  /* 指紋：開頁補的 annual_check 排在每列最後、讀鎖定列帶出的排在 ot_info 前面 → 跟開頁那份不同＝前端照舊重讀（安全的那一邊，第 6 輪就這樣）；
     鎖好回的指紋＝重讀那份的指紋（重讀看到的就是存下來的） */
  eq('R2-7 鎖好回的指紋＝鎖完重讀那份的指紋；跟開頁那份不同（前端照舊重讀，不會留著畫面上的舊資料）', [typeof f.run_fp === 'string' && f.run_fp.length > 10, f.run_fp === m2.run.fp, f.run_fp === m1.run.fp], [true, true, false]);
  // 同仁端不可看到
  const my = J(s.call('payMyPayslipFor_', { emp_id: 'A05', name: '代號A05' }, ST, '2026-12'));
  eq('R2-8 同仁端薪資單沒有任何特休折算提醒字', my.ready === true && JSON.stringify(my).indexOf('annual_check') < 0 && JSON.stringify(my).indexOf('特休折算：') < 0, true);
  // 解鎖不寫、再鎖不重複
  const u = s.post('handlePayrollFinalize', { ym: '2026-12', store: ST, lock: false, reason: '測試', operator: 'QA' });
  const ot1 = runRowOf(s, '2026-12', 'A05').ot_info;
  const f2 = s.post('handlePayrollFinalize', { ym: '2026-12', store: ST, lock: true, operator: 'QA' });
  eq('R2-9 解鎖再鎖：ok，ot_info 不變（已存的不重複、不覆蓋）', [u.ok, f2.ok, runRowOf(s, '2026-12', 'A05').ot_info], [true, true, ot1]);
}
{
  // 草稿已經存了一句（跟重算不同）：鎖定不覆蓋
  const s = R2W();
  s.post('handlePayrollCalc', { ym: '2026-12', store: ST });
  const rr = runRowOf(s, '2026-12', 'A05'); const o = otOf(rr); o.annual_check = '特休折算：存下來的另一句'; rr.ot_info = JSON.stringify(o);
  const f = s.post('handlePayrollFinalize', { ym: '2026-12', store: ST, lock: true, operator: 'QA' });
  const m = s.post('handlePayrollMonth', { ym: '2026-12', store: ST });
  eq('R2-10 草稿已存的提醒：鎖定不覆蓋，鎖完仍是存下來那句', [f.ok, rowOf(m.run, 'A05').annual_check], [true, '特休折算：存下來的另一句']);
}
{
  // ot_info 是壞掉的字串：不動它、鎖定照常
  const s = R2W();
  s.post('handlePayrollCalc', { ym: '2026-12', store: ST });
  const rr = runRowOf(s, '2026-12', 'A05');
  rr.ot_info = '{壞掉';
  const f = s.post('handlePayrollFinalize', { ym: '2026-12', store: ST, lock: true, operator: 'QA' });
  eq('R2-11 ot_info 壞掉的字串：鎖定 ok、ot_info 原樣不動', [f.ok, runRowOf(s, '2026-12', 'A05').ot_info], [true, '{壞掉']);
}
{
  // 開頁之後、鎖定之前資料變了（現在已經沒有提醒）：存的是鎖定當下重算的結果＝不寫
  const s = R2W();
  s.post('handlePayrollCalc', { ym: '2026-12', store: ST });
  asOldDraft(s, 'A05');
  const m1 = s.post('handlePayrollMonth', { ym: '2026-12', store: ST });
  s.__CLOCK[ST].leave.length = 0;   // 補登的 0.25H 被刪掉（L 回到 24、舊紀錄 24H 不再大於 L）
  const f = s.post('handlePayrollFinalize', { ym: '2026-12', store: ST, lock: true, operator: 'QA' });
  const m2 = s.post('handlePayrollMonth', { ym: '2026-12', store: ST });
  eq('R2-12 開頁有提醒、鎖定前提醒的原因沒了：鎖定 ok、不存（鎖完看到的是鎖定當下的狀態）', [warnRows(m1).length, f.ok, warnRows(m2).length, 'annual_check' in (otOf(runRowOf(s, '2026-12', 'A05')) || {})], [1, true, 0, false]);
}

console.log('\n' + (fail ? '❌' : '✅') + ' PAY-1 第 7 輪（B2 讀 run 失敗、R2 鎖定存提醒）：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
