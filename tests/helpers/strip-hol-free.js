/* 國定假日兩件（2026-12-26）在 Code.gs、DutyFeed.gs 加的那幾個字，換回改動前的原文：
 * Code.gs 一行 sched_hol_free（正職國定假日當天、假沒移走，打卡端只跳過「不滿 8 小時要補假單」）；
 * DutyFeed.gs 唯讀清單多一個 line_hub_hol_leave（別家店問光復「這天能不能另外請假」）。
 * 給「跟某個舊基準逐位元組相同」那幾支守門測試用：它們守的是別的功能沒動到這兩個檔；本功能由 tests/hol-free-ft8.test.js、tests/hol-leave-block.test.js 守。
 * 每一段（含定位原文）有出現就要剛好一次，否則丟錯；沒有＝原樣回傳。這幾個字以外的改動照樣讓守門測試紅。要最先套（在別的 strip-* 之前）。 */
'use strict';
const HUNKS = [
  ["        sched_hol_free: acting && body.sched_hol_free === true,   // 正職國定假日當天、假沒移走（2026-12-26，營運系統讀班表算好）：只跳過「不滿 8 小時要補假單」\n", ""],
  ["line_hub_pay_lock: 1, line_hub_hol_leave: 1, line_hub_sched: 1,", "line_hub_pay_lock: 1, line_hub_sched: 1,"]
];
module.exports = function stripHolFree(src) {
  let s = src;
  HUNKS.forEach(function (h) {
    const n = s.split(h[0]).length - 1;
    if (n > 1) throw new Error('strip-hol-free：有一段出現 ' + n + ' 次');
    if (n === 1) s = s.replace(h[0], function () { return h[1]; });
  });
  return s;
};
