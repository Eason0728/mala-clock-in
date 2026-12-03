/**
 * 補休帳納入支援店帳號（comp-xstore）× 分段計時（PAY_TIMING）：沒有支援帳號的店，連「看得到的計數」都不可以變（2026-12-01 外部審查第三輪）。
 *
 * 不可降的標準：對照表沒有算給這家的列（或整張空的）時，PAY_TIMING＝resp 的四支被計時動作（payroll_month／calc／finalize／input_set）
 * 回應逐位元組相同——含 _timing 的 cnt（stores_other 等）、io 的鍵集合與 n／rows（只拿掉毫秒）、seg 的鍵集合；
 * 所有試算表格子相同；開試算表（openById）與找分頁（getSheetByName）的次數與順序相同。
 * 補休明細那支（payroll_leave_options，沒有計時）：回應與格子相同；開表／找分頁只多「讀一次對照表 payroll_xmap」（要知道這家有沒有支援帳號，免不了），
 * 打卡表一張都不多開。
 * 基準＝分段計時版 6c3a8bb（服務中預期 514dcc46e579）。假 Apps Script＝tests/helpers/gs-sandbox.js。全部虛構資料。
 */
'use strict';
const path = require('path'), cp = require('child_process'), vm = require('vm');
const H = require('./helpers/gs-sandbox');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); }
};
const BASE = process.env.COMP_XSTORE_TIMING_BASE || '6c3a8bb';
const BASE_SRC = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
const NEW_SRC = require('./helpers/strip-job-allow')(require('./helpers/strip-no-trip-meal')(H.R('apps-script/Payroll.gs')));   // 2026-12-02：拿掉職務加給再跟基準比（職務加給由 job-allow.test.js 守）
const HAS_TM = /function payTmWrap_\(/.test(BASE_SRC);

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
  own.leave.push(['2026-11-12', NAMES[1], '補休', 2]);
  [[0, 'H1'], [2, 'H3']].forEach(([i, hid]) => {
    hq.roster.push({ emp_id: hid, name: NAMES[i], key: 'K' + hid, active: 'TRUE' });
    ['2026-10-18', '2026-11-08', '2026-11-22'].forEach((d) => hq.approved.push(apRow(d, hid, NAMES[i], 5)));
  });
  hq.roster.push({ emp_id: 'H9', name: '趙測九', key: 'KH9', active: 'TRUE' });
  return { own, hq };
}
const MASTER = NAMES.map((name, i) => ({ emp_id: 'E' + (i + 1), name, store: 'SSLGF', is_full_time: i === 3 ? 'false' : 'true',
  base: i === 3 ? 0 : 33000 + i * 1000, skill_allow: 1000, night_allow: 0, mgr_allow: 0, attend_cap: i === 3 ? 0 : 2000, ot_rate: 0,
  wage: i === 3 ? 200 : 0, labor_ins: 700, health_ins: 500, group_ins: 0, pension: 0, dormitory: 0,
  hire_date: '2023-02-01', leave_date: '', meal_allow: 0, active: 'true' })).concat([
  // 審查第三輪重現：另一家計薪店（SSLHQ，打卡在支援店那份表）的在職正職，只有 2 小時審核中補休；請求時本店（SSLGF，LOCAL）那份表還沒開過
  { emp_id: 'H9', name: '趙測九', store: 'SSLHQ', is_full_time: 'true', base: 33000, skill_allow: 0, night_allow: 0, mgr_allow: 0, attend_cap: 0, ot_rate: 0, wage: 0,
    labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, dormitory: 0, hire_date: '2023-02-01', leave_date: '', meal_allow: 0, active: 'true' }]);
const STORES = [
  { code: 'SSLGF', name: '測試本店', clock_ss_id: '', active: 'true', sort: 1, support_group: 'sxl' },
  { code: 'SSLHQ', name: '測試支援店', clock_ss_id: 'PEER_HQ', active: 'true', sort: 2, support_group: 'sxl' },
];
const XROW = (no, pay, acct, id) => ({ emp_no: String(no), pay_store: pay, acct_store: acct, emp_id: id, state: 'confirmed', not_support: 'false', synced_at: '2026-11-05T09:00:00+08:00' });
const HOLIDAY = [{ ym: '2026-10', store: '', red_days: 11, dates: '2026-10-09, 2026-10-26', note: '測試' }, { ym: '2026-11', store: '', red_days: 9, dates: '', note: '測試' }];

