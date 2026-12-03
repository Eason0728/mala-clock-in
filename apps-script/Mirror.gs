/**
 * 跨店打卡鏡像（只部署到「總部」；2026-10-09 Eason 定案）
 *
 * 背景：總部人員（例如工號 HQ-01）領總部薪水，但大多在央廚打卡，紀錄躺在央廚的試算表。
 * 定案：總部的打卡表每天自動讀取（抄寫）她們在央廚的打卡紀錄，薪酬的「總部」門市列之後只讀總部自己的試算表。
 *
 * 做法（每天 04:00，在 05:00 的 dailyMonthlyRebuild 之前）：
 *   對 MIRROR_SOURCES 的每個來源，把來源試算表 events／approved／leave 裡「屬於 emp_prefix 開頭的人」的列
 *   完整複製到本試算表同名分頁，最右邊加一欄 mirror_src 填來源代碼（如 'CF'）。
 *   - 來源會就地改狀態（裝置核准 pending→ok、手動刪列、請假 upsert、核定重送），所以不能只追加：
 *     每次都「刪掉 mirror_src＝該來源的舊列，再依來源現況整批重寫」。
 *   - 本店自己的列（mirror_src 空白）一列都不動。
 *   - 先算完全部（讀來源、讀目標、配欄位）才開始寫；寫入順序是「先追加新列、再刪舊列」，
 *     中途失敗最糟是暫時重複、不會缺資料，下次執行會整批清掉重寫。
 *
 * 誰屬於誰（先看清楚三張表各自用什麼對人）：
 *   events   只有 emp_id（沒有姓名欄）            → emp_id 以 emp_prefix 開頭
 *   approved 有 emp_id 也有 name                   → emp_id 以 emp_prefix 開頭；emp_id 空白時才退回用姓名
 *   leave    只有姓名（日期／姓名／假別／時數）    → 姓名 ∈ 來源名冊中 emp_prefix 開頭者的姓名集合
 *
 * 設定放 MirrorConfig.js（部署的人放在 ~/mala-gas/hq-clock-in/，不進公開 repo），形狀見 MirrorConfig.example.gs。
 * 掛載：Code.gs 的 doPost 不認 MIRROR_HANDLERS，需用 tools/patch_hq_mirror.py 對總部的 程式碼.js 加 4 行掛載。
 * 回退：刪 Mirror.js／MirrorConfig.js、刪觸發器 mirrorFromSources；已鏡像的列用 mirror_src 篩選即可整批刪除。
 */

var MIRROR_COL = 'mirror_src';

/** 要鏡像的三張表。idCol／nameCol＝來源表裡對人的欄；norm＝寫入前要正規化的欄（ts／date）。 */
var MIRROR_TABLES = [
  { sheet: 'events',   idCol: 'emp_id', nameCol: '',     norm: { ts: 'ts' },                      required: true },
  { sheet: 'approved', idCol: 'emp_id', nameCol: 'name', norm: { date: 'date', entered_at: 'ts' }, required: true },
  { sheet: 'leave',    idCol: '',       nameCol: '姓名', norm: { '日期': 'date' },               required: false },
];

/** 讀設定並驗證；回 {ok, sources} 或 {ok:false, error, detail}。 */
function mirrorSources_() {
  if (typeof MIRROR_SOURCES === 'undefined' || !MIRROR_SOURCES || !MIRROR_SOURCES.length) {
    return { ok: false, error: 'no_mirror_config', detail: 'MirrorConfig.js 沒有 MIRROR_SOURCES' };
  }
  var seen = {};
  var out = [];
  for (var i = 0; i < MIRROR_SOURCES.length; i++) {
    var s = MIRROR_SOURCES[i] || {};
    var code = String(s.code || '').trim();
    var id = String(s.ss_id || '').trim();
    var prefix = String(s.emp_prefix || '').trim();   // 去空白（2026-11-04 對抗驗證：' HQ-' 對不到任何人，會把上次鏡像整批清掉）
    if (!code) return { ok: false, error: 'bad_mirror_config', detail: '第 ' + (i + 1) + ' 個來源沒有 code' };
    if (seen[code]) return { ok: false, error: 'bad_mirror_config', detail: '來源 code 重複：' + code };
    seen[code] = true;
    if (!id || id.indexOf('PASTE') === 0) return { ok: false, error: 'bad_mirror_config', detail: code + ' 的 ss_id 還是佔位' };
    // 空前綴＝「所有人」，會把整個來源店複製進來——一律擋掉
    if (!prefix.trim()) return { ok: false, error: 'bad_mirror_config', detail: code + ' 的 emp_prefix 不可為空' };
    try { if (typeof spreadsheetId === 'function' && id === spreadsheetId()) {
      return { ok: false, error: 'bad_mirror_config', detail: code + ' 的 ss_id 就是本試算表（不能自己抄自己）' };
    } } catch (e) { /* 取不到本店 ID 就略過這道檢查 */ }
    out.push({ code: code, ss_id: id, emp_prefix: prefix });
  }
  return { ok: true, sources: out };
}

