/* 超時檢查（當日出勤滿 10 小時，09:00 payRestOverDaily）同一份打卡表只算一次（2026-12-09）
 *  起因：12/09 09:41 告警某同仁 12/8 30 小時——HQ、MZTHQ、SSLHQ 三個總部計薪單位共用總部打卡表，
 *  payRestOverList_ 三家各讀一次、同一列核定（10 小時）加了三遍。
 *  這支測：
 *   1 三家指同一份打卡表（同一個 clock_ss_id）→ 只讀一次、10 小時、不進名單；掛在店序第一家
 *   2 兩家不同打卡表各上班 → 照舊相加（真的跨店）
 *   3 同一份表＋另一份表混合：共用的只算一次、另一家照加
 *   4 預設店（clock_ss_id 留空＝本系統試算表）跟別家填了本系統試算表 ID → 視為同一份
 *   5 payroll_rest_check（唯讀查詢）走同一支，結果一致
 *   6 金額不變的依據：payDayLoadOver_、payStoreList、payClockRead 等一字沒動；payRestOverList_ 只被超時提醒兩條路徑呼叫；
 *     拿掉本段（strip-rest-over-src）＝改版前逐位元組
 * 名字、工號、試算表 ID 一律假的。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8');
const C = rd('Code.gs'), SP = rd('SchedPub.gs'), P = rd('Payroll.gs');

let pass = 0, fail = 0;
function chk(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? '✓ ' : '✗ ') + name + (ok ? '' : '\n    實得 ' + JSON.stringify(got) + '\n    應為 ' + JSON.stringify(want)));
}
const J = (x) => JSON.parse(JSON.stringify(x));
const D = '2026-12-08';

/* stores：[{code, name, clock_ss_id, sort}]；books：{試算表ID: {approved:[], leave:[]}}；'SELF'＝本系統試算表 */
function world(stores, books, selfId) {
  const sb = { console, Logger: { log() {} },
    Utilities: { formatDate: (d) => d.toISOString().slice(0, 10) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { flush() {}, getActive: () => ({ getSheetByName: () => null }), openById: () => ({ getSheetByName: () => null }) },
    ScriptApp: { getProjectTriggers: () => [] },
  };
  vm.createContext(sb);
  vm.runInContext(C + '\n' + P + '\n' + SP, sb);
  sb.__STORES = J(stores); sb.__BOOKS = J(books); sb.__READS = []; sb.__NOTIFY = [];
  vm.runInContext(`
    CONFIG.SPREADSHEET_ID = ${JSON.stringify(selfId || 'SELF')};
    CONFIG.ADMIN_KEY = 'K';
    payRead = function (k) { return k === 'store' ? JSON.parse(JSON.stringify(__STORES)) : []; };
    payClockRead = function (store, sheet) {
      var row = payStoreRow(store), id = row ? String(row.clock_ss_id || '') : '';
      if (!id) id = 'SELF';
      __READS.push(store + '|' + sheet);
      return JSON.parse(JSON.stringify((__BOOKS[id] || {})[sheet] || []));
    };
    payInboxNotify_ = function (t, x) { __NOTIFY.push([t, x]); return true; };
  `, sb);
  return { sb, list: () => J(vm.runInContext('payRestOverList_', sb)(D)), run: () => J(vm.runInContext('payRestOverRun_', sb)(D)),
    check: () => J(vm.runInContext('handlePayrollRestCheck', sb)({ admin_key: 'K', date: D })), reads: () => J(sb.__READS) };
}
const ap = (emp, name, h, periods) => ({ date: D, emp_id: emp, name, approved_hours: h, periods, entered_at: D + 'T20:00:00+08:00', mirror_src: '' });
const HQ3 = [
  { code: 'SSLHQ', name: '麻的小辛辣總部', clock_ss_id: 'HQBOOK', active: 'true', sort: 7 },
  { code: 'MZTHQ', name: '墨竹亭總部', clock_ss_id: 'HQBOOK', active: 'true', sort: 8 },
  { code: 'HQ', name: '鼎兆元總部', clock_ss_id: ' HQBOOK ', active: 'true', sort: 9 },
];

/* 1 三家指同一份表 */
{
  const W = world(HQ3, { HQBOOK: { approved: [ap('HQ-02', '測試甲', 10, '08:00-14:00,15:00-19:00')], leave: [] } });
  const L = W.list();
  chk('1 三家共用一份總部打卡表：甲 10 小時（不是 30）', L.map((x) => [x.name, x.hours, x.approved_h, x.store, x.store_name, x.periods]),
    [['測試甲', 10, 10, 'SSLHQ', '麻的小辛辣總部', '08:00-14:00,15:00-19:00']]);
  chk('1 同一份表只讀一次（核定、請假各一次）', W.reads(), ['SSLHQ|leave', 'SSLHQ|approved']);
  const W2 = world(HQ3, { HQBOOK: { approved: [ap('HQ-02', '測試甲', 9, '08:00-17:00')], leave: [] } });
  chk('1 9 小時：不進名單（以前 27 小時會進）', W2.list(), []);
  const r = W2.run();
  chk('1 09:00 通知：沒有人就不發', [r.list, W2.sb.__NOTIFY.length], [[], 0]);
}

/* 2 兩家不同表：真的跨店，照舊相加 */
{
  const ST = [{ code: 'MZTGF', name: '墨竹亭光復', clock_ss_id: 'BOOK_A', active: 'true', sort: 2 },
              { code: 'MZTJS', name: '墨竹亭金山', clock_ss_id: 'BOOK_B', active: 'true', sort: 3 }];
  const W = world(ST, { BOOK_A: { approved: [ap('A-01', '測試乙', 6, '10:00-16:00')] }, BOOK_B: { approved: [ap('B-07', '測試乙', 5, '17:00-22:00')] } });
  const L = W.list();
  chk('2 兩家不同打卡表各上班：6＋5＝11 小時，照舊相加、列兩家時段', L.map((x) => [x.name, x.hours, x.store, x.periods]),
    [['測試乙', 11, 'MZTGF', '墨竹亭光復 10:00-16:00；墨竹亭金山 17:00-22:00']]);
  chk('2 兩份表各讀一次', W.reads(), ['MZTGF|leave', 'MZTGF|approved', 'MZTJS|leave', 'MZTJS|approved']);
}

/* 3 混合：總部三家共用＋央廚另一份；同一人總部 6、央廚 5 → 11；總部那 6 只算一次 */
{
  const ST = HQ3.concat([{ code: 'CF', name: '央廚', clock_ss_id: 'CFBOOK', active: 'true', sort: 1 }]);
  const W = world(ST, { HQBOOK: { approved: [ap('HQ-05', '測試丙', 6, '08:00-14:00')], leave: [{ '日期': D, '姓名': '測試丙', '假別': '特休', '時數': 1 }] },
    CFBOOK: { approved: [ap('C-03', '測試丙', 4, '15:00-19:00')] } });
  const L = W.list();
  chk('3 共用表只算一次＋另一份表照加：核定 6＋4、請假 1（不是 3）＝11', L.map((x) => [x.name, x.hours, x.approved_h, x.leave_h, x.store]),
    [['測試丙', 11, 10, 1, 'SSLHQ']]);
}

/* 4 預設店留空＝本系統試算表；另一家填的就是本系統試算表 ID → 同一份 */
{
  const ST = [{ code: 'SSLGF', name: '小辛辣光復', clock_ss_id: '', active: 'true', sort: 1 },
              { code: 'X1', name: '借用光復表的單位', clock_ss_id: 'https://docs.google.com/spreadsheets/d/SELFID/edit', active: 'true', sort: 2 }];
  const W = world(ST, { SELF: { approved: [ap('G-01', '測試丁', 10, '09:00-19:00')] }, 'https://docs.google.com/spreadsheets/d/SELFID/edit': { approved: [ap('G-01', '測試丁', 10, '09:00-19:00')] } }, 'SELFID');
  chk('4 預設店（留空）與填了本系統試算表的單位視為同一份：10 小時、只讀一次', [W.list().map((x) => x.hours), W.reads()], [[10], ['SSLGF|leave', 'SSLGF|approved']]);
}

/* 5 唯讀查詢 payroll_rest_check 走同一支 */
{
  const W = world(HQ3, { HQBOOK: { approved: [ap('HQ-02', '測試甲', 10, '08:00-14:00,15:00-19:00')] } });
  const c = W.check();
  chk('5 payroll_rest_check：同樣 10 小時', [c.ok, c.list.map((x) => x.hours)], [true, [10]]);
}

/* 6 金額不變的依據 */
{
  const callers = P.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /payRestOverList_\(/.test(l) && !/^function payRestOverList_/.test(l)).map(([, l]) => (/function (\w+)/.exec(P.slice(0, P.indexOf(l)).split('\nfunction ').pop().replace(/^/, 'function ')) || [])[1]);
  chk('6 payRestOverList_ 只被超時提醒兩條路徑呼叫（handlePayrollRestCheck 唯讀查詢、payRestOverRun_ 通知）', callers.sort(), ['handlePayrollRestCheck', 'payRestOverRun_']);
  const others = fs.readdirSync(path.join(ROOT, 'apps-script')).filter((f) => f.endsWith('.gs') && f !== 'Payroll.gs').filter((f) => /payRestOverList_|payDayLoadOver_/.test(rd(f)));
  chk('6 其他 .gs 都沒有呼叫 payRestOverList_／payDayLoadOver_', others, []);
  let BASE = null;
  try { BASE = cp.execFileSync('git', ['-C', ROOT, 'show', (process.env.REST_SRC_BASE || '384d6eb') + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { BASE = null; }
  if (!BASE) console.log('  （略過）抓不到 384d6eb 的 Payroll.gs');
  else {
    const fnSrc = (src, name) => { const a = src.indexOf('\nfunction ' + name + '('); if (a < 0) return null; const b = src.indexOf('\nfunction ', a + 1); return src.slice(a, b); };
    const SAME = ['payDayLoadOver_', 'payStoreList', 'payClockRead', 'payClockSS', 'payHasClock', 'payStoreRow', 'payIsMirrorRow_', 'handlePayrollCalc', 'payCalcOne', 'payCollect'];
    const PH = require('./helpers/strip-health-dep')(P);   // 之後合進來的健保眷屬人數（#318，改了 payCalcOne，由 health-dep.test.js 守）先拿掉；沒有那一段時原樣回傳
    chk('6 共用工具與計算本體（' + SAME.join('、') + '）跟改版前 main 逐字相同（健保眷屬人數先拿掉）', SAME.filter((f) => fnSrc(PH, f) === null || fnSrc(PH, f) !== fnSrc(BASE, f)), []);
    const strip = (s) => require('./helpers/strip-asof-rotate')(require('./helpers/strip-rest-over-src')(require('./helpers/strip-remit-salary')(s)));   // 384d6eb 之後合進 main 的匯款清單薪資分頁（#324）先拿掉；沒有時原樣回傳
    chk('6 拿掉本段與每日重算排程段＝改版前 main 逐位元組相同', strip(P) === BASE, true);
  }
}

console.log('\n' + (fail ? '❌' : '✅') + ' 超時檢查同一份打卡表只算一次：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
