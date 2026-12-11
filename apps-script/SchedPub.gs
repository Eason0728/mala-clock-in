/* ══ 自動排班發布（2026-10-11，規格 ~/mala-store-ops docs/autoschedule/spec.md 第 8、10.2 節）══
 * 營運系統（Mac mini）鎖定一期班表 → POST sched_publish；解鎖 → sched_unpublish。只有光復這套部署（LINE Hub）收。
 * 規則：
 *   ‧svcKey 要等於指令碼屬性 SCHED_SVC_KEY（沒設就全部拒絕）；v 不是 1 或 2 → bad_version。
 *   ‧ScriptLock 包住「讀→比→寫」；seq ≤ 已存的 → stale（不寫）；同一列最後一次的 op_id 重送 → 回上次結果（冪等）。
 *   ‧unpublish 留墓碑：seq 保留、資料清空，比它舊的 publish 晚到會因 seq 較小被擋，不會復活。
 *   ‧v:2（2026-10-19 工作站別）＝v1 加 cell 選填 w（站別 id，只在上班格）、頂層 stations:[{id,name}]；沒有站別時營運系統仍送 v:1。
 *   ‧人員只收 emp_id、name、cells（營運系統那端已白名單；這裡再丟掉其他欄位，不寫進試算表）。
 *   ‧每天的午餐／晚餐備註（2026-10-26，全店共用）：notes [{d, lunch, dinner}] 選填，舊版營運系統不帶也照收；
 *     只收本期 28 天內的日期、每格最多 SCHED_PUB_NOTE_MAX 字，存成 { 'yyyy-MM-dd': {lunch, dinner} }。
 *   ‧曠職排除代號（2026-11-26，曠職合約 v1.2）：cell 選填 x，只在 W 格、而且是 Code.gs KZ_PUB_X_ 的代號之一（v1.3 起五個：dir／hq_off／away／late／hol）才存，其他丟掉。
 *     只給薪資掃疑似曠職用（Payroll.gs payKzScan_）；同仁看的班表（schedPubDay_）不輸出。不改版本號（舊版直接丟掉這欄）。
 * 存放：光復打卡試算表分頁 sched_pub，一店一期一列：store｜period｜seq｜data｜last_op｜updated_at。
 * 讀取（出勤班表）：schedPubLoad_()，快取 SCHED_PUB_CACHE_SEC 秒，寫入時清快取。
 * 快取（2026-12-10 改分塊）：CacheService 單一值上限 100KB，已發布班表總量過 90KB（2026-11-29 起）後舊的「整包一個鍵」寫不進去、快取全失效，
 *   每次讀都鎖＋讀整張 sched_pub＋全部 JSON.parse。現在依「店|期」切成每塊 ≤ SCHED_PUB_CHUNK_MAX 位元組，另一個索引鍵（SCHED_PUB_CACHE_KEY）記版本與各塊的鍵、長度；
 *   先寫各塊、最後才寫索引，所以索引在＝各塊都寫完；任何一塊缺、長度對不上、解析失敗 → 整包當沒有快取、退回讀表重建。寫入班表時清索引（連各塊一起清）。 */
var SCHED_PUB_SHEET = 'sched_pub';
var SCHED_PUB_HEAD = ['store', 'period', 'seq', 'data', 'last_op', 'updated_at'];
var SCHED_PUB_CACHE_KEY = 'schedpub:v2';          // 索引鍵：{v:2, t:版本, k:[各塊的鍵], l:[各塊字元數]}
var SCHED_PUB_CACHE_CHUNK = 'schedpub:v2:c:';      // 各塊的鍵 ＝ 前綴＋版本＋':'＋序號
var SCHED_PUB_CACHE_SEC = 120;
var SCHED_PUB_CHUNK_MAX = 90000;                   // 每塊上限（UTF-8 位元組；CacheService 單值上限 100KB）
var SCHED_PUB_CHUNK_N_MAX = 50;                    // 超過這麼多塊（約 4.5MB）就不快取，照舊每次讀表
var SCHED_PUB_STATION_ID_MAX = 32;
var SCHED_PUB_STATION_NAME_MAX = 20;
var SCHED_PUB_MAX_CHARS = 45000;   // 試算表一格上限 50000 字元
var SCHED_PUB_NOTE_MAX = 60;       // 午餐／晚餐備註每格字數（營運系統那端同一個上限）

