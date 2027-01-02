// 「休息回來時上班按錯成下班」兩個 Apps Script 檔新舊交錯（2027-01-02）：GS_ROOT 決定版本，由 tests/miss-break-wrong-key.test.js N 節呼叫。輸出 JSON。只用假資料。
'use strict';
const { make, T } = require('./gs-sandbox');
const D = '2027-01-01', P = (...a) => a.map((x) => ({ start: x.slice(0, 5), end: x.slice(6) }));
const out = ['17:59:53', '18:01:10'].map((w) => {
  const m = make({ now: T('2027-01-02T23:00:00'), self: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' }], events: [['10:00:34', 'in'], [w, 'out'], ['22:02:09', 'out']].map(([t, k]) => [D + 'T' + t, 'E01', k, 'ok']) } });
  const sub = (b) => { m.advance(1000); const r = m.sb.handleReqSubmit_(Object.assign({ id_token: 'TOK_U1', date: D, reason: '按錯' }, b)); return r.ok ? 'ok' : r.error; };
  const s = sub({ kind: 'miss', miss_type: 'break', end: '14:30', start: '18:00' }); sub({ kind: 'ot', start: '14:00', end: '14:30' });
  const v = m.self.sh.requests.values; v.slice(1).forEach((r) => { r[v[0].indexOf('status')] = 'approved'; }); m.advance(700000);
  const core = P('10:00-14:30', '18:00-22:00'), r = m.sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '店長甲', date: D, emp_id: 'E01', periods: core, sched_spans: P('09:00-13:00', '18:00-22:00'), sched_day: 'W', diff_reason: '測試' });
  m.setNow('2027-01-03T05:00:00'); m.sb.recheckPendingApprovalStatuses();
  const a = m.approved(); return { sub: s, ok: !!r.ok, msg: r.message || '', st: a.length ? a[a.length - 1][5] : '', rows: a.length };
});
process.stdout.write(JSON.stringify(out));
