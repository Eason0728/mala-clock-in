/* 整段忘打卡單緊接打卡＝不算早退／遲到、算忘刷 1 天（2026-12-30，Code.gs markMissAdj_）從 Code.gs 拿掉之後的原始碼（逐段換回改動前的原文）。
 * 給「Code.gs 跟某個舊基準逐位元組相同」那幾支守門測試用（同 strip-fx1223-clk1）；本功能由 tests/miss-both-adjacent.test.js 守。
 * 每一段都要剛好出現一次，對不上就丟錯。已經是舊寫法＝原樣回傳。要最先套（在別的 strip-* 之前）。 */
'use strict';
const HUNKS = [
  ["    [punchWithMs, llSegsMs].forEach(function (x) { markMissAdj_(x, lateLeadDayRows_(reqRowsAll, body.emp_id, date), date, String(body.late_min == null ? '' : body.late_min).trim() !== '', dropDupIgnored_(eventRows, ign)); });   // 緊接打卡的整段忘打卡單（2026-12-30）：只影響狀態字\n",
   ""],
  ["  return segs;\n}\n/** 已核准的「整段沒打」忘打卡單（miss_type both）緊接在實際打卡後面／前面 → 在那段打卡上標 missAfter／missBefore（{to:一路接到幾點, gaps:依序經過的空檔，含長度 0}）。\n *  主管 2026-12-30：這種日子不算早退（對稱：不算遲到）、算忘刷 1 天；只有 computeApprovalStatus 看這兩個標記，inMs／outMs 不動（綁單、缺卡張數照舊）。\n *  緊接＝相隔 0～SHORT_GAP_JOIN_MS；單子後面又緊接打卡就一路接下去。用到的空檔記在 gaps，一天累計上限（主管 2026-12-30「一天累計 15 分鐘，比照 12/24」）在 computeApprovalStatus 最後看。\n *  單子跟當天任何一段打卡（單張卡看那一點）重疊＝整張不算、照改之前（送單時不收，但核准後才入帳的卡會造成；剛好相接不算重疊）。\n *  okRows＝這天這位同仁已核准的申請（待審、作廢由呼叫端濾掉）；補單張的 in／out／break 不看。\n *  manualLate＝主管這天有認定遲到分鐘：遲到那側已由主管決定，不標 missBefore（否則會多出一天忘刷），那側的空檔也就不占額度。\n *  eventRows＝算這天打卡段用的同一份打卡：重疊檢查連前一天、後一天的打卡段一起看（打卡段照上班卡日期歸屬，隔天凌晨才上班、或前一天跨夜到今天早上的，不在 segs 裡）。\n *  shortcut: 跨午夜（或 06:00 前開始）的核定時段不套、照改之前（computeApprovalStatus 的 periodInDay_，同 shortGapChain_）；2026-10～12 三千多筆核定只有 3 筆跨夜、沒有跨夜的補單，常態排跨夜班時再做。\n *  shortcut: 中途離開比照遲到（REQ_GAP_LATE_FROM，gapLateSpan_）的日子只看頭尾；夾在兩段打卡中間的單子不抵那段中途離開，要抵時再改 gapLateSpan_。 */\nfunction markMissAdj_(segs, okRows, date, manualLate, eventRows) {\n  const rows = (okRows || []).filter(function (r) { return r.kind === 'miss' && String(r.miss_type) === 'both'; });\n  if (!rows.length || typeof reqSegsWithMiss_ !== 'function') return segs;\n  const pair = function (x) { return [x.inMs, x.outMs]; }, flip = function (x) { return [-x[1], -x[0]]; };\n  const all = [-1, 1].reduce(function (a, n) {\n    const d = addDaysStr(date, n);\n    return a.concat(dayPunchSegments(eventRows, rows[0].emp_id, d).segments.map(function (x) {\n      return { inMs: x.in ? hmToMs(d, x.in) : null, outMs: x.out ? hmToMs(x.cross ? addDaysStr(d, 1) : d, x.out) : null };\n    }));\n  }, segs);\n  const slips = reqSegsWithMiss_([], rows, date).map(pair).filter(function (y) {\n    return !all.some(function (x) { return (x.inMs == null ? x.outMs : x.inMs) < y[1] && (x.outMs == null ? x.inMs : x.outMs) > y[0]; });\n  });\n  const cards = segs.filter(function (x) { return x.inMs != null && x.outMs != null; }).map(pair);\n  const reach = function (t, sl, cs) {      // 從 t 往後接：第一個一定要是單子，之後單子或打卡都可以\n    let to = t;\n    const gaps = [];\n    for (;;) {\n      const x = (gaps.length ? sl.concat(cs) : sl).filter(function (y) { return y[1] > y[0] && y[0] >= to && y[0] - to <= SHORT_GAP_JOIN_MS; })\n        .sort(function (y, z) { return y[0] - z[0] || z[1] - y[1]; })[0];      // 先接最近的，結果不隨申請表的列順序變\n      if (!x) return gaps.length ? { to: to, gaps: gaps } : null;\n      gaps.push([to, x[0]]);\n      to = x[1];\n    }\n  };\n  segs.forEach(function (s) {\n    const a = s.outMs == null ? null : reach(s.outMs, slips, cards);\n    const b = s.inMs == null || manualLate ? null : reach(-s.inMs, slips.map(flip), cards.map(flip));      // 往前接＝時間反過來往後接\n    if (a) s.missAfter = a;\n    if (b) s.missBefore = { to: -b.to, gaps: b.gaps.map(flip) };\n  });\n",
   ""],
  ["/** 核定時段在同一個台北日 06:00～24:00 之內（打卡段才拿得全）；shortGapChain_ 與緊接忘打卡單共用 */\nfunction periodInDay_(p) {\n  const d0 = Math.floor((p.startMs + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;      // 核定開始那天的台北 00:00\n  return !(p.startMs < d0 + SHORT_GAP_DAY_FROM_MS || p.endMs > d0 + 86400000);\n}\n",
   ""],
  ["  if (!periodInDay_(p)) return null;\n",
   "  const d0 = Math.floor((p.startMs + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;      // 核定開始那天的台北 00:00\n  if (p.startMs < d0 + SHORT_GAP_DAY_FROM_MS || p.endMs > d0 + 86400000) return null;\n"],
  ["  let outMs = hit[0].s.outMs, totalMs = 0;\n  const gaps = [];\n",
   "  let outMs = hit[0].s.outMs, totalMs = 0;\n"],
  ["      gaps.push([outMs, x.inMs]);\n",
   ""],
  ["  return { idx: hit.map(function (x) { return x.i; }), inMs: hit[0].s.inMs, outMs: outMs, gaps: gaps };\n",
   "  return { idx: hit.map(function (x) { return x.i; }), inMs: hit[0].s.inMs, outMs: outMs };\n"],
  ["  const off = segOff_ > 0 ? segOff_ : 0, periods0 = periods;\n",
   "  const off = segOff_ > 0 ? segOff_ : 0;\n"],
  ["  // 上班卡晚＝遲到、下班卡早＝早退；那張卡緊接已核准的整段忘打卡單（markMissAdj_）→ 比到單子補的時間，改標那張卡無打卡（薪資 payMissingCards 算忘刷，同一天只算 1 天）\n  // 班末以後（班首以前）才碰到的單子、打卡不接：同 shortGapChain_ 只看跟這段核定有重疊的卡，班外的空檔不占額度、剩下的分鐘照記\n  // 起頭那張卡自己在班外（只有單張卡會這樣：loneCardsForPeriods_ 前後 4 小時都配）也不接：從班內的卡往班末（班首）接，接到的每一段才一定跟核定時段有重疊\n  const midGaps = {}, slipGaps = {};      // 這天不計較的空檔（起-迄 → 毫秒，同一個只算一次）：12/24 班中間離開接起來的／緊接忘打卡單用到的\n  const useGaps = function (box, gaps) { gaps.forEach(function (g) { box[g.join('-')] = g[1] - g[0]; }); };\n  const cutGap = function (m, side, bad) {      // 標記只留到第一個不能用的空檔（bad）之前，退回那個空檔靠打卡的那頭（side：missAfter＝0、missBefore＝1）；第一個就不能用＝null\n    const i = m ? m.gaps.findIndex(bad) : -1;\n    return i < 0 ? m : i === 0 ? null : { to: m.gaps[i][side], gaps: m.gaps.slice(0, i) };\n  };\n  const markLate = function (p, pi, inMs, seg, gapMs) {      // gapMs：中途離開比照遲到（gapLate）那天，中間空檔併進同一個遲到\n    const m = inMs > p.startMs && inMs <= p.endMs && periodInDay_(p) ? cutGap(seg.missBefore, 1, function (g) { return g[0] <= p.startMs; }) : null;\n    const late = Math.max(0, (m ? m.to : inMs) - p.startMs) + (gapMs || 0);\n    if (late > 0) notes.push('遲到' + Math.round(late / 60000) + '分');\n    if (m) { add(segMissNote(inNo[pi], SEG_MISS_IN)); useGaps(slipGaps, m.gaps); }\n  };\n  const markEarly = function (p, pi, outMs, seg) {\n    const m = outMs < p.endMs && outMs >= p.startMs && periodInDay_(p) ? cutGap(seg.missAfter, 0, function (g) { return g[1] >= p.endMs; }) : null, t = m ? m.to : outMs;\n    if (t < p.endMs) notes.push('早退' + Math.round((p.endMs - t) / 60000) + '分');\n    if (m) { add(segMissNote(outNo[pi], SEG_MISS_OUT)); useGaps(slipGaps, m.gaps); }\n  };\n",
   ""],
  ["        markLate(p, pi, c.inMs, c);\n",
   "        if (c.inMs > p.startMs) notes.push('遲到' + Math.round((c.inMs - p.startMs) / 60000) + '分');\n"],
  ["        markEarly(p, pi, c.outMs, c);\n",
   "        if (c.outMs < p.endMs) notes.push('早退' + Math.round((p.endMs - c.outMs) / 60000) + '分');\n"],
  ["    const segAt = function (c, k, t) { return c ? fullSegs[c.idx.filter(function (i) { return fullSegs[i][k] === t; })[0]] : seg; };\n",
   ""],
  ["      markLate(p, pi, span.inMs, segAt(span, 'inMs', span.inMs), span.gapMs);\n      markEarly(p, pi, span.outMs, segAt(span, 'outMs', span.outMs));\n",
   "      const lateMs = Math.max(0, span.inMs - p.startMs) + span.gapMs;\n      if (Math.round(lateMs / 60000) > 0) notes.push('遲到' + Math.round(lateMs / 60000) + '分');\n      if (span.outMs < p.endMs) notes.push('早退' + Math.round((p.endMs - span.outMs) / 60000) + '分');\n"],
  ["    if (chain) { chain.idx.forEach(function (i) { usedIdx[i] = true; }); useGaps(midGaps, chain.gaps); }\n",
   "    if (chain) chain.idx.forEach(function (i) { usedIdx[i] = true; });\n"],
  ["    markLate(p, pi, inMs, segAt(chain, 'inMs', inMs));\n    markEarly(p, pi, outMs, segAt(chain, 'outMs', outMs));\n",
   "    if (inMs > p.startMs) notes.push('遲到' + Math.round((inMs - p.startMs) / 60000) + '分');\n    if (outMs < p.endMs) notes.push('早退' + Math.round((p.endMs - outMs) / 60000) + '分');\n"],
  ["\n  // 緊接忘打卡單的空檔＋班中間離開的空檔，一天合計超過 SHORT_GAP_TOTAL_MS → 這天的忘打卡單只套到第一個空檔之前，隔著空檔的照改之前（同 12/24：超過就照舊，不挑幾個空檔來接）。\n  // 單子跟卡剛好相接（沒有空檔）的不占額度、照套；12/24 那條的結果不受這裡影響\n  const sumMs = function (o) { return Object.keys(o).reduce(function (a, k) { return a + o[k]; }, 0); };\n  if (sumMs(slipGaps) > 0 && sumMs(Object.assign({}, midGaps, slipGaps)) > SHORT_GAP_TOTAL_MS) {\n    const gap = function (g) { return g[0] !== g[1]; };\n    const plain = punchSegments.map(function (x) { return Object.assign({}, x, { missAfter: cutGap(x.missAfter, 0, gap), missBefore: cutGap(x.missBefore, 1, gap) }); });\n    return computeApprovalStatus(periods0, plain, hadUnrecordedAttempts, isTrip, breakWindow, gapLate, false, segOff_);\n  }\n",
   ""],
  ["  const given = lateLeadGivenOf_(st0);\n  const segs = (mode === 'on' ? d.segs : d.segsW).map(function (x) { return given === '' ? x : Object.assign({}, x, { missBefore: null }); });      // 同 markMissAdj_ 的 manualLate\n  let st = computeApprovalStatus.apply(null, [periods, segs].concat(rest).concat([mode === 'on']));\n  st = applyManualLate(st, given);\n",
   "  let st = computeApprovalStatus.apply(null, [periods, mode === 'on' ? d.segs : d.segsW].concat(rest).concat([mode === 'on']));\n  st = applyManualLate(st, lateLeadGivenOf_(st0));\n"],
  ["/** 緊接忘打卡單（markMissAdj_）每天重算要的申請表。lateLead 原有的讀法（下面 lateLeadReqRows_、cache.rows）一個字不動，這裡只看它的結果：\n *  它讀成功了＝共用同一份；它還沒讀、這一批也還沒跑完（cache.missWait）＝回 null，那列等最後再算（先讀的話，剛好那一刻讀不到就會影響到它，或讓它少遇到一次失敗）；\n *  其他＝自己另外讀，讀不到只當作沒有單（那列照改之前算），不寫回 cache.rows。\n *  shortcut: 套過的列狀態字有「第N段…無打卡」，40 天內、沒鎖薪前每晚都會重算；任何一晚讀不到，就寫回早退／遲到。隔晚讀得到時，\n *  那天另有無打卡／忘刷卡標記的會恢復；字只剩早退／遲到的不會再被挑到、不會恢復，要主管重新核定。真的常發生再想辦法記住要補算的列（approved 不能加欄，會跟 Mac mini 正本對不上） */\nfunction missAdjRows_(ss, cache) {\n  if (cache.rows) return cache.rows;\n  if (cache.rows === undefined && cache.missWait) return null;\n  if (cache.missRows === undefined) {\n    try { cache.missRows = typeof reqRows_ === 'function' ? reqRows_(ss) : []; } catch (e) { cache.missRows = []; console.log('每天重算：申請表讀取失敗，緊接忘打卡單這次當作沒有單：' + e); }\n  }\n  return cache.missRows;\n}\n",
   ""],
  ["  [segs, segsW].forEach(function (x) { markMissAdj_(x, ok, date, false, ev); });      // 同 handleMgrApprove\n",
   ""],
  ["  // 緊接打卡的整段忘打卡單：同 handleMgrApprove，看重算當下已核准的單（之後作廢＝回到早退／遲到）；只在會記早退／遲到時才需要看\n  if (/遲到|早退/.test(st) && !(reqCache && reqCache.missOff)) {\n    const missRows = missAdjRows_(ss, reqCache || {});\n    if (!missRows) return { skip: 'later' };\n    [punchWithMs, llSegs].forEach(function (x) { markMissAdj_(x, lateLeadDayRows_(missRows, empId, date), date, !!manualNote, eventRows); });\n    st = computeApprovalStatus.apply(null, llMode === 'on' ? casNew.concat([true]) : casArgs.concat([false]));\n  }\n",
   ""],
  ["  const reqCache = { apprAt: lateLeadApprAtMap_(approvedRowsAll), missWait: true };\n  const later = [];      // 要看緊接忘打卡單、但申請表還沒讀的列：整批跑完再算（missAdjRows_）\n",
   "  const reqCache = { apprAt: lateLeadApprAtMap_(approvedRowsAll) };\n"],
  ["      const one = function () {      // 這層沒有再縮排，方便跟改之前逐行比\n",
   ""],
  ["      if (r.skip === 'later') { later.push(one); return; }\n",
   ""],
  ["      };\n      one();\n",
   ""],
  ["  reqCache.missWait = false;\n  later.forEach(function (one) { one(); });\n",
   ""],
  ["  const reqCache = { apprAt: lateLeadApprAtMap_(approvedRowsAll), missOff: true };   // missOff：回填只補少刷，不看緊接忘打卡單（之後每天重算會看）；其餘同 recheckPendingApprovalStatuses（2026-11-26 第三輪、第三輪之二）\n",
   "  const reqCache = { apprAt: lateLeadApprAtMap_(approvedRowsAll) };   // 同 recheckPendingApprovalStatuses（2026-11-26 第三輪、第三輪之二）\n"],
];
module.exports = function stripMissAdj(src) {
  const n = HUNKS.map(function (h) { return src.split(h[0]).length - 1; });
  if (n.every(function (x) { return x === 0; })) return src;
  if (n.some(function (x) { return x !== 1; })) throw new Error('strip-miss-adj：每段要剛好出現一次，實際 ' + n.join('、'));
  return HUNKS.reduce(function (s, h) { return s.replace(h[0], function () { return h[1]; }); }, src);
};
