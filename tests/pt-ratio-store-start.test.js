/* 計時特休比例：各店開始用本系統算薪資以前的薪資列不算（PAY_STORE_START_YM；紅燈：薪資金額，2026-12-31 主管「美村，文心，瑞光三家門市1/1起正式使用管理系統計算薪資。12月份薪資跟打卡紀錄都不算」）。
 * 規則（白話）：
 *   ① 計時特休額度＝天數×8×比例；比例＝前面月份薪資列的每月平均時數（本店＋支援）÷174，最多 1（原規則，不變）。
 *   ② 掛在美村、文心、瑞光、月份早於 2027-01 的薪資列（試用期草稿，含 0 小時、含已鎖定）當作沒有那個月：時數不加、月數也不加。
 *   ③ 看「那一列掛在哪家店」，不看同仁現在在哪家店：從光復調來的人，光復那幾個月照算；光復同仁 12 月去三店支援的時數記在光復那一列，照算。
 *   ④ 計算月份 2026-12 以前（含重算）一律照舊；表裡沒有的店照舊；表是空的＝全部照舊。
 * 手算（虛構同仁，時薪 200、加給 0、沒休過特休；離職當月折算看得到金額）：
 *   H1 到職 2026-12-10、2027-06 滿半年 3 天＝24H；1～5 月每月 120H
 *      12 月草稿 20H：不排除 620÷6＝103.33 → 24×103.33÷174＝14.25H＝2,850；排除 600÷5＝120 → 16.55H＝3,310（差 2.30H＝460）
 *      12 月草稿 0H ：不排除 600÷6＝100 → 13.79H＝2,758；排除 → 16.55H＝3,310（差 2.76H＝552）
 *   H2 到職 2026-03-10、2027-03 滿 1 年 7 天＝56H；1、2 月 120H、12 月 0H
 *      不排除 240÷3＝80 → 25.75H＝5,150；排除 120 → 38.62H＝7,724（差 12.87H＝2,574）
 *   H3 到職 2026-07-15、2027-01 滿半年 24H；只有 12 月草稿 20H：不排除 20 → 2.76H＝552；排除＝前面沒有任何月份 → 0H＝0 元（同新人第一個月）
 *      （額度與折算都帶 2027-01-20 離職，驗同一個情境）；改成 2027-02 離職：只有 1 月 120H → 16.55H＝3,310
 *   H4 7～12 月在光復每月 100H、12 月瑞光又有一列草稿 10H、1～5 月瑞光 120H；到職 2026-12-10 的額度 24H、算 2027-06（往前收 2026-07～2027-05）：
 *      排除 (600＋600)÷11＝109.09 → 15.05H＝3,010；不排除 (610＋600)÷11＝110 → 15.17H＝3,034
 *   ⑤ 「舊的折算紀錄是不是已經發過」的辨識（paidBefore → payAnnualOldSplit_）照原本全部的列算，不看起算月：發不發、提醒寫什麼都跟改動前一樣（Codex NOTE 3）。
 *      起算月只影響「要發的時候發幾小時」。分界（既有規則）：上一年度整年額度 F＝天數×8×比例、上一年度剩餘 L、新年度到月底剩 G，分界＝min(L＋G÷2, F)；
 *      舊紀錄時數超過分界＝新年度已發 → 不發＋「請人工確認」；沒超過＝上一年度的結算 → 新年度照發。
 * 手算 S（美村計時，到職 2026-01-15、離職 2027-02-20；2027-01 已鎖 87H、那個月有一筆沒年度標記的手動特休折算 q 小時；沒休過；時薪 200）：
 *   上一年度（滿半年）3 天＝24H、新年度（2027-01-15 起）7 天＝56H；要發的話＝56×(87÷174)＝28H＝5,600
 *   S1 12 月草稿 20H、q=5 ：比例 20÷174 → F＝L＝2.8、G＝6.4、分界 min(6.0, 2.8)＝2.8 → 5＞2.8 → 不發＋提醒（修正前：比例變 0、退回 0.5 → 分界 12 → 發 28H、沒提醒）
 *   S2 12 月草稿 20H、q=2 ：2≦2.8 → 上一年度的結算 → 發 28H、沒提醒
 *   S3 12 月草稿 100H、q=5：F＝24×100÷174＝13.8、G＝32.2、分界 13.8 → 發 28H、沒提醒
 *   S4 12 月草稿 100H、q=14：14＞13.8 → 不發＋提醒
 *   S5 12 月草稿 0H、q=8 ：那個月比例本來就是 0 → 照舊退回這個月的比例（全部的列：(0＋87)÷2÷174＝0.25）→ 分界 6 → 8＞6 → 不發＋提醒
 *   S6 沒有 12 月那列、q=8／13：比例 0 → 退回 0.5 → 分界 12 → 8 發 28H；13 不發＋提醒
 *   S7 到職 2026-02-15、離職 2027-03-20，12 月 20H、1、2 月各 87H，紀錄在 2027-02、q=10：比例 (20＋87)÷2÷174 → F＝7.4 → 10＞7.4 → 不發＋提醒（修正前比例 0.5 → 分界 12 → 發 28H、沒提醒）
 *   S8 S1 沒離職，2028-01 週年結算、那筆來源空白 → 不發＋提醒（來源是手動＝既有規則：週年結算不看手動明細，照發 28H＋手動明細提醒）
 *   S9 S1 之後轉正職（1 月那列是計時）→ 不發＋提醒
 *   S10 週年結算那一路也要用「全部的列」：起算月表改成美村 2027-06（以後某店起算月較晚的情況），到職 2026-01-15、2028-01 週年結算，2027-01～05 各 20H、06～12 各 174H，
 *      2027-01 有一筆來源空白的舊紀錄 18H（那個月以前沒有任何月份 → 退回 2028-01 的比例）：全部的列 (5×20＋7×174)÷12÷174＝0.631 → F＝24×0.631＝15.1 → 18＞15.1 → 不發＋提醒
 *      （用只看起算月以後的比例 1 → F＝24 → 18 沒超過 → 會再發 56H）
 * 跟 #396（同工號不同名不算、前 12 個月取滿、離職月之後不給）疊在一起，兩包同時觸發（手算 T；時薪 200）：
 *   T1 美村計時，到職 2026-06-10、2027-12-20 離職（滿 1 年 56H）；2027-01～11 本人 120H、別家店同工號別人 180H、12 月美村草稿 20H：
 *      往前 12 個月＝2026-12～2027-11；別人不算、草稿不算 → 120 → 38.62H＝7,724（只有起算月：300 封頂 1 → 56H；只有認人：(1,320＋20)÷12＝111.67 → 35.94H）
 *   T2 T1 再加本人 2026-12 在光復 100H（第 12 個月、光復沒有起算月，要算）→ (1,320＋100)÷12＝118.33 → 38.08H＝7,616
 *   認舊紀錄（發過沒有、提醒）一律照主線原本的比例：只比工號、只收 11 個月、不看起算月（2026-12-31 外部審查）；兩包的新規則只管發幾小時：
 *   T3 S1（舊紀錄 5H）再加別家店同工號別人 12 月 180H：認的比例 (20＋180)÷174 封頂 1 → 分界 24 → 5 沒超過 → 照發，時數只看本人 87 → 28H＝5,600（主線一樣照發，時數較多）
 *   T3b S6（沒有 12 月那列、舊紀錄 13H，退回這個月的比例）再加別人 2027-01 87H：退回的比例 (87＋87)÷174＝1 → 分界 24 → 照發 28H
 *   T5 S1 再加本人 2026-01 100H（第 12 個月）：認的比例只收 2026-02 起 → 20÷174 → 分界 2.8 → 5 超過 → 不發＋提醒（把第 12 個月也收進來：60÷174 → 分界 8.3 → 會發 28H、提醒不見）
 *   T6 光復同資料一樣不發＋提醒（第 12 個月也收進來的話會發 17.22H＝56×(20＋87)÷2÷174）；T7 光復 12 月本人 87H、11 月別人 5H、舊紀錄 8H：認的比例 (5＋87)÷2÷174＝0.264 → F＝6.3 → 8 超過 → 不發＋提醒（別人不算：0.5 → 分界 12 → 會發）
 *   T4 美村計時 2027-02-20 離職、主檔還勾著在職，2027-06 → 沒有額度、不折算
 * 用法：node tests/pt-ratio-store-start.test.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = require('./helpers/payroll-vm');
const NOW = fs.readFileSync(path.join(__dirname, '../apps-script/Payroll.gs'), 'utf8');
const OLD = require('./helpers/strip-pt-ratio-start')(NOW);   // 改動前的寫法
const J = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const KEY = 'k', NEW3 = ['MZTMC', 'MZTWX', 'MZTRG'], REST6 = ['SSLGF', 'CF', 'HQ', 'MZTJS', 'MZTGF', 'MZTLZL'];   // 薪酬門市代碼＝manager.html 的 PAYROLL_STORE_MAP（央廚 CF、總部 HQ）
const monthsOf = (a, b) => { const o = []; let [y, m] = a.split('-').map(Number); for (;;) { const ym = y + '-' + String(m).padStart(2, '0'); o.push(ym); if (ym === b) return o; m++; if (m > 12) { m = 1; y++; } } };
const R = (ym, store, h, o) => Object.assign({ ym, emp_id: 'T1', name: '代號T1', store, status: 'draft', net: 1, total_hours: h, support_hours: 0, is_full_time: false }, o || {});
const HOL = monthsOf('2026-01', '2028-12').map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' }));
const SHOPS = REST6.concat(NEW3).map((c) => ({ code: c, name: c + '（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: /^MZT/.test(c) ? 'mzt' : 'sxl' }));
/** o：hire、leave、src（換一版 Payroll.gs）、table（換掉起算月表）、ft（正職）、item（已存在的薪資明細列，沒給＝空） */
function env(st, ym, run, o) {
  o = o || {};
  const emp = (o.ft ? H.ftEmp : H.ptEmp)({ emp_id: 'T1', name: '代號T1', store: st, labor_ins: 500, health_ins: 0, wage: 200, hire_date: o.hire, leave_date: o.leave || '' });
  const s = H.load({ today: ym + '-28', payrollSrc: o.src, data: { master: [emp], holiday: HOL, run: J(run), config: [{ key: 'pt_attend_plus', value: 0, note: '', store: '' }, { key: 'pt_tenure_plus', value: 0, note: '', store: '' }],
    item: J(o.item || []), input: [], bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [], store: SHOPS },
    clock: { [st]: { roster: [{ emp_id: 'T1', name: '代號T1', active: true }], approved: [], events: [], leave: [], requests: [], managers: [{ key: 'MK', active: 'true' }] } } });
  vm.runInContext(`CONFIG.ADMIN_KEY = 'k'; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`
    + (o.table ? 'PAY_STORE_START_YM = ' + JSON.stringify(o.table) + ';' : ''), s);
  return s;
}
/** 整條 handlePayrollCalc：回 T1 那一列。計算失敗、沒有剛好一列 T1 都丟錯（不可以當成「沒有折算」；Codex NOTE 5） */
function calcT1(st, ym, run, o) {
  const c = J(env(st, ym, run, o).call('handlePayrollCalc', { admin_key: KEY, ym, store: st, dry_run: true }));
  if (!c.ok) throw new Error(ym + ' 計算失敗：' + JSON.stringify(c).slice(0, 200));
  const rows = (c.results || []).filter((r) => r.emp_id === 'T1');
  if (rows.length !== 1 || !Array.isArray(rows[0].earn)) throw new Error(ym + ' ' + st + '：結果裡 T1 有 ' + rows.length + ' 列（要剛好 1 列）');
  return rows[0];
}
const NONE = '沒有折算明細';
function payRow(r) {
  const it = r.earn.filter((i) => i.item_key === 'annual_payout');
  if (it.length > 1) throw new Error('折算明細有 ' + it.length + ' 筆');
  return it.length ? [it[0].qty, it[0].amount] : NONE;
}
/** 這個月離職的折算 [時數, 金額]；沒有那一筆明細＝NONE（跟「有一筆 0H、0 元」分開） */
const payout = (st, ym, run, o) => payRow(calcT1(st, ym, run, Object.assign({ leave: ym + '-20' }, o)));
const JAN_MAY = (st) => monthsOf('2027-01', '2027-05').map((m) => R(m, st, 120));

