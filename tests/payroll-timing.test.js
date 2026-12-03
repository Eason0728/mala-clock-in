/**
 * 薪資分段計時（2026-11-29，PAY_TIMING）：只量不改。
 *
 * 不可降的標準：開關沒開時，payroll_month／payroll_calc／payroll_finalize（含鎖定前試算）／payroll_input_set 的回應與寫進試算表的內容，
 * 跟改版前（固定基準 main 491c23e＝光復服務中 gf@341 那一版 29d9b5ad9c9f，sha1 釘住）逐位元組相同；開著時只多一個 _timing 欄位（resp）或一行執行紀錄（on），
 * 其他逐位元組相同；計時本身出錯不影響薪資動作。
 *
 * 做法：tests/helpers/gs-sandbox.js 的假 Apps Script（真的 doPost、真的 payRead／payReplaceAll／payClockRead／payWriteLocked_，
 * 只有 Google 服務換成記憶體版），一家本店＋一家支援店（另一份打卡試算表），同一串操作（開頁、重算、存工時、鎖定、解鎖、
 * 月中草稿、跨月後開頁重算、鎖定前試算、錯誤路徑、寫鎖忙碌），每一步比回應原文與所有試算表的格子。全部虛構資料。
 *
 *   A 基準    ＝ main 491c23e 的 Payroll.gs（＝光復服務中 gf@341 的 薪資.js）
 *   B 本版關  ＝ 沒設、空白、認不得的值（off／true／1／yes／o n／resp2…）
 *   C 本版 on ＝ 回應與 A 相同；每個請求一行 PAY_TIMING 執行紀錄
 *   D 本版 resp＝ 回應＝A 的原文最後多 ,"_timing":{…}；_timing 只有允許的鍵型
 *   E 計時出錯（時鐘第 k 次丟例外、console.log 丟例外、讀屬性丟例外）＝ 回應與 A 相同
 */
'use strict';
const path = require('path'), crypto = require('crypto'), cp = require('child_process'), vm = require('vm');
const H = require('./helpers/gs-sandbox');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 700) + '\n   應為 ' + String(w).slice(0, 700)); }
};
const ok = (c, m) => eq(!!c, true, m);

