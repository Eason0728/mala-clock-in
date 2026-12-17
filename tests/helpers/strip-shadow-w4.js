/* 薪資影子匯出 w4（2026-12-12，feat/payshadow-w4：w3＋master.health_dep）從 Payroll.gs 拿掉之後的原始碼（還原成 w4 之前的 origin/main 7d80223）。
 * 給「跟某個舊基準逐字相同」的守門測試用：串在 strip-health-dep.js 開頭（跟 strip-lo-timing 一樣），所有用它的測試會自動拿掉這一段。
 * 每一段都要剛好出現一次；原始碼本來就沒有 w4（舊基準）＝原樣回傳；只在一部分＝丟錯。拿完不可再有 PAY_SHADOW_W4_ 字樣。
 * 本檔由差異產生；改 Payroll.gs 的 w4 那幾處要同步改這裡。 */
'use strict';
const PAIRS = [
 [
  "/* w4（2026-12-12；主管 12/10「w4 匯出白名單加健保眷屬人數」）＝w3＋master.health_dep（健保眷屬人數，2026-12-11 上線，payHealthDed_ 讀它算健保自付）。就這一欄，其他表、其他欄一個都沒動。\n *   主檔分頁還沒有 health_dep 欄（沒人填過、欄還沒建）＝不放這個鍵（payShadowPick_／payShadowReadBounded_ 的既有規則），w4 回應就跟 w3 逐欄相同。\n *   值照主檔儲存格原樣出（不轉型、不正規化：「0.0」「-0」「4」照原樣給，解析與上限一樣由計算端 payHdepParse_ 做）。\n *   w1／w2／w3 的回應與改版前逐位元組相同（tests/payroll-shadow-export-w4.test.js）。權限檢查（checkAdmin、PAY_SCOPE_ADMIN_ONLY）、版本與月份檢查一個字沒動。 */\nconst PAY_SHADOW_W4_ = (function () {\n  const o = {};\n  Object.keys(PAY_SHADOW_W3_).forEach(function (t) { o[t] = PAY_SHADOW_W3_[t].slice(); });\n  o.master = o.master.concat(['health_dep']);\n  return o;\n})();\n",
  ""
 ],
 [
  "const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_, w3: PAY_SHADOW_W3_, w4: PAY_SHADOW_W4_ };",
  "const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_, w3: PAY_SHADOW_W3_ };"
 ],
 [
  "  if (ver === 'w4') return payShadowExportW3_(ym, curYm, 'w4');   // w4＝w3 的讀法與轉換，只有白名單多 master.health_dep（同一支，傳版本）\n",
  ""
 ],
 [
  "function payShadowExportW3_(ym, curYm, ver) {\n  const wl = ver === 'w4' ? PAY_SHADOW_W4_ : PAY_SHADOW_W3_;",
  "function payShadowExportW3_(ym, curYm) {\n  const wl = PAY_SHADOW_W3_;"
 ],
 [
  "whitelist_version: ver === 'w4' ? 'w4' : 'w3', ym: ym,",
  "whitelist_version: 'w3', ym: ym,"
 ]
];
module.exports = function stripShadowW4(src) {
  let s = require('./strip-shadow-w5')(String(src));   // 2026-12-17 影子匯出 w5 疊在 w4 上面，先拿掉；原始碼本來就沒有＝原樣
  if (!/PAY_SHADOW_W4_/.test(s)) return s;   // 本來就沒有
  PAIRS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-shadow-w4：第 ' + (i + 1) + ' 段應該剛好出現 1 次，實際 ' + n + ' 次');
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (/PAY_SHADOW_W4_|'w4'/.test(s)) throw new Error('strip-shadow-w4：拿完還有 w4 的字樣');
  return s;
};
