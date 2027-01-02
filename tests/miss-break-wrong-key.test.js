/* 休息回來時「上班」按錯成「下班」，中間休息忘打卡單要送得出去（2027-01-02）。真函式跑（gs-sandbox），名字、工號一律假的。
 * 現場：10:00 上班、14:30 下班忘了打、18:00 回來按錯成「下班」（17:59:53）、22:02 下班。
 * 改之前：休息 14:30–18:00 被擋 bad_time、下班 14:30 被擋 not_missing，14:30 沒有地方補。
 * 改之後：一張休息單（end 14:30、start 18:00）＝補 14:30 下班＋18:00 上班；按錯那張不配對（打卡紀錄不動）。條件見 Requests.gs reqWrongKeyHits_。
 * 手算（核定 10:00–14:30＋18:00–22:00＝8.5 小時，班表 09:00–13:00／18:00–22:00，加班單 14:00–14:30＝0.5）：
 *   H1 按錯 17:59：過、8.5、「第二段上班忘刷卡」、不用選原因（改之前那張卡差 209 分）
 *   H2 按錯 18:01（比第二段晚 1 分）：同上，不可以寫「早退239分」（早退會扣薪）
 *   H3 沒有加班單：擋 ot_hours 0.5
 *   H4 核定 10:00–13:45（單上 14:30 下班，差 45 分）：照舊要原因
 *   H5 只送「上班 18:00」、沒送休息：照改之前（過，但 17:59 那張卡差 209 分要選原因）
 *   H6 核定 10:00–22:00（休息沒扣掉）：擋，核定比打卡多 210 分 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { make, T, check, done, ROOT } = require('./helpers/gs-sandbox');
const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const D = '2027-01-01', D1 = '2027-01-02', NOW = '2027-01-02T23:00:00';
const P = (...a) => a.map((x) => { const y = x.split('-'); return { start: y[0], end: y[1] }; });
const CORE = P('10:00-14:30', '18:00-22:00'), SCHED = P('09:00-13:00', '18:00-22:00');
const cards = (...a) => a.map((x) => { const [hm, type, st, d] = x.split(' '); return [(d || D) + 'T' + (hm.length === 5 ? hm + ':00' : hm), 'E01', type, st && st !== '-' ? st : 'ok']; });
const WRONG = (w) => cards('10:00:34 in', (w || '17:59:53') + ' out', '22:02:09 out');
const world = (ev, o) => make(Object.assign({ now: T(NOW), self: { roster: [ME], events: ev } }, o));
const sub = (m, b) => { m.advance(1000); return m.sb.handleReqSubmit_(Object.assign({ id_token: 'TOK_U1', kind: 'miss', date: D, reason: '按錯上下班' }, b)); };
const brk = (m, a, b, d) => sub(m, { miss_type: 'break', end: a || '14:30', start: b || '18:00', date: d || D });
const inn = (m, t) => sub(m, { miss_type: 'in', start: t || '18:00' });
const ot = (m) => sub(m, { kind: 'ot', start: '14:00', end: '14:30' });
const res = (r) => (r.ok ? 'ok' : r.error);
const setSt = (m, id, st) => { const v = m.self.sh.requests.values, h = v[0], i = h.indexOf('id'), s = h.indexOf('status'); v.slice(1).forEach((r) => { if (!id || r[i] === id) r[s] = st; }); m.advance(700000); };
const decide = (m, id, d) => { m.advance(1000); return res(m.sb.handleMgrReqDecide_({ mgr_key: 'AK', acting_name: '店長甲', id, decision: d, reason: '測試' })); };
const voidIt = (m, id) => { m.advance(1000); return res(m.sb.handleMgrReqVoid_({ mgr_key: 'AK', acting_name: '店長甲', id, reason: '測試' })); };
const info = (m, d) => { m.advance(1000); const x = m.sb.handleReqInfo_({ id_token: 'TOK_U1', date: d || D }).day; return { opts: x.missing.options.join(), spans: x.missing.spans.map((s) => s.in + '–' + (s.out || '？') + (s.out_next ? '(+1)' : '')).join('、'), punches: x.punches.map((p) => p.hm + ' ' + p.type).join('、') }; };
const appr = (m, periods, o) => { m.advance(1000); return m.sb.handleMgrApprove(Object.assign({ mgr_key: 'AK', acting_name: '店長甲', date: D, emp_id: 'E01', periods: periods || CORE, sched_spans: SCHED, sched_day: 'W' }, o)); };
const verdict = (r) => (r.ok ? 'ok ' + r.approved_hours + ' ' + r.status_text : r.error + ' ' + (r.probs || r.cards || []).map((p) => p.rule || p.side + p.card + '/' + p.core + '/' + p.min).join());
const ready = (w, o) => { const m = world(WRONG(w)); brk(m); if (!o || o.ot !== false) ot(m); setSt(m, null, 'approved'); return m; };

console.log('\n════ A 送單：這種日子收，當天狀態正確 ════');
{
  const m = world(WRONG());
  check('A01', '送之前：還缺上班卡，也可以選中間休息', info(m), { opts: 'in,break', spans: '10:00–17:59', punches: '10:00 in、17:59 out、22:02 out' });
  const r = brk(m);
  check('A02', '休息 14:30–18:00 收', [res(r), r.request && r.request.miss_type, r.request && r.request.end, r.request && r.request.start], ['ok', 'break', '14:30', '18:00']);
  check('A03', '送之後（審核中）：變成兩段完整的班、不再缺卡；打卡紀錄原樣都在', info(m), { opts: 'break,both', spans: '10:00–14:30、18:00–22:02', punches: '10:00 in、17:59 out、22:02 out' });
  check('A04', '同一張再送 → 重複', res(brk(m)), 'duplicate');
  check('A05', '時間重疊的另一張休息 → 重複', res(brk(m, '14:00', '18:00')), 'duplicate');
  check('A06', '之後再送「上班 18:00」→ 這張卡已經有單在補', res(inn(m)), 'duplicate');
  check('A07', '下班 14:30 → 照舊 not_missing', res(sub(m, { miss_type: 'out', end: '14:30' })), 'not_missing');
  setSt(m, null, 'approved');
  check('A08', '核准後：狀態一樣、再送休息或上班都是重複', [info(m).spans, res(brk(m)), res(inn(m))], ['10:00–14:30、18:00–22:02', 'duplicate', 'duplicate']);
  check('A09', '打卡表三張卡一字不動', m.events().map((e) => e.ts.slice(11, 19) + e.type), ['10:00:34in', '17:59:53out', '22:02:09out']);
}
{
  const m = world(WRONG()), r = m.sb.handleReqSubmit_({ id_token: 'TOK_U1', kind: 'miss', date: D, miss_type: 'break', end: '14:30', start: '18:00', reason: '' });
  check('A10', '沒選原因 → need_reason', res(r), 'need_reason');
  const old = make({ now: T('2027-01-10T10:00:00'), self: { roster: [Object.assign({}, ME, { line_user_id: '' })], events: WRONG() } });
  const px = (b) => { old.advance(1000); return res(old.sb.handleMgrReqProxy_(Object.assign({ mgr_key: 'AK', acting_name: '店長甲', emp_id: 'E01', kind: 'miss', date: D, miss_type: 'break', end: '14:30', start: '18:00', reason: '按錯上下班' }, b))); };
  check('A11', '店長代開走同一套：18:00 收、20:00 擋', [px({ start: '20:00' }), px()], ['bad_time', 'ok']);
}

console.log('\n════ B 先送「上班 18:00」，再送休息 ════');
for (const st of ['pending', 'approved']) {
  const m = world(WRONG());
  check('B01-' + st, '上班 18:00 收', res(inn(m)), 'ok');
  setSt(m, null, st);
  check('B02-' + st, '回來時間跟已送的上班卡不一樣（18:05）→ 請填一樣的', (() => { const r = brk(m, '14:30', '18:05'); return [res(r), /請填一樣的 18:00/.test(r.message)]; })(), ['bad_time', true]);
  check('B03-' + st, '休息 14:30–18:00 收；兩段完整、沒有多一段', [res(brk(m)), info(m).opts, info(m).spans], ['ok', 'break,both', '10:00–14:30、18:00–22:02']);
  check('B04-' + st, '再送一次 → 重複', [res(brk(m)), res(inn(m))], ['duplicate', 'duplicate']);
  ot(m); setSt(m, null, 'approved');
  check('B05-' + st, '兩張都核准 → 核得過、時數沒有重複算', verdict(appr(m)), 'ok 8.5 第二段上班忘刷卡');
}
{
  const m = world(WRONG()); inn(m); const r = brk(m);
  const seg = (rows) => m.sb.reqSegsWithMiss_([{ inMs: T(D + 'T10:00:00'), outMs: T(D + 'T17:59:00') }, { inMs: null, outMs: T(D + 'T22:02:00'), wk_ok: true }], rows, D).map((x) => [x.inMs, x.outMs].map((t) => (t == null ? '？' : m.sb.reqOtPunchHm_(t))).join('–')).join('、');
  const a = { kind: 'miss', miss_type: 'in', start: '18:00', end: '', status: 'approved' }, b = { kind: 'miss', miss_type: 'break', start: '18:00', end: '14:30', status: 'approved' };
  check('B06', '核定用的打卡段：單子的先後順序不影響', [seg([b]), seg([a, b]), seg([b, a]), seg([a])], ['10:00–14:30、18:00–22:02', '10:00–14:30、18:00–22:02', '10:00–14:30、18:00–22:02', '10:00–17:59、18:00–22:02']);
  check('B07', '取消上班那張，休息那張自己就補得齊', (() => { m.advance(1000); const id = m.sb.reqRows_(m.self)[0].id; const c = m.sb.handleReqCancel_({ id_token: 'TOK_U1', id }); return [res(c), info(m).spans]; })(), ['ok', '10:00–14:30、18:00–22:02']);
  check('B08', '（對照）休息單收下的編號存在', !!r.request.id, true);
}

console.log('\n════ C 休息單取消／退回／作廢 → 恢復原狀 ════');
for (const how of ['取消', '退回', '作廢']) {
  const m = world(WRONG()), b0 = info(m), id = brk(m).request.id;
  const r = how === '取消' ? (m.advance(1000), res(m.sb.handleReqCancel_({ id_token: 'TOK_U1', id }))) : how === '退回' ? decide(m, id, 'reject') : [decide(m, id, 'approve'), voidIt(m, id)].join();
  check('C01-' + how, how + '成功、當天狀態跟沒送過一樣', [r, info(m)], [how === '作廢' ? 'ok,ok' : 'ok', b0]);
  check('C02-' + how, '核定照舊缺 1 張卡（也還沒開加班單）；可以再送一次', [verdict(appr(m)), res(brk(m))], ['need_request ot_hours,miss', 'ok']);
}

console.log('\n════ D 核定（H1–H6 手算） ════');
check('D01', 'H1 按錯 17:59，不用選原因', verdict(appr(ready())), 'ok 8.5 第二段上班忘刷卡');
for (const w of ['18:00:20', '18:01:10', '18:05:00', '18:15:59']) check('D02-' + w, 'H2 按錯比第二段開始晚，不寫早退', verdict(appr(ready(w))), 'ok 8.5 第二段上班忘刷卡');
check('D03', 'H3 沒有加班單 → 照現行規則要加班單', (() => { const r = appr(ready(null, { ot: false })); return [verdict(r), r.need.ot_hours, r.need.miss_cards]; })(), ['need_request ot_hours', 0.5, 0]);
check('D04', 'H4 核定跟單差 45 分 → 照舊要原因', verdict(appr(ready(null, { ot: false }), P('10:00-13:45', '18:00-22:00'))), 'need_diff_reason out17:59/13:45/254');
{
  const m = world(WRONG()); inn(m); ot(m); setSt(m, null, 'approved');
  check('D05', 'H5 只有「上班 18:00」→ 照改之前要選原因', verdict(appr(m)), 'need_diff_reason out17:59/14:30/209');
}
check('D06', 'H6 休息沒扣掉的核定 → 擋', (() => { const r = appr(ready(null, { ot: false }), P('10:00-22:00')); return [res(r), r.need.over_min, r.probs.some((p) => p.rule === 'over_credit')]; })(), ['need_request', 210, true]);
{
  const m = world(WRONG()); brk(m); ot(m);
  check('D07', '休息單還在審 → 照舊不能核定', res(appr(m)), 'pending_request');
}
for (const w of ['17:59:53', '18:05:00']) {   // 每天 05:00 重算
  const m = ready(w); appr(m); m.setNow('2027-01-03T05:00:00');
  m.sb.recheckPendingApprovalStatuses();
  check('D08-' + w, '隔天 05:00 重算：狀態不變、不多寫一列', [m.approved().length, m.approved()[0][5]], [1, '第二段上班忘刷卡']);
}
{
  // 薪資忘刷次數：休息單（1 張）跟改之前「只送上班單」一樣算 1 次、1 天
  const pay = (f) => { const m = world(WRONG(), { payroll: true }); f(m); setSt(m, null, 'approved'); appr(m, null, { diff_reason: '按錯' }); m.setNow('2027-01-20T10:00:00'); const c = m.sb.payCollect('2027-01', 6, 'SSLGF', [], null).E01; return [c.hours, c.forget_punch, c.forget_day, c.early_min || 0]; };
  check('D09', '薪資：8.5 小時、忘刷 1 次 1 天、早退 0；跟只送上班單一樣', [pay((m) => { brk(m); ot(m); }), pay((m) => { inn(m); ot(m); })], [[8.5, 1, 1, 0], [8.5, 1, 1, 0]]);
}

console.log('\n════ E 反例：不是這種日子，照舊擋 ════');
const pick18 = (rnd) => ['18:00', '18:00', '18:10', '20:00'][rnd(4)];
const THEN = (t) => '請改補「上班卡」' + t + '，再請店長核定時把休息時間扣掉';
const no = (id, desc, ev, a, b, want, pre) => { const m = world(ev); if (pre) pre(m); const r = brk(m, a, b); check(id, desc, [res(r), r.message || ''].join('｜').replace(/｜$/, ''), want); };
no('E01', '只有 10:00–17:59 一段、後面沒有孤單下班卡', cards('10:00 in', '17:59:53 out'), '14:30', '18:00', 'bad_time｜休息時間要在 10:00 上班到 17:59 下班之間');
no('E02', '17:59 真的下班、20:00 才又回來（漏打上班）', WRONG(), '14:30', '20:00', 'bad_time｜回來上班 20:00 跟 17:59 那張下班卡差超過 15 分鐘，中間休息送不出去。' + THEN('20:00'));
no('E03', '回來時間差 16 分（18:15）→ 擋', WRONG(), '14:30', '18:15', 'bad_time｜回來上班 18:15 跟 17:59 那張下班卡差超過 15 分鐘，中間休息送不出去。' + THEN('18:15'));
no('E04', '差 15 分（18:14）→ 收', WRONG(), '14:30', '18:14', 'ok');
no('E05', '先送了「上班 20:00」＝17:59 是真的下班 → 休息到 18:00 擋', WRONG(), '14:30', '18:00', 'bad_time｜休息時間要在當天其中一段班之內（上班卡之後、下班卡之前）', (m) => inn(m, '20:00'));
no('E06', '休息開始比上班卡早 → 擋', WRONG(), '09:30', '18:00', 'bad_time｜休息時間要在 10:00 上班到 17:59 下班之間');
no('E07', '休息開始在按錯那張之後 → 擋', WRONG(), '18:00', '18:10', 'bad_time｜休息時間要在 10:00 上班到 17:59 下班之間');
no('E08', '回來真的有打上班卡（四張齊）→ 照舊擋', cards('10:00 in', '17:59 out', '18:12 in', '22:02 out'), '14:30', '18:00', 'bad_time｜休息時間要在當天其中一段班之內（上班卡之後、下班卡之前）');
no('E09', '後面那張下班卡沒打成功（被擋）→ 不算', cards('10:00 in', '17:59 out', '22:02 out rejected_out_of_range'), '14:30', '18:00', 'bad_time｜休息時間要在 10:00 上班到 17:59 下班之間');
no('E10', '回來時間不早於後面那張下班卡 → 擋', cards('10:00 in', '17:59 out', '18:05 out'), '14:30', '18:05', 'bad_time｜休息時間要在 10:00 上班到 17:59 下班之間');
no('E11', '後面那張下班卡是隔天早上 07:00（算隔天的）→ 擋', cards('10:00 in', '17:59 out', '07:00 out - ' + D1), '14:30', '18:00', 'bad_time｜休息時間要在 10:00 上班到 17:59 下班之間');
no('E12', '中間那張卡在別人身上 → 不算', [[D + 'T10:00:00', 'E01', 'in'], [D + 'T17:59:00', 'E01', 'out'], [D + 'T22:02:00', 'E02', 'out']], '14:30', '18:00', 'bad_time｜休息時間要在 10:00 上班到 17:59 下班之間');
no('E13', '休息整段在班裡（一直打到 22:02）→ 照舊收', cards('10:00 in', '22:02 out'), '14:30', '18:00', 'ok');

console.log('\n════ F 跨夜班：回來要在當天 24:00 以前 ════');
{
  const N = (w, z) => cards('18:00 in', w, z + ' out - ' + D1), nx = (hm) => hm + ' out - ' + D1;
  check('F01', '22:00 下班漏打、00:00 回來按錯 23:58、04:00 下班 → 照舊擋（回來已經是隔天，核定時段寫不出隔天）', res(brk(world(N('23:58 out', '04:00')), '22:00', '00:00')), 'bad_time');
  check('F02', '休息開始也在午夜後（00:30–02:00、01:59 按錯、05:30 下班）→ 照舊擋', res(brk(world(N(nx('01:59'), '05:30')), '00:30', '02:00')), 'bad_time');
  const w = (z, b) => { const m = world(N('23:48 out', z)); return [res(brk(m, '22:00', b || '23:50')), info(m).spans]; };
  check('F03', '23:50 回來、隔天 04:00 下班 → 收', w('04:00'), ['ok', '18:00–22:00、23:50–04:00(+1)']);
  check('F04', '23:59 回來 → 收；00:00 → 擋', [w('04:00', '23:59')[0], w('04:00', '00:00')[0]], ['ok', 'bad_time']);
  check('F05', '最後下班 06:00（算前一天）→ 收；06:01（算隔天）→ 擋', [w('06:00'), w('06:01')[0]], [['ok', '18:00–22:00、23:50–06:00(+1)'], 'bad_time']);
}

console.log('\n════ G 跨店、一天兩次按錯 ════');
{
  // 按錯的卡在別店：這家只有 10:00 上班＋22:02 下班，本來就在一段裡；別店那家自己沒有上班卡，都不是這種日子
  const a = world(cards('10:00 in'), { peers: { PB: { roster: [ME], events: cards('17:59:53 out', '22:02 out') } } });
  check('G01', '按錯的卡在別店 → 這家照舊（只有上班卡，休息收；狀態不合併別店的卡）', [res(brk(a)), info(a).spans], ['ok', '10:00–14:30、18:00–？']);
  const m = ready(), pr = (start, end, peer) => m.sb.reqOtPunchProbs_(D, [{ start, end }], [{ inMs: T(D + 'T10:00:00'), outMs: T(D + 'T18:03:00') }, { inMs: null, outMs: T(D + 'T22:02:00'), wk_ok: true }],
    [{ kind: 'miss', miss_type: 'break', start: '18:00', end: '14:30', status: 'approved' }], '測試一', peer || []).length;
  check('G02', '加班佐證：本店 14:00–14:30、21:30–22:00 有打卡；休息中 15:00–16:00 沒有', [pr('14:00', '14:30'), pr('21:30', '22:00'), pr('15:00', '16:00')], [0, 0, 1]);
  const ev = (...x) => x.map(([hm, type]) => ({ ts: D + 'T' + hm + ':00+08:00', type, status: 'ok', store: 'PB' }));
  check('G03', '休息那段人在別店（peer_cards）→ 照別店的打卡認', [pr('15:00', '16:00', ev(['14:50', 'in'], ['16:10', 'out'])), pr('15:00', '16:00', ev(['14:50', 'in'], ['15:10', 'out']))], [0, 1]);
  check('G04', '別店同樣按錯：本店的休息單不拿去補別店的卡', pr('19:00', '20:00', ev(['10:00', 'in'], ['18:03', 'out'], ['22:02', 'out'])) + pr('15:00', '16:00', ev(['10:00', 'in'], ['18:03', 'out'])), 0);
  const w = world(cards('09:00 in', '14:01 out', '17:58 out', '21:00 out'));
  check('G05', '一天按錯兩次：照時間一張一張送都收', [res(brk(w, '12:00', '14:00')), res(brk(w, '16:00', '18:00')), info(w)], ['ok', 'ok', { opts: 'break,both', spans: '09:00–12:00、14:00–16:00、18:00–21:00', punches: '09:00 in、14:01 out、17:58 out、21:00 out' }]);
}
console.log('\n════ H 按錯那張不可以變成早退、遲到（早退會扣薪）════');
/* 手算（休息單都已核准；括號是誤寫的樣子）：
 *   H01 班 10–12／13–16（央廚 12–13 不打卡），12:12 才到、12:56 出去、13:56 回來按錯 14:07、20:47 走 → 第一段沒上到，沒有早退（誤寫：遲到132分、早退180分）
 *   H02 班 10–19 一段，14:00 出去、14:40 回來按錯 14:38、19:00 走 → 正常（誤寫：早退262分）
 *   H03 同 H02、18:40 就走 → 早退20分（真的早退照寫）
 *   H04 同 H02、10:25 才到 → 遲到25分（真的遲到照寫）
 *   H05 班 09–12／13–18（央廚），13:58 出去、14:38 回來按錯 14:30 → 正常（誤寫：早退210分）
 *   H06 班 10:00–14:30／18:00–22:00，18:01 按錯、21:40 走 → 早退20分、第二段上班忘刷卡 */
{
  const sb = world([]).sb, DD = '2026-12-10', ms = (h) => T(DD + 'T' + h + ':00');
  const KB = { start: '12:00', end: '13:00' }, HB = { start: '14:00', end: '15:00' };
  const bwOf = (b) => (b ? { startMs: ms(b.start), endMs: ms(b.end) } : null);
  const status = (per, punches, brk, b) => {
    const pms = per.map((p) => ({ start: p.start, end: p.end, startMs: ms(p.start), endMs: ms(p.end) }));
    const segs = punches.map(([i, o]) => Object.assign({ in: i, out: o, inMs: i ? ms(i) : null, outMs: o ? ms(o) : null }, i ? null : { wk_ok: true }));      // wk_ok＝Code.gs wrongKeyMark_ 標的
    const rows = brk ? [{ emp_id: 'E01', date: DD, kind: 'miss', miss_type: 'break', start: brk[1], end: brk[0], status: 'approved' }] : [];
    return sb.computeApprovalStatus(pms, typeof sb.reqWrongKeyStatusSegs_ === 'function' ? sb.reqWrongKeyStatusSegs_(segs, rows, 'E01', DD, pms) : segs, false, false, bwOf(b), false, false);
  };
  const wrongDay = (per, a, o, b, w, n, rest) => status(per, [[a, w], [null, n]], [o, b], rest);
  check('H01', '第一段整段沒上到：不寫早退', wrongDay(P('10:00-12:00', '13:00-16:00'), '12:12', '12:56', '13:56', '14:07', '20:47', KB), '第一段上班無打卡、第一段下班無打卡');
  check('H02', '同一段班裡休息又按錯：正常', wrongDay(P('10:00-19:00'), '10:00', '14:00', '14:40', '14:38', '19:00'), '正常');
  check('H03', '同上但 18:40 就走：真的早退照寫', wrongDay(P('10:00-19:00'), '10:00', '14:00', '14:40', '14:38', '18:40'), '早退20分');
  check('H04', '同上但 10:25 才到：真的遲到照寫', wrongDay(P('10:00-19:00'), '10:25', '14:00', '14:40', '14:38', '19:00'), '遲到25分');
  check('H05', '央廚：下午那段中間休息又按錯', wrongDay(P('09:00-12:00', '13:00-18:00'), '09:00', '13:58', '14:38', '14:30', '18:00', KB), '正常');
  check('H06', '18:01 按錯、21:40 走：只寫真的早退', wrongDay(CORE, '10:00', '14:30', '18:00', '18:01', '21:40'), '早退20分、第二段上班忘刷卡');
  // 隨機：早退、遲到的分鐘數一定落在兩個對照之間——B 四張卡都按對、C 只有頭尾兩張卡＋同一張休息單（既有算法）。多＝誤扣，少＝把真的早退遲到藏起來
  let s = 20270103; const R = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; }, pk = (a) => a[Math.floor(R() * a.length)], ri = (a, b) => a + Math.floor(R() * (b - a + 1));
  const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const sum = (st, k) => st.split('、').reduce((a, n) => { const g = new RegExp('^' + k + '(\\d+)分').exec(n); return a + (g ? +g[1] : 0); }, 0);
  const bad = { 早退多: [], 早退少: [], 遲到多: [], 遲到少: [] }; let n = 0, fixed = 0;
  for (let i = 0; i < 40000 && n < 10000; i++) {
    const rest = pk([KB, HB, null]), S = pk([480, 540, 600, 660]), E = pk([1020, 1080, 1140, 1200, 1320]);
    const o = ri(S + 30, E - 120), b = o + pk([30, 31, 45, 60, 120, 210]), w = b + ri(-15, 15), last = E + pk([0, 0, 5, 20, -20, -60]), a = S + pk([0, 0, -5, 10, 40, o - S - 15]);
    if (!(a < o && o < w && b < last && w < last)) continue;
    if (rest && b - o - Math.max(0, Math.min(b, (+rest.end.slice(0, 2)) * 60) - Math.max(o, (+rest.start.slice(0, 2)) * 60)) < 30) continue;      // 扣掉不打卡的休息帶不滿 30 分＝不算這種日子（⑧）
    const k = pk(['two', 'two', 'rest', 'one', 'near']), rs = rest && (+rest.start.slice(0, 2)) * 60, x = k === 'near' ? [ri(-10, 10), ri(-10, 10)] : [0, 0];
    const pr = k === 'one' ? [[S, E]] : k === 'rest' ? [[S, rs], [rs + 60, E]] : [[S, o + x[0]], [b + x[1], E]];
    if (k === 'rest' && !rest || pr.some((p) => !(p[0] < p[1])) || (pr[1] && !(pr[0][1] < pr[1][0] && pr[1][0] < last))) continue;      // 第二段還沒開始人就走了＝不比（對照寫整段沒打卡，這裡寫早退，兩個都講得通）
    n++;
    const per = pr.map((p) => ({ start: hm(p[0]), end: hm(p[1]) })), h = [a, o, b, w, last].map(hm);
    const A = wrongDay(per, ...h, rest), B = status(per, [[h[0], h[1]], [h[2], h[4]]], null, rest), C = status(per, [[h[0], h[4]]], [h[1], h[2]], rest);
    if (A !== status(per, [[h[0], h[3]], [null, h[4]]], null, rest)) fixed++;
    for (const y of ['早退', '遲到']) {
      const v = sum(A, y), lo = Math.min(sum(B, y), sum(C, y)), hi = Math.max(sum(B, y), sum(C, y));
      if (v > hi || v < lo) bad[y + (v > hi ? '多' : '少')].push([per.map((p) => p.start + '-' + p.end).join(','), h.join(' '), rest ? rest.start : '-', 'A ' + A, 'B ' + B, 'C ' + C].join(' | '));
    }
  }
  check('H07', '隨機 ' + n + ' 組（其中 ' + fixed + ' 組照原樣比會寫錯）：早退、遲到分鐘跟「按對的日子」一致', [n >= 10000, fixed > 1000].concat(Object.keys(bad).map((k) => [k, bad[k].length].concat(bad[k].slice(0, 3)))), [true, true, ['早退多', 0], ['早退少', 0], ['遲到多', 0], ['遲到少', 0]]);
}
console.log('\n════ I 按錯之後又補按到真的「上班」→ 上班卡沒有缺，照舊（2027-01-02 驗收：原本多寫遲到15分）════');
/* 手算（核定 10:30–14:15／16:00–16:30）：10:27 上、16:01 下、16:14 下、16:15 上、16:35 下＝改之前「正常」（16:01 到 16:15 差 14 分，接成一段）。
 * 休息單 14:15–16:06 若照按錯算，第一段截到 16:00、第二段改拿 16:15 那段比＝誤寫「遲到15分」。 */
{
  const AP = P('10:30-14:15', '16:00-16:30'), ap = (m) => { if (m.self.sh.requests) setSt(m, null, 'approved'); const r = appr(m, AP, { sched_spans: AP, diff_reason: '測試' }); return r.ok ? r.status_text : res(r); };
  const day = (...mid) => cards('10:27 in', ...mid);
  const A = () => world(day('16:01 out', '16:14 out', '16:15 in', '16:35 out'));
  let m = A();
  check('I01', '補按上班成功 → 休息單照舊擋、核定「正常」', [res(brk(m, '14:15', '16:06')), ap(m)], ['bad_time', '正常']);
  m = A();
  check('I02', '同上、先送「上班 16:54」（晚於最後一張下班卡，本來就不收）', [res(inn(m, '16:54')), res(brk(m, '14:15', '16:06')), ap(m)], ['bad_time', 'bad_time', '正常']);
  m = world(day('16:08 out', '16:14 out', '16:15 in', '16:35 out'));
  check('I03', '按錯的卡晚於回來時間（休息單本來就收）→ 收，核定一樣沒有遲到', [res(brk(m, '14:15', '16:06')), ap(m)], ['ok', '正常']);
  m = world(day('16:01 out', '16:03 out', '16:05 out', '16:10 in', '16:35 out'));
  check('I04', '連按三次下班才按到上班 → 照舊擋、正常', [res(brk(m, '14:15', '16:06')), ap(m)], ['bad_time', '正常']);
  check('I05', '隔很久才又有上班卡（20:00 下、20:30 上、22:00 下）→ 一樣照舊擋', res(brk(world(cards('10:00 in', '17:59 out', '20:00 out', '20:30 in', '22:00 out')))), 'bad_time');
  check('I06', '最後一張是上班卡（22:02 下、22:10 上）→ 照舊擋', res(brk(world(WRONG().concat(cards('22:10 in'))))), 'bad_time');
  check('I07', '補按的上班沒成功（被擋）→ 還是缺上班卡，收', res(brk(world(WRONG().concat(cards('18:02 in rejected_out_of_range', '22:10 in rejected_duplicate'))))), 'ok');
  check('I08', '隔天的上班卡不算這天的 → 收', res(brk(world(WRONG().concat([[D1 + 'T10:00:00', 'E01', 'in', 'ok']])))), 'ok');
  check('I10', '跨夜班隔天 02:07 有真的上班卡（02:07–02:12 算隔天的）、04:40 又下班 → 不是連兩張下班，照舊擋', res(brk(world(cards('17:35 in', '23:02 out', '02:07 in - ' + D1, '02:12 out - ' + D1, '04:40 out - ' + D1)), '19:38', '23:03')), 'bad_time');
  check('I09', '按錯之前的上班卡不影響（早上正常休息過一次）→ 收', res(brk(world(cards('08:00 in', '09:30 out', '10:00 in', '17:59 out', '22:02 out')))), 'ok');
}

