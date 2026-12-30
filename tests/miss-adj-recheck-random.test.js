/* 緊接忘打卡單：每天重算固定種子亂數。同一份初始核定列 → 重算 3 晚（中間可作廢／核准單、補卡、讀表失敗），主線 003f3b0 vs 這版。
 * 不變式：有不打卡休息帶＝主線逐欄相同；從來沒有有效整段單的人＝主線逐欄相同；第一晚全讀不到＝主線；分鐘不比主線多；資料沒變不重複寫列。
 * 共用工具 helpers/miss-adj-world.js（沙盒＝helpers/gs-sandbox）。用法：node tests/miss-adj-recheck-random.test.js（SEED、N、MISS_ADJ_ROOT 可換） */
'use strict';
const W = require('./helpers/miss-adj-world');
W.quiet();
const N = +(process.env.N || 700), R = W.rng(+(process.env.SEED || 5)), hm = W.hm;
const H = W.versions();
const pre = H.before.make({ now: H.before.T(W.NOW), self: { roster: [], events: [] } }).sb;
const bad = {}, cnt = { worlds: 0, empdays: 0, never: 0, valid: 0, fixApplied: 0, gatedDays: 0, voidMut: 0, cardMut: 0, apprMut: 0, failRuns: 0 }, no = (k, o) => { (bad[k] = bad[k] || []).push(o); };
const JUNK = ['該段無打卡', '第一段下班無打卡', '下班忘刷卡', '上班忘刷卡', '上班中', '遲到240分、下班忘刷卡', '第二段下班忘刷卡', '遲到20分、上班中、遲到15分(認定)', '早退60分、第一段下班無打卡', '主管認定不計遲到、下班忘刷卡'];
for (let n = 0; n < N; n++) {
  const w = W.gen(R), bwMs = (d) => (w.bw ? { startMs: pre.hmToMs(d.date, w.bw[0]), endMs: pre.hmToMs(d.date, w.bw[1]) } : null);
  // 初始狀態字：主線在核定時資料上會寫的（主線算法／上午整段沒到算法）或常見字樣
  const seedSt = {};
  w.days.forEach((d) => {
    const t0 = Date.parse(d.apprAt), { segs, periods } = W.preSegs(pre, d, d.cards.map((c) => W.punchEv(d, c)).filter((e) => Date.parse(e.ts) <= t0));
    const t = R(); let st; try { st = t < .45 ? pre.computeApprovalStatus(periods, segs, false, false, bwMs(d), false, false) : t < .75 ? pre.computeApprovalStatus(periods, segs, false, false, bwMs(d), false, true) : R.pk(JUNK); } catch (e) { st = R.pk(JUNK); }
    if (d.lateMin) st = pre.applyManualLate(st, d.lateMin);
    seedSt[d.emp] = st;
  });
  const modes = [R.pk(['ok', 'ok', 'ok', 'missFail', 'allFail', 'noSheet'])]; const m2 = R.pk(['ok', 'ok', 'ok', 'ok', 'missFail', 'allFail']); modes.push(m2, m2);
  const d0 = R.pk(w.days), mut = R.pk(['none', 'none', 'void', 'void', 'approve', 'card', 'cardEarly']);
  const res = {}, snap = JSON.stringify(w);
  for (const v of ['before', 'fix']) {
    const ww = JSON.parse(snap), m = W.build(H[v], ww, (d) => seedSt[d.emp]), log = [];
    const ever = {}; const mark = () => ww.days.forEach((d) => { if (W.validBoth(ww, d.emp, d.date)) ever[d.emp] = true; });
    for (let k = 0; k < 3; k++) {
      if (k === 1) {
        const dd = ww.days.find((x) => x.emp === d0.emp), bb = dd.reqs.filter((q) => q.kind === 'miss' && q.miss_type === 'both' && q.emp_id === dd.emp && q.date === dd.date);
        if (mut === 'void') { const q = bb.find((x) => x.status === 'approved'); if (q) { q.status = 'voided'; q.voided_at = '2026-12-12T05:00:00+08:00'; W.setReq(m, q.id, { status: 'voided', voided_at: q.voided_at }); } }
        if (mut === 'approve') { const q = bb.find((x) => x.status === 'pending'); if (q) { q.status = 'approved'; q.decided_at = '2026-12-12T05:00:00+08:00'; W.setReq(m, q.id, { status: 'approved', decided_at: q.decided_at }); } }
        if (mut === 'card' || mut === 'cardEarly') { const t = mut === 'card' ? dd.P[dd.P.length - 1][1] : dd.P[0][0] - 5; m.self.sh.events.appendRow([dd.date + 'T' + hm(t) + ':00+08:00', dd.emp, mut === 'card' ? 'out' : 'in', 24.78, 121.01, 5, true, 'D1', true, 'ok', 10]); }
      }
      mark(); const valid = {}; ww.days.forEach((d) => { valid[d.emp] = W.validBoth(ww, d.emp, d.date); });
      let c; try { c = W.recheck(m, modes[k]); } catch (e) { c = { err: String(e) }; no('例外', { v, e: c.err }); }
      log.push({ c, latest: W.latest(m), pay: W.pay(m), ever: Object.assign({}, ever), valid });
    }
    res[v] = log;
  }
  cnt.worlds++; cnt.empdays += w.days.length; if (mut === 'void') cnt.voidMut++; if (mut === 'approve') cnt.apprMut++; if (mut.startsWith('card')) cnt.cardMut++; cnt.failRuns += modes.filter((x) => x !== 'ok').length;
  w.days.forEach((d) => {
    const key = d.date + '|' + d.emp, gated = !!w.bw; if (gated) cnt.gatedDays++;
    const ctx = () => ({ bw: w.bw, periods: d.periods, cards: d.cards.map((c) => hm(c[0]) + c[1]).join(' '), reqs: d.reqs.map((q) => [q.kind, q.miss_type || '', q.start, q.end, q.status, q.emp_id === d.emp && q.date === d.date ? '' : '別人或別天', (q.decided_at || '').slice(5, 16), (q.voided_at || '').slice(5, 16)].join(':')).join(' ｜ '), apprAt: d.apprAt, st0: seedSt[d.emp], modes, mut: d0.emp === d.emp ? mut : '（別人）' + mut, props: w.props,
      before: res.before.map((x) => (x.latest[key] || { row: [] }).row[5] + ' #' + (x.latest[key] || {}).n), got: res.fix.map((x) => (x.latest[key] || { row: [] }).row[5] + ' #' + (x.latest[key] || {}).n) });
    for (let k = 0; k < 3; k++) {
      const b = res.before[k], f = res.fix[k], lb = b.latest[key], lf = f.latest[key]; if (!lb || !lf) { if (!!lb !== !!lf) no('核定列有無不同', ctx()); continue; }
      const same = JSON.stringify(lb) === JSON.stringify(lf) && b.pay[d.emp] === f.pay[d.emp];
      if (gated && !same) { no('有休息帶≠主線', ctx()); break; }
      if (!f.ever[d.emp] && !same) { no('從來沒有有效整段單卻≠主線', ctx()); break; }
      if (f.valid[d.emp] && (modes[k] === 'allFail' || modes[k] === 'noSheet') && k === 0 && !same) { no('第一晚全讀不到卻≠主線', ctx()); break; }
      if (k === 0 && f.valid[d.emp]) { const a = W.mins(lb.row[5]), z = W.mins(lf.row[5]); if (z.late > a.late || z.early > a.early) { no('有單的人分鐘比主線多（第一晚）', ctx()); break; } }
      if (k === 2 && lf.n > res.fix[1].latest[key].n && !(lb.n > res.before[1].latest[key].n)) { no('不冪等：資料沒變第三晚又寫', ctx()); break; }
      if (k === 1 && mut === 'none' && modes[0] === modes[1] && lf.n > res.fix[0].latest[key].n && !(lb.n > res.before[0].latest[key].n)) { no('不冪等：資料沒變第二晚又寫', ctx()); break; }
    }
    if (res.fix[0].ever[d.emp]) cnt.valid++; else cnt.never++;
    if (res.fix.some((x, k) => x.latest[key] && res.before[k].latest[key] && x.latest[key].row[5] !== res.before[k].latest[key].row[5])) cnt.fixApplied++;
  });
}
W.report('miss-adj-recheck-random', cnt, bad, ['never', 'valid', 'fixApplied', 'gatedDays', 'voidMut', 'cardMut', 'apprMut', 'failRuns']);
