/**
 * 簽核通知綁定（2026-12-23 主管定案「行政群綁定」；規格 dzy repo docs/approvals/line-notify-spec.md 的修訂版）：
 * 沒有打卡綁定的簽核人，在行政群（或一對一私訊官方帳號）輸入「綁定簽核通知 DZY###」，把自己的 LINE 帳號對到 DZY 編號；
 * ApvNotify.gs 發私訊時，名冊（打卡綁定）找不到才查這張綁定表。輸入「解除簽核通知」停用自己的綁定。
 *
 * 只部署在光復（同 LineHub.gs／AttAlert.gs 的 webhook 路徑）。依賴 AttAlert.gs 的 attAlertProps_／attAlertEnabled_／attAlertReply_／attAlertNow_／attAlertIso_。
 *
 * 開關：光復指令碼屬性 APV_BIND_ON，**恰好 '1'** 才處理綁定指令；沒設＝關，群組與私訊的行為與沒有這個檔時完全相同
 * （apvBindTry_ 第一件事就回 false，不讀分頁、不回覆）。發私訊的開關是另一把 APV_NOTIFY_ON（ApvNotify.gs）。
 *
 * 指令（半形全形皆可、大小寫不拘、前後空白忽略、中間空白可有可無）：
 *   綁定簽核通知 DZY901   → 記下「發話人的 userId ↔ DZY901」
 *   解除簽核通知          → 停用「發話人自己」的綁定
 * 只在兩個地方認：①已綁定的行政群（ATT_GROUP_ID，AttAlert.gs attAlertOnEvent_ 的掛勾）②一對一私訊（LineHub.gs handleLineWebhook_ 的掛勾）。
 * 其他群、其他文字一律不處理（照原本流程走）。不呼叫 LINE 取個人資料的 API、不存顯示名稱。
 *
 * 儲存：光復試算表分頁 apv_line_bind（第一次綁定才建；不動任何既有分頁欄位）
 *   emp_no｜line_user_id｜bound_at｜active｜replaced_at      （全部存成文字；active＝TRUE／FALSE）
 *   一個 DZY 只有一列 active（重綁＝舊列停用、新列生效）；同一個 userId 改綁別的 DZY＝他原本那列停用。寫入上 LockService，拿不到鎖回「系統忙碌，請再輸入一次」。
 *
 * 防冒綁（私訊看不到）：私訊綁定／取代成功後，把一行「簽核通知：DZY### 已由私訊綁定（若不是本人請通知資訊部）」寄放在指令碼屬性 APV_BIND_NOTICE，
 *   下一次行政群有人說話時由 attAlertDeliver_ 用 reply（免費）一起帶出；絕不 push 群組。寄放與綁定寫入同一個鎖內做，綁定寫失敗就收回寄放。
 *   帶出前先「領走」（鎖內讀、刪），reply 失敗再放回；與考勤異常提醒同則 reply 一起送（總則數 ≤5，考勤提醒優先，放不下的公告留到下一則）。
 *   綁定指令那一則訊息的 replyToken 由綁定回覆使用，所以那一則不帶考勤提醒（寄放的考勤提醒原封不動，下一則群組訊息才帶出）。
 *   行政群沒綁（沒有 ATT_GROUP_ID）時，私訊綁定一律拒絕（留不了公開痕跡），回「請改在行政群輸入」。
 * 回退：刪指令碼屬性 APV_BIND_ON 即停（立刻生效）；apv_line_bind 分頁留著無害（沒有程式在關閉後讀它之外的用途；ApvNotify.gs 查綁定時只讀）。
 */
var APV_BIND_SHEET = 'apv_line_bind';
var APV_BIND_HEADERS = ['emp_no', 'line_user_id', 'bound_at', 'active', 'replaced_at'];
var APV_BIND_NOTICE_PROP = 'APV_BIND_NOTICE';
var APV_BIND_NOTICE_MAX = 20;
var APV_BIND_MSG_BUSY = '系統忙碌，請再輸入一次';
var APV_BIND_MSG_NOFRIEND = '請先把本帳號加為好友再輸入一次';

function apvBindOn_() {
  try { return attAlertProps_().getProperty('APV_BIND_ON') === '1'; } catch (e) { return false; }
}

/** 解析指令：回 {kind:'bind', emp:'DZY901'}、{kind:'unbind'} 或 null。 */
function apvBindParse_(text) {
  var s = String(text === undefined || text === null ? '' : text);
  try { s = s.normalize('NFKC'); } catch (e) { /* 沒有 normalize 就只認半形 */ }
  s = s.replace(/[\s　]+/g, ' ').trim();
  var m = /^綁定簽核通知\s*DZY\s*(\d{3,4})$/i.exec(s);
  if (m) return { kind: 'bind', emp: 'DZY' + m[1] };
  if (/^解除簽核通知$/.test(s)) return { kind: 'unbind' };
  return null;
}

