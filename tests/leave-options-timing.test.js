/**
 * 請假選項計時（payroll_leave_options × 請求欄位 tm_probe，2026-12-12，perf/leave-opt-timing）。
 *
 * 不可降的標準（主管硬界線：會影響薪資金額的都要擋）：這次只加計時記號與一個「由請求欄位 tm_probe===true 啟用」的包裝；
 *   ・沒帶旗標（或旗標不是布林 true：'true'、1、{}、false、null…）的請求，回應與改版前逐位元組相同，
 *     連試算表格子、開表／找分頁／讀格子的順序與次數、getProperty、CacheService、console 都相同；
 *   ・帶旗標＋管理金鑰（不帶門市範圍或範圍 '*'）：回應 ＝ 改版前的回應 ＋ 最後多一個 _timing；其餘逐位元組相同；
 *     屬性呼叫不新增、跟基準相同（原 handler 本來就會讀 KUANGZHI_FROM，所以不是「零次 getProperty」），探針自己不讀 PAY_TIMING；
 *     _timing 的欄位是 v、action、ms、res、seg、io、cnt（不是只有 seg／io／cnt）；
 *   ・帶旗標但不是管理金鑰（主管金鑰、金鑰錯、帶門市範圍的會計…）：跟沒帶旗標完全一樣（外部審查 2026-12-12 擋項：
 *     _timing 有別店申請分頁列數、集團主檔列數、別店家數，不能給主管看）；
 *   ・薪資試算、開月、鎖定、存工時等其他動作帶旗標，也完全不受影響。
 * 基準固定 origin/main 8907935（Payroll.gs sha1 13ffa16d…＝光復服務中 @382）。假 Apps Script＝tests/helpers/gs-sandbox.js。全部虛構資料。
 * 環境變數 LO_TIMING_NEW＝改拿別的 Payroll.gs 當「新版」（突變驗證用：把包裝改成不看旗標一律加 _timing，B 要紅）。
 */
'use strict';
const path = require('path'), cp = require('child_process'), vm = require('vm'), fs = require('fs'), crypto = require('crypto');
const H = require('./helpers/gs-sandbox');
const cutRecheck = require('./helpers/dup-empid-recheck');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 700) + '\n   應為 ' + String(w).slice(0, 700)); }
};
const BASE = '8907935';
const BASE_SRC = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
const NEW_SRC = process.env.LO_TIMING_NEW ? fs.readFileSync(process.env.LO_TIMING_NEW, 'utf8') : H.R('apps-script/Payroll.gs');
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

