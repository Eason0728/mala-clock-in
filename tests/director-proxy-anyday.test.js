/**
 * 總監層級代開不受 4 天限制（2026-12-01 Eason「都照推薦」Q1–Q6）：
 *   營運系統在登入者是這家店的總監層級時，代開（mgr_req_proxy）才加 director_ok:true；打卡端看到它就不回 not_old。
 *   只放行今天和以前的日子；90 天上限、鎖月、重複單、門市共用鑰匙照舊擋；代開人自己照舊不能審（self_proxy）。
 *   沒帶 director_ok（店長等）＝跟以前完全一樣。全部虛構同仁；金鑰都是測試沙盒的假值。
 */
'use strict';
const { make, T, check, done } = require('./helpers/gs-sandbox');

const ROSTER = [{ emp_id: 'E01', name: '代號甲', key: 'K1', active: 'true', line_user_id: 'U1' },
                { emp_id: 'E02', name: '代號乙', key: 'K2', active: 'true', line_user_id: 'U2' }];
const NOW = '2026-12-01T10:00:00';
function world(runs) {
  const m = make({ now: T(NOW), payroll: true, self: { roster: ROSTER, events: [['2026-11-29T10:00:00', 'E01', 'in'], ['2026-11-29T20:00:00', 'E01', 'out']] } });
  const ss = m.sb.getSS();
  const head = m.run('PAY_SHEETS.run'), rs = ss.insertSheet(m.run('PAY_SHEET_NAME.run'));
  rs.appendRow(head.slice());
  (runs || []).forEach((r) => { const o = { ym: r[0], store: r[1], status: r[2], emp_id: 'E01', name: '代號甲', net: 40000 }; rs.appendRow(head.map((k) => (o[k] === undefined ? '' : o[k]))); });
  m.post = (body) => { m.run('if (typeof PAY_READ_CACHE !== "undefined") { PAY_READ_CACHE = {}; }'); m.advance(1000); return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(body) } }).text); };
  m.reqCount = () => m.sb.reqRows_(ss).length;
  m.last = () => { const rows = m.sb.reqRows_(ss); return rows[rows.length - 1] || {}; };
  return m;
}
const RUNS = [['2026-10', 'SSLGF', 'final'], ['2026-11', 'SSLGF', 'draft']];
const DIR = '王總監（S9）';
const PX = (o) => Object.assign({ action: 'mgr_req_proxy', mgr_key: 'AK', acting_name: DIR, emp_id: 'E02', kind: 'leave', leave_type: '事假', hours: 8, reason: '月底結薪聯絡不上' }, o);
const res = (r) => (r.ok ? 'ok' : r.error);

console.log('\n════ 一、沒帶 director_ok（店長等）：跟以前一樣 ════');
{
  const m = world(RUNS);
  check('dpa-01', '4 天內（11/29）→ not_old', res(m.post(PX({ date: '2026-11-29', acting_name: '林店長（S1）' }))), 'not_old');
  check('dpa-02', 'director_ok:false → not_old', res(m.post(PX({ date: '2026-11-29', director_ok: false }))), 'not_old');
  check('dpa-03', "字串 'true' 不算 → not_old", res(m.post(PX({ date: '2026-11-29', director_ok: 'true' }))), 'not_old');
  check('dpa-04', '超過 4 天（11/26）照舊可以代開', res(m.post(PX({ date: '2026-11-26', acting_name: '林店長（S1）' }))), 'ok');
}

console.log('\n════ 二、總監層級（director_ok:true）════');
{
  const m = world(RUNS), n0 = m.reqCount();
  const r = m.post(PX({ date: '2026-11-29', director_ok: true }));
  check('dpa-10', '4 天內（11/29）→ 開得出，單上記代開人、狀態待審', [res(r), m.reqCount(), String(m.last().proxy_by), String(m.last().status)], ['ok', n0 + 1, DIR, 'pending']);
  check('dpa-11', '今天（12/1）→ 開得出', res(m.post(PX({ date: '2026-12-01', emp_id: 'E01', director_ok: true }))), 'ok');
  check('dpa-12', '明天（12/2，未來）→ 照舊 not_old', res(m.post(PX({ date: '2026-12-02', emp_id: 'E01', director_ok: true }))), 'not_old');
  check('dpa-13', '超過 90 天（2026-08-01）→ too_old', res(m.post(PX({ date: '2026-08-01', director_ok: true }))), 'too_old');
  check('dpa-14', '同人同日同類已有待審 → duplicate', res(m.post(PX({ date: '2026-11-29', director_ok: true }))), 'duplicate');
  check('dpa-15', '門市共用鑰匙（不能代轉個人）帶 director_ok → 照舊 acting_only', res(m.post(PX({ date: '2026-11-29', mgr_key: 'MK', acting_name: undefined, director_ok: true }))), 'acting_only');
  const ot = m.post(PX({ date: '2026-11-29', emp_id: 'E01', kind: 'ot', start: '18:00', end: '20:00', leave_type: undefined, hours: undefined, director_ok: true }));
  check('dpa-16', '加班單（有打卡佐證）4 天內 → 開得出', res(ot), 'ok');
}

console.log('\n════ 三、鎖月照擋 ════');
{
  const m = world(RUNS), n0 = m.reqCount();
  const r = m.post(PX({ date: '2026-10-21', director_ok: true }));
  check('dpa-20', '2026-10 已鎖月 → pay_locked、申請表沒多一筆', [res(r), m.reqCount()], ['pay_locked', n0]);
}

console.log('\n════ 四、總監代開的單：代開人自己不能審 ════');
{
  const m = world(RUNS);
  const r = m.post(PX({ date: '2026-11-29', director_ok: true }));
  const id = String(r.request && r.request.id);
  check('dpa-30', '代開人本人＋director_ok 核准 → self_proxy', res(m.post({ action: 'mgr_req_decide', mgr_key: 'AK', acting_name: DIR, id: id, decision: 'approve', director_ok: true })), 'self_proxy');
  check('dpa-31', '沒有 director_ok 的主管核准 → director_review', res(m.post({ action: 'mgr_req_decide', mgr_key: 'AK', acting_name: '林店長（S1）', id: id, decision: 'approve' })), 'director_review');
  check('dpa-32', '別的總監層級（管理員）核准 → ok', res(m.post({ action: 'mgr_req_decide', mgr_key: 'AK', acting_name: '系統管理員（A1）', id: id, decision: 'approve', director_ok: true })), 'ok');
}
done();
