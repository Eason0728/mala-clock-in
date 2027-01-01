/**
 * LINE 單一打卡入口的集中服務（2026-10-08，規格 mala-clock-liff/docs/spec.md §2.4）。
 *
 * 只部署在光復後端（薪資也在這裡）。各店的專屬打卡連結（clock*.html?k=）完全不經過這裡，
 * 這支壞掉時同仁仍可用原本的連結打卡。
 *
 * v2（2026-10-08）：打卡改經過這裡（line_quick_clock）以便把結果交給聊天室機器人回覆；第一次使用輸入全名綁定
 * （line_bind_name）；出勤／薪資／假別查詢由 webhook（handleLineWebhook_）在聊天室回覆。v1 的 line_my_stores／
 * line_bind_all／line_my_payslip（貼連結綁定、網頁查詢）已移除。
 * 依賴：Liff.gs 的 verifyLineIdToken_／handleLiffBind_／LIFF_HANDLERS、Payroll.gs 的 payMyPayslipFor_、
 *       Code.gs 的 getSS／readSheetAsObjects。
 * 各店試算表 ID 與後端網址放在 LineHubConfig.gs（變數 LINE_HUB_STORES_CONFIG）——
 * 那支只在部署目錄 ~/mala-gas/mala-clock-in，**不進公開 repo**（同 Code.gs 的 SPREADSHEET_ID 不進 repo 的理由）。
 * 範本見 LineHubConfig.example.gs。
 *
 * 回退：移除 Code.gs 併入 LINE_HUB_HANDLERS 的三行即可，其他功能完全不受影響。
 */

/** 設定檔不存在時只認得光復（本機試算表），其他店一律當「讀不到」。 */
function lineHubStores_() {
  return (typeof LINE_HUB_STORES_CONFIG !== 'undefined' && LINE_HUB_STORES_CONFIG.length)
    ? LINE_HUB_STORES_CONFIG
    : [{ code: '', name: '小辛辣 新竹光復', ss_id: '', api: '' }];
}

/** 讀某店的名冊；讀不到回 null（呼叫端把它列為 unreadable，不讓單一店拖垮整個查詢）。 */
function lineHubRoster_(st) {
  var ss;
  if (st.code === '') ss = getSS();
  else if (st.ss_id) ss = SpreadsheetApp.openById(st.ss_id);
  else return null;
  var sh = ss.getSheetByName('roster');
  return sh ? readSheetAsObjects(sh).rows : null;
}

function lineHubActive_(r) { return String(r.active).toLowerCase() === 'true'; }
/* 離職後查詢（2026-10-09 Eason 定案）：打卡一離職就關；自己的薪資單、打卡紀錄、假別額度離職後 60 天內還能查
   （涵蓋最後一次發薪），超過就關。依名冊 removed_at（主管設離職時寫入）；沒有 removed_at 的舊離職者視為已超過。
   ⚠ 舊的個人薪資連結（Payroll.gs handleMyPayslip）呼叫同一支，兩邊規則一致。 */
var LINE_HUB_LEFT_VIEW_DAYS = 60;
function lineHubCanView_(r) {
  if (lineHubActive_(r)) return true;
  var t = new Date(String(normCellTs(r.removed_at) || '')).getTime();
  return isFinite(t) && t > 0 && Date.now() - t <= LINE_HUB_LEFT_VIEW_DAYS * 86400000;
}

/* ══════════════ v2：全部在 LINE 聊天室完成（spec v2，2026-10-08）══════════════
 * 選單「打卡」→ LIFF 小畫面抓 GPS → line_quick_clock（這裡）→ 結果暫存 →
 * LIFF 代同仁送出「打卡」→ webhook（handleLineWebhook_）取暫存結果用「回覆」送進聊天室（免費）。
 * 不分上班／下班：自動判斷（往回 16 小時＝配對視窗內最後一張算數的卡是上班→這次是下班，反之上班），
 * 距離那張卡不到 CLOCK_LOCK_MIN 分鐘就擋（原本網頁版的 10 分鐘鎖，搬到伺服器端）。 */
var LINE_HUB_ACC_CAP_M = 100;      // 與各店後端 ACCURACY_CREDIT_CAP_M、clock-line-core.js 相同
var LINE_HUB_STASH_SEC = 300;

/** 與 clock-line-core.js 的 pickStore 同一套規則（tests/line-hub-v2.test.js 第一項逐點比對兩邊結果）。 */
function lineHubDistanceM_(lat1, lng1, lat2, lng2) {
  var toRad = Math.PI / 180, R = 6371000;
  var dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad;
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}
function lineHubPickStore_(fix, stores) {
  if (!fix || typeof fix.lat !== 'number' || typeof fix.lng !== 'number' ||
      !isFinite(fix.lat) || !isFinite(fix.lng)) return { status: 'no_fix' };
  var r1 = function (v) { return Math.round(v * 10) / 10; };
  var acc = (typeof fix.accuracy_m === 'number' && isFinite(fix.accuracy_m) && fix.accuracy_m >= 0) ? r1(fix.accuracy_m) : 0;
  var hits = [], nearest = null, nearestD = Infinity, nearestPt = null;
  (stores || []).forEach(function (s) {
    if (typeof s.lat !== 'number') return;
    var d = lineHubDistanceM_(fix.lat, fix.lng, s.lat, s.lng);
    var ok = Math.max(0, r1(r1(d) - Math.min(acc, LINE_HUB_ACC_CAP_M))) <= s.radius_m, pt = null;   // 相減後再取到 0.1（B20，同 Code.gs handleClock）
    // 額外打卡點（2026-12-03）：每個點同一條算式，任一點過＝這家店過（同一家店只算一次）；距離取最近那個點
    lineHubExtraPoints_(s).forEach(function (p) {
      var dp = lineHubDistanceM_(fix.lat, fix.lng, p.lat, p.lng);
      if (Math.max(0, r1(r1(dp) - Math.min(acc, LINE_HUB_ACC_CAP_M))) <= p.radius_m) ok = true;
      if (dp < d) { d = dp; pt = p; }
    });
    if (d < nearestD) { nearestD = d; nearest = s; nearestPt = pt; }
    if (ok) hits.push({ store: s, d: d, pt: pt });
  });
  var res;
  if (hits.length === 1) {
    res = { status: 'ok', store: hits[0].store, distance_m: Math.round(hits[0].d * 10) / 10 };
    if (hits[0].pt) res.point = hits[0].pt;   // 最近的是額外點才帶；沒有額外點＝回傳跟以前一模一樣
    return res;
  }
  if (hits.length > 1) return { status: 'ambiguous', candidates: hits.map(function (h) { return h.store.code; }) };
  res = { status: 'none', nearest: nearest, distance_m: nearest ? Math.round(nearestD) : null };
  if (nearestPt) res.nearest_point = nearestPt;
  return res;
}
/** 額外打卡點：店家表（LineHubConfig.js）某家的 extra_points 裡格式正確的點；壞掉的點略過、原點照常；radius_m 沒寫＝那家店的半徑。
 *  與 Code.gs clockExtraPoints_、clock-line-core.js extraPoints、快速通道 predict.js 同一套檢查。 */
function lineHubExtraPoints_(s) {
  var list = s && Array.isArray(s.extra_points) ? s.extra_points : [], out = [];
  list.forEach(function (p) {
    if (!p || typeof p !== 'object') return;
    if (typeof p.lat !== 'number' || typeof p.lng !== 'number' || !isFinite(p.lat) || !isFinite(p.lng)) return;
    if (Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return;
    var r = p.radius_m === undefined ? s.radius_m : p.radius_m;   // 沒寫才用店家半徑；null 算壞掉（同後端）
    if (typeof r !== 'number' || !isFinite(r) || r <= 0 || r > 200) return;   // 半徑上限 200 公尺（同後端）
    out.push({ name: typeof p.name === 'string' ? p.name : '', lat: p.lat, lng: p.lng, radius_m: r });
  });
  return out;
}

/** 失敗畫面的「最近的店」：名稱用店名，地圖座標用最近那個點（沒有額外點＝店家原點，跟以前一樣）。 */
function lineHubMapPt_(st, pt) {
  var m = pt || st;
  return { name: st.name, lat: m.lat, lng: m.lng, radius_m: m.radius_m };
}

/** 姓名比對：去掉所有空白（半形、全形）。 */
function lineHubNormName_(s) { return String(s || '').replace(/[\s\u3000]/g, ''); }

/** 呼叫某家店自己的 handler（光復本機直接呼叫，其他店伺服器對伺服器）；失敗回 null。 */
function lineHubCallStore_(st, payload) {
  try {
    if (st.code === '') return LIFF_HANDLERS[payload.action](payload);
    return JSON.parse(UrlFetchApp.fetch(st.api, { method: 'post', contentType: 'text/plain', payload: JSON.stringify(payload),
                                                  muteHttpExceptions: true, followRedirects: true }).getContentText());
  } catch (e) { return null; }
}

/**
 * {action:'line_bind_name', id_token, name, lat, lng, accuracy}（Eason 2026-10-08：第一次使用輸入全名，不給連結或啟用碼）
 * 防代綁三道：①手機定位必須在「名冊上有這個名字」的那家店範圍內 ②只能綁還沒被綁的名字
 *             ③綁定寫進那家店的 liff_bind_log（type=bind_name），值班核定頁看得到、可解除。
 */
/* 綁定碼檢查：開關沒開回 null（照舊）。開了要帶對的碼，否則回錯誤內容給前端顯示。 */
function lineHubBindCodeDeny_(rosterKey, body) {
  if (PropertiesService.getScriptProperties().getProperty('LINE_BIND_CODE_ON') !== '1') return null;
  var code = String(body.bind_code == null ? '' : body.bind_code).trim();
  if (!code) return { ok: false, error: 'bind_code_required', message: '第一次綁定需要綁定碼，請向店長索取後輸入。' };
  if (!lineBindCodeOk_(rosterKey, code)) return { ok: false, error: 'bind_code_wrong', message: '綁定碼不對或已過期，請向店長重新索取。' };
  return null;
}

function handleLineBindName_(body) {
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  if (lineHubThrottled_('bind', userId, 5, 600)) {
    return { ok: false, error: 'too_many', message: '嘗試太多次了，請 10 分鐘後再試；名字確定沒錯還是不行，請找主管。' };
  }
  var want = lineHubNormName_(body.name);
  if (!want) return { ok: false, error: 'empty_name', message: '請輸入你的全名' };
  var pick = lineHubPickStore_({ lat: Number(body.lat), lng: Number(body.lng),
    accuracy_m: body.accuracy === null || body.accuracy === undefined || body.accuracy === '' ? undefined : Number(body.accuracy) }, lineHubStores_());
  if (pick.status !== 'ok') {
    return { ok: false, error: 'not_at_store', message: pick.status === 'ambiguous'
      ? '定位不夠準，分不出你在哪一家店。請開啟「精確位置」與 Wi‑Fi 後再試。'
      : '綁定要人在店裡：請到你上班的店再試一次（目前定位不在任何打卡地點範圍內）。' };
  }
  var st = pick.store, rows;
  try { rows = lineHubSheetRows_(lineHubSS_(st), 'roster'); } catch (e) { return { ok: false, error: 'unreachable', message: '「' + st.name + '」的系統暫時連不上，請稍後再試。' }; }
  var hit = rows.filter(function (r) { return lineHubActive_(r) && lineHubNormName_(r.name) === want; });
  if (!hit.length) return lineHubBindElsewhere_(userId, body, st, want);
  if (hit.length > 1) return { ok: false, error: 'name_conflict', message: '「' + st.name + '」有兩位同名同仁，請找主管協助綁定。' };
  var row = hit[0];
  if (row.line_user_id && String(row.line_user_id) === String(userId)) return { ok: true, already: true, store_name: st.name, name: String(row.name) };
  if (row.line_user_id) return { ok: false, error: 'name_taken', message: '「' + String(row.name) + '」已經綁定別的 LINE 帳號。如果那不是你，請立刻告知主管到管理系統「考勤管理 → 員工名冊」的 LINE 綁定紀錄解除。' };
  // 禁止跨品牌（2026-11-06）：這個 LINE 已經在另一個品牌的門市綁定，就不能再綁這家店——這家店名冊剛好有同名、
  // 還沒綁的列也一樣（2026-11-11 B11；原本只在「名冊沒有這個名字」時才檢查品牌）。央廚、總部兩邊都可以。
  var mineBound = lineHubMine_(userId);
  var crossed = lineHubCrossedBound_(mineBound, st);
  if (crossed) {
    return { ok: false, error: 'cross_brand', message: '你是' + LINE_HUB_BRAND_NAME[lineHubBrand_(crossed.st)] + '的同仁，不能在「' + st.name + '」打卡（小辛辣與墨竹亭不能互相支援打卡）；有問題請找店長。' };
  }
  // via：伺服器自己判斷（不信前端，v2 審查 N2）——這個 LINE 在別家店已綁定同名＝跨店（auto），否則＝輸入全名（name）
  var sameNameElsewhere = mineBound.some(function (m) { return lineHubNormName_(m.row.name) === want; });
  var codeDeny = lineHubBindCodeDeny_(row.key, body); if (codeDeny) return codeDeny;   // 開關開著時一律要碼：別店同名已綁不代表是同一個人（2026-11-10 夜間 QA）
  var j = lineHubCallStore_(st, { action: 'liff_bind', id_token: body.id_token, key: String(row.key), via: sameNameElsewhere ? 'auto' : 'name' });
  if (!j || !j.ok) {
    var m = { line_account_in_use: '你的 LINE 帳號已經綁定這家店的另一位同仁，請找主管處理。' }[j && j.error];
    return { ok: false, error: (j && j.error) || 'unreachable', message: m || '綁定沒有成功，請稍後再試；一直不行請告知主管。' };
  }
  lineHubForget_(userId);   // 剛綁好：機器人那邊記的「綁了哪幾家」要重查
  return { ok: true, store_name: st.name, name: String(row.name) };
}

/**
 * 跨單位第一次打卡（2026-11-06 Eason：「已經在原店打卡名冊有資料的同仁，去到不同單位時都可以直接打卡，不需要再另外建檔」）。
 * 人所在那家店（B）的名冊沒有這個名字時走這裡：
 *   ①這個 LINE 已在別家店綁成同名、在職（一家或多家都可以，2026-11-11 B10 Eason 定：每一家新店的第一次都自動加入）
 *     → 身分已由 LINE 證明，直接請管理系統（7A）把他加進 B 店並綁定。來源店的挑法見 lineHubSupportSource_。
 *     在別家綁的名字不一致 → 擋下（name_conflict），請找主管。
 *   ②這個 LINE 還沒綁過 → 查各店名冊：全公司恰好一位在職、還沒綁 LINE 的同名同仁 → 先回 confirm_home 請本人確認
 *     「你是○○的某某嗎」，確認後綁到原單位那一列（原單位綁定紀錄 bind_name，值班核定頁看得到、可解除），再走 7A 加進 B 店。
 *     2026-11-11（B12，Eason 定）：這條路照舊不擋，但原單位的綁定紀錄寫明「在哪一家店綁的」，並私訊原單位值班主管。
 *   同名兩位以上、已被別的 LINE 綁、跨品牌（小辛辣↔墨竹亭）、各店都沒有 → 擋下，請找主管。有任何一家名冊讀不到 → 請稍後再試。
 */
function lineHubBindElsewhere_(userId, body, st, want) {
  var typed = String(body.name).trim();
  var notFound = { ok: false, error: 'name_not_found', store_name: st.name,
    message: '公司各單位的打卡名冊都沒有「' + typed + '」。請確認是全名、沒有錯字；名字沒錯請店長或主管到管理系統的「同仁名單」幫你建檔。' };
  var home = null, viaLine = false;
  var UNREACH = { ok: false, error: 'unreachable', message: '有單位的系統暫時連不上，請稍後再試。' };
  var mineInfo = {};
  var boundElse = lineHubMine_(userId, mineInfo).filter(function (m) { return m.st.code !== st.code; });
  var mine = boundElse.filter(function (m) { return lineHubNormName_(m.row.name) === want; });
  // 2026-11-11（B28）：有任何一家名冊讀不到，就不下「綁了哪幾家」「全公司恰好一位」的結論，請同仁稍後再試。
  if (mineInfo.unreadable) return UNREACH;
  // 禁止跨品牌（2026-11-12 串接驗收 A3，#106）：已綁兩家以上（例：光復＋央廚）的小辛辣同仁到墨竹亭，
  // 不論名字對不對得上都先擋、講清楚原因；原本先回 name_conflict「請找主管協助加入」會誤導主管把他加進墨竹亭。
  // 品牌追到原單位（B10 的 lineHubCrossedBound_），借道央廚也擋。
  var crossedAny = lineHubCrossedBound_(boundElse, st);
  if (crossedAny) {
    return { ok: false, error: 'cross_brand', message: '你是' + LINE_HUB_BRAND_NAME[lineHubRowBrand_(crossedAny, boundElse)] + '的同仁，不能在「' + st.name + '」打卡（小辛辣與墨竹亭不能互相支援打卡）；有問題請找店長。' };
  }
  if (mine.length) {
    // 2026-11-11（B10，Eason 定）：已在別家綁定同名，一家或多家都照樣自動加入；綁的名字不一致才擋。
    if (mine.length !== boundElse.length) {
      return { ok: false, error: 'name_conflict', message: '你的 LINE 在不同單位綁定的名字不一樣，請找主管協助加入「' + st.name + '」。' };
    }
    var crossedElse = lineHubCrossedBound_(mine, st);
    if (crossedElse) {
      return { ok: false, error: 'cross_brand', message: '你是' + LINE_HUB_BRAND_NAME[lineHubBrand_(crossedElse.st)] + '的同仁，不能在「' + st.name + '」打卡（小辛辣與墨竹亭不能互相支援打卡）；有問題請找店長。' };
    }
    home = lineHubSupportSource_(mine);
    if (!home) return UNREACH;
    viaLine = true;
  } else {
    var found = [], unreadable = false;
    lineHubStores_().forEach(function (s) {
      if (s.code === st.code) return;
      var rows;
      try { rows = lineHubRoster_(s) || []; } catch (e) { unreadable = true; return; }   // 開不起來＝讀不到；沒有名冊分頁＝沒有人
      rows.forEach(function (r) { if (lineHubActive_(r) && lineHubNormName_(r.name) === want) found.push({ st: s, row: r }); });
    });
    if (found.length > 1) return { ok: false, error: 'name_conflict', message: '公司有兩位以上叫「' + typed + '」的同仁，請找主管協助綁定。' };
    if (unreadable) return UNREACH;
    if (!found.length) return notFound;
    home = found[0];
    if (home.row.line_user_id && String(home.row.line_user_id) !== String(userId)) {
      return { ok: false, error: 'name_taken', message: '「' + String(home.row.name) + '」已經綁定別的 LINE 帳號。如果那不是你，請立刻告知主管解除。' };
    }
    viaLine = !!home.row.line_user_id;
  }
  var homeBrand = lineHubRowBrand_(home, lineHubMine_(userId)), stBrand = lineHubBrand_(st);
  if (homeBrand && stBrand && homeBrand !== stBrand) {
    return { ok: false, error: 'cross_brand', message: '你是' + LINE_HUB_BRAND_NAME[homeBrand] + '的同仁，不能在「' + st.name + '」打卡（小辛辣與墨竹亭不能互相支援打卡）；有問題請找店長。' };
  }
  if (!viaLine) {
    var homeDeny = lineHubBindCodeDeny_(home.row.key, body);
    if (homeDeny) return homeDeny;
    var token = String(home.st.code) + '|' + String(home.row.emp_id);
    if (String(body.confirm_home || '') !== token) {
      return { ok: false, error: 'confirm_home', confirm: token, home_store_name: home.st.name, store_name: st.name, name: String(home.row.name) };
    }
    var j = lineHubCallStore_(home.st, { action: 'liff_bind', id_token: body.id_token, key: String(home.row.key), via: 'name', via_store: String(st.name) });
    if (!j || !j.ok) {
      var m = { line_account_in_use: '你的 LINE 帳號已經綁定「' + home.st.name + '」的另一位同仁，請找主管處理。' }[j && j.error];
      return { ok: false, error: (j && j.error) || 'unreachable', message: m || '綁定沒有成功，請稍後再試；一直不行請告知主管。' };
    }
    lineHubForget_(userId);
    if (!j.already) lineHubBindAwayNotify_(home, st, userId);   // 送不出去不影響綁定
  }
  var ss;
  try { ss = lineHubSS_(st); } catch (e) { ss = null; }
  if (ss && lineHubAutoSupport_(userId, st, { st: home.st, row: home.row }, body, ss)) {
    return { ok: true, store_name: st.name, name: String(home.row.name), first_support: true, home_store_name: home.st.name };
  }
  return { ok: false, error: 'support_failed', home_bound: !viaLine, message: (viaLine ? '' : '已綁定你在「' + home.st.name + '」的打卡帳號，')
    + '加入「' + st.name + '」名冊這一步沒有完成，請稍等幾秒再按一次「是我，加入並打卡」；再按還是不行，請找店長或主管協助。' };
}

/** 2026-11-11（B12）：同仁的 LINE 在「別家店」被綁到原單位那一列之後，私訊原單位的值班主管，不是本人可以馬上解除。
 *  管道＝打卡機器人原本就有的權杖（LINE_HUB_BOT_TOKEN），不需要新金鑰；值班主管是誰照申請單那套（reqLocalDutyMgrs_：
 *  managers 分頁在職、不是營運系統鑰匙列，用工號或姓名對到名冊），只送給名冊上有綁 LINE 的那幾位（最多 5 位），不送給剛綁定的那支 LINE。
 *  任何一步失敗都只是少一則通知：不拋例外、不影響綁定。回傳送出幾則。 */
function lineHubBindAwayNotify_(home, st, binderUid) {
  try {
    var token = (typeof LINE_HUB_BOT_TOKEN !== 'undefined') ? LINE_HUB_BOT_TOKEN : '';
    if (!token || typeof reqLocalDutyMgrs_ !== 'function') return 0;
    var ss = lineHubSS_(home.st), duty = reqLocalDutyMgrs_(ss).emps, uids = {};
    lineHubSheetRows_(ss, 'roster').forEach(function (r) {
      var uid = String(r.line_user_id || '');
      if (lineHubActive_(r) && uid && uid !== String(binderUid) && duty[String(r.emp_id)]) uids[uid] = true;
    });
    var text = '【LINE 綁定提醒】\n「' + home.st.name + '」' + String(home.row.name) + '（' + String(home.row.emp_id) + '）的 LINE 剛在「' + st.name + '」被綁定。\n'
      + '如果不是本人，請立刻到管理系統「考勤管理 → 員工名冊」的 LINE 綁定紀錄按「解除」。';
    var n = 0;
    Object.keys(uids).slice(0, 5).forEach(function (uid) {
      try {
        var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', { method: 'post', contentType: 'application/json',
          muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token },
          payload: JSON.stringify({ to: uid, messages: [{ type: 'text', text: text.slice(0, 4900) }] }) });
        if (res.getResponseCode() === 200) n++;
      } catch (e) { /* 少一則通知，綁定紀錄上仍看得到 */ }
    });
    return n;
  } catch (e) { return 0; }
}

/** 上／下班自動判斷用的「最後一張算數的卡」：與 lastCountedEvent 同規則（排除 rejected_*），但回看
 *  配對視窗 MONTHLY_PAIR_WINDOW_HOURS（16）小時。用交替防呆的 12 小時會把
 *  10:30 上、22:45 下這種超過 12 小時的長班，下班卡記成上班（v2 審查 #3）。超過 16 小時的上班卡本來就配不成一段，
 *  視為忘打下班，這次記上班。 */
function lineHubLastCounted_(eventRows, empId) {
  // 執行時才取值：Apps Script 檔案載入順序不保證 程式碼.js 在前（v2 審查 N3）
  var lookbackH = (typeof MONTHLY_PAIR_WINDOW_HOURS !== 'undefined') ? MONTHLY_PAIR_WINDOW_HOURS : 16;
  var cutoff = Date.now() - lookbackH * 3600000, last = null;
  eventRows.forEach(function (e) {
    if (String(e.emp_id) !== String(empId) || String(e.status).indexOf('rejected_') === 0) return;
    var t = new Date(String(e.ts)).getTime();
    if (isNaN(t) || t < cutoff) return;
    if (!last || t >= last.ms) last = { ts: String(e.ts), type: String(e.type), ms: t };
  });
  return last;
}

/** 簡單節流：同一個 LINE 帳號在固定時間窗（windowSec 秒，依時間切格）內最多 max 次（CacheService，鍵 lht:<kind>:<uid>:<格>）。
 *  2026-11-03 對抗驗證 #3：原本每次計數都重設 TTL，綁定打錯 5 次後每 8 分鐘再試一次就一直鎖著（訊息卻說 10 分鐘後再試）；
 *  改成與 Liff.gs liffThrottled_ 同樣的固定窗，最晚 windowSec 秒後一定解開。 */
function lineHubThrottled_(kind, userId, max, windowSec) {
  var c = CacheService.getScriptCache(), k = 'lht:' + kind + ':' + userId + ':' + Math.floor(Date.now() / (windowSec * 1000));
  var n = parseInt(c.get(k) || '0', 10) + 1;
  c.put(k, String(n), windowSec + 5);
  return n > max;
}

function lineHubSS_(st) { return st.code === '' ? getSS() : SpreadsheetApp.openById(st.ss_id); }
function lineHubSheetRows_(ss, name) {
  var sh = ss.getSheetByName(name);
  return sh ? readSheetAsObjects(sh).rows : [];
}
function lineHubHm_(ts) { return String(ts || '').slice(11, 16); }

/** 暫存「這個 LINE 帳號剛才的打卡結果」，給 webhook 回覆用。 */
function lineHubStash_(userId, obj) {
  CacheService.getScriptCache().put('lhq:' + userId, JSON.stringify(obj), LINE_HUB_STASH_SEC);
}
function lineHubTakeStash_(userId) {
  var c = CacheService.getScriptCache(), k = 'lhq:' + userId, v = c.get(k);
  if (!v) return null;
  c.remove(k);
  try { return JSON.parse(v); } catch (e) { return null; }
}

/* 打卡成功問候語：字句與挑法搬到 Liff.gs（LIFF_GREETINGS／liffGreeting_），五家店的 liff_punch 與這裡共用，
   同一筆打卡（同一個 ts）在打卡畫面與聊天室卡片一定是同一句。 */
function lineHubGreeting_(type, ts) { return liffGreeting_(type, ts); }

/** 打卡結果 → 聊天室文字。r：{ok, type, ts, store_name, reason, hint, note} */
function lineHubPunchText_(r) {
  var label = r.type === 'out' ? '下班' : (r.type === 'in' ? '上班' : '');
  if (r.ok) {
    return '✅ ' + label + '打卡成功 ' + lineHubHm_(r.ts) + '\n地點：' + r.store_name + (r.note ? '\n' + r.note : '')
      + (r.missed ? '\n\n⚠️ ' + r.missed : '') + (r.greeting ? '\n\n' + r.greeting : '') + (r.annual_note ? '\n\n' + r.annual_note : '');
  }
  return '❌ ' + (label ? label : '') + '打卡失敗\n原因：' + r.reason + (r.hint ? '\n怎麼辦：' + r.hint : '');
}

