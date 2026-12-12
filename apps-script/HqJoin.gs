/**
 * 總部同仁不到場就能在 LINE 申請頁選任何店（2026-12-12，設計 _brain_out/hq-anystore-1212/design.md 第 8 節 B）
 *
 * 全部新邏輯放這個檔；LineHub.gs 只在 LINE_HUB_HANDLERS 加兩行（line_hub_req_more、line_hub_req_join）。
 * 不改、不呼叫會改動 lineHubAutoSupport_ 的任何東西（呼叫 mini 那一段另寫在這裡，帶 mode）；
 * 不碰 LINE_BIND_HOME_ON／lineHubBindHomeAuto_（PR #244）；不呼叫 lineHubBindAwayNotify_（不發任何訊息）。
 * 九店的 Requests／Liff／Payroll 一個字都不改：加入＝請 mini 在那家店建支援帳號＋用 liff_bind via:'auto' 綁上這支 LINE，
 * 之後送單、核定、薪資跟「已經用 LINE 在那家打過卡」完全一樣。
 *
 * 兩個動作：
 *   line_hub_req_more {id_token} → {ok, more:[{code,name}]}
 *       只有「這支 LINE 綁在總部名冊、在職、src_store 空白的那一列」才可能有東西；mini 判定（hq_check）要是總部的人才回清單，
 *       否則一律 more:[]（連錯誤都不外露，申請頁照現在的樣子）。
 *   line_hub_req_join {id_token, store} → {ok, store:{code,name,emp_id,emp_name,support:true}, already?} 或 {ok:false, error, message}
 *       不用快取：當場重讀總部名冊與目標店名冊，再當場問 mini（mode:'hq'），建好帳號才綁。
 * 開關：沒設 STAFF_HUB_URL／STAFF_HUB_KEY＝整段不做（more 回空、join 回 off）；mini 那邊 HQ_JOIN_ON 不是 '1'＝mini 回拒絕，這裡照樣不顯示、不寫。
 * 沒有光復端自己的開關：要退回就關 mini 的 HQ_JOIN_ON（見設計第 10 節）。
 */
var HQ_JOIN_HQ_CODE = 'hq';
// 「是總部」不快取（2026-12-12 審查第二輪 A-1）：每次 more 都問 mini，人事異動、離職、關開關的下一次開頁就不再列店；join 也從不吃快取。
var HQ_JOIN_CHECK_NO_SEC = 1800;     // mini 說「不是總部」：快取 30 分鐘（只會少列店；「不是→變成是」最多晚這麼久才看到，不是安全問題）
var HQ_JOIN_CHECK_FAIL_SEC = 300;    // 問不到（連不上、mini 拒絕、開關關著）快取 5 分鐘，免得每次開頁都等一輪

/** 光復這邊設定好才做（同 7A：兩個屬性任一個沒設＝跳過）；回 {url,key} 或 null。 */
function hqJoinHub_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var url = props.getProperty('STAFF_HUB_URL'), key = props.getProperty('STAFF_HUB_KEY');
    return (url && key) ? { url: url, key: key } : null;
  } catch (e) { return null; }
}

/** 呼叫 mini 的 auto-support（帶 mode）；連不上、不是 JSON 回 null。不拋例外。 */
function hqJoinCallMini_(hub, payload) {
  try {
    var body = Object.assign({ hub_key: hub.key }, payload);
    var resp = UrlFetchApp.fetch(hub.url, { method: 'post', contentType: 'application/json', muteHttpExceptions: true, followRedirects: true,
      payload: JSON.stringify(body) });
    var j = JSON.parse(resp.getContentText());
    return (j && typeof j === 'object') ? j : null;
  } catch (e) { return null; }
}

/** 總部那一家（設定檔裡 code==='hq'）；沒有回 null。 */
function hqJoinHqStore_() {
  return lineHubStores_().filter(function (s) { return String(s.code) === HQ_JOIN_HQ_CODE; })[0] || null;
}

/** 這支 LINE 在「開頁資料」（lineHubMineFast_ 形狀）裡的總部原單位列：code==='hq'、src_store 空白。沒有回 null。 */
function hqJoinOriginOf_(mine) {
  return (mine || []).filter(function (m) {
    return String(m.st.code) === HQ_JOIN_HQ_CODE && !String(m.row.src_store || '').trim();
  })[0] || null;
}

