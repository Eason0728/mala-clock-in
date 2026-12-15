#!/usr/bin/env node
/* 班表寬限（2026-11-24）逐位元組比對：同一批輸入餵 38d0340 的 Cap10.gs（舊）與工作區的 Cap10.gs（新），
 * 依序跑「即時狀態（開頁）、掃描、LINE 按上班／下班、舊 liff_clock 上班／下班、舊連結 clock 上班／下班」，
 * 每一步的回應＋每一步之後的 events 整張表＋指令碼屬性都要一樣。
 *   第一輪：兩邊 REST_CAP_ON='1'（寬限關著）→ 一定全部一樣。
 *   第二輪：舊 '1'、新 '2'（寬限開著）→ 第一個不一樣的那一步，必須是「有班表、滿 10 那一刻晚於班表下班超過 30 分、本店這段、
 *           而且那一步是開頁／掃描／按上班」（之後兩邊的表已經不同，不再比）；其他任何差異都算錯。
 *   第四輪（方案甲）：多店名冊者兩家店同步隨機＋名冊隨機讀取失敗，開關 '2' 每一步都要跟 38d0340 一樣。
 *   （2026-12-15）前四輪的「新版」一律把程式常數 CAP_GRACE_MULTI_ON 明確換成 false 再載入：驗「關著＝跟 38d0340 逐位元組相同」，不靠出貨值。
 *   第五輪（2026-12-15 多店寬限）：同一份新 Cap10.gs，常數 true（新）對 false（基準）；多店名冊者（兩～三家店）隨機：本店／別店班表（沒發布、沒這個人的列、空白格、例假、休息、請假、
 *           W 班別找不到、W 對得到）、同名多筆（本店、別店、已離職）、名字前後空白與全形空白、REST_CAP_ON（'2' 為主、混 '1'／'3'／'4'）、名冊隨機讀取失敗
 *           （capGraceRosterIds_ 逐次；capGraceRosterRead_ 整個情境都失敗）、那一段在本店或別店。
 *           第一個不一樣的那一步，必須是「多店者、本店那一段、開頁／掃描／按上班、REST_CAP_ON＝'2'，而且（本店有班對得到、晚超過 30 分）或
 *           （本店完全沒排、別店恰一家對到班、晚超過 30 分）」——這個判斷由情境模型自己算（不呼叫新版函式），預期有寬限卻沒差異也算錯；其他差異一律失敗。
 *           （2026-12-15 補強）①先失敗後成功：某一步的判斷裡，本店班表第一次讀取丟例外（capGraceSched_）、或打不開光復試算表（capGraceLoad_）、或名冊第一次開表失敗（capGraceRosterRead_ 內部
 *           openById 丟錯、失敗記進同次執行記憶，之後同一次執行再讀仍是失敗）——那一步一律必須「照舊收卡」＝跟常數 false 完全相同，不靠第二次讀取給寬限；
 *           ②本店班表損壞型態隨機（他的列缺 cells、cells 截短到那一天格子不在、那一格是 null、t 不認得、JSON 壞、整期沒發布）＋別店確定有班：常數 true 不得出現任何差異（不得「常數給寬限」）。
 *           另固定包含兩種「資料壞但那一天的 W 格還讀得到」（shortkeep：cells 截短但那格還在；dupkeep：同工號兩列、後一列有 W）：設計 2b 節＝判不了＝照舊，
 *           核心用同一份已讀到的班表做嚴格判定（capSchedEndR_ 的 strict），一樣不得有任何差異（2026-12-15 修；原本要加 --trunc-keep-cell 才抽，現在預設就抽，舊旗標保留、不起作用）。
 * 用法：node tools/cap10-grace-diff.js [--old <舊 Cap10.gs 路徑>] [--new <新 Cap10.gs 路徑>] [--n 400] [--long 1000] [--n4 600] [--n5 3000] [--seed 20261124]
 *   沒給 --old 就用 git show 38d0340:apps-script/Cap10.gs。只用假資料（gs-sandbox），不連網路、不讀金鑰。 */
'use strict';
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const { make, T, at, R } = require('../tests/helpers/gs-sandbox');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OLD = arg('--old') ? fs.readFileSync(arg('--old'), 'utf8')
  : execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', '38d0340:apps-script/Cap10.gs'], { encoding: 'utf8' });
const NEW_RAW = arg('--new') ? fs.readFileSync(arg('--new'), 'utf8') : R('apps-script/Cap10.gs');
/** 把多店寬限總開關常數明確換成 on／off（新版沒有這個常數＝不動；有但找不到預期寫法就丟錯，不默默用出貨值） */
const setMulti = (src, on) => {
  if (!/var CAP_GRACE_MULTI_ON = (true|false);/.test(src)) return src;
  return src.replace(/var CAP_GRACE_MULTI_ON = (true|false);/, 'var CAP_GRACE_MULTI_ON = ' + (on ? 'true' : 'false') + ';');
};
const HAS_MULTI = /var CAP_GRACE_MULTI_ON = (true|false);/.test(NEW_RAW);
const NEW = setMulti(NEW_RAW, false);   // 前四輪：常數明確 false
const NEW_1 = NEW.replace('var CAP_SINGLE_STORES = 9;', 'var CAP_SINGLE_STORES = 1;');   // 方案甲：沙盒只有一家店，「REST_PEERS_ 至少 9 家」門檻換成 1   // --new：反向對照用（故意改壞的版本要被抓到）
const KEEP_CELL = true;   // 第五輪固定包含 shortkeep／dupkeep（2026-12-15 起；--trunc-keep-cell 舊旗標不再需要）
const N = +arg('--n', 400), NL = +arg('--long', 1000);
let seed = +arg('--seed', 20261124);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];

