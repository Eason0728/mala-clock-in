/* 薪資頁加速第一包（perf/pay-read-batch-shadow：G1 補記、G2 只開一次、PAY_BATCH_SHADOW 雙讀比對）的「合併前主線」固定 commit。
 * 用途：本包疊在主線上之後，幾支「改動範圍逐字清點」的測試（att-save-no-freeze §7、comp-xstore 第 8 節、director-exempt ②、
 * pay-read-batch-shadow 本身）在工作樹看得到 paySelfSS_ 時，改拿這個固定 commit 的 Payroll.gs 清點（本包自己的範圍由
 * tests/pay-read-batch-shadow.test.js 六守：工作樹拿掉本包的行後＝這個 commit 逐字相同）。不用會變動的 origin/main。
 *
 * 本包每次換基準（merge 新主線）只改這裡兩個值：
 *   REF  ＝ merge 進來的那個 commit 完整 sha（主線頭，或已含主線的待合併 PR 頭）
 *   SHA1 ＝ git show <REF>:apps-script/Payroll.gs | shasum | cut -c1-12
 * 2026-12-02 晚：031e860（PR 274 feat/dir-dup-warn 頭，已含 main ac19b97：#269／#270／#272／#273）→ cf0a53071466。
 * 之前：6d760db（15b2e54b29ac，2026-12-02 凌晨）。 */
'use strict';
const path = require('path'), crypto = require('crypto'), cp = require('child_process');
const REF = '031e860fb423a2eae48e6d0e16d0792ffb243e40', SHA1 = 'cf0a53071466';
/** 讀固定 commit（或 env 覆蓋的 ref）的 Payroll.gs；沒有覆蓋時 sha1 對不上就丟錯（不靜靜放過）。 */
function src(envRef) {
  const ref = envRef || REF;
  const s = cp.execFileSync('git', ['-C', path.join(__dirname, '..', '..'), 'show', ref + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!envRef && crypto.createHash('sha1').update(s).digest('hex').slice(0, 12) !== SHA1) throw new Error('bshadow-base：' + ref.slice(0, 7) + ' 的 Payroll.gs sha1 不是 ' + SHA1);
  return s;
}
module.exports = { REF, SHA1, src };