function apvBindIsActive_(v) { return v === true || String(v).toLowerCase() === 'true'; }

/** 讀綁定分頁。回 {sh, idx:{欄名:欄號0起}, rows:[{n:列號, emp, uid, active}]}；沒有分頁回 null（create=true 時才建）。 */
function apvBindRead_(create) {
  var ss = getSS(), sh = ss.getSheetByName(APV_BIND_SHEET);
  if (!sh) {
    if (!create) return null;
    sh = ss.insertSheet(APV_BIND_SHEET);
    sh.getRange(1, 1, 1, APV_BIND_HEADERS.length).setNumberFormat('@').setValues([APV_BIND_HEADERS]);
  }
  var vals = sh.getDataRange().getValues();
  var head = (vals[0] || []).map(String), idx = {};
  APV_BIND_HEADERS.forEach(function (h) { idx[h] = head.indexOf(h); });
  if (APV_BIND_HEADERS.some(function (h) { return idx[h] < 0; })) throw new Error('apv_line_bind 表頭不對');
  var rows = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!String(r[idx.emp_no]).trim()) continue;
    rows.push({ n: i + 1, emp: String(r[idx.emp_no]).trim(), uid: String(r[idx.line_user_id]).trim(), active: apvBindIsActive_(r[idx.active]) });
  }
  return { sh: sh, idx: idx, rows: rows };
}

/** ApvNotify.gs 用：這個 DZY 現在生效的 userId（沒有分頁或沒有 active 列回 ''）。讀不到丟例外。只讀、不建分頁。 */
function apvBindLookup_(emp) {
  var d = apvBindRead_(false);
  if (!d) return '';
  var uid = '';
  d.rows.forEach(function (r) { if (r.active && r.emp === emp && r.uid) uid = r.uid; });   // 理論上只有一列；有多列取最後一列
  return uid;
}

function apvBindSetCell_(d, n, col, v) { d.sh.getRange(n, d.idx[col] + 1).setNumberFormat('@').setValue(v); }

/**
 * 寫綁定／解除（呼叫端已確認指令與 userId）。回 {ok:false, busy:true} 或 {ok:true, changed, replaced, had}。
 * noticeText＝要寄放的公告（私訊綁定才給）；和綁定同一個鎖內寫，綁定寫失敗就收回。
 */
function apvBindWrite_(cmd, uid, noticeText) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return { ok: false, busy: true };
  var noticeAdded = false;
  try {
    var iso = attAlertIso_(attAlertNow_());
    var d = apvBindRead_(cmd.kind === 'bind');
    if (cmd.kind === 'unbind') {
      var mine = d ? d.rows.filter(function (r) { return r.active && r.uid === uid; }) : [];
      mine.forEach(function (r) { apvBindSetCell_(d, r.n, 'active', 'FALSE'); apvBindSetCell_(d, r.n, 'replaced_at', iso); });
      return { ok: true, changed: mine.length > 0, had: mine.length > 0 };
    }
    var same = d.rows.filter(function (r) { return r.active && r.emp === cmd.emp && r.uid === uid; });
    var others = d.rows.filter(function (r) { return r.active && !(r.emp === cmd.emp && r.uid === uid) && (r.emp === cmd.emp || r.uid === uid); });
    var replaced = others.some(function (r) { return r.emp === cmd.emp && r.uid !== uid; });   // 蓋掉「別人」原本的綁定
    if (same.length && !others.length) return { ok: true, changed: false, replaced: false };    // 一模一樣：什麼都不寫、不寄放
    if (noticeText) { apvBindNoticeAdd_(noticeText); noticeAdded = true; }
    try {
      others.forEach(function (r) { apvBindSetCell_(d, r.n, 'active', 'FALSE'); apvBindSetCell_(d, r.n, 'replaced_at', iso); });
      if (!same.length) {
        var row = d.sh.getLastRow() + 1;
        d.sh.getRange(row, 1, 1, APV_BIND_HEADERS.length).setNumberFormat('@')
          .setValues([APV_BIND_HEADERS.map(function (h) { return h === 'emp_no' ? cmd.emp : h === 'line_user_id' ? uid : h === 'bound_at' ? iso : h === 'active' ? 'TRUE' : ''; })]);
      }
    } catch (e) {
      if (noticeAdded) apvBindNoticeRemoveLast_(noticeText);
      throw e;
    }
    return { ok: true, changed: true, replaced: replaced };
  } finally { lock.releaseLock(); }
}