console.log('══ 一、手算：三店 12 月不進比例 ══');
NEW3.forEach((st) => {
  const o = { hire: '2026-12-10' }, z = { hire: '2026-12-10', src: OLD };
  eq('H1 ' + st + '：12 月草稿 20H → 16.55H＝3,310', payout(st, '2027-06', [R('2026-12', st, 20)].concat(JAN_MAY(st)), o), [16.55, 3310]);
  eq('H1 ' + st + '：改動前 14.25H＝2,850（對照）', payout(st, '2027-06', [R('2026-12', st, 20)].concat(JAN_MAY(st)), z), [14.25, 2850]);
  eq('H1 ' + st + '：12 月草稿 0H → 16.55H＝3,310', payout(st, '2027-06', [R('2026-12', st, 0)].concat(JAN_MAY(st)), o), [16.55, 3310]);
  eq('H1 ' + st + '：改動前 13.79H＝2,758（對照）', payout(st, '2027-06', [R('2026-12', st, 0)].concat(JAN_MAY(st)), z), [13.79, 2758]);
});
{
  const st = 'MZTMC', runs = [R('2026-12', st, 0), R('2027-01', st, 120), R('2027-02', st, 120)], o = { hire: '2026-03-10' };
  eq('H2 滿 1 年 56H、前面只有 1、2 月 → 38.62H＝7,724', payout(st, '2027-03', runs, o), [38.62, 7724]);
  eq('H2 改動前 25.75H＝5,150（對照）', payout(st, '2027-03', runs, Object.assign({ src: OLD }, o)), [25.75, 5150]);
  eq('12 月那列已鎖定也一樣不算', payout(st, '2027-03', [R('2026-12', st, 0, { status: 'final' })].concat(runs.slice(1)), o), [38.62, 7724]);
  eq('更早的試用月份（2026-10、11）一樣不算', payout(st, '2027-03', [R('2026-10', st, 5), R('2026-11', st, 60)].concat(runs), o), [38.62, 7724]);
  eq('三店同仁 12 月那列的支援時數也不算（整列不算）', payout(st, '2027-03', [R('2026-12', st, 0, { support_hours: 40 })].concat(runs.slice(1)), o), [38.62, 7724]);
  eq('起算月當月（2027-01）要算：1 月 60H、2 月 120H → 平均 90 → 28.97H＝5,794', payout(st, '2027-03', [R('2027-01', st, 60), runs[2]], o), [28.97, 5794]);
}

