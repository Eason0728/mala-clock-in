/**
 * 薪資頁加速第 2 步第一包（2026-12-01）：G1 補記沒計到的讀取、G2 同一請求只開一次薪資試算表、A 新舊雙讀比對（PAY_BATCH_SHADOW，只比對、不採用）。
 *
 * 不可降的標準（基準＝tests/helpers/bshadow-base.js 釘的主線 commit 的 Payroll.gs〔12/02 起；整合前是補休帳支援店帳號 PR 頭 de2f01a〕，sha1 釘住）：
 *   一、開關全關（PAY_TIMING 沒設）：四支被計時動作＋全部薪資動作＋06:00／09:00 觸發器的回應、所有試算表格子、找分頁（getSheetByName）的順序與次數
 *       跟基準逐位元組相同；開本系統試算表（openById SELF）每請求最多 1 次（G2，預期差異）。
 *   二、PAY_TIMING＝resp、雙讀關：回應去掉 _timing 後相同；_timing 拿掉毫秒後只有兩種差異——io 多 rso.<分頁>（G1）、io open.self 的 n 變 1（G2）。
 *   三、PAY_TIMING＝resp＋PAY_BATCH_SHADOW＝on：回應（去掉 _timing）與格子跟雙讀關時相同；_timing 只多 bs；新讀法轉出來的值在假 Sheets API 下逐格相同。
 *   四、雙讀失敗（沒權杖、fetchAll 丟例外、429、403、500、回應不是 JSON、服務不存在）：回應與格子照樣相同，只多失敗計數。
 *   五、型別轉換：字串、前面有 0 的文字數字、空白格、布林、數字、百分比、日期、日期時間、只有時間（1899-12-30）、公式結果、錯誤值、很長的 JSON、
 *       尾端空白列與空白欄、中間空白格、整張空白、不是從 A1 開始、時區不是台北——每一種都有對照。
 *   六、_timing（含 bs）過 mini 代轉的驗形狀規則（dzy-minikit kit/runner/proxy.js timingShapeOk：鍵 [a-z0-9_.]、葉值只准數字、字串只准 action／res、
 *       巢狀 ≤3、鍵 ≤400、整串 ≤4000），而且不含任何格子的值、姓名、工號、門市代碼、權杖。
 * 假 Apps Script＝tests/helpers/gs-sandbox.js；getDataRange 改成跟真的一樣只到有值的最後一列／欄（兩邊同一個假環境）。全部虛構資料。
 */
'use strict';
const path = require('path'), crypto = require('crypto'), cp = require('child_process'), vm = require('vm');
const H = require('./helpers/gs-sandbox');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); }
};
const ok = (c, m) => eq(!!c, true, m);

const NEW_SRC = H.R('apps-script/Payroll.gs');
/* 三種底版（自動認）：
 *   ① 2026-12-02 起：已 merge 主線（有 PAY_COMP_XOT_FROM＝補休抵加班算支援帳號那版之後）→ 基準＝tests/helpers/bshadow-base.js 的固定 commit
 *      （不用會變動的 origin/main；12/02 凌晨 6d760db、12/02 晚 d7e4119＝main 4c21c88＋PR 274 的合成合併）；
 *   ② 疊在補休帳支援店帳號 PR（de2f01a，有 PAY_CLOCK_MISSING）上（12/1 原始分支頭 fe50027）；
 *   ③ 只疊在分段計時版（6c3a8bb）上（替代分支 perf/pay-read-batch-shadow-timing）。
 * 之後再 merge 新的主線：只改 tests/helpers/bshadow-base.js 的 REF／SHA1（sha1＝`git show <commit>:apps-script/Payroll.gs | shasum | cut -c1-12`）。 */
const ON_MAIN = /var PAY_COMP_XOT_FROM =/.test(NEW_SRC);
const ON_COMPX = /PAY_CLOCK_MISSING/.test(NEW_SRC);
const BB = require('./helpers/bshadow-base');
const BASE_REF = process.env.PAY_BS_BASE || (ON_MAIN ? BB.REF : ON_COMPX ? 'de2f01a' : '6c3a8bb'),
  BASE_SHA1 = ON_MAIN ? BB.SHA1 : ON_COMPX ? '23e5c5413d9e' : '514dcc46e579';
