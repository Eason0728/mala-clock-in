// node tests/dup-empid-gate.test.js —— 同一家店同一個員工編號給了另一個人：薪資端擋（2027-01-02，包 1）
// 整份 Code＋Payroll＋Requests＋LineHub 載進 vm（helpers/payroll-vm），資料層是記憶體假表。全部假姓名、假編號、假金額。
// 對照用：DUP_GS=<別版 Payroll.gs> node tests/dup-empid-gate.test.js（拿改動前的版本跑要紅，證明測得到）。
//
// 規則白話版（主管 2026-12-25「同一家店換人一律給新工號」；2027-01-02 四題都選甲）：
//   R1 換人沿用舊工號：存檔擋下、主檔一格不動，請給新工號。
//   R2 員工設定改姓名：只有姓名變 → 先問「同一個人嗎」，帶後端給的指紋重送才存、留操作紀錄；
//      姓名和到職日一起改、或那位已離職（有離職日或已停用）、或把姓名清空 → 擋。全形半形、空白不算不同。
//   R3 主檔沒有的編號（或那一列沒有姓名）：看這個編號在這家店留下的東西是誰的（payEmpHist_）——
//      薪資紀錄、假別登記、打卡名冊、打卡核定，任何一類有別人 → 擋（本人在同一類或別類也有紀錄，不能抵銷）；
//      只有工時、手動明細、獎金、匯款帳戶，查不到是誰 → 問（工時、明細、獎金的那個月有本人的薪資列＝是他的，不問）；
//      打卡對照掛在別的同仁工號（B12）→ 自動同步知道這位的同仁工號，不同就擋、相同照帶；存主檔、名冊建立不知道，有別家店支援帳號（時數會帶進來）才問。
//      存主檔、從打卡名冊建立、自動同步、整批夾帶別家店都一樣，而且在寫鎖內、用鎖內重讀的資料判斷。既有的列（姓名沒變）不查。
//   R4 同一個月名單真的有兩列同編號（或有人編號空白）：整家店不試算、不能鎖、每日重算列失敗、損益估算回 NO_DATA；薪資列與明細一格不動。
//   R5 自動同步、重新啟用：主檔那一列是另一個人 → 什麼都不動、列待確認／不給按鈕。
//
// 手算對照（舊人 2/10 離職、新人 2/15 到職，同店同編號 X；時薪 200、正職底薪 39,000）：
//   K1 出勤：舊 5 天×8H×200＝8,000；新 6 天×6H×200＝7,200（改動前兩人都 76H＝15,200）→ 不試算；給新工號後 8,000／7,200
//   K2 手動明細 500 一筆，重算 4 次仍 1 列、500（改動前 16 列、8,000）→ 不試算；給新工號後 1 列、500
//   K3 特休折算：39,000÷240＝162.5；7 天×8H＝56H×162.5＝9,100；新人未滿六個月＝0 → 不試算；給新工號後 9,100／0
//   K4 隔月舊人還勾在職：160H×210＝33,600 是多發的 → 不試算；舊人停用後只剩新人 160H×200＝32,000
//   K5 病假：39,000÷240 四捨五入 163、半薪 81.5 → 48H×81.5＝3,912；接到舊人 200H 會變 40×81.5＋8×163＝4,564 → 新工號 3,912，沿用舊工號存不進去
//   K6 補休：現職 5−2＝3H、舊人 1−0＝1H → 各用各的編號時各看各的（同編號兩列時看到對方的＝包 2）
//   K7 LINE 特休：現職滿六個月 3 天＝24H、舊人滿兩年 10 天＝80H → 各用各的編號時各看各的（快取那條＝包 2）
//   K8 新工號整條走完：8,000＋（7,200＋手動 500）＝15,700，鎖得進去
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = require('./helpers/payroll-vm');
const LINE = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'LineHub.gs'), 'utf8');
const SRC = process.env.DUP_GS ? fs.readFileSync(process.env.DUP_GS, 'utf8') : undefined;
const J = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const ST = 'SSLGF', EX = '舊人', NEW = '新人';
let pass = 0; const bad = [];
function eq(got, want, label) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + label); } else { bad.push(label); console.log('✗ ' + label + '｜實際 ' + g + '｜規則要 ' + w); }
}
/** 一節一節跑：改動前的版本丟例外也照樣往下，最後一起報紅 */
function sec(name, fn) { console.log('\n── ' + name); try { fn(); } catch (e) { bad.push(name + '（丟例外）'); console.log('✗ ' + name + ' 丟例外：' + e.message); } }

function env(master, ym, o) {
  o = o || {};
  const holiday = [];
  for (let i = 0; i < 40; i++) holiday.push({ ym: (2025 + Math.floor(i / 12)) + '-' + String(i % 12 + 1).padStart(2, '0'), red_days: 9, note: '', dates: '', store: '' });
  const data = Object.assign({ master: J(master), holiday, config: [], run: [], item: [], input: [], bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [],
    leave_event: [], cost_snapshot: [], hol_emp: [], store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: 'x', emp_prefix: o.prefix || '', active: 'true' }] }, J(o.data || {}));
  data.config = data.config.concat(['pt_attend_plus', 'pt_tenure_plus'].map((k) => ({ key: k, value: 0, note: '', store: '' })));
  const clock = { [ST]: Object.assign({ roster: [], approved: [], events: [], leave: [], requests: [] }, J(o.clock || {})) };
  const today = o.today || '2027-03-05';
  const s = H.load({ data, clock, today, now: today + 'T12:00:00+08:00', payrollSrc: o.src || SRC });
  vm.runInContext(LINE, s, { filename: 'LineHub.gs' });
  s.__C = {};
  vm.runInContext(`CONFIG.ADMIN_KEY='k'; paySchedMissingAll_=function(){return [];}; payLeaveMismatch_=function(){return [];}; payUnapprovedAll_=function(){return [];}; payRedoLock_=function(){return null;};
    checkPnlKey_=function(){return null;}; pnlEstimateSheetsReady_=function(){return true;}; currentYmTaipei=function(){return __TODAY.slice(0,7);};
    CacheService={getScriptCache:function(){return {get:function(k){return k in __C?__C[k]:null;},put:function(k,v){__C[k]=v;},remove:function(k){delete __C[k];}};}};`, s);
  s.post = (fn, b) => J(s.call(fn, Object.assign({ admin_key: 'k', store: ST }, b || {})));
  s.set = (rows, x) => s.post('handlePayrollMasterSet', Object.assign({ master: J(rows) }, x || {}));
  s.sync = (staff) => s.post('handlePayrollMasterSet', { mode: 'autosync', roster: { store: ST, staff } });
  s.snap = () => JSON.stringify([s.__DATA.master, s.__DATA.run, s.__DATA.item]);
  return s;
}
/** 打卡端 Rest.gs 真的那支判斷：(row, now)＝今天還沒上班就要打上班卡時的結果；segs＝今天已經上過的段 */
function restBox() {
  const REST = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Rest.gs'), 'utf8');
  const box = { console, Logger: { log() {} }, Utilities: { formatDate: (d, tz, f) => { const t = new Date(d.getTime() + 8 * 3600000).toISOString(); return f === 'yyyy-MM-dd' ? t.slice(0, 10) : t; } } }; vm.createContext(box); vm.runInContext(REST, box);
  return (row, now, segs) => vm.runInContext('restOtJudge_', box)(row, segs || [], now);
}
const ft = (o) => H.ftEmp(Object.assign({ emp_id: 'X', store: ST, base: 39000, skill_allow: 0, night_allow: 0, attend_cap: 0 }, o));
const pt = (o) => H.ptEmp(Object.assign({ emp_id: 'X', store: ST, wage: 200 }, o));
const ap = (id, name, ym, days, h) => days.map((d) => ({ date: ym + '-' + String(d).padStart(2, '0'), emp_id: id, name, periods: '[]', approved_hours: h, status_text: '正常', manager_name: '主管', entered_at: ym + '-28T10:00:00+08:00' }));
const R = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const manual = (ym, id) => ({ ym, emp_id: id, store: ST, item_type: 'earning', item_key: 'manual_x', item_label: '手動補發', qty: '', rate: '', amount: 500, source: 'manual', memo: '' });
const annual = (c) => c.results.map((r) => [r.name, (r.earn.find((x) => x.item_key === 'annual_payout') || { amount: 0 }).amount]);
const lockAll = (s, ym) => { let f = s.post('handlePayrollFinalize', { ym, lock: true, operator: 'QA' }); if (!f.ok && f.sig) f = s.post('handlePayrollFinalize', { ym, lock: true, operator: 'QA', confirm_health: f.sig, confirm_carry: f.sig }); return f; };
const FEB = '2027-02', MAR = '2027-03';
const exP = (o) => pt(Object.assign({ name: EX, hire_date: '2026-03-01', leave_date: '2027-02-10', active: 'false' }, o));
const nwP = (o) => pt(Object.assign({ name: NEW, hire_date: '2027-02-15' }, o));
const apFeb = (b) => ap('X', EX, FEB, R(1, 5), 8).concat(ap(b, NEW, FEB, R(15, 20), 6));

/* ══ R4：同一個月名單兩列同編號 ══ */
[['舊列在前', (a, b) => [a, b]], ['新列在前', (a, b) => [b, a]]].forEach(([t, mk]) => {
  sec('K1／K2／S1／S3 出勤、獎金、手動明細（' + t + '）', () => {
    const s = env(mk(exP(), nwP()), FEB, { clock: { approved: apFeb('X') }, data: { item: [manual(FEB, 'X')], bonus: [{ ym: FEB, emp_id: 'X', store: ST, bonus_type: 'sales', label: '業績', amount: 1000 }] } });
    const before = s.snap();
    const c = s.post('handlePayrollCalc', { ym: FEB });
    eq([c.ok, c.error, c.cells], [false, 'master_dup_emp', ['X']], '試算擋下、說出編號');
    eq([/舊人/.test(c.message || ''), /新人/.test(c.message || ''), /新工號/.test(c.message || '')], [true, true, true], '訊息有兩位的姓名與「請給新工號」');
    for (let i = 0; i < 3; i++) s.post('handlePayrollCalc', { ym: FEB });
    s.post('handlePayrollMonth', { ym: FEB });
    eq(s.snap() === before, true, '重算 4 次＋開頁 1 次：主檔、薪資列、明細一格不動（手動明細仍 1 列、500）');
    const m = s.post('handlePayrollMonth', { ym: FEB });
    eq([m.ok, !!m.master_dup && m.master_dup.list], [true, [{ emp_id: 'X', names: mk(EX, NEW) }]], '開頁照開、把原因帶到畫面（master_dup）');
    const e = J(s.call('handlePnlLaborEstimate_', { key: 'k', ym: FEB, store: ST }));
    eq([e.ok, e.error], [false, 'NO_DATA'], 'S16 損益估算回 NO_DATA（改動前合計兩份）');
  });
  sec('S2 鎖定（' + t + '）', () => {
    // 改動前留下的草稿：兩列同編號
    const old = (n) => ({ ym: FEB, emp_id: 'X', name: n, is_full_time: 'false', ratio: 1, total_hours: 76, gross: 15200, deduction: 0, net: 15200, status: 'draft', run_at: 'x', store: ST, ot_info: '', as_of: '' });
    const s = env(mk(exP(), nwP()), FEB, { clock: { approved: apFeb('X') }, data: { run: mk(old(EX), old(NEW)) } });
    const before = s.snap();
    const f = lockAll(s, FEB);
    eq([f.ok, f.error, f.cells], [false, 'master_dup_emp', ['X']], '鎖定擋下、直接說是編號重複');
    eq([s.snap() === before, s.__DATA.audit.length], [true, 0], '薪資列仍是草稿、沒有寫鎖定紀錄');
    // 名單已改好、草稿還是兩列 → 請重算（畫面照 stale_run 自動重算）
    s.__DATA.master = [J(nwP())];
    const f2 = lockAll(s, FEB);
    eq([f2.ok, f2.error], [false, 'stale_run'], '名單改好、草稿還是舊的兩列 → 要先重新計算');
    // 已鎖定的月份：再送鎖定照舊回 ok；解鎖不擋
    const s2 = env(mk(exP(), nwP()), FEB, { data: { run: [Object.assign(old(NEW), { status: 'final' })] } });
    eq([s2.post('handlePayrollFinalize', { ym: FEB, lock: true }).already, s2.post('handlePayrollFinalize', { ym: FEB, lock: false, reason: '改編號' }).ok], [true, true], '已鎖定的月份：重送鎖定回 already、解鎖不擋');
    eq(!!s2.post('handlePayrollMonth', { ym: '2027-01' }).master_dup, true, '還沒鎖的月份開頁有帶原因');
  });
  sec('S2 鎖定：草稿是改動前只有一個人時算的、名單後來變成兩列（' + t + '）', () => {
    [['2027-02', '2027-03-05'], ['2026-11', '2026-12-05'], ['2026-09', '2026-10-05']].forEach(([ym, today]) => {   // 三段月份走不同的檢查
      const ex = exP({ active: 'true', leave_date: '' }), nw = nwP({ hire_date: '2026-03-01' });
      const s = env([ex], ym, { today, clock: { approved: ap('X', EX, ym, R(1, 5), 8) } });
      eq(s.post('handlePayrollCalc', { ym }).ok, true, ym + ' 先有一份正常的草稿');
      s.__DATA.master = J(mk(ex, nw));
      const b = s.snap(), f = lockAll(s, ym);
      eq([f.ok, f.error, /舊人/.test(f.message || '') && /新人/.test(f.message || ''), s.snap() === b], [false, 'master_dup_emp', true, true], ym + ' 鎖定擋下、講出兩位、草稿不動');
    });
  });
  sec('K3／S4 特休折算（' + t + '）', () => {
    const ex = ft({ name: EX, hire_date: '2025-02-20', leave_date: '2027-02-10', active: 'false' }), nw = ft({ name: NEW, hire_date: '2027-02-15' });
    const c = env(mk(ex, nw), FEB).post('handlePayrollCalc', { ym: FEB, dry_run: true });
    eq([c.ok, c.error], [false, 'master_dup_emp'], '同編號兩列：不試算（改動前 0／0 或 9,100／9,100）');
    const c2 = env(mk(ex, Object.assign({}, nw, { emp_id: 'X2' })), FEB).post('handlePayrollCalc', { ym: FEB, dry_run: true });
    eq(annual(c2), mk([EX, 9100], [NEW, 0]), '新工號：舊人 9,100、新人 0');
  });
  sec('K4／S5 隔月舊人還勾在職（' + t + '）', () => {
    const ex = exP({ wage: 210, active: 'true' }), w = { today: '2027-04-05', clock: { approved: ap('X', NEW, MAR, R(1, 20), 8) } };
    const c = env(mk(ex, nwP()), MAR, w).post('handlePayrollCalc', { ym: MAR });
    eq([c.ok, c.error], [false, 'master_dup_emp'], '舊人還勾在職：不試算（改動前多發 33,600）');
    const c2 = env(mk(Object.assign({}, ex, { active: 'false' }), nwP()), MAR, w).post('handlePayrollCalc', { ym: MAR });
    eq(c2.ok && c2.results.map((r) => [r.name, r.net]), [[NEW, 32000]], '舊人停用、離職月已過：不擋，只有新人 32,000');
    const a = env(mk(Object.assign({}, ex, { active: 'false' }), nwP()), MAR, w), b = env([nwP()], MAR, w);
    const all = (s) => JSON.stringify([s.post('handlePayrollCalc', { ym: MAR }), lockAll(s, MAR), s.__DATA.run, s.__DATA.item]);
    eq(all(a) === all(b), true, '舊人停用且離職月已過 → 試算、鎖定、薪資列、明細跟只有新人時逐字相同');
  });
});
sec('每日重算：列出那家店失敗，不寫草稿', () => {
  const s = env([exP({ active: 'true', leave_date: '' }), nwP()], MAR, { today: '2027-03-05' });
  vm.runInContext('__NOTE=[]; payInboxNotify_=function(a,b){__NOTE.push(b);}; payAsOfTasks_=function(){return [{k:"2027-03|SSLGF",ym:"2027-03",st:"SSLGF"}];};', s);
  const before = s.snap(), r = J(s.call('payAsOfRun_', false));
  eq([r.done, r.fails.length, /重複|同一個員工編號/.test(r.fails[0] || ''), s.snap() === before], [[], 1, true, true], '失敗名單有這家店、說是編號重複、一格不寫');
  eq(J(s.__NOTE).length, 1, '通知匣有一則');
  eq(/該店加班時數暫用上次成功的數字/.test(J(s.__NOTE)[0] || ''), true, '通知有說加班時數暫用上次成功的數字');
});

