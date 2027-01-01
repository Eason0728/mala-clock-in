/* 跨店支援請款固定費率（主管 2026-12-01 定案，2026-11 薪資起）：
 *   請款＝支援核定時數 × 固定費率；費率只看同仁原單位（薪資主檔所在計薪單位）：總部 HQ／MZTHQ／SSLHQ＝300、其餘（門市、央廚）＝250。
 *   不分正職計時、不看職級、不分加班（加班與假日加成歸 0）、金額欄手填不採用。支援的認定（對照表、not_support、同組、時數來源）沿用現行。
 *   2026-10 以前照舊（兩段式、手填優先、加成）。同仁實領不受影響（請款與 payCalcOne 是兩筆）。
 * 前端 payroll.html（supClaimRate／costTotals）與後端 Payroll.gs（pnlSupClaimRate_／paySupClaimRows_）同一組輸入兩邊都跑。
 * 全部虛構門市代碼以外的姓名、工號、金額。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..');
const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
const P = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
const J = (x) => JSON.parse(JSON.stringify(x));
const r2 = (x) => Math.round(x * 100) / 100;
let pass = 0, fail = 0;
const chk = (n, g, w) => { const a = JSON.stringify(g), b = JSON.stringify(w), ok = a === b; ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + ': ' + a + (ok ? '' : ' ← 應為 ' + b)); };

/* ── 後端 sandbox（真 Code.gs＋Payroll.gs；資料層換記憶體）── */
const STORES = () => [
  { code: 'SSLGF', name: '小辛辣光復', clock_ss_id: '', active: 'true', support_group: 'sxl' },
  { code: 'SSLHQ', name: '小辛辣總部', clock_ss_id: 'ck-hq', active: 'true', support_group: 'sxl' },
  { code: 'HQ', name: '鼎兆元總部', clock_ss_id: 'ck-hq', active: 'true', support_group: '*' },
  { code: 'MZTHQ', name: '墨竹亭總部', clock_ss_id: 'ck-hq', active: 'true', support_group: 'mzt' },
  { code: 'CF', name: '中央廚房', clock_ss_id: 'ck-cf', active: 'true', support_group: '*' },
  { code: 'MZTGF', name: '墨竹亭光復', clock_ss_id: 'ck-gf', active: 'true', support_group: 'mzt' },
  { code: 'MZTMC', name: '墨竹亭美村', clock_ss_id: 'ck-mc', active: 'true', support_group: 'mzt' },
  { code: 'MZTJS', name: '墨竹亭金山', clock_ss_id: 'ck-js', active: 'true', support_group: 'mzt' },
];
const EMP = (id, store, o) => Object.assign({ emp_id: id, name: id + '君', store, is_full_time: 'true', base: 36000, ot_rate: 240,
  wage: 0, skill_allow: 2000, night_allow: 0, mgr_allow: 5000, editor_allow: 0, attend_cap: 3000, labor_ins: 0, health_ins: 0, group_ins: 0,
  pension: 0, dormitory: 0, hire_date: '2020-01-01', leave_date: '', meal_allow: 0, active: 'true', gap_rate: 0 }, o);
const MASTER = () => [
  EMP('Q01', 'MZTHQ'),                                                    // 總部正職：去門市（MZTGF）、去美村（MZTMC）
  EMP('Q02', 'HQ', { is_full_time: 'false', base: 0, skill_allow: 0, mgr_allow: 0, attend_cap: 0, wage: 230 }),   // 總部計時：去門市（MZTJS）、去央廚（CF）
  EMP('Q03', 'SSLHQ'),                                                    // 小辛辣總部正職：去光復
  EMP('Q04', 'MZTHQ'),                                                    // 總部同仁的央廚帳號 not_support（常駐央廚，不是支援）
  EMP('Q05', 'MZTHQ'),                                                    // 總部同仁在總部共用打卡表的另一帳號（總部之間不算支援）
  EMP('G01', 'MZTGF'),                                                    // 門市正職：去金山、去美村
  EMP('G02', 'MZTGF', { is_full_time: 'false', base: 0, skill_allow: 0, mgr_allow: 0, attend_cap: 0, wage: 196 }),   // 門市計時：去央廚
  EMP('F01', 'CF'),                                                       // 央廚正職：去門市
];
const XROW = (no, pay, acct, id, o) => Object.assign({ emp_no: no, pay_store: pay, acct_store: acct, emp_id: id, not_support: 'false', state: 'confirmed', synced_at: '2026-11-05T09:00:00+08:00' }, o);
const XMAP = () => [
  XROW('N01', 'MZTHQ', 'MZTHQ', 'Q01'), XROW('N01', 'MZTHQ', 'MZTGF', 'GF91'), XROW('N01', 'MZTHQ', 'MZTMC', 'MC91'),
  XROW('N02', 'HQ', 'HQ', 'Q02'), XROW('N02', 'HQ', 'MZTJS', 'JS92'), XROW('N02', 'HQ', 'CF', 'CF92'),
  XROW('N03', 'SSLHQ', 'SSLHQ', 'Q03'), XROW('N03', 'SSLHQ', 'SSLGF', 'SG93'),
  XROW('N04', 'MZTHQ', 'MZTHQ', 'Q04'), XROW('N04', 'MZTHQ', 'CF', 'CF94', { not_support: 'true' }),
  XROW('N05', 'MZTHQ', 'MZTHQ', 'Q05'), XROW('N05', 'MZTHQ', 'HQ', 'HQ95'),
  XROW('N06', 'MZTGF', 'MZTGF', 'G01'), XROW('N06', 'MZTGF', 'MZTJS', 'JS96'), XROW('N06', 'MZTGF', 'MZTMC', 'MC96'),
  XROW('N07', 'MZTGF', 'MZTGF', 'G02'), XROW('N07', 'MZTGF', 'CF', 'CF97'),
  XROW('N08', 'CF', 'CF', 'F01'), XROW('N08', 'CF', 'MZTGF', 'GF98'),
];
const AP = (date, emp_id, h) => ({ date, emp_id, name: '', periods: '10:00-' + (10 + Math.ceil(h)) + ':00', approved_hours: h, status_text: '正常', manager_name: '值班主管', entered_at: date + 'T23:00:00+08:00' });
const CLOCK = () => ({
  LOCAL: { roster: [], approved: [AP('2026-11-02', 'SG93', 6.5)], events: [], leave: [], requests: [] },
  'ck-hq': { roster: [], approved: [AP('2026-11-03', 'Q01', 8), AP('2026-11-03', 'HQ95', 9)], events: [], leave: [], requests: [] },
  'ck-gf': { roster: [], approved: [AP('2026-11-04', 'GF91', 7.25), AP('2026-11-07', 'GF91', 10), AP('2026-11-05', 'GF98', 4)], events: [], leave: [], requests: [] },
  'ck-mc': { roster: [], approved: [AP('2026-11-08', 'MC91', 6), AP('2026-11-09', 'MC96', 3.75)], events: [], leave: [], requests: [] },
  'ck-js': { roster: [], approved: [AP('2026-11-06', 'JS92', 5), AP('2026-11-10', 'JS96', 8)], events: [], leave: [], requests: [] },
  'ck-cf': { roster: [], approved: [AP('2026-11-06', 'CF92', 2.5), AP('2026-11-11', 'CF94', 8), AP('2026-11-12', 'CF97', 4.5)], events: [], leave: [], requests: [] },
});
function SEED() {
  return { store: STORES(), master: MASTER(), xmap: XMAP(), config: [], leave_type: [], leave_span: [], leave_event: [], bonus: [],
    holiday: ['2026-10', '2026-11', '2026-12'].map((ym) => ({ ym, store: '', red_days: 9 })), run: [], item: [], input: [], audit: [], cost_snapshot: [] };
}
function ctx(src) {
  const sb = { console: { log() {}, warn() {}, error() {} }, Logger: { log() {} },
    SpreadsheetApp: { flush: () => {}, getActive: () => null, openById: () => null },
    Utilities: { formatDate: (d) => d.toISOString() },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) } };
  vm.createContext(sb);
  vm.runInContext(C + '\n' + (src || P), sb);
  sb.__DB = SEED(); sb.__CLOCK = CLOCK();
  vm.runInContext(`
    payRead = function(kind){ return JSON.parse(JSON.stringify(globalThis.__DB[kind] || [])); };
    payReplaceAll = function(kind, rows){ globalThis.__DB[kind] = JSON.parse(JSON.stringify(rows)); };
    payAppend = function(kind, rows){ globalThis.__DB[kind] = (globalThis.__DB[kind] || []).concat(JSON.parse(JSON.stringify(rows || []))); };
    payInvalidate = function(){}; ensurePayrollSheets = function(){};
    checkAdmin = function(){ return true; };
    todayTaipeiStr = function(){ return '2026-12-01'; };
    currentYmTaipei = function(){ return '2026-12'; };
    payHolidaySync = function(){ return {}; };
    paySchedMissingAll_ = function(){ return []; };   // 班表查不到（鎖月另一道閘，跟請款無關）：這裡的假世界沒有排班發布資料
    payClockRead = function(store, sheet){
      const row = globalThis.__DB.store.filter(function(s){ return String(s.code) === String(store); })[0];
      const id = row && row.clock_ss_id ? row.clock_ss_id : (String(store) === 'SSLGF' ? 'LOCAL' : '');
      const t = globalThis.__CLOCK[id] || {};
      return JSON.parse(JSON.stringify(t[sheet] || []));
    };
  `, sb);
  sb.H = (a, b) => vm.runInContext('PAYROLL_HANDLERS', sb)[a](J(Object.assign({ admin_key: 'x' }, b)));
  sb.F = (name) => vm.runInContext(name, sb);
  return sb;
}
/* ── 前端 sandbox（payroll.html 成本分類段）── */
function front(ymv, html) {
  const ai = (html || HTML).indexOf('const COST_REDUCE_EXTRA='), bi = (html || HTML).indexOf('function renderCost(){');
  const sb = { console };
  vm.createContext(sb);
  vm.runInContext('const n=v=>{const x=parseFloat(v);return isNaN(x)?0:x};const r2=v=>Math.round(v*100)/100;const ym=()=>' + JSON.stringify(ymv) + ';const esc=v=>String(v);const nf=v=>String(v);'
    + 'let RESULTS=[],MASTER=[],ATT={},CFG={},STATUS="draft",COST_SNAP=null;' + (html || HTML).slice(ai, bi), sb);
  return sb;
}
const S = ctx();
const rate = S.F('pnlSupClaimRate_');
const F11 = front('2026-11');
const frate = vm.runInContext('supClaimRate', F11);

