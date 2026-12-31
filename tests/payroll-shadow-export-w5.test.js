/* 薪資影子匯出 w5（2026-12-17；主管 12/17 同意「Q3 選甲」：run 與 item 全欄，落地存放）
 * w5＝w4＋run.ot_info／elec_fp＋item.item_label／memo（人工加的明細列不出名稱與備註）。這包只多匯出欄位、不碰任何計算、寫入、鎖定、權限。守的事：
 *   1. 改版前（merge-base；拿不到就用 329c352＝w4 已進的 main）與這一版的 Payroll.gs 各跑一次同樣的請求：w1～w4 匯出（多個月份、錯誤情境）、不認得的版本（w7；w6 2026-12-28 起認得）、
 *      payroll_get／payroll_calc／payroll_month 的回應，跑完後的分頁、屬性、寫入紀錄，全部逐字相同；計算與鎖定函式本體逐字相同。
 *   2. 誰能呼叫（只有總管理金鑰）對 w5 與 w4 一樣：錯金鑰／沒金鑰／主管金鑰 → unauthorized，帶門市範圍 → scope_forbidden，都不讀分頁。
 *   3. 內容：w5 回應拿掉那四欄、版本改回 w4 後與 w4 回應逐字相同；run 不出 name；人工列（source 不是 auto）不出 item_label／memo；分頁多出的新欄不出。
 *   4. 白名單常數：W5＝W4＋那四欄；PAY_SHEETS 每一欄不是在白名單、就是在「刻意不出」清單（日後多一欄兩邊都沒列＝紅燈）；白名單沒有銀行帳號／身分證／電話／地址類欄名。
 *   5. 唯讀：分頁、屬性、觸發器前後相同；寫入 0 次。
 *   6. item_label／memo 走 item_key 允許清單（source 剛好是 auto 而且 key 在清單內才出）：custom_add／custom_ded／獎金類／cross_store／holiday_double／*_leave／舊 key／未知 key／
 *      大小寫與空白變體的 key／非 auto 來源 一律不出；清單內的 key 照出；程式新增 item_key 而 docs/payroll-shadow-item-keys-w5.md 與常數沒登記 → 紅；拿掉防線或把自填 key 放進清單 → 紅（變異驗證）。
 * 假資料全部虛構。 */
'use strict';
try { require('v8').setFlagsFromString('--no-concurrent-marking'); } catch (e) { /* 設不進去就照原樣跑 */ }
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8');
const GS = require('./helpers/strip-fx1223-pay1')(rd('Payroll.gs')), C = rd('Code.gs'), DF = rd('DutyFeed.gs');   // 2026-12-23 薪資 PAY-1（特休折算備註、x.5 進位）先拿掉再跟基準比：由 tests/fx1223-pay1.test.js 守
const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
let BASE = '';
try { BASE = git(['merge-base', 'HEAD', 'origin/main']).trim(); } catch (e) { BASE = ''; }
if (!BASE || git(['show', BASE + ':apps-script/Payroll.gs']).indexOf('PAY_SHADOW_W5_') >= 0) BASE = '329c3524560c3b347c8779a38d804d4c2e7c6b1b';   // 合併後 merge-base＝自己 → 用 w5 之前的固定版（w4 已進的 main）
const OLD = { P: git(['show', BASE + ':apps-script/Payroll.gs']), C: git(['show', BASE + ':apps-script/Code.gs']), DF: git(['show', BASE + ':apps-script/DutyFeed.gs']) };
let pass = 0, fail = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + String(JSON.stringify(got)).slice(0, 300) + (ok ? '' : ' ← 應為 ' + String(JSON.stringify(want)).slice(0, 300))); };
const ADMIN = 'TEST-ADMIN-KEY-0000';

/* ── 假試算表（同 payroll-shadow-export.test.js：沒列在讀名單的方法一律算寫入） ── */
const SHEET_READS = new Set(['getName', 'getSheetId', 'getDataRange', 'getLastRow', 'getLastColumn', 'getMaxRows', 'getMaxColumns', 'getFrozenRows']);
const RANGE_READS = new Set(['getValues', 'getDisplayValues', 'getNumRows', 'getNumColumns', 'getValue']);
function book(sheets) {
  const w = { sheets, writes: [], reads: 0, props: { SOME_PROP: 'v', KUANGZHI_FROM: '2026-11-01', PNL_KEY: 'SECRET-PROP-KEY', PAY_DIR_LIST: '{"rows":[{"name":"SECRET-DIR"}]}' },
    triggers: [{ fn: 'payAsOfDaily' }], propCalls: [] };
  const width = (name) => sheets[name].reduce((m, r) => Math.max(m, r.length), 0);
  const lastRow = (name) => (width(name) ? sheets[name].length : 0);
  const rangeOf = (name, box) => new Proxy({}, { get: (_, m) => RANGE_READS.has(m)
    ? () => {
      if (m !== 'getValues') return 0;
      const b = box || [1, 1, lastRow(name), width(name)];
      const out = [];
      for (let i = 0; i < b[2]; i++) { const src = sheets[name][b[0] - 1 + i] || []; const row = []; for (let j = 0; j < b[3]; j++) { const v = src[b[1] - 1 + j]; row.push(v === undefined ? '' : v); } out.push(row); }
      return out;
    }
    : (...a) => { w.writes.push(name + '.range.' + String(m)); return rangeOf(name, box); } });
  const sheetOf = (name) => new Proxy({}, { get: (_, m) => {
    if (m === 'getDataRange') return () => rangeOf(name);
    if (m === 'getRange') return (r, c, nr, nc) => rangeOf(name, [r, c, nr === undefined ? 1 : nr, nc === undefined ? 1 : nc]);
    if (m === 'getName') return () => name;
    if (m === 'getSheetId') return () => Object.keys(sheets).indexOf(name);
    if (m === 'getLastRow') return () => lastRow(name);
    if (m === 'getLastColumn') return () => width(name);
    if (SHEET_READS.has(m)) return () => sheets[name].length;
    return (...a) => { w.writes.push(name + '.' + String(m)); return undefined; };
  } });
  w.ss = new Proxy({}, { get: (_, m) => {
    if (m === 'getSheetByName') return (n) => { w.reads++; return Object.prototype.hasOwnProperty.call(sheets, n) ? sheetOf(n) : null; };
    if (m === 'getId') return () => 'FAKE';
    if (m === 'getSpreadsheetTimeZone') return () => 'Asia/Taipei';
    return (...a) => { w.writes.push('ss.' + String(m)); if (m === 'insertSheet') { sheets[a[0]] = [[]]; return sheetOf(a[0]); } };
  } });
  return w;
}
const snapOf = (w) => JSON.stringify({ s: w.sheets, p: w.props, t: w.triggers });
const signed = (b) => (b > 127 ? b - 256 : b);
function world(sheets, src) {
  const S = src || { P: GS, C, DF };
  const w = book(sheets);
  const sb = { console: { log() {}, warn() {}, error() {} }, Logger: { log() {} },
    SpreadsheetApp: { openById: () => w.ss, getActive: () => w.ss, flush() {} },
    Utilities: { formatDate: (d, tz, f) => (f === 'yyyy-MM-dd' ? '2026-11-22' : f === 'yyyy-MM' ? '2026-11' : '2026-11-22T05:20:00+08:00'),
      getUuid: () => '00000000-0000-0000-0000-000000000000', DigestAlgorithm: { SHA_256: 'SHA_256', MD5: 'MD5' }, Charset: { UTF_8: 'UTF_8' },
      computeDigest: (alg, s) => Array.from(crypto.createHash(alg === 'MD5' ? 'md5' : 'sha256').update(String(s), 'utf8').digest()).map(signed),
      base64EncodeWebSafe: (b) => Buffer.from(b.map((x) => x & 255)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'), sleep() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => { w.propCalls.push('get:' + k); return w.props[k] === undefined ? null : w.props[k]; },
      getProperties: () => { w.propCalls.push('getAll'); return Object.assign({}, w.props); },
      setProperty: (k, v) => { w.writes.push('props.set'); w.props[k] = v; }, setProperties: () => { w.writes.push('props.setAll'); },
      deleteProperty: (k) => { w.writes.push('props.delete'); delete w.props[k]; } }) },
    ScriptApp: { getProjectTriggers: () => w.triggers.slice(), newTrigger: () => { w.writes.push('trigger.new'); throw new Error('不准建觸發器'); }, deleteTrigger: () => { w.writes.push('trigger.delete'); } },
    LockService: { getScriptLock: () => { w.writes.push('lock'); return { tryLock: () => true, waitLock() {}, releaseLock() {}, hasLock: () => true }; },
      getDocumentLock: () => { w.writes.push('lock'); return { tryLock: () => true, waitLock() {}, releaseLock() {}, hasLock: () => true }; },
      getUserLock: () => { w.writes.push('lock'); return { tryLock: () => true, waitLock() {}, releaseLock() {}, hasLock: () => true }; } },
    CacheService: { getScriptCache: () => ({ get: () => null, getAll: () => ({}), put: () => { w.writes.push('cache.put'); }, putAll: () => { w.writes.push('cache.put'); }, remove: () => { w.writes.push('cache.remove'); } }) },
    UrlFetchApp: { fetch: () => { throw new Error('不准連外'); }, fetchAll: () => { throw new Error('不准連外'); } },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ s, setMimeType() { return this; } }) },
  };
  vm.createContext(sb);
  vm.runInContext(S.C + '\n' + S.P + '\n' + S.DF, sb);
  vm.runInContext("CONFIG.ADMIN_KEY = '" + ADMIN + "'; CONFIG.SPREADSHEET_ID = 'FAKE';", sb);
  const F = (n) => vm.runInContext(n, sb);
  const post = (body) => { const r = F('doPost')({ postData: { contents: JSON.stringify(body) } }); return JSON.parse(r && r.s !== undefined ? r.s : JSON.stringify(r)); };
  return Object.assign(w, { sb, F, post });
}

