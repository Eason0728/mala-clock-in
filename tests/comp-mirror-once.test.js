/* 補休已用只計一次（2026-11-29，修「鏡像列重複計入補休已用」）
 *
 * 不變式：同一位同仁同一天同一筆請假，不論出現在幾個單位的 leave 分頁、requests、鏡像列，補休已用只計一次；
 *         鏡像列（mirror_src 有值）永不計入。加班（ot_h）的讀法不動。
 * 例外（這次刻意不修，見 2a）：兩個薪酬代號指向同一份打卡表、而且那份表上有本人自己的（非鏡像）列時，那份表的加班與補休
 *         會一起算兩次（改版前就這樣）。只把補休去重、加班照算兩次會讓真的欠補休的人變成不欠（鎖月放過），所以兩邊一起留著，另案連加班一起改。
 *
 * 事情經過（已去識別化：真人換成「甲員」、工號換成 Z01）：總部同仁在央廚打卡，補休單開在央廚（11/18 4H、11/24 4.5H），
 * 總部打卡表有 Mirror.gs 抄過去的鏡像列（mirror_src=CF）；她的歷任薪酬單位有 HQ、CF、MZTHQ（MZTHQ 與 HQ 共用總部打卡表）。
 * 補休帳讀了：央廚 leave（正本）＋總部 leave（HQ 讀一次鏡像）＋總部 leave（MZTHQ 又讀一次同一份）＝3 份 → 補休已用 25.5、餘額 −17。
 * 正確是加班 8.5、補休 8.5、餘額 0。
 *
 * 這支測：
 *  1) 重現夾具：基準版（git 0408b9c＝光復服務中的 薪資.js，COMP_MIRROR_BASE 可換）算出 25.5／−17，這一版 8.5／0，加班兩版都 8.5
 *  2) 鏡像列（央廚正本＋總部鏡像＋央廚申請）、兩個代號同一份表（現況照舊、說明為什麼）、同一天兩家店各請一段（應相加）、leave 與申請取大、
 *     作廢／退回／取消不算、跨月（月帳只算本月、期間帳跨月）、期間帳同一套
 *  3) 鎖月的負數名單（payCompNegatives：handlePayrollFinalize comp_negative 用的那支）：基準有甲員、這一版沒有
 *  4) 沒有鏡像列（含 HQ／MZTHQ／SSLHQ 共用總部表、沒接打卡的代號）：隨機 3000 位同仁 × 月帳／期間帳／payroll_comp_check／payroll_comp_period，
 *     兩版輸出逐位元組相同、讀打卡表的順序逐筆相同；另附對照組證明比對抓得到差異
 * 期望值全部手算寫死。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
const P_NEW = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const BASE = process.env.COMP_MIRROR_BASE || '0408b9c';
const P_OLD = execFileSync('git', ['show', BASE + ':apps-script/Payroll.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });

let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};

/* 假環境：門市表 clock_ss_id 指到「打卡表」（SHEETS 的鍵）；payClockRead 照門市表找表（同正式 payClockSS：預設店留空＝本系統試算表 LOCAL，
   其他店留空＝沒接打卡）。兩個代號填同一個 clock_ss_id＝讀到同一份表。 */
function ctx(P, W) {
  const sb = {
    console, Logger: { log() {} },
    SpreadsheetApp: { flush: () => {}, getActive: () => null, openById: () => null },
    Utilities: { formatDate: (d) => d.toISOString().slice(0, 10), sleep() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'ATT_ALERT_SVC_KEY' ? 'SVC' : null), setProperty() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  };
  vm.createContext(sb);
  vm.runInContext(C + '\n' + P, sb);
  sb.__W = W; sb.__LOG = [];
  vm.runInContext(`
    payClockRead = function (store, sheet) {
      var c = payStore(store), row = (globalThis.__W.DB.store || []).filter(function (s) { return String(s.code) === c; })[0];
      var id = row ? String(row.clock_ss_id || '') : '';
      if (!id && c === PAY_DEFAULT_STORE) id = 'LOCAL';
      globalThis.__LOG.push(c + '|' + sheet);
      if ((globalThis.__W.THROW || []).indexOf(c) >= 0) throw new Error('打卡試算表開不起來（測試）');   // 讀取丟錯（第 5 段回歸測試用）
      if (!id) return [];
      return (((globalThis.__W.SHEETS[id] || {})[sheet]) || []).slice();
    };
    payRead      = function (kind) { return (globalThis.__W.DB[kind] || []).slice(); };
    payStoreList = function () { return (globalThis.__W.DB.store || []).slice(); };
    checkAdmin = function (b) { return b.admin_key === 'ADM'; };
    paySchedIndex_ = function () { return {}; };
    paySchedMonth_ = function (ym, st, emps) { var o = {}; emps.forEach(function (e) { o[e.emp_id] = (globalThis.__W.SCHED || {})[e.emp_id] || {}; }); return o; };
    payHolidayRow = function () { return null; };
    payHolMoved_ = function () { return {}; };
  `, sb);
  return sb;
}
const run = (P, W, expr) => { const sb = ctx(P, W); const out = vm.runInContext(expr, sb); return { out: JSON.parse(JSON.stringify(out)), log: sb.__LOG.slice() }; };
const book = (P, W, ym, emp, st) => run(P, W, `(function(){ var e = payRead('master').filter(function(m){ return String(m.emp_id) === ${JSON.stringify(emp)}; })[0];
  var c = payCompMonthBook(${JSON.stringify(ym)}).forEmp(e, ${JSON.stringify(st)}); return [c.ot_h, c.used_h, c.balance_h]; })()`).out;
