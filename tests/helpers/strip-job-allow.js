/* 職務加給（job_allow，2026-12-02）從 Payroll.gs 拿掉之後的原始碼（逐句換回改版前的原句）。
 * 給「跟某個舊基準逐字相同」那幾支測試用：它們守的是別的功能沒動到金額／回應／試算表格子，
 * 職務加給本身（含「職務 0 時跟改版前逐位元組相同」）由 tests/job-allow.test.js 守，那支也驗「拿掉之後跟基準逐字相同」。
 * 拿不掉（原句對不上）就丟錯，不會靜靜放過。 */
'use strict';
module.exports = function stripJobAllow(src) {
  const rules = [
    // 主檔 schema 最後一欄
    [/'yearend_months',\n            \/\/ 2026-12-02：職務加給[^\n]*\n[^\n]*\n            'job_allow'\],/, "'yearend_months'],"],
    // 寫分頁前加欄（paySheet、payReplaceAll、payAppend 各一行＋函式本身）
    [/\n    payEnsureCols_\(sh, PAY_SHEETS\[kind\]\.length\);[^\n]*/, ''],
    [/\n  payEnsureCols_\(sh, nc\);[^\n]*/, ''],
    [/\n  payEnsureCols_\(sh, cols\.length\);[^\n]*/, ''],
    [/\n\/\*\* 格線不夠 need 欄就先加欄[^\n]*\n[^\n]*\nfunction payEnsureCols_\(sh, need\) \{\n[^\n]*\n[^\n]*\n[^\n]*\n\}/, ''],
    // 主檔金額欄
    [/\['skill_allow', '職能津貼'\],\n  \['job_allow', '職務加給'\], /, "['skill_allow', '職能津貼'],\n  "],
    // 遲到基數
    [/\n  \/\/ 職務加給（job_allow，2026-12-02）比照職能[^\n]*/, ''],
    // 薪資單那一行
    [/\n  \/\* 職務加給（2026-12-02，主管「全部比照職能津貼」）[^\n]*\n[^\n]*\n[^\n]*\n  if \(payNum\(e\.job_allow\)\)[^\n]*\n[^\n]*/, ''],
    // 月工資那行的註解
    [/ \+   \/\/ 職務加給比照職能（2026-12-02）/, ' +'],
    // 排班帶入缺口欄位
    [/editor_allow: 0, job_allow: 0, /, 'editor_allow: 0, '],
    // 損益科目
    [/ \|\| k === 'job_allow'\) g\.allow \+= a;   \/\/ 職務加給跟職能同科目（2026-12-02）/, ') g.allow += a;'],
  ];
  let s = src;
  rules.forEach((r) => { if (!r[0].test(s)) throw new Error('strip-job-allow：找不到要拿掉的句子 ' + r[0]); s = s.replace(r[0], r[1]); });
  // 括號一起加的四處（遲到基數、月工資、全薪、年終提列）
  const n0 = (s.match(/\(payNum\((e|mEmp)\.skill_allow\) \+ payNum\(\1\.job_allow\)\)/g) || []).length;
  if (n0 !== 4) throw new Error('strip-job-allow：「職能＋職務」括號應該有 4 處，實際 ' + n0);
  s = s.replace(/\(payNum\((e|mEmp)\.skill_allow\) \+ payNum\(\1\.job_allow\)\)/g, 'payNum($1.skill_allow)');
  if (/job_allow/.test(s)) throw new Error('strip-job-allow：拿完還有 job_allow');
  return s;
};
