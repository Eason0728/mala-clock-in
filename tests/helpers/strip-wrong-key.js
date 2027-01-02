/* 「休息回來時上班按錯成下班」（2027-01-02）在 Requests.gs、Code.gs 加的部分，換回改動前的原文（＝mala-clock-in c06eacb）。
 * 給 tests/miss-break-wrong-key*.test.js 拿「改動前」逐字比對用。每一段都要剛好一次，不然丟錯（不會默默拿錯版本比）。 */
'use strict';
const die = (a) => { throw new Error('改動前的版本做不出來：' + a.slice(0, 60)); };
const cut = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0 || s.indexOf(a, i + 1) >= 0) die(a); return s.slice(0, i) + s.slice(j); };
const swap = (s, a, b) => { if (s.split(a).length !== 2) die(a); return s.replace(a, () => b); };
function requests(s) {
  s = swap(s, "type, bk) { var c = { ts:", "type) { out.push({ ts:");
  s = swap(s, "status: 'ok', __virtual: true }; if (bk) c.__bk = bk; out.push(c); };", "status: 'ok', __virtual: true }); };");
  s = swap(s, "card(d, en, 'out', r); card(reqMin_(st) < reqMin_(en) ? reqNextDate_(d) : d, st, 'in', r); }      // 帶著是哪張單：回來時按錯成下班（reqWrongKeyHits_）要看\n", "card(d, en, 'out'); card(reqMin_(st) < reqMin_(en) ? reqNextDate_(d) : d, st, 'in'); }\n");
  s = swap(s, "e.__virtual === true, bk: e.__bk || null,", "e.__virtual === true,");
  s = cut(s, "  var wk = reqWrongKeyApply_(counted);", "  var segs = [], openIns = []");
  s = swap(s, "mineOuts.indexOf(p) >= 0\n        || wk.hits.some(function (h) { return (h.wrongCard === p || h.nextCard === p) && h.date === date; }))) show.push(p);", "mineOuts.indexOf(p) >= 0)) show.push(p);");
  s = cut(s, "/* ── 休息回來時「上班」按錯成「下班」（2027-01-02）──", "/* ── 同仁：身分 ── */");
  s = cut(s, "        if (bk0.error) {\n          // 回來時「上班」按錯", "      if (diff === 0 && (bk.next");
  s = swap(s, "      if (diff === 0 && (bk.next", "        if (bk0.error) return bk;\n        bk = bk0; row.__taken = true;\n      }\n      if (diff === 0 && (bk.next");
  s = cut(s, "  // 休息回來時按錯成下班（2027-01-02，reqWrongKeyHits_）：10:00", "  (okRows || []).filter(function (r) { return r.kind === 'miss' && used.indexOf(r) < 0; })");
  s = swap(s, "r.kind === 'miss' && used.indexOf(r) < 0; })", "r.kind === 'miss'; })");
  s = swap(s, "virt = [], used = [];\n", "virt = [];\n");
  s = cut(s, "  reqWrongKeySegHits_(segs, (okRows || []).filter(", "  (okRows || []).forEach(function (r) {\n    if (r.kind !== 'miss' || r.status !== 'approved' || used");
  s = swap(s, "r.status !== 'approved' || used.indexOf(r) >= 0) return;", "r.status !== 'approved') return;");
  s = swap(s, "tripCut = false, cardSegs = segs || [];", "tripCut = false;");
  s = cut(s, "    // 休息回來時按錯成下班（2027-01-02）：那張卡已核准的休息單", "    // 出差單蓋住卡差（2026-12-07 主管）：差距");
  return swap(s, "reqCardDiffs_(periods, cardSegs, reqLateGiven_(opt.late_min), tcPos, tcDay)", "reqCardDiffs_(periods, segs || [], reqLateGiven_(opt.late_min), tcPos, tcDay)");
}
function code(s) {
  s = cut(s, "      // 休息回來時按錯成下班、休息單已核准（2027-01-02", "      let st = computeApprovalStatus(periods, typeof reqWrongKeyStatusSegs_");
  s = swap(s, "computeApprovalStatus(periods, typeof reqWrongKeyStatusSegs_ === 'function' ? reqWrongKeyStatusSegs_(stSegs, reqRowsAll, body.emp_id, date, periods) : stSegs,", "computeApprovalStatus(periods, ll ? llSegsMs : punchWithMs,");
  s = cut(s, "  // 休息回來時按錯成下班（2027-01-02）：跟核定當下同一支判斷", "  // 名冊的名字優先（有人改過名時");
  s = swap(s, "[periods, wkFix(punchWithMs),", "[periods, punchWithMs,");
  return swap(s, "[periods, wkFix(llSegs)].concat", "[periods, llSegs].concat");
}
module.exports = { requests, code };
