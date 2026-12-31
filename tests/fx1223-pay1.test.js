/* PAY-1（2026-12-23 全系統驗證後的修正，主管照推薦）：特休折算三件＋剛好 x.5 元進位。
 * 引擎＝真程式（payroll-vm 載入 Code.gs＋Payroll.gs＋Requests.gs，只把試算表換成記憶體）。人名一律代號、資料全部虛構。
 *
 * 規則白話版與手算（月工資 M＝底薪＋職能＋夜間＋全勤上限；伙食費 0）：
 *  #2 特休折算的「已發過」要看是哪一個特休年度：上一年度在新年度起算月結算的那筆，不算新年度已發。
 *     到職 2025-11-15：11 月結算滿半年 24H＝24×39,000÷240＝3,900（鎖定）；12 月離職結算滿一年的 56H＝56×162.5＝9,100（原本發 0）。
 *  #3 只有跨店支援的手動列（hours_manual='0'）不蓋掉請假表的特休：額度 24H、12/03 休 8H → 剩 16H → 16×162.5＝2,600（原本 3,900）。
 *  #4 折算用沒取整的剩餘時數（兩位）：休 6.25H → 剩 17.75H → round(17.75×162.5)＝2,884（原本 17.8H → 2,893）；畫面 used_h／left_h 仍一位。
 *  #7 加班、國定假日加發剛好 x.5 元要進位：底薪 30,500 休息日 6H＝(2×1.34＋4×1.67)×30,500÷240＝1,189.5 → 1,190；
 *     底薪 31,600 國定假日 7.5H＝7.5×31,600÷240＝987.5 → 988。
 *  #8 遲到／早退按分鐘：37,000×36÷(30×8×60)＝92.5 → 93；46,000×18÷14,400＝57.5 → 58。
 *  #4／#7／#8 從 2026-12 薪資起（PAY_HALFUP_FROM）；2026-11 以前逐欄照舊（同一份輸入在 11 月仍得舊值）。
 * 用法：node tests/fx1223-pay1.test.js */
'use strict';
const vm = require('vm');
const H = require('./helpers/payroll-vm');
const J = (x) => JSON.parse(JSON.stringify(x));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const KEY = 'k', ST = 'SSLGF';

/* ───────── 整條 handler 的世界 ───────── */
const E = (id, o) => H.ftEmp(Object.assign({ emp_id: id, name: '代號' + id, health_ins: 0, store: ST }, o || {}));
function env(master, o) {
  o = o || {};
  const months = o.months || ['2026-04', '2026-05', '2026-10', '2026-11', '2026-12', '2027-01', '2027-03'];
  const data = { master, holiday: months.map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' })), config: o.config || [], run: o.run || [], item: o.item || [], input: o.input || [], bonus: [], audit: [],
    leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [], store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] };
  const clock = { [ST]: { roster: master.map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: [], events: [], leave: o.leave || [], requests: [] } };
  const s = H.load({ data, clock, today: o.today || '2027-04-05' });
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; paySchedMissingAll_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
  return s;
}
const inRow = (ym, id, h) => ({ ym, emp_id: id, store: ST, hours: h, extra_ot: 0, deduct_days: 0, support: '[]', hours_manual: '1' });
const RUN = (ym, id) => ({ ym, emp_id: id, name: '代號' + id, store: ST, status: 'final', net: 1 });
const PAYOUT = (ym, id, qty, amt, memo) => ({ ym, emp_id: id, item_type: 'earning', item_key: 'annual_payout', item_label: '特休未休折算', qty, rate: 162.5, amount: amt, source: 'auto', memo: memo || '', store: ST });
const payoutOf = (s, ym, id) => {
  const r = s.post('handlePayrollCalc', { ym, store: ST, dry_run: true });
  const row = (r.results || []).find((x) => x.emp_id === id);
  const it = row && row.earn.find((i) => i.item_key === 'annual_payout');
  return it ? [it.qty, it.amount] : [0, 0];
};
const info = (s, ym, id) => J(s.call('payAnnualInfo', ym, ST))[id];
const lv = (id, d, h) => ({ '日期': d, '姓名': '代號' + id, '假別': '特休假', '時數': h });
const S0 = H.load({ today: '2027-01-06' });

