/* 「休息回來時上班按錯成下班」的日子，核定之後那天又有變動，每天 05:00 的重算會不會把原狀態改壞（2027-01-02）。真函式跑（gs-sandbox），名字、工號一律假的。
 * 規則只有一條（Code.gs wrongKeyDay_）：核定當時靠已核准的休息單成立、現在不再成立 → 原狀態不動、列進 wrong_key_changed 名單；不是這種日子 → 跟改動前逐字相同。
 * 起因：10:29 上、16:00 下（按錯）、20:44 下，休息單 14:12–15:49，核定 10:30–14:00／16:00–17:00／18:00–20:30；21:26 又按一張上班 →
 *   原本只在「核定時段包住按錯那張」時才保護，16:00 剛好是時段開頭，隔天被改成「遲到206分、第三段下班忘刷卡」，名單也沒有。
 * 正解不看程式自己還原的資料：核定那一刻拿當時真正的打卡表與申請表先算好「是不是按錯日」，之後每晚拿來對。
 * WK_NIGHT_N＝幾組、WK_NIGHT_SEED＝種子（預設跑得快；大量跑用環境變數加大）。 */
'use strict';
const { make, T, iso } = require('./helpers/gs-sandbox.js');
const strip = require('./helpers/strip-wrong-key.js');
let pass = 0, fail = 0;
const check = (id, what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (ok) pass++; else fail++; console.log((ok ? '✓ ' : '✗ ') + id + ' ' + what + (ok ? '' : '\n    實際=' + JSON.stringify(got) + '\n    應該=' + JSON.stringify(want))); };
const N = Number(process.env.WK_NIGHT_N || 1500);
let seed = Number(process.env.WK_NIGHT_SEED || 20270102);
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)], ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const D = '2027-01-05', D0 = T(D + 'T00:00:00'), M = 60000, PEND = 'pending_device_approval';
const hm = (m) => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const mn = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);

