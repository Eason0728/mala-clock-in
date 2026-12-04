/* 休息日／例假出勤 8 小時鎖卡（國定假日改定「國定假日是同正常出勤」＝10）（2026-12-03；Cap10.gs「8 小時日」一節；開關 CAP8_REST_ON）。
 * 主管原話：「我要同仁是排定休假加班的人在出勤時間第八個小時系統自動鎖卡（比照現行10小時）」「實際工時滿 8 小時（扣休息）。」
 *          「國定假日出勤算在內。」「班表還沒排、或系統讀不到班表時，不要鎖。」；「門市也要扣休息」→「乙，照班表班別的休息分鐘」。
 * 用真函式跑（Code／Liff／Rest／Requests／Cap10）。名字一律假名、試算表 ID 全是假的。 */
'use strict';
const fs = require('fs'), path = require('path');
const { make, T, at, check, done, R, ROOT } = require('./helpers/gs-sandbox');
const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const HERE = Object.assign({ accuracy: 10 }, at(3));
const D = '2026-12-05', D2 = '2026-12-06';   // 第二期 T02（2026-11-29 起）第 7 天（idx 6）、第 8 天
const IDX = 6;
const OLD = '2026-11-28T02:00:00.000Z';      // 發布時間：早就發布（穩定）
const RQH = ['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'start', 'end', 'hours', 'miss_type', 'reason', 'attach_id', 'status', 'decided_at'];
const SHIFTS = [
  { id: 'A', name: 'A', start: '10:00', end: '19:00', break_min: 60 },
  { id: 'Z', name: 'Z', start: '10:00', end: '21:00', break_min: 0, segs: [{ start: '10:00', end: '14:00', break_min: 0 }, { start: '17:00', end: '21:00', break_min: 0 }] },
  { id: 'N', name: 'N', start: '08:00', end: '17:00', break_min: 0 },
  { id: 'BAD', name: 'BAD', start: '10:00', end: '19:00', break_min: -5 },
  { id: 'NG', name: 'NG', start: '22:00', end: '07:00', break_min: 60 },
  { id: 'K', name: 'K', start: '08:00', end: '17:00', break_min: 60 },
];
/** cells：{idx: {t, s?, l?}}；沒給的格子空白 */
function sched(cells, opt) {
  opt = opt || {};
  const row = []; for (let i = 0; i < 28; i++) row.push(cells[i] || { t: '' });
  return { start: '2026-11-29', shifts: opt.shifts || SHIFTS, rows: [{ emp_id: opt.emp || 'E01', name: '測試一', cells: row }] };
}
function world(now, events, opt) {
  opt = opt || {};
  const props = Object.assign({ REQ_BIND_FROM: 'off', REST_CAP_ON: '1', CAP8_REST_ON: '1' }, opt.props || {});
  Object.keys(props).forEach((k) => { if (props[k] === undefined) delete props[k]; });
  const m = make({ now: T(now), props, self: { roster: [ME], events: events || [] }, peers: opt.peers, config: opt.config });
  m.run(R('apps-script/Cap10.gs'));
  if (opt.live) Object.keys(opt.live).forEach((k) => { m.sb[k] = opt.live[k]; });
  m.sb.REST_PEERS_ = (m.sb.REST_PEERS_ || []).filter((p) => p.ss !== 'SELF').concat([{ code: 'gf', ss: 'SELF' }]);
  if (opt.sched !== null) {
    const sh = m.self.insertSheet('sched_pub');
    sh.appendRow(['store', 'period', 'seq', 'data', 'last_op', 'updated_at']);
    if (opt.sched) sh.appendRow(['', 'T02', 1, typeof opt.sched === 'string' ? opt.sched : JSON.stringify(opt.sched), 'op', opt.updated === undefined ? OLD : opt.updated]);
  }
  if (opt.hol) {
    const sh = m.self.insertSheet('payroll_holiday');
    sh.appendRow(['ym', 'red_days', 'note', 'dates', 'store']);
    opt.hol.forEach((h) => sh.appendRow([h[0], 9, '', h[1], h[2] || '']));
  }
  if (opt.reqs) {
    const sh = m.self.insertSheet('requests'); sh.appendRow(RQH);
    opt.reqs.forEach((r) => sh.appendRow(['r' + sh.values.length, '', 'E01', '', r[0], r[1], '特休假', r[2], r[3], r[4], '', '', '', 'approved', '2026-12-04T20:00:00+08:00']));
  }
  return m;
}
const punch = (m, type) => m.sb.handleLiffPunch_(Object.assign({ id_token: 'TOK_U1', type: type, confirm_same: true }, HERE));
const status = (m) => m.sb.handleLiffStatus_({ id_token: 'TOK_U1' }).cap;
const sysHm = (m) => m.self.sh.events.values.filter((r) => r.indexOf('system_cap') >= 0).map((r) => String(r[0]).slice(5, 16).replace('T', ' '));
const H = { [IDX]: { t: 'H' } }, R_ = { [IDX]: { t: 'R' } }, W = { [IDX]: { t: 'W', s: 'N' } }, G = { [IDX]: { t: 'L', l: '國' } }, LT = { [IDX]: { t: 'L', l: '特' } };
/** 在 now 開頁、看系統卡時間（沒有＝null） */
function lockAt(now, events, opt) { const m = world(now, events, opt); const s = status(m); return { locked: s.locked, sys: s.sys_hm || null, cap_h: s.cap_h || null, reason: s.reason || null }; }

console.log('════ 一、開關 ════');
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  check('K01', '開關沒設：休息日 10:00 上班、18:30 開頁不鎖（照 10 小時）', lockAt(D + 'T18:30:00', ev, { sched: sched(H), props: { CAP8_REST_ON: undefined } }).locked, false);
  check('K02', '開關沒設：20:05 開頁才鎖在 20:00、字講 10 小時、沒有 cap_h', lockAt(D + 'T20:05:00', ev, { sched: sched(H), props: { CAP8_REST_ON: undefined } }),
    { locked: true, sys: '20:00', cap_h: null, reason: '今天出勤（含已核准請假、出差）已滿 10 小時，系統在 20:00 幫你記了下班卡' });
  ['0', 'true', '1 ', ' 1', 'on', 'TRUE', '2'].forEach((v, i) => {
    check('K03-' + i, '開關填錯值 ' + JSON.stringify(v) + '＝關：18:30 不鎖', lockAt(D + 'T18:30:00', ev, { sched: sched(H), props: { CAP8_REST_ON: v } }).locked, false);
  });
  check('K04', '開關開、收卡開關（REST_CAP_ON）關：整個不收', lockAt(D + 'T18:30:00', ev, { sched: sched(H), props: { REST_CAP_ON: undefined } }).locked, false);
  check('K05', '開關開：休息日 18:04 開頁 → 鎖在 18:00、字句照主管定案（12/04「文字照這個」）、cap_h 8', lockAt(D + 'T18:04:00', ev, { sched: sched(H) }),
    { locked: true, sys: '18:00', cap_h: 8, reason: '今天是休假日，出勤上限 8 小時（含已核准請假、出差），系統在 18:00 幫你記了下班卡，超過的時數不計' });
}

