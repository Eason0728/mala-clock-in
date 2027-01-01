/* 同一天有補休又有加班：補休不扣兩次（2027-01-01，2026-12 薪資起；Payroll.gs PAY_COMP_SD_FROM）
 * 規則（白話）：正職、上班日，當天加班＝max(舊算法 max(核定−8,0)，min(max(核定＋當天補休−8,0)，當天已核准沒作廢的加班單))；月底照舊扣補休。絕不低於舊算法。
 * 手算（寫死）：月工資 M＝30000＋3000＋3000＋3000＝39000，R＝M÷240＝162.5，1.34R＝217.75，1.67R＝271.375
 *   A  12/07 核定 8.25、補休 0.25、單 0.5：加班 0.5−0.25＝0.25 → 54.44→54（舊 0）
 *   B  12/07 核定 7.5、補休 1、單 0.5，另 12/09 核定 10、單 2：2＋0.5−1＝1.5 → 326.63→327（舊／沒單 1 → 218）
 *   C  12/07 核定 6、補休 2：沒有加班，抵不掉 2（不變）
 *   D  12/07 核定 10、補休 1、單 3：1.34×2＋1.67×1，先扣 1.34 段 1 → 218＋271（舊 218）
 *   E  12/07 核定 10、補休 0.5、單 2：仍是 2，扣 0.5 → 1.5 → 327（不變）
 *   F  12/07 核定 6、補休 3、單被退回：0，抵不掉 3（不變）
 *   G  12/07 核定 8.25、補休 0.5、單 0.5：min(0.75, 0.5)＝0.5，扣 0.5 → 0、抵不掉 0（舊 0.25−0.5 → 抵不掉 0.25）
 *   X  跨店：本店 8＋支援 1、補休 1、單 2（本店 1＋支援 1）：加班 2，支援最多吸收自己的 1 → 一半；扣 1 後剩 1 → 支援請款 0.5 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const { load, ftEmp, ptEmp, cfg, baseAtt } = require('./helpers/payroll-vm');
const ROOT = path.join(__dirname, '..');
const CUR = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8'), OLD = require('./helpers/strip-comp-same-day')(CUR);
const NEW = process.env.COMP_SD_SRC ? fs.readFileSync(process.env.COMP_SD_SRC, 'utf8') : CUR;   // COMP_SD_SRC＝拿別版 Payroll.gs 跑（確認第 6 段修之前會失敗）
const J = (x) => JSON.parse(JSON.stringify(x)), KEY = 'k';
let pass = 0, fail = 0;
const eq = (g, w, n) => { const ok = JSON.stringify(g) === JSON.stringify(w); ok ? pass++ : fail++; if (!ok || n) console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '\n    得到 ' + JSON.stringify(g) + '\n    應為 ' + JSON.stringify(w))); };

const AP = (date, id, h) => ({ date, emp_id: id, name: '', periods: '09:00-' + (9 + Math.ceil(h)) + ':00', approved_hours: h, status_text: '', manager_name: '主管', entered_at: date + 'T23:00:00+08:00' });
const LV = (date, h, type, o) => Object.assign({ '日期': date, '姓名': '甲員', '假別': type || '補休', '時數': h }, o);
let seq = 0;
const OT = (date, h, o) => Object.assign({ id: 'r' + (++seq), emp_id: 'Z10', name: '甲員', kind: 'ot', date, hours: h, status: 'approved', voided_at: '' }, o);
/* 第 6 段（外部審查第一輪 B1／M1／M2／m1／R1）用：o.mates＝同店其他主檔、o.ros＝本店名冊其他列、o.id＝甲的主檔工號、o.prefix＝本店 emp_prefix、o.xm＝其他對照列、o.missing＝分頁不存在 */
/** ck＝打卡表（hq 本店、lzl 支援店）。o：ap／lv／rq（本店）、sap／slv／srq（支援店）、sched、hol、pt、ym、throwOn */
function world(o) {
  const ym = o.ym || '2026-12', x = (id, acct, emp) => ({ emp_no: 'E1', pay_store: 'MZTHQ', acct_store: acct, emp_id: emp, not_support: 'false', state: 'confirmed', synced_at: '2026-12-20T09:00:00+08:00' });
  return {
    today: o.today || (ym === '2026-11' ? '2026-12-02' : '2027-01-02'), ym, throwOn: o.throwOn || [], missing: o.missing || [], sched: Object.assign({ [o.id || 'Z10']: o.sched || {} }, o.sched2),
    data: { master: [(o.pt ? ptEmp : ftEmp)({ emp_id: o.id || 'Z10', name: '甲員', store: 'MZTHQ' })].concat(o.mates || []), xmap: [x(1, 'HQ', 'Z10'), Object.assign(x(2, 'MZTLZL', 'LZ13'), o.xs)].concat(o.xm || []),
      store: [{ code: 'HQ', name: '總部', clock_ss_id: 'hq', emp_prefix: '', active: 'true', support_group: '*' }, { code: 'MZTHQ', name: '墨竹亭總部', clock_ss_id: 'hq', emp_prefix: o.prefix || '', active: 'true', support_group: 'mzt' },
        { code: 'MZTLZL', name: '墨竹亭六張犁', clock_ss_id: 'lzl', emp_prefix: '', active: 'true', support_group: 'mzt' }],
      holiday: [{ ym, red_days: 9, note: '', dates: o.hol || '', store: '' }], config: [], run: [], item: [], input: o.input || [], bonus: [], audit: [], leave_type: [], leave_span: [], leave_event: [], cost_snapshot: [], hol_emp: [] },
    ck: { hq: { roster: [{ emp_id: 'Z10', name: '甲員', active: true }].concat(o.ros || []), events: [], approved: o.ap || [], leave: o.lv || [], requests: o.rq || [] },
      lzl: { roster: [{ emp_id: 'LZ13', name: '甲員', active: true }], events: [], approved: o.sap || [], leave: o.slv || [], requests: o.srq || [] } },
  };
}
function env(w, src) {
  const s = load({ data: J(w.data), clock: {}, today: w.today, payrollSrc: src || NEW });
  s.__CK = J(w.ck); s.__SCHED = J(w.sched); s.__THROW = w.throwOn; s.__MISS = w.missing; s.__READS = [];
  vm.runInContext(`CONFIG.ADMIN_KEY = '${KEY}'; getSS = function () { return null; };
    payClockRead = function (store, sheet) { var r = __DATA.store.filter(function (x) { return x.code === String(store); })[0], id = r ? r.clock_ss_id : '';
      __READS.push(id + '|' + sheet);
      if (__THROW.indexOf(id + '|' + sheet) >= 0) throw new Error('打不開');
      if (__MISS.indexOf(id + '|' + sheet) >= 0) { PAY_CLOCK_MISSING[payStore(store) + '|' + sheet] = true; return []; }
      return ((__CK[id] || {})[sheet] || []).map(function (x) { return Object.assign({}, x); }); };
    paySchedIndex_ = function () { return {}; };
    paySchedMonth_ = function (ym, st, emps) { var o = {}; emps.forEach(function (e) { o[e.emp_id] = JSON.parse(JSON.stringify(__SCHED[e.emp_id] || {})); }); return o; };
    checkPnlKey_ = function () { return null; }; pnlEstimateSheetsReady_ = function () { return true; };`, s);
  return s;
}
const calc = (w, src) => J(env(w, src).call('handlePayrollCalc', { admin_key: KEY, ym: w.ym, store: w.st || 'MZTHQ', dry_run: true }));
const view = (r, id) => { const x = r.results.filter((y) => y.emp_id === (id || 'Z10'))[0] || r.results[0]; return { ot: x.earn.filter((i) => /^ot_/.test(i.item_key)).map((i) => [i.item_key, i.qty, i.amount]), used: x.ot_info.comp_h, over: x.ot_info.comp_over_h }; };
const V = (o, src) => view(calc(world(o), src));
const same = (o, n) => { const w = world(o); eq(calc(w), calc(w, OLD), n); };
const D = '2026-12-07', D2 = '2026-12-09', W = { [D]: { t: 'W' }, [D2]: { t: 'W' } };
const w43 = (q, a) => [['ot_w43', q, a]];

