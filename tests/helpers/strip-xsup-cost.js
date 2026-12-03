/* 跨店支援成本兩邊顯示＋派出店鎖月擋項（2026-12-03，feat/xsup-cost-both-sides）從 Payroll.gs 換回改版前原句之後的原始碼。
 * 給「跟某個舊基準逐字相同／頂層函式清單」那幾支測試用：它們守的是別的功能沒動到；本功能本身由
 * tests/xsup-cost-both-sides.test.js、tests/xsup-cost-flow.test.js 守（含「換回之後跟 afb860c 的 Payroll.gs 逐字相同」）。
 * 每一段都要剛好出現一次，對不上就丟錯，不會靜靜放過。沒有本功能的原始碼（例：別的分支）原樣回傳。 */
'use strict';
const BEGIN = '/* ═══════════ XSUPCOST BEGIN', END = '/* ═══════════ XSUPCOST END ═══════════ */\n\n';
const LINES = [
  "  { let xc = null; try { xc = body.xsup_cost ? payXsupCostView_(ym, st, false) : null; } catch (e) { xc = null; } if (xc) res.xsup_cost = xc; }   // XSUPCOST：重算後畫面的跨店支援三列跟著更新（新版薪資頁帶 xsup_cost:1、2026-11 起才回；沒帶＝回應與改版前相同）\n",
  "  { let xc = null; try { xc = body.xsup_cost ? payXsupCostView_(ym, stM, true) : null; } catch (e) { xc = null; } if (xc) resM.xsup_cost = xc; }   // XSUPCOST：跨店支援成本兩邊顯示（新版薪資頁帶 xsup_cost:1、2026-11 起才回；沒帶＝回應與改版前相同、不多讀任何表）\n",
  "  if (lock) { let xg = null; try { xg = payXsupLockGate_(ym, stF, LOCK_SUP); } catch (err) { xg = { ok: false, error: 'xsup_gate_check_failed', message: '檢查跨店支援資料失敗，這次沒有鎖定，請再按一次：' + err }; } if (xg) return xg; }   // XSUPCOST：跨店支援②③④在派出店鎖月時擋（2026-12-03 Q4 甲；PAY_XSUP_LOCK_GATE＝off 不擋）\n",
];
const RATE_NEW = `/* 跨店請款固定費率「從某月起生效」（2026-12-03 主管定案後改成表）：每列 {from:'YYYY-MM', hq:總部同仁, other:門市／央廚同仁}，取 from ≤ 該月的最後一列。
   要調費率＝在最後加一列新的 from（不要改舊列，已鎖定月份的快照存的是當時的 rate，未鎖的舊月份也不會跟著變）。payroll.html SUP_RATE_TABLE 要一起加。 */
var PAY_SUP_RATE_TABLE = [{ from: '2026-11', hq: 300, other: 250 }];
function paySupRateAt_(ym) {
  var t = null; ym = String(ym || '');
  PAY_SUP_RATE_TABLE.forEach(function (x) { if (ym >= x.from && (!t || x.from > t.from)) t = x; });
  return t;
}
function pnlSupClaimRate_(ym, r, m, cfg) {
  var t = paySupRateAt_(ym);
  if (!t) return null;
  return PAY_SUP_FLAT_HQ.indexOf(payXsupRowStore_(m && m.store)) >= 0 ? t.hq : t.other;
}`;
const RATE_OLD = `function pnlSupClaimRate_(ym, r, m, cfg) {
  if (!(String(ym || '') >= '2026-11')) return null;
  return PAY_SUP_FLAT_HQ.indexOf(payXsupRowStore_(m && m.store)) >= 0 ? 300 : 250;
}`;
const once = (s, a, what) => { const i = s.indexOf(a); if (i < 0 || s.indexOf(a, i + 1) >= 0) throw new Error('strip-xsup-cost：' + what + ' 不是剛好一處'); return i; };
module.exports = function stripXsupCost(src) {
  if (src.indexOf('XSUPCOST') < 0) return src;
  let s = src;
  const i = once(s, BEGIN, '區塊開頭'), j = once(s, END, '區塊結尾');
  s = s.slice(0, i) + s.slice(j + END.length);
  LINES.forEach((l, k) => { once(s, l, '插入行 ' + (k + 1)); s = s.replace(l, ''); });
  once(s, RATE_NEW, '費率表'); s = s.replace(RATE_NEW, RATE_OLD);
  if (s.indexOf('XSUPCOST') >= 0) throw new Error('strip-xsup-cost：還有沒換回的 XSUPCOST');
  return s;
};