/* ════ J–N：外部審查（2027-01-02）四項，每項走完「送單 → 核准 → 營運系統預填 → 核定 → 隔天 05:00 重算」 ════
 * 營運系統預填＝mgr_day 回的打卡段餵給凍結副本 fixtures/storeops-core-calc.js（跟 mala-store-ops 釘同一個雜湊）。 */
const Core = require('./fixtures/storeops-core-calc.js');
const AP = (m) => { const v = m.self.sh.requests ? m.self.sh.requests.values : [[]], h = v[0]; return v.slice(1).filter((r) => r[h.indexOf('status')] === 'approved').map((r) => h.reduce((o, k, i) => Object.assign(o, { [k]: r[i] }), {})); };
const prefill = (m, plan, band) => {
  m.advance(1000);
  const e = m.sb.handleMgrDay({ mgr_key: 'AK', date: D }).employees.filter((x) => x.emp_id === 'E01')[0];
  return Core.corePeriods({ segs: e.segments, plan: { work: true, segs: plan, date: D }, reqs: AP(m).map((r) => ({ kind: r.kind, miss_type: r.miss_type, start: r.start, end: r.end, hours: r.hours, status: 'approved' })), brk: band || { start: '', end: '' }, date: D }).periods;
};
const ptxt = (ps) => ps.map((p) => p.start + '-' + p.end).join('、');
const nextDay = (m, d) => { m.setNow((d || '2027-01-03') + 'T05:00:00'); const r = m.sb.recheckPendingApprovalStatuses(); return [m.approved().slice(-1)[0][5], r.fixed]; };
const setCard = (m, hm, st, d) => { const v = m.self.sh.events.values; v.filter((r) => String(r[0]).indexOf((d || D) + 'T' + hm) === 0).forEach((r) => { r[9] = st; }); m.advance(700000); };
/** 送休息單（＋加班單）→ 核准 → 預填 → 照預填核定 → 隔天重算；回 [送單, 預填, 核定結果, 重算後狀態＋改了幾筆] */
const flow = (m, plan, o) => {
  o = Object.assign({ a: '14:30', b: '18:00', ot: true }, o);
  const s1 = res(brk(m, o.a, o.b)); if (o.ot) ot(m);
  if (m.self.sh.requests) setSt(m, null, 'approved');
  const per = prefill(m, plan, o.band), v = verdict(appr(m, per, { sched_spans: plan, diff_reason: o.why || '' }));
  return [s1, ptxt(per), v].concat(/^ok/.test(v) ? [nextDay(m)] : []);
};

