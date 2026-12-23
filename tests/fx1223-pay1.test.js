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
  const data = { master, holiday: months.map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' })), config: [], run: o.run || [], item: o.item || [], input: o.input || [], bonus: [], audit: [],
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
  eq('2-1 11 月結算半年 24H＝3,900，memo 寫上一年度起算日', [c1.ok, nov.map((x) => [Number(x.qty), Number(x.amount), x.memo])], [true, [[24, 3900, '特休年度起算日 2026-05-15']]]);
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
  eq('B-3 標記只認整段系統格式', [S0.call('payAnnualPayoutTags_', '特休年度起算日 2026-05-15、2026-11-15'), S0.call('payAnnualPayoutTags_', ' 特休年度起算日 2026-11-15 '), S0.call('payAnnualPayoutTags_', '2026-12-31 補發'), S0.call('payAnnualPayoutTags_', '補發特休'), S0.call('payAnnualPayoutTags_', '')].map(J),
    [['2026-05-15', '2026-11-15'], ['2026-11-15'], [], [], []]);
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
  eq('D-1 已鎖：3 月 80H（上一年度）、7 月 112H（新年度，系統格式）', [d.ok, d.items], [true, [['2027-03', 80, '特休年度起算日 2026-03-28'], ['2027-07', 112, '特休年度起算日 2027-03-28']]]);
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

  /* 提醒只給會計：不寫進 run 表、同仁薪資單的特休資料不帶 */
  s = old11('G1', 80);
  const c = s.post('handlePayrollCalc', { ym: '2026-12', store: ST });
  const row = (c.results || []).find((x) => x.emp_id === 'G1');
  const runRow = s.__DATA.run.find((r) => r.ym === '2026-12' && r.emp_id === 'G1');
  const my = J(s.call('payMyPayslipFor_', { emp_id: 'G1', name: '代號G1' }, ST, '2026-12'));
  eq('G-1 計算結果有 annual_check；run 表沒有；同仁薪資單的 annual 沒有 payout_check', [!!(row && row.annual_check), !!runRow && !('annual_check' in runRow) && !/annual_check|payout_check/.test(JSON.stringify(runRow)), !!(my && my.annual) && !('payout_check' in my.annual)], [true, true, true]);
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'payroll.html'), 'utf8');
  eq('G-2 薪資計算頁顯示 annual_check（過 esc、橘字同全勤提醒；手機短標「特休折算待確認」）', [/r\.annual_check\?`<span style="color:#b4762a;font-size:calc\(11\.5px \* var\(--fz\)\)"> ⚠ \$\{esc\(r\.annual_check\)\}<\/span>`/.test(html), /\$\{anNote\}<\/small><\/td>/.test(html), /mwt\.push\(\['特休折算待確認',r\.annual_check\]\)/.test(html)], [true, true, true]);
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

console.log('\n══ 拿掉本修正後跟改版前逐位元組相同（別支「跟舊基準比」的測試靠 helpers/strip-fx1223-pay1）══');
{
  const fs = require('fs'), path = require('path'), cp = require('child_process');
  const NOW = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8');
  let base = null; try { base = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', '3e10a07:apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) {}
  const strip = require('./helpers/strip-fx1223-pay1');
  eq('S-1 Payroll.gs 拿掉本修正後跟 3e10a07 逐位元組相同', !!base && strip(NOW) === base, true);
  eq('S-2 已經是舊寫法＝原樣回傳', !!base && strip(base) === base, true);
}

console.log('\n' + (fail ? '❌' : '✅') + ' PAY-1 特休折算＋x.5 元進位：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
