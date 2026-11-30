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
const NEW_SRC = H.R('apps-script/Payroll.gs');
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
  const meta = JSON.parse(m.run('JSON.stringify({ n: PAY_SHEET_NAME, s: PAY_SHEETS })'));
  const DB = { master: MASTER, store: STORES, xmap: XMAP, holiday: HOLIDAY };
  Object.keys(DB).forEach((kind) => {
    const sh = m.self.insertSheet(meta.n[kind]), cols = meta.s[kind];
    sh.values.push(cols.slice());
    DB[kind].forEach((r) => sh.values.push(cols.map((c) => (r[c] === undefined ? '' : r[c]))));
  });
  m.logs = logs;
  if (tweak) tweak(m);
  return m;
}
const RESET = 'PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {}; EMPID_TEXT_DONE_ = {}; REQ_PEER_MEMO_ = {}; LIFF_STEPS_ = null;';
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

console.log('\n' + (fail ? '❌' : '✅') + ' 薪資分段計時：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
