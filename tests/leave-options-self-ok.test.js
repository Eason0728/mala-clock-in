/* payroll_leave_options 的本人確認 self_ok（2026-12-30，營運系統補休明細「看得到自己那一列」）。全部假名。
 * 只認營運伺服器的服務金鑰（svcKey＝指令碼屬性 ATT_ALERT_SVC_KEY，payCompSvcOk_）；主管金鑰、管理金鑰自己帶 self_check＝當作沒帶（2026-12-30 第三輪審查擋項一）。
 * 規則：這家店在職主檔這個工號只有一列、姓名就是他、全部門市在職主檔沒有第二個同名 → 多回 self_ok:true；其他情況（含沒帶 self_check）回應一字不差。 */
const fs = require('fs'), vm = require('vm'), path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
function load(src) {
  const sb = { console, SpreadsheetApp: {}, Utilities: {}, Logger: { log() {} }, PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => { if (sb.PROP === 'throw') throw new Error('讀不到'); return k === 'ATT_ALERT_SVC_KEY' ? sb.PROP : k === 'PAY_HOL_SVC_KEY' ? 'HOL' : null; } }) }, LockService: {}, DB: null, PROP: 'SVC' };
  vm.createContext(sb); vm.runInContext(src, sb);
  vm.runInContext(`
    checkAdmin = function(b){ return b.admin_key === 'K'; };
    payRead = function(k){ return DB[k] || []; };
    payClockRead = function(st, k){ return k === 'managers' ? [{ key:'MK', active:'true' }] : k === 'requests' && st === 'HQ' ? (DB.requests || []) : []; };
    payHasClock = function(){ return true; };
    normCellDate = function(v){ return String(v || ''); };
    payConfig = function(){ return { daily_hours:8 }; };
    nowTaipeiIso = function(){ return '2026-11-13T10:00:00+08:00'; };
  `, sb);
  return (db, b, prop) => { sb.DB = db; sb.PROP = prop === undefined ? 'SVC' : prop; return JSON.stringify(vm.runInContext('handlePayrollLeaveOptions', sb)(b)); };
}
const now = load(fs.readFileSync(ROOT + '/apps-script/Payroll.gs', 'utf8'));
const M = (emp_id, name, store, x) => Object.assign({ emp_id, name, store, active: 'true', is_full_time: 'true', hire_date: '' }, x || {});
const base = () => ({ master: [M('HQ-01', '總部乙', 'HQ'), M('HQ-02', '總部丙', 'HQ'), M('HQ-01', '金山丁', 'MZTJS')], run: [],
  leave_event: [{ emp_id: 'HQ-01', store: 'HQ', code: 'marriage', event_date: '2026-10-15' }],
  requests: [{ name: '總部乙', kind: 'ot', status: 'approved', date: '2026-11-05', hours: 3 }] });
const B = (sc, x) => Object.assign({ store: 'HQ', mgr_key: 'MK', ym: '2026-11' }, sc === undefined ? {} : { self_check: sc, svcKey: 'SVC' }, x || {});
const ME = { emp_id: 'HQ-01', name: '總部乙' };
let p = 0, f = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? p++ : f++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : ': ' + JSON.stringify(got) + ' ← 應為 ' + JSON.stringify(want))); };
/** 確認得了：只在最後多一欄 self_ok:true；確認不了：跟沒帶 self_check 一字不差 */
const yes = (n, db, sc) => chk('認得 ' + n, now(db, B(sc)), now(db, B()).replace(/}$/, ',"self_ok":true}'));
const no = (n, db, sc) => chk('不認 ' + n, now(db, B(sc)), now(db, B()));
const alt = (fn) => { const d = base(); fn(d.master, d); return d; };

chk('對照：沒帶 self_check 沒有 self_ok、本人補休 3 小時', [now(base(), B()).includes('self_ok'), JSON.parse(now(base(), B())).quotas['HQ-01'].comp.ot_h], [false, 3]);
yes('主案：工號、姓名都對', base(), ME);
yes('姓名只差空白（半形、全形），同仁名單對主檔同一支', alt((m) => { m[0].name = '總部　乙 '; }), { emp_id: 'HQ-01', name: ' 總 部乙' });
yes('active 是布林 true', alt((m) => { m[0].active = true; }), ME);
yes('同名的那位已停用（自己以前在別店的舊主檔）', alt((m) => { m.push(M('J09', '總部乙', 'MZTJS', { active: 'false' })); }), ME);
yes('同店同工號的舊列已停用', alt((m) => { m.push(M('HQ-01', '前任', 'HQ', { active: 'false' })); }), ME);
no('姓名不同（主檔那筆是別人的）', alt((m) => { m[0].name = '打卡甲'; }), ME);
no('同店同工號兩列', alt((m) => { m.push(M('HQ-01', '別人', 'HQ')); }), ME);
no('同店同工號兩列（一列前後有空白）', alt((m) => { m.push(M(' HQ-01 ', '別人', 'HQ')); }), ME);
no('別店在職主檔有同名', alt((m) => { m.push(M('J09', '總部乙', 'MZTJS')); }), ME);
no('別店同名只差空白', alt((m) => { m.push(M('J09', '總部 乙', 'MZTJS')); }), ME);
no('同店同名不同工號', alt((m) => { m.push(M('HQ-07', '總部乙', 'HQ')); }), ME);
no('主檔停用', alt((m) => { m[0].active = 'false'; }), ME);
no('主檔 active 空白', alt((m) => { m[0].active = ''; }), ME);
no('這家店主檔沒有這個工號（只在別店）', alt((m) => { m.splice(0, 1); }), { emp_id: 'HQ-01', name: '金山丁' });
no('主檔姓名空白', alt((m) => { m[0].name = ''; }), ME);
no('主檔是空的', { master: [] }, ME);
no('全形英數不當成同一個名字', alt((m) => { m[0].name = 'Ａ乙'; }), { emp_id: 'HQ-01', name: 'A乙' });
no('工號前後有空白（跟主檔不是一字不差）', base(), { emp_id: ' HQ-01', name: '總部乙' });
yes('主檔工號是數字儲存格', alt((m) => { m[0].emp_id = 7; }), { emp_id: '7', name: '總部乙' });
no('工號 007 對到 7：quotas 的鍵不同，不認', alt((m) => { m[0].emp_id = 7; }), { emp_id: '007', name: '總部乙' });
no('7 與 007 兩列', alt((m) => { m[0].emp_id = 7; m.push(M('007', '別人', 'HQ')); }), { emp_id: '7', name: '總部乙' });
for (const bad of [null, true, false, 1, 0, '', 'HQ-01', [], ['HQ-01', '總部乙'], {}, { emp_id: 'HQ-01' }, { name: '總部乙' }, { emp_id: '', name: '總部乙' }, { emp_id: ' ', name: '總部乙' }, { emp_id: 'HQ-01', name: '' },
  { emp_id: 'HQ-01', name: ' 　' }, { emp_id: ['HQ-01'], name: '總部乙' }, { emp_id: 'HQ-01', name: ['總部乙'] }, { emp_id: 'HQ-01', name: { toString: 1 } }, { emp_id: null, name: null }, { emp_id: 'HQ-01', name: true }, { emp_id: '__proto__', name: 'constructor' }])
  no('欄位型別不對 ' + JSON.stringify(bad), base(), bad);
