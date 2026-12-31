/* 薪資影子匯出 w4（2026-12-12；主管 12/10「w4 匯出白名單加健保眷屬人數」）
 * w4＝w3＋master.health_dep（健保眷屬人數）。這包只多匯出一欄、不碰任何金額計算。守的事：
 *   1. 改版前（merge-base；拿不到就用 7d80223＝w3 已上線的 main）與這一版的 Payroll.gs 各跑一次同樣的請求：w1、w2、w3 匯出（多個月份、錯誤情境，含主檔已有 health_dep 欄的樣子）、
 *      不認得的版本（w7；w6 2026-12-28 起認得）、payroll_get／payroll_calc／payroll_month 的回應，跑完後的分頁、屬性、寫入紀錄，全部逐字相同（＝舊版請求逐位元組不變、金額計算沒動）。
 *   2. 誰能呼叫（只有總管理金鑰）對 w4 與 w3 一樣：錯金鑰／沒金鑰／主管金鑰 → unauthorized，帶門市範圍 → scope_forbidden，都不讀分頁。
 *   3. 內容：w4 回應＝w3 回應＋主檔每列一個 health_dep 鍵（排在最後，其他欄位與順序相同）；主檔沒有 health_dep 欄時 w4 與 w3 只差版本字串；值原樣不轉型。
 *   4. 白名單常數：W4＝W3＋master.health_dep、W3 與改版前相同。
 *   5. 唯讀：分頁、屬性、觸發器前後相同；寫入 0 次。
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
if (!BASE || git(['show', BASE + ':apps-script/Payroll.gs']).indexOf('PAY_SHADOW_W4_') >= 0) BASE = '7d8022329330b3b3ad8c1eee7b3fb7e0729b64eb';   // 合併後 merge-base＝自己 → 用 w4 之前的固定版（w3 已上線的 main）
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

const ask = (w, ver, extra) => w.post(Object.assign({ action: 'payroll_shadow_export', admin_key: ADMIN, ym: '2026-11', whitelist_version: ver }, extra || {}));
/* 主檔加 health_dep 欄（表頭最後一欄，正式主檔第一次有人填才建的樣子）：每人一個值 */
function withHdep(vals) {
  return (s) => {
    const m = s[PS.N.master];
    m[0].push('health_dep');
    for (let i = 1; i < m.length; i++) m[i].push(vals[i - 1] === undefined ? '' : vals[i - 1]);
  };
}

console.log('══ 1) 舊版請求與改版前（' + BASE.slice(0, 7) + '）逐位元組相同 ══');
{
  const mk = (ver, ym, extra) => Object.assign({ action: 'payroll_shadow_export', admin_key: ADMIN, ym: ym || '2026-11', whitelist_version: ver }, extra || {});
  const reqs = [
    ['w1 匯出', mk('w1')], ['w2 匯出 2026-11', mk('w2')], ['w2 匯出 2026-10', mk('w2', '2026-10')],
    ['w3 匯出 2026-11', mk('w3')], ['w3 匯出 2026-10', mk('w3', '2026-10')], ['w3 匯出 2026-09', mk('w3', '2026-09')],
    ['w3 錯金鑰', mk('w3', '2026-11', { admin_key: 'WRONG' })], ['w3 壞月份', mk('w3', '2026-13')], ['w3 太早月份', mk('w3', '2026-06')],
    ['w2 錯金鑰', mk('w2', '2026-11', { admin_key: 'WRONG' })], ['不認得的版本 w7', mk('w7')], ['沒帶版本', mk('')],
    ['payroll_get', { action: 'payroll_get', admin_key: ADMIN, ym: '2026-11' }],
    ['payroll_calc 試算（dry_run）', { action: 'payroll_calc', admin_key: ADMIN, ym: '2026-11', store: 'SSLGF', dry_run: true }],
    ['payroll_month', { action: 'payroll_month', admin_key: ADMIN, ym: '2026-10', store: 'SSLGF' }],
  ];
  for (const [shape, mut] of [['主檔沒有 health_dep 欄', undefined], ['主檔有 health_dep 欄（有人填眷屬）', withHdep([2, '', 3])]]) {
    for (const [lab, body] of reqs) {
      const a = world(baseSheets(mut), OLD), b = world(baseSheets(mut));
      let ra, rb;
      try { ra = a.post(body); } catch (e) { ra = { threw: String(e && e.message) }; }
      try { rb = b.post(body); } catch (e) { rb = { threw: String(e && e.message) }; }
      chk('  [' + shape + '] ' + lab + '：回應逐字相同', JSON.stringify(rb) === JSON.stringify(ra), true);
      if (!/錯金鑰|壞月份|太早|w7|沒帶版本/.test(lab)) chk('  [' + shape + '] ' + lab + '：是成功的回應（比的是有內容的東西）', [rb && rb.ok, JSON.stringify(rb).length > 200], [true, true]);
      chk('  [' + shape + '] ' + lab + '：跑完後分頁、屬性、觸發器、寫入紀錄逐字相同', [snapOf(b) === snapOf(a), JSON.stringify(b.writes) === JSON.stringify(a.writes)], [true, true]);
    }
  }
  const a = world(baseSheets(), OLD), b = world(baseSheets());
  chk('  w1／w2／w3 白名單常數與改版前相同', ['PAY_SHADOW_W1_', 'PAY_SHADOW_W2_', 'PAY_SHADOW_W3_', 'PAY_SHADOW_PROPS_', 'PAY_SHADOW_W3_READ_', 'PAY_SHADOW_TABLES_'].map((n) => b.F('JSON.stringify(' + n + ')') === a.F('JSON.stringify(' + n + ')')), [true, true, true, true, true, true]);
  const nowLines = new Set(require('./helpers/strip-attach-owner')(GS).split('\n'));   // 只算一次：放在下面的 filter 裡會對舊版上萬行每行重做 strip＋split（約 5 分鐘）
  chk('  payroll_shadow_export 之外的程式只差白名單／分派那幾行（Payroll.gs 刪除行＝4 行，逐一列）',
    OLD.P.split('\n').filter((l) => !nowLines.has(l)).map((l) => l.trim().slice(0, 60)),
    ['const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_, w3: PAY_SHADOW_W3_ };'.slice(0, 60), 'function payShadowExportW3_(ym, curYm) {', 'const wl = PAY_SHADOW_W3_;', "return { ok: true, format: PAY_SHADOW_FORMAT_, whitelist_version: 'w3', ym: ym,".slice(0, 60)]);
  chk('  helpers/strip-shadow-w4 把本版拿回改版前逐位元組相同（別支舊基準比對測試靠它）；改版前本來就沒有 w4＝原樣', [require('./helpers/strip-shadow-w4')(GS) === OLD.P, require('./helpers/strip-shadow-w4')(OLD.P) === OLD.P], [true, true]);
  chk('  Code.gs、DutyFeed.gs 與改版前逐字相同', [require('./helpers/strip-leave-allow-cache')(require('./helpers/strip-precheck-timing')(require('./helpers/strip-fx1223-clk1')(require('./helpers/strip-hol-free')(require('./helpers/strip-extra-points')(C))))) === OLD.C, require('./helpers/strip-hol-free')(DF) === OLD.DF], [true, true]);   // 2026-12-13 白名單外假別答案暫存（PR 338）動了 Code.gs：先換回舊寫法再比；2026-12-23 CLK-1（B1、F4）同樣先換回（strip-fx1223-clk1）
}

