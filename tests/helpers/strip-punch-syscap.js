/* 打卡紀錄頁的系統補卡標記（payroll_punch 多帶 sys，2026-12-30）從 Payroll.gs 拿掉之後的原始碼（＝改動前逐位元組）。
 * 給「跟某個舊基準逐字相同／函式清單」那幾支測試用；本功能的行為由 tests/punch-syscap-label.test.js 守。
 * 接在每條 strip 鏈的根（strip-custom-carry 開頭）。本來就沒有＝原樣回傳；改動後的寫法出現超過一次就丟錯。 */
'use strict';
const NEW = "    const p = { time: tsHm(ts), type: String(e.type || ''), status: String(e.status || ''),\n      within: String(e.within_range || ''), dist: e.distance_m === '' || e.distance_m == null ? '' : Number(e.distance_m) };\n    if (String(e.source || '') === 'system_cap') p.sys = true;   // 系統補的下班卡（同 Cap10.gs CAP_SRC）；一般卡不帶這個欄位\n    slot(d, emp).punches.push(p);\n";
const OLD = "    slot(d, emp).punches.push({ time: tsHm(ts), type: String(e.type || ''), status: String(e.status || ''),\n      within: String(e.within_range || ''), dist: e.distance_m === '' || e.distance_m == null ? '' : Number(e.distance_m) });\n";
module.exports = function stripPunchSyscap(src) {
  const parts = String(src).split(NEW);
  if (parts.length > 2) throw new Error('strip-punch-syscap：改動後的寫法出現 ' + (parts.length - 1) + ' 次');
  return parts.join(OLD);
};