// ───────────────────────── 寄放的公告（APV_BIND_NOTICE）─────────────────────────
function apvBindNoticeList_() {
  var raw = attAlertProps_().getProperty(APV_BIND_NOTICE_PROP), a = null;
  try { a = raw ? JSON.parse(raw) : []; } catch (e) { a = []; }
  return Array.isArray(a) ? a.filter(function (x) { return typeof x === 'string' && x; }) : [];
}
function apvBindNoticeSave_(a) {
  var p = attAlertProps_();
  if (a.length) p.setProperty(APV_BIND_NOTICE_PROP, JSON.stringify(a.slice(-APV_BIND_NOTICE_MAX))); else p.deleteProperty(APV_BIND_NOTICE_PROP);
}
/** 呼叫端要自己持有鎖。 */
function apvBindNoticeAdd_(text) { var a = apvBindNoticeList_(); a.push(String(text).slice(0, 200)); apvBindNoticeSave_(a); }
function apvBindNoticeRemoveLast_(text) {
  var a = apvBindNoticeList_(), i = a.lastIndexOf(String(text).slice(0, 200));
  if (i >= 0) { a.splice(i, 1); apvBindNoticeSave_(a); }
}
/** 領走最多 max 則（鎖內讀＋刪）。開關關著、max<=0、沒東西、拿不到鎖都回 []（拿不到鎖＝下一則群組訊息再帶）。 */
function apvBindTakeNotices_(max) {
  if (!(max > 0) || !apvBindOn_()) return [];
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(500)) return [];
  try {
    var a = apvBindNoticeList_();
    if (!a.length) return [];
    var take = a.slice(0, max);
    apvBindNoticeSave_(a.slice(take.length));
    return take;
  } catch (e) { return []; } finally { lock.releaseLock(); }
}
/** reply 沒送成功時把領走的放回最前面。 */
function apvBindRestoreNotices_(taken) {
  if (!taken || !taken.length) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) { console.error('apv-bind 公告放回失敗（鎖）：' + taken.length + ' 則'); return; }
  try { apvBindNoticeSave_(taken.concat(apvBindNoticeList_())); } catch (e) { console.error('apv-bind 公告放回失敗：' + e); } finally { lock.releaseLock(); }
}
/** 行政群裡沒有考勤提醒要帶時（AttAlert.gs attAlertDeliver_ 在沒有 ATT_HAS_PENDING 時呼叫）：只帶公告。 */
function apvBindDeliverNoticesOnly_(ev) {
  if (!ev || !ev.replyToken || !apvBindOn_()) return;
  var notes = apvBindTakeNotices_(ATT_ALERT_MAX_MESSAGES);
  if (!notes.length) return;
  var ok = false;
  try { var code = attAlertReply_(ev.replyToken, notes); ok = code >= 200 && code < 300; }
  catch (e) { console.error('apv-bind 公告帶出例外：' + e); }
  if (!ok) apvBindRestoreNotices_(notes);
}

// ───────────────────────── 指令處理 ─────────────────────────
/**
 * 回 true＝這則訊息是綁定指令且已處理（呼叫端不再往下走）；false＝不是（或開關關著）。
 * scope：'group'（呼叫端已確認是已綁定的行政群）｜'dm'（一對一私訊）。任何例外都收在這裡：是指令就回「系統忙碌」並回 true。
 */
function apvBindTry_(ev, scope) {
  if (!ev || ev.type !== 'message' || !ev.message || ev.message.type !== 'text') return false;
  if (!apvBindOn_()) return false;
  var cmd = apvBindParse_(ev.message.text);
  if (!cmd) return false;
  var text = APV_BIND_MSG_BUSY;
  try {
    var uid = String((ev.source && ev.source.userId) || '');
    if (!uid) text = APV_BIND_MSG_NOFRIEND;
    else if (scope === 'dm' && cmd.kind === 'bind' && !(attAlertEnabled_() && attAlertProps_().getProperty('ATT_GROUP_ID'))) {
      text = '目前無法在私訊綁定，請改在行政群輸入。';
    } else {
      var notice = (scope === 'dm' && cmd.kind === 'bind') ? '簽核通知：' + cmd.emp + ' 已由私訊綁定（若不是本人請通知資訊部）' : '';
      var r = apvBindWrite_(cmd, uid, notice);
      if (!r.ok) text = APV_BIND_MSG_BUSY;
      else if (cmd.kind === 'unbind') text = r.had ? '已解除簽核通知綁定。' : '你目前沒有簽核通知的綁定。';
      else {
        text = '已綁定簽核通知：' + cmd.emp + '。之後有單等這位簽核時會私訊通知' + (scope === 'group' ? '；請先把本帳號加為好友才收得到。' : '。');
        if (r.replaced) text += '\n原本的綁定已取代';
      }
    }
  } catch (e) { console.error('apv-bind 處理失敗：' + e); text = APV_BIND_MSG_BUSY; }
  try { attAlertReply_(ev.replyToken, [text]); } catch (e2) { console.error('apv-bind 回覆失敗：' + e2); }
  return true;
}
