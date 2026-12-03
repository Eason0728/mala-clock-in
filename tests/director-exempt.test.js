/**
 * 總監免打卡（2026-12-01 總監排班第一包；主管「甲，只顯示」）
 *  ①純函式：payDirMatch_（同名、停用、不在主檔、廚藝總監、跨店、姓名空白／全半形）、payDirSave_、payDirList_、payDirApply_
 *  ②名單沒有／讀不到／空的：payroll_month／calc／get／鎖定／解鎖、打卡對照寫入與讀取，跟改版前（c551f67）逐位元組相同
 *  ③認出總監：六種情境（正職、計時、有加班、有請假、例假出勤、國定假日出勤）＋編號撞號，金額與明細跟改版前完全相同，只差顯示欄位
 *  ④打卡對照寫入帶名單：存、不帶不動、負責範圍、舊快照、廚藝總監
 *  ⑤畫面（payroll.html）：免打卡、匯出、提醒、背景同步帶名單
 * 全部虛構門市與同仁（測試甲～庚）；期望值手寫。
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
const NEWP = require('./helpers/strip-job-allow')(require('./helpers/strip-master-autosync')(require('./helpers/strip-no-trip-meal')(require('./helpers/strip-hq-mirror-req')(fs.readFileSync(path.join(AS, 'Payroll.gs'), 'utf8')))));   // 2026-12-02：拿掉職務加給再跟基準比（職務加給由 job-allow.test.js 守）   // 也拿掉同仁名單自動同步（由 master-autosync.test.js 守）
const SP = fs.readFileSync(path.join(AS, 'SchedPub.gs'), 'utf8');

// 改版前的基準：固定 commit。不用 origin/main（會跟著變）。
// 2026-12-02 換基準：6d760db（15b2e54b29ac，本包開工時）→ c551f67（7e6353d0af2a＝#270 不足時數抵假顯示上線版 gf@351，PR 269 merge origin/main 後的服務中版本）。
const BASE_COMMIT = 'c551f67afb86355b043899acabbc2655c0b75e51', BASE_SHA1 = '7e6353d0af2a';
function loadBase() {
  let src;
  try { src = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE_COMMIT + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { throw new Error('取不到比對基準 ' + BASE_COMMIT.slice(0, 7) + ':apps-script/Payroll.gs（淺層複製？請 git fetch --unshallow；CI 要 fetch-depth: 0）：' + String(e.message).split('\n')[0]); }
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

console.log('══ ① 純函式 ══');
{
  const s = env(scene());
  const M = (rows, master) => J(s.call('payDirMatch_', rows, master || scene().data.master));
  const m = M(DIRS());
  eq(m.byKey, { 'MZTHQ|D01': 'DZY003', 'MZTHQ|D02': 'DZY058', 'MZTHQ|HQ-13': 'DZY061' }, '認出：甲、戊、丁（各自在三個總部單位只有一列同名）；用「計薪單位|主檔工號」當鍵');
  eq(m.warn, [{ name: '董事長己', kind: 'none', n: 0 }, { name: '總監辛', kind: 'dup', n: 2 }], '對不到唯一一位：己不在主檔（none）、辛同名兩列（dup，停用那列也算）；廚藝庚不列（不是這個功能的對象）');
  eq(M(DIRS(), [ftEmp({ emp_id: 'C01', name: '廚藝庚', store: 'HQ' })]).byKey, {}, '廚藝總監：就算總部主檔有同名的人也不認（職稱 rdd 一律排除）');
  eq(M([{ emp_no: 'DZY003', name: '總監甲', title: 'odir' }], [ftEmp({ emp_id: 'G01', name: '總監甲', store: 'SSLGF' })]).byKey, {}, '跨店：只看三個總部計薪單位，光復同名的人不會被認成總監');
  eq(M([{ emp_no: 'DZY061', name: '總監丁', title: 'hm' }], [ftEmp({ emp_id: 'HQ-14', name: '總監丁', store: 'HQ', active: 'false' })]).byKey, { 'HQ|HQ-14': 'DZY061' }, '停用的總監：照樣認（只影響顯示；主檔停用的人本來就不在薪資名單）');
  eq(M([{ emp_no: 'X', name: '  總監甲 ', title: 'odir' }], [ftEmp({ emp_id: 'D01', name: '總監甲 ', store: 'MZTHQ' })]).byKey, { 'MZTHQ|D01': 'X' }, '姓名前後空白：去掉後對得到（跟請假只有姓名時 payLeavePicker_ 同一個比法）');
  const lz = M([{ emp_no: 'X', name: '總 監甲', title: 'odir' }, { emp_no: 'Y', name: '總監乙２', title: 'hm' }],
    [ftEmp({ emp_id: 'D01', name: '總監甲', store: 'MZTHQ' }), ftEmp({ emp_id: 'D09', name: '總監乙2', store: 'HQ' })]);
  eq([lz.byKey, lz.warn], [{}, [{ name: '總 監甲', kind: 'loose', n: 0 }, { name: '總監乙２', kind: 'loose', n: 0 }]], '中間空白、全形數字：不認（計薪只去頭尾空白），提醒「寫法不同」');
  const dd = M([{ emp_no: 'A', name: '總監甲', title: 'odir' }, { emp_no: 'B', name: '總監甲', title: 'hm' }], [ftEmp({ emp_id: 'D01', name: '總監甲', store: 'MZTHQ' })]);
  eq([dd.byKey, dd.warn], [{}, [{ name: '總監甲', kind: 'dup_dir', n: 2 }, { name: '總監甲', kind: 'dup_dir', n: 2 }]], '名單裡兩位同名對到同一列：都不認');
  eq([M([]).byKey, M(null).byKey, M([null, {}, { name: '' }]).byKey], [{}, {}, {}], '空名單、null、壞列 → 什麼都不認、不報錯');
  // payDirList_
  const L = (props) => { const t = env(scene(), { props }); return J(t.call('payDirList_')); };
  eq([L({}), L({ PAY_DIR_LIST: '' }), L({ PAY_DIR_LIST: '{壞' }), L({ PAY_DIR_LIST: '{"rows":"x"}' }), L({ PAY_DIR_LIST: 'null' }), L({ PAY_DIR_LIST: '{"rows":[]}' })],
    [null, null, null, null, null, []], '讀名單：沒同步過、空字串、壞 JSON、rows 不是陣列 → null；空陣列照回');
  // payDirApply_
  const FT = { emp_no: 'X', ft: true, active: true };
  const A = (r, h) => { const o = J(r); s.call('payDirApply_', o, h === undefined ? FT : h); return o; };
  eq(A({ is_full_time: true, total_hours: 0, support_hours: 0, ot_info: { ot_h: 0, no_show: ['2026-12-01'], absent_alert: true, absent_streak: 5 } }).ot_info,
    { ot_h: 0, no_show: [], absent_alert: false, absent_streak: 0, dir_exempt: true }, '正職、0 小時 → 不列有排班沒來、標免打卡');
  eq(A({ is_full_time: true, total_hours: 16, support_hours: 0, ot_info: { ot_h: 0, no_show: ['2026-12-03'], absent_alert: false, absent_streak: 1 } }).ot_info,
    { ot_h: 0, no_show: [], absent_alert: false, absent_streak: 0 }, '正職、有 16 小時 → 不列有排班沒來，但「超時／不足」照實顯示（不標免打卡）');
  eq(A({ is_full_time: true, total_hours: 0, support_hours: 4, ot_info: { ot_h: 0, no_show: [] } }).ot_info.dir_exempt, undefined, '本店 0 小時但有支援時數 → 不標免打卡');
  eq([A({ is_full_time: false, total_hours: 0, support_hours: 0, ot_info: { ot_h: 0, no_show: ['2026-12-01'], absent_alert: true } }, { emp_no: 'X', ft: false, active: true }).ot_info,
      A({ is_full_time: false, total_hours: 0, ot_info: { ot_h: 0, no_show: ['2026-12-01'] } }).ot_info,
      A({ is_full_time: true, total_hours: 0, ot_info: { ot_h: 0, no_show: ['2026-12-01'] } }, null).ot_info],
    [{ ot_h: 0, no_show: ['2026-12-01'], absent_alert: true }, { ot_h: 0, no_show: ['2026-12-01'] }, { ot_h: 0, no_show: ['2026-12-01'] }], '計時（主檔列是計時、或結果列是計時）、沒認出（沒有主檔列）→ 完全不動（Codex 殘餘 a：計時照舊）');
  eq([A({ is_full_time: true, total_hours: 0 }).ot_info, A({ is_full_time: true, total_hours: 0, ot_info: { xsup: [] } }).ot_info], [undefined, { xsup: [] }], '沒有逐日資料（沒有 ot_info／只有請款 xsup）→ 不動');
}

console.log('\n══ ② 名單沒有／讀不到／空的：跟 c551f67 逐位元組相同 ══');
eq(OLDP !== NEWP, true, '基準與本版確實不同（比對有意義）');
{
  /* 疊在上面的「薪資頁加速第一包」（perf/pay-read-batch-shadow；看得到 paySelfSS_）有自己的改動清點（tests/pay-read-batch-shadow.test.js 六）；
     工作樹有那包時，這一項改拿那包合併前主線的固定 commit（tests/helpers/bshadow-base.js，DIRX_INV_REF 可覆蓋）同樣拿掉職務加給後清點；沒有那包＝照舊比工作樹。 */
  const NEWP_INV = /function paySelfSS_\(/.test(NEWP) ? require('./helpers/strip-job-allow')(require('./helpers/strip-master-autosync')(require('./helpers/strip-no-trip-meal')(require('./helpers/strip-hq-mirror-req')(require('./helpers/bshadow-base').src(process.env.DIRX_INV_REF))))) : NEWP;   // 2026-12-03 換基準 afb860c：跟 NEWP 同一串 strip（主線 #278／#280／#283 加的）
  const DX = require('./helpers/dir-exempt-strip')(NEWP_INV);
  // 區段 sha1 釘在 tests/helpers/dir-exempt-strip.js 的 SECTION_SHA1；刻意改了 payDirList_～payDirWarnView_ 要重算：
  // node -e "console.log(require('./tests/helpers/dir-exempt-strip').sectionSha(require('fs').readFileSync('apps-script/Payroll.gs','utf8')))"
  eq(require('./helpers/dir-exempt-strip').sectionSha(NEWP), require('./helpers/dir-exempt-strip').SECTION_SHA1, '總監免打卡函式區段跟釘住的 sha1 相同（區段內改一行，清點測試就會紅）');
  eq([DX.missing, DX.src === OLDP], [[], true], `改動範圍：Payroll.gs 只加了 ${DX.n} 處（對照寫入一行、函式區段、重算一段、鎖月一行、開頁一行），全部拿掉後跟 c551f67 逐位元組相同`);
}
/** 目前有效名單是不是空的（沒有屬性、空陣列、壞掉、rows 不是陣列都算空） */
const effEmpty = (props) => { try { const o = JSON.parse((props || {}).PAY_DIR_LIST || 'null'); return !(o && Array.isArray(o.rows) && o.rows.length); } catch (e) { return true; } };
function sameAll(st, ym, props, label) {
  const sc = scene();
  const a = env(sc, { src: OLDP, props }), b = env(sc, { props });
  const steps = [
    ['payroll_month（沒草稿、自動試算）', (s) => s.post('handlePayrollMonth', { ym, store: st })],
    ['payroll_calc', (s) => calc(s, ym, st)],
    ['payroll_calc（試算 dry_run）', (s) => s.post('handlePayrollCalc', { ym, store: st, dry_run: true })],
    ['payroll_get', (s) => s.post('handlePayrollGet', { ym })],
    ['payroll_month（草稿）', (s) => s.post('handlePayrollMonth', { ym, store: st })],
    ['鎖定', (s) => lock(s, ym, st)],
    ['payroll_month（已鎖定）', (s) => s.post('handlePayrollMonth', { ym, store: st })],
    ['解鎖', (s) => s.post('handlePayrollFinalize', { ym, store: st, lock: false, reason: '測試', operator: '測試' })],
    ['打卡對照讀取', (s) => s.post('handlePayrollXmapGet', {})],
    ['打卡對照寫入（沒帶名單）', (s) => s.post('handlePayrollXmapSet', { rows: [{ emp_no: 'DZY003', pay_store: 'MZTHQ', acct_store: 'HQ', emp_id: 'HQ-30', state: 'confirmed' }], synced_at: '2026-12-01T10:00:00.000Z' })],
  ].concat(effEmpty(props) ? [   // 正常路徑：平台回 directors: []（有效名單是空的時候要零寫入，Codex 第一、二輪擋項）
    ['打卡對照寫入（帶空名單）', (s) => s.post('handlePayrollXmapSet', { rows: [{ emp_no: 'DZY003', pay_store: 'MZTHQ', acct_store: 'HQ', emp_id: 'HQ-31', state: 'confirmed' }], synced_at: '2026-12-01T11:00:00.000Z', directors: [] })],
  ] : []);
  const diff = [], info = [];
  for (const [nm, f] of steps) {
    const ra = f(a), rb = f(b);
    if (JSON.stringify(ra) !== JSON.stringify(rb)) diff.push(nm);
    if (nm === '鎖定') info.push(ra.ok ? '鎖成功' : ra.error);
    if (nm === 'payroll_calc') info.push((ra.results || []).length + ' 人');
  }
  const store = ['run', 'item', 'audit', 'cost_snapshot', 'xmap'].filter((k) => JSON.stringify(a.__DATA[k]) !== JSON.stringify(b.__DATA[k]));
  eq([diff, store, JSON.stringify(a.__COUNT) === JSON.stringify(b.__COUNT), b.__PSET, JSON.stringify(b.__PROPS) === JSON.stringify(props || {})], [[], [], true, 0, true],
    `${label}：${steps.length} 個回應、run／item／稽核／對照、讀取次數都跟 c551f67 逐字相同，屬性一次都沒寫（${info.join('、')}）`);
}
for (const st of ['MZTHQ', 'HQ', 'SSLHQ']) {
  sameAll(st, '2026-12', {}, `${st} 名單沒同步過`);
}
sameAll('MZTHQ', '2026-12', { PAY_DIR_LIST: '{壞掉' }, 'MZTHQ 名單壞掉（讀不到）');
sameAll('MZTHQ', '2026-12', { PAY_DIR_LIST: '{"synced_at":"x","rows":"不是陣列"}' }, 'MZTHQ 名單 rows 不是陣列');
sameAll('MZTHQ', '2026-12', { PAY_DIR_LIST: PROP([]) }, 'MZTHQ 名單是空的');
sameAll('SSLGF', '2026-12', { PAY_DIR_LIST: PROP(DIRS()) }, '光復（不是總部計薪單位）有名單、主檔有同名「總監甲」');
sameAll('MZTHQ', '2026-10', { PAY_DIR_LIST: PROP(DIRS()) }, 'MZTHQ 2026-10（還沒有逐日算法的月份）有名單');