console.log('\n════ 二、哪些日子 ════');
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  const at18 = (o) => lockAt(D + 'T18:04:00', ev, o).sys;
  check('K10', '休息日 H（沒排班別）→ 18:00', at18({ sched: sched(H) }), '18:00');
  check('K11', '例假 R → 18:00', at18({ sched: sched(R_) }), '18:00');
  check('K12', '格子 L＋國（排休國定假日卻來上班）→ 不鎖（國定假日同正常出勤，照 10）', at18({ sched: sched(G) }), null);
  check('K13', '上班日 W → 不鎖（照 10）', at18({ sched: sched(W) }), null);
  check('K14', '請假日 L 特 → 不鎖（照 10）', at18({ sched: sched(LT) }), null);
  check('K15', '國定假日（薪資清單有這天）排上班 W → 不鎖（照 10；不讀國定假日清單）', at18({ sched: sched({ [IDX]: { t: 'W' } }), hol: [['2026-12', D]] }), null);
  check('K16', '國定假日、格子空白 → 不鎖', at18({ sched: sched({}), hol: [['2026-12', D]] }), null);
  check('K17', '國定假日剛好排成休息日 H → 照格子 18:00', at18({ sched: sched(H), hol: [['2026-12', D]] }), '18:00');
  check('K18', '國定假日剛好排成例假 R → 照格子 18:00', at18({ sched: sched(R_), hol: [['2026-12', D]] }), '18:00');
  check('K19', '國定假日排 L 國 → 不鎖、20:05 照 10 小時鎖在 20:00', lockAt(D + 'T20:05:00', ev, { sched: sched(G), hol: [['2026-12', D]] }).sys, '20:00');
}

