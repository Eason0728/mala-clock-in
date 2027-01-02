/* 出勤紀錄表「狀態」欄補顯示（2026-12-03，主管同意）：
 *  ①當天有已核准的上班／下班忘刷單 → 「忘刷卡（補 14:00 下班）」；②當天有已核准的加班單 → 「加班 0.5H」。
 *  後端 Payroll.gs payAttendanceBuild 多帶 miss_note／ot_h 兩個顯示欄位；前端 payroll.html attDayCells 組字。
 *  只改顯示：證明「除了這兩個新欄位，payAttendanceBuild 其他回應與基準逐位元相同」。
 *  基準＝改動前的 1651e50（git show；取不到歷史時跳過對拆並註明）。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${n}${ok ? '' : ': ' + JSON.stringify(got) + ' ← 應為 ' + JSON.stringify(want)}`);
};

function fmt(d, tz, pat) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(d).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return pat === 'yyyy-MM-dd' ? date : `${date}T${p.hour}:${p.minute}:${p.second}+08:00`;
}
function load(codeGs, payrollGs) {
  const sb = { console, Utilities: { formatDate: fmt }, Logger: { log() {} },
    SpreadsheetApp: { openById: () => { throw new Error('唯讀測試不該開試算表'); }, getActive: () => ({ getSheetByName: () => null }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) } };
  vm.createContext(sb); vm.runInContext(codeGs + '\n' + payrollGs, sb);
  return sb;
}
const NEW = load(read('apps-script/Code.gs'), read('apps-script/Payroll.gs'));
let OLD = null;
try {
  const g = f => cp.execFileSync('git', ['show', '1651e50:apps-script/' + f], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  OLD = load(g('Code.gs'), g('Payroll.gs'));
} catch (e) { console.log('（取不到基準 1651e50 的歷史，跳過逐位元對拆）'); }

const YM = '2026-11';
const roster = [{ emp_id: 'E1', name: '甲', active: 'true' }, { emp_id: 'E2', name: '乙', active: 'true' }];
const approved = [
  { date: '2026-11-30', emp_id: 'E1', periods: '', approved_hours: 8, status_text: '出差', manager_name: 'M', entered_at: '2026-12-01T09:00:00+08:00' },
  { date: '2026-11-12', emp_id: 'E2', periods: '09:00-18:00', approved_hours: 8, status_text: '正常', manager_name: 'M', entered_at: '2026-11-13T09:00:00+08:00' },
  { date: '2026-11-05', emp_id: 'E1', periods: '09:00-18:00', approved_hours: 8, status_text: '第一段下班無打卡', manager_name: 'M', entered_at: '2026-11-06T09:00:00+08:00' },
];
const rq = (o) => Object.assign({ emp_id: 'E1', kind: 'miss', status: 'approved', date: '2026-11-30', miss_type: 'out', start: '', end: '14:00', created_at: '2026-11-30T15:00:00+08:00' }, o || {});
const ot = (o) => Object.assign({ emp_id: 'E2', kind: 'ot', status: 'approved', date: '2026-11-12', start: '13:30', end: '14:00', hours: 0.5, created_at: '2026-11-12T15:00:00+08:00' }, o || {});
const build = (S, reqs, note) => S.payAttendanceBuild(YM, roster, [], approved, [], '', reqs, 'SSLGF', note);
const day = (r, emp, d) => r.employees.find(x => x.emp_id === emp).days.find(x => x.date === d);
const mn = (reqs, emp, d) => day(build(NEW, reqs), emp || 'E1', d || '2026-11-30').miss_note;
const oh = (reqs, emp, d) => day(build(NEW, reqs), emp || 'E2', d || '2026-11-12').ot_h;

console.log('══ 後端：忘刷單 miss_note ══');
chk('出差日＋核准下班忘刷單 → 補 14:00 下班', mn([rq()]), '補 14:00 下班');
chk('核准上班忘刷單 → 補 09:00 上班', mn([rq({ miss_type: 'in', start: '09:00', end: '' })]), '補 09:00 上班');
chk('both → 上班、下班各一項', mn([rq({ miss_type: 'both', start: '09:00', end: '18:00' })]), '補 09:00 上班、補 18:00 下班');
chk('同日兩張（先送下班、後送上班）→ 依時間先後', mn([rq(), rq({ miss_type: 'in', start: '09:00', end: '' })]), '補 09:00 上班、補 14:00 下班');
chk('時間寫 9:00 → 補零', mn([rq({ miss_type: 'in', start: '9:00', end: '' })]), '補 09:00 上班');
chk('沒填時間 → 補下班（不寫時間）', mn([rq({ end: '' })]), '補下班');
for (const st of ['pending', 'rejected', 'voided', 'cancelled'])
  chk('反例：' + st + ' 的單不顯示', mn([rq({ status: st })]), '');
chk('反例：break（中間休息）維持現況不顯示', mn([rq({ miss_type: 'break', start: '13:00', end: '12:00' })]), '');
chk('反例：別人的單、別月份的單不顯示', [mn([rq({ emp_id: 'E2' })]), mn([rq({ date: '2026-10-30' })])], ['', '']);
chk('沒有任何單 → 空字串', mn([]), '');
chk('其他 kind（trip／leave）不當忘刷', mn([rq({ kind: 'trip' }), rq({ kind: 'leave' })]), '');

console.log('\n══ 後端：加班單 ot_h ══');
chk('核准加班單 13:30–14:00＝0.5', oh([ot()]), 0.5);
chk('同日兩張合計（0.5＋1.25＝1.75）', oh([ot(), ot({ hours: 1.25 })]), 1.75);
chk('時數是字串也行', oh([ot({ hours: '0.5' })]), 0.5);
for (const st of ['pending', 'rejected', 'voided'])
  chk('反例：' + st + ' 不算', oh([ot({ status: st })]), null);
chk('反例：已核准但有作廢標記（voided_at）不算', oh([ot({ voided_at: '2026-11-13T10:00:00+08:00' })]), null);
chk('反例：作廢那張不加進合計（另一張照算）', oh([ot(), ot({ hours: 2, voided_at: '2026-11-13T10:00:00+08:00' })]), 0.5);
chk('反例：時數 0 或空白不算', [oh([ot({ hours: 0 })]), oh([ot({ hours: '' })])], [null, null]);
chk('反例：別人的、別月份的加班單不算', [oh([ot({ emp_id: 'E1' })]), oh([ot({ date: '2026-10-12' })])], [null, null]);
chk('加班單歸單上的日期（跨夜 22:00–02:00 的單仍記在申請日 11/12）', [oh([ot({ start: '22:00', end: '02:00', hours: 4 })]), oh([ot({ start: '22:00', end: '02:00', hours: 4 })], 'E2', '2026-11-13')], [4, null]);
chk('加班與忘刷同日，兩個欄位各自都有', (d => [d.miss_note, d.ot_h])(day(build(NEW, [ot({ emp_id: 'E1', date: '2026-11-30' }), rq()]), 'E1', '2026-11-30')), ['補 14:00 下班', 0.5]);
chk('加班單不進忘刷計次／miss_n', (d => [d.miss_n, d.approved_hours])(day(build(NEW, [ot()]), 'E2', '2026-11-12')), [null, 8]);

console.log('\n══ 後端：noteRows（鏡像門市）與舊呼叫 ══');
chk('傳 noteRows → 備注欄位讀 noteRows，miss_n 仍讀 requestRows', (d => [d.miss_note, d.ot_h, d.miss_n])(day(build(NEW, [], [ot({ emp_id: 'E1', date: '2026-11-30' }), rq()]), 'E1', '2026-11-30')), ['補 14:00 下班', 0.5, null]);
chk('不傳 noteRows → 用 requestRows（舊呼叫端行為）', (d => [d.miss_note, d.ot_h])(day(build(NEW, [rq()]), 'E1', '2026-11-30')), ['補 14:00 下班', null]);
const hsrc = read('apps-script/Payroll.gs');
chk('handler 傳 payRequestsFor_(st)（同 payOtFormsMonth_ 的鏡像讀法）', /payClockRead\(st, 'requests'\), st, payRequestsFor_\(st\)\)/.test(hsrc), true);

console.log('\n══ 後端：除了新欄位，其餘回應與基準逐位元相同 ══');
if (OLD) {
  const reqs = [rq(), rq({ miss_type: 'in', start: '09:00', end: '' }), rq({ date: '2026-11-05', miss_type: 'break', start: '13:00', end: '12:00' }),
    rq({ date: '2026-11-06', status: 'pending' }), rq({ date: '2026-11-07', emp_id: 'E2', miss_type: 'both', start: '09:00', end: '18:00' }),
    rq({ date: '2026-11-08', emp_id: 'E2', created_at: '2026-11-08T10:00:00+08:00' }), rq({ date: '2026-11-09', emp_id: 'E2', created_at: '2026-11-09T10:00:00+08:00' }),
    ot(), ot({ hours: 1 }), ot({ status: 'pending', date: '2026-11-14' }), ot({ date: '2026-11-15', voided_at: '2026-11-16T00:00:00+08:00' }),
    { emp_id: 'E1', kind: 'leave', status: 'approved', date: '2026-11-20', attach_id: 'A1', leave_type: '病假' }, { emp_id: 'E1', kind: 'trip', status: 'approved', date: '2026-11-30', hours: 8 }];
  const strip = r => JSON.parse(JSON.stringify(r, (k, v) => (k === 'miss_note' || k === 'ot_h') ? undefined : v));
  const a = strip(build(OLD, reqs)), b = strip(build(NEW, reqs));
  chk('同一份輸入：新版去掉 miss_note／ot_h 後＝基準（含核定、時數、合計、miss_n、miss_count、attach）', JSON.stringify(b) === JSON.stringify(a), true);
  chk('（確認對拆真的有東西可比）出勤合計與 miss_count 非空', [b.employees[0].totals.miss_count > 0, b.employees[1].totals.work_days > 0], [true, true]);
  const raw = build(NEW, reqs);
  chk('新版只多出這兩個鍵', [...new Set(raw.employees.flatMap(e => e.days.flatMap(d => Object.keys(d))))].filter(k => !(k in build(OLD, reqs).employees[0].days[0])).sort(), ['miss_note', 'ot_h']);
  chk('沒有任何單的輸入：整個回應去掉新欄位後＝基準', JSON.stringify(strip(build(NEW, []))) === JSON.stringify(strip(build(OLD, []))), true);
}

if (OLD) {
  const gs = f => cp.execFileSync('git', ['show', '1651e50:apps-script/' + f], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const strip = require('./helpers/strip-att-note');
  chk('Payroll.gs 拿掉本功能（helpers/strip-att-note）後跟 1651e50 逐位元組相同（別支「跟舊基準比」的測試靠這個 helper）', strip(require('./helpers/strip-dir-dup-warn')(require('./helpers/strip-health-dep')(read('apps-script/Payroll.gs')))) === gs('Payroll.gs'), true);   // PR 274 的 dup_id 三行也在 Payroll.gs 裡：先換回舊寫法
  chk('strip-att-note 對已經是舊寫法的原始碼原樣回傳', strip(gs('Payroll.gs')) === gs('Payroll.gs'), true);
  // 2026-12-04 併回主線：考勤第 4 批（PR 279 頭 58899b0，12/04 九店上線）之後 Code.gs 有改，但不是本功能動的；本功能仍沒動 Code.gs＝跟 1651e50 或 58899b0 其中一份相同
  chk('Code.gs 本功能沒動（跟 1651e50 逐位元組相同，或＝考勤第 4 批 58899b0 那份）', [gs('Code.gs'), cp.execFileSync('git', ['show', '58899b0:apps-script/Code.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })].includes(require('./helpers/strip-leave-allow-cache')(require('./helpers/strip-precheck-timing')(require('./helpers/strip-mm-a1')(require('./helpers/strip-fx1223-clk1')(require('./helpers/strip-hol-free')(require('./helpers/strip-extra-points')(require('./helpers/strip-wrong-key').code(read('apps-script/Code.gs'))))))))), true);   // 2026-12-05 考勤正本 A1 在 Code.gs 加了四處（防重複）：先換回舊寫法再比；2026-12-13 白名單外假別答案暫存（PR 338）同樣先換回舊寫法；2026-12-23 CLK-1（B1 短空檔、F4 夜間重算）同樣先換回（strip-fx1223-clk1）；額外打卡點同樣先拿掉（strip-extra-points）；2027-01-02 休息回來按錯成下班（strip-wrong-key）同樣先換回
}

console.log('\n══ 前端：attDayCells 狀態欄 ══');
const H = read('payroll.html');
const a0 = H.indexOf('/* ATTX-PURE-BEGIN */'), b0 = H.indexOf('/* ATTX-PURE-END */');
const fs2 = {}; vm.createContext(fs2); vm.runInContext(H.slice(a0, b0), fs2);
const base = { date: '2026-11-30', weekday: '一', segments: [], invalid: [], approved: true, periods: '', approved_hours: 8, status_text: '出差', leave: [] };
const st = (o, sep) => fs2.attDayCells(Object.assign({}, base, o), sep).status;
chk('出差＋miss_note → 出差、忘刷卡（補 14:00 下班）', st({ miss_note: '補 14:00 下班' }), '出差、忘刷卡（補 14:00 下班）');
chk('Excel 版（sep=、）同樣字樣', st({ miss_note: '補 14:00 下班' }, '、'), '出差、忘刷卡（補 14:00 下班）');
chk('status_text 空白（沒有核定）＋miss_note → 只顯示忘刷卡（…）', st({ status_text: '', approved: false, miss_note: '補 14:00 下班' }), '忘刷卡（補 14:00 下班）');
chk('尚未核定有打卡＋miss_note → 待主管核定、忘刷卡（…）', st({ status_text: '', approved: false, segments: [{ in: '09:00', out: null }], miss_note: '補 18:00 下班' }), '待主管核定、忘刷卡（補 18:00 下班）');
for (const t of ['第一段下班無打卡', '該段無打卡', '下班忘刷卡、遲到5分', '上班忘刷卡'])
  chk('原本已有忘刷／無打卡字樣「' + t + '」→ 逐字不變、不重複加', st({ status_text: t, miss_note: '補 14:00 下班' }), t);
