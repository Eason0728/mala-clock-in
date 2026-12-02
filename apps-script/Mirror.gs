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
 *
 * 2026-12-01 主管定案「立刻同步」甲案（mala-clock-in feat/mirror-now）：
 *   ‧自動同步每天 4 次（MIRROR_HOURS：04、12、18、23 點；setupMirrorTrigger 冪等，先刪光同名再依 MIRROR_HOURS 各建一支）。
 *     23 點是 2026-12-01 晚主管定案加的夜間時段（18→23、23→04 各約 5 小時；atHour(23) 在 23:00–24:00 間跑，避開 19:50–22:00 打烊尖峰）。
 *   ‧薪資頁「立刻同步」：光復薪資後端（MirrorNow.gs）先在本試算表的 mirror_req 分頁寫一張單（ticket），
 *     再打本後端的 mirror_kick；這裡只認「本試算表裡真的有這張單、還沒用過、10 分鐘內開的」（不收任何金鑰，
 *     能寫這份試算表的只有擁有者帳號＝跟光復寫各店 ot_month 分頁同一個前提）。一張單只能跑一次。
 *   ‧寫入改成「就地覆寫上次的鏡像列」：新列先依序蓋掉舊鏡像列的位置，多的才加在最後，少的才刪
 *     （以前是先整批追加、再刪舊列：中間幾秒每筆重複，薪資剛好讀到就會算兩倍；刪列也會讓下面總部自己的列整批上移，
 *      主管同時核准裝置〔按列號寫、沒拿鎖〕可能寫錯列）。現在平常不刪列、不重複，只有來源真的少了列才刪。
 *   ‧讀來源（央廚表，最慢）移到鎖外；鎖只包「讀總部表→算列號→寫入」，總部同仁送單／核定被擋「忙碌」的時間變短。
 *   ‧有寫入時在 DutyFeed 記一筆「mirror_run、哪幾天」（寫之前、寫完各一筆）：Mac mini 的手改提醒認得是系統寫的
 *     （以前每天 04:00 觸發器那次沒記，04:35 會誤報總部 approved／leave「沒經過系統的變動」），考勤副本也只重讀那幾天。
 */

var MIRROR_COL = 'mirror_src';
var MIRROR_HOURS = [4, 12, 18, 23];        // 每天自動同步的整點（atHour：Google 在該小時內某一刻執行，不保證準點）；23＝2026-12-01 晚主管定案加的夜間時段
var MIRROR_REQ_SHEET = 'mirror_req';        // 「立刻同步」的單子與每次同步結果（光復 MirrorNow.gs 用同名常數，兩邊要一致）
var MIRROR_REQ_HEADERS = ['ticket', 'requested_at', 'store', 'operator', 'state', 'done_at', 'detail'];
var MIRROR_TICKET_RE = /^[A-Za-z0-9_-]{16,64}$/;
var MIRROR_TICKET_FRESH_MS = 10 * 60000;   // 單子開出後 10 分鐘內才能用
var MIRROR_FEED_MAX_DATES = 40;
/* 記進 DutyFeed 的只有 mini 手改提醒會比對的表（mala-clock-relay gstore.js ROW_SHEETS：approved、leave、requests；不比 events）。
   2026-12-01 外部審查第一輪擋項 3：DutyFeed／RelayG 的變動紀錄只有 {時間, 動作, 日期}、沒有「哪一張表」，mini 拿任何一筆紀錄的日期
   替那天的每一張表背書；以前把 events 的變動日也記進去，同日 leave 的真手改就被當成系統寫的而漏報。events 只有鏡像會動到的日子不再記。
   殘餘：approved 與 leave 同日都在這份清單裡時仍會互相背書（要分表得改 DutyFeed＋RelayG＋mini，見進度檔）。 */
var MIRROR_FEED_TABLES = ['approved', 'leave'];            // DutyFeed 一筆最多帶 40 天（RelayG 回 mini 也截 40）；超過就記不帶日期的一筆

