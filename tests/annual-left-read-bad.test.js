/* payroll_annual_left 讀請假分頁失敗要帶 read_bad（2026-12-31）：原本照樣回 ok、已用當 0，
 * 「剩餘特休總覽」會把「讀不到」顯示成「沒請過」。真的 payClockRead／payAnnualInfo ＋假的打卡試算表。
 * 驗：讀得到不帶欄位；讀失敗帶 read_bad，其餘欄位跟「沒有請假紀錄」完全相同。 */
const fs = require('fs'), vm = require('vm');
const src = f => fs.readFileSync(require('path').join(__dirname, '..', 'apps-script', f), 'utf8');

const sb = { console, SpreadsheetApp: {}, Utilities: {}, Logger: { log() {} }, PropertiesService: {}, LockService: {} };
vm.createContext(sb); vm.runInContext(src('Code.gs'), sb); vm.runInContext(src('Payroll.gs'), sb);
vm.runInContext(`
  __FAIL = false; __LEAVE = [];
  checkAdmin = function(){ return true; };
  payRead = function(kind){ return kind === 'master' ? [
    { emp_id:'E01', store:'SSLGF', name:'甲', is_full_time:'true', active:'true', hire_date:'2024-03-01' },
    { emp_id:'E02', store:'SSLGF', name:'乙', is_full_time:'true', active:'true', hire_date:'2025-05-01' } ] : []; };
  payClockSS = function(){
    if (__FAIL) throw new Error('開不起來');
    return { getSheetByName: function(){ return {}; } }; };
  readSheetAsObjects = function(){ return { rows: __LEAVE }; };
`, sb);
const run = code => JSON.parse(vm.runInContext('JSON.stringify(' + code + ')', sb));
// 每次重設快取與失敗紀錄＝Apps Script 的一次新執行
const api = (fail, leave) => {
  vm.runInContext('__FAIL = ' + fail + '; __LEAVE = ' + JSON.stringify(leave) + '; PAY_CLOCK_CACHE = {}; PAY_SF_READ_BAD = {};', sb);
  return run(`handlePayrollAnnualLeft({ admin_key:'X', store:'SSLGF', ym:'2026-12' })`);
};

let p = 0, f = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? p++ : f++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want))); };

const good = api(false, [{ '姓名':'甲', '假別':'特休', '日期':'2026-04-10', '時數':8 }]);
chk('讀得到：回應欄位照舊（沒有 read_bad）', Object.keys(good), ['ok', 'store', 'ym', 'annual']);
chk('讀得到：甲已用 8H', good.annual.E01.used_h, 8);
const empty = api(false, []);
chk('真的沒請過：沒有 read_bad', 'read_bad' in empty, false);
const bad = api(true, []);
chk('讀失敗：帶 read_bad', bad.read_bad, ['clockerr|SSLGF|leave']);
delete bad.read_bad;
chk('讀失敗：其餘欄位照舊（照樣 ok、已用當 0）', bad, empty);

/* ── 權限（2027-01-01 外部審查）：read_bad 不可讓只有本店主管金鑰的人看出是哪一家別店讀失敗。
 * 真的 checkAdmin／payLeaveAuth_／payClockRead／payAnnualInfo；全部假店碼假名。員工現在在 ZZAA，歷史在 ZZBB、ZZCC。 */
const sc = { console, SpreadsheetApp: {}, Utilities: {}, Logger: { log() {} }, PropertiesService: {}, LockService: {} };
vm.createContext(sc); vm.runInContext(src('Code.gs'), sc); vm.runInContext(src('Payroll.gs'), sc);
vm.runInContext(`
  CONFIG.ADMIN_KEY = 'FAKE-ADMIN';
  var __CODES = [], __FAIL = {};   // __FAIL['店|分頁']＝讀那張丟例外；__FAIL['店']＝整本開不起來
  var __mgr = function(key, active){ return { key: key, name: '假主管', active: active || 'true' }; };
  var __MGRS = {};
  payRead = function(kind){
    if (kind === 'master') return [{ emp_id:'FAKE01', store:'ZZAA', name:'假同仁', is_full_time:'true', active:'true', hire_date:'2024-03-01' }];
    if (kind === 'store') return __CODES.map(function(c){ return { code: c, name: '假店', clock_ss_id: 'ss-' + c, active: 'true' }; });
    if (kind === 'run') return __CODES.slice(1).map(function(c){ return { emp_id:'FAKE01', store: c, ym:'2026-03' }; });
    return [];
  };
  payClockSS = function(st){
    if (__FAIL[st]) throw new Error('門市 ' + st + ' 的打卡試算表開不起來');
    return { getSheetByName: function(name){ return { st: st, sheet: name }; } };
  };
  readSheetAsObjects = function(sh){
    if (__FAIL[sh.st + '|' + sh.sheet]) throw new Error('讀不到');
    return { rows: sh.sheet === 'managers' ? (__MGRS[sh.st] || []) : [] };
  };
`, sc);
const NL = 'ZZ\nDD';   // 店碼夾換行：也要認得出是讀取失敗
// 一次呼叫＝一次新執行。fail：要讀失敗的 '店|分頁' 或 '店'；extra：各店主管名單覆寫
const ask = (who, store, fail, extra, codes) => {
  const mgrs = Object.assign({ ZZAA: [{ key: 'KEY-A', active: 'true' }], ZZBB: [{ key: 'KEY-B', active: 'true' }],
    ZZCC: [{ key: 'KEY-C', active: 'true' }] }, extra || {});
  sc.__in = JSON.stringify({ codes: codes || ['ZZAA', 'ZZBB', 'ZZCC'], mgrs, fail: fail.reduce((o, k) => (o[k] = true, o), {}),
    body: Object.assign({ store, ym: '2026-12' }, who === 'admin' ? { admin_key: 'FAKE-ADMIN' } : { mgr_key: who }) });
  vm.runInContext('var __x = JSON.parse(__in); __CODES = __x.codes; __MGRS = __x.mgrs; __FAIL = __x.fail; PAY_CLOCK_CACHE = {}; PAY_CLOCK_MISSING = {}; PAY_SF_READ_BAD = {};', sc);
  return JSON.parse(vm.runInContext('JSON.stringify(handlePayrollAnnualLeft(__x.body))', sc));
};
const B = 'clockerr|ZZBB|leave', A = 'clockerr|ZZAA|leave', MASK = 'clockerr|*|leave';

