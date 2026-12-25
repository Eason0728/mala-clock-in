/* 出差餐費拿掉＋伙食費預設 0（2026-12-02，feat/remove-trip-meal）從 Payroll.gs 換回改版前原句之後的原始碼（本檔由差異自動產生，改到這幾處要重新產生）。
 * 給「跟某個舊基準逐字相同」那幾支測試用：它們守的是別的功能沒動到金額／回應／試算表格子，
 * 出差餐費與伙食費預設本身由 tests/no-trip-meal-1202.test.js 守（含「換回之後跟分岔點 Payroll.gs 逐字相同」）。
 * 每一段都要剛好出現一次，對不上就丟錯，不會靜靜放過。 */
'use strict';
const PAIRS = [
 [
  "  const R4 = String(ym) >= (typeof PAY_RULES4_FROM !== 'undefined' ? PAY_RULES4_FROM : '2026-11');\n  // 出差餐費（2026-12-02 拿掉）：PAY_TRIP_MEAL_OFF_FROM 起不給、不讀申請單地點、不列沒申請單提醒\n  const TM = R4 && String(ym) < (typeof PAY_TRIP_MEAL_OFF_FROM !== 'undefined' ? PAY_TRIP_MEAL_OFF_FROM : '2026-11');\n  const HOLSET = {};",
  "  const R4 = String(ym) >= (typeof PAY_RULES4_FROM !== 'undefined' ? PAY_RULES4_FROM : '2026-11');\n  const HOLSET = {};"
 ],
 [
  "  });\n  // 出差申請單的地點（①，2026-11 起；2026-12-02 出差餐費拿掉後不再讀）：工號|日期 → 地點；同一天多張，只要有一張是「其他地點」就算其他地點\n  const tripReq = {};",
  "  });\n  // 出差申請單的地點（①，2026-11 起）：工號|日期 → 地點；同一天多張，只要有一張是「其他地點」就算其他地點\n  const tripReq = {};"
 ],
 [
  "  const tripReq = {};\n  if (TM) payClockRead(store, 'requests').forEach(function (r) {\n    if (String(r.kind) !== 'trip' || String(r.status) !== 'approved') return;",
  "  const tripReq = {};\n  if (R4) payClockRead(store, 'requests').forEach(function (r) {\n    if (String(r.kind) !== 'trip' || String(r.status) !== 'approved') return;"
 ],
 [
  "      if ((o._dh[d] || 0) - o._trip[d] < MEALMIN) delete o._wd[d];\n      if (!TM) return;\n      // ①出差餐費：其他地點＝那天固定 100（不再另算餐費補助）；六個地點＝不給；沒有申請單＝不給、列提醒",
  "      if ((o._dh[d] || 0) - o._trip[d] < MEALMIN) delete o._wd[d];\n      if (!R4) return;\n      // ①出差餐費：其他地點＝那天固定 100（不再另算餐費補助）；六個地點＝不給；沒有申請單＝不給、列提醒"
 ],
 [
  "    }\n    if (R4) {   // ②支援門市併績效要跟本店比對日期\n      o.abs_dates = Object.keys(o._days).sort(); o.forget_dates = Object.keys(o._fd).sort();",
  "    }\n    if (R4) {   // ②支援門市併績效要跟本店比對日期；①出差餐費\n      o.abs_dates = Object.keys(o._days).sort(); o.forget_dates = Object.keys(o._fd).sort();"
 ],
 [
  "      o.abs_dates = Object.keys(o._days).sort(); o.forget_dates = Object.keys(o._fd).sort();\n    }\n    if (TM) {   // ①出差餐費（2026-12-02 拿掉：TM 一律 false，不再帶這兩欄）\n      o.trip_meal_days = payNum(o.trip_meal_days);",
  "      o.abs_dates = Object.keys(o._days).sort(); o.forget_dates = Object.keys(o._fd).sort();\n      o.trip_meal_days = payNum(o.trip_meal_days);"
 ],
 [
  " *         國定假日維持既有的 holiday_double（當天整天加一倍），不另加逐日加成。\n * 加班時薪＝月工資 ÷240（不取整，金額才四捨五入）；月工資＝本薪＋職能＋夜間＋店長＋小編＋績效獎金上限（原全勤上限）＋伙食費（參數 ot_meal_fixed，2026-12-02 起預設 0＝伙食津貼已取消）。\n * 正職不再有「不足時數」倒扣；整月加班合計（平日加班＋休息日出勤時數）超過 54 小時只標紅、不擋。",
  " *         國定假日維持既有的 holiday_double（當天整天加一倍），不另加逐日加成。\n * 加班時薪＝月工資 ÷240（不取整，金額才四捨五入）；月工資＝本薪＋職能＋夜間＋店長＋小編＋績效獎金上限（原全勤上限）＋伙食費（固定 2,000）。\n * 正職不再有「不足時數」倒扣；整月加班合計（平日加班＋休息日出勤時數）超過 54 小時只標紅、不擋。"
 ],
 [
  "/* ── 2026-11-17 Eason 三項更正（2026-11 薪資起）──\n * ①出差餐費（2026-12-02 拿掉，見下方 PAY_TRIP_MEAL_OFF_FROM；以下是當初的規則）：出差到六個地點（墨竹亭新竹光復、新竹金山、台北六張犁、總部、台北瑞光、台中美村）不給餐費；\n *   其他地點那天固定給 100 元（正職、計時都給；不看主檔每日餐費、不用勾餐費補助），那天不再另算餐費補助。",
  "/* ── 2026-11-17 Eason 三項更正（2026-11 薪資起）──\n * ①出差餐費：出差到六個地點（墨竹亭新竹光復、新竹金山、台北六張犁、總部、台北瑞光、台中美村）不給餐費；\n *   其他地點那天固定給 100 元（正職、計時都給；不看主檔每日餐費、不用勾餐費補助），那天不再另算餐費補助。"
 ],
 [
  "function payRules4On_(ym) { return String(ym) >= PAY_RULES4_FROM; }\n/* 出差餐費拿掉（Eason 2026-12-02）：這個月份起不再產生出差餐費（trip_meal）、不再列「出差沒有申請單、沒給出差餐費」提醒、\n * 也不再讀出差申請單的地點；原本「其他地點那天改領出差餐費、不算餐費補助」一併取消＝那天回到一般餐費補助規則\n * （打卡時數 − 出差時數滿門檻才算一天，跟六個地點、跟 2026-10 以前相同）。\n * 出差餐費本來就只在 PAY_RULES4_FROM（2026-11）起才有，兩個都是 2026-11＝任何月份都不會產生；2026-10 以前結果不變。\n * 要恢復：把這個月份改晚（例 '9999-12'）。payCollect 會被測試單獨抽出來跑，那裡就地判斷（沒有這個常數＝當成 2026-11）。 */\nvar PAY_TRIP_MEAL_OFF_FROM = '2026-11';\nfunction payTripMealOn_(ym) { return payRules4On_(ym) && String(ym) < PAY_TRIP_MEAL_OFF_FROM; }\nvar PAY_TRIP_MEAL_AMT = 100;",
  "function payRules4On_(ym) { return String(ym) >= PAY_RULES4_FROM; }\nvar PAY_TRIP_MEAL_AMT = 100;"
 ],
 [
  "}\nvar PAY_OT_MEAL_FIXED = 0;           // 伙食費（算進月工資）：2026-11-06 原訂固定 2,000，2026-12-02 Eason 取消＝0。參數表 ot_meal_fixed 有填照填的算，空白才用這個預設\nvar PAY_OT_DIV = 240;                // 加班時薪分母",
  "}\nvar PAY_OT_MEAL_FIXED = 2000;        // 伙食費（算進月工資，Eason 2026-11-06：固定 2,000）\nvar PAY_OT_DIV = 240;                // 加班時薪分母"
 ],
 [
  "  // 自訂加薪／扣款（工時分頁逐月填，名稱自訂）\n  // ①出差餐費（2026-11 起，正職計時都給）：出差到六個地點以外，每天固定 100。2026-12-02 拿掉（payTripMealOn_ 一律 false）\n  if (payTripMealOn_(ym) && payNum(att.trip_meal_days) > 0) push(earn, 'trip_meal', '出差餐費', payNum(att.trip_meal_days), PAY_TRIP_MEAL_AMT, payNum(att.trip_meal_days) * PAY_TRIP_MEAL_AMT);\n  if (payNum(att.custom_add_amt)) push(earn, 'custom_add', String(att.custom_add_label || '自訂加薪'), null, null, payNum(att.custom_add_amt));",
  "  // 自訂加薪／扣款（工時分頁逐月填，名稱自訂）\n  // ①出差餐費（2026-11 起，正職計時都給）：出差到六個地點以外，每天固定 100\n  if (payRules4On_(ym) && payNum(att.trip_meal_days) > 0) push(earn, 'trip_meal', '出差餐費', payNum(att.trip_meal_days), PAY_TRIP_MEAL_AMT, payNum(att.trip_meal_days) * PAY_TRIP_MEAL_AMT);\n  if (payNum(att.custom_add_amt)) push(earn, 'custom_add', String(att.custom_add_label || '自訂加薪'), null, null, payNum(att.custom_add_amt));"
 ],
 [
  "  };\n  if (otS && payTripMealOn_(ym) && att.trip_noform && att.trip_noform.length) out._trip_noform = att.trip_noform.slice();\n  if (otS) out.ot_info = { ot_h: otS.ot_month_h, over_cap: otS.ot_month_h > PAY_OT_MONTH_CAP, missing: otS.missing,",
  "  };\n  if (otS && att.trip_noform && att.trip_noform.length) out._trip_noform = att.trip_noform.slice();\n  if (otS) out.ot_info = { ot_h: otS.ot_month_h, over_cap: otS.ot_month_h > PAY_OT_MONTH_CAP, missing: otS.missing,"
 ],
 [
  "    // 2026-11-17：支援門市併績效要用的本店日期、出差沒申請單的日子，同樣只有歸集值\n    if (payTripMealOn_(ym)) sv.trip_meal_days = payNum(col.trip_meal_days);   // ①出差餐費只看歸集值（2026-12-02 拿掉）\n    if (col.abs_dates) sv.abs_dates = col.abs_dates;",
  "    // 2026-11-17：支援門市併績效要用的本店日期、出差沒申請單的日子，同樣只有歸集值\n    if (payRules4On_(ym)) sv.trip_meal_days = payNum(col.trip_meal_days);   // ①出差餐費只看歸集值\n    if (col.abs_dates) sv.abs_dates = col.abs_dates;"
 ],
 [
  "\n/* 參數表只出這些鍵＝計算真的會讀的：PAY_CONFIG_DEFAULT 全部（含 payCfgPos_ 的分母類）＋ot_meal_fixed（伙食費，算進月工資，payCfgNum）＋\n   公司負擔五項 PNL_CO_ITEMS（人事成本用）。鍵要逐字相同（payConfig 也是逐字比 r.key）。日後計算多讀一個參數鍵，要在這裡加，否則影子會少那個鍵。 */",
  "\n/* 參數表只出這些鍵＝計算真的會讀的：PAY_CONFIG_DEFAULT 全部（含 payCfgPos_ 的分母類）＋ot_meal_fixed（加班誤餐費，payCfgNum）＋\n   公司負擔五項 PNL_CO_ITEMS（人事成本用）。鍵要逐字相同（payConfig 也是逐字比 r.key）。日後計算多讀一個參數鍵，要在這裡加，否則影子會少那個鍵。 */"
 ]
];
module.exports = function stripNoTripMeal(src) {
  src = require('./strip-attach-owner')(src);   // 附件收緊（2026-12-22）：每條 strip 鏈的根先把它拿掉
  let s = src;
  PAIRS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-no-trip-meal：第 ' + (i + 1) + ' 段應該剛好出現 1 次，實際 ' + n + ' 次');
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (/PAY_TRIP_MEAL_OFF_FROM|payTripMealOn_/.test(s)) throw new Error('strip-no-trip-meal：換完還有 PAY_TRIP_MEAL_OFF_FROM／payTripMealOn_');
  return s;
};
