/* 已核准的「整段沒打」忘打卡單（both）緊接在實際打卡後面／前面：不算早退／遲到、算忘刷 1 天（主管 2026-12-30）。
 * 程式：apps-script/Code.gs markMissAdj_、computeApprovalStatus、handleMgrApprove、recomputeApprovalStatusOf。
 *
 * 規則白話：
 *   ① 只看已核准、both 的忘打卡單；待審、退回、作廢、只補上班／只補下班／補中間休息的單，照改之前。
 *   ② 緊接＝單子開始在下班卡之後 0～15 分（對稱：單子結束在上班卡之前 0～15 分）。16 分以上、或跟當天任何一段打卡重疊，照改之前。
 *      一天累計 15 分（主管 2026-12-30，比照 12/24）：單子用到的空檔＋班中間離開的空檔合計超過 15 分，這天有空檔的單都不套；剛好相接的單照套。
 *   ③ 只在原本會記早退（遲到）時才動：比到單子補的時間；單子沒補滿的分鐘照記；多標一張「第N段下班（上班）無打卡」＝薪資算忘刷，同一天只算 1 天。
 * 手算對照（改之前 → 改之後）：
 *   A1 卡 10:53–16:32、17:22–18:45，單 18:45–20:00，核定 11:00–16:30、17:30–20:00：早退75分 → 第二段下班無打卡
 *   A2 卡 17:22–19:00，單 19:00–20:00，核定 17:30–20:00（只有一段）：早退60分 → 第一段下班無打卡
 *   A3 卡 12:00–20:00，單 10:00–12:00，核定 10:00–20:00：遲到120分 → 第一段上班無打卡
 *   A4 單只補到 19:30（A1 其他不變）：早退75分 → 早退30分、第二段下班無打卡
 *   A5 單 19:00–20:00，離下班卡 18:45 剛好 15 分：早退75分 → 第二段下班無打卡；19:01 起（16 分）＝不變
 *   A6 卡 10:00–14:00、17:00–20:00，單 14:00–17:00 補中間，核定 10:00–20:00：早退360分 → 不早退，標第一段下班無打卡（多出的那段照列）
 *   A7 跨夜 22:00–23:30 的卡，單 23:30–02:00，核定 22:00–02:00：早退150分（跨午夜的核定時段不套，同 12/24；2026-12-31 外部審查第二輪 B2 起，原本是「第一段下班無打卡」）
 *   ⑤ 核定時段要在當天 06:00～24:00 之內、起頭那張卡要在核定時段之內，才套；重疊檢查連前後一天的打卡一起看。
 *   ⑥ 申請表讀不到或申請分頁不見那晚，每天重算當作沒有單來算＝跟改之前逐列相同。
 *      已知限制：套過的列狀態字有「第N段…無打卡」，40 天內、沒鎖薪前每晚都會重算，任何一晚讀不到就寫回早退／遲到。隔晚讀得到時：
 *      那天另有無打卡／忘刷卡標記的會恢復（R2-T5）；字只剩早退／遲到的不會再被挑到、不會恢復，要主管重新核定（R2-B3e）。不在 approved 加記號欄：會跟 Mac mini 正本對不上。
 *   ⑦ 每天重算「上午整段沒到」（lateLead）原本就會讀申請表：它何時讀、失敗怎麼辦都不動；它已經讀成功了本功能就用那份，不然本功能自己讀一次、只給自己用（R2-T1～T4）。
 *      列的處理順序、寫入順序跟改之前相同，不延後任何一列（R2-O1、O2）。
 *   ④ 主管認定遲到分鐘的日子：遲到那側照改之前（不多一天忘刷）；早退那側照新規則。
 *      之後補了補算（missAdjRedo_，只掛在 dailyMonthlyRebuild；上面講的是每天重算那一支本身）：見 miss-adj-redo.test.js。
 *   ⑧ 有設不打卡休息帶的單位整個不套、每天重算本功能連申請表都不讀（第三輪外部審查，2026-12-31；第七大段）。
 * 名字、工號一律假的。 */
'use strict';
const { make, T, check, done } = require('./helpers/gs-sandbox');
const fs = require('fs'), path = require('path'), DIR = path.join(process.env.GS_ROOT || path.join(__dirname, '..'), 'apps-script'), GS = fs.readdirSync(DIR).filter((f) => /\.gs$/.test(f)).map((f) => ({ f, src: fs.readFileSync(path.join(DIR, f), 'utf8') }));
const D = '2026-12-10', ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE' };
const P = (s) => s.split(',').map((x) => ({ start: x.split('-')[0], end: x.split('-')[1] }));
const segsEv = (s) => [].concat(...s.split(',').map((x) => { const [a, b] = x.split('-'); return [].concat(a ? [[a, 'in']] : [], b ? [[b, 'out']] : []); }));
const both = (a, b, o) => Object.assign({ kind: 'miss', miss_type: 'both', start: a, end: b, status: 'approved' }, o);
function env(cards, reqs, opt) {
  opt = opt || {};
  let prev = '';
  const evs = segsEv(cards).map(([hm, t]) => { const next = prev && hm < prev; if (!next) prev = hm; return [(next ? '2026-12-11' : D) + 'T' + hm + ':00', 'E01', t]; });
  const m = make({ now: T('2026-12-11T12:00:00'), payroll: !!opt.payroll, config: opt.brk ? { NO_PUNCH_BREAK_START: opt.brk[0], NO_PUNCH_BREAK_END: opt.brk[1] } : {},
    self: { roster: [ME], events: evs } });
  const sh = m.sb.reqSheet_(m.self, true);
  (reqs || []).forEach((r, i) => { const row = Object.assign({ id: 'q' + i, emp_id: 'E01', name: '測試一', date: D, created_at: D + 'T21:00:00+08:00', decided_at: D + 'T21:30:00+08:00' }, r);
    sh.appendRow(m.sb.reqHeads_(sh).map((h) => (row[h] === undefined ? '' : row[h]))); });
  return m;
}
/** 只看狀態字（綁單會先擋的日子也看得到）；old＝不看單子＝改之前 */
function status(cards, reqs, periods, opt) {
  const m = env(cards, reqs, opt), sb = m.sb;
  const ev = sb.readSheetAsObjects(m.self.getSheetByName('events')).rows.map((e) => { e.ts = sb.normCellTs(e.ts); return e; });
  const rec = { date: D, emp_id: 'E01', name: '測試一', periods, approved_hours: 1, status_text: '', manager_name: 'M', entered_at: '2026-12-11T10:00:00+08:00' };
  return sb.recomputeApprovalStatusOf(m.self, ev, m.roster(), D, 'E01', rec, {}).newStatusText;
}
/** 直接叫每天重算那一支，原狀態自己給 */
function recheck(m, st0, periods) {
  const sb = m.sb, ev = sb.readSheetAsObjects(m.self.getSheetByName('events')).rows.map((e) => { e.ts = sb.normCellTs(e.ts); return e; });
  return sb.recomputeApprovalStatusOf(m.self, ev, m.roster(), D, 'E01', { date: D, emp_id: 'E01', name: '測試一', periods, approved_hours: 8, status_text: st0, manager_name: 'M', entered_at: '2026-12-11T10:00:00+08:00' }, {});
}
const approve = (m, periods, extra) => m.sb.handleMgrApprove(Object.assign({ mgr_key: 'AK', acting_name: '主管乙（DZY002）', sched_day: 'W', sched_spans: P(periods), date: D, emp_id: 'E01', periods: P(periods) }, extra));
/** 薪資端真的 payCollect：忘刷天數、張數、早退、遲到；xsup＝同一個狀態字在支援門市算幾張 */
function pay(m) {
  m.sb.__rows = (sh) => { const s = m.self.getSheetByName(sh); return s ? m.sb.readSheetAsObjects(s).rows : []; };
  m.run('payClockRead = function (s, sh) { return __rows(sh); };');
  const c = m.sb.payCollect('2026-12', 1, 'MZTMC', []).E01;
  return { forget_day: c.forget_day, cards: c.forget_punch, xsup: m.sb.payXsupForgetCards_(m.approved()[m.approved().length - 1][5], '2026-12'), early: c.early_min, late: c.late_min };
}
const CARD = '10:53-16:32,17:22-18:45', PER = '11:00-16:30,17:30-20:00', EARLY = '早退75分';