const PS = (() => { const sb = {}; vm.createContext(sb); vm.runInContext(C + '\n' + GS + '\nglobalThis.__S = PAY_SHEETS; globalThis.__N = PAY_SHEET_NAME;', sb); return { S: sb.__S, N: sb.__N }; })();
const D = (iso) => new Date(iso);
function tab(kind, rows, extraCols) {
  const cols = PS.S[kind].filter((c) => !(kind === 'master' && c === 'health_dep')).concat(extraCols || []);   // 正式主檔表頭還沒有 health_dep 欄（#318 尚未上線）：跟 da92b22 比的就是沒這欄的樣子
  return [cols].concat(rows.map((r) => cols.map((c) => (r[c] === undefined ? '' : r[c]))));
}
const SECRET_RE = /SECRET|X000000000|BANK-000/;
function baseSheets(mut) {
  const people = [['E1', '測試甲', 'true', 'SSLGF'], ['E2', '測試乙', 'false', 'SSLGF'], ['E3', '測試丙', 'true', 'CF']];
  const s = {};
  s[PS.N.master] = tab('master', people.map(([id, nm, ft, st], i) => ({ emp_id: id, name: nm, is_full_time: ft, wage: ft === 'true' ? 0 : 200, base: ft === 'true' ? 34000 : 0,
    ot_rate: 0, skill_allow: 1000, night_allow: 0, mgr_allow: 1000, editor_allow: 0, attend_cap: 2000, labor_ins: 700, health_ins: 500, group_ins: 0, pension: 0,
    dormitory: 0, hire_date: D('2023-07-02T16:00:00Z'), leave_date: i === 1 ? '2026-11-20' : '', active: true, updated_at: 'SECRET-UPDATED', meal_allow: 2000, store: st,
    gap_rate: 0.1, co_labor: 1500, co_health: 1200, co_pension: 2000, yearend_months: 1, job_allow: i === 0 ? 1500 : '', id_no: 'X000000000', bank_account: 'BANK-000-TEST' })), ['id_no', 'bank_account']);
  s[PS.N.config] = tab('config', [{ key: 'daily_hours', value: 8, note: 'SECRET-NOTE', store: '' }]);
  s[PS.N.holiday] = tab('holiday', ['2026-09', '2026-10', '2026-11', '2026-12'].map((ym, i) => ({ ym, red_days: 8 + i, note: 'SECRET-NOTE', dates: ym + '-10', store: '' })));
  s[PS.N.store] = tab('store', [
    { code: 'SSLGF', name: '測試店一', clock_ss_id: '', dzy_node: 'SECRET-NODE', emp_prefix: 'E', active: true, sort: 1, brand: 'SECRET-BRAND', support_group: 'sxl' },
    { code: 'CF', name: '測試店二', clock_ss_id: 'SECRET-SSID-AAAA', dzy_node: 'SECRET-NODE', emp_prefix: 'C', active: true, sort: 2, brand: 'SECRET-BRAND', support_group: 'sxl' },
    { code: 'HQ', name: '測試店三', clock_ss_id: 'SECRET-SSID-AAAA', dzy_node: 'SECRET-NODE', emp_prefix: 'H', active: true, sort: 3, brand: 'SECRET-BRAND', support_group: 'sxl' },
    { code: 'WS', name: '測試店四', clock_ss_id: ' SECRET-SSID-BBBB', dzy_node: 'SECRET-NODE', emp_prefix: 'W', active: true, sort: 4, brand: 'SECRET-BRAND', support_group: '' }]);
  const run = [];
  ['2026-11', '2026-10', '2026-06', '2025-11', '2025-10'].forEach((ym) => people.forEach(([id, nm, ft, st], i) => run.push({ ym, emp_id: id, name: nm, is_full_time: ft, ratio: 1,
    total_hours: 100 + i, base_hours: 160, surplus_hours: 16, ot_paid_hours: 2, gross: 40000 + i, deduction: 1200, net: 38800 + i, status: ym === '2026-11' ? 'draft' : 'final',
    run_at: '2026-11-21T06:10:00+08:00', support_hours: i, store: ym === '2025-10' && id === 'E1' ? 'MZTGF' : st, support_auto_h: 0, ot_info: '{"ot_h":1.5,"rdo":["2026-11-07"],"xsup":[]}', as_of: '', elec_fp: ym === '2026-11' && id === 'E1' ? 'FAKE-FP-1' : '' })));
  s[PS.N.run] = tab('run', run);
  const item = [];
  ['2026-11', '2026-10', '2026-06'].forEach((ym) => people.forEach(([id, , , st], i) => {
    item.push({ ym, emp_id: id, item_type: 'earning', item_key: 'base_salary', item_label: 'AUTO-LABEL-FAKE', qty: '', rate: '', amount: 30000, source: 'auto', memo: 'NOT-IN-MEMO-LIST', store: st });
    if (i === 1) item.push({ ym, emp_id: id, item_type: 'earning', item_key: 'annual_payout', item_label: 'AUTO-LABEL-FAKE2', qty: 8, rate: 200, amount: ym === '2026-06' ? 0 : 1600, source: 'auto', memo: '', store: st });
    if (i === 1) item.push({ ym, emp_id: id, item_type: 'earning', item_key: 'ot_rest', item_label: 'AUTO-LABEL-FAKE3', qty: 3, rate: '', amount: 800, source: 'auto', memo: 'AUTO-MEMO-FAKE', store: st });
    if (i === 0) {   // 人工加的明細列（會計自由輸入）：名稱與備註一律不出（source 不是 auto）
      item.push({ ym, emp_id: id, item_type: 'earning', item_key: 'bonus_x', item_label: 'SECRET-MANUAL-LABEL', qty: '', rate: '', amount: 500, source: 'manual', memo: 'SECRET-MANUAL-MEMO', store: st });
      item.push({ ym, emp_id: id, item_type: 'deduction', item_key: 'ded_x', item_label: 'SECRET-BLANK-SRC', qty: '', rate: '', amount: 50, source: '', memo: 'SECRET-BLANK-MEMO', store: st });
      item.push({ ym, emp_id: id, item_type: 'deduction', item_key: 'ded_y', item_label: 'SECRET-CASE-SRC', qty: '', rate: '', amount: 60, source: 'Auto', memo: 'SECRET-CASE-MEMO', store: st });
      item.push({ ym, emp_id: id, item_type: 'deduction', item_key: 'ded_z', item_label: 'SECRET-SPACE-SRC', qty: '', rate: '', amount: 70, source: ' auto', memo: 'SECRET-SPACE-MEMO', store: st });
    }
  }));
  s[PS.N.item] = tab('item', item);
  s[PS.N.input] = tab('input', [
    { ym: '2026-11', emp_id: 'E1', hours: 0, sick_h: 8, custom_add_label: 'SECRET-LABEL', custom_add_amt: 300, store: 'SSLGF', hours_manual: '1', updated_at: 'SECRET' },
    { ym: '2024-03', emp_id: 'E3', annual_h: 8, store: 'OLDSTORE' },
  ]);
  s[PS.N.bonus] = tab('bonus', [{ ym: '2026-11', store: 'SSLGF', emp_id: 'E1', bonus_type: 'perf', label: 'SECRET-LABEL', amount: 3000, memo: 'SECRET-MEMO', updated_at: 'x' }]);
  s[PS.N.leave_type] = tab('leave_type', [{ code: 'sick', name: '病假', pay_ratio: 0.5, count_absent: true, cap_days: 30, cap_basis: 'year', active: true, sort: 1, note: 'SECRET-NOTE', store: '' }]);
  s[PS.N.leave_span] = tab('leave_span', []);
  s[PS.N.leave_event] = tab('leave_event', [{ emp_id: 'E1', name: '測試甲', store: 'SSLGF', code: 'marriage', event_date: '2026-10-01', memo: 'SECRET-MEMO', updated_at: 'x' }]);
  s[PS.N.xmap] = tab('xmap', [{ emp_no: 'D001', pay_store: 'SSLGF', acct_store: 'CF', emp_id: 'C9', not_support: '', synced_at: 'SECRET-SYNC', state: 'active', acct_only: '' }]);
  s[PS.N.audit] = tab('audit', [{ ts: 'x', ym: '2026-11', action: 'lock', operator: 'SECRET-OP', reason: 'SECRET-REASON', store: 'SSLGF' }]);
  s[PS.N.cost_snapshot] = tab('cost_snapshot', [{ ym: '2026-11', store: 'SSLGF', detail_json: '{"SECRET":1}' }]);
  s[PS.N.hol_emp] = tab('hol_emp', [{ ym: '2026-11', date: '2026-11-28', store: 'SSLGF', emp_id: 'E1', name: 'SECRET-NAME', note: 'SECRET-NOTE', updated_at: 'SECRET-UPD' }]);
  if (mut) mut(s);
  return s;
}