/** 要鏡像的三張表。idCol／nameCol＝來源表裡對人的欄；norm＝寫入前要正規化的欄（ts／date）；dayCol＝這列算哪一天。 */
var MIRROR_TABLES = [
  { sheet: 'events',   idCol: 'emp_id', nameCol: '',     norm: { ts: 'ts' },                      required: true,  dayCol: 'ts' },
  { sheet: 'approved', idCol: 'emp_id', nameCol: 'name', norm: { date: 'date', entered_at: 'ts' }, required: true,  dayCol: 'date' },
  { sheet: 'leave',    idCol: '',       nameCol: '姓名', norm: { '日期': 'date' },               required: false, dayCol: '日期' },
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
    var o = {};
    H.forEach(function (h, i) {
      if (!h) return;
      o[h] = table.norm[h] ? mirrorNorm_(table.norm[h], r.cells[i]) : r.cells[i];
    });
    picked.push(o);
  });
  return picked;
}

/**
 * 全部算好、先不寫。回 {ok, plan} 或 {ok:false, error, detail}。
 * plan.tables[sheet] = { exists, headers(最終表頭), needHeader, curCols, remove:{code:[列號]}, add:{code:[[...]]}, warnings }
 */
function mirrorPlan_(sources, ss) {
  var src = mirrorPick_(sources);
  return mirrorPlanTarget_(sources, src.picked, ss, src.warnings);
}

/** 第 1 段：讀每個來源、挑出屬於它的列（只讀來源，不碰本試算表；可以在鎖外跑）。回 {picked, warnings}。 */
function mirrorPick_(sources) {
  var plan = { warnings: [] };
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
  return { picked: picked, warnings: plan.warnings };
}

