/* 薪資影子匯出 w5（2026-12-17，feat/payshadow-w5：w4＋run.ot_info／elec_fp、item.item_label／memo）從 Payroll.gs 拿掉之後的原始碼（還原成 w5 之前的 origin/main）。
 * 給「跟某個舊基準逐字相同」的守門測試用：strip-shadow-w4.js 一開頭先呼叫本檔，所以所有串 strip-shadow-w4／strip-health-dep 的測試會自動拿掉這一段。
 * 每一段都要剛好出現一次；原始碼本來就沒有 w5（舊基準）＝原樣回傳；拿完不可再有 PAY_SHADOW_W5_ 字樣。
 * 本檔由差異產生；改 Payroll.gs 的 w5 那幾處要同步改這裡。 */
'use strict';
const PAIRS = [
 [
  "/* w5（2026-12-17；主管 12/17 同意「Q3 選甲」：run 與 item 全欄，落地存放）＝w4＋兩張表多四欄，只有讀取匯出，不動任何計算、寫入、鎖定、權限。其他表、其他欄一個都沒動。\n *   run＋ot_info：加班逐日判斷與各種提醒／擋項的 JSON 字串（payCalcOne 的 out.ot_info；鎖月與草稿過期比對讀它）。內容是日期、時數、旗標、門市名稱、打卡帳號、假別名稱；沒有姓名、金額以外的個資。\n *   run＋elec_fp：這份草稿計算時用的選舉假名單指紋（payElecFp_；沒有名單＝空白）。\n *   item＋item_label：明細名稱。自動算出的列（source＝auto）是程式內固定文字；人工加的列（source 不是 auto）是會計自己輸入的自由文字，可能有人名 → 這些列不出 item_label。\n *   item＋memo：備註。同上：只有 source＝auto 的列出（自動列的 memo 是程式內固定文字或空白）；其他來源的列不出。\n *   刻意不出：run.name（姓名；w2 起主檔已有 master.name，同一個工號對得到，不重複落地）。表上其他欄（銀行帳號、身分證、電話、地址）本來就沒有這幾欄，PAY_SHEETS 沒有；\n *   之後分頁多出來的新欄預設不出（白名單逐一列名），tests/payroll-shadow-export-w5.test.js 會因「沒列在白名單也沒列在刻意不出」而變紅。\n *   要明確帶 whitelist_version:'w5' 才給；w1～w4 的回應與改版前逐位元組相同。權限檢查（checkAdmin、PAY_SCOPE_ADMIN_ONLY）、版本與月份檢查一個字沒動。 */\nconst PAY_SHADOW_W5_ = (function () {\n  const o = {};\n  Object.keys(PAY_SHADOW_W4_).forEach(function (t) { o[t] = PAY_SHADOW_W4_[t].slice(); });\n  o.run = o.run.concat(['ot_info', 'elec_fp']);\n  o.item = o.item.concat(['item_label', 'memo']);\n  return o;\n})();\n",
  ""
 ],
 [
  "const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_, w3: PAY_SHADOW_W3_, w4: PAY_SHADOW_W4_, w5: PAY_SHADOW_W5_ };",
  "const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_, w3: PAY_SHADOW_W3_, w4: PAY_SHADOW_W4_ };"
 ],
 [
  "  if (ver === 'w5') return payShadowExportW3_(ym, curYm, 'w5');   // w5＝w4 的讀法與轉換，白名單多 run.ot_info／elec_fp、item.item_label／memo（人工列不出名稱與備註）\n",
  ""
 ],
 [
  "  const wl = ver === 'w5' ? PAY_SHADOW_W5_ : ver === 'w4' ? PAY_SHADOW_W4_ : PAY_SHADOW_W3_;",
  "  const wl = ver === 'w4' ? PAY_SHADOW_W4_ : PAY_SHADOW_W3_;"
 ],
 [
  "        : (t === 'item' && ver === 'w5' && String(r.source) !== 'auto') ? wl[t].filter(function (c) { return c !== 'item_label' && c !== 'memo'; })   // w5：人工加的明細列（會計自由輸入）不出名稱與備註；只有 source＝auto 才出\n",
  ""
 ],
 [
  "  return { ok: true, format: PAY_SHADOW_FORMAT_, whitelist_version: ver === 'w5' ? 'w5' : ver === 'w4' ? 'w4' : 'w3', ym: ym,",
  "  return { ok: true, format: PAY_SHADOW_FORMAT_, whitelist_version: ver === 'w4' ? 'w4' : 'w3', ym: ym,"
 ]
];
module.exports = function stripShadowW5(src) {
  let s = String(src);
  if (!/PAY_SHADOW_W5_/.test(s)) return s;   // 本來就沒有
  PAIRS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-shadow-w5：第 ' + (i + 1) + ' 段應該剛好出現 1 次，實際 ' + n + ' 次');
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (/PAY_SHADOW_W5_|'w5'/.test(s)) throw new Error('strip-shadow-w5：拿完還有 w5 的字樣');
  return s;
};
