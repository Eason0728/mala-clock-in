/* 鎖月「同一帳號重複單」：兩張都沒填時段時改看時數合計（2026-12-01 主管定案「可以」，comp-xstore r6-D，可單獨拿掉）
 *
 * 規則原文：同一個帳號、同一天的兩張已核准單都沒填時段時，改看時數加起來有沒有超過一天 8 小時。
 *   不超過 8 小時：放行（例：出差 7＋補休 1、特休 4＋事假 4）。超過 8 小時：照舊擋（例：出差 8＋補休 1、特休 8＋病假 8）。
 *   兩張都有填時段的單，照原本的方式比時段，不變。只影響鎖月時擋不擋，不改任何人的薪資金額。
 * 規則沒講到的一律維持現行（照擋）：同一天三張以上；時數空白或 0；跨帳號；同一種假別兩張。
 * 2026-12-01 追加（主管「改程式」）：一張沒填時段、另一張有有效時段（開始、結束都合法）也看時數合計；有時段那張時間無效照擋。
 * 基準＝r6-A＋B 那一版（aeff95d；沒有就跳過基準比對）。期望值手算寫死。 */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { load } = require('./helpers/payroll-vm');
let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + g + '\n   應為 ' + w); }
};
const J = (x) => JSON.parse(JSON.stringify(x));
const s = load({ data: {}, clock: {} });
let rid = 0;
const R = (o) => Object.assign({ id: 'q' + (++rid), kind: 'leave', status: 'approved', date: '2026-11-16', leave_type: '補休', start: '', end: '', hours: 1, voided_at: '', mirror_src: '' }, o);
const acct = (rows, o) => Object.assign({ key: 'ID:S-HQ|HQ-10', store: 'MZTHQ', store_name: '墨竹亭品牌辦公室', acct: 'HQ-10', role: 'home', rows }, o || {});
// 列一律先經 payDupRow_（跟正式 payDupXacctStore_ 一樣從申請分頁整理；原始時段欄真的空白才有 nospan）
const core = (accts, opt) => J(s.call('payDupXacctCore_', J(accts.map((A) => Object.assign({}, A, { rows: A.rows.map((r) => J(s.call('payDupRow_', J(r)))) }))), J(opt || { ym: '2026-11' }))).map((x) => [x.date, x.cats, x.pay]);
const TRIP = (h, o) => R(Object.assign({ kind: 'trip', leave_type: '出差', hours: h }, o || {}));
const LV = (t, h, o) => R(Object.assign({ leave_type: t, hours: h }, o || {}));

console.log('══ 規則內：放行 ══');
eq(core([acct([TRIP(7), LV('補休', 1)])]), [], '出差 7＋補休 1（都沒時段、合計 8）→ 放行（呂杰 11/16 那兩張的形狀）');
eq(core([acct([LV('特休假', 4), LV('事假', 4)])]), [], '特休 4＋事假 4 → 放行');
eq(core([acct([TRIP(3.5), LV('病假', 2.25)])]), [], '出差 3.5＋病假 2.25（合計 5.75）→ 放行');
console.log('\n══ 規則內：照擋 ══');
eq(core([acct([TRIP(8), LV('補休', 1)])]), [['2026-11-16', ['c'], true]], '出差 8＋補休 1（合計 9）→ 照擋');
eq(core([acct([LV('特休假', 8), LV('病假', 8)])]), [['2026-11-16', ['b'], true]], '特休 8＋病假 8 → 照擋');
eq(core([acct([TRIP(7, { start: '09:00', end: '16:00' }), LV('補休', 1, { start: '15:00', end: '16:00' })])]), [['2026-11-16', ['c'], true]], '兩張都有時段且重疊 → 照原本比時段（擋）');
eq(core([acct([TRIP(7, { start: '09:00', end: '16:00' }), LV('補休', 1, { start: '21:00', end: '22:00' })])]), [], '兩張都有時段不重疊 → 照原本（放行，跟改版前一樣）');
console.log('\n══ 規則沒講到：維持現行（照擋）══');
eq(core([acct([TRIP(7, { start: '09:00' }), LV('補休', 1)])]), [['2026-11-16', ['c'], true]], '一張只填開始時間 → 不算「都沒填」，照擋');
eq(core([acct([TRIP(4), LV('補休', 1), LV('事假', 2)])]).length, 3, '同一天三張都沒時段（合計 7）→ 照擋（三組都列）');
eq(core([acct([TRIP(7), LV('補休', '')])]), [['2026-11-16', ['c'], true]], '時數空白 → 照擋');
eq(core([acct([TRIP(7), LV('補休', 0)])]), [['2026-11-16', ['c'], true]], '時數 0 → 照擋');
eq(core([acct([LV('補休', 4), LV('補休', 4)])]), [['2026-11-16', ['b'], true]], '同一種假別兩張（補休 4＋補休 4）→ 照擋');
eq(core([acct([TRIP(4), TRIP(4)])]), [['2026-11-16', ['b'], true]], '兩張出差 → 照擋');
eq(core([acct([TRIP(7)]), acct([LV('補休', 1)], { key: 'ID:S-LZL|MZTLZL13', store: 'MZTLZL', acct: 'MZTLZL13', role: 'pay' })]), [['2026-11-16', ['a', 'c'], false]], '跨帳號（一邊出差一邊補休、補休不在計薪那家）→ 照原規則（只提醒、不受影響）');
eq(core([acct([TRIP(7), LV('補休', 1, { status: 'pending' })])], { ym: '2026-11', statuses: ['approved', 'pending'] }), [['2026-11-16', ['c'], true]], '第二階段（含審核中）有一張不是已核准 → 照擋');
eq(core([acct([TRIP(7), LV('補休', 1), LV('事假', 1, { date: '2026-11-17' })])]), [], '另一天的單不算進「同一天幾張」→ 11/16 仍是兩張、放行');
console.log('\n══ 外部審查第五輪：不捨入、無效時間不算「沒填」 ══');
eq(core([acct([TRIP(7), LV('補休', 1.004)])]), [['2026-11-16', ['c'], true]], '出差 7＋補休 1.004（合計 8.004 > 8）→ 照擋（不先捨入）');
eq(core([acct([TRIP(7), LV('補休', 1, { start: '25:00' })])]), [['2026-11-16', ['c'], true]], '補休開始欄填無效時間 25:00（正規化後是空的）→ 不算「沒填時段」、照擋');
eq(core([acct([TRIP(7), LV('補休', 1, { start: '  ', end: '' })])]), [], '開始欄只有空白字元＝真的沒填 → 放行');
eq(J(s.call('payDupXacctCore_', J([acct([TRIP(7), LV('補休', 1)])]), J({ ym: '2026-11' }))).length, 1, '沒經 payDupRow_ 的列（沒有 nospan，例：營運系統共用案例檔）→ 照舊擋');

