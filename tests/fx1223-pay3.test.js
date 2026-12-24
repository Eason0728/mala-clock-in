/* PAY-3（2026-12-25）：特休週年結算三個主線就有的問題（PAY-1 第 5 輪對抗審查列為「主線本來就有」）。
 * 規格：每人每個週年只結算一次、只算這個人自己的紀錄。
 *  P1 同一人在週年月當月調店（甲店填離職日、乙店同月加一列）：兩家店各發一次（112H，應 56H）。
 *     原因：paidBefore「這個月自己那筆不算」只比月份、不比店，別店同月已鎖的那筆也被當成「自己那筆」跳過。
 *     修法：只跳過「同月＋同店」那筆（鎖定後再試算＝自己那筆，原本的用意）；別店同月已鎖的照「已發」認（＝跨月調店現有的規則：先鎖先發）。
 *  P2 別店同工號不同人：那一位的「手動工時特休」算進這一位的已休（40H，應 56H）。
 *     修法：別店的手動工時列，用那一列同月同店同工號的薪資列姓名（沒有薪資列才看那家店的主檔）認人，姓名不同（payKzNm_ 正規化後）＝別人的，不算；
 *     查不到姓名＝照舊算（從嚴：寧可少發）；本店的手動工時列照舊（同店換人另由 P3／既有規則處理）。
 *  P3 同店同月兩列同工號（換人沿用工號、前一位離職月還在名冊）：兩列拿到同一份特休資料（排後面那列的）。
 *     修法：payAnnualInfo 逐列算、另外存一份「同店同工號第幾列」的結果（不列舉、不進回應）；薪資試算與損益估算用主檔列自己那份，
 *     只有同店同工號兩列以上才走新路，其他人逐字照舊。
 * 引擎＝真程式（payroll-vm），資料全部虛構（代號）。手算：月工資 39,000 → 折算時薪 162.5；56H＝9,100；80H＝13,000；40H＝6,500。
 * 用法：node tests/fx1223-pay3.test.js */
'use strict';
const vm = require('vm');
const H = require('./helpers/payroll-vm');
const J = (x) => JSON.parse(JSON.stringify(x));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const KEY = 'k', A = 'SSLGF', B = 'SSLB';
const E = (id, o) => H.ftEmp(Object.assign({ emp_id: id, name: '代號' + id, health_ins: 0, store: A }, o || {}));
const monthsOf = (a, b) => { const o = []; let [y, m] = a.split('-').map(Number); for (;;) { const ym = y + '-' + String(m).padStart(2, '0'); o.push(ym); if (ym === b) return o; m++; if (m > 12) { m = 1; y++; } } };

