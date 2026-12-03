/**
 * 考勤異常候補提醒（Phase 2，2026-11-07）：各店唯讀動作 att_digest_data。
 *
 * {action:'att_digest_data', mgr_key, store?, from, to, since, until, unapproved_from?, include_xmap?}
 *   since／until：ISO 時間；since 也可用 since_by_store:{<店>:ISO}（一店一呼叫時取該店或唯一那個 key）。
 *   from／to：YYYY-MM-DD，含頭尾最多 35 天。unapproved_from：未核定的起算日，最多 56 天前（預設＝56 天前）。
 *
 * leave_hours（days／newly_approved 每列）＝當天該同仁 leave 分頁（已核准）的請假時數總和，不含出差；沒有＝0。
 *   與 mgr_day 的 leaves 同一支 leaveByDateName_（Code.gs），一次讀表、依日期＋姓名建表。
 * first_approved_at／revoked（days 每列；revoked 也加在 unapproved 每列，2026-12-01 月結「核定逾期次數」用，主管：乙，改九店）：
 *   first_approved_at ＝ approved 與 approved_revoked（被打回的核定整列搬去的留底分頁，Requests.gs reqRevokeFinal_／bind_revoke／ft8_revoke）
 *                       同 (日期, emp_id) 所有列裡最早的 entered_at；沒有任何一列＝null。approved_at 的意思不變（仍是最新一筆）。
 *   revoked           ＝ approved_revoked 有這個 (日期, emp_id) 的列＝true（曾有核定被打回，之後有沒有重新核定都一樣）。
 *   兩者都排除鏡像列（mirror_src 有值）。approved_revoked 分頁不存在＝當空（沒人被打回過），不影響 complete；讀取丟錯才 complete:false。
 *   系統重算列（manager_name 結尾 RECHECK_MARK）不排除：同 approved_at 的現行寫法；它一定接在已存在的核定之後（時間較晚），不會成為最早一筆。
 *   只列「有打卡或有核定」的人日（不變）：只剩留底分頁有列、當天沒打卡也沒核定的人日不會出列。
 * 唯讀、一輪讀 events／approved／approved_revoked／requests／roster，不迴圈呼叫 mgr_day。
 *
 * cap_sys（2026-12-02 主管定案「系統滿 10 小時收卡」名單，mala-store-ops docs/att-alert/spec.md 6.6）：
 *   [{store, date, emp_id, name, at, home_hidden}]＝events 分頁裡 Cap10.gs 寫的系統下班卡（type out、source system_cap、狀態不是 rejected_*），
 *   跳過 mirror_src 鏡像列（同 attDigestOwnRow_）。date＝這段上班的上班卡那天（同 Cap10.gs「段落歸上班卡那天，跨夜算開始那天」：
 *   系統卡往前最近一張算數的上班卡、16 小時內＝CAP_PAIR_H；中間只隔著別張系統卡也照找；找不到用系統卡自己那天），只回 from–to 之間的。
 *   同一人同一天多張（Google 與快速通道各寫一張）只回一列、at＝最早那張。只加欄位、不改既有欄位；算失敗＝cap_sys:[]＋cap_sys_error（不影響 complete）。
 * 算法全部沿用既有函式，不另寫一套：
 *   punch_hours ＝ mgr_day 的 reference（dayPunchSegments＋dayReferenceHours_，與 handleMgrDay 同一支）
 *   approved    ＝ buildLatestApprovedMap（每日最新一筆）
 *   unapproved  ＝ monthPendingApprovalDates（逐月呼叫，所以可跨月）
 *   requests    ＝ reqRows_（Requests.gs）
 * 九店都有 Liff.gs 覆寫 mgr_day（reqMgrDayHome_），但只是濾掉人：設了 REQ_HOME_EMPS 的店才會隱藏，
 * reference 仍來自 handleMgrDay。digest 照樣列出所有人，days／unapproved 每列加 home_hidden
 * （值班主管在 mgr_day 看不到的人＝true，直接呼叫 reqHomeHide_／reqInList_，不重寫判斷）。
 *
 * 唯一例外：reqHomeHide_ 讀 REQ_HOME_EMPS 的既有行為，名單有變動時可能順手寫一個 `_LAST` 指令碼屬性
 * （只是讀失敗時的備份，不寫任何分頁）。名單讀不到／格式錯時全員 home_hidden＝false 並回 home_list_error。
 */
