/* 休息回來時按錯成下班、休息單收不下時的白話提示（2027-01-02，外部審查第 2 輪 m5）：**叫人做的事，照做真的走得通；講「由店長處理」的，真的沒有別的走法。**
 * 隨機產生一天的卡（含新手機待核准）＋已送的單，送休息單拿到提示後，照提示真的做一遍（真函式：送單 → 核准手機 → 核准單 → 店長核定），比對結果：
 *   改補「上班卡」X            → 現在就收得下；核准後店長扣掉休息核得過，狀態沒有多寫遲到、早退
 *   （…的手機也要請店長先核准）→ 手機沒核准時真的核不過（或只能先寫「打卡未入帳」）；沒寫這句的，手機沒核准也核得過
 *   上班卡已經有申請了／請店長核定時把休息時間扣掉 → 什麼都不用再送，核准後就核得過
 *   先請店長核准手機，再送一次  → 核准後休息單收得下、核得過
 *   核准後不用再送              → 核准後什麼都不送就核得過（回來時間照那張卡）
 *   這段休息已經有申請了        → 核准後什麼都不送就核得過
 *   請填一樣的 X                → 照填就收得下、核得過
 *   告訴店長                    → 上面每一種都真的走不通
 * 店長核定的時段在這裡另外寫（coreOf，看卡片排順序，不叫程式裡的 reqWrongKeyCoreOk_）。組數 WK_SAY_N（預設 20000）、種子 WK_SAY_SEED。全部假資料。 */
'use strict';
const { make, T, check, show, done } = require('./helpers/gs-sandbox');
const N = Number(process.env.WK_SAY_N || 20000);
let seed = Number(process.env.WK_SAY_SEED || 20270102);
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)], ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const D = '2027-01-01', D1 = '2027-01-02', PD = 'pending_device_approval';
const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const hm = (m) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'), mn = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);