const BASE_SRC = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE_REF + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
if (!process.env.PAY_BS_BASE && crypto.createHash('sha1').update(BASE_SRC).digest('hex').slice(0, 12) !== BASE_SHA1) throw new Error('基準內容不對');
console.log('基準＝' + BASE_REF + '（' + BASE_SHA1 + '）');
ok(/function payBsFinish_\(/.test(NEW_SRC) && /function paySelfSS_\(/.test(NEW_SRC), '本版有雙讀比對與只開一次');

/* ── 世界（同 payroll-timing 的設定：本店 SSLGF＝本系統表、支援店 SSLHQ＝另一份打卡表） ── */
const NAMES = ['林測一', '陳測二', '王測三', '張測四'];
const daysOf = (ym) => { const n = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); const a = []; for (let d = 1; d <= n; d++) a.push(ym + '-' + ('0' + d).slice(-2)); return a; };
const apRow = (d, id, name, h) => [d, id, name, '10:00-' + (10 + Math.ceil(h)) + ':00', h, '正常', '值班主管', d + 'T23:00:00+08:00', '', ''];
function clockData() {
  const own = { roster: [], approved: [], events: [], leave: [] }, hq = { roster: [], approved: [], events: [], leave: [] };
  NAMES.forEach((name, i) => {
    const id = 'E' + (i + 1);
    own.roster.push({ emp_id: id, name, key: 'K' + id, active: 'TRUE' });
    ['2026-10', '2026-11'].forEach((ym) => daysOf(ym).forEach((d, k) => {
      if (d > '2026-11-28' || (k + i) % 7 === 5 || (k + i) % 7 === 6) return;
      const h = i === 3 ? 4 + (k % 4) : 8 + (k % 3 === 0 ? 1.5 : 0);
      own.approved.push(apRow(d, id, name, h));
      own.events.push([d + 'T10:0' + (k % 9) + ':00', id, 'in'], [d + 'T' + (10 + Math.ceil(h)) + ':00:00', id, 'out']);
    }));
  });
  own.leave.push(['2026-10-14', NAMES[1], '事假', 4], ['2026-11-12', NAMES[1], '病假', 8]);
  [[0, 'H1'], [2, 'H3']].forEach(([i, hid]) => {
    hq.roster.push({ emp_id: hid, name: NAMES[i], key: 'K' + hid, active: 'TRUE' });
    ['2026-10-18', '2026-11-08', '2026-11-22'].forEach((d) => hq.approved.push(apRow(d, hid, NAMES[i], 5)));
  });
  return { own, hq };
}
const MASTER = NAMES.map((name, i) => ({ emp_id: 'E' + (i + 1), name, store: 'SSLGF', is_full_time: i === 3 ? 'false' : 'true',
  base: i === 3 ? 0 : 33000 + i * 1000, skill_allow: 1000, night_allow: 0, mgr_allow: 0, attend_cap: i === 3 ? 0 : 2000, ot_rate: 0,
  wage: i === 3 ? 200 : 0, labor_ins: 700, health_ins: 500, group_ins: 0, pension: 0, dormitory: 0,
  hire_date: i === 2 ? '2026-10-06' : '2023-02-01', leave_date: '', meal_allow: 0, active: 'true' }));
const STORES = [
  { code: 'SSLGF', name: '測試本店', clock_ss_id: '', active: 'true', sort: 1, support_group: 'sxl' },
  { code: 'SSLHQ', name: '測試支援店', clock_ss_id: 'PEER_HQ', active: 'true', sort: 2, support_group: 'sxl' },
];
const XMAP = [[1, 'E1', 'H1'], [3, 'E3', 'H3']].flatMap(([no, e, h]) => [
  { emp_no: String(no), pay_store: 'SSLGF', acct_store: 'SSLGF', emp_id: e, state: 'confirmed', not_support: 'false', synced_at: '2026-11-05T09:00:00+08:00' },
  { emp_no: String(no), pay_store: 'SSLGF', acct_store: 'SSLHQ', emp_id: h, state: 'confirmed', not_support: 'false', synced_at: '2026-11-05T09:00:00+08:00' }]);
const HOLIDAY = [
  { ym: '2026-10', store: '', red_days: 11, dates: '2026-10-09, 2026-10-26', note: '測試' },
  { ym: '2026-11', store: '', red_days: 9, dates: '', note: '測試' },
  { ym: '2026-12', store: '', red_days: 9, dates: '2026-12-25', note: '測試' },
];

/* 假 Sheets API：照真的 spreadsheets.get（includeGridData、ranges＝整張分頁）回 effectiveValue＋numberFormat.type；
   數字／字串／布林照型別、Date 回序號＋DATE_TIME、空白格回 {}、尾端空白照真的省略。tweak(id, title, rowData) 可以改回應（造差異）。 */
const TZ = 8 * 3600000;
const serialOf = (d) => (d.getTime() + TZ) / 86400000 + 25569;
function fakeApi(m, opt) {
  opt = opt || {};
  const books = Object.assign({ SELF: m.self }, m.peers);
  const calls = [];
  const one = (req) => {
    const mm = /\/spreadsheets\/([^?]+)\?(.*)$/.exec(req.url);
    calls.push({ id: decodeURIComponent(mm[1]), auth: req.headers && req.headers.Authorization });
    if (opt.code) return { getResponseCode: () => opt.code, getContentText: () => '{"error":{}}' };
    if (opt.badJson) return { getResponseCode: () => 200, getContentText: () => '<html>' };
    const id = decodeURIComponent(mm[1]), bk = books[id];
    const titles = mm[2].split('&').filter((p) => p.indexOf('ranges=') === 0).map((p) => decodeURIComponent(p.slice(7)).replace(/^'|'$/g, '').replace(/''/g, "'"));
    const sheets = titles.map((t) => {
      const sh = bk.sh[t];   // 直接拿分頁內容（不經 getSheetByName，免得算進找分頁紀錄）
      const vals = sh.values;
      let lastR = -1;
      vals.forEach((r, i) => { if ((r || []).some((c) => c !== '' && c != null)) lastR = i; });
      const rowData = vals.slice(0, lastR + 1).map((r) => {
        const row = (r || []).slice(); while (row.length && (row[row.length - 1] === '' || row[row.length - 1] == null)) row.pop();
        return { values: row.map((c) => {
          if (c === '' || c == null) return {};
          if (c instanceof Date) return { effectiveValue: { numberValue: serialOf(c) }, effectiveFormat: { numberFormat: { type: 'DATE_TIME' } } };
          if (typeof c === 'number') return { effectiveValue: { numberValue: c } };
          if (typeof c === 'boolean') return { effectiveValue: { boolValue: c } };
          return { effectiveValue: { stringValue: String(c) } };
        }) };
      });
      if (opt.tweak) opt.tweak(id, t, rowData);
      return { properties: { title: t }, data: [{ rowData }] };
    });
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ properties: { timeZone: opt.tz || 'Asia/Taipei' }, sheets }) };
  };
  m.sb.UrlFetchApp = Object.assign({}, m.sb.UrlFetchApp, { fetchAll: (reqs) => { if (opt.throwAll) throw new Error('假的 fetchAll 失敗'); return reqs.map(one); } });
  m.sb.ScriptApp = { getOAuthToken: () => { if (opt.noTok) throw new Error('沒權杖'); return 'TOK-FAKE-123'; } };
  return calls;
}

