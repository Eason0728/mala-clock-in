/* 補休抵加班算進支援店帳號補休（feat/comp-ot-xstore，基準 6535bf5）在 Payroll.gs 加的每一處：拿掉之後應該跟 6535bf5 逐位元組相同。
 * tests/comp-ot-xstore.test.js 第 13 段、tests/comp-xstore.test.js 第 8 段（改動範圍清點）共用。
 * 回 { src, n, missing:[找不到的那幾處] }。 */
'use strict';
const RULES = [
  ['payLockStale_ 比對字串加 comp_xerr', /\n    if \(o\.comp_xerr\) base\.push\('comp_xerr'\);[^\n]*/, ''],
  ['起算月閘門 PAY_COMP_XOT_FROM', /\n\/\* 補休抵加班也算支援店帳號的補休（2026-12-01[\s\S]*?\nfunction payCompXotOn_\(ym\) \{[^\n]*\}/, ''],
  ['payCalcOne comp_h 加支援補休',
    /\n      let compH = (!compMonthly \? 0 : Object\.keys\(LMAP\)\.reduce\(function \(t, c\) \{\n)          (return t \+ \(\(c === PAY_COMP_CODE \|\| payIsCompType\(LTM\[c\]\)\) \? payNum\(LMAP\[c\]\) : 0\); \}, 0\));\n      \/\/ 支援店帳號 leave 分頁的補休[^\n]*\n      if \(payNum\(att\.comp_xsup_h\) > 0 && payCompXotOn_\(ym\)\) compH = payR2\(compH \+ payNum\(att\.comp_xsup_h\)\);\n(      otS = payOtDailySum\(Object\.assign\(\{\}, att\.daily, \{\n        comp_off: \/\^MZT\/\.test\(String\(e\.store \|\| ''\)\) && String\(ym\) < PAY_MZT_COMP_FROM, extra_ot: att\.extra_ot, comp_h: )compH \}\)\);/,
    (m, a, b, c) => '\n' + c + a + '          ' + b + ' }));'],
  ['payCalcOne ot_info.comp_xerr', /\n  if \(otS && att\.comp_xerr && payCompXotOn_\(ym\)\) out\.ot_info\.comp_xerr = true;[^\n]*/, ''],
  ['handlePayrollCalc 讀表小工具', /\n  \/\* 補休抵加班算進支援店帳號的補休（PAY_COMP_XOT_FROM 起，payCompXotH_）[^\n]*\n  let CXS = null;[^\n]*\n  const cxRows = [^\n]*\n  const cxBad = [^\n]*\n  const cxIn = [^\n]*/, ''],
  ['handlePayrollCalc 每人算支援補休', /(?:\n      let cxUsed = null;[^\n]*)?\n      if \(XSUP && payCompXotOn_\(ym\)[^\n]*\n        const cx = payCompXotH_\([^\n]*\n        if \(cx\.h > 0\) att\.comp_xsup_h = cx\.h;\n        if \(cx\.err\) att\.comp_xerr = true;(?:\n        else if \(cx\.h > 0\) cxUsed = cx\.used;)?\n      \}/, ''],
  ['handlePayrollFinalize 補休抵不掉那段：comp_xerr 計數宣告', /\n    let xotErr = 0;[^\n]*/, ''],
  ['handlePayrollFinalize comp_xerr 計數', /\n      if \(o\.comp_xerr\) xotErr\+\+;/, ''],
  ['handlePayrollFinalize comp_xerr → recheck_failed', /\n    if \(xotErr\) return \{[^\n]*\n      message: [^\n]*/, ''],
  ['payCompXsup_ 加 sheetKey（payCompXotH_ 比鏡像列來源用）', /\n    \/\*\* 門市代碼 → 正規化後的打卡表識別（同 accts 的 key；payCompXotH_ 比鏡像列來源用）[^\n]*\n    sheetKey: function \(code\) \{[^\n]*\},/, ''],
  ['支援店記的假：補休已抵不再提醒', /payCompXotRest_\((paySupportLeaveList_\([^\n]*?, ym\)), cxUsed, CXS, e\.name\);[^\n]*/, '$1;'],
  ['payCompXotH_',/\n\/\*\* 薪資計算（補休抵加班，PAY_COMP_XOT_FROM 起）[\s\S]*?\nfunction payCompXotH_\([\s\S]*?\n  return \{ h: h, err: err(?:, used: used)? \};\n\}(?:\n\/\*\* 支援店記的假提醒（paySupportLeaveList_）拿掉[\s\S]*?\nfunction payCompXotRest_\([\s\S]*?\n  \}\);\n\})?/, ''],
];
/* 立刻同步（feat/mirror-now，2026-12-01）在 PAYROLL_HANDLERS 加的幾行（註解＋兩個掛載）：不屬於補休抵加班，比對改動範圍前先拿掉（不算在 RULES 的「全有或全無」裡） */
const MIRROR_NOW_RE = /\n  \/\/ 立刻同步（MirrorNow\.gs，2026-12-01）[^\n]*\n  payroll_mirror_status: [^\n]*\n  payroll_mirror_now: [^\n]*/;
module.exports = function strip(src) {
  src = src.replace(MIRROR_NOW_RE, '');
  const missing = [];
  RULES.forEach(([name, re, to]) => {
    if (!re.test(src)) { missing.push(name); return; }
    src = src.replace(re, to);
  });
  return { src, n: RULES.length, missing };
};
module.exports.RULES = RULES;
