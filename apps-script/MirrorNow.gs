/**
 * 薪資頁「立刻同步」（只部署到「光復」——掛著 PAYROLL_HANDLERS 的那個專案；2026-12-01 主管定案甲案）
 *
 * 背景：在央廚打卡的總部同仁（例：工號 HQ-01），打卡紀錄在央廚表；總部表每天 04、12、18 點由總部後端
 * （Mirror.gs mirrorFromSources）把她們的 events／approved／leave 整批同步過來。會計要「當下」就看到 → 按這顆。
 *
 * 路線（不新增任何金鑰）：
 *   瀏覽器 →（管理系統登入＋薪酬權限）→ Mac mini 代轉（帶光復管理金鑰）→ 這裡 payroll_mirror_now
 *   → 在那個計薪單位的打卡試算表（總部表）mirror_req 分頁寫一張單（光復本來就寫得進各店打卡表，同 ot_month 分頁）
 *   → 伺服器對伺服器打總部後端 mirror_kick（網址取 LINE_HUB_STORES_CONFIG 裡 ss_id 相同那家店的 api；不帶金鑰）
 *   → 總部只認自己試算表裡那張單，在總部自己的鎖內同步（跟每天的自動同步同一把鎖、同一套程式），結果寫回那張單。
 *   等不到總部回應（Google 慢）時，讀那張單的 state 就知道結果；前端拿同一張單號回來問（mode:'status'）。
 *
 * 兩個動作（2026-12-01 第二輪拆開：管理系統代轉有讀／寫白名單，讀的在試跑模式也能用、寫的要算寫入）：
 *   {action:'payroll_mirror_status', admin_key, store, mode?, ticket?}（讀取，不寫任何表）
 *     mode 'probe'（預設）：這個單位能不能同步＋上次成功的時間 → {ok, available, last_ok:{at, auto}|null}
 *     mode 'status'：查那張單的結果。
 *   {action:'payroll_mirror_now', admin_key, store, ticket, operator}（寫入）：ticket＝前端產生的冪等鍵（16–64 個英數 _-）；
 *     表裡存、送給總部的單號是後端依「單位＋冪等鍵」雜湊出來的（mirrorNowTicketId_）。同一個冪等鍵重送＝回現況，不會再跑一次。
 *   兩支都在管理系統平台 Auth.gs PROXY_READ／WRITE_ACTIONS.payroll 與 platform/dryrun.js（dzy feat/payroll-mirror-now-proxy），都要 payroll.write。
 * 權限：管理金鑰（checkAdmin）＋負責門市範圍（payScopeWrap_ 包起來：store 要在範圍內）。
 * 能不能同步＝門市表該單位有 clock_ss_id、LINE 打卡店清單有同一份試算表的後端網址、那份打卡表的 events 表頭有 mirror_src 欄
 *   （＝總部後端真的在做鏡像）。三個都成立才顯示按鈕。
 */

var MIRROR_NOW_SHEET = 'mirror_req';   // 與 Mirror.gs 的 MIRROR_REQ_SHEET 相同
var MIRROR_NOW_HEADERS = ['ticket', 'requested_at', 'store', 'operator', 'state', 'done_at', 'detail'];   // 與 Mirror.gs MIRROR_REQ_HEADERS 相同
var MIRROR_NOW_TICKET_RE = /^[A-Za-z0-9_-]{16,64}$/;
var MIRROR_NOW_RUNNING_MS = 3 * 60000;
var MIRROR_NOW_FRESH_MS = 10 * 60000;    // 與 Mirror.gs MIRROR_TICKET_FRESH_MS 相同：超過就當過期（總部不收，光復只在回應裡說過期、不寫表）

/* 一張單屬於哪個計薪單位（外部審查第一輪擋項 2）：共用同一份總部打卡表的單位（例 HQ／SSLHQ／MZTHQ）看得到同一張 mirror_req，
   查單、重送都要核對單子的 store＝這次請求的 store（請求的 store 已經過負責門市範圍守門）；不符一律當查無此單（跟找不到同一個回應）。 */
