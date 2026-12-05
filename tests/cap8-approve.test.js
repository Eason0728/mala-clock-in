/* 休假日 8 小時：核定不能超過系統下班卡（2026-12-04 外部審查第 1 輪擋項 4，Cap10.gs capApproveCap8_，Requests.gs reqBindCheck_ 開頭呼叫）
 * 與兩句定案字串（鎖卡原因、核定擋下）。
 * 主管原話：「不可以補，休假日上限就是 8 小時，超過的不計」；「文字照這個，已鎖卡後班表改回維持不解除」＝
 *   鎖卡原因「今天是休假日，出勤上限 8 小時（含已核准請假、出差），系統在 HH:MM 幫你記了下班卡，超過的時數不計」
 *   核定擋下「休假日出勤上限 8 小時，核定不能超過系統下班卡 HH:MM」
 * 規則白話：開關 CAP8_REST_ON 恰為 '1'、核定有上班時段、本店那天有「8 小時日收的系統下班卡」（只照卡本身判：那一刻那天出勤含已核准請假／出差未滿 10 小時）
 *   → 任一核定時段結束晚於那張卡（取到分鐘）就擋。開關關＝跟主線（CAP8_BASE，預設 79c1b0e）逐位元組相同。拿不準（讀不到、配不成段的卡）不擋。
 *   第 3 輪（12/05 主管「休假日鎖卡兩題都選甲」＋審查第 2 輪擋項 1–3）：表單出差欄算進合計（整天出差也查）；那天沒有系統卡、班表穩定 H／R 也照合計擋（題 2 甲）；
 *   合計一律每項先換整數分鐘（別家 approved_hours×60 四捨五入），> 480 分＝擋。手算對照見「二之三」節首。
 * 手算對照（光復一般門市，不打卡休息；E01）：
 *   A1 休息日 10:00 上班、系統卡 18:00（8h）→ 核 10:00–18:30 擋「…18:00」；A2 核 10:00–18:15 擋（現行容差 30 分會過）；A3 核 10:00–18:00 照現行通過（8 小時）
 *   A4 REQ_BIND_FROM=off 核 10:00–20:00 擋（現行全放）；A5 上班日 10:00 上班、系統卡 20:00（10h）核 10:00–21:00（綁單關）照現行通過
 *   A6 10–14、15–19（系統卡 19:00＝4＋4）核到 19:15 擋；A7 跨午夜 20:00–04:00（8h）核到 04:30 擋「…04:00」
 *   A8 休息日 08–10 已核准請假 2h、10:00 上班、系統卡 16:00（2＋6＝8）核到 16:30 擋；上班日同樣請假、系統卡 18:00（2＋8＝10）不擋
 *   A9 央廚（休息帶 12–13）休息日 08:00 上班、系統卡 17:00 核到 17:30 擋、核到 17:00 通過
 * 用真函式跑（Code／Liff／Rest／Requests／Cap10）；名字一律假名、試算表 ID 全是假的。 */
'use strict';
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const { make, T, at, check, done, R, ROOT } = require('./helpers/gs-sandbox');
const BASE = process.env.CAP8_BASE || '79c1b0e';
const git = (f) => execFileSync('git', ['-C', ROOT, 'show', BASE + ':' + f], { encoding: 'utf8' });
const OLD = { cap: git('apps-script/Cap10.gs'), req: git('apps-script/Requests.gs') };
if (OLD.cap.indexOf('CAP8_REST_ON') >= 0) throw new Error('基準 ' + BASE + ' 已經有 8 小時日，CAP8_BASE 指錯');
const NEW = { cap: R('apps-script/Cap10.gs'), req: R('apps-script/Requests.gs') };
const N = Number(process.env.CAP8_AP_N) || 300;

const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const PEER_ME = { emp_id: 'P7', name: '測試一', key: 'PK', device_id: 'PD', active: 'TRUE' };
const HERE = Object.assign({ accuracy: 10 }, at(3));
const D = '2026-12-05', D2 = '2026-12-06', IDX = 6;   // T02 第 7 天
const OLDPUB = '2026-11-28T02:00:00.000Z';
const RQH = ['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'start', 'end', 'hours', 'miss_type', 'reason', 'attach_id', 'status', 'decided_at'];
const LOCK8 = (hm) => '今天是休假日，出勤上限 8 小時（含已核准請假、出差），系統在 ' + hm + ' 幫你記了下班卡，超過的時數不計';
const LOCK10 = (hm) => '今天出勤（含已核准請假、出差）已滿 10 小時，系統在 ' + hm + ' 幫你記了下班卡';
const APPR8 = (hm) => '休假日出勤上限 8 小時，核定不能超過系統下班卡 ' + hm;
const SUM8 = (n) => '休假日出勤上限 8 小時，這次核定合計 ' + n + ' 小時，請調整到 8 小時內';   // 主管 12/04「都照推薦」A：結束沒晚於系統卡、合計超過
const z = (v) => ('0' + v).slice(-2);
const hmOf = (ms) => { const x = new Date(ms + 8 * 3600000); return z(x.getUTCHours()) + ':' + z(x.getUTCMinutes()); };
const isoT = (ms) => { const x = new Date(ms + 8 * 3600000); return x.getUTCFullYear() + '-' + z(x.getUTCMonth() + 1) + '-' + z(x.getUTCDate()) + 'T' + hmOf(ms) + ':00'; };

function schedOf(cells, emp) {
  const row = []; for (let i = 0; i < 28; i++) row.push(cells[i] || { t: '' });
  return { start: '2026-11-29', shifts: [{ id: 'N', name: 'N', start: '08:00', end: '17:00', break_min: 0 }], rows: [{ emp_id: emp || 'E01', name: '測試一', cells: row }] };
}
const H = { [IDX]: { t: 'H' } }, R_ = { [IDX]: { t: 'R' } }, W = { [IDX]: { t: 'W', s: 'N' } }, G = { [IDX]: { t: 'L', l: '國' } };

/** 世界：o.cap／o.req＝要載的 Cap10、Requests 原文（基準或新版）；o.sched＝格子（null＝沒有 sched_pub 分頁）；o.ev＝打卡；o.sys＝要預先放的系統卡時間（台北字串） */
function world(now, o) {
  o = o || {};
  const props = Object.assign({ REST_CAP_ON: '1', CAP8_REST_ON: '1' }, o.props || {});
  Object.keys(props).forEach((k) => { if (props[k] === undefined) delete props[k]; });
  const m = make({ now: T(now), props, self: { roster: [ME], events: o.ev || [] }, peers: o.peers, config: o.config });
  if (o.req) m.run(o.req);
  m.run(o.cap || NEW.cap);
  m.sb.REST_PEERS_ = (m.sb.REST_PEERS_ || []).filter((p) => p.ss !== 'SELF').concat([{ code: 'gf', ss: 'SELF' }]).concat(o.badPeer ? [{ code: 'zz', ss: 'GONE' }] : []);
  if (o.sched !== null) {
    const sh = m.self.insertSheet('sched_pub');
    sh.appendRow(['store', 'period', 'seq', 'data', 'last_op', 'updated_at']);
    sh.appendRow(['', 'T02', 1, JSON.stringify(schedOf(o.sched || {})), 'op', o.updated || OLDPUB]);
  }
  if (o.hol) { const sh = m.self.insertSheet('payroll_holiday'); sh.appendRow(['ym', 'red_days', 'note', 'dates', 'store']); sh.appendRow(['2026-12', 9, '', o.hol, '']); }
  const rq = m.self.insertSheet('requests'); rq.appendRow(RQH);
  (o.reqs || []).forEach((r, i) => rq.appendRow(['r' + (i + 1), '', 'E01', '測試一', r[0], r[1], r[0] === 'leave' ? '特休假' : '', r[2], r[3], r[4], '', '', '', 'approved', r[5] || '2026-12-04T20:00:00+08:00']));
  (o.sys || []).forEach((t) => addSys(m.self, t));
  return m;
}
function addSys(bk, t) {
  const v = bk.sh.events.values;
  if (v[0].indexOf('source') < 0) v[0].push('source');
  const row = [t + '+08:00', 'E01', 'out', '', '', '', '', 'system', '', 'ok', ''];
  while (row.length < v[0].length - 1) row.push('');
  row[v[0].indexOf('source')] = 'system_cap';
  v.push(row);
}
const approve = (m, periods, extra) => m.sb.reqMgrApproveHome_(Object.assign({ mgr_key: 'AK', acting_name: '王主管', date: D, emp_id: 'E01', periods, diff_reason: '測試' }, extra || {}));
const brief = (r) => r && { ok: r.ok, error: r.error || null, message: r.ok ? null : r.message, h: r.approved_hours === undefined ? null : r.approved_hours };
const P = (s, e) => ({ start: s, end: e });
const status = (m) => m.sb.handleLiffStatus_({ id_token: 'TOK_U1' }).cap;
const sysList = (m) => m.self.sh.events.values.filter((r) => r.indexOf('system_cap') >= 0).map((r) => String(r[0]).slice(5, 16).replace('T', ' '));

console.log('════ 一、兩句定案字串 ════');
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  const m = world(D + 'T18:04:00', { ev, sched: H });
  const s = status(m);
  check('S01', '休息日 10:00 上班、18:04 開頁：鎖卡原因照定案原文（HH:MM＝18:00）', [s.locked, s.sys_hm, s.reason], [true, '18:00', LOCK8('18:00')]);
  const po = m.sb.handleLiffPunch_(Object.assign({ id_token: 'TOK_U1', type: 'out', confirm_same: true }, HERE));
  check('S02', '鎖住後按下班：擋下的原因同一句', [po.status, po.reason], ['cap_locked', LOCK8('18:00')]);
  check('S03', '例假 R 同一句', status(world(D + 'T18:04:00', { ev, sched: R_ })).reason, LOCK8('18:00'));
  check('S04', '上班日 W：20:05 鎖在 20:00、字句跟改版前逐字相同（10 小時那句）', status(world(D + 'T20:05:00', { ev, sched: W })).reason, LOCK10('20:00'));
  check('S05', '開關關：休息日 20:05 → 10 小時那句', status(world(D + 'T20:05:00', { ev, sched: H, props: { CAP8_REST_ON: undefined } })).reason, LOCK10('20:00'));
  // 跨日：系統卡 12/5 18:00、隔天 03:00 開頁（還鎖到 05:00）→ HH:MM 前面照 10 小時那套加「月/日 」
  const m2 = world(D + 'T18:04:00', { ev, sched: H }); status(m2); m2.setNow(D2 + 'T03:00:00');
  check('S06', '跨日開頁：時間前加「12/5 」（跟 10 小時同一套），其餘一字不改', status(m2).reason, LOCK8('12/5 18:00'));
  const src = NEW.cap;
  check('S07', '原始碼：鎖卡句兩段原文都在（中間只插系統卡時間）', [src.indexOf("'今天是休假日，出勤上限 8 小時（含已核准請假、出差），系統在 ' + sysHm + ' 幫你記了下班卡，超過的時數不計'") >= 0], [true]);
  check('S08', '原始碼：核定擋下兩句原文都在（結束晚於系統卡／合計超過）', [src.indexOf("'休假日出勤上限 8 小時，核定不能超過系統下班卡 ' + capHm_(d.sys)") >= 0, src.indexOf("'休假日出勤上限 8 小時，這次核定合計 ' + String(Math.ceil(sum / 360000 - 1e-9) / 10) + ' 小時，請調整到 8 小時內'") >= 0], [true, true]);
}

