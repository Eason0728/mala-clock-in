/* 同一天有補休又有加班：補休不扣兩次（2027-01-01，fix/comp-ot-same-day）從 Payroll.gs 拿掉之後的原始碼（＝改動前：主線 b813181）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-pt-annual-2027 開頭先套這個，每條 strip 鏈都會先拿掉）；行為由 tests/comp-ot-same-day.test.js 守。
 * 每一段要剛好出現一次；一段都沒有＝原樣回傳；只剩一部分就丟錯。 */
'use strict';
const RULES = [
  [/\/\* ═══ 同一天有補休又有加班：補休不扣兩次[\s\S]*?\/\* ═══ 同一天有補休又有加班 END ═══ \*\/\n/, ''],
  [/\/\* ── 同一天有補休又有加班：讀當天加班單（[\s\S]*?\/\* ── 同一天有補休又有加班：讀當天加班單 END ── \*\/\n/, ''],
  [/    if \(code && h > 0 && typeof payCompSdOn_ === 'function'[^\n]*\n/, ''],
  [/  const SDFT = \{\};[^\n]*\n/, ''],
  [/      if \(col\.day_comp\) sv\.day_comp = [^\n]*\n/, ''],
  [/  if \(col && col\.day_comp\) out\.day_comp = [^\n]*\n/, ''],
  [/    if \(d\.comp_sd\) payCompSdApply_\([^\n]*\n/, ''],
  [/, payCompSdOn_\(ym\) \? payCompSdIn_\(att, compH\) : null\)\);/, '));'],
  [/    const xNeed = payCompSdCross_\([^\n]*\n/, ''],
  [/payOtCrossPremium_\(otS, xNeed\)/, 'payOtCrossPremium_(otS, att.ot_cross)'],
  [/payOtCrossClaim_\(otS, att\.ot_xdays, xNeed, ft,/, 'payOtCrossClaim_(otS, att.ot_xdays, att.ot_cross, ft,'],
  [/  const days = \{\};   \/\/ 逐日補休（同日補休＋加班用）[^\n]*\n[^\n]*\n/, ''],
  [/      const sp = payCompSdSplit_\([^\n]*\n      by\[k\]\.h43 \+= sp\[0\]; by\[k\]\.h53 \+= sp\[1\];\n/, '      by[k].h43 += left.w43 * f; by[k].h53 += left.w53 * f;\n'],
  [/      const sp = payCompSdSplit_\([^\n]*\n      o\.h43 \+= sp\[0\]; o\.h53 \+= sp\[1\];\n/, '      o.h43 += left.w43 * f; o.h53 += left.w53 * f;\n'],
  [/return \{ h: h, err: err, used: used, days: days \};/, 'return { h: h, err: err, used: used };'],
  [/        if \(cx\.h > 0 && payCompSdOn_\(ym\)\) att\.comp_xsup_day = [^\n]*\n/, ''],
  [/      if \(payCompSdNeed_\(e, ym, att\)\)[^\n]*\n/, ''],
  [/  const SD_ROWS = \{\};[^\n]*\n/, ''],
  [/      if \(payCompSdNeed_\(e, ym, a\)\)[^\n]*\n/, ''],
  [/  var PNL_SD_ROWS = \{\};[^\n]*\n/, ''],
];
module.exports = function strip(src) {
  let s = String(src);
  const n = RULES.map(([re]) => (s.match(new RegExp(re.source, 'g')) || []).length);
  if (n.every((x) => x === 0)) return s;
  if (!n.every((x) => x === 1)) throw new Error('strip-comp-same-day：各段出現次數 ' + n.join('/') + '（要各剛好 1 次）');
  RULES.forEach(([re, to]) => { s = s.replace(re, () => to); });
  if (/payCompSd|day_comp|comp_xsup_day|comp_sd|SD_ROWS|xNeed/.test(s)) throw new Error('strip-comp-same-day：還有沒拿掉的');
  return s;
};