console.log('════ 一、該變的 ════');
check('A1', '12/27 樣態', [status(CARD, [], PER), status(CARD, [both('18:45', '20:00')], PER)], [EARLY, '第二段下班無打卡']);
check('A2', '只有一段', [status('17:22-19:00', [], '17:30-20:00'), status('17:22-19:00', [both('19:00', '20:00')], '17:30-20:00')], ['早退60分', '第一段下班無打卡']);
check('A3', '對稱：單子緊接在上班卡前面', [status('12:00-20:00', [], '10:00-20:00'), status('12:00-20:00', [both('10:00', '12:00')], '10:00-20:00')], ['遲到120分', '第一段上班無打卡']);
check('A4', '單子只補到 19:30：剩下 30 分照記早退', status(CARD, [both('18:45', '19:30')], PER), '早退30分、第二段下班無打卡');
check('A5', '隔 15 分算緊接、16 分不算', [status(CARD, [both('19:00', '20:00')], PER), status(CARD, [both('19:01', '20:00')], PER)], ['第二段下班無打卡', EARLY]);
check('A6', '單子補在兩段打卡中間', [status('10:00-14:00,17:00-20:00', [], '10:00-20:00'), status('10:00-14:00,17:00-20:00', [both('14:00', '17:00')], '10:00-20:00')],
  ['早退360分、有多出的打卡段', '第一段下班無打卡、有多出的打卡段']);
check('A7', '跨午夜的核定時段：不套、照改之前（同 12/24）', [status('22:00-23:30', [], '22:00-02:00'), status('22:00-23:30', [both('23:30', '02:00')], '22:00-02:00')], ['早退150分', '早退150分']);

console.log('════ 二、不該變的 ════');
const same = (id, desc, cards, reqs, per, want, opt) => check(id, desc, [status(cards, [], per, opt), status(cards, reqs, per, opt)], [want, want]);
same('N1', '沒有單的真早退', CARD, [], PER, EARLY);
same('N2', '單子跟下班卡有空檔（19:30 起）', CARD, [both('19:30', '20:00')], PER, EARLY);
same('N3', '單張（只補下班）', CARD, [{ kind: 'miss', miss_type: 'out', start: '', end: '20:00', status: 'approved' }], PER, EARLY);
same('N4', '單張（只補上班）、中間休息單', CARD, [{ kind: 'miss', miss_type: 'in', start: '18:45', end: '', status: 'approved' }, { kind: 'miss', miss_type: 'break', start: '17:00', end: '16:00', status: 'approved' }], PER, EARLY);
['pending', 'rejected', 'voided', 'cancelled'].forEach((s) => same('N5-' + s, '忘打卡單狀態 ' + s, CARD, [both('18:45', '20:00', { status: s })], PER, EARLY));
same('N6', '加班單、出差以外的單（同一個時段）', CARD, [{ kind: 'ot', start: '18:45', end: '20:00', hours: 1.25, status: 'approved' }, { kind: 'leave', leave_type: '事假', start: '18:45', end: '20:00', hours: 1.25, status: 'approved' }], PER, EARLY);
same('N7', '別人的單、別天的單', CARD, [both('18:45', '20:00', { emp_id: 'E02' }), both('18:45', '20:00', { date: '2026-12-09' })], PER, EARLY);
same('N8', '單子跟打卡重疊（整天的單、後來才有卡）', '12:31-16:15', [both('10:00', '16:00')], '10:00-16:00', '遲到151分');
same('N9', '單子在核定時段外面', '17:22-18:45', [both('18:55', '20:00')], '17:30-18:50', '早退5分');
check('N10', '另一段整段沒打（單子沒接到打卡）照舊標兩張', status('11:00-14:00', [both('17:00', '20:00')], '11:00-14:00,17:00-20:00'), '第二段上班無打卡、第二段下班無打卡');

console.log('════ 三、四家店的日常樣態（正常日，那天剛好也有一張緊接的單） ════');
[['光復 排班浮動無休息帶', '10:55-15:02,16:58-21:03', '11:00-15:00,17:00-21:00', null, '21:03', '22:00'],
  ['央廚 中午不打卡', '07:56-17:04', '08:00-12:00,13:00-17:00', ['12:00', '13:00'], '17:04', '18:00'],
  ['金山 無休息帶', '09:58-18:05', '10:00-18:00', null, '18:05', '19:00'],
  ['總部 休 14–15', '09:55-19:02', '10:00-14:00,15:00-19:00', ['14:00', '15:00'], '19:02', '20:00']].forEach(([n, c, p, brk, a, b], i) =>
  same('D' + (i + 1), n + '：狀態字不變', c, [both(a, b)], p, '正常', { brk }));