const pbook = (P, W, from, to, emp, st) => run(P, W, `(function(){ var e = payRead('master').filter(function(m){ return String(m.emp_id) === ${JSON.stringify(emp)}; })[0];
  var c = payCompPeriodBook(${JSON.stringify(from)}, ${JSON.stringify(to)}).forEmp(e, ${JSON.stringify(st)}); return [c.ot_h, c.used_h, c.balance_h]; })()`).out;

const FT = (o) => Object.assign({ is_full_time: 'true', active: 'true', store: 'SSLGF' }, o);
let rid = 0;
const RQ = (o) => Object.assign({ id: 'r' + (++rid), name: '甲員', kind: 'ot', date: '2026-11-03', hours: 2, status: 'approved' }, o);
const LV = (d, n, t, h, mirror) => Object.assign({ '日期': d, '姓名': n, '假別': t, '時數': h }, mirror ? { mirror_src: mirror } : {});
const STORES = [{ code: 'SSLGF', name: '小辛辣 光復店', clock_ss_id: '' }, { code: 'CF', name: '央廚', clock_ss_id: 'S-CF' },
                { code: 'HQ', name: '總部', clock_ss_id: 'S-HQ' }, { code: 'MZTHQ', name: '墨竹亭品牌辦公室', clock_ss_id: 'S-HQ' },
                { code: 'SSLHQ', name: '小辛辣品牌辦公室', clock_ss_id: 'S-HQ' }, { code: 'MZTGF', name: '墨竹亭 光復店', clock_ss_id: 'S-MZTGF' }];

/* ═══ 1) 重現夾具（去識別化）═══ */
console.log('══ 1) 重現：總部同仁、央廚打卡、總部有鏡像列、歷任 HQ／CF／MZTHQ ══');
const CF_REQ = [RQ({ date: '2026-11-01', hours: 5 }), RQ({ date: '2026-11-01', hours: 3 }), RQ({ date: '2026-11-02', hours: 1.25 }),
  RQ({ date: '2026-11-03', hours: 1.25 }), RQ({ date: '2026-11-04', hours: 2 }), RQ({ date: '2026-11-06', hours: 2 }),
  RQ({ date: '2026-11-08', hours: 9, status: 'cancelled' }),
  RQ({ kind: 'leave', leave_type: '補休', date: '2026-11-18', hours: 4 }), RQ({ kind: 'leave', leave_type: '補休', date: '2026-11-24', hours: 4.5 }),
  RQ({ kind: 'leave', leave_type: '特休假', date: '2026-11-27', hours: 8 }),
  RQ({ kind: 'trip', leave_type: '出差', date: '2026-11-10', hours: 8 })];
const CF_LV = [LV('2026-11-18', '甲員', '補休', 4), LV('2026-11-24', '甲員', '補休', 4.5), LV('2026-11-10', '甲員', '出差', 8)];
const W1 = {
  DB: { master: [FT({ emp_id: 'Z01', name: '甲員', store: 'HQ' })],
        run: [{ ym: '2026-10', emp_id: 'Z01', store: 'CF' }, { ym: '2026-09', emp_id: 'Z01', store: 'MZTHQ' }], input: [], store: STORES },
  SHEETS: { 'S-CF': { requests: CF_REQ, leave: CF_LV },
            'S-HQ': { requests: [], leave: CF_LV.map((l) => Object.assign({}, l, { mirror_src: 'CF' })) } },   // Mirror.gs：同內容＋mirror_src
  SCHED: { Z01: { '2026-11-01': { t: 'H' }, '2026-11-02': { t: 'W' }, '2026-11-03': { t: 'W' }, '2026-11-04': { t: 'W' }, '2026-11-06': { t: 'W' } } },
};
// 手算：加班 11/01 休息日 5＋3＝8 只算前 2；11/02 1.25、11/03 1.25、11/04 2、11/06 2（平日全算）；11/08 取消不算 → 2＋1.25＋1.25＋2＋2＝8.5
//       補休（正本只有央廚）11/18 4、11/24 4.5 → 8.5；剩 0
chk('基準版（' + BASE + '）重現：加班 8.5、補休 25.5、−17', book(P_OLD, W1, '2026-11', 'Z01', 'HQ'), [8.5, 25.5, -17]);
chk('這一版：加班 8.5、補休 8.5、剩 0', book(P_NEW, W1, '2026-11', 'Z01', 'HQ'), [8.5, 8.5, 0]);
chk('期間帳 11/01～11/28 同一套：基準 25.5、這一版 8.5', [pbook(P_OLD, W1, '2026-11-01', '2026-11-28', 'Z01', 'HQ')[1], pbook(P_NEW, W1, '2026-11-01', '2026-11-28', 'Z01', 'HQ')[1]], [25.5, 8.5]);
const neg = (P, W, ym, st) => run(P, W, `payCompNegatives(${JSON.stringify(ym)}, ${JSON.stringify(st)}).map(function(x){ return [x.emp_id, x.balance_h]; })`).out;
chk('鎖月負數名單（handlePayrollFinalize 的 comp_negative 用 payCompNegatives）：基準擋 Z01 −17', neg(P_OLD, W1, '2026-11', 'HQ'), [['Z01', -17]]);
chk('這一版：沒有人，不擋鎖月', neg(P_NEW, W1, '2026-11', 'HQ'), []);
const chkAll = (P, W) => run(P, W, `handlePayrollCompCheck({ admin_key: 'ADM', ym: '2026-11' }).stores.map(function(s){ return s.store + ':' + s.list.map(function(x){ return x.emp_id + '=' + x.balance_h; }).join(','); })`).out;
chk('payroll_comp_check：基準列 HQ:Z01=−17、這一版空', [chkAll(P_OLD, W1), chkAll(P_NEW, W1)], [['HQ:Z01=-17'], []]);
const W1r = JSON.parse(JSON.stringify(W1)); W1r.DB.run = [{ ym: '2026-10', emp_id: 'Z01', store: 'CF' }];   // 只有 HQ、CF（沒有 MZTHQ）
chk('只有 HQ＋CF（兩份）：基準 17、這一版 8.5', [book(P_OLD, W1r, '2026-11', 'Z01', 'HQ')[1], book(P_NEW, W1r, '2026-11', 'Z01', 'HQ')[1]], [17, 8.5]);

