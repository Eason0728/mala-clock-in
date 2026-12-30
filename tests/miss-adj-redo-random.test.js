/* 緊接忘打卡單：讀不到申請表後的補算（missAdjRedo_）固定種子亂數。沒有休息帶的店：
 * 同一份資料「第一晚（或前兩晚）讀不到、之後讀得到」的最後狀態字與薪資，要等於「每晚都讀得到」；第四晚不再寫；每晚都讀得到就不留清單。
 * 共用工具 helpers/miss-adj-world.js（沙盒＝helpers/gs-sandbox）。用法：node tests/miss-adj-redo-random.test.js（SEED、N、MISS_ADJ_ROOT 可換） */
'use strict';
const W = require('./helpers/miss-adj-world');
W.quiet();
const N = +(process.env.N || 500), R = W.rng(+(process.env.SEED || 3)), hm = W.hm;
const H = W.versions();
const pre = H.before.make({ now: H.before.T(W.NOW), self: { roster: [], events: [] } }).sb;
const bad = {}, cnt = { worlds: 0, empdays: 0, healed: 0, redoWrites: 0, listLeft: 0 }, no = (k, o) => { (bad[k] = bad[k] || []).push(o); };
for (let n = 0; n < N; n++) {
  const w = W.gen(R, { bw: null }); const seedSt = {};
  w.days.forEach((d) => {
    const { segs, periods } = W.preSegs(pre, d, d.cards.map((c) => W.punchEv(d, c)));
    let st; try { st = pre.computeApprovalStatus(periods, segs, false, false, null, false, false); } catch (e) { st = '該段無打卡'; }
    if (R() < .5) st = R.pk(['該段無打卡', '第一段下班無打卡', '下班忘刷卡', st + '、第一段下班無打卡']);
    seedSt[d.emp] = st;
  });
  const fail = R.pk(['missFail', 'allFail', 'noSheet']), k2 = R.pk([1, 2]); const snap = JSON.stringify(w), out = {};
  for (const plan of ['A', 'B']) {
    const ww = JSON.parse(snap), m = W.build(H.fix, ww, (d) => seedSt[d.emp]); const cs = [];
    for (let k = 0; k < 4; k++) cs.push(W.recheck(m, plan === 'B' && k < k2 ? fail : 'ok'));
    out[plan] = { la: W.latest(m), pay: W.pay(m), cs, list: m.props.MISS_ADJ_REDO };
  }
  cnt.worlds++; cnt.redoWrites += out.B.cs.reduce((s, c) => s + (c.redo || 0), 0); if (out.B.list && out.B.list !== '[]') cnt.listLeft++;
  if (out.A.list !== undefined && out.A.list !== '[]') no('每晚都讀得到卻留下補算清單', { list: out.A.list });
  if (out.B.cs[3].fixed || out.B.cs[3].redo) no('第四晚還在寫（不冪等）', { cs: out.B.cs });
  w.days.forEach((d) => {
    const key = d.date + '|' + d.emp; cnt.empdays++; const a = out.A.la[key], b = out.B.la[key];
    if (a.row[5] !== b.row[5] || out.A.pay[d.emp] !== out.B.pay[d.emp]) no('讀不到那晚之後沒有恢復', { periods: d.periods, cards: d.cards.map((c) => hm(c[0]) + c[1]).join(' '), reqs: d.reqs.map((q) => [q.kind, q.miss_type || '', q.start, q.end, q.status].join(':')).join(' ｜ '), st0: seedSt[d.emp], fail, k2, A: a.row[5] + ' #' + a.n, B: b.row[5] + ' #' + b.n, cs: out.B.cs });
    else if (b.n > a.n) cnt.healed++;
  });
}
if (cnt.listLeft) no('四晚之後清單沒清空', { n: cnt.listLeft });
W.report('miss-adj-redo-random', cnt, bad, ['worlds', 'healed', 'redoWrites']);
