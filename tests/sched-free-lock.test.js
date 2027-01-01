/**
 * 鎖月「班表查不到」：當月在這個計薪單位沒有任何出勤資料的人不查班表（2026-12-06 主管「照推薦：自動判斷」）
 *   主管硬界線：「會影響薪資金額的都要擋」——只有班表不論排什麼、金額都一樣才放行（Payroll.gs paySchedFree_ 上方註解）。
 *
 * 規則白話：鎖定時「班表查不到」的名單裡，這個人本月在這個單位如果「完全沒有」核定／手填時數、逐日時數、請假、忘刷、遲到早退、曠職、
 *   手填加班、國定假日時數、出勤天數、支援（手填或自動帶入，含還沒核定的天數）、已核准加班單／出差單、本店打卡表任何一筆
 *   （打卡不分狀態、核定、請假登記、待審或已核准的請假／出差／忘打卡單），就不列、不擋；只要有一筆就照舊擋。總監豁免照舊並存。
 *   加班單只看已核准：只有待審或已駁回的加班單＝不算資料、放行（金額只看核定時數與已核准加班單，S8b／S8e 固定這個行為）。
 *   讀不到不放行：這次執行有任何讀表缺頁、自動建表、對照表／手動工時整張空、讀失敗（含被吞的例外）、別家店沒連打卡＝整店不放行（paySchedFreeReadBad_；旗標記在讀表底層 paySheet／payRead／payClockRead）。
 *
 * 手算對照（金山 MZTJS，2026-11，正職主檔：底薪 30,000、職能 3,000、夜間 3,000、績效上限 3,000；伙食內建 0 → 月工資 39,000，加班 1 倍＝39,000÷240＝162.5）：
 *   H1 正職整月 0 資料：底薪 30,000＋績效 3,000＋職能 3,000＋夜間 3,000＝應發 39,000、實付 39,000；班表空白／全上班／全休息／全例假／全國定假日假都一樣 → 放行。
 *   H2 計時（時薪 200，2026-11-01 到職沒年資加給）0 資料：應發 0；班表怎麼排都 0 → 放行。
 *   H3 正職 11/15 離職、在職期間 0 資料：比例 15/30＝0.5 → 15,000＋1,500＋1,500＋1,500＝19,500，加離職月特休未休折算 120 小時×(39,000÷30÷8＝162.5)＝19,500，
 *      應發 39,000；班表怎麼排都一樣 → 放行。
 *   H4 正職只有 11/07（六）核定 8 小時：班表排休息日 H → 休息日出勤 (2×1.34＋6×1.67)×162.5＝2,063.75→2,064，應發 41,064；
 *      排上班日 W → 沒有加班，應發 39,000；排例假 R → 加發一日 39,000÷30＝1,300，應發 40,300。班表會改金額 → 照擋。
 *   H5 計時（時薪 200）只有 11/07 核定 8 小時：H → 1,600＋(2×0.34＋6×0.67)×200＝1,600＋940＝2,540；W → 1,600；R → 1,600＋1,600＝3,200 → 照擋。
 *   H6 正職在六張犁（別的計薪單位、沒有支援對照）打卡 5 天、金山 0 資料：金山應發 39,000（六張犁的時數不進金山）→ 金山放行。
 * 全部虛構門市資料與同仁（測試甲～）；期望值手寫。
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
const NEWP = fs.readFileSync(path.join(AS, 'Payroll.gs'), 'utf8');
const SP = fs.readFileSync(path.join(AS, 'SchedPub.gs'), 'utf8');
// 改版前的基準：固定 commit（開工時的 origin/main，PR #309 merge）
const BASE_COMMIT = '4483deb4450a19d09d3b2d49f1e341f6d00707b3', BASE_SHA1 = '7724e7a3f3e3';
function loadBase() {
  let src;
  try { src = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE_COMMIT + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { throw new Error('取不到比對基準 ' + BASE_COMMIT.slice(0, 7) + '（淺層複製？CI 要 fetch-depth: 0）：' + String(e.message).split('\n')[0]); }
  const sha = crypto.createHash('sha1').update(src).digest('hex');
  if (sha.slice(0, BASE_SHA1.length) !== BASE_SHA1) throw new Error('比對基準內容不對：sha1 ' + sha.slice(0, 12));
  return src;
}
const OLDP = loadBase();

/* ── 班表：T01＝11/01–11/28、T02＝11/29–12/26。預設格子：六 H、日 R、其他 W ── */
const PERIODS = { T01: '2026-11-01', T02: '2026-11-29' };
const addDays = (d, n) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10);
const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
let SEED = 7;
const rnd = () => { SEED = (SEED * 1103515245 + 12345) % 2147483648; return SEED / 2147483648; };
function cellOf(mode, d) {
  if (mode === 'W') return { t: 'W', s: 'S1' };
  if (mode === 'H') return { t: 'H' };
  if (mode === 'R') return { t: 'R' };
  if (mode === 'G') return { t: 'L', l: '國' };
  if (mode === 'X') { const k = Math.floor(rnd() * 5); return [{ t: 'W', s: 'S1' }, { t: 'H' }, { t: 'R' }, { t: 'L', l: '國' }, { t: 'L', l: '特' }][k]; }
  return dow(d) === 6 ? { t: 'H' } : dow(d) === 0 ? { t: 'R' } : { t: 'W', s: 'S1' };
}
/** people：[{code, id, name, mode}]（mode 空白＝預設格子；'NONE'＝不發布） */
function pub(people) {
  const out = {};
  people.forEach((x) => {
    if (x.mode === 'NONE') return;
    Object.keys(PERIODS).forEach((p) => {
      const k = x.code + '|' + p;
      (out[k] = out[k] || { rows: [] }).rows.push({ emp_id: x.id, name: x.name, cells: Array.from({ length: 28 }, (_, i) => cellOf(x.mode, addDays(PERIODS[p], i))) });
    });
  });
  return out;
}
const STORES = () => [
  { code: 'MZTJS', name: '墨竹亭金山', clock_ss_id: 'ck-js', emp_prefix: '', active: 'true', support_group: 'mzt' },
  { code: 'MZTLZL', name: '墨竹亭六張犁', clock_ss_id: 'ck-lzl', emp_prefix: '', active: 'true', support_group: 'mzt' },
  { code: 'HQ', name: '總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'MZTHQ', name: '墨竹亭總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'SSLHQ', name: '小辛辣總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
];
const AP = (date, emp_id, h) => ({ date, emp_id, name: '', periods: '09:00-' + (9 + h) + ':00', approved_hours: h, status_text: '', manager_name: '值班主管', entered_at: date + 'T23:00:00+08:00' });
const EV = (date, emp_id, type, status) => ({ ts: date + (type === 'in' ? 'T09:00:00+08:00' : 'T17:00:00+08:00'), emp_id, name: '', type, status: status || 'ok', device_id: 'd1' });
const RQ = (o) => Object.assign({ id: 'RQ' + Math.floor(rnd() * 1e9), kind: 'leave', status: 'approved', date: '2026-11-10', emp_id: 'Z01', name: '測試零', hours: 8, leave_type: '特休', reason: '', voided_at: '', mirror_src: '' }, o);
const HOLROWS = () => [
  { ym: '2026-10', red_days: 10, note: '', dates: '2026-10-09', store: '' },
  { ym: '2026-11', red_days: 9, note: '', dates: '', store: '' },
  { ym: '2026-12', red_days: 9, note: '', dates: '2026-12-25', store: '' },
];
const R0 = (id, name) => ({ emp_id: id, name, active: 'true' });

/** 金山一個月：N01＝參考同仁（班表齊全、11/02 核定 8 小時）；Z01＝測試零（主角，預設 0 資料、班表沒發布） */
function scene(over) {
  over = over || {};
  const master = over.master || [
    ftEmp({ emp_id: 'N01', name: '測試甲', store: 'MZTJS' }),
    ftEmp({ emp_id: 'Z01', name: '測試零', store: 'MZTJS' }),
  ].concat(over.moreMaster || []);
  const people = over.pub || [{ code: 'mztjs', id: 'N01', name: '測試甲' }, { code: 'mztjs', id: 'Z01', name: '測試零', mode: over.zMode || 'NONE' }].concat(over.morePub || []);
  const js = Object.assign({ roster: [R0('N01', '測試甲'), R0('Z01', '測試零')], events: [], leave: [], requests: [], approved: [AP('2026-11-02', 'N01', 8)] }, over.js || {});
  const clock = { MZTJS: js, MZTLZL: Object.assign({ roster: [], events: [], leave: [], requests: [], approved: [] }, over.lzl || {}) };
  if (over.hq) clock.MZTHQ = over.hq;
  const data = { master, xmap: over.xmap || [], store: STORES(), holiday: HOLROWS(), config: [], run: [], item: [], input: over.input || [], bonus: over.bonus || [], audit: [],
    leave_type: [], leave_span: [], leave_event: [], cost_snapshot: [] };
  return { data, clock, pub: pub(people), elec: over.elec || null };
}
function env(sc, opt) {
  opt = opt || {};
  const s = load({ data: J(sc.data), clock: J(sc.clock), today: '2026-12-08', now: '2026-12-08T10:00:00+08:00', payrollSrc: (opt.src || NEWP) + '\n' + SP });
  s.__PUB = J(sc.pub || {}); s.__PROPS = Object.assign({}, opt.props || {});
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)};
    PropertiesService = { getScriptProperties: function () { return {
      getProperty: function (k) { return Object.prototype.hasOwnProperty.call(__PROPS, k) ? __PROPS[k] : null; },
      setProperty: function (k, v) { __PROPS[k] = String(v); } }; } };
    schedPubLoad_ = function () { return JSON.parse(JSON.stringify(__PUB)); };
    getSS = function () { return { getSheetByName: function () { return {}; } }; };   // 薪資分頁都在（正式環境頁面載入就建齊）；讀格子照 payroll-vm 的 payRead 替身`, s);
  if (sc.elec) { s.__ELEC = J(sc.elec); vm.runInContext('payHolEmpRows_ = function () { return PAY_ELEC_PIN_ || JSON.parse(JSON.stringify(__ELEC)); };', s); }
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
  return s;
}
const ST = 'MZTJS', YM = '2026-11';
const calc = (s, st, extra) => s.post('handlePayrollCalc', Object.assign({ ym: YM, store: st || ST }, extra || {}));
const lock = (s, st) => s.post('handlePayrollFinalize', { ym: YM, store: st || ST, lock: true, operator: '測試' });
const ids = (r) => (r.list || []).map((x) => x.emp_id);
const byId = (r, id) => (r.results || []).find((x) => x.emp_id === id) || null;
const money = (r) => r ? { gross: r.gross, deduction: r.deduction, net: r.net, earn: r.earn, ded: r.ded } : null;
/** 算一次＋鎖一次：回 { c: 試算回應, r: 鎖定回應, run, item, audit } */
function calcLock(sc, opt) {
  const s = env(sc, opt);
  const c = calc(s, opt && opt.st);
  const r = lock(s, opt && opt.st);
  return { s, c, r, run: s.__DATA.run, item: s.__DATA.item, audit: s.__DATA.audit, snap: s.__DATA.cost_snapshot };
}