console.log('\n════ 三、班表讀不到＝照 10 ════');
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  const at18 = (o) => lockAt(D + 'T18:04:00', ev, o).sys;
  check('K20', '沒有 sched_pub 分頁 → 不鎖', at18({ sched: null }), null);
  check('K21', '這期沒發布（只有表頭）→ 不鎖', at18({ sched: undefined }), null);
  check('K22', '這期是墓碑（解除發布、data 空）→ 不鎖', at18({ sched: '' }), null);
  check('K23', '班表裡沒有這個人 → 不鎖', at18({ sched: sched(H, { emp: 'E99' }) }), null);
  check('K24', '發布資料壞掉（不是 JSON）→ 不鎖', at18({ sched: '{oops' }), null);
  check('K25', 'updated_at 讀不懂 → 不鎖', at18({ sched: sched(H), updated: 'x' }), null);
  check('K26', 'updated_at 空白 → 不鎖', at18({ sched: sched(H), updated: '' }), null);
  {
    const m = world(D + 'T18:04:00', ev, { sched: sched(H) });
    m.self.getSheetByName = ((orig) => (nm) => { if (nm === 'sched_pub') throw new Error('逾時'); return orig(nm); })(m.self.getSheetByName);
    check('K27', '讀 sched_pub 丟錯（逾時）→ 不鎖、照常回應', status(m).locked, false);
  }
  {
    const m = world(D + 'T17:00:00', ev, { sched: sched(H) });
    check('K28a', '17:00 開頁（暖快取）不鎖', status(m).locked, false);
    m.self.sh.sched_pub.values[1][3] = JSON.stringify(sched(W));   // 改成上班日、但 updated_at 不變（模擬快取還是舊的）
    m.setNow(D + 'T17:04:00');
    check('K28b', '快取 5 分鐘內：照快取（休息日）', status(m).locked, false);
    m.setNow(D + 'T18:06:00');
    check('K28c', '快取過期重讀：上班日 → 18:06 不鎖', status(m).locked, false);
  }
}

console.log('\n════ 三之二、寫卡、擋卡前重讀最新班表（外部審查第 1 輪擋項 2）════');
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  const m = world(D + 'T17:59:00', ev, { sched: sched(H) });
  check('K2A', '17:59 開頁（暖快取，休息日 H）→ 還沒鎖', status(m).locked, false);
  const row = m.self.sh.sched_pub.values[1];
  row[3] = JSON.stringify(sched(W)); row[5] = '2026-12-05T09:59:30.000Z';   // 17:59:30 重發成上班日
  m.setNow(D + 'T18:01:00');
  const p = punch(m, 'out');
  check('K2B', '18:01 按下班（快取還是 H）→ 寫卡前重讀到 W → 收本人卡、沒有系統卡', [p.ok, sysHm(m)], [true, []]);
  m.setNow(D + 'T18:06:00');
  check('K2C', '18:06 再開頁 → 沒鎖', [status(m).locked, status(m).in_block], [false, false]);
}
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  const m = world(D + 'T17:59:00', ev, { sched: sched(W) });
  status(m);
  const row = m.self.sh.sched_pub.values[1];
  row[3] = JSON.stringify(sched(H)); row[5] = '2026-12-05T09:59:30.000Z';   // 反方向：W 重發成 H、快取還是 W
  m.setNow(D + 'T18:01:00');
  check('K2D', '反方向 W→H（快取 W）：18:01 照 10 不鎖', status(m).locked, false);
  m.setNow(D + 'T19:00:00');
  check('K2E', '同上 19:00（快取已過期、讀到 H，但 17:59:30 才發布、晚於上班卡）→ 這段照 10 不鎖', status(m).locked, false);
  m.setNow(D + 'T20:05:00');
  check('K2F', '同上 20:05 → 照 10 小時鎖在 20:00', status(m).sys_hm, '20:00');
}
{
  // 有人直接改了表、發布時間沒變（快取形狀合法但內容舊）→ 寫卡前重讀照新內容
  const m = world(D + 'T17:59:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(H) });
  status(m);
  m.self.sh.sched_pub.values[1][3] = JSON.stringify(sched(W));
  m.setNow(D + 'T18:04:00');
  check('K2G', '發布時間沒變、內容改成 W、快取還是 H → 18:04 重讀後照 10 不鎖', status(m).locked, false);
}
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  const two = (rows) => { const x = sched(H); x.rows = rows; return x; };
  const rowOf = (c) => { const r = []; for (let i = 0; i < 28; i++) r.push(c[i] || { t: '' }); return r; };
  check('K2H', '同一工號兩列、內容不一樣（W 在前、H 在後）→ 不確定照 10', lockAt(D + 'T18:04:00', ev, { sched: two([{ emp_id: 'E01', cells: rowOf(W) }, { emp_id: 'E01', cells: rowOf(H) }]) }).locked, false);
  check('K2I', '同一工號兩列、內容一樣（都是 H）→ 照用 8', lockAt(D + 'T18:04:00', ev, { sched: two([{ emp_id: 'E01', cells: rowOf(H) }, { emp_id: 'E01', cells: rowOf(H) }]) }).sys, '18:00');
  check('K2J', '格子 t 不是字串（["H"]）→ 照 10', lockAt(D + 'T18:04:00', ev, { sched: sched({ [IDX]: { t: ['H'] } }) }).locked, false);
  const m = world(D + 'T18:04:00', ev, { sched: sched(H) });
  m.self.sh.sched_pub.appendRow(['', 'T02', 2, '', 'op2', '2026-11-29T02:00:00.000Z']);   // 同店同期又一列墓碑
  check('K2K', '同店同期兩列（舊 H＋後面墓碑）→ 當沒發布照 10', status(m).locked, false);
  check('K2L', '發布時間帶毫秒 09:40:00.500（取到秒＝剛好前 20 分）→ 8，跟 mini 收到截到秒的值一致', lockAt(D + 'T18:04:00', ev, { sched: sched(H), updated: '2026-12-05T01:40:00.500Z' }).sys, '18:00');
}