console.log('\n══ ③ 認出總監：金額、明細跟 c551f67 完全相同，只差顯示 ══');
/** 同一份資料：基準（沒有這功能）vs 本版（有名單）各算一次；回 [基準, 本版] */
function pair(sc, st, ym) {
  const a = env(sc, { src: OLDP, props: { PAY_DIR_LIST: PROP(DIRS()) } }), b = env(sc, { props: { PAY_DIR_LIST: PROP(DIRS()) } });
  return { a, b, ra: calc(a, ym || '2026-12', st), rb: calc(b, ym || '2026-12', st) };
}
{
  const { a, b, ra, rb } = pair(scene(), 'MZTHQ');
  eq([ra.ok, rb.ok, (rb.results || []).map((x) => x.emp_id)], [true, true, ['D01', 'D02', 'HQ-13', 'N01', 'P01', 'S01']], '前提：兩邊都算成功、MZTHQ 6 人（光復、央廚、SSLHQ 停用那列不在這張）');
  const d1a = byId(ra, 'D01'), d1 = byId(rb, 'D01');
  eq([d1a.ot_info.no_show.length > 0, d1a.ot_info.absent_alert, d1a.surplus_hours], [true, true, -176], '前提（改版前）：總監甲班表 W 沒核定 → 有排班沒來、連續缺勤警示、超時／不足 −176（0 −（31−9）×8）');
  eq([d1.ot_info.no_show, d1.ot_info.absent_alert, d1.ot_info.absent_streak, d1.ot_info.dir_exempt, d1.surplus_hours], [[], false, 0, true, -176], '總監甲（正職、0 小時）：不列有排班沒來、標免打卡；surplus_hours 數值照舊 −176');
  const d2 = byId(rb, 'D02');
  eq([d2.total_hours, d2.ot_info.no_show, d2.ot_info.dir_exempt, d2.surplus_hours], [16, [], undefined, -160], '總監戊（有 16 小時）：不列有排班沒來、不標免打卡，超時／不足照實 −160');
  const n1a = byId(ra, 'N01'), n1 = byId(rb, 'N01');
  eq([n1.ot_info.no_show.length > 0, JSON.stringify(n1) === JSON.stringify(n1a)], [true, true], '同仁乙（不是總監）：有排班沒來照列，整列跟改版前逐字相同');
  eq(JSON.stringify(byId(rb, 'P01')) === JSON.stringify(byId(ra, 'P01')) && JSON.stringify(byId(rb, 'S01')) === JSON.stringify(byId(ra, 'S01')), true, '計時丙、同名兩列的總監辛：整列跟改版前逐字相同');
  eq(JSON.stringify(strip(rb)) === JSON.stringify(strip(ra)), true, '拿掉四個顯示欄位後，整份計算回應（每人應發、扣款、實付、明細、其他提醒）逐字相同');
  eq(JSON.stringify(b.__DATA.item) === JSON.stringify(a.__DATA.item), true, '寫進 item 的每一列（薪資明細）逐字相同');
  eq(JSON.stringify(strip(b.__DATA.run)) === JSON.stringify(strip(a.__DATA.run)), true, '寫進 run 的每一列：除了四個顯示欄位以外逐字相同');
  eq(JSON.stringify(b.__COUNT) === JSON.stringify(a.__COUNT), true, '讀取次數跟改版前相同（名單在屬性，不多讀分頁）');
  eq(JSON.stringify(b.post('payLockStale_', { ym: '2026-12', store: 'MZTHQ' })) === JSON.stringify(a.post('payLockStale_', { ym: '2026-12', store: 'MZTHQ' })), true, '鎖定前重算比對（payLockStale_）回傳相同（顯示欄位不進比對字串，舊草稿不會被判過期）');
  const da = a.post('handlePayrollMonth', { ym: '2026-12', store: 'MZTHQ' }), dbm = b.post('handlePayrollMonth', { ym: '2026-12', store: 'MZTHQ' });
  eq([dbm.run && dbm.run.status, dbm.dir_warn, JSON.stringify(strip(dbm)) === JSON.stringify(strip(da))], ['draft', [{ name: '董事長己', kind: 'none', n: 0 }, { name: '總監辛', kind: 'dup', n: 2 }], true], '草稿 payroll_month：多帶 dir_warn（己不在主檔、辛同名），其他逐字相同');
  const la = lock(a, '2026-12'), lb = lock(b, '2026-12');
  eq([lb.ok, JSON.stringify(lb) === JSON.stringify(la)], [true, true], '鎖定回應逐字相同（鎖月檢查不變）');
  const ma = a.post('handlePayrollMonth', { ym: '2026-12', store: 'MZTHQ' }), mb = b.post('handlePayrollMonth', { ym: '2026-12', store: 'MZTHQ' });
  eq([mb.run && mb.run.status, 'dir_warn' in mb, JSON.stringify(strip(mb)) === JSON.stringify(strip(ma))], ['final', false, true], '已鎖定 payroll_month：不帶 dir_warn（提醒是用現在的名單即時算的，不掛在已鎖定月份）；只差鎖定時存下的四個顯示欄位，其他逐字相同');
  const mg = b.post('handlePayrollGet', { ym: '2026-12' });
  eq(mg.dir_warn, undefined, 'payroll_get 不加欄位');
}
// 主檔姓名剛好是物件內建屬性名（constructor／__proto__／toString）：名單非空時計算不能掛、金額照舊。
// 那幾列放在 SSLHQ、算 MZTHQ：認人會掃三個總部單位的主檔（走到本包的程式），但不進 MZTHQ 的引擎——
// 現行引擎本身遇到「正在算的店」有這種姓名就會在 payOtFormCheck_ 掛掉（6d760db 原樣也掛，範圍外，另報）。
{
  const base = scene();
  const odd = ['constructor', '__proto__', 'toString', 'hasOwnProperty'].map((nm, i) => ftEmp({ emp_id: 'Z0' + i, name: nm, store: 'SSLHQ' }));
  const sc = scene({ master: base.data.master.concat(odd) });
  const dirs = DIRS().concat([{ emp_no: 'DZY201', name: 'toString', title: 'hm', unit: 'dzy-hq' }, { emp_no: 'DZY202', name: 'valueOf', title: 'hm', unit: 'dzy-hq' }]);
  const a = env(sc, { src: OLDP, props: { PAY_DIR_LIST: PROP(dirs) } }), b = env(sc, { props: { PAY_DIR_LIST: PROP(dirs) } });
  const ra = calc(a, '2026-12'), rb = calc(b, '2026-12');
  eq([ra.ok, rb.ok, (rb.results || []).length], [true, true, 6], '總部主檔有 constructor／__proto__／toString／hasOwnProperty 四個姓名、名單非空：MZTHQ 計算照常成功（6 人）');
  eq(JSON.stringify(strip(rb)) === JSON.stringify(strip(ra)) && JSON.stringify(b.__DATA.item) === JSON.stringify(a.__DATA.item), true, '金額、明細跟改版前逐字相同');
  eq([J(b.call('payDirMatch_', dirs, sc.data.master)).byKey['SSLHQ|Z02'], byId(rb, 'D01').ot_info.dir_exempt], ['DZY201', true], '名單上的「toString」對到主檔那一列（照一般姓名處理）；其他總監照常標免打卡');
  const m = J(b.call('payDirMatch_', [{ emp_no: 'X', name: 'constructor', title: 'hm' }, { emp_no: 'Y', name: 'valueOf', title: 'hm' }, { emp_no: 'Z', name: '__proto__', title: 'hm' }], [ftEmp({ emp_id: 'Q1', name: 'toString', store: 'HQ' })]));
  eq(m.warn.map((x) => x.kind), ['none', 'none', 'none'], '名單姓名是內建屬性名、主檔沒有 → 一律「主檔沒有」，不會誤認、不報錯');
  const t = env(sc); const r = t.post('handlePayrollXmapSet', { rows: [], synced_at: '2026-12-01T10:00:00.000Z', directors: [{ emp_no: 'constructor', name: '甲' }, { emp_no: '__proto__', name: '乙' }, { emp_no: 'toString', name: '丙' }] });
  eq(r.directors, { saved: 3 }, '存名單：工號是內建屬性名也照存（去重用的物件沒有原型）');
}
// 撞號：主檔 HQ-13（總監丁）名下有別人的核定（週六 8 小時）
{
  const { ra, rb } = pair(scene(), 'MZTHQ');
  const ta = byId(ra, 'HQ-13'), tb = byId(rb, 'HQ-13');
  eq([ta.total_hours, tb.total_hours, tb.ot_info.dir_exempt], [8, 8, undefined], '撞號：別人的 8 小時算到 HQ-13（現行風險，另案處理）→ 有時數所以不標免打卡');
  eq(JSON.stringify(strip([tb])) === JSON.stringify(strip([ta])) && tb.gross === ta.gross && tb.net === ta.net, true, `撞號：金額跟改版前完全相同（應發 ${ta.gross}、實付 ${ta.net}），不因認出總監變好或變壞`);
  eq(tb.ot_info.missing.length === ta.ot_info.missing.length && ta.ot_info.missing.length > 0, true, '撞號：班表照樣查不到（不會拿別人「別人」那列的班表），跟改版前相同');
}
// 六種情境：每一種都讓「總監甲」本身符合，逐人逐欄比
const SIX = [
  ['正職（0 小時、整月出差格）', {}],
  ['計時（主檔改計時）', { master: (m) => m.map((x) => x.emp_id === 'D01' ? ptEmp({ emp_id: 'D01', name: '總監甲', store: 'MZTHQ' }) : x) }],
  ['有加班（平日一天 10 小時）', { approved: [AP('2026-12-08', 'D01', 10)] }],
  ['有請假（事假 8 小時）', { leave: [{ '姓名': '總監甲', '日期': '2026-12-09', '假別': '事假', '時數': 8 }], roster: [{ emp_id: 'D01', name: '總監甲', active: 'true' }] }],
  ['有特休（8 小時，#270 可抵不足的假）', { leave: [{ '姓名': '總監甲', '日期': '2026-12-09', '假別': '特休', '時數': 8 }], roster: [{ emp_id: 'D01', name: '總監甲', active: 'true' }] }],
  ['例假出勤（週日 8 小時）', { approved: [AP('2026-12-06', 'D01', 8)] }],
  ['國定假日出勤（12/25 8 小時）', { approved: [AP('2026-12-25', 'D01', 8)] }],
];
for (const [nm, o] of SIX) {
  const base = scene();
  const sc = scene({
    master: o.master ? o.master(base.data.master) : undefined,
    approved: o.approved ? base.clock.MZTHQ.approved.concat(o.approved) : undefined,
    leave: o.leave, roster: o.roster,
  });
  const { a, b, ra, rb } = pair(sc, 'MZTHQ');
  const da = byId(ra, 'D01'), db = byId(rb, 'D01');
  const money = (r) => [r.gross, r.deduction, r.net, r.surplus_hours, r.base_hours, r.ot_paid_hours, r.total_hours];
  eq([ra.ok, rb.ok, JSON.stringify(money(db)) === JSON.stringify(money(da)), JSON.stringify(db.earn) === JSON.stringify(da.earn), JSON.stringify(db.ded) === JSON.stringify(da.ded)],
    [true, true, true, true, true], `${nm}：總監甲 應發 ${da.gross}／扣款 ${da.deduction}／實付 ${da.net}，每個薪資項目跟改版前相同`);
  eq(JSON.stringify(strip(rb)) === JSON.stringify(strip(ra)) && JSON.stringify(b.__DATA.item) === JSON.stringify(a.__DATA.item), true, `${nm}：全店每個人（拿掉顯示欄位）、薪資明細逐字相同`);
  if (nm.indexOf('計時') === 0) eq([db.ot_info.no_show.length > 0, JSON.stringify(db) === JSON.stringify(da)], [true, true], `${nm}：計時照舊（有排班沒來照列，整列跟改版前逐字相同）`);
  else eq(db.ot_info.no_show, [], `${nm}：總監甲不列有排班沒來`);
  if (nm.indexOf('計時') === 0) eq([db.is_full_time, db.ot_info.dir_exempt], [false, undefined], '計時：不標免打卡');
  if (nm.indexOf('有加班') === 0) eq([db.earn.some((x) => /ot|overtime/.test(x.item_key) && x.amount > 0), db.ot_info.dir_exempt], [true, undefined], '有加班：前提（真的有加班費）、有時數不標免打卡');
  if (nm.indexOf('有請假') === 0) eq([db.ded.some((x) => /_leave$/.test(x.item_key) && x.amount > 0), db.ot_info.dir_exempt], [true, true], '有請假：前提（真的有事假扣款）、0 上班時數照樣標免打卡（請假另有扣款列）');
  if (nm.indexOf('有特休') === 0) eq([db.ot_info.dir_exempt, db.ot_info.leave_offset_h, da.ot_info.leave_offset_h, db.surplus_hours < 0], [true, 8, 8, true], '#270 交互：0 上班時數＋特休 8 → 同時標免打卡、帶 leave_offset_h 8（跟改版前同值，payDirApply_ 不碰它；畫面／匯出由免打卡優先，見第 ⑤ 段）');
  if (nm.indexOf('例假') === 0) eq((db.ot_info.rdo || []).indexOf('2026-12-06') >= 0, true, '例假出勤：前提（例假出勤提醒照列，不受影響）');
  if (nm.indexOf('國定') === 0) eq((db.ot_info.hol || []).indexOf('2026-12-25') >= 0, true, '國定假日出勤：前提（國定假日出勤有算到）');
}
// 月中草稿：算到昨天
{
  const { ra, rb } = pair(scene(), 'MZTHQ');
  const sc = scene();
  const a = env(sc, { src: OLDP, today: '2026-12-10', props: { PAY_DIR_LIST: PROP(DIRS()) } }), b = env(sc, { today: '2026-12-10', props: { PAY_DIR_LIST: PROP(DIRS()) } });
  const xa = calc(a, '2026-12'), xb = calc(b, '2026-12');
  eq([xb.ok, byId(xb, 'D01').ot_info.dir_exempt, JSON.stringify(strip(xb)) === JSON.stringify(strip(xa))], [true, true, true], '月中草稿（12/10，算到 12/09）：一樣標免打卡、其他逐字相同');
  void ra; void rb;
}