/** 這家店認得、而且技術上能加入（光復本機；其他店要有名冊試算表跟 API 網址）。店代碼一律用字串比，光復是 ''。 */
function hqJoinStoreOk_(st) {
  var code = String(st.code);
  if (code === HQ_JOIN_HQ_CODE) return false;
  if (LINE_HUB_STAFF_CODE_MAP[code] === undefined) return false;
  return code === '' || !!(st.ss_id && st.api);
}

function hqJoinCheckKey_(userId, empId) { return 'hqm:' + userId + ':' + String(empId); }

/** {action:'line_hub_req_more', id_token} → {ok, more:[{code,name}]}：總部同仁才有；其他人一律空清單。 */
function handleLineHubReqMore_(body) {
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  if (lineHubThrottled_('hqmore', userId, 20, 60)) return { ok: false, error: 'too_many' };
  var none = { ok: true, more: [] };
  var hub = hqJoinHub_();
  if (!hub) return none;
  var mine;
  try { mine = lineHubMineFast_(userId, false); } catch (e) { return none; }
  var home = hqJoinOriginOf_(mine);
  if (!home) return none;   // 沒有總部原單位列（門市同仁、支援過總部的人）：連 mini 都不問
  // 索引最長舊 5 分鐘：總部列解綁、停用的人不能靠它繼續列店，所以再當場讀一次總部名冊確認原單位列還在職、還綁這支 LINE
  var hqSt = hqJoinHqStore_(), hqRows = null;
  try { hqRows = hqSt ? lineHubRoster_(hqSt) : null; } catch (e) { hqRows = null; }
  if (!hqRows || !hqRows.some(function (r) {
    return String(r.emp_id) === String(home.row.emp_id) && lineHubActive_(r) && String(r.line_user_id || '') === String(userId) && !String(r.src_store || '').trim();
  })) return none;
  // 只有「不是總部／問不到」會被快取（只會少列店）；「是總部」每次都問 mini，不留任何會讓人事異動後繼續列店的快取
  var cache = CacheService.getScriptCache(), ck = hqJoinCheckKey_(userId, home.row.emp_id);
  if (cache.get(ck) === 'n') return none;
  var j = hqJoinCallMini_(hub, { mode: 'hq_check', src_store: HQ_JOIN_HQ_CODE, src_emp_id: String(home.row.emp_id) });
  if (!(j && j.ok === true && j.hq === true)) {   // 連不上、mini 拒絕（含加入開關沒開）、判定不是總部＝都不顯示
    cache.put(ck, 'n', !(j && j.ok === true) ? HQ_JOIN_CHECK_FAIL_SEC : HQ_JOIN_CHECK_NO_SEC);
    return none;
  }
  var bound = {};
  mine.forEach(function (m) { bound[String(m.st.code)] = true; });
  var more = lineHubStores_().filter(function (st) { return !bound[String(st.code)] && hqJoinStoreOk_(st); })
    .map(function (st) { return { code: String(st.code), name: String(st.name) }; });
  return { ok: true, more: more };
}

var HQ_JOIN_MSG = {
  not_hq: '只有總部同仁可以直接加入其他單位。',
  duplicate_name: '名冊已經有同名的同仁，請店長協助。',
  suggested_exists: '名冊已經有同名的同仁，請人資先到管理系統確認打卡對照，或請店長協助。',
  already_mapped: '名冊已經有你的帳號，請店長給你綁定碼。',
  removed_before: '你之前在這家店被移除過，不能自己加入；需要的話請找店長。',
  not_configured: '這家店暫時不能直接加入，請找店長。',
  hq_join_off: '目前還不能直接加入其他單位，請找店長。',
  write_disabled: '目前還不能直接加入其他單位，請找店長。',
  cross_brand: '小辛辣與墨竹亭不能互相支援，不能加入這家店。'
};

function hqJoinFail_(error, message) { return { ok: false, error: error, message: message }; }