const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const D = '2026-11-20', BASE = T(D + 'T00:00:00');
const HERE = Object.assign({ accuracy: 10 }, at(3));
const CF = { NO_PUNCH_BREAK_START: '12:00', NO_PUNCH_BREAK_END: '13:00' }, HQ = { NO_PUNCH_BREAK_START: '14:00', NO_PUNCH_BREAK_END: '15:00' };
const RQH = ['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'start', 'end', 'hours', 'miss_type', 'reason', 'attach_id', 'status', 'decided_at'];
const hm = (min) => ('0' + Math.floor((min % 1440) / 60)).slice(-2) + ':' + ('0' + (min % 60)).slice(-2);
const iso = (ms) => { const x = new Date(ms + 8 * 3600000); return x.toISOString().slice(0, 19) + '+08:00'; };

function genSched() {
  const r = rnd();
  if (r < 0.12) return { kind: 'none' };
  const cells = (cell) => ({ start: '2026-11-01', rows: [{ emp_id: 'E01', name: '測試一', cells: Array.from({ length: 28 }, (_, i) => (i === 19 ? cell : { t: 'R' })) }] });
  if (r < 0.22) return { kind: 'nonwork', data: Object.assign(cells(pick([{ t: 'R' }, { t: 'H', s: 'A' }, { t: 'L', l: '特' }, { t: 'L', l: '國' }, { t: '' }])), { shifts: [{ id: 'A', name: 'x', start: '09:00', end: '18:00' }] }) };
  const st = ri(24, 64) * 15;                       // 06:00–16:00
  let shift;
  if (rnd() < 0.55) shift = { id: 'A', name: '一段', start: hm(st), end: hm(st + ri(28, 44) * 15) };   // 7–11 小時，可能跨午夜
  else { const a = ri(12, 20) * 15, g = ri(4, 24) * 15, b = ri(12, 24) * 15;
    shift = { id: 'A', name: '兩段', start: hm(st), end: hm(st + a + g + b), segs: [{ start: hm(st), end: hm(st + a) }, { start: hm(st + a + g), end: hm(st + a + g + b) }] }; }
  return { kind: 'work', st, data: Object.assign(cells({ t: 'W', s: 'A' }), { shifts: [shift] }) };
}
/** 一般：最多 3 段、最後一段可能沒下班；長工時：最後一段一定開著、從早上上到很晚 */
function genEvents(long, sc) {
  const out = [];
  let t = BASE + (sc.st !== undefined && rnd() < 0.7 ? sc.st + ri(-40, 40) : ri(300, 900)) * 60000 + ri(0, 59) * 1000;
  const segs = long ? ri(1, 2) : ri(1, 3);
  for (let i = 0; i < segs; i++) {
    out.push([iso(t), 'in']);
    const last = i === segs - 1;
    if (last && (long || rnd() < 0.6)) break;
    t += ri(60, long ? 360 : 300) * 60000 + ri(0, 59) * 1000;
    out.push([iso(t), 'out']);
    t += ri(15, 240) * 60000 + ri(0, 59) * 1000;
  }
  return out;
}
const OPS = ['status', 'sweep', 'punch_in', 'punch_out', 'lclock_in', 'lclock_out', 'old_in', 'old_out'];
function genScenario(long) {
  const sc = genSched();
  const evs = genEvents(long, sc);
  const cfg = rnd() < 0.7 ? null : pick([CF, HQ]);
  const leave = rnd() < 0.12 ? (() => { const s = ri(20, 64) * 15; return [D, hm(s), hm(s + ri(4, 12) * 15)]; })() : null;
  const lastIn = Date.parse(evs.filter((e) => e[1] === 'in').slice(-1)[0][0]);
  let now = long ? lastIn + ri(8 * 60, 15 * 60) * 60000 : Date.parse(evs[evs.length - 1][0]) + ri(5, 600) * 60000;
  const ops = [];
  const k = ri(2, 6);
  for (let i = 0; i < k; i++) { ops.push([now, pick(OPS)]); now += ri(1, 150) * 60000 + ri(0, 59) * 1000; }
  return { sc, evs, cfg, leave, ops };
}

function world(src, s, cap) {
  const m = make({ now: s.ops[0][0], props: { REQ_BIND_FROM: 'off', REST_CAP_ON: cap }, self: { roster: [ME], events: s.evs.map((e) => [e[0], 'E01', e[1]]) }, config: s.cfg || undefined });
  m.run(src);
  if (s.sc.kind !== 'none') {
    m.sb.REST_PEERS_ = (m.sb.REST_PEERS_ || []).filter((p) => p.ss !== 'SELF').concat([{ code: 'gf', ss: 'SELF' }]);
    const sh = m.self.insertSheet('sched_pub');
    sh.appendRow(['store', 'period', 'seq', 'data', 'last_op', 'updated_at']);
    sh.appendRow(['', 'T01', 1, JSON.stringify(s.sc.data), 'op', '']);
  }
  if (s.leave) {
    const sh = m.self.insertSheet('requests');
    sh.appendRow(RQH);
    sh.appendRow(['r1', '', 'E01', '', 'leave', s.leave[0], '特休假', s.leave[1], s.leave[2], 1, '', '', '', 'approved', '2026-11-19T20:00:00+08:00']);
  }
  return m;
}
function runOp(m, op) {
  const sb = m.sb;
  const post = (b) => JSON.parse(sb.doPost({ postData: { contents: JSON.stringify(b) } }).text);
  switch (op) {
    case 'status': return sb.handleLiffStatus_({ id_token: 'TOK_U1' });
    case 'sweep': sb.capSweep(); return null;
    case 'punch_in': case 'punch_out': return sb.handleLiffPunch_(Object.assign({ id_token: 'TOK_U1', type: op.slice(6), confirm_same: true }, HERE));
    case 'lclock_in': case 'lclock_out': return sb.handleLiffClockGuarded_(Object.assign({ id_token: 'TOK_U1', type: op.slice(7) }, HERE));
    case 'old_in': case 'old_out': return post(Object.assign({ action: 'clock', key: 'K1', type: op.slice(4), device_id: 'D1' }, HERE));
  }
}
/** 這一步之前是不是「寬限情境」——不用新版自己的函式判（免得循環論證）：滿 10 那一刻取舊版 capJudge_（取整、休息、假單同一套），
 *  班表下班時刻在這裡自己算（情境產生器知道班表長什麼樣：只有 11/20 那格是 W，分段照順序接、跨午夜加一天、上班卡比下班晚＝不算）。 */
function schedEndOf(s, inMs) {
  if (s.sc.kind !== 'work') return null;
  const day = iso(inMs).slice(0, 10);
  const sh = s.sc.data.shifts[0], parts = sh.segs ? sh.segs.map((x) => [x.start, x.end]) : [[sh.start, sh.end]];
  const mm = (v) => +v.slice(0, 2) * 60 + +v.slice(3, 5);
  let prev = -Infinity, end = null;
  for (const [x, y] of parts) { let a = mm(x), b = mm(y); if (a < prev) a += 1440; while (b <= a) b += 1440; prev = b; end = b; }
  const endMs = BASE + end * 60000;
  // 2026-11-23 審查第一輪第 2 條：11/21 凌晨的上班卡落在 11/20 跨夜那段（還沒到下班）→ 用 11/20 那段；11/21 是例假（其他情況＝照舊）
  if (day === iso(BASE + 86400000).slice(0, 10)) return endMs > BASE + 86400000 && inMs < endMs ? endMs : null;
  if (day !== D) return null;
  return inMs < endMs ? endMs : null;
}
function graceSituation(m, s, now) {
  const sb = m.sb, ss = sb.getSS();
  try {
    const r = sb.capJudge_(sb.capEventsFor_(ss, ME, now, null), now, sb.capMakeFill_('E01'), sb.capBreak_(), sb.capLeavesFor_(ss, ME, now));
    if (r.lock || !r.due || r.due.store) return false;
    const end = schedEndOf(s, r.due.in);
    return end !== null && r.due.at - end > 30 * 60000;
  } catch (e) { return false; }
}
const snap = (m) => JSON.stringify([m.self.sh.events.values, m.props]);
/** 舊、新各跑一次；回 {same, firstDiff:{i, op, grace}} */
function compare(s, capOld, capNew) {
  const a = world(OLD, s, capOld), b = world(NEW_1, s, capNew);
  for (let i = 0; i < s.ops.length; i++) {
    const [t, op] = s.ops[i];
    a.setNow(t); b.setNow(t);
    const g = capNew === '2' ? graceSituation(a, s, t) : false;   // a＝舊版世界（這一步之前兩邊的表一樣）
    let ra, rb;
    try { ra = JSON.stringify(runOp(a, op)); } catch (e) { ra = 'THROW ' + e.message; }
    try { rb = JSON.stringify(runOp(b, op)); } catch (e) { rb = 'THROW ' + e.message; }
    // props 只比 REST_CAP_ON 以外（第二輪兩邊本來就不同值）
    const pa = JSON.stringify([a.self.sh.events.values, Object.assign({}, a.props, { REST_CAP_ON: 'x' })]);
    const pb = JSON.stringify([b.self.sh.events.values, Object.assign({}, b.props, { REST_CAP_ON: 'x' })]);
    if (ra !== rb || pa !== pb) return { same: false, i, op, grace: g, ra, rb };
  }
  return { same: true };
}

const scen = [];
for (let i = 0; i < N; i++) scen.push(Object.assign(genScenario(false), { long: false }));
for (let i = 0; i < NL; i++) scen.push(Object.assign(genScenario(true), { long: true }));

const VALS = ['', '0', '5', 'true', 'on', ' 1', '2 ', ' 2', '02', null, 2];   // '3'／'4'＝跨店補時（2026-11-24），不在「其他值」裡   // 2＝數字 2（不是字串 '2'）
let other = { same: 0, diff: [] };
let off = { same: 0, diff: [] }, on = { same: 0, allowed: 0, bad: [], byOp: {} }, ops = 0, graceSeen = 0;
scen.forEach((s, idx) => {
  ops += s.ops.length;
  const r1 = compare(s, '1', '1');
  if (r1.same) off.same++; else off.diff.push([idx, r1]);
  const v = VALS[idx % VALS.length];
  const r3 = compare(s, v, v);   // 第三輪：兩邊同一個「不是 '1' 也不是 '2'」的值（含沒設）→ 一定一樣
  if (r3.same) other.same++; else other.diff.push([idx, v, r3]);
  const r2 = compare(s, '1', '2');
  if (r2.same) on.same++;
  else if (r2.grace && s.sc.kind === 'work' && ['status', 'sweep', 'punch_in', 'lclock_in', 'old_in'].indexOf(r2.op) >= 0) { on.allowed++; on.byOp[r2.op] = (on.byOp[r2.op] || 0) + 1; }
  else on.bad.push([idx, r2, s]);
});
console.log('情境 ' + scen.length + '（一般 ' + N + '、長工時 ' + NL + '），步驟共 ' + ops);
console.log("第一輪 兩邊 '1'：完全相同 " + off.same + '／' + scen.length + '，不同 ' + off.diff.length);
console.log("第三輪 兩邊同一個其他值（'', '0', '5', 'true', 'on', ' 1', '2 ', ' 2', '02', 沒設, 數字 2）：完全相同 " + other.same + '／' + scen.length + '，不同 ' + other.diff.length);
console.log("第二輪 舊 '1'／新 '2'：完全相同 " + on.same + '，差異都在寬限情境 ' + on.allowed + ' ' + JSON.stringify(on.byOp) + '，不該有的差異 ' + on.bad.length);
off.diff.slice(0, 3).forEach((x) => console.log('  第一輪不同 #' + x[0], JSON.stringify(x[1]).slice(0, 400)));
on.bad.slice(0, 3).forEach((x) => console.log('  第二輪不該有 #' + x[0], JSON.stringify(x[1]).slice(0, 400), JSON.stringify(x[2].ops)));
other.diff.slice(0, 3).forEach((x) => console.log('  第三輪不同 #' + x[0] + ' 值=' + JSON.stringify(x[1]), JSON.stringify(x[2]).slice(0, 300)));

/* 第四輪（方案甲，2026-11-23 主管定案「排除跨店的人」）：兩家店同步隨機——同仁姓名同時在 A 店（光復，E01）與 B 店（mzt，B07）名冊在職＝多店，
 * 新版開關 '2' 必須跟 38d0340（開關 '1'）每一步完全一樣（回應＋兩店 events）。A、B 各跑自己的程式、每一步同步兩店 events。
 * 隨機：那一段在 B／在 A／兩店都有、上班時間、兩店班表（會晚超過 30 分／不會／沒發布）、同名（B 店另有 B08 同名、上班差 15 分或同一秒）、
 * A／B 開關組合（'2','2'／'1','2'／'2','1'）、別家店名冊隨機讀取失敗（兩店的寬限名冊讀取都可能丟例外）、12 種動作。 */
const NR = +arg('--n4', 600);
const ME_A = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const B07 = { emp_id: 'B07', name: '測試一', key: 'KB', device_id: 'DB', active: 'TRUE', line_user_id: 'U1' };
const B08 = { emp_id: 'B08', name: '測試 一', key: 'KB8', device_id: 'DB8', active: 'TRUE' };
const SH4 = [{ id: 'A', name: '早', start: '09:00', end: '18:00' }, { id: 'X', name: '長', start: '09:00', end: '21:00' }];
const sched4 = (ids, sid) => ({ start: '2026-11-01', shifts: SH4, rows: ids.map((id) => ({ emp_id: id, name: '測試一', cells: Array.from({ length: 28 }, (_, i) => (i === 19 ? { t: 'W', s: sid } : { t: 'R' })) })) });
const NEW1 = NEW.replace('var CAP_SINGLE_STORES = 9;', 'var CAP_SINGLE_STORES = 1;');   // 沙盒只有兩家店
function world4(view, sc, src, cap) {
  const aSpec = { roster: [ME_A], events: sc.aEv }, bSpec = { roster: sc.twin ? [B07, B08] : [B07], events: sc.bEv };
  const m = make({ now: T(D + 'T19:00:00'), props: { REQ_BIND_FROM: 'off', REST_CAP_ON: cap }, self: view === 'A' ? aSpec : bSpec, peers: view === 'A' ? { SS_B: bSpec } : { SS_A: aSpec } });
  m.run(src);
  m.sb.REST_PEERS_ = view === 'A' ? [{ code: 'mzt', ss: 'SS_B' }, { code: 'gf', ss: 'SELF' }] : [{ code: 'mzt', ss: 'SELF' }, { code: 'gf', ss: 'SS_A' }];
  const sh = (view === 'A' ? m.self : m.peers.SS_A).insertSheet('sched_pub');
  sh.appendRow(['store', 'period', 'seq', 'data', 'last_op', 'updated_at']);
  if (sc.bSid) sh.appendRow(['mzt', 'T01', 1, JSON.stringify(sched4(['B07', 'B08'], sc.bSid)), 'op', '']);
  if (sc.aSid) sh.appendRow(['', 'T01', 1, JSON.stringify(sched4(['E01'], sc.aSid)), 'op', '']);
  // 寬限讀別家店名冊（capGraceRosterNames_）時，m.__fail 為真就丟例外（只影響新版；38d0340 沒有這支）
  if (typeof m.sb.capGraceRosterNames_ === 'function') {
    const orig = m.sb.capGraceRosterNames_;
    m.sb.capGraceRosterNames_ = function (id) { if (m.__fail && id !== 'SELF') throw new Error('隨機讀取失敗'); return orig.apply(this, arguments); };
  }
  return m;
}
const cp4 = (dst, src) => { dst.length = 0; src.forEach((r) => dst.push(r.slice())); };
function sync4(W, from) {
  if (from === 'A') { cp4(W.B.peers.SS_A.sh.events.values, W.A.self.sh.events.values); cp4(W.B.self.sh.events.values, W.A.peers.SS_B.sh.events.values); }
  else { cp4(W.A.self.sh.events.values, W.B.peers.SS_A.sh.events.values); cp4(W.A.peers.SS_B.sh.events.values, W.B.self.sh.events.values); }
}
const OPS4 = ['A_status', 'A_sweep', 'A_in_line', 'A_out_line', 'A_in_lclock', 'A_out_lclock', 'A_in_old', 'A_out_old', 'B_status', 'B_sweep', 'B_in_line', 'B_out_line'];
function op4(W, op) {
  const m = op[0] === 'A' ? W.A : W.B, sb = m.sb, ty = /_in_/.test(op) ? 'in' : 'out';
  let r = null;
  if (op.endsWith('status')) r = sb.handleLiffStatus_({ id_token: 'TOK_U1' });
  else if (op.endsWith('sweep')) sb.capSweep();
  else if (op.endsWith('_line')) r = sb.handleLiffPunch_(Object.assign({ id_token: 'TOK_U1', type: ty, confirm_same: true }, HERE));
  else if (op.endsWith('_lclock')) r = sb.handleLiffClockGuarded_(Object.assign({ id_token: 'TOK_U1', type: ty }, HERE));
  else r = JSON.parse(sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ action: 'clock', key: op[0] === 'A' ? 'K1' : 'KB', type: ty, device_id: op[0] === 'A' ? 'D1' : 'DB' }, HERE)) } }).text);
  sync4(W, op[0]);
  return JSON.stringify(r);
}
const bad4 = [];
let n4 = 0, failOps = 0;
for (let k = 0; k < NR; k++) {
  const where = pick(['B', 'B', 'A', 'both']), twin = pick([false, false, 'diff', 'same']);
  const bIn = '0' + pick([8, 9, 10]) + ':' + pick(['00', '15', '45']) + ':00';
  const sc = {
    aEv: where === 'A' ? [[D + 'T08:55:00', 'E01', 'in']] : where === 'both' ? [[D + 'T07:00:00', 'E01', 'in'], [D + 'T08:00:00', 'E01', 'out']] : [],
    bEv: where === 'A' ? [] : [[D + 'T' + bIn, 'B07', 'in']].concat(twin === 'same' ? [[D + 'T' + bIn, 'B08', 'in']] : twin === 'diff' ? [[D + 'T08:45:00', 'B08', 'in']] : []),
    twin, bSid: pick(['A', 'X', null]), aSid: pick(['A', 'X', null]),
  };
  const caps = pick([['2', '2'], ['1', '2'], ['2', '1']]);
  const N = { A: world4('A', sc, NEW1, caps[0]), B: world4('B', sc, NEW1, caps[1]) };
  const O = { A: world4('A', sc, OLD, caps[0] === '2' ? '1' : caps[0]), B: world4('B', sc, OLD, caps[1] === '2' ? '1' : caps[1]) };
  let t = T(D + 'T18:5' + ri(0, 9) + ':00');
  const steps = [];
  let why = '';
  for (let i = 0, n = ri(2, 7); i < n && !why; i++) {
    const op = pick(OPS4), fail = rnd() < 0.3;
    [N.A, N.B, O.A, O.B].forEach((m) => m.setNow(t));
    N.A.__fail = N.B.__fail = fail; if (fail) failOps++;
    const rn = op4(N, op), ro = op4(O, op);
    N.A.__fail = N.B.__fail = false;
    steps.push(op + (fail ? '!' : '') + '@' + iso(t).slice(11, 16));
    const en = JSON.stringify([N.A.self.sh.events.values, N.B.self.sh.events.values]), eo = JSON.stringify([O.A.self.sh.events.values, O.B.self.sh.events.values]);
    if (rn !== ro) why = '回應不同 新=' + rn.slice(0, 160) + ' 舊=' + ro.slice(0, 160);
    else if (en !== eo) why = 'events 不同';
    t += ri(1, 50) * 60000;
  }
  n4++;
  if (why) bad4.push([k, JSON.stringify(Object.assign({ where, caps }, sc, { aEv: undefined, bEv: undefined })), steps.join(' '), why]);
}
console.log('第四輪 多店名冊者兩店同步隨機（開關組合、名冊隨機讀取失敗 ' + failOps + ' 次）：' + n4 + ' 組，跟 38d0340 不同 ' + bad4.length);
bad4.slice(0, 5).forEach((x) => console.log('  第四輪 #' + x[0] + ' ' + x[1] + ' ' + x[2] + ' → ' + x[3]));