/**
 * {action:'line_quick_clock', id_token, lat, lng, accuracy} → {ok, result:{ok,type,ts,store_name,reason,hint,note}, text}
 * 挑店 → 讀那家店的名冊與打卡紀錄決定上／下班與 10 分鐘鎖 → 伺服器對伺服器打那家店的 liff_clock → 暫存結果。
 */
function handleLineQuickClock_(body) {
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  var res = lineHubQuickClockFor_(userId, body);
  // 問候語在這裡抽一次存進結果：小畫面顯示的 text 與 webhook 回覆用同一份暫存，兩邊才會是同一句
  if (res && res.ok) res.greeting = lineHubGreeting_(res.type, res.ts);
  lineHubStash_(userId, res);
  return { ok: true, result: res, text: lineHubPunchText_(res) };
}

/**
 * 共用：依定位挑店、找出這個 LINE 在那家店的名冊列與打卡紀錄。
 * 回傳 {fail: <打卡結果物件>} 或 {fix, st, ss, me, events}。
 */
function lineHubResolve_(userId, body, opts) {
  var fix = { lat: Number(body.lat), lng: Number(body.lng),
              accuracy_m: body.accuracy === null || body.accuracy === undefined || body.accuracy === '' ? undefined : Number(body.accuracy) };
  var pick = lineHubPickStore_(fix, lineHubStores_());
  if (pick.status === 'no_fix') return { fail: { ok: false, code: 'no_fix', reason: '抓不到手機定位', hint: '請允許 LINE 使用定位後再試一次' } };
  if (pick.status === 'ambiguous') return { fail: { ok: false, code: 'ambiguous', reason: '定位不夠準，分不出你在哪一家店', hint: '請開啟手機的「精確位置」與 Wi‑Fi 後再試一次' } };
  if (pick.status === 'none') {
    return { fail: { ok: false, code: 'out_of_range',
      reason: '你不在任何打卡地點範圍內（最近的是' + (pick.nearest ? pick.nearest.name : '—') + '，約 ' + pick.distance_m + ' 公尺）',
      hint: '人在店裡的話，請開啟「精確位置」與 Wi‑Fi 後再試一次',
      nearest: pick.nearest ? lineHubMapPt_(pick.nearest, pick.nearest_point) : null } };
  }
  var st = pick.store, ss;
  try { ss = lineHubSS_(st); } catch (e) { return { fail: { ok: false, store_name: st.name, reason: '「' + st.name + '」的系統暫時連不上', hint: '請稍後再試；一直不行請告知主管' } }; }
  var me = lineHubSheetRows_(ss, 'roster').filter(function (r) {
    return lineHubActive_(r) && r.line_user_id && String(r.line_user_id) === String(userId);
  })[0];
  if (!me) {
    // 跨店：這個 LINE 在別家店已綁定、名字唯一，這家店名冊有同名且還沒被綁的在職同仁 → 帶出名字請本人確認
    // （v2 審查 #7：不靜默自動綁，避免同名不同人時直接替別人記一張卡）
    var names = {};
    var boundAt = lineHubMine_(userId);
    // 禁止跨品牌（2026-11-06）：已經在另一個品牌的門市綁定的人，這家店不出綁定畫面、也不自動加入，
    // 不管這家店名冊有沒有同名的列（2026-11-11 B11）。央廚、總部兩邊都可以。
    var otherBrand = lineHubCrossedBound_(boundAt, st);
    if (otherBrand) {
      return { fail: { ok: false, code: 'cross_brand', store_name: st.name,
               reason: '你是' + LINE_HUB_BRAND_NAME[lineHubBrand_(otherBrand.st)] + '的同仁，不能在「' + st.name + '」打卡',
               hint: '小辛辣與墨竹亭不能互相支援打卡；有問題請找店長' } };
    }
    boundAt.forEach(function (m) { names[lineHubNormName_(m.row.name)] = String(m.row.name); });
    var nameKeys = Object.keys(names), suggest = '', src = null;
    if (nameKeys.length === 1) {
      var cand = lineHubSheetRows_(ss, 'roster').filter(function (r) {
        return lineHubActive_(r) && lineHubNormName_(r.name) === nameKeys[0];
      });
      if (cand.length === 1 && !cand[0].line_user_id) suggest = names[nameKeys[0]];
      // 7A（spec §4.4）：這家店名冊完全沒有這個名字、這個 LINE 已在別家綁定同名（一家或多家，2026-11-11 B10）
      // → 請管理系統（mini）把關後自動加入。跨品牌已在上面擋掉；來源店的挑法見 lineHubSupportSource_（有名冊讀不到就不挑）。
      var mineInfo = {};
      var mine = lineHubMine_(userId, mineInfo).filter(function (m) { return m.st.code !== st.code; });
      src = (cand.length === 0 && mine.length && !mineInfo.unreadable) ? lineHubSupportSource_(mine) : null;
      if (src && opts && opts.autoSupport) {
        var auto = lineHubAutoSupport_(userId, st, src, body, ss);
        if (auto) {
          var me2 = lineHubSheetRows_(ss, 'roster').filter(function (r) {
            return lineHubActive_(r) && r.line_user_id && String(r.line_user_id) === String(userId);
          })[0];
          if (me2) return { fix: fix, st: st, ss: ss, me: me2, events: liffEvents_(ss, liffStatusSince_()), first_support: true, pt: pick.point };
        }
      }
    }
    // 2026-11-06：已在別家綁定、這家店名冊沒有這個名字 → 綁定框帶出名字與原單位，本人按一下就加入（line_bind_name → lineHubBindElsewhere_）
    var supportFrom = '';
    if (!suggest && src) { suggest = names[nameKeys[0]]; supportFrom = src.st.name; }
    return { fail: { ok: false, code: 'not_bound', store_name: st.name, suggest_name: suggest, support_from: supportFrom,
             reason: '你的 LINE 帳號還沒有綁定「' + st.name + '」',
             hint: '請在打卡畫面輸入你的全名完成綁定；名冊上沒有你請主管把你加進去' } };
  }
  var events = liffEvents_(ss, liffStatusSince_());   // 只讀今天＋前 12 小時（2026-10-12）
  return { fix: fix, st: st, ss: ss, me: me, events: events, pt: pick.point };   // pt：挑到的是額外打卡點才有值（地圖圈用），否則 undefined
}

/* ── 7A 首次跨店自動加入（spec §4.4 v2）──
 * 光復只持有 STAFF_HUB_URL（mini 的 auto-support 完整網址）與 STAFF_HUB_KEY（HUB_SVC_KEY）；任何一家店的 svc 金鑰都不在這裡。
 * 兩個屬性有任一個沒設＝整段跳過，行為與沒有這個功能時完全相同。 */
var LINE_HUB_STAFF_CODE_MAP = { '': 'gf', mztjs: 'mztjs', mztgf: 'mztgf', mztlzl: 'mztlzl', mztmc: 'mztmc', mztrg: 'mztrg', mztwx: 'mztwx', hq: 'hq', cf: 'cf' };

/* ── 品牌（2026-11-06 Eason：禁止跨品牌打卡）──
 * 照薪資門市表的品牌欄（brand：sxl／mzt；用打卡試算表 ID 對 clock_ss_id 找那一列）；
 * 讀不到門市表或沒填品牌就用店代碼判斷（光復＝sxl、mzt 開頭＝mzt）。
 * 央廚、總部（LINE_HUB_BRAND_FREE）兩邊都可以：不屬於任何品牌、不擋。 */
var LINE_HUB_BRAND_FREE = { cf: true, hq: true };
var LINE_HUB_BRAND_NAME = { sxl: '小辛辣', mzt: '墨竹亭' };
function lineHubBrand_(st) {
  var code = String(st && st.code || '');
  if (LINE_HUB_BRAND_FREE[code]) return '';
  var b = '';
  try {
    if (typeof payStoreList === 'function') {
      var sid = code === '' ? getSS().getId() : String(st.ss_id || '');
      var row = payStoreList().filter(function (x) { return sid && String(x.clock_ss_id || '') === sid; })[0];
      if (!row && code === '') row = payStoreList().filter(function (x) { return String(x.code) === 'SSLGF'; })[0];   // 光復列的 clock_ss_id 可能留空（同一份試算表）
      b = row ? String(row.brand || '').trim().toLowerCase() : '';
    }
  } catch (e) { b = ''; }
  if (b !== 'sxl' && b !== 'mzt') b = code === '' ? 'sxl' : /^mzt/.test(code) ? 'mzt' : '';
  return b;
}
/** 兩家店是不同品牌（都知道品牌、而且不一樣）→ true；有一邊是央廚／總部或品牌不明 → false（不擋）。 */
function lineHubCrossBrand_(a, b) {
  var x = lineHubBrand_(a), y = lineHubBrand_(b);
  return !!x && !!y && x !== y;
}

/** 這個 LINE 已綁定的各列（mine）裡，有沒有一列的品牌跟 st 這家店不同 → 回那一列（沒有回 null）。
 *  2026-11-11（B10）：每一列的品牌追到原單位（lineHubRowBrand_）：總部同仁支援過墨竹亭照樣能去小辛辣，小辛辣同仁借道央廚也進不了墨竹亭。 */
function lineHubCrossedBound_(mine, st) {
  var target = lineHubBrand_(st);
  if (!target) return null;
  return (mine || []).filter(function (m) {
    var b = m.st.code !== st.code ? lineHubRowBrand_(m, mine) : '';
    return !!b && b !== target;
  })[0] || null;
}
/** 這一列代表的人是哪個品牌（'' ＝央廚／總部的人，兩邊都可以）。獨立審查補（B10）：
 *  一路追到原單位——支援列（src_store 有值）看它是從哪一家來的；來源是央廚／總部時，再看這個人在央廚／總部那一列又是從哪來的。
 *  否則小辛辣同仁先到央廚支援（央廚那列 src_store＝gf），之後就能借央廚的身分進墨竹亭。
 *  原單位列（src_store 空白）＝那家店本身的品牌。來源代碼認不得 → 照這家店的品牌算（保守）。 */
function lineHubRowBrand_(m, mine, depth) {
  var src = String(m && m.row && m.row.src_store || '').trim();
  if (!src) return lineHubBrand_(m.st);
  var code = null;
  Object.keys(LINE_HUB_STAFF_CODE_MAP).forEach(function (k) { if (LINE_HUB_STAFF_CODE_MAP[k] === src) code = k; });
  var st = code === null ? null : lineHubStores_().filter(function (x) { return String(x.code) === code; })[0];
  if (!st) return lineHubBrand_(m.st);
  if (!LINE_HUB_BRAND_FREE[code]) return lineHubBrand_(st);
  if ((depth || 0) >= 3) return '';
  var up = (mine || []).filter(function (x) { return String(x.st.code) === code; })[0];
  return up ? lineHubRowBrand_(up, mine, (depth || 0) + 1) : '';
}

/** 已在別家綁定兩家以上時，挑哪一家當「來源店」（告訴管理系統「他是哪一家的誰」，也是畫面上「你在○○已綁定」的那一家）。
 *  2026-11-11（B10）規則，照順序比，結果固定（同一個人每次都挑到同一家）：
 *    ① 原單位優先：名冊 src_store 空白的列（不是自動加入建的支援列）。支援列可能先被收掉，原單位最能代表這個人；
 *       新店那一列記的來源也就一路指回原單位。
 *    ② 最早綁 LINE 的（line_bound_at；沒填的排後面）。
 *    ③ 店家清單（LINE_HUB_STORES_CONFIG）的順序。
 *  只綁一家就直接用那一家。要即時重讀各家名冊；有一家讀不到回 null（呼叫端請同仁稍後再試，不亂挑）。 */
function lineHubSupportSource_(mine) {
  if (!mine || !mine.length) return null;
  if (mine.length === 1) return mine[0];
  var order = lineHubStores_().map(function (s) { return String(s.code); }), list = [];
  for (var i = 0; i < mine.length; i++) {
    var rows;
    try { rows = lineHubRoster_(mine[i].st); } catch (e) { return null; }
    if (!rows) return null;
    var row = rows.filter(function (r) { return String(r.emp_id) === String(mine[i].row.emp_id); })[0];
    if (!row) return null;
    list.push({ st: mine[i].st, row: row, support: String(row.src_store || '').trim() ? 1 : 0,
                at: String(normCellTs(row.line_bound_at) || '') || '9999', idx: order.indexOf(String(mine[i].st.code)) });
  }
  list.sort(function (a, b) {
    return (a.support - b.support) || (a.at === b.at ? 0 : (a.at < b.at ? -1 : 1)) || (a.idx - b.idx);
  });
  return { st: list[0].st, row: list[0].row };
}

/** op_id 照契約：hub:<store_code>:<sha256(userId) 前 12 碼>:<台北日期 yyyyMMdd> */
function lineHubSupportOpId_(storeCode, userId) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(userId), Utilities.Charset.UTF_8);
  var hex = bytes.map(function (b) { return ('0' + ((b < 0 ? b + 256 : b) & 255).toString(16)).slice(-2); }).join('');
  return 'hub:' + storeCode + ':' + hex.slice(0, 12) + ':' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd');
}

/** 通過 mini 把關並完成綁定才回 true；任何一步不成立回 false（呼叫端照原本「名冊上沒有你」處理）。 */
function lineHubAutoSupport_(userId, st, home, body, ss) {
  var url, key;
  try {
    var props = PropertiesService.getScriptProperties();
    url = props.getProperty('STAFF_HUB_URL'); key = props.getProperty('STAFF_HUB_KEY');
  } catch (e) { return false; }
  if (!url || !key) return false;   // 沒設＝整段跳過，行為與沒有這個功能時完全相同
  var storeCode = LINE_HUB_STAFF_CODE_MAP[String(st.code)], srcStore = LINE_HUB_STAFF_CODE_MAP[String(home.st.code)];
  if (storeCode === undefined || srcStore === undefined || !String(home.row.emp_id || '')) return false;
  // G10：不採用 lineHubMine_ 的快取——即時重讀來源列，確認仍在職且仍綁同一個 LINE
  var homeRows;
  try { homeRows = lineHubRoster_(home.st); } catch (e) { return false; }
  var homeNow = (homeRows || []).filter(function (r) { return String(r.emp_id) === String(home.row.emp_id); })[0];
  if (!homeNow || !lineHubActive_(homeNow) || String(homeNow.line_user_id || '') !== String(userId)) return false;
  // #27：B 店名冊「全部」列（含離職）只要有任何一列已綁這個 LINE 就不自動加（被移除過的人不能繞回來）
  var bRows;
  try { bRows = lineHubSheetRows_(ss, 'roster'); } catch (e) { return false; }
  if (bRows.some(function (r) { return String(r.line_user_id || '') === String(userId); })) return false;
  if (lineHubThrottled_('support', userId, 3, 600)) return false;
  var j = null;
  try {
    var resp = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', muteHttpExceptions: true, followRedirects: true,
      payload: JSON.stringify({ hub_key: key, store_code: storeCode, src_store: srcStore, src_emp_id: String(home.row.emp_id),
                                op_id: lineHubSupportOpId_(storeCode, userId) }) });
    j = JSON.parse(resp.getContentText());
  } catch (e) { return false; }
  if (!j || j.ok !== true) return false;
  // #26：不靠姓名——用 mini 回的 emp_id 在 B 店名冊找那一列，用該列的 key 直接綁定
  var empId = typeof j.emp_id === 'string' ? j.emp_id.trim() : '';
  if (!empId) return false;
  var fresh;
  try { fresh = lineHubSheetRows_(ss, 'roster'); } catch (e) { return false; }
  var row = fresh.filter(function (r) { return String(r.emp_id) === empId; })[0];
  if (!row || !lineHubActive_(row) || row.line_user_id || !String(row.key || '')) return false;
  var bj = lineHubCallStore_(st, { action: 'liff_bind', id_token: body.id_token, key: String(row.key), via: 'auto' });
  if (!bj || !bj.ok) return false;
  lineHubForget_(userId);
  return true;
}

/** 選上班／下班的防呆，與網頁版 clock.html updateButtonStates 同規則：
 *  最後一張算數的卡（lastCountedEvent，往回 12 小時）是什麼型別，就不能再打同型（blocked）；
 *  打完那張後 10 分鐘內不能打另一型（lock_until）。 */
function lineHubGuard_(events, empId) { return liffGuard_(events, empId); }

/**
 * {action:'line_hub_status', id_token, lat, lng, accuracy}（打卡畫面開啟時）
 * → {ok, status:'ready', name, store:{code,name,lat,lng,radius_m}, shift_in, shift_out, today:[{type,hm,status}], guard}
 *   或 {ok, status:'fail', result:<同打卡失敗格式，含 code>}
 */
function handleLineHubStatus_(body) {
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  if (lineHubThrottled_('st', userId, 30, 60)) return { ok: false, error: 'too_many' };   // 每人每分鐘 30 次（審查 L7）
  var r = lineHubResolve_(userId, body);
  if (r.fail) return { ok: true, status: 'fail', result: r.fail };
  var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  var mine = r.events.filter(function (e) { return String(e.emp_id) === String(r.me.emp_id) && String(e.ts).slice(0, 10) === today; })
    .map(function (e) { return { type: String(e.type), hm: lineHubHm_(e.ts), status: String(e.status) }; });
  var g = lineHubGuard_(r.events, r.me.emp_id);
  return { ok: true, status: 'ready', name: String(r.me.name),
           store: { code: r.st.code, name: r.st.name, lat: (r.pt || r.st).lat, lng: (r.pt || r.st).lng, radius_m: (r.pt || r.st).radius_m },   // 額外打卡點：地圖圈畫在最近那個點；店名照舊
           shift_in: normShiftTime(r.me.shift_in), shift_out: normShiftTime(r.me.shift_out),
           today: mine, guard: { blocked: g.blocked, lock: g.lock, last: g.last, now: Date.now() } };
}

function lineHubQuickClockFor_(userId, body) {
  var r = lineHubResolve_(userId, body, { autoSupport: true });
  if (r.fail) return r.fail;
  var fix = r.fix, st = r.st, me = r.me, events = r.events, autoNote = '';
  if (r.first_support) autoNote = '已幫你加入「' + st.name + '」名冊，第一次支援請跟值班主管說一聲';
  var type;
  if (body.type === 'in' || body.type === 'out') {
    // 同仁自己選上班／下班（Eason 2026-10-08 改回手選）：防呆與網頁版相同
    type = body.type;
    var stop = liffGuardReject_(lineHubGuard_(events, me.emp_id), type);
    if (stop) return { ok: false, type: type, store_name: st.name, reason: stop.reason, hint: stop.hint };
  } else {
    // 舊版前端（沒帶 type）：自動判斷
    var last = lineHubLastCounted_(events, me.emp_id);
    type = last && last.type === 'in' ? 'out' : 'in';
    if (last) {
      var lastMs = new Date(String(last.ts)).getTime();
      var leftMs = lastMs + LIFF_LOCK_MIN * 60000 - Date.now();
      if (!isNaN(lastMs) && leftMs > 0) {
        var lastLabel = last.type === 'in' ? '上班' : '下班';
        return { ok: false, type: type, store_name: st.name,
                 reason: '你 ' + lineHubHm_(last.ts) + ' 剛打過' + lastLabel + '卡，' + Math.ceil(leftMs / 60000) + ' 分鐘內不能再打（避免連按誤打）',
                 hint: '真的要' + (type === 'out' ? '下班' : '上班') + '請告知主管補登' };
      }
    }
  }
  // 裝置碼：LINE 身分已經擋住「連結轉傳代打」（LINE 帳號綁在本人手機上），所以沿用名冊上已綁定的裝置碼，
  // 否則同仁第一次從 LINE 打卡（LINE 內建瀏覽器與 Safari 是不同裝置碼）會整批變成「新裝置待核准」。
  // 名冊還沒綁裝置的人，用 'line:<userId>' 讓後端照原本規則自動綁定。
  var deviceId = me.device_id ? String(me.device_id) : 'line:' + userId;
  var payload = { action: 'liff_clock', id_token: body.id_token, type: type, lat: fix.lat, lng: fix.lng,
                  accuracy: fix.accuracy_m === undefined ? null : fix.accuracy_m, device_id: deviceId };
  var j = lineHubCallStore_(st, payload);
  if (!j) return { ok: false, type: type, store_name: st.name, reason: '「' + st.name + '」的系統沒有回應，不確定這筆有沒有進去',
                   hint: '請先按選單「出勤紀錄」看今天有沒有這筆；沒有再按一次「打卡」' };
  if (j.ok && j.status === 'ok') return { ok: true, type: type, ts: j.ts, store_name: st.name, note: autoNote };
  var reasons = {
    pending_device_approval: ['這支手機還沒被核准', '已送出待核准，請主管到管理系統「考勤管理 → 裝置核准」核准'],
    rejected_out_of_range: ['店家判定你不在範圍內', '請開啟「精確位置」與 Wi‑Fi 後再按一次'],
    rejected_duplicate: ['這一筆和上一筆重複', '請按「出勤紀錄」確認今天的紀錄'],
  };
  var rr = reasons[j.status] || reasons[j.error] || ['系統回覆：' + (j.status || j.error || '未知'), '請告知主管'];
  // 剛打完卡 10 分鐘內按另一顆（2026-11-11 B33，各店 handleClock 最後一道）：照店家那句顯示
  if (j.status === 'rejected_too_soon') rr = [j.message || '剛打完卡，10 分鐘內不能再打卡', '真的要' + (type === 'in' ? '上班' : '下班') + '請告知主管補登'];
  return { ok: false, type: type, store_name: st.name, reason: rr[0], hint: rr[1] };
}

/* ── webhook：只做「讀暫存回覆」與「查詢回覆」，不做綁定（綁定在 LIFF 頁，需要 LINE 身分憑證）── */
/** 聊天室顯示「輸入中」動畫（LINE 免費功能，不算訊息額度）：同仁按選單後馬上看到有反應。失敗不影響回覆。 */
function lineHubLoading_(userId) {
  var token = (typeof LINE_HUB_BOT_TOKEN !== 'undefined') ? LINE_HUB_BOT_TOKEN : '';
  if (!token || !userId) return;
  try {
    UrlFetchApp.fetch('https://api.line.me/v2/bot/chat/loading/start', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + token }, payload: JSON.stringify({ chatId: userId, loadingSeconds: 20 }) });
  } catch (e) { /* 只是動畫 */ }
}
function lineHubReply_(replyToken, texts) {
  var token = (typeof LINE_HUB_BOT_TOKEN !== 'undefined') ? LINE_HUB_BOT_TOKEN : '';
  if (!token || !replyToken) return;
  var resp = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ replyToken: replyToken,
      // 字串＝文字訊息；物件＝已組好的 LINE 訊息（例如薪資卡片 Flex），原樣送出
      messages: texts.slice(0, 5).map(function (t) {
        return (t && typeof t === 'object') ? t : { type: 'text', text: String(t).slice(0, 4900) };
      }) }),
  });
  // 回覆失敗（例如卡片格式被 LINE 拒收）要留 log，否則線上完全看不出同仁為什麼沒收到（Flex 審查 #8）
  var code = resp && resp.getResponseCode ? resp.getResponseCode() : 200;
  if (code < 200 || code >= 300) console.error('LINE reply ' + code + ': ' + String(resp.getContentText()).slice(0, 200));
}

/** 這個 LINE 帳號綁了哪幾家店 → [{st, row}]（webhook 沒有 id_token，用 LINE 送來的 userId） */
/** info（選填）：有店名冊讀不到時設 info.unreadable = true（機器人「打卡」不能因此說沒打卡——階段 2 審查 #9）。 */
/* 速度（2026-10-09 Eason：點選單要 10 秒）：每次都要開五家店試算表找人，是最慢的一段。
   找到的結果記 5 分鐘（只記店代碼＋emp_id／姓名，不記金鑰）；綁定成功時 lineHubForget_ 立刻清掉。
   代價：主管在店家那邊「解除綁定」後，最多 5 分鐘內機器人還認得這個 LINE 帳號（打卡畫面不受影響，它直接問店家）。
   有店讀不到時不記，下次重查。 */
var LINE_HUB_MINE_TTL = 300;
function lineHubForget_(userId) {
  CacheService.getScriptCache().removeAll(['lhm:' + userId, 'lhv:' + userId, 'lhp3:' + userId, 'lhpb:' + userId, 'lhix']);   // lhix：共用對照表（2026-11-18）也要重建
}
/** view＝true：查詢用，含離職 60 天內（lineHubCanView_）；預設只算在職（綁定、打卡相關） */
function lineHubMine_(userId, info, view) {
  var cache = CacheService.getScriptCache(), key = (view ? 'lhv:' : 'lhm:') + userId, hit = cache.get(key);
  if (hit) {
    try {
      var stores = lineHubStores_(), got = [];
      JSON.parse(hit).forEach(function (x) {
        var st = stores.filter(function (s) { return String(s.code) === String(x.c); })[0];
        if (st) got.push({ st: st, row: { emp_id: x.e, name: x.n, src_store: x.s || '' } });
      });
      return got;
    } catch (e) { /* 壞掉就重查 */ }
  }
  var out = [], bad = false;
  lineHubStores_().forEach(function (st) {
    var rows = null;
    try { rows = lineHubRoster_(st); } catch (e) { rows = null; bad = true; if (info) info.unreadable = true; }
    (rows || []).forEach(function (r) {
      if ((view ? lineHubCanView_(r) : lineHubActive_(r)) && r.line_user_id && String(r.line_user_id) === String(userId)) out.push({ st: st, row: r });
    });
  });
  if (!bad) {
    cache.put(key, JSON.stringify(out.map(function (m) { return { c: m.st.code, e: String(m.row.emp_id), n: String(m.row.name), s: String(m.row.src_store || '') }; })), LINE_HUB_MINE_TTL);
  }
  return out;
}

/* ── 共用對照表：所有店「哪個 LINE 綁在哪一列」（2026-11-18 Eason：第一次開申請頁向光復讀取要 13～14 秒）──
 * 原本每個人第一次查都要逐店開 9 家名冊：申請頁開頁資料一次（lineHubMine_）、找薪資那家又一次（lineHubPayPickFresh_），
 * 同時送出的額度那支再各一次（4 輪 × 9 家），是開頁最慢的一段。
 * 改成讀一輪 9 家名冊 → { LINE 帳號: [{c 店代碼, e 工號, n 姓名, s 支援來源, a 在職, v 離職 60 天內也算}] } 放 CacheService 5 分鐘
 * （跟原本每人 5 分鐘快取一樣新），誰先查誰建；Mac mini 每 4 分鐘打 line_hub_warm 先建好（同仁開頁就不用等讀名冊）。
 * 只給「查詢」用：申請頁開頁資料、額度（handleLineHubReqInit_／handleLineHubReqQuota_）與 lineHubPayPickFresh_（薪資卡、額度、補休帳）。
 * 綁定、打卡、跨店自動加入照舊走 lineHubMine_，完全不受影響。
 * 保護：①有任何一家名冊讀不到就不存、這次也不用（退回逐店讀）；②對照表裡找不到這個人 → 照原本逐店讀一次（剛綁好的人不會被說沒綁）；
 * ③光復這邊綁定、解綁、設離職連帶（都會呼叫 lineHubForget_）一起清掉；店家那邊設離職（店家會通知光復 line_hub_left → lineHubLeftCascade_ → lineHubForget_，對照表當下就清）不用等；店家那邊主管解除綁定，最多 5 分鐘後反映（同原本每人快取），
 *   送出申請時店家後端照樣用自己的名冊檢查。存法：JSON 切成每段 LINE_HUB_IDX_CHUNK 字（CacheService 單一值上限 100KB），
 *   鍵 lhix:<版本>:<段>，目錄鍵 lhix；段數超過上限就不存（每次照舊逐店讀，不會錯只會慢）。 */