console.log('\n══ ④ 打卡對照寫入帶名單 ══');
{
  const sc = scene();
  const XR = [{ emp_no: 'DZY003', pay_store: 'MZTHQ', acct_store: 'HQ', emp_id: 'HQ-30', state: 'confirmed' }];
  const NOW = { nowIso: '2026-12-05T00:00:00.000Z' };
  const s = env(sc, NOW);
  const r = s.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-12-01T10:00:00.000Z', directors: DIRS().concat([{ emp_no: '', name: '沒工號' }, null, 'x', { emp_no: 'DZY003', name: '重複工號' }]) });
  eq([r.ok, r.count, r.directors], [true, 1, { saved: 5 }], '存名單：回 saved 筆數（廚藝總監、沒工號、壞列、重複工號不存）');
  eq(JSON.parse(s.__PROPS.PAY_DIR_LIST), { synced_at: '2026-12-01T10:00:00.000Z', rows: DIRS().filter((d) => d.title !== 'rdd') }, '屬性 PAY_DIR_LIST 內容：只留四欄、去掉廚藝總監');
  const r2 = s.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-11-30T10:00:00.000Z', directors: [] });
  eq([r2.ok, r2.error, JSON.parse(s.__PROPS.PAY_DIR_LIST).rows.length], [false, 'stale_snapshot', 5], '舊快照：對照本身就回 stale_snapshot，名單不動');
  const r3 = s.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-12-02T10:00:00.000Z', directors: [] });
  eq([r3.ok, r3.directors, JSON.parse(s.__PROPS.PAY_DIR_LIST).rows], [true, { saved: 0 }, []], '新快照、名單空的：照存空名單（＝沒有總監，全部照一般同仁顯示）');
  const n0 = s.__PSET;
  const r4 = s.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-12-03T10:00:00.000Z' });
  eq([r4.directors, s.__PSET === n0], [undefined, true], '沒帶 directors：回應沒有這個欄位、屬性不寫');
  const s2 = env(sc, Object.assign({ props: { PAY_DIR_LIST: PROP(DIRS()) } }, NOW));
  const r5 = s2.post('handlePayrollXmapSet', { rows: [], synced_at: '2026-12-03T10:00:00.000Z', scope: ['SSLGF'], directors: [] });
  eq([r5.ok, r5.directors, JSON.parse(s2.__PROPS.PAY_DIR_LIST).rows.length], [true, { skipped: 'scope' }, 6], '負責範圍不含總部計薪單位（只管光復）：名單不存、維持原樣');
  const r6 = s2.post('handlePayrollXmapSet', { rows: [], synced_at: '2026-12-03T10:00:00.000Z', scope: ['MZTHQ'], directors: DIRS().slice(0, 1) });
  eq([r6.ok, r6.directors], [true, { saved: 1 }], '負責範圍含 MZTHQ：可以存');
  const r7 = s2.post('handlePayrollXmapSet', { rows: [], synced_at: '2026-12-04T10:00:00.000Z', directors: Array.from({ length: 300 }, (_, i) => ({ emp_no: 'DZY' + (1000 + i), name: '假名' + i + 'x'.repeat(30), title: 'hm', unit: 'dzy-hq' })) });
  eq([r7.ok, r7.directors, JSON.parse(s2.__PROPS.PAY_DIR_LIST).rows.length], [true, { skipped: 'too_many', message: '名單超過 100 筆，整份沒有寫入' }, 1], '名單超過 100 筆：整份不存、名單維持上一次（不把前 100 筆當完整名單）');
  // 稽核：內容有變才寫一筆 dir_list_set；內容沒變的例行同步不寫
  {
    const t = env(sc, NOW);
    const A = () => t.__DATA.audit.filter((x) => x.action === 'dir_list_set');
    t.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-12-01T10:00:00.000Z', operator: '會計甲', directors: DIRS() });
    eq(A().map((x) => [x.operator, x.reason, x.ym, x.store]), [['會計甲', '總監名單 （第一次）→5 筆、新增 5（DZY001、DZY003、DZY058、DZY061、DZY091）', '', '']], '第一次存：寫一筆稽核（誰、筆數、新增哪些工號；不記姓名）');
    t.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-12-01T16:00:00.000Z', operator: '會計甲', directors: DIRS() });
    eq(A().length, 1, '內容沒變的例行同步：不多寫稽核');
    const d2 = DIRS().filter((d) => d.emp_no !== 'DZY061').map((d) => d.emp_no === 'DZY003' ? Object.assign({}, d, { name: '總監甲改名' }) : d).concat([{ emp_no: 'DZY120', name: '新總監', title: 'hm', unit: 'dzy-hq' }]);
    t.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-12-02T10:00:00.000Z', operator: '會計乙', directors: d2 });
    eq(A().slice(1).map((x) => [x.operator, x.reason]), [['會計乙', '總監名單 5→5 筆、新增 1（DZY120）、移除 1（DZY061）、改 1（DZY003）']], '名單有變：寫一筆，列新增／移除／改了的工號');
    eq(JSON.stringify(A()).indexOf('總監甲') < 0 && JSON.stringify(A()).indexOf('新總監') < 0, true, '稽核不記姓名');
    const t2 = env(sc, NOW);
    t2.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-12-01T10:00:00.000Z' });
    eq([t2.__DATA.audit.length, t2.__PSET], [0, 0], '沒帶 directors：不寫稽核、不寫屬性');
  }
  // 未來時間防呆：超過「現在＋10 分鐘」拒收；已存的未來時間不擋下一次正常同步
  {
    const t = env(sc, Object.assign({ props: { PAY_DIR_LIST: PROP(DIRS()) } }, NOW));
    const before = t.__PROPS.PAY_DIR_LIST;
    const r1 = t.post('handlePayrollXmapSet', { rows: [], synced_at: '2030-01-01T00:00:00.000Z', directors: [] });
    eq([r1.directors, t.__PROPS.PAY_DIR_LIST === before], [{ skipped: 'future', message: '名單的同步時間比現在晚超過 10 分鐘，沒有寫入' }, true], '送 2030 年的同步時間：回 future、名單不動');
    const r2 = t.post('handlePayrollXmapSet', { rows: [], synced_at: '2026-12-05T00:09:00.000Z', directors: [] });
    eq(r2.directors, { saved: 0 }, '比現在晚 9 分鐘（時鐘誤差內）：照收');
    const t3 = env(sc, Object.assign({ props: { PAY_DIR_LIST: JSON.stringify({ synced_at: '2030-01-01T00:00:00.000Z', rows: DIRS() }) } }, NOW));
    const r3 = t3.post('handlePayrollXmapSet', { rows: [], synced_at: '2026-12-04T23:00:00.000Z', directors: DIRS().slice(0, 2) });
    eq([r3.directors, JSON.parse(t3.__PROPS.PAY_DIR_LIST).rows.length, JSON.parse(t3.__PROPS.PAY_DIR_LIST).synced_at], [{ saved: 2 }, 2, '2026-12-04T23:00:00.000Z'], '已存的是未來時間（2030）：下一次正常同步照樣蓋掉');
  }
  // 空對空（Codex 第二輪擋項）：有效名單是空的（沒有屬性／已存空名單／壞 JSON／rows 不是陣列）而且這次也是空的 → 跟 c551f67 逐位元組相同，連續三次都零寫入
  {
    const STORED = [['沒有屬性', null], ['已存空名單', PROP([])], ['已存壞 JSON', '{壞'], ['已存 rows 不是陣列', '{"synced_at":"2026-12-01T00:00:00.000Z","rows":"x"}']];
    const INPUT = [['directors: []', {}, []], ['只有無效列', {}, [{ emp_no: '', name: '沒工號' }, { emp_no: 'DZY090', name: '廚藝庚', title: 'rdd' }, null, 'x']], ['範圍不含總部', { scope: ['SSLGF'] }, []]];
    for (const [sl, sv] of STORED) for (const [il, extra, dirs] of INPUT) {
      const props = sv == null ? {} : { PAY_DIR_LIST: sv };
      const a = env(sc, Object.assign({ src: OLDP, props }, NOW)), b = env(sc, Object.assign({ props }, NOW));
      const diff = [];
      for (let k = 0; k < 3; k++) {
        const body = Object.assign({ rows: XR, synced_at: '2026-12-0' + (2 + k) + 'T10:00:00.000Z', operator: '會計甲', directors: dirs }, extra);
        const ra = a.post('handlePayrollXmapSet', body), rb = b.post('handlePayrollXmapSet', body);
        if (JSON.stringify(ra) !== JSON.stringify(rb)) diff.push('第' + (k + 1) + '次回應');
      }
      eq([diff, b.__PSET, JSON.stringify(b.__PROPS) === JSON.stringify(props), b.__DATA.audit.length, JSON.stringify(b.__DATA.xmap) === JSON.stringify(a.__DATA.xmap)], [[], 0, true, 0, true],
        `空對空：${sl} × ${il}，連續同步 3 次：回應、屬性、稽核、對照都跟 c551f67 相同（零寫入、沒有 directors 欄）`);
    }
    // 清空那一次照舊寫入＋稽核；之後的例行空同步零寫入
    const c = env(sc, Object.assign({ props: { PAY_DIR_LIST: PROP(DIRS().slice(0, 1)) } }, NOW));
    const r1 = c.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-12-02T10:00:00.000Z', directors: [] });
    const p1 = c.__PROPS.PAY_DIR_LIST, n1 = c.__PSET;
    const r2 = c.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-12-02T16:00:00.000Z', directors: [] });
    const r3 = c.post('handlePayrollXmapSet', { rows: XR, synced_at: '2026-12-03T10:00:00.000Z', directors: [] });
    eq([r1.directors, c.__DATA.audit.length, 'directors' in r2, 'directors' in r3, c.__PSET === n1, c.__PROPS.PAY_DIR_LIST === p1], [{ saved: 0 }, 1, false, false, true, true], '非空→空那一次寫入＋稽核；之後兩次例行空同步零寫入、回應沒有 directors 欄');
  }
  // 看不懂的同步時間：拒收、名單不動（Codex 殘餘 b）
  {
    const t = env(sc, Object.assign({ props: { PAY_DIR_LIST: PROP(DIRS()) } }, NOW));
    const before = t.__PROPS.PAY_DIR_LIST;
    const r = t.post('handlePayrollXmapSet', { rows: [], synced_at: '不是時間', directors: [] });
    eq([r.directors, t.__PROPS.PAY_DIR_LIST === before, t.__DATA.audit.length], [{ skipped: 'bad_synced_at', message: '名單的同步時間看不懂，沒有寫入' }, true, 0], '同步時間看不懂：回 bad_synced_at、名單與稽核都不動');
  }
  // 第一次同步就是空名單：零寫入、回應不多欄位（Codex 擋項 2）；已有名單再收到空名單＝清空（寫入＋稽核）
  {
    const XS = { rows: XR, synced_at: '2026-12-01T10:00:00.000Z', operator: '會計甲', directors: [] };
    const a = env(sc, Object.assign({ src: OLDP }, NOW)), b = env(sc, NOW);
    const ra = a.post('handlePayrollXmapSet', XS), rb = b.post('handlePayrollXmapSet', XS);
    eq([JSON.stringify(rb) === JSON.stringify(ra), 'directors' in rb, b.__PSET, b.__DATA.audit.length, JSON.stringify(b.__DATA.xmap) === JSON.stringify(a.__DATA.xmap)], [true, false, 0, 0, true],
      '從來沒有名單、平台回 directors: []：回應、屬性、稽核、對照跟 c551f67 逐位元組相同（沒有 directors 欄、零寫入）');
    const c = env(sc, Object.assign({ props: { PAY_DIR_LIST: PROP(DIRS().slice(0, 2)) } }, NOW));
    const rc = c.post('handlePayrollXmapSet', XS);
    eq([rc.directors, JSON.parse(c.__PROPS.PAY_DIR_LIST).rows, c.__DATA.audit.map((x) => x.reason)], [{ saved: 0 }, [], ['總監名單 2→0 筆、移除 2（DZY003、DZY058）']], '已有名單再收到空名單＝清空：寫入、寫一筆稽核');
  }
}

