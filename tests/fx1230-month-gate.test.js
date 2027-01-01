/* 特休折算 A～D 只看「正在算哪個月」（2026-11 起），不受 payroll_ot_preview 強制開關影響（2026-12-30 外部審查第 1 輪擋項一；紅燈：薪資金額）。
 * payroll_ot_preview 第二次試算把 PAY_OT_FORCE_ 打開，payOtDailyOn 對任何月份都成立 → 2026-10 以前的計時同仁也會算特休比例，
 * 新的比例算法（比姓名、取滿 12 個月）因此跑到舊月份。改成比例算法看 payRules3On_（計算月）。
 * 引擎＝真程式（payroll-vm），資料全部虛構；OLD＝拿掉整個 fx1230 修正（＝origin/main）。
 * 手算（計時時薪 200＋年資加給 10＝有效時薪 210，預覽的新算法跟 2026-11 起的正式試算都用它；全時每月 174H；月份以 2026-10 為例）：
 *   G1 2025-10-15 到職，滿半年那期 24H。2026-09 本人 87H＋別店同工號別人 87H：照舊只比工號 → 174÷174＝1 → 24H＝5,040（新算法 0.5 → 12H＝2,520）
 *   G2 2024-10-15 到職，滿 1 年那期 56H。2026-09 87H、2025-10（第 12 個月）174H：照舊只到 2025-11 → 0.5 → 28H＝5,880（新算法 130.5÷174＝0.75 → 42H＝8,820）
 *   G3 2023-10-15 到職，滿 2 年那期 80H；2025-10 有一筆沒標年度的舊折算 40H，2025-09 本人 87H＋別人 87H：
 *      照舊比例 1 → 分界 min(56＋80÷2, 56)＝56，40 不超過＝上一年度的週年結算 → 照發 80H＝16,800（新算法 0.5 → 分界 28，40 超過＝已發 → 0）
 *   G4 同 G1、G2 平移到 2026-11：新算法照用 → 12H＝2,520；42H＝8,820
 *   G4b G3 平移到 2026-11：認舊紀錄照原本的算法（比例 1 → 分界 56，40 不超過 → 照發，跟 origin/main 同一個判斷；2026-12-31 外部審查）；
 *      發的時數用新算法：2026-10 174H、2025-11 10H → 平均 92 → 80×92÷174＝42.3H（2026-11 先取一位）＝8,883
 * 用法：node tests/fx1230-month-gate.test.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = require('./helpers/payroll-vm');
const NOW = fs.readFileSync(path.join(__dirname, '../apps-script/Payroll.gs'), 'utf8');
const OLD = require('./helpers/strip-fx1230-annual')(NOW);
const J = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got).slice(0, 400) + '｜應為 ' + JSON.stringify(want).slice(0, 400))); };
const ST = 'SSLGF', ST2 = 'SSLXX';
const addYm = (ym, n) => { const k = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + n; return Math.floor(k / 12) + '-' + String(k % 12 + 1).padStart(2, '0'); };
const R = (ym, h, name, store, o) => Object.assign({ ym, emp_id: 'X', name: name || '本人', store: store || ST, status: 'final', net: 1, ratio: 1, total_hours: h, support_hours: 0, is_full_time: 'false' }, o || {});
const P = (o) => H.ptEmp(Object.assign({ emp_id: 'X', name: '本人', health_ins: 0, labor_ins: 500, wage: 200, store: ST }, o));
function env(src, master, run, item, today) {
  const holiday = []; for (let i = -40; i < 4; i++) holiday.push({ ym: addYm('2026-11', i), red_days: 9, note: '', dates: '', store: '' });
  const data = { master: J(master), holiday, config: [], run: J(run), item: J(item || []), input: [], bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
    store: [ST, ST2].map((c, i) => ({ code: c, name: '店' + i + '（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' })) };
  const clock = {}; [ST, ST2].forEach((c) => { clock[c] = { roster: master.filter((m) => m.store === c).map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: [], events: [], leave: [], requests: [] }; });
  const s = H.load({ data, clock, today: today || '2028-06-05', payrollSrc: src, props: { PNL_KEY: 'k' } });
  vm.runInContext(`CONFIG.ADMIN_KEY = 'k'; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; checkPnlKey_ = function () { return null; }; pnlEstimateSheetsReady_ = function () { return true; };
    currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
  return s;
}
const preview = (s, ym) => { const r = J(s.call('handlePayrollOtPreview', { admin_key: 'k', store: ST, ym })); if (!r.ok) throw new Error(JSON.stringify(r)); return r; };
const payIn = (rows) => { const r = rows.find((x) => x.emp_id === 'X'), i = r && r.items.find((x) => x[0] === 'annual_payout'); return i ? [Number(i[2]), Number(i[4])] : [0, 0]; };

/** 三個世界，月份以計算月為準往前推；hire 的月日跟著計算月 */
const W = (ym) => ({
  G1: [[P({ hire_date: addYm(ym, -12) + '-15' })], [R(addYm(ym, -1), 87), R(addYm(ym, -1), 87, '別人', ST2)], []],
  G2: [[P({ hire_date: addYm(ym, -24) + '-15' })], [R(addYm(ym, -1), 87), R(addYm(ym, -12), 174)], []],
  G3: [[P({ hire_date: addYm(ym, -36) + '-15' })], [R(addYm(ym, -1), 174), R(addYm(ym, -12), 10), R(addYm(ym, -13), 87), R(addYm(ym, -13), 87, '別人', ST2)],
    [{ ym: addYm(ym, -12), emp_id: 'X', item_type: 'earning', item_key: 'annual_payout', item_label: '特休未休折算', qty: 40, rate: 200, amount: 8000, source: 'auto', memo: '', store: ST }]],
});

