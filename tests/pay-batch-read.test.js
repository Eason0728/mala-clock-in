/**
 * 薪資「乙」：一次讀回多張表（指令碼屬性 PAY_BATCH_READ：off／compare／on，2026-12-06）。
 *
 * 不可降的標準（基準＝main 37f27c5 的 Payroll.gs，sha1 e97a0b39dd1d＝光復 gf@370 服務中；PAY_BR_BASE 可覆蓋）：
 *   一、關（沒設、off、填錯值、讀屬性丟例外）：四支動作＋全部薪資動作×2 個月＋06:00／09:00 觸發器的回應、所有試算表格子、
 *       找分頁與開試算表的順序與次數，跟基準逐位元組相同；沒送任何 Sheets API、沒寫快取、沒寫比對紀錄。拿掉本包（strip-batch-read）＝基準逐字。
 *   二、比對（compare）：回應、格子、找分頁順序跟基準相同（計算用現行讀法）；新讀法轉出來的值逐格相同（0 差異）；紀錄看得到比了幾張。
 *   三、開（on）：回應與格子跟基準相同；真的有分頁改用新讀法（實際 getDataRange 次數變少）。
 *   四、各種格子型別（數字、日期、日期時間、只有時間、空白、布林、字串數字、前導零、公式結果、尾端空白列欄、錯誤值、不是 A1 起）轉換對照；
 *       整秒時間四捨五入到毫秒（捨去／進位反證會錯）；時長超過一天、1980 年以前的日期、認不得的格式種類＝那張照舊讀。
 *   五、新讀法失敗（沒權杖、fetchAll 丟例外、403、429、500、400、回應不是 JSON、時區不是台北）：自動照現行讀法、結果相同、記失敗次數。
 *   六、寫過、失效、進寫鎖之後不用新讀法那份（不會拿到寫入前的舊值）。
 *   七、比對紀錄：只用一個屬性 PAY_BATCH_READ_STAT（≤8500 位元組，超過丟最舊並計數；統計鎖只試 10 毫秒，拿不到放快取固定 4 格、滿了丟掉並計數；
 *       舊版 PAY_BATCH_READ_LOST_* 照算、重設時清）；造差異抓得到（哪張表哪一格、兩邊型別代碼），不含值、姓名、試算表 ID、權杖；payroll_status 帶 batch_read 才附摘要。
 *   八、管理動作 payroll_batch_read_set（2026-12-07）：只設 PAY_BATCH_READ、off＝刪掉、其他值 bad_mode 不寫、帶範圍擋、夾帶欄位無效；屬性數 關 +0／compare +2。
 *   九、關（沒設、off、填錯值）跟 27810c3（PR 314 合併、光復 @371）逐步等價：回應、格子、找分頁、讀格子、指令碼屬性與快取每一次讀寫都相同；
 *       兩版各拿掉段落（strip-batch-read）都＝37f27c5；關的路徑函式一字不差。
 * 假 Apps Script＝tests/helpers/gs-sandbox.js；getDataRange 改成跟真的一樣只到有內容的最後一列／欄。全部虛構資料。
 */
'use strict';
const path = require('path'), crypto = require('crypto'), cp = require('child_process'), vm = require('vm');
const H = require('./helpers/gs-sandbox');
const stripBR = require('./helpers/strip-batch-read');
const cutRecheck = require('./helpers/dup-empid-recheck');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); }
};
const ok = (c, m) => eq(!!c, true, m);

const NEW_SRC = H.R('apps-script/Payroll.gs');
const NEW_ALL = require('./helpers/strip-dash-xsup')(NEW_SRC);   // 2026-12-22 儀表板跨店支援調整（payroll_trend 2026-11 起多欄位、多讀一次門市表）先拿掉：只給「全部薪資動作跟舊基準逐字相同」那幾項（runAll）用，本功能由 dash-xsup-cost.test.js 守
const BASE_REF = process.env.PAY_BR_BASE || '37f27c5', BASE_SHA1 = 'e97a0b39dd1d';
const BASE_SRC = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE_REF + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
if (!process.env.PAY_BR_BASE && crypto.createHash('sha1').update(BASE_SRC).digest('hex').slice(0, 12) !== BASE_SHA1) throw new Error('基準內容不對');
console.log('基準＝' + BASE_REF + '（' + BASE_SHA1 + '）');
ok(/function payBrGot_\(/.test(NEW_SRC), '本版有一次讀回多張');
eq(stripBR(require('./helpers/strip-health-dep')(NEW_SRC)) === BASE_SRC, true, '零 拿掉本包（strip-batch-read）後跟基準逐位元組相同（本包只加一段＋7 處單行掛勾）');

/* ── 世界（同 pay-read-batch-shadow：本店 SSLGF＝本系統表、支援店 SSLHQ＝另一份打卡表 PEER_HQ） ── */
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
  own.leave.push(['2026-10-14', NAMES[1], '事假', 4], ['2026-11-12', NAMES[1], '病假', 8]);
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

/* 假 Sheets API：照真的 spreadsheets.get（includeGridData、ranges＝整張分頁）回 properties.sheetId／title＋effectiveValue＋numberFormat.type；
   數字／字串／布林照型別、Date 回序號＋DATE_TIME、空白格回 {}、尾端空白照真的省略。tweak(id, title, rowData) 可改回應（造差異）。 */
const TZ = 8 * 3600000;
const serialOf = (d) => (d.getTime() + TZ) / 86400000 + 25569;
const cellOf = (c) => {
  if (c === '' || c == null) return {};
  if (c instanceof Date) return { effectiveValue: { numberValue: serialOf(c) }, effectiveFormat: { numberFormat: { type: 'DATE_TIME' } } };
  if (typeof c === 'number') return { effectiveValue: { numberValue: c } };
  if (typeof c === 'boolean') return { effectiveValue: { boolValue: c } };
  return { effectiveValue: { stringValue: String(c) } };
};
function fakeApi(m, opt) {
  opt = opt || {};
  const books = Object.assign({ SELF: m.self }, m.peers);
  const calls = [];
  const one = (req) => {
    const mm = /\/spreadsheets\/([^?]+)\?(.*)$/.exec(req.url);
    const id = decodeURIComponent(mm[1]);
    const titles = mm[2].split('&').filter((p) => p.indexOf('ranges=') === 0).map((p) => decodeURIComponent(p.slice(7)).replace(/^'|'$/g, '').replace(/''/g, "'"));
    calls.push({ id, auth: req.headers && req.headers.Authorization, titles, fields: /fields=([^&]*)/.exec(mm[2])[1], mute: req.muteHttpExceptions });
    const code = typeof opt.code === 'function' ? opt.code(id) : opt.code;
    if (code) return { getResponseCode: () => code, getContentText: () => '{"error":{}}' };
    if (opt.badJson) return { getResponseCode: () => 200, getContentText: () => '<html>' };
    const bk = books[id];
    if (titles.some((t) => !bk.sh[t])) return { getResponseCode: () => 400, getContentText: () => '{"error":{"message":"Unable to parse range"}}' };
    const sheets = titles.map((t) => {
      const sh = bk.sh[t];   // 直接拿分頁內容（不經 getSheetByName，免得算進找分頁紀錄）
      const vals = sh.values;
      let lastR = -1;
      vals.forEach((r, i) => { if ((r || []).some((c) => c !== '' && c != null)) lastR = i; });
      const rowData = vals.slice(0, lastR + 1).map((r) => {
        const row = (r || []).slice(); while (row.length && (row[row.length - 1] === '' || row[row.length - 1] == null)) row.pop();
        return { values: row.map(cellOf) };
      });
      if (opt.tweak) opt.tweak(id, t, rowData);
      return { properties: { sheetId: sh.getSheetId(), title: t }, data: [{ startRow: 0, startColumn: 0, rowData }] };
    });
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ properties: { timeZone: opt.tz || 'Asia/Taipei' }, sheets }) };
  };
  m.sb.UrlFetchApp = Object.assign({}, m.sb.UrlFetchApp, { fetchAll: (reqs) => { m.LOG.push('fetchAll:' + reqs.length); if (opt.throwAll) throw new Error('假的 fetchAll 失敗'); return reqs.map(one); } });
  m.sb.ScriptApp = Object.assign({}, m.sb.ScriptApp || {}, { getOAuthToken: () => { if (opt.noTok) throw new Error('沒權杖'); return 'TOK-FAKE-123'; } });
  return calls;
}