console.log('\n════ J 跨午夜：完整流程 ════');
{
  const plan = P('18:00-22:00', '23:30-03:30'), NN = (w, z) => world(cards('18:00 in', w, z + ' out - ' + D1));
  const late = (o) => Object.assign({ a: '22:00', b: '23:30', ot: false }, o);
  check('J01', '23:30 回來、23:32 按錯、隔天 03:30 下班：預填 18–22、23:30–03:30，8 小時，重算不變', flow(NN('23:32 out', '03:30'), plan, late()), ['ok', '18:00-22:00、23:30-03:30', 'ok 8 第二段上班忘刷卡', ['第二段上班忘刷卡', 0]]);
  const six = P('18:00-20:00', '23:30-05:30'), v = (z) => flow(NN('23:32 out', z), six, late({ a: '20:00' }));
  check('J02', '最後下班 06:00：同上', v('06:00'), ['ok', '18:00-20:00、23:30-05:30', 'ok 8 第二段上班忘刷卡', ['第二段上班忘刷卡', 0]]);
  check('J03', '最後下班 06:01（算隔天的卡）：不收；這天只剩 18:00–23:28 那段可核，照原本的規則', (() => { const x = flow(NN('23:28 out', '06:01'), six, late({ a: '20:00' })); return x; })(), ['bad_time', '18:00-23:15', 'ok 5.25 正常', ['正常', 0]]);
  const past = flow(NN('01:59 out - ' + D1, '05:30'), P('18:00-00:30', '02:00-05:30'), { a: '00:30', b: '02:00', ot: false });
  check('J04', '隔天 02:00 才回來：不收，不會預填成「隔天的時段」還核得過', [past[0], /^ok/.test(past[2])], ['bad_time', false]);
}