/** 整張表讀成 {headers, rows:[{__row, cells:[...]}]}；全空白列略過。 */
function mirrorRead_(sheet) {
  var values = sheet.getDataRange().getValues();
  var headers = (values[0] || []).map(function (h) { return String(h == null ? '' : h); });
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var blank = values[i].every(function (c) { return c === '' || c == null; });
    if (!blank) rows.push({ row: i + 1, cells: values[i] });   // row＝試算表實際列號（1-based，含表頭）
  }
  return { headers: headers, rows: rows };
}

/** 日期／時間欄過 normCellTs／normCellDate，避免 Sheets 自動轉型造成讀回對不上。 */
function mirrorNorm_(kind, v) {
  if (kind === 'ts') return normCellTs(v);
  if (kind === 'date') return normCellDate(v);
  return v;
}

/** 來源一張表 → 屬於這位來源的列（以來源表頭為鍵的物件陣列，日期時間欄已正規化）。 */
function mirrorSelect_(table, data, prefix, names) {
  var H = data.headers;
  var iId = table.idCol ? H.indexOf(table.idCol) : -1;
  var iName = table.nameCol ? H.indexOf(table.nameCol) : -1;
  if (table.idCol && iId === -1 && !table.nameCol) throw new Error(table.sheet + ' 缺 ' + table.idCol + ' 欄');
  if (!table.idCol && iName === -1) throw new Error(table.sheet + ' 缺 ' + table.nameCol + ' 欄');
  var picked = [];
  data.rows.forEach(function (r) {
    var id = iId === -1 ? '' : String(r.cells[iId] == null ? '' : r.cells[iId]).trim();
    var nm = iName === -1 ? '' : String(r.cells[iName] == null ? '' : r.cells[iName]).trim();
    var hit;
    if (table.idCol) hit = id ? id.indexOf(prefix) === 0 : (nm !== '' && names[nm] === true);
    else hit = nm !== '' && names[nm] === true;
    if (!hit) return;
    picked.push(mirrorPickObj_(table, H, r.cells));
  });
  return picked;
}

/** 來源一列 → 以來源表頭為鍵的物件（日期時間欄已正規化）。每日重抄（mirrorSelect_）與作廢同步（mirrorPushRevoke_）共用同一支。 */
function mirrorPickObj_(table, H, cells) {
  var o = {};
  H.forEach(function (h, i) {
    if (!h) return;
    o[h] = table.norm[h] ? mirrorNorm_(table.norm[h], cells[i]) : cells[i];
  });
  return o;
}

/** 物件 → 依目標實際表頭排成要寫進目標的一列（來源沒有的欄＝空白；mirror_src 欄填來源代碼）。每日重抄（mirrorPlan_）與作廢同步共用同一支。 */
function mirrorTargetRow_(headers, mirrorIdx, o, code) {
  return headers.map(function (h, i) {
    if (i === mirrorIdx) return code;
    return (h in o) ? o[h] : '';
  });
}

/**
 * 全部算好、先不寫。回 {ok, plan} 或 {ok:false, error, detail}。
 * plan.tables[sheet] = { exists, headers(最終表頭), needHeader, curCols, remove:{code:[列號]}, add:{code:[[...]]}, warnings }
 */