function mkWorld(src, xmap) {
  const ck = clockData();
  const m = H.make({ now: H.T('2026-11-29T10:00:00'), self: ck.own, peers: { PEER_HQ: ck.hq }, props: { PAY_TIMING: HAS_TM ? 'resp' : '' } });
  m.sb.console = { log: () => {}, warn: () => {}, error: () => {}, info: () => {} };
  vm.runInContext(src, m.sb, { filename: 'apps-script/Payroll.gs' });
  const meta = JSON.parse(m.run('JSON.stringify({ n: PAY_SHEET_NAME, s: PAY_SHEETS })'));
  const DB = { master: MASTER, store: STORES, holiday: HOLIDAY };
  if (xmap) DB.xmap = xmap;   // xmap＝null：連分頁都沒有
  Object.keys(DB).forEach((kind) => {
    const sh = m.self.insertSheet(meta.n[kind]), cols = meta.s[kind];
    sh.values.push(cols.slice());
    DB[kind].forEach((r) => sh.values.push(cols.map((c) => (r[c] === undefined ? '' : r[c]))));
  });
  if (!m.peers.PEER_HQ.getSheetByName('requests')) m.peers.PEER_HQ.insertSheet('requests').values.push(['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'hours', 'status']);
  // 開表／找分頁紀錄
  const LOG = m.LOG = [];
  const oo = m.sb.SpreadsheetApp.openById;
  m.sb.SpreadsheetApp = Object.assign({}, m.sb.SpreadsheetApp, { openById: (id) => { LOG.push('open:' + id); return oo(id); } });
  [['SELF', m.self]].concat(Object.keys(m.peers).map((k) => [k, m.peers[k]])).forEach(([id, bk]) => {
    const g = bk.getSheetByName;
    bk.getSheetByName = (nm) => { LOG.push('sheet:' + id + ':' + nm); return g(nm); };
  });
  return m;
}
const RESET = 'PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {}; EMPID_TEXT_DONE_ = {}; REQ_PEER_MEMO_ = {}; LIFF_STEPS_ = null; PAY_SELF_SS_ = null;';
/* 疊在本 PR 上面的雙讀比對 PR（2026-12-01）有兩個預期差異，這裡先拿掉再比（各自另有測試）：
   G1＝_timing.io 多 rso.<分頁> 鍵；G2＝同一請求只開一次本系統試算表（open:SELF、io open.self 的次數變少）。工作樹沒有那些改動時兩者都不動。 */
const STACKED = /function paySelfSS_\(/.test(NEW_SRC);
const dropSelfOpen = (log) => (STACKED ? log.filter((x) => x !== 'open:SELF') : log);
function snap(m) {
  const one = (bk) => { const o = {}; Object.keys(bk.sh).sort().forEach((k) => { o[k] = bk.sh[k].values; }); return o; };
  const out = { SELF: one(m.self) };
  Object.keys(m.peers).sort().forEach((id) => { out[id] = one(m.peers[id]); });
  return JSON.stringify(out);
}
/** _timing 拿掉毫秒：seg 只留鍵集合、io 留 {n, rows}、cnt 原樣、ms 拿掉 */
function norm(text) {
  let j; try { j = JSON.parse(text); } catch (e) { return text; }
  if (j && j._timing) {
    const t = j._timing, io = {};
    Object.keys(t.io || {}).sort().forEach((k) => { if (STACKED && (/^rso\./.test(k) || k === 'open.self')) return; io[k] = { n: t.io[k].n, rows: t.io[k].rows }; });
    j._timing = { v: t.v, action: t.action, res: t.res, seg: Object.keys(t.seg || {}).sort(), io: io, cnt: t.cnt };
  }
  return JSON.stringify(j);
}
const K = 'ADM';
const STEPS = [
  ['10 月開頁', { action: 'payroll_month', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月重算', { action: 'payroll_calc', ym: '2026-10', store: 'SSLGF', inputs: {} }],
  ['10 月鎖定', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: true, operator: '會計' }],
  ['10 月解鎖', { action: 'payroll_finalize', ym: '2026-10', store: 'SSLGF', lock: false, reason: '測試', operator: '會計' }],
  ['11 月開頁', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['11 月存工時', { action: 'payroll_input_set', ym: '2026-11', store: 'SSLGF', inputs: { E4: { hours: 80, extra_ot: 0, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0, support: [], work_days: 18, holiday_h: 0 } } }],
  ['11 月重算', { action: 'payroll_calc', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['@2026-12-01T10:00:00', null],
  ['12/1 開 11 月', { action: 'payroll_month', ym: '2026-11', store: 'SSLGF', inputs: {} }],
  ['12/1 鎖定 11 月（含補休帳檢查）', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLGF', lock: true, operator: '會計' }],
  ['補休明細（假別額度＋補休帳）', { action: 'payroll_leave_options', ym: '2026-11', store: 'SSLGF' }],
  ['補休檢查（唯讀）', { action: 'payroll_comp_check', ym: '2026-11' }],
  ['12/1 鎖定 11 月（另一家 SSLHQ：本店那份表沒開過）', { action: 'payroll_finalize', ym: '2026-11', store: 'SSLHQ', lock: true, operator: '會計' }],
  ['補休明細（另一家 SSLHQ）', { action: 'payroll_leave_options', ym: '2026-11', store: 'SSLHQ' }],
];
const UNTIMED = ['payroll_leave_options', 'payroll_comp_check'];
function run(m) {
  const out = [];
  STEPS.forEach(([label, body]) => {
    if (label[0] === '@') { m.setNow(label.slice(1)); return; }
    m.run(RESET);
    const n0 = m.LOG.length;
    const text = m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ admin_key: K }, body)) } }).text;
    out.push({ label, action: body.action, text: norm(text), raw: text, snap: snap(m), log: dropSelfOpen(m.LOG.slice(n0)) });
  });
  return out;
}
const VARIANTS = [
  ['對照表分頁沒有任何列', []],
  ['對照表只有算給別家的列（SSLHQ）', [XROW(1, 'SSLHQ', 'SSLHQ', 'H1'), XROW(1, 'SSLHQ', 'SSLGF', 'E1')]],
  ['對照表有算給這家的列、但都是本店帳號（沒有支援帳號）', [XROW(1, 'SSLGF', 'SSLGF', 'E1'), XROW(3, 'SSLGF', 'SSLGF', 'E3')]],
];
VARIANTS.forEach(([nm, xm]) => {
  const A = run(mkWorld(BASE_SRC, xm)), B = run(mkWorld(NEW_SRC, xm));
  const okRes = A.map((x) => { try { return JSON.parse(x.raw).ok !== undefined; } catch (e) { return false; } });
  eq(okRes.every(Boolean), true, nm + '：基準每一步都有回應（有真的跑到）');
  const timed = A.map((x, i) => [x, B[i]]).filter(([a]) => UNTIMED.indexOf(a.action) < 0);
  eq(timed.filter(([a, b]) => a.text !== b.text).map(([a]) => a.label), [], nm + '：四支被計時動作的回應（含 _timing 的 cnt、io 鍵與 n／rows、seg 鍵）跟基準相同');
  eq(timed.filter(([a, b]) => a.snap !== b.snap).map(([a]) => a.label), [], nm + '：四支動作後所有試算表格子跟基準相同');
  const xtra = (a, b) => { const bl = b.log.slice(), out = []; a.log.forEach((x) => { const i = bl.indexOf(x); if (i >= 0) bl.splice(i, 1); else out.push('少了 ' + x); }); return out.concat(bl).sort().join(' '); };
  const inOrder = (a, b) => JSON.stringify(b.log.filter((x) => x !== 'sheet:SELF:payroll_xmap')) === JSON.stringify(a.log) ||
    JSON.stringify(b.log.slice(0, a.log.length)) === JSON.stringify(a.log);   // 拿掉那一次讀對照表後順序相同（或對照表那次接在最後）
  eq(timed.map(([a, b]) => xtra(a, b)).filter((x) => x && x !== (STACKED ? 'sheet:SELF:payroll_xmap' : 'open:SELF sheet:SELF:payroll_xmap')), [], nm + '：四支動作的開表、找分頁跟基準相同；最多只多「開本系統表讀 payroll_xmap」一次（同一請求沒讀過對照表時，打卡表一張都不多開）');
  eq(timed.filter(([a, b]) => !inOrder(a, b)).map(([a]) => a.label), [], nm + '：四支動作其餘開表、找分頁的順序跟基準相同');
  if (HAS_TM) eq(timed.filter(([a]) => /_timing/.test(a.raw)).length >= 8, true, nm + '：基準真的有帶 _timing（比對不是空轉）');
  const un = A.map((x, i) => [x, B[i]]).filter(([a]) => UNTIMED.indexOf(a.action) >= 0);
  eq(un.filter(([a, b]) => a.text !== b.text || a.snap !== b.snap).map(([a]) => a.label), [], nm + '：補休明細、補休檢查的回應與格子跟基準相同');
  const extra = un.map(([a, b]) => {   // 多出來的開表／找分頁（新版扣掉基準，照順序）
    const bl = b.log.slice(), out = [];
    a.log.forEach((x) => { const i = bl.indexOf(x); if (i >= 0) bl.splice(i, 1); else out.push('少了 ' + x); });
    return a.label + '：' + out.concat(bl).sort().join(' ');
  });
  const OX = STACKED ? 'sheet:SELF:payroll_xmap' : 'open:SELF sheet:SELF:payroll_xmap';
  eq(extra, ['補休明細（假別額度＋補休帳）：' + OX, '補休檢查（唯讀）：' + OX, '補休明細（另一家 SSLHQ）：' + OX],
    nm + '：補休明細、補休檢查只多「開本系統表讀 payroll_xmap」一次，打卡表一張都不多開');
});

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
