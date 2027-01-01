/* 考勤正本 A1（2026-12-05，tests/mm-a1-master-approve.test.js）在 Code.gs handleMgrApprove 加的四處（同一個 m_seq 不重寫：入口查記號、拿鎖、鎖內再查、寫完記號）
 * 換回改動前（feat/mm-wp6 的 34ca1b4）的寫法。給「Code.gs 跟某個舊基準逐字相同」那幾支測試用；已經是舊寫法就原樣回傳；只拿掉一半就丟錯，不會靜靜放過。 */
'use strict';
const HUNKS = [   // [A1 的寫法, 舊寫法]
  ["  // 2026-12-05 A1 防重複：正本店寫回（REQ_APPROVE_MSEQ_ 只有 dutyAuthRun_ 驗過簽名＋旗標才會有值）同一個 m_seq 已經寫過，就回 ok、不重寫\n  //（wb_id 暫存 6 小時過了才重送的情況）。沒有 m_seq＝完全不走這段。\n  const mSeq = typeof REQ_APPROVE_MSEQ_ === 'string' && body.dry_run !== true && (typeof body.emp_id === 'string' || typeof body.emp_id === 'number') ? REQ_APPROVE_MSEQ_ : '';\n  if (mSeq && reqMSeqSeen_(date, String(body.emp_id), mSeq)) return reqMSeqDupRes_(ss, date, String(body.emp_id), mSeq);\n", ''],
  ["  // A1：正本旗標的核定一定拿鎖（防重複的查記號＋寫＋放記號要同一把）。撤銷認定曠職也一定拿鎖（2027-01-02，REQ_PEND_BLOCK=off 時也是）：\n  // 它會搬列到留底，中途失敗的倒回（Requests.gs reqMoveApply_）要靠鎖保證不會收掉別人剛搬過去的列。\n  const pendLock = pendOn || verLock || mSeq || kzRevoke ? LockService.getScriptLock() : null;\n", '  const pendLock = pendOn || verLock ? LockService.getScriptLock() : null;\n'],
  ["    if (mSeq && reqMSeqSeen_(date, String(body.emp_id), mSeq)) return reqMSeqDupRes_(ss, date, String(body.emp_id), mSeq);   // 搶鎖的空檔別的請求剛寫完\n", ''],
  ["    if (mSeq) reqMSeqMark_(date, String(body.emp_id), mSeq);   // A1：寫完才記（寫失敗丟例外就不記）\n", ''],
];
module.exports = function stripMmA1(src) {
  const found = HUNKS.filter(function (h) { return src.indexOf(h[0]) >= 0; }).length;
  if (found === 0) return src;
  if (found !== HUNKS.length) throw new Error('strip-mm-a1：只找到 ' + found + '/' + HUNKS.length + ' 處');
  let s = src;
  HUNKS.forEach(function (h) { s = s.replace(h[0], function () { return h[1]; }); });
  return s;
};