console.log('\n══ 二、月份不足 ══');
{
  const st = 'MZTRG', o = { hire: '2026-07-15', leave: '2027-01-20' }, dec = [R('2026-12', st, 20)];
  eq('H3 2027-01 前面只有 12 月草稿 → 沒有任何月份＝沒有折算明細', payout(st, '2027-01', dec, o), NONE);
  const inf = (x) => { const a = J(env(st, '2027-01', dec, Object.assign({}, o, x)).call('payAnnualInfo', '2027-01', st)).T1; return a && [a.days, a.quota_h, a.left_h, a.ratio]; };
  eq('H3 額度資料在（3 天），額度／剩餘／比例都是 0', inf(), [3, 0, 0, 0]);
  eq('H3 改動前額度 2.8H、比例 0.11（對照）', inf({ src: OLD }), [3, 2.8, 2.8, 0.11]);
  eq('H3 改動前 2.76H＝552（對照）', payout(st, '2027-01', dec, Object.assign({ src: OLD }, o)), [2.76, 552]);
  eq('H3 跟完全沒有 12 月那列一樣', J(env(st, '2027-01', dec, o).call('payAnnualInfo', '2027-01', st)), J(env(st, '2027-01', [], o).call('payAnnualInfo', '2027-01', st)));
  eq('H3 2027-02 只有 1 月 120H → 16.55H＝3,310', payout(st, '2027-02', dec.concat([R('2027-01', st, 120)]), { hire: '2026-07-15' }), [16.55, 3310]);   // 另一個情境：2027-02-20 離職（payout 預設）
}

