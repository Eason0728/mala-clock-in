/* 同店同工號擋 B7（2027-01-02）：自訂加扣沿用之前的月份（payCarryOn_ 為否），鎖定拿到寫鎖後、寫 final 前多重讀一次薪資主檔。
 * 試算寫草稿前也一樣（N7，2026-11 以前的月份）。
 * 給「跟舊基準比讀表順序」的 leave-options-timing、pay-batch-read 用：只放行夾在「鎖內重讀薪資列」（11 月再加看選舉假名單）與「寫回薪資列」之間的這一段。
 * 回傳整段樣式（before＋extra＋after）出現幾次；剛好一次才把 extra 從 list 拿掉。0 次（沒重讀＝B7 沒了，或位置跑掉）或多次都不動，由呼叫端判失敗。 */
'use strict';
module.exports = function cutRecheck(list, before, extra, after) {
  const pat = before.concat(extra, after), at = [];
  for (let i = 0; i + pat.length <= list.length; i++) if (pat.every((y, j) => list[i + j] === y)) at.push(i);
  if (at.length === 1) list.splice(at[0] + before.length, extra.length);
  return at.length;
};