/* ═══ 2) 各種情形 ═══ */
console.log('\n══ 2) 鏡像列、同一份表、兩家店各一段、取大、作廢退回、跨月 ══');
// 2a 兩個代號同一份表、沒有鏡像列：總部自己的列（HQ＋MZTHQ 都讀到同一份）→ 加班、補休一起算兩次（改版前就這樣，這次不動）
const W2 = { DB: { master: [FT({ emp_id: 'Z02', name: '乙員', store: 'MZTHQ' })], run: [{ ym: '2026-10', emp_id: 'Z02', store: 'HQ' }], input: [], store: STORES },
  SHEETS: { 'S-HQ': { requests: [RQ({ name: '乙員', date: '2026-11-05', hours: 2 }), RQ({ name: '乙員', kind: 'leave', leave_type: '補休', date: '2026-11-12', hours: 4 })],
                      leave: [LV('2026-11-12', '乙員', '補休', 4)] } } };
// 真實：加班 2、補休 4 → −2。兩版都是加班 4、補休 8 → −4（同號：鎖月一樣擋）
chk('兩個代號同一份表（非鏡像）：基準 加班 4／補休 8／−4；這一版只讀一次＝真實 2／4／−2（2026-12-01 comp-xstore r6：同一張表只算薪資主檔那一家）', [book(P_OLD, W2, '2026-11', 'Z02', 'MZTHQ'), book(P_NEW, W2, '2026-11', 'Z02', 'MZTHQ')], [[4, 8, -4], [2, 4, -2]]);
// 為什麼不只把補休去重：同一份表 加班 4H、補休 8H（真實 −4，該擋）→ 只去重補休會變 8−8＝0（放過）。兩邊一起留著才不會放過
const W2b = { DB: { master: [FT({ emp_id: 'Z09', name: '辛員', store: 'MZTHQ' })], run: [{ ym: '2026-10', emp_id: 'Z09', store: 'HQ' }], input: [], store: STORES },
  SHEETS: { 'S-HQ': { requests: [RQ({ name: '辛員', date: '2026-11-05', hours: 4 }), RQ({ name: '辛員', kind: 'leave', leave_type: '補休', date: '2026-11-12', hours: 8 })], leave: [] } } };
chk('同一份表 加班 4／補休 8（真實 −4）：這一版＝真實 −4、鎖月照擋（不會被放過）', neg(P_NEW, W2b, '2026-11', 'MZTHQ'), [['Z09', -4]]);
// 2b 同一天真的在兩家店各請一段（不同打卡表、都不是鏡像列）→ 相加
const W3 = { DB: { master: [FT({ emp_id: 'Z03', name: '丙員', store: 'SSLGF' })], run: [{ ym: '2026-10', emp_id: 'Z03', store: 'MZTGF' }], input: [], store: STORES },
  SHEETS: { LOCAL: { requests: [RQ({ name: '丙員', kind: 'leave', leave_type: '補休', date: '2026-11-10', hours: 4 })], leave: [LV('2026-11-10', '丙員', '補休', 4)] },
            'S-MZTGF': { requests: [RQ({ name: '丙員', kind: 'leave', leave_type: '補休', date: '2026-11-10', hours: 3 })], leave: [LV('2026-11-10', '丙員', '補休', 3)] } } };
