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

console.log(f ? `\n❌ ${f} 項失敗（通過 ${p}）` : `\n✅ 特休讀取失敗旗標正確 (${p}/${p})`);
process.exit(f ? 1 : 0);
