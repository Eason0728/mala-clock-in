/* 薪資影子匯出 w3（2026-12-07；主管 11/26「Ａ」＋12/07「甲，都帶」）
 * 守的事：
 *   1. 沒呼叫 w3 時其餘行為與改版前逐位元組相同：同一份假試算表，改版前（merge-base；拿不到就用 da92b22）與這一版的 Payroll.gs 各跑一次——
 *      w1、w2 匯出（多個月份、錯誤情境）、payroll_calc 試算、payroll_month、payroll_get 的回應，跑完後的分頁與屬性，全部逐字相同。
 *   2. 誰能呼叫：只有總管理金鑰；錯金鑰／沒金鑰／主管金鑰 → unauthorized（一張分頁都不讀）；帶門市範圍 → scope_forbidden。走 doPost 真的分派。
 *   3. 內容：分頁集合＝w3 白名單；每列欄位 ⊆ 白名單；SECRET 標記的假敏感值（身分證、帳號、打卡試算表 ID、label、memo、金鑰屬性值）一個都不出現；
 *      新增各表的內容逐一對：job_allow、鄰月節日、clock_h（雜湊、空白、'!'）、run_hist（只有時數與狀態）、payout_hist（只有月份工號門市）、
 *      emp_stores（＝payEmpStoresMap 的結果）、props（只有白名單兩個鍵、逐一 getProperty）。
 *   4. 唯讀：分頁內容、屬性、觸發器前後相同；寫入類呼叫 0 次；沒有 getProperties。
 * 假資料全部虛構。 */