function engine(old) {
  const m = make({ now: T('2027-01-07T12:00:00'), self: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' }] } });
  if (old) strip.revert(m.sb);
  const S = m.self.sh, sb = m.sb, head = {};
  ['events', 'approved', 'leave'].forEach((k) => { head[k] = S[k].values[0].slice(); });
  sb.console = { log() {}, warn() {}, error() {}, info() {} };
  let reads = 0, raw = sb.reqRows_; sb.reqRows_ = function () { reads++; return raw.apply(this, arguments); };
  const keep = ['roster', 'events', 'managers', 'approved', 'notices', 'leave'], set = (k, rows) => { S[k].values.length = 0; S[k].values.push(...rows.map((r) => r.slice())); };
  const X = {
    m, sb, S, reads: () => { const n = reads; reads = 0; return n; },
    brk(b) { require('vm').runInContext('REQ_PEER_MEMO_ = {}; CONFIG.NO_PUNCH_BREAK_START = ' + JSON.stringify(b ? b[0] : '') + '; CONFIG.NO_PUNCH_BREAK_END = ' + JSON.stringify(b ? b[1] : '') + ';', sb); },
    reset(b) { ['events', 'approved', 'leave'].forEach((k) => set(k, [head[k]])); Object.keys(S).forEach((k) => { if (keep.indexOf(k) < 0) delete S[k]; }); Object.keys(m.cache).forEach((k) => delete m.cache[k]); X.brk(b); },
    /* 整包資料照抄另一個沙盒（給改動前的程式算同一晚） */
    copy(Y, b) { X.reset(b); ['events', 'approved', 'leave'].forEach((k) => set(k, Y.S[k].values)); if (Y.S.requests) { if (!S.requests) sb.reqSheet_(sb.getSS(), true); set('requests', Y.S.requests.values); } },
    card(t, type, st) { const r = [iso(t), 'E01', type, 24.78, 121.01, 5, true, 'D1', true, st || 'ok', 10]; S.events.values.push(r); return r; },
    submit(b) { m.advance(61000); const r = sb.handleReqSubmit_(Object.assign({ id_token: 'TOK_U1', reason: '測試', date: D, kind: 'miss' }, b)); return r.ok ? r.request.id : null; },
    decide(id, ok) { m.advance(61000); return sb.handleMgrReqDecide_({ mgr_key: 'AK', acting_name: '店長甲', id, decision: ok ? 'approve' : 'reject', reason: '測' }).ok === true; },
    void(id) { m.advance(61000); return sb.handleMgrReqVoid_({ mgr_key: 'AK', acting_name: '店長甲', id, reason: '測' }).ok === true; },
    hand(id, o) { const v = S.requests.values, h = v[0], r = v.filter((x) => x[h.indexOf('id')] === id)[0]; Object.keys(o).forEach((k) => { r[h.indexOf(k)] = o[k]; }); },
    approve(ps) { m.advance(61000); return sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '店長甲', date: D, emp_id: 'E01', sched_day: 'W', periods: ps, sched_spans: ps, diff_reason: '測試' }); },
    hits() {      // 現在的打卡表＋申請表：這天是不是靠已核准休息單成立的按錯日
      const ev = sb.readSheetAsObjects(S.events).rows.map((e) => { e.ts = sb.normCellTs(e.ts); return e; });
      const ok = S.requests ? sb.reqRowsRaw_(sb.getSS()).filter((r) => r.emp_id === 'E01' && r.date === D && r.status === 'approved') : [];
      return sb.reqWrongKeySegHits_(sb.reqDaySegs_(ev, 'E01', D), ok, D).map((h) => [h.out, h.wrong, h.next].join());
    },
    /* 現在的打卡與單據，當成沒有未入帳的卡時的狀態（「打卡未入帳」會蓋住忘刷，比多寫時要看蓋住前的） */
    clean(ps) {
      const ev = sb.readSheetAsObjects(S.events).rows.map((e) => { e.ts = sb.normCellTs(e.ts); return e; }), ok = S.requests ? sb.reqRowsRaw_(sb.getSS()) : [];
      const pm = ps.map((p) => ({ start: p.start, end: p.end, startMs: T(D + 'T' + p.start + ':00'), endMs: T(D + 'T' + p.end + ':00') }));
      return sb.computeApprovalStatus(pm, sb.reqWrongKeyStatusSegs_(sb.reqDaySegs_(ev, 'E01', D), ok, 'E01', D, pm), false, false, sb.noPunchBreakWindow(D), false, false);
    },
    night(d) { m.setNow(d + 'T05:00:00'); return sb.recheckPendingApprovalStatuses(); },
    rows() { return S.approved.values.length - 1; },
    st() { const v = S.approved.values; return v.length > 1 ? String(v[v.length - 1][5]) : null; },
  };
  return X;
}
const NEW = engine(false), OLD = engine(true);
const bad = (s) => (String(s).match(/遲到\d+分|早退\d+分|忘刷卡|無打卡/g) || []).length;
/* 核定時段：上班到下班、扣掉休息、扣掉不打卡的休息帶，起訖收到半小時 */
function periods(a, out, back, z, brk) {
  let ps = [[a, out], [back, z]];
  if (brk) { const b0 = mn(brk[0]), b1 = mn(brk[1]); ps = [].concat(...ps.map(([x, y]) => [[x, Math.min(y, b0)], [Math.max(x, b1), y]])); }
  return ps.map(([x, y]) => [Math.ceil(x / 30) * 30, Math.floor(y / 30) * 30]).filter(([x, y]) => y > x).map(([x, y]) => ({ start: hm(x), end: hm(y) }));
}