function mkWorld(src, props, tweak) {
  const ck = clockData();
  const m = H.make({ now: H.T('2026-11-29T10:00:00'), self: ck.own, peers: { PEER_HQ: ck.hq }, props: Object.assign({}, props || {}) });
  const logs = [];
  m.sb.console = { log: (...a) => logs.push(a.join(' ')), warn: () => {}, error: () => {}, info: () => {} };
  vm.runInContext(src, m.sb, { filename: 'apps-script/Payroll.gs' });
  const meta = JSON.parse(m.run('JSON.stringify({ n: PAY_SHEET_NAME, s: PAY_SHEETS })'));
  const DB = { master: MASTER, store: STORES, xmap: XMAP, holiday: HOLIDAY };
  Object.keys(DB).forEach((kind) => {
    const sh = m.self.insertSheet(meta.n[kind]), cols = meta.s[kind];
    sh.values.push(cols.slice());
    DB[kind].forEach((r) => sh.values.push(cols.map((c) => (r[c] === undefined ? '' : r[c]))));
  });
  if (!m.peers.PEER_HQ.getSheetByName('requests')) m.peers.PEER_HQ.insertSheet('requests').values.push(['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'hours', 'status']);
  // getDataRange 跟真的一樣：只到有值的最後一列、最後一欄（假環境原本會帶著尾端空白列）
  const LOG = m.LOG = [];
  const patchBook = (id, bk) => {
    const fix = (sh) => {
      if (sh.__fixed) return sh;
      sh.__fixed = true;
      sh.getDataRange = () => ({ getValues: () => {
        const v = sh.values; let lr = -1, lc = -1;
        v.forEach((r, i) => (r || []).forEach((c, j) => { if (c !== '' && c != null) { if (i > lr) lr = i; if (j > lc) lc = j; } }));
        if (lr < 0) return [['']];
        const out = []; for (let i = 0; i <= lr; i++) { const row = []; for (let j = 0; j <= lc; j++) { const c = (v[i] || [])[j]; row.push(c === undefined || c === null ? '' : c); } out.push(row); }
        return out;
      } });
      return sh;
    };
    const g = bk.getSheetByName, ins = bk.insertSheet;
    bk.getSheetByName = (nm) => { LOG.push('sheet:' + id + ':' + nm); const sh = g(nm); return sh ? fix(sh) : sh; };
    bk.insertSheet = (nm) => fix(ins(nm));
  };
  patchBook('SELF', m.self);
  Object.keys(m.peers).forEach((k) => patchBook(k, m.peers[k]));
  const oo = m.sb.SpreadsheetApp.openById;
  m.sb.SpreadsheetApp = Object.assign({}, m.sb.SpreadsheetApp, { openById: (id) => { LOG.push('open:' + id); return oo(id); } });
  m.logs = logs;
  if (tweak) tweak(m);
  return m;
}
const RESET = 'PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {}; EMPID_TEXT_DONE_ = {}; REQ_PEER_MEMO_ = {}; LIFF_STEPS_ = null; PAY_SELF_SS_ = null;';
function snap(m) {
  const one = (bk) => { const o = {}; Object.keys(bk.sh).sort().forEach((k) => { o[k] = bk.sh[k].values; }); return o; };
  const out = { SELF: one(m.self) };
  Object.keys(m.peers).sort().forEach((id) => { out[id] = one(m.peers[id]); });
  return JSON.stringify(out);
}
const K = 'ADM';
const IN10 = { E1: { hours: 170, extra_ot: 2, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0, support: [], full_attend: 1, work_days: 22, meal_on: 1, holiday_h: 0 } };
const IN11 = { E4: { hours: 80, extra_ot: 0, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0, support: [], work_days: 18, holiday_h: 0 } };
const STEPS = [
  ['10 月開頁（順便試算寫入）', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月重算', { action: 'payroll_calc', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月存工時', { action: 'payroll_input_set', ym: '2026-10', store: 'SSLGF', inputs: IN10 }],
  ['10 月存完重算', { action: 'payroll_calc', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月鎖定', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: true, operator: '會計' }],
  ['10 月已鎖定開頁', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月解鎖', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: false, reason: '測試', operator: '會計' }],
  ['11 月開頁（月中草稿）', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['11 月存工時', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: IN11 }],
  ['11 月重算', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['@2026-12-01T10:00:00', null],
  ['12/1 開 11 月（整月重算）', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['12/1 再開 11 月（不重算）', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['12/1 鎖定 11 月', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: true, operator: '會計' }],
  ['錯的金鑰', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', admin_key: 'WRONG' }],
];
const TM = ['payroll_month', 'payroll_calc', 'payroll_finalize', 'payroll_input_set'];
function run(m, steps) {
  const out = [];
  (steps || STEPS).forEach(([label, body]) => {
    if (label[0] === '@') { m.setNow(label.slice(1)); return; }
    m.run(RESET);
    const n0 = m.LOG.length;
    const text = m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ admin_key: K }, body)) } }).text;
    out.push({ label, action: body.action, text, snap: snap(m), log: m.LOG.slice(n0) });
  });
  return out;
}
const stripTm = (text) => { const mm = /,"_timing":(\{.*\})\}$/.exec(text); return mm ? { body: text.slice(0, mm.index) + '}', tm: JSON.parse(mm[1]) } : { body: text, tm: null }; };
const sheetsOnly = (log) => log.filter((x) => x.indexOf('sheet:') === 0);
const selfOpens = (log) => log.filter((x) => x === 'open:SELF').length;

/* ── 一、全關 ── */
const A = run(mkWorld(BASE_SRC, {}));
{
  const r = A.map((x) => { try { const j = JSON.parse(x.text); return j.ok === false ? j.error : 'ok'; } catch (e) { return 'bad'; } });
  console.log('基準各步：' + r.join(' / '));
  ok(r.filter((x) => x === 'ok').length >= 10, '基準大多數步驟成功（有真的讀寫）');
  ok(A.some((x) => selfOpens(x.log) >= 5), '基準同一請求會開本系統表好幾次（G2 要省的就是這個）');
}
function sameOff(W, tag) {
  eq(W.map((x, i) => (x.text === A[i].text ? '' : i + ' ' + x.label)).filter(Boolean), [], tag + '：回應逐字相同');
  eq(W.map((x, i) => (x.snap === A[i].snap ? '' : i + ' ' + x.label)).filter(Boolean), [], tag + '：所有試算表格子相同');
  eq(W.map((x, i) => (JSON.stringify(sheetsOnly(x.log)) === JSON.stringify(sheetsOnly(A[i].log)) ? '' : i + ' ' + x.label)).filter(Boolean), [], tag + '：找分頁的順序與次數相同');
  eq(W.map((x, i) => (JSON.stringify(x.log.filter((y) => y.indexOf('open:') === 0 && y !== 'open:SELF')) === JSON.stringify(A[i].log.filter((y) => y.indexOf('open:') === 0 && y !== 'open:SELF')) ? '' : i)).filter((v) => v !== ''), [], tag + '：開別店打卡表的順序與次數相同');
  // G2：開本系統表的次數每請求都不比基準多、最多 3 次（paySelfSS_ 1 次＋payHolEmpRows_／payReadNoCreate_ 這兩支刻意不改：payroll_status 的「只開一次、不重試走到建表」測試釘住它們自己的開法）
  eq(W.map((x, i) => selfOpens(x.log) <= Math.min(3, selfOpens(A[i].log)) || selfOpens(x.log) === selfOpens(A[i].log)).every(Boolean), true,
    tag + '：開本系統表每請求不比基準多、最多 3 次（G2；新版最多 ' + Math.max.apply(null, W.map((x) => selfOpens(x.log))) + ' 次、基準最多 ' + Math.max.apply(null, A.map((x) => selfOpens(x.log))) + ' 次）');
}
[[{}, '一 全關（沒設）'], [{ PAY_BATCH_SHADOW: 'on' }, '一 只開雙讀、計時沒開（雙讀不做）'], [{ PAY_TIMING: 'off', PAY_BATCH_SHADOW: 'ON ' }, '一 計時填錯值＋雙讀開']].forEach(([props, tag]) => {
  let fetched = 0, propReads = [];
  const m = mkWorld(NEW_SRC, props, (w) => {
    w.sb.UrlFetchApp = Object.assign({}, w.sb.UrlFetchApp, { fetchAll: () => { fetched++; return []; } });
    const gp = w.sb.PropertiesService.getScriptProperties;
    w.sb.PropertiesService.getScriptProperties = () => { const p = gp(); return Object.assign({}, p, { getProperty: (k) => { propReads.push(k); return p.getProperty(k); } }); };
  });
  sameOff(run(m), tag);
  eq([fetched, propReads.filter((k) => k === 'PAY_BATCH_SHADOW').length], [0, 0], tag + '：沒送任何批次讀、連 PAY_BATCH_SHADOW 都沒讀');
});

/* 全部薪資動作＋觸發器（全關）：回應、格子、找分頁跟基準相同 */
const ALL = JSON.parse(mkWorld(BASE_SRC).run('JSON.stringify(Object.keys(PAYROLL_HANDLERS).sort())'));
function runAll(m) {
  run(m);
  const out = [];
  ALL.forEach((a) => ['2026-10', '2026-11'].forEach((ym) => {
    m.run(RESET);
    const n0 = m.LOG.length;
    const text = m.sb.doPost({ postData: { contents: JSON.stringify({ action: a, admin_key: K, ym, store: 'SSLGF', inputs: {} }) } }).text;
    out.push({ label: a + ' ' + ym, text, snap: snap(m), log: m.LOG.slice(n0) });
  }));
  ['payAsOfDaily', 'payRestOverDaily'].forEach((fn) => {
    m.run(RESET);
    const n0 = m.LOG.length;
    let text; try { const r = m.sb[fn](); text = r === undefined ? 'undefined' : JSON.stringify(r); } catch (e) { text = 'threw ' + e.message; }
    out.push({ label: fn, text, snap: snap(m), log: m.LOG.slice(n0) });
  });
  return out;
}
{
  const FA = runAll(mkWorld(BASE_SRC)), FB = runAll(mkWorld(NEW_SRC));
  eq(FB.map((x, i) => (x.text === FA[i].text && x.snap === FA[i].snap ? '' : i + ' ' + x.label)).filter(Boolean), [], '一 全部 ' + ALL.length + ' 個薪資動作 ×2 個月＋2 個觸發器（' + FA.length + ' 步）：回應與格子逐字相同');
  eq(FB.map((x, i) => (JSON.stringify(sheetsOnly(x.log)) === JSON.stringify(sheetsOnly(FA[i].log)) ? '' : i + ' ' + x.label)).filter(Boolean), [], '一 同上：找分頁的順序與次數相同');
  eq(FB.map((x, i) => selfOpens(x.log) <= selfOpens(FA[i].log)).every(Boolean), true, '一 同上：開本系統表的次數每一步都不比基準多（新版合計 ' + FB.reduce((a, x) => a + selfOpens(x.log), 0) + ' 次、基準 ' + FA.reduce((a, x) => a + selfOpens(x.log), 0) + ' 次）');
}

/* ── 二、PAY_TIMING＝resp、雙讀關 ── */
const AT = run(mkWorld(BASE_SRC, { PAY_TIMING: 'resp' }));
const normTm = (t, dropNew) => {
  if (!t) return null;
  const io = {};
  Object.keys(t.io).sort().forEach((k) => { if (dropNew && (/^rso\./.test(k) || k === 'open.self')) return; io[k] = { n: t.io[k].n, rows: t.io[k].rows }; });
  return { action: t.action, res: t.res, seg: Object.keys(t.seg).sort(), io, cnt: t.cnt };
};
const BT = run(mkWorld(NEW_SRC, { PAY_TIMING: 'resp' }));
{
  eq(BT.map((x, i) => (stripTm(x.text).body === stripTm(AT[i].text).body && x.snap === AT[i].snap ? '' : i + ' ' + x.label)).filter(Boolean), [], '二 resp：回應（去掉 _timing）與格子跟基準相同');
  eq(BT.map((x, i) => (JSON.stringify(normTm(stripTm(x.text).tm, true)) === JSON.stringify(normTm(stripTm(AT[i].text).tm, true)) ? '' : i + ' ' + x.label)).filter(Boolean), [],
    '二 resp：_timing 拿掉毫秒、rso.*、open.self 之後跟基準相同（seg 鍵、io 鍵與 n／rows、cnt）');
  const rsoKeys = {}; BT.forEach((x) => { const t = stripTm(x.text).tm; if (t) Object.keys(t.io).filter((k) => /^rso\./.test(k)).forEach((k) => { rsoKeys[k] = (rsoKeys[k] || 0) + t.io[k].n; }); });
  console.log('  （參考）G1 新增的 io 鍵（假環境的分頁名是編號）與次數：' + JSON.stringify(rsoKeys));
  ok(Object.keys(rsoKeys).length >= 1, '二 G1：有記到不經 payRead／payClockRead 的讀表（rso.*）');
  eq(BT.filter((x) => TM.indexOf(x.action) >= 0 && stripTm(x.text).tm).map((x) => { const o = stripTm(x.text).tm.io['open.self']; return !o || o.n <= 1; }).every(Boolean), true, '二 G2：io open.self 每請求 n ≤ 1');
}
// G1 不重複記、不漏：spy 包在 readSheetAsObjects 最外層（外殼裡面），看呼叫堆疊——直接被 payRead／payClockRead 叫的不該記 rso，其他的都要記；
// 每請求 rso.* 的次數＝「不是 payRead／payClockRead 叫的」次數；請求結束後全域函式換回 spy
{
  const m = mkWorld(NEW_SRC, { PAY_TIMING: 'resp' }, (w) => {
    w.run('globalThis.__RSO = { own: 0, other: 0 }; readSheetAsObjects = (function (o) { return function () { var st = String(new Error().stack).split("\\n"); ' +
      'var hit = st.slice(2, 6).join(" "); if (/at payRead |at payClockRead /.test(hit)) globalThis.__RSO.own++; else globalThis.__RSO.other++; return o.apply(this, arguments); }; })(readSheetAsObjects); globalThis.__RSOw = readSheetAsObjects;');
  });
  const bad = [];
  let tot = 0, totRso = 0;
  STEPS.forEach(([label, body]) => {
    if (label[0] === '@') { m.setNow(label.slice(1)); return; }
    m.run(RESET + ' globalThis.__RSO = { own: 0, other: 0 };');
    const text = m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ admin_key: K }, body)) } }).text;
    const c = JSON.parse(m.run('JSON.stringify(globalThis.__RSO)'));
    const t = stripTm(text).tm;
    tot += c.own + c.other;
    if (m.run('readSheetAsObjects === globalThis.__RSOw') !== true) bad.push(label + ' 沒換回');
    if (!t) return;
    let rso = 0; Object.keys(t.io).forEach((k) => { if (/^rso\./.test(k)) rso += t.io[k].n; });
    totRso += rso;
    if (rso !== c.other) bad.push(label + '：別處叫了 ' + c.other + '、rso 記了 ' + rso);
  });
  eq(bad, [], '二 G1：每請求 rso.* 次數＝不經 payRead／payClockRead 的 readSheetAsObjects 次數（不重複、不漏），結束後全域函式換回');
  ok(tot > 50 && totRso >= 1, '二 G1：這組真的有讀很多次（共 ' + tot + ' 次，其中 rso ' + totRso + ' 次）');
}