function mkWorld(src, props, tweak) {
  const ck = clockData();
  const m = H.make({ now: H.T('2026-11-29T10:00:00'), self: ck.own, peers: { PEER_HQ: ck.hq }, props: Object.assign({}, props || {}) });
  const logs = [];
  m.sb.console = { log: (...a) => logs.push(a.join(' ')), warn: () => {}, error: () => {}, info: () => {} };
  m.sb.LockService = Object.assign({}, m.sb.LockService, { getUserLock: () => ({ tryLock: () => true, releaseLock: () => {} }) });
  vm.runInContext(src, m.sb, { filename: 'apps-script/Payroll.gs' });
  const meta = JSON.parse(m.run('JSON.stringify({ n: PAY_SHEET_NAME, s: PAY_SHEETS })'));
  const DB = { master: MASTER, store: STORES, xmap: XMAP, holiday: HOLIDAY };
  Object.keys(DB).forEach((kind) => {
    const sh = m.self.insertSheet(meta.n[kind]), cols = meta.s[kind].filter((c) => !(kind === 'master' && c === 'health_dep'));   // 2026-12-07：正式主檔沒有健保眷屬人數欄（沒人填不建欄），兩版用同一份表頭
    sh.values.push(cols.slice());
    DB[kind].forEach((r) => sh.values.push(cols.map((c) => (r[c] === undefined ? '' : r[c]))));
  });
  if (!m.peers.PEER_HQ.getSheetByName('requests')) m.peers.PEER_HQ.insertSheet('requests').values.push(['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'hours', 'status']);
  // getDataRange 跟真的一樣：只到有值的最後一列、最後一欄；getName 回真的分頁名（假環境原本回編號）；每次真的讀格子記一筆 gdr
  const LOG = m.LOG = [];
  const patchBook = (id, bk) => {
    const fix = (sh, nm) => {
      if (sh.__fixed) return sh;
      sh.__fixed = true;
      sh.getName = () => nm;
      sh.getDataRange = () => ({ getValues: () => {
        LOG.push('gdr:' + id + ':' + nm);
        const v = sh.values; let lr = -1, lc = -1;
        v.forEach((r, i) => (r || []).forEach((c, j) => { if (c !== '' && c != null) { if (i > lr) lr = i; if (j > lc) lc = j; } }));
        if (lr < 0) return [['']];
        const out = []; for (let i = 0; i <= lr; i++) { const row = []; for (let j = 0; j <= lc; j++) { const c = (v[i] || [])[j]; row.push(c === undefined || c === null ? '' : c); } out.push(row); }
        return out;
      } });
      return sh;
    };
    Object.keys(bk.sh).forEach((nm) => fix(bk.sh[nm], nm));
    const g = bk.getSheetByName, ins = bk.insertSheet;
    bk.getSheetByName = (nm) => { LOG.push('sheet:' + id + ':' + nm); const sh = g(nm); return sh ? fix(sh, nm) : sh; };
    bk.insertSheet = (nm) => fix(ins(nm), nm);
  };
  patchBook('SELF', m.self);
  Object.keys(m.peers).forEach((k) => patchBook(k, m.peers[k]));
  const oo = m.sb.SpreadsheetApp.openById;
  m.sb.SpreadsheetApp = Object.assign({}, m.sb.SpreadsheetApp, { openById: (id) => { LOG.push('open:' + id); return oo(id); } });
  // 快取寫入記一筆（關的時候不該有）
  const cs = m.sb.CacheService.getScriptCache;
  m.sb.CacheService = { getScriptCache: () => { const c = cs(); return Object.assign({}, c, { put: (k, v, t) => { LOG.push('cache.put:' + k); return c.put(k, v, t); } }); } };
  m.logs = logs;
  if (tweak) tweak(m);
  return m;
}
const RESET = 'PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {}; PAY_CLOCK_MISSING = {}; EMPID_TEXT_DONE_ = {}; REQ_PEER_MEMO_ = {}; LIFF_STEPS_ = null;';
function snap(m) {
  const one = (bk) => { const o = {}; Object.keys(bk.sh).sort().forEach((k) => { o[k] = bk.sh[k].values; }); return o; };
  const out = { SELF: one(m.self) };
  Object.keys(m.peers).sort().forEach((id) => { out[id] = one(m.peers[id]); });
  return JSON.stringify(out);
}
const K = 'ADM';
const IN10 = { E1: { hours: 170, extra_ot: 2, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0, support: [], full_attend: 1, work_days: 22, meal_on: 1, holiday_h: 0 } };
const IN11 = { E4: { hours: 80, extra_ot: 0, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0, support: [], work_days: 18, holiday_h: 0 } };
const STEPS = [
  ['10 月開頁（順便試算寫入）', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月重算', { action: 'payroll_calc', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月存工時', { action: 'payroll_input_set', ym: '2026-10', store: 'SSLGF', inputs: IN10 }],
  ['10 月存完重算', { action: 'payroll_calc', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月鎖定', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: true, operator: '會計' }],
  ['10 月已鎖定開頁', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月解鎖', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: false, reason: '測試', operator: '會計' }],
  ['11 月開頁（月中草稿）', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['11 月存工時', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: IN11 }],
  ['11 月重算', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['@2026-12-01T10:00:00', null],
  ['12/1 開 11 月（整月重算）', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['12/1 再開 11 月（不重算）', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['12/1 鎖定 11 月', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: true, operator: '會計' }],
  ['12/1 再開已鎖定 11 月', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['月結狀態（沒帶 batch_read）', { action: 'payroll_status', ym: '2026-11', store: 'SSLGF' }],
  ['錯的金鑰', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', admin_key: 'WRONG' }],
];
const TM = ['payroll_month', 'payroll_calc', 'payroll_finalize', 'payroll_input_set'];
function run(m, steps) {
  const out = [];
  (steps || STEPS).forEach(([label, body]) => {
    if (label[0] === '@') { m.setNow(label.slice(1)); return; }
    m.run(RESET);
    const n0 = m.LOG.length;
    const text = m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ admin_key: K }, body)) } }).text;
    out.push({ label, action: body.action, text, snap: snap(m), log: m.LOG.slice(n0) });
  });
  return out;
}
const sheetsOnly = (log) => log.filter((x) => x.indexOf('sheet:') === 0);
const opens = (log) => log.filter((x) => x.indexOf('open:') === 0);
const gdr = (log) => log.filter((x) => x.indexOf('gdr:') === 0).length;
const stat = (m) => JSON.parse(m.props.PAY_BATCH_READ_STAT || '{}');
const diffIdx = (W, A, f) => W.map((x, i) => (f(x) === f(A[i]) ? '' : i + ' ' + x.label)).filter(Boolean);

/* ── 一、關 ── */
const A = run(mkWorld(BASE_SRC, {}));
/* 2027-01-02 同店同工號擋：「10 月鎖定」、以及 10／11 月會試算寫草稿的六個步驟，寫鎖內各多重讀一次薪資主檔（找分頁、讀格子、開試算表各一次；2026-12 起的月份不多）。
   只拿掉這三筆、各要剛好一次；其他步驟與其他讀取照舊逐字比。 */
const CALC_RECHECK = { '10 月開頁（順便試算寫入）': 'run', '10 月重算': 'run', '10 月存完重算': 'run', '11 月開頁（月中草稿）': 'hol', '11 月重算': 'hol', '12/1 開 11 月（整月重算）': 'hol' };   // 值＝它前面那一筆是讀薪資列、還是看選舉假名單
function dropRecheck(W, tag) {
  const read = (t) => ['sheet:SELF:payroll_' + t, 'gdr:SELF:payroll_' + t, 'open:SELF'];
  const seen = [], calc = [];
  const out = W.map((x) => {
    const prev = CALC_RECHECK[x.label];
    if (prev) {
      const log = x.log.slice();
      calc.push(cutRecheck(log, prev === 'run' ? read('run') : ['sheet:SELF:payroll_hol_emp', 'open:SELF'], read('master'), ['sheet:SELF:payroll_run', 'open:SELF', 'sheet:SELF:payroll_item']));
      return Object.assign({}, x, { log });
    }
    if (x.label !== '10 月鎖定') return x;
    const log = x.log.slice();
    seen.push(cutRecheck(log, read('run'), read('master'), ['sheet:SELF:payroll_run', 'open:SELF', 'sheet:SELF:payroll_audit']));
    return Object.assign({}, x, { log });
  });
  eq(seen, [1], tag + '：10 月鎖定在寫鎖內、寫 final 前重讀薪資主檔剛好一次（0 次、兩次都算失敗）');
  eq(calc, [1, 1, 1, 1, 1, 1], tag + '：10／11 月試算寫草稿前在寫鎖內重讀薪資主檔，六個步驟各剛好一次');
  return out;
}
{
  const r = A.map((x) => { try { const j = JSON.parse(x.text); return j.ok === false ? j.error : 'ok'; } catch (e) { return 'bad'; } });
  console.log('  基準各步：' + r.join(' / '));
  ok(r.filter((x) => x === 'ok').length >= 12, '一 基準大多數步驟成功（有真的讀寫）');
}
function sameAsBase(W, tag, opt) {
  opt = opt || {};
  eq(diffIdx(W, A, (x) => x.text), [], tag + '：回應逐字相同');
  eq(diffIdx(W, A, (x) => x.snap), [], tag + '：所有試算表格子相同');
  eq(diffIdx(W, A, (x) => JSON.stringify(sheetsOnly(x.log))), [], tag + '：找分頁的順序與次數相同');
  eq(diffIdx(W, A, (x) => JSON.stringify(opens(x.log))), [], tag + '：開試算表的順序與次數相同');
  if (opt.sameReads) eq(diffIdx(W, A, (x) => gdr(x.log)), [], tag + '：真的讀格子（getDataRange）的次數相同');
}
[[{}, '一 沒設'], [{ PAY_BATCH_READ: 'off' }, '一 off'], [{ PAY_BATCH_READ: 'ON1' }, '一 填錯值 ON1'], [{ PAY_BATCH_READ: 'yes' }, '一 填錯值 yes'], ['throw', '一 讀屬性丟例外']].forEach(([props, tag]) => {
  let fetched = 0;
  const m = mkWorld(NEW_SRC, props === 'throw' ? {} : props, (w) => {
    w.sb.UrlFetchApp = Object.assign({}, w.sb.UrlFetchApp, { fetchAll: () => { fetched++; return []; } });
    if (props === 'throw') {
      const gp = w.sb.PropertiesService.getScriptProperties;
      w.sb.PropertiesService.getScriptProperties = () => { const p = gp(); return Object.assign({}, p, { getProperty: (k) => { if (k === 'PAY_BATCH_READ') throw new Error('屬性服務壞了'); return p.getProperty(k); } }); };
    }
  });
  const W = run(m);
  sameAsBase(dropRecheck(W, tag), tag, { sameReads: true });
  eq([fetched, W.some((x) => x.log.some((l) => /^cache\.put:PAY_BR_/.test(l))), Object.keys(m.props).filter((k) => /^PAY_BATCH_READ_/.test(k))], [0, false, []],
    tag + '：沒送 Sheets API、沒寫清單快取與暫存快取、沒寫比對紀錄（屬性一個都沒多）');
});
/* 全部薪資動作＋觸發器（關／開）：回應、格子、找分頁跟基準相同 */
const ALL = JSON.parse(mkWorld(BASE_SRC).run('JSON.stringify(Object.keys(PAYROLL_HANDLERS).sort())'));
function runAll(m) {
  run(m);
  const out = [];
  ALL.forEach((a) => ['2026-10', '2026-11'].forEach((ym) => {
    m.run(RESET);
    const n0 = m.LOG.length;
    const text = m.sb.doPost({ postData: { contents: JSON.stringify({ action: a, admin_key: K, ym, store: 'SSLGF', inputs: {} }) } }).text;
    out.push({ label: a + ' ' + ym, text, snap: snap(m), log: m.LOG.slice(n0) });
  }));
  ['payAsOfDaily', 'payRestOverDaily'].forEach((fn) => {
    m.run(RESET);
    const n0 = m.LOG.length;
    let text; try { const r = m.sb[fn](); text = r === undefined ? 'undefined' : JSON.stringify(r); } catch (e) { text = 'threw ' + e.message; }
    out.push({ label: fn, text, snap: snap(m), log: m.LOG.slice(n0) });
  });
  return out;
}
const FA = runAll(mkWorld(BASE_SRC));
{
  const FB = runAll(mkWorld(NEW_ALL));
  eq(diffIdx(FB, FA, (x) => x.text + x.snap), [], '一 關：全部 ' + ALL.length + ' 個薪資動作 ×2 個月＋2 個觸發器（' + FA.length + ' 步）回應與格子逐字相同');
  eq(diffIdx(FB, FA, (x) => JSON.stringify(sheetsOnly(x.log)) + JSON.stringify(opens(x.log)) + gdr(x.log)), [], '一 關：同上，找分頁、開試算表、讀格子次數相同');
}

/* ── 二、比對（compare）── */
let calls2;
const m2 = mkWorld(NEW_SRC, { PAY_BATCH_READ: ' Compare ' }, (w) => { calls2 = fakeApi(w); });
const C2 = run(m2);
{
  const R2 = dropRecheck(C2, '二 compare');
  eq(diffIdx(C2, A, (x) => x.text), [], '二 compare：回應逐字相同（計算用現行讀法）');
  eq(diffIdx(C2, A, (x) => x.snap), [], '二 compare：所有試算表格子相同');
  eq(diffIdx(R2, A, (x) => JSON.stringify(sheetsOnly(x.log)) + JSON.stringify(opens(x.log))), [], '二 compare：找分頁、開試算表的順序與次數相同（新讀法不經 SpreadsheetApp）');
  eq(diffIdx(R2, A, (x) => gdr(x.log)), [], '二 compare：現行讀法照樣每張都讀（getDataRange 次數相同）');
  const S = stat(m2);
  console.log('  （參考）compare 合計：' + JSON.stringify(S.tot) + '；fb ' + JSON.stringify(S.fb) + '；批次呼叫 ' + calls2.length + ' 次');
  ok(S.tot.cmp >= 40 && S.tot.same === S.tot.cmp && S.tot.diff === 0 && S.tot.cells === 0 && !Object.keys(S.fail || {}).length, '二 compare：新讀法轉出來的值逐格相同（比了 ' + S.tot.cmp + ' 張次、0 張不同、0 次失敗）');
  eq(S.tot.req_cmp, C2.filter((x) => TM.indexOf(x.action) >= 0 && x.label !== '錯的金鑰').length, '二 compare：每個（有金鑰的）四支動作請求都記一次');
  ok(calls2.every((c) => c.auth === 'Bearer TOK-FAKE-123' && c.mute === true && /includeGridData|effectiveValue/.test(decodeURIComponent(c.fields))) && calls2.some((c) => c.id === 'PEER_HQ') && calls2.some((c) => c.id === 'SELF'),
    '二 compare：本系統表與別店打卡表都有一次讀回、帶權杖、不丟例外（muteHttpExceptions）');
  eq(C2[C2.length - 1].log.filter((l) => /^fetchAll/.test(l)).length, 0, '二 錯的金鑰：不送 Sheets API');
  eq(C2[0].log.filter((l) => /^fetchAll/.test(l)).length, 0, '二 第一次請求沒有清單＝不預讀、只學清單');
  ok(C2[0].log.some((l) => l === 'cache.put:PAY_BR_PLAN|SSLGF'), '二 第一次請求學到清單（PAY_BR_PLAN|SSLGF）');
  eq(C2.filter((x) => x.log.some((l) => /^fetchAll:/.test(l))).map((x) => x.log.filter((l) => /^fetchAll:/.test(l)).length).every((n) => n === 1), true, '二 每個請求最多送一次 fetchAll（所有試算表同時送）');
  ok(S.day && Object.keys(S.day).length >= 1 && S.from && S.last, '二 紀錄有每日明細與起訖時間');
}

/* ── 三、開（on）── */
let calls3;
const m3 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'ON' }, (w) => { calls3 = fakeApi(w); });
const C3 = run(m3);
{
  sameAsBase(dropRecheck(C3, '三 on'), '三 on');
  const S = stat(m3);
  const gA = A.map((x) => gdr(x.log)), gC = C3.map((x) => gdr(x.log));
  console.log('  （參考）on 合計：' + JSON.stringify(S.tot) + '；照舊讀原因 ' + JSON.stringify(S.fb));
  console.log('  （參考）每步真的讀格子次數 基準→on：' + C3.map((x, i) => x.label.replace(/（.*）/, '') + ' ' + gA[i] + '→' + gC[i]).join('；'));
  ok(S.tot.used >= 30 && S.tot.req_on >= 10 && !Object.keys(S.fail || {}).length, '三 on：真的有分頁改用新讀法（' + S.tot.used + ' 張次）、沒有讀失敗');
  ok(gC.reduce((a, b) => a + b, 0) < gA.reduce((a, b) => a + b, 0) * 0.7, '三 on：實際一張一張讀的次數變少（' + gA.reduce((a, b) => a + b, 0) + ' → ' + gC.reduce((a, b) => a + b, 0) + '）');
  const fin = C3.findIndex((x) => x.label === '12/1 鎖定 11 月');
  console.log('  （參考）12/1 鎖定 11 月：一張一張讀 ' + gA[fin] + ' 次 → ' + gC[fin] + ' 次；這次一次讀回 ' + (C3[fin].log.filter((l) => /^fetchAll:/.test(l)).join(',') || '無'));
  // 全部動作＋觸發器在 on 也一樣（沒包的動作本來就照舊讀）
  const FC = runAll(mkWorld(NEW_ALL, { PAY_BATCH_READ: 'on' }, (w) => fakeApi(w)));
  const FA2 = runAll(mkWorld(BASE_SRC, {}, (w) => fakeApi(w)));   // 假 API 會放一個 ScriptApp（觸發器設定動作看得到），基準也裝一樣的才公平
  eq(diffIdx(FC, FA2, (x) => x.text + x.snap), [], '三 on：全部薪資動作 ×2 個月＋2 個觸發器回應與格子逐字相同（基準同樣裝假 API）');
}
// PAY_TIMING＝resp＋on：_timing 過 mini 代轉驗形狀、多 br 計數；回應去掉 _timing 跟基準相同
const PROXY_KEY = /^[a-z0-9_.]{1,60}$/, PROXY_STR = /^[a-z0-9_.]{1,64}$/;
function proxyShapeOk(t) {   // 抄 dzy-minikit kit/runner/proxy.js timingShapeOk（2026-11-30 版）
  if (!t || typeof t !== 'object' || Array.isArray(t)) return false;
  let keys = 0;
  const walk = (o, depth) => {
    if (depth > 3) return false;
    for (const k of Object.keys(o)) {
      if (++keys > 400) return false;
      if (!PROXY_KEY.test(k) || k === '__proto__') return false;
      const v = o[k];
      if (typeof v === 'number') { if (!Number.isFinite(v)) return false; continue; }
      if (typeof v === 'string') { if (depth === 1 && ['action', 'res'].indexOf(k) !== -1 && PROXY_STR.test(v)) continue; return false; }
      if (v && typeof v === 'object' && !Array.isArray(v)) { if (!walk(v, depth + 1)) return false; continue; }
      return false;
    }
    return true;
  };
  return walk(t, 1) && JSON.stringify(t).length <= 4000;
}
const stripTm = (text) => { const mm = /,"_timing":(\{.*\})\}$/.exec(text); return mm ? { body: text.slice(0, mm.index) + '}', tm: JSON.parse(mm[1]) } : { body: text, tm: null }; };
{
  const W = run(mkWorld(NEW_SRC, { PAY_BATCH_READ: 'on', PAY_TIMING: 'resp' }, (w) => fakeApi(w)));
  eq(diffIdx(W, A, (x) => stripTm(x.text).body + x.snap), [], '三 on＋PAY_TIMING=resp：回應去掉 _timing 與格子跟基準相同');
  const T = W.map((x) => stripTm(x.text).tm).filter(Boolean);
  ok(T.length >= 10 && T.every((t) => proxyShapeOk(t)) && T.filter((t) => t.res !== 'unauthorized').every((t) => t.cnt.br_mode === 2), '三 _timing 過 mini 代轉驗形狀、（有金鑰的）都帶 cnt.br_*');
  ok(T.some((t) => t.io['br.fetch'] && t.cnt.br_used > 0), '三 _timing 記到一次讀回的毫秒（io br.fetch）與用了幾張');
}

