/**
 * LIFF 身分層 —— 獨立檔案，不修改 Code.gs 的任何既有函式。
 *
 * 設計原則：轉接而非改造。
 * 新 handler 先驗 ID token 取得可信 userId，再從 roster 查出該員工既有的 key，
 * 然後直接呼叫原本的 handleClock / handleWhoami / handleMyRecent。
 *
 * 回退方式：移除 Code.gs 中併入 LIFF_HANDLERS 的三行，即完全回到原狀。
 */

var LIFF_CONFIG = {
  CHANNEL_ID: '2011292256',            // 鼎兆元打卡登入（非機密，前端也看得到）
  VERIFY_URL: 'https://api.line.me/oauth2/v2.1/verify',
};

/**
 * 驗證 LIFF 的 ID token，回傳可信的 userId。
 *
 * ⚠ 絕不可直接信任前端傳來的 userId——那是任何人都能偽造的字串。
 * 必須拿 ID token 向 LINE 驗證，取回應中的 sub。
 */
function verifyLineIdToken_(idToken) {
  if (!idToken) return null;
  // 同一張 token 幾分鐘內不重複問 LINE（2026-10-12：開頁驗過一次、按打卡又驗一次，同一張）。
  // 快取鍵是 token 的雜湊、存驗過的 userId，最多 10 分鐘且不超過 token 到期前 30 秒；快取壞了就照常問 LINE。
  var cache = null, ck = '';
  try {
    cache = CacheService.getScriptCache();
    ck = 'lidt:' + Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(idToken)));
    var hit = cache.get(ck);
    if (hit) return hit;
  } catch (e) { cache = null; }
  var channelId = (typeof CONFIG !== 'undefined' && CONFIG.LINE_CHANNEL_ID)
    ? CONFIG.LINE_CHANNEL_ID : LIFF_CONFIG.CHANNEL_ID;
  var res = UrlFetchApp.fetch(LIFF_CONFIG.VERIFY_URL, {
    method: 'post',
    payload: { id_token: idToken, client_id: channelId },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) return null;
  var data;
  try {
    data = JSON.parse(res.getContentText());
  } catch (e) {
    // HTTP 200 但 body 不是有效 JSON（gateway 異常、API 改版等）——乾淨失敗
    return null;
  }
  if (!data || !data.sub) return null;
  if (String(data.aud) !== String(channelId)) return null;   // 防別的 channel 的 token 冒用
  if (cache) {
    var ttl = Math.min(600, Math.floor(Number(data.exp) - Date.now() / 1000) - 30);
    try { if (ttl >= 5) cache.put(ck, String(data.sub), ttl); } catch (e) { /* 存不了就下次再問 */ }
  }
  return String(data.sub);
}

/** 用 userId 查在職員工。空 userId 一律查不到（否則會比對到未綁定者的空欄位）。 */
function findRosterByLineUser_(rows, userId) {
  if (!userId) return undefined;
  return rows.filter(function (r) {
    return String(r.line_user_id) === String(userId)
        && String(r.active).toLowerCase() === 'true';
  })[0];
}

/**
 * 綁定：把 LINE 帳號與員工對上。
 *
 * 流程：驗 ID token 拿到可信 userId → 用店長給的啟用碼(key)找到員工 → 寫回 roster。
 * 啟用碼綁定後**不作廢**——舊連結保留為退路，不強迫同仁同一天全部轉換。
 *
 * ⚠ 寫入前一定要 ensureRosterHeaders：setRosterCell 依試算表當下表頭找欄號，
 *   欄位不存在時它回 false 而不是 throw，會變成「回報成功但沒寫入」的靜默失敗。
 */
function handleLiffBind_(body) {
  // 沒帶啟用碼一律擋（2026-11-03 對抗驗證 #5）：名冊若有手動加、key 空白的在職列，key:'' 會比對成功、綁成那個人
  if (!body || body.key === undefined || body.key === null || String(body.key).trim() === '') return { ok: false, error: 'invalid_key' };
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };

  var rosterSheet = getSS().getSheetByName('roster');
  if (!rosterSheet) return { ok: false, error: 'no_roster' };
  // 讀名冊到寫入包一把鎖（2026-11-03 對抗驗證 #6）：兩個 LINE 同時綁同一列，原本都讀到「還沒綁」都回成功、後寫的蓋掉先寫的。
  // 綁定很少發生，與 handleMgrAddEmployee 同做法；打卡（liff_punch）刻意不用這把鎖（會跟月表重算搶）。
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy', message: '系統忙碌，請幾秒後再試一次' };
  try {
    var res = liffBindLocked_(body, userId, rosterSheet);
    SpreadsheetApp.flush();   // 寫入落地後才放鎖，下一筆鎖內重讀才看得到
    return res;
  } finally {
    lock.releaseLock();
  }
}

function liffBindLocked_(body, userId, rosterSheet) {
  ensureRosterHeaders(rosterSheet);
  var rows = readSheetAsObjects(rosterSheet).rows;

  // 這個 LINE 帳號是否已經綁在別的員工身上？
  // ⚠ 2026-08-27 審查 Important 4：衝突檢查要看「所有列」，不能只看在職——
  // findRosterByLineUser_ 只比對 active==='true'，於是離職列上殘留的 userId 不會擋人。
  // 情境：員工離職（active=false，line_user_id 留著）→ 用新 emp_id 復職 → 綁同一個 LINE 帳號
  // （此時舊列不在職，查不到，綁定放行）→ 之後主管把舊列復職 → 兩個在職列共用一個 userId，
  // withLineIdentity_ 取 [0] 會悄悄把打卡算到錯的人頭上、一路餵進 approved 與薪資。
  // 所以這裡刻意不用 findRosterByLineUser_（它的「只看在職」是給 withLineIdentity_ 的
  // 認證用途設計的，那裡本來就該只看在職——不要改那支函式，改這裡的判斷依據）。
  var allExisting = rows.filter(function (r) {
    return r.line_user_id && String(r.line_user_id) === String(userId);
  });

  var target = rows.filter(function (r) {
    return String(r.key) === String(body.key)
        && String(r.active).toLowerCase() === 'true';
  })[0];
  if (!target) return { ok: false, error: 'invalid_key' };

  // 2026-11-11 Eason 定（B25）：復職開新的一列時，這支 LINE 還留在本人「已離職的舊列」上 → 不擋，自動移到新列。
  // 條件三個都要：同一家店（這張名冊）、姓名相同（去掉全部空白後比，空白姓名不算）、舊列已離職。
  // 這支 LINE 只要還綁著任何一列「在職」或「姓名不同」的別人，就照舊整個擋下（什麼都不搬）。
  var others = allExisting.filter(function (r) { return String(r.emp_id) !== String(target.emp_id); });
  var normName = function (v) { return String(v || '').replace(/[\s\u3000]/g, ''); };
  var wantName = normName(target.name);
  var movable = others.length > 0 && wantName !== '' && others.every(function (r) {
    return String(r.active).toLowerCase() !== 'true' && normName(r.name) === wantName;
  });
  if (others.length && !movable) {
    return { ok: false, error: 'line_account_in_use' };
  }

  // 該員工已綁了另一個 LINE 帳號 → 要店長先解綁，避免默默換人
  if (target.line_user_id && String(target.line_user_id) !== String(userId)) {
    return { ok: false, error: 'already_bound_other_user' };
  }

  // 已經是綁好的同一組，直接回成功（同仁重按不該報錯，也不該重寫，也不該記一筆稽核紀錄——
  // 這不是新的綁定事件，記了只會洗版）
  if (String(target.line_user_id) === String(userId)) {
    return { ok: true, name: target.name, emp_id: target.emp_id, already: true };
  }

  // B25：先把舊列的 LINE 清乾淨（同 mgr_line_unbind 清的三格），並各記一筆「由舊列（工號）移來」，再綁新列。
  // 舊列的在職狀態不動；之後就算有人把舊列恢復在職，也不會變成兩列共用一支 LINE。
  others.forEach(function (old) {
    setRosterCell(rosterSheet, old.__rowIndex, 'line_user_id', '');
    setRosterCell(rosterSheet, old.__rowIndex, 'line_bound_at', '', true);
    setRosterCell(rosterSheet, old.__rowIndex, 'line_ok_at', '', true);
    liffClearLineOkCache_(old.emp_id);
    logLiffBind_(target.emp_id, target.name, userId, 'moved_from:' + String(old.emp_id));
  });

  setRosterCell(rosterSheet, target.__rowIndex, 'line_user_id', userId);
  // 純日期時間字串鎖成文字，避免被 Sheets 轉成 Date 物件（同 removed_at 的處理）
  setRosterCell(rosterSheet, target.__rowIndex, 'line_bound_at', nowTaipeiIso(), true);
  liffClearLineOkCache_(target.emp_id);   // 當日快取鍵一併刪，否則重綁後同日打卡會被快取擋掉、line_ok_at 不重寫
  setRosterCell(rosterSheet, target.__rowIndex, 'line_ok_at', '', true);   // 重綁重新計算「LINE 打卡成功過」（沒有這欄時 setRosterCell 回 false，無妨）
  // via：LINE 單一打卡入口（LineHub.gs）代綁時標註是「輸入姓名」還是「跨店自動」綁的，給主管看綁定紀錄用
  // via_store（2026-11-11 B12，Eason 定「照舊可以在別店綁，但留痕並通知」）：人不在本店、在別家店輸入全名綁到本店這一列時，
  // LineHub.gs 會帶「在哪一家店綁的」。紀錄類型寫成 bind_name@店名，主管頁的 LINE 綁定紀錄會標出來。
  var bindType = body.via === 'name' ? 'bind_name' : body.via === 'auto' ? 'bind_auto' : 'bind';
  if (bindType === 'bind_name') {
    var fromStore = liffBindFromStore_(body.via_store);
    if (fromStore) bindType += '@' + fromStore;
  }
  logLiffBind_(target.emp_id, target.name, userId, bindType);
  return { ok: true, name: target.name, emp_id: target.emp_id };
}