const ask = (w, ver, extra) => w.post(Object.assign({ action: 'payroll_shadow_export', admin_key: ADMIN, ym: '2026-11', whitelist_version: ver }, extra || {}));
const fnSrc = (src, name) => { const i = src.indexOf('function ' + name + '('); return src.slice(i, src.indexOf('\n}\n', i)); };
/* 給某張分頁加一欄（表頭最後一欄；每列給同一個值）：日後分頁多出新欄的樣子 */
function withCol(sheetName, col, val) {
  return (s) => { const t = s[sheetName]; t[0].push(col); for (let i = 1; i < t.length; i++) t[i].push(val); };
}
/* 拿掉某張分頁的某幾欄（舊表頭：還沒建那一欄） */
function dropCols(sheetName, cols) {
  return (s) => {
    const t = s[sheetName], keep = t[0].map((c, i) => (cols.indexOf(c) < 0 ? i : -1)).filter((i) => i >= 0);
    s[sheetName] = t.map((r) => keep.map((i) => r[i]));
  };
}

console.log('══ 1) 舊版請求與改版前（' + BASE.slice(0, 7) + '）逐位元組相同 ══');
{
  const mk = (ver, ym, extra) => Object.assign({ action: 'payroll_shadow_export', admin_key: ADMIN, ym: ym || '2026-11', whitelist_version: ver }, extra || {});
  const reqs = [
    ['w1 匯出', mk('w1')], ['w2 匯出 2026-11', mk('w2')], ['w2 匯出 2026-10', mk('w2', '2026-10')],
    ['w3 匯出 2026-11', mk('w3')], ['w3 匯出 2026-10', mk('w3', '2026-10')],
    ['w4 匯出 2026-11', mk('w4')], ['w4 匯出 2026-10', mk('w4', '2026-10')], ['w4 匯出 2026-09', mk('w4', '2026-09')],
    ['w4 錯金鑰', mk('w4', '2026-11', { admin_key: 'WRONG' })], ['w4 壞月份', mk('w4', '2026-13')], ['w4 太早月份', mk('w4', '2026-06')],
    ['w3 錯金鑰', mk('w3', '2026-11', { admin_key: 'WRONG' })], ['不認得的版本 w7', mk('w7')], ['沒帶版本', mk('')], ['w5 的大寫 W5（不認）', mk('W5')],
    ['payroll_get', { action: 'payroll_get', admin_key: ADMIN, ym: '2026-11' }],
    ['payroll_calc 試算（dry_run）', { action: 'payroll_calc', admin_key: ADMIN, ym: '2026-11', store: 'SSLGF', dry_run: true }],
    ['payroll_month 2026-10', { action: 'payroll_month', admin_key: ADMIN, ym: '2026-10', store: 'SSLGF' }],
    ['payroll_month 2026-11（草稿月）', { action: 'payroll_month', admin_key: ADMIN, ym: '2026-11', store: 'SSLGF' }],
  ];
  for (const [shape, mut] of [['一般分頁', undefined], ['run 沒有 ot_info／elec_fp 欄、item 沒有 memo 欄（舊表頭）', (s) => { dropCols(PS.N.run, ['ot_info', 'elec_fp'])(s); dropCols(PS.N.item, ['memo'])(s); }]]) {
    for (const [lab, body] of reqs) {
      const a = world(baseSheets(mut), OLD), b = world(baseSheets(mut));
      let ra, rb;
      try { ra = a.post(body); } catch (e) { ra = { threw: String(e && e.message) }; }
      try { rb = b.post(body); } catch (e) { rb = { threw: String(e && e.message) }; }
      chk('  [' + shape + '] ' + lab + '：回應逐字相同', JSON.stringify(rb) === JSON.stringify(ra), true);
      if (!/錯金鑰|壞月份|太早|w7|W5|沒帶版本/.test(lab)) chk('  [' + shape + '] ' + lab + '：是成功的回應（比的是有內容的東西）', [rb && rb.ok, JSON.stringify(rb).length > 200], [true, true]);
      chk('  [' + shape + '] ' + lab + '：跑完後分頁、屬性、觸發器、寫入紀錄逐字相同', [snapOf(b) === snapOf(a), JSON.stringify(b.writes) === JSON.stringify(a.writes)], [true, true]);
    }
  }
  const a = world(baseSheets(), OLD), b = world(baseSheets());
  chk('  w1～w4 白名單常數與改版前相同', ['PAY_SHADOW_W1_', 'PAY_SHADOW_W2_', 'PAY_SHADOW_W3_', 'PAY_SHADOW_W4_', 'PAY_SHADOW_PROPS_', 'PAY_SHADOW_W3_READ_', 'PAY_SHADOW_TABLES_', 'PAY_SHADOW_REQUIRED_', 'PAY_SHADOW_CONFIG_KEYS_']
    .map((n) => b.F('JSON.stringify(' + n + ')') === a.F('JSON.stringify(' + n + ')')), ['PAY_SHADOW_W1_', 'PAY_SHADOW_W2_', 'PAY_SHADOW_W3_', 'PAY_SHADOW_W4_', 'PAY_SHADOW_PROPS_', 'PAY_SHADOW_W3_READ_', 'PAY_SHADOW_TABLES_', 'PAY_SHADOW_REQUIRED_', 'PAY_SHADOW_CONFIG_KEYS_'].map(() => true));
  /* 計算、寫入、鎖定、權限的函式本體逐字相同（只動匯出那一小段） */
  const same = ['payCalcOne', 'handlePayrollCalc', 'handlePayrollFinalize', 'handlePayrollMonth', 'handlePayrollGet', 'payHealthDed_', 'handlePayrollItemUpsert', 'handlePayrollInputSet', 'payRunFp_',
    'payReplaceMany_', 'payWriteLocked_', 'payBuildRunResults', 'payItemRow', 'checkAdmin', 'payScopeWrap_', 'payShadowPick_', 'payShadowReadBounded_', 'payShadowVal_', 'handlePayrollShadowExport'];
  const odd = [], GS_CC = require('./helpers/strip-custom-carry')(GS);   // 自訂加扣每月沿用（2026-12-28）動了計算、存檔、開頁、鎖定四支：先拿掉那個功能再比（本功能由 custom-carry.test.js 守）
  for (const n of same) {
    let x, y;
    try { x = b.F('String(' + n + ')'); y = a.F('String(' + n + ')'); } catch (e) { odd.push(n + '(不存在:' + String(e && e.message).slice(0, 30) + ')'); continue; }
    if (x !== y && fnSrc(GS_CC, n) + '\n}' !== y && n !== 'handlePayrollShadowExport') odd.push(n);
  }
  chk('  計算、寫入、鎖定、權限、讀取共用函式本體與改版前逐字相同（handlePayrollShadowExport 例外，下一行單獨驗）', odd, []);
  const hs = fnSrc(GS_CC, 'handlePayrollShadowExport').split('\n'), ho = fnSrc(OLD.P, 'handlePayrollShadowExport').split('\n');
  chk('  handlePayrollShadowExport 本體只多一行 w5 分流，其餘一個字沒動', [hs.filter((l) => ho.indexOf(l) < 0).map((l) => l.trim().slice(0, 50)), ho.filter((l) => hs.indexOf(l) < 0)],
    [["if (ver === 'w5') return payShadowExportW3_(ym, curYm, 'w5');   // w5＝".slice(0, 50)], []]);
  const nowLines = new Set(require('./helpers/strip-attach-owner')(GS).split('\n'));   // 只算一次：放在下面的 filter 裡會對舊版上萬行每行重做 strip＋split（約 5 分鐘）
  chk('  Payroll.gs 與改版前相比，被刪掉／改掉的行只有 3 行（白名單登記、w3／w4 共用匯出的版本挑選與回應版本），逐一列',
    OLD.P.split('\n').filter((l) => !nowLines.has(l)).map((l) => l.trim().slice(0, 70)),
    ['const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_, w3: PAY_SHADOW_W3_, w4: PAY_SHADOW_W4_ };'.slice(0, 70),
     "const wl = ver === 'w4' ? PAY_SHADOW_W4_ : PAY_SHADOW_W3_;", "return { ok: true, format: PAY_SHADOW_FORMAT_, whitelist_version: ver === 'w4' ? 'w4' : 'w3', ym: ym,".slice(0, 70)]);
  chk('  helpers/strip-shadow-w5 把本版拿回改版前逐位元組相同（別支舊基準比對測試靠它）；改版前本來就沒有 w5＝原樣', [require('./helpers/strip-shadow-w5')(GS) === OLD.P, require('./helpers/strip-shadow-w5')(OLD.P) === OLD.P], [true, true]);
  chk('  Code.gs、DutyFeed.gs 與改版前逐字相同', [require('./helpers/strip-fx1223-clk1')(require('./helpers/strip-hol-free')(require('./helpers/strip-extra-points')(C))) === OLD.C, require('./helpers/strip-hol-free')(DF) === OLD.DF], [true, true]);   // 2026-12-23 CLK-1（B1、F4）動了 Code.gs：先換回舊寫法再比
}

