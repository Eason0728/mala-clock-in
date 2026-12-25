/* 考勤 B2、B3（2026-12-24 修正包 clk2）從 Requests.gs 換回改動前寫法的原始碼（＝修正前的行為）。
 * 給 tests/clk2-peer-night-home-hide.test.js 的「新舊對照」與 CLK2_SRC=base（修正前重現）用；之後別的 PR 改了 Requests.gs 別處也照樣能比。
 * 新加的兩支小函式（reqHomeHit_、reqPeerDayHasWork_）留著不叫，不影響行為。已經是舊寫法就原樣回傳；只換到一部分就丟錯，不會靜靜放過。 */
'use strict';
const PAIRS = [
  // B3 待核清單
  ["  // 直接看 home 名單（同 mgr_req_month；2026-12-24 考勤 B3）：原本看 reqUpperWhy_，同仁兼值班主管時先回 'mgr'，home 的人就漏出來；名單讀不到＝全部當 home（不露）\n" +
   "  if (hideHome) rows = rows.filter(function (r) { return !reqHomeHit_(upc, r.emp_id); });",
   "  if (hideHome) rows = rows.filter(function (r) { return reqUpperWhy_(r.emp_id, ss, upc) !== 'home'; });"],
  // B3 當日申請
  ["    if (upc && reqHomeHit_(upc, r.emp_id)) return;   // 不算支援的人：本店主管看不到（2026-10-29）；直接看 home 名單，兼值班主管也一樣（2026-12-24 考勤 B3，同 mgr_req_month）\n" +
   "    var why = upc ? reqUpperWhy_(r.emp_id, ss, upc) : '';",
   "    var why = upc ? reqUpperWhy_(r.emp_id, ss, upc) : '';\n" +
   "    if (why === 'home') return;   // 不算支援的人：本店主管看不到（2026-10-29）"],
  // B2 別家「有上班」
  ["  var worked = reqPeerDayHasWork_(ids, date, events, dayStart, dayEnd);",
   "  var worked = events.some(function (e) {\n" +
   "    var t = new Date(String(normCellTs(e.ts))).getTime();\n" +
   "    return ids.indexOf(String(e.emp_id)) >= 0 && reqPeerMine_(e) && e.status === 'ok' && t < dayEnd && (String(e.type) === 'in' ? t >= dayStart : t >= dayStart + 6 * 3600000);\n" +
   "  });"],
  ["readEventsSince(ss.getSheetByName('events'), dayStart - REQ_PEER_PREV_MS_).rows,   // 多讀前一天：跨夜班配對（B2，2026-12-24）",
   "readEventsSince(ss.getSheetByName('events'), dayStart).rows,"],
  ["  var events = readEventsSince(ss.getSheetByName('events'), dayStart - REQ_PEER_PREV_MS_).rows;   // 多讀前一天：跨夜班配對（B2，2026-12-24）",
   "  var events = readEventsSince(ss.getSheetByName('events'), dayStart).rows;"],
  ["ck = 'rpd3:' + date", "ck = 'rpd2:' + date"],
];
module.exports = function stripClk2(src) {
  let s = String(src);
  const n = PAIRS.filter((p) => s.includes(p[0])).length;
  if (!n) return s;
  if (n !== PAIRS.length) throw new Error('strip-clk2：只找到 ' + n + '/' + PAIRS.length + ' 處');
  PAIRS.forEach((p) => {
    if (s.split(p[0]).length !== 2) throw new Error('strip-clk2：「' + p[0].slice(0, 30) + '」不是剛好一處');
    s = s.replace(p[0], () => p[1]);
  });
  if (/reqHomeHit_\(upc|reqPeerDayHasWork_\(ids, date, events, dayStart, dayEnd\);|REQ_PEER_PREV_MS_\)/.test(s)) throw new Error('strip-clk2：還有沒換乾淨的地方');
  return s;
};