console.log('\n══ 三、調店、同月跨店、支援 ══');
{
  const o = { hire: '2026-12-10' }, z = { hire: '2026-12-10', src: OLD };   // 到職日只用來決定額度 24H
  const moved = monthsOf('2026-07', '2026-12').map((m) => R(m, 'SSLGF', 100, { status: 'final' })).concat([R('2026-12', 'MZTRG', 10)], JAN_MAY('MZTRG'));
  eq('H4 光復調瑞光：光復 7～12 月照算、瑞光 12 月草稿不算 → 15.05H＝3,010', payout('MZTRG', '2027-06', moved, o), [15.05, 3010]);
  eq('H4 改動前 15.17H＝3,034（對照）', payout('MZTRG', '2027-06', moved, z), [15.17, 3034]);
  const back = [R('2026-11', 'MZTMC', 30), R('2026-12', 'MZTMC', 30)].concat(JAN_MAY('SSLGF'));
  eq('三店調去光復：看列掛在哪家店，三店 11、12 月不算 → 16.55H＝3,310', payout('SSLGF', '2027-06', back, o), [16.55, 3310]);
  const sup = [R('2026-12', 'SSLGF', 100, { support_hours: 30 })].concat(JAN_MAY('SSLGF'));
  eq('光復同仁 12 月去支援：時數在光復那一列，照算（跟改動前相同）', payout('SSLGF', '2027-06', sup, o), payout('SSLGF', '2027-06', sup, z));
  const two = [R('2027-01', 'MZTMC', 60), R('2027-01', 'SSLGF', 60)].concat(JAN_MAY('MZTMC').slice(1));
  eq('起算月以後同一個月兩家店各一列：照舊相加 → 16.55H＝3,310', payout('MZTMC', '2027-06', two, o), [16.55, 3310]);
}