console.log('══ 2) 誰能呼叫（w5 與 w4 一樣）══');
{
  const cls = (r) => (r && r.ok ? 'ok' : String(r && r.error));
  for (const ver of ['w4', 'w5']) {
    for (const [lab, b, want] of [['總管理金鑰', {}, 'ok'], ['錯金鑰', { admin_key: 'WRONG' }, 'unauthorized'], ['沒有金鑰', { admin_key: undefined }, 'unauthorized'],
      ['主管金鑰', { admin_key: undefined, mgr_key: 'MGR' }, 'unauthorized'], ['總管理金鑰＋門市範圍', { scope: ['SSLGF'] }, 'scope_forbidden'],
      ['錯金鑰＋壞月份', { admin_key: 'WRONG', ym: 'x' }, 'unauthorized'], ['壞月份', { ym: '2026-12' }, 'bad_ym'], ['太早月份', { ym: '2026-06' }, 'bad_ym']]) {
      const w = world(baseSheets());
      const before = snapOf(w);
      const r = ask(w, ver, b);
      chk('  ' + ver + ' ' + lab + ' → ' + want, cls(r), want);
      if (want !== 'ok') chk('    拒絕：沒有 tables、沒讀分頁、沒讀屬性、沒寫入、資料不變', ['tables' in r, w.reads, w.propCalls, w.writes, snapOf(w) === before], [false, 0, [], [], true]);
    }
  }
  const w = world(baseSheets());
  chk('  w5 錯金鑰回應逐字＝{ok:false,error:unauthorized}', ask(w, 'w5', { admin_key: 'WRONG' }), { ok: false, error: 'unauthorized' });
  chk('  w5 主管金鑰回應逐字＝{ok:false,error:unauthorized}', ask(w, 'w5', { admin_key: undefined, mgr_key: 'MGR' }), { ok: false, error: 'unauthorized' });
  const hs = fnSrc(GS, 'handlePayrollShadowExport').split('\n');
  chk('  checkAdmin 的呼叫在版本檢查之前（第一行）', hs[1].trim(), "if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };");
  chk('  PAY_SCOPE_ADMIN_ONLY 清單與改版前相同（匯出動作仍在總管理限定）', [world(baseSheets()).F('JSON.stringify(PAY_SCOPE_ADMIN_ONLY)') === world(baseSheets(), OLD).F('JSON.stringify(PAY_SCOPE_ADMIN_ONLY)'),
    world(baseSheets()).F('PAY_SCOPE_ADMIN_ONLY.indexOf("payroll_shadow_export") >= 0')], [true, true]);
}

