/* 特休已用、年度上限已用不算總部鏡像列（PR 253，fix/annual-sick-mirror-once）在 Payroll.gs 改的每一處：逐段換回原句後應跟換基準時的 main（4c21c88＋PR 274 031e860）逐位元組相同。
 * 給「跟某個舊基準逐字相同」的清點測試用（tests/att-save-no-freeze.test.js §7、tests/comp-xstore.test.js 第 8 段、tests/director-exempt.test.js 第 ② 段）：
 * 它們守的是別的功能的改動範圍；鏡像列排除本身由 tests/annual-sick-mirror.test.js 守（含「拿掉後＝基準」）。
 * 回 { src, n, missing:[找不到的那幾處] }；每一段都要剛好出現一次，不是一次就算找不到、不替換（呼叫端「要嘛全部都在、要嘛全部都不在」會紅）。
 * 重產：git diff 287007e HEAD -- apps-script/Payroll.gs（287007e＝本機 4c21c88 合併 031e860，未推；內容等於 main＋274）。 */
'use strict';
const PAIRS = [
 [
  "    // ② leave 分頁（歷任門市）；總部鏡像列（payIsMirrorRow_）不算——正本在來源那家（2026-11-30，同補休帳 PR #252、特休 payAnnualInfo）\n",
  "    // ② leave 分頁（歷任門市）\n"
 ],
 [
  "      leavesOf(st2).forEach(function (l) {\n        if (payIsMirrorRow_(l)) return;\n        if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;\n        const d = normCellDate(l['日期']);\n        if (!d || d.slice(0, 4) !== year",
  "      leavesOf(st2).forEach(function (l) {\n        if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;\n        const d = normCellDate(l['日期']);\n        if (!d || d.slice(0, 4) !== year"
 ],
 [
  "          if (payIsMirrorRow_(l)) return;   // 同上 ②\n",
  ""
 ],
 [
  "    // 總部鏡像列（payIsMirrorRow_）不算：正本在來源那家，歷任單位有那家就從那裡讀到；原本會再加「指到總部打卡表的歷任代號數」份（2026-11-30，同補休帳 PR #252）\n",
  ""
 ],
 [
  "      leavesOf(st2).forEach(function (l) {\n        if (payIsMirrorRow_(l)) return;\n        if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;\n        if (String(l['假別'] || '').indexOf('特') === -1) return;",
  "      leavesOf(st2).forEach(function (l) {\n        if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;\n        if (String(l['假別'] || '').indexOf('特') === -1) return;"
 ],
 [
  " *  補休帳（payCompUsedRows_）、當日出勤滿 10 小時（payDayLoadOver_）、特休已用（payAnnualInfo）、年度上限已用（payLeaveUsedBefore，含婚假）共用這一個判斷。\n *  ⚠ 歷任單位沒有來源那家時，正本不在讀的範圍＝那幾筆讀不到（補休、特休、上限都一樣；見 PR #252 說明的殘餘風險）。 */\n",
  " *  補休帳（payCompUsedRows_）與當日出勤滿 10 小時（payDayLoadOver_）共用這一個判斷。 */\n"
 ]
];
module.exports = function strip(src) {
  const missing = [];
  PAIRS.forEach(([to, from], i) => {
    if (src.split(to).length !== 2) { missing.push(i); return; }
    src = src.replace(to, () => from);
  });
  return { src, n: PAIRS.length, missing };
};
module.exports.PAIRS = PAIRS;
