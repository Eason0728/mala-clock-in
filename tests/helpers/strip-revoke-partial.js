/* 部分失敗記號（2027-01-02，PR 411）從 Code.gs 拿掉之後的原始碼（逐段換回改動前的原文）。
 * 給「Code.gs 跟某個舊基準逐位元組相同」那幾支守門測試用：它們守的是別的功能沒動到 Code.gs；
 * 記號本身由 tests/revoked-cols.test.js（十二）守。
 * 每一段都要剛好出現一次，對不上就丟錯，不會靜靜放過。已經是舊寫法＝原樣回傳。要最先套（在別的 strip-* 之前）。
 * .withLock：連同一支 PR 的「撤銷認定曠職一定拿鎖」（同檔三守）一起換回；給鏈裡沒有 strip-mm-a1 的測試用（strip-mm-a1 自己會處理那一行）。 */
'use strict';
const HUNKS = [
  ["            && kzRevokePlan_(ss, date, String(body.emp_id), String(roster.name), approvedMapAll, prevRec, mgr, body))) {\n        // 部分失敗記號（2027-01-02）：撤銷搬到一半後重送，核定列已經不在、會走到這裡——回部分失敗，不是 bad_periods\n        return body.dry_run !== true && typeof reqPartBlocked_ === 'function' && reqPartBlocked_(date, String(body.emp_id)) ? reqPartRes_() : { ok: false, error: 'bad_periods' };\n      }\n",
   "            && kzRevokePlan_(ss, date, String(body.emp_id), String(roster.name), approvedMapAll, prevRec, mgr, body))) return { ok: false, error: 'bad_periods' };\n"],
  ["    // 部分失敗記號（2027-01-02，Requests.gs reqPartApproveBlocked_）：這人這天（或會被改寫的同名假別那一位）上次只搬了一部分，核定、撤銷認定都不寫\n    if (typeof reqPartApproveBlocked_ === 'function' && reqPartApproveBlocked_(ss, date, String(body.emp_id), String(roster.name), leaves)) return reqPartRes_();\n", ""],
  [", KZ_REVOKE_WHY_ + '（' + actor + '）', { from: 'mgr_approve_kz_revoke' });\n", ", KZ_REVOKE_WHY_ + '（' + actor + '）');\n"],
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