console.log('\n══ 三之二、同月跨店、月份沒補零、計算月份交界、表裡沒有的店 ══');
{
  const sNow = env('SSLGF', '2027-03', [], { hire: '2026-12-10' }), sOld = env('SSLGF', '2027-03', [], { hire: '2026-12-10', src: OLD });
  const hours = (s, run, ym) => Math.round(s.call('payPtAnnualRatio', run, 'T1', ym) * 174 * 1000) / 1000;   // 回推成每月平均時數
  const both = (run, ym) => [hours(sNow, run, ym), hours(sOld, run, ym)];   // [本版, 改動前]
  eq('同一人 12 月美村 40H＋光復 100H → 平均 100（改動前 140）', both([R('2026-12', 'MZTMC', 40), R('2026-12', 'SSLGF', 100)], '2027-03'), [100, 140]);
  eq('月份寫成 2026-9 也排除：剩 1 月 120H（改動前 80）', both([R('2026-9', 'MZTMC', 40), R('2027-01', 'MZTMC', 120)], '2027-03'), [120, 80]);
  NEW3.forEach((st) => {
    const run = [R('2026-11', st, 60), R('2026-12', st, 100)];
    eq(st + '：計算月份 2026-12 不變（11 月照算）', both(run, '2026-12'), [60, 60]);
    eq(st + '：計算月份 2027-01 剔除 12 月與更早（改動前 80）', both(run, '2027-01'), [0, 80]);
    eq(st + '：計算月份 2027-01 只剔除三店的 12 月，光復 12 月照算', both([R('2026-12', st, 100), R('2026-12', 'SSLGF', 60)], '2027-01'), [60, 160]);
  });
  const run = [R('2026-12', 'MZTMC', 20), R('2027-01', 'MZTMC', 120)];
  const sNo = env('SSLGF', '2027-03', [], { hire: '2026-12-10', table: { MZTWX: '2027-01', MZTRG: '2027-01' } });
  eq('表裡沒有美村 → 美村跟改動前相同', [hours(sNo, run, '2027-03'), hours(sOld, run, '2027-03')], [70, 70]);
  eq('同一份資料在完整的表下美村會不同（比對抓得到）', hours(sNow, run, '2027-03'), 120);
}

console.log('\n══ 四、其他店、2026 年的計算月份、空表都跟改動前相同 ══');
{
  let seed = 20261231; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const sNow = env('SSLGF', '2027-06', [], { hire: '2026-12-10' }), sOld = env('SSLGF', '2027-06', [], { hire: '2026-12-10', src: OLD }), sNil = env('SSLGF', '2027-06', [], { hire: '2026-12-10', table: {} });
  const MS = monthsOf('2025-06', '2028-06');
  const bag = (stores) => MS.filter(() => rnd() < 0.7).map((m) => R(m, pick(stores), pick([0, 20, 87.5, 120, 176]), { status: pick(['draft', 'final']), support_hours: pick([0, 0, 12.25]) }));
  const cmp = (n, stores, yms, s) => { let bad = 0, used = 0; for (let i = 0; i < 2000; i++) { const b = bag(stores), ym = pick(yms), a = s.call('payPtAnnualRatio', b, 'T1', ym); if (a > 0) used++; if (a !== sOld.call('payPtAnnualRatio', b, 'T1', ym)) bad++; } eq(n + '：2,000 組 0 差異', [bad, used > 1500], [0, true]); return bad; };
  cmp('其他六店（任何計算月份）', REST6.concat(['']), MS.slice(6), sNow);
  cmp('三店，計算月份 2026-12 以前', NEW3, MS.filter((m) => m >= '2026-01' && m <= '2026-12'), sNow);
  cmp('表是空的，九店混在一起', REST6.concat(NEW3), MS.slice(6), sNil);
  cmp('三店，計算月份 2028-01 以後（往前收不到 2026 年）', NEW3, MS.filter((m) => m >= '2028-01'), sNow);
  let diff = 0; for (let i = 0; i < 300; i++) { const b = bag(NEW3); if (sNow.call('payPtAnnualRatio', b, 'T1', '2027-06') !== sOld.call('payPtAnnualRatio', b, 'T1', '2027-06')) diff++; }
  eq('反例：三店 2027-06 同樣的隨機資料大多會不同（比對抓得到差異）', diff > 200, true);
  REST6.forEach((st) => { const r = [R('2026-12', st, 20)].concat(JAN_MAY(st)); eq(st + '：整條計算照舊算進 12 月 → 14.25H＝2,850', payout(st, '2027-06', r, { hire: '2026-12-10' }), [14.25, 2850]); });
  const ftRun = [R('2026-12', 'MZTMC', 0, { is_full_time: true })].concat(JAN_MAY('MZTMC'));
  const ftRow = (src) => calcT1('MZTMC', '2027-06', ftRun, { hire: '2026-12-10', leave: '2027-06-20', ft: true, src });   // 沒有 T1 那列會丟錯
  eq('三店正職不看比例：整份計算結果逐字相同', ftRow(undefined), ftRow(OLD));
  eq('三店正職那一列真的有折算（24H）', payRow(ftRow(undefined))[0], 24);
  const mix = [R('2026-12', 'MZTMC', 20), R('2027-01', 'MZTMC', 120), R('2026-12', 'MZTMC', 40, { emp_id: 'T2' }), R('2027-01', 'MZTMC', 60, { emp_id: 'T2' }), R('2026-12', 'SSLGF', 30, { emp_id: 'T3' })];
  eq('多位同仁混在一起：各算各的（T1 120、T2 60、T3 光復 30）', ['T1', 'T2', 'T3'].map((id) => Math.round(sNow.call('payPtAnnualRatio', mix, id, '2027-03') * 174 * 1000) / 1000), [120, 60, 30]);
}