/* ═════ 1. 費率：只看原單位 ═════ */
console.log('── 1. 費率只看原單位（前端＝後端）');
const rFT = { is_full_time: true, earn: [] };
const rPT = { is_full_time: false, earn: [{ item_key: 'hourly_wage', rate: 230 }, { item_key: 'pt_attend_plus', rate: 20 }] };
[['HQ', 300], ['MZTHQ', 300], ['SSLHQ', 300], [' mzthq ', 300], ['MZTGF', 250], ['MZTMC', 250], ['SSLGF', 250], ['CF', 250], ['', 250]].forEach(([st, want]) => {
  const m = EMP('X', st);
  chk('原單位「' + st + '」正職＝' + want, [rate('2026-11', rFT, m, {}), frate('2026-11', rFT, m, {})], [want, want]);
  chk('原單位「' + st + '」計時＝' + want, [rate('2026-11', rPT, m, {}), frate('2026-11', rPT, m, {})], [want, want]);
});
chk('主檔找不到（空物件）＝250', [rate('2026-11', rFT, {}, {}), frate('2026-11', rFT, {}, {})], [250, 250]);
chk('不看職級：店長津貼、底薪改大也一樣 300', [rate('2026-11', rFT, EMP('X', 'HQ', { base: 90000, mgr_allow: 20000 }), {})], [300]);
/* 月份閘門邊界 */
[['2026-10', null], ['2026-09', null], ['2026-11', 300], ['2026-12', 300], ['2027-01', 300]].forEach(([y, want]) => {
  chk('閘門 ' + y + '（總部）', [rate(y, rFT, EMP('X', 'HQ'), {}), frate(y, rFT, EMP('X', 'HQ'), {})], [want, want]);
});

/* ═════ 2. 請款逐筆：加班／假日加成歸 0、手填金額 11 月起不採用、10 月照舊 ═════ */
console.log('── 2. 請款逐筆（paySupClaimRows_ ＝ costTotals）');
const OI_OT = { xr: 'n4-1122', xclaim: [{ code: 'MZTGF', name: '墨竹亭光復', h43: 2, h53: 1.5, r43: 2, r53: 6, r83: 1, d8: 8, hx: 0 }, { code: 'CF', name: '中央廚房', h43: 1, h53: 0, r43: 0, r53: 0, r83: 0, d8: 0, hx: 3 }],
  cross_ot: [{ code: 'MZTGF', name: '墨竹亭光復', h43: 2, h53: 1.5 }] };
