/* 「超時/不足」顯示用的唯讀欄位（ot_info.leave_offset_h，2026-12-02）從 Payroll.gs 拿掉之後的原始碼。
 * 給「跟某個舊基準逐字相同」那幾支測試用：它們守的是別的功能沒動到金額／回應，
 * 本欄位的行為由 tests/pay-short-display.test.js 守（含「移掉這欄之後整份結果與 origin/main 逐字相同」）。
 * 拿不掉（原句對不上）就丟錯，不會靜靜放過。 */
'use strict';
module.exports = function stripShortDisplay(src) {
  src = require('./strip-attach-owner')(src);   // 附件收緊（2026-12-22）：每條 strip 鏈的根先把它拿掉
  const rules = [
    [/\n  let leaveOffsetH = null;[^\n]*/, ''],
    [/\n    leaveOffsetH = payR2\(paidLeave\);[^\n]*/, ''],
    [/\n  if \(otS && leaveOffsetH > 0 && surplus < 0\) out\.ot_info\.leave_offset_h = leaveOffsetH;[^\n]*/, ''],
  ];
  let s = src;
  rules.forEach((r) => { if (!r[0].test(s)) throw new Error('strip-short-display：找不到要拿掉的句子 ' + r[0]); s = s.replace(r[0], r[1]); });
  return s;
};