/** {action:'line_hub_req_join', id_token, store} */
function handleLineHubReqJoin_(body) {
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  // 店代碼：只認字串（光復是 ''，要算合法），不能用真假值判斷；總部自己、設定檔沒有的、對照表沒有的一律 bad_store
  var code = body.store;
  var stores = lineHubStores_();
  var st = typeof code === 'string' ? stores.filter(function (s) { return String(s.code) === code; })[0] : null;
  if (!st || !hqJoinStoreOk_(st)) return hqJoinFail_('bad_store', '找不到這個單位，請重新整理申請頁再試。');
  if (lineHubThrottled_('hqjoinq', userId, 30, 60)) return hqJoinFail_('too_many', '操作太頻繁，請稍後再試。');
  var hub = hqJoinHub_();
  if (!hub) return hqJoinFail_('hq_join_off', HQ_JOIN_MSG.hq_join_off);
  var UNREACH = '現在讀不到名冊，請稍後再試；一直不行請找主管。';

  // ① 當場重讀總部名冊：這一列要仍在職、仍綁這支 LINE、src_store 空白（原單位列，不是支援列）
  var hqSt = hqJoinHqStore_(), hqRows;
  if (!hqSt) return hqJoinFail_('unreachable', UNREACH);
  try { hqRows = lineHubRoster_(hqSt); } catch (e) { hqRows = null; }
  if (!hqRows) return hqJoinFail_('unreachable', UNREACH);
  var home = hqRows.filter(function (r) {
    return lineHubActive_(r) && String(r.line_user_id || '') === String(userId) && !String(r.src_store || '').trim() && String(r.emp_id || '') !== '';
  })[0];
  if (!home) return hqJoinFail_('not_hq', HQ_JOIN_MSG.not_hq);

  // ② 當場重讀目標店名冊（含離職列）：已有在職列綁這支 LINE＝已加入；只有離職列綁著＝被移除過，不加
  var ss, rows;
  try { ss = lineHubSS_(st); rows = lineHubSheetRows_(ss, 'roster'); } catch (e) { return hqJoinFail_('unreachable', UNREACH); }
  var bound = rows.filter(function (r) { return String(r.line_user_id || '') === String(userId); });
  var preIds = rows.map(function (r) { return String(r.emp_id); });   // 問 mini 之前就在名冊上的工號（用來分辨「原本就在」與「這次請求剛建」）
  var active = bound.filter(lineHubActive_)[0];
  if (active) return { ok: true, already: true, store: hqJoinStoreOut_(st, active) };
  if (bound.length) return hqJoinFail_('removed_before', HQ_JOIN_MSG.removed_before);

  // ③ 跨品牌（總部不屬於任何品牌，通常不會擋；支援過另一個品牌的人要擋）
  var info = {}, mine = lineHubMine_(userId, info);
  if (info.unreadable) return hqJoinFail_('unreachable', UNREACH);
  if (lineHubCrossedBound_(mine, st)) return hqJoinFail_('cross_brand', HQ_JOIN_MSG.cross_brand);

  // ④ 節流：加入每人 10 分鐘 3 次（跟 7A 的 support 分開計）；通過上面所有本地檢查才算一次
  if (lineHubThrottled_('hqjoin', userId, 3, 600)) return hqJoinFail_('too_many', '加入太頻繁，請 10 分鐘後再試。');

  // ⑤ 問 mini（權威判定＋建帳號）
  var storeCode = LINE_HUB_STAFF_CODE_MAP[String(st.code)];
  var j = hqJoinCallMini_(hub, { mode: 'hq', store_code: storeCode, src_store: HQ_JOIN_HQ_CODE, src_emp_id: String(home.emp_id),
                                 op_id: lineHubSupportOpId_(storeCode, userId) });
  if (!j) return hqJoinFail_('unreachable', '連不上管理系統，請稍後再試；一直不行請找主管。');
  if (j.ok !== true) {
    try { CacheService.getScriptCache().remove(hqJoinCheckKey_(userId, home.emp_id)); } catch (e) { /* 清不掉最多 5 分鐘 */ }   // mini 拒絕（含開關關了、不是總部）：清掉這個人的快取，下一次 more 重問 mini用，下次 more 重問 mini
    var err = typeof j.error === 'string' && /^[a-z_]{1,40}$/.test(j.error) ? j.error : 'denied';
    return hqJoinFail_(err, HQ_JOIN_MSG[err] || '沒辦法直接加入「' + st.name + '」，請稍後再試；一直不行請找店長或人資。');
  }
  var empId = typeof j.emp_id === 'string' ? j.emp_id.trim() : '';
  if (!empId) return hqJoinFail_('denied', '沒辦法直接加入「' + st.name + '」，請找店長或人資。');

  // ⑥ 不靠姓名：用 mini 回的 emp_id 在目標店名冊找那一列，確認還是在職、沒被別人綁走、有 key，再綁
  var fresh;
  try { fresh = lineHubSheetRows_(ss, 'roster'); } catch (e) { return hqJoinFail_('unreachable', UNREACH); }
  var byEmp = fresh.filter(function (r) { return String(r.emp_id) === empId; });
  var row = byEmp[0];
  if (byEmp.length !== 1 || !row || !lineHubActive_(row) || !String(row.key || '')) return hqJoinFail_('bind_failed', '加入沒有完成，請找店長協助。');
  // 店端 liff_bind 用 key 找「第一個在職的匹配」：名冊上同一把 key 不只一列、或那一列的工號跟 mini 回的不一致，都不綁
  if (fresh.filter(function (r) { return String(r.key) === String(row.key); }).length !== 1) return hqJoinFail_('bind_failed', '加入沒有完成，請找店長協助。');
  if (row.line_user_id) {
    if (String(row.line_user_id) === String(userId)) return { ok: true, already: true, store: hqJoinStoreOut_(st, row) };   // 同一天重送：前一次已綁好
    return hqJoinFail_('bind_failed', '加入沒有完成，請找店長協助。');   // 這一列在這之間被別支 LINE 綁走：不搶
  }
  // 既有帳號（existing：mini 開了 HQ_JOIN_BIND_EXISTING；own：mini 說是上一次本流程自己建、沒綁成的列；already：mini 說是同一天重放；
  // 或者 mini 回的工號在問 mini 之前的名冊就已經存在＝不是這次請求剛建的）：不管 mini 怎麼標，只要不是「這次剛建的新列」就多一道，名冊上的姓名要跟總部那一列逐字相同，而且不能是空字串（兩列都空白一律不綁）
  if (j.existing === true || j.own === true || j.already === true || preIds.indexOf(empId) >= 0) {
    var nm = String(row.name == null ? '' : row.name), hn = String(home.name == null ? '' : home.name);
    if (!nm || !hn || nm !== hn) return hqJoinFail_('bind_failed', '名冊上的姓名跟你的總部帳號不一致，請找店長協助。');
  }
  var bj = lineHubCallStore_(st, { action: 'liff_bind', id_token: body.id_token, key: String(row.key), via: 'auto' });
  if (!bj || !bj.ok) return hqJoinFail_('bind_failed', '加入沒有完成，請稍後再試；一直不行請找店長。');
  lineHubForget_(userId);
  // 核對店端實際綁到的是不是我們檢查過的那一列（店端 liff_bind 在加鎖後才依 key 重查；名冊在檢查之後被改名／重配 key 時會綁到別列）。
  // 店端回應本來就帶 emp_id 與 name（Liff.gs liffBindLocked_）：有帶就必須與預期逐字相同；不一致回 bind_failed 並記錄。
  // 不自動解綁（沒有安全的回滾：解綁要店長權限）；已寫入的綁定留給店長在名冊處理。回應沒帶這兩欄＝沒得核對，照舊。
  if ((typeof bj.emp_id === 'string' && bj.emp_id !== empId) || (typeof bj.name === 'string' && bj.name !== String(row.name == null ? '' : row.name))) {
    try { console.error('hq-join 綁定核對不符：store=' + String(st.code) + ' 預期工號=' + empId + ' 店端回工號=' + String(bj.emp_id)); } catch (e) { /* 記錄失敗不影響回應 */ }
    return hqJoinFail_('bind_failed', '加入沒有完成，請找店長協助。');
  }
  var out = { ok: true, store: hqJoinStoreOut_(st, row) };
  var stores = hqJoinStoresNow_(userId);
  if (stores) out.stores = stores;   // 申請頁用它換清單，不必再打 line_hub_req_init（服務中那份的 req_init 會進 #244 的加綁掛勾）
  return out;
}

/** 這支 LINE 現在綁著的在職列（形狀同 line_hub_req_init 的 stores：店別順序、code／name／emp_id／emp_name／support）；有名冊讀不到回 null（申請頁改用加入回應補一家）。
 *  只讀名冊，不經過 handleLineHubReqInit_。 */
function hqJoinStoresNow_(userId) {
  try {
    var info = {}, mine = lineHubMine_(userId, info);
    if (info.unreadable || !mine.length) return null;
    return mine.map(function (x) { return { code: String(x.st.code), name: String(x.st.name), emp_id: String(x.row.emp_id), emp_name: String(x.row.name), support: !!String(x.row.src_store || '').trim() }; });
  } catch (e) { return null; }
}

function hqJoinStoreOut_(st, row) {
  return { code: String(st.code), name: String(st.name), emp_id: String(row.emp_id), emp_name: String(row.name), support: true };
}