chk('沒有忘刷單 → 與現行逐字相同', [st({}), st({ miss_note: '' }), st({ status_text: '', approved: false })], ['出差', '出差', '']);
chk('舊後端（沒有 miss_note／ot_h）→ 與現行逐字相同', st({ status_text: '正常' }), '正常');
chk('加班：正常 → 正常、加班 0.5H', st({ status_text: '正常', ot_h: 0.5 }), '正常、加班 0.5H');
chk('加班：整數時數 2 → 加班 2H', st({ status_text: '正常', ot_h: 2 }), '正常、加班 2H');
chk('加班 ot_h＝null／0 → 不顯示', [st({ status_text: '正常', ot_h: null }), st({ status_text: '正常', ot_h: 0 })], ['正常', '正常']);
chk('加班與忘刷同日兩個都列', st({ status_text: '出差', miss_note: '補 14:00 下班', ot_h: 0.5 }), '出差、忘刷卡（補 14:00 下班）、加班 0.5H');
chk('沒有核定的日子只有加班單 → 加班 0.5H', st({ status_text: '', approved: false, ot_h: 0.5 }), '加班 0.5H');
chk('第 3 天以上的 ⚠ 照舊（畫面換行）', st({ miss_note: '補 14:00 下班', miss_n: 3 }), '出差、忘刷卡（補 14:00 下班）\n⚠ 本月第 3 天忘刷');
chk('第 3 天以上的 ⚠ 照舊（Excel 用、）', st({ miss_note: '補 14:00 下班', miss_n: 4 }, '、'), '出差、忘刷卡（補 14:00 下班）、⚠ 本月第 4 天忘刷');
chk('⚠ 照舊：status_text 已有忘刷字樣時仍加 ⚠ 那句，且不重複加 miss_note', st({ status_text: '第一段下班無打卡', miss_note: '補 14:00 下班', miss_n: 3 }), '第一段下班無打卡\n⚠ 本月第 3 天忘刷');
chk('⚠ 照舊：沒新欄位時與現行逐字相同', st({ status_text: '正常', miss_n: 5 }), '正常\n⚠ 本月第 5 天忘刷');
chk('請假欄不含加班', fs2.attDayCells(Object.assign({}, base, { ot_h: 0.5, leave: [{ type: '病假', hours: 2 }] })).leave, '病假 2H');
chk('核定時數欄不受影響', fs2.attDayCells(Object.assign({}, base, { ot_h: 0.5, miss_note: '補 14:00 下班' })).hours, 8);
chk('畫面與 Excel 同走 attDayCells（兩處都呼叫、狀態欄來源一致）', [(H.match(/attDayCells\(day\)/g) || []).length, (H.match(/attDayCells\(day,'、'\)/g) || []).length], [1, 1]);
chk('畫面渲染的狀態欄仍過 esc()', /esc\(c\.status\)/.test(H), true);

console.log(`\n${fail ? '❌' : '✅'} ${pass} 通過／${fail} 失敗`); process.exit(fail ? 1 : 0);