console.log('══ 3) 內容：w5＝w4＋run.ot_info／elec_fp＋item.item_label／memo（人工列不出） ══');
{
  const WL4 = JSON.parse(world(baseSheets()).F('JSON.stringify(PAY_SHADOW_W4_)')), WL5 = JSON.parse(world(baseSheets()).F('JSON.stringify(PAY_SHADOW_W5_)'));
  const diffKeys = Object.keys(WL5).filter((t) => JSON.stringify(WL5[t]) !== JSON.stringify(WL4[t]));
  chk('  白名單：W5 與 W4 只有 run、item 不同、分頁順序相同', [diffKeys, Object.keys(WL5)], [['run', 'item'], Object.keys(WL4)]);
  chk('  W5.run＝W4.run＋ot_info、elec_fp（最後）', JSON.stringify(WL5.run), JSON.stringify(WL4.run.concat(['ot_info', 'elec_fp'])));
  chk('  W5.item＝W4.item＋item_label、memo（最後）', JSON.stringify(WL5.item), JSON.stringify(WL4.item.concat(['item_label', 'memo'])));
  chk('  W5 的 run 沒有 name（姓名不重複落地；要對人用主檔 master.name 以工號對）', WL5.run.indexOf('name'), -1);

  const R4 = ask(world(baseSheets()), 'w4'), R5 = ask(world(baseSheets()), 'w5');
  chk('  w5 成功、版本 w5、格式不變', [R5.ok, R5.whitelist_version, R5.format], [true, 'w5', 'payshadow-v1']);
  chk('  w5 回應的頂層鍵、counts、flags 與 w4 相同形狀', [Object.keys(R5), JSON.stringify(R5.counts) === JSON.stringify(R4.counts), JSON.stringify(Object.keys(R5.flags)) === JSON.stringify(Object.keys(R4.flags))], [Object.keys(R4), true, true]);
  const strip = JSON.parse(JSON.stringify(R5));
  strip.tables.run.forEach((r) => { delete r.ot_info; delete r.elec_fp; });
  strip.tables.item.forEach((r) => { delete r.item_label; delete r.memo; });
  strip.whitelist_version = 'w4';
  chk('  w5 拿掉那四欄、版本改回 w4 後，與 w4 回應逐字相同（其餘欄位、順序、counts、flags、其他表全同）', JSON.stringify(strip) === JSON.stringify(R4), true);
  const runs = R5.tables.run;
  chk('  run：每列 ot_info 照抄（字串，不解析不改寫）', runs.map((r) => r.ot_info), runs.map(() => '{"ot_h":1.5,"rdo":["2026-11-07"],"xsup":[]}'));
  chk('  run：elec_fp 照抄（有名單的那位＝FAKE-FP-1，其餘空字串）', runs.map((r) => r.elec_fp), ['FAKE-FP-1', '', '']);
  chk('  run：沒有 name 鍵', runs.map((r) => 'name' in r), [false, false, false]);
  const items = R5.tables.item;
  const auto = items.filter((r) => r.source === 'auto'), other = items.filter((r) => r.source !== 'auto');
  chk('  item：source＝auto 而且 key 在 label 清單的列有 item_label（照抄）；memo 只有 ot_rest 有（key 在 memo 清單）', [auto.length > 0, auto.every((r) => 'item_label' in r), auto.map((r) => r.item_label).sort().filter((v, i, a) => a.indexOf(v) === i),
    auto.filter((r) => 'memo' in r).map((r) => r.item_key).filter((v, i, a) => a.indexOf(v) === i), auto.filter((r) => 'memo' in r).every((r) => r.memo === 'AUTO-MEMO-FAKE')],
    [true, true, ['AUTO-LABEL-FAKE', 'AUTO-LABEL-FAKE2', 'AUTO-LABEL-FAKE3'], ['ot_rest'], true]);
  chk('  item：人工列（manual）、source 空白、"Auto"、" auto" 一律不出 item_label、memo（只認逐字 auto）', [other.length, other.every((r) => !('item_label' in r) && !('memo' in r)), other.map((r) => r.source).sort()], [4, true, ['', ' auto', 'Auto', 'manual']]);
  chk('  假敏感值沒出現（人工列名稱／備註、主檔身分證／銀行帳號假值、各種備註、不在 memo 清單的自動列備註）', [SECRET_RE.test(JSON.stringify(R5)), /NOT-IN-MEMO-LIST/.test(JSON.stringify(R5))], [false, false]);
  chk('  w1～w4 回應沒有這四欄、也沒有它們的值', ['w1', 'w2', 'w3', 'w4'].map((v) => /ot_info|elec_fp|item_label|"memo"|FAKE-FP|AUTO-LABEL|AUTO-MEMO|NOT-IN-MEMO-LIST|"rdo"/.test(JSON.stringify(ask(world(baseSheets()), v)))), [false, false, false, false]);
  // 其他月份
  const R5b = ask(world(baseSheets()), 'w5', { ym: '2026-10' });
  chk('  其他月份（2026-10）也一樣：ok、run 有 ot_info、item 人工列不出名稱', [R5b.ok, R5b.tables.run.length > 0 && R5b.tables.run.every((r) => typeof r.ot_info === 'string'), R5b.tables.item.filter((r) => r.source !== 'auto').every((r) => !('item_label' in r))], [true, true, true]);
  // 舊表頭：run 沒有 ot_info／elec_fp 欄 → 不放鍵、不丟錯
  const wOld = world(baseSheets((s) => { dropCols(PS.N.run, ['ot_info', 'elec_fp'])(s); dropCols(PS.N.item, ['memo'])(s); }));
  const R5o = ask(wOld, 'w5'), R4o = ask(world(baseSheets((s) => { dropCols(PS.N.run, ['ot_info', 'elec_fp'])(s); dropCols(PS.N.item, ['memo'])(s); })), 'w4');
  chk('  舊表頭（沒有 ot_info／elec_fp／memo 欄）：w5 照常回、不放那幾個鍵', [R5o.ok, R5o.tables.run.some((r) => 'ot_info' in r || 'elec_fp' in r), R5o.tables.item.some((r) => 'memo' in r)], [true, false, false]);
  const s2 = JSON.parse(JSON.stringify(R5o)); s2.tables.item.forEach((r) => { delete r.item_label; }); s2.whitelist_version = 'w4';
  chk('  舊表頭：w5 拿掉 item_label、版本改回 w4 後與 w4 逐字相同', JSON.stringify(s2) === JSON.stringify(R4o), true);
  // 大格子照抄
  const big = '{"x":"' + 'a'.repeat(44000) + '"}';
  const Rb = ask(world(baseSheets((s) => { const t = s[PS.N.run], c = t[0].indexOf('ot_info'); t[1][c] = big; })), 'w5');
  chk('  ot_info 很長（44,000 字，接近單格安全上限）也整串照抄、不截斷', [Rb.ok, Rb.tables.run[0].ot_info === big], [true, true]);
  // 日期格子與數字格子：run_at 轉台北時間字串這條既有規則不受影響
  chk('  run_at 既有轉換不變（字串照抄）', R5.tables.run.map((r) => r.run_at), R4.tables.run.map((r) => r.run_at));
}