/** 第 2 段：讀目標、依「目標實際表頭」配欄、算出要覆寫／刪的列號（apply 時要在鎖內跑）。 */
function mirrorPlanTarget_(sources, picked, ss, warnings) {
  var plan = { sources: sources.map(function (s) { return s.code; }), tables: {}, warnings: (warnings || []).slice() };
  MIRROR_TABLES.forEach(function (t) {
    var tsheet = ss.getSheetByName(t.sheet);
    var tp = { exists: !!tsheet, remove: {}, removeCells: {}, add: {}, warnings: [] };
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
      tp.removeCells[src.code] = [];   // 舊列內容：只拿來算「哪幾天真的變了」（DutyFeed 記變動用），不影響寫入
      if (tdata && !tp.needHeader) {
        tdata.rows.forEach(function (r) {
          if (String(r.cells[mirrorIdx] == null ? '' : r.cells[mirrorIdx]).trim() === src.code) {
            tp.remove[src.code].push(r.row);
            tp.removeCells[src.code].push(r.cells);
          }
        });
      }
      // 要寫的新列：依目標表頭排欄位（來源沒有的欄＝空白；目標沒有的來源欄＝丟棄並警告）
      var sp = picked[src.code][t.sheet];
      var dropped = sp.headers.filter(function (h) { return h && headers.indexOf(h) === -1; });
      if (dropped.length) tp.warnings.push(src.code + '.' + t.sheet + ' 來源有、目標沒有的欄位（未複製）：' + dropped.join('、'));
      tp.add[src.code] = sp.rows.map(function (o) {
        return headers.map(function (h, i) {
          if (i === mirrorIdx) return src.code;
          return (h in o) ? o[h] : '';
        });
      });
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

/** 一列的「哪一天」：dayCol 正規化後取前 10 字（yyyy-MM-dd），認不出來回 ''。cells 依 headers 排。 */
function mirrorRowDay_(t, headers, cells) {
  var i = headers.indexOf(t.dayCol);
  if (i === -1) return '';
  var v = t.norm[t.dayCol] ? mirrorNorm_(t.norm[t.dayCol], cells[i]) : cells[i];
  var s = String(v == null ? '' : v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}
/** 一列的比對字串：日期時間欄正規化、Date 物件換成毫秒，其餘原值（讀回型別不同只會多算幾天「有變」，不會漏）。 */
function mirrorRowKey_(t, headers, cells) {
  return JSON.stringify(headers.map(function (h, i) {
    var v = cells[i];
    if (t.norm[h]) return String(mirrorNorm_(t.norm[h], v));
    if (v instanceof Date) return v.getTime();
    return v == null ? '' : v;
  }));
}
/**
 * 這次同步「內容真的有變」的日子（排序）：每天比「舊鏡像列」與「新列」的內容（不看列號、不看順序）。
 * sheets（選填）＝只看這幾張表；沒給＝三張表合併（回應的 changed_dates／畫面「這次沒有新的…」用）。
 */
function mirrorChangedDates_(plan, sheets) {
  var out = {};
  MIRROR_TABLES.forEach(function (t) {
    if (sheets && sheets.indexOf(t.sheet) === -1) return;
    var tp = plan.tables[t.sheet];
    if (!tp) return;
    var H = tp.headers, byOld = {}, byNew = {};
    plan.sources.forEach(function (code) {
      (tp.removeCells[code] || []).forEach(function (cells) {
        var d = mirrorRowDay_(t, H, cells); (byOld[d] = byOld[d] || []).push(mirrorRowKey_(t, H, cells));
      });
      (tp.add[code] || []).forEach(function (cells) {
        var d = mirrorRowDay_(t, H, cells); (byNew[d] = byNew[d] || []).push(mirrorRowKey_(t, H, cells));
      });
    });
    var days = {};
    Object.keys(byOld).forEach(function (d) { days[d] = 1; });
    Object.keys(byNew).forEach(function (d) { days[d] = 1; });
    Object.keys(days).forEach(function (d) {
      if (!d) return;   // 認不出日期的列：不列（DutyFeed 只收 yyyy-MM-dd）
      var a = (byOld[d] || []).slice().sort().join('\n'), b = (byNew[d] || []).slice().sort().join('\n');
      if (a !== b) out[d] = 1;
    });
  });
  return Object.keys(out).sort();
}

/** 記一筆變動給 Mac mini（DutyFeed.gs；總部專案有這個檔，沒有就略過）。沒有變動的日子就不記；超過 40 天記一筆不帶日期的。 */
function mirrorFeedNote_(dates) {
  if (typeof dutyFeedNote_ !== 'function' || !dates || !dates.length) return;
  try {
    dutyFeedNote_({ action: 'mirror_run', dates: dates.length > MIRROR_FEED_MAX_DATES ? [] : dates }, { ok: true });
  } catch (e) { /* 記不了不影響同步；mini 每 30 分鐘整批對帳 */ }
}

/** 一段連續列號的區塊：sorted＝由小到大的列號 → [[起始列, 筆數, 在 sorted 裡的起點], ...] */
function mirrorRuns_(sorted) {
  var runs = [], i = 0;
  while (i < sorted.length) {
    var cnt = 1;
    while (i + cnt < sorted.length && sorted[i + cnt] === sorted[i] + cnt) cnt++;
    runs.push([sorted[i], cnt, i]);
    i += cnt;
  }
  return runs;
}

/** 在 sheet 的 start 列起寫入 rows（日期／時間欄先鎖成純文字，避免 Sheets 把 '2026-09-01' 自動轉成日期物件，讀回就對不上）。 */
function mirrorPut_(t, tp, sheet, start, rows) {
  if (!rows.length) return;
  tp.headers.forEach(function (h, i) {
    if (t.norm[h]) sheet.getRange(start, i + 1, rows.length, 1).setNumberFormat('@');
  });
  sheet.getRange(start, 1, rows.length, tp.headers.length).setValues(rows);
}

/**
 * 真正寫入。前提：plan 已全部算完（apply 時在鎖內算）。每個來源各自：
 *   新列依序「就地覆寫」這個來源上次的鏡像列位置（由上往下、連續的併成一段寫）
 *   → 新列比舊列多：多的（所有來源合併）加在最後 → 新列比舊列少：多出來的舊列（所有來源合併）由下往上刪。
 * 平常（來源只多不少）不刪任何列＝總部自己的列不會位移；每一刻都不會有整批重複的鏡像列；
 * 多個來源時，各來源只蓋自己上次的列（不會因為別的來源多一筆就把整批位置往後挪）。
 */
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

    var extra = [], del = [];
    plan.sources.forEach(function (code) {
      var adds = tp.add[code], old = tp.remove[code];   // old：mirrorPlanTarget_ 由上往下讀到的列號（已是遞增）
      var k = Math.min(old.length, adds.length);
      // 1) 就地覆寫：這個來源的 old[0..k) ← adds[0..k)
      mirrorRuns_(old.slice(0, k)).forEach(function (run) {
        mirrorPut_(t, tp, sheet, run[0], adds.slice(run[2], run[2] + run[1]));
      });
      adds.slice(k).forEach(function (r) { extra.push(r); });
      old.slice(k).forEach(function (n) { del.push(n); });
    });
    // 2) 多的新列加在最後（所有來源合併成一次寫入）
    if (extra.length) mirrorPut_(t, tp, sheet, sheet.getLastRow() + 1, extra);
    // 3) 多出來的舊列：由下往上、連續的併成一段刪（加在最後的列在它們下面，列號不受影響）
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

/**
 * 核心：apply=false 乾跑（零副作用：不補表頭、不建表、不寫入、不記變動）。
 * apply=true 的順序（2026-12-01 第二輪）：
 *   鎖外：讀來源 → 讀總部表先算一次「哪幾天會變」→ 記一筆變動（DutyFeed 門鈴在鎖外按，不拉長持鎖）
 *   鎖內：hooks.claim（立刻同步認領單子）→ 若別的同步在我讀來源之後才讀、而且已經寫進去了，就在鎖內重讀來源（舊快照不蓋新資料）
 *         → 重讀總部表、算列號 → 寫入 → 記下這次寫進去的來源是什麼時候讀的
 *   鎖外：再記一筆變動（寫完的時間＝mini 判斷「上次帶列以來」用）
 * 回應多 changed_dates（內容真的有變的日子）、ms（read_src＝讀來源、lock_wait＝等鎖、target＝鎖內，毫秒）、reread（鎖內重讀過來源）。
 */
var MIRROR_SRC_READ_PROP = 'mirror_src_read_ms';   // 最近一次「寫進總部表的那份來源」是什麼時候開始讀的（毫秒）
function mirrorCore_(apply, hooks) {
  var cfg = mirrorSources_();
  if (!cfg.ok) return cfg;
  var fail = function (e) { return { ok: false, error: 'mirror_plan_failed', detail: String(e && e.message || e) }; };   // 一步失敗＝完全沒寫
  var t0 = Date.now(), src, srcAt = t0;
  // 讀來源（央廚表，最慢的一段）在鎖外：總部的鎖本來就保護不到別人的表
  try { src = mirrorPick_(cfg.sources); } catch (e) { return fail(e); }
  var t1 = Date.now();
  if (!apply) {
    var dry;
    try { dry = mirrorPlanTarget_(cfg.sources, src.picked, getSS(), src.warnings); } catch (e) { return fail(e); }
    var dres = mirrorSummary_(dry, false);
    dres.changed_dates = mirrorChangedDates_(dry);
    dres.ms = { read_src: t1 - t0, lock_wait: 0, target: Date.now() - t1 };
    dres.ok = true; dres.apply = false;
    return dres;
  }
  // 鎖外先算一次會變的日子、先記一筆：mini 剛好在寫到一半時帶列，也查得到這幾天是系統在寫
  var pre;
  try { pre = mirrorPlanTarget_(cfg.sources, src.picked, getSS(), src.warnings); } catch (e) { return fail(e); }
  mirrorFeedNote_(mirrorChangedDates_(pre, MIRROR_FEED_TABLES));
  var t2a = Date.now();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, error: 'busy', detail: '另一個鏡像或寫入正在進行，請稍後再試' };
  var t2 = Date.now(), res = null, postDates = null;
  try {
    if (hooks && typeof hooks.claim === 'function') {
      var veto = hooks.claim();
      if (veto) return veto;
    }
    var props = PropertiesService.getScriptProperties();
    var last = Number(props.getProperty(MIRROR_SRC_READ_PROP) || 0), reread = false;
    if (last > srcAt) {   // 等鎖的時候，有另一次同步讀了比我新的來源、而且已經寫進去：照我手上的舊快照寫會把新資料蓋回去 → 重讀
      srcAt = Date.now();
      try { src = mirrorPick_(cfg.sources); } catch (e) { return fail(e); }
      reread = true;
    }
    var ss = getSS();
    var plan;
    try { plan = mirrorPlanTarget_(cfg.sources, src.picked, ss, src.warnings); } catch (e) { return fail(e); }
    res = mirrorSummary_(plan, true);
    var dates = mirrorChangedDates_(plan);
    res.changed_dates = dates;
    mirrorApply_(plan, ss);
    try {
      props.setProperty(MIRROR_SRC_READ_PROP, String(srcAt));
      props.setProperty('mirror_last_ok', nowTaipeiIso());
    } catch (e2) { /* 記號寫不進去不影響結果（最壞：下一次重疊時少重讀一次） */ }
    postDates = mirrorChangedDates_(plan, MIRROR_FEED_TABLES);
    res.ms = { read_src: t1 - t0, lock_wait: t2 - t2a, target: Date.now() - t2 };
    res.reread = reread;
    res.ok = true; res.apply = true;
  } finally {
    lock.releaseLock();
  }
  if (postDates) mirrorFeedNote_(postDates);   // 寫完再記一筆（鎖外）
  return res;
}

/* ═════ 同步紀錄分頁 mirror_req（「立刻同步」的單子＋每次自動同步的結果；只加列、不刪列，列號固定）═════ */

/** 取（必要時建）mirror_req 分頁；整張先設純文字，時間字串不會被轉成日期。create=false 時沒有就回 null。 */
function mirrorReqSheet_(ss, create) {
  var sh = ss.getSheetByName(MIRROR_REQ_SHEET);
  if (!sh && create) {
    sh = ss.insertSheet(MIRROR_REQ_SHEET);
    sh.getRange(1, 1, 1, MIRROR_REQ_HEADERS.length).setValues([MIRROR_REQ_HEADERS]);
    sh.getRange(1, 1, 1000, MIRROR_REQ_HEADERS.length).setNumberFormat('@');
  }
  return sh;
}
/** 讀全部單子 → [{row, ticket, requested_at, store, operator, state, done_at, detail}] */
function mirrorReqRows_(sh) {
  var v = sh.getDataRange().getValues(), H = (v[0] || []).map(String), out = [];
  for (var i = 1; i < v.length; i++) {
    var o = { row: i + 1 };
    MIRROR_REQ_HEADERS.forEach(function (h) {
      var j = H.indexOf(h), c = j === -1 ? '' : v[i][j];
      o[h] = (h === 'requested_at' || h === 'done_at') ? String(c instanceof Date ? normCellTs(c) : (c == null ? '' : c)) : String(c == null ? '' : c).trim();
    });
    out.push(o);
  }
  return out;
}
function mirrorReqFind_(sh, ticket) {
  return mirrorReqRows_(sh).filter(function (r) { return r.ticket === ticket; })[0] || null;
}
/** 改一張單的 state／done_at／detail（依實際表頭找欄；列號固定，因為這張表只加不刪）。 */
function mirrorReqSet_(sh, row, state, doneAt, detail) {
  var H = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  [['state', state], ['done_at', doneAt], ['detail', detail]].forEach(function (p) {
    var j = H.indexOf(p[0]);
    if (j !== -1) sh.getRange(row, j + 1).setValue(p[1]);
  });
}
/** 寫進 detail 欄的摘要：只有筆數、毫秒、錯誤代碼（不放警告——警告可能有姓名）。 */
function mirrorReqDetail_(res) {
  if (!res) return '';
  if (!res.ok) return JSON.stringify({ error: String(res.error || ''), detail: String(res.detail || '').slice(0, 200) });
  var n = {};
  (res.sources || []).forEach(function (s) {
    Object.keys(s.tables || {}).forEach(function (k) { n[k] = (n[k] || 0) + (s.tables[k].added || 0); });
  });
  return JSON.stringify({ added: n, changed_days: (res.changed_dates || []).length, ms: res.ms || null });
}
function mirrorTicketFresh_(requestedAt, now) {
  var t = new Date(String(requestedAt || '')).getTime();
  return isFinite(t) && now - t <= MIRROR_TICKET_FRESH_MS && t - now <= 2 * 60000;
}
/** 回給呼叫端的內容：去掉 warnings（可能有姓名）與 changed_dates 明細，只留筆數。 */
function mirrorKickOut_(res) {
  var out = { ok: !!res.ok };
  if (!res.ok) { out.error = res.error || 'failed'; if (res.detail) out.detail = String(res.detail).slice(0, 200); return out; }
  out.sources = res.sources;
  out.changed_n = (res.changed_dates || []).length;
  out.ms = res.ms || null;
  out.done_at = nowTaipeiIso();
  return out;
}

/** 時間觸發器呼叫（每天 04、12、18、23 點）。忽略觸發事件參數；失敗就丟錯，讓 Apps Script 的執行紀錄與失敗通知看得到。 */
function mirrorFromSources() {
  var r;
  try { r = mirrorCore_(true); }
  catch (e) { r = { ok: false, error: 'apply_failed', detail: String(e && e.message || e) }; }
  mirrorReqLogAuto_(r);
  if (!r.ok) throw new Error('mirrorFromSources 失敗：' + r.error + (r.detail ? '（' + r.detail + '）' : ''));
  Logger.log('mirrorFromSources 完成：' + JSON.stringify(r.sources));
  return r;
}
/** 自動同步也記一列（薪資頁顯示「上次同步」用）；記不了不影響同步結果。 */
function mirrorReqLogAuto_(r) {
  try {
    var sh = mirrorReqSheet_(getSS(), true), now = nowTaipeiIso();
    // 單號用「auto:」開頭：冒號不在 MIRROR_TICKET_RE 裡，外面拿這種單號打 mirror_kick 一律當不合法（探不出某次自動同步的結果）
    sh.appendRow(['auto:' + now.replace(/[^0-9]/g, '').slice(0, 14), now, '', '（自動）', r && r.ok ? 'ok' : (r && r.error === 'busy' ? 'busy' : 'fail'), now, mirrorReqDetail_(r)]);
  } catch (e) { /* 不影響同步 */ }
}

/**
 * 建立每日自動同步觸發器（冪等：先刪光所有 mirrorFromSources，再依 MIRROR_HOURS 各建一支）。
 * atHour(h)＝h 點到 h+1 點之間執行：04 點那支早於 05:00 的 dailyMonthlyRebuild。
 * 建到一半失敗（例如觸發器數量上限）回 ok:false 並列出現況；再跑一次會整批重建。
 */
function setupMirrorTrigger() {
  var before = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'mirrorFromSources') ScriptApp.deleteTrigger(t);
  });
  var err = null;
  try {
    MIRROR_HOURS.forEach(function (h) {
      ScriptApp.newTrigger('mirrorFromSources').timeBased().everyDays(1).atHour(h).create();
    });
  } catch (e) { err = String(e && e.message || e); }
  var after = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  var n = after.filter(function (f) { return f === 'mirrorFromSources'; }).length;
  if (err || n !== MIRROR_HOURS.length) return { ok: false, error: 'trigger_create_failed', detail: err || ('只建出 ' + n + ' 支'), before: before, after: after };
  return { ok: true, hours: MIRROR_HOURS.slice(), before: before, after: after };
}

