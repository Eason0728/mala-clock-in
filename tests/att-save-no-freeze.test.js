/**
 * 出勤資料存檔不凍結（2026-12-01，fix/att-save-no-freeze）
 *
 * 問題（主管 2026-12-01）：出勤資料按一次「儲存工時」，畫面上每個有數字的人整列存成手填（打卡歸集來的時數也算數字），
 * 之後讀取整列用存的值、不再跟打卡更新——只幫一個人填自訂加薪，全店時數就停在存檔那天。
 *
 * 白話規則（改版後）：
 *   R1 新格式「逐欄手填列」hours_manual='2'：9 個打卡欄位（本店核定時數、出勤天數、事假、病假、生理假、天災假、特休、全勤扣減天數、國定假日時數）
 *      格子空白＝沿用打卡歸集（＝沒有這一列時的值）；有填＝手填，不再跟打卡。
 *   R2 只能人填的欄位（額外加班、自訂加薪／扣款、本月時薪、宿舍費、全勤津貼與餐費勾選、手填支援）照存，跟時數是不是手填無關。
 *   R3 舊格式列（'1'／空白）、「僅 support」列（'0'）、舊版頁面送來的存檔：跟改版前一模一樣（逐位元組）。
 *   R4 新版頁面存檔帶 att_ver；開頁後有人存過或清除過＝回 att_conflict、不寫。
 *   R5 假別額度、特休已用：逐欄手填列的假別欄空白＝照 leave 分頁算（不再整個月被手動列蓋掉）。
 *
 * 手算對照（全部虛構資料；打卡值＝同一個世界「沒有工時列」時 payroll_inputs 回的值）：
 *   C1 E1 只填自訂加薪 500 → 工時列只有 E1 一列、時數格空白；之後 E2 補核定 8H → E2 時數＝原打卡＋8，E1 時數＝打卡值
 *   C2 E2 只改病假 16 → 病假 16（手填）、時數＝打卡值（之後補核定照加）
 *   C3 E3 時數改 0 → 一直是 0（手填 0 不會被當成沒填）
 *   C4 舊格式列 E1 時數 50 → 改版後仍 50（不因上線改變）；按「改回打卡」存檔 → 時數＝打卡值、自訂加薪／扣款／時薪／宿舍費／勾選全留
 *   C5 逐欄手填列沒填特休、leave 分頁 11/20 特休 8H → 特休已用含這 8H；舊格式列特休 0 → 不含（改版前就是這樣，照舊）
 *   C6 開頁後別人存過／清除過 → 存檔回 att_conflict、試算表不變；重新整理後再存 → 成功
 */
'use strict';
const path = require('path'), crypto = require('crypto'), cp = require('child_process'), vm = require('vm');
const H = require('./helpers/gs-sandbox');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); }
};
const ok = (c, m, extra) => { if (c) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + (extra !== undefined ? '\n   ' + JSON.stringify(extra).slice(0, 900) : '')); } };

/* ── 比對基準：main ce0be60（12/1 下午，含補休帳 r7、鎖月重複單放寬、補休抵加班、支援費率等已上線的改動）的 Payroll.gs，sha1 釘住 ── */
const BASE_COMMIT = 'ce0be60', BASE_SHA1 = 'aeeb6034a34b';   // r347 基準：換基準到 main
const gitShow = (f) => cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE_COMMIT + ':' + f], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
let BASE_SRC, BASE_HTML;
try { BASE_SRC = gitShow('apps-script/Payroll.gs'); BASE_HTML = gitShow('payroll.html'); }
catch (e) { throw new Error('取不到比對基準 ' + BASE_COMMIT + '（淺層複製？請 git fetch --unshallow）：' + String(e.message).split('\n')[0]); }
{
  const sha = crypto.createHash('sha1').update(BASE_SRC).digest('hex');
  if (sha.slice(0, 12) !== BASE_SHA1) throw new Error('比對基準內容不對：sha1 ' + sha.slice(0, 12) + '，應為 ' + BASE_SHA1);
}
const NEW_SRC = require('./helpers/strip-job-allow')(require('./helpers/strip-short-display')(require('./helpers/strip-master-autosync')(require('./helpers/strip-no-trip-meal')(require('./helpers/strip-hq-mirror-req')(H.R('apps-script/Payroll.gs')))))), NEW_HTML = H.R('payroll.html');   // 2026-12-02：拿掉「超時/不足」顯示欄位再跟基準比（該欄位由 pay-short-display.test.js 守）

/* ── 世界：本店 SSLGF（打卡＝本機試算表）、另一家 SSLHQ（沒有工時列）。全部虛構 ── */
const NAMES = ['林測一', '陳測二', '王測三', '張測四'];
const daysOf = (ym) => { const n = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); const a = []; for (let d = 1; d <= n; d++) a.push(ym + '-' + ('0' + d).slice(-2)); return a; };
const apRow = (d, id, name, h) => [d, id, name, '10:00-' + (10 + Math.ceil(h)) + ':00', h, '正常', '值班主管', d + 'T23:00:00+08:00', '', ''];
function clockData() {
  const own = { roster: [], approved: [], events: [], leave: [] }, hq = { roster: [], approved: [], events: [], leave: [] };
  NAMES.forEach((name, i) => {
    const id = 'E' + (i + 1);
    own.roster.push({ emp_id: id, name, key: 'K' + id, active: 'TRUE' });
    ['2026-10', '2026-11'].forEach((ym) => daysOf(ym).forEach((d, k) => {
      if (d > '2026-11-20') return;   // 11 月只核定到 11/20（之後測「補核定」）
      if ((k + i) % 7 === 5 || (k + i) % 7 === 6) return;
      const h = i === 3 ? 4 + (k % 4) : 8 + (k % 3 === 0 ? 1.5 : 0);
      own.approved.push(apRow(d, id, name, h));
      own.events.push([d + 'T10:0' + (k % 9) + ':00', id, 'in'], [d + 'T' + (10 + Math.ceil(h)) + ':00:00', id, 'out']);
    }));
  });
  own.leave.push(['2026-10-14', NAMES[1], '事假', 4], ['2026-11-12', NAMES[1], '病假', 8], ['2026-11-18', NAMES[0], '特休', 8]);
  hq.roster.push({ emp_id: 'H1', name: NAMES[0], key: 'KH1', active: 'TRUE' });
  return { own, hq };
}
const MASTER = NAMES.map((name, i) => ({ emp_id: 'E' + (i + 1), name, store: 'SSLGF', is_full_time: i === 3 ? 'false' : 'true',
  base: i === 3 ? 0 : 33000 + i * 1000, skill_allow: 1000, night_allow: 0, mgr_allow: 0, attend_cap: i === 3 ? 0 : 2000, ot_rate: 0,
  wage: i === 3 ? 200 : 0, labor_ins: 700, health_ins: 500, group_ins: 0, pension: 0, dormitory: 0,
  hire_date: i === 2 ? '2026-10-06' : '2023-02-01', leave_date: '', meal_allow: 0, active: 'true' }))
  .concat([{ emp_id: 'Q1', name: '趙測五', store: 'SSLHQ', is_full_time: 'true', base: 32000, skill_allow: 0, night_allow: 0, mgr_allow: 0, attend_cap: 0, ot_rate: 0,
    wage: 0, labor_ins: 700, health_ins: 500, group_ins: 0, pension: 0, dormitory: 0, hire_date: '2024-01-01', leave_date: '', meal_allow: 0, active: 'true' }]);
const STORES = [
  { code: 'SSLGF', name: '測試本店', clock_ss_id: '', active: 'true', sort: 1, support_group: 'sxl' },
  { code: 'SSLHQ', name: '測試二店', clock_ss_id: 'PEER_HQ', active: 'true', sort: 2, support_group: 'sxl' },
];
const HOLIDAY = [
  { ym: '2026-10', store: '', red_days: 11, dates: '2026-10-09, 2026-10-26', note: '測試' },
  { ym: '2026-11', store: '', red_days: 9, dates: '', note: '測試' },
  { ym: '2026-12', store: '', red_days: 9, dates: '2026-12-25', note: '測試' },
];
function mkWorld(src, opt) {
  opt = opt || {};
  const ck = clockData();
  const m = H.make({ now: H.T(opt.now || '2026-11-29T10:00:00'), self: ck.own, peers: { PEER_HQ: ck.hq }, props: Object.assign({}, opt.props || {}) });
  m.sb.console = { log: () => {}, warn: () => {}, error: () => {}, info: () => {} };
  vm.runInContext(src, m.sb, { filename: 'apps-script/Payroll.gs' });
  const meta = JSON.parse(m.run('JSON.stringify({ n: PAY_SHEET_NAME, s: PAY_SHEETS })'));
  const DB = { master: MASTER, store: STORES, holiday: HOLIDAY, input: opt.input || [] };
  Object.keys(DB).forEach((kind) => {
    const sh = m.self.insertSheet(meta.n[kind]), cols = meta.s[kind];
    sh.values.push(cols.slice());
    DB[kind].forEach((r) => sh.values.push(cols.map((c) => (r[c] === undefined ? '' : r[c]))));
  });
  if (!m.peers.PEER_HQ.getSheetByName('requests')) m.peers.PEER_HQ.insertSheet('requests').values.push(['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'hours', 'status']);
  m.meta = meta;
  return m;
}
const RESET = 'PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {}; EMPID_TEXT_DONE_ = {}; REQ_PEER_MEMO_ = {}; LIFF_STEPS_ = null;';
const postT = (m, body) => { m.run(RESET); return m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ admin_key: 'ADM' }, body)) } }).text; };
const post = (m, body) => JSON.parse(postT(m, body));
function snap(m) {
  const one = (bk) => { const o = {}; Object.keys(bk.sh).sort().forEach((k) => { o[k] = bk.sh[k].values; }); return o; };
  const out = { SELF: one(m.self) };
  Object.keys(m.peers).sort().forEach((id) => { out[id] = one(m.peers[id]); });
  return JSON.stringify(out);
}
const inputRows = (m) => { const sh = m.self.getSheetByName(m.meta.n.input), cols = m.meta.s.input; return sh.values.slice(1).map((r) => { const o = {}; cols.forEach((c, i) => { o[c] = r[i] === undefined ? '' : r[i]; }); return o; }); };
const addApproved = (m, d, id, h) => m.self.sh.approved.values.push(apRow(d, id, NAMES[+id.slice(1) - 1], h));

