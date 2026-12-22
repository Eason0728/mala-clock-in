/* 多店寬限的兩道「多一層保險」（2026-12-22 資深補審 R4：以前拿掉都沒有任何測試會變紅）
 *   Cap10.gs capGraceRosterMap_  「本店名冊那一筆的工號要是本人」：`R.ids[hit[0]] !== String(me.emp_id)` → 回 null＝照舊收卡
 *   Cap10.gs capGraceMulti_      最後一道 `if (CAP_GRACE_RD_ERR_ !== e0) return false;`：判斷途中班表讀取出過錯＝照舊收卡
 *
 * 為什麼之前守不住：這兩道在「正常讀取路徑」碰不到——
 *   ① 本店名冊讀回來時，本人那一列的工號一定等於 me.emp_id；唯一碰得到的是「名冊快取 cgm:（10 分鐘）還留著舊工號」（同名換了工號）。
 *      這裡直接放一份舊工號的 cgm: 快取重現（是真實會發生的情境，不必換函式）。
 *   ② 判斷途中讀取出錯，本來就會讓前面的判斷回 bad／丟錯而先停下；CAP_GRACE_RD_ERR_ 在最後一道之前不會變。
 *      用既有測試架構無法在不走到 bad 的前提下讓計數變動，所以這裡把「讀別店班表」的 capGraceAtStrict_ 包一層：
 *      原結果照回、只在讀別店時多把計數加 1（＝模擬讀取過程出了一次錯，但那家店的班表本身讀到了）。這是最接近的替代，不是真的壞試算表。
 * 每個案例都有對照組（沒動手腳時照樣給寬限），證明紅燈是那一道保險造成、不是別的原因。
 * 名字一律假名（測試甲）；工號 E01、J05、E99 都是假的。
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

console.log('\n════ G1：本店名冊那一筆的工號要是本人（capGraceRosterMap_）════');
check('G1-ctl', '對照：本店沒排、金山身分排 11:30–20:30（晚 5 小時）→ 給寬限（寬限本來就會給）', sweep(world()), GRACE);
{
  const m = world(); seedSelfRoster(m, ['E01']);
  check('G1-a', '正常通過：本店名冊快取裡本人工號 E01＝me.emp_id → 仍給寬限（快取路徑本身沒壞）', sweep(m), GRACE);
}
{
  const m = world(); seedSelfRoster(m, ['E99']);
  check('G1-b', '被擋：本店名冊快取留著同名的舊工號 E99（≠ 本人 E01）、本店名冊只有這一筆同名 → 不給寬限、照舊 01:30 收卡', sweep(m), CARD);
}

console.log('\n════ G2：判斷途中班表讀取出過錯就照舊（capGraceMulti_ 最後一道 CAP_GRACE_RD_ERR_ !== e0）════');
/** 包住 capGraceAtStrict_：讀別店（code mztjs）班表之後把讀取錯誤計數加 1（原回傳值不動）。sandbox 的全域函式可以直接換。 */
function wrapPeerErr(m, bump) {
  const orig = m.sb.capGraceAtStrict_;
  let calls = 0, peerCalls = 0;
  m.sb.capGraceAtStrict_ = function (alias, empId, inMs) {
    calls++;
    const r = orig.apply(this, arguments);
    if (alias === 'mztjs') { peerCalls++; if (bump) m.sb.CAP_GRACE_RD_ERR_++; }
    return r;
  };
  return () => [calls > 0, peerCalls];
}
{
  const m = world(); const seen = wrapPeerErr(m, false);
  check('G2-ctl', '正常通過（對照）：包了函式但不加錯誤計數、金山班表讀到、恰好一家對到班 → 給寬限；且確實走過讀別店那一步', [sweep(m), seen()[1] >= 1], [GRACE, true]);
}
{
  const m = world(); const seen = wrapPeerErr(m, true);
  const res = sweep(m), [any, peer] = seen();
  check('G2-a', '被擋：同一組資料、讀別店班表時錯誤計數 +1（讀到了一家對得上的班，但這次判斷出過錯）→ 不給寬限、照舊 01:30 收卡', [res, any, peer >= 1], [CARD, true, true]);
}

done();