/* ── 四、型別轉換對照（payBrCell_／payBrGrid_） ── */
{
  const m = mkWorld(NEW_SRC, {});
  const g = (data) => JSON.parse(m.run('JSON.stringify((function(){ var r = payBrGrid_(' + JSON.stringify(data) + '); return !Array.isArray(r) ? "UNS:" + r.uns : r.map(function (row) { return row.map(function (v) { return v instanceof Date ? { D: v.getTime() } : v; }); }); })())'));
  const sv = (s) => ({ effectiveValue: { stringValue: s } }), nv = (n, ty) => (ty ? { effectiveValue: { numberValue: n }, effectiveFormat: { numberFormat: { type: ty } } } : { effectiveValue: { numberValue: n } });
  const fv = (f, ev) => Object.assign({ userEnteredValue: { formulaValue: f } }, ev ? { effectiveValue: ev } : {});
  const tpe = (y, mo, d, h, mi, s) => Date.UTC(y, mo - 1, d, h || 0, mi || 0, s || 0) - TZ;
  const ser = (ms) => (ms + TZ) / 86400000 + 25569;
  const longJson = JSON.stringify({ a: 'x'.repeat(5000), b: [1, 2, 3] });
  const cases = [
    ['字串', [{ values: [sv('abc')] }], [['abc']]],
    ['前導零的文字數字、字串數字', [{ values: [sv('001'), sv('0912'), sv('8.5')] }], [['001', '0912', '8.5']]],
    ['數字（小數、負數、0）', [{ values: [nv(8.5), nv(-500), nv(0)] }], [[8.5, -500, 0]]],
    ['百分比、貨幣、數字、文字格式裡的數字＝數字', [{ values: [nv(0.25, 'PERCENT'), nv(1200, 'CURRENCY'), nv(3, 'NUMBER'), nv(5, 'TEXT'), nv(1e3, 'SCIENTIFIC')] }], [[0.25, 1200, 3, 5, 1000]]],
    ['布林', [{ values: [{ effectiveValue: { boolValue: true } }, { effectiveValue: { boolValue: false } }] }], [[true, false]]],
    ['日期（DATE）', [{ values: [nv(ser(tpe(2026, 11, 30)), 'DATE')] }], [[{ D: tpe(2026, 11, 30) }]]],
    ['日期時間（DATE_TIME，到秒）', [{ values: [nv(ser(tpe(2026, 11, 30, 9, 30, 15)), 'DATE_TIME')] }], [[{ D: tpe(2026, 11, 30, 9, 30, 15) }]]],
    ['只有時間（TIME＝1899-12-30 那天）', [{ values: [nv(0.375, 'TIME')] }], [[{ D: tpe(1899, 12, 30, 9, 0, 0) }]]],
    ['公式結果（只看計算後的值）', [{ values: [fv('=1+1', { numberValue: 2 }), fv('=A1&"x"', { stringValue: '2x' }), fv('=TRUE', { boolValue: true })] }], [[2, '2x', true]]],
    ['公式算出空字串在最後一欄＝空字串、算進範圍', [{ values: [sv('h'), fv('=""')] }], [['h', '']]],
    ['很長的 JSON 字串', [{ values: [sv(longJson)] }], [[longJson]]],
    ['中間空白格＝空字串', [{ values: [sv('a'), {}, sv('c')] }, { values: [{}, nv(1)] }], [['a', '', 'c'], ['', 1, '']]],
    ['尾端空白列與空白欄不算', [{ values: [sv('h1'), sv('h2'), {}, {}] }, { values: [nv(1), {}] }, { values: [{}, {}] }, {}], [['h1', 'h2'], [1, '']]],
    ['只有格式沒有值的格不算範圍', [{ values: [sv('h'), { effectiveFormat: { numberFormat: { type: 'DATE' } } }] }], [['h']]],
    ['空字串值（stringValue ""）照樣是空字串', [{ values: [sv('h'), sv('')] }], [['h', '']]],
    ['整張空白＝[[""]]（同 getDataRange 的 A1）', [{ values: [{}] }], [['']]],
    ['沒有 rowData＝[[""]]', [], [['']]],
    ['錯誤值（#N/A 等）→ 這張不支援', [{ values: [sv('h'), { effectiveValue: { errorValue: { type: 'N_A', message: 'x' } } }] }], 'UNS:err'],
    ['認不得的值型別 → 這張不支援', [{ values: [{ effectiveValue: { foo: 1 } }] }], 'UNS:err'],
  ];
  cases.forEach(([nm, rd, want]) => eq(g({ startRow: 0, startColumn: 0, rowData: rd }), want, '四 ' + nm));
  eq(g({ startRow: 1, startColumn: 0, rowData: [{ values: [sv('x')] }] }), 'UNS:shape', '四 不是從 A1 開始的範圍 → 不支援');
  eq(m.run('[payBrTy_("a"), payBrTy_(""), payBrTy_(1), payBrTy_(true), payBrTy_(new Date(0)), payBrTy_(undefined), payBrTy_(null), payBrTy_({})].join(",")'), '1,2,3,4,5,6,7,8', '四 型別代碼 1 字串 2 空字串 3 數字 4 布林 5 日期 6 沒有 7 null 8 其他');
  eq(m.run('[payBrEq_(new Date(5), new Date(5)), payBrEq_(new Date(5), 5), payBrEq_("1", 1), payBrEq_("", undefined), payBrEq_(0, 0), payBrEq_("001", "1")].join(",")'), 'true,false,false,false,true,false', '四 相等：日期比毫秒、型別要一樣（"1"≠1、""≠沒有、"001"≠"1"）');
  // 端到端：一張放了各種型別的分頁，on 讀到的物件跟現行讀法逐格相同（含 Date 毫秒、型別）
  const w = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'on' }, (x) => fakeApi(x));
  const tsh = w.self.insertSheet('typetest');
  tsh.values.push(['id', 'num', 'txt', 'zero', 'flag', 'when', 'pct', 'json', 'blank', 'tail']);
  tsh.values.push(['E1', 8.25, '共 3 天', '001', true, new w.sb.Date(tpe(2026, 11, 3, 9, 0, 5)), 0.05, '{"a":[1,2]}', '', 'x']);
  tsh.values.push(['E2', -1, '', '0', false, new w.sb.Date(tpe(1899, 12, 30, 18, 30, 0)), 0, '', '', '']);
  tsh.values.push(['', '', '', '', '', '', '', '', '', '']);
  const gid = tsh.getSheetId();
  const res = JSON.parse(w.run('(function(){ var sh = getSS().getSheetByName("typetest"); var cur = readSheetAsObjects(sh); PAY_BR_ = payBrNew_(2, "t", "SSLGF"); payBrPrefetch_(PAY_BR_, [["SELF", "' + gid + '", "typetest"]]); var got = payBrGot_(sh, "p|typetest"); var used = PAY_BR_.st.used; PAY_BR_ = null; ' +
    'var enc = function (o) { return JSON.stringify(o, function (k, v) { var x = this[k]; return x instanceof Date ? "D" + x.getTime() : v; }); }; return JSON.stringify({ same: enc(cur) === enc(got), used: used, types: got.rows.map(function (r) { return Object.keys(r).map(function (k) { return payBrTy_(r[k]); }).join(""); }) }); })()'));
  eq(res, { same: true, used: 1, types: ['13114531213', '13214532223'] }, '四 端到端：數字、字串、空白、前導零、布林、日期時間、只有時間、百分比、JSON 字串、尾端空白列——on 讀到的跟現行逐格相同（含型別）');
  // 時間換算釘住「四捨五入到毫秒」：整秒時間（純時間、日期時間）逐秒對；換成無條件捨去／進位會錯（反證）
  {
    const conv = (mm, sers) => JSON.parse(mm.run('JSON.stringify(' + JSON.stringify(sers) + '.map(function (a) { var v = payBrCell_({ effectiveValue: { numberValue: a[0] }, effectiveFormat: { numberFormat: { type: a[1] } } }); return v instanceof Date ? v.getTime() : "X"; }))'));
    const sers = [], want = [];
    for (let s = 0; s < 86400; s += 7) { sers.push([s / 86400, 'TIME']); want.push(tpe(1899, 12, 30) + s * 1000); }   // 純時間（0–1），每 7 秒一個
    const d0 = ser(tpe(2026, 11, 30));
    for (let s = 0; s < 86400; s += 13) { sers.push([d0 + s / 86400, 'DATE_TIME']); want.push(tpe(2026, 11, 30) + s * 1000); }   // 日期＋整秒時間
    for (let s = 0; s < 86400; s += 61) { const ms = tpe(2026, 12, 1) + s * 1000; sers.push([ser(ms), 'DATE_TIME']); want.push(ms); }
    const got = conv(m, sers);
    eq(got.filter((x, i) => x !== want[i]).length, 0, '四 整秒時間 ' + sers.length + ' 個（純時間、日期時間兩種序號算法）：換回的毫秒全部剛好');
    [['floor', 'Math.floor'], ['ceil', 'Math.ceil'], ['trunc', 'Math.trunc']].forEach(([nm, fn]) => {
      const mut = NEW_SRC.replace('Math.round((n - 25569) * 86400000)', fn + '((n - 25569) * 86400000)');
      if (mut === NEW_SRC) { eq('沒換到', '換到', '四 反證 ' + nm + '：程式文字對不上'); return; }
      const bad = conv(mkWorld(mut, {}), sers).filter((x, i) => x !== want[i]).length;
      ok(bad > sers.length * 0.05, '四 反證：四捨五入換成 ' + nm + ' 會錯 ' + bad + '/' + sers.length + ' 個（測試抓得到）');
    });
  }
  // 時長（[h]:mm，API 報成 TIME）、認不得的格式種類、1980 年以前的日期：照現行讀法（不支援）
  const more = [
    ['時長未滿一天（[h]:mm 8:30＝TIME 0.354…）→ 1899-12-30 08:30（同 getValues）', [{ values: [nv(8.5 / 24, 'TIME')] }], [[{ D: tpe(1899, 12, 30, 8, 30, 0) }]]],
    ['純時間 0（00:00）→ 1899-12-30 00:00', [{ values: [nv(0, 'TIME')] }], [[{ D: tpe(1899, 12, 30) }]]],
    ['時長超過一天（[h]:mm 36:00＝TIME 1.5）→ 不支援 old', [{ values: [nv(1.5, 'TIME')] }], 'UNS:old'],
    ['負的時間（TIME −0.5）→ 不支援 old', [{ values: [nv(-0.5, 'TIME')] }], 'UNS:old'],
    ['格式種類 DURATION（API 目前沒有、將來若出現）→ 不支援 fmt', [{ values: [nv(1.5, 'DURATION')] }], 'UNS:fmt'],
    ['格式種類認不得（FOO）→ 不支援 fmt', [{ values: [sv('h'), nv(3, 'FOO')] }], 'UNS:fmt'],
    ['格式種類 NUMBER_FORMAT_TYPE_UNSPECIFIED → 數字', [{ values: [nv(3, 'NUMBER_FORMAT_TYPE_UNSPECIFIED')] }], [[3]]],
    ['1975-06-01（台北夏令時間那年）DATE → 不支援 old', [{ values: [nv(ser(tpe(1975, 6, 1)), 'DATE')] }], 'UNS:old'],
    ['1979-07-15 DATE_TIME（1979 也有夏令時間）→ 不支援 old', [{ values: [nv(ser(tpe(1979, 7, 15, 12)), 'DATE_TIME')] }], 'UNS:old'],
    ['1979-12-31 23:59:59 → 不支援 old', [{ values: [nv(ser(tpe(1979, 12, 31, 23, 59, 59)), 'DATE_TIME')] }], 'UNS:old'],
    ['1980-01-01 00:00 → 日期（界線含）', [{ values: [nv(29221, 'DATE')] }], [[{ D: tpe(1980, 1, 1) }]]],
    ['1900-01-01（序號 2）DATE → 不支援 old', [{ values: [nv(2, 'DATE')] }], 'UNS:old'],
    ['同一張有一格 1975 日期 → 整張不支援', [{ values: [sv('h'), nv(ser(tpe(2026, 11, 30)), 'DATE')] }, { values: [sv('x'), nv(ser(tpe(1975, 1, 1)), 'DATE')] }], 'UNS:old'],
    ['1975 年的序號但格式是數字 → 照樣是數字（只看日期類格式）', [{ values: [nv(27395, 'NUMBER')] }], [[27395]]],
  ];
  more.forEach(([nm, rd, want]) => eq(g({ startRow: 0, startColumn: 0, rowData: rd }), want, '四 ' + nm));
  // 端到端：一張有 1975 年日期的分頁 → on 照現行讀法讀那張（uns.old、fb.uns），讀到的跟現行相同；別張照用新讀法
  {
    const w2 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'on' }, (x) => fakeApi(x));
    const osh = w2.self.insertSheet('oldtest');
    osh.values.push(['id', 'born']);
    osh.values.push(['E1', new w2.sb.Date(tpe(1975, 6, 1, 0, 0, 0))]);
    const okSh = w2.self.insertSheet('newtest');
    okSh.values.push(['id', 'when']);
    okSh.values.push(['E1', new w2.sb.Date(tpe(2026, 11, 3, 9, 0, 5))]);
    const r2 = JSON.parse(w2.run('(function(){ var ss = getSS(); var a = ss.getSheetByName("oldtest"), b = ss.getSheetByName("newtest"); var ca = readSheetAsObjects(a), cb = readSheetAsObjects(b); PAY_BR_ = payBrNew_(2, "t", "SSLGF"); payBrPrefetch_(PAY_BR_, [["SELF", "' + osh.getSheetId() + '", "oldtest"], ["SELF", "' + okSh.getSheetId() + '", "newtest"]]); var ga = payBrGot_(a, "p|oldtest"), gb = payBrGot_(b, "p|newtest"); var st = PAY_BR_.st; PAY_BR_ = null; ' +
      'var enc = function (o) { return JSON.stringify(o, function (k, v) { var x = this[k]; return x instanceof Date ? "D" + x.getTime() : v; }); }; return JSON.stringify({ sameA: enc(ca) === enc(ga), sameB: enc(cb) === enc(gb), used: st.used, uns: st.uns, fb: st.fb }); })()'));
    eq(r2, { sameA: true, sameB: true, used: 1, uns: { old: 1 }, fb: { uns: 1 } }, '四 端到端：有 1975 年日期那張照現行讀法（uns.old、fb.uns）、讀到的相同；另一張照用新讀法');
  }
}