/* ── 前端：從 payroll.html 抓真的函式（不在測試裡寫一份） ── */
function grabFn(html, head) {
  const i = html.indexOf(head);
  if (i < 0) throw new Error('payroll.html 找不到 ' + head);
  let j = html.indexOf('{', i), d = 0;
  for (let k = j; k < html.length; k++) { if (html[k] === '{') d++; else if (html[k] === '}') { d--; if (!d) return html.slice(i, k + 1); } }
  throw new Error('括號沒配對 ' + head);
}
const grabLine = (html, head) => { const i = html.indexOf(head); if (i < 0) throw new Error('找不到 ' + head); return html.slice(i, html.indexOf('\n', i)); };
function front(html, isNew) {
  const parts = [grabLine(html, 'const n=v=>'), grabFn(html, 'function attSendable(A)')];
  if (isNew) {
    parts.push(grabLine(html, 'const ATT_PUNCH_COLS='), 'var ATT0={}, ATT_FMT=0, ATT_VER="";', grabFn(html, 'function attClone(o)'),
      grabFn(html, 'function attFmtFrom(r)'), grabFn(html, 'function attFw()'), grabFn(html, 'function attLegacyRow(A)'),
      grabFn(html, 'function attIsManual(A,k)'), grabFn(html, 'function attFieldEdited(A,A0,k)'), grabFn(html, 'function attHumanSet(A)'),
      grabFn(html, 'function attSavePayload(att,att0)'), grabFn(html, 'function attAfterSave(sent,ver)'), grabFn(html, 'function attRevert(id)'));
    if (html.indexOf('function attQtrOk(v)') >= 0) parts.push(grabLine(html, 'const supIsAuto='), grabLine(html, 'const ATT_QTR_COLS='), grabLine(html, 'const ATT_QTR_MAX='), grabFn(html, 'function attQtrOk(v)'), grabFn(html, 'function attQtrBad(A,A0,k)'),
      (html.indexOf('const ATT_SUP_ALIAS=') >= 0 ? grabLine(html, 'const ATT_SUP_ALIAS=') : ''), grabFn(html, 'function attSupKey(x)'), grabFn(html, 'function attSupQtrBad(A,A0)'), grabFn(html, 'function attCalcBody(ci)'), grabFn(html, 'function attQtrStop(qb)'), grabFn(html, 'function attQtrCell(id,label,v)'),
      grabFn(html, 'function attQtrMsgCell(id,k)'), grabFn(html, 'function attQtrHint(id,k)'), grabFn(html, 'function attQtrList(att,att0)'));
  }
  const ctx = { console, JSON, Math, Object, Array, String, Number, parseFloat, isNaN, ATT: {}, MASTER: MASTER, STATUS: 'draft',
    attForeign: () => false, toast: (t, bad) => { ctx.__toasts.push([t, !!bad]); }, __toasts: [], STORE_LIST: STORES.map((x) => ({ code: x.code, name: x.name })), markAttDirty: () => {}, renderAtt: () => {}, ym: () => '2026-11' };
  vm.createContext(ctx);
  vm.runInContext(parts.join('\n') + '\nglobalThis.__get=()=>({ATT,ATT0:typeof ATT0==="undefined"?null:ATT0,ATT_FMT:typeof ATT_FMT==="undefined"?null:ATT_FMT,ATT_VER:typeof ATT_VER==="undefined"?null:ATT_VER});', ctx);
  return ctx;
}
/** 舊版頁面（基準 payroll.html）存檔送什麼：2026-11 起用 attSendable 篩 */
function oldPayload(att) { const f = front(BASE_HTML, false); const o = {}; Object.keys(att).forEach((k) => { if (f.attSendable(att[k])) o[k] = att[k]; }); return o; }
/** 新版頁面：讀 payroll_month 回應 → 套用（attFmtFrom）→ edit(ATT) → 存檔要送的 body */
function newPage(resp) {
  const f = front(NEW_HTML, true);
  f.ATT = JSON.parse(JSON.stringify(resp.inputs || {}));
  vm.runInContext('ATT=globalThis.ATT;', f);
  f.attFmtFrom(resp);
  return {
    f, get ATT() { return vm.runInContext('ATT', f); },
    body(ym) { const fw = vm.runInContext('attFw()', f); const inputs = fw ? vm.runInContext('attSavePayload(ATT,ATT0)', f) : null; return fw ? { ym: ym || '2026-11', store: 'SSLGF', inputs, att_fmt: 2, att_ver: vm.runInContext('ATT_VER', f) } : null; },
    after(sent, ver) { f.__s = sent; f.__v = ver; vm.runInContext('attAfterSave(globalThis.__s, globalThis.__v)', f); },
  };
}
const punchOnly = (ym, now) => { const m = mkWorld(NEW_SRC, { now }); return post(m, { action: 'payroll_inputs', ym: ym || '2026-11', store: 'SSLGF' }).inputs; };

/* ════════ §1 重現：改版前紅、改版後綠 ════════ */
console.log('\n── §1 只填一人的自訂加薪後存檔 ──');
const P0 = punchOnly();   // 11/20 前的打卡值
ok(P0.E1.hours > 0 && P0.E2.hours > 0 && P0.E3.hours > 0 && P0.E4.hours > 0, '前提：4 人都有打卡時數', [P0.E1.hours, P0.E2.hours, P0.E3.hours, P0.E4.hours]);
{
  // 改版前：舊頁面＋舊後端
  const m = mkWorld(BASE_SRC);
  const r = post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} });
  const att = JSON.parse(JSON.stringify(r.inputs)); att.E1.custom_add_label = '加給'; att.E1.custom_add_amt = 500;
  const sent = oldPayload(att);
  eq(Object.keys(sent).sort(), ['E1', 'E2', 'E3', 'E4'], '改版前（重現）：只改 E1 的自訂加薪，舊頁面卻把 4 個人都送去存');
  post(m, { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: sent });
  const rows = inputRows(m);
  eq(rows.map((x) => [x.emp_id, String(x.hours_manual), x.hours === P0[x.emp_id].hours]), [['E1', '1', true], ['E2', '1', true], ['E3', '1', true], ['E4', '1', true]],
     '改版前（重現）：4 人整列存成手填（hours_manual=1、時數＝存檔當下的打卡值）');
  addApproved(m, '2026-11-23', 'E2', 8); addApproved(m, '2026-11-24', 'E2', 8);
  const after = post(m, { action: 'payroll_inputs', ym: '2026-11', store: 'SSLGF' }).inputs;
  eq(after.E2.hours, P0.E2.hours, '改版前（重現）：之後主管補核定 E2 16H，出勤資料時數不動（凍結在存檔那天）');
}
{
  // 改版後：新頁面＋新後端
  const m = mkWorld(NEW_SRC);
  const r = post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 });
  eq([r.att_fmt, typeof r.att_ver], [2, 'string'], '改版後：新頁面讀取時後端回 att_fmt=2、att_ver');
  const pg = newPage(r);
  vm.runInContext("ATT.E1.custom_add_label='加給'; ATT.E1.custom_add_amt=500;", pg.f);
  const body = pg.body();
  eq(Object.keys(body.inputs), ['E1'], '改版後：只送 E1');
  eq(body.inputs.E1._edit, [], '改版後：E1 沒有任何打卡欄位被改（_edit 空）');
  const res = post(m, Object.assign({ action: 'payroll_input_set' }, body));
  eq([res.ok, res.count, typeof res.att_ver], [true, 1, 'string'], '改版後：存檔成功 1 列、回新的 att_ver');
  const rows = inputRows(m);
  eq(rows.map((x) => [x.emp_id, x.hours_manual, x.hours, x.sick_h, x.work_days, x.holiday_h, x.custom_add_label, x.custom_add_amt]), [['E1', '2', '', '', '', '', '加給', 500]],
     '改版後：工時表只有 E1 一列（hours_manual=2、9 個打卡欄位空白、自訂加薪 500）');
  addApproved(m, '2026-11-23', 'E2', 8); addApproved(m, '2026-11-24', 'E2', 8); addApproved(m, '2026-11-23', 'E1', 6);
  const P1 = (() => { const w = mkWorld(NEW_SRC); addApproved(w, '2026-11-23', 'E2', 8); addApproved(w, '2026-11-24', 'E2', 8); addApproved(w, '2026-11-23', 'E1', 6); return post(w, { action: 'payroll_inputs', ym: '2026-11', store: 'SSLGF' }).inputs; })();
  const after = post(m, { action: 'payroll_inputs', ym: '2026-11', store: 'SSLGF' }).inputs;
  eq([after.E2.hours, after.E1.hours], [P0.E2.hours + 16, P0.E1.hours + 6], 'C1 改版後：補核定 E2 16H、E1 6H → 出勤資料時數跟著增加（E2＝原值＋16、E1＝原值＋6）');
  eq([after.E1.hours, after.E2.hours, after.E3.hours, after.E4.hours], [P1.E1.hours, P1.E2.hours, P1.E3.hours, P1.E4.hours], '改版後：4 人時數＝沒有工時列時的打卡值');
  eq([after.E1._fmt, after.E1._hm, after.E1.custom_add_amt], [2, [], 500], '改版後：E1 標成逐欄手填列、沒有手填格、自訂加薪留著');
  const calc = post(m, { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} });
  const by = {}; calc.results.forEach((x) => { by[x.emp_id] = x; });
  const w2 = mkWorld(NEW_SRC); addApproved(w2, '2026-11-23', 'E2', 8); addApproved(w2, '2026-11-24', 'E2', 8); addApproved(w2, '2026-11-23', 'E1', 6);
  const calc0 = post(w2, { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} });
  const by0 = {}; calc0.results.forEach((x) => { by0[x.emp_id] = x; });
  eq(['E1', 'E2', 'E3', 'E4'].map((e) => by[e].total_hours), ['E1', 'E2', 'E3', 'E4'].map((e) => by0[e].total_hours), '改版後：計算用的總時數＝沒有工時列時（跟打卡）');
  eq(['E2', 'E3', 'E4'].map((e) => by[e].net), ['E2', 'E3', 'E4'].map((e) => by0[e].net), '改版後：沒填東西的 3 人實付＝沒有工時列時');
  eq(by.E1.gross - by0.E1.gross, 500, '改版後：E1 應發只多自訂加薪 500');
}
{ // 新頁面打舊後端：後端不回 att_fmt → 新頁面照舊存法（跟改版前一樣，不會更糟）
  const m = mkWorld(BASE_SRC);
  const r = post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 });
  ok(r.att_fmt === undefined && newPage(r).body() === null, '新頁面打舊後端：舊後端不回 att_fmt → 新頁面不用新存法（退回改版前的做法）');
}