console.log('\n══ 四之二、舊折算紀錄「發過沒有」的辨識不受起算月影響（Codex NOTE 3）══');
{
  const IT = (ym, st, q, o) => Object.assign({ ym, emp_id: 'T1', store: st, item_key: 'annual_payout', item_name: '特休未休折算', qty: q, rate: 200, amount: q * 200, source: 'manual', memo: '' }, o || {});
  const F = (ym, st, h, o) => R(ym, st, h, Object.assign({ status: 'final', ratio: 1 }, o));
  const UNPAID = (ym) => '特休折算：' + ym + ' 有沒有年度標記的舊折算紀錄（改版前已鎖或手動明細），系統當成已發、這次不發，請人工確認是否已發';
  const res = (a) => { const r = calcT1(...a); return [payRow(r), r.annual_check || '']; };
  const S = (st, dec, q, x) => [st, '2027-02', (dec == null ? [] : [R('2026-12', st, dec)]).concat([F('2027-01', st, 87)]), Object.assign({ hire: '2026-01-15', leave: '2027-02-20', item: [IT('2027-01', st, q)] }, x)];
  const same = (n, a) => eq(n + '：整列結果跟改動前逐欄相同', calcT1(...a), calcT1(a[0], a[1], a[2], Object.assign({}, a[3], { src: OLD })));
  NEW3.forEach((st) => {
    eq('S1 ' + st + '：12 月 20H、舊紀錄 5H → 不發＋提醒', res(S(st, 20, 5)), [NONE, UNPAID('2027-01')]);
    same('S1 ' + st, S(st, 20, 5));
  });
  const m = 'MZTMC';
  eq('S2 舊紀錄 2H＝上一年度的結算 → 發 28H＝5,600、沒提醒', res(S(m, 20, 2)), [[28, 5600], '']);
  eq('S3 12 月 100H、舊紀錄 5H → 發 28H、沒提醒', res(S(m, 100, 5)), [[28, 5600], '']);
  eq('S4 12 月 100H、舊紀錄 14H → 不發＋提醒', res(S(m, 100, 14)), [NONE, UNPAID('2027-01')]);
  eq('S5 12 月 0H、舊紀錄 8H → 不發＋提醒', res(S(m, 0, 8)), [NONE, UNPAID('2027-01')]);
  eq('S6 沒有 12 月那列、8H → 照舊退回這個月的比例、發 28H', res(S(m, null, 8)), [[28, 5600], '']);
  eq('S6 沒有 12 月那列、13H → 不發＋提醒', res(S(m, null, 13)), [NONE, UNPAID('2027-01')]);
  [8, 13].forEach((q) => same('S6 ' + q + 'H（這種 0 跟起算月無關）', S(m, null, q)));
  const s7 = [m, '2027-03', [R('2026-12', m, 20), F('2027-01', m, 87), F('2027-02', m, 87)], { hire: '2026-02-15', leave: '2027-03-20', item: [IT('2027-02', m, 10)] }];
  eq('S7 紀錄在 2027-02（比例沒變 0、只是變大）→ 不發＋提醒', res(s7), [NONE, UNPAID('2027-02')]);
  same('S7', s7);
  const y27 = [R('2026-12', m, 20)].concat(monthsOf('2027-01', '2027-12').map((ym) => F(ym, m, 87)));
  const s8 = (source) => [m, '2028-01', y27, { hire: '2026-01-15', item: [IT('2027-01', m, 5, { source })] }];
  eq('S8 2028-01 週年結算、來源空白 → 不發＋提醒', res(s8('')), [NONE, UNPAID('2027-01')]);
  eq('S8 來源是手動 → 既有規則照發 28H＋手動明細提醒', [res(s8('manual'))[0], /週年結算不看手動明細/.test(res(s8('manual'))[1])], [[28, 5600], true]);
  ['', 'manual'].forEach((x) => same('S8 來源「' + x + '」', s8(x)));
  eq('S9 之後轉正職 → 不發＋提醒', res(S(m, 20, 5, { ft: true })), [NONE, UNPAID('2027-01')]);

  const s10 = [m, '2028-01', monthsOf('2027-01', '2027-12').map((ym) => F(ym, m, ym < '2027-06' ? 20 : 174)), { hire: '2026-01-15', item: [IT('2027-01', m, 18, { source: '' })], table: { MZTMC: '2027-06' } }];
  eq('S10 起算月較晚的店、週年結算：舊紀錄 18H → 不發＋提醒', res(s10), [NONE, UNPAID('2027-01')]);
  eq('S10 對照：同一份資料沒有舊紀錄 → 發 56H（起算月有套到這次的時數）', res([s10[0], s10[1], s10[2], Object.assign({}, s10[3], { item: [] })]), [[56, 11200], '']);

  /* 隨機：發不發、提醒整包跟改動前逐字相同；六店連額度與時數都相同 */
  let seed = 9888; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const cnt = { n: 0, unpaid: 0, paid: 0, qty: 0, bad: 0, six: 0, sixBad: 0 };
  for (let i = 0; i < 600; i++) {
    const three = i % 3 !== 0, st = pick(three ? NEW3 : REST6), hm = 1 + Math.floor(rnd() * 5), rec = '2027-' + String(hm).padStart(2, '0');
    const hire = '2026-' + String(hm).padStart(2, '0') + '-' + pick(['02', '15', '28']), settle = rnd() < 0.25;
    const ym = settle ? '2028-' + rec.slice(5) : monthsOf(rec, '2027-12')[1 + Math.floor(rnd() * 4)];
    const run = monthsOf('2026-07', '2027-12').filter((x) => x < ym && (x === rec || rnd() < 0.6)).map((x) => (x >= '2027-01' ? F : R)(x, three && x < '2027-01' && rnd() < 0.2 ? pick(REST6) : st, pick([0, 20, 87, 120, 174])));
    const o = { hire, leave: settle ? '' : ym + '-28', item: [IT(rec, st, pick([1, 3, 5, 8, 12, 14, 20, 24, 40]), { source: pick(['manual', '', 'manual']) })] };
    const get = (src) => { const a = J(env(st, ym, run, Object.assign({ src }, o)).call('payAnnualInfo', ym, st)).T1; return { a, k: JSON.stringify([a.payout_check || null, a.payout_paid_ym || '', a.payout_ps || null]) }; };
    const A = get(undefined), B = get(OLD);
    cnt.n++; if (A.k !== B.k) cnt.bad++;
    if (/legacy_unpaid/.test(A.k)) cnt.unpaid++; else if (A.a.payout_h > 0) cnt.paid++;
    if (three && A.a.payout_h !== B.a.payout_h) cnt.qty++;
    if (!three) { cnt.six++; if (JSON.stringify(A.a) !== JSON.stringify(B.a)) cnt.sixBad++; }
  }
  eq('隨機 600 組：發不發與提醒跟改動前 0 差異；六店 200 組整包 0 差異', [cnt.n, cnt.bad, cnt.six, cnt.sixBad], [600, 0, 200, 0]);
  eq('隨機資料兩種結果都有、三店要發時的時數確實會不同（比對有效）', [cnt.unpaid > 100, cnt.paid > 100, cnt.qty > 30], [true, true, true]);
  console.log('  （不發＋提醒 ' + cnt.unpaid + '、照發 ' + cnt.paid + '、三店時數不同 ' + cnt.qty + '）');
}