/* ── 三、resp＋雙讀開（假 Sheets API） ── */
const PROXY_KEY = /^[a-z0-9_.]{1,60}$/, PROXY_STR = /^[a-z0-9_.]{1,64}$/;
function proxyShapeOk(t) {   // 抄 dzy-minikit kit/runner/proxy.js timingShapeOk（2026-11-30 版）
  if (!t || typeof t !== 'object' || Array.isArray(t)) return false;
  let keys = 0;
  const walk = (o, depth) => {
    if (depth > 3) return false;
    for (const k of Object.keys(o)) {
      if (++keys > 400) return false;
      if (!PROXY_KEY.test(k) || k === '__proto__') return false;
      const v = o[k];
      if (typeof v === 'number') { if (!Number.isFinite(v)) return false; continue; }
      if (typeof v === 'string') { if (depth === 1 && ['action', 'res'].indexOf(k) !== -1 && PROXY_STR.test(v)) continue; return false; }
      if (v && typeof v === 'object' && !Array.isArray(v)) { if (!walk(v, depth + 1)) return false; continue; }
      return false;
    }
    return true;
  };
  return walk(t, 1) && JSON.stringify(t).length <= 4000;
}
const LEAK = NAMES.concat(['SSLGF', 'SSLHQ', 'PEER_HQ', 'TOK-FAKE', '值班主管', '測試', '會計', '"E1"', '"H1"', '33000', 'payroll_master', 'payroll_run']);
const leakOf = (t) => { const s = JSON.stringify(t); return LEAK.filter((w) => s.indexOf(w) >= 0); };
let calls3;
const C = run(mkWorld(NEW_SRC, { PAY_TIMING: 'resp', PAY_BATCH_SHADOW: ' On ' }, (w) => { calls3 = fakeApi(w); }));
{
  eq(C.map((x, i) => (stripTm(x.text).body === stripTm(BT[i].text).body && x.snap === BT[i].snap ? '' : i + ' ' + x.label)).filter(Boolean), [], '三 雙讀開：回應（去掉 _timing）與格子跟雙讀關相同');
  { const i0 = C.findIndex((x, i) => JSON.stringify(sheetsOnly(x.log)) !== JSON.stringify(sheetsOnly(BT[i].log)));
    if (i0 >= 0 && process.env.PAY_BS_DEBUG) console.log('DEBUG', JSON.stringify(sheetsOnly(C[i0].log)), '\nVS', JSON.stringify(sheetsOnly(BT[i0].log))); }
  eq(C.map((x, i) => (JSON.stringify(sheetsOnly(x.log)) === JSON.stringify(sheetsOnly(BT[i].log)) ? '' : i)).filter((v) => v !== ''), [], '三 雙讀開：找分頁的順序與次數跟雙讀關相同（批次讀不經 SpreadsheetApp）');
  const T = C.map((x) => stripTm(x.text).tm);
  const bsOf = T.filter(Boolean).map((t) => t.bs);
  eq(bsOf.every((b) => b && b.s), true, '三 每個被計時的請求都有 bs.s');
  const tot = bsOf.reduce((a, b) => { ['sheets', 'same', 'diff', 'cells', 'fail', 'uns', 'skip'].forEach((k) => { a[k] = (a[k] || 0) + (b.s[k] || 0); }); return a; }, {});
  console.log('  （參考）雙讀合計：' + JSON.stringify(tot) + '；批次呼叫 ' + calls3.length + ' 次（試算表：' + [...new Set(calls3.map((c) => c.id))].join('、') + '）');
  ok(tot.sheets >= 40 && tot.same === tot.sheets && tot.diff === 0 && tot.cells === 0 && tot.fail === 0, '三 新讀法轉出來的值逐格相同（比了 ' + tot.sheets + ' 張次、0 張不同、0 次失敗）');
  ok(tot.skip >= 1, '三 這次請求自己寫過的分頁有跳過不比（skip ' + tot.skip + '）');
  ok(calls3.every((c) => c.auth === 'Bearer TOK-FAKE-123') && calls3.some((c) => c.id === 'PEER_HQ') && calls3.some((c) => c.id === 'SELF'), '三 本系統表與別店打卡表都有批次讀、帶權杖');
  eq(T.filter(Boolean).map((t) => proxyShapeOk(t)).every(Boolean), true, '三 _timing（含 bs）過 mini 代轉的驗形狀');
  eq(T.filter(Boolean).map((t) => leakOf(t)).filter((l) => l.length), [], '三 _timing 不含姓名、門市、工號、權杖、金額、分頁原名');
  const mx = Math.max.apply(null, T.filter(Boolean).map((t) => JSON.stringify(t).length));
  console.log('  （參考）_timing 最長 ' + mx + ' 字');
}