console.log('══ 1) 手算案例 ══');
const A = { sched: W, ap: [AP(D, 'Z10', 8.25)], lv: [LV(D, 0.25)], rq: [OT(D, 0.5)] };
eq([V(A, OLD), V(A)], [{ ot: [], used: 0.25, over: 0 }, { ot: w43(0.25, 54), used: 0.25, over: 0 }], 'A 實例：8.25、補休 0.25、單 0.5 → 0.25 小時 54 元（舊 0）');
eq(V(Object.assign({}, A, { sched: {} })).ot, w43(0.25, 54), 'A 班表查不到＝先當上班日，一樣');
eq(V(Object.assign({}, A, { sched: { [D]: { t: 'L', l: '補' } } })).ot, w43(0.25, 54), 'A 班表排請假日＝照上班日，一樣');
const B = { sched: W, ap: [AP(D, 'Z10', 7.5), AP(D2, 'Z10', 10)], lv: [LV(D, 1)], rq: [OT(D, 0.5), OT(D2, 2)] };
eq([V(B, OLD), V(B)], [{ ot: w43(1, 218), used: 1, over: 0 }, { ot: w43(1.5, 327), used: 1, over: 0 }], 'B 7.5＋補休 1、單 0.5 → 那天加班 0.5，月底扣 1');
same(Object.assign({}, B, { rq: [OT(D2, 2)] }), 'B 沒有那天的加班單 → 那天加班 0，跟舊算法逐字相同');
eq(V({ sched: W, ap: [AP(D, 'Z10', 7.5)], lv: [LV(D, 1)], rq: [OT(D, 0.5)] }), { ot: [], used: 0.5, over: 0.5 }, 'B2 只有那一天：加班 0.5 全抵，抵不掉 0.5（跟補休帳 0.5−1 一致，照舊擋鎖月）');
const C = { sched: W, ap: [AP(D, 'Z10', 6)], lv: [LV(D, 2)], rq: [OT(D, 2)] };
eq(V(C), { ot: [], used: 0, over: 2 }, 'C 6＋補休 2：沒有加班'); same(C, 'C 跟舊算法逐字相同');
const Dd = { sched: W, ap: [AP(D, 'Z10', 10)], lv: [LV(D, 1)], rq: [OT(D, 3)] };
eq([V(Dd, OLD).ot, V(Dd).ot], [w43(1, 218), [['ot_w43', 1, 218], ['ot_w53', 1, 271]]], 'D 10＋補休 1、單 3 → 3 小時跨 1.67');
const E = { sched: W, ap: [AP(D, 'Z10', 10)], lv: [LV(D, 0.5)], rq: [OT(D, 2)] };
eq(V(E), { ot: w43(1.5, 327), used: 0.5, over: 0 }, 'E 10＋補休 0.5、單 2 → 仍是 2（扣 0.5 剩 1.5）'); same(E, 'E 跟舊算法逐字相同');
const F = { sched: W, ap: [AP(D, 'Z10', 6)], lv: [LV(D, 3)], rq: [OT(D, 1, { status: 'rejected' })] };
eq(V(F), { ot: [], used: 0, over: 3 }, 'F 6＋補休 3、單被退回 → 0'); same(F, 'F 跟舊算法逐字相同');
eq([V({ sched: W, ap: [AP(D, 'Z10', 8.25)], lv: [LV(D, 0.5)], rq: [OT(D, 0.5)] }, OLD), V({ sched: W, ap: [AP(D, 'Z10', 8.25)], lv: [LV(D, 0.5)], rq: [OT(D, 0.5)] })],
  [{ ot: [], used: 0.25, over: 0.25 }, { ot: [], used: 0.5, over: 0 }], 'G 單不夠加回後的時數：照單認 0.5');

