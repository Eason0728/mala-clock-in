/* 薪資影子匯出 w5（2026-12-17，feat/payshadow-w5：w4＋run.ot_info／elec_fp、item.item_label／memo）從 Payroll.gs 拿掉之後的原始碼（還原成 w5 之前的 origin/main）。
 * 給「跟某個舊基準逐字相同」的守門測試用：strip-shadow-w4.js 一開頭先呼叫本檔，所以所有串 strip-shadow-w4／strip-health-dep 的測試會自動拿掉這一段。
 * 每一段都要剛好出現一次；原始碼本來就沒有 w5（舊基準）＝原樣回傳；拿完不可再有 PAY_SHADOW_W5_ 字樣。
 * 本檔由差異產生；改 Payroll.gs 的 w5 那幾處要同步改這裡。 */
'use strict';
const PAIRS = [
 [
  "/* w5（2026-12-17；主管 12/17 同意「Q3 選甲」：run 與 item 全欄，落地存放）＝w4＋兩張表多四欄，只有讀取匯出，不動任何計算、寫入、鎖定、權限。其他表、其他欄一個都沒動。\n *   run＋ot_info：加班逐日判斷與各種提醒／擋項的 JSON 字串（payCalcOne 的 out.ot_info；鎖月與草稿過期比對讀它）。內容是日期、時數、旗標、門市名稱、打卡帳號、假別名稱；沒有姓名、金額以外的個資。\n *   run＋elec_fp：這份草稿計算時用的選舉假名單指紋（payElecFp_；沒有名單＝空白）。\n *   item＋item_label：明細名稱。**允許清單**（PAY_SHADOW_ITEM_LABEL_KEYS_，逐一列名）：只有 source 剛好是 auto、而且 item_key 在清單內才出；清單外一律不出。\n *     source＝auto 不代表是程式固定文字：custom_add／custom_ded（會計填的 custom_*_label）、獎金類 bonus_*（獎金分頁的 label）、cross_store（支援門市自由填）、\n *     *_leave（假別名稱，會計可改、可新增代碼）、holiday_double（含支援門市名稱）在 payItemRow 一律以 auto 寫入，所以不能只看 source。\n *   item＋memo：備註。允許清單另列（PAY_SHADOW_ITEM_MEMO_KEYS_，只有 ot_rest：固定文字與倍率、時數數字）；其餘一律不出。\n *   兩份清單與每個 item_key 的逐項歸類（附行號）在 docs/payroll-shadow-item-keys-w5.md；程式多一個 item_key 而沒登記在那裡，tests/payroll-shadow-export-w5.test.js 會紅。\n *   刻意不出：run.name（姓名；w2 起主檔已有 master.name，同一個工號對得到，不重複落地）。表上其他欄（銀行帳號、身分證、電話、地址）本來就沒有這幾欄，PAY_SHEETS 沒有；\n *   之後分頁多出來的新欄預設不出（白名單逐一列名），tests/payroll-shadow-export-w5.test.js 會因「沒列在白名單也沒列在刻意不出」而變紅。\n *   要明確帶 whitelist_version:'w5' 才給；w1～w4 的回應與改版前逐位元組相同。權限檢查（checkAdmin、PAY_SCOPE_ADMIN_ONLY）、版本與月份檢查一個字沒動。 */\nconst PAY_SHADOW_W5_ = (function () {\n  const o = {};\n  Object.keys(PAY_SHADOW_W4_).forEach(function (t) { o[t] = PAY_SHADOW_W4_[t].slice(); });\n  o.run = o.run.concat(['ot_info', 'elec_fp']);\n  o.item = o.item.concat(['item_label', 'memo']);\n  return o;\n})();\n/* w5 item_label／memo 的允許清單（逐一列名；清單外的 item_key 含 custom_add、custom_ded、bonus_*、*_leave、cross_store、holiday_double、舊月份 key、未來新增的 key 一律不出）。\n *   label 清單：每個 key 的名稱都是程式內固定文字，或固定文字加數字（倍率、天數、分鐘）。memo 清單：只有 ot_rest 的備註（固定文字加倍率與時數數字）。\n *   要加 key＝先在 docs/payroll-shadow-item-keys-w5.md 查過它的名稱與備註不含任何人填的內容，再兩邊（mini 端不用改，它只收）一起登記。 */\nconst PAY_SHADOW_ITEM_LABEL_KEYS_ = ['base_salary', 'overtime', 'shortfall_hours', 'ot_w43', 'ot_w53', 'ot_rest', 'ot_rdo', 'ot_hol', 'ot_rdo_h',\n  'attend_bonus', 'meal_sub', 'hourly_wage', 'pt_attend_plus', 'pt_tenure_plus', 'pt_annual', 'skill_allow', 'job_allow', 'night_allow', 'mgr_allow',\n  'editor_allow', 'annual_payout', 'late_deduct', 'early_deduct', 'absent_deduct', 'labor_ins', 'dormitory', 'health_ins', 'group_ins', 'pension'];\nconst PAY_SHADOW_ITEM_MEMO_KEYS_ = ['ot_rest'];\nfunction payShadowItemTextOk_(r, keys) { return String(r.source) === 'auto' && keys.indexOf(String(r.item_key)) >= 0; }\n",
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
  "        : (t === 'item' && ver === 'w5') ? wl[t].filter(function (c) { return (c !== 'item_label' || payShadowItemTextOk_(r, PAY_SHADOW_ITEM_LABEL_KEYS_)) && (c !== 'memo' || payShadowItemTextOk_(r, PAY_SHADOW_ITEM_MEMO_KEYS_)); })   // w5：名稱與備註走允許清單（source 剛好是 auto 且 item_key 在清單內才出）；source＝auto 的列也可能含會計自填文字\n",
  ""
 ],
 [
  "  return { ok: true, format: PAY_SHADOW_FORMAT_, whitelist_version: ver === 'w5' ? 'w5' : ver === 'w4' ? 'w4' : 'w3', ym: ym,",
  "  return { ok: true, format: PAY_SHADOW_FORMAT_, whitelist_version: ver === 'w4' ? 'w4' : 'w3', ym: ym,"
 ]
];
module.exports = function stripShadowW5(src) {
  let s = require('./strip-dash-xsup')(String(src));   // 2026-12-22 儀表板跨店支援調整（feat/dash-xsup-cost）疊在 w5 上面，先拿掉；原始碼本來就沒有＝原樣
  if (!/PAY_SHADOW_W5_/.test(s)) return s;   // 本來就沒有
  PAIRS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-shadow-w5：第 ' + (i + 1) + ' 段應該剛好出現 1 次，實際 ' + n + ' 次');
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (/PAY_SHADOW_W5_|'w5'/.test(s)) throw new Error('strip-shadow-w5：拿完還有 w5 的字樣');
  return s;
};
