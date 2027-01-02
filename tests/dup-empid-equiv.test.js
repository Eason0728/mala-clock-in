// node tests/dup-empid-equiv.test.js [世界數，預設 360] —— 同店同工號擋（2027-01-02，包 1）不會改到現在的金額
// 沒有重複編號、姓名都對得上的隨機世界：改動前（helpers/strip-dup-empid 拿掉本包）與現在，逐次回應逐字比，差異要 0。
// 比：試算、重開頁、鎖定、薪資列、明細、匯款清單、損益估算、薪資單、存主檔、自動同步、主檔、操作紀錄。全部假姓名、假編號、假金額。
// 另外把現在的版本故意改壞一處（試算時薪多 1 元），同樣的世界要比得出差異（證明這支會紅）。
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = require('./helpers/payroll-vm');
const NOW = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8');
const OLD = require('./helpers/strip-dup-empid')(NOW);
const BROKEN = NOW + '\n{ const f0 = payIsFt; payIsFt = function (e) { const r = f0(e); if (!r && e && !e.__b) { e.__b = 1; e.wage = Number(e.wage || 0) + 1; } return r; }; }\n';
const J = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const ST = 'SSLGF', N = Number(process.argv[2]) || 360;
let bad = 0;
const ok = (c, label) => { console.log((c ? '✓ ' : '✗ ') + label); if (!c) bad++; };