function schedPubSheet_() {
  var ss = getSS();
  var sh = ss.getSheetByName(SCHED_PUB_SHEET);
  if (!sh) { sh = ss.insertSheet(SCHED_PUB_SHEET); sh.getRange(1, 1, 1, SCHED_PUB_HEAD.length).setValues([SCHED_PUB_HEAD]); }
  return sh;
}

/** 分段班（二段班、三段班，營運系統 2026-10-27）：segs＝[{start,end,break_min}] 2～3 段，格式不對就整個不收（照舊顯示一整段） */
function schedPubCleanSegs_(segs) {
  if (!Array.isArray(segs) || segs.length < 2 || segs.length > 3) return null;
  var out = [];
  for (var i = 0; i < segs.length; i++) {
    var x = segs[i] || {};
    if (!/^\d{2}:\d{2}$/.test(String(x.start)) || !/^\d{2}:\d{2}$/.test(String(x.end))) return null;
    out.push({ start: String(x.start), end: String(x.end), break_min: Number(x.break_min) || 0 });
  }
  return out;
}
function schedPubClean_(b) {
  // （2026-11-04 夜間 QA）班別的 start／end 不是 HH:MM 就整份不收（回 null → 呼叫端回 bad_input）：
  //  否則 "undefined" 會被寫進表、同仁的 LINE 班表顯示 NaN 時數。
  var rawShifts = Array.isArray(b.shifts) ? b.shifts : [];
  for (var k = 0; k < rawShifts.length; k++) {
    var rs = rawShifts[k];
    if (!rs || !/^\d{2}:\d{2}$/.test(String(rs.start)) || !/^\d{2}:\d{2}$/.test(String(rs.end))) return null;
  }
  var shifts = rawShifts.map(function (s) {
    var o = { id: String(s.id), name: String(s.name || s.id).slice(0, SCHED_PUB_STATION_NAME_MAX), start: String(s.start), end: String(s.end), break_min: Number(s.break_min) || 0 };
    var g = schedPubCleanSegs_(s.segs);
    if (g) o.segs = g;
    return o;
  });
  // 夜間 QA 低-3（保守處理，不整份退件）：缺 emp_id 的列略過；格子 t 不在 R/H/W/L 的丟掉；l 截 4 字。
  var rows = (Array.isArray(b.rows) ? b.rows : []).filter(function (r) {
    return r && r.emp_id !== undefined && r.emp_id !== null && String(r.emp_id).trim() !== '';
  }).map(function (r) {
    return { emp_id: String(r.emp_id), name: String(r.name || ''), cells: (Array.isArray(r.cells) ? r.cells : []).map(function (c) {
      if (!c || !/^[RHWL]$/.test(String(c.t))) return { t: '' };   // 不認得的格子清成空格（cells 是依日期的位置陣列，不能真的刪掉，否則後面全部錯天）
      var o = { t: String(c.t) };
      if (c.s) o.s = String(c.s);
      if (c.l) o.l = String(c.l).slice(0, 4);
      if (c.s && c.w) o.w = String(c.w).slice(0, SCHED_PUB_STATION_ID_MAX);   // 站別只跟著上班格（有班別）存
      var kx = typeof kzPubX_ === 'function' ? kzPubX_(c) : '';   // 曠職排除代號（合約 v1.2／v1.3）：只有 W 格、KZ_PUB_X_ 代號之一才存；其他一律丟掉
      if (kx) o.x = kx;
      return o;
    }) };
  });
  var out = { start: String(b.start || ''), shifts: shifts, rows: rows };
  if (Array.isArray(b.stations) && b.stations.length) {
    out.stations = b.stations.filter(function (s) { return s && s.id && s.name; }).map(function (s) {
      return { id: String(s.id).slice(0, SCHED_PUB_STATION_ID_MAX), name: String(s.name).slice(0, SCHED_PUB_STATION_NAME_MAX) };
    });
  }
  var notes = schedPubCleanNotes_(b.notes, out.start);
  if (notes) out.notes = notes;
  return out;
}
/** notes [{d, lunch, dinner}] → { 'yyyy-MM-dd': {lunch?, dinner?} }；沒有任何備註回 null（不寫這個欄位） */
function schedPubCleanNotes_(list, start) {
  if (!Array.isArray(list) || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
  var end = schedPubAddDays_(start, 27), out = {}, any = false;
  list.forEach(function (n) {
    var d = n && String(n.d || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < start || d > end) return;
    var o = {};
    ['lunch', 'dinner'].forEach(function (k) {
      var v = n[k] == null ? '' : String(n[k]).trim().slice(0, SCHED_PUB_NOTE_MAX);
      if (v) o[k] = v;
    });
    if (o.lunch || o.dinner) { out[d] = o; any = true; }
  });
  return any ? out : null;
}

function schedPubWrite_(b, kind) {
  var key = PropertiesService.getScriptProperties().getProperty('SCHED_SVC_KEY');
  if (!key || b.svcKey !== key) return { ok: false, error: 'unauthorized' };
  if (b.v !== 1 && b.v !== 2) return { ok: false, error: 'bad_version' };
  if (typeof b.store !== 'string' || b.store.length > 12 || !/^T\d{2,}$/.test(String(b.period || '')) ||
      typeof b.seq !== 'number' || b.seq < 1 || Math.floor(b.seq) !== b.seq || typeof b.op_id !== 'string' || !b.op_id || b.op_id.length > 64) {
    return { ok: false, error: 'bad_input' };
  }
  var data = '';
  if (kind === 'publish') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.start || '')) || b.days !== 28 || !Array.isArray(b.rows)) return { ok: false, error: 'bad_input' };
    for (var i = 0; i < b.rows.length; i++) if (!b.rows[i] || !Array.isArray(b.rows[i].cells) || b.rows[i].cells.length !== 28) return { ok: false, error: 'bad_input' };
    var cleaned = schedPubClean_(b);
    if (!cleaned) return { ok: false, error: 'bad_input' };
    data = JSON.stringify(cleaned);
    if (data.length > SCHED_PUB_MAX_CHARS) return { ok: false, error: 'too_big' };
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    var sh = schedPubSheet_();
    var vals = sh.getDataRange().getValues();
    var at = -1;
    for (var r = 1; r < vals.length; r++) if (String(vals[r][0]) === b.store && String(vals[r][1]) === b.period) { at = r; break; }
    if (at > 0) {
      var cur = Number(vals[at][2]) || 0;
      if (String(vals[at][4]) === b.op_id) return { ok: true, seq: cur };
      if (b.seq <= cur) return { ok: false, error: 'stale', seq: cur };   // 附目前的 seq：營運系統資料庫從備份還原時能跳號重送
    }
    var row = [b.store, b.period, b.seq, data, b.op_id, new Date().toISOString()];
    var rng = at > 0 ? sh.getRange(at + 1, 1, 1, row.length) : sh.getRange(sh.getLastRow() + 1, 1, 1, row.length);
    rng.setNumberFormat('@').setValues([row]);    // 文字格式：光復的店別是空字串、期別 T01 不能被轉型
    schedPubCacheClear_();
    return { ok: true, seq: b.seq };
  } finally { lock.releaseLock(); }
}
function handleSchedPublish_(b) { return schedPubWrite_(b, 'publish'); }
function handleSchedUnpublish_(b) { return schedPubWrite_(b, 'unpublish'); }