console.log('\n══ 2) 不變的：日別、假別、月份、計時、沒有補休、單據狀態 ══');
[['休息日', { t: 'H' }, ''], ['例假', { t: 'R' }, ''], ['國定假日（節日清單）', { t: 'W' }, D], ['國定假日（班表 L國）', { t: 'L', l: '國' }, '']].forEach(([n, c, hol]) => same(Object.assign({}, A, { sched: { [D]: c }, hol, rq: [OT(D, 9)] }), n + '不加回'));
['特休', '事假', '病假'].forEach((t) => same(Object.assign({}, A, { lv: [LV(D, 0.25, t)] }), t + '不加回'));
eq(V(Object.assign({}, A, { lv: [LV(D, 0.25), LV(D, 2, '特休')], rq: [OT(D, 5)] })).ot, w43(0.25, 54), '同一天另有特休 2：只加回補休 0.25（不是 2.25）');
{ const N = { ym: '2026-11', sched: { '2026-11-17': { t: 'W' } }, ap: [AP('2026-11-17', 'Z10', 8.25)], lv: [LV('2026-11-17', 0.25)], rq: [OT('2026-11-17', 0.5)] };
  same(N, '2026-11 整包回應跟舊算法逐字相同');
  const w = world(N), g = (src) => J(env(w, src).call('handlePayrollInputs', { admin_key: KEY, ym: '2026-11', store: 'MZTHQ' }));
  eq(g(), g(OLD), '2026-11 出勤資料回應也逐字相同（不多 day_comp）'); }
