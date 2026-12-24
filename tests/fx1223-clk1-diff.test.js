/* CLK-1 修正前後對照（2026-12-23 全系統驗證：考勤 B1 同一段核定時段兩段打卡短空檔、打卡 F4 夜間重算換回主線）。
 * 同一批亂數整月資料（每位同仁一個月、各自固定的店型與班型）分別在三個版本跑：
 *   改之前＝origin/main（FX_BASE，預設 3e10a07，只換 apps-script/Code.gs）；改之後＝這一版；改之後但 B1 關掉（GS_B1_OFF=1）。
 * 每一天跑：主管照班表核定 → 事後補卡（含打卡時間早於核定的「晚入帳」卡）→ 隔兩天 05:00 重算（helpers/late-lead-flow.js），
 *   另外照營運系統預填（fixtures/storeops-core-calc.js corePeriods）的時段再核一次；最後的打卡直接叫 computeApprovalStatus 6 種參數組合。
 * 斷言（差異只能出現在 B1、F4 兩種情境）：
 *   D1 改之前 vs 改之後（B1 關）：只有 F4 那種日子不同——核定當下套新規則、有晚入帳的卡、核定回應一字不差，只差夜間重算的狀態，而且改之後＝新規則對當下打卡的結果。
 *   D2 改之後 B1 開 vs 關：不同的日子全部是 B1 那種日子（某段核定時段裡有兩段以上打卡、每個空檔 15 分內而且合計 15 分內，被接成一串）；擋不擋、擋的規則一樣；
 *      遲到、早退分鐘、「有多出的打卡段」只會變少不會變多。
 *   D3 主線可核的新版一定可核：改之前核得過的，改之後一定核得過。
 *   D6 程式判的 B1 日子＝照主管 12/24 白話規則自己算的（不叫程式）；D7 每個空檔都 ≤15 但合計 >15 的日子（不是 B1 日子時）跟 B1 關掉逐字相同。
 *   D4 卡片遲到＝打卡端遲到：照預填核定、主管沒填遲到時，改之後卡片（預填 late）跟打卡端狀態的遲到不一樣的日子，改之前也一定不一樣（不新增不一致）。
 * 種子 FX_SEEDS（逗號分隔，預設 20261223,1223,777）、每個種子幾位同仁 FX_EMPS（預設 14）。差異清單印在最後（PR 說明照抄）。名字、工號一律假的。 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { check, show, done, ROOT } = require('./helpers/gs-sandbox');
const FE = require('./fixtures/storeops-core-calc.js');

const BASE = process.env.FX_BASE || '3e10a07';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fx1223-clk1-base-'));
fs.cpSync(path.join(ROOT, 'apps-script'), path.join(base, 'apps-script'), { recursive: true });
fs.writeFileSync(path.join(base, 'apps-script', 'Code.gs'), execFileSync('git', ['-C', ROOT, 'show', BASE + ':apps-script/Code.gs']));

const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
function month(seed, nEmp) {
  const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)], ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const out = [];
  for (let e = 0; e < nEmp; e++) {
    const brk = pick([null, null, [720, 780], [840, 900]]);      // 門市（沒有不打卡休息帶）／央廚 12–13／總部 14–15
    const S = pick([480, 540, 600]), shape = pick(['one', 'one', 'two', 'split']);
    const bs = brk ? brk[0] : 720, be = brk ? brk[1] : 780, E = Math.min(1320, S + (shape === 'one' ? 480 : 540));      // 一天 8 小時（兩段班中間空 1 小時）
    const per = shape === 'one' ? [[S, E]] : shape === 'two' ? [[S, bs], [be, E]] : [[S, S + 180], [S + 240, E]];
    for (let day = 1; day <= 30; day++) {
      if (rnd() < 0.15) continue;      // 休假
      const date = '2026-12-' + String(day).padStart(2, '0');
      const kind = pick(['normal', 'normal', 'normal', 'short', 'short', 'fragS', 'fragE', 'mid', 'long', 'late', 'early', 'lead', 'lead', 'leadMiss', 'leadMiss', 'loneIn', 'loneOut', 'brkSeg', 'shortLate', 'multi', 'multi']);
      let segs = [];
      const a0 = per[0][0], z0 = per[per.length - 1][1];
      const jit = () => ri(-8, 8);
      if (kind === 'normal') segs = per.map(([a, b]) => [a + jit(), b + jit()]);
      else if (kind === 'short' || kind === 'shortLate') {      // 同一段班裡中間出去一下（1–15 分，偶爾 16–20）
        const late = kind === 'shortLate' ? ri(1, 40) : 0;
        segs = per.map(([a, b]) => [a + late + (late ? 0 : jit()), b + jit()]);
        const k = ri(0, segs.length - 1), [a, b] = segs[k], x = ri(a + 30, Math.max(a + 31, b - 30)), g = rnd() < 0.8 ? ri(1, 15) : ri(16, 20);
        if (x + g < b - 5) segs.splice(k, 1, [a, x], [x + g, b]);
      } else if (kind === 'multi') {      // 同一段班出去好幾次（2–4 次、每次 4–12 分；合計常常超過 15）——主管 12/24 累計門檻
        segs = per.map(([a, b]) => [a + jit(), b + jit()]);
        const k = ri(0, segs.length - 1), [a, b] = segs[k], n = ri(2, 4), w = (b - a) / (n + 1), parts = [];
        let s0 = a;
        for (let j = 1; j <= n; j++) { const x = Math.round(a + j * w) + ri(-10, 10), g = ri(4, 12); parts.push([s0, x]); s0 = x + g; }
        if (s0 < b - 5) { parts.push([s0, b]); segs.splice(k, 1, ...parts); }
      } else if (kind === 'fragS') { const t = a0 - ri(3, 20); segs = [[t, a0 + ri(1, 6)], [a0 + ri(8, 16), per[0][1] + jit()]].concat(per.slice(1).map(([a, b]) => [a + jit(), b + jit()])); }
      else if (kind === 'fragE') { segs = per.slice(0, -1).map(([a, b]) => [a + jit(), b + jit()]).concat([[per[per.length - 1][0] + jit(), z0 - ri(5, 16)], [z0 - ri(1, 4), z0 + ri(2, 15)]]); }
      else if (kind === 'mid' || kind === 'long') {
        segs = per.map(([a, b]) => [a + jit(), b + jit()]);
        const k = ri(0, segs.length - 1), [a, b] = segs[k], x = ri(a + 30, Math.max(a + 31, b - 60)), g = kind === 'mid' ? ri(16, 29) : ri(30, 90);
        if (x + g < b - 5) segs.splice(k, 1, [a, x], [x + g, b]);
      } else if (kind === 'late') segs = per.map(([a, b], i) => [a + (i === 0 ? ri(1, 90) : jit()), b + jit()]);
      else if (kind === 'early') segs = per.map(([a, b], i) => [a + jit(), b - (i === per.length - 1 ? ri(1, 90) : 0)]);
      else if (kind === 'lead') { const t = rnd() < 0.5 ? ri(bs, be + 30) : ri(be, be + 120); segs = [[t, z0 + jit()]]; }      // 上午整段沒到
      else if (kind === 'leadMiss') { const t = rnd() < 0.5 ? ri(bs, be + 30) : ri(be, be + 180); segs = [[t, Math.max(t + 20, z0 - ri(0, 60))]]; }      // 上午整段沒到、下班卡常晚入帳（F4 那種）
      else if (kind === 'loneIn') segs = [[a0 + jit(), null]];
      else if (kind === 'loneOut') segs = [[null, z0 + jit()]];
      else if (kind === 'brkSeg') { const t = ri(bs + 5, be - 20); segs = [[t, t + ri(3, 15)], [Math.max(t + 20, be + ri(-5, 15)), z0 + jit()]]; }
      // 卡要照時間先後、不重疊、在當天 00:00–23:30 內
      const cards = [];
      let last = -1, bad = false;
      segs.forEach(([a, b]) => { [[a, 'in'], [b, 'out']].forEach(([t, ty]) => { if (t == null) return; if (t <= last || t < 0 || t > 1410) bad = true; last = t; cards.push([t, ty]); }); });
      if (bad || !cards.length) continue;
      const lastT = cards[cards.length - 1][0];
      // 核定時刻：多半下班後；有時上班中（之後的卡核定後才打）；有時一張卡晚入帳（打卡時間早於核定、核定後才進表）
      const mode = rnd();
      let approveAt, before = cards.slice(), after = [];
      if (mode < 0.65) approveAt = Math.min(1435, lastT + ri(5, 90));
      else if (mode < 0.82 && cards.length > 1) { approveAt = ri(cards[0][0] + 1, lastT - 1); before = cards.filter((c) => c[0] <= approveAt); after = cards.filter((c) => c[0] > approveAt); }
      else { approveAt = Math.min(1435, lastT + ri(5, 60)); if (cards.length > 1) { const k = ri(1, cards.length - 1); after = [cards[k]]; before = cards.filter((c, i) => i !== k); } }
      const reqs = [];
      const qq = rnd();
      if (kind === 'leadMiss') {      // F4 那種：核定時只有上班卡＋已核准下班忘打卡單，下班卡打卡時間早於核定、核定後才入帳（一半）
        if (rnd() < 0.7) reqs.push({ kind: 'miss', miss_type: 'out', start: '', end: hm(z0) });
        if (rnd() < 0.5 && cards.length === 2) { before = [cards[0]]; after = [cards[1]]; approveAt = Math.min(1435, Math.max(approveAt, cards[1][0] + ri(5, 60))); }
      } else if (kind === 'loneIn' && qq < 0.6) reqs.push({ kind: 'miss', miss_type: 'out', start: '', end: hm(z0) });
      else if (kind === 'loneOut' && qq < 0.6) reqs.push({ kind: 'miss', miss_type: 'in', start: hm(a0), end: '' });
      else if (qq < 0.06) reqs.push({ kind: 'leave', leave_type: '事假', start: hm(per[0][0]), end: hm(per[0][0] + 60), hours: 1 });
      const lm = rnd();
      const late_min = kind === 'leadMiss' && lm < 0.5 ? String(ri(200, 480)) : lm < 0.85 ? '' : lm < 0.92 ? '0' : String(ri(1, 240));
      const toHm = (c) => [hm(c[0]), c[1]];
      out.push({ i: out.length, emp: 'E' + e, kind, date, brk: brk ? { start: hm(bs), end: hm(be) } : null, periods: per.map(([a, b]) => ({ start: hm(a), end: hm(b) })), reqs, late_min,
        before: before.map(toHm), after: after.map(toHm), approveAt: date + 'T' + hm(approveAt) + ':00', recheckAt: (day >= 29 ? '2027-01-0' + (day - 27) : '2026-12-' + String(day + 2).padStart(2, '0')) + 'T05:00:00', cut: 'after' });
    }
  }
  return out;
}
/** 營運系統預填（核定當下看得到的卡＋已核准申請）；算不出時段＝null */
function prefill(sc) {
  const pu = [];
  let open = null;
  sc.before.forEach(([t, ty]) => { if (ty === 'in') { if (open) pu.push({ in: open, out: null, cross: false }); open = t; } else { pu.push({ in: open, out: t, cross: false }); open = null; } });
  if (open) pu.push({ in: open, out: null, cross: false });
  let r = null;
  try { r = FE.corePeriods({ segs: pu, plan: { work: true, segs: sc.periods.map((p) => ({ start: p.start, end: p.end })), date: sc.date }, reqs: sc.reqs.map((x) => Object.assign({}, x)), brk: sc.brk ? { start: sc.brk.start, end: sc.brk.end } : null }); } catch (e) { r = null; }
  return r && r.periods && r.periods.length ? r : null;
}
const run = (root, list, off) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fx1223-clk1-in-')), f = path.join(dir, 'in.json');
  fs.writeFileSync(f, JSON.stringify(list));
  const env = Object.assign({}, process.env, { GS_ROOT: root, FX_IN: f });
  if (off) env.GS_B1_OFF = '1'; else delete env.GS_B1_OFF;
  try { return JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'fx1223-clk1-run.js')], { env, encoding: 'utf8', maxBuffer: 512 << 20 })); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