console.log('\n════ 二、核定檢查（手算對照）════');
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  const ot = (s, e, h) => [['ot', D, s, e, h]];
  const w = (o) => world(D2 + 'T12:00:00', Object.assign({ ev, sched: H, sys: [D + 'T18:00:00'] }, o || {}));
  const a1 = approve(w({ reqs: ot('10:00', '18:30', 8.5) }), [P('10:00', '18:30')], { sched_day: 'H' });
  check('A01', '休息日、系統卡 18:00、已核准加班 10–18:30，核 10:00–18:30 → 擋，字句照定案', [a1.ok, a1.error, a1.message, a1.probs], [false, 'cap8_over', APPR8('18:00'), [{ rule: 'cap8_over', text: APPR8('18:00') }]]);
  check('A02', '核 10:00–18:15（現行容差 30 分會過）→ 擋', brief(approve(w({ reqs: ot('10:00', '18:15', 8.25) }), [P('10:00', '18:15')], { sched_day: 'H' })), { ok: false, error: 'cap8_over', message: APPR8('18:00'), h: null });
  check('A02b', '核 10:00–18:01（多 1 分）→ 擋', brief(approve(w(), [P('10:00', '18:01')], { sched_day: 'H' })).error, 'cap8_over');
  check('A03', '核 10:00–18:00（剛好 8 小時）→ 照現行通過', brief(approve(w({ reqs: ot('10:00', '18:00', 8) }), [P('10:00', '18:00')], { sched_day: 'H' })), { ok: true, error: null, message: null, h: 8 });
  check('A04', 'REQ_BIND_FROM=off（綁單全關）核 10:00–20:00、沒有單 → 照樣擋', brief(approve(w({ props: { REQ_BIND_FROM: 'off' } }), [P('10:00', '20:00')])), { ok: false, error: 'cap8_over', message: APPR8('18:00'), h: null });
  {
    const m = w({ props: { REQ_BIND_FROM: 'off' } }), before = JSON.stringify(m.self.sh.approved.values);
    const r = approve(m, [P('10:00', '18:30')], { dry_run: true });
    check('A05', '核定前檢查（dry_run）也擋同一句、什麼都不寫', [r.ok, r.error, r.message, JSON.stringify(m.self.sh.approved.values) === before], [false, 'cap8_over', APPR8('18:00'), true]);
  }
  {
    const m = w({ props: { REQ_BIND_FROM: 'off' } });
    approve(m, [P('10:00', '19:00')]);
    check('A06', '被擋：approved 分頁沒有新列', m.self.sh.approved.values.length, 1);
  }
  const wW = world(D2 + 'T12:00:00', { ev, sched: W, sys: [D + 'T20:00:00'], props: { REQ_BIND_FROM: 'off' } });
  check('A07', '上班日、系統卡 20:00（10 小時日收的），綁單關核 10:00–21:00 → 照現行通過（這道只管休假日）', brief(approve(wW, [P('10:00', '21:00')])), { ok: true, error: null, message: null, h: 11 });
  const two = world(D2 + 'T12:00:00', { ev: [[D + 'T10:00:00', 'E01', 'in'], [D + 'T14:00:00', 'E01', 'out'], [D + 'T15:00:00', 'E01', 'in']], sched: H, sys: [D + 'T19:00:00'], props: { REQ_BIND_FROM: 'off' } });
  check('A08', '兩段 10–14、15–（系統卡 19:00＝4＋4）：核 10–14、15–19:15 → 擋 19:00', brief(approve(two, [P('10:00', '14:00'), P('15:00', '19:15')])).message, APPR8('19:00'));
  check('A08b', '同上核 10–14、15–19 → 通過', brief(approve(two, [P('10:00', '14:00'), P('15:00', '19:00')])).ok, true);
  const night = world('2026-12-07T12:00:00', { ev: [[D + 'T20:00:00', 'E01', 'in']], sched: H, sys: [D2 + 'T04:00:00'], props: { REQ_BIND_FROM: 'off' } });
  check('A09', '跨午夜 20:00 上班、隔天系統卡 04:00：核 20:00–04:30 → 擋「04:00」', brief(approve(night, [P('20:00', '04:30')])).message, APPR8('04:00'));
  check('A09b', '同上核 20:00–04:00 → 通過', brief(approve(night, [P('20:00', '04:00')])).ok, true);
  check('A10', '例假 R 一樣擋', brief(approve(world(D2 + 'T12:00:00', { ev, sched: R_, sys: [D + 'T18:00:00'], props: { REQ_BIND_FROM: 'off' } }), [P('10:00', '18:30')])).error, 'cap8_over');
  // 請假算進去
  const lv = [['leave', D, '08:00', '10:00', 2]];
  check('A11', '休息日 08–10 已核准請假 2h、10:00 上班、系統卡 16:00（2＋6＝8）：核 10:00–16:30 → 擋 16:00',
    brief(approve(world(D2 + 'T12:00:00', { ev, sched: H, reqs: lv, sys: [D + 'T16:00:00'], props: { REQ_BIND_FROM: 'off' } }), [P('10:00', '16:30')])).message, APPR8('16:00'));
  check('A12', '上班日同樣請假 2h、系統卡 18:00（2＋8＝10，10 小時日收的）：核 10:00–18:30 → 不是這道擋',
    brief(approve(world(D2 + 'T12:00:00', { ev, sched: W, reqs: lv, sys: [D + 'T18:00:00'], props: { REQ_BIND_FROM: 'off' } }), [P('10:00', '18:30')])).error === 'cap8_over', false);
  const CF = { NO_PUNCH_BREAK_START: '12:00', NO_PUNCH_BREAK_END: '13:00' };
  const cf = world(D2 + 'T12:00:00', { ev: [[D + 'T08:00:00', 'E01', 'in']], sched: H, sys: [D + 'T17:00:00'], config: CF, props: { REQ_BIND_FROM: 'off' } });
  check('A13', '央廚（休息帶 12–13）休息日 08:00 上班、系統卡 17:00：核 08:00–17:30 → 擋 17:00', brief(approve(cf, [P('08:00', '17:30')])).message, APPR8('17:00'));
  check('A13b', '同上核 08:00–12:00＋13:00–17:00（避開休息帶）→ 通過', brief(approve(cf, [P('08:00', '12:00'), P('13:00', '17:00')])).ok, true);
  check('A13c', '同上核 08:00–17:00 一段（跨休息帶，核定時數 9＝薪資照付 9）→ 擋，結束沒晚於系統卡 → 新句「合計 9 小時」', brief(approve(cf, [P('08:00', '17:00')])), { ok: false, error: 'cap8_over', message: SUM8('9'), h: null });
  check('A14', '整天請假（沒有上班時段）→ 這道不看', (() => { const r = approve(w({ props: { REQ_BIND_FROM: 'off' } }), [], { leave_type: '特休假', leave_hours: 8 }); return r.error === 'cap8_over'; })(), false);
}

console.log('\n════ 二之二、多段合計超過 8 小時（2026-12-04 驗收補：各段都沒超過系統卡、但合計超過）════');
{
  const w = (ev, sys, o) => world(D2 + 'T12:00:00', Object.assign({ ev, sched: H, sys, props: { REQ_BIND_FROM: 'off' } }, o || {}));
  const ev2 = (o1, i2) => [[D + 'T10:00:00', 'E01', 'in'], [D + 'T' + o1 + ':00', 'E01', 'out'], [D + 'T' + i2 + ':00', 'E01', 'in']];
  check('C01', '10:00–14:45＋15:00–19:00、系統卡 19:00，核 8.75 小時（綁單關）→ 擋，新句（8.75 進位到 8.8）',
    brief(approve(w(ev2('14:45', '15:00'), [D + 'T19:00:00']), [P('10:00', '14:45'), P('15:00', '19:00')])), { ok: false, error: 'cap8_over', message: SUM8('8.8'), h: null });
  check('C01b', '同上但第二段核到 19:15（晚於系統卡）→ 舊句（結束晚於系統卡優先）', brief(approve(w(ev2('14:45', '15:00'), [D + 'T19:00:00']), [P('10:00', '14:45'), P('15:00', '19:15')])).message, APPR8('19:00'));
  check('C02', '10:00–14:00＋15:00–19:00 合計剛好 8 → 通過', brief(approve(w(ev2('14:00', '15:00'), [D + 'T19:00:00']), [P('10:00', '14:00'), P('15:00', '19:00')])), { ok: true, error: null, message: null, h: 8 });
  check('C03', '10:00–14:01＋15:00–19:00 合計 8 小時 1 分 → 擋，N 無條件進位顯示 8.1（不會顯示 8）', brief(approve(w(ev2('14:01', '15:00'), [D + 'T19:00:00']), [P('10:00', '14:01'), P('15:00', '19:00')])).message, SUM8('8.1'));
  const lvT = [['leave', D, '08:00', '10:00', 2]], lvH = [['leave', D, '', '', 2]];
  check('C04', '已核准請假 08–10（2h）＋核 10:00–16:30（6.5）、系統卡 16:30 → 合計 8.5 擋', brief(approve(w([[D + 'T10:00:00', 'E01', 'in']], [D + 'T16:30:00'], { reqs: lvT }), [P('10:00', '16:30')])).message, SUM8('8.5'));
  check('C04b', '同上但請假只填時數 2h（沒有時段）→ 照單上時數算，一樣擋', brief(approve(w([[D + 'T10:00:00', 'E01', 'in']], [D + 'T16:30:00'], { reqs: lvH }), [P('10:00', '16:30')])).error, 'cap8_over');
  check('C04c', '請假 2h＋核 10:00–16:00（6）＝8 → 通過', brief(approve(w([[D + 'T10:00:00', 'E01', 'in']], [D + 'T16:30:00'], { reqs: lvT }), [P('10:00', '16:00')])).ok, true);
  check('C04d', '請假時段跟核定時段重疊（10–12 請假、核 10:00–16:30）→ 重疊只算一次：6.5 → 通過（重疊另由綁單規則管）',
    brief(approve(w([[D + 'T10:00:00', 'E01', 'in']], [D + 'T16:30:00'], { reqs: [['leave', D, '10:00', '12:00', 2]] }), [P('10:00', '16:30')])).error === 'cap8_over', false);
  const night = (o1, i2) => world('2026-12-07T12:00:00', { ev: [[D + 'T20:00:00', 'E01', 'in'], [D + 'T' + o1 + ':00', 'E01', 'out'], [D + 'T' + i2 + ':00', 'E01', 'in']], sched: H, sys: [D2 + 'T04:30:00'], props: { REQ_BIND_FROM: 'off' } });
  check('C05', '跨日兩段 20:00–23:00＋23:30–04:30（系統卡隔天 04:30）合計 8 → 通過', brief(approve(night('23:00', '23:30'), [P('20:00', '23:00'), P('23:30', '04:30')])).ok, true);
  check('C05b', '跨日兩段 20:00–23:15＋23:30–04:30 合計 8.25 → 擋（新句，進位 8.3）', brief(approve(night('23:15', '23:30'), [P('20:00', '23:15'), P('23:30', '04:30')])).message, SUM8('8.3'));
  check('C06', '開關關：同 C01 → 照現行通過', brief(approve(w(ev2('14:45', '15:00'), [D + 'T19:00:00'], { props: { REQ_BIND_FROM: 'off', CAP8_REST_ON: undefined } }), [P('10:00', '14:45'), P('15:00', '19:00')])).ok, true);
  {
    // 同一次核定共用讀到的資料：同一份申請表陣列連叫三次 reqBindCheck_ → 打卡紀錄只讀一次、申請表一次都不另讀
    const m = w([[D + 'T10:00:00', 'E01', 'in']], [D + 'T18:00:00']);
    let nCard = 0, nReq = 0; const oc = m.sb.capApproveCard_, orq = m.sb.capReqRows_;
    m.sb.capApproveCard_ = function () { nCard++; return oc.apply(null, arguments); }; m.sb.capReqRows_ = function () { nReq++; return orq.apply(null, arguments); };
    const rows = m.sb.reqRows_(m.self), per = [{ startMs: T(D + 'T10:00:00'), endMs: T(D + 'T18:30:00') }];
    const rs = [0, 1, 2].map(() => m.sb.reqBindCheck_(m.self, 'E01', D, 8.5, per, [], null, { rows, name: '測試一' }).error);
    const n3 = nCard, q3 = nReq;
    const r4 = m.sb.reqBindCheck_(m.self, 'E01', D, 8.5, per, [], null, { rows: m.sb.reqRows_(m.self), name: '測試一' }).error;
    check('C07', '同一份申請表連叫三次：三次都擋、核定檢查讀資料只一次、不另讀申請表；換一份（下一次核定）重讀', [rs, n3, q3, r4, nCard], [['cap8_over', 'cap8_over', 'cap8_over'], 1, 0, 'cap8_over', 2]);
  }
}