/* ════════ §2 真的手改：逐欄獨立 ════════ */
console.log('\n── §2 手改時數／假別 ──');
{
  const m = mkWorld(NEW_SRC);
  const pg = newPage(post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }));
  vm.runInContext("ATT.E2.sick_h=16; ATT.E3.hours=0; ATT.E4.holiday_h=5; ATT.E1.hours=ATT.E1.hours+3; ATT.E1.hours=ATT.E1.hours-3;", pg.f);   // E1 改了又改回原值
  const body = pg.body();
  eq(Object.keys(body.inputs).sort(), ['E2', 'E3', 'E4'], '改了又改回原值的 E1 不送；E2、E3、E4 送');
  eq([body.inputs.E2._edit, body.inputs.E3._edit, body.inputs.E4._edit], [['sick_h'], ['hours'], ['holiday_h']], '每人只有改過的那一格算手填');
  const res = post(m, Object.assign({ action: 'payroll_input_set' }, body));
  pg.after(body.inputs, res.att_ver);
  addApproved(m, '2026-11-23', 'E2', 8); addApproved(m, '2026-11-23', 'E3', 8);
  const a = post(m, { action: 'payroll_inputs', ym: '2026-11', store: 'SSLGF' }).inputs;
  eq([a.E2.sick_h, a.E2.hours, a.E2._hm], [16, P0.E2.hours + 8, ['sick_h']], 'C2 E2：病假 16（手填）、時數照打卡（補核定 8H 有加進去）');
  eq([a.E3.hours, a.E3._hm, a.E3._punch.hours], [0, ['hours'], P0.E3.hours + 8], 'C3 E3：時數手填 0 一直是 0（打卡值另附 _punch）');
  eq([a.E4.holiday_h, a.E4.hours], [5, P0.E4.hours], 'E4（計時）：國定假日時數手填 5、時數照打卡');
  // 頁面存好後的狀態：再存一次（什麼都沒改）→ 同樣三人、同樣手填格
  const body2 = pg.body();
  eq([Object.keys(body2.inputs).sort(), body2.inputs.E2._edit, body2.inputs.E3._edit], [['E2', 'E3', 'E4'], ['sick_h'], ['hours']], '存好後什麼都沒改再存：同樣三人、手填格不變（存好後畫面標示跟著存好的內容）');
  const calc = post(m, { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} });
  const by = {}; calc.results.forEach((x) => { by[x.emp_id] = x; });
  eq([by.E2.total_hours, by.E3.total_hours], [P0.E2.hours + 8, 0], '計算用的時數：E2 跟打卡、E3 用手填 0');
  // 重新整理後（另一個新頁面讀進來）：手填格仍是手填、改成別的數字仍是手填
  const pg2 = newPage(post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }));
  vm.runInContext('ATT.E2.sick_h=24;', pg2.f);
  const b3 = pg2.body();
  eq([b3.inputs.E2._edit, b3.inputs.E2.sick_h, b3.inputs.E3._edit], [['sick_h'], 24, ['hours']], '重新整理後：手填格仍是手填（病假改 24 照存）');
  // 改成跟打卡一樣的數字：已經是手填的格子仍是手填（要跟回打卡請按「改回打卡」）
  vm.runInContext('ATT.E3.hours=ATT.E3._punch.hours;', pg2.f);
  eq(pg2.body().inputs.E3._edit, ['hours'], '已是手填的格子改成跟打卡一樣：仍算手填（要恢復跟打卡請按「改回打卡」）');
}

/* ════════ §3 舊資料等價：舊格式列在、舊版頁面操作，回應與試算表逐位元組相同 ════════ */
console.log('\n── §3 舊格式列等價（基準 ' + BASE_COMMIT + ' vs 本版） ──');
const OLD_ROWS = [
  { ym: '2026-11', emp_id: 'E1', store: 'SSLGF', hours: 50, extra_ot: 2, personal_h: 0, sick_h: 0, annual_h: 0, deduct_days: 0, support: '[]', updated_at: '2026-11-20T10:00:00+08:00',
    menstrual_h: 0, disaster_h: 0, full_attend: 1, work_days: 9, wage_override: 210, dorm_override: 1200, meal_on: 1, custom_add_label: '加給', custom_add_amt: 500,
    custom_ded_label: '借支', custom_ded_amt: 300, holiday_h: 0, custom_add_more: '[{"label":"獎勵","amt":200}]', hours_manual: '1' },
  { ym: '2026-11', emp_id: 'E2', store: 'SSLGF', hours: 60, extra_ot: 0, personal_h: 4, sick_h: 0, annual_h: 0, deduct_days: 1, support: '[]', updated_at: '2026-11-20T10:00:00+08:00',
    menstrual_h: 0, disaster_h: 0, full_attend: 0, work_days: 10, wage_override: 0, dorm_override: '', meal_on: 0, custom_add_label: '', custom_add_amt: 0,
    custom_ded_label: '', custom_ded_amt: 0, holiday_h: 0, custom_add_more: '[]', hours_manual: '' },
  { ym: '2026-11', emp_id: 'E4', store: 'SSLGF', hours: 0, extra_ot: 0, personal_h: 0, sick_h: 0, annual_h: 0, deduct_days: 0, support: '[{"store":"SSLHQ","hours":5,"rate":0}]', updated_at: '2026-11-20T10:00:00+08:00',
    menstrual_h: 0, disaster_h: 0, full_attend: 0, work_days: 0, wage_override: 0, dorm_override: '', meal_on: 0, custom_add_label: '', custom_add_amt: 0,
    custom_ded_label: '', custom_ded_amt: 0, holiday_h: '', custom_add_more: '[]', hours_manual: '0' },
  { ym: '2026-10', emp_id: 'E1', store: 'SSLGF', hours: 170, extra_ot: 2, personal_h: 0, sick_h: 8, annual_h: 8, deduct_days: 0, support: '[]', updated_at: '2026-10-31T10:00:00+08:00',
    menstrual_h: 0, disaster_h: 0, full_attend: 1, work_days: 22, wage_override: 0, dorm_override: '', meal_on: 1, custom_add_label: '', custom_add_amt: 0,
    custom_ded_label: '', custom_ded_amt: 0, holiday_h: 0, custom_add_more: '[]', hours_manual: '' },
];
const IN_OLD = { E3: { hours: 80, extra_ot: 0, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0, support: [], work_days: 18, holiday_h: 0, custom_add_label: '測試加項', custom_add_amt: 300 } };
const STEPS = [
  ['11 月開頁', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['11 月工時', { action: 'payroll_inputs', ym: '2026-11', store: 'SSLGF' }],
  ['11 月重算', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['二店開頁（沒有工時列）', { action: 'payroll_month', ym: '2026-11', store: 'SSLHQ', inputs: {} }],
  ['二店工時', { action: 'payroll_inputs', ym: '2026-11', store: 'SSLHQ' }],
  ['二店重算', { action: 'payroll_calc', ym: '2026-11', store: 'SSLHQ', inputs: {} }],
  ['假別額度（本店）', { action: 'payroll_leave_options', ym: '2026-11', store: 'SSLGF' }],
  ['10 月開頁', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月鎖定', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: true, operator: '會計' }],
  ['10 月解鎖', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: false, reason: '測試', operator: '會計' }],
  ['11 月舊版頁面存檔（舊格式列原樣＋E3）', 'OLDSAVE'],
  ['11 月存完重算', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['11 月沒過完就鎖（month_not_over）', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: true, operator: '會計' }],
  ['@2026-12-01T10:00:00', null],
  ['12/1 開 11 月', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['12/1 鎖定 11 月', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: true, operator: '會計' }],
  ['12/1 開 12 月（讀 11 月工時列算假別已用、特休）', { action: 'payroll_month', ym: '2026-12', store: 'SSLGF', inputs: {} }],
  ['12 月假別額度', { action: 'payroll_leave_options', ym: '2026-12', store: 'SSLGF' }],
  ['11 月已鎖再存工時（locked）', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: IN_OLD }],
  ['11 月解鎖', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: false, reason: '測試', operator: '會計' }],
  ['11 月清除（舊版頁面）', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['清除後 11 月重算', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['二店存工時', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLHQ', inputs: { Q1: { hours: 100, work_days: 12 } } }],
  ['二店存完開頁', { action: 'payroll_month', ym: '2026-11', store: 'SSLHQ', inputs: {} }],
];
function runSteps(src, props) {
  const m = mkWorld(src, { input: OLD_ROWS, props });
  const out = [];
  STEPS.forEach(([label, body]) => {
    if (label[0] === '@') { m.setNow(label.slice(1)); return; }
    let b = body;
    if (body === 'OLDSAVE') {   // 舊版頁面：讀 payroll_month 的工時、加 E3、用舊 attSendable 篩
      const r = post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} });
      const att = JSON.parse(JSON.stringify(r.inputs)); Object.assign(att.E3 = att.E3 || {}, IN_OLD.E3);
      b = { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: oldPayload(att) };
    }
    out.push({ label, text: postT(m, b), snap: snap(m) });
  });
  return out;
}
const A = runSteps(BASE_SRC);
{
  const r = A.map((x) => { try { const j = JSON.parse(x.text); return j.ok === false ? j.error : 'ok'; } catch (e) { return 'bad'; } });
  console.log('  基準各步結果：' + r.join(' / '));
  ok(r.filter((x) => x === 'ok').length >= 18, '基準：大部分步驟成功（有真的算到、存到、鎖到）', r);
  ok(/"hours":50/.test(A[1].text) && /"_manual":true/.test(A[1].text), '基準：11 月工時讀到舊格式手填列（E1 時數 50）');
}
function sameAsBase(W, tag, stripTiming) {
  const bad = [];
  W.forEach((x, i) => {
    let t = x.text;
    if (stripTiming) { const mm = /,"_timing":(\{.*\})\}$/.exec(t); if (mm) t = t.slice(0, mm.index) + '}'; }
    let a = A2(stripTiming)[i].text;
    if (stripTiming) { const mm = /,"_timing":(\{.*\})\}$/.exec(a); if (mm) a = a.slice(0, mm.index) + '}'; }
    if (t !== a) bad.push(i + ' 回應 ' + x.label);
    if (x.snap !== A2(stripTiming)[i].snap) bad.push(i + ' 試算表 ' + x.label);
  });
  eq(bad, [], tag + '：' + W.length + ' 步回應與試算表逐字相同');
}
let A_RESP = null;
const A2 = (resp) => (resp ? (A_RESP = A_RESP || runSteps(BASE_SRC, { PAY_TIMING: 'resp' })) : A);
sameAsBase(runSteps(NEW_SRC), '§3 PAY_TIMING 關', false);
sameAsBase(runSteps(NEW_SRC, { PAY_TIMING: 'resp' }), '§3 PAY_TIMING=resp（去掉 _timing 後）', true);
{ // 新頁面讀取（att_fmt:2）只多附欄位：去掉 att_fmt／att_ver／_punch 後跟舊回應相同
  const mA = mkWorld(BASE_SRC, { input: OLD_ROWS }), mB = mkWorld(NEW_SRC, { input: OLD_ROWS });
  const a = post(mA, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} });
  const b = post(mB, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 });
  ok(b.inputs.E1._punch && b.inputs.E1._punch.hours === P0.E1.hours && b.inputs.E2._punch && !b.inputs.E4._punch, '新頁面讀取：舊格式列附 _punch（E1 打卡時數）、「僅 support」列不附', b.inputs.E1._punch);
  delete b.att_fmt; delete b.att_ver; Object.keys(b.inputs).forEach((k) => delete b.inputs[k]._punch);
  eq(JSON.stringify(b), JSON.stringify(a), '新頁面讀取：拿掉新增的 att_fmt／att_ver／_punch 後，跟舊回應逐字相同（金額、草稿都一樣）');
}