function mirrorNowOwn_(rec, store) {
  return !!rec && String(rec.store || '').trim().toUpperCase() === String(store || '').trim().toUpperCase();
}

/* 單號歸屬（外部審查第二輪）：前端帶來的值只當「冪等鍵」，表裡存的、送給總部的單號＝由後端依「單位＋冪等鍵」雜湊出來的值
   （'m'＋SHA-256 前 40 個十六進位字）。每個單位有自己的命名空間：別的單位的單號（或別的單位用過的冪等鍵）在我的命名空間裡
   根本不存在，查單（status）與執行（run）都會跟「不存在的單號」走同一條路（status 回 no_ticket；run 新開一張自己的單）。
   兩條路徑都只用這一個函式找單。 */
function mirrorNowTicketId_(store, key) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    String(store || '').trim().toUpperCase() + '|' + String(key || ''), Utilities.Charset.UTF_8);
  var hex = raw.map(function (b) { var v = (b + 256) % 256; return (v < 16 ? '0' : '') + v.toString(16); }).join('');
  return 'm' + hex.slice(0, 40);
}
/** 這個單位、這個冪等鍵的單（沒有＝null）。status 與 run 共用。 */
function mirrorNowFind_(recs, store, key) {
  var id = mirrorNowTicketId_(store, key);
  return recs.filter(function (r) { return r.ticket === id && mirrorNowOwn_(r, store); })[0] || null;
}   // 3 分鐘內已經有一張單還沒結果：不再送第二張（回 running）

/** 這個計薪單位要打哪個打卡後端：{ok, ss, api} 或 {ok:false, reason}。 */
function mirrorNowTarget_(store) {
  var row = payStoreRow(store);
  var ssid = row ? String(row.clock_ss_id || '').trim() : '';
  if (!ssid) return { ok: false, reason: 'no_clock' };
  var hubs = (typeof lineHubStores_ === 'function') ? lineHubStores_() : [];
  var hub = hubs.filter(function (s) { return s && String(s.ss_id || '').trim() === ssid; })[0];
  var api = hub ? String(hub.api || '').trim() : '';
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(api)) return { ok: false, reason: 'no_api' };
  var ss = payClockSS(store, true);
  if (!ss) return { ok: false, reason: 'no_clock' };
  var ev = ss.getSheetByName('events');
  var lastC = ev ? ev.getLastColumn() : 0;
  var H = lastC ? ev.getRange(1, 1, 1, lastC).getValues()[0].map(function (h) { return String(h == null ? '' : h).trim(); }) : [];
  if (H.indexOf('mirror_src') === -1) return { ok: false, reason: 'no_mirror' };
  return { ok: true, ss: ss, api: api };
}

function mirrorNowSheet_(ss, create) {
  var sh = ss.getSheetByName(MIRROR_NOW_SHEET);
  if (!sh && create) {
    sh = ss.insertSheet(MIRROR_NOW_SHEET);
    sh.getRange(1, 1, 1, MIRROR_NOW_HEADERS.length).setValues([MIRROR_NOW_HEADERS]);
    sh.getRange(1, 1, 1000, MIRROR_NOW_HEADERS.length).setNumberFormat('@');
  }
  return sh;
}
function mirrorNowRows_(sh) {
  var v = sh.getDataRange().getValues(), H = (v[0] || []).map(String), out = [];
  for (var i = 1; i < v.length; i++) {
    var o = { row: i + 1 };
    MIRROR_NOW_HEADERS.forEach(function (h) {
      var j = H.indexOf(h), c = j === -1 ? '' : v[i][j];
      o[h] = (h === 'requested_at' || h === 'done_at') ? String(c instanceof Date ? normCellTs(c) : (c == null ? '' : c)) : String(c == null ? '' : c).trim();
    });
    out.push(o);
  }
  return out;
}
function mirrorNowMs_(iso) { var t = new Date(String(iso || '')).getTime(); return isFinite(t) ? t : NaN; }