console.log('\n════ 固定案例 ════');
/* 一天：打卡、休息單、核定時段 → 核定 → 1/6 重算 → 核定後的事 → 1/7 重算 */
function fixed(cards, slip, ps, brk, after, appr, before) {
  NEW.reset(brk); cards.forEach(([h, t]) => NEW.card(T(D + 'T' + h + ':10'), t)); if (before) before(NEW);
  NEW.m.setNow(D + 'T' + (appr || '20:47') + ':00'); const id = NEW.submit({ miss_type: 'break', end: slip[0], start: slip[1] }), ok = id && NEW.decide(id, true);
  const a = NEW.approve(ps.map((p) => ({ start: p.split('-')[0], end: p.split('-')[1] }))), wk = NEW.hits().length, n1 = NEW.night('2027-01-06'), s1 = NEW.st();
  after(NEW, id); const rows = NEW.rows(), n2 = NEW.night('2027-01-07');
  return [ok && a.ok, wk, s1, NEW.st(), n2.wrong_key_changed || 0, NEW.rows() - rows, n1.wrong_key_changed || 0];
}
{
  const WK = [['10:29', 'in'], ['16:00', 'out'], ['20:44', 'out']], PS = ['10:30-14:00', '16:00-17:00', '18:00-20:30'], B = ['17:00', '18:00'], F2 = '第二段上班忘刷卡';
  const at = (h, d) => T((d || D) + 'T' + h + ':30'), stays = [true, 1, F2, F2, 1, 0, 0];
  check('W01', '起因：21:26 又多一張上班 → 原狀態不動、在名單裡', fixed(WK, ['14:12', '15:49'], PS, B, (x) => x.card(at('21:26'), 'in')), stays);
  check('W02', '同上，那張還在待核准', fixed(WK, ['14:12', '15:49'], PS, B, (x) => x.card(at('21:26'), 'in', PEND)), stays);
  check('W03', '回來 16:00＝按錯那張', fixed(WK, ['14:12', '16:00'], PS, B, (x) => x.card(at('21:26'), 'in')), stays);
  check('W04', '回來 16:10 晚於按錯那張', fixed(WK, ['14:12', '16:10'], ['10:30-14:00', '16:30-17:00', '18:00-20:30'], B, (x) => x.card(at('21:26'), 'in')), stays);
  check('W05', '沒有休息帶', fixed(WK, ['14:12', '15:49'], ['10:30-14:00', '16:00-20:30'], null, (x) => x.card(at('21:26'), 'in')), stays);
  check('W06', '按錯那張後來被改成不算', fixed(WK, ['14:12', '15:49'], PS, B, (x) => { x.S.events.values[2][9] = 'rejected_manual'; }), stays);
  check('W07', '最後那張後來被改成不算', fixed(WK, ['14:12', '15:49'], PS, B, (x) => { x.S.events.values[3][9] = 'rejected_manual'; }), stays);
  check('W08', '核定前就按的上班卡（16:20）核定後才補進來', fixed(WK, ['14:12', '15:49'], PS, B, (x) => x.card(at('16:20'), 'in')), stays);
  check('W09', '休息單在表上被改成退回（沒有理由），又多一張上班', fixed(WK, ['14:12', '15:49'], PS, B, (x, id) => { x.hand(id, { status: 'rejected' }); x.card(at('21:26'), 'in'); }), stays);
  check('W10', '休息單被改成退回、決定時間在核定之後', fixed(WK, ['14:12', '15:49'], PS, B, (x, id) => { x.hand(id, { status: 'rejected', decided_at: '2027-01-06T10:00:00+08:00', reject_reason: '測' }); x.card(at('21:26'), 'in'); }), stays);
  check('W11', '沒有變動：照算、不進名單', fixed(WK, ['14:12', '15:49'], PS, B, () => {}), [true, 1, F2, F2, 0, 0, 0]);
  const v = fixed(WK, ['14:12', '15:49'], PS, B, (x, id) => { x.m.setNow('2027-01-06T10:00:00'); x.void(id); });
  check('W12', '休息單照流程作廢：核定照樣打回（核定列搬走），重算沒有東西好算、不進名單', [v.slice(0, 5), NEW.rows(), NEW.S.approved_revoked.values.length - 1], [[true, 1, F2, null, 0], 0, 1]);
  // 一般休息單的日子，16:00 那張核定時就被擋、沒算；20:44 那張後來被改成不算：反推時不可以把 16:00 當成「當時是成功的」→ 照改動前算、不進名單
  let w15; const f15 = fixed([['10:29', 'in'], ['20:44', 'out']], ['14:12', '15:49'], PS, B, (x) => { x.S.events.values[2][9] = 'rejected_manual'; OLD.copy(x, B); OLD.night('2027-01-07'); w15 = OLD.st(); },
    null, (x) => x.card(at('16:00'), 'out', 'rejected_out_of_range'));
  check('W15', '不是按錯日、有一張被擋的下班卡：重算跟改動前一樣（' + w15 + '）、不在名單', [f15[0], f15[1], f15[3] === w15 && w15 !== f15[2], f15[4]], [true, 0, true, 0]);
  // 申請表讀取次數：一晚最多一次；沒有「連兩張下班」的日子一次都不讀
  NEW.reads(); fixed(WK, ['14:12', '15:49'], PS, B, (x) => x.card(at('21:26'), 'in')); NEW.reads(); NEW.night('2027-01-07'); check('W13', '那種日子一晚讀申請表 1 次', NEW.reads(), 1);
  NEW.reset(null); [['10:29', 'in'], ['20:44', 'out']].forEach(([h, t]) => NEW.card(T(D + 'T' + h + ':10'), t)); NEW.S.approved.values.push([D, 'E01', '測試一', '10:30-14:00,16:00-20:30', 8, '第二段上班忘刷卡', '店長甲', D + 'T21:00:00+08:00', '', '']);
  NEW.reads(); const nr = NEW.night('2027-01-07'); check('W14', '不是那種日子：不讀申請表、照算', [NEW.reads(), nr.wrong_key_changed || 0], [0, 0]);
}