console.log('══ 2) 誰能呼叫（w4 與 w3 一樣）══');
{
  const cls = (r) => (r && r.ok ? 'ok' : String(r && r.error));
  for (const ver of ['w3', 'w4']) {
    for (const [lab, b, want] of [['總管理金鑰', {}, 'ok'], ['錯金鑰', { admin_key: 'WRONG' }, 'unauthorized'], ['沒有金鑰', { admin_key: undefined }, 'unauthorized'],
      ['主管金鑰', { admin_key: undefined, mgr_key: 'MGR' }, 'unauthorized'], ['總管理金鑰＋門市範圍', { scope: ['SSLGF'] }, 'scope_forbidden'],
      ['錯金鑰＋壞月份', { admin_key: 'WRONG', ym: 'x' }, 'unauthorized'], ['壞月份', { ym: '2026-12' }, 'bad_ym']]) {
      const w = world(baseSheets());
      const before = snapOf(w);
      const r = ask(w, ver, b);
      chk('  ' + ver + ' ' + lab + ' → ' + want, cls(r), want);
      if (want !== 'ok') chk('    拒絕：沒有 tables、沒讀分頁、沒讀屬性、沒寫入、資料不變', ['tables' in r, w.reads, w.propCalls, w.writes, snapOf(w) === before], [false, 0, [], [], true]);
    }
  }
  const w = world(baseSheets());
  chk('  w4 錯金鑰回應逐字＝{ok:false,error:unauthorized}', ask(w, 'w4', { admin_key: 'WRONG' }), { ok: false, error: 'unauthorized' });
  // 權限相關的程式碼段與改版前相同
  const fnSrc = (src, name) => { const i = src.indexOf('function ' + name + '('); return src.slice(i, src.indexOf('\n}\n', i)); };
  const hs = fnSrc(require('./helpers/strip-custom-carry')(GS), 'handlePayrollShadowExport').split('\n'), ho = fnSrc(OLD.P, 'handlePayrollShadowExport').split('\n');
  chk('  handlePayrollShadowExport 本體只多 w4、w5 兩行分流（w5＝2026-12-17 加；w6 那行先由 strip-custom-carry 拿掉），其餘一個字沒動', [hs.filter((l) => ho.indexOf(l) < 0).map((l) => l.trim().slice(0, 50)), ho.filter((l) => hs.indexOf(l) < 0)],
    [["if (ver === 'w4') return payShadowExportW3_(ym, curYm, 'w4');   // w4＝".slice(0, 50), "if (ver === 'w5') return payShadowExportW3_(ym, curYm, 'w5');   // w5＝".slice(0, 50)], []]);
  chk('  checkAdmin 的呼叫在版本檢查之前（第一行）', hs[1].trim(), "if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };");
}