console.log('\n════ K 新手機待核准：三張卡各自待核准 → 核准／拒絕 ════');
{
  const plan = P('10:00-14:00', '18:00-22:00'), HM = ['10:00', '17:59', '22:02'], name = ['上班', '按錯', '最後下班'];
  const want = ['ok', '10:00-14:30、18:00-22:00', 'ok 8.5 第二段上班忘刷卡', ['第二段上班忘刷卡', 0]];
  for (let k = 0; k < 3; k++) for (const fin of ['ok', 'rejected_device']) {
    const st = ['', '', '']; st[k] = ' pending_device_approval';
    const m = world(cards('10:00:34 in' + st[0], '17:59:53 out' + st[1], '22:02:09 out' + st[2]));
    const before = [res(brk(m)), /^ok/.test(verdict(appr(m)))];
    setCard(m, HM[k], fin);
    const after = flow(m, plan);
    check('K0' + (k + 1) + '-' + fin, name[k] + '那張待核准時：不收、也核不過；' + (fin === 'ok' ? '核准後：收、核得過、重算不變' : ['拒絕後：沒有上班卡，不收、核不過', '拒絕後：只剩頭尾兩張卡，就是一般休息單，收、核得過', '拒絕後：後面沒有下班卡，不收、核不過'][k]),
      [before, fin === 'ok' ? after : [after[0], /^ok/.test(after[2])]], [['bad_time', false], fin === 'ok' ? want : [['not_missing', false], ['ok', true], ['bad_time', false]][k]]);
  }
  const more = (c, fin, d) => { const m = world(WRONG('18:01').concat(cards(c))); const a = res(brk(m, '14:30', '18:10')); setCard(m, c.slice(0, 5), fin, d); return [a, res(brk(m, '14:30', '18:10'))]; };
  check('K04', '後面還有一張待核准的「上班」（22:40）→ 擋（從寬算有）；核准後照舊擋、拒絕後收', [more('22:40 in pending_device_approval', 'ok'), more('22:40 in pending_device_approval', 'rejected_device')], [['bad_time', 'bad_time'], ['bad_time', 'ok']]);
  check('K05', '後面待核准的「下班」（22:40）不影響 → 收', more('22:40 out pending_device_approval', 'ok')[0], 'ok');
  // 先送單核准核定完，之後才多出一張卡：重算不可以改成「早退」
  for (const [c, d, tag] of [['23:10 in pending_device_approval', D, '同一天待核准的上班'], ['23:10 in', D, '同一天又按了上班'], ['05:50 in pending_device_approval - ' + D1, D1, '隔天早班待核准的上班'], ['00:30 out pending_device_approval - ' + D1, D1, '隔天凌晨待核准的下班']]) {
    const m = make({ now: T(D + 'T22:05:00'), self: { roster: [ME], events: WRONG('18:01:10') } });
    brk(m); ot(m); m.self.sh.requests.values.slice(1).forEach((r) => { r[m.self.sh.requests.values[0].indexOf('status')] = 'approved'; }); m.advance(600000);
    const v = verdict(appr(m)), [hm, type, st] = c.split(' '), row = m.self.sh.events.values[1].slice();
    row[0] = d + 'T' + hm + ':00+08:00'; row[2] = type; row[9] = st && st !== '-' ? st : 'ok'; m.self.sh.events.values.push(row);
    const a = nextDay(m, '2027-01-02'); row[9] = row[9] === 'ok' ? 'ok' : 'ok'; const b = nextDay(m, '2027-01-03');
    check('K06-' + tag, '核定後才多出來的卡（' + tag + '）：當晚與核准後重算都不變', [v, a, b], ['ok 8.5 第二段上班忘刷卡', ['第二段上班忘刷卡', 0], ['第二段上班忘刷卡', 0]]);
  }
}