var LINE_HUB_IDX_TTL = 300, LINE_HUB_IDX_WARM_AGE = 200, LINE_HUB_IDX_CHUNK = 20000, LINE_HUB_IDX_MAX_CHUNKS = 40;
function lineHubIdxBuild_() {
  var stores = lineHubStores_(), map = {}, n = 0;
  for (var i = 0; i < stores.length; i++) {
    var st = stores[i], rows;
    try { rows = lineHubRoster_(st); } catch (e) { return null; }   // 有店讀不到：整份不用（同 lineHubMine_ 的 bad）
    (rows || []).forEach(function (r) {
      var u = String(r.line_user_id || '');
      if (!u) return;
      var a = lineHubActive_(r), v = lineHubCanView_(r);
      if (!a && !v) return;
      (map[u] = map[u] || []).push({ c: String(st.code), e: String(r.emp_id), n: String(r.name), s: String(r.src_store || ''), a: a ? 1 : 0, v: v ? 1 : 0 });
      n++;
    });
  }
  return { at: Date.now(), n: n, m: map };
}
function lineHubIdxSave_(idx) {
  try {
    var s = JSON.stringify({ at: idx.at, n: idx.n, m: idx.m }), parts = [];
    for (var i = 0; i < s.length; i += LINE_HUB_IDX_CHUNK) parts.push(s.slice(i, i + LINE_HUB_IDX_CHUNK));
    if (!parts.length || parts.length > LINE_HUB_IDX_MAX_CHUNKS) return false;
    var ver = String(idx.at) + '-' + Math.floor(Math.random() * 1e6), kv = {};
    parts.forEach(function (p, j) { kv['lhix:' + ver + ':' + j] = p; });
    var c = CacheService.getScriptCache();
    if (typeof c.putAll === 'function') c.putAll(kv, LINE_HUB_IDX_TTL + 60);   // 各段比目錄多放一分鐘：目錄在、段一定在
    else Object.keys(kv).forEach(function (k) { c.put(k, kv[k], LINE_HUB_IDX_TTL + 60); });
    c.put('lhix', JSON.stringify({ v: ver, k: parts.length, at: idx.at }), LINE_HUB_IDX_TTL);
    return true;
  } catch (e) { return false; }
}
function lineHubIdxLoad_() {
  try {
    var c = CacheService.getScriptCache(), meta = c.get('lhix');
    if (!meta) return null;
    var m = JSON.parse(meta), keys = [];
    if (!m || !(m.k > 0) || m.k > LINE_HUB_IDX_MAX_CHUNKS) return null;
    for (var j = 0; j < m.k; j++) keys.push('lhix:' + m.v + ':' + j);
    var got = {}, s = '';
    if (typeof c.getAll === 'function') got = c.getAll(keys) || {};
    else keys.forEach(function (k) { got[k] = c.get(k); });
    for (var k = 0; k < keys.length; k++) { if (typeof got[keys[k]] !== 'string') return null; s += got[keys[k]]; }
    var idx = JSON.parse(s);
    if (!idx || !idx.m || typeof idx.m !== 'object' || !(Date.now() - Number(idx.at) < LINE_HUB_IDX_TTL * 1000)) return null;
    return idx;
  } catch (e) { return null; }
}
/** 拿對照表：快取有就用，沒有就讀一輪名冊建；建不起來回 null（呼叫端退回原本的讀法）。 */
function lineHubIdx_() {
  var idx = lineHubIdxLoad_();
  if (idx) return idx;
  idx = lineHubIdxBuild_();
  if (!idx) return null;
  lineHubIdxSave_(idx);
  return idx;
}
/** 查詢用的「這個 LINE 綁了哪幾家」：形狀同 lineHubMine_ 的回傳（[{st, row:{emp_id,name,src_store}}]），順序也一樣（店別順序、名冊列順序）。 */
function lineHubMineFast_(userId, view) {
  var idx = null;
  try { idx = lineHubIdx_(); } catch (e) { idx = null; }
  if (!idx) return lineHubMine_(userId, null, view);
  var stores = lineHubStores_(), out = [];
  (idx.m[String(userId)] || []).forEach(function (x) {
    if (!(view ? x.v : x.a)) return;
    var st = stores.filter(function (s) { return String(s.code) === String(x.c); })[0];
    if (st) out.push({ st: st, row: { emp_id: x.e, name: x.n, src_store: x.s } });
  });
  if (!out.length) return lineHubMine_(userId, null, view);   // 對照表裡沒有（可能剛綁好、剛離職）：照原本逐店讀一次，結果以那次為準
  return out;
}
/** 薪資的店（payStoreList 的一列）對到對照表的哪一家：同一份打卡試算表才算（光復＝本系統試算表）；對不到、或兩家共用一份 → null（那家照舊讀名冊）。 */
function lineHubPayHubMap_() {
  var selfId = '';
  try { selfId = typeof spreadsheetId === 'function' ? String(spreadsheetId() || '') : ''; } catch (e) { selfId = ''; }
  var def = typeof PAY_DEFAULT_STORE !== 'undefined' ? String(PAY_DEFAULT_STORE) : '';
  var byId = {}, dup = {};
  lineHubStores_().forEach(function (st) {
    var id = String(st.code) === '' ? selfId : String(st.ss_id || '');
    if (!id) return;
    if (Object.prototype.hasOwnProperty.call(byId, id)) dup[id] = true;
    byId[id] = String(st.code);
  });
  return function (s) {
    var id = String(s.clock_ss_id || '');
    if (!id && def && String(s.code || def) === def) id = selfId;
    if (!id || dup[id] || !Object.prototype.hasOwnProperty.call(byId, id)) return null;
    return byId[id];
  };
}

/** {action:'line_hub_warm'} → {ok, built, age_s|ms}：Mac mini 每 4 分鐘打一次，讓對照表一直是熱的（營運系統 server/line-req.js warmTick）。
 *  不收金鑰、不回任何人的資料（也不回綁定總筆數）。對照表還新（< LINE_HUB_IDX_WARM_AGE 秒）就直接回、不讀名冊。
 *  節流（2026-11-18 驗收補）：重建失敗（有店讀不到、或資料太大存不進）要留記號 lhixb 60 秒，期間再被呼叫一律直接回 busy（不讀表）——
 *  不需金鑰，不能被連打成「每次重讀九家名冊」；店家恢復後最多 60 秒內再試。成功（存得進）不留記號，由對照表自己的新鮮度（200 秒）擋，同原本。
 *  重建中（別人正在建）先占位 60 秒。不拿 ScriptLock（重建約要讀 9 家名冊，不能卡住打卡寫入）。 */
var LINE_HUB_IDX_BUSY_FAIL = 60;
function handleLineHubWarm_() {
  var t0 = Date.now(), c = CacheService.getScriptCache(), cur = lineHubIdxLoad_();
  if (cur && t0 - Number(cur.at) < LINE_HUB_IDX_WARM_AGE * 1000) return { ok: true, built: false, age_s: Math.round((t0 - Number(cur.at)) / 1000) };
  var mark = c.get('lhixb');
  if (mark) return mark === 'f' ? { ok: false, built: false, busy: true, error: 'unreadable' } : { ok: true, built: false, busy: true };
  c.put('lhixb', 'b', 60);   // 建的時候先占位
  var res = { ok: false, built: false, error: 'unreadable' }, failed = true;
  try {
    var idx = lineHubIdxBuild_();
    if (idx) {
      var saved = lineHubIdxSave_(idx);
      res = { ok: true, built: true, saved: saved, ms: Date.now() - t0 };
      failed = !saved;   // 存不進（太大）也算失敗那一類
    }
    return res;
  } finally {
    try { if (failed) c.put('lhixb', 'f', LINE_HUB_IDX_BUSY_FAIL); else c.remove('lhixb'); } catch (e) { /* 占位 60 秒後自己消失 */ }
  }
}

/* ── 設離職的連帶停用（2026-11-11 Eason 定，B13；說明見 Code.gs leftCascadeAfter_）──
 * src＝原單位（lineHubStores_ 的一筆）、srcEmpId＝原單位那一列的工號、uid＝那一列綁的 LINE、by＝原單位是誰設的離職。
 * 把「其他店名冊上，同一支 LINE、還在職」的列設成離職，removed_by 寫明是哪一家店的哪一列設離職連帶停用的。
 * 回 {ok, stopped:[{store_name, emp_id, name}], failed:[讀不到的店名], message?}；有店讀不到＝ok:false（其餘照做）。 */
function lineHubLeftCascade_(src, srcEmpId, uid, by) {
  var out = { ok: true, stopped: [], failed: [] };
  uid = String(uid || '').trim();
  if (!src || !uid) return out;
  var who = String(by || '').replace(/[\r\n]/g, ' ').replace(/^[=+\-@\s]+/, '').slice(0, 40);
  var note = '連帶停用：' + src.name + ' 設離職（' + String(srcEmpId) + (who ? '／' + who : '') + '）';
  var now = nowTaipeiIso();
  lineHubStores_().forEach(function (st) {
    if (String(st.code) === String(src.code)) return;
    try {
      var sh = lineHubSS_(st).getSheetByName('roster');
      if (!sh) return;   // 沒有名冊分頁＝沒有人
      var hit = readSheetAsObjects(sh).rows.filter(function (r) {
        return lineHubActive_(r) && String(r.line_user_id || '').trim() === uid;   // 只認 LINE 完全相同
      });
      if (!hit.length) return;
      ensureRosterHeaders(sh);
      hit.forEach(function (r) {
        setRosterCell(sh, r.__rowIndex, 'active', false);
        setRosterCell(sh, r.__rowIndex, 'removed_at', now, true);
        setRosterCell(sh, r.__rowIndex, 'removed_by', note);
        out.stopped.push({ store_name: st.name, emp_id: String(r.emp_id), name: String(r.name) });
      });
    } catch (e) { out.failed.push(st.name); }
  });
  try { SpreadsheetApp.flush(); } catch (e) { /* 寫入已送出，落地慢一點無妨 */ }
  lineHubForget_(uid);   // 機器人記的「綁了哪幾家」要重查
  if (out.failed.length) {
    out.ok = false;
    out.message = '已設為離職。但「' + out.failed.join('」「') + '」的名冊暫時讀不到，沒辦法確認他在那裡的打卡帳號有沒有一併停用，請通知總部檢查。';
  }
  return out;
}

/* ── F10（2026-11-10 驗收；Eason 2026-11-13 定案）：恢復在職時擋跨品牌 ──
 * 跨品牌原本只在綁定時擋（B11）。11/06 以前綁好的舊列一旦被改回在職，就打得進對方品牌的店（打卡直送各店、不經過光復）。
 * 所以「停用 → 在職」而且那一列綁著 LINE 時，各店先問光復：這支 LINE 在別家有沒有另一個品牌的在職列。
 * 回 {ok:true, cross:false} ／ {ok:true, cross:true, brand:'小辛辣'|'墨竹亭', store_name} ／ {ok:false, error}（讀不到就不下結論）。 */
function lineHubReactXbrand_(st, uid) {
  if (!st || !uid) return { ok: true, cross: false };
  try { lineHubForget_(uid); } catch (e) { /* 快取清不掉就照讀 */ }
  var info = {};
  var mine = lineHubMine_(uid, info).filter(function (m) { return m.st.code !== st.code; });
  var crossed = lineHubCrossedBound_(mine, st);
  if (crossed) return { ok: true, cross: true, brand: LINE_HUB_BRAND_NAME[lineHubRowBrand_(crossed, mine)] || '另一個品牌', store_name: st.name };
  if (info.unreadable) return { ok: false, error: 'unreachable' };
  return { ok: true, cross: false };
}
/** {action:'line_hub_react_check', emp_id, uid} → 各店恢復在職前問光復（F10）。這家店名冊要真的有這個工號＋這支 LINE 才回答。 */
function handleLineHubReactCheck_(body) {
  var empId = typeof body.emp_id === 'string' ? body.emp_id.trim() : '';
  var uid = typeof body.uid === 'string' ? body.uid.trim() : '';
  if (!empId || empId.length > 40 || !uid || uid.length > 80) return { ok: false, error: 'bad_input' };
  // 不帶金鑰（比照 line_hub_left）：全站固定窗節流，恢復在職一天只有個位數
  if (lineHubThrottled_('react', '*all*', 30, 60)) return { ok: false, error: 'too_many' };
  var at = null;
  lineHubStores_().forEach(function (st) {
    if (at) return;
    var rows;
    try { rows = lineHubRoster_(st) || []; } catch (e) { rows = []; }
    if (rows.some(function (r) { return String(r.emp_id) === empId && String(r.line_user_id || '').trim() === uid; })) at = st;
  });
  if (!at) return { ok: false, error: 'not_found' };
  return lineHubReactXbrand_(at, uid);
}

/** {action:'line_hub_left', emp_id, removed_at} → 其他店設離職成功後回頭通知光復（B13）。
 *  不帶金鑰、也不相信通知的內容：光復自己去各店名冊找「這個工號、已離職、離職時間就是這一筆而且是剛剛（15 分鐘內）、有綁 LINE」的列，
 *  找到才以名冊上那支 LINE 去停用其他店的列；找不到就什麼都不做。所以這支只能重做一件「本來就該發生」的事。 */
var LINE_HUB_LEFT_FRESH_MS = 15 * 60000;
function handleLineHubLeft_(body) {
  var empId = typeof body.emp_id === 'string' ? body.emp_id.trim() : '';
  var at = typeof body.removed_at === 'string' ? body.removed_at.trim() : '';
  if (!empId || empId.length > 40 || !at || at.length > 40) return { ok: false, error: 'bad_input' };
  var t = new Date(at).getTime();
  if (!isFinite(t) || Math.abs(Date.now() - t) > LINE_HUB_LEFT_FRESH_MS) return { ok: false, error: 'stale' };
  // 這個入口不帶金鑰：全站固定窗節流，避免被灌爆時每次都去開九家店名冊（正常一天只有個位數；獨立審查補）
  if (lineHubThrottled_('left', '*all*', 30, 60)) return { ok: false, error: 'too_many' };
  var srcs = [];
  lineHubStores_().forEach(function (st) {
    var rows;
    try { rows = lineHubRoster_(st) || []; } catch (e) { rows = []; }
    rows.forEach(function (r) {
      if (String(r.emp_id) === empId && !lineHubActive_(r) && String(r.line_user_id || '').trim()
          && !String(r.src_store || '').trim()   // 支援列不當成連帶的來源（舊版店送來的通知也一樣；獨立審查補）
          && String(normCellTs(r.removed_at) || '') === at) srcs.push({ st: st, row: r });
    });
  });
  if (!srcs.length) return { ok: false, error: 'not_found' };
  var out = { ok: true, stopped: [], failed: [] };
  srcs.forEach(function (s) {
    var one = lineHubLeftCascade_(s.st, empId, String(s.row.line_user_id).trim(), String(s.row.removed_by || ''));
    out.stopped = out.stopped.concat(one.stopped);
    one.failed.forEach(function (n) { if (out.failed.indexOf(n) === -1) out.failed.push(n); });
    if (!one.ok) { out.ok = false; out.message = one.message; }
  });
  return out;
}

/** 方案 C（2026-10-08）：打卡畫面改成直接打各店、光復不再有暫存 → 機器人收到「打卡」時，
 *  查這個 LINE 帳號在已綁定各店最近 LINE_HUB_LATEST_SEC 秒內最新一筆成功的卡（打卡畫面只在成功時才代送「打卡」）。
 *  問候語用同一個打卡時間算（liffGreeting_），與畫面上那句相同。
 *  每家店只讀 events 尾端 LINE_HUB_TAIL_ROWS 列（appendRow 一定加在最後；光復 events 上萬列，整張讀太慢——階段 2 審查 #1）。
 *  回傳：打卡結果物件／null（真的沒有）／{unreadable:true}（有店讀不到、又沒找到，不能說「沒有打卡」——審查 #8）。 */
var LINE_HUB_LATEST_SEC = 300;
var LINE_HUB_TAIL_ROWS = 200;
function lineHubTailRows_(ss, name, n) {
  var sh = ss.getSheetByName(name);
  if (!sh) return [];
  var last = sh.getLastRow(), cols = sh.getLastColumn();
  if (last < 2 || cols < 1) return [];
  var headers = sh.getRange(1, 1, 1, cols).getValues()[0];
  var from = Math.max(2, last - n + 1);
  return sh.getRange(from, 1, last - from + 1, cols).getValues().map(function (row) {
    var o = {};
    headers.forEach(function (h, i) { o[h] = row[i]; });
    return o;
  });
}
function lineHubLatestPunch_(userId) {
  var best = null, info = {}, unreadable = false, cutoff = Date.now() - LINE_HUB_LATEST_SEC * 1000;
  var mine = lineHubMine_(userId, info);
  unreadable = !!info.unreadable;
  mine.forEach(function (m) {
    var rows;
    try { rows = lineHubTailRows_(lineHubSS_(m.st), 'events', LINE_HUB_TAIL_ROWS); } catch (e) { unreadable = true; return; }
    rows.forEach(function (e) {
      if (String(e.emp_id) !== String(m.row.emp_id) || String(e.status) !== 'ok') return;
      var ts = String(normCellTs(e.ts)), t = new Date(ts).getTime();
      if (isNaN(t) || t < cutoff) return;
      if (!best || t > best.ms) best = { ms: t, ts: ts, type: String(e.type), store_name: m.st.name, rows: rows, emp_id: m.row.emp_id };
    });
  });
  // 忘打卡提醒：用同一家店讀到的尾端列判斷（與打卡畫面 liff_punch 同一支 liffMissedNote_）；尾端沒涵蓋到就不提
  if (best) return { ok: true, type: best.type, ts: best.ts, store_name: best.store_name, greeting: liffGreeting_(best.type, best.ts),
                     missed: liffMissedNote_(best.rows, best.emp_id, best.type, best.ts) };
  return unreadable ? { unreadable: true } : null;
}

/* 打卡後特休到期提醒（2026-10-09 Eason）：特休還有剩、最後一天在 30 天內 → 打卡回覆卡片多一行。
   每人每天最多算一次（CacheService 'lha:<userId>:<日期>'，要提醒／不用提醒都記，避免每次打卡都去算薪資）；
   CacheService 最長 6 小時，所以 TTL 取「到今天午夜」與 6 小時的較小者——早晚班相隔超過 6 小時可能再提醒一次（可接受）。
   查薪資失敗一律不提，絕不能讓打卡回覆壞掉。 */
var LINE_HUB_ANNUAL_WARN_DAYS = 30;
function lineHubAnnualNote_(userId, ts) {
  try {
    var today = String(ts || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
    var c = CacheService.getScriptCache(), key = 'lha:' + userId + ':' + today;
    if (c.get(key)) return '';
    var j = lineHubPayslipFor_(userId);
    var note = lineHubAnnualNoteText_(j, today);   // 補休 2026-11-01 改每月加減結算，沒有到期日，不再提醒
    var midnight = new Date(today + 'T00:00:00+08:00').getTime() + 86400000;
    var ttl = Math.max(60, Math.min(21600, Math.floor((midnight - Date.now()) / 1000)));
    c.put(key, note ? '1' : '0', ttl);
    return note;
  } catch (e) { return ''; }
}
/** 純計算（測試用）：j＝payMyPayslipFor_ 結果；today＝台北日期。 */
function lineHubAnnualNoteText_(j, today) {
  var an = j && j.ok ? lineHubAnnual_(j.annual) : null;
  if (!an || !(an.left_h > 0)) return '';
  var days = Math.round((Date.UTC(+an.last.slice(0, 4), +an.last.slice(5, 7) - 1, +an.last.slice(8, 10)) -
                         Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10))) / 86400000);
  if (days < 0 || days > LINE_HUB_ANNUAL_WARN_DAYS) return '';
  return '🗓 你的特休還剩 ' + an.left_h + ' 小時，' + an.md + ' 到期，記得跟店長排休';
}

/** payMyPayslipFor_／lineHubCompFor_ 的 comp → 本月補休帳 {ot_h, used_h, balance_h, ym}；計時同仁回 null。
 *  2026-11-01 改每月加減結算：本月核准加班（正）− 本月補休（負），可以是負的（先休後補）。 */
function lineHubComp_(j) {
  var c = j && j.ok ? j.comp : null;
  if (!c || !c.allowed) return null;
  var r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  return { ot_h: r2(c.ot_h), used_h: r2(c.used_h), balance_h: r2(c.balance_h), ym: String(c.ym || '') };
}
/** 本月補休帳一句話：「加班 4 − 補休 8 ＝ 欠 4 小時」 */
function lineHubCompLine_(cp) {
  return '加班 ' + cp.ot_h + ' − 補休 ' + cp.used_h + ' ＝ ' + (cp.balance_h < 0 ? '欠 ' + (-cp.balance_h) : '剩 ' + cp.balance_h) + ' 小時';
}

var LINE_HUB_NOT_BOUND_TEXT = '你的 LINE 帳號還沒綁定打卡系統。\n請到你上班的店，按選單的「打卡」，第一次會請你輸入全名完成綁定。';

/** 出勤異常字樣（2026-10-09 Eason：同仁看得到紅字）：已核定＝核定狀態（不是「正常」才列）；還沒核定＝那天的打卡註記
 *  （下班忘刷卡／上班忘刷卡；「上班中」不算異常）。回空字串＝沒異常。 */
function lineHubDayStatus_(d) {
  var parts = [];
  // 核定狀態裡的「上班中」（B34：核定當下人還在上班）不是異常，拿掉再列
  var st = String(d.approved_status || '').split('、').filter(function (x) { return x && x !== '正常' && x !== '上班中'; }).join('、');
  if (st) parts.push(st);
  if (d.approved === null || d.approved === undefined) {
    (d.notes || []).forEach(function (x) { x = String(x); if (x && x !== '上班中' && parts.indexOf(x) < 0) parts.push(x); });
  }
  return parts.join('、');
}

function lineHubAttendanceText_(userId) {
  var a = lineHubAttendanceData_(userId);
  if (!a) return LINE_HUB_NOT_BOUND_TEXT;
  var body = '📋 最近 7 天出勤\n' + (a.lines.length ? a.lines.map(function (l) {
    return l.day + l.store + '\n　' + (l.segs || '—') + '｜' + l.hrs + (l.status ? '｜⚠️ ' + l.status : '');
  }).join('\n') : '最近 7 天沒有打卡紀錄');
  if (a.tot) body += '\n\n' + a.tot.curText + '\n' + a.tot.prevText;
  return body;
}

/** 總部鏡像（Mirror.gs）抄過來的列，最右一欄 mirror_src＝來源店代碼。來源那家店本人也綁著時，同一段班兩家的表各有一份，
 *  出勤紀錄會算兩次（2026-11-11 B26）→ 這種列不算；本人沒綁來源那家時照算（不然看不到自己的出勤）。 */
function lineHubDropMirrored_(rows, mine) {
  // 來源店本人綁的那一列要是同一個工號才算「兩邊各有一份」；本人在來源店綁的是另一個工號時，來源店那邊用新工號找不到這些卡，
  // 抄過來的這一份就是唯一的一份，要留著（獨立審查補）。
  var codes = {};
  (mine || []).forEach(function (m) { codes[String(m.st.code || 'gf').toLowerCase() + '|' + String(m.row.emp_id)] = true; });
  return (rows || []).filter(function (r) {
    var src = String(r.mirror_src || '').trim().toLowerCase();
    return !src || !codes[src + '|' + String(r.emp_id)];
  });
}
/** 出勤資料（文字與卡片共用）：null＝沒綁定；{lines:[{day,store,segs,hrs,status}], tot:{curText,prevText,curLabel,curH,curP,prevLabel,prevH,prevP}} */
function lineHubAttendanceData_(userId) {
  var mine = lineHubMine_(userId, null, true);
  if (!mine.length) return null;
  var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  var cut = Utilities.formatDate(new Date(Date.now() - 6 * 86400000), 'Asia/Taipei', 'yyyy-MM-dd');
  var lines = [], tot = null, wk = ['日', '一', '二', '三', '四', '五', '六'];
  mine.forEach(function (m) {
    var ss = lineHubSS_(m.st);
    var events = lineHubDropMirrored_(lineHubSheetRows_(ss, 'events'), mine).map(function (e) { e.ts = normCellTs(e.ts); return e; });
    var amap = buildLatestApprovedMap(lineHubDropMirrored_(lineHubSheetRows_(ss, 'approved'), mine));
    buildRecentDays(events, m.row.emp_id, today, amap).forEach(function (d) {
      if (d.date < cut) return;
      var segs = (d.segments || []).map(function (g) { return (g.in || '？') + '–' + (g.out || '？'); }).join('、');
      var hrs = (d.approved === null || d.approved === undefined) ? '待核定' : '核定 ' + d.approved + 'h';
      lines.push({ k: d.date + m.st.name, store: m.st.name, segs: segs, hrs: hrs,
        day: parseInt(d.date.slice(5, 7), 10) + '/' + parseInt(d.date.slice(8, 10), 10) + '（' + wk[new Date(d.date + 'T12:00:00Z').getUTCDay()] + '）',
        status: lineHubDayStatus_(d) });
    });
    var mt = monthTotalsFor(amap, m.row.emp_id, events, today);
    if (mt && mt.current) {
      if (!tot) tot = { cur: { ym: mt.current.ym, h: 0, p: 0 }, prev: { ym: mt.previous.ym, h: 0, p: 0 } };
      tot.cur.h += mt.current.hours || 0; tot.cur.p += mt.current.pending_days || 0;
      tot.prev.h += mt.previous.hours || 0; tot.prev.p += mt.previous.pending_days || 0;
    }
  });
  lines.sort(function (a, b) { return a.k < b.k ? -1 : a.k > b.k ? 1 : 0; });
  var t = null;
  if (tot) {
    var r2 = function (v) { return Math.round(v * 100) / 100; };
    var cm = parseInt(tot.cur.ym.slice(5), 10), pm = parseInt(tot.prev.ym.slice(5), 10);
    t = { curLabel: '本月（' + cm + ' 月）核定合計', curH: r2(tot.cur.h), curP: tot.cur.p,
          prevLabel: '上月（' + pm + ' 月）核定合計', prevH: r2(tot.prev.h), prevP: tot.prev.p };
    t.curText = t.curLabel + ' ' + t.curH + ' 小時' + (t.curP ? '，尚有 ' + t.curP + ' 天待核定' : '');
    t.prevText = t.prevLabel + ' ' + t.prevH + ' 小時' + (t.prevP ? '，尚有 ' + t.prevP + ' 天待核定' : '');
  }
  return { lines: lines, tot: t };
}

