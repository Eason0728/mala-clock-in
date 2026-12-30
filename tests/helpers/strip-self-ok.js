/* 本人確認 self_ok（2026-12-30，payroll_leave_options 的 self_check）從 Payroll.gs 拿掉之後的原始碼（還原成 origin/main d0e35b5）。
 * 給「跟某個舊基準逐字相同／頂層函式清單」那幾支守門測試用：它們守的是別的功能沒動到；本功能由 tests/leave-options-self-ok.test.js 守。
 * 接在 strip-attach-owner.js（每條 strip 鏈的根）最前面。三處要「剛好都在」或「全部都不在」，只在一部分＝丟錯。 */
'use strict';
const FN = /\/\*\* 本人確認（2026-12-30 (?:(?!\*\/)[\s\S])*\*\/\nfunction paySelfOk_\([\s\S]*?\n}\n\n/g;
const CALL = /  \/\/ self_ok（2026-12-30）[^\n]*\n  const selfOk = [^\n]*\n/g;
const TAIL = ", selfOk ? { self_ok: true } : {});";
module.exports = function stripSelfOk(src) {
  const s = String(src);
  const n = [(s.match(FN) || []).length, (s.match(CALL) || []).length, s.split(TAIL).length - 1];
  if (!n.some(Boolean)) return s;
  if (n.join() !== '1,1,1') throw new Error('strip-self-ok：本人確認對不上（函式、呼叫、回應 ' + n.join('/') + '，應為 1/1/1），請更新 tests/helpers/strip-self-ok.js');
  const o = s.replace(FN, '').replace(CALL, '').replace(TAIL, ');');
  if (/self_?ok|self_check/i.test(o)) throw new Error('strip-self-ok：拿完還有本人確認的字樣');
  return o;
};
