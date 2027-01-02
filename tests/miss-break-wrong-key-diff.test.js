/* 「休息回來時上班按錯成下班」改動前後隨機對照（2027-01-02）。同一批亂數卡序＋申請單，各跑改動前（helpers/strip-wrong-key.js 還原）與這一版，
 * 每一步的回應全部逐字比：三天的申請頁狀態、每張單的送出結果、核准／退回／作廢後的狀態、核定結果（擋項、時數、狀態字、遲到早退）、隔天 05:00 重算、整張核定表。
 * 斷言：
 *   D1 不同的世界，全部是「這種日子」（下面 isCase：照規則白話另外寫一份，不叫程式裡的判斷）；
 *   D2 這種日子、不是這種日子都抽得夠多，而且真的抽到不同的（不然 D1 等於沒測）；
 *   D3 這種日子裡，照實填的休息單改動後一定收；
 *   D4 改動前核得過的，改動後也核得過、時數一樣；例外只有這三種（都在這種日子裡，分開計數）：
 *      甲 改動後才收得下的休息單還在審（照規則不能核定）；
 *      乙 休息單已核准，主管卻把休息那段算成上班 30 分以上（擋「核定比打卡多」；加班單也開在休息那段時多一條「沒有打卡紀錄」；跨夜的休息改動前沒算到）；
 *      丙 休息單已經補齊，後面那張「上班」回重複；之後休息單又取消／退回／作廢，那張上班要再送一次。
 *   D5 兩版都核得過的，遲到、早退分鐘都不可以比改動前多（多＝誤扣薪水）。
 * 組數 WK_N（預設 6000）、種子 WK_SEED（預設 20270102）。名字、工號一律假的。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const { make, T, check, show, done, ROOT, iso } = require('./helpers/gs-sandbox');
const strip = require('./helpers/strip-wrong-key');
const N = Number(process.env.WK_N || 6000);
let seed = Number(process.env.WK_SEED || 20270102);
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)], ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const D = '2027-01-05', DAYS = ['2027-01-04', D, '2027-01-06'], D0 = T(D + 'T00:00:00');
const hm = (m) => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const mn = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);

/* ── 一個沙盒重複用：每組清空打卡、申請、核定、請假、快取 ── */
const FNS = { requests: ['reqMissVirtual_', 'reqPunchObj_', 'reqDayInfo_', 'reqValidate_', 'reqSegsWithMiss_', 'reqOtPunchCards_', 'reqBindCheck_'], code: ['handleMgrApprove', 'recomputeApprovalStatusOf'] };
function engine(old) {
  const m = make({ now: T('2027-01-07T12:00:00'), self: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' }] }, peers: { PB: { roster: [{ emp_id: 'P01', name: '測試一', key: 'K1', active: 'TRUE' }] } } });
  if (old) {
    for (const [f, k] of [['Requests.gs', 'requests'], ['Code.gs', 'code']]) {
      // 兩版的差別全部在函式裡（下面逐字確認），所以只把這幾支換回改動前的，不整檔重載（const 不能重複宣告）
      const cur = fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8'), src = strip[k](cur);
      const body = (s, n) => { const i = s.indexOf('\nfunction ' + n + '('), j = s.indexOf('\n}\n', i); if (i < 0 || j < 0) throw new Error(n); return s.slice(i, j + 2); };
      const rest = (s) => FNS[k].reduce((a, n) => a.replace(body(a, n), () => ''), s);
      const a = rest(cur), b = rest(src), p = a.indexOf('/* ── 休息回來時「上班」按錯成「下班」'), q = a.indexOf('/* ── 同仁：身分 ── */');
      if ((k === 'requests' ? a.slice(0, p) + a.slice(q) : a) !== b) throw new Error(f + '：有別的地方也改了，這份對照要跟著補');
      FNS[k].forEach((n) => vm.runInContext(body(src, n), m.sb));
    }
    vm.runInContext('reqWrongKeyHits_ = reqWrongKeyApply_ = reqWrongKeySubmit_ = reqWrongKeySegHits_ = reqWrongKeyStatusSegs_ = reqWrongKeyMaybe_ = undefined;', m.sb);
  }
  const ev0 = m.self.sh.events.values[0].slice(), ap0 = m.self.sh.approved.values[0].slice(), pv0 = m.peers.PB.sh.events.values[0].slice();
  const row = (id, e) => [iso(e.t), id, e.type, 24.78, 121.01, 5, true, 'D1', true, e.st || 'ok', 10];
  const keep = ['roster', 'events', 'managers', 'approved', 'notices', 'leave'];
  return function run(w) {
    const S = m.self.sh;
    S.events.values.length = 0; S.events.values.push(ev0.slice(), ...w.ev.map((e) => row('E01', e)));
    m.peers.PB.sh.events.values.length = 0; m.peers.PB.sh.events.values.push(pv0.slice(), ...w.peer.map((e) => row('P01', e)));
    S.approved.values.length = 0; S.approved.values.push(ap0.slice()); S.leave.values.length = 1;
    Object.keys(S).forEach((k) => { if (keep.indexOf(k) < 0) delete S[k]; });
    Object.keys(m.cache).forEach((k) => delete m.cache[k]);
    vm.runInContext('REQ_PEER_MEMO_ = {}; CONFIG.NO_PUNCH_BREAK_START = ' + JSON.stringify(w.brk ? w.brk[0] : '') + '; CONFIG.NO_PUNCH_BREAK_END = ' + JSON.stringify(w.brk ? w.brk[1] : '') + ';', m.sb);
    m.setNow('2027-01-07T12:00:00');
    const out = [], ids = [], log = (k, r) => out.push(k + ' ' + JSON.stringify(r).replace(/"(id|created_at|entered_at|decided_at|voided_at)":"[^"]*"/g, '"$1":""'));
    const dayInfo = () => DAYS.forEach((d) => { m.advance(61000); log('info ' + d, m.sb.handleReqInfo_({ id_token: 'TOK_U1', date: d, day_only: true, apply_miss: true }).day); });
    dayInfo();
    w.steps.forEach((s) => {
      m.advance(61000);
      if (s.op === 'sub') {
        const r = m.sb.handleReqSubmit_(Object.assign({ id_token: 'TOK_U1', reason: '測試' }, s.b));
        ids.push(r.ok ? r.request.id : null);
        log('送 ' + JSON.stringify(s.b), r.ok ? { ok: 1 } : { error: r.error, message: r.message });
        return;
      }
      const v = S.requests ? S.requests.values : [[]], h = v[0], id = ids[s.k];
      v.slice(1).forEach((r) => {
        if (r[h.indexOf('id')] !== id) return;
        r[h.indexOf('status')] = s.op; r[h.indexOf('decided_at')] = '2027-01-07T11:00:00+08:00';
        if (s.op === 'voided') r[h.indexOf('voided_at')] = '2027-01-07T11:30:00+08:00';
      });
    });
    dayInfo();
    const aps = w.appr.map((a) => { m.advance(61000); const r = m.sb.handleMgrApprove(Object.assign({ mgr_key: 'AK', acting_name: '店長甲', date: D, emp_id: 'E01', sched_day: 'W' }, a)); log('核定 ' + JSON.stringify(a), r); return r; });
    m.setNow('2027-01-08T05:00:00');
    log('重算', m.sb.recheckPendingApprovalStatuses());
    log('核定表', S.approved.values.slice(1).map((r) => r.slice(0, 7)));
    return { out, aps, first: out[3] };
  };
}

/* ── 產生一組：卡序（十五種樣子）＋ 1–4 張單 ＋ 狀態變動 ＋ 三次核定 ── */
function gen() {
  const night = rnd() < 0.12, A = night ? ri(1020, 1140) : ri(480, 660), B = A + ri(120, 300), C = B + ri(30, 240), Z = C + ri(60, 300);      // 上班 A、休息 B–C、下班 Z
  const at = (m, type, st) => ({ t: D0 + m * 60000 + ri(0, 59) * 1000, type, st });
  const off = pick([0, 0, 0, -1, 1, ri(-20, 20), ri(-20, 20)]), W = C + off;
  const kind = pick(['wrong', 'wrong', 'wrong', 'wrong', 'full', 'long', 'two', 'realOff', 'noEnd', 'fixedLater', 'rejected', 'nextDay', 'noIn', 'twice', 'random', 'repress', 'backAgain']);
  let ev;
  if (kind === 'wrong' || kind === 'realOff') ev = [at(A, 'in'), at(W, 'out'), at(Z, 'out')];
  else if (kind === 'full') ev = [at(A, 'in'), at(B, 'out'), at(C, 'in'), at(Z, 'out')];
  else if (kind === 'long') ev = [at(A, 'in'), at(Z, 'out')];
  else if (kind === 'two') ev = [at(A, 'in'), at(B, 'out'), at(Z, 'out')];
  else if (kind === 'noEnd') ev = [at(A, 'in'), at(W, 'out')];
  else if (kind === 'fixedLater') ev = [at(A, 'in'), at(W, 'out'), at(W + 11, 'in'), at(Z + 20, 'out')];
  else if (kind === 'rejected') ev = [at(A, 'in'), at(W, 'out'), at(W + 3, 'in', 'rejected_too_soon'), at(Z, 'out', pick(['ok', 'rejected_out_of_range', 'pending_device_approval']))];
  else if (kind === 'nextDay') ev = [at(A, 'in'), at(W, 'out'), at(1440 + ri(300, 480), 'out')];
  else if (kind === 'noIn') ev = [at(W, 'out'), at(Z, 'out')];
  else if (kind === 'twice') ev = [at(A, 'in'), at(W, 'out'), at(Z, 'out'), at(Z + ri(60, 180), 'out')];
  else if (kind === 'repress') { const n1 = W + ri(1, 20), i1 = n1 + ri(1, 12); ev = [at(A, 'in'), at(W, 'out'), at(n1, 'out'), at(i1, 'in'), at(pick([i1 + 20, Z + 40]), 'out')]; }      // 又按一次下班，才按到上班
  else if (kind === 'backAgain') ev = [at(A, 'in'), at(W, 'out'), at(C + 90, 'out'), at(C + 120, 'in'), at(Z + 120, 'out')];      // 回來後又正常休息一次
  else ev = Array.from({ length: ri(1, 5) }, () => at(ri(400, 1560), pick(['in', 'out', 'out'])));
  if (rnd() < 0.15) ev.push({ t: D0 + ri(-900, -60) * 60000, type: pick(['in', 'out']) });      // 前一天的卡
  const peer = rnd() < 0.15 ? [at(B + 5, 'in'), at(C - 5, 'out')] : [];
  const truth = { kind: 'miss', date: D, miss_type: 'break', end: hm(B), start: hm(C) };
  const back = kind === 'realOff' ? C + ri(40, 100) : C, near = (x) => x + pick([0, 0, 0, ri(-20, 20)]);
  const one = () => {
    const k = pick(['break', 'break', 'break', 'in', 'in', 'out', 'both', 'ot']);
    if (k === 'ot') { const s = pick([B - 30, Z - 30, C]); return { kind: 'ot', date: D, start: hm(s), end: hm(s + 30) }; }
    const b = { kind: 'miss', date: rnd() < 0.05 ? pick(DAYS) : D, miss_type: k };
    if (k !== 'out') b.start = hm(k === 'both' ? near(A) : near(back));
    if (k !== 'in') b.end = hm(k === 'both' ? near(Z) : near(B));
    return b;
  };
  const steps = [], n = ri(1, 4);
  for (let i = 0; i < n; i++) {
    steps.push({ op: 'sub', b: i === 0 && rnd() < 0.5 ? truth : one() });
    if (rnd() < 0.3) steps.push({ op: pick(['approved', 'approved', 'rejected', 'cancelled', 'voided']), k: ri(0, i) });
  }
  if (rnd() < 0.85) for (let i = 0; i < n; i++) { if (!steps.some((s) => s.k === i)) steps.push({ op: 'approved', k: i }); }
  const r15 = (x) => Math.round(x / 15) * 15, seg = (a, b) => ({ start: hm(a), end: hm(b) });
  const core = () => pick([[seg(A, B), seg(C, Z)], [seg(r15(A), r15(B)), seg(r15(C), r15(Z))], [seg(A, Z)], [seg(A, W)], [seg(A, B)], [seg(A, B), seg(W, Z)]]).filter((p) => p.start !== p.end);
  const ap = (o) => Object.assign({ periods: core(), sched_spans: pick([[], [seg(r15(A), r15(B)), seg(r15(C), r15(Z))]]) }, o);
  return { kind, ev: ev.sort((x, y) => x.t - y.t), peer, steps, brk: pick([null, null, null, ['12:00', '13:00'], ['14:00', '15:00']]),
    appr: [ap(), ap({ diff_reason: '測試' }), ap(rnd() < 0.3 ? { late_min: 0 } : { diff_reason: '測試' })], truth, A, B, C, W, Z };
}

/* ── 這一組裡有沒有「這種日子」：照規則白話另外寫（分鐘、只看真的卡＋送過的單），不叫程式的判斷 ──
 * 有一張送過的休息單 b→a，真的卡（沒被擋的）裡有緊接著的兩張下班卡 W、N：W 跟 a 差 15 分內、b 早於 W、a 早於 N、a 到 N 16 小時內；
 * W 之前有上班卡（真的，或送過的單補的）早於 b、跟單子同一天、而且中間沒有別的真的卡；N 歸同一天（06:00 前算前一天）；N 之後那天沒有別的真的上班卡。 */
function isCase(w) {
  const mins = (t) => Math.floor((t - D0) / 60000), real = w.ev.filter((e) => !/^rejected_/.test(e.st || '')).map((e) => ({ t: mins(e.t), type: e.type }));
  const subs = w.steps.filter((s) => s.op === 'sub' && s.b.kind === 'miss').map((s) => Object.assign({ off: (Date.parse(s.b.date) - Date.parse(D)) / 60000 }, s.b));
  const asked = [].concat(...subs.map((s) => (s.miss_type === 'out' ? [] : [mn(s.start) + s.off].concat(s.miss_type === 'break' ? [mn(s.start) + s.off + 1440] : []))));
  return subs.some((s) => s.miss_type === 'break' && s.start !== s.end && [0, 1440].some((k) => {
    const b = mn(s.end) + s.off + k, a = b + ((mn(s.start) - mn(s.end) + 1440) % 1440);
    return real.some((x, i) => {
      const n = real[i + 1], p = real[i - 1];
      if (x.type !== 'out' || !n || n.type !== 'out') return false;
      if (Math.abs(x.t - a) > 15 || b >= x.t || a >= n.t || n.t - a > 960) return false;
      const nd = Math.floor((((n.t % 1440) + 1440) % 1440 <= 360 ? n.t - 1440 : n.t) / 1440);
      if (nd !== s.off / 1440) return false;
      if (real.slice(i + 2).some((c) => c.type === 'in' && c.t < s.off + 1440)) return false;
      const ins = (p && p.type === 'in' ? [p.t] : []).concat(asked.filter((t) => !p || t >= p.t));
      return ins.some((t) => t < b && x.t - t <= 960 && Math.floor(t / 1440) === s.off / 1440);
    });
  }));
}

const now = engine(false), was = engine(true);
const st = { n: 0, same: 0, diff: 0, caseN: 0, badN: 0, bad: [], hoursBad: [], truthN: 0, truthBad: [], byKind: {}, was2ok: 0, okBoth: 0, ex: [0, 0, 0], more: [] };
const minSum = (s, k) => String(s || '').split('、').reduce((a, n) => { const g = new RegExp('^' + k + '(\\d+)分').exec(n); return a + (g ? +g[1] : 0); }, 0);
const evTxt = (w) => w.ev.map((e) => iso(e.t).slice(5, 16) + e.type + (e.st ? '(' + e.st + ')' : ''));
for (let i = 0; i < N; i++) {
  const w = gen(), a = was(w), b = now(w), c = isCase(w), same = JSON.stringify(a.out) === JSON.stringify(b.out);
  const k = st.byKind[w.kind] = st.byKind[w.kind] || { 組: 0, 這種日子: 0, 不同: 0 };
  st.n++; k.組++;
  if (c) { st.caseN++; k.這種日子++; }
  if (same) st.same++;
  else {
    st.diff++; k.不同++;
    if (!c) { st.badN++; const j = a.out.findIndex((x, q) => x !== b.out[q]); if (st.bad.length < 3) st.bad.push({ i, kind: w.kind, ev: evTxt(w), steps: w.steps, was: a.out[j], now: b.out[j] }); }
  }
  // D3：標準樣子（上班、按錯、下班三張卡、不跨日），第一張就照實送休息，按錯那張差 15 分內
  const plain = w.kind === 'wrong' && w.ev.length === 3 && w.steps[0].b === w.truth && w.B < w.W && w.C < w.Z && w.W < w.Z && w.Z < 1440;
  if (plain && Math.abs(w.W - w.C) <= 15) { st.truthN++; if (!/\{"ok":1\}$/.test(b.out[3])) st.truthBad.push([evTxt(w), w.truth, b.out[3]]); }
  a.aps.forEach((x, q) => {
    const y = b.aps[q];
    if (x.ok && y.ok) st.okBoth++;
    if (!x.ok && y.ok) st.was2ok++;
    if (x.ok && !y.ok && c) {
      const subs = w.steps.filter((z) => z.op === 'sub'), ok = (r, e) => /\{"ok":1\}$/.test(r.out.filter((z) => z.startsWith('送 '))[e]);
      const last = (e) => w.steps.filter((z) => z.k === e).map((z) => z.op).pop() || 'pending', rules = (y.probs || []).map((z) => z.rule).join();
      const ov = (r) => w.appr[q].periods.reduce((t, c0) => { const s0 = mn(c0.start), e0 = mn(c0.end) + (mn(c0.end) <= s0 ? 1440 : 0), s1 = mn(r.end), e1 = s1 + ((mn(r.start) - s1 + 1440) % 1440); return t + Math.max(0, Math.min(e0, e1) - Math.max(s0, s1), Math.min(e0, e1 + 1440) - Math.max(s0, s1 + 1440)); }, 0);
      const brk = subs.map((z, e) => ({ b: z.b, e, was: ok(a, e), now: ok(b, e) })), isB = (z) => z.b.miss_type === 'break' && z.now;
      if (y.error === 'pending_request' && brk.some((z) => isB(z) && !z.was && last(z.e) === 'pending')) { st.ex[0]++; return; }
      if (/^(ot_punch,)?over_credit$/.test(rules) && brk.some((z) => isB(z) && last(z.e) === 'approved' && ov(z.b) >= 30)) { st.ex[1]++; return; }
      if (brk.some((z) => z.b.kind === 'miss' && z.was && !z.now) && brk.some((z) => isB(z) && last(z.e) !== 'approved')) { st.ex[2]++; return; }
    }
    if (x.ok && y.ok) for (const t of ['遲到', '早退']) if (minSum(y.status_text, t) > minSum(x.status_text, t)) st.more.push([i, w.kind, evTxt(w), w.steps, w.appr[q], x.status_text, y.status_text]);
    if (x.ok && (!y.ok || x.approved_hours !== y.approved_hours)) st.hoursBad.push([i, w.kind, evTxt(w), w.steps, w.appr[q], x.status_text, y.error || y.approved_hours, y.message]);
  });
}
show('組數', '全部／逐字相同／不同／屬於這種日子', [st.n, st.same, st.diff, st.caseN]);
show('分布', '各種卡序', st.byKind);
show('核定', '兩版都核得過的次數／改動前擋、改動後核得過／D4 例外甲乙丙', [st.okBoth, st.was2ok, st.ex]);
check('D1', '不同的世界全部是這種日子（不是這種日子卻不同的組數）', [st.badN, st.bad], [0, []]);
check('D2', '這種日子、不是這種日子都抽得夠多；而且真的有不同', [st.caseN / N > 0.1, (st.n - st.caseN) / N > 0.4, st.diff / N > 0.05], [true, true, true]);
check('D3', '標準樣子照實送休息單：改動後全部收（' + st.truthN + ' 組）', [st.truthN / N > 0.03, st.truthBad.slice(0, 3)], [true, []]);
check('D4', '改動前核得過的，改動後也核得過、時數一樣（不合的 ' + st.hoursBad.length + ' 次）', st.hoursBad.slice(0, 3), []);
check('D5', '兩版都核得過的：遲到、早退沒有比改動前多（多的 ' + st.more.length + ' 次）', st.more.slice(0, 3), []);
done();
