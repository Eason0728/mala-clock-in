/* 計時特休工時比例的「前 12 個月」實際只取 11 個月（2026-12-30，PR #397 K3；紅燈：薪資金額，獨立一個 commit，主管不同意可單獨拿掉）。
 * 規格：前 12 個月平均每月時數（Eason 2026-11-06 確認口徑①）、不含本月（payPtAnnualRatio 註解）＝ym−12～ym−1（影子匯出 run_hist 同一個範圍）。
 * 手算（計時、有效時薪 210、2026-12-15 到職、2028-12 結滿 1 年的 7 天 56H；2028-01～11 每月 100H，2027-12 是第 12 個月；
 *   計時特休 2027/1/1 起算的年度才發〔PAY_PT_ANNUAL_FROM〕，所以月份放在 2028 年）：
 *   2027-12 40H  → (1,100＋40)÷12＝95  → 56×95÷174＝30.57H×210＝6,420（少算一個月時：100 → 32.18H＝6,758）
 *   2027-12 160H → (1,100＋160)÷12＝105 → 56×105÷174＝33.79H×210＝7,096
 * 用法：node tests/fx1230-pt-ratio-12m.test.js */
'use strict';
const vm = require('vm');
const H = require('./helpers/payroll-vm');
const J = (x) => JSON.parse(JSON.stringify(x));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const ST = 'SSLGF';
const monthsOf = (a, b) => { const o = []; let [y, m] = a.split('-').map(Number); for (;;) { const ym = y + '-' + String(m).padStart(2, '0'); o.push(ym); if (ym === b) return o; m++; if (m > 12) { m = 1; y++; } } };
const R = (ym, h) => ({ ym, emp_id: 'X', name: '代號X', store: ST, status: 'final', net: 1, total_hours: h, support_hours: 0, is_full_time: 'false' });
function env(run) {
  const master = [H.ptEmp({ emp_id: 'X', name: '代號X', health_ins: 0, labor_ins: 500, wage: 200, store: ST, hire_date: '2026-12-15' })];
  const s = H.load({ today: '2029-01-05', data: { master, run: J(run), holiday: [{ ym: '2028-12', red_days: 9, note: '', dates: '', store: '' }], config: [], item: [], input: [], bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
    store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] }, clock: { [ST]: { roster: [{ emp_id: 'X', name: '代號X', active: true }], approved: [], events: [], leave: [], requests: [] } } });
  vm.runInContext(`CONFIG.ADMIN_KEY = 'k'; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
  return s;
}
const s0 = env([]), ALL = monthsOf('2024-01', '2028-12');
const got = (ym) => ALL.filter((k) => s0.call('payPtAnnualRatio', [R(k, 87)], 'X', ym, false, '代號X') > 0);
[['2026-12', '2025-12', '2026-11'], ['2027-01', '2026-01', '2026-12'], ['2027-02', '2026-02', '2027-01'], ['2026-11', '2025-11', '2026-10']].forEach(([ym, a, b]) =>
  eq('W ' + ym + ' 收 ' + a + '～' + b + ' 剛好 12 個月', got(ym), monthsOf(a, b)));
// 認舊紀錄那一路（hist）照原本的 11 個月、只比工號（2026-12-31 外部審查）
eq('W hist 2027-02 照原本收 2026-03～2027-01', ALL.filter((k) => s0.call('payPtAnnualRatio', [Object.assign(R(k, 87), { name: '別人' })], 'X', '2027-02', true) > 0), monthsOf('2026-03', '2027-01'));
const payOf = (run) => { const r = J(env(run).call('handlePayrollCalc', { admin_key: 'k', store: ST, ym: '2028-12', dry_run: true })); const i = ((r.results || [])[0] || { earn: [] }).earn.find((x) => x.item_key === 'annual_payout'); return i ? [Number(i.qty), Number(i.amount)] : r.error || [0, 0]; };
const base = monthsOf('2028-01', '2028-11').map((m) => R(m, 100));
eq('P1 第 12 個月 40H（比平均低）→ 30.57H＝6,420', payOf(base.concat([R('2027-12', 40)])), [30.57, 6420]);
eq('P2 第 12 個月 160H（比平均高）→ 33.79H＝7,096', payOf(base.concat([R('2027-12', 160)])), [33.79, 7096]);
eq('P3 第 13 個月（2027-11）不算 → 32.18H＝6,758', payOf(base.concat([R('2027-11', 174)])), [32.18, 6758]);
eq('P4 結算不到 12 個月的人：照有結算的月份平均，不變 → 32.18H＝6,758', payOf(base.slice(6)), [32.18, 6758]);
console.log(fail ? `\n❌ ${fail} 項失敗（通過 ${pass}）` : `\n✅ 計時工時比例取滿 12 個月 (${pass}/${pass})`);
process.exit(fail ? 1 : 0);