same(Object.assign({}, A, { pt: true }), '計時不變');
same(Object.assign({}, A, { lv: [] }), '沒有補休不變');
same(Object.assign({}, A, { lv: [LV(D2, 0.25)] }), '補休在別天不變');
[['待審', { status: 'pending' }], ['已核准但作廢', { voided_at: '2026-12-08T10:00:00+08:00' }], ['別人的單', { name: '乙員', emp_id: 'Z99' }], ['出差單', { kind: 'trip' }], ['別天的單', { date: D2 }]].forEach(([n, o]) => same(Object.assign({}, A, { rq: [OT(D, 0.5, o)] }), '加班單' + n + '：照舊算法'));
{ const r = OT(D, 0.5); eq(V(Object.assign({}, A, { ap: [AP(D, 'Z10', 8.25)], lv: [LV(D, 1)], rq: [r, r] })), { ot: [], used: 0.5, over: 0.5 }, '同一張單（同 id）出現兩次只算一次'); }

console.log('\n══ 3) 支援門市 ══');
const S0 = { sched: W, ap: [AP(D, 'Z10', 8.25)], sap: [AP(D2, 'LZ13', 4)], rq: [OT(D, 0.5)] };
eq([V(Object.assign({}, S0, { slv: [LV(D, 0.25)] }), OLD).ot, V(Object.assign({}, S0, { slv: [LV(D, 0.25)] })).ot], [[], w43(0.25, 54)], '補休登記在支援門市帳號 → 也加回');
eq(V(Object.assign({}, S0, { lv: [LV(D, 0.25, '補休', { mirror_src: 'MZTLZL' })], slv: [LV(D, 0.25)] })), { ot: w43(0.25, 54), used: 0.25, over: 0 }, '本店已有支援店抄來的鏡像列：同一筆只算一次');
eq(V(Object.assign({}, S0, { lv: [LV(D, 0.25)], slv: [LV(D, 0.25)], rq: [OT(D, 1)] })), { ot: w43(0.25, 54), used: 0.5, over: 0 }, '兩家各請 0.25（不同打卡表）：加回 0.5、也扣 0.5');
const Sf = Object.assign({}, S0, { lv: [LV(D, 0.25)], rq: [], srq: [OT(D, 0.5, { emp_id: 'LZ13' })] });
eq(V(Sf).ot, w43(0.25, 54), '加班單開在支援門市帳號 → 算進上限');
same(Object.assign({}, Sf, { srq: [OT(D, 0.5, { emp_id: 'LZ99' })] }), '支援門市別的帳號的單不算');
same(Object.assign({}, S0, { lv: [LV(D, 0.25)], throwOn: ['lzl|requests'] }), '支援門市申請單讀不到 → 整個人照舊算法');
{ const X = { sched: W, ap: [AP(D, 'Z10', 8)], sap: [AP(D, 'LZ13', 1)], lv: [LV(D, 1)], rq: [OT(D, 1)], srq: [OT(D, 1, { emp_id: 'LZ13' })] }, r = calc(world(X)).results[0];
  eq([view({ results: [r] }).ot, r.ot_info.cross_ot, r.ot_info.xclaim.map((c) => [c.code, c.h43])], [w43(1, 218), [{ code: 'MZTLZL', name: '墨竹亭六張犁', h43: 0.5, h53: 0 }], [['MZTLZL', 0.5]]], 'X 跨店請款：支援最多吸收自己那天 1 小時 → 0.5'); }