function both(ymv, results, master, supBy) {
  const back = J(S.F('paySupClaimRows_')(ymv, results, master, supBy, {}));
  const fr = front(ymv);
  vm.runInContext('RESULTS=' + JSON.stringify(results) + ';MASTER=' + JSON.stringify(master) + ';ATT=' + JSON.stringify(Object.fromEntries(Object.keys(supBy).map((k) => [k, { support: supBy[k] }]))) + ';CFG={};', fr);
  const g = J(vm.runInContext('(function(){var g=costTotals();return {sup:g.sup,supTotal:g.supTotal};})()', fr));
  const pick = (x) => [x.emp_id, x.store, x.code, r2(x.hours), r2(x.rate), r2(x.gapH), r2(x.otH), r2(x.otAdd), r2(x.amount), !!x.fixed];
  return { back, front: g.sup, same: JSON.stringify(back.map(pick)) === JSON.stringify(g.sup.map(pick)), total: r2(g.supTotal) };
}
const R = (id, ft, oi, base, total) => ({ emp_id: id, name: id, is_full_time: ft, ot_info: oi || {}, earn: [], ded: [], base_hours: base == null ? null : base, total_hours: total || 0 });
const SUPROW = (code, store, hours, amount, rt) => ({ code, store, hours, rate: rt == null ? 200 : rt, amount: amount == null ? '' : amount });
{
  // 總部正職：有加班、休息日、例假、國定假日加成資料（xr／xclaim／cross_ot）→ 仍只算時數×300
  const c = both('2026-11', [R('Q01', true, OI_OT)], [EMP('Q01', 'MZTHQ')], { Q01: [SUPROW('MZTGF', '墨竹亭光復', 17.25), SUPROW('MZTMC', '墨竹亭美村', 6), SUPROW('CF', '中央廚房', 2.5)] });
  chk('總部→門市 17.25H、→美村 6H、→央廚 2.5H：逐筆＝時數×300、加成 0', c.back.map((x) => [x.code, x.amount, x.otH, x.otAdd, x.fixed]), [['MZTGF', 5175, 0, 0, false], ['MZTMC', 1800, 0, 0, false], ['CF', 750, 0, 0, false]]);
  chk('同一組輸入前端＝後端（逐筆）', c.same, true);
  // 門市計時：有國定假日加倍（hx）也不加
  const p = both('2026-11', [R('G02', false, OI_OT)], [EMP('G02', 'MZTGF', { is_full_time: 'false' })], { G02: [SUPROW('CF', '中央廚房', 4.5)] });
  chk('門市計時→央廚 4.5H（有國定假日加倍時數）＝4.5×250＝1,125、加成 0', p.back.map((x) => [x.amount, x.otH, x.otAdd]), [[1125, 0, 0]]);
  chk('前端＝後端', p.same, true);
  // 央廚原單位→門市＝250
  const f = both('2026-11', [R('F01', true, {})], [EMP('F01', 'CF')], { F01: [SUPROW('MZTGF', '墨竹亭光復', 4)] });
  chk('央廚→門市 4H＝1,000', f.back.map((x) => x.amount), [1000]);
  // 手填金額：11 月起不採用（已存的值也不影響）
  const m11 = both('2026-11', [R('G01', true, OI_OT)], [EMP('G01', 'MZTGF')], { G01: [SUPROW('MZTJS', '墨竹亭金山', 8, 9999), SUPROW('MZTMC', '墨竹亭美村', 0, 1600)] });
  chk('11 月：8H 填 9,999 → 8×250＝2,000、不是 fixed；只填金額沒時數那列＝0', m11.back.map((x) => [x.code, x.amount, x.fixed]), [['MZTJS', 2000, false], ['MZTMC', 0, false]]);
  chk('11 月手填：前端＝後端、合計 2,000', [m11.same, m11.total], [true, 2000]);
  // 10 月：手填優先、兩段式、加成照舊（逐位元組跟改版前相同另見 engine 比對）
  const m10 = both('2026-10', [R('G01', true, { cross_ot: [{ code: 'MZTGF', name: '墨竹亭光復', h43: 2, h53: 0 }] }, 160, 150)], [EMP('G01', 'MZTGF', { gap_rate: 180 })],
    { G01: [SUPROW('MZTJS', '墨竹亭金山', 8, 9999), SUPROW('MZTGF', '墨竹亭光復', 12, '', 210)] });
  chk('10 月：填 9,999 的那列照填的（fixed）', [m10.back[0].amount, m10.back[0].fixed], [9999, true]);
  chk('10 月：沒填的照兩段式（缺口 10H 平均分攤上限 8 → 缺口 ×180 ＋ 其餘 ×支援費率 210）＋舊加成 2×0.34×210', [r2(m10.back[1].gapH), r2(m10.back[1].amount)], [5, r2(5 * 180 + 7 * 210 + 2 * 0.34 * 210)]);
  chk('10 月：前端＝後端', m10.same, true);
}
/* 隨機一致性：同一組輸入前端 costTotals 與後端 paySupClaimRows_ 逐筆相同（10 月、11 月、12 月） */
{
  let seed = 20261201; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const HOMES = ['HQ', 'MZTHQ', 'SSLHQ', 'MZTGF', 'SSLGF', 'CF', 'MZTMC', ''], DEST = [['MZTGF', '墨竹亭光復'], ['MZTMC', '墨竹亭美村'], ['CF', '中央廚房'], ['', '手填店']];
  let bad = 0, n = 0, wrong11 = 0;
  for (let k = 0; k < 600; k++) {
    const ymv = ['2026-10', '2026-11', '2026-12'][k % 3];
    const home = HOMES[Math.floor(rnd() * HOMES.length)], ft = rnd() < 0.6;
    const rows = []; const nr = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < nr; i++) { const d = DEST[Math.floor(rnd() * DEST.length)]; rows.push(SUPROW(d[0], d[1], Math.round(rnd() * 40) / 4, rnd() < 0.25 ? Math.round(rnd() * 3000) : '', Math.round(150 + rnd() * 100))); }
    const r = R('Z' + k, ft, rnd() < 0.5 ? OI_OT : {}, rnd() < 0.5 ? 160 : null, Math.round(rnd() * 160));
    const c = both(ymv, [r], [EMP('Z' + k, home, { gap_rate: rnd() < 0.5 ? 190 : 0 })], { ['Z' + k]: rows });
    n++; if (!c.same) bad++;
    if (ymv >= '2026-11') { const rt = ['HQ', 'MZTHQ', 'SSLHQ'].indexOf(home) >= 0 ? 300 : 250; c.back.forEach((x) => { if (r2(x.amount) !== r2(x.hours * rt) || x.otAdd || x.fixed) wrong11++; }); }
  }
  chk('隨機 600 組（10／11／12 月、手填金額、加成資料混合）：前端＝後端逐筆相同', [n, bad], [600, 0]);
  chk('隨機組 11、12 月每筆＝時數×費率、沒加成、沒指定', wrong11, 0);
}

/* ═════ 3. 端對端（真 handler：payroll_calc → 草稿 ot_info.xsup；支援認定沿用現行）═════ */
console.log('── 3. 端對端：payroll_calc 草稿請款逐筆');
const xs = (store, id) => { const c = S.H('payroll_calc', { ym: '2026-11', store }); const r = (c.results || []).find((x) => x.emp_id === id) || {}; return ((r.ot_info || {}).xsup || []).map((x) => [x.code, x.hours, x.rate, x.amount, x.otAdd, x.fixed]); };
chk('MZTHQ 正職 Q01：光復 17.25H＋美村 6H，各×300（總部打卡表上的 8H 是本店，不算支援）', xs('MZTHQ', 'Q01'), [['MZTGF', 17.25, 300, 5175, 0, false], ['MZTMC', 6, 300, 1800, 0, false]]);
chk('HQ 計時 Q02：金山 5H、央廚 2.5H，各×300', xs('HQ', 'Q02'), [['MZTJS', 5, 300, 1500, 0, false], ['CF', 2.5, 300, 750, 0, false]]);
chk('SSLHQ 正職 Q03：光復 6.5H×300', xs('SSLHQ', 'Q03'), [['SSLGF', 6.5, 300, 1950, 0, false]]);
chk('MZTHQ Q04：央廚帳號 not_support → 不請款', xs('MZTHQ', 'Q04'), []);
chk('MZTHQ Q05：HQ 帳號（總部共用打卡表）→ 總部之間不算支援、不請款', xs('MZTHQ', 'Q05'), []);
chk('MZTGF 正職 G01：金山 8H、美村 3.75H，各×250', xs('MZTGF', 'G01'), [['MZTJS', 8, 250, 2000, 0, false], ['MZTMC', 3.75, 250, 937.5, 0, false]]);
chk('MZTGF 計時 G02：央廚 4.5H×250', xs('MZTGF', 'G02'), [['CF', 4.5, 250, 1125, 0, false]]);
chk('CF 正職 F01：光復 4H×250', xs('CF', 'F01'), [['MZTGF', 4, 250, 1000, 0, false]]);
{
  // 已存的手填金額（工時頁存檔的 support 列）11 月起不影響請款
  const s2 = ctx();
  s2.__DB.input = [{ ym: '2026-11', emp_id: 'G01', store: 'MZTGF', hours: 0, hours_manual: '', support: JSON.stringify([{ code: 'MZTRG', store: '手填店', hours: 2, rate: 0, amount: 8888 }]) }];
  const c = s2.H('payroll_calc', { ym: '2026-11', store: 'MZTGF' });
  const g = ((c.results.find((x) => x.emp_id === 'G01') || {}).ot_info || {}).xsup || [];
  chk('已存的手填 2H 填 8,888：草稿請款＝2×250＝500、不是 fixed', g.filter((x) => x.code === 'MZTRG').map((x) => [x.amount, x.fixed]), [[500, false]]);
}

