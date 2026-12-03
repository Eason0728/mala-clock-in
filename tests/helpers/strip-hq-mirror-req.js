/* 「總部鏡像讀申請單」（payRequestsFor_，2026-12-03）從 Payroll.gs 拿掉之後的原始碼（＝改動前 82f7c99 的寫法）。
 * 給「跟某個舊基準逐字相同／讀表順序相同」那幾支測試用：它們守的是別的功能；本功能的行為由 tests/hq-mirror-requests.test.js 守
 * （含「沒有鏡像列的店跟改動前逐字相同」「拿掉後跟 82f7c99 逐位元組相同」）。拿不掉（原句對不上）就丟錯，不會靜靜放過。 */
'use strict';
module.exports = function stripHqMirrorReq(src) {
  const rules = [
    [/\/\*\* 本店的申請單（requests 分頁）＋鏡像來源店[\s\S]*?\nfunction payRequestsFor_\(st\) \{[\s\S]*?\n\}\n(\/\*\* 這家店本月已核准的加班單、出差單（以姓名分人）。沒連打卡或讀不到回 null＝不檢查。)\n \*  總部這類鏡像門市連來源店（央廚）裡本店同仁的單一起看（payRequestsFor_；2026-12-03）。 \*\//, '$1 */'],
    [/  try \{ rows = payRequestsFor_\(st\); \} catch \(e\) \{ return null; \}/, "  try { rows = payClockRead(st, 'requests'); } catch (e) { return null; }"],
    [/  \(payRequestsFor_\(st\) \|\| \[\]\)\.forEach\(function \(r\) \{   \/\/ 鏡像門市（總部）連來源店裡本店同仁的單（2026-12-03）/, "  (payClockRead(st, 'requests') || []).forEach(function (r) {"],
  ];
  let s = require('./strip-att-note')(require('./strip-msync-clock-elsewhere')(src));   // 出勤紀錄表備注（strip-att-note）也先換回；   // PR 282（別家店有打卡不列 no_clock_id）也在 Payroll.gs 裡：先換回 82f7c99 的寫法，這樣 ⑦ 與別支「跟 82f7c99 比」的測試不受它影響（已拿掉就原樣）
  rules.forEach((r) => { if (!r[0].test(s)) throw new Error('strip-hq-mirror-req：找不到要拿掉的句子 ' + r[0]); s = s.replace(r[0], r[1]); });
  return s;
};
