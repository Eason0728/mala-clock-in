/**
 * 表單簽核「輪到你簽」LINE 私訊通知：打卡端那一半（2026-12-23；規格 dzy repo docs/approvals/line-notify-spec.md A.2、A.3、C）。
 *
 * 只部署在光復後端（LineHub.gs 只在光復；機器人權杖 LINE_HUB_BOT_TOKEN、九店名冊設定 LINE_HUB_STORES_CONFIG 也只在光復）。
 * 管理系統（Mac mini）用 svc 金鑰（＝指令碼屬性 STAFF_SVC_KEY）送 {action:'line_hub_apv_notify', v:1, svc_key, items:[…]}：
 *   items[i]＝{ op:'<32 位小寫 hex>', emp_no:'DZY901', keys:[1–20 個字串，各 ≤80 字], to:[0–6 個 {store, emp_id}], text:'【表單簽核】…' }，最多 10 筆。
 *   emp_no（DZY 編號，必填，^DZY\d{3,4}$）；to 可以是空陣列（這個人完全沒有打卡對照）。契約 v1.1（2026-12-23 主管改回「行政群綁定」），
 *   對照 tests/fixtures/apv-notify-contract-v1.json（與 dzy-minikit 同名檔逐字相同，測試釘 sha256）。
 * 這裡只做三件事：找到這個人的 LINE userId（①名冊：跨店，依 to 的順序，第一個在職且已綁 LINE 的列；②名冊沒有才查 ApvBind.gs 的
 *   apv_line_bind 表裡這個 emp_no 的 active 列；都沒有＝no_line）、push 一則私訊、回結果代碼。
 *
 * 安全規則（spec A.2）：
 *   ‧驗證沿用 svcAuth_（SvcStaff.gs）：unauthorized／bad_version。
 *   ‧開關 APV_NOTIFY_ON（指令碼屬性，只有恰好 '1' 才開；沒設＝關）：關著回 {ok:false,error:'off'}，不讀名冊、不 push。
 *   ‧沒有機器人權杖回 no_token；格式不對回 bad_input（整批不發）。
 *   ‧text 必須以「【表單簽核】」開頭、≤1000 字、內含網址只准 https://dzy.mozhuting.com/ 開頭（其他 http 一律 bad_input，
 *     防止被拿來對同仁發任意連結）。store 只認九個代碼（gf 對到設定裡 code 為空字串那家）。
 *   ‧v1.2（2026-12-23，董事長、執行長私訊要「開頭是招呼語」）：除了上面的舊開頭，另接受「招呼語格式」＝
 *     第一行是招呼語（1–40 字、至少一個非空白字、不含任何控制字元與零寬字元、不含「【」「】」、不含 http 與 :// ），
 *     第二行以「【待辦提醒】」開頭，而且整段至少要含一個 https://dzy.mozhuting.com/ 開頭的網址（舊開頭不要求網址，維持原樣）。
 *     其餘檢查（長度上限、網址白名單、每月上限、6 小時去重、開關、綁定）一字不變。規則範例檔 tests/fixtures/apv-notify-greet-v1.json（兩個 repo 逐字相同）。
 *   ‧收件人只來自名冊（to 只是「去哪家店找哪個工號」）；回應任何情況都不帶 userId、姓名、名冊內容。
 *   ‧每月上限 APV_NOTIFY_MONTH_CAP（指令碼屬性；沒設或不是整數＝程式預設 60）；已送則數存在指令碼屬性 APV_NOTIFY_N_<YYYYMM>（台北月份）。
 *     只算真的送出去的（200），409 不算。不上 LockService（唯一呼叫者是 mini、一次一批，避免跟打卡搶鎖）。
 *   ‧同一個 op 送成功後 6 小時內再來＝dup、不再 push（CacheService apvn:<op>）。
 *   ‧X-Line-Retry-Key：由 op（32 位 hex）轉成 UUID 形式；同一個重試鍵再送，LINE 回 409＝已受理過，視為成功（sent）。
 *     ⚠ 未經 LINE 官方文件核對（寫程式當下沒有上網查）：這是依「LINE 對同一重試鍵 24 小時內不重送、回 409」的一般認知實作；
 *       部署前要對官方文件再核一次（push 的 X-Line-Retry-Key 標頭與 409 的意義）。核對有出入，只需要改 apvNotifyPushOne_ 裡 409 那一支。
 * 結果代碼：sent／dup／no_line／push_rejected（LINE 回 400 或 403）／quota（429）／cap／push_error（其餘非 200、逾時、例外）／unreadable（名冊讀不到）。
 *
 * 不新增任何試算表分頁、不改任何既有分頁欄位；AttAlert.gs、webhook、綁定流程都不動。
 * 回退：刪光復指令碼屬性 APV_NOTIFY_ON 即停（立刻生效）；或移除 LineHub.gs LINE_HUB_HANDLERS 那一行＋本檔。
 * 依賴（都在光復專案）：SvcStaff.gs svcAuth_／svcFail_、LineHub.gs lineHubStores_／lineHubSS_／lineHubSheetRows_／lineHubActive_、
 *   ApvBind.gs apvBindLookup_（沒有那個檔＝不查綁定表）。查綁定表只讀、不建分頁，也不看 APV_BIND_ON（關掉綁定指令後，已綁的人仍收得到）。
 */