/** 全部已發布的班表：{ 'store|period': {start, shifts, rows} }（墓碑不列） */
function schedPubLoad_() {
  var cache = CacheService.getScriptCache();
  var hit = schedPubCacheGet_(cache);
  if (hit) return hit;
  // 沒快取：跟寫入用同一把鎖再讀表、寫快取，避免「讀到舊的 → 寫入者清快取 → 再把舊的塞回快取」（GPT 上線前審查 5）
  var lock = LockService.getScriptLock();
  var locked = false;
  try { locked = lock.tryLock(10000); } catch (e) { locked = false; }
  try {
    if (locked) { hit = schedPubCacheGet_(cache); if (hit) return hit; }
    return schedPubReadSheet_(cache, locked);
  } finally { if (locked) lock.releaseLock(); }
}
function schedPubReadSheet_(cache, mayCache) {
  var sh = getSS().getSheetByName(SCHED_PUB_SHEET);
  var out = {};
  if (sh) {
    var vals = sh.getDataRange().getValues();
    for (var r = 1; r < vals.length; r++) {
      var d = String(vals[r][3] || '');
      if (!d) continue;
      try { out[String(vals[r][0]) + '|' + String(vals[r][1])] = JSON.parse(d); } catch (e) { /* 壞列略過 */ }
    }
  }
  if (mayCache) schedPubCachePut_(cache, out);   // 沒拿到鎖就只讀不寫快取
  return out;
}

