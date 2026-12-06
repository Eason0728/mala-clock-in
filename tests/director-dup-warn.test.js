/**
 * 總監名單上的人因「同計薪單位主檔工號重複」不被認成總監 → 提醒會計（2026-12-02 主管「都照推薦」）
 *  字句：「主檔工號重複，這位不當總監處理：○○○」（多位用「、」分隔），灰字一行，只在真的有這種人時出現。
 *  ①payDirMatch_：工號重複 → warn 多一筆 kind:'dup_id'；其他情形（含沒重複、名單空）warn、byKey、row 跟改版前逐位元組相同
 *  ②payroll_month dir_warn：有這種人才帶；名單空／沒重複／已鎖定月份跟改版前（3d357ce）逐位元組相同；金額、鎖月判斷不動
 *  ③畫面 dirWarnRows：字句原文、姓名經過 esc()、多位合併一行、沒有就不多一行、舊的 none／dup 提醒字不變
 * 全部虛構門市與同仁；期望值手寫。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process'), crypto = require('crypto');
const { load, ftEmp, ptEmp } = require('./helpers/payroll-vm');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + g + '\n   規則要 ' + w); }
};
const J = (x) => JSON.parse(JSON.stringify(x));
const KEY = 'test-admin-key';
const AS = path.join(__dirname, '..', 'apps-script');
const NEWP = require('./helpers/strip-sched-free')(fs.readFileSync(path.join(AS, 'Payroll.gs'), 'utf8'));   // 鎖月班表查不到放行零資料的人（2026-12-06，tests/sched-free-lock.test.js 守）先換回：這支只守 dir_warn
const SP = fs.readFileSync(path.join(AS, 'SchedPub.gs'), 'utf8');

// 改版前的基準：固定 commit 3d357ce（2026-12-03 gf@359 上線版的 origin/main，含 #278 #280 #282 #283 #285）。不用 origin/main（會跟著變）。
// 前版是 1651e50（668cdc8a5049，gf@358）、再前版 2252ebb（020ec1103146，PR 269）；換基準時只換這個基準，本包對 Payroll.gs 的改動仍只有 payDirMatch_ 的 +3 −3。
const BASE_COMMIT = '3d357ce', BASE_SHA1 = 'ded1743b941c';
function loadBase() {
  let src;
  try { src = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE_COMMIT + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { throw new Error('取不到比對基準 ' + BASE_COMMIT + ':apps-script/Payroll.gs（淺層複製？請 git fetch --unshallow；CI 要 fetch-depth: 0）：' + String(e.message).split('\n')[0]); }
  const sha = crypto.createHash('sha1').update(src).digest('hex');
  if (sha.slice(0, BASE_SHA1.length) !== BASE_SHA1) throw new Error('比對基準內容不對：sha1 ' + sha.slice(0, 12) + '，應為 ' + BASE_SHA1);
  return src;
}
const OLDP = loadBase();

/* ── 班表：T02＝11/29–12/26、T03＝12/27–2027/01/23。總監的格子＝第二包的規則：六 H、日 R、12/25 L國、其他 W（出差班 S3） ── */
const PERIODS = { T01: '2026-11-01', T02: '2026-11-29', T03: '2026-12-27' };
const addDays = (d, n) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10);
const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
const dirCell = (d) => d === '2026-12-25' ? { t: 'L', l: '國' } : dow(d) === 6 ? { t: 'H' } : dow(d) === 0 ? { t: 'R' } : { t: 'W', s: 'S3' };
function pubRows(code, people) {
  const out = {};
  Object.keys(PERIODS).forEach((p) => {
    out[code + '|' + p] = { rows: people.map((x) => ({ emp_id: x.id, name: x.name,
      cells: Array.from({ length: 28 }, (_, i) => { const d = addDays(PERIODS[p], i); return (x.marks || {})[d] || dirCell(d); }) })) };
  });
  return out;
}
const STORES = () => [
  { code: 'SSLGF', name: '小辛辣光復', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' },
  { code: 'HQ', name: '總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'MZTHQ', name: '墨竹亭總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'SSLHQ', name: '小辛辣總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'CF', name: '央廚', clock_ss_id: 'ck-cf', emp_prefix: '', active: 'true', support_group: '*' },
];
const AP = (date, emp_id, h) => ({ date, emp_id, name: '', periods: '09:00-' + (9 + h) + ':00', approved_hours: h, status_text: '', manager_name: '值班主管', entered_at: date + 'T23:00:00+08:00' });
const HOLROWS = () => [
  { ym: '2026-10', red_days: 10, note: '', dates: '2026-10-09', store: '' },
  { ym: '2026-11', red_days: 9, note: '', dates: '', store: '' },
  { ym: '2026-12', red_days: 9, note: '', dates: '2026-12-25', store: '' },
];
/* 名單（管理系統帶來的形狀）：甲、戊在 MZTHQ 主檔；丁＝撞號那位；己不在主檔；庚是廚藝總監（央廚主檔有同名）；辛在三個總部單位同名兩列 */
const DIRS = () => [
  { emp_no: 'DZY003', name: '總監甲', title: 'odir', unit: 'mzt-hq' },
  { emp_no: 'DZY058', name: '總監戊', title: 'hm', unit: 'dzy-hq' },
  { emp_no: 'DZY061', name: '總監丁', title: 'hm', unit: 'dzy-hq' },
  { emp_no: 'DZY001', name: '董事長己', title: 'chair', unit: 'dzy-hq' },
  { emp_no: 'DZY090', name: '廚藝庚', title: 'rdd', unit: 'ck' },
  { emp_no: 'DZY091', name: '總監辛', title: 'odir', unit: 'mala-hq' },
];
const PROP = (rows) => JSON.stringify({ synced_at: '2026-12-01T10:00:00.000Z', rows });

/** MZTHQ 一個月：mk＝每人的覆寫（班表格子、核定、主檔欄位） */
function scene(over) {
  over = over || {};
  const master = over.master || [
    ftEmp({ emp_id: 'D01', name: '總監甲', store: 'MZTHQ', base: 60000 }),               // 總監，0 小時
    ftEmp({ emp_id: 'D02', name: '總監戊', store: 'MZTHQ', base: 55000 }),               // 總監，有核定時數
    ftEmp({ emp_id: 'HQ-13', name: '總監丁', store: 'MZTHQ', base: 52000 }),             // 撞號：HQ-13 同時是別人的總部打卡代號
    ftEmp({ emp_id: 'N01', name: '同仁乙', store: 'MZTHQ' }),                             // 不是總監：有排班沒來照列
    ptEmp({ emp_id: 'P01', name: '計時丙', store: 'MZTHQ' }),
    ftEmp({ emp_id: 'S01', name: '總監辛', store: 'MZTHQ' }), ftEmp({ emp_id: 'S02', name: '總監辛', store: 'SSLHQ', active: 'false' }),   // 同名兩列（一列停用）
    ftEmp({ emp_id: 'G01', name: '總監甲', store: 'SSLGF' }),                             // 跨店同名：光復也有一位「總監甲」
    ftEmp({ emp_id: 'C01', name: '廚藝庚', store: 'CF' }),
  ];
  const pubPeople = over.pubPeople || [
    { id: 'D01', name: '總監甲' }, { id: 'D02', name: '總監戊' }, { id: 'N01', name: '同仁乙' }, { id: 'S01', name: '總監辛' },
    { id: 'HQ-13', name: '別人', marks: { '2026-12-05': { t: 'W', s: 'S1' } } },          // 別人的列（姓名不同）：照引擎規則不會被拿去算總監丁
    { id: 'P01', name: '計時丙' },
  ];
  const appr = over.approved || [
    AP('2026-12-01', 'D02', 8), AP('2026-12-02', 'D02', 8),
    AP('2026-12-05', 'HQ-13', 8),                                                        // 撞號：別人在週六的核定落在 HQ-13
    AP('2026-12-01', 'N01', 8), AP('2026-12-03', 'P01', 6),
  ];
  const clock = { MZTHQ: { roster: over.roster || [], events: [], leave: over.leave || [], requests: [], approved: appr } };
  const data = { master, xmap: [], store: STORES(), holiday: HOLROWS(), config: [], run: [], item: [], input: [], bonus: [], audit: [],
    leave_type: [], leave_span: [], leave_event: [], cost_snapshot: [] };
  return { data, clock, pub: over.pub || pubRows('hq', pubPeople) };
}
function env(sc, opt) {
  opt = opt || {};
  const s = load({ data: J(sc.data), clock: J(sc.clock), today: opt.today || '2027-01-05', payrollSrc: (opt.src || NEWP) + '\n' + SP });
  s.__PUB = J(sc.pub || {}); s.__PROPS = Object.assign({}, opt.props || {}); s.__PSET = 0; s.__UNAPPR = J(opt.unappr || []);
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)};
    PropertiesService = { getScriptProperties: function () { return {
      getProperty: function (k) { return Object.prototype.hasOwnProperty.call(__PROPS, k) ? __PROPS[k] : null; },
      setProperty: function (k, v) { __PSET++; __PROPS[k] = String(v); } }; } };
    schedPubLoad_ = function () { return JSON.parse(JSON.stringify(__PUB)); };
    ${opt.realSched ? '' : 'paySchedMissingAll_=function(){return [];};'}payUnapprovedAll_=function(){return __UNAPPR;};payCompNegatives=function(){return [];};payLeaveMismatch_=function(){return [];};`, s);
  s.__UNAPPR = J(opt.unappr || []);
  if (opt.nowIso) { s.__NOW = Date.parse(opt.nowIso); vm.runInContext('Date.now = function () { return __NOW; };', s); }   // 只有測名單寫入時才固定「現在」（未來時間防呆用）
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
  return s;
}
const calc = (s, ym, st) => s.post('handlePayrollCalc', { ym, store: st || 'MZTHQ' });
const lock = (s, ym, st) => s.post('handlePayrollFinalize', { ym, store: st || 'MZTHQ', lock: true, operator: '測試' });
const byId = (r, id) => (r.results || []).find((x) => x.emp_id === id) || null;
/** 拿掉本包會改的四個顯示欄位（ot_info 是物件或 JSON 字串都處理） */
const DISP = ['no_show', 'absent_alert', 'absent_streak', 'dir_exempt'];
function strip(x) {
  x = J(x);
  const fix = (r) => {
    if (!r || r.ot_info == null) return;
    if (typeof r.ot_info === 'string') { const o = JSON.parse(r.ot_info); DISP.forEach((k) => delete o[k]); r.ot_info = JSON.stringify(o); }
    else DISP.forEach((k) => delete r.ot_info[k]);
  };
  if (Array.isArray(x)) x.forEach(fix);
  else { delete x.dir_warn; (x.results || []).forEach(fix); if (x.run && x.run.results) x.run.results.forEach(fix); }
  return x;
}


console.log('══ ① payDirMatch_ ══');
const DUPM = () => {
  const m = scene().data.master.filter((x) => x.emp_id !== 'D01');   // 總監甲 D01 換成「停用列＋別人沿用同工號」
  return m.concat([ftEmp({ emp_id: 'D01', name: '總監甲', store: 'MZTHQ', active: 'false' }), ptEmp({ emp_id: 'D01', name: '計時乙', store: 'MZTHQ' })]);
};
{
  const s = env(scene());
  const M = (rows, master) => J(s.call('payDirMatch_', rows, master));
  const m = M(DIRS(), DUPM());
  eq(m.byKey['MZTHQ|D01'], undefined, '工號 D01 在 MZTHQ 有兩列 → 不認（跟改版前一樣）');
  eq(m.warn.filter((w) => w.kind === 'dup_id'), [{ name: '總監甲', kind: 'dup_id', n: 2 }], '多一筆提醒：總監甲 kind=dup_id、n＝主檔列數 2');
  eq(m.warn.filter((w) => w.kind !== 'dup_id'), [{ name: '董事長己', kind: 'none', n: 0 }, { name: '總監辛', kind: 'dup', n: 2 }], '其他提醒（己 none、辛 dup）不變');
  // 沒有重複：warn、byKey、row 跟基準版逐位元組相同
  const o = env(scene(), { src: OLDP });
  const sm = scene().data.master;
  eq(JSON.stringify(s.call('payDirMatch_', DIRS(), sm)) === JSON.stringify(o.call('payDirMatch_', DIRS(), sm)), true, '主檔沒有工號重複：payDirMatch_ 整個回傳跟改版前逐位元組相同');
  eq(JSON.stringify(s.call('payDirMatch_', [], DUPM())) === JSON.stringify(o.call('payDirMatch_', [], DUPM())) && JSON.stringify(s.call('payDirMatch_', null, DUPM())) === JSON.stringify(o.call('payDirMatch_', null, DUPM())), true, '名單空／null：回傳跟改版前相同（沒有任何 dup_id）');
  // 工號重複但名單上沒有這個人：不提醒
  eq(M([{ emp_no: 'Z', name: '總監戊', title: 'hm' }], DUPM()).warn, [], '名單上的人工號沒重複（只有別人的工號重複）→ 不提醒');
  // 名單兩位同名對到同一列：照 dup_dir，不再多一筆 dup_id
  const dd = M([{ emp_no: 'A', name: '總監甲', title: 'odir' }, { emp_no: 'B', name: '總監甲', title: 'hm' }], [ftEmp({ emp_id: 'D01', name: '總監甲', store: 'MZTHQ' }), ptEmp({ emp_id: 'D01', name: '計時乙', store: 'MZTHQ' })]);
  eq(dd.warn.map((w) => w.kind), ['dup_dir', 'dup_dir'], '同名兩位總監對到同一列、而且工號重複：只報 dup_dir，不重複報 dup_id');
  // 兩位名單上的總監各自工號重複
  const two = M([{ emp_no: 'A', name: '總監甲', title: 'odir' }, { emp_no: 'B', name: '總監戊', title: 'hm' }],
    [ftEmp({ emp_id: 'D01', name: '總監甲', store: 'MZTHQ' }), ptEmp({ emp_id: 'D01', name: '計時乙', store: 'MZTHQ' }), ftEmp({ emp_id: 'D02', name: '總監戊', store: 'SSLHQ' }), ptEmp({ emp_id: 'D02', name: '計時丁', store: 'SSLHQ' }), ptEmp({ emp_id: 'D02', name: '計時戊', store: 'SSLHQ' })]);
  eq(two.warn, [{ name: '總監甲', kind: 'dup_id', n: 2 }, { name: '總監戊', kind: 'dup_id', n: 3 }], '兩位各自工號重複：各一筆（n 各自的列數）');
}

console.log('\n══ ② payroll_month dir_warn ══');
const MON = (s) => s.post('handlePayrollMonth', { ym: '2026-12', store: 'MZTHQ' });
{
  const DIRP = { PAY_DIR_LIST: PROP(DIRS()) };
  const sc = scene({ master: DUPM() });
  const a = env(sc, { src: OLDP, props: DIRP }), b = env(sc, { props: DIRP });
  calc(a, '2026-12'); calc(b, '2026-12');
  const ma = MON(a), mb = MON(b);
  eq(ma.dir_warn, [{ name: '董事長己', kind: 'none', n: 0 }, { name: '總監辛', kind: 'dup', n: 2 }], '前提（改版前）：dir_warn 只有己、辛');
  eq(mb.dir_warn, [{ name: '董事長己', kind: 'none', n: 0 }, { name: '總監辛', kind: 'dup', n: 2 }, { name: '總監甲', kind: 'dup_id', n: 2 }], '本版：dir_warn 多一筆 總監甲 dup_id');
  const drop = (x) => { x = J(x); delete x.dir_warn; return x; };
  eq(JSON.stringify(drop(mb)) === JSON.stringify(drop(ma)), true, '拿掉 dir_warn 後 payroll_month 整份（金額、明細、其他提醒）逐位元組相同');
  eq(JSON.stringify(calc(b, '2026-12')) === JSON.stringify(calc(a, '2026-12')), true, 'payroll_calc 回應跟改版前逐位元組相同（金額不動）');
  const la = lock(a, '2026-12'), lb = lock(b, '2026-12');
  eq([lb.error, JSON.stringify(lb) === JSON.stringify(la)], [la.error, true], '鎖定回應跟改版前逐位元組相同（鎖月判斷不動）');
  eq('dir_warn' in MON(b), false, '已鎖定月份：不帶 dir_warn');
  // 名單上的人沒有重複工號、名單空：dir_warn 與改版前逐位元組相同
  for (const [nm, props, master] of [['名單沒同步過', {}, DUPM()], ['名單是空的', { PAY_DIR_LIST: PROP([]) }, DUPM()], ['主檔沒有工號重複', DIRP, scene().data.master]]) {
    const sc2 = scene({ master }), a2 = env(sc2, { src: OLDP, props }), b2 = env(sc2, { props });
    calc(a2, '2026-12'); calc(b2, '2026-12');
    eq(JSON.stringify(MON(b2)) === JSON.stringify(MON(a2)), true, nm + '：payroll_month 整份跟改版前逐位元組相同');
  }
  // 名單只有一位、他的工號重複：dir_warn 只有 dup_id 一筆
  const only = env(sc, { props: { PAY_DIR_LIST: PROP([{ emp_no: 'DZY003', name: '總監甲', title: 'odir', unit: 'mzt-hq' }]) } });
  calc(only, '2026-12');
  eq(MON(only).dir_warn, [{ name: '總監甲', kind: 'dup_id', n: 2 }], '只有他一位重複：dir_warn 只有一筆 dup_id（以前整份不帶）');
}

console.log('\n══ ③ 畫面（payroll.html）══');
{
  const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
  const grab = (name) => { const i = H.indexOf('function ' + name + '('); if (i < 0) throw new Error('找不到 ' + name); let d = 0, j = H.indexOf('{', i); for (; j < H.length; j++) { if (H[j] === '{') d++; else if (H[j] === '}' && --d === 0) break; } return H.slice(i, j + 1); };
  const ctx = { esc: (x) => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;') };
  vm.createContext(ctx); vm.runInContext(grab('dirWarnRows'), ctx);
  eq(ctx.dirWarnRows([{ name: '總監甲', kind: 'dup_id', n: 2 }]), ['<li style="color:var(--muted)">主檔工號重複，這位不當總監處理：總監甲</li>'], '一位：灰字一行，字句原文「主檔工號重複，這位不當總監處理：總監甲」');
  eq(ctx.dirWarnRows([{ name: '總監甲', kind: 'dup_id', n: 2 }, { name: '董事長乙', kind: 'dup_id', n: 3 }]), ['<li style="color:var(--muted)">主檔工號重複，這位不當總監處理：總監甲、董事長乙</li>'], '多位：合併一行、用「、」分隔');
  eq(ctx.dirWarnRows([{ name: '<img src=x onerror=1>&', kind: 'dup_id', n: 2 }]), ['<li style="color:var(--muted)">主檔工號重複，這位不當總監處理：&lt;img src=x onerror=1&gt;&amp;</li>'], '姓名經過 esc()');
  const w = ctx.dirWarnRows([{ name: '董事長己', kind: 'none', n: 0 }, { name: '總監辛', kind: 'dup', n: 2 }, { name: '總監甲', kind: 'dup_id', n: 2 }, { name: '總 監丙', kind: 'loose', n: 0 }]);
  eq([w.length, w.filter((x) => x.indexOf('主檔工號重複') >= 0).length], [4, 1], '跟其他提醒並存：各自一行、工號重複只有一行');
  eq(ctx.dirWarnRows([{ name: '董事長己', kind: 'none', n: 0 }, { name: '總監辛', kind: 'dup', n: 2 }, { name: '總 監丙', kind: 'loose', n: 0 }, { name: '總監<b>', kind: 'dup_dir', n: 2 }]).filter((x) => x.indexOf('主檔工號重複') >= 0), [], '沒有 dup_id → 不多一行');
  eq(ctx.dirWarnRows([]), [], '沒有提醒 → 不多一行');
  const G = fs.readFileSync(path.join(__dirname, '..', 'payroll-guide.html'), 'utf8');
  eq(G.indexOf('主檔工號重複，這位不當總監處理') > 0, true, 'payroll-guide.html 有對應說明');
}
console.log(`\n結果：${pass} 過、${fail} 失敗`);
process.exit(fail ? 1 : 0);
