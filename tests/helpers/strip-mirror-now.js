/* 立刻同步（feat/mirror-now，2026-12-01）在 Payroll.gs 只加了 PAYROLL_HANDLERS 裡的三行（註解＋payroll_mirror_status、payroll_mirror_now 兩個掛載）。
 * 別包的「改動範圍清點」（跟某個舊基準逐字比）先用這支拿掉這三行再比；這三行本身與 MirrorNow.gs 由 tests/mirror-now.test.js 守。
 * 沒有這三行（main 上）＝原樣回傳。用的地方：tests/att-save-no-freeze.test.js §7、tests/director-exempt.test.js ②（2026-12-02 換基準到 ac19b97＋PR 274 時加）。
 * tests/helpers/comp-ot-strip.js 裡有同一條規則的副本（12/01 先寫的，沒改它以免動到已審過的檔）；改這三行時兩邊一起改。 */
'use strict';
const MIRROR_NOW_RE = /\n  \/\/ 立刻同步（MirrorNow\.gs，2026-12-01）[^\n]*\n  payroll_mirror_status: [^\n]*\n  payroll_mirror_now: [^\n]*/;
module.exports = function stripMirrorNow(src) { return String(src).replace(MIRROR_NOW_RE, ''); };
module.exports.MIRROR_NOW_RE = MIRROR_NOW_RE;
