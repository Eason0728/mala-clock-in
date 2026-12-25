/* 儀表板趨勢的跨店支援調整（DASHXSUP，2026-12-22）從 Payroll.gs 拿掉之後的原始碼（＝改動前 6c470fa 的寫法）。
 * 給「跟某個舊基準逐字相同／頂層函式清單」那幾支測試用：它們守的是別的功能沒動到；本功能由 tests/dash-xsup-cost.test.js 守（含「拿掉之後跟基準逐位元組相同」）。
 * 本功能只有插入、沒有改任何原句：一整段函式＋ handlePayrollTrend 裡三處插入。每一段要剛好出現一次；只剩一部分就丟錯，不會靜靜放過。
 * 本來就沒有本功能＝原樣回傳。 */
'use strict';
const BEGIN = '/* ═══════════ DASHXSUP BEGIN：', END = '/* ═══════════ DASHXSUP END ═══════════ */\n\n';
const INS = [
  "  let XSC = null;   // DASHXSUP：跨店支援對照表（第一個 2026-11 以後的月份才建，整次請求只建一次；都是舊月份＝不多讀任何表）\n",
  "    if (ym >= PAY_DASH_XSUP_FROM) {   // DASHXSUP：調整後人事成本（只加新欄位）\n"
  + "      const ao = fin ? '' : payDateStr(rs[0].as_of);   // 月中試算：這份草稿實際算到哪一天\n"
  + "      if (ao) rowT.as_of = ao;\n"
  + "      XSC = XSC || payDashXsupCtx_(snapIdx);\n"
  + "      rowT.xsup = payDashXsupView_(XSC, ym, st, rowT.total_cost);\n"
  + "    }\n",
  "  out.forEach(function (r) {   // DASHXSUP：本店這個月沒有有效薪資、但有別店來支援 → has:false 照舊，多帶 xsup\n"
  + "    if (r.has || r.ym < PAY_DASH_XSUP_FROM) return;\n"
  + "    XSC = XSC || payDashXsupCtx_(snapIdx);\n"
  + "    const x = payDashXsupView_(XSC, r.ym, st, 0);\n"
  + "    if (x.in > 0) r.xsup = x;\n"
  + "  });\n",
];
module.exports = function stripDashXsup(src) {
  src = require('./strip-attach-owner')(src);   // 附件收緊（2026-12-22）：每條 strip 鏈的根先把它拿掉
  let s = require('./strip-fx1223-pay1')(String(src));   // 2026-12-23 薪資 PAY-1 修正（fix/fx1223-pay1）疊在上面，接著拿掉；原始碼本來就沒有＝原樣
  const LEFT = /DASHXSUP|payDashXsup|PAY_DASH_XSUP/;
  if (!LEFT.test(s)) return s;
  const cnt = (x) => s.split(x).length - 1;
  const n = [cnt(BEGIN), cnt(END)].concat(INS.map(cnt));
  if (!n.every((x) => x === 1)) throw new Error('strip-dash-xsup：函式段落與三處插入出現次數 ' + n.join('/') + '（要各剛好 1 次）');
  const a = s.indexOf(BEGIN), b = s.indexOf(END);
  if (b < a) throw new Error('strip-dash-xsup：段落順序不對');
  s = s.slice(0, a) + s.slice(b + END.length);
  INS.forEach((x) => { s = s.replace(x, () => ''); });
  if (LEFT.test(s)) throw new Error('strip-dash-xsup：還有沒拿掉的 DASHXSUP');
  return s;
};