/** 最近一次成功（手動或自動）：{at, auto} 或 null。
 *  刻意不分單位（外部審查第一輪擋項 2 順查）：同步的對象是「那份打卡表」，不論哪個單位按、或自動同步，共用這份表的單位看到的出勤都一起更新了，
 *  所以「這份表上次同步是幾點」對每個共用單位都是真的、也都需要；只回時間與手動／自動，不回誰按的、哪個單位、變了幾天。 */
function mirrorNowLast_(recs) {
  var best = null;
  recs.forEach(function (r) {
    if (r.state !== 'ok') return;
    var t = mirrorNowMs_(r.done_at);
    if (!isFinite(t)) return;
    if (!best || t > best.t) best = { t: t, at: r.done_at, auto: /^auto[:-]/.test(r.ticket) };
  });
  return best ? { at: best.at, auto: best.auto } : null;
}

/** 一張單現在的狀態 → 回給前端的形狀 */
function mirrorNowStateOut_(rec) {
  var st = rec.state;
  if (st === 'ok') {
    var n = null;
    try { var d = JSON.parse(rec.detail || '{}'); n = typeof d.changed_days === 'number' ? d.changed_days : null; } catch (e) { n = null; }
    return { ok: true, state: 'ok', done_at: rec.done_at, changed_n: n };
  }
  if (st === '' && Date.now() - mirrorNowMs_(rec.requested_at) > MIRROR_NOW_FRESH_MS) return { ok: false, error: 'expired' };   // 總部已不會收它（不寫表）
  if (st === '' || st === 'running') return { ok: false, error: 'pending', state: st === '' ? 'waiting' : 'running' };
  if (st === 'busy') return { ok: false, error: 'busy' };
  if (st === 'expired') return { ok: false, error: 'expired' };
  var code = 'failed';
  try { var d2 = JSON.parse(rec.detail || '{}'); if (d2 && d2.error) code = String(d2.error).slice(0, 40); } catch (e2) { /* 照 failed */ }
  return { ok: false, error: 'failed', code: code };
}

/** 總部回應（mirror_kick）→ 回給前端的形狀；認不得＝null（改讀單子） */
function mirrorNowKickOut_(j) {
  if (!j || typeof j !== 'object') return null;
  if (j.ok === true) return { ok: true, state: 'ok', done_at: String(j.done_at || nowTaipeiIso()), changed_n: typeof j.changed_n === 'number' ? j.changed_n : null };
  if (j.error === 'busy') return { ok: false, error: 'busy' };
  if (j.error === 'ticket_expired') return { ok: false, error: 'expired' };
  if (['mirror_plan_failed', 'apply_failed', 'no_mirror_config', 'bad_mirror_config', 'unknown_action'].indexOf(j.error) >= 0) {
    return { ok: false, error: 'failed', code: String(j.error) };   // unknown_action＝總部還沒上新版：確定沒跑
  }
  return null;   // no_ticket（總部不說原因：可能已在跑／已有結果／過期／真的讀不到）、server_error、其他：看單子
}

/** 總部明確說沒跑（busy／失敗）但單子還是空白：光復自己把單子標掉，免得擋住接下來 3 分鐘的「立刻同步」。 */
function mirrorNowMark_(sh, ticket, out) {
  try {
    var rec = mirrorNowRows_(sh).filter(function (r) { return r.ticket === ticket; })[0];
    if (!rec || rec.state !== '') return;
    var H = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
    var set = function (k, v) { var j = H.indexOf(k); if (j !== -1) sh.getRange(rec.row, j + 1).setValue(v); };
    set('state', out.error === 'busy' ? 'busy' : 'fail');
    set('done_at', nowTaipeiIso());
    set('detail', JSON.stringify({ error: String(out.code || out.error), by: 'gf' }));
  } catch (e) { /* 標不了：3 分鐘後自然不擋 */ }
}

