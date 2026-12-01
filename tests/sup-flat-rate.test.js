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
function ctx() {
  const sb = { console: { log() {}, warn() {}, error() {} }, Logger: { log() {} },
    SpreadsheetApp: { flush: () => {}, getActive: () => null, openById: () => null },
    Utilities: { formatDate: (d) => d.toISOString() },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) } };
  vm.createContext(sb);
  vm.runInContext(C + '\n' + P, sb);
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
function front(ymv) {
  const ai = HTML.indexOf('const COST_REDUCE_EXTRA='), bi = HTML.indexOf('function renderCost(){');
  const sb = { console };
  vm.createContext(sb);
  vm.runInContext('const n=v=>{const x=parseFloat(v);return isNaN(x)?0:x};const r2=v=>Math.round(v*100)/100;const ym=()=>' + JSON.stringify(ymv) + ';const esc=v=>String(v);const nf=v=>String(v);'
    + 'let RESULTS=[],MASTER=[],ATT={},CFG={},STATUS="draft",COST_SNAP=null;' + HTML.slice(ai, bi), sb);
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
      + 'const $=id=>(out[id]=out[id]||{});' + HTML.slice(i0, i1) + 'renderSup();', sb);
    return (sb.out.supList.innerHTML.match(/<input type="number" value="[^"]*" placeholder="自動"[^>]*>/g) || []).map((t) => / disabled/.test(t));
  };
  chk('2026-11：兩筆手填列的支援薪資欄都鎖住（disabled）', supAmtInputs('2026-11'), [true, true]);
  chk('2026-12：一樣鎖住', supAmtInputs('2026-12'), [true, true]);
  chk('2026-10：照舊可以填', supAmtInputs('2026-10'), [false, false]);
}

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
