/* PAY-2（2026-12-25，全系統驗證第二包；主管 12/23 照推薦，疊在 PAY-1 第 6 輪上）五件：
 *   ① 年度上限的「本月之前已用日數」不先取兩位（Codex 薪酬 #5：239.25H÷8＝29.90625 日存成 29.91，病假多扣 2 元）
 *   ② 鎖月時「草稿裡有、重算後沒有」的人（Codex 薪酬 #1）：不自動處理，開頁與鎖定確認框提醒「有人已不在名單，請重算」
 *   ③ 計時人員主檔有月額津貼時，事假、病假不扣（規格題 1；skill「計時請假扣款費率為 0」）
 *   ④ 到職日之前、離職日之後的本店核定時數不計入總時數（規格題 3，薪資端）
 *   ⑤ 手動明細舊列被當成上一年度的週年結算、離職結算照發新年度時，補提醒（PAY-1 留下的缺口；金額不變）
 * ①③④ 只從 2026-12 薪資起（PAY_PAY2_FROM）；2026-11 以前逐欄不變。
 * 引擎＝真程式（payroll-vm），資料全部虛構（代號）。預期值在每段註解手算。
 * 用法：node tests/fx1223-pay2.test.js
 *   對照舊版：PAY2_SRC=<舊 Payroll.gs> PAY2_HTML=<舊 payroll.html> node tests/fx1223-pay2.test.js（同一支測試在 PAY-1 頭 2298cdd 應該失敗） */