console.log('\n════ 四、發布要穩定（當天中途才發布＝這段照 10）════');
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  const at = (now, upd) => lockAt(now, ev, { sched: sched(H), updated: upd }).sys;
  check('K30', '09:30 發布（上班前 30 分）→ 18:00', at(D + 'T18:04:00', '2026-12-05T01:30:00.000Z'), '18:00');
  check('K31', '09:40 發布（剛好前 20 分）→ 18:00', at(D + 'T18:04:00', '2026-12-05T01:40:00.000Z'), '18:00');
  check('K32', '09:41 發布（不到 20 分）→ 這段照 10：18:04 不鎖', at(D + 'T18:04:00', '2026-12-05T01:41:00.000Z'), null);
  check('K33', '13:00 才發布（上班中）→ 這段照 10：20:05 鎖在 20:00', at(D + 'T20:05:00', '2026-12-05T05:00:00.000Z'), '20:00');
  // 擋上班卡看「現在」：13:00 發布、10–18 自己打卡下班，18:30 要再上班 → 13:20 以後穩定、今天是休息日 → 擋
  const m = world(D + 'T18:30:00', [[D + 'T10:00:00', 'E01', 'in'], [D + 'T18:00:00', 'E01', 'out']], { sched: sched(H), updated: '2026-12-05T05:00:00.000Z' });
  const p = punch(m, 'in');
  check('K34', '擋上班卡看現在：13:00 發布、自己打滿 8 小時，18:30 按上班 → 擋（字講 8 小時）', [p.ok, p.status, p.reason], [false, 'cap_locked', '你今天已經上班 8 小時，已滿 8 小時']);
}

