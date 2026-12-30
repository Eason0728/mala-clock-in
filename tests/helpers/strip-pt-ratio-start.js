/* 計時特休比例不算「這家店開始用系統算薪資以前」的薪資列（PAY_STORE_START_YM，2026-12-31）從 Payroll.gs 拿掉之後的原始碼（＝改動前 77a001a）。
 * 接在 strip-pt-annual-2027 開頭（比它晚、每條 strip 鏈都會經過它）；本改動的行為由 tests/pt-ratio-store-start.test.js 守。
 * 兩段要「剛好各一次」或「都沒有」，只剩一部分就丟錯。 */
'use strict';
const PARTS = [
  /\/\*\* 各店開始用本系統算薪資的月份（主管 2026-12-31(?:(?!\*\/)[\s\S])*\*\/\nvar PAY_STORE_START_YM = \{[^}]*\};\n/g,
  /    const s0 = PAY_STORE_START_YM\[payStore\(r\.store\)\];[^\n]*\n/g,
];
module.exports = function stripPtRatioStart(src) {
  const s = String(src), n = PARTS.map((p) => (s.match(p) || []).length);
  if (n.every((x) => x === 0) && s.indexOf('PAY_STORE_START_YM') < 0) return s;   // 本來就沒有
  if (!n.every((x) => x === 1)) throw new Error('strip-pt-ratio-start：各段出現次數 ' + n.join('/') + '（要各剛好 1 次）');
  const o = PARTS.reduce((t, p) => t.replace(p, ''), s);
  if (o.indexOf('PAY_STORE_START_YM') >= 0) throw new Error('strip-pt-ratio-start：拿完還有起算月的字樣');
  return o;
};