/* ════════ §4 逐人改回打卡、整批清除 ════════ */
console.log('\n── §4 改回打卡 ──');
{
  const m = mkWorld(NEW_SRC, { input: OLD_ROWS });
  const pg = newPage(post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }));
  eq([pg.ATT.E1.hours, vm.runInContext('attLegacyRow(ATT.E1)', pg.f)], [50, true], 'C4 改版後舊格式列 E1 仍是時數 50（整列手填，不因上線改變）');
  const b0 = pg.body();
  eq([Object.keys(b0.inputs).sort(), 'E1' in b0.inputs && b0.inputs.E1._edit === undefined], [['E1', 'E2', 'E4'], true], '新頁面存檔：舊格式列原樣送回（沒有 _edit＝後端照舊整列存）；「僅 support」E4 照常帶支援');
  vm.runInContext("attRevert('E1')", pg.f);
  const b = pg.body();
  eq(b.inputs.E1._edit, [], '改回打卡：E1 沒有手填格');
  const res = post(m, Object.assign({ action: 'payroll_input_set' }, b));
  ok(res.ok, '改回打卡後存檔成功', res);
  const row = inputRows(m).filter((x) => x.ym === '2026-11' && x.emp_id === 'E1')[0];
  eq([row.hours_manual, row.hours, row.work_days, row.annual_h, row.extra_ot, row.full_attend, row.meal_on, row.wage_override, row.dorm_override, row.custom_add_label, row.custom_add_amt, row.custom_ded_label, row.custom_ded_amt, row.custom_add_more],
     ['2', '', '', '', 2, 1, 1, 210, 1200, '加給', 500, '借支', 300, '[{"label":"獎勵","amt":200}]'],
     'C4 改回打卡：時數格空白（跟打卡）、額外加班／全勤／餐費／時薪／宿舍費／自訂加扣（含第二筆）全保留');
  const e2 = inputRows(m).filter((x) => x.ym === '2026-11' && x.emp_id === 'E2')[0];
  eq([e2.hours_manual, e2.hours], ['1', 60], '沒按改回打卡的 E2：仍是舊格式整列手填（時數 60）');
  const a = post(m, { action: 'payroll_inputs', ym: '2026-11', store: 'SSLGF' }).inputs;
  eq([a.E1.hours, a.E1.custom_add_amt, a.E1.wage_override], [P0.E1.hours, 500, 210], '改回打卡後讀取：E1 時數＝打卡值，自訂加薪、時薪還在');
  // 改回打卡、而且什麼都沒填的人 → 不送 → 那一列刪掉（＝整個人照打卡）
  const m2 = mkWorld(NEW_SRC, { input: OLD_ROWS });
  const pg2 = newPage(post(m2, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }));
  vm.runInContext("attRevert('E2')", pg2.f);
  const bb = pg2.body();
  ok(!('E2' in bb.inputs), '改回打卡且沒有其他手填的 E2：不送（存檔後那一列刪掉）');
  post(m2, Object.assign({ action: 'payroll_input_set' }, bb));
  eq(inputRows(m2).filter((x) => x.ym === '2026-11').map((x) => x.emp_id).sort(), ['E1', 'E4'], '存檔後 11 月只剩 E1（舊格式原樣）與 E4（僅 support）');
  // 整批清除（新頁面帶 att_ver）：跟舊行為一樣全部刪掉
  const v = post(m2, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }).att_ver;
  const cr = post(m2, { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2, att_ver: v });
  eq([cr.ok, cr.count, inputRows(m2).filter((x) => x.ym === '2026-11').length, inputRows(m2).filter((x) => x.ym === '2026-10').length], [true, 0, 0, 1], '整批清除：11 月本店全部刪掉（10 月不動），跟改版前一樣');
}

