/* 跨店請款固定費率（主管 2026-12-01 定案，2026-11 起；tests/sup-flat-rate.test.js 守）之前的請款兩支函式。
 * 有些測試拿「改版前的固定基準 Payroll.gs」跟本版逐字比對，守的是它們自己那個 PR 的改動（重複出差、分段計時、計時國定假日…），
 * 情境裡剛好有 2026-11 跨店支援 → 草稿 ot_info.xsup 的請款金額會因為費率改了而不同。
 * 這支把本版 sandbox 裡的 pnlSupClaimRate_／paySupClaimRows_ 換回「基準那份原始碼裡的同名函式」，
 * 讓那些比對只比它們自己守的部分；請款規則本身的變化另由 sup-flat-rate.test.js 驗。
 * 基準裡沒有這兩支（更舊的版本）＝什麼都不做。 */
'use strict';
const vm = require('vm');
function legacyClaimSrc(baseSrc) {
  const s = String(baseSrc || '');
  const cut = (a, b) => { const i = s.indexOf(a); if (i < 0) return ''; const j = s.indexOf(b, i); return j < 0 ? '' : s.slice(i, j); };
  return cut('function pnlSupClaimRate_(', '/** 跨店請款加成') + '\n' + cut('function paySupClaimRows_(', '/** 請款逐筆 → 存檔形狀');
}
/** sandbox：已載入本版 Payroll.gs 的 vm context；baseSrc：比對基準的 Payroll.gs 原文 */
function useLegacyClaim(sandbox, baseSrc) {
  const code = legacyClaimSrc(baseSrc);
  if (code.trim()) vm.runInContext(code, sandbox);
  return sandbox;
}
/** 逐位元組比對用：把「本版 Payroll.gs 原文」裡的請款兩段（請款時薪段含 PAY_SUP_FLAT_HQ 常數與說明、paySupClaimRows_ 本體）換回基準那份的原文，
 *  其餘位元組不動；任一段找不到（本版或基準）就原樣保留並在 missing 列出名稱。請款規則本身的變化另由 sup-flat-rate.test.js 驗。 */
function spliceLegacyClaim(newSrc, baseSrc) {
  const segs = [['請款時薪段', '/** 跨店請款時薪', '/** 跨店請款加成'], ['paySupClaimRows_', 'function paySupClaimRows_(', '/** 請款逐筆 → 存檔形狀']];
  let out = String(newSrc), missing = [];
  segs.forEach(([name, a, b]) => {
    const cut = (s) => { const i = s.indexOf(a); if (i < 0) return null; const j = s.indexOf(b, i); return j < 0 ? null : [i, j]; };
    const n = cut(out), o = cut(String(baseSrc));
    if (!n || !o) { missing.push(name); return; }
    out = out.slice(0, n[0]) + String(baseSrc).slice(o[0], o[1]) + out.slice(n[1]);
  });
  return { src: out, missing };
}
module.exports = { legacyClaimSrc, useLegacyClaim, spliceLegacyClaim };