/** 快取讀：索引與各塊都在、長度對得上、解析成功才回整包（跟讀表同形狀的新物件）；任何一處不對回 null（呼叫端退回讀表） */
function schedPubCacheGet_(cache) {
  try {
    var ix = cache.get(SCHED_PUB_CACHE_KEY);
    if (!ix) return null;
    var m = JSON.parse(ix);
    if (!m || m.v !== 2 || !m.t || !Array.isArray(m.k) || !Array.isArray(m.l) || m.k.length !== m.l.length) return null;
    var got = m.k.length ? cache.getAll(m.k) : {};
    var out = {};
    for (var i = 0; i < m.k.length; i++) {
      var c = got[m.k[i]];
      if (typeof c !== 'string' || c.length !== m.l[i]) return null;
      var part = JSON.parse(c);
      Object.keys(part).forEach(function (k) { out[k] = part[k]; });
    }
    return out;
  } catch (e) { return null; }
}
/** 快取寫：依「店|期」依序裝塊（每塊 ≤ SCHED_PUB_CHUNK_MAX 位元組）；單一「店|期」自己就超過、或超過 SCHED_PUB_CHUNK_N_MAX 塊就不快取。先寫各塊、最後寫索引 */
function schedPubCachePut_(cache, out) {
  try {
    var chunks = [], parts = [], size = 2, keys = Object.keys(out);
    for (var i = 0; i < keys.length; i++) {
      var piece = JSON.stringify(keys[i]) + ':' + JSON.stringify(out[keys[i]]);
      var pb = unescape(encodeURIComponent(piece)).length;
      if (pb + 2 > SCHED_PUB_CHUNK_MAX) return false;
      var add = pb + (parts.length ? 1 : 0);
      if (parts.length && size + add > SCHED_PUB_CHUNK_MAX) { chunks.push('{' + parts.join(',') + '}'); parts = []; size = 2; add = pb; }
      parts.push(piece); size += add;
    }
    if (parts.length) chunks.push('{' + parts.join(',') + '}');
    if (chunks.length > SCHED_PUB_CHUNK_N_MAX) return false;
    var t = Date.now().toString(36) + Math.random().toString(36).slice(2, 8), names = [], lens = [], obj = {};
    for (var j = 0; j < chunks.length; j++) { names.push(SCHED_PUB_CACHE_CHUNK + t + ':' + j); lens.push(chunks[j].length); obj[names[j]] = chunks[j]; }
    if (chunks.length) cache.putAll(obj, SCHED_PUB_CACHE_SEC);
    cache.put(SCHED_PUB_CACHE_KEY, JSON.stringify({ v: 2, t: t, k: names, l: lens }), SCHED_PUB_CACHE_SEC);
    return true;
  } catch (e) { return false; }   // 快取失敗照樣回應
}
/** 寫入班表後清快取：先清索引（讀的人看到索引沒了就退回讀表），各塊再盡力清；清不掉最多晚兩分鐘 */
function schedPubCacheClear_() {
  var cache = null, names = [];
  try { cache = CacheService.getScriptCache(); } catch (e) { return; }
  try { var m = JSON.parse(cache.get(SCHED_PUB_CACHE_KEY) || 'null'); if (m && Array.isArray(m.k)) names = m.k; } catch (e) { /* 只清索引 */ }
  try { cache.remove(SCHED_PUB_CACHE_KEY); } catch (e) { /* 快取清不掉最多晚兩分鐘 */ }
  try { if (names.length) cache.removeAll(names); } catch (e) { /* 各塊自己會過期 */ }
}