'use strict';
try { require('v8').setFlagsFromString('--no-concurrent-marking'); } catch (e) { /* 設不進去就照原樣跑 */ }
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8');
const GS = rd('Payroll.gs'), C = rd('Code.gs'), DF = rd('DutyFeed.gs');
const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
let BASE = '';
try { BASE = git(['merge-base', 'HEAD', 'origin/main']).trim(); } catch (e) { BASE = ''; }
if (!BASE || git(['show', BASE + ':apps-script/Payroll.gs']).indexOf('PAY_SHADOW_W3_') >= 0) BASE = 'da92b226a493ecea31fc237334965912b1a78ac6';   // 合併後 merge-base＝自己 → 用 w3 之前的固定版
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
    run_at: '2026-11-21T06:10:00+08:00', support_hours: i, store: ym === '2025-10' && id === 'E1' ? 'MZTGF' : st, support_auto_h: 0, ot_info: '{"SECRET":1}', as_of: '', elec_fp: 'SECRET-FP' })));
  s[PS.N.run] = tab('run', run);
  const item = [];
  ['2026-11', '2026-10', '2026-06'].forEach((ym) => people.forEach(([id, , , st], i) => {
    item.push({ ym, emp_id: id, item_type: 'earning', item_key: 'base', item_label: 'SECRET-LABEL', qty: '', rate: '', amount: 30000, source: 'auto', memo: 'SECRET-MEMO', store: st });
    if (i === 1) item.push({ ym, emp_id: id, item_type: 'earning', item_key: 'annual_payout', item_label: 'SECRET-LABEL', qty: 8, rate: 200, amount: ym === '2026-06' ? 0 : 1600, source: 'auto', memo: '', store: st });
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
const ask = (w, extra) => w.post(Object.assign({ action: 'payroll_shadow_export', admin_key: ADMIN, ym: '2026-11', whitelist_version: 'w3' }, extra || {}));

console.log('══ 1) 沒呼叫 w3 時，其餘行為與改版前（' + BASE.slice(0, 7) + '）逐位元組相同 ══');
{
  const reqs = [
    ['w2 匯出 2026-11', { action: 'payroll_shadow_export', admin_key: ADMIN, ym: '2026-11', whitelist_version: 'w2' }],
    ['w2 匯出 2026-10', { action: 'payroll_shadow_export', admin_key: ADMIN, ym: '2026-10', whitelist_version: 'w2' }],
    ['w1 匯出 2026-11', { action: 'payroll_shadow_export', admin_key: ADMIN, ym: '2026-11', whitelist_version: 'w1' }],
    ['w2 錯金鑰', { action: 'payroll_shadow_export', admin_key: 'WRONG', ym: '2026-11', whitelist_version: 'w2' }],
    ['w2 壞月份', { action: 'payroll_shadow_export', admin_key: ADMIN, ym: '2026-13', whitelist_version: 'w2' }],
    ['不認得的版本 w7（w4 2026-12-12、w5 2026-12-17、w6 2026-12-28 起認得）', { action: 'payroll_shadow_export', admin_key: ADMIN, ym: '2026-11', whitelist_version: 'w7' }],
    ['payroll_get', { action: 'payroll_get', admin_key: ADMIN, ym: '2026-11' }],
    ['payroll_calc 試算（dry_run）', { action: 'payroll_calc', admin_key: ADMIN, ym: '2026-11', store: 'SSLGF', dry_run: true }],
    ['payroll_month', { action: 'payroll_month', admin_key: ADMIN, ym: '2026-10', store: 'SSLGF' }],
  ];
  for (const [lab, body] of reqs) {
    const a = world(baseSheets(), OLD), b = world(baseSheets());
    let ra, rb;
    try { ra = a.post(body); } catch (e) { ra = { threw: String(e && e.message) }; }
    try { rb = b.post(body); } catch (e) { rb = { threw: String(e && e.message) }; }
    chk('  ' + lab + '：回應逐字相同', JSON.stringify(rb) === JSON.stringify(ra), true);
    if (!/錯金鑰|壞月份|w7/.test(lab)) chk('  ' + lab + '：是成功的回應（比的是有內容的東西）', [rb && rb.ok, JSON.stringify(rb).length > 200], [true, true]);
    chk('  ' + lab + '：跑完後分頁、屬性、觸發器、寫入紀錄逐字相同', [snapOf(b) === snapOf(a), JSON.stringify(b.writes) === JSON.stringify(a.writes)], [true, true]);
  }
  const a = world(baseSheets(), OLD), b = world(baseSheets());
  chk('  w1／w2 白名單常數與改版前相同', [b.F('JSON.stringify(PAY_SHADOW_W1_)') === a.F('JSON.stringify(PAY_SHADOW_W1_)'), b.F('JSON.stringify(PAY_SHADOW_W2_)') === a.F('JSON.stringify(PAY_SHADOW_W2_)')], [true, true]);
  const fnSrc = (src, name) => { const i = src.indexOf('function ' + name + '('); return src.slice(i, src.indexOf('\n}\n', i)); };
  chk('  handlePayrollShadowExport 本體只多 w3、w4、w5 三行分流（w4＝2026-12-12、w5＝2026-12-17 加；W3 上線前的基準版沒有這兩行；w6 那一行由 strip-custom-carry 拿掉再比，見 payroll-shadow-export-w6）', fnSrc(require('./helpers/strip-custom-carry')(GS), 'handlePayrollShadowExport').split('\n').filter((l) => fnSrc(OLD.P, 'handlePayrollShadowExport').split('\n').indexOf(l) < 0).map((l) => l.trim()),
    ["if (ver === 'w3') return payShadowExportW3_(ym, curYm);   // w3 另走一支（w1／w2 下面的程式一個字沒動）", "if (ver === 'w4') return payShadowExportW3_(ym, curYm, 'w4');   // w4＝w3 的讀法與轉換，只有白名單多 master.health_dep（同一支，傳版本）", "if (ver === 'w5') return payShadowExportW3_(ym, curYm, 'w5');   // w5＝w4 的讀法與轉換，白名單多 run.ot_info／elec_fp、item.item_label／memo（人工列不出名稱與備註）"]);
}

console.log('══ 2) 誰能呼叫 ══');
{
  const cls = (r) => (r && r.ok ? 'ok' : String(r && r.error));
  for (const [lab, b, want] of [['總管理金鑰', {}, 'ok'], ['錯金鑰', { admin_key: 'WRONG' }, 'unauthorized'], ['沒有金鑰', { admin_key: undefined }, 'unauthorized'],
    ['主管金鑰', { admin_key: undefined, mgr_key: 'MGR' }, 'unauthorized'], ['總管理金鑰＋門市範圍', { scope: ['SSLGF'] }, 'scope_forbidden'],
    ['錯金鑰＋壞月份', { admin_key: 'WRONG', ym: 'x' }, 'unauthorized'], ['壞月份', { ym: '2026-12' }, 'bad_ym']]) {
    const w = world(baseSheets());
    const before = snapOf(w);
    const r = ask(w, b);
    chk('  ' + lab + ' → ' + want, cls(r), want);
    if (want !== 'ok') chk('    拒絕：沒有 tables、沒讀分頁、沒讀屬性、沒寫入、資料不變', ['tables' in r, w.reads, w.propCalls, w.writes, snapOf(w) === before], [false, 0, [], [], true]);
  }
  const w = world(baseSheets());
  chk('  錯金鑰回應逐字＝{ok:false,error:unauthorized}', ask(w, { admin_key: 'WRONG' }), { ok: false, error: 'unauthorized' });
}

console.log('══ 3) 內容 ══');
const W = world(baseSheets());
const R = ask(W);
const WL3 = JSON.parse(W.F('JSON.stringify(PAY_SHADOW_W3_)'));
{
  chk('  w3 成功', [R.ok, R.format, R.whitelist_version, R.ym], [true, 'payshadow-v1', 'w3', '2026-11']);
  chk('  分頁集合＝w3 白名單（沒有 leave_event、audit、cost_snapshot）', Object.keys(R.tables), Object.keys(WL3));
  chk('  w3＝w2＋這幾樣（逐一列）', [WL3.master.slice(-1), WL3.store.slice(-1), Object.keys(WL3).slice(-5), WL3.run_hist, WL3.payout_hist, WL3.emp_stores, WL3.marriage_event, WL3.props],
    [['job_allow'], ['clock_h'], ['run_hist', 'payout_hist', 'emp_stores', 'marriage_event', 'props'], ['ym', 'emp_id', 'store', 'status', 'total_hours', 'support_hours'], ['ym', 'emp_id', 'store'], ['emp_id', 'store'], ['emp_id', 'store', 'event_date'], ['key', 'value']]);
  let extra = [];
  for (const t of Object.keys(R.tables)) R.tables[t].forEach((row) => Object.keys(row).forEach((k) => { if (WL3[t].indexOf(k) < 0) extra.push(t + '.' + k); }));
  chk('  每列欄位 ⊆ 白名單', extra, []);
  chk('  假敏感值一個都沒出現（身分證、帳號、打卡試算表 ID、label／memo／note、ot_info、elec_fp、金鑰屬性、總監名單）', SECRET_RE.test(JSON.stringify(R)), false);
  chk('  值只有字串／數字／布林／null', Object.keys(R.tables).flatMap((t) => R.tables[t].flatMap((row) => Object.values(row))).filter((v) => v !== null && typeof v === 'object'), []);
  chk('  主檔 job_allow 照抄（空白＝空字串）', R.tables.master.map((m) => m.job_allow), [1500, '', '']);
  chk('  節日：ym 前後各一個月（2026-10、11、12），2026-09 不出', R.tables.holiday.map((h) => h.ym), ['2026-10', '2026-11', '2026-12']);
  const h = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);
  chk('  clock_h：空白＝空字串、同一份 ID 同一個雜湊、前後有空白＝!（計入 flags）、原 ID 不出', [R.tables.store.map((x) => x.clock_h), R.flags.store_clock_ws, 'clock_ss_id' in R.tables.store[0]],
    [['', h('SECRET-SSID-AAAA'), h('SECRET-SSID-AAAA'), '!'], 1, false]);
  chk('  run_hist：只有 ym−12～ym−1（2025-11、2026-06、2026-10），沒有 2026-11、2025-10', [...new Set(R.tables.run_hist.map((r) => r.ym))].sort(), ['2025-11', '2026-06', '2026-10']);
  chk('  run_hist：只有 6 欄、沒有金額（gross／net／deduction）', [Object.keys(R.tables.run_hist[0]), /gross|net|deduction/.test(JSON.stringify(R.tables.run_hist))],
    [['ym', 'emp_id', 'store', 'status', 'total_hours', 'support_hours'], false]);
  chk('  payout_hist：只有 annual_payout 且金額 > 0、期間內（2026-10；2026-06 金額 0 不出、2026-11 是請求月不出）、不出金額',
    R.tables.payout_hist, [{ ym: '2026-10', emp_id: 'E2', store: 'SSLGF' }]);
  const wm = world(baseSheets());
  const want = JSON.parse(wm.F('JSON.stringify(payEmpStoresMap())'));
  const got = {};
  R.tables.emp_stores.forEach((p) => { (got[p.emp_id] = got[p.emp_id] || []).push(p.store); });
  const norm = (m) => Object.keys(m).sort().map((k) => k + ':' + m[k].slice().sort().join(','));
  chk('  emp_stores＝payEmpStoresMap()（全期間 master＋run＋input，含 2025-10 的 MZTGF、2024-03 的 OLDSTORE）', norm(got), norm(want));
  chk('  emp_stores 確實含舊門市', [got.E1.includes('MZTGF'), got.E3.includes('OLDSTORE')], [true, true]);
  chk('  props：只有白名單兩個鍵、值照給（沒設＝null）', R.tables.props, [{ key: 'KUANGZHI_FROM', value: '2026-11-01' }, { key: 'PAY_HOL_SOURCE', value: null }]);
  chk('  屬性只用逐一 getProperty 讀白名單的鍵（沒有 getProperties）', W.propCalls.filter((c) => /^get:(KUANGZHI_FROM|PAY_HOL_SOURCE)$|getAll/.test(c) || !/^get:/.test(c)).filter((c) => c === 'getAll'), []);
  chk('  屬性讀取只碰白名單鍵（＋分派本來就會讀的）', W.propCalls.filter((c) => /PNL_KEY|PAY_DIR_LIST|SOME_PROP/.test(c)), []);
  chk('  counts＝各表筆數', Object.keys(R.tables).every((t) => R.counts[t] === R.tables[t].length), true);
  chk('  w2 那幾張跟 w2 匯出一樣（除了 master 多 job_allow、store 多 clock_h、holiday 多鄰月）', (() => {
    const r2 = ask(world(baseSheets()), { whitelist_version: 'w2' });
    return Object.keys(r2.tables).filter((t) => {
      let a = R.tables[t];
      if (t === 'master') a = a.map((x) => { const o = Object.assign({}, x); delete o.job_allow; return o; });
      if (t === 'store') a = a.map((x) => { const o = Object.assign({}, x); delete o.clock_h; return o; });
      if (t === 'holiday') a = a.filter((x) => x.ym === '2026-11');
      return JSON.stringify(a) !== JSON.stringify(r2.tables[t]);
    });
  })(), []);
}

console.log('══ 4) 唯讀 ══');
{
  for (const [lab, mut, extra] of [['w3 成功', null], ['空月份 2026-08', null, { ym: '2026-08' }], ['選填分頁都不存在', (s) => { ['item', 'input', 'config', 'holiday', 'hol_emp', 'bonus', 'leave_type', 'leave_span', 'xmap'].forEach((k) => delete s[PS.N[k]]); }],
    ['run 分頁不存在（no_sheet）', (s) => { delete s[PS.N.run]; }], ['run 筆數超過上限', (s) => { const t = s[PS.N.run]; for (let i = 0; i < 2001; i++) t.push(t[1].slice()); }]]) {
    const w = world(baseSheets(mut));
    const before = snapOf(w), names = Object.keys(w.sheets).join(',');
    const r = ask(w, extra);
    chk('  ' + lab + '（' + (r.ok ? 'ok' : r.error + (r.table ? ':' + r.table : '')) + '）：資料前後相同、寫入 0 次、分頁清單不變、沒有 getProperties', [snapOf(w) === before, w.writes, Object.keys(w.sheets).join(',') === names, w.propCalls.includes('getAll')], [true, [], true, false]);
  }
  const code = (() => { const i = GS.indexOf('function payShadowExportW3_('); const j = GS.indexOf('/* 讀取上限（Codex 217 r1 擋項三', i); return GS.slice(i, j).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); })();
  chk('  靜態：w3 那一段沒有寫入類／建分頁／重算／其他服務', (code.match(/setValue|appendRow|insertSheet|deleteRow|clear\(|paySheet\(|payRead\(|payWrite|payReplace|LockService|CacheService|UrlFetchApp|ScriptApp|getProperties|setProperty|deleteProperty|handlePayrollCalc|handlePayrollMonth/) || [null])[0], null);
}

console.log('══ 5) 補測試（驗收 322 第 1 項）══');
/* 每一條「檢查」都是 (Payroll.gs 原始碼) → { ok, got }：正式版要 ok，第 6 節的變異版要不 ok。 */
const srcW = (P) => ({ P: P, C, DF });
const CHECKS = {
  run_hist_nonstd: (P) => {   // run_hist／payout_hist：月份格前後有空白、或是 Date → 不出，計入 rows_ym_nonstandard
    const w = world(baseSheets((s) => {
      const t = s[PS.N.run]; const h = t[0];
      const row = t[1].slice(); row[h.indexOf('ym')] = ' 2026-09'; row[h.indexOf('emp_id')] = 'NS1'; t.push(row);
      const row2 = t[1].slice(); row2[h.indexOf('ym')] = D('2026-08-14T16:00:00Z'); row2[h.indexOf('emp_id')] = 'NS2'; t.push(row2);
      const it = s[PS.N.item]; const ih = it[0];
      const r3 = new Array(ih.length).fill(''); r3[ih.indexOf('ym')] = '2026-09 '; r3[ih.indexOf('emp_id')] = 'NS3'; r3[ih.indexOf('item_key')] = 'annual_payout'; r3[ih.indexOf('amount')] = 900; r3[ih.indexOf('store')] = 'SSLGF'; it.push(r3);
    }), srcW(P));
    const r = ask(w);
    const got = [r.tables.run_hist.some((x) => /^NS/.test(x.emp_id)), r.tables.payout_hist.some((x) => x.emp_id === 'NS3'), r.flags.rows_ym_nonstandard];
    return { ok: JSON.stringify(got) === JSON.stringify([false, false, 3]), got };
  },
  extra_caps: (P) => {   // payout_hist、emp_stores 超過 20,000 筆 → too_many_rows（不截斷）
    const a = world(baseSheets((s) => { const it = s[PS.N.item], ih = it[0]; for (let i = 0; i < 20001; i++) { const r = new Array(ih.length).fill(''); r[ih.indexOf('ym')] = '2026-09'; r[ih.indexOf('emp_id')] = 'P' + i; r[ih.indexOf('item_key')] = 'annual_payout'; r[ih.indexOf('amount')] = 1; r[ih.indexOf('store')] = 'SSLGF'; it.push(r); } }), srcW(P));
    const b = world(baseSheets((s) => { const t = s[PS.N.input], h = t[0]; for (let i = 0; i < 20001; i++) { const r = new Array(h.length).fill(''); r[h.indexOf('ym')] = '2020-01'; r[h.indexOf('emp_id')] = 'Q' + i; r[h.indexOf('store')] = 'SSLGF'; t.push(r); } }), srcW(P));
    const ra = ask(a), rb = ask(b);
    const got = [ra.ok ? 'ok' : ra.error + ':' + ra.table, rb.ok ? 'ok' : rb.error + ':' + rb.table];
    return { ok: JSON.stringify(got) === JSON.stringify(['too_many_rows:payout_hist', 'too_many_rows:emp_stores']), got };
  },
  cell_budget: (P) => {   // 累計取值超過 3,000,000 格 → too_many_rows（limit:'cells'），不回半套
    const w = world(baseSheets((s) => { const t = s[PS.N.run], h = t[0]; const base = t[1].slice(); base[h.indexOf('ym')] = '2019-01'; for (let i = 0; i < 199000; i++) { const r = base.slice(); r[h.indexOf('emp_id')] = 'B' + (i % 50); t.push(r); } }), srcW(P));
    const r = ask(w);
    const got = r.ok ? 'ok' : [r.error, r.limit, 'tables' in r].join('|');
    return { ok: got === 'too_many_rows|cells|false', got };
  },
  read_failed_quiet: (P) => {   // 讀分頁、讀屬性丟例外 → 逐字 {ok:false,error:'read_failed'}（不夾帶例外訊息）
    const w = world(baseSheets(), srcW(P));
    const real = w.ss.getSheetByName;
    let n = 0;
    w.sb.SpreadsheetApp.openById = () => new Proxy({}, { get: (_, m) => (m === 'getSheetByName' ? (x) => { if (++n === 14) throw new Error('SECRET-EXC-MSG'); return real(x); } : w.ss[m]) });
    const r1 = ask(w);
    const w2 = world(baseSheets(), srcW(P));
    w2.sb.PropertiesService.getScriptProperties = () => ({ getProperty: () => { throw new Error('SECRET-PROP-EXC'); } });
    const r2 = ask(w2);
    const got = [r1, r2];
    return { ok: JSON.stringify(got) === JSON.stringify([{ ok: false, error: 'read_failed' }, { ok: false, error: 'read_failed' }]), got };
  },
  props_string: (P) => {   // 屬性值不是字串（數字、布林）→ 一律轉字串；沒設＝null
    const w = world(baseSheets(), srcW(P));
    w.props.KUANGZHI_FROM = 20261101; w.props.PAY_HOL_SOURCE = true;
    const got = ask(w).tables.props;
    return { ok: JSON.stringify(got) === JSON.stringify([{ key: 'KUANGZHI_FROM', value: '20261101' }, { key: 'PAY_HOL_SOURCE', value: 'true' }]), got };
  },
  emp_stores_norm: (P) => {   // 門市正規化＝payStore：空白 → SSLGF（預設店）、數字 → 字串；跟 payEmpStoresMap 相同
    const mut = (s) => { const t = s[PS.N.run], h = t[0]; const a = t[1].slice(); a[h.indexOf('emp_id')] = 'Z1'; a[h.indexOf('store')] = ''; a[h.indexOf('ym')] = '2019-01'; t.push(a);
      const b = t[1].slice(); b[h.indexOf('emp_id')] = 'Z2'; b[h.indexOf('store')] = 7; b[h.indexOf('ym')] = '2019-01'; t.push(b); };
    const r = ask(world(baseSheets(mut), srcW(P)));
    const z = r.tables.emp_stores.filter((p) => /^Z/.test(p.emp_id));
    const want = JSON.parse(world(baseSheets(mut)).F('JSON.stringify(payEmpStoresMap())'));
    const got = z;
    return { ok: JSON.stringify(z) === JSON.stringify([{ emp_id: 'Z1', store: 'SSLGF' }, { emp_id: 'Z2', store: '7' }]) && JSON.stringify(want.Z1) === '["SSLGF"]' && JSON.stringify(want.Z2) === '["7"]', got };
  },
};
/* marriage_event（主管 12/07「甲，帶」）：只帶婚假事件日；每人一列的挑法＝payLeaveEventMap；不帶姓名、事由、其他種類 */
const MAR_ROWS = (s) => {
  const t = s[PS.N.leave_event]; t.length = 1;
  const add = (o) => t.push(PS.S.leave_event.map((c) => (o[c] === undefined ? '' : o[c])));
  add({ emp_id: 'E1', name: 'SECRET-NAME-1', store: 'SSLGF', code: 'marriage', event_date: '2026-03-01', memo: 'SECRET-MEMO-1', updated_at: '2026-03-02T10:00:00+08:00' });
  add({ emp_id: 'E1', name: 'SECRET-NAME-1', store: 'SSLGF', code: 'marriage', event_date: '2026-05-20', memo: 'SECRET-MEMO-2', updated_at: '2026-05-21T10:00:00+08:00' });   // 同人後面那列贏
  add({ emp_id: ' E2 ', name: 'SECRET-NAME-2', store: '', code: 'marriage', event_date: '__DATE__', memo: '', updated_at: '' });   // 工號前後空白、門市空白、日期格是 Date（建好世界後換成沙盒自己的 Date，見 marWorld）
  add({ emp_id: 'E3', name: 'SECRET-NAME-3', store: 'CF', code: 'funeral', event_date: '2026-10-01', memo: 'SECRET-MEMO-3', updated_at: '' });   // 喪假：計算路徑不讀 → 不帶
  add({ emp_id: 'E4', name: 'SECRET-NAME-4', store: 'CF', code: 'paternity', event_date: '2026-10-05', memo: 'SECRET-MEMO-4', updated_at: '' });   // 陪產：只有這一列 → 也不帶
  add({ emp_id: 'E3', name: 'SECRET-NAME-3', store: 'CF', code: 'marriage', event_date: 'SECRET-壞日期', memo: '', updated_at: '' });   // 日期壞掉：計算端也略過
  add({ emp_id: 'E3', name: 'SECRET-NAME-3', store: 'CF', code: 'marriage', event_date: '2026-11-30', memo: '', updated_at: 'b' });
  add({ emp_id: 'E3', name: 'SECRET-NAME-3', store: 'CF', code: 'marriage', event_date: '2026-12-31', memo: '', updated_at: 'b' });   // updated_at 相同 → 後面那列贏
};
/* 日期格要是沙盒那個 realm 的 Date（Payroll.gs 用 instanceof Date）；取台北中午，CI 在 UTC 跑也是同一天 */
const marWorld = (P) => { const w = world(baseSheets(MAR_ROWS), P ? srcW(P) : undefined); const t = w.sheets[PS.N.leave_event]; t.forEach((row, i) => row.forEach((c, j) => { if (c === '__DATE__') t[i][j] = w.F("new Date('2026-09-10T04:00:00Z')"); })); return w; };
CHECKS.marriage = (P) => {
  const w = marWorld(P);
  const r = ask(w);
  const got = r.tables.marriage_event;
  const want = [{ emp_id: 'E3', store: 'CF', event_date: '2026-12-31' }, { emp_id: 'E1', store: 'SSLGF', event_date: '2026-05-20' }, { emp_id: 'E2', store: 'SSLGF', event_date: '2026-09-10' }];
  return { ok: JSON.stringify(got) === JSON.stringify(want) && !/SECRET|funeral/.test(JSON.stringify(r.tables.marriage_event)), got };
};
CHECKS.marriage_equiv = (P) => {   // 計算端看到的結婚日：原分頁 vs 只用匯出列重建的分頁，payLeaveEventMap 每店每人的 marriage 相同
  const w = marWorld(P);
  const r = ask(w);
  const rebuilt = baseSheets((s) => { const t = s[PS.N.leave_event]; t.length = 1; r.tables.marriage_event.forEach((m) => t.push(PS.S.leave_event.map((c) => (c === 'code' ? 'marriage' : (m[c] === undefined ? '' : m[c]))))); });
  const pick = (x) => ['SSLGF', 'CF'].map((st) => { const m = JSON.parse(x.F('JSON.stringify(payLeaveEventMap(' + JSON.stringify(st) + '))')); return Object.keys(m).sort().filter((e) => m[e].marriage !== undefined).map((e) => st + ':' + e + '=' + m[e].marriage); }).flat();   // 計算端只讀 .marriage
  const a = pick(marWorld()), b = pick(world(rebuilt));
  return { ok: JSON.stringify(a) === JSON.stringify(b) && a.length === 3, got: [a, b] };
};
/* 同店同人兩列、updated_at 逆序（後面那列比較舊）：計算端 payLeaveEventMap 實際＝最後一列贏（__u 比較永遠成立，既有缺陷另案），匯出要挑同一列（驗收 12/08） */
const MAR_ORDER = (s) => {
  const t = s[PS.N.leave_event]; t.length = 1;
  const add = (o) => t.push(PS.S.leave_event.map((c) => (o[c] === undefined ? '' : o[c])));
  add({ emp_id: 'E5', store: 'SSLGF', code: 'marriage', event_date: '2026-07-01', updated_at: '2026-07-10T10:00:00+08:00' });
  add({ emp_id: 'E5', store: 'SSLGF', code: 'marriage', event_date: '2026-06-01', updated_at: '2026-06-02T10:00:00+08:00' });   // 比較舊但在後面 → 計算端用這列
  add({ emp_id: 'E6', store: 'CF', code: 'marriage', event_date: '2026-02-01', updated_at: 'z' });
  add({ emp_id: 'E6', store: 'CF', code: 'marriage', event_date: '2026-01-15', updated_at: '' });   // updated_at 空白也一樣：最後一列贏
};
CHECKS.marriage_order = (P) => {
  const r = ask(world(baseSheets(MAR_ORDER), srcW(P)));
  const got = r.tables.marriage_event;
  const calc = (st) => JSON.parse(world(baseSheets(MAR_ORDER)).F('JSON.stringify(payLeaveEventMap(' + JSON.stringify(st) + '))'));
  const fromCalc = [['CF', 'E6'], ['SSLGF', 'E5']].map(([st, e]) => ({ emp_id: e, store: st, event_date: calc(st)[e].marriage }));
  const want = [{ emp_id: 'E6', store: 'CF', event_date: '2026-01-15' }, { emp_id: 'E5', store: 'SSLGF', event_date: '2026-06-01' }];
  return { ok: JSON.stringify(got) === JSON.stringify(want) && JSON.stringify(fromCalc) === JSON.stringify(want), got: [got, fromCalc] };
};
/* 單列 event_date 空白：計算端略過（!d），匯出也不出這一列 */
CHECKS.marriage_blank = (P) => {
  const mk = (s) => { const t = s[PS.N.leave_event]; t.length = 1; t.push(PS.S.leave_event.map((c) => ({ emp_id: 'E7', store: 'SSLGF', code: 'marriage', event_date: '', updated_at: 'x' })[c] || '')); };
  const r = ask(world(baseSheets(mk), srcW(P)));
  const calc = JSON.parse(world(baseSheets(mk)).F('JSON.stringify(payLeaveEventMap("SSLGF"))'));
  return { ok: r.ok === true && JSON.stringify(r.tables.marriage_event) === '[]' && JSON.stringify(calc) === '{}', got: [r.ok, r.tables && r.tables.marriage_event, calc] };
};
/* leave_event 缺必要表頭（Codex w3 第 1 輪觀察，12/08）：有資料列但缺 emp_id／store／code／event_date → bad_header（不回空陣列冒充沒有婚假）；
 * 分頁不存在、只有表頭（不論欄齊不齊）→ 成功、空陣列 */
CHECKS.marriage_header = (P) => {
  const mk = (drop, withRow) => (s) => {
    const H = PS.S.leave_event.filter((c) => drop.indexOf(c) < 0);
    const t = s[PS.N.leave_event]; t.length = 0; t.push(H.slice());
    if (withRow) t.push(H.map((c) => ({ emp_id: 'E8', store: 'SSLGF', code: 'marriage', event_date: '2026-04-01', updated_at: 'x' })[c] || ''));
  };
  const res = (fn) => { const r = ask(world(baseSheets(fn), srcW(P))); return r.ok ? ['ok', r.tables.marriage_event] : [r.error, r.table, r.missing]; };
  const got = [
    res(mk(['code'], true)), res(mk(['event_date'], true)), res(mk(['emp_id', 'store'], true)),
    res(mk(['code'], false)), res(mk([], false)), res((s) => { delete s[PS.N.leave_event]; }), res(mk(['updated_at'], true)),
  ];
  const want = [
    ['bad_header', 'marriage_event', ['code']], ['bad_header', 'marriage_event', ['event_date']], ['bad_header', 'marriage_event', ['emp_id', 'store']],
    ['ok', []], ['ok', []], ['ok', []], ['ok', [{ emp_id: 'E8', store: 'SSLGF', event_date: '2026-04-01' }]],
  ];
  return { ok: JSON.stringify(got) === JSON.stringify(want), got };
};
CHECKS.marriage_cap = (P) => {   // 超過 5,000 人 → too_many_rows（不截斷）
  const w = world(baseSheets((s) => { const t = s[PS.N.leave_event]; for (let i = 0; i < 5001; i++) t.push(PS.S.leave_event.map((c) => ({ emp_id: 'M' + i, store: 'SSLGF', code: 'marriage', event_date: '2026-01-01' })[c] || '')); }), srcW(P));
  const r = ask(w);
  const got = r.ok ? 'ok' : r.error + ':' + r.table;
  return { ok: got === 'too_many_rows:marriage_event', got };
};
for (const k of Object.keys(CHECKS)) { const r = CHECKS[k](GS); chk('  ' + k, r.ok ? 'ok' : r.got, 'ok'); }

console.log('══ 6) 變異：把對應的那一行拿掉或改壞，第 5 節的檢查要紅 ══');
{
  const W3A = GS.indexOf('function payShadowExportW3_('), W3B = GS.indexOf('/* 讀取上限（Codex 217 r1 擋項三', W3A);
  const mut = (from, to) => {   // 只在 w3 那一段裡替換，而且要剛好一處
    const seg = GS.slice(W3A, W3B);
    if (seg.split(from).length !== 2) throw new Error('變異目標不是剛好一處：' + from.slice(0, 60));
    return GS.slice(0, W3A) + seg.replace(from, to) + GS.slice(W3B);
  };
  const MUTS = [
    ['run_hist_nonstd', 'run_hist／payout_hist 不過濾非標準月份', mut("    if (String(r.ym) !== norm) { flags.rows_ym_nonstandard++; return false; }\n    return true;\n  }", '    return true;\n  }')],
    ['extra_caps', '拿掉 extra 三表筆數上限', mut('if (tables[extra[i]].length > PAY_SHADOW_W3_MAX_[extra[i]])', 'if (false)')],
    ['cell_budget', 'w3 的格數預算改成無限', mut('const budget = { left: PAY_SHADOW_CELL_BUDGET_ };', 'const budget = { left: Infinity };')],
    ['read_failed_quiet', 'read_failed 夾帶例外訊息', mut("  } catch (e) {\n    return { ok: false, error: 'read_failed' };\n  }\n  const flags", "  } catch (e) {\n    return { ok: false, error: 'read_failed', detail: String(e && e.message) };\n  }\n  const flags")],
    ['props_string', 'props 值不轉字串', mut('value: v === null || v === undefined ? null : String(v)', 'value: v === null || v === undefined ? null : v')],
    ['marriage', 'marriage_event 不篩事件種類（喪假也帶出去）', mut("if (!emp || code !== 'marriage' || !d) return;", 'if (!emp || !d) return;')],
    ['marriage', 'marriage_event 同人多列先到先贏', mut('    mar[k] = { emp_id: emp, store: st, event_date: d };', '    mar[k] = mar[k] ? mar[k] : { emp_id: emp, store: st, event_date: d };')],
    ['marriage_order', 'marriage_event 改回照 updated_at 大的挑（跟計算端實際不同）', mut('    mar[k] = { emp_id: emp, store: st, event_date: d };', "    mar[k] = mar[k] && String(r.updated_at || '') < mar[k].u ? mar[k] : { emp_id: emp, store: st, event_date: d, u: String(r.updated_at || '') };")],
    ['marriage_order', 'marriage_event 同人多列先到先贏（逆序情境）', mut('    mar[k] = { emp_id: emp, store: st, event_date: d };', '    mar[k] = mar[k] ? mar[k] : { emp_id: emp, store: st, event_date: d };')],
    ['marriage_blank', 'marriage_event 拿掉日期空白略過（!d）', mut("if (!emp || code !== 'marriage' || !d) return;", "if (!emp || code !== 'marriage') return;")],
    ['marriage', 'marriage_event 工號不去空白', mut("const emp = String(r.emp_id || '').trim(), code", "const emp = String(r.emp_id || ''), code")],
    ['marriage_header', 'leave_event 不檢查必要表頭（缺欄回空陣列）', mut("p.reqRows ? (shs[i].lr >= 2 ? p.reqRows : []) :", 'p.reqRows ? [] :')],
    ['marriage_header', 'leave_event 只有表頭也要求必要欄', mut("p.reqRows ? (shs[i].lr >= 2 ? p.reqRows : []) :", 'p.reqRows ? p.reqRows :')],
    ['marriage_cap', '拿掉 marriage_event 筆數上限', GS.replace("emp_stores: 20000, marriage_event: 5000,", 'emp_stores: 20000, marriage_event: 1e9,')],
    ['emp_stores_norm', 'emp_stores 門市不正規化', mut('const id = String(r.emp_id), st = payStore(r.store)', 'const id = String(r.emp_id), st = String(r.store)')],
  ];
  for (const [k, lab, P] of MUTS) { const r = CHECKS[k](P); chk('  變異「' + lab + '」→ ' + k + ' 檢查變紅', r.ok, false); }
}

console.log('\n── 小計：相符 ' + pass + '、不符 ' + fail + ' ──');
console.log((fail ? '❌' : '✅') + ' payroll-shadow-export-w3：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
