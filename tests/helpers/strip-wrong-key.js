/* 「休息回來時上班按錯成下班」（2027-01-02）在 Requests.gs、Code.gs 加的部分，換回改動前的原文（＝mala-clock-in c06eacb）。
 * 給 tests/miss-break-wrong-key*.test.js 拿「改動前」逐字比對用。每一段都要剛好一次，不然丟錯（不會默默拿錯版本比）。 */
'use strict';
const die = (a) => { throw new Error('改動前的版本做不出來：' + a.slice(0, 60)); };
const cut = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0 || s.indexOf(a, i + 1) >= 0) die(a); return s.slice(0, i) + s.slice(j); };
const swap = (s, a, b) => { if (s.split(a).length !== 2) die(a); return s.replace(a, () => b); };
function requests(s) {
  s = swap(s, "  var row = null, card = function (d, hm, type) {", "  var card = function (d, hm, type) {");
  s = swap(s, "status: 'ok', __virtual: true, __row: row }); };      // __row：哪張單補的（reqWrongKeyApply_ 要看）\n", "status: 'ok', __virtual: true }); };\n");
  s = swap(s, "mt = String(r.miss_type || '');\n    row = r;\n", "mt = String(r.miss_type || '');\n");
  s = swap(s, "e.__virtual === true, row: e.__row || null,", "e.__virtual === true,");
  s = cut(s, "  var wk = reqWrongKeyApply_(counted, events, empId);", "  var segs = [], openIns = []");
  s = swap(s, "mineOuts.indexOf(p) >= 0\n        || wk.hits.some(function (h) { return (h.wrongCard === p || h.nextCard === p) && h.date === date; }))) show.push(p);", "mineOuts.indexOf(p) >= 0)) show.push(p);");
  s = cut(s, "/* ── 休息回來時「上班」按錯成「下班」（2027-01-02）──", "/* ── 同仁：身分 ── */");
  s = swap(s, "function reqValidate_(b, me, events, today, existing, proxy, dry) {", "function reqValidate_(b, me, events, today, existing, proxy) {");
  s = swap(s, "期限（呼叫端自己限）；dry：只試收不收得下，不找白話訊息（reqWrongKeyTry_）\n", "期限（呼叫端自己限）\n");
  s = cut(s, "        if (bk0.error) {\n          // 回來時「上班」按錯", "      if (diff === 0 && (bk.next");
  s = swap(s, "      if (diff === 0 && (bk.next", "        if (bk0.error) return bk;\n        bk = bk0; row.__taken = true;\n      }\n      if (diff === 0 && (bk.next");
  s = cut(s, "  // 休息回來時按錯成下班（2027-01-02，reqWrongKeyHits_）：10:00", "  (okRows || []).filter(function (r) { return r.kind === 'miss' && used.indexOf(r) < 0; })");
  s = swap(s, "r.kind === 'miss' && used.indexOf(r) < 0; })", "r.kind === 'miss'; })");
  s = swap(s, "virt = [], used = [];\n", "virt = [];\n");
  s = cut(s, "  reqWrongKeySegHits_(segs, (okRows || []).filter(", "  (okRows || []).forEach(function (r) {\n    if (r.kind !== 'miss' || r.status !== 'approved' || used");
  s = swap(s, "r.status !== 'approved' || used.indexOf(r) >= 0) return;", "r.status !== 'approved') return;");
  s = swap(s, "tripCut = false, cardSegs = segs || [];", "tripCut = false;");
  s = cut(s, "    // 休息回來時按錯成下班（2027-01-02）：那張卡已核准的休息單", "    // 出差單蓋住卡差（2026-12-07 主管）：差距");
  s = swap(s, "var y = { in: x.in, out: x.out, inMs: x.inMs, outMs: x.outMs }; if (x.wk_ok === true) y.wk_ok = true; return y; });", "return { in: x.in, out: x.out, inMs: x.inMs, outMs: x.outMs }; });");
  const seg = "punchDay.segments.map(function (x) { return reqSegMs_(x, date); }) : [];";
  if (s.split(seg).length !== 3) die(seg);      // 看板與單日檢查各一處
  s = s.split(seg).join("punchDay.segments.map(function (x) {\n        return { inMs: x.in ? reqHmMs_(date, x.in) : null, outMs: x.out ? reqHmMs_(x.cross ? addDaysStr(date, 1) : date, x.out) : null };\n      }) : [];");
  return swap(s, "reqCardDiffs_(periods, cardSegs, reqLateGiven_(opt.late_min), tcPos, tcDay)", "reqCardDiffs_(periods, segs || [], reqLateGiven_(opt.late_min), tcPos, tcDay)");
}
function code(s) {
  // 打卡段上的標記 wk_ok（wrongKeyMark_）與帶標記的換單位
  s = swap(s, "  if (typeof wrongKeyMark_ === 'function') wrongKeyMark_(segments, paired, evs, dateStr);\n", "");
  s = cut(s, "/**\n * 「休息回來時上班按錯成下班」（2027-01-02", "/**\n * 判斷某天參考時數是否該留白（A3：");
  // 算版本前把標記收起來（mgr_day with_ver）
  s = cut(s, "  if (body.with_ver === true && typeof dutyAttachVer_ === 'function') {\n    // wk_ok（wrongKeyMark_）", "  return res;\n}\n\n/**\n * API：{action:'mgr_approve', mgr_key, date, emp_id, periods");
  s = swap(s, "核定時拿來比對\n  return res;\n}\n\n/**\n * API：{action:'mgr_approve'", "核定時拿來比對\n  if (body.with_ver === true && typeof dutyAttachVer_ === 'function') return dutyAttachVer_(res, date);\n  return res;\n}\n\n/**\n * API：{action:'mgr_approve'");
  s = swap(s, "return Object.assign({ in: s.in, out: s.out, inMs:", "return { in: s.in, out: s.out, inMs:");
  s = swap(s, "hmToMs(s.cross ? addDaysStr(date, 1) : date, s.out) : null }, s.wk_ok === true ? { wk_ok: true } : null);", "hmToMs(s.cross ? addDaysStr(date, 1) : date, s.out) : null };");
  ["      ", "    "].forEach((p) => {
    s = swap(s, "\n" + p + "return Object.assign({\n", "\n" + p + "return {\n");
    s = swap(s, "\n" + p + "}, s.wk_ok === true ? { wk_ok: true } : null);" + (p.length > 4 ? "      // wk_ok：見 wrongKeyMark_" : "") + "\n", "\n" + p + "};\n");
  });
  // 申請表讀取失敗＝跳過並記筆數
  s = cut(s, "  let reqReadFailed = 0;", "  dates.forEach(function (date) {\n    const dayMap = approvedMap[date];\n    if (!dayMap) return;\n    // 薪資鎖月後不可以再動（2026-11-15）：系統重算");
  s = swap(s, "      if (r.skip === 'req_read_failed') reqReadFailed++;\n      if (r.skip === 'wrong_key_changed') wkChanged.push({ date: date, emp_id: empId, name: rec.name });\n", "");
  s = cut(s, "  if (reqReadFailed) out.req_read_failed", "  return out;\n}\n\n// 一次性回填的最大天數區間");
  s = cut(s, "      if (r.skip === 'req_read_failed') skipped.push(", "      if (r.skip) return;\n      if (r.manual_late) {");
  s = cut(s, "      // 休息回來時按錯成下班、休息單已核准（2027-01-02", "      let st = computeApprovalStatus(periods, typeof reqWrongKeyStatusSegs_");
  s = swap(s, "computeApprovalStatus(periods, typeof reqWrongKeyStatusSegs_ === 'function' ? reqWrongKeyStatusSegs_(stSegs, reqRowsAll, body.emp_id, date, periods) : stSegs,", "computeApprovalStatus(periods, ll ? llSegsMs : punchWithMs,");
  s = cut(s, "/* 休息回來時按錯成下班的日子，每天重算的規則（2027-01-02", "function recomputeApprovalStatusOf(");
  s = cut(s, "  // 休息回來時按錯成下班（2027-01-02）：核定當時是、現在不是", "  // 名冊的名字優先（有人改過名時");
  s = cut(s, "  // 休息回來時按錯成下班：核定後那天的卡被改過或晚補進來", "  return {\n    name: rosterNow ? rosterNow.name : rec.name,\n    newStatusText:");
  s = cut(s, "  eventRows = dayEventsOf_(eventRows, empId, date);", "  const punch = dayPunchSegments(eventRows, empId, date);\n  const punchWithMs = punch.segments.map(function (s) {\n    const outDate = s.cross ? addDaysStr(date, 1) : date;\n    return ");
  if (s.split(", apprSt: wrongKeyApprSt_(approvedRowsAll) };").length !== 3) die("apprSt");      // 每天重算與回填各一處
  s = s.split(", apprSt: wrongKeyApprSt_(approvedRowsAll) };").join(" };");
  s = swap(s, "[periods, wkFix(punchWithMs),", "[periods, punchWithMs,");
  return swap(s, "[periods, wkFix(llSegs)].concat", "[periods, llSegs].concat");
}
/* 把一個 gs-sandbox 換成改動前的程式：兩版的差別全部在函式裡（這裡逐字確認），所以只把有改的那幾支換回去，不整檔重載（const 不能重複宣告）。
 * 多改了別支函式＝丟錯，要把名字補進 FNS。 */
