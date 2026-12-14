/* ══ 單日 10 小時（2026-11-06 起只提醒）、兩班間隔 11 小時擋（2026-11-01 Eason 定案；2026-11-02 從 12 改 11＝勞基法 §34 下限）══
   規格：~/Desktop/Claude/系統/打卡/工時上限與班距_規格_20261101.md
   - 只擋「上班卡」（下班卡一律照收，擋了就沒有離開的紀錄）：
     ①這張上班卡跟上一段班同一天（段落歸上班卡那天，跨夜算前一天）→ 當天已打卡加總滿 10 小時：
       2026-11-06 Eason 改成**不擋、只提醒**（code 'cap'、warn:true；打卡照收，畫面多一句）
       2026-11-23 時數改用新定義（Eason）：打卡時數（央廚／總部扣不打卡休息，其他店不扣班表休息）＋已核准請假、出差，
       跟滿 10 小時收卡同一支（Cap10.gs capTodayMs_）；總部鏡像列不算；打卡時數每張卡取整到 15 分（同核定參考時數），「X 小時」顯示取整後的數（同日主管定）
     ②上一段班在前一天以前 → 距離那張下班卡不到 11 小時就擋（照舊）
   - 跨店一起算：同一個人（姓名去空白）在別家店的打卡也算，別家店的試算表 ID 在 RestConfig.gs（只放 ~/mala-gas，不進公開 repo）。
   - 上一段忘了打下班卡（沒有下班時間）＝算不出間隔，不擋。沒有例外（主管 QR 也擋）。
   - 上一段忘了打上班卡、只有下班卡（2026-11-11 B07）：下班時間是知道的，班距照算；那一段不知道幾點上班，時數算 0。
     只認「今天以前」的（凌晨 06:00 前的下班卡算前一天）；今天的孤單下班卡不算——可能是第一段忘了打上班卡的二段班，
     也不能讓人先按一張下班卡來繞過班距。超過 16 小時配不成段的下班卡照舊不算。
   - 總開關：指令碼屬性 REST_RULE_ON 恰為 '1' 才擋（Eason 先通知店長再開）。
   - 任何一步出錯一律不擋（不能讓打卡因為這道檢查壞掉）。
   七店整檔共用；handleClock（各店 程式碼.js）與 liff_status 呼叫。 */
var REST_DAY_MAX_H = 10;
var REST_GAP_H = 11;          // 2026-11-02 Eason：12→11（法定下限，不能再低）
var REST_PAIR_H = 16;          // 上班卡往後 16 小時內的下班卡才配成一段（同 MONTHLY_PAIR_WINDOW_HOURS）
var REST_LOOKBACK_H = 40;      // 今天的段落（最早昨天 16:00 前上班的跨夜班不算今天）＋前一段的下班卡，多留一點
var REST_PEER_CACHE_S = 21600; // 別家店名冊快取 6 小時
/* 28 天週期加班（出勤規範 4-15、4-17，Eason 2026-11-08）：超過 36 小時提醒；滿 46 小時只擋會變成加班的上班卡（休息日、例假、國定假日，或今天已打滿 8 小時），正常班照打。
   時數在 ot_month 分頁（光復每天 09:00 寫，只有當天日期的列才算）。緊急關＝指令碼屬性 REST_OT_ON 設 '0'。 */
var REST_OT_WARN_H = 36;
var REST_OT_STOP_H = 46;
var REST_OT_BASE_H = 8;
var REST_OT_CACHE_S = 600;

function restOn_() {
  try { return PropertiesService.getScriptProperties().getProperty('REST_RULE_ON') === '1'; } catch (e) { return false; }
}
function restName_(v) { return String(v === null || v === undefined ? '' : v).replace(/\s/g, ''); }
function restMs_(ts) { var t = new Date(String(ts)).getTime(); return isNaN(t) ? NaN : t; }
function restDay_(ms) { return Utilities.formatDate(new Date(ms), 'Asia/Taipei', 'yyyy-MM-dd'); }
function restHm_(ms) { return Utilities.formatDate(new Date(ms), 'Asia/Taipei', 'HH:mm'); }
function restMd_(ms) { return Utilities.formatDate(new Date(ms), 'Asia/Taipei', 'M/d'); }

/** 打卡列（{ts,type,status}，可混多家店）→ 段落 [{in, out}]（毫秒）。算數＝非 rejected_*（同 lastCountedEvent）。
 *  上班卡後面接的是上班卡＝前一張沒有下班卡（忘打），那段不成立（算不出幾點下班）。
 *  下班卡前面沒有上班卡（上班卡忘了打，或被擋沒入帳）：2026-11-11（B07）起當成一段「只知道結束時間」的班
 *  {in:下班時間, out:下班時間, lone:true, day}——時數是 0；凌晨 06:00 前的歸前一天（同 Code.gs loneOutDate_）。
 *  restJudge_ 只拿「今天以前」的這種段當上一段的結束。前面有上班卡、但超過 16 小時配不成段的下班卡照舊不算。 */