/* ── 固定基準 ── */
const BASE_COMMIT = '491c23e9c254bca785cc4da8e8d96af02438f905', BASE_SHA1 = '29d9b5ad9c9f';
let BASE_SRC;
try { BASE_SRC = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE_COMMIT + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
catch (e) { throw new Error('取不到比對基準 ' + BASE_COMMIT.slice(0, 7) + '（淺層複製？請 git fetch --unshallow）：' + String(e.message).split('\n')[0]); }
{
  const sha = crypto.createHash('sha1').update(BASE_SRC).digest('hex');
  if (sha.slice(0, 12) !== BASE_SHA1) throw new Error('比對基準內容不對：sha1 ' + sha.slice(0, 12) + '，應為 ' + BASE_SHA1);
}
const NEW_SRC = require('./helpers/strip-job-allow')(require('./helpers/strip-no-trip-meal')(require('./helpers/strip-att-note')(H.R('apps-script/Payroll.gs'))));   // 2026-12-02：拿掉職務加給再跟基準比（職務加給由 job-allow.test.js 守）
ok(NEW_SRC !== BASE_SRC && /function payTmWrap_\(/.test(NEW_SRC), '本版 Payroll.gs 有計時（跟基準不同一份）');

/* ── 世界：本店 SSLGF（打卡＝本機試算表）、支援店 SSLHQ（另一份打卡試算表 PEER_HQ） ── */
const NAMES = ['林測一', '陳測二', '王測三', '張測四'];
const daysOf = (ym) => { const n = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); const a = []; for (let d = 1; d <= n; d++) a.push(ym + '-' + ('0' + d).slice(-2)); return a; };
const apRow = (d, id, name, h) => [d, id, name, '10:00-' + (10 + Math.ceil(h)) + ':00', h, '正常', '值班主管', d + 'T23:00:00+08:00', '', ''];
function clockData() {
  const own = { roster: [], approved: [], events: [], leave: [] }, hq = { roster: [], approved: [], events: [], leave: [] };
  NAMES.forEach((name, i) => {
    const id = 'E' + (i + 1);
    own.roster.push({ emp_id: id, name, key: 'K' + id, active: 'TRUE' });
    ['2026-10', '2026-11'].forEach((ym) => daysOf(ym).forEach((d, k) => {
      if (d > '2026-11-28') return;
      if ((k + i) % 7 === 5 || (k + i) % 7 === 6) return;
      const h = i === 3 ? 4 + (k % 4) : 8 + (k % 3 === 0 ? 1.5 : 0);
      own.approved.push(apRow(d, id, name, h));
      own.events.push([d + 'T10:0' + (k % 9) + ':00', id, 'in'], [d + 'T' + (10 + Math.ceil(h)) + ':00:00', id, 'out']);
    }));
  });
  own.leave.push(['2026-10-14', NAMES[1], '事假', 4], ['2026-11-12', NAMES[1], '病假', 8]);
  // 支援店：E1、E3 在支援店另有帳號 H1、H3，去支援幾天
  [[0, 'H1'], [2, 'H3']].forEach(([i, hid]) => {
    hq.roster.push({ emp_id: hid, name: NAMES[i], key: 'K' + hid, active: 'TRUE' });
    ['2026-10-18', '2026-11-08', '2026-11-22'].forEach((d) => hq.approved.push(apRow(d, hid, NAMES[i], 5)));
  });
  return { own, hq };
}
const MASTER = NAMES.map((name, i) => ({ emp_id: 'E' + (i + 1), name, store: 'SSLGF', is_full_time: i === 3 ? 'false' : 'true',
  base: i === 3 ? 0 : 33000 + i * 1000, skill_allow: 1000, night_allow: 0, mgr_allow: 0, attend_cap: i === 3 ? 0 : 2000, ot_rate: 0,
  wage: i === 3 ? 200 : 0, labor_ins: 700, health_ins: 500, group_ins: 0, pension: 0, dormitory: 0,
  hire_date: i === 2 ? '2026-10-06' : '2023-02-01', leave_date: '', meal_allow: 0, active: 'true' }));
const STORES = [
  { code: 'SSLGF', name: '測試本店', clock_ss_id: '', active: 'true', sort: 1, support_group: 'sxl' },
  { code: 'SSLHQ', name: '測試支援店', clock_ss_id: 'PEER_HQ', active: 'true', sort: 2, support_group: 'sxl' },
];
const XMAP = [[1, 'E1', 'H1'], [3, 'E3', 'H3']].flatMap(([no, e, h]) => [
  { emp_no: String(no), pay_store: 'SSLGF', acct_store: 'SSLGF', emp_id: e, state: 'confirmed', not_support: 'false', synced_at: '2026-11-05T09:00:00+08:00' },
  { emp_no: String(no), pay_store: 'SSLGF', acct_store: 'SSLHQ', emp_id: h, state: 'confirmed', not_support: 'false', synced_at: '2026-11-05T09:00:00+08:00' }]);
const HOLIDAY = [
  { ym: '2026-10', store: '', red_days: 11, dates: '2026-10-09, 2026-10-26', note: '測試' },
  { ym: '2026-11', store: '', red_days: 9, dates: '', note: '測試' },
  { ym: '2026-12', store: '', red_days: 9, dates: '2026-12-25', note: '測試' },
];

/** 一個假專案：src＝要載入的 Payroll.gs；props＝指令碼屬性；tweak(m)＝載入後的額外替身 */
function mkWorld(src, props, tweak) {
  const ck = clockData();
  const m = H.make({ now: H.T('2026-11-29T10:00:00'), self: ck.own, peers: { PEER_HQ: ck.hq }, props: Object.assign({}, props || {}) });
  const logs = [];
  m.sb.console = { log: (...a) => logs.push(a.join(' ')), warn: () => {}, error: () => {}, info: () => {} };
  vm.runInContext(src, m.sb, { filename: 'apps-script/Payroll.gs' });
  // 跨店請款 2026-11 起改固定費率（2026-12-01 定案）：本版的請款兩支換回基準那份，這支只比分段計時有沒有改到回應（請款另由 sup-flat-rate.test.js 驗）
  if (src !== BASE_SRC) require('./helpers/claim-legacy.js').useLegacyClaim(m.sb, BASE_SRC);
  const meta = JSON.parse(m.run('JSON.stringify({ n: PAY_SHEET_NAME, s: PAY_SHEETS })'));
  const DB = { master: MASTER, store: STORES, xmap: XMAP, holiday: HOLIDAY };
  Object.keys(DB).forEach((kind) => {
    const sh = m.self.insertSheet(meta.n[kind]), cols = meta.s[kind];
    sh.values.push(cols.slice());
    DB[kind].forEach((r) => sh.values.push(cols.map((c) => (r[c] === undefined ? '' : r[c]))));
  });
  // 支援店補一張只有表頭的 requests（2026-12-01：正式打卡表都有這張；缺頁會被補休帳的支援店帳號那段當讀不到）。基準與新版同一個世界
  if (m.peers.PEER_HQ && !m.peers.PEER_HQ.getSheetByName('requests')) m.peers.PEER_HQ.insertSheet('requests').values.push(['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'hours', 'status']);
  m.logs = logs;
  if (tweak) tweak(m);
  return m;
}
const RESET = 'PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {}; EMPID_TEXT_DONE_ = {}; REQ_PEER_MEMO_ = {}; LIFF_STEPS_ = null; PAY_SELF_SS_ = null;';   // PAY_SELF_SS_：每個請求重開（正式環境每次執行全域變數本來就重來）
const post = (m, body) => { m.run(RESET); return m.sb.doPost({ postData: { contents: JSON.stringify(body) } }).text; };
function snap(m) {
  const one = (bk) => { const o = {}; Object.keys(bk.sh).sort().forEach((k) => { o[k] = bk.sh[k].values; }); return o; };
  const out = { SELF: one(m.self) };
  Object.keys(m.peers).sort().forEach((id) => { out[id] = one(m.peers[id]); });
  return JSON.stringify(out);
}

const K = 'ADM';
const IN10 = { E1: { hours: 170, extra_ot: 2, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0, support: [], full_attend: 1, work_days: 22, meal_on: 1, holiday_h: 0 } };
const IN11 = { E4: { hours: 80, extra_ot: 0, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0, support: [], work_days: 18, holiday_h: 0, custom_add_label: '測試加項', custom_add_amt: 300 } };
/** 同一串操作；回 [{label, text, snap}] */
const STEPS = [
  ['月份 10 月開頁（沒有草稿→開頁順便試算寫入）', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月重新計算', { action: 'payroll_calc', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月存工時', { action: 'payroll_input_set', ym: '2026-10', store: 'SSLGF', inputs: IN10 }],
  ['10 月存完重算', { action: 'payroll_calc', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月鎖定（鎖定前試算比對）', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: true, operator: '會計' }],
  ['10 月已鎖定再開頁', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月已鎖定再送鎖定（already）', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: true, operator: '會計' }],
  ['10 月已鎖定存工時（locked）', { action: 'payroll_input_set', ym: '2026-10', store: 'SSLGF', inputs: IN10 }],
  ['10 月解鎖', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: false, reason: '測試解鎖', operator: '會計' }],
  ['11 月開頁（月中草稿）', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['11 月存工時', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: IN11 }],
  ['11 月重新計算', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['11 月還沒過完就鎖定（month_not_over）', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: true, operator: '會計' }],
  ['@2026-12-01T10:00:00', null],
  ['12/1 開 11 月（月中草稿→整月重算）', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['12/1 鎖定 11 月（鎖定前試算＋各道檢查）', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: true, operator: '會計' }],
  ['12/1 重算 10 月（已解鎖）', { action: 'payroll_calc', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['12/1 鎖定 10 月', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: true, operator: '會計' }],
  ['錯的月份', { action: 'payroll_calc', ym: '2026/10', store: 'SSLGF' }],
  ['錯的金鑰', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', admin_key: 'WRONG' }],
  ['!busy', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: IN11 }],
  ['!busy', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['存完寫鎖恢復再存一次', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: IN11 }],
  ['!throw', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} }],
];
const TM_ACTIONS = ['payroll_month', 'payroll_calc', 'payroll_finalize', 'payroll_input_set'];
function run(m) {
  const out = [];
  STEPS.forEach(([label, body]) => {
    if (label[0] === '@') { m.setNow(label.slice(1)); return; }
    const b = Object.assign({ admin_key: K }, body);
    let busy = false, thr = false;
    if (label === '!busy') { busy = true; m.sb.LockService = { getScriptLock: () => ({ tryLock: () => false, waitLock: () => {}, releaseLock: () => {} }) }; }
    if (label === '!throw') { thr = true; m.run('globalThis.__RSO = readSheetAsObjects; readSheetAsObjects = function (sh) { throw new Error("假的讀取失敗"); };'); }
    const text = post(m, b);
    if (busy) m.sb.LockService = { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) };
    if (thr) m.run('readSheetAsObjects = globalThis.__RSO;');
    out.push({ label, action: b.action, text, snap: snap(m) });
  });
  return out;
}
const isBase = (m) => m.run('typeof payTmWrap_') !== 'function';

/* ── A 基準 ── */
const A = run(mkWorld(BASE_SRC));
{
  const r = A.map((x) => { try { const j = JSON.parse(x.text); return j.ok === false ? j.error : 'ok'; } catch (e) { return 'bad'; } });
  console.log('基準各步結果：' + r.join(' / '));
  eq(r.slice(0, 2).concat(r.slice(3, 4)), ['ok', 'ok', 'ok'], '基準：10 月開頁、重算、存完重算都成功（有真的算到）');
  ok(A[0].text.indexOf('"results":[') > 0 && JSON.parse(A[1].text).results.length === 4, '基準：10 月 4 人都有算出來');
  eq(r[2], 'ok', '基準：存工時成功');
  eq(r[4], 'ok', '基準：10 月鎖定成功（有跑到鎖定前試算與寫入）');
  eq([r[6], r[7]], ['ok', 'locked'], '基準：已鎖定再鎖＝already、已鎖定存工時＝locked');
  eq(r[12], 'month_not_over', '基準：11 月還沒過完不能鎖');
  eq([r[17], r[18], r[19], r[20]], ['bad_ym', 'unauthorized', 'busy', 'busy'], '基準：錯月份、錯金鑰、寫鎖忙碌的錯誤路徑都有走到');
  eq(r[22], 'server_error', '基準：讀取丟例外＝server_error');
  ok(typeof JSON.parse(A[14].text).ok === 'boolean', '基準：12/1 鎖定 11 月有回應（' + r[14] + '）');
}

/** 每一步跟基準比：回應原文、試算表格子 */
function sameAsBase(W, tag, respHasTiming) {
  let bad = [];
  W.forEach((x, i) => {
    const a = A[i];
    let text = x.text;
    if (respHasTiming && TM_ACTIONS.indexOf(x.action) >= 0) {
      const mm = /,"_timing":(\{.*\})\}$/.exec(text);
      if (mm) { if (text.slice(0, mm.index) + '}' !== a.text) { bad.push(i + ' 回應 ' + x.label); return; } text = a.text; }
      else if (x.label !== '!throw') { bad.push(i + ' 回應少了 _timing ' + x.label); return; }   // 只有丟例外那步沒有回應物件可附
    }
    if (text !== a.text) bad.push(i + ' 回應 ' + x.label);
    if (x.snap !== a.snap) bad.push(i + ' 試算表 ' + x.label);
  });
  eq(bad, [], tag + '：' + W.length + ' 步的回應與試算表格子跟基準逐字相同' + (respHasTiming ? '（回應去掉最後的 _timing）' : ''));
}

/* ── B 開關沒開 ── */
[undefined, '', 'off', 'OFF', 'true', '1', 'yes', 'o n', 'resp2', 'on;', 'timing'].forEach((v) => {
  const m = mkWorld(NEW_SRC, v === undefined ? {} : { PAY_TIMING: v });
  const W = run(m);
  sameAsBase(W, 'B 關（PAY_TIMING＝' + (v === undefined ? '沒設' : JSON.stringify(v)) + '）');
  eq(m.logs.filter((l) => /^PAY_TIMING /.test(l)).length, 0, 'B 關（' + JSON.stringify(v) + '）：沒有寫任何計時紀錄');
  if (v === undefined) eq(m.run('PAY_TM_ === null'), true, 'B 關：PAY_TM_ 一直是 null');
});
// 關著時連時鐘都不讀：把計時用的時鐘換成會丟例外的，結果照樣跟基準一樣、而且一次都沒被呼叫
{
  let n = 0;
  const m = mkWorld(NEW_SRC, {}, (w) => { w.sb.__tick = () => { n++; throw new Error('不該讀時鐘'); }; w.run('payTmClock_ = function () { return globalThis.__tick(); };'); });
  sameAsBase(run(m), 'B 關＋時鐘會丟例外');
  eq(n, 0, 'B 關：計時時鐘一次都沒有被呼叫');
}

/* ── 計時摘要的鍵型 ── */
const KEY = /^[a-z0-9_.]{1,60}$/;
function shapeErr(t) {
  const e = [];
  const num = (v) => typeof v === 'number' && isFinite(v);
  if (!t || typeof t !== 'object') return ['不是物件'];
  const ks = Object.keys(t).sort().join(',');
  if (ks !== 'action,cnt,io,ms,res,seg,v') e.push('頂層鍵 ' + ks);
  if (t.v !== 1) e.push('v');
  if (TM_ACTIONS.indexOf(t.action) < 0) e.push('action');
  if (!num(t.ms) || t.ms < 0) e.push('ms');
  if (typeof t.res !== 'string' || !KEY.test(t.res)) e.push('res');
  ['seg', 'cnt'].forEach((g) => { if (!t[g] || typeof t[g] !== 'object' || Array.isArray(t[g])) { e.push(g); return; } Object.keys(t[g]).forEach((k) => { if (!KEY.test(k) || !num(t[g][k])) e.push(g + '.' + k); }); });
  if (!t.io || typeof t.io !== 'object') e.push('io');
  else Object.keys(t.io).forEach((k) => { const o = t.io[k]; if (!KEY.test(k) || !o || Object.keys(o).sort().join(',') !== 'ms,n,rows' || !num(o.n) || !num(o.ms) || !num(o.rows)) e.push('io.' + k); });
  // 整份只有 action、res 兩個字串（其他都是數字）
  let strs = 0; (function walk(v) { if (typeof v === 'string') strs++; else if (v && typeof v === 'object') Object.keys(v).forEach((k) => walk(v[k])); })(t);
  if (strs !== 2) e.push('字串個數 ' + strs);
  const s = JSON.stringify(t);
  NAMES.concat(['SSLGF', 'SSLHQ', 'PEER_HQ', 'E1', 'E2', 'E3', 'E4', 'H1', 'H3', '會計', '測試']).forEach((w) => { if (s.indexOf(w) >= 0) e.push('含 ' + w); });
  return e;
}

/* ── C on：回應不變、每個請求一行執行紀錄 ── */
{
  const m = mkWorld(NEW_SRC, { PAY_TIMING: ' ON ' });
  const W = run(m);
  sameAsBase(W, 'C on');
  const lines = m.logs.filter((l) => /^PAY_TIMING /.test(l));
  eq(lines.length, W.length, 'C on：每個請求一行 PAY_TIMING 紀錄（' + W.length + ' 行）');
  const parsed = lines.map((l) => { try { return JSON.parse(l.slice('PAY_TIMING '.length)); } catch (e) { return null; } });
  eq(parsed.map((t, i) => shapeErr(t).length ? i + ':' + shapeErr(t).join('|') : '').filter(Boolean), [], 'C on：每一行的鍵型都對（只有段落名稱、毫秒、筆數）');
  eq(parsed.map((t) => t && t.action), W.map((x) => x.action), 'C on：紀錄的動作名稱跟請求對得上');
  eq(parsed.map((t) => t && t.res), A.map((x) => { const j = JSON.parse(x.text); return j.ok === false ? (KEY.test(String(j.error)) ? j.error : 'other') : 'ok'; }).map((r, i) => (STEPS.filter((s) => s[0][0] !== '@')[i][0] === '!throw' ? 'threw' : r)),
     'C on：紀錄的結果代碼＝回應的 ok／錯誤代碼（丟例外＝threw）');
  eq(m.run('PAY_TM_ === null'), true, 'C on：做完 PAY_TM_ 回到 null');
}

/* ── D resp：回應最後多 _timing；其他逐字相同；用會走的時鐘看段落 ── */
let D;
{
  let t = 1000000;
  const m = mkWorld(NEW_SRC, { PAY_TIMING: 'resp' }, (w) => { w.sb.__tick = () => (t += 7); w.run('payTmClock_ = function () { return globalThis.__tick(); };'); });
  D = run(m);
  sameAsBase(D, 'D resp', true);
  const T = D.map((x) => (TM_ACTIONS.indexOf(x.action) >= 0 ? JSON.parse(x.text)._timing : null));
  eq(T.map((t2, i) => (t2 ? shapeErr(t2).join('|') : (D[i].label === '!throw' ? '' : 'missing'))).map((s, i) => (s ? i + ':' + s : '')).filter(Boolean), [], 'D resp：每個回應都有 _timing、鍵型都對（丟例外那步沒有回應物件）');
  eq(JSON.parse(D[22].text).error, 'server_error', 'D resp：讀取丟例外照樣是 server_error（沒有被計時吃掉）');
  eq(T.filter(Boolean).map((t2) => { let s = 0; Object.keys(t2.seg).forEach((k) => { s += t2.seg[k]; }); return s === t2.ms && t2.seg.rest >= 0; }).every(Boolean), true, 'D resp：各段加起來＝整體毫秒（rest＝最後一段）');
  const segs = (i) => Object.keys((T[i] || {}).seg || {});
  const ios = (i) => Object.keys((T[i] || {}).io || {});
  const has = (arr, want) => want.filter((k) => arr.indexOf(k) < 0);
  eq(has(segs(1), ['calc.auth', 'calc.prep', 'calc.own_clock', 'calc.annual', 'calc.xsup', 'calc.per_emp', 'calc.build_rows', 'calc.write', 'calc.leave_mismatch']), [], 'D resp：10 月重算分出 本店打卡／特休／跨店／逐人／寫回 等段落');
  eq(has(segs(11), ['calc.sched', 'calc.elec_kz', 'calc.xsup_forms', 'calc.dup_xacct']), [], 'D resp：11 月重算另有 班表／選舉假曠職／支援店單據／跨帳號重複 段落');
  eq(has(ios(1), ['read.run', 'read.master', 'clock.own.approved', 'clock.own.events', 'open.self', 'write.run', 'write.item', 'lock.wait', 'lock.flush']), [], 'D resp：10 月重算的讀寫分出 本店打卡、開檔、寫回 run／item、寫鎖');
  eq(has(ios(11), ['clock.own.approved', 'clock.other.approved', 'open.other', 'sched.load', 'write.run', 'write.item']), [], 'D resp：11 月重算（跨店支援生效）另有 別店打卡表、開別店檔、班表');
  eq([T[1].cnt.stores_other, T[1].cnt['calc.emp'], T[1].cnt.calc_runs, T[11].cnt.stores_other >= 1], [0, 4, 1, true], 'D resp：計數＝算了幾人、跑了幾次試算、別店家數（10 月 0 家、11 月有）');
  eq(has(segs(0), ['month.auth', 'month.run_load', 'month.own_clock', 'month.xsup', 'month.recalc_check', 'month.annual', 'month.checks', 'month.resp_build', 'calc.per_emp', 'calc.write']), [], 'D resp：10 月開頁（順便試算）分出 本店打卡／跨店／特休，並含整次試算的 calc.*');
  eq(T[0].cnt.calc_runs, 1, 'D resp：10 月開頁跑了 1 次試算');
  eq([T[5].cnt.calc_runs || 0, has(segs(5), ['month.own_clock', 'month.annual'])], [0, []], 'D resp：已鎖定開頁不重算（calc_runs＝0）');
  eq(T[13].cnt.calc_runs >= 1, true, 'D resp：12/1 開 11 月＝月中草稿換整月，有重算');
  eq(has(segs(4), ['fin.auth', 'fin.precheck', 'fin.sig', 'fin.recheck_prep', 'calc.per_emp', 'fin.recheck_cmp', 'fin.write']), [], 'D resp：10 月鎖定分出 鎖定前試算（calc.*）、比對、寫入');
  ok(ios(4).indexOf('write.run') >= 0 && ios(4).indexOf('append.audit') >= 0 && segs(4).indexOf('calc.write') < 0, 'D resp：鎖定寫 run＋稽核；鎖定前試算是唯讀（沒有 calc.write）');
  eq(has(segs(14), ['fin.recheck_prep', 'calc.sched', 'fin.recheck_cmp']), [], 'D resp：12/1 鎖定 11 月有跑鎖定前試算（含班表）');
  eq(has(segs(2), ['input.auth', 'input.lock_check', 'input.build', 'input.write']), [], 'D resp：存工時分出 鎖定檢查／組列／寫回');
  ok(ios(2).indexOf('write.input') >= 0 && T[2].cnt['input.rows'] === 1, 'D resp：存工時寫 input 一列');
  eq([T[19].res, T[20].res], ['busy', 'busy'], 'D resp：寫鎖忙碌的結果代碼＝busy');
  eq(m.run('JSON.stringify(PAY_BUSY_)'), JSON.stringify({ ok: false, error: 'busy', message: '薪資資料正在被另一台裝置儲存，請幾秒後再按一次' }), 'D resp：共用的忙碌回應物件沒有被加上 _timing（回的是複本）');
  eq([T[17].res, T[18].res], ['bad_ym', 'unauthorized'], 'D resp：錯月份、錯金鑰也有計時（結果代碼）');
  console.log('  （參考）10 月重算段落：' + JSON.stringify(T[1].seg));
}

/* ── E 計時出錯：薪資動作照常、回應跟基準一樣 ── */
{
  // 時鐘第 k 次丟例外（開頭、中間、結尾都試）：resp 模式下這次就沒有 _timing，回應＝基準原文
  [1, 2, 3, 5, 9, 17, 40, 80, 160].forEach((k) => {
    let n = 0, t = 5000;
    const m = mkWorld(NEW_SRC, { PAY_TIMING: 'resp' }, (w) => { w.sb.__tick = () => { n++; if (n % 1000 === k) throw new Error('假的時鐘壞掉'); return (t += 3); }; w.run('payTmClock_ = function () { return globalThis.__tick(); };'); });
    const W = run(m);
    // 每一步：有 _timing 的就去掉比，沒有的直接比（時鐘壞的那一請求沒有 _timing）
    const bad = [];
    W.forEach((x, i) => {
      const mm = /,"_timing":(\{.*\})\}$/.exec(x.text);
      const text = mm ? x.text.slice(0, mm.index) + '}' : x.text;
      if (text !== A[i].text) bad.push(i + ' 回應');
      if (x.snap !== A[i].snap) bad.push(i + ' 試算表');
    });
    eq(bad, [], 'E 時鐘第 ' + k + ' 次丟例外：回應（去掉 _timing）與試算表跟基準相同');
    eq(m.run('PAY_TM_ === null'), true, 'E 時鐘第 ' + k + ' 次丟例外：PAY_TM_ 回到 null');
  });
  // 每次都丟：等於沒計時
  {
    const m = mkWorld(NEW_SRC, { PAY_TIMING: 'resp' }, (w) => { w.run('payTmClock_ = function () { throw new Error("壞"); };'); });
    sameAsBase(run(m), 'E 時鐘每次都丟例外（resp）');
  }
  // 時鐘回 NaN：開頭就放棄
  {
    const m = mkWorld(NEW_SRC, { PAY_TIMING: 'on' }, (w) => { w.run('payTmClock_ = function () { return NaN; };'); });
    sameAsBase(run(m), 'E 時鐘回 NaN（on）');
    eq(m.logs.filter((l) => /^PAY_TIMING /.test(l)).length, 0, 'E 時鐘回 NaN：沒有寫紀錄');
  }
  // console.log 丟例外
  {
    const m = mkWorld(NEW_SRC, { PAY_TIMING: 'on' }, (w) => { w.sb.console = { log: () => { throw new Error('紀錄壞掉'); }, warn: () => {}, error: () => {} }; });
    sameAsBase(run(m), 'E console.log 丟例外（on）');
  }
  {
    const m = mkWorld(NEW_SRC, { PAY_TIMING: 'resp' }, (w) => { w.sb.console = { log: () => { throw new Error('紀錄壞掉'); }, warn: () => {}, error: () => {} }; });
    sameAsBase(run(m), 'E console.log 丟例外（resp：照樣附 _timing）', true);
  }
  // JSON.stringify 在計時摘要上丟例外（payTmEnd_ 組字串失敗）
  {
    const m = mkWorld(NEW_SRC, { PAY_TIMING: 'on' }, (w) => { w.run('payTmEnd_ = (function (orig) { return function (fr, res, threw) { if (fr) Object.defineProperty(fr, "seg", { get: function () { throw new Error("壞"); } }); return orig(fr, res, threw); }; })(payTmEnd_);'); });
    sameAsBase(run(m), 'E 組計時摘要丟例外（on）');
  }
  // 讀指令碼屬性丟例外：當作關
  {
    const m = mkWorld(NEW_SRC, { PAY_TIMING: 'resp' }, (w) => {
      const orig = w.sb.PropertiesService.getScriptProperties;
      w.sb.PropertiesService.getScriptProperties = () => { const p = orig(); return Object.assign({}, p, { getProperty: (k) => { if (k === 'PAY_TIMING') throw new Error('屬性服務壞掉'); return p.getProperty(k); } }); };
    });
    sameAsBase(run(m), 'E 讀 PAY_TIMING 丟例外＝當作關');
  }
}

/* ── 程式本身：開關名稱、只包四支、不寫分頁 ── */
{
  const blk = NEW_SRC.slice(NEW_SRC.indexOf('/* ═══════════════════ 分段計時'), NEW_SRC.indexOf('/* ═══════════════════ 分頁工具'));
  ok(blk.length > 1000, '計時工具區段找得到');
  eq((blk.match(/getProperty\('PAY_TIMING'\)/g) || []).length, 1, '開關只讀指令碼屬性 PAY_TIMING 一處');
  const code = blk.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  eq(/setProperty|CacheService|payReplaceAll|payAppend|getRange|setValue|insertSheet|UrlFetchApp|Math\.random/.test(code), false, '計時工具不寫屬性、不碰 CacheService、不寫試算表、不連網、不用亂數');
  const m = mkWorld(NEW_SRC, {});
  eq(JSON.parse(m.run('JSON.stringify(PAY_TM_ACTIONS_)')), TM_ACTIONS, '只包 payroll_month／calc／finalize／input_set 四支');
  const others = ['payroll_inputs', 'payroll_get', 'payroll_status', 'payroll_master_get', 'payroll_trend'];
  eq(others.map((a) => m.run('PAYROLL_HANDLERS.' + a + '.toString().indexOf("payTmBegin_") >= 0')), others.map(() => false), '其他動作沒有被包');
}

/* ── F 其他入口（2026-11-30 搬主線時補）：計時也插在共用讀寫工具（paySheet／payRead／payReplaceAll／payAppend／payWriteLocked_／
   payClockSS／payClockRead／paySchedIndex_／payLockStale_）裡，其他動作與 06:00／09:00 觸發器也會走到。
   全部 PAYROLL_HANDLERS 動作（10 月、11 月各一次）＋ payAsOfDaily ＋ payRestOverDaily：開關關、on、resp 都跟基準逐字相同
   （四支被包的動作在 resp 時去掉最後的 _timing 再比；其他動作不准有 _timing）。先跑完上面那串操作，表裡才有草稿、鎖定、手填可讀。 ── */
const ALL_ACTIONS = JSON.parse(mkWorld(BASE_SRC).run('JSON.stringify(Object.keys(PAYROLL_HANDLERS).sort())'));
const TRIGGERS = ['payAsOfDaily', 'payRestOverDaily'];
function runAll(m) {
  run(m);
  const out = [];
  ALL_ACTIONS.forEach((a) => ['2026-10', '2026-11'].forEach((ym) => {
    const text = post(m, { action: a, admin_key: K, ym, store: 'SSLGF', inputs: {} });
    out.push({ label: a + ' ' + ym, action: a, text, snap: snap(m) });
  }));
  TRIGGERS.forEach((fn) => {
    m.run(RESET);
    let text;
    try { const r = m.sb[fn](); text = r === undefined ? 'undefined' : JSON.stringify(r); } catch (e) { text = 'threw ' + String(e && e.message); }
    out.push({ label: fn, action: fn, text, snap: snap(m) });
  });
  return out;
}
const FA = runAll(mkWorld(BASE_SRC));
{
  const okN = FA.filter((x) => { try { return JSON.parse(x.text).ok === true; } catch (e) { return false; } }).length;
  console.log('  （參考）F 基準：' + ALL_ACTIONS.length + ' 個動作 × 2 個月＋' + TRIGGERS.length + ' 個觸發器＝' + FA.length + ' 步，其中回 ok:true 的 ' + okN + ' 步');
  ok(ALL_ACTIONS.length >= 50 && okN >= 40, 'F 基準：動作數 ' + ALL_ACTIONS.length + '、成功步數 ' + okN + '（有真的走到讀寫）');
  // 基準自己再跑一次要一模一樣（確認這組比對是可重現的，不會因為時間、亂數假綠或假紅）
  const FA2 = runAll(mkWorld(BASE_SRC));
  eq(FA2.map((x, i) => (x.text === FA[i].text && x.snap === FA[i].snap ? '' : i + ' ' + x.label)).filter(Boolean), [], 'F 基準跑兩次逐字相同（比對可重現）');
}
function sameAll(W, tag, resp) {
  const bad = [];
  W.forEach((x, i) => {
    const a = FA[i];
    let text = x.text;
    const mm = /,"_timing":(\{.*\})\}$/.exec(text);
    if (mm) {
      if (!resp || TM_ACTIONS.indexOf(x.action) < 0) { bad.push(i + ' 多了 _timing ' + x.label); return; }
      text = text.slice(0, mm.index) + '}';
    }
    if (text !== a.text) bad.push(i + ' 回應 ' + x.label);
    if (x.snap !== a.snap) bad.push(i + ' 試算表 ' + x.label);
  });
  eq(bad, [], tag + '：' + W.length + ' 步（全部動作＋觸發器）的回應與試算表跟基準逐字相同');
}
[[{}, 'F 關（沒設）'], [{ PAY_TIMING: 'yes' }, 'F 關（yes）'], [{ PAY_TIMING: 'on' }, 'F on'], [{ PAY_TIMING: 'resp' }, 'F resp']].forEach(([props, tag]) => {
  const m = mkWorld(NEW_SRC, props);
  const W = runAll(m);
  sameAll(W, tag, props.PAY_TIMING === 'resp');
  const lines = m.logs.filter((l) => /^PAY_TIMING /.test(l)).length;
  const want = props.PAY_TIMING === 'on' || props.PAY_TIMING === 'resp' ? (STEPS.filter((s) => s[0][0] !== '@').length + 2 * TM_ACTIONS.length) : 0;
  eq(lines, want, tag + '：計時紀錄 ' + want + ' 行（只有四支被包的動作會寫；觸發器、其他動作不寫）');
  eq(m.run('PAY_TM_ === null'), true, tag + '：做完 PAY_TM_ 是 null');
});