// ── 只認營運伺服器：其他憑證帶 self_check（姓名對、不對都試）＝跟沒帶一字不差 ──
const plain = now(base(), B());
for (const [who, x, prop] of [
  ['一般主管金鑰、沒帶 svcKey', { svcKey: undefined }], ['主管金鑰＋亂填 svcKey', { svcKey: 'X' }], ['svcKey 空字串', { svcKey: '' }], ['svcKey 填主管金鑰', { svcKey: 'MK' }], ['svcKey 填節日表那把', { svcKey: 'HOL' }],
  ['svcKey 是陣列', { svcKey: ['SVC'] }], ['svcKey 是 true', { svcKey: true }], ['欄位名寫成 svc_key', { svcKey: undefined, svc_key: 'SVC' }], ['總管理金鑰、沒帶 svcKey', { svcKey: undefined, admin_key: 'K' }],
  ['屬性沒設＋svcKey 空字串', { svcKey: '' }, ''], ['屬性沒設＋svcKey "null"', { svcKey: 'null' }, null], ['屬性讀不到', {}, 'throw']])
  for (const sc of [ME, { emp_id: 'HQ-02', name: '總部丙' }, { emp_id: 'HQ-02', name: '另一位' }])
    chk('不是營運伺服器：' + who + '，問 ' + sc.name, now(base(), B(sc, x), prop), plain);
chk('只有 svcKey、沒有主管金鑰：照舊 unauthorized', now(base(), B(ME, { mgr_key: undefined })), '{"ok":false,"error":"unauthorized"}');
chk('帶 svcKey、沒帶 self_check：跟沒帶一字不差', now(base(), B(undefined, { svcKey: 'SVC' })), plain);
chk('已接受（主管 2026-12-30）：兩個人同名又同工號、只有一人有在職主檔 → 薪資端分不出來，回 self_ok', JSON.parse(now(base(), B(ME))).self_ok, true);
chk('金鑰不對：帶了 self_check 也是 unauthorized', now(base(), B(ME, { mgr_key: 'X' })), '{"ok":false,"error":"unauthorized"}');
chk('lock_only 不受影響', now(base(), B(ME, { lock_only: true })), now(base(), B(undefined, { lock_only: true })));
chk('回應不含任何姓名', /總部乙|總部丙|金山丁/.test(now(base(), B(ME))), false);

// 跟改之前逐位元組相同（基準固定＝併入的主線 4c13a8d，2026-12-30 重併，含 #389 自訂加扣沿用）：沒帶 self_check、以及舊版收到 self_check 不理它
let old = null;
try { const OLD = execFileSync('git', ['show', '4c13a8d:apps-script/Payroll.gs'],{ cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
  chk('拿掉本人確認三處 ＝ 改之前的 Payroll.gs 逐位元組相同（沒動到任何計算）', require('./helpers/strip-self-ok')(require('./helpers/strip-overload-trip')(require('./helpers/strip-pt-annual-2027')(require('./helpers/strip-punch-syscap')(require('./helpers/strip-dup-empid')(fs.readFileSync(ROOT + '/apps-script/Payroll.gs', 'utf8')))))) === OLD, true);
  old = load(OLD); } catch (e) { console.log('（沒有 4c13a8d 可比，略過新舊對照）'); }
if (old) {
  for (const [n, db] of [['一般', base()], ['空主檔', { master: [] }], ['同號兩列', alt((m) => { m.push(M('HQ-01', '別人', 'HQ')); })], ['已鎖月', alt((m, d) => { d.run = [{ ym: '2026-11', store: 'HQ', status: 'final' }]; })]])
    chk('新舊相同（沒帶 self_check）：' + n, now(db, B()), old(db, B())),
    chk('新舊相同（一般主管金鑰帶 self_check）：' + n, now(db, B(ME, { svcKey: undefined })), old(db, B(ME, { svcKey: undefined })));
  chk('舊版收到 self_check：回應跟沒帶一樣、沒有 self_ok', old(base(), B(ME)), old(base(), B()));
}
console.log(`\n${p} 通過，${f} 失敗`);
if (f) process.exit(1);