/** 薪資／假別：用 LINE 身分在薪資有接的店找人（與 line_my_payslip 同一套挑法） */
function lineHubPayslipFor_(userId, ym) {
  var pick = lineHubPayPick_(userId);
  if (!pick) return null;
  var m = ym || currentYmTaipei(), j = payMyPayslipFor_(pick.me, pick.store, m);
  // 那個月的薪資單是同工號前一位的 → 不給看（假別額度、補休照樣回）
  if (j && j.ready && !lineHubPayRuns_(pick).some(function (r) { return String(r.ym) === m; })) { j.ready = false; delete j.result; j.message = '本月薪資尚未結算'; }
  return j;
}
/* LINE 上查薪資明細／假別額度：2026-11-05 Eason 開放全部門市（原本只開小辛辣光復、央廚，2026-10-10 起）。
   還沒有已定案薪資單的人，薪資卡顯示「結算定案後這裡就會顯示明細」；薪資有接的店都找不到這個人＝LINE_HUB_NO_PAYROLL_TEXT。 */
/** 用 LINE 身分在薪資有接的店找人：{me, store} 或 null（對得到使用中薪資主檔的綁定帳號優先）；還有別的薪資身分時多帶 ids（薪資單月份用）。
 *  快取鍵 lhp3／lhpb（2026-12-03 起；改版前是 lhp2／lhpa，挑法不同，換鍵才不會沿用舊結果）。 */
function lineHubPayPick_(userId) {
  var cache = CacheService.getScriptCache(), key = 'lhp3:' + userId, hit = cache.get(key);
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* 重查 */ } }
  var found = lineHubPayPickFresh_(userId);
  if (found) cache.put(key, JSON.stringify({ me: { emp_id: String(found.me.emp_id), name: String(found.me.name) }, store: found.store, ids: found.ids }), LINE_HUB_MINE_TTL);
  return found;
}
/** 補休帳用的版本（獨立快取鍵）：只用來算本月補休帳。 */
function lineHubPayPickAny_(userId) {
  var cache = CacheService.getScriptCache(), key = 'lhpb:' + userId, hit = cache.get(key);
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* 重查 */ } }
  var found = lineHubPayPickFresh_(userId);
  if (found) cache.put(key, JSON.stringify({ me: { emp_id: String(found.me.emp_id), name: String(found.me.name) }, store: found.store }), LINE_HUB_MINE_TTL);
  return found;
}
/** 本月補休帳（全部門市）：{allowed, ot_h, used_h, balance_h, ym}；找不到人或沒有薪資主檔＝allowed:false。 */
function lineHubCompFor_(userId) {
  var pick = lineHubPayPickAny_(userId);
  if (!pick) return { allowed: false, known: false };   // known:false＝薪資主檔查不到這個人（還沒建檔），不知道是不是正職
  var m = payMineMaster_(pick.me, pick.store);
  if (!m) return { allowed: false, known: false };
  return payCompMonthBook(payCompToday().slice(0, 7)).forEmp(m, payStore(m.store || pick.store));
}
/** 綁定帳號對到的薪資主檔（找法＝payMineMaster_）：'on'＝使用中；''＝沒有主檔或已停用；'x'＝同店同工號但姓名不同（工號後來給了別人，那是別人的主檔）。 */
function lineHubPayMasterKind_(h) {
  var m = payMineMaster_(h.me, h.store);
  if (!m) return '';
  if (!lineHubPaySameName_(m.name, h.me.name)) return 'x';
  return String(m.active).toLowerCase() === 'true' ? 'on' : '';
}
function lineHubPaySameName_(a, b) {   // 有一邊沒填名字＝不比（照舊只看店別與工號）
  a = lineHubNormName_(a); b = lineHubNormName_(b);
  return !a || !b || a === b;
}
/** 這個身分的薪資單放在哪家店：主檔為準（同 payMyPayslipFor_）。 */
function lineHubPaySt_(h) {
  var mm = payMineMaster_(h.me, h.store);
  return payStore((mm && mm.store) || h.store);
}
function lineHubPayPickFresh_(userId) {
  var hits = [];
  // 共用對照表（2026-11-18）：對得上的店直接用表裡的列（只帶工號、姓名＝同快取命中時的形狀），不再開那家名冊；
  // 對照表建不起來、或表裡沒有這個人（可能剛綁好）→ 全部照原本逐店讀。
  var idx = null, hubOf = null, mineIdx = null;
  try { idx = lineHubIdx_(); } catch (e) { idx = null; }
  if (idx && idx.m[String(userId)]) { mineIdx = idx.m[String(userId)]; hubOf = lineHubPayHubMap_(); }
  payStoreList().forEach(function (s) {
    var code = String(s.code), rs = [];
    var hc = hubOf ? hubOf(s) : null;
    if (hc !== null) {
      mineIdx.forEach(function (x) { if (String(x.c) === hc && x.v) hits.push({ me: { emp_id: x.e, name: x.n }, store: code }); });
      return;
    }
    try { rs = payClockRead(code, 'roster'); } catch (e) { return; }
    rs.forEach(function (r) {
      if (lineHubCanView_(r) && r.line_user_id && String(r.line_user_id) === String(userId)) hits.push({ me: r, store: code });
    });
  });
  // 調過單位的人舊主檔會停用（2026-12-03）：先用對得到使用中主檔的帳號，都沒有才照原本的順序（工號在主檔裡的第一個）；對到別人主檔的帳號不用。
  var on = [], rest = [];
  hits.forEach(function (h) { var k = lineHubPayMasterKind_(h); if (k !== 'x') (k === 'on' ? on : rest).push(h); });
  if (!on.length && !rest.length) return null;
  var masterStore = {};
  payRead('master').forEach(function (m) { masterStore[String(m.emp_id)] = String(m.store || ''); });
  var pick = on[0] || rest.filter(function (h) { return masterStore[String(h.me.emp_id)] !== undefined; })[0] || rest[0];
  // 這支 LINE 的其他薪資身分（使用中的排前面）：以前在舊工號底下已定案的月份也要看得到。只有一個身分＝照原本回那一筆。
  var keyOf = function (h) { return String(h.me.emp_id) + '|' + lineHubPaySt_(h); }, seen = {};
  seen[keyOf(pick)] = true;
  var ids = on.concat(rest).filter(function (h) { var k = keyOf(h); if (seen[k]) return false; seen[k] = true; return true; });
  if (!ids.length) return pick;
  return { me: pick.me, store: pick.store, ids: ids.map(function (h) { return { me: { emp_id: String(h.me.emp_id), name: String(h.me.name) }, store: h.store }; }) };
}
/** 某個身分本人的薪資列（run）：月份清單、指定月份、單張薪資單都從這裡拿。
 *  同店同工號換過人時，已鎖定的舊月份還是前一位的：列上有姓名就一定要是本人；列上沒有姓名才看有沒有對得到的主檔。 */
function lineHubPayRuns_(h) {
  var mm = payMineMaster_(h.me, h.store), st = lineHubPaySt_(h), own = lineHubNormName_(h.me.name) || lineHubNormName_(mm && mm.name);
  return payRead('run').filter(function (r) {
    return String(r.emp_id) === String(h.me.emp_id) && payStore(r.store) === st && (lineHubNormName_(r.name) ? !!own && lineHubPaySameName_(r.name, own) : !!mm);
  });
}
/** 某個身分已定案的月份（可能重複、沒排序） */
function lineHubPayFinalOf_(h) {
  return lineHubPayRuns_(h).filter(function (r) { return String(r.status) === 'final' && /^\d{4}-\d{2}$/.test(String(r.ym)); })
    .map(function (r) { return String(r.ym); });
}
/** 薪資卡只要「那個月的薪資單」：不像 payMyPayslipFor_ 還算特休額度與年資（payAnnualInfo 要掃各店 leave 分頁，最慢）。
 *  回傳形狀與 payMyPayslipFor_ 已定案時相同（lineHubPayFlex_ 吃得下）。
 *  2026-12-10 起卡片會多一列「剩餘特休（截至今日）」，但不是在這支算：由 lineHubPayCard_ 另外呼叫 lineHubPayAnnualRaw_，
 *  只取本人那一筆、每人每天快取一次（到午夜），取不到就省略那一列、不影響薪資明細本身。 */
function lineHubPayslipLite_(pick, ym) {
  // 那個月已定案的薪資單在哪個身分底下就用哪個（pick 優先，其次其他使用中的）；都沒有＝照 pick 回「尚未結算／定案」
  pick = [pick].concat(pick.ids || []).filter(function (h) { return lineHubPayFinalOf_(h).indexOf(ym) >= 0; })[0] || pick;
  var st = lineHubPaySt_(pick);
  var run = lineHubPayRuns_(pick).filter(function (r) { return String(r.ym) === ym; })[0];
  if (!run || String(run.status) !== 'final') return { ok: true, ym: ym, name: pick.me.name, ready: false, message: run ? '本月薪資結算中，尚未定案' : '本月薪資尚未結算' };
  var items = payRead('item').filter(function (i) {
    return String(i.ym) === ym && String(i.emp_id) === String(pick.me.emp_id) && payStore(i.store) === st;
  });
  return { ok: true, ym: ym, name: pick.me.name, ready: true, result: payRunItemsToResult(run, items), payday: payConfig().payday };
}
/** 薪資卡的「剩餘特休（截至今日）」原始資料 {left_h, quota_h, pe}（形狀同 payMyPayslipFor_ 的 annual，lineHubAnnual_ 吃得下）。
 *  ym 與假別額度卡同一個語意＝查詢當下的台北月份，所以不管看哪個月的薪資單，特休都是「截至今日」。
 *  只取本人那一筆（payAnnualInfo(ym, 店)[工號]）；payAnnualInfo 會算全店、掃各店 leave 分頁，很慢，所以快取：
 *  'payann:<工號>:<店>:<日期>' 到當日午夜（CacheService 最長 6 小時，與 lineHubAnnualNote_ 同一套 TTL）。沒有特休資料（計時、沒到職日）也記（'0'）。
 *  取失敗（拋錯）＝回 null、不顯示那一列，並記 10 分鐘（'x'）避免每按一次都再慢一次；任何情況都不拋錯，絕不能拖垮薪資明細。 */
var LINE_HUB_PAY_ANNUAL_FAIL_TTL = 600;
function lineHubPayAnnualRaw_(pick) {
  try {
    var eid = String(pick.me.emp_id), st = lineHubPaySt_(pick);
    // 現在時間只取這一次：認人、快取鍵、算特休都用同一天推出來的月份。分開取的話，查詢剛好跨過月底午夜會用舊月認人、用新月算，離職的人看到現職那位的（2026-12-31 外部審查第 4 輪）
    var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd'), ym = today.slice(0, 7);
    // 已離職、工號給了別人用：快取與 payAnnualInfo 都只認工號，會拿到現職那位的 → 不列（要在讀快取之前，也不寫快取；2026-12-30）
    if (typeof payAnnualNotMine_ === 'function' && payAnnualNotMine_(pick.me, st, ym)) return null;
    var c = CacheService.getScriptCache(), key = 'payann:' + eid + ':' + st + ':' + today, hit = null;
    try { hit = c.get(key); } catch (e) { hit = null; }
    if (hit) { if (hit === '0' || hit === 'x') return null; try { return JSON.parse(hit); } catch (e) { /* 重查 */ } }
    var raw = null, ttl;
    try {
      var a = payAnnualInfo(ym, st)[eid];
      if (a && a.left_h !== null && a.left_h !== undefined && a.left_h !== '' && isFinite(Number(a.left_h)) && /^\d{4}-\d{2}-\d{2}/.test(String(a.pe || ''))) {
        raw = { left_h: Number(a.left_h), quota_h: Number(a.quota_h) || 0, pe: String(a.pe).slice(0, 10) };
      }
      var midnight = new Date(today + 'T00:00:00+08:00').getTime() + 86400000;
      ttl = Math.max(60, Math.min(21600, Math.floor((midnight - Date.now()) / 1000)));
    } catch (e) { try { c.put(key, 'x', LINE_HUB_PAY_ANNUAL_FAIL_TTL); } catch (e2) { /* 沒快取就算了 */ } return null; }
    try { c.put(key, raw ? JSON.stringify(raw) : '0', ttl); } catch (e) { /* 沒快取就算了 */ }
    return raw;
  } catch (e) { return null; }
}
/** annual → 顯示用 {left_h, quota_h, last, md}；沒有特休資料（沒有 annual、沒到職日算不出區間、left_h 不是數字）回 null。 */
function lineHubPayAnnualView_(a) {
  if (!a || a.left_h === null || a.left_h === undefined || a.left_h === '' || !isFinite(Number(a.left_h))) return null;
  return lineHubAnnual_(a);
}
/** 這個人已定案的薪資月份（新到舊，最多 LINE_HUB_PAY_MONTHS 個）。店別照 payMyPayslipFor_：主檔為準；同一支 LINE 的其他身分一起列。 */
var LINE_HUB_PAY_MONTHS = 12;
function lineHubPayFinalMonths_(pick) {
  var seen = {};
  return [pick].concat(pick.ids || []).reduce(function (a, h) { return a.concat(lineHubPayFinalOf_(h)); }, [])
    .filter(function (y) { if (seen[y]) return false; seen[y] = true; return true; })
    .sort().reverse().slice(0, LINE_HUB_PAY_MONTHS);
}

var LINE_HUB_NO_PAYROLL_TEXT = '查不到你的薪資資料，請找店長確認。';
function lineHubPayText_(userId, pre) {
  var j = pre === undefined ? lineHubPayslipFor_(userId) : pre;
  if (!j) return lineHubMine_(userId, null, true).length ? LINE_HUB_NO_PAYROLL_TEXT : LINE_HUB_NOT_BOUND_TEXT;
  if (!j.ok) return '查不到你的薪資資料，請找店長確認。';
  var t = '💰 ' + j.ym.replace('-', ' 年 ') + ' 月薪資\n';
  var an = lineHubPayAnnualView_(j.annual), anLine = an ? '\n剩餘特休（截至今日）：' + an.left_h + ' H（' + an.md + ' 到期）' : '';
  if (!j.ready) return t + (j.message || '尚未結算') + anLine + '\n（結算定案後這裡就會顯示明細）';
  var res = j.result || {};
  var nf = function (v) { return Math.round(Number(v) || 0).toLocaleString('en-US'); };
  t += '實付：' + nf(res.net) + ' 元\n應發：' + nf(res.gross) + ' 元｜扣款：' + nf(res.deduction) + ' 元';
  if (j.payday) t += '\n發薪日：' + j.payday;
  return t + anLine + '\n（完整明細請找店長或從打卡頁「我的薪資」查看）';
}

/* ── 薪資卡片（Eason 2026-10-08 選 C：LINE Flex 卡片，實付放最上面、金額靠右）──
 * 項目與網頁版「我的薪資」（clock.html payLine）同一份資料、同一套小字（數量 H × 單價）。
 * 尚未結算／定案、沒綁定、店家沒接薪資 → 照舊回文字。 */
var LINE_HUB_HOURLY_KEYS = ['overtime', 'shortfall_hours', 'personal_leave', 'sick_leave', 'menstrual_leave',
                            'disaster_leave', 'hourly_wage', 'pt_attend_plus', 'pt_tenure_plus',
                            'comp_bank', 'comp_expire', 'ot_w43', 'ot_w53', 'ot_rest', 'ot_rdo_h', 'pt_annual'];   // 與 clock.html HOURY 相同（補休兩列 2026-10-09 加；逐日加班 2026-11-06 加）
function lineHubNf_(v) { return Math.round(Number(v) || 0).toLocaleString('en-US'); }
function lineHubR2_(v) { return Math.round((Number(v) || 0) * 100) / 100; }
function lineHubPayLineSub_(x) {
  if (x.qty === null || x.qty === undefined) return '';
  // 健保費有眷屬時 qty＝口數（含本人）：「4 口 × 500」（2026-12-07，同 clock.html payLine）
  return lineHubR2_(x.qty) + (x.item_key === 'health_ins' ? ' 口' : (LINE_HUB_HOURLY_KEYS.indexOf(x.item_key) !== -1 ? 'H' : '')) +
         (x.rate ? ' × ' + (+x.rate).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '');
}
/** LINE Flex 的 text 不收空字串（整則回覆會 400、同仁收不到），所有顯示字串都過這支 */
function lineHubTxt_(v) { var t = (v === null || v === undefined) ? '' : String(v); return t === '' ? '—' : t; }
function lineHubHours_(v) { var n = Number(v); return isFinite(n) ? lineHubR2_(n) + ' H' : '—'; }
var LINE_HUB_WARN_COLOR = '#c22a12';
function lineHubFlexRow_(label, value, opts) {
  opts = opts || {};
  var left = { type: 'box', layout: 'vertical', flex: 5, contents: [
    { type: 'text', text: lineHubTxt_(label), size: 'sm', color: opts.muted ? '#8a817a' : '#222222', wrap: true }] };
  // warn：小字改紅色（出勤異常，2026-10-09）
  if (opts.sub) left.contents.push({ type: 'text', text: opts.sub, size: 'xxs', color: opts.warn ? LINE_HUB_WARN_COLOR : '#8a817a', wrap: true, weight: opts.warn ? 'bold' : 'regular' });
  return { type: 'box', layout: 'horizontal', margin: 'sm', contents: [left,
    { type: 'text', text: lineHubTxt_(value), size: 'sm', align: 'end', flex: 3, wrap: true, color: opts.muted ? '#8a817a' : '#222222',
      weight: opts.bold ? 'bold' : 'regular' }] };
}
/* 2026-10-09 Eason 選 A：分區塊＋淡色系（實付淡綠／工時淡藍／加項淡黃／扣項淡紅／其他淡灰），每區整塊淡色底。
 * 項目、金額、小字規則都不變（與網頁「我的薪資」一致），只改排版。 */
var LINE_HUB_PAY_TONE = {
  net:   { bg: '#eaf6ee', fg: '#1e7d4f', sub: '#5f7a6b' },
  hours: { bg: '#edf3fa', fg: '#2b5c8a' },
  earn:  { bg: '#fdf7e6', fg: '#8a6100', line: '#ecdcae' },
  ded:   { bg: '#fcefed', fg: '#b03a26', line: '#efc9c2' },
  misc:  { bg: '#f4f4f2', fg: '#6b6b66' },
};
function lineHubPaySection_(key, title, rows) {
  var t = LINE_HUB_PAY_TONE[key];
  return { type: 'box', layout: 'vertical', margin: 'md', backgroundColor: t.bg, cornerRadius: '10px', paddingAll: '10px',
           contents: [{ type: 'text', text: title, size: 'xs', weight: 'bold', color: t.fg }].concat(rows) };
}
function lineHubPayFlex_(j) {
  var res = j.result || {};
  var ymLabel = parseInt(String(j.ym).slice(5, 7), 10) + ' 月薪資';
  var T = LINE_HUB_PAY_TONE;
  var body = [{ type: 'box', layout: 'vertical', margin: 'none', backgroundColor: T.net.bg, cornerRadius: '10px', paddingAll: '12px', contents: [
    { type: 'text', text: '實付金額', size: 'xs', color: T.net.fg },
    { type: 'text', text: 'NT$ ' + lineHubNf_(res.net), size: 'xxl', weight: 'bold', color: T.net.fg },
    { type: 'text', text: '應收 ' + lineHubNf_(res.gross) + '　－　應付 ' + lineHubNf_(res.deduction), size: 'xxs', color: T.net.sub, margin: 'xs' }] }];
  var hours = [lineHubFlexRow_('核定工時', lineHubHours_(res.total_hours))];
  if (res.support_hours) hours.push(lineHubFlexRow_('跨店支援時數', lineHubHours_(res.support_hours)));
  if (res.base_hours !== null && res.base_hours !== undefined && res.base_hours !== '') hours.push(lineHubFlexRow_('基本工時', lineHubHours_(res.base_hours)));
  if (res.ot_paid_hours) hours.push(lineHubFlexRow_('計薪加班', lineHubHours_(res.ot_paid_hours)));
  // 剩餘特休（2026-12-10，與網頁「我的薪資」同一個資料、同樣放在工時區）：j.annual 由 lineHubPayCard_ 另外取（有快取），沒有就不列
  var an = lineHubPayAnnualView_(j.annual);
  if (an) hours.push(lineHubFlexRow_('剩餘特休（截至今日）', lineHubHours_(an.left_h), { sub: an.md + ' 到期' }));
  body.push(lineHubPaySection_('hours', '工時', hours));
  // 與網頁「我的薪資」（clock.html payLine）一致：0 元也照列——薪資引擎刻意保留「事假 8H $0」「全勤獎金（遲到 N 次）$0」
  // 這類資訊列（Payroll.gs 註解：該扣卻扣到 0 必須照印），兩邊才對得起來（Flex 審查 #3）
  var earn = (res.earn || []).map(function (x) { return lineHubFlexRow_(x.item_label, lineHubNf_(x.amount), { sub: lineHubPayLineSub_(x) }); });
  earn.push({ type: 'separator', margin: 'md', color: T.earn.line });
  earn.push(lineHubFlexRow_('應收合計', lineHubNf_(res.gross), { bold: true }));
  body.push(lineHubPaySection_('earn', '加項', earn));
  // 扣項金額與網頁一致：不加負號、不取絕對值（手動補發是負的扣項，取絕對值會變成多扣）（Flex 審查 #4）
  var deds = res.ded || [];
  var ded = deds.length ? deds.map(function (x) { return lineHubFlexRow_(x.item_label, lineHubNf_(x.amount), { sub: lineHubPayLineSub_(x) }); })
                        : [lineHubFlexRow_('無', '—', { muted: true })];
  ded.push({ type: 'separator', margin: 'md', color: T.ded.line });
  ded.push(lineHubFlexRow_('應付合計', lineHubNf_(res.deduction), { bold: true }));
  body.push(lineHubPaySection_('ded', '扣項', ded));
  if (j.payday) {
    var pd = String(j.payday);
    body.push(lineHubPaySection_('misc', '其他', [lineHubFlexRow_('發薪日', /^\d+$/.test(pd) ? '每月 ' + pd + ' 日' : pd, { muted: true })]));
  }
  return {
    type: 'flex',
    altText: ymLabel + '明細已送達',   // 推播預覽／鎖屏不露金額（Flex 審查 #9）
    contents: {
      type: 'bubble', size: 'mega',
      header: { type: 'box', layout: 'horizontal', backgroundColor: '#ffffff', paddingAll: '12px', paddingBottom: '4px', contents: [
        { type: 'text', text: ymLabel, weight: 'bold', color: '#222222', size: 'md' },
        { type: 'text', text: '已定案', align: 'end', color: '#1e7d4f', size: 'sm' }] },
      body: { type: 'box', layout: 'vertical', paddingAll: '14px', paddingTop: '6px', contents: body },
    },
  };
}
/** （2026-10-08 起 webhook 改用 lineHubPayCard_；這支留作文字版備用與測試用）「薪資明細」：已定案 → 卡片；其他情況 → 文字 */
function lineHubPayMessage_(userId) {
  var j = lineHubPayslipFor_(userId);
  if (j && j.ok && j.ready) return lineHubPayFlex_(j);
  return lineHubPayText_(userId, j);
}

/* 特休（2026-10-09 Eason）：payMyPayslipFor_ 的 annual {days, quota_h, used_h, left_h, ps, pe}，pe 不含（最後一天＝pe 前一天）。
   假別額度卡第一列放特休；正職只有特休額度時，舊版會說「沒有需要顯示的額度」——改掉。 */
function lineHubMd_(d) { return parseInt(String(d).slice(5, 7), 10) + '/' + parseInt(String(d).slice(8, 10), 10); }
/** annual → {left_h, quota_h, last, md}；沒有特休（計時同仁、或資料不全）回 null。 */
function lineHubAnnual_(a) {
  if (!a || !/^\d{4}-\d{2}-\d{2}/.test(String(a.pe || ''))) return null;
  var r1 = function (v) { return Math.round((Number(v) || 0) * 10) / 10; };
  var last = payDayBefore(String(a.pe).slice(0, 10));
  return { left_h: r1(a.left_h), quota_h: r1(a.quota_h), last: last, md: lineHubMd_(last) };
}
/** 生理假用「次」顯示（2026-11-18 Eason，跟 LINE 申請頁、打卡頁同一個口徑）：回已請次數；不是生理假或沒有上限＝null（照時數顯示）。
 *  舊薪資沒有 used_n 就用時數÷8（一次＝8 小時）。 */
function lineHubMensTimes_(q) {
  if (!q || String(q.name) !== '生理假' || q.cap_days == null) return null;
  return q.used_n != null ? Number(q.used_n) : Math.round((Number(q.used_h) || 0) / 8);
}
function lineHubLeaveText_(userId) {
  var j = lineHubPayslipFor_(userId);
  if (!j) return lineHubMine_(userId, null, true).length ? LINE_HUB_NO_PAYROLL_TEXT : LINE_HUB_NOT_BOUND_TEXT;
  if (!j.ok) return '查不到你的假別資料，請找店長確認。';
  var list = j.leave_quota || [], an = lineHubAnnual_(j.annual), cp = lineHubComp_(j);
  if (!list.length && !an && !cp) return '📅 假別額度\n你目前沒有需要顯示的假別額度（計時同仁不適用特休等額度）。';
  var r1 = function (v) { return Math.round((Number(v) || 0) * 10) / 10; };
  var head = an ? '・特休假：剩 ' + an.left_h + ' 小時（共 ' + an.quota_h + ' 小時，' + an.md + ' 到期，未休完依法折算工資）\n' : '';
  if (cp) head += '・本月補休：' + lineHubCompLine_(cp) + '（每月結算，剩的照加班費發）\n';
  return '📅 今年假別額度（已請／剩餘）\n' + head + list.map(function (q) {
    var n = lineHubMensTimes_(q);
    if (n != null) return '・' + q.name + '：' + (n ? '已請 ' + n + ' 次' : '未請過') + '｜' + (q.cap_days - n > 0 ? '剩 ' + (q.cap_days - n) + ' 次／上限 ' + q.cap_days + ' 次' : '已用完') + '（一天算一次、每月一次）';
    var used = q.used_days ? r1(q.used_h) + 'H' : '未請過';
    var rem = q.cap_days == null ? '無上限' : (q.basis === 'event' ? '每次上限 ' + r1(q.cap_h) + 'H'
      : (q.remain_h < 0 ? '超出 ' + r1(-q.remain_h) + 'H' : r1(q.remain_h) + 'H／上限 ' + r1(q.cap_h) + 'H'));
    return '・' + q.name + '：' + used + '｜' + rem;
  }).join('\n') + '\n（數字來自店長登記的請假紀錄，有出入請找店長）';
}