console.log('══ 1. payroll_ot_preview：2026-10 用原本的比例算法 ══');
{
  const w = W('2026-10'), f = (src, k) => payIn(preview(env(src, ...w[k]), '2026-10').new);
  eq('G1 別店同工號別人（審查的重現例）：24H＝5,040', f(NOW, 'G1'), [24, 5040]);
  eq('G2 第 12 個月有列：28H＝5,880', f(NOW, 'G2'), [28, 5880]);
  eq('G3 舊紀錄分界（比例查的是 2025-10 那筆）：80H＝16,800', f(NOW, 'G3'), [80, 16800]);
  eq('對照 origin/main 三個都相同', ['G1', 'G2', 'G3'].map((k) => f(OLD, k)), [[24, 5040], [28, 5880], [80, 16800]]);
}
console.log('\n══ 2. 2026-11 起照用新算法（預覽與正式試算一樣） ══');
{
  const w = W('2026-11'), calc = (s) => { const r = J(s.call('handlePayrollCalc', { admin_key: 'k', store: ST, ym: '2026-11', dry_run: true })).results[0], i = r.earn.find((x) => x.item_key === 'annual_payout'); return i ? [Number(i.qty), Number(i.amount)] : [0, 0]; };
  ['G1', 'G2', 'G3'].forEach((k) => { const s = env(NOW, ...w[k]), want = { G1: [12, 2520], G2: [42, 8820], G3: [42.3, 8883] }[k]; eq((k === 'G3' ? 'G4b ' : 'G4 ') + k + '：' + want[0] + 'H', [calc(s), payIn(preview(s, '2026-11').new)], [want, want]); });
}
console.log('\n══ 3. 2026-05～2026-10 每一個入口都跟 origin/main 逐字相同 ══');
{
  const FT = (o) => H.ftEmp(Object.assign({ emp_id: 'F', name: '正職乙', health_ins: 0, store: ST }, o));
  ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].forEach((ym) => {
    const w = W(ym), prevToday = addYm(ym, 1) + '-05';   // 人事成本估算只收當月或上個月
    w.G5 = [[FT({ emp_id: 'X', name: '本人', hire_date: addYm(ym, -36) + '-15' })], w.G3[1], w.G3[2]];   // 現在是正職、那筆已付紀錄當時是計時（只走舊紀錄分界）
    ['G1', 'G2', 'G3', 'G5'].forEach((k) => {
      // 混進：同店同工號舊人（D）、離職月更早的正職（A）。舊人一定要排在本人前面——2026-10 以前是後面蓋前面，排後面會把本人的比例結果整個蓋掉，這一節就驗不到東西
      const master = [FT({ emp_id: 'X', name: '舊人', hire_date: addYm(ym, -48) + '-10', leave_date: addYm(ym, -3) + '-20', active: k === 'G2' ? 'true' : 'false' })].concat(w[k][0], [FT({ hire_date: addYm(ym, -24) + '-15', leave_date: addYm(ym, -2) + '-20' })]);
      const all = (src) => { const s = () => env(src, master, w[k][1], w[k][2]), one = (fn, b) => { try { return J(s().call(fn, Object.assign({ admin_key: 'k', store: ST, ym }, b || {}))); } catch (e) { return 'ERR ' + e.message; } };
        return { calc: one('handlePayrollCalc', { dry_run: true }), preview: one('handlePayrollOtPreview'), month: one('handlePayrollMonth'), left: one('handlePayrollAnnualLeft'),
          slip: J(s().call('payMyPayslipFor_', { emp_id: 'X', name: '本人' }, ST, ym)), slipEx: Object.assign(J(s().call('payMyPayslipFor_', { emp_id: 'X', name: '舊人' }, ST, ym)), src === OLD ? { annual: null } : {}), pnl: J(env(src, master, w[k][1], w[k][2], prevToday).call('handlePnlLaborEstimate_', { key: 'k', store: ST, ym })) }; };
      const a = all(NOW), b = all(OLD);
      const good = (x) => [x, JSON.stringify(a[x]) === JSON.stringify(b[x]), typeof a[x] === 'object' && !(a[x].ok === false)], rest = Object.keys(a).filter((x) => x !== 'preview');
      eq(`${ym} ${k} 預覽（強制開關；6ddbe62 上會紅）：本人那一列在、整包相同`, [a.preview.new.some((r) => r.name === '本人'), good('preview')], [true, ['preview', true, true]]);
      eq(`${ym} ${k} 試算、月份頁、剩餘特休、本人查薪資、人事成本估算；舊人查薪資除了特休改成不給（origin/main 看得到現職那位的，這裡比較嚴），其他相同（這幾項在 6ddbe62 也過，是防回退用，不是擋項一的證據）`, rest.map(good), rest.map((x) => [x, true, true]));
    });
  });
}

console.log(fail ? `\n❌ ${fail} 項失敗（通過 ${pass}）` : `\n✅ 特休折算新舊算法只看計算月 (${pass}/${pass})`);
process.exit(fail ? 1 : 0);