console.log('══ 拿掉本功能（helpers/strip-sched-free）＝4483deb 逐位元組相同 ══');
{
  const strip = require('./helpers/strip-sched-free');
  eq([strip(require('./helpers/strip-health-dep')(NEWP)) === OLDP, strip(OLDP) === OLDP], [true, true], 'strip-sched-free 拿掉後跟 4483deb 逐位元組相同；已是舊寫法原樣回傳（別支「跟舊基準比」的守門測試靠這個 helper）');
  let threw = false; try { strip(NEWP.replace('    LOCK_FREE = stale.free || null;\n', '')); } catch (e) { threw = true; }
  eq(threw, true, 'strip-sched-free：只剩一部分改動 → 丟錯，不靜靜放過');
}

console.log('\n══ 純函式 paySchedFree_：每一種資料單獨出現都不放行 ══');
{
  const s = env(scene());
  const F = (att, x) => s.call('paySchedFree_', J(att), J(x || {}));
  const D0 = { dates: ['2026-11-01'], sched: {}, day_h: {}, day_leave: {}, hol: {}, manual_sup_h: 0 };
  const base = () => ({ hours: 0, extra_ot: 0, support: [], leaves: {}, bonuses: [{ amount: 5000 }], custom_add_amt: 1200, custom_ded_amt: 300, wage_override: 210, dorm_override: 0,
    annual: { payout_ym: YM, payout_h: 40 }, daily: J(D0) });
  eq(F(base()), true, '沒有任何出勤資料（只有獎金、自訂加扣、本月時薪、宿舍、特休折算）→ 放行');
  const one = [
    ['hours', 1], ['extra_ot', 1], ['holiday_h', 1], ['work_days', 1], ['personal_h', 1], ['sick_h', 1], ['menstrual_h', 1], ['disaster_h', 1], ['annual_h', 1],
    ['deduct_days', 1], ['forget_punch', 1], ['forget_day', 1], ['late_min', 1], ['early_min', 1], ['trip_meal_days', 1], ['elec_h', 1], ['comp_xsup_h', 1],
    ['xsup_late_min', 1], ['xsup_early_min', 1], ['xsup_deduct_days', 1], ['xsup_forget_day', 1], ['xsup_forget_punch', 1], ['hours', -1],
    ['attend_void', true], ['kz_void', true], ['comp_xerr', true], ['kz_days', [{ date: '2026-11-03', h: 8 }]], ['menstrual_times', [4]], ['trip_noform', ['2026-11-03']],
    ['leaves', { comp: 2 }], ['support', [{ store: '六張犁', hours: 0 }]],
  ];
  const got = one.map(([k, v]) => { const a = base(); a[k] = v; return F(a); });
  eq(got.every((x) => x === false), true, `att 單一欄位有值（${one.length} 種：${one.map((x) => x[0]).join('、')}）→ 一律不放行`);
  const dl = [['day_h', { '2026-11-03': 0.25 }], ['day_leave', { '2026-11-03': 4 }], ['manual_sup_h', 2]].map(([k, v]) => { const a = base(); a.daily[k] = v; return F(a); });
  eq(dl, [false, false, false], '逐日時數、逐日請假、沒日期的支援時數 → 不放行');
  eq([F(base(), { forms: [{ ot: { '2026-11-03': 2 }, trip: {} }] }), F(base(), { forms: [null, { ot: {}, trip: { '2026-11-03': true } }] }), F(base(), { forms: [{ ot: {}, trip: {} }] })],
    [false, false, true], '加班單、出差單（任一份）→ 不放行；空的那份不算');
  const row = (o) => Object.assign({ code: 'MZTLZL', hours: 0, pending_days: 0, late_min: 0, early_min: 0 }, o);
  eq([F(base(), { xsup: { stores: [row({ hours: 3 })] } }), F(base(), { xsup: { stores: [row({ pending_days: 1 })] } }), F(base(), { xsup: { cross: [row({ late_min: 5 })] } }),
      F(base(), { xsup: { stores: [row({ forget_cards: 1 })] } }), F(base(), { xsup_pending: true }), F(base(), { xsup_dup: true }), F(base(), { xsup: { stores: [row({})], cross: [row({})] } })],
    [false, false, false, false, false, false, true], '支援帶入：有時數、待核定、跨品牌遲到、忘刷、待核定清單、重複帳號 → 不放行；對照在但整月全 0 → 放行');
  eq(['punch', 'ap', 'lv', 'rq'].map((k) => F(base(), { facts: [undefined, { [k]: { '2026-11-03': 1 } }] })), [false, false, false, false], '打卡表事實（打卡、核定、請假登記、申請單）任一筆 → 不放行');
  eq([F(base(), { unknown: true }), F(base(), { support_error: true })], [false, false], '資料讀不到、支援欄壞掉 → 不放行');
  eq(J(s.call('paySchedFreeSkip_', [{ emp_id: 'A' }, { emp_id: 'B ' }, { emp_id: 'C' }], { A: true, B: true, C: false })), [{ emp_id: 'C' }], 'paySchedFreeSkip_：只拿掉 free＝true 的工號');
  eq([J(s.call('paySchedFreeSkip_', [{ emp_id: 'A' }], null)), J(s.call('paySchedFreeSkip_', [{ emp_id: 'A' }], {}))], [[{ emp_id: 'A' }], [{ emp_id: 'A' }]], 'paySchedFreeSkip_：沒有重算結果＝照舊全擋');
}