console.log('══ 4) 白名單守門：日後多出來的新欄預設不匯出；沒有個資欄 ══');
{
  const w = world(baseSheets());
  const WL5 = JSON.parse(w.F('JSON.stringify(PAY_SHADOW_W5_)')), SHEETS = JSON.parse(w.F('JSON.stringify(PAY_SHEETS)'));
  /* 「刻意不出」＝PAY_SHEETS 有、白名單沒有的欄（現況快照，連同理由分類）。日後 PAY_SHEETS 多一欄、而白名單與這份都沒列 → 下面第一個檢查紅燈，要人決定要不要出。 */
  const EXCLUDED = {
    master: ['updated_at', 'gap_rate', 'yearend_months'],
    config: ['note'], holiday: ['note'],
    store: ['clock_ss_id', 'dzy_node', 'brand'],   // clock_ss_id 只出雜湊 clock_h
    run: ['name'],
    item: [],
    leave_type: ['note'], input: ['updated_at', 'custom_add_label', 'custom_ded_label', 'custom_own'],   // custom_own：不出；沿用判定做完的有效金額走 w6 的 custom_carry（decisions/0007、payroll-shadow-export-w6.test.js）
    bonus: ['label', 'memo', 'updated_at'],
    leave_span: ['name', 'memo', 'updated_at'], xmap: ['synced_at'], hol_emp: ['name', 'note', 'updated_at'],
  };
  const unlisted = {}, drift = {};
  for (const t of Object.keys(SHEETS)) {
    if (!WL5[t]) continue;   // audit、leave_event、cost_snapshot：整張不在匯出名單（leave_event 只有婚假日以另一張 marriage_event 出）
    const cols = SHEETS[t], exc = cols.filter((c) => WL5[t].indexOf(c) < 0);
    const bad = exc.filter((c) => (EXCLUDED[t] || []).indexOf(c) < 0);
    if (bad.length) unlisted[t] = bad;
    if (JSON.stringify(exc) !== JSON.stringify(EXCLUDED[t] || [])) drift[t] = exc;
  }
  chk('  PAY_SHEETS 每一欄不是在 W5 白名單、就是在「刻意不出」清單（沒有被漏掉決定的欄）', unlisted, {});
  chk('  「刻意不出」清單與現況完全一致（不多不少）', drift, {});
  chk('  W5 白名單裡的欄（衍生欄 clock_h 除外）都真的是分頁上有的欄', Object.keys(WL5).filter((t) => SHEETS[t]).map((t) => WL5[t].filter((c) => SHEETS[t].indexOf(c) < 0 && !(t === 'store' && c === 'clock_h'))).filter((x) => x.length), []);
  chk('  整個白名單沒有重複欄名', Object.keys(WL5).filter((t) => new Set(WL5[t]).size !== WL5[t].length), []);
  const PII = /bank|account|acct_no|id_no|idno|national|passport|phone|tel\b|mobile|addr|birth|email|身分|電話|地址|銀行|帳號/i;
  chk('  薪資各分頁（PAY_SHEETS）沒有銀行帳號、身分證、電話、地址、生日、email 類欄名', Object.keys(SHEETS).filter((t) => SHEETS[t].some((c) => PII.test(c))), []);
  chk('  W5 白名單也沒有這類欄名', Object.keys(WL5).filter((t) => WL5[t].some((c) => PII.test(c))), []);
  // 實際行為：分頁多出來的新欄（含假的個資欄）不出
  const mut = (s) => {
    withCol(PS.N.run, 'NEWCOL_RUN', 'NEWCOL-SECRET')(s); withCol(PS.N.item, 'NEWCOL_ITEM', 'NEWCOL-SECRET')(s);
    withCol(PS.N.master, 'bank_acct_new', 'BANK-000-NEW')(s); withCol(PS.N.input, 'NEWCOL_INPUT', 'NEWCOL-SECRET')(s);
  };
  const R5 = ask(world(baseSheets(mut)), 'w5'), R5n = ask(world(baseSheets()), 'w5');
  chk('  分頁多了新欄（run、item、master、input）：w5 回應不含任何一欄、也不含它們的值，且與沒有新欄時逐字相同', [/NEWCOL|BANK-000-NEW|bank_acct_new/.test(JSON.stringify(R5)), JSON.stringify(R5) === JSON.stringify(R5n)], [false, true]);
  const w2 = world(baseSheets(mut));
  ask(w2, 'w5');
  chk('  w5 唯讀：沒寫入、沒建觸發器、屬性與分頁不變', [w2.writes, snapOf(w2) === snapOf(world(baseSheets(mut)))], [[], true]);
  chk('  w5 不用 getProperties、只讀白名單屬性', w2.propCalls.filter((c) => /PNL_KEY|PAY_DIR_LIST|SOME_PROP|getAll/.test(c)), []);
}