var APV_NOTIFY_STORES = ['gf', 'mztjs', 'mztgf', 'mztlzl', 'mztmc', 'mztrg', 'mztwx', 'hq', 'cf'];
var APV_NOTIFY_TEXT_HEAD = '【表單簽核】';
var APV_NOTIFY_TEXT_HEAD2 = '【待辦提醒】';   // v1.2 招呼語格式：第二行的固定開頭
var APV_NOTIFY_GREET_MAX = 40;               // v1.2 招呼語（第一行）字數上限（JS length）
var APV_NOTIFY_TEXT_MAX = 1000;
var APV_NOTIFY_URL_PREFIX = 'https://dzy.mozhuting.com/';
var APV_NOTIFY_PUSH_URL = 'https://api.line.me/v2/bot/message/push';
var APV_NOTIFY_ITEMS_MAX = 10;
var APV_NOTIFY_KEYS_MAX = 20;
var APV_NOTIFY_KEY_LEN = 80;
var APV_NOTIFY_TO_MAX = 6;
var APV_NOTIFY_DEDUP_SEC = 21600;     // 6 小時
var APV_NOTIFY_CAP_DEFAULT = 60;      // APV_NOTIFY_MONTH_CAP 沒設時的上限（2026-12-23 大腦交辦包；規格 C 節原寫 100，以交辦包為準）

/** 台北月份 YYYYMM（不依賴 Utilities，測試好控制時間）。 */
function apvNotifyMonth_() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7).replace('-', '');
}

/** op（32 位小寫 hex）→ UUID 形式（8-4-4-4-12），給 X-Line-Retry-Key。 */
function apvNotifyRetryKey_(op) {
  return op.slice(0, 8) + '-' + op.slice(8, 12) + '-' + op.slice(12, 16) + '-' + op.slice(16, 20) + '-' + op.slice(20, 32);
}

/** v1.2 招呼語格式：第一行（1–40 字、不全是空白、無控制字元／零寬字元、無「【」「】」、無 http 與 ://）＋第二行以「【待辦提醒】」開頭。 */
function apvNotifyGreetOk_(text) {
  var nl = text.indexOf('\n');
  if (nl < 1) return false;                                   // 沒有換行，或第一行是空的
  var greet = text.slice(0, nl);
  if (greet.length > APV_NOTIFY_GREET_MAX || !/\S/.test(greet)) return false;
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/.test(greet)) return false;   // \r、tab 等一律不准
  if (/[【】]/.test(greet) || /http|:\/\//i.test(greet)) return false;
  return text.slice(nl + 1).indexOf(APV_NOTIFY_TEXT_HEAD2) === 0;
}