console.log('\n════ 二之三、第 3 輪（12/05 審查第 2 輪擋項 1、2、3＋主管「休假日鎖卡兩題都選甲」題 2 甲）════');
/* 手算對照（整數分鐘口徑：每一項先換成整數分鐘再加，> 480 分＝擋；N＝分鐘÷60 無條件進位到小數一位）
 *   T01 休息日、系統卡 18:00，核 10:00–18:00（480）＋表單出差欄 1h（60）＝540 → 擋「合計 9」（舊頭寫入 9）
 *   T02 同上改整天出差：沒有時段、出差欄 9h（540）→ 擋「合計 9」（舊頭判卡前就放行）
 *   T05 已核准出差單 10–11（1h）＋表單出差欄 1h＋核 11:00–18:00（420）：出差欄有時數＝出差單不另加 → 420＋60＝480 過；出差欄 1.5 → 510 擋「8.5」
 *   Q01 兩店都 H：別家 06:00–10:01 已核定 4.02（＝241 分）＋本店核 11:01–15:00（239）＝480 → 過（舊頭 239＋4.02×60＝480.2 誤擋「8.1」）
 *   Q02 同上本店核 11:00–15:00（240）＝481 → 擋「8.1」
 *   O1 先核有系統卡的店 B（10:00–15:00＝300，A 還沒核定）→ 過；再核沒系統卡的店 A（06:00–09:30＝210）＋B 已核定 5（300）＝510 → 擋「8.5」（舊頭 A 直接寫入）
 *   O2 先核 A（210，B 還沒核定）→ 過；再核 B（300）＋A 已核定 3.5（210）＝510 → 擋「8.5」
 *   N01 休息日沒有系統卡（自己 10:01 上班、18:02 下班）核 10:01–18:02（481）→ 擋「8.1」；N02 核 10:02–18:02（480）→ 過
 *   N03 上班日 W 核 10:00–19:00 → 不是這道擋；N05 班表在上班卡前不到 20 分才發布（不穩定）→ 不擋；剛好 20 分 → 擋 */
{
  const off = { REQ_BIND_FROM: 'off' };
  const w = (o) => world(D2 + 'T12:00:00', Object.assign({ sched: H, props: off }, o || {}));
  const ev10 = [[D + 'T10:00:00', 'E01', 'in']];
  // ①出差欄
  check('T01', '休息日、系統卡 18:00：核 10:00–18:00＋表單出差欄 1h → 合計 9 擋（新句）、不寫',
    (() => { const m = w({ ev: ev10, sys: [D + 'T18:00:00'] }); const r = approve(m, [P('10:00', '18:00')], { leaves: [{ type: '出差', hours: 1 }] }); return [brief(r), m.self.sh.approved.values.length]; })(),
    [{ ok: false, error: 'cap8_over', message: SUM8('9'), h: null }, 1]);
  check('T01b', '同上出差欄 0.5h（核 10:00–17:30＋0.5＝8）→ 過、寫 8', brief(approve(w({ ev: ev10, sys: [D + 'T18:00:00'] }), [P('10:00', '17:30')], { leaves: [{ type: '出差', hours: 0.5 }] })), { ok: true, error: null, message: null, h: 8 });
  check('T02', '同上改整天出差（沒有時段、出差欄 9h）→ 擋「合計 9」', brief(approve(w({ ev: ev10, sys: [D + 'T18:00:00'] }), [], { leaves: [{ type: '出差', hours: 9 }] })), { ok: false, error: 'cap8_over', message: SUM8('9'), h: null });
  check('T03', '休息日沒有系統卡、沒有打卡：整天出差 9h → 擋（題 2 甲）', brief(approve(w({ ev: [] }), [], { leaves: [{ type: '出差', hours: 9 }] })), { ok: false, error: 'cap8_over', message: SUM8('9'), h: null });
  check('T03b', '同上整天出差 8h → 過、寫 8', brief(approve(w({ ev: [] }), [], { leaves: [{ type: '出差', hours: 8 }] })), { ok: true, error: null, message: null, h: 8 });
  check('T04', '上班日 W 整天出差 9h → 不是這道擋（寫 9）', brief(approve(w({ ev: [], sched: W }), [], { leaves: [{ type: '出差', hours: 9 }] })), { ok: true, error: null, message: null, h: 9 });
  const tripReq = [['trip', D, '10:00', '11:00', 1]];
  check('T05', '已核准出差單 10–11（1h）＋出差欄 1h＋核 11:00–18:00：出差單不重算 → 480 過',
    brief(approve(w({ ev: [[D + 'T11:00:00', 'E01', 'in']], sys: [D + 'T18:00:00'], reqs: tripReq }), [P('11:00', '18:00')], { leaves: [{ type: '出差', hours: 1 }] })), { ok: true, error: null, message: null, h: 8 });
  check('T05b', '同上出差欄 1.5h → 510 擋「8.5」', brief(approve(w({ ev: [[D + 'T11:00:00', 'E01', 'in']], sys: [D + 'T18:00:00'], reqs: tripReq }), [P('11:00', '18:00')], { leaves: [{ type: '出差', hours: 1.5 }] })).message, SUM8('8.5'));
  check('T05c', '出差欄沒填（只有出差單 1h）＋核 11:00–18:00 → 照舊算出差單 480 過；核到 18:00 再加出差欄 0（只註記）一樣過',
    [brief(approve(w({ ev: [[D + 'T11:00:00', 'E01', 'in']], sys: [D + 'T18:00:00'], reqs: tripReq }), [P('11:00', '18:00')])).ok,
     brief(approve(w({ ev: [[D + 'T11:00:00', 'E01', 'in']], sys: [D + 'T18:00:00'], reqs: tripReq }), [P('11:00', '18:00')], { leaves: [{ type: '出差', hours: '' }] })).ok], [true, true]);

  // ③取整口徑（跨店）
  const pApp = (h, per) => [[D, 'P7', '測試一', per, h, '', '別家主管', '', '', '']];
  const crossB = (peerAppr, peerEv) => {
    const m = world(D + 'T15:04:00', { ev: [[D + 'T11:00:00', 'E01', 'in']], sched: H, props: off,
      peers: { PEER1: { roster: [PEER_ME], events: peerEv, approved: peerAppr } } });
    const s = status(m); m.setNow(D2 + 'T12:00:00');
    return { m, sys: sysList(m), reason: s.reason };
  };
  {
    const x = crossB(pApp(4.02, '06:00-10:01'), [[D + 'T06:00:00', 'P7', 'in'], [D + 'T10:01:00', 'P7', 'out']]);
    check('Q00', '前提：別家 06:00–10:01（取整 4h）＋本店 11:00 上班 → 本店 15:00 收（8 小時那句）', [x.sys, x.reason], [['12-05 15:00'], LOCK8('15:00')]);
    check('Q01', '別家已核定 4.02（06:00–10:01）＋本店核 11:01–15:00（3.98）＝正好 8 → 過', brief(approve(x.m, [P('11:01', '15:00')])), { ok: true, error: null, message: null, h: 3.98 });
  }
  check('Q02', '同上本店核 11:00–15:00（4）＝8 小時 1 分 → 擋「8.1」', brief(approve(crossB(pApp(4.02, '06:00-10:01'), [[D + 'T06:00:00', 'P7', 'in'], [D + 'T10:01:00', 'P7', 'out']]).m, [P('11:00', '15:00')])).message, SUM8('8.1'));
  check('Q03', '三家店各 2.67（160 分×2）＋本店 160 分＝480 → 過（每項先換整數分鐘，店數多也不累積誤差）',
    (() => {
      const m = world(D2 + 'T12:00:00', { ev: [[D + 'T13:00:00', 'E01', 'in'], [D + 'T15:40:00', 'E01', 'out']], sched: H, props: off,
        peers: { PEER1: { roster: [PEER_ME], events: [], approved: pApp(2.67, '06:00-08:40') }, PEER2: { roster: [Object.assign({}, PEER_ME, { emp_id: 'P8' })], events: [], approved: [[D, 'P8', '測試一', '09:00-11:40', 2.67, '', '別家主管', '', '', '']] } } });
      m.sb.REST_PEERS_ = m.sb.REST_PEERS_.concat([{ code: 'p2', ss: 'PEER2' }].filter((p) => !m.sb.REST_PEERS_.some((q) => q.ss === p.ss)));
      return [brief(approve(m, [P('13:00', '15:40')])).ok, brief(approve(m, [P('13:00', '15:41')])).message];
    })(), [true, SUM8('8.1')]);

  // ②兩店先後（真的照順序：第一家寫進去的核定列，當成第二家讀到的別家核定）
  const toPeer = (row) => { const r = row.slice(); r[1] = 'P7'; return r; };
  {
    // 店 B（有系統卡）：別家 A 06:00–09:00 打卡、本店 10:00 上班 → 15:00 收
    const B = (peerAppr) => { const m = world(D + 'T15:04:00', { ev: ev10, sched: H, props: off, peers: { PEER1: { roster: [PEER_ME], events: [[D + 'T06:00:00', 'P7', 'in'], [D + 'T09:00:00', 'P7', 'out']], approved: peerAppr } } }); status(m); m.setNow(D2 + 'T12:00:00'); return m; };
    // 店 A（沒有系統卡）：本店 06:00–09:00 打卡；別家 B 10:00 上班、15:00 系統卡
    const A = (peerAppr) => world(D2 + 'T12:00:00', { ev: [[D + 'T06:00:00', 'E01', 'in'], [D + 'T09:00:00', 'E01', 'out']], sched: H, props: off,
      peers: { PEER1: { roster: [PEER_ME], events: [[D + 'T10:00:00', 'P7', 'in'], [D + 'T15:00:00', 'P7', 'out', 'ok', 'system']], approved: peerAppr } } });
    // 順序一：先 B 後 A
    const b1 = B([]), rb1 = approve(b1, [P('10:00', '15:00')]);
    const a1 = A([toPeer(b1.self.sh.approved.values[1])]), ra1 = approve(a1, [P('06:00', '09:30')]);
    check('O1', '先核有系統卡的 B（5h）→ 過；再核沒系統卡的 A 06:00–09:30（3.5）＋B 已核定 5 → 擋「8.5」、A 不寫',
      [brief(rb1), brief(ra1), a1.self.sh.approved.values.length], [{ ok: true, error: null, message: null, h: 5 }, { ok: false, error: 'cap8_over', message: SUM8('8.5'), h: null }, 1]);
    check('O1b', '同上 A 核 06:00–09:00（3）＋5＝8 → 過', brief(approve(A([toPeer(b1.self.sh.approved.values[1])]), [P('06:00', '09:00')])).ok, true);
    // 順序二：先 A 後 B
    const a2 = A([]), ra2 = approve(a2, [P('06:00', '09:30')]);
    const b2 = B([toPeer(a2.self.sh.approved.values[1])]), rb2 = approve(b2, [P('10:00', '15:00')]);
    check('O2', '先核 A 3.5（B 還沒核定）→ 過；再核 B 5＋A 已核定 3.5 → 擋「8.5」',
      [brief(ra2), brief(rb2)], [{ ok: true, error: null, message: null, h: 3.5 }, { ok: false, error: 'cap8_over', message: SUM8('8.5'), h: null }]);
  }

  // 題 2 甲：沒有系統卡的休假日
  const self2 = [[D + 'T10:01:00', 'E01', 'in'], [D + 'T18:02:00', 'E01', 'out']];
  check('N01', '休息日沒有系統卡（自己 10:01 上班、18:02 下班）核 10:01–18:02（8 小時 1 分）→ 擋「8.1」、不寫',
    (() => { const m = w({ ev: self2 }); return [brief(approve(m, [P('10:01', '18:02')])), m.self.sh.approved.values.length]; })(), [{ ok: false, error: 'cap8_over', message: SUM8('8.1'), h: null }, 1]);
  check('N02', '同上核 10:02–18:02（正好 8）→ 過', brief(approve(w({ ev: self2 }), [P('10:02', '18:02')])), { ok: true, error: null, message: null, h: 8 });
  check('N02b', '核定前檢查（dry_run）同一句', (() => { const r = approve(w({ ev: self2 }), [P('10:01', '18:02')], { dry_run: true }); return [r.ok, r.message]; })(), [false, SUM8('8.1')]);
  check('N03', '上班日 W 核 10:00–19:00 → 不是這道擋', brief(approve(w({ ev: self2, sched: W }), [P('10:00', '19:00')])).error === 'cap8_over', false);
  check('N04', '例假 R 一樣擋', brief(approve(w({ ev: self2, sched: R_ }), [P('10:01', '18:02')])).message, SUM8('8.1'));
  check('N04b', '國定假日 L國／格子空白 → 不擋', [brief(approve(w({ ev: self2, sched: G }), [P('10:00', '19:00')])).ok, brief(approve(w({ ev: self2, sched: {} }), [P('10:00', '19:00')])).ok], [true, true]);
  check('N05', '班表 09:51 才發布（上班卡 10:01 前不到 20 分，不穩定）→ 不擋（跟鎖卡同一套）', brief(approve(w({ ev: self2, updated: '2026-12-05T01:51:00.000Z' }), [P('10:01', '18:02')])).ok, true);
  check('N05b', '09:41 發布（剛好 20 分）→ 擋', brief(approve(w({ ev: self2, updated: '2026-12-05T01:41:00.000Z' }), [P('10:01', '18:02')])).error, 'cap8_over');
  check('N05c', '參考時刻取較早：09:45 發布、上班卡 10:10，核 09:50–18:00（8h10m，比上班卡早）→ 參考 09:50 不穩定 → 不擋；核 10:10–18:20 → 擋',
    [brief(approve(w({ ev: [[D + 'T10:10:00', 'E01', 'in'], [D + 'T18:20:00', 'E01', 'out']], updated: '2026-12-05T01:45:00.000Z' }), [P('09:50', '18:00')])).ok,
     brief(approve(w({ ev: [[D + 'T10:10:00', 'E01', 'in'], [D + 'T18:20:00', 'E01', 'out']], updated: '2026-12-05T01:45:00.000Z' }), [P('10:10', '18:20')])).error], [true, 'cap8_over']);
  check('N06', '收卡關著（REST_CAP_ON 沒設）→ 不擋', brief(approve(w({ ev: self2, props: { REQ_BIND_FROM: 'off', REST_CAP_ON: undefined } }), [P('10:01', '18:02')])).ok, true);
  check('N07', '班表讀不到（沒有 sched_pub 分頁）→ 不擋', brief(approve(w({ ev: self2, sched: null }), [P('10:01', '18:02')])).ok, true);
  {
    const r = approve(w({ ev: self2, badPeer: true }), [P('10:01', '18:02')]);
    check('N08', '有一家別店讀不到 → 放行、帶 cap8_note', [brief(r).ok, r.cap8_note], [true, 'peer_unread']);
  }
  check('N09', '那天有系統卡但是 10 小時日收的（班表後來改成 H）→ 照卡判、不走沒系統卡那條：核 10:00–20:00 不擋',
    brief(approve(w({ ev: ev10, sys: [D + 'T20:00:00'] }), [P('10:00', '20:00')])).error === 'cap8_over', false);
  check('N10', '整天請假（沒有時段、沒有出差時數）→ 這道不看', brief(approve(w({ ev: [] }), [], { leave_type: '特休假', leave_hours: 9 })).error === 'cap8_over', false);
  check('N11', '開關關：同 N01 → 照現行通過', brief(approve(w({ ev: self2, props: { REQ_BIND_FROM: 'off', CAP8_REST_ON: undefined } }), [P('10:01', '18:02')])).ok, true);
  {
    // 快取還是重發前的 H：先用快取判是 H → 略過快取重讀確認 → 已改成 W → 不擋（同鎖卡寫卡前那道）
    const m = w({ ev: self2 });
    check('N13a', '前提：快取熱了（第一次核 8 小時 1 分被擋）', brief(approve(m, [P('10:01', '18:02')])).error, 'cap8_over');
    const row = m.self.sh.sched_pub.values[1]; row[3] = JSON.stringify(schedOf(W));
    let nFresh = 0; const orr = m.sb.capRestSched_; m.sb.capRestSched_ = function (a, b, fresh) { if (fresh) nFresh++; return orr.apply(null, arguments); };
    check('N13', '班表改成 W（發布時間不變、快取還是 H）→ 重讀確認後不擋；重讀 1 次', [brief(approve(m, [P('10:01', '18:02')])).ok, nFresh], [true, 1]);
    const m2 = w({ ev: self2, sched: W }); let n2 = 0; const o2 = m2.sb.capRestSched_; m2.sb.capRestSched_ = function (a, b, fresh) { if (fresh) n2++; return o2.apply(null, arguments); };
    // 12/05 補修 1（速度）：參考時刻已過的核定，快取說不是 H／R 就停（只檢查、真的寫入都一樣，跟 9006570 同）；只有參考時刻還沒到的真寫入才重讀（R3）
    const d2 = brief(approve(m2, [P('10:00', '19:00')], { dry_run: true })).ok, nDry = n2;
    check('N13b', '上班日 W（參考時刻已過）：只檢查、真的寫入都是快取判不是 H／R 就停、不重讀', [d2, nDry, brief(approve(m2, [P('10:00', '19:00')])).ok, n2], [true, 0, true, 0]);
  }
  check('N12', '請假 2h（08–10）＋核 10:01–16:02（6h1m）＝8 小時 1 分 → 擋「8.1」', brief(approve(w({ ev: [[D + 'T10:01:00', 'E01', 'in'], [D + 'T16:02:00', 'E01', 'out']], reqs: [['leave', D, '08:00', '10:00', 2]] }), [P('10:01', '16:02')])).message, SUM8('8.1'));
}