/** API：{action:'mirror_run', admin_key, apply} — apply:true 才寫；其餘（含沒帶）一律乾跑。 */
function handleMirrorRun(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  // doPost 做完會用 dutyFeedNote_ 記一筆「不帶日期」的變動（mini 會把那段時間所有變動都當成系統寫的）：
  // 預覽沒有寫入、不該記；真的寫入時 mirrorCore_ 已經記了精確的日子。兩種都標成不用再記（dutyFeedNote_ 看到 dry_run 就跳過，只影響記變動）
  body.dry_run = true;
  return mirrorCore_(body.apply === true);
}

/** API：{action:'mirror_setup_trigger', admin_key} — 建每日 04、12、18、23 點觸發器（不必進編輯器）。 */
function handleMirrorSetupTrigger(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  body.dry_run = true;   // 只改觸發器、不動考勤資料：不記變動
  return setupMirrorTrigger();
}

/**
 * API：{action:'mirror_kick', ticket} — 薪資頁「立刻同步」（光復薪資後端 MirrorNow.gs 伺服器對伺服器呼叫）。
 * 不收金鑰：只認本試算表 mirror_req 分頁裡「真的有、state 空白、開單時間在 10 分鐘內（也不能是未來超過 2 分鐘）」那張單；
 * 單子只有能寫這份試算表的帳號開得出來。一張單只跑一次：
 *   ①鎖外先看一眼（已在跑／已有結果＝不排隊等鎖）②拿到鎖之後在鎖內再認領一次（state 改 running）。
 * 單號不合法、找不到、已用過、過期、未來，一律回同一個 {ok:false, error:'no_ticket'}，而且**不寫任何東西**
 * （不透露那張單的狀態；光復自己讀單子就知道）。確認是有效單（存在、空白、時間在範圍內）之後才可能寫：鎖內認領、結果、等不到鎖時標 busy。
 * 結果只由「認領到的那一次」寫回單子（ok／fail）；沒認領到就拿不到鎖的那次只在單子還是空白時標 busy，不會蓋掉別人的 running／ok。
 */
