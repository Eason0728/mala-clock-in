/* 跨店支援成本兩邊顯示＋鎖月擋項：同仁薪資一個數字都不能變（2026-12-03 硬規則）。
 * 正式版基準（XSUP_BASE，預設 afb860c＝本分支的 origin/main）vs 本版，同一份假資料、同一串操作（xstore-lock-flow 的隨機情境＋支援店打卡事件）：
 *   算草稿 → 隨機操作 → 一半重算 → 鎖月（畫面送同一份假快照）→ 開頁（payroll_month）。
 * 檢查：
 *   (a) 開關關（PAY_XSUP_LOCK_GATE=off）：每個回應（拿掉新增的 xsup_cost 鍵）、run／item／鎖定快照／稽核，跟基準逐位元組相同；
 *   (b) 開關開（預設）、沒有②③④：同 (a)；
 *   (c) 開關開、有②③④：本版回 xsup_gate 擋下、表上什麼都沒寫（run／item／快照／稽核跟鎖定前逐位元組相同）；基準鎖得下去／擋下都照記；
 *       被擋的每一組都驗過真的有那種漏（②支援店有打卡沒核定、④請款逐筆沒有門市代碼）；
 *   (d) 每位同仁的實付、應發、扣款、各薪資項目：兩版逐位元組相同（run／item 比對已含，另外單獨數一次）。
 * 全部虛構。XSUP_FLOW_N 可調（預設 600）。 */