/* ── 五、新讀法失敗：自動照現行讀法、結果相同、記失敗次數 ── */
[[{ noTok: true }, 'tok', '沒權杖'], [{ throwAll: true }, 'ex', 'fetchAll 丟例外'], [{ code: 429 }, 'quota', '配額 429'], [{ code: 403 }, 'perm', 'Sheets API 沒啟用／沒權限 403'],
 [{ code: 500 }, 'http', '伺服器 500'], [{ code: 400 }, 'bad_req', '400（清單裡的分頁不存在）'], [{ badJson: true }, 'json', '回應不是 JSON']].forEach(([opt, key, nm]) => {
  ['compare', 'on'].forEach((mode) => {
    const m = mkWorld(NEW_SRC, { PAY_BATCH_READ: mode }, (w) => fakeApi(w, opt));
    const W = run(m);
    eq(diffIdx(W, A, (x) => x.text + x.snap), [], '五 ' + mode + ' ' + nm + '：回應與格子跟基準相同');
    const S = stat(m);
    ok((S.fail || {})[key] >= 1 && !(S.tot.diff) && !(S.tot.used), '五 ' + mode + ' ' + nm + '：記失敗 ' + key + '＝' + (S.fail || {})[key] + '、沒有用新讀法、沒有誤報差異');
  });
});
{
  const m = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'on' }, (w) => fakeApi(w, { tz: 'Asia/Tokyo' }));
  const W = run(m);
  eq(diffIdx(W, A, (x) => x.text + x.snap), [], '五 試算表時區不是台北：回應與格子相同');
  const S = stat(m);
  ok(S.uns.tz >= 1 && !S.tot.used && S.fb.uns >= 1, '五 時區不是台北：整份不支援（uns.tz）、照現行讀法（fb.uns）');
  const m2 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'on' }, (w) => { w.sb.UrlFetchApp = { fetch: w.sb.UrlFetchApp.fetch }; delete w.sb.ScriptApp; });
  eq(diffIdx(run(m2), A, (x) => x.text + x.snap), [], '五 沒有 ScriptApp、也沒有 fetchAll：回應與格子相同');
  // 400 → 那份從清單拿掉（下次重新學），不會每次都失敗
  let n400 = 0;
  const m3 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'on' }, (w) => fakeApi(w, { code: (id) => (id === 'PEER_HQ' && n400++ < 1 ? 400 : 0) }));
  const W3 = run(m3);
  eq(diffIdx(W3, A, (x) => x.text + x.snap), [], '五 某份 400 一次：回應與格子相同');
  ok(stat(m3).fail.bad_req === 1 && stat(m3).tot.used >= 30, '五 某份 400：只失敗一次，清單拿掉那份後重新學、之後照常用新讀法');
  // 統計鎖拿不到（B1／B2）：鎖只試極短時間、不多等；暫存放指令碼快取固定 4 格（不佔指令碼屬性）、每格 ≤2000 字；滿了丟掉並計數；拿到鎖時併回主紀錄（PAY_BATCH_READ_STAT 一個屬性）
  {
    const waits = [];
    let lockOk = false;
    const lk = () => ({ tryLock: (ms) => { waits.push(ms); return lockOk; }, releaseLock: () => {} });
    const m4 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'on' }, (w) => { fakeApi(w, { code: 403 }); w.sb.LockService = Object.assign({}, w.sb.LockService, { getUserLock: lk }); });   // 只換統計用的使用者鎖（薪資寫鎖照常）
    const DAY1 = STEPS.filter(([l]) => l[0] !== '@'), AT = STEPS.findIndex(([l]) => l[0] === '@');   // 同一天跑（快取暫存 6 小時內）
    const W4 = [];
    for (let k = 0; k < 3; k++) { m4.setNow('2026-11-29T10:00:00'); W4.push.apply(W4, run(m4, DAY1)); }   // 3 輪 × 16 步，全部 403、鎖全拿不到
    const brKeys = () => Object.keys(m4.props).filter((k) => /^PAY_BATCH_READ_/.test(k)).sort();
    const pendKeys = () => Object.keys(m4.cache).filter((k) => /^PAY_BR_PEND\|/.test(k)).sort();
    const nReq = W4.filter((x) => TM.indexOf(x.action) >= 0 && x.label !== '錯的金鑰').length;
    const rep4 = JSON.parse(m4.run('JSON.stringify(payBrReport_())'));
    eq(brKeys(), [], '五 B1 鎖 3 輪都拿不到（' + nReq + ' 次請求）：指令碼屬性一個都沒多（不碰拿著鎖那個請求正在改的屬性）');
    eq(pendKeys(), ['PAY_BR_PEND|0', 'PAY_BR_PEND|1', 'PAY_BR_PEND|2', 'PAY_BR_PEND|3', 'PAY_BR_PEND|drop'], '五 B1 只用快取固定 4 格暫存＋1 個丟棄計數，不會一直長新鍵');
    ok(pendKeys().slice(0, 4).every((k) => String(m4.cache[k].v).length <= 2000), '五 B1 每格 ≤2000 字');
    eq([rep4.lost_keys, rep4.requests + rep4.lost_dropped, rep4.lost_dropped > 0, (rep4.fail.perm || 0) >= 1], [4, nReq, true, true], '五 B1 摘要：暫存 4 格的次數照算、丟掉的 ' + rep4.lost_dropped + ' 次有計數（暫存＋丟掉＝全部 ' + nReq + ' 次請求）');
    ok(waits.length >= nReq && waits.every((ms) => typeof ms === 'number' && ms <= 50), '五 B2 每次只試鎖 ' + Array.from(new Set(waits)).join('/') + ' 毫秒（≤50，不讓請求結尾多等；舊版 3000）');
    eq(diffIdx(W4.slice(0, AT), A.slice(0, AT), (x) => x.text + x.snap), [], '五 B1 鎖拿不到、暫存滿了：回應與格子照樣跟基準相同');
    // 鎖又拿得到：快取暫存格與丟棄計數併回主紀錄、快取清掉，總次數不變（多了這一次）
    lockOk = true;
    m4.setNow('2026-11-29T10:00:00');
    run(m4, STEPS.slice(0, 1));
    const rep4b = JSON.parse(m4.run('JSON.stringify(payBrReport_())'));
    eq([brKeys(), pendKeys(), rep4b.lost_keys, rep4b.requests, rep4b.lost_dropped], [['PAY_BATCH_READ_STAT'], [], 0, rep4.requests + 1, rep4.lost_dropped], '五 B1 鎖拿到時：4 格與丟棄計數併進主紀錄（唯一一個屬性）並清掉快取、請求數＝之前＋1、丟棄計數保留');
    m4.run('payBatchReadReset()');
    eq([brKeys(), pendKeys()], [[], []], '五 payBatchReadReset 連快取暫存格、丟棄計數一起清');
    // 有差異的請求被丟：丟棄計數記「其中幾張不同」，判定照樣 has_diff
    const m6 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'compare' }, (w) => {
      fakeApi(w, { tweak: (id, t, rd) => { if (id === 'SELF' && /master/.test(t) && rd[2]) rd[2].values[1] = { effectiveValue: { numberValue: 777 } }; } });
      w.sb.LockService = Object.assign({}, w.sb.LockService, { getUserLock: () => ({ tryLock: () => false, releaseLock: () => {} }) });
      const c = w.sb.CacheService.getScriptCache();
      [0, 1, 2, 3].forEach((i) => c.put('PAY_BR_PEND|' + i, i === 3 ? '{"tot":{"req_cmp":1,"cmp":1}}' : '{"tot":{"req_cmp":1}}', 21600));
    });
    run(m6, STEPS.slice(0, 2));
    const rep6 = JSON.parse(m6.run('JSON.stringify(payBrReport_())'));
    eq([rep6.lost_dropped, rep6.lost_dropped_diff >= 1, rep6.verdict, Object.keys(m6.props).filter((k) => /^PAY_BATCH_READ_/.test(k))], [2, true, 'has_diff', []], '五 B1 暫存滿時有差異的請求被丟：丟棄計數記到不同張數、判定 has_diff（不會漏報）、屬性沒多');
    // 單格太長（差異明細很多、很長）：先砍明細並計數，次數照留
    const m7 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'compare' }, (w) => { w.sb.LockService = Object.assign({}, w.sb.LockService, { getUserLock: () => ({ tryLock: () => false, releaseLock: () => {} }) }); });
    m7.run('(function(){ var br = payBrNew_(1, "payroll_calc", "SSLGF"); br.st.cmp = 20; br.st.diff = 20; br.st.cells = 20; for (var i = 0; i < 20; i++) br.st.det.push({ k: "p." + new Array(120).join("y") + i, r: i, c: 1 }); payBrSaveStat_(br); })()');
    const rep7 = JSON.parse(m7.run('JSON.stringify(payBrReport_())'));
    const slotLens = [0, 1, 2, 3].map((i) => String((m7.cache['PAY_BR_PEND|' + i] || {}).v || '').length);
    ok(Math.max.apply(null, slotLens) > 1000 && slotLens.every((n) => n <= 2000) && rep7.diff_sheets === 20 && rep7.diff_detail_cut >= 1 && rep7.lost_keys === 1, '五 B1 差異明細很長：那格仍 ≤2000（' + Math.max.apply(null, slotLens) + ' 字）、砍掉的明細 ' + rep7.diff_detail_cut + ' 筆有計數、不同張數 20 照算');
    // 已知限制：快取暫存 6 小時內沒有任何一次拿到鎖的請求來併 → 那幾次漏算（不計數）。只會發生在「鎖拿不到」之後整整 6 小時沒人用這四支動作。
    m7.setNow('2026-11-29T16:30:00');
    eq(JSON.parse(m7.run('JSON.stringify(payBrReport_())')).lost_keys, 0, '五 B1 已知限制：快取暫存超過 6 小時沒併就不見（文件化；鎖拿不到本來就少見）');
  }
  // 舊版（2026-12-06）留下的暫存屬性 PAY_BATCH_READ_LOST_0..3／_DROP：摘要照算、本版不再寫也不自己刪、重設時清掉
  {
    const OLD = { PAY_BATCH_READ_LOST_0: '{"tot":{"req_cmp":1,"cmp":2,"same":2}}', PAY_BATCH_READ_LOST_2: '{"tot":{"req_cmp":1,"cmp":1,"diff":1,"cells":1}}', PAY_BATCH_READ_LOST_DROP: '{"n":3,"diff":0}' };
    const m8 = mkWorld(NEW_SRC, Object.assign({ PAY_BATCH_READ: 'compare', PAY_TIMING: 'x' }, OLD), (w) => fakeApi(w));
    const r0 = JSON.parse(m8.run('JSON.stringify(payBrReport_())'));
    eq([r0.lost_keys, r0.legacy_keys, r0.requests, r0.lost_dropped, r0.diff_sheets, r0.verdict], [2, 3, 2, 3, 1, 'has_diff'], '五 舊版暫存屬性還在：摘要照算（2 格、丟棄 3 次、1 張不同）');
    run(m8, STEPS.slice(0, 2));
    eq(Object.keys(m8.props).filter((k) => /^PAY_BATCH_READ_/.test(k)).sort(), ['PAY_BATCH_READ_LOST_0', 'PAY_BATCH_READ_LOST_2', 'PAY_BATCH_READ_LOST_DROP', 'PAY_BATCH_READ_STAT'], '五 舊版暫存屬性：請求結束不再寫新的、也不自己動舊的（只多主紀錄一個）');
    m8.run('payBatchReadReset()');
    eq(Object.keys(m8.props).sort(), ['PAY_BATCH_READ', 'PAY_TIMING'], '五 payBatchReadReset：主紀錄＋舊版 PAY_BATCH_READ_LOST_* 一起清；開關與其他屬性不動');
  }
  // 單值上限：主紀錄超過 PAY_BR_STAT_MAX_（8500 位元組，UTF-8 算）→ 先丟最舊的差異明細、再丟最舊的日子，都計數
  {
    const m9 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'compare' });
    const big = { v: 1, from: '2026-10-01T00:00:00+08:00', last: '', tot: { req_cmp: 500, cmp: 900, same: 899, diff: 1, cells: 1 }, day: {}, diffs: [] };
    for (let d = 0; d < 40; d++) big.day['2026-' + (d < 30 ? '10-' + ('0' + (d + 1)).slice(-2) : '11-' + ('0' + (d - 29)).slice(-2))] = [12345, 23456, 34567, 45678, 56789, 67890, 78901, 89012];
    for (let i = 0; i < 20; i++) big.diffs.push({ at: '2026-11-0' + (i % 9 + 1), a: 'calc', m: 1, k: 'p.中文分頁代號' + '很長'.repeat(50) + i, rc: 1, rb: 1, d: 1, r: i, c: 1, tc: 1, tb: 3 });
    m9.props.PAY_BATCH_READ_STAT = JSON.stringify(big);
    const len0 = Buffer.byteLength(m9.props.PAY_BATCH_READ_STAT);
    m9.run('(function(){ var br = payBrNew_(1, "payroll_calc", "SSLGF"); br.st.cmp = 1; br.st.same = 1; payBrSaveStat_(br); })()');
    const S9 = JSON.parse(m9.props.PAY_BATCH_READ_STAT), len9 = Buffer.byteLength(m9.props.PAY_BATCH_READ_STAT);
    const days9 = Object.keys(S9.day).sort();
    ok(len0 > 8500 && len9 <= 8500, '五 單值上限：原本 ' + len0 + ' 位元組 → 存成 ' + len9 + '（≤8500，UTF-8 算；Apps Script 每值 9 KB）');
    ok(S9.cut >= 1 && S9.tot.req_cmp === 501 && S9.tot.diff === 1 && (S9.diffs.length === 0 || S9.diffs[S9.diffs.length - 1].r === 19), '五 單值上限：丟最舊的差異明細（cut ' + S9.cut + '）、留最新的；總數照加（請求 501、不同 1 張不會因為砍明細不見）');
    ok(!S9.days_cut || (days9[days9.length - 1] === '2026-11-29' && days9[0] > '2026-10-01'), '五 單值上限：日子不夠時丟最舊的、留今天（days_cut ' + (S9.days_cut || 0) + '）');
    const rep9 = JSON.parse(m9.run('JSON.stringify(payBrReport_())'));
    eq([rep9.diff_detail_cut === S9.cut, rep9.days_cut === (S9.days_cut || 0), rep9.stat_bytes === len9, rep9.verdict], [true, true, true, 'has_diff'], '五 單值上限：摘要看得到砍了幾筆、主紀錄多大，判定照樣 has_diff');
    // 明細全砍了還太長 → 丟最舊的日子（留今天），計數 days_cut
    {
      const m9b = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'compare' });
      const bg = { v: 1, from: '2026-10-01T00:00:00+08:00', tot: { req_cmp: 10, cmp: 10, same: 10 }, fb: {}, day: {}, diffs: [{ at: '2026-11-01', k: 'p.x', r: 1, c: 1 }] };
      for (let i = 0; i < 700; i++) bg.fb['c' + ('00' + i).slice(-3)] = 1;
      for (let d = 1; d <= 40; d++) bg.day['2026-' + (d <= 30 ? '10-' + ('0' + d).slice(-2) : '11-' + ('0' + (d - 30)).slice(-2))] = [12345, 23456, 34567, 45678, 56789, 67890, 78901, 89012];
      m9b.props.PAY_BATCH_READ_STAT = JSON.stringify(bg);
      m9b.run('(function(){ var br = payBrNew_(1, "payroll_calc", "SSLGF"); br.st.cmp = 1; br.st.same = 1; payBrSaveStat_(br); })()');
      const Sb = JSON.parse(m9b.props.PAY_BATCH_READ_STAT), db = Object.keys(Sb.day).sort();
      ok(Buffer.byteLength(m9b.props.PAY_BATCH_READ_STAT) <= 8500 && Sb.cut === 1 && Sb.days_cut >= 1 && db[db.length - 1] === '2026-11-29' && db[0] > '2026-10-01' && db.length === 40 - Sb.days_cut && Sb.tot.req_cmp === 11,
        '五 單值上限：明細全砍還太長 → 丟最舊的 ' + Sb.days_cut + ' 天（留到今天 ' + db[db.length - 1] + '）、計數 days_cut，總數照加');
    }
    // 硬塞到只留總數（不該發生的極端：fb 的代碼很多）
    m9.run('(function(){ var br = payBrNew_(1, "payroll_calc", "SSLGF"); for (var i = 0; i < 900; i++) br.st.fb["code" + i] = 1; payBrSaveStat_(br); })()');
    const S10 = JSON.parse(m9.props.PAY_BATCH_READ_STAT);
    ok(Buffer.byteLength(m9.props.PAY_BATCH_READ_STAT) <= 8500 && S10.trunc === 1 && S10.tot.req_cmp === 502, '五 單值上限：極端情況只留總數（trunc 1、請求 502 照算），永遠不超過上限');
  }
  // 使用者鎖拿不到（丟例外）→ 退用指令碼鎖，紀錄照常寫
  const m5 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'compare' }, (w) => { fakeApi(w); w.sb.LockService = Object.assign({}, w.sb.LockService, { getUserLock: () => { throw new Error('匿名請求沒有使用者鎖'); } }); });
  const W5 = run(m5, STEPS.slice(0, 2));
  eq(diffIdx(W5, A.slice(0, 2), (x) => x.text + x.snap), [], '五 使用者鎖丟例外：回應與格子相同');
  ok(stat(m5).tot && stat(m5).tot.req_cmp === 2 && stat(m5).tot.cmp >= 5, '五 使用者鎖丟例外：退用指令碼鎖，紀錄照常（2 次請求、比了 ' + (stat(m5).tot || {}).cmp + ' 張）');
}