/* ══ 加班月表 ot_month（打卡端 Rest.gs 靠它擋加班上限）：試算失敗的店沿用舊列 ══ */
sec('加班月表：A 店兩列同編號算不出來 → A 店的人沿用舊值、B 店的人是新值', () => {
  const B = 'CF', P1 = '測試甲', P2 = '測試乙', BOTH = '測試丙';
  const row = (store, id, name) => pt({ emp_id: id, name, store, hire_date: '2026-03-01' });
  const days = (id, name, to, h) => ap(id, name, MAR, R(1, to), h);
  const master = [row(ST, 'X', P1), row(B, 'Y', P2), row(ST, 'Z', BOTH), row(B, 'Z', BOTH)];
  const store = [ST, B].map((code) => ({ code, name: '店' + code + '（虛構）', clock_ss_id: 'x' + code, emp_prefix: '', active: 'true' }));
  const s = env(master, MAR, { today: '2027-03-10', data: { store }, clock: { approved: days('X', P1, 5, 10).concat(days('Z', BOTH, 4, 10)) } });
  s.__CLOCK[B] = { roster: [], approved: days('Y', P2, 3, 10).concat(days('Z', BOTH, 2, 10)), events: [], leave: [], requests: [] };
  /* 記憶體版 ot_month：一家店一張 */
  s.__OT = {};
  vm.runInContext(`payClockSS=function(code){ var t=__OT[code]=__OT[code]||[]; var sh={ getLastRow:function(){var n=t.length; while(n&&t[n-1].every(function(v){return v==='';}))n--; return n;}, getLastColumn:function(){return t.length?7:0;},
    getMaxRows:function(){return 1000;}, insertRowsAfter:function(){}, getRange:function(r,c,h,w){ return { setNumberFormat:function(){},
      getValues:function(){ return t.slice(r-1,r-1+h).map(function(x){return x.slice(c-1,c-1+w);}); },
      setValues:function(v){ v.forEach(function(x,i){ t[r-1+i]=x.slice(); }); } }; } }; return { getSheetByName:function(){return sh;} }; };`, s);
  const sheet = (code) => { const m = {}; J(s.__OT[code]).slice(1).forEach((r) => { if (r[0]) m[r[0]] = r; }); return m; };
  const h = (code, nm) => Number((sheet(code)[nm] || [])[1]);
  const first = J(s.call('payOtMonthSync_'));
  const old = sheet(ST);
  eq([first.errors, h(ST, P1) > 0, h(ST, P2) > 0, h(ST, BOTH) > 0], [[], true, true, true], '第一次都算得出來，三個人都有加班時數');
  /* 隔天：A 店多一列同編號；B 店的人又多兩天加班；表上另有一列不在任何失敗店主檔的舊姓名 */
  s.__TODAY = '2027-03-11';
  s.__NOW = Date.parse('2027-03-11T09:00:00+08:00');
  s.__DATA.master.push(J(row(ST, 'X', '測試丁')));
  s.__CLOCK[B].approved = days('Y', P2, 5, 10).concat(days('Z', BOTH, 2, 10));
  [ST, B].forEach((code) => { const t = s.__OT[code]; t.push(vm.runInContext('Array.of', s)('路人', '9', 'FALSE', '2027-03-10', 'x', t[1][5], t[1][6])); });
  const second = J(s.call('payOtMonthSync_'));
  eq([second.errors, second.write_errors], [[ST], []], 'A 店列在 errors');
  [ST, B].forEach((code) => {
    eq(sheet(code)[P1], old[P1], code + ' 表：A 店的人整列是上次成功的舊值（時數、日期）');
    eq([h(code, P2) > Number(old[P2][1]), sheet(code)[P2][3]], [true, '2027-03-11'], code + ' 表：B 店的人是新值');
    eq([h(code, BOTH), sheet(code)[BOTH][3]], [Number(old[BOTH][1]), '2027-03-11'], code + ' 表：兩家都有主檔的人，時數不會因為 A 店算不出來而變少');
    eq('路人' in sheet(code), false, code + ' 表：不是失敗店的舊列照舊清掉');
  });
  /* 換到下一期：上一期的數字不帶過來 */
  s.__TODAY = '2027-03-21';
  s.__NOW = Date.parse('2027-03-21T09:00:00+08:00');
  const third = J(s.call('payOtMonthSync_'));
  eq([third.errors, P1 in sheet(ST)], [[ST], false], '新的 28 天週期：上一期的舊列不沿用');
  /* 通知字 */
  s.__TODAY = '2027-03-11';
  vm.runInContext('__NOTE=[]; payInboxNotify_=function(a,b){__NOTE.push(b);}; payRestOverRun_=function(){};', s);
  s.call('payRestOverDaily');
  eq([J(s.__NOTE).length, /該店加班時數暫用上次成功的數字/.test(J(s.__NOTE)[0] || '')], [1, true], '月加班同步失敗的通知有說暫用上次成功的數字');
});

/* ══ 給新工號：整條走完 ══ */
sec('K1／K2／K8 給新工號', () => {
  const s = env([exP(), nwP({ emp_id: 'X2' })], FEB, { clock: { approved: apFeb('X2'), roster: [{ emp_id: 'X', name: EX }, { emp_id: 'X2', name: NEW, active: true }] }, data: { item: [manual(FEB, 'X2')] } });
  let c; for (let i = 0; i < 4; i++) c = s.post('handlePayrollCalc', { ym: FEB });
  eq(c.results.map((r) => [r.name, r.total_hours, r.net]), [[EX, 40, 8000], [NEW, 36, 7700]], '舊人 40H＝8,000；新人 36H＝7,200＋手動 500');
  eq(s.__DATA.item.filter((x) => x.source === 'manual').map((x) => x.amount), [500], '重算 4 次手動明細仍 1 列、500');
  const f = lockAll(s, FEB);
  eq([f.ok, s.__DATA.run.map((r) => r.status), s.__DATA.run.reduce((a, r) => a + Number(r.net), 0)], [true, ['final', 'final'], 15700], '鎖得進去、合計 15,700');
});
sec('K5／S10 病假不接到前一位', () => {
  const lv = [1, 2, 3, 4, 5, 8].map((d) => ({ 日期: MAR + '-0' + d, 姓名: NEW, 假別: '病假', 時數: 8 }));
  const w = (ro) => ({ today: '2027-04-05', clock: { leave: lv, roster: ro }, data: { input: [{ ym: '2027-01', emp_id: 'X', store: ST, hours: 0, sick_h: 200, hours_manual: '1', support: '[]', extra_ot: 0, deduct_days: 0 }] } });
  const nw = (id) => ft({ emp_id: id, name: NEW, hire_date: '2027-02-15' });
  const ded = (c) => c.results[0].ded.reduce((a, x) => a + x.amount, 0);
  eq(ded(env([nw('X2')], MAR, w([{ emp_id: 'X', name: EX, active: false }, { emp_id: 'X2', name: NEW, active: true }])).post('handlePayrollCalc', { ym: MAR, dry_run: true })), 3912, '新工號：病假扣 3,912');
  eq(ded(env([nw('X')], MAR, w([{ emp_id: 'X', name: NEW, active: true }])).post('handlePayrollCalc', { ym: MAR, dry_run: true })), 4564, '（對照）沿用舊工號會扣成 4,564 → 所以要在存檔擋');
  const s = env([ft({ name: EX, hire_date: '2025-02-20', leave_date: '2027-02-10', active: 'false' })], MAR, w([{ emp_id: 'X', name: NEW, active: true }])), before = s.snap();
  const r = s.set([nw('X')]);
  eq([r.ok, r.error, s.snap() === before], [false, 'emp_reused', true], '刪掉舊人、用同編號加新人 → 存不進去');
});
sec('K6 補休、K7 LINE 特休：各用各的編號時各看各的（同編號兩列那半＝包 2）', () => {
  const rq = (id, emp, name, d, h) => ({ id, emp_id: emp, name, kind: 'ot', date: d, hours: h, status: 'approved' });
  const ex = ft({ name: EX, hire_date: '2025-02-20', leave_date: '2027-03-31', active: 'true' }), nw = ft({ emp_id: 'X2', name: NEW, hire_date: '2026-08-01' });
  const s = env([ex, nw], MAR, { clock: { requests: [rq('1', 'X2', NEW, '2027-03-02', 5), rq('2', 'X', EX, '2027-03-01', 1)], leave: [{ 日期: '2027-03-03', 姓名: NEW, 假別: '補休', 時數: 2 }],
    roster: [{ emp_id: 'X', name: EX, active: true }, { emp_id: 'X2', name: NEW, active: true }] } });
  const comp = (id, n) => { const p = J(s.call('payMyPayslipFor_', { emp_id: id, name: n }, ST, MAR)); return p.comp && p.comp.balance_h; };
  eq([comp('X2', NEW), comp('X', EX)], [3, 1], 'K6 現職 3H、舊人 1H');
  const ann = (id, n) => { const a = J(s.call('lineHubPayAnnualRaw_', { me: { emp_id: id, name: n }, store: ST })); return a && (a.left_h !== undefined ? a.left_h : a.annual && a.annual.left_h); };
  const old = env([ft({ name: EX, hire_date: '2024-08-01', leave_date: '', active: 'true' }), nw], MAR);
  const annO = (id, n) => { const a = J(old.call('lineHubPayAnnualRaw_', { me: { emp_id: id, name: n }, store: ST })); return a && (a.left_h !== undefined ? a.left_h : a.annual && a.annual.left_h); };
  eq([annO('X', EX), annO('X2', NEW), annO('X2', NEW)], [80, 24, 24], 'K7 舊人先查 80H，現職查到自己的 24H（再查一次吃快取也是）');
});