/* ═════ 4. 畫面：跨店支援明細的「支援薪資」欄 2026-11 起鎖住（主管 12/1 定案乙）═════ */
console.log('── 4. 支援薪資欄鎖住');
{
  const i0 = HTML.indexOf('function renderSup(){'), i1 = HTML.indexOf('\n}\n', i0) + 3;
  const supAmtInputs = (ymv) => {
    const sb = { out: {} };
    vm.createContext(sb);
    vm.runInContext('const SUP_CLAIM_FROM=' + JSON.stringify(vm.runInContext('SUP_CLAIM_FROM', F11)) + ';const ym=()=>' + JSON.stringify(ymv) + ';'
      + 'const n=v=>{const x=parseFloat(v);return isNaN(x)?0:x};const r2=v=>Math.round(v*100)/100;const esc=v=>String(v);const jsa=v=>JSON.stringify(String(v));'
      + 'const renderSupWarn=()=>{};const supCrossList=()=>[];const supIsAuto=s=>!!s.auto;const storeOptions=()=>"";const supStoreName=c=>c;const SUP_OPEN={};const supDaysHtml=()=>"";'
      + 'const MASTER=[{emp_id:"G01",name:"甲",active:"true"}];const ATT={G01:{support:[{code:"MZTJS",store:"金山",hours:3,rate:200,amount:""},{code:"MZTMC",store:"美村",hours:2,rate:200,amount:500},{code:"CF",store:"央廚",hours:1,rate:200,amount:"",auto:true}]}};'
      // 名單判斷（在職，或離職月份含以前；2026-12 起 renderSup 用它）：一樣從 payroll.html 抓，不寫死
      + 'let ATT_KEY="";' + ['elecLeaveYmd', 'elecInRoster', 'rosterYm', 'leftNote'].map((f) => { const a = HTML.indexOf('function ' + f + '('); return HTML.slice(a, HTML.indexOf('\n', HTML.indexOf(f === 'elecLeaveYmd' ? 'return t.slice(0,10); }' : f === 'elecInRoster' ? 'ld.slice(0,7)>=String(Y); }' : f === 'rosterYm' ? ':ym(); }' : "離職':''; }", a))); }).join('\n') + '\n'
      + 'const $=id=>(out[id]=out[id]||{});' + HTML.slice(i0, i1) + 'renderSup();', sb);
    return (sb.out.supList.innerHTML.match(/<input type="number" value="[^"]*" placeholder="自動"[^>]*>/g) || []).map((t) => / disabled/.test(t));
  };
  chk('2026-11：兩筆手填列的支援薪資欄都鎖住（disabled）', supAmtInputs('2026-11'), [true, true]);
  chk('2026-12：一樣鎖住', supAmtInputs('2026-12'), [true, true]);
  chk('2026-10：照舊可以填', supAmtInputs('2026-10'), [false, false]);
}


/* ═════ 5. 第一輪外部審查擋項 1：部署前（65b7258 舊算法）留下的整月草稿 → 本版鎖月：快照一定是新規則金額，或被擋要求重算 ═════
 * 真實路徑：舊版 payroll_calc 寫草稿（同一份記憶體資料）→ 本版 payroll_finalize(lock) → 被擋就照前端反應重算再鎖 → 讀快照 detail.sup。 */
console.log('── 5. 舊算法草稿 → 本版鎖月');
const OLD_REF = '65b7258', OLD_SHA1 = 'd4df0f40fde4';
const P_OLD = (() => { try { return require('child_process').execFileSync('git', ['-C', ROOT, 'show', OLD_REF + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { return ''; } })();
chk('讀得到舊算法基準 ' + OLD_REF + '（sha1 前 12 碼 ' + OLD_SHA1 + '）', require('crypto').createHash('sha1').update(P_OLD).digest('hex').slice(0, 12), OLD_SHA1);
const EMPZ = (id, store, o) => EMP(id, store, Object.assign({ skill_allow: 0, mgr_allow: 0, attend_cap: 0 }, o));   // 其他費率基數 0（舊算法：正職＝(本薪＋伙食費 2,000)÷240）
const INP = (id, store, rows) => ({ ym: '2026-11', emp_id: id, store, hours: 0, extra_ot: 0, deduct_days: 0, hours_manual: '0', support: JSON.stringify(rows) });
const SNAP0 = () => ({ total: 1, support: {}, detail: { v: 1, co_auto: {}, emp: [], sup: [] } });
const xsOf = (DB) => { const o = {}; DB.run.forEach((r) => { o[r.emp_id] = (JSON.parse(r.ot_info || '{}').xsup || []); }); return o; };
const deact = (id) => (DB) => DB.master.forEach((m) => { if (m.emp_id === id) { m.active = 'false'; m.leave_date = ''; } });
const addOt = (DB) => DB.run.forEach((r) => { const o = JSON.parse(r.ot_info || '{}'); (o.xsup || []).forEach((x) => { x.otH = 2; x.otAdd = 170; x.amount = r2(x.amount + 170); }); r.ot_info = JSON.stringify(o); });
/** 舊版算草稿 → （after：草稿之後的操作）→ 本版鎖月；stale_run 就重算再鎖一次（同前端反應）。 */
function oldDraftThenLock(master, input, store, opt) {
  opt = opt || {};
  const O = ctx(P_OLD);
  O.__DB.master = J(master); O.__DB.xmap = []; O.__DB.input = J(input);
  const N = ctx(opt.src); N.__DB = O.__DB; N.__CLOCK = O.__CLOCK;
  const c0 = O.H('payroll_calc', { ym: '2026-11', store });
  if (opt.after) opt.after(O.__DB);
  const draft = xsOf(O.__DB);
  const lk = N.H('payroll_finalize', { ym: '2026-11', store, lock: true, cost_snapshot: SNAP0() });
  let lk2 = null;
  if (!lk.ok && lk.error === 'stale_run') { N.H('payroll_calc', { ym: '2026-11', store }); lk2 = N.H('payroll_finalize', { ym: '2026-11', store, lock: true, cost_snapshot: SNAP0() }); }
  const row = (O.__DB.cost_snapshot || []).find((x) => x.ym === '2026-11' && x.store === store);
  const snap = row ? JSON.parse(row.detail_json || 'null') : null;
  return { c0: !!c0.ok, draft, lk: [!!lk.ok, lk.error || '', (lk.list || []).length], lk2: lk2 ? [!!lk2.ok, lk2.error || ''] : null, row, snap,
    sup: snap ? snap.sup.map((x) => [x.emp_id, x.code, x.hours, x.rate, x.amount, x.otAdd, x.fixed]) : null,
    legacyAudit: (O.__DB.audit || []).filter((a) => a.action === 'xclaim_snap_legacy').map((a) => String(a.reason).replace(/^.*工號：/, '')), DB: O.__DB };
}
const W99 = EMPZ('W99', 'MZTGF', { base: 30000 });   // 同店另一位、沒有支援（停用情境裡讓重算名單還有別人）
const draftAmt = (res, id) => (res.draft[id] || []).map((x) => [x.rate, x.amount, x.otAdd, x.fixed]);
const STALE = [false, 'stale_run', 0], OKL = [true, '', 0];
const JS1 = (h, amt) => [{ code: 'MZTJS', store: '墨竹亭金山', hours: h, rate: 0, amount: amt == null ? '' : amt }];
{
  // 5a 審查重現：MZTGF 正職、本薪 57,995、伙食費 2,000、其他 0，支援 MZTJS 0.25H、無加成無手填
  const a = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 57995 }), W99], [INP('W01', 'MZTGF', JS1(0.25))], 'MZTGF');
  chk('5a 前提：舊版草稿請款＝0.25×(57,995＋2,000)÷240＝62.49（費率 249.979…）', [a.c0, draftAmt(a, 'W01').map((x) => [Math.round(x[0] * 1000) / 1000, x[1]])], [true, [[249.979, 62.49]]]);
  chk('5a 本版直接鎖月 → 擋（stale_run、名單空＝既有「試算後資料有改過」句子）', a.lk, STALE);
  chk('5a 重算後再鎖 → 鎖得下去；快照＝0.25×250＝62.50', [a.lk2, a.sup], [[true, ''], [['W01', 'MZTJS', 0.25, 250, 62.5, 0, false]]]);
  const fr = front('2026-11');
  const rW = { emp_id: 'W01', name: 'W01', is_full_time: true, ot_info: {}, earn: [], ded: [], base_hours: null, total_hours: 0 };
  vm.runInContext('RESULTS=' + JSON.stringify([rW]) + ';MASTER=' + JSON.stringify([EMPZ('W01', 'MZTGF', { base: 57995 })]) + ';ATT={W01:{support:' + JSON.stringify(JS1(0.25)) + '}};', fr);
  const before = Math.round(vm.runInContext('costTotals().sup[0].amount', fr));
  vm.runInContext('STATUS="final";COST_SNAP=' + JSON.stringify({ support: JSON.parse((a.row && a.row.support_json) || '{}'), detail: a.snap }) + ';', fr);
  const after = Math.round(vm.runInContext('costTotals().sup[0].amount', fr));
  chk('5a 畫面取整：鎖定前 63、鎖定後 63', [before, after], [63, 63]);
}
{
  // 5b 舊費率恰好＝250（MZTGF 本薪 58,000：60,000÷240）、無加成無手填：舊草稿金額本來就＝新規則 → 直接鎖、快照＝新規則
  const b = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 58000 }), W99], [INP('W01', 'MZTGF', JS1(3.5))], 'MZTGF');
  chk('5b 舊費率恰好 250：舊草稿 3.5H 875 → 直接鎖得下去、快照 875（＝3.5×250）', [draftAmt(b, 'W01'), b.lk, b.sup], [[[250, 875, 0, false]], OKL, [['W01', 'MZTJS', 3.5, 250, 875, 0, false]]]);
  // 5c 總部舊費率恰好＝300（HQ 本薪 70,000：72,000÷240）
  const c = oldDraftThenLock([EMPZ('W03', 'HQ', { base: 70000 }), EMPZ('W98', 'HQ', { base: 30000 })], [INP('W03', 'HQ', JS1(2.25))], 'HQ');
  chk('5c 總部舊費率恰好 300：直接鎖、快照 675（＝2.25×300）', [draftAmt(c, 'W03'), c.lk, c.sup], [[[300, 675, 0, false]], OKL, [['W03', 'MZTJS', 2.25, 300, 675, 0, false]]]);
  // 5d 門市同仁舊費率恰好＝300（MZTGF 本薪 70,000）→ 新規則是 250 → 擋、重算後 562.5
  const d = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 70000 }), W99], [INP('W01', 'MZTGF', JS1(2.25))], 'MZTGF');
  chk('5d 門市同仁舊費率 300：擋 → 重算後快照 562.5（＝2.25×250）', [d.lk, d.lk2, d.sup], [STALE, [true, ''], [['W01', 'MZTJS', 2.25, 250, 562.5, 0, false]]]);
  // 5e 舊草稿含手填（費率恰好 250、手填 9,999）
  const e = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 58000 }), W99], [INP('W01', 'MZTGF', JS1(8, 9999))], 'MZTGF');
  chk('5e 舊草稿手填 9,999（fixed）：擋 → 重算後快照 2,000（＝8×250）', [draftAmt(e, 'W01'), e.lk, e.sup], [[[250, 9999, 0, true]], STALE, [['W01', 'MZTJS', 8, 250, 2000, 0, false]]]);
  // 5f 舊草稿含加成（費率恰好 250；舊版加成段的結果直接寫進草稿列：加成 2H、170 元）
  const f = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 58000 }), W99], [INP('W01', 'MZTGF', JS1(3.5))], 'MZTGF', { after: addOt });
  chk('5f 舊草稿含加成（875＋170）：擋 → 重算後快照 875', [draftAmt(f, 'W01'), f.lk, f.sup], [[[250, 1045, 170, false]], STALE, [['W01', 'MZTJS', 3.5, 250, 875, 0, false]]]);
}
{
  // 5g 殘餘風險：舊草稿有請款、同仁鎖定前被移出重算名單（主檔停用、離職日空白）→ 「不比、照草稿定案」那條：舊算法的 xsup 不能直接進快照
  const g1 = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 58000 }), W99], [INP('W01', 'MZTGF', JS1(8, 9999))], 'MZTGF', { after: deact('W01') });
  chk('5g1 移出名單＋舊手填 9,999：鎖得下去、快照＝8×250＝2,000（鎖月當下的支援列照新規則補算）、補算稽核記 W01', [g1.lk, g1.sup, g1.legacyAudit], [OKL, [['W01', 'MZTJS', 8, 250, 2000, 0, false]], ['W01']]);
  const g2 = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 57995 }), W99], [INP('W01', 'MZTGF', JS1(0.25))], 'MZTGF', { after: deact('W01') });
  chk('5g2 移出名單＋舊費率差 1 分（62.49）：快照 62.50', [g2.lk, g2.sup], [OKL, [['W01', 'MZTJS', 0.25, 250, 62.5, 0, false]]]);
  const g3 = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 58000 }), W99], [INP('W01', 'MZTGF', JS1(3.5))], 'MZTGF', { after: (DB) => { deact('W01')(DB); addOt(DB); } });
  chk('5g3 移出名單＋舊加成：快照 875', [g3.lk, g3.sup], [OKL, [['W01', 'MZTJS', 3.5, 250, 875, 0, false]]]);
  const g4 = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 58000 }), W99], [INP('W01', 'MZTGF', JS1(3.5))], 'MZTGF', { after: deact('W01') });
  chk('5g4 移出名單＋舊費率恰好 250、無加成無手填：照草稿定案（875）、不走補算、不記稽核', [g4.lk, g4.sup, g4.legacyAudit], [OKL, [['W01', 'MZTJS', 3.5, 250, 875, 0, false]], []]);
  const g5 = oldDraftThenLock([EMPZ('W03', 'HQ', { base: 30000 }), EMPZ('W98', 'HQ', { base: 30000 })], [INP('W03', 'HQ', JS1(2.25))], 'HQ', { after: deact('W03') });
  chk('5g5 總部同仁移出名單＋舊費率 133.33：快照 675（＝2.25×300）', [g5.lk, g5.sup], [OKL, [['W03', 'MZTJS', 2.25, 300, 675, 0, false]]]);
}
{
  // 5h 本版自己算的草稿（新規則）不受影響：直接鎖得下去、不記補算稽核（含手填被忽略、移出名單的人）
  const N = ctx(); N.__DB.master = J([EMPZ('W01', 'MZTGF', { base: 57995 }), EMPZ('W02', 'MZTGF', { base: 70000 }), W99]); N.__DB.xmap = [];
  N.__DB.input = J([INP('W01', 'MZTGF', JS1(0.25, 777)), INP('W02', 'MZTGF', [{ code: 'MZTMC', store: '墨竹亭美村', hours: 1.00199, rate: 0, amount: '' }])]);
  N.H('payroll_calc', { ym: '2026-11', store: 'MZTGF' });
  deact('W02')(N.__DB);
  const lk = N.H('payroll_finalize', { ym: '2026-11', store: 'MZTGF', lock: true, cost_snapshot: SNAP0() });
  const sn = JSON.parse(((N.__DB.cost_snapshot || [])[0] || {}).detail_json || '{"sup":[]}').sup.map((x) => [x.emp_id, x.amount]);
  chk('5h 本版草稿：直接鎖、快照＝草稿、不記補算', [!!lk.ok, sn, N.__DB.audit.filter((a) => a.action === 'xclaim_snap_legacy').length], [true, [['W01', 62.5], ['W02', 250.5]], 0]);
  const fs_ = S.F('paySupFlatStale_');
  chk('5h 防線本身：10 月任何草稿都是 false；11 月沒有 xsup、空陣列＝false', [fs_('2026-10', { xsup: [{ rate: 1, fixed: true, amount: 9 }] }, 'G01', 'MZTGF'), fs_('2026-11', {}, 'G01', 'MZTGF'), fs_('2026-11', { xsup: [] }, 'G01', 'MZTGF')], [false, false, false]);
}

