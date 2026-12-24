/* 「別家店有 confirmed 打卡對照的人不列 no_clock_id」（PR 282，payMsyncClockElsewhere_＋payMsyncPlan_ 裡一行判斷，2026-12-03）從 Payroll.gs 拿掉之後的原始碼
 * （＝改動前 82f7c99／PR 280 合併後的寫法；兩處都換回原句）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-hq-mirror-req、strip-master-autosync 開頭都先套這個，所以任何套用順序都行）；
 * 本功能的行為由 tests/master-autosync.test.js（R1b）守。已經拿掉了（兩處都是舊寫法）就原樣回傳；只拿掉一半（不一致）就丟錯，不會靜靜放過。 */
'use strict';
const FN = "/** 這位同仁在別家店有 confirmed 打卡對照嗎（2026-12-03 主管：「央廚打卡、總部發薪」的人不是缺帳號，不列「還沒有本店打卡編號」）。\n *  平台 roster 在本店沒有打卡編號、但別家打卡店有 confirmed 對照時，staff 那一列多帶 clock_elsewhere（打卡店代碼陣列）。\n *  舊版平台沒有這個欄位（或不是陣列、只有空字串）＝false＝跟改版前一樣照列。只影響要不要列提示，不影響帶入、離職、停用與任何金額。 */\nfunction payMsyncClockElsewhere_(p) {\n  const a = p && p.clock_elsewhere;\n  return Array.isArray(a) && a.some(function (x) { return String(x == null ? '' : x).trim() !== ''; });\n}\n\n";
const LINE_NEW = "    if (!id) { if (state === 'active' && !payMsyncClockElsewhere_(p)) flag('no_clock_id', p, null, '還沒有本店打卡編號，打卡帳號建好後才會自動帶入'); return; }";
const LINE_OLD = "    if (!id) { if (state === 'active') flag('no_clock_id', p, null, '還沒有本店打卡編號，打卡帳號建好後才會自動帶入'); return; }";
module.exports = function stripMsyncClockElsewhere(src) {
  src = require('./strip-attach-owner')(src);   // 附件收緊（2026-12-22）：每條 strip 鏈的根先把它拿掉
  let s = String(src);
  const nFn = s.split(FN).length - 1, nLine = s.split(LINE_NEW).length - 1;
  if (nFn === 0 && nLine === 0) return s;
  if (nFn !== 1 || nLine !== 1) throw new Error('strip-msync-clock-elsewhere：函式出現 ' + nFn + ' 次、判斷那行出現 ' + nLine + ' 次（要各剛好 1 次，或都 0 次）');
  return s.replace(FN, function () { return ''; }).replace(LINE_NEW, function () { return LINE_OLD; });
};