/* ══ R1／R2／R3：存檔 ══ */
const A = (o) => ft(Object.assign({ name: '測試甲', hire_date: '2026-01-05' }, o));
const BANK = JSON.stringify({ bank_code: '000', bank_name: '假銀行', branch: '假分行', acct_name: '測試甲', acct_no: '111122223333' });
const blocked = (s, rows, label, why) => { const b = s.snap(), r = s.set(rows); eq([r.ok, r.error, (r.list || []).map((x) => x.why), s.snap() === b, s.__DATA.audit.length], [false, 'emp_reused', [why], true, 0], label); return r; };
sec('存檔：送來兩列同編號', () => {
  const s = env([A()], MAR), b = s.snap();
  const r = s.set([A(), A({ name: '測試乙' })]);
  eq([r.ok, r.error, r.list, s.snap() === b], [false, 'master_dup_emp', [{ emp_id: 'X', names: ['測試甲', '測試乙'] }], true], '不存、說出是哪幾位、主檔一格不動');
  eq(s.set([A(), A({ name: '測試乙', active: 'false' })]).error, 'master_dup_emp', '其中一列是停用也不存');
  eq(s.set([A(), A({ emp_id: 'X2', name: '測試乙' })]).ok, true, '不同編號照存');
  const s2 = env([A(), A({ store: 'CF', name: '測試丙' })], MAR);
  eq([s2.set([A({ wage: 1 })]).ok, s2.__DATA.master.length], [true, 2], '別家店有同一個編號不算重複、別店的列留著');
  const s3 = env([A(), A({ store: 'CF', name: '測試丙' }), A({ store: 'CF', name: '測試丁' })], MAR);
  eq(s3.set([A({ wage: 1 })]).ok, true, '別家店自己有重複：不影響這家店存檔');
});
sec('S7 存檔：換人沿用舊編號（題 1、題 2）', () => {
  blocked(env([A({ leave_date: '2027-02-10', active: 'false', bank_json: BANK })], MAR), [A({ name: '測試乙', hire_date: '2027-02-15' })], 'S7 舊人離職、同編號換成新人 → 擋（帳戶不會跟著給錯人）', 'left');
  blocked(env([A({ leave_date: '2027-02-10', active: 'false' })], MAR), [A({ name: '測試乙', leave_date: '2027-02-10', active: 'false' })], '已離職的人只改姓名 → 也擋', 'left');
  blocked(env([A({ active: 'false' })], MAR), [A({ name: '測試乙' })], '已停用、沒填離職日的人改姓名 → 擋', 'left');
  blocked(env([A({ leave_date: '2027-03-31' })], MAR), [A({ name: '測試乙' })], '已排離職日（還沒到）的人改姓名 → 擋', 'left');
  const r = blocked(env([A()], MAR), [A({ name: '測試乙', hire_date: '2027-02-15' })], '姓名和到職日一起改 → 擋', 'hire');
  eq(/先只改姓名存一次/.test(r.message || ''), true, '訊息有說同一個人要怎麼改');
  blocked(env([A({ hire_date: '' })], MAR), [A({ name: '測試乙' })], '原本沒填到職日、姓名和到職日一起填 → 擋', 'hire');
  const b = A(), c = A({ emp_id: 'X2', name: '測試乙' });
  const s = env([b, c], MAR), r2 = s.set([Object.assign({}, b, { emp_id: 'X2' }), Object.assign({}, c, { emp_id: 'X' })]);
  eq([r2.ok, r2.error], [false, 'rename_confirm'], '兩個人的編號對調（到職日剛好相同）→ 至少會問，不會默默存');
});
sec('存檔：只改姓名（題 2）', () => {
  const s = env([A({ bank_json: BANK, job_allow: 500 }), A({ emp_id: 'X2', name: '測試丙' })], MAR), b = s.snap();
  const rows = [A({ name: '測試甲改', base: 40000 }), A({ emp_id: 'X2', name: '測試丙' })];
  const r = s.set(rows);
  eq([r.ok, r.error, !!r.sig, r.list, s.snap() === b, s.__DATA.audit.length], [false, 'rename_confirm', true, [{ emp_id: 'X', old: '測試甲', name: '測試甲改', why: 'rename' }], true, 0], '先問、說出改成誰、還沒存');
  eq([s.set(rows, { confirm_rename: 'zzz' }).error, s.snap() === b], ['rename_confirm', true], '指紋不對 → 還是問');
  const r3 = s.set([A({ name: '測試丁' }), rows[1]], { confirm_rename: r.sig });
  eq([r3.error, s.snap() === b], ['rename_confirm', true], '拿別的名字的指紋 → 用不上，還是問');
  const r2 = s.set(rows, { confirm_rename: r.sig, operator: '會計甲' });
  eq([r2.ok, s.__DATA.master.map((m) => [m.name, m.base])], [true, [['測試甲改', 40000], ['測試丙', 39000]]], '帶對的指紋 → 存');
  eq([s.__DATA.master[0].bank_json === BANK, s.__DATA.master[0].job_allow], [true, 500], '匯款帳戶、職務加給留著');
  eq(s.__DATA.audit.map((a) => [a.action, a.store, a.operator, a.reason]), [['master_rename', ST, '會計甲', '改姓名 X：測試甲 → 測試甲改，已確認是同一個人']], '留一筆操作紀錄');
  eq([s.set(rows).ok, s.__DATA.audit.length], [true, 1], '之後再存不再問、不再記');
  eq(env([A({ name: 'Ａ 甲' })], MAR).set([A({ name: 'A甲' })]).ok, true, '只差全形半形、空白 → 不問');
  blocked(env([A()], MAR), [A({ name: '' })], '把姓名清空 → 擋（不然先清空、再填別人就繞過去，B1）', 'blank');
  const s4 = env([A({ name: '' })], MAR);
  eq(s4.set([A()]).ok, true, '原本沒有姓名、第一次填 → 照存');
  eq(env([A({ hire_date: '' })], MAR).set([A({ hire_date: '2026-01-05' })]).ok, true, '姓名沒變、補到職日 → 照存');
  eq(env([A({ leave_date: '2027-02-10', active: 'false' })], MAR).set([A({ hire_date: '2027-03-01' })]).ok, true, '本人復職（姓名相同、換到職日、清離職日）→ 照存');
});
sec('存檔：這次才新增的編號（規則 3）', () => {
  const run = (n) => ({ ym: '2027-01', emp_id: 'X', name: n, store: ST, status: 'final' });
  blocked(env([], MAR, { data: { run: [run('測試甲')] } }), [A({ name: '測試乙' })], '本店薪資紀錄是別人的 → 擋', 'run');
  eq(env([], MAR, { data: { run: [run('測試甲')] } }).set([A()]).ok, true, '薪資紀錄是同一個人 → 照存');
  const sm = env([], MAR, { data: { run: [run('測試甲'), run('測試甲改')] } }), rm = sm.set([A({ name: '測試甲改' })]);
  eq([rm.error, (rm.list || []).map((x) => [x.why, x.old]), sm.set([A({ name: '測試甲改' })], { confirm_rename: rm.sig || 'x' }).ok, sm.__DATA.master.length], ['emp_reused', [['run', '測試甲']], false, 0], '薪資紀錄裡有別人的姓名，就算本人也有 → 擋（第 2 輪 B9；以前是問一聲就過）');
  eq(env([], MAR, { data: { run: [Object.assign(run('測試甲'), { store: 'CF' })] } }).set([A({ name: '測試乙' })]).ok, true, '別家店的薪資紀錄不算');
  const ro = (n, x) => ({ clock: { roster: [Object.assign({ emp_id: 'X', name: n, active: false }, x)] } });
  blocked(env([], MAR, ro('測試甲')), [A({ name: '測試乙' })], '本店打卡名冊這個編號是別人（已停用也算）→ 擋', 'clock');
  blocked(env([], MAR, Object.assign(ro('測試甲', { emp_id: '01' }), { prefix: 'X' })), [A({ emp_id: 'X01', name: '測試乙' })], '有編號前綴的店也對得到', 'clock');
  eq(env([], MAR, ro('測試乙')).set([A({ name: '測試乙' })]).ok, true, '名冊是同一個人 → 照存');
  const s = env([], MAR, { data: { input: [{ ym: '2027-01', emp_id: 'X', store: ST, sick_h: 200, hours_manual: '1', support: '[]' }] } });
  const r = s.set([A({ name: '測試乙' })]);
  eq([r.error, r.list, s.__DATA.master.length], ['rename_confirm', [{ emp_id: 'X', old: '', name: '測試乙', why: 'input' }], 0], '只有工時資料、查不到是誰 → 問');
  eq([s.set([A({ name: '測試乙' })], { confirm_rename: r.sig }).ok, s.__DATA.audit.length], [true, 1], '確認後存、留紀錄');
  const s2 = env([], MAR); vm.runInContext('payClockRead=function(){throw new Error("x");};', s2);
  eq([s2.set([A()]).error, s2.__DATA.master.length], ['clock_read_failed', 0], '名冊讀不到 → 不存、請再按一次（不當成沒人用過）');
});
sec('現有「主檔與名冊同編號不同姓名」的人：照常試算、存檔、鎖定（規則 3 只查新增）', () => {
  const s = env([nwP()], FEB, { clock: { roster: [{ emp_id: 'X', name: EX, active: false }], approved: ap('X', NEW, FEB, R(15, 20), 6) } });
  vm.runInContext('__RO=0; (function(f){payClockRead=function(a,b){if(b==="roster")__RO++;return f(a,b);};})(payClockRead);', s);
  eq([s.set([nwP({ wage: 210 })]).ok, s.__RO], [true, 0], '存檔照存、沒有去讀名冊');
  const c = s.post('handlePayrollCalc', { ym: FEB });
  eq([c.ok && c.results.map((r) => r.net), lockAll(s, FEB).ok], [[7560], true], '試算 36H×210＝7,560、鎖得進去');
});
sec('真的已經有兩列時，會計改得好（題 4「直到會計改好」）', () => {
  const bk = (n) => BANK.replace('測試甲', n);
  const two = [A({ bank_json: bk('測試甲'), job_allow: 800, health_ins: 470, health_dep: 1 }), A({ name: '測試乙', hire_date: '2027-02-15', bank_json: bk('測試乙') })];
  const s = env(two, MAR);
  eq(s.post('handlePayrollCalc', { ym: MAR }).error, 'master_dup_emp', '改之前不能試算');
  const g = s.post('handlePayrollMasterGet').master;
  g[1].emp_id = 'X2';
  const r = s.set(g);
  eq([r.ok, s.__DATA.master.map((m) => [m.emp_id, m.name, m.bank_json ? JSON.parse(m.bank_json).acct_name : '', m.job_allow || 0, m.health_dep || 0])], [true, [['X', '測試甲', '測試甲', 800, 1], ['X2', '測試乙', '', 0, 0]]], '後來那位改成新編號 → 存得進去；原本那位的帳戶、職務、眷屬還在，新編號的帳戶要重填（不會給錯人）');
  eq(s.post('handlePayrollCalc', { ym: MAR }).ok, true, '改好就能試算');
  const s2 = env([two[0], Object.assign({}, two[0])], MAR);
  eq(s2.set([s2.post('handlePayrollMasterGet').master[0]]).ok, false, '兩列連姓名都一樣、分不出是哪一列 → 照舊擋（帳戶不猜）');
});
sec('從打卡名冊建立：編號在本店薪資紀錄是別人 → 不帶入', () => {
  const o = { clock: { roster: [{ emp_id: 'X', name: '測試乙', active: true }] }, data: { run: [{ ym: '2027-01', emp_id: 'X', name: '測試甲', store: ST, status: 'final' }] } };
  const s = env([], MAR, o); vm.runInContext('ensurePayrollSheets=function(){};', s);
  eq([s.post('handlePayrollBootstrap').error, s.__DATA.master.length], ['emp_reused', 0], '擋下、沒有加列');
  const s2 = env([], MAR, { clock: o.clock }); vm.runInContext('ensurePayrollSheets=function(){};', s2);
  eq([s2.post('handlePayrollBootstrap').added, s2.__DATA.master.length], [1, 1], '沒有人用過 → 照舊帶入');
});

/* ══ R5：自動同步 ══ */
const staff = (o) => Object.assign({ emp_id: 'X', emp_no: 'N2', name: '測試乙', state: 'active', title: 'ft', hire_date: '2027-03-01', last_day: '' }, o);
sec('S9 自動同步：主檔那一列是另一個人 → 什麼都不動', () => {
  const auto = [{ ts: '2027-02-20T09:00:00', ym: MAR, action: 'master_auto_leave', store: ST, reason: '離職日 X 測試甲：（空白） → 2027-03-31 [leave:X:2027-03-31]' }];
  const go = (row, p, audit) => { const s = env([A(row)], MAR, { data: { audit: audit || [] }, clock: { roster: [{ emp_id: 'X', name: '測試乙', active: true }] } }); const b = s.snap(); const r = s.sync([staff(p)]); return [r.autosync.flags.map((f) => f.code), r.autosync.changed.length + r.autosync.added.length, s.snap() === b]; };
  eq(go({ leave_date: '2027-03-31' }, {}, auto), [['emp_reused'], 0, true], '舊人已排離職、同編號變成新人在職 → 離職日不清空（改動前會清掉、舊人一直算薪水）');
  eq(go({}, { state: 'left', last_day: '2027-03-02' }), [['emp_reused'], 0, true], '主檔在職的人不會因為同編號的別人離職而被停用');
  eq(go({ active: 'false', leave_date: '2027-02-10' }, {}), [['emp_reused'], 0, true], '主檔那位已停用、名單是別人在職 → 列「換人請給新工號」，不叫人按重新啟用');
  eq(go({ active: 'false', leave_date: '2027-02-10' }, { state: 'left', last_day: '2027-03-02' }), [[], 0, true], '兩邊都已離職 → 沒有要動的，不吵人');
  eq(go({ active: 'false' }, { state: 'left', last_day: '2027-03-02' }), [['emp_reused'], 0, true], '停用沒填離職日 → 不拿別人的最後上班日去填');
  eq(go({ name: '測試 乙', leave_date: '' }, { last_day: '2027-03-31' }).slice(0, 2), [[], 1], '同一個人（只差空白）→ 照舊自動填離職日');
  eq(go({ name: '' }, { last_day: '2027-03-31' }).slice(0, 2), [[], 1], '主檔沒有姓名＝沒得比 → 照舊');
});
sec('自動同步：新人的編號以前是別人的 → 不自動帶入', () => {
  const go = (data) => { const s = env([], MAR, { data, clock: { roster: [{ emp_id: 'X', name: '測試乙', active: true }] } }); const r = s.sync([staff()]); return [r.autosync.added.length, r.autosync.flags.map((f) => f.code)]; };
  eq(go({}), [1, []], '沒人用過 → 照舊自動帶入');
  eq(go({ run: [{ ym: '2027-01', emp_id: 'X', name: '測試甲', store: ST, status: 'final' }] }), [0, ['new_blocked']], '本店薪資紀錄是別人 → 不帶入');
  eq(go({ input: [{ ym: '2027-01', emp_id: 'X', store: ST, sick_h: 200 }] }), [0, ['new_blocked']], '到職月以前就有工時資料 → 不帶入、列確認');
  eq(go({ input: [{ ym: MAR, emp_id: 'X', store: ST, hours: 8 }] }), [0, ['new_blocked']], '到職月當月的工時也算（同一個月也可能換人，B3）→ 不帶入、列確認');
});

/* ══ 外部審查第 1 輪（2027-01-02）B1–B8、N4：照報告的重現步驟。核心＝「這個編號在這家店留下的東西是誰的」（payEmpHist_） ══
 *  手算：舊人核定 8H×時薪 200＝1,600；加手動加發 500＝2,100。這些錢是舊人的，新人用同編號存不進去就拿不到。 */