/* ── 六、寫過、失效、進寫鎖之後不用預讀那份 ── */
{
  const m = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'on' }, (w) => fakeApi(w));
  run(m, STEPS.slice(0, 2));   // 學清單、寫出草稿
  const q = (code) => JSON.parse(m.run('(function(){ ' + RESET + ' PAY_BR_ = payBrNew_(2, "t", "SSLGF"); PAY_BR_.plan = payBrPlanGet_("SSLGF"); payBrPrefetch_(PAY_BR_, PAY_BR_.plan); var out = (function(){ ' + code + ' })(); var st = PAY_BR_.st; PAY_BR_ = null; return JSON.stringify({ out: out, used: st.used, fb: st.fb }); })()'));
  const realRows = (kind) => 'readSheetAsObjects(paySheet("' + kind + '")).rows.length';
  // a. 失效那一張：照舊讀；別張照用
  const a = q('payInvalidate("run"); var r1 = payRead("run").length; var r2 = payRead("master").length; return [r1 === ' + realRows('run') + ', r2];');
  eq([a.out[0], a.used, a.fb.dead], [true, 1, 1], '六 payInvalidate(run) 之後讀 run：照現行讀法（fb.dead）；master 照用新讀法');
  // b. 寫入之後讀到的是寫入後的內容（預讀那份是寫入前的）
  const b = q('var before = payRead("bonus").length; payAppend("bonus", [{ ym: "2026-10", store: "SSLGF", emp_id: "E1", name: "林測一", item: "測試獎金", amount: 1 }]); var after = payRead("bonus").length; return [before, after];');
  eq([b.out[1] - b.out[0], b.fb.dead || 0], [1, 1], '六 payAppend 寫了 bonus 再讀：讀到寫入後那份（多 1 列），不是預讀的舊值');
  // c. 寫鎖內、寫鎖之後：全部照舊讀
  const c = q('var inLock = null; payWriteLocked_(["run"], function () { inLock = payRead("master").length; }); var after = payRead("config").length; return [inLock, after];');
  eq([c.used, c.fb.lock || 0, c.fb.dead || 0], [0, 1, 1], '六 進寫鎖：鎖內讀 master、鎖後讀 config 都照現行讀法（進鎖那刻起全部作廢）');
  // d. 直接改格子（模擬同一請求別的寫法）後 payInvalidate：讀到新值
  const d = q('paySheet("config").values.push(["daily_hours", 7, "x", ""]); payInvalidate("config"); return payRead("config").some(function (r) { return String(r.value) === "7"; });');
  eq([d.out, d.fb.dead], [true, 1], '六 格子改了＋失效後再讀：拿到新值');
  // e. 同一張第二次讀（失效後）不會再用預讀那份
  const e = q('var x = payRead("store").length; payInvalidate("store"); var y = payRead("store").length; return [x, y];');
  eq([e.used >= 1, e.fb.dead], [true, 1], '六 同一張只用一次：失效後重讀照現行讀法');
  // f. 反證：故意讓 payInvalidate 不作廢 → 寫後讀到舊值（證明 b 這條守得住）
  const mf = mkWorld(NEW_SRC.replace("if (typeof PAY_BR_ !== 'undefined' && PAY_BR_) payBrKill_('p|' + kind); }", '}'), { PAY_BATCH_READ: 'on' }, (w) => fakeApi(w));
  run(mf, STEPS.slice(0, 2));
  const bf = JSON.parse(mf.run('(function(){ ' + RESET + ' PAY_BR_ = payBrNew_(2, "t", "SSLGF"); PAY_BR_.plan = payBrPlanGet_("SSLGF"); payBrPrefetch_(PAY_BR_, PAY_BR_.plan); payAppend("bonus", [{ ym: "2026-10", store: "SSLGF", emp_id: "E1", name: "林測一", item: "測試獎金", amount: 1 }]); var n = payRead("bonus").length; var real = readSheetAsObjects(paySheet("bonus")).rows.length; PAY_BR_ = null; return JSON.stringify([n, real]); })()'));
  ok(bf[0] !== bf[1], '六 反證：拿掉作廢那行，寫後讀會拿到預讀的舊值（' + bf[0] + ' vs 實際 ' + bf[1] + '）——所以那行是必要的');
}