console.log('\n════ 二之四、第 3 輪後（12/05 審查第 3 輪擋項 1–4，主管選甲：放行用要寫進去的時數、同一口徑、寫入當下讀最新）════');
/* 不變式：放行與否用「實際會寫進核定表的時數」、以同一個口徑（逐項換成整分鐘後加總）計算，真的寫入那一刻讀最新資料（不用快取的舊資料決定放行）。
 * 手算對照（光復一般門市、REQ_BIND_FROM=off、休息日 H、沒有系統卡＝乙，除另註）：
 *   R1 自己 10:00–17:55、核 10:00–17:55（475 分）＋出差欄 0.09h：寫入 approved_hours＝round2(475/60＋0.09)＝8.01 → round(8.01×60)＝481 → 擋「8.1」
 *      （舊頭 475＋round(5.4)＝480 放行、寫 8.01）；R1b 出差欄 0.08 → round2(7.9167＋0.08)＝8.00 → 480 過、寫 8
 *   R1c 同 R1 但有 8 小時日系統卡 18:00（甲）→ 一樣擋「8.1」
 *   R1d 別家反推：A 核 06:00–09:55（235）＋出差欄 0.08 → 寫 4.00；B 讀 4.00＝240＋本店 240＝480 過、本店 241＝481 擋「8.1」（A 自己檢查與 B 反推同一個 round(h×60)）
 *   R2 自己 10:00–14:55（295）＋三張已核准假 06:00–07:02、07:10–08:12、08:20–09:22（各存 1.03h＝61.8 分）：逐張換分鐘 62×3＝186 → 481 擋「8.1」
 *      （舊頭 round(185.4)＝185 → 480 放行）；R2b 核 10:00–14:54（294）＋186＝480 過、寫 4.9
 *   R3 12/4 14:00 只檢查 12/5 整天出差 9h（班表 W，快取熱了 W）→ 14:01 改發 12/5 為 H → 14:02 真的核 → 重讀班表 → 540 擋「9」（舊頭用 W 快取寫 9）；R3b 同流程出差 8h → 480 過、寫 8
 *   R4 A 自己 10:00–17:30（450）；別家 B 有一張待審假 08:00–09:00（1h）。A 先只檢查（暖 B 的申請表快取，裡面只有已核准＝沒有）→ B 核准那張假 → 60 秒內 A 真的核
 *      → 重讀 B 申請表 → 450＋60＝510 擋「8.5」（舊頭用快取寫 7.5）；R4b 同流程核 10:00–17:00（420＋60）＝480 過、寫 7
 *   補修（12/05 主管「體驗優先、影響薪資都要擋」）：R7 上班日 ≤480 真寫入不重讀班表、不讀 sched_pub、不開別家（同 9006570）；R6 參考時刻已過時快取與重讀同結果；
 *   R8 甲（系統卡 18:00）別家剛核准 1h 假：核 7.5 → 8.5 擋（舊頭寫 7.5）；R8b 核 7 → 8 過 */
{
  const off = { REQ_BIND_FROM: 'off' };
  const w = (o) => world(D2 + 'T12:00:00', Object.assign({ sched: H, props: off }, o || {}));
  const rows = (m) => m.self.sh.approved.values.length;
  const trip = (h) => ({ leaves: [{ type: '出差', hours: h }] });
  // ①出差欄：檢查用要寫進去的 approved_hours
  {
    const ev = [[D + 'T10:00:00', 'E01', 'in'], [D + 'T17:55:00', 'E01', 'out']];
    const m = w({ ev }), r = approve(m, [P('10:00', '17:55')], trip(0.09));
    check('R1', '沒有系統卡：核 10:00–17:55＋出差欄 0.09h（會寫 8.01）→ 擋「8.1」、不寫', [brief(r), rows(m)], [{ ok: false, error: 'cap8_over', message: SUM8('8.1'), h: null }, 1]);
    const m2 = w({ ev }), r2 = approve(m2, [P('10:00', '17:55')], trip(0.08));
    check('R1b', '對照：出差欄 0.08h（會寫 8.00＝剛好 480 分）→ 過、寫 8', [brief(r2), rows(m2)], [{ ok: true, error: null, message: null, h: 8 }, 2]);
    check('R1c', '有 8 小時日系統卡 18:00（甲）：核 10:00–17:55＋0.09h → 一樣擋「8.1」；0.08h → 過',
      [brief(approve(w({ ev: [[D + 'T10:00:00', 'E01', 'in']], sys: [D + 'T18:00:00'] }), [P('10:00', '17:55')], trip(0.09))).message,
       brief(approve(w({ ev: [[D + 'T10:00:00', 'E01', 'in']], sys: [D + 'T18:00:00'] }), [P('10:00', '17:55')], trip(0.08))).ok], [SUM8('8.1'), true]);
    // 別家反推：A 寫的值、B 讀回來的分鐘，跟 A 自己檢查時用的同一個數
    const a = w({ ev: [[D + 'T06:00:00', 'E01', 'in'], [D + 'T09:55:00', 'E01', 'out']] }), ra = approve(a, [P('06:00', '09:55')], trip(0.08));
    const row = a.self.sh.approved.values[1].slice(); row[1] = 'P7';
    const B = () => w({ ev: [[D + 'T10:00:00', 'E01', 'in'], [D + 'T14:01:00', 'E01', 'out']], peers: { PEER1: { roster: [PEER_ME], events: [], approved: [row] } } });
    check('R1d', 'A 核 235 分＋出差欄 0.08（寫 4.00）；B 讀回 240 分：本店 240 → 480 過、本店 241 → 擋「8.1」',
      [brief(ra).h, brief(approve(B(), [P('10:00', '14:00')])).ok, brief(approve(B(), [P('10:00', '14:01')])).message], [4, true, SUM8('8.1')]);
  }
  // ②有時段的假單：逐張換整數分鐘再加
  {
    const ev = [[D + 'T10:00:00', 'E01', 'in'], [D + 'T14:55:00', 'E01', 'out']];
    const lv3 = [['leave', D, '06:00', '07:02', 1.03], ['leave', D, '07:10', '08:12', 1.03], ['leave', D, '08:20', '09:22', 1.03]];
    const m = w({ ev, reqs: lv3 }), r = approve(m, [P('10:00', '14:55')]);
    check('R2', '三張已核准假各 1.03h（61.8 分）＋核 10:00–14:55（295）：62×3＋295＝481 → 擋「8.1」、不寫', [brief(r), rows(m)], [{ ok: false, error: 'cap8_over', message: SUM8('8.1'), h: null }, 1]);
    check('R2b', '對照：核 10:00–14:54（294）＋186＝480 → 過、寫 4.9', brief(approve(w({ ev, reqs: lv3 }), [P('10:00', '14:54')])), { ok: true, error: null, message: null, h: 4.9 });
    const it = m.sb.capLeaveItems_(lv3.map((x) => ({ status: 'approved', kind: 'leave', emp_id: 'E01', date: D, start: x[2], end: x[3], hours: x[4], decided_at: '2026-12-04T20:00:00+08:00' })), ['E01'], '', [D], T(D2 + 'T12:00:00'));
    check('R2c', '鎖卡用的 capLeaveMs_（不給 perMin）跟原本一字不差：185.4 分；核定合計（perMin）186 分', [m.sb.capLeaveMs_(it, D, [], null, Infinity) / 60000, m.sb.capLeaveMs_(it, D, [], null, Infinity, true) / 60000], [185.4, 186]);
  }
  // ③④ 真的寫入讀最新（乙）
  const pubH = (m, at) => { const r = m.self.sh.sched_pub.values[1]; r[3] = JSON.stringify(schedOf(H)); r[5] = at; };
  const r3 = (h) => {
    const m = world('2026-12-04T14:00:00', { ev: [], sched: W, props: off });
    const dry = brief(approve(m, [], Object.assign({ dry_run: true }, trip(h))));
    pubH(m, '2026-12-04T06:01:00.000Z');                  // 14:01 改發成 H（相對 12/5 00:00 已穩定）
    m.setNow('2026-12-04T14:02:00');
    return { dry, real: brief(approve(m, [], trip(h))), rows: rows(m) };
  };
  check('R3', '12/4 14:00 只檢查（W 快取熱了）→ 14:01 改發 H → 14:02 真的核整天出差 9h → 重讀班表擋「9」、不寫', r3(9),
    { dry: { ok: true, error: null, message: null, h: 9 }, real: { ok: false, error: 'cap8_over', message: SUM8('9'), h: null }, rows: 1 });
  check('R3b', '對照：同流程整天出差 8h → 過、寫 8', r3(8).real, { ok: true, error: null, message: null, h: 8 });
  const r4 = (end, h) => {
    const m = w({ ev: [[D + 'T10:00:00', 'E01', 'in'], [D + 'T17:30:00', 'E01', 'out']], peers: { PEER1: { roster: [PEER_ME], events: [], approved: [] } } });
    const rq = m.peers.PEER1.insertSheet('requests'); rq.appendRow(RQH);
    rq.appendRow(['q1', '', 'P7', '測試一', 'leave', D, '特休假', '08:00', '09:00', 1, '', '', '', 'pending', '']);
    const dry = brief(approve(m, [P('10:00', end)], { dry_run: true }));   // 暖起 B 申請表快取（只收已核准＝空）
    const v = m.peers.PEER1.sh.requests.values[1]; v[13] = 'approved'; v[14] = '2026-12-06T12:00:20+08:00';
    m.setNow(D2 + 'T12:00:30');                                           // 快取 60 秒內
    return { dry, real: brief(approve(m, [P('10:00', end)])), rows: rows(m) };
  };
  check('R4', '別家剛核准 1h 假（快取還沒有）：A 真的核 10:00–17:30（7.5）→ 重讀別家申請表 → 合計 8.5 擋、不寫', r4('17:30'),
    { dry: { ok: true, error: null, message: null, h: 7.5 }, real: { ok: false, error: 'cap8_over', message: SUM8('8.5'), h: null }, rows: 1 });
  check('R4b', '對照：同流程核 10:00–17:00（7＋1＝8）→ 過、寫 7', r4('17:00').real, { ok: true, error: null, message: null, h: 7 });
  // 12/05 補修 1：上班日日常核定不能變慢——參考時刻已過、快取說 W：不重讀班表、不讀 sched_pub、不開別家試算表
  {
    const m = world(D2 + 'T12:00:00', { ev: [[D + 'T10:00:00', 'E01', 'in'], [D + 'T17:00:00', 'E01', 'out']], sched: W, props: off, peers: { PEER1: { roster: [PEER_ME], events: [], approved: [] } } });
    approve(m, [P('10:00', '17:00')], { dry_run: true });                      // 快取熱了（營運系統核定前會先試算）
    let nFresh = 0, nPub = 0, nOpen = 0;
    const orr = m.sb.capRestSched_; m.sb.capRestSched_ = function (a, b, fresh) { if (fresh) nFresh++; return orr.apply(null, arguments); };
    const og = m.self.getSheetByName; m.self.getSheetByName = (nm) => { if (nm === 'sched_pub') nPub++; return og(nm); };
    const oo = m.sb.SpreadsheetApp.openById; m.sb.SpreadsheetApp.openById = (id) => { if (id !== 'SELF') nOpen++; return oo(id); };
    const r = brief(approve(m, [P('10:00', '17:00')]));
    check('R7', '上班日 W 合計 420 分（≤480）真的寫入：班表重讀 0、讀 sched_pub 0、開別家試算表 0（跟 9006570 一樣）', [r.ok, r.h, nFresh, nPub, nOpen], [true, 7, 0, 0, 0]);
    const r2 = brief(approve(m, [P('10:00', '19:00')]));
    check('R7b', '同上核 10:00–19:00（540，上班日不歸這道管）：一樣 0／0／0、照現行通過', [r2.ok, nFresh, nPub, nOpen], [true, 0, 0, 0]);
  }
  {
    // 參考時刻已過時快取不會漏：18:30 快取熱了 W → 18:31 改發 H → 18:33 真的核（上班卡 10:00）。新發布要 10:00 前 20 分才穩定，所以重讀也是不擋＝照快取同結果
    const m = world(D + 'T18:30:00', { ev: [[D + 'T10:00:00', 'E01', 'in'], [D + 'T18:30:00', 'E01', 'out']], sched: W, props: off });
    approve(m, [P('10:00', '18:30')], { dry_run: true });
    const row = m.self.sh.sched_pub.values[1]; row[3] = JSON.stringify(schedOf(H)); row[5] = '2026-12-05T10:31:00.000Z';
    m.setNow(D + 'T18:33:00');
    let nFresh = 0; const orr = m.sb.capRestSched_; m.sb.capRestSched_ = function (a, b, fresh) { if (fresh) nFresh++; return orr.apply(null, arguments); };
    const r = brief(approve(m, [P('10:00', '18:30')])), nAp = nFresh;
    const freshSays = m.sb.capRestDayH_('', 'E01', D, T(D + 'T10:00:00'), true, {});
    check('R6', '快取 W、剛改發 H、參考時刻（10:00）已過：照快取不擋、不重讀；強制重讀判也是 10（新發布不穩定）＝同結果', [r.ok, nAp, freshSays], [true, 0, 10]);
  }
  // 12/05 補修 2：有系統卡（甲）讀別家申請表也要最新
  const r8 = (end) => {
    const m = w({ ev: [[D + 'T10:00:00', 'E01', 'in']], sys: [D + 'T18:00:00'], peers: { PEER1: { roster: [PEER_ME], events: [], approved: [] } } });
    const rq = m.peers.PEER1.insertSheet('requests'); rq.appendRow(RQH);
    rq.appendRow(['q1', '', 'P7', '測試一', 'leave', D, '特休假', '08:00', '09:00', 1, '', '', '', 'pending', '']);
    const dry = brief(approve(m, [P('10:00', end)], { dry_run: true }));
    const v = m.peers.PEER1.sh.requests.values[1]; v[13] = 'approved'; v[14] = '2026-12-06T12:00:20+08:00';
    m.setNow(D2 + 'T12:00:30');
    return { dry, real: brief(approve(m, [P('10:00', end)])), rows: rows(m) };
  };
  check('R8', '甲（系統卡 18:00）：別家剛核准 1h 假（快取還沒有）→ 真的核 10:00–17:30（7.5）重讀別家申請表 → 合計 8.5 擋、不寫', r8('17:30'),
    { dry: { ok: true, error: null, message: null, h: 7.5 }, real: { ok: false, error: 'cap8_over', message: SUM8('8.5'), h: null }, rows: 1 });
  check('R8b', '對照：同流程核 10:00–17:00（7＋1＝8）→ 過、寫 7', r8('17:00').real, { ok: true, error: null, message: null, h: 7 });
  check('R5', '只檢查（dry_run）結束後旗標歸 false（mini 全域變數跨請求不殘留）', (() => { const m = w({ ev: [] }); approve(m, [P('10:00', '12:00')], { dry_run: true }); return m.run('CAP8_AP_DRY_'); })(), false);
}

