/* PAY-1 第 6 輪（2026-12-24 主管：只做「特休折算的橘字提醒開頁就看得到」，不動任何金額）。
 * 對抗審查 B1：提醒只出現在按「重新計算」那一次的回應，沒存下來；會計「開頁讀草稿 → 直接鎖定」時看不到、鎖定也不擋；
 * 每天 06:00 排程換成整月草稿之後，開頁就是讀草稿。靠提醒把關的路徑（R1 到職日更正、R2 週年月被登記離職後改掉、R3 同一人改名），單筆就是一整年未休時數。
 * 修法：handlePayrollCalc 把每人的 annual_check 文字存進草稿列 ot_info.annual_check（沒有提醒的人不加）；payroll_month 讀草稿時帶回每一列的 annual_check；
 *   舊草稿（沒有這個欄位）讀的時候用同一次 payroll_month 已經算好的 payAnnualInfo.payout_check 補上（唯讀、不多算一次、不碰金額）；
 *   同仁端（payRunItemsToResult 不帶 admin 旗標）一律拿掉。畫面：頁首一行、鎖定確認框列人數與名單（不擋）。
 * 引擎＝真程式（payroll-vm），資料全部虛構（代號）。手算：月工資 39,000 → 折算時薪 162.5；56H＝9,100。
 * 用法：node tests/fx1223-pay1-r6.test.js */
'use strict';
const vm = require('vm'), fs = require('fs'), path = require('path');
const H = require('./helpers/payroll-vm');
const J = (x) => JSON.parse(JSON.stringify(x));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const KEY = 'k', A = 'SSLGF', B = 'SSLB';
const E = (id, o) => H.ftEmp(Object.assign({ emp_id: id, name: '代號' + id, health_ins: 0, store: A }, o || {}));
const monthsOf = (a, b) => { const o = []; let [y, m] = a.split('-').map(Number); for (;;) { const ym = y + '-' + String(m).padStart(2, '0'); o.push(ym); if (ym === b) return o; m++; if (m > 12) { m = 1; y++; } } };