console.log('\n══ ① 當月零資料 → 跳過（改版前擋）══');
{
  const sc = scene();
  const A = calcLock(sc, { src: OLDP }), B = calcLock(sc);
  eq([A.r.error, ids(A.r)], ['sched_missing', ['Z01']], '前提（改版前 4483deb）：測試零 0 資料、整月查不到班表 → 擋');
  eq([B.r.ok, B.r.error, B.r.status], [true, undefined, 'final'], '①本版：測試零本月在金山沒有任何出勤資料 → 不查班表，鎖定成功');
  const z = byId(B.c, 'Z01');
  eq([z.ot_info.sched_free, z.ot_info.missing.length, z.gross, z.net], [true, 30, 39000, 39000], 'H1 手算：測試零應發 39,000、實付 39,000；草稿標 sched_free（30 天查不到照樣列在提醒）');
  eq(byId(B.c, 'N01').ot_info.sched_free, undefined, '班表齊全的測試甲不標 sched_free');
  eq([B.run.every((x) => x.status === 'final'), JSON.stringify(money(byId(A.c, 'Z01'))) === JSON.stringify(money(z))], [true, true], '鎖定後全部 final；測試零金額跟改版前算出的完全相同');
}

console.log('\n══ ② 只要有一筆資料 → 照擋 ══');
{
  const cases = [
    ['一筆打卡（狀態 ok、還沒核定）', { js: { events: [EV('2026-11-05', 'Z01', 'in'), EV('2026-11-05', 'Z01', 'out')] } }],
    ['一筆被擋的打卡（新手機待核准）', { js: { events: [EV('2026-11-05', 'Z01', 'in', 'blocked')] } }],
    ['一筆核定（0.5 小時）', { js: { approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-05', 'Z01', 0.5)] } }],
    ['一筆核定 0 小時（主管核定請假日）', { js: { approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-05', 'Z01', 0)] } }],
    ['一筆請假登記（特休 8 小時，全薪不扣錢）', { js: { leave: [{ '日期': '2026-11-05', '姓名': '測試零', '假別': '特休', '時數': 8 }] } }],
    ['一張已核准請假單（還沒登記）', { js: { requests: [RQ({ kind: 'leave' })] } }],
    ['一張待審請假單', { js: { requests: [RQ({ kind: 'leave', status: 'pending' })] } }],
    ['一張已核准加班單', { js: { requests: [RQ({ kind: 'ot', hours: 2 })] } }],
    ['一張已核准出差單', { js: { requests: [RQ({ kind: 'trip', hours: 8 })] } }],
    ['一張忘打卡單', { js: { requests: [RQ({ kind: 'miss', status: 'pending', miss_type: 'in' })] } }],
    ['手填工時 80 小時（沒有逐日資料）', { input: [{ ym: YM, store: 'MZTJS', emp_id: 'Z01', hours: 80, support: '', custom_add_more: '', hours_manual: '1' }] }],
    ['手填支援一列', { input: [{ ym: YM, store: 'MZTJS', emp_id: 'Z01', hours: 0, support: JSON.stringify([{ store: '墨竹亭六張犁', code: 'MZTLZL', hours: 8, rate: 200 }]), custom_add_more: '' }] }],
    ['手填加班 2 小時', { input: [{ ym: YM, store: 'MZTJS', emp_id: 'Z01', hours: 0, extra_ot: 2, support: '', custom_add_more: '' }] }],
    ['主檔工號 Z01、打卡名冊同名的人是 Z09 且有核定（工號對不上）', { js: { roster: [R0('N01', '測試甲'), R0('Z09', '測試零')], approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-06', 'Z09', 8)] } }],
  ];
  cases.forEach(([lb, over]) => {
    const B = calcLock(scene(over));
    eq([B.r.error, ids(B.r), !!(byId(B.c, 'Z01') || { ot_info: {} }).ot_info.sched_free], ['sched_missing', ['Z01'], false], '②' + lb + ' → 照擋（不標 sched_free）');
  });
}

{   // 同一計薪單位同一工號兩列（主檔打錯：測試舊、測試零都填 Z01），只要有一列不是零資料就不放行（有資料那列排前面，防「後蓋前」）
  const m = [ftEmp({ emp_id: 'N01', name: '測試甲', store: 'MZTJS' }), ftEmp({ emp_id: 'Z01', name: '測試舊', store: 'MZTJS' }),
    ftEmp({ emp_id: 'Z01', name: '測試零', store: 'MZTJS' })];
  const sc = scene({ master: m, js: { roster: [R0('N01', '測試甲'), R0('Z01', '測試零'), R0('Z77', '測試舊')], events: [EV('2026-11-03', 'Z77', 'in', 'blocked')] } });
  const D = calcLock(sc);   // 2027-01-02 起：同編號兩列在試算就擋（tests/dup-empid-gate.test.js）
  eq([D.c.error, D.r.ok, D.run.length], ['master_dup_emp', false, 0], '②同工號兩列 → 試算直接說編號重複、不寫草稿，鎖不起來');
  // 把那道擋拿掉，這裡原本守的「不放行」仍然要成立
  const B = calcLock(sc, { src: NEWP + '\npayDupEmp_ = function () { return []; };\n' });
  eq([B.r.error, ids(B.r)], ['sched_missing', ['Z01', 'Z01']], '②同工號兩列、其中一列有資料（名冊同名帳號有打卡）→ 兩列都照擋');
}

console.log('\n══ 已知行為：只有待審／已駁回的加班單 → 不算資料、放行（金額只看核定時數與已核准加班單）══');
{
  const z0 = (sc0, md) => { const sc = J(sc0); sc.pub = pub([{ code: 'mztjs', id: 'N01', name: '測試甲' }, { code: 'mztjs', id: 'Z01', name: '測試零', mode: md }]); return byId(calc(env(sc), ST, { dry_run: true }), 'Z01'); };
  const modes7 = ['NONE', 'W', 'H', 'R', 'G', 'X', 'D'];
  const ref = JSON.stringify(money(z0(scene(), 'NONE')));   // 同一個人完全沒有單據時的金額
  [['S8b', '只有一張待審加班單（11/07 2 小時）', 'pending'], ['S8e', '只有一張已駁回加班單（11/07 2 小時）', 'rejected']].forEach(([tag, lb, stt]) => {
    const sc0 = scene({ js: { requests: [RQ({ kind: 'ot', status: stt, date: '2026-11-07', hours: 2 })] } });
    const B = calcLock(sc0);
    const z = byId(B.c, 'Z01');
    const outs = modes7.map((md) => JSON.stringify(money(z0(sc0, md))));
    eq([B.r.ok, B.r.error, z.ot_info.sched_free, z.gross, outs.every((m) => m === outs[0]), outs[0] === ref],
      [true, undefined, true, 39000, true, true],
      `${tag} ${lb} → 放行、鎖定成功；${modes7.length} 種班表（空、全上班、全休息、全例假、全國定假日假、隨機、預設）金額逐項相同，也跟沒有這張單時相同（應發 39,000）`);
  });
}

console.log('\n══ 讀不到不放行：旗標記在讀表底層（送審第一～三輪：缺頁、自動建表、整張空、讀失敗、沒連打卡）══');
{
  /* 換回 Payroll.gs 原文的讀表底層（payClockRead、paySheet、payRead；payroll-vm 預設把它們換成直接讀 __CLOCK／__DATA），只把「開試算表」換成假的：
     o.cm＝打卡表分頁不存在（'店|分頁'）、o.ct＝讀這張打卡分頁丟例外、o.cn＝這家店沒連打卡（payClockSS soft 回 null）、
     o.pm＝薪資分頁不存在（paySheet 會建）、o.pt＝讀這張薪資分頁丟例外。選舉假名單分頁照正式環境預設「還沒建」。src＝要切出底層程式的版本。
     payHasClock 也換回原文（看門市表有沒有打卡試算表 ID；payroll-vm 預設一律 true）。 */
  const cut = (src, a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('切不到 ' + a); return src.slice(i, j); };
  const realIO = (s, src, o) => {
    o = o || {};
    s.__CM = o.cm || {}; s.__CT = o.ct || {}; s.__CN = o.cn || {}; s.__PM = Object.assign({ hol_emp: true }, o.pm || {}); s.__PT = o.pt || {}; s.__MADE = {};
    vm.runInContext(`
      payClockSS = function (store, soft) { var c = payStore(store), row = payStoreRow(c);   // 跟原文一樣看門市表：不是預設店又沒有打卡試算表 ID＝沒連打卡
        if (__CN[c] || (c !== PAY_DEFAULT_STORE && !(row && String(row.clock_ss_id || '')))) { if (soft) return null; throw new Error('沒連打卡 ' + c); }
        return { getSheetByName: function (n) { if (__CT[c + '|' + n]) throw new Error('讀不到 ' + c + '|' + n);
          return __CM[c + '|' + n] ? null : { __rows: ((__CLOCK[c] || {})[n] || []) }; } }; };
      var __KIND = {}; Object.keys(PAY_SHEET_NAME).forEach(function (k) { __KIND[PAY_SHEET_NAME[k]] = k; });
      var __SS = { getSheetByName: function (name) { var k = __KIND[name]; if (__PT[k]) throw new Error('讀不到 ' + name);
          if (__PM[k] && !__MADE[k]) return null; return { __kind: k }; },
        insertSheet: function (name) { var k = __KIND[name]; __MADE[k] = true; return { __kind: k, __made: true, getRange: function () { return { setValues: function () {} }; }, setFrozenRows: function () {} }; } };
      getSS = function () { return __SS; };
      payEnsureCols_ = function () {};
      readSheetAsObjects = function (sh) {
        if (sh.__rows) return { rows: sh.__rows.map(function (r) { return Object.assign({}, r); }) };
        var rows = (sh.__made || __MADE[sh.__kind]) ? [] : (__DATA[sh.__kind] || []);
        return { rows: rows.map(function (r) { return Object.assign({}, r); }), headers: PAY_SHEETS[sh.__kind] };
      };
      var __RA = payReplaceAll, __AP = payAppend;
      payReplaceAll = function (k, rows) { __RA(k, rows); delete PAY_READ_CACHE[k]; delete PAY_RAW_CACHE[k]; };
      payAppend = function (k, rows) { __AP(k, rows); delete PAY_READ_CACHE[k]; delete PAY_RAW_CACHE[k]; };
    ` + cut(src, 'function payHasClock(', '/** 取該門市的打卡試算表') + cut(src, 'function payClockRead(', '/** 這張分頁是不是「試算表開得起來但分頁不存在」') + cut(src, 'function paySheet(kind) {', 'function ensurePayrollSheets()')
      + cut(src, 'function payRead(kind) {', 'function payHdrSame_('), s);
    return s;
  };
  const V = (pairs) => pairs.reduce((t, [a, b]) => { if (t.split(a).length !== 2) throw new Error('對照版本切不到：' + a); return t.replace(a, b); }, NEWP);
  const NOGATE = V([['function paySchedFreeReadBad_(st) {', 'function paySchedFreeReadBad_(st) { return false;']]);
  const F = {   // 「拿掉底層旗標」的對照版本（各只拿掉一種）
    pay: V([["    PAY_SF_READ_BAD['created|' + kind] = true;", ''], ["if (!rows.length && PAY_SF_NONEMPTY_[kind]) PAY_SF_READ_BAD['empty|' + kind] = true;", '']]),
    readerr: V([["catch (e) { PAY_SF_READ_BAD['readerr|' + kind] = true; throw e; }", 'catch (e) { throw e; }']]),
    miss: V([['  else if (!sh) PAY_CLOCK_MISSING[key] = true;', '  else if (!sh) {}']]),
    clockerr: V([["catch (e) { PAY_SF_READ_BAD['clockerr|' + key] = true; throw e; }", 'catch (e) { throw e; }']]),
    nolink: V([["  if (!ss) PAY_SF_READ_BAD['nolink|' + payStore(store)] = true;", '  if (!ss) {}']]),
    store: V([['var PAY_SF_NONEMPTY_ = { xmap: 1, input: 1, store: 1 };', 'var PAY_SF_NONEMPTY_ = { xmap: 1, input: 1 };']]),
    tail: V([['  if (SF_CTX && paySchedFreeReadBad_(st)) results.forEach(function (r) { if (r.ot_info && r.ot_info.sched_free) delete r.ot_info.sched_free; });\n', '']]),
  };
  const run = (sc, src, o, pre) => {
    const s = realIO(env(sc, { src }), src, o);
    if (pre) vm.runInContext(pre, s);
    const c = calc(s), r = lock(s);
    return { c, r, z: byId(c, 'Z01'), miss: J(vm.runInContext('PAY_CLOCK_MISSING', s)), bad: J(vm.runInContext('PAY_SF_READ_BAD', s)) };
  };
  const freed = (x) => x.r.ok === true || (x.z && x.z.ot_info && x.z.ot_info.sched_free === true);
  const blocked = (x) => x.r.ok !== true && !(x.z && x.z.ot_info && x.z.ot_info.sched_free);
  // 正式環境的樣子：對照表、手動工時都有別人的列（整張空＝讀不到）
  const XN = { emp_no: 'DZY100', pay_store: 'MZTJS', acct_store: 'MZTJS', emp_id: 'N01', state: 'confirmed', not_support: '' };
  const IN = { ym: '2026-10', store: 'MZTJS', emp_id: 'N01', hours: 0, support: '', custom_add_more: '', custom_add_label: '補發', custom_add_amt: 100 };
  const XZ = [{ emp_no: 'DZY900', pay_store: 'MZTJS', acct_store: 'MZTJS', emp_id: 'Z01', state: 'confirmed', not_support: '' },
              { emp_no: 'DZY900', pay_store: 'MZTJS', acct_store: 'MZTLZL', emp_id: 'L09', state: 'confirmed', not_support: '' }];
  const LZ = { roster: [R0('L09', '測試零')], approved: [AP('2026-11-04', 'L09', 8)], events: [] };
  const norm = (over) => { const sc = scene(over); if (!(over && over.xmap)) sc.data.xmap = [XN]; if (!(over && over.input)) sc.data.input = [IN]; return sc; };

  {   // 分頁全在：正常試算不會誤觸旗標；正式讀法跟測試讀法結果相同
    const sc = norm();
    const A = run(sc, NEWP), s = env(sc), B = { c: calc(s), r: lock(s) };
    eq([A.r.ok, A.z.ot_info.sched_free, A.bad, A.miss, JSON.stringify(A.c) === JSON.stringify(B.c), JSON.stringify(A.r) === JSON.stringify(B.r)],
      [true, true, {}, {}, true, true], '分頁全在（選舉假名單分頁照正式環境「還沒建」）：沒有任何旗標，零資料照樣放行；試算、鎖定回應跟測試讀法逐位元組相同');
  }
  const cases = [
    // [類別, 說明, 情境, 讀表設定, 拿掉底層旗標的版本, 應記的旗標]
    ['paySheet 自動建表', '支援對照 payroll_xmap 分頁不見（試算時 paySheet 建一張空表）；測試零在六張犁的帳號 L09 有 8 小時核定', norm({ xmap: XZ, lzl: LZ }), { pm: { xmap: true } }, F.pay, 'created|xmap'],
    ['payRead 整張空', '支援對照已被頁面載入重建成只有表頭的空表；L09 有 8 小時核定', norm({ xmap: [], lzl: LZ }), {}, F.pay, 'empty|xmap'],
    ['payRead 整張空', '手動工時 payroll_input 被重建成空表（測試零手填的 80 小時不見）', norm({ input: [] }), {}, F.pay, 'empty|input'],
    ['payRead 整張空', '門市表 payroll_store 被重建成空表（本店找不到自己的列＝被當成沒連打卡；測試零 11/07 在本店核定 8 小時）',
      (() => { const sc = norm({ js: { approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-07', 'Z01', 8)] } }); sc.data.store = []; return sc; })(), {}, F.store, 'empty|store'],
    ['payRead 讀失敗（被吞）', '支援對照讀取丟例外（payXsupData_ 吞掉當成沒有對照）；L09 有 8 小時核定', norm({ xmap: XZ, lzl: LZ }), { pt: { xmap: true } }, F.readerr, 'readerr|xmap'],
    ['payClockRead 缺頁', '本店 requests 分頁不見（裡面有測試零一張已核准加班單）', norm({ js: { requests: [RQ({ kind: 'ot', hours: 2 })] } }), { cm: { 'MZTJS|requests': true } }, F.miss, 'MZTJS|requests'],
    ['payClockRead 缺頁', '本店 events 分頁不見（裡面有測試零的打卡）', norm({ js: { events: [EV('2026-11-05', 'Z01', 'in'), EV('2026-11-05', 'Z01', 'out')] } }), { cm: { 'MZTJS|events': true } }, F.miss, 'MZTJS|events'],
    ['payClockRead 缺頁', '本店 approved 分頁不見（測試零 11/07 核定 8 小時）', norm({ js: { approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-07', 'Z01', 8)] } }), { cm: { 'MZTJS|approved': true } }, F.miss, 'MZTJS|approved'],
    ['payClockRead 缺頁', '本店 leave 分頁不見（測試零一筆特休登記）', norm({ js: { leave: [{ '日期': '2026-11-05', '姓名': '測試零', '假別': '特休', '時數': 8 }] } }), { cm: { 'MZTJS|leave': true } }, F.miss, 'MZTJS|leave'],
    ['payClockRead 缺頁', '本店 roster 分頁不見（名冊同名的 Z09 有核定）', norm({ js: { roster: [R0('N01', '測試甲'), R0('Z09', '測試零')], approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-06', 'Z09', 8)] } }), { cm: { 'MZTJS|roster': true } }, F.miss, 'MZTJS|roster'],
    ['payClockRead 缺頁', '支援店六張犁 approved 分頁不見（L09 有 8 小時核定）', norm({ xmap: XZ, lzl: LZ }), { cm: { 'MZTLZL|approved': true } }, F.miss, 'MZTLZL|approved'],
    ['payClockRead 讀失敗（被吞）', '鏡像來源六張犁 requests 讀取丟例外（payRequestsFor_ 吞掉）；測試零 10 月在六張犁打過卡、11 月只在那裡開了一張待審請假單',
      norm({ js: { approved: [AP('2026-11-02', 'N01', 8), Object.assign(AP('2026-10-20', 'Z01', 8), { mirror_src: 'MZTLZL' })] }, lzl: { requests: [RQ({ kind: 'leave', status: 'pending', date: '2026-11-12' })] } }),
      { ct: { 'MZTLZL|requests': true } }, F.clockerr, 'clockerr|MZTLZL|requests'],
    ['payClockSS 沒連打卡（別的店）', '支援店六張犁沒連打卡（門市設定的打卡試算表 ID 被清掉）；對照說測試零在那裡有帳號', norm({ xmap: XZ, lzl: LZ }), { cn: { MZTLZL: true } }, F.nolink, 'nolink|MZTLZL'],
  ];
  cases.forEach(([cat, lb, sc, o, srcNoFlag, key]) => {
    const H = run(sc, NOGATE, o), U = run(sc, srcNoFlag, o), B = run(sc, NEWP, o);
    const has = (x) => key.indexOf('|') > 0 && /^(created|empty|readerr|clockerr|nolink)\|/.test(key) ? x.bad[key] === true : x.miss[key] === true;
    eq([freed(H), freed(U), has(B), blocked(B)], [true, true, true, true], `${cat}：${lb} → 拿掉關卡、或只拿掉這個底層旗標都會被當零資料放行；本版記 ${key}、不標 sched_free、鎖不了`);
  });
  {   // 計薪單位自己沒連打卡（手動輸入模式）：不算讀不到，零資料照樣放行
    const sc = norm();
    const s = realIO(env(sc), NEWP, { cn: { MZTJS: true } });
    vm.runInContext("payHasClock = function (st) { return payStore(st) !== 'MZTJS'; };", s);
    const c = calc(s), r = lock(s), bad = J(vm.runInContext('PAY_SF_READ_BAD', s));
    eq([r.ok, byId(c, 'Z01').ot_info.sched_free, bad], [true, true, { 'nolink|MZTJS': true }], '計薪單位自己沒連打卡（手動輸入模式）：記 nolink 但不算讀不到，零資料照樣放行');
  }
  {   // 試算收尾：逐人標完 sched_free 之後才遇到缺頁（模擬：逐人計算一結束就有一張分頁讀不到）→ 草稿也不留標記，跟鎖定判斷一致
    const pre = "var __TM = payTmMark_; payTmMark_ = function (k) { if (k === 'calc.per_emp') PAY_CLOCK_MISSING['MZTLZL|requests'] = true; return __TM.apply(this, arguments); };";
    const sc = norm();
    const U = run(sc, F.tail, {}, pre), B = run(sc, NEWP, {}, pre);
    eq([U.z.ot_info.sched_free, U.r.ok === true, B.z.ot_info.sched_free, B.r.ok === true, B.r.error], [true, false, undefined, false, 'sched_missing'],
      '試算收尾：逐人標完之後才讀到缺頁 → 拿掉收尾清除時草稿留著 sched_free（鎖定卻擋，兩邊不一致）；本版收尾清掉，草稿與鎖定一致都擋');
  }
}

console.log('\n══ ③ 跨店 ══');
{
  // 六張犁是別的計薪單位：測試零在那邊有自己的帳號 L09、打卡 5 天，但沒有支援對照（不會帶進金山薪資）→ 金山 0 資料 → 金山放行
  const lzlAp = ['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-10'].map((d) => AP(d, 'L09', 8));
  const sc = scene({ lzl: { roster: [R0('L09', '測試零')], approved: lzlAp, events: [] } });
  const A = calcLock(sc, { src: OLDP }), B = calcLock(sc);
  eq([A.r.error, B.r.ok], ['sched_missing', true], '③別店有打卡、沒有支援對照：改版前擋，本版金山放行');
  eq([byId(B.c, 'Z01').gross, JSON.stringify(money(byId(A.c, 'Z01'))) === JSON.stringify(money(byId(B.c, 'Z01')))], [39000, true], 'H6 手算：金山應發 39,000（六張犁時數不進金山），跟改版前相同');
  // 同組支援對照（打卡在六張犁、薪資由金山發）→ 那幾天的時數會帶進金山、逐日加班看金山班表 → 照擋
  const xmap = [
    { emp_no: 'DZY900', pay_store: 'MZTJS', acct_store: 'MZTJS', emp_id: 'Z01', state: 'confirmed', not_support: '' },
    { emp_no: 'DZY900', pay_store: 'MZTJS', acct_store: 'MZTLZL', emp_id: 'L09', state: 'confirmed', not_support: '' },
  ];
  const B2 = calcLock(scene({ xmap, lzl: { roster: [R0('L09', '測試零')], approved: lzlAp, events: [] } }));
  eq([B2.r.error, ids(B2.r), byId(B2.c, 'Z01').support_hours], ['sched_missing', ['Z01'], 40], '③支援對照帶入 40 小時 → 照擋');
  // 有支援對照、但六張犁只有還沒核定的打卡 → 照擋（核定後就會進金山薪資）
  const B3 = calcLock(scene({ xmap, lzl: { roster: [R0('L09', '測試零')], approved: [], events: [EV('2026-11-05', 'L09', 'in'), EV('2026-11-05', 'L09', 'out')] } }));
  eq([B3.r.error, ids(B3.r)], ['sched_missing', ['Z01']], '③支援帳號只有還沒核定的打卡 → 照擋');
  // 有支援對照、六張犁整月沒有任何東西 → 放行
  const B4 = calcLock(scene({ xmap, lzl: { roster: [R0('L09', '測試零')], approved: [], events: [] } }));
  eq([B4.r.ok, byId(B4.c, 'Z01').gross], [true, 39000], '③有支援對照但支援帳號整月沒資料 → 放行，應發 39,000');
}

console.log('\n══ ④ 月中離職 ══');
{
  const m = [ftEmp({ emp_id: 'N01', name: '測試甲', store: 'MZTJS' }), ftEmp({ emp_id: 'Z01', name: '測試零', store: 'MZTJS', leave_date: '2026-11-15' })];
  const A = calcLock(scene({ master: m }), { src: OLDP }), B = calcLock(scene({ master: m }));
  eq([A.r.error, (A.r.list || [])[0] && A.r.list[0].days], ['sched_missing', 15], '前提（改版前）：11/15 離職、在職 15 天都查不到 → 擋');
  const z4 = byId(B.c, 'Z01');
  eq([B.r.ok, z4.earn.map((x) => [x.item_key, x.amount]), z4.gross, z4.ot_info.sched_free],
    [true, [['base_salary', 15000], ['attend_bonus', 1500], ['skill_allow', 1500], ['night_allow', 1500], ['annual_payout', 19500]], 39000, true], '④在職期間 0 資料 → 放行；H3 手算：底薪 15,000＋績效 1,500＋職能 1,500＋夜間 1,500＋特休折算 19,500＝39,000');
  const B2 = calcLock(scene({ master: m, js: { approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-10', 'Z01', 8)] } }));
  eq([B2.r.error, ids(B2.r)], ['sched_missing', ['Z01']], '④在職期間有一天核定 → 照擋');
  const m3 = m.map((x) => x.emp_id === 'Z01' ? Object.assign({}, x, { leave_date: '2026-11-15' }) : x);
  const B3 = calcLock(scene({ master: m3, js: { approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-20', 'Z01', 8)] } }));
  eq([B3.r.error, ids(B3.r)], ['sched_missing', ['Z01']], '④離職日之後還有核定（資料有就算）→ 照擋');
}

console.log('\n══ ⑤ 總監豁免行為不變 ══');
{
  const DIRS = [{ emp_no: 'DZY003', name: '總監甲', title: 'odir', unit: 'mzt-hq' }];
  const props = { PAY_DIR_LIST: JSON.stringify({ synced_at: '2026-12-01T10:00:00.000Z', rows: DIRS }) };
  const hqScene = (dirAp) => scene({
    master: [ftEmp({ emp_id: 'D01', name: '總監甲', store: 'MZTHQ' }), ftEmp({ emp_id: 'N02', name: '測試乙', store: 'MZTHQ' })],
    pub: [{ code: 'mzthq', id: 'N02', name: '測試乙' }],
    hq: { roster: [R0('D01', '總監甲'), R0('N02', '測試乙')], events: [], leave: [], requests: [], approved: [AP('2026-11-02', 'N02', 8)].concat(dirAp ? [AP('2026-11-03', 'D01', 8)] : []) },
  });
  for (const [lb, dirAp] of [['總監有核定時數', true], ['總監 0 資料', false]]) {
    const sc = hqScene(dirAp);
    const A = calcLock(sc, { src: OLDP, props, st: 'MZTHQ' }), B = calcLock(sc, { props, st: 'MZTHQ' });
    eq([A.r.ok, B.r.ok], [true, true], `⑤${lb}：改版前、本版都放行（總監豁免）`);
    const strip = (rows) => J(rows).map((r) => { if (r.ot_info) { const o = JSON.parse(r.ot_info); delete o.sched_free; r.ot_info = JSON.stringify(o); } return r; });
    eq([JSON.stringify(strip(B.run)) === JSON.stringify(strip(A.run)), JSON.stringify(B.item) === JSON.stringify(A.item), JSON.stringify(B.r) === JSON.stringify(A.r)], [true, true, true], `⑤${lb}：定案 run（除 sched_free 標記）、明細、鎖定回應跟改版前逐字相同`);
  }
  // 名單沒有：有資料的總監照擋（本包不放寬有資料的人）
  const B = calcLock(hqScene(true), { st: 'MZTHQ' });
  eq([B.r.error, ids(B.r)], ['sched_missing', ['D01']], '⑤沒有總監名單、總監甲有核定 → 照擋（跟改版前一樣）');
  const A = calcLock(hqScene(true), { src: OLDP, st: 'MZTHQ' });
  eq(JSON.stringify(B.r) === JSON.stringify(A.r), true, '⑤同上，鎖定回應跟改版前逐字相同');
}

console.log('\n══ ⑥ 班表齊全的人：跟改版前逐位元組相同 ══');
{
  const worlds = [
    ['只有參考同仁', scene({ zMode: 'D' })],
    ['零資料但班表齊全', scene({ zMode: 'W' })],
    ['有核定、請假、加班單、支援對照帶入', scene({
      zMode: 'D',
      xmap: [{ emp_no: 'DZY900', pay_store: 'MZTJS', acct_store: 'MZTJS', emp_id: 'Z01', state: 'confirmed', not_support: '' },
             { emp_no: 'DZY900', pay_store: 'MZTJS', acct_store: 'MZTLZL', emp_id: 'L09', state: 'confirmed', not_support: '' }],
      lzl: { roster: [R0('L09', '測試零')], approved: [AP('2026-11-04', 'L09', 10)], events: [] },
      js: { approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-07', 'Z01', 9), AP('2026-11-09', 'Z01', 10)],
            leave: [{ '日期': '2026-11-12', '姓名': '測試零', '假別': '特休', '時數': 8 }],
            requests: [RQ({ kind: 'leave', date: '2026-11-12' }), RQ({ kind: 'ot', date: '2026-11-07', hours: 9 }), RQ({ kind: 'ot', date: '2026-11-09', hours: 2 })] },
    })],
  ];
  worlds.forEach(([lb, sc]) => {
    const a = env(sc, { src: OLDP }), b = env(sc);
    const ca = calc(a), cb = calc(b), ra = lock(a), rb = lock(b);
    /* 健保扣款跟上月比（fix/hdep-guards-1211，Codex 2026-12-11 擋項①）：2026-11 起鎖定多呼叫一次 payRead('run')、payRead('item')。
       正式環境 payRead 同一次執行有快取（PAY_READ_CACHE；這兩張表在鎖定前重算時已讀過），不多讀試算表；這裡的假表每次呼叫都記數，扣掉這兩次再比。 */
    const cntB = Object.assign({}, b.__COUNT);
    if (/PAY_HCHG_FROM = '2026-11'/.test(NEWP) && rb.ok === true) { cntB['payRead:run']--; cntB['payRead:item']--; }   // 鎖定成功＝一定走過這一段
    // 第二輪（Codex r2 ③）：鎖定時另讀 payRead('master') 看誰有填眷屬；同一次執行前面「主檔金額未填」檢查已讀過（正式環境有快取），扣掉這一次再比
    if (/const mstH = lock \? (payMasterLive_\()?payRead\('master'\)/.test(NEWP) && rb.ok === true) cntB['payRead:master']--;
    // 2027-01-02 同店同工號擋（B7）：真正寫 final 之前在寫鎖內再讀一次主檔（2026-12 以前的月份是多讀一次，之後沿用自訂加扣那次）→ 鎖定成功才有，扣掉再比
    if (/const dupL = payDupEmp_\(payRead\('master'\)/.test(NEWP) && rb.ok === true) cntB['payRead:master']--;
    // 同上（N7）：這裡是 11 月，試算寫草稿前在寫鎖內也再讀一次主檔 → 試算成功才有，扣掉再比
    if (/const dupW = payDupEmp_\(payRead\('master'\)/.test(NEWP) && cb.ok === true) cntB['payRead:master']--;
    eq([JSON.stringify(cb) === JSON.stringify(ca), JSON.stringify(rb) === JSON.stringify(ra), JSON.stringify(b.__DATA) === JSON.stringify(a.__DATA), JSON.stringify(cntB) === JSON.stringify(a.__COUNT)],
      [true, true, true, true], `⑥${lb}：試算回應、鎖定回應（${rb.ok ? '成功' : rb.error}）、全部分頁、讀表次數跟改版前逐位元組相同`);
  });
  // 有人查不到班表、但不是零資料：回應與草稿也跟改版前相同（只有零資料的人才多 sched_free）
  const sc = scene({ js: { approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-05', 'Z01', 8)] } });
  const a = env(sc, { src: OLDP }), b = env(sc);
  eq([JSON.stringify(calc(b)) === JSON.stringify(calc(a)), JSON.stringify(lock(b)) === JSON.stringify(lock(a)), JSON.stringify(b.__DATA) === JSON.stringify(a.__DATA)], [true, true, true],
    '⑥查不到班表但有資料：試算、鎖定（照擋）、全部分頁跟改版前逐位元組相同');
}

console.log('\n══ 上線過渡、資料在草稿之後變動 ══');
{
  // 改版前算的草稿（沒有 sched_free）→ 本版鎖定：不會因為草稿少一個欄位被判過期，用鎖定前重算的結果放行
  const sc = scene();
  const a = env(sc, { src: OLDP });
  calc(a);
  const b = env({ data: a.__DATA, clock: sc.clock, pub: sc.pub });
  const r = lock(b);
  eq([r.ok, r.error], [true, undefined], '舊草稿（改版前算的）直接用本版鎖定 → 放行（不多一次重算）');
  // 草稿之後補登一天特休（正職全薪、金額不變）：鎖定前重算看到資料 → 不放行
  const s2 = env(sc);
  calc(s2);
  s2.__CLOCK.MZTJS.leave.push({ '日期': '2026-11-05', '姓名': '測試零', '假別': '特休', '時數': 8 });
  s2.__CLOCK.MZTJS.requests.push(RQ({ kind: 'leave', date: '2026-11-05' }));
  const r2 = lock(s2);
  eq([r2.error, ids(r2)], ['sched_missing', ['Z01']], '草稿之後補了一天特休（金額不變、草稿還標著 sched_free）→ 照擋（看鎖定前重算，不看草稿）');
  // 讀不到加班單（有打卡表卻讀不到）＝不知道＝不放行
  const s3 = env(sc);
  vm.runInContext('payOtFormsMonth_ = function () { return null; };', s3);
  calc(s3);
  eq([lock(s3).error], ['sched_missing'], '加班單讀不到 → 不放行');
  const s4 = env(sc);
  vm.runInContext('payKzFacts_ = function () { throw new Error("讀不到"); };', s4);
  calc(s4);
  eq([lock(s4).error], ['sched_missing'], '打卡表事實讀不到 → 不放行');
}

console.log('\n══ 金額不變證明：被跳過的情境，班表換成空／全上班／全休息／全例假／全國定假日假／隨機，引擎算出的金額逐項相同 ══');
{
  const mZ = (over) => [ftEmp({ emp_id: 'N01', name: '測試甲', store: 'MZTJS' })].concat([over]);
  const worlds = [
    ['正職 0 資料', scene(), 39000],
    ['計時 0 資料', scene({ master: mZ(ptEmp({ emp_id: 'Z01', name: '測試零', store: 'MZTJS', hire_date: '2026-11-01' })) }), 0],
    ['正職 11/15 離職', scene({ master: mZ(ftEmp({ emp_id: 'Z01', name: '測試零', store: 'MZTJS', leave_date: '2026-11-15' })) }), 39000],
    ['正職 11/10 到職、有獎金 5,000 與自訂加薪 1,200', scene({ master: mZ(ftEmp({ emp_id: 'Z01', name: '測試零', store: 'MZTJS', hire_date: '2026-11-10' })),
      bonus: [{ ym: YM, store: 'MZTJS', emp_id: 'Z01', bonus_type: 'perf', label: '績效', amount: 5000 }],
      input: [{ ym: YM, store: 'MZTJS', emp_id: 'Z01', hours: 0, custom_add_label: '補發', custom_add_amt: 1200, support: '', custom_add_more: '' }] }), null],
    ['別店（非支援）有打卡', scene({ lzl: { roster: [R0('L09', '測試零')], approved: [AP('2026-11-07', 'L09', 8), AP('2026-11-08', 'L09', 8)], events: [] } }), 39000],
    ['在選舉假名單上（11/18 選舉日）', scene({ elec: [{ ym: YM, date: '2026-11-18', store: 'MZTJS', emp_id: 'Z01', name: '測試零', note: '', updated_at: '' }] }), 39000],
  ];
  const modes = ['NONE', 'W', 'H', 'R', 'G', 'X', 'X', 'D'];
  worlds.forEach(([lb, sc0, want]) => {
    const outs = modes.map((md) => {
      const sc = J(sc0);
      sc.pub = pub([{ code: 'mztjs', id: 'N01', name: '測試甲' }, { code: 'mztjs', id: 'Z01', name: '測試零', mode: md }]);
      const s = env(sc);
      const c = calc(s, ST, { dry_run: true });
      const z = byId(c, 'Z01');
      return { m: JSON.stringify(money(z)), free: md === 'NONE' ? z.ot_info.sched_free : true, g: z.gross };
    });
    eq([outs.every((o) => o.m === outs[0].m), outs[0].free, want === null ? true : outs[0].g === want],
      [true, true, true], `金額不變：${lb}（${modes.length} 種班表，應發 ${outs[0].g}）逐項相同，班表空白時標 sched_free`);
  });
  {   // 上面那份選舉假名單真的有作用（同一份名單、測試零 11/18 有核定 8 小時、班表上班日 → 有「選舉日出勤」）
    const sc = scene({ zMode: 'W', elec: [{ ym: YM, date: '2026-11-18', store: 'MZTJS', emp_id: 'Z01', name: '測試零', note: '', updated_at: '' }],
      js: { approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-18', 'Z01', 8)] } });
    const z = byId(calc(env(sc), ST, { dry_run: true }), 'Z01');
    eq((z.ot_info.elec || []).join(','), '2026-11-18', '對照：同一份選舉假名單，當天有出勤時有套用（所以上面 0 資料時金額不變不是因為名單沒讀到）');
  }
  // 反例（證明條件不能放寬）：有一天核定，班表會改金額
  const ap7 = (m) => scene({ master: m, js: { approved: [AP('2026-11-02', 'N01', 8), AP('2026-11-07', 'Z01', 8)] } });
  const g = (sc0, md) => { const sc = J(sc0); sc.pub = pub([{ code: 'mztjs', id: 'N01', name: '測試甲' }, { code: 'mztjs', id: 'Z01', name: '測試零', mode: md }]); return byId(calc(env(sc), ST, { dry_run: true }), 'Z01').gross; };
  const ft = ap7(mZ(ftEmp({ emp_id: 'Z01', name: '測試零', store: 'MZTJS' })));
  eq([g(ft, 'H'), g(ft, 'W'), g(ft, 'R')], [41064, 39000, 40300], 'H4 手算（反例）：正職 11/07 核定 8 小時，休息日 41,064／上班日 39,000／例假 40,300 → 班表會改金額，所以有資料一定要擋');
  const pt = ap7(mZ(ptEmp({ emp_id: 'Z01', name: '測試零', store: 'MZTJS', hire_date: '2026-11-01' })));
  eq([g(pt, 'H'), g(pt, 'W'), g(pt, 'R')], [2540, 1600, 3200], 'H5 手算（反例）：計時 11/07 核定 8 小時，休息日 2,540／上班日 1,600／例假 3,200');
}

console.log('\n══ 隨機世界：零資料一律放行且金額不隨班表變；加一筆資料一律不放行 ══');
{
  const N = +(process.env.SF_N || 60);
  let okFree = 0, okSame = 0, okBlock = 0;
  const kinds = ['ev', 'ap', 'lv', 'rq', 'ot', 'inp', 'xsup'];
  for (let i = 0; i < N; i++) {
    const ft = rnd() < 0.6;
    const hire = rnd() < 0.3 ? '2026-11-' + String(2 + Math.floor(rnd() * 20)).padStart(2, '0') : '2021-01-01';
    const leave = rnd() < 0.3 ? '2026-11-' + String(22 + Math.floor(rnd() * 8)).padStart(2, '0') : '';
    const z = (ft ? ftEmp : ptEmp)({ emp_id: 'Z01', name: '測試零', store: 'MZTJS', hire_date: hire, leave_date: leave, base: ft ? 28000 + Math.floor(rnd() * 20) * 500 : 0, wage: ft ? 0 : 190 + Math.floor(rnd() * 5) * 10 });
    const master = [ftEmp({ emp_id: 'N01', name: '測試甲', store: 'MZTJS' }), z];
    const sc0 = scene({ master });
    const res = ['NONE', 'X', 'H', 'W'].map((md) => {
      const sc = J(sc0); sc.pub = pub([{ code: 'mztjs', id: 'N01', name: '測試甲' }, { code: 'mztjs', id: 'Z01', name: '測試零', mode: md }]);
      const zz = byId(calc(env(sc), ST, { dry_run: true }), 'Z01');
      return { m: JSON.stringify(money(zz)), free: zz.ot_info.sched_free };
    });
    if (res[0].free === true) okFree++;
    if (res.every((x) => x.m === res[0].m)) okSame++;
    // 加一筆資料（在職期間內的一天）
    const k = kinds[Math.floor(rnd() * kinds.length)];
    const d = '2026-11-' + String(Math.max(+hire.slice(8) || 1, 1) + (hire === '2021-01-01' ? 2 : 0)).padStart(2, '0');
    const over = { master };
    if (k === 'ev') over.js = { events: [EV(d, 'Z01', 'in')] };
    if (k === 'ap') over.js = { approved: [AP('2026-11-02', 'N01', 8), AP(d, 'Z01', 1 + Math.floor(rnd() * 8))] };
    if (k === 'lv') over.js = { leave: [{ '日期': d, '姓名': '測試零', '假別': ['特休', '事假', '病假'][Math.floor(rnd() * 3)], '時數': 4 }] };
    if (k === 'rq') over.js = { requests: [RQ({ date: d, kind: ['leave', 'trip', 'miss'][Math.floor(rnd() * 3)], status: rnd() < 0.5 ? 'pending' : 'approved' })] };
    if (k === 'ot') over.js = { requests: [RQ({ date: d, kind: 'ot', hours: 1 })] };
    if (k === 'inp') over.input = [{ ym: YM, store: 'MZTJS', emp_id: 'Z01', hours: 1 + Math.floor(rnd() * 100), support: '', custom_add_more: '' }];
    if (k === 'xsup') { over.xmap = [{ emp_no: 'DZY9', pay_store: 'MZTJS', acct_store: 'MZTJS', emp_id: 'Z01', state: 'confirmed', not_support: '' }, { emp_no: 'DZY9', pay_store: 'MZTJS', acct_store: 'MZTLZL', emp_id: 'L09', state: 'confirmed', not_support: '' }];
      over.lzl = { roster: [R0('L09', '測試零')], approved: [AP(d, 'L09', 6)], events: [] }; }
    const B = calcLock(scene(over));
    if (B.r.error === 'sched_missing' && ids(B.r).indexOf('Z01') >= 0) okBlock++;
    else console.log('   ✗ 第 ' + i + ' 個世界（' + k + '）沒擋：' + JSON.stringify(B.r).slice(0, 200));
  }
  eq([okFree, okSame, okBlock], [N, N, N], `隨機 ${N} 個世界（正職／計時、月中到職／離職、底薪時薪不同）：零資料全部標 sched_free、4 種班表金額逐項相同；加一筆資料（${kinds.join('、')}）全部照擋`);
}

console.log('\n' + (fail ? `❌ ${fail} 項不符（共 ${pass + fail}）` : `✅ ${pass} 項全部符合`));
process.exitCode = fail ? 1 : 0;