const ATT_DIGEST_MAX_DAYS = 35;
const ATT_DIGEST_UNAPPROVED_MAX_DAYS = 56;

function attDigestGoodDate_(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(s + 'T00:00:00Z').getTime();
  // 往返檢查：2026-02-30 會被 Date 滾成 03-02，格式化回來就對不上原字串
  return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}
function attDigestMs_(s) {
  const t = Date.parse(String(s || ''));
  return isNaN(t) ? null : t;
}
function attDigestDaysBetween_(a, b) {
  return Math.round((new Date(b + 'T00:00:00Z').getTime() - new Date(a + 'T00:00:00Z').getTime()) / 86400000);
}
function attDigestCmp_(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }

/** 總部從央廚抄來的鏡像列（Mirror.gs 抄 events／approved／leave，mirror_src 有值）是別家店的卡的複本，不算本店的（2026-11-18 Eason 同意）：
 *  不排除的話，吳佳宜（央廚 HQ-01）會被總部再回一份 hq:HQ-01，mini 當成另一個人。同 Cap10.gs／Requests.gs reqPeerMine_。 */
function attDigestOwnRow_(r) { return !String((r && r.mirror_src) || '').trim(); }

var ATT_DIGEST_CAP_SRC = 'system_cap';   // 同 Cap10.gs CAP_SRC
var ATT_DIGEST_CAP_PAIR_H = 16;          // 同 Cap10.gs CAP_PAIR_H（上班卡到系統卡最多幾小時）
/** 系統滿 10 小時收卡名單（見檔頭 cap_sys）。eventRows 已跳過鏡像列、ts 已正規化。nm／hidden 同 days。 */
function attDigestCapSys_(eventRows, from, to, store, nm, hidden) {
  const by = {};
  (eventRows || []).forEach(function (e) {
    const type = String(e.type);
    if (type !== 'in' && type !== 'out') return;
    if (String(e.status || '').indexOf('rejected_') === 0) return;   // 同 Cap10.gs capCounted_：被擋的卡不算數
    const ms = attDigestMs_(e.ts);
    if (ms === null) return;
    const emp = String(e.emp_id);
    (by[emp] = by[emp] || []).push({ ms: ms, type: type, sys: type === 'out' && String(e.source || '') === ATT_DIGEST_CAP_SRC, ts: String(e.ts) });
  });
  const pick = {};
  Object.keys(by).forEach(function (emp) {
    const evs = by[emp].sort(function (a, b) { return a.ms - b.ms; });
    evs.forEach(function (x, i) {
      if (!x.sys) return;
      let d = tsDateStr(x.ts);
      for (let j = i - 1; j >= 0; j--) {
        if (evs[j].sys) continue;   // 同一段的另一張系統卡：再往前找上班卡
        if (evs[j].type === 'in' && x.ms - evs[j].ms <= ATT_DIGEST_CAP_PAIR_H * 3600000) d = tsDateStr(evs[j].ts);
        break;
      }
      if (d < from || d > to) return;
      const k = d + '|' + emp;
      if (!pick[k] || x.ms < pick[k].ms) pick[k] = { ms: x.ms, ts: x.ts, date: d, emp: emp };
    });
  });
  return Object.keys(pick).sort().map(function (k) {
    const p = pick[k];
    return { store: store, date: p.date, emp_id: p.emp, name: nm(p.emp), at: p.ts, home_hidden: hidden(p.emp) };
  });
}

/** approved 的 doc_flags（Code.gs handleMgrApprove 寫的 JSON 陣列，第 4 批 A01）→ 只留認得的代碼（Requests.gs REQ_RELAX_RULES_ 的格式：小寫英文＋底線）；空白、壞掉＝[] */
function attDigestDocFlags_(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return [];
  let arr;
  try { arr = JSON.parse(s); } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  return arr.filter(function (x, i) { return typeof x === 'string' && /^[a-z_]{1,24}$/.test(x) && arr.indexOf(x) === i; }).slice(0, 8);
}