console.log('══ 5) item_label／memo 走 item_key 允許清單（source＝auto 也可能含會計自填文字）══');
{
  const DOC = fs.readFileSync(path.join(ROOT, 'docs', 'payroll-shadow-item-keys-w5.md'), 'utf8');
  const blank = (v) => v === undefined || v === '';
  /* 文件表：每列「| `key`… | 行號 | label | memo | label 清單 | memo 清單 |」（第一節 6 欄）；第二節 3 欄（不進清單） */
  const docRows = DOC.split('\n').filter((l) => /^\| `/.test(l)).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  const docKeys = new Set(), docLabel = [], docMemo = [];
  docRows.forEach((c) => {
    (c[0].match(/`[^`]+`/g) || []).map((t) => t.slice(1, -1)).forEach((k) => docKeys.add(k));
    if (c.length === 6) { const k = c[0].replace(/`/g, ''); if (c[4] === '是') docLabel.push(k); if (c[5] === '是') docMemo.push(k); }
  });
  const W = world(baseSheets());
  const LABEL = JSON.parse(W.F('JSON.stringify(PAY_SHADOW_ITEM_LABEL_KEYS_)')), MEMO = JSON.parse(W.F('JSON.stringify(PAY_SHADOW_ITEM_MEMO_KEYS_)'));
  const same = (a, b) => JSON.stringify(a.slice().sort()) === JSON.stringify(b.slice().sort());

  /* ── 掃 Payroll.gs：所有會產生 item 的 key ── */
  const FAMILY = (k) => /_leave$/.test(k);   // code + '_leave'：假別代碼家族，開放、列不完，一律不出
  const KNOWN_EXPR = new Set(['key', 'k', "BONUS_KEY[t] || 'bonus_project'", "code + '_leave'"]);
  function scanKeys(src) {
    const keys = new Set(), odd = [];
    const take = (e) => { const m = /^'([a-z_0-9]+)'$/.exec(e); if (m) keys.add(m[1]); else if (!KNOWN_EXPR.has(e)) odd.push(e); };
    for (const m of src.matchAll(/(?<![.\w])push\((?:earn|ded|L),\s*([^,]+?),/g)) take(m[1]);
    const i = src.indexOf('function payOtDailyItems(');
    for (const m of src.slice(i, src.indexOf('\n}\n', i)).matchAll(/(?<![.\w])push\(\s*([^,]+?),/g)) take(m[1]);
    for (const m of src.matchAll(/item_key:\s*([^,}]+?)\s*[,}]/g)) { const e = m[1]; if (!['key', 'i.item_key', 'x.item_key'].includes(e)) take(e); }
    const b = /const BONUS_KEY = \{([^}]*)\}/.exec(src);
    if (b) for (const m of b[1].matchAll(/'([a-z_0-9]+)'/g)) keys.add(m[1]); else odd.push('BONUS_KEY 找不到');
    return { keys: [...keys].sort(), odd };
  }
  const unregistered = (src) => { const r = scanKeys(src); return r.keys.filter((k) => !FAMILY(k) && !docKeys.has(k)).concat(r.odd); };
  const SC = scanKeys(GS);
  chk('  掃到的 item_key 數量合理（至少 30 個）、沒有看不懂的寫法', [SC.keys.length >= 30, SC.odd], [true, []]);
  chk('  程式裡每個會產生 item 的 key 都登記在 docs/payroll-shadow-item-keys-w5.md（沒登記＝沒人查過名稱與備註來源）', unregistered(GS), []);
  chk('  文件表「label 清單」欄＝程式常數 PAY_SHADOW_ITEM_LABEL_KEYS_、「memo 清單」欄＝PAY_SHADOW_ITEM_MEMO_KEYS_', [same(docLabel, LABEL), same(docMemo, MEMO)], [true, true]);
  chk('  清單裡每個 key 程式裡都真的有（沒有過期項目）、沒有重複', [LABEL.concat(MEMO).filter((k) => SC.keys.indexOf(k) < 0), new Set(LABEL).size === LABEL.length], [[], true]);
  chk('  memo 清單只有 ot_rest（唯一會帶備註、而且備註只有固定文字與數字的自動 key）', MEMO, ['ot_rest']);
  const NEVER = ['custom_add', 'custom_ded', 'bonus_sales', 'bonus_perf', 'bonus_project', 'cross_store', 'holiday_double', 'trip_meal', 'comp_bank', 'comp_expire'];
  chk('  自填文字、含設定文字、舊 key 都不在任何清單（custom_*、獎金類、cross_store、holiday_double、舊 key、任何 *_leave）',
    [NEVER.filter((k) => LABEL.indexOf(k) >= 0 || MEMO.indexOf(k) >= 0), LABEL.concat(MEMO).filter(FAMILY), LABEL.concat(MEMO).filter((k) => /^bonus_|^custom_/.test(k))], [[], [], []]);

  /* ── 實際匯出：每種 key × 各種來源 ── */
  const mkItem = (key, o) => Object.assign({ ym: '2026-11', emp_id: 'E1', item_type: 'earning', item_key: key, item_label: 'SECRET-LABEL-' + key, qty: '', rate: '', amount: 111, source: 'auto', memo: 'SECRET-MEMO-' + key, store: 'SSLGF' }, o || {});
  const exportItems = (items, src, ver) => {
    const w = world(baseSheets((sh) => { sh[PS.N.item] = tab('item', items); }), src);
    return ask(w, ver || 'w5');
  };
  const ALL_KEYS = SC.keys.concat(['sick_leave', 'personal_leave', 'menstrual_leave', 'disaster_leave', 'zz_new_leave', 'bonus_other', 'brand_new_key_2027', 'comp_bank', 'comp_expire', 'trip_meal']).filter((v, i, a) => a.indexOf(v) === i);
  const R = exportItems(ALL_KEYS.map((k) => mkItem(k)));
  chk('  w5 匯出成功、每個 key 一列', [R.ok, R.tables.item.length], [true, ALL_KEYS.length]);
  const byKey = {}; R.tables.item.forEach((r) => { byKey[r.item_key] = r; });
  const labelOut = ALL_KEYS.filter((k) => !blank(byKey[k].item_label)), memoOut = ALL_KEYS.filter((k) => !blank(byKey[k].memo));
  chk('  source＝auto：只有 label 清單內的 key 出 item_label（清單外含自填 custom_add／custom_ded、獎金類、未知 key、舊 key 全空白）', same(labelOut, LABEL), true);
  chk('  source＝auto：只有 memo 清單內的 key 出 memo（其餘 key 即使分頁上有備註也不出）', memoOut, ['ot_rest']);
  chk('  清單內的 key 名稱照抄', LABEL.every((k) => byKey[k].item_label === 'SECRET-LABEL-' + k) && byKey.ot_rest.memo === 'SECRET-MEMO-ot_rest', true);
  chk('  會計自填名稱（custom_add／custom_ded）與獎金名稱（bonus_*）、自填備註不出', ['custom_add', 'custom_ded', 'bonus_sales', 'bonus_perf', 'bonus_project', 'bonus_other', 'cross_store'].map((k) => [blank(byKey[k].item_label), blank(byKey[k].memo)].join()), Array(7).fill('true,true'));
  chk('  *_leave（含從沒見過的假別代碼）、舊 key（comp_bank、comp_expire、trip_meal）、未知新 key 都不出', ['sick_leave', 'personal_leave', 'menstrual_leave', 'disaster_leave', 'zz_new_leave', 'comp_bank', 'comp_expire', 'trip_meal', 'brand_new_key_2027', 'holiday_double'].map((k) => [blank(byKey[k].item_label), blank(byKey[k].memo)].join()), Array(10).fill('true,true'));
  const outJson = JSON.stringify(R);
  chk('  整份回應沒有任何 SECRET-LABEL／SECRET-MEMO 的非清單 key 值',
    [...outJson.matchAll(/SECRET-(?:LABEL|MEMO)-([a-z_0-9]+)/g)].map((m) => m[0]).filter((t) => !(LABEL.some((k) => t === 'SECRET-LABEL-' + k) || t === 'SECRET-MEMO-ot_rest')), []);
  // 同一個 key 的各種變體：大小寫、前後空白、Auto 來源
  const V = exportItems([mkItem('base_salary', { item_key: 'BASE_SALARY' }), mkItem('base_salary', { item_key: ' base_salary' }), mkItem('base_salary', { item_key: 'base_salary ' }),
    mkItem('base_salary', { item_key: 'base_salary　' }), mkItem('base_salary', { source: 'Auto' }), mkItem('base_salary', { source: 'manual' }), mkItem('base_salary', { source: '' }), mkItem('base_salary', { source: 'auto ' }),
    mkItem('ot_rest', { source: 'manual' }), mkItem('ot_rest', { source: 'AUTO' })]);
  chk('  key 的大小寫／前後空白變體、source 不是逐字 auto（Auto、AUTO、auto␠、空白、manual）：一律不出名稱與備註', V.tables.item.map((r) => [blank(r.item_label), blank(r.memo)].join()), Array(10).fill('true,true'));
  // 人工列（manual）即使 key 是清單內的固定 key，也不出
  const M = exportItems([mkItem('custom_add', { source: 'manual' }), mkItem('health_ins', { source: 'manual' })]);
  chk('  人工列（source＝manual）不出，即使 key 在清單內（health_ins）', M.tables.item.map((r) => [blank(r.item_label), blank(r.memo)].join()), ['true,true', 'true,true']);
  // 其他欄與 w4 相同：只有 item_label／memo 隨清單變，w4 完全不受影響
  const R4 = exportItems(ALL_KEYS.map((k) => mkItem(k)), undefined, 'w4');
  const R5s = JSON.parse(JSON.stringify(R)); R5s.tables.item.forEach((r) => { delete r.item_label; delete r.memo; }); R5s.tables.run.forEach((r) => { delete r.ot_info; delete r.elec_fp; }); R5s.whitelist_version = 'w4';
  chk('  拿掉 item_label／memo、版本改回 w4 後，與 w4 回應逐字相同（只有那兩欄受清單影響）', [JSON.stringify(R5s) === JSON.stringify(R4), /SECRET-/.test(JSON.stringify(R4))], [true, false]);
  // 舊表頭（item 分頁沒有 item_label／memo 欄）仍可匯出
  const OLDH = world(baseSheets((sh) => { sh[PS.N.item] = tab('item', [mkItem('base_salary')]); dropCols(PS.N.item, ['item_label', 'memo'])(sh); }));
  const RO = ask(OLDH, 'w5');
  chk('  舊表頭（item 沒有 item_label、memo 欄）：照常回、不放那兩鍵', [RO.ok, RO.tables.item.some((r) => 'item_label' in r || 'memo' in r)], [true, false]);

  /* ── 變異驗證：拿掉防線、把自填 key 放進清單、程式多一個 key 沒登記 → 都要被抓到 ── */
  const leakFails = (src, doc) => {
    const out = [];
    try {
      const r = exportItems(['custom_add', 'custom_ded', 'bonus_perf', 'cross_store', 'holiday_double', 'sick_leave', 'brand_new_key_2027', 'comp_bank', 'base_salary'].map((k) => mkItem(k)), src);
      const j = JSON.stringify(r);
      if (/SECRET-(?:LABEL|MEMO)-(?:custom_|bonus_|cross_|holiday_|sick_|brand_|comp_)/.test(j)) out.push('自填或非清單 key 的文字被匯出');
      if (/SECRET-MEMO-base_salary/.test(j)) out.push('不在 memo 清單的備註被匯出');
      if (!/SECRET-LABEL-base_salary/.test(j)) out.push('清單內 key 的名稱沒出');
    } catch (e) { out.push('匯出丟錯：' + String(e && e.message).slice(0, 40)); }
    return out;
  };
  chk('  現行程式：自填文字不出、清單內照出（防線檢查 0 項失敗）', leakFails(), []);
  const mut = (a, b) => { if (GS.split(a).length !== 2) throw new Error('變異點應該剛好 1 處：' + a.slice(0, 40)); return Object.assign({}, { P: GS.replace(a, () => b), C, DF }); };
  const FN = "function payShadowItemTextOk_(r, keys) { return String(r.source) === 'auto' && keys.indexOf(String(r.item_key)) >= 0; }";
  chk('  變異 A：防線拿掉（只看 source＝auto，回到修之前）→ 防線檢查要紅', leakFails(mut(FN, "function payShadowItemTextOk_(r, keys) { return String(r.source) === 'auto'; }")).length > 0, true);
  chk('  變異 B：把 custom_add 放進 label 清單 → 防線檢查要紅', leakFails(mut("const PAY_SHADOW_ITEM_LABEL_KEYS_ = ['base_salary',", "const PAY_SHADOW_ITEM_LABEL_KEYS_ = ['custom_add', 'base_salary',")).length > 0, true);
  chk('  變異 C：把 bonus_perf 放進 memo 清單 → 防線檢查要紅', leakFails(mut("const PAY_SHADOW_ITEM_MEMO_KEYS_ = ['ot_rest'];", "const PAY_SHADOW_ITEM_MEMO_KEYS_ = ['ot_rest', 'bonus_perf'];")).length > 0, true);
  chk('  變異 D：清單改成「不在黑名單就出」（排除法）→ 防線檢查要紅', leakFails(mut(FN, "function payShadowItemTextOk_(r, keys) { return String(r.source) === 'auto' && ['custom_add', 'custom_ded'].indexOf(String(r.item_key)) < 0; }")).length > 0, true);
  chk('  變異 E：key 比對改成忽略大小寫＋去空白（把 BASE_SALARY 之類變體放進來）→ 變體檢查要紅', (() => {
    const r = exportItems([mkItem('base_salary', { item_key: ' CUSTOM_ADD' })], mut(FN, "function payShadowItemTextOk_(r, keys) { return String(r.source) === 'auto' && keys.concat(['custom_add']).indexOf(String(r.item_key).trim().toLowerCase()) >= 0; }"));
    return /SECRET-LABEL-base_salary/.test(JSON.stringify(r));
  })(), true);
  // 程式新增 item_key 而沒登記 → 登記檢查要紅
  const addPush = (line) => GS.replace("  if (payNum(e.skill_allow))  push(earn, 'skill_allow',", () => line + "\n  if (payNum(e.skill_allow))  push(earn, 'skill_allow',");
  chk('  變異 F：payCalcOne 多一個 push(earn, \'brand_new_key\', …) 沒登記 → 登記檢查抓到它', unregistered(addPush("  if (payNum(att.x_new)) push(earn, 'brand_new_key', '新項目', null, null, 1);")), ['brand_new_key']);
  chk('  變異 G：payCalcOne 多一個用變數當 key 的 push（看不懂的寫法）→ 登記檢查抓到', unregistered(addPush("  if (payNum(att.x_new)) push(earn, att.some_key, '新項目', null, null, 1);")), ['att.some_key']);
  chk('  變異 H：多一個回傳 { item_key: \'new_ded\', … } 的函式 → 登記檢查抓到', unregistered(GS + "\nfunction payNewDed_() { return { item_key: 'new_ded', item_label: '新扣款', qty: null, rate: null, amount: 1 }; }\n"), ['new_ded']);
  chk('  變異 I：payOtDailyItems 多一個 push(\'ot_new\', …) → 登記檢查抓到', unregistered(GS.replace("  if (S.w43 > 0) push('ot_w43',", () => "  if (S.w9 > 0) push('ot_new', '新加班', S.w9, 1, 1);\n  if (S.w43 > 0) push('ot_w43',")), ['ot_new']);
  chk('  變異 J：文件表少登記一個 key（mgr_allow）→ 登記檢查抓到', (() => { const sv = docKeys.has('mgr_allow'); docKeys.delete('mgr_allow'); const r = unregistered(GS); docKeys.add('mgr_allow'); return [sv, r]; })(), [true, ['mgr_allow']]);
}

console.log('\n── 小計：相符 ' + pass + '、不符 ' + fail + ' ──');
console.log((fail ? '❌' : '✅') + ' payroll-shadow-export-w5：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
