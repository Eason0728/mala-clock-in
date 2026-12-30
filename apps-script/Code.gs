/**
 * 麻的小辛辣 員工打卡系統 - Apps Script 後端
 *
 * 部署方式（老闆手動操作，Claude 不代為部署雲端資源）：
 *   1. 開一份新的 Google 試算表，把試算表「網址」整串貼到下面 CONFIG.SPREADSHEET_ID
 *      （貼純 ID 也可以，程式會自動從網址抽出 ID）。
 *   2. 開啟 Extensions > Apps Script，貼上本檔全部內容。
 *   3. 設定 CONFIG.ADMIN_KEY（自訂一組管理密鑰，供管理端點 API 使用；
 *      排班 app 整合暫緩期間，日常名冊/裝置管理改用檔尾的編輯器管理函式）。
 *   4. 手動執行一次 setup() 函式（會要求授權），建立 roster / events 兩個分頁與表頭。
 *   5. Deploy > New deployment > Web app：Execute as「我」、Who has access「Anyone」。
 *   6. 複製部署網址，貼到 clock.html 的 API_URL 常數。
 *
 * 本檔與 mock/mock_server.py 實作同一套 API 合約：
 *   clock / whoami / sync_roster / get_roster / get_events / approve_device / my_recent
 *   mgr_day / mgr_approve（值班主管核定，2026-07-13 新增）
 * 另有 GAS 專屬 action（mock_server 不實作，因為依賴試算表分頁）：
 *   rebuild_month {admin_key, ym?}（ym 缺省＝當月，格式 yyyy-MM）→ 重算該月出勤月表分頁
 *   recheck_approvals {admin_key}（2026-07-19 新增）→ 手動觸發「該段無打卡」核定狀態重算
 *   backfill_missing_groups {admin_key, from, to, apply?}（2026-09-21 新增）→ 一次性回填
 *     「少刷N組卡」到已核定完的歷史紀錄；不帶 apply 為 dry-run，只回報不寫入
 *   setup_triggers {admin_key}（2026-08-24 新增）→ 建立／重建月表的兩個時間觸發器（冪等）
 *   （平常由每日 05:00 觸發器 dailyMonthlyRebuild 自動跑，這個 action 只供部署後手動驗證）
 */

const CONFIG = {
  SPREADSHEET_ID: 'PASTE_SPREADSHEET_ID_HERE',
  STORE_LAT: 24.7840945,   // 2026-07-13 依店內實測校正（原地址標記點偏差約 35m）
  STORE_LNG: 121.0157448,
  RADIUS_M: 20,             // 允許打卡半徑（公尺）。演變 50→5→30→20；2026-07-14 Eason 指定收緊為 20（已知代價：室內 GPS 飄移＞20m 的在店打卡可能被擋，如 7/13 有一筆 25.5m）
  // 額外打卡點（2026-12-03，可選；沒有這行＝只有上面的原點）：同一個單位另一個地點也能打卡，規則跟原點完全相同。
  // 一定要寫成單行 JSON（tools/verify-store-backends.py 照 tools/stores.json 的 extra_points 逐點比對；tools/set-extra-points.py 會幫你寫）：
  // EXTRA_POINTS: [{"name": "某某第二打卡點", "lat": 24.0, "lng": 120.0, "radius_m": 50}],
  ADMIN_KEY: 'PASTE_ADMIN_KEY_HERE',
  // 上下班交替判斷的回看視窗（小時）：看得到跨夜班前一晚的上班卡，
  // 但昨天忘打的下班卡（超過視窗）不會鎖死今天的上班卡。
  ALTERNATION_LOOKBACK_HOURS: 24,   // 2026-11-15 Eason：12→24 小時（第一段忘打下班、隔超過 12 小時才打下一張上班卡也要跳「已經打過上班卡」確認框）
  // 值班核定頁的「預設上下班時間」全店預設（2026-08-23）。個人若在名冊填了 shift_in／shift_out
  // 就以個人的為準。兩者都留空＝核定頁維持空白，主管自己填（＝改版前的行為）。
  DEFAULT_SHIFT_IN: '',
  DEFAULT_SHIFT_OUT: '',
  // 「不打卡休息帶」（2026-09-22）：該店規定休息時間不打卡才填，例：央廚 '12:00'／'13:00'。
  // **只影響「少刷N組卡」的判定**——核定時段之間的空檔若與這段重疊，視為休息造成的、不算漏刷；
  // 時數計算一律不碰（核定時數永遠等於畫面上的時段相加，系統不做任何隱形加減）。
  // 留空＝該店沒有不打卡休息（光復／總部／金山），任何空檔都算少刷。
  // ⚠ 要與 tools/build-store-pages.py 的 mgr_break 同一組值：那邊管核定頁「預填挖缺口」，
  //    這邊管「這個缺口算不算漏刷」。只改一邊＝央廚整店每天被冤枉標少刷。
  NO_PUNCH_BREAK_START: '',
  NO_PUNCH_BREAK_END: '',
  // 薪酬後端（2026-08-23）：值班核定送出的假別若不在本檔 LEAVE_TYPES 白名單，
  // 會即時向薪酬假別表（payroll_leave_type，資料驅動的正本）確認一次再放行——
  // 在表上加新假別不必再改三家店的後端。光復＝薪資模組掛在同一個專案，兩者留空直接查；
  // 央廚／總部要填薪酬 exec 網址（與 manager.html 的 PAYROLL_API 同一個）與大寫店代碼（CF／HQ）。
  PAYROLL_API: '',
  PAYROLL_STORE: '',
};

// shift_in／shift_out（2026-08-23）：值班核定頁「預設上下班時間」。
// 格式 HH:mm（如 11:00）。留空＝用 CONFIG.DEFAULT_SHIFT_* 的全店預設；兩者都空＝維持空白要主管自己填。
// ⚠ 只在名冊末尾 append，不可插中間（既有資料會錯位）。
const ROSTER_HEADERS = ['emp_id', 'name', 'key', 'device_id', 'device_bound_at', 'active',
                        'shift_in', 'shift_out',
                        // 2026-08-23：值班主管自助開帳號的留痕。created_by 記主管姓名，
                        // 薪酬系統與每日指揮台據此標示／通知「最近新增了誰」。
                        'created_at', 'created_by',
                        // 2026-08-25：值班主管把同仁設為離職的留痕（停用不是真刪，見 handleMgrSetActive）
                        'removed_at', 'removed_by',
                        // 2026-08-27：LIFF 身分層——LINE 帳號與綁定時間戳。只在名冊末尾 append，
                        // 不可插中間（既有資料會錯位）。handleClock 綁裝置那段用
                        // ROSTER_HEADERS.indexOf('欄名') + 1 換算欄號。
                        'line_user_id', 'line_bound_at'];
/** 把班別時間正規化成 'HH:mm'。接受 '11:00'、'0900'、Date 物件（Sheets 會把 11:00 轉成時間物件）。
 *  不合法一律回空字串——寧可讓核定頁留白，也不要餵一個 <input type="time"> 認不得的值。 */
function normShiftTime(v) {
  if (v instanceof Date) {
    const p = function (n) { return ('0' + n).slice(-2); };
    return p(v.getHours()) + ':' + p(v.getMinutes());
  }
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  let m = s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) m = s.match(/^(\d{1,2})(\d{2})$/);
  if (!m) return '';
  const h = Number(m[1]), mi = Number(m[2]);
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return '';
  return ('0' + h).slice(-2) + ':' + ('0' + mi).slice(-2);
}

const LEAVE_HEADERS = ['日期', '姓名', '假別', '時數'];
// 一天最多記幾種假別（2026-10-26 起可以多種，一種一列）
const MAX_LEAVES_PER_DAY = 4;
// 人工備註（Eason 在月表明細右邊那欄手打的忘刷卡原因等）。月表每次重算是 sheet.clear()
// 整張清空再重寫，手打的字不另外保存就會被擦掉——notes 分頁是這些字的正本。
const NOTES_HEADERS = ['日期', '姓名', '備註'];
// 月表明細的第 7 欄＝人工備註欄（前 6 欄由程式產生：日期/星期/班段/參考時數/核定時數/狀態）
const MONTH_NOTE_COL = 7;
const MONTH_NOTE_HEADER = '人工備註';
const EVENTS_HEADERS = [
  'ts',
  'emp_id',
  'type',
  'lat',
  'lng',
  'distance_m',
  'within_range',
  'device_id',
  'device_match',
  'status',
  // 手機回報的定位精確度（公尺，越小越準）。2026-08-19 新增：A 君 8/11 當天 12 筆全被判超出範圍，
  // 只能靠座標反推是 Wi-Fi 定位不是 GPS；存下這個數字，這類案子一眼就分得出來。
  // ⚠ 加在最後一欄，既有 10 欄資料不位移；舊列此欄為空。
  'accuracy_m',
];

// 判定「在不在店裡」時，可以拿定位誤差折抵多少距離（公尺）。
// 起因：誤差 ±120m 卻報距離 80m 時，真實位置很可能就在店裡，拿那個距離擋人並不合理
// （A 君 8/11 連按 12 次全被擋就是這種）。所以改判「距離扣掉誤差後」還超出半徑才擋。
// 設上限 100 是為了避免誤差爆掉時變成誰都能過；折抵後最遠約落在同一個街廓內。
// ⚠ 手機沒回報誤差時折抵 0，行為與加這條之前完全相同（舊版前端不受影響）。
const ACCURACY_CREDIT_CAP_M = 100;

// 定位精確度超過這個值就視為「這次定位不可信」（公尺）。
// GPS 通常 5–30 m；Wi-Fi／基地台定位常見 50–150 m。門市半徑只有 20 m，
// 誤差 50 m 以上的座標本來就不足以判斷人在不在店裡，所以拿來提示同仁「定位可能不準」。
const LOW_ACCURACY_M = 50;
// 值班主管核定（2026-07-13 新增）：只追加不覆蓋；同 (date,emp_id) 多筆以 entered_at 最新為準（讀取端處理）
const APPROVED_HEADERS = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason'];   // dup_ignore：2026-11-06 主管認定的重複打卡；diff_reason：2026-11-16 起核定和打卡差 30 分鐘以上的原因
const MANAGERS_HEADERS = ['name', 'key', 'active'];
// 店內公告（2026-08-28 新增）：值班主管在核定頁發布，同仁打卡頁最上方輪播。
// 只追加不刪除——停用是把 active 改 FALSE，紀錄留著（同「同仁異動」精神）。
// ends_on 是「顯示到這天為止（含當天）」，留空＝不自動下架。
const NOTICE_HEADERS = ['id', 'text', 'active', 'ends_on', 'created_at', 'created_by'];
// 打卡頁最多輪播幾則。輪播一輪 5 秒，超過 5 則同仁根本輪不完，多的直接不送到前端。
const NOTICE_MAX_SHOW = 5;
// 單則字數上限。公告寫成長篇沒人看，也會把打卡按鈕擠出畫面。
const NOTICE_MAX_LEN = 120;
// 主管核定頁「請假註記」可選假別（2026-07-13 Eason 定案；改清單前後端 mock 要同步）
// ⚠ 2026-08-22 起：值班核定頁的下拉改由薪酬系統的 payroll_leave_type 表決定，
//   這份清單降級為「送出時的合法性白名單」＋薪酬後端連不上時的 fallback。
//   在 payroll_leave_type 加新假別時，這一行也要一起放行，否則送出會被擋成 bad_leave_type。
const LEAVE_TYPES = [
  '特休假', '事假', '病假',
  '住院傷病假', '安胎休養假', '生理假',
  '家庭照顧假', '喪假（父母・配偶）', '喪假（祖父母・子女・配偶父母）',
  '喪假（曾祖父母・兄弟姊妹）', '婚假', '天災假',
  '公傷病假', '產假（分娩）', '流產假（妊娠3個月以上）',
  '流產假（妊娠2～未滿3個月）', '流產假（妊娠未滿2個月）', '產檢假',
  '陪產檢及陪產假', '公假', '謀職假',
  '育嬰假', '喪假', '產假',
  '出差',
];

/**
 * 手動執行一次：建立 roster / events 兩個分頁與表頭。
 * 若分頁已存在則只補表頭，不會清空既有資料。
 */
/** CONFIG.SPREADSHEET_ID 接受整串試算表網址或純 ID。 */
function spreadsheetId() {
  const m = String(CONFIG.SPREADSHEET_ID).match(/\/d\/([a-zA-Z0-9\-_]+)/);
  return m ? m[1] : CONFIG.SPREADSHEET_ID;
}

function setup() {
  const ss = SpreadsheetApp.openById(spreadsheetId());

  let roster = ss.getSheetByName('roster');
  if (!roster) {
    roster = ss.insertSheet('roster');
  }
  roster.getRange(1, 1, 1, ROSTER_HEADERS.length).setValues([ROSTER_HEADERS]);
  rosterLockTextCols_(roster);   // 工號、金鑰欄鎖文字（2026-11-04）：之後手打的純數字金鑰也不會被轉成數字

  let events = ss.getSheetByName('events');
  if (!events) {
    events = ss.insertSheet('events');
  }
  events.getRange(1, 1, 1, EVENTS_HEADERS.length).setValues([EVENTS_HEADERS]);

  // 請假分頁：Eason 手動填（日期 yyyy-mm-dd、姓名須與 roster.name 一致、假別如「特休」）
  let leave = ss.getSheetByName('leave');
  if (!leave) {
    leave = ss.insertSheet('leave');
  }
  leave.getRange(1, 1, 1, LEAVE_HEADERS.length).setValues([LEAVE_HEADERS]);

  // 值班主管核定紀錄：只追加不覆蓋（2026-07-13 新增）
  let approved = ss.getSheetByName('approved');
  if (!approved) {
    approved = ss.insertSheet('approved');
  }
  approved.getRange(1, 1, 1, APPROVED_HEADERS.length).setValues([APPROVED_HEADERS]);

  // 人工備註正本：月表明細第 7 欄手打的字，重算前會被收進這裡再放回去（2026-08-19 新增）
  let notes = ss.getSheetByName('notes');
  if (!notes) {
    notes = ss.insertSheet('notes');
  }
  notes.getRange(1, 1, 1, NOTES_HEADERS.length).setValues([NOTES_HEADERS]);

  // 值班主管名冊：addManager() 產生 key（2026-07-13 新增）
  let managers = ss.getSheetByName('managers');
  if (!managers) {
    managers = ss.insertSheet('managers');
  }
  managers.getRange(1, 1, 1, MANAGERS_HEADERS.length).setValues([MANAGERS_HEADERS]);

  // 店內公告：值班主管在核定頁發布（2026-08-28 新增）
  let notices = ss.getSheetByName('notices');
  if (!notices) {
    notices = ss.insertSheet('notices');
  }
  notices.getRange(1, 1, 1, NOTICE_HEADERS.length).setValues([NOTICE_HEADERS]);
}

function doGet(e) {
  return ContentService
    .createTextOutput('麻的小辛辣打卡系統後端運作中')
    .setMimeType(ContentService.MimeType.TEXT);
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonOut({ ok: false, error: 'bad_json' });
  }

  // LINE 官方帳號「鼎兆元打卡」的 webhook（LineHub.gs，只有光復部署）：LINE 送來的是 {destination, events}，沒有 action。
  if (body && Array.isArray(body.events) && typeof handleLineWebhook_ === 'function') {
    return jsonOut(handleLineWebhook_(body));
  }

  const handlers = {
    clock: handleClock,
    whoami: handleWhoami,
    // 開新店用的兩個管理動作（2026-10-30 補進 repo）：各分店線上早就有（開店時手動加的），repo 一直沒有，
    // 部署時會被洗掉。setup_sheets＝建分頁；add_manager＝加值班主管（同名在職的就回原本那把鑰匙）。
    setup_sheets: function (body) {
      if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
      setup();
      return { ok: true, message: '分頁已建立' };
    },
    add_manager: function (body) {
      if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
      const nm = String(body.name || '').trim();
      if (!nm) return { ok: false, error: 'name_required' };
      const ss = getSS();
      const sh = ss.getSheetByName('managers');
      if (!sh) return { ok: false, error: 'no_managers_sheet', message: '請先跑 setup_sheets' };
      const rows = readSheetAsObjects(sh).rows;
      const exist = rows.filter(function (r) { return String(r.name).trim() === nm && String(r.active).toLowerCase() === 'true'; })[0];
      if (exist) return { ok: true, name: nm, key: String(exist.key), existed: true };
      const key = genKey();
      sh.appendRow([nm, key, true]);
      return { ok: true, name: nm, key: key, existed: false };
    },
    sync_roster: handleSyncRoster,
    set_shifts: handleSetShifts,
    mgr_add_employee: handleMgrAddEmployee,
    mgr_roster: handleMgrRoster,
    mgr_set_active: function (b) { return leftCascadeAfter_(handleMgrSetActive(b)); },   // 設離職後連帶停用別店同一支 LINE 的列（B13）
    recent_hires: handleRecentHires,
    get_roster: handleGetRoster,
    get_events: handleGetEvents,
    approve_device: handleApproveDevice,
    rebuild_month: handleRebuildMonth,
    recheck_approvals: handleRecheckApprovals,
    backfill_missing_groups: handleBackfillMissingGroups,
    setup_triggers: handleSetupTriggers,
    my_recent: handleMyRecent,
    mgr_day: handleMgrDay,
    mgr_approve: handleMgrApprove,
    mgr_pending_devices: handleMgrPendingDevices,
    mgr_pending_approvals: handleMgrPendingApprovals,
    mgr_device_decision: handleMgrDeviceDecision,
    mgr_notices: handleMgrNotices,
    mgr_add_notice: handleMgrAddNotice,
    mgr_set_notice_active: handleMgrSetNoticeActive,
  };

  // 考勤副本變動通知（DutyFeed.gs，唯讀）：Mac mini 每 30 秒來拿最近的變動
  if (typeof handleDutyChanges_ === 'function') handlers.duty_changes = handleDutyChanges_;

  // 考勤異常候補提醒（AttDigest.gs，唯讀）；檔案不存在時完全不影響其他動作。
  if (typeof handleAttDigestData === 'function') handlers.att_digest_data = handleAttDigestData;

  // 考勤異常候補提醒的寄放（AttAlert.gs，只有光復設了 ATT_ALERT_SVC_KEY 才會動；其他店回 not_enabled）。
  if (typeof handleAttAlertStart === 'function') handlers.att_alert_start = handleAttAlertStart;
  if (typeof handleAttAlertEnqueue === 'function') handlers.att_alert_enqueue = handleAttAlertEnqueue;

  // 薪資模組（Payroll.gs）的 action 掛載於此；Payroll.gs 不存在時完全不影響打卡與核定。
  if (typeof PAYROLL_HANDLERS !== 'undefined') {
    Object.keys(PAYROLL_HANDLERS).forEach(function (k) { handlers[k] = PAYROLL_HANDLERS[k]; });
  }

  // LIFF 身分層（Liff.gs）的 action 掛載於此；Liff.gs 不存在時完全不影響打卡與核定。
  if (typeof LIFF_HANDLERS !== 'undefined') {
    Object.keys(LIFF_HANDLERS).forEach(function (k) { handlers[k] = LIFF_HANDLERS[k]; });
  }

  // LINE 單一打卡入口的集中服務（LineHub.gs，只有光復部署）；不存在時完全不影響其他功能。
  if (typeof LINE_HUB_HANDLERS !== 'undefined') {
    Object.keys(LINE_HUB_HANDLERS).forEach(function (k) { handlers[k] = LINE_HUB_HANDLERS[k]; });
  }

  // 管理系統呼叫的名冊服務（SvcStaff.gs）；不存在時完全不影響其他功能。
  if (typeof SVC_STAFF_HANDLERS !== 'undefined') {
    Object.keys(SVC_STAFF_HANDLERS).forEach(function (k) { handlers[k] = SVC_STAFF_HANDLERS[k]; });
  }

  // 只認這張表自己的動作名稱（2026-11-15 驗收 C11-8）：constructor、toString、__proto__ 這類物件原本就有的名字
  // 原本會被當成處理函式執行。動作名稱不是文字也不認。
  // 內文是 JSON 的 null 也照「不認得的動作」回（2026-11-16）：原本讀 body.action 就丟例外，這一行在 try 之外。
  const handler = body && typeof body.action === 'string' && Object.prototype.hasOwnProperty.call(handlers, body.action)
    ? handlers[body.action] : null;
  if (!handler) {
    return jsonOut({ ok: false, error: 'unknown_action' });
  }

  try {
    const res = handler(body);
    // 考勤副本變動通知（DutyFeed.gs，2026-11-14）：寫入成功記一筆給 Mac mini 來拿；失敗不影響回應
    if (typeof dutyFeedNote_ === 'function') dutyFeedNote_(body, res);
    return jsonOut(res);
  } catch (err) {
    return jsonOut({ ok: false, error: 'server_error', detail: String(err) });
  }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function getSS() {
  // 只檢查一批（READ_MEMO_ 開著）時同一次執行只打開一次（每人打開 2 次，2026-11-14 加速）
  var memo = typeof READ_MEMO_ !== 'undefined' ? READ_MEMO_ : null;
  if (memo && memo['ss:self']) return memo['ss:self'];
  var ss = SpreadsheetApp.openById(spreadsheetId());
  if (memo) memo['ss:self'] = ss;
  return ss;
}

function nowTaipeiIso() {
  return Utilities.formatDate(new Date(), 'Asia/Taipei', "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function todayTaipeiStr() {
  return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
}

function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = function (d) { return (d * Math.PI) / 180; };
  const dPhi = toRad(lat2 - lat1);
  const dLambda = toRad(lng2 - lng1);
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const a = Math.pow(Math.sin(dPhi / 2), 2) + Math.cos(phi1) * Math.cos(phi2) * Math.pow(Math.sin(dLambda / 2), 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * 額外打卡點（2026-12-03）：CONFIG.EXTRA_POINTS 裡格式正確的點 → [{name, lat, lng, radius_m}]。
 * 沒設、不是陣列、空陣列＝[]（＝跟以前一樣只有原點）。單一點壞掉（座標不是數字、超出經緯度範圍、半徑不是正數）只略過那一點，
 * 原點與其他點照常——設定打錯不能讓整家店打不了卡。radius_m 沒寫＝用 CONFIG.RADIUS_M。
 * 同一套檢查在 LineHub.gs lineHubExtraPoints_、clock-line-core.js extraPoints、快速通道 predict.js extraPoints（tests/extra-points.test.js 逐案比對）。
 */
function clockExtraPoints_() {
  const list = (typeof CONFIG !== 'undefined' && CONFIG && Array.isArray(CONFIG.EXTRA_POINTS)) ? CONFIG.EXTRA_POINTS : [];
  const out = [];
  list.forEach(function (p) {
    if (!p || typeof p !== 'object') return;
    if (typeof p.lat !== 'number' || typeof p.lng !== 'number' || !isFinite(p.lat) || !isFinite(p.lng)) return;
    if (Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return;
    const r = (p.radius_m === undefined || p.radius_m === null) ? CONFIG.RADIUS_M : p.radius_m;
    if (typeof r !== 'number' || !isFinite(r) || r <= 0) return;
    out.push({ name: String(p.name || ''), lat: p.lat, lng: p.lng, radius_m: r });
  });
  return out;
}

function genKey(n) {
  n = n || 20;
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  // 金鑰要用難以推測的亂數：UUID 取 SHA-256 當來源；248 以上的位元組捨棄，字元才平均。
  let out = '';
  while (out.length < n) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid());
    for (let i = 0; i < bytes.length && out.length < n; i++) {
      const b = bytes[i] & 0xff;
      if (b < 248) out += chars.charAt(b % chars.length);
    }
  }
  return out;
}

/** 讀整張表成物件陣列，每個物件多帶 __rowIndex（1-based 實際列號，含表頭）。 */
// 只檢查一次多人（2026-11-14 Requests.gs reqMgrApproveCheck_）：同一次執行裡同一張表只讀一次（每人重讀整張表會 20～36 秒逾時）。
// 只記原始值、每次照樣組新的物件，呼叫端改了列也不會影響下一位；只有只檢查時打開，寫入流程一律照舊每次讀。
var READ_MEMO_ = null;
// 只檢查分段計時（2026-11-14 Eason：先量慢在哪）：reqMgrApproveCheck_ 期間打開，各段毫秒累加，回應帶 timing；其他時候是 null、不計
var CHECK_T_ = null;
function chkT_(k, ms) { var t = typeof CHECK_T_ !== 'undefined' ? CHECK_T_ : null; if (t) t[k] = (t[k] || 0) + ms; }
// 只檢查分段計時：哪一位同仁（第幾位，從 0 數）正在跑。chkTE_ 同時記總和 k 與這位的 k@N（只給新增的計時段用，看出是誰慢）
var CHECK_EMP_ = null;
function chkTE_(k, ms) { chkT_(k, ms); var e = typeof CHECK_EMP_ !== 'undefined' ? CHECK_EMP_ : null; if (e !== null && typeof CHECK_T_ !== 'undefined' && CHECK_T_) chkT_(k + '@' + (e + 1), ms); }
function chkOn_() { return typeof CHECK_T_ !== 'undefined' && !!CHECK_T_; }
function readMemoBook_(sheet) {
  try { var p = typeof sheet.getParent === 'function' ? sheet.getParent() : null; return p && typeof p.getId === 'function' ? String(p.getId()) : '?'; } catch (e) { return '?'; }
}
function readSheetAsObjects(sheet) {
  var memo = typeof READ_MEMO_ !== 'undefined' ? READ_MEMO_ : null;      // 有些測試只抽出這支函式，沒有這個全域變數
  // 鍵要含試算表 ID：各店試算表是同一份範本複製的，工作表編號（gid）一樣，只看 gid 會把別家店的表讀成自己這家（2026-11-14 修正，正職跨店 8 小時讀別家）
  var memoKey = memo && sheet && typeof sheet.getSheetId === 'function' ? readMemoBook_(sheet) + ':' + String(sheet.getSheetId()) : null;
  var tOn = typeof chkOn_ === 'function' && chkOn_(), t0 = tOn ? Date.now() : 0, tName = tOn ? (function () { try { return String(sheet.getName()); } catch (e) { return '?'; } })() : '';
  const values = memoKey !== null ? (memo[memoKey] || (memo[memoKey] = sheet.getDataRange().getValues())) : sheet.getDataRange().getValues();
  if (tOn) { chkT_('read:' + tName, Date.now() - t0); t0 = Date.now(); }
  if (values.length < 2) return { headers: values[0] || [], rows: [] };
  const headers = values[0];
  const rows = values.slice(1).map(function (row, idx) {
    const obj = {};
    headers.forEach(function (h, i) { obj[h] = row[i]; });
    obj.__rowIndex = idx + 2;
    return obj;
  });
  if (tOn) chkT_('rows:' + tName, Date.now() - t0);
  return { headers: headers, rows: rows };
}

/**
 * 只讀 events 最底下「夠用」的那一段（2026-10-12，Eason：「打卡只讀最低需求的列數」）。
 * 原本每打一次卡都把整張 events 從頭讀一遍，表一年會長到幾萬列、打卡跟著越來越慢。
 * 做法：appendRow 一定加在最後，所以從最後一列往上一段一段讀（300 列起、每次加倍），
 * 讀到某一段的第一列已經早於 sinceMs 就停——再往上都比需要的更舊。
 * stopFn（選填）：每讀完一段就問一次「這段裡已經有需要的東西了嗎」，回 true 也停（例：找到這個人上一張有效的卡）。
 * 回傳形狀與 readSheetAsObjects 相同（headers 是真的第 1 列、每列帶正確的 __rowIndex）。
 * 沒有 ts 欄、sinceMs 不合理、或讀的過程出錯 → 退回整張讀（寧可慢，不能少讀）。
 * ⚠ 前提是列依時間排序；手動在中間插入舊日期的列，可能讓那一列之前的資料沒被讀到。
 */
function readEventsSince(sheet, sinceMs, stopFn) {
  try {
    const lastRow = sheet.getLastRow(), lastCol = sheet.getLastColumn();
    if (lastRow < 1 || lastCol < 1) return { headers: [], rows: [] };
    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    if (lastRow < 2) return { headers: headers, rows: [] };
    const tsCol = headers.indexOf('ts');
    const mirrorCol = headers.indexOf('mirror_src');
    if (tsCol < 0 || !(Number(sinceMs) > 0)) return readSheetAsObjects(sheet);
    const chunks = [];
    let end = lastRow, size = 300;
    while (end >= 2) {
      const start = Math.max(2, end - size + 1);
      const vals = sheet.getRange(start, 1, end - start + 1, lastCol).getValues();
      const objs = vals.map(function (row, i) {
        const obj = {};
        headers.forEach(function (h, j) { obj[h] = row[j]; });
        obj.__rowIndex = start + i;
        return obj;
      });
      chunks.unshift(objs);
      // （2026-11-04 夜間 QA）鏡像列（mirror_src 非空）是整段歷史每天追加在底部，時間不照順序，
      //  不能拿它當「這段已早於 sinceMs、可以停」的依據，否則自家同仁的近期卡會被擠到沒讀到。
      //  改拿這段第一個非鏡像列的時間判斷；鏡像列本身照樣讀進結果。表頭沒有 mirror_src 欄時行為不變。
      let basis = 0;
      if (mirrorCol >= 0) {
        while (basis < vals.length && String(vals[basis][mirrorCol] == null ? '' : vals[basis][mirrorCol]) !== '') basis++;
      }
      const firstMs = basis < vals.length ? new Date(String(normCellTs(vals[basis][tsCol]))).getTime() : NaN;
      if (!isNaN(firstMs) && firstMs < sinceMs) break;   // 時間空白／讀不懂就繼續往上，不提早停
      if (stopFn && stopFn(objs)) break;
      end = start - 1;
      size *= 2;
    }
    return { headers: headers, rows: [].concat.apply([], chunks) };
  } catch (e) {
    return readSheetAsObjects(sheet);
  }
}

function findRosterByKey(rows, key) {
  if (!String(key == null ? '' : key).trim()) return undefined;   // 空白金鑰不算身分（2026-11-10 資安審計）
  return rows.filter(function (r) { return String(r.key) === String(key); })[0];
}

function findRosterByEmpId(rows, empId) {
  return rows.filter(function (r) { return String(r.emp_id) === String(empId); })[0];
}

function stripRowIndex(row) {
  const copy = {};
  Object.keys(row).forEach(function (k) {
    if (k !== '__rowIndex') copy[k] = row[k];
  });
  return copy;
}

/**
 * 上下班交替判斷：取該員工「現在時刻往前 ALTERNATION_LOOKBACK_HOURS 小時內」
 * status 非 rejected_* 的最後一筆事件（跨日也算）。回傳 {ts, type} 或 null。
 * pending_device_approval 也算數：核准後會翻成 ok，若不算數會造成核准後同型重複。
 */
/** 同型（上班後又上班、下班後又下班）只在這幾分鐘內擋成 rejected_duplicate（2026-11-02，原本 12 小時內都擋）。
 *  2026-11-11 Eason 定（B33）：另一型（上班後馬上下班、下班後馬上上班）在這幾分鐘內也不收，記成 rejected_too_soon。
 *  原本另一型只鎖在畫面上，舊連結用手機時鐘——手機時鐘快的人打完上班可以馬上打下班，兩張都收。
 *  與 Liff.gs LIFF_LOCK_MIN、clock.html CLOCK_LOCK_MIN、mock_server.py 同步。 */
const SAME_TYPE_LOCK_MIN = 10;

function lastCountedEvent(eventRows, empId) {
  const cutoffMs = Date.now() - CONFIG.ALTERNATION_LOOKBACK_HOURS * 60 * 60 * 1000;
  let last = null;
  eventRows.forEach(function (e) {
    if (String(e.emp_id) !== String(empId)) return;
    if (String(e.status).indexOf('rejected_') === 0) return;
    const tsMs = new Date(String(e.ts)).getTime();
    if (isNaN(tsMs) || tsMs < cutoffMs) return;
    last = { ts: String(e.ts), type: String(e.type) };
  });
  return last;
}

/* 同一人兩筆打卡同時到（2026-11-03 對抗驗證 #1，11-03 晚從 Liff.gs 搬進 handleClock，舊連結 clock.html 也受保護）：
   handleClock 用「打卡前讀的 events」判重複，兩個畫面同時送上班卡會兩張都 ok。不用 ScriptLock（會跟月表重算搶鎖、讓打卡卡住）：
   判完重複就在 CacheService 記「這個人剛送出哪一型、幾點」（鍵 lfl:<emp_id>，Liff.gs liffWithMark_ 也讀同一個），
   下一筆讀完 events 後把記號當成最後一張卡併進來；這張被擋（rejected_*）或寫入失敗就還原。快取壞了一律當沒有記號。 */
function clockMarkKey_(empId) { return 'lfl:' + empId; }
function clockLastWithMark_(eventRows, empId) {
  const last = lastCountedEvent(eventRows, empId);
  try {
    const v = CacheService.getScriptCache().get(clockMarkKey_(empId));
    if (!v) return last;
    const m = JSON.parse(v), mt = new Date(String(m && m.ts)).getTime();
    if (!m || (m.type !== 'in' && m.type !== 'out') || isNaN(mt) || mt < Date.now() - CONFIG.ALTERNATION_LOOKBACK_HOURS * 3600000) return last;
    if (last && new Date(last.ts).getTime() >= mt) return last;
    return { ts: String(m.ts), type: m.type };
  } catch (e) { return last; }
}
/** 放記號，回原本的記號（字串或 null）給 clockMarkRestore_ 用。 */
function clockMarkPut_(empId, type, ts) {
  try {
    const c = CacheService.getScriptCache(), k = clockMarkKey_(empId), prev = c.get(k);
    c.put(k, JSON.stringify({ type: type, ts: ts }), SAME_TYPE_LOCK_MIN * 60 + 60);
    return prev;
  } catch (e) { return null; }
}
function clockMarkRestore_(empId, prev) {
  try {
    const c = CacheService.getScriptCache(), k = clockMarkKey_(empId);
    if (prev) c.put(k, prev, SAME_TYPE_LOCK_MIN * 60 + 60); else c.remove(k);
  } catch (e) { /* 快取壞了：記號最多 11 分鐘自己過期 */ }
}

/**
 * 今日出勤時數（whoami 用，同仁自助查詢，不落地寫入試算表）。
 * 只取今日（Asia/Taipei）status='ok' 的事件跑 pairShifts（沿用月表同一套配對／核定
 * 邏輯，不重寫 pairShifts/approvedHoursOfShift 本身）：
 *   reference＝已完成時段 15 分鐘取整加總（2026-07-15 Eason 指定：原始相減改為與核定工時
 *   同一套 approvedHoursOfShift 取整——上班進位、下班捨去，必為 0.25 倍數）
 *   approved＝已完成時段 approvedHoursOfShift 加總（必為 0.25 倍數，取 2 位小數整理浮點誤差）
 * 若今日最後一筆 ok 事件是尚未配對的 in（上班中）→ working_since 為該筆「原始」HH:mm
 * （不是取整後的刻度），reference/approved 只計入已完成時段；今日無完成時段則兩者為 0。
 */
function todayHoursSummary(eventRows, empId, today) {
  const todayOkEvents = eventRows.filter(function (e) {
    if (String(e.emp_id) !== String(empId) || String(e.ts).slice(0, 10) !== today) return false;
    // 保留 ok 事件，另保留 rejected_duplicate 的 in（pairShifts 用它當忘打下班的斷點）
    return String(e.status) === 'ok' || (String(e.status) === 'rejected_duplicate' && e.type === 'in');
  });
  const paired = pairShifts(todayOkEvents);

  let reference = 0;
  let approved = 0;
  paired.shifts.forEach(function (s) {
    reference += approvedHoursOfShift(s.in_ts, s.out_ts);
    approved += approvedHoursOfShift(s.in_ts, s.out_ts);
  });

  const result = {
    reference: Math.round(reference * 100) / 100,
    approved: Math.round(approved * 100) / 100,
    working_since: null,
  };
  if (paired.unmatchedIns.length > 0) {
    const openIn = paired.unmatchedIns[paired.unmatchedIns.length - 1];
    // 這筆未配對 in 之後若已有 ok 的下班卡 → 當天其實已下班（只是中間漏刷一次），不算上班中；
    // 只有後面沒有更晚的下班卡才顯示「上班中」（被拒的重複上班卡不代表離場）。
    const laterOut = todayOkEvents.some(function (e) {
      return String(e.status) === 'ok' && e.type === 'out' && tsMs(e.ts) > tsMs(openIn.ts);
    });
    if (!laterOut) result.working_since = tsHm(openIn.ts);
  }
  // 跨夜班（B34）：今天還沒有進行中的班段，但昨天的上班卡還開著、而且還在 16 小時內 → 人還在上班，
  // 顯示「上班中（22:00 起）」，不是 0 小時。時數照舊只算今天已完成的班段。
  if (!result.working_since) {
    const lo = addDaysStr(today, -1);
    const wide = pairShifts(eventRows.filter(function (e) {
      const d = String(e.ts).slice(0, 10);
      return String(e.emp_id) === String(empId) && d >= lo && d <= today;
    }));
    const o = wide.openIns[0];
    if (o && String(o.ts).slice(0, 10) !== today && inStillWorking_(o.ts)) result.working_since = tsHm(o.ts);
  }
  return result;
}

// my_recent 回查視窗（天，含今天）。2026-07-13 Eason 指定 40 天（原規劃 14）
const RECENT_DAYS_WINDOW = 40;

/**
 * 最近 N 天出勤明細（my_recent 用，同仁自助回查，不落地寫入試算表）。
 * 配對沿用月表同一套（pairShifts，只算 status='ok'），慣例照 buildMonthlySheet：
 * 班段歸 in 那一天（跨夜段標 cross，前端顯示 (+1)）、未配對 in→「下班忘刷卡」、
 * 未配對 out→「上班忘刷卡」；事件往前多抓 1 天供跨夜配對。
 * 例外：未配對 in 落在「今天」→ 不算忘刷卡（上班中），照 today_hours 的邏輯。
 * 例外二（B34，2026-11-11）：最後還開著的上班卡在 16 小時內 → 不論日期都算上班中（跨夜班過了午夜還在上班）。
 * reference＝該日已完成班段 15 分鐘取整加總（approvedHoursOfShift，2026-07-15 起）；
 * 當天有任一筆忘刷卡（見上例外）→ 整天回 null，不是部分加總（A3，與月表同一規則，
 * 見 dayReferenceIncomplete，勿各自重寫判斷）。
 * approved＝值班主管在 approved 分頁核定的時數，照月表（1201 行）慣例：有紀錄→數字、
 * 無紀錄→null 讓前端顯示「待核定」。**不是** approvedHoursOfShift 的 15 分鐘取整——
 * 那是 2026-07-13 前的舊定義，核定已改為主管手動輸入實際時段（2026-07-15 改）。
 * 無任何事件的日子省略不回；回傳依日期由舊到新排序。
 */
function buildRecentDays(eventRows, empId, todayStr, approvedMap) {
  const todayMs = new Date(todayStr + 'T00:00:00Z').getTime(); // 純日期運算，todayStr 已是台北日期
  const startStr = new Date(todayMs - (RECENT_DAYS_WINDOW - 1) * 86400000).toISOString().slice(0, 10);
  const fetchStartStr = new Date(todayMs - RECENT_DAYS_WINDOW * 86400000).toISOString().slice(0, 10);

  const evs = eventRows.filter(function (e) {
    if (String(e.emp_id) !== String(empId)) return false;
    const d = tsDateStr(e.ts);
    return d >= fetchStartStr && d <= todayStr;
  });
  const paired = pairShifts(dropDupIgnored_(evs, dupIgnoreSet_(approvedMap)));   // pairShifts 內部只取 status='ok'；主管認定的重複卡拿掉（2026-11-06）

  const dayMap = {};
  function day(d) {
    if (!dayMap[d]) dayMap[d] = { date: d, segments: [], reference: 0, notes: [] };
    return dayMap[d];
  }

  paired.shifts.forEach(function (s) {
    const d = tsDateStr(s.in_ts); // 班段歸 in 的那一天（月表慣例）
    if (d < startStr || d > todayStr) return;
    const c = day(d);
    c.segments.push({ sortMs: tsMs(s.in_ts), in: tsHm(s.in_ts), out: tsHm(s.out_ts), cross: tsDateStr(s.out_ts) !== d });
    c.reference += approvedHoursOfShift(s.in_ts, s.out_ts);
  });

  paired.unmatchedIns.forEach(function (e) {
    const d = tsDateStr(e.ts);
    if (d < startStr || d > todayStr) return;
    const c = day(d);
    c.segments.push({ sortMs: tsMs(e.ts), in: tsHm(e.ts), out: null, cross: false });
    const working = openInWorking_(paired, e);   // B34：還在 16 小時內的最後一張上班卡
    if (working) c.workingHm = tsHm(e.ts);
    c.notes.push(d === todayStr || working ? WORKING_NOTE : '下班忘刷卡');
  });

  paired.unmatchedOuts.forEach(function (e) {
    const d = loneOutDate_(e.ts);
    if (d < startStr || d > todayStr) return;
    const c = day(d);
    c.segments.push({ sortMs: tsMs(e.ts), in: null, out: tsHm(e.ts), cross: d !== tsDateStr(e.ts) });
    c.notes.push('上班忘刷卡');
  });

  return Object.keys(dayMap).sort().map(function (d) {
    const c = dayMap[d];
    c.segments.sort(function (a, b) { return a.sortMs - b.sortMs; });
    c.segments.forEach(function (s) { delete s.sortMs; });
    // 參考時數：忘刷卡整天留白（null），與出勤月表同一規則（A3，見 dayReferenceIncomplete）
    c.reference = dayReferenceIncomplete(c.segments, d, todayStr, c.workingHm) ? null : Math.round(c.reference * 100) / 100;
    delete c.workingHm;
    // 核定＝值班主管在 approved 分頁的最新核定（照月表 1201 慣例）。無紀錄→null＝待核定；
    // 有紀錄但 0 小時＝全天請假，必須與 null 區分，故用 rec 是否存在判斷、不看數值真假。
    const rec = ((approvedMap || {})[d] || {})[String(empId)];
    c.approved = rec ? Math.round(Number(rec.approved_hours) * 100) / 100 : null;
    // 核定狀態（computeApprovalStatus 於主管核定當下算好存進 status_text，月表狀態欄同源，
    // 故兩邊標記保證一致）：'遲到2分'／'早退5分'／'遲到2分、早退5分'／'該段無打卡'／
    // '有多出的打卡段'，無異常＝'正常'。這裡原樣帶回，由前端決定「正常」不顯示。
    c.approved_status = rec ? String(rec.status_text || '') : null;
    return c;
  });
}

/**
 * 某員工某月（ym='yyyy-MM'）的核定時數合計——打卡頁「本月／上月合計」用。
 * 讀 approvedMap（buildLatestApprovedMap 產出＝每日最新一筆核定），與出勤月表的
 * approvedTotalByEmp 同一份資料、同一套讀法，兩邊數字保證一致。
 * ⚠ 絕不可改成把 my_recent 的 days 加總——RECENT_DAYS_WINDOW(40) 天視窗涵蓋不到完整上月
 *   （例：7/31 只回溯到 6/22，6/1–6/21 全部漏掉），合計會少算。
 * 未核定的日子不計入（rec 不存在＝待核定）；核定 0 小時（全天請假）是合法值照樣計入 0。
 */
function monthlyApprovedTotal(approvedMap, empId, ym) {
  let total = 0;
  Object.keys(approvedMap || {}).forEach(function (d) {
    if (String(d).slice(0, 7) !== ym) return;
    const rec = approvedMap[d][String(empId)];
    if (!rec) return;
    total += Number(rec.approved_hours) || 0;
  });
  // 核定工時是 0.25 的倍數，用 2 位小數整理浮點誤差（勿取 1 位，會把 .75 進成 .8）
  return Math.round(total * 100) / 100;
}

/**
 * API：{action:'my_recent', key, device_id} → 該員工最近 RECENT_DAYS_WINDOW 天（含今天）出勤明細。
 * 驗證與 whoami 相同：key 無效（或離職）→ invalid_key；裝置照 whoami 作法只回
 * device_state 供前端提示，不因裝置不符而拒回（回查是唯讀，不產生打卡事件）。
 */
function handleMyRecent(body) {
  const ss = getSS();
  const rosterRows = readSheetAsObjects(ss.getSheetByName('roster')).rows;

  const roster = findRosterByKey(rosterRows, body.key);
  if (!roster || String(roster.active).toLowerCase() !== 'true') {
    return { ok: false, error: 'invalid_key' };
  }

  const deviceId = body.device_id || '';
  let deviceState;
  if (!roster.device_id) {
    deviceState = 'unbound';
  } else if (String(roster.device_id) === String(deviceId)) {
    deviceState = 'match';
  } else {
    deviceState = 'mismatch';
  }

  // events.ts 若被 Sheets 轉成 Date 物件要先 normCellTs 正規化（勿自己重寫日期正規化，沿用既有 normCellTs）
  const eventRows = readSheetAsObjects(ss.getSheetByName('events')).rows.map(function (e) { e.ts = normCellTs(e.ts); return e; });
  // 核定時數取自 approved 分頁；讀法與「最新一筆」判斷完全沿用 mgr_day／月表那套
  // （buildLatestApprovedMap 內部會 normCellDate，勿自己重寫日期正規化）。
  const approvedSheet = ss.getSheetByName('approved');
  const approvedRows = approvedSheet ? readSheetAsObjects(approvedSheet).rows : [];
  const approvedMap = buildLatestApprovedMap(approvedRows);
  const days = buildRecentDays(eventRows, roster.emp_id, todayTaipeiStr(), approvedMap);
  kzRecentDays_(ss, days, roster, approvedMap, todayTaipeiStr());   // 曠職（2026-11-26）：開關關＝什麼都不做
  return {
    ok: true,
    emp_id: roster.emp_id,
    name: roster.name,
    device_state: deviceState,
    days: days,
    // 本月／上月核定時數合計（2026-07-31 新增）。獨立於 days 計算——days 只有 40 天視窗，
    // 蓋不滿整個上月；這裡直接掃 approved 分頁全部日期，與月表合計同源。
    month_totals: monthTotalsFor(approvedMap, roster.emp_id, eventRows, todayTaipeiStr()),
  };
}

/**
 * 某員工某月「有上班紀錄」的日期清單。日期歸屬完全比照出勤月表 buildMonthlySheet：
 * 完整班段歸 in 那一天（跨夜段不會誤算成隔天多一天）、未配對的 in／out 各歸自己那天
 * （＝忘刷卡的那天也算有上班，那正是最需要主管核定的日子）。
 * 直接用 pairShifts，勿自己重寫配對或日期歸屬。
 */
function monthWorkedDays(eventRows, empId, ym) {
  const paired = pairShifts(eventRows.filter(function (e) { return String(e.emp_id) === String(empId); }));
  const days = {};
  function mark(d) { if (String(d).slice(0, 7) === ym) days[d] = true; }
  paired.shifts.forEach(function (s) { mark(tsDateStr(s.in_ts)); });
  paired.unmatchedIns.forEach(function (e) { mark(tsDateStr(e.ts)); });
  paired.unmatchedOuts.forEach(function (e) { mark(loneOutDate_(e.ts)); });
  return Object.keys(days);
}

/**
 * 某員工某月「有上班但主管還沒核定」的日期陣列（由舊到新）——供打卡頁天數提示與
 * 主管核定頁置頂提醒共用同一套判斷（2026-09-18 從 monthPendingApprovalDays 抽出，行為不變）。
 * 今天（與未來）不算：當天班還沒結束、主管本來就還不會核，天天顯示只是雜訊
 * （與月表把今天未配對 in 標「上班中」而非忘刷卡同一個精神）。
 */
function monthPendingApprovalDates(eventRows, approvedMap, empId, ym, todayStr) {
  return monthWorkedDays(eventRows, empId, ym).filter(function (d) {
    if (d >= todayStr) return false;
    return !((approvedMap[d] || {})[String(empId)]);
  }).sort();
}

/**
 * 某員工某月「有上班但主管還沒核定」的天數——打卡頁合計下方的提示用。
 * 合計只加總已核定的日子，沒這個提示同仁會以為時數被少算（Eason 2026-07-31 指定）。
 */
function monthPendingApprovalDays(eventRows, approvedMap, empId, ym, todayStr) {
  return monthPendingApprovalDates(eventRows, approvedMap, empId, ym, todayStr).length;
}

/** 打卡頁「本月／上月合計」的成組回傳（current/previous 各含 ym、hours、pending_days）。 */
function monthTotalsFor(approvedMap, empId, eventRows, todayStr) {
  const ym = currentYmTaipei();
  const prev = prevYm(ym);
  function box(y) {
    return {
      ym: y,
      hours: monthlyApprovedTotal(approvedMap, empId, y),
      pending_days: monthPendingApprovalDays(eventRows, approvedMap, empId, y, todayStr),
    };
  }
  return { current: box(ym), previous: box(prev) };
}

function handleClock(body, preRead, preRoster) {   // preRead／preRoster：LINE 打卡已經讀好的 events（{headers, rows}）與名冊列，給了就不再讀一次（2026-10-12）
  const ss = getSS();
  const rosterSheet = ss.getSheetByName('roster');
  const eventsSheet = ss.getSheetByName('events');
  const rosterRows = (preRoster && preRoster.length) ? preRoster : readSheetAsObjects(rosterSheet).rows;

  const roster = findRosterByKey(rosterRows, body.key);
  if (!roster || String(roster.active).toLowerCase() !== 'true') {
    return { ok: false, error: 'invalid_key' };
  }

  // 2026-10-29 審查：舊 clock 動作原本不擋 type，也不管 device_id 內容——= 開頭的字串寫進 events／名冊會被 Sheets 當公式跑。
  // 所有呼叫端（clock.html、LINE 打卡）只送 in／out；device_id 是 UUID 或 line:<userId>，第一個字是 = + - @ 就換成全形（不擋，免得舊手機打不了卡）。
  if (body.type !== 'in' && body.type !== 'out') return { ok: false, error: 'bad_type' };
  const lat = parseFloat(body.lat);
  const lng = parseFloat(body.lng);
  const deviceId = String(body.device_id || '').replace(/^[=+\-@]/, function (c) { return { '=': '＝', '+': '＋', '-': '－', '@': '＠' }[c]; });
  let distanceM = Math.round(haversineM(CONFIG.STORE_LAT, CONFIG.STORE_LNG, lat, lng) * 10) / 10;
  const ts = nowTaipeiIso();
  // 手機沒給或給了怪值就存空白（舊版前端不會帶這個欄位，不能因此讓打卡失敗）
  const rawAccuracy = parseFloat(body.accuracy);
  const accuracyM = isFinite(rawAccuracy) && rawAccuracy >= 0 ? Math.round(rawAccuracy * 10) / 10 : '';
  // 距離扣掉定位誤差後才拿來判定（見 ACCURACY_CREDIT_CAP_M）。distance_m 欄位仍存原始距離，
  // 誤差另存 accuracy_m，兩者都留著，事後要重算判定隨時可以。
  const accuracyCredit = accuracyM === '' ? 0 : Math.min(accuracyM, ACCURACY_CREDIT_CAP_M);
  // 2026-11-11（B20）：相減後再取到 0.1 公尺。兩個 0.1 一格的數字相減，「剛好等於半徑」時小數運算會多出 0.000000000000004，
  // 被判成超出範圍（例：32.2 − 12.2）。LineHub.gs lineHubPickStore_、clock-line-core.js 同一條算式，要一起改。
  const effectiveDistanceM = Math.max(0, Math.round((distanceM - accuracyCredit) * 10) / 10);
  let withinRange = effectiveDistanceM <= CONFIG.RADIUS_M;
  // 額外打卡點（2026-12-03，例：央廚第二打卡點）：每個點各算一次上面同一條算式（同一個距離公式、同一個誤差折抵），任一點過就過；
  // distance_m 記最近那個點的距離。CONFIG 沒有 EXTRA_POINTS／空陣列＝這段什麼都不做，跟以前一模一樣。
  // LineHub.gs lineHubPickStore_、clock-line-core.js pickStore、快速通道 predict.js 同一套規則，要一起改。
  (typeof clockExtraPoints_ === 'function' ? clockExtraPoints_() : []).forEach(function (p) {
    const d = Math.round(haversineM(p.lat, p.lng, lat, lng) * 10) / 10;
    if (Math.max(0, Math.round((d - accuracyCredit) * 10) / 10) <= p.radius_m) withinRange = true;
    if (d < distanceM) distanceM = d;
  });

  // 檢查順序：重複檢查 → 裝置檢查 → 範圍檢查
  // events.ts 若被 Sheets 轉成 Date 物件要先 normCellTs 正規化，否則交替防呆的回看視窗可能誤判
  const eventsRead = (preRead && preRead.headers && preRead.headers.length) ? preRead
    : readEventsSince(eventsSheet, Date.now() - (CONFIG.ALTERNATION_LOOKBACK_HOURS + 1) * 3600000);   // 交替防呆回看 ALTERNATION_LOOKBACK_HOURS（24）小時，多留 1 小時
  // 既有 events 分頁的表頭只有 10 欄，沒補表頭的話新寫入的第 11 欄會因為 readSheetAsObjects
  // 是照表頭取值而永遠讀不回來。這裡就地自癒，不必請 Eason 去編輯器跑 setup()。
  if (eventsRead.headers.indexOf('accuracy_m') === -1) {
    eventsSheet.getRange(1, 1, 1, EVENTS_HEADERS.length).setValues([EVENTS_HEADERS]);
  }
  const clockEventRows = eventsRead.rows.map(function (e) { e.ts = normCellTs(e.ts); return e; });
  const lastCounted = clockLastWithMark_(clockEventRows, roster.emp_id);   // 併上「剛送出」記號（同一人兩筆同時到，2026-11-03）
  // 同型只擋 10 分鐘（2026-11-02 Eason：中午忘打下班卡，晚上回來要能打上班卡）；超過就收，前一張由配對標忘刷卡
  // 2026-11-11 Eason 定（B33）：10 分鐘內另一型也不收（isTooSoon）。剛好滿 10 分鐘就收，和 Liff.gs liffGuard_ 同一刻解鎖。
  const lockLeftMs = lastCounted === null ? 0 : new Date(lastCounted.ts).getTime() + SAME_TYPE_LOCK_MIN * 60000 - Date.now();
  const inLock = lockLeftMs > 0;
  const isDuplicate = inLock && lastCounted.type === String(body.type);
  const isTooSoon = inLock && !isDuplicate;
  const prevMark = inLock ? null : clockMarkPut_(roster.emp_id, String(body.type), ts);
  // 單日 10 小時／兩班間隔 11 小時（2026-11-01，11-02 由 12 改 11；Rest.gs）：只擋上班卡；沒部署 Rest.gs 或總開關關著＝null
  let restBlock = null;
  try { restBlock = (body.type === 'in' && !inLock && typeof restCheckIn_ === 'function') ? restCheckIn_(ss, roster) : null; }
  catch (e) { if (!inLock) clockMarkRestore_(roster.emp_id, prevMark); throw e; }

  let deviceMatch;
  if (!roster.device_id) {
    rosterSheet.getRange(roster.__rowIndex, ROSTER_HEADERS.indexOf('device_id') + 1).setValue(deviceId);
    rosterSheet.getRange(roster.__rowIndex, ROSTER_HEADERS.indexOf('device_bound_at') + 1).setValue(ts);
    deviceMatch = true;
  } else if (String(roster.device_id) === String(deviceId)) {
    deviceMatch = true;
  } else {
    deviceMatch = false;
  }

  // status 優先序：重複 > 剛打完另一型（rejected_too_soon）> 休息不足（rejected_rest，Rest.gs）> 裝置不符 > 超出範圍 > ok
  let status;
  if (isDuplicate) {
    status = 'rejected_duplicate';
  } else if (isTooSoon) {
    status = 'rejected_too_soon';
  } else if (restBlock) {
    status = 'rejected_rest';
  } else if (!deviceMatch) {
    status = 'pending_device_approval';
  } else if (!withinRange) {
    status = 'rejected_out_of_range';
  } else {
    status = 'ok';
  }

  // 這張沒算數（被擋）就把記號還原，不能讓它擋到同仁接著重按；寫入失敗也還原
  if (!inLock && status.indexOf('rejected_') === 0) clockMarkRestore_(roster.emp_id, prevMark);
  empIdColText_(eventsSheet);
  try { eventsSheet.appendRow([ts, roster.emp_id, body.type, lat, lng, distanceM, withinRange, deviceId, deviceMatch, status, accuracyM]); }
  catch (e) { if (!inLock) clockMarkRestore_(roster.emp_id, prevMark); throw e; }

  const result = {
    ok: true,
    status: status,
    name: roster.name,
    ts: ts,
    distance_m: distanceM,
    within_range: withinRange,
    accuracy_m: accuracyM === '' ? null : accuracyM,
    // 前端用這個決定要不要多給一句「定位可能不準」的提示，門檻不寫死在前端
    low_accuracy: accuracyM !== '' && accuracyM > LOW_ACCURACY_M,
  };
  if (status === 'rejected_duplicate') {
    result.last_type = lastCounted.type;
  }
  if (status === 'rejected_too_soon') {
    // 畫面照這句顯示（clock.html；LINE 打卡由 Liff.gs liffPunchFor_ 轉成 reason）
    result.last_type = lastCounted.type;
    result.wait_min = Math.ceil(lockLeftMs / 60000);
    result.message = '剛打完' + (lastCounted.type === 'in' ? '上班' : '下班') + '卡，' + result.wait_min + ' 分鐘後才能再打卡';
  }
  if (restBlock) result.rest = restBlock;
  return result;
}

function handleWhoami(body) {
  const ss = getSS();
  const rosterSheet = ss.getSheetByName('roster');
  const eventsSheet = ss.getSheetByName('events');
  const rosterRows = readSheetAsObjects(rosterSheet).rows;

  const roster = findRosterByKey(rosterRows, body.key);
  if (!roster || String(roster.active).toLowerCase() !== 'true') {
    return { ok: false, error: 'invalid_key' };
  }

  const deviceId = body.device_id || '';
  let deviceState;
  if (!roster.device_id) {
    deviceState = 'unbound';
  } else if (String(roster.device_id) === String(deviceId)) {
    deviceState = 'match';
  } else {
    deviceState = 'mismatch';
  }

  const today = todayTaipeiStr();
  // events.ts 若被 Sheets 轉成 Date 物件要先 normCellTs 正規化（同一批補漏見 handleMyRecent/handleMgrDay 等）
  const eventRows = readSheetAsObjects(eventsSheet).rows.map(function (e) { e.ts = normCellTs(e.ts); return e; });
  const todayEvents = eventRows
    .filter(function (e) { return String(e.emp_id) === String(roster.emp_id) && String(e.ts).slice(0, 10) === today; })
    .map(function (e) {
      const acc = parseFloat(e.accuracy_m);
      return {
        ts: e.ts,
        type: e.type,
        status: e.status,
        // 今日紀錄裡「超出範圍」那幾筆要能標出定位誤差，同仁才知道是定位不準還是真的不在店裡
        accuracy_m: isFinite(acc) ? acc : null,
        low_accuracy: isFinite(acc) && acc > LOW_ACCURACY_M,
      };
    });

  return {
    ok: true,
    emp_id: roster.emp_id,
    name: roster.name,
    device_state: deviceState,
    today_events: todayEvents,
    // 前端按鈕灰階/擋卡提醒用這個判斷（12 小時回看視窗，跨日也算），
    // 不要自己從 today_events 算，避免跨日時兩邊算法不一致。
    last_counted: lastCountedEvent(eventRows, roster.emp_id),
    today_hours: todayHoursSummary(eventRows, roster.emp_id, today),
    // 店內公告：沒有公告時回空陣列，前端整塊不顯示（畫面與加這功能之前一模一樣）。
    notices: activeNotices(ss, today),
  };
}

function checkAdmin(body) {
  // 金鑰沒設時一律拒絕，避免空字串對空字串也算通過（2026-11-10 資安審計；範本值由部署工具擋）
  const k = String(CONFIG.ADMIN_KEY || '');
  if (!k) return false;
  return body.admin_key === k;
}

function handleSyncRoster(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };

  const ss = getSS();
  const rosterSheet = ss.getSheetByName('roster');
  rosterLockTextCols_(rosterSheet);   // 工號、金鑰欄鎖文字：'0007' 不會變成 7（2026-11-04 仿試算表測試）
  const rosterRows = readSheetAsObjects(rosterSheet).rows;
  const employees = body.employees || [];

  const skipped = [];
  // （2026-11-04 夜間 QA）新增同仁前先擋同名在職者（薪資／請假用姓名對人，同名會算錯；比照 svc_add／mgr_add_employee）。
  const activeNames = {};
  // 2026-11-13 驗收 F7：改名也要擋同名在職（原本只擋新增，改名撞名後兩人的請假列會互蓋）。
  // activeByName：名字 → { 工號: true }，只記在職者；同一批照順序更新，互換名字時先改的那位會先讓出名字。
  const activeByName = {};
  const isOn = function (v) { return v === true || String(v).toLowerCase() === 'true'; };
  rosterRows.forEach(function (r) {
    if (!isOn(r.active)) return;
    activeNames[String(r.name).trim()] = true;
    (activeByName[String(r.name).trim()] = activeByName[String(r.name).trim()] || {})[String(r.emp_id)] = true;
  });
  const otherActiveSameName = function (nm, id) {
    const m = activeByName[nm] || {};
    return Object.keys(m).some(function (k) { return k !== id; });
  };
  employees.forEach(function (emp) {
    // 員編只收文字或數字（2026-11-16）：陣列、物件、整筆不是物件的略過，不改名也不新增
    if (!emp || (typeof emp.emp_id !== 'string' && typeof emp.emp_id !== 'number')) { skipped.push({ emp_id: '', reason: 'invalid_emp_id' }); return; }
    const existing = findRosterByEmpId(rosterRows, emp.emp_id);
    const nm = sheetSafeText_(String(emp.name == null ? '' : emp.name));   // = + - @ 開頭換全形（2026-11-04 對抗驗證）
    if (existing) {
      const id = String(existing.emp_id);
      const oldNm = String(existing.name).trim();
      const wasOn = isOn(existing.active);
      const willOn = emp.active === undefined ? wasOn : isOn(emp.active);
      // 只在「名字真的改了」或「離職改回在職」時檢查；名字沒變的既有同名列照舊更新，不誤擋。
      if (willOn && (nm.trim() !== oldNm || !wasOn) && otherActiveSameName(nm.trim(), id)) {
        skipped.push({ emp_id: String(emp.emp_id), reason: 'duplicate_name' });
        return;
      }
      if (willOn && !wasOn) {   // F10：恢復在職擋跨品牌（光復連不上照常恢復）
        const xb = typeof reactXbrandCheck_ === 'function' ? reactXbrandCheck_(id, existing.line_user_id) : null;
        if (xb && xb.block) { skipped.push({ emp_id: String(emp.emp_id), reason: 'cross_brand' }); return; }
      }
      if (wasOn && activeByName[oldNm]) delete activeByName[oldNm][id];
      if (willOn) { (activeByName[nm.trim()] = activeByName[nm.trim()] || {})[id] = true; activeNames[nm.trim()] = true; }
      // 只更新 name/active，絕不覆蓋 key/device_id/device_bound_at
      rosterSheet.getRange(existing.__rowIndex, ROSTER_HEADERS.indexOf('name') + 1).setValue(nm);
      // 沒帶 active（undefined）就保留原本的在職狀態，不可把沒帶欄位當成 false 停用人（2026-11-04 夜間 QA）
      if (emp.active !== undefined) {
        rosterSheet.getRange(existing.__rowIndex, ROSTER_HEADERS.indexOf('active') + 1).setValue(emp.active === true || String(emp.active).toLowerCase() === 'true');   // 夜間 QA 低-2：字串 "false" 不是在職
      }
    } else {
      if (activeNames[nm.trim()]) { skipped.push({ emp_id: String(emp.emp_id), reason: 'duplicate_name' }); return; }
      const act = emp.active === undefined ? true : (emp.active === true || String(emp.active).toLowerCase() === 'true');   // 新增列沒帶 active 一律在職
      rosterSheet.appendRow([sheetSafeText_(String(emp.emp_id)), nm, genKey(), '', '', act]);
      if (act) { activeNames[nm.trim()] = true; (activeByName[nm.trim()] = activeByName[nm.trim()] || {})[sheetSafeText_(String(emp.emp_id))] = true; }
    }
  });

  const finalRows = readSheetAsObjects(rosterSheet).rows.map(stripRowIndex);
  const res = { ok: true, roster: finalRows };
  if (skipped.length) res.skipped = skipped;
  return res;
}

function handleGetRoster(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ss = getSS();
  const rows = readSheetAsObjects(ss.getSheetByName('roster')).rows.map(stripRowIndex);
  return { ok: true, roster: rows };
}

function handleGetEvents(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ss = getSS();
  const rows = readSheetAsObjects(ss.getSheetByName('events')).rows.map(stripRowIndex)
    .map(function (e) { e.ts = normCellTs(e.ts); return e; });

  const toDate = body.to ? new Date(body.to + 'T23:59:59+08:00') : new Date();
  const fromDate = body.from
    ? new Date(body.from + 'T00:00:00+08:00')
    : new Date(toDate.getTime() - 31 * 24 * 60 * 60 * 1000);

  const filtered = rows.filter(function (e) {
    const d = new Date(String(e.ts));
    return d >= fromDate && d <= toDate;
  });

  return { ok: true, events: filtered };
}

/**
 * 裝置核准/拒絕的共用邏輯（API 的 approve_device 與編輯器端
 * approvePendingDevice / rejectPendingDevice 都走這裡，勿複製兩份）。
 * approve=true：roster 改綁該裝置＋pending events 改 ok、device_match=true；
 * approve=false：pending events 改 rejected_device，roster 不改綁。
 */
function applyDeviceDecision(empId, deviceId, approve) {
  const ss = getSS();
  const rosterSheet = ss.getSheetByName('roster');
  const eventsSheet = ss.getSheetByName('events');
  if (typeof empId !== 'string' && typeof empId !== 'number') return { ok: false, error: 'invalid_emp_id' };   // 員編只收文字或數字（2026-11-16）
  const rosterRows = readSheetAsObjects(rosterSheet).rows;
  const roster = findRosterByEmpId(rosterRows, empId);
  if (!roster) return { ok: false, error: 'invalid_emp_id' };

  const eventRows = readSheetAsObjects(eventsSheet).rows;

  // 防呆（2026-08-03）：該 (emp_id, device_id) 至少要有一筆待核准事件才准動。
  // 原本改綁那段無條件執行且在事件迴圈之前——傳一個不存在的 device_id（例如只看了前 8 碼
  // 自己補完的），回應是無害的 changed:0，名冊卻已被改綁成那個假 ID，該同仁下次打卡直接
  // 變「新裝置待核准」。沒有待核准事件＝沒有東西要決定，一律不改綁、不寫入。
  const hasPending = eventRows.some(function (e) {
    return String(e.emp_id) === String(empId) &&
      String(e.device_id) === String(deviceId) &&
      e.status === 'pending_device_approval';
  });
  if (!hasPending) return { ok: false, error: 'no_pending_device' };

  if (approve) {
    rosterSheet.getRange(roster.__rowIndex, ROSTER_HEADERS.indexOf('device_id') + 1).setValue(deviceId);
    rosterSheet.getRange(roster.__rowIndex, ROSTER_HEADERS.indexOf('device_bound_at') + 1).setValue(nowTaipeiIso());
  }

  let changed = 0;
  const affectedMonths = {};
  eventRows.forEach(function (e) {
    if (
      String(e.emp_id) === String(empId) &&
      String(e.device_id) === String(deviceId) &&
      e.status === 'pending_device_approval'
    ) {
      // 核准只解「裝置」這一關：超出範圍的卡翻成 rejected_out_of_range，不得入帳
      // （否則在家用新裝置打卡→核准換機→在家打的卡變有效，2026-07-12 實測抓到的漏洞）
      const newStatus = approve
        ? (String(e.within_range).toLowerCase() === 'true' ? 'ok' : 'rejected_out_of_range')
        : 'rejected_device';
      eventsSheet.getRange(e.__rowIndex, EVENTS_HEADERS.indexOf('status') + 1).setValue(newStatus);
      if (approve) {
        eventsSheet.getRange(e.__rowIndex, EVENTS_HEADERS.indexOf('device_match') + 1).setValue(true);
      }
      // 記下受影響月份：月表註記放在 tsDateStr(e.ts) 那天，取同一日期的 yyyy-MM 才一致；
      // e.ts 由原始儲存格讀出可能是 Date，先 normCellTs 正規化成台北 ISO 字串再切。
      const ym = tsDateStr(normCellTs(e.ts)).slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) affectedMonths[ym] = true;
      changed++;
    }
  });

  // 就地改既有列的狀態不新增 events 列 → 每 10 分鐘「列數變化式」自動重算會跳過，
  // 月表會停在舊狀態（例：核准裝置後仍顯示「新裝置待核准」）。故核准/拒絕有異動時
  // 主動重算受影響月份，讓變更即時反映。重算失敗不得回滾已完成的核准，故 try/catch 吞掉。
  // （2026-07-14 根治；沿用 handleRebuildMonth 的無鎖直接呼叫慣例。rebuilt 欄同時當「新版已部署」的辨識訊號）
  const rebuilt = [];
  Object.keys(affectedMonths).forEach(function (ym) {
    try { rebuildMonth(ym); rebuilt.push(ym); } catch (err) {}
  });

  return { ok: true, changed: changed, rebuilt: rebuilt };
}

function handleApproveDevice(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  return applyDeviceDecision(body.emp_id, body.device_id, !!body.approve);
}

/**
 * API：{action:'mgr_pending_devices', mgr_key} → 目前所有待核准裝置（給主管頁用）。
 * 與 admin 的差別只在驗證方式（主管金鑰 vs 管理金鑰），資料來源同為 collectPendingDevices，
 * 不另寫一套分組邏輯。（2026-08-03 新增：原本核准裝置只能開 Apps Script 編輯器跑函式。）
 */
function handleMgrPendingDevices(body) {
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  if (!mgrSheet) return { ok: false, error: 'managers_sheet_missing' };
  if (!findManagerByKey(readSheetAsObjects(mgrSheet).rows, body.mgr_key)) return { ok: false, error: 'unauthorized' };
  return { ok: true, pending: collectPendingDevices() };
}

/**
 * API：{action:'mgr_pending_approvals', mgr_key} → 本月「有上班但主管還沒核定」清單，
 * 依日期分組給主管核定頁置頂提醒用（2026-09-18 新增）。
 * 判斷規則與同仁打卡頁「尚有 N 天待核定」完全同一套（monthPendingApprovalDates），不另寫一套。
 * 對象：本月 events 裡出現過的所有 emp_id，含已停用／離職——他們漏核的日子一樣影響薪資。
 * 姓名一律從 roster 對（不論 active），對不到就用 emp_id 頂替。
 */
function handleMgrPendingApprovals(body) {
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  if (!mgrSheet) return { ok: false, error: 'managers_sheet_missing' };
  if (!findManagerByKey(readSheetAsObjects(mgrSheet).rows, body.mgr_key)) return { ok: false, error: 'unauthorized' };

  const ym = currentYmTaipei();
  const today = todayTaipeiStr();
  const rosterRows = readSheetAsObjects(ss.getSheetByName('roster')).rows;
  // events.ts 若被 Sheets 轉成 Date 物件要先 normCellTs 正規化（勿自己重寫日期正規化，沿用既有 normCellTs）
  const eventRows = readSheetAsObjects(ss.getSheetByName('events')).rows.map(function (e) { e.ts = normCellTs(e.ts); return e; });
  const approvedSheet = ss.getSheetByName('approved');
  const approvedRows = approvedSheet ? readSheetAsObjects(approvedSheet).rows : [];
  const approvedMap = buildLatestApprovedMap(approvedRows);

  // 本月 events 出現過的所有 emp_id（含停用／離職；不用 roster 的 active 名單，避免漏掉離職者）
  const empIds = {};
  eventRows.forEach(function (e) {
    if (tsDateStr(e.ts).slice(0, 7) === ym) empIds[String(e.emp_id)] = true;
  });

  const items = [];
  Object.keys(empIds).forEach(function (empId) {
    const roster = findRosterByEmpId(rosterRows, empId);
    const name = roster ? String(roster.name) : empId;
    monthPendingApprovalDates(eventRows, approvedMap, empId, ym, today).forEach(function (d) {
      items.push({ date: d, emp_id: empId, name: name });
    });
  });

  items.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  });

  return { ok: true, ym: ym, today: today, items: items };
}

/**
 * API：{action:'mgr_device_decision', mgr_key, emp_id, device_id, approve} → 核准/拒絕裝置。
 * 直接轉呼叫 applyDeviceDecision（含「核准只解裝置這關、超出範圍的卡仍不入帳」的分流，
 * 以及 2026-08-03 的「沒有待核准事件就不改綁」防呆），不重寫決策邏輯。
 */
function handleMgrDeviceDecision(body) {
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  if (!mgrSheet) return { ok: false, error: 'managers_sheet_missing' };
  const mgr = findManagerByKey(readSheetAsObjects(mgrSheet).rows, body.mgr_key);
  if (!mgr) return { ok: false, error: 'unauthorized' };
  const actor = actingName_(body, mgr);
  if (actor === null) return { ok: false, error: 'bad_acting_name', message: '核定人姓名格式不對' };
  const result = applyDeviceDecision(body.emp_id, body.device_id, !!body.approve);
  if (result.ok) result.manager_name = actor;
  return result;
}

/* ============================================================
 * 值班主管核定 — API（2026-07-13 新增）
 * 依賴的純函式（dayPunchSegments/computeApprovalStatus/buildLatestApprovedMap/
 * hmToMs/addDaysStr）定義在下方「出勤月表 — 純函式區」，因 function 宣告會 hoist，
 * 這裡可直接呼叫。
 * ============================================================ */

function findManagerByKey(rows, key) {
  if (!String(key == null ? '' : key).trim()) return undefined;   // 空白金鑰不算身分（2026-11-10 資安審計）
  return rows.filter(function (r) { return String(r.key) === String(key) && String(r.active).toLowerCase() === 'true'; })[0];
}

/**
 * 實際操作人（2026-10-18，營運系統改個人帳號）：寫進「核定人／審核人／建立者／移除者」欄的名字。
 * 只有 managers 列 allow_acting＝TRUE（營運系統代管的那把主管鑰匙）才採用 body.acting_name；
 * 其他主管連結一律照舊回該主管名字（拿舊連結的人不能冒名）。
 * 採用時格式不合（非字串、去空白後空的、超過 40 字）回 null，呼叫端要整筆拒絕，不要默默退回主管名字。
 */
function actingName_(body, mgr) {
  const own = String((mgr && mgr.name) || '');
  if (String((mgr && mgr.allow_acting) || '').toLowerCase() !== 'true') return own;
  const v = body ? body.acting_name : undefined;
  if (v === undefined || v === null || v === '') return own;
  if (typeof v !== 'string') return null;
  const s = sheetSafeText_(v.trim());
  return s && s.length <= 40 ? s : null;
}

/** 主管輸入的文字寫進試算表前，開頭的 = + - @ 換全形（2026-11-03 對抗驗證 #2）：
 *  否則 Sheets 會把它當公式跑，例如 =IMPORTDATA(…&JOIN(",",roster!C2:C50)) 就能把名冊金鑰送到外部。
 *  同 Requests.gs reqSheetText_、handleClock 對 device_id 的處理；開頭空白也算（Sheets 會略過空白再判斷）。 */
function sheetSafeText_(v) {
  const s = String(v), m = /^(\s*)([=+\-@])/.exec(s);
  return m ? m[1] + { '=': '＝', '+': '＋', '-': '－', '@': '＠' }[m[2]] + s.slice(m[0].length) : s;
}

/** 'HH:mm-HH:mm,HH:mm-HH:mm' → [{start,end}] */
function parsePeriodsStr(s) {
  if (!s) return [];
  return String(s).split(',').filter(function (x) { return x; }).map(function (part) {
    const kv = part.split('-');
    return { start: kv[0], end: kv[1] };
  });
}


/**
 * API：{action:'set_shifts', admin_key, shifts:[{emp_id?|name?, shift_in, shift_out}]}
 * → 批次設定名冊的預設上下班時間（值班核定頁會據此預填時段）。
 * 認 emp_id 優先，沒給就用 name 比對。時間留空＝清掉該人的個人設定（改用全店預設）。
 * ⚠ 只寫 shift_in／shift_out 兩欄，不動 key／device_id／active——避免誤改綁定或把人停用。
 */
function handleSetShifts(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  if (!Array.isArray(body.shifts)) return { ok: false, error: 'shifts_required' };
  const ss = getSS();
  const rosterSheet = ss.getSheetByName('roster');
  if (!rosterSheet) return { ok: false, error: 'no_roster' };
  /* ⚠ 舊試算表的 roster 只有 6 欄（emp_id…active），沒有 shift_in／shift_out。
     原本的檢查看的是程式常數 ROSTER_HEADERS（一定有那兩欄），所以檢查永遠通過、
     值就被寫進「沒有表頭的欄位」——readSheetAsObjects 依表頭取值，於是永遠讀不回來，
     而且不會報錯（2026-08-26 實際踩到：總部一位同仁寫進去回查是 undefined，
     光復也缺這兩欄、預填班別功能等於從沒生效過）。這裡照 handleClock 對 events 的做法就地自癒。*/
  const rosterRead = readSheetAsObjects(rosterSheet);
  if (rosterRead.headers.indexOf('shift_in') === -1 || rosterRead.headers.indexOf('shift_out') === -1) {
    rosterSheet.getRange(1, 1, 1, ROSTER_HEADERS.length).setValues([ROSTER_HEADERS]);
  }
  const rows = readSheetAsObjects(rosterSheet).rows;   // 補完表頭再讀，欄位才對得上
  const ci = ROSTER_HEADERS.indexOf('shift_in') + 1;
  const co = ROSTER_HEADERS.indexOf('shift_out') + 1;
  if (ci <= 0 || co <= 0) return { ok: false, error: 'no_shift_columns', message: '名冊還沒有 shift_in／shift_out 欄，請先跑 setup()' };

  const done = [], missed = [];
  body.shifts.forEach(function (x) {
    // 員編只收文字或數字（2026-11-16）；沒帶員編（用姓名對）照舊
    if (!x || (x.emp_id != null && (typeof x.emp_id !== 'string' && typeof x.emp_id !== 'number'))) { missed.push(''); return; }
    const wantId = String(x.emp_id || '').trim();
    const wantNm = String(x.name || '').trim();
    const hit = rows.filter(function (r) {
      return wantId ? String(r.emp_id) === wantId : String(r.name).trim() === wantNm;
    })[0];
    if (!hit) { missed.push(wantId || wantNm); return; }
    const si = normShiftTime(x.shift_in), so = normShiftTime(x.shift_out);
    // 兩欄一起寫。給了值卻正規化失敗（打錯格式）就當成清空，不會寫進髒資料。
    // 每格先鎖文字再寫（2026-11-04 仿試算表測試）：原本整欄最後才鎖，第一次寫入的 11:00 已被轉成時間，核定頁預填空白
    const cIn = rosterSheet.getRange(hit.__rowIndex, ci), cOut = rosterSheet.getRange(hit.__rowIndex, co);
    cIn.setNumberFormat('@'); cIn.setValue(si);
    cOut.setNumberFormat('@'); cOut.setValue(so);
    done.push({ emp_id: String(hit.emp_id), name: String(hit.name), shift_in: si, shift_out: so });
  });
  // 時間欄鎖成文字，否則 Sheets 會把 11:00 轉成時間物件（讀回來是 Date）
  rosterSheet.getRange(2, ci, Math.max(1, rosterSheet.getLastRow() - 1), 2).setNumberFormat('@');
  return { ok: true, updated: done.length, shifts: done, not_found: missed };
}
/** 依現有名冊推下一個員工編號：抓出「英數前綴＋數字」形式最常見的那種，取最大值 +1，
 *  並維持原本的位數（E09→E10、CF13→CF14、HQ-01→HQ-02）。名冊全空時用 CONFIG.EMP_PREFIX。 */
function nextEmpId(rosterRows) {
  const pat = {};
  rosterRows.forEach(function (r) {
    const m = String(r.emp_id || '').match(/^(.*?)(\d+)$/);
    if (!m) return;
    const k = m[1] + '|' + m[2].length;
    if (!pat[k]) pat[k] = { prefix: m[1], width: m[2].length, max: 0, n: 0 };
    pat[k].max = Math.max(pat[k].max, parseInt(m[2], 10));
    pat[k].n += 1;
  });
  const keys = Object.keys(pat);
  if (!keys.length) {
    const pfx = String(CONFIG.EMP_PREFIX || 'E');
    return pfx + '01';
  }
  keys.sort(function (a, b) { return pat[b].n - pat[a].n; });   // 用最多人採用的那種格式
  const p = pat[keys[0]];
  let num = String(p.max + 1);
  while (num.length < p.width) num = '0' + num;
  return p.prefix + num;
}

/**
 * API：{action:'mgr_add_employee', mgr_key, name} → 值班主管自助新增同仁，回傳專屬打卡連結。
 *
 * 設計取捨（Eason 2026-08-23 定案）：**不做事前核准，改用事後看得見**。
 *  - 新增後立刻可打卡、立刻計薪，主管不必等 Eason，Eason 也不會變成瓶頸。
 *  - 代價由三件事承擔：①名冊記 created_at／created_by ②每日指揮台隔天通知
 *    ③薪酬系統標「本月新增」。異常才需要處理，正常招募完全不用介入。
 * 兩條硬性限制：
 *  - 不能新增與自己同名的人（防自建自用）。
 *  - 不能與現有在職同仁同名——薪酬的請假與工時是**用姓名**對應的，同名會直接算錯錢。
 */
/**
 * 新增同仁加鎖（2026-10-12，營運系統 Codex 審查）：兩台同時新增時，取號（nextEmpId）與寫入要在同一把鎖裡，
 * 否則兩邊都讀到同一份名冊、拿到同一個員工編號。鎖等不到回 busy，請稍後再按。
 */
function handleMgrAddEmployee(body) {
  const lock = LockService.getScriptLock();
  try { lock.waitLock(15000); } catch (e) { return { ok: false, error: 'busy', message: '有人同時在新增同仁，請稍等幾秒再按一次' }; }
  try {
    const r = handleMgrAddEmployeeUnlocked_(body);
    SpreadsheetApp.flush();
    return r;
  } finally { lock.releaseLock(); }
}

function handleMgrAddEmployeeUnlocked_(body) {
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  if (!mgrSheet) return { ok: false, error: 'no_managers' };
  const mgr = findManagerByKey(readSheetAsObjects(mgrSheet).rows, body.mgr_key);
  if (!mgr) return { ok: false, error: 'unauthorized' };
  const actor = actingName_(body, mgr);
  if (actor === null) return { ok: false, error: 'bad_acting_name', message: '核定人姓名格式不對' };

  const name = sheetSafeText_(String(body.name || '').trim());
  if (!name) return { ok: false, error: 'name_required', message: '請輸入同仁姓名' };
  if (name.length > 20) return { ok: false, error: 'name_too_long', message: '姓名過長' };
  if (name === String(mgr.name).trim()) {
    return { ok: false, error: 'self_add', message: '不能新增與自己同名的同仁' };
  }

  const rosterSheet = ss.getSheetByName('roster');
  if (!rosterSheet) return { ok: false, error: 'no_roster' };
  const rows = readSheetAsObjects(rosterSheet).rows;
  // 2026-11-11（B27）：去掉全部空白再比（LINE 綁定比對姓名就是這樣比的）。只去頭尾的話「測 試一」新增得進去，
  // 之後兩位在 LINE 綁定時都會被當成同名而綁不了。
  const nameKey = name.replace(/\s/g, '');
  const dup = rows.filter(function (r) {
    return String(r.name).replace(/\s/g, '') === nameKey && String(r.active).toLowerCase() === 'true';
  })[0];
  if (dup) {
    return { ok: false, error: 'duplicate_name',
             message: '名冊已經有在職的「' + name + '」（編號 ' + dup.emp_id + '）。'
                    + '薪資是用姓名對應請假與工時，同名會算錯——如果真的是不同人，請改用可區分的名字。' };
  }

  const empId = nextEmpId(rows);
  const key = genKey();
  const now = nowTaipeiIso();
  // 依 ROSTER_HEADERS 順序組列，避免日後欄位增減時錯位
  const row = ROSTER_HEADERS.map(function (h) {
    return h === 'emp_id' ? empId : h === 'name' ? name : h === 'key' ? key
         : h === 'active' ? true : h === 'created_at' ? now
         : h === 'created_by' ? actor : '';
  });
  rosterLockTextCols_(rosterSheet);   // 工號、金鑰欄鎖文字（2026-11-04）
  rosterSheet.appendRow(row);
  // created_at 是純日期時間字串，鎖文字避免被轉成日期物件
  const ci = ROSTER_HEADERS.indexOf('created_at') + 1;
  rosterSheet.getRange(rosterSheet.getLastRow(), ci).setNumberFormat('@').setValue(now);
  return { ok: true, emp_id: empId, name: name, key: key, created_by: actor, created_at: now };
}

/**
 * 依「試算表實際表頭」寫名冊某一格。
 * ⚠ 不可用 ROSTER_HEADERS.indexOf 當欄號——新欄位是補在表最右邊的，
 *   實際順序不一定等於常數順序（既有三家店的表都是先建好才加欄位）。
 */
function setRosterCell(sheet, rowIndex, header, value, asText) {
  const head = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0].map(String);
  const c = head.indexOf(header) + 1;
  if (!c) return false;
  const cell = sheet.getRange(rowIndex, c);
  if (asText) cell.setNumberFormat('@');
  cell.setValue(value);
  return true;
}

/** 名冊缺哪個 ROSTER_HEADERS 欄位就補到最右邊（冪等）。三家店不必手動改表頭。 */
/** 名冊的 emp_id、key 兩欄整欄鎖成文字（依實際表頭找欄）：純數字工號／金鑰（'0007'、'00123'）才不會被 Sheets 轉成數字、吃掉前導零。
 *  只影響之後寫入或手打的格子；已經被轉成數字的舊格要人工改回。失敗不擋呼叫端。 */
function rosterLockTextCols_(sheet) {
  try {
    const head = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0].map(String);
    ['emp_id', 'key'].forEach(function (h) {
      const c = head.indexOf(h);
      if (c >= 0) sheet.getRange(1, c + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
    });
  } catch (e) { /* 鎖不上照常寫，只是回到原本行為 */ }
}

/* events／approved 的 emp_id 欄（第 2 欄）鎖文字（2026-11-04 夜間 QA #3）：純數字工號（'0007'）寫進去會被試算表轉成數字 7，
   之後本月合計、mgr_day 都對不上這個人。每次寫入都設格式太貴 → 每張表每 6 小時只設一次（快取記號＋本次執行記憶）。
   系統自己開的工號都帶英文字頭（E01／CF01），這條只防人手在名冊打純數字工號。 */
var EMPID_TEXT_DONE_ = {};
function empIdColText_(sheet) {
  try {
    const k = 'eidtxt:' + sheet.getSheetId();
    if (EMPID_TEXT_DONE_[k]) return;
    EMPID_TEXT_DONE_[k] = true;
    const cache = CacheService.getScriptCache();
    if (cache.get(k)) return;
    sheet.getRange(1, 2, sheet.getMaxRows(), 1).setNumberFormat('@');
    cache.put(k, '1', 21600);
  } catch (e) { /* 鎖不上照常寫，只是回到原本行為 */ }
}

function ensureRosterHeaders(sheet) {
  const head = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0].map(String);
  ROSTER_HEADERS.forEach(function (h) {
    if (head.indexOf(h) === -1) { sheet.getRange(1, head.length + 1).setValue(h); head.push(h); }
  });
}

/**
 * API：{action:'mgr_roster', mgr_key} → 名冊清單，給主管頁的「同仁異動」用。
 * 刻意不回 key 與 device_id：主管頁只需要姓名與在職狀態，金鑰沒有理由在這條路徑上流動。
 */
function handleMgrRoster(body) {
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  if (!mgrSheet) return { ok: false, error: 'no_managers' };
  const mgr = findManagerByKey(readSheetAsObjects(mgrSheet).rows, body.mgr_key);
  if (!mgr) return { ok: false, error: 'unauthorized' };
  const rosterSheet = ss.getSheetByName('roster');
  if (!rosterSheet) return { ok: false, error: 'no_roster' };
  const roster = readSheetAsObjects(rosterSheet).rows.map(function (r) {
    return { emp_id: String(r.emp_id), name: String(r.name),
             active: String(r.active).toLowerCase() === 'true',
             created_by: String(r.created_by || ''),
             removed_at: String(normCellTs(r.removed_at) || ''),
             removed_by: String(r.removed_by || '') };
  });
  return { ok: true, roster: roster, manager_name: String(mgr.name || ''), add_redirect: staffMasterAddRedirect_() };
}

/**
 * API：{action:'mgr_set_active', mgr_key, emp_id, active} → 值班主管把同仁設為離職／恢復在職。
 *
 * 「刪除同仁」在這個系統一律是**停用、不是真刪**：打卡事件、核定紀錄、薪資的請假與工時
 * 都是用 emp_id／姓名對應的，真的移除名冊列會讓歷史紀錄對不到人。停用後該員打不了卡、
 * 不再出現在核定清單，但當天若已有打卡，mgr_day 仍會把他補進清單（見該函式的 firstTs 補位），
 * 所以離職當天的工時照樣核定得到。
 *
 * 留痕 removed_at／removed_by，與 created_at／created_by 同一套精神
 * （Eason 2026-08-22 定調：不做事前核准，改用事後看得見）。
 */
function handleMgrSetActive(body) {
  // 夜間 QA 低-5：整支包 script lock（讀名冊→檢查→寫入不可交錯；比照 svc_set_active）
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy', message: '另一個名冊動作進行中，請稍後再試' };
  try {
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  if (!mgrSheet) return { ok: false, error: 'no_managers' };
  const mgr = findManagerByKey(readSheetAsObjects(mgrSheet).rows, body.mgr_key);
  if (!mgr) return { ok: false, error: 'unauthorized' };
  const actor = actingName_(body, mgr);
  if (actor === null) return { ok: false, error: 'bad_acting_name', message: '核定人姓名格式不對' };

  const rosterSheet = ss.getSheetByName('roster');
  if (!rosterSheet) return { ok: false, error: 'no_roster' };
  ensureRosterHeaders(rosterSheet);

  const empId = (typeof body.emp_id === 'string' || typeof body.emp_id === 'number') ? String(body.emp_id || '').trim() : '';   // 員編只收文字或數字（2026-11-16）
  if (!empId) return { ok: false, error: 'emp_id_required', message: '請先選擇同仁' };
  const rows = readSheetAsObjects(rosterSheet).rows;
  const row = findRosterByEmpId(rows, empId);
  if (!row) return { ok: false, error: 'not_found', message: '名冊裡找不到這位同仁' };

  const active = body.active === true || String(body.active).toLowerCase() === 'true';
  const wasActive = String(row.active).toLowerCase() === 'true';
  const name = String(row.name).trim();

  // 不能把自己設為離職（與 mgr_add_employee 的「不能新增與自己同名」同一道防線）
  if (!active && name === String(mgr.name).trim()) {
    return { ok: false, error: 'self_remove', message: '不能把自己設為離職' };
  }
  if (active === wasActive) {
    return { ok: true, unchanged: true, emp_id: empId, name: name, active: active };
  }
  // 恢復在職要擋同名：薪資用姓名對應請假與工時，兩位同名同時在職會直接算錯錢
  if (active) {
    const dup = rows.filter(function (r) {
      return String(r.emp_id) !== empId && String(r.name).replace(/\s/g, '') === String(name).replace(/\s/g, '')   // 去掉全部空白再比（同新增，B27）
          && String(r.active).toLowerCase() === 'true';
    })[0];
    if (dup) {
      return { ok: false, error: 'duplicate_name',
               message: '名冊已經有在職的「' + name + '」（編號 ' + dup.emp_id + '），'
                      + '不能同時有兩位同名在職。' };
    }
  }

  // 夜間 QA 低-5：恢復在職前，這列的 LINE 若已被另一個在職列使用 → 兩個在職列同一 LINE，liffRosterByLine_ 會 line_identity_conflict、本人打不了卡
  const uid = String(row.line_user_id || '').trim();
  if (active && uid) {
    const lineDup = rows.filter(function (r) {
      return String(r.emp_id) !== empId && String(r.line_user_id || '').trim() === uid
          && String(r.active).toLowerCase() === 'true';
    })[0];
    if (lineDup) return { ok: false, error: 'line_identity_conflict', message: '這位同仁的 LINE 已綁在另一個在職帳號，請先解除其中一個綁定' };
  }
  const xb = active && typeof reactXbrandCheck_ === 'function' ? reactXbrandCheck_(empId, uid) : null;   // F10：恢復在職擋跨品牌（一致性檢查保證九店都有這支）
  if (xb && xb.block) return { ok: false, error: 'cross_brand', message: xb.block };

  const now = nowTaipeiIso();
  setRosterCell(rosterSheet, row.__rowIndex, 'active', active);
  // removed_at 是純日期時間字串，鎖文字避免被 Sheets 轉成日期物件（同 created_at）
  setRosterCell(rosterSheet, row.__rowIndex, 'removed_at', active ? '' : now, true);
  setRosterCell(rosterSheet, row.__rowIndex, 'removed_by', active ? '' : actor);
  if (typeof lineHubForget_ === 'function' && uid) lineHubForget_(uid);   // 夜間 QA 低-7：LINE 小幫手的「綁了哪幾家」快取要重查
  const okRes = { ok: true, emp_id: empId, name: name, active: active,
           removed_at: active ? '' : now, removed_by: active ? '' : actor };
  if (xb && xb.warn) okRes.warn = xb.warn;
  return okRes;
  } finally { lock.releaseLock(); }
}

/* ══════════════════════════════════════════════════════════════
   店內公告（2026-08-28 新增）
   值班主管在核定頁發布 → 同仁打卡頁最上方輪播。
   分頁不存在時一律當作「沒有公告」，不報錯——三家店的舊試算表
   在部署當下都還沒有 notices 分頁，whoami 必須照常運作。
   ══════════════════════════════════════════════════════════════ */

/** notices 缺哪個欄位就補到最右邊（冪等）。同 ensureRosterHeaders 的精神。 */
function ensureNoticeHeaders(sheet) {
  const head = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0].map(String);
  NOTICE_HEADERS.forEach(function (h) {
    if (head.indexOf(h) === -1) { sheet.getRange(1, head.length + 1).setValue(h); head.push(h); }
  });
}

/** 取得 notices 分頁；create 為真時找不到就自建（免得每加一家店都要記得跑 setup）。 */
function noticeSheet(ss, create) {
  let sheet = ss.getSheetByName('notices');
  if (!sheet && create) {
    sheet = ss.insertSheet('notices');
    sheet.getRange(1, 1, 1, NOTICE_HEADERS.length).setValues([NOTICE_HEADERS]);
  }
  if (sheet) ensureNoticeHeaders(sheet);
  // 公告內容欄鎖文字（2026-11-04 仿試算表測試）：'0800' 這種內容原本會被轉成數字 800
  if (sheet && create) { try { sheet.getRange(1, NOTICE_HEADERS.indexOf('text') + 1, sheet.getMaxRows(), 1).setNumberFormat('@'); } catch (e) {} }
  return sheet;
}

/**
 * 同仁端要顯示的公告：啟用中、未過下架日，新的排前面，最多 NOTICE_MAX_SHOW 則。
 * ⚠ ends_on／created_at 從儲存格讀回可能是 Date 物件，一律過 normCellDate／normCellTs，
 *   不可直接 String()（同 2026-07-15 核定日期比對那個坑）。
 */
function activeNotices(ss, today) {
  const sheet = ss.getSheetByName('notices');
  if (!sheet) return [];
  const t = String(today || todayTaipeiStr());
  return readSheetAsObjects(sheet).rows
    .filter(function (r) {
      if (String(r.active).toLowerCase() !== 'true') return false;
      const end = normCellDate(r.ends_on);
      // yyyy-MM-dd 是等寬格式，字串比較就等於日期比較。留空＝不下架。
      return !end || end >= t;
    })
    .map(function (r) {
      return { id: String(r.id), text: String(r.text || '').trim(),
               created_at: normCellTs(r.created_at) };
    })
    .filter(function (n) { return !!n.text; })
    .sort(function (a, b) { return a.created_at < b.created_at ? 1 : (a.created_at > b.created_at ? -1 : 0); })
    .slice(0, NOTICE_MAX_SHOW)
    .map(function (n) { return { id: n.id, text: n.text }; });
}

/** 送出來的下架日：允許空字串，否則必須是 yyyy-MM-dd。回 null 代表格式不合。 */
function normNoticeEndsOn(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/** 主管金鑰驗證：三支公告 API 共用，回 {ok:false} 或 {ok:true, ss, mgr}。 */
function noticeAuth(body) {
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  if (!mgrSheet) return { ok: false, res: { ok: false, error: 'no_managers' } };
  const mgr = findManagerByKey(readSheetAsObjects(mgrSheet).rows, body.mgr_key);
  if (!mgr) return { ok: false, res: { ok: false, error: 'unauthorized' } };
  return { ok: true, ss: ss, mgr: mgr };
}

/**
 * API：{action:'mgr_notices', mgr_key} → 全部公告（含已停用與已過期），給主管頁管理用。
 * 與 activeNotices 不同：這裡不過濾、不截斷，主管要看得到自己發過什麼。
 */
function handleMgrNotices(body) {
  const auth = noticeAuth(body);
  if (!auth.ok) return auth.res;

  const sheet = auth.ss.getSheetByName('notices');
  if (!sheet) return { ok: true, notices: [], max_len: NOTICE_MAX_LEN, max_show: NOTICE_MAX_SHOW };

  const today = todayTaipeiStr();
  const notices = readSheetAsObjects(sheet).rows.map(function (r) {
    const end = normCellDate(r.ends_on);
    const on = String(r.active).toLowerCase() === 'true';
    return {
      id: String(r.id),
      text: String(r.text || '').trim(),
      active: on,
      ends_on: end,
      expired: !!end && end < today,
      created_at: normCellTs(r.created_at),
      created_by: String(r.created_by || ''),
    };
  }).filter(function (n) { return !!n.id; });

  notices.sort(function (a, b) { return a.created_at < b.created_at ? 1 : (a.created_at > b.created_at ? -1 : 0); });
  return { ok: true, notices: notices, max_len: NOTICE_MAX_LEN, max_show: NOTICE_MAX_SHOW };
}

/** API：{action:'mgr_add_notice', mgr_key, text, ends_on?} → 發布一則公告。 */
function handleMgrAddNotice(body) {
  const auth = noticeAuth(body);
  if (!auth.ok) return auth.res;
  const actor = actingName_(body, auth.mgr);
  if (actor === null) return { ok: false, error: 'bad_acting_name', message: '核定人姓名格式不對' };

  const text = sheetSafeText_(String(body.text == null ? '' : body.text).trim());
  if (!text) return { ok: false, error: 'text_required', message: '請先輸入公告內容' };
  if (text.length > NOTICE_MAX_LEN) {
    return { ok: false, error: 'text_too_long',
             message: '公告最多 ' + NOTICE_MAX_LEN + ' 個字（目前 ' + text.length + ' 個字）' };
  }
  const endsOn = normNoticeEndsOn(body.ends_on);
  if (endsOn === null) return { ok: false, error: 'bad_ends_on', message: '下架日期格式不對' };
  const today = todayTaipeiStr();
  if (endsOn && endsOn < today) {
    return { ok: false, error: 'ends_on_past', message: '下架日期已經過了，這則公告發出來不會顯示' };
  }

  const sheet = noticeSheet(auth.ss, true);
  const id = 'N' + Date.now();
  const createdAt = nowTaipeiIso();
  // appendRow 依 NOTICE_HEADERS 的順序；表頭自癒已在 noticeSheet 做過。
  sheet.appendRow([id, text, true, endsOn, createdAt, actor]);

  return { ok: true, id: id, text: text, ends_on: endsOn,
           created_at: createdAt, created_by: actor };
}

/**
 * API：{action:'mgr_set_notice_active', mgr_key, id, active} → 下架／重新啟用一則公告。
 * 刻意不做真刪除：發過什麼、誰發的要留得住（同 mgr_set_active 的處理）。
 */
function handleMgrSetNoticeActive(body) {
  const auth = noticeAuth(body);
  if (!auth.ok) return auth.res;

  const sheet = auth.ss.getSheetByName('notices');
  if (!sheet) return { ok: false, error: 'not_found', message: '找不到這則公告' };
  ensureNoticeHeaders(sheet);

  const id = String(body.id || '').trim();
  if (!id) return { ok: false, error: 'id_required' };
  const row = readSheetAsObjects(sheet).rows.filter(function (r) { return String(r.id) === id; })[0];
  if (!row) return { ok: false, error: 'not_found', message: '找不到這則公告' };

  const active = body.active === true || String(body.active).toLowerCase() === 'true';
  // setRosterCell 是依「實際表頭」定位的泛用寫格函式（名字沿用歷史），
  // 不可改用 NOTICE_HEADERS.indexOf——實際欄序未必等於常數順序。
  setRosterCell(sheet, row.__rowIndex, 'active', active);
  return { ok: true, id: id, active: active };
}

/**
 * API：{action:'recent_hires', admin_key, days?} → 最近 N 天由主管新增的同仁（預設 7 天）。
 * 給每日指揮台拉來做「今天新增了誰」的通知用；唯讀。
 */
function handleRecentHires(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const days = Number(body.days) > 0 ? Number(body.days) : 7;
  const ss = getSS();
  const rosterSheet = ss.getSheetByName('roster');
  if (!rosterSheet) return { ok: true, hires: [] };
  // 2026-11-11（B22）：用時間點比，不比字串。原本拿世界標準時間的字串（…Z）和名冊上台北時間的字串（…+08:00）比大小，多算 8 小時。
  const cutoffMs = Date.now() - days * 86400000;
  const hires = readSheetAsObjects(rosterSheet).rows.filter(function (r) {
    const c = normCellTs(r.created_at);
    const t = c ? Date.parse(String(c)) : NaN;
    return c && !isNaN(t) && t >= cutoffMs;
  }).map(function (r) {
    return { emp_id: String(r.emp_id), name: String(r.name),
             created_at: String(normCellTs(r.created_at)), created_by: String(r.created_by || '') };
  });
  return { ok: true, days: days, hires: hires };
}

/**
 * API：{action:'mgr_day', mgr_key, date?}（date 缺省＝今天，Asia/Taipei）
 * → 回傳「roster 全部 active 同仁」（2026-07-13 Eason 實測回饋改版：當天沒打卡的也要出現，
 *   整天忘刷卡的人才核得到——segments 空陣列、reference=null，主管照樣可輸入時段核定）：
 *   有打卡的照舊顯示打卡段（沿用 pairShifts，未配對顯示？）＋參考時數、既有核定紀錄（最新一筆）。
 *   reference 忘刷卡整天也回 null（A3，與月表／my_recent 同一規則，不是沒打卡才 null）。
 *   attempts＝該日該員工 status!=='ok' 的事件筆數（A4，rejected 開頭或 pending 都算，主管頁揭露透明度）。
 *   排序：有打卡的在前（依當日第一筆打卡時間），沒打卡的在後（依名冊順序）。
 *   名冊外（或已離職）但當天有事件的 emp_id 補在最後，防禦用。
 *   名冊外（或已離職）、當天沒打卡但有核定紀錄（approved 分頁）的 emp_id 再補在最後（2026-11-22）。
 */
/** 7A 自動加入的人（LineHub.gs → 管理系統同步員 svc_add）在名冊的 created_by（與同步員的 SUPPORT_CREATED_BY 同字串） */
const FIRST_SUPPORT_CREATED_BY = 'LINE 自動（首次支援）';

/** 值班核定頁「新增同仁」是否改成導向管理系統：指令碼屬性 STAFF_MASTER_ADD_REDIRECT＝'1'，或 CONFIG 同名欄位＝'1'。未設＝false（完全照舊）。 */
function staffMasterAddRedirect_() {
  try {
    if (String(CONFIG.STAFF_MASTER_ADD_REDIRECT || '') === '1') return true;
    return PropertiesService.getScriptProperties().getProperty('STAFF_MASTER_ADD_REDIRECT') === '1';
  } catch (e) { return false; }
}
/** leave 分頁 → { 日期: { 姓名(trim): [{type, hours}] } }（hours 空白＝''，同 mgr_day）。onlyDate 給了就只收那天。
 *  mgr_day 的 leaves 與 att_digest_data 的 leave_hours 共用這一支（不准另寫一套）。 */
function leaveByDateName_(ss, onlyDate) {
  const out = {};
  const sh = ss.getSheetByName('leave');
  if (!sh) return out;
  readSheetAsObjects(sh).rows.forEach(function (l) {
    const d = normCellDate(l['日期']);
    if (onlyDate && d !== onlyDate) return;
    const nm = String(l['姓名'] || '').trim();
    const t = String(l['假別'] || '').trim();
    if (!t) return;
    const byName = (out[d] = out[d] || {});
    (byName[nm] = byName[nm] || []).push({ type: t, hours: l['時數'] === '' || l['時數'] == null ? '' : Number(l['時數']) });
  });
  return out;
}


function handleMgrDay(body) {
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  if (!mgrSheet) return { ok: false, error: 'managers_sheet_missing' };
  const mgr = findManagerByKey(readSheetAsObjects(mgrSheet).rows, body.mgr_key);
  if (!mgr) return { ok: false, error: 'unauthorized' };

  const today = todayTaipeiStr(); // 與 date 分開：判斷「今天」的未配對上班卡是否算上班中（A3）
  const date = body.date || today;
  // 有帶日期就要是真的有這天的 'yyyy-MM-dd'（2026-11-15 驗收 C11-5）：原本 2026-13-40、abc 會一路算到丟 RangeError 變成 server_error。沒帶＝今天。
  if (typeof date !== 'string' || !isRealDateStr_(date)) return { ok: false, error: 'bad_date' };
  const rosterRows = readSheetAsObjects(ss.getSheetByName('roster')).rows;
  // events.ts 若被 Sheets 轉成 Date 物件要先 normCellTs 正規化（勿自己重寫日期正規化，沿用既有 normCellTs）
  const eventRows = readSheetAsObjects(ss.getSheetByName('events')).rows.map(function (e) { e.ts = normCellTs(e.ts); return e; });
  const approvedSheet = ss.getSheetByName('approved');
  const approvedRows = approvedSheet ? readSheetAsObjects(approvedSheet).rows : [];
  const approvedMap = buildLatestApprovedMap(approvedRows);
  // 打卡段要拿掉主管認定的重複卡；重複卡組本身用原始 events 算（重開那天才看得到原本的選項）
  const segEventRows = dropDupIgnored_(eventRows, dupIgnoreSet_(approvedMap));

  // 該日 leave 分頁的假別＋時數（姓名→[{type, hours}]）。2026-10-26 起一天可以記多種假別（一種一列）。
  // 舊欄位 leave_type／leave_hours 給只認得一種假別的呼叫端（營運系統）：取第一列。
  const leavesByName = (leaveByDateName_(ss, date)[date]) || {};

  // 該日每位員工最早一筆事件時間（有打卡者排序用；任何 status 的事件都算「有打卡」）＋
  // 未入帳嘗試次數（A4：status !== 'ok' 的事件筆數，rejected_*/pending 都算，供主管頁揭露透明度）
  const firstTs = {};
  const attemptsCount = {};
  const earlyOut = {};   // 隔天凌晨 06:00 前的成功下班卡（可能是這天跨夜班的下班卡）
  const nextDate = addDaysStr(date, 1);
  eventRows.forEach(function (e) {
    const emp = String(e.emp_id);
    const d = tsDateStr(e.ts);
    if (d === nextDate && String(e.type) === 'out' && String(e.status) === 'ok' && tsHm(e.ts) <= LONE_EARLY_OUT_HM) {
      if (!earlyOut[emp] || String(e.ts) < earlyOut[emp]) earlyOut[emp] = String(e.ts);
    }
    if (d !== date) return;
    if (!firstTs[emp] || String(e.ts) < firstTs[emp]) firstTs[emp] = String(e.ts);
    if (String(e.status) !== 'ok') attemptsCount[emp] = (attemptsCount[emp] || 0) + 1;
  });
  // 這天完全沒有卡、但隔天凌晨有一張歸到這天的孤單下班卡（晚班忘打上班卡；2026-11-10 起這張卡算前一天）：
  // 也算這天有打卡，主管頁才看得到這張卡（2026-11-11 B05；原本兩天都看不到）。歸不歸這天由 dayPunchSegments 決定。
  Object.keys(earlyOut).forEach(function (emp) {
    if (firstTs[emp]) return;
    if (dayPunchSegments(segEventRows, emp, date).segments.length) firstTs[emp] = earlyOut[emp];
  });

  // 「首次支援」標記：7A 自動加入、且從來沒有任何核定紀錄（主管核定過一次＝本店已認這個人，標記就消失）
  const everApproved = {};
  approvedRows.forEach(function (a) { everApproved[String(a.emp_id)] = true; });
  // roster 全部 active 同仁都列；名冊外但當天有事件者補最後（防禦，理論上不會發生）
  const listed = [];
  const seen = {};
  rosterRows.forEach(function (r) {
    if (String(r.active).toLowerCase() !== 'true') return;
    const emp = String(r.emp_id);
    listed.push({ emp_id: emp, name: String(r.name), rosterIdx: listed.length,
                  first_support: String(r.created_by) === FIRST_SUPPORT_CREATED_BY && !everApproved[emp] });
    seen[emp] = true;
  });
  Object.keys(firstTs).sort().forEach(function (emp) {
    if (!seen[emp]) {
      const roster = findRosterByEmpId(rosterRows, emp);
      listed.push({ emp_id: emp, name: roster ? String(roster.name) : emp, rosterIdx: listed.length });
      seen[emp] = true;
    }
  });
  // 名冊停用（離職）或名冊已沒有這個人、當天沒打卡，但那天在 approved 分頁有核定列：也補在最後，主管回頭看那天才看得到已核定的結果
  // （2026-11-22 Eason：同仁離職後，離職日以前核定過的日子不能從清單消失；例：整天請假核定 0 小時、出差核定 8 小時）。
  // 「有效核定列」＝approvedMap[date] 讀得到的列（同一人同一天取最新一筆，與下面 out.approved 同一份）；作廢申請／打回核定時那幾列已搬去
  // approved_revoked 分頁（Requests.gs reqRevokeFinal_），不在 approved 分頁，所以不會因為已作廢的核定被補進來。核定是否有效不在這裡重新判斷。
  // 姓名：名冊有這個人（含停用列）用名冊的；名冊完全沒有才用核定列上的 name。
  Object.keys(approvedMap[date] || {}).sort().forEach(function (emp) {
    if (!emp || seen[emp]) return;
    const roster = findRosterByEmpId(rosterRows, emp);
    const rec = approvedMap[date][emp];
    listed.push({ emp_id: emp, name: roster ? String(roster.name) : (String(rec.name || '').trim() || emp), rosterIdx: listed.length });
    seen[emp] = true;
  });

  // 排序：有打卡的在前（依第一筆打卡時間），沒打卡的在後（依名冊順序）
  listed.sort(function (a, b) {
    const fa = firstTs[a.emp_id];
    const fb = firstTs[b.emp_id];
    if (fa && fb) return fa < fb ? -1 : (fa > fb ? 1 : 0);
    if (fa) return -1;
    if (fb) return 1;
    return a.rosterIdx - b.rosterIdx;
  });

  /** 名冊裡的個人預設班別；空白就回全店預設。
   *  ⚠ '11:00' 這種字串會被 Sheets 自動轉成時間物件，讀回來是 Date——要正規化回 HH:mm，
   *    不然前端 <input type="time"> 收到 "Sat Dec 30 1899..." 會整個不顯示。 */
  function shiftOf(empId, col, fallback) {
    const r = findRosterByEmpId(rosterRows, empId);
    const v = r ? r[col] : '';
    return normShiftTime(v) || normShiftTime(fallback) || '';
  }
  // 曠職生效日：真的有人那天登記曠職才讀一次指令碼屬性（沒有就不讀，跟改之前一樣）
  let kzDayOn;
  function kzOnDay() { if (kzDayOn === undefined) kzDayOn = kzOn_(date); return kzDayOn; }

  const employees = listed.map(function (item) {
    const hasPunch = !!firstTs[item.emp_id];
    const punch = hasPunch ? dayPunchSegments(segEventRows, item.emp_id, date) : null;
    // 參考時數：忘刷卡整天留白，與月表／my_recent 同一規則（A3，見 dayReferenceIncomplete，禁止重寫判斷）
    const out = {
      emp_id: item.emp_id,
      name: item.name,
      segments: hasPunch ? punch.segments : [],
      reference: hasPunch ? dayReferenceHours_(punch, date, today) : null, // 沒打卡或忘刷卡整天＝參考空白
      attempts: attemptsCount[item.emp_id] || 0, // A4：未入帳嘗試次數（status!=='ok'，供主管頁透明化）
      // 名冊姓名可能帶尾端空白：leave 分頁那邊已 trim，這邊也 trim 才對得到（2026-11-04 對抗驗證）
      leaves: leavesByName[String(item.name || '').trim()] || [],
      leave_type: (leavesByName[String(item.name || '').trim()] || [])[0] ? leavesByName[String(item.name || '').trim()][0].type : '',
      leave_hours: (leavesByName[String(item.name || '').trim()] || [])[0] ? leavesByName[String(item.name || '').trim()][0].hours : '',
      // 預設上下班時間：個人（名冊 shift_in／shift_out）優先，沒填才用全店預設
      shift_in: shiftOf(item.emp_id, 'shift_in', CONFIG.DEFAULT_SHIFT_IN),
      shift_out: shiftOf(item.emp_id, 'shift_out', CONFIG.DEFAULT_SHIFT_OUT),
    };
    if (item.first_support) out.first_support = true;
    const rr = findRosterByEmpId(rosterRows, item.emp_id);
    if (rr && !String(rr.line_user_id || '').trim()) out.no_line = true;   // 沒綁 LINE（2026-11-10：考勤管理手機版 7 天內也能代開）
    if (hasPunch) {
      const dg = dupPunchGroups_(eventRows, item.emp_id, date);
      if (dg.length) out.dup_groups = dg;
    }
    const rec = (approvedMap[date] || {})[item.emp_id];
    if (rec) {
      out.approved = {
        periods: parsePeriodsStr(rec.periods),
        approved_hours: Number(rec.approved_hours) || 0,
        status_text: String(rec.status_text || ''),
        manager_name: String(rec.manager_name || ''),
        dup_ignore: dupIgnoreList_(rec.dup_ignore),
        diff_reason: String(rec.diff_reason || ''),
      };
      // 曠職（合約 v1.2 第 2-3 節，句 14 的 {日期}）：開關開、日期 ≥ 生效日、那天 leave 有「曠職」才多帶 entered_at；其他情況回應逐字不變。
      // 會進 with_ver 的版本雜湊（DutyFeed.gs dutyVerOf_ 的 ap）：只有那天有曠職登記的人版本會不同，其他人、開關關都不變。
      if (out.leaves.some(function (l) { return l && l.type === KZ_TYPE; }) && kzOnDay()) out.approved.entered_at = String(normCellTs(rec.entered_at) || '');
    }
    return out;
  });

  const res = { ok: true, date: date, employees: employees, add_redirect: staffMasterAddRedirect_() };
  // with_ver（2026-11-14，DutyFeed.gs）：Mac mini 考勤副本讀取時帶，每人多一格 ver，核定時拿來比對
  if (body.with_ver === true && typeof dutyAttachVer_ === 'function') return dutyAttachVer_(res, date);
  return res;
}

/**
 * API：{action:'mgr_approve', mgr_key, date, emp_id, periods:[{start,end}]}
 * → 驗證格式、計算核定時數與遲到早退判定，append 到 approved 分頁（只追加不覆蓋），
 *   回傳計算結果讓主管頁立即顯示。
 * 比對規則：每個輸入時段找重疊最大的打卡段；該段無任何打卡→「該段無打卡」；
 *   打卡段多於輸入段→「有多出的打卡段」；中間有間隔的兩個輸入段配到同一條打卡段
 *   →「少刷N組卡」；早到晚走不加時數、算正常（無寬限：遲到/早退各自標記分鐘數）。
 */
/**
 * 設離職之後的連帶停用（2026-11-11 Eason 定，B13）：原單位把同仁設成離職時，同一支 LINE 在其他店名冊上還在職的列一併設成離職。
 * 原本只動本店那一列，他支援過的別家店照樣開得了頁、打得了卡、送得出申請。
 * ‧只認 LINE 帳號（line_user_id）完全相同；沒綁 LINE 的人不做連帶，同名不同人不會被動到。
 * ‧各店彼此開不了別人的試算表，只有光復開得了：光復自己直接做（lineHubLeftCascade_），其他店回頭通知光復（line_hub_left）。
 *   通知不帶金鑰：光復只相信自己從那家店名冊讀到的內容（那一列真的剛被設成離職、有綁 LINE），不相信通知裡寫的。
 * ‧接在 mgr_set_active／svc_set_active 的結果後面（鎖已經放掉）：15 分鐘內才被設成離職的列才做；
 *   這段時間內重送同一個動作、或主管再按一次都會再做一次（補第一次沒成功的），更早以前就離職的不做。連帶沒成功不影響本店的離職結果，回應的 cascade 帶結果或警告。
 * ‧之後本店把人恢復在職，不會自動恢復別店（維持手動）。
 * res：設離職 handler 的回應（要有 ok、emp_id、active）。回傳同一個物件；別店真的有列被停用、或沒辦法確認時多一格 cascade：
 *   {ok:true, stopped:[{store_name, emp_id, name}], failed:[]}／{ok:false, message, stopped?, failed?}。
 */
var LEFT_CASCADE_FRESH_MS_ = 15 * 60000;   // 同光復 LINE_HUB_LEFT_FRESH_MS：15 分鐘內重送／再按一次都會補做（獨立審查補，原本 60 秒）
var LEFT_CASCADE_FAIL_MSG_ = '已設為離職。但沒辦法確認他在其他單位的打卡帳號有沒有一併停用，請通知總部檢查。';
/* F10（2026-11-13 Eason 定案）：把名冊一列「停用 → 在職」、那一列綁著 LINE → 先問光復這支 LINE 在別家有沒有另一個品牌的在職列。
 * 回 { block: 訊息 }（不准恢復）／{ warn: 訊息 }（光復連不上，照常恢復）／null（沒事）。光復自己直接查（它就是集中服務）。 */
var REACT_XBRAND_WARN_ = '沒辦法確認這位同仁在其他品牌有沒有在職（光復暫時連不上），已照常恢復在職；請確認他沒有同時在小辛辣與墨竹亭在職。';
function reactXbrandCheck_(empId, uid) {
  uid = String(uid || '').trim();
  if (!uid) return null;
  try {
    var j;
    if (typeof lineHubReactXbrand_ === 'function') {
      j = lineHubReactXbrand_(lineHubStores_().filter(function (s) { return s.code === ''; })[0], uid);
    } else {
      var api = CONFIG.PAYROLL_API || (typeof REQ_HUB_API_DEFAULT_ !== 'undefined' ? REQ_HUB_API_DEFAULT_ : '');
      if (!api) return { warn: REACT_XBRAND_WARN_ };
      var resp = UrlFetchApp.fetch(api, { method: 'post', contentType: 'text/plain', muteHttpExceptions: true, followRedirects: true,
        payload: JSON.stringify({ action: 'line_hub_react_check', emp_id: String(empId), uid: uid }) });
      j = JSON.parse(resp.getContentText());
    }
    if (j && j.ok === true && j.cross === true) {
      return { block: '這位同仁的 LINE 綁在' + String(j.brand || '另一個品牌') + '的門市，不能在「' + String(j.store_name || '這家店') + '」恢復在職（小辛辣與墨竹亭不能互相支援打卡）；要轉品牌請先把原品牌那邊設離職。' };
    }
    if (j && j.ok === true) return null;
    return { warn: REACT_XBRAND_WARN_ };
  } catch (e) {
    return { warn: REACT_XBRAND_WARN_ };
  }
}

function leftCascadeAfter_(res) {
  // 重送或再按一次（unchanged）也照樣做：第一次光復連不上時，15 分鐘內重來就能補上；已經停用過的別店列不會重複動（獨立審查補）
  if (!res || res.ok !== true || res.active !== false) return res;
  leftCascadeRun_(res);
  // 別的單位沒有東西要停用、也沒有失敗＝沒事可講，回應維持原樣（管理系統的 svc_set_active 合約是 {ok, emp_id, active}）
  if (res.cascade && res.cascade.ok === true && !(res.cascade.stopped || []).length) delete res.cascade;
  return res;
}
function leftCascadeRun_(res) {
  try {
    var sh = getSS().getSheetByName('roster');
    var row = sh ? findRosterByEmpId(readSheetAsObjects(sh).rows, String(res.emp_id)) : null;
    if (!row || String(row.active).toLowerCase() === 'true') return res;
    var uid = String(row.line_user_id || '').trim();
    if (!uid) return res;
    // 支援列（管理系統自動加入時寫了 src_store）收掉＝只是不再來這家支援，不可以反過來停用原單位與其他店（獨立審查補）
    if (String(row.src_store || '').trim()) return res;
    var at = String(normCellTs(row.removed_at) || ''), t = new Date(at).getTime();
    if (!isFinite(t) || Math.abs(Date.now() - t) > LEFT_CASCADE_FRESH_MS_) return res;
    var by = String(row.removed_by || '');
    if (typeof lineHubLeftCascade_ === 'function') {   // 光復：自己就是集中服務，直接做
      res.cascade = lineHubLeftCascade_(lineHubStores_().filter(function (s) { return s.code === ''; })[0], String(res.emp_id), uid, by);
      return res;
    }
    var api = CONFIG.PAYROLL_API || (typeof REQ_HUB_API_DEFAULT_ !== 'undefined' ? REQ_HUB_API_DEFAULT_ : '');
    if (!api) { res.cascade = { ok: false, message: LEFT_CASCADE_FAIL_MSG_ }; return res; }
    SpreadsheetApp.flush();   // 光復要從本店名冊讀到「已離職」才會動手，先讓寫入落地
    var resp = UrlFetchApp.fetch(api, { method: 'post', contentType: 'text/plain', muteHttpExceptions: true, followRedirects: true,
      payload: JSON.stringify({ action: 'line_hub_left', emp_id: String(res.emp_id), removed_at: at }) });
    var j = JSON.parse(resp.getContentText());
    if (j && Array.isArray(j.stopped) && Array.isArray(j.failed)) {
      res.cascade = { ok: j.ok === true, stopped: j.stopped, failed: j.failed };
      if (j.ok !== true) res.cascade.message = String(j.message || LEFT_CASCADE_FAIL_MSG_);
    } else res.cascade = { ok: false, message: LEFT_CASCADE_FAIL_MSG_ };
  } catch (e) {
    res.cascade = { ok: false, message: LEFT_CASCADE_FAIL_MSG_ };
  }
  return res;
}

/** 白名單外的假別 → 向薪酬假別表（payroll_leave_type，資料驅動的正本）即時確認（2026-08-23）。
 *  背景：LEAVE_TYPES 是寫死的送出白名單，但核定頁的下拉已改為資料驅動——只在表上加新假別、
 *  忘了同步三家店後端的白名單，主管選了就被擋成 bad_leave_type。改為白名單外自動查表放行。
 *  查不到／連不上＝照舊擋下（防呆不放水）；白名單內的常用假別完全不走這段，零額外延遲。 */
function leaveTypeAllowedByPayroll(leaveType, mgrKey, checkOnly) {
  // 曠職（2026-11-26）：開關開著時不當一般假別放行（一般核定、主管代開都選不到；只能由「認定曠職」那條路產生）。開關關＝照舊查表
  if (String(leaveType == null ? '' : leaveType).trim() === KZ_TYPE && kzFrom_()) return false;
  // 薪資模組掛在同一個專案（光復）→ 直接查函式，不用打網路
  try {
    if (typeof payLeaveTypes === 'function') {
      return payLeaveTypes(CONFIG.PAYROLL_STORE || '').some(function (t) {
        return String(t.name).trim() === leaveType;
      });
    }
  } catch (err) { /* 掉到下面的跨後端路徑 */ }
  // 央廚／總部 → 打薪酬後端（帶主管金鑰，薪酬端會反查該店 managers 分頁驗身分）
  if (!CONFIG.PAYROLL_API) return false;
  // 「允許」的答案暫存（2026-12-13 起 10 分鐘；2026-12-14 起「只檢查」可吃 40 分鐘）：薪酬端這一問每次 12–18 秒，背景預檢每輪都問一次（補休等白名單外的假別）。
  // 只暫存「允許」；不允許、錯誤、逾時都不暫存（下次照舊重問）。快取壞了或開關關掉＝ck 是 null，走下面原本的路。
  // checkOnly（第三個參數，只有 handleMgrApprove 在 dry_run 時傳 true；沒傳、傳別的值＝真正送出）：只檢查認 40 分鐘內寫入的答案，真正送出只認 10 分鐘內的。
  const ck = leaveAllowCacheKey_(leaveType, mgrKey);
  if (ck && leaveAllowCacheHit_(ck, checkOnly === true)) { if (typeof chkTE_ === 'function') chkTE_('leave_allow_hit', 1); return true; }
  var tLA = Date.now();   // 只檢查分段計時（2026-12-14）：問薪酬端每次 12–18 秒，量它佔了每人多少、問了幾次
  try {
    const resp = UrlFetchApp.fetch(CONFIG.PAYROLL_API, {
      method: 'post', contentType: 'text/plain', muteHttpExceptions: true,
      payload: leaveAllowPayload_(mgrKey),
    });
    if (typeof chkTE_ === 'function') { chkTE_('leave_allow', Date.now() - tLA); chkTE_('leave_allow_n', 1); }
    const data = JSON.parse(resp.getContentText());
    const allowed = !!(data && data.ok && (data.types || []).some(function (t) {
      return String(t.name).trim() === leaveType;
    }));
    if (ck) { if (allowed) leaveAllowCachePut_(ck); else leaveAllowCacheDrop_(ck); }   // 薪酬端明確說不可以＝清掉舊的「允許」，只檢查也立刻跟上
    return allowed;
  } catch (err) { if (typeof chkTE_ === 'function') chkTE_('leave_allow_err', Date.now() - tLA); return false; }
}

/* ── 白名單外假別「可以用」的答案暫存（2026-12-13）──
   答案只看四個條件：薪酬後端網址、這家店（PAYROLL_STORE）、假別名稱、主管金鑰（薪酬端用它驗身分）；
   不含任何人的額度或請假紀錄（那些在薪酬端回的 quotas，這支只看 types 假別清單）。
   快取鍵＝版本字首＋(薪酬網址、實際送出的請求內容、假別名稱) 合起來的 SHA-256（金鑰與網址都不明文進快取鍵）。
   「實際送出的請求內容」就是 leaveAllowPayload_ 的結果（店別與主管金鑰都在裡面），所以沒傳金鑰（欄位省略）與傳空字串
   （mgr_key:""）是不同的鍵，與薪酬端看到的請求一一對應；送出與組鍵用同一支函式，不會各寫各的。
   ⚠ 薪酬端驗主管金鑰（payroll_leave_options → payLeaveAuth_）只是「問得到假別清單」的條件，不是核定的授權關卡：
   核定入口 handleMgrApprove 一開頭就用本店 managers 驗過金鑰才會走到這裡（見 docs/decisions/0005）。
   開關：指令碼屬性 LEAVE_ALLOW_CACHE，預設開；設成 off（不分大小寫）＝完全走舊路、每次直接問薪酬端。
   讀開關或快取任何一步丟例外＝當作沒有快取，走舊路，既不擋單也不放行。
   兩種有效時間（2026-12-14，docs/decisions/0006）：快取值＝寫入當下的毫秒時間（只認純數字），讀的時候自己算「寫入多久了」：
   只檢查（dry_run，核定前檢查）≤ 40 分鐘算命中；真正送出（核定送出、主管代開）≤ 10 分鐘算命中＝與 2026-12-13 上線版相同、不會比它寬。
   寫入一律用 40 分鐘的存活時間（CacheService 單筆上限 6 小時），誰寫的都一樣；是否過期由讀的人依自己的上限判斷。
   讀到不是純數字（含舊版寫的 '1'）、時間在未來、或太舊＝沒命中、照問薪酬端。 */
var LEAVE_ALLOW_CACHE_PROP_ = 'LEAVE_ALLOW_CACHE';
var LEAVE_ALLOW_CACHE_PREFIX_ = 'lvok2:';   // 版本字首：改鍵的組法或值的格式就換新的，舊的自然過期（lvok1 的值是 '1'；lvok2 的值是寫入時間）
var LEAVE_ALLOW_CACHE_TTL_S_ = 600;         // 真正送出認多久：10 分鐘（與 2026-12-13 上線版相同，不可調大）
var LEAVE_ALLOW_CACHE_CHECK_TTL_S_ = 2400;  // 只檢查（dry_run）認多久：40 分鐘（2026-12-14 主管「照推薦拉長」）；也是寫入快取時的存活時間
function leaveAllowPayload_(mgrKey) {
  return JSON.stringify({ action: 'payroll_leave_options', store: CONFIG.PAYROLL_STORE, mgr_key: mgrKey });
}
function leaveAllowCacheKey_(leaveType, mgrKey) {
  try {
    if (String(PropertiesService.getScriptProperties().getProperty(LEAVE_ALLOW_CACHE_PROP_) || '').trim().toLowerCase() === 'off') return null;
    const cond = JSON.stringify([String(CONFIG.PAYROLL_API || ''), leaveAllowPayload_(mgrKey), String(leaveType)]);
    return LEAVE_ALLOW_CACHE_PREFIX_ + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, cond, Utilities.Charset.UTF_8));
  } catch (err) { return null; }
}
function leaveAllowCacheHit_(ck, checkOnly) {
  try {
    const v = CacheService.getScriptCache().get(ck);
    if (typeof v !== 'string' || !/^\d{10,}$/.test(v)) return false;
    const ageMs = Date.now() - Number(v);
    return ageMs >= 0 && ageMs <= (checkOnly === true ? LEAVE_ALLOW_CACHE_CHECK_TTL_S_ : LEAVE_ALLOW_CACHE_TTL_S_) * 1000;
  } catch (err) { return false; }
}
function leaveAllowCachePut_(ck) {
  try { CacheService.getScriptCache().put(ck, String(Date.now()), LEAVE_ALLOW_CACHE_CHECK_TTL_S_); } catch (err) { /* 暫存失敗＝下次再問，不影響這次答案 */ }
}
function leaveAllowCacheDrop_(ck) {
  try { CacheService.getScriptCache().remove(ck); } catch (err) { /* 清不掉＝照時效自然過期，不影響這次答案 */ }
}

/* ── 薪資鎖月後不可以再動（Eason 2026-11-15）──
   這家店這個月薪資已「鎖定本月」（payroll_run 該店該月 status=final）之後，日期落在那個月的主管核定（含只檢查）、
   申請的核准／退回／作廢／代開、同仁送申請，打卡端一律回 { ok:false, error:'pay_locked', message }；解鎖後照常。
   「這家店」＝CONFIG.PAYROLL_STORE（空白＝光復），跟 payroll_leave_options 的 st 同一個算法；別家店鎖月不影響這家。
   讀不到鎖月狀態（這個專案沒掛薪資模組、讀表失敗）＝不知道＝不擋，也不丟錯。同仁撤回待審單、打卡、讀取類不擋。 */
/** 這個日期所在的月份薪資是不是已鎖定：true／false；不知道回 undefined。
 *  ss＝呼叫端手上已經打開的本店試算表（帶了就不再多開一次；沒帶才自己開）。
 *  payroll_run 一次請求只讀一次：讀到的列放進薪資模組的 PAY_READ_CACHE（跟 payRead('run') 同一份、同一套失效規則），
 *  批次核准 30 筆也只讀一次、不多開試算表；只檢查一批（READ_MEMO_ 開著）另外照月份記結果。 */
function payLockedFor_(dateStr, ss) {
  var ym = String(dateStr == null ? '' : dateStr).slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) return undefined;
  try {
    if (typeof payMonthLocked_ !== 'function' || typeof payStore !== 'function' || typeof PAY_READ_CACHE === 'undefined') return undefined;
    var memo = typeof READ_MEMO_ !== 'undefined' ? READ_MEMO_ : null, mk = 'paylock:' + ym;
    if (memo && Object.prototype.hasOwnProperty.call(memo, mk)) return memo[mk];
    var runs = PAY_READ_CACHE.run;
    if (!runs) {
      // 不叫 payRead：它會自己再開一次試算表，沒有 payroll_run 分頁時還會順手建（只檢查不該寫東西）
      var sh = (ss || getSS()).getSheetByName(PAY_SHEET_NAME.run);
      // 還沒有 payroll_run 分頁＝從沒算過薪資＝沒鎖
      if (sh) runs = PAY_READ_CACHE.run = readSheetAsObjects(sh).rows.map(stripRowIndex);
    }
    var v = !runs ? false : payMonthLocked_(runs, ym, payStore(CONFIG.PAYROLL_STORE || '')) === true;
    if (memo) memo[mk] = v;
    return v;
  } catch (e) { return undefined; }
}
/** 給主管看的訊息（營運系統先擋時用同一句）／給同仁看的訊息 */
function payLockedMgrMsg_(dateStr) { return String(dateStr).slice(0, 7) + ' 薪資已鎖定，請先到薪資頁解鎖這個月'; }
function payLockedStaffMsg_(dateStr) { return String(dateStr).slice(0, 7) + ' 薪資已鎖定，不能再送這個月的申請；有需要請找主管（主管要先到薪資頁解鎖這個月）'; }
/** 這個日期在已鎖定的月份 → 錯誤物件；沒鎖或不知道 → null。staff＝true 用給同仁看的說法；ss＝已打開的本店試算表（可不帶）。 */
function payLockedBlock_(dateStr, staff, ss) {
  if (payLockedFor_(dateStr, ss) !== true) return null;
  return { ok: false, error: 'pay_locked', message: staff ? payLockedStaffMsg_(dateStr) : payLockedMgrMsg_(dateStr) };
}

/* ══ 曠職（2026-11-26 主管定案：開工確認 13 題照推薦；合約 docs/kuangzhi/contract.md）══
 * 主管在營運系統核定頁按「認定曠職」→ 沿用 mgr_approve 送來「0 個上班時段＋假別曠職」＋營運系統伺服器帶的已發布班表事實 kz_sched。
 * 這裡再驗一次（合約第 2-2 節），通過才寫「核定 0 小時（狀態字照舊『全天請假』）＋leave 一列 曠職（時數＝班表時數）」。
 * 只有人按才會產生：沒有任何排程、重算路徑會寫曠職（不可降的標準）。
 * 生效日開關 KUANGZHI_FROM（指令碼屬性）：沒設、空白、不是真的日期＝關，跟改之前逐字相同；早於 2026-11-01 當 2026-11-01（2026-11-28 主管定案「算進 11 月」，推翻原第 11 題 A 的 12/1）。
 * 這一段的字（KZ_MSG_）逐字照開工確認頁〈新文字逐句表〉，不可自己改。 */
var KZ_TYPE = '曠職';
var KZ_REVOKE_WHY_ = '撤銷認定曠職';   // 撤銷認定的留底理由（approved_revoked／leave_revoked 的 revoke_reason 欄；不是畫面字），後面接（核定人）
var KZ_FLOOR_ = '2026-11-01';        // 下限 11/1（2026-11-28 主管定案「算進 11 月」，推翻原第 11 題 A 的 12/1；營運系統 server/kuangzhi.js KZ_FLOOR 同值）
var KZ_LATE_STORES_RE_ = /^MZT(RG|WX)$/i;   // 瑞光、文心：打卡正式上線（2027-01-01）前不算（第 3-6 題）
var KZ_LATE_STORES_FROM_ = '2027-01-01';
var KZ_SELF_DAYS_ = 4;               // 同仁自己補單最多補到 4 天前（Requests.gs REQ_LEAVE_PAST_DAYS／REQ_MISS_DAYS；沒載入 Requests 時才用）
var KZ_MSG_ = {
  ok: '已認定 {日期} 曠職（{N} 小時）',                                    // 句 8
  punch: '這天有打卡紀錄，不能認定曠職',                                   // 句 9
  req: '這天有待審或已核准的請假、出差或忘打卡單，請先處理那張單',          // 句 10
  notwork: '這天班表不是上班日，不能認定曠職',                             // 句 11
  early: '同仁還能自己補單到 {日期}，請之後再認定',                        // 句 12
  mixed: '曠職不能跟其他假別或上班時段一起核定',                           // 句 13
};
/** 生效日：日期字串或 null（關）。每次都重讀屬性（Mac mini 核定引擎的屬性會被 relay_pull 整份換掉，不能記在變數裡）。 */
function kzFrom_() {
  var v = '';
  try { v = String(PropertiesService.getScriptProperties().getProperty('KUANGZHI_FROM') || '').trim(); } catch (e) { v = ''; }
  if (!isRealDateStr_(v)) return null;
  return v < KZ_FLOOR_ ? KZ_FLOOR_ : v;
}
/** 這一天在生效日（含）之後。from 可以帶進來（同一個請求讀過一次就不再讀）。 */
function kzOn_(date, from) {
  var f = from === undefined ? kzFrom_() : from;
  return !!f && isRealDateStr_(date) && String(date) >= f;
}
function kzMd_(d) { return (+String(d).slice(5, 7)) + '/' + (+String(d).slice(8, 10)); }
function kzNum_(h) { return String(Math.round(Number(h) * 100) / 100); }
/** 同仁自己還能補單到哪天（含）：日期＋補單期限（同 Requests.gs reqPastCheck_／忘打卡 REQ_MISS_DAYS，取兩者大的） */
function kzSelfUntil_(date, today) {
  var lim = KZ_SELF_DAYS_;
  if (typeof reqPastLimit_ === 'function') {
    lim = Math.max(reqPastLimit_(date, today), reqPastLimit_(date, today, typeof REQ_MISS_DAYS !== 'undefined' ? REQ_MISS_DAYS : KZ_SELF_DAYS_));
  }
  return addDaysStr(date, lim);
}
/** 過了同仁自補期限才能認定（第 4 題 A） */
function kzCanMark_(date, today) { return String(today) > kzSelfUntil_(date, today); }
/** 疑似曠職的判定（純函式；營運系統逐字搬一份、跑同一份案例檔 tests/fixtures/kuangzhi-cases-v1.json）。
 *  f：{ work, hol, punch, approved, leave, req, excluded, date, from, until }，每一項由呼叫端用自己的資料填（合約第 3 節）。 */
function kzSuspect_(f) {
  f = f || {};
  if (!f.from || !f.date || String(f.date) < String(f.from)) return false;
  if (f.until && String(f.date) > String(f.until)) return false;
  return f.work === true && !f.hol && !f.punch && !f.approved && !f.leave && !f.req && !f.excluded;
}
/** 已發布班表一格的「不算疑似曠職」原因代號 x（合約 v1.2 第 3 節；營運系統只在已經是 W 的格子帶）：
 *  dir＝總監層級、hq_off＝總部「同仁」開關關掉、away＝支援帳號列、late＝瑞光文心上線前、
 *  hol＝營運系統節日表的國定假日（v1.3，2026-11-27 主管選 A：節日當天與補假日都不記曠職、以營運系統節日表為準；
 *  薪資自己的國定假日清單把週末節日配到補假日，例 2027-02-06、02-07、02-28 不在清單裡，由營運系統標）。
 *  這是放寬用的欄位（有它就不列疑似）：不認得的值、不是字串、格子不是 W → 一律當沒有，回 ''（照舊判、寧可列疑似）。
 *  SchedPub.gs 收發布時用它挑出要存的 x；Payroll.gs payKzScan_ 掃疑似時再判一次（sched_pub 被手改也不會放寬）。 */
var KZ_PUB_X_ = { dir: 1, hq_off: 1, away: 1, late: 1, hol: 1 };
function kzPubX_(cell) {
  if (!cell || typeof cell !== 'object' || String(cell.t) !== 'W' || typeof cell.x !== 'string') return '';
  return Object.prototype.hasOwnProperty.call(KZ_PUB_X_, cell.x) ? cell.x : '';
}
/** 請求有沒有帶曠職（新版 leaves 陣列，或舊呼叫端的 leave_type） */
function kzRequested_(body) {
  var list = Array.isArray(body && body.leaves) ? body.leaves : [{ type: body && body.leave_type }];
  return list.some(function (x) { return !!x && String(x.type == null ? '' : x.type).trim() === KZ_TYPE; });
}
/** 營運系統帶的已發布班表事實（只有個人帳號代轉才採信，呼叫端判）：形狀對才回 {work, hours, xpunch, xreq, end}，否則 null。
 *  end（合約 v1.4，2026-11-28）：那一班整天最後一段的下班時間（毫秒）；沒帶＝undefined（舊營運系統，照自補期限）、帶了但不是有限數字＝null（當作讀不出、還不能認定）。 */
function kzSchedOf_(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  var h = v.hours;
  if (typeof v.work !== 'boolean' || typeof h !== 'number' || !isFinite(h) || h <= 0 || h > 24 ||
      typeof v.xpunch !== 'boolean' || typeof v.xreq !== 'boolean') return null;
  var end = v.end === undefined ? undefined : (typeof v.end === 'number' && isFinite(v.end) ? v.end : null);
  return { work: v.work, hours: Math.round(h * 100) / 100, xpunch: v.xpunch, xreq: v.xreq, end: end };
}
/** 認定時點（合約 v1.4，2026-11-28 主管定案「那一班的下班時間過後，主管就可以認定曠職」，取代第 4 題 A 的自補期限）：
 *  營運系統帶 end（已發布班表那一班整天最後一段的下班時間）→ 現在 ≥ end 才可以；end 不在「那天 00:00～當天 24:00（＝隔天 00:00）」或讀不出＝還不能。
 *  跨午夜的班（end 晚於隔天 00:00）一律不能認定（外部審查第一輪擋項 1，2026-11-28 保守做法）：打卡歸屬是「打卡那天」，跨午夜那段的上班卡會被算到隔天，
 *  下面 kzApprovePost_ 查不到 → 會把有來的人認定曠職。營運系統 server/kuangzhi.js kzCrossDay 同一條（名單不標、認定前就擋）。
 *  沒帶 end（舊營運系統）→ 照舊等同仁自補期限（比較嚴，不會放鬆）。回 true＝可以認定。 */
function kzShiftOver_(plan, date, nowMs, today) {
  if (plan.end === undefined) return kzCanMark_(date, today);
  var d0 = Date.parse(String(date) + 'T00:00:00+08:00');
  if (plan.end === null || !isFinite(d0) || plan.end < d0 || plan.end > d0 + 86400000) return false;
  return Number(nowMs) >= plan.end;
}
/** 認定曠職的前段檢查（合約第 2-2 節 A、B、C、E）。回 {res} ＝要直接回的錯誤；{plan}＝通過，之後再查打卡、核定、期限。
 *  只有「開關開、日期 ≥ 生效日、請求帶了曠職」才會進來；其餘照改之前的流程（曠職在白名單外 → bad_leave_type）。 */
function kzApprovePre_(body, mgr, date, reqRows) {
  var raw = Array.isArray(body.leaves) ? body.leaves : [{ type: body.leave_type, hours: body.leave_hours }];
  var types = raw.map(function (x) { return String((x && x.type) == null ? '' : x.type).trim(); }).filter(Boolean);
  var kzN = types.filter(function (t) { return t === KZ_TYPE; }).length;
  var periodsGiven = Array.isArray(body.periods) ? body.periods.length > 0 : (body.periods != null && body.periods !== '');
  if (types.length > kzN || periodsGiven) return { res: { ok: false, error: 'kz_mixed', message: KZ_MSG_.mixed } };            // A 句 13
  if (kzN > 1) return { res: { ok: false, error: 'dup_leave_type', message: '同一個假別選了兩次：' + KZ_TYPE } };
  // B：不是個人帳號代轉（門市登入、舊值班頁）、或沒有申請表可查 → 跟改之前一樣（曠職不在白名單）
  var acting = typeof reqMgrActing_ === 'function' && reqMgrActing_(mgr, body);
  if (!acting || !reqRows) return { res: { ok: false, error: 'bad_leave_type' } };
  var ks = kzSchedOf_(body.kz_sched);
  var late = KZ_LATE_STORES_RE_.test(String((typeof CONFIG !== 'undefined' && CONFIG.PAYROLL_STORE) || '')) && date < KZ_LATE_STORES_FROM_;
  if (!ks || ks.work !== true || late) return { res: { ok: false, error: 'kz_not_workday', message: KZ_MSG_.notwork } };       // C 句 11
  var emp = String(body.emp_id);
  var hasReq = ks.xreq || reqRows.some(function (r) {
    var k = String(r.kind || ''), s = String(r.status || '');
    return String(r.emp_id) === emp && String(r.date).slice(0, 10) === date && (k === 'leave' || k === 'trip' || k === 'miss')
      && (s === 'pending' || s === 'approved') && !String(r.voided_at || '').trim();
  });
  if (hasReq) return { res: { ok: false, error: 'kz_has_req', message: KZ_MSG_.req } };                                     // E 句 10
  return { plan: ks };
}
/** 後段（讀過 events、approved 之後）：D 打卡、F 已有核定或登記、G 認定時點（v1.4：那一班下班後；沒帶 end 才照自補期限）。回錯誤物件或 null。 */
function kzApprovePost_(ss, plan, empId, name, date, eventRows, prevRec) {
  var next = addDaysStr(date, 1);
  var punched = plan.xpunch || eventRows.some(function (e) {
    if (String(e.emp_id) !== String(empId)) return false;
    var d = tsDateStr(e.ts);
    return d === date || (d === next && String(e.type) === 'out' && tsHm(e.ts) <= LONE_EARLY_OUT_HM);   // 隔天 06:00 前的下班卡算前一天（同 loneOutDate_）
  });
  if (punched) return { ok: false, error: 'kz_has_punch', message: KZ_MSG_.punch };                                          // D 句 9
  if (prevRec || leaveRowsOf(ss, date, name).length) return { ok: false, error: 'kz_day_done' };                            // F（逐句表沒有這句：不帶字）
  var today = todayTaipeiStr();
  if (plan.end !== undefined) {
    // G（v1.4）：那一班還沒下班。營運系統畫面下班前不給按鈕，走到這裡＝畫面資料舊了；句 12（自補期限）講的不是這件事 → 不帶字，營運系統換成既有的字（正式句子待主管定）
    if (!kzShiftOver_(plan, date, new Date().getTime(), today)) return { ok: false, error: 'kz_too_early' };
    return null;
  }
  if (!kzCanMark_(date, today)) {
    var until = kzSelfUntil_(date, today);
    return { ok: false, error: 'kz_too_early', message: KZ_MSG_.early.replace('{日期}', kzMd_(until)), until: until };        // G 句 12（沒帶 end 的舊營運系統）
  }
  return null;
}

/** 打卡頁「最近 40 天」：已認定曠職的那天（沒有打卡，原本不會列）列出來、狀態顯示「曠職」（句 15），不是「全天請假」。
 *  開關關、沒有曠職登記＝days 原樣不動（不多讀 leave 分頁）。days 就地修改。 */
function kzRecentDays_(ss, days, roster, approvedMap, todayStr) {
  const from = kzFrom_();
  if (!from) return;
  const sh = ss.getSheetByName('leave');
  if (!sh) return;
  const startStr = addDaysStr(todayStr, -(RECENT_DAYS_WINDOW - 1));
  const nm = String(roster.name || '').trim(), hit = {};
  readSheetAsObjects(sh).rows.forEach(function (r) {
    const d = normCellDate(r['日期']);
    if (String(r['姓名'] || '').trim() === nm && String(r['假別'] || '').trim() === KZ_TYPE && d >= from && d >= startStr && d <= todayStr) hit[d] = true;
  });
  Object.keys(hit).forEach(function (d) {
    const rec = ((approvedMap || {})[d] || {})[String(roster.emp_id)];
    let c = days.filter(function (x) { return x.date === d; })[0];
    if (!c) { c = { date: d, segments: [], reference: 0, notes: [] }; days.push(c); }
    c.approved = rec ? Math.round(Number(rec.approved_hours) * 100) / 100 : (c.approved == null ? null : c.approved);
    c.approved_status = KZ_TYPE;
  });
  days.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
}

/** 已認定曠職（共用口徑，2026-11-29 抽出）：開關開、日期在生效日起、那天這人有核定、那人那天請假登記（用名冊姓名）有「曠職」。
 *  Requests.gs reqKzMissDay_（認定後才核准忘打卡單的提醒）與下面 kzRevokePlan_（撤銷認定）共用這一支，不各寫一套。 */
function kzMarkedDay_(ss, date, empId, name, approvedMap) {
  if (!kzOn_(date) || !(approvedMap && approvedMap[date] && approvedMap[date][String(empId)])) return false;
  var sh = ss.getSheetByName('leave');
  var nm = String(name || '').trim();
  if (!sh || !nm) return false;
  return readSheetAsObjects(sh).rows.some(function (x) {
    return normCellDate(x['日期']) === date && String(x['姓名'] || '').trim() === nm && String(x['假別'] || '').trim() === KZ_TYPE;
  });
}
/** 撤銷認定曠職（2026-11-29 主管定案「選 B」：不加按鈕，手動修改什麼都不填也可以送出，送出就等於撤銷）。
 *  只有「那天已認定曠職（kzMarkedDay_）、薪資月份未鎖（呼叫前 payLockedBlock_ 已擋）」而且這次送的是「空時段＋無假別」才回 true；
 *  其他一律 false＝呼叫端照改之前回 bad_periods（逐位元組相同）。另外保守多看三件（任何一件不成立＝不撤銷）：
 *  ①那天最新一筆核定就是認定曠職那一筆的樣子（沒有時段、0 小時），不是總部鏡像列（mirror_src，原店才撤）；
 *  ②請假登記照薪資的算法屬於這位（同名的人算名冊最後一位，Requests.gs reqLeaveOwner_）——不然撤到的是別人的曠職；
 *  ③有打回核定的程式（Requests.gs reqRevokeFinal_；沒載入的環境不撤）；④營運系統個人帳號代轉（同認定，門市共用登入不能撤）。 */
function kzRevokePlan_(ss, date, empId, name, approvedMap, prevRec, mgr, body) {
  if (!kzFrom_()) return false;                                   // 開關關：不多讀任何分頁
  if (typeof reqRevokeFinal_ !== 'function') return false;
  // 跟認定同一個口徑（kzApprovePre_ B）：只有營運系統個人帳號代轉才算（門市共用登入、舊值班頁不能撤，也才記得到是誰撤的）
  if (!(typeof reqMgrActing_ === 'function' && reqMgrActing_(mgr, body))) return false;
  if (!prevRec || String(prevRec.mirror_src || '').trim()) return false;
  if (String(prevRec.periods == null ? '' : prevRec.periods).trim() !== '' || Number(prevRec.approved_hours) !== 0) return false;
  if (!kzMarkedDay_(ss, date, empId, name, approvedMap)) return false;
  if (typeof reqLeaveOwner_ === 'function' && !reqLeaveOwner_(ss, String(empId), String(name || '').trim())) return false;
  return true;
}

function handleMgrApprove(body) {
  var tHm = Date.now();   // 只檢查分段計時（2026-12-14）：進來到綁單檢查前花的時間（含已計時的讀表，離線扣掉）
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  if (!mgrSheet) return { ok: false, error: 'managers_sheet_missing' };
  const mgr = findManagerByKey(readSheetAsObjects(mgrSheet).rows, body.mgr_key);
  if (!mgr) return { ok: false, error: 'unauthorized' };
  const actor = actingName_(body, mgr);
  if (actor === null) return { ok: false, error: 'bad_acting_name', message: '核定人姓名格式不對' };

  const date = String(body.date || '');
  if (!isRealDateStr_(date)) return { ok: false, error: 'bad_date' };   // 擋 2026-11-31、2026-13-01（2026-11-04 對抗驗證）
  // 2026-12-05 A1 防重複：正本店寫回（REQ_APPROVE_MSEQ_ 只有 dutyAuthRun_ 驗過簽名＋旗標才會有值）同一個 m_seq 已經寫過，就回 ok、不重寫
  //（wb_id 暫存 6 小時過了才重送的情況）。沒有 m_seq＝完全不走這段。
  const mSeq = typeof REQ_APPROVE_MSEQ_ === 'string' && body.dry_run !== true && (typeof body.emp_id === 'string' || typeof body.emp_id === 'number') ? REQ_APPROVE_MSEQ_ : '';
  if (mSeq && reqMSeqSeen_(date, String(body.emp_id), mSeq)) return reqMSeqDupRes_(ss, date, String(body.emp_id), mSeq);
  // 薪資鎖月後不可以再動（2026-11-15）：核定、重新核定、只檢查（dry_run）都擋
  const payLock = payLockedBlock_(date, false, ss);
  if (payLock) return payLock;

  const rosterRows = readSheetAsObjects(ss.getSheetByName('roster')).rows;
  // emp_id 只收文字或數字（2026-11-15 驗收 C11-7）：陣列 ["E01"] 轉成文字剛好等於 E01，原本會對到人、approved 的員編那格被寫進陣列。
  if (typeof body.emp_id !== 'string' && typeof body.emp_id !== 'number') return { ok: false, error: 'invalid_emp_id' };
  const roster = findRosterByEmpId(rosterRows, body.emp_id);
  if (!roster) return { ok: false, error: 'invalid_emp_id' };
  // 主管認定的遲到分鐘最多一天（2026-11-15 驗收 C9-5）：原本沒有上限，99999 會寫成「遲到99999分(認定)」流進薪資。
  // 負數、小數、不是數字也退回（同日 Eason 定「也擋」）；留空照舊用系統判的。
  const lateProblem = manualLateProblem_(body.late_min);
  if (lateProblem) return { ok: false, error: 'bad_late_min', message: lateProblem };

  // （2026-11-04 夜間 QA）不能核定還沒到的日子的上班時段（錢會先於出勤入帳）。整天請假（periods 空）的未來日期照收：
  //  主管可能預先記特休。跨夜班隔天凌晨核「今天」沒問題，所以用 > 今天。
  if (Array.isArray(body.periods) && body.periods.length > 0 && date > todayTaipeiStr()) {
    return { ok: false, error: 'future_date', message: '不能核定還沒到的日子的上班時段' };
  }
  // 這天還有待審的申請就不能核定（2026-11-20 Eason 第 13 題 A：原本只有營運系統畫面擋，直接打打卡後端繞得過）。
  // 核定、重新核定、整天請假、只檢查（dry_run）都擋；規則與字句同營運系統 web/modules/duty/pend-gate.js。沒載入 Requests 的環境（mini 預判引擎）不擋
  const reqRowsAll = typeof reqRows_ === 'function' && typeof reqPendBlock_ === 'function' ? reqRows_(ss) : null;
  // 認定曠職（2026-11-26）：開關開、日期 ≥ 生效日、帶了曠職才走；其餘照改之前（曠職不在白名單 → 下面 bad_leave_type）
  let kzPlan = null;
  if (kzRequested_(body) && kzOn_(date)) {
    const kzPre = kzApprovePre_(body, mgr, date, reqRowsAll);
    if (kzPre.res) return kzPre.res;
    kzPlan = kzPre.plan;
  }
  if (reqRowsAll) {
    const pendBlock = reqPendBlock_(reqRowsAll, String(body.emp_id), date);
    if (pendBlock) return pendBlock;
  }

  // 請假註記（2026-10-26 起一天可以多種）：新版核定頁送 leaves:[{type, hours}]；
  // 舊呼叫端（營運系統的出勤核定）只送 leave_type／leave_hours＝一種。
  const multiLeave = Array.isArray(body.leaves);
  const rawLeaves = multiLeave ? body.leaves
    : [{ type: body.leave_type, hours: body.leave_hours }];
  if (rawLeaves.length > MAX_LEAVES_PER_DAY) return { ok: false, error: 'too_many_leaves', message: '一天最多記 ' + MAX_LEAVES_PER_DAY + ' 種假別' };
  const leaves = [];
  // 曠職：時數＝營運系統帶的班表時數（送來的 hours 不採用）；不走白名單（曠職不在任何下拉、只能由這條路產生）
  if (kzPlan) leaves.push({ type: KZ_TYPE, hours: kzPlan.hours });
  for (let i = 0; i < (kzPlan ? 0 : rawLeaves.length); i++) {
    const x = rawLeaves[i] || {};
    const t = String(x.type || '').trim();
    if (!t) continue;
    if (LEAVE_TYPES.indexOf(t) === -1 && !leaveTypeAllowedByPayroll(t, String(body.mgr_key || ''), body.dry_run === true)) {
      return { ok: false, error: 'bad_leave_type' };
    }
    if (leaves.some(function (y) { return y.type === t; })) return { ok: false, error: 'dup_leave_type', message: '同一個假別選了兩次：' + t };
    // 請假時數：可留空（＝只註記假別、不記時數）；有填要是 0 以上的數字，四捨五入到 2 位。
    let h = '';
    if (x.hours !== '' && x.hours != null) {
      h = Number(x.hours);
      if (!isFinite(h) || h < 0) return { ok: false, error: 'bad_leave_hours' };
      if (h > 24) return { ok: false, error: 'bad_leave_hours', message: t + '一天不能超過 24 小時' };   // 2026-11-15 考勤挑錯 B19：原本出差 999 小時照收
      // 生理假一天最多 8 小時（2026-11-18 Eason）；開關在 Requests.gs（REQ_MENS_RULES=off 退回）。沒載入 Requests 的環境（mini 預判引擎）不擋
      if (t === '生理假' && h > 8 && typeof reqMensOn_ === 'function' && reqMensOn_()) return { ok: false, error: 'menstrual_over_8', message: '生理假一天最多 8 小時' };
      h = Math.round(h * 100) / 100;
    }
    leaves.push({ type: t, hours: h });
  }
  // 只認得一種假別的呼叫端不能把「多種假別的那天」改成一種（會把其他假別悄悄刪掉）——擋下、請他到值班核定頁改
  //（Eason 2026-10-26 選）。
  if (!multiLeave && leaveRowsOf(ss, date, String(roster.name)).length > 1) {
    return { ok: false, error: 'multi_leave_day', message: '這天記了多種假別，請到打卡系統的值班核定頁修改' };
  }
  const hasTrip = leaves.some(function (x) { return x.type === TRIP_NOTE; });

  const rawPeriods = body.periods || [];
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!Array.isArray(rawPeriods)) return { ok: false, error: 'bad_periods' };

  // 主管認定的重複打卡（2026-11-06）：有送 dup_ignore（陣列，可空＝取消認定）就用送來的；
  // 沒送（舊呼叫端）就沿用這天上一筆核定的認定，不洗掉。
  var tEv = Date.now();
  const eventRows = readSheetAsObjects(ss.getSheetByName('events')).rows.map(function (e) { e.ts = normCellTs(e.ts); return e; });
  if (typeof chkT_ === 'function') { chkT_('events_total', Date.now() - tEv); if (chkOn_()) CHECK_T_.events_n = eventRows.length; }
  const approvedSheet = ss.getSheetByName('approved');
  if (!approvedSheet) return { ok: false, error: 'approved_sheet_missing' };
  var tAp = Date.now();
  const approvedMapAll = buildLatestApprovedMap(readSheetAsObjects(approvedSheet).rows);
  if (typeof chkT_ === 'function') chkT_('approved_total', Date.now() - tAp);
  const prevRec = (approvedMapAll[date] || {})[String(body.emp_id)];
  if (kzPlan) {
    const kzPost = kzApprovePost_(ss, kzPlan, String(body.emp_id), String(roster.name), date, eventRows, prevRec);
    if (kzPost) return kzPost;
  }
  if (body.dup_ignore !== undefined && body.dup_ignore !== null && !Array.isArray(body.dup_ignore)) {
    return { ok: false, error: 'bad_dup_ignore', message: '重複打卡的選擇格式不對' };
  }
  const dupList = Array.isArray(body.dup_ignore)
    ? body.dup_ignore.map(function (x) { return String(x || '').trim(); }).filter(Boolean)
    : (prevRec ? dupIgnoreList_(prevRec.dup_ignore) : []);
  if (Array.isArray(body.dup_ignore) && dupList.length) {
    const bad = dupIgnoreInvalid_(dupPunchGroups_(eventRows, body.emp_id, date), dupList);
    if (bad) return { ok: false, error: 'bad_dup_ignore', message: bad };
  }

  // 出差時數（2026-10-02 Eason 指定）：出差那格填幾小時就認定幾小時，與上班時段相加成核定時數。
  // ⚠ 出差在薪資假別表是 pay_ratio 1／offset_shortfall false——那格時數本身不扣款也不抵不足，
  //   所以加進核定時數不會被重複給錢。其他假別的時數仍只是註記，不進核定。
  const tripHours = leaves.reduce(function (a, x) { return a + (x.type === TRIP_NOTE && x.hours !== '' ? x.hours : 0); }, 0);

  let approvedHours, periodsStr, statusText;
  let kzRevoke = false;               // 撤銷認定曠職（2026-11-29 選 B）：只有 kzRevokePlan_ 通過才 true；不檢查綁單、不寫新核定，改把那天打回未核定
  let periodsMs = [], punchMs = [];   // 核定綁申請單用（整天請假時是空的）
  let lateLead = false;               // 上午整段沒到改算遲到（2026-11-26）：核定狀態與綁單檢查用同一個判斷
  let statusFor = null;               // 照 lateLead 算核定狀態（第六輪：綁單保險要換回主線時重算用）
  let llOpen = false, llSegsMs = null, llBase = false;   // 第九輪：還沒下班（照主線）／新規則那條路徑用的打卡段（不看現在時間）／第十輪：這天是那種日子（reqLateLeadOn_）
  if (rawPeriods.length === 0) {
    // 整天請假：沒有任何上班時段，但必須有假別；核定 0 小時、狀態標「全天請假」
    // （沒假別的空送出仍擋掉）。這樣月表那天顯示核定 0h＋假別，而非誤導的「待核定」。
    if (!leaves.length) {
      // 撤銷認定曠職（2026-11-29 選 B）：只有已認定曠職、月份未鎖（上面已擋）才走；其他照舊 bad_periods
      if (!(Array.isArray(body.periods) && body.periods.length === 0 && multiLeave
            && kzRevokePlan_(ss, date, String(body.emp_id), String(roster.name), approvedMapAll, prevRec, mgr, body))) return { ok: false, error: 'bad_periods' };
      kzRevoke = true;
      approvedHours = '';
      periodsStr = '';
      statusText = '';
    } else if (hasTrip) {
      // 整天出差：核定＝出差時數。沒填時數＝當天 0 工時（正職月底會被不足倒扣），硬擋。
      if (!(tripHours > 0)) return { ok: false, error: 'trip_needs_hours' };
      approvedHours = tripHours;
      periodsStr = '';
      statusText = TRIP_NOTE;
    } else {
      approvedHours = 0;
      periodsStr = '';
      statusText = '全天請假';
    }
  } else {
    for (let i = 0; i < rawPeriods.length; i++) {
      const p = rawPeriods[i];
      // 起訖一定要是字串（2026-11-15 考勤挑錯 B19）：包成陣列 ['09:00'] 會被當成字串通過格式檢查、又躲過下面「開始和結束一樣」，核出 24 小時
      if (!p || typeof p.start !== 'string' || typeof p.end !== 'string' || !timeRe.test(p.start) || !timeRe.test(p.end)) return { ok: false, error: 'bad_periods' };
      // 起訖一樣原本當成跨夜算 24 小時（營運系統直送沒有確認框）；同 Requests.gs reqSpanCheck_（2026-11-04 對抗驗證）
      if (p.start === p.end) return { ok: false, error: 'bad_periods', message: '上班時段 ' + p.start + '–' + p.end + ' 開始和結束一樣，請確認' };
    }
    const periods = rawPeriods.map(function (p) {
      const startMs = hmToMs(date, p.start);
      let endMs = hmToMs(date, p.end);
      if (endMs <= startMs) endMs += 24 * 3600000; // 跨夜段：end<=start 視為+1天
      return { start: p.start, end: p.end, startMs: startMs, endMs: endMs };
    });
    // 時段彼此重疊就擋下（2026-11-11 Eason 定，B24）：原本 09:00-13:00 加 12:00-13:00、或同一段填兩次都照收，
    // 重疊的時間算兩次、核定時數比實際多。跨夜段用上面算好的結束時刻比；剛好相接（13:00 接 13:00）不算重疊。
    for (let a = 0; a < periods.length; a++) {
      for (let b = a + 1; b < periods.length; b++) {
        if (periods[a].startMs < periods[b].endMs && periods[b].startMs < periods[a].endMs) {
          return { ok: false, error: 'bad_periods', message: '核定時段有重疊：' + periods[a].start + '-' + periods[a].end + ' 和 '
            + periods[b].start + '-' + periods[b].end + '，請改成不重疊的時段' };
        }
      }
    }
    approvedHours = tripHours;
    periods.forEach(function (p) { approvedHours += (p.endMs - p.startMs) / 3600000; });
    approvedHours = Math.round(approvedHours * 100) / 100;

    // 其他天的認定照舊拿掉；這天這人改用這次送來的認定
    const ign = dupIgnoreSet_(approvedMapAll);
    (prevRec ? dupIgnoreList_(prevRec.dup_ignore) : []).forEach(function (ts) { delete ign[String(body.emp_id) + '|' + ts]; });
    dupList.forEach(function (ts) { ign[String(body.emp_id) + '|' + ts] = true; });
    const punch = dayPunchSegments(dropDupIgnored_(eventRows, ign), body.emp_id, date);
    const punchWithMs = punch.segments.map(function (s) {
      const outDate = s.cross ? addDaysStr(date, 1) : date;
      return {
        in: s.in, out: s.out,
        inMs: s.in ? hmToMs(date, s.in) : null,
        outMs: s.out ? hmToMs(outDate, s.out) : null,
      };
    });
    markWorkingSeg_(punch, date, punchWithMs);   // B34：還在上班的那張上班卡（16 小時內）不算忘刷、不算少一張
    const unresolved = unresolvedAttemptCount_(eventRows, body.emp_id, date) > 0;
    // 上午整段沒到改算遲到（2026-11-26）：2026-11-01 起的日子、不是出差／打卡未入帳、前導段沒有已核准忘打卡單才套（Requests.gs reqLateLeadOn_）。
    // 門市登入、舊值班頁一樣套（不看班表）。沒載入 Requests 的環境＝不套（跟 main 一樣）。同一個值傳給下面的 reqBindCheck_
    // 第九輪（方案 B）：新規則那條路徑一律用拿掉「上班中」標記的段（reqLateLeadSegs_，不看現在時間）；還沒下班（reqLateLeadOpen_）＝整份照主線
    llSegsMs = typeof reqLateLeadSegs_ === 'function' ? reqLateLeadSegs_(punchWithMs) : punchWithMs;
    [punchWithMs, llSegsMs].forEach(function (x) { markMissAdj_(x, lateLeadDayRows_(reqRowsAll, body.emp_id, date), date, String(body.late_min == null ? '' : body.late_min).trim() !== '', dropDupIgnored_(eventRows, ign)); });   // 緊接打卡的整段忘打卡單（2026-12-30）：只影響狀態字
    lateLead = !hasTrip && !unresolved && !!reqRowsAll && typeof reqLateLeadOn_ === 'function'
      && reqLateLeadOn_(reqRowsAll, String(body.emp_id), date, periods, llSegsMs, noPunchBreakWindow(date));
    llBase = lateLead;
    llOpen = lateLead && typeof reqLateLeadOpen_ === 'function' && reqLateLeadOpen_(punchWithMs, lateLeadDayRows_(reqRowsAll, body.emp_id, date), date);
    if (llOpen) lateLead = false;
    // 不變式（2026-11-26 第六輪，Requests.gs reqLateLeadKeep_）：新規則讓這份送出在缺卡／核定比打卡多判不過、主線判得過 → 這份照主線。每天重算用同一支判斷
    if (lateLead && typeof reqLateLeadKeep_ === 'function'
        && !reqLateLeadKeep_(date, periods, llSegsMs, noPunchBreakWindow(date), lateLeadDayRows_(reqRowsAll, body.emp_id, date), '')) lateLead = false;      // 第十輪：遲到欄一律當空白判（跟營運系統預填當下一樣；主管填的遲到另由綁單第 4 題規則管）
    statusFor = function (ll) {
      let st = computeApprovalStatus(periods, ll ? llSegsMs : punchWithMs,
        unresolved,
        hasTrip,
        noPunchBreakWindow(date),
        // 中途離開又回來比照遲到（2026-11-20）：上線日起、營運系統個人帳號代轉（才收得到班表）、當天班表兩段以上才套；
        // 門市登入、舊值班頁、單段班＝跟 main 完全一樣（2026-11-20 複審）
        typeof reqGapLateDay_ === 'function' && typeof reqMgrActing_ === 'function' && reqMgrActing_(mgr, body) && reqGapLateDay_(date, body.sched_spans),
        ll);
      // 主管手動認定的遲到分鐘覆蓋系統判定（打卡沒入帳時系統算不出來）
      st = applyManualLate(st, body.late_min);
      return applyDupNote_(st, dupList);
    };
    statusText = statusFor(lateLead);
    periodsStr = rawPeriods.map(function (p) { return p.start + '-' + p.end; }).join(',');
    periodsMs = periods; punchMs = punchWithMs;
  }
  // 核定綁定申請單（2026-11-06）＋核定加嚴（2026-11-16 起，Requests.gs reqBindCheck_）：單對不上＝整天送不出；舊 Requests 沒有就不擋。
  // sched_day（那天班表 H／R／W）只有營運系統個人帳號代轉時才採信，由營運系統伺服器讀排班資料帶入、前端送的會被蓋掉
  // 第 4 批 A01（2026-12-02）：綁單檢查放行的「單據跟核定細項不一致」（Requests.gs reqBindCheck_ relaxed_out）；採用哪一次檢查的結果就用那一次的
  let docRel = [];
  if (typeof reqBindCheck_ === 'function' && !kzRevoke) {
    const acting = reqMgrActing_(mgr, body);
    const rel1 = [];
    const bindOpt = { leaves: leaves, trip_hours: tripHours, name: String(roster.name || ''), relaxed_out: rel1,
        rows: reqRowsAll || undefined,   // 上面待審檢查讀過的申請表，不再讀一次（2026-11-20）
        // 正職上班日滿 8 小時（2026-11-13）：正職與否、是不是支援帳號只信營運系統個人帳號代轉帶來的（伺服器讀排班與管理系統身分填）
        sched_ft: acting && body.sched_ft === true, sched_support: acting && typeof body.sched_support === 'boolean' ? body.sched_support : null,
        sched_hol_free: acting && body.sched_hol_free === true,   // 正職國定假日當天、假沒移走（2026-12-26，營運系統讀班表算好）：只跳過「不滿 8 小時要補假單」
        // 跨店加班歸屬（2026-11-18）：原單位打卡店代碼（營運系統讀排班帶入）、這家核定最早開始（支援兩家時數一樣算後上班那家）
        sched_home: acting && typeof body.sched_home === 'string' && /^[a-z]{1,8}$/.test(body.sched_home) ? body.sched_home : '',
        own_fs: rawPeriods && rawPeriods.length ? rawPeriods.reduce(function (m, p) { var x = /^(\d{1,2}):(\d{2})/.exec(String(p.start || '')); var v = x ? Number(x[1]) * 60 + Number(x[2]) : null; return v == null ? m : (m == null || v < m ? v : m); }, null) : null,
        sched_day: acting ? String(body.sched_day || '') : '', sched_spans: acting && Array.isArray(body.sched_spans) ? body.sched_spans : [], diff_reason: body.diff_reason, acting: acting,
        late_min: body.late_min,   // 主管認定的遲到分鐘：被免掉的遲到要有單（2026-11-15 考勤挑錯 B1）
        late_lead: lateLead,       // 上午整段沒到改算遲到（2026-11-26）：缺卡張數、核定比打卡多改用其餘段算，前導段分鐘當遲到
        kz: !!kzPlan,              // 認定曠職（2026-11-26）：通過 kzApprovePre_／Post_ 的曠職登記不要求假單（kzPlan 只在 0 個上班時段時成立，這時 lateLead 一定是 false）
        // 那天這位同仁「新手機待核准」的卡有幾張（2026-11-11 B35）：少卡被擋時訊息請主管先核准裝置
        pending_device: eventRows.filter(function (e) { return String(e.emp_id) === String(body.emp_id) && e.status === 'pending_device_approval' && tsDateStr(e.ts) === date; }).length };
    var tBd = Date.now();   // 只檢查分段計時（2026-12-14）：綁單檢查（最多叫 3 次）整段
    if (typeof chkTE_ === 'function') chkTE_('pre_bind', tBd - tHm);
    let bind = reqBindCheck_(ss, String(body.emp_id), date, approvedHours, periodsMs, lateLead && llSegsMs ? llSegsMs : punchMs, noPunchBreakWindow(date), bindOpt);
    // 第九輪／第十輪：照主線（還沒下班，或新規則那兩條判不過）、主線被擋時，訊息照新規則那份（例 12:47 到忘了下班卡：要 1 張下班忘打卡單，不是主線的 3 張；
    //   補了那張就視同已下班＝新規則，K3）；新規則這時判得過也不寫（照主線的送出一律不寫新規則）＝回主線的訊息
    if (bind && llBase && !lateLead && llSegsMs) {
      const bindNew = reqBindCheck_(ss, String(body.emp_id), date, approvedHours, periodsMs, llSegsMs, noPunchBreakWindow(date), Object.assign({}, bindOpt, { late_lead: true, relaxed_out: [] }));
      // 只在新規則那份「擋的規則不比主線多、要的忘打卡單比主線少」時才換訊息（其他情形照主線的訊息，跟主線逐字相同）
      const rulesOf = function (b) { return ((b && b.probs) || []).map(function (p) { return p.rule; }); };
      if (bindNew && rulesOf(bindNew).every(function (r) { return rulesOf(bind).indexOf(r) !== -1; })
          && bindNew.need && bind.need && Number(bindNew.need.miss_cards) < Number(bind.need.miss_cards)) bind = bindNew;
    }
    // 不變式的保險（2026-11-26 第六輪）：套了新規則還是被擋、同一份照主線卻過得了 → 照主線（上面不看班表的判斷擋不到、只差在班表放寬的那種）
    let relUsed = rel1;
    if (bind && lateLead && statusFor) {
      const rel0 = [];
      const bind0 = reqBindCheck_(ss, String(body.emp_id), date, approvedHours, periodsMs, punchMs, noPunchBreakWindow(date), Object.assign({}, bindOpt, { late_lead: false, relaxed_out: rel0 }));
      if (!bind0) { lateLead = false; statusText = statusFor(false); bind = null; relUsed = rel0; }
    }
    if (typeof chkTE_ === 'function') chkTE_('bind_total', Date.now() - tBd);
    if (bind) return bind;
    docRel = relUsed;
  }
  // 記進 approved 的 doc_flags（規則代碼，不含姓名與時間）：同一個代碼只記一次；沒有放行的＝空字串＝核定列跟以前一模一樣
  const docFlags = docRel.length ? JSON.stringify(docRel.map(function (x) { return x.code; }).filter(function (c, i, a) { return a.indexOf(c) === i; })) : '';
  // 只檢查不寫入（2026-11-14 考勤管理好上手第 1 項，營運系統 docs/duty-easy/）：上面所有檢查都跑過、會不會被擋已經知道，這裡停下、什麼都不寫
  if (body.dry_run === true) {
    const dry = { ok: true, dry_run: true, date: date, emp_id: body.emp_id, name: roster.name, periods: rawPeriods,
             approved_hours: approvedHours, leaves: leaves, status_text: statusText, late_lead: lateLead };   // late_lead：這份最後有沒有套新規則（第六輪，給對照測試看；畫面不用）
    if (kzPlan) dry.kz = { hours: kzPlan.hours };   // 認定曠職的試核定（放在 late_lead 後面；kzPlan 成立時 late_lead 一定是 false）
    if (kzRevoke) dry.kz_revoke = true;
    if (docFlags) { dry.doc_flags = JSON.parse(docFlags); dry.relaxed = docRel.map(function (x) { return { rule: x.rule, code: x.code, text: x.text }; }); }   // 第 4 批 A01：會先放行、核定後列入提醒的（沒有就不帶）
    return dry;
  }
  // 規則乙的競態（2026-11-21 出勤核定舊問題 3，Codex 20261121-rules-ab 問題 5）：開頭的待審檢查到這裡中間跑了一長串檢查，同仁可能剛好送出一張單
  //（送申請是在 ScriptLock 裡寫入的）。寫入前拿同一把鎖、鎖內重讀申請表再判一次，沒有待審才寫；搶不到回 busy、什麼都不寫。
  // 鎖只包最後這段（重讀＋寫 approved＋leave），照 docs/clock-to-mini/phase2-5-design.md §4.2-2。REQ_PEND_BLOCK=off 時不拿鎖＝完全退回舊行為。
  // 2026-11-21 P3-3（舊缺口 2「比版本與寫入沒在同一把鎖」併進這把鎖）：DUTY_VER_STRICT 或 DUTY_AUTH=mini 時（REQ_APPROVE_VER_LOCK_，
  // Requests.gs reqMgrApproveHomeRaw_ 設），有帶 base_ver 的核定在鎖內再比一次版本；REQ_PEND_BLOCK=off 時也照樣拿鎖。兩個都沒開＝跟 #195 一模一樣。
  const pendOn = !!(reqRowsAll && typeof reqPendBlockOn_ === 'function' && reqPendBlockOn_());
  const verLock = typeof REQ_APPROVE_VER_LOCK_ !== 'undefined' && REQ_APPROVE_VER_LOCK_ === true && typeof body.base_ver === 'string' && body.base_ver !== '' && typeof dutyVerGuard_ === 'function';
  const pendLock = pendOn || verLock || mSeq ? LockService.getScriptLock() : null;   // A1：正本旗標的核定一定拿鎖（防重複的查記號＋寫＋放記號要同一把）
  if (pendLock && !pendLock.tryLock(10000)) return { ok: false, error: 'busy', message: '系統忙碌，請再按一次' };
  let enteredAt, kzRevoked = null;
  try {
    if (mSeq && reqMSeqSeen_(date, String(body.emp_id), mSeq)) return reqMSeqDupRes_(ss, date, String(body.emp_id), mSeq);   // 搶鎖的空檔別的請求剛寫完
    if (pendLock && pendOn) {
      const pendAgain = reqPendBlock_(reqRows_(ss), String(body.emp_id), date);
      if (pendAgain) return pendAgain;
    }
    if (verLock) {
      const staleAgain = dutyVerGuard_(body, true);
      if (staleAgain) return staleAgain;
    }
    if (kzRevoke) {
      // 撤銷：那天這人的核定（approved）與請假登記（leave）整天搬到既有留底分頁 approved_revoked／leave_revoked（同作廢申請打回核定，
      //   Requests.gs reqRevokeFinal_：revoked_at＝何時、revoke_reason 寫誰撤銷），那天回到未核定＝跟從沒認定過一樣；薪資讀不到曠職列＝扣款與績效一併消失
      kzRevoked = reqRevokeFinal_(ss, String(body.emp_id), String(roster.name).trim(), date, KZ_REVOKE_WHY_ + '（' + actor + '）');
    } else {
    enteredAt = nowTaipeiIso();
    empIdColText_(approvedSheet);
    appendApprovedRow_(approvedSheet, [date, body.emp_id, roster.name, periodsStr, approvedHours, statusText, actor, enteredAt],
      rawPeriods.length ? dupList : [],
      rawPeriods.length && typeof reqCleanDiffReason_ === 'function' ? reqCleanDiffReason_(body.diff_reason) : '', docFlags);
    replaceLeaveRows(ss, date, String(roster.name), leaves);
    }
    if (mSeq) reqMSeqMark_(date, String(body.emp_id), mSeq);   // A1：寫完才記（寫失敗丟例外就不記）
  } finally { if (pendLock) pendLock.releaseLock(); }

  if (kzRevoke) {
    return { ok: true, date: date, emp_id: body.emp_id, name: roster.name, periods: [], approved_hours: '', leaves: [],
      leave_type: '', leave_hours: '', status_text: '', manager_name: actor, entered_at: '', dup_ignore: [],
      kz_revoked: true, revoked: kzRevoked };
  }

  const done = {
    ok: true, date: date, emp_id: body.emp_id, name: roster.name,
    periods: rawPeriods, approved_hours: approvedHours, leaves: leaves,
    leave_type: leaves[0] ? leaves[0].type : '', leave_hours: leaves[0] ? leaves[0].hours : '',
    status_text: statusText, manager_name: actor, entered_at: enteredAt,
    dup_ignore: rawPeriods.length ? dupList : [],
  };
  if (docFlags) done.doc_flags = JSON.parse(docFlags);   // 第 4 批 A01：這次先放行、已記進核定列的（沒有就不帶，回應跟以前一樣）
  if (kzPlan) {   // 句 8
    done.kz = { hours: kzPlan.hours };
    done.message = KZ_MSG_.ok.replace('{日期}', kzMd_(date)).replace('{N}', kzNum_(kzPlan.hours));
  }
  return done;
}

/** 'yyyy-MM-dd' 而且真的有這天（同 Requests.gs reqIsDate_）。 */
function isRealDateStr_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** 某人某天在 leave 分頁的列號（由上而下）。 */
function leaveRowsOf(ss, date, name) {
  const sheet = ss.getSheetByName('leave');
  if (!sheet) return [];
  return readSheetAsObjects(sheet).rows
    // 兩邊都去空白（2026-11-04 對抗驗證）：名冊姓名帶尾端空白時原本永遠對不到，重送核定請假列就越疊越多（薪資照列數加總、多扣）
    .filter(function (r) { return normCellDate(r['日期']) === date && String(r['姓名'] || '').trim() === String(name || '').trim(); })
    .map(function (r) { return r.__rowIndex; });
}

/**
 * 主管核定夾帶的請假註記寫回 leave 分頁（2026-10-26 起一天可以多種，一種一列）：
 * 同日同人既有的列全部刪掉，再照這次送出的假別一列一列加回去；送出空清單＝清掉（主管改回「無」重送）。
 * 含 Eason 手填的同日同人列——核定頁送出後以核定頁為準。leaves 每筆 {type, hours}，hours '' ＝時數欄留空。
 * 薪資（payCollect）、月表、出勤紀錄表本來就是逐列加總，同一天多列不用另外處理。
 */
function replaceLeaveRows(ss, date, name, leaves) {
  const sheet = ss.getSheetByName('leave');
  if (!sheet) return;
  const rows = leaveRowsOf(ss, date, name);
  for (let j = rows.length - 1; j >= 0; j--) sheet.deleteRow(rows[j]);   // 由下往上刪，列號不位移
  (leaves || []).forEach(function (x) { sheet.appendRow([date, name, x.type, x.hours === '' || x.hours == null ? '' : x.hours]); });
}

/* ============================================================
 * 出勤月表 — 純函式區
 * 只吃 plain object 陣列、回列陣列，不碰 SpreadsheetApp/Utilities，
 * 可直接用 node 載入本檔測試（本檔頂層無任何 GAS 呼叫）。
 * ============================================================ */

// in 配「16 小時內的下一筆 out」的配對視窗（小時）
// 2026-09-02 Eason 指定 12→16：長班（例 08:23–20:48＝12.4h）會超出 12 小時視窗，上下班
// 兩張卡被拆成孤兒卡 → 月表誤標「上班忘刷卡」、參考時數整天留白、計入異常筆數。
// 放寬前以三家店 7/1–9/2 全部 events 抽真 pairShifts 實跑比對：光復 777 筆與總部 3 筆
// 結果完全相同，央廚只多配成該長班一筆，且無任何原本配得上的段反而配不到。
// ⚠ 代價：忘打下班卡、隔天 12–16 小時內才補打的情形，會被配成一長段而非標忘刷卡
//    （歷史資料未發生過）。要再收緊改回此常數即可，不影響其他邏輯。
const MONTHLY_PAIR_WINDOW_HOURS = 16;
// 被拒的重複上班卡（rejected_duplicate 的 in）距開著的 in 達此分鐘數 → 視為忘打下班的斷點
// （見 pairShifts）。低於此門檻＝手滑連按，忽略不斷段。
const REJECTED_IN_BREAK_MIN = 60;
const REJECTED_IN_MISTAP_SEC = 120;  // 被擋的上班卡若在此秒數內就打了成功的下班卡 → 視為按錯鍵，忽略這張（不當新段起點）
const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];
// 「少刷N組卡」的字首。⚠ 宣告位置不可往後搬：ABNORMAL_CATEGORIES 是頂層 const、載入當下就求值，
// 放到它後面會 TDZ ReferenceError，整支 Code.gs 起不來。語意上它跟 NO_PUNCH_NOTE 同一組，
// 那邊留了指路註解。
const MISSING_GROUP_PREFIX = '第';
// 2026-09-29 Eason 指定：原本整天只標一句「少刷N組卡」，改成逐段標「第N段下班無打卡」
// 「第N段上班無打卡」——看表的人直接知道是哪一段少了哪一張卡。字首仍沿用這個常數，
// 所以 backfill 的「已經標過了」與 statusDiffIsOnlyMissingGroup 的比對不必改。
const SEG_MISS_OUT = '段下班無打卡';
const SEG_MISS_IN = '段上班無打卡';
const SEG_NUM_ZH = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
function segMissNote(no, tail) { return MISSING_GROUP_PREFIX + (SEG_NUM_ZH[no] || String(no)) + tail; }
// 備註欄中屬於「異常」的字樣（列入異常筆數統計、明細標紅）；假別不算異常
// 計入月表「異常筆數」的分類。2026-08-19 Eason 定義：忘刷卡、遲到、早退、病假、事假
// （＋沿用既有的新裝置待核准）。
// ⚠ 用「開頭比對」不是完全相等，因為這些字串都帶變動的尾巴：
//   遲到5分／早退10分（分鐘數）、病假2.5h（時數，沒填時數就只有「病假」）。
// ⚠ **計數單位是「天」不是「次」**（Eason 2026-08-19 定案）：某人某天只要命中下面任一類，
//   當天就算 **1 筆**，不管當天發生幾次、也不管同時命中幾類——遲到又早退、遲到又忘刷卡、
//   一天多段各自遲到，全部都是 1 筆。分類清單在這裡的作用是「判斷這天算不算異常」，
//   不再是計數單位。
// ⚠ 「超出範圍嘗試」不在這裡（Eason 指定）：那多半是同仁人在店裡、手機定位飄掉，
//   一天連按十幾次就把數字灌爆（A 君 8/11 一天 12 次），當異常看會失真。
// ⚠ 只列病假與事假：特休假／生理假／家庭照顧假／喪假／婚假是應有的假，不算異常。
// ⚠ 「有多出的打卡段」「上班中」不列入。
// ⚠ 「該段無打卡」（整天沒打卡、靠主管補核定）：2026-11-11 Eason 定（B04）＝也算異常 1 天，跟薪資一致
//   （薪資歸集 2026-11 起把這種日子算忘刷 1 天）。因為有生效日，不放在下面這張清單裡，
//   由 noPunchDayAbnormal_() 另外判斷（NO_PUNCH_ABNORMAL_FROM 起的日子才算，10 月以前的月表不變）。
const ABNORMAL_CATEGORIES = [
  { key: '上班忘刷卡', prefixes: ['上班忘刷卡'] },
  { key: '下班忘刷卡', prefixes: ['下班忘刷卡'] },
  // 「少刷N組卡」＝中間漏刷一組上下班卡（見 computeApprovalStatus）。本質就是忘刷卡，
  // 只是 pairShifts 從打卡事件看不出來、要靠核定時段比對才抓得到，所以跟上面兩類同等對待。
  { key: '段內無打卡', prefixes: [MISSING_GROUP_PREFIX] },
  { key: '遲到早退', prefixes: ['遲到', '早退'] },
  { key: '病假', prefixes: ['病假'] },
  { key: '事假', prefixes: ['事假'] },
  { key: '新裝置待核准', prefixes: ['新裝置待核准'] },
];
// 狀態欄要標紅字的：異常那組再加「超出範圍嘗試」——看得到當天有被擋過，只是不進統計。
const HIGHLIGHT_CATEGORIES = ABNORMAL_CATEGORIES.concat([
  { key: '超出範圍嘗試', prefixes: ['超出範圍嘗試'] },
]);

// 「該段無打卡」算異常的生效日（B04，2026-11-11 Eason 定）：比照薪資「2026-11 起算忘刷 1 天」，
// 看的是「那一天的日期」——10/31 以前的日子不算，重算舊月表數字不會變。
const NO_PUNCH_ABNORMAL_FROM = '2026-11-01';
/** 這天的核定狀態有「該段無打卡」（整項相等才算，同薪資 payNoPunchSeg_）而且日期在生效日以後 → true。
 *  出差（狀態是「出差」）、有打但被擋（「打卡未入帳，主管補登」）、整天請假（沒有核定時段）都不會是這個字樣。 */
function noPunchDayAbnormal_(dateStr, statusText) {
  if (String(dateStr || '') < NO_PUNCH_ABNORMAL_FROM) return false;
  return String(statusText || '').split('、').some(function (p) { return p.trim() === NO_PUNCH_NOTE; });
}

/**
 * 回傳這一格（某人某天）命中的異常類別清單（同類重複只出現一次）。
 * 異常筆數只看這個清單「是不是空的」——非空＝當天算 1 筆（以天計算，見上方常數說明）；
 * 清單本身留著是為了標紅字判斷，以及日後若要細分類別時不用重寫。
 * ⚠ 主管核定帶回的狀態是「多項用『、』串成一個字串」（例：'遲到5分、早退10分'），
 *   要先拆開再逐項比對，否則整串比不到任何開頭。
 */
function abnormalCategoriesOf(notes, categories) {
  const hit = {};
  (notes || []).forEach(function (note) {
    String(note).split('、').forEach(function (part) {
      const t = part.trim();
      if (!t) return;
      categories.forEach(function (c) {
        if (c.prefixes.some(function (pre) { return t.indexOf(pre) === 0; })) hit[c.key] = true;
      });
    });
  });
  return Object.keys(hit);
}

function tsMs(ts) { return new Date(String(ts)).getTime(); }
function tsDateStr(ts) { return String(ts).slice(0, 10); }
function tsHm(ts) { return String(ts).slice(11, 16); }
function pad2(n) { return ('0' + n).slice(-2); }

function lastDayOfMonth(ym) {
  const y = parseInt(ym.slice(0, 4), 10);
  const m = parseInt(ym.slice(5, 7), 10);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function prevYm(ym) {
  let y = parseInt(ym.slice(0, 4), 10);
  let m = parseInt(ym.slice(5, 7), 10) - 1;
  if (m === 0) { m = 12; y--; }
  return y + '-' + pad2(m);
}

/** 0=日 … 6=六（用 UTC 午夜算，避開時區位移） */
function weekdayOf(dateStr) {
  return new Date(dateStr + 'T00:00:00Z').getUTCDay();
}

/**
 * 核定工時（Eason 定案）：打卡時間「各自」取整到 15 分鐘刻度再相減，不是段長捨去——
 * 上班先捨秒、往「後」進位到刻度（11:02→11:15；剛好在刻度不動）；
 * 下班先捨秒、往「前」捨去到刻度（14:31→14:30）。
 * 每段＝取整後相減（取整後 out ≤ in 該段＝0），當日＝各段相加，跨夜段同規則。
 * 例：11:02–14:31＋17:05–21:44 → 3.25＋4.25 ＝ 7.5H。
 * （epoch 分鐘取整可對齊本地 15 分鐘刻度：epoch 起點在刻度上、+08:00 也是 15 的倍數。）
 */
function approvedHoursOfShift(inTs, outTs) {
  const inMin = Math.floor(tsMs(inTs) / 60000);   // 捨秒
  const outMin = Math.floor(tsMs(outTs) / 60000); // 捨秒
  const inGrid = Math.ceil(inMin / 15) * 15;      // 上班往後進位到刻度
  const outGrid = Math.floor(outMin / 15) * 15;   // 下班往前捨去到刻度
  return Math.max(0, (outGrid - inGrid) / 60);
}

/**
 * 打卡事件配對成班段。取 status='ok' 的 in/out 配對，另把 status='rejected_duplicate'
 * 的 in 當「新一段的實際起點」：同仁上班中途忘打下班、隔一段又打上班被交替防呆擋下——
 * 這筆雖被拒不算正式打卡，但系統有記到時間，代表前一段班已結束、新一段從這裡開始。
 * 用它把開著的 in 收成「下班忘刷卡」＋以它當新 open 起點，讓後面的 out 配成完整段
 * （不是把它當忘刷卡冤枉同仁，也不會 11:02 in 與 21:44 out 相距＜12h 被誤併成一長段）。
 * 依員工分組、時間排序，in 配「MONTHLY_PAIR_WINDOW_HOURS 小時內的下一筆 out」（途中遇到
 * 另一筆 in 就斷）；被拒 in 距開著的 in ≥ REJECTED_IN_BREAK_MIN 分鐘才視為換段（低於＝手滑連按，忽略）。
 * 回傳 { shifts:[{emp_id,in_ts,out_ts}], unmatchedIns:[event], unmatchedOuts:[event] }。
 */
function pairShifts(events) {
  const byEmp = {};
  events.forEach(function (e) {
    const st = String(e.status);
    const isOk = st === 'ok' && (e.type === 'in' || e.type === 'out');
    const isBreakMark = st === 'rejected_duplicate' && e.type === 'in';
    if (!isOk && !isBreakMark) return;
    const k = String(e.emp_id);
    (byEmp[k] = byEmp[k] || []).push(e);
  });

  const shifts = [];
  const unmatchedIns = [];
  const unmatchedOuts = [];
  const openIns = [];   // 每個人「最後還開著」的那張上班卡（後面沒有任何算數的卡；B34 用來判斷是不是還在上班）

  Object.keys(byEmp).forEach(function (emp) {
    const evs = byEmp[emp].slice().sort(function (a, b) { return tsMs(a.ts) - tsMs(b.ts); });
    let open = null;
    evs.forEach(function (e, i) {
      if (String(e.status) === 'rejected_duplicate') {
        // 按錯鍵：他要下班卻按到上班，被擋下後很快就改按了下班（中間可能還連按了幾次上班）。
        // 這張不是新一段的起點——忽略它，讓那張下班卡跟原本開著的上班卡配成完整一段。
        // 只在「已經有開著的上班卡」時才忽略，否則後面那張下班卡會配不到人。
        let nx = null;
        for (let j = i + 1; j < evs.length; j++) {
          if (String(evs[j].status) === 'rejected_duplicate') continue;  // 連按，繼續往後找
          nx = evs[j]; break;
        }
        if (open && nx && nx.type === 'out' && String(nx.status) === 'ok' &&
            tsMs(nx.ts) - tsMs(e.ts) <= REJECTED_IN_MISTAP_SEC * 1000) {
          return;
        }
        // 被擋的重複上班卡：距開著的 in ≥ 門檻 → 前段忘打下班（收未配對），以本卡當新段起點。
        // 未達門檻＝手滑連按，忽略（open 不變）。
        // 沒有開著的 in → 忽略（2026-11-11 B09）。原本「防禦性」拿它當新段起點，但 2026-11-02 起同一種卡只在
        // 10 分鐘內擋，被擋的重複卡前面一定有一張算數的上班卡；那張若不是成功的卡（新手機待核准後來被拒、
        // 或同一秒兩筆同時到、被擋的這筆先寫進表），拿被擋的卡當起點就會變出假的「下班忘刷卡」或假的一整段。
        if (!open) {
          return;
        } else if (tsMs(e.ts) - tsMs(open.ts) >= REJECTED_IN_BREAK_MIN * 60000) {
          unmatchedIns.push(open);
          open = e;
        }
        return;
      }
      if (e.type === 'in') {
        if (open) unmatchedIns.push(open); // 途中遇到另一筆 in → 前一筆 in 斷掉
        open = e;
      } else if (open && tsMs(e.ts) - tsMs(open.ts) <= MONTHLY_PAIR_WINDOW_HOURS * 3600000) {
        shifts.push({ emp_id: emp, in_ts: String(open.ts), out_ts: String(e.ts) });
        open = null;
      } else {
        if (open) { unmatchedIns.push(open); open = null; } // out 超過視窗 → in 也配不到
        unmatchedOuts.push(e);
      }
    });
    if (open) { unmatchedIns.push(open); openIns.push(open); }
  });

  return { shifts: shifts, unmatchedIns: unmatchedIns, unmatchedOuts: unmatchedOuts, openIns: openIns };
}

/* ── 上班中（B34，2026-11-11 Eason 定：上班卡之後 16 小時內都算上班中）──────────────────
 * 沒配到下班卡、而且是這個人最後一張卡的上班卡（pairShifts 的 openIns），距離現在還在打卡配對的上限
 * （MONTHLY_PAIR_WINDOW_HOURS，16 小時）以內 → 不論日期都算「上班中」：不標下班忘刷卡、不算異常、
 * 參考時數照上班中的算法（只加已完成的班段）。超過 16 小時還沒有下班卡才標「下班忘刷卡」。
 * 原本只認「日期是今天」，跨夜班 22:00 上班的人過了午夜就先被標異常。
 * 同仁頁最近幾天與今日時數、主管頁、月表、核定狀態、少幾張卡（Requests.gs reqWorkingSegs_）都用這一支判斷。
 * 「今天沒配對的上班卡＝上班中」的舊規則照舊保留（當天中途漏刷的那張，隔天才標忘刷）。
 * ⚠ 薪資歸集（Payroll.gs）還是只認「今天」——跨夜班凌晨當下去看薪資會先多算一次忘刷，打了下班卡就會自己消失。 */
const WORKING_NOTE = '上班中';
function inStillWorking_(inTs, nowMs) {
  const age = (nowMs == null ? Date.now() : nowMs) - tsMs(inTs);
  return age >= 0 && age <= MONTHLY_PAIR_WINDOW_HOURS * 3600000;
}
/** 這張沒配對的上班卡是不是「還在上班」：是 pairShifts 回的 openIns 之一、而且還在 16 小時內。 */
function openInWorking_(paired, e, nowMs) {
  return (paired.openIns || []).indexOf(e) !== -1 && inStillWorking_(e.ts, nowMs);
}
/** dayPunchSegments 的結果裡，這天還在上班的那張上班卡的 HH:mm；沒有就回 null。 */
function workingInHm_(punch, nowMs) {
  return punch && punch.open_in_ts && inStillWorking_(punch.open_in_ts, nowMs) ? tsHm(punch.open_in_ts) : null;
}
/** 把「還在上班」的那張上班卡在帶毫秒的打卡段（{inMs,outMs}）上標 working:true（computeApprovalStatus、reqWorkingSegs_ 會看）。 */
function markWorkingSeg_(punch, dateStr, segs, nowMs) {
  const hm = workingInHm_(punch, nowMs);
  if (!hm) return segs;
  const ms = hmToMs(dateStr, hm);
  segs.forEach(function (x) { if (x.outMs == null && x.inMs === ms) x.working = true; });
  return segs;
}
/** 已核准的「整段沒打」忘打卡單（miss_type both）緊接在實際打卡後面／前面 → 在那段打卡上標 missAfter／missBefore（{to:一路接到幾點, gaps:依序經過的空檔，含長度 0}）。
 *  主管 2026-12-30：這種日子不算早退（對稱：不算遲到）、算忘刷 1 天；只有 computeApprovalStatus 看這兩個標記，inMs／outMs 不動（綁單、缺卡張數照舊）。
 *  緊接＝相隔 0～SHORT_GAP_JOIN_MS；單子後面又緊接打卡就一路接下去。用到的空檔記在 gaps，一天累計上限（主管 2026-12-30「一天累計 15 分鐘，比照 12/24」）在 computeApprovalStatus 最後看。
 *  單子跟當天任何一段打卡（單張卡看那一點）重疊＝整張不算、照改之前（送單時不收，但核准後才入帳的卡會造成；剛好相接不算重疊）。
 *  okRows＝這天這位同仁已核准的申請（待審、作廢由呼叫端濾掉）；補單張的 in／out／break 不看。
 *  manualLate＝主管這天有認定遲到分鐘：遲到那側已由主管決定，不標 missBefore（否則會多出一天忘刷），那側的空檔也就不占額度。
 *  eventRows＝算這天打卡段用的同一份打卡：重疊檢查連前一天、後一天的打卡段一起看（打卡段照上班卡日期歸屬，隔天凌晨才上班、或前一天跨夜到今天早上的，不在 segs 裡）。
 *  shortcut: 跨午夜（或 06:00 前開始）的核定時段不套、照改之前（computeApprovalStatus 的 periodInDay_，界線同 shortGapChain_）；2026-10～12 三千多筆核定只有 3 筆跨夜、沒有跨夜的補單，常態排跨夜班時再做。
 *  shortcut: 中途離開比照遲到（REQ_GAP_LATE_FROM，gapLateSpan_）的日子只看頭尾；夾在兩段打卡中間的單子不抵那段中途離開，要抵時再改 gapLateSpan_。 */
function markMissAdj_(segs, okRows, date, manualLate, eventRows) {
  const rows = (okRows || []).filter(function (r) { return r.kind === 'miss' && String(r.miss_type) === 'both'; });
  if (!rows.length || typeof reqSegsWithMiss_ !== 'function') return segs;
  const pair = function (x) { return [x.inMs, x.outMs]; }, flip = function (x) { return [-x[1], -x[0]]; };
  const all = [-1, 1].reduce(function (a, n) {
    const d = addDaysStr(date, n);
    return a.concat(dayPunchSegments(eventRows, rows[0].emp_id, d).segments.map(function (x) {
      return { inMs: x.in ? hmToMs(d, x.in) : null, outMs: x.out ? hmToMs(x.cross ? addDaysStr(d, 1) : d, x.out) : null };
    }));
  }, segs);
  const slips = reqSegsWithMiss_([], rows, date).map(pair).filter(function (y) {
    return !all.some(function (x) { return (x.inMs == null ? x.outMs : x.inMs) < y[1] && (x.outMs == null ? x.inMs : x.outMs) > y[0]; });
  });
  const cards = segs.filter(function (x) { return x.inMs != null && x.outMs != null; }).map(pair);
  const reach = function (t, sl, cs) {      // 從 t 往後接：第一個一定要是單子，之後單子或打卡都可以
    let to = t;
    const gaps = [];
    for (;;) {
      const x = (gaps.length ? sl.concat(cs) : sl).filter(function (y) { return y[1] > y[0] && y[0] >= to && y[0] - to <= SHORT_GAP_JOIN_MS; })
        .sort(function (y, z) { return y[0] - z[0] || z[1] - y[1]; })[0];      // 先接最近的，結果不隨申請表的列順序變
      if (!x) return gaps.length ? { to: to, gaps: gaps } : null;
      gaps.push([to, x[0]]);
      to = x[1];
    }
  };
  segs.forEach(function (s) {
    const a = s.outMs == null ? null : reach(s.outMs, slips, cards);
    const b = s.inMs == null || manualLate ? null : reach(-s.inMs, slips.map(flip), cards.map(flip));      // 往前接＝時間反過來往後接
    if (a) s.missAfter = a;
    if (b) s.missBefore = { to: -b.to, gaps: b.gaps.map(flip) };
  });
  return segs;
}

/* ── 主管認定的重複打卡（2026-11-06 Eason）──────────────────────────────
 * 10 分鐘鎖過後同一顆鍵可以再按（例：17:26 上班、17:55 又按上班、21:00 下班），
 * 系統照規則會把 17:26 當成「下班忘刷卡」。店長在考勤管理看到這組卡時可以選「以哪張為準」，
 * 沒被選的那張存進核定紀錄的 dup_ignore 欄（JSON 陣列，放打卡時間 ts），
 * 之後所有配對（打卡段、遲到早退、月表、薪資忘刷次數）都當那張不存在。
 * ‧只限同一天、同一型、相鄰（中間沒有另一型的成功卡）、間隔 DUP_PUNCH_MAX_MIN 分鐘內的成功卡。
 * ‧events 一律不改：認定只存在核定紀錄裡，核定重送就能改選或取消。
 * ‧不選＝照原本規則（算忘刷）。 */
const DUP_PUNCH_MAX_MIN = 60;
const DUP_PUNCH_NOTE = '主管認定重複打卡';

/** 核定紀錄 dup_ignore 欄 → ts 字串陣列（空白、壞掉都回 []）。 */
function dupIgnoreList_(v) {
  if (Array.isArray(v)) return v.map(function (x) { return String(normCellTs(x)); }).filter(Boolean);
  const s = String(v || '').trim();
  if (!s) return [];
  try {
    const a = JSON.parse(s);
    return Array.isArray(a) ? a.map(function (x) { return String(x); }).filter(Boolean) : [];
  } catch (e) { return []; }
}

/** 全部核定紀錄（每天每人取最新那筆）裡被認定重複的卡 → { 'emp|ts': true }。 */
function dupIgnoreSet_(approvedMap) {
  const set = {};
  Object.keys(approvedMap || {}).forEach(function (d) {
    Object.keys(approvedMap[d] || {}).forEach(function (emp) {
      dupIgnoreList_(approvedMap[d][emp].dup_ignore).forEach(function (ts) { set[String(emp) + '|' + ts] = true; });
    });
  });
  return set;
}

/** 把被認定重複的卡從 events 拿掉（回新陣列；沒有認定就原樣回傳）。 */
function dropDupIgnored_(events, set) {
  if (!set || !Object.keys(set).length) return events;
  return events.filter(function (e) { return !set[String(e.emp_id) + '|' + String(normCellTs(e.ts))]; });
}

/**
 * 某人某天可以讓主管認定的重複卡組：[{type, cards:[{ts, hm}]}]（cards 依時間，至少 2 張）。
 * 用原始 events 算（不先拿掉已認定的），主管重開那天才看得到原本的選項。
 * 歸日：上班卡組歸第一張那天；下班卡組歸它前面最近那張成功上班卡那天（跨夜班的凌晨下班卡歸前一天），沒有就歸自己那天。
 */
function dupPunchGroups_(eventRows, empId, dateStr) {
  const lo = addDaysStr(dateStr, -1);
  const hi = addDaysStr(dateStr, 1);
  const oks = eventRows.filter(function (e) {
    const d = tsDateStr(normCellTs(e.ts));
    return String(e.emp_id) === String(empId) && String(e.status) === 'ok' &&
      (e.type === 'in' || e.type === 'out') && d >= lo && d <= hi;
  }).map(function (e) { return { ts: String(normCellTs(e.ts)), type: e.type }; })
    .sort(function (a, b) { return tsMs(a.ts) - tsMs(b.ts); });
  const groups = [];
  let cur = null;
  oks.forEach(function (e, i) {
    const prev = i > 0 ? oks[i - 1] : null;
    if (cur && prev && prev.type === e.type && tsMs(e.ts) - tsMs(prev.ts) <= DUP_PUNCH_MAX_MIN * 60000) {
      cur.cards.push(e);
    } else {
      cur = { type: e.type, cards: [e], at: i };
      groups.push(cur);
    }
  });
  return groups.filter(function (g) { return g.cards.length >= 2; }).filter(function (g) {
    let day = tsDateStr(g.cards[0].ts);
    if (g.type === 'out') {
      for (let j = g.at - 1; j >= 0; j--) {
        if (oks[j].type !== 'in') continue;
        if (tsMs(g.cards[0].ts) - tsMs(oks[j].ts) <= MONTHLY_PAIR_WINDOW_HOURS * 3600000) day = tsDateStr(oks[j].ts);
        break;
      }
    }
    return day === dateStr;
  }).map(function (g) {
    return { type: g.type, cards: g.cards.map(function (c) { return { ts: c.ts, hm: tsHm(c.ts) }; }) };
  });
}

/** 主管送來的 dup_ignore 是否合法：每張都要屬於那天的某組重複卡，而且每組至少留一張。回 null＝合法，否則回錯誤字句。 */
function dupIgnoreInvalid_(groups, list) {
  const left = {};
  groups.forEach(function (g, gi) { left[gi] = g.cards.length; });
  for (let i = 0; i < list.length; i++) {
    let gi = -1;
    groups.forEach(function (g, k) { if (g.cards.some(function (c) { return c.ts === list[i]; })) gi = k; });
    if (gi === -1) return '這天沒有 ' + tsHm(list[i]) + ' 這組重複打卡，請重新整理再選';
    left[gi]--;
    if (left[gi] < 1) return '同一組重複打卡至少要留一張';
  }
  return null;
}

/** 狀態字串補上（或換掉）「主管認定重複打卡（17:55）」；沒有認定就拿掉舊的。 */
function applyDupNote_(statusText, list) {
  const parts = String(statusText || '').split('、').filter(function (x) {
    return x && x.indexOf(DUP_PUNCH_NOTE) !== 0;
  });
  if (list && list.length) {
    const hms = list.slice().sort().map(function (ts) { return tsHm(ts); });
    if (parts.length === 1 && parts[0] === '正常') parts.length = 0;
    parts.push(DUP_PUNCH_NOTE + '（' + hms.join('／') + '）');
  }
  return parts.length ? parts.join('、') : '正常';
}

/** 寫一列核定紀錄：照實際表頭放，沒有 dup_ignore 表頭就先補在最右邊（舊試算表只有 8 欄）。 */
/** 重算寫回時要不要把舊列的 doc_flags 帶到新列（第 4 批 A01）：開關 REQ_RELAX_DOC 開才帶；關／沒設＝跟改之前一樣不帶（2026-12-03 Codex 擋項 4） */
function docFlagsCarry_(rec) {
  return typeof reqRelaxOn_ === 'function' && reqRelaxOn_('REQ_RELAX_DOC') ? String((rec && rec.doc_flags) || '') : '';
}
function appendApprovedRow_(sheet, row8, dupList, diffReason, docFlags) {
  const hasDup = !!(dupList && dupList.length), reason = String(diffReason || ''), flags = String(docFlags || '');
  if (!hasDup && !reason && !flags) { sheet.appendRow(row8); return; }   // 沒有認定、沒有原因、沒有先放行的單據不符＝跟以前一模一樣，不碰表頭
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const heads = (sheet.getRange(1, 1, 1, lastCol).getValues()[0] || []).map(String);
  const colOf = function (name) {
    let at = heads.indexOf(name);
    if (at === -1) {
      at = heads.length;
      while (at > 0 && !heads[at - 1]) at--;   // 跳過右邊空白表頭
      // doc_flags（2026-12-02 第 4 批 A01）不在 APPROVED_HEADERS（新建分頁的表頭不變）：排在 diff_reason 後面
      at = Math.max(at, APPROVED_HEADERS.indexOf(name) >= 0 ? APPROVED_HEADERS.indexOf(name) : APPROVED_HEADERS.length);
      sheet.getRange(1, at + 1).setValue(name);
      heads[at] = name;
    }
    return at;
  };
  const row = row8.slice();
  const put = function (name, v) { const at = colOf(name); while (row.length < at) row.push(''); row[at] = v; };
  put('dup_ignore', hasDup ? JSON.stringify(dupList) : '');
  if (reason) put('diff_reason', reason);
  if (flags) put('doc_flags', flags);
  sheet.appendRow(row);
}

/* ---- 值班主管核定用的純函式（2026-07-13 新增，供 handleMgrDay/handleMgrApprove/buildMonthlySheet 共用） ---- */

/** dateStr 'yyyy-MM-dd' 位移 n 天（純日期運算，避開時區位移）。 */
function addDaysStr(dateStr, n) {
  const ms = new Date(dateStr + 'T00:00:00Z').getTime() + n * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** 'yyyy-MM-dd' + 'HH:mm' → 該台北時刻的 epoch ms（明寫 +08:00，不依賴專案時區設定）。 */
function hmToMs(dateStr, hm) {
  return new Date(dateStr + 'T' + hm + ':00+08:00').getTime();
}

/**
 * 單一員工單一天的打卡段（給 mgr_day/mgr_approve 用，沿用 pairShifts）。
 * 事件往前後各多抓 1 天供跨夜配對，只回傳歸屬 dateStr 這天的班段。
 * 回傳 { segments:[{in,out,cross}]（未配對一端為 null）, reference（已完成時段小時數，2 位小數）,
 *         open_in_ts（這天「最後還開著」的那張上班卡的時間，沒有就 null；是不是還在上班由 workingInHm_ 看現在時間決定，B34）}。
 */
function dayPunchSegments(eventRows, empId, dateStr) {
  const lo = addDaysStr(dateStr, -1);
  const hi = addDaysStr(dateStr, 1);
  const evs = eventRows.filter(function (e) {
    return String(e.emp_id) === String(empId) && tsDateStr(e.ts) >= lo && tsDateStr(e.ts) <= hi;
  });
  const paired = pairShifts(evs);
  const segments = [];
  let reference = 0;

  paired.shifts.forEach(function (s) {
    const d = tsDateStr(s.in_ts);
    if (d !== dateStr) return;
    segments.push({ sortMs: tsMs(s.in_ts), in: tsHm(s.in_ts), out: tsHm(s.out_ts), cross: tsDateStr(s.out_ts) !== d });
    reference += approvedHoursOfShift(s.in_ts, s.out_ts);
  });
  let openInTs = null;
  paired.unmatchedIns.forEach(function (e) {
    if (tsDateStr(e.ts) !== dateStr) return;
    segments.push({ sortMs: tsMs(e.ts), in: tsHm(e.ts), out: null, cross: false });
    if (paired.openIns.indexOf(e) !== -1) openInTs = String(e.ts);
  });
  paired.unmatchedOuts.forEach(function (e) {
    // 凌晨 06:00 以前的孤單下班卡＝前一天的跨夜班（2026-11-10 Eason，同 Requests.gs REQ_EARLY_OUT_HM）
    const d = loneOutDate_(e.ts);
    if (d !== dateStr) return;
    segments.push({ sortMs: tsMs(e.ts), in: null, out: tsHm(e.ts), cross: d !== tsDateStr(e.ts) });
  });

  segments.sort(function (a, b) { return a.sortMs - b.sortMs; });
  segments.forEach(function (s) { delete s.sortMs; });
  return { segments: segments, reference: Math.round(reference * 100) / 100, open_in_ts: openInTs };
}

/**
 * 判斷某天參考時數是否該留白（A3：與出勤月表「當天只要有任一筆忘刷卡→整天留空白」同一規則，
 * 套到 my_recent／mgr_day——抽共用 helper、禁止各自重寫判斷）。只吃已算好的 segments
 * （dayPunchSegments／buildRecentDays 產生的 {in,out,cross} 陣列，未配對一端為 null），
 * 不重新讀事件：
 *   有任一筆未配對 out（in 為 null，即「上班忘刷卡」）→ 恆不完整；
 *   有任一筆未配對 in（out 為 null，即「下班忘刷卡」）且 dateStr 不是今天 → 不完整；
 *   dateStr 是今天的未配對 in → 上班中，不算不完整（a872de4 規則，月表已如此）。
 *   workingHm（選填，B34）＝這天還在上班的那張上班卡的 HH:mm（16 小時內、後面沒有別的卡）→ 那一張不算忘刷，不論日期。
 * ⚠ 月表 buildMonthlySheet 因 segments 結構不同（{sortMs,text}）無法呼叫本函式，
 *   在 unmatchedIns/unmatchedOuts 兩段維護著同一規則的 inline 版——改這裡必同步改那裡。
 */
function dayReferenceIncomplete(segments, dateStr, todayStr, workingHm) {
  const hasForgotOut = segments.some(function (s) { return s.in === null; });
  const hasForgotIn = segments.some(function (s) { return s.out === null && !(workingHm && s.in === workingHm); });
  return hasForgotOut || (hasForgotIn && dateStr !== todayStr);
}

/** mgr_day 的 reference 規則（已完成時段 15 分鐘取整加總；忘刷卡整天留白＝null）。handleMgrDay 與 att_digest_data 共用。 */
function dayReferenceHours_(punch, dateStr, todayStr) {
  return dayReferenceIncomplete(punch.segments, dateStr, todayStr, workingInHm_(punch)) ? null : punch.reference;
}

/**
 * 比對主管輸入時段 vs 打卡段，回傳狀態字串（'正常' 或以「、」串接的異常註記）。
 * 規則（無寬限）：每個輸入時段找重疊最大的打卡段；in 晚於時段起點→「遲到X分」；
 * out 早於時段終點→「早退X分」；早到晚走不標記。該段完全找不到重疊打卡→「該段無打卡」。
 * 打卡的完整段（in+out 皆有）多於被用掉的輸入段數→再加一句「有多出的打卡段」。
 * 反向（2026-09-21 新增）：中間有間隔的兩個輸入段配到**同一條**打卡段→「少刷N組卡」。
 * @param {Array} periods [{startMs,endMs}]
 * @param {Array} punchSegments dayPunchSegments().segments 各自加上 inMs/outMs（未配對為 null）
 */
// 「核定時段對不到打卡段」有兩種成因，措辭要分開（2026-08-19 Eason 指定）：
//   1. 同仁有打，但那天的卡整批沒入帳（超出範圍／新裝置待核准）→ 不是他沒打，是系統沒收
//   2. 真的沒打（忘刷卡）→ 沿用原本的說法
// 分辨依據＝當天有沒有 status!=='ok' 的事件（與 mgr_day 的 attempts 同一口徑）。
const NO_PUNCH_NOTE = '該段無打卡';
// 「少刷N組卡」的字首 MISSING_GROUP_PREFIX 宣告在 ABNORMAL_CATEGORIES 上方（載入順序所迫，見那裡）。
const MANUAL_LATE_MARK = '(認定)';   // 主管手動填的遲到，與系統比對出來的區分
const NO_LATE_NOTE = '主管認定不計遲到';   // 系統判有遲到、但主管判定不算（填 0 觸發）
const TRIP_NOTE = '出差';   // 出差當天打不了卡，狀態標這個而不是「該段無打卡」
const GAP_LATE_NOTE = '中途離開';   // 2026-11-20 二段班中途離開比照遲到：狀態多一項「中途離開N分」（分鐘已含在遲到N分裡）

/** 主管手動認定的遲到分鐘，覆蓋進狀態字串（2026-09-01）。
 *
 *  為什麼需要：打卡被擋（超出範圍）或整批未入帳時，系統**沒有進場時間可以比對**，
 *  computeApprovalStatus 只會標「打卡未入帳，主管補登」——那天實際遲到幾分鐘算不出來，
 *  遲到不計薪就扣不到。主管是當場看到人幾點到的人，由他填最準。
 *
 *  刻意寫進 status_text 而不是另開欄位：payCollect 已經在解析「遲到N分」了
 *  （split('、') 後逐項比對），寫進去就自動流進薪資，歸集邏輯一行都不用改。
 *  標「(認定)」是為了讓月表看得出這筆是人工填的、不是系統比對出來的。
 *
 *  規則：手動填了就以手動為準——把系統自動判的「遲到N分」換掉，其餘註記（早退、
 *  未入帳、有多出的打卡段…）原樣保留。填 0 或留空＝不覆蓋，用系統的。
 */
function applyManualLate(statusText, lateMin) {
  const raw = String(lateMin == null ? '' : lateMin).trim();
  if (raw === '') return statusText;           // 留空＝不覆蓋，用系統自動判的
  // 2026-11-11（B21）：先取整再判斷。原本 0.4 不等於 0、又被四捨五入成「遲到0分(認定)」，月表算 1 天異常。
  const rawN = Number(raw);
  if (!isFinite(rawN) || rawN < 0) return statusText;   // 負數先擋（-0.4 取整後是 0，不可以被當成「填 0」）
  const n = Math.round(rawN);
  const kept = String(statusText || '').split('、')
    .filter(function (x) { return x && x.indexOf('遲到') !== 0; });
  if (n === 0) {
    // 填 0＝主管認定不算遲到（例：交通事故、店裡臨時交辦）。
    // 系統判的「遲到N分」被移除，那天就不會因遲到計缺勤、也不會扣遲到的錢。
    // 標一句話留痕，否則月表上看起來像系統沒抓到。
    kept.push(NO_LATE_NOTE);
  } else {
    kept.push('遲到' + n + '分' + MANUAL_LATE_MARK);
  }
  const out = kept.filter(function (x) { return x !== '正常'; });
  return out.length ? out.join('、') : '正常';
}

/** 主管認定的遲到分鐘上限：一天 1440 分。 */
const MANUAL_LATE_MAX_MIN = 1440;
/**
 * 遲到分鐘欄填的值能不能收：留空＝可以（用系統判的）；其他一定要是 0～1440 的整數。
 * 2026-11-15（Eason 定）：負數、小數、不是數字也直接退回（原本 B21 是忽略或取整），免得主管以為有填進去。
 * 回傳 '' ＝可以收；否則回給主管看的原因。
 */
function manualLateProblem_(lateMin) {
  const raw = String(lateMin == null ? '' : lateMin).trim();
  if (raw === '') return '';
  const n = (typeof lateMin === 'number' || typeof lateMin === 'string') ? Number(raw) : NaN;
  if (!isFinite(n) || n < 0 || Math.floor(n) !== n) return '遲到分鐘要填 0 以上的整數，請確認';
  if (n > MANUAL_LATE_MAX_MIN) return '遲到分鐘最多 ' + MANUAL_LATE_MAX_MIN + ' 分（一天），請確認';
  return '';
}


/** 某人某天在 leave 分頁是不是登記了出差。⚠ leave 分頁是中文欄位（日期／姓名／假別／時數）。 */
function isTripDay(ss, dateStr, name) {
  try {
    const sh = ss.getSheetByName('leave');
    if (!sh) return false;
    return readSheetAsObjects(sh).rows.some(function (l) {
      return normCellDate(l['日期']) === dateStr
          && String(l['姓名'] || '').trim() === String(name || '').trim()
          && String(l['假別'] || '').trim() === TRIP_NOTE;
    });
  } catch (e) { return false; }
}
const NOT_RECORDED_NOTE = '打卡未入帳，主管補登';

/** 某人某天「送出了但沒入帳」的打卡筆數（status!=='ok'，含超出範圍與待核准，與 mgr_day 的 attempts 同口徑）。 */
function unrecordedAttemptCount(eventRows, empId, dateStr) {
  let n = 0;
  eventRows.forEach(function (e) {
    if (String(e.emp_id) !== String(empId)) return;
    if (tsDateStr(e.ts) !== dateStr) return;
    if (String(e.status) !== 'ok') n++;
  });
  return n;
}

/**
 * 某人某天「真的沒入帳」的打卡筆數：送出了、沒成功，而且之後也沒有補成功（2026-11-11 B08）。
 * 核定狀態用這個判斷要不要寫「打卡未入帳，主管補登」。不算的兩種：
 *   連按被擋（rejected_duplicate）——前面那張同型的卡已經成功；
 *   剛打完卡 10 分鐘內按到另一顆被擋（rejected_too_soon，2026-11-11 B33）——手滑，前面那張卡已經算數；
 *   被擋之後 10 分鐘內同一種卡重按成功（例：定位飄掉、走近一點再按一次）。
 * 原本只要當天有任何一筆沒成功的卡就整天當成「未入帳」，多按一下，遲到分鐘與忘刷就都不見了。
 * 主管頁顯示的嘗試次數仍用 unrecordedAttemptCount（每一筆都列出來）。
 */
const ATTEMPT_RETRY_OK_MS = 10 * 60000;
function unresolvedAttemptCount_(eventRows, empId, dateStr) {
  const mine = eventRows.filter(function (e) { return String(e.emp_id) === String(empId); });
  let n = 0;
  mine.forEach(function (e) {
    if (tsDateStr(e.ts) !== dateStr) return;
    const st = String(e.status);
    if (st === 'ok' || st === 'rejected_duplicate' || st === 'rejected_too_soon') return;
    const t = tsMs(e.ts);
    const retried = mine.some(function (x) {
      const d = tsMs(x.ts) - t;
      return String(x.status) === 'ok' && String(x.type) === String(e.type) && d > 0 && d <= ATTEMPT_RETRY_OK_MS;
    });
    if (!retried) n++;
  });
  return n;
}

/**
 * 該店「不打卡休息帶」在指定日期的毫秒區間；沒設定回 null。
 * 只給「少刷N組卡」用。呼叫端一律傳這個進 computeApprovalStatus，不要各自算。
 */
function noPunchBreakWindow(date) {
  const bs = String(CONFIG.NO_PUNCH_BREAK_START || '').trim();
  const be = String(CONFIG.NO_PUNCH_BREAK_END || '').trim();
  if (!bs || !be) return null;
  const startMs = hmToMs(date, bs);
  let endMs = hmToMs(date, be);
  if (endMs <= startMs) endMs += 24 * 3600000;   // 跨夜休息帶（目前沒有，但別讓它變成負區間）
  return { startMs: startMs, endMs: endMs };
}

/** 兩段核定之間的空檔，是不是該店那段「規定不打卡」的休息造成的（有重疊就算）。 */
function gapExplainedByBreak(gapStartMs, gapEndMs, breakWindow) {
  if (!breakWindow) return false;
  return gapStartMs < breakWindow.endMs && gapEndMs > breakWindow.startMs;
}

// 只打了一張卡的段落歸給核定時段（前後 4 小時內，同 Requests.gs REQ_BIND_NEAR_MS）。2026-11-10 Eason：整天一起找配到最多張、
// 總距離最小的配法（不再先到先配）；有的時段完全沒卡也照樣採用，那段自己標上班、下班都沒打。卡太多（>8 張）不配。
const LONE_CARD_NEAR_MS = 4 * 3600000;
const LONE_EARLY_OUT_HM = '06:00';
/** 孤單下班卡歸哪一天：凌晨 06:00 以前算前一天的跨夜班（2026-11-10 Eason；核定狀態、月表、薪資、申請單同一口徑） */
function loneOutDate_(ts) { const d = tsDateStr(ts); return tsHm(ts) <= LONE_EARLY_OUT_HM ? addDaysStr(d, -1) : d; }
const SEG_FORGOT_OUT = '段下班忘刷卡';
const SEG_FORGOT_IN = '段上班忘刷卡';
function loneCardsForPeriods_(periods, fullSegs, punchSegments) {
  const open = [];
  periods.forEach(function (p, pi) {
    if (!fullSegs.some(function (s) { return Math.min(p.endMs, s.outMs) - Math.max(p.startMs, s.inMs) > 0; })) open.push(pi);
  });
  const cards = punchSegments.filter(function (s) { return (s.inMs == null) !== (s.outMs == null); });
  if (!open.length || !cards.length || cards.length > 8) return {};
  const dist = function (c, pi) {
    const d = c.inMs != null ? Math.abs(c.inMs - periods[pi].startMs) : Math.abs(c.outMs - periods[pi].endMs);
    return d <= LONE_CARD_NEAR_MS ? d : null;
  };
  let best = {}, bestN = 0, bestD = Infinity;
  (function walk(ci, pick, n, total) {
    if (ci === cards.length) {
      if (n > bestN || (n === bestN && n > 0 && total < bestD)) { bestN = n; bestD = total; best = Object.assign({}, pick); }
      return;
    }
    walk(ci + 1, pick, n, total);
    open.forEach(function (pi) {
      if (pick[pi]) return;
      const d = dist(cards[ci], pi);
      if (d === null) return;
      pick[pi] = cards[ci];
      walk(ci + 1, pick, n + 1, total + d);
      delete pick[pi];
    });
  })(0, {}, 0, 0);
  return best;
}

/**
 * 核定時段依「規定不打卡的休息帶」（央廚 12–13、總部 14–15）分塊，回傳依時間排序的
 * [{ startMs, endMs, firstNo, lastNo }]（段號＝原始時段依時間先後的序號）。沒有休息帶＝每段自己一塊。
 * 2026-11-10 起，休息帶隔開的兩段併成一塊（否則照規定不打午休卡的人，漏一張卡會寫成三張）。
 * 2026-11-11（B01）：併成一塊以後只會拿一條打卡段去比，午休照樣打卡的人四張卡準時也變成
 * 「早退300分、有多出的打卡段」。所以只在「併了才講得通」的時候併：
 *   ① 那一塊裡只要有一段配得到完整打卡段，就拆回各段自己比（2026-11-10 以前的比法；
 *      一長段跨過休息帶的人，兩段都配到同一條、空檔由休息帶解釋，結果和併起來一樣）。
 *   ② 整塊都沒有完整打卡段（只有單張卡或完全沒卡）：併與不併各算配得到幾張單張卡，
 *      不併配得到比較多張（休息帶前後有打卡）才拆；一樣多照舊併（只漏一張卡＝只寫一張）。
 * computeApprovalStatus 與 Requests.gs reqBindMissCards_ 共用，狀態寫的忘刷張數和要補的單才會一致。
 */
function breakBlocksFor_(periods, punchSegments, breakWindow) {
  const sorted = periods.slice().sort(function (a, b) { return a.startMs - b.startMs; });
  const mk = function (p, k) { return { startMs: p.startMs, endMs: p.endMs, firstNo: k + 1, lastNo: k + 1 }; };
  const plain = sorted.map(mk);
  if (!breakWindow) return plain;
  const merged = sorted.reduce(function (acc, p, k) {
    const last = acc[acc.length - 1];
    if (last && p.startMs > last.endMs && gapExplainedByBreak(last.endMs, p.startMs, breakWindow)) {
      last.endMs = Math.max(last.endMs, p.endMs); last.lastNo = k + 1;
    } else acc.push(mk(p, k));
    return acc;
  }, []);
  if (merged.length === plain.length) return plain;   // 沒有被休息帶隔開的時段
  const fullSegs = punchSegments.filter(function (s) { return s.inMs != null && s.outMs != null; });
  const hasFull = function (b) {
    return fullSegs.some(function (s) { return Math.min(b.endMs, s.outMs) - Math.max(b.startMs, s.inMs) > 0; });
  };
  // ① 有完整打卡段的那一塊拆回各段
  const blocks = [];
  merged.forEach(function (b) {
    const parts = sorted.slice(b.firstNo - 1, b.lastNo).map(function (p, i) { return mk(p, b.firstNo - 1 + i); });
    if (parts.length > 1 && parts.some(hasFull)) parts.forEach(function (x) { blocks.push(x); });
    else blocks.push(b);
  });
  if (blocks.length === plain.length) return plain;
  // ② 剩下還併著的：不併配得到比較多張單張卡才拆
  const loneUsed = function (bs) { return Object.keys(loneCardsForPeriods_(bs, fullSegs, punchSegments)).length; };
  return loneUsed(plain) > loneUsed(blocks) ? plain : blocks;
}

/* ── 上午整段沒到改算遲到（2026-11-26 主管「央廚這類『休息前整段沒到』改判遲到。都照推薦」；設計 _brain_out/late-first-block/design.md）──
 * 被不打卡休息帶（央廚 12–13、總部 14–15）切開的一個班，休息帶前面那幾段整段都沒有打卡、當天第一張卡是休息帶當中或之後才打的上班卡
 * → 不再當成缺卡，記遲到：遲到分鐘＝核定時段裡、第一張上班卡之前的分鐘數（休息帶本來就不在核定時段裡，所以自然不算）。
 * 觸發條件（全部成立；生效日、已核准忘打卡單、出差、打卡未入帳由呼叫端判斷）：
 *   ① 這家店有不打卡休息帶、核定時段兩段以上；
 *   ② 前導段＝依時間排序後、結束時間 ≤ 當天第一張卡的那幾段（至少一段，但不是全部）；
 *   ③ 前導段最後一段的結束 → 下一段的開始，中間有空檔、而且空檔整個落在休息帶裡（08–12／13–17 成立；08–11／14–17、08–12／12–17 不成立）；
 *   ④ 當天第一張卡是上班卡（第一張是單張下班卡＝不知道幾點到，不套），而且早於下一段的結束。
 * 回 { lead:[前導段], rest:[其餘段], leadMin:前導段分鐘合計 } 或 null（不適用）。純函式，Requests.gs reqLateLeadOn_／reqBindCheck_ 共用。 */
function lateLeadOf_(periods, punchSegments, breakWindow) {
  if (!breakWindow || !periods || periods.length < 2) return null;
  // 休息帶長度 0（12:00–12:00）會被 noPunchBreakWindow 當成跨夜 24 小時：不套（那支函式給別的呼叫端用，不改它）
  if (!(breakWindow.endMs - breakWindow.startMs > 0 && breakWindow.endMs - breakWindow.startMs < 86400000)) return null;
  const sorted = periods.slice().sort(function (a, b) { return a.startMs - b.startMs; });
  let first = null;   // 當天第一張卡 { t, isIn }；同一分鐘有下班卡當成下班卡（不套，偏保守）
  (punchSegments || []).forEach(function (s) {
    if (!s) return;
    const isIn = s.inMs != null, t = isIn ? s.inMs : s.outMs;
    if (t == null) return;
    if (first === null || t < first.t) first = { t: t, isIn: isIn };
    else if (t === first.t && !isIn) first.isIn = false;
  });
  if (!first || !first.isIn) return null;
  let n = 0;
  while (n < sorted.length && sorted[n].endMs <= first.t) n++;
  if (n === 0 || n === sorted.length) return null;
  const last = sorted[n - 1], next = sorted[n];
  if (!(last.endMs < next.startMs && last.endMs >= breakWindow.startMs && next.startMs <= breakWindow.endMs)) return null;
  if (!(first.t < next.endMs)) return null;
  const lead = sorted.slice(0, n);
  const leadMin = Math.round(lead.reduce(function (a, p) { return a + (p.endMs - p.startMs); }, 0) / 60000);
  return { lead: lead, rest: sorted.slice(n), leadMin: leadMin };
}
/** 新規則的入口（Requests.gs reqLateLeadOn_、每天重算）先看休息帶設定：開始、結束都要是 HH:MM、而且結束晚於開始。
 *  長度 0（12:00–12:00）、反向（13:00–12:00，noPunchBreakWindow 會當成跨夜）、缺一邊 → 不套（跟 main 一樣） */
function lateLeadBreakOk_() {
  const re = /^([01]\d|2[0-3]):[0-5]\d$/;
  const bs = String(CONFIG.NO_PUNCH_BREAK_START || '').trim(), be = String(CONFIG.NO_PUNCH_BREAK_END || '').trim();
  return re.test(bs) && re.test(be) && be > bs;
}
/** 其餘段的狀態併上前導段的分鐘：併進第一個「遲到N分」；沒有就加在最前面、取代「正常」（同一天只有一個遲到被加大，不多一筆） */
function lateLeadMerge_(statusText, leadMin) {
  const notes = String(statusText || '').split('、').filter(function (x) { return x && x !== '正常'; });
  const i = notes.map(function (x) { return /^遲到\d+分$/.test(x); }).indexOf(true);
  if (i >= 0) notes[i] = '遲到' + (Number(/^遲到(\d+)分$/.exec(notes[i])[1]) + leadMin) + '分';
  else notes.unshift('遲到' + leadMin + '分');
  return notes.join('、');
}

/** 一段核定時段蓋到的完整打卡段（兩段以上才回）：{ idx:[fullSegs 的 index], inMs:第一張上班卡, outMs:最後一張下班卡, gapMs:中間空檔合計（扣掉不打卡休息帶） }。
 *  只有一段或沒有＝null（照原本比法）。給 computeApprovalStatus 的 gapLate 用。 */
function gapLateSpan_(p, fullSegs, breakWindow) {
  const hit = fullSegs.map(function (s, i) { return { s: s, i: i }; })
    .filter(function (x) { return Math.min(p.endMs, x.s.outMs) - Math.max(p.startMs, x.s.inMs) > 0; })
    .sort(function (a, b) { return a.s.inMs - b.s.inMs; });
  if (hit.length < 2) return null;
  let maxOut = hit[0].s.outMs, gapMs = 0;
  hit.slice(1).forEach(function (x) {
    if (x.s.inMs > maxOut) {
      const ov = breakWindow ? Math.max(0, Math.min(x.s.inMs, breakWindow.endMs) - Math.max(maxOut, breakWindow.startMs)) : 0;
      gapMs += (x.s.inMs - maxOut) - ov;
    }
    if (x.s.outMs > maxOut) maxOut = x.s.outMs;
  });
  return { idx: hit.map(function (x) { return x.i; }), inMs: hit[0].s.inMs, outMs: maxOut, gapMs: gapMs };
}
/* 同一段核定時段裡兩段打卡、中間短空檔（2026-12-23 全系統驗證考勤 B1；主管 12/23「照推薦處理」，12/24 定門檻）。
 *   起因：原本每段核定時段只拿重疊最多的那一段打卡比，中午出去 10 分鐘（09:00–12:00、12:10–17:00，核定 09–17）記成「遲到190分」，
 *   開頭在交班時短暫離開（08:45–09:02、09:14–17:00）記「遲到14分」、下班前出去一下（09:00–16:45、16:56–17:10）記「早退15分」——人其實在班表開始、結束時都在。
 *   主管 12/24 原話：「班中間離開，單次 15 分鐘以內，而且同一段班累計離開也在 15 分鐘以內，才不記遲到早退；超過就照舊記遲到早退，並提醒主管有多出的打卡段。」
 *   規則（白話）：跟這段核定時段有重疊的完整打卡段（上班卡＋下班卡）照時間排，算每個空檔（前一段下班卡到下一段上班卡；重疊的不算空檔）。
 *     兩個條件都成立才把這段核定時段的打卡整串接起來：①每一個空檔 15 分鐘以內（含 15 分）②這段核定時段裡空檔加起來 15 分鐘以內（含 15 分）。
 *     接起來時：上班卡用最早的、下班卡用最晚的；遲到＝最早上班卡比核定開始晚的分鐘、早退＝最晚下班卡比核定結束早的分鐘；
 *     中間空檔不記遲到（規則甲已取消），每一段都算用掉（不標「有多出的打卡段」）。
 *   分鐘精度：打卡時間在核定、夜間重算之前就已截成「時:分」（dayPunchSegments／hmToMs，系統各處都以分鐘為準，這包不動），
 *     所以兩個條件都是「以分鐘計、秒數捨去後 ≤15 分」：12:00:00 下班、12:15:59 上班＝15 分＝可接；10:07:40、11:08:40 那種＝7＋8＝15 分＝可接（12/24 外部審查 B01，主管不接受再改）。
 *   核定時段跨過午夜、或在凌晨 06:00 以前開始 → 不接（12/24 外部審查 B02）：打卡段照上班卡的日期歸屬（dayPunchSegments），
 *     隔天才打上班卡的那段（例 22:00–翌日 02:00 的 00:15 上班）會被歸到隔天，這裡拿不全，累計會少算；拿不全就不接，整段照改之前。
 *   任一條不成立、或有空檔碰到規定不打卡的休息帶（央廚 12–13、總部 14–15，那種日子照休息帶既有的比法）→ 整段照改之前
 *     （只拿重疊最多那段比、其他段標「有多出的打卡段」），跟改之前逐字相同；不做「接到剛好 15 分為止」的部分接法。
 *   段號、「第N段下班無打卡」的配對仍用重疊最多的那一段（matchedIdx 不變）。中途離開比照遲到（gapLate）開著時走 gapLateSpan_，這裡不管。
 *   上午整段沒到改算遲到（lateLeadOf_）那種日子的其餘段照改之前（營運系統卡片照抄舊比法，見 computeApprovalStatus 呼叫處）。
 *   手算（核定 09:00–17:00、沒有休息帶）：08:45–09:02＋09:14–17:00＝正常｜09:00–12:00＋12:10–17:00＝正常｜09:00–12:00＋12:15–17:00（剛好 15 分）＝正常｜
 *     09:00–12:00＋12:16–17:00（16 分）＝照舊 遲到196分、有多出的打卡段｜09:20–12:00＋12:05–16:50＝遲到20分、早退10分｜
 *     出去兩次各 7 分（累計 14）＝正常｜兩次各 8 分（累計 16）＝照舊｜五次各 15 分（累計 75）＝照舊 遲到315分、有多出的打卡段。
 *   回 { idx:[fullSegs 的 index], inMs, outMs } 或 null（不接＝照改之前）。bestIdx 留著給呼叫端對照，接起來時一定在裡面。 */
// var（不是 const）：測試拿改動前的版本逐筆對照時設成 -1＝整條關掉（跟改之前逐字相同），見 tests/b1-short-gap.test.js；正式環境不要改
var SHORT_GAP_JOIN_MS = 15 * 60000;      // ①單次空檔上限
const SHORT_GAP_TOTAL_MS = 15 * 60000;   // ②同一段核定時段裡空檔累計上限（主管 12/24）
const SHORT_GAP_DAY_FROM_MS = 6 * 3600000;   // 核定時段要在同一個台北日 06:00 以後開始、當天 24:00 以前結束（打卡段才拿得全，同 LONE_EARLY_OUT_HM）
/** 緊接忘打卡單用：核定時段在同一個台北日 06:00～24:00 之內（打卡段才拿得全；界線同 shortGapChain_） */
function periodInDay_(p) {
  const d0 = Math.floor((p.startMs + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;      // 核定開始那天的台北 00:00
  return !(p.startMs < d0 + SHORT_GAP_DAY_FROM_MS || p.endMs > d0 + 86400000);
}
function shortGapChain_(p, fullSegs, bestIdx, breakWindow) {
  if (!(SHORT_GAP_JOIN_MS >= 0)) return null;
  const d0 = Math.floor((p.startMs + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;      // 核定開始那天的台北 00:00
  if (p.startMs < d0 + SHORT_GAP_DAY_FROM_MS || p.endMs > d0 + 86400000) return null;
  const hit = fullSegs.map(function (s, i) { return { s: s, i: i }; })
    .filter(function (x) { return Math.min(p.endMs, x.s.outMs) - Math.max(p.startMs, x.s.inMs) > 0; })
    .sort(function (a, b) { return a.s.inMs - b.s.inMs || a.s.outMs - b.s.outMs; });
  if (hit.length < 2) return null;
  let outMs = hit[0].s.outMs, totalMs = 0;
  for (let k = 1; k < hit.length; k++) {
    const x = hit[k].s, gap = x.inMs - outMs;
    if (gap > 0) {
      if (gap > SHORT_GAP_JOIN_MS || gapExplainedByBreak(outMs, x.inMs, breakWindow)) return null;
      totalMs += gap;
    }
    if (x.outMs > outMs) outMs = x.outMs;
  }
  if (totalMs > SHORT_GAP_TOTAL_MS) return null;
  return { idx: hit.map(function (x) { return x.i; }), inMs: hit[0].s.inMs, outMs: outMs };
}
/* gapLate（2026-11-20 Eason 第 11 題 B「二段班中途離開又回來，比照遲到記」；呼叫端照日期決定，Requests.gs reqGapLateOn_）：
 *   一段核定時段蓋過兩段以上的完整打卡段（中間有下班卡、又打上班卡回來）→ 中間沒打卡的空檔照「遲到」記，
 *   跟開頭晚到同一套：沒有寬限、照實際分鐘、跟那段開頭的遲到合成一個「遲到N分」（薪資 payCollect 照扣、照算全勤）；
 *   空檔落在不打卡休息帶的分鐘不算。蓋到的每一段打卡都算用掉（不再標「有多出的打卡段」）；結尾照舊比最後一段的下班卡記早退。
 *   沒帶（false）＝改之前：只拿重疊最大的一段比，其他段算「有多出的打卡段」（例：16:00–20:00 打卡 15:58–16:03、17:24–20:00 → 遲到84分、有多出的打卡段）。
 *   核定時段可不可以這樣蓋（核定比打卡多）由 Requests.gs reqOverCreditMin_ 把關，這裡只照核定時段記狀態。 */
/* lateLead（2026-11-26 上午整段沒到改算遲到，見 lateLeadOf_）：呼叫端決定（Requests.gs reqLateLeadOn_：2026-11-01 起、前導段沒有已核准忘打卡單；
 *   每天重算看原狀態，見 recomputeApprovalStatusOf）。true 且不是出差／打卡未入帳、lateLeadOf_ 有值 → 用其餘段比、段號沿用原始時段，
 *   前導段分鐘併進「遲到N分」。沒帶（false）＝跟改之前逐字相同。segOff_ 只給這裡自己遞迴用（其餘段的段號往後挪幾段）。 */
function computeApprovalStatus(periods, punchSegments, hadUnrecordedAttempts, isTrip, breakWindow, gapLate, lateLead, segOff_) {
  if (lateLead === true && !isTrip && !hadUnrecordedAttempts && breakWindow) {
    const ll = lateLeadOf_(periods, punchSegments, breakWindow);
    if (ll) return lateLeadMerge_(computeApprovalStatus(ll.rest, punchSegments, false, false, breakWindow, gapLate, false, ll.lead.length), ll.leadMin);
  }
  const off = segOff_ > 0 ? segOff_ : 0, periods0 = periods;
  const fullSegs = punchSegments.filter(function (s) { return s.inMs != null && s.outMs != null; });
  const legacy = !!(isTrip || hadUnrecordedAttempts);   // 出差、打卡未入帳：照舊標示，不冤枉人
  // 段號照店長輸入的核定時段（依時間先後）；規定不打卡的休息帶（央廚）隔開的兩段併成一塊，和補單張數一致
  //（2026-11-10；否則漏一張卡會寫成三張）。併起來的那塊：上班卡用第一段的段號、下班卡用最後一段的段號。
  // 午休照樣打卡的同仁不併、各段自己比（2026-11-11 B01，判斷在 breakBlocksFor_）。
  const sortedP = periods.slice().sort(function (a, b) { return a.startMs - b.startMs; });
  const multiOrig = sortedP.length > 1;
  const blocks = breakBlocksFor_(sortedP, punchSegments, legacy ? null : breakWindow);
  if (!legacy && breakWindow) periods = blocks;
  const lone = legacy ? {} : loneCardsForPeriods_(periods, fullSegs, punchSegments);
  const multi = periods.length > 1 && multiOrig;
  const anyCard = punchSegments.length > 0;
  const inNo = [], outNo = [];
  periods.forEach(function (p, pi) {
    const b = blocks.filter(function (x) { return x.startMs <= p.startMs && x.endMs >= p.endMs; })[0];
    inNo[pi] = (b ? b.firstNo : pi + 1) + off; outNo[pi] = (b ? b.lastNo : pi + 1) + off;
  });
  const notes = [];
  const add = function (n) { if (notes.indexOf(n) === -1) notes.push(n); };
  // 上班卡晚＝遲到、下班卡早＝早退；那張卡緊接已核准的整段忘打卡單（markMissAdj_）→ 比到單子補的時間，改標那張卡無打卡（薪資 payMissingCards 算忘刷，同一天只算 1 天）
  // 班末以後（班首以前）才碰到的單子、打卡不接：同 shortGapChain_ 只看跟這段核定有重疊的卡，班外的空檔不占額度、剩下的分鐘照記
  // 起頭那張卡自己在班外（只有單張卡會這樣：loneCardsForPeriods_ 前後 4 小時都配）也不接：從班內的卡往班末（班首）接，接到的每一段才一定跟核定時段有重疊
  const adjOn = !breakWindow;      // 有不打卡休息帶的單位（央廚、總部）不套：休息帶會改寫核定時段（breakBlocksFor_ 合併、lateLeadOf_ 其餘段），整段照改之前
  const midGaps = {}, slipGaps = {};      // 這天不計較的空檔（起-迄 → 毫秒，同一個只算一次）：12/24 班中間離開接起來的／緊接忘打卡單用到的
  const useGaps = function (box, gaps) { gaps.forEach(function (g) { box[g.join('-')] = g[1] - g[0]; }); };
  const chainGaps = function (idx) {      // 12/24 接起來的那串（shortGapChain_ 的 idx 照打卡先後）中間離開的空檔
    let outMs = fullSegs[idx[0]].outMs;
    return idx.slice(1).reduce(function (a, i) { const x = fullSegs[i]; if (x.inMs > outMs) a.push([outMs, x.inMs]); if (x.outMs > outMs) outMs = x.outMs; return a; }, []);
  };
  const cutGap = function (m, side, bad) {      // 標記只留到第一個不能用的空檔（bad）之前，退回那個空檔靠打卡的那頭（side：missAfter＝0、missBefore＝1）；第一個就不能用＝null
    const i = m ? m.gaps.findIndex(bad) : -1;
    return i < 0 ? m : i === 0 ? null : { to: m.gaps[i][side], gaps: m.gaps.slice(0, i) };
  };
  const markLate = function (p, pi, inMs, seg, gapMs) {      // gapMs：中途離開比照遲到（gapLate）那天，中間空檔併進同一個遲到
    const m = adjOn && seg.missBefore && inMs > p.startMs && inMs <= p.endMs && periodInDay_(p) ? cutGap(seg.missBefore, 1, function (g) { return g[0] <= p.startMs; }) : null;
    const late = Math.max(0, (m ? m.to : inMs) - p.startMs) + (gapMs || 0);
    if (late > 0) notes.push('遲到' + Math.round(late / 60000) + '分');
    if (m) { add(segMissNote(inNo[pi], SEG_MISS_IN)); useGaps(slipGaps, m.gaps); }
  };
  const markEarly = function (p, pi, outMs, seg) {
    const m = adjOn && seg.missAfter && outMs < p.endMs && outMs >= p.startMs && periodInDay_(p) ? cutGap(seg.missAfter, 0, function (g) { return g[1] >= p.endMs; }) : null, t = m ? m.to : outMs;
    if (t < p.endMs) notes.push('早退' + Math.round((p.endMs - t) / 60000) + '分');
    if (m) { add(segMissNote(outNo[pi], SEG_MISS_OUT)); useGaps(slipGaps, m.gaps); }
  };
  const usedIdx = {};
  const matchedIdx = [];   // 核定時段 index → 配到的完整打卡段 index（≥0 有證據；<0 沒有，供下方逐段檢查）

  periods.forEach(function (p, pi) {
    let bestIdx = -1;
    let bestOverlap = 0;
    fullSegs.forEach(function (seg, i) {
      const overlap = Math.min(p.endMs, seg.outMs) - Math.max(p.startMs, seg.inMs);
      if (overlap > bestOverlap) { bestOverlap = overlap; bestIdx = i; }
    });
    matchedIdx[pi] = bestIdx;
    if (bestIdx === -1 && lone[pi]) {
      // 只打了一張卡（2026-11-10）：只標真正漏的那張；有的那張照樣算遲到或早退；多段時寫段號
      matchedIdx[pi] = fullSegs.length + pi;
      const c = lone[pi];
      if (c.outMs == null) {
        markLate(p, pi, c.inMs, c);
        // 還在上班（B34：最後一張上班卡、16 小時內）→ 下班卡還沒到打的時候，標「上班中」不標忘刷；
        // 之後打了下班卡或滿 16 小時，每日 05:00 重算（recheckPendingApprovalStatuses）會把狀態改成該有的樣子。
        add(c.working ? WORKING_NOTE : (multi ? segMissNote(outNo[pi], SEG_FORGOT_OUT) : '下班忘刷卡'));
      } else {
        markEarly(p, pi, c.outMs, c);
        add(multi ? segMissNote(inNo[pi], SEG_FORGOT_IN) : '上班忘刷卡');
      }
      return;
    }
    if (bestIdx === -1 && !legacy && multi && anyCard) {
      // 這天別的時段有打卡、這段整段沒打（2026-11-10）：標這一段的上班、下班，不再寫成前一段沒下班
      matchedIdx[pi] = -2 - pi;
      add(segMissNote(inNo[pi], SEG_MISS_IN));
      add(segMissNote(outNo[pi], SEG_MISS_OUT));
      return;
    }
    if (bestIdx === -1) {
      // ⚠ 出差當天本來就打不了卡（人不在店裡），標「該段無打卡」會被當成忘刷卡去扣全勤，
      //    所以改標「出差」——時數照算、工資照給，只是提醒看表的人這天不在店。
      add(isTrip ? TRIP_NOTE : (hadUnrecordedAttempts ? NOT_RECORDED_NOTE : NO_PUNCH_NOTE));
      return;
    }
    usedIdx[bestIdx] = true;
    const seg = fullSegs[bestIdx];
    const segAt = function (c, k, t) { return c ? fullSegs[c.idx.filter(function (i) { return fullSegs[i][k] === t; })[0]] : seg; };
    const span = gapLate && !legacy ? gapLateSpan_(p, fullSegs, breakWindow) : null;
    if (span) {
      // 中途離開又回來（gapLate）：開頭晚到＋中間空檔合成一個遲到；結尾比最後一段的下班卡
      span.idx.forEach(function (i) { usedIdx[i] = true; });
      markLate(p, pi, span.inMs, segAt(span, 'inMs', span.inMs), span.gapMs);
      markEarly(p, pi, span.outMs, segAt(span, 'outMs', span.outMs));
      // 「中途離開N分」：給看表的人知道遲到裡有中途離開，也讓每天重算知道這筆是照這條算的（主管填遲到分鐘時「遲到…」會被換掉，這項會留著）。
      // 不是「遲到／早退」開頭：薪資、異常筆數都不讀這項，分鐘只算在上面那個「遲到N分」裡
      if (Math.round(span.gapMs / 60000) > 0) add(GAP_LATE_NOTE + Math.round(span.gapMs / 60000) + '分');
      return;
    }
    // 同一段核定時段裡兩段打卡、中間空檔 15 分內＝接成一串再比（2026-12-23 B1，見 shortGapChain_）；沒接到別段＝照改之前。
    // 上午整段沒到改算遲到的其餘段（off>0＝lateLeadOf_ 那條遞迴）照改之前：營運系統卡片的遲到在那種日子照抄這裡的舊比法（core-calc.js clockRestLate），
    //   這裡先改會讓卡片遲到≠打卡端遲到（例 央廚 13:00–13:03、13:12–17:00：卡片 252、打卡端會變 240）；營運系統那邊跟著改了再拿掉 off 這個條件
    const chain = off > 0 ? null : shortGapChain_(p, fullSegs, bestIdx, breakWindow);
    if (chain) { chain.idx.forEach(function (i) { usedIdx[i] = true; }); useGaps(midGaps, chainGaps(chain.idx)); }
    const inMs = chain ? chain.inMs : seg.inMs, outMs = chain ? chain.outMs : seg.outMs;
    markLate(p, pi, inMs, segAt(chain, 'inMs', inMs));
    markEarly(p, pi, outMs, segAt(chain, 'outMs', outMs));
  });

  // 「第N段下班無打卡／第N段上班無打卡」（2026-09-29 Eason 指定）：兩段之間有無法用休息帶解釋的空檔、
  // 卻配到同一條完整打卡段＝中間休息的下班卡、上班卡都沒打。間隔＝0（拆段核定）不算。
  // 有一邊沒證據時，那一段自己已經標了（2026-11-10 起不再補標前一段沒下班）。
  const ordered = periods.map(function (p, i) { return { p: p, idx: matchedIdx[i] }; })
    .sort(function (a, b) { return a.p.startMs - b.p.startMs; });
  let maxEnd = null;
  let prevIdx = -1;
  let prevNo = 0;
  ordered.forEach(function (o) {
    const pi = periods.indexOf(o.p);
    if (maxEnd === null) { maxEnd = o.p.endMs; prevIdx = o.idx; prevNo = outNo[pi]; return; }
    if (o.p.startMs > maxEnd && !gapExplainedByBreak(maxEnd, o.p.startMs, breakWindow)
        && prevIdx >= 0 && o.idx >= 0 && o.idx === prevIdx) {
      add(segMissNote(prevNo, SEG_MISS_OUT));
      add(segMissNote(inNo[pi], SEG_MISS_IN));
    }
    if (o.p.endMs > maxEnd) maxEnd = o.p.endMs;
    prevIdx = o.idx;
    prevNo = outNo[pi];
  });

  // 緊接忘打卡單的空檔＋班中間離開的空檔，一天合計超過 SHORT_GAP_TOTAL_MS → 這天的忘打卡單只套到第一個空檔之前，隔著空檔的照改之前（同 12/24：超過就照舊，不挑幾個空檔來接）。
  // 單子跟卡剛好相接（沒有空檔）的不占額度、照套；12/24 那條的結果不受這裡影響
  const sumMs = function (o) { return Object.keys(o).reduce(function (a, k) { return a + o[k]; }, 0); };
  if (sumMs(slipGaps) > 0 && sumMs(Object.assign({}, midGaps, slipGaps)) > SHORT_GAP_TOTAL_MS) {
    const gap = function (g) { return g[0] !== g[1]; };
    const plain = punchSegments.map(function (x) { return Object.assign({}, x, { missAfter: cutGap(x.missAfter, 0, gap), missBefore: cutGap(x.missBefore, 1, gap) }); });
    return computeApprovalStatus(periods0, plain, hadUnrecordedAttempts, isTrip, breakWindow, gapLate, false, segOff_);
  }

  if (fullSegs.length > Object.keys(usedIdx).length) notes.push('有多出的打卡段');
  return notes.length ? notes.join('、') : '正常';
}

/**
 * approved 分頁原始列（可能同 (date,emp_id) 多筆）→ {date: {emp_id: 最新一筆}}。
 * 「最新」以 entered_at 字串比較（格式固定為台北 ISO，字串序＝時序）。
 */
function buildLatestApprovedMap(approvedRecords) {
  const map = {};
  approvedRecords.forEach(function (r) {
    // r.date 由儲存格讀出可能被 Sheets 轉成 Date 物件，必須 normCellDate 而非 tsDateStr
    //（String(Date) 開頭是 "Tue Jul 14"，slice 10 字對不上 yyyy-MM-dd，核定紀錄會整批查不回來）
    const d = normCellDate(r.date);
    const emp = String(r.emp_id);
    if (!map[d]) map[d] = {};
    const existing = map[d][emp];
    // >=：同一秒內兩筆（主管連按、營運系統連送更正）取後寫的那列（2026-11-04 對抗驗證；原本 > 會留住先寫的那筆）
    if (!existing || normCellTs(r.entered_at) >= normCellTs(existing.entered_at)) {
      map[d][emp] = r;
    }
  });
  return map;
}

/**
 * 產生月表分頁的全部列＋格式標記（純函式）。
 * @param {string} ym 'yyyy-MM'
 * @param {Array} roster [{emp_id,name,active}]（依 roster 順序輸出累計）
 * @param {Array} events [{ts,emp_id,type,status}] 必須涵蓋「月初往前 1 天～月底往後 1 天」
 *                （跨月班段配對用：班段歸 in 日所在月份；上月末深夜 in 配到本月初 out 時，
 *                 該 out 不得在本月被判「上班忘刷卡」）
 * @param {Array} leaves [{date:'yyyy-mm-dd',name,type}] leave 分頁原始列（姓名未比對）
 * @param {string} todayStr 'yyyy-mm-dd'（台北）——當月明細只列到今天
 * @param {Array} approvedRecords approved 分頁原始列（可能同 (date,emp_id) 多筆，內部取最新一筆；
 *                可省略＝[]，此時核定欄全部顯示「待核定」）。核定工時／狀態（遲到/早退）改由此讀，
 *                不再用 approvedHoursOfShift 算（2026-07-13 值班主管核定改版，approvedHoursOfShift
 *                函式仍保留給 whoami/my_recent 用，不在月表出現）。
 * @returns {{rows:Array, boldRows:Array, weekendRows:Array, abnormalNoteRows:Array}}
 *          rows 為 6 欄列陣列（明細依員工分區塊，參考時數／核定時數並列）；*Rows 皆為 1-based 列號
 */
function buildMonthlySheet(ym, roster, events, leaves, todayStr, approvedRecords) {
  const approvedMap = buildLatestApprovedMap(approvedRecords || []);
  events = dropDupIgnored_(events, dupIgnoreSet_(approvedMap));   // 主管認定的重複卡不配對、不算忘刷（2026-11-06）
  const activeRoster = roster.filter(function (r) { return String(r.active).toLowerCase() === 'true'; });

  const lastDay = lastDayOfMonth(ym);
  const todayYm = todayStr.slice(0, 7);
  let endDay;
  if (ym < todayYm) endDay = lastDay;         // 過去月份：整月
  else if (ym === todayYm) endDay = parseInt(todayStr.slice(8, 10), 10); // 當月：到今天
  else endDay = 0;                            // 未來月份：不產明細

  const nameToEmp = {};
  activeRoster.forEach(function (r) { nameToEmp[String(r.name).trim()] = String(r.emp_id); });
  const empName = {};
  roster.forEach(function (r) { empName[String(r.emp_id)] = String(r.name); });

  function inMonthToEnd(dateStr) {
    return dateStr.slice(0, 7) === ym && parseInt(dateStr.slice(8, 10), 10) <= endDay;
  }

  // 每日×每員工一格：班段/備註/時數彙整
  const cellMap = {};
  function cell(dateStr, emp) {
    const k = dateStr + '||' + emp;
    if (!cellMap[k]) {
      cellMap[k] = { date: dateStr, emp_id: emp, segments: [], notes: [], hours: 0, hasComplete: false, incomplete: false };
    }
    return cellMap[k];
  }

  const paired = pairShifts(events);

  paired.shifts.forEach(function (s) {
    const d = tsDateStr(s.in_ts); // 班段歸 in 的那一天
    if (!inMonthToEnd(d)) return;
    const cross = tsDateStr(s.out_ts) !== d;
    const c = cell(d, String(s.emp_id));
    c.segments.push({ sortMs: tsMs(s.in_ts), text: tsHm(s.in_ts) + '–' + tsHm(s.out_ts) + (cross ? '(+1)' : '') });
    c.hours += approvedHoursOfShift(s.in_ts, s.out_ts);
    c.hasComplete = true;
  });

  // ⚠ 下面兩段的 incomplete 判斷＝dayReferenceIncomplete() 的 inline 版（segments 結構不同
  // 無法共用）——改任一邊要同步改另一邊，含「今天未配對 in＝上班中不算忘刷卡」例外。
  paired.unmatchedIns.forEach(function (e) {
    const d = tsDateStr(e.ts);
    if (!inMonthToEnd(d)) return;
    const c = cell(d, String(e.emp_id));
    c.segments.push({ sortMs: tsMs(e.ts), text: tsHm(e.ts) + '–？' });
    if (d === todayStr || openInWorking_(paired, e)) {
      // 今天的未配對上班卡＝人還在上班，顯示「上班中」、當天已完成班段時數照計，
      // 不標忘刷卡（營業時間看月表才不會滿版假忘刷卡）；隔天起才算真的下班忘刷卡。
      // B34（2026-11-11）：最後還開著的上班卡在 16 小時內（跨夜班過了午夜還在上班）也一樣，不論日期。
      c.notes.push(WORKING_NOTE);
    } else {
      c.notes.push('下班忘刷卡');
      c.incomplete = true;
    }
  });

  paired.unmatchedOuts.forEach(function (e) {
    const d = loneOutDate_(e.ts);
    if (!inMonthToEnd(d)) return;
    const c = cell(d, String(e.emp_id));
    c.segments.push({ sortMs: tsMs(e.ts), text: '？–' + tsHm(e.ts) });
    c.notes.push('上班忘刷卡');
    c.incomplete = true;
  });

  // pending → 備註不入班段；超出範圍 → 備註；rejected_duplicate / rejected_too_soon / rejected_device 不顯示（雜訊）
  events.forEach(function (e) {
    const st = String(e.status);
    if (st !== 'pending_device_approval' && st !== 'rejected_out_of_range') return;
    const d = tsDateStr(e.ts);
    if (!inMonthToEnd(d)) return;
    cell(d, String(e.emp_id)).notes.push(st === 'pending_device_approval' ? '新裝置待核准' : '超出範圍嘗試');
  });

  // 請假：姓名 trim 後精確比對 roster.name，比不到就跳過該列。
  // 請假天數計整月（含當月未到期的已填假單）；明細列只到今天。
  const leaveDates = {};
  const leaveHoursByEmp = {};
  leaves.forEach(function (l) {
    const emp = nameToEmp[String(l.name || '').trim()];
    if (!emp) return;
    const d = String(l.date || '').slice(0, 10);
    if (d.slice(0, 7) !== ym) return;
    (leaveDates[emp] = leaveDates[emp] || {})[d] = true;
    const h = (l.hours === '' || l.hours == null) ? null : Number(l.hours);
    if (h != null && isFinite(h)) leaveHoursByEmp[emp] = (leaveHoursByEmp[emp] || 0) + h;
    if (inMonthToEnd(d)) {
      const label = String(l.type || '請假') + (h != null && isFinite(h) ? Math.round(h * 100) / 100 + 'h' : '');
      cell(d, emp).notes.push(label);
    }
  });

  // 核定紀錄可能落在沒有任何打卡事件的日子（主管手動補登實際時段），
  // 確保這種 (date,emp) 也有格子可以顯示核定時數/狀態。
  Object.keys(approvedMap).forEach(function (d) {
    if (!inMonthToEnd(d)) return;
    Object.keys(approvedMap[d]).forEach(function (emp) { cell(d, emp); });
  });

  // ---- 每員工統計（上段累計與區塊小計共用） ----
  const empStats = {}; // emp -> { total, abnormal }
  Object.keys(cellMap).forEach(function (k) {
    const c = cellMap[k];
    const s = (empStats[c.emp_id] = empStats[c.emp_id] || { total: 0, abnormal: 0 });
    if (!c.incomplete) s.total += c.hours; // 有忘刷卡的那天整天不計入參考時數
    // ⚠ 異常筆數要連主管核定帶回的狀態（遲到X分／早退X分）一起算。
    //   那段字**不在** c.notes 裡——c.notes 只有打卡與請假產生的註記，核定狀態是
    //   下面渲染明細列時才併進去顯示的，只數 c.notes 會漏掉遲到早退（2026-08-19 實測抓到）。
    const rec = (approvedMap[c.date] || {})[c.emp_id];
    const notesForCount = rec && rec.status_text ? c.notes.concat([String(rec.status_text)]) : c.notes;
    // 以天計算：這一格＝某人某天，命中任何一類就 +1，命中幾類、幾次都一樣
    // 整天沒打卡、主管補核定（「該段無打卡」）也算 1 天（B04，2026-11-01 起的日子）
    if (abnormalCategoriesOf(notesForCount, ABNORMAL_CATEGORIES).length > 0 ||
        noPunchDayAbnormal_(c.date, rec && rec.status_text)) s.abnormal++;
  });

  // 核定時數改讀 approved 分頁（每人每月累計＝當月每天最新一筆核定紀錄的 approved_hours 加總）
  const approvedTotalByEmp = {};
  Object.keys(approvedMap).forEach(function (d) {
    if (!inMonthToEnd(d)) return;
    Object.keys(approvedMap[d]).forEach(function (emp) {
      approvedTotalByEmp[emp] = (approvedTotalByEmp[emp] || 0) + (Number(approvedMap[d][emp].approved_hours) || 0);
    });
  });

  // 核定工時是 0.25 的倍數，用 2 位小數整理浮點誤差（勿取 1 位，會把 .75 進成 .8）
  function roundApproved(x) { return Math.round(x * 100) / 100; }

  // ---- 組列（6 欄）----
  const rows = [];
  const boldRows = [];
  const weekendRows = [];
  const abnormalNoteRows = [];
  // 明細列的座標簿：{row, date, name}，給 rebuildMonth 依 (日期,姓名) 把人工備註放回第 7 欄。
  // 用 (日期,姓名) 當 key 而不是列號，所以名冊增減、月份天數不同都不會錯位。
  const detailRows = [];
  let detailHeaderRow = 0;

  rows.push(['姓名', '參考時數', '核定時數', '異常筆數', '請假天數', '請假時數']);
  boldRows.push(1);

  activeRoster.forEach(function (r) {
    const emp = String(r.emp_id);
    const s = empStats[emp] || { total: 0, abnormal: 0 };
    const leaveCount = Object.keys(leaveDates[emp] || {}).length;
    const leaveHoursSum = leaveHoursByEmp[emp] ? Math.round(leaveHoursByEmp[emp] * 100) / 100 : '';
    rows.push([String(r.name), Math.round(s.total * 100) / 100, roundApproved(approvedTotalByEmp[emp] || 0), s.abnormal, leaveCount, leaveHoursSum]);
  });

  rows.push(['', '', '', '', '', '']);
  rows.push(['日期', '星期', '班段', '參考時數', '核定時數', '狀態']);
  boldRows.push(rows.length);
  detailHeaderRow = rows.length;

  // 明細：依員工分組（roster 順序、只列 active 或該月有紀錄者），每人一個區塊
  const blockEmps = [];
  roster.forEach(function (r) {
    const emp = String(r.emp_id);
    const isActive = String(r.active).toLowerCase() === 'true';
    if (isActive || empStats[emp]) blockEmps.push(emp);
  });
  Object.keys(empStats).sort().forEach(function (emp) { // 名冊外但有紀錄者（理論上不會發生）補在最後
    if (blockEmps.indexOf(emp) === -1) blockEmps.push(emp);
  });

  blockEmps.forEach(function (emp, idx) {
    if (idx > 0) rows.push(['', '', '', '', '', '']); // 區塊之間空一列
    rows.push([empName[emp] || emp, '', '', '', '', '']); // 粗體姓名標題列
    boldRows.push(rows.length);

    const dayCells = Object.keys(cellMap).map(function (k) { return cellMap[k]; })
      .filter(function (c) { return c.emp_id === emp; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });

    dayCells.forEach(function (c) {
      const wd = weekdayOf(c.date);
      c.segments.sort(function (a, b) { return a.sortMs - b.sortMs; });
      const seg = c.segments.map(function (s) { return s.text; }).join('、');
      // 參考時數：當天只要有任一筆忘刷卡 → 整天留空白（待人工判定），不受核定是否已輸入影響
      const complete = !c.incomplete && c.hasComplete;
      const hours = complete ? Math.round(c.hours * 100) / 100 : ''; // 0.25 刻度要兩位小數，一位會把 7.25 顯示成 7.3
      // 核定時數：改讀 approved 分頁最新一筆，主管沒輸入就顯示「待核定」
      const approvedRec = (approvedMap[c.date] || {})[emp];
      const approvedDisplay = approvedRec ? roundApproved(approvedRec.approved_hours) : '待核定';
      // 狀態：既有忘刷卡/新裝置/超出範圍/請假註記＋主管核定帶回的遲到/早退（或「正常」）
      const statusNotes = c.notes.slice();
      if (approvedRec && approvedRec.status_text) statusNotes.push(String(approvedRec.status_text));
      // 2026-11-13 驗收 F9：同一句（例：打卡比對的「下班忘刷卡」＋核定帶回的「下班忘刷卡」）只留一次，順序不變。
      for (let i = statusNotes.length - 1; i > 0; i--) if (statusNotes.indexOf(statusNotes[i]) < i) statusNotes.splice(i, 1);
      rows.push([c.date, WEEKDAY_ZH[wd], seg, hours, approvedDisplay, statusNotes.join('、')]);
      const rowNo = rows.length;
      detailRows.push({ row: rowNo, date: c.date, name: empName[emp] || emp });
      if (wd === 0 || wd === 6) weekendRows.push(rowNo);
      // 用 statusNotes（已含核定狀態）而不是 c.notes，跟異常筆數看同一份資料：
      // 遲到/早退既然算異常，那一列就該標紅，不然數字對得起來、眼睛找不到。
      if (abnormalCategoriesOf(statusNotes, HIGHLIGHT_CATEGORIES).length > 0 ||
          noPunchDayAbnormal_(c.date, approvedRec && approvedRec.status_text)) abnormalNoteRows.push(rowNo);
    });

    const s = empStats[emp] || { total: 0 };
    rows.push(['小計', '', '', Math.round(s.total * 100) / 100, roundApproved(approvedTotalByEmp[emp] || 0), '']);
  });

  return {
    rows: rows,
    boldRows: boldRows,
    weekendRows: weekendRows,
    abnormalNoteRows: abnormalNoteRows,
    detailRows: detailRows,
    detailHeaderRow: detailHeaderRow,
  };
}

/* ============================================================
 * 出勤月表 — sheet 讀寫層（SpreadsheetApp 只在這層出現）
 * ============================================================ */

/** leave 分頁的日期格常被 Sheets 轉成 Date 物件，正規化回 yyyy-MM-dd 字串。 */
function normCellDate(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Taipei', 'yyyy-MM-dd');
  return String(v || '').trim().slice(0, 10);
}

/** events.ts 若被 Sheets 轉成 Date 物件，正規化回台北 ISO 字串。 */
function normCellTs(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Taipei', "yyyy-MM-dd'T'HH:mm:ssXXX");
  return String(v || '');
}

function currentYmTaipei() {
  return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM');
}

/**
 * 從「上一版」月表分頁把第 7 欄的人工備註撈出來，回傳 [{date, name, note}]。
 * 月表沒有「這列是誰的」欄位，靠由上而下掃描還原：先等到明細表頭（A 欄＝「日期」）才開始，
 * 之後 A 欄是日期＝明細列（歸給目前的姓名區塊）、A 欄是其他非空字串＝新的姓名標題列。
 * 彙總區（表頭之前）與「小計」列一律略過——備註只認明細列。
 * ⚠ A 欄日期被 Sheets 存成 Date 物件，一律過 normCellDate，不可直接 String()。
 */
function harvestMonthNotes(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 1) return [];
  const vals = sheet.getRange(1, 1, lastRow, MONTH_NOTE_COL).getValues();
  const out = [];
  let curName = '';
  let inDetail = false;
  for (let i = 0; i < vals.length; i++) {
    const raw = vals[i][0];
    const a = raw instanceof Date ? normCellDate(raw) : String(raw == null ? '' : raw).trim();
    if (!inDetail) {
      if (a === '日期') inDetail = true; // 明細表頭，下一列起才是明細
      continue;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(a)) {
      const note = String(vals[i][MONTH_NOTE_COL - 1] == null ? '' : vals[i][MONTH_NOTE_COL - 1]).trim();
      if (note && curName) out.push({ date: a, name: curName, note: note });
      continue;
    }
    if (a && a !== '小計') curName = a; // 姓名標題列
  }
  return out;
}

/**
 * 把撈到的人工備註寫進 notes 分頁（同一天同一人只留一列，內容有變才改；新的追加）。
 * 這裡是「只增不減」——月表上被清空的格子不會回頭刪 notes 分頁的舊備註，
 * 要刪備註請直接在 notes 分頁刪那一列（月表上清掉再重算會被正本蓋回來）。
 */
function upsertMonthNotes(ss, harvested) {
  if (!harvested || !harvested.length) return;
  let sheet = ss.getSheetByName('notes');
  if (!sheet) {
    sheet = ss.insertSheet('notes');
    sheet.getRange(1, 1, 1, NOTES_HEADERS.length).setValues([NOTES_HEADERS]);
  }
  const lastRow = sheet.getLastRow();
  const existing = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, NOTES_HEADERS.length).getValues() : [];
  const rowOf = {};
  existing.forEach(function (r, i) {
    rowOf[normCellDate(r[0]) + '||' + String(r[1] == null ? '' : r[1]).trim()] = i + 2;
  });
  const appends = [];
  const queued = {};
  harvested.forEach(function (h) {
    const k = h.date + '||' + h.name;
    const rowNo = rowOf[k];
    if (rowNo) {
      const old = String(existing[rowNo - 2][2] == null ? '' : existing[rowNo - 2][2]).trim();
      if (old !== h.note) sheet.getRange(rowNo, 3).setValue(h.note);
    } else if (!queued[k]) {
      queued[k] = true;
      appends.push([h.date, h.name, h.note]);
    }
  });
  if (appends.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, appends.length, NOTES_HEADERS.length).setValues(appends);
  }
}

/** notes 分頁 → { 'yyyy-MM-dd||姓名': 備註 }。同 key 有多列時以最後一列為準。 */
function readMonthNotesMap(ss) {
  const sheet = ss.getSheetByName('notes');
  if (!sheet) return {};
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return {};
  const vals = sheet.getRange(2, 1, lastRow - 1, NOTES_HEADERS.length).getValues();
  const map = {};
  vals.forEach(function (r) {
    const d = normCellDate(r[0]); // ⚠ Sheets 會把純日期字串轉成 Date 物件
    const n = String(r[1] == null ? '' : r[1]).trim();
    const note = String(r[2] == null ? '' : r[2]).trim();
    if (d && n) map[d + '||' + n] = note;
  });
  return map;
}

/** 整頁重算 ym（yyyy-MM）月表分頁：不存在自動建立，存在則整頁重寫。回傳列數。 */
function rebuildMonth(ym) {
  ym = String(ym);
  if (!/^\d{4}-\d{2}$/.test(ym)) throw new Error('月份格式錯誤，應為 yyyy-MM：' + ym);

  const ss = getSS();
  const roster = readSheetAsObjects(ss.getSheetByName('roster')).rows.map(stripRowIndex);

  // 事件取「月初往前 1 天～月底往後 1 天」跑配對（跨月班段用）
  const fromMs = new Date(ym + '-01T00:00:00+08:00').getTime() - 24 * 3600000;
  const toMs = new Date(ym + '-' + pad2(lastDayOfMonth(ym)) + 'T23:59:59+08:00').getTime() + 24 * 3600000;
  const events = readSheetAsObjects(ss.getSheetByName('events')).rows.map(stripRowIndex)
    .map(function (e) { e.ts = normCellTs(e.ts); return e; })
    .filter(function (e) {
      const t = tsMs(e.ts);
      return !isNaN(t) && t >= fromMs && t <= toMs;
    });

  const leaveSheet = ss.getSheetByName('leave');
  const leaves = leaveSheet
    ? readSheetAsObjects(leaveSheet).rows.map(function (r) {
        return { date: normCellDate(r['日期']), name: r['姓名'], type: r['假別'], hours: r['時數'] };
      })
    : [];

  const approvedSheet = ss.getSheetByName('approved');
  const approvedRecords = approvedSheet
    ? readSheetAsObjects(approvedSheet).rows.map(stripRowIndex).map(function (r) {
        return {
          date: normCellDate(r.date),
          emp_id: String(r.emp_id),
          name: r.name,
          periods: r.periods,
          approved_hours: Number(r.approved_hours) || 0,
          status_text: r.status_text,
          manager_name: r.manager_name,
          entered_at: normCellTs(r.entered_at),
          // 主管認定的重複打卡（2026-11-06）：要一起帶，buildMonthlySheet 才能把被認定的那張卡拿掉再配對。
          // 2026-11-10 驗收查到這裡原本沒帶，月表照樣把那張卡配成「下班忘刷卡」、異常天數多 1。
          dup_ignore: r.dup_ignore,
        };
      })
    : [];

  const built = buildMonthlySheet(ym, roster, events, leaves, todayTaipeiStr(), approvedRecords);

  let sheet = ss.getSheetByName(ym);
  if (!sheet) sheet = ss.insertSheet(ym);

  // ⚠ 順序不能動：sheet.clear() 會把整張表（含第 7 欄手打的備註）清光，
  //    所以一定要先把上一版的人工備註收進 notes 分頁，再清、再依 (日期,姓名) 放回去。
  //    這裡刻意不 try/catch——收集失敗就讓整個重算失敗（月表停在舊狀態、備註還在），
  //    比「吞掉例外照樣清空」安全，手打的字沒有第二份。
  upsertMonthNotes(ss, harvestMonthNotes(sheet));
  const notesMap = readMonthNotesMap(ss);

  sheet.clear();

  if (built.rows.length > 0) {
    sheet.getRange(1, 1, built.rows.length, 6).setValues(built.rows);
    built.boldRows.forEach(function (r) { sheet.getRange(r, 1, 1, 6).setFontWeight('bold'); });
    built.weekendRows.forEach(function (r) { sheet.getRange(r, 1, 1, 6).setBackground('#f3f3f3'); });
    built.abnormalNoteRows.forEach(function (r) { sheet.getRange(r, 6).setFontColor('#cc0000'); });
    sheet.setFrozenRows(1);

    // 第 7 欄：人工備註（表頭＋依 (日期,姓名) 對回來的內容）
    if (built.detailHeaderRow) {
      sheet.getRange(built.detailHeaderRow, MONTH_NOTE_COL).setValue(MONTH_NOTE_HEADER).setFontWeight('bold');
    }
    if (built.detailRows.length > 0) {
      const first = built.detailRows[0].row;
      const last = built.detailRows[built.detailRows.length - 1].row;
      const col = [];
      for (let r = first; r <= last; r++) col.push(['']);
      built.detailRows.forEach(function (d) {
        const note = notesMap[d.date + '||' + d.name];
        if (note) col[d.row - first][0] = note;
      });
      sheet.getRange(first, MONTH_NOTE_COL, col.length, 1).setValues(col); // 一次寫整段，不逐格 setValue
      sheet.setColumnWidth(MONTH_NOTE_COL, 220);
    }
  }
  return built.rows.length;
}

// recheckPendingApprovalStatuses 往回檢查的天數（今天不算，從昨天起算）。
// 3 天：涵蓋週五核定週六才打完卡、連假等情境；比對成本低（只掃 approved 分頁近期列），不必貪多。
// 2026-08-19 由 3 天放寬到 40 天（Eason 指定「回頭看」）。原本 3 天只涵蓋「週五核定、
// 週六才打完卡」這種短情境，同仁隔比較久才補打卡就永遠修不到了。
// 成本很低：讀 approved／events／roster 是一次性的，跟天數無關；迴圈只在「那天真的有
// 『該段無打卡』的核定紀錄」時才進到重算，多掃的日期絕大多數直接跳過。
// 取 40 與 RECENT_DAYS_WINDOW 一致，也蓋得住「當月＋上月月表凍結前」的範圍。
// ⚠ 這只修「後來補打卡了、狀態卻停在舊快照」的情況；打卡根本沒進系統的日子（例如整批被判
//   超出範圍），重算結果還是「該段無打卡」，不會變——那要另外處理措辭，不是這裡的事。
const RECHECK_STATUS_DAYS = 40;
// 補寫的核定紀錄用這個字樣標示「系統自動重算」，跟主管手動核定的紀錄分開看得出來。
const RECHECK_MARK = '（系統重算）';

/**
 * 核定時若下班段還沒打卡（開著的 in、out 為 null），這段不算「完整段」，主管核定當下比對
 * 不到就會誤判「該段無打卡」——核定時數本身是主管輸入時段直接算的，不受影響，但狀態文字
 * 是錯的，且核定是一次性快照，之後同仁補打卡也不會自動回頭修正（見 2026-07-19 C 君案例）。
 * 此函式用「當下最新」打卡資料，重新比對近 RECHECK_STATUS_DAYS 天內狀態含「該段無打卡」
 * （或「打卡未入帳」「少刷N組卡」）的核定紀錄；比對得到（新狀態≠舊狀態）就補一筆狀態修正過的核定紀錄——沿用 approved 分頁
 * append-only、同 (date,emp_id) 取 entered_at 最新為準的既有設計，periods／approved_hours
 * 原封不動照抄，只換 status_text，manager_name 加註記、entered_at 設為現在。
 * 由 dailyMonthlyRebuild（05:00 觸發器）呼叫；也開放 recheck_approvals 管理 API 供手動驗證。
 */
/**
 * 單筆核定紀錄的重算（2026-09-21 從 recheckPendingApprovalStatuses 抽出，行為不變）。
 * recheckPendingApprovalStatuses 與 backfillMissingPunchGroups 共用，禁止各自重寫判斷。
 * 回 { skip:'no_periods' } ＝這筆不該動；回 { name, newStatusText, manual_late } ＝算得出新狀態
 * （manual_late＝原狀態有主管認定的遲到，已原樣保留在新狀態裡；2026-11-11 以前這種日子回 skip:'manual_late'）
 * （newStatusText 可能與原本相同，由呼叫端決定要不要寫）。
 */
/* 上午整段沒到改算遲到（2026-11-26，主管第 5 題 A「已核定的一筆都不動」）：每天重算要跟核定當下用同一種判法。
 *   回 'off'＝照舊判法（＝main 的重算）；'on'＝照新規則；'cmp'＝看原狀態的遲到分鐘決定（見 recomputeApprovalStatusOf）。
 *   ① 核定當下的判斷原樣再算一次：Requests.gs reqLateLeadOn_（生效日、休息帶設定、lateLeadOf_、前導段有沒有已核准忘打卡單）不成立 → 'off'。
 *      2026-11-26 第三輪（Codex 第一輪擋項 1）：核定當下照忘打卡單（舊判法）判的列，狀態字可能跟新規則一字不差
 *      （12:00 到、還在上班＝兩種都是「遲到180分、上班中」；主管填遲到＝兩種都是「上班中、遲到N分(認定)」），光看狀態分不出來，
 *      所以讀申請表——跟出差（isTripDay）一樣看重算當下的申請表。reqRows＝申請表（呼叫端整批只讀一次；拿不到＝null＝'off'，同核定時沒讀到申請表不套）。
 *   以下三條只會往「照舊」推（安全網）：
 *   ② 原狀態有「第一段上班無打卡」→ 'off'（第 5 題 A 原文「夜裡重算看到原本寫『上午沒打卡』的就照舊」；忘打卡單後來被作廢也照舊）。
 *   ③ 原狀態「打卡未入帳，主管補登」→ 'off'（未入帳不套；卡後來入帳也照舊）。
 *   ④ 原狀態有主管認定的遲到 → 'on'（遲到那項會被認定原樣蓋回）；其他 → 'cmp'：原狀態系統算的遲到分鐘＝新規則算的才照新規則，否則照舊判法
 *      （換版前用舊程式核定、日期在生效日以後的列：09–12／13–18、12:18 只有上班卡＝舊「遲到198分」≠新 180 → 照舊）。 */
/* 2026-11-27 第十輪（第九輪加驗；大腦定義）：**夜間重算不換算法**——核定當時照主線的列，夜間永遠用主線對當下的打卡與單據重算；
 *   核定當時套新規則的列，夜間永遠用新規則對當下的打卡與單據重算（新規則那條不看上班中）；換算法只發生在主管重新核定。沒有例外。
 *   核定當時用哪一套：用核定時已有的卡與核定時已核准的單（lateLeadDataAt_）把核定的判斷重做一次（reqLateLeadOn_、還沒下班、reqLateLeadKeep_），
 *   原狀態有「第一段上班無打卡」「打卡未入帳，主管補登」→ 主線；原狀態的系統遲到分鐘只跟其中一套（核定時資料上）相同 → 那一套；分不出來才重做判斷。
 *   reqRows＝申請表（null＝當作照主線）；eventRows／apprAt＝打卡與主管核定時間；casRest＝computeApprovalStatus 第 3 個以後的參數。回 'on'／'off'。 */
function lateLeadRecheck_(date, st0, periods, reqRows, empId, eventRows, apprAt, casRest) {
  st0 = String(st0 || '');
  if (typeof reqLateLeadOn_ !== 'function' || typeof reqLateLeadOpen_ !== 'function' || !reqRows) return 'off';
  if (st0.indexOf(segMissNote(1, SEG_MISS_IN)) !== -1 || st0.indexOf(NOT_RECORDED_NOTE) !== -1) return 'off';
  const d = lateLeadDataAt_(eventRows, empId, date, apprAt, reqRows);
  if (!d) return 'off';
  const bw = noPunchBreakWindow(date);
  if (!reqLateLeadOn_(d.ok, empId, date, periods, d.segs, bw)) return 'off';
  // 先看原狀態的遲到分鐘：只跟其中一套在核定時資料上會寫的相同 → 就是那一套（核定後才入帳、打卡時間卻早於核定的卡，會讓下面重做的判斷看到核定時沒有的卡）
  const manual = st0.split('、').some(function (x) { return x.indexOf(MANUAL_LATE_MARK) !== -1 || x === NO_LATE_NOTE; });
  if (!manual) {
    const rest = casRest || [false, false, bw, false], l0 = sysLateMin_(st0);
    const mNew = sysLateMin_(computeApprovalStatus.apply(null, [periods, d.segs].concat(rest).concat([true]))) === l0;
    const mMain = sysLateMin_(computeApprovalStatus.apply(null, [periods, d.segs].concat(rest).concat([false]))) === l0;
    if (mNew !== mMain) return mNew ? 'on' : 'off';
  }
  // 分不出來（兩套分鐘一樣，或主管填了遲到）：重做核定的判斷——還沒下班、新規則那兩條判不過 → 主線
  const redo = lateLeadChoiceAt_(date, periods, d, bw, empId);
  // 2026-12-23（全系統驗證打卡 F4；主管「照推薦處理」：夜間重算跟核定時用同一套）：核定後才入帳、打卡時間卻早於核定時間的卡（例：快速通道晚補抄），
  //   會讓上面「核定時的資料」多出核定當下沒有的卡，重做的判斷就跟當時不同（例：央廚 08–12／13–16、14:52 到、16:30 核定時只有上班卡＋下班忘打卡單，
  //   事後補進 15:30 下班卡 → 重做判成主線，夜裡多出「第一段上班無打卡、第一段下班無打卡」）。
  //   做法：重做出來的那套，在核定時的資料上算出的狀態要跟原狀態一字不差（主管認定的遲到、重複打卡註記照原狀態蓋回再比）；對得上＝就是它（跟改之前一樣）。
  //   對不上＝核定時的資料不對：從這天核定時間以前的卡拿掉最少張（一張、兩張…最多 LATE_LEAD_DROP_MAX_ 張），看哪一套在「那份資料重做判斷選的就是它」
  //   而且「算出的狀態＝原狀態」；只有一套對得上＝那一套，兩套都對得上或都對不上＝照重做的結果（改之前的做法）。
  if (lateLeadFitsSt0_(redo, st0, periods, d, casRest, bw)) return redo;
  const alt = lateLeadSearchAt_(date, st0, periods, reqRows, empId, eventRows, apprAt, casRest, bw);
  return alt || redo;
}
/** 用某一份核定時的資料（lateLeadDataAt_ 的結果）重做核定當下的選擇：前導段條件、還沒下班、新規則那兩條（同 handleMgrApprove）。回 'on'／'off' */
function lateLeadChoiceAt_(date, periods, d, bw, empId) {
  if (!reqLateLeadOn_(d.ok, empId, date, periods, d.segs, bw)) return 'off';
  if (reqLateLeadOpen_(d.segs, d.ok, date)) return 'off';
  if (typeof reqLateLeadKeep_ === 'function' && !reqLateLeadKeep_(date, periods, d.segs, bw, d.ok, '')) return 'off';      // 同核定：遲到欄當空白判
  return 'on';
}
/** 這一套（mode）在這份核定時的資料上算出的狀態，跟原狀態 st0 一不一樣（主管認定的遲到照原狀態的值蓋回；重複打卡註記兩邊都拿掉再比）。
 *  主線用核定時間當「現在」標上班中（同核定當下的 markWorkingSeg_）；新規則那條不看上班中（同 handleMgrApprove 的 reqLateLeadSegs_） */
function lateLeadFitsSt0_(mode, st0, periods, d, casRest, bw) {
  const rest = casRest || [false, false, bw, false];
  let st = computeApprovalStatus.apply(null, [periods, mode === 'on' ? d.segs : d.segsW].concat(rest).concat([mode === 'on']));
  st = applyManualLate(st, lateLeadGivenOf_(st0));
  return applyDupNote_(st, []) === applyDupNote_(st0, []);
}
const LATE_LEAD_DROP_MAX_ = 3;      // 最多拿掉幾張卡（這天核定時間以前的卡超過 8 張＝不找，照重做的結果）
function lateLeadSearchAt_(date, st0, periods, reqRows, empId, eventRows, apprAt, casRest, bw) {
  const t = Date.parse(String(apprAt == null ? '' : apprAt).trim());
  if (!isFinite(t)) return null;
  const next = addDaysStr(date, 1);
  const mine = (eventRows || []).filter(function (e) {
    if (String(e.emp_id) !== String(empId) || tsMs(e.ts) > t || String(e.status) !== 'ok') return false;      // 只有成功入帳的卡會進配對（pairShifts）
    const dd = tsDateStr(e.ts);
    return dd === date || (dd === next && e.type === 'out' && tsHm(e.ts) <= LONE_EARLY_OUT_HM);      // 這天的卡（含跨夜到隔天 06:00 的下班卡；隔天凌晨的上班卡不算，12/24 外部審查）
  });
  if (!mine.length || mine.length > 8) return null;
  for (let k = 1; k <= Math.min(LATE_LEAD_DROP_MAX_, mine.length); k++) {
    const hit = {};
    (function walk(from, drop) {
      if (drop.length === k) {
        const d = lateLeadDataAt_(eventRows, empId, date, apprAt, reqRows, drop);
        if (!d) return;
        const mode = lateLeadChoiceAt_(date, periods, d, bw, empId);
        if (!hit[mode] && lateLeadFitsSt0_(mode, st0, periods, d, casRest, bw)) hit[mode] = true;
        return;
      }
      for (let i = from; i < mine.length; i++) walk(i + 1, drop.concat([mine[i]]));
    })(0, []);
    if (hit.on && hit.off) return null;      // 兩套都對得上：分不出來
    if (hit.on) return 'on';
    if (hit.off) return 'off';
  }
  return null;
}
/** 這天這位同仁已核准的申請（同 Requests.gs reqBindCheck_ 的 ok） */
function lateLeadDayRows_(rows, empId, date) {
  return (rows || []).filter(function (r) { return String(r.emp_id) === String(empId) && String(r.date) === String(date) && r.status === 'approved'; });
}
/** 原狀態裡主管認定的遲到換回當初遲到欄填的字（「遲到N分(認定)」→ N、「主管認定不計遲到」→ 0、沒有 → ''），同 applyManualLate 的反向 */
function lateLeadGivenOf_(st) {
  const xs = String(st || '').split('、');
  if (xs.indexOf(NO_LATE_NOTE) !== -1) return '0';
  const m = xs.map(function (x) { return /^遲到(\d+)分\(認定\)$/.exec(x); }).filter(function (x) { return x; })[0];
  return m ? m[1] : '';
}
/** 每天重算用的申請表（整批只讀一次，而且只在真的需要時才讀：生效日起、休息帶設定完整、現在的打卡是那種日子）。cache＝呼叫端帶的 {}，同一批共用 */
/** 每天重算用：同一天同一人「最後一筆主管核定列」的核定時間（entered_at），系統重算寫的列（manager_name 結尾是 RECHECK_MARK）不算。
 *  回 { 'yyyy-MM-dd|工號': entered_at }。給 Requests.gs reqLateLeadAfterCutover_ 判斷這列是不是換版後才核定的（2026-11-26 第三輪之二） */
function lateLeadApprAtMap_(approvedRows) {
  const out = {};
  (approvedRows || []).forEach(function (r) {
    if (String(r.manager_name || '').slice(-RECHECK_MARK.length) === RECHECK_MARK) return;
    const k = normCellDate(r.date) + '|' + String(r.emp_id), t = normCellTs(r.entered_at);
    if (!(k in out) || t >= out[k]) out[k] = t;
  });
  return out;
}
/** 緊接忘打卡單（markMissAdj_）每天重算要的申請表：同一批只決定一次。lateLead 那條（下面 lateLeadReqRows_、cache.rows）已經讀成功＝用它那份；
 *  不然自己讀一次，結果只放 cache.missRows，不寫 cache.rows＝那條照舊自己讀、自己失敗（代價：一批最多多讀一次申請表）。
 *  讀不到＝這一批都當作沒有單（那些列照改之前算），不重試。
 *  shortcut: 套過的列狀態字有「第N段…無打卡」，40 天內、沒鎖薪前每晚都會重算；任何一晚讀不到，就寫回早退／遲到。隔晚讀得到時，
 *  那天另有無打卡／忘刷卡標記的會恢復；字只剩早退／遲到的每天重算不會再挑到，由 missAdjRedo_ 補算（清單放指令碼屬性；approved 不能加欄，會跟 Mac mini 正本對不上） */
function missAdjRows_(ss, cache) {
  if (cache.missRows === undefined) {
    try {
      if (!cache.rows && typeof reqSheet_ === 'function' && !reqSheet_(ss, false)) cache.missFail = true;      // 分頁不見也算讀不到
      cache.missRows = cache.rows || (typeof reqRows_ === 'function' ? reqRows_(ss) : []);
    } catch (e) { cache.missRows = []; cache.missFail = true; console.log('每天重算：申請表讀取失敗，緊接忘打卡單這次當作沒有單：' + e); }
  }
  return cache.missRows;
}
var MISS_ADJ_REDO_BUF_ = [];      // 這次執行裡「想看整段單卻讀不到」的人日（日期|工號）
var MISS_ADJ_REDO_MS_ = 60000;      // 補算一次最多做這麼久（毫秒）：沒做完的留在清單下次接著做，不拖到後面的月彙總重建
/** 補算（dailyMonthlyRebuild 在 recheckPendingApprovalStatuses 之後叫）：前幾晚讀不到申請表的人日，今晚讀得到就各算一次；
 *  只有「現在真的套得到整段單」（套與不套結果不同）才補寫一列，其餘一律不動（沒有單的人不會因為這裡多一列）。清單放指令碼屬性，approved 不加欄。
 *  清單的讀寫：屬性讀不到（屬性服務出錯）一律不寫——絕不拿空清單蓋掉原有的，寧可這次不補、下次再補；做完一筆才拿掉一筆。 */
function missAdjRedo_() {
  const add = MISS_ADJ_REDO_BUF_.splice(0), done = [];
  let props = null, fixed = 0, err = null, full = 0, kept = !add.length;      // kept＝這次新記的人日已經在清單裡
  // 讀清單：屬性服務讀不到回 null（不是空清單）；內容壞掉（不是 JSON 陣列）才當空清單，不是字串的項目丟掉
  const load = function () {
    let raw, k = [];
    try { props = props || PropertiesService.getScriptProperties(); raw = props.getProperty('MISS_ADJ_REDO'); } catch (e) { console.log('緊接忘打卡單：補算清單讀不到：' + e); return null; }
    try { k = JSON.parse(raw || '[]'); } catch (e) {}
    return Array.isArray(k) ? k.filter(function (x) { return typeof x === 'string'; }) : [];
  };
  // 寫清單：重讀屬性當下的內容（手動重算沒拿鎖，別的執行可能剛寫過）→ 拿掉這次補算完的 → 併入這次新記的。
  // 重讀失敗就不寫；內容沒變也不寫。回傳 true＝清單現在的內容是對的
  const save = function () {
    const old = load();
    if (old === null) return false;
    const cur = old.filter(function (k) { return done.indexOf(k) === -1; });
    const over = add.filter(function (k) { if (cur.indexOf(k) !== -1) return false; if (cur.length >= 300) return true; cur.push(k); return false; }).length;      // 擠不進去幾筆
    if (cur.length === old.length && cur.every(function (k, i) { return k === old[i]; })) { full = over; return true; }
    try { props.setProperty('MISS_ADJ_REDO', JSON.stringify(cur)); full = over; return true; } catch (e) { console.log('緊接忘打卡單：補算清單寫不進去：' + e); return false; }      // 沒寫成：full 保留上次寫成時的數字
  };
  const keys = load() || [];      // 讀不到：這次不補（清單原樣留著），只試著把新記的併進去
  if (!keys.length && !add.length) return 0;      // 平常：只讀一次屬性
  if (add.length) kept = save();      // 先把這次新記的寫進清單：後面補算中途出錯，這些人日也不會漏記
  try {
    const ss = getSS(), sheet = ss.getSheetByName('approved'), cache = {};
    const rows = keys.length && sheet ? missAdjRows_(ss, cache) : null;
    if (rows && !cache.missFail) {
      const all = readSheetAsObjects(sheet).rows, map = buildLatestApprovedMap(all), from = addDaysStr(todayTaipeiStr(), -RECHECK_STATUS_DAYS);
      const ev = dropDupIgnored_(readSheetAsObjects(ss.getSheetByName('events')).rows.map(function (e) { e.ts = normCellTs(e.ts); return e; }), dupIgnoreSet_(map));
      const roster = readSheetAsObjects(ss.getSheetByName('roster')).rows, apprAt = lateLeadApprAtMap_(all);
      const one = function (k) {
        const date = String(k).split('|')[0], emp = String(k).slice(date.length + 1), rec = (map[date] || {})[emp];
        if (!rec || date < from || payLockedFor_(date, ss) === true) return;
        const a = recomputeApprovalStatusOf(ss, ev, roster, date, emp, rec, { apprAt: apprAt, missRows: rows });
        const b = recomputeApprovalStatusOf(ss, ev, roster, date, emp, rec, { apprAt: apprAt, missOff: true });
        if (a.skip || b.skip || a.newStatusText === b.newStatusText || a.newStatusText === String(rec.status_text || '')) return;
        empIdColText_(sheet);
        appendApprovedRow_(sheet, [date, emp, a.name, rec.periods, rec.approved_hours, a.newStatusText, String(rec.manager_name || '') + RECHECK_MARK, nowTaipeiIso()],
          dupIgnoreList_(rec.dup_ignore), String(rec.diff_reason || ''), docFlagsCarry_(rec));
        fixed++;
      };
      // 一筆一筆做：做完才從清單拿掉；出錯的、超過時間沒輪到的留在清單下次再補（補過的再算一次結果相同，不會多寫列）
      const t0 = Date.now(); let late = 0;      // 時間上限只算逐筆補算：讀表準備不計入，否則準備慢的話每晚一筆也做不到
      keys.forEach(function (k) {
        if (done.indexOf(k) !== -1) return;
        if (Date.now() - t0 > MISS_ADJ_REDO_MS_) { late++; return; }
        try { one(k); done.push(k); } catch (e) { err = err || e; }
      });
      if (late) console.log('緊接忘打卡單：補算超過時間上限，' + late + ' 筆沒輪到（下次接著做）');
    }
  } catch (e) { err = err || e; }
  if (done.length || !kept) kept = save() || kept;      // 先寫那次沒成功的，這裡再試一次
  if (full) console.log('緊接忘打卡單：補算清單已滿 300 筆，' + full + ' 筆沒記到（要主管重新核定）');
  if (!kept) console.log('緊接忘打卡單：補算清單讀寫失敗，這次 ' + add.length + ' 筆沒記到（要主管重新核定）');
  if (err) throw err;      // 清單已寫好才往外丟（兩個呼叫端都會接住）
  return fixed;
}
function lateLeadReqRows_(ss, cache, date, periods, punchWithMs) {
  if (typeof reqLateLeadDay_ !== 'function' || !reqLateLeadDay_(date) || !lateLeadBreakOk_() || !lateLeadOf_(periods, punchWithMs, noPunchBreakWindow(date))) return null;
  if (!cache) cache = {};
  if (cache.rows === undefined) { try { cache.rows = typeof reqRows_ === 'function' ? reqRows_(ss) : null; } catch (e) { cache.rows = null; } }
  return cache.rows;
}
/** 這一列核定當時的資料（2026-11-27 第十輪，夜間重做核定時的判斷用）：打卡時間 ≤ 核定時間的卡（不帶上班中標記）、核定時已核准的單
 *  （decided_at ≤ 核定時間；之後才作廢的算當時有、之後才核准的算當時沒有；回傳的單一律標 approved）。讀不到核定時間＝null。reqRows＝申請表（null＝沒有單）。 */
function lateLeadDataAt_(eventRows, empId, date, apprAt, reqRows, drop_) {
  const t = Date.parse(String(apprAt == null ? '' : apprAt).trim());
  if (!isFinite(t)) return null;
  // drop_（2026-12-23 F4，lateLeadSearchAt_ 用）：當成核定當下還沒入帳、要拿掉的卡（events 的列物件）；沒帶＝跟改之前一樣
  const ev = (eventRows || []).filter(function (e) { return tsMs(e.ts) <= t && !(drop_ && drop_.indexOf(e) !== -1); });
  const punch = dayPunchSegments(ev, empId, date);
  const segs = punch.segments.map(function (s) {
    return { in: s.in, out: s.out, inMs: s.in ? hmToMs(date, s.in) : null, outMs: s.out ? hmToMs(s.cross ? addDaysStr(date, 1) : date, s.out) : null };
  });
  // segsW：同一份卡、用核定時間當「現在」標上班中（核定當下照主線算狀態時用的段；lateLeadFitsSt0_ 用）
  const segsW = markWorkingSeg_(punch, date, segs.map(function (x) { return Object.assign({}, x); }), t);
  const ok = (reqRows || []).filter(function (r) {
    if (String(r.emp_id) !== String(empId) || String(r.date).slice(0, 10) !== String(date)) return false;
    if (r.status !== 'approved' && r.status !== 'voided') return false;
    const d = Date.parse(String(r.decided_at || '').trim());
    if (isFinite(d) && d > t) return false;                                   // 核定之後才核准的單：當時沒有
    if (r.status === 'voided') { const v = Date.parse(String(r.voided_at || '').trim()); return isFinite(d) && isFinite(v) && v > t; }   // 核定之後才作廢：當時有
    return true;
  }).map(function (r) { return Object.assign({}, r, { status: 'approved', date: String(r.date).slice(0, 10) }); });
  return { segs: segs, segsW: segsW, ok: ok };
}
/** 這一列核定當下同仁是不是還沒下班（第九輪；同 Requests.gs reqLateLeadOpen_，用 lateLeadDataAt_ 的資料）。讀不到核定時間＝false。 */
function lateLeadOpenAt_(eventRows, empId, date, apprAt, reqRows) {
  const d = lateLeadDataAt_(eventRows, empId, date, apprAt, reqRows);
  return !!d && typeof reqLateLeadOpen_ === 'function' && reqLateLeadOpen_(d.segs, d.ok, date);
}
/** 狀態字串裡系統算的遲到分鐘合計（「遲到N分」；主管認定的「(認定)」不算） */
function sysLateMin_(st) {
  return String(st || '').split('、').reduce(function (a, x) { const m = /^遲到(\d+)分$/.exec(x); return a + (m ? Number(m[1]) : 0); }, 0);
}
function recomputeApprovalStatusOf(ss, eventRows, rosterRows, date, empId, rec, reqCache) {
  const rawPeriods = parsePeriodsStr(rec.periods);
  if (!rawPeriods.length) return { skip: 'no_periods' }; // 整天請假無時段，跳過

  const periods = rawPeriods.map(function (p) {
    const startMs = hmToMs(date, p.start);
    let endMs = hmToMs(date, p.end);
    if (endMs <= startMs) endMs += 24 * 3600000; // 跨夜段：end<=start 視為+1天（與 handleMgrApprove 同規則）
    return { start: p.start, end: p.end, startMs: startMs, endMs: endMs };
  });
  const punch = dayPunchSegments(eventRows, empId, date);
  const punchWithMs = punch.segments.map(function (s) {
    const outDate = s.cross ? addDaysStr(date, 1) : date;
    return {
      in: s.in, out: s.out,
      inMs: s.in ? hmToMs(date, s.in) : null,
      outMs: s.out ? hmToMs(outDate, s.out) : null,
    };
  });
  markWorkingSeg_(punch, date, punchWithMs);   // B34：重算當下人還在上班（16 小時內）→ 不寫成下班忘刷卡
  // 名冊的名字優先（有人改過名時 approved 上是舊名），查不到才退回 approved 那筆的 name。
  const rosterNow = findRosterByEmpId(rosterRows, empId);
  // ⚠ 主管手動認定的遲到不能被重算洗掉。2026-11-11（B06）以前是「原狀態帶認定就整筆跳過」，
  //   結果主管核定後同仁才補打的下班卡，永遠不會讓「下班忘刷卡」消失。現在重算打卡比對的部分，
  //   再把主管認定的那一項（遲到N分(認定)／主管認定不計遲到）原樣放回去，系統算的遲到照舊被它取代。
  const st0 = String(rec.status_text || '');
  const manualNote = st0.split('、').filter(function (x) { return x.indexOf(MANUAL_LATE_MARK) !== -1 || x === NO_LATE_NOTE; })[0] || '';
  const casArgs = [periods, punchWithMs,
    unresolvedAttemptCount_(eventRows, empId, date) > 0,
    isTripDay(ss, date, rosterNow ? rosterNow.name : rec.name),
    noPunchBreakWindow(date),
    // 每天重算沒有班表：照原狀態有沒有「中途離開N分」判斷（核定當下有套才會有），重算結果才跟核定當下一樣；開關改了也不回頭改已核定的
    st0.split('、').some(function (x) { return x.indexOf(GAP_LATE_NOTE) === 0; })];
  // 上午整段沒到改算遲到（2026-11-26）：見 lateLeadRecheck_
  // 換版時間（Requests.gs REQ_LATE_LEAD_CUTOVER_，2026-11-26 第三輪之二）：這列的核定時間早於換版時間、或讀不到 → 一律照舊判法（＝主線重算；主管定案「已核定的不回頭改」）。
  //   核定時間：呼叫端帶的 reqCache.apprAt（lateLeadApprAtMap_，跳過系統重算列）；沒帶就只認這列本身是主管核定列時的 entered_at
  const apprAt = reqCache && reqCache.apprAt ? reqCache.apprAt[date + '|' + String(empId)]
    : (String(rec.manager_name || '').slice(-RECHECK_MARK.length) === RECHECK_MARK ? '' : normCellTs(rec.entered_at));
  // 第九輪方案 B：核定當下同仁還沒下班的列（lateLeadOpenAt_：核定時已有的卡與已核准的單）＝這筆核定與之後每天重算都照主線；下班後主管重新核定（新的核定時間）才看新規則
  const llSegs = typeof reqLateLeadSegs_ === 'function' ? reqLateLeadSegs_(punchWithMs) : punchWithMs;      // 新規則那條路徑：不看現在時間
  const llAfter = typeof reqLateLeadAfterCutover_ === 'function' && reqLateLeadAfterCutover_(apprAt);
  // 第十輪：夜間不換算法——核定當時用哪一套就用哪一套（lateLeadRecheck_ 用核定時的資料重做判斷），對當下的打卡重算；申請表只在核定時的打卡是那種日子才讀
  const atData = llAfter ? lateLeadDataAt_(eventRows, empId, date, apprAt, null) : null;
  const llRows = atData ? lateLeadReqRows_(ss, reqCache, date, periods, atData.segs) : null;
  const llMode = llRows ? lateLeadRecheck_(date, st0, periods, llRows, String(empId), eventRows, apprAt, casArgs.slice(2)) : 'off';
  const casNew = [periods, llSegs].concat(casArgs.slice(2));
  let st = computeApprovalStatus.apply(null, llMode === 'on' ? casNew.concat([true]) : casArgs.concat([false]));
  // 緊接打卡的整段忘打卡單：同 handleMgrApprove，看重算當下已核准的單（之後作廢＝回到早退／遲到）；只在會記早退／遲到時才需要看
  if (/遲到|早退/.test(st) && !(reqCache && reqCache.missOff) && !casArgs[4]) {
    const missRows = missAdjRows_(ss, reqCache || {});
    if (reqCache && reqCache.missFail) MISS_ADJ_REDO_BUF_.push(date + '|' + empId);      // 這晚讀不到單：記下來，讀得到的那晚補算（missAdjRedo_）
    [punchWithMs, llSegs].forEach(function (x) { markMissAdj_(x, lateLeadDayRows_(missRows, empId, date), date, !!manualNote, eventRows); });
    st = computeApprovalStatus.apply(null, llMode === 'on' ? casNew.concat([true]) : casArgs.concat([false]));
  }
  if (manualNote) {
    const kept = st.split('、').filter(function (x) { return x && x !== '正常' && x.indexOf('遲到') !== 0; });
    kept.push(manualNote);
    st = kept.join('、');
  }
  return {
    name: rosterNow ? rosterNow.name : rec.name,
    newStatusText: applyDupNote_(st, dupIgnoreList_(rec.dup_ignore)),
    manual_late: !!manualNote,   // 回填工具用：主管認定過的日子不自動改
  };
}

function recheckPendingApprovalStatuses() {
  const ss = getSS();
  const approvedSheet = ss.getSheetByName('approved');
  if (!approvedSheet) return { checked: 0, fixed: 0 };

  const approvedRowsAll = readSheetAsObjects(approvedSheet).rows;
  const approvedMap = buildLatestApprovedMap(approvedRowsAll);
  const today = todayTaipeiStr();
  const dates = [];
  for (let i = 1; i <= RECHECK_STATUS_DAYS; i++) dates.push(addDaysStr(today, -i));

  // 主管認定的重複卡先拿掉（2026-11-06），重算才不會又把它當忘刷
  const eventRows = dropDupIgnored_(readSheetAsObjects(ss.getSheetByName('events')).rows.map(function (e) { e.ts = normCellTs(e.ts); return e; }),
    dupIgnoreSet_(approvedMap));
  const rosterRows = readSheetAsObjects(ss.getSheetByName('roster')).rows;
  // 上午整段沒到改算遲到（2026-11-26 第三輪）：申請表整批只讀一次、需要時才讀（lateLeadReqRows_）；apprAt＝每列的主管核定時間（換版時間判斷，第三輪之二）
  const reqCache = { apprAt: lateLeadApprAtMap_(approvedRowsAll) };

  let checked = 0;
  let fixed = 0;
  let payLockedDays = 0;
  dates.forEach(function (date) {
    const dayMap = approvedMap[date];
    if (!dayMap) return;
    // 薪資鎖月後不可以再動（2026-11-15）：系統重算也不改鎖定月的核定狀態；解鎖後下一次重算照常補上（回看 RECHECK_STATUS_DAYS 天內）
    if (payLockedFor_(date, ss) === true) { payLockedDays++; return; }
    Object.keys(dayMap).forEach(function (empId) {
      const rec = dayMap[empId];
      const statusText = String(rec.status_text || '');
      // 三種措辭都要納入：待核准裝置事後被核准 → 卡會翻成 ok → 那天就真的比對得到了
      // （「少刷N組卡」同理：中間那組卡事後入帳，長段會被拆開，少刷就該自動消失）
      // 「上班中」（B34）：核定當下人還在上班；之後打了下班卡或滿 16 小時沒打，這裡要改成該有的狀態
      if (statusText.indexOf(NO_PUNCH_NOTE) === -1 && statusText.indexOf(NOT_RECORDED_NOTE) === -1 &&
          statusText.indexOf(MISSING_GROUP_PREFIX) === -1 && statusText.indexOf('忘刷卡') === -1 &&
          statusText.indexOf(WORKING_NOTE) === -1) return;
      const r = recomputeApprovalStatusOf(ss, eventRows, rosterRows, date, empId, rec, reqCache);
      if (r.skip === 'no_periods') return;
      checked++;
      if (r.skip) return;
      if (r.newStatusText === statusText) return; // 還是沒打卡，維持原樣，下次再檢查

      empIdColText_(approvedSheet);
      appendApprovedRow_(approvedSheet, [
        date, empId, r.name, rec.periods, rec.approved_hours,
        r.newStatusText, String(rec.manager_name || '') + RECHECK_MARK, nowTaipeiIso(),
      ], dupIgnoreList_(rec.dup_ignore), String(rec.diff_reason || ''), docFlagsCarry_(rec));   // 主管填的差異原因要帶到新列；第 4 批先放行的單據不符（doc_flags）開關開才帶
      fixed++;
    });
  });
  const out = { checked: checked, fixed: fixed };
  if (payLockedDays) out.pay_locked = payLockedDays;   // 因為薪資鎖月略過幾天（有才帶）
  return out;
}

// 一次性回填的最大天數區間（防呆：手滑打成 2020 年不會把整份 approved 掃爆）
const BACKFILL_MAX_DAYS = 366;

/**
 * 判斷「重算前後的差別，是不是只多了少刷N組卡」。
 * 回填只接受這種差別——其餘（例如遲到分鐘數也跟著變）一律不寫，列進 skipped 讓人自己看。
 * 這是刻意保守：回填的目的是補上新規則抓到的少刷，不是趁機把舊狀態整批改掉。
 */
function statusDiffIsOnlyMissingGroup(oldText, newText) {
  function strip(t) {
    const kept = String(t || '').split('、').filter(function (x) {
      return x && x !== '正常' && x.indexOf(MISSING_GROUP_PREFIX) !== 0;
    });
    return kept.length ? kept.join('、') : '正常';
  }
  const added = String(newText || '').split('、').some(function (x) {
    return x.indexOf(MISSING_GROUP_PREFIX) === 0;
  });
  return added && strip(newText) === strip(oldText);
}

/**
 * 一次性回填「少刷N組卡」（2026-09-21 新增）。
 *
 * 為什麼需要：computeApprovalStatus 的反向檢查只在「主管按下核定的當下」跑，所以新規則
 * 只對**之後**的核定生效。已經核定完的日子（例如金山一位同仁 9/21，狀態停在「遲到2分、早退1分」）
 * 不會自己變，而 recheckPendingApprovalStatuses 的前置篩選只看三種措辭，也篩不到它們。
 * 9 月薪資要發，全勤的忘刷次數就會少算——所以需要一支把歷史補回來的。
 *
 * 刻意**不**掛進每日 05:00 觸發器：那會在發薪前無聲地整批改寫狀態。這支只給人工跑一次。
 *
 * 保守的地方（三道）：
 *   1. 只掃「核定時段 ≥2 段」且「狀態還沒有少刷字樣」的紀錄——其餘直接跳過，掃得很快。
 *   2. 重算後只接受「差別僅是多了少刷N組卡」的（statusDiffIsOnlyMissingGroup），
 *      其他變化列進 skipped 不寫，不趁機改到遲到／早退。
 *   3. **預設 dry-run**：apply 不是 true 就只回報要改什麼，一列都不寫。
 *
 * 寫入方式與 recheckPendingApprovalStatuses 完全相同（append-only、periods／approved_hours
 * 原封不動、manager_name 加「（系統重算）」），所以看得出來是系統補的、也留得住原紀錄。
 *
 * @param {string} fromDate 'yyyy-MM-dd'
 * @param {string} toDate   'yyyy-MM-dd'（含當天）
 * @param {boolean} apply   true 才真的寫入；其餘一律 dry-run
 */
function backfillMissingPunchGroups(fromDate, toDate, apply) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fromDate)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(toDate))) {
    return { ok: false, error: 'bad_date' };
  }
  if (String(toDate) < String(fromDate)) return { ok: false, error: 'bad_range' };
  const span = Math.round((new Date(toDate + 'T00:00:00Z').getTime()
                         - new Date(fromDate + 'T00:00:00Z').getTime()) / 86400000) + 1;
  if (span > BACKFILL_MAX_DAYS) return { ok: false, error: 'range_too_wide', max_days: BACKFILL_MAX_DAYS };
  // 2026-11-21：店切 mini 核定後不在 Google 直接補寫 approved（Requests.gs reqMiniApplyBlock_；認不得的值、讀不到屬性也擋）。
  // 只預覽（apply 不是 true）不擋；放在日期檢查之後、讀表與寫入之前（API 與編輯器手動跑都經過這裡）
  if (apply === true && typeof reqMiniApplyBlock_ === 'function') {
    const miniBlock = reqMiniApplyBlock_('少刷回填');
    if (miniBlock) return miniBlock;
  }

  const ss = getSS();
  const approvedSheet = ss.getSheetByName('approved');
  if (!approvedSheet) return { ok: false, error: 'no_approved_sheet' };

  const approvedRowsAll = readSheetAsObjects(approvedSheet).rows;
  const approvedMap = buildLatestApprovedMap(approvedRowsAll);
  // 主管認定的重複卡先拿掉（2026-11-06），重算才不會又把它當忘刷
  const eventRows = dropDupIgnored_(readSheetAsObjects(ss.getSheetByName('events')).rows.map(function (e) { e.ts = normCellTs(e.ts); return e; }),
    dupIgnoreSet_(approvedMap));
  const rosterRows = readSheetAsObjects(ss.getSheetByName('roster')).rows;
  const reqCache = { apprAt: lateLeadApprAtMap_(approvedRowsAll), missOff: true };   // missOff：回填只補少刷，不看緊接忘打卡單（之後每天重算會看）；其餘同 recheckPendingApprovalStatuses（2026-11-26 第三輪、第三輪之二）

  const hits = [];
  const skipped = [];
  let scanned = 0;

  for (let d = String(fromDate); d <= String(toDate); d = addDaysStr(d, 1)) {
    const dayMap = approvedMap[d];
    if (!dayMap) continue;
    const date = d;
    Object.keys(dayMap).forEach(function (empId) {
      const rec = dayMap[empId];
      const statusText = String(rec.status_text || '');
      if (statusText.indexOf(MISSING_GROUP_PREFIX) !== -1) return;   // 已經標過了
      if (parsePeriodsStr(rec.periods).length < 2) return;           // 單段班不可能少刷一整組
      scanned++;

      const r = recomputeApprovalStatusOf(ss, eventRows, rosterRows, date, empId, rec, reqCache);
      if (r.skip) return;
      if (r.manual_late) {   // 回填只補「少刷」字樣，主管認定過的日子照舊不自動改
        skipped.push({ date: date, emp_id: empId, name: rec.name, from: statusText, reason: '主管手動認定，不自動改' });
        return;
      }
      if (r.newStatusText === statusText) return;                    // 沒變，本來就對
      if (!statusDiffIsOnlyMissingGroup(statusText, r.newStatusText)) {
        skipped.push({ date: date, emp_id: empId, name: r.name, from: statusText, to: r.newStatusText,
                       reason: '不只少刷有變，請人工確認' });
        return;
      }
      // 薪資鎖月後不可以再動（2026-11-15）：鎖定月該補的列進 skipped、不寫（試算也照這樣列，才看得出 apply 會略過哪些）
      if (payLockedFor_(date, ss) === true) {
        skipped.push({ date: date, emp_id: empId, name: r.name, from: statusText, to: r.newStatusText,
                       reason: payLockedMgrMsg_(date), error: 'pay_locked' });
        return;
      }
      hits.push({ date: date, emp_id: empId, name: r.name, from: statusText, to: r.newStatusText,
                  periods: String(rec.periods || ''), hours: rec.approved_hours });
      if (apply === true) {
        empIdColText_(approvedSheet);
        appendApprovedRow_(approvedSheet, [
          date, empId, r.name, rec.periods, rec.approved_hours,
          r.newStatusText, String(rec.manager_name || '') + RECHECK_MARK, nowTaipeiIso(),
        ], dupIgnoreList_(rec.dup_ignore), String(rec.diff_reason || ''), docFlagsCarry_(rec));
      }
    });
  }

  return { ok: true, from: String(fromDate), to: String(toDate), applied: apply === true,
           scanned: scanned, fixed: hits.length, hits: hits, skipped: skipped };
}

/**
 * API：{action:'backfill_missing_groups', admin_key, from, to, apply?}
 * 一次性回填「少刷N組卡」。**預設 dry-run**——要真的寫入必須明確帶 apply:true。
 * 先不帶 apply 跑一次看 hits 對不對，再帶 apply:true 跑第二次。
 */
function handleBackfillMissingGroups(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  return backfillMissingPunchGroups(body.from, body.to, body.apply === true);
}

/**
 * 每日重算（給時間觸發器跑）：先重算「該段無打卡」的核定狀態，再重算月表分頁
 * （順序必須是先修狀態、後重算月表，否則月表這輪還是讀到舊狀態）。
 * 重算當月；每月 1–3 日連上月一起重算（收尾跨夜班與補核准的裝置事件），之後上月凍結不再改動。
 */
function dailyMonthlyRebuild() {
  // 夜間 QA 低-1：與 handleRebuildMonth 取同一把 script lock（rebuildMonth 是 clear 後整張重寫，不能兩邊同時跑）
  const lock = LockService.getScriptLock();
  try { lock.waitLock(30000); } catch (e) {
    Logger.log('dailyMonthlyRebuild: 30 秒內拿不到鎖（另一個重算進行中），跳過本次');
    return;
  }
  try {
    try { recheckPendingApprovalStatuses(); }
    finally { try { missAdjRedo_(); } catch (e) { console.log('緊接忘打卡單補算失敗（不影響其他重算）：' + e); } }      // 重算中途丟例外也要把這晚的清單記下來
    const ym = currentYmTaipei();
    rebuildMonth(ym);
    const day = parseInt(todayTaipeiStr().slice(8, 10), 10);
    if (day <= 3) rebuildMonth(prevYm(ym));
    else if (prevMonthLateApproved_(prevYm(ym))) rebuildMonth(prevYm(ym));   // 2026-11-13 驗收 F5
  } finally { lock.releaseLock(); }
}

/**
 * 2026-11-13 驗收 F5：上月的班在這個月 4 號以後才核定（例：10/30 的班 11/5 核定），
 * 原本上月月表凍結不重算，核定欄一直是「待核定」。現在：最近 2 天內有核定寫入、而且日期落在上月，
 * 每日重算就把上月也重算一次；沒有晚核定的日子上月照舊凍結。薪資本來就直接讀 approved，不受影響。
 */
function lateApprovedTouches_(records, ym, sinceMs) {
  return (records || []).some(function (r) {
    if (normCellDate(r.date).slice(0, 7) !== ym) return false;
    const t = tsMs(normCellTs(r.entered_at));
    return !isNaN(t) && t >= sinceMs;
  });
}
function prevMonthLateApproved_(ym) {
  const sh = getSS().getSheetByName('approved');
  if (!sh) return false;
  return lateApprovedTouches_(readSheetAsObjects(sh).rows, ym, Date.now() - 2 * 24 * 3600000);
}

/**
 * 手動跑一次：建立每日 05:00 的 dailyMonthlyRebuild 時間觸發器
 * （先刪除既有同 handler 的觸發器再建，跑幾次都不會重複）。
 * 注意：觸發時刻依 Apps Script「專案設定」的時區，請確認為台北 (GMT+8)。
 */
function setupMonthlyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dailyMonthlyRebuild') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyMonthlyRebuild').timeBased().everyDays(1).atHour(5).create();
  Logger.log('已建立 dailyMonthlyRebuild 每日 05:00 觸發器');
}

// refreshCurrentMonth 記錄「上次重算時 events 分頁的列數」用的 Script Properties key
/**
 * 打烊尖峰不重算月表（2026-09-20 實測後新增）。月表只是「呈現」——events／approved／leave 才是
 * 資料來源，薪資歸集、核定頁、同仁打卡頁都不讀它，所以晚幾小時更新沒有任何功能影響；
 * 但整月重寫在十幾人的表上並不便宜，跟同仁下班打卡擠在同一段時間會把整個後端拖慢：
 * 2026-09-20 21:14–21:42 實測金山有 32–45% 的請求失敗或超過一分鐘，同一時段晚上沒人打卡的央廚 0%。
 * 這段期間的異動由 23 點之後的下一次、或每日 05:00 的全月重算補上。
 */
const MONTH_REFRESH_QUIET_HOURS = [20, 21, 22, 23];

/** 現在（台北）是不是「不重算月表」的時段。傳 nowTaipeiIso() 的字串；抽成函式是為了能單獨測。 */
function isMonthRefreshQuietHour(taipeiIso) {
  return MONTH_REFRESH_QUIET_HOURS.indexOf(Number(String(taipeiIso).substring(11, 13))) !== -1;
}

const REFRESH_LAST_ROW_PROP = 'REFRESH_CURRENT_MONTH_LAST_ROW';
// 同上，記錄 approved 分頁的列數（2026-07-13 新增：主管核定後 10 分鐘內月表也要反映，
// 不能只看 events 有沒有新列——主管核定不會新增 events 列）
const REFRESH_LAST_APPROVED_ROW_PROP = 'REFRESH_CURRENT_MONTH_LAST_APPROVED_ROW';
// 同上，記錄 leave 分頁的列數（A5 補漏：Eason 手填 leave 分頁也不會新增 events/approved 列，
// 原本只看那兩張表會漏掉請假異動，要等隔天 05:00 才反映）
const REFRESH_LAST_LEAVE_ROW_PROP = 'REFRESH_CURRENT_MONTH_LAST_LEAVE_ROW';

/**
 * 每 10 分鐘重算當月月表（給時間觸發器呼叫，不進 doPost 路由，Eason 2026-07-13 要求
 * 打卡後最多 10 分鐘反映到月表，不等隔天 05:00）。重用 rebuildMonth 既有核心，不複製邏輯。
 *
 * 三道防呆：
 *   1. events／approved／leave 三個分頁列數都沒變 → 沒有新打卡、新核定、也沒有新請假紀錄，
 *      直接 return（半夜空轉幾乎零成本；任一張表有新列就重算）。
 *   2. LockService 搶不到鎖（跟 05:00 的 dailyMonthlyRebuild 或手動 rebuild_month 撞期）
 *      → tryLock(0) 立刻放棄，不排隊等待，直接 return。
 *   3. 任何例外都吞掉只寫 log，不讓觸發器因丟例外被 Apps Script 自動停用。
 */
function refreshCurrentMonth() {
  // 打烊尖峰直接跳過（連鎖都不搶、一張表都不讀）——見 MONTH_REFRESH_QUIET_HOURS 的說明
  if (isMonthRefreshQuietHour(nowTaipeiIso())) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) {
    console.log('refreshCurrentMonth: 搶不到鎖，跳過本次（可能與 05:00 重算或手動 rebuild_month 重疊）');
    return;
  }
  try {
    const props = PropertiesService.getScriptProperties();
    const ss = getSS();
    const eventsSheet = ss.getSheetByName('events');
    const approvedSheet = ss.getSheetByName('approved');
    const leaveSheet = ss.getSheetByName('leave'); // 可能不存在（防禦同 approvedSheet 寫法）
    const lastRow = eventsSheet.getLastRow();
    const lastApprovedRow = approvedSheet ? approvedSheet.getLastRow() : 0;
    const lastLeaveRow = leaveSheet ? leaveSheet.getLastRow() : 0;
    const prevRow = parseInt(props.getProperty(REFRESH_LAST_ROW_PROP) || '0', 10);
    const prevApprovedRow = parseInt(props.getProperty(REFRESH_LAST_APPROVED_ROW_PROP) || '0', 10);
    const prevLeaveRow = parseInt(props.getProperty(REFRESH_LAST_LEAVE_ROW_PROP) || '0', 10);

    if (lastRow === prevRow && lastApprovedRow === prevApprovedRow && lastLeaveRow === prevLeaveRow) {
      return; // 三張表都沒有新增列，跳過本次重算
    }

    rebuildMonth(currentYmTaipei());
    props.setProperty(REFRESH_LAST_ROW_PROP, String(lastRow));
    props.setProperty(REFRESH_LAST_APPROVED_ROW_PROP, String(lastApprovedRow));
    props.setProperty(REFRESH_LAST_LEAVE_ROW_PROP, String(lastLeaveRow));
  } catch (err) {
    console.log('refreshCurrentMonth 執行失敗：' + err);
  } finally {
    lock.releaseLock();
  }
}

/**
 * 手動跑一次：建立每 10 分鐘一次的 refreshCurrentMonth 時間觸發器
 * （先刪除既有同 handler 的觸發器再建，跑幾次都不會疊加出第二顆）。
 * 部署後要在 Apps Script 編輯器手動執行一次本函式才會生效；本函式只建立觸發器，
 * 不會自己執行 refreshCurrentMonth。
 * 注意：觸發時刻依 Apps Script「專案設定」的時區，請確認為台北 (GMT+8)。
 */
/**
 * {action:'setup_triggers', admin_key} → 建立／重建月表相關的時間觸發器（冪等，可重複呼叫）。
 *
 * 為什麼要做成 action：時間觸發器只能由「已授權的執行身分」建立，原本得進 Apps Script 編輯器
 * 手動跑 setupMonthRefreshTrigger()＋在 UI 上點一個 05:00 的 dailyMonthlyRebuild。
 * 2026-08-22 新開的央廚／總部就是漏了這步 —— 兩支月表函式都在、卻從來沒被排程執行過，
 * 所以那兩家的試算表一直沒有 yyyy-MM 月表分頁。做成 action 之後新開店可以直接呼叫。
 *
 * ⚠ 月表只是「呈現」：events／approved／leave 才是資料來源，薪資歸集與核定頁都不讀月表，
 *   所以缺月表不影響時數與算薪，只影響開試算表直接看整月出勤。
 */
function handleSetupTriggers(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const WANT = [
    { fn: 'refreshCurrentMonth', desc: '每 30 分鐘重算當月月表（台北 20–23 點打烊尖峰不跑）',
      build: function () { ScriptApp.newTrigger('refreshCurrentMonth').timeBased().everyMinutes(30).create(); } },
    { fn: 'dailyMonthlyRebuild', desc: '每日 05:00 重算當月＋月初收尾凍結上月',
      build: function () { ScriptApp.newTrigger('dailyMonthlyRebuild').timeBased().everyDays(1).atHour(5).create(); } },
  ];
  const before = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  WANT.forEach(function (w) {
    // 冪等：同名的先刪掉再建，避免重複呼叫後同一支被排兩次
    ScriptApp.getProjectTriggers().forEach(function (t) {
      if (t.getHandlerFunction() === w.fn) ScriptApp.deleteTrigger(t);
    });
    w.build();
  });
  return { ok: true,
           created: WANT.map(function (w) { return w.fn + '（' + w.desc + '）'; }),
           before: before,
           after: ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); }) };
}

function setupMonthRefreshTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'refreshCurrentMonth') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('refreshCurrentMonth').timeBased().everyMinutes(30).create();
  Logger.log('已建立 refreshCurrentMonth 每 30 分鐘觸發器');
}

/** API：{action:'rebuild_month', admin_key, ym?}（ym 缺省＝當月）。GAS 專屬，mock 不實作。 */
function handleRebuildMonth(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = body.ym || currentYmTaipei();
  // 夜間 QA 低-1：與 dailyMonthlyRebuild 同一把鎖
  const lock = LockService.getScriptLock();
  try { lock.waitLock(30000); } catch (e) { return { ok: false, error: 'busy' }; }
  try {
    const rows = rebuildMonth(ym);
    return { ok: true, ym: ym, rows: rows };
  } finally { lock.releaseLock(); }
}

/** 手動觸發 recheckPendingApprovalStatuses（平常由 05:00 觸發器跑），供部署後驗證用。 */
function handleRecheckApprovals(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  let result;
  try { result = recheckPendingApprovalStatuses(); }
  finally { try { missAdjRedo_(); } catch (e) { console.log('緊接忘打卡單補算失敗（不影響重算結果）：' + e); } }      // 手動重算讀不到申請表的人日也記進補算清單
  const out = { ok: true, checked: result.checked, fixed: result.fixed };
  if (result.pay_locked) out.pay_locked = result.pay_locked;   // 薪資已鎖定而略過的天數（2026-11-15）
  return out;
}

/* ============================================================
 * 管理用函式：在 Apps Script 編輯器手動執行，不經 API。
 * （排班 app 整合暫緩，名冊管理與裝置核准先由這裡操作。）
 * 用法：在編輯器裡開一個暫時函式帶參數呼叫，例如
 *   function run() { addEmployee('王小明'); }
 * 然後選 run 執行，結果看「執行紀錄」（Logger）。
 * ============================================================ */

/**
 * 新增員工。empId 可省略，省略時自動編號（接續現有最大 E 編號，如 E03）。
 * 執行後 Logger 印出該員工的專屬連結參數（?k=金鑰）。
 */
function addEmployee(name, empId) {
  if (!name) throw new Error('請提供員工姓名，例如 addEmployee("王小明")');
  const ss = getSS();
  const rosterSheet = ss.getSheetByName('roster');
  const rosterRows = readSheetAsObjects(rosterSheet).rows;

  if (!empId) {
    let maxNum = 0;
    rosterRows.forEach(function (r) {
      const m = String(r.emp_id).match(/^E(\d+)$/);
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    });
    empId = 'E' + ('0' + (maxNum + 1)).slice(-2);
  } else if (findRosterByEmpId(rosterRows, empId)) {
    throw new Error('emp_id 已存在：' + empId);
  }

  const key = genKey();
  rosterSheet.appendRow([empId, name, key, '', '', true]);
  Logger.log('已新增員工 %s（%s），專屬連結參數：?k=%s', name, empId, key);
  return { emp_id: empId, name: name, key: key };
}

/** 員工離職：active 設 false（不刪列、不動 key/裝置紀錄）。用法：deactivateEmployee('E03') */
function deactivateEmployee(empId) {
  const ss = getSS();
  const rosterSheet = ss.getSheetByName('roster');
  const roster = findRosterByEmpId(readSheetAsObjects(rosterSheet).rows, empId);
  if (!roster) throw new Error('找不到員工：' + empId);
  rosterSheet.getRange(roster.__rowIndex, ROSTER_HEADERS.indexOf('active') + 1).setValue(false);
  Logger.log('已將 %s（%s）設為離職（active=false）', roster.name, empId);
}

/** 收集所有待核准裝置，依 員工＋裝置碼 分組（內部共用）。 */
function collectPendingDevices() {
  const ss = getSS();
  const rosterRows = readSheetAsObjects(ss.getSheetByName('roster')).rows;
  // events.ts 若被 Sheets 轉成 Date 物件要先 normCellTs 正規化（勿自己重寫日期正規化，沿用既有 normCellTs）
  const eventRows = readSheetAsObjects(ss.getSheetByName('events')).rows.map(function (e) { e.ts = normCellTs(e.ts); return e; });

  const groups = {};
  eventRows.forEach(function (e) {
    if (e.status !== 'pending_device_approval') return;
    const gk = String(e.emp_id) + '||' + String(e.device_id);
    if (!groups[gk]) {
      const roster = findRosterByEmpId(rosterRows, e.emp_id);
      groups[gk] = {
        emp_id: String(e.emp_id),
        name: roster ? roster.name : '(不在名冊)',
        device_id: String(e.device_id),
        first_ts: String(e.ts),
        last_ts: String(e.ts),
        count: 0,
        // 主管頁判斷用（2026-08-03 新增，欄位為附加，不影響既有 listPendingDevices）：
        // 全部都在範圍內＝人確實在店裡，可安心核准；有超出範圍的要留意
        all_within_range: true,
        max_distance_m: 0,
      };
    }
    const g = groups[gk];
    g.count++;
    if (String(e.ts) < g.first_ts) g.first_ts = String(e.ts);
    if (String(e.ts) > g.last_ts) g.last_ts = String(e.ts);
    if (String(e.within_range).toLowerCase() !== 'true') g.all_within_range = false;
    const dist = Number(e.distance_m);
    if (isFinite(dist) && dist > g.max_distance_m) g.max_distance_m = Math.round(dist * 10) / 10;
  });

  return Object.keys(groups).map(function (k) { return groups[k]; })
    .sort(function (a, b) { return a.first_ts < b.first_ts ? -1 : 1; });
}

/** 列出所有待核准的新裝置（姓名、裝置碼、首次時間、筆數），結果看 Logger。 */
function listPendingDevices() {
  const pending = collectPendingDevices();
  if (pending.length === 0) {
    Logger.log('目前沒有待核准的裝置。');
    return;
  }
  pending.forEach(function (g) {
    Logger.log(
      '員工 %s（%s）｜裝置碼 %s｜首次 %s｜共 %s 筆待核准',
      g.name, g.emp_id, g.device_id, g.first_ts, String(g.count)
    );
  });
}

/** 取該員工最新（最後打卡）的待核准裝置；沒有則丟錯誤（內部共用）。 */
function latestPendingDevice(empId) {
  const pending = collectPendingDevices().filter(function (g) { return g.emp_id === String(empId); });
  if (pending.length === 0) throw new Error('員工 ' + empId + ' 沒有待核准的裝置');
  pending.sort(function (a, b) { return a.last_ts < b.last_ts ? -1 : 1; });
  return pending[pending.length - 1];
}

/**
 * 核准某員工「最新一個」待核准裝置：roster 改綁該裝置，
 * 該員工該裝置所有 pending events 改 status=ok、device_match=true。
 * 用法：approvePendingDevice('E01')
 */
function approvePendingDevice(empId) {
  const target = latestPendingDevice(empId);
  const result = applyDeviceDecision(empId, target.device_id, true);
  Logger.log('已核准 %s（%s）的裝置 %s，共更新 %s 筆事件', target.name, empId, target.device_id, String(result.changed));
}

/**
 * 拒絕某員工「最新一個」待核准裝置：pending events 改 status=rejected_device，
 * roster 不改綁。用法：rejectPendingDevice('E01')
 */
function rejectPendingDevice(empId) {
  const target = latestPendingDevice(empId);
  const result = applyDeviceDecision(empId, target.device_id, false);
  Logger.log('已拒絕 %s（%s）的裝置 %s，共更新 %s 筆事件', target.name, empId, target.device_id, String(result.changed));
}

/**
 * 新增值班主管（2026-07-13 新增）。仿 addEmployee 慣例產生 key。
 * 執行後 Logger 印出主管專頁網址參數（?k=金鑰），貼到 manager.html 網址後面給該主管。
 * 用法：function run() { addManager('王經理'); }
 */
function addManager(name) {
  if (!name) throw new Error('請提供主管姓名，例如 addManager("王經理")');
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  const key = genKey();
  mgrSheet.appendRow([name, key, true]);
  Logger.log('已新增值班主管 %s，主管專頁網址參數：?k=%s', name, key);
  return { name: name, key: key };
}

/** 主管離職/停用：active 設 false（不刪列）。用法：deactivateManager('王經理的key或用下方寫法自查') */
function deactivateManagerByKey(key) {
  const ss = getSS();
  const mgrSheet = ss.getSheetByName('managers');
  const rows = readSheetAsObjects(mgrSheet).rows;
  const target = rows.filter(function (r) { return String(r.key) === String(key); })[0];
  if (!target) throw new Error('找不到主管金鑰：' + key);
  mgrSheet.getRange(target.__rowIndex, MANAGERS_HEADERS.indexOf('active') + 1).setValue(false);
  Logger.log('已將主管 %s 設為停用（active=false）', target.name);
}
