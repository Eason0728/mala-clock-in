/* 註解裡的同仁姓名改成員工代碼（2026-12-28，本 repo 公開）在 Payroll.gs 改的那一行，換回改前的原文（＝mala-clock-in d0e35b5）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-attach-owner 開頭先套這個，所以整條 strip 鏈都會先換回）。
 * 原文不抄在這裡（抄了姓名又回到公開程式裡）：從 git 歷史的固定版本讀那一行。CI 用 fetch-depth 0。
 * 只換「跟改後寫法整行一字不差」的那一行；沒有那一行（舊版、Code.gs）＝原樣回傳；出現兩次以上丟錯。 */
'use strict';
const cp = require('child_process');
const BASE = 'd0e35b54566b1861b571b6ae2b56f4960bc60f8d';
const HEAD_ = '     沿用會讓忘刷那天照樣扣 100（';
const TAIL_ = ' 2026-09 實例：手動列 1 天、新口徑 0 天）。\n';
const NEW_LINE = '\n' + HEAD_ + 'CF01' + TAIL_;
let orig = null;
function origLine() {
  if (orig === null) {
    const src = cp.execFileSync('git', ['-C', __dirname, 'show', BASE + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
    const hit = src.split('\n').filter((l) => (l + '\n').startsWith(HEAD_) && (l + '\n').endsWith(TAIL_));
    if (hit.length !== 1) throw new Error('strip-name-redact：基準版 ' + BASE.slice(0, 7) + ' 找到 ' + hit.length + ' 行原文，應該剛好 1 行');
    orig = '\n' + hit[0] + '\n';
  }
  return orig;
}
module.exports = function stripNameRedact(src) {
  const s = String(src), parts = s.split(NEW_LINE);
  if (parts.length === 1) return s;
  if (parts.length !== 2) throw new Error('strip-name-redact：改後那一行出現 ' + (parts.length - 1) + ' 次');
  const o = origLine();
  return parts[0] + o + parts[1];
};