console.log('\n════ 三、邊界：國定假日、例假、班表沒排／讀不到、班表改回、跨店、讀取失敗 ════');
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  // 真的走收卡寫系統卡，再核定（端到端）
  const e2e = (o, lockNow, periods) => {
    const m = world(lockNow, Object.assign({ ev, props: { REQ_BIND_FROM: 'off' } }, o));
    const s = status(m);
    m.setNow(D2 + 'T12:00:00');
    const r = approve(m, periods);
    return { sys: sysList(m), reason: s.reason || null, appr: r.ok ? 'ok' : r.error, msg: r.ok ? null : r.message };
  };
  check('B01', '國定假日（薪資清單有這天）排 H：18:00 收卡、字句 8 小時；核到 18:30 擋', e2e({ sched: H, hol: D }, D + 'T18:04:00', [P('10:00', '18:30')]),
    { sys: ['12-05 18:00'], reason: LOCK8('18:00'), appr: 'cap8_over', msg: APPR8('18:00') });
  check('B02', '國定假日排 R：同上', e2e({ sched: R_, hol: D }, D + 'T18:04:00', [P('10:00', '18:30')]).appr, 'cap8_over');
  check('B03', '國定假日排 L國（國定假日同正常出勤）：20:00 才收（10 小時那句），核到 21:00 不是這道擋', e2e({ sched: G, hol: D }, D + 'T20:05:00', [P('10:00', '21:00')]),
    { sys: ['12-05 20:00'], reason: LOCK10('20:00'), appr: 'ok', msg: null });
  check('B04', '例假 R（不是國定假日）：18:00 收、核到 18:15 擋', e2e({ sched: R_ }, D + 'T18:04:00', [P('10:00', '18:15')]).appr, 'cap8_over');
  check('B05', '班表沒排（格子空白）：不用 8，20:00 才收；核到 21:00 不是這道擋', e2e({ sched: {} }, D + 'T20:05:00', [P('10:00', '21:00')]), { sys: ['12-05 20:00'], reason: LOCK10('20:00'), appr: 'ok', msg: null });
  check('B06', '班表讀不到（沒有 sched_pub 分頁）：同上', e2e({ sched: null }, D + 'T20:05:00', [P('10:00', '21:00')]), { sys: ['12-05 20:00'], reason: LOCK10('20:00'), appr: 'ok', msg: null });
  check('B06b', '班表沒排、18:04 開頁：不鎖、沒有系統卡', (() => { const m = world(D + 'T18:04:00', { ev, sched: {} }); return [status(m).locked, sysList(m)]; })(), [false, []]);
  {
    // 已鎖後班表改回上班日：鎖不解除、字句照卡講 8、核定照擋
    const m = world(D + 'T18:04:00', { ev, sched: H, props: { REQ_BIND_FROM: 'off' } });
    status(m);
    const row = m.self.sh.sched_pub.values[1];
    row[3] = JSON.stringify(schedOf(W)); row[5] = '2026-12-05T10:10:00.000Z';   // 18:10 重發成 W
    m.setNow(D + 'T18:40:00');
    const s = status(m), p = m.sb.handleLiffPunch_(Object.assign({ id_token: 'TOK_U1', type: 'in', confirm_same: true }, HERE));
    check('B07', '18:10 班表改回 W：18:40 仍鎖、原因同一句（維持不解除）、按上班仍擋', [s.locked, s.reason, p.status], [true, LOCK8('18:00'), 'cap_locked']);
    m.setNow(D2 + 'T12:00:00');
    check('B07b', '隔天核定 10:00–18:30（班表已是 W）→ 照擋（只照卡判，不重讀班表）', brief(approve(m, [P('10:00', '18:30')], { sched_day: 'W' })).message, APPR8('18:00'));
  }
  // 跨店
  const peerEv = (list) => ({ PEER1: { roster: [PEER_ME], events: list } });
  {
    // 上班日：別家店 05:00–08:00（3h）、本店 09:00 上班 → 本店 16:00 收（3＋7＝10，10 小時日收的）
    const o = { ev: [[D + 'T09:00:00', 'E01', 'in']], sched: W, peers: peerEv([[D + 'T05:00:00', 'P7', 'in'], [D + 'T08:00:00', 'P7', 'out']]), props: { REQ_BIND_FROM: 'off' } };
    const m = world(D + 'T16:04:00', o); const s = status(m);
    check('B08', '跨店上班日：別家 3h＋本店 7h → 16:00 收（10 小時那句）', [sysList(m), s.reason], [['12-05 16:00'], LOCK10('16:00')]);
    m.setNow(D2 + 'T12:00:00');
    check('B08b', '同上核本店 09:00–17:00：本店只看自己是 7h，讀了別家才知道是 10 小時日收的 → 不是這道擋', brief(approve(m, [P('09:00', '17:00')])).error === 'cap8_over', false);
  }
  {
    // 休息日：別家店 06:00–09:00（3h）、本店 10:00 上班 → 本店 15:00 收（3＋5＝8）
    const o = { ev, sched: H, peers: peerEv([[D + 'T06:00:00', 'P7', 'in'], [D + 'T09:00:00', 'P7', 'out']]), props: { REQ_BIND_FROM: 'off' } };
    const m = world(D + 'T15:04:00', o); const s = status(m);
    check('B09', '跨店休息日：別家 3h＋本店 5h → 15:00 收（8 小時那句）', [sysList(m), s.reason], [['12-05 15:00'], LOCK8('15:00')]);
    m.setNow(D2 + 'T12:00:00');
    check('B09b', '同上核本店 10:00–15:30 → 擋 15:00', brief(approve(m, [P('10:00', '15:30')])).message, APPR8('15:00'));
  }
  {
    // 系統卡在別家店（那家店的段落）：這家店核定不讀別家的系統卡
    const o = { ev: [[D + 'T06:00:00', 'E01', 'in'], [D + 'T09:00:00', 'E01', 'out']], sched: H, peers: peerEv([[D + 'T10:00:00', 'P7', 'in'], [D + 'T15:00:00', 'P7', 'out', 'ok', 'system']]), props: { REQ_BIND_FROM: 'off' } };
    const m = world(D2 + 'T12:00:00', o);
    m.peers.PEER1.sh.events.values[0].push('source'); m.peers.PEER1.sh.events.values[2].push('system_cap');
    check('B10', '跨店：系統卡寫在別家店（別家那段）→ 本店核 06:00–09:30 不是這道擋（由那家店核定時擋）', brief(approve(m, [P('06:00', '09:30')])).error === 'cap8_over', false);
  }
  {
    // 別家店核定時數也算（主管 12/04「都照推薦」B）：別家 06:00–09:00 打卡、已核定 3 小時
    const pe = () => ({ PEER1: { roster: [PEER_ME], events: [[D + 'T06:00:00', 'P7', 'in'], [D + 'T09:00:00', 'P7', 'out']], approved: [[D, 'P7', '測試一', '06:00-09:00', 3, '', '別家主管', '', '', '']] } });
    const m6 = world(D2 + 'T12:00:00', { ev, sched: H, sys: [D + 'T16:00:00'], peers: pe(), props: { REQ_BIND_FROM: 'off' } });
    check('B18', '別家已核定 3h＋本店核 10:00–16:00（6h，系統卡 16:00）→ 合計 9 擋（新句）', brief(approve(m6, [P('10:00', '16:00')])).message, SUM8('9'));
    const m5 = world(D + 'T15:04:00', { ev, sched: H, peers: pe(), props: { REQ_BIND_FROM: 'off' } });
    status(m5); m5.setNow(D2 + 'T12:00:00');
    check('B19', '別家已核定 3h＋本店 10:00–15:00（5h，系統卡照真的寫在 15:00）→ 合計 8 過', [sysList(m5), brief(approve(m5, [P('10:00', '15:00')])).ok], [['12-05 15:00'], true]);
    const pt = () => ({ PEER1: { roster: [PEER_ME], events: [], approved: [] } });
    const mt = world(D2 + 'T12:00:00', { ev, sched: H, sys: [D + 'T16:00:00'], peers: pt(), props: { REQ_BIND_FROM: 'off' } });
    mt.peers.PEER1.insertSheet('requests').appendRow(RQH); mt.peers.PEER1.sh.requests.appendRow(['q1', '', 'P7', '測試一', 'trip', D, '', '', '', 3, '', '', '', 'approved', '2026-12-04T20:00:00+08:00']);
    check('B20', '別家沒核定、只有已核准出差單 3h（只填時數）＋本店核 10:00–16:00 → 合計 9 擋', brief(approve(mt, [P('10:00', '16:00')])).message, SUM8('9'));
  }
  // 讀取失敗、拿不準 → 不擋
  {
    const o = { ev, sched: H, sys: [D + 'T18:00:00'], props: { REQ_BIND_FROM: 'off' }, badPeer: true };
    const r11 = approve(world(D2 + 'T12:00:00', o), [P('10:00', '18:30')]);
    check('B11', '有一家別店讀不到（沒權限）→ 放行（照現行通過），回應帶查核標記 cap8_note（不顯示給主管）', [brief(r11), r11.cap8_note], [{ ok: true, error: null, message: null, h: 8.5 }, 'peer_unread']);
    const r11b = approve(world(D2 + 'T12:00:00', Object.assign({}, o, { props: { REQ_BIND_FROM: 'off', CAP8_REST_ON: '0' } })), [P('10:00', '18:30')]);
    check('B11b', '同上開關關：沒有 cap8_note（回應跟改之前一樣）', Object.prototype.hasOwnProperty.call(r11b, 'cap8_note'), false);
    const m = world(D2 + 'T12:00:00', { ev, sched: H, sys: [D + 'T18:00:00'], props: { REQ_BIND_FROM: 'off' } });
    m.sb.capReqRows_ = () => { throw new Error('逾時'); };
    check('B12', '沒有現成申請表（直接叫、不給 rows）而讀申請表丟錯 → 不擋', m.sb.capApproveCap8_(m.self, 'E01', D, [{ startMs: T(D + 'T10:00:00'), endMs: T(D + 'T18:30:00') }], '測試一'), null);
    const m2 = world(D2 + 'T12:00:00', { ev, sched: H, sys: [D + 'T18:00:00'], props: { REQ_BIND_FROM: 'off' } });
    m2.sb.readEventsSince = ((orig) => (sh, since, stop) => { if (m2.sb.__cap8Read) throw new Error('逾時'); return orig(sh, since, stop); })(m2.sb.readEventsSince);
    const orig = m2.sb.capApproveCap8_; m2.sb.capApproveCap8_ = function () { m2.sb.__cap8Read = true; try { return orig.apply(null, arguments); } finally { m2.sb.__cap8Read = false; } };
    check('B13', '核定檢查讀打卡紀錄丟錯 → 不擋（照現行通過）', brief(approve(m2, [P('10:00', '18:30')])).ok, true);
    const m3 = world(D2 + 'T12:00:00', { ev: [[D + 'T07:00:00', 'E01', 'out'], [D + 'T10:00:00', 'E01', 'in']], sched: H, sys: [D + 'T18:00:00'], props: { REQ_BIND_FROM: 'off' } });
    check('B14', '那天系統卡之前有配不成段的卡（07:00 只有下班卡）→ 拿不準、不擋', brief(approve(m3, [P('10:00', '18:30')])).error === 'cap8_over', false);
    const m4 = world(D2 + 'T12:00:00', { ev, sched: H, sys: [D + 'T18:00:00'], props: { REQ_BIND_FROM: 'off' }, peers: peerEv([]) });
    check('B15', '有別家店、沒有姓名可對（直接叫函式不給姓名）→ 拿不準、回 null', m4.sb.capApproveCap8_(m4.self, 'E01', D, [{ startMs: T(D + 'T10:00:00'), endMs: T(D + 'T18:30:00') }], ''), null);
    check('B15b', '同上給姓名 → 擋', (m4.sb.capApproveCap8_(m4.self, 'E01', D, [{ startMs: T(D + 'T10:00:00'), endMs: T(D + 'T18:30:00') }], '測試一') || {}).message, APPR8('18:00'));
  }
  {
    // 系統卡被作廢（status rejected_*）→ 不算
    const m = world(D2 + 'T12:00:00', { ev, sched: H, sys: [D + 'T18:00:00'], props: { REQ_BIND_FROM: 'off' } });
    const v = m.self.sh.events.values; v[v.length - 1][9] = 'rejected_dup';
    check('B16', '系統卡被作廢（rejected_*）→ 那天沒有系統卡、班表是 H＝題 2 甲：合計 8.5 擋（新句，不是「不能超過系統下班卡」）', brief(approve(m, [P('10:00', '18:30')])).message, SUM8('8.5'));
    const mW = world(D2 + 'T12:00:00', { ev, sched: W, sys: [D + 'T18:00:00'], props: { REQ_BIND_FROM: 'off' } });
    const vW = mW.self.sh.events.values; vW[vW.length - 1][9] = 'rejected_dup';
    check('B16b', '同上班表是 W → 不擋', brief(approve(mW, [P('10:00', '18:30')])).error === 'cap8_over', false);
  }
  {
    // 只檢查不寫的試算（approve_strict_preview）：開關開跟關結果相同（這道不在試算裡跑，回應形狀不變）
    const pre = (v8) => {
      const m = world(D2 + 'T12:00:00', { ev, sched: H, sys: [D + 'T18:00:00'], props: { CAP8_REST_ON: v8 } });
      m.self.sh.approved.values.push([D, 'E01', '測試一', '10:00-18:30', 8.5, '', '王主管', '', '', '']);
      return JSON.stringify(m.sb.handleApproveStrictPreview_({ admin_key: 'ADM', from: D, to: D }));
    };
    check('B17', 'approve_strict_preview：開關開跟關回應逐字相同', pre('1') === pre(undefined), true);
  }
}