/* ══════ 卡片式訊息（Eason 2026-10-08：機器人回覆全部改成卡片）══════
 * 共用版型：上方色帶標題（綠＝成功／一般、橘＝失敗或提醒）、內文列（左項目右數值，可帶灰色小字）、整列文字、底部灰字。
 * ⚠ LINE Flex 的 text 不收空字串，一律過 lineHubTxt_。altText 是手機通知預覽，**不放金額與時數**。 */
var LINE_HUB_TONE = { ok: ['#e3f1e8', '#1e7d4f'], warn: ['#fbeee2', '#a15a00'], info: ['#eef2f1', '#2a6b5e'] };
function lineHubFlexText_(text, opts) {
  opts = opts || {};
  var t = { type: 'text', text: lineHubTxt_(text), size: opts.size || 'sm', color: opts.color || '#222222', wrap: true };
  if (opts.margin) t.margin = opts.margin;
  if (opts.bold) t.weight = 'bold';
  return t;
}
/** spec：{title, right?, tone?, alt, hero?:{label,value}, blocks:[ {type:'row',l,r,sub,bold,muted,warn} | {type:'text',text,muted,margin} | {type:'heading',text} | {type:'sep'} ], foot?} */
function lineHubCard_(spec) {
  var tone = LINE_HUB_TONE[spec.tone || 'info'];
  var head = [{ type: 'text', text: lineHubTxt_(spec.title), weight: 'bold', color: tone[1], size: 'md', wrap: true, flex: 3 }];
  if (spec.right) head.push({ type: 'text', text: lineHubTxt_(spec.right), align: 'end', color: tone[1], size: 'sm', flex: 2 });
  var body = [];
  if (spec.hero) {
    body.push({ type: 'text', text: lineHubTxt_(spec.hero.label), size: 'xs', color: '#8a817a' });
    body.push({ type: 'text', text: lineHubTxt_(spec.hero.value), size: 'xxl', weight: 'bold', color: tone[1] });
  }
  (spec.blocks || []).forEach(function (b) {
    if (b.type === 'sep') body.push({ type: 'separator', margin: 'md' });
    else if (b.type === 'heading') {
      var hd = { type: 'text', text: lineHubTxt_(b.text), size: 'xs', color: '#8a817a' };
      if (body.length) hd.margin = 'lg';   // 第一個小標不留上方空白
      body.push(hd);
    }
    else if (b.type === 'text') body.push(lineHubFlexText_(b.text, { color: b.muted ? '#8a817a' : '#222222', margin: b.margin || 'sm', size: b.size }));
    else body.push(lineHubFlexRow_(b.l, b.r, { sub: b.sub, bold: b.bold, muted: b.muted, warn: b.warn }));
  });
  if (spec.foot) { body.push({ type: 'separator', margin: 'md' }); body.push(lineHubFlexText_(spec.foot, { color: '#8a817a', margin: 'md', size: 'xs' })); }
  if (!body.length) body.push(lineHubFlexText_('—'));
  var card = { type: 'flex', altText: lineHubTxt_(String(spec.alt || spec.title).trim()).slice(0, 380),
    contents: { type: 'bubble', size: 'mega',
      header: { type: 'box', layout: 'horizontal', backgroundColor: tone[0], paddingAll: '12px', contents: head },
      body: { type: 'box', layout: 'vertical', paddingAll: '14px', contents: body } } };
  // 按鈕（選填）：每顆按下去＝同仁替自己送出那句文字（message action），機器人再回對應的卡片
  if (spec.buttons && spec.buttons.length) {
    // 按鈕用標準高度、按鈕之間留 12px（2026-10-09 Eason：每一格大一點避免誤按）
    card.contents.footer = { type: 'box', layout: 'vertical', spacing: 'lg', paddingAll: '14px',
      contents: spec.buttons.map(function (b) {
        // b.uri＝開網頁（佈告欄、管理系統公告專區、申請頁）；其餘是 message action
        if (b.uri) return { type: 'button', style: 'primary', color: '#1F4E8C', height: 'md',
                            action: { type: 'uri', label: lineHubTxt_(b.label).slice(0, 20), uri: String(b.uri) } };
        return { type: 'button', style: 'secondary', height: 'md',
                 action: { type: 'message', label: lineHubTxt_(b.label).slice(0, 20), text: lineHubTxt_(b.text).slice(0, 300) } };
      }) };
  }
  // LINE 單張卡片上限 30KB，超過整則被拒收、同仁什麼都收不到：留 2KB 餘裕，超過就退回文字版（審查 #6-2）
  if (JSON.stringify(card).length > 28000 && spec.fallbackText) return spec.fallbackText;
  return card;
}
/** 簡短提示（沒綁定、準備中、按選單…） */
function lineHubNoticeCard_(title, text, tone) {
  return lineHubCard_({ title: title, tone: tone || 'info', alt: title, blocks: [{ type: 'text', text: text }] });
}
/** 打卡結果卡片（與 lineHubPunchText_ 同一份結果物件；小畫面仍顯示文字版） */
function lineHubPunchCard_(r) {
  var label = r.type === 'out' ? '下班' : (r.type === 'in' ? '上班' : '');
  if (r.ok) {
    var blocks = [{ type: 'heading', text: '地點' }, { type: 'text', text: r.store_name, margin: 'xs', size: 'md' }];
    if (r.note) blocks.push({ type: 'text', text: r.note, muted: true });
    if (r.missed) blocks.push({ type: 'sep' }, { type: 'heading', text: '⚠️ 上次漏打卡' }, { type: 'text', text: r.missed, margin: 'xs' });
    var bl = r.bulletin && r.bulletin.titles && r.bulletin.titles.length ? r.bulletin : null;   // 還沒簽的公告（lineHubBulletinFor_）
    if (bl) {
      blocks.push({ type: 'sep' }, { type: 'heading', text: '📢 還沒簽的公告' });
      bl.titles.forEach(function (t) { blocks.push({ type: 'text', text: '・' + t, margin: 'xs' }); });
      if (bl.n > bl.titles.length) blocks.push({ type: 'text', text: '還有 ' + (bl.n - bl.titles.length) + ' 則', muted: true, margin: 'xs' });
      blocks.push({ type: 'text', text: LINE_HUB_BULLETIN_WHERE, muted: true, margin: 'sm', size: 'xs' });   // 2026-11-05 Eason：按鈕縮短，地點寫在內文
    }
    var dz = r.dzy && (r.dzy.s === 'open' || r.dzy.s === 'wait') ? r.dzy : null;   // 管理系統帳號還沒開通（lineHubDzyRemindFor_）
    if (dz) {
      blocks.push({ type: 'sep' }, { type: 'heading', text: dz.s === 'open' ? '🔑 管理系統帳號還沒開通' : '🔑 管理系統開通等審核' });
      blocks.push({ type: 'text', margin: 'xs', text: dz.s === 'open'
        ? '你的同仁編號 ' + dz.e + '。打開管理系統按「第一次使用」，輸入全名就能開通，之後公告、班表、申請都在裡面。'
        : '你的開通申請已送出（同仁編號 ' + dz.e + '），等店長或主管審核。可以請店長到管理系統「我的資料 → 待審核」核准，通過後就能登入。' });
    }
    if (r.greeting) blocks.push({ type: 'sep' }, { type: 'text', text: r.greeting, margin: 'md', size: 'md' });
    if (r.annual_note) blocks.push({ type: 'text', text: r.annual_note, margin: 'md' });
    var spec = { title: label + '打卡成功', right: '✓', tone: 'ok', alt: label + '打卡成功 ' + lineHubHm_(r.ts),
                 hero: { label: '打卡時間', value: lineHubHm_(r.ts) }, blocks: blocks };
    var btns = [];
    if (dz && dz.s === 'open') btns.push({ label: '開通管理系統', uri: LINE_HUB_DZY_CLAIM_URL });
    if (bl) btns.push({ label: '請到公告專區閱讀並簽名', uri: LINE_HUB_BULLETIN_DZY_URL });
    if (btns.length) spec.buttons = btns;
    return lineHubCard_(spec);
  }
  var fb = [{ type: 'heading', text: '原因' }, { type: 'text', text: r.reason }];
  if (r.hint) fb.push({ type: 'heading', text: '怎麼辦' }, { type: 'text', text: r.hint });
  return lineHubCard_({ title: (label || '') + '打卡失敗', tone: 'warn', alt: (label || '') + '打卡失敗', blocks: fb });
}
function lineHubAttendanceCard_(userId) {
  var a = lineHubAttendanceData_(userId);
  if (!a) return lineHubNoticeCard_('還沒綁定', LINE_HUB_NOT_BOUND_TEXT);
  var blocks = [];
  if (!a.lines.length) blocks.push({ type: 'text', text: '最近 7 天沒有打卡紀錄', muted: true });
  a.lines.forEach(function (l, i) {
    if (i) blocks.push({ type: 'sep' });
    blocks.push({ type: 'row', l: l.day + ' ' + (l.segs || '—'), r: l.hrs, sub: l.store + (l.status ? '｜⚠️ ' + l.status : ''), bold: l.hrs !== '待核定', warn: !!l.status });
  });
  if (a.tot) {
    blocks.push({ type: 'heading', text: '核定合計' });
    blocks.push({ type: 'row', l: a.tot.curLabel.replace('核定合計', ''), r: a.tot.curH + ' 小時', sub: a.tot.curP ? '尚有 ' + a.tot.curP + ' 天待核定' : '', bold: true });
    blocks.push({ type: 'row', l: a.tot.prevLabel.replace('核定合計', ''), r: a.tot.prevH + ' 小時', sub: a.tot.prevP ? '尚有 ' + a.tot.prevP + ' 天待核定' : '' });
  }
  var card = lineHubCard_({ title: '最近 7 天出勤', tone: 'info', alt: '最近 7 天出勤紀錄', blocks: blocks,
                            fallbackText: lineHubAttendanceText_(userId) });
  return typeof card === 'string' ? card : lineHubAttendanceMonthButtons_(card, '');
}
function lineHubLeaveCard_(userId) {
  var j = lineHubPayslipFor_(userId);
  if (!j) return lineHubMine_(userId, null, true).length ? lineHubNoticeCard_('假別額度', LINE_HUB_NO_PAYROLL_TEXT, 'warn') : lineHubNoticeCard_('還沒綁定', LINE_HUB_NOT_BOUND_TEXT);
  if (!j.ok) return lineHubNoticeCard_('假別額度', '查不到你的假別資料，請找店長確認。', 'warn');
  var list = j.leave_quota || [], an = lineHubAnnual_(j.annual), cp = lineHubComp_(j);
  if (!list.length && !an && !cp) return lineHubNoticeCard_('假別額度', '你目前沒有需要顯示的假別額度（計時同仁不適用特休等額度）。');
  var r1 = function (v) { return Math.round((Number(v) || 0) * 10) / 10; };
  var blocks = list.map(function (q) {
    var n = lineHubMensTimes_(q);
    if (n != null) return { type: 'row', l: q.name, r: q.cap_days - n > 0 ? '剩 ' + (q.cap_days - n) + ' 次' : '已用完', bold: true,
                            sub: (n ? '已請 ' + n + ' 次' : '未請過') + '・上限 ' + q.cap_days + ' 次・一天算一次、每月一次' };
    var rem = q.cap_days == null ? '無上限' : (q.basis === 'event' ? '每次上限 ' + r1(q.cap_h) + 'H'
      : (q.remain_h < 0 ? '超出 ' + r1(-q.remain_h) + 'H' : '剩 ' + r1(q.remain_h) + 'H'));
    var sub = (q.used_days ? '已請 ' + r1(q.used_h) + 'H' : '未請過') + (q.cap_days != null && q.basis !== 'event' ? '・上限 ' + r1(q.cap_h) + 'H' : '');
    return { type: 'row', l: q.name, r: rem, sub: sub, bold: true };
  });
  // 補休（2026-11-01 改每月加減結算）：正職才出現；放在特休下面
  if (cp) blocks.unshift({ type: 'row', l: '本月補休', r: (cp.balance_h < 0 ? '欠 ' + (-cp.balance_h) : '剩 ' + cp.balance_h) + ' 小時',
                           sub: '加班 ' + cp.ot_h + ' − 補休 ' + cp.used_h + '・每月結算，剩的照加班費發', bold: true, warn: cp.balance_h < 0 });
  if (an) blocks.unshift({ type: 'row', l: '特休假', r: '剩 ' + an.left_h + ' 小時', sub: '共 ' + an.quota_h + ' 小時・' + an.md + ' 到期（未休完依法折算工資）', bold: true });
  return lineHubCard_({ title: '今年假別額度', tone: 'info', alt: '今年假別額度', blocks: blocks,
                        foot: '數字來自店長登記的請假紀錄，有出入請找店長。', fallbackText: lineHubLeaveText_(userId) });
}
/** 薪資明細（2026-10-09 Eason：可看歷月）：預設＝最新已定案月份的明細，底下按鈕列出其他已定案月份；
 *  「薪資明細 yyyy-MM」＝那個月（只給已定案的）。一個月都還沒定案＝提示卡片。 */
function lineHubYmLabel_(ym, curYm) {
  return String(ym).slice(0, 4) === String(curYm).slice(0, 4) ? parseInt(String(ym).slice(5, 7), 10) + ' 月'
       : String(ym).slice(0, 4) + '/' + parseInt(String(ym).slice(5, 7), 10);
}
/** 提示卡（尚未定案、查的月份沒定案）用的「剩餘特休（截至今日）」一列；取不到＝空陣列 */
function lineHubPayAnnualBlocks_(pick) {
  var an = lineHubPayAnnualView_(lineHubPayAnnualRaw_(pick));
  return an ? [{ type: 'row', l: '剩餘特休（截至今日）', r: an.left_h + ' H', sub: an.md + ' 到期', bold: true }] : [];
}
function lineHubPayCard_(userId, wantYm) {
  var pick = lineHubPayPick_(userId);
  if (!pick) return lineHubMine_(userId, null, true).length ? lineHubNoticeCard_('薪資明細', LINE_HUB_NO_PAYROLL_TEXT, 'warn') : lineHubNoticeCard_('還沒綁定', LINE_HUB_NOT_BOUND_TEXT);
  var months = lineHubPayFinalMonths_(pick), cur = currentYmTaipei();
  if (!months.length) {
    var j0 = lineHubPayslipLite_(pick, cur);
    return lineHubCard_({ title: parseInt(cur.slice(5, 7), 10) + ' 月薪資', right: '尚未定案', tone: 'info', alt: '薪資明細',
                          blocks: [{ type: 'text', text: (j0 && j0.message) || '本月薪資尚未結算' }].concat(lineHubPayAnnualBlocks_(pick),
                                   [{ type: 'text', text: '目前還沒有已定案的薪資單，結算定案後這裡就會顯示明細。', muted: true }]) });
  }
  var ym = wantYm || months[0];
  if (months.indexOf(ym) < 0) {
    return lineHubCard_({ title: '薪資明細', tone: 'warn', alt: '薪資明細',
      blocks: [{ type: 'text', text: lineHubYmLabel_(ym, cur) + '的薪資還沒定案，或不在可查詢的範圍（最近 ' + LINE_HUB_PAY_MONTHS + ' 個已定案月份）。' }].concat(lineHubPayAnnualBlocks_(pick)),
      buttons: months.slice(0, 6).map(function (y) { return { label: lineHubYmLabel_(y, cur), text: '薪資明細 ' + y }; }) });
  }
  var j = lineHubPayslipLite_(pick, ym);
  if (!j || !j.ok || !j.ready) return lineHubNoticeCard_('薪資明細', '查不到 ' + lineHubYmLabel_(ym, cur) + '的薪資單，請找店長確認。', 'warn');
  j.annual = lineHubPayAnnualRaw_(pick);   // 剩餘特休（截至今日）：取不到就是 null、卡片不列這一行
  var card = lineHubPayFlex_(j);
  if (!wantYm && months[0] !== cur) {
    card.contents.body.contents.unshift({ type: 'text', text: parseInt(cur.slice(5, 7), 10) + ' 月薪資還沒定案，先給你最近一個已定案的月份。', size: 'xs', color: '#a15a00', wrap: true, margin: 'none' });
    card.contents.body.contents[1].margin = 'md';   // 說明字與實付色塊之間留空
  }
  var others = months.filter(function (y) { return y !== ym; });
  if (others.length) lineHubAddMonthButtons_(card, others.map(function (y) { return { label: lineHubYmLabel_(y, cur), text: '薪資明細 ' + y }; }), '看其他月份');
  return card;
}
/** 卡片底部加月份按鈕：每列 3 顆、標準高度（2026-10-09 Eason：按鈕大一點避免誤按） */
function lineHubAddMonthButtons_(card, btns, heading) {
  var rows = [{ type: 'text', text: heading, size: 'xs', color: '#8a817a' }];
  for (var i = 0; i < btns.length; i += 3) {
    var row = btns.slice(i, i + 3).map(function (b) {
      return { type: 'button', style: 'secondary', height: 'md', flex: 1,
               action: { type: 'message', label: lineHubTxt_(b.label).slice(0, 20), text: lineHubTxt_(b.text).slice(0, 300) } };
    });
    while (row.length < 3) row.push({ type: 'filler' });
    rows.push({ type: 'box', layout: 'horizontal', spacing: 'md', contents: row });
  }
  card.contents.footer = { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '14px', contents: rows };
  return card;
}

/* 出勤紀錄的月份（2026-10-09 Eason：最久看到上個月）：「出勤紀錄 yyyy-MM」＝那個月每天的打卡與核定。
   每天的資料用 buildRecentDays（40 天視窗）：本月用今天當終點，上個月用月底當終點，一定涵蓋整個月。 */
function lineHubLastDay_(ym) {
  var y = parseInt(ym.slice(0, 4), 10), m = parseInt(ym.slice(5, 7), 10);
  return ym + '-' + ('0' + new Date(Date.UTC(y, m, 0)).getUTCDate()).slice(-2);
}
function lineHubAttendanceMonthData_(userId, ym) {
  var mine = lineHubMine_(userId, null, true);
  if (!mine.length) return null;
  var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  var end = ym === today.slice(0, 7) ? today : lineHubLastDay_(ym);
  var wk = ['日', '一', '二', '三', '四', '五', '六'], lines = [], hours = 0, pending = 0;
  mine.forEach(function (m) {
    var ss = lineHubSS_(m.st);
    var events = lineHubDropMirrored_(lineHubSheetRows_(ss, 'events'), mine).map(function (e) { e.ts = normCellTs(e.ts); return e; });
    var amap = buildLatestApprovedMap(lineHubDropMirrored_(lineHubSheetRows_(ss, 'approved'), mine));
    buildRecentDays(events, m.row.emp_id, end, amap).forEach(function (d) {
      if (d.date.slice(0, 7) !== ym) return;
      var segs = (d.segments || []).map(function (g) { return (g.in || '？') + '–' + (g.out || '？'); }).join('、');
      if (d.approved === null || d.approved === undefined) { if (d.date !== today) pending++; }
      lines.push({ k: d.date + m.st.name, store: m.st.name, segs: segs,
        hrs: (d.approved === null || d.approved === undefined) ? '待核定' : '核定 ' + d.approved + 'h',
        day: parseInt(d.date.slice(5, 7), 10) + '/' + parseInt(d.date.slice(8, 10), 10) + '（' + wk[new Date(d.date + 'T12:00:00Z').getUTCDay()] + '）',
        status: lineHubDayStatus_(d) });
    });
    hours += monthlyApprovedTotal(amap, m.row.emp_id, ym);
  });
  lines.sort(function (a, b) { return a.k < b.k ? -1 : a.k > b.k ? 1 : 0; });
  return { ym: ym, lines: lines, hours: Math.round(hours * 100) / 100, pending: pending };
}
function lineHubAttendanceMonthButtons_(card, exceptYm) {
  var cur = currentYmTaipei(), prev = prevYm(cur);
  var b = [{ label: '最近 7 天', text: '出勤紀錄' }, { label: parseInt(cur.slice(5), 10) + ' 月', text: '出勤紀錄 ' + cur },
           { label: parseInt(prev.slice(5), 10) + ' 月', text: '出勤紀錄 ' + prev }];
  // exceptYm：'' ＝目前在「最近 7 天」那張；'yyyy-MM'＝目前在那個月；null＝全部列出
  return lineHubAddMonthButtons_(card, b.filter(function (x) { return x.text !== '出勤紀錄 ' + exceptYm && !(exceptYm === '' && x.text === '出勤紀錄'); }), '看其他期間');
}
function lineHubAttendanceMonthCard_(userId, ym) {
  var cur = currentYmTaipei();
  if (ym !== cur && ym !== prevYm(cur)) {
    return lineHubAttendanceMonthButtons_(lineHubNoticeCard_('出勤紀錄', '出勤紀錄可以查本月和上個月；更早的請找店長。'), null);
  }
  var a = lineHubAttendanceMonthData_(userId, ym);
  if (!a) return lineHubNoticeCard_('還沒綁定', LINE_HUB_NOT_BOUND_TEXT);
  var mLabel = parseInt(ym.slice(5), 10) + ' 月';
  var blocks = [];
  if (!a.lines.length) blocks.push({ type: 'text', text: mLabel + '沒有打卡紀錄', muted: true });
  a.lines.forEach(function (l, i) {
    if (i) blocks.push({ type: 'sep' });
    blocks.push({ type: 'row', l: l.day + ' ' + (l.segs || '—'), r: l.hrs, sub: l.store + (l.status ? '｜⚠️ ' + l.status : ''), bold: l.hrs !== '待核定', warn: !!l.status });
  });
  blocks.push({ type: 'heading', text: '核定合計' });
  blocks.push({ type: 'row', l: mLabel, r: a.hours + ' 小時', sub: a.pending ? '尚有 ' + a.pending + ' 天待核定' : '', bold: true });
  var text = '📋 ' + mLabel + '出勤\n' + (a.lines.length ? a.lines.map(function (l) { return l.day + ' ' + (l.segs || '—') + '｜' + l.hrs + (l.status ? '｜⚠️ ' + l.status : ''); }).join('\n') : '沒有打卡紀錄') +
             '\n\n核定合計 ' + a.hours + ' 小時' + (a.pending ? '，尚有 ' + a.pending + ' 天待核定' : '');
  var card = lineHubCard_({ title: mLabel + '出勤', tone: 'info', alt: mLabel + '出勤紀錄', blocks: blocks, fallbackText: text });
  return typeof card === 'string' ? card : lineHubAttendanceMonthButtons_(card, ym);
}

/* ── 打卡求助：故障排除步驟（2026-10-09 Eason 指定：打卡失敗時自動回覆簡易操作手冊）──
   打卡畫面失敗時多一顆「看排除步驟」，按下＝同仁送出「打卡求助：<類別>」，機器人回對應那張卡；
   只打「打卡求助」＝回目錄（每類一顆按鈕）。⚠ 類別名稱與 clock-line.html 的 offerHelp() 一致，改一邊要改另一邊。 */
var LINE_HUB_HELP = {
  '定位權限': { title: 'LINE 沒有定位權限', steps: [
    ['iPhone', '設定 › LINE › 位置 → 選「使用 App 期間」，並打開「精確位置」'],
    ['安卓', '設定 › 應用程式 › LINE › 權限 › 位置 → 「僅在使用時允許」，並打開「使用精確位置」'],
    ['然後', '回到聊天室，重新按選單「打卡」'] ] },
  '定位抓不到': { title: '定位抓不到', steps: [
    ['1', '確認手機的「定位服務」是開的（iPhone：設定 › 隱私權與安全性 › 定位服務；安卓：下拉選單的「位置」）'],
    ['2', '打開 Wi‑Fi（不用連上任何網路，有開就能幫忙定位）'],
    ['3', '關掉「低耗電／省電模式」，走到門口或窗邊'],
    ['4', '等 10 秒，按畫面上的「重新定位」'],
    ['5', '還是一直「定位中」：把手機重新開機，再從選單按「打卡」'],
    ['6', '都不行：請值班主管在管理系統「考勤管理 → 核定工時」按「打卡 QR」，用 LINE 掃描打卡'] ] },
  '定位不準': { title: '定位不準（位置飄、誤差大）', steps: [
    ['1', '打開「精確位置」（iPhone：設定 › LINE › 位置；安卓：LINE 權限 › 位置）'],
    ['2', '打開 Wi‑Fi：室內靠 Wi‑Fi 定位比較準，不用連線'],
    ['3', '地圖上你的點跳到很遠（Wi‑Fi 偏移）：改成關掉 Wi‑Fi、走到門口用 GPS 再試'],
    ['4', '等 10～20 秒讓定位穩定，再按「重新定位」'],
    ['5', '還是不準：把手機重新開機再試一次'],
    ['6', '都不行：請值班主管在管理系統「考勤管理 → 核定工時」按「打卡 QR」，用 LINE 掃描打卡'] ] },
  '不在範圍': { title: '系統說你不在打卡範圍', steps: [
    ['1', '確認人真的在店裡（不是停車場、隔壁或路上）'],
    ['2', '人在店裡還是不行：照「定位不準」的步驟開精確位置與 Wi‑Fi，再按「重新定位」'],
    ['3', '一直不行：請值班主管在管理系統「考勤管理 → 核定工時」按「打卡 QR」，用 LINE 掃描打卡，不要連按'] ] },
  '網路不穩': { title: '連線失敗／網路不穩', steps: [
    ['1', '先看「出勤紀錄」今天有沒有剛才那筆，有就不用再打'],
    ['2', '換網路：Wi‑Fi 不穩就關掉改用行動網路，反過來也一樣；有開 VPN 先關掉'],
    ['3', '關掉打卡畫面，從選單重新按「打卡」'],
    ['4', '還是不行：先用舊的專屬打卡連結打卡，並告訴值班主管'] ] },
  '新手機': { title: '這支手機還沒被核准', steps: [
    ['原因', '系統第一次看到這支手機（換手機、重灌 LINE 都會發生），要主管核准'],
    ['怎麼辦', '請值班主管到管理系統「考勤管理 → 裝置核准」按核准'],
    ['這筆卡', '已經記下來了（待核准），核准後就算數，不用重打'] ] },
  '綁定': { title: 'LINE 帳號綁定有問題', steps: [
    ['1', '關掉打卡畫面，從選單重新按「打卡」再試一次'],
    ['2', '還是說「沒有認得你的 LINE 帳號」：請值班主管到管理系統「考勤管理 → 員工名冊」的「LINE 綁定紀錄」解除綁定，再重新輸入全名綁一次'],
    ['3', '這段時間先用舊的專屬打卡連結打卡'] ] },
  '置頂': { title: '把「鼎兆元打卡」置頂', steps: [
    ['為什麼', '聊天室很多時，置頂後每次打卡不用再找'],
    ['iPhone', '聊天列表把「鼎兆元打卡」往右滑 → 點圖釘'],
    ['安卓', '聊天列表長按「鼎兆元打卡」→ 選「置頂」'] ] },
};
var LINE_HUB_HELP_ORDER = ['網路不穩', '定位抓不到', '定位不準', '不在範圍', '定位權限', '新手機', '綁定', '置頂'];

