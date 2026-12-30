/**
 * 鎖月擋「核定之後又核准的單、還沒重新核定」（2026-12-10 主管「開工，都照推薦」題 1A、題 6；design.md 第 1 節第 3 項）
 *  ①純函式 payRedoCore_ 跑契約測資 fixtures/redo-contract.json（營運系統 server/duty-redo.js 跑同一份，由驗收員兩邊對照）
 *  ②整條 handlePayrollCalc → handlePayrollFinalize：12 月擋（訊息逐字照 design.md 第 4 節）、11 月不擋、重核後可以鎖、相接不擋、
 *    對照不到（未確認／acct_only／沒有對照）R3 不擋但 R1 照擋、讀不到＝擋（redo_check_failed）、解鎖不擋
 *  ③開關：PAY_REDO_FROM 填錯值維持擋、改晚就不擋；PAY_REDO_BYPASS 恰為 '1' 才跳過，其他值、讀屬性丟例外照擋
 *  ④認人：payRedoDays_ 交給 payRedoCore_ 的帳號，跟 #226 payDupXacctStore_ 交給 payDupXacctCore_ 的帳號一樣（同一套對照口徑）
 *  ⑤沒有要重核的日子時：鎖定回應、寫進 run／audit 跟改版前（f66c407＝本分支的起點）逐位元組相同；11 月也相同
 *  ⑥管理動作 redo_lock_bypass_set（只切 PAY_REDO_BYPASS 一鍵；只認總管理金鑰、帶門市範圍擋、mode 白名單、off＝刪屬性、屬性數 +1／回原數）
 * 全部虛構門市代號與同仁；期望值手寫（手算對照見 docs/progress-redo-lock.md）。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const { load, ftEmp } = require('./helpers/payroll-vm');
const H = require('./helpers/gs-sandbox');
const CONTRACT = require('./fixtures/redo-contract.json');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 1500) + '\n   規則要 ' + String(w).slice(0, 1500)); }
};
const KEY = 'test-admin-key';
const J = (x) => JSON.parse(JSON.stringify(x));

console.log('══ ① 契約測資（純函式 payRedoCore_）══');
{
  const s = load({ data: {}, clock: {} });
  eq([CONTRACT.contract, CONTRACT.version, CONTRACT.cases.length >= 20], ['redo-contract', 1, true], '契約檔頭：redo-contract v1、至少 20 組');
  const ids = CONTRACT.cases.map((c) => c.design_case);
  eq(['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧'].every((k) => ids.includes(k)), true, '涵蓋 design.md 第 6 節手算案例 ①–⑧');
  for (const c of CONTRACT.cases) {
    let got;
    try { got = J(s.call('payRedoCore_', J(c.accts), { ym: c.ym })).map((x) => [x.rule, x.date, x.store, x.acct, x.req_store, x.req_acct, x.req_id]); }
    catch (e) { got = 'ERR ' + e.message; }
    eq(got, c.expect, c.id + ' ' + c.design_case + ' ' + c.name);
  }
  // 不改輸入（呼叫端的列之後還要用）
  const c0 = CONTRACT.cases[0], inp = J(c0.accts), before = JSON.stringify(inp);
  s.call('payRedoCore_', inp, { ym: c0.ym });
  eq(JSON.stringify(inp), before, '純函式不改輸入');
}

/* ── ② 整條鏈 ── */
const STORES = () => [
  { code: 'SSLGF', name: '小辛辣光復', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' },
  { code: 'HQ', name: '總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'MZTHQ', name: '墨竹亭總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: 'mzt' },
  { code: 'MZTMC', name: '台中美村', clock_ss_id: 'ck-mc', emp_prefix: 'MZTMC', active: 'true', support_group: 'mzt' },
  { code: 'MZTJS', name: '墨竹亭金山', clock_ss_id: 'ck-js', emp_prefix: '', active: 'true', support_group: 'mzt' },
];
const XROW = (no, pay, acct, id, o) => Object.assign({ emp_no: no, pay_store: pay, acct_store: acct, emp_id: id, not_support: 'false', state: 'confirmed', synced_at: '2026-12-01T09:00:00+08:00' }, o);
const AP = (date, emp_id, periods, h, at, o) => Object.assign({ date, emp_id, name: '', periods, approved_hours: h, status_text: '正常', manager_name: '值班主管', entered_at: at, mirror_src: '' }, o);
const RQ = (id, emp, date, kind, start, end, h, dec, o) => Object.assign({ id, emp_id: emp, name: '', kind, date, leave_type: kind === 'trip' ? '出差' : '', start, end, hours: h, status: 'approved', decided_at: dec, voided_at: '' }, o);

/** 美村計薪：代號甲＝美村 MC01（主檔 MZTMC01，去掉 emp_prefix MZTMC 後是 01→1）＋總部 HQ-16（打卡對照 DZY100）。ym＝'2026-12' 或 '2026-11'（日期整組換月）。 */
function scene(ym, over) {
  over = over || {};
  const M = ym.slice(5, 7), d = (dd) => ym + '-' + dd, at = (dd, hm) => ym + '-' + dd + 'T' + hm + ':00+08:00';
  const master = [ftEmp({ emp_id: 'MZTMC01', name: '代號甲', store: 'MZTMC' }), ftEmp({ emp_id: 'MZTMC02', name: '代號乙', store: 'MZTMC' })];
  const xmap = over.xmap || [XROW('DZY100', 'MZTMC', 'MZTMC', '01'), XROW('DZY100', 'MZTMC', 'HQ', 'HQ-16'), XROW('DZY101', 'MZTMC', 'MZTMC', '02')];
  const clock = {
    'ck-mc': { roster: [], events: [], leave: [],
      approved: [
        AP(d('02'), '01', '12:10-16:10', 4, at('03', '08:28')),                // ① 12/2 跟總部出差 15–16 重疊
        AP(d('04'), '01', '13:00-21:00', 8, at('05', '08:24')),                // ④ 12/4 核到 21:00
        AP(d('03'), '01', '12:00-16:00', 4, at('04', '08:00')),                // ③ 對出差 16–17 剛好相接
        AP(d('04'), '02', '09:00-17:00', 8, at('05', '08:24')),
      ],
      requests: [RQ('rq-mc-4', '01', d('04'), 'ot', '21:00', '21:15', 0.25, at('06', '19:38'))] },
    'ck-hq': { roster: [], events: [], leave: [{ '日期': d('02'), '姓名': '代號甲', '假別': '出差', '時數': 1 }],
      approved: [AP(d('02'), 'HQ-16', '', 1, at('03', '14:30'), { status_text: '出差' })],
      requests: [RQ('rq-hq-1', 'HQ-16', d('02'), 'trip', '15:00', '16:00', 1, at('03', '14:17')),
                 RQ('rq-hq-3', 'HQ-16', d('03'), 'trip', '16:00', '17:00', 1, at('04', '09:00'))] },
    'ck-js': { roster: [], events: [], approved: [], leave: [], requests: [] },
    LOCAL: { roster: [], events: [], approved: [], leave: [], requests: [] },
  };
  if (over.clock) over.clock(clock, d, at);
  const data = {
    master, xmap, store: STORES(),
    holiday: [{ ym, red_days: 10, note: '', dates: '', store: '' }],
    config: [], run: [], item: [], input: [], bonus: [], audit: [], leave_type: [], leave_span: [], leave_event: [], cost_snapshot: [],
  };
  return { data, clock, M };
}
function env(sc, opt) {
  opt = opt || {};
  const s = load({ data: J(sc.data), clock: {}, today: opt.today || '2027-01-03', props: opt.props || {}, payrollSrc: opt.src });
  s.__CK = J(sc.clock); s.__READS = [];
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)};
    payClockRead = function (store, sheet) {
      var row = (__DATA.store || []).filter(function (x) { return String(x.code) === String(store); })[0];
      var id = row && row.clock_ss_id ? row.clock_ss_id : 'LOCAL';
      __READS.push(store + ':' + sheet);
      if (globalThis.__THROW && globalThis.__THROW(store, sheet)) throw new Error('打不開 ' + store + ' ' + sheet);
      return ((__CK[id] || {})[sheet] || []).map(function (r) { return Object.assign({}, r); });
    };`, s);
  if (opt.from !== undefined) vm.runInContext('PAY_REDO_FROM = ' + JSON.stringify(opt.from) + ';', s);
  // 其他鎖月關卡（班表、有打卡沒核定、補休、請假對帳）不是這次要驗的：一律放行，只看這一道
  if (opt.stub !== false) vm.runInContext('paySchedMissingAll_=function(){return [];};payUnapprovedAll_=function(){return [];};payCompNegatives=function(){return [];};payLeaveMismatch_=function(){return [];};', s);
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
  return s;
}
const lock = (s, ym, st) => s.post('handlePayrollFinalize', { ym, store: st || 'MZTMC', lock: true });
const calc = (s, ym, st) => s.post('handlePayrollCalc', { ym, store: st || 'MZTMC' });
const MSG2 = '下面 2 天核定之後又核准了單、還沒重新核定，不能鎖定（請該店主管重新核定那天）：\n12/2 代號甲（台中美村：總部出差 15:00–16:00 跟核定重疊）\n12/4 代號甲（台中美村：加班單 21:00–21:15 沒算進核定）';

console.log('\n══ ② 整條鏈：12 月擋、重核後結案、11 月不擋 ══');
{
  const s = env(scene('2026-12'));
  eq(calc(s, '2026-12').ok, true, '12 月計算成功');
  const L = lock(s, '2026-12');
  eq([L.ok, L.error], [false, 'redo_days'], '12 月：鎖定被擋，error redo_days');
  eq(L.message, MSG2, '訊息逐字照 design.md 第 4 節「鎖月」原文（12/2 跨店重疊、12/4 加班單沒算進核定；12/3 剛好相接不列）');
  eq((L.list || []).map((p) => [p.emp_id, p.name, p.code, p.list.map((x) => [x.rule, x.date, x.store, x.acct, x.req_store, x.req_acct, x.req_id])]),
    [['MZTMC01', '代號甲', 'DZY100', [['R3', '2026-12-02', 'MZTMC', '01', 'HQ', 'HQ-16', 'rq-hq-1'], ['R1', '2026-12-04', 'MZTMC', '01', 'MZTMC', '01', 'rq-mc-4']]]],
    'list：人、對照代號、每一筆（規則、日期、核定帳號、單的帳號、單號）');
  eq([s.__DATA.run.length > 0, s.__DATA.run.every((x) => x.status === 'draft'), s.__DATA.audit.length], [true, true, 0], '被擋時仍是草稿、沒寫稽核');
  // 解鎖不擋（先造一個已鎖的狀態不需要：解鎖本身不跑這道）
  const U = s.post('handlePayrollFinalize', { ym: '2026-12', store: 'MZTMC', lock: false, reason: '測試' });
  eq(U.ok, true, '解鎖不跑這道檢查');
  // 美村重核：12/2 扣掉 15:00–16:00（剩相接）、12/4 核到 21:15
  s.__CK['ck-mc'].approved.push(AP('2026-12-02', '01', '12:10-15:00,16:00-16:10', 3, '2026-12-10T10:00:00+08:00'));
  s.__CK['ck-mc'].approved.push(AP('2026-12-04', '01', '13:00-21:15', 8.25, '2026-12-10T19:13:00+08:00'));
  eq(J(s.call('payRedoDays_', '2026-12', 'MZTMC')), [], '重核後（12/2 扣掉重疊、12/4 核到 21:15）→ 沒有要重核的日子');
  calc(s, '2026-12');   // 草稿要不要先重算是既有「鎖定前重算比對」的事（正職時數小變動不改實付時它不擋），這裡照正常流程先重算再鎖
  const L3 = lock(s, '2026-12');
  eq([L3.ok, L3.status], [true, 'final'], '重核、重算後可以鎖（結案）');
}
{
  // 只有 12/4 那筆：重核了但時段沒改（主管自己決定不算那 15 分）→ 不擋
  const s = env(scene('2026-12', { clock: (c, d, at) => {
    c['ck-hq'].requests = [];
    c['ck-mc'].approved.push(AP(d('04'), '01', '13:00-21:00', 8, at('10', '19:13')));
  } }));
  calc(s, '2026-12');
  const L = lock(s, '2026-12');
  eq([L.ok, L.status], [true, 'final'], '之後有主管重核（時段沒變）→ 不擋（主管已看過）');
}
{
  // 系統重算列不算重核
  const s = env(scene('2026-12', { clock: (c, d, at) => {
    c['ck-hq'].requests = [];
    c['ck-mc'].approved.push(AP(d('04'), '01', '13:00-21:00', 8, at('07', '05:00'), { manager_name: '值班主管（系統重算）' }));
  } }));
  calc(s, '2026-12');
  const L = lock(s, '2026-12');
  eq([L.ok, L.error, (L.message || '').split('\n')[1]], [false, 'redo_days', '12/4 代號甲（台中美村：加班單 21:00–21:15 沒算進核定）'], '只有系統重算列在加班單之後 → 不算重核、照擋');
}
{
  // 11 月：同樣的資料整組換到 11 月 → 不擋（11 月不回溯，題 6）
  const s = env(scene('2026-11'), { today: '2026-12-03' });
  eq(calc(s, '2026-11').ok, true, '11 月計算成功');
  const L = lock(s, '2026-11');
  eq([L.ok, L.status], [true, 'final'], '11 月同樣情況 → 不擋（PAY_REDO_FROM＝2026-12）');
  eq(s.__READS.filter((x) => /approved|requests/.test(x)).length > 0, true, '（對照：11 月照樣有讀表，只是不跑這道）');
}

console.log('\n══ ② 對照不到、讀不到 ══');
{
  // 總部帳號的對照不是 confirmed／是 acct_only／沒有 → R3 認不到人：只剩 R1
  for (const [label, xm] of [
    ['總部帳號對照是 suggested', [XROW('DZY100', 'MZTMC', 'MZTMC', '01'), XROW('DZY100', 'MZTMC', 'HQ', 'HQ-16', { state: 'suggested' })]],
    ['總部帳號對照是 acct_only', [XROW('DZY100', 'MZTMC', 'MZTMC', '01'), XROW('DZY100', 'MZTMC', 'HQ', 'HQ-16', { acct_only: 'true' })]],
    ['對照表沒有這個人', []],
  ]) {
    const s = env(scene('2026-12', { xmap: xm }));
    calc(s, '2026-12');
    const L = lock(s, '2026-12');
    eq([L.error, L.message], ['redo_days', '下面 1 天核定之後又核准了單、還沒重新核定，不能鎖定（請該店主管重新核定那天）：\n12/4 代號甲（台中美村：加班單 21:00–21:15 沒算進核定）'],
      label + '：R3（跨店）認不到人不擋，R1（同店）照擋');
  }
  const s = env(scene('2026-12', { xmap: [], clock: (c) => { c['ck-mc'].requests = []; } }));
  calc(s, '2026-12');
  eq(lock(s, '2026-12').status, 'final', '對照不到＋沒有 R1 → 可以鎖（R3 認不到人＝不擋；金額為何仍安全見 PR 說明）');
}
{
  // 讀不到：總部打卡表的 requests 讀檢查時丟例外 → redo_check_failed、不鎖
  const s = env(scene('2026-12'));
  calc(s, '2026-12');
  vm.runInContext('payLockStale_ = function () { return { list: [], free: null, sup_rows: [] }; };', s);   // 隔開前面的重算比對（它也會讀表），只看這一道
  vm.runInContext('globalThis.__THROW = function (st, sh) { return st === "HQ" && sh === "requests"; };', s);
  const L = lock(s, '2026-12');
  eq([L.ok, L.error, /^檢查「核定之後又核准的單」失敗，這次沒有鎖定，請再按一次：/.test(L.message || '')], [false, 'redo_check_failed', true], '讀不到某家店的申請單 → redo_check_failed，不鎖');
  eq(s.__DATA.run.every((x) => x.status === 'draft'), true, '　仍是草稿');
  vm.runInContext('globalThis.__THROW = null; payRead = (function (orig) { return function (k) { if (k === "xmap") throw new Error("對照表讀不到"); return orig(k); }; })(payRead);', s);
  const L2 = lock(s, '2026-12');
  eq([L2.ok, L2.error], [false, 'redo_check_failed'], '讀不到打卡帳號對照 → redo_check_failed，不鎖（不當成空表）');
}

console.log('\n══ ②-2 只看本次計薪實際採計時數的帳號（Codex 第 1 輪擋項 2）══');
{
  // 代號甲另有金山帳號 JS01；金山 12/4 核到 21:00、之後才核准 21:00–21:15 的加班單（R1 在金山）。美村、總部都沒事。
  const JSX = (o) => XROW('DZY100', 'MZTMC', 'MZTJS', 'JS01', o);
  const js = (extra) => (c, d, at) => {
    c['ck-hq'].requests = []; c['ck-mc'].requests = [];
    c['ck-js'].approved = [AP(d('04'), 'JS01', '13:00-21:00', 8, at('05', '08:24'))];
    c['ck-js'].requests = [RQ('rq-js-4', 'JS01', d('04'), 'ot', '21:00', '21:15', 0.25, at('06', '19:38'))];
    if (extra) extra(c, d, at);
  };
  // 本店那列寫主檔工號 MZTMC01：跨店支援自動帶入（paySupportAutoCore_）認本店人是比主檔工號，不去 emp_prefix
  const base = [XROW('DZY100', 'MZTMC', 'MZTMC', 'MZTMC01'), XROW('DZY101', 'MZTMC', 'MZTMC', 'MZTMC02')];
  const run = (xm, clk, inputs, hook) => {
    const sc = scene('2026-12', { xmap: base.concat(xm), clock: clk });
    if (inputs) sc.data.input = inputs;
    const s = env(sc);
    calc(s, '2026-12');
    if (hook) hook(s);
    return lock(s, '2026-12');
  };
  const L1 = run([JSX()], js());
  eq([L1.error, (L1.message || '').split('\n')[1]], ['redo_days', '12/4 代號甲（墨竹亭金山：加班單 21:00–21:15 沒算進核定）'], '對照組：金山帳號是自動帶入的支援（時數進美村計薪）→ 金山那天的 R1 擋美村鎖月');
  eq(run([JSX({ not_support: 'true' })], js()).status, 'final', 'not_support 的金山帳號（自動帶入排除，時數不進美村計薪）→ 它的 R1 不擋美村鎖月（金山自己那家鎖月時擋）');
  eq(run([JSX({ not_support: 'true' })], js((c, d, at) => { c['ck-mc'].approved.push(AP(d('05'), '01', '09:00-12:00', 3, at('06', '09:00'), { mirror_src: 'MZTJS' })); })).error, 'redo_days',
    'not_support 但本店有從金山抄來的鏡像核定（時數 > 0，payCollect 算進美村）→ 照擋');
  const manual = [{ ym: '2026-12', emp_id: 'MZTMC01', store: 'MZTMC', hours: 0, support: JSON.stringify([{ store: '墨竹亭金山', code: 'MZTJS', hours: 4, amount: '' }]) }];
  eq(run([JSX({ not_support: 'true' })], js(), manual).error, 'redo_days', 'not_support 但工時列手填了金山支援（時數 > 0，對不回哪一天）→ 金山帳號算採計、照擋');
  // 手填依那一列的門市篩選（Codex 第 2 輪擋項）：手填總部 → 只有總部打卡表的帳號算採計，金山 not_support 的 R1 不擋美村
  const mIn = (rows) => [{ ym: '2026-12', emp_id: 'MZTMC01', store: 'MZTMC', hours: 0, support: JSON.stringify(rows) }];
  eq(run([JSX({ not_support: 'true' })], js(), mIn([{ store: '總部', code: 'HQ', hours: 4, amount: 800 }])).status, 'final',
    '手填總部 4 小時、金山 not_support 帳號有 R1 → 不擋美村（金山時數不在這份薪資）');
  eq(run([JSX({ not_support: 'true' })], js(), mIn([{ store: '墨竹亭金山', hours: 4, amount: '' }])).error, 'redo_days',
    '舊手填列只有中文門市名「墨竹亭金山」（paySupportCode_ 別名解析成 MZTJS）→ 金山帳號算採計、照擋');
  eq(run([JSX({ not_support: 'true' })], js(), mIn([{ store: '總部', code: 'HQ', hours: 4, amount: 800 }, { store: '不知道哪家', code: '', hours: 2, amount: '' }])).error, 'redo_days',
    '手填列有一列門市讀不懂 → 保守：全部帳號算採計、照擋');
  eq(run([JSX({ not_support: 'true' })], js(), mIn([{ store: '總部', code: 'HQ', hours: 4, amount: 800 }, { store: '墨竹亭金山', code: 'MZTJS', hours: 0, amount: '' }])).status, 'final',
    '手填金山但時數 0（同 payDupHasManualSup_：0＝當沒有）→ 不擋');
  const bad = [{ ym: '2026-12', emp_id: 'MZTMC01', store: 'MZTMC', hours: 0, support: '{壞掉' }];
  eq(run([JSX({ not_support: 'true' })], js(), bad).error, 'redo_days', '手填支援欄讀不懂 → 當有手填支援、保守照擋');
  const notArr = [{ ym: '2026-12', emp_id: 'MZTMC01', store: 'MZTMC', hours: 0, support: '{"a":1}' }];
  eq(run([JSX({ not_support: 'true' })], js(), notArr).error, 'redo_days', '手填支援欄是合法 JSON 但不是陣列 → 讀不懂、保守照擋');
  // 自動帶入那邊把對照表讀成空（payXsupData_ 讀失敗吞掉例外當空表），這裡卻讀得到 → 不可信，保守：全部帳號算採計
  const emptyXsup = (s) => vm.runInContext('payLockStale_ = function () { return { list: [], free: null, sup_rows: [] }; }; paySupportAuto_ = function () { return { empty: true, synced_at: "", byEmp: {}, unmapped: [], dup_pay: [], dup_acct: [], pending: [] }; };', s);
  eq(run([JSX({ not_support: 'true' })], js(), null, emptyXsup).error, 'redo_days', '自動帶入結果是空表、但對照表有列（那邊讀失敗）→ 不信它，金山帳號照算採計、照擋');
  eq(run([JSX({ not_support: 'true' })], js(), null, (s) => vm.runInContext('payLockStale_ = function () { return { list: [], free: null, sup_rows: [] }; };', s)).status, 'final', '　對照組：自動帶入正常（金山 not_support 不在帶入結果）→ 不擋');
  // R3：金山（不採計）核定 13:00–21:00 跟美村（本店）出差 15:00–16:00 重疊 → 時數不在美村，不擋美村
  const r3a = (c, d, at) => { c['ck-hq'].requests = []; c['ck-mc'].requests = [RQ('rq-mc-x', '01', d('04'), 'trip', '15:00', '16:00', 1, at('04', '20:00'))]; c['ck-js'].approved = [AP(d('04'), 'JS01', '13:00-21:00', 8, at('05', '08:24'))]; c['ck-js'].requests = []; };
  eq(run([JSX({ not_support: 'true' })], r3a).status, 'final', 'R3：核定在不採計的金山帳號、出差在本店 → 不擋美村（重疊的工時不在這份薪資）');
  eq(run([JSX()], r3a).error, 'redo_days', 'R3 對照組：金山帳號有採計 → 擋');
  // R3：核定在本店（採計）、出差在不採計的金山帳號 → 照擋（單據那邊看全部帳號）
  const r3b = (c, d, at) => { c['ck-hq'].requests = []; c['ck-mc'].requests = []; c['ck-js'].approved = []; c['ck-js'].requests = [RQ('rq-js-x', 'JS01', d('03'), 'trip', '13:00', '14:00', 1, at('04', '20:00'))]; };
  const L3 = run([JSX({ not_support: 'true' })], r3b);
  eq([L3.error, (L3.message || '').split('\n')[1]], ['redo_days', '12/3 代號甲（台中美村：墨竹亭金山出差 13:00–14:00 跟核定重疊）'], 'R3：核定在本店、出差在不採計的金山帳號 → 照擋（單據那邊看這個人的全部帳號）');
}

console.log('\n══ ②-3 缺分頁、前導零 ══');
{
  // 總部試算表開得起來、requests 分頁不存在（payClockMissing_）→ 不當空表 → redo_check_failed
  const s = env(scene('2026-12'));
  calc(s, '2026-12');
  vm.runInContext(`payLockStale_ = function () { return { list: [], free: null, sup_rows: [] }; };
    payClockRead = (function (orig) { return function (store, sheet) { var r = orig(store, sheet); if (store === 'HQ' && sheet === 'requests') { PAY_CLOCK_MISSING[payStore(store) + '|' + sheet] = true; return []; } return r; }; })(payClockRead);`, s);
  const L = lock(s, '2026-12');
  eq([L.ok, L.error, /總部|HQ/.test(L.message || '') && /requests/.test(L.message || '')], [false, 'redo_check_failed', true], '總部 requests 分頁不存在（payClockMissing_ 為真）→ redo_check_failed，不鎖（不當成空表）');
  eq(s.__DATA.run.every((x) => x.status === 'draft'), true, '　仍是草稿');
  // 總部試算表開得起來、approved 分頁不存在 → 同樣 redo_check_failed
  const s3 = env(scene('2026-12'));
  calc(s3, '2026-12');
  vm.runInContext(`payLockStale_ = function () { return { list: [], free: null, sup_rows: [] }; };
    payClockRead = (function (orig) { return function (store, sheet) { var r = orig(store, sheet); if (store === 'HQ' && sheet === 'approved') { PAY_CLOCK_MISSING[payStore(store) + '|' + sheet] = true; return []; } return r; }; })(payClockRead);`, s3);
  const L3m = lock(s3, '2026-12');
  eq([L3m.ok, L3m.error, /approved/.test(L3m.message || '')], [false, 'redo_check_failed', true], '總部 approved 分頁不存在（payClockMissing_ 為真）→ redo_check_failed，不鎖（不當成空表）');
  // 前導零：對照寫 '01'，美村核定列與加班單員編寫成 1（Sheets 轉成數字）→ 仍認得、照擋
  const s2 = env(scene('2026-12', { clock: (c) => { c['ck-mc'].approved.forEach((r) => { if (r.emp_id === '01') r.emp_id = 1; }); c['ck-mc'].requests.forEach((r) => { r.emp_id = 1; }); } }));
  calc(s2, '2026-12');
  eq(lock(s2, '2026-12').message, MSG2, '前導零：對照員編 01、核定列／加班單員編 1 → 仍認得同一人，R1、R3 照擋（訊息同上）');
}

console.log('\n══ ③ 開關 ══');
{
  const run = (opt) => { const s = env(scene('2026-12'), opt); calc(s, '2026-12'); return lock(s, '2026-12'); };
  eq(run({ from: 'abc' }).error, 'redo_days', 'PAY_REDO_FROM 填錯值（abc）→ 維持擋（照 2026-12）');
  eq(run({ from: '2026-13' }).error, 'redo_days', 'PAY_REDO_FROM 月份不合法（2026-13）→ 維持擋');
  eq(run({ from: '2027-01' }).status, 'final', 'PAY_REDO_FROM 改成 2027-01 → 12 月不擋（要退回＝改常數重新上線）');
  eq(run({ props: { PAY_REDO_BYPASS: '1' } }).status, 'final', '緊急關閉 PAY_REDO_BYPASS＝1 → 不擋');
  for (const v of ['0', 'true', 'on', ' 1', '1 ', 'yes', '']) eq(run({ props: { PAY_REDO_BYPASS: v } }).error, 'redo_days', `PAY_REDO_BYPASS＝${JSON.stringify(v)}（不是恰好 '1'）→ 照擋`);
  {
    const s = env(scene('2026-12'));
    calc(s, '2026-12');
    vm.runInContext('PropertiesService = { getScriptProperties: function () { return { getProperty: function (k) { if (k === "PAY_REDO_BYPASS") throw new Error("讀不到"); return null; } }; } };', s);
    eq(lock(s, '2026-12').error, 'redo_days', '讀屬性丟例外 → 照擋');
  }
  {
    // 關著時什麼都不讀：PAY_REDO_FROM 很後面 → payRedoDays_ 不讀任何表
    const s = env(scene('2026-12'), { from: '9999-12' });
    s.__READS.length = 0;
    eq([J(s.call('payRedoDays_', '2026-12', 'MZTMC')), s.__READS.length], [[], 0], '開關沒開 → payRedoDays_ 回 []、一張表都不讀');
    const s2 = env(scene('2026-12'), { props: { PAY_REDO_BYPASS: '1' } });
    s2.__READS.length = 0;
    eq([J(s2.call('payRedoDays_', '2026-12', 'MZTMC')), s2.__READS.length], [[], 0], '緊急關閉 → payRedoDays_ 回 []、一張表都不讀');
  }
}

console.log('\n══ ④ 認人跟 #226 payDupXacctStore_ 同一套 ══');
{
  const cases = [
    ['一般：本店＋總部', null],
    ['本店帳號只靠 emp_prefix 對上（主檔 MZTMC01、打卡 01）＋金山 confirmed＋總部 suggested', [XROW('DZY100', 'MZTMC', 'MZTMC', '01'), XROW('DZY100', 'MZTMC', 'MZTJS', 'JS-9'), XROW('DZY100', 'MZTMC', 'HQ', 'HQ-16', { state: 'suggested' })]],
    ['state 空白（當 confirmed）、acct_only、同一家店兩列', [XROW('DZY100', 'MZTMC', 'MZTMC', '01', { state: '' }), XROW('DZY100', 'MZTMC', 'HQ', 'HQ-16'), XROW('DZY100', 'MZTMC', 'HQ', 'HQ-16'), XROW('DZY100', 'MZTMC', 'MZTJS', 'JS-9', { acct_only: 'true' })]],
    ['墨竹亭總部代號（MZTHQ）跟總部共用一份打卡表＝同一個帳號只算一次', [XROW('DZY100', 'MZTMC', 'MZTMC', '01'), XROW('DZY100', 'MZTMC', 'MZTHQ', 'HQ-16'), XROW('DZY100', 'MZTMC', 'HQ', 'HQ-16')]],
    ['沒有對照', []],
  ];
  for (const [label, xm] of cases) {
    const s = env(scene('2026-12', xm ? { xmap: xm } : {}));
    vm.runInContext(`globalThis.__ACC = { dup: [], redo: [] };
      payDupXacctCore_ = (function (orig) { return function (accts, opt) { __ACC.dup.push(accts.map(function (a) { return a.store_name + '|' + a.acct + '|' + a.rows.length; })); return orig(accts, opt); }; })(payDupXacctCore_);
      payRedoCore_ = (function (orig) { return function (accts, opt) { __ACC.redo.push(accts.map(function (a) { return a.store_name + '|' + a.acct + '|' + a.requests.length; })); return orig(accts, opt); }; })(payRedoCore_);`, s);
    s.call('payDupXacctStore_', '2026-12', 'MZTMC', J(s.__DATA.master), null, null);
    s.call('payRedoDays_', '2026-12', 'MZTMC');
    const A = J(vm.runInContext('__ACC', s));
    eq([A.redo, A.redo.length], [A.dup, 2], label + '：兩邊認到的帳號（店、帳號、申請單筆數）一樣');
  }
}

console.log('\n══ ⑤ 沒有要重核的日子：跟改版前（f66c407）逐位元組相同 ══');
const BASE_COMMIT = 'f66c407', BASE_SHA1 = null;
function loadBase() {
  try { return cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE_COMMIT + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { throw new Error('取不到比對基準 ' + BASE_COMMIT + ':apps-script/Payroll.gs（淺層複製？CI 要 fetch-depth: 0）：' + String(e.message).split('\n')[0]); }
}
{
  const OLD = loadBase();
  const quiet = (ym) => scene(ym, { clock: (c) => { c['ck-hq'].requests = c['ck-hq'].requests.filter((q) => q.id === 'rq-hq-3'); c['ck-mc'].requests = []; } });
  for (const [ym, today] of [['2026-12', '2027-01-03'], ['2026-11', '2026-12-03']]) {
    const run = (src) => {
      const s = env(quiet(ym), { today, src });
      const r1 = src === OLD ? calc(s, ym) : require('./helpers/bare-run-ver')(calc(s, ym), ym),   // 本版 2026-12 起多的 run_ver：驗過格式才拿掉
        r2 = lock(s, ym), r3 = lock(s, ym);
      const r4 = s.post('handlePayrollFinalize', { ym, store: 'MZTMC', lock: false, reason: '測試' });
      return JSON.stringify([r1, r2, r3, r4, s.__DATA.run, s.__DATA.audit, s.__DATA.item]);
    };
    const NOW_CMP = require('./helpers/strip-fx1223-pay1')(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8'));   // 2026-12-23 薪資 PAY-1（特休折算備註、x.5 進位）先拿掉再跟基準比：由 tests/fx1223-pay1.test.js 守
    eq(run(NOW_CMP) === run(OLD), true, `${ym}：計算、鎖定、重送鎖定、解鎖的回應與寫進 run／audit／item 的內容，跟改版前逐位元組相同`);
  }
  const strip = require('./helpers/strip-redo-lock'), NOW = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8');
  // 2026-12-11 合進 main 90d02c7（#318 健保眷屬人數，＝光復服務中 gf@379 的 薪資.js 0d2be8cb）：拿掉本功能三處要＝那一版，不再是 f66c407
  const MAIN_COMMIT = '90d02c7761b385382a06e318f365e42e9662a5f5';
  const MAIN_GS = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', MAIN_COMMIT + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  // 2026-12-11 #332（健保眷屬三道防線）合進來之後：再拿掉那三道防線（strip-health-dep.guards，只拿防線、保留 #318 本身）才＝90d02c7
  const stripG = require('./helpers/strip-health-dep').guards;
  eq([stripG(strip(NOW)) === MAIN_GS, strip(OLD) === OLD], [true, true], 'strip-redo-lock 拿掉本功能三處（＋拿掉 #332 健保防線）＝main 90d02c7（含 #318）逐位元組相同；已是舊寫法原樣回傳（別支「跟舊基準比」的測試靠這個 helper）');
  let threw = false; try { strip(NOW.replace('PAYROLL_HANDLERS.redo_lock_bypass_set = handlePayRedoBypassSet_;', '')); } catch (e) { threw = true; }
  eq(threw, true, 'strip-redo-lock：只剩一部分改動 → 丟錯，不靜靜放過');
  // 本版有被擋的 12 月情況：改版前是可以鎖的（證明這道真的有作用）
  const s = env(scene('2026-12'), { src: OLD });
  calc(s, '2026-12');
  eq(lock(s, '2026-12').status, 'final', '對照組：同樣的 12 月資料，改版前可以鎖（這道是新加的擋）');
}

console.log('\n══ ⑥ 管理動作 redo_lock_bypass_set ══');
{
  const PROP = 'PAY_REDO_BYPASS';
  const START = { PAY_TIMING: 'resp', ZZ_OTHER: 'keep', PAY_BATCH_READ: 'compare', REQ_CARD_TRIP_COVER: '1' };
  const mk = (props) => {
    const m = H.make({ payroll: true, props: Object.assign({}, props) });
    m.sb.console = { log: () => {}, warn: () => {}, error: () => {}, info: () => {} };
    m.call = (b) => JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ action: 'redo_lock_bypass_set', admin_key: 'ADM' }, b)) } }).text);
    m.now = () => JSON.stringify(Object.keys(m.props).sort().map((k) => [k, m.props[k]]));
    m.bypassed = () => JSON.parse(m.run('JSON.stringify(payRedoBypassed_())'));
    return m;
  };
  const m = mk(START);
  const p0 = m.now();
  eq(JSON.parse(m.run('JSON.stringify(typeof PAYROLL_HANDLERS.redo_lock_bypass_set === "function")')), true, 'PAYROLL_HANDLERS 有 redo_lock_bypass_set（doPost 走得到）');
  eq([m.call({ mode: 'on', admin_key: 'WRONG' }), m.call({ mode: 'on', admin_key: undefined }), m.call({ mode: 'get', admin_key: '' }), m.now() === p0],
    [{ ok: false, error: 'unauthorized' }, { ok: false, error: 'unauthorized' }, { ok: false, error: 'unauthorized' }, true], '金鑰錯／沒帶／空字串：unauthorized、屬性不動（get 也要金鑰）');
  const SF = { ok: false, error: 'scope_forbidden', detail: '集團功能，限系統管理者' };
  eq([m.call({ mode: 'on', scope: ['MZTMC'] }), m.call({ mode: 'on', scope: 'MZTMC' }), m.call({ mode: 'off', scope: [] }), m.now() === p0], [SF, SF, SF, true], '帶門市範圍（非 *）：scope_forbidden、屬性不動');
  const BAD = ['ON', 'On', ' on', 'off ', 'OFF', 'Get', '1', '0', 'true', 'yes', '', 'compare', PROP, null, 1, 0, true, false, ['on'], { mode: 'on' }, undefined];
  eq([BAD.map((x) => m.call({ mode: x }).error).every((e) => e === 'bad_mode'), m.now() === p0], [true, true], 'mode 不是 on／off／get 原字（' + BAD.length + ' 種）：一律 bad_mode、不寫');
  eq([m.call({ mode: 'get' }), m.bypassed(), m.now() === p0], [{ ok: true, on: false }, false, true], '沒設：get 回 on:false、檢查照跑');
  const n0 = Object.keys(m.props).length;
  eq(m.call({ mode: 'on', key: 'PAY_TIMING', value: '0', val: 'x', name: 'ZZ_OTHER' }), { ok: true, on_before: false, on_after: true }, 'on：{ok, on_before:false, on_after:true}；夾帶 key／value／name 沒作用');
  const diffKeys = (before) => { const a = new Map(JSON.parse(before)), b = new Map(JSON.parse(m.now())); return Array.from(new Set([...a.keys(), ...b.keys()])).filter((k) => a.get(k) !== b.get(k)).sort(); };
  eq([diffKeys(p0), m.props[PROP], Object.keys(m.props).length - n0, m.bypassed()], [[PROP], '1', 1, true], 'on 只多 PAY_REDO_BYPASS＝"1" 這一個屬性（屬性數 +1：光復會從 50 變 51）、payRedoBypassed_() 讀到跳過');
  eq(m.call({ mode: 'get' }), { ok: true, on: true }, 'get：on:true');
  eq(m.call({ mode: 'off' }), { ok: true, on_before: true, on_after: false }, 'off：{ok, on_before:true, on_after:false}');
  eq([PROP in m.props, m.now() === p0, Object.keys(m.props).length - n0, m.bypassed()], [false, true, 0, false], 'off＝刪屬性：全部屬性回到一開始一模一樣（屬性數回原數）、檢查恢復');
  eq(m.call({ mode: 'off' }), { ok: true, on_before: false, on_after: false }, '已經是 off 再送 off：不出錯');
  const m2 = mk(Object.assign({}, START, { [PROP]: 'yes' }));
  eq([m2.call({ mode: 'get' }), m2.bypassed()], [{ ok: true, on: false, other: true }, false], '屬性是別的值（yes）：get 回 on:false＋other:true（不回值）、檢查照跑');
  eq([m2.call({ mode: 'off' }), PROP in m2.props], [{ ok: true, on_before: false, on_after: false }, false], '別的值時送 off：刪掉');
  // 寫入／讀回失敗
  const m3 = mk(START);
  m3.sb.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => { throw new Error('quota'); }, deleteProperty: () => {} }) };
  eq(m3.call({ mode: 'on' }), { ok: false, error: 'set_failed', on_before: false }, '寫不進去（例：屬性超過上限）→ set_failed，不假裝成功');
  const m4 = mk(START);
  m4.sb.PropertiesService = { getScriptProperties: () => ({ getProperty: () => { throw new Error('x'); }, setProperty: () => {}, deleteProperty: () => {} }) };
  eq(m4.call({ mode: 'get' }), { ok: false, error: 'read_failed' }, '讀不到 → read_failed');
  const m5 = mk(START);
  m5.sb.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {}, deleteProperty: () => {} }) };
  eq(m5.call({ mode: 'on' }), { ok: false, error: 'not_applied', on_before: false, on_after: false }, '寫了讀回來不對 → not_applied');
}

console.log(`\n${fail ? '❌' : '✅'} redo-lock：${pass} 過、${fail} 錯`);
process.exitCode = fail ? 1 : 0;