function mirrorPlan_(sources, ss) {
  var plan = { sources: sources.map(function (s) { return s.code; }), tables: {}, warnings: [] };

  // 1) 讀每個來源、挑出屬於它的列
  var picked = {};   // code -> sheet -> {headers, rows}
  sources.forEach(function (src) {
    var sss;
    try { sss = SpreadsheetApp.openById(src.ss_id); }
    catch (e) { throw new Error(src.code + ' 的試算表開不起來：' + e.message); }
    var rosterSheet = sss.getSheetByName('roster');
    if (!rosterSheet) throw new Error(src.code + ' 缺 roster 分頁');
    var roster = mirrorRead_(rosterSheet);
    var iRid = roster.headers.indexOf('emp_id'), iRname = roster.headers.indexOf('name');
    if (iRid === -1 || iRname === -1) throw new Error(src.code + ' 名冊缺 emp_id／name 欄');
    var names = {};
    roster.rows.forEach(function (r) {
      var id = String(r.cells[iRid] == null ? '' : r.cells[iRid]).trim();
      var nm = String(r.cells[iRname] == null ? '' : r.cells[iRname]).trim();
      if (id.indexOf(src.emp_prefix) === 0 && nm) names[nm] = true;
    });
    // 名冊（含已離職的列）連一個符合前綴的人都沒有＝設定打錯，照跑會把目標上次鏡像的列整批刪掉、加 0 筆——停下來（2026-11-04）
    if (!Object.keys(names).length) throw new Error(src.code + ' 名冊沒有任何工號以「' + src.emp_prefix + '」開頭的人，請檢查 MirrorConfig 的 emp_prefix（為免清掉上次的鏡像，這次不執行）');
    // 夜間 QA 中-3：來源名冊若另有「工號不是這個前綴」的同名列（別人同名），這個姓名不能靠姓名抄（leave 只有姓名、approved 空工號列會退回姓名）
    // → 從 names 剔除並警告；寧可少抄不要多抄。只影響同名的人。
    var clash = {};
    roster.rows.forEach(function (r) {
      var id = String(r.cells[iRid] == null ? '' : r.cells[iRid]).trim();
      var nm = String(r.cells[iRname] == null ? '' : r.cells[iRname]).trim();
      if (nm && names[nm] === true && id.indexOf(src.emp_prefix) !== 0) clash[nm] = true;
    });
    Object.keys(clash).forEach(function (nm) {
      delete names[nm];
      plan.warnings.push(src.code + ' 名冊有同名「' + nm + '」但工號不是「' + src.emp_prefix + '」開頭，靠姓名比對的列（leave、工號空白的核定）不抄；有工號的列照抄');
    });
    picked[src.code] = {};
    MIRROR_TABLES.forEach(function (t) {
      var sh = sss.getSheetByName(t.sheet);
      if (!sh) {
        if (t.required) throw new Error(src.code + ' 缺 ' + t.sheet + ' 分頁');
        picked[src.code][t.sheet] = { headers: [], rows: [] };
        plan.warnings.push(src.code + ' 沒有 ' + t.sheet + ' 分頁，當作 0 筆');
        return;
      }
      var data = mirrorRead_(sh);
      picked[src.code][t.sheet] = { headers: data.headers, rows: mirrorSelect_(t, data, src.emp_prefix, names) };
    });
  });

  // 2) 讀目標、依「目標實際表頭」配欄
  MIRROR_TABLES.forEach(function (t) {
    var tsheet = ss.getSheetByName(t.sheet);
    var tp = { exists: !!tsheet, remove: {}, add: {}, warnings: [] };
    var headers, mirrorIdx, tdata = null;
    if (tsheet) {
      tdata = mirrorRead_(tsheet);
      headers = tdata.headers.slice();
      // 判斷欄位存在要看實際表頭，不能看程式常數
      mirrorIdx = headers.indexOf(MIRROR_COL);
      tp.curCols = headers.length;
      if (mirrorIdx === -1) { tp.needHeader = true; headers.push(MIRROR_COL); mirrorIdx = headers.length - 1; }
    } else {
      // 目標沒這張表（例如總部沒有 leave）：用第一個有表頭的來源的表頭建
      var base = [];
      sources.forEach(function (s) { if (!base.length) base = picked[s.code][t.sheet].headers.filter(function (h) { return h; }); });
      headers = base.slice(); headers.push(MIRROR_COL);
      mirrorIdx = headers.length - 1;
      tp.needHeader = true; tp.curCols = 0;
    }
    tp.headers = headers;

    sources.forEach(function (src) {
      // 要刪的舊列：目標表 mirror_src＝該來源（本店自己的列 mirror_src 空白，永遠不會命中）
      tp.remove[src.code] = [];
      if (tdata && !tp.needHeader) {
        tdata.rows.forEach(function (r) {
          if (String(r.cells[mirrorIdx] == null ? '' : r.cells[mirrorIdx]).trim() === src.code) tp.remove[src.code].push(r.row);
        });
      }
      // 要寫的新列：依目標表頭排欄位（來源沒有的欄＝空白；目標沒有的來源欄＝丟棄並警告）
      var sp = picked[src.code][t.sheet];
      var dropped = sp.headers.filter(function (h) { return h && headers.indexOf(h) === -1; });
      if (dropped.length) tp.warnings.push(src.code + '.' + t.sheet + ' 來源有、目標沒有的欄位（未複製）：' + dropped.join('、'));
      tp.add[src.code] = sp.rows.map(function (o) { return mirrorTargetRow_(headers, mirrorIdx, o, src.code); });
    });
    plan.tables[t.sheet] = tp;
  });
  return plan;
}

