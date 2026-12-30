/* 特休讀取失敗旗標（2026-12-31，fix/annual-left-read-bad）從 Payroll.gs 拿掉之後的原始碼。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-pt-annual-2027 開頭先套這個）；本改動的行為由 tests/annual-left-read-bad.test.js 守。
 * 新寫法要剛好出現一次；沒有＝原樣回傳。 */
'use strict';
const NEW = "  // 請假分頁讀失敗時 payAnnualInfo 照樣回數字（已用當 0、剩餘虛高）：payClockRead 有記下，帶 read_bad 讓薪資頁標「讀取失敗」\n" +
  "  const readBad = Object.keys(PAY_SF_READ_BAD).filter(function (k) { return /^clockerr\\|.*\\|leave$/.test(k); });\n" +
  "  return Object.assign({ ok: true, store: st, ym: ym, annual: annual }, readBad.length ? { read_bad: readBad } : {});\n";
const OLD = "  return { ok: true, store: st, ym: ym, annual: annual };\n";
module.exports = function stripAnnualReadBad(src) {
  const s = String(src), n = s.split(NEW).length - 1;
  if (n > 1) throw new Error('strip-annual-read-bad：出現 ' + n + ' 次（要剛好 1 次）');
  return n ? s.replace(NEW, () => OLD) : s;
};
