/* 計時特休比例不算「這家店開始用系統算薪資以前」的薪資列（PAY_STORE_START_YM，2026-12-31）從 Payroll.gs 拿掉之後的原始碼（＝改動前 77a001a）。
 * 接在 strip-pt-annual-2027 開頭（比它晚、每條 strip 鏈都會經過它）；本改動的行為由 tests/pt-ratio-store-start.test.js 守。
 * 各段要「剛好各一次」或「都沒有」，只剩一部分就丟錯。[比對, 換回什麼] */
'use strict';
const PARTS = [
  [/\/\*\* 各店開始用本系統算薪資的月份（主管 2026-12-31(?:(?!\*\/)[\s\S])*\*\/\nvar PAY_STORE_START_YM = \{[^}]*\};\n/g, ''],
  [/    const s0 = PAY_STORE_START_YM\[payStore\(r\.store\)\];[^\n]*\n/g, ''],
  [/function payPtAnnualRatio\(runRows, empId, ym, hist\) \{[^\n]*\n/g, 'function payPtAnnualRatio(runRows, empId, ym) {\n'],
  // 已付紀錄辨識（paidBefore）用的比例：不看起算月
  [/payPtAnnualRatio\(runRows, e\.emp_id, x\.ym, true\)/g, 'payPtAnnualRatio(runRows, e.emp_id, x.ym)'],
  [/    const ratioHist = [^\n]*\n/g, ''],
  [/paidBefore\(e, q, ratioHist, /g, 'paidBefore(e, q, ratio, '],
  [/paidBefore\(e, settle, ratioHist, /g, 'paidBefore(e, settle, ratio, '],
];
const LEFT = /PAY_STORE_START_YM|ratioHist/;
module.exports = function stripPtRatioStart(src) {
  // 上面疊了 #396（參數多一個 name）：#396 自己也用 hist 這一路（認舊紀錄照原本算法），只拿掉起算月表與那一行
  if (/function payPtAnnualRatio\(runRows, empId, ym, hist, name\) \{/.test(src)) {
    const two = PARTS.slice(0, 2), k = two.map((p) => (String(src).match(p[0]) || []).length);
    if (!k.every((x) => x === 1)) throw new Error('strip-pt-ratio-start（疊 #396）：各段出現次數 ' + k.join('/') + '（要各剛好 1 次）');
    const t = two.reduce((u, p) => u.replace(p[0], () => p[1]), String(src));
    if (/PAY_STORE_START_YM/.test(t)) throw new Error('strip-pt-ratio-start：拿完還有起算月的字樣');
    return t;
  }
  const s = String(src), n = PARTS.map((p) => (s.match(p[0]) || []).length);
  if (n.every((x) => x === 0) && !LEFT.test(s)) return s;   // 本來就沒有
  if (!n.every((x) => x === 1)) throw new Error('strip-pt-ratio-start：各段出現次數 ' + n.join('/') + '（要各剛好 1 次）');
  const o = PARTS.reduce((t, p) => t.replace(p[0], () => p[1]), s);
  if (LEFT.test(o)) throw new Error('strip-pt-ratio-start：拿完還有起算月的字樣');
  return o;
};