function lineHubHelpCard_(key) {
  var h = LINE_HUB_HELP[key];
  if (!h) {
    return lineHubCard_({ title: '🛠 打卡遇到問題？', tone: 'info', alt: '打卡求助',
      blocks: [{ type: 'text', text: '選一個最像你遇到的狀況，會告訴你怎麼排除：' }],
      buttons: LINE_HUB_HELP_ORDER.map(function (k) { return { label: LINE_HUB_HELP[k].title, text: '打卡求助：' + k }; }) });
  }
  var blocks = [];
  h.steps.forEach(function (st, i) {
    if (i) blocks.push({ type: 'sep' });
    blocks.push({ type: 'heading', text: st[0] });
    blocks.push({ type: 'text', text: st[1], margin: 'xs' });
  });
  return lineHubCard_({ title: '🛠 ' + h.title, tone: 'warn', alt: '打卡求助：' + h.title, blocks: blocks,
    foot: '都試過還是不行：先用舊的專屬打卡連結，並告訴值班主管。',
    buttons: [{ label: '其他狀況', text: '打卡求助' }] });
}

/** 打字「佈告欄」時回這張卡片給連結。2026-11-05 Eason：改連管理系統公告專區（與圖文選單、打卡卡片同一個地方）。 */
function lineHubBulletinCard_() {
  return lineHubCard_({ title: '📌 公告專區', tone: 'info', alt: '公告專區',
    blocks: [{ type: 'text', text: '公司公告在管理系統的公告專區，看完要手寫簽名確認已讀。' }],
    buttons: [{ label: '打開公告專區', uri: LINE_HUB_BULLETIN_DZY_URL }] });
}

/** 「重設密碼」（2026-10-25，LINE 登入管理系統）：回一張按鈕卡片，按鈕開 LIFF（?m=reset）。
 *  LIFF 網址在指令碼屬性 DZY_LINE_LIFF_URL；沒設＝回文字「這個功能準備中」。只用 reply（不吃推播額度）。 */
function lineHubDzyCard_() {
  var base = '';
  try { base = String(PropertiesService.getScriptProperties().getProperty('DZY_LINE_LIFF_URL') || '').trim(); } catch (e) { base = ''; }
  if (!base) return '這個功能準備中';
  var uri = base + (base.indexOf('?') >= 0 ? '&' : '?') + 'm=reset';
  return lineHubCard_({ title: '🔑 重設密碼', tone: 'info', alt: '重設密碼',
    blocks: [{ type: 'text', text: '按下面的按鈕，用這個 LINE 帳號重設管理系統密碼。' }],
    buttons: [{ label: '重設密碼', uri: uri }] });
}

// 2026-10-09 選單改版（打卡／出勤紀錄／出勤班表／加班請假／薪資明細／佈告欄）；舊選單的字句仍保留可打字查
var LINE_HUB_TEXT_COMMANDS = {
  '出勤紀錄': lineHubAttendanceCard_,
  '薪資明細': lineHubPayCard_,
  '假別額度': lineHubLeaveCard_,
  '加班申請': function () { return lineHubReqCard_('ot'); },
  '請假申請': function () { return lineHubReqCard_('leave'); },
  '出差申請': function () { return lineHubReqCard_('trip'); },
  '忘打卡': function () { return lineHubReqCard_('miss'); },
  '忘打卡申請': function () { return lineHubReqCard_('miss'); },
  '我的申請': function () { return lineHubReqCard_('mine'); },
  '加班請假': function () { return lineHubReqCard_(''); },
  '意見回饋': function () { return lineHubNoticeCard_('意見回饋', '有任何建議，直接在聊天室打「建議：」加上你的想法送出就可以，例如：\n建議：打卡畫面字可以再大一點'); },
  '出勤班表': function () { return lineHubSchedCard_(); },   // 2026-10-10 接排班系統（Sched.gs）
  '佈告欄': lineHubBulletinCard_,
  '重設密碼': function () { return lineHubDzyCard_(); },
};

/** LINE webhook（Code.gs doPost 看到 body.events 就轉來這裡）。 */
/** 本官方帳號的 bot userId（webhook 的 destination 必須等於它）。部署時由 patch_line_hub.py 寫進
 *  LineHubConfig.js（LINE_HUB_BOT_USER_ID）；沒有才即時查一次並快取 6 小時。 */
function lineHubBotUserId_() {
  if (typeof LINE_HUB_BOT_USER_ID !== 'undefined' && LINE_HUB_BOT_USER_ID) return String(LINE_HUB_BOT_USER_ID);
  var c = CacheService.getScriptCache(), v = c.get('lh_bot_uid');
  if (v) return v;
  var token = (typeof LINE_HUB_BOT_TOKEN !== 'undefined') ? LINE_HUB_BOT_TOKEN : '';
  if (!token) return '';
  try {
    var r = UrlFetchApp.fetch('https://api.line.me/v2/bot/info', { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
    v = String((JSON.parse(r.getContentText()) || {}).userId || '');
  } catch (e) { v = ''; }
  if (v) c.put('lh_bot_uid', v, 21600);
  return v;
}

function handleLineWebhook_(body) {
  // Apps Script 讀不到 LINE 簽章標頭，所以：destination 要是本帳號、只回 1 對 1 私訊（群組裡打「薪資明細」不能回到群組）、
  // 每人每分鐘最多 20 則（偽造請求也只能拿無效的回覆權杖，什麼都送不出去；節流是防它拖垮後端）（v2 審查 #4）
  // fail-closed：查不到本帳號 userId、或請求沒帶／帶錯 destination，一律不處理（v2 審查 N1）
  var bot = lineHubBotUserId_();
  if (!bot || String(body.destination || '') !== bot) return { ok: true, ignored: 'destination' };
  // 全站每分鐘上限按「事件」算，單一請求最多處理 10 個事件（LINE 正常一次只送幾個），防一個請求塞上百個放大（v2 審查 N6）
  var deferred = [];
  (body.events || []).slice(0, 10).forEach(function (ev) {
    if (lineHubThrottled_('wh', '*all*', 300, 60)) return;
    // 群組／join／leave 事件先收起來，私訊全部處理完才交給考勤異常提醒（AttAlert.gs），不拖慢打卡
    if (ev && ev.source && ev.source.type && ev.source.type !== 'user') { deferred.push(ev); return; }
    try {
      if (ev.type !== 'message' || !ev.message || ev.message.type !== 'text') return;
      if (!ev.source || ev.source.type !== 'user') return;
      var userId = ev.source.userId;
      if (!userId) return;
      if (lineHubThrottled_('wh', userId, 20, 60)) return;
      var text = String(ev.message.text || '').trim();
      // 簽核通知綁定（ApvBind.gs，2026-12-23）：只有文字完全是「綁定簽核通知 DZY###」「解除簽核通知」且 APV_BIND_ON 為 '1' 才攔下；其他私訊（打卡、申請…）完全照下面原本流程
      if (typeof apvBindTry_ === 'function' && apvBindTry_(ev, 'dm')) return;
      if (text === '打卡' || LINE_HUB_TEXT_COMMANDS[text] || /^(出勤紀錄|薪資明細)\s*\d{4}-\d{2}$/.test(text)) lineHubLoading_(userId);
      if (text === '打卡') {
        var r = lineHubTakeStash_(userId) || lineHubLatestPunch_(userId);
        if (r && r.ok) {
          r.annual_note = lineHubAnnualNote_(userId, r.ts);   // 特休快到期提醒（一天最多一次；查不到就不提）
          r.bulletin = lineHubBulletinFor_(userId);           // 還沒簽的公告（佈告欄每 5 分鐘送來；讀不到就不提）
          r.dzy = lineHubDzyRemindFor_(userId);               // 管理系統帳號還沒開通（管理系統每 15 分鐘送來；讀不到就不提）
        }
        lineHubReply_(ev.replyToken, [
          r && r.unreadable ? lineHubNoticeCard_('打卡', '剛才那筆暫時查不到（店家系統忙碌）。打卡畫面顯示成功就是成功，可按選單「出勤紀錄」確認。', 'warn')
          : r ? lineHubPunchCard_(r)
          : lineHubNoticeCard_('打卡', '請按下方選單的「打卡」，打卡要用手機定位，直接打字不會記錄。')]);
        return;
      }
      if (text === '打卡求助' || text.indexOf('打卡求助：') === 0) {
        lineHubReply_(ev.replyToken, [lineHubHelpCard_(text.slice('打卡求助：'.length).trim())]);
        return;
      }
      if (text.indexOf('申請已送出：') === 0) {   // 申請頁送出後代同仁傳的（只回給他自己看，內容照抄不另查）
        lineHubReply_(ev.replyToken, [lineHubCard_({ title: '⏳ 申請已送出', tone: 'warn', alt: '申請已送出，等主管審核',
          blocks: [{ type: 'text', text: text.slice('申請已送出：'.length).slice(0, 120) }, { type: 'text', text: '等值班主管審核。結果在「我的申請」，下次打卡時也會告訴你。', muted: true }],
          buttons: [{ label: '我的申請', uri: LINE_HUB_LIFF_URL + '?view=req&tab=mine' }] })]);
        return;
      }
      if (/^建議\s*[:：]/.test(text)) {
        lineHubReply_(ev.replyToken, [lineHubFeedback_(userId, text.replace(/^建議\s*[:：]\s*/, ''))]);
        return;
      }
      var mm = /^(出勤紀錄|薪資明細)\s*(\d{4}-\d{2})$/.exec(text);
      if (mm) {
        lineHubReply_(ev.replyToken, [mm[1] === '出勤紀錄' ? lineHubAttendanceMonthCard_(userId, mm[2]) : lineHubPayCard_(userId, mm[2])]);
        return;
      }
      var fn = LINE_HUB_TEXT_COMMANDS[text];
      if (fn) { lineHubReply_(ev.replyToken, [fn(userId)]); return; }
    } catch (e) {
      try { lineHubReply_(ev.replyToken, [lineHubNoticeCard_('系統忙碌', '請稍後再試一次。', 'warn')]); } catch (e2) {}
    }
  });
  // 考勤異常提醒（AttAlert.gs）：只處理綁定的行政群組與 join／leave／綁定口令；每個事件各自隔離，出任何錯都只記 log
  if (typeof attAlertOnEvent_ === 'function') {
    deferred.forEach(function (ev) {
      try { attAlertOnEvent_(ev); } catch (eAtt) { console.error('attAlertOnEvent_ 失敗（不影響打卡）：' + eAtt); }
    });
  }
  return { ok: true };
}

/* ══ 打卡等待秒數（2026-10-12 Eason 要量「按下打卡到看到成功」實際要幾秒）══
   打卡畫面在「已經顯示結果之後」用 sendBeacon 背景送一筆過來（不等回應），同仁不會多等。
   一律寫光復試算表 punch_timing 分頁，不寫各店打卡表（各店打烊尖峰會互搶同一份試算表）。
   只記工號不記姓名；毫秒數只收 0～10 分鐘的整數，其他欄位走白名單，網址被拿去亂灌也只會多幾列沒意義的數字。 */
var LINE_PUNCH_TIMING_SHEET = 'punch_timing';
var LINE_PUNCH_TIMING_HEADERS = ['ts', 'store', 'emp_id', 'type', 'outcome', 'status', 'total_ms', 'geo_ms', 'server_ms', 'refix', 'qr', 'accuracy_m',
  // 後端各步驟毫秒數（2026-10-12 加在最後，舊列留白）：驗身分／讀名冊／讀打卡表／寫入／事後提醒
  'srv_verify_ms', 'srv_roster_ms', 'srv_read_ms', 'srv_write_ms', 'srv_extra_ms',
  // LINE 打卡快速通道（2026-10-16 加在最後，~/mala-clock-relay plan v2）：這次按鍵編號、畫面有沒有採用 mini 預判、mini 預判結果與花幾毫秒
  'req_id', 'route', 'predict', 'predict_ms',
  // 開頁秒數（2026-11-16，Eason「點開到成功 5 秒內」，加在最後）：按鍵亮起那一刻、按下那一刻（都從點開起算）、開頁狀態是誰先回的
  'open_ready_ms', 'press_ms', 'st_src'];
var LINE_OPEN_TIMING_SHEET = 'open_timing';
/* 開頁秒數（一次開頁一列，沒打卡、開頁失敗也記）：都是從點開起算的毫秒數。
   liff_ms＝LINE 登入好；geo_ms＝定位好；st_ms＝開頁狀態回來；ready_ms＝按鍵亮起；conf_ms＝問到 mini 正本名單；
   g_ms／mini_ms＝Google／mini 各自回開頁狀態花多久。
   st_src＝mini／google（誰先回）；st_match＝兩邊都回來時內容一不一樣（same／diff）；pre＝有沒有趁定位時先讀；via＝連 mini 走 gw（櫃台）／direct（直連）。 */
var LINE_OPEN_TIMING_HEADERS = ['ts', 'store', 'emp_id', 'outcome', 'status', 'liff_ms', 'geo_ms', 'st_ms', 'ready_ms', 'conf_ms',
  'st_src', 'st_match', 'pre', 'via', 'accuracy_m', 'g_ms', 'mini_ms',
  // 定位先粗後精（2026-11-17，加在最後；同一天起定位提前到與 LINE 登入同時，geo_ms 可能小於 liff_ms）：第一筆位置幾毫秒到、那一筆誤差幾公尺、按鍵是不是靠粗略位置（誤差 40～100 公尺）先放行的
  'fix1_ms', 'fix1_acc', 'coarse'];
var LINE_OPEN_TIMING_OUTCOMES = ['ready', 'fail'];
var LINE_OPEN_TIMING_SRC = ['mini', 'google'];
function lineOpenTimingPick_(v, list) { return list.indexOf(String(v)) >= 0 ? String(v) : ''; }
var LINE_PUNCH_TIMING_ROUTES = ['predicted', 'plain', 'off', 'mini', 'mini_fallback'];   // mini＝G＋備援 mini 正本寫的、mini_fallback＝等不到 mini 改送 Google（2026-11-15）
var LINE_PUNCH_TIMING_PREDICTS = ['ok', 'blocked', 'unknown', 'none'];
var LINE_PUNCH_TIMING_STEPS = ['verify', 'roster', 'read', 'write', 'extra'];
var LINE_PUNCH_TIMING_OUTCOMES = ['ok', 'fail', 'error', 'geo_fail', 'unclear_ok', 'unclear_not', 'unclear_unknown'];
function linePunchTimingMs_(v) {
  if (v === null || v === undefined || v === '') return '';   // Number(null) 是 0：沒送到後端不能記成「等了 0 秒」
  var n = Number(v);
  return (isFinite(n) && n >= 0 && n <= 600000) ? Math.round(n) : '';
}
function handleLinePunchTiming_(body) {
  if (lineHubThrottled_('tm', '*all*', 300, 60)) return { ok: false, error: 'too_many' };
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  if (lineHubThrottled_('tm', userId, 20, 60)) return { ok: false, error: 'too_many' };
  var code = String(body.store === undefined || body.store === null ? '' : body.store);
  // 開頁秒數（2026-11-16）：另一個分頁。店碼 '-'＝開頁失敗時還不知道在哪家店（空字串是光復的店碼，不能混用）
  if (body.kind === 'open' && code === '-') return lineOpenTimingWrite_(body, userId, '-');
  if (!lineHubStores_().some(function (s) { return String(s.code) === code; })) return { ok: false, error: 'bad_store' };
  if (body.kind === 'open') return lineOpenTimingWrite_(body, userId, code);
  var outcome = String(body.outcome || '');
  if (LINE_PUNCH_TIMING_OUTCOMES.indexOf(outcome) < 0) return { ok: false, error: 'bad_outcome' };
  var type = body.type === 'in' || body.type === 'out' ? body.type : '';
  var status = /^[a-z_]{1,40}$/.test(String(body.status || '')) ? String(body.status) : '';
  var empId = '';
  try {   // 機器人回覆「打卡」也會查同一份（5 分鐘快取），這裡先查等於幫它暖好；查不到就留白，不影響記錄
    var mine = lineHubMine_(userId).filter(function (m) { return String(m.st.code) === code; })[0];
    if (mine) empId = String(mine.row.emp_id);
  } catch (e) { empId = ''; }
  var acc = body.accuracy_m === null || body.accuracy_m === undefined || body.accuracy_m === '' ? NaN : Number(body.accuracy_m);
  var ss = getSS(), sh = ss.getSheetByName(LINE_PUNCH_TIMING_SHEET);
  if (!sh) sh = ss.insertSheet(LINE_PUNCH_TIMING_SHEET);
  if (sh.getLastColumn() < LINE_PUNCH_TIMING_HEADERS.length) {   // 新分頁、或舊分頁少了後面幾欄 → 補齊表頭（只加在最後，既有資料不位移）
    sh.getRange(1, 1, 1, LINE_PUNCH_TIMING_HEADERS.length).setValues([LINE_PUNCH_TIMING_HEADERS]);
  }
  var steps = body.steps && typeof body.steps === 'object' ? body.steps : {};
  sh.appendRow([nowTaipeiIso(), code, empId, type, outcome, status,
                linePunchTimingMs_(body.total_ms), linePunchTimingMs_(body.geo_ms), linePunchTimingMs_(body.server_ms),
                body.refix === true, body.qr === true, (isFinite(acc) && acc >= 0 && acc < 100000) ? Math.round(acc) : '']
                .concat(LINE_PUNCH_TIMING_STEPS.map(function (k) { return linePunchTimingMs_(steps[k]); }))
                .concat([/^r[0-9a-f]{16}$/.test(String(body.req_id || '')) ? String(body.req_id) : '',
                         LINE_PUNCH_TIMING_ROUTES.indexOf(String(body.route)) >= 0 ? String(body.route) : '',
                         LINE_PUNCH_TIMING_PREDICTS.indexOf(String(body.predict)) >= 0 ? String(body.predict) : '',
                         linePunchTimingMs_(body.predict_ms),
                         linePunchTimingMs_(body.open_ready_ms), linePunchTimingMs_(body.press_ms),
                         lineOpenTimingPick_(body.st_src, LINE_OPEN_TIMING_SRC)]));
  return { ok: true };
}

/** 開頁秒數寫進 open_timing（由 handleLinePunchTiming_ 驗完身分、店碼、節流後轉來；body.kind＝'open'）。只追加一列，不讀不改別的資料。 */
function lineOpenTimingWrite_(body, userId, code) {
  var outcome = String(body.outcome || '');
  if (LINE_OPEN_TIMING_OUTCOMES.indexOf(outcome) < 0) return { ok: false, error: 'bad_outcome' };
  var status = /^[a-z_]{1,40}$/.test(String(body.status || '')) ? String(body.status) : '';
  var empId = '';
  try {
    var mine = code === '-' ? null : lineHubMine_(userId).filter(function (m) { return String(m.st.code) === code; })[0];
    if (mine) empId = String(mine.row.emp_id);
  } catch (e) { empId = ''; }
  var acc = body.accuracy_m === null || body.accuracy_m === undefined || body.accuracy_m === '' ? NaN : Number(body.accuracy_m);
  var acc1 = body.fix1_acc === null || body.fix1_acc === undefined || body.fix1_acc === '' ? NaN : Number(body.fix1_acc);
  var ss = getSS(), sh = ss.getSheetByName(LINE_OPEN_TIMING_SHEET);
  if (!sh) {   // 兩支手機同時是第一筆：第二個建分頁會丟「已存在」，再拿一次就好
    try { sh = ss.insertSheet(LINE_OPEN_TIMING_SHEET); } catch (e) { sh = ss.getSheetByName(LINE_OPEN_TIMING_SHEET); }
    if (!sh) return { ok: false, error: 'server_error' };
  }
  if (sh.getLastColumn() < LINE_OPEN_TIMING_HEADERS.length) {   // 新分頁、或之後加欄：補齊表頭（只加在最後）
    sh.getRange(1, 1, 1, LINE_OPEN_TIMING_HEADERS.length).setValues([LINE_OPEN_TIMING_HEADERS]);
  }
  sh.appendRow([nowTaipeiIso(), code, empId, outcome, status,
    linePunchTimingMs_(body.liff_ms), linePunchTimingMs_(body.geo_ms), linePunchTimingMs_(body.st_ms), linePunchTimingMs_(body.ready_ms), linePunchTimingMs_(body.conf_ms),
    lineOpenTimingPick_(body.st_src, LINE_OPEN_TIMING_SRC), lineOpenTimingPick_(body.st_match, ['same', 'diff']), body.pre === true,
    lineOpenTimingPick_(body.via, ['gw', 'direct']),
    (isFinite(acc) && acc >= 0 && acc < 100000) ? Math.round(acc) : '', linePunchTimingMs_(body.g_ms), linePunchTimingMs_(body.mini_ms),
    linePunchTimingMs_(body.fix1_ms), (isFinite(acc1) && acc1 >= 0 && acc1 < 100000) ? Math.round(acc1) : '', body.coarse === true]);
  return { ok: true };
}

/** {action:'punch_timing_get', admin_key, from:'yyyy-MM-dd', to:'yyyy-MM-dd'} → {ok, rows:[{ts, store, emp_id, type, outcome, status, total_ms, geo_ms, server_ms, refix, qr, accuracy_m}]}
 *  唯讀，給每日指揮台算前一天的打卡秒數（2026-10-12，看到 10/31）。日期依 ts 前 10 字（台北時間）比，含頭含尾。 */
function handlePunchTimingGet_(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  var re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(String(body.from || '')) || !re.test(String(body.to || ''))) return { ok: false, error: 'bad_range' };
  var open = body.sheet === 'open';   // sheet:'open' 讀開頁秒數（open_timing）；不帶照舊讀打卡秒數
  var sh = getSS().getSheetByName(open ? LINE_OPEN_TIMING_SHEET : LINE_PUNCH_TIMING_SHEET);
  if (!sh) return { ok: true, rows: [] };
  var rows = readSheetAsObjects(sh).rows.map(function (r) {
    var o = {};
    (open ? LINE_OPEN_TIMING_HEADERS : LINE_PUNCH_TIMING_HEADERS).forEach(function (h) { o[h] = r[h] === undefined ? '' : r[h]; });
    o.ts = normCellTs(o.ts);
    o.store = String(o.store); o.emp_id = String(o.emp_id);
    return o;
  }).filter(function (o) { var d = String(o.ts).slice(0, 10); return d >= body.from && d <= body.to; });
  return { ok: true, rows: rows };
}

var LINE_HUB_HANDLERS = {
  line_quick_clock: handleLineQuickClock_,
  line_hub_status: handleLineHubStatus_,
  line_hub_left: function (b) { return handleLineHubLeft_(b); },
  line_hub_react_check: function (b) { return handleLineHubReactCheck_(b); },   // 各店恢復在職前問跨品牌（F10，2026-11-13）   // 其他店設離職後通知光復連帶停用（B13）
  line_bind_name: handleLineBindName_,
  line_hub_req_init: function (b) { return handleLineHubReqInit_(b); },
  line_hub_req_quota: function (b) { return handleLineHubReqQuota_(b); },   // 申請頁額度與補休帳（2026-11-06，開頁加快）
  line_hub_req_more: function (b) { return handleLineHubReqMore_(b); },     // 總部同仁申請頁「其他單位」清單（HqJoin.gs，2026-12-12）
  line_hub_req_join: function (b) { return handleLineHubReqJoin_(b); },     // 總部同仁選了其他單位→請管理系統確認後加入（HqJoin.gs）
  line_hub_warm: function () { return handleLineHubWarm_(); },               // Mac mini 先建好共用對照表（2026-11-18，申請頁第一次開頁加快）
  line_hub_pay_lock: function (b) { return handleLineHubPayLock_(b); },     // 各店後端問「這家店這個月薪資鎖了沒」（2026-11-16）
  line_hub_hol_leave: function (b) { return handleLineHubHolLeave_(b); },   // 各店後端問「這天是不是國定假日、這個人是不是正職」（2026-12-26）
  line_hub_attach_put: function (b) { return handleLineHubAttachPut_(b); },
  line_hub_attach_get: function (b) { return handleLineHubAttachGet_(b); },
  line_hub_sched: function (b) { return handleLineHubSched_(b); },   // 出勤班表（Sched.gs）
  sched_day_roster: function (b) { return handleSchedDayRoster_(b); },   // 訂貨小幫手讀光復某天班表（Sched.gs，2026-10-13，金鑰 SCHED_READ_KEY）
  sched_publish: function (b) { return handleSchedPublish_(b); },     // 自動排班發布（SchedPub.gs，2026-10-11）
  sched_unpublish: function (b) { return handleSchedUnpublish_(b); },
  line_punch_timing: function (b) { return handleLinePunchTiming_(b); },   // 打卡等待秒數（2026-10-12）
  punch_timing_get: function (b) { return handlePunchTimingGet_(b); },     // 指揮台讀打卡秒數（唯讀、管理金鑰）
  line_hub_bulletin_put: function (b) { return handleLineHubBulletinPut_(b); },   // 佈告欄送來的未簽公告（2026-11-02）
  line_hub_dzy_remind_put: function (b) { return handleLineHubDzyRemindPut_(b); },   // 管理系統送來的「還沒開通」名單（2026-11-06）
  line_hub_apv_notify: function (b) { return typeof apvNotifyHandle_ === 'function' ? apvNotifyHandle_(b) : { ok: false, error: 'off' }; },   // 管理系統表單簽核「輪到你簽」私訊（ApvNotify.gs，2026-12-23；沒有那個檔＝off）
};

/* ══ 打卡回覆帶出未簽公告（2026-11-02 Eason；規格在佈告欄 repo docs/punch-remind.md）══
 * 佈告欄 Mac mini 每 5 分鐘算好「每個 LINE 帳號還沒簽的公告」整包送來（line_hub_bulletin_put），存 CacheService；
 * 機器人回覆「打卡」時只讀這包、不即時連 mini（UrlFetch 不能設逾時，mini 卡住會讓整張回覆送不出去）。
 * 對人鍵＝sha256('dzyb-line:' + LINE userId)，與佈告欄 staff.lineHash 同一個算法；這裡不存任何姓名。
 * 資料超過 30 分鐘沒更新就不提醒（mini 停了不會拿舊資料催已簽的人）。任何錯誤一律不提醒，絕不影響打卡回覆。
 * 金鑰：Script Property BULLETIN_PUSH_KEY（≥32 字；沒設＝一律拒收）＝ mini server/.env PUNCH_REMIND_KEY。 */
var LINE_HUB_BULLETIN_DZY_URL = 'https://dzy.mozhuting.com/#/bulletin';
var LINE_HUB_BULLETIN_WHERE = '公告在管理系統的公告專區';   // 管理系統公告專區（2026-11-05 Eason：簽名改到管理系統）
var LINE_HUB_BULLETIN_STALE_MS = 30 * 60 * 1000;
var LINE_HUB_BULLETIN_MAX = 90000;                                          // CacheService 單一值上限 100KB
var LINE_HUB_BULLETIN_TTL = 21600;
function lineHubSha256Hex_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + ((b < 0 ? b + 256 : b) & 255).toString(16)).slice(-2); }).join('');
}
function handleLineHubBulletinPut_(b) {
  var want = '';
  try { want = String(PropertiesService.getScriptProperties().getProperty('BULLETIN_PUSH_KEY') || ''); } catch (e) { want = ''; }
  if (want.length < 32 || String((b && b.key) || '') !== want) return { ok: false, error: 'unauthorized' };
  var map = b.map;
  if (b.v !== 1 || typeof b.at !== 'string' || isNaN(Date.parse(b.at)) || !map || typeof map !== 'object' || Array.isArray(map)) return { ok: false, error: 'bad_input' };
  var clean = {}, people = 0, bad = false;
  Object.keys(map).forEach(function (h) {
    var e = map[h];
    if (!/^[0-9a-f]{64}$/.test(h) || !e || typeof e.n !== 'number' || !(e.n >= 1) || Math.floor(e.n) !== e.n || !Array.isArray(e.titles)
        || e.titles.some(function (t) { return typeof t !== 'string'; })) { bad = true; return; }
    clean[h] = { n: e.n, titles: e.titles.slice(0, 3).map(function (t) { return Array.from(t).slice(0, 40).join(''); }) };   // 以碼點切，不切壞 emoji
    people++;
  });
  if (bad) return { ok: false, error: 'bad_input' };
  var json = JSON.stringify(clean);
  if (unescape(encodeURIComponent(json)).length > LINE_HUB_BULLETIN_MAX) return { ok: false, error: 'too_big' };
  CacheService.getScriptCache().putAll({ 'lhb:v1': json, 'lhb:at': b.at }, LINE_HUB_BULLETIN_TTL);
  return { ok: true, people: people };
}
/** 這個 LINE 帳號還沒簽的公告 → {n, titles}｜null（沒有、資料太舊、讀不到） */
function lineHubBulletinFor_(userId) {
  try {
    var v = CacheService.getScriptCache().getAll(['lhb:v1', 'lhb:at']) || {};
    var at = Date.parse(v['lhb:at'] || '');
    if (isNaN(at) || Date.now() - at > LINE_HUB_BULLETIN_STALE_MS) return null;
    var m = JSON.parse(v['lhb:v1'] || 'null');
    var e = m && m[lineHubSha256Hex_('dzyb-line:' + userId)];
    if (!e || !(e.n >= 1) || !Array.isArray(e.titles) || !e.titles.length) return null;
    return { n: e.n, titles: e.titles.slice(0, 3).map(String) };
  } catch (err) { return null; }
}