console.log('\n════ 四、開關關＝主線逐位元組；開關開只差在「8 小時日收的卡之後還核」════');
{
  let seed = 271828;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const CELLS = [H, R_, W, G, {}, { [IDX]: { t: 'L', l: '特' } }];
  const gen = () => {
    const cell = pick(CELLS), rc = pick(['1', '1', '2', '3', '4']), cf = rnd() < 0.2;
    const firstIn = T(D + 'T00:00:00') + (5 + Math.floor(rnd() * 25) / 4) * 3600000 + Math.floor(rnd() * 15) * 60000;   // 05:00–11:14
    const ev = [[isoT(firstIn), 'E01', 'in']];
    if (rnd() < 0.35) { const o = firstIn + (2 + Math.floor(rnd() * 12) / 4) * 3600000; const i2 = o + (0.25 + Math.floor(rnd() * 4) / 4) * 3600000; ev.push([isoT(o), 'E01', 'out'], [isoT(i2), 'E01', 'in']); }
    // 第 3 輪：四分之一自己打下班卡（常在滿 8 之前＝那天沒有系統卡，走題 2 甲那條）
    if (rnd() < 0.25) { const li = T(ev[ev.length - 1][0]); ev.push([isoT(li + (1 + Math.floor(rnd() * 24) / 4) * 3600000 + Math.floor(rnd() * 3) * 60000), 'E01', 'out']); }
    const peer = rnd() < 0.2 ? [[isoT(firstIn - 4 * 3600000), 'P7', 'in'], [isoT(firstIn - (1 + Math.floor(rnd() * 4) / 4) * 3600000), 'P7', 'out']] : null;
    const leave = rnd() < 0.2 ? [['leave', D, hmOf(firstIn - 2 * 3600000), hmOf(firstIn), 2]] : [];
    return { cell, rc, cf, firstIn, ev, peer, leave, bind: pick([undefined, 'off']), deltas: [pick([-30, -15, 0, 1, 14, 15, 30, 60, 120]), pick([-15, 0, 15, 45])] };
  };
  // 第一階段：用新版、開關開真的跑收卡，取得事件（含系統卡）與「8 小時那句」的卡時間
  const phase1 = (g) => {
    const m = world(D + 'T00:00:00', { ev: g.ev, sched: g.cell, reqs: g.leave, props: { REST_CAP_ON: g.rc }, config: g.cf ? { NO_PUNCH_BREAK_START: '12:00', NO_PUNCH_BREAK_END: '13:00' } : undefined, peers: g.peer ? { PEER1: { roster: [PEER_ME], events: g.peer } } : undefined });
    let card8 = null, cardAny = null;
    [8.1, 9.1, 10.1, 11.1, 12.5].forEach((h) => { m.setNow(g.firstIn + h * 3600000); const s = status(m); if (s.locked && s.sys_hm) { if (cardAny === null) cardAny = s.sys_hm; if (s.reason === LOCK8(s.sys_hm) && card8 === null) card8 = s.sys_hm; } });
    return { rows: m.self.sh.events.values.map((r) => r.slice()), card8, cardAny };
  };
  const phase2 = (g, p1, cap, req, v8) => {
    const props = { REST_CAP_ON: g.rc, CAP8_REST_ON: v8 };
    if (g.bind !== undefined) props.REQ_BIND_FROM = g.bind;
    const m = world(D2 + 'T12:00:00', { cap, req, sched: g.cell, reqs: g.leave, props, config: g.cf ? { NO_PUNCH_BREAK_START: '12:00', NO_PUNCH_BREAK_END: '13:00' } : undefined, peers: g.peer ? { PEER1: { roster: [PEER_ME], events: g.peer } } : undefined });
    m.self.sh.events.values.splice(0, m.self.sh.events.values.length, ...p1.rows.map((r) => r.slice()));
    const reads = { sheets: [], props: [] };
    const wrap = (bk, tag) => { const o = bk.getSheetByName; bk.getSheetByName = (nm) => { reads.sheets.push(tag + ':' + nm); return o(nm); }; };
    wrap(m.self, 'self'); Object.keys(m.peers).forEach((k) => wrap(m.peers[k], k));
    const gp = m.sb.PropertiesService.getScriptProperties;
    m.sb.PropertiesService = { getScriptProperties: () => { const p = gp(); return Object.assign({}, p, { getProperty: (k) => { reads.props.push(k); return p.getProperty(k); } }); } };
    const endBase = p1.cardAny ? T(D + 'T' + p1.cardAny + ':00') : g.firstIn + 9 * 3600000;
    const periods = [P(hmOf(g.firstIn), hmOf(endBase + g.deltas[0] * 60000))];
    const out = [approve(m, periods, { sched_day: (g.cell[IDX] || {}).t || '', dry_run: true }), approve(m, periods, { sched_day: (g.cell[IDX] || {}).t || '' })];
    const ends = [endBase + g.deltas[0] * 60000], total = (ends[0] - g.firstIn) + (g.leave.length ? 2 * 3600000 : 0);   // 時段照填的算＋請假 2h（假在上班前、不重疊）
    return { out: JSON.parse(JSON.stringify(out)), rows: JSON.stringify([m.self.sh.events.values, m.self.sh.approved.values, m.self.sh.leave.values]), sheets: reads.sheets, props: reads.props, cache: Object.keys(m.cache).sort(), ends, total,
             untouched: JSON.stringify([m.self.sh.events.values, m.self.sh.leave.values]) === JSON.stringify([p1.rows, [['日期', '姓名', '假別', '時數']]]) && m.self.sh.approved.values.length === 1 };
  };
  const badOff = [], badOn = [], cov = { card8: 0, blocked: 0, passed8: 0, card10: 0, nocard: 0 };
  for (let i = 0; i < N; i++) {
    const g = gen(), p1 = phase1(g);
    const a = phase2(g, p1, OLD.cap, OLD.req, undefined);
    const v8 = pick([undefined, '0', 'true', 'on', '1 ', ' 1', '', '2', 'TRUE']);
    const b = phase2(g, p1, NEW.cap, null, v8);
    const same = JSON.stringify(a.out) === JSON.stringify(b.out) && a.rows === b.rows && JSON.stringify(a.sheets) === JSON.stringify(b.sheets)
      && JSON.stringify(a.props) === JSON.stringify(b.props.filter((k) => k !== 'CAP8_REST_ON')) && JSON.stringify(a.cache) === JSON.stringify(b.cache);
    if (!same) badOff.push([i, v8, JSON.stringify(a.out).slice(0, 160), JSON.stringify(b.out).slice(0, 160), a.sheets.length, b.sheets.length]);
    // 開關開
    const c = phase2(g, p1, NEW.cap, null, '1');
    const lim = p1.card8 ? T(D + 'T' + p1.card8 + ':00') : null;
    // 題 2 甲：那天沒有系統卡、班表 H／R（OLDPUB 一定穩定、收卡一定開著）→ 合計超過 8 也擋（新句）
    const restNoCard = !p1.cardAny && (g.cell === H || g.cell === R_);
    if (restNoCard) cov.nocard++;
    const expBlock = lim !== null && (c.ends.some((e) => e > lim) || c.total > 8 * 3600000) || restNoCard && c.total > 8 * 3600000;
    if (p1.card8) cov.card8++; else if (p1.cardAny) cov.card10++;
    if (expBlock) {
      cov.blocked++;
      const want = lim !== null && c.ends.some((e) => e > lim) ? APPR8(p1.card8) : SUM8(String(Math.ceil(c.total / 360000 - 1e-9) / 10));
      const ok = c.out.every((r) => r.ok === false && r.error === 'cap8_over' && r.message === want) && c.untouched;
      if (!ok) badOn.push([i, 'should block', p1.card8, JSON.stringify(c.out).slice(0, 200)]);
    } else {
      if (lim !== null) cov.passed8++;
      if (JSON.stringify(c.out) !== JSON.stringify(a.out) || c.rows !== a.rows) badOn.push([i, 'should equal base', p1.card8, p1.cardAny, JSON.stringify(a.out).slice(0, 160), JSON.stringify(c.out).slice(0, 160)]);
    }
  }
  badOff.slice(0, 3).forEach((x) => console.log('  ✗ ' + JSON.stringify(x)));
  badOn.slice(0, 3).forEach((x) => console.log('  ✗ ' + JSON.stringify(x)));
  check('E01', '開關沒設／填錯值，' + N + ' 組隨機（H／R／W／L國／空白、REST_CAP_ON 1～4、跨店、請假、央廚休息帶、綁單開／關；核定前檢查＋核定）：回應、寫入列、讀表、快取鍵跟主線 ' + BASE + ' 逐位元組相同；屬性只多讀 CAP8_REST_ON', badOff.length, 0);
  check('E02', '開關開：8 小時日收的卡之後還核、或合計（含已核准請假）超過 8 小時、或休假日沒有系統卡而合計超過 8 小時＝擋（同一句、不寫）；其他一律跟主線回應與寫入相同', badOn.length, 0);
  check('E02c', '涵蓋：8 小時卡、被擋、8 小時卡但沒超過、10 小時卡、休假日沒有系統卡都有出現', [cov.card8 > 30, cov.blocked > 20, cov.passed8 > 5, cov.card10 > 20, cov.nocard > 5], [true, true, true, true, true]);
  console.log('  涵蓋 ' + JSON.stringify(cov));
}

