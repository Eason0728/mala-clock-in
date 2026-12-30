/* 緊接忘打卡單：computeApprovalStatus 單元層固定種子亂數（主線 003f3b0 vs 這版）。共用工具 helpers/miss-adj-world.js（沙盒＝helpers/gs-sandbox）。
 * 不變式：沒有整段單標記＝主線；有不打卡休息帶＝主線；其餘只會讓遲到／早退分鐘變少、無打卡張數不減、其他註記不變、不受單子順序與「跟核定時段零重疊的單」影響。
 * 用法：node tests/miss-adj-unit-random.test.js（SEED、N 可換；MISS_ADJ_ROOT＝拿別版程式跑同一套） */
'use strict';
const W = require('./helpers/miss-adj-world');
W.quiet();
const N = +(process.env.N || 20000), R = W.rng(+(process.env.SEED || 7)), D = W.D1, hm = W.hm;
const V = {};
for (const [k, H] of Object.entries(W.versions())) V[k] = H.make({ now: H.T(W.NOW), self: { roster: [], events: [] } }).sb;
const ms = (sb, m) => sb.hmToMs(m >= 1440 ? '2026-12-11' : D, hm(m));
const OFFS = [-60, -30, -16, -15, -10, -5, -1, 0, 0, 0, 1, 5, 10, 15, 16, 30, 60];
const bad = {}, cnt = { total: 0, gated: 0, applied: 0 }, no = (k, o) => { (bad[k] = bad[k] || []).push(o); };
for (let n = 0; n < N; n++) {
  const bwC = R.pk([null, null, null, [720, 780], [720, 780], [840, 900]]);
  let P; const t = R();
  if (t < .12) P = [[480, 720], [780, 1020]]; else if (t < .2) P = [[600, 840], [840, 1080]]; else if (t < .26) P = [[540, 720], [780, 795]]; else if (t < .3) P = [[1320, 1560]]; else if (t < .33) P = [[300, 540]]; else if (t < .4) P = [[600, 720], [780, 1020]];
  else { P = []; let c = R.i(24, 60) * 15; const k = R.i(1, 3); for (let i = 0; i < k && c < 1380; i++) { const d = R.i(1, 24) * 15; P.push([c, Math.min(c + d, 1440)]); c += d + R.pk([0, 0, 15, 30, 60, 60, 120]); } }
  // 打卡：依時間遞增的卡（完整段或單張）
  const cards = []; let c = Math.max(300, P[0][0] + R.pk(OFFS) + R.pk([0, 0, 0, 60, 120, 240])); const k = R.i(0, 4);
  const anchors = P.flatMap((p) => [p[0], p[1]]).concat(bwC || []);
  for (let i = 0; i < k && c < 1500; i++) { const ty = R(); const snap = () => { const a = anchors.filter((x) => x > c); return a.length && R() < .6 ? R.pk(a) + R.pk(OFFS) : c + R.i(1, 40) * 5; };
    if (ty < .7) { let o = snap(); if (o <= c) o = c + R.i(1, 30) * 5; cards.push([c, o]); c = o + R.pk([0, 5, 10, 15, 16, 20, 30, 60, 90]); } else if (ty < .85) { cards.push([c, null]); c += R.pk([5, 30, 60, 120]); } else { cards.push([null, c]); c += R.pk([5, 30, 60, 120]); } }
  // 整段單：貼著卡或時段邊界
  const slips = []; const ks = R.pk([0, 1, 1, 1, 2, 2, 3]);
  for (let i = 0; i < ks; i++) { const pts = cards.flatMap((x) => x.filter((y) => y != null)).concat(anchors); if (!pts.length) break; let a = R.pk(pts) + R.pk([0, 0, 0, 0, 5, 10, 15, 16, -15, -5, -60]); let b = R() < .5 ? R.pk(anchors) : a + R.i(1, 24) * 5; if (R() < .3) { const e = R.pk(pts) - R.pk([0, 0, 0, 5, 15, 16]); b = e; a = e - R.i(1, 24) * 5; } if (b <= a) [a, b] = [b - R.i(1, 12) * 5, a > b ? a : b + 30]; if (a < 0 || b > 1439 || a >= b) continue; slips.push([a, b]); }
  const hu = R() < .05, trip = R() < .05, gl = R() < .2, ll = R() < .35, manual = R() < .15;
  const mk = (sb) => ({ periods: P.map((p) => ({ start: hm(p[0]), end: hm(p[1]), startMs: ms(sb, p[0]), endMs: ms(sb, p[1]) })), segs: cards.map((x) => ({ in: x[0] == null ? '' : hm(x[0]), out: x[1] == null ? '' : hm(x[1]), inMs: x[0] == null ? null : ms(sb, x[0]), outMs: x[1] == null ? null : ms(sb, x[1]) })), bw: bwC ? { startMs: ms(sb, bwC[0]), endMs: ms(sb, bwC[1]) } : null });
  const rows = (sl) => sl.map((x, i) => ({ id: 'q' + i, emp_id: 'E01', date: D, kind: 'miss', miss_type: 'both', start: hm(x[0]), end: hm(x[1]), status: 'approved' }));
  const run = (v, sl, order) => { const sb = V[v], w = mk(sb); if (sl && sb.markMissAdj_) { let r = rows(sl); if (order) r = r.slice().reverse(); sb.markMissAdj_(w.segs, r, D, manual, []); } return sb.computeApprovalStatus(w.periods, w.segs, hu, trip, w.bw, gl, ll); };
  let b0, f0, f1, f1r, f1in;
  try { b0 = run('before', null); f0 = run('fix', null); f1 = run('fix', slips); f1r = run('fix', slips, true); f1in = run('fix', slips.filter((s) => P.some((p) => Math.min(s[1], p[1]) - Math.max(s[0], p[0]) > 0))); }
  catch (e) { no('例外', { P, cards, slips, bwC, e: String(e) }); continue; }
  const ctx = { P: P.map((p) => p.map(hm).join('-')).join(','), cards: cards.map((x) => x.map((y) => (y == null ? '' : hm(y))).join('~')).join(' '), slips: slips.map((x) => x.map(hm).join('-')).join(' '), bw: bwC && bwC.map(hm).join('-'), hu, trip, gl, ll, manual, b0, f1 };
  cnt.total++; if (bwC) cnt.gated++; if (f1 !== b0) cnt.applied++;
  if (f0 !== b0) no('沒標記時≠主線', ctx);
  if (bwC) { if (f1 !== b0) no('有休息帶≠主線', ctx); continue; }
  const mb = W.mins(b0), mf = W.mins(f1);
  if (mf.late > mb.late || mf.early > mb.early) no('分鐘變多', ctx);
  if (f1 !== b0 && !(mb.late + mb.early - mf.late - mf.early > 0)) no('狀態變了但分鐘沒少', ctx);
  if (mf.miss < mb.miss) no('無打卡張數變少', ctx);
  if (W.other(f1) !== W.other(b0)) no('其他註記不同', ctx);
  if (f1r !== f1) no('單子順序影響結果', ctx);
  if (f1in !== f1) no('跟核定時段零重疊的單影響結果', ctx);
  if (!slips.length && f1 !== b0) no('沒單卻不同', ctx);
}
W.report('miss-adj-unit-random', cnt, bad, ['total', 'gated', 'applied']);