console.log('\n══ 四之三、跟 #396 疊在一起：兩包同時觸發 ══');
{
  const m = 'MZTMC', o = { hire: '2026-06-10' }, OTHER = { name: '別人' };
  const YR = monthsOf('2027-01', '2027-11'), own = YR.map((ym) => R(ym, m, 120)), oth = YR.map((ym) => R(ym, 'SSLGF', 180, OTHER)), dec = R('2026-12', m, 20);
  eq('T1 別人的列、起算月以前的列都不算 → 38.62H＝7,724', payout(m, '2027-12', own.concat(oth, [dec]), o), [38.62, 7724]);
  eq('T1 拿掉起算月這一包：35.94H＝7,188（對照）', payout(m, '2027-12', own.concat(oth, [dec]), Object.assign({ src: OLD }, o)), [35.94, 7188]);
  eq('T1 拿掉 #396：56H＝11,200（對照）', payout(m, '2027-12', own.concat(oth, [dec]), Object.assign({ src: require('./helpers/strip-fx1230-annual')(NOW) }, o)), [56, 11200]);
  eq('T2 第 12 個月在光復 100H 要算 → 38.08H＝7,616', payout(m, '2027-12', own.concat(oth, [dec, R('2026-12', 'SSLGF', 100)]), o), [38.08, 7616]);
  const item = [{ ym: '2027-01', emp_id: 'T1', store: m, item_key: 'annual_payout', item_name: '特休未休折算', qty: 5, rate: 200, amount: 1000, source: 'manual', memo: '' }];
  const t3 = calcT1(m, '2027-02', [dec, R('2026-12', 'SSLGF', 180, OTHER), R('2027-01', m, 87, { status: 'final', ratio: 1 })], { hire: '2026-01-15', leave: '2027-02-20', item });
  eq('T3 認舊紀錄照主線、時數只看本人 → 發 28H＝5,600', [payRow(t3), t3.annual_check || ''], [[28, 5600], '']);
  const t3b = calcT1(m, '2027-02', [R('2027-01', m, 87, { status: 'final', ratio: 1 }), R('2027-01', 'SSLGF', 87, OTHER)], { hire: '2026-01-15', leave: '2027-02-20', item: [Object.assign({}, item[0], { qty: 13, amount: 2600 })] });
  eq('T3b 退回這個月的比例也照主線 → 發 28H', [payRow(t3b), t3b.annual_check || ''], [[28, 5600], '']);
  const MAIN = require('./helpers/strip-pt-ratio-start')(require('./helpers/strip-fx1230-annual')(NOW));   // 兩包都拿掉＝主線
  const lg = (st, extra, q) => [st, '2027-02', extra.concat([R('2027-01', st, 87, { status: 'final', ratio: 1 })]), { hire: '2026-01-15', leave: '2027-02-20', item: [Object.assign({}, item[0], { store: st, qty: q, amount: q * 200 })] }];
  [['T5 美村', lg(m, [R('2026-01', m, 100), R('2026-12', m, 20)], 5)], ['T6 光復', lg('SSLGF', [R('2026-01', 'SSLGF', 100), R('2026-12', 'SSLGF', 20)], 5)], ['T7 光復、11 月有別人 5H', lg('SSLGF', [R('2026-11', 'SSLGF', 5, OTHER), R('2026-12', 'SSLGF', 87)], 8)]].forEach(([n, a]) => {
    const x = calcT1(...a), y = calcT1(a[0], a[1], a[2], Object.assign({ src: MAIN }, a[3]));
    eq(n + '：不發＋提醒，跟主線相同', [payRow(x), /2027-01 有沒有年度標記的舊折算紀錄/.test(x.annual_check || ''), x.annual_check === y.annual_check, payRow(y)], [NONE, true, true, NONE]);
  });
  eq('T4 離職月之後 → 沒有額度', J(env(m, '2027-06', JAN_MAY(m), { hire: '2026-01-15', leave: '2027-02-20' }).call('payAnnualInfo', '2027-06', m)), { T1: null });
}

