/* 同一段核定時段裡兩段打卡、中間短空檔（2026-12-23 全系統驗證考勤 B1；主管 12/23「照推薦處理」：打卡端跟營運系統預填一致，短空檔併起來再比）
 * 以及夜間重算跟核定時用同一套（同日打卡 F4）。程式：apps-script/Code.gs shortGapChain_、computeApprovalStatus、lateLeadRecheck_／lateLeadSearchAt_。
 *
 * 規則白話（B1）：跟一段核定時段有重疊的完整打卡段照時間排，前一段下班卡到下一段上班卡的空檔 15 分鐘以內（含 15 分）就接成同一串；
 *   重疊最多那段所在的那一串：遲到＝最早上班卡比核定開始晚的分鐘、早退＝最晚下班卡比核定結束早的分鐘；中間空檔不記遲到（規則甲已取消）；
 *   這串每段都算用掉（不標「有多出的打卡段」）。空檔超過 15 分、或空檔碰到規定不打卡的休息帶 → 照改之前（重疊最多那段比、其他段標「有多出的打卡段」）。
 *   遲到、早退分鐘只會變少或不變，不會變多（最早的上班卡不晚於原本那段、最晚的下班卡不早於原本那段）。
 *
 * 手算對照（日期 2026-11-20，計時同仁，核定 09:00–17:00，沒有休息帶；改之前 → 改之後）：
 *   S1 08:45–09:02、09:14–17:00（空檔 12）：遲到14分、有多出的打卡段 → 正常
 *   S2 09:00–16:45、16:56–17:10（空檔 11）：早退15分、有多出的打卡段 → 正常
 *   S3 09:00–12:00、12:10–17:00（空檔 10）：遲到190分、有多出的打卡段 → 正常
 *   S4 09:00–15:00、15:10–17:00（空檔 10）：早退120分、有多出的打卡段 → 正常
 *   S5 09:00–12:00、12:15–17:00（空檔剛好 15）：遲到195分、有多出的打卡段 → 正常
 *   S6 09:00–12:00、12:16–17:00（空檔 16）：遲到196分、有多出的打卡段 → 不變
 *   S7 09:00–12:00、12:20–17:00（空檔 20，驗收員 E）：遲到200分、有多出的打卡段 → 不變
 *   S8 09:20–12:00、12:05–16:50（空檔 5，晚到又早走）：遲到185分、早退10分、有多出的打卡段 → 遲到20分、早退10分
 *   S9 三段 09:00–11:00、11:10–13:00、13:05–16:40（空檔 10、5）：遲到245分、早退20分、有多出的打卡段 → 早退20分
 *   S10 兩段核定 09:00–12:00、12:15–17:00＋打卡 09:00–12:00、12:10–17:00：兩段各自配到自己的打卡，改之前改之後都正常（不會變「少刷卡」）
 *   L1 上午整段沒到改算遲到那種日子（lateLeadOf_）的其餘段：照改之前（營運系統卡片 core-calc.js clockRestLate 照抄舊比法，先改會讓卡片遲到≠打卡端遲到）
 *   S11 央廚休息帶 12–13、核定 08:00–17:00 一段、打卡 08:00–12:05、12:55–17:00（空檔落在休息帶）：照改之前（兩段一樣長取前一段＝早退295分、有多出的打卡段）
 * 薪資：遲到不計薪照「遲到N分」扣——S3 計時時薪 200：改之前扣 190×200÷60＝633 元，改之後 0 元（人 09:00 到、17:00 走，只出去 10 分鐘）。
 *
 * F4（夜間重算跟核定時同一套）：央廚 12–13、核定 08–12／13–16、14:52 才到、已核准下班忘打卡單 16:00、16:30 核定遲到填 412（套新規則＝「下班忘刷卡、遲到412分(認定)」）；
 *   核定後才入帳一張 15:30 的下班卡（打卡時間早於核定）→ 隔兩天 05:00 重算。改之前：多出「第一段上班無打卡、第一段下班無打卡」；改之後：「早退30分、遲到412分(認定)」。
 * 名字、工號一律假的。 */
