/* 鎖月擋「核定之後又核准的單、還沒重新核定」（2026-12-10，payRedoDays_／redo_lock_bypass_set）從 Payroll.gs 拿掉之後的原始碼（＝改動前 f66c407，逐位元組）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-rest-over-src 開頭先套這個，所以整條 strip 鏈都會先拿掉本段）；本功能的行為由 tests/redo-lock.test.js 守。
 * 本功能在 Payroll.gs 只有三處：①函式區段（BEGIN／END 標記之間，接在 payLeaveMismatchLine_ 後面）②鎖定流程裡請假對帳之後的一段 ③PAYROLL_HANDLERS 掛管理動作的一行。
 * 已經是舊寫法就原樣回傳；只剩一部分（三處不是剛好各 1 次）就丟錯，不會靜靜放過。 */
'use strict';
const SEC_BEGIN = '\n/* ═══════════════════ 鎖月擋：核定之後又核准的單、還沒重新核定（2026-12-10）BEGIN ═══════════════════';
const SEC_END = '/* ═══════════════════ 鎖月擋：核定之後又核准的單 END ═══════════════════ */\n';
const FIN = "  /* 核定之後又核准的單、還沒重新核定不能鎖定（2026-12-10 主管「開工，都照推薦」題 1A、題 6；PAY_REDO_FROM 起；R1 加班單沒算進核定、R3 跟別的帳號的出差／請假重疊）。\n     直接讀現在的核定與申請單（不看草稿）；讀不到＝不鎖、請再按一次（不當成沒有）。緊急關閉＝redo_lock_bypass_set。解鎖不擋。 */\n  if (lock && payRedoOn_(ym) && !payRedoBypassed_()) {\n    let rd;\n    try { rd = payRedoLock_(ym, stF); } catch (err) { return { ok: false, error: 'redo_check_failed', message: '檢查「核定之後又核准的單」失敗，這次沒有鎖定，請再按一次：' + err }; }\n    if (rd) return rd;\n  }\n";
const HOOK = "PAYROLL_HANDLERS.redo_lock_bypass_set = handlePayRedoBypassSet_;   // 緊急關閉「核定之後又核准的單」鎖月擋（2026-12-10；光復指令碼屬性滿 50 個，同 trip_cover_set 掛在包裝之後、自己驗金鑰與範圍）\n";
const cnt = (s, x) => s.split(x).length - 1;
module.exports = function stripRedoLock(src) {
  src = require('./strip-attach-owner')(src);   // 附件收緊（2026-12-22）：每條 strip 鏈的根先把它拿掉
  let s = String(src);
  const n = [cnt(s, SEC_BEGIN), cnt(s, SEC_END), cnt(s, FIN), cnt(s, HOOK)];
  if (n.every((x) => x === 0)) return s;
  if (!n.every((x) => x === 1)) throw new Error('strip-redo-lock：三處出現次數 ' + n.join('/') + '（要各剛好 1 次，或都 0 次）');
  const a = s.indexOf(SEC_BEGIN), b = s.indexOf(SEC_END);
  if (b < a) throw new Error('strip-redo-lock：區段標記順序不對');
  s = s.slice(0, a) + s.slice(b + SEC_END.length);
  return s.replace(FIN, '').replace(HOOK, '');
};