console.log('\n════ 五、Google 與 mini 共用同一份 ════');
{
  check('M01', 'Requests.gs reqBindCheck_ 開頭（所有開關判斷之前）呼叫 capApproveCap8_，preview 不跑', (() => {
    const s = NEW.req, i = s.indexOf('function reqBindCheck_('), j = s.indexOf('capApproveCap8_(', i), k = s.indexOf('reqBindFrom_()', i);
    return i > 0 && j > i && j < k && /if \(!opt\.preview && typeof capApproveCap8_ === 'function'\)/.test(s.slice(i, k));
  })(), true);
  const relay = path.join(ROOT, '..', 'mala-clock-relay', 'server', 'lib', 'engine.js');
  const alt = path.join(process.env.HOME || '', 'dev', 'mala-clock-relay', 'server', 'lib', 'engine.js');
  const f = fs.existsSync(relay) ? relay : fs.existsSync(alt) ? alt : null;
  if (f) {
    const s = fs.readFileSync(f, 'utf8'), m = /const DUTY_FILES = FILES\.concat\(\[([^\]]*)\]/.exec(s), base = /const FILES = \[([^\]]*)\]/.exec(s);
    check('M02', 'mini 核定引擎載入的檔有 Cap10.js 與 Requests.js（同一份程式）', !!(m && base && /Cap10\.js/.test(base[1]) && /Requests\.js/.test(m[1])), true);
  } else console.log('• M02 找不到 mala-clock-relay（跳過）');
}