{
  // K07 核定後打卡或單子變了、每天重算不動的那種：回報筆數與名單（格式比照申請表讀不到），不寫表、不發通知；回填工具列在 skipped
  const m = make({ now: T(D + 'T22:05:00'), self: { roster: [ME], events: WRONG('18:01:10') } });
  brk(m); ot(m); m.self.sh.requests.values.slice(1).forEach((r) => { r[m.self.sh.requests.values[0].indexOf('status')] = 'approved'; }); m.advance(600000);
  appr(m); const row = m.self.sh.events.values[1].slice(); row[0] = D + 'T23:10:00+08:00'; row[2] = 'in'; m.self.sh.events.values.push(row);
  const size = () => Object.keys(m.self.sh).map((k) => k + m.self.sh[k].values.length).join(), logs = [];
  m.sb.console = { log() {}, warn: (x) => logs.push(x), error: (x) => logs.push(x) };
  m.setNow('2027-01-02T05:00:00'); const z0 = size(), r = m.sb.recheckPendingApprovalStatuses();
  check('K07', '每天重算：1 筆要主管重新核定，名單有日期、工號、姓名；一筆記錄；表都沒動', [r.wrong_key_changed, r.wrong_key_changed_list, r.req_read_failed, r.fixed, logs.length, size() === z0], [1, [{ date: D, emp_id: 'E01', name: '測試一' }], undefined, 0, 1, true]);
  m.self.sh.approved.values.slice(-1)[0][5] = '正常';      // 回填只看還沒有「第N段…」字樣的列
  const bf = m.sb.backfillMissingPunchGroups(D, D, true);
  check('K08', '回填工具：列在 skipped、沒有寫', [(bf.skipped || []).map((x) => [x.date, x.emp_id, /主管重新核定/.test(x.reason)]), bf.fixed, size() === z0], [[[D, 'E01', true]], 0, true]);
  m.self.sh.events.values.pop(); m.self.sh.approved.values.slice(-1)[0][5] = '第二段上班忘刷卡'; m.advance(700000); const r2 = m.sb.recheckPendingApprovalStatuses();
  check('K09', '沒有這種情形：回應沒有這兩個欄位（跟原本一樣）', ['wrong_key_changed' in r2, 'wrong_key_changed_list' in r2], [false, false]);
}