function mirrorSummary_(plan, apply) {
  var out = { sources: [], warnings: plan.warnings.slice(), header_added: [], sheets_created: [] };
  plan.sources.forEach(function (code) {
    var o = { code: code, tables: {} };
    MIRROR_TABLES.forEach(function (t) {
      var tp = plan.tables[t.sheet];
      o.tables[t.sheet] = { removed: tp.remove[code].length, added: tp.add[code].length };
    });
    out.sources.push(o);
  });
  MIRROR_TABLES.forEach(function (t) {
    var tp = plan.tables[t.sheet];
    tp.warnings.forEach(function (w) { if (out.warnings.indexOf(w) === -1) out.warnings.push(w); });
    if (!tp.exists) out.sheets_created.push(t.sheet);
    else if (tp.needHeader) out.header_added.push(t.sheet);
  });
  return out;
}

/** 真正寫入。前提：plan 已全部算完。先補表頭／建表 → 追加新列 → 由下往上刪舊列。 */
function mirrorApply_(plan, ss) {
  MIRROR_TABLES.forEach(function (t) {
    var tp = plan.tables[t.sheet];
    var sheet = ss.getSheetByName(t.sheet);
    if (!sheet) {
      sheet = ss.insertSheet(t.sheet);
      sheet.getRange(1, 1, 1, tp.headers.length).setValues([tp.headers]);
    } else if (tp.needHeader) {
      sheet.getRange(1, tp.curCols + 1).setValue(MIRROR_COL);
    }

    // 追加新列（所有來源合併成一次寫入）
    var all = [];
    plan.sources.forEach(function (code) { tp.add[code].forEach(function (r) { all.push(r); }); });
    if (all.length) {
      var start = sheet.getLastRow() + 1;
      // 日期／時間欄先鎖成純文字，避免 Sheets 把 '2026-09-01' 自動轉成日期物件（讀回就對不上）
      tp.headers.forEach(function (h, i) {
        if (t.norm[h]) sheet.getRange(start, i + 1, all.length, 1).setNumberFormat('@');
      });
      sheet.getRange(start, 1, all.length, tp.headers.length).setValues(all);
    }

    // 刪舊列：先收集所有來源的列號，由下往上、連續的併成一段刪
    var del = [];
    plan.sources.forEach(function (code) { tp.remove[code].forEach(function (n) { del.push(n); }); });
    del.sort(function (a, b) { return b - a; });
    var i = 0;
    while (i < del.length) {
      var top = del[i], cnt = 1;
      while (i + cnt < del.length && del[i + cnt] === top - cnt) cnt++;
      sheet.deleteRows(top - cnt + 1, cnt);
      i += cnt;
    }
  });
}