console.log('\n════ 六、Google 與 mini 核定引擎同句（mala-clock-relay 真引擎、DUTY_FILES）════');
{
  const os = require('os');
  const RELAY = [process.env.RELAY_REPO, path.join(os.homedir(), 'dev/mala-clock-relay')].filter(Boolean)
    .find((x) => fs.existsSync(path.join(x, 'server/lib/engine.js')) && fs.existsSync(path.join(x, 'server/tools/fake-google.js')));
  if (!RELAY) {
    console.error('⚠ 六 全部跳過：找不到 mala-clock-relay（設 RELAY_REPO）');
    if (process.env.REQUIRE_RELAY === '1') check('G00', 'REQUIRE_RELAY=1：一定要有 mala-clock-relay', false, true);
  } else {
    const { makeEngine, DUTY_FILES, DUTY_OPTIONAL } = require(path.join(RELAY, 'server/lib/engine.js'));
    const { buildGasRoot } = require(path.join(RELAY, 'server/tools/fake-google.js'));
    const TMP = path.join(ROOT, '.tmp-cap8ap-' + process.pid);
    fs.mkdirSync(TMP, { recursive: true });
    process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {} });
    buildGasRoot(ROOT, TMP, [{ code: '', dir: 'g-gf', ss: 'SS_GF', lat: 24.78, lng: 121.01, radius_m: 20 }, { code: 'p1', dir: 'g-p1', ss: 'SS_P1', lat: 24.78, lng: 121.01, radius_m: 20 }]);
    const EH2 = ['ts', 'emp_id', 'type', 'lat', 'lng', 'distance_m', 'within_range', 'device_id', 'device_match', 'status', 'accuracy_m', 'source'];
    const AH = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason'];
    const evRows = (emp, list) => list.map((e) => [e[0] + '+08:00', emp, e[1], '', '', '', '', e[2] ? 'system' : 'D1', '', 'ok', '', e[2] ? 'system_cap' : '']);
    const reqRowsOf = (list) => [RQH].concat(list.map((r, i) => ['q' + i, '', r[0], '測試一', r[1], D, '', r[2], r[3], r[4], '', '', '', 'approved', '2026-12-04T20:00:00+08:00']));
    // 一個情境：本店 own＝[[時間, type, 系統卡?]]、peer 同；peerAppr＝別家核定時數（null＝沒核定）；noPeerAppr＝別家沒有 approved 分頁（讀不到）
    const both = (sc, periods) => {
      const per = periods.map((p) => { const a = T(D + 'T' + p[0] + ':00'); let b = T(D + 'T' + p[1] + ':00'); if (b <= a) b += 86400000; return { startMs: a, endMs: b }; });
      const now = T(D2 + 'T12:00:00');
      // Google
      const g = make({ now, props: { REST_CAP_ON: '1', CAP8_REST_ON: '1', REQ_BIND_FROM: 'off' }, self: { roster: [ME] }, peers: { PEER1: { roster: [PEER_ME], approved: sc.peerAppr != null ? [[D, 'P7', '測試一', '06:00-09:00', sc.peerAppr, '', '', '', '', '']] : [] } } });
      g.run(NEW.cap);
      g.sb.REST_PEERS_ = [{ code: 'gf', ss: 'SELF' }, { code: 'p1', ss: 'PEER1' }];
      g.self.sh.events.values.splice(0, Infinity, EH2, ...evRows('E01', sc.own));
      g.peers.PEER1.sh.events.values.splice(0, Infinity, EH2, ...evRows('P7', sc.peer || []));
      if (sc.noPeerAppr) delete g.peers.PEER1.sh.approved;
      g.self.insertSheet('requests').values.splice(0, Infinity, ...reqRowsOf(sc.reqs || []));
      const SPH = ['store', 'period', 'seq', 'data', 'last_op', 'updated_at'], spRows = sc.sched ? [SPH, ['', 'T02', 1, JSON.stringify(schedOf(sc.sched)), 'op', OLDPUB]] : null;
      if (spRows) g.self.insertSheet('sched_pub').values.splice(0, Infinity, ...spRows.map((r) => r.slice()));
      const gr = g.sb.reqBindCheck_(g.self, 'E01', D, 0, per, [], null, { rows: g.sb.reqRows_(g.self), name: '測試一', trip_hours: sc.trip });
      const gNote = g.sb.CAP8_AP_NOTE_;
      // mini（核定引擎同一批檔）
      const eng = makeEngine({ gasRoot: TMP, clock: () => now, files: DUTY_FILES, optional: DUTY_OPTIONAL });
      eng.addStore('', 'g-gf'); eng.addStore('p1', 'g-p1');
      eng.replaceData('', { heads: EH2, events: [], roster: [{ emp_id: 'E01', name: '測試一', active: 'TRUE' }], props: { REST_CAP_ON: '1', CAP8_REST_ON: '1', REQ_BIND_FROM: 'off' } });
      eng.replaceData('p1', { heads: EH2, events: [], roster: [{ emp_id: 'P7', name: '測試一', active: 'TRUE' }], props: {} });
      eng.setSheets('', Object.assign({ events: [EH2].concat(evRows('E01', sc.own)), requests: reqRowsOf(sc.reqs || []), approved: [AH] }, spRows ? { sched_pub: spRows.map((r) => r.slice()) } : {}));
      const ps = { events: [EH2].concat(evRows('P7', sc.peer || [])), requests: [RQH] };
      if (!sc.noPeerAppr) ps.approved = [AH].concat(sc.peerAppr != null ? [[D, 'P7', '測試一', '06:00-09:00', sc.peerAppr, '', '', '', '', '']] : []);
      eng.setSheets('p1', ps);
      const sb = eng.sandbox('');
      const mr = JSON.parse(JSON.stringify(sb.reqBindCheck_(sb.getSS(), 'E01', D, 0, per, [], null, { rows: sb.reqRows_(sb.getSS()), name: '測試一', trip_hours: sc.trip }) || null));
      return { g: gr && { error: gr.error, message: gr.message }, m: mr && { error: mr.error, message: mr.message }, gNote, mNote: sb.CAP8_AP_NOTE_ };
    };
    const own2 = [[D + 'T10:00:00', 'in'], [D + 'T14:45:00', 'out'], [D + 'T15:00:00', 'in'], [D + 'T19:00:00', 'out', true]];
    const peer3 = [[D + 'T06:00:00', 'in'], [D + 'T09:00:00', 'out']];
    const cases = [
      ['G01', '多段合計 8.75、結束沒晚於系統卡 → 新句', { own: own2 }, [['10:00', '14:45'], ['15:00', '19:00']], { error: 'cap8_over', message: SUM8('8.8') }],
      ['G02', '結束晚於系統卡 → 舊句', { own: own2 }, [['10:00', '14:45'], ['15:00', '19:15']], { error: 'cap8_over', message: APPR8('19:00') }],
      ['G03', '別家已核定 3h＋本店 6h → 新句 9', { own: [[D + 'T10:00:00', 'in'], [D + 'T16:00:00', 'out', true]], peer: peer3, peerAppr: 3 }, [['10:00', '16:00']], { error: 'cap8_over', message: SUM8('9') }],
      ['G04', '別家已核定 3h＋本店 5h → 過', { own: [[D + 'T10:00:00', 'in'], [D + 'T15:00:00', 'out', true]], peer: peer3, peerAppr: 3 }, [['10:00', '15:00']], null],
      ['G05', '別家讀不到（沒有 approved 分頁）→ 過、兩邊標記都是 peer_unread', { own: [[D + 'T10:00:00', 'in'], [D + 'T16:00:00', 'out', true]], peer: peer3, noPeerAppr: true }, [['10:00', '16:00']], null],
      // 第 3 輪（12/05）：題 2 甲（沒有系統卡的休假日）、出差欄、取整口徑
      ['G06', '休息日沒有系統卡、核 10:01–18:02（8 小時 1 分）→ 合計句 8.1', { own: [[D + 'T10:01:00', 'in'], [D + 'T18:02:00', 'out']], sched: H }, [['10:01', '18:02']], { error: 'cap8_over', message: SUM8('8.1') }],
      ['G07', '休息日沒有系統卡、核 10:02–18:02（正好 8）→ 過', { own: [[D + 'T10:01:00', 'in'], [D + 'T18:02:00', 'out']], sched: H }, [['10:02', '18:02']], null],
      ['G08', '上班日 W 沒有系統卡、核 10:00–19:00 → 不擋', { own: [[D + 'T10:00:00', 'in'], [D + 'T19:00:00', 'out']], sched: W }, [['10:00', '19:00']], null],
      ['G09', '系統卡 18:00、核 10:00–18:00＋出差欄 1h → 合計句 9', { own: [[D + 'T10:00:00', 'in'], [D + 'T18:00:00', 'out', true]], trip: 1 }, [['10:00', '18:00']], { error: 'cap8_over', message: SUM8('9') }],
      ['G10', '沒有系統卡、休息日、整天出差 9h（沒有時段）→ 合計句 9', { own: [], sched: H, trip: 9 }, [], { error: 'cap8_over', message: SUM8('9') }],
      ['G11', '別家已核定 4.02＋本店系統卡 15:00、核 11:01–15:00（正好 8）→ 過', { own: [[D + 'T11:00:00', 'in'], [D + 'T15:00:00', 'out', true]], peer: [[D + 'T06:00:00', 'in'], [D + 'T10:01:00', 'out']], peerAppr: 4.02 }, [['11:01', '15:00']], null],
      ['G12', '同上核 11:00–15:00（8 小時 1 分）→ 合計句 8.1', { own: [[D + 'T11:00:00', 'in'], [D + 'T15:00:00', 'out', true]], peer: [[D + 'T06:00:00', 'in'], [D + 'T10:01:00', 'out']], peerAppr: 4.02 }, [['11:00', '15:00']], { error: 'cap8_over', message: SUM8('8.1') }],
      ['G13', '先核有卡的店、再核沒卡的店：本店沒有系統卡（06:00–09:00）、別家已核定 5 → 核 06:00–09:30 合計句 8.5', { own: [[D + 'T06:00:00', 'in'], [D + 'T09:00:00', 'out']], sched: H, peer: [[D + 'T10:00:00', 'in'], [D + 'T15:00:00', 'out', true]], peerAppr: 5 }, [['06:00', '09:30']], { error: 'cap8_over', message: SUM8('8.5') }],
    ];
    cases.forEach(([id, desc, sc, periods, want]) => {
      const r = both(sc, periods);
      check(id, 'Google 與 mini 同句：' + desc, [r.g, r.m, r.gNote === r.mNote], [want, want, true]);
      if (id === 'G05') check('G05b', 'G05 兩邊標記', [r.gNote, r.mNote], ['peer_unread', 'peer_unread']);
    });
  }
}
done();