const send = (m, b) => { m.advance(61000); return m.sb.handleReqSubmit_(Object.assign({ id_token: 'TOK_U1', kind: 'miss', date: D, reason: '測試' }, b)); };
const brk = (m, w, back) => send(m, { miss_type: 'break', end: hm(w.B), start: back || hm(w.C) });
/** 一個沙盒重複用：卡片、單子都重來（每次開新的太慢） */
const M0 = make({ now: T('2027-01-03T12:00:00'), self: { roster: [ME], events: [[D + 'T10:00:00', 'E01', 'in', 'ok']] } });
M0.sb.console = { log() {}, warn() {}, error() {}, info() {} };
const evHead = M0.self.sh.events.values[0].slice(), evRow = M0.self.sh.events.values[1].slice();
function world(w, phone) {
  const S = M0.self.sh;
  S.events.values.length = 0;
  S.events.values.push(evHead.slice(), ...w.ev.map(([t, type, st]) => { const r = evRow.slice(); r[0] = (t >= 1440 ? D1 : D) + 'T' + hm(t) + ':00+08:00'; r[2] = type; r[9] = st === PD && phone ? phone : st || 'ok'; return r; }));
  S.approved.values.length = 1;
  Object.keys(S).forEach((k) => { if (!['roster', 'events', 'managers', 'approved', 'notices', 'leave'].includes(k)) delete S[k]; });
  Object.keys(M0.cache).forEach((k) => delete M0.cache[k]);
  const c = require('vm'); c.runInContext('CONFIG.NO_PUNCH_BREAK_START = ' + JSON.stringify(w.band ? w.band[0] : '') + '; CONFIG.NO_PUNCH_BREAK_END = ' + JSON.stringify(w.band ? w.band[1] : '') + ';', M0.sb);
  M0.setNow('2027-01-03T12:00:00');
  w.pre.forEach((b) => send(M0, b));
  return M0;
}
const flip = (m) => { m.self.sh.events.values.slice(1).forEach((r) => { if (r[9] === PD) r[9] = 'ok'; }); m.advance(700000); };
/** 店長會核定的時段：第一張上班卡到收工，把休息 B–back 扣掉。照卡片順序看（沒被擋的卡，含等核准手機的＋這天單子補的上班卡）：上班卡離前一張下班 15 分內＝接著做，超過＝另一段；後面又一張下班＝做到那時 */
function coreOf(w, back) {
  const S = M0.self.sh.requests, v = S ? S.values : [[]], h = v[0], col = (r, k) => String(r[h.indexOf(k)] || '');
  const live = v.slice(1).filter((r) => col(r, 'kind') === 'miss');
  let list = w.ev.filter((e) => !e[2] || e[2] === 'ok' || e[2] === PD).map((e) => [e[0], e[1]]);
  live.forEach((r) => { if (col(r, 'miss_type') === 'in') list.push([mn(col(r, 'start')), 'in']); });
  list.sort((a, b) => a[0] - b[0] || (a[1] === 'out' ? -1 : 1));
  const nx = list.findIndex((x) => x[1] === 'in' && x[0] >= 1440); if (nx >= 0) list = list.slice(0, nx);      // 隔天才上班的那段算隔天的
  const work = []; let open = null;
  list.forEach(([t, k]) => {
    if (k === 'in') { open = t; return; }
    const l = work[work.length - 1];
    if (open === null) { if (l) l[1] = t; } else if (l && open - l[1] <= 15) l[1] = t; else work.push([open, t]);
    open = null;
  });
  const C = mn(back) + (mn(back) < w.B % 1440 ? 1440 : 0), per = [].concat(...work.map(([a, b]) => [[a, Math.min(b, w.B)], [Math.max(a, C), b]])).filter((p) => p[1] > p[0]);
  return per.some((p) => p[1] === w.B) && per.some((p) => p[0] === C) ? per : null;
}
/** 單子都核准 → 店長核定（只檢查不寫）→ 'ok'／原因。超過 8 小時的部分補一張已核准加班單（那是另一條規則） */
function approve(w, back) {
  const per = coreOf(w, back); if (!per) return '切不出時段';
  const S = M0.self.sh;
  if (S.requests) { const h = S.requests.values[0]; S.requests.values.slice(1).forEach((r) => { r[h.indexOf('status')] = 'approved'; }); }
  M0.advance(700000);
  const go = () => { M0.advance(1000); return M0.sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '店長甲', date: D, emp_id: 'E01', periods: per.map((p) => ({ start: hm(p[0]), end: hm(p[1]) })), sched_spans: [], sched_day: 'W', diff_reason: '測試', dry_run: true }); };
  const r = go(), rules = (r.probs || []).map((p) => p.rule).filter((x) => !/^ot_/.test(x));
  if (!r.ok && !(r.error === 'need_request' && !rules.length)) return r.error + ' ' + rules.join();
  if (!r.ok) return 'ot';
  return /遲到|早退/.test(r.status_text) ? r.status_text : /未入帳/.test(r.status_text) ? '未入帳' : 'ok';      // 未入帳＝有卡還在等核准手機，遲到早退的分鐘先看不到
}
function gen() {
  const A = ri(600, 780) + (rnd() < 0.2 ? 440 : 0), B = A + ri(60, 150), len = rnd() < 0.25 ? ri(5, 40) : ri(30, 200), C = B + len, Z = C + ri(40, 180), W = C + pick([0, -1, 1, ri(-15, 15), ri(-15, 15), ri(-60, 20)]);
  let ev = [[A, 'in'], [Math.max(B + 1, W), 'out'], [Z, 'out']];
  const more = pick([0, 0, 1, 1, 2]);
  for (let i = 0; i < more; i++) ev.push(pick([() => [C + ri(-5, 16), 'in'], () => [W + ri(1, 20), 'out'], () => [Z + ri(1, 90), 'in'], () => [Z + ri(1, 90), 'out'], () => [ri(A - 60, Z + 120), pick(['in', 'out'])]])());
  ev = ev.filter((e, i) => e[0] < 1790 && ev.findIndex((x) => x[0] === e[0]) === i).sort((a, b) => a[0] - b[0]);
  if (rnd() < 0.5) ev.forEach((e) => { if (rnd() < 0.35) e[2] = PD; });
  const pre = [];
  if (rnd() < 0.35) pre.push({ miss_type: 'in', start: hm(pick([C, C, C + ri(-15, 15)])) });
  if (rnd() < 0.08) pre.push({ miss_type: 'break', end: hm(B), start: hm(C) });
  return { A, B, C, Z, ev, pre, band: pick([null, null, null, ['12:00', '13:00'], ['14:00', '15:00'], ['22:00', '01:00'], ['15:00', '15:00']]) };
}
const KINDS = [
  ['填一樣的', /回來上班時間請填一樣的 (\d\d:\d\d)/],
  ['改補上班卡', /請改補「上班卡」(\d\d:\d\d)，再請店長核定時把休息時間扣掉/],
  ['已有上班卡單', /上班卡已經有申請了，請店長核定時把休息時間扣掉/],
  ['核准後再送', /請先請店長核准手機，再送一次$/],
  ['核准後不用送', /^(\d\d:\d\d) 那張上班卡的手機還沒核准，請先請店長核准手機；核准後不用再送，請店長核定時把休息時間扣掉$/],
  ['已送過同一張', /這段休息已經有申請了，不用再送$/],
  ['直接核定', /中間休息送不出去。請店長核定時把休息時間扣掉/],
  ['由店長處理', /請把休息時間告訴店長，由店長處理$|請告訴店長處理$/],
];
const st = { n: 0, kinds: {}, ot: 0, phone: [0, 0], bad: [], unknown: [] };
for (let i = 0; i < N; i++) {
  const w = gen(), r = brk(world(w), w), msg = String(r.message || '');
  if (r.ok || r.error !== 'bad_time' || !/中間休息送不出去|手機還沒核准|你已經送出上班卡/.test(msg)) continue;
  st.n++;
  const k = KINDS.find((x) => x[1].test(msg));
  if (!k) { st.unknown.push(msg); continue; }
  const name = k[0], g = k[1].exec(msg), C = hm(w.C), t = st.kinds[name] = (st.kinds[name] || 0) + 1;
  const fail = (why) => st.bad.push([name, why, w.ev.map((e) => hm(e[0]) + ' ' + e[1] + (e[2] ? '(待)' : '')).join('、'), hm(w.B) + '–' + C, w.pre, w.band, msg]);
  const good = (x) => { if (x === 'ot') st.ot++; return x === 'ok' || x === 'ot' || x === '未入帳'; };
  // 各種走法（每一種從頭做一次）：回 'ok' 或卡在哪
  const ways = {
    改補: (phone) => { const m = world(w), s = send(m, { miss_type: 'in', start: C }); if (!s.ok) return '上班卡單 ' + s.error; if (phone) flip(m); return approve(w, C); },
    不送: (phone, back) => { const m = world(w); if (phone) flip(m); return approve(w, back || C); },
    核准再送: (back) => { const m = world(w); flip(m); const s = brk(m, w, back); return s.ok ? approve(w, back || C) : '休息單 ' + s.error; },
    現在送: (phone, back) => { const m = world(w), s = brk(m, w, back); if (phone) flip(m); return s.ok ? approve(w, back || C) : '休息單 ' + s.error; },
  };
  const note = /手機也要請店長先核准）$/.test(msg), needPhone = (f) => { if (w.ev.some((e) => e[2] === PD)) { st.phone[note ? 0 : 1]++; const v = f(false), x = good(v); if (x === note && !(note && v === '未入帳')) fail('手機那句寫' + (note ? '了、其實不用核准也核得過' : '漏了')); } else if (note) fail('沒有待核准的卡卻寫手機'); };
  if (name === '填一樣的') { const x = ways.現在送(true, g[1]); if (!good(x)) fail(x); needPhone((p) => ways.現在送(p, g[1])); }
  else if (name === '改補上班卡') { const x = ways.改補(true); if (g[1] !== C || !good(x)) fail(x); needPhone(ways.改補); }
  else if (name === '已有上班卡單' || name === '直接核定') { const x = ways.不送(true); if (!good(x)) fail(x); needPhone(ways.不送); }
  else if (name === '核准後再送') { const x = ways.核准再送(); if (!good(x)) fail(x); }
  else if (name === '核准後不用送') { const x = ways.不送(true, g[1]); if (!good(x)) fail(x); }
  else if (name === '已送過同一張') { const x = ways.不送(true); if (!good(x)) fail(x); }
  else for (const [q, f] of [['改補', () => ways.改補(true)], ['不送', () => ways.不送(true)], ['核准再送', () => ways.核准再送()]]) { const x = f(); if (good(x)) fail('其實走得通：' + q); }
}
show('提示', '抽到幾次（全部 ' + N + ' 組、收不下而換成白話的 ' + st.n + ' 次；核定超過 8 小時只差加班單的 ' + st.ot + ' 次；有寫／沒寫手機那句 ' + st.phone.join('／') + '）', st.kinds);
check('S01', '每一種提示都認得（沒有漏掉沒驗的句子）', st.unknown.slice(0, 3), []);
check('S02', '照提示做走得通、講「由店長處理」的真的沒有別的走法（不合的 ' + st.bad.length + ' 次）', st.bad.slice(0, 4), []);
check('S03', '主要的幾種都抽得到', ['填一樣的', '改補上班卡', '已有上班卡單', '核准後再送', '核准後不用送', '由店長處理'].filter((k) => !(st.kinds[k] >= 3)), []);
done();