console.log('\n════ L 休息要滿 30 分：已核准的休息一定受核定檢查 ════');
{
  const plan = P('10:00-18:00'), hm = (n) => '14:' + String(n).padStart(2, '0');
  const day = (n, o) => { const m = world(cards('10:00 in', hm(n - 1) + ' out', '18:00 out'), o); const s1 = res(brk(m, '14:00', hm(n))); if (m.self.sh.requests) setSt(m, null, 'approved'); const r = appr(m, plan, { sched_spans: plan, diff_reason: '測試' }); return [s1, r.ok ? 'ok' : (r.probs || []).map((p) => p.rule).join(), r.need ? r.need.over_min : 0]; };
  for (const n of [10, 20, 29]) check('L' + n, n + ' 分：不收；整段當上班核定也照舊擋（按錯後面那段沒有上班卡）', day(n), ['bad_time', 'over_credit', 241 - n]);
  for (const n of [30, 31]) {
    check('L' + n, n + ' 分：收；整段當上班 → 擋，剛好多 ' + n + ' 分', day(n), ['ok', 'over_credit', n]);
    const m = world(cards('10:00 in', hm(n - 1) + ' out', '18:00 out'));
    check('L' + n + 'b', n + ' 分：照休息扣掉核定 → 過、重算不變', flow(m, P('10:00-14:00', hm(30) + '-18:00'), { a: '14:00', b: hm(n), ot: false }), ['ok', '10:00-14:00、14:30-18:00', 'ok 7.5 ' + (n === 30 ? '第二段上班忘刷卡' : '第二段上班忘刷卡'), ['第二段上班忘刷卡', 0]]);
  }
  const plain = (n) => { const m = world(cards('10:00 in', '18:00 out')); brk(m, '14:00', hm(n)); setSt(m, null, 'approved'); const r = appr(m, plan, { sched_spans: plan, diff_reason: '測試' }); return r.ok ? 'ok' : r.need.over_min; };
  check('L0', '（對照）沒按錯的一般休息單：29 分以下本來就不擋、30 分起擋（既有規則，沒動）', [10, 20, 29, 30, 31].map(plain), ['ok', 'ok', 'ok', 30, 31]);
  const band = { config: { NO_PUNCH_BREAK_START: '14:00', NO_PUNCH_BREAK_END: '15:00' } }, bd = (a, b) => res(brk(world(cards('10:00 in', b + ' out', '19:00 out'), band), a, b));
  check('L9', '跟不打卡的休息帶（14–15）重疊的不算：14:00–15:29（29 分）擋、14:00–15:30（30 分）收', [bd('14:00', '15:29'), bd('14:00', '15:30')], ['bad_time', 'ok']);
}

