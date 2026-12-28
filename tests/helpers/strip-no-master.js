/* 「薪資計算頁提醒沒有薪資主檔的人」（2026-12-28，獨立唯讀動作 payroll_no_master）從 Payroll.gs 拿掉之後的原始碼。
 * 給「跟某個舊基準逐字相同／頂層函式清單」那幾支測試用（strip-attach-owner 開頭先套這個）；本功能的行為由 tests/no-master-warn.test.js 守。
 * 只扣兩處：起訖註解包住的整段（payNoMaster_＋handlePayrollNoMaster）、PAYROLL_HANDLERS 的登記那一行。
 * 原始碼裡完全沒有本功能（舊版、Code.gs、同一條鏈上已經扣過一次）＝原樣回傳。
 * 只要有本功能的痕跡：起訖註解要各一處、整段指紋相符、登記行一處、扣完沒有剩下的痕跡，不符就丟錯。
 * 這裡不跟某個舊基準比整份（那會搶在別支 strip 的錯誤前面丟錯）；「扣掉後與基準逐位元組相同」只在本功能自己的測試裡驗。 */
'use strict';
const crypto = require('crypto');
const BEGIN = '/* ═════ 沒有薪資主檔的提醒（2026-12-28）：唯讀，獨立動作 payroll_no_master，不動 payroll_month 與任何計算 ═════ */\n';
const END = '/* ═════ 沒有薪資主檔的提醒 END ═════ */\n\n';
const LINE = '  payroll_no_master:    handlePayrollNoMaster,   // 有打卡沒薪資主檔的人（只提醒、唯讀，2026-12-28）；權限同 payroll_month\n';
const TRACES = [BEGIN, END, 'payNoMaster_', 'handlePayrollNoMaster', 'payroll_no_master'];
// 起訖註解之間整段的指紋：刻意改這一段時重算更新，並在 commit 說明。
const SECTION_SHA1 = 'fb6acf268cb01ee16f2ae075f9754bd9141ffe84';
const count = (s, part) => s.split(part).length - 1;
module.exports = function stripNoMaster(src) {
  let s = String(src);
  if (!TRACES.some(function (t) { return s.indexOf(t) >= 0; })) return s;
  const bad = function (why) { throw new Error('strip-no-master：' + why + '，請更新 tests/helpers/strip-no-master.js'); };
  if (count(s, BEGIN) !== 1 || count(s, END) !== 1) bad('起訖註解要剛好各一處（起 ' + count(s, BEGIN) + '、訖 ' + count(s, END) + '）');
  const a = s.indexOf(BEGIN), b = s.indexOf(END);
  if (b < a) bad('起訖註解順序顛倒');
  const sha = crypto.createHash('sha1').update(s.slice(a, b)).digest('hex');
  if (sha !== SECTION_SHA1) bad('起訖註解之間的內容變了（sha1 ' + sha.slice(0, 12) + '，釘住的是 ' + SECTION_SHA1.slice(0, 12) + '）');
  s = s.slice(0, a) + s.slice(b + END.length);
  if (count(s, LINE) !== 1) bad('PAYROLL_HANDLERS 的登記行要剛好一處（現在 ' + count(s, LINE) + ' 處）');
  s = s.replace(LINE, '');
  if (TRACES.some(function (t) { return s.indexOf(t) >= 0; })) bad('扣完還有本功能的痕跡（別處多呼叫或多寫了）');
  return s;
};