/** 綁定紀錄用的「在哪一家店綁的」：這個字是外面傳進來的，只留一行字、最長 30 個字（換行與控制字元去掉）。 */
function liffBindFromStore_(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
}
/** 綁定紀錄的類型拆成 {type, from_store}：bind_name@店名 → bind_name＋店名；其他類型原樣、from_store 空白。 */
function liffBindTypeParts_(t) {
  t = String(t || 'bind');
  return t.indexOf('bind_name@') === 0 ? { type: 'bind_name', from_store: t.slice(10) } : { type: t, from_store: '' };
}

/** 刪掉 liffMarkLineOk_ 當日快取鍵（綁定／解綁清 line_ok_at 時呼叫）。失敗無妨。 */
function liffClearLineOkCache_(empId) {
  try {
    CacheService.getScriptCache().remove('lok:' + empId + ':' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd'));
  } catch (e) { /* 快取取不到無妨 */ }
}

/** 平台「LINE 開通管理系統」的可信度依據（2026-10-25）：LINE 打卡成功（events 寫入且 status ok）後，在 roster 寫一格 line_ok_at（台北 ISO）。
 *  ‧只寫一格；整段 try/catch，失敗回 false、絕不影響打卡回應。roster 沒有 line_ok_at 欄就在表頭尾端補。
 *  ‧rowIndex（選填）：呼叫端手上已有名冊列的 __rowIndex 就傳，省一次讀表；沒給就依 emp_id 欄找。
 *  ‧綁定（liff_bind）與解綁（mgr_line_unbind）會把它清空，重綁後重新累積。 */
function liffMarkLineOk_(ss, empId, rowIndex) {
  try {
    // 一天只寫一次：快取有值就不碰試算表（每張卡少一次寫入）。快取取不到或丟錯就照常寫。
    var cache = null, ckey = '';
    try { cache = CacheService.getScriptCache(); ckey = 'lok:' + empId + ':' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd'); if (cache && cache.get(ckey)) return true; } catch (ce) { cache = null; }
    var sh = ss.getSheetByName('roster');
    if (!sh) return false;
    var used = Math.max(1, sh.getLastColumn());
    var head = sh.getRange(1, 1, 1, used).getValues()[0].map(String);
    var c = head.indexOf('line_ok_at') + 1;
    if (!c) {
      c = head.length + 1;
      // 格線欄滿時先擴一欄，否則寫表頭會丟例外被吞、永遠寫不進去
      if (typeof sh.getMaxColumns === 'function' && sh.getMaxColumns() <= head.length) sh.insertColumnAfter(sh.getMaxColumns());
      sh.getRange(1, c).setValue('line_ok_at');
    }
    var ec = head.indexOf('emp_id') + 1, last = sh.getLastRow();
    var r = Number(rowIndex) || 0;
    // 呼叫端給的列號要先核對 emp_id（防排序／插列後寫到別人名下），不符就依 emp_id 重找
    if (r && ec && String(sh.getRange(r, ec).getValues()[0][0]) !== String(empId)) r = 0;
    if (!r) {
      if (!ec || last < 2) return false;
      var col = sh.getRange(2, ec, last - 1, 1).getValues();
      for (var i = 0; i < col.length; i++) { if (String(col[i][0]) === String(empId)) { r = i + 2; break; } }
      if (!r) return false;
    }
    var cell = sh.getRange(r, c);
    cell.setNumberFormat('@');   // 純日期時間字串鎖成文字，避免被 Sheets 轉成 Date
    cell.setValue(nowTaipeiIso());
    try { if (cache) cache.put(ckey, '1', 21600); } catch (pe) {}
    return true;
  } catch (e) { return false; }
}

/**
 * 綁定稽核紀錄（2026-08-27 審查 Important 6）：目前誰綁了哪個 LINE 帳號只有
 * roster.line_bound_at 一格，會被下一次綁定覆蓋——一旦發生誤綁，事後完全查不到
 * 「什麼時候、被誰的 LINE 帳號」蓋過去的。這是現在只要幾行、以後想補也補不回來的那種紀錄。
 *
 * 刻意獨立開一張分頁，不塞進既有的 events：
 *   1. events 是 pairShifts／todayHoursSummary／handleWhoami 的 today_events 的資料來源，
 *      混進非打卡列會被那些既有邏輯一起讀到（尤其 handleWhoami today_events 不篩 type，
 *      綁定紀錄會直接出現在同仁的「今日紀錄」列表裡）。
 *   2. 「刪除 Liff.gs 即回到原狀」是這個分支的回退承諾——如果寫進 events，刪掉 Liff.gs
 *      之後殘留的怪列還是會被 Code.gs 的既有邏輯繼續讀到，回退就不乾淨了。
 *      獨立分頁則是 Liff.gs 專屬的副作用，刪掉檔案後這張表單純變成沒人再寫入的歷史紀錄。
 */
var LIFF_BIND_LOG_SHEET_ = 'liff_bind_log';
var LIFF_BIND_LOG_HEADERS_ = ['ts', 'emp_id', 'name', 'line_user_id', 'type'];
function logLiffBind_(empId, name, userId, type) {
  var ss = getSS();
  var sheet = ss.getSheetByName(LIFF_BIND_LOG_SHEET_);
  if (!sheet) {
    sheet = ss.insertSheet(LIFF_BIND_LOG_SHEET_);
    sheet.getRange(1, 1, 1, LIFF_BIND_LOG_HEADERS_.length).setValues([LIFF_BIND_LOG_HEADERS_]);
  }
  sheet.appendRow([nowTaipeiIso(), empId, name, userId, type || 'bind']);
}

/** 用 LINE 帳號找本店名冊上的在職同仁 → {roster, ss} 或 {error}（no_roster／line_identity_conflict／not_bound）。 */
function liffRosterByLine_(userId) {
  // 唯讀查身分，刻意不呼叫 ensureRosterHeaders——這條路徑不寫入。
  // 若表頭還沒有 line_user_id 欄，讀出來的列就沒有該屬性，篩出來自然是查不到而回 not_bound，
  // 那正是「還沒綁定」的正確答案。
  var ss = getSS();
  var rosterSheet = ss.getSheetByName('roster');
  if (!rosterSheet) return { error: 'no_roster' };

  // ⚠ 2026-08-27 審查 Important 4：一個 LINE 帳號綁兩個在職員工違反「一帳號一員工」的不變量，
  // 理論上已經被 handleLiffBind_ 的衝突檢查（anyExisting）擋住。萬一資料還是壞了
  // （例如試算表被人手動改過、或衝突檢查本身有漏洞），這裡不可以像 findRosterByLineUser_
  // 原本那樣悄悄取 [0]——那會把打卡算到「剛好排第一筆」的員工頭上，錯得無聲無息。
  // 寧可整條 fail closed 明確回錯，也不要用不變量已經被違反的資料繼續動作。
  var rosterRows = readSheetAsObjects(rosterSheet).rows;
  var activeMatches = rosterRows.filter(function (r) {
    return r.line_user_id && String(r.line_user_id) === String(userId)
        && String(r.active).toLowerCase() === 'true';
  });
  if (activeMatches.length > 1) return { error: 'line_identity_conflict' };
  var roster = activeMatches[0];
  if (!roster) return { error: 'not_bound' };
  return { roster: roster, ss: ss, rows: rosterRows };   // rows：打卡寫入時共用，不再讀第二次名冊（2026-10-12）
}

/**
 * 轉接：把「LINE 身分」換成「既有的 key 身分」，然後呼叫原本的 handler。
 *
 * 這是整份設計的核心——既有的 handleClock / handleWhoami / handleMyRecent
 * 一行都不用改，也就不可能被改壞。
 */
function withLineIdentity_(body, innerHandler) {
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };

  var found = liffRosterByLine_(userId);
  if (found.error) return { ok: false, error: found.error };
  var roster = found.roster;

  // 複製一份 body，換上該員工的 key，並移除 id_token（不讓它流進既有邏輯）
  var inner = {};
  Object.keys(body).forEach(function (k) {
    if (k !== 'id_token' && k !== 'action') inner[k] = body[k];
  });
  inner.key = roster.key;
  return innerHandler(inner);
}

/* ── 值班主管看得到誰綁了 LINE、綁錯可以解除（2026-10-08，LINE 單一打卡入口改成「輸入全名」綁定）── */
function liffMgr_(body) {
  var sh = getSS().getSheetByName('managers');
  return sh ? findManagerByKey(readSheetAsObjects(sh).rows, body.mgr_key) : null;
}

/* LINE 綁定碼（2026-11-10 資安審計）：只靠姓名和手機回報的定位，知道同事全名就能冒綁。
   開關 LINE_BIND_CODE_ON（光復 Script Property）＝'1' 才要求；綁定碼由店長替某位同仁產生，當天和隔天有效。
   碼由該同仁的打卡金鑰算出，不用另外存，綁定成功後該列已綁定，同一組碼就沒有用處了。 */
function lineBindCode_(rosterKey, ymd) {
  var s = Utilities.computeHmacSha256Signature('line-bind|' + ymd, String(rosterKey));
  var n = ((s[0] & 255) * 16777216) + ((s[1] & 255) << 16) + ((s[2] & 255) << 8) + (s[3] & 255);
  return ('000000' + (n % 1000000)).slice(-6);
}
function lineBindYmd_(daysAgo) {
  return Utilities.formatDate(new Date(Date.now() - (daysAgo || 0) * 86400000), 'Asia/Taipei', 'yyyy-MM-dd');
}
function lineBindCodeOk_(rosterKey, code) {
  var c = String(code == null ? '' : code).trim();
  return /^\d{6}$/.test(c) && !!String(rosterKey || '') && (c === lineBindCode_(rosterKey, lineBindYmd_(0)) || c === lineBindCode_(rosterKey, lineBindYmd_(1)));
}

/** {action:'mgr_bind_code', mgr_key, emp_id} → 替還沒綁 LINE 的在職同仁產生綁定碼（只回碼，不回金鑰）。 */
function handleMgrBindCode_(body) {
  var mgr = liffMgr_(body);
  if (!mgr) return { ok: false, error: 'unauthorized' };
  var actor = actingName_(body, mgr);
  if (actor === null) return { ok: false, error: 'bad_acting_name', message: '核定人姓名格式不對' };
  var sheet = getSS().getSheetByName('roster');
  if (typeof body.emp_id !== 'string' && typeof body.emp_id !== 'number') return { ok: false, error: 'not_found' };   // 員編只收文字或數字（2026-11-16）
  var row = readSheetAsObjects(sheet).rows.filter(function (r) { return String(r.emp_id) === String(body.emp_id); })[0];
  if (!row) return { ok: false, error: 'not_found' };
  if (String(row.active).toLowerCase() !== 'true') return { ok: false, error: 'inactive', message: '這位同仁已停用，不能產生綁定碼' };
  if (row.line_user_id) return { ok: true, already: true, name: String(row.name) };
  logLiffBind_(String(row.emp_id), String(row.name), '', 'code_issued');
  return { ok: true, name: String(row.name), code: lineBindCode_(row.key, lineBindYmd_(0)) };
}

/** {action:'mgr_line_binds', mgr_key, days?} → 最近 N 天（預設 30）的綁定／解除紀錄＋現在是否仍綁著。不回 LINE userId 全文。
 *  from_store（2026-11-11 B12）：這筆是在別家店輸入全名綁的 → 那家店的店名；在本店綁的＝空白。 */
function handleMgrLineBinds_(body) {
  if (!liffMgr_(body)) return { ok: false, error: 'unauthorized' };
  var days = Math.min(Math.max(parseInt(body.days, 10) || 30, 1), 180);
  var cutoff = Date.now() - days * 86400000;
  var ss = getSS();
  var roster = readSheetAsObjects(ss.getSheetByName('roster')).rows;
  var nowBound = {};
  roster.forEach(function (r) { if (r.line_user_id) nowBound[String(r.emp_id)] = String(r.line_user_id); });
  var sh = ss.getSheetByName(LIFF_BIND_LOG_SHEET_);
  var rows = sh ? readSheetAsObjects(sh).rows : [];
  var items = rows.map(function (r) { return { ts: String(normCellTs(r.ts) || ''), emp_id: String(r.emp_id), name: String(r.name),
                                              type: String(r.type || 'bind'), uid: String(r.line_user_id || '') }; })
    .filter(function (r) { var t = new Date(r.ts).getTime(); return !isNaN(t) && t >= cutoff; })
    .map(function (r) {
      var tp = liffBindTypeParts_(r.type);
      return { ts: r.ts, emp_id: r.emp_id, name: r.name, type: tp.type, from_store: tp.from_store,
               still_bound: r.type.indexOf('bind') === 0 && nowBound[r.emp_id] === r.uid };
    })
    .reverse();
  return { ok: true, days: days, items: items };
}

/** {action:'mgr_line_unbind', mgr_key, emp_id} → 清掉該同仁的 LINE 綁定（他下次打卡要重新輸入姓名綁定）。 */
function handleMgrLineUnbind_(body) {
  var mgr = liffMgr_(body);
  if (!mgr) return { ok: false, error: 'unauthorized' };
  var actor = actingName_(body, mgr);
  if (actor === null) return { ok: false, error: 'bad_acting_name', message: '核定人姓名格式不對' };
  var sheet = getSS().getSheetByName('roster');
  ensureRosterHeaders(sheet);
  if (typeof body.emp_id !== 'string' && typeof body.emp_id !== 'number') return { ok: false, error: 'not_found' };   // 員編只收文字或數字（2026-11-16）
  var row = readSheetAsObjects(sheet).rows.filter(function (r) { return String(r.emp_id) === String(body.emp_id); })[0];
  if (!row) return { ok: false, error: 'not_found' };
  if (!row.line_user_id) return { ok: true, already: true };
  setRosterCell(sheet, row.__rowIndex, 'line_user_id', '');
  setRosterCell(sheet, row.__rowIndex, 'line_bound_at', '', true);
  setRosterCell(sheet, row.__rowIndex, 'line_ok_at', '', true);
  liffClearLineOkCache_(row.emp_id);
  logLiffBind_(row.emp_id, row.name, String(row.line_user_id), 'unbind_by:' + actor);
  var forgetUid = String(row.line_user_id || '').trim();
  if (typeof lineHubForget_ === 'function' && forgetUid) lineHubForget_(forgetUid);   // 夜間 QA 低-7：解綁後清 LINE 小幫手快取，額度／附件的 not_bound 守門立刻生效
  return { ok: true };
}

/* ══ 方案 C（2026-10-08）：LINE 打卡畫面直接打這家店，不再經光復轉一手 ══
   打卡畫面（clock-line.html）用 GPS 自己挑店，直接呼叫該店的 liff_status／liff_punch。
   防呆（同型擋、10 分鐘鎖）由各店自己在伺服器端擋——規則與網頁版 clock.html、光復 LineHub.gs 共用 liffGuard_。
   舊動作 liff_whoami／liff_bind 一律不動；liff_clock 2026-10-10 起也過 liffGuard_（見 handleLiffClockGuarded_）。 */
var LIFF_LOCK_MIN = 10;

function liffHm_(ts) { return String(ts || '').slice(11, 16); }

/** 選上班／下班的防呆，與網頁版 clock.html updateButtonStates 同規則（2026-11-02 改）：
 *  最後一張算數的卡（lastCountedEvent，往回 12 小時）打完後 10 分鐘內兩顆都鎖（lock.in／lock.out＝解鎖時刻 ms）；
 *  之後兩顆都能按。blocked 只在 10 分鐘內＝同型（舊版前端靠它鎖同型鍵，過了 10 分鐘就給 null 讓舊畫面也能按）。
 *  前端按同一顆時看 last.type 跳確認框。 */
function liffGuard_(events, empId) {
  var last = lastCountedEvent(events, empId);
  var g = { last: last ? { type: last.type, hm: liffHm_(last.ts), ts: last.ts } : null, blocked: null, lock: {} };
  if (last) {
    var t = new Date(String(last.ts)).getTime();
    if (!isNaN(t)) {
      var until = t + LIFF_LOCK_MIN * 60000;
      g.lock.in = until; g.lock.out = until;
      if (until > Date.now()) g.blocked = last.type;
    }
  }
  return g;
}

/** 防呆擋下時的白話原因；沒擋回 null。 */
function liffGuardReject_(g, type) {
  var label = type === 'in' ? '上班' : '下班';
  if (g.lock[type] && g.lock[type] > Date.now()) {
    return { reason: '你 ' + g.last.hm + ' 剛打過' + (g.last.type === 'in' ? '上班' : '下班') + '卡，' + Math.ceil((g.lock[type] - Date.now()) / 60000) + ' 分鐘內不能打' + label + '卡（避免連按誤打）',
             hint: '真的要' + label + '請告知主管補登' };
  }
  return null;
}

/* 忘打卡提醒（2026-10-09 Eason 指定）：不主動推播，同仁「下一次打卡成功時」順便告知上一次漏了哪張卡。
   打卡畫面（各店 liff_punch）與聊天室卡片（光復 lineHubLatestPunch_）共用這一支，兩邊字句一致。
   - 這次打上班、往前 7 天內最後一張算數的卡也是上班 → 那張上班卡之後沒有下班卡
   - 這次打下班、往前 16 小時（＝配對視窗）內沒有算數的上班卡 → 這次沒有上班卡
   中間若有同型被「超出範圍」擋下的卡，改說「沒有打成功」（同仁有按，只是沒入帳）。
   算數＝非 rejected_*（同 lastCountedEvent，pending 也算）。events 不必含這次這筆：只看 ts 之前的卡。 */
var LIFF_MISSED_DAYS = 7;
var LIFF_MISSED_PAIR_HOURS = 16;
function liffMissedNote_(events, empId, type, ts) { return liffMissedDetail_(events, empId, type, ts).text; }
/** 同 liffMissedNote_，另外回漏的是哪天哪張卡（打卡畫面的「申請補登」按鈕用）：{text, date, miss_type}；沒漏 text＝''。 */
function liffMissedDetail_(events, empId, type, ts) {
  var none = { text: '', date: '', miss_type: '' };
  var nowMs = new Date(String(ts)).getTime();
  if (isNaN(nowMs) || (type !== 'in' && type !== 'out')) return none;
  var span = (type === 'in' ? LIFF_MISSED_DAYS * 24 : LIFF_MISSED_PAIR_HOURS) * 3600000;
  var mine = [];
  events.forEach(function (e) {
    if (String(e.emp_id) !== String(empId)) return;
    var s = String(normCellTs(e.ts)), t = new Date(s).getTime();
    if (isNaN(t) || t >= nowMs || t < nowMs - span) return;
    mine.push({ t: t, ts: s, type: String(e.type), status: String(e.status) });
  });
  mine.sort(function (a, b) { return a.t - b.t; });
  var prev = null;
  mine.forEach(function (e) { if (e.status.indexOf('rejected_') !== 0) prev = e; });
  var md = function (s) { return parseInt(s.slice(5, 7), 10) + '/' + parseInt(s.slice(8, 10), 10); };
  var other = type === 'in' ? 'out' : 'in';
  var failedOther = mine.some(function (e) {
    return e.type === other && e.status === 'rejected_out_of_range' && (!prev || e.t > prev.t);
  });
  if (type === 'in') {
    if (!prev || prev.type !== 'in') return none;
    return { date: prev.ts.slice(0, 10), miss_type: 'out', text: failedOther
      ? '你 ' + md(prev.ts) + ' ' + liffHm_(prev.ts) + ' 上班後的下班卡沒有打成功（不在範圍內），請送忘打卡單補實際時間'
      : '你 ' + md(prev.ts) + ' ' + liffHm_(prev.ts) + ' 上班後沒有打下班卡，請送忘打卡單補實際時間' };
  }
  if (prev && prev.type === 'in') return none;
  // （2026-11-04 夜間 QA）凌晨（≤ REQ_EARLY_OUT_HM）的孤兒下班卡歸前一天（同 Requests.gs dayOf），
  //  提醒卡的 date 要用前一天，「申請補登」才會帶到那天的補登選項（否則會被導去填今天的上下班兩張）。
  var missDate = String(ts).slice(0, 10);
  // （Liff.gs 可能單獨部署、不一定有 Requests.gs：06:00 門檻與前一天都在這裡自己算）
  var earlyHm = (typeof REQ_EARLY_OUT_HM === 'string') ? REQ_EARLY_OUT_HM : '06:00';
  if (type === 'out' && liffHm_(ts) <= earlyHm) {
    var pd = new Date(Date.UTC(+missDate.slice(0, 4), +missDate.slice(5, 7) - 1, +missDate.slice(8, 10)) - 86400000);
    missDate = pd.toISOString().slice(0, 10);
  }
  return { date: missDate, miss_type: 'in', text: failedOther
    ? '你這次的上班卡沒有打成功（不在範圍內），請跟主管說實際上班時間'
    : '你這次沒有打上班卡，請跟主管說實際上班時間' };
}

/* 打卡成功問候語（2026-10-08 Eason 指定）：依伺服器打卡時間分早安／午安／晚上，上下班各三時段各三句。
   ⚠ 字句正本在 mala-clock-in repo 的 clock.html（CLOCK_GREETINGS），這裡是同一份，改一邊要改另一邊。
   時段：05:00–11:59 早安／12:00–17:59 午安／18:00–隔天 04:59 晚上（上班「晚上好」，「晚安」只給下班）。
   挑哪一句由打卡時間（含秒）決定：打卡畫面（各店 liff_punch）與聊天室卡片（光復 webhook）各自算也會是同一句。 */
var LIFF_GREETINGS = {
  in: {
    morning: ['早安！今天也謝謝你來，有你在真好 ☀️', '早安！有你一起努力，今天一定很順 💪', '早安！新的一天，祝你一切順利 🌱'],
    afternoon: ['午安！謝謝你來接力，下午一起加油 💪', '午安！有你在就安心，下午也順順利利 ☀️', '午安！吃飽了嗎？下午也要元氣滿滿 😊'],
    evening: ['晚上好！謝謝你今晚的付出，有你超放心 🌙', '晚上好！今晚也一起加油，辛苦你了 💪', '晚上好！謝謝有你，今晚一切順利 ✨']
  },
  out: {
    morning: ['早安！忙完這一段辛苦了，好好休息 ☀️', '辛苦了！謝謝你一早的付出，接下來好好照顧自己 ❤️', '收工了！今天的你超棒，記得補充體力 💪'],
    afternoon: ['午安！辛苦了，謝謝你今天的用心 ❤️', '辛苦了！接下來的時間留給自己，好好放鬆 ☀️', '今天的努力大家都看得到，辛苦了，好好休息 ✨'],
    evening: ['辛苦了！今天的你超棒，好好休息，明天見 ❤️', '晚安！謝謝你今天的用心，回家好好犒賞自己 🌙', '今天也辛苦了，路上小心，好好睡一覺 🌙']
  }
};
function liffGreeting_(type, ts) {
  var set = LIFF_GREETINGS[type], s = String(ts || '');
  var h = parseInt(s.substring(11, 13), 10);
  if (!set || !(h >= 0 && h <= 23)) return '';
  var list = (h >= 5 && h < 12) ? set.morning : (h >= 12 && h < 18) ? set.afternoon : set.evening;
  var sum = 0;
  for (var i = 0; i < s.length; i++) sum += s.charCodeAt(i);
  return list[sum % list.length];
}

/** 簡單節流：同一個 LINE 帳號在固定時間窗（windowSec 秒，依時間切格）內最多 max 次（CacheService，鍵 lfq:<kind>:<uid>:<格>）。
 *  固定窗不是滑動窗：每次計數都重設 TTL 的寫法會讓持續慢慢按的人永遠解不了鎖（階段 1 審查 #2）。 */
function liffThrottled_(kind, userId, max, windowSec) {
  var c = CacheService.getScriptCache();
  var k = 'lfq:' + kind + ':' + userId + ':' + Math.floor(Date.now() / (windowSec * 1000));
  var n = parseInt(c.get(k) || '0', 10) + 1;
  c.put(k, String(n), windowSec + 5);
  return n > max;
}

/** 全站節流：驗 LINE 身分前先擋（驗身分要打 LINE API，吃 UrlFetch 配額；階段 1 審查 #3）。
 *  取捨（審查 #11）：有人拿網址灌無效請求，這家店整分鐘都會回 too_many；不擋的話是把整天的 UrlFetch 配額燒光，傷害更大。
 *  正常尖峰（每店每分鐘 ≤10 人 × 2–3 次）遠低於 600。 */
function liffSiteThrottled_() { return liffThrottled_('site', 'all', 600, 60); }

/** 讀 events；給 sinceMs 就只讀最底下夠用的那段（Code.gs readEventsSince，2026-10-12），不給＝整張（申請頁等非打卡路徑照舊）。
 *  店家 程式碼.js 還沒有 readEventsSince（分批部署）時自動退回整張讀。 */
function liffReadEvents_(ss, sinceMs, stopFn) {
  var sh = ss.getSheetByName('events');
  if (!sh) return { headers: [], rows: [] };
  var read = (sinceMs && typeof readEventsSince === 'function') ? readEventsSince(sh, sinceMs, stopFn) : readSheetAsObjects(sh);
  read.rows.forEach(function (e) { e.ts = normCellTs(e.ts); });
  return read;
}
function liffEvents_(ss, sinceMs) { return liffReadEvents_(ss, sinceMs).rows; }
function liffLookbackH_() { return (typeof CONFIG !== 'undefined' && Number(CONFIG.ALTERNATION_LOOKBACK_HOURS)) || 12; }
/** 開頁／防呆要的範圍：今天 00:00 與「現在往前 12 小時」取較早者，再多留 1 小時。 */
function liffStatusSince_() {
  var now = Date.now(), midnight = Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;   // 台北今天 00:00（台灣沒有夏令時間）
  return Math.min(midnight, now - liffLookbackH_() * 3600000) - 3600000;
}
/** 按打卡要讀的 events（讀一次，防呆、寫入、忘打卡提醒、超時提示共用；2026-10-12 Eason：「找到就停＋只讀一次」）。
 *  上班：只要找到這個人上一張有效的卡就停（忘打卡提醒與防呆都只看那張以後）；7 天內都沒有才讀滿 7 天。
 *  下班：超時提示要把當天每一段加起來，固定讀 3×16 小時（也涵蓋忘打卡 16 小時、防呆 12 小時）。都多留 1 小時。 */
function liffPunchRead_(ss, empId, type) {
  if (type === 'in') {
    return liffReadEvents_(ss, Date.now() - Math.max(LIFF_MISSED_DAYS * 86400000, liffLookbackH_() * 3600000) - 3600000,
      function (objs) {
        return objs.some(function (e) { return String(e.emp_id) === String(empId) && String(e.status).indexOf('rejected_') !== 0; });
      });
  }
  var spans = [LIFF_MISSED_PAIR_HOURS * 3600000, liffLookbackH_() * 3600000];
  if (typeof REQ_PAIR_MS !== 'undefined') spans.push(3 * REQ_PAIR_MS);
  return liffReadEvents_(ss, Date.now() - Math.max.apply(null, spans) - 3600000);
}

/**
 * {action:'liff_status', id_token} → 打卡畫面開啟時要的全部資料（一次呼叫）
 * {ok, status:'ready', name, shift_in, shift_out, today:[{type,hm,status}], guard:{blocked, lock, last, now}}
 * 沒綁定回 {ok:false, error:'not_bound'}（畫面改問光復走綁定流程）。
 */
function handleLiffStatus_(body) {
  if (liffSiteThrottled_()) return { ok: false, error: 'too_many' };
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  if (liffThrottled_('st', userId, 30, 60)) return { ok: false, error: 'too_many' };
  var found = liffRosterByLine_(userId);
  if (found.error) return { ok: false, error: found.error };
  // 單日滿 10 小時（2026-11-14，Cap10.gs）：先算——到了會寫系統卡，下面讀的今天紀錄才看得到那張
  var capSt = (typeof capStatusFor_ === 'function') ? capStatusFor_(found.ss, found.roster, null) : { locked: false, in_block: false };
  var me = found.roster, events = liffEvents_(found.ss, liffStatusSince_());
  var today = todayTaipeiStr();
  var mine = events.filter(function (e) { return String(e.emp_id) === String(me.emp_id) && String(e.ts).slice(0, 10) === today; })
    .map(function (e) { return { type: String(e.type), hm: liffHm_(e.ts), status: String(e.status), sys: String(e.source || '') === 'system_cap' }; });
  var g = liffGuard_(events, me.emp_id);
  // 店內公告（2026-10-09）：主管在核定頁發的公告，LINE 打卡頁也顯示（原本只有舊連結 clock.html 看得到）；讀不到不擋打卡
  var notices = [];
  try { if (typeof activeNotices === 'function') notices = activeNotices(found.ss, today); } catch (e) { notices = []; }
  return { ok: true, status: 'ready', name: String(me.name), notices: notices,
           shift_in: normShiftTime(me.shift_in), shift_out: normShiftTime(me.shift_out),
           today: mine, guard: { blocked: g.blocked, lock: g.lock, last: g.last, now: Date.now() },
           // 休息不足（2026-11-01，Rest.gs）：開頁就告訴同仁幾點以後才能打上班卡；正在上班中（上一張是上班卡）不用算
           rest: (g.blocked !== 'in' && typeof restStatus_ === 'function') ? restStatus_(found.ss, me) : { blocked: false },
           // 單日滿 10 小時系統收卡（2026-11-14，Cap10.gs）：locked＝上下班都鎖、in_block＝只鎖上班；開頁時到了 10 小時會順便寫系統卡
           cap: capSt };
}

var LIFF_PUNCH_REASONS_ = {
  pending_device_approval: ['這支手機還沒被核准', '已送出待核准，請主管到管理系統「考勤管理 → 裝置核准」核准'],
  rejected_out_of_range: ['店家判定你不在範圍內', '請開啟「精確位置」與 Wi‑Fi 後再按一次'],
  rejected_duplicate: ['這一筆和上一筆重複', '請按「出勤紀錄」確認今天的紀錄'],
};

/**
 * {action:'liff_punch', id_token, type:'in'|'out', lat, lng, accuracy}
 * → {ok:true, type, ts, greeting} 或 {ok:false, type, reason, hint}（error：invalid_id_token／too_many／not_bound…）
 * 防呆在伺服器端擋（不信前端）；裝置碼沿用名冊已綁定的（LINE 身分已擋住連結轉傳代打），沒綁用 'line:<userId>'。
 */
function handleLiffPunch_(body) {
  var type = body.type;
  if (type !== 'in' && type !== 'out') return { ok: false, error: 'bad_type' };
  if (liffSiteThrottled_()) return { ok: false, error: 'too_many' };
  if (!body.id_token) return { ok: false, error: 'invalid_id_token' };
  // 雙擊防護（審查 #7、#10）：同一個畫面連按兩下送的是同一張 id_token，在驗身分（打 LINE API，數百毫秒）之前就標記，
  // 第二筆一進來就擋。不用 ScriptLock：它會跟月表重算搶鎖、讓打卡卡住。handleClock 的 rejected_duplicate／rejected_too_soon 是最後一道。
  var cache = CacheService.getScriptCache();
  var busyKey = 'lfp:' + Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(body.id_token)));
  if (cache.get(busyKey)) return { ok: false, type: type, reason: '上一筆還在處理中', hint: '請等幾秒，看出勤紀錄有沒有這筆再決定要不要重按' };
  cache.put(busyKey, '1', 20);
  try {
    // G＋備援（RelayG.gs，2026-11-15）：手機等 Mac mini 沒回應改送這裡時會帶 req_id——同一張單號已經寫過就回原結果，不寫第二張
    var pre = (body.req_id && typeof relayGFallbackBefore_ === 'function') ? relayGFallbackBefore_(body) : null;
    if (pre) return pre;
    LIFF_LAST_EMP_ = '';
    var res = null, fb = !!(body.req_id && typeof relayGFallbackAfter_ === 'function');
    try {
      res = liffPunchVerified_(type, body);
      return res;
    } finally {
      if (fb) relayGFallbackAfter_(body, res, LIFF_LAST_EMP_);   // 出錯也要做：把「正在寫」記號改成完成（Fable 審查 B4）
    }
  } finally {
    cache.remove(busyKey);
  }
}
var LIFF_LAST_EMP_ = '';   // 這次打卡是誰（RelayG.gs 補 req_id 時找那一列用）；每次請求是獨立執行，不會跟別人混