/* ════════ §5 別人同時存檔／清除後舊分頁存檔 ════════ */
console.log('\n── §5 同時存檔 ──');
{
  const m = mkWorld(NEW_SRC, { input: OLD_ROWS });
  const r1 = post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 });
  const r2 = post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 });
  eq(r1.att_ver, r2.att_ver, '兩個分頁同時讀：版本相同');
  const pA = newPage(r1), pB = newPage(r2);
  vm.runInContext("ATT.E3.custom_add_amt=100; ATT.E3.custom_add_label='甲';", pB.f);
  const sB = post(m, Object.assign({ action: 'payroll_input_set' }, pB.body()));
  ok(sB.ok, '分頁 B 先存成功');
  const before = snap(m);
  vm.runInContext("ATT.E2.custom_ded_amt=50; ATT.E2.custom_ded_label='乙';", pA.f);
  const sA = post(m, Object.assign({ action: 'payroll_input_set' }, pA.body()));
  eq([sA.ok, sA.error], [false, 'att_conflict'], '分頁 A（B 存之前開的）再存：回 att_conflict');
  ok(snap(m) === before && /有人改過這個月的出勤資料/.test(sA.message), '被擋時試算表一格都沒動、訊息說明要重新整理');
  // 清除後舊分頁存檔（順手查 6b）
  const r3 = post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 });
  const pC = newPage(r3);
  post(m, { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2, att_ver: r3.att_ver });   // 別人按了清除
  const sC = post(m, Object.assign({ action: 'payroll_input_set' }, pC.body()));
  eq([sC.ok, sC.error, inputRows(m).filter((x) => x.ym === '2026-11').length], [false, 'att_conflict', 0], '清除後、清除前開的分頁再存：擋下，清掉的舊值不會被寫回');
  // 重新整理後再存 → 成功
  const pD = newPage(post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }));
  vm.runInContext("ATT.E2.custom_ded_amt=50; ATT.E2.custom_ded_label='乙';", pD.f);
  const sD = post(m, Object.assign({ action: 'payroll_input_set' }, pD.body()));
  eq([sD.ok, inputRows(m).filter((x) => x.ym === '2026-11').map((x) => x.emp_id)], [true, ['E2']], '重新整理後再存：成功');
  // 自己連續存兩次（不重新整理）：用存檔回的新版本，不會擋到自己
  pD.after(pD.body().inputs, sD.att_ver);
  vm.runInContext("ATT.E2.custom_ded_amt=60;", pD.f);
  const sE = post(m, Object.assign({ action: 'payroll_input_set' }, pD.body()));
  ok(sE.ok, '自己存完再改再存（不重新整理）：成功（用存檔回的新版本）', sE);
  // 舊版頁面（沒帶 att_ver）照舊不比
  const sF = post(m, { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: IN_OLD });
  ok(sF.ok && sF.att_ver === undefined, '舊版頁面存檔：不比版本、回應形狀跟以前一樣');
  // 驗收 B：att_fmt:2 一律要帶合法版本（沒帶、數字、空字串、格式不對都擋，一格不寫）
  const okBody = { ym: '2026-11', store: 'SSLGF', inputs: { E3: { custom_add_label: '丙', custom_add_amt: 7, _edit: [] } }, att_fmt: 2 };
  const b0 = snap(m);
  const bad = [undefined, 12, '', '1-xyz', 'abc', null].map((v) => { const b = Object.assign({ action: 'payroll_input_set' }, okBody); if (v !== undefined) b.att_ver = v; return post(m, b).error; });
  eq([bad, snap(m) === b0], [['att_ver_bad', 'att_ver_bad', 'att_ver_bad', 'att_ver_bad', 'att_ver_bad', 'att_ver_bad'], true], '驗收 B：att_fmt:2 沒帶版本／數字／空字串／格式不對 → att_ver_bad，試算表一格沒動');
  // 驗收 C：_edit 不是陣列 → 整包拒絕、一格不寫（不可以退回整列手填凍結那個人）
  const v2 = post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }).att_ver;
  const c0 = snap(m);
  const ce = ['hours', { hours: 1 }, 1, null, true].map((e) => post(m, { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', att_fmt: 2, att_ver: v2,
    inputs: { E1: { hours: 100, custom_add_amt: 5, _edit: e }, E2: { custom_add_amt: 9, _edit: [] } } }).error);
  eq([ce, snap(m) === c0], [['bad_edit', 'bad_edit', 'bad_edit', 'bad_edit', 'bad_edit'], true], '驗收 C：_edit 是字串／物件／數字／null／true → bad_edit，試算表一格沒動（同一包裡正常的人也不寫）');
  const cOk = post(m, { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', att_fmt: 2, att_ver: v2, inputs: { E2: { custom_add_amt: 9, _edit: [] } } });
  ok(cOk.ok, '對照：同一個版本、_edit 是陣列 → 照常存', cOk);
}

/* ════════ §8 外部審查第一輪擋項 1＋主管規則「時數只認整數或 .25、.5、.75」（第二輪） ════════ */
console.log('\n── §8 時數精度與 0.25 規則 ──');
{
  const typed = (pg, id, k, str) => { pg.f.__s = str; vm.runInContext('ATT[' + JSON.stringify(id) + '][' + JSON.stringify(k) + ']=n(globalThis.__s); attQtrHint(' + JSON.stringify(id) + ',' + JSON.stringify(k) + ');', pg.f); };   // 跟畫面 onchange 一樣：n(this.value)＋輸入當下提示
  const qList = (pg) => vm.runInContext('attQtrList(ATT,ATT0)', pg.f);
  const month = (m) => post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 });
  // 審查重現：跟著打卡的格子改成 +0.004、同時加自訂加薪 500
  {
    const m = mkWorld(NEW_SRC), pg = newPage(month(m)), h0 = pg.ATT.E1.hours;
    typed(pg, 'E1', 'hours', String(h0 + 0.004)); vm.runInContext("ATT.E1.custom_add_label='加給'; ATT.E1.custom_add_amt=500;", pg.f);
    eq(vm.runInContext('attFieldEdited(ATT.E1,ATT0.E1,"hours")', pg.f), true, '擋項 1 重現：' + h0 + '→' + (h0 + 0.004) + ' 算改過（原本差 0.005 以內當沒改、存成空白）');
    const ql = qList(pg);
    ok(ql.length === 1 && /林測一「本店核定時數」填 /.test(ql[0]), '前端存檔前檢查：擋下這一格（不送出、不會顯示存檔完成）', ql);
    ok(pg.f.__toasts.length === 1 && pg.f.__toasts[0][1] === true && /時數只能填整數或 \.25、\.5、\.75/.test(pg.f.__toasts[0][0]), '輸入當下就提示（紅色）', pg.f.__toasts);
    // 繞過前端直接送：後端同一條規則，一格不寫
    const before = snap(m);
    const r = post(m, Object.assign({ action: 'payroll_input_set' }, pg.body()));
    ok(r.ok === false && r.error === 'att_qtr' && /E1 本店核定時數/.test(r.message) && snap(m) === before, '後端：手填清單裡的時數不是 0.25 倍數 → att_qtr、試算表一格沒動（自訂加薪 500 也沒寫）', r);
    // 改成 .25 的倍數 → 照存、讀回一樣
    typed(pg, 'E1', 'hours', String(h0 + 0.25));
    eq(qList(pg), [], '改成 +0.25 → 不擋');
    const r2 = post(m, Object.assign({ action: 'payroll_input_set' }, pg.body()));
    const a = post(m, { action: 'payroll_inputs', ym: '2026-11', store: 'SSLGF' }).inputs.E1;
    eq([r2.ok, a.hours, a._hm, a.custom_add_amt], [true, h0 + 0.25, ['hours'], 500], '存檔成功；讀回時數＝畫面上的值（手填）、加薪 500 在');
  }
  // 各種輸入
  {
    const m = mkWorld(NEW_SRC), r = month(m);
    const cases = [['8.004', false], ['8.0049', false], ['8.005', false], ['0.001', false], ['-0.3', false], ['１００．００４', false], ['8.1', false], ['8.333', false],
      ['8', true], ['8.25', true], ['8.5', true], ['8.75', true], ['0', true], ['', true], ['-0.25', false], ['1000000.75', false], ['１００．２５', true], ['1,000.5', false],
      ['0.25', true], ['7.5', true], ['744', true], ['0.1', false], ['0.3', false], ['-1', false], ['744.25', false], ['745', false], ['abc', true]];   // 五點定案：負數不收、上限 744；abc／空白經 n() 當 0（同改版前的讀法）
    const got = cases.map(([str]) => { const pg = newPage(r); typed(pg, 'E2', 'sick_h', str); return [str, qList(pg).length === 0]; });
    eq(got, cases, '病假格各種輸入：非 0.25 倍數（含 8.004、8.0049、8.005、0.001、0.1、0.3、全形）、負數（-0.25、-1）、超過 744（744.25、745、千分位 1,000.5）擋；0、0.25、7.5、744、整數、.25／.5／.75、全形照收；空白、非數字當 0 照收');
    // 後端同一套
    const v = r.att_ver, b0 = snap(m);
    const be = cases.map(([str, want]) => { const pg = newPage(r); typed(pg, 'E2', 'sick_h', str); const res = post(m, Object.assign({ action: 'payroll_input_set' }, pg.body(), { att_ver: v }));
      if (res.ok) { post(m, { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2, att_ver: res.att_ver }); }   // 清回去，下一個案例同一個版本
      const v2 = post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }).att_ver;
      return [str, res.ok === true || (res.error === 'att_qtr' ? false : res.error), v2 === v]; });
    eq(be.map((x) => [x[0], x[1]]), cases, '後端判斷跟前端一樣（逐案例：不合規則回 att_qtr、合規則照存）');
    ok(be.every((x) => x[2]), '每個案例後工時表回到原狀（擋下的沒寫、收下的已清回）');
  }
  // 五點定案（主管 2026-12-01）：額外加班、手填支援時數也套用；全勤扣減天數不套用；負數不收；上限 744
  {
    const m = mkWorld(NEW_SRC), r = month(m);
    const one = (fn) => { const pg = newPage(r); fn(pg); const q = qList(pg); const res = post(m, Object.assign({ action: 'payroll_input_set' }, pg.body(), { att_ver: r.att_ver }));
      if (res.ok) post(m, { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2, att_ver: res.att_ver });
      return [q.length === 0, res.ok === true ? true : res.error]; };
    const vals = [['0', true], ['0.25', true], ['7.5', true], ['744', true], ['0.1', false], ['0.3', false], ['-1', false], ['744.25', false], ['745', false], ['abc', true], ['', true]];
    eq(vals.map(([v]) => [v].concat(one((pg) => typed(pg, 'E1', 'extra_ot', v)))), vals.map(([v, w]) => [v, w, w ? true : 'att_qtr']), '①額外加班：前端、後端同一套（合法照存；不合法前端擋、後端 att_qtr）');
    const sup = (v) => (pg) => { pg.f.__s = v; vm.runInContext("ATT.E2.support=(ATT.E2.support||[]).concat([{store:'測試二店',code:'SSLHQ',hours:n(globalThis.__s),rate:200,amount:''}]); ATT.E2.custom_add_amt=1;", pg.f); };
    eq(vals.map(([v]) => [v].concat(one(sup(v)))), vals.map(([v, w]) => [v, w, w ? true : 'att_qtr']), '②手填支援時數：前端、後端同一套');
    eq(['0.3', '1.1', '-1', '745'].map((v) => [v].concat(one((pg) => typed(pg, 'E1', 'deduct_days', v)))), ['0.3', '1.1', '-1', '745'].map((v) => [v, true, true]), '③全勤扣減天數：不套用（天數，0.3、-1、745 都照收，同改版前）');
    // 既有手填支援列（不合規則的舊值）沒動：不擋；打卡帶入的支援列不驗
    const SUPROW = { ym: '2026-11', emp_id: 'E2', store: 'SSLGF', hours: '', extra_ot: 1.1, personal_h: '', sick_h: '', annual_h: '', deduct_days: '', updated_at: '2026-11-21T10:00:00+08:00', menstrual_h: '', disaster_h: '',
      full_attend: 0, work_days: '', wage_override: 0, dorm_override: '', meal_on: 0, custom_add_label: '', custom_add_amt: 0, custom_ded_label: '', custom_ded_amt: 0, holiday_h: '', custom_add_more: '[]', hours_manual: '2',
      support: JSON.stringify([{ store: '測試二店', code: 'SSLHQ', hours: 3.3, rate: 200, amount: '' }]) };
    const m2 = mkWorld(NEW_SRC, { input: [SUPROW] }), r2 = month(m2), pg2 = newPage(r2);
    vm.runInContext("ATT.E3.custom_add_label='加給'; ATT.E3.custom_add_amt=100;", pg2.f);
    const res2 = post(m2, Object.assign({ action: 'payroll_input_set' }, pg2.body()));
    eq([qList(pg2), res2.ok], [[], true], '既有額外加班 1.1、既有手填支援 3.3（不合規則的舊值）沒動：前端不擋、後端照存');
    const pg3 = newPage(month(m2));
    vm.runInContext("ATT.E2.support.push({store:'測試二店',code:'SSLHQ',hours:2.2,rate:200,amount:''});", pg3.f);
    const res3 = post(m2, Object.assign({ action: 'payroll_input_set' }, pg3.body()));
    eq([qList(pg3).length, res3.error], [1, 'att_qtr'], '同一人再加一列支援 2.2：只擋新加的那一列（3.3 舊值不算）');
  }
  // 改了又改回、浮點雜訊、沒動的打卡值不驗
  {
    const m = mkWorld(NEW_SRC);
    addApproved(m, '2026-11-21', 'E4', 0.1); addApproved(m, '2026-11-22', 'E4', 0.2);   // 計時 E4：逐日相加出現浮點雜訊
    const r = month(m), pg = newPage(r), h4 = pg.ATT.E4.hours;
    ok(!Number.isInteger(h4 * 4), '前提：E4 打卡歸集時數不是 0.25 倍數', h4);
    // 浮點雜訊（打卡逐日相加，例 0.1＋0.2＝0.30000000000000004）：讀進來的值沒動、或打回畫面顯示的字 → 同一個數字
    pg.f.__a0 = { hours: 0.1 + 0.2 }; pg.f.__a1 = { hours: vm.runInContext('n(String(0.1+0.2))', pg.f) };
    eq([vm.runInContext('attFieldEdited(globalThis.__a0,globalThis.__a0,"hours")', pg.f), vm.runInContext('attFieldEdited(globalThis.__a1,globalThis.__a0,"hours")', pg.f),
      vm.runInContext('attQtrBad(globalThis.__a1,globalThis.__a0,"hours")', pg.f)], [false, false, false], '浮點雜訊 0.1+0.2：沒動、打回畫面顯示的字都不算改過、不驗');
    typed(pg, 'E4', 'hours', '8.004'); typed(pg, 'E4', 'hours', String(h4));   // 改了又改回（打回畫面原本顯示的字）
    vm.runInContext("ATT.E4.custom_add_label='加給'; ATT.E4.custom_add_amt=100;", pg.f);
    const b = pg.body();
    eq([b.inputs.E4._edit, qList(pg)], [[], []], '改了又改回原值：不算改過、不驗（打卡值有浮點雜訊也一樣）');
    const res = post(m, Object.assign({ action: 'payroll_input_set' }, b));
    const a = post(m, { action: 'payroll_inputs', ym: '2026-11', store: 'SSLGF' }).inputs.E4;
    eq([res.ok, a.hours, a._hm], [true, h4, []], '照存：時數仍跟打卡（' + h4 + '）、沒有手填格');
    const pg2 = newPage(r);
    eq([qList(pg2), vm.runInContext('attSavePayload(ATT,ATT0)', pg2.f).E4], [[], undefined], '沒動的打卡值（不是 0.25 倍數）：不驗、不送');
  }
  // 既有值：舊格式整列手填（122.67 這種）、既有逐欄手填非 0.25 值，沒改照存；改了才驗
  {
    const LEG = [{ ym: '2026-11', emp_id: 'E1', store: 'SSLGF', hours: 122.67, extra_ot: 0, personal_h: 0, sick_h: 0, annual_h: 0, deduct_days: 0, support: '[]', updated_at: '2026-11-20T10:00:00+08:00',
      menstrual_h: 0, disaster_h: 0, full_attend: 0, work_days: 15, wage_override: 0, dorm_override: '', meal_on: 0, custom_add_label: '', custom_add_amt: 0, custom_ded_label: '', custom_ded_amt: 0, holiday_h: 3.33, custom_add_more: '[]', hours_manual: '1' },
      { ym: '2026-11', emp_id: 'E2', store: 'SSLGF', hours: 7.33, extra_ot: 0, personal_h: '', sick_h: '', annual_h: '', deduct_days: '', support: '[]', updated_at: '2026-11-21T10:00:00+08:00',
      menstrual_h: '', disaster_h: '', full_attend: 0, work_days: '', wage_override: 0, dorm_override: '', meal_on: 0, custom_add_label: '', custom_add_amt: 0, custom_ded_label: '', custom_ded_amt: 0, holiday_h: '', custom_add_more: '[]', hours_manual: '2' }];
    const m = mkWorld(NEW_SRC, { input: LEG }), pg = newPage(month(m));
    vm.runInContext("ATT.E3.custom_add_label='加給'; ATT.E3.custom_add_amt=100;", pg.f);
    eq(qList(pg), [], '舊格式 122.67、逐欄手填 7.33 沒改：不擋');
    const res = post(m, Object.assign({ action: 'payroll_input_set' }, pg.body()));
    const rows = inputRows(m).filter((x) => x.ym === '2026-11');
    ok(res.ok && rows.find((x) => x.emp_id === 'E1').hours === 122.67 && rows.find((x) => x.emp_id === 'E2').hours === 7.33, '整頁照存，既有值原樣（沒有被擋、沒有被改寫）', res);
    pg.after(pg.body().inputs, res.att_ver);
    typed(pg, 'E2', 'hours', '7.4');
    ok(qList(pg).length === 1, '既有手填 7.33 改成 7.4：擋');
    typed(pg, 'E2', 'hours', '7.5');
    const res2 = post(m, Object.assign({ action: 'payroll_input_set' }, pg.body()));
    eq([qList(pg), res2.ok], [[], true], '改成 7.5：照存');
    vm.runInContext('attRevert("E1")', pg.f);   // 舊格式列改回打卡：換成打卡值（不是 0.25 倍數也不擋）
    pg.f.__toasts.length = 0; typed(pg, 'E1', 'holiday_h', '0.5'); typed(pg, 'E1', 'work_days', '3.3');
    eq([qList(pg), pg.f.__toasts.length], [[], 0], '改回打卡後：打卡值不驗；出勤天數 3.3（天數類）不驗、不提示');
    const res3 = post(m, Object.assign({ action: 'payroll_input_set' }, pg.body(), { att_ver: res2.att_ver }));
    ok(res3.ok, '後端也照收（出勤天數不在時數規則裡）', res3);
  }
  // 舊頁面路徑、2026-10 不受影響
  {
    const m = mkWorld(NEW_SRC);
    const r = post(m, { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: { E1: { hours: 8.004, custom_add_amt: 5 } } });
    ok(r.ok && inputRows(m).find((x) => x.emp_id === 'E1').hours === 8.004, '舊版頁面（沒帶 att_fmt）存 8.004：照舊存（跟改版前一樣）', r);
    const v10 = post(m, { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', inputs: {}, att_fmt: 2 });
    eq(v10.att_fmt, undefined, '2026-10：後端不回 att_fmt → 新版頁面走舊存法、不套規則');
    const r10 = post(m, { action: 'payroll_input_set', ym: '2026-10', store: 'SSLGF', att_fmt: 2, att_ver: '0-811c9dc5', inputs: { E1: { hours: 8.004, _edit: ['hours'] } } });
    ok(r10.ok !== false || r10.error !== 'att_qtr', '2026-10 就算送 att_fmt 2 也不套時數規則', r10);
  }
}

/* ════════ §9 外部審查第二輪：擋項 1 支援時數逐店比對、擋項 2 重算／鎖定的未存時數 ════════ */
console.log('\n── §9 外部審查第二輪兩項 ──');
{
  const month = (m, now) => post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 });
  const qList = (pg) => vm.runInContext('attQtrList(ATT,ATT0)', pg.f);
  const SUP = (rows) => ({ ym: '2026-11', emp_id: 'E2', store: 'SSLGF', hours: '', extra_ot: 0, personal_h: '', sick_h: '', annual_h: '', deduct_days: '', updated_at: '2026-11-21T10:00:00+08:00', menstrual_h: '', disaster_h: '',
    full_attend: 0, work_days: '', wage_override: 0, dorm_override: '', meal_on: 0, custom_add_label: '', custom_add_amt: 0, custom_ded_label: '', custom_ded_amt: 0, holiday_h: '', custom_add_more: '[]', hours_manual: '2',
    support: JSON.stringify(rows) });
  const A = (h) => ({ store: '測試二店', code: 'SSLHQ', hours: h, rate: 200, amount: '' }), B = (h) => ({ store: 'B店', hours: h, rate: 200, amount: '' });   // B＝只有店名的舊列
  // 擋項 1：每個情境 → [前端擋幾格, 後端]
  const supCase = (orig, edit) => {
    const m = mkWorld(NEW_SRC, { input: [SUP(orig)] }), r = month(m), pg = newPage(r);
    pg.f.__e = edit; vm.runInContext('ATT.E2.support=globalThis.__e(ATT.E2.support);', pg.f);
    const q = qList(pg).length, res = post(m, Object.assign({ action: 'payroll_input_set' }, pg.body()));
    return [q, res.ok === true ? true : res.error];
  };
  const C = (fn) => (s0) => fn(JSON.parse(JSON.stringify(s0)));
  eq(supCase([A(3.3), B(4)], C((s0) => { s0[0].hours = 4; s0[1].hours = 3.3; return s0; })), [1, 'att_qtr'], '擋項 1 重現：A 店 3.3、B 店 4 對調 → B 店新填的 3.3 擋（前端 1 格、後端 att_qtr）');
  eq(supCase([A(3.3), B(4)], C((s0) => [s0[1], s0[0]])), [0, true], '列順序對調（值跟店都沒變）：照存');
  eq(supCase([A(3.3), A(4)], C((s0) => { s0[0].hours = 4; s0[1].hours = 3.3; return s0; })), [0, true], '同一家店兩列 3.3、4 互換：同店原有的值，照存');
  eq(supCase([A(3.3), B(4)], C((s0) => [s0[1]].concat([A(3.3)]))), [0, true], '刪掉 A 店那列再加回 A 店 3.3：同店原值，照存');
  eq(supCase([A(3.3)], C((s0) => s0.concat([A(3.3)]))), [1, 'att_qtr'], '同店同值多一列 3.3：多出來的那列擋');
  eq(supCase([A(3.3), B(4)], C((s0) => { s0[0].code = ''; s0[0].store = 'B店'; return s0; })), [1, 'att_qtr'], 'A 店那列（3.3）改成 B 店：B 店原本沒有 3.3 → 擋');
  eq(supCase([A(3.3), B(4)], C((s0) => s0)), [0, true], '都沒動：照存（既有不合規則的 3.3 不擋）');
  eq(supCase([A(3.3), B(4)], C((s0) => { s0[1].hours = 4.5; return s0; })), [0, true], 'B 店改成 4.5（合規則）：照存');
  // 擋項 2：重算
  const m = mkWorld(NEW_SRC), r = month(m), pg = newPage(r), h1 = pg.ATT.E1.hours;
  vm.runInContext('ATT.E1.hours=n("' + (h1 + 0.1) + '");', pg.f);
  const cb = vm.runInContext('attCalcBody(ATT)', pg.f);
  ok(cb[1].length === 1 && cb[0].att_fmt === 2 && JSON.stringify(cb[0].att_edit.E1) === '["hours"]', '擋項 2：前端重算／鎖定前檢查擋下未存的 ' + (h1 + 0.1) + '（不送）', cb);
  const runBefore = snap(m);
  const rc = post(m, Object.assign({ action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: vm.runInContext('ATT', pg.f) }, cb[0]));
  ok(rc.ok === false && rc.error === 'att_qtr' && /E1 本店核定時數/.test(rc.message) && snap(m) === runBefore, '擋項 2 重現：新版頁面帶未存 ' + (h1 + 0.1) + ' 重算 → 後端 att_qtr、草稿一格沒寫', rc.error);
  const rOld = post(mkWorld(NEW_SRC), { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: vm.runInContext('ATT', pg.f) });
  ok(rOld.ok === true, '舊版頁面（沒帶 att_fmt）同一份輸入：照算（行為同 ce0be60，見回報〈舊版頁面〉）', rOld.error);
  // 合法的未存編輯：結果跟基準 ce0be60 逐位元組相同
  vm.runInContext('ATT.E1.hours=n("' + (h1 + 0.25) + '"); ATT.E2.extra_ot=1.5;', pg.f);
  const cb2 = vm.runInContext('attCalcBody(ATT)', pg.f), inp = vm.runInContext('ATT', pg.f);
  const strip = (x) => { delete x._timing; return JSON.stringify(x); };
  const rN = post(mkWorld(NEW_SRC), Object.assign({ action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: inp }, cb2[0])), rB = post(mkWorld(BASE_SRC), { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: inp });
  ok(cb2[1].length === 0 && rN.ok && strip(rN) === strip(rB), '合法的未存編輯（+0.25、額外加班 1.5）重算：新版（帶 att_fmt）回應跟基準 ce0be60 逐位元組相同', [cb2[1], rN.error]);
  // 開頁後打卡又變（畫面上是舊打卡值、沒改那格）＋改了自訂加薪：不驗那格
  const m3 = mkWorld(NEW_SRC);
  addApproved(m3, '2026-11-21', 'E1', 0.1);   // 開頁時 E1 打卡時數就不是 0.25 倍數
  const pg3 = newPage(month(m3));
  addApproved(m3, '2026-11-23', 'E1', 7.1);
  vm.runInContext("ATT.E1.custom_add_amt=100;", pg3.f);
  const cb3 = vm.runInContext('attCalcBody(ATT)', pg3.f), inp3 = vm.runInContext('ATT', pg3.f);
  const r3 = post(m3, Object.assign({ action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: inp3 }, cb3[0]));
  ok(cb3[1].length === 0 && r3.ok === true, '開頁時打卡時數不是 0.25 倍數、開頁後又補核定 7.1H（畫面上是舊值、沒改那格）＋改自訂加薪重算：不擋（只驗前端標的改過的格）', [cb3, r3.error]);
  // 額外加班、手填支援的未存值
  const pg4 = newPage(r);
  vm.runInContext("ATT.E1.extra_ot=1.1; ATT.E2.support=(ATT.E2.support||[]).concat([{store:'測試二店',code:'SSLHQ',hours:2.2,rate:200,amount:''}]);", pg4.f);
  const cb4 = vm.runInContext('attCalcBody(ATT)', pg4.f);
  const r4 = post(mkWorld(NEW_SRC), Object.assign({ action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: vm.runInContext('ATT', pg4.f) }, cb4[0]));
  eq([cb4[1].length, r4.error], [2, 'att_qtr'], '未存的額外加班 1.1、新加支援 2.2：前端 2 格、後端 att_qtr');
  // 鎖定：先有草稿（合法），再帶未存 8.1 鎖定 → att_qtr、沒鎖
  const m5 = mkWorld(NEW_SRC, { now: '2026-12-03T15:00:00' });
  const c5 = post(m5, { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} });
  const pg5 = newPage(post(m5, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 }));
  vm.runInContext('ATT.E1.hours=n("' + (pg5.ATT.E1.hours + 0.1) + '");', pg5.f);
  const cb5 = vm.runInContext('attCalcBody(ATT)', pg5.f);
  const L = post(m5, Object.assign({ action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: true, operator: '會計', inputs: vm.runInContext('ATT', pg5.f) }, cb5[0]));
  const st5 = post(m5, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }).status;
  ok(c5.ok && L.ok === false && L.error === 'att_qtr' && st5 !== 'final', '擋項 2 鎖定：帶未存 8.1 鎖定 → 後端 att_qtr、這個月沒鎖', [c5.error, L.error, L.message && L.message.slice(0, 80), st5]);
}
/* ════════ §10 外部審查第三輪：舊支援列（只有店名）重選成同一家店（有代碼）＝同一格 ════════ */
console.log('\n── §10 支援店名與代碼正規化 ──');
{
  const month = (m) => post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {}, att_fmt: 2 });
  const qList = (pg) => vm.runInContext('attQtrList(ATT,ATT0)', pg.f);
  const SUP = (rows) => ({ ym: '2026-11', emp_id: 'E2', store: 'SSLGF', hours: '', extra_ot: 0, personal_h: '', sick_h: '', annual_h: '', deduct_days: '', updated_at: '2026-11-21T10:00:00+08:00', menstrual_h: '', disaster_h: '',
    full_attend: 0, work_days: '', wage_override: 0, dorm_override: '', meal_on: 0, custom_add_label: '', custom_add_amt: 0, custom_ded_label: '', custom_ded_amt: 0, holiday_h: '', custom_add_more: '[]', hours_manual: '2',
    support: JSON.stringify(rows) });
  const supCase = (orig, edit) => {
    const m = mkWorld(NEW_SRC, { input: [SUP(orig)] }), pg = newPage(month(m));
    pg.f.__e = edit; vm.runInContext('ATT.E2.support=globalThis.__e(ATT.E2.support);', pg.f);
    const res = post(m, Object.assign({ action: 'payroll_input_set' }, pg.body()));
    return [qList(pg).length, res.ok === true ? true : res.error];
  };
  const C = (fn) => (s0) => fn(JSON.parse(JSON.stringify(s0)));
  const OLDN = (h, name) => ({ store: name || '測試二店', hours: h, rate: 200, amount: '' });   // 舊列：只有店名、沒有代碼
  eq(supCase([OLDN(3.3)], C((s0) => { s0[0].code = 'SSLHQ'; s0[0].store = '測試二店'; return s0; })), [0, true], '第三輪擋項重現：舊列「測試二店」3.3 重選成同一家（SSLHQ）、時數不動 → 照存');
  eq(supCase([OLDN(3.3)], C((s0) => { s0[0].code = 'SSLGF'; s0[0].store = '測試本店'; return s0; })), [1, 'att_qtr'], '舊列「測試二店」3.3 重選成另一家（SSLGF）→ 擋');
  eq(supCase([OLDN(3.3, 'B店')], C((s0) => s0)), [0, true], '店名解析不到任何代碼的舊列（B店）沒動 → 照存（維持原行為）');
  eq(supCase([OLDN(3.3, 'B店')], C((s0) => { s0[0].code = 'SSLHQ'; s0[0].store = '測試二店'; return s0; })), [1, 'att_qtr'], '解析不到的舊列（B店）改選 SSLHQ → 不同一家 → 擋');
  eq(supCase([OLDN(3.3, ' 測試 二店 ')], C((s0) => { s0[0].code = 'SSLHQ'; s0[0].store = '測試二店'; return s0; })), [0, true], '店名有空白（同計薪：去空白再比）重選同一家 → 照存');
  eq(supCase([OLDN(3.3, '墨竹亭金山')], C((s0) => { s0[0].code = 'MZTJS'; s0[0].store = '墨竹亭金山'; return s0; })), [0, true], '店名是別名表裡的舊稱（墨竹亭金山→MZTJS）重選成 MZTJS → 照存');
  eq(supCase([OLDN(3.3), { store: '測試本店', code: 'SSLGF', hours: 4, rate: 200, amount: '' }], C((s0) => { s0[0].hours = 4; s0[1].hours = 3.3; s0[0].code = 'SSLHQ'; return s0; })), [1, 'att_qtr'], '舊列 A（店名）3.3、B（代碼）4 對調 → 仍擋');
  eq(supCase([OLDN(3.3), OLDN(4)], C((s0) => { s0[0].code = 'SSLHQ'; s0[1].hours = 3.3; s0[0].hours = 4; return s0; })), [0, true], '同店兩列（都是舊店名）一列重選成代碼、兩列互換 → 同店原有的值，照存');
  eq(supCase([OLDN(3.3)], C((s0) => s0.concat([{ store: '測試二店', code: 'SSLHQ', hours: 3.3, rate: 200, amount: '' }]))), [1, 'att_qtr'], '舊列 3.3 沒動、同店再加一列 3.3（代碼）→ 多出來那列擋');
  // 前後端鍵一致：同一份門市表（含同名兩家）＋各種列
  const ST = [{ code: 'SSLGF', name: '測試本店' }, { code: 'SSLHQ', name: '測試二店' }, { code: 'X1', name: '同名店' }, { code: 'X2', name: '同名店' }];
  const ROWS = [{ store: '測試二店' }, { store: ' 測試 二店' }, { code: 'sslhq', store: '' }, { code: 'SSLHQ', store: '別的字' }, { store: 'SSLHQ' }, { store: '同名店' }, { code: 'X1', store: '同名店' },
    { store: '墨金' }, { store: 'B店' }, { code: 'ZZ9', store: '' }, { code: 'ZZ9', store: '測試本店' }, { store: '' }];
  const m = mkWorld(NEW_SRC); m.run(RESET);
  const back = JSON.parse(m.run('JSON.stringify(' + JSON.stringify(ROWS) + '.map(function (x) { return paySupQtrKey_(x, payXsupStoreBy_(' + JSON.stringify(ST) + ')); }))'));
  const pg = newPage(month(m)); pg.f.STORE_LIST = ST;
  const front = ROWS.map((x) => { pg.f.__x = x; return vm.runInContext('attSupKey(globalThis.__x)', pg.f); });
  eq(front, back, '前後端支援店鍵逐列相同（同名兩家「同名店」不合併＝S:同名店；代碼不在門市表時看店名）');
  eq(back.slice(5, 7), ['S:同名店', 'C:X1'], '同名兩家：舊列「同名店」不合併到任一家（保守）→ 重選成 X1 算新的一格、照規則驗');
  const aliasBack = m.run('JSON.stringify(PAY_SUPPORT_NAME_ALIAS)'), aliasFront = JSON.stringify(vm.runInContext('ATT_SUP_ALIAS', pg.f));
  eq(aliasFront, aliasBack, '前端別名表 ATT_SUP_ALIAS ＝ 後端 PAY_SUPPORT_NAME_ALIAS（逐字）');
}
/* ════════ §7 改動範圍（驗收 A）：跟本分支的比對基準比，Payroll.gs 只動了存檔不凍結那幾支；引擎區段只動 payLeaveUsedBefore 兩處 ════════ */
console.log('\n── §7 改動範圍 ──');
{
  const fnMap = (src) => { const o = {}, re = /^function ([A-Za-z0-9_$]+)\s*\(/gm; let mm; const idx = [];
    while ((mm = re.exec(src))) idx.push([mm[1], mm.index]);
    idx.forEach(([nm, i], k) => { o[nm] = src.slice(i, k + 1 < idx.length ? idx[k + 1][1] : src.length).replace(/\n\/\*[\s\S]*$/, ''); });
    return o; };
  /* 疊在上面的「薪資頁加速第 2 步第一包」（perf/pay-read-batch-shadow；看得到 paySelfSS_）有自己的改動清點
     （tests/pay-read-batch-shadow.test.js 六：工作樹拿掉那包的行後＝基準 commit 逐字相同）。工作樹有那包時，這一節改拿固定 commit 的 Payroll.gs
     （＝那包合併前的主線）來清點本 PR 的範圍，不拿會變動的 origin/main；沒有那包＝照舊比工作樹。固定 commit 在 tests/helpers/bshadow-base.js（ATT_FW_INV_REF 可覆蓋）。 */
  const SRC7B = /function paySelfSS_\(/.test(NEW_SRC)
    ? require('./helpers/strip-job-allow')(require('./helpers/strip-short-display')(require('./helpers/strip-master-autosync')(require('./helpers/strip-no-trip-meal')(require('./helpers/strip-hq-mirror-req')(require('./helpers/bshadow-base').src(process.env.ATT_FW_INV_REF))))))   // 2026-12-03 換基準 afb860c：跟 NEW_SRC 同一串 strip（主線 #278／#280／#283 加的）
    : NEW_SRC;
  /* 疊在上面的「總監免打卡」（2026-12-01 總監排班第一包）加的幾處先拿掉再清點（tests/helpers/dir-exempt-strip.js；範圍由 tests/director-exempt.test.js 守）；沒有那幾處＝原樣 */
  const DIRX = require('./helpers/dir-exempt-strip')(SRC7B);
  ok(DIRX.missing.length === 0 || DIRX.missing.length === DIRX.n, '§7 總監免打卡那幾處：要嘛全部都在、要嘛全部都不在', DIRX.missing);
  const NEW7 = DIRX.missing.length === DIRX.n ? SRC7B : DIRX.src;
  const FO = fnMap(BASE_SRC), FN = fnMap(NEW7);
  const ATT_FW_FNS = ['handlePayrollInputSet', 'handlePayrollInputs', 'handlePayrollMonth', 'payAnnualInfo', 'payAttFwOn_', 'payAttVer_', 'payCellBlank_',
    'payInputFwSet_', 'payInputFw_', 'payInputsBase', 'payLeaveFlatRows', 'payLeaveUsedBefore', 'paySavedInputs', 'payAttQtrOk_',   // payAttQtrOk_：時數只認 0.25 倍數（第二輪）
    'paySupQtrKey_', 'paySupQtrBad_', 'payAttQtrCalcBad_'];   // 第三輪（外部審查第二輪擋項 1、2）：支援時數逐店比對、重算／鎖定的未存時數
  /* 第三輪：handlePayrollCalc、payLockStale_、handlePayrollFinalize 各只插一段時數規則（拿掉後跟基準逐位元組相同） */
  const unQtr = (x) => (x || '').replace(/\n  if \(body\.att_fmt === 2\) \{   \/\/ 新版薪資頁送來的未存出勤值[^\n]*\n[^\n]*\n[^\n]*\n  \}/, '')
    .replace(/\n  if \(calc && calc\.error === 'att_qtr'\) return \{ qtr: calc \};[^\n]*/, '').replace(/\n    if \(stale\.qtr\) return stale\.qtr;/, '');
  const QTR_FNS = ['handlePayrollCalc', 'payLockStale_', 'handlePayrollFinalize'];
  eq(QTR_FNS.map((nm) => [nm, FN[nm] !== FO[nm], unQtr(FN[nm]) === FO[nm]]), QTR_FNS.map((nm) => [nm, true, true]), '§7 重算、鎖定前重算、鎖定各只插一段時數規則（拿掉後跟基準逐位元組相同）');
  eq(Object.keys(FN).filter((nm) => FO[nm] !== FN[nm]).filter((nm) => ATT_FW_FNS.indexOf(nm) < 0 && QTR_FNS.indexOf(nm) < 0), [], '§7 有改或新增的頂層函式只有存檔不凍結那 17 支＋上面三支（其他一個字沒動）');
  eq(Object.keys(FO).filter((nm) => !(nm in FN)), [], '§7 沒有刪掉任何函式');
  const eng = (x) => x.slice(x.indexOf('function payR0'), x.indexOf('/* ═══════════════════ Handlers'));
  const unFw = (x) => x.replace(/      if \(dedup && !payInputSupportOnly_\(r\)\) \{\n        if \(payInputFw_\(r\)\) \{[^\n]*\n[^\n]*\n[^\n]*\n        \} else manualM\[m\] = true;\n      \}\n/, '      if (dedup && !payInputSupportOnly_(r)) manualM[m] = true;\n')
    .replace(/        if \(dedup && st2 === stA && legacyCol\[code\] && \(manualM\[d\.slice\(0, 7\)\] === true \|\| \(manualM\[d\.slice\(0, 7\)\] && manualM\[d\.slice\(0, 7\)\]\[code\]\)\)\) return;/,
      '        if (dedup && st2 === stA && manualM[d.slice(0, 7)] && legacyCol[code]) return;');
  ok(eng(NEW7) !== eng(BASE_SRC) && unFw(eng(NEW7)) === eng(BASE_SRC) && eng(NEW_SRC) === eng(SRC7B), '§7 薪資計算引擎區段（payR0～Handlers）：換回 payLeaveUsedBefore 兩處原句後跟基準逐位元組相同（其他引擎改動都會讓這項紅）');
  // 頂層（函式以外）只多了存檔不凍結的常數／var
  const top = (x) => x.split('\n').filter((l) => /^(var|const|let) /.test(l));
  eq(top(NEW7).filter((l) => top(BASE_SRC).indexOf(l) < 0).map((l) => l.split('=')[0].trim()), ['var PAY_ATT_FW_FROM', 'var PAY_ATT_PUNCH_COLS', 'var PAY_ATT_QTR_COLS', 'var PAY_ATT_QTR_MAX', 'var PAY_ATT_CONFLICT_MSG'], '§7 頂層只多五個存檔不凍結的常數');
}

/* ════════ §6 假別額度、特休已用（逐欄手填列沒填的假別照 leave 分頁） ════════ */
console.log('\n── §6 假別額度與特休 ──');
{
  // 逐欄手填列：E1 只有自訂加薪（特休空白）、E2 只有自訂扣款（病假空白）
  const FW = [
    { ym: '2026-11', emp_id: 'E1', store: 'SSLGF', hours: '', extra_ot: 0, personal_h: '', sick_h: '', annual_h: '', deduct_days: '', support: '[]', updated_at: '2026-11-21T10:00:00+08:00', menstrual_h: '', disaster_h: '',
      full_attend: 0, work_days: '', wage_override: 0, dorm_override: '', meal_on: 0, custom_add_label: '加給', custom_add_amt: 500, custom_ded_label: '', custom_ded_amt: 0, holiday_h: '', custom_add_more: '[]', hours_manual: '2' },
    { ym: '2026-11', emp_id: 'E2', store: 'SSLGF', hours: '', extra_ot: 0, personal_h: '', sick_h: '', annual_h: '', deduct_days: '', support: '[]', updated_at: '2026-11-21T10:00:00+08:00', menstrual_h: '', disaster_h: '',
      full_attend: 0, work_days: '', wage_override: 0, dorm_override: '', meal_on: 0, custom_add_label: '', custom_add_amt: 0, custom_ded_label: '借支', custom_ded_amt: 100, holiday_h: '', custom_add_more: '[]', hours_manual: '2' },
  ];
  const OLDF = FW.map((r) => Object.assign({}, r, { hours: 100, personal_h: 0, sick_h: 0, annual_h: 0, deduct_days: 0, menstrual_h: 0, disaster_h: 0, work_days: 10, holiday_h: 0, hours_manual: '1' }));
  const mF = mkWorld(NEW_SRC, { input: FW }), mO = mkWorld(NEW_SRC, { input: OLDF }), mN = mkWorld(NEW_SRC);
  const ann = (m) => post(m, { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }).annual.E1;
  const aF = ann(mF), aO = ann(mO), aN = ann(mN);
  eq([aF.used_h, aN.used_h], [aN.used_h, aN.used_h], 'C5 逐欄手填列沒填特休：E1 特休已用＝沒有工時列時（含 leave 分頁 11/18 的 8H）');
  ok(aN.used_h >= 8 && aO.used_h === aN.used_h - 8, 'C5 對照：舊格式列（特休 0）蓋掉 11/18 那 8H（改版前就是這樣；舊列照舊）', [aO.used_h, aN.used_h]);
  const sick = (m) => { const r = post(m, { action: 'payroll_leave_options', ym: '2026-11', store: 'SSLGF' }); return JSON.stringify(((r.quotas || {}).E2 || {}).sick || null); };
  eq(sick(mF), sick(mN), '逐欄手填列沒填病假：E2 病假已用＝沒有工時列時（含 leave 分頁 11/12 的 8H）');
  ok(sick(mO) !== sick(mN), '對照：舊格式列（病假 0）時 E2 病假已用不含 11/12（改版前就是這樣）', [sick(mO), sick(mN)]);
  // 12 月的「本月之前已用」（payLeaveUsedBefore）讀 11 月工時列：直接看函式結果
  const usedBefore = (m) => { m.run(RESET); return m.run('JSON.stringify((payLeaveUsedBefore("2026-12", "SSLGF", payLeaveTypes("SSLGF"), payConfig("SSLGF"), payRead("master").filter(function (e) { return e.store === "SSLGF"; }))||{}).E2||null)'); };
  const ubF = usedBefore(mkWorld(NEW_SRC, { input: FW })), ubN = usedBefore(mkWorld(NEW_SRC)), ubO = usedBefore(mkWorld(NEW_SRC, { input: OLDF }));
  eq(ubF, ubN, '12 月的「本月之前已用」（讀 11 月工時列）：逐欄手填列＝沒有工時列時');
  ok(ubO !== ubN, '對照：舊格式列（病假 0）時 12 月的「本月之前已用」不含 11/12 病假（改版前就是這樣）', [ubO, ubN]);
  // 同一列有填事假、沒填病假：事假由手動作主，病假仍照 leave 分頁（只略過有手填的那一種）
  const FW3 = [Object.assign({}, FW[1], { personal_h: 4 })];
  const mF3 = mkWorld(NEW_SRC, { input: FW3 });
  eq(sick(mF3), sick(mN), '逐欄手填列只填事假 4：病假已用仍＝沒有工時列時（只略過有手填的事假）');
  eq(usedBefore(mkWorld(NEW_SRC, { input: FW3 })) === ubN, false, '對照：只填事假時 12 月「本月之前已用」事假多了手填的 4H（跟沒有工時列不同，表示事假有算手填）');
  // 手填病假的逐欄手填列：照手填（跟舊格式一樣由手動作主）
  const FW2 = [Object.assign({}, FW[1], { sick_h: 16 })];
  const s2 = JSON.parse(sick(mkWorld(NEW_SRC, { input: FW2 })) || 'null');
  ok(s2 && Math.abs((s2.used_h != null ? s2.used_h : s2.used_days * 8) - 16) < 0.01, '逐欄手填列有填病假 16：病假已用＝16（手填作主、11/12 的 leave 列不重複算）', s2);
}

console.log('\n── 小計：相符 ' + pass + '、不符 ' + fail + ' ──');
process.exit(fail ? 1 : 0);