/* ── 七、比對紀錄：造差異、不含值；payroll_status 附摘要 ── */
const LEAK = NAMES.concat(['PEER_HQ', 'SELF|', 'TOK-FAKE', '值班主管', '測試', '會計', '"E1"', '"H1"', '33000', '777', 'payroll_master']);
const leakOf = (o) => { const s = JSON.stringify(o); return LEAK.filter((x) => s.indexOf(x) >= 0); };
{
  let hit = 0;
  const m = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'compare' }, (w) => {
    fakeApi(w, { tweak: (id, t, rd) => { if (id === 'SELF' && /master/.test(t) && rd[2]) { rd[2].values[1] = { effectiveValue: { numberValue: 777 } }; hit++; } } });
  });
  const W = run(m, STEPS.slice(0, 2));
  const S = stat(m);
  ok(hit >= 1, '七 假 API 真的改到 master 第 3 列第 2 欄');
  eq(S.diffs && S.diffs.map((x) => [x.k, x.rc, x.rb, x.d, x.r, x.c, x.tc, x.tb, x.a, x.m]), [['p.master', 4, 4, 1, 3, 2, 1, 3, 'calc', 1]], '七 抓到 p.master 第 3 列第 2 欄：現行字串（1）、新讀法數字（3），哪支動作、哪種模式');
  eq([S.tot.diff, S.tot.cells, S.ty], [1, 1, { t1_3: 1 }], '七 統計 1 張不同、1 格、型別配對 t1_3');
  eq(diffIdx(W, A.slice(0, 2), (x) => x.text + x.snap), [], '七 有差異時回應與格子照樣跟基準相同（compare 計算用現行讀法）');
  eq(leakOf(m.props.PAY_BATCH_READ_STAT), [], '七 比對紀錄不含那格的值、姓名、試算表 ID、權杖、金額、分頁原名');
  // 別店打卡表多一列（例：中間有人打卡）
  const m2 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'compare' }, (w) => {
    fakeApi(w, { tweak: (id, t, rd) => { if (id === 'PEER_HQ' && t === 'approved') rd.push({ values: [{ effectiveValue: { stringValue: '2026-11-28' } }] }); } });
  });
  run(m2, STEPS.slice(7, 10));
  const d2 = (stat(m2).diffs || []).filter((x) => x.k === 'c.sslhq.approved')[0];
  eq(d2 && [d2.rb - d2.rc, d2.tc], [1, 6], '七 別店打卡表多一列：記成 c.sslhq.approved、rb−rc＝1、現行那邊是「沒有這列」');
  // on 模式造差異：用的是新讀法（證明 on 真的拿新讀法那份算）→ 回應會不同；所以切 on 前一定要比對期 0 差異
  const m3 = mkWorld(NEW_SRC, { PAY_BATCH_READ: 'on' }, (w) => {
    fakeApi(w, { tweak: (id, t, rd) => { if (id === 'SELF' && /master/.test(t) && rd[1]) rd[1].values[0] = { effectiveValue: { stringValue: 'EX' } }; } });
  });
  const W3 = run(m3, STEPS.slice(0, 2));
  ok(W3[1].text !== A[1].text, '七 反證：on 模式新讀法若轉錯一格，結果就會不同（所以 on 之前要 compare 期 0 差異）');
  // payroll_status 附摘要
  const st1 = JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify({ action: 'payroll_status', admin_key: K, ym: '2026-10', store: 'SSLGF', batch_read: true }) } }).text);
  const br = st1.batch_read;
  ok(st1.ok && br && br.mode === 'compare' && br.compared_sheets >= 5 && br.diff_sheets === 1 && br.diff_cells === 1 && br.verdict === 'has_diff' && br.days.length >= 1 && br.last_diffs.length === 1,
    '七 payroll_status 帶 batch_read:true：回比對次數、不同張數格數、每日明細、最後幾筆差異、判定 has_diff');
  eq(leakOf(br), [], '七 摘要不含值、姓名、試算表 ID、權杖');
  const st0 = m.sb.doPost({ postData: { contents: JSON.stringify({ action: 'payroll_status', admin_key: K, ym: '2026-10', store: 'SSLGF' }) } }).text;
  ok(!/batch_read/.test(st0), '七 payroll_status 沒帶 batch_read：回應不多欄位');
  const stBad = JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify({ action: 'payroll_status', admin_key: 'WRONG', ym: '2026-10', store: 'SSLGF', batch_read: true }) } }).text);
  eq([stBad.ok, 'batch_read' in stBad], [false, false], '七 金鑰錯：不回摘要');
  const rep0 = JSON.parse(mkWorld(NEW_SRC, {}).run('JSON.stringify(payBatchReadReport())'));
  eq([rep0.mode, rep0.verdict, rep0.requests], ['off', 'no_data', 0], '七 沒有紀錄時：mode off、no_data');
  m.run('payBatchReadReset()');
  eq([m.props.PAY_BATCH_READ_STAT, m.props.PAY_BATCH_READ], [undefined, 'compare'], '七 payBatchReadReset 只清紀錄、不動開關');
  const rep2 = JSON.parse(m2.run('JSON.stringify(payBrReport_())'));
  ok(rep2.verdict === 'has_diff' && rep2.diff_sheets >= 1, '七 列數不同也算差異（has_diff），要人看是時間差還是轉錯');
  const rep3 = JSON.parse(m2.run('JSON.stringify(payBrReport_())'));
  eq(rep3, rep2, '七 摘要是唯讀（連查兩次一樣）');
}