function rng(seed) { let s = seed; const R = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; return { R, I: (l, h) => l + Math.floor(R() * (h - l + 1)), C: (x) => x[Math.floor(R() * x.length)] }; }
function world(seed) {
  const { R, I, C } = rng(seed * 7919 + 13);
  for (let i = 0; i < 5; i++) R();
  const ym = C(['2026-09', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03']), [Y, M] = ym.split('-').map(Number), nx = M === 12 ? (Y + 1) + '-01' : Y + '-' + String(M + 1).padStart(2, '0');
  const w = { ym, today: R() < 0.2 && ym >= '2026-12' ? ym + '-20' : nx + '-05', master: [], approved: [], leave: [], requests: [], input: [], bonus: [], roster: [], staff: [], item: [] };
  const n = I(1, 5);
  for (let i = 0; i < n; i++) {
    const id = 'E' + (i + 1), nm = '假名' + '甲乙丙丁戊'[i], left = R() < 0.35 ? C([ym + '-12', '2026-10-20', '2027-02-10']) : '';
    const o = { emp_id: id, name: nm, store: ST, hire_date: C(['2021-05-10', '2025-02-20', '2026-08-15', ym + '-05', '']), leave_date: left, active: left && R() < 0.6 ? 'false' : 'true', labor_ins: C([0, 500]), health_ins: 470 };
    if (R() < 0.2) o.health_dep = I(0, 2);
    if (R() < 0.3) o.bank_json = JSON.stringify({ bank_code: '000', bank_name: '假銀行', branch: '假分行', acct_name: nm, acct_no: '1111222233' + i });
    w.master.push(R() < 0.5 ? H.ftEmp(o) : H.ptEmp(o));
    w.roster.push({ emp_id: id, name: nm, active: !left, key: 'k' + id, removed_at: left ? left + 'T20:00:00+08:00' : '' });
    const d = I(0, 20), h = C([6, 8, 9.5]);
    for (let k = 1; k <= d; k++) w.approved.push({ date: ym + '-' + String(k).padStart(2, '0'), emp_id: id, name: nm, periods: '[]', approved_hours: h, status_text: '正常', manager_name: '主管', entered_at: ym + '-28T10:00:00+08:00' });
    if (R() < 0.4) w.leave.push({ 日期: ym + '-0' + I(1, 9), 姓名: nm, 假別: C(['病假', '特休', '事假', '補休']), 時數: C([4, 8]) });
    if (R() < 0.3) w.requests.push({ id: 'r' + i, emp_id: id, name: nm, kind: 'ot', date: ym + '-0' + I(1, 9), hours: 2, status: 'approved' });
    if (R() < 0.3) w.bonus.push({ ym, emp_id: id, store: ST, bonus_type: 'sales', label: '業績', amount: I(1, 9) * 100 });
    if (R() < 0.2) w.input.push({ ym, emp_id: id, store: ST, hours: I(1, 20) * 8, sick_h: 0, hours_manual: '1', support: '[]', extra_ot: 0, deduct_days: 0 });
    if (R() < 0.2) w.item.push({ ym, emp_id: id, store: ST, item_type: 'earning', item_key: 'manual_x', item_label: '手動補發', qty: '', rate: '', amount: 500, source: 'manual', memo: '' });
    w.staff.push({ emp_id: id, emp_no: 'N' + id, name: nm, state: left ? 'left' : 'active', title: w.master[i].is_full_time === 'true' ? 'ft' : 'pt', hire_date: o.hire_date, last_day: left });
  }
  // 名單與名冊有、主檔還沒有的新人：自動同步照舊帶入
  if (R() < 0.3) { w.roster.push({ emp_id: 'E9', name: '假名己', active: true, key: 'k9' }); w.staff.push({ emp_id: 'E9', emp_no: 'N9', name: '假名己', state: 'active', title: 'pt', hire_date: ym + '-10', last_day: '' }); }
  return w;
}
function run(src, w) {
  const holiday = [];
  for (let i = 0; i < 40; i++) holiday.push({ ym: (2025 + Math.floor(i / 12)) + '-' + String(i % 12 + 1).padStart(2, '0'), red_days: 9, note: '', dates: '', store: '' });
  const s = H.load({ payrollSrc: src, today: w.today, now: w.today + 'T12:00:00+08:00', data: J({ master: w.master, holiday, config: [], run: [], item: w.item, input: w.input, bonus: w.bonus, audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [], hol_emp: [],
    store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: 'x', emp_prefix: '', active: 'true' }] }), clock: J({ [ST]: { roster: w.roster, approved: w.approved, events: [], leave: w.leave, requests: w.requests } }) });
  vm.runInContext(`CONFIG.ADMIN_KEY='k'; paySchedMissingAll_=function(){return [];}; payLeaveMismatch_=function(){return [];}; payUnapprovedAll_=function(){return [];}; payRedoLock_=function(){return null;};
    checkPnlKey_=function(){return null;}; pnlEstimateSheetsReady_=function(){return true;}; currentYmTaipei=function(){return __TODAY.slice(0,7);};`, s);
  const out = [], g = (k, f) => { let v; try { v = f(); } catch (e) { v = 'ERR ' + e.message; } out.push([k, JSON.stringify(J(v))]); }, D = s.__DATA;
  const post = (fn, b) => J(s.call(fn, Object.assign({ admin_key: 'k', store: ST }, b)));
  g('試算', () => post('handlePayrollCalc', { ym: w.ym }));
  g('開頁', () => post('handlePayrollMonth', { ym: w.ym }));
  g('損益估算', () => s.call('handlePnlLaborEstimate_', { key: 'k', ym: w.ym, store: ST }));
  g('鎖定', () => { let f = post('handlePayrollFinalize', { ym: w.ym, lock: true, operator: 'QA' }); if (!f.ok && f.sig) f = [f, post('handlePayrollFinalize', { ym: w.ym, lock: true, operator: 'QA', confirm_health: f.sig, confirm_carry: f.sig })]; return f; });
  g('薪資列', () => D.run); g('明細', () => D.item);
  D.run.forEach((r) => { r.status = 'final'; });
  g('匯款清單', () => post('handlePayrollNetList', { ym: w.ym }));
  w.roster.forEach((r) => g('薪資單', () => s.call('payMyPayslipFor_', { emp_id: r.emp_id, name: r.name }, ST, w.ym)));
  D.run.forEach((r) => { r.status = 'draft'; });
  g('存主檔', () => post('handlePayrollMasterSet', { master: post('handlePayrollMasterGet', {}).master }));
  g('自動同步', () => post('handlePayrollMasterSet', { mode: 'autosync', roster: { store: ST, staff: w.staff } }));
  g('主檔', () => D.master); g('操作紀錄', () => D.audit);
  return out;
}
const st = { n: 0, diff: 0, real: 0, err: 0, lock: 0, add: 0, chg: 0 };
for (let i = 1; i <= N; i++) {
  const w = world(i), a = run(OLD, w), b = run(NOW, w);
  a.forEach((x, k) => {
    st.n++;
    if (/^"ERR/.test(x[1])) st.err++; else if (!/^\{"ok":false/.test(x[1])) st.real++;
    if (x[0] === '鎖定' && /"status":"final"/.test(x[1])) st.lock++;
    if (x[0] === '自動同步') { const r = JSON.parse(x[1]); if (r.autosync && r.autosync.added.length) st.add++; if (r.autosync && r.autosync.changed.length) st.chg++; }
    if (x[1] !== b[k][1]) { st.diff++; if (st.diff <= 3) { let p = 0; while (x[1][p] === b[k][1][p]) p++; console.log('差異 世界 ' + i + ' ' + w.ym + ' ' + x[0] + '\n  前 ' + x[1].slice(Math.max(0, p - 60), p + 160) + '\n  後 ' + b[k][1].slice(Math.max(0, p - 60), p + 160)); } }
  });
}
console.log('  ' + JSON.stringify({ 世界: N, 比對: st.n, 差異: st.diff, 有實質回應: st.real, 丟例外: st.err, 鎖定成功: st.lock, 自動帶入: st.add, 自動離職或停用: st.chg }));
ok(OLD !== NOW, '改動前的版本真的拿掉了本包');
ok(st.diff === 0, '沒有重複編號的世界：' + st.n + ' 次回應差異 0');
ok(st.err === 0 && st.real > st.n * 0.8 && st.lock > N * 0.3 && st.add > 0 && st.chg > 0, '比的是實質回應（沒有丟例外、有鎖定成功、有自動帶入與離職）');
let brk = 0;
for (let i = 1; i <= Math.min(N, 20); i++) { const w = world(i), a = run(OLD, w), b = run(BROKEN, w); a.forEach((x, k) => { if (x[1] !== b[k][1]) brk++; }); }
ok(brk > 0, '故意改壞（計時時薪多 1 元）比得出來：' + brk + ' 處');
console.log(bad ? '❌ 有 ' + bad + ' 項失敗' : '✅ 全過');
process.exitCode = bad ? 1 : 0;