const seeds = String(process.env.FX_SEEDS || '20261223,1223,777').split(',').map(Number);
const nEmp = Number(process.env.FX_EMPS) || 14;
const all = [];
seeds.forEach((sd) => month(sd, nEmp).forEach((sc) => {
  all.push(Object.assign({}, sc, { seed: sd, src: 'sched' }));
  const pf = prefill(sc);
  if (pf) all.push(Object.assign({}, sc, { seed: sd, src: 'prefill', periods: pf.periods.map((p) => ({ start: p.start, end: p.end })), card: pf.late }));
}));
const A = run(base, all, false), B = run(ROOT, all, false), C = run(ROOT, all, true);
// D5（換版當下）：改之前的程式核定寫的列（狀態＝A 的核定寫入），換成這一版後夜裡重算＝這一版自己核定的列夜裡的結果（核定時用哪一套就照哪一套）
const eIdx = all.map((sc, i) => i).filter((i) => A[i].flow.ap && A[i].flow.ap.ok && B[i].flow.ap && B[i].flow.ap.ok && A[i].flow.trig === B[i].flow.trig);
const E5 = run(ROOT, eIdx.map((i) => Object.assign({}, all[i], { st0: A[i].flow.ap.st })), false);
//   夜裡只重算原狀態有缺卡類字樣的列（recheckPendingApprovalStatuses 的 FILTER）：原狀態沒有＝不動；原狀態跟這一版核定寫入都有＝兩邊夜裡一樣
const FILTER = /該段無打卡|打卡未入帳|第|忘刷卡|上班中/;
const d5bad = eIdx.filter((i, k) => (!FILTER.test(A[i].flow.ap.st) ? E5[k].flow.st !== A[i].flow.ap.st : FILTER.test(B[i].flow.ap.st) && E5[k].flow.st !== B[i].flow.st));
const J = JSON.stringify;
const marks = (st) => String(st || '').split('、').reduce((o, x) => { let g; if ((g = /^遲到(\d+)分$/.exec(x))) o.l += Number(g[1]); else if ((g = /^早退(\d+)分$/.exec(x))) o.e += Number(g[1]); else if (x === '有多出的打卡段') o.x++; return o; }, { l: 0, e: 0, x: 0 });
const sysLate = (st) => marks(st).l;
const fields = (r) => ({ ap: r.flow.ap, trig: r.flow.trig, st: r.flow.st, st2: r.flow.st2, fixed: r.flow.fixed, nightNew: r.flow.nightNew, fresh: r.flow.fresh, freshOk: r.flow.freshOk, trigNow: r.flow.trigNow, cas: r.cas, thr: r.flow.throw });
const cnt = { days: all.length, sched: 0, prefill: 0, b1hit: 0, cumOnly: 0, late: 0, trigOk: 0, apOk: 0 };
const d6bad = [], d7bad = [], d8bad = [];
let d8n = 0;
const d1bad = [], d1f4 = [], d2bad = [], d2b1 = [], d3bad = [], d4new = [], d4base = [], d4now = [], ex = { b1: [], f4: [] };
all.forEach((sc, i) => {
  const a = A[i], b = B[i], c = C[i];
  cnt[sc.src]++;
  if (b.b1) cnt.b1hit++;
  if (b.cumOnly) cnt.cumOnly++;
  if (b.b1 !== b.rule) d6bad.push(i);
  if (b.cumOnly && !b.b1 && J(fields(b)) !== J(fields(c))) d7bad.push(i);
  // D8：核定套「上午整段沒到改算遲到」（LATE_LEAD_FROM）的列：核定寫入跟改之前逐字相同；夜間重算只有 F4 那種日子可以不同（D1 管）
  if (a.flow.trig === true || b.flow.trig === true) { d8n++; if (a.flow.trig !== b.flow.trig || J(a.flow.ap) !== J(b.flow.ap)) d8bad.push(i); }
  if ((sc.after || []).some((x) => sc.date + 'T' + x[0] + ':00' <= sc.approveAt)) cnt.late++;
  if (c.flow.ap && c.flow.ap.ok) { cnt.apOk++; if (c.flow.trig) cnt.trigOk++; }
  // D1：改之前 vs 改之後（B1 關）
  const fa = fields(a), fc = fields(c);
  if (J(fa) !== J(fc)) {
    const onlyNight = J(Object.assign({}, fa, { st: 0, st2: 0, fixed: 0, fresh: 0, freshOk: 0, trigNow: 0 })) === J(Object.assign({}, fc, { st: 0, st2: 0, fixed: 0, fresh: 0, freshOk: 0, trigNow: 0 }));
    const backdated = (sc.after || []).some((x) => sc.date + 'T' + x[0] + ':00' <= sc.approveAt);
    if (onlyNight && c.flow.trig === true && backdated && c.flow.st === c.flow.nightNew && a.flow.st !== a.flow.nightNew) { d1f4.push(i); if (ex.f4.length < 8) ex.f4.push([sc.seed, sc.emp, sc.date, sc.src, a.flow.ap.st, a.flow.st, c.flow.st]); }
    else d1bad.push(i);
  }
  // D2：B1 開 vs 關
  const fb = fields(b);
  if (J(fb) !== J(fc)) {
    const sts = (f) => [f.ap && f.ap.st, f.st, f.st2, f.nightNew, f.fresh].concat(f.cas);
    const sb = sts(fb), scc = sts(fc);
    const mono = sb.every((x, k) => { const p = marks(x), q = marks(scc[k]); return p.l <= q.l && p.e <= q.e && p.x <= q.x; });
    const sameBlock = J([fb.ap && fb.ap.ok, fb.ap && fb.ap.error, fb.ap && fb.ap.rules, fb.trig]) === J([fc.ap && fc.ap.ok, fc.ap && fc.ap.error, fc.ap && fc.ap.rules, fc.trig]);
    if (b.b1 === true && mono && sameBlock) { d2b1.push(i); if (ex.b1.length < 10) ex.b1.push([sc.seed, sc.emp, sc.date, sc.kind, sc.src, sc.periods.map((p) => p.start + '-' + p.end).join(','), sc.before.concat(sc.after).map((x) => x[0] + x[1][0]).join(' '), c.flow.ap.st, b.flow.ap.st]); }
    else d2bad.push(i);
  }
  // D3
  if (a.flow.ap && a.flow.ap.ok && !(b.flow.ap && b.flow.ap.ok)) d3bad.push(i);
  // D4（照預填、主管沒填遲到、核得過）
  if (sc.src === 'prefill' && sc.late_min === '') {
    if (a.flow.ap && a.flow.ap.ok && sysLate(a.flow.ap.st) !== sc.card) d4base.push(i);
    if (b.flow.ap && b.flow.ap.ok && sysLate(b.flow.ap.st) !== sc.card) { d4now.push(i); if (!(a.flow.ap && a.flow.ap.ok && sysLate(a.flow.ap.st) !== sc.card)) d4new.push(i); }
  }
});
fs.rmSync(base, { recursive: true, force: true });
show('D0', '天數（照班表核／照預填核）、B1 那種日子、有晚入帳卡的日子、核得過的、其中核定套新規則的（種子 ' + seeds.join(',') + '，每種子 ' + nEmp + ' 位同仁×一個月）', cnt);
check('D0b', '語料有涵蓋到（每個種子）：B1 那種日子至少 35、累計超過 15 那種至少 20、晚入帳卡至少 35、核定套新規則且核得過至少 8', [cnt.b1hit >= 35 * seeds.length, cnt.cumOnly >= 20 * seeds.length, cnt.late >= 35 * seeds.length, cnt.trigOk >= 8 * seeds.length], [true, true, true, true]);
check('D6', '程式判的 B1 日子＝照主管 12/24 白話規則自己算的（每個空檔 ≤15、合計 ≤15、不碰休息帶）', d6bad.slice(0, 5).map((i) => [all[i].seed, all[i].emp, all[i].date, all[i].kind, all[i].src, B[i].b1, B[i].rule]), []);
check('D8', '核定套「上午整段沒到改算遲到」的列（' + d8n + ' 天次）：會不會套、核定回應跟改之前逐字相同', d8bad.slice(0, 5).map((i) => [all[i].seed, all[i].emp, all[i].date, all[i].kind, all[i].src, A[i].flow.ap && A[i].flow.ap.st, B[i].flow.ap && B[i].flow.ap.st]), []);
check('D7', '每個空檔都 ≤15 但合計 >15 的日子（沒有別段核定時段算 B1）：跟 B1 關掉逐字相同', d7bad.slice(0, 5).map((i) => [all[i].seed, all[i].emp, all[i].date, all[i].kind, all[i].src]), []);
check('D1', '改之前 vs 改之後（B1 關）：不同的只有 F4 那種日子（核定套新規則、有晚入帳的卡、核定回應一樣、夜間＝新規則對當下打卡）',
  d1bad.slice(0, 5).map((i) => [all[i].seed, all[i].emp, all[i].date, all[i].src, A[i].flow.ap && A[i].flow.ap.st, A[i].flow.st, C[i].flow.st, C[i].flow.nightNew]), []);