/** 核心：apply=false 乾跑（零副作用：不補表頭、不建表、不寫入）。 */
function mirrorCore_(apply) {
  var cfg = mirrorSources_();
  if (!cfg.ok) return cfg;
  var lock = null;
  if (apply) {
    lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) return { ok: false, error: 'busy', detail: '另一個鏡像或寫入正在進行，請稍後再試' };
  }
  try {
    var ss = getSS();
    var plan;
    try { plan = mirrorPlan_(cfg.sources, ss); }
    catch (e) { return { ok: false, error: 'mirror_plan_failed', detail: String(e && e.message || e) }; }   // 一步失敗＝完全沒寫
    var res = mirrorSummary_(plan, apply);
    if (apply) {
      mirrorApply_(plan, ss);
      try { PropertiesService.getScriptProperties().setProperty('mirror_last_ok', nowTaipeiIso()); } catch (e2) { /* 記號寫不進去不影響結果 */ }
    }
    res.ok = true; res.apply = !!apply;
    return res;
  } finally {
    if (lock) lock.releaseLock();
  }
}

/** 時間觸發器呼叫（每天 04:00）。忽略觸發事件參數；失敗就丟錯，讓 Apps Script 的執行紀錄與失敗通知看得到。 */
function mirrorFromSources() {
  var r = mirrorCore_(true);
  if (!r.ok) throw new Error('mirrorFromSources 失敗：' + r.error + (r.detail ? '（' + r.detail + '）' : ''));
  Logger.log('mirrorFromSources 完成：' + JSON.stringify(r.sources));
  return r;
}

/** 建立每日 04:00 觸發器（冪等：先刪同名再建）。atHour(4)＝04:00–05:00 之間執行，早於 05:00 的 dailyMonthlyRebuild。 */
function setupMirrorTrigger() {
  var before = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'mirrorFromSources') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('mirrorFromSources').timeBased().everyDays(1).atHour(4).create();
  var after = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  return { ok: true, before: before, after: after };
}

/** API：{action:'mirror_run', admin_key, apply} — apply:true 才寫；其餘（含沒帶）一律乾跑。 */
function handleMirrorRun(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  return mirrorCore_(body.apply === true);
}

/** API：{action:'mirror_setup_trigger', admin_key} — 建每日 04:00 觸發器（不必進編輯器）。 */
function handleMirrorSetupTrigger(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  return setupMirrorTrigger();
}

var MIRROR_HANDLERS = {
  mirror_run: handleMirrorRun,
  mirror_setup_trigger: handleMirrorSetupTrigger,
};

/* ══ 作廢申請時，同步拿掉別家抄過去的鏡像列（2026-12-03 主管選「乙，作廢時同步拿掉」）══
 * 部署在「被抄的那家」（來源，例：央廚）。每日重抄是抄入方（總部）來「拉」，來源本來不知道自己被誰抄，
 * 所以來源另放設定檔 MirrorPushConfig.js（不進公開 repo；形狀見 MirrorPushConfig.example.gs）：
 *   MIRROR_PUSH_TARGETS = [{ label: '總部', ss_id: '<抄入方打卡試算表 ID>', codes: ['CF'], emp_prefix: 'HQ-' }]
 *   codes＝抄入方 MirrorConfig 裡指到「本店這份表」的所有代碼（兩個代碼指同一份表就兩個都填）；emp_prefix 同抄入方設定。
 *   沒有這個設定檔（其他七店、總部、mini 核定引擎）＝這段完全不做事。
 * 誰呼叫：Requests.gs handleMgrReqVoid_，在「本店留底搬完、單子已標作廢」之後（作廢本身先完成）。開關 REVOKE_MIRROR_SYNC 在 Requests.gs。
 * 拿掉哪些：只拿掉「這次作廢在本店實際搬走的那幾列」在抄入方的鏡像——mirror_src 是 codes 之一，而且整列內容等於每日重抄
 *   會寫出的那一列（同一支 mirrorPickObj_／mirrorTargetRow_ 算；日期時間欄用 mirrorNorm_ 比）。對不到就不動；
 *   抄入方自己的列（mirror_src 空白）、別的來源代碼的列永遠不動。被搬走的列本店已經沒有了，下次重抄也不會再寫回去，
 *   所以拿掉後的樣子＝下次重抄後的樣子（只是提前）。
 * 怎麼刪：先整張讀一次找出要刪的列，再由下往上逐列「先讀那一列確認還是它、才刪」；對不上就停在那張表，剩下的留給重抄。
 * 什麼時候不做：03:45–05:15。抄入方每天 04 點重抄，它刪舊列用的是先算好的列號，這段時間別的專案刪列會讓它刪錯列。
 * 失敗（開不了、沒權限、逾時、刪到一半出錯）：作廢照樣成功（不回頭）；寫 mirror_push_log；下一次 04:00 重抄整批重寫、自然修正。
 * 每一次都寫本店 mirror_push_log 分頁（被拿掉那列的內容也在裡面，要復原照抄回抄入方即可）。 */
