/* 特休已用、年度上限已用只計一次（2026-11-30，修「鏡像列重複計入特休已用／病假年度上限」；同補休帳 PR #252 的同一套判斷）
 *
 * 不變式：跨單位加總請假時，總部鏡像列（mirror_src 有值，Mirror.gs 從央廚抄進總部打卡表的列）永不計入——正本在來源那家，
 *         本人歷任單位有那家就從那裡讀到。判斷只用 payIsMirrorRow_（補休帳、當日出勤滿 10 小時已在用），不另寫一套。
 * 範圍：payAnnualInfo（特休已用 used_h／剩 left_h／週年折算 payout_h）、payLeaveUsedBefore（病假等曆年上限「本月之前已用」、婚假事件期限）。
 * 同一份打卡表只讀一次（payHistDedup_，r6-B aeff95d，2026-12-01 主管「只算薪資主檔那一家」）已在主線：兩個薪酬代號指向同一份打卡表時只讀一次。
 *   這支換基準（2026-12-02）後的基準版＝主線 4c21c88（已有 payHistDedup_、沒有排除鏡像列），所以基準的重複份數從 3 份變 2 份（央廚正本＋總部表一次）。
 * 防線（2026-12-02，payMirrorSkipFn_）：只有來源那家「這次會讀、而且讀成功」才跳過鏡像列；來源不在歷任清單、讀取丟錯、沒設打卡表、沒有 leave 分頁＝照改版前算一次
 *   （11/30 版這些情形會變 0＝多發；第 4 段測）。
 * 逐筆關卡（2026-12-03 外部審查第 1 輪 B1，payMirrorGate_ 取代 payMirrorSkipFn_）：只看「來源讀成功」不夠——正本可能認不到（同人不同名、分頁空、缺欄、假別／日期／時數不同）。
 *   改成只有確認同一筆（假別＋日期＋時數）已由來源那家的正本算給這位同仁才跳過，認領正本用計算迴圈同一個 claim；其餘照算（第 5、6 段測；2b 期望 0→8）。
 *
 * 事情經過（已去識別化：真人換成「甲員」、工號換成 Z01）：總部同仁在央廚打卡，央廚 leave 有特休 9/10、9/11 各 8H、病假 3/2、3/3 各 8H，
 * 總部打卡表有 Mirror.gs 抄過去的鏡像列（mirror_src=CF）；歷任薪酬單位 HQ、CF、MZTHQ（MZTHQ 與 HQ 共用總部打卡表）。
 * 特休讀了：央廚正本＋總部（HQ 讀一次鏡像）＋總部（MZTHQ 又讀一次同一份）＝3 份 → 已用 48H（正確 16H）；病假本年已用 6 天（正確 2 天）（11/30 時的主線 491c23e）。
 * 主線 4c21c88（同一份表只讀一次之後）：央廚正本＋總部表一次鏡像＝2 份 → 已用 32H（正確 16H）；病假本年已用 4 天（正確 2 天）。
 *
 * 這支測：
 *  1) 重現（基準版＝git afb860c＝2026-12-03 PR 253 換基準時的 main（原 4c21c88），ANNUAL_MIRROR_BASE 可換；重產：ANNUAL_MIRROR_BASE=4c21c88 node tests/annual-sick-mirror.test.js）：
 *     特休 32→16、剩 88→104、週年折算 88→104；病假 4→2 天；
 *     接進 handlePayrollCalc（試算）：特休未休折算金額、病假逾上限扣款跟著變
 *  2) 鏡像來源店認不得、來源單作廢（央廚正本已刪、鏡像還沒同步）、同一筆多家來源、歷任沒有來源店（殘餘風險）、
 *     婚假事件期限、生理假一天一次、總部自己的列（非鏡像）照算、兩個代號同一份表（兩版都只讀一次）
 *  3) 沒有鏡像列：隨機世界 × payAnnualInfo／payLeaveUsedBefore／handlePayrollCalc 試算，兩版逐位元組相同、讀打卡表順序相同；對照組抓得到差異且只會變少
 * 期望值全部手算寫死。全部虛構。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
const P_NEW = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const BASE = process.env.ANNUAL_MIRROR_BASE || 'afb860c';   // 2026-12-02 換基準（原 491c23e；主線之後加了 payHistDedup_，基準份數 3→2）；2026-12-03 PR 253 換基準 4c21c88→afb860c（重複份數不變，仍 2 份）
const P_OLD = execFileSync('git', ['show', BASE + ':apps-script/Payroll.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });

let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};

/* 假環境（同 tests/comp-mirror-once.test.js）：門市表 clock_ss_id 指到「打卡表」（SHEETS 的鍵）；兩個代號填同一個 clock_ss_id＝讀到同一份表。
   payEmpStoresMap 用真的（master／run／input 的 store 欄）。 */