/** 請假表（日期→姓名→[{type,hours}]）：同 Code.gs leaveByDateName_，只多跳過鏡像列（Mirror.gs 也抄 leave 分頁）。 */
function attDigestLeaveMap_(ss) {
  const out = {};
  const sh = ss.getSheetByName('leave');
  if (!sh) return out;
  readSheetAsObjects(sh).rows.filter(attDigestOwnRow_).forEach(function (l) {
    const d = normCellDate(l['日期']);
    const nm = String(l['姓名'] || '').trim();
    const t = String(l['假別'] || '').trim();
    if (!t) return;
    const byName = (out[d] = out[d] || {});
    (byName[nm] = byName[nm] || []).push({ type: t, hours: l['時數'] === '' || l['時數'] == null ? '' : Number(l['時數']) });
  });
  return out;
}

/** 同人日第一次核定：approved 與 approved_revoked 的列一起取最小 entered_at（空白或解析不了的不參與）；revoked 另記（留底分頁有列就算，不看時間）。
 *  鍵＝'yyyy-MM-dd|emp_id'；firstAt[k]＝{ms, s}；兩張表傳進來前都已排除鏡像列。缺 date／emp_id 的列略過。 */
function attDigestFirstApproved_(approvedRows, revokedRows, firstAt, revokedSet) {
  const add = function (r, isRevoked) {
    const emp = String(r.emp_id == null ? '' : r.emp_id);   // 不 trim：與 buildLatestApprovedMap／days 的鍵一致
    const d = normCellDate(r.date);
    if (!emp || !d) return;
    const k = d + '|' + emp;
    if (isRevoked) revokedSet[k] = true;
    const s = String(normCellTs(r.entered_at) || '').trim();
    const ms = attDigestMs_(s);
    if (ms === null) return;
    if (!firstAt[k] || ms < firstAt[k].ms) firstAt[k] = { ms: ms, s: s };
  };
  approvedRows.forEach(function (r) { add(r, false); });
  revokedRows.forEach(function (r) { add(r, true); });
}