var MIRROR_PUSH_LOG_ = 'mirror_push_log';
var MIRROR_PUSH_LOG_HEAD_ = ['at', 'req_id', 'emp_id', 'date', 'target', 'sheet', 'code', 'result', 'detail', 'row'];
var MIRROR_PUSH_QUIET_ = { from: '03:45', to: '05:15' };
var MIRROR_PUSH_SHEETS_ = ['approved', 'leave'];   // 作廢只搬這兩張（Requests.gs reqRevokeFinal_）；events 不動

/** 讀推送設定。null＝沒設定（不做事）；{ok:false, detail}＝設定寫錯；{ok:true, targets}。 */
function mirrorPushTargets_() {
  if (typeof MIRROR_PUSH_TARGETS === 'undefined' || MIRROR_PUSH_TARGETS === null) return null;
  if (!Array.isArray(MIRROR_PUSH_TARGETS)) return { ok: false, detail: 'MIRROR_PUSH_TARGETS 不是陣列' };
  if (!MIRROR_PUSH_TARGETS.length) return null;
  var self = '';
  try { self = typeof spreadsheetId === 'function' ? String(spreadsheetId() || '') : ''; } catch (e) { self = ''; }
  var out = [];
  for (var i = 0; i < MIRROR_PUSH_TARGETS.length; i++) {
    var t = MIRROR_PUSH_TARGETS[i] || {};
    var label = String(t.label || ('第' + (i + 1) + '個抄入方')).trim();
    var id = String(t.ss_id || '').trim(), prefix = String(t.emp_prefix || '').trim();
    var codes = Array.isArray(t.codes) ? t.codes.map(function (c) { return String(c == null ? '' : c).trim(); }).filter(function (c) { return c; }) : [];
    if (!id || id.indexOf('PASTE') === 0) return { ok: false, detail: label + ' 的 ss_id 還是佔位' };
    if (self && id === self) return { ok: false, detail: label + ' 的 ss_id 就是本試算表' };
    if (!prefix) return { ok: false, detail: label + ' 的 emp_prefix 不可為空' };
    if (!codes.length) return { ok: false, detail: label + ' 沒有 codes' };
    out.push({ label: label, ss_id: id, codes: codes, emp_prefix: prefix });
  }
  return { ok: true, targets: out };
}

