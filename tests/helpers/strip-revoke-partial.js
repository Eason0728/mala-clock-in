/* 部分失敗記號（2027-01-02，PR 411）從 Code.gs 拿掉之後的原始碼（逐段換回改動前的原文）。
 * 給「Code.gs 跟某個舊基準逐位元組相同」那幾支守門測試用：它們守的是別的功能沒動到 Code.gs；
 * 記號本身由 tests/revoked-cols.test.js（十二）守。
 * 每一段都要剛好出現一次，對不上就丟錯，不會靜靜放過。已經是舊寫法＝原樣回傳。要最先套（在別的 strip-* 之前）。
 * .withLock：連同一支 PR 的「撤銷認定曠職一定拿鎖」（同檔三守）一起換回；給鏈裡沒有 strip-mm-a1 的測試用（strip-mm-a1 自己會處理那一行）。 */
'use strict';
const HUNKS = [
  ["            && kzRevokePlan_(ss, date, String(body.emp_id), String(roster.name), approvedMapAll, prevRec, mgr, body))) {\n        // 部分失敗記號（2027-01-02）：撤銷搬到一半後重送，核定列已經不在、會走到這裡——回部分失敗，不是 bad_periods\n        const partBad = body.dry_run !== true && typeof reqPartBlocked_ === 'function' ? reqPartBlocked_(date, String(body.emp_id)) : '';\n        return partBad ? reqPartRes_(partBad) : { ok: false, error: 'bad_periods' };\n      }\n",
   "            && kzRevokePlan_(ss, date, String(body.emp_id), String(roster.name), approvedMapAll, prevRec, mgr, body))) return { ok: false, error: 'bad_periods' };\n"],
  ["    // 部分失敗記號（2027-01-02，Requests.gs reqPartApproveBlocked_）：這人這天（或會被改寫的同名假別那一位）上次只搬了一部分，核定、撤銷認定都不寫\n    const partWhy = typeof reqPartApproveBlocked_ === 'function' ? reqPartApproveBlocked_(ss, date, String(body.emp_id), String(roster.name), leaves) : '';\n    if (partWhy) return reqPartRes_(partWhy);\n", ""],
  [", KZ_REVOKE_WHY_ + '（' + actor + '）', { from: 'mgr_approve_kz_revoke' });\n", ", KZ_REVOKE_WHY_ + '（' + actor + '）');\n"],
  // 系統重算（recheckPendingApprovalStatuses）與少刷回填（backfillMissingPunchGroups）遇記號略過
  ["  const partMemo = {}, partSkipped = [];   // 部分失敗記號（2027-01-02）：有記號的人日不追加列；總記號整趟只讀一次\n", ""],
  ["      const partWhy = typeof reqPartBlocked_ === 'function' ? reqPartBlocked_(date, empId, partMemo) : '';\n      if (partWhy) {\n        partSkipped.push({ date: date, emp_id: empId, name: r.name, from: statusText, to: r.newStatusText, reason: reqPartMsg_(partWhy), error: reqPartCode_(partWhy) });\n        console.log('系統重算略過（部分失敗記號）：' + date + ' ' + empId + ' ' + partWhy);\n        return;\n      }\n", ""],
  ["  if (partSkipped.length) out.skipped = partSkipped;\n", ""],
  ["  if (result.skipped) out.skipped = result.skipped;   // 部分失敗記號略過的人日（有才帶）\n", ""],
  ["  const partMemo = {};   // 部分失敗記號（2027-01-02）：套用時總記號整趟只讀一次\n", ""],
  ["      const partWhy = apply === true && typeof reqPartBlocked_ === 'function' ? reqPartBlocked_(date, empId, partMemo) : '';\n      if (partWhy) {\n        skipped.push({ date: date, emp_id: empId, name: r.name, from: statusText, to: r.newStatusText,\n                       reason: reqPartMsg_(partWhy), error: reqPartCode_(partWhy) });\n        return;\n      }\n", ""],
];
const LOCK = [
  ["  // A1：正本旗標的核定一定拿鎖（防重複的查記號＋寫＋放記號要同一把）。撤銷認定曠職也一定拿鎖（2027-01-02，REQ_PEND_BLOCK=off 時也是）：\n  // 它會搬列到留底，中途失敗的倒回（Requests.gs reqMoveApply_）要靠鎖保證不會收掉別人剛搬過去的列。\n  const pendLock = pendOn || verLock || mSeq || kzRevoke ? LockService.getScriptLock() : null;\n",
   "  const pendLock = pendOn || verLock || mSeq ? LockService.getScriptLock() : null;   // A1：正本旗標的核定一定拿鎖（防重複的查記號＋寫＋放記號要同一把）\n"],
];
function apply(src, hunks) {
  const found = hunks.filter(function (h) { return src.indexOf(h[0]) >= 0; }).length;
  if (found === 0) return src;
  if (found !== hunks.length) throw new Error('strip-revoke-partial：只找到 ' + found + '/' + hunks.length + ' 處');
  let s = src;
  hunks.forEach(function (h) {
    if (s.split(h[0]).length !== 2) throw new Error('strip-revoke-partial：有一段不是剛好出現一次');
    s = s.replace(h[0], function () { return h[1]; });
  });
  return s;
}
module.exports = function stripRevokePartial(src) { return apply(src, HUNKS); };
module.exports.withLock = function (src) { return apply(apply(src, HUNKS), LOCK); };