console.log('\n══ 4) 手動工時列、月中草稿、損益估算、28 天週期 ══');
{ const inp = [{ ym: '2026-12', emp_id: 'Z10', store: 'MZTHQ', hours: 8.25, hours_manual: '1', support: '[]' }];
  eq(V(Object.assign({}, A, { input: inp })).ot, w43(0.25, 54), '有存過手動工時：逐日補休仍取打卡歸集'); }
{ const w = world(Object.assign({}, A, { today: '2026-12-09' })); eq(view(calc(w)).ot, w43(0.25, 54), '月中草稿（算到 12/08）也一樣');
  const p = (src) => J(env(w, src).call('handlePnlLaborEstimate_', { key: 'x', ym: '2026-12', store: 'MZTHQ' })), a = p(), b = p(OLD);
  // load 的 now 是真時鐘，日期由 today 決定
  eq([a.ok, a.rows.ot_ft - b.rows.ot_ft], [true, 54], '損益估算跟薪資同一套（多 54）'); }
{ const days = (src) => { const s = env(world(A), src); return J(s.call('payCalcOne', ftEmp({ store: 'MZTHQ' }), '2026-12', baseAtt({ hours: 8.25, leaves: { comp: 0.25 }, comp_sd_forms: { [D]: 0.5 },
    daily: { dates: [D], sched: W, day_h: { [D]: 8.25 }, day_leave: {}, hol: {}, day_comp: { [D]: 0.25 } } }), cfg, 9, null)._ot_days); };
  eq([days(), days(OLD)], [{ [D]: 0.25 }, { [D]: 0.25 }], '28 天週期加班（36／46 小時）照實際核定時數，不變'); }
{ const s = env(world(A)), f = (comp, forms) => J(s.call('payCalcOne', ftEmp({ store: 'MZTHQ' }), '2026-12', baseAtt({ hours: 8.25, leaves: { comp }, comp_sd_forms: forms,
    daily: { dates: [D], sched: W, day_h: { [D]: 8.25 }, day_leave: {}, hol: {}, day_comp: { [D]: 0.25 } } }), cfg, 9, null)).ot_paid_hours;
  eq([f(0.25, { [D]: 0.5 }), f(0.25, null), f(0.2, { [D]: 0.5 })], [0.25, 0, 0.05], '逐日補休跟月合計對不起來、或讀不到加班單 → 照舊算法'); }
{ const s = env(world(Object.assign({}, A, { lv: [] }))); s.call('handlePayrollCalc', { admin_key: KEY, ym: '2026-12', store: 'MZTHQ', dry_run: true });
  const o = env(world(Object.assign({}, A, { lv: [] })), OLD); o.call('handlePayrollCalc', { admin_key: KEY, ym: '2026-12', store: 'MZTHQ', dry_run: true }); eq(s.__READS, o.__READS, '沒有同日補休的店：讀表順序、次數不變'); }

console.log('\n══ 5) 隨機（逐日統計 20000 組＋整條鏈 300 組）══');
{ let seed = 20270101; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, q = (m) => Math.round(rnd() * m * 4) / 4, pick = (a) => a[Math.floor(rnd() * a.length)], R2 = (x) => Math.round(x * 100) / 100;
  const s = env(world(A)); let bad = 0, hit = 0;
  for (let i = 0; i < 20000; i++) {
    const dates = [], sched = {}, day_h = {}, days = {}, forms = {}, hol = {}; let comp = 0, exp = 0;
    for (let d = 1; d <= 5; d++) {
      const k = '2026-12-0' + d, t = pick(['W', 'W', 'W', 'L', 'H', 'R', '']); dates.push(k); if (t) sched[k] = { t }; if (rnd() < 0.1) hol[k] = true;
      const h = pick([0, 6, 7.5, 8, 8.25, q(13)]), c = rnd() < 0.5 ? q(4) : 0, f = rnd() < 0.6 ? q(5) : 0;
      day_h[k] = h; if (c) days[k] = c; if (f) forms[k] = f; comp = R2(comp + c);
      const over = Math.max(h - 8, 0), w = !hol[k] && t !== 'H' && t !== 'R';
      exp += w ? (h > 0 && c ? Math.max(over, Math.min(Math.max(h + c - 8, 0), f)) : over) : t === 'H' && !hol[k] ? h : over;
    }
    const base = { dates, sched, day_h, day_leave: {}, hol, extra_ot: 0 }, o = s.call('payOtDailySum', Object.assign({ comp_h: comp }, base)), n = s.call('payOtDailySum', Object.assign({ comp_h: comp, comp_sd: { days, forms } }, base)), raw = s.call('payOtDailySum', Object.assign({ comp_h: 0, comp_sd: { days, forms } }, base)), none = s.call('payOtDailySum', Object.assign({ comp_h: 0 }, base));
    if (n.ot_month_h > o.ot_month_h + 0.001) hit++;
    if (Math.abs(raw.ot_month_h - exp) > 0.001 || n.ot_month_h < o.ot_month_h - 0.001 || n.comp_over_h > o.comp_over_h + 0.001 || n.ot_month_h - n.comp_over_h > none.ot_month_h + 0.001 || JSON.stringify(n.ot_days) !== JSON.stringify(o.ot_days)) { if (!bad++) console.log(JSON.stringify(base), days, forms); }
  }
  eq(bad, 0, '加班＝公式、不低於舊算法、抵不掉不變多、扣完不超過「完全沒登記補休」的加班、28 天時數不變（其中 ' + hit + ' 組加班變多）');
  let diff = 0, hits = 0;
  for (let i = 0; i < 300; i++) {
    const nov = i % 3 === 0, pt = i % 3 === 1, ym = nov ? '2026-11' : '2026-12', o = { ym, pt, sched: {}, ap: [], lv: [], rq: [], sap: [], slv: [], srq: [] };
    for (let d = 16; d < 26; d++) { const k = ym + '-' + d; o.sched[k] = { t: pick(['W', 'W', 'H', 'R']) };
      if (rnd() < 0.8) o.ap.push(AP(k, 'Z10', pick([7.5, 8.25, 10, 11]))); if (rnd() < 0.3) o.sap.push(AP(k, 'LZ13', pick([1, 4])));
      if (rnd() < 0.3) o.lv.push(LV(k, pick([0.25, 1]), i % 3 === 2 ? pick(['特休', '事假']) : '補休')); if (rnd() < 0.2 && i % 3 !== 2) o.slv.push(LV(k, 0.5));
      if (rnd() < 0.6) o.rq.push(OT(k, pick([0.5, 2, 4]))); }
    const w = world(o); if (JSON.stringify(calc(w)) !== JSON.stringify(calc(w, OLD))) diff++; else hits++;
  }
  eq([diff, hits], [0, 300], '11 月／計時／12 月只有特休事假：整包回應跟舊算法逐字相同'); }