'use strict';
const vm = require('vm'), fs = require('fs'), path = require('path');
const H = require('./helpers/payroll-vm');
const SRC = process.env.PAY2_SRC ? fs.readFileSync(process.env.PAY2_SRC, 'utf8') : undefined;
const HTML = fs.readFileSync(process.env.PAY2_HTML || path.join(__dirname, '..', 'payroll.html'), 'utf8');
const J = (x) => JSON.parse(JSON.stringify(x));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const KEY = 'k', A = 'SSLGF';
const FT = (id, o) => H.ftEmp(Object.assign({ emp_id: id, name: '代號' + id, health_ins: 0, store: A }, o || {}));
const PT = (id, o) => H.ptEmp(Object.assign({ emp_id: id, name: '代號' + id, health_ins: 0, store: A }, o || {}));
const monthsOf = (a, b) => { const o = []; let [y, m] = a.split('-').map(Number); for (;;) { const ym = y + '-' + String(m).padStart(2, '0'); o.push(ym); if (ym === b) return o; m++; if (m > 12) { m = 1; y++; } } };
function env(master, o) {
  o = o || {};
  const data = { master, holiday: monthsOf('2025-01', '2027-12').map((ym) => ({ ym, red_days: 9, note: '', dates: (o.hol || {})[ym] || '', store: '' })), config: [], run: o.run || [], item: o.item || [], input: o.input || [], bonus: [], audit: [],
    leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
    store: [{ code: A, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] };
  const clock = {}; clock[A] = { roster: master.map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: o.approved || [], events: [], leave: o.leave || [], requests: [] };
  const s = H.load({ data, clock, today: o.today || '2027-02-05', payrollSrc: SRC });
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
  return s;
}
const rowOf = (res, id) => ((res && res.results) || []).find((x) => String(x.emp_id) === id) || null;
const amt = (row, key) => { const x = row && [].concat(row.earn, row.ded).find((i) => i.item_key === key); return x ? x.amount : null; };
const calc = (s, ym, extra) => s.post('handlePayrollCalc', Object.assign({ ym, store: A, dry_run: true }, extra || {}));
const LV = (name, d, type, h) => ({ '日期': d, '姓名': name, '假別': type, '時數': h });
const AP = (id, name, d, h) => ({ date: d, emp_id: id, name, periods: '10:00-' + (10 + h) + ':00', approved_hours: h, status_text: '正常', manager_name: '值班主管', entered_at: d + 'T23:00:00+08:00' });
// 1～10 月的病假合計 239.25H（29 天 × 8H ＋ 7.25H），日期都是平日、都在 11 月之前
const sickBefore = (name) => { const o = []; const days = []; monthsOf('2026-01', '2026-10').forEach((ym) => { for (const dd of ['05', '06', '07']) days.push(ym + '-' + dd); });
  for (let i = 0; i < 29; i++) o.push(LV(name, days[i], '病假', 8)); o.push(LV(name, days[29], '病假', 7.25)); return o; };

/* ───────── ① 病假已用天數精度 ─────────
 * 正職 M＝30,000＋3,000＋3,000＋3,000（全勤上限）＝39,000 → 請假費率 39,000÷30÷8＝162.5 → 取整 163。病假上限 30 日、半薪、逾上限全扣。
 * 本月之前 239.25H＝29.90625 日；本月病假 1H＝0.125 日 → 上限內 min(0.125, 30−29.90625＝0.09375)＝0.09375 日＝0.75H、逾上限 0.25H。
 * 扣款＝0.75×163×0.5＋0.25×163＝61.125＋40.75＝101.875 → 102（原本先取 29.91：上限內 0.72H、逾 0.28H → 58.68＋45.64＝104.32 → 104，多扣 2）。 */
console.log('══ ① 病假跨月接近 30 日上限：已用天數不先取兩位 ══');
{
  const s = env([FT('E01')], { leave: sickBefore('代號E01').concat([LV('代號E01', '2026-12-10', '病假', 1)]) });
  const u = J(s.call('payLeaveUsedBefore', '2026-12', A, s.call('payLeaveTypes', A), {}, [FT('E01')]));
  eq('1-1 顯示用 used_before_days 照舊兩位（29.91）；計算用 used_before_exact＝29.90625', [u.E01.sick.used_before_days, u.E01.sick.used_before_exact], [29.91, 29.90625]);
  const r = rowOf(calc(s, '2026-12'), 'E01');
  eq('1-2 2026-12 病假 1H 扣 102（原本 104）', amt(r, 'sick_leave'), 102);
  // 上限內 0.5H（全在剩餘 0.75H 內）：0.5×163×0.5＝40.75 → 41，取不取整結果一樣
  const s2 = env([FT('E01')], { leave: sickBefore('代號E01').concat([LV('代號E01', '2026-12-10', '病假', 0.5)]) });
  eq('1-3 本月 0.5H 都在剩餘額度內：41（跟改版前相同）', amt(rowOf(calc(s2, '2026-12'), 'E01'), 'sick_leave'), 41);
  // 2026-11（起算月之前）：1～10 月 239.25H、11 月 1H → 照舊 104（已鎖定月份解鎖重算也不變）
  const s3 = env([FT('E01')], { leave: sickBefore('代號E01').concat([LV('代號E01', '2026-11-10', '病假', 1)]) });
  const u3 = J(s3.call('payLeaveUsedBefore', '2026-11', A, s3.call('payLeaveTypes', A), {}, [FT('E01')]));
  eq('1-4 2026-11 照舊：沒有 used_before_exact、扣 104', ['used_before_exact' in u3.E01.sick, amt(rowOf(calc(s3, '2026-11'), 'E01'), 'sick_leave')], [false, 104]);
  // 事假（0 給薪、逾上限也 0）：怎麼切都是全扣 8×163＝1,304，不受影響
  const s4 = env([FT('E01')], { leave: [LV('代號E01', '2026-03-05', '事假', 7.25), LV('代號E01', '2026-12-10', '事假', 8)] });
  eq('1-5 事假 8H 全扣 1,304（不受精度影響）', amt(rowOf(calc(s4, '2026-12'), 'E01'), 'personal_leave'), 1304);
}

/* ───────── ③ 計時月額津貼不扣事假、病假 ─────────
 * 計時時薪 200、主檔職能津貼 3,000（月額）→ 舊算法請假費率＝3,000÷30÷8＝12.5 → 取整 13。
 * 事假 8H：舊 8×13＝104、新 0；病假 8H：舊 round(8×13×0.5)＝52、新 0；職能津貼照發 3,000。
 * 天災假（規格只講事假、病假）照舊 8×13＝104；正職事假照舊 1,304；2026-11 照舊 104。 */
console.log('\n══ ③ 計時主檔有月額津貼：事假、病假不扣 ══');
{
  const pt = PT('P01', { skill_allow: 3000 });
  const go = (ym, type) => { const s = env([pt], { leave: [LV('代號P01', ym + '-10', type, 8)], today: '2027-02-05' }); return rowOf(calc(s, ym), 'P01'); };
  const rP = go('2026-12', '事假'), rS = go('2026-12', '病假');
  eq('3-1 2026-12 事假 8H：列照印、金額 0；職能津貼 3,000 照發', [amt(rP, 'personal_leave'), amt(rP, 'skill_allow')], [0, 3000]);
  eq('3-2 2026-12 病假 8H：金額 0', amt(rS, 'sick_leave'), 0);
  eq('3-3 2026-12 天災假 8H：照舊扣 104（不在這次範圍）', amt(go('2026-12', '天災假'), 'disaster_leave'), 104);
  eq('3-4 2026-11 事假 8H：照舊扣 104', amt(go('2026-11', '事假'), 'personal_leave'), 104);
  const sF = env([FT('E01')], { leave: [LV('代號E01', '2026-12-10', '事假', 8)] });
  eq('3-5 正職事假 8H 照舊 1,304', amt(rowOf(calc(sF, '2026-12'), 'E01'), 'personal_leave'), 1304);
  const s0 = env([PT('P02')], { leave: [LV('代號P02', '2026-12-10', '事假', 8)] });
  eq('3-6 計時沒有月額津貼：本來就 0（不變）', amt(rowOf(calc(s0, '2026-12'), 'P02'), 'personal_leave'), 0);
}

/* ───────── ④ 到職前、離職後的核定時數不計 ─────────
 * 計時 P03 時薪 200、到職 2026-12-10；核定 12/08、12/09、12/10、12/11 各 8H（12/09 在節日表上，當作國定假日）。
 * 舊：總時數 32H → 6,400；12/09 國定假日加倍 8×200＝1,600。新：只算 12/10、12/11＝16H → 3,200，沒有國定假日加倍；ot_info.out_emp 列 12/08、12/09 共 16H。 */
console.log('\n══ ④ 到職日之前、離職日之後的核定時數不計入總時數 ══');
{
  const apP = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map((d) => AP('P03', '代號P03', d, 8));
  const mk = (o) => env([PT('P03', { hire_date: '2026-12-10' })], Object.assign({ approved: apP, hol: { '2026-12': '2026-12-09' } }, o || {}));
  const r = rowOf(calc(mk(), '2026-12'), 'P03');
  eq('4-1 計時：總時數 16H、時數薪資 3,200、沒有國定假日加倍', [r.total_hours, amt(r, 'hourly_wage'), amt(r, 'holiday_double')], [16, 3200, null]);
  eq('4-2 草稿 ot_info.out_emp 記下被排除的日子與時數（只提醒）', r.ot_info && r.ot_info.out_emp, { h: 16, dates: ['2026-12-08', '2026-12-09'], cut_h: 16 });
  // 畫面沒存的值原樣送回（＝打卡歸集值 32）：照樣扣；改成別的數字（手改 30）＝主管自己填的，不扣
  const s = mk();
  const rSame = rowOf(calc(s, '2026-12', { inputs: { P03: { hours: 32 } } }), 'P03');
  const rEdit = rowOf(calc(s, '2026-12', { inputs: { P03: { hours: 30 } } }), 'P03');
  eq('4-3 畫面送回 32（沒改）→ 16H；畫面改成 30 → 照手填 30H、提醒寫「手填、沒有扣」', [rSame.total_hours, rEdit.total_hours, ((rEdit.ot_info && rEdit.ot_info.out_emp) || {}).cut_h], [16, 30, 0]);
  // 舊格式整筆手動列（存過工時）：手填 32H 照手填
  const sM = mk({ input: [{ ym: '2026-12', emp_id: 'P03', store: A, hours: 32, extra_ot: 0, deduct_days: 0, support: '[]', hours_manual: '1' }] });
  eq('4-4 整筆手動列 32H：照手填 32H', rowOf(calc(sM, '2026-12'), 'P03').total_hours, 32);
  // 正職離職日 12/20：核定 12/19、12/21 各 8H → 總時數 8H；金額（底薪折算、逐日加班）跟改版前一樣
  const sF = env([FT('E02', { leave_date: '2026-12-20' })], { approved: [AP('E02', '代號E02', '2026-12-19', 8), AP('E02', '代號E02', '2026-12-21', 8)] });
  const rF = rowOf(calc(sF, '2026-12'), 'E02');
  eq('4-5 正職離職後 12/21 的 8H 不計：總時數 8H', rF.total_hours, 8);
  // 2026-11（起算月之前）：照舊全算
  const apN = ['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11'].map((d) => AP('P03', '代號P03', d, 8));
  const sN = env([PT('P03', { hire_date: '2026-11-10' })], { approved: apN });
  const rN = rowOf(calc(sN, '2026-11'), 'P03');
  eq('4-6 2026-11 照舊：32H、6,400、沒有 out_emp', [rN.total_hours, amt(rN, 'hourly_wage'), !!(rN.ot_info && rN.ot_info.out_emp)], [32, 6400, false]);
  // 在職期間內的核定：一格不動、不加 out_emp
  const sIn = env([PT('P04', { hire_date: '2026-12-01' })], { approved: [AP('P04', '代號P04', '2026-12-08', 8)] });
  const rIn = rowOf(calc(sIn, '2026-12'), 'P04');
  eq('4-7 都在在職期間內：8H、沒有 out_emp', [rIn.total_hours, !!(rIn.ot_info && rIn.ot_info.out_emp)], [8, false]);
}

/* ───────── ② 草稿裡有、已不在名單的人：開頁與鎖定確認框提醒 ───────── */
console.log('\n══ ② 草稿有、重算沒有（主檔改停用）→ 開頁提醒「有人已不在名單，請重算」，鎖定確認框再問 ══');
{
  const s = env([FT('E01'), FT('E02')], { today: '2027-01-10' });
  const c = s.post('handlePayrollCalc', { ym: '2026-12', store: A });
  eq('2-0 準備：2026-12 草稿兩人', [c.ok, (c.results || []).length], [true, 2]);
  s.__DATA.master[0].active = 'false'; s.__DATA.master[0].leave_date = '2026-10-31';
  const m = s.post('handlePayrollMonth', { ym: '2026-12', store: A });
  eq('2-1 開頁（讀草稿）：草稿仍兩人、draft_gone 列出 E01', [m.run.status, m.run.results.length, m.draft_gone], ['draft', 2, [{ emp_id: 'E01', name: '代號E01' }]]);
  const c2 = s.post('handlePayrollCalc', { ym: '2026-12', store: A });
  const m2 = s.post('handlePayrollMonth', { ym: '2026-12', store: A });
  eq('2-2 按重新計算後：草稿只剩 E02、開頁不再提醒（沒有 draft_gone 這個鍵）', [(c2.results || []).length, 'draft_gone' in m2], [1, false]);
  // 已鎖定的月份不提醒（那是鎖定當時的名單）
  const s3 = env([FT('E01'), FT('E02')], { today: '2027-01-10' });
  s3.post('handlePayrollCalc', { ym: '2026-12', store: A });
  const f3 = s3.post('handlePayrollFinalize', { ym: '2026-12', store: A, lock: true, operator: 'QA' });
  s3.__DATA.master[0].active = 'false'; s3.__DATA.master[0].leave_date = '2026-10-31';
  const m3 = s3.post('handlePayrollMonth', { ym: '2026-12', store: A });
  eq('2-3 已鎖定月份改主檔：不提醒、鎖定列不動', [f3.ok, m3.run.status, 'draft_gone' in m3, m3.run.results.length], [true, 'final', false, 2]);
  // 鎖定照舊（主管：不自動處理）：草稿有 E01 → 鎖得下去、兩列都鎖進去（金額不變）
  const s4 = env([FT('E01'), FT('E02')], { today: '2027-01-10' });
  s4.post('handlePayrollCalc', { ym: '2026-12', store: A });
  s4.__DATA.master[0].active = 'false'; s4.__DATA.master[0].leave_date = '2026-10-31';
  const f4 = s4.post('handlePayrollFinalize', { ym: '2026-12', store: A, lock: true, operator: 'QA' });
  eq('2-4 後端鎖定不擋、不自動拿掉（照主管「不自動處理」）：ok、兩列 final', [f4.ok, s4.__DATA.run.filter((r) => r.ym === '2026-12' && r.status === 'final').length], [true, 2]);
  // 畫面：renderOtInfo 那一行、鎖定確認框
  const fnSrc = (name) => { const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\('); const mm = re.exec(HTML); if (!mm) return ''; let j = HTML.indexOf('{', mm.index), d = 0; for (; j < HTML.length; j++) { if (HTML[j] === '{') d++; else if (HTML[j] === '}' && --d === 0) break; } return HTML.slice(mm.index, j + 1); };
  const ctx = vm.createContext({ DRAFT_GONE: [] });
  const gsrc = fnSrc('goneLockMsg');
  if (gsrc) vm.runInContext(gsrc, ctx);
  const msg = (list) => { ctx.DRAFT_GONE = list; return gsrc ? vm.runInContext('goneLockMsg()', ctx) : null; };
  const one = msg([{ emp_id: 'E01', name: '代號E01' }]);
  eq('2-5 確認框：有人時第一句「有人已不在名單，請重算」＋人數＋名單；沒有人＝空字串（不問）',
    [typeof one === 'string' && one.indexOf('有人已不在名單，請重算') === 0, typeof one === 'string' && /草稿裡有 1 位/.test(one) && one.indexOf('・代號E01（E01）') >= 0, msg([])], [true, true, '']);
  const many = msg(Array.from({ length: 10 }, (_, i) => ({ emp_id: 'X' + i, name: '代號X' + i })));
  eq('2-6 超過 8 位：列前 8 位＋「…等共 10 位」', [typeof many === 'string' && (many.match(/・/g) || []).length, typeof many === 'string' && many.indexOf('…等共 10 位') >= 0], [8, true]);
  const tl = fnSrc('toggleLock');
  eq('2-7 toggleLock 鎖定時先問 goneLockMsg（健保確認後的第二輪不再問）、loadMonth 讀 draft_gone、重新計算清空',
    [/lock&&!toggleLock\.hchg&&typeof goneLockMsg==='function'&&typeof confirm==='function'\)\{ const gm=goneLockMsg\(\); if\(gm&&!confirm\(gm\)\) return; \}/.test(tl), /DRAFT_GONE=r\.draft_gone\|\|\[\];/.test(HTML), (HTML.match(/(?<!let )DRAFT_GONE=\[\];/g) || []).length], [true, true, 2]);
  const ro = fnSrc('renderOtInfo');
  eq('2-8 提醒區（renderOtInfo）有「有人已不在名單，請重算」那一行；到職前／離職後時數那一行（④）也在', [/DRAFT_GONE\.forEach/.test(ro) && ro.indexOf('有人已不在名單，請重算') >= 0, /o\.out_emp&&o\.out_emp\.h>0/.test(ro)], [true, true]);
  // 確認框按取消＝不送鎖定；按確定＝照舊送（抽 toggleLock 跑）
  const runTl = (ok) => {
    const sent = [];
    const c = vm.createContext({ DRAFT_GONE: [{ emp_id: 'E01', name: '代號E01' }], STATUS: 'draft', STORE: A, ASOF: '', RESULTS: [], LOCK_BUSY: false, MON_UNSURE: {},
      confirm: () => ok, prompt: () => '', alert: () => {}, toast: () => {}, $: () => null, ym: () => '2026-12', loadingStop: () => false, monBlocked: () => false,
      attQtrStop: () => false, attCalcBody: () => [{}, []], CALC_INPUTS: () => ({}), costTotals: () => ({}), costStable: () => ({}), costDetail: () => ({}),
      wpost: async (a, b) => { sent.push(a); return { ok: false, error: 'stop' }; }, post: async () => ({ ok: false }), setTimeout, clearInterval, setInterval, console });
    vm.runInContext('var annualLockMsg=function(){return ""};\n' + gsrc + '\n' + tl, c);
    return Promise.resolve(vm.runInContext('toggleLock()', c)).catch(() => {}).then(() => sent);
  };
  return Promise.all([runTl(false), runTl(true)]).then(([no, yes]) => {
    eq('2-9 確認框按取消：不送 payroll_finalize；按確定：照舊送', [no.length, yes.indexOf('payroll_finalize') >= 0], [0, true]);
  }).then(part5);
}

/* ───────── ⑤ 手動明細舊列被當成上一年度的週年結算、離職結算照發新年度 → 補提醒 ─────────
 * 正職到職 2025-11-15、離職 2027-01-31。2026-11（半年期那一年度的週年結算月）有一筆手動輸入的特休折算 24H（已鎖）。
 * 2027-01 離職結算：那筆 24H 不超過上一年度剩餘 24H → 系統當成上一年度的週年結算，照發新年度 56H＝9,100（金額照舊）。
 * 手動列看不出有沒有含新年度，原本沒有任何提醒 → 補一則「請人工確認那筆沒有包含新年度」。 */
function part5() {
  console.log('\n══ ⑤ 手動明細舊列 → 離職結算照發新年度，補提醒（金額不變） ══');
  const RUNR = (ym) => ({ ym, emp_id: 'Z1', name: '代號Z1', store: A, status: 'final', net: 1, ratio: 1 });
  const PAYOUT = (ym, qty, memo, src) => ({ ym, emp_id: 'Z1', item_type: 'earning', item_key: 'annual_payout', item_label: '特休未休折算', qty, rate: 162.5, amount: Math.round(qty * 162.5), source: src, memo, store: A });
  const go = (qty, memo, src) => { const s = env([FT('Z1', { hire_date: '2025-11-15', leave_date: '2027-01-31' })], { run: [RUNR('2026-11')], item: [PAYOUT('2026-11', qty, memo, src)], today: '2027-03-05' });
    const r = rowOf(calc(s, '2027-01'), 'Z1'); const it = r && r.earn.find((i) => i.item_key === 'annual_payout'); return { pay: it ? [it.qty, it.amount] : [0, 0], chk: (r && r.annual_check) || '' }; };
  const m = go(24, '特休年度起算日 2026-05-15', 'manual');
  eq('5-1 手動 24H（照抄舊年度格式）：照發 56H＝9,100（金額跟改版前一樣）', m.pay, [56, 9100]);
  eq('5-2 補了提醒：寫明月份、時數、照發新年度、請人工確認沒有包含新年度', m.chk, '特休折算：2026-11 有手動輸入的特休折算明細 24H，系統當成上一年度的週年結算、這次照發新年度，請人工確認那筆沒有包含新年度（沒有重發）');
  const m2 = go(24, '', 'manual');
  eq('5-3 手動 24H、memo 空白：一樣照發＋同一則提醒', [m2.pay, /手動輸入的特休折算明細 24H/.test(m2.chk)], [[56, 9100], true]);
  const a = go(24, '特休年度起算日 2026-05-15', 'auto');
  eq('5-4 系統寫的（auto、有年度標記）：照發、不加這則提醒', [a.pay, a.chk], [[56, 9100], '']);
  const big = go(40, '', 'manual');
  // 40H 超過分界 min(24＋56÷2, 24)＝24 → 當成當時離職一起結過：這次不發，照舊出「當成已發」那則；不加這次的新提醒
  eq('5-5 手動 40H 超過分界：照舊當成已發（0）＋原本那則提醒，不加新提醒', [big.pay, big.chk], [[0, 0], '特休折算：2026-11 有沒有年度標記的舊折算紀錄（改版前已鎖或手動明細），系統當成已發、這次不發，請人工確認是否已發']);
  const s6 = env([FT('Z1', { hire_date: '2025-11-15', leave_date: '2027-01-31' })], { run: [RUNR('2026-11')], item: [PAYOUT('2026-11', 24, '', 'manual')], today: '2027-03-05' });
  const my = J(s6.call('payAnnualInfo', '2027-01', A)).Z1;
  eq('5-6 提醒放在 payAnnualInfo 的 payout_check（第 6 輪同一個欄位）', !!(my && my.payout_check) && JSON.stringify(my.payout_check).indexOf('manual_prev') >= 0, true);
  // 第 6 輪同一套：存進草稿 ot_info.annual_check、開頁讀回帶出、鎖定後仍在；同仁薪資單看不到
  const c7 = s6.post('handlePayrollCalc', { ym: '2027-01', store: A });
  const run7 = (s6.__DATA.run || []).find((r) => r.ym === '2027-01' && String(r.emp_id) === 'Z1');
  let oi7 = {}; try { oi7 = JSON.parse((run7 && run7.ot_info) || '{}') || {}; } catch (e) { oi7 = {}; }
  const m7 = s6.post('handlePayrollMonth', { ym: '2027-01', store: A });
  const f7 = s6.post('handlePayrollFinalize', { ym: '2027-01', store: A, lock: true, operator: 'QA' });
  const m7b = s6.post('handlePayrollMonth', { ym: '2027-01', store: A });
  const slip = J(s6.call('payMyPayslipFor_', { emp_id: 'Z1', name: '代號Z1' }, A, '2027-01'));
  const hasT = (x) => typeof x === 'string' && x.indexOf('手動輸入的特休折算明細 24H') >= 0;
  eq('5-7 草稿列 ot_info.annual_check、開頁讀回、鎖定後開頁都有這則；同仁薪資單沒有',
    [c7.ok, hasT(oi7.annual_check), hasT((rowOf(m7.run, 'Z1') || {}).annual_check), f7.ok, hasT((rowOf(m7b.run, 'Z1') || {}).annual_check), slip.ready === true && JSON.stringify(slip).indexOf('特休折算：') < 0],
    [true, true, true, true, true, true]);

  // 拿掉本修正（tests/helpers/strip-fx1223-pay2.js）＝PAY-1 第 6 輪 2298cdd 的 Payroll.gs 逐位元組相同（其他地方沒有偷改）
  if (!SRC) {
    let base = null;
    try { base = require('child_process').execFileSync('git', ['show', '2298cdde10b87835915835435443a44925edb930:apps-script/Payroll.gs'], { cwd: path.join(__dirname, '..'), encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { base = null; }
    if (base) {
      const strip = require('./helpers/strip-fx1223-pay2');
      const NOW = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8');
      eq('S-1 Payroll.gs 拿掉本修正後跟 2298cdd 逐位元組相同', strip(NOW) === base, true);
      eq('S-2 已經是舊寫法＝原樣回傳', strip(base) === base, true);
    } else console.log('（略過 S-1／S-2：讀不到 git 物件 2298cdd）');
  }

  console.log('\n' + (fail ? '❌' : '✅') + ' PAY-2（病假精度／鎖月提醒／計時津貼不扣假／在職期間外時數／手動明細提醒）：' + pass + ' 過、' + fail + ' 失敗');
  process.exit(fail ? 1 : 0);
}