console.log('\n══ 五、起算月表 ══');
{
  const t = J(vm.runInContext('PAY_STORE_START_YM', env('SSLGF', '2027-01', [], { hire: '2026-12-10' })));
  eq('只有美村、文心、瑞光，都是 2027-01', t, { MZTMC: '2027-01', MZTWX: '2027-01', MZTRG: '2027-01' });
  eq('格式都是 YYYY-MM（寫錯會整段比錯）', Object.keys(t).every((k) => /^\d{4}-(0[1-9]|1[0-2])$/.test(t[k])), true);
  const run = [R('2027-04', 'MZTXX', 10)].concat(monthsOf('2027-05', '2027-10').map((m) => R(m, 'MZTXX', 120)));
  const r = (table) => env('SSLGF', '2027-11', [], { hire: '2026-12-10', table }).call('payPtAnnualRatio', run, 'T1', '2027-11');
  eq('以後新店：加一行 2027-05 → 4 月試用不算', [r({ MZTXX: '2027-05' }), r({})], [120 / 174, (730 / 7) / 174]);
}
console.log(fail ? `\n❌ ${fail} 項失敗（通過 ${pass}）` : `\n✅ 計時特休比例不算各店起算月以前 (${pass}/${pass})`);
process.exit(fail ? 1 : 0);