/* ══ 打卡回覆提醒開通管理系統（2026-11-06 Eason：每次打卡都提醒，直到開通）══
 * 管理系統 Mac mini（dzy-minikit apps/dzy-platform/jobs.js pushLineRemind）每 15 分鐘把「在職、還沒開通」的同仁整包送來：
 *   { svc_key, v:1, at, map:{ <line_h>: { e:'DZY023', s:'open'|'wait' } } }，存 CacheService；機器人回覆「打卡」時只讀這包。
 * 對人鍵＝HMAC-SHA256(LINE_MAP_KEY, LINE userId)（SvcStaff.gs svcLineHash_，與 svc_roster 的 line_h 同一把、同一個算法）；這裡不存姓名。
 * open＝還沒開通／被退回（給「開通管理系統」按鈕）；wait＝已送出等主管審核（只說明、不給按鈕）。
 * 資料超過 3 小時沒更新就不提醒（mini 停了不拿舊資料催已開通的人）。任何錯誤一律不提醒，絕不影響打卡回覆。
 * 金鑰：與每日同步同一把服務金鑰（驗證交給 SvcStaff.gs svcAuth_；＝mini .env CLOCK_KEY_GF）。這裡只收、不拿它呼叫任何人。 */
var LINE_HUB_DZY_CLAIM_URL = 'https://dzy.mozhuting.com/#/claim';
var LINE_HUB_DZY_STALE_MS = 3 * 3600 * 1000;
function handleLineHubDzyRemindPut_(b) {
  var bad = svcAuth_(b || {}); if (bad) return bad;
  var map = b.map;
  if (typeof b.at !== 'string' || isNaN(Date.parse(b.at)) || !map || typeof map !== 'object' || Array.isArray(map)) return { ok: false, error: 'bad_input' };
  var clean = {}, people = 0, wrong = false;
  Object.keys(map).forEach(function (h) {
    var e = map[h];
    if (!/^[0-9a-f]{64}$/.test(h) || !e || !/^DZY\d{3,6}$/.test(String(e.e)) || (e.s !== 'open' && e.s !== 'wait')) { wrong = true; return; }
    clean[h] = { e: String(e.e), s: e.s };
    people++;
  });
  if (wrong) return { ok: false, error: 'bad_input' };
  var json = JSON.stringify(clean);
  if (unescape(encodeURIComponent(json)).length > LINE_HUB_BULLETIN_MAX) return { ok: false, error: 'too_big' };
  CacheService.getScriptCache().putAll({ 'lhd:v1': json, 'lhd:at': b.at }, LINE_HUB_BULLETIN_TTL);
  return { ok: true, people: people };
}
/** 這個 LINE 帳號還沒開通管理系統 → {e, s}｜null（已開通、對不上、資料太舊、讀不到） */
function lineHubDzyRemindFor_(userId) {
  try {
    var v = CacheService.getScriptCache().getAll(['lhd:v1', 'lhd:at']) || {};
    var at = Date.parse(v['lhd:at'] || '');
    if (isNaN(at) || Date.now() - at > LINE_HUB_DZY_STALE_MS) return null;
    var key = PropertiesService.getScriptProperties().getProperty('LINE_MAP_KEY') || '';
    var h = svcLineHash_(userId, key);
    if (!h) return null;
    var e = (JSON.parse(v['lhd:v1'] || 'null') || {})[h];
    if (!e || !/^DZY\d{3,6}$/.test(String(e.e)) || (e.s !== 'open' && e.s !== 'wait')) return null;
    return { e: String(e.e), s: e.s };
  } catch (err) { return null; }
}

/* ══ 加班請假／忘打卡申請（2026-10-09，規格 mala-clock-liff docs/requests-spec.md）══
   申請本身存各店（Requests.gs）；這裡只做：選單入口卡片、申請頁開頁資料（綁哪些店＋假別＋額度）、附件（只存光復的雲端硬碟）、意見回饋。 */
var LINE_HUB_LIFF_URL = 'https://liff.line.me/2011292256-QFXEwFh4';
var LINE_HUB_REQ_TABS = { leave: '請假', ot: '加班', trip: '出差', miss: '忘打卡', mine: '我的申請' };
function lineHubReqCard_(tab) {
  var t = LINE_HUB_REQ_TABS[tab] ? tab : 'leave';
  return lineHubCard_({ title: '📝 加班請假', tone: 'info', alt: '加班請假申請',
    blocks: [{ type: 'text', text: '請假、加班、出差、忘打卡都在這裡申請，送出後由值班主管審核。結果會在「我的申請」，下次打卡時也會告訴你。' }],
    buttons: [{ label: '打開' + (tab ? LINE_HUB_REQ_TABS[t] : '申請頁'), uri: LINE_HUB_LIFF_URL + '?view=req&tab=' + t }] });
}
/** 選單「出勤班表」：只回入口卡片，班表內容在 LIFF 頁讀（卡片裡算班要讀 Gist＋查人，回覆會變慢） */
function lineHubSchedCard_() {
  return lineHubCard_({ title: '📅 出勤班表', tone: 'info', alt: '出勤班表',
    blocks: [{ type: 'text', text: '看你自己上個月、這個月和下個月的班：每天幾點上班、幾點下班，還有本月排班天數、時數和下一個班。' },
             // 2026-11-02 Eason：11/1 起每家有 LINE 打卡的店都接營運系統排班（Sched.gs SCHED_STORE_FROM），拿掉「只有光復」
             { type: 'text', text: '各門市都看得到。班表由店長排好、鎖定後才看得到。', muted: true, size: 'xs', margin: 'md' }],
    buttons: [{ label: '打開我的班表', uri: LINE_HUB_LIFF_URL + '?view=sched' }] });
}
var LINE_HUB_COMMON_LEAVES = ['特休假', '事假', '病假', '生理假', '家庭照顧假'];
/* 申請頁預設店別（2026-10-29 Eason：「店別預設都是打卡的店別」）：綁兩家以上的同仁，回最近一張卡打在哪家店。
   原本固定是清單第一家（光復），跨店支援的同仁沒注意就把假送到光復，那家店的主管看不到（同 10-28 忘打卡的事故）。
   每家店只讀 events 尾端 LINE_HUB_REQ_STORE_ROWS 列；被擋的卡（rejected_*）不算，裝置待核准的算（人確實在那家店）。
   都沒找到或讀不到就回 null，前端照舊用第一家。 */
var LINE_HUB_REQ_STORE_ROWS = 600;
function lineHubLastPunchStore_(mine) {
  var best = null;
  mine.forEach(function (m) {
    var rows;
    try { rows = lineHubTailRows_(lineHubSS_(m.st), 'events', LINE_HUB_REQ_STORE_ROWS); } catch (e) { return; }
    rows.forEach(function (e) {
      if (String(e.emp_id) !== String(m.row.emp_id) || /^rejected/.test(String(e.status))) return;
      var t = new Date(String(normCellTs(e.ts))).getTime();
      if (!isNaN(t) && (!best || t > best.ms)) best = { ms: t, code: String(m.st.code) };
    });
  });
  return best ? best.code : null;
}
/** {action:'line_hub_req_init', id_token} → {ok, stores:[{code,name,emp_id,emp_name}], punch_store:code|null, leave_types:{common,special}, quota:[…]} */
function handleLineHubReqInit_(body) {
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  if (lineHubThrottled_('rqi', userId, 20, 60)) return { ok: false, error: 'too_many' };
  var mine = lineHubMineFast_(userId, false);   // 共用對照表（2026-11-18）：不用每次逐店讀名冊
  if (!mine.length) return { ok: false, error: 'not_bound' };
  // support（2026-11-18，一次填兩段的加班防呆）：名冊 src_store 有值＝自動加入的支援帳號；沒有＝原單位。申請頁用它找「該吸收加班的那家」，舊申請頁不認得這欄位照常用。
  var stores = mine.map(function (x) { return { code: String(x.st.code), name: String(x.st.name), emp_id: String(x.row.emp_id), emp_name: String(x.row.name), support: !!String(x.row.src_store || '').trim() }; });
  var names = [];
  try {
    var pick = lineHubPayPick_(userId);
    names = payLeaveTypes(pick ? pick.store : '').map(function (t) { return String(t.name); });
  } catch (e) { names = []; }
  if (!names.length) names = LEAVE_TYPES.slice();
  names = names.filter(function (n) { return n && n !== '出差' && LEAVE_TYPES.indexOf(n) >= 0; });
  /* 開頁加快（2026-11-06 Eason）：lite＝先不算額度與補休帳（光復、央廚要整份算一次薪資單，是最慢的一段），
     申請頁另外打 line_hub_req_quota 補上。舊申請頁不帶 lite → 照舊一次全回。 */
  var qc = body.lite ? { quota: [], comp: null } : lineHubReqQuota_(userId);
  var quota = qc.quota, comp = qc.comp;
  var common = LINE_HUB_COMMON_LEAVES.filter(function (n) { return names.indexOf(n) >= 0; });
  // 與 Payroll.gs PAY_COMP_NAME、Requests.gs REQ_COMP_LEAVE_ 同一個字；2026-11-04 起一律列出；2026-11-14 起墨竹亭也開放（payCompStoreOn_ 全部 true），開關留著
  var compOff = typeof payCompStoreOn_ === 'function' && stores.every(function (x) { return !payCompStoreOn_(x.code); });
  if (!compOff) common.push('補休');
  var punchStore = null;
  if (mine.length > 1) { try { punchStore = lineHubLastPunchStore_(mine); } catch (e) { punchStore = null; } }   // 只綁一家就不用讀
  var res = { ok: true, lite: !!body.lite, stores: stores, punch_store: punchStore, comp: comp,
           leave_types: { common: common,
                          special: names.filter(function (n) { return LINE_HUB_COMMON_LEAVES.indexOf(n) < 0; }) },
           quota: lineHubQuotaOut_(quota) };
  if (!body.lite) res.ft = qc.ft === true || qc.ft === false ? qc.ft : null;   // 生理假：計時人員不適用（lite 時跟額度一起由 line_hub_req_quota 補）
  return res;
}
function lineHubQuotaOut_(quota) {
  return quota.map(function (q) {
    var o = { name: q.name, cap_days: q.cap_days, cap_h: q.cap_h, remain_h: q.remain_h, used_h: q.used_h, basis: q.basis };
    // 生理假用「次」（2026-11-18）：次數與已用日期（只有本人看得到自己的）；舊薪資沒有這兩欄就不帶
    if (q.used_n != null) { o.used_n = q.used_n; o.dates = Array.isArray(q.dates) ? q.dates.slice() : []; o.unit = 'times'; }
    return o;
  });
}
/** 是不是正職（計時人員不適用生理假，2026-11-18）：薪資主檔 is_full_time；主檔查不到＝null（不知道，不擋）。 */
function lineHubFtOf_(userId) {
  try {
    var pk = lineHubPayPick_(userId);
    if (!pk) return null;
    return payFtOfMe_(pk.me, pk.store);   // is_full_time 空白、雙店主檔說法不一＝null（不擋）
  } catch (e) { return null; }
}
/** 特休資格（可以請特休的第一天）看哪一筆薪資主檔（2026-12-30；同一支 LINE 可能綁正職、計時兩個身分，不能拿別家的來擋）：
 *  at＝{store 送單那家的薪資店碼, me 那家名冊上綁這支 LINE 的那一列} → 照送單那家店＋工號；支援帳號（有 src_emp_id）看原單位（同 reqHolFtOfRow_）。
 *  沒有 at（申請頁開頁、還沒換版的店）或那家沒有使用中的主檔 → 看這支 LINE 的薪資身分（使用中的優先）：日期都一樣才算數，不一樣＝不知道（null，不擋）；不挑第一筆，跟門市排序無關。
 *  回 {from, half} 或 null。 */
function lineHubAnnualOf_(userId, at) {
  var look = function (st, emp, name) {
    var m = payAnnualMaster_(st, emp);
    if (!m || !lineHubPaySameName_(m.name, name)) return null;   // 同店同工號但姓名不同＝工號後來給了別人
    return { on: String(m.active).toLowerCase() === 'true', from: payAnnualFromOf_(st, emp) || '', half: payAnnualPtHalfOf_(st, emp) };
  };
  if (at && at.me) {
    var src = String(at.me.src_emp_id || '').trim(), home = String(at.me.src_store || '').trim();
    var own = src && !home ? null : look(reqHolStore_(src ? home : at.store), src || at.me.emp_id, at.me.name);
    if (own && own.on) return own;
  }
  var pk = lineHubPayPick_(userId);
  var all = (pk ? [pk].concat(pk.ids || []) : []).map(function (h) { return look(h.store, h.me.emp_id, h.me.name); }).filter(function (x) { return x; });
  if (all.some(function (x) { return x.on; })) all = all.filter(function (x) { return x.on; });
  return all.length && all.every(function (x) { return x.from === all[0].from && x.half === all[0].half; }) ? all[0] : null;
}
/** 別家店帶來的送單店碼＋工號：那家名冊上要真的是這支 LINE 綁的在職帳號才算（同 lineHubHolFt_），不是＝null（當沒帶）。 */
function lineHubAnnualAt_(userId, store, empId) {
  if (!store || !empId) return null;
  var st = reqHolStore_(store), rows = payClockRead(st, 'roster').filter(function (r) {
    return r.line_user_id && String(r.line_user_id) === String(userId) && lineHubActive_(r) && String(r.emp_id) === String(empId);
  });
  return rows.length === 1 ? { store: st, me: rows[0] } : null;
}
/** 假別額度＋本月補休帳（line_hub_req_init 與 line_hub_req_quota 共用）。comp 一定有值（算不出來＝known:false）。at＝特休資格看哪個身分（lineHubAnnualOf_）；額度、補休帳不看它。 */
function lineHubReqQuota_(userId, at) {
  var quota = [], comp = { allowed: false, known: false, ot_h: 0, used_h: 0, balance_h: 0 };
  try {
    var j = lineHubPayslipFor_(userId);
    quota = (j && j.ok && j.leave_quota) || [];
  } catch (e) { quota = []; }
  /* 補休（2026-11-01 改每月加減結算、開放全部門市）：不看餘額（可以先休後補）；
     申請頁顯示本月補休帳＝本月核准加班 − 本月補休（含審核中），可以是負的。
     2026-11-04 Eason：所有同仁的假別都先列「補休」（薪資主檔晚點由會計建檔）。主檔查得到且是計時＝known:true、allowed:false（申請頁擋、送出也擋）；
     主檔查不到或算不出來＝known:false（照樣可以送出，由主管審；沒有補休帳可顯示）。 */
  try {
    var c = lineHubCompFor_(userId);
    if (c && c.allowed) comp = { allowed: true, known: true, ot_h: Number(c.ot_h) || 0, used_h: Number(c.used_h) || 0, balance_h: Number(c.balance_h) || 0, ym: String(c.ym || '') };
    else if (c && c.known !== false) comp.known = true;
  } catch (e) { /* 算不出來＝known:false，照樣列補休，交給主管 */ }
  /* 到職滿六個月那天（1113 紅燈 d3）；計時＝第一個可發放年度的起算日（2027/1/1 起；滿六個月那天另放 annual_pt_half）：之前不能請特休；查不到＝''（不擋） */
  var annualFrom = '', ptHalf = '';
  try {
    var an = typeof payAnnualFromOf_ === 'function' ? lineHubAnnualOf_(userId, at) : null;
    if (an) { annualFrom = an.from; ptHalf = an.half; }
  } catch (e) { annualFrom = ''; }
  var out = { quota: quota, comp: comp, annual_from: annualFrom, ft: lineHubFtOf_(userId) };
  if (ptHalf) out.annual_pt_half = ptHalf;   // 計時才帶
  return out;
}
/** {action:'line_hub_req_quota', id_token} → {ok, quota, comp}（2026-11-06）：申請頁表單先出來，這支晚一點補上額度與補休帳。
 *  別家店送特休單另帶 store（薪資店碼）、emp_id：annual_from 看那個身分（lineHubAnnualAt_ 驗過才用）。 */
function handleLineHubReqQuota_(body) {
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  if (lineHubThrottled_('rqq', userId, 20, 60)) return { ok: false, error: 'too_many' };
  if (!lineHubMineFast_(userId, false).length) return { ok: false, error: 'not_bound' };
  var at = null;
  try { at = lineHubAnnualAt_(userId, body.store, body.emp_id); } catch (e) { at = null; }   // 那家名冊讀不到＝當沒帶
  var qc = lineHubReqQuota_(userId, at);
  var res = { ok: true, quota: lineHubQuotaOut_(qc.quota), comp: qc.comp, annual_from: qc.annual_from || '', ft: qc.ft === true || qc.ft === false ? qc.ft : null };
  if (qc.annual_pt_half) res.annual_pt_half = qc.annual_pt_half;   // 計時才帶（各店擋特休用）
  return res;
}

/** {action:'line_hub_hol_leave', store, date, id_token｜mgr_key＋emp_id＋name（支援帳號另帶 src_store）}
 *  → {ok, date, dates:[這家店這個月的正職國定假日], ft?:true|false|null（只有 date 是國定假日才查）}。各店後端擋「國定假日當天請假」用（Requests.gs reqHolAsk_）。
 *  同仁用 LINE 身分；代開、沒有 token 的簽名寫回用那家店的主管金鑰。 */
function handleLineHubHolLeave_(body) {
  var date = String(body.date == null ? '' : body.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'bad_date' };
  if (typeof payStore !== 'function') return { ok: false, error: 'hol_unavailable' };
  var st = reqHolStore_(body.store), userId = '';
  if (body.id_token) {
    userId = verifyLineIdToken_(body.id_token);
    if (!userId) return { ok: false, error: 'invalid_id_token' };
    if (lineHubThrottled_('rhl', userId, 30, 60)) return { ok: false, error: 'too_many' };
  } else {
    var deny = payLeaveAuth_(body, st);
    if (deny) return deny;
  }
  var dates = reqHolDatesOf_(date.slice(0, 7), st);
  if (!dates) return { ok: false, error: 'hol_unavailable' };
  var out = { ok: true, date: date, dates: dates };
  if (dates.indexOf(date) >= 0) out.ft = userId ? lineHubHolFt_(userId, st, body.emp_id) : reqHolFtOfRow_({ emp_id: body.emp_id, name: body.name }, body.src_store || st);
  return out;
}
/** 同仁用 LINE 身分問：身分以「送單那家店」名冊上綁這支 LINE 的在職帳號為準（支援帳號看原單位），不挑這支 LINE 在別家的帳號。
 *  empId 只用來在這支 LINE 綁的帳號裡指出是哪一個（別人的工號對不到）。對不到唯一一個＝null，不擋。 */
function lineHubHolFt_(userId, st, empId) {
  var rows = payClockRead(st, 'roster').filter(function (r) {
    return r.line_user_id && String(r.line_user_id) === String(userId) && lineHubActive_(r) && (!empId || String(r.emp_id) === String(empId));
  });
  if (rows.length !== 1) { console.warn('國定假日檢查：' + st + ' 名冊對不到唯一一個帳號，不擋'); return null; }
  return reqHolFtOfRow_(rows[0], st);
}

/** {action:'line_hub_pay_lock', id_token, store, ym} → {ok, store, ym, locked?}（Eason 2026-11-16 回「要補」）
 *  其他店同仁從 LINE 送申請時，那家店的後端（沒掛薪資模組）拿同仁自己的 id_token 來問「這家店這個月薪資鎖了沒」
 *  （Requests.gs reqPayLockRemote_）。只回鎖月布林，不回其他資料；讀不到 payroll_run 就不給 locked（各店當作不知道、不擋）。
 *  身分：不收任何金鑰，只認 LINE id_token，而且這個 LINE 帳號要是那家店名冊上在職的同仁（lineHubMine_），不是就回 not_bound。
 *  store＝薪資用的店碼（各店的 CONFIG.PAYROLL_STORE，例 CF、HQ、MZTJS；空白＝光復），大小寫不分。 */
function handleLineHubPayLock_(body) {
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  if (lineHubThrottled_('rpl', userId, 30, 60)) return { ok: false, error: 'too_many' };
  var ym = String(body.ym == null ? '' : body.ym);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return { ok: false, error: 'bad_ym' };
  var hasPay = typeof payStore === 'function';
  var norm = function (c) { c = String(c == null ? '' : c).trim().toUpperCase(); return hasPay ? payStore(c) : c; };
  var st = norm(body.store);
  var isBound = function () { return lineHubMine_(userId, null, false).some(function (x) { return norm(x.st.code) === st; }); };
  var mineKey = 'lhm:' + userId, hadMine = false;
  try { hadMine = !!CacheService.getScriptCache().get(mineKey); } catch (e) { hadMine = false; }
  var bound = isBound();
  // 不認得、而且是照 5 分鐘內的舊紀錄判斷的（lineHubMine_ 的快取）：同仁可能剛在自己店綁好 LINE，重新看一次名冊再說。
  // 每人每 5 分鐘最多重看一次（真的沒綁的人一直問，不會每次都把每家店的名冊重開一遍）。
  if (!bound && hadMine && !lineHubThrottled_('rplm', userId, 1, 300)) {
    try { CacheService.getScriptCache().remove(mineKey); } catch (e) { /* 清不掉就照舊紀錄 */ }
    bound = isBound();
  }
  if (!bound) return { ok: false, error: 'not_bound' };
  var lk;
  try {
    if (typeof payMonthLocked_ === 'function' && typeof PAY_SHEET_NAME !== 'undefined') {
      // 跟 Code.gs payLockedFor_ 同一個讀法：不叫 payRead（沒有 payroll_run 分頁時它會順手建）；還沒有分頁＝從沒算過薪資＝沒鎖
      var sh = getSS().getSheetByName(PAY_SHEET_NAME.run);
      lk = sh ? payMonthLocked_(readSheetAsObjects(sh).rows.map(stripRowIndex), ym, st) === true : false;
    }
  } catch (e) { lk = undefined; }
  var out = { ok: true, store: st, ym: ym };
  if (typeof lk === 'boolean') out.locked = lk;
  return out;
}

var LINE_HUB_ATTACH_FOLDER = '打卡申請附件';
var LINE_HUB_ATTACH_MAX = 3 * 1024 * 1024;   // 解碼後 3MB（前端會先壓成 1600px JPEG，一般 200–500KB）
/** 唯讀版：只讀 REQ_ATTACH_FOLDER 與 getFolderById；沒設或取不到就丟例外，絕不建資料夾、不寫屬性（Status、Undo 用；上傳與授權仍用上面會補建的 lineHubAttachFolder_）。 */
function reqAttFolderRO_() {
  var id = PropertiesService.getScriptProperties().getProperty('REQ_ATTACH_FOLDER');
  if (!id) throw new Error('沒有設定附件資料夾');
  return DriveApp.getFolderById(id);
}
function lineHubAttachFolder_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('REQ_ATTACH_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* 被刪了就重建 */ } }
  var f = DriveApp.createFolder(LINE_HUB_ATTACH_FOLDER);
  p.setProperty('REQ_ATTACH_FOLDER', f.getId());
  return f;
}
/** {action:'line_hub_attach_put', id_token, data_url} → {ok, attach_id}。只收圖片與 PDF；檔案不公開分享。 */
function handleLineHubAttachPut_(body) {
  var userId = verifyLineIdToken_(body.id_token);
  if (!userId) return { ok: false, error: 'invalid_id_token' };
  if (lineHubThrottled_('att', userId, 10, 600)) return { ok: false, error: 'too_many', message: '上傳太多次了，請 10 分鐘後再試' };
  var mine = lineHubMine_(userId, null, false);
  if (!mine.length) return { ok: false, error: 'not_bound' };
  var m = /^data:(image\/jpeg|image\/png|application\/pdf);base64,([A-Za-z0-9+\/=]+)$/.exec(String(body.data_url || ''));
  if (!m) return { ok: false, error: 'bad_file', message: '只能上傳照片或 PDF' };
  var bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > LINE_HUB_ATTACH_MAX) return { ok: false, error: 'too_big', message: '檔案太大（上限 3MB）' };
  var ext = m[1] === 'application/pdf' ? 'pdf' : m[1] === 'image/png' ? 'png' : 'jpg';
  var name = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd-HHmmss') + '-' + Utilities.getUuid().slice(0, 8) + '.' + ext;
  // 先讀「要不要寫標記」的開關、再建檔（讀開關失敗＝還沒建檔就回請再試一次，不會留下沒標記又沒丟垃圾桶的檔）
  var writeMark;
  try { writeMark = PropertiesService.getScriptProperties().getProperty('ATTACH_OWNER_MARK') !== 'off'; }
  catch (e) { return { ok: false, error: 'busy', message: '附件沒有上傳成功，請再試一次' }; }
  var file = lineHubAttachFolder_().createFile(Utilities.newBlob(bytes, m[1], name));
  // 上傳者標記（2026-12-22 收緊）：把上傳當下這支 LINE 綁的每個（店代碼, 工號）＋LINE 帳號雜湊寫進雲端檔說明欄（沒有姓名）。
  //   寫不進去就把檔丟垃圾桶、請同仁重傳——不會留下「新傳的卻沒有標記」的檔（沒標記＝上線前的舊檔，照舊規則）。
  //   ATTACH_OWNER_MARK=off＝不寫（緊急關閉用，編輯器 reqAttachMarkSetOff）。
  if (writeMark) {
    try {
      file.setDescription(REQ_ATT_MARK_ + JSON.stringify({ a: mine.slice(0, 20).map(function (x) { return [String(x.st.code), reqAttEmp_(x.row.emp_id)]; }), u: reqAttUidH_(userId), t: Date.now() }));
    } catch (e) {
      try { file.setTrashed(true); } catch (e2) { /* 丟不掉也只是一個沒人知道編號的檔 */ }
      return { ok: false, error: 'busy', message: '附件沒有上傳成功，請再試一次' };
    }
  }
  return { ok: true, attach_id: file.getId() };
}
/** 附件檔案（只給附件資料夾裡的檔；attach_id 是同仁送申請時自己帶的，不檢查的話可以填任何本帳號讀得到的雲端檔 ID）。不在資料夾回 null。 */
function reqAttachFile_(id) {
  var folderId = PropertiesService.getScriptProperties().getProperty('REQ_ATTACH_FOLDER');
  if (!folderId || !id) return null;
  var file = DriveApp.getFileById(id), parents = file.getParents();
  while (parents.hasNext()) if (parents.next().getId() === folderId) return file;
  return null;
}
/* ── 附件「是誰傳的」標記與讀檔收緊（2026-12-22）──
 * 標記：上傳時寫在雲端檔的說明欄＝ 'dzyatt1 ' + JSON {a:[[店代碼,工號]…], u:LINE 帳號雜湊（32 碼十六進位）, t:上傳時間, b:1＝事後補記}。沒有姓名；資料夾不分享。
 * 沒標記＝上線前的舊檔（上傳一律先標記、標不上就丟檔），讀檔照舊規則，不會一夕讀不到。
 * 三個開關（指令碼屬性；光復屬性區已滿，一律用編輯器 reqAttach*Set* 函式切，不要手動新增）：
 *   ATTACH_OWNER_ON      off（沒設）／log（照舊給檔、只計數）／1（申請人＝上傳者的單才算數）：兩個讀檔入口都看這個
 *   ATTACH_GET_OPS_ONLY  off（沒設）／log／1：line_hub_attach_get 只收營運系統那把鑰匙（managers 列 allow_acting）
 *   ATTACH_OWNER_MARK    沒設＝上傳寫標記；off＝不寫（緊急關閉）
 * 計數放指令碼屬性 ATT_NOTE（JSON，每種只留最近 14 天的每日筆數；ATT_ 開頭 RelayG 不帶、也不在白名單）。 */