'use strict';
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const N = parseInt(process.env.XSUP_FLOW_N || '600', 10);
const BASE = process.env.XSUP_BASE || 'afb860c';
let p = 0, f = 0;
const chk = (n, g, w) => { const a = JSON.stringify(g), b = JSON.stringify(w), ok = a === b; ok ? p++ : f++; console.log((ok ? '✓ ' : '✗ ') + n + ': ' + a + (ok ? '' : ' ← 應為 ' + b)); };
const T = fs.readFileSync(path.join(__dirname, 'election-day-emp.test.js'), 'utf8');
const mod = { exports: {} };
new Function('require', 'module', '__dirname', T.slice(0, T.indexOf('const BASE_REF')).replace("'use strict';", '') + '\nmodule.exports = { world };')(require, mod, __dirname);
const world = mod.exports.world;
let baseSrc = null;
try { baseSrc = execFileSync('git', ['show', BASE + ':apps-script/Payroll.gs'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); } catch (e) {}
if (!baseSrc) { console.log('✗ 讀不到基準 ' + BASE); console.log('\n❌ 跨店支援成本 薪資不變對照：0 過、1 失敗'); process.exit(1); }
const nowSrc = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');

let seed = 20261203;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const q = (mx) => Math.round(rnd() * mx * 2) / 2;
const Wc = { t: 'W', s: 'A' }, Hc = { t: 'H' };
const AP = (h) => ({ approved_hours: h, status_text: '正常', periods: '', manager_name: '' });

function scenario() {
  const n = 1 + Math.floor(rnd() * 4), X = [], ap = {}, xmap = [], input = [], ev = [];
  for (let i = 0; i < n; i++) {
    const ft = rnd() < 0.5, h = rnd() < 0.8 ? q(8) : 8 + q(3), ot = h > 8 && rnd() < 0.7 ? h - 8 : 0;
    const more = { cells: { '2026-11-10': pick([Wc, Hc]) }, hours: rnd() < 0.6 ? { '2026-11-10': q(8) } : {} };
    X.push(['x' + i, '假人' + i, ft, pick([Wc, Wc, Hc]), h, ot, more]);
    const emp = 'E' + (i + 1), acct = 'H' + (i + 1);
    let autoH = 0;
    if (rnd() < 0.6) {
      xmap.push({ emp_no: String(i + 1), pay_store: 'SSLGF', acct_store: 'SSLGF', emp_id: emp, state: 'confirmed', not_support: 'false', synced_at: '2026-11-05' },
                { emp_no: String(i + 1), pay_store: 'SSLGF', acct_store: 'SSLHQ', emp_id: acct, state: 'confirmed', not_support: 'false', synced_at: '2026-11-05' });
      ['2026-11-10', '2026-11-28'].forEach((d) => { if (rnd() < 0.6) { const hh = q(6); if (hh > 0) { ((ap[d] = ap[d] || {}))[acct] = AP(hh); autoH += hh; ev.push({ ts: d + 'T10:00:00+08:00', emp_id: acct }); } } });
    }
    if (rnd() < 0.4) {
      const tot = Math.max(1, autoH || q(8)), fixed = rnd() < 0.4 ? 1000 + Math.floor(rnd() * 3000) : '';
      const rows = rnd() < 0.5 ? [{ code: 'SSLHQ', store: '支援店', hours: tot, rate: 200, amount: fixed, keep: true, auto_h: autoH }]
        : [{ code: 'SSLHQ', store: '支援店', hours: Math.max(0.5, Math.floor(tot / 2)), rate: 200, amount: fixed, keep: true, auto_h: autoH }, { code: 'SSLHQ', store: '支援店', hours: Math.max(0.5, tot - Math.floor(tot / 2)), rate: 200, amount: '', keep: true }];
      input.push({ ym: '2026-11', emp_id: emp, store: 'SSLGF', hours: 0, extra_ot: 0, deduct_days: 0, support: JSON.stringify(rows), hours_manual: '' });
    }
  }
  return { X, ap, xmap, input, ev, hol: rnd() < 0.3 ? '2026-11-10' : '' };
}
function mkW(sc, gs, gateProp) {
  const w = world({ only: [], extra: sc.X, hol: sc.hol, gs });
  w.DB.store.push({ code: 'SSLHQ', name: '支援店', clock_ss_id: 'ck-hq', active: 'true', support_group: 'sxl' });
  w.DB.xmap = JSON.parse(JSON.stringify(sc.xmap)); w.DB.input = JSON.parse(JSON.stringify(sc.input));
  w.sb.__AP = { SSLHQ: JSON.parse(JSON.stringify(sc.ap)) };
  w.sb.__EV = { SSLHQ: JSON.parse(JSON.stringify(sc.ev)) };
  w.F('(function(){ payXsupData_ = function(withDays){ return { xmap: payRead("xmap"), stores: payRead("store"), master: payRead("master"), approvedMap: function(c){ return globalThis.__AP[c] || {}; }, events: function(c){ return globalThis.__EV[c] || []; }, tsDate: function(s){ return String(s).slice(0,10); }, today: "2026-12-01", days: !!withDays }; }; payCostSnapRows_ = function(){ return JSON.parse(JSON.stringify(globalThis.__DB.cost_snapshot || [])); }; })')();
  const props = gateProp == null ? {} : { PAY_XSUP_LOCK_GATE: gateProp };
  w.sb.PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty() {} }) };
  return w;
}
const TIMEK = ['run_at', 'updated_at', 'ts'];
const norm = (x) => JSON.stringify(x, (k, v) => (TIMEK.indexOf(k) >= 0 ? '' : v));
const noX = (r) => { if (!r || typeof r !== 'object') return r; const o = Object.assign({}, r); delete o.xsup_cost; return o; };
const tables = (w) => norm(['run', 'item', 'cost_snapshot', 'audit', 'input', 'master', 'xmap'].map((k) => w.DB[k] || []));
const pay = (w) => norm((w.DB.run || []).map((r) => [r.emp_id, r.gross, r.deduction, r.net, r.total_hours, r.ot_paid_hours, r.support_hours])) + norm((w.DB.item || []).map((r) => [r.emp_id, r.item_key, r.qty, r.rate, r.amount]));