function ctx(P, W) {
  const sb = {
    console, Logger: { log() {} },
    SpreadsheetApp: { flush: () => {}, getActive: () => null, openById: () => null },
    Utilities: { formatDate: (d) => d.toISOString().slice(0, 10), sleep() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
  };
  vm.createContext(sb);
  vm.runInContext(C + '\n' + P, sb);
  sb.__W = W; sb.__LOG = [];
  vm.runInContext(`
    payClockRead = function (store, sheet) {
      var c = payStore(store), row = (globalThis.__W.DB.store || []).filter(function (s) { return String(s.code) === c; })[0];
      var id = row ? String(row.clock_ss_id || '') : '';
      if (!id && c === PAY_DEFAULT_STORE) id = 'LOCAL';
      globalThis.__LOG.push(c + '|' + sheet);
      if ((globalThis.__W.THROW || []).indexOf(c) >= 0) throw new Error('打卡試算表開不起來（測試）');   // 讀取丟錯（payClockSS openById 失敗）
      if (!id) return [];
      return (((globalThis.__W.SHEETS[id] || {})[sheet]) || []).map(function (r) { return Object.assign({}, r); });
    };
    payHasClock  = function (store) { var c = payStore(store), row = (globalThis.__W.DB.store || []).filter(function (s) { return String(s.code) === c; })[0]; return c === PAY_DEFAULT_STORE || !!(row && row.clock_ss_id); };
    payRead      = function (kind) { return (globalThis.__W.DB[kind] || []).map(function (r) { return Object.assign({}, r); }); };
    payReplaceAll = function () {}; payAppend = function () {}; payWriteLocked_ = function (k, fn) { fn(); return true; };
    payStoreList = function () { return (globalThis.__W.DB.store || []).slice(); };
    checkAdmin = function (b) { return b.admin_key === 'ADM'; };
    paySchedIndex_ = function () { return {}; };
    paySchedMonth_ = function (ym, st, emps) { var o = {}; emps.forEach(function (e) { o[e.emp_id] = {}; }); return o; };
    payHolMoved_ = function () { return {}; };
    schedPubLoad_ = function () { return {}; };
    todayTaipeiStr = function () { return '2026-12-05'; };   // 11 月已過完：試算走整月（不是月中截到昨天）
    nowTaipeiIso = function () { return '2026-12-05T09:00:00+08:00'; };
    currentYmTaipei = function () { return '2026-12'; };
  `, sb);
  return sb;
}
const run = (P, W, expr) => { const sb = ctx(P, W); const out = vm.runInContext(expr, sb); return { out: JSON.parse(JSON.stringify(out === undefined ? null : out)), log: sb.__LOG.slice() }; };
const annual = (P, W, ym, st, emp) => run(P, W, `(function(){ var a = payAnnualInfo(${JSON.stringify(ym)}, ${JSON.stringify(st)})[${JSON.stringify(emp)}]; return a ? [a.used_h, a.left_h, a.payout_h === undefined ? null : a.payout_h] : a; })()`).out;
const UB = (ym, st) => `payLeaveUsedBefore(${JSON.stringify(ym)}, ${JSON.stringify(st)}, payLeaveTypes(${JSON.stringify(st)}), { daily_hours: 8 }, payRead('master').filter(function(m){ return payStore(m.store) === payStore(${JSON.stringify(st)}); }))`;
const before = (P, W, ym, st, emp, code) => run(P, W, `(function(){ var s = (${UB(ym, st)})[${JSON.stringify(emp)}] || {}; return s[${JSON.stringify(code)}] || null; })()`).out;

const FT = (o) => Object.assign({ is_full_time: 'true', active: 'true', store: 'HQ', base: 30000, skill_allow: 0, night_allow: 0, mgr_allow: 0, attend_cap: 0,
  ot_rate: 0, wage: 0, labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, dormitory: 0, meal_allow: 0, leave_date: '' }, o);
const LV = (d, n, t, h, mirror) => Object.assign({ '日期': d, '姓名': n, '假別': t, '時數': h }, mirror ? { mirror_src: mirror } : {});
const MIR = (rows, src) => rows.map((l) => Object.assign({}, l, { mirror_src: src }));   // Mirror.gs：同內容＋mirror_src
const STORES = [{ code: 'SSLGF', name: '小辛辣 光復店', clock_ss_id: '' }, { code: 'CF', name: '央廚', clock_ss_id: 'S-CF' },
                { code: 'HQ', name: '總部', clock_ss_id: 'S-HQ' }, { code: 'MZTHQ', name: '墨竹亭品牌辦公室', clock_ss_id: 'S-HQ' },
                { code: 'SSLHQ', name: '小辛辣品牌辦公室', clock_ss_id: 'S-HQ' }, { code: 'MZTGF', name: '墨竹亭 光復店', clock_ss_id: 'S-MZTGF' }];

/* ═══ 1) 重現（去識別化）═══ */
console.log('══ 1) 重現：總部同仁、央廚打卡、總部有鏡像列、歷任 HQ／CF／MZTHQ ══');
// 到職 2020-03-01 → 2026-11 的週年期 2026-03-01～2027-03-01，年資滿 6 年＝15 天＝120H
const CF_LV = [LV('2026-09-10', '甲員', '特休假', 8), LV('2026-09-11', '甲員', '特休假', 8), LV('2026-03-02', '甲員', '病假', 8), LV('2026-03-03', '甲員', '病假', 8)];
const W1 = {
  DB: { master: [FT({ emp_id: 'Z01', name: '甲員', hire_date: '2020-03-01' })],
        run: [{ ym: '2026-10', emp_id: 'Z01', store: 'CF' }, { ym: '2026-09', emp_id: 'Z01', store: 'MZTHQ' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-CF': { leave: CF_LV }, 'S-HQ': { leave: MIR(CF_LV, 'CF') } },
};
// 手算：特休正本 8＋8＝16；基準＝央廚正本 16＋總部表（HQ、MZTHQ 同一份只讀一次）鏡像 16＝32。剩 120−16＝104（基準 120−32＝88）。這個月不是週年月 → 沒有 payout_h
chk('特休 基準版（' + BASE + '）重現：已用 32、剩 88', annual(P_OLD, W1, '2026-11', 'HQ', 'Z01'), [32, 88, null]);
chk('特休 這一版：已用 16、剩 104', annual(P_NEW, W1, '2026-11', 'HQ', 'Z01'), [16, 104, null]);
// 病假：3/2、3/3 各 8H ÷ 8 ＝ 2 天；基準 2 份＝4 天
chk('病假本年已用（11 月之前）基準 4 天', before(P_OLD, W1, '2026-11', 'HQ', 'Z01', 'sick'), { used_before_days: 4 });
chk('病假本年已用 這一版 2 天', before(P_NEW, W1, '2026-11', 'HQ', 'Z01', 'sick'), { used_before_days: 2 });
// 只有 HQ＋CF（沒有 MZTHQ）＝2 份
const W1b = JSON.parse(JSON.stringify(W1)); W1b.DB.run = [{ ym: '2026-10', emp_id: 'Z01', store: 'CF' }];
chk('只有 HQ＋CF：特休 基準 32／這一版 16；病假 基準 4／這一版 2',
  [annual(P_OLD, W1b, '2026-11', 'HQ', 'Z01')[0], annual(P_NEW, W1b, '2026-11', 'HQ', 'Z01')[0],
   before(P_OLD, W1b, '2026-11', 'HQ', 'Z01', 'sick').used_before_days, before(P_NEW, W1b, '2026-11', 'HQ', 'Z01', 'sick').used_before_days], [32, 16, 4, 2]);

// 1b 週年月：到職 2020-12-01 → 舊週年期 2025-12-01～2026-12-01，屆滿前一日 11/30 在 11 月 → 11 月結算折算
const W1c = JSON.parse(JSON.stringify(W1)); W1c.DB.master[0].hire_date = '2020-12-01';
// 手算：舊年度 15 天（滿 5 年）＝120H − 已用 16 ＝ 104H（基準 120−32＝88，少 16H）。11 月底 q 已是新年度（滿 6 年 15 天、還沒用）
chk('週年月折算 payout_h：基準 88、這一版 104', [annual(P_OLD, W1c, '2026-11', 'HQ', 'Z01')[2], annual(P_NEW, W1c, '2026-11', 'HQ', 'Z01')[2]], [88, 104]);

// 1c 接進試算（handlePayrollCalc dry_run）：特休未休折算金額、病假逾上限
const HOL = [{ ym: '2026-11', red_days: 9, note: '', dates: '', store: '' }];
const calc = (P, W, ym, st, emp) => run(P, W, `(function(){ var r = handlePayrollCalc({ admin_key: 'ADM', ym: ${JSON.stringify(ym)}, store: ${JSON.stringify(st)}, dry_run: true, inputs: {} });
  if (!r.ok) return r; var x = (r.results || []).filter(function(o){ return String(o.emp_id) === ${JSON.stringify(emp)}; })[0] || {};
  return [].concat(x.earn || [], x.ded || []).filter(function(i){ return /annual|sick/.test(i.item_key); }).map(function(i){ return [i.item_key, i.qty, i.amount]; }); })()`).out;
const W1d = JSON.parse(JSON.stringify(W1c)); W1d.DB.holiday = HOL;
// 手算：特休折算時薪＝月工資（底薪 30000＋伙食費 PAY_OT_MEAL_FIXED）÷ 30 ÷ 8（2026-11 起不取整、最後才四捨五入）。
//   2026-12-03 換基準到 afb860c：主線 #278（3f4eb8b）把 PAY_OT_MEAL_FIXED 內建預設 2000→0（夾具參數表沒填 ot_meal_fixed＝用預設），
//   時薪 133.333…→125；本件改的只有時數（88→104，見上一項），金額跟著主線的時薪重算：
//       104H × 125 ＝ 13000；基準 88H × 125 ＝ 11000（少 2000）。（原 4c21c88 時代：13867／11733）
const c1o = calc(P_OLD, W1d, '2026-11', 'HQ', 'Z01'), c1n = calc(P_NEW, W1d, '2026-11', 'HQ', 'Z01');
chk('試算 特休未休折算：基準 88H／11000、這一版 104H／13000',
  [c1o.filter((i) => i[0] === 'annual_payout'), c1n.filter((i) => i[0] === 'annual_payout')], [[['annual_payout', 88, 11000]], [['annual_payout', 104, 13000]]]);

// 1d 病假上限：本月之前正本 28 天（央廚），11 月再請 2 天 → 正確累計 30 天、還在上限內；基準 28×2＝56 天（央廚正本＋總部表一次鏡像）→ 11 月 2 天全落在上限外
const sickRows = [];
for (let i = 0; i < 28; i++) { const d = new Date(Date.UTC(2026, 0, 5) + i * 7 * 86400000).toISOString().slice(0, 10); sickRows.push(LV(d, '乙員', '病假', 8)); }
const W1e = { DB: { master: [FT({ emp_id: 'Z02', name: '乙員', hire_date: '2020-03-01' })], run: [{ ym: '2026-10', emp_id: 'Z02', store: 'CF' }, { ym: '2026-09', emp_id: 'Z02', store: 'MZTHQ' }],
                    input: [], item: [], store: STORES, holiday: HOL },
  SHEETS: { 'S-CF': { leave: sickRows }, 'S-HQ': { roster: [{ emp_id: 'Z02', name: '乙員', active: 'true' }], leave: MIR(sickRows, 'CF').concat([LV('2026-11-03', '乙員', '病假', 8), LV('2026-11-04', '乙員', '病假', 8)]) } } };
// 計薪店 HQ 自己記的 11 月病假 2 天（不是鏡像）。本月之前：基準 56 天、這一版 28 天
chk('病假本月之前已用：基準 56、這一版 28', [before(P_OLD, W1e, '2026-11', 'HQ', 'Z02', 'sick').used_before_days, before(P_NEW, W1e, '2026-11', 'HQ', 'Z02', 'sick').used_before_days], [56, 28]);
// 手算：病假半薪 over_ratio 0：上限內 16H × 125 × 0.5 ＝ 1000 扣款；上限外 16H × 125 × 1 ＝ 2000 扣款（基準多扣 1000）
const sk = (r) => r.filter((i) => /sick/.test(i[0]));
const c2o = sk(calc(P_OLD, W1e, '2026-11', 'HQ', 'Z02')), c2n = sk(calc(P_NEW, W1e, '2026-11', 'HQ', 'Z02'));
console.log('   （試算病假相關項目 基準 ' + JSON.stringify(c2o) + '／這一版 ' + JSON.stringify(c2n) + '）');
const sumAmt = (r) => r.reduce((a, i) => a + Number(i[2] || 0), 0);
chk('試算 病假扣款合計：基準 2000（全落上限外）、這一版 1000（上限內半薪）', [sumAmt(c2o), sumAmt(c2n)], [2000, 1000]);

/* ═══ 2) 各種情形 ═══ */
console.log('\n══ 2) 來源店認不得、來源單作廢、多家來源、歷任沒有來源店、婚假、生理假、總部自己的列、同一份表 ══');
// 2a 來源店認不得：mirror_src='ZZ'（門市表沒有這個代號）→ 來源不在歷任清單（也認不得）＝防線：照舊算一次 16（基準 HQ、MZTHQ 同一份表只讀一次＝16；11/30 版是 0）
const W2a = { DB: { master: [FT({ emp_id: 'Z03', name: '丙員', hire_date: '2020-03-01' })], run: [{ ym: '2026-09', emp_id: 'Z03', store: 'MZTHQ' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-HQ': { leave: [LV('2026-09-10', '丙員', '特休假', 8, 'ZZ'), LV('2026-09-11', '丙員', '特休假', 8, 'ZZ'), LV('2026-04-01', '丙員', '病假', 8, 'ZZ')] } } };
chk('來源店認不得（ZZ）：特休 這一版 16／基準 16；病假 這一版 1／基準 1 天（防線：照舊算一次）',
  [annual(P_NEW, W2a, '2026-11', 'HQ', 'Z03')[0], annual(P_OLD, W2a, '2026-11', 'HQ', 'Z03')[0],
   before(P_NEW, W2a, '2026-11', 'HQ', 'Z03', 'sick').used_before_days, before(P_OLD, W2a, '2026-11', 'HQ', 'Z03', 'sick').used_before_days], [16, 16, 1, 1]);
// 2b 來源單作廢：央廚特休單作廢、Code.gs 已把央廚 leave 那列刪掉，總部鏡像列還沒等到 04:00 重抄（殘留）。
//    2026-12-03 外部審查 B1 後改：正本不存在＝無法確認「已由正本計入」→ 依不變式照算鏡像＝8（＝基準）。
//    第 1 版（8ec2e7a，只看來源讀成功就跳過）是 0：假真的作廢時 0 才對，但同樣的輸入也可能是「假還有效、來源列改名或漏抄」，那時 0 就是少算。
//    函式讀不到「作廢」這件事（leave 列刪掉就沒了；requests 的 voided 這裡不讀），所以兩種情形分不開 → 採不變式（不確定照算）。哪一種對要主管裁定。
const W2b = { DB: { master: [FT({ emp_id: 'Z04', name: '丁員', hire_date: '2020-03-01' })], run: [{ ym: '2026-10', emp_id: 'Z04', store: 'CF' }, { ym: '2026-09', emp_id: 'Z04', store: 'MZTHQ' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-CF': { leave: [], requests: [{ id: 'r1', name: '丁員', kind: 'leave', leave_type: '特休假', date: '2026-09-10', hours: 8, status: 'voided', voided_at: '2026-09-12T10:00:00+08:00' }] },
            'S-HQ': { leave: [LV('2026-09-10', '丁員', '特休假', 8, 'CF')] } } };
const P_PR1 = execFileSync('git', ['show', '8ec2e7a:apps-script/Payroll.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });   // PR 253 第 1 版（外部審查第 1 輪的對象），只給 2b 對照兩種做法
chk('來源單作廢（央廚正本已刪、鏡像殘留）：特休 這一版 8／基準 8／第 1 版 8ec2e7a 0（兩種做法對照，見上）',
  [annual(P_NEW, W2b, '2026-11', 'HQ', 'Z04')[0], annual(P_OLD, W2b, '2026-11', 'HQ', 'Z04')[0], annual(P_PR1, W2b, '2026-11', 'HQ', 'Z04')[0]], [8, 8, 0]);
// 2c 同一筆多家來源：總部表同一天同假別有兩列鏡像（CF、MZTGF 各抄一份），兩家各有正本（不同打卡表各一段＝照算相加）
const W2c = { DB: { master: [FT({ emp_id: 'Z05', name: '戊員', hire_date: '2020-03-01' })], run: [{ ym: '2026-10', emp_id: 'Z05', store: 'CF' }, { ym: '2026-08', emp_id: 'Z05', store: 'MZTGF' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-CF': { leave: [LV('2026-09-10', '戊員', '特休假', 4), LV('2026-05-06', '戊員', '病假', 4)] },
            'S-MZTGF': { leave: [LV('2026-09-10', '戊員', '特休假', 4), LV('2026-05-06', '戊員', '病假', 4)] },
            'S-HQ': { leave: [LV('2026-09-10', '戊員', '特休假', 4, 'CF'), LV('2026-09-10', '戊員', '特休假', 4, 'MZTGF'), LV('2026-05-06', '戊員', '病假', 4, 'CF'), LV('2026-05-06', '戊員', '病假', 4, 'MZTGF')] } } };
// 手算：正本 央廚 4＋墨竹亭光復 4＝8（兩家各一段，同 #252 2b）；病假 4＋4＝8H＝1 天。基準＝正本 8＋總部 HQ 讀一次鏡像 8 ＝16、病假 2 天
chk('同一筆多家來源（CF、MZTGF 各有正本）：特休 這一版 8／基準 16；病假 這一版 1／基準 2 天',
  [annual(P_NEW, W2c, '2026-11', 'HQ', 'Z05')[0], annual(P_OLD, W2c, '2026-11', 'HQ', 'Z05')[0],
   before(P_NEW, W2c, '2026-11', 'HQ', 'Z05', 'sick').used_before_days, before(P_OLD, W2c, '2026-11', 'HQ', 'Z05', 'sick').used_before_days], [8, 16, 1, 2]);
const W2c2 = JSON.parse(JSON.stringify(W2c)); W2c2.DB.run = [{ ym: '2026-10', emp_id: 'Z05', store: 'CF' }];   // 歷任沒有 MZTGF
// 手算：央廚正本 4（CF 讀到 → CF 的鏡像列不算）＋MZTGF 不在歷任 → MZTGF 的鏡像列照算 4 ＝ 8（＝真實用量）。基準 4＋8＝12（11/30 版是 4）
chk('同一筆多家來源、歷任只有 CF：特休 這一版 8／基準 12（MZTGF 那份由鏡像列算一次）', [annual(P_NEW, W2c2, '2026-11', 'HQ', 'Z05')[0], annual(P_OLD, W2c2, '2026-11', 'HQ', 'Z05')[0]], [8, 12]);
// 2d 歷任只有 HQ（沒有 CF）→ 鏡像是唯一讀得到的一份：防線照舊算一次 16（基準 16，這種人原本是對的；11/30 版是 0＝多發）
const W2d = JSON.parse(JSON.stringify(W1)); W2d.DB.run = [];
chk('歷任只有 HQ（防線）：特休 這一版 16／基準 16；病假 這一版 2／基準 2 天',
  [annual(P_NEW, W2d, '2026-11', 'HQ', 'Z01')[0], annual(P_OLD, W2d, '2026-11', 'HQ', 'Z01')[0],
   before(P_NEW, W2d, '2026-11', 'HQ', 'Z01', 'sick').used_before_days, before(P_OLD, W2d, '2026-11', 'HQ', 'Z01', 'sick').used_before_days], [16, 16, 2, 2]);
// 2e 婚假事件期限：結婚日 2026-10-20，10/22、10/23 婚假各 8H（央廚正本＋總部鏡像）→ 11 月「同一次結婚本月之前已用」這一版 2 天、基準 4 天（央廚正本＋總部表一次鏡像）
const W2e = { DB: { master: [FT({ emp_id: 'Z06', name: '己員', hire_date: '2020-03-01' })], run: [{ ym: '2026-10', emp_id: 'Z06', store: 'CF' }, { ym: '2026-09', emp_id: 'Z06', store: 'MZTHQ' }], input: [], item: [], store: STORES,
                    leave_event: [{ store: 'HQ', emp_id: 'Z06', code: 'marriage', event_date: '2026-10-20', updated_at: '2026-10-01' }] },
  SHEETS: { 'S-CF': { leave: [LV('2026-10-22', '己員', '婚假', 8), LV('2026-10-23', '己員', '婚假', 8)] }, 'S-HQ': { leave: MIR([LV('2026-10-22', '己員', '婚假', 8), LV('2026-10-23', '己員', '婚假', 8)], 'CF') } } };
chk('婚假同一次結婚本月之前已用：這一版 2 天／基準 4 天', [before(P_NEW, W2e, '2026-11', 'HQ', 'Z06', 'marriage'), before(P_OLD, W2e, '2026-11', 'HQ', 'Z06', 'marriage')], [{ used_before_days: 2 }, { used_before_days: 4 }]);
// 2f 生理假一天算一次（PAY_MENSTRUAL_DAY_FROM 起）：同一天正本＋鏡像本來就只算 1 次 → 兩版都 1（鏡像對這一項沒有放大，排除也不改變）
const W2f = { DB: { master: [FT({ emp_id: 'Z07', name: '庚員', hire_date: '2020-03-01' })], run: [{ ym: '2026-10', emp_id: 'Z07', store: 'CF' }, { ym: '2026-09', emp_id: 'Z07', store: 'MZTHQ' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-CF': { leave: [LV('2026-10-08', '庚員', '生理假', 8)] }, 'S-HQ': { leave: [LV('2026-10-08', '庚員', '生理假', 8, 'CF')] } } };
chk('生理假同一天正本＋鏡像：兩版都 1 次', [before(P_NEW, W2f, '2026-11', 'HQ', 'Z07', 'menstrual'), before(P_OLD, W2f, '2026-11', 'HQ', 'Z07', 'menstrual')], [{ used_before_days: 1 }, { used_before_days: 1 }]);
// 2g 總部自己的列（非鏡像）＋同一天另有鏡像列：鏡像不算、總部自己那筆算；歷任 HQ＋CF（一份總部表）
const W2g = { DB: { master: [FT({ emp_id: 'Z08', name: '辛員', hire_date: '2020-03-01' })], run: [{ ym: '2026-10', emp_id: 'Z08', store: 'CF' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-CF': { leave: [LV('2026-09-14', '辛員', '特休假', 4)] }, 'S-HQ': { leave: [LV('2026-09-14', '辛員', '特休假', 4, 'CF'), LV('2026-09-14', '辛員', '特休假', 4)] } } };
// 手算：央廚正本 4 ＋ 總部自己 4 ＝ 8；基準 4＋4＋4＝12
chk('同一天央廚正本＋總部自己一筆＋鏡像列：特休 這一版 8／基準 12', [annual(P_NEW, W2g, '2026-11', 'HQ', 'Z08')[0], annual(P_OLD, W2g, '2026-11', 'HQ', 'Z08')[0]], [8, 12]);
// 2h 兩個代號同一份表、沒有鏡像列：總部自己的特休 8H，歷任 HQ＋MZTHQ（同一份總部表）→ 兩版都 8（主線 payHistDedup_ 已只讀一次；11/30 時兩版都 16）
const W2h = { DB: { master: [FT({ emp_id: 'Z09', name: '壬員', hire_date: '2020-03-01', store: 'MZTHQ' })], run: [{ ym: '2026-10', emp_id: 'Z09', store: 'HQ' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-HQ': { leave: [LV('2026-09-14', '壬員', '特休假', 8)] } } };
chk('兩個代號同一份表（非鏡像）：兩版都 8（主線已只讀一次）', [annual(P_NEW, W2h, '2026-11', 'MZTHQ', 'Z09')[0], annual(P_OLD, W2h, '2026-11', 'MZTHQ', 'Z09')[0]], [8, 8]);
// 2i 關卡只有一個：三處都經 payMirrorGate_（裡面用 payIsMirrorRow_）、沒有直接比 mirror_src；
//    每處交給關卡的 claim 就是同一個迴圈用來累加的那個函式（認領正本與計算共用一套判斷）。2026-12-03 B1 改：payMirrorSkipFn_ 拿掉
const seg = (a, b) => P_NEW.slice(P_NEW.indexOf(a), P_NEW.indexOf(b, P_NEW.indexOf(a)));
const sAnn = seg('function payAnnualInfo(', '/* ═══════════════════ 補休：讀資料'), sUB = seg('function payLeaveUsedBefore(', '/* ═══════════════════ 假別參數表');
chk('2i 特休 1 處、年度上限 2 處（含婚假）都經 payMirrorGate_、claim 與累加共用；沒有直接比 mirror_src；payMirrorSkipFn_ 已拿掉；關卡只有一個定義、3 個呼叫',
  [(sAnn.match(/payMirrorGate_\(hist, leavesOf, leaveOk, HKB, claimA\)/g) || []).length, (sAnn.match(/const c = claimA\(l, st2\);\n\s*if \(!c\) return;\n\s*if \(skipM\(l, st2\)\) return;/g) || []).length,
   (sUB.match(/payMirrorGate_\(hist, leavesOf, leaveOk, HKB, claimU\)/g) || []).length, (sUB.match(/const c = claimU\(l, st2\);\n\s*if \(!c\) return;\n\s*if \(skipM\(l, st2\)\) return;/g) || []).length,
   (sUB.match(/payMirrorGate_\(hist, leavesOf, leaveOk, HKB, claimM\)/g) || []).length, (sUB.match(/const c = claimM\(l, st2\);\n\s*if \(!c\) return;\n\s*if \(skipMar\(l, st2\)\) return;/g) || []).length,
   /mirror_src/.test(sAnn), /mirror_src/.test(sUB), /payMirrorSkipFn_/.test(P_NEW), (P_NEW.match(/function payMirrorGate_\(/g) || []).length, (P_NEW.match(/payMirrorGate_\(/g) || []).length],
  [1, 1, 1, 1, 1, 1, false, false, false, 1, 4]);

// 2j 拿掉後＝基準：tests/helpers/strip-annual-mirror.js（給別支清點測試用）換回原句後，payLeaveUsedBefore、payAnnualInfo～payIsMirrorRow_ 兩段跟基準逐字相同
{
  const AMX = require('./helpers/strip-annual-mirror')(P_NEW);
  const segOf = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const twoSeg = (src) => segOf(src, 'function payLeaveUsedBefore(', '/* ═══════════════════ 假別參數表') + segOf(src, 'function payAnnualInfo(', '/** 補休已用的來源列');
  chk('換回原句的清點工具：' + AMX.n + ' 處都找到、兩段換回後跟基準（' + BASE + '）逐字相同', [AMX.missing, twoSeg(AMX.src) === twoSeg(P_OLD), twoSeg(P_NEW) !== twoSeg(P_OLD)], [[], true, true]);
}

/* ═══ 4) 防線（2026-12-02）：來源那家這次沒讀到＝鏡像列照舊算一次；讀到＝跳過 ═══ */
console.log('\n══ 4) 防線：來源不在清單、讀取丟錯、沒設表、正常、兩家來源、共用總部表、婚假 ══');
const annL = (P, W, ym, st, emp) => run(P, W, `(function(){ var a = payAnnualInfo(${JSON.stringify(ym)}, ${JSON.stringify(st)})[${JSON.stringify(emp)}]; return a ? a.used_h : a; })()`);
const ubL = (P, W, ym, st, emp, code) => run(P, W, `(function(){ var s = (${UB(ym, st)})[${JSON.stringify(emp)}] || {}; return s[${JSON.stringify(code)}] ? s[${JSON.stringify(code)}].used_before_days : null; })()`);
const srt = (a) => a.slice().sort();
// 4a 來源不在歷任清單（歷任 HQ＋MZTHQ，同一份總部表）：鏡像列算一次 16（不是 0，也不是兩份 32）；病假 2 天
const W4a = JSON.parse(JSON.stringify(W1)); W4a.DB.run = [{ ym: '2026-09', emp_id: 'Z01', store: 'MZTHQ' }];
chk('4a 來源不在歷任清單（HQ＋MZTHQ）：特休 16、病假 2 天（基準同）', [annual(P_NEW, W4a, '2026-11', 'HQ', 'Z01')[0], before(P_NEW, W4a, '2026-11', 'HQ', 'Z01', 'sick').used_before_days, annual(P_OLD, W4a, '2026-11', 'HQ', 'Z01')[0]], [16, 2, 16]);
// 4b 來源在清單、但讀取丟錯（央廚試算表開不起來，leavesOf 吞成空）：不跳過 → 鏡像列算一次 16、病假 2 天（11/30 版是 0）
const W4b = JSON.parse(JSON.stringify(W1)); W4b.THROW = ['CF'];
const r4bA = annL(P_NEW, W4b, '2026-11', 'HQ', 'Z01'), r4bO = annL(P_OLD, W4b, '2026-11', 'HQ', 'Z01');
chk('4b 來源讀取丟錯：特休 16、病假 2 天（基準也是 16：基準只讀總部表一次）', [r4bA.out, ubL(P_NEW, W4b, '2026-11', 'HQ', 'Z01', 'sick').out, r4bO.out], [16, 2, 16]);
// 4c 來源沒設打卡表（門市表 CF 的 clock_ss_id 空白）：讀回空、不算讀到 → 不跳過 16
const W4c = JSON.parse(JSON.stringify(W1)); W4c.DB.store = STORES.map((x) => x.code === 'CF' ? Object.assign({}, x, { clock_ss_id: '' }) : x);
chk('4c 來源沒設打卡表：特休 16、病假 2 天', [annual(P_NEW, W4c, '2026-11', 'HQ', 'Z01')[0], before(P_NEW, W4c, '2026-11', 'HQ', 'Z01', 'sick').used_before_days], [16, 2]);
// 4d 來源正常：跳過（維持原修正）＝央廚正本 16、病假 2 天（基準 32／4）
chk('4d 來源正常：特休 16（正本）、病假 2 天；基準 32／4', [annual(P_NEW, W1, '2026-11', 'HQ', 'Z01')[0], before(P_NEW, W1, '2026-11', 'HQ', 'Z01', 'sick').used_before_days, annual(P_OLD, W1, '2026-11', 'HQ', 'Z01')[0]], [16, 2, 32]);
// 4e 讀取次數與每家讀幾次：有鏡像列時（正常／丟錯）跟基準一樣（防線只提前讀同一份清單，不多讀）
const r4dA = annL(P_NEW, W1, '2026-11', 'HQ', 'Z01'), r4dO = annL(P_OLD, W1, '2026-11', 'HQ', 'Z01');
const u4dA = run(P_NEW, W1, UB('2026-11', 'HQ')), u4dO = run(P_OLD, W1, UB('2026-11', 'HQ'));
chk('4e 有鏡像列時讀表次數、各家次數跟基準相同（特休 正常／丟錯、年度上限）', [r4dA.log.length === r4dO.log.length && JSON.stringify(srt(r4dA.log)) === JSON.stringify(srt(r4dO.log)),
  r4bA.log.length === r4bO.log.length && JSON.stringify(srt(r4bA.log)) === JSON.stringify(srt(r4bO.log)), u4dA.log.length === u4dO.log.length && JSON.stringify(srt(u4dA.log)) === JSON.stringify(srt(u4dO.log))], [true, true, true]);
// 4f 兩個來源店各鏡像一部分：央廚正本 9/10 8H、墨光正本 9/11 8H，總部表各有一列鏡像
const W4f = { DB: { master: [FT({ emp_id: 'Z11', name: '癸員', hire_date: '2020-03-01' })], run: [{ ym: '2026-10', emp_id: 'Z11', store: 'CF' }, { ym: '2026-08', emp_id: 'Z11', store: 'MZTGF' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-CF': { leave: [LV('2026-09-10', '癸員', '特休假', 8)] }, 'S-MZTGF': { leave: [LV('2026-09-11', '癸員', '特休假', 8)] },
            'S-HQ': { leave: [LV('2026-09-10', '癸員', '特休假', 8, 'CF'), LV('2026-09-11', '癸員', '特休假', 8, 'MZTGF')] } } };
const W4f2 = JSON.parse(JSON.stringify(W4f)); W4f2.DB.run = [{ ym: '2026-10', emp_id: 'Z11', store: 'CF' }];   // 歷任沒有 MZTGF
const W4f3 = JSON.parse(JSON.stringify(W4f)); W4f3.THROW = ['MZTGF'];                                        // 墨光讀取丟錯
// 手算：兩家都讀到＝8＋8＝16（基準加兩列鏡像 32）；沒有 MZTGF＝央廚 8＋墨光那列鏡像 8＝16；墨光丟錯＝央廚 8＋墨光鏡像 8＝16
chk('4f 兩家來源各鏡像一部分：都讀到 16（基準 32）、歷任沒有墨光 16、墨光丟錯 16',
  [annual(P_NEW, W4f, '2026-11', 'HQ', 'Z11')[0], annual(P_OLD, W4f, '2026-11', 'HQ', 'Z11')[0], annual(P_NEW, W4f2, '2026-11', 'HQ', 'Z11')[0], annual(P_NEW, W4f3, '2026-11', 'HQ', 'Z11')[0]], [16, 32, 16, 16]);
// 4g 共用總部表的多個計薪單位：同一人主檔掛 HQ／MZTHQ／SSLHQ（三個代號同一份總部表）、歷任含 CF → 都是 16；歷任不含 CF → 都是 16（鏡像算一次）
const W4g = (home, withCF) => { const w = JSON.parse(JSON.stringify(W1)); w.DB.master[0].store = home;
  w.DB.run = [{ ym: '2026-09', emp_id: 'Z01', store: 'HQ' }, { ym: '2026-08', emp_id: 'Z01', store: 'MZTHQ' }, { ym: '2026-07', emp_id: 'Z01', store: 'SSLHQ' }].concat(withCF ? [{ ym: '2026-10', emp_id: 'Z01', store: 'CF' }] : []); return w; };
chk('4g 共用總部表 HQ／MZTHQ／SSLHQ 計薪：有 CF 都 16、沒 CF 都 16；病假都 2 天',
  ['HQ', 'MZTHQ', 'SSLHQ'].map((h) => [annual(P_NEW, W4g(h, true), '2026-11', h, 'Z01')[0], annual(P_NEW, W4g(h, false), '2026-11', h, 'Z01')[0], before(P_NEW, W4g(h, true), '2026-11', h, 'Z01', 'sick').used_before_days, before(P_NEW, W4g(h, false), '2026-11', h, 'Z01', 'sick').used_before_days]),
  [[16, 16, 2, 2], [16, 16, 2, 2], [16, 16, 2, 2]]);
// 4h 來源代碼大小寫、來源被併到別的代號：mirror_src='cf' → 視同 CF；mirror_src='CFX'（門市表 CFX 跟 CF 開同一份央廚表，歷任只有 CF）→ 算「會讀」→ 跳過
const W4h = JSON.parse(JSON.stringify(W1)); W4h.SHEETS['S-HQ'].leave = MIR(CF_LV, 'cf');
const W4h2 = JSON.parse(JSON.stringify(W1)); W4h2.SHEETS['S-HQ'].leave = MIR(CF_LV, 'CFX'); W4h2.DB.store = STORES.concat([{ code: 'CFX', name: '央廚別名', clock_ss_id: 'S-CF' }]);
const W4h3 = JSON.parse(JSON.stringify(W4h2)); W4h3.DB.store = STORES.concat([{ code: 'CFX', name: '別的表', clock_ss_id: 'S-OTHER' }]);   // CFX 是另一份表、不在歷任 → 照算
chk('4h 小寫 cf 跳過 16；CFX 與 CF 同一份表 跳過 16；CFX 是另一份表 照算 32', [annual(P_NEW, W4h, '2026-11', 'HQ', 'Z01')[0], annual(P_NEW, W4h2, '2026-11', 'HQ', 'Z01')[0], annual(P_NEW, W4h3, '2026-11', 'HQ', 'Z01')[0]], [16, 16, 32]);
// 4i 婚假那個迴圈同樣套用：央廚丟錯 → 婚假鏡像算一次 2 天（不是 0）；歷任沒有 CF → 2 天；正常 → 2 天（基準 4）
const W4i = JSON.parse(JSON.stringify(W2e)); W4i.THROW = ['CF'];
const W4i2 = JSON.parse(JSON.stringify(W2e)); W4i2.DB.run = [{ ym: '2026-09', emp_id: 'Z06', store: 'MZTHQ' }];
chk('4i 婚假：央廚丟錯 2、歷任沒 CF 2、正常 2（基準 4）',
  [before(P_NEW, W4i, '2026-11', 'HQ', 'Z06', 'marriage'), before(P_NEW, W4i2, '2026-11', 'HQ', 'Z06', 'marriage'), before(P_NEW, W2e, '2026-11', 'HQ', 'Z06', 'marriage'), before(P_OLD, W2e, '2026-11', 'HQ', 'Z06', 'marriage')],
  [{ used_before_days: 2 }, { used_before_days: 2 }, { used_before_days: 2 }, { used_before_days: 4 }]);
// 4j 分頁不存在（央廚表開得起來、沒有 leave 分頁）：正式環境 payClockRead 記 PAY_CLOCK_MISSING；用真的 payClockMissing_ 路徑 → 不跳過
const W4j = JSON.parse(JSON.stringify(W1));
const r4j = run(P_NEW, W4j, `(function(){ PAY_CLOCK_MISSING['CF|leave'] = true; var _r = payClockRead; payClockRead = function (s, n) { var x = _r(s, n); if (payStore(s) === 'CF' && n === 'leave') return []; return x; };
  return payAnnualInfo('2026-11', 'HQ')['Z01'].used_h; })()`).out;
chk('4j 來源表沒有 leave 分頁：不跳過 → 16', r4j, 16);

/* 4k–4p 驗收員點名覆蓋偏薄的 6 道變異，各補一項獨立斷言 */
// 4k 不去空白：mirror_src＝' CF '（前後空白）→ 視同 CF、跳過 → 16（不 trim 會對不上 → 照算 32）
const W4k = JSON.parse(JSON.stringify(W1)); W4k.SHEETS['S-HQ'].leave = MIR(CF_LV, ' CF ');
chk('4k 來源代碼前後空白（" CF "）：跳過 → 特休 16、病假 2 天', [annual(P_NEW, W4k, '2026-11', 'HQ', 'Z01')[0], before(P_NEW, W4k, '2026-11', 'HQ', 'Z01', 'sick').used_before_days], [16, 2]);
// 4l 不分大小寫：mirror_src＝'Cf'（年度上限那條路）→ 跳過 → 病假 2 天（分大小寫會照算 4）
const W4l = JSON.parse(JSON.stringify(W1)); W4l.SHEETS['S-HQ'].leave = MIR(CF_LV, 'Cf');
chk('4l 來源代碼大小寫不同（"Cf"）：病假 2 天、特休 16', [before(P_NEW, W4l, '2026-11', 'HQ', 'Z01', 'sick').used_before_days, annual(P_NEW, W4l, '2026-11', 'HQ', 'Z01')[0]], [2, 16]);
// 4m memo：同一個來源的鏡像列 1 列與 12 列，payHistRawKey_ 呼叫次數相同（每位同仁每個來源只判斷一次；拿掉 memo 會隨列數變多）
const cntRK = (W) => run(P_NEW, W, `(function(){ var n = 0, _k = payHistRawKey_; payHistRawKey_ = function (c, L) { n++; return _k(c, L); }; payAnnualInfo('2026-11', 'HQ'); return n; })()`).out;
const W4m1 = JSON.parse(JSON.stringify(W1)); W4m1.SHEETS['S-HQ'].leave = [LV('2026-09-10', '甲員', '特休假', 8, 'CF')];
const W4m12 = JSON.parse(JSON.stringify(W1)); W4m12.SHEETS['S-HQ'].leave = Array.from({ length: 12 }, (_, i) => LV('2026-08-' + String(10 + i), '甲員', '特休假', 1, 'CF'));
chk('4m 同一來源 1 列與 12 列鏡像：payHistRawKey_ 次數相同（memo）', [cntRK(W4m1) === cntRK(W4m12), cntRK(W4m1) > 0], [true, true]);
// 4n 歷任兩家不同的表、都不是來源（HQ＋MZTGF，來源 CF）→ 照算一次 16（不是只有「歷任 1 家」才防）
const W4n = JSON.parse(JSON.stringify(W1)); W4n.DB.run = [{ ym: '2026-08', emp_id: 'Z01', store: 'MZTGF' }];
chk('4n 歷任 HQ＋MZTGF（兩份表、都不是來源）：特休 16、病假 2 天', [annual(P_NEW, W4n, '2026-11', 'HQ', 'Z01')[0], before(P_NEW, W4n, '2026-11', 'HQ', 'Z01', 'sick').used_before_days], [16, 2]);
// 4o srcKey 備援：mirror_src＝'cfx'（小寫；門市表只有大寫 CFX，跟 CF 開同一份央廚表），歷任只有 CF → 用大寫再查一次表識別 → 同一份 → 跳過 16（沒有備援會照算 32）
const W4o = JSON.parse(JSON.stringify(W1)); W4o.SHEETS['S-HQ'].leave = MIR(CF_LV, 'cfx'); W4o.DB.store = STORES.concat([{ code: 'CFX', name: '央廚別名', clock_ss_id: 'S-CF' }]);
chk('4o 小寫別名 cfx（同一份央廚表）：跳過 → 特休 16', annual(P_NEW, W4o, '2026-11', 'HQ', 'Z01')[0], 16);
// 4p payIsMirrorRow_ 要 trim：mirror_src 只有空白＝不是鏡像列（總部自己的列）→ 照算。歷任 HQ＋光復（預設店，本系統表）：不 trim 會把來源當成空字串＝預設店、跳過 → 少算
const W4p = { DB: { master: [FT({ emp_id: 'Z12', name: '子員', hire_date: '2020-03-01' })], run: [{ ym: '2026-08', emp_id: 'Z12', store: 'SSLGF' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-HQ': { leave: [LV('2026-09-15', '子員', '特休假', 8, '   ')] } } };
chk('4p mirror_src 只有空白＝總部自己的列：payIsMirrorRow_ false、特休 8', [run(P_NEW, W4p, `payIsMirrorRow_({ mirror_src: '   ' })`).out, annual(P_NEW, W4p, '2026-11', 'HQ', 'Z12')[0]], [false, 8]);

/* ═══ 5) 外部審查第 1 輪 B1（2026-12-03）：來源表讀成功、但正本沒有被本次計算認領給這位同仁 → 鏡像不能丟 ═══
 * 不變式：只有確認「同一筆用量（假別＋日期＋時數）已由正本計入這位同仁」才跳過鏡像；任何不確定照算鏡像（＝改版前）。 */
console.log('\n══ 5) B1：正本認領不到（同人不同名等）→ 鏡像照算，數字回到基準 ══');
// 5a 特休（報告重現 1）：W1d 複製；央廚正本用來源帳號的另一個姓名（同一個人），總部鏡像與主檔仍是「甲員」
const W5a = JSON.parse(JSON.stringify(W1d));
W5a.SHEETS['S-CF'].leave = W5a.SHEETS['S-CF'].leave.map((l) => Object.assign({}, l, { '姓名': '甲員（央廚帳號）' }));
// 手算：主檔「甲員」只認得到總部鏡像兩筆 16H（央廚正本姓名不同，引擎本來就不認）→ 已用 16、剩 120−16＝104；11 月結算 104H × 125 ＝ 13000（同基準）
chk('5a 特休 同人不同名：10 月剩餘 基準 104／這一版 104', [annual(P_OLD, W5a, '2026-10', 'HQ', 'Z01')[1], annual(P_NEW, W5a, '2026-10', 'HQ', 'Z01')[1]], [104, 104]);
chk('5a 特休 同人不同名：11 月折算 基準 104H／13000、這一版 104H／13000',
  [calc(P_OLD, W5a, '2026-11', 'HQ', 'Z01').filter((i) => i[0] === 'annual_payout'), calc(P_NEW, W5a, '2026-11', 'HQ', 'Z01').filter((i) => i[0] === 'annual_payout')],
  [[['annual_payout', 104, 13000]], [['annual_payout', 104, 13000]]]);
// 5b 病假（報告重現 2）：W1e 複製；央廚正本與總部鏡像各補 10 月兩筆 8H（月前有效 30 天），央廚正本改用另一個姓名
const W5b = JSON.parse(JSON.stringify(W1e));
const add5b = [LV('2026-10-06', '乙員', '病假', 8), LV('2026-10-07', '乙員', '病假', 8)];
W5b.SHEETS['S-CF'].leave = W5b.SHEETS['S-CF'].leave.concat(add5b).map((l) => Object.assign({}, l, { '姓名': '乙員（央廚帳號）' }));
W5b.SHEETS['S-HQ'].leave = MIR(sickRows.concat(add5b), 'CF').concat([LV('2026-11-03', '乙員', '病假', 8), LV('2026-11-04', '乙員', '病假', 8)]);
// 手算：主檔「乙員」只認得到總部鏡像 30 筆 × 8H ＝ 30 天 → 11 月 16H 全落上限外：16H × 125 ＝ 2000 扣款（同基準）
chk('5b 病假 同人不同名：月前已用 基準 30／這一版 30', [before(P_OLD, W5b, '2026-11', 'HQ', 'Z02', 'sick').used_before_days, before(P_NEW, W5b, '2026-11', 'HQ', 'Z02', 'sick').used_before_days], [30, 30]);
chk('5b 病假 同人不同名：扣款 基準 2000／這一版 2000', [sumAmt(sk(calc(P_OLD, W5b, '2026-11', 'HQ', 'Z02'))), sumAmt(sk(calc(P_NEW, W5b, '2026-11', 'HQ', 'Z02')))], [2000, 2000]);

/* ═══ 6) B1 修正的邊界（2026-12-03）：每項列 這一版／基準 afb860c／第 1 版 8ec2e7a ═══ */
console.log('\n══ 6) 邊界：缺欄、空分頁、不同假別、不同時數、同日多筆、同名不同人、讀取失敗、月中週年、讀取次數 ══');
const tri = (f) => [f(P_NEW), f(P_OLD), f(P_PR1)];
const hqCf = (rowsCF, rowsHQ, extra) => Object.assign({ DB: { master: [FT({ emp_id: 'Z01', name: '甲員', hire_date: '2020-03-01' })], run: [{ ym: '2026-10', emp_id: 'Z01', store: 'CF' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-CF': { leave: rowsCF }, 'S-HQ': { leave: rowsHQ } } }, extra || {});
const A16 = [LV('2026-09-10', '甲員', '特休假', 8), LV('2026-09-11', '甲員', '特休假', 8)];
// 6a 來源 leave 分頁存在但是空的（讀取成功）→ 正本認不到 → 鏡像照算 16（基準 16；第 1 版 0）
const W6a = hqCf([], MIR(A16, 'CF'));
chk('6a 來源分頁空：特休 16／16／0', tri((P) => annual(P, W6a, '2026-11', 'HQ', 'Z01')[0]), [16, 16, 0]);
// 6b 正本缺姓名／缺假別／缺日期（各一筆）→ 那一筆正本引擎不認 → 對應的鏡像照算；另一筆完整的正本照常抵掉鏡像
const W6b1 = hqCf([LV('2026-09-10', '', '特休假', 8), LV('2026-09-11', '甲員', '特休假', 8)], MIR(A16, 'CF'));
const W6b2 = hqCf([LV('2026-09-10', '甲員', '', 8), LV('2026-09-11', '甲員', '特休假', 8)], MIR(A16, 'CF'));
const W6b3 = hqCf([LV('', '甲員', '特休假', 8), LV('2026-09-11', '甲員', '特休假', 8)], MIR(A16, 'CF'));
// 手算：完整那筆正本 8＋（抵掉一列鏡像）＋認不到那筆的鏡像 8 ＝ 16；基準＝可認的正本 8＋鏡像 16＝24；第 1 版＝只剩完整正本 8
chk('6b 正本缺姓名／缺假別／缺日期：特休各 16（基準 24、第 1 版 8）',
  [W6b1, W6b2, W6b3].map((W) => tri((P) => annual(P, W, '2026-11', 'HQ', 'Z01')[0])), [[16, 24, 8], [16, 24, 8], [16, 24, 8]]);
// 6b' 鏡像自己缺日期：兩版都不算那一列（0 → 0）；正本那筆照算
const W6b4 = hqCf([LV('2026-09-10', '甲員', '特休假', 8)], [LV('', '甲員', '特休假', 8, 'CF')]);
chk("6b' 鏡像缺日期：特休 8／8／8（鏡像本來就不算）", tri((P) => annual(P, W6b4, '2026-11', 'HQ', 'Z01')[0]), [8, 8, 8]);
// 6c 正本同日不同假別：央廚 9/10 病假 8H、總部鏡像 9/10 特休 8H（不同筆）→ 特休鏡像照算 8、病假正本 1 天
const W6c = hqCf([LV('2026-09-10', '甲員', '病假', 8)], [LV('2026-09-10', '甲員', '特休假', 8, 'CF')]);
chk('6c 同日不同假別：特休 8／8／0；病假 1／1／1',
  [tri((P) => annual(P, W6c, '2026-11', 'HQ', 'Z01')[0]), tri((P) => before(P, W6c, '2026-11', 'HQ', 'Z01', 'sick').used_before_days)], [[8, 8, 0], [1, 1, 1]]);
// 6d 正本時數與鏡像不同：央廚 9/10 特休 4H、鏡像 9/10 特休 8H → 認不到同一筆 → 兩筆都算 12（基準 12；第 1 版 4）
const W6d = hqCf([LV('2026-09-10', '甲員', '特休假', 4)], [LV('2026-09-10', '甲員', '特休假', 8, 'CF')]);
chk('6d 正本時數不同：特休 12／12／4', tri((P) => annual(P, W6d, '2026-11', 'HQ', 'Z01')[0]), [12, 12, 4]);
// 6e 同日多筆：正本兩段 4H＋4H、鏡像兩段 → 逐筆抵掉 8（基準 16）；正本只有一段 4H、鏡像兩段 → 抵一段、另一段照算 8（基準 12；第 1 版 4）
const W6e1 = hqCf([LV('2026-09-10', '甲員', '特休假', 4), LV('2026-09-10', '甲員', '特休假', 4)], MIR([LV('2026-09-10', '甲員', '特休假', 4), LV('2026-09-10', '甲員', '特休假', 4)], 'CF'));
const W6e2 = hqCf([LV('2026-09-10', '甲員', '特休假', 4)], MIR([LV('2026-09-10', '甲員', '特休假', 4), LV('2026-09-10', '甲員', '特休假', 4)], 'CF'));
chk('6e 同日多筆：兩段對兩段 8／16／8；一段對兩段 8／12／4', [tri((P) => annual(P, W6e1, '2026-11', 'HQ', 'Z01')[0]), tri((P) => annual(P, W6e2, '2026-11', 'HQ', 'Z01')[0])], [[8, 16, 8], [8, 12, 4]]);
// 6f 同名不同人：總部主檔兩位同名「寅員」（Y1 到職 2019-01-01、2026-05-31 離職；Y2 2026-06-01 到職），央廚正本 3/2（Y1 的）、9/10（Y2 的）病假各 8H，總部各有鏡像
//    payLeaveDateMine_ 用到職／離職日分人（引擎原本的認法）→ 各 1 天（基準各 2 天）；正本認領跟計算用同一套，所以不會把 Y1 的正本拿去抵 Y2 的鏡像
const W6f = { DB: { master: [FT({ emp_id: 'Y1', name: '寅員', hire_date: '2019-01-01', leave_date: '2026-05-31', active: 'false' }), FT({ emp_id: 'Y2', name: '寅員', hire_date: '2026-06-01' })],
                    run: [{ ym: '2026-04', emp_id: 'Y1', store: 'CF' }, { ym: '2026-10', emp_id: 'Y2', store: 'CF' }], input: [], item: [], store: STORES },
  SHEETS: { 'S-CF': { leave: [LV('2026-03-02', '寅員', '病假', 8), LV('2026-09-10', '寅員', '病假', 8)] }, 'S-HQ': { leave: MIR([LV('2026-03-02', '寅員', '病假', 8), LV('2026-09-10', '寅員', '病假', 8)], 'CF') } } };
chk('6f 同名不同人：Y1 病假 1／2／1、Y2 病假 1／2／1',
  [tri((P) => before(P, W6f, '2026-11', 'HQ', 'Y1', 'sick').used_before_days), tri((P) => before(P, W6f, '2026-11', 'HQ', 'Y2', 'sick').used_before_days)], [[1, 2, 1], [1, 2, 1]]);
// 6g 來源讀取失敗＋同人不同名（B1 情境再疊讀取丟錯）→ 鏡像照算 16
const W6g = JSON.parse(JSON.stringify(W5a)); W6g.THROW = ['CF'];
chk('6g 來源丟錯：特休 used 16／16／16', tri((P) => annual(P, W6g, '2026-10', 'HQ', 'Z01')[0]), [16, 16, 16]);
// 6h 月中週年（報告 Q1）：到職 2020-11-15 → 舊年度 2025-11-15～2026-11-15（120H）、新年度從 11/15（120H）；11 月手動工時特休 8H；
//    逐日紀錄只有總部鏡像 11/05（舊年度），央廚正本用另一個姓名（認不到）。基準：鏡像日期把手動 8H 分到舊年度 → 結算 120−8＝112、新年度剩 120
const W6h = { DB: { master: [FT({ emp_id: 'Z13', name: '丑員', hire_date: '2020-11-15' })], run: [{ ym: '2026-10', emp_id: 'Z13', store: 'CF' }],
                    input: [{ ym: '2026-11', emp_id: 'Z13', store: 'HQ', annual_h: 8 }], item: [], store: STORES },
  SHEETS: { 'S-CF': { leave: [LV('2026-11-05', '丑員（央廚帳號）', '特休假', 8)] }, 'S-HQ': { leave: [LV('2026-11-05', '丑員', '特休假', 8, 'CF')] } } };
chk('6h 月中週年、唯一逐日日期是鏡像：[已用, 剩, 結算] 這一版＝基準 [0,120,112]；第 1 版 [8,112,120]',
  tri((P) => annual(P, W6h, '2026-11', 'HQ', 'Z13')), [[0, 120, 112], [0, 120, 112], [8, 112, 120]]);
// 6h' 同一情境但央廚正本同名（認得到）：鏡像抵掉，正本日期照樣把手動 8H 分到舊年度 → 三版都 [0,120,112]
const W6h2 = JSON.parse(JSON.stringify(W6h)); W6h2.SHEETS['S-CF'].leave[0]['姓名'] = '丑員';
chk("6h' 月中週年、正本認得到：三版都 [0,120,112]", tri((P) => annual(P, W6h2, '2026-11', 'HQ', 'Z13')), [[0, 120, 112], [0, 120, 112], [0, 120, 112]]);
// 6i 婚假迴圈也走同一關卡：央廚正本另一個姓名 → 婚假鏡像照算 2 天（基準 2；第 1 版 0）
const W6i = JSON.parse(JSON.stringify(W2e)); W6i.SHEETS['S-CF'].leave = W6i.SHEETS['S-CF'].leave.map((l) => Object.assign({}, l, { '姓名': '己員（央廚帳號）' }));
chk('6i 婚假 同人不同名：2／2／0 天', tri((P) => (before(P, W6i, '2026-11', 'HQ', 'Z06', 'marriage') || {}).used_before_days), [2, 2, 0]);
// 6j 同月手動作主（payLeaveUsedBefore 的 dedup）：計薪店 CF 本人、央廚 9 月有手動工時病假 8H → 央廚正本那列不算（手動作主），總部鏡像不是本店列照算
//    → 正本沒被計入＝不能拿來抵鏡像 → 結果＝手動 1 天＋鏡像 1 天＝2（基準 2；第 1 版 1）。claim 含 dedup 條件，跟累加用同一套
const W6j = { DB: { master: [FT({ emp_id: 'Z14', name: '卯員', hire_date: '2020-03-01', store: 'CF' })], run: [{ ym: '2026-10', emp_id: 'Z14', store: 'HQ' }],
                    input: [{ ym: '2026-09', emp_id: 'Z14', store: 'CF', sick_h: 8 }], item: [], store: STORES },
  SHEETS: { 'S-CF': { leave: [LV('2026-09-10', '卯員', '病假', 8)] }, 'S-HQ': { leave: [LV('2026-09-10', '卯員', '病假', 8, 'CF')] } } };
chk('6j 同月手動作主：病假 2／2／1', tri((P) => before(P, W6j, '2026-11', 'CF', 'Z14', 'sick').used_before_days), [2, 2, 1]);
// 6k 讀取次數：有鏡像的人，這一版的讀取次數與各家次數跟基準相同（關卡只用快取裡的列，不多讀）；沒有鏡像的人由第 3 段（隨機、逐筆順序相同）守
const rc = (P, W, f) => run(P, W, f).log;
const RC = [['W1 特休', W1, `payAnnualInfo('2026-11','HQ')`], ['W5a 特休', W5a, `payAnnualInfo('2026-10','HQ')`], ['W5b 上限', W5b, UB('2026-11', 'HQ')], ['W6e2 特休', W6e2, `payAnnualInfo('2026-11','HQ')`], ['W2e 上限＋婚假', W2e, UB('2026-11', 'HQ')]];
const rcRes = RC.map(([n, W, f]) => { const a = rc(P_NEW, W, f), o = rc(P_OLD, W, f), p1 = rc(P_PR1, W, f); return [n, a.length, o.length, p1.length, JSON.stringify(srt(a)) === JSON.stringify(srt(o))]; });
console.log('   讀取次數（這一版／基準／第 1 版）：' + rcRes.map((x) => x[0] + ' ' + x[1] + '／' + x[2] + '／' + x[3]).join('；'));
chk('6k 有鏡像的人：讀取次數與各家次數跟基準相同（5 個情境）', rcRes.map((x) => x[1] === x[2] && x[4]), [true, true, true, true, true]);

/* ═══ 7) 驗收第 2 輪（2026-12-03）：正本清單以「實際那一份表」為單位——mirror_src 寫法不同但指同一份表，共用清單，一筆正本只抵一列鏡像 ═══
 * 每項列 這一版／基準 afb860c。隨機對照（含這幾類混在一起）在 tests/annual-sick-mirror-fuzz.test.js。 */
console.log('\n══ 7) 同一份表共用正本清單：別名、大小寫空白、抄到兩份表、自己抄自己、歷任多代號合併、生理假 ══');
const ST7 = STORES.concat([{ code: 'CF2', name: '央廚別名', clock_ss_id: 'S-CF' }, { code: 'CF3', name: '央廚別名三', clock_ss_id: 'S-CF' }]);
const W7 = (cf, hq, o) => { const w = { DB: { master: [FT({ emp_id: 'Z15', name: '辰員', hire_date: '2020-03-01' })], run: [{ ym: '2026-10', emp_id: 'Z15', store: 'CF' }], input: [], item: [], store: ST7 },
  SHEETS: { 'S-CF': { leave: cf }, 'S-HQ': { leave: hq } } }; if (o) o(w); return w; };
const O7 = [LV('2026-09-10', '辰員', '特休假', 8)];
const mir7 = (srcs, d, t, h) => srcs.map((x) => LV(d || '2026-09-10', '辰員', t || '特休假', h || 8, x));
const two = (W, f) => [f(P_NEW, W), f(P_OLD, W)];
const usedA = (P, W) => annual(P, W, '2026-11', 'HQ', 'Z15')[0];
// 7a 別名：CF、CF2（同一份央廚表）各一列鏡像、1 筆正本 → 只抵 1 列：8＋8＝16（基準 24；7a9212e 是 8）；三個別名 CF／CF2／CF3 → 8＋16＝24（基準 32）
chk('7a 別名 CF＋CF2：16／24；CF＋CF2＋CF3：24／32', [two(W7(O7, mir7(['CF', 'CF2'])), usedA), two(W7(O7, mir7(['CF', 'CF2', 'CF3'])), usedA)], [[16, 24], [24, 32]]);
// 7b 大小寫與空白：'CF'、' cf '、'Cf' 三列鏡像、1 筆正本 → 只抵 1 列：8＋16＝24（基準 32）
chk('7b mirror_src 大小寫／空白（CF、 cf 、Cf）：24／32', two(W7(O7, mir7(['CF', ' cf ', 'Cf'])), usedA), [24, 32]);
// 7c 同一筆被抄到兩份不同的表（總部表、墨光表各一列，歷任含 MZTGF）→ 只抵 1 列：16（基準 24）
const W7c = W7(O7, mir7(['CF']), (w) => { w.DB.run.push({ ym: '2026-08', emp_id: 'Z15', store: 'MZTGF' }); w.SHEETS['S-MZTGF'] = { leave: mir7([' cf ']) }; });
chk('7c 同一筆抄到總部表與墨光表：16／24', two(W7c, usedA), [16, 24]);
// 7d 自己抄自己：總部表有總部自己的正本 8H，另有兩列鏡像 mirror_src＝HQ、MZTHQ（都是總部表）→ 正本抵 1 列：16（基準 24）；只有一列鏡像（HQ）→ 8（基準 16）
const W7d = W7([], [LV('2026-09-10', '辰員', '特休假', 8)].concat(mir7(['HQ', 'MZTHQ'])), (w) => { w.DB.run = []; });
const W7d1 = W7([], [LV('2026-09-10', '辰員', '特休假', 8)].concat(mir7(['HQ'])), (w) => { w.DB.run = []; });
chk('7d 自己抄自己（HQ＋MZTHQ 兩列）：16／24；只有 HQ 一列：8／16', [two(W7d, usedA), two(W7d1, usedA)], [[16, 24], [8, 16]]);
// 7e 歷任多代號同表被 payHistDedup_ 合併：歷任 CF、CF2、MZTHQ（HQ／MZTHQ 同表、CF／CF2 同表），鏡像寫 CF2 與 CF、1 筆正本 → 16（基準 24）；計薪店掛 MZTHQ 也一樣
const W7e = W7(O7, mir7(['CF2', 'CF']), (w) => { w.DB.run.push({ ym: '2026-08', emp_id: 'Z15', store: 'CF2' }, { ym: '2026-07', emp_id: 'Z15', store: 'MZTHQ' }); });
const W7e2 = JSON.parse(JSON.stringify(W7e)); W7e2.DB.master[0].store = 'MZTHQ';
chk('7e 歷任 CF／CF2／MZTHQ 合併後：計薪 HQ 16／24、計薪 MZTHQ 16／24',
  [two(W7e, usedA), [annual(P_NEW, W7e2, '2026-11', 'MZTHQ', 'Z15')[0], annual(P_OLD, W7e2, '2026-11', 'MZTHQ', 'Z15')[0]]], [[16, 24], [16, 24]]);
// 7f 年度上限與婚假也共用同一份表的清單：病假 1 筆正本、鏡像 CF＋CF2 → 2 天（基準 3）；婚假（W2e 型：結婚日 10/20）1 筆正本、鏡像 CF＋CF2 → 2 天（基準 3）
const W7f = W7([LV('2026-04-01', '辰員', '病假', 8)], mir7(['CF', 'CF2'], '2026-04-01', '病假'));
const W7f2 = W7([LV('2026-10-22', '辰員', '婚假', 8)], mir7(['CF', 'CF2'], '2026-10-22', '婚假'), (w) => { w.DB.leave_event = [{ store: 'HQ', emp_id: 'Z15', code: 'marriage', event_date: '2026-10-20', updated_at: '2026-10-01' }]; });
chk('7f 病假別名：2／3 天；婚假別名：2／3 天',
  [two(W7f, (P, W) => before(P, W, '2026-11', 'HQ', 'Z15', 'sick').used_before_days), two(W7f2, (P, W) => before(P, W, '2026-11', 'HQ', 'Z15', 'marriage').used_before_days)], [[2, 3], [2, 3]]);
// 7g 生理假（一天算一次）經過關卡：同一天正本＋別名兩列鏡像 → 兩版都 1；正本 10/08、鏡像 10/08（CF）＋10/09（CF2，沒有正本）→ 兩版都 2（10/09 那列照算）
const W7g = W7([LV('2026-10-08', '辰員', '生理假', 8)], mir7(['CF', 'CF2'], '2026-10-08', '生理假'));
const W7g2 = W7([LV('2026-10-08', '辰員', '生理假', 8)], [LV('2026-10-08', '辰員', '生理假', 8, 'CF'), LV('2026-10-09', '辰員', '生理假', 8, 'CF2')]);
chk('7g 生理假：同一天別名兩列 1／1；另一天沒有正本 2／2',
  [two(W7g, (P, W) => before(P, W, '2026-11', 'HQ', 'Z15', 'menstrual').used_before_days), two(W7g2, (P, W) => before(P, W, '2026-11', 'HQ', 'Z15', 'menstrual').used_before_days)], [[1, 1], [2, 2]]);

/* ═══ 3) 沒有鏡像列：隨機對照兩版逐位元組相同 ═══ */
console.log('\n══ 3) 沒有鏡像列（含三個總部代號共用總部表）：隨機對照基準逐位元組相同 ══');
const N = Number(process.env.ANNUAL_MIRROR_N || 600);
let seed = Number(process.env.ANNUAL_MIRROR_SEED || 20261130);
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const UNIQ = [{ code: 'SSLGF', name: '光復', clock_ss_id: '' }, { code: 'CF', name: '央廚', clock_ss_id: 'S-CF' },
              { code: 'HQ', name: '總部', clock_ss_id: 'S-HQ' }, { code: 'MZTGF', name: '墨光', clock_ss_id: 'S-MZTGF' },
              { code: 'MZTJS', name: '墨金', clock_ss_id: 'S-MZTJS' }, { code: 'NOCLK', name: '沒接打卡', clock_ss_id: '' },
              { code: 'MZTHQ', name: '墨品辦', clock_ss_id: 'S-HQ' }, { code: 'SSLHQ', name: '小品辦', clock_ss_id: 'S-HQ' }];
const TYPES = ['特休假', '特休假', '病假', '病假', '事假', '生理假', '家庭照顧假', '婚假', '住院傷病假', '補休', '出差', '喪假（父母・配偶）'];
const YMS = ['2026-09', '2026-10', '2026-11', '2026-12'];
function genWorld(n, opt) {
  const W = { DB: { master: [], run: [], input: [], item: [], store: UNIQ, leave_event: [], holiday: YMS.map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' })) }, SHEETS: {} };
  UNIQ.forEach((s) => { if (s.code !== 'NOCLK') W.SHEETS[s.clock_ss_id || 'LOCAL'] = W.SHEETS[s.clock_ss_id || 'LOCAL'] || { leave: [], requests: [] }; });
  for (let i = 0; i < n; i++) {
    const id = 'R' + i, name = '員' + i, home = pick(UNIQ).code;
    const hy = 2015 + Math.floor(rnd() * 11), hm = 1 + Math.floor(rnd() * 12), hd = pick([1, 1, 10, 15, 16, 28]);
    W.DB.master.push(FT({ emp_id: id, name: rnd() < 0.05 ? ' ' + name + ' ' : name, store: home, hire_date: rnd() < 0.05 ? '' : hy + '-' + String(hm).padStart(2, '0') + '-' + String(hd).padStart(2, '0'),
      is_full_time: rnd() < 0.85 ? 'true' : 'false', active: rnd() < 0.95 ? 'true' : 'false', labor_ins: rnd() < 0.5 ? 1000 : 0,
      leave_date: rnd() < 0.05 ? '2026-11-' + pick(['05', '20', '30']) : '' }));
    const others = rnd() < 0.35 ? [pick(UNIQ).code] : [];
    others.forEach((c) => W.DB[rnd() < 0.5 ? 'run' : 'input'].push({ ym: '2026-0' + pick([3, 6, 8]), emp_id: id, store: c, annual_h: rnd() < 0.2 ? pick([4, 8, 16]) : '', sick_h: rnd() < 0.2 ? pick([4, 8]) : '' }));
    if (rnd() < 0.15) W.DB.input.push({ ym: pick(['2026-02', '2026-05', '2026-09', '2026-10']), emp_id: id, store: home, annual_h: pick([0, 8, 16, '']), sick_h: pick([0, 8, '']), personal_h: pick([0, 4, '']), menstrual_h: pick([0, 8, '']) });
    if (rnd() < 0.05) W.DB.leave_event.push({ store: home, emp_id: id, code: 'marriage', event_date: '2026-' + pick(['06', '09', '10']) + '-15', updated_at: '2026-01-01' });
    const homeRow = UNIQ.find((s) => s.code === home);
    if (home !== 'NOCLK') W.SHEETS[homeRow.clock_ss_id || 'LOCAL'].roster = (W.SHEETS[homeRow.clock_ss_id || 'LOCAL'].roster || []).concat([{ emp_id: id, name, active: 'true' }]);   // 讓試算的打卡歸集（payCollect）也讀得到本店 leave
    const sts = [home].concat(others), k = Math.floor(rnd() * 12);
    for (let j = 0; j < k; j++) {
      const st = pick(sts), row = UNIQ.find((s) => s.code === st);
      if (st === 'NOCLK') continue;
      const sh = W.SHEETS[row.clock_ss_id || 'LOCAL'];
      const d = '2026-' + String(1 + Math.floor(rnd() * 12)).padStart(2, '0') + '-' + String(1 + Math.floor(rnd() * 28)).padStart(2, '0');
      const t = pick(TYPES), h = pick([1, 2, 4, 4.5, 8, 8, 0, '']);
      sh.leave.push(LV(d, rnd() < 0.1 ? name + ' ' : name, t, h));
      if (opt && opt.mirror && rnd() < 0.5) W.SHEETS['S-HQ'].leave.push(LV(d, name, t, h || 8, 'CF'));
    }
  }
  return W;
}
const allOut = `(function(){ var out = [];
  ['SSLGF','CF','HQ','MZTGF','MZTJS','NOCLK','MZTHQ','SSLHQ'].forEach(function(st){
    ${JSON.stringify(YMS)}.forEach(function(ym){
      PAY_CLOCK_CACHE = {};
      out.push([st, ym, payAnnualInfo(ym, st), ${UB('ym', 'st').replace(/"ym"/g, 'ym').replace(/"st"/g, 'st')}]);
    });
  });
  return out; })()`;
const W9 = genWorld(N);
const o9 = run(P_OLD, W9, allOut), n9 = run(P_NEW, W9, allOut);
chk(N + ' 位 × 8 個單位 × 4 個月（payAnnualInfo、payLeaveUsedBefore）兩版逐位元組相同', JSON.stringify(n9.out) === JSON.stringify(o9.out), true);
chk('讀打卡表的順序逐筆相同（' + o9.log.length + ' 次）', JSON.stringify(n9.log) === JSON.stringify(o9.log), true);
let nzA = 0, nzS = 0;
o9.out.forEach((x) => { Object.keys(x[2]).forEach((k) => { if (x[2][k] && x[2][k].used_h > 0) nzA++; }); Object.keys(x[3]).forEach((k) => { if (x[3][k].sick && x[3][k].sick.used_before_days > 0) nzS++; }); });
chk('樣本有意義：特休已用 > 0 的列 > 200、病假本月之前已用 > 0 的列 > 200', [nzA > 200, nzS > 200], [true, true]);
// 試算整條（handlePayrollCalc dry_run，payCalcOne 的輸入輸出全部）：8 單位 × 11、12 月
const calcAll = `(function(){ var out = [];
  ['SSLGF','CF','HQ','MZTGF','MZTJS','NOCLK','MZTHQ','SSLHQ'].forEach(function(st){ ['2026-11','2026-12'].forEach(function(ym){
    PAY_CLOCK_CACHE = {}; var r = handlePayrollCalc({ admin_key: 'ADM', ym: ym, store: st, dry_run: true, inputs: {} });
    out.push([st, ym, r]); }); });
  return out; })()`;
const o9c = run(P_OLD, W9, calcAll).out, n9c = run(P_NEW, W9, calcAll).out;
chk('handlePayrollCalc 試算 8 單位 × 2 個月：兩版逐位元組相同', JSON.stringify(n9c) === JSON.stringify(o9c), true);
const okRuns = o9c.filter((x) => x[2] && x[2].ok && (x[2].results || []).length).length;
const payoutN = o9c.reduce((a, x) => a + ((x[2] && x[2].results) || []).filter((r) => [].concat(r.earn || []).some((i) => i.item_key === 'annual_payout')).length, 0);
chk('試算樣本有意義：成功且有人的單位月份 ≥ 12、有特休折算的人 > 0', [okRuns >= 12, payoutN > 0], [true, true]);
// 對照組：加上鏡像列，比對要抓得到差異，而且只會變少（特休 used 變少、病假 used_before 變少）
const W10 = genWorld(300, { mirror: true });
W10.DB.master.forEach((m, i) => { if (i % 3 === 0) { m.store = 'HQ'; W10.DB.run.push({ ym: '2026-10', emp_id: m.emp_id, store: 'CF' }); } });
const o10 = run(P_OLD, W10, allOut).out, n10 = run(P_NEW, W10, allOut).out;
let dA = 0, dS = 0, up = 0;
o10.forEach((x, i) => {
  const y = n10[i];
  Object.keys(x[2]).forEach((k) => { const a = x[2][k], b = y[2][k]; if (a && b && a.used_h !== b.used_h) { dA++; if (b.used_h > a.used_h) up++; } });
  Object.keys(x[3]).forEach((k) => Object.keys(x[3][k]).forEach((c) => { const a = x[3][k][c].used_before_days, b = y[3][k][c].used_before_days; if (a !== b) { dS++; if (b > a) up++; } }));
});
chk('對照組（加上鏡像列）：特休、上限都抓得到差異，而且沒有一筆變多', [dA > 0, dS > 0, up], [true, true, 0]);

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
