/* 已核准的「整段沒打」忘打卡單（both）緊接在實際打卡後面／前面：不算早退／遲到、算忘刷 1 天（主管 2026-12-30）。
 * 程式：apps-script/Code.gs markMissAdj_、computeApprovalStatus、handleMgrApprove、recomputeApprovalStatusOf。
 *
 * 規則白話：
 *   ① 只看已核准、both 的忘打卡單；待審、退回、作廢、只補上班／只補下班／補中間休息的單，照改之前。
 *   ② 緊接＝單子開始在下班卡之後 0～15 分（對稱：單子結束在上班卡之前 0～15 分）。16 分以上、或跟打卡重疊，照改之前。
 *   ③ 只在原本會記早退（遲到）時才動：比到單子補的時間；單子沒補滿的分鐘照記；多標一張「第N段下班（上班）無打卡」＝薪資算忘刷，同一天只算 1 天。
 * 手算對照（改之前 → 改之後）：
 *   A1 卡 10:53–16:32、17:22–18:45，單 18:45–20:00，核定 11:00–16:30、17:30–20:00：早退75分 → 第二段下班無打卡
 *   A2 卡 17:22–19:00，單 19:00–20:00，核定 17:30–20:00（只有一段）：早退60分 → 第一段下班無打卡
 *   A3 卡 12:00–20:00，單 10:00–12:00，核定 10:00–20:00：遲到120分 → 第一段上班無打卡
 *   A4 單只補到 19:30（A1 其他不變）：早退75分 → 早退30分、第二段下班無打卡
 *   A5 單 19:00–20:00，離下班卡 18:45 剛好 15 分：早退75分 → 第二段下班無打卡；19:01 起（16 分）＝不變
 *   A6 卡 10:00–14:00、17:00–20:00，單 14:00–17:00 補中間，核定 10:00–20:00：早退360分 → 不早退，標第一段下班無打卡（多出的那段照列）
 *   A7 跨夜 22:00–23:30 的卡，單 23:30–02:00，核定 22:00–02:00：早退150分 → 第一段下班無打卡
 * 名字、工號一律假的。 */
'use strict';
const { make, T, check, done } = require('./helpers/gs-sandbox');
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
const approve = (m, periods, extra) => m.sb.handleMgrApprove(Object.assign({ mgr_key: 'AK', acting_name: '主管乙（DZY002）', sched_day: 'W', sched_spans: P(periods), date: D, emp_id: 'E01', periods: P(periods) }, extra));
/** 薪資端真的 payCollect：忘刷天數、早退、遲到 */
function pay(m) {
  m.sb.__rows = (sh) => { const s = m.self.getSheetByName(sh); return s ? m.sb.readSheetAsObjects(s).rows : []; };
  m.run('payClockRead = function (s, sh) { return __rows(sh); };');
  const c = m.sb.payCollect('2026-12', 1, 'MZTMC', []).E01;
  return { forget_day: c.forget_day, early: c.early_min, late: c.late_min };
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
check('A7', '跨夜', [status('22:00-23:30', [], '22:00-02:00'), status('22:00-23:30', [both('23:30', '02:00')], '22:00-02:00')], ['早退150分', '第一段下班無打卡']);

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
  check('F2', '薪資 payCollect：忘刷 1 天、早退 0、遲到 0', pay(m), { forget_day: 1, early: 0, late: 0 });
  m.setNow('2026-12-12T05:00:00');
  check('F3', '每天重算：同一個結果，不多寫列', [m.sb.recheckPendingApprovalStatuses().fixed, m.approved().length], [0, 1]);
  const keep = m.run('reqRows_');
  m.run('reqRows_ = function () { throw new Error("讀不到"); };');
  check('F4', '每天重算讀不到申請表：這筆不動（不會改回早退）', [m.sb.recheckPendingApprovalStatuses().fixed, m.approved().length], [0, 1]);
  m.sb.__keep = keep; m.run('reqRows_ = __keep;');
  const rq = m.self.sh.requests.values; rq[1][rq[0].indexOf('status')] = 'voided';
  check('F5', '單子事後作廢 → 每天重算改回早退75分', [m.sb.recheckPendingApprovalStatuses().fixed, m.approved()[1][5]], [1, EARLY]);
}
{
  const m = env('12:00-18:00', [both('10:00', '12:00')], { payroll: true });
  const r = approve(m, '10:00-18:00');
  check('F6', '對稱：核定寫「第一段上班無打卡」、忘刷 1 天、遲到 0', [r.ok, m.approved()[0] && m.approved()[0][5], pay(m)], [true, '第一段上班無打卡', { forget_day: 1, early: 0, late: 0 }]);
}
{
  const m = env('10:53-16:32,-18:45', [both('18:45', '20:00'), { kind: 'miss', miss_type: 'in', start: '17:22', end: '', status: 'approved' }], { payroll: true });
  const r = approve(m, PER, { diff_reason: '忘打卡單補' });
  check('F7', '同一天又漏一張上班卡：忘刷還是 1 天（不重複算成 2）', [r.ok, m.approved()[0] && m.approved()[0][5], pay(m)], [true, '第二段下班無打卡、第二段上班忘刷卡', { forget_day: 1, early: 0, late: 0 }]);
}
done();