/* 打卡各步驟花幾毫秒（2026-10-12，先量清楚 5 秒花在哪）：驗身分／讀名冊／讀打卡表／寫入／事後提醒。
   每次請求是獨立執行，用全域變數不會跟別人的打卡混在一起。回在 liff_punch 的 steps，打卡畫面再一起送到光復 punch_timing。 */
var LIFF_STEPS_ = null;
function liffStepStart_() { LIFF_STEPS_ = { t: Date.now(), out: {} }; }
function liffStep_(name) {
  if (!LIFF_STEPS_) return;
  var now = Date.now(); LIFF_STEPS_.out[name] = now - LIFF_STEPS_.t; LIFF_STEPS_.t = now;
}
function liffSteps_() { return LIFF_STEPS_ ? LIFF_STEPS_.out : undefined; }

function liffPunchVerified_(type, body) {
  liffStepStart_();
  var userId = verifyLineIdToken_(body.id_token);
  liffStep_('verify');
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  if (liffThrottled_('pu', userId, 10, 60)) return { ok: false, error: 'too_many' };
  var found = liffRosterByLine_(userId);
  liffStep_('roster');
  if (found.error) return { ok: false, error: found.error };
  LIFF_LAST_EMP_ = String(found.roster.emp_id);
  var res = liffPunchFor_(userId, found.roster, found.ss, type, body, found.rows);
  if (res && typeof res === 'object') res.steps = liffSteps_();
  return res;
}