function handleAttDigestData(body) {
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  if (!mgrSheet) return { ok: false, error: 'managers_sheet_missing' };
  if (!findManagerByKey(readSheetAsObjects(mgrSheet).rows, body.mgr_key)) return { ok: false, error: 'unauthorized' };

  const from = body.from, to = body.to;
  if (!attDigestGoodDate_(from) || !attDigestGoodDate_(to)) return { ok: false, error: 'bad_date' };
  if (to < from) return { ok: false, error: 'bad_range' };
  if (attDigestDaysBetween_(from, to) + 1 > ATT_DIGEST_MAX_DAYS) return { ok: false, error: 'range_too_long' };

  const byStore = (body.since_by_store && typeof body.since_by_store === 'object') ? body.since_by_store : null;
  let store = String(body.store || '');
  if (!store && byStore && Object.keys(byStore).length === 1) store = Object.keys(byStore)[0];
  const sinceRaw = body.since != null ? body.since : (byStore ? byStore[store] : undefined);
  const sinceMs = attDigestMs_(sinceRaw), untilMs = attDigestMs_(body.until);
  if (sinceMs === null) return { ok: false, error: 'bad_since' };
  if (untilMs === null) return { ok: false, error: 'bad_until' };

  const today = todayTaipeiStr();
  const yesterday = addDaysStr(today, -1);
  const floor = addDaysStr(today, -ATT_DIGEST_UNAPPROVED_MAX_DAYS);
  const hasUFrom = body.unapproved_from !== undefined && body.unapproved_from !== null && body.unapproved_from !== '';
  if (hasUFrom && !attDigestGoodDate_(body.unapproved_from)) return { ok: false, error: 'bad_date' };
  let uFrom = hasUFrom ? body.unapproved_from : floor;
  if (uFrom < floor) uFrom = floor;

  let complete = true;
  function guarded(fn, fallback) {
    try { return fn(); } catch (e) { complete = false; return fallback; }
  }

  const rosterRows = guarded(function () {
    const sh = ss.getSheetByName('roster'); if (!sh) throw new Error('no roster');
    return readSheetAsObjects(sh).rows;
  }, []);
  const eventRows = guarded(function () {
    const sh = ss.getSheetByName('events'); if (!sh) throw new Error('no events');
    return readSheetAsObjects(sh).rows.filter(attDigestOwnRow_).map(function (e) { e.ts = normCellTs(e.ts); return e; });
  }, []);
  const approvedRows = guarded(function () {
    const sh = ss.getSheetByName('approved');
    return sh ? readSheetAsObjects(sh).rows.filter(attDigestOwnRow_) : [];
  }, []);
  // 被打回的核定留底（approved_revoked，整列複製 approved 表頭＋revoked_at／revoke_reason）：沒這分頁＝沒人被打回過＝空；欄位缺的列當沒有
  const revokedRows = guarded(function () {
    const sh = ss.getSheetByName('approved_revoked');
    return sh ? readSheetAsObjects(sh).rows.filter(attDigestOwnRow_) : [];
  }, []);
  // 請假時數：沿用 mgr_day 的 leaves 同一支 helper（Code.gs leaveByDateName_，讀 leave 分頁一次），依 日期＋姓名 建表。
  // leave 分頁是主管核定時才寫入的「已核准」結果；待審／退回的假、加班單都還沒進這分頁。出差（TRIP_NOTE）不算請假。
  // 時數空白＝0（同薪資 mgr_req_month）。讀失敗＝complete:false（不能靜默回 0 讓 mini 誤報）。
  // 鏡像列（mirror_src）同 events／approved 一起排除：Mirror.gs 也把 leave 抄過來（2026-11-18）。
  const leaveMap = guarded(function () { return attDigestLeaveMap_(ss); }, {});
  const leaveHoursOf = function (date, emp) {
    const list = ((leaveMap[date] || {})[String(nm(emp)).trim()]) || [];
    return list.reduce(function (t, x) { return t + (String(x.type) === TRIP_NOTE ? 0 : (Number(x.hours) || 0)); }, 0);
  };
  const reqRowsAll = guarded(function () {
    if (typeof reqRows_ !== 'function') throw new Error('no Requests.gs');
    return reqRows_(ss);
  }, []);

  const approvedMap = buildLatestApprovedMap(approvedRows);
  // 第一次核定時間（approved＋approved_revoked 同人日最早）與是否曾被打回；時間用毫秒比、輸出沿用 normCellTs 字串（同 approved_at 格式）
  const firstAt = {}, revokedSet = {};
  attDigestFirstApproved_(approvedRows, revokedRows, firstAt, revokedSet);
  // 值班主管在 mgr_day 看不到的人（REQ_HOME_EMPS）；沒有 Requests.gs、讀不到、或本店沒設＝都不隱藏
  // 名單讀壞（reqEmpListProp_ 回 {'*':true}）或丟錯時，不能讓全員隱藏：改全員 false＋回 home_list_error
  let homeListError = '';
  let homeHide = null;
  try {
    homeHide = typeof reqHomeHide_ === 'function' ? reqHomeHide_(body) : null;
    if (homeHide && homeHide[REQ_ALL_]) { homeHide = null; homeListError = 'REQ_HOME_EMPS 讀不到或格式錯誤'; }
  } catch (e) {
    homeHide = null; homeListError = String((e && e.message) || e);
  }
  const hidden = function (emp) { return !!(homeHide && reqInList_(homeHide, String(emp))); };
  const segEventRows = dropDupIgnored_(eventRows, dupIgnoreSet_(approvedMap));

  const nameOf = {};
  approvedRows.forEach(function (a) { if (a.name) nameOf[String(a.emp_id)] = String(a.name); });
  rosterRows.forEach(function (r) { nameOf[String(r.emp_id)] = String(r.name); });
  const nm = function (emp) { return nameOf[emp] || emp; };

  // 每人的事件（raw＝判斷有沒有打卡／未核定；seg＝拿掉認定重複卡後算時數，同 mgr_day）
  const rawBy = {}, segBy = {};
  eventRows.forEach(function (e) { (rawBy[String(e.emp_id)] = rawBy[String(e.emp_id)] || []).push(e); });
  segEventRows.forEach(function (e) { (segBy[String(e.emp_id)] = segBy[String(e.emp_id)] || []).push(e); });

  // ── days：from–to 每人每天（有打卡或有核定才列）──
  // punch_hours 與 mgr_day reference 完全同一套：全部上班卡都被擋（有上班嘗試、沒有任何 status=ok 的上班事件）的日子是 0 或 null，
  // 不代表真的 0 小時；這種日子 punch_blocked＝true。忘刷卡整天是 null。
  const dayKeys = {};
  eventRows.forEach(function (e) {
    const d = tsDateStr(e.ts);
    if (d >= from && d <= to) dayKeys[d + '|' + String(e.emp_id)] = true;
  });
  Object.keys(approvedMap).forEach(function (d) {
    if (d < from || d > to) return;
    Object.keys(approvedMap[d]).forEach(function (emp) { dayKeys[d + '|' + emp] = true; });
  });
  // 跨夜班：只有下班事件落在隔天、沒有歸屬 segments（in 日才算）也沒有核定的那天不出列，時數都在 in 日。
  const docOn = typeof reqRelaxOn_ === 'function' && reqRelaxOn_('REQ_RELAX_DOC');   // 第 4 批 A01：開關開才輸出 doc_flags（2026-12-03 Codex 擋項 4：關掉時歷史資料也不能多欄）
  const days = Object.keys(dayKeys).sort().map(function (k) {
    const d = k.slice(0, 10), emp = k.slice(11);
    const hasPunch = (rawBy[emp] || []).some(function (e) { return tsDateStr(e.ts) === d; });
    const punch = hasPunch ? dayPunchSegments(segBy[emp] || [], emp, d) : null;
    const rec = (approvedMap[d] || {})[emp];
    // 以「歸屬該日的上班事件」判斷：該日有上班嘗試、但沒有任何 status=ok 的上班事件（前一晚跨夜的下班卡不能遮住）
    // 打完卡 10 分鐘內被擋的卡（rejected_too_soon，B33）是手滑重按，不算「上班嘗試」（獨立審查補）
    const inEvs = (rawBy[emp] || []).filter(function (e) { return tsDateStr(e.ts) === d && String(e.type) === 'in' && String(e.status) !== 'rejected_too_soon'; });
    const blocked = inEvs.length > 0 && !inEvs.some(function (e) { return String(e.status) === 'ok'; });
    const at = rec ? String(normCellTs(rec.entered_at)).trim() : '';
    if (!rec && !blocked && !(punch && punch.segments.length)) return null;
    const row = {
      store: store, date: d, emp_id: emp, name: nm(emp),
      punch_hours: hasPunch ? dayReferenceHours_(punch, d, today) : null,
      punch_blocked: blocked,
      approved_hours: rec ? (Number(rec.approved_hours) || 0) : null,
      approved_at: at ? at : null,
      first_approved_at: firstAt[d + '|' + emp] ? firstAt[d + '|' + emp].s : null,
      revoked: !!revokedSet[d + '|' + emp],
      home_hidden: hidden(emp),
      leave_hours: leaveHoursOf(d, emp),
    };
    const flags = rec && docOn ? attDigestDocFlags_(rec.doc_flags) : [];
    if (flags.length) row.doc_flags = flags;   // 第 4 批 A01（2026-12-02）：這天最新一筆核定是先放行的單據不符（重新核定沒問題就自然消失）；開關關或沒有就不帶，回應跟改之前逐位元組相同
    return row;
  }).filter(function (x) { return x !== null; });

  // ── newly_approved：entered_at ∈ (since, until]，不看工作日期 ──
  const newly = [];
  approvedRows.forEach(function (a) {
    const at = attDigestMs_(normCellTs(a.entered_at));
    if (at === null || at <= sinceMs || at > untilMs) return;
    const emp = String(a.emp_id);
    newly.push({ store: store, date: normCellDate(a.date), emp_id: emp, name: a.name ? String(a.name) : nm(emp),
                 approved_hours: Number(a.approved_hours) || 0, entered_at: normCellTs(a.entered_at),
                 home_hidden: hidden(emp),
                 // 主管手動填遲到分鐘（2026-11-08 Eason）：Mac mini 從狀態欄找「主管認定不計遲到」「遲到N分(認定)」，列出是誰核定的
                 status_text: String(a.status_text || ''), manager_name: String(a.manager_name || ''),
                 leave_hours: leaveHoursOf(normCellDate(a.date), emp) });
  });
  newly.sort(function (a, b) { return attDigestCmp_(a.entered_at, b.entered_at); });

  // ── unapproved：逐月呼叫 monthPendingApprovalDates（可跨月），uFrom–昨天；更早的只算天數 ──
  const unapproved = [];
  let older = 0;
  Object.keys(rawBy).forEach(function (emp) {
    const yms = {};
    rawBy[emp].forEach(function (e) {
      const d = tsDateStr(e.ts);
      yms[d.slice(0, 7)] = true;
    });
    Object.keys(yms).sort().forEach(function (ym) {
      monthPendingApprovalDates(rawBy[emp], approvedMap, emp, ym, today).forEach(function (d) {
        if (d > yesterday) return;
        if (d < uFrom) older++;
        else unapproved.push({ store: store, date: d, emp_id: emp, name: nm(emp), home_hidden: hidden(emp), revoked: !!revokedSet[d + '|' + emp] });
      });
    });
  });
  unapproved.sort(function (a, b) { return attDigestCmp_(a.date, b.date) || attDigestCmp_(a.emp_id, b.emp_id); });

  // ── requests_pending ──
  const pending = reqRowsAll.filter(function (r) { return String(r.status) === 'pending'; })
    .sort(function (a, b) { return attDigestCmp_(a.created_at, b.created_at); })
    .map(function (r) {
      return { id: String(r.id), emp_id: String(r.emp_id), name: String(r.name), kind: String(r.kind), created_at: String(r.created_at) };
    });

  // ── cap_sys：系統滿 10 小時收卡（2026-12-02；只加欄位）。算失敗不影響其他欄位與 complete，改回空陣列＋cap_sys_error ──
  let capSys = [], capSysError = '';
  try { capSys = attDigestCapSys_(eventRows, from, to, store, nm, hidden); } catch (e) { capSys = []; capSysError = String((e && e.message) || e); }

  const out = {
    ok: true, store: store, asOf: nowTaipeiIso(), complete: complete,
    days: days, newly_approved: newly, unapproved: unapproved, unapproved_older_count: older,
    requests_pending: pending, cap_sys: capSys,
  };
  if (capSysError) out.cap_sys_error = capSysError;
  if (homeListError) out.home_list_error = homeListError;

  // ── xmap（光復薪資模組的打卡對照；要求才給，沒這分頁就不回欄位；不含姓名）──
  if (body.include_xmap === true) {
    try {
      if (typeof PAY_SHEET_NAME !== 'undefined' && typeof payRead === 'function' && typeof payXsupId_ === 'function'
          && ss.getSheetByName(PAY_SHEET_NAME.xmap)) {   // 先確認分頁存在：paySheet() 找不到會自動建分頁（寫入），這裡不准
        out.xmap = payRead('xmap')
          .filter(function (r) { return String(r.state || '').trim().toLowerCase() === 'confirmed' && !payXsupBool_(r.acct_only); })
          .map(function (r) {
            // pay_store＝管理系統同仁目前單位的薪酬代號（mini 決定所屬單位與「（X支援）」，store-ops docs/att-alert/spec.md 第 5 節）
            return { emp_no: String(r.emp_no == null ? '' : r.emp_no), acct_store: String(r.acct_store == null ? '' : r.acct_store), emp_id: payXsupId_(r.emp_id),
              pay_store: String(r.pay_store == null ? '' : r.pay_store).trim() };
          });
      }
    } catch (e) {
      out.xmap_error = String((e && e.message) || e);
    }
  }
  return out;
}