/** 十進位精確參考（BigInt）：時數字串（含科學記號）× 整數費率 → 整數分（四捨五入，非負）。第 6b、8 段用。 */
const refStr = (str, R) => { const m = /^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(str); const dg = m[1] + (m[2] || ''), k = (m[2] || '').length - (m[3] ? parseInt(m[3], 10) : 0);
  const num = BigInt(dg) * BigInt(R) * 100n * (k < 0 ? 10n ** BigInt(-k) : 1n), den = 10n ** BigInt(Math.max(k, 0)); const q = num / den, rm = num % den; return Number(rm * 2n >= den ? q + 1n : q); };
/* ═════ 6. 第一輪外部審查擋項 2：同一筆請款先算到分、再取整顯示；前端草稿、後端草稿、快照、損益、匯出同一個數 ═════ */
console.log('── 6. 取位順序：先到分、再取整');
const supView = (F) => J(vm.runInContext('(function(){var g=costTotals();return {a:g.sup.map(function(x){return x.amount}),t:g.supTotal,rows:costRows(g).filter(function(r){return /請款小計/.test(r[1]||"")}).map(function(r){return Math.round(r[2])})};})()', F));
{
  // 6a 審查重現：MZTGF 計時、手動支援列 1.00199H（金額留空）→ 1.00199×250＝250.4975 → 到分 250.50 → 顯示 251（鎖定前後）
  const N = ctx(); N.__DB.master = J([EMPZ('W02', 'MZTGF', { is_full_time: 'false', base: 0, wage: 200 })]); N.__DB.xmap = [];
  const SR = [{ code: 'MZTJS', store: '墨竹亭金山', hours: 1.00199, rate: 200, amount: '' }];
  N.__DB.input = J([INP('W02', 'MZTGF', SR)]);
  const c = N.H('payroll_calc', { ym: '2026-11', store: 'MZTGF' });
  const dr = (xsOf(N.__DB).W02 || []).map((x) => x.amount);
  const fr = front('2026-11');
  vm.runInContext('RESULTS=' + JSON.stringify(c.results) + ';MASTER=' + JSON.stringify(N.__DB.master) + ';ATT={W02:{support:' + JSON.stringify(SR) + '}};', fr);
  const gD = supView(fr);
  const est = J(S.F('pnlEstimateClassify_')(c.results, N.__DB.master, { W02: { support: SR } }, {}, '2026-11').support);
  const lk = N.H('payroll_finalize', { ym: '2026-11', store: 'MZTGF', lock: true, cost_snapshot: SNAP0() });
  const row = (N.__DB.cost_snapshot || [])[0] || {}, snap = JSON.parse(row.detail_json || '{"sup":[]}');
  vm.runInContext('STATUS="final";COST_SNAP=' + JSON.stringify({ support: JSON.parse(row.support_json || '{}'), detail: snap }) + ';', fr);
  const gF = supView(fr);
  chk('6a 後端草稿 xsup＝250.5、前端草稿＝250.5、損益月中估算門市合計＝250.5', [dr, gD.a, est], [[250.5], [250.5], { '墨竹亭金山': 250.5 }]);
  chk('6a 鎖月：鎖得下去、快照逐筆＝250.5、門市合計＝250.5', [!!lk.ok, snap.sup.map((x) => x.amount), JSON.parse(row.support_json || '{}')], [true, [250.5], { '墨竹亭金山': 250.5 }]);
  chk('6a 畫面／匯出取整：鎖定前 251、鎖定後 251（逐筆與請款小計列）', [Math.round(gD.a[0]), Math.round(gF.a[0]), gD.rows, gF.rows], [251, 251, [251], [251]]);
}
{
  // 6b 隨機：任意小數時數（0.25 倍數、三到五位小數、極小值）× 原單位 × 正職計時 × 多筆，前端草稿＝後端存檔＝損益估算逐筆完全相同，鎖定前後取整顯示相同
  let seed = 20261202; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const HOMES = ['HQ', 'MZTHQ', 'SSLHQ', 'MZTGF', 'SSLGF', 'CF', 'MZTMC', ''], DEST = [['MZTGF', '墨竹亭光復'], ['MZTMC', '墨竹亭美村'], ['CF', '中央廚房'], ['MZTJS', '墨竹亭金山']];
  const TINY = [0.001, 0.002, 0.004, 0.005, 0.0049, 0.00999, 1e-7, 0.01, 0.015, 0.025, 0.002, 0.006];
  const hrs = () => { const k = rnd(); if (k < 0.3) return Math.round(rnd() * 160) / 4; if (k < 0.7) return Math.round(rnd() * 4e5) / Math.pow(10, 3 + Math.floor(rnd() * 3)); if (k < 0.85) return TINY[Math.floor(rnd() * TINY.length)]; return Math.round(rnd() * 1e9) / 1e7; };
  const num = (v) => { const x = parseFloat(v); return isNaN(x) ? 0 : x; };
  const K = 1200; let n = 0, badRow = 0, badDisp = 0, badTot = 0, badEst = 0, badRule = 0, ex = null;
  const F11b = front('2026-11'), F12b = front('2026-12');
  for (let k = 0; k < K; k++) {
    const ymv = k % 2 ? '2026-12' : '2026-11', F = k % 2 ? F12b : F11b;
    const home = HOMES[Math.floor(rnd() * HOMES.length)], ft = rnd() < 0.5, id = 'R' + k;
    const rows = []; const nr = 1 + Math.floor(rnd() * 4);
    for (let i = 0; i < nr; i++) { const d = DEST[Math.floor(rnd() * DEST.length)]; rows.push(SUPROW(d[0], d[1], hrs(), rnd() < 0.2 ? Math.round(rnd() * 3000) : '', Math.round(150 + rnd() * 100))); }
    const r = R(id, ft, rnd() < 0.5 ? OI_OT : {}, rnd() < 0.5 ? 160 : null, Math.round(rnd() * 160));
    const m = EMP(id, home, { gap_rate: rnd() < 0.5 ? 190 : 0 });
    const raw = J(S.F('paySupClaimRows_')(ymv, [r], [m], { [id]: rows }, {}));
    const stored = J(S.F('paySupRowsStore_')(raw));
    const est = J(S.F('pnlEstimateClassify_')([r], [m], { [id]: { support: rows } }, {}, ymv).support);
    const snap = J(S.F('paySnapWithSup_')(SNAP0(), raw));
    vm.runInContext('STATUS="draft";COST_SNAP=null;RESULTS=' + JSON.stringify([r]) + ';MASTER=' + JSON.stringify([m]) + ';ATT=' + JSON.stringify({ [id]: { support: rows } }) + ';', F);
    const gD = supView(F);
    vm.runInContext('STATUS="final";COST_SNAP=' + JSON.stringify(snap) + ';', F);
    const gF = supView(F);
    n++;
    const rt = ['HQ', 'MZTHQ', 'SSLHQ'].indexOf(home) >= 0 ? 300 : 250;
    const sa = JSON.stringify(stored.map((x) => x.amount));
    if (JSON.stringify(gD.a) !== sa || JSON.stringify(raw.map((x) => x.amount)) !== sa) { badRow++; if (!ex) ex = { home, rows, gD: gD.a, stored: stored.map((x) => x.amount) }; }
    if (JSON.stringify(est) !== JSON.stringify(snap.support)) badEst++;
    if (JSON.stringify(gD.a.map(Math.round)) !== JSON.stringify(gF.a.map(Math.round)) || JSON.stringify(gD.rows) !== JSON.stringify(gF.rows)) badDisp++;
    if (Math.round(gD.t) !== Math.round(gF.t) || Math.round(gD.t * 100) !== Math.round(gF.t * 100)) badTot++;
    const kept = rows.filter((x) => num(x.hours) || num(x.amount));   // 同 paySupClaimRows_：時數與金額都空的列不算
    if (kept.length !== stored.length) badRule++;
    else kept.forEach((x, i) => { if (stored[i].amount !== refStr(String(num(x.hours)), rt) / 100) badRule++; });   // 參考＝十進位精確（第 8 段 refCents）
  }
  chk('6b 隨機 ' + K + ' 組（11／12 月、任意小數時數）：前端草稿＝後端（未存檔與存檔形狀）逐筆完全相同', [n, badRow], [K, 0]);
  chk('6b 損益月中估算的門市合計＝鎖定快照的門市合計（到分）', badEst, 0);
  chk('6b 鎖定前（前端草稿）與鎖定後（讀快照）逐筆、請款小計取整顯示相同', badDisp, 0);
  chk('6b 請款合計：鎖定前後到分相同、取整相同', badTot, 0);
  chk('6b 每筆存檔金額＝時數×固定費率先取到分（十進位精確參考）', badRule, 0);
  if (ex) console.log('  例：' + JSON.stringify(ex).slice(0, 600));
}