function mirrorPushQuiet_(iso) {
  var hm = String(iso || '').slice(11, 16);
  return hm >= MIRROR_PUSH_QUIET_.from && hm < MIRROR_PUSH_QUIET_.to;
}
function mirrorCellKey_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && typeof v.getTime === 'function') return 'D' + v.getTime();
  return String(v);
}
/** 目標上的一列（cells）是不是 exp（mirrorTargetRow_ 算出來的那一列）：mirror 欄比代碼；日期時間欄先過 mirrorNorm_；其餘照字面比。 */
function mirrorRowIs_(table, headers, mi, cells, exp) {
  for (var i = 0; i < headers.length; i++) {
    var a = cells[i];
    if (i === mi) { if (String(a == null ? '' : a).trim() !== exp[i]) return false; continue; }
    var k = table.norm[headers[i]];
    if (k) a = mirrorNorm_(k, a);
    if (mirrorCellKey_(a) !== mirrorCellKey_(exp[i])) return false;
  }
  return true;
}
/** 「同一天同一個人」的鍵（只用來數「像是這筆、但內容對不上沒刪」的列，不拿來決定刪哪列）：approved 用 date＋emp_id，leave 用 日期＋姓名。 */
function mirrorPushDayKey_(sheet, headers, cells) {
  var iD = headers.indexOf(sheet === 'leave' ? '日期' : 'date'), iP = headers.indexOf(sheet === 'leave' ? '姓名' : 'emp_id');
  if (iD === -1 || iP === -1) return '';
  return normCellDate(cells[iD]) + '|' + String(cells[iP] == null ? '' : cells[iP]).trim();
}
/** 被拿掉那列的原樣（寫進 mirror_push_log，要復原照抄回去）：數字維持數字；日期物件寫成 ISO 字串。 */
function mirrorRowObjLog_(headers, cells) {
  var o = {};
  headers.forEach(function (h, i) {
    if (!h) return;
    var v = cells[i];
    o[h] = (v && typeof v === 'object' && typeof v.toISOString === 'function') ? v.toISOString() : (v == null ? '' : v);
  });
  return o;
}

/** 一個抄入方。L(target, sheet, code, result, detail, row) 記錄。回 {target, removed:{approved, leave}, mismatch, error?}。 */
function mirrorPushOne_(t, moved, L) {
  var res = { target: t.label, removed: { approved: 0, leave: 0 }, mismatch: 0, other: 0 };
  var ss;
  try { ss = SpreadsheetApp.openById(t.ss_id); }
  catch (e) { res.error = 'open_failed'; L(t.label, '', '', 'open_failed', String(e && e.message || e)); return res; }
  MIRROR_PUSH_SHEETS_.forEach(function (name) {
    var mine = moved.filter(function (m) { return m.sheet === name; });
    if (!mine.length) return;
    var table = MIRROR_TABLES.filter(function (x) { return x.sheet === name; })[0];
    try {
      var sh = ss.getSheetByName(name);
      if (!sh) return;
      var data = mirrorRead_(sh), headers = data.headers, mi = headers.indexOf(MIRROR_COL);
      if (mi === -1) return;   // 抄入方這張表從沒抄過＝沒有鏡像列
      var exps = [], dayKeys = {};
      mine.forEach(function (m) {
        var o = mirrorPickObj_(table, m.head, m.vals);
        t.codes.forEach(function (c) { exps.push({ code: c, row: mirrorTargetRow_(headers, mi, o, c) }); });
        dayKeys[mirrorPushDayKey_(name, m.head, m.vals)] = true;
      });
      var hits = [], mm = 0, ot = 0;
      data.rows.forEach(function (r) {
        var code = String(r.cells[mi] == null ? '' : r.cells[mi]).trim();
        if (t.codes.indexOf(code) === -1) {   // 別的來源代碼：不動；同一天同一人卻有別的代碼＝可能是設定少填了別名，記下來
          if (code && dayKeys[mirrorPushDayKey_(name, headers, r.cells)]) ot++;
          return;
        }
        var e = exps.filter(function (x) { return x.code === code && mirrorRowIs_(table, headers, mi, r.cells, x.row); })[0];
        if (e) hits.push({ row: r.row, exp: e.row, code: code });
        else if (dayKeys[mirrorPushDayKey_(name, headers, r.cells)]) mm++;
      });
      res.mismatch += mm; res.other += ot;
      for (var j = hits.length - 1; j >= 0; j--) {   // 由下往上：前面要刪的列號不會位移
        var h = hits[j];
        var cur = sh.getRange(h.row, 1, 1, headers.length).getValues()[0];
        if (!mirrorRowIs_(table, headers, mi, cur, h.exp)) {
          res.error = res.error || 'changed';
          L(t.label, name, h.code, 'changed', '要刪之前那一列已經不是它（抄入方剛好在改表）；這張表剩下的留給下次重抄');
          break;
        }
        sh.deleteRow(h.row);
        res.removed[name]++;
        L(t.label, name, h.code, 'removed', '', mirrorRowObjLog_(headers, cur));
      }
      if (mm) L(t.label, name, '', 'mismatch', '同一天同一人有 ' + mm + ' 列鏡像內容對不上（可能被手改過），沒動、留給下次重抄');
      if (ot) L(t.label, name, '', 'other_code', '同一天同一人有 ' + ot + ' 列是別的來源代碼抄的，沒動；若那個代碼也指到本店，請把它加進 MirrorPushConfig 的 codes');
    } catch (e2) {
      res.error = res.error || 'write_failed';
      L(t.label, name, '', 'failed', String(e2 && e2.message || e2));
    }
  });
  if (!res.removed.approved && !res.removed.leave && !res.error && !res.mismatch) L(t.label, '', '', 'none', '抄入方沒有這次搬走的列的鏡像');
  return res;
}

