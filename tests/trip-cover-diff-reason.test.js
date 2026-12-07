// 出差單蓋住卡差（2026-12-07 主管）：打卡跟核定的差距整段落在這位同仁「已核准出差單」時段裡（本店或別家）＝已說明，不用選原因。
// 實例（2026-12-05 前後，人名工號不進 repo）：總部同仁支援美村，美村上班卡 17:00、美村核定 17:45–21:30；她有一張總部的已核准出差單 17:00–17:45。
//   改之前：上班卡早 45 分要選原因。改之後（開關 REQ_CARD_TRIP_COVER＝'1'）：不用選。
// 只免「選原因」這一道：核定時數、遲到早退、加班、滿 8 小時都不動（這支只看 reqBindCheck_ 的回應；寫進去的列另由 Code.gs 照舊算）。
// 開關沒開或填錯＝跟改之前（TRIPCOVER_BASE，預設這次改動前的 origin/main 27810c3）的 Requests.gs 逐位元組相同（回應 JSON 相同）。
// 共用純函式 tripCoverLeft_：Requests.gs 與營運系統 web/modules/duty/trip-cover.js 那一段逐字相同，這裡釘 sha256（營運系統 test/server/trip-cover.test.js 釘同一個值）。
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const BASE = process.env.TRIPCOVER_BASE || '27810c3';
const codeSrc = fs.readFileSync(ROOT + '/apps-script/Code.gs', 'utf8');
const newSrc = fs.readFileSync(ROOT + '/apps-script/Requests.gs', 'utf8');
let oldSrc = null;
try { oldSrc = cp.execFileSync('git', ['-C', ROOT, 'show', BASE + ':apps-script/Requests.gs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
catch (e) { console.error('讀不到舊版 ' + BASE + ' 的 Requests.gs（淺複製？）：' + e.message); process.exit(1); }
assert.ok(!/tripCoverLeft_/.test(oldSrc), 'TRIPCOVER_BASE 指錯版本（舊版不應該已經有 tripCoverLeft_）');

// ── 共用純函式：區塊逐字相同、sha256 釘住 ──
const TRIP_COVER_SHA = '5f6e3a60c8139231d58b121f88f36064438c22e50b6a8ef6ffbf51ebd8ab99d5';
const blockOf = (src) => { const i = src.indexOf('/* <trip-cover v2>'), j = src.indexOf('</trip-cover v2> */'); assert.ok(i >= 0 && j > i, '找不到 trip-cover 區塊'); return src.slice(i, j + '</trip-cover v2> */'.length); };
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const SO = process.env.STOREOPS_ROOT;
const frozenPath = path.join(__dirname, 'fixtures', 'storeops-trip-cover.js');
const soPath = SO ? path.join(SO, 'web', 'modules', 'duty', 'trip-cover.js') : frozenPath;

function extract(src, name) {
  const i = src.indexOf('function ' + name + '('); if (i < 0) throw new Error('找不到 ' + name);
  let d = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) { j++; break; } }
  return src.slice(i, j);
}
function extractConst(src, name) {
  const i = src.indexOf('const ' + name + ' = ['); const j = src.indexOf('];', i);
  return src.slice(i, j + 2).replace('const ', 'var ');
}
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓ ' + name); };

const D = '2026-12-05';
const ms = (hm, d) => Date.parse((d || D) + 'T' + (hm.length === 5 ? hm + ':00' : hm) + '+08:00');
const P = (a, b, d2) => ({ startMs: ms(a), endMs: ms(b, d2) });
const S = (a, b, d2) => ({ inMs: a ? ms(a) : null, outMs: b ? ms(b, d2) : null });
function sheet(rows) { return { data: rows.map((r) => r.slice()) }; }
const EV_H = ['ts', 'emp_id', 'type', 'status', 'mirror_src'];
const AP_H = ['date', 'emp_id', 'name', 'approved_hours', 'periods', 'entered_at', 'mirror_src'];

/** books：{店代碼: {roster:[[id,名,active]], events, approved, requests:[{...}], broken?}}；self＝這次核定的店 */
function makeEnv(src, books, self, props0) {
  const props = Object.assign({ REQ_RELAX_DOC: 'off' }, props0 || {});
  const opened = [];
  const sb = {
    console, Date, JSON, Math, String, Number, isNaN, isFinite, parseInt, parseFloat, Object, Array, RegExp, Error,
    CONFIG: {}, Logger: { log() {} },
    readSheetAsObjects: (sh) => {
      if (!sh) throw new Error('no sheet');
      const h = sh.data[0] || [];
      return { headers: h, rows: sh.data.slice(1).map((r, i) => { const o = { __rowIndex: i + 2 }; h.forEach((k, j) => { o[k] = r[j] === undefined ? '' : r[j]; }); return o; }) };
    },
    normCellDate: (v) => String(v), normCellTs: (v) => String(v),
    nowTaipeiIso: () => '2026-12-07T10:00:00+08:00', todayTaipeiStr: () => '2026-12-07',
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
  };
  vm.createContext(sb);
  vm.runInContext([extractConst(codeSrc, 'LEAVE_TYPES'), extract(codeSrc, 'findManagerByKey'), extract(codeSrc, 'actingName_'), extract(codeSrc, 'sheetSafeText_'),
                   extract(codeSrc, 'findRosterByEmpId'), extract(codeSrc, 'gapExplainedByBreak'), src].join('\n'), sb);
  const mk = (code) => {
    const b = books[code];
    return {
      id: code, getId: () => 'ss-' + code,
      getSheetByName: (nm) => {
        if (!b) return null;
        if (nm === 'roster') return sheet([['emp_id', 'name', 'active']].concat(b.roster || []));
        if (nm === 'events') return sheet([EV_H].concat(b.events || []));
        if (nm === 'approved') return sheet([AP_H].concat(b.approved || []));
        return null;
      },
    };
  };
  sb.REST_PEERS_ = Object.keys(books).map((c) => ({ code: c, ss: 'ss-' + c }));
  sb.restName_ = (x) => String(x || '').replace(/\s+/g, '');
  sb.getSS = () => mk(self);
  sb.SpreadsheetApp = { openById: (id) => { const c = id.slice(3); opened.push(c); if (books[c] && books[c].broken) throw new Error('打不開'); return mk(c); } };
  sb.readEventsSince = (sh) => sb.readSheetAsObjects(sh);
  sb.buildLatestApprovedMap = (rows) => { const m = {}; rows.forEach((r) => { (m[r.date] = m[r.date] || {})[r.emp_id] = r; }); return m; };
  sb.reqRows_ = (ss) => ((books[ss.id] || {}).requests || []).map((r) => Object.assign({}, r));
  sb.__opened = opened;
  return sb;
}
const ON = { REQ_CARD_TRIP_COVER: '1' };
const J = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

// ── 美村實例（假名）──
const NM = '測試同仁';
const trip = (s, e, o) => Object.assign({ id: 't' + s + e, emp_id: 'HQ-01', name: NM, kind: 'trip', date: D, leave_type: '出差', start: s, end: e, hours: Math.round(((ms(e) - ms(s)) / 3600000) * 100) / 100, status: 'approved' }, o || {});
const mcIn = [[D + 'T17:00:00+08:00', 'MC-01', 'in', 'ok', ''], [D + 'T21:30:00+08:00', 'MC-01', 'out', 'ok', '']];
function books(o) {
  o = o || {};
  return {
    mztmc: { roster: [['MC-01', NM, 'true']], events: mcIn, approved: [], requests: o.mcReqs || [] },
    hq: { roster: [['HQ-01', NM, 'true'], ['HQ-09', '別人', 'true']], events: o.hqEvents || [], approved: o.hqApproved || [], requests: o.hqReqs || [], broken: !!o.hqBroken },
    gf: { roster: [['GF-01', NM, 'true']], events: [], approved: [], requests: o.gfReqs || [] },
  };
}
/** 美村這次送出：核定 periods、打卡 segs（預設 17:45–21:30／17:00–21:30） */
function mcCheck(sb, extra, periods, segs, hours) {
  return sb.reqBindCheck_(sb.getSS(), 'MC-01', D, hours == null ? 3.75 : hours, periods || [P('17:45', '21:30')], segs || [S('17:00', '21:30')], null,
    Object.assign({ name: NM, rows: sb.reqRows_(sb.getSS()), leaves: [], trip_hours: 0, acting: true }, extra || {}));
}
const NEW = (b, p) => makeEnv(newSrc, b, 'mztmc', p);
const OLD = (b, p) => makeEnv(oldSrc, b, 'mztmc', p);
const needCards = (r) => (r && r.error === 'need_diff_reason' ? J(r.cards).map((c) => c.side + ' ' + c.card + '/' + c.core) : r && r.error ? 'ERR:' + r.error : 'pass');

ok('T00 共用區塊：Requests.gs 那段＝營運系統凍結副本那段（逐字），sha256＝釘住的值' + (SO ? '；這次另外讀 STOREOPS_ROOT，也要相同' : ''), () => {
  const g = blockOf(newSrc), f = blockOf(fs.readFileSync(frozenPath, 'utf8'));
  assert.strictEqual(sha(g), TRIP_COVER_SHA, 'Requests.gs 區塊 sha256 變了（改了要同步營運系統、兩邊一起改釘的值）：' + sha(g));
  assert.strictEqual(sha(f), TRIP_COVER_SHA, '凍結副本的區塊 sha256');
  if (SO) assert.strictEqual(sha(blockOf(fs.readFileSync(soPath, 'utf8'))), TRIP_COVER_SHA, 'STOREOPS_ROOT 的 trip-cover.js 區塊');
});

ok('T01 實例：卡 17:00／核定 17:45／別家（總部）已核准出差 17:00–17:45 → 開關開不要原因；開關關（舊版／新版）要原因、回應逐字相同', () => {
  const b = books({ hqReqs: [trip('17:00', '17:45')] });
  assert.strictEqual(mcCheck(NEW(b, ON)), null);
  const o = mcCheck(OLD(b)), nOff = mcCheck(NEW(b));
  assert.deepStrictEqual(needCards(o), ['in 17:00/17:45']);
  assert.strictEqual(JSON.stringify(nOff), JSON.stringify(o), '開關關＝跟舊版逐字相同');
});
ok('T02 出差只到 17:30（差距沒整段蓋住）→ 要原因；回應跟舊版逐字相同（沒有卡被拿掉＝不多 trip_cover）', () => {
  const b = books({ hqReqs: [trip('17:00', '17:30')] });
  const r = mcCheck(NEW(b, ON));
  assert.deepStrictEqual(needCards(r), ['in 17:00/17:45']);
  assert.strictEqual(JSON.stringify(r), JSON.stringify(mcCheck(OLD(b))));
});
ok('T03 出差單待審／退回／作廢／本人取消 → 要原因', () => {
  ['pending', 'rejected', 'void', 'cancelled'].forEach((st) => {
    const b = books({ hqReqs: [trip('17:00', '17:45', { status: st })] });
    assert.deepStrictEqual(needCards(mcCheck(NEW(b, ON))), ['in 17:00/17:45'], st);
  });
});
ok('T04 下班卡晚：卡 17:45–22:30、核定 17:45–21:30，出差 21:30–22:30 蓋住核定結束到下班卡 → 不要；出差 21:40–22:30 → 要', () => {
  const segs = [S('17:45', '22:30')];
  assert.strictEqual(mcCheck(NEW(books({ hqReqs: [trip('21:30', '22:30')] }), ON), null, null, segs), null);
  assert.deepStrictEqual(needCards(mcCheck(NEW(books({ hqReqs: [trip('21:40', '22:30')] }), ON), null, null, segs)), ['out 22:30/21:30']);
});
ok('T05 兩張出差單相連（17:00–17:20＋17:20–17:45，同一家或一家一張）蓋住 → 不要；中間差 5 分（17:20／17:25 起）→ 要', () => {
  assert.strictEqual(mcCheck(NEW(books({ hqReqs: [trip('17:00', '17:20'), trip('17:20', '17:45')] }), ON)), null);
  const ownT = Object.assign(trip('17:20', '17:45'), { emp_id: 'MC-01' });
  // 本店的出差單要照舊登記進核定（核定加嚴規則 3），所以這組帶 leaves 出差 0.42
  assert.strictEqual(mcCheck(NEW(books({ hqReqs: [trip('17:00', '17:20')], mcReqs: [ownT] }), ON), { leaves: [{ type: '出差', hours: 0.42 }], trip_hours: 0.42 }), null);
  assert.deepStrictEqual(needCards(mcCheck(NEW(books({ hqReqs: [trip('17:00', '17:20'), trip('17:25', '17:45')] }), ON))), ['in 17:00/17:45']);
});
ok('T06 本店已核准出差單蓋住 → 不要，而且不去開別家（本店蓋得住就不讀）', () => {
  const ownT = Object.assign(trip('17:00', '17:45'), { emp_id: 'MC-01' });
  const sb = NEW(books({ mcReqs: [ownT] }), ON);
  assert.strictEqual(mcCheck(sb, { leaves: [{ type: '出差', hours: 0.75 }], trip_hours: 0.75 }), null);
  assert.deepStrictEqual(J(sb.__opened), []);
});
ok('T07 兩張卡只蓋到一張：只問剩下那張（cards 只剩下班卡、多 trip_cover:1、訊息只列下班卡）', () => {
  const r = mcCheck(NEW(books({ hqReqs: [trip('17:00', '17:45')] }), ON), null, null, [S('17:00', '22:30')]);
  assert.deepStrictEqual(needCards(r), ['out 22:30/21:30']);
  assert.strictEqual(r.trip_cover, 1);
  assert.ok(/下班卡 22:30/.test(r.message) && !/上班卡/.test(r.message), r.message);
  assert.strictEqual(r.diff_min, 60);
});
ok('T08 開關值不是剛好 \'1\'（\'0\'、\'true\'、\' 1\'、\'yes\'、空白、沒設）＝關：回應跟舊版逐字相同', () => {
  const b = books({ hqReqs: [trip('17:00', '17:45')] });
  const o = JSON.stringify(mcCheck(OLD(b)));
  ['0', 'true', ' 1', '1 ', 'yes', '', 'on', 'TRUE', '01'].forEach((v) => assert.strictEqual(JSON.stringify(mcCheck(NEW(b, { REQ_CARD_TRIP_COVER: v }))), o, JSON.stringify(v)));
  assert.strictEqual(JSON.stringify(mcCheck(NEW(b))), o);
});
ok('T09 已填原因 → 開關開關都放行（跟舊版一樣），也不去讀別家', () => {
  const b = books({ hqReqs: [trip('17:00', '17:30')] });
  const sb = NEW(b, ON);
  assert.strictEqual(mcCheck(sb, { diff_reason: '上班卡 17:00：主管同意' }), null);
  assert.strictEqual(mcCheck(OLD(b), { diff_reason: '上班卡 17:00：主管同意' }), null);
  assert.deepStrictEqual(J(sb.__opened), []);
});
ok('T10 讀不到別家（總部打不開）→ 照舊要原因（不誤放）', () => {
  assert.deepStrictEqual(needCards(mcCheck(NEW(books({ hqReqs: [trip('17:00', '17:45')], hqBroken: true }), ON))), ['in 17:00/17:45']);
});
ok('T11 不同單位（小辛辣光復的出差單、墨竹亭的卡）不讀（同滿 8 小時的跨店讀法）→ 要原因', () => {
  const g = Object.assign(trip('17:00', '17:45'), { emp_id: 'GF-01' });
  assert.deepStrictEqual(needCards(mcCheck(NEW(books({ gfReqs: [g] }), ON))), ['in 17:00/17:45']);
});
ok('T12 別家已核定（核定時數已含出差）也照樣認那家已核准出差單的時段', () => {
  const b = books({ hqReqs: [trip('17:00', '17:45')], hqApproved: [[D, 'HQ-01', NM, 0.75, '', 'x', '']] });
  assert.strictEqual(mcCheck(NEW(b, ON)), null);
});
ok('T13 打卡有秒：17:00:40 上班（顯示 17:00）→ 蓋住；16:59:30（顯示 16:59，比出差早 1 分）→ 要', () => {
  const b = () => books({ hqReqs: [trip('17:00', '17:45')] });
  assert.strictEqual(mcCheck(NEW(b(), ON), null, null, [S('17:00:40', '21:30')]), null);
  assert.deepStrictEqual(needCards(mcCheck(NEW(b(), ON), null, null, [S('16:59:30', '21:30')])), ['in 16:59/17:45']);
});
ok('T14 跨午夜：核定 18:00–23:30、下班卡隔天 00:40，別家出差 23:30–01:00 → 不要；出差 23:30–00:30 → 要', () => {
  const D2 = '2026-12-06';
  const segs = [S('18:00', '00:40', D2)], periods = [P('18:00', '23:30')];
  assert.strictEqual(mcCheck(NEW(books({ hqReqs: [trip('23:30', '01:00', { hours: 1.5 })] }), ON), null, periods, segs, 5.5), null);
  assert.deepStrictEqual(needCards(mcCheck(NEW(books({ hqReqs: [trip('23:30', '00:30', { hours: 1 })] }), ON), null, periods, segs, 5.5)), ['out 00:40/23:30']);
});
ok('T15 只檢查一批（Mac mini 帶別家摘要 peer_given）：摘要有 tsp → 不要；舊摘要沒有 tsp → 要（照舊）；格式不對的 tsp 丟掉', () => {
  const run = (given) => {
    const sb = NEW(books({}), ON);
    sb.READ_MEMO_ = {};
    sb.REQ_PEER_GIVEN_ = sb.reqPeerGivenParse_(given, D);
    try { return mcCheck(sb); } finally { sb.READ_MEMO_ = null; sb.REQ_PEER_GIVEN_ = null; }
  };
  const p = (x) => ({ hq: { date: D, people: { [NM]: Object.assign({ w: false, r: 0, work: 0, lv: 0, ot: 0, fs: null, tp: 0.75 }, x) } } });
  assert.strictEqual(run(p({ tsp: ['17:00-17:45'] })), null);
  assert.deepStrictEqual(needCards(run(p({}))), ['in 17:00/17:45']);
  assert.deepStrictEqual(needCards(run(p({ tsp: ['17:00-17:45 ', '1700-1745', 3, '17:00-17:45;x'] }))), ['in 17:00/17:45']);
});
ok('T16 reqPeerOne_／別家摘要：開關關＝回傳跟舊版逐字相同；開關開只多 tsp（其他欄不變、不參與滿 8 小時合計）', () => {
  const cases = [
    [], [trip('17:00', '17:45')], [trip('17:00', '17:45', { status: 'pending' })], [trip('09:00', '12:00'), trip('13:00', '15:00')],
    [trip('17:00', '17:45'), { id: 'l1', emp_id: 'HQ-01', name: NM, kind: 'leave', date: D, leave_type: '事假', start: '09:00', end: '10:00', hours: 1, status: 'approved' }],
    [Object.assign(trip('17:00', '17:45'), { start: '', end: '' })],
  ];
  const evs = [[], [[D + 'T09:00:00+08:00', 'HQ-01', 'in', 'ok', '']]];
  const apps = [{}, { 'HQ-01': { approved_hours: 3, periods: '09:00-12:00' } }];
  cases.forEach((reqs, i) => evs.forEach((ev, k) => apps.forEach((ap, m) => {
    const sbN = NEW(books({}), {}), sbO = OLD(books({})), sbOn = NEW(books({}), ON);
    const a = J(sbO.reqPeerOne_(['HQ-01'], D, ev.map((e) => ({ ts: e[0], emp_id: e[1], type: e[2], status: e[3], mirror_src: '' })), ap, reqs));
    const bOff = J(sbN.reqPeerOne_(['HQ-01'], D, ev.map((e) => ({ ts: e[0], emp_id: e[1], type: e[2], status: e[3], mirror_src: '' })), ap, reqs));
    const bOn = J(sbOn.reqPeerOne_(['HQ-01'], D, ev.map((e) => ({ ts: e[0], emp_id: e[1], type: e[2], status: e[3], mirror_src: '' })), ap, reqs));
    const tag = i + '/' + k + '/' + m;
    assert.deepStrictEqual(bOff, a, '關 ' + tag);
    if (a === null) { assert.strictEqual(bOn, null, '開 null ' + tag); return; }
    const rest = Object.assign({}, bOn); delete rest.tsp;
    assert.deepStrictEqual(rest, a, '開（拿掉 tsp）' + tag);
    const want = reqs.filter((r) => r.kind === 'trip' && r.status === 'approved' && r.start && r.end).map((r) => r.start + '-' + r.end);
    assert.deepStrictEqual(bOn.tsp, want.length ? want : undefined, '開 tsp ' + tag);
  })));
  // 滿 8 小時用到的合計（reqPeerDay_）開關開關一樣（只多 tsp）
  const b = books({ hqReqs: [trip('17:00', '17:45')] });
  const off = J(NEW(b, {}).reqPeerDay_(NM, D)), on = J(NEW(b, ON).reqPeerDay_(NM, D)), old = J(OLD(b).reqPeerDay_(NM, D));
  assert.deepStrictEqual(off, old);
  assert.deepStrictEqual(on.tsp, ['17:00-17:45']); delete on.tsp; assert.deepStrictEqual(on, old);
});
ok('T17 mgr_approve_check 回應：有卡被蓋掉才帶 cards＋trip_cover；最上層開著才多 trip_cover:true；關＝跟舊版一樣', () => {
  const run = (src, props, r) => {
    const sb = makeEnv(src, books({}), 'mztmc', props);
    sb.reqMgrApproveHome_ = () => r;
    const out = J(sb.reqMgrApproveCheck_({ mgr_key: 'MK', acting_name: 'x', date: D, items: [{ emp_id: 'MC-01' }] }));
    delete out.timing;
    return out;
  };
  const cut = { ok: false, error: 'need_diff_reason', cards: [{ side: 'out', card: '22:30', core: '21:30', min: 60 }], diff_min: 60, message: 'm', trip_cover: 1 };
  const plain = { ok: false, error: 'need_diff_reason', cards: [{ side: 'in', card: '17:00', core: '17:45', min: 45 }], diff_min: 45, message: 'm' };
  assert.deepStrictEqual(run(newSrc, ON, cut), { ok: true, date: D, results: [{ emp_id: 'MC-01', ok: false, error: 'need_diff_reason', message: 'm', diff_min: 60, cards: cut.cards, trip_cover: 1 }], trip_cover: true });
  assert.deepStrictEqual(run(newSrc, ON, plain), { ok: true, date: D, results: [{ emp_id: 'MC-01', ok: false, error: 'need_diff_reason', message: 'm', diff_min: 45 }], trip_cover: true });
  assert.deepStrictEqual(run(newSrc, {}, plain), run(oldSrc, {}, plain));
  assert.deepStrictEqual(run(newSrc, {}, { ok: true, approved_hours: 3.75, status_text: '正常' }), run(oldSrc, {}, { ok: true, approved_hours: 3.75, status_text: '正常' }));
});

// ── 前後端對照：同一組輸入，打卡端（reqCardDiffs_＋reqTripCoverCards_，含讀別家）與營運系統（core-calc cardDiffs＋trip-cover.js）剩下的卡逐張相同 ──
ok('T18 前後端對照（隨機 4000 組：一或兩段核定、一或兩段打卡、本店／別家出差單、各種狀態、跨午夜）', () => {
  const corePath = SO ? path.join(SO, 'web', 'modules', 'duty', 'core-calc.js') : path.join(__dirname, 'fixtures', 'storeops-core-calc.js');
  const CC = require(corePath), TC = require(soPath);
  let seed = 20261207, diff = [], cov = { n: 0, cut: 0, all: 0, none: 0, peer: 0 };
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const R = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const hm = (m) => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  const sbOn = NEW(books({}), ON);
  for (let i = 0; i < 4000; i++) {
    const st = R(8, 20) * 60 + R(0, 3) * 15, len = R(2, 9) * 60;
    const periods = rnd() < 0.3 ? [[st, st + Math.floor(len / 2)], [st + Math.floor(len / 2) + 60, st + len + 60]] : [[st, st + len]];
    const last = periods[periods.length - 1][1];
    const pin = st + R(-120, 60), pout = last + R(-60, 150);
    const segs = rnd() < 0.15 ? [[pin, null]] : rnd() < 0.1 ? [[null, pout]] : [[pin, pout]];
    const trips = [];
    const nT = R(0, 3);
    for (let k = 0; k < nT; k++) {
      const anchor = rnd() < 0.5 ? pin : pout;      // pin 可能是負的（前一天晚上）：hm() 取時鐘時間
      let a = anchor + R(-40, 20), b = a + R(5, 120);
      if (rnd() < 0.4) { const lo = anchor === pin ? Math.min(pin, st) : Math.min(pout, last), hi = anchor === pin ? Math.max(pin, st) : Math.max(pout, last); a = lo - R(0, 2) * 10; b = hi + R(-1, 2) * 5; if (b <= a) b = a + 5; }   // 剛好蓋住、差一點蓋住
      trips.push({ s: a, e: b, st: rnd() < 0.8 ? 'approved' : rnd() < 0.5 ? 'pending' : 'void', where: rnd() < 0.5 ? 'own' : 'hq' });
    }
    const dayOf = (m) => (m >= 1440 ? '2026-12-06' : D);
    const Pms = periods.map(([a, b]) => ({ startMs: ms(hm(a), dayOf(a)), endMs: ms(hm(b), dayOf(b)) }));
    const Sms = segs.map(([a, b]) => ({ inMs: a == null ? null : ms(hm(a), dayOf(a)), outMs: b == null ? null : ms(hm(b), dayOf(b)) }));
    const g0 = J(sbOn.reqCardDiffs_(Pms, Sms, null)), gPos = [];
    sbOn.reqCardDiffs_(Pms, Sms, null, gPos, ms('00:00'));
    if (rnd() < 0.15) trips.push({ s: R(1290, 1410), e: R(30, 200), st: 'approved', where: 'prev' });      // 前一天晚上的跨夜單（本店）
    const own = trips.filter((t) => t.where === 'own').map((t) => ({ kind: 'trip', status: t.st, date: D, start: hm(t.s), end: hm(t.e) }));
    const prevRows = trips.filter((t) => t.where === 'prev').map((t) => ({ kind: 'trip', status: 'approved', date: '2026-12-04', start: hm(t.s), end: hm(t.e) }));
    const hqReqs = trips.filter((t) => t.where === 'hq').map((t, k) => trip(hm(t.s), hm(t.e), { id: 'h' + k, status: t.st, hours: Math.round((t.e - t.s) / 60 * 100) / 100 }));
    const sb = NEW(books({ hqReqs }), ON);
    const g = J(sb.reqTripCoverCards_(g0, J(gPos), own.filter((x) => x.status === 'approved'), prevRows, NM, D));
    const fSegs = segs.map(([a, b]) => ({ in: a == null ? null : hm(a), out: b == null ? null : hm(b), cross: a != null && b != null && b >= 1440 && a < 1440 }));
    const f0 = J(CC.cardDiffs(fSegs, periods.map(([a, b]) => ({ start: hm(a), end: hm(b) })), null));
    const f = J(TC.tripCoverCards(fSegs, f0, own.concat(prevRows, hqReqs.map((r) => ({ kind: r.kind, status: r.status, date: r.date, start: r.start, end: r.end }))), D));
    cov.n++;
    if (g.length < g0.length) cov.cut++;
    if (g0.length && !g.length) cov.all++;
    if (!g0.length) cov.none++;
    if (sb.__opened.length) cov.peer++;
    if (JSON.stringify(g0) !== JSON.stringify(f0)) { cov.skip = (cov.skip || 0) + 1; continue; }      // cardDiffs 本身兩邊不同的（例：核定兩段沒重疊時取最近）不在這次範圍
    if (JSON.stringify(g) !== JSON.stringify(f)) diff.push({ i, periods, segs, trips, g, f });
  }
  console.log('   對照：' + JSON.stringify(cov) + '，不同 ' + diff.length);
  diff.slice(0, 3).forEach((d) => console.log('   ✗ ' + JSON.stringify(d)));
  assert.strictEqual(diff.length, 0);
  assert.ok(cov.cut > 400 && cov.all > 200 && cov.peer > 1000, '涵蓋不夠：' + JSON.stringify(cov));
});
ok('T20 跨午夜不分日期的誤放（驗收員 2026-12-07）：這天 23:30–隔天 01:00 的出差單不蓋這天凌晨 00:20 的上班卡（核定 01:00）→ 要原因；前一天晚上 23:30–01:00 的本店跨夜單蓋得住 → 不要；前一天的別家單讀不到 → 照舊要原因', () => {
  const periods = [P('01:00', '05:00')], segs = [S('00:20', '05:00')];
  const sameDay = mcCheck(NEW(books({ hqReqs: [trip('23:30', '01:00', { hours: 1.5 })] }), ON), null, periods, segs, 4);
  assert.deepStrictEqual(needCards(sameDay), ['in 00:20/01:00']);
  assert.strictEqual(JSON.stringify(sameDay), JSON.stringify(mcCheck(OLD(books({ hqReqs: [trip('23:30', '01:00', { hours: 1.5 })] })), null, periods, segs, 4)));
  const ownSame = Object.assign(trip('23:30', '01:00', { hours: 1.5 }), { emp_id: 'MC-01' });
  assert.deepStrictEqual(needCards(mcCheck(NEW(books({ mcReqs: [ownSame] }), ON), { leaves: [{ type: '出差', hours: 1.5 }], trip_hours: 1.5 }, periods, segs, 4)), ['in 00:20/01:00'], '本店同一天的跨夜單也不蓋這天凌晨');
  const ownPrev = Object.assign(trip('23:30', '01:00', { hours: 1.5, date: '2026-12-04' }), { emp_id: 'MC-01' });
  assert.strictEqual(mcCheck(NEW(books({ mcReqs: [ownPrev] }), ON), null, periods, segs, 4), null, '前一天的跨夜單蓋住這天 00:20–01:00');
  assert.deepStrictEqual(needCards(mcCheck(NEW(books({ hqReqs: [trip('23:30', '01:00', { hours: 1.5, date: '2026-12-04' })] }), ON), null, periods, segs, 4)), ['in 00:20/01:00'], '別家前一天的單沒讀＝要原因');
  const ownPrevShort = Object.assign(trip('23:30', '00:50', { hours: 1.33, date: '2026-12-04' }), { emp_id: 'MC-01' });
  assert.deepStrictEqual(needCards(mcCheck(NEW(books({ mcReqs: [ownPrevShort] }), ON), null, periods, segs, 4)), ['in 00:20/01:00'], '前一天的單只到 00:50＝要');
});
ok('T21 本店自己的已核准出差單＋開關關（沒設、\'0\'、\'true\'）→ 回應跟舊版逐字相同（要原因）；開關開 → 不要', () => {
  const ownT = Object.assign(trip('17:00', '17:45'), { emp_id: 'MC-01' });
  const ex = { leaves: [{ type: '出差', hours: 0.75 }], trip_hours: 0.75 };
  const o = mcCheck(OLD(books({ mcReqs: [ownT] })), ex);
  assert.deepStrictEqual(needCards(o), ['in 17:00/17:45']);
  [undefined, '0', 'true'].forEach((v) => assert.strictEqual(JSON.stringify(mcCheck(NEW(books({ mcReqs: [ownT] }), v === undefined ? {} : { REQ_CARD_TRIP_COVER: v }), ex)), JSON.stringify(o), String(v)));
  assert.strictEqual(mcCheck(NEW(books({ mcReqs: [ownT] }), ON), ex), null);
});
ok('T19 mini 核定引擎拿得到同一個開關：relay_pull 的 props 只有剛好 \'1\' 才帶 REQ_CARD_TRIP_COVER（其他值／沒設＝不帶，回應跟改之前一樣）', () => {
  const { make, R: RD } = require('./helpers/gs-sandbox');
  const pull = (v) => {
    const props = { RELAY_KEY: 'RK-0123456789abcdef' }; if (v !== undefined) props.REQ_CARD_TRIP_COVER = v;
    const m = make({ props }); m.run(RD('apps-script/RelayG.gs'));
    const r = m.sb.handleRelayPull_({ relay_key: 'RK-0123456789abcdef', with: { props: true } });
    return J(r.props);
  };
  assert.deepStrictEqual(pull('1'), { REQ_CARD_TRIP_COVER: '1' });
  [undefined, '0', 'true', ' 1', ''].forEach((v) => assert.deepStrictEqual(pull(v), {}, JSON.stringify(v)));
});
console.log('\n' + n + ' 項全部通過');
