/* 特休已用、年度上限已用不算總部鏡像列（PR 253，fix/annual-sick-mirror-once）在 Payroll.gs 改的每一處：逐段換回原句後應跟換基準時的 main（4c21c88＋PR 274 031e860）逐位元組相同。
 * 給「跟某個舊基準逐字相同」的清點測試用（tests/att-save-no-freeze.test.js §7、tests/comp-xstore.test.js 第 8 段、tests/director-exempt.test.js 第 ② 段）：
 * 它們守的是別的功能的改動範圍；鏡像列排除本身由 tests/annual-sick-mirror.test.js 守（含「拿掉後＝基準」）。
 * 2026-12-02 加防線（payMirrorSkipFn_）後重產：每段＝差異前後各帶最少能唯一定位的上下文。
 * 回 { src, n, missing:[找不到的那幾處] }；每一段都要剛好出現一次，不是一次就算找不到、不替換（呼叫端「要嘛全部都在、要嘛全部都不在」會紅）。
 * 重產：git diff 287007e HEAD -- apps-script/Payroll.gs（287007e＝本機 4c21c88 合併 031e860，未推；內容等於 main＋274）。 */
'use strict';
const PAIRS = [
 [
  "  let HK_ = null; const HKB = function () { return HK_ || (HK_ = payHistKeyCtx_()); };   // 歷任單位去重的識別快取（有人兩個以上才建）\n\n  const leaveCache = {}, leaveOk = {};   // leaveOk：這家 leave 這次讀取沒丟錯（鏡像列防線用，payMirrorSkipFn_）\n  function leavesOf(st) {\n    if (leaveCache[st]) return leaveCache[st];\n",
  "  let HK_ = null; const HKB = function () { return HK_ || (HK_ = payHistKeyCtx_()); };   // 歷任單位去重的識別快取（有人兩個以上才建）\n\n  const leaveCache = {};\n  function leavesOf(st) {\n    if (leaveCache[st]) return leaveCache[st];\n"
 ],
 [
  "    let rows = [];\n    try { rows = payClockRead(st, 'leave'); leaveOk[st] = true; } catch (err) { rows = []; }\n    leaveCache[st] = rows;\n",
  "    let rows = [];\n    try { rows = payClockRead(st, 'leave'); } catch (err) { rows = []; }\n    leaveCache[st] = rows;\n"
 ],
 [
  "    });\n    // ② leave 分頁（歷任門市）；總部鏡像列只有在來源那家這次確實讀到時才不算——正本在那裡（2026-11-30／12-02，同補休帳 PR #252、特休 payAnnualInfo；payMirrorSkipFn_）\n    const mensSeen = {};   // 生理假一天算一次（PAY_MENSTRUAL_DAY_FROM 起）：同一天幾列（含兩家店都記）只算 1，時數空白也算 1\n",
  "    });\n    // ② leave 分頁（歷任門市）\n    const mensSeen = {};   // 生理假一天算一次（PAY_MENSTRUAL_DAY_FROM 起）：同一天幾列（含兩家店都記）只算 1，時數空白也算 1\n"
 ],
 [
  "    const mensSeen = {};   // 生理假一天算一次（PAY_MENSTRUAL_DAY_FROM 起）：同一天幾列（含兩家店都記）只算 1，時數空白也算 1\n    const hist = payHistDedup_(empStores[emp] || [stA], payStore(e.store), HKB);   // 同一張打卡表只讀一次（2026-12-01 主管：只算薪資主檔那一家）\n    const skipM = payMirrorSkipFn_(hist, leavesOf, leaveOk, HKB);\n    hist.forEach(function (st2) {\n      leavesOf(st2).forEach(function (l) {\n",
  "    const mensSeen = {};   // 生理假一天算一次（PAY_MENSTRUAL_DAY_FROM 起）：同一天幾列（含兩家店都記）只算 1，時數空白也算 1\n    payHistDedup_(empStores[emp] || [stA], payStore(e.store), HKB).forEach(function (st2) {   // 同一張打卡表只讀一次（2026-12-01 主管：只算薪資主檔那一家）\n      leavesOf(st2).forEach(function (l) {\n"
 ],
 [
  "        if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;\n        if (skipM(l)) return;\n        const d = normCellDate(l['日期']);\n",
  "        if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;\n        const d = normCellDate(l['日期']);\n"
 ],
 [
  "      let prior = 0;\n      hist.forEach(function (st2) {   // 同上（同一份清單）\n        leavesOf(st2).forEach(function (l) {\n",
  "      let prior = 0;\n      payHistDedup_(empStores[emp] || [stA], payStore(e.store), HKB).forEach(function (st2) {   // 同上\n        leavesOf(st2).forEach(function (l) {\n"
 ],
 [
  "          if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;\n          if (skipM(l)) return;   // 同上 ②\n          const d = normCellDate(l['日期']);\n",
  "          if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;\n          const d = normCellDate(l['日期']);\n"
 ],
 [
  "  let HK_ = null; const HKB = function () { return HK_ || (HK_ = payHistKeyCtx_()); };   // 歷任單位去重的識別快取（有人兩個以上才建）\n  const leaveCache = {}, leaveOk = {};   // leaveOk：這家 leave 這次讀取沒丟錯（鏡像列防線用，payMirrorSkipFn_）\n  function leavesOf(st) {\n",
  "  let HK_ = null; const HKB = function () { return HK_ || (HK_ = payHistKeyCtx_()); };   // 歷任單位去重的識別快取（有人兩個以上才建）\n  const leaveCache = {};\n  function leavesOf(st) {\n"
 ],
 [
  "    var rows = [];\n    try { rows = payClockRead(st, 'leave'); leaveOk[st] = true; }\n    catch (e) { rows = []; }   // 某店試算表暫時開不起來不該讓整頁掛掉\n",
  "    var rows = [];\n    try { rows = payClockRead(st, 'leave'); }\n    catch (e) { rows = []; }   // 某店試算表暫時開不起來不該讓整頁掛掉\n"
 ],
 [
  "    const myAnnualLeaves = [];\n    // 總部鏡像列：來源那家這次確實讀到時不算（正本在那裡；原本會再加「指到總部打卡表的歷任代號數」份）；讀不到或不在歷任清單＝照舊算（2026-11-30／12-02，同補休帳 PR #252；payMirrorSkipFn_）\n    const hist = payHistDedup_(empStores[String(e.emp_id)] || [stA], payStore(e.store), HKB);   // 同一張打卡表只讀一次（2026-12-01 主管：只算薪資主檔那一家）\n    const skipM = payMirrorSkipFn_(hist, leavesOf, leaveOk, HKB);\n    hist.forEach(function (st2) {\n      leavesOf(st2).forEach(function (l) {\n",
  "    const myAnnualLeaves = [];\n    payHistDedup_(empStores[String(e.emp_id)] || [stA], payStore(e.store), HKB).forEach(function (st2) {   // 同一張打卡表只讀一次（2026-12-01 主管：只算薪資主檔那一家）\n      leavesOf(st2).forEach(function (l) {\n"
 ],
 [
  "        if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;\n        if (skipM(l)) return;\n        if (String(l['假別'] || '').indexOf('特') === -1) return;\n",
  "        if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;\n        if (String(l['假別'] || '').indexOf('特') === -1) return;\n"
 ],
 [
  "/** 總部鏡像列：Mirror.gs 從別家打卡表（央廚）抄進本表的列（mirror_src 有值）。正本在來源那家，跨店加總時不算。\n *  補休帳（payCompUsedRows_）、當日出勤滿 10 小時（payDayLoadOver_）、特休已用與年度上限已用（經 payMirrorSkipFn_）共用這一個判斷。\n *  ⚠ 補休帳直接排除：歷任單位沒有來源那家時，正本不在讀的範圍＝那幾筆讀不到（見 PR #252 說明的殘餘風險）；特休與年度上限有防線（payMirrorSkipFn_）。\n *    補休帳刻意不加這道防線（2026-12-02 大腦定案）：賺到的補休（加班單）也在來源那家，來源不在歷任清單時兩邊都讀不到；只把鏡像列的「已用」算進去\n *    會變成假的負餘額、擋鎖月（比現行更糟）。來源讀取失敗時補休帳本來就標讀不全（empErr；鎖月對選舉假名單上的人回 recheck_failed）。回歸測試見 tests/comp-mirror-once.test.js 第 5 段。 */\nfunction payIsMirrorRow_(r) { return !!String((r && r.mirror_src) || '').trim(); }\n",
  "/** 總部鏡像列：Mirror.gs 從別家打卡表（央廚）抄進本表的列（mirror_src 有值）。正本在來源那家，跨店加總時不算。\n *  補休帳（payCompUsedRows_）與當日出勤滿 10 小時（payDayLoadOver_）共用這一個判斷。 */\nfunction payIsMirrorRow_(r) { return !!String((r && r.mirror_src) || '').trim(); }\n"
 ],
 [
  "function payIsMirrorRow_(r) { return !!String((r && r.mirror_src) || '').trim(); }\n/** 特休已用（payAnnualInfo）、年度上限已用與婚假期限（payLeaveUsedBefore）：鏡像列跳不跳（PR 253；2026-12-02 防線）。\n *  只有 mirror_src 指的來源那家「這次會讀、而且讀成功」才跳過（正本在那裡、會從那裡算到）；\n *  其他情形——來源不在 hist、那家讀取丟錯（leavesOf 吞成空）、沒設打卡表（回空）、沒有 leave 分頁——照改版前算進去（鏡像列是唯一一份）。\n *  hist＝呼叫端實際要逐一讀的單位清單（payHistDedup_ 之後）。這裡先照 hist 的順序把每家讀過一次（leavesOf 有快取：\n *  呼叫端接著照同一順序逐家讀＝讀取次數與順序跟改版前相同），才知道來源那家讀得怎樣。\n *  「會讀」：hist 裡有代碼（去空白、不分大小寫）跟 mirror_src 相同，或兩者開的是同一份表（payHistRawKey_，同 payHistDedup_ 的合併依據：來源被併到別的代號下也算）。\n *  「讀成功」：那個代碼 leaveOk（讀取沒丟錯）、payHasClock（有打卡表）、分頁存在（payClockMissing_）。L＝payHistKeyCtx_ 或回傳它的函式（要用到才建）。\n *  回 function(l)：true＝這列不算。 */\nfunction payMirrorSkipFn_(hist, leavesOf, leaveOk, L) {\n  const memo = {};\n  let read = false;\n  return function (l) {\n    if (!payIsMirrorRow_(l)) return false;\n    const src = String(l.mirror_src).trim(), up = src.toUpperCase();\n    if (up in memo) return memo[up];\n    if (!read) { (hist || []).forEach(function (c) { leavesOf(c); }); read = true; }\n    let ctx = null, srcKey = '';\n    memo[up] = (hist || []).some(function (c) {\n      const cc = String(c);\n      let same = cc.trim().toUpperCase() === up;\n      if (!same) {\n        if (!ctx) { ctx = typeof L === 'function' ? L() : L; srcKey = payHistRawKey_(src, ctx) || payHistRawKey_(up, ctx); }\n        same = !!srcKey && payHistRawKey_(cc, ctx) === srcKey;\n      }\n      return same && leaveOk[cc] === true && payHasClock(cc) && !payClockMissing_(cc, 'leave');\n    });\n    return memo[up];\n  };\n}\n/** 補休已用的來源列（月補休帳、期間補休帳共用；2026-11-29 修鏡像列重複計）。\n",
  "function payIsMirrorRow_(r) { return !!String((r && r.mirror_src) || '').trim(); }\n/** 補休已用的來源列（月補休帳、期間補休帳共用；2026-11-29 修鏡像列重複計）。\n"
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