// ───────────── A：基準與靜態證明 ─────────────
console.log('══ A 基準 ══');
eq(sha1(BASE_SRC).slice(0, 8), '13ffa16d', 'A 基準 8907935 的 Payroll.gs sha1 開頭 ＝ 13ffa16d（光復服務中 @382）');
eq(/tm_probe|payTmProbeWrap_|payTmBeginProbe_|lo\.auth/.test(BASE_SRC), false, 'A 基準本來就沒有 tm_probe／包裝／記號');
eq(/function payTmProbeWrap_\(/.test(NEW_SRC) && /payTmProbeWrap_\(PAYROLL_HANDLERS\)/.test(NEW_SRC), true, 'A 新版有包裝與掛載（比對不是空轉）');
let strippedNew = null, stripErr = '';
try { strippedNew = require('./helpers/strip-lo-timing')(require('./helpers/strip-shadow-w4')(NEW_SRC)); }   // 影子匯出 w4（2026-12-12）先拿掉，基準 8907935 沒有它
   catch (e) { stripErr = e.message; }
eq(stripErr, '', 'F strip-lo-timing 對新版不丟錯（區段、掛載、9 行記號各剛好一處）');
eq(strippedNew === BASE_SRC, true, 'F strip-lo-timing(新版) 與 8907935 逐位元組相同');
eq(strippedNew && sha1(strippedNew).slice(0, 8), '13ffa16d', 'F 拿掉之後 sha1 開頭 ＝ 13ffa16d');
let sh = ''; try { sh = require('./helpers/strip-health-dep')(NEW_SRC) === require('./helpers/strip-health-dep')(BASE_SRC); } catch (e) { sh = e.message; }
eq(sh, true, 'F strip-health-dep（串了 strip-lo-timing）：新版與基準拿完結果相同');
let partial = ''; try { require('./helpers/strip-lo-timing')(NEW_SRC.replace("payTmMark_('lo.flat');   // 請假選項計時\n", '')); } catch (e) { partial = e.message; }
eq(/對不上/.test(partial), true, 'F 少一行記號 → strip 丟錯（不會靜靜放過）');
eq(require('./helpers/strip-lo-timing')(BASE_SRC) === BASE_SRC, true, 'F 基準本來就沒有 → 原樣回傳');

// ───────────── 假世界（照 comp-xstore-timing）─────────────
const NAMES = ['林測一', '陳測二', '王測三', '張測四'];
const daysOf = (ym) => { const n = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); const a = []; for (let d = 1; d <= n; d++) a.push(ym + '-' + ('0' + d).slice(-2)); return a; };
const apRow = (d, id, name, h) => [d, id, name, '10:00-' + (10 + Math.ceil(h)) + ':00', h, '正常', '值班主管', d + 'T23:00:00+08:00', '', ''];
function clockData() {
  const own = { roster: [], approved: [], events: [], leave: [] }, hq = { roster: [], approved: [], events: [], leave: [] };
  NAMES.forEach((name, i) => {
    const id = 'E' + (i + 1);
    own.roster.push({ emp_id: id, name, key: 'K' + id, active: 'TRUE' });
    ['2026-10', '2026-11'].forEach((ym) => daysOf(ym).forEach((d, k) => {
      if (d > '2026-11-28' || (k + i) % 7 === 5 || (k + i) % 7 === 6) return;
      const h = i === 3 ? 4 + (k % 4) : 8 + (k % 3 === 0 ? 1.5 : 0);
      own.approved.push(apRow(d, id, name, h));
      own.events.push([d + 'T10:0' + (k % 9) + ':00', id, 'in'], [d + 'T' + (10 + Math.ceil(h)) + ':00:00', id, 'out']);
    }));
  });
  own.leave.push(['2026-11-12', NAMES[1], '補休', 2], ['2026-11-05', NAMES[0], '特休', 8]);
  [[0, 'H1'], [2, 'H3']].forEach(([i, hid]) => {
    hq.roster.push({ emp_id: hid, name: NAMES[i], key: 'K' + hid, active: 'TRUE' });
    ['2026-10-18', '2026-11-08', '2026-11-22'].forEach((d) => hq.approved.push(apRow(d, hid, NAMES[i], 5)));
  });
  hq.leave.push(['2026-11-10', NAMES[2], '補休', 3]);   // 支援店帳號那邊有補休 leave 列
  hq.roster.push({ emp_id: 'H9', name: '趙測九', key: 'KH9', active: 'TRUE' });
  return { own, hq };
}
const MASTER = NAMES.map((name, i) => ({ emp_id: 'E' + (i + 1), name, store: 'SSLGF', is_full_time: i === 3 ? 'false' : 'true',
  base: i === 3 ? 0 : 33000 + i * 1000, skill_allow: 1000, night_allow: 0, mgr_allow: 0, attend_cap: i === 3 ? 0 : 2000, ot_rate: 0,
  wage: i === 3 ? 200 : 0, labor_ins: 700, health_ins: 500, group_ins: 0, pension: 0, dormitory: 0,
  hire_date: '2023-02-01', leave_date: '', meal_allow: 0, active: 'true' })).concat([
  { emp_id: 'H9', name: '趙測九', store: 'SSLHQ', is_full_time: 'true', base: 33000, skill_allow: 0, night_allow: 0, mgr_allow: 0, attend_cap: 0, ot_rate: 0, wage: 0,
    labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, dormitory: 0, hire_date: '2023-02-01', leave_date: '', meal_allow: 0, active: 'true' },
  // 歷任別店：同一個工號 E2 也出現在 SSLHQ（已離開那家）
  { emp_id: 'E2', name: NAMES[1], store: 'SSLHQ', is_full_time: 'true', base: 30000, skill_allow: 0, night_allow: 0, mgr_allow: 0, attend_cap: 0, ot_rate: 0, wage: 0,
    labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, dormitory: 0, hire_date: '2022-02-01', leave_date: '2023-01-31', meal_allow: 0, active: 'false' }]);
const STORES = [
  { code: 'SSLGF', name: '測試本店', clock_ss_id: '', active: 'true', sort: 1, support_group: 'sxl' },
  { code: 'SSLHQ', name: '測試支援店', clock_ss_id: 'PEER_HQ', active: 'true', sort: 2, support_group: 'sxl' },
];
const XROW = (no, pay, acct, id) => ({ emp_no: String(no), pay_store: pay, acct_store: acct, emp_id: id, state: 'confirmed', not_support: 'false', synced_at: '2026-11-05T09:00:00+08:00' });
const HOLIDAY = [{ ym: '2026-10', store: '', red_days: 11, dates: '2026-10-09, 2026-10-26', note: '測試' }, { ym: '2026-11', store: '', red_days: 9, dates: '', note: '測試' }];
const VARIANTS = [
  ['沒有支援帳號', []],
  ['有支援店帳號（E1／E3 在 SSLHQ 另有帳號）＋歷任別店', [XROW(1, 'SSLGF', 'SSLGF', 'E1'), XROW(1, 'SSLGF', 'SSLHQ', 'H1'), XROW(3, 'SSLGF', 'SSLGF', 'E3'), XROW(3, 'SSLGF', 'SSLHQ', 'H3')]],
];