/* ── 三之二、造差異：新讀法某一格轉錯 → 抓得到位置與型別、不記值 ── */
{
  let hit = 0;
  const m = mkWorld(NEW_SRC, { PAY_TIMING: 'resp', PAY_BATCH_SHADOW: 'on' }, (w) => {
    fakeApi(w, { tweak: (id, t, rd) => { if (id === 'SELF' && t === 'payroll_master' && rd[2]) { rd[2].values[1] = { effectiveValue: { numberValue: 777 } }; hit++; } } });
  });
  const W = run(m, STEPS.slice(0, 1));
  const t = stripTm(W[0].text).tm;
  ok(hit >= 1, '三之二 假 API 真的改到 master 第 3 列第 2 欄');
  eq(t.bs['p.master'], { rc: 4, rb: 4, d: 1, r: 3, c: 2, tc: 1, tb: 3 }, '三之二 抓到 p.master 第 3 列第 2 欄：現行是字串、新讀法是數字（只記型別代碼）');
  eq([t.bs.s.diff, t.bs.s.cells], [1, 1], '三之二 統計 1 張不同、1 格');
  eq(stripTm(W[0].text).body === stripTm(BT[0].text).body && W[0].snap === BT[0].snap, true, '三之二 有差異時回應與格子照樣相同（計算用現行讀法）');
  ok(JSON.stringify(t).indexOf('777') < 0 && leakOf(t).length === 0 && proxyShapeOk(t), '三之二 差異紀錄不含那格的值、過驗形狀');
  // 列數不同（例如中間有人打卡多一列）
  const m2 = mkWorld(NEW_SRC, { PAY_TIMING: 'resp', PAY_BATCH_SHADOW: 'on' }, (w) => {
    fakeApi(w, { tweak: (id, t, rd) => { if (id === 'PEER_HQ' && t === 'approved') rd.push({ values: [{ effectiveValue: { stringValue: '2026-11-28' } }] }); } });
  });
  const t2 = stripTm(run(m2, STEPS.slice(7, 8))[0].text).tm;
  eq([t2.bs['x.approved'] && t2.bs['x.approved'].rb - t2.bs['x.approved'].rc, t2.bs['x.approved'] && t2.bs['x.approved'].tc], [1, 6], '三之二 別店打卡表多一列：記成 x.approved、rb−rc＝1、現行那邊是「沒有這列」');
}