console.log('\n══ 6) 外部審查第一輪 ══');
// B1：同店兩位同名正職（Z10、Z99），各核定 8.25、各有單 0.25；甲的補休 0.25 登記在支援帳號
const other = (n) => ftEmp({ emp_id: 'Z99', name: n || '甲員', store: 'MZTHQ' }), ro = (id, n) => ({ emp_id: id, name: n || '甲員', active: true });
const B1 = { sched: W, sched2: { Z99: W }, mates: [other()], ros: [ro('Z99')], ap: [AP(D, 'Z10', 8.25), AP(D, 'Z99', 8.25)], sap: [AP(D2, 'LZ13', 4)], slv: [LV(D, 0.25)], rq: [OT(D, 0.25), OT(D, 0.25, { emp_id: 'Z99' })] };
{ const r = calc(world(B1)); eq([view(r), view(r, 'Z99').ot], [{ ot: [], used: 0.25, over: 0 }, w43(0.25, 54)], 'B1 同名不同帳號：甲只認自己的單 0.25 → 0 元（不吃到乙的單）'); }
same(Object.assign({}, B1, { rq: [OT(D, 0.5), OT(D, 0.25, { emp_id: 'Z99' })] }), 'B1 甲自己的單 0.5、同月另有同名者的單 → 整月照舊算法（已知限制，可能少補）');
eq(V(Object.assign({}, B1, { rq: [OT(D, 0.5), OT('2026-11-30', 1, { emp_id: 'Z99' }), OT(D, 1, { emp_id: 'Z99', status: 'rejected' }), OT(D, 1, { emp_id: 'Z99', voided_at: '2026-12-08' })] })).ot, w43(0.25, 54), '同名者只有別月、退回、作廢的單 → 照樣補');
const Af = Object.assign({}, A, { rq: [OT(D, 0.5, { emp_id: 'OLD1' })] });   // 單上是查不到的舊工號
same(Af, '單上是換過的舊工號 → 照舊算法（已知限制）');
same(Object.assign({}, A, { rq: [OT(D, 0.5), OT(D2, 1, { emp_id: '' })] }), '同月另一天有一張同名、工號空白的單 → 整月照舊算法');
eq(V(Object.assign({}, A, { rq: [OT(D, 0.5, { name: '甲員（改名）' })] })).ot, w43(0.25, 54), '工號是本人、單上姓名不同：照工號算');
same(Object.assign({}, Af, { mates: [other()], ros: [ro('Z99')], sched2: { Z99: W }, rq: [OT(D, 0.5), OT(D, 1, { emp_id: '' })] }), '名冊同名兩列、有一張單分不出是誰 → 整個人照舊算法');
eq(V(Object.assign({}, A, { mates: [ftEmp({ emp_id: 'Z10', name: '乙員', store: 'HQ' })] })).ot, w43(0.25, 54), '別家主檔用同一個工號：只看工號，跟核定時數歸人一致');
eq(V(Object.assign({}, A, { mates: [ftEmp({ emp_id: 'Z10', name: '甲員', store: 'HQ' })] })).ot, w43(0.25, 54), '共用打卡表的別家主檔是同一個人 → 照樣補');
eq(V(Object.assign({}, A, { xm: [{ emp_no: 'E2', pay_store: 'MZTHQ', acct_store: 'HQ', emp_id: 'Z10', not_support: 'false', state: 'confirmed' }] })).ot, w43(0.25, 54), '打卡對照怎麼寫不影響本店認單');
{ // 主檔帶前綴、名冊兩個編號都在：單開在去前綴的帳號 → 對得到
  const w = world(Object.assign({}, A, { id: 'PZ10', prefix: 'P', ap: [AP(D, 'PZ10', 8.25)] })); w.ck.hq.roster = [ro('PZ10')];
  eq(calc(w), calc(w, OLD), '主檔工號帶前綴、單開在去前綴的工號 → 照舊算法');
  w.ck.hq.requests[0].emp_id = 'PZ10'; eq(view(calc(w), 'PZ10').ot, w43(0.25, 54), '主檔工號帶前綴、單也是同一個工號 → 補'); }