/** 舊動作 liff_clock（光復 LineHub line_quick_clock 伺服器對伺服器呼叫）也要過同一道防呆（2026-10-10 Codex 審查 #5）：
 *  原本直接轉 handleClock，只有交替防呆、沒有 10 分鐘鎖，也不擋 in／out 以外的 type。 */
function handleLiffClockGuarded_(body) {
  var type = body.type;
  if (type !== 'in' && type !== 'out') return { ok: false, error: 'bad_type' };
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  var found = liffRosterByLine_(userId);
  if (found.error) return { ok: false, error: found.error };
  var read = liffReadEvents_(found.ss, liffStatusSince_());
  var capStop = (typeof capBlock_ === 'function') ? capBlock_(found.ss, found.roster, type, null) : null;   // 單日滿 10 小時（Cap10.gs）
  if (capStop) return { ok: false, type: type, error: 'guard_blocked', reason: capStop.reason, hint: capStop.hint };
  var stop = liffGuardReject_(liffGuard_(liffWithMark_(read.rows, found.roster.emp_id), found.roster.emp_id), type);
  if (stop) return { ok: false, type: type, error: 'guard_blocked', reason: stop.reason, hint: stop.hint };
  var inner = {};
  Object.keys(body).forEach(function (k) { if (k !== 'id_token' && k !== 'action') inner[k] = body[k]; });
  inner.key = found.roster.key;
  var j = handleClock(inner, read, found.rows);   // 「剛送出」記號由 handleClock 自己放與還原（Code.gs clockMarkPut_）
  if (j && j.ok && j.status === 'ok') liffMarkLineOk_(found.ss, found.roster.emp_id, found.roster.__rowIndex);   // 寫失敗已在 helper 內吞掉
  return j;
}

