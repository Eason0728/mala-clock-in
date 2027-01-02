/* 「休息回來時上班按錯成下班」改動前後隨機對照（2027-01-02）。同一批亂數卡序＋申請單，各跑改動前（helpers/strip-wrong-key.js 還原）與這一版，
 * 每一步的回應全部逐字比：三天的申請頁狀態、每張單的送出結果、核准／退回／作廢後的狀態、核定結果（擋項、時數、狀態字、遲到早退）、隔天 05:00 重算、整張核定表。
 * 斷言：
 *   D1 不同的世界，全部是「這種日子」（下面 isCase：照規則白話另外寫一份，不叫程式裡的判斷）；
 *   D2 這種日子、不是這種日子都抽得夠多，而且真的抽到不同的（不然 D1 等於沒測）；
 *   D3 這種日子裡，照實填的休息單改動後一定收；
 *   D4 改動前核得過的，改動後也核得過、時數一樣；例外只有這五種（都在這種日子裡，分開計數）：
 *      甲 改動後才收得下的休息單還在審（照規則不能核定）；
 *      乙 休息單已核准，主管卻把休息那段算成上班 30 分以上（擋「核定比打卡多」；加班單也開在休息那段時多一條「沒有打卡紀錄」；跨夜的休息改動前沒算到）；
 *      丁 休息補齊之後才收得下的加班單，跟這次核定的時段對不上（擋 ot_*，照現行規則先處理加班單）；
 *      戊 休息單已核准，已核准的加班單卻有超過 15 分開在那段休息裡（擋「加班單沒有打卡紀錄」；一般休息日同樣擋）；
 *      丙 休息單已經補齊，後面那張「上班」回重複；之後休息單又取消／退回／作廢，那張上班要再送一次。
 *   D5 兩版都核得過的，遲到、早退分鐘都不可以比改動前多（多＝誤扣薪水）。
 *   D6 核定之後每天 05:00 重算（先一次申請表讀取失敗、再一次正常）：遲到、早退分鐘都不可以比核定當下多（改動前自己也一樣變的不算）；
 *   D7 改動前擋、改動後核得過的：任一段核定時段蓋到已核准休息的時間（扣掉不打卡的休息帶、已經寫成遲到早退的）不到 30 分（沒有多給時數）；
 *   D8 只送了照實的休息單（＋加班單）時，改動後核得過的，「四張卡都按對」的那天同一份核定也核得過、時數一樣，遲到早退不比它多。
 *   D12 休息只扣一部分、多核不到 30 分（既有的核定容許範圍）：按錯的日子跟改動前的一般休息日同一把尺。
 *   D9 打卡端與營運系統（凍結副本 fixtures/storeops-core-calc.js）拿同一份打卡段（mgr_day 的 segments）＋同一批單，認定的結果逐段相同（只看已核准、待審也算，各比一次）；不打卡的休息帶隨機（跨午夜、起訖相同、只設一邊、沒設定）。
 * 抽樣含（2027-01-02 外部審查後加）：跨午夜、1–60 分的短休息、任一張卡新手機待核准（之後核准／拒絕／一直沒處理，處理完再送一次、再核定一次）、申請表讀取失敗。
 * 組數 WK_N（預設 6000）、種子 WK_SEED（預設 20270102）。名字、工號一律假的。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const { make, T, check, show, done, ROOT, iso } = require('./helpers/gs-sandbox');
const strip = require('./helpers/strip-wrong-key');
const Core = require('./fixtures/storeops-core-calc.js');
const N = Number(process.env.WK_N || 6000);
let seed = Number(process.env.WK_SEED || 20270102);
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)], ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const D = '2027-01-05', DAYS = ['2027-01-04', D, '2027-01-06'], D0 = T(D + 'T00:00:00');
const hm = (m) => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const PEND = 'pending_device_approval';
const mn = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);
/* 不打卡的休息帶（分鐘）：缺一邊＝沒有；結束不晚於開始（跨午夜、起訖相同）＝結束算隔天（＝Code.gs noPunchBreakWindow，這裡另外寫） */
const bandOf = (b) => (!b || !b[0] || !b[1] ? null : [mn(b[0]), mn(b[1]) + (mn(b[1]) <= mn(b[0]) ? 1440 : 0)]);
const inBand = (b, x, y) => { const z = bandOf(b); return z ? Math.max(0, Math.min(y, z[1]) - Math.max(x, z[0])) : 0; };
/* 隨機休息帶：一半沒設定；其他是央廚、總部那兩種、任意時間（含跨午夜）、蓋到休息開始前後的、起訖相同、只設一邊 */
const anyBand = (B) => { const r = (s, n) => [hm(s), hm(s + n)]; return pick([() => null, () => null, () => null, () => ['12:00', '13:00'], () => ['14:00', '15:00'], () => r(ri(0, 1439), ri(15, 240)), () => r(B + ri(-60, 60), ri(15, 120)), () => r(ri(1260, 1439), ri(60, 300)), () => r(pick([ri(0, 1439), B + ri(-30, 90)]), 0), () => pick([['14:00', ''], ['', '15:00']])])(); };