/** text 規則：前綴（舊「【表單簽核】」或 v1.2 招呼語格式）、長度、網址白名單。通過回 true。 */
function apvNotifyTextOk_(text) {
  if (typeof text !== 'string' || text.length > APV_NOTIFY_TEXT_MAX) return false;
  var oldHead = text.indexOf(APV_NOTIFY_TEXT_HEAD) === 0;
  if (!oldHead && !apvNotifyGreetOk_(text)) return false;
  var urls = text.match(/https?:\/\/\S*/gi) || [];
  for (var i = 0; i < urls.length; i++) if (urls[i].indexOf(APV_NOTIFY_URL_PREFIX) !== 0) return false;
  if (!oldHead && urls.length < 1) return false;              // 招呼語格式一定要有限定網址（舊開頭維持不要求）
  // 把合格網址拿掉後，不准還剩任何 http(s): 或 :// 的痕跡（例：大小寫混寫、全形空白隔開的第二個網址）
  var rest = text.replace(/https?:\/\/\S*/gi, '');
  if (/https?:|:\/\//i.test(rest)) return false;
  return true;
}

/** 這筆的 DZY 編號（契約 v1.1：必填，^DZY\d{3,4}$）；不合格回 null。 */
function apvNotifyEmp_(it) {
  var v = it.emp_no;
  return (typeof v === 'string' && /^DZY\d{3,4}$/.test(v)) ? v : null;
}

/** 整批格式檢查。通過回 null，否則回原因（只給呼叫端自己看，不回給對方細節）。 */
function apvNotifyValidate_(b) {
  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > APV_NOTIFY_ITEMS_MAX) return 'items';
  for (var i = 0; i < b.items.length; i++) {
    var it = b.items[i];
    if (!it || typeof it !== 'object' || Array.isArray(it)) return 'item';
    if (typeof it.op !== 'string' || !/^[0-9a-f]{32}$/.test(it.op)) return 'op';
    if (!Array.isArray(it.keys) || it.keys.length < 1 || it.keys.length > APV_NOTIFY_KEYS_MAX) return 'keys';
    for (var k = 0; k < it.keys.length; k++) {
      if (typeof it.keys[k] !== 'string' || !it.keys[k] || it.keys[k].length > APV_NOTIFY_KEY_LEN) return 'key';
    }
    if (!Array.isArray(it.to) || it.to.length > APV_NOTIFY_TO_MAX) return 'to';
    var emp = apvNotifyEmp_(it);
    if (emp === null) return 'emp_no';
    for (var t = 0; t < it.to.length; t++) {
      var d = it.to[t];
      if (!d || typeof d !== 'object' || typeof d.store !== 'string' || APV_NOTIFY_STORES.indexOf(d.store) === -1) return 'store';
      if (typeof d.emp_id !== 'string' || !String(d.emp_id).trim() || d.emp_id.length > 40) return 'emp_id';
    }
    if (!apvNotifyTextOk_(it.text)) return 'text';
  }
  return null;
}

/** 本月上限：指令碼屬性 APV_NOTIFY_MONTH_CAP（非負整數）；沒設或不合法＝程式預設。 */
function apvNotifyCap_(props) {
  var raw = props.getProperty('APV_NOTIFY_MONTH_CAP');
  if (raw === null || raw === undefined || !/^\s*\d+\s*$/.test(String(raw))) return APV_NOTIFY_CAP_DEFAULT;
  return parseInt(raw, 10);
}

/** 找出店代碼對到的設定列；找不到回 null。gf＝設定裡 code 為空字串那家。 */
function apvNotifyStoreCfg_(code) {
  var list = lineHubStores_();
  for (var i = 0; i < list.length; i++) {
    if ((code === 'gf' && list[i].code === '') || (code !== 'gf' && list[i].code === code)) return list[i];
  }
  return null;
}

/** 讀某店名冊（同一次呼叫同一家只讀一次；讀不到存 null，不重試）。 */
function apvNotifyRoster_(memo, code) {
  if (Object.prototype.hasOwnProperty.call(memo, code)) return memo[code];
  var rows = null;
  try {
    var st = apvNotifyStoreCfg_(code);
    if (st) rows = lineHubSheetRows_(lineHubSS_(st), 'roster');
  } catch (e) { rows = null; }
  memo[code] = rows;
  return rows;
}

/** 依 to 的順序找第一個「在職、line_user_id 非空」的名冊列。回 {uid} 或 {uid:'', unreadable:bool}。uid 絕不離開本檔。 */
function apvNotifyResolve_(memo, to) {
  var unreadable = false;
  for (var i = 0; i < to.length; i++) {
    var rows = apvNotifyRoster_(memo, to[i].store);
    if (rows === null) { unreadable = true; continue; }
    var want = String(to[i].emp_id).trim();
    for (var j = 0; j < rows.length; j++) {
      var r = rows[j];
      if (String(r.emp_id).trim() === want && lineHubActive_(r)) {
        var uid = String(r.line_user_id || '').trim();
        if (uid) return { uid: uid, unreadable: false };
      }
    }
  }
  return { uid: '', unreadable: unreadable };
}

