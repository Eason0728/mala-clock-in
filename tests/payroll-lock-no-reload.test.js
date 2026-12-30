/**
 * 鎖完不重讀（2026-12-06 主管選甲：「會影響薪資金額的都要擋」；不變式：畫面上顯示的一定等於鎖進去的那份）。
 *
 * 規則白話版：
 *   以前按「鎖定本月」成功後，畫面一律再讀一次這個月（payroll_month，總部約 11 秒）。
 *   現在：後端在 payroll_month 回「畫面上這份月結」的指紋（run.fp），鎖定成功時回「鎖進去那份」的指紋（run_fp，鎖好後從試算表重讀算的）。
 *   兩個指紋一樣、而且畫面從載入後沒有換過任何東西，才直接把畫面改成已鎖定、不再讀；其他情況一律照舊重讀。
 *   指紋＝把 results（每個人的時數、應付、應收、實付、每一列加項扣項的數量單價金額、提醒欄 ot_info）整串字算 SHA-256，
 *   前面加月份與計薪單位。status 不在裡面（鎖定只把 status 從草稿改成已鎖定）。
 *
 * 手算對照（同一份草稿 S0：E01 2026-10 核定 160H、紅字 11 天 → 整月底薪，實付照引擎算；以下只看指紋「同／不同」）：
 *   ① S0 讀兩次 → 同　② S0 試算表欄位順序打亂 → 同（重建時固定欄位順序）　③ S0 鎖定後重讀 → 同（只差 status）
 *   ④ S0 某一列明細金額 +0.01 → 不同　⑤ S0 實付 net +1 → 不同　⑥ ot_info 多一個字 → 不同　⑦ 姓名改一個字 → 不同
 *   ⑧ 同一份資料換計薪單位代號 → 不同　⑨ 同一份資料換月份 → 不同　⑩ 沒有 Utilities.computeDigest → 不帶指紋（回應形狀同改版前）
 *
 * 前端（抓 payroll.html 的 loadMonth／toggleLock／lockNoReload 原文丟進 vm 實跑，假後端）：
 *   指紋一致 → 不呼叫 payroll_month、畫面＝已鎖定；不一致、舊後端沒帶、舊 payroll_month 沒帶 → 照舊重讀；
 *   鎖定期間切店、切月份再切回 → 不套用；出勤／獎金／主檔／參數有沒存的改動、結果被換掉或被改 → 照舊重讀；
 *   有送成本快照但回應沒帶 → 重讀；鎖定失敗（各種 error、斷線）→ 請求序列與舊版 payroll.html 完全相同；
 *   不重讀之後的畫面狀態＝重讀之後的畫面狀態（逐項比）。
 * 全部虛構同仁（代號），不含真實姓名與薪資。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto'), cp = require('child_process');
const { load, ftEmp } = require('./helpers/payroll-vm');

let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '｜實際 ' + g + '｜規則要 ' + w); }
};
const ok = (c, m, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + m + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra))); };
const ROOT = path.join(__dirname, '..');
const H = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
/* 改版前基準＝固定 commit 907da49（main 合併 #312 之後、本 PR 之前的版本；用 `git show 907da49:<檔>` 取出）。
   不用 origin/main：複製下來的 origin/main 可能過舊或已含本功能，會假紅／假綠。取不到就直接失敗（請 git fetch）。 */