console.log('\n════ O 收不下時，訊息講得出原因與下一步（收不收、錯誤碼不變）════');
{
  const PD = 'pending_device_approval', say = (ev, a, b, o) => { const m = world(ev, o && o.w); if (o && o.pre) o.pre(m); const r = brk(m, a, b); return res(r) + '｜' + (r.message || ''); };
  const S = 'bad_time｜', NO = '中間休息送不出去。';
  check('O01', '按錯那張還在等核准手機', say(cards('10:00 in', '17:59 out ' + PD, '22:02 out'), '14:30', '18:00'), S + '17:59 那張下班卡的手機還沒核准，請先請店長核准手機，再送一次');
  check('O02', '第一張上班卡、最後下班卡、夾在中間的另一張下班卡還沒核准', [cards('10:00 in ' + PD, '17:59 out', '22:02 out'), cards('10:00 in', '17:59 out', '22:02 out ' + PD), cards('10:00 in', '13:00 out ' + PD, '17:59 out', '22:02 out')].map((e) => say(e, '14:30', '18:00')),
    [S + '10:00 那張上班卡的手機還沒核准，請先請店長核准手機，再送一次', S + '22:02 那張下班卡的手機還沒核准，請先請店長核准手機，再送一次', S + '13:00 那張下班卡的手機還沒核准，' + NO.slice(0, -1) + '，請告訴店長處理']);
  check('O03', '休息不滿 30 分；跟不打卡的休息帶重疊的不算', [say(WRONG(), '17:40', '18:00'), say(cards('10:00 in', '15:29 out', '19:00 out'), '14:00', '15:29', { w: { config: { NO_PUNCH_BREAK_START: '14:00', NO_PUNCH_BREAK_END: '15:00' } } })],
    [S + '休息 17:40 到 18:00 不滿 30 分鐘，' + NO + THEN('18:00'), S + '休息 14:00 到 15:29 扣掉不用打卡的休息時間後不滿 30 分鐘，' + NO + THEN('15:29')]);
  const TELLM = '請把休息時間告訴店長，由店長處理';      // 18:11 那組：補 18:00 收得下，但店長照 18:00 核定會多記遲到 11 分（拿 18:11 那張比），所以不叫他補
  check('O04', '後面已經有別的上班卡', [say(cards('10:00 in', '17:59 out', '18:10 out', '18:11 in', '22:02 out'), '14:30', '18:00'), say(WRONG().concat(cards('22:30 in', '23:30 out')), '14:30', '18:00')],
    [S + '18:11 已經有一張上班卡，' + NO + TELLM, S + '22:30 已經有一張上班卡，' + NO + THEN('18:00')]);
  check('O05', '回來已經過半夜', [say(cards('15:00 in', '23:58 out', '03:00 out - ' + D1), '20:00', '00:05'), say(cards('15:00 in', '00:03 out - ' + D1, '03:00 out - ' + D1), '20:00', '00:05')],
    ['回來上班已經過半夜 12 點，中間休息送不出去，請把休息時間告訴店長，由店長處理', '回來上班已經過半夜 12 點，中間休息送不出去，請把休息時間告訴店長，由店長處理'].map((x) => S + x));
  check('O06', '同時差太多、又有卡待核准：先講會一直擋的那個', say(cards('10:00 in', '17:59 out ' + PD, '22:02 out'), '14:30', '20:00'), S + '回來上班 20:00 跟 17:59 那張下班卡差超過 15 分鐘，' + NO + THEN('20:00') + '（17:59 那張下班卡的手機也要請店長先核准）');
  check('O07', '上班卡已經有申請：不叫他再送一次', say(WRONG(), '17:40', '18:00', { pre: (m) => inn(m, '18:00') }), S + '休息 17:40 到 18:00 不滿 30 分鐘，' + NO + '上班卡已經有申請了，請店長核定時把休息時間扣掉');
  check('O08', '回來比休息開始早：照原本的訊息', say(WRONG(), '14:30', '12:00'), S + '回來上班時間要比休息開始晚');
  // 外部審查第 2 輪 m5：補上班卡根本收不下的，不可以叫他補
  check('O10', '回來時間跟後面那張上班卡只差幾分、又晚過前一張下班（18:11）：補 18:11 收不下，不叫他補；卡其實夠，店長扣掉休息就核得過', [say(cards('10:00 in', '17:59 out', '18:10 out', '18:11 in', '22:02 out'), '14:30', '18:11'), (() => { const m = world(cards('10:00 in', '17:59 out', '18:10 out', '18:11 in', '22:02 out')); return [res(inn(m, '18:11')), appr(m, P('10:00-14:30', '18:11-21:30'), { diff_reason: '測試' }).status_text]; })()],
    [S + '18:11 已經有一張上班卡，' + NO + '請店長核定時把休息時間扣掉', ['bad_time', '正常']]);
  check('O11', '已送的上班卡單時間不一樣：照填一樣的收得下、才叫他照填', [say(WRONG(), '14:30', '18:05', { pre: (m) => inn(m, '18:00') })],
    [S + '你已經送出上班卡 18:00 的忘打卡申請，回來上班時間請填一樣的 18:00（時間要改請先取消那一筆，已核准的請找你的主管作廢）']);
  // 下一步真的走得通：改補上班卡 → 核准 → 店長核定時扣掉休息
  const way = (ev, t, periods, o) => { const m = world(ev); const s = res(inn(m, t)); setSt(m, null, 'approved'); return [s, verdict(appr(m, periods, Object.assign({ diff_reason: '測試' }, o)))]; };
  check('O09', '照訊息做：差 121 分、不滿 30 分、後面已有上班卡 → 上班卡收、核得過', [way(WRONG(), '20:00', P('10:00-14:30', '20:00-22:00')), way(WRONG(), '18:00', P('13:00-17:30', '18:00-21:00')), way(cards('10:00 in', '17:59 out', '18:10 out', '18:11 in', '22:02 out'), '18:00', P('10:00-14:00', '18:15-22:00'))].map((x) => [x[0], /^ok/.test(x[1]), x[1]]).map((x) => x.slice(0, 2)), [['ok', true], ['ok', true], ['ok', true]]);
}

console.log('\n════ Q 有卡待手機核准：照訊息做真的走得通（核准後、拒絕後各跑一次）════');
{
  const PD = 'pending_device_approval', B = ['10:00 in', '17:59 out', '22:02 out'], S = 'bad_time｜';
  const flip = (m, st) => { const v = m.self.sh.events.values, i = v[0].indexOf('status'); v.slice(1).forEach((r) => { if (r[i] === PD) r[i] = st; }); m.advance(61000); };
  const say = (r) => res(r) + (r.ok ? '' : '｜' + r.message);
  const SEND = (x) => S + x + '的手機還沒核准，請先請店長核准手機，再送一次', TELL = (x) => S + x + '的手機還沒核准，中間休息送不出去，請告訴店長處理';
  const DONE = S + '18:05 那張上班卡的手機還沒核准，請先請店長核准手機；核准後不用再送，請店長核定時把休息時間扣掉', IN = S + '22:10 已經有一張上班卡，中間休息送不出去。' + THEN('18:00');
  const put = (x) => B.concat(x).sort(), own = (k) => B.map((x, i) => (i === k ? x + ' ' + PD : x));
  const per = P('10:00-14:00', '18:00-22:00');      // 共 8 小時，不用加班單
  // [名稱, 打卡, 現在的訊息, 核准後再送, 拒絕後再送]
  const T1 = [
    ['第一張上班卡', own(0), SEND('10:00 那張上班卡'), true, false],
    ['按錯的那張', own(1), SEND('17:59 那張下班卡'), true, true],
    ['最後下班卡', own(2), SEND('22:02 那張下班卡'), true, false],
    ['上班前多一張下班', put('09:00 out ' + PD), SEND('09:00 那張下班卡'), true, true],
    ['休息前多一張下班', put('13:00 out ' + PD), TELL('13:00 那張下班卡'), false, true],
    ['休息中多一張下班', put('16:00 out ' + PD), TELL('16:00 那張下班卡'), false, true],
    ['回來後又按到上班（18:05）', put('18:05 in ' + PD), DONE, false, true],
    ['晚很多才有上班（20:00）', put('20:00 in ' + PD), TELL('20:00 那張上班卡'), false, true],
    ['回來後又按一次下班（18:05）', put('18:05 out ' + PD), TELL('18:05 那張下班卡'), true, true],      // 核准後收得下，但還少一張 18:05 之後的上班卡，店長核不過（Q06）→ 不叫他照做
    ['最後又有上班（22:10）', put('22:10 in ' + PD), IN, false, true],
  ];
  for (const [nm, ev, msg, okSend, noSend] of T1) {
    const after = (st) => { const m = world(cards(...ev)); flip(m, st); return res(brk(m)) === 'ok'; };
    check('Q01', nm + '待核准：訊息；核准後、拒絕後再送收不收', [say(brk(world(cards(...ev)))), after('ok'), after('rejected_device')], [msg, okSend, noSend]);
  }
  // 照每一句做到底：店長核得過
  const end = (ev, st, before, later) => { const m = world(cards(...ev)); if (before) before(m); flip(m, st); const s = later ? res(later(m)) : ''; if (m.self.sh.requests) setSt(m, null, 'approved'); const r = appr(m, per, { diff_reason: '測試' }); return [s, r.ok ? r.approved_hours : r.error]; };
  check('Q02', '「核准手機，再送一次」：三張卡各自核准後再送 → 收、核得過', [0, 1, 2].map((k) => end(own(k), 'ok', null, brk)), [['ok', 8], ['ok', 8], ['ok', 8]]);
  check('Q03', '「核准後不用再送」（18:05）：核准 → 直接核得過；拒絕 → 再送休息單收、核得過', [end(put('18:05 in ' + PD), 'ok'), end(put('18:05 in ' + PD), 'rejected_device', null, brk)], [['', 8], ['ok', 8]]);
  check('Q04', '「改補上班卡」（22:10）：先補，之後手機核准或拒絕 → 都核得過', ['ok', 'rejected_device'].map((st) => end(put('22:10 in ' + PD), st, (m) => inn(m, '18:00'))), [['', 8], ['', 8]]);
  check('Q05', '「改補上班卡」（22:10）而且上班卡已經送過：不叫他再送', (() => { const m = world(cards(...put('22:10 in ' + PD))); inn(m, '18:00'); return say(brk(m)); })(), S + '22:10 已經有一張上班卡，中間休息送不出去。上班卡已經有申請了，請店長核定時把休息時間扣掉');
  check('Q06', '又按一次下班（18:05）核准後：休息單收，再補後面那張上班卡 18:06 → 核得過', end(put('18:05 out ' + PD), 'ok', null, (m) => { const r = brk(m); return r.ok ? inn(m, '18:06') : r; }), ['ok', 8]);
  // 隨機：講「核准手機，再送一次」→ 核准後真的收得下（收得下也要核得過、反過來也驗：miss-break-wrong-key-say.test.js）
  let s = 20270102, n = 0, send = 0; const bad = [], rnd = (k) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor(s / 4294967296 * k); }, h2 = (x) => String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0');
  for (let i = 0; i < 400; i++) {
    const ev = B.map((x) => (rnd(5) === 0 ? x + ' ' + PD : x)); for (let k = rnd(3); k >= 0; k--) ev.push(h2(540 + rnd(890)) + ' ' + ['in', 'out'][rnd(2)] + ' ' + (rnd(3) ? PD : 'ok'));
    ev.sort(); const m = world(cards(...ev)); if (rnd(4) === 0) inn(m, pick18(rnd)); const r = brk(m);
    if (r.ok || !/手機還沒核准/.test(r.message)) continue;
    n++; const says = /再送一次$/.test(r.message); if (says) send++; flip(m, 'ok'); const r2 = brk(m);
    if (says && !r2.ok) bad.push([ev, r.message, say(r2)]);
  }
  check('Q07', '隨機 ' + n + ' 組有卡待核准（叫他再送的 ' + send + ' 組）：叫他再送的，核准後都收得下', [n > 60, send > 0, send < n, bad.slice(0, 2)], [true, true, true, []]);
}