/* 同一人同時兩筆打卡（2026-11-03 對抗驗證 #1）：busy 鍵只綁同一張 id_token，handleClock 用「打卡前讀的 events」判重複——
   兩個畫面（或 Google 慢、同仁關掉重開再按）同時送上班卡，兩筆都讀到「還沒打」就兩張都 ok，前一張變「下班忘刷卡」、全勤被扣。
   不用 ScriptLock（會跟月表重算搶鎖、讓打卡卡住）：在 CacheService 記「這個人剛送出哪一型、幾點」（鍵 lfl:<emp_id>）。
   2026-11-03 晚起記號由 Code.gs handleClock 判完重複後自己放、被擋或寫入失敗就還原（clockMarkPut_／clockMarkRestore_），
   舊連結 clock.html 也受保護；這裡只讀記號，給 10 分鐘鎖的字句與同型確認（need_confirm）用。 */
function liffMarkKey_(empId) { return 'lfl:' + empId; }
/** events 再併上記號（記號比 events 裡最後一張算數的卡新才併）；讀不到記號原樣回。 */
function liffWithMark_(events, empId) {
  try {
    var v = CacheService.getScriptCache().get(liffMarkKey_(empId));
    if (!v) return events;
    var m = JSON.parse(v), last = lastCountedEvent(events, empId);
    if (!m || (m.type !== 'in' && m.type !== 'out') || isNaN(new Date(String(m.ts)).getTime())) return events;
    if (last && new Date(String(last.ts)).getTime() >= new Date(String(m.ts)).getTime()) return events;
    return events.concat([{ ts: String(m.ts), emp_id: empId, type: m.type, status: 'ok' }]);
  } catch (e) { return events; }
}
function liffPunchFor_(userId, me, ss, type, body, rosterRows) {   // rosterRows：已讀好的名冊（選填，給了寫入時不再讀）
  var read = liffPunchRead_(ss, me.emp_id, type), events = read.rows;
  liffStep_('read');
  var g = liffGuard_(liffWithMark_(events, me.emp_id), me.emp_id);   // 併上「剛送出」的記號（同一人兩筆同時到）
  // 單日滿 10 小時（2026-11-14，Cap10.gs）：滿了先寫系統卡再擋，上下班都不收；開關關著＝null。放在 10 分鐘鎖前面，講的才是真正的原因
  var capStop = (typeof capBlock_ === 'function') ? capBlock_(ss, me, type, type === 'out' ? events : null) : null;
  if (capStop) return { ok: false, type: type, status: 'cap_locked', reason: capStop.reason, hint: capStop.hint, cap_until: capStop.until };
  var stop = liffGuardReject_(g, type);
  if (stop) return { ok: false, type: type, reason: stop.reason, hint: stop.hint };
  // 同一顆再按（過了 10 分鐘）要同仁確認過才收（2026-11-03 對抗驗證 #1）：畫面上的確認框只看開頁時的狀態，
  // 頁面開著不動、中間從別的地方打過同型卡，再按就不會問。伺服器看到同型、畫面沒帶 confirm_same 就回 need_confirm，畫面問完再送一次。
  if (g.last && g.last.type === type && body.confirm_same !== true) {
    var lbl = type === 'in' ? '上班' : '下班', oth = type === 'in' ? '下班' : '上班';
    return { ok: false, type: type, status: 'need_confirm', need_confirm: true, last: { type: g.last.type, hm: g.last.hm },
             reason: '你 ' + g.last.hm + ' 已經打過' + lbl + '卡，中間沒有' + oth + '卡',
             hint: '確定要再打' + lbl + '請重新整理打卡頁再按一次；漏打的' + oth + '卡請到「加班請假 → 忘打卡」補' };
  }
  // 主管手機出示的動態 QR（2026-10-09，定位抓不準的備案）：驗過就用店家座標打卡，另記一列 qr_punch（誰出示的）
  var qr = null, lat = body.lat, lng = body.lng, acc = body.accuracy === undefined ? null : body.accuracy;
  if (body.qr) {
    qr = reqQrVerify_(body.qr);
    if (!qr.ok) return { ok: false, type: type, status: 'qr_invalid', reason: qr.reason, hint: '請值班主管在管理系統「考勤管理 → 核定工時」按「打卡 QR」重新顯示' };
    lat = CONFIG.STORE_LAT; lng = CONFIG.STORE_LNG; acc = 0;
  }
  var j = handleClock({ key: me.key, type: type, lat: lat, lng: lng, accuracy: acc,
                        device_id: me.device_id ? String(me.device_id) : 'line:' + userId }, read, rosterRows);   // 用同一份，不再讀第二次；「剛送出」記號由 handleClock 自己放與還原
  liffStep_('write');
  // 忘打卡提醒用打卡前讀的那份 events（只看這次之前的卡），不多讀一次表
  if (j && j.ok && j.status === 'ok') {
    liffMarkLineOk_(ss, me.emp_id, me.__rowIndex);   // 一格寫入；失敗在 helper 內吞掉，不影響打卡回應
    if (qr) reqQrLog_(ss, j.ts, me.emp_id, type, qr.mgr);
    var md = liffMissedDetail_(events, me.emp_id, type, j.ts), notes = [], rq = null;
    try { rq = reqRows_(ss); } catch (e) { rq = null; }   // 申請表讀一次，結果告知與超時提示共用（2026-10-12）
    try { notes = reqUnseenNotes_(ss, me.emp_id, rq); } catch (e) { notes = []; }   // 申請結果告知壞了不能讓打卡失敗
    var res = { ok: true, type: type, ts: j.ts, greeting: liffGreeting_(type, j.ts), missed: md.text,
                missed_date: md.date, missed_type: md.miss_type, req_notes: notes, via_qr: !!qr };
    // 今天已滿 10 小時還打上班卡（2026-11-06 起不擋、只提醒）：handleClock 裡的 restCheckIn_ 算好放在 REST_LAST_WARN_
    if (type === 'in' && typeof REST_LAST_WARN_ !== 'undefined' && REST_LAST_WARN_) res.rest_warn = REST_LAST_WARN_.reason + '。' + REST_LAST_WARN_.hint;
    // 下班後當天超過 8 小時 → 提示申請加班（2026-10-09，Requests.gs reqOtHint_）；算不出來就不提，不能讓打卡失敗
    if (type === 'out') {
      try {
        var hint = reqOtHint_(events.concat([{ ts: j.ts, emp_id: me.emp_id, type: 'out', status: 'ok' }]), me.emp_id, j.ts, rq || reqRows_(ss));
        if (hint) res.ot_hint = hint;
      } catch (e) {}
    }
    liffStep_('extra');
    return res;
  }
  var st = j && (j.status || j.error);
  var rr = LIFF_PUNCH_REASONS_[st] || ['系統回覆：' + (st || '未知'), '請告知主管'];
  if (st === 'rejected_rest' && j.rest) rr = [j.rest.reason, j.rest.hint];   // Rest.gs：講幾點以後才能打
  // 剛打完卡 10 分鐘內按另一顆（2026-11-11 B33）：正常會先被上面 liffGuard_ 擋下；兩筆幾乎同時到才會走到後端這道，照後端那句顯示
  if (st === 'rejected_too_soon') rr = [j.message || '剛打完卡，10 分鐘內不能再打卡', '真的要' + (type === 'in' ? '上班' : '下班') + '請告知主管補登'];
  return { ok: false, type: type, status: st || '', reason: rr[0], hint: rr[1] };
}