const BASE_COMMIT = '907da4947c6f2cdfee4bb8a6f38ee058c88e3d20';
const baseShow = (f) => {
  try { return cp.execFileSync('git', ['-C', ROOT, 'show', BASE_COMMIT + ':' + f], { encoding: 'utf8', maxBuffer: 1 << 27, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { throw new Error('取不到比對基準 ' + BASE_COMMIT.slice(0, 7) + ':' + f + '（淺層複製或沒抓到？請 git fetch --unshallow 或 git fetch origin）：' + String(e.message).split('\n')[0]); }
};
const OLD = baseShow('payroll.html');   // 改版前的 payroll.html（鎖定失敗的請求序列要跟它一樣）
const OLDGS = baseShow('apps-script/Payroll.gs');   // 改版前的 Payroll.gs
if (/function lockNoReload\(/.test(OLD) || /function payRunFp_\(/.test(OLDGS)) throw new Error('基準 ' + BASE_COMMIT.slice(0, 7) + ' 竟含本功能：基準設錯');

/* ══════════ 後端 ══════════ */
const KEY = 'test-admin-key', ST = 'SSLGF';
const E01 = (o) => ftEmp(Object.assign({ emp_id: 'E01', name: '代號甲', health_ins: 470 }, o || {}));
const E02 = (o) => ftEmp(Object.assign({ emp_id: 'E02', name: '代號乙', base: 32000 }, o || {}));
const inRow = (ym, emp, o) => Object.assign({ ym: ym, emp_id: emp, store: ST, hours: 0, extra_ot: 0, deduct_days: 0, support: '[]', hours_manual: '' }, o || {});
const hol = (ym, red) => ({ ym: ym, red_days: red, note: '', dates: '', store: '' });
const fresh = () => ({
  master: [E01(), E02()], holiday: [hol('2026-10', 11), hol('2026-09', 9)],
  config: [], run: [], item: [], input: [inRow('2026-10', 'E01', { hours: 160 }), inRow('2026-10', 'E02', { hours: 150 })], bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
  store: [{ code: 'SSLGF', name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }],
});
const clock = () => ({ SSLGF: { roster: [], approved: [], events: [], leave: [], requests: [] } });
function digest(s) {   // Apps Script 的 Utilities.computeDigest：回有號位元組陣列（-128～127）
  s.Utilities.DigestAlgorithm = { SHA_256: 'SHA_256' }; s.Utilities.Charset = { UTF_8: 'UTF_8' };
  s.Utilities.computeDigest = (alg, str, cs) => { if (alg !== 'SHA_256' || cs !== 'UTF_8') throw new Error('bad args'); return Array.from(crypto.createHash('sha256').update(String(str), 'utf8').digest()).map(b => b > 127 ? b - 256 : b); };
}
function env(opt) {
  opt = opt || {};
  const s = load({ data: opt.data || fresh(), clock: clock(), today: '2026-11-19' });
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; currentYmTaipei = function () { return __TODAY.slice(0, 7); }; payHolidaySync = function () { return {}; };`, s);
  if (opt.digest !== false) digest(s);
  s.post = (fn, body) => JSON.parse(JSON.stringify(s.call(fn, Object.assign({ admin_key: KEY }, body))));
  return s;
}
const month = (s, ym, st) => s.post('handlePayrollMonth', { ym: ym || '2026-10', store: st || ST, inputs: {}, att_fmt: 2 });
const lockReq = (s, o) => s.post('handlePayrollFinalize', Object.assign({ ym: '2026-10', store: ST, lock: true, operator: 'QA', cost_snapshot: { total: 1 } }, o || {}));
const rev = (o) => { const x = {}; Object.keys(o).reverse().forEach(k => { x[k] = o[k]; }); return x; };

console.log('══ 後端：指紋 ══');
let FP0 = '';
{
  const s = env();
  const c = s.post('handlePayrollCalc', { ym: '2026-10', store: ST });
  eq([c.ok, c.results.length, 'fp' in c, 'run_fp' in c], [true, 2, false, false], 'B0 試算成功（試算回應不帶指紋：試算結果的形狀跟從試算表重建的不同，畫面拿試算結果時鎖完照舊重讀）');
  const m1 = month(s), m2 = month(s);
  FP0 = m1.run && m1.run.fp;
  ok(/^v1:[0-9a-f]{64}$/.test(FP0 || ''), 'B1 payroll_month（直接從試算表讀）回 run.fp＝v1:＋64 位十六進位', m1.run);
  eq(m2.run.fp, FP0, '① 同一份草稿讀兩次 → 指紋相同');
  // ② 試算表欄位順序打亂（readSheetAsObjects 依表頭順序給鍵）→ 重建時固定欄位順序，指紋相同
  s.__DATA.run = s.__DATA.run.map(rev); s.__DATA.item = s.__DATA.item.map(rev);
  eq(month(s).run.fp, FP0, '② run／item 每一列欄位順序整個倒過來 → 指紋相同');
  const n0 = s.__DATA.audit.length;
  const L = lockReq(s);
  eq([L.ok, L.status, L.run_fp], [true, 'final', FP0], '③ 鎖定成功回 run_fp＝鎖定前畫面那份的指紋（只差 status）');
  eq(s.__DATA.audit.slice(n0).map(a => a.action), ['lock'], '③ 稽核照舊只寫一筆 lock');
  const m3 = month(s);
  eq([m3.run.status, m3.run.fp, JSON.stringify(m3.run.results) === JSON.stringify(m1.run.results)], ['final', FP0, true], '③ 鎖定後重讀：狀態已鎖定、指紋相同、results 逐字相同（不重讀＝重讀）');
  eq(['fp' in (m3.run.results[0] || {}), Object.keys(m3.run).sort()], [false, ['fp', 'results', 'status']], 'B2 指紋只加在 run 上一個欄位，results 本身不動');
  const A = lockReq(s);
  eq([A.ok, A.already, 'run_fp' in A], [true, true, false], 'B3 已鎖定再送鎖定（already）→ 不帶 run_fp（前端照舊重讀）');
  const U = s.post('handlePayrollFinalize', { ym: '2026-10', store: ST, lock: false, reason: '測試', operator: 'QA' });
  eq([U.ok, U.status, 'run_fp' in U], [true, 'draft', false], 'B4 解鎖不帶 run_fp');
}
{ // ④～⑦：任何一個顯示內容差一點點 → 指紋不同
  const base = env(); base.post('handlePayrollCalc', { ym: '2026-10', store: ST });
  const snap = JSON.parse(JSON.stringify(base.__DATA));
  const f0 = month(base).run.fp;
  const mut = (lab, fn) => { const s = env({ data: JSON.parse(JSON.stringify(snap)) }); fn(s.__DATA); const f = month(s).run.fp; ok(f && f !== f0, lab, [f0, f]); };
  mut('④ 某一列明細金額 +0.01（一分錢）→ 指紋不同', d => { const it = d.item.find(i => i.emp_id === 'E02' && Number(i.amount)); it.amount = Number(it.amount) + 0.01; });
  mut('④b 明細數量 qty 改 0.25 → 指紋不同', d => { const it = d.item.find(i => i.qty !== ''); it.qty = Number(it.qty) + 0.25; });
  mut('④c 多一列明細（金額 0）→ 指紋不同', d => { d.item.push({ ym: '2026-10', emp_id: 'E01', item_type: 'earning', item_key: 'x', item_label: 'x', qty: '', rate: '', amount: 0, source: 'manual', memo: '', store: ST }); });
  mut('⑤ 實付 net +1 → 指紋不同', d => { d.run[0].net = Number(d.run[0].net) + 1; });
  mut('⑤b 應付 gross 改成字串同值 "x" → 指紋不同', d => { d.run[1].gross = String(d.run[1].gross) + '.0001'; });
  mut('⑥ 提醒欄 ot_info 多一個字 → 指紋不同', d => { d.run[0].ot_info = JSON.stringify(Object.assign(JSON.parse(d.run[0].ot_info || '{}'), { note: 'x' })); });
  mut('⑦ 姓名改一個字 → 指紋不同', d => { d.run[0].name = '代號丙'; });
  mut('⑦b 正職旗標 true 改成字串 "true" → 指紋不同', d => { d.run[0].is_full_time = String(d.run[0].is_full_time) === 'true' && d.run[0].is_full_time === true ? 'true' : true; });
  const sx = env({ data: JSON.parse(JSON.stringify(snap)) });
  sx.__DATA.run.forEach(r => { r.run_at = '2099-01-01T00:00:00+08:00'; r.support_auto_h = 0; });
  eq(month(sx).run.fp, f0, 'B5 只改畫面不顯示的欄（run_at、support_auto_h）→ 指紋相同（別人重算出一模一樣的數字＝畫面一樣）');
  // ⑧ ⑨ 同一份資料換計薪單位／月份
  const s8 = env({ data: JSON.parse(JSON.stringify(snap)) });
  s8.__DATA.store.push({ code: 'SSLXX', name: '乙店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' });
  const dupRows = (rows, k, v) => rows.filter(r => r.store === ST && r.ym === '2026-10').map(r => Object.assign({}, r, { [k]: v }));
  s8.__DATA.run = s8.__DATA.run.concat(dupRows(s8.__DATA.run, 'store', 'SSLXX')); s8.__DATA.item = s8.__DATA.item.concat(dupRows(s8.__DATA.item, 'store', 'SSLXX'));
  s8.__DATA.run = s8.__DATA.run.concat(dupRows(s8.__DATA.run, 'ym', '2026-09')); s8.__DATA.item = s8.__DATA.item.concat(dupRows(s8.__DATA.item, 'ym', '2026-09'));
  const r8 = month(s8, '2026-10', 'SSLXX'), r9 = month(s8, '2026-09', ST), r0 = month(s8, '2026-10', ST);
  eq(JSON.stringify(r8.run.results) === JSON.stringify(r0.run.results) && JSON.stringify(r9.run.results) === JSON.stringify(r0.run.results), true, '⑧⑨ 前提：三份 results 逐字相同');
  ok(r8.run.fp && r9.run.fp && r8.run.fp !== r0.run.fp && r9.run.fp !== r0.run.fp && r8.run.fp !== r9.run.fp, '⑧ 換計薪單位、⑨ 換月份 → 指紋都不同（別店別月不會撞到）');
}
{ // ⑩ 沒有 computeDigest：回應形狀同改版前
  const s = env({ digest: false }); s.post('handlePayrollCalc', { ym: '2026-10', store: ST });
  const m = month(s), L = lockReq(s);
  eq([Object.keys(m.run).sort(), L.ok, Object.keys(L).sort()], [['results', 'status'], true, ['cost_snap', 'count', 'ok', 'status', 'ym'].filter(k => k in L).sort()], '⑩ 沒有 Utilities.computeDigest → payroll_month 不帶 fp、鎖定不帶 run_fp（前端照舊重讀）');
  ok(!('run_fp' in L), '⑩ 鎖定回應沒有 run_fp');
}
{ // B6 payroll_month 途中自動重算過（例：沒有草稿、有紅字天數 → 自動算一次）→ 回的是試算結果的形狀，不帶指紋
  const s = env();
  const m = month(s);
  eq([m.ok, !!(m.run && m.run.results.length), m.run && ('fp' in m.run)], [true, true, false], 'B6 payroll_month 自動試算出來的那份 → 不帶指紋（鎖完照舊重讀）');
  eq(!!month(s).run.fp, true, 'B6 下一次直接從試算表讀 → 帶指紋');
}
{ // B7 並行：讀頁面後別人改了工時並重算（數字變了）→ 鎖定的是新草稿，指紋跟畫面那份不同
  const s = env(); s.post('handlePayrollCalc', { ym: '2026-10', store: ST });
  const f0 = month(s).run.fp;
  s.__DATA.input.find(r => r.emp_id === 'E02').hours = 152;
  s.post('handlePayrollCalc', { ym: '2026-10', store: ST });
  const L = lockReq(s);
  ok(L.ok && L.run_fp && L.run_fp !== f0, 'B7 讀頁面後別人重算出不同數字、再鎖定 → run_fp 跟畫面那份不同（前端會重讀）', [L.ok, L.error]);
  eq(month(s).run.fp, L.run_fp, 'B7 重讀後畫面那份的指紋＝鎖進去那份');
}
{ // B8 鎖定被擋（各種 error）→ 不帶 run_fp
  const s = env(); s.post('handlePayrollCalc', { ym: '2026-10', store: ST });
  s.__DATA.input.find(r => r.emp_id === 'E01').hours = 120;   // 草稿之後工時改了 → 鎖定前重算比對擋下
  const L = lockReq(s);
  eq([L.ok, L.error, 'run_fp' in L, s.__DATA.run.every(r => r.status === 'draft')], [false, 'stale_run', false, true], 'B8 鎖定被擋（stale_run）→ 沒鎖、不帶 run_fp');
  const s2 = env({ data: Object.assign(fresh(), { run: [] }) });
  const L2 = lockReq(s2);
  eq([L2.ok, 'run_fp' in L2], [false, false], 'B8b 沒有月結資料（no_run）→ 不帶 run_fp');
}
{ // B9 鎖定後重讀的那份讀不到（丟例外）→ 鎖定照樣成功，只是不帶 run_fp
  const s = env(); s.post('handlePayrollCalc', { ym: '2026-10', store: ST });
  vm.runInContext(`(function(){ var orig = payBuildRunResults, n = 0; payBuildRunResults = function(ym, st){ if (__FAIL_BUILD) throw new Error('read fail'); return orig(ym, st); }; })(); var __FAIL_BUILD = false;`, s);
  vm.runInContext('__FAIL_BUILD = true;', s);
  const L = lockReq(s);
  eq([L.ok, L.status, 'run_fp' in L, s.__DATA.run.every(r => r.status === 'final')], [true, 'final', false, true], 'B9 鎖好後重讀丟例外 → 鎖定成功、不帶 run_fp（前端重讀）');
}
{ // B10 讀取次數：鎖定請求比改版前多讀 run、item 各一次（鎖好後重讀「鎖進去那份」）；payroll_month 讀取次數不變
  {
    const cnt = (src) => {
      const s = load({ data: fresh(), clock: clock(), today: '2026-11-19', payrollSrc: src }); digest(s);
      vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; currentYmTaipei = function () { return __TODAY.slice(0, 7); }; payHolidaySync = function () { return {}; };`, s);
      s.post = (fn, body) => JSON.parse(JSON.stringify(s.call(fn, Object.assign({ admin_key: KEY }, body))));
      s.post('handlePayrollCalc', { ym: '2026-10', store: ST });
      const c0 = Object.assign({}, s.__COUNT); const L = lockReq(s);
      const c1 = Object.assign({}, s.__COUNT); month(s);
      const d = (a, b, k) => (b[k] || 0) - (a[k] || 0);
      return { ok: L.ok, run: d(c0, c1, 'payRead:run'), item: d(c0, c1, 'payRead:item'), mRun: d(c1, s.__COUNT, 'payRead:run'), mItem: d(c1, s.__COUNT, 'payRead:item') };
    };
    const a = cnt(OLDGS), b = cnt(undefined);
    eq([a.ok, b.ok, b.run - a.run, b.item - a.item, b.mRun - a.mRun, b.mItem - a.mItem], [true, true, 2, 1, 0, 0], 'B10 鎖定請求比改版前多讀 run 2 次（確認全部已鎖＋重建；正式環境第 2 次走請求內快取）、item 1 次；payroll_month 讀取次數不變');
  }
}
{ // B11 拿掉本功能（tests/helpers/strip-run-fp.js）＝改版前的 Payroll.gs 逐位元組相同：其他「跟舊基準逐字比」的測試靠它
  const NOW = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
  const strip = require('./helpers/strip-run-fp');
  eq(strip(require('./helpers/strip-health-dep')(NOW)) === OLDGS, true,   // 2026-12-07：先拿掉健保眷屬人數（由 health-dep.test.js 守）
     'B11 拿掉鎖完不重讀的改動 → 跟改版前（907da49）的 Payroll.gs 逐位元組相同（改動只有這幾段）');
}

/* ══════════ 前端 ══════════ */
function fnSrcFrom(T, name) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(T);
  if (!m) return '';
  let d = 0, j = T.indexOf('{', m.index);
  for (; j < T.length; j++) { if (T[j] === '{') d++; else if (T[j] === '}' && --d === 0) break; }
  return T.slice(m.index, j + 1);
}
const clone = (x) => JSON.parse(JSON.stringify(x));
const defer = () => { let res; const p = new Promise(r => { res = r; }); return { p, res }; };
const settle = () => new Promise(r => setTimeout(r, 15));
const noop = () => {};
const FN = ['readBusy', 'loadingStop', 'wpost', 'wakeWriteWaiters', 'writeIdle', 'loadMonth', 'monUnsure', 'elecPending', 'monBlocked', 'attForeign', 'bonusForeign', 'toggleLock', 'lockNoReload', 'lockPageSig', 'setResults', 'doCalcAfterLoad'];
const RES = [{ emp_id: 'E01', name: '代號甲', is_full_time: 'true', ratio: 1, total_hours: 160, support_hours: 0, base_hours: 160, surplus_hours: 0, ot_paid_hours: 0,
  earn: [{ item_key: 'base', item_label: '本薪', qty: null, rate: null, amount: 30000 }], ded: [{ item_key: 'health_ins', item_label: '健保', qty: null, rate: null, amount: 470 }], gross: 30000, deduction: 470, net: 29530, ot_info: { ot_h: 0 } }];
const SNAP = { co_labor: 1, co_health: 2, co_pension: 3, co_owner: 0, co_group: 0, ins_self: 0, yearend: 0, total: 9, support: {}, detail: null, updated_at: 'x' };

/* 假後端＋假畫面。srv.status：試算表上的狀態；srv.fp：payroll_month 回的指紋（null＝舊後端不帶）；fin：鎖定回應（函式，收 body）；
   lockHold：鎖定請求先不回，等 release。renders：記錄重畫了哪些。 */
function mk(T, o) {
  o = o || {};
  const log = { posts: [], toasts: [], renders: [], alerts: [] };
  const srv = { status: 'draft', fp: o.fp === undefined ? 'v1:aaa' : o.fp, dir: [{ name: '總監' }] };
  let lockD = null;
  const monResp = () => {
    const r = { ok: true, ym: ctx._ym, store: ctx.STORE, inputs: { E01: { hours: 160 } }, bonuses: [{ emp_id: 'E01', amount: 100 }], master: [{ emp_id: 'E01', active: 'true', base: 30000 }], config: { daily_hours: 8 },
      stores: [{ code: 'S', name: 'S店' }, { code: 'T', name: 'T店' }], annual: {}, has_clock: true, holidays: [],
      run: { results: clone(RES), status: 'draft' } };
    const here = ctx.STORE === 'S' && ctx._ym === '2026-10';   // 假後端只有 S 店 10 月會被鎖；別的店月一律草稿、指紋不同
    r.run.status = here ? srv.status : 'draft';
    if (srv.fp && !o.monNoFp) r.run.fp = here ? srv.fp : 'v1:' + ctx.STORE + ctx._ym;
    if (r.run.status === 'final') r.run.cost_snap = clone(SNAP); else r.dir_warn = clone(srv.dir);
    return r;
  };
  const finResp = (body) => {
    if (o.fin) return o.fin(body, srv);
    srv.status = 'final';
    const r = { ok: true, ym: body.ym, status: 'final', count: 1 };
    if (body.cost_snapshot) r.cost_snap = clone(SNAP);
    if (!o.finNoFp) r.run_fp = o.finFp || srv.fp || 'v1:aaa';
    return r;
  };
  const ctx = { STORE: 'S', _ym: '2026-10', ym: () => ctx._ym, RES_GEN: {}, LOAD_SEQ: 0, LOAD_INFLIGHT: null, LOAD_WAITERS: [], VGEN: 0, CARRY: null, CARRY_STALE: false, CALC_STALE: false, CALC_PEND: {}, CALC_PSEQ: 0, CALC_STALE_MSG: 'CS', MON_UNSURE: {}, ELEC_PEND: {}, HOLEMP: [], HOLEMP_OTHER: [], ELEC_DAYS: null, ELEC_KEY: '', ELEC_STALE: false,
    WRITING: 0, WRITE_WAITERS: [], BOOT_BUSY: 0, setTimeout, setInterval: () => 1, clearInterval: noop, ONCE: {}, OT_PERIOD: {}, HAS_CLOCK: true, SAME_NAME: [], DIR_WARN: [], NOT_IN_PAY: [], ZERO_RATIO: [], LEAVE_MM: [], DUPX_ON: false, HOL_GAP: [], ANNUAL: {}, SUPA: null, SUP_OPEN: {}, ROSTER_MISS: [],
    ATT_DIRTY: false, CFGSRC: {}, QUOTA: { x: 1 }, QUOTA_KEY: 'S|2026', RESULTS: [], STATUS: 'draft', ASOF: null, COST_SNAP: null, STORES_OK: true, LOCK_BUSY: false, LT_VER: 0, LEV_VER: 0, LT_LIST: [], LT_ST: '', LEV_LIST: [], LEV_ST: '',
    ATT: {}, BONUS: [], MASTER: [], CFG: {}, CFG_DIRTY: {}, STORE_LIST: [], ATT_KEY: '', BONUS_KEY: '', MASTER_ST: '', CFG_ST: '', RUN_FP: null, VCACHE: { x: 1 },
    $: (id) => ({ disabled: false, style: {}, textContent: '', classList: { add: noop, remove: noop, contains: (c) => c === 'on' && (o.panelsOn || []).indexOf(id) >= 0 } }),
    toast: (t, bad) => log.toasts.push((bad ? '!' : '') + t), alert: (t) => log.alerts.push(t), confirm: (t) => { log.alerts.push('confirm:' + String(t).slice(0, 12)); return o.confirm ? o.confirm(t) : true; }, prompt: () => '原因',
    CALC_INPUTS: () => ({}), attCalcBody: () => [{}, []], attQtrStop: () => false, costTotals: () => ({}), costStable: () => ({ total: 9 }), costDetail: () => ({}),
    setBusy: noop, vClear: () => { ctx.VCACHE = {}; ctx.VGEN++; log.renders.push('vClear'); }, elecBtns: noop, showLoadError: noop, hideLoadError: noop, showClockMode: noop, renderStoreSel: noop,
    attFmtFrom: noop, customApply: noop, clearAttDirty: () => { ctx.ATT_DIRTY = false; }, cfgShown: () => false, loadLeaveTypes: noop, loadLeaveEvents: noop, closeQuota: () => log.renders.push('closeQuota'), loadStaffSync: noop, applyHol: noop,
    renderEmp: () => log.renders.push('renderEmp'), renderCfg: () => log.renders.push('renderCfg'), monMixedRecheck: async () => {}, attGuardUi: noop, lockBlockedBox: (e, m) => log.alerts.push('box:' + e),
    renderAtt: () => log.renders.push('renderAtt'), renderRun: () => { if (o.renderThrow && ctx.STATUS === 'final' && !ctx._threw) { ctx._threw = true; throw new Error('boom'); } log.renders.push('renderRun'); }, renderSlipSel: () => log.renders.push('renderSlipSel'), renderBonus: () => log.renders.push('renderBonus'), renderElec: () => log.renders.push('renderElec'),
    loadPunch: () => log.renders.push('loadPunch'), loadDash: () => log.renders.push('loadDash'), doCalc: async () => { log.posts.push('payroll_calc'); return true; },
    console: { warn: noop, log: noop }, JSON,
    post: (a, body) => {
      log.posts.push(a);
      if (a === 'payroll_month') return Promise.resolve(o.monFail && srv.status === 'final' ? { ok: false, error: 'timeout' } : monResp());
      if (a === 'payroll_finalize') {
        if (o.netFail) return Promise.resolve({ ok: false, error: 'network' });
        if (o.lockHold) { lockD = defer(); return lockD.p.then(() => finResp(body)); }
        return Promise.resolve(finResp(body));
      }
      if (a === 'payroll_status') return Promise.resolve({ ok: true, ym: body.ym, store: body.store, status: srv.status, rows: 1, run_at: '', elec_stale: false });
      if (a === 'payroll_calc') return Promise.resolve({ ok: true, results: clone(RES) });
      return Promise.resolve({ ok: true });
    } };
  vm.createContext(ctx);
  vm.runInContext(FN.map(n => fnSrcFrom(T, n)).filter(Boolean).join('\n'), ctx);
  if (!/function lockNoReload/.test(T)) ctx.lockNoReload = undefined;
  return { ctx, log, srv, release: () => lockD && lockD.res() };
}
// 開頁載入 → 鎖定；回 {ctx, log, srv, after:鎖定後的請求}
async function flow(o, before) {
  const t = mk(H, o);
  await t.ctx.loadMonth(); await settle();
  if (before) await before(t);
  const n0 = t.log.posts.length; t.log.renders.length = 0;
  const p = t.ctx.toggleLock(); await settle();
  if (o && o.during) { await o.during(t); await settle(); }
  if (o && o.lockHold) { t.release(); }
  await p; await settle();
  t.after = t.log.posts.slice(n0);
  return t;
}
const snapState = (c) => clone({ STATUS: c.STATUS, COST_SNAP: c.COST_SNAP, RESULTS: c.RESULTS, DIR_WARN: c.DIR_WARN, ELEC_STALE: c.ELEC_STALE, ASOF: c.ASOF, BONUS: c.BONUS, MASTER: c.MASTER, CFG: c.CFG, ATT: c.ATT,
  MON_UNSURE: c.MON_UNSURE, QUOTA: c.QUOTA, QUOTA_KEY: c.QUOTA_KEY, VCACHE: c.VCACHE, unit: c.RESULTS && c.RESULTS.unit, ATT_KEY: c.ATT_KEY, BONUS_KEY: c.BONUS_KEY, LOCK_BUSY: c.LOCK_BUSY });

(async () => {
  console.log('══ 前端：鎖完要不要重讀 ══');
  { const t = await flow();
    eq(t.after, ['payroll_finalize'], 'F1 指紋一致 → 只送鎖定，不再讀 payroll_month（請求數 2 → 1）');
    eq([t.ctx.STATUS, t.ctx.COST_SNAP && t.ctx.COST_SNAP.total, t.ctx.DIR_WARN.length, t.log.toasts.slice(-1)[0]], ['final', 9, 0, '已鎖定'], 'F1 畫面＝已鎖定、成本快照改讀鎖定回的那份、總監名單提醒拿掉、提示「已鎖定」');
    ok(['vClear', 'closeQuota', 'renderAtt', 'renderRun', 'renderSlipSel', 'renderBonus', 'renderElec'].every(x => t.log.renders.indexOf(x) >= 0), 'F1 分頁快取與假別額度清掉、出勤／月結／薪資單／獎金／選舉假名單重畫', t.log.renders);
    eq([t.ctx.QUOTA, t.ctx.QUOTA_KEY, t.ctx.RUN_FP, t.ctx.LOCK_BUSY], [null, '', null, false], 'F1 假別額度快取清掉、指紋用過即丟、鎖定中旗標放開');
  }
  { const t = await flow({ panelsOn: ['p-dash', 'p-punch'] });
    eq([t.after, t.log.renders.filter(x => /^load/.test(x))], [['payroll_finalize'], ['loadPunch', 'loadDash']], 'F1b 儀表板（趨勢圖）、打卡紀錄開著 → 重抓（重讀時也會），月資料不重讀');
  }
  { const t = await flow({ finFp: 'v1:bbb' });
    eq(t.after, ['payroll_finalize', 'payroll_month'], 'F2 指紋不一致（例：別人在這段時間重算出不同數字）→ 照舊重讀');
    eq(t.ctx.STATUS, 'final', 'F2 重讀後已鎖定');
  }
  { const t = await flow({ finNoFp: true });
    eq(t.after, ['payroll_finalize', 'payroll_month'], 'F3 舊後端（鎖定回應沒有 run_fp）→ 照舊重讀');
  }
  { const t = await flow({ monNoFp: true });
    eq([t.ctx.RUN_FP, t.after], [null, ['payroll_finalize', 'payroll_month']], 'F3b 舊後端 payroll_month 沒帶 fp（新後端鎖定有帶）→ 照舊重讀');
  }
  { const t = await flow({ lockHold: true, during: async (t) => { t.ctx.STORE = 'T'; t._lm = t.ctx.loadMonth(); } });   // 切店的讀取在鎖定回來前排隊（寫入在途不開始讀取）
    eq([t.ctx.STORE, t.after.filter(a => a === 'payroll_month').length >= 1, t.log.toasts.indexOf('已鎖定') >= 0], ['T', true, true], 'F4 鎖定期間切到別的店 → 不套用到 T 店（照舊重讀目前畫面）');
    eq(t.ctx.STATUS, 'draft', 'F4 T 店畫面維持草稿（鎖的是 S 店）');
  }
  { const t = await flow({ lockHold: true, during: async (t) => { t.ctx._ym = '2026-09'; const a = t.ctx.loadMonth(); t.ctx._ym = '2026-10'; const b = t.ctx.loadMonth(); await settle(); } });
    ok(t.after.indexOf('payroll_month') > 0, 'F4b 鎖定期間切月份又切回來（開始過新的讀取）→ 不套用，照舊重讀', t.after);
    eq(t.ctx.STATUS, 'final', 'F4b 重讀後已鎖定');
  }
  for (const [lab, fn] of [
    ['出勤有沒存的修改（ATT_DIRTY）', t => { t.ctx.ATT_DIRTY = true; }],
    ['獎金金額改了沒存', t => { t.ctx.BONUS[0].amount = 999; }],
    ['主檔改了沒存', t => { t.ctx.MASTER[0].base = 1; }],
    ['參數改了沒存', t => { t.ctx.CFG.daily_hours = 7; }],
    ['重新計算換掉了結果（新陣列）', t => { t.ctx.setResults(clone(RES), 'S'); }],
    ['結果裡某人的實付被改了一元', t => { t.ctx.RESULTS[0].net += 1; }],
    ['讀取失敗旗標', t => { t.ctx.MON_UNSURE['S|2026-10'] = 1; }],
  ]) {
    const t = await flow({}, async (t) => { fn(t); });
    const blockedAtStart = lab === '讀取失敗旗標';
    ok(blockedAtStart ? t.after.length === 0 : (t.after.join() === 'payroll_finalize,payroll_month'), 'F5 ' + lab + ' → ' + (blockedAtStart ? '鎖定鈕本來就擋（不送）' : '照舊重讀'), t.after);
  }
  { // 鎖定時把未存出勤送給後端是既有行為；這裡只驗：表單是別的月份的（attForeign）→ 照舊重讀
    const t = await flow({}, async (t) => { t.ctx.ATT_KEY = 'S|2026-09'; });
    eq(t.after, ['payroll_finalize', 'payroll_month'], 'F5b 出勤表單不是這個店月的 → 照舊重讀');
  }
  { const t = await flow({ fin: (body, srv) => { srv.status = 'final'; return { ok: true, status: 'final', count: 1, run_fp: srv.fp }; } });
    eq(t.after, ['payroll_finalize', 'payroll_month'], 'F6 有送成本快照、回應沒帶 cost_snap（快照沒寫成功）→ 照舊重讀');
  }
  { const t = await flow({ fin: (body, srv) => { srv.status = 'final'; return { ok: true, status: 'final', count: 1, already: true, run_fp: srv.fp }; } });
    eq(t.after, ['payroll_finalize', 'payroll_month'], 'F7 already（先前已鎖）→ 照舊重讀');
  }
  { const t = await flow({}, async (t) => { t.ctx.costStable = () => { throw new Error('boom'); }; });
    eq(t.after, ['payroll_finalize', 'payroll_month'], 'F6b 成本快照算出例外、這次沒送 cost_snapshot（試算表可能留著舊快照）→ 照舊重讀');
  }
  { // F6c 同上，但回應仍帶 cost_snap（現行後端沒送就不回；這裡模擬回了試算表上的舊快照）：只靠「沒送就重讀」擋
    const t = await flow({ fin: (body, srv) => { srv.status = 'final'; return { ok: true, status: 'final', count: 1, cost_snap: clone(SNAP), run_fp: srv.fp }; } }, async (t) => { t.ctx.costStable = () => { throw new Error('boom'); }; });
    eq(t.after, ['payroll_finalize', 'payroll_month'], 'F6c 沒送 cost_snapshot、回應卻帶 cost_snap（舊快照）→ 仍照舊重讀（任何不確定一律重讀）');
  }
  for (const [lab, fn] of [
    ['ASOF（月中草稿）', t => { t.ctx.ASOF = { as_of: '2026-10-15' }; }],
    ['elecPending（選舉假名單待確認）', t => { t.ctx.ELEC_PEND['S|2026-10'] = 1; }],
    ['monUnsure（讀取失敗旗標）', t => { t.ctx.MON_UNSURE['S|2026-10'] = 1; }],
  ]) {   // 鎖定鈕一開始就擋這三種；這裡在鎖定請求在途時才出現，只剩 lockNoReload 的 ⑤ 擋得到
    const t = await flow({ lockHold: true, during: async (t) => { fn(t); } });
    eq(t.after, ['payroll_finalize', 'payroll_month'], 'F7b 鎖定在途時出現 ' + lab + ' → 照舊重讀');
  }
  { const t = await flow({ renderThrow: true });
    eq([t.after, t.ctx.STATUS], [['payroll_finalize', 'payroll_month'], 'final'], 'F8 不重讀那條路重畫時出錯 → 改走重讀');
  }
  { const t = await flow({ monFail: true, finFp: 'v1:zzz' });
    eq([t.after, t.ctx.MON_UNSURE['S|2026-10'], t.log.toasts.slice(-1)[0]], [['payroll_finalize', 'payroll_month'], 1, '!已鎖定，但重新讀取這個月失敗：請重新整理頁面、確認金額後再匯出'], 'F9 指紋不一致又重讀失敗 → 照舊：旗標＋紅字（行為不變）');
  }

  console.log('══ 前端：不重讀＝重讀（畫面狀態逐項比）══');
  { const a = await flow(), b = await flow({ finNoFp: true });
    const A = snapState(a.ctx), B = snapState(b.ctx);
    Object.keys(B).forEach(k => eq(A[k], B[k], 'F10 ' + k + '：不重讀＝重讀'));
    const rr = (l) => ['renderAtt', 'renderRun', 'renderSlipSel', 'renderBonus', 'renderElec'].filter(x => l.indexOf(x) >= 0);
    eq(rr(a.log.renders), rr(b.log.renders), 'F10 重畫的區塊相同（出勤、月結、薪資單、獎金、選舉假名單）');
  }

  console.log('══ 前端：鎖定失敗／解鎖的請求序列跟改版前相同 ══');
  const FAILS = [
    ['stale_run', { ok: false, error: 'stale_run', message: 'm' }], ['sched_missing', { ok: false, error: 'sched_missing', message: 'm' }], ['comp_negative', { ok: false, error: 'comp_negative', message: 'm' }],
    ['busy', { ok: false, error: 'busy', message: '忙碌' }], ['recheck_failed', { ok: false, error: 'recheck_failed', message: 'm' }], ['g_rows_fp', { ok: false, error: 'g_rows_fp', message: 'm' }],
    ['no_run', { ok: false, error: 'no_run', message: 'm' }], ['month_not_over', { ok: false, error: 'month_not_over', message: 'm' }], ['unauthorized', { ok: false, error: 'unauthorized' }],
  ];
  for (const [lab, resp] of FAILS) {
    const run = async (T) => { const t = mk(T, { fin: () => clone(resp) }); await t.ctx.loadMonth(); await settle(); const n0 = t.log.posts.length; await t.ctx.toggleLock(); await settle();
      return JSON.stringify([t.log.posts.slice(n0), t.ctx.STATUS, t.log.alerts, t.log.toasts.slice(-1)]); };
    const now = await run(H);
    const old = await run(OLD);
    ok(now === old, 'F11 鎖定失敗（' + lab + '）：請求、狀態、對話框、提示跟改版前相同', [now, old]);
  }
  { const run = async (T) => { const t = mk(T, { netFail: true }); t.srv.status = 'final'; await t.ctx.loadMonth(); t.ctx.STATUS = 'draft'; await settle(); const n0 = t.log.posts.length; await t.ctx.toggleLock(); await settle(); return JSON.stringify([t.log.posts.slice(n0), t.ctx.STATUS]); };
    const now = await run(H);
    ok(now === await run(OLD), 'F12 鎖定斷線（network）→ 先問 payroll_status、已鎖才重讀：跟改版前相同', now);
    eq(JSON.parse(now), [['payroll_finalize', 'payroll_status', 'payroll_month'], 'final'], 'F12 序列＝鎖定、查狀態、重讀');
  }
  { const run = async (T) => { const t = mk(T, { fin: (b, srv) => { srv.status = 'draft'; return { ok: true, status: 'draft', count: 1, run_fp: 'v1:aaa' }; } }); t.srv.status = 'final'; await t.ctx.loadMonth(); await settle(); const n0 = t.log.posts.length; await t.ctx.toggleLock(); await settle(); return JSON.stringify([t.log.posts.slice(n0), t.ctx.STATUS]); };
    const now = await run(H);
    ok(now === await run(OLD), 'F13 解鎖：照舊重讀（解鎖不走這次的捷徑）', now);
    eq(JSON.parse(now), [['payroll_finalize', 'payroll_month'], 'draft'], 'F13 解鎖序列＝解鎖、重讀');
  }

  /* 健保扣款跟上月不同（Codex 2026-12-11 擋項①，fix/hdep-guards-1211）：後端回 health_changed → 跳確認框；
     按確定＝同一個店月帶回指紋 confirm_health 再鎖一次；按取消＝不鎖、不再送 */
  { const bodies = [];
    const hc = (b, srv) => { bodies.push(b.confirm_health || ''); if (b.confirm_health !== 'SSLGF|2026-11|E01:diff:1000>2000') return { ok: false, error: 'health_changed', sig: 'SSLGF|2026-11|E01:diff:1000>2000', list: [{ emp_id: 'E01', prev: 1000, now: 2000 }], message: '下面這幾位的健保扣款跟上個月不同' };
      srv.status = 'final'; return { ok: true, ym: b.ym, status: 'final', count: 1, run_fp: 'v1:aaa', cost_snap: clone(SNAP) }; };
    const t = await flow({ fin: hc });
    eq([t.after.filter(a => a === 'payroll_finalize').length, bodies, t.ctx.STATUS, t.log.alerts.filter(x => /^confirm:下面這幾位的健保扣款/.test(x)).length], [2, ['', 'SSLGF|2026-11|E01:diff:1000>2000'], 'final', 1], 'F14 health_changed → 確認框按確定 → 帶指紋再鎖一次 → 已鎖定');
    bodies.length = 0;
    const t2 = await flow({ fin: hc, confirm: () => false });
    eq([t2.after.filter(a => a === 'payroll_finalize').length, bodies, t2.ctx.STATUS, t2.ctx.LOCK_BUSY], [1, [''], 'draft', false], 'F14b 按取消 → 不鎖、不再送');
    bodies.length = 0;
    const t3 = await flow({ fin: hc });
    await t3.ctx.toggleLock(); await settle();
    eq(bodies.slice(2), [''], 'F14c 確認的指紋只用一次：下次按鎖定不會自動帶上');
    /* F14d 合 #329 鎖月擋（2026-12-11）：後端健保確認排在所有擋下檢查之後，正常不會先問健保再被 redo_days 擋；
       但按確定到重送之間剛好多了「核定之後又核准的單」→ 重送被 redo_days 擋：照一般被擋顯示（lockBlockedBox）、不再自動送第三次、仍是草稿 */
    bodies.length = 0;
    const rd = (b, srv) => b.confirm_health ? (bodies.push(b.confirm_health), { ok: false, error: 'redo_days', list: [], message: '下面 1 天核定之後又核准了單、還沒重新核定，不能鎖定' }) : hc(b, srv);
    const t4 = await flow({ fin: rd });
    eq([t4.after.filter(a => a === 'payroll_finalize').length, bodies, t4.ctx.STATUS, t4.log.alerts.filter(x => x === 'box:redo_days').length, t4.ctx.LOCK_BUSY],
      [2, ['', 'SSLGF|2026-11|E01:diff:1000>2000'], 'draft', 1, false], 'F14d 確認健保後重送被 redo_days 擋 → 顯示被擋視窗、不再送、仍是草稿');
  }

  console.log('══ 原文檢查 ══');
  { const tl = fnSrcFrom(H, 'toggleLock');
    ok(tl.indexOf("else if(r.ok&&lock&&r.already)") < tl.indexOf("typeof lockNoReload==='function'&&lockNoReload(r,lockKey,seq0,!!body.cost_snapshot)") && tl.indexOf("typeof lockNoReload==='function'&&lockNoReload(r,lockKey,seq0,!!body.cost_snapshot)") < tl.indexOf("else if(r.ok&&lock){ if(STORE+'|'+ym()===lockKey) STATUS=r.status; const ok=await loadMonth();"), 'toggleLock：already 在前、不重讀捷徑在中間、照舊重讀在後');
    ok(/const seq0=\(typeof LOAD_SEQ==='number'\)\?LOAD_SEQ:NaN;[^\n]*\n\s*const r=await wpost\('payroll_finalize'/.test(tl), 'toggleLock：送出鎖定前記下 LOAD_SEQ');
    const lm = fnSrcFrom(H, 'loadMonth');
    ok(lm.indexOf('RUN_FP=(r.run&&typeof r.run.fp===') > lm.indexOf('renderBonus();'), 'loadMonth：畫完之後才記指紋與字串');
  }
  console.log(fail ? `\n❌ 失敗 ${fail}（通過 ${pass}）` : `\n✅ 全部通過 (${pass}/${pass})`);
  finished = true;
  process.exit(fail ? 1 : 0);
})();