/* ── 四、雙讀失敗 ── */
[[{ noTok: true }, 'f_tok', '沒權杖'], [{ throwAll: true }, 'f_ex', 'fetchAll 丟例外'], [{ code: 429 }, 'f_quota', '配額 429'], [{ code: 403 }, 'f_perm', '服務沒啟用／沒權限 403'],
 [{ code: 500 }, 'f_http', '伺服器 500'], [{ badJson: true }, 'f_ex', '回應不是 JSON']].forEach(([opt, key, nm]) => {
  const m = mkWorld(NEW_SRC, { PAY_TIMING: 'resp', PAY_BATCH_SHADOW: 'on' }, (w) => fakeApi(w, opt));
  const W = run(m);
  eq(W.map((x, i) => (stripTm(x.text).body === stripTm(BT[i].text).body && x.snap === BT[i].snap ? '' : i)).filter((v) => v !== ''), [], '四 ' + nm + '：回應與格子照樣相同');
  const T = W.map((x) => stripTm(x.text).tm).filter(Boolean);
  ok(T.some((t) => t.bs.s[key] >= 1) && T.every((t) => !t.bs.s.diff && proxyShapeOk(t)), '四 ' + nm + '：只記失敗計數 ' + key + '、沒有誤報差異、過驗形狀');
});
{
  const m = mkWorld(NEW_SRC, { PAY_TIMING: 'resp', PAY_BATCH_SHADOW: 'on' }, (w) => { w.sb.UrlFetchApp = { fetch: w.sb.UrlFetchApp.fetch }; delete w.sb.ScriptApp; });
  const W = run(m);
  eq(W.map((x, i) => (stripTm(x.text).body === stripTm(BT[i].text).body && x.snap === BT[i].snap ? '' : i)).filter((v) => v !== ''), [], '四 沒有 ScriptApp、也沒有 fetchAll：回應與格子照樣相同');
  const m2 = mkWorld(NEW_SRC, { PAY_TIMING: 'resp', PAY_BATCH_SHADOW: 'on' }, (w) => fakeApi(w, { tz: 'Asia/Tokyo' }));
  const T2 = run(m2, STEPS.slice(0, 1)).map((x) => stripTm(x.text).tm);
  ok(T2[0].bs.s.uns >= 1 && T2[0].bs.s.sheets === 0, '四 試算表時區不是台北：整份不比、記 uns');
}

/* ── 五、型別轉換對照（payBsCell_／payBsGrid_） ── */
{
  const m = mkWorld(NEW_SRC, {});
  const g = (data) => JSON.parse(m.run('JSON.stringify((function(){ var r = payBsGrid_(' + JSON.stringify(data) + '); return r === PAY_BS_UNS_ ? "UNS" : r.map(function (row) { return row.map(function (v) { return v instanceof Date ? { D: v.getTime() } : v; }); }); })())'));
  const sv = (s) => ({ effectiveValue: { stringValue: s } }), nv = (n, ty) => (ty ? { effectiveValue: { numberValue: n }, effectiveFormat: { numberFormat: { type: ty } } } : { effectiveValue: { numberValue: n } });
  const tpe = (y, mo, d, h, mi, s) => Date.UTC(y, mo - 1, d, h || 0, mi || 0, s || 0) - TZ;
  const ser = (ms) => (ms + TZ) / 86400000 + 25569;
  const longJson = JSON.stringify({ a: 'x'.repeat(5000), b: [1, 2, 3] });
  const cases = [
    ['字串', [{ values: [sv('abc')] }], [['abc']]],
    ['前面有 0 的文字數字', [{ values: [sv('001'), sv('0912')] }], [['001', '0912']]],
    ['數字（含小數、負數）', [{ values: [nv(8.5), nv(-500), nv(0)] }], [[8.5, -500, 0]]],
    ['百分比、貨幣格式＝數字', [{ values: [nv(0.25, 'PERCENT'), nv(1200, 'CURRENCY'), nv(3, 'NUMBER'), nv(5, 'TEXT')] }], [[0.25, 1200, 3, 5]]],
    ['布林', [{ values: [{ effectiveValue: { boolValue: true } }, { effectiveValue: { boolValue: false } }] }], [[true, false]]],
    ['日期（DATE）', [{ values: [nv(ser(tpe(2026, 11, 30)), 'DATE')] }], [[{ D: tpe(2026, 11, 30) }]]],
    ['日期時間（DATE_TIME）', [{ values: [nv(ser(tpe(2026, 11, 30, 9, 30, 15)), 'DATE_TIME')] }], [[{ D: tpe(2026, 11, 30, 9, 30, 15) }]]],
    ['只有時間（TIME＝1899-12-30 那天）', [{ values: [nv(0.375, 'TIME')] }], [[{ D: tpe(1899, 12, 30, 9, 0, 0) }]]],
    ['公式結果（只看計算後的值）', [{ values: [{ userEnteredValue: { formulaValue: '=1+1' }, effectiveValue: { numberValue: 2 } }, { userEnteredValue: { formulaValue: '=A1&"x"' }, effectiveValue: { stringValue: '2x' } }] }], [[2, '2x']]],
    ['很長的 JSON 字串', [{ values: [sv(longJson)] }], [[longJson]]],
    ['中間空白格＝空字串', [{ values: [sv('a'), {}, sv('c')] }, { values: [{}, nv(1)] }], [['a', '', 'c'], ['', 1, '']]],
    ['尾端空白列與空白欄不算', [{ values: [sv('h1'), sv('h2'), {}, {}] }, { values: [nv(1), {}] }, { values: [{}, {}] }, {}], [['h1', 'h2'], [1, '']]],
    ['只有格式沒有值的格不算範圍', [{ values: [sv('h'), { effectiveFormat: { numberFormat: { type: 'DATE' } } }] }], [['h']]],
    ['整張空白＝[[""]]（同 getDataRange 的 A1）', [{ values: [{}] }], [['']]],
    ['沒有 rowData＝[[""]]', [], [['']]],
    ['錯誤值（#N/A 等）→ 這張不比', [{ values: [sv('h'), { effectiveValue: { errorValue: { type: 'N_A', message: 'x' } } }] }], 'UNS'],
  ];
  cases.forEach(([nm, rd, want]) => eq(g({ startRow: 0, startColumn: 0, rowData: rd }), want, '五 ' + nm));
  eq(g({ startRow: 1, startColumn: 0, rowData: [{ values: [sv('x')] }] }), 'UNS', '五 不是從 A1 開始的範圍 → 這張不比');
  eq(m.run('[payBsTy_("a"), payBsTy_(""), payBsTy_(1), payBsTy_(true), payBsTy_(new Date(0)), payBsTy_(undefined), payBsTy_(null), payBsTy_({})].join(",")'), '1,2,3,4,5,6,7,8', '五 型別代碼 1 字串 2 空字串 3 數字 4 布林 5 日期 6 沒有 7 null 8 其他');
  eq(m.run('[payBsEq_(new Date(5), new Date(5)), payBsEq_(new Date(5), 5), payBsEq_("1", 1), payBsEq_("", undefined), payBsEq_(0, 0)].join(",")'), 'true,false,false,false,true', '五 相等：日期比毫秒、型別要一樣（"1"≠1、""≠沒有）');
  // 日期往返：假 API 把現行讀到的 Date 轉成序號再轉回來，跟現行一模一樣（含秒）
  const rt = m.run('(function(){ var d = new Date(Date.UTC(2026,10,30,1,2,3)); var c = { effectiveValue: { numberValue: (d.getTime() + 8*3600000)/86400000 + 25569 }, effectiveFormat: { numberFormat: { type: "DATE_TIME" } } }; return payBsCell_(c).getTime() === d.getTime(); })()');
  eq(rt, true, '五 日期時間往返到秒都一樣');
}