function handleMirrorKick(body) {
  var NO = { ok: false, error: 'no_ticket' };
  if (body && typeof body === 'object') body.dry_run = true;   // doPost 不再記不帶日期的變動（精確日子 mirrorCore_ 記過了）
  var ticket = String((body && body.ticket) || '').trim();
  if (!MIRROR_TICKET_RE.test(ticket)) return NO;
  var ss = getSS();
  var sh = mirrorReqSheet_(ss, false);
  var hit = sh ? mirrorReqFind_(sh, ticket) : null;
  if (!hit || hit.state) return NO;
  // 過期／未來的單：不寫任何東西（對外入口在確認是可執行的有效單之前一律不寫；過期與否由光復查單時自己判斷，外部審查第一輪擋項 1）
  if (!mirrorTicketFresh_(hit.requested_at, Date.now())) return NO;
  var claimed = false, res;
  try {
    res = mirrorCore_(true, { claim: function () {
      var again = mirrorReqFind_(sh, ticket);
      if (!again || again.state) return NO;
      mirrorReqSet_(sh, again.row, 'running', '', '');
      SpreadsheetApp.flush();   // 光復可能馬上回頭讀這張單
      claimed = true;
      return null;
    } });
  } catch (e) {
    res = { ok: false, error: 'apply_failed', detail: String(e && e.message || e) };   // 寫到一半出錯：下一次同步（含自動）會整批對齊
  }
  try {
    var cur = mirrorReqFind_(sh, ticket);   // 列號重找（這張表只加不刪，保險起見）
    if (cur && claimed) mirrorReqSet_(sh, cur.row, res.ok ? 'ok' : 'fail', nowTaipeiIso(), mirrorReqDetail_(res));
    // 沒認領到（鎖外讀表就失敗、或等不到鎖）：只在單子還是空白時標 busy／fail，不蓋掉別人的 running／ok
    else if (cur && !claimed && cur.state === '' && res.error !== 'no_ticket') mirrorReqSet_(sh, cur.row, res.error === 'busy' ? 'busy' : 'fail', nowTaipeiIso(), mirrorReqDetail_(res));
  } catch (e3) { /* 結果寫不回去：光復會回「還沒確認到結果」 */ }
  if (res.error === 'no_ticket') return NO;   // 認領時發現已被用＝同「已用過」
  return mirrorKickOut_(res);
}

var MIRROR_HANDLERS = {
  mirror_run: handleMirrorRun,
  mirror_setup_trigger: handleMirrorSetupTrigger,
  mirror_kick: handleMirrorKick,
};