/* 兩家店的世界：master 列各自帶 store；每店名冊由 master 來；run／item 由呼叫端放 */
function env(master, o) {
  o = o || {};
  const data = { master, holiday: monthsOf('2026-04', '2027-12').map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' })), config: [], run: o.run || [], item: o.item || [], input: [], bonus: [], audit: [],
    leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
    store: [{ code: A, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }, { code: B, name: '乙店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] };
  const clock = {};
  [A, B].forEach((st) => { clock[st] = { roster: master.filter((m) => m.store === st).map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: [], events: [], leave: [], requests: [] }; });
  const s = H.load({ data, clock, today: o.today || '2027-02-05' });
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };
    payInboxNotify_ = function (t, x) { (globalThis.__NOTIFY = globalThis.__NOTIFY || []).push([t, x]); return true; };`, s);
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
  return s;
}
const RUN = (ym, id, name, st, ratio) => Object.assign({ ym, emp_id: id, name, store: st || A, status: 'final', net: 1 }, ratio == null ? {} : { ratio });
const PAYOUT = (ym, id, qty, amt, memo, st) => ({ ym, emp_id: id, item_type: 'earning', item_key: 'annual_payout', item_label: '特休未休折算', qty, rate: 162.5, amount: amt, source: 'auto', memo: memo || '', store: st || A });
const rowOf = (res, id) => ((res && res.results) || []).find((x) => String(x.emp_id) === id) || null;
const monthRow = (s, st, ym, id) => { const m = s.post('handlePayrollMonth', { ym, store: st }); return { m, row: rowOf(m.run, id) }; };
const runRowOf = (s, st, ym, id) => (s.__DATA.run || []).find((r) => r.ym === ym && r.store === st && String(r.emp_id) === id);
const otOf = (r) => { try { return JSON.parse((r && r.ot_info) || '{}') || {}; } catch (e) { return null; } };
const payOf = (row) => { const it = row && row.earn.find((i) => i.item_key === 'annual_payout'); return it ? [Number(it.qty), Number(it.amount)] : [0, 0]; };
const noMemo = (l) => l.map((x) => ({ item_key: x.item_key, item_label: x.item_label, qty: x.qty, rate: x.rate, amount: x.amount }));   // 草稿讀回的明細本來就不帶 memo（payRunItemsToResult 的 toLine，改版前就這樣）
const money = (row) => row && [row.total_hours, row.gross, row.deduction, row.net, JSON.stringify(noMemo(row.earn)), JSON.stringify(noMemo(row.ded))];

/* ───────── 情境 1（B1，R1 同工號不同人）：別店同工號不同人 → other_name 提醒 ───────── */
console.log('══ 1 別店同工號不同人（B1）：重新計算 → 開頁讀草稿 → 鎖定 → 鎖定後開頁，提醒都在 ══');
const W1 = () => env([E('E05', { name: '代號甲', hire_date: '2025-01-10', store: A }), E('E05', { name: '代號乙', hire_date: '2025-01-20', leave_date: '2026-12-20', store: B })]);
{
  const s = W1();
  const cB = s.post('handlePayrollCalc', { ym: '2026-12', store: B });
  const fB = s.post('handlePayrollFinalize', { ym: '2026-12', store: B, lock: true, operator: 'QA' });
  eq('1-0 準備：乙店 2026-12 離職折算 56H＝9,100 並鎖定', [cB.ok, fB.ok, payOf(rowOf(cB, 'E05'))], [true, true, [56, 9100]]);
  const c = s.post('handlePayrollCalc', { ym: '2027-01', store: A });
  const r0 = rowOf(c, 'E05');
  eq('1-1 甲店 2027-01 按重新計算：56H＝9,100、回應有 other_name 橘字', [c.ok, payOf(r0), /同工號但姓名不同/.test((r0 && r0.annual_check) || '')], [true, [56, 9100], true]);
  const o = otOf(runRowOf(s, A, '2027-01', 'E05'));
  eq('1-2 提醒存進草稿列 ot_info.annual_check（跟回應同一句）', o && o.annual_check, r0.annual_check);
  const { m, row } = monthRow(s, A, '2027-01', 'E05');
  eq('1-3 重新開頁（payroll_month 讀草稿）：這一列有同一句 annual_check、金額與重算回應逐欄相同', [m.run.status, row && row.annual_check, money(row)], ['draft', r0.annual_check, money(r0)]);
  // 證明讀的是「存下來的」、不是開頁時現算：乙店那筆改回草稿（現算已經沒有提醒），開頁仍有
  s.__DATA.run.forEach((r) => { if (r.store === B) r.status = 'draft'; });
  const live = J(s.call('payAnnualInfo', '2027-01', A)).E05 || {};
  const m2 = monthRow(s, A, '2027-01', 'E05');
  eq('1-4 現算已經沒有提醒（payout_check 空），開頁仍帶存下來的那句', [!live.payout_check, m2.row && m2.row.annual_check], [true, r0.annual_check]);
  const f = s.post('handlePayrollFinalize', { ym: '2027-01', store: A, lock: true, operator: 'QA' });
  eq('1-5 直接鎖定（不擋）：ok', f.ok, true);
  const m3 = monthRow(s, A, '2027-01', 'E05');
  eq('1-6 鎖定後開頁：status final、提醒照樣在', [m3.m.run.status, m3.row && m3.row.annual_check], ['final', r0.annual_check]);
  // 同仁端不可看到
  const run = runRowOf(s, A, '2027-01', 'E05');
  const items = s.__DATA.item.filter((i) => i.ym === '2027-01' && String(i.emp_id) === 'E05' && i.store === A);
  const emp = J(s.call('payRunItemsToResult', run, items));
  const my = J(s.call('payMyPayslipFor_', { emp_id: 'E05', name: '代號甲' }, A, '2027-01'));
  eq('1-7 同仁端（payRunItemsToResult 不帶旗標、我的薪資單）整份回應沒有任何特休折算提醒字', [JSON.stringify(emp).indexOf('annual_check') < 0 && JSON.stringify(emp).indexOf('特休折算：') < 0, my.ready === true && JSON.stringify(my).indexOf('annual_check') < 0 && JSON.stringify(my).indexOf('特休折算：') < 0], [true, true]);
  const admin = J(s.call('payRunItemsToResult', run, items, true));
  eq('1-8 管理端（帶旗標）才帶 annual_check，而且 ot_info 裡拿掉', [admin.annual_check, 'annual_check' in (admin.ot_info || {})], [r0.annual_check, false]);
}

/* ───────── 情境 2（R1）：到職日往前更正、跨到上個月＋改版前鎖過折算 ───────── */
console.log('\n══ 2 R1 到職日往前更正、改版前鎖過半年折算（沒有年度標記）→ legacy_unpaid 提醒 ══');
const W2 = () => env([E('D1', { name: '代號丁', hire_date: '2025-05-30' })], { today: '2027-06-03', run: [RUN('2026-06', 'D1', '代號丁')], item: [PAYOUT('2026-06', 'D1', 24, 3900, '')] });
{
  const s = W2();
  const c = s.post('handlePayrollCalc', { ym: '2027-05', store: A });
  const r0 = rowOf(c, 'D1');
  eq('2-1 重新計算：週年折算 0H（系統當成已發）＋舊折算紀錄提醒', [c.ok, payOf(r0), /2026-06 有沒有年度標記的舊折算紀錄/.test((r0 && r0.annual_check) || '')], [true, [0, 0], true]);
  const { row } = monthRow(s, A, '2027-05', 'D1');
  eq('2-2 開頁讀草稿：同一句提醒＋金額相同', [row && row.annual_check, money(row)], [r0.annual_check, money(r0)]);
  const f = s.post('handlePayrollFinalize', { ym: '2027-05', store: A, lock: true, operator: 'QA' });
  const m3 = monthRow(s, A, '2027-05', 'D1');
  eq('2-3 鎖定不擋；鎖定後開頁提醒仍在', [f.ok, m3.m.run.status, m3.row && m3.row.annual_check], [true, 'final', r0.annual_check]);
}

/* ───────── 情境 3（R2）：週年結算月被登記離職、那個月鎖了，之後離職日被改掉 ───────── */
console.log('\n══ 3 R2 週年結算月被登記離職、鎖定後離職日改掉（人沒走）→ 隔年週年結算 ══');
const W3 = () => env([E('F1', { name: '代號甲A', hire_date: '2024-10-28', leave_date: '2027-11-12' })], { today: '2027-11-03', run: [RUN('2026-10', 'F1', '代號甲A', A, 26 / 31)], item: [PAYOUT('2026-10', 'F1', 56, 9100, '')] });
{
  const s = W3();
  const c = s.post('handlePayrollCalc', { ym: '2027-10', store: A });
  const r0 = rowOf(c, 'F1');
  eq('3-1 重新計算：有提醒（2026-10 的舊紀錄）', [c.ok, /2026-10/.test((r0 && r0.annual_check) || '')], [true, true]);
  const { row } = monthRow(s, A, '2027-10', 'F1');
  eq('3-2 開頁讀草稿：同一句提醒＋金額相同', [row && row.annual_check, money(row)], [r0.annual_check, money(r0)]);
  const f = s.post('handlePayrollFinalize', { ym: '2027-10', store: A, lock: true, operator: 'QA' });
  const m3 = monthRow(s, A, '2027-10', 'F1');
  eq('3-3 鎖定不擋；鎖定後開頁提醒仍在', [f.ok, m3.m.run.status, m3.row && m3.row.annual_check], [true, 'final', r0.annual_check]);
}

/* ───────── 情境 4（R3）：同一人改過姓名 → 同一年度再到期 ───────── */
console.log('\n══ 4 R3 同一人改過主檔姓名、離職日延後 → other_name 提醒 ══');
const W4 = () => env([E('G1', { name: '代號戊（更正）', hire_date: '2025-08-01', leave_date: '2027-06-10' })], { today: '2027-07-03', run: [RUN('2027-02', 'G1', '代號戊')], item: [PAYOUT('2027-02', 'G1', 56, 9100, '特休年度起算日 2026-08-01（到職 2025-08-01）')] });
{
  const s = W4();
  const c = s.post('handlePayrollCalc', { ym: '2027-06', store: A });
  const r0 = rowOf(c, 'G1');
  eq('4-1 重新計算：離職折算 56H（姓名不同當別人）＋ other_name 提醒', [c.ok, payOf(r0), /同工號但姓名不同/.test((r0 && r0.annual_check) || '')], [true, [56, 9100], true]);
  const { row } = monthRow(s, A, '2027-06', 'G1');
  eq('4-2 開頁讀草稿：同一句提醒＋金額相同', [row && row.annual_check, money(row)], [r0.annual_check, money(r0)]);
  const f = s.post('handlePayrollFinalize', { ym: '2027-06', store: A, lock: true, operator: 'QA' });
  const m3 = monthRow(s, A, '2027-06', 'G1');
  eq('4-3 鎖定不擋；鎖定後開頁提醒仍在', [f.ok, m3.m.run.status, m3.row && m3.row.annual_check], [true, 'final', r0.annual_check]);
}

/* ───────── 情境 5：每天 06:00 排程重算（payAsOfRun_）那一條路 ───────── */
console.log('\n══ 5 06:00 排程把上個月的月中草稿換成整月 → 開頁讀到的草稿帶提醒 ══');
{
  const s = W1();
  s.post('handlePayrollCalc', { ym: '2026-12', store: B });
  s.post('handlePayrollFinalize', { ym: '2026-12', store: B, lock: true, operator: 'QA' });
  s.__DATA.run.push({ ym: '2027-01', emp_id: 'E05', name: '代號甲', store: A, status: 'draft', as_of: '2027-01-15', run_at: '2027-01-16T06:00:00+08:00', net: 1 });   // 舊的月中草稿（排程要換成整月）
  vm.runInContext(`todayTaipeiStr = function () { return '2027-02-03'; }; Utilities.computeDigest = undefined;`, s);
  const out = J(s.call('payAsOfRun_', false));
  const o = otOf(runRowOf(s, A, '2027-01', 'E05'));
  eq('5-1 排程做完（沒有失敗）、草稿換成整月（as_of 清掉）', [(out.fails || []).length, (out.done || []).indexOf(A + ' 2027-01') >= 0, !runRowOf(s, A, '2027-01', 'E05').as_of], [0, true, true]);
  eq('5-2 排程寫的草稿列已存提醒（other_name）', /同工號但姓名不同/.test((o && o.annual_check) || ''), true);
  const { row } = monthRow(s, A, '2027-01', 'E05');
  eq('5-3 之後開頁（讀草稿、沒有重算）帶同一句提醒（非空）', [typeof (row && row.annual_check), !!(o && o.annual_check) && o.annual_check === (row && row.annual_check)], ['string', true]);
}

/* ───────── 情境 6：舊草稿相容（第 6 輪上線前算的、沒有這個欄位） ───────── */
console.log('\n══ 6 舊草稿相容：沒有 annual_check 欄位的草稿，開頁不報錯 ══');
{
  // 6a：舊草稿、現算有提醒 → 開頁用 payroll_month 同一次算好的 payAnnualInfo.payout_check 補上（不多算一次）
  const s = W1();
  s.post('handlePayrollCalc', { ym: '2026-12', store: B });
  s.post('handlePayrollFinalize', { ym: '2026-12', store: B, lock: true, operator: 'QA' });
  const c = s.post('handlePayrollCalc', { ym: '2027-01', store: A });
  const want = rowOf(c, 'E05').annual_check;
  const rr = runRowOf(s, A, '2027-01', 'E05'); const oo = otOf(rr); delete oo.annual_check; rr.ot_info = JSON.stringify(oo);   // 變成上線前的舊草稿
  let n = 0; vm.runInContext('var __AI = 0; var __ai0 = payAnnualInfo; payAnnualInfo = function () { __AI++; return __ai0.apply(null, arguments); };', s);
  const m = monthRow(s, A, '2027-01', 'E05');
  n = vm.runInContext('__AI', s);
  eq('6-1 舊草稿（沒有欄位、現算有提醒）：開頁補上同一句；payAnnualInfo 一次開頁只算 1 次（跟改版前一樣，沒有多算）', [m.m.ok, m.row && m.row.annual_check, n], [true, want, 1]);
  // 6b：舊草稿、現算也沒有 → 沒有欄位、沒有錯誤
  const s2 = env([E('H1', { name: '代號己', hire_date: '2024-03-03' })], { today: '2027-02-05' });
  s2.post('handlePayrollCalc', { ym: '2027-01', store: A });
  const rr2 = runRowOf(s2, A, '2027-01', 'H1'); rr2.ot_info = '';
  const m2 = monthRow(s2, A, '2027-01', 'H1');
  eq('6-2 舊草稿、ot_info 空白、沒有提醒：開頁 ok、這一列沒有 annual_check 欄位', [m2.m.ok, !!m2.row, m2.row && 'annual_check' in m2.row], [true, true, false]);
  // 6c：ot_info 是壞掉的字串
  rr2.ot_info = '{壞掉';
  const m2b = monthRow(s2, A, '2027-01', 'H1');
  eq('6-3 ot_info 壞掉的字串：開頁不報錯', [m2b.m.ok, !!m2b.row], [true, true]);
  // 6d：舊的已鎖定月份（沒有存下來的提醒）：不用現在的資料補（舊月份會失真），開頁不報錯、沒有欄位
  const s3 = W1();
  s3.post('handlePayrollCalc', { ym: '2026-12', store: B });
  s3.post('handlePayrollFinalize', { ym: '2026-12', store: B, lock: true, operator: 'QA' });
  s3.post('handlePayrollCalc', { ym: '2027-01', store: A });
  const rr3 = runRowOf(s3, A, '2027-01', 'E05'); const o3 = otOf(rr3); delete o3.annual_check; rr3.ot_info = JSON.stringify(o3); rr3.status = 'final';
  const m3 = monthRow(s3, A, '2027-01', 'E05');
  eq('6-4 舊的已鎖定月份（沒存提醒）：開頁 ok、不補提醒', [m3.m.ok, m3.m.run.status, m3.row && 'annual_check' in m3.row], [true, 'final', false]);
}

/* ───────── 情境 7：沒有提醒的人／月份，草稿列跟改版前一樣（不多寫東西） ───────── */
console.log('\n══ 7 沒有提醒的人：草稿列、回應形狀不變 ══');
{
  const s = env([E('K1', { name: '代號庚', hire_date: '2024-03-03' })], { today: '2027-02-05' });
  const c = s.post('handlePayrollCalc', { ym: '2027-01', store: A });
  const r = rowOf(c, 'K1'), rr = runRowOf(s, A, '2027-01', 'K1');
  eq('7-1 沒提醒：回應沒有 annual_check、草稿列 ot_info 沒有 annual_check', [r && 'annual_check' in r, /annual_check/.test(JSON.stringify(rr))], [false, false]);
  const { row } = monthRow(s, A, '2027-01', 'K1');
  eq('7-2 開頁這一列沒有 annual_check 欄位', row && 'annual_check' in row, false);
}

/* ───────── 畫面（payroll.html）：頁首一行、橘字沿用、鎖定確認框 ───────── */
console.log('\n══ 8 畫面：頁首一行＋鎖定確認框列人數與名單（不擋）══');
{
  const HTML = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
  const fnSrc = (name) => { const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\('); const m = re.exec(HTML); if (!m) return ''; let j = HTML.indexOf('{', m.index), d = 0; for (; j < HTML.length; j++) { if (HTML[j] === '{') d++; else if (HTML[j] === '}' && --d === 0) break; } return HTML.slice(m.index, j + 1); };
  eq('8-1 頁首容器 annualBox 在 asofBox 旁；renderRun 呼叫 renderAnnualBox（先確認函式存在，既有測試的沙盒沒有它也能跑）', [/<div id="annualBox"><\/div>/.test(HTML), /if\(typeof renderAnnualBox==='function'\) renderAnnualBox\(\)/.test(fnSrc('renderRun'))], [true, true]);
  eq('8-2 該員那一列的橘字沿用第 5 輪（anNote 與手機短標沒動）', [/const anNote=r\.annual_check\?`<span style="color:#b4762a;font-size:calc\(11\.5px \* var\(--fz\)\)"> ⚠ \$\{esc\(r\.annual_check\)\}<\/span>`:'';/.test(HTML), /mwt\.push\(\['特休折算待確認',r\.annual_check\]\)/.test(HTML)], [true, true]);
  const ctx = { console, RESULTS: [], esc: (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), $: (id) => (id === 'annualBox' ? ctx.box : null), box: { innerHTML: 'x' } };
  vm.createContext(ctx);
  vm.runInContext(['annualWarnRows', 'annualLockMsg', 'renderAnnualBox'].map(fnSrc).join('\n'), ctx);
  const have = ['annualWarnRows', 'annualLockMsg', 'renderAnnualBox'].every((n) => typeof ctx[n] === 'function');
  eq('8-0 三個函式（annualWarnRows／annualLockMsg／renderAnnualBox）在 payroll.html 裡', have, true);
  if (!have) { console.log('\n❌ PAY-1 第 6 輪：' + pass + ' 過、' + (fail) + ' 失敗（畫面函式不存在，後面的畫面測試略過）'); process.exit(1); }
  ctx.RESULTS = [{ emp_id: 'E1', name: '代號甲', annual_check: '特休折算：甲的提醒' }, { emp_id: 'E2', name: '代號乙' }, { emp_id: 'E3', name: '代號<丙>', annual_check: '特休折算：丙的提醒' }];
  ctx.renderAnnualBox();
  eq('8-3 頁首：「有 2 位的特休折算要人工確認」、姓名過 esc', [/有 2 位的特休折算要人工確認/.test(ctx.box.innerHTML), ctx.box.innerHTML.indexOf('<丙>') < 0], [true, true]);
  const msg = ctx.annualLockMsg();
  eq('8-4 鎖定確認框：第一行「有 2 位的特休折算有提醒，確定要鎖定嗎？」，下面列那兩位（姓名＋工號），沒提醒的乙不列', [msg.split('\n')[0], msg.indexOf('代號甲（E1）') > 0, msg.indexOf('代號<丙>（E3）') > 0, msg.indexOf('代號乙') < 0], ['有 2 位的特休折算有提醒，確定要鎖定嗎？', true, true, true]);
  ctx.RESULTS = [{ emp_id: 'E2', name: '代號乙' }];
  ctx.renderAnnualBox();
  eq('8-5 沒有人有提醒：頁首清空、確認框字串空', [ctx.box.innerHTML, ctx.annualLockMsg()], ['', '']);
  ctx.RESULTS = Array.from({ length: 12 }, (_, i) => ({ emp_id: 'X' + i, name: '代號' + i, annual_check: '特休折算：提醒' + i }));
  const big = ctx.annualLockMsg();
  eq('8-6 12 位有提醒：第一行寫 12 位、名單只列前 8 位並註明共 12 位', [big.split('\n')[0], (big.match(/・/g) || []).length, /共 12 位/.test(big)], ['有 12 位的特休折算有提醒，確定要鎖定嗎？', 8, true]);

  /* toggleLock 的實際行為：有提醒才問；取消＝不送出；確定＝照舊送 payroll_finalize；解鎖不問；健保確認後的第二輪不再問 */
  const tl = fnSrc('toggleLock');
  function lockWorld(results, confirmAns, status, hchg) {
    const calls = { confirm: [], wpost: [], alert: [] };
    const c = { console, setInterval: () => 1, clearInterval() {}, RESULTS: results, STATUS: status || 'draft', ASOF: null, STORE: A, LOCK_BUSY: false, calls,
      loadingStop: () => false, monBlocked: () => false, ym: () => '2027-01', attQtrStop: () => false, CALC_INPUTS: () => ({}), attCalcBody: () => [{}, {}],
      $: () => null, elecBtns() {}, costTotals: () => ({}), costStable: () => ({}), costDetail: () => ({}), LOAD_SEQ: 0,
      alert: (m) => calls.alert.push(m), prompt: () => 'r', confirm: (m) => { calls.confirm.push(m); return confirmAns; },
      wpost: async (a, b) => { calls.wpost.push([a, b && b.lock]); throw new Error('STOP'); } };
    vm.createContext(c);
    vm.runInContext('var annualWarnRows, annualLockMsg;\n' + ['annualWarnRows', 'annualLockMsg'].map(fnSrc).join('\n') + '\n' + tl, c);
    if (hchg) c.toggleLock.hchg = { key: A + '|2027-01', sig: 's' };
    return c;
  }
  const mkRes = () => [{ emp_id: 'E1', name: '代號甲', annual_check: '特休折算：甲的提醒' }, { emp_id: 'E2', name: '代號乙' }];
  (async () => {
    let c = lockWorld(mkRes(), false);
    await c.toggleLock().catch(() => {});
    eq('8-7 有提醒、按取消：問了一次、沒有送出 payroll_finalize', [c.calls.confirm.length, c.calls.wpost.length, c.calls.confirm[0].split('\n')[0]], [1, 0, '有 1 位的特休折算有提醒，確定要鎖定嗎？']);
    c = lockWorld(mkRes(), true);
    await c.toggleLock().catch(() => {});
    eq('8-8 有提醒、按確定：照舊送 payroll_finalize（lock:true）', [c.calls.confirm.length, c.calls.wpost], [1, [['payroll_finalize', true]]]);
    c = lockWorld([{ emp_id: 'E2', name: '代號乙' }], true);
    await c.toggleLock().catch(() => {});
    eq('8-9 沒有提醒：不問，直接送出', [c.calls.confirm.length, c.calls.wpost.length], [0, 1]);
    c = lockWorld(mkRes(), true, 'final');
    await c.toggleLock().catch(() => {});
    eq('8-10 解鎖（已鎖定月份按鈕）：不問特休提醒（只問解鎖原因）', [c.calls.confirm.length, c.calls.wpost.length], [0, 1]);
    c = lockWorld(mkRes(), true, 'draft', true);
    await c.toggleLock().catch(() => {});
    eq('8-11 健保變動已確認後同店月再鎖的第二輪：不再問一次', [c.calls.confirm.length, c.calls.wpost.length], [0, 1]);
    console.log('\n' + (fail ? '❌' : '✅') + ' PAY-1 第 6 輪（特休折算提醒落地）：' + pass + ' 過、' + fail + ' 失敗');
    process.exit(fail ? 1 : 0);
  })();
}