var REQ_ATT_MARK_ = 'dzyatt1 ';
function reqAttTrue_(v) { return v === true || String(v).toLowerCase() === 'true'; }
/** 工號比對用寫法：表格可能把 0007 存成 7、或前面多一個 '；只有純數字才去掉前面的 0（E07 跟 E7 不同） */
function reqAttEmp_(v) {
  var s = String(v == null ? '' : v).trim().replace(/^'/, '').trim();
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}
function reqAttUidH_(uid) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'att|' + String(uid), Utilities.Charset.UTF_8);
  return d.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('').slice(0, 32);
}
/** 上傳者標記；null＝沒標記（舊檔）或認不得（照舊規則，不擋） */
function reqAttOwnerOf_(file) { var r = reqAttOwnerRead_(file); return r === undefined ? null : r; }
/** 同 reqAttOwnerOf_，但把「說明欄讀失敗」（undefined）跟「確定沒標記或認不得」（null）分開：讀檔入口在 ATTACH_OWNER_ON 開著時，讀失敗不能當舊檔放行。 */
function reqAttOwnerRead_(file) {
  var s = ''; try { s = String(file.getDescription() || ''); } catch (e) { return undefined; }
  if (s.indexOf(REQ_ATT_MARK_) !== 0) return null;
  try { var o = JSON.parse(s.slice(REQ_ATT_MARK_.length)); return o && Array.isArray(o.a) ? { a: o.a, u: typeof o.u === 'string' ? o.u : '', b: o.b === 1 } : null; } catch (e) { return null; }
}
/** rows（同一家店、attach_id 相同的申請列）裡「申請人＝上傳者」的列 id → 1；null＝沒標記、不檢查；undefined＝說明欄讀失敗（呼叫端要擋或另記，不可當沒標記）。
 *  先比上傳當下記的（店, 工號）；對不上才讀那家店名冊（rosterOf），看這個工號綁的 LINE 是不是上傳者那支（上傳後才加入的支援帳號）。 */
function reqAttLegitIds_(file, code, rows, rosterOf) {
  var own = reqAttOwnerRead_(file);
  if (own === undefined) return undefined;
  if (!own) return null;
  var pair = {}; own.a.forEach(function (p) { if (Array.isArray(p)) pair[String(p[0]) + '|' + reqAttEmp_(p[1])] = 1; });
  var ok = {}, roster = null;
  rows.forEach(function (r) {
    var e = reqAttEmp_(r.emp_id);
    if (pair[String(code) + '|' + e]) { ok[String(r.id)] = 1; return; }
    if (!own.u) return;
    if (roster === null) { try { roster = rosterOf() || []; } catch (x) { roster = []; } }
    if (roster.some(function (m) { return reqAttEmp_(m.emp_id) === e && m.line_user_id && reqAttUidH_(String(m.line_user_id).trim()) === own.u; })) ok[String(r.id)] = 1;
  });
  return ok;
}
/** 薪資用：這份打卡試算表是光復打卡中樞的哪一家（回店代碼，光復是 ''）；對不到回 null。總部兩個薪資代號都對到同一份打卡表，所以比試算表 ID、不比薪資店代號。 */
function reqAttHubCodeOfSs_(ss) {
  if (!ss) return null;
  var id = String(ss.getId()), hit = lineHubStores_().filter(function (s) { return s.ss_id && String(s.ss_id) === id; })[0];
  if (hit) return String(hit.code);
  return String(getSS().getId()) === id ? '' : null;
}
function reqAttSwitchMode_(key) { var v = PropertiesService.getScriptProperties().getProperty(key); return v === '1' ? 'on' : v === 'log' ? 'log' : 'off'; }
/** 讀檔入口讀不到開關或標記時的回應：保守、請再試一次（不放寬、不丟未處理例外） */
function reqAttBusy_() { return { ok: false, error: 'busy', message: '暫時讀不到附件設定，請再試一次' }; }
function reqAttOwnerMode_() { return reqAttSwitchMode_('ATTACH_OWNER_ON'); }
function reqAttOpsMode_() { return reqAttSwitchMode_('ATTACH_GET_OPS_ONLY'); }
/** 'log' 模式計數：只記筆數、不記人。同時間重複寫可能少算一兩筆，但「有發生過」不會變成 0。 */
function reqAttNote_(kind) {
  try {
    var p = PropertiesService.getScriptProperties(), d = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd'), o = {};
    try { o = JSON.parse(p.getProperty('ATT_NOTE') || '{}') || {}; } catch (e) { o = {}; }
    var k = o[kind] = o[kind] || {};
    k[d] = (Number(k[d]) || 0) + 1;
    Object.keys(k).sort().slice(0, -14).forEach(function (x) { delete k[x]; });
    p.setProperty('ATT_NOTE', JSON.stringify(o));
  } catch (e) { /* 計數寫不進去不影響給檔 */ }
}
/** {action:'line_hub_attach_get', store, mgr_key, attach_id, date?} → {ok, mime, data}。
 *  驗：那家店的值班主管金鑰＋這個附件真的掛在那家店的某筆申請上（不能拿 ID 亂撈別店或別人的檔）。
 *  date：核定工時看某天已核准申請的證明（2026-10-30）——那天的 mgr_req_day 看得到這個附件也放行。 */
function handleLineHubAttachGet_(body) {
  if (lineHubThrottled_('atg', '*all*', 120, 60)) return { ok: false, error: 'too_many' };
  var code = String(body.store || ''), st = lineHubStores_().filter(function (x) { return String(x.code) === code; })[0];
  if (!st) return { ok: false, error: 'bad_store' };
  var ss = code === '' ? getSS() : (st.ss_id ? SpreadsheetApp.openById(st.ss_id) : null);
  if (!ss) return { ok: false, error: 'bad_store' };
  var msh = ss.getSheetByName('managers'), mgr = msh ? findManagerByKey(readSheetAsObjects(msh).rows, body.mgr_key) : null;
  if (!mgr) return { ok: false, error: 'unauthorized' };
  // 只給營運系統代管的那把（managers 列 allow_acting＝TRUE）：主管個人的舊金鑰手寫請求不能直接拿證明（2026-12-22；ATTACH_GET_OPS_ONLY：沒設＝照舊、log＝只計數、1＝擋）。
  //   營運系統個人登入、門市共用登入都用同一把，畫面上的看證明不受影響。
  var opsMode;
  try { opsMode = reqAttOpsMode_(); } catch (e) { return reqAttBusy_(); }   // 讀開關失敗：請再試一次（不當成 off、也不丟未處理例外）
  if (opsMode !== 'off' && !reqAttTrue_(mgr.allow_acting)) {
    reqAttNote_('NONOPS');
    if (opsMode === 'on') return { ok: false, error: 'unauthorized' };
  }
  var rsh = ss.getSheetByName('requests'), id = String(body.attach_id || '');
  var hitRows = id && rsh ? readSheetAsObjects(rsh).rows.filter(function (r) { return String(r.attach_id) === id; }) : [];
  if (!hitRows.length) return { ok: false, error: 'not_found' };
  // 只給附件資料夾裡的檔（審查 #1）
  var file = reqAttachFile_(id);
  if (!file) return { ok: false, error: 'not_found' };
  // 上傳者（2026-12-22；ATTACH_OWNER_ON）：檔有標記時，只有「申請人＝上傳者」的單算數，別人拿這個編號送的單不算；沒標記的舊檔＝照舊。比對靠單號 id。
  var mode;
  try { mode = reqAttOwnerMode_(); } catch (e) { return reqAttBusy_(); }
  var legit = mode === 'off' ? null
    : reqAttLegitIds_(file, code, hitRows, function () { var rs = ss.getSheetByName('roster'); return rs ? readSheetAsObjects(rs).rows : []; });
  if (legit === undefined) {   // 說明欄讀不到：on＝請再試一次（不退回舊規則）；log＝照舊給檔、另記一筆讀取失敗
    if (mode === 'on') return reqAttBusy_();
    reqAttNote_('OWNER_ERR'); legit = null;
  }
  var looseRow = function (x) { return String(x.attach_id || '') === id; };
  var strictRow = function (x) { return looseRow(x) && (legit === null || legit[String(x.id)] === 1); };
  // 只給這把鑰匙看得到的申請附件（2026-10-29 審查：不算本店支援的人，本店主管看不到；營運系統代核帶 acting_name 照常）：
  // 帶 date＝那天已核准的申請（mgr_req_day），沒帶＝待審清單（mgr_req_pending）
  var date = String(body.date || ''), seen, seenStrict;
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'bad_date' };
    var day = lineHubCallStore_(st, { action: 'mgr_req_day', mgr_key: body.mgr_key, acting_name: body.acting_name, date: date });
    if (!day || !day.ok || !day.by_emp || typeof day.by_emp !== 'object') return { ok: false, error: 'busy', message: '暫時讀不到申請清單，請再試一次' };
    seen = Object.keys(day.by_emp).some(function (k) { return (day.by_emp[k] || []).some(looseRow); });
    seenStrict = seen && Object.keys(day.by_emp).some(function (k) { return (day.by_emp[k] || []).some(strictRow); });
  } else {
    var pend = lineHubCallStore_(st, { action: 'mgr_req_pending', mgr_key: body.mgr_key, acting_name: body.acting_name });
    if (!pend || !pend.ok || !Array.isArray(pend.items)) return { ok: false, error: 'busy', message: '暫時讀不到申請清單，請再試一次' };
    seen = pend.items.some(looseRow);
    seenStrict = seen && pend.items.some(strictRow);
  }
  if (mode === 'on' && legit !== null) seen = seenStrict;
  if (!seen) return { ok: false, error: 'not_found' };
  if (mode === 'log' && legit !== null && !seenStrict) reqAttNote_('OWNER');   // 開了 on 會被擋的才計數（只計數、照舊給檔）
  var blob = file.getBlob();
  return { ok: true, mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}
/* ══ 附件收緊：編輯器函式（負責人在光復編輯器選函式按執行；只印筆數、店代碼、單號、日期，不印姓名、不印金鑰）══ */
/** 切開關（光復指令碼屬性已滿 50 個，編輯器屬性區新增不了，所以用函式切）。只收下面三個鍵、固定幾種值，不是通用屬性設定器。
 *  mode：'1'／'log'＝設成那個值；null＝刪掉（回到沒設）；ATTACH_OWNER_MARK 只收 'off'。回切換後的狀態字串。 */
function reqAttSwitchSet_(key, mode) {
  var okKeys = { ATTACH_OWNER_ON: [null, 'log', '1'], ATTACH_GET_OPS_ONLY: [null, 'log', '1'], ATTACH_OWNER_MARK: [null, 'off'] };
  if (!okKeys[key] || okKeys[key].indexOf(mode) < 0) throw new Error('不收這個切換');
  var p = PropertiesService.getScriptProperties(), before = p.getProperty(key);
  if (mode === null) p.deleteProperty(key); else p.setProperty(key, mode);
  var after = p.getProperty(key);
  if ((after === null || after === undefined ? null : after) !== mode) throw new Error('切換沒有生效，請再執行一次');
  var msg = key + '：' + (before === null || before === undefined ? '沒設' : before) + ' → ' + (mode === null ? '沒設' : mode);
  Logger.log(msg);
  return msg;
}
function reqAttachOwnerSetLog() { return reqAttSwitchSet_('ATTACH_OWNER_ON', 'log'); }
function reqAttachOwnerSetOn() { return reqAttSwitchSet_('ATTACH_OWNER_ON', '1'); }
function reqAttachOwnerSetOff() { return reqAttSwitchSet_('ATTACH_OWNER_ON', null); }
function reqAttachOpsOnlySetLog() { return reqAttSwitchSet_('ATTACH_GET_OPS_ONLY', 'log'); }
function reqAttachOpsOnlySetOn() { return reqAttSwitchSet_('ATTACH_GET_OPS_ONLY', '1'); }
function reqAttachOpsOnlySetOff() { return reqAttSwitchSet_('ATTACH_GET_OPS_ONLY', null); }
function reqAttachMarkSetOff() { return reqAttSwitchSet_('ATTACH_OWNER_MARK', 'off'); }
function reqAttachMarkSetDefault() { return reqAttSwitchSet_('ATTACH_OWNER_MARK', null); }

/** 唯讀狀態：三個開關、計數、屬性總數、附件資料夾有標記的檔數（最多掃 4 分鐘）、每家店 managers 的 active／allow_acting 列數。只印數字。 */
function reqAttachStatus() {
  var p = PropertiesService.getScriptProperties(), L = function (s) { Logger.log(s); }, t0 = Date.now(), out = { ok: true };
  out.sw = { owner: reqAttOwnerMode_(), ops_only: reqAttOpsMode_(), mark: p.getProperty('ATTACH_OWNER_MARK') === 'off' ? 'off' : 'on' };
  L('開關：ATTACH_OWNER_ON=' + out.sw.owner + '、ATTACH_GET_OPS_ONLY=' + out.sw.ops_only + '、上傳寫標記=' + out.sw.mark);
  var note = {}; try { note = JSON.parse(p.getProperty('ATT_NOTE') || '{}') || {}; } catch (e) { note = {}; }
  out.note = note;
  ['NONOPS', 'OWNER', 'OWNER_PAY', 'OWNER_ERR'].forEach(function (k) { L('計數 ' + k + '（日期:筆數，最近 14 天）：' + JSON.stringify(note[k] || {})); });
  try { out.props = Object.keys(p.getProperties()).length; L('指令碼屬性總數：' + out.props + '（超過 50 個編輯器屬性區會變唯讀）'); } catch (e) { L('屬性總數讀不到'); }
  var total = 0, marked = 0, backfilled = 0, scanned = true;
  try {
    var it = reqAttFolderRO_().getFiles();
    while (it.hasNext()) {
      if (Date.now() - t0 > 240000) { scanned = false; break; }
      var o = reqAttOwnerOf_(it.next()); total++;
      if (o) { marked++; if (o.b) backfilled++; }
    }
  } catch (e) { scanned = false; L('附件資料夾讀不到：' + (e && e.message)); }
  out.files = { total: total, marked: marked, backfilled: backfilled, complete: scanned };
  L('附件檔：共 ' + total + '、有標記 ' + marked + '（其中事後補記 ' + backfilled + '）、沒標記（舊檔）' + (total - marked) + (scanned ? '' : '（沒掃完）'));
  out.managers = [];
  lineHubStores_().forEach(function (st) {
    try {
      var ss = st.code === '' ? getSS() : (st.ss_id ? SpreadsheetApp.openById(st.ss_id) : null), sh = ss && ss.getSheetByName('managers');
      if (!sh) { L('店 ' + st.code + '：沒有 managers 分頁'); return; }
      var rows = readSheetAsObjects(sh).rows, act = rows.filter(function (m) { return reqAttTrue_(m.active); });
      var row = { code: String(st.code), active: act.length, allow_acting: act.filter(function (m) { return reqAttTrue_(m.allow_acting); }).length };
      out.managers.push(row);
      L('店 ' + row.code + '：managers active ' + row.active + '、其中 allow_acting ' + row.allow_acting + '（預期剛好 1）');
    } catch (e) { L('店 ' + st.code + '：讀不到'); }
  });
  return out;
}

/** 最早建立的那一列（created_at 字串比大小；一樣就取表上較前面的） */
function reqAttEarliest_(list) {
  var best = list[0];
  list.forEach(function (x) { if (String(x.r.created_at) < String(best.r.created_at)) best = x; });
  return best;
}
/** 掃九家申請表上有 attach_id 的列，依編號分組。預設唯讀（opts.go===true 才寫回補標記，見 reqAttachOwnerBackfillGo）。
 *  印：有標記的檔數、標記對不上的列數（＝ATTACH_OWNER_ON=1 之後會被擋的待審／已核准列）、沒標記的舊檔數、舊檔被兩個以上不同的人引用的數量（＝可疑）。
 *  只印筆數與（店代碼、單號、日期）清單，不印姓名。補標記一次最多跑 5 分鐘；游標存屬性 ATT_BF_CURSOR，重跑接著做。 */
function reqAttachOwnerAudit(opts) {
  var go = !!(opts && opts.go === true), t0 = Date.now(), L = function (s) { Logger.log(s); };
  var stores = lineHubStores_(), rosters = {}, byId = {}, ids = [];
  var rosterOf = function (code) {
    if (rosters[code] === undefined) {
      try { var st = stores.filter(function (s) { return String(s.code) === code; })[0], r = st ? lineHubRoster_(st) : null; rosters[code] = r || []; } catch (e) { rosters[code] = []; }
    }
    return rosters[code];
  };
  stores.forEach(function (st) {
    try {
      var ss = st.code === '' ? getSS() : (st.ss_id ? SpreadsheetApp.openById(st.ss_id) : null), sh = ss && ss.getSheetByName('requests');
      if (!sh) return;
      readSheetAsObjects(sh).rows.forEach(function (r) {
        var id = String(r.attach_id || ''); if (!id) return;
        if (!byId[id]) { byId[id] = []; ids.push(id); }
        byId[id].push({ code: String(st.code), r: r });
      });
    } catch (e) { L('店 ' + st.code + '：申請表讀不到，這家沒掃'); }
  });
  ids.sort();
  var n = { files: ids.length, nofile: 0, marked: 0, rows_marked: 0, rows_mismatch: 0, old: 0, old_multi: 0, backfilled: 0, left: 0 };
  var bad = [], sus = [], P = PropertiesService.getScriptProperties(), startAt = 0;
  if (go) { var cur = Number(P.getProperty('ATT_BF_CURSOR')); startAt = isFinite(cur) && cur > 0 ? cur : 0; }
  var personKey = function (code, emp) {   // 同一支 LINE 綁的不同店帳號算同一個人
    var e = reqAttEmp_(emp), m = rosterOf(code).filter(function (x) { return reqAttEmp_(x.emp_id) === e && x.line_user_id; })[0];
    return m ? 'u:' + reqAttUidH_(String(m.line_user_id).trim()) : code + '|' + e;
  };
  for (var i = startAt; i < ids.length; i++) {
    var id = ids[i], list = byId[id], file = null;
    if (go && Date.now() - t0 > 300000) { P.setProperty('ATT_BF_CURSOR', String(i)); n.left = ids.length - i; break; }
    try { file = reqAttachFile_(id); } catch (e) { file = null; }
    if (!file) { n.nofile++; continue; }
    var own = reqAttOwnerOf_(file);
    if (own) {
      n.marked++;
      var perStore = {}; list.forEach(function (x) { (perStore[x.code] = perStore[x.code] || []).push(x.r); });
      Object.keys(perStore).forEach(function (code) {
        var legit = reqAttLegitIds_(file, code, perStore[code], function () { return rosterOf(code); }) || {};
        perStore[code].forEach(function (r) {
          if (String(r.status) !== 'pending' && String(r.status) !== 'approved') return;
          n.rows_marked++;
          if (legit[String(r.id)] !== 1) { n.rows_mismatch++; bad.push(code + ' ' + r.id + ' ' + r.date); }
        });
      });
      continue;
    }
    n.old++;
    var persons = {}; list.forEach(function (x) { persons[personKey(x.code, x.r.emp_id)] = 1; });
    if (Object.keys(persons).length > 1) { n.old_multi++; list.forEach(function (x) { sus.push(x.code + ' ' + x.r.id + ' ' + x.r.date); }); }
    if (!go) continue;
    var first = reqAttEarliest_(list);
    try {   // 補記：最早那張單的（店, 工號）＋名冊裡同一支 LINE 的其他帳號；說明欄原本有別的內容就不動
      if (String(file.getDescription() || '') !== '') continue;
      var e0 = reqAttEmp_(first.r.emp_id), pairs = [[first.code, e0]], uid = '';
      var mine0 = rosterOf(first.code).filter(function (x) { return reqAttEmp_(x.emp_id) === e0 && x.line_user_id; })[0];
      if (mine0) {
        uid = String(mine0.line_user_id).trim();
        stores.forEach(function (st) {
          rosterOf(String(st.code)).forEach(function (x) {
            if (x.line_user_id && String(x.line_user_id).trim() === uid && !(String(st.code) === first.code && reqAttEmp_(x.emp_id) === e0)) pairs.push([String(st.code), reqAttEmp_(x.emp_id)]);
          });
        });
      }
      file.setDescription(REQ_ATT_MARK_ + JSON.stringify({ a: pairs.slice(0, 20), u: uid ? reqAttUidH_(uid) : '', t: Date.now(), b: 1 }));
      n.backfilled++;
    } catch (e) { L('補記失敗一筆（單號 ' + first.r.id + '）'); }
  }
  if (go && !n.left) P.deleteProperty('ATT_BF_CURSOR');
  L('申請表上有附件的檔：' + n.files + '（不在附件資料夾／讀不到 ' + n.nofile + '）');
  L('有標記的檔：' + n.marked + '；其中待審／已核准的列 ' + n.rows_marked + '、標記對不上的列 ' + n.rows_mismatch + '（＝ATTACH_OWNER_ON=1 後會被擋；開之前要是 0）');
  bad.slice(0, 50).forEach(function (s) { L('  對不上：' + s); });
  L('沒標記的舊檔：' + n.old + '；被兩個以上不同的人引用（可疑）：' + n.old_multi);
  sus.slice(0, 50).forEach(function (s) { L('  可疑：' + s); });
  if (go) L('補記：已補 ' + n.backfilled + (n.left ? '；還有 ' + n.left + ' 個沒跑到，請再執行一次' : '；全部跑完'));
  return n;
}
/** 事後補標記（Q1 選 A 才用）：等於 reqAttachOwnerAudit({go:true})。編輯器按不了帶參數的函式，所以另開這支。 */
function reqAttachOwnerBackfillGo() { return reqAttachOwnerAudit({ go: true }); }
/** 只清掉事後補記（b:1）的標記；上傳當下寫的標記不動。一次最多跑 5 分鐘，沒跑完會說，再執行一次。 */
function reqAttachOwnerBackfillUndo() {
  var t0 = Date.now(), n = 0, scanned = 0, left = false;
  try {
    var it = reqAttFolderRO_().getFiles();
    while (it.hasNext()) {
      if (Date.now() - t0 > 300000) { left = true; break; }
      var f = it.next(), o = reqAttOwnerOf_(f); scanned++;
      if (o && o.b) { f.setDescription(''); n++; }
    }
  } catch (e) { Logger.log('清除中斷：' + (e && e.message)); left = true; }
  Logger.log('補記標記已清 ' + n + '（掃了 ' + scanned + ' 個檔）' + (left ? '；還沒掃完，請再執行一次' : '；全部跑完'));
  return { cleared: n, scanned: scanned, complete: !left };
}
/** 清掉 log 模式的計數（屬性 ATT_NOTE）：觀察完、或要重新數時執行；順便讓屬性總數少 1。 */
function reqAttachNoteClear() { PropertiesService.getScriptProperties().deleteProperty('ATT_NOTE'); Logger.log('計數已清（ATT_NOTE）'); }
/** 一次性授權（負責人在光復編輯器執行）：讓附件存得進雲端硬碟。只建／讀資料夾，不動其他檔案。 */
function reqAuthorizeDrive() {
  var f = lineHubAttachFolder_();
  Logger.log('附件資料夾：' + f.getName() + '（' + f.getId() + '）授權完成');
  return f.getId();
}

/* 意見回饋（2026-10-09）：同仁打「建議：…」→ 存光復試算表 feedback 分頁（時間、店、工號、姓名、內容），回一張謝謝卡片。 */
function lineHubFeedback_(userId, text) {
  var t = String(text || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300);
  // = + - @ 開頭 Sheets 會當公式跑（沒綁定的好友也能送「建議：」）→ 第一個字換成全形（2026-10-29 審查）
  t = t.replace(/^[=+\-@]/, function (c) { return { '=': '＝', '+': '＋', '-': '－', '@': '＠' }[c]; });
  if (!t) return lineHubNoticeCard_('意見回饋', '請在「建議：」後面寫上你的想法再送出。');
  var mine = lineHubMine_(userId, null, true), who = mine[0];
  var ss = getSS(), sh = ss.getSheetByName('feedback');
  if (!sh) { sh = ss.insertSheet('feedback'); sh.getRange(1, 1, 1, 5).setValues([['ts', 'store', 'emp_id', 'name', 'text']]); }
  sh.appendRow([nowTaipeiIso(), who ? String(who.st.name) : '', who ? String(who.row.emp_id) : '', who ? String(who.row.name) : '', t]);
  return lineHubNoticeCard_('收到你的建議', '謝謝！你的建議已經記下來，會轉給負責的主管。', 'ok');
}
