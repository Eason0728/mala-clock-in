/* 額外打卡點（2026-12-03）從 Code.gs 拿掉之後的原始碼：給「Code.gs 跟某個舊基準逐字相同」那幾支測試用。
 * 它們守的是別的功能沒動到 Code.gs；本功能的行為由 tests/extra-points.test.js 守（含「沒有額外點＝跟改動前一模一樣」）。
 * 原始碼裡沒有本功能＝原樣回傳；有但拿不乾淨（原句對不上）就丟錯，不會靜靜放過。 */
'use strict';
module.exports = function stripExtraPoints(src) {
  if (src.indexOf('clockExtraPoints_') < 0) return src;
  const rules = [
    [/\n  \/\/ 額外打卡點（2026-12-03，可選；沒有這行＝只有上面的原點）[^\n]*\n  \/\/ 一定要寫成單行 JSON[^\n]*\n  \/\/ EXTRA_POINTS: [^\n]*/, ''],
    [/\n\n\/\*\*\n \* 額外打卡點（2026-12-03）：CONFIG\.EXTRA_POINTS[\s\S]*?\nfunction clockExtraPoints_\(\) \{[\s\S]*?\n  return out;\n\}\n/, '\n'],
    [/\n  let distanceM = Math\.round\(haversineM\(CONFIG\.STORE_LAT/, '\n  const distanceM = Math.round(haversineM(CONFIG.STORE_LAT'],
    [/\n  let withinRange = effectiveDistanceM <= CONFIG\.RADIUS_M;\n  \/\/ 額外打卡點（2026-12-03，例：央廚第二打卡點）[\s\S]*?\n    if \(d < distanceM\) distanceM = d;\n  \}\);\n/, '\n  const withinRange = effectiveDistanceM <= CONFIG.RADIUS_M;\n'],
  ];
  let s = src;
  rules.forEach((r) => { if (!r[0].test(s)) throw new Error('strip-extra-points：找不到要拿掉的句子 ' + r[0]); s = s.replace(r[0], r[1]); });
  if (s.indexOf('clockExtraPoints_') >= 0 || s.indexOf('EXTRA_POINTS') >= 0) throw new Error('strip-extra-points：拿不乾淨');
  return s;
};