// 外部審查第二輪
{ const o = Object.assign({}, A, { rq: [OT(D, 0.5, { emp_id: 'OLD1' })], ap: [AP(D, 'Z10', 8.25), AP('2026-11-20', 'OLD1', 8)] }); same(o, 'B2 換過工號、舊工號有歷史核定、單在舊工號 → 照舊算法（不變式 3，可能少補）'); }
{ const o = { id: 'PZ10', prefix: 'P', sched: W, sched2: { Z10: W }, mates: [ftEmp({ emp_id: 'Z10', name: '甲員', store: 'MZTHQ' })], ap: [AP(D, 'PZ10', 8.25), AP(D, 'Z10', 8.25)], sap: [AP(D2, 'LZ13', 4)], slv: [LV(D, 0.25)],
    rq: [OT(D, 0.25, { emp_id: 'PZ10' }), OT(D, 0.25)] }, w = world(o); w.ck.hq.roster.push(ro('PZ10')); w.data.xmap[0].emp_id = 'PZ10';
  const r = calc(w); eq([view(r, 'PZ10'), view(r, 'Z10').ot], [{ ot: [], used: 0.25, over: 0 }, w43(0.25, 54)], 'B3 去前綴剛好是同名同事的工號：甲 0 元（不吃到乙的單）'); }
{ const xm = ['E1', 'E2'].map((n) => ({ emp_no: n, pay_store: 'MZTHQ', acct_store: 'HQ', emp_id: 'OLD1', not_support: 'false', state: 'confirmed' }));
  same(Object.assign({}, A, { rq: [OT(D, 0.25), OT(D, 0.25, { emp_id: 'OLD1' })], xm }), 'R3 OLD1 同時對照到本人和別人 → 照舊算法'); }
{ // M3：預設店留空＝LOCAL、另一家明填同一份表；OLD1 掛在另一家代號
  const w = world(Object.assign({}, A, { rq: [OT(D, 0.5, { emp_id: 'OLD1' })], ros: [ro('OLD1')], xm: [{ emp_no: 'E1', pay_store: 'SSLGF', acct_store: 'ALIAS', emp_id: 'OLD1', not_support: 'true', state: 'confirmed' }] }));
  w.st = 'SSLGF'; w.data.master[0].store = 'SSLGF'; Object.assign(w.data.xmap[0], { pay_store: 'SSLGF', acct_store: 'SSLGF' }); w.ck[''] = w.ck.hq;
  w.data.store.push({ code: 'SSLGF', name: '預設店', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }, { code: 'ALIAS', name: '別名店', clock_ss_id: 'hq', emp_prefix: '', active: 'true', support_group: 'sxl' });
  eq(calc(w), calc(w, OLD), 'M3 同一份打卡表兩種寫法、OLD1 掛在別名店 → 照舊算法（可能少補）');
  w.ck[''].requests[0].emp_id = 'Z10'; eq(view(calc(w)).ot, w43(0.25, 54), 'M3 對照：單在主檔工號 → 補'); }
{ const s = env(world(Object.assign({}, A, { lv: Array.from({ length: 30 }, (_, i) => LV('2026-12-' + String(i + 1).padStart(2, '0'), 0.25)) }))); vm.runInContext("var __N = 0; var __pr = payRead; payRead = function (k) { if (k === 'master') __N++; return __pr(k); };", s);
  const c = s.call('payCollect', '2026-12', 6, 'MZTHQ', []); eq([Object.keys(c.Z10.day_comp).length, vm.runInContext('__N', s)], [30, 1], 'm3 30 筆補休：主檔只讀、只掃一次'); }