const FNS = { requests: ['reqMissVirtual_', 'reqPunchObj_', 'reqDayInfo_', 'reqValidate_', 'reqSegsWithMiss_', 'reqOtPunchCards_', 'reqBindCheck_', 'reqLateLeadSegs_', 'bindRevokeScan_', 'handleApproveStrictPreview_'],
  code: ['handleMgrDay', 'handleMgrApprove', 'dayPunchSegments', 'lateLeadDataAt_', 'recomputeApprovalStatusOf', 'recheckPendingApprovalStatuses', 'backfillMissingPunchGroups'] };
const ADDED = { requests: [['/* ── 休息回來時「上班」按錯成「下班」', '/* ── 同仁：身分 ── */']],
  code: [['/**\n * 「休息回來時上班按錯成下班」（2027-01-02', '/**\n * 判斷某天參考時數是否該留白（A3：'], ['/* 休息回來時按錯成下班的日子，每天重算的規則（2027-01-02', 'function recomputeApprovalStatusOf(']] };
function revert(sb) {
  const fs = require('fs'), path = require('path'), vm = require('vm'), root = process.env.GS_ROOT || path.join(__dirname, '..', '..');
  for (const [f, k] of [['Requests.gs', 'requests'], ['Code.gs', 'code']]) {
    const cur = fs.readFileSync(path.join(root, 'apps-script', f), 'utf8'), src = module.exports[k](cur);
    const body = (s, n) => { const i = s.indexOf('\nfunction ' + n + '('), j = s.indexOf('\n}\n', i); if (i < 0 || j < 0) throw new Error(n); return s.slice(i, j + 2); };
    const rest = (s) => FNS[k].reduce((a, n) => a.replace(body(a, n), () => ''), s);
    let a = cur;
    ADDED[k].forEach(([p, q]) => { const i = a.indexOf(p), j = a.indexOf(q, i); if (i < 0 || j < 0) die(p); a = a.slice(0, i) + a.slice(j); });
    if (rest(a) !== rest(src)) throw new Error(f + '：有別的地方也改了，這份對照要跟著補');
    FNS[k].forEach((n) => vm.runInContext(body(src, n), sb));
    (cur.match(/^function \w+/gm) || []).map((x) => x.slice(9)).filter((n) => !src.includes('\nfunction ' + n + '(')).forEach((n) => vm.runInContext(n + ' = undefined;', sb));      // 新加的函式＝沒有
  }
}
module.exports = { requests, code, revert };