console.log('════ 四、真的核定 → 每天重算 → 薪資 ════');
{
  const m = env(CARD, [both('18:45', '20:00')], { payroll: true });
  const r = approve(m, PER);
  check('F1', '核定通過、8 小時、寫入「第二段下班無打卡」', [r.ok, r.approved_hours, m.approved()[0][5]], [true, 8, '第二段下班無打卡']);
  check('F2', '薪資 payCollect：忘刷 1 天（本店、支援店都是 1 張）、早退 0、遲到 0', pay(m), { forget_day: 1, cards: 1, xsup: 1, early: 0, late: 0 });
  m.setNow('2026-12-12T05:00:00');
  check('F3', '每天重算：同一個結果，不多寫列', [m.sb.recheckPendingApprovalStatuses().fixed, m.approved().length], [0, 1]);
  const rq = m.self.sh.requests.values; rq[1][rq[0].indexOf('status')] = 'voided';
  check('F5', '單子事後作廢 → 每天重算改回早退75分', [m.sb.recheckPendingApprovalStatuses().fixed, m.approved()[1][5]], [1, EARLY]);
}
{
  const m = env(CARD, [both('18:45', '20:00')], { payroll: true }); approve(m, PER);
  m.setNow('2026-12-12T05:00:00'); m.run('reqRows_ = function () { throw new Error("讀不到"); };');
  check('F4', '（已知限制）每天重算讀不到申請表：當作沒有單，寫回早退75分＝改之前的結果', [m.sb.recheckPendingApprovalStatuses().fixed, m.approved()[1][5]], [1, EARLY]);
}
{
  const m = env('12:00-18:00', [both('10:00', '12:00')], { payroll: true });
  const r = approve(m, '10:00-18:00');
  check('F6', '對稱：核定寫「第一段上班無打卡」、忘刷 1 天、遲到 0', [r.ok, m.approved()[0] && m.approved()[0][5], pay(m)], [true, '第一段上班無打卡', { forget_day: 1, cards: 1, xsup: 1, early: 0, late: 0 }]);
}
{
  const m = env('10:53-16:32,-18:45', [both('18:45', '20:00'), { kind: 'miss', miss_type: 'in', start: '17:22', end: '', status: 'approved' }], { payroll: true });
  const r = approve(m, PER, { diff_reason: '忘打卡單補' });
  check('F7', '同一天又漏一張上班卡：忘刷還是 1 天（張數 2；2026-11 起全勤只看天數）', [r.ok, m.approved()[0] && m.approved()[0][5], pay(m)], [true, '第二段下班無打卡、第二段上班忘刷卡', { forget_day: 1, cards: 2, xsup: 2, early: 0, late: 0 }]);
}
console.log('════ 五、外部審查第一輪（重現輸入；除了特別註明，結果都要跟改之前相同） ════');
{
  const m = env('11:00-15:00,16:00-18:00', [both('15:00', '19:00')], { payroll: true });
  const r = approve(m, '11:00-19:00', { diff_reason: '忘打卡單補' });
  check('B1a', '單子跟另一段打卡重疊：早退 240、忘刷 0', [r.ok, r.status_text, pay(m)], [true, '早退240分、有多出的打卡段', { forget_day: 0, cards: 0, xsup: 0, early: 240, late: 0 }]);
  same('B1b', '對稱：單子跟前一段打卡重疊', '10:00-12:00,14:00-19:00', [both('11:00', '14:00')], '10:00-19:00', '遲到240分、有多出的打卡段');
  same('B1c', '單子中間有一張單張卡', '11:00-15:00,16:00-', [both('15:00', '19:00')], '11:00-19:00', '早退240分');
}
{
  const m = env('12:00-18:00', [both('10:00', '12:00')], { payroll: true });
  const r = approve(m, '10:00-18:00', { late_min: '0', diff_reason: '忘打卡單補' });
  check('B2a', '主管認定不計遲到：忘刷 0', [r.ok, r.status_text, pay(m)], [true, '主管認定不計遲到', { forget_day: 0, cards: 0, xsup: 0, early: 0, late: 0 }]);
  const re = (st0) => recheck(m, st0, '10:00-18:00').newStatusText;
  check('B2b', '每天重算還原主管認定（不計遲到、認定 30 分）：不多標無打卡', [re('上班中、主管認定不計遲到'), re('上班中、遲到30分(認定)')], ['主管認定不計遲到', '遲到30分(認定)']);
  const n = env('10:30-17:00', [both('17:00', '18:00')], { payroll: true });
  const q = approve(n, '10:00-18:00', { late_min: '30', diff_reason: '忘打卡單補' });
  check('B2c', '（新規則）認定遲到、另一側緊接單子的早退：不算早退、忘刷 1 天', [q.ok, q.status_text, pay(n)], [true, '第一段下班無打卡、遲到30分(認定)', { forget_day: 1, cards: 1, xsup: 1, early: 0, late: 30 }]);
}
{
  const m = env('10:00-17:00', []);
  m.run('reqRows_ = function () { throw new Error("讀不到"); };');
  const re = (st0) => recheck(m, st0, '10:00-18:00');
  check('B3a', '申請表讀不到、原狀態「上班中」：照常更新成早退60分', re('上班中').newStatusText, '早退60分');
  check('B3b', '申請表讀不到、原狀態「下班忘刷卡」「該段無打卡」「上班無打卡」：照常更新', ['下班忘刷卡', '該段無打卡', '第一段上班無打卡'].map((x) => re(x).newStatusText), ['早退60分', '早退60分', '早退60分']);
  check('B3c', '申請表讀不到、原狀態「第一段下班無打卡」：也照常更新（當作沒有單，2026-12-31 起）', re('第一段下班無打卡').newStatusText, '早退60分');
}
{
  // 一天累計 15 分鐘（主管 2026-12-30，比照 12/24）：忘打卡單用到的空檔＋班中間離開的空檔，合計超過 15 分 → 這天有空檔的單都不套、照改之前
  // 每組：每天重算的狀態字＝真的核定寫的狀態字，再看薪資 [忘刷天數, 張數, 遲到, 早退]
  const go = (cards, slips, per) => { const rq = slips.map((x) => both(...x.split('-'))), m = env(cards, rq, { payroll: true }), r = approve(m, per || '10:00-18:00', { diff_reason: '忘打卡單補' });
    const st = status(cards, rq, per || '10:00-18:00'), x = r.ok ? pay(m) : {}; return [st, r.status_text === st, x.forget_day, x.cards, x.late, x.early]; };
  const Q = (id, desc, cards, slips, st, p, per) => check(id, desc, go(cards, slips, per), [st, true].concat(p));
  Q('C1', '一個空檔 15 分：算', '10:00-16:00', ['16:15-18:00'], '第一段下班無打卡', [1, 1, 0, 0]);
  Q('C2', '一個空檔 16 分：不算', '10:00-16:00', ['16:16-18:00'], '早退120分', [0, 0, 0, 120]);
  Q('C3', '對稱（上班側）15 分：算', '12:00-18:00', ['10:00-11:45'], '第一段上班無打卡', [1, 1, 0, 0]);
  Q('C4', '對稱（上班側）16 分：不算', '12:00-18:00', ['10:00-11:44'], '遲到120分', [0, 0, 120, 0]);
  Q('C5', '兩張單 8＋7＝15：都算，忘刷還是 1 天', '12:00-16:00', ['10:00-11:52', '16:07-18:00'], '第一段上班無打卡、第一段下班無打卡', [1, 2, 0, 0]);
  Q('C6', '兩張單 8＋8＝16：第二張不算（早退照記），第一張也不算（遲到照記）', '12:00-16:00', ['10:00-11:52', '16:08-18:00'], '遲到120分、早退120分', [0, 0, 120, 120]);
  Q('C7', '單子→打卡→單子 5＋5＋5＝15：算', '10:00-12:00,14:05-16:00', ['12:05-14:00', '16:05-18:00'], '第一段下班無打卡、有多出的打卡段', [1, 1, 0, 0]);
  Q('C8', '單子→打卡→單子 5＋5＋6＝16：都不算', '10:00-12:00,14:05-16:00', ['12:05-14:00', '16:06-18:00'], '早退360分、有多出的打卡段', [0, 0, 0, 360]);
  Q('C9', '跟班中間離開共用額度：離開 10＋空檔 5＝15：算', '10:00-12:00,12:10-16:00', ['16:05-18:00'], '第一段下班無打卡', [1, 1, 0, 0]);
  Q('C10', '離開 10＋空檔 6＝16：單子不算；離開那 10 分照 12/24 仍不記', '10:00-12:00,12:10-16:00', ['16:06-18:00'], '早退120分', [0, 0, 0, 120]);
  Q('C11', '一天累計（跨兩段班）8＋8：都不算', '10:00-12:00,15:00-17:00', ['12:08-14:00', '17:08-19:00'], '早退120分、早退120分', [0, 0, 0, 240], '10:00-14:00,15:00-19:00');
  Q('C12', '剛好相接的單不占額度：別張 8＋8 超過，相接那張照算', '10:00-12:00,16:00-17:00', ['12:00-14:00', '15:00-15:52', '17:08-19:00'], '第一段下班無打卡、遲到60分、早退120分', [1, 1, 60, 120], '10:00-14:00,15:00-19:00');
  Q('C13', '剛好相接的單：兩段班各離開 10 分（12/24 本來就不記）也照算', '10:00-11:00,11:10-14:00,15:00-16:00,16:10-18:00', ['18:00-19:00'], '第二段下班無打卡', [1, 1, 0, 0], '10:00-14:00,15:00-19:00');
  // 超額那天只退掉「自己用到空檔」的單（上班側單子空檔 10＋中間離開 10＝20）；下班側那張跟卡剛好相接，班末以後還有什麼都不影響它
  const X = '12:00-14:00,14:10-16:00', Y = '12:00-13:50,14:00-16:00';
  Q('C14', '超額、相接的單照算；班末後 5 分又有打卡', X + ',18:05-19:00', ['10:00-11:50', '16:00-18:00'], '遲到120分、第一段下班無打卡、有多出的打卡段', [1, 1, 120, 0]);
  Q('C15', '同上，班末後 5 分是另一張單', X, ['10:00-11:50', '16:00-18:00', '18:05-19:00'], '遲到120分、第一段下班無打卡', [1, 1, 120, 0]);
  Q('C16', '對稱（上班側相接）：班首前 5 分有打卡', '09:00-09:55,' + Y, ['10:00-12:00', '16:10-18:00'], '第一段上班無打卡、早退120分、有多出的打卡段', [1, 1, 0, 120]);
  Q('C17', '對稱（上班側相接）：班首前 5 分是另一張單', Y, ['09:00-09:55', '10:00-12:00', '16:10-18:00'], '第一段上班無打卡、早退120分', [1, 1, 0, 120]);
  Q('C18', '同一側先相接、再隔 6 分接下一張，離開 10＋6＝16：相接那張照算，隔 6 分那張不算', '10:00-12:00,12:10-15:00', ['15:00-16:00', '16:06-18:00'], '早退120分、第一段下班無打卡', [1, 1, 0, 120]);
  // 空檔跨過班末：12/24 只看跟核定時段有重疊的卡，班末後才開始的卡不接、那個空檔不計 → 單子比照
  Q('C19', '12/24 原本：17:55 下班、18:10 又打卡（班末 18:00）不接', '10:00-17:55,18:10-19:00', [], '早退5分、有多出的打卡段', [0, 0, 0, 5]);
  Q('C20', '單子比照：18:10 起的單不接，早退 5 分照記（中途離開 10 分不受影響）', '10:00-12:00,12:10-17:55', ['18:10-19:00'], '早退5分', [0, 0, 0, 5]);
  Q('C21', '相接的單補到 17:55、18:10 又打卡：單照算，剩 5 分照記，班外空檔不占額度', '10:00-12:00,12:10-16:00,18:10-19:00', ['16:00-17:55'], '早退5分、第一段下班無打卡、有多出的打卡段', [1, 1, 0, 5]);
  const mm = env('12:00-16:00', [both('10:00', '11:50'), both('16:10', '18:00')], { payroll: true }), mr = approve(mm, '10:00-18:00', { late_min: '0', diff_reason: '忘打卡單補' });
  check('C23', '主管認定遲到的日子：上班側空檔 10 不占額度，下班側空檔 10 照算', [mr.status_text, pay(mm)], ['第一段下班無打卡、主管認定不計遲到', { forget_day: 1, cards: 1, xsup: 1, early: 0, late: 0 }]);
  const ov = ['16:05-17:00', '16:10-18:00'];      // 重疊的單送單時就擋（reqSameThing_）；真的遇到也不能隨列順序變
  check('C22', '兩張重疊的單：列順序對調，狀態字一樣', status('10:00-16:00', ov.map((x) => both(...x.split('-'))), '10:00-18:00'), status('10:00-16:00', ov.slice().reverse().map((x) => both(...x.split('-'))), '10:00-18:00'));
}
console.log('════ 六、外部審查第二輪（2026-12-31；數字寫死，[狀態字, 遲到, 早退, 忘刷天數]） ════');
{
  const setRow = (m, per, st0, extra) => { const sh = m.self.getSheetByName('approved'), h = sh.values[0], o = Object.assign({ date: D, emp_id: 'E01', name: '測試一', periods: per, approved_hours: 8, status_text: st0, manager_name: 'M', entered_at: D + 'T21:40:00+08:00' }, extra);
    Object.keys(o).forEach((k) => { if (h.indexOf(k) < 0) h.push(k); }); sh.appendRow(h.map((k) => (o[k] === undefined ? '' : o[k]))); };
  const last = (m) => { const v = m.self.getSheetByName('approved').values, o = {}; v[0].forEach((k, i) => { o[k] = v[v.length - 1][i]; }); return o; };
  const got = (m) => { const x = pay(m); return [last(m).status_text, x.late, x.early, x.forget_day]; };
  /** 已核定列（原狀態自己給）→ 真的每天重算 → 薪資 */
  const night = (cards, slips, per, st0, opt) => { const m = env(cards, slips.map((x) => both(...x.split('-'))), { payroll: true }); setRow(m, per, st0, opt && opt.row); if (opt && opt.before) opt.before(m); m.sb.recheckPendingApprovalStatuses(); return m; };
  const broken = (m) => m.run('reqRows_ = function () { throw new Error("讀不到"); };');
  const gone = (m) => { m.__rq = m.self.sh.requests; delete m.self.sh.requests; }, back = (m) => { m.self.sh.requests = m.__rq; };

  console.log('── B1 起頭那張卡在班外 ──');
  check('R2-B1a', '只有下班卡 09:40、單 09:45–10:00、核定 10–12（單子整張在班首以前）', got(night('-09:40', ['09:45-10:00'], '10:00-12:00', '該段無打卡')), ['早退140分、上班忘刷卡', 0, 140, 1]);
  check('R2-B1b', '對稱：只有上班卡 12:20、單 12:00–12:15（整張在班末以後）', got(night('12:20-', ['12:00-12:15'], '10:00-12:00', '該段無打卡')), ['遲到140分、下班忘刷卡', 140, 0, 1]);
  check('R2-B1c', '班外的卡接到班內的單：起頭在班外，不接（兩側）', [got(night('-09:40', ['09:45-12:00'], '10:00-12:00', '該段無打卡')), got(night('12:20-', ['10:00-12:15'], '10:00-12:00', '該段無打卡'))],
    [['早退140分、上班忘刷卡', 0, 140, 1], ['遲到140分、下班忘刷卡', 140, 0, 1]]);
  check('R2-B1d', '班外的卡→班外的單→班內的單：也不接', got(night('-09:40', ['09:45-10:00', '10:00-12:00'], '10:00-12:00', '該段無打卡')), ['早退140分、上班忘刷卡', 0, 140, 1]);
  check('R2-B1e', '單張卡在班內：照套（兩側）', [got(night('-11:00', ['11:00-12:00'], '10:00-12:00', '該段無打卡')), got(night('11:00-', ['10:00-11:00'], '10:00-12:00', '該段無打卡'))],
    [['第一段下班無打卡、上班忘刷卡', 0, 0, 1], ['第一段上班無打卡、下班忘刷卡', 0, 0, 1]]);

  console.log('── B2 跨夜、前後一天的打卡 ──');
  const twoDays = (evs, slip, per) => { const m = make({ now: T('2026-12-11T12:00:00'), payroll: true, self: { roster: [ME], events: evs.map(([ts, t]) => ['2026-12-' + ts + ':00', 'E01', t]) } }), sh = m.sb.reqSheet_(m.self, true);
    const row = Object.assign({ id: 'q', emp_id: 'E01', name: '測試一', date: D, created_at: D + 'T21:00:00+08:00', decided_at: D + 'T21:30:00+08:00' }, both(...slip.split('-')));
    sh.appendRow(m.sb.reqHeads_(sh).map((h) => (row[h] === undefined ? '' : row[h]))); const r = approve(m, per, { diff_reason: '忘打卡單補' }); return [r.ok].concat(r.ok ? got(m) : []); };
  check('R2-B2a', '12/10 22:00–23:30、12/11 00:15–02:00，單 23:40–02:00，核定 22:00–02:00', twoDays([['10T22:00', 'in'], ['10T23:30', 'out'], ['11T00:15', 'in'], ['11T02:00', 'out']], '23:40-02:00', '22:00-02:00'), [true, '早退150分', 0, 150, 0]);
  check('R2-B2b', '核定到 24:00 為止、單子跨到隔天、跟隔天凌晨的打卡重疊：不套', twoDays([['10T18:00', 'in'], ['10T22:00', 'out'], ['11T00:15', 'in'], ['11T02:00', 'out']], '22:00-01:00', '18:00-23:59'), [true, '早退119分', 0, 119, 0]);
  check('R2-B2c', '同上、隔天沒有打卡：照套', twoDays([['10T18:00', 'in'], ['10T22:00', 'out']], '22:00-01:00', '18:00-23:59'), [true, '第一段下班無打卡', 0, 0, 1]);
  check('R2-B2d', '前一天跨夜到今天 08:00 才下班、單 07:00–10:00：跟前一天那段重疊，不套', twoDays([['09T20:00', 'in'], ['10T08:00', 'out'], ['10T10:00', 'in'], ['10T15:00', 'out']], '07:00-10:00', '07:00-15:00'), [true, '遲到180分', 180, 0, 0]);

  console.log('── B3 申請表讀不到 ──');
  const NONE = '第一段上班無打卡、第一段下班無打卡', PER2 = '10:00-14:00,14:30-17:00';
  check('R2-B3a', '沒有任何單、原本整段沒卡、卡後來入帳：照改之前更新', got(night('10:00-13:00,14:30-17:00', [], PER2, NONE, { before: broken })), ['早退60分', 0, 60, 0]);
  check('R2-B3b', '同上、兩側都差：照改之前更新', got(night('11:00-13:00,14:30-17:00', [], PER2, NONE, { before: broken })), ['遲到60分、早退60分', 60, 60, 0]);
  check('R2-B3c', '同一段打卡配到兩段核定（第一段下班、第二段上班）、中間的卡後來入帳：照改之前更新', got(night('10:00-13:00,15:00-17:00', [], PER2, '第一段下班無打卡、第二段上班無打卡', { before: broken })), ['早退60分、遲到30分', 30, 60, 0]);
  // 已知限制：真的有單的列，讀不到那晚寫回改之前的結果；字只剩「早退60分」，隔天讀得到了也不會再被挑到（每天重算只挑有無打卡／忘刷卡／上班中的列），要主管重新核定
  const m = env('10:00-17:00', [both('17:00', '18:00')], { payroll: true }), ok = approve(m, '10:00-18:00', { diff_reason: '忘打卡單補' }).ok, first = got(m);
  m.setNow('2026-12-12T05:00:00'); m.sb.__keep = m.run('reqRows_'); broken(m); m.sb.recheckPendingApprovalStatuses();
  check('R2-B3d', '（已知限制）有單、讀表失敗那晚：結果等於改之前（早退 60、忘刷 0）', [ok, first, got(m)], [true, ['第一段下班無打卡', 0, 0, 1], ['早退60分', 0, 60, 0]]);
  m.run('reqRows_ = __keep;'); m.setNow('2026-12-13T05:00:00');
  check('R2-B3e', '（已知限制）隔天讀得到了：不自動補回；主管重新核定才回到不算早退、忘刷 1 天',
    [m.sb.recheckPendingApprovalStatuses(), got(m), approve(m, '10:00-18:00', { diff_reason: '忘打卡單補' }).ok, got(m)], [{ checked: 0, fixed: 0 }, ['早退60分', 0, 60, 0], true, ['第一段下班無打卡', 0, 0, 1]]);
  const n = night('10:00-17:00', ['17:00-18:00'], '10:00-18:00', '該段無打卡', { before: (x) => { x.sb.__keep = x.run('reqRows_'); x.run('var __n = 0; reqRows_ = function (ss) { if (!__n++) throw new Error("第一次讀失敗"); return __keep(ss); };'); } });
  check('R2-B3f', '第一次讀失敗就照改之前算、同一批不再重讀（跟主線一樣）', [n.run('__n'), got(n)], [1, ['早退60分', 0, 60, 0]]);
  // approved 一欄都不能多（多一欄，Mac mini 正本會把所有舊列判成有人手改）：有用到單子的核定、重算寫列之後，表頭還是主線那 10 欄
  const HEAD = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason'], v = (x) => x.self.getSheetByName('approved').values;
  check('R2-B3g', 'approved 表頭跟主線相同、每列不超過 10 格；程式裡沒有記號欄', [v(m)[0], v(n)[0], v(m).concat(v(n)).every((x) => x.length <= HEAD.length), m.run('JSON.stringify(APPROVED_HEADERS)'), GS.filter((x) => /miss_adj/.test(x.src)).map((x) => x.f)], [HEAD, HEAD, true, JSON.stringify(HEAD), []]);

  console.log('── 申請表偶發讀不到的時序（同一批三個人：E01 有整段單、E02 走上午整段沒到＋有補下班單沒有整段單、E03 沒有單） ──');
  // E02、E03 的數字＝主線 003f3b0 用同一個模擬實跑。「讀不到」用「哪一條路徑、處理到第幾列」指定，不用總共第幾次讀：本功能自己會多讀一次，總次數兩版本來就不同
  // ok(at, who)：at＝處理到第幾列、who＝誰在讀；log＝每次讀取是誰、成不成功；drop＝申請分頁不見。回 [E01, E02, E03 的最後狀態字]，或 seq＝寫進 approved 的順序
  // noBrk＝同一批資料放在沒有不打卡休息帶的店（本功能只在這種店套；主線在這種店每天重算不讀申請表）
  const batch = (order, ok, log, drop, seq, noBrk) => { const ev = { E01: ['10:00', '16:00'], E02: ['12:50', '17:00'], E03: ['08:00', '16:30'] }, two = '08:00-12:00,13:00-17:00', row = { E01: ['10:00-17:00', '該段無打卡'], E02: [two, '遲到240分、下班忘刷卡'], E03: [two, '第二段下班忘刷卡'] };
    const x = make({ now: T('2026-12-12T05:00:00'), payroll: true, config: noBrk ? {} : { NO_PUNCH_BREAK_START: '12:00', NO_PUNCH_BREAK_END: '13:00' }, self: { roster: order.map((e) => Object.assign({}, ME, { emp_id: e })), events: [].concat(...order.map((e) => ev[e].map((h, i) => [D + 'T' + h + ':00', e, i ? 'out' : 'in']))) } }), sh = x.sb.reqSheet_(x.self, true);
    [Object.assign({ emp_id: 'E01' }, both('16:00', '17:00')), { emp_id: 'E02', kind: 'miss', miss_type: 'out', end: '17:00', status: 'approved' }].forEach((q, i) => { const o = Object.assign({ id: 'q' + i, date: D, decided_at: D + 'T21:00:00+08:00' }, q); sh.appendRow(x.sb.reqHeads_(sh).map((h) => (o[h] === undefined ? '' : o[h]))); });
    order.forEach((e) => setRow(x, row[e][0], row[e][1], { emp_id: e, entered_at: D + 'T22:00:00+08:00' }));
    let at = 0; x.sb.__keep = x.run('reqRows_'); x.sb.__trip = x.run('isTripDay'); x.sb.__at = () => { at++; }; x.sb.__who = '主線'; x.sb.__ok = () => { const y = ok(at, x.sb.__who); if (log) log.push(x.sb.__who + (y ? '讀到' : '失敗')); return y; };
    x.run('isTripDay = function (a, b, c) { __at(); return __trip(a, b, c); }; reqRows_ = function (ss) { if (!__ok()) throw new Error("讀不到"); return __keep(ss); };');
    if (x.run('typeof missAdjRows_') === 'function') { x.sb.__mk = x.run('missAdjRows_'); x.run('missAdjRows_ = function (a, b) { __who = "本功能"; try { return __mk(a, b); } finally { __who = "主線"; } };'); }
    if (drop) delete x.self.sh.requests;
    const n0 = x.approved().length; x.sb.recheckPendingApprovalStatuses(); const last1 = {}; x.approved().forEach((r) => { last1[r[1]] = r[5]; }); return seq ? x.approved().slice(n0).map((r) => r[1] + ' ' + r[5]) : ['E01', 'E02', 'E03'].map((e) => last1[e]); };
  const NEW = '第一段下班無打卡', OLD1 = '早退60分', ON = '遲到240分', OFF = NONE, E3 = '早退30分', A = ['E01', 'E02', 'E03'], Bk = ['E02', 'E01', 'E03'], bothWays = (ok) => [batch(A, ok), batch(Bk, ok)], MINE = '本功能';
  // 2026-12-31 第三輪外部審查起，有休息帶的店本功能整個不套（每天重算也不讀申請表），原本用有休息帶的設定驗的幾項改寫如下。
  // NONE、E3N＝沒有休息帶的店裡 E02、E03 在主線 003f3b0 的結果（同一個模擬實跑）
  const C = ['E03', 'E02', 'E01'], E3N = '早退30分、第一段下班無打卡、第二段上班無打卡';
  const who = (o, ok, drop, nb) => { const w = []; return [batch(o, ok, w, drop, false, nb), w]; };
  const three = (ok) => [A, Bk, C].map((o) => who(o, ok, false, true));
  check('R2-T1', '（沒有休息帶）都讀得到：有整段單的套新規則，其他人等於主線；整批只讀一次', three(() => true),
    [0, 1, 2].map(() => [[NEW, NONE, E3N], ['本功能讀到']]));
  check('R2-T2', '（有休息帶）只有主線那次讀不到：本功能不讀，全部等於主線', [who(A, (at, w) => w === MINE), who(Bk, (at, w) => w === MINE)],
    [[[OLD1, OFF, E3], ['主線失敗']], [[OLD1, OFF, E3], ['主線失敗']]]);
  check('R2-T2b', '（沒有休息帶）只有本功能那次讀不到（主線在這種店不讀）：全部等於主線、不重試', three((at, w) => w !== MINE),
    [0, 1, 2].map(() => [[OLD1, NONE, E3N], ['本功能失敗']]));
  check('R2-T3', '（沒有休息帶）處理第一列時讀得到、之後都讀不到：第一列就要單的整批用那一份；第一列不需要單的（E02 排第一）讀不到＝改之前', three((at) => at === 1),
    [[[NEW, NONE, E3N], ['本功能讀到']], [[OLD1, NONE, E3N], ['本功能失敗']], [[NEW, NONE, E3N], ['本功能讀到']]]);
  check('R2-T4', '都讀不到：全部等於主線', bothWays(() => false), [[OLD1, OFF, E3], [OLD1, OFF, E3]]);
  check('R2-T4b', '（沒有休息帶）只有處理第一列那一刻讀不到：第一次讀失敗就整批關掉、不重試', three((at) => at > 1),
    [[[OLD1, NONE, E3N], ['本功能失敗']], [[NEW, NONE, E3N], ['本功能讀到']], [[OLD1, NONE, E3N], ['本功能失敗']]]);
  // 寫入順序：每一列在輪到它的時候就寫，不延後（主線 003f3b0 實跑：E01 早退60分、其餘相同，順序相同）
  const ord = (ok) => [A, Bk, C].map((o) => batch(o, ok, null, false, true));
  const want = (e1, e2) => [['E01 ' + e1, 'E02 ' + e2, 'E03 ' + E3], ['E02 ' + e2, 'E01 ' + e1, 'E03 ' + E3], ['E03 ' + E3, 'E02 ' + e2, 'E01 ' + e1]];
  check('R2-O1', '（沒有休息帶）寫入 approved 的順序＝處理的順序，跟主線相同；有整段單的只有內容不同', [A, Bk, C].map((o) => batch(o, () => true, null, false, true, true)),
    [['E01 ' + NEW, 'E02 ' + NONE, 'E03 ' + E3N], ['E02 ' + NONE, 'E01 ' + NEW, 'E03 ' + E3N], ['E03 ' + E3N, 'E02 ' + NONE, 'E01 ' + NEW]]);
  check('R2-O2', '都讀不到時：寫入順序與內容全部等於主線', ord(() => false), want(OLD1, OFF));
  // 自我檢查：上面與 B3／M2 的「模擬讀不到」真的打到本功能的讀取（missAdjRows_），不是剛好沒讀到那裡而相符
  const spy = (m, sick) => { const log = []; sick(m); m.sb.__log = log; m.sb.__r = m.run('reqRows_'); m.sb.__mk = m.run('missAdjRows_'); m.run('reqRows_ = function (ss) { try { const x = __r(ss); __log.push("讀到 " + x.length + " 筆"); return x; } catch (e) { __log.push("讀取失敗"); throw e; } }; missAdjRows_ = function (a, b) { __log.push("本功能要讀"); const x = __mk(a, b); __log.push("本功能拿到 " + x.length + " 筆"); return x; };'); return log; };
  const one = (sick) => { let log; const m = night('10:00-17:00', ['17:00-18:00'], '10:00-18:00', '該段無打卡', { before: (x) => { log = spy(x, sick); } }); return [got(m), log]; };
  check('R2-S1', '自我檢查：同一份資料，讀得到＝套新規則；拋例外、分頁不見＝本功能真的去讀、真的沒拿到單', [one(() => {}), one(broken), one(gone)],
    [[[NEW, 0, 0, 1], ['本功能要讀', '讀到 1 筆', '本功能拿到 1 筆']], [[OLD1, 0, 60, 0], ['本功能要讀', '讀取失敗', '本功能拿到 0 筆']], [[OLD1, 0, 60, 0], ['本功能要讀', '讀到 0 筆', '本功能拿到 0 筆']]]);
  const five = (nb) => [who(A, () => false, false, nb), who(A, () => true, false, nb), who(Bk, () => true, false, nb), who(Bk, () => false, false, nb), who(A, () => true, true, nb)];
  check('R2-S2', '自我檢查：沒有休息帶只有本功能讀、有休息帶只有主線讀；E02、E03 在讀取失敗、分頁不見時都等於主線', [five(true), five(false)],
    [[[[OLD1, NONE, E3N], ['本功能失敗']], [[NEW, NONE, E3N], ['本功能讀到']], [[NEW, NONE, E3N], ['本功能讀到']], [[OLD1, NONE, E3N], ['本功能失敗']], [[OLD1, NONE, E3N], ['本功能讀到']]],
      [[[OLD1, OFF, E3], ['主線失敗']], [[OLD1, ON, E3], ['主線讀到']], [[OLD1, ON, E3], ['主線讀到']], [[OLD1, OFF, E3], ['主線失敗']], [[OLD1, ON, E3], ['主線讀到']]]]);
  const t5 = env('10:00-17:00', [both('17:00', '18:00')], { payroll: true }), P5 = '10:00-13:00,14:00-18:00', N5 = '第二段下班無打卡、第一段下班無打卡、第二段上班無打卡', O5 = '早退60分、第一段下班無打卡、第二段上班無打卡';
  setRow(t5, P5, N5); t5.setNow('2026-12-12T05:00:00'); t5.sb.__keep = t5.run('reqRows_'); broken(t5); t5.sb.recheckPendingApprovalStatuses(); const bad5 = last(t5).status_text;
  t5.run('reqRows_ = __keep;'); t5.setNow('2026-12-13T05:00:00'); t5.sb.recheckPendingApprovalStatuses();
  check('R2-T5', '那天另有無打卡標記：讀不到那晚寫回早退，隔晚讀得到就恢復', [bad5, got(t5)], [O5, [N5, 0, 0, 1]]);

  console.log('── M2 申請分頁不見 ──');
  const g = night('10:00-17:00', ['17:00-18:00'], '10:00-18:00', '第一段下班無打卡', { before: gone });
  check('R2-M2a', '（已知限制）有單、分頁不見那晚：等於改之前', got(g), ['早退60分', 0, 60, 0]);
  back(g);
  check('R2-M2b', '（已知限制）分頁回來再重算：不會再被挑到＝等於改之前', [g.sb.recheckPendingApprovalStatuses(), got(g)], [{ checked: 0, fixed: 0 }, ['早退60分', 0, 60, 0]]);
  check('R2-M2c', '分頁不見、整段沒卡的人卡後來入帳：照改之前更新', got(night('10:00-13:00,14:30-17:00', [], PER2, NONE, { before: gone })), ['早退60分', 0, 60, 0]);
  check('R2-M2d', '分頁在、裡面沒有單＝確認沒有申請：照常更新', got(night('10:00-17:00', [], '10:00-18:00', '第一段下班無打卡')), ['早退60分', 0, 60, 0]);

  console.log('── M1 中途離開比照遲到（REQ_GAP_LATE_FROM） ──');
  const GC = '11:00-14:00,14:30-17:00,19:00-20:00', GP = '11:00-18:00,19:00-20:00', G0 = '遲到30分、早退60分、中途離開30分、上班中';
  check('R2-M1a', '尾端緊接單子：早退不記、忘刷 1 天，中途離開 30 分照記遲到', [got(night(GC, [], GP, G0)), got(night(GC, ['17:00-18:00'], GP, G0))], [['遲到30分、早退60分、中途離開30分', 30, 60, 0], ['遲到30分、第一段下班無打卡、中途離開30分', 30, 0, 1]]);
  check('R2-M1b', '對稱：開頭 60 分有單，遲到只剩中途離開 30 分', [got(night(GC, [], '10:00-17:00,19:00-20:00', G0)), got(night(GC, ['10:00-11:00'], '10:00-17:00,19:00-20:00', G0))], [['遲到90分、中途離開30分', 90, 0, 0], ['遲到30分、第一段上班無打卡、中途離開30分', 30, 0, 1]]);
  const q = make({ now: T('2026-12-11T12:00:00'), payroll: true, props: { REQ_GAP_LATE_FROM: '2026-12-01' }, self: { roster: [ME], events: segsEv(GC).map(([hm, t]) => [D + 'T' + hm + ':00', 'E01', t]) } }), qs = q.sb.reqSheet_(q.self, true), qr = Object.assign({ id: 'q', emp_id: 'E01', date: D, decided_at: D + 'T21:30:00+08:00' }, both('17:00', '18:00'));
  qs.appendRow(q.sb.reqHeads_(qs).map((h) => (qr[h] === undefined ? '' : qr[h])));
  check('R2-M1c', '真的核定（屬性有設）跟每天重算同一個結果', [approve(q, GP, { diff_reason: '忘打卡單補' }).ok, got(q)], [true, ['遲到30分、第一段下班無打卡、中途離開30分', 30, 0, 1]]);

  console.log('── m1 補中間休息的單（break）跟整段單同一天 ──');
  const brk = { kind: 'miss', miss_type: 'break', start: '14:00', end: '13:00', status: 'approved' }, BP = '10:00-13:00,14:00-18:00';
  const two = (rows, ok) => { const x = env('10:00-17:00', rows, { payroll: true }); if (ok) approve(x, BP, { diff_reason: '忘打卡單補' }); else { setRow(x, BP, '該段無打卡'); x.sb.recheckPendingApprovalStatuses(); } return [x.approved().length, last(x).status_text, pay(x)]; };
  check('R2-m1a', '只有 break 單：標 2 張，本店扣掉那張 break 剩 1、支援店 2、忘刷 1 天（綁單會擋核定，走每天重算）', two([brk]), [2, '早退60分、第一段下班無打卡、第二段上班無打卡', { forget_day: 1, cards: 1, xsup: 2, early: 60, late: 0 }]);
  check('R2-m1b', '再加 17–18 整段單：標 3 張，本店 2、支援店 3，忘刷還是 1 天、早退 0', two([brk, both('17:00', '18:00')], true), [1, '第二段下班無打卡、第一段下班無打卡、第二段上班無打卡', { forget_day: 1, cards: 2, xsup: 3, early: 0, late: 0 }]);
}
console.log('════ 七、外部審查第三輪（2026-12-31；有不打卡休息帶的單位整個不套。預期值＝主線 003f3b0 用同一份資料實跑） ════');
{
  const BRK = ['12:00', '13:00'];
  const addRow = (m, per, st0, o) => { const sh = m.self.getSheetByName('approved'); sh.appendRow([D, (o && o.emp_id) || 'E01', '測試', per, 8, st0, 'M', '2026-12-11T09:00:00+08:00']); };
  const lastOf = (m, e) => m.approved().filter((r) => r[1] === (e || 'E01')).pop();
  const got = (m) => { const x = pay(m); return [lastOf(m)[5], x.late, x.early, x.forget_day]; };
  const addReqs = (m, reqs) => { const sh = m.sb.reqSheet_(m.self, true); reqs.forEach((r, i) => { const row = Object.assign({ id: 'x' + i, emp_id: 'E01', date: D, kind: 'miss', status: 'approved', decided_at: D + 'T19:00:00+08:00' }, r);
    sh.appendRow(m.sb.reqHeads_(sh).map((h) => (row[h] === undefined ? '' : row[h]))); }); };
  /** 數本功能自己讀申請表幾次（missAdjRows_） */
  const spy = (m) => { m.__n = 0; if (m.run('typeof missAdjRows_') !== 'function') return m; m.sb.__cnt = () => { m.__n++; }; m.sb.__mk = m.run('missAdjRows_'); m.run('missAdjRows_ = function (a, b) { __cnt(); return __mk(a, b); };'); return m; };
  /** 每天重算連跑 3 次：[寫列總數, 狀態字, 遲到, 早退, 忘刷天] × 3 */
  const nights = (m, k) => [0, 1, 2].map((i) => { m.setNow('2026-12-' + (12 + i) + 'T05:00:00'); m.sb.recheckPendingApprovalStatuses(); return [m.approved().length].concat((k || got)(m)); });
  const thrice = (x) => [x, x, x];

  // B1：整段單核定後才作廢（上午整段沒到那條的算法辨識不能吃本功能的標記）
  const v = env('14:00-', [], { payroll: true, brk: BRK });
  addReqs(v, [{ miss_type: 'both', start: '13:00', end: '14:00', status: 'voided', voided_at: '2026-12-11T10:00:00+08:00' }, { miss_type: 'out', start: '', end: '17:00' }]);
  addRow(v, '10:00-12:00,13:00-17:00', '遲到180分、下班忘刷卡');
  check('R3-B1a', '作廢單：連續重算 3 次都是遲到 180（不來回跳、不多寫列）', nights(spy(v)), thrice([1, '遲到180分、下班忘刷卡', 180, 0, 1]));

  // B1 兩人：第一人有早退、本功能那次讀不到；第二人上午缺勤、整段單仍有效、主線讀得到
  {
    const m = make({ now: T('2026-12-12T05:00:00'), payroll: true, config: { NO_PUNCH_BREAK_START: '12:00', NO_PUNCH_BREAK_END: '13:00' },
      self: { roster: [ME, Object.assign({}, ME, { emp_id: 'E02' })], events: [[D + 'T08:00:00', 'E01', 'in'], [D + 'T16:00:00', 'E01', 'out'], [D + 'T14:00:00', 'E02', 'in']] } });
    addReqs(m, [{ emp_id: 'E02', miss_type: 'both', start: '13:00', end: '14:00' }, { emp_id: 'E02', miss_type: 'out', start: '', end: '17:00' }]);
    addRow(m, '08:00-12:00,13:00-17:00', '第二段下班忘刷卡'); addRow(m, '10:00-12:00,13:00-17:00', '遲到180分、下班忘刷卡', { emp_id: 'E02' });
    m.sb.__keep = m.run('reqRows_'); m.sb.__who = '';
    if (m.run('typeof missAdjRows_') === 'function') { m.sb.__mk = m.run('missAdjRows_'); m.run('missAdjRows_ = function (a, b) { __who = "本功能"; try { return __mk(a, b); } finally { __who = ""; } };'); }
    m.run('reqRows_ = function (ss) { if (__who === "本功能") throw new Error("讀不到"); return __keep(ss); };');
    m.sb.__rows = (sh) => { const s = m.self.getSheetByName(sh); return s ? m.sb.readSheetAsObjects(s).rows : []; }; m.run('payClockRead = function (s, sh) { return __rows(sh); };');
    check('R3-B1b', '兩人、本功能讀不到：第二人三晚都是遲到 180、第一人早退 60', nights(m, () => { const p = m.sb.payCollect('2026-12', 1, 'MZTMC', []); return [lastOf(m, 'E02')[5], p.E02.late_min, p.E02.early_min, lastOf(m, 'E01')[5], p.E01.early_min]; }),
      thrice([3, '遲到180分、下班忘刷卡', 180, 0, '早退60分', 60]));
  }

  // B2：午休兩側核定併起來後，整張落在休息帶的整段單不能抵早退（真的核定＋每天重算）
  const two = env('-12:00', [], { payroll: true, brk: BRK });
  addReqs(two, [{ miss_type: 'both', start: '12:00', end: '13:00' }, { miss_type: 'in', start: '09:00', end: '' }]);
  const r2 = approve(two, '09:00-12:00,13:00-13:15', { diff_reason: '忘打卡單補' });
  check('R3-B2', '整段單全在休息帶：核定與 3 次重算都是早退 75', [r2.ok, got(two), nights(spy(two)), two.__n], [true, ['早退75分、上班忘刷卡', 0, 75, 1], thrice([1, '早退75分、上班忘刷卡', 0, 75, 1]), 0]);

  // 遲到側：核定 10–12、13–17，只有 13:00 上班卡，整段單 12:00–13:00
  const lt = env('13:00-', [both('12:00', '13:00')], { payroll: true, brk: BRK });
  addRow(lt, '10:00-12:00,13:00-17:00', '該段無打卡');      // 沒有下班卡、也沒有其他單：主管當下核不出這筆，直接從每天重算驗
  check('R3-L1', '遲到側：整段單全在休息帶，3 次重算照主線', [nights(spy(lt)), lt.__n], [thrice([2, '遲到180分、下班忘刷卡', 180, 0, 1]), 0]);

  /* 休息帶四種 × 單段／兩段／三段核定：真的核定一次（[核定結果]）、另一份「該段無打卡」的列每天重算 3 次、本功能讀申請表 0 次。
   * 每個情境回 [核定成功, 核定後 [狀態字,遲到,早退,忘刷天], 重算三晚（三晚相同才收成一個）, 本功能讀幾次] */
  const run = (cards, reqs, per, brk) => {
    const a = spy(env(cards, reqs, { payroll: true, brk })), r = approve(a, per, { diff_reason: '忘打卡單補' });
    const b = spy(env(cards, reqs, { payroll: true, brk })); addRow(b, per, '該段無打卡'); const n = nights(b).map((x) => x.slice(1));
    return [r.ok, r.ok ? got(a) : [], n.every((x) => JSON.stringify(x) === JSON.stringify(n[0])) ? n[0] : n, a.__n + b.__n];
  };
  const A = ['09:00-13:15', '09:00-12:00,13:00-13:15', '09:00-10:30,10:30-12:00,13:00-13:15'];
  const B = ['09:00-17:00', '09:00-12:00,13:00-17:00', '09:00-12:00,13:00-15:00,15:30-17:00'];
  const E = ['10:00-17:00', '10:00-12:00,13:00-17:00', '10:00-12:00,13:00-15:00,15:00-17:00'];
  const sc = {      // 每個情境：[打卡, 申請, [一段, 兩段, 三段核定]]
    'A 整段單全在休息帶': [['09:00-12:00', [both('12:00', '13:00')], A]],
    'B 起頭那張孤卡在休息帶': [['-12:30', [both('12:30', '14:00')], A], ['12:30-', [both('11:00', '12:30')], B]],
    'C 早退側': [['10:00-15:00', [both('15:00', '17:00')], E]],
    'D 遲到側': [['14:00-17:00', [both('10:00', '14:00')], E]],
  };
  const WANT = {      // 主線 003f3b0 同一份資料實跑
    A1: [[true,["早退75分",0,75,0],["早退75分",0,75,0],0]],
    A2: [[true,["第二段上班無打卡、第二段下班無打卡",0,0,1],["第二段上班無打卡、第二段下班無打卡",0,0,1],0]],
    A3: [[true,["第三段上班無打卡、第三段下班無打卡",0,0,1],["第三段上班無打卡、第三段下班無打卡",0,0,1],0]],
    B1: [[true,["早退45分、上班忘刷卡",0,45,1],["早退45分、上班忘刷卡",0,45,1],0],[false,[],["遲到210分、下班忘刷卡",210,0,1],0]],
    B2: [[true,["早退45分、上班忘刷卡",0,45,1],["早退45分、上班忘刷卡",0,45,1],0],[false,[],["遲到210分、下班忘刷卡",210,0,1],0]],
    B3: [[false,[],["第一段上班無打卡、第一段下班無打卡、早退45分、第二段上班忘刷卡",0,45,1],0],[false,[],["第一段上班無打卡、第二段下班無打卡、第三段下班忘刷卡",0,0,1],0]],
    C1: [[true,["早退120分",0,120,0],["早退120分",0,120,0],0]],
    C2: [[true,["早退120分",0,120,0],["早退120分",0,120,0],0]],
    C3: [[true,["第三段上班無打卡、第三段下班無打卡",0,0,1],["第三段上班無打卡、第三段下班無打卡",0,0,1],0]],
    D1: [[true,["遲到240分",240,0,0],["遲到240分",240,0,0],0]],
    D2: [[true,["第一段上班無打卡、第一段下班無打卡、遲到60分",60,0,1],["第一段上班無打卡、第一段下班無打卡、遲到60分",60,0,1],0]],
    D3: [[true,["第一段上班無打卡、第一段下班無打卡、遲到60分",60,0,1],["第一段上班無打卡、第一段下班無打卡、遲到60分",60,0,1],0]],
  };
  Object.keys(sc).forEach((k) => [0, 1, 2].forEach((i) => {
    check('R3-' + k.slice(0, 1) + (i + 1), '有休息帶・' + k.slice(2) + '・' + (i + 1) + ' 段核定：同主線、本功能不讀申請表', sc[k].map(([c, q, per]) => run(c, q, per[i], BRK)), WANT[k.slice(0, 1) + (i + 1)]);
  }));
  // 自我檢查：同一批資料放在沒有休息帶的店，本功能確實會套（上面不是因為資料本來就套不到而相符）
  check('R3-X', '對照：沒有休息帶的店，早退側／遲到側同一份資料會套新規則', [run('10:00-15:00', [both('15:00', '17:00')], E[0]), run('14:00-17:00', [both('10:00', '14:00')], E[0])].map((x) => [x[1], x[3] > 0]),
    [[['第一段下班無打卡', 0, 0, 1], true], [['第一段上班無打卡', 0, 0, 1], true]]);
}
done();