console.log('\n══ ⑥ 鎖月「班表查不到」：名單認出的正職總監不檢查（2026-12-02 主管「都照推薦」甲）══');
{
  /* 班表只發布「總監辛、計時丙、別人（HQ-13 那列，姓名不同）」：總監甲 D01（0 小時）、總監戊 D02（有 16 小時）、總監丁 HQ-13（撞號）、同仁乙 N01 都查不到 */
  const PUB0 = [{ id: 'S01', name: '總監辛' }, { id: 'P01', name: '計時丙' }, { id: 'HQ-13', name: '別人', marks: { '2026-12-05': { t: 'W', s: 'S1' } } }];
  const DIRP = { PAY_DIR_LIST: PROP(DIRS()) };
  const ids = (r) => (r.list || []).map((x) => x.emp_id);
  /** 基準＝c551f67，但「班表查不到」先拿掉 skip 裡的人（模擬「只放寬這一個擋項」）；用來證明其他一切都相同 */
  const baseSkip = (sc, skip, opt) => { const a = env(sc, Object.assign({ src: OLDP, realSched: true, props: DIRP }, opt || {}));
    a.__SKIP = skip; vm.runInContext('var __origMiss = paySchedMissingAll_; paySchedMissingAll_ = function (ym, st) { return __origMiss(ym, st).filter(function (x) { return __SKIP.indexOf(String(x.emp_id)) < 0; }); };', a); return a; };
  const lockAll = (s) => { calc(s, '2026-12'); const r = lock(s, '2026-12'); return { r, run: strip(s.__DATA.run), item: s.__DATA.item, audit: s.__DATA.audit, snap: s.__DATA.cost_snapshot }; };

  // ① 名單沒有／空／壞：鎖月結果跟 c551f67 逐位元組相同（3beb3f6 的鎖月路徑跟 c551f67 相同，見第 ② 段）
  for (const [lb, props] of [['沒同步過', {}], ['空的', { PAY_DIR_LIST: PROP([]) }], ['壞掉', { PAY_DIR_LIST: '{壞' }]]) {
    const sc = scene({ pubPeople: PUB0 });
    const a = env(sc, { src: OLDP, realSched: true, props }), b = env(sc, { realSched: true, props });
    const A = lockAll(a), B = lockAll(b);
    eq([B.r.error, ids(B.r), JSON.stringify(B) === JSON.stringify(A)], ['sched_missing', ['D01', 'D02', 'HQ-13', 'N01'], true], `①名單${lb}：鎖月照舊擋四位（回應、run、item、稽核、快照逐字相同）`);
  }
  // ③ 總監以外的人缺班表照樣擋；認出的正職總監（甲、戊、丁）不列
  {
    const sc = scene({ pubPeople: PUB0 });
    const a = env(sc, { src: OLDP, realSched: true, props: DIRP }), b = env(sc, { realSched: true, props: DIRP });
    const A = lockAll(a), B = lockAll(b);
    eq([A.r.error, ids(A.r)], ['sched_missing', ['D01', 'D02', 'HQ-13', 'N01']], '前提（改版前）：四位查不到');
    eq([B.r.ok, B.r.error, ids(B.r), B.r.message.indexOf('同仁乙') > 0 && B.r.message.indexOf('總監甲') < 0], [false, 'sched_missing', ['N01'], true], '③同仁乙（不是總監）缺班表照樣擋；清單只剩他（總監甲、戊、丁略過）');
    const C = lockAll(baseSkip(sc, ['D01', 'D02', 'HQ-13']));
    eq(JSON.stringify(B) === JSON.stringify(C), true, '③回應、run、item、稽核、快照＝改版前「把那三位從班表查不到拿掉」的結果（只少了這三位，其他逐字相同）');
  }
  // ② 只差 sched_missing：全部人都排了班、只有總監缺 → 本版鎖得下去；跟「改版前拿掉總監的班表查不到」逐字相同（金額、明細、快照）
  {
    const sc = scene({ pubPeople: PUB0.concat([{ id: 'N01', name: '同仁乙' }]) });
    const a = env(sc, { src: OLDP, realSched: true, props: DIRP }), b = env(sc, { realSched: true, props: DIRP });
    const A = lockAll(a), B = lockAll(b), C = lockAll(baseSkip(sc, ['D01', 'D02', 'HQ-13']));
    eq([A.r.error, ids(A.r)], ['sched_missing', ['D01', 'D02', 'HQ-13']], '前提（改版前）：只剩三位總監查不到，照樣擋');
    eq([B.r.ok, B.r.error], [true, undefined], '②本版：三位都是認出的正職總監 → 鎖定成功');
    eq([JSON.stringify(B.r) === JSON.stringify(C.r), JSON.stringify(B.run) === JSON.stringify(C.run), JSON.stringify(B.item) === JSON.stringify(C.item), JSON.stringify(B.audit) === JSON.stringify(C.audit), JSON.stringify(B.snap) === JSON.stringify(C.snap)],
      [true, true, true, true, true], '②鎖定回應、定案 run（拿掉顯示欄位）、薪資明細、稽核、成本快照＝改版前只拿掉這個擋項的結果，逐字相同');
    const t = B.run.find((x) => x.emp_id === 'HQ-13'), t0 = C.run.find((x) => x.emp_id === 'HQ-13');
    eq([t.status, t.gross, t.net, t.gross === t0.gross && t.net === t0.net], ['final', t0.gross, t0.net, true], `⑤撞號（HQ-13 名下有別人週六 8 小時、別人那列班表不拿來用）：定案應發 ${t0.gross}、實付 ${t0.net}，跟改版前相同`);
  }
  // ④ 有核定時數的總監（戊 16 小時）：仍略過班表檢查，但其他檢查照舊（例：有打卡沒核定照擋）
  {
    const sc = scene({ pubPeople: PUB0.concat([{ id: 'N01', name: '同仁乙' }]) });
    const U = [{ emp_id: 'D02', name: '總監戊', date: '2026-12-03' }];
    const b = env(sc, { realSched: true, props: DIRP, unappr: U }), C = baseSkip(sc, ['D01', 'D02', 'HQ-13'], { unappr: U });
    const B = lockAll(b), CC = lockAll(C);
    eq([B.r.error, (B.r.list || []).map((x) => x.name), JSON.stringify(B) === JSON.stringify(CC)], ['unapproved', ['總監戊'], true], '④總監戊有打卡沒核定：班表檢查略過，但「有打卡沒核定」照擋（跟改版前只拿掉班表擋項相同）');
  }
  // Codex 第一輪擋項 1：同一計薪單位工號重複（總監甲的停用列 D01＋在職計時同仁乙也被改成 D01）→ 不認、照舊擋；顯示也不動
  {
    const base = scene();
    const m1 = base.data.master.map((x) => x.emp_id === 'D01' ? Object.assign({}, x, { active: 'false', leave_date: '' }) : x)
      .concat([ptEmp({ emp_id: 'D01', name: '計時乙', store: 'MZTHQ' })]);
    const sc = scene({ master: m1, pubPeople: PUB0.concat([{ id: 'N01', name: '同仁乙' }]) });
    const a = env(sc, { src: OLDP, realSched: true, props: DIRP }), b = env(sc, { realSched: true, props: DIRP });
    const A = lockAll(a), B = lockAll(b);
    eq([A.r.error, ids(A.r)], ['sched_missing', ['D02', 'HQ-13', 'D01']], '前提（改版前）：計時乙（工號 D01）缺班表被擋');
    eq([B.r.error, ids(B.r), ((B.r.list || []).find((x) => x.emp_id === 'D01') || {}).name], ['sched_missing', ['D01'], '計時乙'], '擋項 1：計時乙照舊擋（工號 D01 在 MZTHQ 有兩列，不認）；總監戊、丁照樣放寬');
    eq(J(b.call('payDirMatch_', DIRS(), m1)).byKey['MZTHQ|D01'], undefined, '認人：工號在同一計薪單位不只一列 → 不認那一列');
    const ca = calc(env(sc, { src: OLDP, props: DIRP }), '2026-12'), cb = calc(env(sc, { props: DIRP }), '2026-12');
    eq(JSON.stringify(byId(cb, 'D01')) === JSON.stringify(byId(ca, 'D01')), true, '擋項 1：計時乙的薪資列（含有排班沒來）跟改版前逐字相同');
    // 正職版本：在職正職同仁也被改成 D01 → 同樣照舊擋
    const m2 = base.data.master.map((x) => x.emp_id === 'D01' ? Object.assign({}, x, { active: 'false', leave_date: '' }) : x)
      .concat([ftEmp({ emp_id: 'D01', name: '正職乙', store: 'MZTHQ' })]);
    const B2 = lockAll(env(scene({ master: m2, pubPeople: PUB0.concat([{ id: 'N01', name: '同仁乙' }]) }), { realSched: true, props: DIRP }));
    eq([B2.r.error, ids(B2.r)], ['sched_missing', ['D01']], '擋項 1：在職正職同仁沿用總監的停用工號 → 照舊擋');
    // 總監自己的列停用（不在本月計薪名單）、工號唯一：清單本來就沒有他，不影響
    const m3 = base.data.master.map((x) => x.emp_id === 'D01' ? Object.assign({}, x, { active: 'false', leave_date: '' }) : x);
    const h3 = J(b.call('payDirMatch_', DIRS(), m3)).row['MZTHQ|D01'];
    eq([h3.ft, h3.active, J(b.call('payDirSchedSkip_', '2026-12', 'MZTHQ', [{ emp_id: 'D01' }]))], [true, false, [{ emp_id: 'D01' }]], '停用的總監列：認得出但不是在職 → 放寬時不算（只有在職才拿掉）');
  }
  // 已知行為（主管 12/02 定案：選乙，全部放行）：正職總監整月沒有班表、又有核定時數（平日、週六、週日各一天）→ 照樣不檢查班表、鎖得下去。
  // 引擎對「班表查不到」的日子一律當上班日算（payOtDailySum：kind 空白＝W），所以週六、週日的 8 小時照平日算、沒有例假出勤提醒。
  // 斷言：定案結果＝「名單空時人工把這位總監從班表查不到拿掉」逐欄相同（＝這包沒有改計算，只是不擋）。
  {
    const base = scene();
    const appr = base.clock.MZTHQ.approved.filter((x) => x.emp_id !== 'D02').concat([AP('2026-12-01', 'D02', 8), AP('2026-12-05', 'D02', 8), AP('2026-12-06', 'D02', 8)]);
    const sc = scene({ approved: appr, pubPeople: PUB0.concat([{ id: 'N01', name: '同仁乙' }]) });
    const b = env(sc, { realSched: true, props: DIRP });
    const C = baseSkip(sc, ['D01', 'D02', 'HQ-13'], { props: {} });   // 名單空的改版前，人工把三位總監從班表查不到拿掉
    const B = lockAll(b), CC = lockAll(C);
    const d = B.run.find((x) => x.emp_id === 'D02'), d0 = CC.run.find((x) => x.emp_id === 'D02');
    const cols = (r) => [r.status, r.total_hours, r.base_hours, r.surplus_hours, r.ot_paid_hours, r.gross, r.deduction, r.net];
    eq([B.r.ok, JSON.stringify(cols(d)) === JSON.stringify(cols(d0)), d.total_hours], [true, true, 24], `已知行為：總監戊整月沒班表、平日／週六／週日各 8 小時 → 鎖定成功；定案 ${JSON.stringify(cols(d))} 跟名單空時人工排除逐欄相同`);
    eq([JSON.stringify(B.item) === JSON.stringify(CC.item), JSON.stringify(B.snap) === JSON.stringify(CC.snap)], [true, true], '已知行為：薪資明細、成本快照也逐字相同');
    const oi = JSON.parse(d.ot_info);
    eq([oi.missing.length, (oi.rdo || []).length, oi.dir_exempt], [31, 0, undefined], '已知行為：31 天都查不到班表、週日那天照上班日算（沒有例假出勤提醒）；有時數不標免打卡');
    const h = B.run.find((x) => x.emp_id === 'HQ-13'), h0 = CC.run.find((x) => x.emp_id === 'HQ-13');
    eq([h.total_hours, JSON.stringify(cols(h)) === JSON.stringify(cols(h0))], [8, true], `已知行為（撞號）：HQ-13 名下別人週六 8 小時，照樣不擋；定案 ${JSON.stringify(cols(h))} 跟名單空時人工排除逐欄相同`);
  }
  // 認不準一律照舊擋：計時同名、同名兩列、主檔沒有、廚藝總監、不是總部計薪單位、月份 2026-10
  {
    const base = scene({ pubPeople: PUB0.concat([{ id: 'N01', name: '同仁乙' }]) });
    const mPt = base.data.master.map((x) => x.emp_id === 'D01' ? ptEmp({ emp_id: 'D01', name: '總監甲', store: 'MZTHQ' }) : x);
    const sc = scene({ master: mPt, pubPeople: PUB0.concat([{ id: 'N01', name: '同仁乙' }]) });
    const r = lockAll(env(sc, { realSched: true, props: DIRP })).r;
    eq([r.error, ids(r)], ['sched_missing', ['D01']], '計時的總監甲（名單認得出、但計時）：照舊擋（保守，只放寬正職）');
    const sc2 = scene({ pubPeople: [{ id: 'D01', name: '總監甲' }, { id: 'D02', name: '總監戊' }, { id: 'N01', name: '同仁乙' }, { id: 'P01', name: '計時丙' }, { id: 'HQ-13', name: '總監丁' }], approved: base.clock.MZTHQ.approved.filter((x) => x.emp_id !== 'HQ-13') });   // 拿掉撞號那筆週六核定（不然先被「缺加班單」擋）
    const r2 = lockAll(env(sc2, { realSched: true, props: DIRP })).r;
    eq([r2.error, ids(r2)], ['sched_missing', ['S01']], '同名兩列的總監辛（認不出）：照舊擋');
    const sc3 = scene({ master: base.data.master.concat([ftEmp({ emp_id: 'K01', name: '廚藝庚', store: 'MZTHQ' }), ftEmp({ emp_id: 'K02', name: '董事長己 ', store: 'MZTHQ' })]), pubPeople: PUB0.concat([{ id: 'N01', name: '同仁乙' }]) });
    const r3 = lockAll(env(sc3, { realSched: true, props: { PAY_DIR_LIST: PROP(DIRS().map((d) => d.name === '董事長己' ? Object.assign({}, d, { name: '董事長　己' }) : d)) } })).r;
    eq([r3.error, ids(r3)], ['sched_missing', ['K01', 'K02']], '廚藝總監（職稱 rdd）、姓名寫法不同（全形空白）：照舊擋');
    const g = scene({ master: [ftEmp({ emp_id: 'G01', name: '總監甲', store: 'SSLGF' })], pubPeople: [] });
    g.clock = { SSLGF: { roster: [], events: [], leave: [], requests: [], approved: [] } };
    const rg = (() => { const s = env(g, { realSched: true, props: DIRP }); calc(s, '2026-12', 'SSLGF'); return lock(s, '2026-12', 'SSLGF'); })();
    eq([rg.error, ids(rg)], ['sched_missing', ['G01']], '光復（不是總部計薪單位）同名的總監甲：照舊擋');
    eq(J(env(base, { props: DIRP }).call('payDirSchedSkip_', '2026-10', 'MZTHQ', [{ emp_id: 'D01' }])), [{ emp_id: 'D01' }], '逐日算法以前的月份（2026-10）：不放寬');
    eq(J(env(base, { props: DIRP }).call('payDirSchedSkip_', '2026-12', 'MZTHQ', [{ emp_id: ' D01 ' }, { emp_id: 'N01' }])), [{ emp_id: 'N01' }], '工號前後空白照樣認（同 payDirMatch_ 的 trim）');
  }
}

