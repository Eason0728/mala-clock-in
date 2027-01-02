/* 上午整段沒到改算遲到：前後端一致性對照（2026-11-26 第四輪起；Codex 第二輪兩個擋項、驗收員第五輪加驗的固定防線）。
 *
 * 流程：同一組輸入 → 營運系統 core-calc.js 算預填（這一版 NEW／改動前凍結副本 OLD）→ 照預填送打卡端只檢查（這一版／改動前 f21cc25）。
 * 斷言：
 *   (a) 這一版的預填送這一版打卡端被擋，而主線（OLD 預填送 f21cc25）不擋 → 不行；例外：主管填的遲到比系統少（第 4 題「填得比系統少，免掉的那段要有單」）、
 *       班表本身超過 8 小時要加班單（第 8 題照現行，見 progress.md 第五輪）。
 *   (b) 打卡端有套新規則、而且過了、主管沒填遲到 → 卡片顯示的遲到分鐘（預填 late）＝打卡端狀態的遲到分鐘。
 *   (c) 打卡端沒套新規則 → 這一版預填跟改動前預填逐字相同。
 * 2026-11-26 第八輪（Codex 第四輪擋項 1：舊對照前後端共用同一個「現在」所以抓不到）：每組可帶 openAt＝卡片開啟時刻（營運系統算預填用），
 *   打卡端在 openAt 先檢查一次、再在 now（送出時刻）檢查；(b) 用開卡時的卡片比送出時寫進去的。
 * 2026-11-27 第九輪（第八輪加驗：16 小時界線 138 組）：「還沒下班」改成不看時間（Requests.gs reqLateLeadOpen_／core-calc.js clockOpen），
 *   第八輪准許的「16 小時界線」拿掉——開卡與送出間隔拉到跨 16 小時、跨日，(b) 一律要 0，沒有例外類別（XCb16 移除）。
 * 輸入：休息帶（央廚 12–13、總部 14–15）× 日期（生效日後兩天、生效日前一天）× 班表三種寫法（一段休 60、一段沒填休息、兩段）
 *   × 打卡樣態 × 單據（無、補上班、補下班、補中間休息、兩張、上午整段假／部分假／開頭假、下午部分假、上午出差、整天出差、下午出差、補上班＋部分假、加班）
 *   × 主管遲到欄（空白、0、比系統少、比系統多）；另加亂數：LATE_XCHECK_SEEDS（逗號分隔，預設 5 個）× LATE_XCHECK_N（每個種子幾組，預設 15000）。
 * 營運系統那份程式：有設 STOREOPS_ROOT（mala-store-ops 同一分支的資料夾）就讀那裡；沒設就用本 repo 的凍結副本 fixtures/storeops-core-calc.js
 *   （＋改動前 fixtures/storeops-core-calc-before.mjs）。凍結副本的 sha256 釘在下面，mala-store-ops test/server/late-lead.test.js 釘同一個值：
 *   營運系統改了 core-calc.js 沒同步過來，那邊就紅（預設 npm test 就會跑到）。
 * 打卡端改動前的版本用 git show（LATE_LEAD_BASE，預設 f21cc25）。只用假資料，不連網路。 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { execFileSync, spawn } = require('child_process');
const { check, show, done, ROOT, T } = require('./helpers/gs-sandbox');

const FROZEN_SHA = '765f01c04cb139891b4927f96c5c1d66dc3ecfbdb527fbc000bbcdbc06870882';      // fixtures/storeops-core-calc.js（＝mala-store-ops web/modules/duty/core-calc.js）
const SO = process.env.STOREOPS_ROOT;
const newPath = SO ? path.join(SO, 'web', 'modules', 'duty', 'core-calc.js') : path.join(__dirname, 'fixtures', 'storeops-core-calc.js');
const oldPath = SO ? path.join(SO, 'test', 'fixtures', 'core-calc-before-latelead.mjs') : path.join(__dirname, 'fixtures', 'storeops-core-calc-before.mjs');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
check('XC00', '營運系統 core-calc.js 凍結副本的 sha256 ＝釘住的值（mala-store-ops 那邊釘同一個；改了前端要同步副本並一起改兩邊）' + (SO ? '；這次另外讀 STOREOPS_ROOT，副本也要跟它相同' : ''),
  [sha(path.join(__dirname, 'fixtures', 'storeops-core-calc.js')), SO ? sha(newPath) : FROZEN_SHA], [FROZEN_SHA, FROZEN_SHA]);
const NEW = require(newPath);
const OLD = require(oldPath);
const BASE = process.env.LATE_LEAD_BASE || 'f21cc25';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'late-xcheck-base-'));
fs.cpSync(path.join(ROOT, 'apps-script'), path.join(base, 'apps-script'), { recursive: true });
['Code.gs', 'Requests.gs'].forEach((f) => fs.writeFileSync(path.join(base, 'apps-script', f), execFileSync('git', ['-C', ROOT, 'show', BASE + ':apps-script/' + f])));

const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const toM = (x) => Number(String(x).slice(0, 2)) * 60 + Number(String(x).slice(3, 5));
const lateSum = (st) => String(st || '').split('、').reduce((a, n) => { const g = /^遲到(\d+)分/.exec(n); return a + (g ? Number(g[1]) : 0); }, 0);
const earlySum = (st) => String(st || '').split('、').reduce((x, n) => { const g = /^早退(\d+)分/.exec(n); return x + (g ? Number(g[1]) : 0); }, 0);
// 2027-01-02「休息回來時上班按錯成下班」的日子（照規則白話另外寫，不叫程式裡的判斷）：休息單（end 出去、start 回來）的回來時間離某段的下班卡 15 分以內，
//   緊接著又是一張孤單的下班卡、晚於回來時間；那段的上班卡（真的，或別張忘打卡單補的）早於出去；缺的上班卡沒有人用別的時間補；之後當天沒有別的真的上班卡；休息滿 30 分。
// 回「按對的那天」的三種寫法（不是這種日子＝null）：[四張卡都真的打、下班真的＋上班補單、只有頭尾兩張卡＋同一張休息單]；每一種都不再有按錯的卡
// 打卡端 mgr_day 給的打卡段：連兩張下班卡、後面那張缺上班卡的段帶 wk_ok（Code.gs wrongKeyMark_；這份對照沒有待核准的卡）
const marked = (P) => P.map((x, i) => (x && !x.in && x.out && i > 0 && P[i - 1] && P[i - 1].out ? Object.assign({}, x, { wk_ok: true }) : x));
function rightDays(c) {
  const miss = c.reqs.filter((r) => r.kind === 'miss'), P = c.punches;
  for (const b of miss.filter((r) => r.miss_type === 'break')) {
    const out = toM(b.end), back = toM(b.start);
    for (let i = 0; i + 1 < P.length; i++) {
      const p = P[i], q = P[i + 1];
      if (!p.out || q.in || !q.out || Math.abs(toM(p.out) - back) > 15 || !(out < toM(p.out)) || !(back < toM(q.out)) || P.slice(i + 2).some((x) => x.in)) continue;
      if (back - out - Math.max(0, Math.min(back, toM(c.brk.end)) - Math.max(out, toM(c.brk.start))) < 30) continue;      // 扣掉不打卡的休息帶要滿 30 分
      const ins = p.in ? [toM(p.in)] : miss.filter((r) => r !== b && r.miss_type !== 'out').map((r) => toM(r.start));
      if (!ins.some((t) => t < out)) continue;
      const fills = miss.filter((r) => r.miss_type === 'in' || r.miss_type === 'both').filter((r) => toM(r.start) > toM(p.out) && toM(r.start) < toM(q.out));
      if (fills.some((r) => toM(r.start) !== back)) continue;
      const rest = c.reqs.filter((r) => r !== b), put = (...x) => marked(P.slice(0, i).concat(x, P.slice(i + 2)).map((y) => ({ in: y.in, out: y.out })));
      return [{ punches: put({ in: p.in, out: b.end }, { in: b.start, out: q.out }), reqs: rest.filter((r) => !(r.miss_type === 'in' && toM(r.start) === back)) },
        { punches: put({ in: p.in, out: b.end }, { in: null, out: q.out }), reqs: rest.filter((r) => !(r.miss_type === 'in' && toM(r.start) === back)).concat([MI(back)]) },
        { punches: put({ in: p.in, out: q.out }), reqs: c.reqs }].map((x) => Object.assign({}, c, x));
    }
  }
  return null;
}
const wrongKeyDay = (c) => rightDays(c) !== null;
const notMore = (x, y) => earlySum(x) <= earlySum(y) && lateSum(x) <= lateSum(y);
const ps = (r) => (r ? r.periods.map((p) => p.start + '-' + p.end).join(',') : '');
const L = (a, b, t) => ({ kind: 'leave', leave_type: t || '事假', start: hm(a), end: hm(b), hours: Math.round((b - a) / 60 * 100) / 100 });
const TRIP = (a, b) => ({ kind: 'trip', start: hm(a), end: hm(b), hours: Math.round((b - a) / 60 * 100) / 100 });
const MI = (a) => ({ kind: 'miss', miss_type: 'in', start: hm(a), end: '' }), MO = (b) => ({ kind: 'miss', miss_type: 'out', start: '', end: hm(b) });
const MB = (a, b) => ({ kind: 'miss', miss_type: 'both', start: hm(a), end: hm(b) });
const MBRK = (out, back) => ({ kind: 'miss', miss_type: 'break', start: hm(back), end: hm(out) });      // 中間休息沒打卡：end＝出去、start＝回來

function scen(brk, date, planKind, S, E, punches, reqs, lateKind, tag, now, openAt) {
  const [bs, be] = brk;
  const plan = planKind === 'one' ? [{ start: hm(S), end: hm(E), break_min: 60 }] : planKind === 'one0' ? [{ start: hm(S), end: hm(E) }] : [{ start: hm(S), end: hm(bs) }, { start: hm(be), end: hm(E) }];
  return { tag, now: now || '2026-12-20T10:00:00', openAt: openAt || null, brk: { start: hm(bs), end: hm(be) }, date, plan, punches: marked(punches.map(([a, b]) => ({ in: a == null ? null : hm(a), out: b == null ? null : hm(b) }))), reqs, lateKind };
}
const list = [];
// 格點
for (const brk of [[720, 780], [840, 900]]) {
  const [bs, be] = brk, S = bs === 720 ? 480 : 540, E = S + 540;      // 一天 8 小時（央廚 08–17、總部 09–18，各休 1 小時）
  const P = [['morning', [[S + 5, E]]], ['brkIn16', [[bs + 16, E]]], ['brkIn47', [[bs + 47, E]]], ['atBs', [[bs, E]]], ['atBe', [[be, E]]], ['late20', [[be + 20, E]]],
    ['brkSeg', [[bs + 16, bs + 27], [be, E]]], ['brkSegLate', [[bs + 16, bs + 27], [be + 20, E]]], ['brkSegEarlyBack', [[bs + 30, bs + 45], [be - 10, E]]], ['brkSegAtBs', [[bs, bs + 10], [be, E]]],
    ['brkSegLate16', [[bs + 27, bs + 42], [be + 16, E + 54]]], ['brkStraddleOnly', [[bs + 42, be + 13]]], ['brkStraddleLoneOut', [[bs + 42, be + 13], [null, E + 97]]],
    ['brkFullThenBack11', [[bs + 30, bs + 45], [be + 11, E]]],      // Codex 第三輪：休息帶內完整一進一出、休息後 11 分回來（配下午假單緊接休息帶結束）
    ['brkFullToBe', [[bs + 30, be]]], ['brkFullToBeBack', [[bs + 30, be], [be + 5, E]]],             // 下班卡剛好等於休息帶結束（邊界）
    ['loneIn', [[bs + 47, null]]], ['loneOut', [[null, E]]], ['morningPart', [[S + 30, bs - 60], [be, E]]], ['straddle', [[bs + 50, be + 5], [be + 15, E]]]];
  const R = [['none', []], ['missIn', [MI(S)]], ['missOut', [MO(E)]], ['missBoth', [MB(S, bs)]], ['missTwo', [MI(S), MO(bs)]], ['missBreakAM', [MBRK(S + 120, S + 150)]], ['missBreakPM', [MBRK(be + 60, be + 90)]],
    ['leaveAM', [L(S, bs)]], ['leaveMid', [L(S + 120, S + 180)]], ['leaveHead', [L(S, S + 60)]], ['leavePM', [L(be + 30, E - 60)]], ['leaveAfterBrk', [L(be + 10, be + 70)]], ['leavePMend', [L(be + 48, E)]],
    ['tripAM', [TRIP(S, bs)]], ['tripDay', [TRIP(S, E)]], ['tripPM', [TRIP(be, E)]], ['missInLeave', [MI(S), L(S + 120, S + 180)]], ['ot', [{ kind: 'ot', start: hm(E), end: hm(E + 60), hours: 1 }]]];
  for (const date of ['2026-11-20', '2026-12-03', '2026-10-28'])
    for (const pk of ['one', 'one0', 'two'])
      for (const [pn, pu] of P) for (const [rn, rq] of R) for (const lk of ['', '0', 'less', 'more'])
        list.push(scen(brk, date, pk, S, E, pu, rq, lk, [hm(bs), date, pk, pn, rn, lk || 'blank'].join('|')));
}
// 第七輪：核定時刻落在上班中（當天最後一張是沒配對的上班卡；前後端用同一個「現在」）
for (const brk of [[720, 780], [840, 900]]) {
  const [bs, be] = brk, S = bs === 720 ? 480 : 540, E = S + 540;
  const W = [['wIn17', [[bs + 17, null]]], ['wIn47', [[bs + 47, null]]], ['wAtBe', [[be, null]]], ['wLate20', [[be + 20, null]]], ['wBrkSegBack11', [[bs + 30, bs + 45], [be + 11, null]]],
    ['wBrkSegBack0', [[bs + 16, bs + 27], [be, null]]], ['wMorning', [[S + 5, null]]], ['wStraddle', [[bs + 50, be + 5], [be + 15, null]]]];
  const R = [['none', []], ['missOut', [MO(E)]], ['missIn', [MI(S)]], ['leaveMid', [L(S + 120, S + 180)]], ['leaveAfterBrk', [L(be + 10, be + 70)]], ['tripPM', [TRIP(be, E)]], ['missBoth', [MB(S, bs)]]];
  for (const date of ['2026-11-20', '2026-12-03'])
    for (const pk of ['one', 'one0', 'two'])
      for (const [pn, pu] of W) {
        const lastIn = pu[pu.length - 1][0];
        for (const dt of [5, 23, 90, 300, 959, 961]) {      // 上班卡後幾分鐘核定（959／961＝16 小時前後）
          const t = lastIn + dt, d1 = t >= 1440 ? new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10) : date;
          const now = d1 + 'T' + hm(t % 1440) + ':30';      // 30 秒：避開剛好整分鐘
          for (const [rn, rq] of R) for (const lk of ['', 'more'])
            list.push(scen(brk, date, pk, S, E, pu, rq, lk, [hm(bs), date, pk, pn, '+' + dt, rn, lk || 'blank'].join('|'), now));
        }
      }
}
// 第八輪：卡片開啟時刻 ≠ 送出時刻（Codex 第四輪擋項 1）。開卡在上班卡後 dt 分、送出再晚 gap 分；含跨過其餘段開頭（12:17 上班、12:57 開、13:07 送）、
//   第九輪加：跨 16 小時（955／958＋gap）、跨日（gap 600／1440／2000）、開卡已過 16 小時（1000）、中間休息沒打卡單（第八輪加驗那 5 組的另一類）
const addMin = (date, t) => { const d1 = new Date(Date.parse(date + 'T00:00:00Z') + 86400000 * Math.floor(t / 1440)).toISOString().slice(0, 10); return d1 + 'T' + hm(((t % 1440) + 1440) % 1440) + ':30'; };
for (const brk of [[720, 780], [840, 900]]) {
  const [bs, be] = brk, S = bs === 720 ? 480 : 540, E = S + 540;
  const W = [['wIn01', [[bs + 1, null]]], ['wIn17', [[bs + 17, null]]], ['wIn45', [[bs + 45, null]]], ['wIn59', [[be - 1, null]]], ['wAtBe', [[be, null]]], ['wLate20', [[be + 20, null]]],
    ['wBrkSegBack11', [[bs + 30, bs + 45], [be + 11, null]]], ['wMorning', [[S + 5, null]]]];
  const R = [['none', []], ['missOut', [MO(E)]], ['leaveAfterBrk', [L(be + 10, be + 70)]], ['missBoth', [MB(S, bs)]], ['missBrkPM', [MBRK(be + 60, be + 90)]], ['missOutLeave', [MO(E), L(be + 10, be + 70)]],
    // 第十輪：「還沒下班」定義的各種單據組合（共用案例檔 late-lead-open-cases-v1.json 同一套）：上班＋下班兩種順序、下班早於上班卡、兩張下班、整段蓋住上班卡、驗收員 r9 那型（上班＋事假＋下班）
    ['missIn+Out', [MI(be + 83), MO(E)]], ['missOut+In', [MO(E), MI(be + 83)]], ['missOutEarly', [MO(S + 60)]], ['missTwoOut', [MO(E), MO(E)]],
    ['missBothCover', [MB(bs - 60, E)]], ['missIn+Leave+Out', [MI(be + 83), L(be + 15, be + 121), MO(E)]]];
  for (const date of ['2026-12-03'])
    for (const pk of ['one', 'two'])
      for (const [pn, pu] of W) {
        const lastIn = pu[pu.length - 1][0];
        for (const dt of [1, 20, 40, 58, 300, 955, 958, 1000]) for (const gap of [1, 3, 10, 60, 240, 600, 1440, 2000]) {
          const o = lastIn + dt, t = o + gap;
          for (const [rn, rq] of R) list.push(scen(brk, date, pk, S, E, pu, rq, '', [hm(bs), date, pk, pn, 'open+' + dt, 'gap' + gap, rn].join('|'), addMin(date, t), addMin(date, o)));
        }
      }
}
// 第十輪：驗收員第九輪加驗的兩組 I2（逐字照重現檔）
list.push(Object.assign(scen([840, 900], '2026-11-30', 'one', 540, 1140, [[845, null]], [MI(983), L(915, 1021, '事假'), MO(1140)], '', 'v9:repro-i2-a', '2026-11-30T14:46:56', '2026-11-30T14:18:44')));
list.push(Object.assign(scen([840, 900], '2026-11-01', 'one0', 540, 1020, [[886, null]], [MO(1020), L(958, 990, '事假'), MO(1020)], '', 'v9:repro-i2-b', '2026-11-01T14:57:30', '2026-11-01T14:47:00')));
const nGrid = list.length;
// 亂數（多個種子）
const SEEDS = String(process.env.LATE_XCHECK_SEEDS || '20261127,11,22,33,44,55,66,77,88,99').split(',').map(Number).filter((x) => x);
const NPER = Number(process.env.LATE_XCHECK_N || 15000);
for (const sd of SEEDS) {
  let seed = sd;
  const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)], ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  for (let i = 0; i < NPER; i++) {
    const brk = pick([[720, 780], [840, 900]]), [bs, be] = brk, S = pick([420, 480, 540, 600].filter((x) => x < bs - 60)), E = pick([S + 540, S + 540, be + pick([180, 240, 300])]);
    const segs = []; let cur = rnd() < 0.7 ? ri(bs - 20, be + 90) : ri(S - 30, bs - 1);
    for (let k = 0, n = pick([1, 1, 2, 2, 3]); k < n && cur < E + 60; k++) { const a = cur, b = Math.min(1410, a + pick([ri(5, 40), ri(60, 400)])), r = rnd(); segs.push(r < 0.1 ? [null, b] : r < 0.2 ? [a, null] : [a, b]); cur = b + ri(3, 60); }
    // 單張上班卡後面緊接單張下班卡，打卡端（dayPunchSegments）會配成一段——營運系統拿到的打卡段也是配好的，這裡照樣先配好
    for (let k = 0; k + 1 < segs.length; k++) if (segs[k][1] == null && segs[k + 1][0] == null) segs.splice(k, 2, [segs[k][0], segs[k + 1][1]]);
    const rq = [];
    for (let k = 0, n = pick([0, 1, 1, 1, 2]); k < n; k++) {
      const q = rnd();
      if (q < 0.12) rq.push(MI(pick([S, S + 30])));
      else if (q < 0.2) rq.push(MO(pick([bs, E])));
      else if (q < 0.27) rq.push(MB(S, bs));
      else if (q < 0.33) { const o = ri(S + 30, E - 60); rq.push(MBRK(o, o + pick([20, 30, 60]))); }
      else if (q < 0.48) { const a = ri(S, E - 30); rq.push(L(a, Math.min(E, a + pick([30, 60, 120, 132])))); }
      else if (q < 0.53) rq.push(TRIP(S, pick([bs, S + 60])));
      else if (q < 0.57) rq.push(TRIP(S, E));
      else if (q < 0.61) rq.push(TRIP(be, E));
      else if (q < 0.68) rq.push({ kind: 'ot', start: hm(E), end: hm(E + 60), hours: 1 });
    }
    const date = pick(['2026-11-20', '2026-12-03', '2026-10-28']);
    let now, openAt = null;
    if (rnd() < 0.2 && segs.length) {      // 第七輪：約兩成核定時刻落在最後一張卡之後 0～18 小時（最後一張是沒配對的上班卡時＝上班中）
      const lastT = Math.max(...segs.map(([a, b]) => (b != null ? b : a))), t = lastT + ri(0, 1080);
      const d1 = t >= 1440 ? new Date(Date.parse(date + 'T00:00:00Z') + 86400000 * Math.floor(t / 1440)).toISOString().slice(0, 10) : date;
      const sec = String(ri(0, 59)).padStart(2, '0');
      now = d1 + 'T' + hm(t % 1440) + ':' + sec;
      // 第八輪：一半的組開卡比送出早 1～300 分，但不早於最後一張卡（卡片看到的打卡＝送出時的打卡；資料中途變了由版本檢查擋，不在這裡）
      if (rnd() < 0.5 && t > lastT) { const o = t - Math.min(t - lastT, pick([ri(1, 300), ri(300, 1500)])); openAt = addMin(date, o).slice(0, 17) + sec; }      // 第九輪：開卡最早到送出前 25 小時
    }
    list.push(scen(brk, date, pick(['one', 'one0', 'two']), S, E, segs, rq, pick(['', '', '', '0', 'less', 'more']), 's' + sd + ':' + i, now, openAt));
  }
}
function schedMin(c) { const bs = toM(c.brk.start), be = toM(c.brk.end); return c.plan.reduce((a, p) => a + toM(p.end) - toM(p.start) - Math.max(0, Math.min(toM(p.end), be) - Math.max(toM(p.start), bs)), 0); }

// 前端預填（這一版、改動前），再組打卡端要的輸入
const leavesOf = (reqs) => reqs.filter((r) => r.kind === 'leave' || r.kind === 'trip').map((r) => ({ type: r.kind === 'trip' ? '出差' : r.leave_type, hours: Number(r.hours) || 0 }));
const PREV = process.env.LATE_XCHECK_PREV ? require(process.env.LATE_XCHECK_PREV) : null, narrow = { prev: 0, gone: 0 };
const gate = { grid: { would: 0, gated: 0 }, rnd: { would: 0, gated: 0 } };      // 新規則會套的日子裡，被總閘擋回主線的有幾組
const thrown = [];      // 營運系統算預填丟例外（新版丟、改動前不丟＝新問題）
const prefill = (F, c) => { try { return F.corePeriods({ segs: c.punches.map((x) => Object.assign({ cross: false }, x)), plan: { work: true, segs: c.plan, date: c.date }, reqs: c.reqs.map((x) => Object.assign({}, x)), brk: c.brk, now: T(c.openAt || c.now) }); } catch (e) { return { throw: String(e && e.message || e).slice(0, 80) }; } };      // 卡片在開卡時刻算
const fe = list.map((c) => {
  const o = () => ({ segs: c.punches.map((x) => Object.assign({ cross: false }, x)), plan: { work: true, segs: c.plan, date: c.date }, reqs: c.reqs.map((x) => Object.assign({}, x)), brk: c.brk, now: T(c.openAt || c.now) });      // 第八輪：卡片在開卡時刻算
  const tryIt = (F) => { try { return F.corePeriods(o()); } catch (e) { return { throw: String(e && e.message || e).slice(0, 80) }; } };
  const n0 = tryIt(NEW), m0 = tryIt(OLD);
  if (n0 && n0.throw) thrown.push([c.tag, 'NEW: ' + n0.throw, m0 && m0.throw ? 'OLD 也丟: ' + m0.throw : 'OLD 正常']);
  const n = n0 && n0.throw ? null : n0, m = m0 && m0.throw ? null : m0;
  // 縮小範圍的量測（第六輪）：前一版（LATE_XCHECK_PREV）預填會套新規則的日子，這一版有幾組改回主線
  if (PREV && c.date >= NEW.LATE_LEAD_FROM && /^s\d/.test(c.tag)) {
    let p = null; try { p = PREV.corePeriods(o()); } catch (e) { p = null; }
    if (p && p.periods.length && PREV.lateLeadClock(p.periods, c.punches, c.brk, c.reqs, c.date)) { narrow.prev++; if (!(n && n.periods.length && NEW.lateLeadClock(n.periods, c.punches, c.brk, c.reqs, c.date))) narrow.gone++; }
  }
  // 閘擋回主線的量測：不開閘時新規則會套（預填拿去問 lateLeadClock 成立），開閘後卻照主線
  if (typeof NEW.lateLeadShapeOk === 'function' && c.date >= NEW.LATE_LEAD_FROM) {
    let g = null; try { g = NEW.corePeriods(Object.assign(o(), { lateLeadGate: false })); } catch (e) { g = null; }
    const would = !!(g && g.periods.length && NEW.lateLeadClock(g.periods, c.punches, c.brk, c.reqs, c.date));
    if (would) { const k = /^s\d/.test(c.tag) ? 'rnd' : 'grid'; gate[k].would++; if (!NEW.lateLeadShapeOk(c.punches, c.reqs, c.brk)) gate[k].gated++; }
  }
  const lm = (r) => (c.lateKind === '' ? '' : c.lateKind === '0' ? '0' : c.lateKind === 'less' ? String(Math.max(0, (r ? r.late : 0) - 30)) : String((r ? r.late : 0) + 30));
  const inOf = (r) => (r && r.periods.length ? { now: c.now, openAt: c.openAt, date: c.date, brk: c.brk, punches: c.punches, reqs: c.reqs, leaves: leavesOf(c.reqs), periods: r.periods, late_min: lm(r), sched_spans: c.plan } : null);
  return { n, m, inN: inOf(n), inM: inOf(m) };
});
// 打卡端只檢查：切成幾份平行跑（每份一個子行程，GS_ROOT 決定版本）
// 打卡端只檢查：切成每份 2500 組的小份、同時跑幾個子行程（GS_ROOT 決定版本）。每個子行程別塞太多沙盒：
//   一個子行程 2 萬多組時 node 偶爾 SIGSEGV（第五輪 run-all 遇過，沙盒每組一個 vm context）；失敗的那份自動重跑一次。
const CHUNK = 2500, JOBS = Math.max(1, Number(process.env.LATE_XCHECK_JOBS) || Math.min(4, os.cpus().length - 1));
const DUMMY = { date: '2026-12-03', brk: { start: '12:00', end: '13:00' }, punches: [], reqs: [], periods: [{ start: '09:00', end: '10:00' }] };
// 2026-12-23 B1（同一段核定時段兩段打卡、短空檔接成一串再比，Code.gs shortGapChain_）：改動前（f21cc25）沒有那條；拿這一版的狀態字跟主線逐字比的 (e) 用 b1Off（GS_B1_OFF=1），
//   (a)(b) 照正式的樣子（B1 開著）跑——(b) 卡片遲到＝打卡端遲到在 B1 開著時一樣要 0（上午整段沒到那種日子的其餘段照改之前，見 Code.gs computeApprovalStatus）
function runPart(root, file, b1Off) {
  return new Promise((resolve, reject) => {
    const env = Object.assign({}, process.env, { GS_ROOT: root, LATE_XCHECK_IN: file });
    if (b1Off) env.GS_B1_OFF = '1'; else delete env.GS_B1_OFF;
    const ch = spawn(process.execPath, [path.join(__dirname, 'helpers', 'late-lead-xcheck-run.js')], { env });
    const out = []; ch.stdout.on('data', (d) => out.push(d)); ch.stderr.on('data', () => {});
    ch.on('close', (code) => (code === 0 ? resolve(JSON.parse(Buffer.concat(out).toString('utf8'))) : reject(new Error('打卡端子行程失敗 ' + code + ' ' + (ch.signalCode || '')))));
  });
}
async function runCI(root, items, b1Off) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'late-xcheck-')), parts = [];
  for (let k = 0; k * CHUNK < items.length; k++) {
    const f = path.join(dir, 'in' + k + '.json');
    fs.writeFileSync(f, JSON.stringify(items.slice(k * CHUNK, (k + 1) * CHUNK).map((x) => x || DUMMY)));
    parts.push(f);
  }
  const res = new Array(parts.length);
  let next = 0;
  const worker = async () => { while (next < parts.length) { const k = next++; try { res[k] = await runPart(root, parts[k], b1Off); } catch (e) { res[k] = await runPart(root, parts[k], b1Off); } } };
  await Promise.all(Array.from({ length: JOBS }, worker));
  fs.rmSync(dir, { recursive: true, force: true });
  return [].concat(...res);
}
(async () => {
  const ciN = await runCI(ROOT, fe.map((x) => x.inN)), ciM = await runCI(base, fe.map((x) => x.inM));
  const ciD = await runCI(ROOT, fe.map((x) => x.inM), true);      // (d) 主線前端的預填直接送這一版打卡端（模擬主管用舊畫面或手動填）；(e) 跟主線逐字比＝B1 關掉（見 runPart）
  fs.rmSync(base, { recursive: true, force: true });
  const bad = { a: [], b: [], c: [], d: [], e: [] }, cnt = { all: list.length, grid: nGrid, trig: 0, trigOk: 0, nt: 0, otLong: 0, seeds: {}, drift: 0, d16: 0, wk: [], wkA: [], wkC: [] };
  list.forEach((c, i) => {
    const f = fe[i], yn = f.inN ? ciN[i] : null, ym = f.inM ? ciM[i] : null, sk = c.tag.split(':')[0];
    const fail = (k, x) => { bad[k].push(x); if (/^s\d/.test(sk)) cnt.seeds[sk] = (cnt.seeds[sk] || 0) + 1; };
    const yd = f.inM ? ciD[i] : null;
    if (yd && ym && ym.ok && !yd.ok && !((yd.trig && (c.lateKind === '0' || c.lateKind === 'less')) || (yd.rules === 'ot_hours' && schedMin(c) > 480))) fail('d', [c.tag, ps(f.m) + ' 新版打卡端 ' + yd.error + ':' + yd.rules, '主線打卡端 ok']);
    // (e) 同一份（主線前端的預填）兩版打卡端都過、這一版沒套新規則 → 狀態字逐字相同（只有確認頁定案要套新規則的才會不同）
    // 2027-01-02：休息單已核准、回來時上班按錯成下班（Requests.gs reqWrongKeyHits_）的日子狀態字本來就會改；只放過這種，而且不可以比主線多早退、遲到
    if (yd && ym && ym.ok && yd.ok && !yd.trig && yd.st !== ym.st) { if (wrongKeyDay(c) && notMore(yd.st, ym.st)) cnt.wk.push([c.tag, '主線 ' + ym.st, '這一版 ' + yd.st]); else fail('e', [c.tag, ps(f.m), '主線 ' + ym.st, '這一版 ' + yd.st]); }
    // 2027-01-02：營運系統照打卡端把按錯的日子配對好之後，預填會跟改動前不同。只放過：是這種日子、預填（時段、遲到）跟「按對的那天」其中一種寫法一樣、核定狀態不比主線多早退遲到
    const wkPre = () => { const rd = rightDays(c); return !!rd && !!f.n && !(yn && yn.ok && ym && !notMore(yn.st, ym.st)) && rd.some((x) => { const t = prefill(NEW, x); return !t.throw && ps(t) === ps(f.n) && t.late === f.n.late; }); };
    if (!yn) { if (ps(f.n) !== ps(f.m)) { if (wkPre()) cnt.wkC.push(c.tag); else fail('c', [c.tag, ps(f.n), ps(f.m)]); } return; }
    if (yn.trig) { cnt.trig++; if (yn.ok) cnt.trigOk++; } else cnt.nt++;
    const otLong = yn.rules === 'ot_hours' && f.n.hours > 8 && schedMin(c) > 480;              // 班表本身超過 8 小時：新規則核滿班表＝超過 8 小時要加班單（第 8 題照現行）
    const sanctioned = (yn.trig && (c.lateKind === '0' || c.lateKind === 'less')) || otLong;      // 第 4 題：填得比系統少，免掉的那段要有單
    if (!yn.ok && ym && ym.ok && otLong) cnt.otLong++;
    // 2026-11-26 第六輪（Codex 第三輪殘餘風險）：拿掉「預填跟主線相同、只因打卡端新規則被擋」的豁免——主線能核、新版照預填核不了，一律算失敗
    if (!yn.ok && ym && ym.ok && !sanctioned && wkPre()) cnt.wkA.push([c, f.n, yn.rules, ps(f.m)]);      // 按對的那天也要被同樣的規則擋（下面 XCa2）
    else if (!yn.ok && ym && ym.ok && !sanctioned) fail('a', [c.tag, ps(f.n) + ' ' + yn.error + ':' + yn.rules, ps(f.m) + ' ok']);
    if (c.openAt) { cnt.drift++; if (yn.wOpen === true && yn.wNow === false) cnt.d16++; }      // d16：開卡時還在 16 小時內、送出時已過（第八輪出事的那類）
    if (yn.trig && yn.ok && c.lateKind === '' && lateSum(yn.st) !== f.n.late) fail('b', [c.tag, ps(f.n), '卡片 ' + f.n.late, '打卡端 ' + yn.st]);
    // 6.1#9（主線既有）：非整數分鐘假單讓預填時段帶小數（例 17:00–17:0.1999…）→ 打卡端 bad_periods、什麼都不寫；時段跟主線一樣、只差卡片遲到分鐘＝不比（計數）
    if (!yn.trig && yn.error === 'bad_periods' && ps(f.n) === ps(f.m) && JSON.stringify(f.n) !== JSON.stringify(f.m)) { cnt.badPer = (cnt.badPer || 0) + 1; return; }
    if (!yn.trig && JSON.stringify(f.n) !== JSON.stringify(f.m)) if (wkPre()) cnt.wkC.push([c.tag, ps(f.n) + ' late ' + f.n.late, ps(f.m) + ' late ' + (f.m && f.m.late)]); else fail('c', [c.tag, ps(f.n) + ' late ' + (f.n && f.n.late), ps(f.m) + ' late ' + (f.m && f.m.late)]);
  });
  const wkA = await runCI(ROOT, cnt.wkA.map(([c, n]) => { const x = rightDays(c)[0]; return { now: c.now, date: c.date, brk: c.brk, punches: x.punches, reqs: x.reqs, leaves: leavesOf(c.reqs), periods: n.periods, late_min: '', sched_spans: c.plan }; }));
  const wkAbad = cnt.wkA.filter((x, k) => wkA[k].ok || wkA[k].rules !== x[2]).map((x) => [x[0].tag, ps(x[1]), x[2]]);
  if (process.env.LATE_XCHECK_DUMP) { const tags = new Set([].concat(bad.a, bad.b, bad.c, bad.d, bad.e).map((x) => x[0])); fs.writeFileSync(process.env.LATE_XCHECK_DUMP, JSON.stringify(Object.assign({ sc: list.filter((c) => tags.has(c.tag)) }, bad), null, 1)); }      // 除錯用：整份不一致清單
  show('XC1', '組數：全部／其中格點／打卡端套新規則／其中過了／沒套／（不算擋項）班表超過 8 小時、新規則核滿班表要加班單、主線不用；種子 ' + SEEDS.join(',') + ' × ' + NPER, [cnt.all, cnt.grid, cnt.trig, cnt.trigOk, cnt.nt, cnt.otLong]);
  show('XC1g', '總閘（lateLeadShapeOk）：不開閘時新規則會套的組數／其中被閘擋回主線的（格點、亂數）', gate);
  if (PREV) show('XC1n', '（縮小範圍量測）亂數裡前一版預填會套新規則的組數／這一版改回主線的', narrow);
  show('XC1s', '各種子不一致組數（沒有＝0）', cnt.seeds);
  check('XC2', '組數夠（全部 ≥ 5000、套新規則 ≥ 300、沒套 ≥ 3000）', [cnt.all >= 5000, cnt.trig >= 300, cnt.nt >= 3000], [true, true, true]);
  check('XCx', '營運系統新版算預填不丟例外（改動前也丟的照列、不算新問題）：新版才丟的 ' + thrown.filter((x) => x[2] === 'OLD 正常').length + ' 組', thrown.filter((x) => x[2] === 'OLD 正常').slice(0, 6), []);
  if (thrown.length) show('XCx2', '（對照）改動前也丟例外的組數', thrown.filter((x) => x[2] !== 'OLD 正常').length);
  check('XCa', '(a) 這一版預填送打卡端被擋、主線同情境不擋（主管填的遲到比系統少、班表超過 8 小時除外）：' + bad.a.length + ' 組', bad.a.slice(0, 6), []);
  check('XCb', '(b) 打卡端套新規則、過了、遲到欄空白：卡片（開卡時算）的遲到分鐘＝打卡端（送出時）狀態的遲到分鐘：不一致 ' + bad.b.length + ' 組（沒有例外類別）', bad.b.slice(0, 6), []);
  check('XCb0', '開卡≠送出的組數夠（≥ 10000），其中開卡時在 16 小時內、送出時已過的 ≥ 500（第九輪）', [cnt.drift >= 10000, cnt.d16 >= 500], [true, true]);
  show('XCc9', '（6.1#9）非整數分鐘假單、時段帶小數、打卡端 bad_periods 不寫入：時段同主線、卡片遲到不同的組數（不比）', cnt.badPer || 0);
  show('XCb0n', '開卡≠送出組數／其中跨 16 小時', [cnt.drift, cnt.d16]);
  check('XCc', '(c) 打卡端沒套新規則：這一版預填跟改動前預填逐字相同：不同 ' + bad.c.length + ' 組', bad.c.slice(0, 6), []);
  check('XCv9', '驗收員第九輪 2 組（v9:repro-i2-a／b）：(a)(b)(c)(d)(e) 都沒有它們', [].concat(bad.a, bad.b, bad.c, bad.d, bad.e).filter((x) => /^v9:/.test(x[0])).map((x) => x[0]), []);
  check('XCd', '(d) 主線前端的預填直接送這一版打卡端：主線打卡端過、這一版不過（主管填得比系統少、班表超過 8 小時除外）：' + bad.d.length + ' 組', bad.d.slice(0, 6), []);
  check('XCe', '(e) 同一份預填兩版打卡端都過、這一版最後沒套新規則：狀態字跟主線逐字相同：不同 ' + bad.e.length + ' 組', bad.e.slice(0, 6), []);
  check('XCa2', '（2027-01-02）按錯的日子預填送出去被擋、主線不擋（' + cnt.wkA.length + ' 組）：四張卡都按對的那天，同一份一樣被同樣的規則擋；不是的 ' + wkAbad.length + ' 組', wkAbad.slice(0, 6), []);
  show('XCa3', '同上清單', cnt.wkA.map((x) => [x[0].tag, '預填 ' + ps(x[1]), '擋 ' + x[2], '主線預填 ' + x[3]]));
  show('XCc2', '（2027-01-02）按錯的日子預填跟改動前不同、但跟「按對的那天」一樣的組數（不算不一致）', cnt.wkC);
  show('XCe2', '（2027-01-02）休息回來按錯成下班、休息單已核准：狀態字跟主線不同、沒有多出早退遲到的組數（不算不一致）', cnt.wk);
  done();
})().catch((e) => { console.error(e); process.exit(1); });