/** 世界＋全套觀察（開表／找分頁、讀格子、屬性、CacheService、console 都各記一份） */
function mkWorld(src, xmap, timing) {
  const ck = clockData();
  const m = H.make({ now: H.T('2026-11-29T10:00:00'), self: ck.own, peers: { PEER_HQ: ck.hq }, props: { PAY_TIMING: timing || '' } });
  const OBS = m.OBS = { log: [], val: [], prop: [], cache: [], con: [] };
  m.sb.console = { log: (...a) => { OBS.con.push(a.join(' ')); }, warn: () => {}, error: () => {}, info: () => {} };
  vm.runInContext(src, m.sb, { filename: 'apps-script/Payroll.gs' });
  const meta = JSON.parse(m.run('JSON.stringify({ n: PAY_SHEET_NAME, s: PAY_SHEETS })'));
  const DB = { master: MASTER, store: STORES, holiday: HOLIDAY, xmap: xmap };
  Object.keys(DB).forEach((kind) => {
    const sh = m.self.insertSheet(meta.n[kind]), cols = meta.s[kind];
    sh.values.push(cols.slice());
    DB[kind].forEach((r) => sh.values.push(cols.map((c) => (r[c] === undefined ? '' : r[c]))));
  });
  if (!m.peers.PEER_HQ.getSheetByName('requests')) m.peers.PEER_HQ.insertSheet('requests').values.push(['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'hours', 'status']);
  const oo = m.sb.SpreadsheetApp.openById;
  m.sb.SpreadsheetApp = Object.assign({}, m.sb.SpreadsheetApp, { openById: (id) => { OBS.log.push('open:' + id); return oo(id); } });
  const wrapSheet = (id, nm, s) => {
    if (!s || s.__w) return s;
    s.__w = true;
    ['getDataRange', 'getRange'].forEach((f) => {
      const g = s[f];
      s[f] = (...a) => { OBS.val.push(id + ':' + nm + ':' + f + ':' + a.join(',')); const r = g(...a); if (r && r.getValues) { const gv = r.getValues; r.getValues = () => { OBS.val.push(id + ':' + nm + ':getValues'); return gv(); }; } return r; };
    });
    return s;
  };
  [['SELF', m.self]].concat(Object.keys(m.peers).map((k) => [k, m.peers[k]])).forEach(([id, bk]) => {
    const g = bk.getSheetByName;
    bk.getSheetByName = (nm) => { OBS.log.push('sheet:' + id + ':' + nm); return wrapSheet(id, nm, g(nm)); };
  });
  const po = m.sb.PropertiesService;
  m.sb.PropertiesService = { getScriptProperties: () => { const p = po.getScriptProperties(); return {
    getProperty: (k) => { OBS.prop.push('get:' + k); return p.getProperty(k); },
    setProperty: (k, v) => { OBS.prop.push('set:' + k); return p.setProperty(k, v); },
    deleteProperty: (k) => { OBS.prop.push('del:' + k); return p.deleteProperty(k); } }; } };
  const co = m.sb.CacheService;
  m.sb.CacheService = { getScriptCache: () => { const c = co.getScriptCache(), o = {};
    Object.keys(c).forEach((f) => { o[f] = (...a) => { OBS.cache.push(f + ':' + String(a[0]).slice(0, 40)); return c[f](...a); }; }); return o; } };
  return m;
}
const RESET = 'PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {}; EMPID_TEXT_DONE_ = {}; REQ_PEER_MEMO_ = {}; LIFF_STEPS_ = null;';
function snap(m) {
  const one = (bk) => { const o = {}; Object.keys(bk.sh).sort().forEach((k) => { o[k] = bk.sh[k].values; }); return o; };
  const out = { SELF: one(m.self) };
  Object.keys(m.peers).sort().forEach((id) => { out[id] = one(m.peers[id]); });
  return JSON.stringify(out);
}
/** 送一個請求，回這個請求自己的觀察（文字、格子、開表／讀格子順序、屬性、快取、console） */
function obs(m, body) {
  m.run(RESET);
  const O = m.OBS, n = { log: O.log.length, val: O.val.length, prop: O.prop.length, cache: O.cache.length, con: O.con.length };
  const text = m.sb.doPost({ postData: { contents: JSON.stringify(body) } }).text;
  return { text, snap: snap(m), log: O.log.slice(n.log), val: O.val.slice(n.val), prop: O.prop.slice(n.prop), cache: O.cache.slice(n.cache), con: O.con.slice(n.con), tm: m.run('PAY_TM_') };
}
const SAME = ['text', 'snap', 'log', 'val', 'prop', 'cache', 'con'];
const diffKeys = (a, b) => SAME.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
const LEAVE = (o) => Object.assign({ action: 'payroll_leave_options', admin_key: 'ADM', store: 'SSLGF', ym: '2026-11' }, o || {});
const MGR = (o) => Object.assign({ action: 'payroll_leave_options', mgr_key: 'MK', store: 'SSLGF', ym: '2026-11' }, o || {});
const REQS = [
  ['管理金鑰 本店 11 月', LEAVE()],
  ['管理金鑰 本店 10 月', LEAVE({ ym: '2026-10' })],
  ['管理金鑰 本店 沒帶 ym', LEAVE({ ym: undefined })],
  ['管理金鑰 本店 ym 亂打', LEAVE({ ym: 'abc' })],
  ['管理金鑰 支援店 SSLHQ', LEAVE({ store: 'SSLHQ' })],
  ['管理金鑰 沒帶 store（預設店）', LEAVE({ store: undefined })],
  ['主管金鑰 本店', MGR()],
  ['主管金鑰 支援店（開別店的打卡表比對）', MGR({ store: 'SSLHQ' })],
  ['lock_only 管理金鑰', LEAVE({ lock_only: true })],
  ['lock_only 主管金鑰', MGR({ lock_only: true })],
  ['沒帶任何金鑰（unauthorized）', LEAVE({ admin_key: undefined })],
  ['管理金鑰打錯（unauthorized）', LEAVE({ admin_key: 'NOPE' })],
  ['主管金鑰打錯（unauthorized）', MGR({ mgr_key: 'NOPE' })],
  ['主管金鑰 未建門市（no_clock_ss）', MGR({ store: 'ZZZ' })],
];
const withFlag = (body, v) => Object.assign({}, body, { tm_probe: v });
const NOT_TRUE = [['沒帶', undefined], ["'true' 字串", 'true'], ['1', 1], ['{}', {}], ['false', false], ['null', null], ["'TRUE'", 'TRUE'], ['[]', []], ['0', 0], ["'1'", '1'], ['[true]', [true]]];
const TIMINGS = ['', 'on', 'resp'];

// ───────────── B：沒帶旗標（或非布林 true）→ 與基準逐位元組相同 ─────────────
console.log('\n══ B 沒帶旗標／旗標不是布林 true ══');
VARIANTS.forEach(([vn, xm]) => TIMINGS.forEach((tm) => {
  const A = mkWorld(BASE_SRC, xm, tm), N = mkWorld(NEW_SRC, xm, tm);
  const bad = [], badTm = [], nonTrivial = { ok: 0, peer: 0 };
  REQS.forEach(([rn, body]) => NOT_TRUE.forEach(([fn, fv]) => {
    if (fn !== '沒帶' && fn !== "'true' 字串" && fn !== '1' && fn !== '{}' && fn !== 'false' && !/^管理金鑰 本店 11 月|^主管金鑰 本店|^lock_only 管理/.test(rn)) return;   // 其餘旗標值只在代表性請求上試
    const b = fv === undefined ? body : withFlag(body, fv);
    const a = obs(A, b), n = obs(N, b);
    const d = diffKeys(a, n);
    if (d.length) bad.push(rn + '／旗標' + fn + '：' + d.join(','));
    if (n.tm !== null) badTm.push(rn + '／旗標' + fn);
    if (/"_timing"/.test(n.text)) bad.push(rn + '／旗標' + fn + '：回應出現 _timing');
    if (fn === '沒帶') { if (/"ok":true/.test(a.text) && /"quotas"/.test(a.text)) nonTrivial.ok++; if (a.log.some((x) => /PEER_HQ/.test(x))) nonTrivial.peer++; }
  }));
  eq(bad, [], 'B ' + vn + '／PAY_TIMING=' + (tm || '沒設') + '：各種請求 × 旗標（沒帶、\'true\'、1、{}、false…）新舊回應、格子、開表／讀格子順序、屬性、快取、console 逐位元組相同');
  eq(badTm, [], 'B ' + vn + '／PAY_TIMING=' + (tm || '沒設') + '：每次請求結束 PAY_TM_ 都是 null');
  eq(nonTrivial.ok >= 5 && nonTrivial.peer >= 2, true, 'B ' + vn + '／PAY_TIMING=' + (tm || '沒設') + '：比對不是空轉（有額度回應 ' + nonTrivial.ok + ' 筆、有開支援店表 ' + nonTrivial.peer + ' 筆）');
}));
{
  // 旗標值全表：每種「非布林 true」的值，在代表性請求上都視同沒帶（C 對照：帶了布林 true 才會有 _timing）
  const N = mkWorld(NEW_SRC, VARIANTS[1][1], ''), A = mkWorld(BASE_SRC, VARIANTS[1][1], '');
  const bad = NOT_TRUE.filter(([, fv]) => { const a = obs(A, withFlag(LEAVE(), fv)), n = obs(N, withFlag(LEAVE(), fv)); return diffKeys(a, n).length || /_timing/.test(n.text); }).map((x) => x[0]);
  eq(bad, [], 'B 旗標 ' + NOT_TRUE.map((x) => x[0]).join('、') + ' 一律視同沒帶（只有布林 true 才量）');
  const t = obs(N, withFlag(LEAVE(), true));
  eq(/"_timing"/.test(t.text), true, 'B 對照：布林 true 才會有 _timing（旗標判斷不是空轉）');
}

// ───────────── C：帶 tm_probe:true 而且 ok → 原回應 ＋ 最後多一個 _timing ─────────────
console.log('\n══ C 帶旗標 ══');
const FAKE_CLOCK = 'payTmClock_ = (function () { var n = 0; return function () { n += 5; return 1000000 + n; }; })();';
const KEY_RE = /^[a-z0-9_.]{1,60}$/;
const OKREQS = REQS.filter(([rn]) => /^(管理金鑰 本店 1[01] 月|管理金鑰 本店 沒帶|管理金鑰 支援店)/.test(rn)).concat([['管理金鑰 範圍 *', LEAVE({ scope: '*' })]]);
VARIANTS.forEach(([vn, xm]) => TIMINGS.forEach((tm) => {
  const A = mkWorld(BASE_SRC, xm, tm), N = mkWorld(NEW_SRC, xm, tm);
  N.run(FAKE_CLOCK);
  const bad = [], tail = [], keys = [], pii = [], sums = [], cnts = [], props = [], conl = [], segs = {};
  OKREQS.forEach(([rn, body]) => {
    const a = obs(A, body), n = obs(N, withFlag(body, true));
    const i = n.text.lastIndexOf(',"_timing":');
    if (i < 0) { bad.push(rn + '：沒有 _timing'); return; }
    const head = n.text.slice(0, i) + '}', tj = n.text.slice(i + ',"_timing":'.length, -1);
    if (head !== a.text) bad.push(rn + '：拿掉 _timing 之後跟基準回應不同');
    const j = JSON.parse(n.text), t = j._timing;
    if (Object.keys(j).pop() !== '_timing' || JSON.stringify(t) !== tj) tail.push(rn);
    if (n.snap !== a.snap) bad.push(rn + '：試算表格子不同');
    if (JSON.stringify(n.log) !== JSON.stringify(a.log) || JSON.stringify(n.val) !== JSON.stringify(a.val)) bad.push(rn + '：開表／讀格子順序不同');
    if (JSON.stringify(n.cache) !== JSON.stringify(a.cache)) bad.push(rn + '：CacheService 呼叫不同');
    if (JSON.stringify(n.prop) !== JSON.stringify(a.prop) || n.prop.some((x) => /PAY_TIMING/.test(x))) props.push(rn + '：' + n.prop.join('|'));
    const lines = n.con.filter((x) => /^PAY_TIMING /.test(x));
    if (lines.length !== 1 || lines[0] !== 'PAY_TIMING ' + JSON.stringify(t) || n.con.length !== a.con.length + 1) conl.push(rn);
    const allKeys = [].concat(Object.keys(t.seg), Object.keys(t.io), Object.keys(t.cnt));
    allKeys.forEach((k) => { if (!KEY_RE.test(k)) keys.push(k); });
    if (/SSL|MZT|[EH]\d|林測|陳測|王測|張測|趙測/.test(tj)) pii.push(rn);
    const sum = Object.keys(t.seg).reduce((s, k) => s + t.seg[k], 0);
    if (sum !== t.ms || Object.keys(t.seg).some((k) => !Number.isInteger(t.seg[k]) || t.seg[k] < 0)) sums.push(rn + '：ms=' + t.ms + ' 段落合計=' + sum);
    if (t.cnt['lo.emp'] !== Object.keys(j.quotas).length || t.action !== 'payroll_leave_options' || t.res !== 'ok' || t.v !== 1) cnts.push(rn + '：' + JSON.stringify(t.cnt));
    Object.keys(t.seg).forEach((k) => { segs[k] = (segs[k] || 0) + 1; });
    if (n.tm !== null) bad.push(rn + '：PAY_TM_ 沒歸零');
  });
  const tag = 'C ' + vn + '／PAY_TIMING=' + (tm || '沒設') + '：';
  eq(bad, [], tag + '回應拿掉 _timing 後跟基準逐位元組相同；格子、開表／讀格子順序、快取跟基準相同');
  eq(tail, [], tag + '_timing 是最後一個鍵、內容就是回應裡那段 JSON');
  eq(props, [], tag + '整個過程屬性呼叫跟基準一樣、不讀 PAY_TIMING（旗標不經屬性）');
  eq(conl, [], tag + '多一行 PAY_TIMING 執行紀錄、內容同 _timing，其他 console 不變');
  eq(keys, [], tag + '所有段落／io／cnt 的鍵都符合 ^[a-z0-9_.]{1,60}$');
  eq(pii, [], tag + '_timing 字串裡沒有姓名、工號、門市代碼');
  eq(sums, [], tag + '段落毫秒皆為非負整數、合計 ＝ 總毫秒（rest 補足）');
  eq(cnts, [], tag + 'cnt[lo.emp] ＝ 回應 quotas 人數；action／res／v 正確');
  const need = ['lo.auth', 'lo.types_cfg', 'lo.master_span', 'lo.flat', 'lo.book_new', 'lo.usage', 'lo.comp', 'lo.locked', 'rest'];
  eq(need.filter((k) => segs[k] !== OKREQS.length), [], tag + '每次請求都有 ' + need.join('、') + ' 段落');
}));
{
  const N = mkWorld(NEW_SRC, VARIANTS[1][1], ''); N.run(FAKE_CLOCK);
  const t = JSON.parse(obs(N, withFlag(LEAVE(), true)).text)._timing;
  eq([Object.keys(t.io).some((k) => /^open\.self$/.test(k)), Object.keys(t.io).some((k) => /^read\./.test(k)), Object.keys(t.io).some((k) => /^clock\.(own|other)\./.test(k)), t.cnt.stores_other >= 1],
    [true, true, true, true], 'C 有支援店帳號的世界：_timing 的 io 有 open.self、read.*、clock.own／other.*，stores_other ≥ 1（既有掛勾真的記到）');
}

// ───────────── D：帶旗標但不是管理金鑰（含主管金鑰成功）、沒過金鑰、或 lock_only ─────────────
console.log('\n══ D 帶旗標但不是管理金鑰／unauthorized／lock_only／no_clock_ss ══');
VARIANTS.forEach(([vn, xm]) => {
  const A = mkWorld(BASE_SRC, xm, 'resp'), N = mkWorld(NEW_SRC, xm, 'resp');
  let clockCalls = 0;
  N.run(FAKE_CLOCK + ' var __orig = payTmClock_; globalThis.__cc = 0; payTmClock_ = function () { globalThis.__cc++; return __orig(); };');
  const DREQS = REQS.filter(([rn]) => /^(主管金鑰 本店|主管金鑰 支援店|lock_only|沒帶任何金鑰|管理金鑰打錯|主管金鑰打錯|主管金鑰 未建門市)/.test(rn)).concat([
    ['管理金鑰＋負責門市範圍（會計，SSLGF）', LEAVE({ scope: ['SSLGF'] })],
    ['管理金鑰＋負責門市範圍（會計，支援店 SSLHQ）', LEAVE({ store: 'SSLHQ', scope: ['SSLHQ'] })],
    ['管理金鑰＋空範圍', LEAVE({ scope: [] })],
    ['主管金鑰＋假冒範圍 *（沒有管理金鑰）', MGR({ scope: '*' })],
    ['主管金鑰＋管理金鑰打錯', MGR({ admin_key: 'NOPE' })],
    ['管理金鑰型別不對（數字）', LEAVE({ admin_key: 123 })],
  ]);
  const bad = [], clk = [], okMgr = [];
  DREQS.forEach(([rn, body]) => {
    const a = obs(A, body), c0 = N.run('globalThis.__cc'), n = obs(N, withFlag(body, true));
    if (N.run('globalThis.__cc') !== c0) clk.push(rn);
    if (/"ok":true/.test(a.text) && /"quotas"/.test(a.text)) okMgr.push(rn);
    if (/_timing/.test(n.text)) bad.push(rn + '：回應出現 _timing');
    const d = diffKeys(a, n); if (d.length) bad.push(rn + '：' + d.join(','));
    if (n.tm !== null) bad.push(rn + '：PAY_TM_ 沒歸零');
  });
  eq(bad, [], 'D ' + vn + '：帶 tm_probe:true 但不是管理金鑰（主管金鑰成功也算）／unauthorized／no_clock_ss／lock_only／帶範圍 → 回應、格子、開表／讀格子順序與次數、屬性、快取、console 跟基準逐位元組相同、沒有 _timing');
  eq(clk, [], 'D ' + vn + '：以上請求帶旗標時一次時鐘都沒讀（沒開計時）');
  eq(okMgr.filter((x) => /^主管金鑰 (本店|支援店)|範圍（會計/.test(x)).length >= 3, true, 'D ' + vn + '：比對不是空轉（主管金鑰／會計範圍成功拿到額度 ' + okMgr.length + ' 筆）');
});

// ───────────── E：計時自己出錯，業務不受影響 ─────────────
console.log('\n══ E 計時出錯 ══');
VARIANTS.forEach(([vn, xm]) => {
  const A = mkWorld(BASE_SRC, xm, ''), base = obs(A, LEAVE());
  const C = mkWorld(NEW_SRC, xm, ''); C.run('var __c = 0; payTmClock_ = function () { __c++; return 1000000 + __c; };');
  const full = obs(C, withFlag(LEAVE(), true)), total = C.run('__c');
  eq(total >= 20 && /"_timing"/.test(full.text), true, 'E ' + vn + '：計時共讀時鐘 ' + total + ' 次（有量到東西）');
  const badBiz = [], noTiming = [], badTm = [], thrown = [];
  let withT = 0;
  for (let k = 1; k <= total + 2; k++) {
    const N = mkWorld(NEW_SRC, xm, '');
    N.run('var __c = 0; payTmClock_ = function () { __c++; if (__c === ' + k + ') throw new Error("clock boom"); return 1000000 + __c; };');
    let o; try { o = obs(N, withFlag(LEAVE(), true)); } catch (e) { thrown.push(k); continue; }
    const i = o.text.lastIndexOf(',"_timing":');
    const head = i < 0 ? o.text : o.text.slice(0, i) + '}';
    if (head !== base.text || o.snap !== base.snap) badBiz.push(k);
    if (i >= 0) withT++; else if (o.text !== base.text) noTiming.push(k);
    if (o.tm !== null) badTm.push(k);
  }
  eq([thrown, badBiz, noTiming, badTm], [[], [], [], []], 'E ' + vn + '：時鐘第 1..' + (total + 2) + ' 次丟例外：回應業務欄位跟基準逐位元組相同、不丟例外、PAY_TM_ 歸零');
  eq(withT >= 1 && withT <= 2, true, 'E ' + vn + '：只有超過總次數那幾次（' + withT + ' 次）還帶 _timing，其餘一律當沒計時（出錯＝不附 _timing）');
  // console.log 丟例外
  const N2 = mkWorld(NEW_SRC, xm, ''); N2.sb.console.log = () => { throw new Error('log boom'); };
  const o2 = obs(N2, withFlag(LEAVE(), true)), i2 = o2.text.lastIndexOf(',"_timing":');
  eq([i2 >= 0 && o2.text.slice(0, i2) + '}' === base.text, o2.tm], [true, null], 'E ' + vn + '：console.log 丟例外：回應業務欄位跟基準相同（_timing 仍附上）、PAY_TM_ 歸零');
  // handler 本身丟例外：新舊都走同一個 doPost 錯誤回應，PAY_TM_ 不殘留
  const A3 = mkWorld(BASE_SRC, xm, ''), N3 = mkWorld(NEW_SRC, xm, '');
  const boom = 'payLeaveFlatRows = function () { throw new Error("flat boom"); };';
  A3.run(boom); N3.run(boom);
  const a3 = obs(A3, LEAVE()), n3 = obs(N3, withFlag(LEAVE(), true)), n3b = obs(N3, LEAVE());
  eq([n3.text === a3.text, n3b.text === a3.text, n3.tm, n3b.tm], [true, true, null, null], 'E ' + vn + '：handler 丟例外（旗標有無）：doPost 錯誤回應跟基準相同、PAY_TM_ 不殘留');
  // 殘留的 PAY_TM_（理論上不會）：已經有計時在跑 → 不另起、不重複
  const N4 = mkWorld(NEW_SRC, xm, ''); N4.run("PAY_TM_ = { action: 'x', mode: 1, t0: 0, last: 0, seg: {}, io: {}, cnt: {}, oth: {}, body: {}, st: undefined, bad: false };");
  const o4 = obs(N4, withFlag(LEAVE(), true));
  eq(o4.text, base.text, 'E ' + vn + '：已有計時在跑時帶旗標 → 不另起計時、回應跟基準相同');
});

// ───────────── G：薪資試算、開月、鎖定、存工時等其他動作帶旗標，完全不受影響 ─────────────
console.log('\n══ G 其他動作帶 tm_probe ══');
const STEPS = [
  ['10 月開頁', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月重算', { action: 'payroll_calc', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月鎖定', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: true, operator: '會計' }],
  ['10 月狀態', { action: 'payroll_status', ym: '2026-10', store: 'SSLGF' }],
  ['10 月解鎖', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: false, reason: '測試', operator: '會計' }],
  ['11 月開頁', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['11 月存工時', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: { E4: { hours: 80, extra_ot: 0, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0, support: [], work_days: 18, holiday_h: 0 } } }],
  ['11 月重算', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['@2026-12-01T10:00:00', null],
  ['12/1 開 11 月', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['12/1 鎖定 11 月', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: true, operator: '會計' }],
  ['12/1 鎖定 11 月（SSLHQ）', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLHQ', lock: true, operator: '會計' }],
  ['補休檢查', { action: 'payroll_comp_check', ym: '2026-11' }],
  ['11 月狀態', { action: 'payroll_status', ym: '2026-11', store: 'SSLGF' }],
];
function runSteps(m, flag) {
  const out = [];
  STEPS.forEach(([label, body]) => {
    if (label[0] === '@') { m.setNow(label.slice(1)); return; }
    const b = Object.assign({ admin_key: 'ADM' }, body); if (flag !== undefined) b.tm_probe = flag;
    out.push(Object.assign({ label }, obs(m, b)));
  });
  return out;
}
[['沒設', ''], ['on', 'on'], ['resp', 'resp']].forEach(([tn, tm]) => [[true, '布林 true'], ['true', "'true' 字串"], [1, '1']].forEach(([fv, fn]) => {
  if (tm !== 'resp' && fv !== true) return;
  VARIANTS.forEach(([vn, xm]) => {
    if (vn !== VARIANTS[1][0] && !(tm === 'resp' && fv === true)) return;
    const A = runSteps(mkWorld(BASE_SRC, xm, tm), fv), N = runSteps(mkWorld(NEW_SRC, xm, tm), fv);
    /* 2026-12-28 自訂加扣每月沿用：工時分頁多一個後加欄（custom_own），存工時寫入前多兩次讀取——看表頭有沒有這欄、留一份舊內容（跟薪資主檔後加欄同一套防護）。
       只有「存工時」這一步、只放行這固定的四筆、要剛好出現一次；其他步驟與其他讀取照舊逐字比。 */
    const XR = ['SELF:payroll_input:getRange:1,1,1,25', 'SELF:payroll_input:getValues', 'SELF:payroll_input:getRange:1,1,1,25', 'SELF:payroll_input:getValues'];
    const xrAt = (L) => L.map((v, i) => i).filter((i) => XR.every((y, j) => L[i + j] === y)), xrN = [];
    N.filter((x) => x.label === '11 月存工時').forEach((x) => { const at = xrAt(x.val); xrN.push(at.length); if (at.length === 1) x.val.splice(at[0], XR.length); });
    eq([xrN, A.filter((x) => x.label === '11 月存工時').map((x) => xrAt(x.val).length)], [[1], [0]], 'G ' + vn + '／PAY_TIMING=' + tn + '：存工時多的那四筆讀取剛好出現一次（0 次、兩次都算失敗），基準沒有');
    /* 2027-01-02 同店同工號擋：「10 月鎖定」的寫鎖內多重讀一次薪資主檔。只放行這一步、這一段（要剛好一次）；
       有開 PAY_TIMING 時，計時摘要跟著多的就是 open.self +1、read.master +1 次／+6 列（resp 在回應與 console 各一處、on 只在 console），次數寫死。 */
    const vread = (t) => ['SELF:payroll_' + t + ':getDataRange:', 'SELF:payroll_' + t + ':getValues'];
    const lread = (t) => ['sheet:SELF:payroll_' + t, 'open:SELF'];
    const CNT = [['"open.self":{"n":16,', '"open.self":{"n":15,'], ['"read.master":{"n":2,"ms":0,"rows":12}', '"read.master":{"n":1,"ms":0,"rows":6}']];
    const recheck = [];
    N.filter((x) => x.label === '10 月鎖定').forEach((x) => {
      const undo = (s) => CNT.reduce((t, [now, was]) => { const p = t.split(now); recheck.push(p.length - 1); return p.length === 2 ? p.join(was) : t; }, s);
      recheck.push(cutRecheck(x.val, vread('run'), vread('master'), ['SELF:payroll_run:getRange:1,1,1000,1']));
      recheck.push(cutRecheck(x.log, lread('run'), lread('master'), ['sheet:SELF:payroll_run', 'open:SELF', 'sheet:SELF:payroll_audit']));
      if (tm === 'resp') x.text = undo(x.text);
      if (tm) { const i = x.con.findIndex((l) => /^PAY_TIMING /.test(l)); if (i >= 0) x.con[i] = undo(x.con[i]); }
    });
    eq(recheck, new Array(2 + (tm === 'resp' ? 4 : tm ? 2 : 0)).fill(1), 'G ' + vn + '／PAY_TIMING=' + tn + '：10 月鎖定在寫鎖內、寫 final 前重讀薪資主檔剛好一次（計時摘要多的次數也剛好是那一次）');
    /* 同上（N7）：2026-11 以前的月份，試算寫草稿前在寫鎖內也多重讀一次薪資主檔（2026-12 起本來就重讀，不多）。只放行這五個會試算寫入的步驟，
       位置＝鎖內讀完薪資列（11 月再看過選舉假名單）之後、寫薪資列之前；計時摘要的 open.self 次數逐步寫死。 */
    const CALC = { '10 月開頁': [15, 'run'], '10 月重算': [14, 'run'], '11 月開頁': [17, 'hol_emp'], '11 月重算': [16, 'hol_emp'], '12/1 開 11 月': [17, 'hol_emp'] }, calcN = [];
    N.filter((x) => CALC[x.label]).forEach((x) => {
      const [n1, prev] = CALC[x.label], got = [], C2 = [['"open.self":{"n":' + n1 + ',', '"open.self":{"n":' + (n1 - 1) + ','], CNT[1]];
      const undo = (s) => C2.reduce((t, [now, was]) => { const p = t.split(now); got.push(p.length - 1); return p.length === 2 ? p.join(was) : t; }, s);
      got.push(cutRecheck(x.val, vread('run'), vread('master'), ['SELF:payroll_run:getRange:1,1,1000,1']));
      got.push(cutRecheck(x.log, lread(prev), lread('master'), lread('run').concat('sheet:SELF:payroll_item')));
      if (tm === 'resp') x.text = undo(x.text);
      if (tm) { const i = x.con.findIndex((l) => /^PAY_TIMING /.test(l)); if (i >= 0) x.con[i] = undo(x.con[i]); }
      calcN.push(got);
    });
    eq(calcN, new Array(5).fill(new Array(2 + (tm === 'resp' ? 4 : tm ? 2 : 0)).fill(1)), 'G ' + vn + '／PAY_TIMING=' + tn + '：10、11 月試算寫草稿前在寫鎖內重讀薪資主檔，五個步驟各剛好一次');
    const d = A.map((a, i) => { const k = diffKeys(a, N[i]); return k.length ? a.label + '：' + k.join(',') : ''; }).filter(Boolean);
    eq(d, [], 'G ' + vn + '／PAY_TIMING=' + tn + '／tm_probe=' + fn + '：開月、試算、鎖定、解鎖、存工時、狀態、補休檢查（' + A.length + ' 步）回應、格子、讀表順序、屬性、快取、console 全部跟基準逐位元組相同');
    const ok = A.filter((a) => /"ok":true/.test(a.text)).length;
    eq(ok >= 9, true, 'G ' + vn + '／PAY_TIMING=' + tn + '：基準這些步驟真的有成功（' + ok + '/' + A.length + '），比對不是空轉');
    if (tm === 'resp') eq(A.filter((a) => /"_timing"/.test(a.text)).length >= 4 && N.filter((a) => /"_timing"/.test(a.text)).length === A.filter((a) => /"_timing"/.test(a.text)).length, true, 'G PAY_TIMING=resp：被計時的四支原有 _timing 照舊（新舊筆數相同）');
  });
}));

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