/* ── 八、切開關的管理動作 payroll_batch_read_set（2026-12-07：光復指令碼屬性滿 50 個，編輯器加不了 PAY_BATCH_READ） ── */
{
  const m = mkWorld(NEW_SRC, { PAY_TIMING: 'resp', ZZ_OTHER: 'keep' }, (w) => fakeApi(w));
  const call = (b) => JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ action: 'payroll_batch_read_set', admin_key: K }, b)) } }).text);
  const propsNow = () => JSON.stringify(Object.keys(m.props).sort().map((k) => [k, m.props[k]]));
  const p0 = propsNow();
  ok(JSON.parse(m.run('JSON.stringify(typeof PAYROLL_HANDLERS.payroll_batch_read_set === "function")')), '八 PAYROLL_HANDLERS 有 payroll_batch_read_set（doPost 走得到）');
  eq([call({ mode: 'compare', admin_key: 'WRONG' }), call({ mode: 'compare', admin_key: undefined }), propsNow() === p0], [{ ok: false, error: 'unauthorized' }, { ok: false, error: 'unauthorized' }, true], '八 金鑰錯／沒帶金鑰：unauthorized、屬性不動');
  eq([call({ mode: 'compare', scope: ['SSLGF'] }), call({ mode: 'compare', scope: 'SSLGF' }), propsNow() === p0], [{ ok: false, error: 'scope_forbidden', detail: '集團功能，限系統管理者' }, { ok: false, error: 'scope_forbidden', detail: '集團功能，限系統管理者' }, true], '八 帶門市範圍（店長／會計的範圍金鑰）：scope_forbidden、屬性不動');
  const BAD = ['ON', 'Compare', ' compare', 'compare ', 'OFF', 'yes', 'true', '1', '', 'PAY_TIMING', null, 1, true, ['on'], { mode: 'on' }, undefined];
  const badRes = BAD.map((x) => call({ mode: x }).error);
  eq([badRes.every((e) => e === 'bad_mode'), propsNow() === p0], [true, true], '八 mode 不是 off／compare／on 原字（大小寫、空白、其他字、非字串、沒帶）共 ' + BAD.length + ' 種：一律 bad_mode、不寫');
  eq(call({ mode: 'compare' }), { ok: true, mode_before: 'off', mode_after: 'compare' }, '八 設 compare：回 {ok, mode_before:off, mode_after:compare}');
  const diffKeys = (before) => { const a = new Map(JSON.parse(before)), b = new Map(JSON.parse(propsNow())); return Array.from(new Set([...a.keys(), ...b.keys()])).filter((k) => a.get(k) !== b.get(k)).sort(); };
  eq([diffKeys(p0), m.props.PAY_BATCH_READ], [['PAY_BATCH_READ'], 'compare'], '八 只動了 PAY_BATCH_READ 這一個屬性（其他屬性原樣）');
  m.props.PAY_BATCH_READ = 'compare';
  const p1 = propsNow();
  eq([BAD.map((x) => call({ mode: x }).error).every((e) => e === 'bad_mode'), propsNow() === p1], [true, true], '八 已經是 compare 時送錯的值：照樣 bad_mode、不會被改成關');
  eq(call({ mode: 'compare', key: 'PAY_TIMING', name: 'PAY_TIMING', prop: 'PAY_TIMING', value: 'x' }), { ok: true, mode_before: 'compare', mode_after: 'compare' }, '八 夾帶 key／name／prop／value 也只設 PAY_BATCH_READ');
  eq([m.props.PAY_TIMING, m.props.ZZ_OTHER, propsNow() === p1], ['resp', 'keep', true], '八 夾帶欄位沒有作用：PAY_TIMING 與其他屬性不動（不是通用屬性設定器）');
  const st = JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify({ action: 'payroll_status', admin_key: K, ym: '2026-10', store: 'SSLGF', batch_read: true }) } }).text);
  eq(st.batch_read && st.batch_read.mode, 'compare', '八 設完 payroll_status 帶 batch_read 看到 mode compare（verify_br.py status 讀得到）');
  eq(call({ mode: 'on' }), { ok: true, mode_before: 'compare', mode_after: 'on' }, '八 設 on：compare → on');
  eq([call({ mode: 'off' }), 'PAY_BATCH_READ' in m.props, propsNow() === p0], [{ ok: true, mode_before: 'on', mode_after: 'off' }, false, true], '八 設 off：on → off、屬性刪掉，屬性回到原本一模一樣');
  eq(call({ mode: 'off' }), { ok: true, mode_before: 'off', mode_after: 'off' }, '八 已經關再設 off：不出錯');
  m.props.PAY_BATCH_READ = 'ON1';
  eq([call({ mode: 'off' }), 'PAY_BATCH_READ' in m.props], [{ ok: true, mode_before: 'off', mode_after: 'off' }, false], '八 原本是填錯的值（等於關）：設 off 也刪掉');
  // 寫不進去（屬性服務壞了）：回 set_failed，不假裝成功
  const mx = mkWorld(NEW_SRC, {}, (w) => {
    const gp = w.sb.PropertiesService.getScriptProperties;
    w.sb.PropertiesService.getScriptProperties = () => Object.assign({}, gp(), { setProperty: () => { throw new Error('屬性滿了'); } });
  });
  eq(JSON.parse(mx.sb.doPost({ postData: { contents: JSON.stringify({ action: 'payroll_batch_read_set', admin_key: K, mode: 'compare' }) } }).text), { ok: false, error: 'set_failed', mode_before: 'off' }, '八 寫入丟例外：回 set_failed（不假裝成功）');
  const my = mkWorld(NEW_SRC, {}, (w) => {
    const gp = w.sb.PropertiesService.getScriptProperties;
    w.sb.PropertiesService.getScriptProperties = () => Object.assign({}, gp(), { setProperty: () => {} });
  });
  eq(JSON.parse(my.sb.doPost({ postData: { contents: JSON.stringify({ action: 'payroll_batch_read_set', admin_key: K, mode: 'compare' }) } }).text), { ok: false, error: 'not_applied', mode_before: 'off', mode_after: 'off' }, '八 寫了讀回來不對：回 not_applied（以讀回來的實際模式為準）');
  // 屬性數：關 +0；compare（開關＋紀錄）+2；切回 off 剩紀錄 +1；payBatchReadReset 後 +0
  const mc = mkWorld(NEW_SRC, { PAY_TIMING: 'resp' }, (w) => fakeApi(w));
  const n0 = Object.keys(mc.props).length;
  const callc = (b) => JSON.parse(mc.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ action: 'payroll_batch_read_set', admin_key: K }, b)) } }).text);
  run(mc, STEPS.slice(0, 3));
  const nOff = Object.keys(mc.props).length - n0;
  callc({ mode: 'compare' });
  const nSet = Object.keys(mc.props).length - n0;
  run(mc, STEPS.slice(0, 3));
  const nCmp = Object.keys(mc.props).length - n0;
  callc({ mode: 'off' });
  const nBack = Object.keys(mc.props).length - n0;
  run(mc, STEPS.slice(0, 2));
  const nBack2 = Object.keys(mc.props).length - n0;
  mc.run('payBatchReadReset()');
  eq([nOff, nSet, nCmp, nBack, nBack2, Object.keys(mc.props).length - n0], [0, 1, 2, 1, 1, 0], '八 指令碼屬性數：關跑請求 +0、設 compare +1、compare 跑請求 +2（開關＋紀錄）、切回 off +1（紀錄留著、關的請求不再寫）、重設後 +0');
}

