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
  const seg = (rows) => m.sb.reqSegsWithMiss_([{ inMs: T(D + 'T10:00:00'), outMs: T(D + 'T17:59:00') }, { inMs: null, outMs: T(D + 'T22:02:00') }], rows, D).map((x) => [x.inMs, x.outMs].map((t) => (t == null ? '？' : m.sb.reqOtPunchHm_(t))).join('–')).join('、');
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
const no = (id, desc, ev, a, b, want, pre) => { const m = world(ev); if (pre) pre(m); const r = brk(m, a, b); check(id, desc, [res(r), r.message || ''].join('｜').replace(/｜$/, ''), want); };
no('E01', '只有 10:00–17:59 一段、後面沒有孤單下班卡', cards('10:00 in', '17:59:53 out'), '14:30', '18:00', 'bad_time｜休息時間要在 10:00 上班到 17:59 下班之間');
no('E02', '17:59 真的下班、20:00 才又回來（漏打上班）', WRONG(), '14:30', '20:00', 'bad_time｜休息時間要在 10:00 上班到 17:59 下班之間');
no('E03', '回來時間差 16 分（18:15）→ 擋', WRONG(), '14:30', '18:15', 'bad_time｜休息時間要在 10:00 上班到 17:59 下班之間');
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

console.log('\n════ F 跨夜班 ════');
{
  const N = (w, z) => cards('18:00 in', w + ' out - ' + D1, z + ' out - ' + D1);
  const m = world(N('00:01:30', '04:00'));
  check('F01', '18:00 上班、22:00 下班漏打、00:00 回來按錯、04:00 下班 → 收，當天狀態標隔天', [res(brk(m, '22:00', '00:00')), info(m)], ['ok', { opts: 'break,both', spans: '18:00–22:00', punches: '18:00 in、00:01(+1) out、04:00(+1) out' }]);
  const reg = world(cards('18:00 in', '04:00 out - ' + D1)); brk(reg, '22:00', '00:00');
  check('F01b', '午夜後回來那段歸隔天＝跟一般跨夜休息單同一套（兩天的狀態都一樣）', [info(m).opts, info(m).spans, info(m, D1).opts, info(m, D1).spans], [info(reg).opts, info(reg).spans, info(reg, D1).opts, info(reg, D1).spans]);
  setSt(m, null, 'approved');
  check('F02', '核定 18:00–22:00：按錯的 00:01 不用原因，只問 04:00 那張（一般跨夜休息單也要問）', verdict(appr(m, P('18:00-22:00'), { sched_spans: P('18:00-04:00') })), 'need_diff_reason out04:00/22:00/360');
  const n = world(N('02:01', '05:30'));
  check('F03', '休息開始也在午夜後（00:30–02:00）→ 收', [res(brk(n, '00:30', '02:00')), info(n).spans, info(n, D1).spans], ['ok', '18:00–00:30(+1)', '02:00–05:30']);
  const k = world(cards('18:00 in', '23:58 out', '07:00 out - ' + D1));
  check('F04', '最後下班 07:00（過 06:00 算隔天的卡）→ 照舊擋', res(brk(k, '22:00', '00:00')), 'bad_time');
}

console.log('\n════ G 跨店、一天兩次按錯 ════');
{
  // 按錯的卡在別店：這家只有 10:00 上班＋22:02 下班，本來就在一段裡；別店那家自己沒有上班卡，都不是這種日子
  const a = world(cards('10:00 in'), { peers: { PB: { roster: [ME], events: cards('17:59:53 out', '22:02 out') } } });
  check('G01', '按錯的卡在別店 → 這家照舊（只有上班卡，休息收；狀態不合併別店的卡）', [res(brk(a)), info(a).spans], ['ok', '10:00–14:30、18:00–？']);
  const m = ready(), pr = (start, end, peer) => m.sb.reqOtPunchProbs_(D, [{ start, end }], [{ inMs: T(D + 'T10:00:00'), outMs: T(D + 'T18:03:00') }, { inMs: null, outMs: T(D + 'T22:02:00') }],
    [{ kind: 'miss', miss_type: 'break', start: '18:00', end: '14:30', status: 'approved' }], '測試一', peer || []).length;
  check('G02', '加班佐證：本店 14:00–14:30、21:30–22:00 有打卡；休息中 15:00–16:00 沒有', [pr('14:00', '14:30'), pr('21:30', '22:00'), pr('15:00', '16:00')], [0, 0, 1]);
  const ev = (...x) => x.map(([hm, type]) => ({ ts: D + 'T' + hm + ':00+08:00', type, status: 'ok', store: 'PB' }));
  check('G03', '休息那段人在別店（peer_cards）→ 照別店的打卡認', [pr('15:00', '16:00', ev(['14:50', 'in'], ['16:10', 'out'])), pr('15:00', '16:00', ev(['14:50', 'in'], ['15:10', 'out']))], [0, 1]);
  check('G04', '別店同樣按錯：本店的休息單不拿去補別店的卡', pr('19:00', '20:00', ev(['10:00', 'in'], ['18:03', 'out'], ['22:02', 'out'])) + pr('15:00', '16:00', ev(['10:00', 'in'], ['18:03', 'out'])), 0);
  const w = world(cards('09:00 in', '14:01 out', '17:58 out', '21:00 out'));
  check('G05', '一天按錯兩次：照時間一張一張送都收', [res(brk(w, '12:00', '14:00')), res(brk(w, '16:00', '18:00')), info(w)], ['ok', 'ok', { opts: 'break,both', spans: '09:00–12:00、14:00–16:00、18:00–21:00', punches: '09:00 in、14:01 out、17:58 out、21:00 out' }]);
}
done();
