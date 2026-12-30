/* 緊接忘打卡單：真的核定固定種子亂數。各版本自己 handleMgrApprove → 當晚重算 2 次 → 核定後的事（作廢、核定後才核准、補卡）→ 再重算 2 次，主線 003f3b0 vs 這版。
 * 不變式：能不能核定／訊息／時數相同；有不打卡休息帶或核定當下沒有有效整段單＝主線；分鐘不比主線多；資料沒變不重複寫列。
 * 共用工具 helpers/miss-adj-world.js（沙盒＝helpers/gs-sandbox）。用法：node tests/miss-adj-approve-random.test.js（SEED、N、MISS_ADJ_ROOT 可換） */
'use strict';
const W = require('./helpers/miss-adj-world');
W.quiet();
const N = +(process.env.N || 700), R = W.rng(+(process.env.SEED || 9)), hm = W.hm;
const H = W.versions();
const bad = {}, cnt = { worlds: 0, approved: 0, rejected: 0, validAtAppr: 0, fixAppliedAtAppr: 0, gated: 0, postVoid: 0, postAppr: 0, postCard: 0, fixRowRechecked: 0 }, no = (k, o) => { (bad[k] = bad[k] || []).push(o); };
const APPR = '2026-12-11T09:00:00+08:00';
for (let n = 0; n < N; n++) {
  const w = W.gen(R, { n: 1, bindOff: R() < .6 }); const d = w.days[0]; d.apprAt = APPR; const key = d.date + '|' + d.emp;
  d.reqs.forEach((q, i) => { q.id = 'q' + i; }); if (R() < .8) d.reqs = d.reqs.filter((q) => q.status !== 'pending');
  const post = R.pk(['none', 'void', 'void', 'late', 'card', 'void+card']); const acting = !!w.props.REQ_GAP_LATE_FROM && R() < .8;
  const res = {}, snap = JSON.stringify(w);
  for (const v of ['before', 'fix']) {
    const ww = JSON.parse(snap), dd = ww.days[0];
    // 核定當下：核定後才核准的單還不存在；核定後才作廢的單當時是已核准
    const lateQ = dd.reqs.filter((q) => q.decided_at > APPR); dd.reqs = dd.reqs.filter((q) => !(q.decided_at > APPR)); const voidQ = dd.reqs.filter((q) => q.status === 'voided' && q.voided_at > APPR); voidQ.forEach((q) => { q.status = 'approved'; q._v = q.voided_at; q.voided_at = ''; });
    const m = W.build(H[v], ww, null), sb = m.sb, log = {}; m.setNow(Date.parse(APPR));
    const validAppr = W.validBoth(ww, dd.emp, dd.date); const ps = dd.P.map((p) => ({ start: hm(p[0]), end: hm(p[1]) }));
    const body = Object.assign({ date: dd.date, emp_id: dd.emp, periods: ps, diff_reason: '測試原因' }, acting ? { mgr_key: 'AK', acting_name: '主管乙（DZY002）', sched_day: 'W', sched_spans: ps } : { mgr_key: 'MK' }); if (dd.lateMin) body.late_min = dd.lateMin;
    let r; try { r = sb.handleMgrApprove(body); } catch (e) { r = { ok: false, error: 'EXC ' + String(e).slice(0, 80) }; }
    log.appr = { ok: r.ok, error: r.error || '', message: r.message || '', hours: r.approved_hours, st: r.status_text, valid: validAppr }; const steps = []; log.steps = steps;
    if (r.ok) {
      m.setNow(W.NOW); const rec = (tag, valid) => { try { W.recheck(m, 'ok'); } catch (e) { no('例外', { v, e: String(e) }); } const la = W.latest(m)[key]; steps.push({ tag, st: la.row[5], n: la.n, row: la.row, pay: W.pay(m)[dd.emp], valid, force: v === 'before' ? W.force(m, dd.date, dd.emp) : null }); };
      rec('r1', validAppr); rec('r2', validAppr);
      if (post.includes('void')) { const q = dd.reqs.find((x) => x.kind === 'miss' && x.miss_type === 'both' && x.status === 'approved' && x.emp_id === dd.emp && x.date === dd.date); if (q) { q.status = 'voided'; W.setReq(m, q.id, { status: 'voided', voided_at: '2026-12-11T10:00:00+08:00' }); } }
      voidQ.forEach((q) => { if (q.status === 'approved') { R.pk([0]); q.status = 'voided'; W.setReq(m, q.id, { status: 'voided', voided_at: q._v }); } });
      if (post === 'late' || lateQ.length) lateQ.forEach((q) => { dd.reqs.push(q); m.reqSheet.appendRow(m.reqHeads.map((k) => (q[k] === undefined ? '' : q[k]))); });
      if (post.includes('card')) { const t = dd.P[dd.P.length - 1][1]; m.self.sh.events.appendRow([dd.date + 'T' + hm(t) + ':00+08:00', dd.emp, 'out', 24.78, 121.01, 5, true, 'D1', true, 'ok', 10]); }
      const v2 = W.validBoth(ww, dd.emp, dd.date); rec('r3', v2); rec('r4', v2);
    }
    res[v] = log;
  }
  cnt.worlds++; const b = res.before, f = res.fix, gated = !!w.bw; if (b.appr.ok) cnt.approved++; else cnt.rejected++; if (gated) cnt.gated++; if (b.appr.ok && b.appr.valid) cnt.validAtAppr++; if (b.appr.ok && f.appr.st !== b.appr.st) cnt.fixAppliedAtAppr++;
  if (b.appr.ok) { if (post.includes('void')) cnt.postVoid++; if (post.includes('card')) cnt.postCard++; if (post === 'late') cnt.postAppr++; if (f.steps[0].n > 1) cnt.fixRowRechecked++; }
  const ctx = () => ({ bw: w.bw, periods: d.periods, cards: d.cards.map((c) => hm(c[0]) + c[1]).join(' '), reqs: d.reqs.map((q) => [q.kind, q.miss_type || '', q.start, q.end, q.status, q.emp_id === d.emp && q.date === d.date ? '' : '別人或別天', (q.decided_at || '').slice(5, 16), (q.voided_at || '').slice(5, 16)].join(':')).join(' ｜ '), lateMin: d.lateMin, acting, post, props: w.props,
    before: [b.appr.ok ? b.appr.st : b.appr.error].concat(b.steps.map((x) => x.st + ' #' + x.n + (x.force !== x.st ? ' 〔強制重算=' + x.force + '〕' : ''))), got: [f.appr.ok ? f.appr.st : f.appr.error].concat(f.steps.map((x) => x.st + ' #' + x.n)) });
  if (f.appr.ok !== b.appr.ok || f.appr.error !== b.appr.error || f.appr.message !== b.appr.message || f.appr.hours !== b.appr.hours) { no('能不能核定／訊息／時數不同', ctx()); continue; }
  if (!b.appr.ok) continue;
  if ((gated || !b.appr.valid) && f.appr.st !== b.appr.st) { no(gated ? '有休息帶的核定狀態≠主線' : '核定當下沒有有效整段單卻≠主線', ctx()); continue; }
  const ma = W.mins(b.appr.st), mz = W.mins(f.appr.st); if (mz.late > ma.late || mz.early > ma.early) { no('核定：分鐘比主線多', ctx()); continue; }
  let stop = false;
  f.steps.forEach((x, k) => {
    if (stop) return; const y = b.steps[k]; const fail = (why) => { no(why, ctx()); stop = true; };
    if (gated && (JSON.stringify(x.row) !== JSON.stringify(y.row) || x.n !== y.n || x.pay !== y.pay)) return fail('有休息帶的重算≠主線');
    if (k === 0 && y.force === b.appr.st && x.st !== f.appr.st) return fail('核定與當晚重算不一致');
    if ((k === 1 || k === 3) && x.n > f.steps[k - 1].n && !(y.n > b.steps[k - 1].n)) return fail('不冪等：資料沒變又寫');
    if (k >= 2 && !x.valid && !gated && x.st !== y.st && x.st !== y.force) return fail('已無有效整段單，結果≠主線的列也≠主線算法對現況的結果');
    if (k >= 2 && x.valid && !gated) { const a = W.mins(y.force), z = W.mins(x.st); if (x.n > f.steps[1].n && (z.late > a.late || z.early > a.early)) return fail('有單：重算後分鐘比主線算法多'); }
    if (!b.appr.valid && !x.valid && k < 2 && (x.st !== y.st || x.n !== y.n)) return fail('沒有有效整段單的重算≠主線');
    return undefined;
  });
}
W.report('miss-adj-approve-random', cnt, bad, ['approved', 'rejected', 'validAtAppr', 'fixAppliedAtAppr', 'gated', 'postVoid', 'postAppr', 'postCard', 'fixRowRechecked']);