/* ── 九、關的時候跟 27810c3（PR 314 合併、光復 @371 服務中那份）逐步等價：連指令碼屬性與快取的每一次讀寫都一樣 ── */
{
  const PREV_REF = process.env.PAY_BR_PREV || '27810c3', PREV_SHA1 = '730e429951f1';
  const PREV_SRC = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', PREV_REF + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (!process.env.PAY_BR_PREV && crypto.createHash('sha1').update(PREV_SRC).digest('hex').slice(0, 12) !== PREV_SHA1) throw new Error('27810c3 基準內容不對');
  eq(stripBR(PREV_SRC) === BASE_SRC, true, '九 27810c3 拿掉一次讀回多張（strip-batch-read）＝37f27c5 逐位元組（helper 對兩版都成立）');
  eq(stripBR(require('./helpers/strip-health-dep')(NEW_SRC)) === stripBR(PREV_SRC), true, '九 本版拿掉一次讀回多張段落＝27810c3 拿掉同一段落，逐位元組相同（段落外一個字都沒改、掛勾 7 處原樣）');
  const blk = (src) => { const a = src.indexOf('/* ═══════════════════ 一次讀回多張（2026-12-06'), b = src.indexOf('/* ═══════════════════ 一次讀回多張 END'); return src.slice(a, b); };
  const fnSrc = (src, name) => { const s = blk(src), a = s.indexOf('function ' + name + '('); const b = s.indexOf('\nfunction ', a + 1); return a < 0 ? null : s.slice(a, b < 0 ? undefined : b); };
  const OFF_PATH = ['payBrMode_', 'payBrBegin_', 'payBrNew_', 'payBrKill_', 'payBrGot_'];
  eq(OFF_PATH.filter((f) => fnSrc(NEW_SRC, f) !== fnSrc(PREV_SRC, f)), [], '九 關的時候會走到的函式（' + OFF_PATH.join('、') + '）跟 27810c3 一字不差');
  const trace = (w) => {
    const gp = w.sb.PropertiesService.getScriptProperties;
    w.sb.PropertiesService.getScriptProperties = () => {
      const p = gp();
      return Object.assign({}, p, {
        getProperty: (k) => { w.LOG.push('prop.get:' + k); return p.getProperty(k); },
        setProperty: (k, v) => { w.LOG.push('prop.set:' + k); return p.setProperty(k, v); },
        deleteProperty: (k) => { w.LOG.push('prop.del:' + k); return p.deleteProperty(k); },
        getProperties: () => { w.LOG.push('prop.all'); return p.getProperties(); },
      });
    };
    const gc = w.sb.CacheService.getScriptCache;
    w.sb.CacheService = { getScriptCache: () => {
      const c = gc();
      return Object.assign({}, c, {
        get: (k) => { w.LOG.push('cache.get:' + k); return c.get(k); },
        getAll: (ks) => { w.LOG.push('cache.getAll:' + ks.join(',')); return c.getAll(ks); },
        remove: (k) => { w.LOG.push('cache.remove:' + k); return c.remove(k); },
        removeAll: (ks) => { w.LOG.push('cache.removeAll:' + ks.join(',')); return c.removeAll(ks); },
      });
    } };
  };
  [[{}, '沒設'], [{ PAY_BATCH_READ: 'off', PAY_TIMING: 'resp' }, 'off＋PAY_TIMING'], [{ PAY_BATCH_READ: 'Yes' }, '填錯值']].forEach(([props, tag]) => {
    const P = runAll(mkWorld(PREV_SRC, props, trace)), N = runAll(mkWorld(NEW_ALL, props, trace));
    const propLog = (x) => JSON.stringify(x.log.filter((l) => /^prop\.|^cache\./.test(l)));
    eq(diffIdx(N, P, (x) => x.text + x.snap), [], '九 關（' + tag + '）：全部 ' + P.length + ' 步回應與格子跟 27810c3 逐字相同');
    eq(diffIdx(N, P, (x) => JSON.stringify(x.log)), [], '九 關（' + tag + '）：找分頁、開試算表、讀格子、指令碼屬性與快取的每一次讀寫，順序與次數都跟 27810c3 相同');
    const touched = Array.from(new Set([].concat(...N.map((x) => x.log.filter((l) => /^prop\.(set|del)|^prop\.get:PAY_BATCH_READ_|^cache\..*PAY_BR_/.test(l))))));
    eq(touched, [], '九 關（' + tag + '）：沒讀也沒寫任何新屬性（PAY_BATCH_READ_*）或暫存快取（PAY_BR_*）');
    ok(N.some((x) => x.log.indexOf('prop.get:PAY_BATCH_READ') >= 0) && propLog(N[0]) === propLog(P[0]), '九 關（' + tag + '）：跟 27810c3 一樣每個被包的請求只多讀開關這一個屬性');
  });
}

console.log('\n' + (fail ? '❌' : '✅') + ' 一次讀回多張：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
