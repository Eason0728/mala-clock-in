/**
 * 作廢同步設定（範本）。只放在「被別家抄」的來源店 GAS 專案（目前＝央廚）。
 * 正式檔叫 MirrorPushConfig.js，放在部署目錄（~/mala-gas/<央廚資料夾>/），**不進公開 repo**（含試算表 ID）。
 * 沒有這個檔＝作廢時不去動別家的表（跟改版前一樣，等抄入方每天 04:00 重抄）。
 *
 * label      顯示用名稱（寫進 mirror_push_log）。
 * ss_id      抄入方（總部）的打卡試算表 ID＝總部 程式碼.js 的 CONFIG.SPREADSHEET_ID。
 * codes      抄入方 MirrorConfig.js 裡「ss_id 指到本店這份表」的每一個 code（兩個代碼指同一份表就兩個都填）。
 * emp_prefix 跟抄入方 MirrorConfig.js 的 emp_prefix 相同。**不可為空**。
 * 抄到兩個單位就寫兩筆。
 */
var MIRROR_PUSH_TARGETS = [
  { label: '總部', ss_id: 'PASTE_總部打卡試算表ID', codes: ['CF'], emp_prefix: 'HQ-' },
];
