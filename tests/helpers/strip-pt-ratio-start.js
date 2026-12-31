/* 計時特休比例不算「這家店開始用系統算薪資以前」的薪資列（PAY_STORE_START_YM，2026-12-31）從 Payroll.gs 拿掉之後的原始碼（＝改動前 77a001a）。
 * 接在 strip-pt-annual-2027 開頭（比它晚、每條 strip 鏈都會經過它）；本改動的行為由 tests/pt-ratio-store-start.test.js 守。
 * 各段要「剛好各一次」或「都沒有」，只剩一部分就丟錯。[比對, 換回什麼] */
'use strict';
const PARTS = [
  [/\/\*\* 各店開始用本系統算薪資的月份（主管 2026-12-31(?:(?!\*\/)[\s\S])*\*\/\nvar PAY_STORE_START_YM = \{[^}]*\};\n/g, ''],
  [/    const s0 = PAY_STORE_START_YM\[payStore\(r\.store\)\];[^\n]*\n/g, ''],
  // 上面疊了 fix/annual-left-ptratio（多 name, calcYm 兩個參數）時也只拿掉起算月這一包，另一包留著
  [/function payPtAnnualRatio\(runRows, empId, ym(, name, calcYm)?, hist\) \{[^\n]*\n/g, 'function payPtAnnualRatio(runRows, empId, ym$1) {\n'],
  // 已付紀錄辨識（paidBefore）用的比例：不看起算月
  [/payPtAnnualRatio\(runRows, e\.emp_id, x\.ym(, e\.name, ym)?, true\)/g, 'payPtAnnualRatio(runRows, e.emp_id, x.ym$1)'],
  [/    const ratioHist = [^\n]*\n/g, ''],
  [/paidBefore\(e, q, ratioHist, /g, 'paidBefore(e, q, ratio, '],
  [/paidBefore\(e, settle, ratioHist, /g, 'paidBefore(e, settle, ratio, '],
];
const LEFT = /PAY_STORE_START_YM|ratioHist/;
module.exports = function stripPtRatioStart(src) {
  const s = String(src), n = PARTS.map((p) => (s.match(p[0]) || []).length);
  if (n.every((x) => x === 0) && !LEFT.test(s)) return s;   // 本來就沒有
  if (!n.every((x) => x === 1)) throw new Error('strip-pt-ratio-start：各段出現次數 ' + n.join('/') + '（要各剛好 1 次）');
  const o = PARTS.reduce((t, p) => t.replace(p[0], p[1]), s);
  if (LEFT.test(o)) throw new Error('strip-pt-ratio-start：拿完還有起算月的字樣');
  return o;
};