// 總部鏡像：央廚（lzl 代替）抄來的核定，單只在來源店
const MIR = { sched: W, ap: [Object.assign(AP(D, 'Z10', 8.25), { mirror_src: 'MZTLZL' })], lv: [LV(D, 0.25, '補休', { mirror_src: 'MZTLZL' })], xs: { not_support: 'true' } };
eq(V(Object.assign({}, MIR, { srq: [OT(D, 0.5)] })).ot, w43(0.25, 54), '總部鏡像：單只開在來源店、同一個工號 → 對得到');
// M1
const M1 = Object.assign({}, MIR, { rq: [OT(D, 0.5)] });
eq(V(M1).ot, w43(0.25, 54), 'M1 對照：鏡像來源讀得到');
same(Object.assign({}, M1, { throwOn: ['lzl|requests'] }), 'M1 鏡像來源申請單讀取失敗 → 照舊算法');
same(Object.assign({}, M1, { missing: ['lzl|requests'] }), 'M1 鏡像來源沒有申請單分頁 → 照舊算法');
same(Object.assign({}, A, { missing: ['hq|requests'] }), 'M1 本店沒有申請單分頁 → 照舊算法');
same(Object.assign({}, S0, { lv: [LV(D, 0.25)], missing: ['lzl|requests'] }), 'M1 支援門市沒有申請單分頁 → 照舊算法');
{ const s = env(world(Object.assign({}, A, { throwOn: ['hq|approved'] }))), rb = {}, n = () => s.__READS.length, f = () => s.call('payCompSdForms_', rb, 'MZTHQ', '2026-12', ftEmp({ emp_id: 'Z10', name: '甲員', store: 'MZTHQ' }), null);
  let a; try { a = f(); } catch (e) { a = '例外'; } const n1 = n(); let b; try { b = f(); } catch (e) { b = '例外'; }
  eq([a, b, rb.MZTHQ === null, n() - n1], [null, null, true, 0], 'M1 approved 讀不到 → null，失敗狀態有快取（第二個人不重讀）'); }
// M2
{ const D1 = '2026-12-01', M2 = { sched: { [D1]: { t: 'W' }, [D]: { t: 'W' } }, ap: [AP(D1, 'Z10', 9), AP(D, 'Z10', 10.75)], sap: [AP(D, 'LZ13', 0.25)], lv: [LV(D, 1)], rq: [OT(D1, 1), OT(D, 4)] };
  const c = (src) => { const o = calc(world(M2), src).results[0].ot_info; return [o.cross_ot.map((x) => [x.h43, x.h53]), o.xclaim.map((x) => [x.h43, x.h53])]; };
  eq([c(), c(OLD)], [[[[0.13, 0.12]], [[0.13, 0.12]]], [[[0.17, 0.08]], [[0.17, 0.08]]]], 'M2 兩段取整合計 0.25，不超過支援門市自己的 0.25');
  let q = 7, bad = 0; const rnd = () => (q = (q * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, r = (m) => Math.round(rnd() * m * 4) / 4;
  const s = env(world(A));
  for (let i = 0; i < 3000; i++) {
    const sup = 0.25 + r(5), own = 2 + r(9), comp = 0.25 + r(3), form = r(8), day = { [D]: own + sup }, left = s.call('payOtDailySum', { dates: [D], sched: W, day_h: day, day_leave: {}, hol: {}, comp_h: r(3), comp_sd: { days: { [D]: comp }, forms: { [D]: form } } });
    const xd = s.call('payOtCrossDays_', { day_h: { [D]: own } }, { stores: [{ code: 'A', name: 'A', acct: 'a', days: [{ date: D, hours: sup, periods: '' }] }] }), cr = s.call('payCompSdCross_', { [D]: [] }, xd, left);
    if (!left.comp_sd_add) continue;
    const p = s.call('payOtCrossPremium_', left, cr)[0] || { h43: 0, h53: 0 }; if (p.h43 + p.h53 > sup + 1e-9 || p.h53 < 0) bad++;
  }
  eq(bad, 0, 'M2 隨機 3000 組：有加回的那天請款合計不超過支援時數'); }
// m1
{ const w = world(Object.assign({}, A, { pt: true })), g = (src) => J(env(w, src).call('handlePayrollInputs', { admin_key: KEY, ym: '2026-12', store: 'MZTHQ' })); eq(g(), g(OLD), 'm1 計時：出勤資料回應跟舊版逐字相同（沒有 day_comp）'); }
// R1：支援門市名冊讀不到 → comp_xerr；本店補休 0.25 讀得到、單也讀得到
{ const R = Object.assign({}, S0, { lv: [LV(D, 0.25)], slv: [LV(D2, 0.5)], throwOn: ['lzl|roster'] }); eq(calc(world(R)).results[0].ot_info.comp_xerr, true, 'R1 前提：comp_xerr'); same(R, 'R1 支援門市補休沒讀全 → 整個人照舊算法'); }

console.log('\n' + (fail ? '❌ ' : '✅ ') + pass + ' 通過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
