/* 緊接忘打卡單：補算（missAdjRedo_）的「屬性服務」故障注入固定種子亂數。沒有休息帶的店。
 * 在 miss-adj-fault-random 那些故障（準備資料丟例外／單筆丟例外／寫完才丟／清單被別的執行改寫／補算自己也讀不到）之外，
 * 再讓取得屬性服務（svc）、讀清單（get）、寫清單（set）丟例外。
 *   預設「單壞」：一晚最多壞一次屬性操作（第幾次隨機）→ 之後三晚乾淨，最後狀態字與薪資要等於「每晚都讀得到、沒有故障」。
 *   MULTI=1「連壞」：每次屬性操作各 40% 機率壞 → 不要求全部恢復（新記的可能記不到＝已知限制），下面的不變式照樣要成立。
 * 兩種都檢查：(1) 原本就在清單裡的人日，沒補好之前不可以從清單消失；(2) 同一人日不可連續兩列相同狀態字；(3) 乾淨的第 2、3 晚不再寫、不丟例外。
 * 共用工具 helpers/miss-adj-world.js（沙盒＝helpers/gs-sandbox）。用法：node tests/miss-adj-prop-fault-random.test.js（SEED、N、MULTI、MISS_ADJ_ROOT 可換） */
'use strict';
const W = require('./helpers/miss-adj-world');
W.quiet();
const MULTI = process.env.MULTI === '1';
const N = +(process.env.N || 500), R = W.rng(+(process.env.SEED || 7)), H = W.versions();
const pre = H.before.make({ now: H.before.T(W.NOW), self: { roster: [], events: [] } }).sb;
const bad = {}, cnt = { worlds: 0, empdays: 0, faults: 0, propFaults: 0, threw: 0, healed: 0, unhealed: 0, redoWrites: 0 }, no = (k, o) => { (bad[k] = bad[k] || []).push(o); };
function arm(m) {
  const sb = m.sb; if (sb.__armed) return; sb.__armed = 1; sb.__in = 0; sb.__f = ''; sb.__p = m.props; sb.__rnd = () => R(); sb.__pf = null;
  sb.__redo = m.run('missAdjRedo_'); sb.__rc = m.run('recomputeApprovalStatusOf'); sb.__ap = m.run('appendApprovedRow_'); sb.__ds = m.run('dupIgnoreSet_');
  m.run('missAdjRedo_=function(){__in=1;try{return __redo()}finally{__in=0}}');
  m.run('dupIgnoreSet_=function(x){ if(__in&&__f==="setup") throw new Error("準備資料出錯"); return __ds(x); }');
  m.run('recomputeApprovalStatusOf=function(){ if(__in&&__f==="key"&&__rnd()<.5) throw new Error("單筆出錯"); if(__in&&__f==="mix"){ var l=[]; try{l=JSON.parse(__p.MISS_ADJ_REDO||"[]")}catch(e){} if(l.indexOf("2026-12-01|ZZ")<0){ l.push("2026-12-01|ZZ"); __p.MISS_ADJ_REDO=JSON.stringify(l);} } return __rc.apply(null,arguments); }');
  m.run('appendApprovedRow_=function(){ var r=__ap.apply(null,arguments); if(__in&&__f==="after"&&__rnd()<.6) throw new Error("寫完才出錯"); return r; }');
  // 屬性服務故障：只在補算裡、只針對清單那個屬性
  const g = sb.PropertiesService.getScriptProperties;
  const bang = (kind) => { const f = sb.__pf; if (!sb.__in || !f) return; if (f.multi ? R() < .4 : (f.kind === kind && ++f.seen === f.at)) { cnt.propFaults++; throw new Error('屬性服務暫時出錯'); } };
  sb.PropertiesService.getScriptProperties = () => { bang('svc'); const p = g(); return Object.assign({}, p, {
    getProperty: (k) => { if (k === 'MISS_ADJ_REDO') bang('get'); return p.getProperty(k); },
    setProperty: (k, v) => { if (k === 'MISS_ADJ_REDO') bang('set'); return p.setProperty(k, v); } }); };
}
const parse = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
/** 一晚：mode＝每天重算那段讀不讀得到；redoMode＝補算那段讀不讀得到；fault＝補算階段故障；pf＝屬性服務故障 */
function night(m, mode, redoMode, fault, pf) {
  const sb = m.sb; arm(m); sb.__mode = mode; let c = { fixed: 0 }, threw = false;
  try { c = sb.recheckPendingApprovalStatuses(); } finally {
    sb.__mode = redoMode; sb.__f = fault || ''; sb.__pf = pf || null;
    try { c.redo = sb.missAdjRedo_(); } catch (e) { threw = true; }
    sb.__mode = 'ok'; sb.__f = ''; sb.__pf = null; m.run('MISS_ADJ_REDO_BUF_.length=0');
  }
  c.threw = threw; return c;
}
for (let n = 0; n < N; n++) {
  const w = W.gen(R, { bw: null }), seedSt = {};
  w.days.forEach((d) => {
    const { segs, periods } = W.preSegs(pre, d, d.cards.map((c) => W.punchEv(d, c)));
    let st; try { st = pre.computeApprovalStatus(periods, segs, false, false, null, false, false); } catch (e) { st = '該段無打卡'; }
    if (R() < .5) st = R.pk(['該段無打卡', '第一段下班無打卡', '下班忘刷卡', st + '、第一段下班無打卡']);
    seedSt[d.emp] = st;
  });
  const snap = JSON.stringify(w), plan = [], k = R.pk([1, 2, 3]);
  for (let i = 0; i < k; i++) plan.push([R.pk(['missFail', 'allFail', 'ok']), R.pk(['ok', 'ok', 'missFail']), R.pk(['', '', 'setup', 'key', 'after', 'mix']),
    R() < .75 ? (MULTI ? { multi: 1 } : { kind: R.pk(['get', 'get', 'set', 'svc']), at: R.pk([1, 2, 2, 3]), seen: 0 }) : null]);
  const A = W.build(H.fix, JSON.parse(snap), (d) => seedSt[d.emp]); for (let i = 0; i < 4; i++) night(A, 'ok', 'ok', '', null);
  const C = W.build(H.fix, JSON.parse(snap), (d) => seedSt[d.emp]); const cs = [];
  if (R() < .8) C.props.MISS_ADJ_REDO = JSON.stringify(['2026-12-01|YY']);      // 清單原本就有舊項（別天、沒有核定列）
  const la = W.latest(A), pa = W.pay(A), real = {}; w.days.forEach((d) => { real[d.date + '|' + d.emp] = 1; });
  const stepCheck = (p, before) => {      // 原本在清單裡、還沒補好的人日不可以消失
    const now = parse(C.props.MISS_ADJ_REDO), lc = W.latest(C);
    before.forEach((key) => {
      if (now.indexOf(key) !== -1) return;
      if (!real[key]) { if (p[1] !== 'ok' || p[2] === 'setup') no('清單裡的舊項在讀不到／出錯的那晚消失', { p, key, before, now }); return; }
      if (lc[key].row[5] !== la[key].row[5]) no('還沒補好的人日從清單消失', { p, key, before, now, C: lc[key].row[5], A: la[key].row[5] });
    });
  };
  plan.forEach((p) => { const before = parse(C.props.MISS_ADJ_REDO); const c = night(C, p[0], p[1], p[2], p[3]); cs.push(c); if (p[2]) cnt.faults++; if (c.threw) cnt.threw++; stepCheck(p, before); });
  for (let i = 0; i < 3; i++) cs.push(night(C, 'ok', 'ok', '', null));
  cnt.worlds++; cnt.redoWrites += cs.reduce((s, c) => s + (c.redo || 0), 0);
  if (cs.slice(-2).some((c) => c.fixed || c.redo || c.threw)) no('乾淨的第 2、3 晚還在寫或丟例外', { plan, cs });
  if (C.props.MISS_ADJ_REDO !== undefined && C.props.MISS_ADJ_REDO !== '[]') no('清單沒清空', { plan, list: C.props.MISS_ADJ_REDO });
  const lc = W.latest(C), pc = W.pay(C), seq = {};
  C.approved().forEach((r) => { const key = r[0] + '|' + r[1]; if (seq[key] === String(r[5])) no('同一人日連續兩列相同狀態字（多寫列）', { plan, key, st: r[5] }); seq[key] = String(r[5]); });
  w.days.forEach((d) => {
    const key = d.date + '|' + d.emp; cnt.empdays++;
    if (la[key].row[5] !== lc[key].row[5] || JSON.stringify(pa[d.emp]) !== JSON.stringify(pc[d.emp])) {
      cnt.unhealed++;
      if (!MULTI) no('故障之後沒有恢復', { plan, periods: d.periods, cards: d.cards.map((c) => W.hm(c[0]) + c[1]).join(' '), reqs: d.reqs.map((q) => [q.kind, q.miss_type || '', q.start, q.end, q.status].join(':')).join('｜'), st0: seedSt[d.emp], A: la[key].row[5], C: lc[key].row[5] });
    } else if (lc[key].n > la[key].n) cnt.healed++;
  });
}
W.report('miss-adj-prop-fault-random' + (MULTI ? '（連壞）' : ''), cnt, bad, ['worlds', 'faults', 'propFaults', 'threw', 'healed', 'redoWrites']);