/* ── 期別換算（與營運系統 web/modules/schedule/period.js 同一套：2026-11-01＝T01 第 1 天，每期 28 天）── */
var SCHED_PUB_BASE = '2026-11-01';
function schedPubMs_(d) { return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)); }
function schedPubAddDays_(d, n) { return new Date(schedPubMs_(d) + n * 86400000).toISOString().slice(0, 10); }
function schedPubPeriodOf_(d) {
  var n = Math.floor(Math.round((schedPubMs_(d) - schedPubMs_(SCHED_PUB_BASE)) / 86400000) / 28) + 1;
  return n < 0 ? null : 'T' + ('0' + n).slice(-Math.max(2, String(n).length));
}
function schedPubIndex_(d) {
  var k = Math.round((schedPubMs_(d) - schedPubMs_(SCHED_PUB_BASE)) / 86400000) % 28;
  return k < 0 ? k + 28 : k;
}
var SCHED_PUB_OFF_LABEL = { R: '例假', H: '休息日', W: '', L: '請假' };
// 假別代號與營運系統 web/modules/schedule/rules.js 的 LEAVES 同一份（2026-10-31 營運系統指定休假可選事假、病假…）；不認得的照舊顯示「請假」
var SCHED_PUB_LEAVE_LABEL = { '特': '特休', '事': '事假', '病': '病假', '婚': '婚假', '喪': '喪假', '公': '公假', '產': '產假', '陪': '陪產假', '生': '生理假', '家': '家庭照顧假', '補': '補休', '國': '國定假日' };
/** 一格 → 出勤班表的一天（code／label／segs／hours／work／rest） */
function schedPubDay_(cell, shifts, stations) {
  if (!cell || !cell.t) return null;
  if (cell.s) {
    var sh = null;
    for (var i = 0; i < shifts.length; i++) if (shifts[i].id === cell.s) { sh = shifts[i]; break; }
    if (!sh) return { code: cell.s, label: cell.s, segs: [], hours: 0, work: true, rest: false, no_time: true };
    var a = +sh.start.slice(0, 2) * 60 + +sh.start.slice(3), b = +sh.end.slice(0, 2) * 60 + +sh.end.slice(3);
    var span = b > a ? b - a : b + 1440 - a;
    var label = sh.name + (cell.t === 'H' ? '（休息日出勤）' : '');
    var day = { code: cell.s, label: label, segs: sh.segs ? sh.segs.map(function (x) { return [x.start, x.end]; }) : [[sh.start, sh.end]], hours: Math.round(Math.max(0, span - (sh.break_min || 0)) / 60 * 100) / 100, work: true, rest: false };
    if (cell.w) {
      for (var j = 0; j < (stations || []).length; j++) if (stations[j].id === cell.w) { day.station = stations[j].name; break; }
    }
    return day;
  }
  var lab = cell.t === 'L' ? (SCHED_PUB_LEAVE_LABEL[cell.l] || '請假') : (SCHED_PUB_OFF_LABEL[cell.t] || '');
  return { code: cell.t === 'L' ? String(cell.l || 'L') : cell.t, label: lab, segs: [], hours: 0, work: false, rest: true };
}
/** 某人（可能綁多家店）某月、日期 ≥ fromDate 的天：{ 'yyyy-MM-dd': day }。同一天多家店都有班時取有上班的那家 */
function schedPubDaysFor_(pub, mine, dates) {
  var out = {};
  dates.forEach(function (d) {
    var p = schedPubPeriodOf_(d);
    if (!p) return;
    var idx = schedPubIndex_(d), best = null, bestNote = null;
    mine.forEach(function (x) {
      var data = pub[String(x.st.code) + '|' + p];
      if (!data) return;
      for (var i = 0; i < data.rows.length; i++) {
        if (String(data.rows[i].emp_id) !== String(x.row.emp_id)) continue;
        var day = schedPubDay_(data.rows[i].cells[idx], data.shifts || [], data.stations || []);
        if (day && (!best || (day.work && !best.work))) { best = day; bestNote = data.notes && data.notes[d] || null; }   // 備註跟著當天上班的那家店
      }
    });
    if (best && bestNote) { best = JSON.parse(JSON.stringify(best)); best.note = bestNote; }
    if (best) out[d] = best;
  });
  return out;
}