const nwH = (o) => pt(Object.assign({ name: NEW, hire_date: '2027-02-15' }, o));
const old8 = (o) => Object.assign({ clock: { approved: ap('X', EX, FEB, [5], 8) } }, o);
/** 下一次寫鎖：拿到鎖、重讀之前，先發生 f（別的分頁剛做完） */
const inLock = (s, f) => { s.__HOOK = () => { s.__HOOK = null; f(); }; vm.runInContext('payWriteLocked_=(function(g){return function(k,fn){ if(__HOOK) __HOOK(); return g(k,fn); };})(payWriteLocked_);', s); };
/** 存進去之後能不能拿到錢（沒擋住的版本會印出金額） */
const paid = (s) => { const c = s.post('handlePayrollCalc', { ym: FEB }); return (c.results || []).filter((r) => r.name === NEW).map((r) => r.net); };
sec('B1 先清空姓名、再填新人＋新到職日', () => {
  const s = env([pt({ name: EX, hire_date: '2026-03-01', bank_json: BANK })], FEB, old8());
  blocked(s, [pt({ name: '', hire_date: '2026-03-01' })], '第一步清空姓名就擋', 'blank');
  const sig = s.set([pt({ name: '', hire_date: '2026-03-01' })]).sig;
  s.set([pt({ name: '', hire_date: '2026-03-01' })], { confirm_rename: sig || 'x' });
  s.set([nwH()]);
  eq([s.__DATA.master.map((m) => [m.name, m.bank_json === BANK]), paid(s)], [[[EX, true]], []], '照報告的步驟走完：主檔還是舊人、他的帳戶沒有跑到新人身上、新人 0 元（改前 1,600）');
  // 姓名在試算表被直接清掉（不經存檔）：列上還有帳戶、核定是舊人的
  const s2 = env([pt({ name: '', bank_json: BANK })], FEB, old8());
  blocked(s2, [nwH()], '試算表上已經沒有姓名的那一列：核定是別人 → 擋', 'approved');
  const s3 = env([pt({ name: '', bank_json: BANK })], FEB), r3 = s3.set([nwH()]);
  eq([r3.error, (r3.list || []).map((x) => x.why), s3.__DATA.master[0].name], ['rename_confirm', ['input'], ''], '只剩匯款帳戶、查不到是誰的 → 問');
});
sec('B2 刪掉唯一的舊列、再新增同編號的新人', () => {
  const s = env([exP()], FEB, old8({ data: { item: [manual(FEB, 'X')] } }));
  eq(s.set([]).ok, true, '刪掉舊列照存');
  blocked(s, [nwH()], '再新增新人：核定是舊人的 → 擋', 'approved');
  eq(paid(s), [], '新人 0 元（改前 2,100）');
  const q = (o) => { const e = env([], FEB, o), r = e.set([nwH()]); return [r.error || 'ok', (r.list || []).map((x) => [x.why, x.old])]; };
  eq(q({ data: { item: [manual(FEB, 'X')] } }), ['rename_confirm', [['input', '']]], '只有手動明細、查不到是誰的 → 問');
  eq(q({ data: { bonus: [{ ym: FEB, emp_id: 'X', store: ST, bonus_type: 'sales', amount: 100 }] } }), ['rename_confirm', [['input', '']]], '只有獎金 → 問');
  eq(q({ data: { leave_span: [{ emp_id: 'X', name: EX, store: ST, code: 'loa' }] } }), ['emp_reused', [['leave', EX]]], '留停區間是別人 → 擋');
  eq(q({ clock: { approved: ap('X', EX, FEB, [5], 8).concat(ap('X', NEW, FEB, [16], 8)) } }), ['emp_reused', [['approved', EX]]], '核定新舊兩個人都有（總部把編號改給新人）→ 還是擋，新人自己的列不能抵');
  eq(q({ data: { item: [manual(FEB, 'X')] }, clock: { roster: [{ emp_id: 'X', name: NEW, active: true }], approved: ap('X', NEW, FEB, [16], 8) } }), ['rename_confirm', [['input', '']]], '名冊與核定是新人自己的，但有查不到是誰的加發 → 問');
  eq(q({ clock: { roster: [{ emp_id: 'X', name: NEW, active: true }], approved: ap('X', NEW, FEB, [16], 8) } }), ['ok', []], '真的新人（名冊、核定都是他自己）→ 照存、不問');
  eq(q({ data: { item: [Object.assign(manual(FEB, 'X'), { store: 'CF' })] } }), ['ok', []], '別家店的明細不算');
  eq(env([], FEB, { data: { item: [manual(FEB, 'X')] } }).set([pt({ name: '' })]).error, 'emp_reused', '沒填姓名就想用有資料的編號 → 擋');
  const m = env([], FEB); vm.runInContext('payClockMissing_=function(st,sh){return sh==="roster";};', m);
  eq([m.set([nwH()]).error, m.__DATA.master.length], ['clock_read_failed', 0], '打卡表連名冊分頁都沒有 → 不當成沒人用過');
});
const boot = (master, o) => { const s = env(master, FEB, o); vm.runInContext('ensurePayrollSheets=function(){};', s); return s; };
const roX = [{ emp_id: 'X', name: NEW, active: true }], inpX = [{ ym: FEB, emp_id: 'X', store: ST, hours: 8, hours_manual: '1', support: '[]' }];
sec('B3 從打卡名冊建立、自動同步：跟手動新增同一套', () => {
  const s = boot([], { clock: { roster: roX }, data: { input: inpX, item: [manual(FEB, 'X')] } });
  const r = s.post('handlePayrollBootstrap');
  eq([r.ok, r.error, (r.list || []).map((x) => x.why), s.__DATA.master.length], [false, 'rename_confirm', ['input'], 0], '從名冊建立：有查不到是誰的工時與加發 → 問、還沒加');
  const r2 = s.post('handlePayrollBootstrap', { confirm_rename: r.sig, operator: '會計甲' });
  eq([r2.added, s.__DATA.master.length, s.__DATA.audit.map((a) => [a.action, a.operator])], [1, 1, [['master_rename', '會計甲']]], '確認後才加、留紀錄');
  const t = env([], FEB, { clock: { roster: roX }, data: { input: inpX, item: [manual(FEB, 'X')] } });
  const a = t.sync([{ emp_id: 'X', emp_no: 'N2', name: NEW, state: 'active', title: 'pt', hire_date: '2027-02-15', last_day: '' }]).autosync;
  eq([a.added.length, a.flags.map((f) => f.code), /請確認是不是同一個人/.test((a.flags[0] || {}).msg || ''), t.__DATA.master.length], [0, ['new_blocked'], true, 0], '自動同步：到職當月已有工時與加發 → 不帶入、列待確認');
  const t2 = env([], FEB, { clock: { roster: roX, approved: ap('X', EX, FEB, [5], 8) } });
  const a2 = t2.sync([{ emp_id: 'X', emp_no: 'N2', name: NEW, state: 'active', title: 'pt', hire_date: '2027-02-15', last_day: '' }]).autosync;
  eq([a2.added.length, /換人請給新工號。編號 X 的打卡帳號也要一起換/.test((a2.flags[0] || {}).msg || '')], [0, true], '自動同步：核定是舊人的、名冊是新人的 → 不帶入、請給新工號（打卡端一起換）');
  const dupRo = boot([], { clock: { roster: [{ emp_id: 'X', name: NEW, active: true }, { emp_id: 'X', name: EX, active: true }] } });
  eq([dupRo.post('handlePayrollBootstrap').error, dupRo.__DATA.master.length], ['master_dup_emp', 0], '名冊自己有兩列同編號 → 不帶進主檔');
});
sec('B4 判斷跟寫入在同一把鎖：鎖外看完、拿到鎖之前別的分頁改了主檔', () => {
  const ro = { roster: [{ emp_id: 'X', name: EX, active: false }], approved: ap('X', EX, FEB, [5], 8) };
  const s = env([pt({ name: EX, hire_date: '2026-03-01' })], FEB, { clock: ro });
  inLock(s, () => { s.__DATA.master = []; });
  const r = s.set([nwH()]);
  eq([r.ok, r.error, (r.list || []).map((x) => x.why), s.__DATA.master.length, paid(s)], [false, 'emp_reused', ['clock'], 0, []], '別的分頁剛刪掉舊人 → 鎖內就認出名冊上是舊人、擋（改前存進去、新人 1,600）');
  const b = boot([pt({ name: EX })], { clock: { roster: roX.concat([{ emp_id: 'Y', name: '測試丙', active: true }]) }, data: { run: [{ ym: '2027-01', emp_id: 'X', name: EX, store: ST, status: 'final' }] } });
  inLock(b, () => { b.__DATA.master = []; });
  const rb = b.post('handlePayrollBootstrap');
  eq([rb.ok, rb.error, b.__DATA.master.length], [false, 'emp_reused', 0], '從名冊建立：進鎖後名單多出一位、他的編號是別人用過的 → 整批不帶入');
});
sec('B5 整批存檔夾帶另一家店的新增列：照每一列要寫進去的店認人', () => {
  const go = (c2, data) => {
    const s = env([pt({ store: 'CF', emp_id: 'C1', name: '測試甲' })], FEB, { data });
    s.__CLOCK.CF = { roster: [] }; s.__CLOCK[ST] = Object.assign({ roster: [], approved: [], requests: [], events: [], leave: [] }, c2);
    const r = s.post('handlePayrollMasterSet', { store: 'CF', master: [pt({ store: 'CF', emp_id: 'C1', name: '測試甲' }), nwH({ store: ST })] });
    return [r.error || 'ok', (r.list || []).map((x) => [x.why, x.store]), s.__DATA.master.length];
  };
  eq(go({ roster: [{ emp_id: 'X', name: EX, active: false }] }), ['emp_reused', [['clock', ST]], 1], '目的店名冊是別人 → 擋');
  eq(go({ approved: ap('X', EX, FEB, [5], 8) }), ['emp_reused', [['approved', ST]], 1], '目的店核定是別人 → 擋（改前新人拿到 1,600）');
  eq(go({}, { item: [manual(FEB, 'X')] }), ['rename_confirm', [['input', ST]], 1], '目的店有查不到是誰的加發 → 問');
  eq(go({}), ['ok', [], 2], '目的店沒有人用過 → 照存');
});
sec('B6 直接改試算表改成空白編號 → 不試算、不能鎖、不估算', () => {
  ['', ' ', '　'].forEach((id) => {
    const two = [ft({ emp_id: id, name: EX, hire_date: '2026-03-01' }), ft({ emp_id: id, name: NEW, hire_date: '2026-03-01' })], n = JSON.stringify(id);
    const s = env(two, FEB, { data: { item: [manual(FEB, id)] } }), b = s.snap(), c = s.post('handlePayrollCalc', { ym: FEB }), f = lockAll(s, FEB);
    eq([c.ok, c.error, /編號是空白/.test(c.message || '') && /舊人/.test(c.message || '') && /新人/.test(c.message || ''), f.ok, s.snap() === b], [false, 'master_dup_emp', true, false, true], n + ' 兩列：試算擋下、講出是哪兩位，鎖不起來、薪資列 0 變動');
    eq(J(s.call('handlePnlLaborEstimate_', { key: 'k', ym: FEB, store: ST })).error, 'NO_DATA', n + ' 損益估算回 NO_DATA');
  });
  const one = env([ft({ emp_id: '', name: EX }), ft({ emp_id: 'X2', name: NEW })], FEB).post('handlePayrollCalc', { ym: FEB });
  eq([one.error, one.list], ['master_dup_emp', [{ emp_id: '', names: [EX] }]], '只有一位空白也擋（時數、明細對不到人）');
  eq(env([ft({ emp_id: '', name: EX, active: 'false' }), ft({ emp_id: 'X2', name: NEW })], FEB).post('handlePayrollCalc', { ym: FEB }).ok, true, '空白編號那位已停用、不在這個月名單 → 不影響');
});
sec('B7 鎖定：檢查都過了、真正寫 final 之前主檔才變成兩列同編號', () => {
  [['2026-10', '2026-11-05'], ['2026-11', '2026-12-05'], [FEB, '2027-03-05']].forEach(([ym, today]) => {
    [['同編號', 'X'], ['編號空白', '']].forEach(([t, id]) => {
      const p = pt({ name: EX, hire_date: '2026-03-01' });
      const s = env([p], ym, { today, clock: { approved: ap('X', EX, ym, R(1, 5), 8) } });
      s.post('handlePayrollCalc', { ym });
      let n = 0;
      s.__HOOK2 = (kinds) => { if (kinds.indexOf('cost_snapshot') >= 0) { n++; s.__DATA.master = J([p, pt({ emp_id: id, name: NEW, hire_date: '2026-03-01' })]); } };
      vm.runInContext('payWriteLocked_=(function(g){return function(k,fn){ __HOOK2(k); return g(k,fn); };})(payWriteLocked_);', s);
      const f = lockAll(s, ym);
      eq([n > 0, f.ok, f.error, s.__DATA.run.map((r) => r.status), s.__DATA.audit.length], [true, false, 'master_dup_emp', ['draft'], 0], ym + ' ' + t + '：不寫 final、草稿還是草稿、沒有鎖定紀錄');
    });
  });
});
/* ══ 外部審查第 2 輪（2027-01-02）B9、B10、N7 ══ */
/** 把 payroll-vm 換掉的讀取層換回 Payroll.gs 自己的（請求內快取、開表快取、寫鎖都是真的），只有試算表是假的：
 *  s.BOOK＝{打卡試算表 ID: {分頁: 列}}、s.__DATA＝薪資各分頁；s.LOG＝真的讀了哪張表（鎖內的前面加 *）；s.WAIT＝等寫鎖的時候別人做的事。s.go(fn, body)＝一次新的請求。 */