console.log('\n══ ⑤ 畫面（payroll.html）══');
{
  const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
  const grab = (name) => { const i = H.indexOf('function ' + name + '('); if (i < 0) throw new Error('找不到 ' + name); let d = 0, j = H.indexOf('{', i); for (; j < H.length; j++) { if (H[j] === '{') d++; else if (H[j] === '}' && --d === 0) break; } return H.slice(i, j + 1); };
  const ctx = { esc: (x) => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;') };
  vm.createContext(ctx);
  vm.runInContext(grab('dirWarnRows'), ctx);
  /* 2026-12-02 merge origin/main（#270 不足時數抵假顯示、#272 匯出跟畫面一致）：「超時/不足」欄改走 shortCell()／shortVal()（可抵不足的假 leave_offset_h 補回去再顯示）。
     免打卡判斷包在外層、優先：總監 0 小時又有特休等可抵假時 ot_info 兩個欄位都會有（payDirApply_ 不碰 leave_offset_h），畫面／CSV／Excel 一律「免打卡」。 */
  const sctx = { r2: (v) => Math.round(v * 100) / 100 };
  vm.createContext(sctx);
  vm.runInContext(grab('shortVal') + '\n' + grab('shortCell'), sctx);
  const txt = (h) => String(h).replace(/<[^>]*>/g, '');
  // 匯出：抽出 CSV 那一列的寫法實跑（免打卡、一般、null、0、抵假）
  const X = "(r.ot_info&&r.ot_info.dir_exempt)?'免打卡':(shortVal(r)??'')";
  const out = (r) => vm.runInContext('(function(r){return ' + X + '})', sctx)(r);
  eq([out({ surplus_hours: -176, ot_info: { dir_exempt: true } }), out({ surplus_hours: -176, ot_info: {} }), out({ surplus_hours: null }), out({ surplus_hours: 0 })],
    ['免打卡', -176, '', 0], '匯出用：免打卡的人寫「免打卡」，其他照原值（null→空白、0 照 0）');
  eq([out({ surplus_hours: -176, ot_info: { dir_exempt: true, leave_offset_h: 8 } }), out({ surplus_hours: -176, ot_info: { dir_exempt: true, leave_offset_h: 176 } }), out({ surplus_hours: -16, ot_info: { leave_offset_h: 8 } }), out({ surplus_hours: -8, ot_info: { leave_offset_h: 8 } })],
    ['免打卡', '免打卡', -8, 0], '#270 交互（匯出）：免打卡＋可抵假 → 仍寫「免打卡」（不寫 -168／0）；不是免打卡的照 #270 補回去');
  const D = "<td>${(r.ot_info&&r.ot_info.dir_exempt)?'<span style=\"color:var(--muted)\" title=\"總監以上不打卡（管理系統總監名單）；只是顯示，金額不變\">免打卡</span>':shortCell(r)}</td>";
  const cellOf = (r) => vm.runInContext('(function(r){return `' + D.slice(4, -5) + '`})', sctx)(r);
  eq([txt(cellOf({ surplus_hours: -176, ot_info: { dir_exempt: true } })), txt(cellOf({ surplus_hours: -176, ot_info: { dir_exempt: true, leave_offset_h: 8 } })), txt(cellOf({ surplus_hours: -16, ot_info: { leave_offset_h: 8 } })), txt(cellOf({ surplus_hours: -8, ot_info: { leave_offset_h: 8 } })), txt(cellOf({ surplus_hours: 2 })), cellOf({ surplus_hours: null })],
    ['免打卡', '免打卡', '-8 H', '0 H', '+2 H', '—'], '#270 交互（畫面）：免打卡＋可抵假 → 仍顯示「免打卡」；其他照 shortCell（-16 抵 8 → -8、抵平 → 0、正數 +2、計時 —）');
  eq(/class="bad"/.test(cellOf({ surplus_hours: -176, ot_info: { dir_exempt: true, leave_offset_h: 8 } })), false, '#270 交互：免打卡那格沒有紅字');
  eq([H.split('    ' + X + ',r.ot_paid_hours').length - 1, H.split('<td>${' + X + '}</td>').length - 1, (H.match(/shortVal\(r\)\?\?''/g) || []).length, (H.match(/\.surplus_hours\?\?''/g) || []).length], [1, 1, 2, 0], 'CSV、Excel 兩個匯出都用同一個判斷（#272 的 shortVal(r)??\'\' 只出現在這兩處的後半）');
  eq(H.split(D).length - 1, 1, '薪資表「超時／不足」：免打卡的人顯示灰字「免打卡」，其他走 #270 的 shortCell()');
  eq(/function (dirExempt|surplusOut)\(/.test(H), false, '不另包函式（既有測試會單獨抽 renderRun／匯出函式跑，多一個相依會壞）');
  const w = ctx.dirWarnRows([{ name: '董事長己', kind: 'none', n: 0 }, { name: '總監辛', kind: 'dup', n: 2 }, { name: '總 監甲', kind: 'loose', n: 0 }, { name: '總監<b>', kind: 'dup_dir', n: 2 }, { name: '董事長壬', kind: 'none', n: 0 }]);
  eq(w.length, 4, '提醒：同名、寫法不同、名單重複各一行；主檔找不到的併成一行');
  eq(w[0].indexOf('總部三個計薪單位的員工設定有 2 位同名，分不出是哪一位，這位照一般同仁顯示（沒有「免打卡」）') > 0 && w[0].indexOf('不會擋鎖定、不影響金額') > 0, true, '同名的提醒字');
  eq(w[1].indexOf('員工設定的姓名寫法跟管理系統不同（空白或全形半形）') > 0, true, '寫法不同的提醒字');
  eq(w[2].indexOf('總監&lt;b&gt;') > 0 && w[2].indexOf('<b>總監<b>') < 0, true, '姓名經過 esc()');
  eq(w[3], '<li style="color:var(--muted)">管理系統總監名單有 2 位在總部三個計薪單位的員工設定找不到同名的人：董事長己、董事長壬（不在這裡發薪就不用處理）</li>', '主檔找不到：灰字一行、列姓名');
  eq(ctx.dirWarnRows([]), [], '沒有提醒 → 不多一行');
  eq(/DIR_WARN=r\.dir_warn\|\|\[\];/.test(H) && /if\(typeof DIR_WARN!=='undefined'&&DIR_WARN\.length\) rows\.push\(\.\.\.dirWarnRows\(DIR_WARN\)\)/.test(H), true, '開頁時從 payroll_month 取 dir_warn；提醒區有才顯示');
  // 背景同步：管理系統有給 directors 才帶
  const sync = grab('syncXmap').replace(/^function/, 'async function');
  const run = async (dzy) => {
    const posts = [];
    const c = { WRITING: 0, writeIdle: async () => {}, XSYNC_MAX_MS: 1, XSUP_FROM: '2099-01', ATT_DIRTY: false, ym: () => '2026-12', loadMonth: async () => {}, Date,
      post: async (a, b) => { posts.push([a, b]); if (a === 'payroll_xmap_get') return { ok: true, synced_at: '' }; if (a === 'payroll_dzy_xmap') return dzy; return { ok: true }; } };
    vm.createContext(c); vm.runInContext(sync.replace('async function syncXmap', 'async function __s'), c);
    await vm.runInContext('__s()', c);
    return posts.filter((p) => p[0] === 'payroll_xmap_set').map((p) => Object.keys(p[1]));
  };
  (async () => {
    eq(await run({ ok: true, rows: [], generated_at: 'g' }), [['rows', 'synced_at']], '背景同步：管理系統沒給 directors（舊版平台）→ 送出的內容跟改版前一樣（只有 rows、synced_at）');
    eq(await run({ ok: true, rows: [], generated_at: 'g', directors: [{ emp_no: 'DZY003', name: '總監甲' }] }), [['rows', 'synced_at', 'directors']], '背景同步：有給 → 一起帶 directors');
    eq(await run({ ok: true, rows: [], generated_at: 'g', directors: 'x' }), [['rows', 'synced_at']], '背景同步：directors 不是陣列 → 不帶');
    console.log(`\n結果：${pass} 過、${fail} 失敗`);
    process.exit(fail ? 1 : 0);
  })();
}