function restSegments_(evs) {
  var list = (evs || []).filter(function (e) {
    return (e.type === 'in' || e.type === 'out') && String(e.status || '').indexOf('rejected_') !== 0 && !isNaN(restMs_(e.ts));
  }).map(function (e) { return { ms: restMs_(e.ts), type: String(e.type) }; })
    .sort(function (a, b) { return a.ms - b.ms; });
  var segs = [], open = null;
  list.forEach(function (e) {
    if (e.type === 'in') { open = e.ms; return; }
    if (open !== null && e.ms - open <= REST_PAIR_H * 3600000) segs.push({ in: open, out: e.ms });
    else if (open === null) segs.push({ in: e.ms, out: e.ms, lone: true, day: restHm_(e.ms) <= '06:00' ? restDay_(e.ms - 86400000) : restDay_(e.ms) });
    open = null;
  });
  return segs;
}

/** 純判斷：段落＋現在 → null（可以打）或 {code:'cap'|'gap', reason, hint, until}（until＝幾點起可以打，毫秒；cap 沒有）。
 *  day（2026-11-23）：Cap10.gs capTodayMs_ 的 {total, punch}——判斷用 total（新定義），畫面上的「已經上班 X 小時」顯示 punch（打卡取整到 15 分後）；
 *  沒給（舊呼叫、REST_CAP_ON 沒開、Cap10 算失敗）＝照舊用今天的段落加總。 */
function restJudge_(segs, nowMs, day) {
  var today = restDay_(nowMs), done = segs.filter(function (s) { return s.out <= nowMs; });
  if (!done.length) return null;
  var todays = done.filter(function (s) { return !s.lone && restDay_(s.in) === today; });   // 只有下班卡的那段不算「今天已經上過一段」
  if (todays.length) {
    var raw = todays.reduce(function (a, s) { return a + (s.out - s.in); }, 0) / 3600000;
    var ok = day && typeof day.total === 'number' && isFinite(day.total) && typeof day.punch === 'number' && isFinite(day.punch);
    var h = ok ? day.total / 3600000 : raw, shown = ok ? day.punch / 3600000 : raw;
    if (h >= REST_DAY_MAX_H) {
      // 收卡開關開著（day 有值）：時數取整到 15 分、字跟擋上班卡同一句（Cap10.gs capDayText_，2026-11-23）；沒開＝跟改版前一字不差
      var txt = (ok && typeof capDayText_ === 'function') ? capDayText_(day.punch, day.total - day.punch)
        : '你今天已經上班 ' + (Math.round(shown * 10) / 10) + ' 小時（一天最多 ' + REST_DAY_MAX_H + ' 小時）';
      return { code: 'cap', warn: true, reason: txt,
               hint: '再上班會超過 10 小時，請先跟店長確認', until: null };
    }
    return null;   // 同一天的第二段（二段班中間休息回來）不看間隔
  }
  // 上一段的結束：成段的班，加上今天以前只有下班卡的那種（今天的孤單下班卡不算，見檔頭）
  var ends = done.filter(function (s) { return !s.lone || s.day < today; });
  if (!ends.length) return null;
  var last = ends[ends.length - 1], until = last.out + REST_GAP_H * 3600000;
  if (nowMs >= until) return null;
  var sameDay = restDay_(until) === today;
  return { code: 'gap', reason: '你' + (restDay_(last.out) === today ? '今天 ' : ' ' + restMd_(last.out) + ' ') + restHm_(last.out) +
             ' 下班，兩班要隔 ' + REST_GAP_H + ' 小時，' + (sameDay ? '' : restMd_(until) + ' ') + restHm_(until) + ' 以後才能打上班卡',
           hint: '有問題請找值班主管', until: until };
}

/** 別家店（RestConfig.gs 的 REST_PEERS_：[{code, ss}]，跳過自己）跟這個人同名的在職同仁，近 REST_LOOKBACK_H 小時的打卡。
 *  名冊快取 6 小時（多數人只在一家店，不必每次開別家的表）；哪家讀不到就跳過那家。 */