/* ═════ 7. 變異驗證：拿掉防線，上面的重現就會回來（證明擋下來的是這兩道防線） ═════ */
console.log('── 7. 變異驗證');
{
  const G = 'function paySupFlatStale_(ym, oi, empId, st) {';
  chk('防線 1 原始碼找得到', P.indexOf(G) >= 0, true);
  const P_M1 = P.replace(G, G + ' return false;');
  const a = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 57995 }), W99], [INP('W01', 'MZTGF', JS1(0.25))], 'MZTGF', { src: P_M1 });
  chk('拿掉防線 1：差 1 分的舊草稿直接鎖下去、快照留 62.49（審查重現）', [a.lk, (a.sup || []).map((x) => x[4])], [OKL, [62.49]]);
  const g = oldDraftThenLock([EMPZ('W01', 'MZTGF', { base: 58000 }), W99], [INP('W01', 'MZTGF', JS1(8, 9999))], 'MZTGF', { src: P_M1, after: deact('W01') });
  chk('拿掉防線 1：移出名單的舊手填 9,999 進快照（殘餘風險重現）', [g.lk, (g.sup || []).map((x) => x[4])], [OKL, [9999]]);
  const H2 = 'const amt=cr!=null?supCents(h,rt)/100:', B2 = 'var amt = cr != null ? paySupCents_(h, rt) / 100 :';
  chk('防線 2 前後端原始碼找得到', [HTML.indexOf(H2) >= 0, P.indexOf(B2) >= 0], [true, true]);
  const SR = [{ code: 'MZTJS', store: '墨竹亭金山', hours: 1.00199, rate: 200, amount: '' }];
  const fr = front('2026-11', HTML.replace(H2, 'const amt=cr!=null?h*rt:'));
  vm.runInContext('RESULTS=' + JSON.stringify([R('W02', false, {}, null, 0)]) + ';MASTER=' + JSON.stringify([EMPZ('W02', 'MZTGF')]) + ';ATT={W02:{support:' + JSON.stringify(SR) + '}};', fr);
  chk('拿掉前端防線 2：草稿顯示 250（存檔 250.50 顯示 251，審查重現）', Math.round(vm.runInContext('costTotals().sup[0].amount', fr)), 250);
  const S2 = ctx(P.replace(B2, 'var amt = cr != null ? h * rt :'));
  // 第二輪：換回「浮點乘再取兩位」（payR2／r2）→ 1.02598H 取成 256.49（審查重現）
  const S3 = ctx(P.replace(B2, 'var amt = cr != null ? payR2(h * rt) :'));
  const SR3 = [{ code: 'MZTJS', store: '墨竹亭金山', hours: 1.02598, rate: 200, amount: '' }];
  chk('拿掉後端第二輪防線（改回 payR2(h×rt)）：1.02598H 請款逐筆 256.49', S3.F('paySupClaimRows_')('2026-11', [R('W02', false, {}, null, 0)], [EMPZ('W02', 'MZTGF')], { W02: SR3 }, {})[0].amount, 256.49);
  const fr3 = front('2026-11', HTML.replace(H2, 'const amt=cr!=null?r2(h*rt):'));
  vm.runInContext('RESULTS=' + JSON.stringify([R('W02', false, {}, null, 0)]) + ';MASTER=' + JSON.stringify([EMPZ('W02', 'MZTGF')]) + ';ATT={W02:{support:' + JSON.stringify(SR3) + '}};', fr3);
  chk('拿掉前端第二輪防線（改回 r2(h×rt)）：草稿 256.49、顯示 256', [vm.runInContext('costTotals().sup[0].amount', fr3), Math.round(vm.runInContext('costTotals().sup[0].amount', fr3))], [256.49, 256]);
  const m2 = S2.F('paySupClaimRows_')('2026-11', [R('W02', false, {}, null, 0)], [EMPZ('W02', 'MZTGF')], { W02: SR }, {})[0].amount;
  chk('拿掉後端防線 2：請款逐筆（草稿／損益估算的來源）回到 250.4975…、取整 250（跟存檔 250.5 不同）', [m2 !== 250.5, Math.round(m2)], [true, 250]);
}