/** 名冊找不到時查綁定表（ApvBind.gs）。回 {uid} 或 {uid:'', unreadable:bool}；同一個 emp_no 同一次呼叫只查一次。 */
function apvNotifyBindResolve_(memo, emp) {
  if (!emp || typeof apvBindLookup_ !== 'function') return { uid: '', unreadable: false };
  var k = 'bind:' + emp;
  if (!Object.prototype.hasOwnProperty.call(memo, k)) {
    try { memo[k] = { uid: apvBindLookup_(emp), unreadable: false }; } catch (e) { memo[k] = { uid: '', unreadable: true }; }
  }
  return memo[k];
}

/** 送一則並對照結果代碼；回 {result, http?}。例外一律 push_error（不帶例外文字，免得夾帶 userId）。 */
function apvNotifyPushOne_(token, uid, it) {
  var res;
  try {
    res = UrlFetchApp.fetch(APV_NOTIFY_PUSH_URL, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + token, 'X-Line-Retry-Key': apvNotifyRetryKey_(it.op) },
      payload: JSON.stringify({ to: uid, messages: [{ type: 'text', text: it.text }] })
    });
  } catch (e) { return { result: 'push_error' }; }
  var code = 0;
  try { code = res.getResponseCode(); } catch (e2) { return { result: 'push_error' }; }
  if (code === 200) return { result: 'sent', http: 200, fresh: true };
  if (code === 409) return { result: 'sent', http: 409 };   // 同一個重試鍵已受理過（未經官方文件核對，見檔頭）
  if (code === 400 || code === 403) return { result: 'push_rejected', http: code };
  if (code === 429) return { result: 'quota', http: 429 };
  return { result: 'push_error', http: code };
}

/** line_hub_apv_notify 的處理函式（LineHub.gs 的 LINE_HUB_HANDLERS 呼叫）。 */
function apvNotifyHandle_(b) {
  var bad = svcAuth_(b || {});
  if (bad) return bad;
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('APV_NOTIFY_ON') !== '1') return { ok: false, error: 'off' };
  var token = (typeof LINE_HUB_BOT_TOKEN !== 'undefined') ? LINE_HUB_BOT_TOKEN : '';
  if (!token) return { ok: false, error: 'no_token' };
  if (apvNotifyValidate_(b)) return { ok: false, error: 'bad_input' };

  var cache = CacheService.getScriptCache();
  var cap = apvNotifyCap_(props), countKey = 'APV_NOTIFY_N_' + apvNotifyMonth_();
  var memo = {}, results = [];
  b.items.forEach(function (it) {
    var out = { op: it.op, result: 'push_error' };
    try {
      if (cache.get('apvn:' + it.op)) { out.result = 'dup'; return; }
      var who = apvNotifyResolve_(memo, it.to);
      if (!who.uid) {   // 名冊（打卡綁定）沒有 → 查行政群／私訊綁定表
        var emp = apvNotifyEmp_(it), bd = apvNotifyBindResolve_(memo, emp);
        if (bd.uid) who = { uid: bd.uid, unreadable: false };
        else if (bd.unreadable) who.unreadable = true;
      }
      if (!who.uid) { out.result = who.unreadable ? 'unreadable' : 'no_line'; return; }
      var used = parseInt(props.getProperty(countKey) || '0', 10) || 0;
      if (used >= cap) { out.result = 'cap'; return; }
      var r = apvNotifyPushOne_(token, who.uid, it);
      out.result = r.result;
      if (r.http) out.http = r.http;
      if (r.result === 'sent') {   // 已經送出去了：記帳失敗也不能改成失敗結果（會被重送）
        try { cache.put('apvn:' + it.op, '1', APV_NOTIFY_DEDUP_SEC); } catch (e1) { /* 少一道去重，LINE 的重試鍵還擋著 */ }
        try { if (r.fresh) props.setProperty(countKey, String(used + 1)); } catch (e2) { /* 少算一則 */ }
      }
    } catch (e) { out.result = 'push_error'; delete out.http; }
    finally { results.push(out); }
  });
  return { ok: true, results: results };
}