const live = (master, o) => {
  o = o || {};
  const s = env(master, FEB, o), T = o.src || SRC || fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8');
  const real = (n) => { const a = T.indexOf('\nfunction ' + n + '(') + 1; if (!a) throw new Error('找不到 ' + n); return T.slice(a, T.indexOf('\n}\n', a) + 3); };
  s.BOOK = { x: s.__CLOCK[ST] }; s.LOG = []; s.WAIT = null; s.LOCKED = false;
  s.LockService = { getScriptLock: () => ({ tryLock() { const f = s.WAIT; s.WAIT = null; if (f) f(); s.LOCKED = true; return true; }, releaseLock() { s.LOCKED = false; } }) };
  const sheet = (k, rows) => ({ k, rows }), log = (t) => s.LOG.push((s.LOCKED ? '*' : '') + t);
  s.SpreadsheetApp = { flush() {}, openById: (id) => { log('open:' + id); return { getSheetByName: (n) => (s.BOOK[id][n] ? sheet('打卡.' + n, () => s.BOOK[id][n]) : null) }; } };
  s.__SHEET = (kind) => sheet(kind, () => s.__DATA[kind] || []);
  s.__READ = (sh) => { log(sh.k); return { headers: [], rows: J(sh.rows()) }; };
  vm.runInContext(['payRead', 'payClockRead', 'payWriteLocked_', 'payHasClock'].map(real).join('') + `
    paySheet = function (k) { return __SHEET(k); }; readSheetAsObjects = function (sh) { return __READ(sh); }; ensurePayrollSheets = function () {};
    getSS = function () { return { getSheetByName: function () { return {}; } }; };
    payReplaceAll = (function (g) { return function (k, r) { payInvalidate(k); return g(k, r); }; })(payReplaceAll); payAppend = (function (g) { return function (k, r) { payInvalidate(k); return g(k, r); }; })(payAppend);`, s);
  s.go = (fn, b) => { s.LOG.length = 0; vm.runInContext('PAY_READ_CACHE={}; PAY_RAW_CACHE={}; PAY_SS_CACHE={}; PAY_CLOCK_CACHE={}; PAY_CLOCK_MISSING={};', s); return s.post(fn, b); };
  return s;
};
/** 三個會新增編號的入口，結果統一成 ok（有加）／ask（問、沒加）／block（擋、沒加）。名冊上新人自己那列 boot、sync 一定要有 */
const ENTRY = {
  手動存檔: (s) => { const r = s.go('handlePayrollMasterSet', { master: J(s.__DATA.master.concat([nwH()])) }); return r.ok ? 'ok' : { emp_reused: 'block', rename_confirm: 'ask' }[r.error] || r.error; },
  從名冊建立: (s) => { const r = s.go('handlePayrollBootstrap'); return r.ok ? (r.added ? 'ok' : 'none') : { emp_reused: 'block', rename_confirm: 'ask' }[r.error] || r.error; },
  自動同步: (s) => { const r = s.go('handlePayrollMasterSet', { mode: 'autosync', roster: { store: ST, staff: [{ emp_id: 'X', emp_no: 'N2', name: NEW, state: 'active', title: 'pt', hire_date: '2027-02-15', last_day: '' }] } }).autosync, m = r && (r.flags[0] || {}).msg || '';
    return !r ? 'error' : r.added.length ? 'ok' : /請確認是不是同一個人/.test(m) ? 'ask' : /換人請給新工號|請通知資訊部處理/.test(m) ? 'block' : 'none:' + m; },
};
/* 每一類證據怎麼放：(s, 姓名們)。有姓名的四類（假別分三張表） */
const NAMED = {
  薪資紀錄: (s, ns) => { s.__DATA.run = s.__DATA.run.concat(ns.map((n) => ({ ym: '2027-01', emp_id: 'X', name: n, store: ST, status: 'final' }))); },
  留停區間: (s, ns) => { s.__DATA.leave_span = ns.map((n) => ({ emp_id: 'X', name: n, store: ST, code: 'loa', start: '2027-01-01' })); },
  假別事件: (s, ns) => { s.__DATA.leave_event = ns.map((n) => ({ emp_id: 'X', name: n, store: ST, code: 'mar', event_date: '2027-01-03' })); },
  選舉假: (s, ns) => { s.__DATA.hol_emp = ns.map((n) => ({ ym: '2026-11', date: '2026-11-28', emp_id: 'X', name: n, store: ST })); },
  打卡名冊: (s, ns) => { s.BOOK.x.roster = ns.filter((n) => n !== NEW).map((n) => ({ emp_id: 'X', name: n, active: false })).concat(ns.indexOf(NEW) >= 0 || s.NEED ? roX : []); },
  打卡核定: (s, ns) => { s.BOOK.x.approved = [].concat(...ns.map((n, i) => ap('X', n, FEB, [5 + i], 8))); },
};
/* 查不到是誰的三類（匯款帳戶另外看：它在主檔沒有姓名的那一列上） */
const ANON = {
  工時: (s) => { s.__DATA.input = J(inpX); },
  獎金: (s) => { s.__DATA.bonus = [{ ym: FEB, emp_id: 'X', store: ST, bonus_type: 'sales', amount: 100 }]; },
  手動明細: (s) => { s.__DATA.item = [manual(FEB, 'X')]; },
};
const fresh = (en) => { const s = live([], { clock: { roster: en === '手動存檔' ? [] : roX } }); s.NEED = en !== '手動存檔'; return s; };
const myRun = (ym) => ({ ym, emp_id: 'X', name: NEW, store: ST, status: 'final' });
sec('B9 各類證據分開看：別人的紀錄不會被本人的紀錄抵銷（每一類 × 本人有／別人有／都有／都沒有 × 三個入口）', () => {
  Object.keys(ENTRY).forEach((en) => {
    const go = (...fs2) => { const s = fresh(en); fs2.forEach((g) => g(s)); const r = ENTRY[en](s); return [r, s.__DATA.master.length]; };
    Object.keys(NAMED).forEach((k) => {
      const c = NAMED[k];
      eq([go((s) => c(s, [NEW])), go((s) => c(s, [EX])), go((s) => c(s, [NEW, EX])), go((s) => c(s, [EX, NEW])), go((s) => c(s, []))],
        [['ok', 1], ['block', 0], ['block', 0], ['block', 0], ['ok', 1]], en + '｜' + k + '：本人 → 存；別人 → 擋；都有（兩種順序）→ 擋；都沒有 → 存');
      eq(go((s) => { Object.keys(NAMED).forEach((j) => NAMED[j](s, [NEW])); if (k === '薪資紀錄') s.__DATA.run.push({ ym: '2026-10', emp_id: 'X', name: EX, store: ST, status: 'final' }); else c(s, [EX, NEW]); }),
        ['block', 0], en + '｜' + k + '有別人、其他每一類都有本人 → 一樣擋');
    });
    Object.keys(ANON).forEach((k) => {
      const c = ANON[k];
      eq([go(c), go(c, (s) => s.__DATA.run.push(myRun(FEB))), go(c, (s) => s.__DATA.run.push(myRun('2026-11'))), go(c, (s) => NAMED.打卡核定(s, [NEW])), go(c, (s) => NAMED.打卡核定(s, [EX]))],
        [['ask', 0], ['ok', 1], ['ask', 0], ['ask', 0], ['block', 0]], en + '｜' + k + '（查不到是誰）：→ 問；同一個月有本人的薪資列 → 是他的、存；別的月份的薪資列 → 還是問；本人的核定 → 還是問；別人的核定 → 擋');
    });
  });
  const bank = (...fs2) => { const s = live([pt({ name: '', bank_json: BANK })]); fs2.forEach((g) => g(s)); const r = s.go('handlePayrollMasterSet', { master: [nwH()] }); return [r.error || 'ok', (r.list || []).map((x) => x.why), s.__DATA.master[0].name]; };
  eq([bank(), bank((s) => s.__DATA.run.push(myRun(FEB))), bank((s) => NAMED.打卡核定(s, [EX]), (s) => s.__DATA.run.push(myRun(FEB)))],
    [['rename_confirm', ['input'], ''], ['rename_confirm', ['input'], ''], ['emp_reused', ['approved'], '']], '手動存檔｜匯款帳戶（沒有姓名的那一列）：→ 問；有本人的薪資列 → 還是問（帳戶沒有月份）；別人的核定 → 擋');
  /* 報告的重現步驟：本人 2026-11 有薪資紀錄、舊人 2/16 核定 8 小時 */
  const s = env([], FEB, { clock: { approved: ap('X', EX, FEB, [16], 8) }, data: { run: [{ store: ST, emp_id: 'X', name: NEW, ym: '2026-11' }] } });
  const r = s.set([nwH()]), r2 = s.set([nwH()], { confirm_rename: r.sig || 'x' });
  eq([r.error, (r.list || []).map((x) => [x.why, x.old]), r2.error, s.__DATA.master.length, paid(s)], ['emp_reused', [['approved', EX]], 'emp_reused', 0, []], '報告的重現：擋、按確認也沒用，新人 0 元（改前 1,600）');
});
sec('B10 等寫鎖的時候別人改了資料：認人用的每一種資料都在鎖內重讀（三個入口）', () => {
  Object.keys(ENTRY).forEach((en) => {
    const go = (f, pre) => { const s = fresh(en); if (pre) pre(s); s.WAIT = () => f(s); const r = ENTRY[en](s); return [r, s.__DATA.master.filter((m) => m.name === NEW).length]; };
    Object.keys(NAMED).forEach((k) => eq(go((s) => NAMED[k](s, [EX])), ['block', 0], en + '｜等鎖時' + k + '多了別人的 → 擋'));
    Object.keys(ANON).forEach((k) => eq(go(ANON[k]), ['ask', 0], en + '｜等鎖時多了查不到是誰的' + k + ' → 問'));
    eq(go((s) => { s.BOOK.y = { roster: roX, approved: ap('X', EX, FEB, [16], 8) }; s.__DATA.store[0].clock_ss_id = 'y'; }), ['block', 0], en + '｜等鎖時門市換了一份打卡試算表 → 看新的那份、擋');
    eq(go((s) => { s.BOOK.x.roster = null; }), [en === '自動同步' ? 'none:沒有自動帶入：讀不到本店的打卡名冊、核定或薪資資料，這次沒辦法確認編號有沒有別人用過' : 'clock_read_failed', 0], en + '｜等鎖時名冊分頁不見了 → 不存（不當成沒人用過）');
    eq(go(() => {}), ['ok', 1], en + '｜沒有人改 → 照存');
  });
  eq((() => { const s = live([], { clock: { roster: [{ emp_id: '01', name: EX, active: false }] } }); s.WAIT = () => { s.__DATA.store[0].emp_prefix = 'X'; }; return s.go('handlePayrollMasterSet', { master: [nwH({ emp_id: 'X01' })] }).error; })(), 'emp_reused', '手動存檔｜等鎖時門市才設編號前綴 → 用新的前綴對名冊、擋');
  eq((() => { const s = fresh('從名冊建立'); s.WAIT = () => { s.BOOK.x.roster = [{ emp_id: 'X', name: NEW, active: false }]; }; const r = s.go('handlePayrollBootstrap'); return [r.ok, r.added, s.__DATA.master.length]; })(), [true, 0, 0], '從名冊建立｜等鎖時那位在名冊停用了 → 不加');
  eq((() => { const s = fresh('自動同步'); s.WAIT = () => { s.BOOK.x.roster = [{ emp_id: 'X', name: NEW, active: false }]; }; return [ENTRY.自動同步(s), s.__DATA.master.length]; })(), ['none:沒有自動帶入：本店打卡名冊的 X 已停用', 0], '自動同步｜等鎖時那位在名冊停用了 → 不加');
  eq((() => { const s = live([pt({ name: EX, hire_date: '2026-03-01' })], { clock: { roster: [{ emp_id: 'X', name: EX }] } }); s.WAIT = () => { s.__DATA.master = []; }; const r = s.go('handlePayrollMasterSet', { master: [nwH()] }); return [r.error, s.__DATA.master.length]; })(), ['emp_reused', 0], '手動存檔｜等鎖時舊人那一列被刪了 → 鎖內才變成新編號，當場讀打卡端、擋');
  const s0 = env([], FEB); inLock(s0, () => { s0.__CLOCK[ST].approved = ap('X', EX, FEB, [16], 8); });
  eq([s0.set([nwH()]).error, paid(s0)], ['emp_reused', []], '報告的重現：等鎖時補進舊人 8 小時核定 → 擋，新人 0 元（改前 1,600）');
});
sec('B10 讀表次數：沒有新編號的存檔跟改動前完全一樣；要認人才多讀，而且全在鎖內', () => {
  const BASE = require('./helpers/strip-dup-empid')(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8'));
  const P1 = pt({ emp_id: 'P1', name: '測試甲', hire_date: '2026-03-01' }), ro = [{ emp_id: 'P1', name: '測試甲', active: true }];
  const staffP = (x) => ({ mode: 'autosync', roster: { store: ST, staff: [Object.assign({ emp_id: 'P1', emp_no: 'N1', name: '測試甲', state: 'active', title: 'pt', hire_date: '2026-03-01', last_day: '' }, x)] } });
  const both = (fn, b, o) => [undefined, BASE].map((src) => { const s = live([P1], Object.assign({ clock: { roster: ro } }, o, { src: src || o && o.src })); const r = s.go(fn, b); return [r.ok, s.LOG.slice(), JSON.stringify(s.__DATA.master)]; });
  const [a, b] = both('handlePayrollMasterSet', { master: [Object.assign({}, P1, { wage: 210 })] });
  eq([a, a[1]], [b, ['*master']], '一般存檔（改時薪）：讀的表、順序、寫入跟改動前相同');
  const [c, d] = both('handlePayrollMasterSet', { master: [P1, pt({ emp_id: 'P2', name: '測試乙' })] });
  eq([c[0], c[1], d[1]], [true, ['*master', '*store', '*open:x', '*打卡.roster', '*打卡.approved', '*run', '*leave_span', '*leave_event', '*hol_emp', '*input', '*bonus', '*item', '*xmap'], ['*master']], '有新編號的存檔：多讀 11 張表（打卡表開 1 次），都在鎖內、各 1 次');
  const [e, f] = both('handlePayrollBootstrap', {}, { clock: { roster: ro } });
  eq([e, e[1].filter((x) => x[0] === '*')], [f, []], '從名冊建立、沒有人要加：跟改動前相同、不進鎖');
  const [g, h] = both('handlePayrollMasterSet', staffP({}));
  eq(g, h, '自動同步、沒有要改：跟改動前相同');
  const [i, j] = both('handlePayrollMasterSet', staffP({ last_day: '2027-03-31' })), cut = i[1].slice(); cut.splice(cut.indexOf('*store'), 1);
  eq([i[0], cut, i[2]], [true, j[1], j[2]], '自動同步、只改離職日：鎖內多讀 1 次門市設定，其他相同');
});
/* ══ 外部審查第 3 輪（2027-01-02）B12：打卡對照 ══
 * 手算：舊人只在央廚支援過 2/3 一天、核定 8 小時；時薪 200 → 對照還掛在舊人身上時，把 X 給新人＝新人領 8×200＝1,600，應該是 0。 */
const xm = (no, acct, id, o) => Object.assign({ emp_no: no, pay_store: ST, acct_store: acct, emp_id: id, not_support: '', synced_at: '2027-02-20T00:00:00+08:00', state: 'confirmed', acct_only: '' }, o);
const pair = (no, o) => [xm(no, ST, 'X'), xm(no, 'CF', 'C9', o)];   // 本店帳號 X＋央廚支援帳號 C9
const xwOn = (s, xmap, who) => {
  s.__DATA.store[0].support_group = 'sxl';
  s.__DATA.store.push({ code: 'CF', name: '央廚', clock_ss_id: 'cf', emp_prefix: '', support_group: 'sxl', active: 'true' }, { code: 'HQB', name: '別品牌', clock_ss_id: 'hqb', emp_prefix: '', support_group: 'other', active: 'true' },
    { code: 'TWIN', name: '同一份打卡表', clock_ss_id: 'x', emp_prefix: '', support_group: 'sxl', active: 'true' });
  const book = (a) => ({ roster: [], approved: a, events: [], requests: [], leave: [] });
  s.BOOK.cf = book(ap('C9', who || EX, FEB, [3], 8)); s.BOOK.hqb = book([]);
  ['events', 'requests', 'leave', 'approved'].forEach((k) => { s.BOOK.x[k] = s.BOOK.x[k] || []; });
  s.__DATA.xmap = J(xmap); return s;
};
sec('B12 打卡對照掛在誰身上（三個入口 × 對照是舊人的／新人自己的／沒有）', () => {
  const go = (en, xmap, f) => { const s = xwOn(fresh(en), xmap); if (f) f(s); const r = ENTRY[en](s); return [r, s.__DATA.master.length]; };
  const OK = ['ok', 1], ASK = ['ask', 0], BLOCK = ['block', 0];
  const T = [   // [情況, 對照, 手動存檔／名冊建立（不知道同仁工號）, 自動同步（知道是 N2）]
    ['沒有對照', [], OK, OK],
    ['對照是舊人 E1 的、有央廚支援帳號', pair('E1'), ASK, BLOCK],
    ['對照是舊人 E1 的、沒有支援帳號（不會帶錢進來）', [xm('E1', ST, 'X')], OK, BLOCK],
    ['對照是新人 N2 自己的、沒有支援帳號（一般人）', [xm('N2', ST, 'X')], OK, OK],
    ['對照是新人 N2 自己的、有支援帳號（正常新人）', pair('N2'), ASK, OK],
    ['E1、N2 都掛在 X', pair('E1').concat(pair('N2')), ASK, BLOCK],
    ['別人 E1 的對照，跟 X 無關', [xm('E1', ST, 'Y'), xm('E1', 'CF', 'C9')], OK, OK],
    ['別家店也有編號 X（E1 的央廚帳號剛好叫 X）', [xm('E1', ST, 'Y'), xm('E1', 'CF', 'X')], OK, OK],
    ['新人自己的，支援帳號是總部鏡像／個人例外（not_support）', pair('N2', { not_support: 'true' }), OK, OK],
    ['新人自己的，另一個帳號在共用同一份打卡表的門市', [xm('N2', ST, 'X'), xm('N2', 'TWIN', 'X')], OK, OK],
    ['新人自己的，支援帳號還沒確認（suggested）', pair('N2', { state: 'suggested' }), OK, OK],
    ['舊人的，只是給打卡店看的提醒列（acct_only）', pair('E1').map((r) => Object.assign(r, { acct_only: 'true' })), OK, OK],
    ['舊人的，支援帳號在別品牌', [xm('E1', ST, 'X'), xm('E1', 'HQB', 'H1')], ASK, BLOCK],
    ['新人自己的，工號大小寫、前後空白不同', pair(' n2 '), ASK, OK],
  ];
  T.forEach(([t, xmap, m, a]) => eq([go('手動存檔', xmap), go('從名冊建立', xmap), go('自動同步', xmap)], [m, m, a], t));
  Object.keys(ENTRY).forEach((en) => {
    const wait = (f, xmap) => go(en, xmap || [], (s) => { s.WAIT = () => f(s); }), hit = en === '自動同步' ? BLOCK : ASK;
    eq(wait((s) => { s.__DATA.xmap = J(pair('E1')); }), hit, en + '｜等寫鎖時對照才同步進來（舊人的）→ 看新的那份');
    eq(go(en, pair('E1'), (s) => { NAMED.打卡核定(s, [EX]); }), BLOCK, en + '｜本店核定也是舊人的 → 照舊擋（對照不會把擋變成問）');
  });
  eq(wait2(), [['ok', 1], ['block', 0]], '手動存檔、名冊建立：等寫鎖時對照拿掉了 → 照存；自動同步在鎖外就看到是別人的 → 這次不帶入，下次開頁再試');
  function wait2() { const f = (s) => { s.WAIT = () => { s.__DATA.xmap = []; }; }; return [go('手動存檔', pair('E1'), f), go('自動同步', pair('E1'), f)]; }
  eq((() => { const s = xwOn(live([pt({ name: '', hire_date: '' })]), pair('E1')); return [s.go('handlePayrollMasterSet', { master: [nwH()] }).error, xwOn(live([]), pair('E1')).go('handlePayrollMasterSet', { master: [nwH({ name: '' })] }).error]; })(), ['rename_confirm', 'emp_reused'], '主檔那一列沒有姓名、這次填上 → 問；新編號沒填姓名 → 擋');
});
sec('B12 問過之後、訊息、操作紀錄、金額', () => {
  const s = xwOn(live([]), pair('E1')), r = s.go('handlePayrollMasterSet', { master: [nwH()], operator: '會計甲' });
  eq([r.error, r.list.map((x) => x.why), /編號 X「新人」：打卡對照裡這個編號是同仁工號 E1（另有 央廚 的支援帳號）.*請對一下這位的同仁工號/.test(r.message), s.__DATA.master.length, s.__DATA.audit.length], ['rename_confirm', ['xmap'], true, 0, 0], '手動存檔：問的話寫出同仁工號與哪一家店，主檔沒動');
  s.__DATA.xmap = J(pair('E3'));
  eq(s.go('handlePayrollMasterSet', { master: [nwH()], confirm_rename: r.sig }).error, 'rename_confirm', '問完之後對照換成掛在 E3 → 舊的確認不算數，再問一次');
  s.__DATA.xmap = J(pair('E1'));
  const r2 = s.go('handlePayrollMasterSet', { master: [nwH()], confirm_rename: r.sig, operator: '會計甲' });
  eq([r2.ok, s.__DATA.master.length, s.__DATA.audit.map((a) => [a.action, a.operator, /同仁工號 E1/.test(a.reason)])], [true, 1, [['master_rename', '會計甲', true]]], '確認是同一個人 → 存、留紀錄寫出同仁工號');
  eq(s.go('handlePayrollCalc', { ym: FEB }).results.map((x) => [x.name, x.support_hours, x.net]), [['新人', 8, 1600]], '確認之後（真的是同一個人）支援 8 小時照帶：8×200＝1,600');
  const n = xwOn(live([]), pair('E1')); n.go('handlePayrollMasterSet', { master: [nwH()] });
  eq([n.__DATA.master.length, (n.go('handlePayrollCalc', { ym: FEB }).results || []).length], [0, 0], '沒有確認 → 沒有人領到那 8 小時（973ab21：新人 1,600）');
  const two = xwOn(live([], { data: { input: inpX } }), pair('E1')).go('handlePayrollMasterSet', { master: [nwH()] });
  eq([two.error, two.list.map((x) => x.why)], ['rename_confirm', ['input', 'xmap']], '工時查不到是誰、對照又是 E1 → 一次問完兩項');
  const a = xwOn(fresh('自動同步'), pair('E1')).go('handlePayrollMasterSet', { mode: 'autosync', roster: { store: ST, staff: [{ emp_id: 'X', emp_no: 'N2', name: NEW, state: 'active', title: 'pt', hire_date: '2027-02-15', last_day: '' }] } }).autosync;
  eq([a.flags.map((f) => f.code), /編號 X 是同仁工號 E1（另有 央廚 的支援帳號），這位的同仁工號是 N2：換人請給新工號/.test(a.flags[0].msg)], [['new_blocked'], true], '自動同步：列待確認、寫出兩個同仁工號');
});
sec('B12 已經存進去的（改動前存的，或存了之後對照才確認）：金額照舊、開頁提醒；沒有問題的人回應與讀表都不變', () => {
  const BASE = require('./helpers/strip-dup-empid')(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8'));
  const run = (xmap, who, src) => { const s = xwOn(live([nwH()], { src }), xmap, who); const c = s.go('handlePayrollCalc', { ym: FEB }), cl = s.LOG.slice(), m = s.go('handlePayrollMonth', { ym: FEB }), ml = s.LOG.slice(); const f = lockAll(s, FEB); return { c, cl, m, ml, f, net: s.__DATA.run.map((x) => [x.name, x.net, x.status]) }; };
  const o = run(pair('E1'), EX), o0 = run(pair('E1'), EX, BASE);
  eq([o.net, o.f.ok, o.m.emp_name_diff, o0.net], [[['新人', 1600, 'final']], true, [{ emp_id: 'X', name: NEW, seen: ['舊人（央廚 支援）'] }], [['新人', 1600, 'final']]], '試算、鎖定照舊（只提醒、不擋）；開頁列出「舊人（央廚 支援）」');
  eq([o.ml, o.cl], [o0.ml, o0.cl], '有提醒的那次：開頁、試算讀的表跟改動前相同（提醒不多讀）');
  [['支援帳號是他自己的', pair('N2'), NEW], ['姓名只差全形空白', pair('N2'), '新　人'], ['沒有對照', [], EX], ['not_support（沒有帶時數進來）', pair('N2', { not_support: 'true' }), EX]].forEach(([t, xmap, who]) => {
    const a = run(xmap, who), b = run(xmap, who, BASE);
    eq([JSON.stringify(a.m) === JSON.stringify(b.m), JSON.stringify(a.c) === JSON.stringify(b.c), a.net, a.ml, 'emp_name_diff' in a.m], [true, true, b.net, b.ml, false], t + '：試算、開頁的回應、金額、讀表跟改動前逐字相同，沒有提醒');
  });
});
sec('B12 對照證據跟「時數真的帶給誰」同一套判斷：隨機對照 2,000 組，會帶時數給 X 的一定認得出來', () => {
  let sd = 20270102; const rnd = (k) => { sd = (sd * 1103515245 + 12345) % 2147483648; return Math.floor(sd / 65536) % k; }, pk = (a) => a[rnd(a.length)];
  const s = xwOn(live([nwH()]), []); let paidN = 0, miss = 0, quiet = 0;
  for (let i = 0; i < 2000; i++) {
    const rows = []; for (let j = 0, n = 2 + rnd(5); j < n; j++) rows.push(xm(pk(['E1', 'E1', 'N2']), pk([ST, ST, 'CF', 'CF', 'TWIN', 'HQB']), pk(['X', 'X', 'C9', 'Y']), { pay_store: pk([ST, ST, ST, 'CF']), state: pk(['confirmed', 'confirmed', '', 'suggested']), not_support: pk(['', '', 'true']), acct_only: pk(['', '', '', 'true']) }));
    s.__DATA.xmap = rows; s.BOOK.cf.approved = ap('C9', EX, FEB, [3], 8).concat(ap('X', EX, FEB, [4], 8), ap('Y', EX, FEB, [5], 8));
    vm.runInContext('PAY_READ_CACHE={}; PAY_RAW_CACHE={}; PAY_SS_CACHE={}; PAY_CLOCK_CACHE={}; PAY_CLOCK_MISSING={};', s);
    const ent = s.call('paySupportAuto_', FEB, ST, false).byEmp.X, h = ent ? ent.stores.reduce((t, x) => t + x.hours, 0) : 0;
    const ev = J(s.call('payEmpXmapOf_', ST, 'X')).some((x) => x.sup.length);
    if (h > 0) { paidN++; if (!ev) miss++; } else if (!ev) quiet++;
  }
  eq([miss, paidN > 50, quiet > 50], [0, true, true], '會帶時數（' + paidN + ' 組）漏認 0；不會帶、也不會問的 ' + quiet + ' 組');
});
sec('N7 試算：算的時候名單才變成兩列同編號 → 不寫草稿', () => {
  [['2026-09', '2026-10-05'], ['2026-11', '2026-12-05'], ['2026-12', '2027-01-05'], [FEB, '2027-03-05']].forEach(([ym, today]) => {   // 2026-11 以前那把鎖原本不重讀主檔
    const P0 = pt({ name: NEW, hire_date: '2026-03-01' });
    [['同編號', pt({ name: EX, hire_date: '2026-03-01' })], ['編號空白', pt({ emp_id: '', name: '測試丁', hire_date: '2026-03-01' })]].forEach(([t2, row]) => {
      const s = env([P0], ym, { today }); inLock(s, () => s.__DATA.master.push(J(row)));
      const r = s.post('handlePayrollCalc', { ym });
      eq([r.ok, r.error, s.__DATA.run.length, s.__DATA.item.length], [false, 'master_dup_emp', 0, 0], ym + ' ' + t2 + '：回 master_dup_emp、薪資列與明細都沒寫（改前成功寫入 1 列）');
      s.__DATA.master.pop();
      eq([s.post('handlePayrollCalc', { ym }).ok, s.__DATA.run.length], [true, 1], ym + ' ' + t2 + '：改好之後照常試算');
    });
    /* 讀取層用真的快取：鎖內讀的是新的那份；次數寫死 */
    const s = live([P0], { today }); s.WAIT = () => s.__DATA.master.push(J(pt({ name: EX, hire_date: '2026-03-01' })));
    eq([s.go('handlePayrollCalc', { ym }).error, s.__DATA.run.length], ['master_dup_emp', 0], ym + '（真的快取）：不拿鎖外讀過的那份主檔');
    const BASE = require('./helpers/strip-dup-empid')(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8'));
    const logOf = (src) => { const x = live([P0], { today, src }); x.go('handlePayrollCalc', { ym }); return x.LOG.slice(); }, a = logOf(), b = logOf(BASE), n = (L) => L.filter((y) => y === '*master').length, cut = a.slice();
    if (ym < '2026-12') cut.splice(cut.indexOf('*master'), 1);
    eq([n(a), n(b), cut], [1, ym < '2026-12' ? 0 : 1, b], ym + ' 讀表：' + (ym < '2026-12' ? '鎖內多讀一次主檔，其他' : '次數、順序') + '跟改動前相同');
  });
});
sec('被擋的訊息選哪一句（打卡名冊不算歷史）：歷史只有舊人＝請給新工號、打卡端一起換；歷史新舊姓名都有＝請通知資訊部', () => {
  const run = (n, ym) => ({ ym, emp_id: 'X', name: n, store: ST, status: 'final' }), IT = /有不同姓名（「(新人|舊人)」和「(新人|舊人)」.*請通知資訊部處理，先不要改姓名，也不要自己另給編號/;
  const NEWID = /換人請給新工號/, TIP = /編號 X 的打卡帳號也要一起換成新編號，否則出勤帶不到/, BACK = /請改成跟原本一樣/;
  const kind = (m) => [IT.test(m) && 'IT', NEWID.test(m) && '新工號', TIP.test(m) && '打卡一起換', BACK.test(m) && '改回原本'].filter(Boolean).join('＋');
  const MSG = {   // [錯誤碼, 種類, 哪一類, 主檔列數]
    手動存檔: (s, name) => { const r = s.go('handlePayrollMasterSet', { master: [nwH(name ? { name } : {})] }); return [r.error, kind(r.message || ''), (r.list || []).map((x) => x.why).join(), s.__DATA.master.length]; },
    從名冊建立: (s) => { const r = s.go('handlePayrollBootstrap'); return [r.error, kind(r.message || ''), (r.list || []).map((x) => x.why).join(), s.__DATA.master.length]; },
    自動同步: (s) => { const a = s.go('handlePayrollMasterSet', { mode: 'autosync', roster: { store: ST, staff: [{ emp_id: 'X', emp_no: 'N2', name: NEW, state: 'active', title: 'pt', hire_date: '2027-02-15', last_day: '' }] } }).autosync, f = a.flags[0] || {}; return [f.code, kind(f.msg || ''), '', s.__DATA.master.length]; },
  };
  const HIST = { 薪資紀錄: 'run', 留停區間: 'leave', 假別事件: 'leave', 選舉假: 'leave', 打卡核定: 'approved' };
  const mk = (...fs2) => { const s = live([], { clock: { roster: roX } }); s.NEED = true; fs2.forEach((g) => g(s)); return s; };
  Object.keys(MSG).forEach((en) => {
    const e = en === '自動同步' ? 'new_blocked' : 'emp_reused', y = (w) => (en === '自動同步' ? '' : w);
    Object.keys(HIST).forEach((k) => {
      const c = NAMED[k];
      eq([MSG[en](mk((s) => c(s, [EX]))), MSG[en](mk((s) => c(s, [EX, NEW]))), MSG[en](mk((s) => c(s, [NEW, EX])))],
        [[e, '新工號＋打卡一起換', y(HIST[k]), 0], [e, 'IT', y(HIST[k]), 0], [e, 'IT', y(HIST[k]), 0]], en + '｜' + k + '：只有舊人、名冊是新人 → 給新工號＋打卡端一起換；新舊都有（兩種順序）→ 通知資訊部');
    });
    eq(MSG[en](mk((s) => NAMED.薪資紀錄(s, [EX]), (s) => NAMED.打卡核定(s, [NEW]))), [e, 'IT', y('run'), 0], en + '｜薪資紀錄是舊人、核定是新人（分在兩類）→ 一樣是新舊都有');
    eq(MSG[en](mk((s) => NAMED.薪資紀錄(s, [NEW]), (s) => NAMED.打卡名冊(s, [EX]))), [e, '新工號＋打卡一起換', y('clock'), 0], en + '｜歷史只有本人、名冊另外還有舊人 → 名冊不算歷史，不是「新舊都有」那句');
  });
  /* 手動存檔：名冊上不是這個人 → 不提打卡端；送舊姓名也擋、送第三個人是換人 */
  const set = (ro, name, ...fs2) => { const s = live([], { clock: { roster: ro } }); fs2.forEach((g) => g(s)); return MSG.手動存檔(s, name); }, both = (s) => NAMED.薪資紀錄(s, [EX, NEW]), old = (s) => NAMED.薪資紀錄(s, [EX]);
  eq([set([], NEW, old), set([], NEW, both), set([], EX, both), set([], '第三人', both)],
    [['emp_reused', '新工號＋改回原本', 'run', 0], ['emp_reused', 'IT', 'run', 0], ['emp_reused', 'IT', 'run', 0], ['emp_reused', '新工號＋改回原本', 'run', 0]], '手動存檔、名冊上沒有這個編號：只有舊人 → 給新工號；新舊都有，送哪一個姓名都是通知資訊部；送第三個人 → 給新工號');
  /* 名冊上有第三個人：通知資訊部那句寫的是歷史裡的那個人，不是名冊上的 */
  const th = live([], { clock: { roster: [{ emp_id: 'X', name: '測試丙', active: true }], approved: ap('X', EX, FEB, [5], 8).concat(ap('X', NEW, FEB, [6], 8)) } }).go('handlePayrollMasterSet', { master: [nwH()] });
  eq([th.list[0].why, th.list[0].old, /「新人」和「舊人」/.test(th.message)], ['clock', '測試丙', true], '名冊上是第三個人 → why、old 不變，句子寫歷史裡的兩個姓名');
  /* 主檔上那一列就是舊人（離職）、直接改成新人：沒讀名冊，用「如果」 */
  const lf = env([exP({ leave_date: '2027-01-31' })], FEB, { clock: { roster: roX } }).set([nwP()]);
  eq([lf.error, lf.list[0].why, /換人請給新工號/.test(lf.message), /打卡帳號如果已經用了這個編號，也要一起換成新編號/.test(lf.message)], ['emp_reused', 'left', true, true], '離職那一列直接改成新人 → 給新工號、提醒打卡帳號');
  const m =env([A({ emp_id: 'Y' })], FEB, { data: { run: [run(EX, '2026-11'), run(NEW, '2026-12')] } }).set([A({ emp_id: 'Y', name: '測試乙', hire_date: '2027-02-01' }), nwH()]);
  eq([m.cells, IT.test(m.message), /編號 Y 原本是「測試甲」/.test(m.message)], [['Y', 'X'], true, true], '同一批兩種都有 → 兩句都講');
});
sec('自動同步：同一份名單裡同一個編號有兩筆（F1）→ 兩筆都不帶入，不相干的新人照常', () => {
  const two = (a, b) => [staff(Object.assign({ name: '測試乙' }, a)), staff(Object.assign({ name: '測試丙', emp_no: 'N3' }, b)), staff({ emp_id: 'Y', name: '測試丁', emp_no: 'N4' })];
  const go = (list, o) => {
    o = o || {};
    const s = env([], MAR, { prefix: o.prefix, clock: { roster: o.roster || [{ emp_id: 'X', name: '測試乙', active: true }, { emp_id: 'Y', name: '測試丁', active: true }] } });
    if (o.noClock) vm.runInContext('payHasClock=function(){return false;};', s);
    const r = s.sync(list).autosync, r2 = s.sync(list).autosync;   // 再開一次頁也不會補進去
    return [r.added.map((x) => x.emp_id), r.flags.map((f) => f.code + ':' + f.emp_id), r2.added.length, s.__DATA.master.map((m) => m.emp_id + m.name), /有 \d 筆都是編號 .*換人請給新工號/.test((r.flags[0] || {}).msg || '')];
  };
  const W = [['Y'], ['new_blocked:X', 'new_blocked:X'], 0, ['Y測試丁'], true];
  eq(go(two(), { noClock: true }), W, '沒連打卡的店、兩人不同名 → 兩筆都不帶入（改前兩列都寫進主檔）');
  eq(go(two({}, { name: '測試乙' }), { noClock: true }), W, '沒連打卡的店、同名兩筆 → 一樣不帶入');
  eq(go(two({}, { name: '測試乙' })), W, '有打卡的店、同名兩筆 → 不帶入（改前寫成兩列、整店不能試算）');
  eq(go(two()), W, '有打卡的店、不同名 → 兩筆都不帶入');
  eq(go(two({ state: 'left', last_day: '2027-03-02' }, {}), { noClock: true }), [['Y'], ['new_blocked:X'], 0, ['Y測試丁'], true], '名單裡前一位已離職、同編號給了新人 → 新人不帶入');
  eq(go(two({ emp_id: '01' }, { emp_id: 'HQ-01' }), { noClock: true, prefix: 'HQ-' }), [['Y'], ['new_blocked:01', 'new_blocked:HQ-01'], 0, ['Y測試丁'], true], '一筆有店別前綴、一筆沒有＝同一個編號');
  eq(go(two({ emp_id: '' }, { emp_id: ' ' }), { noClock: true }).slice(0, 4), [['Y'], ['no_clock_id:', 'no_clock_id:'], 0, ['Y測試丁']], '兩筆都沒有編號 → 照舊列「還沒有打卡編號」，不寫入');
  eq(go(two({}, { emp_id: 'Z' }), { noClock: true }).slice(0, 4), [['X', 'Z', 'Y'], [], 0, ['X測試乙', 'Z測試丙', 'Y測試丁']], '編號都不同 → 三位照常帶入');
});
sec('從打卡名冊建立、整批存檔：同一批裡同編號兩筆（F1 的另外兩個入口）', () => {
  [['同名', '測試乙'], ['不同名', '測試丙']].forEach(([t, n2]) => {
    const s = env([], MAR, { clock: { roster: [{ emp_id: 'X', name: '測試乙', active: true }, { emp_id: 'X', name: n2, active: true }, { emp_id: 'Y', name: '測試丁', active: true }] } }); vm.runInContext('ensurePayrollSheets=function(){};', s);
    const r = s.post('handlePayrollBootstrap', {});
    eq([r.ok, r.error, s.__DATA.master.length], [false, 'master_dup_emp', 0], '名冊兩列同編號、' + t + ' → 整批不帶入');
    const s2 = env([], MAR, {}), r2 = s2.set([pt({ name: '測試乙' }), pt({ name: n2 }), pt({ emp_id: 'Y', name: '測試丁' })]);
    eq([r2.ok, r2.error, s2.__DATA.master.length], [false, 'master_dup_emp', 0], '整批存檔兩列同編號、' + t + ' → 整批不存');
  });
  const s3 = env([], MAR, { clock: { roster: [{ emp_id: '', name: '測試乙', active: true }, { emp_id: ' ', name: '測試乙', active: true }] } }); vm.runInContext('ensurePayrollSheets=function(){};', s3);
  eq([s3.post('handlePayrollBootstrap', {}).error, s3.__DATA.master.length], ['master_dup_emp', 0], '名冊編號空白 → 不帶入');
  eq([s3.set([pt({ emp_id: '', name: '測試乙' }), pt({ emp_id: ' ', name: '測試乙' })]).ok, s3.__DATA.master.length], [false, 0], '整批存檔編號空白 → 不存');
});
sec('加班月表：同名跨店、有店算不出來（F2）→ 失敗那家店的人不變少，別家同名的人不被誤擋', () => {
  const C = { A: ST, B: 'CF', D: 'MZTJS' }, N = '測試甲', JUDGE = restBox();
  /* w＝{店:{編號:[這一期時數, 今天 R 休／W 班, 姓名（沒寫＝測試甲）]}}；fail＝這天名單多一列同編號的店（走真的試算擋）。一家店一張分頁 */
  const world = (src) => {
    const s = env([], MAR, { src, today: '2027-03-09', data: { store: Object.values(C).map((code) => ({ code, name: code, clock_ss_id: 'x' + code, emp_prefix: '', active: 'true' })).concat([{ code: 'HQX', name: '沒打卡的店', clock_ss_id: '', emp_prefix: '', active: 'true' }]) } });
    s.__OT = {}; s.__W = {};
    vm.runInContext(`payHasClock=function(c){return c!=='HQX';};
      payClockSS=function(code){ var t=__OT[code]=__OT[code]||[]; var sh={ getLastRow:function(){var n=t.length; while(n&&t[n-1].every(function(v){return v==='';}))n--; return n;}, getLastColumn:function(){return t.length?7:0;},
        getMaxRows:function(){return 1000;}, insertRowsAfter:function(){}, getRange:function(r,c,h,w){ return { setNumberFormat:function(){},
          getValues:function(){ return t.slice(r-1,r-1+h).map(function(x){return x.slice(c-1,c-1+w);}); }, setValues:function(v){ v.forEach(function(x,i){ t[r-1+i]=x.slice(); }); } }; } }; return { getSheetByName:function(){return sh;} }; };
      handlePayrollCalc=(function(g){ return function(b){ if(__W.fail.indexOf(b.store)>=0){ if(__W.hard) return {ok:false,error:'x'}; var e=g(b); if(!e.ok) return e; }
        var o=__W.w[b.store]||{}, sc={}; return { ok:true, _sched:sc, _hol:[], results:Object.keys(o).map(function(id){ sc[id]={}; sc[id][__TODAY]={t:o[id][1]}; var dd={}; dd['2027-03-02']=b.ym==='2027-03'?o[id][0]:0;
          return { name:o[id][2]||'測試甲', emp_id:id, is_full_time:true, ot_info:{ot_h:o[id][0]}, _ot_days:dd }; }) }; }; })(handlePayrollCalc);`, s);
    s.day = (d, w, fail, hard) => {   // hard＝不靠名單重複，直接讓那幾家試算失敗（改動前的版本沒有重複檢查）
      fail = fail || [];
      s.__TODAY = d; s.__NOW = Date.parse(d + 'T09:00:00+08:00'); s.__W = J({ w, fail, hard: !!hard });
      const ms = [];
      Object.keys(w).forEach((st) => Object.keys(w[st]).forEach((id) => { ms.push(pt({ emp_id: id, store: st, name: w[st][id][2] || N })); if (fail.indexOf(st) >= 0) ms.push(pt({ emp_id: id, store: st, name: '測試乙' })); }));
      s.__DATA.master = J(ms);
      s.last = J(s.call('payOtMonthSync_'));
      return s;
    };
    /* 分頁上測試甲那列：[時數, 休息日, 還沒上班就打上班卡會不會被擋] */
    s.at = (code) => { const r = J(s.__OT[code]).slice(1).filter((x) => x[0] === N)[0]; if (!r) return null; const rest = r[3] === s.__TODAY && r[2] === 'TRUE', j = JUDGE({ h: Number(r[1]), rest }, Date.parse(s.__TODAY + 'T09:00:00+08:00')); return [Number(r[1]), rest, !!(j && !j.warn)]; };
    s.all = () => [s.at(C.A), s.at(C.B), s.at(C.D)];
    return s;
  };
  const A = (h, k) => ({ A1: [h, k || 'W'] }), B = (h, k) => ({ B1: [h, k || 'W'] });
  let s = world().day('2027-03-09', { [C.A]: A(30), [C.B]: B(0) });
  eq(s.at(C.A), [30, false, false], '兩家店都算得出來：A 店的甲 30');
  s.day('2027-03-10', { [C.A]: A(30), [C.B]: B(0) }, [C.A]);
  eq([s.last.errors, s.at(C.A), s.at(C.B)], [[ST], [30, false, false], [0, false, false]], 'A 店算不出來：A 店分頁仍是 30（改前變 0）；B 店分頁是 B 店自己的 0');
  s.day('2027-03-11', { [C.A]: A(30), [C.B]: B(2) }, [C.A]);
  eq([s.at(C.A), s.at(C.B)], [[30, false, false], [2, false, false]], '連續第二天算不出來：還是 30');
  s.day('2027-03-12', { [C.A]: A(33), [C.B]: B(2) });
  eq(s.all(), [[35, false, false], [35, false, false], [35, false, false]], '改好之後：回到照舊的同名合計 33＋2');
  s = world().day('2027-03-09', { [C.A]: A(39), [C.B]: B(8) }).day('2027-03-10', { [C.A]: A(39), [C.B]: B(8, 'R') }, [C.A]);
  eq([s.at(C.A), s.at(C.B)], [[47, false, false], [8, true, false]], 'B8 原情境（舊合計 47、B 店的甲今天休息）：B 店分頁 8 小時、不擋；A 店分頁留 47、不拿 B 的休息日來擋');
  s = world().day('2027-03-09', { [C.A]: A(30), [C.D]: { D1: [12, 'W'] }, [C.B]: B(5) }).day('2027-03-10', { [C.A]: A(30), [C.D]: { D1: [12, 'W'] }, [C.B]: B(6, 'R') }, [C.A, C.D]);
  eq([s.last.errors.length, s.all()], [2, [[47, false, false], [6, true, false], [47, false, false]]], '三店兩店算不出來：兩家失敗的店都留 47；算得出來的那家是自己的 6');
  s = world().day('2027-03-09', { [C.A]: A(30), [C.D]: { D1: [12, 'W'] }, [C.B]: {} }).day('2027-03-10', { [C.A]: A(30), [C.D]: { D1: [12, 'W'] }, [C.B]: {} }, [C.A, C.D]);
  eq(s.all(), [[42, false, false], [42, false, false], [42, false, false]], '三店兩店算不出來、第三家沒有同名的人：三張分頁都留 42');
  s = world().day('2027-03-09', { [C.A]: { X: [30, 'W'] }, [C.B]: { X: [10, 'W'] }, [C.D]: { D1: [1, 'W'] } }).day('2027-03-10', { [C.A]: { X: [30, 'W'] }, [C.B]: { X: [12, 'R'] }, [C.D]: { D1: [1, 'W'] } }, [C.A]);
  eq(s.all(), [[41, false, false], [13, false, false], [13, false, false]], '跨店同一個人（編號相同）＋第三家另一個同名的人：失敗那家留 41；算得出來的兩家照這次算的（舊合計混了第三家那個人的，拆不開，不拿來加在他身上）');
  s = world().day('2027-03-09', { [C.A]: A(30), HQX: { Q1: [0, 'W'] } }).day('2027-03-10', { [C.A]: A(30), HQX: { Q1: [0, 'W'] } }, [C.A]);
  eq(s.all(), [[30, false, false], [30, false, false], [30, false, false]], '同名的人在沒連打卡的店（從來沒有算他）：不能因此讓 A 店的甲從表上消失');
  /* B11（第 2 輪）：A 店算不出來、B 店算得出來。改動前＝拿掉本包的版本，同樣讓 A 店失敗（hard）。
     前一天兩家都算得出來：A 店那位 47、B 店那位 b，沒有人休息 → 同名的舊合計＝47＋b。
     每格＝[時數, 休息日, 還沒上班打上班卡會被擋, 今天上滿 8 小時再打會被擋]，用打卡端真的 restOtJudge_。 */
  const SRC0 = SRC || fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8');
  const BASE = require('./helpers/strip-dup-empid')(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8'));
  const look = (x, code, nm) => {
    const r = J(x.__OT[code] || []).slice(1).filter((y) => y[0] === nm)[0]; if (!r) return null;
    const now = Date.parse(x.__TODAY + 'T18:00:00+08:00'), row = { h: Number(r[1]), rest: r[3] === x.__TODAY && r[2] === 'TRUE' }, hit = (segs) => { const j = JUDGE(row, now, segs); return !!(j && !j.warn); };
    return [row.h, row.rest, hit([]), hit([{ in: now - 9 * 3600000, out: now - 3600000 }])];
  };
  const f = false, t = true, N2 = '測試丙';
  [ // [情境, A 店編號, A 店姓名, B 店編號, B 店自己時數, B 店今天, A 店分頁, B 店分頁]
    ['同名同號', 'X', N, 'X', 0, 'R', [47, f, f, t], [0, t, f, f]],
    ['同名同號', 'X', N, 'X', 0, 'W', [47, f, f, t], [47, f, f, t]],
    ['同名同號', 'X', N, 'X', 47, 'R', [94, t, t, t], [94, t, t, t]],   // Codex 的重現
    ['同名同號', 'X', N, 'X', 47, 'W', [94, f, f, t], [94, f, f, t]],
    ['同名異號', 'A1', N, 'B1', 0, 'R', [47, f, f, t], [0, t, f, f]],
    ['同名異號', 'A1', N, 'B1', 0, 'W', [47, f, f, t], [0, f, f, f]],
    ['同名異號', 'A1', N, 'B1', 47, 'R', [94, t, t, t], [47, t, t, t]],
    ['同名異號', 'A1', N, 'B1', 47, 'W', [94, f, f, t], [47, f, f, t]],
    ['異名', 'A1', N2, 'B1', 0, 'R', [47, f, f, t], [0, t, f, f]],
    ['異名', 'A1', N2, 'B1', 0, 'W', [47, f, f, t], [0, f, f, f]],
    ['異名', 'A1', N2, 'B1', 47, 'R', [47, f, f, t], [47, t, t, t]],
    ['異名', 'A1', N2, 'B1', 47, 'W', [47, f, f, t], [47, f, f, t]],
  ].forEach(([kind, ia, na, ib, b, k, wantA, wantB]) => {
    const go = (src) => world(src).day('2027-03-09', { [C.A]: { [ia]: [47, 'W', na] }, [C.B]: { [ib]: [b, 'W'] } }).day('2027-03-10', { [C.A]: { [ia]: [47, 'W', na] }, [C.B]: { [ib]: [b, k] } }, [C.A], true);
    const x = go(SRC0), y = go(BASE), lb = 'B11 ' + kind + '、B 店自己 ' + b + ' 小時、今天' + (k === 'R' ? '休息' : '上班') + '：';
    eq([x.last.errors, look(x, C.A, na)], [[ST], wantA], lb + 'A 店（算不出來）分頁');
    eq([look(x, C.B, N), look(y, C.B, N)], [wantB, [b, k === 'R', b === 47 && k === 'R', b === 47]], lb + 'B 店（算得出來）分頁；改動前的對照');
  });
  {
    /* 隨機：三家店、同名混編號、任幾家算不出來。改動前會擋的一定還擋；「還沒上班就擋」跟改動前完全一樣；算得出來的店休息日不變、時數不變小；失敗的店時數不少於前一天 */
    let sd = 7, n = 0, raised = 0, pre = 0; const r = (k) => { sd = (sd * 1103515245 + 12345) % 2147483648; return Math.floor(sd / 2147483648 * k); }, wrong = [];
    const X = world(SRC0), Y = world(BASE), ST3 = [C.A, C.B, C.D];
    for (let i = 0; i < 400; i++) {
      const d1 = {}, d2 = {};
      ST3.forEach((c) => { d1[c] = {}; d2[c] = {}; for (let j = r(3); j > 0; j--) { const id = ['X', 'X', 'Y', 'Z'][r(4)], h = [0, 8, 20, 30, 45, 47][r(6)]; d1[c][id] = [h, 'RW'[r(2)]]; d2[c][id] = [h + [0, 0, 3][r(3)], 'RW'[r(2)]]; } });
      const fail = ST3.filter(() => r(2)); if (!fail.length) fail.push(ST3[r(3)]);
      [X, Y].forEach((x) => { x.__OT = {}; x.day('2027-03-09', d1); });
      const old = ST3.map((c) => look(X, c, N));
      [X, Y].forEach((x) => x.day('2027-03-10', d2, fail, true));
      ST3.forEach((c, q) => {
        const a = look(X, c, N), b = look(Y, c, N), bad1 = fail.indexOf(c) >= 0; n++;
        const ok = (!b || (a && a[0] >= b[0] && (!b[2] || a[2]) && (!b[3] || a[3]))) && (!!(a && a[2]) === !!(b && b[2])) && (bad1 || !b || a[1] === b[1])
          && (!bad1 || !Object.keys(d2[c]).length || !old[q] || a[0] >= old[q][0]);
        if (!ok) wrong.push([d1, d2, fail, c, a, b, old[q]]);
        if (a && (!b || a[0] > b[0])) raised++; if (b && b[2]) pre++;
      });
    }
    eq([wrong.length, wrong[0] || null, raised > 100, pre > 50], [0, null, true, true], 'B11 隨機 400 組 × 3 張分頁：不會比改動前更不擋、不會多出「還沒上班就擋」（' + n + ' 張、沿用補高 ' + raised + '、原本就擋 ' + pre + '）');
  }
  /* 沒有店失敗：逐格跟改動前相同 */
  const run = (src) => { const x = world(src); return [[30, 0, 'W', 'R'], [47, 3, 'R', 'R'], [12, 20, 'R', 'W']].map(([a, b, ka, kb], i) => { x.day('2027-03-1' + i, { [C.A]: A(a, ka), [C.B]: B(b, kb), [C.D]: { A1: [1, 'W'] } }); return [x.last, J(x.__OT)]; }); };
  eq(JSON.stringify(run(SRC0)) === JSON.stringify(run(BASE)), true, '沒有店算不出來：三天、三張分頁、回傳值逐格跟改動前相同');
});
sec('B8 加班月表沿用：同名不同人、休息日混組 → 不可誤擋打卡', () => {
  const judge = restBox();
  const B = 'CF', today = '2027-03-10', now = Date.parse(today + 'T12:00:00+08:00');
  /* A 店算不出來（名單兩列同編號），B 店算得出來：B 的「甲」今天休息、這一期 8 小時；分頁舊列 47 小時 */
  const go = (idA, bRest, bH, oldH) => {
    const s = env([pt({ emp_id: idA, name: '測試甲' }), pt({ emp_id: 'D', name: '測試丁' }), pt({ emp_id: 'D', name: '測試戊' }), pt({ emp_id: 'B1', store: B, name: '測試甲' })], MAR,
      { today, data: { store: [ST, B].map((code) => ({ code, name: code, clock_ss_id: 'x' + code, emp_prefix: '', active: 'true' })) } });
    s.__T = [['name', 'ot_h', 'rest', 'date', 'updated_at', 'period_start', 'period_end'], ['測試甲', String(oldH), 'FALSE', '2027-03-09', 'x', '2027-02-21', '2027-03-20']];
    s.__R = { bH, bRest };
    vm.runInContext(`payClockSS=function(){ var t=__T; var sh={ getLastRow:function(){return t.length;}, getLastColumn:function(){return 7;}, getMaxRows:function(){return 1000;}, insertRowsAfter:function(){},
        getRange:function(r,c,h,w){ return { setNumberFormat:function(){}, getValues:function(){ return t.slice(r-1,r-1+h).map(function(x){return x.slice(c-1,c-1+w);}); }, setValues:function(v){ v.forEach(function(x,i){ t[r-1+i]=x.slice(); }); } }; } };
        return { getSheetByName:function(){return sh;} }; };
      handlePayrollCalc=(function(g){ return function(b){ if(b.store!=='CF') return g(b); var o={}; o['2027-03-02']=b.ym==='2027-03'?__R.bH:0;
        return { ok:true, results:[{ name:'測試甲', emp_id:'B1', is_full_time:true, ot_info:{ot_h:__R.bH}, _ot_days:o }], _sched:{}, _hol:__R.bRest?['2027-03-10']:[] }; }; })(handlePayrollCalc);`, s);
    const r = J(s.call('payOtMonthSync_')), row = J(s.__T).slice(1).filter((x) => x[0] === '測試甲')[0];
    const j = judge({ h: Number(row[1]), rest: row[3] === today && row[2] === 'TRUE' }, now);
    return [r.errors, row.slice(1, 4), j && !j.warn ? j.code : null];
  };
  eq(go('A1', true, 8, 47), [[ST], ['8', 'TRUE', today], null], '同名、編號不同（別人）：用 B 店自己的 8 小時，不擋（改前 47＋休息日 → ot46）');
  eq(go('B1', true, 8, 47), [[ST], ['8', 'TRUE', today], null], '同一個人（姓名、編號都相同）、B 店自己 8、今天休息：舊的 47 不跟 B 的休息日湊成「還沒上班就擋」→ B 店分頁照這次算的');
  eq(go('B1', false, 8, 47), [[ST], ['47', 'FALSE', today], null], '同一個人、B 店今天上班：時數留 47（上滿 8 小時就擋）');
  eq(go('B1', true, 47, 8), [[ST], ['47', 'TRUE', today], 'ot46'], '同一個人、B 店自己就 47 又休息日 → 照擋（B11；以前休息日被改成 FALSE、放行）');
  eq(go('B1', true, 47, 50), [[ST], ['50', 'TRUE', today], 'ot46'], '同上、舊合計 50：時數取大的，休息日還是這次的');
  eq(go('A1', true, 47, 8), [[ST], ['47', 'TRUE', today], 'ot46'], '別人、B 店自己真的滿 46 又休息日 → 照擋（跟改動前一樣）');
});
sec('N4 改名確認後操作紀錄寫不進去 → 主檔倒回去', () => {
  const s = env([A()], MAR); const rows = [A({ name: '測試甲改' })], sig = s.set(rows).sig, b = s.snap();
  vm.runInContext('payReplaceAll=(function(g){return function(k,rows){ var old=__DATA[k]; g(k,rows); return function(){ __DATA[k]=old; }; };})(payReplaceAll); __AP=payAppend; payAppend=function(k){ if(k==="audit") throw new Error("x"); return __AP.apply(null,arguments); };', s);
  const r = s.set(rows, { confirm_rename: sig });
  eq([r.ok, r.error, /已還原/.test(r.message || ''), s.snap() === b], [false, 'audit_write_failed', true, true], '回錯、說已還原，主檔還是原本的姓名');
  vm.runInContext('payAppend=__AP;', s);
  eq([s.set(rows).error, s.set(rows, { confirm_rename: sig }).ok, s.__DATA.audit.length], ['rename_confirm', true, 1], '再存一次還是會問，成功才留一筆紀錄');
});

/* ══ 只提醒：核定列的姓名跟主檔不同 ══ */
sec('S10 只提醒：這個月核定的姓名跟主檔不同', () => {
  const s = env([nwP()], FEB, { clock: { approved: apFeb('X') } });
  const m = s.post('handlePayrollMonth', { ym: FEB });
  eq([m.emp_name_diff, !!m.run], [[{ emp_id: 'X', name: NEW, seen: [EX] }], true], '舊人那一列被直接改成新人（只剩一列）→ 開頁列出來，照常試算');
  const s2 = env([nwP()], FEB, { clock: { approved: ap('X', NEW, FEB, R(15, 20), 6).concat(ap('X', EX, '2027-01', [5], 8)) } });
  eq('emp_name_diff' in s2.post('handlePayrollMonth', { ym: FEB }), false, '別的月份不算；都相同就不帶這個欄位');
});

/* ══ 畫面：抽出來跑 ══ */
sec('S8 差異清單「重新啟用」、改姓名確認（payroll.html）', () => {
  const html = process.env.DUP_HTML ? fs.readFileSync(process.env.DUP_HTML, 'utf8') : fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
  const fn = (name) => { const a = html.search(new RegExp('\\n(async )?function ' + name + '\\(')) + 1; return html.slice(a, html.indexOf('\n}\n', a) + 3); };
  const calls = [], toasts = [], asks = [];
  const box = { console, calls, toasts, asks, ANSWER: true, RESP: [], STORE: ST, MASTER: [A()], MASTER_ST: ST, MASTER_WAIT: false, MSYNC_RUN: null, WRITING: 0, WRITE_WAITERS: [], SYNC_BUSY: false, SYNC_ITEMS: [], MGET: [],
    SAVE_UNSURE_MSG: '', loadingStop: () => false, dataStop: () => false, toast: (m) => toasts.push(m), writeFence() {}, renderEmp() {}, renderAtt() {}, vClear() {}, renderStaffSync() {}, ym: () => MAR, wakeWriteWaiters() {}, syncCurStore: () => ST, syncStoreGuard: () => true };
  vm.createContext(box);
  vm.runInContext(`const syncNorm=v=>String(v==null?'':v).replace(/[\\s　]+/g,''); const SYNC_STATE={};
    function confirm(m){asks.push(m);return ANSWER;} async function saveFX(b,l,f){return await f();}
    async function wpost(a,b){calls.push(JSON.parse(JSON.stringify(b)));return RESP.shift()||{ok:true};} async function post(){return {ok:true,master:JSON.parse(JSON.stringify(MGET))};}
    function syncAskDay(){return '2027-03-01';}
    ${fn('staffDiff')} ${fn('saveMaster')} ${fn('syncWrite')} ${fn('syncAdd')}`, box);
  const P = { emp_id: 'X', emp_no: 'N2', name: '測試乙', state: 'active', title: 'ft', title_name: '正職', hire_date: '2027-03-01' };
  const diff = (row, p) => J(box.staffDiff([A(row)], { staff: [Object.assign({}, P, p)], ids: {} }, ST)).items.filter((x) => x.kind === 'reactivate' || x.kind === 'new').map((x) => [x.kind, !!x.reused, /原本是「測試甲」.*新工號/.test(x.block || '')]);
  eq(diff({ active: 'false', leave_date: '2027-02-10' }), [['reactivate', true, true]], '停用的那一列是另一個人 → 不能重新啟用，說請給新工號');
  eq(diff({ active: 'false', leave_date: '2027-02-10', name: '測試 乙' }), [['reactivate', false, false]], '本人復職（只差空白）→ 照常可以重新啟用');
  eq(/it\.reused\?''/.test(html), true, '換人那一行不畫按鈕');
  return (async () => {
    box.SYNC_ITEMS = [{ kind: 'reactivate', p: P, store: ST, block: '' }]; box.MGET = [A({ active: 'false', leave_date: '2027-02-10' })];
    await box.syncAdd(0, null);
    eq([calls.length, /原本是「測試甲」/.test(toasts.join())], [0, true], '按下去後用最新主檔再比一次：是另一個人 → 沒有寫入');
    box.MGET = [A({ name: '測試乙', active: 'false', leave_date: '2027-02-10' })];
    await box.syncAdd(0, null);
    eq([calls.length, calls[0] && calls[0].master[0].active, calls[0] && calls[0].master[0].hire_date], [1, 'true', '2027-03-01'], '本人 → 照常重新啟用');
    calls.length = asks.length = 0; box.MASTER = [A({ name: '測試甲改' })]; box.RESP = [{ ok: false, error: 'rename_confirm', sig: 'SIG', message: '請先確認' }, { ok: true }];
    eq([await box.saveMaster(null), calls.length, calls[1] && calls[1].confirm_rename, calls.length === 2 && JSON.stringify(calls[0].master) === JSON.stringify(calls[1].master), asks.length], [true, 2, 'SIG', true, 1], '改姓名：問一次、按確定 → 帶指紋重送同一份');
    calls.length = 0; box.ANSWER = false; box.RESP = [{ ok: false, error: 'rename_confirm', sig: 'SIG', message: '請先確認' }];
    eq([await box.saveMaster(null), calls.length], [false, 1], '按取消 → 沒有重送');
    // 從打卡名冊建立（B3）：先問要不要建立，再問是不是同一個人
    vm.runInContext('async function boot(){} ' + fn('bootstrapFromRoster'), box);
    const ask2 = { ok: false, error: 'rename_confirm', sig: 'SIG2', message: '請先確認' };
    calls.length = asks.length = 0; box.ANSWER = true; box.RESP = [ask2, { ok: true, added: 1, names: ['測試乙'] }];
    await box.bootstrapFromRoster();
    eq([calls.length, calls[1] && calls[1].confirm_rename, asks.length], [2, 'SIG2', 2], '從名冊建立：問是不是同一個人、按確定 → 帶指紋重送');
    calls.length = 0; box.RESP = [ask2]; vm.runInContext('confirm=function(m){return m.indexOf("請先確認")<0;}', box);
    await box.bootstrapFromRoster();
    eq(calls.length, 1, '從名冊建立：第二問按取消 → 沒有重送');
  })().catch((e) => { bad.push('畫面（丟例外）'); console.log('✗ 畫面丟例外：' + e.message); });
});

setTimeout(() => {
  console.log('\n' + (bad.length ? '❌ ' + pass + ' 過、' + bad.length + ' 失敗：' + bad.join('；') : '✅ 全過（' + pass + '）'));
  process.exitCode = bad.length ? 1 : 0;
}, 200);
