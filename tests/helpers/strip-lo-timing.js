/* 請假選項計時（2026-12-12，perf/leave-opt-timing）從 Payroll.gs 拿掉之後的原始碼（還原成 origin/main 8907935、sha1 13ffa16d）。
 * 給「跟某個舊基準逐字相同」的守門測試用：串在 strip-health-dep.js 開頭，所有用它的測試會自動拿掉這一段。
 * 要拿掉三種東西，每一種都要「剛好都在」或「全部都不在」，只在一部分＝丟錯，不會靜靜放過：
 *   1. BEGIN／END 之間那一整段（payTmBeginProbe_、payTmProbeWrap_），連同後面空一行
 *   2. 掛上包裝的那一行 payTmProbeWrap_(PAYROLL_HANDLERS);
 *   3. handlePayrollLeaveOptions 裡 9 行記號（8 個 payTmMark_('lo.*') ＋ payTmCnt_('lo.emp'…)，每行獨立、結尾 // 請假選項計時）
 * 原始碼本來就沒有（舊基準）＝原樣回傳。 */
'use strict';
const BEGIN = '/* ═══════════════════ 請假選項計時（2026-12-12，只量不改；請求欄位 tm_probe）BEGIN ═══════════════════';
const END = '/* ═══════════════════ 請假選項計時 END ═══════════════════ */';
const WRAP_RE = /^payTmProbeWrap_\(PAYROLL_HANDLERS\);[^\n]*\n/gm;
const MARK_RE = /^[ \t]*payTm(?:Mark|Cnt)_\('(lo\.[a-z_]+)'[^\n]*\);[ \t]*\/\/ 請假選項計時\n/gm;
const MARKS = ['lo.auth', 'lo.types_cfg', 'lo.master_span', 'lo.flat', 'lo.book_new', 'lo.usage', 'lo.comp', 'lo.locked', 'lo.emp'];
module.exports = function stripLoTiming(src) {
  src = require('./strip-attach-owner')(src);   // 附件收緊（2026-12-22）：每條 strip 鏈的根先把它拿掉
  let s = String(src);
  const a = s.indexOf(BEGIN), b = s.indexOf(END);
  const wraps = s.match(WRAP_RE) || [];
  const marks = []; let mm; MARK_RE.lastIndex = 0;
  while ((mm = MARK_RE.exec(s))) marks.push(mm[1]);
  if (a < 0 && b < 0 && !wraps.length && !marks.length) return s;   // 本來就沒有
  const bad = a < 0 || b < a || s.indexOf(BEGIN, a + 1) >= 0 || s.indexOf(END, b + 1) >= 0 || wraps.length !== 1 ||
    marks.slice().sort().join() !== MARKS.slice().sort().join();
  if (bad) throw new Error('strip-lo-timing：請假選項計時對不上（區段 ' + a + '/' + b + '、掛載 ' + wraps.length + '、記號 ' + marks.length + '/' + MARKS.length + '），請更新 tests/helpers/strip-lo-timing.js');
  const tail = s.slice(b + END.length);
  if (tail.slice(0, 2) !== '\n\n') throw new Error('strip-lo-timing：END 後面不是空一行');
  s = s.slice(0, a) + tail.slice(2);
  s = s.replace(WRAP_RE, '').replace(MARK_RE, '');
  if (/payTmProbe|payTmBeginProbe_|tm_probe|請假選項計時/.test(s)) throw new Error('strip-lo-timing：拿完還有請假選項計時的字樣');
  return s;
};