/* ══ 方案 C：Mac mini 每天 04:30 備份（唯讀，管理金鑰）══
   放在 Liff.gs 是因為這份檔案五家店整檔共用，加動作不必改各店的 程式碼.js。 */
var LIFF_EXPORT_TABLES_ = ['events', 'approved', 'leave', 'roster', 'requests'];   // 2026-11-18 加 requests（申請單；mini 每日備份原本沒備份加班請假忘打卡申請）
// 備份不該變成萬能鑰匙、也不該對得到 LINE 帳號：events.device_id 沒綁裝置時存的是 'line:<LINE 帳號>'（階段 1 審查 #1）
var LIFF_EXPORT_DROP_ = { roster: ['key', 'device_id', 'line_user_id'], events: ['device_id'] };

function liffExportCell_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, 'Asia/Taipei', "yyyy-MM-dd'T'HH:mm:ssXXX");
  return v;
}

/** {action:'export_tables', admin_key} → {ok, exported_at, tables:{events, approved, leave, roster, requests}}；不寫入任何東西。
 *  admin_key 空字串一律擋（CONFIG.ADMIN_KEY 萬一漏設，checkAdmin 會讓空金鑰通過；審查 #9）。 */
function handleExportTables_(body) {
  if (!body.admin_key || !checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  var ss = getSS(), out = {};
  LIFF_EXPORT_TABLES_.forEach(function (name) {
    var sh = ss.getSheetByName(name), drop = LIFF_EXPORT_DROP_[name] || [];
    out[name] = sh ? readSheetAsObjects(sh).rows.map(function (r) {
      var o = {};
      Object.keys(r).forEach(function (k) { if (k !== '__rowIndex' && drop.indexOf(k) < 0) o[k] = liffExportCell_(r[k]); });
      return o;
    }) : [];
  });
  return { ok: true, exported_at: Utilities.formatDate(new Date(), 'Asia/Taipei', "yyyy-MM-dd'T'HH:mm:ssXXX"), tables: out };
}

/** {action:'sheet_stats', admin_key, no_formulas?, props?} → {ok, at, ms, sheets:[{name, last_row, last_col, max_rows, max_cols, cells, formulas, formula_kinds, cond_rules, charts, hidden, ms}], named_ranges, triggers, props?}
 *  props:true（2026-11-20）多回指令碼屬性的個數與大小（不回值，見 liffStatsProps_）；沒帶 props 時回應不變。
 *  唯讀：只回每個分頁的名稱與大小、公式有幾格與用了哪些函式名稱，**不回任何儲存格內容**，也不寫入。
 *  2026-11-17 加：金山試算表 11/13 下午起整份變慢（名冊、打卡表讀取都是別店 2～3 倍），四張主要表的列數正常，要看是哪個分頁變重。
 *  公式只在「有內容的範圍」不超過 LIFF_STATS_FORMULA_MAX_CELLS_ 格時才數（太大的分頁回 null，光看大小就夠了）；單一分頁出錯只記在那一列。
 *  整趟超過 LIFF_STATS_FORMULA_BUDGET_MS_ 之後的分頁不再數公式（skipped:'time'），大小照回——寧可少數幾頁，不要整趟逾時什麼都拿不到。
 *  no_formulas:true＝完全不數公式，只看大小（最快）。函式名稱比對前先拿掉公式裡的字串常值與分頁名稱引號，不會把內容片段當函式名帶出。 */
var LIFF_STATS_FORMULA_MAX_CELLS_ = 200000;
var LIFF_STATS_FORMULA_BUDGET_MS_ = 120000;
function liffStatsFnNames_(f) {
  return String(f).replace(/"(?:[^"]|"")*"/g, '""').replace(/'(?:[^']|'')*'/g, "''").toUpperCase().match(/[A-Z][A-Z0-9_.]*(?=\()/g) || [];
}

/* sheet_stats 帶 props:true（2026-11-20，容量週檢 0b 段）：指令碼屬性的個數與大小，看離上限（單值 9 KB、總量 500 KB）多遠。
 *  回 props:{count, total_bytes, max_value_bytes, max_value_group, groups:[{pattern, count, bytes, max_bytes}], secret:{count, big}, other:{count, bytes}, limits}
 *  - **絕不回任何屬性值**；名稱只回「樣式」：日期→<date>、8 碼以上英數混合亂碼→<id>、其餘數字→#。
 *  - 名稱含 KEY／TOKEN／SECRET／PASS／PRIVATE／CRED／AUTH（不分大小寫）＝金鑰類：只進 secret.count，名稱與大小都不回、
 *    不參與 max_value_*（大小照算進 total_bytes）；secret.big＝其中值超過單值上限八成的個數（只是個數）。
 *  - 名稱樣式採白名單：樣式化之後必須是全大寫蛇形（^[A-Z][A-Z0-9_<>#]*$）、或名稱剛好在 LIFF_STATS_PROP_KNOWN_ 明列的固定小寫 key，才回樣式；
 *    其餘（含純英文字母的 REQ_Wang_Xiaoming／alice 這類可能帶人名的）、像工號（字母 1～4 碼接 3 碼以上數字、或「字母-數字」）、含中文或其他符號的，只進 other 的個數與大小。
 *    已知限制：全大寫的人名（例 REQ_WANG_XIAOMING）跟固定名稱無法分辨，會原樣當樣式回傳；程式裡目前沒有這種動態 key，之後新增動態 key 不要把人名放進名稱。
 *  - 屬性值處理中出任何例外 → props 只回 {error:'props_failed'}（固定字串，不帶例外訊息，免得訊息夾到值）；sheet_stats 其他欄位照回。
 *  - bytes＝名稱＋值的 UTF-8 位元組；max_* 只算值。位元組用純 JS 算（不另外叫任何 Google 服務）。
 *  - 整段只讀一次 getProperties()，沒有任何寫入。 */
var LIFF_STATS_PROP_SECRET_RE_ = /KEY|TOKEN|SECRET|PASS|PRIVATE|CRED|AUTH/i;
var LIFF_STATS_PROP_LIMITS_ = { value_bytes: 9216, store_bytes: 512000 };
var LIFF_STATS_PROP_MAX_GROUPS_ = 80;
var LIFF_STATS_PROP_KNOWN_ = ['mirror_last_ok'];   // 程式實際用到的固定小寫 key（2026-11-20 盤點各 .gs 讀寫指令碼屬性的地方得出）；新增小寫 key 要同步加這裡，否則進 other
function liffStatsUtf8Len_(s) {
  s = String(s);
  var n = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length && s.charCodeAt(i + 1) >= 0xDC00 && s.charCodeAt(i + 1) <= 0xDFFF) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
/** 屬性名稱 → {secret:true}｜{other:true}｜{pattern:'ATT_RUN_<date>'}
 *  樣式只給「全大寫蛇形」或 LIFF_STATS_PROP_KNOWN_ 明列的固定小寫 key；其他一律 other（避免人名之類原樣出現）。
 *  限制：全大寫的 REQ_WANG_XIAOMING 跟固定名稱長得一樣，無法分辨，會當樣式回傳（程式裡沒有這種 key，接受）。 */
