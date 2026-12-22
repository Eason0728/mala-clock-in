/* 「出勤紀錄表的支援時數」（payAttSupport_＋handler 兩處，2026-12-04）從 Payroll.gs 拿掉之後的原始碼（＝改動前的寫法）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-web-payslip 開頭先套這個，所以任何套用順序都行）；本功能的行為由 tests/att-status-support.test.js 守。
 * 已經是舊寫法就原樣回傳；只改掉一半就丟錯，不會靜靜放過。 */
'use strict';
const BEGIN = '/* 出勤紀錄表「支援 ○○店 4H」', END = '/** 管理者：某店某月出勤紀錄（逐日、整月）。';
const CALL = '  const supMiss = payAttSupport_(st, ym, built.employees);\n', RET = ', support_partial: supMiss || undefined };';
module.exports = function stripAttSupport(src) {
  src = require('./strip-attach-owner')(src);   // 附件收緊（2026-12-22）：每條 strip 鏈的根先把它拿掉
  const s = String(src);
  const n = [BEGIN, CALL, RET].filter((x) => s.includes(x)).length;
  if (!n) return s;
  if (n !== 3) throw new Error('strip-att-support：只找到 ' + n + '/3 處');
  return (s.slice(0, s.indexOf(BEGIN)) + s.slice(s.indexOf(END))).replace(CALL, '').replace(RET, ' };');
};