console.log('\n════ 隨機：核定之後又發生的事 ════');
const cnt = { n: 0, 核定得過: 0, 按錯日: 0, 晚: 0, 該保留: 0, 有名單: 0, 仍成立: 0, 換一張仍成立: 0, 不是: 0, 後來才是: 0, 打回: 0, 早於: 0, 等於: 0, 晚於: 0, 有休息帶: 0, 改過核定前的卡: 0, 刪過整列: 0, 改超過三張: 0 }, ops = {};
const V = {}; ['改了', '沒列', '沒列但狀態本來就不變', '多寫', '跟改動前不同', '不是卻列了', '不是卻列了（改過核定前的卡）', '打回的又被寫回', '改超過三張：改了', '改超過三張：多寫'].forEach((k) => { V[k] = []; }); const put = (k, x) => { V[k].n = (V[k].n || 0) + 1; if (V[k].length < 50) V[k].push(x); };
function one(i) {
  const brk = pick([null, null, ['12:00', '13:00'], ['14:00', '15:00'], ['17:00', '18:00'], 'r', 'r']), A = ri(420, 960), B = A + ri(60, 300), C = B + ri(30, 240), Z = Math.min(C + ri(45, 330), 1439);
  const band = brk === 'r' ? (() => { const a = pick([ri(300, 1290), C + ri(-60, 60), B + ri(-60, 60)]); return a > 0 && a < 1380 ? [hm(a), hm(a + ri(15, 59))] : null; })() : brk;
  if (Z - C < 20) return;
  NEW.reset(band); const at = (m) => D0 + m * M + ri(0, 59) * 1000, x = NEW;
  const W = C + pick([0, 0, ri(-15, -1), ri(-15, -1), ri(1, 15), ri(1, 15), ri(-40, 40)]), kind = pick(['wk', 'wk', 'wk', 'wk', 'wk', 'wk', 'full', 'long', 'noIn', 'pend', 'late', 'rand', 'rej']);
  const cards = { wk: [[A, 'in'], [W, 'out'], [Z, 'out']], full: [[A, 'in'], [B, 'out'], [C, 'in'], [Z, 'out']], long: [[A, 'in'], [Z, 'out']], noIn: [[A, 'in'], [B, 'out'], [Z, 'out']],
    pend: [[A, 'in'], [W, 'out'], [Z, 'out'], [pick([W + 12, Z + 12]), pick(['in', 'out']), PEND]], late: [[A + ri(1, 90), 'in'], [W, 'out'], [Z, 'out']], rand: [[A, 'in'], [W, pick(['in', 'out'])], [Z, pick(['in', 'out'])]],
    rej: [[A, 'in'], [W, 'out'], [pick([B, C]), 'out', 'rejected_out_of_range'], [Z, 'out']] }[kind];
  cards.sort((p, q) => p[0] - q[0]).forEach(([m, t, st]) => x.card(at(m), t, st));
  const t0 = D0 + (Math.max(...cards.map((c) => c[0])) + 2) * M; x.m.setNow(t0); const ids = [];
  const sub = (b, op) => { const id = x.submit(b); if (id && op !== null) x.decide(id, op); if (id) ids.push(id); return id; };
  if (kind !== 'full' || rnd() < 0.2) sub({ miss_type: 'break', end: hm(B), start: hm(C) }, rnd() < 0.95);
  if (rnd() < 0.25) sub({ miss_type: 'in', start: hm(C) }, rnd() < 0.9);
  if (rnd() < 0.5) { x.m.setNow('2027-01-06T01:30:00'); }      // 一半當天下班就核定、一半隔天凌晨
  let ps = periods(cards[0][0], B, C, Z, band), a = x.approve(ps); cnt.n++;
  if (!a.ok) a = x.approve(ps = periods(cards[0][0], B, C, Z, null)); if (!a.ok) a = x.approve(ps = [{ start: hm(Math.ceil(A / 30) * 30), end: hm(Math.floor(Z / 30) * 30) }]);
  if (!a.ok) return; cnt.核定得過++;
  const was = x.hits(), st0 = x.st(), base = Math.max(bad(st0), bad(x.clean(ps))), cls = (r) => (r[9] === 'ok' ? 1 : r[9] === PEND ? 2 : 0), snap = {}; x.S.events.values.slice(1).forEach((r) => { snap[r[0] + r[2]] = cls(r); });
  const apprMs = Date.parse(x.S.approved.values[1][7]);
  if (was.length) { cnt.按錯日++; cnt[W > C ? '早於' : W === C ? '等於' : '晚於']++; if (band) cnt.有休息帶++; }
  const good = () => { const v = x.S.requests ? x.S.requests.values : [[]], h = v[0]; return v.slice(1).filter((r) => r[h.indexOf('status')] === 'approved').map((r) => r[h.indexOf('id')]); };      // 現在已核准的單
  const log = []; let lost = false;
  for (const d of ['2027-01-06', '2027-01-07', '2027-01-08']) {
    if (d !== '2027-01-06' || rnd() < 0.7) for (let k = pick([1, 1, 1, 2, 2, 3]); k > 0; k--) {
      const ev = x.S.events.values.slice(1), live = ev.filter((r) => r[9] === 'ok'), wait = ev.filter((r) => r[9] === PEND), op = pick(['多上班', '多上班', '多下班', '待核准卡', '舊卡晚到', '核准手機', '拒絕手機', '卡作廢', '卡作廢', '單退回', '單作廢', '別張單', '整列刪掉']);
      const aft = () => { const lo = Math.max(Z, Math.ceil((apprMs - D0) / M)) + 1; return at(pick([ri(lo, lo + 60), ri(lo, lo + 300)])); };
      x.m.setNow(Math.max(apprMs + 20 * 3600000 * (d > '2027-01-06' ? 1 : 0), apprMs + 60000)); let did = op;
      if (op === '多上班' || op === '多下班') x.card(aft(), op === '多上班' ? 'in' : 'out');
      else if (op === '待核准卡') x.card(rnd() < 0.7 ? aft() : at(ri(A, Z)), pick(['in', 'out']), PEND);
      else if (op === '舊卡晚到') { const v = at(pick([ri(A, Z), W + ri(1, 15), Z + 1])), type = pick(['in', 'out']); if (!ev.some((r) => r[0] === iso(v))) x.card(v, type); else did = null; }
      else if ((op === '核准手機' || op === '拒絕手機') && wait.length) pick(wait)[9] = op === '核准手機' ? 'ok' : 'rejected_device';
      else if (op === '卡作廢' && live.length) pick(live)[9] = pick(['rejected_manual', 'rejected_duplicate', 'rejected_device', 'void']);
      else if (op === '整列刪掉' && live.length && rnd() < 0.3) { const r = pick(live); x.S.events.values.splice(x.S.events.values.indexOf(r), 1); lost = true; }
      else if (op === '單退回' && good().length) x.hand(pick(good()), rnd() < 0.5 ? { status: 'rejected' } : { status: 'rejected', reject_reason: '測', decided_at: iso(apprMs + 3600000) });
      else if (op === '單作廢' && good().length && rnd() < 0.3) x.void(pick(good()));
      else if (op === '別張單') { const nid = x.submit(pick([{ miss_type: 'in', start: hm(C) }, { miss_type: 'out', end: hm(Z + 20) }, { kind: 'ot', start: hm(Z), end: hm(Z + 60) }, { miss_type: 'break', end: hm(B + 5), start: hm(C + 5) }])); if (nid) { x.decide(nid, rnd() < 0.8); ids.push(nid); } }
      else did = null;
      if (did) { ops[did] = (ops[did] || 0) + 1; log.push(d.slice(-1) + did); }
    }
    if (x.rows() === 0) { cnt.打回++; const r = x.night(d); if (r.wrong_key_changed || x.rows()) put('打回的又被寫回', [i]); return; }      // 打回的核定沒有被擋、也不會被重算寫回來
    const before = x.st(), now = x.hits(), rows = x.rows();
    OLD.copy(x, band); const r = x.night(d), after = x.st(), listed = (r.wrong_key_changed_list || []).length === 1, ro = OLD.night(d), old = OLD.st();
    // 核定以前的卡，後來補進來的、狀態變過的有幾張（打卡表看不出什麼時候變的，程式只能反推；整列刪掉的連反推都沒有線索）
    const moved = x.S.events.values.slice(1).filter((e) => Date.parse(e[0]) <= apprMs && snap[e[0] + e[2]] !== cls(e)).length;
    cnt.晚++; if (moved) cnt.改過核定前的卡++; if (lost) { cnt.刪過整列++; continue; } const far = moved > 3; if (far) cnt.改超過三張++;
    const say = [i, d, kind, [A, B, C, W, Z].map(hm).join(), '帶' + (band || '無'), ps.map((p) => p.start + '-' + p.end).join(), log.join(), before, '→', after, '改動前', old, '名單', r.wrong_key_changed || 0];
    const seen = /忘刷卡|無打卡|未入帳|少刷|上班中/.test(before), more = bad(after) > Math.max(base, bad(before));      // seen：每天重算只看這幾種狀態
    if (was.length) {
      if (!now.length) {
        cnt.該保留++; if (listed) cnt.有名單++;
        if (after !== before || x.rows() !== rows) put(far ? '改超過三張：改了' : '改了', say);
        if (seen && !listed && !far) put(moved && old === before ? '沒列但狀態本來就不變' : '沒列', say);
      } else cnt[was.every((k) => now.indexOf(k) >= 0) ? '仍成立' : '換一張仍成立']++;
      if (more) put(far ? '改超過三張：多寫' : '多寫', say);
    } else if (now.length) cnt.後來才是++;
    else { cnt.不是++; if (listed) put(moved ? '不是卻列了（改過核定前的卡）' : '不是卻列了', say); else if (after !== old || r.fixed !== ro.fixed) put('跟改動前不同', say); }
  }
}
const seed0 = seed;
for (let i = 0; i < N; i++) one(i);
console.log('  ' + JSON.stringify(cnt) + '\n  發生的事 ' + JSON.stringify(ops));
Object.keys(V).forEach((k) => console.log('  ' + k + ' ' + (V[k].n || 0) + V[k].slice(0, Number(process.env.WK_NIGHT_SHOW || 2)).map((x) => '\n    ' + JSON.stringify(x)).join('')));
const none = (ks) => ks.map((k) => V[k].n || 0);
check('R1', '該保留的：原狀態都沒動、都在名單裡（核定前的卡改超過三張、整列刪掉的另計）', none(['改了', '沒列']), [0, 0]);
check('R2', '按錯日：沒有多寫遲到、早退、忘刷', none(['多寫']), [0]);
check('R3', '不是按錯日：跟改動前逐字相同、不在名單', none(['跟改動前不同', '不是卻列了']), [0, 0]);
check('R4', '單子作廢打回的核定：照樣打回，不被擋、不被重算寫回來', none(['打回的又被寫回']), [0]);
if (N >= 1000) check('R5', '每一類都有跑到', ['該保留', '仍成立', '不是', '打回', '早於', '等於', '晚於', '有休息帶', '改過核定前的卡'].filter((k) => cnt[k] < N / 100).concat(Object.keys(ops).length < 11 ? ['發生的事不到 11 種'] : []), []);
console.log('\n── 小計：相符 ' + pass + '、不符 ' + fail + ' ──');
process.exit(fail ? 1 : 0);
