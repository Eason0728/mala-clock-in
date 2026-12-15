// 多店寬限總開關（Cap10.gs 的程式常數 CAP_GRACE_MULTI_ON）的載入開關（2026-12-15）。
// 出貨值是 true（九店只換版一次）。凡是「關著＝跟主線／舊版逐位元組相同」的測試，一律用 multiOff() 明確以 false 載入，不靠出貨值；
// 要驗新行為的測試用 multiOn()（或不動出貨值）。只換常數那一行，其他一個字都不動。
'use strict';
const RE = /var CAP_GRACE_MULTI_ON = (true|false);/;
/** on＝true／false。strict（預設）：找不到常數就丟錯（避免常數改名後測試默默用出貨值）；舊版 git 檔沒有這個常數時傳 strict=false，原樣回傳 */
function setMulti(src, on, strict) {
  if (!RE.test(src)) { if (strict === false) return src; throw new Error('找不到 var CAP_GRACE_MULTI_ON = true|false;'); }
  return src.replace(RE, 'var CAP_GRACE_MULTI_ON = ' + (on ? 'true' : 'false') + ';');
}
module.exports = { setMulti, multiOff: (src, strict) => setMulti(src, false, strict), multiOn: (src, strict) => setMulti(src, true, strict) };