function env(master, o) {
  o = o || {};
  const data = { master, holiday: monthsOf('2026-01', '2028-12').map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' })), config: [], run: o.run || [], item: o.item || [], input: o.input || [], bonus: [], audit: [],
    leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
    store: [{ code: A, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }, { code: B, name: '乙店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] };
  const clock = {};
  [A, B].forEach((st) => { clock[st] = { roster: master.filter((m) => m.store === st).map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: [], events: [], leave: (o.leave || {})[st] || [], requests: [] }; });
  const s = H.load({ data, clock, today: o.today || '2027-06-05' });
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
  return s;
}
const rowsOf = (res, id) => ((res && res.results) || []).filter((x) => String(x.emp_id) === id);
const rowOf = (res, id, name) => rowsOf(res, id).find((x) => !name || x.name === name) || null;
const payOf = (row) => { const it = row && row.earn.find((i) => i.item_key === 'annual_payout'); return it ? [Number(it.qty), Number(it.amount)] : [0, 0]; };
const calc = (s, st, ym) => s.post('handlePayrollCalc', { ym, store: st });
const fin = (s, st, ym) => s.post('handlePayrollFinalize', { ym, store: st, lock: true, operator: 'QA' });
const unlock = (s, st, ym) => s.post('handlePayrollFinalize', { ym, store: st, lock: false, reason: 'QA', operator: 'QA' });

/* ═════════ P1 週年月當月調店 ═════════ */
console.log('══ P1 同一人在週年月當月調店（到職 2025-05-20；甲店填離職日 2027-05-10、乙店同月加一列）。手算：2026-05-20～2027-05-20 這一年 7 天＝56H，只發一次 ══');
const P1 = () => env([E('E07', { name: '代號庚', hire_date: '2025-05-20', leave_date: '2027-05-10', store: A }), E('E07', { name: '代號庚', hire_date: '2025-05-20', store: B })]);
{
  const s = P1();
  const a = calc(s, A, '2027-05'); const fa = fin(s, A, '2027-05');
  eq('P1-1 甲店（調出＝離職月）先鎖：56H＝9,100', [a.ok, fa.ok, payOf(rowOf(a, 'E07'))], [true, true, [56, 9100]]);
  const b = calc(s, B, '2027-05');
  const ai = J(s.call('payAnnualInfo', '2027-05', B)).E07 || {};
  eq('P1-2 乙店同月週年結算：甲店同月已鎖的那筆算已發 → 0H；payout_paid_ym＝2027-05', [b.ok, payOf(rowOf(b, 'E07')), ai.payout_paid_ym], [true, [0, 0], '2027-05']);
  const fb = fin(s, B, '2027-05');
  eq('P1-3 乙店鎖定 ok；兩店合計 56H', [fb.ok, payOf(rowOf(a, 'E07'))[0] + payOf(rowOf(b, 'E07'))[0]], [true, 56]);
  // 甲店解鎖重算：自己那筆（同月同店）照舊不算、乙店那筆是 0 元不算已發 → 甲店仍是 56H（不會兩邊都變 0）
  unlock(s, A, '2027-05');
  const a2 = calc(s, A, '2027-05');
  eq('P1-4 甲店解鎖後重算：仍 56H（自己那筆不算、乙店 0 元那筆不算）', payOf(rowOf(a2, 'E07')), [56, 9100]);
}
{
  const s = P1();
  const b = calc(s, B, '2027-05'); fin(s, B, '2027-05');
  const a = calc(s, A, '2027-05');
  eq('P1-5 反過來乙店先鎖（56H）→ 甲店離職折算 0H；合計 56H', [payOf(rowOf(b, 'E07')), payOf(rowOf(a, 'E07'))], [[56, 9100], [0, 0]]);
}
{
  const s = P1();
  calc(s, A, '2027-05'); const b0 = calc(s, B, '2027-05');   // 兩家都先算草稿（都還沒有人鎖）
  eq('P1-6 兩家都只有草稿時各自顯示 56H（還沒有人發）', payOf(rowOf(b0, 'E07')), [56, 9100]);
  fin(s, A, '2027-05');
  const fb = fin(s, B, '2027-05');   // 乙店沒重算直接鎖：鎖定前重算比對要擋（56H → 0H）
  eq('P1-7 甲店鎖了之後，乙店拿舊草稿直接鎖 → 鎖定前比對擋下（stale_run），不會鎖進 56H', [fb.ok, fb.error], [false, 'stale_run']);
  const b1 = calc(s, B, '2027-05');
  eq('P1-8 乙店重算後 0H', payOf(rowOf(b1, 'E07')), [0, 0]);
}
{
  // 離職日在週年日之後（2027-05-25）：甲店要結上一年度 56H＋新年度到離職為止的部分；乙店先鎖了上一年度 → 甲店只發新年度那部分
  const s = env([E('E07', { name: '代號庚', hire_date: '2025-05-20', leave_date: '2027-05-25', store: A }), E('E07', { name: '代號庚', hire_date: '2025-05-20', store: B })]);
  const b = calc(s, B, '2027-05'); fin(s, B, '2027-05');
  const a = calc(s, A, '2027-05');
  const ai = J(s.call('payAnnualInfo', '2027-05', A)).E07 || {};
  eq('P1-9 離職日在週年日之後：乙店先鎖上一年度 56H → 甲店只結新年度（10 天＝80H 整筆，沒休過）', [payOf(rowOf(b, 'E07')), payOf(rowOf(a, 'E07'))[0], ai.payout_ps], [[56, 9100], 80, ['2027-05-20']]);
}
{
  // 對照：別店同工號「不同人」同月各自週年 → 各發各的（第 5 輪 X1 的行為不變），多一則 other_name 提醒
  const s = env([E('E05', { name: '代號甲', hire_date: '2025-05-20', store: A }), E('E05', { name: '代號乙', hire_date: '2025-05-20', store: B })]);
  const b = calc(s, B, '2027-05'); fin(s, B, '2027-05');
  const a = calc(s, A, '2027-05'); const ra = rowOf(a, 'E05');
  eq('P1-10 別店同工號不同人同月：甲店照發 56H（不被乙店吃掉）＋同工號姓名不同的提醒', [payOf(rowOf(b, 'E05')), payOf(ra), /同工號但姓名不同/.test((ra && ra.annual_check) || '')], [[56, 9100], [56, 9100], true]);
}
{
  // 對照：同店鎖定後再試算（自己那筆）照舊不算 → 金額不變
  const s = env([E('E08', { name: '代號辛', hire_date: '2025-05-20' })]);
  calc(s, A, '2027-05'); fin(s, A, '2027-05'); unlock(s, A, '2027-05');
  eq('P1-11 同店鎖定→解鎖→重算：仍 56H（自己那筆不算，同改版前）', payOf(rowOf(calc(s, A, '2027-05'), 'E08')), [56, 9100]);
}

/* ═════════ P2 別店同工號不同人的手動工時特休 ═════════ */
console.log('\n══ P2 別店同工號不同人：乙店那位 2026-06 手動工時特休 16H，甲店這位沒請過假（到職 2025-01-10）。手算：甲店 2027-01 應發 56H ══');
const IN = (ym, st, id, h) => ({ ym, store: st, emp_id: id, work_days: 20, annual_h: h, hours_manual: '1' });
{
  const s = env([E('E05', { name: '代號甲', hire_date: '2025-01-10', store: A }), E('E05', { name: '代號乙', hire_date: '2025-01-20', store: B })], { today: '2027-02-05', input: [IN('2026-06', B, 'E05', 16)] });
  const ai = J(s.call('payAnnualInfo', '2027-01', A)).E05 || {};
  const r = rowOf(calc(s, A, '2027-01'), 'E05');
  eq('P2-1 甲店 2027-01：56H＝9,100；畫面已休 0', [payOf(r), ai.used_h], [[56, 9100], 0]);
  eq('P2-1b 給會計的提醒：別店同工號姓名不同的手動工時特休 16H 沒算進已休', /2026-06 別店有同工號但姓名不同的人的手動工時特休 16H/.test((r && r.annual_check) || ''), true);
}
{
  // 乙店主檔現在已經沒有這個工號（那位離職後刪列），但當月薪資列寫的是另一位的姓名 → 認得出是別人
  const s = env([E('E05', { name: '代號甲', hire_date: '2025-01-10', store: A })], { today: '2027-02-05', input: [IN('2026-06', B, 'E05', 16)],
    run: [{ ym: '2026-06', emp_id: 'E05', name: '代號乙', store: B, status: 'final', net: 1 }] });
  eq('P2-2 乙店主檔沒有這工號、但當月薪資列姓名是別人 → 不算，56H', payOf(rowOf(calc(s, A, '2027-01'), 'E05')), [56, 9100]);
}
{
  // 同一人調店（姓名相同）：前一家店的手動工時特休照算
  const s = env([E('E07', { name: '代號己', hire_date: '2025-01-10', leave_date: '2026-08-31', active: 'false', store: A }), E('E07', { name: '代號己', hire_date: '2025-01-10', store: B })], { today: '2027-02-05', input: [IN('2026-06', A, 'E07', 16)] });
  const r = rowOf(calc(s, B, '2027-01'), 'E07');
  eq('P2-3 同一人調店：甲店（前一家）的手動工時特休 16H 照算 → 乙店 2027-01 發 40H＝6,500，沒有手動工時的提醒', [payOf(r), /手動工時特休/.test((r && r.annual_check) || '')], [[40, 6500], false]);
}
{
  // 姓名只差空白／全形半形（payKzNm_ 正規化）＝同一人，照算
  const s = env([E('E07', { name: '代號己', hire_date: '2025-01-10', store: B })], { today: '2027-02-05', input: [IN('2026-06', A, 'E07', 16)],
    run: [{ ym: '2026-06', emp_id: 'E07', name: '代號 己', store: A, status: 'final', net: 1 }] });
  eq('P2-4 前一家店薪資列姓名只差空白 → 當同一人照算，40H', payOf(rowOf(calc(s, B, '2027-01'), 'E07')), [40, 6500]);
}
{
  // 認不出是誰（那家店沒有這工號的主檔、也沒有薪資列）→ 照舊算（從嚴，寧可少發）
  const s = env([E('E07', { name: '代號己', hire_date: '2025-01-10', store: B })], { today: '2027-02-05', input: [IN('2026-06', A, 'E07', 16)] });
  eq('P2-5 那家店查不到這工號是誰 → 照舊算，40H', payOf(rowOf(calc(s, B, '2027-01'), 'E07')), [40, 6500]);
}
{
  // 本店的手動工時列照舊（不看姓名）
  const s = env([E('E05', { name: '代號甲', hire_date: '2025-01-10', store: A })], { today: '2027-02-05', input: [IN('2026-06', A, 'E05', 16)] });
  eq('P2-6 本店的手動工時特休照舊算，40H', payOf(rowOf(calc(s, A, '2027-01'), 'E05')), [40, 6500]);
}
{
  // 別人那列被排除後，這個人自己那個月在打卡請假表的特休要算回來（手動列不再「蓋掉」這個月）
  const s = env([E('E05', { name: '代號甲', hire_date: '2025-01-10', store: A }), E('E05', { name: '代號乙', hire_date: '2025-01-20', store: B })], { today: '2027-02-05', input: [IN('2026-06', B, 'E05', 16)],
    leave: { [A]: [{ '日期': '2026-06-12', '姓名': '代號甲', '假別': '特休假', '時數': 8 }] } });
  eq('P2-7 甲店這位 2026-06 自己請了 8H（打卡請假表）、乙店那位手動 16H → 甲店發 48H＝7,800', payOf(rowOf(calc(s, A, '2027-01'), 'E05')), [48, 7800]);
}

/* ═════════ P3 同店同月兩列同工號 ═════════ */
console.log('\n══ P3 同店同工號換人（前一位 2027-03-10 離職還在名冊、新人 2027-03-01 到職）。手算：前一位到職 2024-03-15，2026-03-15 起這一年 10 天＝80H，離職月結 80H；新人 0 ══');
const OLD = E('E09', { name: '代號丙', hire_date: '2024-03-15', leave_date: '2027-03-10' }), NEW = E('E09', { name: '代號丁', hire_date: '2027-03-01' });
{
  const s = env([OLD, NEW], { today: '2027-04-05' });
  const c = calc(s, A, '2027-03');
  eq('P3-1 前一位排前面：前一位 80H＝13,000、新人 0', [rowsOf(c, 'E09').length, payOf(rowOf(c, 'E09', '代號丙')), payOf(rowOf(c, 'E09', '代號丁'))], [2, [80, 13000], [0, 0]]);
}
{
  const s = env([NEW, OLD], { today: '2027-04-05' });
  const c = calc(s, A, '2027-03');
  eq('P3-2 新人排前面：新人 0（不會拿到前一位的 80H）、前一位 80H', [payOf(rowOf(c, 'E09', '代號丁')), payOf(rowOf(c, 'E09', '代號丙'))], [[0, 0], [80, 13000]]);
  const ai = J(s.call('payAnnualInfo', '2027-03', A));
  eq('P3-3 payAnnualInfo 的回應形狀不變（照工號一格、排後面那列），不多出欄位', [Object.keys(ai), ai.E09 && ai.E09.quota_h], [['E09'], 80]);
}
{
  // 損益月中估算（handlePnlLaborEstimate_）同一套
  const s = env([NEW, OLD], { today: '2027-04-05' });
  vm.runInContext(`checkPnlKey_ = function () { return ''; }; pnlEstimateSheetsReady_ = function () { return true; };
    var __PC = []; var __pc0 = payCalcOne; payCalcOne = function (e, ym, a) { var r = __pc0.apply(this, arguments); __PC.push({ name: e.name, r: r }); return r; };`, s);
  const p = s.post('handlePnlLaborEstimate_', { ym: '2027-03', store: A });
  const rs = J(vm.runInContext('__PC', s));
  const po = (nm) => { const x = rs.find((y) => y.name === nm); const it = x && (x.r.earn || []).find((i) => i.item_key === 'annual_payout'); return it ? Number(it.qty) : 0; };
  eq('P3-4 損益估算（handlePnlLaborEstimate_）：新人 0、前一位 80H', [p.ok, po('代號丁'), po('代號丙')], [true, 0, 80]);
}

console.log('\n══ 拿掉本修正後跟 2298cdd 逐位元組相同（別支「跟舊基準比」的測試靠 helpers/strip-fx1223-pay1 → strip-fx1223-pay3）══');
{
  const fs = require('fs'), path = require('path'), cp = require('child_process');
  const NOW = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8');
  let base = null; try { base = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', '2298cdd:apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) {}
  const strip = require('./helpers/strip-fx1223-pay3');
  eq('S-1 Payroll.gs 拿掉本修正後跟 2298cdd 逐位元組相同', !!base && strip(NOW) === base, true);
  eq('S-2 已經是舊寫法＝原樣回傳', !!base && strip(base) === base, true);
}

console.log('\n' + (fail ? '❌' : '✅') + ' PAY-3（特休週年結算 P1／P2／P3）：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