// 手算：光復 4 ＋ 墨竹亭光復 3 ＝ 7（兩張單、兩份表）
chk('同一天兩家店各一段（不同表、不是鏡像）→ 相加 7，兩版相同', [book(P_OLD, W3, '2026-11', 'Z03', 'SSLGF')[1], book(P_NEW, W3, '2026-11', 'Z03', 'SSLGF')[1]], [7, 7]);
// 2c leave 與申請時數不同取大（既有行為）
const W4 = { DB: { master: [FT({ emp_id: 'Z04', name: '丁員', store: 'SSLGF' })], run: [], input: [], store: STORES },
  SHEETS: { LOCAL: { requests: [RQ({ name: '丁員', kind: 'leave', leave_type: '補休', date: '2026-11-05', hours: 8 }),
                                RQ({ name: '丁員', kind: 'leave', leave_type: '補休', date: '2026-11-06', hours: 2 })],
                     leave: [LV('2026-11-05', '丁員', '補休', 4), LV('2026-11-06', '丁員', '補休', 3)] } } };
// 手算：11/05 max(4, 8)＝8；11/06 max(3, 2)＝3 → 11
chk('leave 與申請不同取大：11/05 取 8、11/06 取 3 ＝ 11，兩版相同', [book(P_OLD, W4, '2026-11', 'Z04', 'SSLGF')[1], book(P_NEW, W4, '2026-11', 'Z04', 'SSLGF')[1]], [11, 11]);
// 2d 作廢／退回／取消不算，審核中算
const W5 = { DB: { master: [FT({ emp_id: 'Z05', name: '戊員', store: 'CF' })], run: [], input: [], store: STORES },
  SHEETS: { 'S-CF': { requests: ['voided', 'rejected', 'cancelled', 'pending', 'approved'].map((s, i) =>
    RQ({ name: '戊員', kind: 'leave', leave_type: '補休', date: '2026-11-0' + (i + 1), hours: i + 1, status: s, voided_at: s === 'voided' ? '2026-11-20T10:00:00+08:00' : '' })), leave: [] } } };
// 手算：pending 4 ＋ approved 5 ＝ 9
chk('作廢 1／退回 2／取消 3 不算，審核中 4＋已核准 5 ＝ 9，兩版相同', [book(P_OLD, W5, '2026-11', 'Z05', 'CF')[1], book(P_NEW, W5, '2026-11', 'Z05', 'CF')[1]], [9, 9]);
// 2e 跨月：月帳只算本月；期間帳跨月照算；鏡像列兩邊都不算
const W6 = { DB: { master: [FT({ emp_id: 'Z06', name: '己員', store: 'HQ' })], run: [{ ym: '2026-10', emp_id: 'Z06', store: 'CF' }], input: [], store: STORES },
  SHEETS: { 'S-CF': { requests: [], leave: [LV('2026-10-31', '己員', '補休', 2), LV('2026-11-30', '己員', '補休', 3), LV('2026-12-01', '己員', '補休', 4)] },
            'S-HQ': { requests: [], leave: [LV('2026-10-31', '己員', '補休', 2, 'CF'), LV('2026-11-30', '己員', '補休', 3, 'CF'), LV('2026-12-01', '己員', '補休', 4, 'CF')] } } };
// 手算：11 月只有 11/30 3；期間 11/29～12/26：11/30 3 ＋ 12/01 4 ＝ 7；10 月 10/31 2
chk('跨月：11 月 3、10 月 2（基準各 6、4）', [book(P_NEW, W6, '2026-11', 'Z06', 'HQ')[1], book(P_NEW, W6, '2026-10', 'Z06', 'HQ')[1], book(P_OLD, W6, '2026-11', 'Z06', 'HQ')[1], book(P_OLD, W6, '2026-10', 'Z06', 'HQ')[1]], [3, 2, 6, 4]);
chk('跨月期間帳 11/29～12/26：7（基準 14）', [pbook(P_NEW, W6, '2026-11-29', '2026-12-26', 'Z06', 'HQ')[1], pbook(P_OLD, W6, '2026-11-29', '2026-12-26', 'Z06', 'HQ')[1]], [7, 14]);
// 2f 鏡像列永不計入：就算歷任單位沒有來源那家（只有 HQ），鏡像列也不算（正本不在讀的範圍＝補休、加班都讀不到，見 PR 說明的殘餘風險）
const W7 = JSON.parse(JSON.stringify(W1)); W7.DB.run = [];
chk('只有 HQ、鏡像列不算：這一版 0（基準 8.5）', [book(P_NEW, W7, '2026-11', 'Z01', 'HQ'), book(P_OLD, W7, '2026-11', 'Z01', 'HQ')], [[0, 0, 0], [0, 8.5, -8.5]]);
// 2g 總部自己的列＋同一天另有鏡像列（兩筆不同的假：央廚上午、總部下午自己登記）→ 鏡像不算、總部自己那筆算
const W8 = { DB: { master: [FT({ emp_id: 'Z08', name: '庚員', store: 'HQ' })], run: [{ ym: '2026-10', emp_id: 'Z08', store: 'CF' }], input: [], store: STORES },
  SHEETS: { 'S-CF': { requests: [], leave: [LV('2026-11-14', '庚員', '補休', 2)] },
            'S-HQ': { requests: [], leave: [LV('2026-11-14', '庚員', '補休', 2, 'CF'), LV('2026-11-14', '庚員', '補休', 3)] } } };
