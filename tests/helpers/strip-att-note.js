/* 「出勤紀錄表備注補顯示忘刷單／加班單」（payAttendanceBuild 多帶 miss_note、ot_h，2026-12-03）從 Payroll.gs 拿掉之後的原始碼
 * （＝改動前 1651e50 的寫法：四處都換回原句）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-hq-mirror-req、strip-master-autosync 開頭都先套這個，所以任何套用順序都行）；
 * 本功能的行為由 tests/att-note-forget.test.js 守（含「拿掉後跟 1651e50 逐位元組相同」）。
 * 已經拿掉了（四處都是舊寫法）就原樣回傳；只拿掉一半（不一致）就丟錯，不會靜靜放過。 */
'use strict';
const SIG_NEW = 'function payAttendanceBuild(ym, rosterRows, eventRows, approvedRows, leaveRows, onlyEmp, requestRows, store, noteRows) {';
const SIG_OLD = 'function payAttendanceBuild(ym, rosterRows, eventRows, approvedRows, leaveRows, onlyEmp, requestRows, store) {';
const BLK_BEGIN = '  // 備注顯示用（2026-12-03，只給畫面「狀態」欄；不影響上面的 miss_n、miss_count，也不碰核定、時數、金額）：\n';
const BLK_END = "    return out.join('、');\n  }\n";
const ROW_NEW_RE = /        miss_n: \(missBy\[emp\] \|\| \{\}\)\[dt\] \|\| null,   (\/\/ 這天是本月第幾天有核准的忘打卡[^\n]*)\n        miss_note: [^\n]*\n        ot_h: [^\n]*\n/;
const CALL_NEW = "payClockRead(st, 'requests'), st, payRequestsFor_(st));";
const CALL_OLD = "payClockRead(st, 'requests'), st);";
module.exports = function stripAttNote(src) {
  let s = require('./strip-web-payslip')(src);   // 網頁版我的薪資只看本人的（2026-12-04）也先換回
  const a = s.indexOf(BLK_BEGIN);
  const found = [s.includes(SIG_NEW), a >= 0, ROW_NEW_RE.test(s), s.includes(CALL_NEW)].filter(Boolean).length;
  if (found === 0) return s;
  if (found !== 4) throw new Error('strip-att-note：只找到 ' + found + '/4 處（簽名、備注區段、miss_note／ot_h 兩欄、handler 呼叫要同時在或同時不在）');
  const b = s.indexOf(BLK_END, a);
  if (b < 0) throw new Error('strip-att-note：備注區段找不到結尾');
  s = s.slice(0, a) + s.slice(b + BLK_END.length);
  return s.replace(SIG_NEW, SIG_OLD)
    .replace(ROW_NEW_RE, function (_, c) { return '        miss_n: (missBy[emp] || {})[dt] || null   ' + c + '\n'; })
    .replace(CALL_NEW, CALL_OLD);
};