const S = { n: 0, off: { same: 0, diff: 0 }, onClean: { same: 0, diff: 0 }, onGate: { blocked: 0, untouched: 0, justified: 0, wrong: 0, baseOk: 0 }, payDiff: 0, monthSame: 0, monthDiff: 0, monthErr: 0, kinds: {}, xc: 0 };
const ex = {};
const t0 = Date.now();
for (let it = 0; it < N; it++) {
  const sc = scenario();
  // 一部分情境加漏：② 支援店有打卡、那天沒核定；④ 支援列沒有門市（認不出的門市名）
  const leak = rnd();
  if (leak < 0.3 && sc.xmap.length) sc.ev.push({ ts: '2026-11-15T10:00:00+08:00', emp_id: sc.xmap[1].emp_id });
  else if (leak < 0.55 && sc.input.length) { const r = sc.input[0], rows = JSON.parse(r.support); rows[0].code = ''; rows[0].store = '不知道哪家'; r.support = JSON.stringify(rows); }
  const xflag = rnd() < 0.5 ? 1 : undefined;   // 新版薪資頁帶 xsup_cost:1；沒帶＝舊頁面（回應要跟基準逐位元組相同、連 xsup_cost 都沒有）
  const gateProp = rnd() < 0.5 ? 'off' : (rnd() < 0.5 ? null : pick(['on', 'xx', '', '0']));
  const A = mkW(sc, baseSrc, gateProp), B = mkW(sc, nowSrc, gateProp);
  const calc = (w) => w.F('handlePayrollCalc')({ admin_key: 'x', ym: '2026-11', store: 'SSLGF', inputs: {}, xsup_cost: xflag });
  const ca = calc(A), cb = calc(B);
  if (cb && cb.xsup_cost) S.xc++;
  if (!xflag && cb && 'xsup_cost' in cb) S.xcLeak = (S.xcLeak || 0) + 1;
  const same1 = norm(noX(ca)) === norm(noX(cb)) && tables(A) === tables(B);
  const op = pick(['none', 'auto', 'clear', 'amount']);
  [A, B].forEach((w) => {
    if (op === 'clear') w.DB.input = [];
    if (op === 'amount') w.DB.input.forEach((r) => { const s = JSON.parse(r.support); s.forEach((x) => { x.amount = 777; }); r.support = JSON.stringify(s); });
    if (op === 'auto' && sc.xmap.length) { const d = w.sb.__AP.SSLHQ['2026-11-28'] = w.sb.__AP.SSLHQ['2026-11-28'] || {}; d[sc.xmap[1].emp_id] = AP(3); }
  });
  if (rnd() < 0.5) { calc(A); calc(B); }
  const before = tables(B);
  const body = { admin_key: 'x', ym: '2026-11', store: 'SSLGF', lock: true, cost_snapshot: { total: 1, support: {}, detail: { v: 1, co_auto: {}, emp: [], sup: [] } } };
  const la = A.F('handlePayrollFinalize')(JSON.parse(JSON.stringify(body))), lb = B.F('handlePayrollFinalize')(JSON.parse(JSON.stringify(body)));
  S.n++;
  const gateOn = gateProp !== 'off';
  if (lb && lb.error === 'xsup_gate') {
    S.onGate.blocked++;
    if (!gateOn) { S.off.diff++; if (!ex.off) ex.off = { lb }; continue; }
    if (la.ok) S.onGate.baseOk++;
    if (tables(B) === before) S.onGate.untouched++;
    // 每一種擋都要對得上真的漏
    const kinds = lb.list.map((x) => x.kind);
    kinds.forEach((k) => { S.kinds[k] = (S.kinds[k] || 0) + 1; });
    const ok2 = lb.list.filter((x) => x.kind === 'unapproved').every((x) => x.dates.every((d) => sc.ev.some((e) => e.ts.slice(0, 10) === d) && !(B.sb.__AP.SSLHQ[d] || {})[sc.xmap[1] && sc.xmap[1].emp_id]));
    const runXs = []; B.DB.run.forEach((r) => { const oi = r.ot_info ? JSON.parse(r.ot_info) : {}; (oi.xsup || []).forEach((x) => runXs.push(x)); });
    const ok4 = lb.list.filter((x) => x.kind === 'nocode').every(() => runXs.some((x) => !String(x.code || '').trim() && (Number(x.hours) || Number(x.amount))));
    if (ok2 && ok4 && kinds.length) S.onGate.justified++; else { S.onGate.wrong++; if (!ex.wrong) ex.wrong = { lb, ev: sc.ev }; }
    continue;
  }
  const sameAll = same1 && norm(noX(la)) === norm(noX(lb)) && tables(A) === tables(B);
  if (pay(A) !== pay(B)) S.payDiff++;
  const bucket = gateOn ? S.onClean : S.off;
  if (sameAll) bucket.same++; else { bucket.diff++; if (!ex.diff) ex.diff = { gateProp, la: norm(noX(la)).slice(0, 300), lb: norm(noX(lb)).slice(0, 300) }; }
  // 開頁：拿掉 xsup_cost 後兩版逐位元組相同
  let ma = null, mb = null;
  try { ma = A.F('handlePayrollMonth')({ admin_key: 'x', ym: '2026-11', store: 'SSLGF', xsup_cost: xflag }); mb = B.F('handlePayrollMonth')({ admin_key: 'x', ym: '2026-11', store: 'SSLGF', xsup_cost: xflag }); } catch (e) { S.monthErr++; if (!ex.month) ex.month = String(e && e.stack || e).slice(0, 400); }
  if (mb && !xflag && 'xsup_cost' in mb) S.xcLeak = (S.xcLeak || 0) + 1;
  if (mb && xflag && mb.xsup_cost) S.xm = (S.xm || 0) + 1;
  if (ma && mb) { if (norm(noX(ma)) === norm(noX(mb)) && tables(A) === tables(B)) S.monthSame++; else { S.monthDiff++; if (!ex.md) ex.md = { a: norm(noX(ma)).slice(0, 200), b: norm(noX(mb)).slice(0, 200) }; } }
}
console.log('基準 ' + BASE + '；' + N + ' 組（' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒）；' + JSON.stringify(S));
chk('(a) 開關關：回應（拿掉 xsup_cost）、run／item／快照／稽核跟基準逐位元組相同，不符組數', S.off.diff, 0);
chk('(b) 開關開、沒有②③④：同上，不符組數', S.onClean.diff, 0);
chk('(c) 開關開、有漏：被擋的組表上什麼都沒寫（跟鎖定前逐位元組相同）', S.onGate.untouched, S.onGate.blocked);
chk('(c) 被擋的每一組都對得上真的漏（②有打卡沒核定、④沒有門市代碼），不符組數', S.onGate.wrong, 0);
chk('(d) 每位同仁實付／應發／扣款／各項目兩版不同的組數（沒被新擋項擋下的組）', S.payDiff, 0);
chk('開頁 payroll_month（拿掉 xsup_cost）兩版相同，不符組數；開頁沒丟例外', [S.monthDiff, S.monthErr], [0, 0]);
chk('沒帶 xsup_cost:1 的請求（舊頁面）：calc／month 回應連 xsup_cost 鍵都沒有', S.xcLeak || 0, 0);
chk('涵蓋：開關關／開都有足夠組數、②④兩種擋都出現、基準鎖得下去但本版擋下的組、calc 回應帶 xsup_cost', [S.off.same > N / 5, S.onClean.same > N / 8, (S.kinds.unapproved || 0) > 3, (S.kinds.nocode || 0) > 3, S.onGate.baseOk > 5, S.xc > N / 4 && (S.xm || 0) > N / 5], [true, true, true, true, true, true]);
Object.keys(ex).forEach((k) => console.log('  例 ' + k + '：' + JSON.stringify(ex[k]).slice(0, 1500)));
console.log('\n' + (f ? '❌' : '✅') + ' 跨店支援成本 薪資不變對照：' + p + ' 過、' + f + ' 失敗');
process.exit(f ? 1 : 0);