function liffStatsPropPattern_(k) {
  k = String(k);
  if (LIFF_STATS_PROP_SECRET_RE_.test(k)) return { secret: true };
  if (LIFF_STATS_PROP_KNOWN_.indexOf(k) >= 0) return { pattern: k };
  if (/[<>#]/.test(k)) return { other: true };
  if (/(^|[^A-Za-z0-9])[A-Za-z]{1,4}(\d{3,6}|-\d{2,6})(?![A-Za-z0-9])/.test(k)) return { other: true };
  var p = k.replace(/(^|[^0-9])(19|20)\d{2}[-_\/.]?(0[1-9]|1[0-2])[-_\/.]?(0[1-9]|[12]\d|3[01])(?![0-9])/g, '$1<date>')
    .replace(/(^|[^0-9])(19|20)\d{2}-(0[1-9]|1[0-2])(?![0-9])/g, '$1<date>')
    .replace(/[A-Za-z0-9]+/g, function (t) { return (t.length >= 8 && /[0-9]/.test(t) && /[A-Za-z]/.test(t)) ? '<id>' : t; })
    .replace(/[0-9]+/g, '#');
  return /^[A-Z][A-Z0-9_<>#]{0,47}$/.test(p.replace(/<(date|id)>/g, '<>')) ? { pattern: p } : { other: true };   // <date>／<id> 是我們自己換上去的記號，比對時先當 <>
}
function liffStatsProps_() {
  var all;
  try { all = PropertiesService.getScriptProperties().getProperties() || {}; }
  catch (e) { return { error: String((e && e.message) || e).slice(0, 160) }; }   // 服務本身的錯誤訊息（沒碰到值）
  try {
    var L = LIFF_STATS_PROP_LIMITS_, big = Math.floor(L.value_bytes * 0.8), g = {};
    var out = { count: 0, total_bytes: 0, max_value_bytes: 0, max_value_group: null, groups: [],
                secret: { count: 0, big: 0 }, other: { count: 0, bytes: 0 }, limits: { value_bytes: L.value_bytes, store_bytes: L.store_bytes } };
    Object.keys(all).forEach(function (k) {
      var v = all[k], vb = liffStatsUtf8Len_(v === null || v === undefined ? '' : v), b = liffStatsUtf8Len_(k) + vb, p = liffStatsPropPattern_(k);
      out.count++; out.total_bytes += b;
      if (p.secret) { out.secret.count++; if (vb >= big) out.secret.big++; return; }
      var name = p.other ? 'other' : p.pattern;
      if (out.max_value_group === null || vb > out.max_value_bytes) { out.max_value_bytes = vb; out.max_value_group = name; }
      if (p.other) { out.other.count++; out.other.bytes += b; return; }
      var x = g[name] || (g[name] = { pattern: name, count: 0, bytes: 0, max_bytes: 0 });
      x.count++; x.bytes += b; if (vb > x.max_bytes) x.max_bytes = vb;
    });
    var list = Object.keys(g).map(function (n) { return g[n]; }).sort(function (a, b) { return (b.bytes - a.bytes) || (a.pattern < b.pattern ? -1 : 1); });
    list.slice(LIFF_STATS_PROP_MAX_GROUPS_).forEach(function (x) { out.other.count += x.count; out.other.bytes += x.bytes; });   // 樣式太多（異常）時多的併進 other，回應大小有上限
    out.groups = list.slice(0, LIFF_STATS_PROP_MAX_GROUPS_);
    return out;
  } catch (e2) { return { error: 'props_failed' }; }   // 固定字串：處理屬性值時的例外訊息可能夾到值，不回
}

function handleSheetStats_(body) {
  if (!body.admin_key || !checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  var t0 = Date.now(), ss = getSS(), out = [], noF = body.no_formulas === true;
  ss.getSheets().forEach(function (sh) {
    var t = Date.now(), o = { name: String(sh.getName()) };
    try {
      o.last_row = sh.getLastRow(); o.last_col = sh.getLastColumn();
      o.max_rows = sh.getMaxRows(); o.max_cols = sh.getMaxColumns();
      o.cells = o.max_rows * o.max_cols;
      o.hidden = !!(typeof sh.isSheetHidden === 'function' && sh.isSheetHidden());
      o.formulas = null; o.formula_kinds = null;
      if (noF) o.skipped = 'off';
      else if (o.last_row > 0 && o.last_col > 0 && o.last_row * o.last_col > LIFF_STATS_FORMULA_MAX_CELLS_) o.skipped = 'big';
      else if (o.last_row > 0 && o.last_col > 0 && Date.now() - t0 > LIFF_STATS_FORMULA_BUDGET_MS_) o.skipped = 'time';
      else if (o.last_row > 0 && o.last_col > 0) {
        var fs = sh.getRange(1, 1, o.last_row, o.last_col).getFormulas(), n = 0, kinds = {};
        for (var i = 0; i < fs.length; i++) for (var k = 0; k < fs[i].length; k++) {
          var f = fs[i][k];
          if (!f) continue;
          n++;
          liffStatsFnNames_(f).forEach(function (name) { kinds[name] = (kinds[name] || 0) + 1; });
        }
        o.formulas = n;
        o.formula_kinds = Object.keys(kinds).sort(function (a, b) { return kinds[b] - kinds[a]; }).slice(0, 8).map(function (name) { return name + ':' + kinds[name]; });
      }
      o.cond_rules = typeof sh.getConditionalFormatRules === 'function' ? sh.getConditionalFormatRules().length : null;
      o.charts = typeof sh.getCharts === 'function' ? sh.getCharts().length : null;
    } catch (e) { o.error = String((e && e.message) || e).slice(0, 160); }
    o.ms = Date.now() - t;
    out.push(o);
  });
  var named = null, trig = null;
  try { named = ss.getNamedRanges().length; } catch (e) {}
  try { trig = ScriptApp.getProjectTriggers().map(function (g) { return String(g.getHandlerFunction()) + ':' + String(g.getEventType()); }); } catch (e) {}
  var props = body.props === true ? liffStatsProps_() : null;   // 只有明確帶 props:true 才讀；沒帶＝回應跟以前一字不差
  var res = { ok: true, at: Utilities.formatDate(new Date(), 'Asia/Taipei', "yyyy-MM-dd'T'HH:mm:ssXXX"), ms: Date.now() - t0, sheets: out, named_ranges: named, triggers: trig };
  if (props) res.props = props;
  return res;
}

/* ══ LINE 打卡快速通道（2026-10-16，~/mala-clock-relay spec v2 §3）══
   Mac mini 每 2 分鐘來讀一次名冊對照與近 48 小時打卡，只拿來「預判」這張卡會不會成功、讓畫面先顯示；
   寫入仍然只有手機直接送的 liff_punch。所以這裡唯讀，而且只給預判用得到的欄位（不給金鑰、裝置碼、座標）。
   金鑰：指令碼屬性 RELAY_KEY（每店一把，只能打這個動作）；沒設或太短＝功能關閉。 */
var RELAY_SNAPSHOT_HOURS = 48;
function relayKey_() {
  try { return String(PropertiesService.getScriptProperties().getProperty('RELAY_KEY') || ''); } catch (e) { return ''; }
}
function relayKeyOk_(given) {
  var want = relayKey_();
  return want.length >= 16 && typeof given === 'string' && given === want;
}
/** LINE 帳號不回原文，回 HMAC-SHA256(RELAY_KEY, line_user_id) 小寫十六進位（審查 P1 #4）：
 *  mini 驗完 id_token 拿到 userId 後用同一把金鑰算一次來比對；mini 的資料庫外洩也拿不到「LINE 帳號↔姓名」對照。 */
function relayUidHash_(uid, key) {
  if (!uid) return '';
  return Utilities.computeHmacSha256Signature(String(uid), key).map(function (b) {
    return ('0' + (b & 255).toString(16)).slice(-2);
  }).join('');
}
function relayIsoNow_() {   // 台北時間 yyyy-MM-ddTHH:mm:ss+08:00（同 nowTaipeiIso；這裡不依賴 程式碼.js）
  return new Date(Date.now() + 8 * 3600000).toISOString().replace(/\.\d+Z$/, '+08:00');
}
function handleRelaySnapshot_(body) {
  if (!relayKeyOk_(body.relay_key)) return { ok: false, error: 'unauthorized' };
  var ss = getSS(), rs = ss.getSheetByName('roster'), key = relayKey_();
  var roster = rs ? readSheetAsObjects(rs).rows.filter(function (r) {
    return r.emp_id !== undefined && r.emp_id !== null && String(r.emp_id).trim() !== '';   // 空白列不回假工號（審查 P1 #3）
  }).map(function (r) {
    return { emp_id: String(r.emp_id), name: String(r.name || ''), active: String(r.active).toLowerCase() === 'true',
             line_uid_h: relayUidHash_(r.line_user_id, key) };
  }) : [];
  var since = Date.now() - RELAY_SNAPSHOT_HOURS * 3600000;
  var events = liffReadEvents_(ss, since - 3600000).rows.filter(function (e) {
    var t = new Date(String(e.ts)).getTime();
    return !isNaN(t) && t >= since;
  }).map(function (e) {
    return { ts: String(e.ts), emp_id: String(e.emp_id), type: String(e.type), status: String(e.status) };
  });
  return { ok: true, now: relayIsoNow_(), roster: roster, events: events };
}

/** {action:'relay_setup', admin_key} → 一次性：產生並設定 RELAY_KEY，回 {ok, relay_key}（2026-10-16，P5）。
 *  給 MacBook 上的 Claude 用管理金鑰一次取回、寫進 Mac mini 的設定檔，免去 Eason 開六個編輯器手動設。
 *  只能用一次：RELAY_KEY 已設（≥16 字）就回 already_set、不回任何金鑰；要換鑰請在編輯器刪掉 RELAY_KEY 再呼叫。
 *  刻意不回 QR_SECRET（審查：mini 有了它就能偽造主管 QR、讓人在店外打卡成功）；mini 遇到 QR 打卡一律不預判，照舊等 Google。 */
function handleRelaySetup_(body) {
  if (!body.admin_key || !checkAdmin(body)) return { ok: false, error: 'unauthorized' };   // 擋 ADMIN_KEY 留空時空字串也過（同 export_tables）
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ok: false, error: 'busy' };
  try {   // 鎖內重讀：兩次同時呼叫只有一次會真的設、另一次 already_set（不然先回的那把是死鑰）
    if (relayKey_().length >= 16) return { ok: false, error: 'already_set' };
    var key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
    PropertiesService.getScriptProperties().setProperty('RELAY_KEY', key);
    return { ok: true, relay_key: key };
  } finally {
    lock.releaseLock();
  }
}

/** {action:'mgr_retire_keys', admin_key, apply?, names?} → 舊值班核定頁停用後，把舊主管鑰匙換成沒人知道的亂碼（2026-11-06 Eason）。
 *  對象：managers 分頁 active＝TRUE、allow_acting 不是 TRUE 的列（營運系統／考勤管理代管那把不動）。
 *  刻意只換 key、不改 active：這些列仍是「誰是值班主管」的來源（Requests.gs 值班主管本人的申請改由上層審），停用會讓他本人的單不往上送。
 *  沒帶 apply＝只列名單（含近 14 天用這個名字核定幾筆），不寫入；apply:true 時一定要帶 names（逐一點名，只換名單上的列）。
 *  回傳只有姓名、列號、筆數，新舊金鑰一律不回。 */
var RETIRE_RECENT_DAYS = 14;
function handleMgrRetireKeys_(body) {
  if (!body.admin_key || !checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  var ss = getSS(), sh = ss.getSheetByName('managers');
  if (!sh) return { ok: false, error: 'managers_sheet_missing' };
  var apply = body.apply === true;
  var names = Array.isArray(body.names) ? body.names.map(function (x) { return String(x).trim(); }) : null;
  if (apply && (!names || !names.length)) return { ok: false, error: 'names_required' };
  var lock = apply ? LockService.getScriptLock() : null;
  if (lock && !lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    var data = readSheetAsObjects(sh), keyCol = data.headers.indexOf('key') + 1;
    if (keyCol < 1) return { ok: false, error: 'no_key_column' };
    var since = new Date(Date.now() - RETIRE_RECENT_DAYS * 86400000 + 8 * 3600000).toISOString().slice(0, 16);
    var apSh = ss.getSheetByName('approved'), used = {};
    (apSh ? readSheetAsObjects(apSh).rows : []).forEach(function (a) {
      var t = String(normCellTs(a.entered_at) || '').slice(0, 16);
      if (t >= since) { var nm = String(a.manager_name || '').trim(); used[nm] = (used[nm] || 0) + 1; }
    });
    var keep = 0, list = [], rotated = [];
    data.rows.forEach(function (r) {
      if (String(r.active).toLowerCase() !== 'true' || !String(r.key || '')) return;
      if (String(r.allow_acting || '').toLowerCase() === 'true') { keep++; return; }
      var nm = String(r.name || '').trim();
      list.push({ row: r.__rowIndex, name: nm, emp_id: String(r.emp_id || ''), recent_approved: used[nm] || 0 });
      if (apply && names.indexOf(nm) >= 0) {
        sh.getRange(r.__rowIndex, keyCol).setValue('retired-' + genKey(40));
        rotated.push(nm);
      }
    });
    if (apply) SpreadsheetApp.flush();
    return { ok: true, apply: apply, acting_rows_kept: keep, candidates: list, rotated: rotated,
             not_found: apply ? names.filter(function (x) { return rotated.indexOf(x) < 0; }) : [] };
  } finally {
    if (lock) lock.releaseLock();
  }
}

var LIFF_HANDLERS = {
  relay_snapshot: handleRelaySnapshot_,   // LINE 打卡快速通道：mini 唯讀副本（2026-10-16）
  relay_setup: handleRelaySetup_,   // 一次性設定 RELAY_KEY（2026-10-16）
  relay_pull: function (b) { return handleRelayPull_(b); },       // G＋備援：mini 拉完整副本（唯讀，RelayG.gs，2026-11-15）
  relay_append: function (b) { return handleRelayAppend_(b); },   // G＋備援：mini 寫好的卡抄到這裡（同單號只寫一次）
  relay_mode: function (b) { return handleRelayMode_(b); },       // G＋備援：切換開關與對帳結果（光復；薪資鎖月用）
  mgr_retire_keys: handleMgrRetireKeys_,   // 舊值班核定頁停用後換掉舊主管鑰匙（2026-11-06）
  mgr_line_binds: handleMgrLineBinds_,
  mgr_line_unbind: handleMgrLineUnbind_,
  mgr_bind_code: handleMgrBindCode_,
  liff_bind: handleLiffBind_,
  liff_clock: handleLiffClockGuarded_,
  liff_whoami: function (body) { return withLineIdentity_(body, handleWhoami); },
  liff_my_recent: function (body) { return withLineIdentity_(body, handleMyRecent); },
  liff_status: handleLiffStatus_,
  liff_punch: handleLiffPunch_,
  export_tables: handleExportTables_,
  sheet_stats: handleSheetStats_,
  rest_rule_set: function (b) { return handleRestRuleSet_(b); },   // Rest.gs（2026-11-01）；包一層，免得檔案載入順序問題
  cap_set: function (b) { return handleCapSet_(b); },   // 單日滿 10 小時系統收卡開關（Cap10.gs，2026-11-14）
  clock: function (b) { return (typeof capClockWrapped_ === 'function') ? capClockWrapped_(b) : handleClock(b); },   // 舊連結也過滿 10 小時檢查
  // 加班請假／忘打卡申請＋主管 QR（Requests.gs）。包一層函式：檔案載入順序不保證 Requests.js 在前
  req_info: function (b) { return handleReqInfo_(b); },
  mgr_pending_approvals: function (b) { return reqPendingApprovalsPlus_(b); },   // 覆蓋 Code.gs 同名動作：多算已核准申請（2026-10-10）
  mgr_day: function (b) { var r = reqMgrDayHome_(b); return (typeof capAnnotateDay_ === 'function') ? capAnnotateDay_(b, r) : r; },   // 2026-11-14 加系統卡標示 cap_sys（Cap10.gs）
  //   ↑ 原本就覆蓋 Code.gs：不算本店支援的人本店主管看不到（2026-10-29，REQ_HOME_EMPS）
  mgr_approve: function (b) { return reqMgrApproveHome_(b); },
  peer_day_digest: function (b) { return handlePeerDayDigest_(b); },   // 本店這天每位同仁的摘要，給 Mac mini 帶去別家只檢查（唯讀，2026-11-15）
  mgr_approve_check: function (b) { return reqMgrApproveCheck_(b); },   // 只檢查不寫入、一次一天多人（2026-11-14 考勤管理好上手）   // 同上：本店主管核不了，管理系統代核照常
  req_submit: function (b) { return handleReqSubmit_(b); },
  req_cancel: function (b) { return handleReqCancel_(b); },
  req_attach: function (b) { return handleReqAttach_(b); },   // 補附證明（2026-10-10）
  mgr_req_pending: function (b) { return handleMgrReqPending_(b); },
  mgr_req_decide: function (b) { return handleMgrReqDecide_(b); },
  mgr_req_decide_batch: function (b) { return handleMgrReqDecideBatch_(b); },
  mgr_req_void: function (b) { return handleMgrReqVoid_(b); },   // 作廢已核准的申請（2026-10-26）
  approve_strict_preview: function (b) { return handleApproveStrictPreview_(b); },   // 核定加嚴只讀試算（2026-11-08）
  bind_revoke: function (b) { return handleBindRevoke_(b); },   // 已核定但缺單的日子打回待核定（2026-11-13）
  final_orphan_scan: function (b) { return handleFinalOrphanScan_(b); },   // 申請已作廢／打回後假別紀錄還在的舊資料：只讀清單，apply 帶 keys 才清（2026-11-14）
  ft8_revoke: function (b) { return handleFt8Revoke_(b); },   // 正職上班日不滿 8 小時的已核定日打回待核定（2026-11-13）
  revoke_partial_list: function (b) { return handleRevokePartialList_(b); },     // 部分失敗記號清單（管理金鑰、只讀，2027-01-02）
  revoke_partial_clear: function (b) { return handleRevokePartialClear_(b); },   // 資訊部處理完手動清記號（管理金鑰）
  mgr_req_proxy: function (b) { return handleMgrReqProxy_(b); },   // 主管代開加班／忘打卡（2026-11-06，超過 7 天、送總監層級審）
  mgr_req_day: function (b) { return handleMgrReqDay_(b); },
  mgr_req_month: function (b) { return handleMgrReqMonth_(b); },   // 申請單彙整列印（2026-11-02，純讀）
  mgr_qr_token: function (b) { return handleMgrQrToken_(b); },
  mgr_device_decision: function (b) { return reqDeviceDecisionLogged_(b); },   // 覆蓋 Code.gs：核准／拒絕成功後記 device_log（2026-11-04 核定紀錄）
};

/**
 * 一次性授權用：讓專案擁有者在 Apps Script 編輯器裡執行這支，
 * 好觸發 UrlFetchApp（連線至外部服務）的授權對話框。
 *
 * 為什麼需要它：Apps Script 是「按需授權」——執行一支用不到外部連線的函式時，
 * 授權畫面不會要求該權限。而本檔其餘函式都以底線結尾（私有慣例），
 * 編輯器的執行下拉選單刻意不顯示它們，擁有者無從選取。
 *
 * 這支只用一個假 token 打一次 LINE 的驗證端點（必定回 400），不寫入任何資料。
 * 授權完成後可以留著，日後換人接手或重建專案時還會用到。
 */
function liffAuthorizeOnce() {
  var res = UrlFetchApp.fetch(LIFF_CONFIG.VERIFY_URL, {
    method: 'post',
    payload: { id_token: 'dummy-for-authorization', client_id: LIFF_CONFIG.CHANNEL_ID },
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  Logger.log('LINE verify 回應 HTTP ' + code + '（400 是正常的，代表連得出去、授權已完成）');
  return code;
}