console.log('\n════ 五、剛好 8、差 15 分、兩段班、假單、跨店 ════');
{
  check('K40', '10:00 上班：17:59 開頁不鎖', lockAt(D + 'T17:59:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(H) }).locked, false);
  check('K41', '10:07 上班（取整 10:15）→ 18:15 才鎖', [lockAt(D + 'T18:14:00', [[D + 'T10:07:00', 'E01', 'in']], { sched: sched(H) }).locked, lockAt(D + 'T18:20:00', [[D + 'T10:07:00', 'E01', 'in']], { sched: sched(H) }).sys], [false, '18:15']);
  {
    const m = world(D + 'T17:50:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(H) });
    const p = punch(m, 'out');
    check('K42', '7.75 小時（17:50 自己下班，取整 17:45）→ 收、沒系統卡、可以再上班', [p.ok, sysHm(m), status(m).in_block], [true, [], false]);
    m.setNow(D + 'T18:00:00');
    check('K42b', '18:00 再上班 → 收（7.75 小時沒滿）', punch(m, 'in').ok, true);
    m.setNow(D + 'T18:20:00');
    check('K42c', '18:20 開頁：第二段 18:00 起 15 分 → 8.00 滿 → 鎖在 18:15', status(m).sys_hm, '18:15');
  }
  {
    const m = world(D + 'T18:00:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(H) });
    const p = punch(m, 'out');
    check('K43', '剛好 8.00（18:00 按下班）→ 寫 18:00 系統卡、這張不收（同 10 小時 22:00 的已知行為）', [p.status, sysHm(m)], ['cap_locked', ['12-05 18:00']]);
  }
  {
    const m = world(D + 'T18:20:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(H) });
    check('K44', '8.25（18:20 才開頁）→ 系統卡回記在 18:00', status(m).sys_hm, '18:00');
  }
  check('K45', '兩段班 10–14、15 上班 → 19:00 鎖（打卡 4＋4）', lockAt(D + 'T19:04:00', [[D + 'T10:00:00', 'E01', 'in'], [D + 'T14:00:00', 'E01', 'out'], [D + 'T15:00:00', 'E01', 'in']], { sched: sched(H) }).sys, '19:00');
  check('K46', '已核准請假 08–10（2 小時）＋10:00 上班 → 16:00 鎖', lockAt(D + 'T16:04:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(H), reqs: [['leave', D, '08:00', '10:00', 2]] }).sys, '16:00');
  // 跨店：別家店 08–13（5 小時）、本店 14:00 上班 → 本店 17:00 收
  const PEER = { roster: [{ emp_id: 'P7', name: '測試一', key: 'PK', active: 'TRUE' }], events: [[D + 'T08:00:00', 'P7', 'in'], [D + 'T13:00:00', 'P7', 'out']] };
  check('K47', '跨店：別家店 5＋本店 3 → 本店 17:00 收', lockAt(D + 'T17:04:00', [[D + 'T14:00:00', 'E01', 'in']], { sched: sched(H), peers: { PEER1: PEER } }).sys, '17:00');
  // 正在上班那段在別家店：本店照 10（只擋、等那家店寫卡）
  const PEER2 = { roster: [{ emp_id: 'P7', name: '測試一', key: 'PK', active: 'TRUE' }], events: [[D + 'T13:00:00', 'P7', 'in']] };
  const pm = world(D + 'T18:30:00', [[D + 'T08:00:00', 'E01', 'in'], [D + 'T12:00:00', 'E01', 'out']], { sched: sched(H), peers: { PEER1: PEER2 } });
  check('K48', '正在上班那段在別家店：本店 18:30 不鎖（本店 4＋別家 5.5＝9.5，照 10 小時）、本店不寫卡', [status(pm).locked, sysHm(pm)], [false, []]);
  pm.setNow(D + 'T21:05:00');
  check('K48b', '同上 21:05：滿 10 → 本店擋（不寫，別家店寫）', [status(pm).locked, sysHm(pm)], [true, []]);
}

console.log('\n════ 六、休息只照打卡紀錄（主管「鎖卡要依照打卡紀錄」讀法二；不看班別休息分鐘）════');
{
  const A = { [IDX]: { t: 'H', s: 'A' } }, Z = { [IDX]: { t: 'H', s: 'Z' } };
  check('K50', '門市休息日排 A 班 10–19（班別休息 60）、10:00 上班中間沒打休息卡 → 18:00 鎖（不扣班別休息）', lockAt(D + 'T18:04:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(A) }).sys, '18:00');
  check('K51', '同上、中間 14–15 打卡離開 1 小時 → 19:00 鎖（那段不算）', [lockAt(D + 'T18:59:00', [[D + 'T10:00:00', 'E01', 'in'], [D + 'T14:00:00', 'E01', 'out'], [D + 'T15:00:00', 'E01', 'in']], { sched: sched(A) }).locked,
    lockAt(D + 'T19:04:00', [[D + 'T10:00:00', 'E01', 'in'], [D + 'T14:00:00', 'E01', 'out'], [D + 'T15:00:00', 'E01', 'in']], { sched: sched(A) }).sys], [false, '19:00']);
  check('K52', '二段班 10–14／17–21 連續上班 → 18:00 鎖', lockAt(D + 'T18:04:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(Z) }).sys, '18:00');
  check('K53', '二段班照段打卡 10–14、17:00 上班 → 21:00 鎖', lockAt(D + 'T21:04:00', [[D + 'T10:00:00', 'E01', 'in'], [D + 'T14:00:00', 'E01', 'out'], [D + 'T17:00:00', 'E01', 'in']], { sched: sched(Z) }).sys, '21:00');
  check('K54', '班別休息欄位壞（-5）也不影響（不讀休息）→ 18:00', lockAt(D + 'T18:04:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched({ [IDX]: { t: 'H', s: 'BAD' } }) }).sys, '18:00');
  check('K55', '格子的班別在班別清單找不到也照樣 8（只看日別）→ 18:00', lockAt(D + 'T18:04:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched({ [IDX]: { t: 'H', s: 'QQ' } }) }).sys, '18:00');
  check('K56', '上班日 W 排 A 班（10 小時日）→ 20:00 鎖（現行，不扣）', lockAt(D + 'T20:04:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched({ [IDX]: { t: 'W', s: 'A' } }) }).sys, '20:00');
  const CF = { NO_PUNCH_BREAK_START: '12:00', NO_PUNCH_BREAK_END: '13:00' };
  check('K57', '央廚休息日排 K 班 08–17、08:00 上班 → 17:00 鎖（照現行扣固定休息帶 12–13）', [lockAt(D + 'T16:59:00', [[D + 'T08:00:00', 'E01', 'in']], { sched: sched({ [IDX]: { t: 'H', s: 'K' } }), config: CF }).locked,
    lockAt(D + 'T17:04:00', [[D + 'T08:00:00', 'E01', 'in']], { sched: sched({ [IDX]: { t: 'H', s: 'K' } }), config: CF }).sys], [false, '17:00']);
  check('K58', '央廚上班日 08:00 上班 → 19:00 鎖（10 小時＋休息帶，現行）', lockAt(D + 'T19:04:00', [[D + 'T08:00:00', 'E01', 'in']], { sched: sched(W), config: CF }).sys, '19:00');
  const HQ = { NO_PUNCH_BREAK_START: '14:00', NO_PUNCH_BREAK_END: '15:00' };
  check('K59', '總部例假 09:00 上班 → 18:00 鎖（扣 14–15）', lockAt(D + 'T18:04:00', [[D + 'T09:00:00', 'E01', 'in']], { sched: sched(R_), config: HQ }).sys, '18:00');
}

console.log('\n════ 七、鎖住之後、跨午夜、同時寫卡 ════');
{
  const m = world(D + 'T18:04:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(H) });
  status(m);
  const pi = punch(m, 'in'), po = punch(m, 'out');
  check('K60', '鎖住後按上班、按下班都不收，字講 8 小時、隔天 05:00 才能打（鎖 11 小時照舊）',
    [pi.status, po.status, po.reason, po.hint], ['cap_locked', 'cap_locked', '今天是休假日，出勤上限 8 小時（含已核准請假、出差），系統在 18:00 幫你記了下班卡，超過的時數不計', '12/6 05:00 以後才能再打卡']);
  m.setNow(D2 + 'T05:00:00');
  check('K61', '隔天 05:00 打上班 → 收', punch(m, 'in').ok, true);
  check('K62', '鎖住後再開頁也是同一張系統卡、cap_h 8', (() => { const m2 = world(D + 'T19:00:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(H) }); status(m2); const s = status(m2); return [sysHm(m2), s.cap_h]; })(), [['12-05 18:00'], 8]);
}
{
  // 跨午夜：12/5（休息日）22:00 上班 → 隔天 06:00 鎖；12/6 是上班日也照開始那天
  const m = world(D2 + 'T06:04:00', [[D + 'T22:00:00', 'E01', 'in']], { sched: sched({ [IDX]: { t: 'H' }, [IDX + 1]: { t: 'W', s: 'N' } }) });
  check('K63', '跨午夜：休息日 22:00 上班 → 隔天 06:00 鎖（看上班卡那天）', status(m).sys_hm, '06:00');
  const m2 = world(D2 + 'T06:04:00', [[D + 'T22:00:00', 'E01', 'in']], { sched: sched({ [IDX]: { t: 'W', s: 'N' }, [IDX + 1]: { t: 'H' } }) });
  check('K64', '跨午夜反過來：上班日 22:00 上班、隔天休息日 → 06:04 不鎖（照 10）', status(m2).locked, false);
  const m3 = world(D2 + 'T06:04:00', [[D + 'T22:00:00', 'E01', 'in']], { sched: sched({ [IDX]: { t: 'H', s: 'NG' } }) });
  check('K65', '跨午夜班 NG 22–07（班別休息 60，不看）→ 隔天 06:00 鎖', status(m3).sys_hm, '06:00');
}
{
  const m = world(D + 'T18:16:00', [[D + 'T10:00:00', 'E01', 'in']], { sched: sched(H) });
  m.sb.capSweep();
  const p = punch(m, 'out');
  m.sb.capSweep();
  check('K66', '掃描、按卡、再掃描：同段只有一張系統卡（18:00）', [sysHm(m), p.status], [['12-05 18:00'], 'cap_locked']);
}

console.log('\n════ 七之二、班表寬限（國定假日上班日才可能）提示、打卡頁字句 ════');
{
  const m = world(D + 'T18:30:00', [], { sched: sched(H) });
  m.sb.capCheck_ = () => ({ locked: false, in_block: false, grace: T(D + 'T18:00:00'), need_h: 8 });
  check('K67', '（字句保險）寬限結果帶 need_h 8 時開頁回 cap_h 8', m.sb.capStatusFor_(m.self, ME, null), { locked: false, in_block: false, grace_hm: '18:00', cap_h: 8 });
  // 8 小時日不給寬限：前一天排跨夜上班格、REST_CAP_ON '2'、寬限條件全部成立（stub）→ 照樣在第 8 小時寫卡
  const gw = world(D + 'T08:20:00', [[D + 'T00:15:00', 'E01', 'in']], { sched: sched({ [IDX - 1]: { t: 'W', s: 'NG' }, [IDX]: { t: 'H' } }), props: { REST_CAP_ON: '2' } });
  ['capGraceLate_', 'capGraceSingle_'].forEach((f) => { gw.sb[f] = () => true; }); gw.sb.capGraceMultiCached_ = () => false;
  check('K67b', '休息日（前一天跨夜上班格、寬限條件都成立）08:20 開頁 → 不給寬限、08:15 寫系統卡', [status(gw).sys_hm, sysHm(gw)], ['08:15', ['12-05 08:15']]);
  const g2 = world(D + 'T10:20:00', [[D + 'T00:15:00', 'E01', 'in']], { sched: sched({ [IDX - 1]: { t: 'W', s: 'NG' }, [IDX]: { t: 'H' } }), props: { REST_CAP_ON: '2', CAP8_REST_ON: undefined } });
  ['capGraceLate_', 'capGraceSingle_'].forEach((f) => { g2.sb[f] = () => true; }); g2.sb.capGraceMultiCached_ = () => false;
  check('K67c', '同上、開關關：照現行給寬限（回 grace_hm、不寫卡）', [status(g2).grace_hm, sysHm(g2)], ['10:15', []]);
  m.sb.capCheck_ = () => ({ locked: false, in_block: false, grace: T(D + 'T20:00:00') });
  check('K68', '寬限沒代記、10 小時日：回應跟改版前逐字相同（沒有 cap_h）', m.sb.capStatusFor_(m.self, ME, null), { locked: false, in_block: false, grace_hm: '20:00' });
  // 打卡頁：抽出兩個字句函式實跑（不開瀏覽器）
  const html = fs.readFileSync(path.join(ROOT, 'clock-line.html'), 'utf8');
  const g = /function capGraceText\(hm, h\) \{[^\n]*\}/.exec(html);
  const vm = require('vm'), ctx = {}; vm.createContext(ctx); vm.runInContext(g[0], ctx);
  check('K69', '打卡頁寬限字句：cap_h 8 講 8、沒有講 10（其餘逐字不變）', [ctx.capGraceText('18:00', 8), ctx.capGraceText('20:00')],
    ['已滿 8 小時：按下班會記在 18:00，之後今天不能再打上班卡。早就下班了？請送忘打卡單補實際時間。', '已滿 10 小時：按下班會記在 20:00，之後今天不能再打上班卡。早就下班了？請送忘打卡單補實際時間。']);
  check('K69b', '打卡頁上班鍵：cap_h 8 →「今天已滿 8 小時」、沒有 → 10', /'（今天已滿 ' \+ \(status\.cap\.cap_h === 8 \? 8 : 10\) \+ ' 小時）'/.test(html), true);
  const scripts = html.split('<script').slice(1).map((x) => x.slice(x.indexOf('>') + 1, x.indexOf('</script>'))).filter((x) => x.trim() && !/^\s*\{/.test(x));
  let bad = 0; scripts.forEach((x) => { try { new vm.Script(x); } catch (e) { bad++; } });
  check('K69c', '打卡頁內嵌程式語法都能解析', bad, 0);
}

console.log('\n════ 八、讀取次數（開關關＝不多讀）════');
{
  const ev = [[D + 'T10:00:00', 'E01', 'in']];
  const count = (props) => {
    const m = world(D + 'T18:30:00', ev, { sched: sched(H), hol: [['2026-12', D]], props });
    let n = 0; const orig = m.self.getSheetByName;
    m.self.getSheetByName = (nm) => { if (nm === 'sched_pub' || nm === 'payroll_holiday') n++; return orig(nm); };
    const reads = []; const gp = m.sb.PropertiesService.getScriptProperties;
    m.sb.PropertiesService = { getScriptProperties: () => { const p = gp(); return Object.assign({}, p, { getProperty: (k) => { reads.push(k); return p.getProperty(k); } }); } };
    status(m);
    return { n, cap8: reads.filter((k) => k === 'CAP8_REST_ON').length };
  };
  check('K70', '開關沒設：sched_pub／payroll_holiday 一次都不讀（只多讀一次開關屬性）', count({ CAP8_REST_ON: undefined }), { n: 0, cap8: 1 });
  check('K71', '收卡關：連開關屬性都不讀', count({ REST_CAP_ON: undefined }), { n: 0, cap8: 0 });
  check('K72', '開關開、18:30 要照 8 寫系統卡：快取那次讀一次班表＋寫卡前重讀一次（擋項 2），payroll_holiday 一次都不讀', count({}), { n: 2, cap8: 1 });
  {
    const m = world(D + 'T15:00:00', ev, { sched: sched(H) });
    let n = 0; const orig = m.self.getSheetByName; m.self.getSheetByName = (nm) => { if (nm === 'sched_pub') n++; return orig(nm); };
    status(m); status(m);
    check('K72b', '開關開、還沒到 8：只讀一次班表（第二次走快取），不重讀', n, 1);
  }
}

console.log('\n════ 九、門檻只經 capNeedH_／capDayRule_（掃原始碼）════');
{
  const src = fs.readFileSync(path.join(ROOT, 'apps-script/Cap10.gs'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const lines = src.split('\n');
  const capH = lines.map((l, i) => [i, l]).filter(([, l]) => /\bCAP_H\b/.test(l)).map(([, l]) => l.trim());
  // 允許：定義、capDayRule_ 的預設、鎖住字句換算、capDayText_／capCheck_ 的 8／10 二選一（都只拿 CAP_H 當「不是 8 就是 10」）
  const allowed = (l) => /^var CAP_H = 10;$/.test(l) || /CAP_REST_H/.test(l) || /return CAP_H;/.test(l) || /^var h = CAP_H;$/.test(l) || /h = CAP_H; \}$/.test(l) || /^var sys = null, needH = CAP_H;$/.test(l);
  check('K80', 'CAP_H 只出現在 capNeedH_／capLockNeedH_／capMakeNeed_／capRestDayH_ 與 8／10 二選一的地方', capH.filter((l) => !allowed(l)), []);
  const tens = lines.filter((l) => /[^\d.]10 \* 3600000|\b10\s*\*\s*3600000|>=\s*10\b|36000000\b/.test(l));
  check('K81', '沒有別處直接寫 10 小時（10 * 3600000、>= 10、36000000）', tens.map((l) => l.trim()), []);
  const judge = lines.filter((l) => /\* 3600000/.test(l) && /need|CAP_H|CAP_REST_H/.test(l)).map((l) => l.trim());
  check('K82', '門檻換成毫秒只在 capJudge_（needH）、capCheck_（tNeed、寫卡前重讀的條件）、capLockNeedH_（字句）、capReach_ 預設、capApproveCap8_（核定合計上限 8，2026-12-04 驗收補）', judge.filter((l) => !/needH \* 3600000|tNeed \* 3600000|capNeedH_\(null\) \* 3600000|CAP_H \* 3600000 \? CAP_REST_H|r\.today_ms >= CAP_REST_H \* 3600000|^over = sum > CAP_REST_H \* 3600000;$/.test(l)), []);
}

done();