'use strict';
const { make, T, check, done } = require('./helpers/gs-sandbox');
const { flow } = require('./helpers/late-lead-flow');
const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE' };
const D = '2026-11-20';
const P = (s) => s.split(',').map((x) => ({ start: x.split('-')[0], end: x.split('-')[1] }));
function env(evs, opt) {
  opt = opt || {};
  return make({ now: T('2026-11-21T21:00:00'), props: { REQ_STRICT_FROM: '2026-11-01' }, b1Off: !!opt.off,
    config: opt.brk ? { NO_PUNCH_BREAK_START: opt.brk[0], NO_PUNCH_BREAK_END: opt.brk[1] } : {},
    self: { roster: [ME], events: evs.map((e) => [D + 'T' + e[0] + ':00', 'E01', e[1]]) } });
}
/** 營運系統個人帳號代轉、班表 09–17（同驗收員 verify-cxatt/b1.js） */
function approve(evs, periods, opt) {
  const m = env(evs, opt);
  const r = m.sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '主管乙（DZY002）', sched_day: 'W', sched_spans: [{ start: '09:00', end: '17:00' }], date: D, emp_id: 'E01', periods: P(periods) });
  return { ok: !!r.ok, status: r.status_text || r.error, hours: r.approved_hours, row: (m.approved()[0] || []).slice(3, 6) };
}
/** 直接叫 computeApprovalStatus（被擋的日子也看得到狀態） */
function cas(evs, periods, opt) {
  const m = env(evs, opt), sb = m.sb;
  const pms = P(periods).map((p) => ({ startMs: sb.hmToMs(D, p.start), endMs: sb.hmToMs(D, p.end) }));
  const ev = sb.readSheetAsObjects(m.self.getSheetByName('events')).rows.map((e) => { e.ts = sb.normCellTs(e.ts); return e; });
  const segs = sb.dayPunchSegments(ev, 'E01', D).segments.map((s) => ({ inMs: s.in ? sb.hmToMs(D, s.in) : null, outMs: s.out ? sb.hmToMs(D, s.out) : null }));
  return sb.computeApprovalStatus(pms, segs, false, false, sb.noPunchBreakWindow(D), false, false);
}
const two = (a, b, c, d) => [[a, 'in'], [b, 'out'], [c, 'in'], [d, 'out']];
const CASES = [
  ['S1', two('08:45', '09:02', '09:14', '17:00'), '09:00-17:00', '遲到14分、有多出的打卡段', '正常'],
  ['S2', two('09:00', '16:45', '16:56', '17:10'), '09:00-17:00', '早退15分、有多出的打卡段', '正常'],
  ['S3', two('09:00', '12:00', '12:10', '17:00'), '09:00-17:00', '遲到190分、有多出的打卡段', '正常'],
  ['S4', two('09:00', '15:00', '15:10', '17:00'), '09:00-17:00', '早退120分、有多出的打卡段', '正常'],
  ['S5', two('09:00', '12:00', '12:15', '17:00'), '09:00-17:00', '遲到195分、有多出的打卡段', '正常'],
  ['S6', two('09:00', '12:00', '12:16', '17:00'), '09:00-17:00', '遲到196分、有多出的打卡段', '遲到196分、有多出的打卡段'],
  ['S7', two('09:00', '12:00', '12:20', '17:00'), '09:00-17:00', '遲到200分、有多出的打卡段', '遲到200分、有多出的打卡段'],
  ['S8', two('09:20', '12:00', '12:05', '16:50'), '09:00-17:00', '遲到185分、早退10分、有多出的打卡段', '遲到20分、早退10分'],
  ['S9', [['09:00', 'in'], ['11:00', 'out'], ['11:10', 'in'], ['13:00', 'out'], ['13:05', 'in'], ['16:40', 'out']], '09:00-17:00', '遲到245分、早退20分、有多出的打卡段', '早退20分'],
  ['S10', two('09:00', '12:00', '12:10', '17:00'), '09:00-12:00,12:15-17:00', '正常', '正常'],
];
CASES.forEach(([id, evs, per, before, after]) => {
  check(id + 'a', id + ' 改之前（B1 關）的核定狀態＝手算', cas(evs, per, { off: true }), before);
  check(id + 'b', id + ' 改之後的核定狀態＝手算', cas(evs, per), after);
});
// S11：空檔落在規定不打卡的休息帶 → 照改之前
{
  const evs = two('08:00', '12:05', '12:55', '17:00'), o = { brk: ['12:00', '13:00'] };
  check('S11', 'S11 央廚休息帶 12–13、核定 08–17 一段、打卡 08:00–12:05、12:55–17:00：空檔碰到休息帶＝照改之前', [cas(evs, '08:00-17:00', o), cas(evs, '08:00-17:00', Object.assign({ off: true }, o))], ['早退295分、有多出的打卡段', '早退295分、有多出的打卡段']);
}
// L1：上午整段沒到改算遲到（央廚 12–13、核定 08–12／13–17、下午 13:00–13:03、13:12–17:00）——其餘段照改之前，卡片遲到＝打卡端遲到（營運系統 clockRestLate 照抄舊比法）
{
  const FE = require('./fixtures/storeops-core-calc.js');
  const brk = { start: '12:00', end: '13:00' }, d = '2026-12-10';
  const card = FE.corePeriods({ segs: [{ in: '13:00', out: '13:03', cross: false }, { in: '13:12', out: '17:00', cross: false }], plan: { work: true, segs: [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '17:00' }], date: d }, reqs: [], brk });
  const r = flow({ date: d, brk, periods: card.periods, reqs: [], late_min: '', before: [['13:00', 'in'], ['13:03', 'out'], ['13:12', 'in'], ['17:00', 'out']], after: [], approveAt: d + 'T18:00:00', recheckAt: '2026-12-12T05:00:00', cut: 'after' });
  check('L1', 'L1 上午整段沒到那種日子的其餘段照改之前：卡片遲到 252＝打卡端「遲到252分」（營運系統跟著改之前不接成一串）', [card.late, r.trig, r.ap.st], [252, true, '遲到252分、有多出的打卡段']);
}
// 驗收員重現（verify-cxatt/b1.js）：主管照預填核定 09–17 送出——A、B、F、G 不再記遲到／早退；E（空檔 20）照舊；D（空檔 40）照舊擋
{
  const r = {
    A: approve(two('08:45', '09:02', '09:14', '17:00'), '09:00-17:00'), B: approve(two('09:00', '16:45', '16:56', '17:10'), '09:00-17:00'),
    F: approve(two('09:00', '12:00', '12:10', '17:00'), '09:00-17:00'), G: approve(two('09:00', '15:00', '15:10', '17:00'), '09:00-17:00'),
    E: approve(two('09:00', '12:00', '12:20', '17:00'), '09:00-17:00'), D: approve(two('09:00', '12:00', '12:40', '17:00'), '09:00-17:00'),
  };
  check('V1', '驗收員 A、B、F、G：核定通過、8 小時、狀態「正常」、寫入的列也是「正常」',
    ['A', 'B', 'F', 'G'].map((k) => [r[k].ok, r[k].hours, r[k].status, r[k].row[2]]), ['A', 'B', 'F', 'G'].map(() => [true, 8, '正常', '正常']));
  check('V2', '驗收員 E（空檔 20 分，預填會拆段）照舊：遲到200分、有多出的打卡段', [r.E.ok, r.E.status], [true, '遲到200分、有多出的打卡段']);
  check('V3', '驗收員 D（空檔 40 分）照舊擋 need_request（核定比打卡多 40 分鐘）', [r.D.ok, r.D.status], [false, 'need_request']);
}
// 夜間重算用同一套（recomputeApprovalStatusOf → computeApprovalStatus）：原狀態「下班忘刷卡」的列、現在的卡是 S1 那組 → 重算＝正常（不是遲到14分）
{
  const m = env(two('08:45', '09:02', '09:14', '17:00'));
  const sb = m.sb, ev = sb.readSheetAsObjects(m.self.getSheetByName('events')).rows.map((e) => { e.ts = sb.normCellTs(e.ts); return e; });
  const rec = { date: D, emp_id: 'E01', name: '測試一', periods: '09:00-17:00', approved_hours: 8, status_text: '下班忘刷卡', manager_name: '值班主管', entered_at: '2026-11-20T16:59:00+08:00' };
  const r = sb.recomputeApprovalStatusOf(m.self, ev, m.roster(), D, 'E01', rec);
  const mo = env(two('08:45', '09:02', '09:14', '17:00'), { off: true });
  const ro = mo.sb.recomputeApprovalStatusOf(mo.self, ev, mo.roster(), D, 'E01', rec);
  check('R1', '原狀態「下班忘刷卡」、現在的卡 08:45–09:02、09:14–17:00 → 夜間重算＝正常（改之前＝遲到14分、有多出的打卡段）', [r.newStatusText, ro.newStatusText], ['正常', '遲到14分、有多出的打卡段']);
}
// F4：夜間重算跟核定時同一套（驗證線 clock 的最小重現 tests/fv1223/f4-night-recheck-repro.js 同一組）
{
  const sc = { cls: 'manual', date: '2026-11-25', brk: { start: '12:00', end: '13:00' }, periods: [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '16:00' }],
    reqs: [{ kind: 'miss', miss_type: 'out', start: '', end: '16:00' }], late_min: '412', before: [['14:52', 'in']], approveAt: '2026-11-25T16:30:00', after: [['15:30', 'out']], recheckAt: '2026-11-27T05:00:00', cut: 'after' };
  const r = flow(sc);
  check('F4a', 'F4 核定當下套新規則、寫「下班忘刷卡、遲到412分(認定)」', [r.ap.ok, r.trig, r.ap.st], [true, true, '下班忘刷卡、遲到412分(認定)']);
  check('F4b', 'F4 事後補進 15:30 下班卡（時間早於核定）→ 夜間重算維持新規則：早退30分、遲到412分(認定)（不多出「第一段…無打卡」）；第二晚不變',
    [r.st, r.st2, r.nightNew], ['早退30分、遲到412分(認定)', '早退30分、遲到412分(認定)', '早退30分、遲到412分(認定)']);
  // 對照：同一組但 15:30 那張在核定前就有（核定時就看得到）→ 核定時照主線（新規則判不過），夜裡也照主線
  const sc2 = Object.assign({}, sc, { before: [['14:52', 'in'], ['15:30', 'out']], after: [] });
  const r2 = flow(sc2);
  check('F4c', 'F4 對照：15:30 下班卡核定前就有 → 核定照主線（trig=false）而且送不出（need_request）——所以事後補卡的列不能拿「現在重新核定」當答案', [r2.trig, r2.ap.ok, r2.ap.error], [false, false, 'need_request']);
}
done();