/* ═════ 8. 第二輪外部審查擋項：時數×固定費率取到分不受二進位浮點誤差影響（1.02598×250＝256.495 → 256.50，不是 256.49） ═════
 * 參考答案一律用整數／BigInt 在十進位上算（跟被測函式的字串直式乘法是不同寫法）。SUPC_FULL=1 跑 0～744 小時全部窮舉（預設 0～10 小時）。 */
console.log('── 8. 取到分不受浮點誤差影響');
/** 參考：十進位整數 digits（字串）、小數位數 k 的時數 × 整數費率 R → 整數分（四捨五入，非負） */
const refCents = (digits, k, R) => { const num = BigInt(digits) * BigInt(R) * 100n, den = 10n ** BigInt(k); const q = num / den, rm = num % den; return Number(rm * 2n >= den ? q + 1n : q); };
const bCents = S.F('paySupCents_'), fCents = vm.runInContext('supCents', F11);
{
  // 8a 審查重現（前端與後端各一）：MZTGF 計時、手動支援 MZTJS 1.02598H、費率 200、金額留空
  chk('8a 前提：直接浮點乘＝256.49499999999995、舊取位得 256.49', [1.02598 * 250, Math.round(1.02598 * 250 * 100) / 100], [256.49499999999995, 256.49]);
  chk('8a 取到分函式：後端 25650 分、前端 25650 分', [bCents(1.02598, 250), fCents(1.02598, 250)], [25650, 25650]);
  const N = ctx(); N.__DB.master = J([EMPZ('W02', 'MZTGF', { is_full_time: 'false', base: 0, wage: 200 })]); N.__DB.xmap = [];
  const SR = [{ code: 'MZTJS', store: '墨竹亭金山', hours: 1.02598, rate: 200, amount: '' }];
  N.__DB.input = J([INP('W02', 'MZTGF', SR)]);
  const c = N.H('payroll_calc', { ym: '2026-11', store: 'MZTGF' });
  const fr = front('2026-11');
  vm.runInContext('RESULTS=' + JSON.stringify(c.results) + ';MASTER=' + JSON.stringify(N.__DB.master) + ';ATT={W02:{support:' + JSON.stringify(SR) + '}};', fr);
  const gD = supView(fr);
  const est = J(S.F('pnlEstimateClassify_')(c.results, N.__DB.master, { W02: { support: SR } }, {}, '2026-11').support);
  const lk = N.H('payroll_finalize', { ym: '2026-11', store: 'MZTGF', lock: true, cost_snapshot: SNAP0() });
  const row = (N.__DB.cost_snapshot || [])[0] || {}, snap = JSON.parse(row.detail_json || '{"sup":[]}');
  const sv = S.F('paySnapView_')(row);
  vm.runInContext('STATUS="final";COST_SNAP=' + JSON.stringify({ support: JSON.parse(row.support_json || '{}'), detail: snap }) + ';', fr);
  const gF = supView(fr);
  chk('8a 後端：草稿 xsup 256.5、損益月中估算門市合計 256.5、鎖得下去、快照逐筆 256.5、快照門市合計 256.5、損益門市代碼彙總 256.5',
    [(xsOf(N.__DB).W02 || []).map((x) => x.amount), est, !!lk.ok, snap.sup.map((x) => x.amount), JSON.parse(row.support_json || '{}'), (sv && sv.detail && sv.detail.sup_code) || null],
    [[256.5], { '墨竹亭金山': 256.5 }, true, [256.5], { '墨竹亭金山': 256.5 }, { MZTJS: 256.5 }]);
  chk('8a 前端：草稿 256.5；畫面／匯出鎖定前 257、鎖定後 257（逐筆與請款小計）', [gD.a, Math.round(gD.a[0]), Math.round(gF.a[0]), gD.rows, gF.rows], [[256.5], 257, 257, [257], [257]]);
}
{
  // 8b 窮舉：時數 0～上限、步進 0.00001（畫面輸入的字串→parseFloat），費率 250／300，前端＝後端＝整數參考，存檔再取位不變
  const FULL = process.env.SUPC_FULL === '1', I = FULL ? 74400000 : 1000000, t0 = Date.now();
  let n = 0, badB = 0, badF = 0, badStore = 0, half = 0, naiveWrong = 0, ex = null;
  const payR2 = S.F('payR2');
  for (let i = 0; i <= I; i++) {
    const w = Math.floor(i / 100000), fr5 = String(i % 100000).padStart(5, '0'), h = parseFloat(w + '.' + fr5);
    for (const R of [250, 300]) {
      const p = i * R, want = Math.floor(p / 1000) + (p % 1000 >= 500 ? 1 : 0);   // i×R÷1000＝整數分（四捨五入），全整數運算
      const b = bCents(h, R), f = fCents(h, R);
      n++;
      if (b !== want) { badB++; if (!ex) ex = { h, R, want, b }; }
      if (f !== want) badF++;
      if (payR2(b / 100) !== b / 100) badStore++;
      if (p % 1000 === 500) { half++; if (Math.round(h * R * 100) !== want) naiveWrong++; }
    }
  }
  chk('8b 窮舉 ' + (FULL ? '0～744' : '0～10') + ' 小時步進 0.00001 × 費率 250／300（' + n + ' 組，' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒）：後端、前端都＝整數參考；存檔再取兩位不變',
    [badB, badF, badStore], [0, 0, 0]);
  chk('8b 涵蓋：落在半分的組數 > 0，其中直接浮點乘四捨五入會取錯的 > 0（新算法全對）', [half > 0, naiveWrong > 0], [true, true]);
  console.log('     半分 ' + half + ' 組、浮點乘會取錯 ' + naiveWrong + ' 組' + (ex ? '；例 ' + JSON.stringify(ex) : ''));
}
{
  // 8c 隨機十進位字串：1～15 位有效數字、小數 0～14 位（含 0.000000123 這類極小值、整數），費率 250／300／任意整數；BigInt 參考
  let seed = 20261203; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let n = 0, bad = 0, ex = null;
  for (let t = 0; t < 300000; t++) {
    const sig = 1 + Math.floor(rnd() * 15); let d = String(1 + Math.floor(rnd() * 9));
    for (let j = 1; j < sig; j++) d += String(Math.floor(rnd() * 10));
    const k = Math.floor(rnd() * 15);
    const str = k === 0 ? d : (d.length > k ? d.slice(0, d.length - k) + '.' + d.slice(d.length - k) : '0.' + '0'.repeat(k - d.length) + d);
    const R = t % 3 === 0 ? 250 : t % 3 === 1 ? 300 : 1 + Math.floor(rnd() * 1000);
    const h = parseFloat(str), want = refCents(d, k, R);
    if (want > Number.MAX_SAFE_INTEGER) continue;
    n++;
    const b = bCents(h, R), f = fCents(h, R);
    if (b !== want || f !== want) { bad++; if (!ex) ex = { str, R, want, b, f }; }
  }
  chk('8c 隨機十進位字串 ' + n + ' 組（1～15 位有效數字、小數 0～14 位、費率 250／300／任意整數）：前後端都＝BigInt 參考', bad, 0);
  if (ex) console.log('  例：' + JSON.stringify(ex));
  chk('8c 邊界：0、極小值 1e-7（字串是科學記號）、負數照 Math.round 慣例、非整數費率退回舊算法',
    [bCents(0, 250), bCents(1e-7, 250), bCents(0.00002, 250), bCents(-1.02598, 250), bCents(-1.02597, 250), bCents(1.02598, 250.5), fCents(1e-7, 300), fCents(-1.02598, 250)],
    [0, 0, 1, -25649, -25649, Math.round(1.02598 * 250.5 * 100), 0, -25649]);
}
{
  // 8d 前後端逐字同一份（只差函式名）
  const body = (src, name) => { const i = src.indexOf('function ' + name + '('); const j = src.indexOf('\n}\n', i); return i < 0 || j < 0 ? null : src.slice(i + ('function ' + name).length, j + 2); };
  const bb = body(P, 'paySupCents_'), ff = body(HTML, 'supCents');
  chk('8d paySupCents_（Payroll.gs）與 supCents（payroll.html）本體逐字相同', [!!bb, bb === ff], [true, true]);
  chk('8d 新規則路徑前後端都用它（paySupClaimRows_、costTotals）', [/var amt = cr != null \? paySupCents_\(h, rt\) \/ 100 :/.test(P), /const amt=cr!=null\?supCents\(h,rt\)\/100:/.test(HTML)], [true, true]);
}
{
  // 8e 請款小計：逐筆到分後用整數分加總；299.26＋542.29＋987.09＋67.86＝1,896.50 → 顯示 1,897（浮點相加得 1896.4999… → 1,896）
  const SR = [[1.19704, 'MZTJS'], [2.16916, 'MZTMC'], [3.94836, 'CF'], [0.27144, 'MZTJS']].map(([h, c]) => ({ code: c, store: c, hours: h, rate: 200, amount: '' }));
  chk('8e 前提：四筆金額浮點相加 → 取整 1896', Math.round([299.26, 542.29, 987.09, 67.86].reduce((a, x) => a + x, 0)), 1896);
  const sub = (html) => {
    const F = front('2026-11', html), r = R('W05', false, {}, null, 0), m = EMPZ('W05', 'MZTGF');
    vm.runInContext('RESULTS=' + JSON.stringify([r]) + ';MASTER=' + JSON.stringify([m]) + ';ATT={W05:{support:' + JSON.stringify(SR) + '}};', F);
    const d = supView(F);
    const snap = J(S.F('paySnapWithSup_')(SNAP0(), S.F('paySupClaimRows_')('2026-11', [r], [m], { W05: SR }, {})));
    vm.runInContext('STATUS="final";COST_SNAP=' + JSON.stringify(snap) + ';', F);
    return [d.a, d.rows, supView(F).rows];
  };
  chk('8e 逐筆 299.26／542.29／987.09／67.86；請款小計鎖定前 1,897、鎖定後 1,897', sub(), [[299.26, 542.29, 987.09, 67.86], [1897], [1897]]);
  const T = 'if(String(typeof ym===\'function\'?ym():\'\')>=SUP_CLAIM_FROM&&!(S&&S.detail&&S.detail.sup_trunc)&&!g.sup.some(x=>x.storeOnly)) g.supTotal=';
  chk('8e 變異：拿掉整數分加總那行 → 小計回到 1,896', [HTML.indexOf(T) >= 0, sub(HTML.replace(T, 'if(false) g.supTotal=')).slice(1)], [true, [[1896], [1896]]]);
  // 10 月不走這條：同樣四筆在 10 月（舊兩段式）小計照舊浮點加總（逐位元組不變另見離線比對）
  const F10 = front('2026-10'); vm.runInContext('RESULTS=' + JSON.stringify([R('W05', false, {}, null, 0)]) + ';MASTER=' + JSON.stringify([EMPZ('W05', 'MZTGF')]) + ';ATT={W05:{support:' + JSON.stringify(SR.map((x) => Object.assign({}, x, { amount: [299.26, 542.29, 987.09, 67.86][SR.indexOf(x)] }))) + '}};', F10);
  chk('8e 10 月：請款小計照舊（浮點加總，跟改版前同一個值）', vm.runInContext('costTotals().supTotal', F10), [299.26, 542.29, 987.09, 67.86].reduce((a, x) => a + x, 0));
}

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