console.log('══ 3) 內容：w4＝w3＋health_dep ══');
{
  const WL3 = JSON.parse(world(baseSheets()).F('JSON.stringify(PAY_SHADOW_W3_)')), WL4 = JSON.parse(world(baseSheets()).F('JSON.stringify(PAY_SHADOW_W4_)'));
  const diffKeys = Object.keys(WL4).filter((t) => JSON.stringify(WL4[t]) !== JSON.stringify(WL3[t]));
  chk('  白名單：W4 與 W3 只有 master 不同、分頁順序相同', [diffKeys, Object.keys(WL4)], [['master'], Object.keys(WL3)]);
  chk('  W4.master＝W3.master＋health_dep（最後）', JSON.stringify(WL4.master), JSON.stringify(WL3.master.concat(['health_dep'])));
  const odd = [2, '', '0.0', '-0', 4, '１', ' 1 '];
  for (const [lab, vals] of [['有填眷屬 2、空白、3', [2, '', 3]], ['怪值原樣（0.0、-0 字串、4、全形１）', ['0.0', '-0', 4]], ['全形與空白字串', ['１', ' 1 ', '']]]) {
    const R3 = ask(world(baseSheets(withHdep(vals))), 'w3'), R4 = ask(world(baseSheets(withHdep(vals))), 'w4');
    chk('  [' + lab + '] w4 成功、版本 w4', [R4.ok, R4.whitelist_version, R4.format], [true, 'w4', 'payshadow-v1']);
    chk('  [' + lab + '] w3 回應沒有 health_dep（主檔有這欄也不出）', JSON.stringify(R3).indexOf('health_dep'), -1);
    chk('  [' + lab + '] w4 主檔每列有 health_dep、值照抄（不轉型）', R4.tables.master.map((m) => m.health_dep), vals.concat(['', '', ''].slice(vals.length - 0)).slice(0, 3));
    chk('  [' + lab + '] health_dep 排在每列最後一個鍵', R4.tables.master.map((m) => Object.keys(m).pop()), ['health_dep', 'health_dep', 'health_dep']);
    const strip = JSON.parse(JSON.stringify(R4));
    strip.tables.master.forEach((m) => { delete m.health_dep; });
    strip.whitelist_version = 'w3';
    chk('  [' + lab + '] w4 拿掉 health_dep、版本改回 w3 後，與 w3 回應逐字相同（其餘欄位、順序、counts、flags 全同）', JSON.stringify(strip) === JSON.stringify(R3), true);
    chk('  [' + lab + '] 假敏感值沒出現', SECRET_RE.test(JSON.stringify(R4)), false);
  }
  {
    const R3 = ask(world(baseSheets()), 'w3'), R4 = ask(world(baseSheets()), 'w4');
    const x = JSON.parse(JSON.stringify(R4)); x.whitelist_version = 'w3';
    chk('  主檔沒有 health_dep 欄：w4 與 w3 只差版本字串（不放這個鍵）', [JSON.stringify(x) === JSON.stringify(R3), JSON.stringify(R4).indexOf('health_dep')], [true, -1]);
  }
  {
    const R4 = ask(world(baseSheets(withHdep([1, 2, 3]))), 'w4', { ym: '2026-10' });
    chk('  其他月份（2026-10）也一樣：主檔每列帶 health_dep', [R4.ok, R4.tables.master.map((m) => m.health_dep)], [true, [1, 2, 3]]);
    const w = world(baseSheets(withHdep([1, 2, 3])));
    ask(w, 'w4');
    chk('  w4 唯讀：沒寫入、沒建觸發器、屬性與分頁不變', [w.writes, snapOf(w) === snapOf(world(baseSheets(withHdep([1, 2, 3]))))], [[], true]);
    chk('  w4 不用 getProperties、只讀白名單屬性', w.propCalls.filter((c) => /PNL_KEY|PAY_DIR_LIST|SOME_PROP|getAll/.test(c)), []);
  }
}

console.log('══ 4) 金額不動：主檔有 health_dep 時，改版前後 payroll_calc 結果逐字相同 ══');
{
  for (const [lab, vals] of [['眷屬 2、0、3', [2, 0, 3]], ['全空白', []]]) {
    const a = world(baseSheets(withHdep(vals)), OLD), b = world(baseSheets(withHdep(vals)));
    const body = { action: 'payroll_calc', admin_key: ADMIN, ym: '2026-11', store: 'SSLGF', dry_run: true };
    const ra = a.post(body), rb = b.post(body);
    chk('  ' + lab + '：payroll_calc 逐字相同（有結果）', [JSON.stringify(ra) === JSON.stringify(rb), ra.ok === true || ra.error === undefined], [true, true]);
    chk('  ' + lab + '：payHealthDed_ 函式本體與改版前逐字相同', b.F('String(payHealthDed_)') === a.F('String(payHealthDed_)') && b.F('String(payCalcOne)') === a.F('String(payCalcOne)'), true);
  }
}

console.log('\n── 小計：相符 ' + pass + '、不符 ' + fail + ' ──');
console.log((fail ? '❌' : '✅') + ' payroll-shadow-export-w4：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