console.log('\n════ M 每天重算時申請表讀不到 ════');
{
  const two = [ME, { emp_id: 'E02', name: '測試二', key: 'K2', device_id: 'D2', active: 'TRUE', line_user_id: 'U2' }];
  const m = make({ now: T(NOW), self: { roster: two, events: WRONG('18:01:10').concat([[D + 'T10:00:00', 'E02', 'in', 'ok']]) } });
  brk(m); ot(m); setSt(m, null, 'approved');
  check('M01', '核定', verdict(appr(m)), 'ok 8.5 第二段上班忘刷卡');
  m.advance(1000); m.sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '店長甲', date: D, emp_id: 'E02', periods: P('10:00-14:00'), sched_spans: [], sched_day: 'W', diff_reason: '測試' });
  const ap = m.self.sh.approved.values;      // 測試二：狀態故意放舊的，重算要照常改
  ap.push([D, 'E02', '測試二', '10:00-14:00', 4, '該段無打卡', '店長甲', '2027-01-02T23:30:00+08:00']);
  const st = (id) => m.approved().filter((r) => String(r[1]) === id).slice(-1)[0][5], logs = [];
  m.sb.console = { log() {}, warn: (x) => logs.push(x), error: (x) => logs.push(x) };
  const sheet = m.self.sh.requests, keep = {}; ['getDataRange', 'getRange', 'getLastRow'].forEach((k) => { keep[k] = sheet[k]; sheet[k] = () => { throw new Error('模擬讀表逾時'); }; });
  m.setNow('2027-01-03T05:00:00'); const r1 = m.sb.recheckPendingApprovalStatuses();
  check('M02', '讀不到：按錯那天原狀態不動、回報 1 筆沒重算、留一筆記錄；別人照算照改', [st('E01'), r1.req_read_failed, logs.length, /2027-01-01 E01/.test(logs[0]), st('E02') !== '該段無打卡', r1.fixed], ['第二段上班忘刷卡', 1, 1, true, true, 1]);
  const last1 = ap.filter((r) => String(r[1]) === 'E01').slice(-1)[0], old1 = last1[5]; last1[5] = '正常';      // 回填只看還沒有「第N段…」字樣的列
  const bf = m.sb.backfillMissingPunchGroups(D, D, false);
  check('M03', '回填工具：同樣跳過、列在 skipped', bf && bf.ok !== false ? (bf.skipped || []).filter((x) => x.emp_id === 'E01').map((x) => /申請表讀取失敗/.test(x.reason)) : bf, [true]);
  last1[5] = old1;
  let threw = null; try { m.advance(1000); threw = appr(m).ok ? '核過了' : '擋'; } catch (e) { threw = '丟例外'; }
  check('M04', '核定當下讀不到：不會寫入', [threw !== '核過了', st('E01')], [true, '第二段上班忘刷卡']);
  Object.keys(keep).forEach((k) => { sheet[k] = keep[k]; });
  m.setNow('2027-01-04T05:00:00'); const r2 = m.sb.recheckPendingApprovalStatuses();
  check('M05', '下一次讀得到：照常算、狀態一樣', [st('E01'), r2.req_read_failed || 0], ['第二段上班忘刷卡', 0]);
  // 讀到但沒有單：照常算（跟改動前一樣），不是跳過
  m.self.sh.requests.values.length = 1; Object.keys(m.cache).forEach((k) => delete m.cache[k]);
  m.setNow('2027-01-05T05:00:00'); const r3 = m.sb.recheckPendingApprovalStatuses();
  check('M06', '讀得到、但沒有單：照常算（不跳過）', [r3.req_read_failed || 0, r3.fixed, /早退/.test(st('E01'))], [0, 1, true]);
}
{
  // 共用快取：別條規則先讀失敗把 cache.rows 記成 null，不可以當成「沒有單」
  const m = ready('18:01:10'); appr(m);
  const ev = m.sb.readSheetAsObjects(m.self.sh.events).rows.map((e) => { e.ts = m.sb.normCellTs(e.ts); return e; }), rec = m.sb.readSheetAsObjects(m.self.sh.approved).rows.slice(-1)[0], ro = m.sb.readSheetAsObjects(m.self.sh.roster).rows;
  const c = { rows: null }, x = m.sb.recomputeApprovalStatusOf(m.self, ev, ro, D, 'E01', rec, c);
  check('M07', '同批快取先被記成「讀失敗」：這裡自己再讀一次，狀態正確，也把快取補好', [x.newStatusText, Array.isArray(c.rows)], ['第二段上班忘刷卡', true]);
}

console.log('\n════ N 兩個 Apps Script 檔新舊交錯 ════');
{
  // 子行程：把其中一個檔換成改動前的（strip-wrong-key 還原＝c06eacb），跑同一個流程
  const { execFileSync } = require('child_process'), strip = require('./helpers/strip-wrong-key');
  const mix = (oldFiles) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-mix-'));
    fs.cpSync(path.join(ROOT, 'apps-script'), path.join(dir, 'apps-script'), { recursive: true });
    for (const [f, k] of [['Requests.gs', 'requests'], ['Code.gs', 'code']]) if (oldFiles.includes(f)) fs.writeFileSync(path.join(dir, 'apps-script', f), strip[k](fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8')));
    const o = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'wrong-key-mix-run.js')], { env: Object.assign({}, process.env, { GS_ROOT: dir }), encoding: 'utf8' });
    fs.rmSync(dir, { recursive: true, force: true });
    return JSON.parse(o);
  };
  const old = mix(['Requests.gs', 'Code.gs']), all = mix([]);
  check('N01', '兩個都新：按錯 17:59、18:01 都收、核得過、沒有早退', all.map((x) => [x.sub, x.ok, /早退/.test(x.st)]), [['ok', true, false], ['ok', true, false]]);
  check('N02', 'Requests.js 新、程式碼.js 舊：整條自動不啟用，跟改動前逐字一樣', mix(['Code.gs']), old);
  check('N03', 'Requests.js 舊、程式碼.js 新：跟改動前逐字一樣', mix(['Requests.gs']), old);
  check('N04', '（對照）改動前：核不過，所以不會寫出早退', old.map((x) => x.ok), [false, false]);
}
done();
