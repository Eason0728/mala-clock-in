/* 同店同工號兩列（舊人離職、工號給了新人用）的特休折算（2026-12-30 外部審查備包時發現；紅燈：薪資金額）。
 * payAnnualInfo 以工號存一份、後面的列蓋前面的（既有規則，不改）。「離職月之後不折算」原本也照蓋（寫成空的），
 * 舊人那一列排在後面時，現職那位的折算、剩餘特休、提醒整個消失 → 改成已離職那一列不蓋別人的；
 * 他自己也不可以反過來領到現職那位的（薪資試算、人事成本估算逐列擋；本人查薪資也不給看別人的）。
 * 引擎＝真程式（payroll-vm），資料全部虛構；OLD＝拿掉整個 fx1230 修正的同一份原始碼（＝疊上來之前的 #406；這裡用的光復跟 origin/main 相同）。
 * 計時的案例放 2028-04：計時特休 2027/1/1 起算的年度才發（PAY_PT_ANNUAL_FROM），放 2027-04 結的是 2026 年起算的那一期＝0。
 * 手算（正職月工資 39,000 → 時薪 39,000÷240＝162.5；計時有效時薪 210、每月 100H → 比例 100÷174）：
 *   N1 新人 2024-11-15 到職，2026-11 結滿 1 年那期 7 天＝56H×162.5＝9,100
 *   N2 新人 2025-04-15 到職，2028-04 結滿 2 年那期 10 天＝80H×162.5＝13,000
 *   N3 新人是計時：2026-11 先取一位 56×100÷174＝32.2H×210＝6,762；2028-04 取兩位 80×100÷174＝45.98H×210＝9,656
 *   N4 新人 2024-10-15 到職，2026-10 結 56H＝9,100（2026-10 不套離職規則：舊人排後面＝照舊用舊人的）
 *   O1 舊人 2021-11-10 到職，2026-11 那期滿 4 年 14 天＝112H；2028-04（2022-04-10 到職）滿 5 年 15 天＝120H
 *      → origin/main 舊人排後面時，新人拿到的是舊人的 112H×162.5＝18,200／120H×162.5＝19,500
 * 第 5 節（2026-12-31 驗收擋項）：舊人那一列是「未投保的計時」或「沒填到職日」，原本在離職判斷之前就寫成空的、照樣蓋掉現職那位 → 離職判斷排到最前面。
 *   U1 現職計時 2027-01-10 到職、2028-02-20 離職，算 2028-02：滿 1 年那期 7 天 56H、每月 87H → 56×87÷174＝28H×200（加給設 0）＝5,600；半年那期在 2028-01 屆滿，不在這個月
 *   U2 現職正職 2025-02-10 到職，2028-02 結滿 2 年那期 10 天＝80H×162.5＝13,000
 * 第 6 節（2026-12-31 外部審查）：同工號兩列時，本人查特休（網頁 payMyPayslipFor_、LINE 薪資卡 lineHubPayAnnualRaw_ 都實跑）只給「額度所屬那一列」姓名相同的人；
 *   舊人主檔姓名空白也看不到現職的（修之前：現職 2025-02-10 到職、算 2028-02 → 舊人看到剩餘 112H、折算 80H；origin/main 是 null）
 * 用法：node tests/fx1230-dup-empid.test.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = require('./helpers/payroll-vm');
const NOW = fs.readFileSync(path.join(__dirname, '../apps-script/Payroll.gs'), 'utf8');
const OLD = require('./helpers/strip-fx1230-annual')(NOW);
const J = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const ST = 'SSLGF', NEW = '新人', EX = '舊人';
const addYm = (ym, n) => { const k = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + n; return Math.floor(k / 12) + '-' + String(k % 12 + 1).padStart(2, '0'); };

/** 一個世界：master 照給的順序；新人每月有 100H 的已鎖列，兩個月前有一筆手動折算（週年結算不認、只出提醒 → 用來看提醒有沒有跟著消失） */
function env(master, ym, o) {
  o = o || {};
  const run = [];
  for (let i = -12; i < 0; i++) run.push({ ym: addYm(ym, i), emp_id: 'X', name: NEW, store: ST, status: 'final', net: 1, ratio: 1, total_hours: o.hours || 100, support_hours: 0, is_full_time: 'false' });
  const item = [{ ym: addYm(ym, -2), emp_id: 'X', item_type: 'earning', item_key: 'annual_payout', item_label: '特休未休折算', qty: 8, rate: 1, amount: 8, source: 'manual', memo: '', store: ST }];
  const holiday = []; for (let i = -14; i < 3; i++) holiday.push({ ym: addYm(ym, i), red_days: 9, note: '', dates: '', store: '' });
  const data = { master: J(master), holiday, config: o.config || [], run, item, input: J(o.input || []), bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
    store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] };
  const clock = { [ST]: { roster: master.map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: [], events: [], leave: [], requests: [] } };
  const s = H.load({ data, clock, today: o.today || '2028-06-05', payrollSrc: o.src || NOW, props: { PNL_KEY: 'k' }, now: o.now });
  vm.runInContext(`CONFIG.ADMIN_KEY = 'k'; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; checkPnlKey_ = function () { return null; }; pnlEstimateSheetsReady_ = function () { return true; };
    currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
  s.rows = () => { const r = J(s.call('handlePayrollCalc', { admin_key: 'k', store: ST, ym, dry_run: true })); if (!r.ok) throw new Error(JSON.stringify(r)); return r.results; };
  s.month = () => J(s.call('handlePayrollMonth', { admin_key: 'k', store: ST, ym }));
  s.slip = (name) => J(s.call('payMyPayslipFor_', { emp_id: 'X', name }, ST, ym)).annual;
  return s;
}
const of = (rows, name) => rows.filter((r) => r.name === name);
const payOf = (r) => { if (!r) return null; const i = r.earn.find((x) => x.item_key === 'annual_payout'); return i ? [Number(i.qty), Number(i.amount)] : [0, 0]; };

const YMS = { '2026-10': ['2024-10-15', '2021-10-10'], '2026-11': ['2024-11-15', '2021-11-10'], '2028-04': ['2025-04-15', '2022-04-10'] };
const WANT = { ft: { '2026-10': [56, 9100], '2026-11': [56, 9100], '2028-04': [80, 13000] }, pt: { '2026-10': null, '2026-11': [32.2, 6762], '2028-04': [45.98, 9656] } };
const newbie = (ym, kind) => { const o = { emp_id: 'X', name: NEW, health_ins: 0, store: ST, hire_date: YMS[ym][0] }; return kind === 'ft' ? H.ftEmp(o) : H.ptEmp(Object.assign(o, { labor_ins: 500, wage: 200 })); };
const gone = (ym, leave, o) => H.ftEmp(Object.assign({ emp_id: 'X', name: EX, health_ins: 0, store: ST, hire_date: YMS[ym][1], leave_date: leave }, o || {}));
const LEAVE = { 早於: (ym) => addYm(ym, -2) + '-20', 等於: (ym) => ym + '-20', 晚於: (ym) => addYm(ym, 2) + '-20' };
const ORDER = { 舊人在後: (n, g) => [n, g], 舊人在前: (n, g) => [g, n] };

console.log('══ 1. 兩種順序 × 離職月早於／等於／晚於 × 三個計算月 × 新人正職／計時 × 舊人停用／還勾在職 ══');
Object.keys(YMS).forEach((ym) => ['ft', 'pt'].forEach((kind) => {
  const alone = env([newbie(ym, kind)], ym).rows();
  eq(`${ym} ${kind} 只有新人（手算 ${JSON.stringify(WANT[kind][ym])}）、有提醒`, [payOf(alone[0]), !!alone[0].annual_check], [WANT[kind][ym] || [0, 0], !!WANT[kind][ym]]);
  Object.keys(LEAVE).forEach((rel) => Object.keys(ORDER).forEach((ord) => ['false', 'true'].forEach((active) => {
    const m = ORDER[ord](newbie(ym, kind), gone(ym, LEAVE[rel](ym), { active }));
    const now = env(m, ym).rows(), old = env(m, ym, { src: OLD }).rows();
    const n = of(now, NEW), g = of(now, EX), tag = `${ym} ${kind} ${ord}、離職月${rel}、${active === 'true' ? '還勾在職' : '已停用'}`;
    if (rel === '早於' && ym >= '2026-11') {   // 命中離職規則：新人跟沒有舊人時逐字相同；舊人沒有折算、沒有折算提醒
      eq(tag + '：新人整列跟沒有舊人時逐字相同', [n.length, JSON.stringify(n[0]) === JSON.stringify(alone[0]), payOf(n[0])], [1, true, WANT[kind][ym]]);
      eq(tag + '：舊人不折算、沒有列', g.map((r) => [payOf(r), r.annual_check]), []);
    } else {   // 沒命中：誰蓋誰完全照舊
      eq(tag + '：整包跟 origin/main 逐字相同', JSON.stringify(now) === JSON.stringify(old), true);
      if (ord === '舊人在前') eq(tag + '：新人整列跟沒有舊人時逐字相同', JSON.stringify(n[0]) === JSON.stringify(alone[0]), true);
    }
  })));
}));

console.log('\n══ 2. 舊人那一列因為別的資料還在（工號共用的手填工時） ══');
['2026-11', '2028-04'].forEach((ym) => Object.keys(ORDER).forEach((ord) => {
  const input = [{ ym, emp_id: 'X', store: ST, hours: 8, extra_ot: 0, deduct_days: 0, support: '[]', hours_manual: '1' }];
  const m = ORDER[ord](newbie(ym, 'ft'), gone(ym, LEAVE.早於(ym), { active: 'true' }));
  const now = env(m, ym, { input }).rows(), alone = env([newbie(ym, 'ft')], ym, { input }).rows();
  eq(`${ym} ${ord}：新人跟沒有舊人時逐字相同；舊人那一列在，但沒有折算、沒有折算提醒（不可領到新人的）`,
    [JSON.stringify(of(now, NEW)) === JSON.stringify(alone), of(now, EX).map((r) => [payOf(r), r.annual_check || ''])], [true, [[[0, 0], '']]]);
}));
eq('對照 origin/main：舊人排後面，新人拿到的是舊人的 112H＝18,200（手算 O1）', payOf(of(env([newbie('2026-11', 'ft'), gone('2026-11', '2026-09-20', { active: 'false' })], '2026-11', { src: OLD }).rows(), NEW)[0]), [112, 18200]);

console.log('\n══ 3. 畫面上的額度／剩餘 ══');
Object.keys(ORDER).forEach((ord) => {
  const ym = '2026-11', m = ORDER[ord](newbie(ym, 'ft'), gone(ym, '2026-09-20', { active: 'false' })), s = env(m, ym), a = env([newbie(ym, 'ft')], ym);
  const x = J(a.call('payAnnualInfo', ym, ST)).X;
  eq(ord + '：薪資頁月份、剩餘特休端點都是新人的', [JSON.stringify(s.month().annual.X) === JSON.stringify(x), (J(s.call('handlePayrollAnnualLeft', { admin_key: 'k', store: ST, ym })).annual.X || {}).left_h], [true, x.left_h]);
  const y = Object.assign({}, x); delete y.payout_check;
  eq(ord + '：新人查自己的薪資看得到自己的；舊人查不到新人的', [s.slip(NEW), s.slip(EX)], [y, null]);
  eq(ord + '：主檔有兩列、名冊姓名跟現職那一列對不上或空白＝認不出是誰，不給（origin/main 會給；2026-12-31 外部審查）', [s.slip('另一種寫法'), s.slip('')], [null, null]);
  eq(ord + '：主檔只有一列、名冊姓名對不上＝照舊只看工號', a.slip('另一種寫法'), y);
});
{
  const ym = '2026-11', again = Object.assign(gone(ym, '2026-09-20', { active: 'false' }), { name: NEW });
  eq('同一個人離職後回任、主檔兩列同名（舊列在後）→ 折算、本人查詢都看現職那一列', [payOf(env([newbie(ym, 'ft'), again], ym).rows()[0]), env([newbie(ym, 'ft'), again], ym).slip(NEW).days], [[56, 9100], 10]);
  eq('只有離職那一列（沒有同工號的人）→ 照舊沒有額度', [J(env([gone(ym, '2026-09-20')], ym).call('payAnnualInfo', ym, ST)), env([gone(ym, '2026-09-20')], ym).slip(EX)], [{ X: null }, null]);
}

console.log('\n══ 4. 損益人事成本估算（估 2026-11，今天 11/20） ══');
Object.keys(ORDER).forEach((ord) => {
  const ym = '2026-11', est = (m) => { const r = J(env(m, ym, { today: '2026-11-20' }).call('handlePnlLaborEstimate_', { key: 'k', ym, store: ST })); return [r.ok, r.total]; };
  const n = newbie(ym, 'ft'), alone = est([n]), none = est([Object.assign({}, n, { hire_date: '2026-10-01' })]);
  eq(ord + '、舊人還勾在職：合計跟沒有舊人時相同（折算只算一份 9,100）', [est(ORDER[ord](n, gone(ym, '2026-09-20', { active: 'true' }))), alone[1] - none[1]], [alone, 9100]);
});

console.log('\n══ 5. 舊人那一列未投保或沒填到職日：一樣不可蓋掉現職那位 ══');
{
  const ym = '2028-02', KEEP = { hours: 87, config: ['pt_attend_plus', 'pt_tenure_plus'].map((key) => ({ key, value: 0, note: '', store: '' })) };
  const CUR = {
    'U1 現職計時': [H.ptEmp({ emp_id: 'X', name: NEW, health_ins: 0, labor_ins: 500, wage: 200, store: ST, hire_date: '2027-01-10', leave_date: '2028-02-20' }), [28, 5600]],
    'U2 現職正職': [H.ftEmp({ emp_id: 'X', name: NEW, health_ins: 0, store: ST, hire_date: '2025-02-10' }), [80, 13000]],
  };
  const pt = (o) => H.ptEmp(Object.assign({ emp_id: 'X', name: EX, health_ins: 0, labor_ins: 500, wage: 200, store: ST, hire_date: '2024-03-10', leave_date: '2027-03-31' }, o));
  const EXES = {
    '計時未投保': (o) => pt(Object.assign({ labor_ins: 0 }, o)),
    '計時有投保、到職日空白': (o) => pt(Object.assign({ hire_date: '' }, o)),
    '計時未投保、到職日空白': (o) => pt(Object.assign({ labor_ins: 0, hire_date: '' }, o)),
    '正職、到職日空白': (o) => H.ftEmp(Object.assign({ emp_id: 'X', name: EX, health_ins: 0, store: ST, hire_date: '', leave_date: '2027-03-31' }, o)),
    '正職、到職日不是日期': (o) => H.ftEmp(Object.assign({ emp_id: 'X', name: EX, health_ins: 0, store: ST, hire_date: '不詳', leave_date: '2027-03-31' }, o)),
    '計時有投保（對照，原本就對）': (o) => pt(o),
  };
  const info = (m, src, y) => env(m, y || ym, Object.assign({ src }, KEEP)).call('payAnnualInfo', y || ym, ST);
  const hand = [{ ym, emp_id: 'X', store: ST, hours: 8, extra_ot: 0, deduct_days: 0, support: '[]', hours_manual: '1' }];
  Object.keys(CUR).forEach((ck) => {
    const [c, want] = CUR[ck], alone = env([c], ym, KEEP).rows(), aloneH = env([c], ym, Object.assign({ input: hand }, KEEP)).rows(), solo = JSON.stringify(info([c]));
    eq(ck + ' 只有自己（手算）', payOf(alone[0]), want);
    Object.keys(EXES).forEach((ek) => Object.keys(ORDER).forEach((ord) => {
      const both = ['false', 'true'].map((active) => { const m = ORDER[ord](c, EXES[ek]({ active })); return [env(m, ym, KEEP).rows(), JSON.stringify(info(m)), env(m, ym, Object.assign({ input: hand }, KEEP)).rows()]; });
      eq(`${ck}、舊人${ek}、${ord}（停用／還勾在職）：現職整列與額度跟沒有舊人時逐字相同`, both.map(([rows, inf]) => [payOf(of(rows, NEW)[0]), JSON.stringify(rows) === JSON.stringify(alone), inf === solo]), [[want, true, true], [want, true, true]]);
      eq(`${ck}、舊人${ek}、${ord}：舊人因手填工時還有一列時也不領、沒有提醒；現職照舊`, [of(both[1][2], EX).map((r) => [payOf(r), r.annual_check || '']), JSON.stringify(of(both[1][2], NEW)) === JSON.stringify(aloneH)], [[[[0, 0], '']], true]);
    }));
  });
  Object.keys(EXES).forEach((ek) => {
    const g = EXES[ek]({ active: 'true' });
    eq(`只有離職舊人那一列（${ek}）：沒有額度、沒有薪資列`, [J(info([g])), env([g], ym, KEEP).rows()], [{ X: null }, []]);
    // 2026-10 不套離職規則：兩種順序都跟拿掉本修正時逐字相同（照舊後面蓋前面）
    const old10 = EXES[ek]({ leave_date: '2026-08-20' }), c10 = newbie('2026-10', 'ft');
    eq(`2026-10 照舊（${ek}）：兩種順序跟改動前逐字相同`, Object.keys(ORDER).map((ord) => { const m = ORDER[ord](c10, old10), f = (src) => JSON.stringify([env(m, '2026-10', { src }).rows(), info(m, src, '2026-10')]); return f(NOW) === f(OLD); }), [true, true]);
  });
  const slip = env([CUR['U2 現職正職'][0], EXES.計時未投保({})], ym, KEEP);
  eq('本人查薪資：現職看得到自己的 80H 那期之後的額度，舊人看不到', [!!slip.slip(NEW), slip.slip(EX)], [true, null]);
}

console.log('\n══ 6. 已離職的人看不到現職那位的特休（網頁、LINE） ══');
{
  const LINE = fs.readFileSync(path.join(__dirname, '../apps-script/LineHub.gs'), 'utf8');
  /** 同一個世界加上 LineHub.gs，快取用真的 Map；回 [網頁 annual, LINE 特休列]。warm＝先讓現職那位查過（LINE 快取已經有他的） */
  const look = (m, ym, name, o) => {
    o = o || {};
    const s = env(m, ym, { today: ym + '-20', now: ym + '-20T12:00:00+08:00', src: o.src }), c = {};   // now：LINE 那支直接看「現在」（只取一次），時鐘要跟查詢月份一致
    vm.runInContext(LINE, s, { filename: 'LineHub.gs' });
    s.__C = c; vm.runInContext(`CacheService = { getScriptCache: function () { return { get: function (k) { return k in __C ? __C[k] : null; }, put: function (k, v) { __C[k] = v; } }; } }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
    const line = (n) => J(s.call('lineHubPayAnnualRaw_', { me: { emp_id: 'X', name: n }, store: ST }));
    if (o.warm !== false) line(NEW);
    const warmed = Object.keys(c).length;
    return { web: s.slip(name), line: line(name), warmed };
  };
  const cur = (o) => H.ftEmp(Object.assign({ emp_id: 'X', name: NEW, health_ins: 0, store: ST, hire_date: '2025-02-10', leave_date: '' }, o));
  const ex = (o) => H.ptEmp(Object.assign({ emp_id: 'X', name: EX, health_ins: 0, labor_ins: 0, wage: 200, store: ST, hire_date: '2024-03-10', leave_date: '2028-01-31', active: 'false' }, o));
  const EXS = { '未投保': {}, '有投保': { labor_ins: 500 }, '沒到職日': { hire_date: '' }, '有投保、離職日多打字（認不出＝當沒離職）': { labor_ins: 500, leave_date: '2028-01-310' } };
  const solo = look([cur()], '2028-02', NEW);
  eq('只有現職一列：網頁剩 112H、折算 80H；LINE 剩 112H', [solo.web.left_h, solo.web.payout_h, solo.line.left_h], [112, 80, 112]);
  Object.keys(EXS).forEach((ek) => ['舊人', '', ' 舊 人 '].forEach((nm) => Object.keys(ORDER).forEach((ord) => {
    const m = ORDER[ord](cur(), ex(Object.assign({ name: nm }, EXS[ek]))), tag = `舊人${ek}、主檔姓名「${nm}」、${ord}`;
    const ownRow = /多打字/.test(ek) && ord === '舊人在後';   // 這一種舊人不算已離職，資料是他自己那一列的（姓名對得上才給）
    const a = look(m, '2028-02', EX), b = look(m, '2028-02', NEW), mine = ownRow ? look([ex(Object.assign({}, EXS[ek]))], '2028-02', EX, { warm: false }) : { web: null, line: null };
    const wantEx = ownRow && nm ? [mine.web, mine.line] : [null, null];
    eq(tag + '：舊人網頁、LINE 都看不到現職的（LINE 快取裡已經有現職的也一樣）', [a.web, a.line], wantEx);
    eq(tag + '：現職自己' + (ownRow ? '看不到（資料是舊人那一列的，不可給他看）' : '照樣看得到'), [b.web, b.line], ownRow ? [null, null] : [solo.web, solo.line]);
  })));
  // 查「自己還在職的月份」：那時兩列都還沒離職，資料是排後面那一列的
  Object.keys(ORDER).forEach((ord) => ['舊人', ''].forEach((nm) => ['2028-01', '2026-10'].forEach((ym) => {
    const m = ORDER[ord](cur(), ex({ name: nm, labor_ins: 500 })), v = look(m, ym, EX).web, own = look([ex({ labor_ins: 500 })], ym, EX).web;
    eq(`查 ${ym}、舊人姓名「${nm}」、${ord}：舊人頂多看到自己的，不會是現職的`, v, ord === '舊人在後' && nm ? own : null);
  })));
  // 現職那一列姓名空白：認不出來 → 兩邊都不給（寧可少顯示；origin/main 舊人排前面時兩邊都看得到現職的）
  Object.keys(ORDER).forEach((ord) => { const m = ORDER[ord](cur({ name: '' }), ex()); eq('現職那一列姓名空白、' + ord + '：認不出是誰，兩邊都不給', [look(m, '2028-02', EX).web, look(m, '2028-02', EX).line, look(m, '2028-02', NEW).web], [null, null, null]); });
}

console.log(fail ? `\n❌ ${fail} 項失敗（通過 ${pass}）` : `\n✅ 同店同工號兩列的特休折算全部正確 (${pass}/${pass})`);
process.exit(fail ? 1 : 0);