console.log('\n══ 12/1 追加：一張有有效時段、一張沒填時段 ══');
// 同帳號兩張都是請假（假別不同）cats＝'b'（看 kind）；出差＋請假＝'c'。
// 手算：①1.5+0.25=1.75≤8 放行 ②7+1=8≤8 放行 ③8+0.25=8.25>8 擋 ④同假別 擋 ⑤三張 擋（三組） ⑥⑦⑧有時段那張無效 擋
eq(core([acct([LV('補休', 1.5, { start: '15:00', end: '16:30' }), LV('特休假', 0.25)], { key: 'ID:S-GF|E01', store: 'MZTGF', acct: 'E01' })]).map((x) => x[0]), [], '補休 1.5（15:00–16:30）＋特休 0.25（代開沒時段）→ 放行（E01 11/04 的形狀）');
eq(core([acct([LV('特休假', 0.25), LV('補休', 1.5, { start: '15:00', end: '16:30' })])]), [], '同上、兩張順序對調 → 放行');
eq(core([acct([TRIP(7, { start: '09:00', end: '16:00' }), LV('補休', 1)])]), [], '出差 7（09:00–16:00）＋補休 1（沒時段、合計 8）→ 放行');
eq(core([acct([TRIP(8, { start: '09:00', end: '18:00' }), LV('補休', 0.25)])]), [['2026-11-16', ['c'], true]], '有時段 8＋沒時段 0.25（合計 8.25）→ 擋');
eq(core([acct([LV('補休', 1.5, { start: '15:00', end: '16:30' }), LV('補休', 0.25)])]), [['2026-11-16', ['b'], true]], '同假別一有一無（補休＋補休）→ 擋');
eq(core([acct([TRIP(2, { start: '09:00', end: '11:00' }), TRIP(1)])]), [['2026-11-16', ['b'], true]], '兩張出差一有一無 → 擋');
eq(core([acct([LV('補休', 1.5, { start: '15:00', end: '16:30' }), LV('特休假', 0.25), LV('事假', 1)])]).length, 3, '三張（有時段補休＋沒時段特休＋沒時段事假，合計 2.75）→ 擋（三組都列）');
eq(core([acct([LV('補休', 1.5, { start: '25:00', end: '16:30' }), LV('特休假', 0.25)])]), [['2026-11-16', ['b'], true]], '有時段那張開始填 25:00（無效）→ 擋');
eq(core([acct([LV('補休', 1.5, { start: '15:00', end: '25:00' }), LV('特休假', 0.25)])]), [['2026-11-16', ['b'], true]], '有時段那張結束填 25:00（無效）→ 擋');
eq(core([acct([LV('補休', 1.5, { start: '15:00' }), LV('特休假', 0.25)])]), [['2026-11-16', ['b'], true]], '有時段那張只有開始沒有結束 → 擋');
eq(core([acct([LV('補休', 1.5, { end: '16:30' }), LV('特休假', 0.25)])]), [['2026-11-16', ['b'], true]], '有時段那張只有結束沒有開始 → 擋');
eq(core([acct([LV('補休', '', { start: '15:00', end: '16:30' }), LV('特休假', 0.25)])]), [['2026-11-16', ['b'], true]], '有時段那張時數空白 → 擋');
eq(core([acct([LV('補休', 1.5, { start: '15:00', end: '16:30' }), LV('特休假', '')])]), [['2026-11-16', ['b'], true]], '沒時段那張時數空白 → 擋');
eq(core([acct([LV('補休', 1.5, { start: '15:00', end: '16:30' })]), acct([LV('特休假', 0.25)], { key: 'ID:S-LZL|MZTLZL13', store: 'MZTLZL', acct: 'MZTLZL13', role: 'pay' })]), [['2026-11-16', ['a'], false]], '跨帳號（一有一無、合計 1.75）→ 照原規則（只放寬同帳號）');
eq(core([acct([TRIP(7, { start: '09:00', end: '16:00' })]), acct([LV('補休', 1)], { key: 'ID:S-LZL|MZTLZL13', store: 'MZTLZL', acct: 'MZTLZL13', role: 'remind' })]), [['2026-11-16', ['a', 'c'], false]], '跨帳號出差有時段＋補休沒時段 → 照原規則');
eq(core([acct([LV('補休', 1.5, { start: '15:00', end: '16:30' }), LV('特休假', 0.25, { status: 'pending' })])], { ym: '2026-11', statuses: ['approved', 'pending'] }), [['2026-11-16', ['b'], true]], '第二階段（含審核中）一有一無、有一張不是已核准 → 照擋');
eq(J(s.call('payDupXacctCore_', J([acct([LV('補休', 1.5, { start: '15:00', end: '16:30' }), LV('特休假', 0.25)])]), J({ ym: '2026-11' }))).length, 1, '一有一無但沒經 payDupRow_（沒有 nospan）→ 照舊擋');
eq(core([acct([LV('補休', 1.5, { start: '15:00', end: '16:30' }), LV('特休假', 6.5)])]), [], '合計正好 8（1.5＋6.5）→ 放行');
eq(core([acct([LV('補休', 1.5, { start: '15:00', end: '16:30' }), LV('特休假', 6.504)])]), [['2026-11-16', ['b'], true]], '合計 8.004（不先捨入）→ 擋');

