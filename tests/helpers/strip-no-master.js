/* 「薪資計算頁提醒沒有薪資主檔的人」（2026-12-28，payNoMaster_、payroll_month 多帶 no_master／no_master_error）從 Payroll.gs 拿掉之後的原始碼
 * （＝改動前 daf41fb 的寫法）。給「跟某個舊基準逐字相同／頂層函式清單」那幾支測試用（strip-attach-owner 開頭先套這個）；
 * 本功能的行為由 tests/no-master-warn.test.js 守。
 * 只扣三處：起訖註解包住的 payNoMaster_ 整段、handlePayrollMonth 裡呼叫它的那段、回應多帶的兩個欄位。
 * 原始碼裡完全沒有本功能（舊版、Code.gs、同一條鏈上已經扣過一次）＝原樣回傳。
 * 只要有本功能的痕跡，起訖註解找不到或不只一處、三處對不上、扣完跟 daf41fb 不是逐位元組相同 → 一律丟錯，不會靜靜放過。
 * 之後 Payroll.gs 再加新功能：新功能的 strip 要接在本支「之前」先扣掉，這裡的逐位元組比對才會成立。 */
'use strict';
const cp = require('child_process'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..', '..');
const BASE_COMMIT = 'daf41fb';
const BEGIN = '/* ═════ 沒有薪資主檔的提醒（2026-12-28）：唯讀，只有 handlePayrollMonth 呼叫 ═════ */\n';
const END = '/* ═════ 沒有薪資主檔的提醒 END ═════ */\n\n';
const TRACES = [BEGIN, END, 'payNoMaster_', 'noMasterErr'];
// 起訖註解之間整段的指紋：有人在段落裡加別的東西，扣掉後比對看不到，所以釘住。刻意改 payNoMaster_ 時重算更新，並在 commit 說明。
const SECTION_SHA1 = 'e2d088f8bc30fbaf647571390d2945828561f00a';
const PAIRS = [
  ["  // 本月在本店打卡卻沒有薪資主檔的人（只提醒）；檢查不了要講，不可以當成沒有缺漏\n"
    + "  let noMaster = [], noMasterErr = false;\n"
    + "  try { noMaster = payNoMaster_(stM, ym, CUT, payRead('master')); } catch (e) { noMasterErr = true; Logger.log('no_master check: ' + e); }\n",
  ''],
  ["           zero_ratio_with_data: zeroRows.length ? zeroRows : undefined,\n"
    + "           no_master: noMaster.length ? noMaster : undefined,   // 沒有就不帶（回應形狀與改版前相同）\n"
    + "           no_master_error: noMasterErr || undefined };\n",
  "           zero_ratio_with_data: zeroRows.length ? zeroRows : undefined };\n"],
];
const count = (s, part) => s.split(part).length - 1;
let BASE = null;
function base() {
  if (BASE === null) {
    BASE = cp.execFileSync('git', ['-C', ROOT, 'show', BASE_COMMIT + ':apps-script/Payroll.gs'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });   // 取不到基準（淺 clone）＝丟錯
  }
  return BASE;
}
module.exports = function stripNoMaster(src) {
  let s = String(src);
  if (!TRACES.some(function (t) { return s.indexOf(t) >= 0; })) return s;
  const bad = function (why) { throw new Error('strip-no-master：' + why + '，請更新 tests/helpers/strip-no-master.js'); };
  if (count(s, BEGIN) !== 1 || count(s, END) !== 1) bad('起訖註解要剛好各一處（起 ' + count(s, BEGIN) + '、訖 ' + count(s, END) + '）');
  const a = s.indexOf(BEGIN), b = s.indexOf(END);
  if (b < a) bad('起訖註解順序顛倒');
  const fns = s.slice(a, b).match(/^function [A-Za-z0-9_]+/gm) || [];
  if (fns.length !== 1 || fns[0] !== 'function payNoMaster_') bad('區段裡只能有 payNoMaster_ 一支（現在是 ' + (fns.join('、') || '沒有') + '）');
  const sha = crypto.createHash('sha1').update(s.slice(a, b)).digest('hex');
  if (sha !== SECTION_SHA1) bad('起訖註解之間的內容變了（sha1 ' + sha.slice(0, 12) + '，釘住的是 ' + SECTION_SHA1.slice(0, 12) + '）');
  s = s.slice(0, a) + s.slice(b + END.length);
  PAIRS.forEach(function (p) {
    if (count(s, p[0]) !== 1) bad('片段要剛好一處（現在 ' + count(s, p[0]) + ' 處）：' + p[0].slice(0, 50));
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (s !== base()) bad('扣完跟 ' + BASE_COMMIT + ' 不是逐位元組相同');
  return s;
};
