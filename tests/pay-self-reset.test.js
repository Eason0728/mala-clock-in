/**
 * G2「同一請求只開一次薪資試算表」的防線（薪資頁加速第一包，2026-12-02 驗收員補）：
 * paySelfResetWrap_(PAYROLL_HANDLERS) 讓每個動作開始時忘掉上一個動作開過的試算表（PAY_SELF_SS_）。
 * 正式環境每次執行全域變數本來就重來；這支守的是「掛載那一行還在、而且真的包在動作入口上」——
 * 其他測試都在每步之間手動 PAY_SELF_SS_ = null，拿掉掛載行也照樣綠，所以這裡刻意**不**手動重置 PAY_SELF_SS_。
 *
 * 做法：經 PAYROLL_HANDLERS（payScopeWrap_／paySelfResetWrap_／payTmWrap_ 都包過的入口）連續呼叫兩個動作，
 * 兩次之間把 getSS() 換成另一份試算表、只清讀取快取（PAY_READ_CACHE 等，不是這條防線的事），斷言：
 *   ① 第二個動作有重新呼叫 getSS()（開檔次數增加），② 讀到的是新那份的主檔，③ 換成別的動作也一樣。
 * 變異驗證：PAY_SELF_RESET_GS＝拿掉掛載行的暫存複本 → 這支要紅。全部虛構資料。
 * 用法：node tests/pay-self-reset.test.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const GS_PATH = process.env.PAY_SELF_RESET_GS || path.join(ROOT, 'apps-script', 'Payroll.gs');
const { createSpreadsheet } = require('./helpers/sheets-like');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + g + '\n   應為 ' + w); }
};

const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
const P = fs.readFileSync(GS_PATH, 'utf8');
if (!/function paySelfSS_\(/.test(P)) { console.log('（這版 Payroll.gs 沒有 paySelfSS_＝沒有 G2，這支不適用）'); process.exit(0); }

const COLS = ['emp_id', 'name', 'is_full_time', 'wage', 'base', 'ot_rate', 'skill_allow', 'night_allow', 'mgr_allow', 'editor_allow', 'attend_cap', 'labor_ins', 'health_ins', 'group_ins',
  'pension', 'dormitory', 'hire_date', 'leave_date', 'active', 'updated_at', 'meal_allow', 'store', 'gap_rate', 'co_labor', 'co_health', 'co_pension', 'yearend_months'];
const row = (id, name) => [id, name, 'true', 0, 30000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '2020-01-01', '', 'true', '', 0, 'SSLGF', 0, 0, 0, 0, ''];
const mkSS = (id, name) => { const ss = createSpreadsheet({ defaultMaxCols: 27 }); ss.seed('payroll_master', [COLS, row(id, name)]); return ss; };
const SS_A = mkSS('A01', '甲份測試'), SS_B = mkSS('B01', '乙份測試');

const sb = { console: { log() {}, error() {}, warn() {} }, Logger: { log() {} },
  LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {}, getProperties: () => ({}) }) },
  Utilities: { formatDate: (d) => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10) },
  SpreadsheetApp: { flush() {} } };
vm.createContext(sb);
vm.runInContext(C + '\n' + P, sb, { filename: 'gs' });
sb.__CUR = SS_A; sb.__OPEN = 0;
sb.SpreadsheetApp.getActive = () => sb.__CUR; sb.SpreadsheetApp.openById = () => sb.__CUR;
vm.runInContext(`getSS = function () { __OPEN++; return __CUR; };
  CONFIG.ADMIN_KEY = 'k';
  nowTaipeiIso = function () { return '2026-12-02T09:00:00+08:00'; }; currentYmTaipei = function () { return '2026-12'; };`, sb);
const F = (src) => vm.runInContext(src, sb);
const call = (action, body) => JSON.parse(JSON.stringify(F('PAYROLL_HANDLERS')[action](body)));
const names = (r) => (r && Array.isArray(r.master) ? r.master.map((m) => m.name) : r);

eq(typeof F('PAYROLL_HANDLERS').payroll_master_get, 'function', '入口 PAYROLL_HANDLERS.payroll_master_get 存在');
const r1 = call('payroll_master_get', { admin_key: 'k', store: 'SSLGF' });
const open1 = sb.__OPEN;
eq([r1.ok, names(r1)], [true, ['甲份測試']], '第一個動作讀到 A 份主檔');
eq(open1 >= 1, true, '第一個動作有開檔（getSS）');
eq(F('PAY_SELF_SS_') === SS_A, true, '第一個動作結束後 PAY_SELF_SS_ 留著 A 份（下一個動作若不重置就會沿用）');

// 換成另一份試算表；只清讀取快取（不是這條防線管的），PAY_SELF_SS_ 刻意不動
sb.__CUR = SS_B;
F('PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {};');
const r2 = call('payroll_master_get', { admin_key: 'k', store: 'SSLGF' });
eq(sb.__OPEN > open1, true, '第二個動作重新開檔（getSS 次數增加＝開頭已忘掉上一個動作的試算表物件）');
eq([r2.ok, names(r2)], [true, ['乙份測試']], '第二個動作讀到 B 份主檔（沒有沿用上一個動作的 A 份）');
eq(F('PAY_SELF_SS_') === SS_B, true, '第二個動作結束後 PAY_SELF_SS_ 是 B 份');

// 另一個動作接在後面（不同動作也一樣重置）：換回 A，呼叫唯讀動作 payroll_leave_type_get
sb.__CUR = SS_A;
F('PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {};');
const open2 = sb.__OPEN;
const act3 = Object.keys(F('PAYROLL_HANDLERS')).indexOf('payroll_leave_type_get') >= 0 ? 'payroll_leave_type_get' : 'payroll_master_get';
call(act3, { admin_key: 'k', store: 'SSLGF' });
eq([sb.__OPEN > open2, F('PAY_SELF_SS_') === SS_A], [true, true], '換成別的動作（' + act3 + '）開頭也重置、開的是現在那份');

console.log('\n' + (fail ? '❌ ' : '✅ ') + '共用開檔每動作重置：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