console.log('\n══ 只動鎖月重複單檢查：薪資計算引擎區段一行沒動 ══');
/* 2026-12-01（出勤資料存檔不凍結疊在 main ce0be60 上）：釘 main ce0be60 的 Payroll.gs（同 payroll-timing 對分段計時 PR 的做法）；
   存檔不凍結相對 ce0be60 的改動範圍另由 tests/att-save-no-freeze.test.js §7 守。讀不到 ce0be60（淺層複製）就照舊讀工作樹。 */
let P;
try { P = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', 'ce0be60334c91ac7a5ecfe1c895e0c1c65669bd5:apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); }
catch (e) { P = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8'); }
const eng = (x) => x.slice(x.indexOf('function payR0'), x.indexOf('/* ═══════════════════ Handlers'));
let PB = null;
try { PB = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', 'aeff95d:apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { PB = null; }
if (PB) {
  // 疊在上面的「補休抵加班算進支援店帳號補休」（feat/comp-ot-xstore）加的幾處先拿掉再比（範圍由 tests/comp-ot-xstore.test.js 第 13 段守）；那幾處全不在＝原樣比
  const XOT = require('./helpers/comp-ot-strip')(P), P0 = XOT.missing.length === XOT.n ? P : XOT.src;
  eq(XOT.missing.length === 0 || XOT.missing.length === XOT.n, true, '補休抵加班那幾處：要嘛全部都在、要嘛全部都不在');
  eq(eng(P0) === eng(PB), true, '引擎區段（payR0～Handlers）跟 r6-A＋B（aeff95d）逐位元組相同（補休抵加班那幾處拿掉後）');
  const strip = (x) => x.replace(/\n      if \(payDupUntimedFit_\(x, y, items\)\) continue;[^\n]*/, '').replace(/\/\*\* 同一個帳號、同一天兩張已核准單都沒填時段時[\s\S]*?\n}\n/, '').replace(/, mirror_src: S\(r\.mirror_src\),\n           nospan: [^\n]*/, ', mirror_src: S(r.mirror_src) };');
  const fnOf = (src, n) => { const a = src.indexOf('function ' + n + '('); if (a < 0) return null; const b = src.indexOf('\nfunction ', a + 10); return src.slice(a, b < 0 ? src.length : b).replace(/\n\/\*\*[\s\S]*$/, ''); };
  eq([strip(fnOf(P, 'payDupXacctCore_')) === fnOf(PB, 'payDupXacctCore_'), strip(fnOf(P, 'payDupRow_')) === fnOf(PB, 'payDupRow_'), !!fnOf(P, 'payDupUntimedFit_'), fnOf(PB, 'payDupUntimedFit_')],
    [true, true, true, null], '重複單檢查只多 payDupUntimedFit_ 一支＋payDupXacctCore_ 一行呼叫＋payDupRow_ 一個欄位（拿掉後跟基準逐位元組相同）');
} else console.log('⚠ 取不到 aeff95d（淺層複製？），略過基準比對');

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