check('D2', 'B1 開 vs 關：不同的全部是 B1 那種日子、擋不擋一樣、遲到早退與「有多出的打卡段」只少不多',
  d2bad.slice(0, 5).map((i) => [all[i].seed, all[i].emp, all[i].date, all[i].kind, all[i].src, B[i].b1, C[i].flow.ap && C[i].flow.ap.st, B[i].flow.ap && B[i].flow.ap.st]), []);
check('D3', '主線可核的新版一定可核：改之前核得過、改之後核不過的日子', d3bad.slice(0, 5).map((i) => [all[i].seed, all[i].emp, all[i].date, all[i].src, B[i].flow.ap]), []);
check('D4', '卡片遲到＝打卡端遲到：照預填核定時，改之後新增的不一致', d4new.slice(0, 5).map((i) => [all[i].seed, all[i].emp, all[i].date, all[i].card, B[i].flow.ap.st]), []);
check('D5', '換版當下：改之前的程式核定寫的列，這一版夜裡重算＝這一版自己核定的列夜裡的結果（' + eIdx.length + ' 列，其中夜裡會重算的 ' + eIdx.filter((i) => FILTER.test(A[i].flow.ap.st)).length + ' 列）', d5bad.slice(0, 5).map((i) => [all[i].seed, all[i].emp, all[i].date, all[i].src, A[i].flow.ap.st, B[i].flow.ap.st, E5[eIdx.indexOf(i)].flow.st, B[i].flow.st]), []);
show('D4n', '（對照）照預填核定、卡片遲到≠打卡端遲到的日子：改之前／改之後', [d4base.length, d4now.length]);
show('DIFF', '差異清單：F4 夜間重算改判（日子數）、B1 短空檔改判（日子數）', [d1f4.length, d2b1.length]);
{
  const g = { apChanged: 0, nightOnly: 0, lateMin: 0, earlyMin: 0, extraNote: 0 };
  d2b1.forEach((i) => { const p = marks(C[i].flow.ap && C[i].flow.ap.st), q = marks(B[i].flow.ap && B[i].flow.ap.st); if ((C[i].flow.ap && C[i].flow.ap.st) !== (B[i].flow.ap && B[i].flow.ap.st)) { g.apChanged++; g.lateMin += p.l - q.l; g.earlyMin += p.e - q.e; g.extraNote += p.x - q.x; } else g.nightOnly++; });
  show('DIFF-B1n', 'B1 改判細目：核定寫入不同的日子／只有夜間重算或直接比對不同的日子／核定寫入合計少記的遲到分鐘、早退分鐘、「有多出的打卡段」筆數', g);
}
show('DIFF-F4', 'F4 例子 [種子, 同仁, 日期, 核定時段來源, 核定寫入, 改之前夜間, 改之後夜間]', ex.f4);
show('DIFF-B1', 'B1 例子 [種子, 同仁, 日期, 樣態, 時段來源, 核定時段, 打卡, 改之前核定狀態, 改之後核定狀態]', ex.b1);
done();
