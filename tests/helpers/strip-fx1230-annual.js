/* 離職後不再折算特休＋計時工時比例不混別人的時數（2026-12-30，fix/annual-left-ptratio）從 Payroll.gs 拿掉之後的原始碼（＝改動前 fix/pt-ratio-store-start d83ee49 的寫法）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-pt-annual-2027 開頭先套這個，所以每條 strip 鏈都會先拿掉）；
 * 本修正的行為由 tests/fx1230-annual-left.test.js 守；跟舊基準逐位元組相同由既有各條 strip 鏈守。
 * 每一段［新寫法, 舊寫法］要剛好出現一次；一段都沒有＝原樣回傳；只剩一部分就丟錯，不會靜靜放過。 */
'use strict';
const PAIRS = [
  ["（新人第一個月看不到額度，結算一個月之後才有）。\n"
    + " *  name＝本人姓名（2026-12-30）：工號各店各自編，別家店同工號、姓名不同的列是別人的時數，不算（認人同 paidBefore 的 payKzNm_）；\n"
    + " *  姓名相同（調店）照舊加總；列上或本人姓名空白＝認不出來，照舊算進來。\n"
    + " *  2026-11 起的薪資才比姓名、才取滿 12 個月；更早的月份照舊算法（只比工號、ym−11 起）。看月份（payRules3On_）、不看 payOtDailyOn——payroll_ot_preview 會把後者強制打開。\n"
    + " *  hist＝認「舊的折算紀錄發過沒有」用（paidBefore）：一律照原本的算法（只比工號、ym−11 起、不看各店起算月）。沒標年度的舊紀錄當年就是照那個算法發的，\n"
    + " *  換算法重建分界會把已發的認成沒發、連「請人工確認」都不見（2026-12-31 外部審查）。姓名、12 個月、起算月只影響這次發幾小時。 */\n",
    "（新人第一個月看不到額度，結算一個月之後才有）。 */\n"],
  ["function payPtAnnualRatio(runRows, empId, ym, hist, name) {",
    "function payPtAnnualRatio(runRows, empId, ym, hist) {"],
  ["  const y = +ym.slice(0, 4), m = +ym.slice(5, 7), on = !hist && payRules3On_(ym);\n",
    "  const y = +ym.slice(0, 4), m = +ym.slice(5, 7);\n"],
  ["  const from = on ? (y - 1) + '-' + pad2(m)   // 前 12 個月＝ym−12～ym−1（2026-12-30：原本從 ym−11 起，只取到 11 個月）\n"
    + "    : (m === 12 ? y : y - 1) + '-' + pad2(m === 12 ? 1 : m + 1);\n",
    "  const from = (m === 12 ? y : y - 1) + '-' + pad2(m === 12 ? 1 : m + 1);   // 12 個月前的下個月\n"],
  ["  const byYm = {}, myNm = on ? payKzNm_(name) : '';\n",
    "  const byYm = {};\n"],
  ["    if (myNm) { const nm = payKzNm_(r.name); if (nm && nm !== myNm) return; }   // 同工號不同人\n",
    ""],
  ["payPtAnnualRatio(runRows, e.emp_id, ym, false, e.name)",
    "payPtAnnualRatio(runRows, e.emp_id, ym)"],
  ["    /* 離職月份早於這個月（2026-12-30）：特休在離職當月結（下面 leavingNow），之後的月份不給額度、不折算。\n"
    + "       原本主檔「在職」還勾著的人，到了週年結算月會冒出一列只有特休折算的薪資。\n"
    + "       只從離職結算上線的月份起（payRules3On_，2026-11），更早的月份重算不變；2026-10 以前離職的人系統沒結過，要補走手動明細。\n"
    + "       離職日不是真實日期＝當沒填，照舊。\n"
    + "       同店同工號還有別列（換人沿用工號）時，那一列的結果留著、不清掉；離職這一列自己不領＝呼叫端逐列用 payAnnualOf_ 擋。\n"
    + "       一定要排在最前面：下面每一個寫空值就返回的地方（未投保的計時、沒填到職日…）都會蓋掉別列（2026-12-31 驗收擋項）。 */\n"
    + "    if (payAnnualGone_(e, ym)) { if (!(String(e.emp_id) in out)) out[String(e.emp_id)] = null; return; }\n",
    ""],
  // 同店同工號兩列：已離職那一列不清掉、也不領到現職那位的；本人查詢認人（三個小函式＋三個呼叫端）
  ["/** 離職日 → 'YYYY-MM'（台北）；認不出來回 ''＝當沒填。只給 payAnnualGone_ 用；自己認、跟執行環境的時區無關（2026-12-31 外部審查三輪），所以不借用：\n"
    + " *  payDateStr（會把 2026-10-310 截成 10/31，日期物件又照執行環境的時區取）、payMasterDateCheck_（月底天數照執行環境的時區算，當地跳過一天的地方會認錯）。\n"
    + " *  字串＝整格剛好是 YYYY-MM-DD（前後空白不計）而且真有這一天；日期物件＝加 8 小時取 UTC 年月；其他（多字少字、帶時間、數字、空白）＝''。 */\n"
    + "function payLeaveYm_(v) {\n"
    + "  if (v instanceof Date) {\n"
    + "    const t = new Date(v.getTime() + 8 * 3600000), y = t.getUTCFullYear();\n"
    + "    return y >= 0 && y <= 9999 ? ('000' + y).slice(-4) + '-' + pad2(t.getUTCMonth() + 1) : '';   // 壞掉的日期物件 y＝NaN → ''\n"
    + "  }\n"
    + "  const m = typeof v === 'string' ? /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(v.trim()) : null;\n"
    + "  if (!m) return '';\n"
    + "  const y = +m[1], mo = +m[2], d = +m[3], leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;\n"
    + "  const last = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];   // 月份不是 1～12＝undefined，下面比較不成立\n"
    + "  return d >= 1 && d <= last ? m[1] + '-' + m[2] : '';\n"
    + "}\n"
    + "/** 主檔這一列的離職月早於 ym（2026-11 薪資起）→ 特休不給額度、不折算（2026-12-30）。離職日空白或不是真實日期＝當沒填，照舊。 */\n"
    + "function payAnnualGone_(e, ym) {\n"
    + "  const lm = payLeaveYm_(e.leave_date);\n"
    + "  return payRules3On_(ym) && lm !== '' && lm < ym;\n"
    + "}\n"
    + "/** 主檔這一列要用的特休資料：payAnnualInfo 只以工號存一份，同店同工號有兩列（換人沿用工號）時，已離職那一列不可領到現職那位的。 */\n"
    + "function payAnnualOf_(info, e, ym) { return payAnnualGone_(e, ym) ? null : (info[String(e.emp_id)] || null); }\n"
    + "/** 本人查特休（網頁、LINE 共用）：這家店主檔同工號有兩列以上（換人沿用工號）時，payAnnualInfo 只留一份＝最後一個還沒離職的那一列的。\n"
    + " *  那一列的姓名跟查詢的人相同才給看；不同、或有一邊空白（認不出來）＝true，不給（2026-12-31 外部審查：舊人主檔姓名空白時看得到現職的）。\n"
    + " *  只有一列＝false（照舊）；全都離職了＝false（本來就沒有資料）。 */\n"
    + "function payAnnualNotMine_(me, st, ym) {\n"
    + "  const rows = payRead('master').filter(function (m) { return String(m.emp_id) === String(me.emp_id) && payStore(m.store) === st; });\n"
    + "  if (rows.length < 2) return false;\n"
    + "  const own = rows.filter(function (m) { return !payAnnualGone_(m, ym); }).pop(), nm = payKzNm_(me.name);\n"
    + "  return !!own && (!nm || payKzNm_(own.name) !== nm);\n"
    + "}\n",
    ""],
  ["      annual: payAnnualOf_(ANNUAL_INFO, e, ym),\n",
    "      annual: ANNUAL_INFO[String(e.emp_id)] || null,\n"],
  ["|| {}, annual: payAnnualOf_(ANNUAL_INFO, e, ym),\n",
    "|| {}, annual: ANNUAL_INFO[String(e.emp_id)] || null,\n"],
  ["  const annual = payAnnualNotMine_(me, stMy, ym) ? null : (payAnnualInfo(ym, stMy, true)[String(me.emp_id)] || null);\n",
    "  const annual = payAnnualInfo(ym, stMy, true)[String(me.emp_id)] || null;\n"],
];
module.exports = function stripFx1230Annual(src) {
  let s = String(src);
  const n = PAIRS.map((p) => s.split(p[0]).length - 1);
  if (n.every((x) => x === 0)) return s;   // 本來就沒有
  if (!n.every((x) => x === 1)) throw new Error('strip-fx1230-annual：各段出現次數 ' + n.join('/') + '（要各剛好 1 次）');
  PAIRS.forEach((p) => { s = s.replace(p[0], () => p[1]); });
  return s;
};