/* ── G payReplaceAll 回傳值（2026-11-30 補）：計時版把 paySafePut_ 的回傳先存進變數、記完寫入再 return。
   回傳的 undo 必須跟基準一樣能把整張寫回原樣；payReplaceMany_ 後一張失敗時要靠它把前一張退回。開關關與開都驗。 ── */
function replaceCase(src, props) {
  const m = mkWorld(src, props);
  run(m);   // 讓 run／item 有內容
  m.run(RESET + ' payRead("bonus"); payRead("holiday");');   // 先把分頁建好（paySheet 遇到沒有的分頁會建）
  m.run(RESET);
  // 寫回原樣＝每張表去掉最後的空白列後相同（undo 用空字串蓋掉多出來的列，格線列數不會縮回去）
  const tsnap = () => JSON.stringify(JSON.parse(snap(m)), (k, v) => (Array.isArray(v) && v.length && Array.isArray(v[0]) ? (function (a) { a = a.slice(); while (a.length && a[a.length - 1].every((c) => c === '' || c == null)) a.pop(); return a; })(v) : v));
  const before = tsnap();
  const r = {};
  r.type = m.run('(function () { globalThis.__U = payReplaceAll("bonus", [{ ym: "2026-11", store: "SSLGF", emp_id: "E1", bonus_type: "x", label: "測試", amount: 1 }]); return typeof globalThis.__U; })()');
  r.changed = tsnap() !== before;
  m.run('if (typeof globalThis.__U === "function") globalThis.__U();');
  r.undone = tsnap() === before;
  // 空表（h＝0 的路徑）：回空函式
  r.emptyType = m.run('(function () { var sh = getSS().insertSheet("__empty"); return typeof paySafePut_(sh, 1, 3, 0, [], [], "x", null); })()');
  // payReplaceMany_：第二張寫入時丟例外 → 第一張要退回原樣、錯誤往外丟
  m.run(RESET);
  const b2 = tsnap();
  r.many = m.run('(function () { var orig = paySafePut_, n = 0; paySafePut_ = function () { if (++n === 2) throw new Error("假的第二張寫入失敗"); return orig.apply(null, arguments); };' +
    ' try { payReplaceMany_([["bonus", [{ ym: "2026-11", store: "SSLGF", emp_id: "E2", bonus_type: "y", label: "測試", amount: 2 }]], ["holiday", []]]); return "沒丟"; }' +
    ' catch (e) { return "丟了：" + String(e.message).slice(0, 20); } finally { paySafePut_ = orig; } })()');
  r.manyBack = tsnap() === b2;
  return r;
}
{
  const want = replaceCase(BASE_SRC, {});
  eq([want.type, want.changed, want.undone, want.emptyType, want.manyBack], ['function', true, true, 'function', true], 'G 基準：payReplaceAll 回 undo、寫入有改、undo 寫回原樣；空表回函式；payReplaceMany_ 第二張失敗時第一張退回');
  [[{}, '關'], [{ PAY_TIMING: 'on' }, 'on'], [{ PAY_TIMING: 'resp' }, 'resp']].forEach(([props, tag]) => {
    eq(replaceCase(NEW_SRC, props), want, 'G ' + tag + '：payReplaceAll 回傳值與 undo、payReplaceMany_ 退回，跟基準相同');
  });
  // 計時開著、而且正在計時（PAY_TM_ 有值）時，payReplaceAll 照樣回 undo、而且記下 write.<表>
  const m = mkWorld(NEW_SRC, { PAY_TIMING: 'on' });
  run(m);
  m.run(RESET);
  const g = JSON.parse(m.run('(function () { var fr = payTmBegin_("payroll_calc", { store: "SSLGF" }); var u = payReplaceAll("bonus", []); var io = fr.io["write.bonus"]; payTmEnd_(fr, { ok: true }, false); return JSON.stringify({ t: typeof u, n: io && io.n, rows: io && io.rows, nul: PAY_TM_ === null }); })()'));
  eq(g, { t: 'function', n: 1, rows: 0, nul: true }, 'G 計時中：payReplaceAll 回 undo、記一筆 write.bonus、收尾後 PAY_TM_ 回 null');
}