const base = ask('KEY-A', 'ZZAA', []);
chk('A 主管查 A、都讀得到：沒有 read_bad', [base.ok, Object.keys(base)], [true, ['ok', 'store', 'ym', 'annual']]);
chk('A 主管直接查 B：擋', ask('KEY-A', 'ZZBB', []).error, 'unauthorized');
const hid = ask('KEY-A', 'ZZAA', ['ZZBB|leave']);
chk('歷任店 B 讀失敗、A 主管：只給不含店碼的記號', hid.read_bad, [MASK]);
chk('整個回應不含 B 的店碼', JSON.stringify(hid).indexOf('ZZBB'), -1);
chk('管理金鑰：含 B 明細', ask('admin', 'ZZAA', ['ZZBB|leave']).read_bad, [B]);
chk('A 自己讀失敗、A 主管：看得到 A 明細', ask('KEY-A', 'ZZAA', ['ZZAA|leave']).read_bad, [A]);
chk('A、B、C 都失敗、A 主管：A 明細＋一筆記號（不透露幾家）', ask('KEY-A', 'ZZAA', ['ZZAA|leave', 'ZZBB|leave', 'ZZCC|leave']).read_bad, [A, MASK]);
chk('同一把金鑰在 B 也是主管（本來就查得到 B）：給 B 明細',
  ask('KEY-A', 'ZZAA', ['ZZBB|leave'], { ZZBB: [{ key: 'KEY-A', active: 'true' }] }).read_bad, [B]);
chk('在 B 已停用：不給 B 店碼',
  ask('KEY-A', 'ZZAA', ['ZZBB|leave'], { ZZBB: [{ key: 'KEY-A', active: 'false' }] }).read_bad, [MASK]);
const gone = ask('KEY-A', 'ZZAA', ['ZZBB']);
chk('B 整本開不起來（連主管名單都讀不到）：照樣 ok、只給記號', [gone.ok, gone.read_bad], [true, [MASK]]);
const nlCodes = ['ZZAA', NL];
chk('店碼夾換行、A 主管：仍帶記號', ask('KEY-A', 'ZZAA', [NL + '|leave'], {}, nlCodes).read_bad, [MASK]);
chk('店碼夾換行、管理金鑰：仍帶明細', ask('admin', 'ZZAA', [NL + '|leave'], {}, nlCodes).read_bad, ['clockerr|' + NL + '|leave']);

/* 薪資頁：只看 read_bad 非空、不解析內容 → 不含店碼的記號照樣整單位丟掉 */
const html = fs.readFileSync(require('path').join(__dirname, '..', 'payroll.html'), 'utf8');
const fn = html.slice(html.indexOf('function alUnitRows('), html.indexOf('async function alFetch('));
const alUnitRows = vm.runInNewContext('(' + fn.trim() + ')');
const master = { ok: true, store: 'ZZAA', master: [] };
chk('薪資頁：沒有 read_bad → 照常產列', alUnitRows('ZZAA', base, master, '2026-12-30'), []);
chk('薪資頁：收到不含店碼的記號 → 整單位丟掉', alUnitRows('ZZAA', hid, master, '2026-12-30'), null);

console.log(f ? `\n❌ ${f} 項失敗（通過 ${p}）` : `\n✅ 特休讀取失敗旗標正確 (${p}/${p})`);
process.exit(f ? 1 : 0);