/* ── 六、改動清點（對基準：bshadow-base 的固定 commit；整合前 de2f01a）：只動這幾支，薪資計算引擎一字不改 ── */
{
  const fnMap = (src) => { const o = {}, re = /^function ([A-Za-z0-9_$]+)\s*\(/gm; let mm; const idx = []; while ((mm = re.exec(src))) idx.push([mm[1], mm.index]);
    idx.forEach(([n, i], k) => { o[n] = src.slice(i, k + 1 < idx.length ? idx[k + 1][1] : src.length).replace(/\n\/\*[\s\S]*$/, '').replace(/\n(var|const) [\s\S]*$/, '').trimEnd(); }); return o; };
  const FO = fnMap(BASE_SRC), FN = fnMap(NEW_SRC);
  const changed = Object.keys(FN).filter((n) => FO[n] !== FN[n]).sort();
  eq(changed, ['payAppend', 'payBsA1_', 'payBsCell_', 'payBsClone_', 'payBsCmp_', 'payBsDirty_', 'payBsEq_', 'payBsFinish_', 'payBsGrid_', 'payBsKey_', 'payBsMode_', 'payBsOn_', 'payBsSnap_', 'payBsTy_',
    'payClockRead', 'payClockSS'].concat(ON_COMPX ? ['payCompXmapRows_'] : []).concat(['payCostSnapRows_', 'payHolSyncMini_', 'payOtMonthSync_', 'payRead', 'payReplaceAll', 'paySelfResetWrap_', 'paySelfSS_', 'paySheet',
    'payTmBegin_', 'payTmEnd_', 'payTmHook_', 'payTmSkip_', 'payTmUnhook_', 'pnlEstimateSheetsReady_']).sort(), '六 有改或新增的頂層函式只有這幾支');
  eq(Object.keys(FO).filter((n) => !(n in FN)), [], '六 沒有刪掉任何函式');
  const eng = (s) => s.slice(s.indexOf('function payR0'), s.indexOf('/* ═══════════════════ Handlers'));
  eq(eng(NEW_SRC) === eng(BASE_SRC) && eng(NEW_SRC).length > 1000, true, '六 薪資計算引擎區段（payR0～Handlers）逐位元組相同');
  ['handlePayrollCalc', 'handlePayrollMonth', 'handlePayrollFinalize', 'handlePayrollInputSet', 'payInputsBase', 'payCollect', 'payLockStale_', 'payAsOfDaily'].forEach((n) => eq(FO[n] === FN[n], true, '六 ' + n + ' 一字不改'));
  // 改到的既有函式：拿掉新加的那幾行就跟基準一樣
  const strip = (s) => s.split('\n').filter((l) => !/payTmSkip_\(\);|payBsSnap_\(|payBsDirty_\(|payTmHook_\(PAY_TM_\);|payTmUnhook_\(fr\);|payBsFinish_\(fr, out\)/.test(l)).join('\n')
    .replace(/paySelfSS_\(\)/g, 'getSS()').replace(/\n  if \(sh\) \{\n    const gotC = readSheetAsObjects\(sh\);\n    rows = gotC\.rows\.map\(stripRowIndex\);\n  \}/, '\n  if (sh) rows = readSheetAsObjects(sh).rows.map(stripRowIndex);')
    .replace(/   \/\/ G2：光復本店打卡表＝薪資表同一份，共用同一次開檔/, '');
  const fixPaySheet = (t) => t.replace("  const ss = getSS();   // G2：開檔計時（open.self）記在 paySelfSS_ 裡，只記真的開的那一次", "  const tmS = payTmT0_();\n  const ss = getSS();\n  payTmIo_('open.self', tmS, 0);");
  const fixClockSS = (t) => t.replace("    ss = getSS();（真的開那一次記在 open.self）\n    const tmO = payTmT0_();   // 計時（PAY_TIMING）：開打卡試算表（已開過＝幾乎 0 毫秒，鍵照舊留著）\n",
                                       "    const tmO = payTmT0_();   // 計時（PAY_TIMING）：開打卡試算表\n    ss = getSS();\n");
  const strip2 = (n) => (n === 'paySheet' ? fixPaySheet(strip(FN[n])) : n === 'payClockSS' ? fixClockSS(strip(FN[n])) : strip(FN[n]));
  eq(['payAppend', 'payClockRead', 'payClockSS'].concat(ON_COMPX ? ['payCompXmapRows_'] : []).concat(['payCostSnapRows_', 'payHolSyncMini_', 'payOtMonthSync_', 'payRead',
      'payReplaceAll', 'paySheet', 'payTmBegin_', 'payTmEnd_', 'pnlEstimateSheetsReady_']).filter((n) => strip2(n) !== FO[n]), [], '六 既有函式拿掉新加的計時／雙讀那幾行、getSS 換回後跟基準逐字相同');
}

/* ── 七、主線 12/1 新增的讀表路徑（2026-12-02 整合 6d760db 後補）──
 * 主線在這包之後新增會讀表的路徑，全部經 payRead／payClockRead（＝G1 不重複記、A 會抄第一次讀）或已改走 paySelfSS_（G2）：
 *   ① 補休抵加班算支援店帳號的補休（payCompXotH_，handlePayrollCalc）：支援店 leave、roster、本店 leave（鏡像列）→ payClockRead；
 *   ② 存檔不凍結（att_fmt:2）：payAttVer_ 讀 input、paySupQtrBad_ 讀 store → payRead；
 *   ③ 跨店請款固定費率的鎖月防線 paySupFlatStale_ 讀 master → payRead；
 *   ④ 歷任單位去重 payHistKeyCtx_ 讀 store → payRead（payHistRawKey_ 只取 spreadsheetId()，不開表）；
 *   ⑤ payCompXmapRows_ 多了請求內快取，開表改 paySelfSS_（G2），讀表走 readSheetAsObjects（G1 記 rso.*）。
 * 這一節造一個會走到 ①② 的世界（支援店帳號有補休、新版頁面逐欄手填存檔），驗：全關跟基準逐位元組相同；resp＋雙讀開跟雙讀關相同、逐格 0 差異；
 * ① 真的走到（呼叫堆疊看得到 payCompXotH_ 叫 payClockRead）；支援店 leave 造差異 → 抓得到 x.leave、回應照樣相同。 */
{
  const xotTweak = (extra) => (w) => {
    w.peers.PEER_HQ.sh['leave'].values.push(['2026-11-08', NAMES[0], '補休', 2]);   // 支援店帳號 H1（＝E1）11/8 補休 2 小時
    if (extra) extra(w);
  };
  const S7 = [
    ['@2026-12-01T10:00:00', null],
    ['12/1 開 11 月（新版頁面，整月重算）', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }],
    ['新版頁面讀工時（拿 att_ver）', { action: 'payroll_inputs', ym: '2026-11', store: 'SSLGF', att_fmt: 2 }],
    ['新版頁面存工時（逐欄手填）', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', att_fmt: 2, att_ver: '@VER',
      inputs: { E2: { hours: 150.25, extra_ot: 0, personal_h: 0, sick_h: 8, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0, support: [], work_days: 19, holiday_h: 0, _edit: ['hours'] } } }],
    ['存完重算（帶未存值 att_fmt 2）', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }],
    ['鎖定 11 月', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: true, operator: '會計' }],
    ['再開 11 月', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }],
  ];
  const run7 = (m) => {
    const out = []; let ver = '';
    S7.forEach(([label, body]) => {
      if (label[0] === '@') { m.setNow(label.slice(1)); return; }
      m.run(RESET + ' globalThis.__XOT = 0;');
      const b = JSON.parse(JSON.stringify(body)); if (b.att_ver === '@VER') b.att_ver = ver;
      const n0 = m.LOG.length;
      const text = m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ admin_key: K }, b)) } }).text;
      try { const j = JSON.parse(text); if (j.att_ver) ver = j.att_ver; } catch (e) { /* 照比 */ }
      out.push({ label, action: b.action, text, snap: snap(m), log: m.LOG.slice(n0), xot: m.run('globalThis.__XOT || 0') });
    });
    return out;
  };
  const spy = (w) => w.run('payClockRead = (function (o) { return function () { if (/at payCompXotH_ /.test(String(new Error().stack))) globalThis.__XOT = (globalThis.__XOT || 0) + 1; return o.apply(this, arguments); }; })(payClockRead);');
  const A7 = run7(mkWorld(BASE_SRC, {}, xotTweak(spy)));
  const r7 = A7.map((x) => { try { const j = JSON.parse(x.text); return j.ok === false ? j.error : 'ok'; } catch (e) { return 'bad'; } });
  console.log('  （參考）七 基準各步：' + r7.join(' / ') + '；payCompXotH_ 叫 payClockRead 次數：' + A7.map((x) => x.xot).join(' / '));
  ok(A7.some((x) => x.xot > 0), '七 ① 補休抵加班算支援帳號那段真的有讀表（payCompXotH_ → payClockRead）');
  ok(r7[2] === 'ok' && /"att_fmt":2/.test(A7[1].text), '七 ② 新版頁面逐欄手填存檔真的寫進去（att_fmt 2 路徑）');
  // 全關：跟基準逐位元組相同
  const B7 = run7(mkWorld(NEW_SRC, {}, xotTweak(spy)));
  eq(B7.map((x, i) => (x.text === A7[i].text && x.snap === A7[i].snap ? '' : i + ' ' + x.label)).filter(Boolean), [], '七 全關：回應與格子跟基準 ' + BASE_REF.slice(0, 7) + ' 逐字相同');
  eq(B7.map((x, i) => (JSON.stringify(sheetsOnly(x.log)) === JSON.stringify(sheetsOnly(A7[i].log)) ? '' : i + ' ' + x.label)).filter(Boolean), [], '七 全關：找分頁的順序與次數相同');
  eq(B7.map((x, i) => selfOpens(x.log) <= selfOpens(A7[i].log)).every(Boolean), true, '七 全關：開本系統表每一步不比基準多（新版 ' + B7.map((x) => selfOpens(x.log)).join('/') + '、基準 ' + A7.map((x) => selfOpens(x.log)).join('/') + '）');
  // resp、雙讀關 vs 雙讀開
  const BT7 = run7(mkWorld(NEW_SRC, { PAY_TIMING: 'resp' }, xotTweak()));
  let calls7;
  const C7 = run7(mkWorld(NEW_SRC, { PAY_TIMING: 'resp', PAY_BATCH_SHADOW: 'on' }, xotTweak((w) => { calls7 = fakeApi(w); })));
  eq(C7.map((x, i) => (stripTm(x.text).body === stripTm(BT7[i].text).body && x.snap === BT7[i].snap ? '' : i + ' ' + x.label)).filter(Boolean), [], '七 雙讀開：回應（去掉 _timing）與格子跟雙讀關相同');
  eq(BT7.map((x, i) => (stripTm(x.text).body === A7[i].text ? '' : i + ' ' + x.label)).filter(Boolean), [], '七 resp：回應去掉 _timing 跟基準 ' + BASE_REF.slice(0, 7) + '（全關）相同');
  const T7 = C7.map((x) => stripTm(x.text).tm).filter(Boolean);
  const tot7 = T7.reduce((a, t) => { ['sheets', 'same', 'diff', 'cells', 'fail', 'uns', 'skip'].forEach((k) => { a[k] = (a[k] || 0) + ((t.bs && t.bs.s && t.bs.s[k]) || 0); }); return a; }, {});
  console.log('  （參考）七 雙讀合計：' + JSON.stringify(tot7) + '；批次呼叫 ' + calls7.length + ' 次');
  ok(T7.length === C7.filter((x) => TM.indexOf(x.action) >= 0).length && tot7.sheets >= 20 && tot7.same === tot7.sheets && tot7.diff === 0 && tot7.fail === 0, '七 雙讀開：逐格相同（比了 ' + tot7.sheets + ' 張次、0 張不同、0 次失敗）');
  eq(T7.map((t) => proxyShapeOk(t) && leakOf(t).length === 0).every(Boolean), true, '七 _timing 過驗形狀、不含姓名等');
  // 支援店 leave 造差異：①讀的那張有被抄、有被比
  const D7 = run7(mkWorld(NEW_SRC, { PAY_TIMING: 'resp', PAY_BATCH_SHADOW: 'on' }, xotTweak((w) => {
    fakeApi(w, { tweak: (id, t, rd) => { if (id === 'PEER_HQ' && t === 'leave' && rd[1]) rd[1].values[3] = { effectiveValue: { stringValue: '2' } }; } });
  })));
  const dx = stripTm(D7[0].text).tm.bs['x.leave'];
  eq([dx && dx.d, dx && dx.r, dx && dx.c, dx && dx.tc, dx && dx.tb], [1, 2, 4, 3, 1], '七 支援店 leave 補休列造差異：12/1 開頁那次抓到 x.leave 第 2 列第 4 欄（數字 vs 字串）');
  eq(D7.map((x, i) => (stripTm(x.text).body === stripTm(BT7[i].text).body && x.snap === BT7[i].snap ? '' : i)).filter((v) => v !== ''), [], '七 造差異時回應與格子照樣相同（計算用現行讀法）');
}

console.log('\n' + (fail ? '❌' : '✅') + ' 雙讀比對第一包：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
