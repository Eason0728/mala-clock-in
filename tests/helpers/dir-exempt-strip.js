/* 總監免打卡（2026-12-01 總監排班第一包，feat/director-pay-exempt，基準 6d760db）在 Payroll.gs 加的每一處：拿掉之後應該跟 6d760db 逐位元組相同。
 * tests/director-exempt.test.js（驗證拿掉後＝基準）、tests/comp-xstore.test.js 第 8 段、tests/att-save-no-freeze.test.js §7（改動範圍清點）共用。
 * 回 { src, n, missing:[找不到的那幾處] }。 */
'use strict';
const RULES = [
  ['handlePayrollXmapSet 帶名單時存',
    /\n  const res = \{ ok: true, count: clean\.length, dropped: dropped, synced_at: synced \};\n  if \(Array\.isArray\(body\.directors\)\) res\.directors = payDirSave_\([^\n]*\n  return res;\n\}/,
    '\n  return { ok: true, count: clean.length, dropped: dropped, synced_at: synced };\n}'],
  ['總監免打卡函式區段（payDirList_～payDirWarnView_）',
    /\n\n\/\* ═+ 總監免打卡（2026-12-01 總監排班第一包[\s\S]*?\nfunction payDirWarnView_\(st, ym\) \{[\s\S]*?\n  return w\.length \? w : null;\n\}/, ''],
  ['handlePayrollCalc 總監免打卡那段',
    /\n  \/\* 總監免打卡（2026-12-01 總監排班第一包）：只動認出來的總監[^\n]*\n[^\n]*\n  if \(payOtDailyOn\(ym\) && PAY_DIR_STORES_\.indexOf\(st\) >= 0\) \{\n[\s\S]*?\n    \}\n  \}/, ''],
  ['handlePayrollMonth dir_warn', /\n  \{ let dw = null; try \{ dw = payDirWarnView_\(stM, ym\); \}[^\n]*/, ''],
];
module.exports = function strip(src) {
  const missing = [];
  RULES.forEach(([name, re, to]) => {
    if (!re.test(src)) { missing.push(name); return; }
    src = src.replace(re, to);
  });
  return { src, n: RULES.length, missing };
};
module.exports.RULES = RULES;