function restPeerEvents_(name, sinceMs) {
  var t0 = Date.now();      // 只檢查分段計時（2026-12-14）：沒有計時時 chkTE_ 不記；只量時間、不改任何結果
  try { return restPeerEventsRaw_(name, sinceMs); } finally { if (typeof chkTE_ === 'function') { chkTE_('rest_peer', Date.now() - t0); chkTE_('rest_peer_n', 1); } }
}
function restPeerEventsRaw_(name, sinceMs) {
  var out = [], nm = restName_(name);
  if (!nm || typeof REST_PEERS_ === 'undefined' || !REST_PEERS_.length) return out;
  var selfId = '';
  try { selfId = getSS().getId(); } catch (e) { selfId = ''; }
  var cache = CacheService.getScriptCache();
  REST_PEERS_.forEach(function (p) {
    if (!p || !p.ss || p.ss === selfId) return;
    try {
      var ss = null, ids = null, ck = 'rpr:' + p.ss.slice(-12), hit = cache.get(ck);
      var roster = hit ? JSON.parse(hit) : null;
      if (!roster) {
        ss = SpreadsheetApp.openById(p.ss);
        roster = readSheetAsObjects(ss.getSheetByName('roster')).rows
          .filter(function (r) { return String(r.active).toLowerCase() === 'true'; })
          .map(function (r) { return [restName_(r.name), String(r.emp_id)]; });
        try { cache.put(ck, JSON.stringify(roster), REST_PEER_CACHE_S); } catch (e) {}
      }
      ids = roster.filter(function (r) { return r[0] === nm; }).map(function (r) { return r[1]; });
      if (!ids.length) return;
      ss = ss || SpreadsheetApp.openById(p.ss);
      readEventsSince(ss.getSheetByName('events'), sinceMs).rows.forEach(function (e) {
        if (ids.indexOf(String(e.emp_id)) >= 0) out.push({ ts: normCellTs(e.ts), type: String(e.type), status: String(e.status), store: p.code, source: String(e.source || ''), mirror: String(e.mirror_src || '') });   // source：滿 10 小時系統卡（Cap10.gs）
      });
    } catch (e) { Logger.log('REST 讀別家店 ' + p.code + ' 失敗：' + e); }
  });
  return out;
}

/** ot_month 分頁裡這個人今天那列 → {h, rest}，沒有回 null；任何錯誤回 null（不能讓打卡因為這道檢查壞掉）。 */
function restOtRow_(ss, name, nowMs) {
  try {
    if (PropertiesService.getScriptProperties().getProperty('REST_OT_ON') === '0') return null;
    var today = restDay_(nowMs), cache = CacheService.getScriptCache(), ck = 'rot:' + today, hit = cache.get(ck), map = hit ? JSON.parse(hit) : null;
    if (!map) {
      map = {};
      var sh = ss.getSheetByName('ot_month');
      if (sh) readSheetAsObjects(sh).rows.forEach(function (r) {
        var isToday = String(r.date).slice(0, 10) === today, ps = String(r.period_start || '').slice(0, 10), pe = String(r.period_end || '').slice(0, 10);
        // 09:00 同步前沿用同一週期昨天的時數；「今天是不是休息日」只認當天寫的列
        if (isToday || (ps && today >= ps && today <= pe)) map[restName_(r.name)] = { h: Number(r.ot_h) || 0, rest: isToday && String(r.rest).toUpperCase() === 'TRUE' };
      });
      try { cache.put(ck, JSON.stringify(map), REST_OT_CACHE_S); } catch (e) {}
    }
    return map[restName_(name)] || null;
  } catch (e) { Logger.log('REST 月加班讀取失敗（不擋）：' + e); return null; }
}
/** 純判斷：row＝restOtRow_ 的結果 → null、擋（code 'ot46'）或提醒（warn:true）。 */
function restOtJudge_(row, segs, nowMs) {
  if (!row || !(row.h > REST_OT_WARN_H)) return null;
  var today = restDay_(nowMs);
  var h = (segs || []).filter(function (s) { return s.out <= nowMs && restDay_(s.in) === today; })
    .reduce(function (a, s) { return a + (s.out - s.in); }, 0) / 3600000;
  var shown = Math.round(row.h * 10) / 10;
  if (row.h >= REST_OT_STOP_H) {
    if (row.rest || h >= REST_OT_BASE_H) {
      return { code: 'ot46', reason: '你這一期（28 天）加班已經 ' + shown + ' 小時（滿 ' + REST_OT_STOP_H + ' 小時），' + (row.rest ? '今天是休息日' : '今天也上滿 ' + REST_OT_BASE_H + ' 小時') + '，不能再打上班卡',
               hint: '正常班不受影響；有問題請找值班主管', until: null };
    }
    return { code: 'ot46', warn: true, reason: '你這一期（28 天）加班已經 ' + shown + ' 小時（滿 ' + REST_OT_STOP_H + ' 小時）', hint: '今天上滿 ' + REST_OT_BASE_H + ' 小時就不能再打上班卡' };
  }
  return { code: 'ot36', warn: true, reason: '你這一期（28 天）加班已經 ' + shown + ' 小時（超過 ' + REST_OT_WARN_H + ' 小時）', hint: '滿 ' + REST_OT_STOP_H + ' 小時後，休息日和超過 ' + REST_OT_BASE_H + ' 小時的上班卡會打不了' };
}