/* ── H 改動清點（2026-11-30 補）：跟基準比，被拿掉的行只有 5 行（都換成等價寫法），加的行除了計時工具區段，
   每一行都只是「呼叫計時函式／存計時起點」；任何人在這個 PR 裡夾帶別的改動，這項就紅。 ── */
{
  // 基準 commit 對分段計時 PR 的頭 6c3a8bb（2026-12-01 改：原本對工作樹；之後疊在上面的 PR（例：補休帳支援店帳號 comp-xstore）會多別的行，
  //   各自用自己的測試清點改動範圍（tests/comp-xstore.test.js 第 8 段），這裡只釘「分段計時這個 PR 本身」夾帶了什麼）
  const TIMING_HEAD = '6c3a8bbe85da6d6c45cad15564488f99e177648d';
  const d = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'diff', '-U0', '--no-color', BASE_COMMIT, TIMING_HEAD, '--', 'apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const lines = d.split('\n');
  const removed = lines.filter((l) => /^-/.test(l) && !/^---/.test(l)).map((l) => l.slice(1).trim());
  const added = lines.filter((l) => /^\+/.test(l) && !/^\+\+\+/.test(l)).map((l) => l.slice(1));
  eq(removed.length, 5, 'H 被拿掉的行＝5 行');
  // 計時工具區段（從標題註解到「分頁工具」之前）整塊另外看過（上面「程式本身」那組），這裡先排除
  const s0 = added.findIndex((l) => l.indexOf('/* ═══════════════════ 分段計時') === 0);
  const s1 = added.findIndex((l, i) => i > s0 && l.indexOf('function payTmWrap_(') === 0);
  let k = s1; while (k < added.length && added[k] !== '}') k++;
  const rest = added.slice(0, s0).concat(added.slice(k + 1)).map((l) => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
  const PURE = [
    /^payTm(Mark|Cnt)_\('[a-z0-9_.]+'(, [A-Za-z0-9_.]+)?\);$/,
    /^const tm[A-Z] = payTmT0_\(\);$/,
    /^const tmL = \(typeof payTmT0_ === 'function'\) \? payTmT0_\(\) : null;$/,
    /^const tmF = tmL != null \? payTmT0_\(\) : null;$/,
    /^(if \(tm[A-Z] != null\) )?payTmIo_\('[a-z.]+'( \+ [^;]+)?, tm[A-Z], (0|rows\.length)\);$/,
    /^payTmWrap_\(PAYROLL_HANDLERS\);$/,
  ];
  const REWRITE = [   // 被拿掉那 5 行的等價寫法（逐字列出）
    'const shR = paySheet(kind), tmR = payTmT0_();',
    'const got = readSheetAsObjects(shR);',
    'const undoW = paySafePut_(sh, 1, nc, h, values, before, PAY_SHEET_NAME[kind] || kind, inv);',
    'return undoW;',
    "if (!lock.tryLock(30000)) { if (tmL != null) payTmIo_('lock.wait', tmL, 0); return false; }",
    "const resM = { ok: true, ym: ym, store: stM, has_clock: payHasClock(stM), inputs: inputs, run: run, annual: (payTmMark_('month.checks'), payAnnualInfo(ym, stM)),",
    "master: (payTmMark_('month.annual'), masterM), roster_mismatch: rosterMiss.length ? rosterMiss : undefined, same_name: sameName.length ? sameName : undefined,",
  ];
  const odd = rest.filter((l) => !PURE.some((re) => re.test(l)) && REWRITE.indexOf(l) < 0);
  eq(odd, [], 'H 加的行（計時工具區段以外）全部是計時呼叫或那 5 行的等價寫法（共 ' + rest.length + ' 行）');
  // 那 5 行的等價寫法：把計時呼叫拿掉之後，跟原文一樣
  const strip = (s) => s.replace(/\(payTmMark_\('[a-z0-9_.]+'\), /g, '(').replace(/annual: \(payAnnualInfo\(ym, stM\)\)/, 'annual: payAnnualInfo(ym, stM)').replace(/master: \(masterM\)/, 'master: masterM')
    .replace(/\/\/.*$/, '').trim();
  eq([strip(REWRITE[5]), strip(REWRITE[6])], [removed[3].replace(/\/\/.*$/, '').trim(), removed[4].replace(/\/\/.*$/, '').trim()], 'H payroll_month 回應物件：拿掉計時記號＝原文（值與求值順序不變）');
  eq(removed.slice(0, 3).map((l) => l.replace(/\/\/.*$/, '').trim()), ['const got = readSheetAsObjects(paySheet(kind));', 'return paySafePut_(sh, 1, nc, h, values, before, PAY_SHEET_NAME[kind] || kind, inv);', 'if (!lock.tryLock(30000)) return false;'], 'H 被拿掉的另外 3 行就是 payRead／payReplaceAll／payWriteLocked_ 那三行');
}

console.log('\n' + (fail ? '❌' : '✅') + ' 薪資分段計時：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