console.log('══ #2 上一年度在新年度起算月結算的那筆，不算新年度已發 ══');
{
  // 到職 2025-11-15、離職 2026-12-31：11 月正常結算滿半年 24H 並鎖定，12 月離職結算滿一年 56H
  const s = env([E('A1', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { input: [inRow('2026-11', 'A1', 176), inRow('2026-12', 'A1', 176)] });
  const c1 = s.post('handlePayrollCalc', { ym: '2026-11', store: ST });
  const nov = (s.__DATA.item || []).filter((x) => x.item_key === 'annual_payout' && x.ym === '2026-11');
  eq('2-1 11 月結算半年 24H＝3,900，memo 寫上一年度起算日', [c1.ok, nov.map((x) => [Number(x.qty), Number(x.amount), x.memo])], [true, [[24, 3900, '特休年度起算日 2026-05-15（到職 2025-11-15）']]]);
  const f = s.post('handlePayrollFinalize', { ym: '2026-11', store: ST, lock: true, operator: 'QA' });
  eq('2-2 11 月鎖定', f.ok, true);
  const a = info(s, '2026-12', 'A1');
  eq('2-3 12 月 payAnnualInfo：沒有已付月份、折算 56H', [a.quota_h, a.left_h, a.payout_paid_ym || null, a.payout_h], [56, 56, null, 56]);
  eq('2-4 12 月離職折算 56×162.5＝9,100（原本漏發）', payoutOf(s, '2026-12', 'A1'), [56, 9100]);
}
{
  // 邊界：離職日在新年度的其他月份（2027-03-20）
  const s = env([E('A2', { hire_date: '2025-11-15', leave_date: '2027-03-20' })], { input: [inRow('2026-11', 'A2', 176), inRow('2027-03', 'A2', 176)] });
  s.post('handlePayrollCalc', { ym: '2026-11', store: ST });
  s.post('handlePayrollFinalize', { ym: '2026-11', store: ST, lock: true, operator: 'QA' });
  eq('2-5 離職在 2027-03：3 月照發 56H＝9,100', payoutOf(s, '2027-03', 'A2'), [56, 9100]);
}
{
  // 舊紀錄（memo 空白，改版前鎖定的 11 月）：同月結算的是上一年度 → 不算新年度已發
  const s = env([E('A3', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { run: [RUN('2026-11', 'A3')], item: [PAYOUT('2026-11', 'A3', 24, 3900)] });
  eq('2-6 舊紀錄 11 月 24H（≤ 上一年度額度 24H）＝上一年度結算 → 12 月照發 9,100', payoutOf(s, '2026-12', 'A3'), [56, 9100]);
  // 舊紀錄但時數超過上一年度整年額度（當時是離職結算、新年度一起算了）→ 仍算已發（d1 不重複發）
  const s2 = env([E('A4', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { run: [RUN('2026-11', 'A4')], item: [PAYOUT('2026-11', 'A4', 80, 13000)] });
  const a2 = info(s2, '2026-12', 'A4');
  eq('2-7 舊紀錄 11 月 80H（24＋56）→ 12 月不再發、標出 11 月已付', [payoutOf(s2, '2026-12', 'A4'), a2.payout_h, a2.payout_paid_ym], [[0, 0], 0, '2026-11']);
  // 新紀錄 memo 寫了兩個年度（11 月當時是離職結算）→ 12 月不再發
  const s3 = env([E('A5', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { run: [RUN('2026-11', 'A5')], item: [PAYOUT('2026-11', 'A5', 80, 13000, '特休年度起算日 2026-05-15、2026-11-15')] });
  eq('2-8 新紀錄寫了 2026-11-15 這個年度 → 12 月不再發', payoutOf(s3, '2026-12', 'A5'), [0, 0]);
  // 新紀錄只寫上一年度 → 照發（時數多也不看，以 memo 為準）
  const s4 = env([E('A6', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { run: [RUN('2026-11', 'A6')], item: [PAYOUT('2026-11', 'A6', 30, 4875, '特休年度起算日 2026-05-15')] });
  eq('2-9 新紀錄只寫上一年度 → 12 月照發 9,100', payoutOf(s4, '2026-12', 'A6'), [56, 9100]);
  // 新年度的後一個月已發過（例：原本 12 月離職已鎖，之後離職日改到 2027-01）→ 不再發（d1 保護不變）
  const s5 = env([E('A7', { hire_date: '2025-11-15', leave_date: '2027-01-20' })], { run: [RUN('2026-12', 'A7')], item: [PAYOUT('2026-12', 'A7', 56, 9100)], input: [inRow('2027-01', 'A7', 176)] });
  eq('2-10 新年度內更晚的月份（12 月）已發 → 1 月不再發', payoutOf(s5, '2027-01', 'A7'), [0, 0]);
}
{
  // 驗收員的例子：到職 2024-05-15，週年 2026-05-15；5 月已鎖定發舊年度折算（舊紀錄 30H），11 月離職
  const s = env([E('B1', { hire_date: '2024-05-15', leave_date: '2026-11-20' })], { run: [RUN('2026-05', 'B1')], item: [PAYOUT('2026-05', 'B1', 30, 4875)], today: '2026-12-23' });
  const a = info(s, '2026-11', 'B1');
  eq('2-11 hire 2024-05-15：5 月那筆是上一年度（30H ≤ 56H）→ 11 月照發 80H', [a.payout_paid_ym || null, payoutOf(s, '2026-11', 'B1')], [null, [80, 13000]]);
  // 對照（1 號到職，現行行為不變）：到職 2024-05-01，舊年度折算在 4 月 → 11 月照發
  const s2 = env([E('B2', { hire_date: '2024-05-01', leave_date: '2026-11-20' })], { run: [RUN('2026-04', 'B2')], item: [PAYOUT('2026-04', 'B2', 30, 4875)], today: '2026-12-23' });
  eq('2-12 1 號到職：4 月的舊年度折算不算 → 11 月照發 80H', payoutOf(s2, '2026-11', 'B2'), [80, 13000]);
  // 1 號到職、新年度起算月（5 月）已發 → 11 月不發（跟改版前相同）
  const s3 = env([E('B3', { hire_date: '2024-05-01', leave_date: '2026-11-20' })], { run: [RUN('2026-05', 'B3')], item: [PAYOUT('2026-05', 'B3', 30, 4875)], today: '2026-12-23' });
  eq('2-13 1 號到職：5 月（新年度）已發 → 11 月不發（現行行為）', payoutOf(s3, '2026-11', 'B3'), [0, 0]);
  // 1 號到職的邊界：到職 2025-11-01、離職 2026-12-31 → 12 月照發 56H（滿半年那期在 10 月結算）
  const s4 = env([E('B4', { hire_date: '2025-11-01', leave_date: '2026-12-31' })], { input: [inRow('2026-12', 'B4', 176)] });
  eq('2-14 到職 2025-11-01、12 月離職 → 9,100', payoutOf(s4, '2026-12', 'B4'), [56, 9100]);
}

console.log('\n══ #2 第 2 輪：不可重發（風險 A 舊版離職結算、風險 B 人工備註含日期）══');
{
  const RUNR = (ym, id, ratio) => Object.assign(RUN(ym, id), ratio == null ? {} : { ratio });
  // 風險 A：到職 2025-11-15，上一年度 24H 在 5/18～5/20 休完，11/16～11/20 休 36H；舊版（memo 空白）11 月當時是 11/30 離職，結了新年度剩的 20H＝3,250 並鎖定
  const lvA = ['2026-05-18', '2026-05-19', '2026-05-20', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'].map((d) => lv('R1', d, 8)).concat([lv('R1', '2026-11-20', 4)]);
  let s = env([E('R1', { hire_date: '2025-11-15', leave_date: '2027-01-31' })], { leave: lvA, run: [RUNR('2026-11', 'R1', 1)], item: [PAYOUT('2026-11', 'R1', 20, 3250)], input: [inRow('2026-12', 'R1', 176), inRow('2027-01', 'R1', 176)] });
  eq('A-1 舊紀錄 20H＞上一年度剩 0H＝當時是離職結算 → 離職日延到 2027-01：1 月不再發（原本重發 3,250）', payoutOf(s, '2027-01', 'R1'), [0, 0]);
  s = env([E('R1', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { leave: lvA, run: [RUNR('2026-11', 'R1', 1)], item: [PAYOUT('2026-11', 'R1', 20, 3250)], input: [inRow('2026-12', 'R1', 176)] });
  eq('A-2 同上、離職日延到 2026-12-31：12 月不再發', payoutOf(s, '2026-12', 'R1'), [0, 0]);
  const lvC = ['2026-05-18', '2026-05-19', '2026-05-20', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'].map((d) => lv('R2', d, 8));
  s = env([E('R2', { hire_date: '2025-11-15', leave_date: '2027-01-31' })], { leave: lvC, run: [RUNR('2026-11', 'R2', 1)], item: [PAYOUT('2026-11', 'R2', 24, 3900)], input: [inRow('2027-01', 'R2', 176)] });
  eq('A-3 舊紀錄 24H（＝上一年度額度、但上一年度已休完）＝新年度剩的 → 1 月不再發', payoutOf(s, '2027-01', 'R2'), [0, 0]);
  // 舊紀錄那個月在職比例 0.5（11/15 離職當時結算）：時數 24H 沒超過上一年度剩的 24H，仍看得出是離職結算
  s = env([E('R3', { hire_date: '2025-11-15', leave_date: '2027-01-31' })], { run: [RUNR('2026-11', 'R3', 0.5)], item: [PAYOUT('2026-11', 'R3', 24, 3900)], input: [inRow('2027-01', 'R3', 176)] });
  eq('A-4 舊紀錄那個月在職比例 0.5＝當時是離職月 → 1 月不再發', payoutOf(s, '2027-01', 'R3'), [0, 0]);
  // #2 原本的漏發案例要維持：舊紀錄 24H、比例 1、上一年度沒休（剩 24H）＝週年結算 → 12 月照發
  s = env([E('R4', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { run: [RUNR('2026-11', 'R4', 1)], item: [PAYOUT('2026-11', 'R4', 24, 3900)] });
  eq('A-5 舊紀錄＝週年結算（24H、比例 1、上一年度沒休）→ 12 月照發 9,100（#2 不能改壞）', payoutOf(s, '2026-12', 'R4'), [56, 9100]);
  s = env([E('R5', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { leave: [lv('R5', '2026-06-10', 6.25)], run: [RUNR('2026-11', 'R5', 1)], item: [PAYOUT('2026-11', 'R5', 17.8, 2893)] });
  eq('A-6 舊紀錄 17.8H＝上一年度剩 17.75H 取一位（改版前的寫法）→ 仍是週年結算，12 月照發 9,100', payoutOf(s, '2026-12', 'R5'), [56, 9100]);
  // 風險 B：人工輸入的折算列，memo 有日期但不是系統格式 → 當成沒有年度標記、走舊紀錄判斷 → 新年度內已發
  const man = (ym, id, qty, amt, memo) => Object.assign(PAYOUT(ym, id, qty, amt, memo), { source: 'manual' });
  s = env([E('B5', { hire_date: '2025-11-15', leave_date: '2027-01-31' })], { run: [RUNR('2026-12', 'B5')], item: [man('2026-12', 'B5', 56, 9100, '2026-12-31 補發')], input: [inRow('2027-01', 'B5', 176)] });
  eq('B-1 12 月人工列 memo「2026-12-31 補發」已鎖 56H → 1 月不再發（原本重發 9,100）', payoutOf(s, '2027-01', 'B5'), [0, 0]);
  s = env([E('B6', { hire_date: '2025-11-15', leave_date: '2027-01-31' })], { run: [RUNR('2026-12', 'B6')], item: [PAYOUT('2026-12', 'B6', 56, 9100, '特休年度起算日 2026-05-15 補發')], input: [inRow('2027-01', 'B6', 176)] });
  eq('B-2 memo 像系統格式但後面多了字＝不是系統格式 → 當成沒有標記 → 1 月不再發', payoutOf(s, '2027-01', 'B6'), [0, 0]);
  eq('B-3 標記只認整段系統格式（第 4 輪 B4：頭尾有空白也不算）', [S0.call('payAnnualPayoutTags_', '特休年度起算日 2026-05-15、2026-11-15'), S0.call('payAnnualPayoutTags_', ' 特休年度起算日 2026-11-15 '), S0.call('payAnnualPayoutTags_', '特休年度起算日 2026-11-15 '), S0.call('payAnnualPayoutTags_', '2026-12-31 補發'), S0.call('payAnnualPayoutTags_', '補發特休'), S0.call('payAnnualPayoutTags_', '')].map(J),
    [['2026-05-15', '2026-11-15'], [], [], [], [], []]);
}
{
  // 四種 memo 並存（同一份 item 分頁、同一次 payAnnualInfo）：到職都是 2025-11-15
  //  (一) 放在 11 月（新年度起算月＝上一年度週年結算月）、時數 24H＝上一年度結算 → 12 月離職照發 9,100（系統格式要寫上一年度才算上一年度）
  //  (二) 放在 12 月（新年度內）、56H → 2027-01 離職不再發；只有系統格式寫的是別的年度才照發
  const K = [['sys', '特休年度起算日 2026-05-15'], ['blank', ''], ['textDate', '2026-11-30 週年結算'], ['text', '週年結算']];
  const master = [], run = [], item = [], input = [];
  K.forEach(([k, memo], i) => {
    const a = 'M' + i, b = 'N' + i;
    master.push(E(a, { hire_date: '2025-11-15', leave_date: '2026-12-31' }), E(b, { hire_date: '2025-11-15', leave_date: '2027-01-31' }));
    run.push(Object.assign(RUN('2026-11', a), { ratio: 1 }), RUN('2026-12', b));
    item.push(PAYOUT('2026-11', a, 24, 3900, memo), PAYOUT('2026-12', b, 56, 9100, k === 'sys' ? '特休年度起算日 2026-11-15' : memo));
    input.push(inRow('2027-01', b, 176));
  });
  master.push(E('N9', { hire_date: '2025-11-15', leave_date: '2027-01-31' })); run.push(RUN('2026-12', 'N9')); item.push(PAYOUT('2026-12', 'N9', 24, 3900, '特休年度起算日 2026-05-15')); input.push(inRow('2027-01', 'N9', 176));
  const s = env(master, { run, item, input });
  eq('C-1 11 月那筆（上一年度結算）四種 memo：系統格式／空白／人工含日期／人工不含日期 → 12 月都照發 9,100', K.map((x, i) => payoutOf(s, '2026-12', 'M' + i)), K.map(() => [56, 9100]));
  eq('C-2 12 月那筆（新年度內）四種 memo → 1 月都不再發', K.map((x, i) => payoutOf(s, '2027-01', 'N' + i)), K.map(() => [0, 0]));
  eq('C-3 對照：12 月那筆系統格式寫的是上一年度（2026-05-15）→ 1 月照發 9,100', payoutOf(s, '2027-01', 'N9'), [56, 9100]);
}

console.log('\n══ #2 第 3 輪：之後月份的已鎖紀錄也算已發；舊紀錄的分界改用兩種假設的中點；會計看得到的提醒 ══');
{
  const RUNR = (ym, id, ratio) => Object.assign(RUN(ym, id), ratio == null ? {} : { ratio });
  const chk = (s, ym, id) => { const r = s.post('handlePayrollCalc', { ym, store: ST, dry_run: true }); const row = (r.results || []).find((x) => x.emp_id === id); return row ? (row.annual_check || '') : null; };
  /* 1：到職 2024-03-28。2027-03 週年結算上一年度（滿 2 年 10 天）80H 並鎖定；離職日先填 2027-07-31、鎖 7 月（滿 3 年 14 天＝112H）；
        之後離職日改早到 2027-05-31 → 5 月不可再發 112H（原本合計 304H＞兩年度 192H，多發 112×162.5＝18,200）。 */
  const D = (hire, setYm) => {
    const s = env([E('D1', { hire_date: hire, leave_date: '' })], { months: ['2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07'], today: '2027-09-05',
      input: [setYm, '2027-05', '2027-07'].map((m) => inRow(m, 'D1', 176)) });
    const lock = (ym) => { const c = s.post('handlePayrollCalc', { ym, store: ST }); const f = s.post('handlePayrollFinalize', { ym, store: ST, lock: true, operator: 'QA' }); return c.ok && f.ok; };
    const ok3 = lock(setYm);
    s.__DATA.master[0].leave_date = '2027-07-31';
    const ok7 = lock('2027-07');
    s.__DATA.master[0].leave_date = '2027-05-31';
    const items = s.__DATA.item.filter((x) => x.item_key === 'annual_payout').map((x) => [x.ym, Number(x.qty), x.memo]);
    return { ok: ok3 && ok7, items, may: payoutOf(s, '2027-05', 'D1'), a: info(s, '2027-05', 'D1'), note: chk(s, '2027-05', 'D1') };
  };
  let d = D('2024-03-28', '2027-03');
  eq('D-1 已鎖：3 月 80H（上一年度）、7 月 112H（新年度，系統格式）', [d.ok, d.items], [true, [['2027-03', 80, '特休年度起算日 2026-03-28（到職 2024-03-28）'], ['2027-07', 112, '特休年度起算日 2027-03-28（到職 2024-03-28）']]]);
  eq('D-2 離職日改早到 5/31：5 月不再發、標出 7 月已付、沒有提醒（系統格式紀錄）', [d.may, d.a.payout_paid_ym, d.note], [[0, 0], '2027-07', '']);
  d = D('2024-03-01', '2027-02');
  eq('D-3 1 號到職（2024-03-01，2 月週年結算 80H）同一套操作：5 月也不再發（原本一樣會重發 112H）', [d.items.map((x) => [x[0], x[1]]), d.may, d.a.payout_paid_ym], [[['2027-02', 80], ['2027-07', 112]], [0, 0], '2027-07']);
  // 沒有年度標記的舊紀錄在之後的月份：落在這個年度內（到 2027-11）才算；2027-12 起是下一個年度的事，不算
  const late = (ym, id) => env([E(id, { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { run: [RUNR(ym, id, 1)], item: [PAYOUT(ym, id, 56, 9100)] });
  let s = late('2027-11', 'D4');
  eq('D-4 舊紀錄（空白 memo）鎖在 2027-11（這個年度最後一個月）→ 12 月不發、出提醒', [payoutOf(s, '2026-12', 'D4'), /2027-11 有沒有年度標記的舊折算紀錄/.test(chk(s, '2026-12', 'D4'))], [[0, 0], true]);
  s = late('2027-12', 'D5');
  eq('D-5 舊紀錄鎖在 2027-12（下一個年度）→ 不算，12 月照發 9,100、沒有提醒', [payoutOf(s, '2026-12', 'D5'), chk(s, '2026-12', 'D5')], [[56, 9100], '']);

  /* 2：上一年度週年結算月（＝新年度起算月 11 月）沒有年度標記的那筆，比例 1：
        L＝上一年度現在算的剩餘、G＝新年度到 11 月底剩的、F＝上一年度整年額度；
        時數 ≤ min(L＋G／2, F) → 上一年度的週年結算（照發新年度），＞ → 當時月底離職一起結（不發）。 */
  const old11 = (id, qty, leave, hire, leaveDate) => env([E(id, { hire_date: hire || '2025-11-15', leave_date: leaveDate || '2026-12-31' })], { leave: leave || [], run: [RUNR('2026-11', id, 1)], item: [PAYOUT('2026-11', id, qty, Math.round(qty * 162.5))] });
  s = old11('E1', 24, [lv('E1', '2026-06-20', 0.25)]);
  eq('E-1 鎖後補登上一年度 0.25H（L 23.8、G 56、分界 51.8）：24H＝週年結算 → 12 月照發 9,100＋提醒「24H 比剩餘 23.8H 多」', [payoutOf(s, '2026-12', 'E1'), /2026-11 的舊結算紀錄 24H 比上一年度現在算的剩餘 23.8H 多/.test(chk(s, '2026-12', 'E1'))], [[56, 9100], true]);
  s = old11('E2', 24, [lv('E2', '2026-06-20', 8)]);
  eq('E-2 鎖後補登上一年度 8H（L 16、分界 44）→ 照發 9,100＋提醒', [payoutOf(s, '2026-12', 'E2'), /24H 比上一年度現在算的剩餘 16H 多/.test(chk(s, '2026-12', 'E2'))], [[56, 9100], true]);
  s = old11('E3', 24);
  eq('E-3 24H＝上一年度剩的（沒動過請假）→ 照發 9,100、沒有提醒', [payoutOf(s, '2026-12', 'E3'), chk(s, '2026-12', 'E3')], [[56, 9100], '']);
  s = old11('E4', 80);
  eq('E-4 80H（＝24＋56，當時 11/30 離職一起結）→ 不發、出提醒「這次不發」', [payoutOf(s, '2026-12', 'E4'), /這次不發，請人工確認是否已發/.test(chk(s, '2026-12', 'E4'))], [[0, 0], true]);
  s = old11('E5', 23.8, [lv('E5', '2026-06-20', 0.25)]);
  eq('E-5 舊紀錄 23.8H、上一年度補登 0.25H（L 23.8）→ 照發、沒有提醒', [payoutOf(s, '2026-12', 'E5'), chk(s, '2026-12', 'E5')], [[56, 9100], '']);
  // 滿 5 年起兩個年度都是 15 天（120H）：到職 2020-11-15，上一年度 120H 在 2026-03 休完，當時 11/30 離職結了新年度 120H（＝上一年度整年額度）
  const lv15 = Array.from({ length: 15 }, (x, i) => lv('E6', '2026-03-' + String(i + 2).padStart(2, '0'), 8));
  s = old11('E6', 120, lv15, '2020-11-15');
  eq('E-6 兩年度都 120H、上一年度休完（L 0、G 120、分界 60）：120H＝離職結算 → 不發（若拿上一年度整年額度 120H 當分界會重發 19,500）', [info(s, '2026-12', 'E6').quota_h, payoutOf(s, '2026-12', 'E6')], [120, [0, 0]]);
  // 殘餘：鎖後才補登大量上一年度請假（超過 G／2）→ 被當成離職結算而少發，但提醒會出來
  const lv15b = Array.from({ length: 8 }, (x, i) => lv('E7', '2026-03-' + String(i + 2).padStart(2, '0'), 8));
  s = old11('E7', 120, lv15b, '2020-11-15');
  eq('E-7 殘餘：上一年度週年結算 120H 鎖後補登 64H（L 56、分界 116）→ 判成離職結算、不發，但出提醒', [payoutOf(s, '2026-12', 'E7'), /這次不發，請人工確認是否已發/.test(chk(s, '2026-12', 'E7'))], [[0, 0], true]);
  // 當時 11/30 離職、新年度 11 月已休 56H（G 0）：24H＝L → 當成週年結算，但新年度現在也剩 0 → 發 0、沒有提醒
  const lvF = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24'].map((x) => lv('E8', x, 8));
  s = old11('E8', 24, lvF);
  eq('E-8 G＝0（新年度在 11 月已休完）→ 不論判哪一種都發 0', [payoutOf(s, '2026-12', 'E8'), chk(s, '2026-12', 'E8')], [[0, 0], '']);

  // 週年結算不可能超過上一年度整年額度（24H）：上一年度休 10H（L 14、G 56、L＋G／2＝42），舊紀錄 30H＞24H → 一定連新年度一起結了 → 不發
  s = old11('E9', 30, [lv('E9', '2026-06-20', 8), lv('E9', '2026-06-21', 2)]);
  eq('E-9 30H＞上一年度整年額度 24H（分界取 min(42, 24)）→ 不發、出提醒', [payoutOf(s, '2026-12', 'E9'), /這次不發/.test(chk(s, '2026-12', 'E9'))], [[0, 0], true]);
  s = old11('E10', 24, [lv('E10', '2026-06-20', 8), lv('E10', '2026-06-21', 2)]);
  eq('E-10 對照：24H（＝上一年度整年額度，鎖後補登 10H）→ 當成週年結算、照發 9,100＋提醒', [payoutOf(s, '2026-12', 'E10'), /24H 比上一年度現在算的剩餘 14H 多/.test(chk(s, '2026-12', 'E10'))], [[56, 9100], true]);

  /* 3：手動明細（source manual）照抄系統格式也不算年度標記 */
  const man = (ym, id, qty, memo) => Object.assign(PAYOUT(ym, id, qty, Math.round(qty * 162.5), memo), { source: 'manual' });
  s = env([E('F1', { hire_date: '2025-11-15', leave_date: '2027-01-31' })], { run: [RUNR('2026-12', 'F1', 1)], item: [man('2026-12', 'F1', 56, '特休年度起算日 2026-05-15')], input: [inRow('2027-01', 'F1', 176)] });
  eq('F-1 12 月手動列照抄系統格式寫舊年度 → 當成沒有標記、新年度內已發 → 1 月不發＋提醒（原本重發 9,100）', [payoutOf(s, '2027-01', 'F1'), /2026-12 有沒有年度標記的舊折算紀錄/.test(chk(s, '2027-01', 'F1'))], [[0, 0], true]);
  s = env([E('F2', { hire_date: '2025-11-15', leave_date: '2027-01-31' })], { run: [RUNR('2026-12', 'F2', 1)], item: [PAYOUT('2026-12', 'F2', 56, 9100, '特休年度起算日 2026-05-15')], input: [inRow('2027-01', 'F2', 176)] });
  eq('F-2 對照：系統寫的（source auto）同一個 memo → 照年度標記認（上一年度）→ 1 月照發 9,100（直接改試算表才會這樣，系統分不出來）', payoutOf(s, '2027-01', 'F2'), [56, 9100]);

  /* 提醒只給會計：同仁薪資單的特休資料不帶。第 6 輪起提醒文字存在草稿列的 ot_info.annual_check（run 表沒有獨立的 annual_check／payout_check 欄；同仁端一律拿掉，見 fx1223-pay1-r6.test.js） */
  s = old11('G1', 80);
  const c = s.post('handlePayrollCalc', { ym: '2026-12', store: ST });
  const row = (c.results || []).find((x) => x.emp_id === 'G1');
  const runRow = s.__DATA.run.find((r) => r.ym === '2026-12' && r.emp_id === 'G1');
  const my = J(s.call('payMyPayslipFor_', { emp_id: 'G1', name: '代號G1' }, ST, '2026-12'));
  const oiG = JSON.parse(runRow.ot_info || '{}');
  eq('G-1 計算結果有 annual_check；run 表沒有獨立欄位、提醒存在 ot_info.annual_check（第 6 輪）；同仁薪資單的 annual 沒有 payout_check', [!!(row && row.annual_check), !!runRow && !('annual_check' in runRow) && !/payout_check/.test(JSON.stringify(runRow)) && oiG.annual_check === row.annual_check, !!(my && my.annual) && !('payout_check' in my.annual)], [true, true, true]);
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'payroll.html'), 'utf8');
  eq('G-2 薪資計算頁顯示 annual_check（過 esc、橘字同全勤提醒；手機短標「特休折算待確認」）', [/r\.annual_check\?`<span style="color:#b4762a;font-size:calc\(11\.5px \* var\(--fz\)\)"> ⚠ \$\{esc\(r\.annual_check\)\}<\/span>`/.test(html), /\$\{anNote\}<\/small><\/td>/.test(html), /mwt\.push\(\['特休折算待確認',r\.annual_check\]\)/.test(html)], [true, true, true]);
}

console.log('\n══ 第 4 輪：到職日更正（B1）、計時額度兩位（B2）、分界不加容差（B3）、標記只認 auto（B4）、上一年度也查已付（E1／E2）、讀不到不發（E3）、計時轉正職 ══');
{
  /* 規則白話＋手算（M＝39,000 → 折算時薪 162.5；計時時薪 200）：
   *  B1 到職日更正後，舊折算列寫的年度起算日跟現在算的差 1～62 天＝同一個服務年度（對到最近的起算日），已發就不再發＋提醒；差更多＝當成沒有標記、依月份判斷＋提醒。
   *     到職 2025-05-15、11 月離職結 56H＝9,100 鎖定 → 到職改 2025-05-16、離職延到 12/31：12 月 0（第 3 輪重發 9,100）。
   *  B2 計時離職折算額度不先取一位：24×100÷174＝13.7931…H → 13.79H×200＝2,758（第 3 輪 13.8H → 2,760）；11 月以前照舊 2,760。
   *  B3 舊紀錄分界照需求「超過 min(L＋G／2, F) 才算已發」：L 0、G 7.5、F 24 → 分界 3.75；舊紀錄 3.8H＞3.75 → 已發、12 月 0（第 3 輪照發 7.5H＝1,219）。
   *  B4 年度標記只認 source 剛好是 auto、memo 不 trim：source 空白的「特休年度起算日 2026-11-15」24H 列＝沒有標記 → 走舊紀錄判斷（24 ≤ 分界 24）→ 照發 56H＝9,100（第 3 輪 0）。
   *  E1 先離職折算鎖了、再把離職日延後跨過週年：上一年度（settle）也查已付。到職 2025-12-15、11 月結 24H＝3,900 → 離職延到 12/31：12 月只發新年度 56H＝9,100（原本 80H＝13,000）；
   *     延到 2027-03-31：12 月週年 0（原本再發 3,900）、2027-03 離職 56H＝9,100。
   *  E2 1 號到職同理：到職 2026-01-01、11 月離職結 24H → 離職延到 2027-03-31：12 月週年 0（原本 3,900）、3 月 56H＝9,100。
   *  E3 讀不到已付紀錄：這次不發＋提醒（原本當成沒發過照發）。
   *  計時轉正職：舊紀錄分界用那個月鎖定時的身分（計時比例 0.5：F 12、L 2、G 18 → 分界 11；舊紀錄 20H＞11 → 已發、0；用現在的正職身分會算成分界 24 → 照發 46H＝7,475）。 */
  const RUNR = (ym, id, ratio, o) => Object.assign(RUN(ym, id), ratio == null ? {} : { ratio }, o || {});
  const res = (s, ym, id) => { const r = s.post('handlePayrollCalc', { ym, store: ST, dry_run: true }); const row = (r.results || []).find((x) => x.emp_id === id); const it = row && row.earn.find((i) => i.item_key === 'annual_payout'); return { ok: r.ok, pay: it ? [it.qty, it.amount] : [0, 0], memo: it ? (it.memo || '') : '', note: row ? (row.annual_check || '') : null }; };
  const lockM = (s, ym) => { const c = s.post('handlePayrollCalc', { ym, store: ST }); const f = s.post('handlePayrollFinalize', { ym, store: ST, lock: true, operator: 'QA' }); return !!(c.ok && f.ok); };
  const itemsOf = (s, ym, id) => s.__DATA.item.filter((x) => x.item_key === 'annual_payout' && x.ym === ym && x.emp_id === id).map((x) => [Number(x.qty), Number(x.amount), x.memo]);
  const old = (ym, id, qty, o) => Object.assign(PAYOUT(ym, id, qty, Math.round(qty * 162.5)), o || {});

  /* B1 */
  const B1 = (hire1, hire2, ld) => {
    const s = env([E('H1', { hire_date: hire1, leave_date: ld || '2026-11-30' })]);
    const ok = lockM(s, '2026-11'), nov = itemsOf(s, '2026-11', 'H1');
    s.__DATA.master[0].hire_date = hire2; s.__DATA.master[0].leave_date = '2026-12-31';
    return { ok, nov, dec: res(s, '2026-12', 'H1'), a: info(s, '2026-12', 'H1') };
  };
  let b = B1('2025-05-15', '2025-05-16');
  eq('B1-1 審查重現：11 月離職結 56H 鎖定 → 到職日改晚 1 天、離職延到 12/31：12 月 0、標出 11 月已付、提醒會計（第 3 輪重發 9,100）',
    [b.ok, b.nov, b.dec.pay, b.a.payout_paid_ym, /2026-11 已發的折算寫的年度起算日 2026-05-15 跟現在算的 2026-05-16 不同/.test(b.dec.note)], [true, [[56, 9100, '特休年度起算日 2026-05-15（到職 2025-05-15）']], [0, 0], '2026-11', true]);
  b = B1('2025-05-15', '2025-05-14');
  eq('B1-2 到職日改早 1 天：12 月 0＋提醒', [b.dec.pay, /到職日改過/.test(b.dec.note)], [[0, 0], true]);
  b = B1('2025-08-31', '2025-08-30');
  eq('B1-3 月底到職（8/31 → 8/30，年度起算日 2026-08-31 → 2026-08-30）：12 月 0', [b.nov.map((x) => x[2]), b.dec.pay], [['特休年度起算日 2026-08-31（到職 2025-08-31）'], [0, 0]]);
  b = B1('2025-05-15', '2025-06-30');
  eq('B1-4 到職日改晚 46 天（≤ 62 天）：仍認得是同一年度 → 12 月 0＋提醒', [b.dec.pay, /跟現在算的 2026-06-30 不同/.test(b.dec.note)], [[0, 0], true]);
  // 不可漏發：到職 2025-11-15，11 月是滿半年那期的週年結算（24H，標記 2026-05-15）；到職改 2025-11-16、12/31 離職 → 那筆對到滿半年那期（2026-05-16），新年度照發 56H
  {
    const s = env([E('H2', { hire_date: '2025-11-15', leave_date: '' })]);
    const ok = lockM(s, '2026-11');
    s.__DATA.master[0].hire_date = '2025-11-16'; s.__DATA.master[0].leave_date = '2026-12-31';
    const d = res(s, '2026-12', 'H2');
    eq('B1-5 上一年度的週年結算（標記 2026-05-15）到職改 1 天後對到上一年度 → 12 月照發 56H＝9,100、提醒「當成別的年度、照發」',
      [ok, itemsOf(s, '2026-11', 'H2'), d.pay, d.memo, /系統當成別的年度、這次照發 2026-11-16 起的年度/.test(d.note)], [true, [[24, 3900, '特休年度起算日 2026-05-15（到職 2025-11-15）']], [56, 9100], '特休年度起算日 2026-11-16（到職 2025-11-16）', true]);
  }
  b = B1('2025-05-15', '2025-02-10');
  eq('B1-6 到職日改早 94 天（＞62 天，認不出年度）：退回月份判斷（11 月在這個年度內）→ 12 月 0＋提醒「差超過 62 天」', [b.dec.pay, /2026-11 已發的折算寫的年度起算日 2026-05-15 跟現在的到職日差超過 62 天/.test(b.dec.note)], [[0, 0], true]);
  eq('B1-7 payAnnualTagNear_：差 1 天、0 天、月底夾限 0 天、94 天',
    [['2025-05-16', '2026-05-15'], ['2025-11-15', '2026-05-15'], ['2025-08-30', '2026-02-28'], ['2025-02-10', '2026-05-15']].map((x) => J(S0.call('payAnnualTagNear_', x[0], x[1]))),
    [{ ps: '2026-05-16', d: 1 }, { ps: '2026-05-15', d: 0 }, { ps: '2026-02-28', d: 0 }, { ps: '2026-02-10', d: 94 }]);

  /* B2：計時，到職 2026-05-15、已投保、時薪 200（滿勤／年資加給 0），2026-05～11 每月 100H 已結算 */
  const PTC = [{ key: 'pt_attend_plus', value: 0, note: '', store: '' }, { key: 'pt_tenure_plus', value: 0, note: '', store: '' }];
  const ptRun = (to) => ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].filter((m) => m <= to).map((ym) => Object.assign(RUN(ym, 'T1'), { total_hours: 100, support_hours: 0, is_full_time: false }));
  const PT = (ld) => H.ptEmp({ emp_id: 'T1', name: '代號T1', store: ST, health_ins: 0, labor_ins: 500, wage: 200, hire_date: '2026-05-15', leave_date: ld });
  let s = env([PT('2026-12-20')], { run: ptRun('2026-11'), config: PTC });
  let a = info(s, '2026-12', 'T1');
  // 2026-12-30 主管改：計時特休 2027/1/1 起才發放 → 2026 年起算的這一期沒有額度、不折（原本 B2-1 13.79H＝2,758、B2-2 13.54H＝2,708；B2-3 是 2026-11 薪資，照舊）；進位規則改由 pt-annual-from-2027 4-1、4-2 守
  eq('B2-1 計時 12/20 離職：2026-11-15 起算那期沒有特休、不折', [res(s, '2026-12', 'T1').pay, a], [[0, 0], null]);
  s = env([PT('2026-12-20')], { run: ptRun('2026-11'), config: PTC, leave: [lv('T1', '2026-12-16', 0.25)] });
  eq('B2-2 同上、12/16 休 0.25H：不折', res(s, '2026-12', 'T1').pay, [0, 0]);
  s = env([PT('2026-11-20')], { run: ptRun('2026-10'), config: PTC, today: '2026-12-23' });
  eq('B2-3 11 月（PAY_HALFUP_FROM 之前）照舊先取一位：13.8H＝2,760', res(s, '2026-11', 'T1').pay, [13.8, 2760]);

  /* B3：到職 2025-11-02，改版前 11/30 離職當時鎖了 11 月（比例 1、auto、memo 空白）；之後滿半年那期已休改成 24H（L 0）、新年度 11 月已休 48.5H（G 7.5）、F 24 → 分界 3.75 */
  const lvB3 = (id) => [lv(id, '2026-06-10', 8), lv(id, '2026-06-11', 8), lv(id, '2026-06-12', 4.25), lv(id, '2026-10-05', 3.75)]
    .concat(['03', '04', '05', '06', '09', '10'].map((d) => lv(id, '2026-11-' + d, 8))).concat([lv(id, '2026-11-11', 0.5)]);
  const B3 = (id, qty) => env([E(id, { hire_date: '2025-11-02', leave_date: '2026-12-31' })], { leave: lvB3(id), run: [RUNR('2026-11', id, 1)], item: [old('2026-11', id, qty)] });
  let d = res(B3('Q1', 3.8), '2026-12', 'Q1');
  eq('B3-1 審查重現：舊紀錄 3.8H＞分界 3.75 → 已發、12 月 0＋提醒「這次不發」（第 3 輪多加 0.05H 照發 7.5H＝1,219）', [d.pay, /這次不發，請人工確認是否已發/.test(d.note)], [[0, 0], true]);
  d = res(B3('Q2', 3.75), '2026-12', 'Q2');
  eq('B3-2 舊紀錄剛好等於分界 3.75 → 當成上一年度結算、照發 7.5H＝1,218.75 → 1,219＋提醒「照發新年度」', [d.pay, /3\.75H 比上一年度現在算的剩餘 0H 多/.test(d.note)], [[7.5, 1219], true]);
  // 浮點：滿 5 年兩個年度都 120H，上一年度已休 96.25H（L 23.8）、新年度 11 月已休 64H（G 56）→ 分界 23.8＋28＝51.8（浮點跟 51.8 差一個位元）
  const lvF = (id) => Array.from({ length: 12 }, (x, i) => lv(id, '2026-03-' + String(i + 2).padStart(2, '0'), 8)).concat([lv(id, '2026-03-16', 0.25)])
    .concat(['16', '17', '18', '19', '20', '21', '22', '23'].map((x) => lv(id, '2026-11-' + x, 8)));
  const B3f = (id, qty) => env([E(id, { hire_date: '2020-11-15', leave_date: '2026-12-31' })], { leave: lvF(id), run: [RUNR('2026-11', id, 1)], item: [old('2026-11', id, qty)] });
  eq('B3-3 分界 51.8：舊紀錄 51.8H（＝分界）→ 照發新年度 56H＝9,100；51.9H（超過）→ 0',
    [res(B3f('Q3', 51.8), '2026-12', 'Q3').pay, res(B3f('Q4', 51.9), '2026-12', 'Q4').pay], [[56, 9100], [0, 0]]);

  /* B4：到職 2025-11-15、12/31 離職；11 月已鎖 24H、比例 1，memo「特休年度起算日 2026-11-15」 */
  const B4 = (id, o) => env([E(id, { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { run: [RUNR('2026-11', id, 1)], item: [old('2026-11', id, 24, Object.assign({ memo: '特休年度起算日 2026-11-15' }, o))] });
  eq('B4-1 審查重現：source 空白 → 不是系統標記、走舊紀錄判斷（24 ≤ 分界 24＝上一年度結算）→ 12 月照發 9,100（第 3 輪 0）', res(B4('U1', { source: '' }), '2026-12', 'U1').pay, [56, 9100]);
  eq('B4-2 source 其他值（import）→ 同上 9,100', res(B4('U2', { source: 'import' }), '2026-12', 'U2').pay, [56, 9100]);
  eq('B4-3 source auto 但 memo 頭尾有空白 → 不是系統寫的 → 9,100', [res(B4('U3', { memo: ' 特休年度起算日 2026-11-15' }), '2026-12', 'U3').pay, res(B4('U4', { memo: '特休年度起算日 2026-11-15 ' }), '2026-12', 'U4').pay], [[56, 9100], [56, 9100]]);
  eq('B4-4 對照：source auto、整段系統格式 → 新年度已發 → 0', res(B4('U5', {}), '2026-12', 'U5').pay, [0, 0]);
  eq('B4-5 對照：改版前的 auto 列（memo 空白）照舊走舊紀錄判斷 → 9,100', res(B4('U6', { memo: '' }), '2026-12', 'U6').pay, [56, 9100]);

  /* E1／E2：先離職折算鎖了，再把離職日延後跨過週年 */
  const EX = (id, hire, ld1) => { const s = env([E(id, { hire_date: hire, leave_date: ld1 })]); const ok = lockM(s, '2026-11'); return { s, ok, nov: itemsOf(s, '2026-11', id) }; };
  let x = EX('W1', '2025-12-15', '2026-11-30');
  x.s.__DATA.master[0].leave_date = '2026-12-31';
  d = res(x.s, '2026-12', 'W1');
  eq('E1-1 審查重現：11 月離職結半年 24H 鎖定 → 離職延到 12/31：12 月只發新年度 56H＝9,100、memo 只寫新年度（原本 80H＝13,000）',
    [x.ok, x.nov, d.pay, d.memo, info(x.s, '2026-12', 'W1').payout_paid_ym], [true, [[24, 3900, '特休年度起算日 2026-06-15（到職 2025-12-15）']], [56, 9100], '特休年度起算日 2026-12-15（到職 2025-12-15）', '2026-11']);
  x = EX('W2', '2025-12-15', '2026-11-30');
  x.s.__DATA.master[0].leave_date = '2027-03-31';
  d = res(x.s, '2026-12', 'W2');
  const okDec = lockM(x.s, '2026-12');
  eq('E1-2 離職延到 2027-03-31：12 月週年 0（原本再發 3,900）；3 月離職 56H＝9,100（合計 24＋56＝80H＝兩個年度額度）', [d.pay, okDec, res(x.s, '2027-03', 'W2').pay], [[0, 0], true, [56, 9100]]);
  s = env([E('W3', { hire_date: '2025-12-15', leave_date: '2026-12-31' })], { run: [RUNR('2026-11', 'W3', 1)], item: [old('2026-11', 'W3', 24)] });
  d = res(s, '2026-12', 'W3');
  eq('E1-3 改版前的舊紀錄（11 月 24H、memo 空白）在滿半年那期內 → 上一年度算已發、只發新年度 9,100＋提醒', [d.pay, /2026-11 有沒有年度標記的舊折算紀錄/.test(d.note)], [[56, 9100], true]);
  s = env([E('W4', { hire_date: '2025-12-15', leave_date: '' }), E('W5', { hire_date: '2025-12-15', leave_date: '2026-12-31' })]);
  eq('E1-4 對照（一般人，沒有先發過）：12 月週年 24H＝3,900；12/31 離職 80H＝13,000；都沒有提醒', [res(s, '2026-12', 'W4').pay, res(s, '2026-12', 'W5').pay, res(s, '2026-12', 'W4').note, res(s, '2026-12', 'W5').note], [[24, 3900], [80, 13000], '', '']);
  x = EX('W6', '2026-01-01', '2026-11-30');
  x.s.__DATA.master[0].leave_date = '2027-03-31';
  d = res(x.s, '2026-12', 'W6');
  const okDec6 = lockM(x.s, '2026-12');
  eq('E2-1 1 號到職（2026-01-01）：11 月離職結半年 24H 鎖定 → 離職延到 2027-03-31：12 月週年 0（原本 3,900）；3 月 56H＝9,100',
    [x.nov, d.pay, okDec6, res(x.s, '2027-03', 'W6').pay], [[[24, 3900, '特休年度起算日 2026-07-01（到職 2026-01-01）']], [0, 0], true, [56, 9100]]);
  x = EX('W7', '2026-01-01', '2026-11-30');
  x.s.__DATA.master[0].leave_date = '2026-12-31';
  eq('E2-2 1 號到職、離職只延到 12/31（同一個年度）：12 月 0（d1 本來就擋）', res(x.s, '2026-12', 'W7').pay, [0, 0]);

  /* E3：讀不到已付紀錄（只在 payAnnualInfo 裡讓 item 讀取失敗；其他地方照常） */
  {
    const s = env([E('V1', { hire_date: '2025-11-15', leave_date: '2026-12-31' }), E('V2', { hire_date: '2024-03-10' }), E('V3', { hire_date: '2024-12-10' })]);
    vm.runInContext("var __pr0 = payRead, __FAIL = false, __ai0 = payAnnualInfo; payRead = function (k) { if (__FAIL && k === 'item') throw new Error('讀不到'); return __pr0(k); }; payAnnualInfo = function () { __FAIL = true; try { return __ai0.apply(this, arguments); } finally { __FAIL = false; } };", s);
    const r = s.post('handlePayrollCalc', { ym: '2026-12', store: ST, dry_run: true });
    const g = (id) => { const row = r.results.find((y) => y.emp_id === id); const it = row.earn.find((i) => i.item_key === 'annual_payout'); return [it ? it.amount : 0, /讀不到已發的折算紀錄/.test(row.annual_check || '')]; };
    eq('E3-1 讀不到已付紀錄：計算照常完成；12 月離職（V1）、12 月週年（V3）都先不發＋提醒；不是折算月的人（V2）沒有提醒（原本當成沒發過照發）',
      [r.ok, g('V1'), g('V3'), g('V2'), info(s, '2026-12', 'V1').payout_h], [true, [0, true], [0, true], [0, false], 0]);
  }

  /* 計時轉正職（審查第三節殘餘風險 1、第六節最後一項）：到職 2025-11-15，2026-11 當時是計時（工時比例 0.5）、11/30 離職結了 20H（上一年度剩 2H＋新年度到月底剩 18H），改版前鎖定（memo 空白）；
     12 月起改正職、離職日延到 12/31。上一年度休 10H（6/10、6/11），新年度 11/16、11/17 休 10H。 */
  const ptHist = (id, withFt) => ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']
    .map((ym) => Object.assign(RUN(ym, id), { total_hours: 87, support_hours: 0 }, withFt ? { is_full_time: false } : {}))
    .concat([RUNR('2026-11', id, 1, withFt ? { is_full_time: false } : {})]);
  const lvP = (id) => [lv(id, '2026-06-10', 8), lv(id, '2026-06-11', 2), lv(id, '2026-11-16', 8), lv(id, '2026-11-17', 2)];
  s = env([E('X1', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { leave: lvP('X1'), run: ptHist('X1', true), item: [old('2026-11', 'X1', 20)] });
  d = res(s, '2026-12', 'X1');
  eq('P-1 計時轉正職：分界用當時的計時身分重建（F 12、L 2、G 18 → 11），20H＞11＝當時已一起結 → 12 月 0＋提醒（用現在的正職身分會照發 46H＝7,475）', [d.pay, /這次不發/.test(d.note)], [[0, 0], true]);
  s = env([E('X2', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { leave: lvP('X2'), run: ptHist('X2', false), item: [old('2026-11', 'X2', 20)] });
  d = res(s, '2026-12', 'X2');
  eq('P-2 殘餘：鎖定列沒有身分欄 → 只能用現在的身分（正職：L 14、G 46、F 24 → 分界 24）→ 照發 46H＝7,475，但提醒「照發新年度、請確認」', [d.pay, /20H 比上一年度現在算的剩餘 14H 多/.test(d.note)], [[46, 7475], true]);
  // 同仁端：特休資料不帶 payout_check（給會計看）；payout_ps（只有年度起算日）照第 3 輪留著——拿掉要連守門測試 web-payslip-identity 的舊基準一起改，留給主管決定
  s = env([E('Y1', { hire_date: '2025-12-15', leave_date: '2026-12-31' })]);
  const my = J(s.call('payMyPayslipFor_', { emp_id: 'Y1', name: '代號Y1' }, ST, '2026-12'));
  eq('P-3 同仁薪資單的 annual 沒有 payout_check；會計計算結果寫 memo（兩個年度）', [!!(my && my.annual), my && my.annual && ('payout_check' in my.annual), res(s, '2026-12', 'Y1').memo],
    [true, false, '特休年度起算日 2026-06-15、2026-12-15（到職 2025-12-15）']);
}

console.log('\n══ #3 只有跨店支援的手動列不蓋掉請假表的特休 ══');
{
  const supOnly = { ym: '2026-12', emp_id: 'C1', store: ST, hours: 0, extra_ot: 0, deduct_days: 0, support: '[]', hours_manual: '0', annual_h: 0 };
  const m = () => [E('C1', { hire_date: '2026-06-01', leave_date: '2026-12-31' })];
  let s = env(m(), { input: [supOnly], leave: [lv('C1', '2026-12-03', 8)], today: '2027-01-05' });
  let a = info(s, '2026-12', 'C1');
  eq('3-1 僅支援列＋12/03 特休 8H：已用 8、剩 16、折算 2,600', [a.used_h, a.left_h, payoutOf(s, '2026-12', 'C1')], [8, 16, [16, 2600]]);
  s = env(m(), { input: [], leave: [lv('C1', '2026-12-03', 8)], today: '2027-01-05' });
  eq('3-2 對照：沒有手動列 → 一樣 2,600', payoutOf(s, '2026-12', 'C1'), [16, 2600]);
  s = env(m(), { input: [Object.assign({}, supOnly, { hours_manual: '1', hours: 176 })], leave: [lv('C1', '2026-12-03', 8)], today: '2027-01-05' });
  a = info(s, '2026-12', 'C1');
  eq('3-3 整月手動列（hours_manual=1、特休 0）照舊以手動為準：已用 0、折算 3,900', [a.used_h, payoutOf(s, '2026-12', 'C1')], [0, [24, 3900]]);
  // 僅支援列在前一個月（同一個特休年度內）：那個月請假表的特休也要算
  const m2 = () => [E('C2', { hire_date: '2026-05-01', leave_date: '2026-12-31' })];
  s = env(m2(), { input: [Object.assign({}, supOnly, { emp_id: 'C2', ym: '2026-11' })], leave: [lv('C2', '2026-11-10', 4)], today: '2027-01-05' });
  a = info(s, '2026-12', 'C2');
  eq('3-4 僅支援列在 11 月、11/10 特休 4H：12 月已用 4、剩 20、折算 3,250', [a.used_h, a.left_h, payoutOf(s, '2026-12', 'C2')], [4, 20, [20, 3250]]);
}

console.log('\n══ #4 折算用沒取整的剩餘時數；畫面一位小數不變 ══');
{
  const m = () => [E('D1', { hire_date: '2026-06-01', leave_date: '2026-12-31' })];
  const one = (h) => { const s = env(m(), { leave: [lv('D1', '2026-12-03', h)], today: '2027-01-05' }); const a = info(s, '2026-12', 'D1'); return [a.used_h, a.left_h, payoutOf(s, '2026-12', 'D1')]; };
  eq('4-1 休 6.25H：畫面 6.3／17.8，折算 17.75H＝2,884', one(6.25), [6.3, 17.8, [17.75, 2884]]);
  eq('4-2 休 0.25H：畫面 0.3／23.8，折算 23.75H＝round(3,859.375)＝3,859', one(0.25), [0.3, 23.8, [23.75, 3859]]);
  eq('4-3 休 0.75H：畫面 0.8／23.3，折算 23.25H＝round(3,778.125)＝3,778', one(0.75), [0.8, 23.3, [23.25, 3778]]);
  eq('4-4 休 8H（整數，跟改版前相同）：2,600', one(8), [8, 16, [16, 2600]]);
  // 週年結算（沒離職）：到職 2025-12-15，滿半年那期 2026-06-15～2026-12-14，12 月結算；期內休 6.25H
  let s = env([E('D2', { hire_date: '2025-12-15' })], { leave: [lv('D2', '2026-08-10', 6.25)], input: [inRow('2026-12', 'D2', 176)], today: '2027-01-05' });
  eq('4-5 週年結算路徑：17.75H＝2,884', payoutOf(s, '2026-12', 'D2'), [17.75, 2884]);
  // 離職結算＋舊年度一起結：12/20 離職、舊年度剩 17.75H、新年度 56H 已休 0.75H → 17.75＋55.25＝73H＝11,862.5 → 11,863
  s = env([E('D3', { hire_date: '2025-12-15', leave_date: '2026-12-20' })], { leave: [lv('D3', '2026-08-10', 6.25), lv('D3', '2026-12-16', 0.75)], today: '2027-01-05' });
  const a3 = info(s, '2026-12', 'D3');
  eq('4-6 離職＋舊年度一起結：73H＝11,863，memo 涵蓋兩個年度', [a3.payout_h, a3.payout_ps, payoutOf(s, '2026-12', 'D3')], [73, ['2026-06-15', '2026-12-15'], [73, 11863]]);
  // 2026-11 以前照舊（先取一位）：到職 2026-05-01、11/30 離職、11/03 休 0.25H → 23.8H×162.5＝3,867.5 → 3,868
  s = env([E('D4', { hire_date: '2026-05-01', leave_date: '2026-11-30' })], { leave: [lv('D4', '2026-11-03', 0.25)], today: '2026-12-23' });
  eq('4-7 11 月（生效月之前）照舊 23.8H＝3,868', payoutOf(s, '2026-11', 'D4'), [23.8, 3868]);
}

/* ───────── payCalcOne 直接算（加班、遲到早退）───────── */
const S = H.load({ today: '2027-01-06', now: '2027-01-06T10:00:00+08:00' });
const calc = (ym, e, att) => J(S.call('payCalcOne', e, ym, H.baseAtt(att || {}), Object.assign({}, H.cfg, { late_deduct: true }), 9));
const amt = (r, k) => { const x = [].concat(r.earn, r.ded).find((i) => i.item_key === k); return x ? x.amount : null; };
const daily = (ym, days, kinds, hol) => { const d = { dates: [], sched: {}, day_h: {}, day_leave: {}, hol: {}, until: ym + '-' + (ym === '2026-11' ? '30' : '31') };
  const n = ym === '2026-11' ? 30 : 31;
  for (let i = 1; i <= n; i++) { const k = ym + '-' + ('0' + i).slice(-2); d.dates.push(k); d.sched[k] = { t: (kinds || {})[k] || 'W', s: 'A' }; }
  Object.keys(days || {}).forEach((k) => { d.day_h[k] = days[k]; }); (hol || []).forEach((k) => { d.hol[k] = true; }); return d; };
const z = (o) => H.ftEmp(Object.assign({ skill_allow: 0, night_allow: 0, attend_cap: 0 }, o));

console.log('\n══ #7 加班、國定假日加發剛好 x.5 元進位 ══');
{
  eq('7-1 底薪 30,500 休息日 6H：1,189.5 → 1,190', amt(calc('2026-12', z({ base: 30500 }), { hours: 6, daily: daily('2026-12', { '2026-12-06': 6 }, { '2026-12-06': 'H' }) }), 'ot_rest'), 1190);
  eq('7-2 底薪 31,600 國定假日 7.5H：987.5 → 988', amt(calc('2026-12', z({ base: 31600 }), { hours: 7.5, daily: daily('2026-12', { '2026-12-25': 7.5 }, {}, ['2026-12-25']) }), 'ot_hol'), 988);
  eq('7-3 11 月（生效月之前）同樣輸入照舊 1,189', amt(calc('2026-11', z({ base: 30500 }), { hours: 6, daily: daily('2026-11', { '2026-11-08': 6 }, { '2026-11-08': 'H' }) }), 'ot_rest'), 1189);
  eq('7-4 不是 x.5 的照舊：底薪 36,000 上班日 12H＝402＋501', calc('2026-12', z({ base: 36000 }), { hours: 12, daily: daily('2026-12', { '2026-12-09': 12 }) }).earn.filter((x) => /^ot_/.test(x.item_key)).map((x) => [x.item_key, x.amount]), [['ot_w43', 402], ['ot_w53', 501]]);
  // 掃一輪：休息日 2～12H × 底薪 28,000～45,000，精確值剛好 x.5 的全部要進位、其他全部等於精確四捨五入
  let ties = 0, wrong = 0, ex = null;
  for (let base = 28000; base <= 45000; base += 100) [2, 3, 4, 6, 7.5, 8, 10, 12].forEach((h) => {
    const q4 = Math.round(h * 4), r43 = Math.min(q4, 8), r53 = Math.min(Math.max(q4 - 8, 0), 24), r83 = Math.max(q4 - 32, 0);   // 以 0.25 小時為單位
    const num = (r43 * 134 + r53 * 167 + r83 * 267) * base, den = 24000 * 4;   // 精確值＝num/den
    const want = Math.floor((2 * num + den) / (2 * den));                         // 四捨五入（半數進位）
    if ((2 * num) % den === 0 && ((2 * num) / den) % 2 === 1) ties++;
    const got = amt(calc('2026-12', z({ base }), { hours: h, daily: daily('2026-12', { '2026-12-06': h }, { '2026-12-06': 'H' }) }), 'ot_rest');
    if (got !== want) { wrong++; ex = ex || { base, h, want, got }; }
  });
  eq('7-5 休息日掃描（' + ties + ' 個剛好 x.5）：全部等於精確四捨五入', [wrong, ex], [0, null]);
}

console.log('\n══ #8 遲到、早退按分鐘扣 x.5 元進位 ══');
{
  const e = z({ base: 30000, skill_allow: 1000, night_allow: 3000, attend_cap: 3000 });
  eq('8-1 月基數 37,000 遲到 36 分：92.5 → 93', amt(calc('2026-12', e, { hours: 176, late_min: 36, daily: daily('2026-12', {}) }), 'late_deduct'), 93);
  const e2 = z({ base: 41000, skill_allow: 2000, attend_cap: 3000 });
  eq('8-2 月基數 46,000 遲到 18 分：57.5 → 58', amt(calc('2026-12', e2, { hours: 176, late_min: 18, daily: daily('2026-12', {}) }), 'late_deduct'), 58);
  eq('8-3 早退 18 分同上：58', amt(calc('2026-12', e2, { hours: 176, early_min: 18, daily: daily('2026-12', {}) }), 'early_deduct'), 58);
  eq('8-4 11 月（生效月之前）照舊 92／57', [amt(calc('2026-11', e, { hours: 176, late_min: 36, daily: daily('2026-11', {}) }), 'late_deduct'), amt(calc('2026-11', e2, { hours: 176, early_min: 18, daily: daily('2026-11', {}) }), 'early_deduct')], [92, 57]);
  const r = calc('2026-12', e, { hours: 176, late_min: 36, daily: daily('2026-12', {}) });
  eq('8-5 單價欄照舊顯示每分鐘費率兩位（37,000÷14,400＝2.57）', r.ded.find((x) => x.item_key === 'late_deduct').rate, 2.57);
  eq('8-6 計時（非小辛辣、沒有加給）：時薪 183 遲到 10 分＝30.5 → 31', amt(calc('2026-12', H.ptEmp({ wage: 183, hire_date: '2026-11-01', store: 'CF' }), { hours: 100, late_min: 10, daily: daily('2026-12', {}) }), 'late_deduct'), 31);
  // 掃一輪：基數 30,000～46,000 × 1～60 分，全部等於精確四捨五入
  let wrong = 0, ex = null;
  for (let m = 30000; m <= 46000; m += 250) for (let min = 1; min <= 60; min++) {
    const want = Math.floor((2 * m * min + 14400) / 28800);
    const got = amt(calc('2026-12', z({ base: m }), { hours: 176, late_min: min, daily: daily('2026-12', {}) }), 'late_deduct');
    if (got !== want) { wrong++; ex = ex || { m, min, want, got }; break; }
  }
  eq('8-7 遲到掃描（基數 × 1～60 分）：全部等於精確四捨五入', [wrong, ex], [0, null]);
}

console.log('\n══ 第 5 輪：別店同工號不同人（X1）、同店換人（R5）、週年結算不認手動明細（R1）、memo 帶到職日（R3）══');
{
  /* 規則白話（2026-12-24 主管同意，只修這三處；M＝39,000 → 折算時薪 162.5）：
   *  X1／R5 已付紀錄是「這個人的」才算：那一列鎖定時 run 的姓名跟這個人主檔姓名不同（全形半形、空白差異當同一人）＝別人的，不算已發、也不出「到職日改過？」。
   *     姓名相同（同一人調店）照舊算已發；run 列或主檔沒有姓名＝認不出 → 照舊當成這個人的（從嚴）＋提醒。
   *  R1 週年結算那一路遇到手動明細（source manual）不算已發、只提醒（金額同主線）；離職結算那一路不變（第 4 輪：月份在年度內＝已發）。
   *  R3 memo 寫「特休年度起算日 …（到職 YYYY-MM-DD）」；括號那段可有可無；memo 的到職日跟現在主檔不同一律提醒，金額判斷不變。
   * 手算：
   *  X1-1 乙店代號Y 到職 2025-06-01，2027-05 週年結上一年度 7 日＝56H×162.5＝9,100；甲店同工號代號X 2026-08 已鎖 24H 不算 → 9,100（第 4 輪 0）。
   *  X1-3 同上但代號Y 2027-03-31 離職：這個年度 2026-06-01 起 56H 都沒休 → 9,100（主線與第 4 輪都 0）。
   *  T-1 同一人（代號P，到職 2025-06-01）甲店 2026-11 離職結算 56H 已鎖（標記 2026-06-01）→ 調到乙店，2027-05 週年同一年度 → 0（不重發）。
   *  R5-1 同店換人：前一位 2026-08 已鎖 24H；後一位到職 2026-09-15，2027-09 結半年 3 日＝24H＝3,900，沒有提醒。
   *  R1-1 到職 2025-05-15、2026-09 手動補 2H 已鎖 → 2027-05 週年 56H＝9,100＋提醒（第 4 輪 0）。
   *  R1-3 同上但 2027-03-31 離職：離職那一路照第 4 輪，手動列在年度內＝已發 → 0＋「當成已發」提醒。
   *  R3-1 原到職 2026-01-28、2027-01 鎖 24H（標記 2026-07-28（到職 2026-01-28））→ 到職改 2025-07-28：2027-07 金額照第 4 輪（0）＋到職日不同的提醒。 */
  const STB = 'SSLB';
  const envB = (master, o) => {
    const s = env(master, Object.assign({ months: ['2026-08', '2026-09', '2026-11', '2026-12', '2027-01', '2027-03', '2027-05', '2027-07', '2027-09'], today: '2027-10-05' }, o || {}));
    s.__DATA.store.push({ code: STB, name: '乙店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' });
    s.__CLOCK[STB] = { roster: master.filter((m) => m.store === STB).map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: [], events: [], leave: [], requests: [] };
    return s;
  };
  const resB = (s, ym, st, id) => {
    const r = s.post('handlePayrollCalc', { ym, store: st, dry_run: true });
    const row = (r.results || []).find((x) => x.emp_id === id);
    const it = row && row.earn.find((i) => i.item_key === 'annual_payout');
    return { ok: !!r.ok, pay: it ? [Number(it.qty), Number(it.amount)] : [0, 0], memo: it ? it.memo : '', note: (row && row.annual_check) || '' };
  };
  const runAt = (ym, id, st, nm) => Object.assign(RUN(ym, id), { store: st, name: nm });
  const payAt = (ym, id, st, qty, memo, src) => Object.assign(PAYOUT(ym, id, qty, Math.round(qty * 162.5), memo), { store: st }, src ? { source: src } : {});
  const AS_PAID = /當成已發|當成這個年度已發|當成同一年度已發/;

  /* X1 別店同工號、姓名不同 */
  for (const [tag, memo] of [['沒有標記', ''], ['有標記', '特休年度起算日 2026-02-20']]) {
    const s = envB([E('E05', { name: '代號X', hire_date: '2025-02-20' }), E('E05', { name: '代號Y', hire_date: '2025-06-01', store: STB })],
      { run: [runAt('2026-08', 'E05', ST, '代號X')], item: [payAt('2026-08', 'E05', ST, 24, memo)], input: [Object.assign(inRow('2027-05', 'E05', 176), { store: STB })] });
    const r = resB(s, '2027-05', STB, 'E05');
    eq('X1-' + (tag === '沒有標記' ? 1 : 2) + ' 別店同工號不同人（甲店那筆' + tag + '）：乙店代號Y 2027-05 週年 56H＝9,100（第 4 輪 0）；提醒是「姓名不同、當成別人的」，沒有「當成已發」',
      [r.ok, r.pay, /同工號但姓名不同/.test(r.note), AS_PAID.test(r.note)], [true, [56, 9100], true, false]);
  }
  {
    const s = envB([E('E05', { name: '代號X', hire_date: '2025-02-20' }), E('E05', { name: '代號Y', hire_date: '2025-06-01', store: STB, leave_date: '2027-03-31' })],
      { run: [runAt('2026-08', 'E05', ST, '代號X')], item: [payAt('2026-08', 'E05', ST, 24, '')], input: [Object.assign(inRow('2027-03', 'E05', 176), { store: STB })] });
    const r = resB(s, '2027-03', STB, 'E05');
    eq('X1-3 別店同工號不同人，代號Y 2027-03 離職：56H＝9,100（主線與第 4 輪都 0）', [r.ok, r.pay, AS_PAID.test(r.note)], [true, [56, 9100], false]);
  }
  /* 同一人調店（姓名、到職日相同）：同一年度不重發 */
  {
    const P = (o) => E('P1', Object.assign({ name: '代號P', hire_date: '2025-06-01', store: STB }, o || {}));
    let s = envB([P()], { run: [runAt('2026-11', 'P1', ST, '代號P')], item: [payAt('2026-11', 'P1', ST, 56, '特休年度起算日 2026-06-01（到職 2025-06-01）')], input: [Object.assign(inRow('2027-05', 'P1', 176), { store: STB })] });
    let r = resB(s, '2027-05', STB, 'P1');
    eq('T-1 同一人調店：甲店 2026-11 已鎖 56H（標記 2026-06-01）→ 乙店 2027-05 週年同一年度 0、不出姓名提醒', [r.ok, r.pay, /姓名/.test(r.note)], [true, [0, 0], false]);
    s = envB([P()], { run: [runAt('2026-08', 'P1', ST, '代號 P')], item: [payAt('2026-08', 'P1', ST, 24, '')], input: [Object.assign(inRow('2027-05', 'P1', 176), { store: STB })] });
    r = resB(s, '2027-05', STB, 'P1');
    eq('T-2 同一人調店、舊紀錄沒有標記、run 姓名多一個空白（正規化後相同）：照舊算已發 0＋「當成已發」提醒（同第 4 輪）', [r.pay, /2026-08 有沒有年度標記的舊折算紀錄/.test(r.note), /姓名/.test(r.note)], [[0, 0], true, false]);
    s = envB([P({ leave_date: '2027-03-31' })], { run: [runAt('2026-11', 'P1', ST, '代號Ｐ')], item: [payAt('2026-11', 'P1', ST, 56, '特休年度起算日 2026-06-01')], input: [Object.assign(inRow('2027-03', 'P1', 176), { store: STB })] });
    r = resB(s, '2027-03', STB, 'P1');
    eq('T-3 同一人調店後離職（舊格式標記、run 姓名全形Ｐ）：同一年度已發 → 0', [r.pay, /姓名/.test(r.note)], [[0, 0], false]);
  }
  /* R5 同店同工號換人 */
  for (const [k, memo] of [[1, '特休年度起算日 2026-02-20'], [2, '特休年度起算日 2026-02-20（到職 2025-02-20）']]) {
    const s = envB([E('E05', { name: '代號X', hire_date: '2025-02-20', leave_date: '2026-08-31', active: 'false' }), E('E05', { name: '代號Y', hire_date: '2026-09-15' })],
      { run: [runAt('2026-08', 'E05', ST, '代號X')], item: [payAt('2026-08', 'E05', ST, 24, memo)], input: [inRow('2027-09', 'E05', 176)] });
    const a = info(s, '2027-09', 'E05');
    eq('R5-' + k + ' 同店換人（前一位的紀錄' + (k === 1 ? '舊格式' : '新格式') + '）：後一位 2027-09 結半年 24H（同第 4 輪），不出「到職日改過？」或任何提醒', [a.payout_h, a.payout_ym, a.payout_check || null], [24, '2027-09', null]);
  }
  /* 查不到姓名：從嚴照舊算已發＋提醒 */
  {
    const s = envB([E('E05', { name: '代號X', hire_date: '2025-02-20' }), E('E05', { name: '代號Y', hire_date: '2025-06-01', store: STB })],
      { run: [runAt('2026-08', 'E05', ST, '')], item: [payAt('2026-08', 'E05', ST, 24, '')], input: [Object.assign(inRow('2027-05', 'E05', 176), { store: STB })] });
    const r = resB(s, '2027-05', STB, 'E05');
    eq('N-1 已付列的 run 沒有姓名：照舊當成這個人的（0，同第 4 輪）＋「沒有姓名、認不出」提醒', [r.pay, /2026-08 有沒有年度標記的舊折算紀錄/.test(r.note), /沒有姓名，認不出是不是同一人/.test(r.note)], [[0, 0], true, true]);
    const s2 = envB([E('E05', { name: '代號X', hire_date: '2025-02-20' }), E('E05', { name: ' ', hire_date: '2025-06-01', store: STB })],
      { run: [runAt('2026-08', 'E05', ST, '代號X')], item: [payAt('2026-08', 'E05', ST, 24, '')] });
    const a = J(s2.call('payAnnualInfo', '2027-05', STB))['E05'];
    eq('N-2 這個人主檔姓名空白：同樣照舊算已發（0）＋兩則提醒', [a.payout_h, [].concat(a.payout_check || []).map((c) => c.kind)], [0, ['legacy_unpaid', 'name_unknown']]);
  }
  /* R1 手動明細 */
  {
    const mk = (ld) => envB([E('Z1', { hire_date: '2025-05-15', leave_date: ld || '' })],
      { run: [runAt('2026-05', 'Z1', ST, '代號Z1'), runAt('2026-09', 'Z1', ST, '代號Z1')], item: [payAt('2026-05', 'Z1', ST, 24, ''), payAt('2026-09', 'Z1', ST, 2, '補發半年差額', 'manual')],
        input: [inRow('2027-05', 'Z1', 176), inRow('2027-03', 'Z1', 176)] });
    let r = resB(mk(), '2027-05', ST, 'Z1');
    eq('R1-1 審查重現（m1）：2026-09 手動補 2H 已鎖 → 2027-05 週年 56H＝9,100（第 4 輪 0）＋「週年不看手動明細」提醒、沒有「當成已發」',
      [r.pay, /2026-09 有手動輸入的特休折算明細，週年結算不看手動明細、這次照算/.test(r.note), AS_PAID.test(r.note)], [[56, 9100], true, false]);
    const s2 = mk(); s2.__DATA.item[1].memo = '特休年度起算日 2026-05-15';   // 手動列照抄系統格式也一樣
    r = resB(s2, '2027-05', ST, 'Z1');
    eq('R1-2 手動列照抄系統格式：週年一樣 9,100＋提醒', [r.pay, /手動輸入的特休折算明細/.test(r.note)], [[56, 9100], true]);
    r = resB(mk('2027-03-31'), '2027-03', ST, 'Z1');
    eq('R1-3 離職結算那一路不變（第 4 輪）：手動列在年度內＝已發 → 0＋「當成已發」提醒', [r.pay, r.note], [[0, 0], '特休折算：2026-09 有沒有年度標記的舊折算紀錄（改版前已鎖或手動明細），系統當成已發、這次不發，請人工確認是否已發']);
  }
  /* R3 memo 帶到職日 */
  {
    const memoNew = S0.call('payAnnualPayoutMemo_', ['2026-07-28'], '2026-01-28');
    eq('R3-1 新格式（ASCII 空格、全形括號）', [memoNew, /^特休年度起算日 2026-07-28（到職 2026-01-28）$/.test(memoNew), memoNew.indexOf('　') < 0],
      ['特休年度起算日 2026-07-28（到職 2026-01-28）', true, true]);
    eq('R3-2 讀回：年度起算日與到職日（新格式）、舊格式只有年度、兩個年度＋到職、到職日不是日期就不寫括號',
      [S0.call('payAnnualPayoutTags_', memoNew), S0.call('payAnnualPayoutHire_', memoNew), S0.call('payAnnualPayoutTags_', '特休年度起算日 2026-07-28'), S0.call('payAnnualPayoutHire_', '特休年度起算日 2026-07-28'),
        S0.call('payAnnualPayoutTags_', S0.call('payAnnualPayoutMemo_', ['2026-06-15', '2026-12-15'], '2025-12-15')), S0.call('payAnnualPayoutMemo_', ['2026-07-28'], ''), S0.call('payAnnualPayoutMemo_', ['2026-07-28'], '2026/01/28'), S0.call('payAnnualPayoutMemo_', [], '2026-01-28')],
      [['2026-07-28'], '2026-01-28', ['2026-07-28'], '', ['2026-06-15', '2026-12-15'], '特休年度起算日 2026-07-28', '特休年度起算日 2026-07-28', '']);
    eq('R3-3 整段比對照舊：頭尾空白、括號半形、到職後面多字、括號裡全形空格 → 都不是系統標記',
      [' ' + memoNew, memoNew + ' ', '特休年度起算日 2026-07-28(到職 2026-01-28)', '特休年度起算日 2026-07-28（到職 2026-01-28）補', '特休年度起算日 2026-07-28（到職　2026-01-28）'].map((m) => S0.call('payAnnualPayoutTags_', m).length), [0, 0, 0, 0, 0]);
    const R3 = (memo) => envB([E('Z3', { hire_date: '2025-07-28' })], { run: [runAt('2027-01', 'Z3', ST, '代號Z3')], item: [payAt('2027-01', 'Z3', ST, 24, memo)] });
    let a = info(R3('特休年度起算日 2026-07-28（到職 2026-01-28）'), '2027-07', 'Z3');
    eq('R3-4 審查重現（m4，到職日改剛好 6 個月）新格式：金額照第 4 輪（0），多一則「到職日 2026-01-28 跟現在 2025-07-28 不同」',
      [a.payout_h, [].concat(a.payout_check || []).map((c) => c.kind), S0.call('payAnnualCheckText_', a.payout_check)],
      [0, ['hire_changed'], '特休折算：2027-01 已發的折算寫的到職日 2026-01-28 跟現在主檔的到職日 2025-07-28 不同，年度可能對錯，請人工確認這次的金額沒有重發也沒有漏發']);
    a = info(R3('特休年度起算日 2026-07-28'), '2027-07', 'Z3');
    eq('R3-5 舊格式（沒有括號）：同第 4 輪（0、沒有提醒）', [a.payout_h, a.payout_check || null], [0, null]);
    a = info(R3('特休年度起算日 2026-07-28（到職 2025-07-28）'), '2027-07', 'Z3');
    eq('R3-6 新格式、到職日沒改：不提醒', [a.payout_h, a.payout_check || null], [0, null]);
    // 鎖定時寫新格式 → 之後自己讀回認得（同仁端 annual 只有 payout_ps，不帶 memo／到職日）
    const s = env([E('Z4', { hire_date: '2025-11-15', leave_date: '2026-12-31' })], { input: [inRow('2026-11', 'Z4', 176), inRow('2026-12', 'Z4', 176)] });
    s.post('handlePayrollCalc', { ym: '2026-11', store: ST }); s.post('handlePayrollFinalize', { ym: '2026-11', store: ST, lock: true, operator: 'QA' });
    const nov = s.__DATA.item.filter((x) => x.item_key === 'annual_payout' && x.ym === '2026-11');
    s.__DATA.master[0].hire_date = '2025-11-16';
    const b = info(s, '2026-12', 'Z4');
    const my = J(s.call('payMyPayslipFor_', { emp_id: 'Z4', name: '代號Z4' }, ST, '2026-12'));
    eq('R3-7 寫入→讀回：11 月鎖 24H 寫新格式；到職改 1 天後 12 月仍認得那筆（照第 4 輪對到上一年度、照發）＋到職日不同的提醒；同仁端 annual 不帶到職日、memo',
      [nov.map((x) => x.memo), b.payout_h, [].concat(b.payout_check || []).map((c) => c.kind), !!(my && my.annual), /到職|memo|payout_check/.test(JSON.stringify((my && my.annual) || {}))],
      [['特休年度起算日 2026-05-15（到職 2025-11-15）'], 56, ['hire_moved', 'hire_changed'], true, false]);
  }
}

console.log('\n══ 拿掉本修正後跟改版前逐位元組相同（別支「跟舊基準比」的測試靠 helpers/strip-fx1223-pay1）══');
{
  const fs = require('fs'), path = require('path'), cp = require('child_process');
  const NOW = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8');
  /* 2026-12-31：取舊版失敗要看得到原因；瞬時失敗（別的行程正在動同一個 .git 之類）隔 1 秒再試，共 3 次 */
  let base = null;
  for (let i = 1; i <= 3 && base === null; i++) {
    try { base = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', '3e10a07:apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) {
      console.log('• git show 第 ' + i + ' 次失敗：結束碼 ' + e.status + (e.signal ? '、訊號 ' + e.signal : '') + (e.code ? '、' + e.code : '') + '｜stderr：' + String(e.stderr || e.message).trim());
      if (i < 3) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    }
  }
  const strip = require('./helpers/strip-fx1223-pay1');
  /* 2026-12-25 併入主線：主線的 #366（附件收緊，只動 handlePayrollAttachGet）也在 NOW 裡，先用 strip-attach-owner 拿掉它再比（跟 strip-dash-xsup 鏈的順序一致） */
  if (base === null) { fail += 2; console.log('✗ S-1／S-2 取不到 git 歷史（git show 3e10a07:apps-script/Payroll.gs 試 3 次都失敗），新舊比對沒有做'); }
  else {
    eq('S-1 Payroll.gs 拿掉附件收緊（#366）與本修正後跟 3e10a07 逐位元組相同', strip(require('./helpers/strip-attach-owner')(NOW)) === base, true);
    eq('S-2 已經是舊寫法＝原樣回傳', strip(base) === base, true);
  }
}

console.log('\n' + (fail ? '❌' : '✅') + ' PAY-1 特休折算＋x.5 元進位：' + pass + ' 過、' + fail + ' 失敗');
process.exitCode = fail ? 1 : 0;   // 不用 process.exit：管線讀得慢時最後幾行（✗ 與總結）會被丟掉