/* 第五輪（2026-12-15 多店寬限）：同一份新 Cap10.gs，常數 true（新）對 false（基準；第四輪已證明常數 false＝38d0340）。
 * 情境模型自己知道「誰在哪家店、各店當天排了什麼」，用它獨立算「這一步該不該有寬限」（不呼叫新版的 capGrace* 函式；滿 10 那一刻取基準版 capJudge_）。
 * 班表下班時間都對著「這一段滿 10 的時刻」附近挑（差 -2 小時到 +45 分，15 分一格，含剛好 30 分）；一部分情境是凌晨才上班、對到前一天跨午夜的夜班；
 * 一部分情境開休息日 8 小時開關（CAP8_REST_ON）。 */
const NR5 = +arg('--n5', 3000);
const S5 = { A: { id: 'E01', alias: '' }, B: { id: 'B07', alias: 'mztjs' }, C: { id: 'C03', alias: 'mztgf' } };
const NAMES5 = ['測試一', '測試 一', '測試　一', ' 測試一 ', '測試一　', '　測試 一'];   // 同一個人：去所有空白（含全形）後相同
const OPS5 = ['status', 'sweep', 'punch_in', 'punch_out', 'lclock_in', 'lclock_out', 'old_in', 'old_out'];
const GRACE_OPS5 = ['status', 'sweep', 'punch_in', 'lclock_in', 'old_in'];
const OLDPUB5 = '2026-11-01T00:00:00.000Z';   // 班表發布時間：很早（8 小時日要求班表穩定）
/** 一家店當天的格子 {k, ...} 與前一天的夜班 p（{end: 從 D 零點起算的下班分鐘（60–180）}）或 null（前一天休息）。dueMin＝這一段滿 10 的時刻（D 零點起算的分鐘） */
function genCell5(dueMin, early, force) {
  const p = (early ? rnd() < 0.75 : rnd() < 0.15) ? { end: ri(4, 12) * 15 } : null;   // 前一天 18:00 開始、D 當天 01:00–03:00 下班
  const r = force === 'blank' ? rnd() * 0.24 : force === 'nonwork' ? 0.24 + rnd() * 0.23 : force === 'W' ? 0.47 + rnd() * 0.53 : force === 'rest' ? 0.24 + rnd() * 0.14 : rnd();   // force：偏重測的類別（blank 沒排、nonwork 有排對不到、W 有班、rest 休息日例假）
  let d;
  if (r < 0.06) d = { k: 'unpub' };
  else if (r < 0.12) d = { k: 'norow' };
  else if (r < 0.24) d = { k: 'blank' };
  else if (r < 0.33) d = { k: 'R' };
  else if (r < 0.38) d = { k: 'H' };
  else if (r < 0.43) d = { k: 'L' };
  else if (r < 0.47) d = { k: 'Wbad' };
  else {
    const endMin = dueMin + (rnd() < 0.2 ? -2 : ri(-8, 3)) * 15;   // 對著滿 10 的時刻挑：晚超過 30 分、比較晚都有；固定放一成多剛好 30 分（邊界）
    if (endMin < 120) d = { k: 'blank' };
    else if (rnd() < 0.3 && endMin >= 420) {                  // 兩段（總長 ≤ 7 小時：開始不會變負）
      const a = ri(12, 16) * 15, g = ri(4, 16) * 15, b = ri(12, 16) * 15, st = endMin - a - g - b;
      if (st >= 0) d = { k: 'W', end: endMin, shift: { id: 'S', name: '兩段', start: hm(st), end: hm(endMin), segs: [{ start: hm(st), end: hm(st + a) }, { start: hm(st + a + g), end: hm(endMin) }] } };
      else d = { k: 'blank' };
    } else {
      const len = Math.min(ri(24, 44) * 15, endMin);
      d = { k: 'W', end: endMin, shift: { id: 'S', name: '一段', start: hm(endMin - len), end: hm(endMin) } };
    }
  }
  return { d, p };
}
function pubData5(who, c) {
  if (c.d.k === 'unpub') return null;
  if (c.d.k === 'corrupt') {   // 本店班表損壞（2026-12-15）：回物件或原始字串（JSON 壞）
    const how = c.d.how, ok28 = Array.from({ length: 28 }, (_, i) => (i === 19 ? { t: '' } : { t: 'R' }));
    const shifts = [{ id: 'X', name: '備', start: '09:00', end: '18:00' }, { id: 'S', name: '本店', start: hm(c.d.end - 480), end: hm(c.d.end) }];
    const mk = (row) => ({ start: '2026-11-01', shifts, rows: [row, { emp_id: 'ZZ99', name: '別人', cells: ok28 }] });
    if (how === 'jsonbad') return '{"start":"2026-11-01","rows":[{"emp_id":"' + who + '"';
    if (how === 'nocells') return mk({ emp_id: who, name: '測試' });
    if (how === 'short') return mk({ emp_id: who, name: '測試', cells: ok28.slice(0, c.d.len) });                       // 那一天（第 19 格）不在
    if (how === 'nullcell') return mk({ emp_id: who, name: '測試', cells: ok28.map((x, i) => (i === 19 ? null : x)) });
    if (how === 'badt') return mk({ emp_id: who, name: '測試', cells: ok28.map((x, i) => (i === 19 ? { t: 'X' } : x)) });
    const wcell = ok28.map((x, i) => (i === 19 ? { t: 'W', s: 'S' } : x));
    if (how === 'shortkeep') return mk({ emp_id: who, name: '測試', cells: wcell.slice(0, c.d.len) });                 // --trunc-keep-cell：截短但那一天的 W 還在
    if (how === 'dupkeep') return { start: '2026-11-01', shifts, rows: [{ emp_id: who, name: '測試', cells: ok28 }, { emp_id: who, name: '測試', cells: wcell }] };   // --trunc-keep-cell：同工號兩列、後一列有 W
  }
  const cells = (cd) => Array.from({ length: 28 }, (_, i) => (i === 19 ? cd : i === 18 && c.p ? { t: 'W', s: 'P' } : { t: 'R' }));
  const base = { start: '2026-11-01', shifts: [{ id: 'X', name: '備', start: '09:00', end: '18:00' }] };
  if (c.p) base.shifts.push({ id: 'P', name: '夜', start: '18:00', end: hm(c.p.end) });
  if (c.d.k === 'norow') return Object.assign(base, { rows: [{ emp_id: 'ZZ99', name: '別人', cells: cells({ t: 'W', s: 'X' }) }] });
  const k = c.d.k, cd = k === 'blank' ? { t: '' } : k === 'R' ? { t: 'R' } : k === 'H' ? { t: 'H', s: 'X' } : k === 'L' ? { t: 'L', l: '特' } : k === 'Wbad' ? { t: 'W', s: 'NOPE' } : { t: 'W', s: 'S' };
  const out = Object.assign({}, base, { rows: [{ emp_id: who, name: '測試', cells: cells(cd) }, { emp_id: 'ZZ99', name: '別人', cells: cells({ t: 'W', s: 'X' }) }] });
  if (k === 'W') out.shifts = out.shifts.concat([c.d.shift]);
  return out;
}
/** 模型自己算：某店某人（上班卡 inMs）對到的班 → {k:'w', end}｜{k:'none'} 確定沒排｜{k:'other'} 有排對不到｜{k:'bad'} 判不了
 *  （同設計文件第 1 節第 2 點：前一天跨午夜且上班卡早於下班 → 用前一天那段；否則看當天）。
 *  2026-12-15 審查 RARE-1／疑問 3 定案：這期沒發布（分不出跟快取遺失）、W 班別找不到 ＝判不了（本店判不了不看別家；任何一家別店判不了整個照舊）。 */