// 手算：央廚正本 2 ＋ 總部自己 3 ＝ 5（鏡像那列 2 不算）；基準 2＋2＋3＝7
chk('同一天央廚正本＋總部自己一筆＋鏡像列：5（基準 7）', [book(P_NEW, W8, '2026-11', 'Z08', 'HQ')[1], book(P_OLD, W8, '2026-11', 'Z08', 'HQ')[1]], [5, 7]);
chk('鏡像判斷只有一個：payIsMirrorRow_ 在補休帳與當日出勤滿 10 小時共用、沒有別處直接比 mirror_src',
  [/payIsMirrorRow_\(l\)/.test(P_NEW.slice(P_NEW.indexOf('function payCompUsedRows_'), P_NEW.indexOf('/** 一次把補休帳要的表讀好'))),
   (P_NEW.slice(P_NEW.indexOf('function payDayLoadOver_'), P_NEW.indexOf('function payYesterday_')).match(/payIsMirrorRow_/g) || []).length,
   /mirror_src/.test(P_NEW.slice(P_NEW.indexOf('function payDayLoadOver_'), P_NEW.indexOf('function payYesterday_'))),
   (P_NEW.slice(P_NEW.indexOf('function payCompMonthBook'), P_NEW.indexOf('/** 台北今天')) + P_NEW.slice(P_NEW.indexOf('function payCompPeriodBook'), P_NEW.indexOf('/** mini 呼叫用的金鑰'))).match(/used\.take\(/g).length,
   /rowsOf\(st, 'leave'\)\.forEach/.test(P_NEW.slice(P_NEW.indexOf('function payCompMonthBook'), P_NEW.indexOf('/** mini 呼叫用的金鑰')))], [true, 2, false, 2, false]);   // 支援店帳號那段（2026-12-01 comp-xstore）在 payCompXsupRows_ 裡另開 payCompUsedRows_（g.take），leave 列仍全經 payCompUsedRows_

/* ═══ 3) 沒有鏡像列：隨機對照兩版逐位元組相同 ═══ */
console.log('\n══ 3) 沒有鏡像列（含三個總部代號共用總部表）：隨機對照基準逐位元組相同 ══');
const N = Number(process.env.COMP_MIRROR_N || 3000);
let seed = Number(process.env.COMP_MIRROR_SEED || 20261129);
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const UNIQ = [{ code: 'SSLGF', name: '光復', clock_ss_id: '' }, { code: 'CF', name: '央廚', clock_ss_id: 'S-CF' },
              { code: 'HQ', name: '總部', clock_ss_id: 'S-HQ' }, { code: 'MZTGF', name: '墨光', clock_ss_id: 'S-MZTGF' },
              { code: 'MZTJS', name: '墨金', clock_ss_id: 'S-MZTJS' }, { code: 'NOCLK', name: '沒接打卡', clock_ss_id: '' },
              { code: 'MZTHQ', name: '墨品辦', clock_ss_id: 'S-HQ' }, { code: 'SSLHQ', name: '小品辦', clock_ss_id: 'S-HQ' }];   // 三個總部代號共用總部表
function genWorld(n, opt) {
  const W = { DB: { master: [], run: [], input: [], store: UNIQ }, SHEETS: {}, SCHED: {} };
  UNIQ.forEach((s) => { if (s.code !== 'NOCLK') W.SHEETS[s.clock_ss_id || 'LOCAL'] = W.SHEETS[s.clock_ss_id || 'LOCAL'] || { requests: [], leave: [] }; });
  const days = []; for (let d = 25; d <= 31; d++) days.push('2026-10-' + d); for (let d = 1; d <= 30; d++) days.push('2026-11-' + String(d).padStart(2, '0')); for (let d = 1; d <= 10; d++) days.push('2026-12-' + String(d).padStart(2, '0'));
  for (let i = 0; i < n; i++) {
    const id = 'R' + i, name = '員' + i, home = pick(UNIQ).code;
    W.DB.master.push(FT({ emp_id: id, name: rnd() < 0.05 ? ' ' + name + ' ' : name, store: home, is_full_time: rnd() < 0.85 ? 'true' : 'false', active: rnd() < 0.95 ? 'true' : 'false' }));
    const hk = (UNIQ.find((s) => s.code === home) || {}).clock_ss_id || 'LOCAL';
    const others = rnd() < 0.3 ? [pick(UNIQ.filter((s) => s.code === 'NOCLK' || (s.clock_ss_id || 'LOCAL') !== hk)).code] : [];   // 三成的人有別家歷任（不同表；同一份表的另案見 comp-xstore 第 13 段）
    others.forEach((c) => W.DB[rnd() < 0.5 ? 'run' : 'input'].push({ ym: '2026-10', emp_id: id, store: c }));
    const sts = [home].concat(others);
    const k = Math.floor(rnd() * 8);
    const sch = W.SCHED[id] = {};
    for (let j = 0; j < k; j++) {
      const st = pick(sts), row = UNIQ.find((s) => s.code === st), sh = W.SHEETS[row.clock_ss_id || 'LOCAL'], d = pick(days);
      sch[d] = { t: pick(['W', 'W', 'H', 'R', 'L']) };
      const x = rnd();
      if (x < 0.4) sh.requests.push(RQ({ name, date: d, hours: pick([0, 1, 1.5, 2, 3.25, 4, 8, -1, '']), status: pick(['approved', 'approved', 'pending', 'rejected', 'cancelled', 'voided']) }));
      else if (x < 0.7) sh.requests.push(RQ({ name, kind: pick(['leave', 'leave', 'trip']), leave_type: pick(['補休', '補休', ' 補休 ', '特休假', '事假']), date: d, hours: pick([1, 2, 4, 4.5, 8, 0]), status: pick(['approved', 'pending', 'rejected', 'voided', 'cancelled']) }));
      else sh.leave.push(LV(d, rnd() < 0.1 ? name + ' ' : name, pick(['補休', '補休', '特休假', '病假']), pick([1, 2, 4, 4.5, 8, 0, ''])));
      if (opt && opt.mirror && rnd() < 0.5) W.SHEETS['S-HQ'].leave.push(LV(d, name, '補休', 4, 'CF'));
    }
  }
  return W;
}
const W9 = genWorld(N);
const ids = W9.DB.master.map((m) => m.emp_id);
const allBooks = `(function(){ var out = [];
  var mb = payCompMonthBook('2026-11'), mb10 = payCompMonthBook('2026-10'), pb = payCompPeriodBook('2026-10-29', '2026-12-05');
  payRead('master').forEach(function(e){ out.push([e.emp_id, mb.forEmp(e, e.store), mb10.forEmp(e, e.store), pb.forEmp(e, e.store), mb.empErr(e.emp_id)]); });
  out.push(handlePayrollCompCheck({ admin_key: 'ADM', ym: '2026-11' }));
  out.push(handlePayrollCompPeriod({ svcKey: 'SVC', from: '2026-11-01', to: '2026-11-28', roster: true }));
  return out; })()`;
const o9 = run(P_OLD, W9, allBooks), n9 = run(P_NEW, W9, allBooks);
const sOld = JSON.stringify(o9.out), sNew = JSON.stringify(n9.out);
chk(N + ' 位（月帳 11 月／10 月、期間帳、payroll_comp_check、payroll_comp_period）兩版逐位元組相同', sNew === sOld, true);
chk('讀打卡表的順序逐筆相同（' + o9.log.length + ' 次）', JSON.stringify(n9.log) === JSON.stringify(o9.log), true);
const nz = o9.out.slice(0, N).filter((x) => x[1].used_h > 0 || x[1].ot_h > 0).length;
chk('樣本有意義：11 月有加班或補休的人 > 300', nz > 300, true);
// 對照組：同一個世界加上鏡像列，比對要抓得到差異（證明上面的比對不是空轉）
const W10 = genWorld(400, { mirror: true });
W10.DB.master.forEach((m, i) => { if (i % 3 === 0) { m.store = 'HQ'; W10.DB.run.push({ ym: '2026-10', emp_id: m.emp_id, store: 'CF' }); } });
['run', 'input'].forEach((k) => { W10.DB[k] = W10.DB[k].filter((r) => { const m = W10.DB.master.find((x) => x.emp_id === r.emp_id); return !(m && m.store === 'HQ' && (r.store === 'MZTHQ' || r.store === 'SSLHQ')); }); });   // 改到 HQ 的人不留同一份總部表的別的代號（那種情形另見 comp-xstore 第 13 段）
const o10 = run(P_OLD, W10, allBooks).out, n10 = run(P_NEW, W10, allBooks).out;
const diff = o10.slice(0, 400).filter((x, i) => JSON.stringify(x) !== JSON.stringify(n10[i]));
chk('對照組（加上鏡像列）：抓得到差異、而且只有補休已用變少、加班不變', [diff.length > 0,
  diff.every((x) => { const y = n10.find((z) => z[0] === x[0]); return y[1].ot_h === x[1].ot_h && y[1].used_h <= x[1].used_h && y[3].ot_h === x[3].ot_h && y[3].used_h <= x[3].used_h; })], [true, true]);

/* ═══ 5) 補休帳刻意「不」加 PR 253 的鏡像列防線（2026-12-02 大腦定案）：下面全是「跟現行（#252，main 4c21c88）逐字相同」的回歸斷言 ═══
 * PR 253 給特休已用、年度上限已用加了防線（payMirrorSkipFn_：來源那家這次沒讀到＝鏡像列照算一次；2026-12-03 外部審查 B1 後改成逐筆關卡 payMirrorGate_）。補休帳刻意不加，理由：
 *  ・補休帳是「賺到的補休（加班單）− 已用」。加班單也在來源那家（央廚），來源不在歷任清單時，加班與正本補休兩邊都讀不到；
 *    這時若只把鏡像列的「已用」算進來、賺到的卻算不到，會產生假的負餘額（例：已用 8.5、餘額 −8.5）並擋住鎖月——比現行更糟。
 *  ・來源那家讀取失敗時，補休帳現行就會把這位標成讀不全（empErr；鎖月對選舉假名單上的人回 recheck_failed），鏡像列也不會被當成已用補進來。
 * 想替補休帳加同一道防線之前，先看這段；要改就得連加班一起處理，並讓下面這些斷言跟著改。 */
console.log('\n══ 5) 補休帳不加 PR 253 防線：各情境跟現行（main 4c21c88）逐字相同 ══');
const PRE = process.env.COMP_GUARD_PRE || '4c21c88';   // 現行＝換基準時的 main（#252＋r7 已上線的版本）
const P_PRE = execFileSync('git', ['show', PRE + ':apps-script/Payroll.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
const full1 = `(function(){ var e = payRead('master')[0], id = String(e.emp_id);
  var mb = payCompMonthBook('2026-11'), pb = payCompPeriodBook('2026-11-01', '2026-11-28');
  return [mb.forEmp(e, 'HQ'), mb.empErr(id), mb.kindErr(), pb.forEmp(e, 'HQ'), payCompNegatives('2026-11', 'HQ'),
    handlePayrollCompCheck({ admin_key: 'ADM', ym: '2026-11' }), handlePayrollCompPeriod({ svcKey: 'SVC', from: '2026-11-01', to: '2026-11-28', roster: true })]; })()`;
const same = (n, W, want) => {   // 這一版與現行：全部輸出逐字相同、讀表順序逐筆相同；want＝[加班, 已用, 餘額, empErr] 手算
  const p = run(P_PRE, W, full1), q = run(P_NEW, W, full1);
  chk(n, [JSON.stringify(q.out) === JSON.stringify(p.out), JSON.stringify(q.log) === JSON.stringify(p.log), [q.out[0].ot_h, q.out[0].used_h, q.out[0].balance_h, q.out[1]]], [true, true, want]);
  return q.out;
};
const OTONLY = (W) => { const w = JSON.parse(JSON.stringify(W)); w.SHEETS['S-CF'].requests = CF_REQ.filter((r) => r.kind === 'ot'); return w; };   // 央廚只有加班單：補休只在 leave
// 5a 正式上唯一被鏡像的同仁的等價情境（歷任 HQ／CF／MZTHQ，央廚讀得到）
same('5a 被鏡像同仁等價情境（歷任含 CF）：跟現行逐字相同；加班 8.5、已用 8.5、剩 0', W1, [8.5, 8.5, 0, false]);
same('5b 央廚只有加班單（補休只在 leave）：鏡像列不算、已用＝央廚正本 8.5', OTONLY(W1), [8.5, 8.5, 0, false]);
// 5c 來源不在歷任清單（HQ＋MZTHQ）：加班與正本都讀不到 → 已用不含鏡像列＝0、不出現負餘額、不進鎖月負數名單
const Gc = OTONLY(W1); Gc.DB.run = [{ ym: '2026-09', emp_id: 'Z01', store: 'MZTHQ' }];
const oc = same('5c 來源不在歷任清單：已用 0（不含鏡像列）、餘額 0（不出現假的負餘額）', Gc, [0, 0, 0, false]);
chk('5c 鎖月負數名單沒有這位', oc[4], []);
// 5d 來源讀取出錯：照舊標讀不全（empErr＝true）；鏡像列照舊不算。
//    註：現行鎖月只對「選舉假名單上的人」用 empErr 回 recheck_failed（payCompElecErrIds_）；一般同仁歷任單位讀不到照舊吞掉（payCompPeriodBook 註解「歷任單位照舊吞掉」）。
//    這裡只守「跟現行相同」，不改那個行為。
const Gd = OTONLY(W1); Gd.THROW = ['CF'];
same('5d 來源讀取出錯：empErr 照舊 true、已用 0', Gd, [0, 0, 0, true]);
const ee = (P) => run(P, Gd, `(function(){ var bk = payCompMonthBook('2026-11'); var e = payRead('master')[0]; bk.forEmp(e, 'HQ'); return [bk.empErr(e.emp_id), payCompNegatives('2026-11', 'HQ', bk)]; })()`).out;
chk('5d empErr 與鎖月負數名單跟現行相同（empErr true、負數名單空）', [ee(P_NEW), JSON.stringify(ee(P_NEW)) === JSON.stringify(ee(P_PRE))], [[true, []], true]);
// 5e 來源沒設打卡表、5f 沒有 leave 分頁：都跟現行相同（鏡像列不算）
const Ge = OTONLY(W1); Ge.DB.store = STORES.map((x) => x.code === 'CF' ? Object.assign({}, x, { clock_ss_id: '' }) : x);
same('5e 來源沒設打卡表：跟現行相同、已用 0', Ge, [0, 0, 0, false]);
const rfx = `(function(){ var _r = payClockRead; payClockRead = function (s, n) { if (payStore(s) === 'CF' && n === 'leave') { _r(s, n); PAY_CLOCK_MISSING['CF|leave'] = true; return []; } return _r(s, n); }; return ${full1}; })()`;
const f5p = run(P_PRE, OTONLY(W1), rfx), f5n = run(P_NEW, OTONLY(W1), rfx);
chk('5f 來源沒有 leave 分頁：跟現行逐字相同、已用 0', [JSON.stringify(f5n.out) === JSON.stringify(f5p.out), f5n.out[0].used_h], [true, 0]);
// 5g 兩家來源一成一敗：央廚正本 4、墨光正本 4.5，總部表各一列鏡像；墨光丟錯 → 已用 4、empErr true
const Gg = { DB: { master: [FT({ emp_id: 'Z01', name: '甲員', store: 'HQ' })], run: [{ ym: '2026-10', emp_id: 'Z01', store: 'CF' }, { ym: '2026-08', emp_id: 'Z01', store: 'MZTGF' }], input: [], store: STORES },
  SHEETS: { 'S-CF': { requests: [], leave: [LV('2026-11-18', '甲員', '補休', 4)] }, 'S-MZTGF': { requests: [], leave: [LV('2026-11-24', '甲員', '補休', 4.5)] },
            'S-HQ': { requests: [], leave: [LV('2026-11-18', '甲員', '補休', 4, 'CF'), LV('2026-11-24', '甲員', '補休', 4.5, 'MZTGF')] } }, SCHED: {} };
const Gg2 = JSON.parse(JSON.stringify(Gg)); Gg2.THROW = ['MZTGF'];
same('5g 兩家來源都正常：已用 8.5', Gg, [0, 8.5, -8.5, false]);
same('5g 墨光讀取出錯：已用 4（鏡像列不補）、empErr true', Gg2, [0, 4, -4, true]);
// 5h 別名、大小寫：鏡像列一律不算（跟現行相同）
const Gh = (src, extra) => { const w = OTONLY(W1); w.SHEETS['S-HQ'].leave = CF_LV.map((l) => Object.assign({}, l, { mirror_src: src })); if (extra) w.DB.store = STORES.concat([extra]); return w; };
same('5h 來源寫成 cf：跟現行相同 8.5', Gh('cf'), [8.5, 8.5, 0, false]);
same('5h 來源 CFX（另一份表、不在歷任）：跟現行相同 8.5（鏡像列不算）', Gh('CFX', { code: 'CFX', name: '別的表', clock_ss_id: 'S-OTHER' }), [8.5, 8.5, 0, false]);
// 5i HQ／MZTHQ／SSLHQ 計薪：三個都跟現行相同
const Gi = (home, withCF) => { const w = OTONLY(W1); w.DB.master[0].store = home;
  w.DB.run = [{ ym: '2026-09', emp_id: 'Z01', store: 'HQ' }, { ym: '2026-08', emp_id: 'Z01', store: 'MZTHQ' }, { ym: '2026-07', emp_id: 'Z01', store: 'SSLHQ' }].concat(withCF ? [{ ym: '2026-10', emp_id: 'Z01', store: 'CF' }] : []); return w; };
const ib = (P, h, c) => run(P, Gi(h, c), `(function(){ var e = payRead('master')[0]; var c = payCompMonthBook('2026-11').forEmp(e, ${JSON.stringify(h)}); return [c.ot_h, c.used_h, c.balance_h]; })()`).out;
chk('5i HQ／MZTHQ／SSLHQ：有 CF 都 [8.5,8.5,0]、沒 CF 都 [0,0,0]，跟現行相同',
  ['HQ', 'MZTHQ', 'SSLHQ'].map((h) => [ib(P_NEW, h, true), ib(P_NEW, h, false), JSON.stringify([ib(P_NEW, h, true), ib(P_NEW, h, false)]) === JSON.stringify([ib(P_PRE, h, true), ib(P_PRE, h, false)])]),
  [0, 1, 2].map(() => [[8.5, 8.5, 0], [0, 0, 0], true]));
// 5j 原始碼：補休帳三支（payCompUsedRows_、payCompMonthBook、payCompPeriodBook）跟現行逐字相同，也沒有呼叫 payMirrorSkipFn_／payMirrorGate_（2026-12-03 B1 後關卡改名 payMirrorGate_，兩個名字都查）
const fnOf = (src, n) => { const i = src.indexOf('function ' + n + '('); const j = src.indexOf('\n}\n', i); return src.slice(i, j); };
chk('5j 補休帳三支跟現行逐字相同、沒用 payMirrorSkipFn_／payMirrorGate_', ['payCompUsedRows_', 'payCompMonthBook', 'payCompPeriodBook'].map((n) => [fnOf(P_NEW, n) === fnOf(P_PRE, n), /payMirror(SkipFn|Gate)_/.test(fnOf(P_NEW, n))]),
  [[true, false], [true, false], [true, false]]);

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
