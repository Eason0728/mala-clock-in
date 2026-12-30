/* 補測（只加測試）：Cap10.gs capGraceRosterMap_ 本店名冊那一格 `if (hit.length !== 1 || R.ids[hit[0]] !== String(me.emp_id)) return null;`
 * 的另一半「本店名冊裡找不到本人姓名（hit.length 為 0）」。#361（cap10-grace-guards）只測了「找得到但工號不是本人」。
 * 情境：本店名冊快取 cgm:（10 分鐘）留著舊名單，裡面已經沒有「測試甲」（同工號改名、或舊名單沒有他）→ 名冊判不了 → 照舊 01:30 收卡。
 * 註：這一半在現行程式裡等價於工號比對（找不到時 R.ids[undefined] 也不等於本人工號），所以這支是「行為鎖」而不是變異測試能抓的缺口。
 * 名字一律假名；工號 E01、J05 都是假的。
 */
'use strict';
const { make, T, at, check, done, R } = require('./helpers/gs-sandbox');
const { setMulti } = require('./helpers/cap-multi');
const CAP_SRC_REAL = R('apps-script/Cap10.gs');
const CAP_2 = CAP_SRC_REAL.replace('var CAP_SINGLE_STORES = 9;', 'var CAP_SINGLE_STORES = 2;');   // 測試世界只有兩家店
const CAP_SRC = setMulti(CAP_2, true);
if (CAP_2 === CAP_SRC_REAL) throw new Error('找不到 CAP_SINGLE_STORES');

const D = '2026-12-10', D2 = '2026-12-11', IDX = 11;   // 12/10＝T02（11/29 起）第 11 格
const HERE = Object.assign({ accuracy: 10 }, at(3));
const SP_HEAD = ['store', 'period', 'seq', 'data', 'last_op', 'updated_at'];
const ME = { emp_id: 'E01', name: '測試甲', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const PEER = { emp_id: 'J05', name: '測試甲', key: 'KJ05', device_id: 'DJ05', active: 'TRUE' };
// 光復 10:53 上、13:34 下、17:52 上，之後沒刷；滿 10 小時＝12/11 01:30
const EV = [[D + 'T10:53:00', 'E01', 'in'], [D + 'T13:34:00', 'E01', 'out'], [D + 'T17:52:00', 'E01', 'in']];
const W = (s) => ({ t: 'W', s });
const pub = (rows, shifts) => JSON.stringify({ start: '2026-11-29', shifts: (shifts || []).map(([id, s, e]) => ({ id, name: id, start: s, end: e })),
  rows: rows.map(([emp, cell]) => ({ emp_id: emp, name: '測試', cells: Array.from({ length: 28 }, (_, i) => (i === IDX ? cell : { t: '' })) })) });
// 光復這期有發布、沒有他的列（確定沒排）；金山身分排 11:30–20:30（滿 10 那刻 01:30 晚 5 小時）
const SCHED = { '': pub([['E77', W('X')]], [['X', '09:00', '18:00']]), mztjs: pub([['J05', W('S')]], [['S', '11:30', '20:30']]) };

function world() {
  const m = make({ now: T(D2 + 'T01:45:00'), props: { REQ_BIND_FROM: 'off', REST_CAP_ON: '2' },
    self: { roster: [ME], events: EV }, peers: { SS_B: { roster: [PEER], events: [] } } });
  m.run(CAP_SRC);
  m.sb.REST_PEERS_ = [{ code: 'mztjs', ss: 'SS_B' }, { code: 'gf', ss: 'SELF' }];
  const sh = m.self.insertSheet('sched_pub');
  sh.appendRow(SP_HEAD);
  Object.keys(SCHED).forEach((alias) => sh.appendRow([alias, 'T02', 1, SCHED[alias], 'op', '']));
  return m;
}
const status = (m) => m.sb.handleLiffStatus_({ id_token: 'TOK_U1' });
const sysHm = (m) => m.self.sh.events.values.filter((r) => r.indexOf('system_cap') >= 0).map((r) => String(r[0]).slice(5, 16).replace('T', ' '));
const sweep = (m) => { m.sb.capSweep(); const c = status(m).cap || {}; return [sysHm(m), c.locked ? 'LOCK' + c.sys_hm : c.grace_hm ? 'grace' + c.grace_hm : 'free']; };
const CARD = [['12-11 01:30'], 'LOCK01:30'], GRACE = [[], 'grace01:30'];
/** 放一份本店（SELF）的名冊快取 cgm:（格式同 capGraceRosterRead_ 寫的），ids 可以是舊工號 */
const seedSelfRoster = (m, ids) => {
  m.cache['cgm:SELF'] = { v: JSON.stringify({ v: 1, store: 'SELF', n: 1, names: ['測試甲'], ids }), exp: m.sb.__now + 600 * 1000 };
};


console.log('\n════ S1：本店名冊快取裡找不到本人姓名（capGraceRosterMap_ hit.length 為 0）════');
check('S1-ctl', '對照：本店名冊快取有「測試甲」、工號 E01 → 給寬限', (() => { const m = world(); m.cache['cgm:SELF'] = { v: JSON.stringify({ v: 1, store: 'SELF', n: 1, names: ['測試甲'], ids: ['E01'] }), exp: m.sb.__now + 600 * 1000 }; return sweep(m); })(), GRACE);
check('S1-a', '被擋：本店名冊快取只有別人「測試乙」（沒有本人姓名）→ 不給寬限、照舊 01:30 收卡', (() => { const m = world(); m.cache['cgm:SELF'] = { v: JSON.stringify({ v: 1, store: 'SELF', n: 1, names: ['測試乙'], ids: ['E01'] }), exp: m.sb.__now + 600 * 1000 }; return sweep(m); })(), CARD);
check('S1-b', '被擋：本店名冊快取是空名單（0 筆在職）→ 不給寬限、照舊 01:30 收卡', (() => { const m = world(); m.cache['cgm:SELF'] = { v: JSON.stringify({ v: 1, store: 'SELF', n: 0, names: [], ids: [] }), exp: m.sb.__now + 600 * 1000 }; return sweep(m); })(), CARD);

done();
