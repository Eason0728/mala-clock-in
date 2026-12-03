/* 「主檔工號＝名冊上別人的帳號」提醒（payIdClash_＋payroll_month 的 id_clash 一行，2026-12-02）從 Payroll.gs 拿掉之後的原始碼。
 * 給「跟某個舊基準逐字相同／改動範圍清點」那幾支測試用：它們守的是別的功能沒動到金額／回應，
 * 本提醒的行為由 tests/pay-id-clash-warn.test.js 守（含「拿掉這兩處之後整份 Payroll.gs 與比對基準逐字相同」；基準原為 336f00a，2026-12-03 換到 afb860c）。
 * 拿不掉（原句對不上）就丟錯，不會靜靜放過。 */
'use strict';
module.exports = function stripIdClash(src) {
  const rules = [
    [/\n\n\/\*\* 主檔工號＝打卡名冊上另一個人（姓名不同，含停用帳號）的帳號代碼[\s\S]*?\nfunction payIdClash_\(st, ym, master\) \{[\s\S]*?\n  return out;\n\}/, ''],
    [/\n  \{ let ic = null; try \{ ic = \(run && run\.status === 'final'\) \? null : payIdClash_\(stM, ym, masterM\);[^\n]*/, ''],
  ];
  let s = src;
  rules.forEach((r) => { if (!r[0].test(s)) throw new Error('strip-id-clash：找不到要拿掉的句子 ' + r[0]); s = s.replace(r[0], r[1]); });
  return s;
};
