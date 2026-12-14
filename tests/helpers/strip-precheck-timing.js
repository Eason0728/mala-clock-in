/* 核定前檢查補計時（2026-12-14，mala-clock-in 診斷分支 diag/lzl-precheck-slow）從 Code.gs 拿掉之後的原始碼（逐段換回改動前的原文）。
 * 給「Code.gs 跟某個舊基準逐位元組相同」那幾支守門測試用：它們守的是別的功能沒動到 Code.gs；計時本身由 tests/precheck-timing.test.js 守。
 * 每一段都要剛好出現一次，對不上就丟錯，不會靜靜放過。已經是舊寫法＝原樣回傳。
 * 要先用這支、再用 strip-leave-allow-cache（計時改到了暫存那段的幾行，先拿掉計時才對得上暫存那支 helper 的原文）。 */
'use strict';
const HUNKS = [
  ["// 只檢查分段計時：哪一位同仁（第幾位，從 0 數）正在跑。chkTE_ 同時記總和 k 與這位的 k@N（只給新增的計時段用，看出是誰慢）\nvar CHECK_EMP_ = null;\nfunction chkTE_(k, ms) { chkT_(k, ms); var e = typeof CHECK_EMP_ !== 'undefined' ? CHECK_EMP_ : null; if (e !== null && typeof CHECK_T_ !== 'undefined' && CHECK_T_) chkT_(k + '@' + (e + 1), ms); }\n", ''],
  ['function handleMgrApprove(body) {\n  var tHm = Date.now();   // 只檢查分段計時（2026-12-14）：進來到綁單檢查前花的時間（含已計時的讀表，離線扣掉）\n', 'function handleMgrApprove(body) {\n'],
  ["    var tBd = Date.now();   // 只檢查分段計時（2026-12-14）：綁單檢查（最多叫 3 次）整段\n    if (typeof chkTE_ === 'function') chkTE_('pre_bind', tBd - tHm);\n", ''],
  ["    if (typeof chkTE_ === 'function') chkTE_('bind_total', Date.now() - tBd);\n", ''],
  ["  if (ck && leaveAllowCacheHit_(ck, checkOnly === true)) { if (typeof chkTE_ === 'function') chkTE_('leave_allow_hit', 1); return true; }\n  var tLA = Date.now();   // 只檢查分段計時（2026-12-14）：問薪酬端每次 12–18 秒，量它佔了每人多少、問了幾次\n", '  if (ck && leaveAllowCacheHit_(ck, checkOnly === true)) return true;\n'],
  ["    if (typeof chkTE_ === 'function') { chkTE_('leave_allow', Date.now() - tLA); chkTE_('leave_allow_n', 1); }\n", ''],
  ["  } catch (err) { if (typeof chkTE_ === 'function') chkTE_('leave_allow_err', Date.now() - tLA); return false; }", '  } catch (err) { return false; }'],
];
module.exports = function stripPrecheckTiming(src) {
  const found = HUNKS.filter(function (h) { return src.indexOf(h[0]) >= 0; }).length;
  if (found === 0) return src;
  if (found !== HUNKS.length) throw new Error('strip-precheck-timing：只找到 ' + found + '/' + HUNKS.length + ' 處');
  let s = src;
  HUNKS.forEach(function (h) {
    if (s.split(h[0]).length !== 2) throw new Error('strip-precheck-timing：有一段不是剛好出現一次');
    s = s.replace(h[0], function () { return h[1]; });
  });
  return s;
};