/** 寫本店 mirror_push_log（一次寫完；寫不進去只記執行紀錄，不影響作廢）。 */
function mirrorPushLog_(rows, ss) {
  if (!rows.length) return;
  try {
    ss = ss || getSS();
    var sh = ss.getSheetByName(MIRROR_PUSH_LOG_), n = MIRROR_PUSH_LOG_HEAD_.length;
    if (!sh) { sh = ss.insertSheet(MIRROR_PUSH_LOG_); sh.getRange(1, 1, 1, n).setValues([MIRROR_PUSH_LOG_HEAD_]); }
    var start = sh.getLastRow() + 1;
    sh.getRange(start, 1, rows.length, n).setNumberFormat('@');   // 全部存成文字（日期不轉型、內容不會被當公式）
    sh.getRange(start, 1, rows.length, n).setValues(rows);
  } catch (e) { console.log('mirror_push_log 寫不進去：' + e + ' ' + JSON.stringify(rows)); }
}

/** 作廢同步本體。ctx：{req_id, emp_id, date, moved:[{sheet:'approved'|'leave', head:[…], vals:[…]}]（本店這次實際搬走的列）, ss?（本店試算表，免得再開一次）}。
 *  回 null＝不用做（沒設定、這個人不是被抄的人、這次沒搬到列）；否則回摘要（作廢回應的 mirror 欄）。不丟錯。 */
function mirrorPushRevoke_(ctx) {
  var cfg = mirrorPushTargets_();
  if (!cfg) return null;
  var moved = (ctx && ctx.moved) || [];
  if (!moved.length) return null;
  var emp = String(ctx.emp_id == null ? '' : ctx.emp_id).trim();
  var now = nowTaipeiIso(), log = [], out;
  var L = function (target, sheet, code, result, detail, row) {
    log.push([now, String(ctx.req_id || ''), emp, String(ctx.date || ''), target, sheet, code, result, detail || '', row ? JSON.stringify(row) : '']);
  };
  if (!cfg.ok) {
    L('', '', '', 'bad_config', cfg.detail);
    out = { result: 'failed', error: 'bad_config' };
  } else {
    var targets = cfg.targets.filter(function (t) { return emp && emp.indexOf(t.emp_prefix) === 0; });
    if (!targets.length) return null;   // 不是被抄的人：抄入方不會有他的列（姓名相同的別人在重抄時就被剔除了）
    if (mirrorPushQuiet_(now)) {
      targets.forEach(function (t) { L(t.label, '', '', 'skipped', '抄入方每天 04 點重抄的時段（' + MIRROR_PUSH_QUIET_.from + '–' + MIRROR_PUSH_QUIET_.to + '）不動它的表，留給重抄'); });
      out = { result: 'skipped', reason: 'mirror_window' };
    } else {
      var res = targets.map(function (t) { return mirrorPushOne_(t, moved, L); });
      var bad = res.some(function (r) { return r.error || r.mismatch; });
      var any = res.some(function (r) { return r.removed.approved || r.removed.leave; });
      out = { result: !bad ? 'done' : any ? 'partial' : 'failed', targets: res };
    }
  }
  mirrorPushLog_(log, ctx.ss);
  return out;
}