/** 讀取：probe（預設）／status。不寫任何表（沒有 mirror_req 分頁也不建）。 */
function handlePayrollMirrorStatus(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  var mode = String(body.mode || 'probe');
  if (mode !== 'probe' && mode !== 'status') return { ok: false, error: 'bad_mode' };
  var store = payStore(body.store);
  var tg;
  try { tg = mirrorNowTarget_(store); } catch (e) { return { ok: false, error: 'read_failed' }; }
  if (mode === 'probe') {
    if (!tg.ok) return { ok: true, available: false, reason: tg.reason };
    var sh0 = mirrorNowSheet_(tg.ss, false);
    return { ok: true, available: true, last_ok: sh0 ? mirrorNowLast_(mirrorNowRows_(sh0)) : null };
  }
  if (!tg.ok) return { ok: false, error: 'not_available' };
  var ticket = String(body.ticket || '').trim();
  if (!MIRROR_NOW_TICKET_RE.test(ticket)) return { ok: false, error: 'bad_ticket' };
  var sh = mirrorNowSheet_(tg.ss, false);
  var mine = sh ? mirrorNowFind_(mirrorNowRows_(sh), store, ticket) : null;
  return mine ? mirrorNowStateOut_(mine) : { ok: false, error: 'no_ticket' };
}

/** 寫入：開單、敲總部。 */
function handlePayrollMirrorNow(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  var store = payStore(body.store);
  var tg;
  try { tg = mirrorNowTarget_(store); } catch (e) { return { ok: false, error: 'read_failed' }; }
  if (!tg.ok) return { ok: false, error: 'not_available' };
  var key = String(body.ticket || '').trim();   // 前端的冪等鍵（欄位名沿用 ticket）
  if (!MIRROR_NOW_TICKET_RE.test(key)) return { ok: false, error: 'bad_ticket' };
  var sh = mirrorNowSheet_(tg.ss, true);
  var recs = mirrorNowRows_(sh);
  var ticket = mirrorNowTicketId_(store, key);   // 表裡存、送給總部的單號（只屬於這個單位）
  var mine = mirrorNowFind_(recs, store, key);
  // 同一個冪等鍵重送（回應斷掉後重問）：已經有結果或正在跑＝回現況、不再跑；還在等（總部沒收到）＝不再開新單，只再敲一次總部（總部只會認領一次）
  if (mine && mine.state !== '') return mirrorNowStateOut_(mine);
  if (mine && Date.now() - mirrorNowMs_(mine.requested_at) > MIRROR_NOW_FRESH_MS) return { ok: false, error: 'expired' };   // 總部不會收，不用再敲
  if (!mine) {
    var now = Date.now();
    var other = recs.filter(function (r) {
      return (r.state === '' || r.state === 'running') && now - mirrorNowMs_(r.requested_at) < MIRROR_NOW_RUNNING_MS;
    })[0];
    if (other) return { ok: false, error: 'running' };
    var operator = String(body.operator || 'admin').slice(0, 60);
    sh.appendRow([ticket, nowTaipeiIso(), store, operator, '', '', '']);
    SpreadsheetApp.flush();   // 總部馬上會來讀這張單
    try {
      payAppend('audit', [{ ts: nowTaipeiIso(), ym: '', action: 'mirror_now', operator: operator,
                            reason: store + ' 立刻同步（在央廚打卡的總部同仁出勤）', store: store }]);
    } catch (e4) { /* 操作紀錄寫不進去不擋同步 */ }
  }

  var j = null;
  try {
    var resp = UrlFetchApp.fetch(tg.api, { method: 'post', contentType: 'text/plain', muteHttpExceptions: true, followRedirects: true,
      payload: JSON.stringify({ action: 'mirror_kick', ticket: ticket }) });
    j = JSON.parse(resp.getContentText());
  } catch (e5) { j = null; }   // 逾時、連不上、回的不是 JSON：改讀單子
  var out = mirrorNowKickOut_(j);
  if (out) { if (!out.ok) mirrorNowMark_(sh, ticket, out); return out; }
  var again = mirrorNowFind_(mirrorNowRows_(sh), store, key);
  if (again && again.state === '' && j && j.error === 'no_ticket') {   // 總部明說找不到、單子卻沒人動過＝總部真的讀不到它：標掉，回失敗
    var nf = { ok: false, error: 'failed', code: 'no_ticket' };
    mirrorNowMark_(sh, ticket, nf);
    return nf;
  }
  return again ? mirrorNowStateOut_(again) : { ok: false, error: 'pending', state: 'waiting' };
}