let ASSUME_NONE5 = false;   // 只拿來量「這組損壞測試有多銳利」：假設損壞的本店班表被誤判成『確定沒排』時，這一步本來會不會給寬限（見 stat5.corruptSharp）
function schedAt5(c, inMs) {
  const d = c.d;
  if (d.k === 'unpub') return { k: 'bad' };                 // 整期沒發布（前一天、當天都沒有）
  if (d.k === 'corrupt') return ASSUME_NONE5 ? { k: 'none' } : { k: 'bad' };               // 本店班表損壞（設計 2b 節：缺 cells、截短、null 格、t 不認得、JSON 壞、同工號多列＝判不了）
  if (d.k === 'norow') return { k: 'none' };                // 這期有發布、沒有他的列（前一天那格也沒有）
  if (c.p && inMs < BASE + c.p.end * 60000) return { k: 'w', end: BASE + c.p.end * 60000 };
  if (d.k === 'blank') return { k: 'none' };
  if (d.k === 'Wbad') return { k: 'bad' };
  if (d.k === 'W') { const e = BASE + d.end * 60000; return inMs < e ? { k: 'w', end: e } : { k: 'other' }; }
  return { k: 'other' };   // R／H／L
}
function genScenario5() {
  const nStores = pick([2, 3, 3]);
  const kind = pick(['multi', 'multi', 'multi', 'multi', 'single', 'bInactive']);   // single＝別店那一筆是別人；bInactive＝別店那筆已離職（等於只在本店）
  const early = rnd() < 0.2;                                                       // 凌晨才上班（對到前一天的夜班）
  const s = { nStores, kind, early, cap: pick(['2', '2', '2', '2', '2', '2', '4', '1', '3']), cap8: rnd() < 0.35, failMode: pick([null, null, null, 'ids', 'read', 'ropen1', 'sched1', 'load1']),   // ropen1／sched1／load1＝先失敗後成功（見檔頭）；
    names: { A: pick(NAMES5), B: pick(NAMES5), C: pick(NAMES5) },
    twinA: rnd() < 0.06, twinB: kind === 'multi' ? pick([null, null, null, null, null, 'act', 'off']) : null,   // 別店同名第二筆：在職（擋）、已離職（不算）
    cCovers: nStores === 3 && rnd() < 0.85,   // 第三家店名冊也有他
    twinC: false, where: early ? pick(['A', 'A', 'A', 'B']) : pick(['A', 'A', 'A', 'A', 'A', 'B', 'both']) };
  s.twinC = s.cCovers && rnd() < 0.1;
  // 本店班表損壞的組（2026-12-15）：一律多店者、那一段在本店、只有金山（B）名冊有他（只有一家別店，免得「兩家都有班」自己就擋掉）、'2'、沒有其他干擾
  const bad = rnd() < 0.25;
  if (bad) { s.where = 'A'; s.kind = 'multi'; s.cCovers = false; s.twinA = false; s.twinB = null; s.twinC = false; s.cap = '2'; s.cap8 = false; s.failMode = null; }
  const longEv = (start) => {
    const out = []; let t = BASE + start * 60000 + ri(0, 59) * 1000;
    const segs = early ? 1 : ri(1, 2);
    for (let i = 0; i < segs; i++) { out.push([iso(t), 'in']); if (i === segs - 1) break; t += ri(60, 240) * 60000; out.push([iso(t), 'out']); t += ri(15, 180) * 60000; }
    return out;
  };
  const st = early ? ri(0, 7) * 15 + ri(0, 14) : ri(7 * 4, 11 * 4 + 2) * 15 + ri(0, 14);
  s.aEv = s.where === 'B' ? [] : s.where === 'both' ? [[iso(BASE + (st - 120) * 60000), 'in'], [iso(BASE + (st - 60) * 60000), 'out']] : longEv(st);
  s.bEv = s.where === 'A' ? [] : s.where === 'B' ? longEv(st) : [[iso(BASE + (st + ri(1, 3) * 60) * 60000), 'in']];
  const lastIn = Math.max.apply(null, s.aEv.concat(s.bEv).filter((e) => e[1] === 'in').map((e) => Date.parse(e[0])));
  s.ops = [[lastIn + 14 * 3600000, 'status', false]];
  // 先用一個沒有班表的基準世界算出這一段「滿 10 的時刻」，班表下班再對著它挑
  s.cell = { A: { d: { k: 'unpub' }, p: null }, B: { d: { k: 'unpub' }, p: null }, C: { d: { k: 'unpub' }, p: null } };
  let dueMin = (lastIn - BASE) / 60000 + 600;   // 算不出來（那一段在別店、整段被別的規則吃掉）就用粗估
  try {
    const probe = world5(s, setMulti(NEW_RAW, false), false), ss = probe.sb.getSS(), nowP = s.ops[0][0];
    const r = probe.sb.capJudge_(probe.sb.capEventsFor_(ss, ME, nowP, null), nowP, probe.sb.capMakeFill_('E01'), probe.sb.capBreak_(), probe.sb.capLeavesFor_(ss, ME, nowP));
    if (r && r.due) dueMin = Math.round((r.due.at - BASE) / 60000);
  } catch (e) { /* 粗估 */ }
  // 偏重測的組合（各占一部分；其餘純隨機）：本店沒排別店有班、本店有排對不到別店有班、本店有班、凌晨上班＋8 小時日（本店休息日／例假）
  const tpl = rnd(), fA = tpl < 0.35 ? null : tpl < 0.6 ? 'blank' : tpl < 0.75 ? 'nonwork' : tpl < 0.9 ? 'W' : (early && s.cap8 ? 'rest' : null), fO = tpl < 0.35 ? null : 'W';
  s.cell = { A: genCell5(dueMin, early, fA), B: genCell5(dueMin, early, fO && rnd() < 0.75 ? fO : null), C: genCell5(dueMin, early, fO && rnd() < 0.75 ? fO : null) };
  if (early && s.cap8 && rnd() < 0.5) s.cell.A = genCell5(dueMin, early, 'rest');
  // 本店班表損壞（2026-12-15）：多店者（名冊兩家以上、REST_CAP_ON '2'、沒有同名多筆）、本店那一天的班表壞掉、別家店確定有班（晚超過 30 分）。
  // 正確行為＝判不了＝照舊收卡（設計 2b 節）：常數 true 與 false 一步都不能不同。「本店 W 還讀得到的損壞」（shortkeep／dupkeep）也固定抽（見檔頭）。
  s.ownBad = null;
  if (bad) {
    s.ownBad = pick(['nocells', 'short', 'nullcell', 'badt', 'jsonbad', 'unpub'].concat(KEEP_CELL ? ['shortkeep', 'dupkeep', 'shortkeep', 'dupkeep'] : []));
    const bEnd = Math.max(480, dueMin - ri(3, 8) * 15), bLen = Math.min(ri(24, 44) * 15, bEnd);   // 金山那天有班、比滿 10 那一刻早收 45–120 分：本店若被誤判成「確定沒排」就會借這個班給寬限
    s.cell.B = { d: { k: 'W', end: bEnd, shift: { id: 'S', name: '一段', start: hm(bEnd - bLen), end: hm(bEnd) } }, p: null };
    s.cell.A = s.ownBad === 'unpub' ? { d: { k: 'unpub' }, p: null }
      : { d: { k: 'corrupt', how: s.ownBad, len: s.ownBad === 'short' ? ri(0, 19) : ri(20, 27), end: Math.max(480, dueMin - ri(3, 8) * 15) }, p: null };
  }
  let now = lastIn + (bad ? ri(10 * 60 + 5, 14 * 60) : ri(8 * 60, 14 * 60)) * 60000;   // 偏後段：多半已滿 10 小時，才有機會走到寬限判斷
  s.ops = [];
  for (let i = 0, k = ri(2, 6); i < k; i++) { s.ops.push([now, rnd() < 0.5 ? pick(['status', 'sweep']) : pick(OPS5), rnd() < (/1$/.test(s.failMode || '') ? 0.6 : 0.3)]); now += ri(1, 150) * 60000 + ri(0, 59) * 1000; }   // [時間, 動作, 這一步名冊讀取是否失敗（只 failMode='ids' 用）]
  return s;
}
function world5(s, src, inject) {
  const aRoster = [Object.assign({}, ME, { name: s.names.A })].concat(s.twinA ? [{ emp_id: 'E02', name: '測試一', key: 'K2', device_id: 'D2', active: 'TRUE' }] : []);
  const bHas = s.kind === 'multi' ? { emp_id: 'B07', name: s.names.B, key: 'KB', device_id: 'DB', active: 'TRUE' }
    : s.kind === 'bInactive' ? { emp_id: 'B07', name: s.names.B, key: 'KB', device_id: 'DB', active: 'FALSE' } : { emp_id: 'B07', name: '測試丙', key: 'KB', device_id: 'DB', active: 'TRUE' };
  const bRoster = [bHas].concat(s.twinB ? [{ emp_id: 'B08', name: '測試 一', key: 'KB8', device_id: 'DB8', active: s.twinB === 'act' ? 'TRUE' : 'FALSE' }] : []);
  const cRoster = [s.cCovers ? { emp_id: 'C03', name: s.names.C, key: 'KC', device_id: 'DC', active: 'TRUE' } : { emp_id: 'C03', name: '測試丁', key: 'KC', device_id: 'DC', active: 'TRUE' }]
    .concat(s.twinC ? [{ emp_id: 'C04', name: '測試一', key: 'KC4', device_id: 'DC4', active: 'TRUE' }] : []);
  const peers = { SS_B: { roster: bRoster, events: s.bEv.map((e) => [e[0], 'B07', e[1]]) } };
  if (s.nStores === 3) peers.SS_C = { roster: cRoster, events: [] };
  const props = { REQ_BIND_FROM: 'off', REST_CAP_ON: s.cap };
  if (s.cap8) props.CAP8_REST_ON = '1';
  const m = make({ now: s.ops[0][0], props, self: { roster: aRoster, events: s.aEv.map((e) => [e[0], 'E01', e[1]]) }, peers });
  m.run(src.replace('var CAP_SINGLE_STORES = 9;', 'var CAP_SINGLE_STORES = ' + s.nStores + ';'));
  m.sb.REST_PEERS_ = [{ code: 'mztjs', ss: 'SS_B' }].concat(s.nStores === 3 ? [{ code: 'mztgf', ss: 'SS_C' }] : []).concat([{ code: 'gf', ss: 'SELF' }]);
  const sh = m.self.insertSheet('sched_pub');
  sh.appendRow(['store', 'period', 'seq', 'data', 'last_op', 'updated_at']);
  ['A', 'B', 'C'].forEach((k) => {
    if (k === 'C' && s.nStores !== 3) return;
    const d = pubData5(S5[k].id, s.cell[k]);
    if (d) sh.appendRow([S5[k].alias, 'T01', 1, typeof d === 'string' ? d : JSON.stringify(d), 'op', OLDPUB5]);
  });
  m.__hits = 0;
  if (inject && s.failMode === 'read') {   // 整個情境都失敗（快取不會讓它漏掉）：基準與新版都注入
    const o = m.sb.capGraceRosterRead_;
    m.sb.capGraceRosterRead_ = function (id) { if (id !== 'SELF') { m.__hits++; m.__hr = (m.__hr || 0) + 1; throw new Error('隨機讀取失敗(read)'); } return o.apply(this, arguments); };
  }
  if (inject && s.failMode === 'ids' && typeof m.sb.capGraceRosterIds_ === 'function') {   // 逐步失敗（基準版沒有這支＝不會被呼叫）
    const o = m.sb.capGraceRosterIds_;
    m.sb.capGraceRosterIds_ = function (id) { if (m.__fail && id !== 'SELF') { m.__hits++; m.__hi = (m.__hi || 0) + 1; throw new Error('隨機讀取失敗(ids)'); } return o.apply(this, arguments); };
  }
  // 先失敗後成功（2026-12-15）：m.__armed 為 ropen1／sched1／load1 時，那一步的第一次對應讀取失敗，之後（同一步、之後的步驟）都正常；每次失敗 m.__fired++
  if (inject && (s.failMode === 'ropen1' || s.failMode === 'sched1' || s.failMode === 'load1')) {
    m.__fired = 0; m.__armed = null;
    const fire = (mode) => { if (m.__armed === mode) { m.__armed = null; m.__fired++; return true; } return false; };
    const withOpenFail = (pred, f, args, self) => { const sa = m.sb.SpreadsheetApp, oo = sa.openById;
      m.sb.SpreadsheetApp = Object.assign({}, sa, { openById: (id) => { if (pred(id)) throw new Error('打不開（第一次）'); return oo.call(sa, id); } });
      try { return f.apply(self, args); } finally { m.sb.SpreadsheetApp = sa; } };
    if (s.failMode === 'ropen1') {   // 名冊第一次開表失敗（真的在 capGraceRosterRead_ 裡失敗：失敗會記進同次執行記憶，跟正式環境一樣）
      const o = m.sb.capGraceRosterRead_;
      m.sb.capGraceRosterRead_ = function (id) { return fire('ropen1') ? withOpenFail(() => true, o, arguments, this) : o.apply(this, arguments); };
    }
    if (s.failMode === 'sched1') {   // 本店班表第一次讀取丟例外（capSchedEnd_ 吞掉＋計一次讀取出錯）
      const o = m.sb.capGraceSched_;
      m.sb.capGraceSched_ = function (alias, p, ck) { if (!ck && fire('sched1')) throw new Error('讀班表逾時（第一次）'); return o.apply(this, arguments); };
    }
    if (s.failMode === 'load1') {   // 打不開光復試算表（capGraceLoad_ 轉成 null、不丟錯）
      const o = m.sb.capGraceLoad_;
      m.sb.capGraceLoad_ = function (ck) { return (!ck || ck === 'capgr1:') && fire('load1') ? withOpenFail((id) => id === 'SELF', o, arguments, this) : o.apply(this, arguments); };
    }
  }
  return m;
}
/** 模型的預期：這一步（基準版世界 a 還沒鎖）該不該給寬限 → null／'own'（本店有班）／'other'（本店完全沒排、別店恰一家） */
function expect5(s, a, now, failNow) {
  // 名冊條件：本店只有他一筆；每一家別店至多一筆在職；至少一家別店有他（B：kind＝multi；C：cCovers）
  const inB = s.kind === 'multi', inC = s.cCovers;
  if (s.cap !== '2' || s.twinA || (inB && s.twinB === 'act') || (inC && s.twinC) || !(inB || inC)) return null;
  if (s.failMode === 'read' || (s.failMode === 'ids' && failNow)) return null;
  if (s.cap8 && (s.cell.A.d.k === 'H' || s.cell.A.d.k === 'R')) return null;   // 休息日、例假 8 小時門檻日：不給寬限（上班卡那天本店那一格是 H／R）
  let r;
  try { const ss = a.sb.getSS(); r = a.sb.capJudge_(a.sb.capEventsFor_(ss, ME, now, null), now, a.sb.capMakeFill_('E01'), a.sb.capBreak_(), a.sb.capLeavesFor_(ss, ME, now)); } catch (e) { return null; }
  if (r.lock || !r.due || r.due.store) return null;
  const late = (end) => end !== null && r.due.at - end > 30 * 60000;
  const own = schedAt5(s.cell.A, r.due.in);
  if (own.k === 'w') return late(own.end) ? 'own' : null;
  if (own.k !== 'none') return null;                         // 有排對不到、判不了 → 不看別家店
  const xs = (inB ? [schedAt5(s.cell.B, r.due.in)] : []).concat(inC ? [schedAt5(s.cell.C, r.due.in)] : []);   // 名冊有他的別家店
  if (xs.some((x) => x.k === 'bad')) return null;            // 任何一家別店判不了 → 整個照舊
  const others = xs.filter((x) => x.k === 'w');
  return others.length === 1 && late(others[0].end) ? 'other' : null;
}
const stat5 = { onceFired: {}, onceFiredWant: 0, corrupt: {}, corruptSteps: 0, corruptSharp: 0, n: 0, same: 0, own: 0, other: 0, ops: {}, bad: [], missed: [], failHits: 0, hitsRead: 0, hitsIds: 0, failScn: 0, byCap: {}, steps: 0 };
if (!HAS_MULTI) console.log('第五輪略過：這份 Cap10.gs 沒有 CAP_GRACE_MULTI_ON');
for (let k = 0; HAS_MULTI && k < NR5; k++) {
  const s = genScenario5();
  const on = world5(s, setMulti(NEW_RAW, true), true), off = world5(s, setMulti(NEW_RAW, false), true);
  stat5.n++; stat5.byCap[s.cap] = (stat5.byCap[s.cap] || 0) + 1;
  if (s.failMode) stat5.failScn++;
  if (s.ownBad) stat5.corrupt[s.ownBad] = (stat5.corrupt[s.ownBad] || 0) + 1;
  let verdict = 'same';
  for (let i = 0; i < s.ops.length; i++) {
    const [t, op, fail] = s.ops[i];
    on.setNow(t); off.setNow(t); on.__fail = off.__fail = fail;
    const want = expect5(s, off, t, fail);
    if (s.ownBad && GRACE_OPS5.indexOf(op) >= 0) { ASSUME_NONE5 = true; const w2 = expect5(s, off, t, fail); ASSUME_NONE5 = false; if (w2 !== null) stat5.corruptSharp++; }
    const isOnce = fail && (s.failMode === 'ropen1' || s.failMode === 'sched1' || s.failMode === 'load1');
    if (isOnce) { on.__armed = off.__armed = s.failMode; }   // 在模型自己讀名冊之後才上膛（免得注入落在模型的讀取上）
    const fired0 = on.__fired || 0;
    let rn, ro;
    try { rn = JSON.stringify(runOp(on, op)); } catch (e) { rn = 'THROW ' + e.message; }
    try { ro = JSON.stringify(runOp(off, op)); } catch (e) { ro = 'THROW ' + e.message; }
    stat5.steps++; if (s.ownBad) stat5.corruptSteps++;
    const same = rn === ro && snap(on) === snap(off);
    on.__armed = off.__armed = null;
    const firedNow = (on.__fired || 0) > fired0;   // 這一步的判斷裡讀取出過錯（先失敗後成功）→ 一律照舊：必須跟常數 false 完全相同
    if (firedNow) { stat5.onceFired[s.failMode] = (stat5.onceFired[s.failMode] || 0) + 1; stat5.onceFiredWant += want !== null && GRACE_OPS5.indexOf(op) >= 0 ? 1 : 0; }
    const expected = want !== null && GRACE_OPS5.indexOf(op) >= 0 && !firedNow;
    if (same && expected) { verdict = 'missed'; stat5.missed.push([k, s, i, op, want]); break; }
    if (!same) {
      if (expected) { stat5[want]++; stat5.ops[op] = (stat5.ops[op] || 0) + 1; verdict = 'allowed'; }
      else { verdict = 'bad'; stat5.bad.push([k, s, i, op, rn.slice(0, 200), ro.slice(0, 200)]); }
      break;
    }
  }
  if (verdict === 'same') stat5.same++;
  stat5.failHits += on.__hits; stat5.hitsRead += on.__hr || 0; stat5.hitsIds += on.__hi || 0;
}
if (HAS_MULTI) {
  console.log('第五輪 多店寬限（常數 true 對 false）：' + stat5.n + ' 組、' + stat5.steps + ' 步（REST_CAP_ON 分布 ' + JSON.stringify(stat5.byCap) + '），到結束完全相同 ' + stat5.same +
    '，差異都在預期類別 ' + (stat5.own + stat5.other) + '（本店有班晚超過 30 分 ' + stat5.own + '、本店完全沒排＋別店恰一家晚超過 30 分 ' + stat5.other + '；動作 ' + JSON.stringify(stat5.ops) + '），' +
    '不該有的差異 ' + stat5.bad.length + '，預期有寬限卻沒差異 ' + stat5.missed.length + '；名冊讀取失敗注入 ' + stat5.failScn + ' 組、實際丟錯 ' + stat5.failHits + ' 次（capGraceRosterRead_ ' + stat5.hitsRead + '、capGraceRosterIds_ ' + stat5.hitsIds + '）\n' +
    '  第五輪補強：先失敗後成功（本店班表、光復試算表、名冊第一次開表）實際失敗 ' + JSON.stringify(stat5.onceFired) + '（其中若不失敗本來預期有寬限的步驟 ' + stat5.onceFiredWant + ' 步，這些步驟一律要求跟常數 false 相同）；' +
    '本店班表損壞 ' + Object.keys(stat5.corrupt).reduce((a, k) => a + stat5.corrupt[k], 0) + ' 組 ' + JSON.stringify(stat5.corrupt) + '、' + stat5.corruptSteps + ' 步（別家店確定有班、本店判不了：不得有任何差異；其中「若誤判成確定沒排本來會給寬限」的步驟 ' + stat5.corruptSharp + ' 步＝這組測試的銳利度）' + (KEEP_CELL ? '【含 shortkeep／dupkeep】' : ''));
  stat5.bad.slice(0, 4).forEach((x) => console.log('  第五輪不該有 #' + x[0] + ' 第 ' + x[2] + ' 步 ' + x[3] + ' ' + JSON.stringify(Object.assign({}, x[1], { aEv: undefined, bEv: undefined, ops: undefined })).slice(0, 500) + '\n    新=' + x[4] + '\n    舊=' + x[5]));
  stat5.missed.slice(0, 4).forEach((x) => console.log('  第五輪該有寬限卻沒有 #' + x[0] + ' 第 ' + x[2] + ' 步 ' + x[3] + ' 預期=' + x[4] + ' ' + JSON.stringify(Object.assign({}, x[1], { aEv: undefined, bEv: undefined, ops: undefined })).slice(0, 500)));
}
process.exit(off.diff.length || on.bad.length || other.diff.length || bad4.length || stat5.bad.length || stat5.missed.length || (HAS_MULTI && (stat5.own + stat5.other) === 0) ? 1 : 0);