/** 這次請求最近一次算出的「只提醒」結果（滿 10 小時）；restCheckIn_ 每次先清掉。
 *  各店 程式碼.js 的 handleClock 把 restCheckIn_ 回傳非 null 當擋卡，所以提醒不能從回傳值出去——放這裡給 Liff.gs 打卡成功時讀。 */
var REST_LAST_WARN_ = null;

/** 這個人現在打上班卡會不會被擋 → null 或 restJudge_ 的結果（只會是 gap）。總開關關著、或任何錯誤都回 null。
 *  滿 10 小時（cap）不擋：回 null，結果放 REST_LAST_WARN_。ss＝本店試算表；roster＝本店名冊列（emp_id、name）。 */
function restCheckIn_(ss, roster, nowMs) {
  REST_LAST_WARN_ = null;
  if (!restOn_()) return null;
  try {
    var now = nowMs || Date.now(), since = now - REST_LOOKBACK_H * 3600000;
    var rows = readEventsSince(ss.getSheetByName('events'), since).rows;
    var mine = rows.filter(function (e) {
      return String(e.emp_id) === String(roster.emp_id);
    }).map(function (e) { return { ts: normCellTs(e.ts), type: String(e.type), status: String(e.status) }; });
    var peers = restPeerEvents_(roster.name, since);
    var segs = restSegments_(mine.concat(peers));
    // 滿 10 小時提醒的時數（2026-11-23 新定義）：只在收卡開關 REST_CAP_ON 開著時改用新定義（關著＝跟改版前完全一樣）；
    // 今天有完成的段才需要算（restJudge_ 只在那時看時數），跟收卡用同一支（Cap10.gs）
    var today = restDay_(now), day = null;
    if (typeof capTodayMs_ === 'function' && typeof capOn_ === 'function' && capOn_() &&
        segs.some(function (s) { return s.out <= now && !s.lone && restDay_(s.in) === today; })) {
      try { day = capTodayMs_(ss, roster, now, rows, peers); } catch (e) { day = null; }   // 算失敗不能連帶讓班距檢查失效
    }
    var r = restJudge_(segs, now, day), o = restOtJudge_(restOtRow_(ss, roster.name, now), segs, now);
    if (r && !r.warn) return r;
    if (o && !o.warn) return o;
    if (r || o) REST_LAST_WARN_ = r || o;
    return null;
  } catch (e) { Logger.log('REST 檢查失敗（不擋）：' + e); return null; }
}

/** liff_status 用：擋＝{blocked:true, code, reason, hint, until}；滿 10 小時＝{blocked:false, warn:{reason, hint}}；都沒有回 {blocked:false}。 */
function restStatus_(ss, roster) {
  var r = restCheckIn_(ss, roster);
  if (r) return { blocked: true, code: r.code, reason: r.reason, hint: r.hint, until: r.until };
  var w = REST_LAST_WARN_;
  return w ? { blocked: false, warn: { code: w.code, reason: w.reason, hint: w.hint } } : { blocked: false };
}

/** {action:'rest_rule_set', admin_key, on?:true|false, probe?:true} → 開／關這家店的擋卡（指令碼屬性 REST_RULE_ON）；不帶 on＝只查；
 *  probe＝順便實際開一次別家店的表，回 peer_ok／peer_bad（店代碼）。
 *  給上線腳本七店一起開關用（Eason 2026-11-01：先通知店長再開）。管理金鑰空字串一律擋（同 export_tables）。 */
function handleRestRuleSet_(body) {
  if (!body.admin_key || !checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  var props = PropertiesService.getScriptProperties();
  if (body.on === true) props.setProperty('REST_RULE_ON', '1');
  else if (body.on === false) props.deleteProperty('REST_RULE_ON');
  var peers = (typeof REST_PEERS_ === 'undefined') ? [] : REST_PEERS_, ok = [], bad = [], selfId = '';
  try { selfId = getSS().getId(); } catch (e) {}
  if (body.probe) peers.forEach(function (p) {   // 實際開一次別家店的表（跨店讀得到才算數）；只回店代碼，不回試算表 ID
    if (p.ss === selfId) return;
    try { SpreadsheetApp.openById(p.ss).getSheetByName('events'); ok.push(p.code); } catch (e) { bad.push(p.code); }
  });
  return { ok: true, on: restOn_(), peers: peers.length, peer_ok: ok, peer_bad: bad };
}