const two = { n: 0, hit: 0, bad: [] };      // D9 兩端對照
/* ── 一個沙盒重複用：每組清空打卡、申請、核定、請假、快取 ── */
const FNS = { requests: ['reqMissVirtual_', 'reqPunchObj_', 'reqDayInfo_', 'reqValidate_', 'reqSegsWithMiss_', 'reqOtPunchCards_', 'reqBindCheck_', 'reqLateLeadSegs_', 'bindRevokeScan_', 'handleApproveStrictPreview_'],
  code: ['handleMgrDay', 'handleMgrApprove', 'dayPunchSegments', 'lateLeadDataAt_', 'recomputeApprovalStatusOf', 'recheckPendingApprovalStatuses', 'backfillMissingPunchGroups'] };
function engine(old) {
  const m = make({ now: T('2027-01-07T12:00:00'), self: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' }] }, peers: { PB: { roster: [{ emp_id: 'P01', name: '測試一', key: 'K1', active: 'TRUE' }] } } });
  if (old) {
    for (const [f, k] of [['Requests.gs', 'requests'], ['Code.gs', 'code']]) {
      // 兩版的差別全部在函式裡（下面逐字確認），所以只把這幾支換回改動前的，不整檔重載（const 不能重複宣告）
      const cur = fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8'), src = strip[k](cur);
      const body = (s, n) => { const i = s.indexOf('\nfunction ' + n + '('), j = s.indexOf('\n}\n', i); if (i < 0 || j < 0) throw new Error(n); return s.slice(i, j + 2); };
      const rest = (s) => FNS[k].reduce((a, n) => a.replace(body(a, n), () => ''), s);
      const a = rest(cur), b = rest(src), p = a.indexOf('/* ── 休息回來時「上班」按錯成「下班」'), q = a.indexOf('/* ── 同仁：身分 ── */');
      const mk = a.indexOf('/**\n * 「休息回來時上班按錯成下班」（2027-01-02'), me = a.indexOf('/**\n * 判斷某天參考時數是否該留白（A3：');      // Code.gs 新加的那支（標記）
      if ((k === 'requests' ? a.slice(0, p) + a.slice(q) : a.slice(0, mk) + a.slice(me)) !== b) throw new Error(f + '：有別的地方也改了，這份對照要跟著補');
      FNS[k].forEach((n) => vm.runInContext(body(src, n), m.sb));
    }
    vm.runInContext('reqWrongKeyHits_ = reqWrongKeyApply_ = reqWrongKeySubmit_ = reqWrongKeySegHits_ = reqWrongKeyStatusSegs_ = reqWrongKeyMaybe_ = reqWrongKeyWhy_ = reqWrongKeyWaitMsg_ = reqWrongKeyThen_ = reqWrongKeyTry_ = reqWrongKeyCoreOk_ = reqWrongKeyLive_ = reqWrongKeyPhone_ = reqWrongKeyPhoneOk_ = wrongKeyMark_ = undefined;', m.sb);
  }
  const ev0 = m.self.sh.events.values[0].slice(), ap0 = m.self.sh.approved.values[0].slice(), pv0 = m.peers.PB.sh.events.values[0].slice();
  const row = (id, e) => [iso(e.t), id, e.type, 24.78, 121.01, 5, true, 'D1', true, e.st || 'ok', 10];
  let down = false;      // 申請表讀取失敗
  const readRows = m.sb.reqRows_;
  m.sb.reqRows_ = function () { if (down) throw new Error('測試：申請表讀取失敗'); return readRows.apply(this, arguments); };
  m.sb.console = { log() {}, warn() {}, error() {}, info() {} };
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
    const flip = () => w.ev.forEach((e, i) => { if (e.st === PEND && w.fin) S.events.values[i + 1][9] = w.fin; });      // 待核准的裝置處理了
    const step = (s) => {
      m.advance(61000);
      if (s.op === 'flip') return flip();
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
    };
    w.steps.forEach(step);
    dayInfo();
    const approve = (l) => l.map((a) => { m.advance(61000); const r = m.sb.handleMgrApprove(Object.assign({ mgr_key: 'AK', acting_name: '店長甲', date: D, emp_id: 'E01', sched_day: 'W' }, a)); log('核定 ' + JSON.stringify(a), r); return r; });
    // D9：兩端對照。打卡段照 mgr_day 的做法（dayPunchSegments），換成分鐘的寫法照 calc.js wrongKeySegments
    const ends = () => {
      const ev = m.sb.readSheetAsObjects(S.events).rows.map((e) => { e.ts = m.sb.normCellTs(e.ts); return e; }), segs = m.sb.dayPunchSegments(ev, 'E01', D).segments;
      const abs = segs.map((x) => { const a = x.in ? mn(x.in) : null, b = x.out ? mn(x.out) : null; return { in: a, out: b == null ? null : b + (x.cross || (a != null && b < a) ? 1440 : 0), wk_ok: x.wk_ok === true }; });
      for (const live of [['approved'], ['approved', 'pending']]) {
        const rows = S.requests ? m.sb.reqRows_(m.self).filter((r) => r.date === D && live.includes(String(r.status))) : [];
        const be = abs.map((x) => [x.in, x.out]), min = (t) => Math.floor((t - D0) / 60000);
        m.sb.reqWrongKeySegHits_(m.sb.reqDaySegs_(ev, 'E01', D), rows, D).forEach((h) => {
          const i = be.findIndex((x) => x[1] === min(h.wrong) && (x[0] == null || x[0] < min(h.out))), j = be.findIndex((x) => x[0] == null && x[1] === min(h.next));
          if (i >= 0 && j >= 0) { be[i][1] = min(h.out); be[j][0] = min(h.in); }
        });
        const fe = Core.wrongKeyMiss(abs, rows.map((r) => ({ kind: r.kind, miss_type: r.miss_type, start: r.start, end: r.end })), w.brk ? { start: w.brk[0], end: w.brk[1] } : null);
        const a = JSON.stringify(be), b = JSON.stringify((fe ? fe.segs : abs).map((x) => [x.in, x.out]));
        two.n++; if (fe) two.hit++;
        if (a !== b) two.bad.push([w.kind, segs, rows.map((r) => [r.kind, r.miss_type, r.start, r.end, r.status]), w.brk, '打卡端 ' + a, '營運系統 ' + b]);
      }
    };
    const last = () => { const v = S.approved.values; return v.length > 1 ? String(v[v.length - 1][5]) : null; }, rec = [];
    const night = (d) => {      // 05:00 重算：申請表讀不到一次、讀得到一次
      m.setNow(d + 'T05:00:00');
      const s0 = last(); down = true;
      const r0 = m.sb.recheckPendingApprovalStatuses(); down = false;      // 讀不到那次另外比（D6）：不確定有沒有單的日子跳過、晚一次補上，不放進逐字比對
      const s1 = last();
      m.sb.recheckPendingApprovalStatuses();      // 讀不到那次跳過的，這次補上；最後的核定表（下一行）兩版要一樣
      rec.push([s0, s1, last(), r0.req_read_failed || 0]);
      log('核定表', S.approved.values.slice(1).map((r) => r.slice(0, 7)));
    };
    if (!old) ends(w);
    const aps = approve(w.appr);
    night('2027-01-08');
    if (w.steps2) {
      m.setNow('2027-01-08T12:00:00');
      w.steps2.forEach(step); dayInfo();
      if (!old) ends(w);
      aps.push(...approve(w.appr));
      night('2027-01-09');
    }
    return { out, aps, rec, first: out[3] };
  };
}

/* ── 產生一組：卡序（十五種樣子）＋ 1–4 張單 ＋ 狀態變動 ＋ 三次核定 ── */
function gen() {
  const night = rnd() < 0.2, A = night ? ri(1020, 1140) : ri(480, 660), B = A + ri(120, 300), C = B + (rnd() < 0.3 ? ri(1, 60) : ri(30, 240)), Z = C + ri(60, 300);      // 上班 A、休息 B–C、下班 Z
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
  if (rnd() < 0.08) { const e = pick(ev); ev.push({ t: Math.floor(e.t / 60000) * 60000 + ri(0, 59) * 1000 + 500, type: pick(['in', 'out']) }); }      // 同一分鐘又按一次（同向或反向）
  // 新手機待核准：其中一張卡、或多出來的一張；之後核准、拒絕或一直沒處理
  let fin = null, flipAt = '';
  if (rnd() < 0.3) {
    if (rnd() < 0.7) { const e = pick(ev); if (!e.st) e.st = PEND; } else ev.push(at(ri(A - 60, Math.max(Z + 120, 1500)), pick(['in', 'out']), PEND));
    if (ev.some((e) => e.st === PEND)) { fin = pick(['ok', 'ok', 'rejected_device', null]); flipAt = pick(['mid', 'after', 'after']); }
  }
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
  const steps2 = fin && flipAt === 'after' ? [{ op: 'flip' }, { op: 'sub', b: truth }, { op: 'approved', k: n }] : null;
  if (fin && flipAt === 'mid') steps.splice(ri(0, steps.length), 0, { op: 'flip' });
  const r15 = (x) => Math.round(x / 15) * 15, seg = (a, b) => ({ start: hm(a), end: hm(b) });
  const core = () => pick([[seg(A, B), seg(C, Z)], [seg(r15(A), r15(B)), seg(r15(C), r15(Z))], [seg(A, Z)], [seg(A, W)], [seg(A, B)], [seg(A, B), seg(W, Z)]]).filter((p) => p.start !== p.end);
  const ap = (o) => Object.assign({ periods: core(), sched_spans: pick([[], [seg(r15(A), r15(B)), seg(r15(C), r15(Z))]]) }, o);
  return { kind, ev: ev.sort((x, y) => x.t - y.t), peer, fin, steps, steps2, brk: anyBand(B),
    appr: [ap(), ap({ diff_reason: '測試' }), ap(rnd() < 0.3 ? { late_min: 0 } : { diff_reason: '測試' })], truth, A, B, C, W, Z };
}

/* ── 這一組裡有沒有「這種日子」：照規則白話另外寫（分鐘、只看真的卡＋送過的單），不叫程式的判斷 ──
 * 有一張送過的休息單 b→a，扣掉不打卡的休息帶還滿 30 分、a 在當天 24:00 以前；真的卡（沒被擋的）裡有緊接著的兩張下班卡 W、N：W 跟 a 差 15 分內、b 早於 W、a 早於 N、a 到 N 16 小時內；
 * W 之前有上班卡（真的，或送過的單補的）早於 b、跟單子同一天、而且中間沒有別的真的卡；N 歸同一天（06:00 含以前算前一天）；N 之後那天沒有別的真的上班卡。
 * 新手機待核准的卡：N 以前（含）當天有一張、或當天 N 之後有一張上班卡 → 不是；處理掉（核准＝真的卡、拒絕＝沒這張）之後再看一次，任一時刻是就算。 */
function isCase(w) {
  const states = [w.ev].concat(w.fin ? [w.ev.map((e) => (e.st === PEND ? Object.assign({}, e, { st: w.fin === 'ok' ? '' : w.fin }) : e))] : []);
  return states.some((ev) => caseOf(ev, w.steps.concat(w.steps2 || []), w.brk));
}
function caseOf(ev, steps, brk) {
  const band = (x, y, off) => inBand(brk, x - off, y - off);
  const mins = (t) => Math.floor((t - D0) / 60000), all = ev.filter((e) => !/^rejected_/.test(e.st || '')).map((e) => ({ t: mins(e.t), type: e.type, wait: e.st === PEND }));
  const real = all.filter((e) => !e.wait), wait = all.filter((e) => e.wait);
  const subs = steps.filter((s) => s.op === 'sub' && s.b.kind === 'miss').map((s) => Object.assign({ off: (Date.parse(s.b.date) - Date.parse(D)) / 60000 }, s.b));
  const asked = [].concat(...subs.map((s) => (s.miss_type === 'out' ? [] : [mn(s.start) + s.off].concat(s.miss_type === 'break' ? [mn(s.start) + s.off + 1440] : []))));
  return subs.some((s) => {
    if (s.miss_type !== 'break' || s.start === s.end) return false;
    const b = mn(s.end) + s.off, len = (mn(s.start) - mn(s.end) + 1440) % 1440, a = b + len;
    if (len - band(b, a, s.off) < 30 || a >= s.off + 1440) return false;
    return real.some((x, i) => {
      const n = real[i + 1], p = real[i - 1];
      if (x.type !== 'out' || !n || n.type !== 'out') return false;
      if (Math.abs(x.t - a) > 15 || b >= x.t || a >= n.t || n.t - a > 960) return false;
      const nd = Math.floor((((n.t % 1440) + 1440) % 1440 <= 360 ? n.t - 1440 : n.t) / 1440);
      if (nd !== s.off / 1440) return false;
      if (real.slice(i + 2).some((c) => c.type === 'in' && c.t < s.off + 1440)) return false;
      if (wait.some((c) => c.t >= s.off && (c.t <= n.t || (c.type === 'in' && c.t < s.off + 1440)))) return false;
      const ins = (p && p.type === 'in' ? [p.t] : []).concat(asked.filter((t) => !p || t >= p.t));
      return ins.some((t) => t < b && x.t - t <= 960 && Math.floor(t / 1440) === s.off / 1440);
    });
  });
}

const now = engine(false), was = engine(true);
const st = { n: 0, same: 0, diff: 0, caseN: 0, badN: 0, bad: [], hoursBad: [], truthN: 0, truthBad: [], byKind: {}, was2ok: 0, okBoth: 0, ex: [0, 0, 0, 0, 0], more: [], night: [], keepN: 0, failN: 0, hid: 0, paid: [], same30: 0, rightN: 0, right: [] };
const overlap = (per, r) => per.reduce((t, c0) => { const s0 = mn(c0.start), e0 = mn(c0.end) + (mn(c0.end) <= s0 ? 1440 : 0), s1 = mn(r.end), e1 = s1 + ((mn(r.start) - s1 + 1440) % 1440); return t + Math.max(0, Math.min(e0, e1) - Math.max(s0, s1), Math.min(e0, e1 + 1440) - Math.max(s0, s1 + 1440)); }, 0);
const minSum = (s, k) => String(s || '').split('、').reduce((a, n) => { const g = new RegExp('^' + k + '(\\d+)分').exec(n); return a + (g ? +g[1] : 0); }, 0);
const overlapBand = (per, r, b) => { const z = bandOf(b); if (!z) return 0; const x = [Math.max(mn(r.end), z[0]), Math.min(mn(r.end) + ((mn(r.start) - mn(r.end) + 1440) % 1440), z[1])]; return x[1] > x[0] ? overlap(per, { end: hm(x[0]), start: hm(x[1]) }) : 0; };      // 核定時段蓋到「休息裡、又在不打卡休息帶裡」的分鐘：核定檢查本來就不看
const earlyLate = (s) => minSum(s, '早退') + minSum(s, '遲到');
const evTxt = (w) => w.ev.map((e) => iso(e.t).slice(5, 16) + e.type + (e.st ? '(' + e.st + ')' : ''));
/* 收不下時換成白話的訊息（reqWrongKeyWhy_）：只准換字——兩版都是 bad_time；而且那天真的有連著兩張下班卡、前面一張上班卡。換回原句再比，其他照舊逐字比 */
const WHY = /"error":"bad_time","message":"[^"]*(中間休息送不出去|的手機還沒核准，請先請店長核准手機)/, why = { n: 0, bad: [], kinds: {} };
const outOut = (w) => [(e) => !/^rejected_/.test(e.st || ''), (e) => !e.st || e.st === 'ok'].some((f) => { const l = w.ev.filter(f); return l.some((e, i) => e.type === 'in' && l[i + 1] && l[i + 1].type === 'out' && l[i + 2] && l[i + 2].type === 'out'); });
function unword(w, a, b) {
  b.out = b.out.map((x, j) => {
    if (x === a.out[j] || !WHY.test(x)) return x;
    why.n++; const k = /手機還沒核准/.test(x) ? '待核准' : /半夜/.test(x) ? '過半夜' : /已經有一張上班卡/.test(x) ? '已有上班卡' : /差超過/.test(x) ? '差超過15分' : /不滿 30 分/.test(x) ? '不滿30分' : '只講下一步'; why.kinds[k] = (why.kinds[k] || 0) + 1;
    if (!/"error":"bad_time"/.test(a.out[j]) || !(outOut(w) || (w.fin && outOut(Object.assign({}, w, { ev: w.ev.map((e) => (e.st === PEND ? Object.assign({}, e, { st: w.fin }) : e)) }))))) { why.bad.push([evTxt(w), a.out[j], x]); return x; }
    return a.out[j];
  });
}
for (let i = 0; i < N; i++) {
  const w = gen(), a = was(w), b = now(w), c = isCase(w); unword(w, a, b);
  const same = JSON.stringify(a.out) === JSON.stringify(b.out);
  const k = st.byKind[w.kind] = st.byKind[w.kind] || { 組: 0, 這種日子: 0, 不同: 0 };
  st.n++; k.組++;
  if (c) { st.caseN++; k.這種日子++; }
  if (same) st.same++;
  else {
    st.diff++; k.不同++;
    if (!c) { st.badN++; const j = a.out.findIndex((x, q) => x !== b.out[q]); if (st.bad.length < 3) st.bad.push({ i, kind: w.kind, ev: evTxt(w), steps: w.steps, was: a.out[j], now: b.out[j] }); }
  }
  // D3：標準樣子（上班、按錯、下班三張卡、不跨日），第一張就照實送休息，按錯那張差 15 分內
  const plain = w.kind === 'wrong' && w.ev.length === 3 && !w.ev.some((e) => e.st) && w.C - w.B - inBand(w.brk, w.B, w.C) >= 30 && w.steps[0].b === w.truth && w.B < w.W && w.C < w.Z && w.W < w.Z && w.Z < 1440;
  if (plain && Math.abs(w.W - w.C) <= 15) { st.truthN++; if (!/\{"ok":1\}$/.test(b.out[3])) st.truthBad.push([evTxt(w), w.truth, b.out[3]]); }
  // D6：重算（讀不到一次、讀得到一次）都不可以比核定當下多早退、遲到
  b.rec.forEach(([s0, s1, s2, failed], q) => {
    if (s0 === null) return;
    if (failed) { st.failN++; if (s0 !== s1) st.night.push([i, '讀不到卻改了', evTxt(w), s0, s1]); }
    else if (!c && s1 !== a.rec[q][1]) st.night.push([i, '不是這種日子卻不同', evTxt(w), s0, s1, a.rec[q]]);
    if (c) st.keepN++;
    // 核定當下有卡待核准＝狀態只寫「打卡未入帳」、分鐘看不到；核准後重算才寫出真的（例：19:55 下班、核定到 20:00＝早退5分）。這種只查「有沒有拿按錯那張去算早退」
    if (/打卡未入帳/.test(s0) && w.fin) { st.hid++; if (w.appr.some((ap) => ap.periods.some((pp) => { const e = mn(pp.end) + (mn(pp.end) <= mn(pp.start) ? 1440 : 0); return e > w.W && minSum(s2, '早退') === e - w.W && a.rec[q][2] !== s2; }))) st.night.push([i, '拿按錯那張算早退', evTxt(w), s0, s2]); return; }
    if (Math.max(earlyLate(s1), earlyLate(s2)) > earlyLate(s0) && a.rec[q][2] !== s2) st.night.push([i, w.kind, evTxt(w), w.fin, w.steps, w.steps2, w.appr, s0, s1, s2]);
  });
  // D8：只有照實的休息單（＋加班單）、沒有待核准 → 拿「四張卡都按對、沒有休息單」的那天比
  let right = null;
  const subs0 = w.steps.filter((z) => z.op === 'sub'), ti = subs0.findIndex((z) => z.b === w.truth);
  if (plain && c && ti >= 0 && w.steps.filter((z) => z.k === ti).map((z) => z.op).pop() === 'approved' && subs0.every((z, e) => e === ti || z.b.kind === 'ot')) {
    const ev = [w.ev[0], { t: D0 + w.B * 60000, type: 'out' }, { t: D0 + w.C * 60000, type: 'in' }, w.ev[2]];
    const steps = w.steps.filter((z) => z !== subs0[ti] && z.k !== ti).map((z) => (z.k > ti ? Object.assign({}, z, { k: z.k - 1 }) : z));
    right = now(Object.assign({}, w, { ev, steps }));
  }
  a.aps.forEach((x, q0) => {
    const y = b.aps[q0], q = q0 % w.appr.length;
    const steps = w.steps.concat(q0 >= w.appr.length ? w.steps2 : []);
    if (right && y.ok) {
      st.rightN++;
      const z = right.aps[q0];
      if (!z.ok || z.approved_hours !== y.approved_hours || earlyLate(y.status_text) > earlyLate(z.status_text)) st.right.push([i, evTxt(w), w.steps, w.appr[q], '按對 ' + (z.ok ? z.approved_hours + z.status_text : z.error + z.message), '按錯 ' + y.approved_hours + y.status_text]);
    }
    if (!x.ok && y.ok) {
      const mine = steps.filter((z) => z.op === 'sub'), lastOp = (e) => steps.filter((z) => z.k === e).map((z) => z.op).pop(), took = b.out.filter((o) => o.startsWith('送 '));
      const over30 = mine.filter((z, e) => z.b.miss_type === 'break' && z.b.date === D && lastOp(e) === 'approved' && /\{"ok":1\}$/.test(took[e]) && Math.max(...w.appr[q].periods.map((p) => overlap([p], z.b) - (w.brk ? overlapBand([p], z.b, w.brk) : 0))) - earlyLate(y.status_text) >= 30);
      // 起訖相同、跨午夜的休息帶（蓋到隔天）會讓既有的「班表中間下班算早退」多折抵：同一張休息單、同一份核定，改動前的一般休息日（只有頭尾兩張卡）也核得過、時數一樣＝既有，另外計數
      const bare = (b) => { const l = w.ev.filter((e) => !/^rejected_/.test(e.st || '') && e.t >= D0), r = was(Object.assign({}, w, { ev: [l.find((e) => e.type === 'in'), l.filter((e) => e.type === 'out').pop()].map((e) => ({ t: e.t, type: e.type })), fin: null, steps: [{ op: 'sub', b }, { op: 'approved', k: 0 }], steps2: null, appr: [w.appr[q]] })).aps[0]; return r.ok && r.approved_hours === y.approved_hours; };
      if (over30.length) { if (over30.every((z) => bare(z.b))) st.same30++; else st.paid.push([i, evTxt(w), w.brk, w.fin, steps, w.appr[q], x.error, y.status_text]); }
    }
    if (x.ok && y.ok) st.okBoth++;
    if (!x.ok && y.ok) st.was2ok++;
    if (x.ok && !y.ok && c) {
      const subs = steps.filter((z) => z.op === 'sub'), ok = (r, e) => /\{"ok":1\}$/.test(r.out.filter((z) => z.startsWith('送 '))[e]);
      const last = (e) => steps.filter((z) => z.k === e).map((z) => z.op).pop() || 'pending', rules = (y.probs || []).map((z) => z.rule).join();
      const ov = (r) => overlap(w.appr[q].periods, r), net = (r) => ov(r) - (w.brk ? overlapBand(w.appr[q].periods, r, w.brk) : 0);
      const brk = subs.map((z, e) => ({ b: z.b, e, was: ok(a, e), now: ok(b, e) })), isB = (z) => z.b.miss_type === 'break' && z.now;
      if (y.error === 'pending_request' && brk.some((z) => isB(z) && !z.was && last(z.e) === 'pending')) { st.ex[0]++; return; }
      if (/^(ot_punch,)?over_credit$/.test(rules) && brk.some((z) => isB(z) && last(z.e) === 'approved' && (net(z.b) >= 30 || (!z.was && ov(z.b) > 0)))) { st.ex[1]++; return; }
      if (brk.some((z) => z.b.kind === 'miss' && z.was && !z.now) && brk.some((z) => isB(z) && last(z.e) !== 'approved')) { st.ex[2]++; return; }
      if (brk.some((z) => z.b.kind === 'ot' && !z.was && z.now && last(z.e) === 'approved') && /^ot_/.test(rules)) { st.ex[3]++; return; }
      // 戊：已核准的加班單有超過 15 分開在已核准的休息裡（那段本來就沒上班）
      if (rules === 'ot_punch' && brk.some((o) => o.b.kind === 'ot' && o.now && last(o.e) === 'approved' && brk.some((z) => isB(z) && last(z.e) === 'approved' && overlap([o.b], z.b) > 15))) { st.ex[4]++; return; }
    }
    if (x.ok && y.ok) for (const t of ['遲到', '早退']) if (minSum(y.status_text, t) > minSum(x.status_text, t)) st.more.push([i, w.kind, evTxt(w), w.steps, w.appr[q], x.status_text, y.status_text]);
    if (x.ok && (!y.ok || x.approved_hours !== y.approved_hours)) st.hoursBad.push([i, w.kind, evTxt(w), w.steps, w.appr[q], x.status_text, y.error || y.approved_hours, y.message]);
  });
}
show('組數', '全部／逐字相同／不同／屬於這種日子', [st.n, st.same, st.diff, st.caseN]);
show('分布', '各種卡序', st.byKind);
show('核定', '兩版都核得過的次數／改動前擋、改動後核得過／D4 例外甲乙丙丁戊', [st.okBoth, st.was2ok, st.ex]);
check('D1', '不同的世界全部是這種日子（不是這種日子卻不同的組數）', [st.badN, st.bad], [0, []]);
check('D2', '這種日子、不是這種日子都抽得夠多；而且真的有不同', [st.caseN / N > 0.1, (st.n - st.caseN) / N > 0.4, st.diff / N > 0.05], [true, true, true]);
check('D3', '標準樣子照實送休息單：改動後全部收（' + st.truthN + ' 組）', [st.truthN / N > 0.03, st.truthBad.slice(0, 3)], [true, []]);
check('D4', '改動前核得過的，改動後也核得過、時數一樣（不合的 ' + st.hoursBad.length + ' 次）', st.hoursBad.slice(0, 3), []);
check('D6', '核定後每天重算（申請表讀不到一次、讀得到一次）：早退、遲到沒有比核定當下多（這種日子 ' + st.keepN + ' 次、讀不到而跳過 ' + st.failN + ' 次、核定時有卡待核准 ' + st.hid + ' 次；不合的 ' + st.night.length + ' 次）', [st.keepN > 0, st.failN > 0, st.night.slice(0, 3)], [true, true, []]);
check('D7', '改動前擋、改動後核得過的：沒有把已核准的休息算成上班 30 分以上（改動前的一般休息日也一樣的 ' + st.same30 + ' 次；不合的 ' + st.paid.length + ' 次）', st.paid.slice(0, 3), []);
check('D8', '按錯＋照實休息單核得過的（' + st.rightN + ' 次）：四張卡都按對的那天也核得過、時數一樣、早退遲到不比它多（不合的 ' + st.right.length + ' 次）', [st.rightN > 0, st.right.slice(0, 3)], [true, []]);
check('D9', '打卡端與營運系統同一份打卡段、同一批單：認定逐段相同（比 ' + two.n + ' 次，其中是這種日子 ' + two.hit + ' 次；不同 ' + two.bad.length + ' 次）', [two.hit > N / 50, two.bad.slice(0, 3)], [true, []]);
check('D10', '收不下時換成白話的訊息（' + why.n + ' 次）：只換字，錯誤碼一樣、都是上班後連兩張下班卡的日子；五種原因都抽到（照做走不走得通＝miss-break-wrong-key-say.test.js）', [why.bad.slice(0, 3), ['待核准', '過半夜', '已有上班卡', '差超過15分', '不滿30分'].filter((k) => !why.kinds[k]), why.kinds], [[], [], why.kinds]);
{
  // D11 主管把時段切成首尾相接兩段、蓋過已核准的休息（2027-01-02 驗收）：只有頭尾兩張卡的一般休息日，改動前就核得過（班表也是首尾相接兩段時）。
  //   這裡確認：①一般休息日兩版逐字相同（沒有動到）；②按錯的日子不會比一般休息日寬（核得過的，一般休息日改動前也核得過、時數一樣）
  const r15 = (x) => Math.round(x / 15) * 15, seg = (x, y) => ({ start: hm(x), end: hm(y) }), t = { n: 0, two: 0, three: 0, diff: [], wide: [] };
  const at = (m, type) => ({ t: D0 + m * 60000 + 30000, type }), M = Math.max(150, Math.round(N / 10));
  for (let i = 0; i <= M; i++) {
    let A = ri(480, 720), B = A + ri(90, 240), C = B + ri(30, 180), Z = C + ri(60, 200), W = C + ri(-15, 15), cut = pick([r15(C), r15(C), r15(B), r15((B + C) / 2), r15(W)]);
    if (i === M) [A, B, C, Z, W, cut] = [720, 946, 1006, 1176, 1009, 1005];      // 驗收那一組：12:00 進、16:49 出、19:36 出，休 15:46–16:46，核 12:00–16:45＋16:45–19:30
    if (W <= B || W >= Z || Z >= 1440) continue;
    const z = i === M ? 1170 : r15(Z), per = [seg(r15(A), cut), seg(cut, z)], truth = { kind: 'miss', date: D, miss_type: 'break', end: hm(B), start: hm(C) };
    const world = (ev) => ({ ev, peer: [], fin: null, brk: null, steps: [{ op: 'sub', b: truth }, { op: 'approved', k: 0 }], steps2: null,
      appr: [{ periods: per, sched_spans: per }, { periods: per, sched_spans: per, diff_reason: '測試' }, { periods: per, sched_spans: [seg(r15(A), r15(B)), seg(r15(C), z)], diff_reason: '測試' }] });
    const w2 = world([at(A, 'in'), at(Z, 'out')]), w3 = world([at(A, 'in'), at(W, 'out'), at(Z, 'out')]), a = was(w2), b = now(w2), c = now(w3);
    t.n++;
    if (JSON.stringify(a.out) !== JSON.stringify(b.out)) t.diff.push([evTxt(w2), truth, per]);
    c.aps.forEach((y, q) => { const x = a.aps[q]; if (x.ok) t.two++; if (y.ok) { t.three++; if (!x.ok || x.approved_hours !== y.approved_hours) t.wide.push([evTxt(w3), truth, w3.appr[q], y.status_text, x.error || x.approved_hours]); } });
    if (i === M) check('D11a', '驗收那一組：一般休息日改動前就核得過 7.5（改動後逐字一樣）；按錯的日子結果相同', [a, b, c].map((r) => r.aps[0].ok && r.aps[0].approved_hours), [7.5, 7.5, 7.5]);
  }
  check('D11', '首尾相接兩段蓋過休息（' + t.n + ' 組；一般休息日改動前核得過 ' + t.two + ' 次、按錯的日子 ' + t.three + ' 次）：一般休息日兩版相同；按錯的日子沒有比較寬', [t.two > 0, t.diff.slice(0, 2), t.wide.length, t.wide.slice(0, 2)], [true, [], 0, []]);
}
{
  // D12 休息只扣一部分（外部審查第 2 輪 B3-R）：休息 30 分、核定多算其中 15 分，不擋。這是既有的核定容許範圍（核定比打卡多 30 分起才擋，REQ_STRICT_DIFF_MIN），
  //   這裡釘住「按錯的日子跟一般休息日同一把尺」：同一天、同一張休息單、同一份核定，改動前的一般休息日（只有頭尾兩張卡）核不核得過、幾小時，按錯的日子都一樣
  const seg = (x, y) => ({ start: hm(x), end: hm(y) }), at = (m, type) => ({ t: D0 + m * 60000, type }), t = { n: 0, ok: 0, no: 0, wide: [], diff: 0, tight: [] };
  const go = (A, B, C, Z, W, p, band, spans) => {
    const world = (ev) => ({ ev, peer: [], fin: null, brk: band, steps: [{ op: 'sub', b: { kind: 'miss', date: D, miss_type: 'break', end: hm(B), start: hm(C) } }, { op: 'approved', k: 0 }], steps2: null,
      appr: [{ periods: p, sched_spans: spans || [] }, { periods: p, sched_spans: spans || [], diff_reason: '測試' }] });
    const say = (r) => r.aps.map((y) => (y.ok ? y.approved_hours : (y.probs || []).map((z) => z.rule).join() || y.error)), w2 = world([at(A, 'in'), at(Z, 'out')]), w3 = world([at(A, 'in'), at(W, 'out'), at(Z, 'out')]);
    return [say(was(w2)), say(now(w2)), say(now(w3)), evTxt(w3)];
  };
  // 報告那一組：10:00 上、18:00 下、休息 14:00–14:30，核 10:00–(14:00＋x)＋14:30–18:00；x＝1、15、29 過，30 擋
  const fixed = [1, 15, 29, 30].map((x) => [869, 873].map((W) => go(600, 840, 870, 1080, W, [seg(600, 840 + x), seg(870, 1080)], null).slice(0, 3)));
  const want = [[7.52, 7.52], [7.75, 7.75], [7.98, 7.98], ['over_credit', 'over_credit']].map((v) => [[v, v, v], [v, v, v]]);
  check('D12a', '休息 30 分、多核 1／15／29／30 分：一般休息日改動前、改動後、按錯的日子（14:29、14:33 按錯）三者相同', fixed, want);
  const M = Math.max(300, Math.round(N / 5));
  for (let i = 0; i < M; i++) {
    const A = ri(480, 720), B = A + ri(60, 240), C = B + ri(30, 150), Z = C + ri(40, 200), W = C + ri(-15, 15), band = rnd() < 0.5 ? null : anyBand(B), x = pick([ri(0, 40), ri(0, 40), ri(0, C - B)]), y = pick([0, 0, ri(0, 40)]);
    if (W <= B || W >= Z || Z >= 1440 || C - B - inBand(band, B, C) < 30 || B + x >= C - y) continue;
    const r = go(A, B, C, Z, W, [seg(A, B + x), seg(C - y, Z)], band, pick([[], [seg(A, B), seg(C, Z)]]));
    if (JSON.stringify(r[0]) !== JSON.stringify(r[1])) t.diff++;
    r[2].forEach((v, q) => {
      const p = r[0][q]; t.n++;
      if (typeof v === 'number') { t.ok++; if (v !== p) t.wide.push([r[3], hm(B), hm(C), x, y, band, p, v]); return; }
      t.no++; if (typeof p === 'number' && v !== 'need_diff_reason') t.tight.push([r[3], hm(B), hm(C), x, y, band, p, v]);
    });
  }
  check('D12', '休息只扣一部分（隨機比 ' + t.n + ' 次；按錯的日子核得過 ' + t.ok + '、擋 ' + t.no + '）：按錯的日子沒有比改動前的一般休息日寬，也沒有比較嚴（選原因那關除外）', [t.ok > 0, t.no > 0, t.diff, t.wide.length, t.wide.slice(0, 3), t.tight.length, t.tight.slice(0, 3)], [true, true, 0, 0, [], 0, []]);
}
check('D5', '兩版都核得過的：遲到、早退沒有比改動前多（多的 ' + st.more.length + ' 次）', st.more.slice(0, 3), []);
done();
