/* 「網頁版我的薪資只看本人的薪資列」（payMyPayslipFor_ 改用 LineHub.gs lineHubPayRuns_，2026-12-04）從 Payroll.gs 拿掉之後的原始碼（＝改動前的寫法）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-att-note 開頭先套這個，所以任何套用順序都行）；本功能的行為由 tests/web-payslip-identity.test.js 守。
 * 已經是舊寫法就原樣回傳；只改掉一半（對不上）就丟錯，不會靜靜放過。 */
'use strict';
const BEGIN = '  // 哪些薪資列是本人的：跟 LINE 薪資明細同一個判斷';
const END = '  const run = mineRuns.filter(function (r) { return String(r.ym) === ym; })[0];\n';
const OLD = `  const run = payRead('run').filter(function (r) {
    return String(r.ym) === ym && String(r.emp_id) === String(me.emp_id) && payStore(r.store) === stMy;
  })[0];
`;
module.exports = function stripWebPayslip(src) {
  const s = require('./strip-att-own-unit')(require('./strip-att-support')(src)), a = s.indexOf(BEGIN), b = s.indexOf(END);
  if (a < 0 && b < 0 && !s.includes('mineRuns')) return s;
  if (a < 0 || b < a || b - a > 900) throw new Error('strip-web-payslip：找不到要拿掉的段落');
  return s.slice(0, a) + OLD + s.slice(b + END.length);
};
module.exports.OLD = OLD;
