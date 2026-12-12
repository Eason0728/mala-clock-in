/* 「匯款清單薪資分頁」（2026-12-09，payroll_net_list／payroll_bank_*、主檔 bank_json）從 Payroll.gs 拿掉之後的原始碼（＝改動前 main 的寫法）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-batch-read、strip-job-allow 開頭先套這個，所以經過它們的鏈都會一起拿掉）；
 * 本功能的行為由 tests/remit-salary.test.js 守（含「拿掉後跟 main 逐位元組相同」）。
 * 已經是舊寫法就原樣回傳；只改掉一部分（對不上）就丟錯，不會靜靜放過。 */
'use strict';
const BEGIN = '/* ═══════════════════ 匯款清單「薪資」分頁（2026-12-09';
const END = '/* ═══════════════════ 匯款清單「薪資」分頁 END ═══════════════════ */\n\n';
const PAIRS = [
 [
  "var PAY_LATE_COLS_ = { master: ['job_allow', 'bank_json'] };   // bank_json（2026-12-09 匯款清單薪資分頁）：同仁匯款帳戶，只有 payroll_bank_set 會寫，見「匯款清單薪資分頁」一節\n",
  "var PAY_LATE_COLS_ = { master: ['job_allow'] };\n"
 ],
 [
  "    if (r && Object.prototype.hasOwnProperty.call(r, 'bank_json')) r = payBankOmit_(r);   // 匯款帳戶（2026-12-09）：主檔回應一律不帶（另走 payroll_bank_get），沒有帳戶欄時回應跟改版前逐位元組相同\n",
  ""
 ],
 [
  "      payBankKeep_(cur, mine, stMs);   // 匯款帳戶（2026-12-09）：一律沿用試算表現有值，送來的不採信（只有 payroll_bank_set 能改）\n",
  ""
 ],
 [
  "  if (action === 'payroll_net_list' && !String(body.store == null ? '' : body.store).trim()) return null;   // 匯款清單薪資（2026-12-09）：沒帶門市＝handler 只回負責門市（payNetScope_）\n",
  ""
 ],
 [
  "  if (action === 'payroll_input_set' || action === 'payroll_leave_event_set' || action === 'payroll_bonus_set' || action === 'payroll_support_decide' || action === 'payroll_hol_emp_set' || action === 'payroll_bank_set') {\n",
  "  if (action === 'payroll_input_set' || action === 'payroll_leave_event_set' || action === 'payroll_bonus_set' || action === 'payroll_support_decide' || action === 'payroll_hol_emp_set') {\n"
 ],
 [
  "      : (action === 'payroll_support_decide' || action === 'payroll_bank_set') ? [body.emp_id]\n",
  "      : action === 'payroll_support_decide' ? [body.emp_id]\n"
 ],
 [
  "      if (Array.isArray(payScopeOf_(body)) && action !== 'payroll_audit_get' && !(action === 'payroll_net_list' && !String(body.store == null ? '' : body.store).trim())) {   // 匯款清單薪資（2026-12-09）沒帶門市＝負責的全部門市，同樣不補預設店   // 操作紀錄的 store 可以空白（＝負責的全部門市），不能被補成預設店\n",
  "      if (Array.isArray(payScopeOf_(body)) && action !== 'payroll_audit_get') {   // 操作紀錄的 store 可以空白（＝負責的全部門市），不能被補成預設店\n"
 ],
 [
  "  const e = new Error('薪資主檔後加的欄位（職務加給 job_allow、匯款帳戶 bank_json）對不上，這次沒有儲存：' + info.why + '。請在試算表 payroll_master 整理表頭後再存。');\n",
  "  const e = new Error('薪資主檔的職務加給欄位對不上，這次沒有儲存：' + info.why + '。請在試算表 payroll_master 整理表頭後再存。');\n"
 ],
 [
  "  payroll_net_list:        handlePayrollNetList,      // 匯款清單薪資分頁（2026-12-09）：已鎖定月份每人實付，純讀取\n  payroll_bank_get:        handlePayrollBankGet,      // 員工設定：本店同仁匯款帳戶＋最近修改紀錄，純讀取\n  payroll_bank_set:        handlePayrollBankSet,      // 員工設定：改一位同仁的匯款帳戶（記 payroll_bank_log＋操作紀錄）\n  payroll_bank_reveal:     handlePayrollBankReveal,   // 匯款清單薪資分頁：看某店某月帳號全碼（記操作紀錄）\n",
  ""
 ]
];
module.exports = function stripRemitSalary(src) {
  // 2026-12-09：健保眷屬人數（health_dep，mala-clock-in #318）疊在本功能之後（也用到同一組後加欄的行），所以先拿掉它、回到匯款版；原始碼本來就沒有它＝原樣回傳
  let s = require('./strip-health-dep')(String(src));
  const a = s.indexOf(BEGIN), b = s.indexOf(END);
  const hit = PAIRS.filter(function (p) { return s.indexOf(p[0]) >= 0; }).length;
  if (a < 0 && b < 0 && hit === 0) return s;
  if (a < 0 || b < a || s.indexOf(BEGIN, a + 1) >= 0 || hit !== PAIRS.length) {
    throw new Error('strip-remit-salary：Payroll.gs 的匯款清單薪資分頁對不上（區段 ' + a + '/' + b + '、片段 ' + hit + '/' + PAIRS.length + '），請更新 tests/helpers/strip-remit-salary.js');
  }
  s = s.slice(0, a) + s.slice(b + END.length);
  PAIRS.forEach(function (p) {
    if (s.split(p[0]).length !== 2) throw new Error('strip-remit-salary：片段不是剛好一處：' + p[0].slice(0, 60));
    s = s.replace(p[0], function () { return p[1]; });
  });
  return s;
};
