/* 滿 10 小時收卡：班表寬限「兩家以上名冊在職的人」（2026-12-15 主管「照建議改」，推翻 11/23「排除跨店的人」；
 * Cap10.gs capGraceOk_／capGraceMulti_／capGraceRosterMap_／capGraceSchedAt_；設計 docs/cap10-newdef/sched-grace-multi.md）
 *
 * 規則白話版（開關：程式常數 CAP_GRACE_MULTI_ON 恰為 true＋那家店 REST_CAP_ON 恰為 '2'；任何一個不是 → 跟改版前一樣）：
 *   1. 只在 11/23 那條路（只在本店名冊在職、本店班表晚超過 30 分）不給的時候才看這條；兩家以上名冊在職的人也可以拿寬限。
 *   2. 名冊：九家（測試世界換成 2～3 家）都讀取成功、REST_PEERS_ 家數夠、這個姓名在每一家至多一筆在職、本店恰一筆是本人、至少一家別店也有。
 *   3. 班表：本店對到班就用本店；本店「確定完全沒排」（這期有發布、沒有這個人的列或空白格）才看別家店身分的班，恰好一家對到才用；任何一家判不了（沒發布、格子壞）照舊。
 *      本店有排但對不到（例假、休息、上班卡比下班晚）、零家、兩家以上 → 照舊收卡。
 *   4. 滿 10 那一刻比用到的班表下班晚「超過」30 分才給（剛好 30 照舊）；10／8 小時門檻、取整、假單全部不動；只停系統主動代記（掃描、開頁、按上班）。
 *
 * 手算對照（光復＝本店 gf、金山＝別家店 mztjs；同仁「測試甲」光復工號 E01、金山工號 J05；期別 T02 從 11/29 起，12/10 是第 11 格）：
 *   M1  12/10 光復 10:53 上、13:34 下、17:52 上，之後沒刷；光復班表沒有他；金山身分排 11:30–20:30。
 *       取整 11:00–13:30＝2.5 小時；18:00 起再 7.5 小時 → 滿 10＝12/11 01:30；比 20:30 晚 5 小時 → 開關開：不寫卡、開頁回 grace 01:30。
 *   M1b 同 M1、常數明確 false（換版前的行為；出貨值是 true，見 M0）→ 照現狀 01:30 系統卡。M1c 同 M1、REST_CAP_ON '4' → 照現狀 01:30（'4' 不走這條）。
 *   M2  只在光復名冊的人（金山那一筆是別人）：光復有班晚超過 30 分 → grace（11/23 那條路）；光復沒排 → 01:30 卡；光復有班沒晚 → 卡。開關開、關逐案相同。
 *   M3  同名多筆：金山兩筆「測試甲」在職 → 01:30 卡；光復兩筆、金山一筆 → 01:30 卡。
 *   M4  讀取失敗：金山沒有 roster 分頁 → 卡；REST_PEERS_ 多列一家打不開的店 → 卡。
 *   M5  名單不齊：用正式門檻 9 家、世界只有 2 家 → 卡。
 *   M6  沒班表：光復、金山都沒排 → 卡；金山那天是例假 R → 卡。
 *   M7  光復那天有排例假 R（有排、不是空白）、金山 W → 不去看金山 → 卡。
 *   M8  光復自己排 09:00–18:00（取整 10:53→11:00 起）而且名冊兩家 → 用光復的班：01:30 比 18:00 晚 → grace；開關關 → 卡。
 *   M9  光復自己排 16:00–01:15：01:30 只晚 15 分 → 卡（不去看金山）。
 *   M10 金山排 11:30–01:00（跨午夜）：01:30 剛好晚 30 → 卡；11:30–00:45 → 晚 45 → grace。
 *   M11 三家：金山、竹北（mztgf）兩家身分都排了當天的班 → 卡。
 *   M12 本人按下班（12/11 01:50）→ 照舊：系統卡 01:30、cap_locked。
 *   M13 隔天 08:00 本人按上班 → 放行（寫一張上班卡、沒有系統卡）。
 *   M14 常數 true／false 的屬性讀取順序完全相同（不多讀任何屬性）；常數 false 不寫 cgm: 快取鍵。
 * 2026-12-15 補測（第八節）：M0 出貨值 true；M18 休息日／例假 8 小時門檻日＋多店者維持排除（含對照組）；M19 別店跨日班（下班在隔日、凌晨上班對到前一天夜班、剛好 30 分）；
 *   M20 本店有班晚超過 30 分的多店者也給寬限；M21 REST_CAP_ON '1'／'3'／'4'；M22 姓名前後、中間、全形空白；M23 三家店其中一家同名多筆就整個照現狀。
 * 2026-12-15 外部審查第 1 輪後補測：M24 單店同仁讀取等價（五情境 × 掃描／開頁／按上班 × 冷／熱快取，常數 true＝false＝主線 8949706，逐次比開表、分頁、快取鍵、屬性；
 *   M24-m 多店者本店有班只晚 15 分也逐次相同；M24-ctl 拿掉門檻會被抓到）；M25 本店班表損壞／不確定（缺 cells、截短、null 格、t 不認得、同工號兩列、JSON 壞、rows 不是陣列、
 *   沒發布、前一天那格壞、別店截短、快取索引遺失本期）→ 照舊，實例（有發布、沒他的列）仍給；M26 同一次判斷本店班表先失敗後成功 → 照舊；M11c–e 別店判不了／例假。
 *   M28（2026-12-15 2b 缺口）：本店他的列 cells 截短但那格 W 還在、同工號兩列後一列 W → 多店者照舊收卡、單店者跟主線相同（讀取逐次相同）；M28-ctl 拿掉修正會被抓到。
 *   名字一律假名（測試甲、測試乙…）。
 */
'use strict';
const { make, T, at, check, done, R } = require('./helpers/gs-sandbox');
const { execFileSync } = require('child_process');
const CAP_SRC_REAL = R('apps-script/Cap10.gs');
// 測試世界只有 2～3 家店：「REST_PEERS_ 至少 9 家」換成 2（M5 用正式 9）。
// 2026-12-15 常數出貨值改成 true（九店只換版一次）：「關著＝照現狀」的各案一律明確把常數換成 false 載入（CAP_OFF），新行為明確換成 true（CAP_SRC）——不靠出貨值，出貨值另用 M0 釘住。
const { setMulti } = require('./helpers/cap-multi');
const CAP_2 = CAP_SRC_REAL.replace('var CAP_SINGLE_STORES = 9;', 'var CAP_SINGLE_STORES = 2;');
const CAP_OFF = setMulti(CAP_2, false);
const CAP_SRC = setMulti(CAP_2, true);
const CAP_REAL_ON = setMulti(CAP_SRC_REAL, true);
if (CAP_2 === CAP_SRC_REAL || CAP_SRC === CAP_OFF || CAP_REAL_ON.indexOf('var CAP_SINGLE_STORES = 9;') < 0) throw new Error('找不到 CAP_SINGLE_STORES／CAP_GRACE_MULTI_ON');

const D = '2026-12-10', D2 = '2026-12-11', IDX = 11;   // 12/10＝T02 第 11 格（T02 從 11/29 起）
const HERE = Object.assign({ accuracy: 10 }, at(3));
const SP_HEAD = ['store', 'period', 'seq', 'data', 'last_op', 'updated_at'];
const ME = { emp_id: 'E01', name: '測試甲', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const OTHER = { emp_id: 'E09', name: '測試丙', key: 'K9', device_id: 'D9', active: 'TRUE' };
const peerRow = (id, name) => ({ emp_id: id, name: name || '測試 甲', key: 'K' + id, device_id: 'D' + id, active: 'TRUE' });   // 名字中間有空白：同一人認定去空白
const EV = [[D + 'T10:53:00', 'E01', 'in'], [D + 'T13:34:00', 'E01', 'out'], [D + 'T17:52:00', 'E01', 'in']];

/** 一期班表：rows＝[[工號, 格子]]（格子放在第 IDX 格，其他格空白）；shifts＝[[id, start, end]]；cellsAt＝{格序: 格子}（多格；給了就不看 cell） */
const pub = (rows, shifts) => JSON.stringify({ start: '2026-11-29', shifts: (shifts || []).map(([id, s, e]) => ({ id, name: id, start: s, end: e })),
  rows: rows.map(([emp, cell]) => ({ emp_id: emp, name: '測試', cells: Array.from({ length: 28 }, (_, i) => (cell && cell.at ? (cell.at[i] || { t: '' }) : i === IDX ? cell : { t: '' })) })) });
const AT = (at) => ({ at });   // pub 的格子寫法：多格 {格序: 格子}
// 本店（光復）這期有發布、但沒有他的列（實例：他的班排在金山身分）。2026-12-15 審查 RARE-1 起「本店這期沒發布」＝判不了（照舊），
// 所以「只想測別家店班表」的情境一律帶這一份，讓本店是「確定沒排」。
const OWN0_ = () => pub([['E77', W('X')]], [['X', '09:00', '18:00']]);
const withOwn = (o) => Object.assign({ '': OWN0_() }, o);
const W = (s) => ({ t: 'W', s });

/** opt：cap（REST_CAP_ON，預設 '2'）、multi（null＝常數明確換成 false；預設 true）、selfRoster、peers（{SS_B:{code, roster}}）、
 *  sched（{alias: pub()}；alias '' 是光復）、real（用正式 9 家門檻）、extraPeers（REST_PEERS_ 多列的店） */
function world(now, opt) {
  opt = opt || {};
  const props = Object.assign({ REQ_BIND_FROM: 'off', REST_CAP_ON: opt.cap === undefined ? '2' : opt.cap }, opt.props || {});
  if (opt.prop) props.CAP_GRACE_MULTI = opt.prop;
  const peers = opt.peers === undefined ? { SS_B: { code: 'mztjs', roster: [peerRow('J05')] } } : opt.peers;
  const pb = {};
  Object.keys(peers).forEach((id) => { pb[id] = { roster: peers[id].roster, events: peers[id].events || [] }; });
  const m = make({ now: T(now), props, self: { roster: opt.selfRoster || [ME], events: opt.events || EV }, peers: pb });
  m.run(opt.src || (opt.real ? CAP_REAL_ON : opt.multi === null ? CAP_OFF : CAP_SRC));   // src：指定整份 Cap10（第九節主線對照）
  m.sb.REST_PEERS_ = Object.keys(peers).map((id) => ({ code: peers[id].code, ss: id })).concat([{ code: 'gf', ss: 'SELF' }], opt.extraPeers || []);
  Object.keys(peers).forEach((id) => { if (peers[id].noRoster) delete m.peers[id].sh.roster; });
  const sh = m.self.insertSheet('sched_pub');
  sh.appendRow(SP_HEAD);
  const sched = opt.sched === undefined ? { '': pub([['E77', W('X')]], [['X', '09:00', '18:00']]), mztjs: pub([['J05', W('MDGF.S3')]], [['MDGF.S3', '11:30', '20:30']]) } : opt.sched;
  Object.keys(sched).forEach((alias) => sh.appendRow([alias, 'T02', 1, sched[alias], 'op', opt.updated || '']));
  return m;
}
const status = (m) => m.sb.handleLiffStatus_({ id_token: 'TOK_U1' });
const punch = (m, type) => m.sb.handleLiffPunch_(Object.assign({ id_token: 'TOK_U1', type: type, confirm_same: true }, HERE));
const sysHm = (m) => m.self.sh.events.values.filter((r) => r.indexOf('system_cap') >= 0).map((r) => String(r[0]).slice(5, 16).replace('T', ' '));
/** 01:45 掃描一次、再開頁 → [系統卡, 開頁結果] */
const sweep = (m, t) => { m.setNow(t || D2 + 'T01:45:00'); m.sb.capSweep(); const c = status(m).cap || {}; return [sysHm(m), c.locked ? 'LOCK' + c.sys_hm : c.grace_hm ? 'grace' + c.grace_hm : 'free']; };
const CARD = [['12-11 01:30'], 'LOCK01:30'], GRACE = [[], 'grace01:30'];

console.log('\n════ 零、出貨值 ════');
check('M0', '出貨值：Cap10.gs 的 CAP_GRACE_MULTI_ON 是 true（2026-12-15 大腦決定、九店只換版一次）；正式門檻 CAP_SINGLE_STORES 仍是 9；setMulti 換得動（換成 false 與出貨不同）',
  [/var CAP_GRACE_MULTI_ON = true;/.test(CAP_SRC_REAL), /var CAP_SINGLE_STORES = 9;/.test(CAP_SRC_REAL), setMulti(CAP_SRC_REAL, false) !== CAP_SRC_REAL, (CAP_SRC_REAL.match(/var CAP_GRACE_MULTI_ON =/g) || []).length], [true, true, true, 1]);

console.log('\n════ 一、實例：打卡店沒有他的班、別家店身分有排 ════');
check('M1★', '光復 10:53／13:34／17:52 上、沒下班；光復班表沒有他、金山身分排 11:30–20:30；滿 10＝01:30 晚 5 小時 → 不寫卡、開頁 grace 01:30',
  sweep(world(D2 + 'T01:45:00')), GRACE);
check('M1b', '同上、常數明確 false（換版前的行為）→ 照現狀 01:30 系統卡、鎖', sweep(world(D2 + 'T01:45:00', { multi: null })), CARD);
check('M1b2', "同上、常數 false、有人設了屬性 CAP_GRACE_MULTI='1' → 照現狀（沒有屬性開關）", sweep(world(D2 + 'T01:45:00', { multi: null, prop: '1' })), CARD);
check('M1c', "同上、REST_CAP_ON '4' → 照現狀（'4' 不走多店寬限）", sweep(world(D2 + 'T01:45:00', { cap: '4' })), CARD);
check('M1d', "同上、REST_CAP_ON '1' → 照現狀", sweep(world(D2 + 'T01:45:00', { cap: '1' })), CARD);
check('M1e', '光復這期沒發布（sched_pub 沒有光復那列）→ 2026-12-15 審查 RARE-1 起＝判不了（分不出沒發布與快取遺失），不看金山 → 照現狀收卡（原本預期 grace，改嚴）',
  sweep(world(D2 + 'T01:45:00', { sched: { mztjs: pub([['J05', W('MDGF.S3')]], [['MDGF.S3', '11:30', '20:30']]) } })), CARD);

console.log('\n════ 二、只在一家名冊的人：開關開、關逐案相同 ════');
{
  const single = { SS_B: { code: 'mztjs', roster: [peerRow('J05', '測試丙')] } };   // 金山那一筆是別人
  const cases = [
    ['光復有班 09:00–18:00（晚超過 30）', { '': pub([['E01', W('A')]], [['A', '09:00', '18:00']]) }, GRACE],
    ['光復沒排（金山也沒有他）', undefined, CARD],
    ['光復有班 16:00–01:15（只晚 15）', { '': pub([['E01', W('A')]], [['A', '16:00', '01:15']]) }, CARD],
    ['完全沒有 sched_pub 資料', {}, CARD],
  ];
  cases.forEach(([label, sched, want], i) => {
    const on = sweep(world(D2 + 'T01:45:00', { peers: single, sched }));
    const off = sweep(world(D2 + 'T01:45:00', { peers: single, sched, multi: null }));
    check('M2-' + (i + 1), '單店同仁、' + label + '：開關開＝開關關＝預期', [on, off], [want, want]);
  });
}

console.log('\n════ 三、同名多筆、讀取失敗、名單不齊、沒班表 → 照現狀 ════');
check('M3a', '金山名冊兩筆「測試甲」在職 → 照現狀', sweep(world(D2 + 'T01:45:00', { peers: { SS_B: { code: 'mztjs', roster: [peerRow('J05'), peerRow('J06')] } } })), CARD);
check('M3b', '光復名冊兩筆「測試甲」在職（金山一筆）→ 照現狀',
  sweep(world(D2 + 'T01:45:00', { selfRoster: [ME, Object.assign({}, ME, { emp_id: 'E02', key: 'K2', device_id: 'D2', line_user_id: 'U2' })] })), CARD);
check('M3c', '金山第二筆同名但已離職（active false）→ 只算一筆 → grace',
  sweep(world(D2 + 'T01:45:00', { peers: { SS_B: { code: 'mztjs', roster: [peerRow('J05'), Object.assign(peerRow('J06'), { active: 'FALSE' })] } } })), GRACE);
check('M4a', '金山沒有 roster 分頁（讀取失敗）→ 照現狀', sweep(world(D2 + 'T01:45:00', { peers: { SS_B: { code: 'mztjs', roster: [peerRow('J05')], noRoster: true } } })), CARD);
check('M4b', 'REST_PEERS_ 多列一家打不開的店（讀取失敗）→ 照現狀', sweep(world(D2 + 'T01:45:00', { extraPeers: [{ code: 'mztrg', ss: 'SS_GONE' }] })), CARD);
{
  const m = world(D2 + 'T01:45:00');
  const shp = m.self.sh.sched_pub, orig = m.self.getSheetByName;
  m.self.getSheetByName = (nm) => { if (nm === 'sched_pub') throw new Error('讀班表逾時'); return orig(nm); };
  check('M4c', '讀班表丟錯（逾時）→ 照現狀', sweep(m), CARD);
  void shp;
}
check('M5', 'REST_PEERS_ 不足 9 家（正式門檻、世界只有 2 家）→ 照現狀', sweep(world(D2 + 'T01:45:00', { real: true })), CARD);
check('M6a', '光復、金山都沒排 → 照現狀', sweep(world(D2 + 'T01:45:00', { sched: { '': pub([['E77', W('X')]], [['X', '09:00', '18:00']]), mztjs: pub([['J99', W('X')]], [['X', '09:00', '18:00']]) } })), CARD);
check('M6b', '金山身分那天是例假 R → 照現狀', sweep(world(D2 + 'T01:45:00', { sched: withOwn({ mztjs: pub([['J05', { t: 'R' }]], []) }) })), CARD);
check('M6c', '金山身分那格是 W 但班別找不到（格式怪）→ 照現狀', sweep(world(D2 + 'T01:45:00', { sched: withOwn({ mztjs: pub([['J05', W('NOPE')]], [['X', '11:30', '20:30']]) }) })), CARD);

console.log('\n════ 四、本店有排就用本店、不去看別家店 ════');
const BOTH = (own) => ({ '': own, mztjs: pub([['J05', W('MDGF.S3')]], [['MDGF.S3', '11:30', '20:30']]) });
check('M7', '光復那天排例假 R（有排）、金山 W → 不看金山 → 照現狀', sweep(world(D2 + 'T01:45:00', { sched: BOTH(pub([['E01', { t: 'R' }]], [])) })), CARD);
check('M8', '光復自己排 09:00–18:00、兩家名冊 → 用光復的班、晚超過 30 → grace', sweep(world(D2 + 'T01:45:00', { sched: BOTH(pub([['E01', W('A')]], [['A', '09:00', '18:00']])) })), GRACE);
check('M8b', '同上、開關關 → 照現狀（11/23 排除跨店的人）', sweep(world(D2 + 'T01:45:00', { multi: null, sched: BOTH(pub([['E01', W('A')]], [['A', '09:00', '18:00']])) })), CARD);
check('M9', '光復自己排 16:00–01:15、01:30 只晚 15 分 → 照現狀（不因金山 20:30 改判）', sweep(world(D2 + 'T01:45:00', { sched: BOTH(pub([['E01', W('A')]], [['A', '16:00', '01:15']])) })), CARD);

console.log('\n════ 五、30 分門檻、兩家別店都有班 ════');
check('M10a', '金山 11:30–01:00（跨午夜）：01:30 剛好晚 30 → 照現狀', sweep(world(D2 + 'T01:45:00', { sched: withOwn({ mztjs: pub([['J05', W('S')]], [['S', '11:30', '01:00']]) }) })), CARD);
check('M10b', '金山 11:30–00:45：晚 45 → grace', sweep(world(D2 + 'T01:45:00', { sched: withOwn({ mztjs: pub([['J05', W('S')]], [['S', '11:30', '00:45']]) }) })), GRACE);
{
  const peers = { SS_B: { code: 'mztjs', roster: [peerRow('J05')] }, SS_C: { code: 'mztgf', roster: [peerRow('G03')] } };
  const s2 = { mztjs: pub([['J05', W('S')]], [['S', '11:30', '20:30']]), mztgf: pub([['G03', W('S')]], [['S', '12:00', '21:00']]) };
  check('M11a', '三家名冊、金山與竹北身分都排了當天的班 → 照現狀', sweep(world(D2 + 'T01:45:00', { peers, sched: s2 })), CARD);
  check('M11b', '三家名冊、只有竹北身分有班（金山這期有發布、沒有他的列）→ grace', sweep(world(D2 + 'T01:45:00', { peers, sched: withOwn({ mztjs: pub([['J99', W('S')]], [['S', '11:30', '20:30']]), mztgf: s2.mztgf }) })), GRACE);
  check('M11c', '同上、但金山這期沒發布（分不出沒發布與快取遺失＝判不了；疑問 3 定案：任何一家別店判不了就整個照舊）→ 照現狀', sweep(world(D2 + 'T01:45:00', { peers, sched: withOwn({ mztgf: s2.mztgf }) })), CARD);
  check('M11d', '同上、金山身分那格 W 班別找不到（疑問 3 定案：那家判不了 → 整個照舊，不只算竹北）→ 照現狀',
    sweep(world(D2 + 'T01:45:00', { peers, sched: withOwn({ mztjs: pub([['J05', W('NOPE')]], [['S', '11:30', '20:30']]), mztgf: s2.mztgf }) })), CARD);
  check('M11e', '同上、金山身分那天例假 R（確定有排、不是上班）→ 只算竹北 → grace（設計正本「恰好一家對到班」）',
    sweep(world(D2 + 'T01:45:00', { peers, sched: withOwn({ mztjs: pub([['J05', { t: 'R' }]], []), mztgf: s2.mztgf }) })), GRACE);
}

console.log('\n════ 六、本人按下班、按上班 ════');
{
  const m = world(D2 + 'T01:45:00');
  m.sb.capSweep();
  m.setNow(D2 + 'T01:50:00');
  const r = punch(m, 'out');
  check('M12', '寬限中本人 01:50 按下班 → 照舊：系統卡 01:30、cap_locked', [r.status, sysHm(m)], ['cap_locked', ['12-11 01:30']]);
}
{
  const m = world(D2 + 'T08:00:00');
  const r = punch(m, 'in');
  const ins = m.self.sh.events.values.filter((x) => x[1] === 'E01' && x[2] === 'in').length;
  check('M13', '隔天 08:00 本人按上班（前一段開著、已滿 10、符合寬限）→ 放行（多一張上班卡）、沒有系統卡', [r.ok, sysHm(m), ins], [true, [], 3]);
  const m2 = world(D2 + 'T08:00:00', { multi: null });
  const r2 = punch(m2, 'in');
  check('M13b', '同上、開關關 → 照現狀：擋、系統卡 01:30', [r2.ok, r2.status, sysHm(m2)], [false, 'cap_locked', ['12-11 01:30']]);
}

console.log('\n════ 六之二、別家店看到這一段（照現狀，設計文件第 6 節）════');
{
  // 本店＝金山（J05），那一段在光復（E01）：金山只擋不寫、不給寬限（!r.due.store 不成立）＝跟改版前一樣。光復那邊給了寬限就沒有系統卡。
  const m = make({ now: T(D2 + 'T01:45:00'), props: { REQ_BIND_FROM: 'off', REST_CAP_ON: '2' },
    self: { roster: [Object.assign(peerRow('J05'), { line_user_id: 'U1' })], events: [] },
    peers: { SS_G: { roster: [ME], events: EV } } });
  m.run(CAP_SRC);
  m.sb.REST_PEERS_ = [{ code: 'mztjs', ss: 'SELF' }, { code: 'gf', ss: 'SS_G' }];
  const sh = m.peers.SS_G.insertSheet('sched_pub');
  sh.appendRow(SP_HEAD);
  sh.appendRow(['mztjs', 'T02', 1, pub([['J05', W('MDGF.S3')]], [['MDGF.S3', '11:30', '20:30']]), 'op', '']);
  const c = status(m).cap || {};
  const cards = m.self.sh.events.values.concat(m.peers.SS_G.sh.events.values).filter((r) => r.indexOf('system_cap') >= 0).length;
  check('M17', '金山開頁看光復那一段：照現狀擋（顯示 01:30），金山不寫卡；兩邊都沒有系統卡（光復那邊是寬限）', [!!c.locked, c.sys_hm, cards], [true, '01:30', 0],
    '已知殘餘：別家店照現狀擋到那段上班卡後 16 小時，訊息寫「系統幫你記了下班卡」但其實沒有；要不要改由大腦／主管決定');
}

console.log('\n════ 七、屬性讀取、不碰的條件 ════');
{
  const trace = (opt) => {
    const m = world(D2 + 'T01:45:00', opt);
    const keys = []; const gp = m.sb.PropertiesService.getScriptProperties;
    m.sb.PropertiesService = { getScriptProperties: () => { const p = gp(); return Object.assign({}, p, { getProperty: (k) => { keys.push(k); return p.getProperty(k); } }); } };
    status(m); m.sb.capSweep();
    return { keys, cgm: Object.keys(m.cache).filter((k) => /^cgm:/.test(k)).length };
  };
  // 同一個結果（都照現狀收卡）才比讀取順序：'2' 用「兩家都沒排」（多店那段有跑、但不給）；'1' 用實例。給了寬限的情境後續流程本來就不同，不比
  const NONE = { sched: { '': pub([['E77', W('X')]], [['X', '09:00', '18:00']]) } };
  const on = trace(NONE), off = trace(Object.assign({ multi: null }, NONE)), on1 = trace({ cap: '1' }), off1 = trace({ cap: '1', multi: null });
  check('M14', "常數 true／false、結果相同時：屬性讀取順序完全相同（'2'、'1' 各比一次，不多讀任何屬性）；常數 false 不寫 cgm: 快取鍵、true 有跑多店才寫",
    [JSON.stringify(on.keys) === JSON.stringify(off.keys), JSON.stringify(on1.keys) === JSON.stringify(off1.keys), off.cgm, on.cgm > 0], [true, true, 0, true]);
  const src = CAP_SRC_REAL.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  check('M15', '寬限條件仍先排除 8 小時日、別家店那段、mode 不是 auto／in，capGraceOk_ 排在最後',
    /\(mode === 'auto' \|\| mode === 'in'\) && !r\.due\.store && r\.need !== CAP_REST_H && capGraceOn_\(\) && !\(fillOn && capPeerPunchToday_\(ev, now\)\) && capGraceOk_\(me, r\.due, cv, peerHit\)\)/.test(src), true);
  check('M16', '30 分門檻、10 小時門檻沒動', [/var CAP_GRACE_MIN = 30;/.test(src), /var CAP_H = 10;/.test(src)], [true, true]);
}

console.log('\n════ 八、2026-12-15 補測：休息日 8 小時、跨日班、本店有班、REST_CAP_ON、姓名空白 ════');
// 假名：測試甲（光復 E01、金山 J05）。班表期別 T02 從 11/29 起：12/09＝第 10 格、12/10＝第 11 格、12/11＝第 12 格
const OLDPUB = '2026-11-28T02:00:00.000Z';   // 發布時間早就發布（8 小時日要求班表「穩定」）
{
  // M18 休息日 8 小時門檻日＋多店者 → 維持排除（Cap10 capCheck_：r.need !== CAP_REST_H 排在寬限判斷前面）
  // 光復 12/09 排夜班 18:00–02:00（跨午夜）、12/10 排休息日 H（或例假 R）；12/10 00:10 上班 → 本店對到前一天那段、下班 02:00（若沒排除，滿 10 小時 10:15 晚 8 小時多會給寬限）
  const NG = [['NG', '18:00', '02:00']];
  const own = (cell12) => ({ '': pub([['E01', AT({ 10: { t: 'W', s: 'NG' }, 11: cell12 })]], NG), mztjs: pub([['J05', W('NG')]], NG) });
  const ev = [[D + 'T00:10:00', 'E01', 'in']];
  [['H', { t: 'H' }], ['R', { t: 'R' }]].forEach(([nm, cell]) => {
    const mk = (opt) => world(D + 'T08:30:00', Object.assign({ events: ev, props: { CAP8_REST_ON: '1' }, sched: own(cell), updated: OLDPUB }, opt || {}));
    const on = sweep(mk(), D + 'T08:30:00'), off = sweep(mk({ multi: null }), D + 'T08:30:00');
    check('M18-' + nm, '休息日（' + nm + '）8 小時門檻日＋多店者、前一天夜班跨午夜：常數 true 與 false 一樣，8 小時到（12/10 08:15）就收卡、沒有寬限', [on, off], [[['12-10 08:15'], 'LOCK08:15'], [['12-10 08:15'], 'LOCK08:15']]);
  });
  // 對照組（證明上面的排除真的是 8 小時日造成的）：CAP8_REST_ON 沒開＝門檻一律 10 → 同一組資料，常數 true 給寬限（10:15 比 02:00 晚）、常數 false 照現狀收卡
  const mk10 = (opt) => world(D + 'T10:45:00', Object.assign({ events: ev, sched: own({ t: 'H' }), updated: OLDPUB }, opt || {}));
  check('M18-ctl', '對照：CAP8_REST_ON 沒開（門檻 10）、同一組資料 → 常數 true 給寬限（grace10:15）、常數 false 收卡 10:15', [sweep(mk10(), D + 'T10:45:00'), sweep(mk10({ multi: null }), D + 'T10:45:00')],
    [[[], 'grace10:15'], [['12-10 10:15'], 'LOCK10:15']]);
}
{
  // M19 別店班表跨日班（下班在隔日）：光復沒排；金山身分 12/10 排 18:00–02:00（下班 12/11 02:00）
  const S = (st, en) => withOwn({ mztjs: pub([['J05', W('S')]], [['S', st, en]]) });
  const e1 = [[D + 'T17:30:00', 'E01', 'in']];   // 滿 10＝12/11 03:30
  check('M19a', '金山 18:00–02:00（下班在隔日）、滿 10＝03:30 晚 90 分 → 給寬限', sweep(world(D2 + 'T03:45:00', { events: e1, sched: S('18:00', '02:00') }), D2 + 'T03:45:00'), [[], 'grace03:30']);
  check('M19b', '金山 18:00–03:00、03:30 剛好晚 30 分 → 照現狀收卡', sweep(world(D2 + 'T03:45:00', { events: e1, sched: S('18:00', '03:00') }), D2 + 'T03:45:00'), [['12-11 03:30'], 'LOCK03:30']);
  check('M19c', '金山 18:00–02:45、晚 45 分 → 給寬限', sweep(world(D2 + 'T03:45:00', { events: e1, sched: S('18:00', '02:45') }), D2 + 'T03:45:00'), [[], 'grace03:30']);
  check('M19d', '同上、常數 false → 照現狀收卡', sweep(world(D2 + 'T03:45:00', { events: e1, sched: S('18:00', '02:00'), multi: null }), D2 + 'T03:45:00'), [['12-11 03:30'], 'LOCK03:30']);
  // 凌晨 00:30 才刷進、算前一天（12/10）金山夜班的那一段：日期歸屬同 capSchedEnd_（前一天跨午夜且上班卡早於下班 → 用前一天那段）
  const e2 = [[D2 + 'T00:30:00', 'E01', 'in']];   // 滿 10＝12/11 10:30
  check('M19e', '凌晨 00:30 上班落在金山前一天夜班（下班 02:00）→ 用那一段、10:30 晚 8.5 小時 → 給寬限', sweep(world(D2 + 'T10:45:00', { events: e2, sched: S('18:00', '02:00') }), D2 + 'T10:45:00'), [[], 'grace10:30']);
  const e3 = [[D2 + 'T02:30:00', 'E01', 'in']];   // 02:30 已過夜班下班 02:00 → 不是那一段；12/11 金山沒排 → 零家有班
  check('M19f', '02:30 上班（已過前一天夜班下班）、12/11 金山沒排 → 零家有班 → 照現狀收卡', sweep(world(D2 + 'T12:45:00', { events: e3, sched: S('18:00', '02:00') }), D2 + 'T12:45:00'), [['12-11 12:30'], 'LOCK12:30']);
}
{
  // M20 本店有排班、晚超過 30 分的多店者（設計文件第 1 節第 2 點：本店對到班就用本店；這類也給寬限）
  const ownLate = (o) => pub([['E01', W('A')]], [['A', '09:00', o || '18:00']]);
  check('M20a', '多店者、光復自己排 09:00–18:00（晚超過 30 分）、金山那天沒班（R）→ 用本店 → 給寬限', sweep(world(D2 + 'T01:45:00', { sched: { '': ownLate(), mztjs: pub([['J05', { t: 'R' }]], []) } })), GRACE);
  check('M20b', '本店對到班且晚超過 30 分、金山當期未發布（sched_pub 沒有金山那一列）→ 給寬限（2026-12-15 定案：以本店為準，不查別店）', sweep(world(D2 + 'T01:45:00', { sched: { '': ownLate() } })), GRACE);
  check('M20c', '同上、常數 false → 照現狀收卡（11/23 排除跨店的人）', sweep(world(D2 + 'T01:45:00', { multi: null, sched: { '': ownLate(), mztjs: pub([['J05', { t: 'R' }]], []) } })), CARD);
  check('M20d', '本店 09:00–01:00 剛好晚 30 分（金山 11:30–20:30 晚 5 小時但不看）→ 照現狀收卡', sweep(world(D2 + 'T01:45:00', { sched: BOTH(ownLate('01:00')) })), CARD);
  // 2026-12-15 主管定案對照（現行行為）：本店已對到班就以本店下班為準，不檢查別店班表是否發布或完整；M20a 已涵蓋「別店當天 R」、M20b 涵蓋「別店未發布」
  check('M20f', '本店對到班且晚超過 30 分、金山已發布但沒有他的列 → 給寬限（以本店為準）', sweep(world(D2 + 'T01:45:00', { sched: { '': ownLate(), mztjs: pub([['J99', W('S')]], [['S', '11:30', '20:30']]) } })), GRACE);
  check('M20g', '本店對到班且晚超過 30 分、金山他的列 cells 被截短 → 給寬限（依定案不查別店；對照 M25-g：本店確定沒排時別店截短才整個照舊）',
    sweep(world(D2 + 'T01:45:00', { sched: { '': ownLate(), mztjs: JSON.stringify({ start: '2026-11-29', shifts: [{ id: 'S', name: 'S', start: '11:30', end: '20:30' }], rows: [{ emp_id: 'J05', name: '測試', cells: Array.from({ length: 15 }, (_, i) => (i === IDX ? { t: 'W', s: 'S' } : { t: '' })) }] }) } })), GRACE);
  check('M20h', '對照：本店確定沒排（有發布、沒有他的列）、金山未發布 → 要借別店的班但別店判不了 → 照現狀收卡（同 M11c 的兩家店版）', sweep(world(D2 + 'T01:45:00', { sched: withOwn({}) })), CARD);
  check('M20e', '本店有班晚超過 30 分、但金山同名在職兩筆 → 名冊條件不成立 → 照現狀收卡', sweep(world(D2 + 'T01:45:00', { peers: { SS_B: { code: 'mztjs', roster: [peerRow('J05'), peerRow('J06')] } }, sched: { '': ownLate() } })), CARD);
}
{
  // M21 REST_CAP_ON '1'／'3'／'4' 各一案：'1'、'3' 沒有班表寬限；'4' 維持原多店閘（今天有別家店的卡就不給）；常數 true 與 false 完全相同、都不給寬限
  const R = (cap, opt) => sweep(world(D2 + 'T01:45:00', Object.assign({ cap }, opt || {})));
  const R0 = (cap, opt) => sweep(world(D2 + 'T01:45:00', Object.assign({ cap, multi: null }, opt || {})));
  check('M21-1', "REST_CAP_ON '1'：多店者、金山有班 → 沒有班表寬限（常數 true＝false＝收卡 01:30）", [R('1'), R0('1')], [CARD, CARD]);
  const r3 = R('3'), r30 = R0('3');
  check('M21-3', "REST_CAP_ON '3'（跨店補時、沒有寬限）：多店者 → 常數 true＝false、而且不是寬限", [JSON.stringify(r3) === JSON.stringify(r30), r3[1].indexOf('grace') === 0, r3[1].indexOf('LOCK') === 0], [true, false, true]);
  const peerToday = { peers: { SS_B: { code: 'mztjs', roster: [peerRow('J05')], events: [[D + 'T09:00:00', 'J05', 'in']] } } };
  const r4 = R('4', peerToday), r40 = R0('4', peerToday);
  check('M21-4', "REST_CAP_ON '4'（寬限＋補時）：今天金山也有他的卡（多店閘）→ 常數 true＝false、不給寬限；而且明確＝照現狀寫 12/11 01:30 的系統卡並鎖（不是兩版一起退化成 free 也算過）", [JSON.stringify(r4) === JSON.stringify(r40), r4[1].indexOf('grace') === 0, r4, r40], [true, false, CARD, CARD]);
  check('M21-4b', "REST_CAP_ON '4'、金山今天沒卡：多店者 → 常數 true＝false、不給寬限（'4' 不走多店那條）；明確＝照現狀寫 12/11 01:30 的系統卡並鎖", [JSON.stringify(R('4')) === JSON.stringify(R0('4')), R('4')[1].indexOf('grace') === 0, R('4'), R0('4')], [true, false, CARD, CARD]);
  check('M21-2', "REST_CAP_ON '2'（對照）：同一組資料給寬限", R('2'), GRACE);
}
{
  // M22 姓名前後有空白、全形空白、中間空白的同一人（restName_ 去所有空白＝同一人）；不同的人（測試乙）不算
  const NM = (nameA, nameB, want, lab) => {
    const m = world(D2 + 'T01:45:00', { selfRoster: [Object.assign({}, ME, { name: nameA })], peers: { SS_B: { code: 'mztjs', roster: [peerRow('J05', nameB)] } } });
    check('M22-' + lab, '光復名冊「' + JSON.stringify(nameA) + '」、金山名冊「' + JSON.stringify(nameB) + '」', sweep(m), want);
  };
  NM('測試甲', ' 測試甲 ', GRACE, 'a');
  NM('測試甲', '測試　甲', GRACE, 'b');
  NM('測試甲', '測試甲　', GRACE, 'c');
  NM('測試甲', '　測試 甲　', GRACE, 'd');
  NM(' 測試甲', '測試甲', GRACE, 'e');
  NM('測試　甲　', '測試 甲', GRACE, 'f');
  NM('測試甲', '測試 乙', CARD, 'g');   // 不同的人 → 只在本店 → 11/23 那條路：光復沒排 → 收卡
  NM('測試甲', '測試甲乙', CARD, 'h');
}

{
  // M23 三家店：一家別店同名在職兩筆、另一家只有一筆 → 只要任何一家同名多筆就整個照現狀（不能只看剩下的那一家）
  const mk3 = (peers, sched) => sweep(world(D2 + 'T01:45:00', { peers, sched }));
  const pC = { SS_C: { code: 'mztgf', roster: [peerRow('G03')] } };
  const sOwn = { '': pub([['E01', W('A')]], [['A', '09:00', '18:00']]) };                           // 本店有班、晚超過 30 分
  const sOther = withOwn({ mztjs: pub([['J99', W('S')]], [['S', '09:00', '18:00']]), mztgf: pub([['G03', W('S')]], [['S', '12:00', '21:00']]) });   // 本店、金山確定沒排他、只有竹北身分有班（晚超過 30 分）
  const twinB = { SS_B: { code: 'mztjs', roster: [peerRow('J05'), peerRow('J06')] } }, oneB = { SS_B: { code: 'mztjs', roster: [peerRow('J05')] } };
  check('M23a', '三家店、金山同名兩筆在職、竹北一筆；本店沒排、竹北有班 → 照現狀收卡', mk3(Object.assign({}, twinB, pC), sOther), CARD);
  check('M23b', '同上、本店有班晚超過 30 分 → 也照現狀收卡（金山同名多筆就整個不給）', mk3(Object.assign({}, twinB, pC), sOwn), CARD);
  check('M23c', '三家店、竹北同名兩筆在職、金山一筆；本店有班晚超過 30 分 → 照現狀收卡', mk3(Object.assign({}, oneB, { SS_C: { code: 'mztgf', roster: [peerRow('G03'), peerRow('G04')] } }), sOwn), CARD);
  check('M23d', '對照：三家店、各家都只有一筆；本店沒排、竹北有班 → 給寬限', mk3(Object.assign({}, oneB, pC), sOther), GRACE);
}

console.log('\n════ 九、單店同仁讀取等價（2026-12-15 外部審查 B1）：常數 true＝常數 false＝主線 8949706，連開表、分頁、快取鍵、屬性都逐次相同 ════');
// 主線＝這個分支開出來的 main（8949706）的 Cap10.gs；Rest.gs 等其他檔用工作副本（本分支沒改）。門檻 9 換成 2（測試世界兩家店）。
const CAP_MAIN = execFileSync('git', ['-C', require('path').join(__dirname, '..'), 'show', '8949706:apps-script/Cap10.gs'], { encoding: 'utf8' }).replace('var CAP_SINGLE_STORES = 9;', 'var CAP_SINGLE_STORES = 2;');
if (/CAP_GRACE_MULTI_ON/.test(CAP_MAIN) || CAP_MAIN.indexOf('var CAP_SINGLE_STORES = 2;') < 0) throw new Error('主線 Cap10.gs 不對');
/** 把一個世界的外部讀寫全部記下來：開試算表（含 getSS）、取分頁（哪一家、哪一頁）、快取 get／getAll／put／putAll／remove（鍵名）、屬性讀取（鍵名）。 */
function tracer(m) {
  const log = [];
  const sa = m.sb.SpreadsheetApp, oo = sa.openById;
  m.sb.SpreadsheetApp = Object.assign({}, sa, { openById: (id) => { log.push('open:' + id); return oo(id); } });
  [m.self].concat(Object.keys(m.peers).map((k) => m.peers[k])).forEach((bk) => {
    const g = bk.getSheetByName;
    bk.getSheetByName = (nm) => { log.push('sheet:' + bk.getId() + ':' + nm); return g(nm); };
  });
  const gc = m.sb.CacheService.getScriptCache;
  m.sb.CacheService = { getScriptCache: () => {
    const c = gc();
    return { get: (k) => { log.push('c.get:' + k); return c.get(k); }, getAll: (ks) => { log.push('c.getAll:' + ks.join(',')); return c.getAll(ks); },
      put: (k, v, t) => { log.push('c.put:' + k); return c.put(k, v, t); }, putAll: (o, t) => { log.push('c.putAll:' + Object.keys(o).sort().join(',')); return c.putAll(o, t); },
      remove: (k) => { log.push('c.remove:' + k); return c.remove(k); }, removeAll: (ks) => { log.push('c.removeAll:' + ks.join(',')); return c.removeAll(ks); } };
  } };
  const gp = m.sb.PropertiesService.getScriptProperties;
  m.sb.PropertiesService = { getScriptProperties: () => { const p = gp(); return Object.assign({}, p, { getProperty: (k) => { log.push('prop:' + k); return p.getProperty(k); } }); } };
  return log;
}
const count = (log) => ({ open: log.filter((x) => /^open:/.test(x)).length, roster: log.filter((x) => /:roster$/.test(x) && /^sheet:/.test(x)).length,
  sched_pub: log.filter((x) => /:sched_pub$/.test(x)).length, cacheGet: log.filter((x) => /^c\.get/.test(x)).length, cachePut: log.filter((x) => /^c\.put/.test(x)).length,
  cgm: log.filter((x) => /cgm:/.test(x)).length, prop: log.filter((x) => /^prop:/.test(x)).length, n: log.length });
{
  const single = { SS_B: { code: 'mztjs', roster: [peerRow('J05', '測試丙')] } };   // 金山那一筆是別人＝單店同仁
  const NG = [['NG', '18:00', '02:00']];
  const SC = [
    // [代號, 說明, 世界選項, 時間, 預期（掃描後系統卡）]
    ['a', '本店當天完全沒排（光復有發布、沒有他的列）', { sched: { '': OWN0_(), mztjs: pub([['J99', W('X')]], [['X', '09:00', '18:00']]) } }, D2 + 'T01:45:00', ['12-11 01:30']],
    ['b', '本店有班 16:00–01:15、只晚 15 分', { sched: { '': pub([['E01', W('A')]], [['A', '16:00', '01:15']]) } }, D2 + 'T01:45:00', ['12-11 01:30']],
    ['c', '本店有班 09:00–18:00、晚超過 30 分（11/23 那條路給寬限）', { sched: { '': pub([['E01', W('A')]], [['A', '09:00', '18:00']]) } }, D2 + 'T01:45:00', []],
    ['d', '休息日（H、8 小時門檻日；前一天夜班跨午夜）', { events: [[D + 'T00:10:00', 'E01', 'in']], props: { CAP8_REST_ON: '1' }, updated: OLDPUB,
      sched: { '': pub([['E01', AT({ 10: { t: 'W', s: 'NG' }, 11: { t: 'H' } })]], NG) } }, D + 'T08:30:00', ['12-10 08:15']],
    ['e', '完全沒有 sched_pub 資料', { sched: {} }, D2 + 'T01:45:00', ['12-11 01:30']],
  ];
  const ENTRY = {
    sweep: (m) => { m.sb.capSweep(); return null; },
    status: (m) => { const c = status(m).cap || {}; return c; },
    punch_in: (m) => { const r = punch(m, 'in'); return { ok: r.ok, status: r.status }; },
  };
  const VER = { on: { multi: true }, off: { multi: null }, main: { src: CAP_MAIN } };
  const table = [];
  SC.forEach(([id, label, opt, t, wantSys]) => {
    Object.keys(ENTRY).forEach((ent) => {
      ['cold', 'warm'].forEach((temp) => {
        const got = {};
        Object.keys(VER).forEach((v) => {
          const m = world(t, Object.assign({ peers: single }, opt, VER[v]));
          if (temp === 'warm') {   // 先跑一次把快取弄熱（未記錄）、再拿掉那次寫的系統卡（不然第二次根本不判），然後記錄第二次
            status(m); m.sb.capSweep();
            const vals = m.self.sh.events.values;   // 原地刪（分頁物件閉包抓的是同一個陣列）
            for (let i = vals.length - 1; i >= 1; i--) if (vals[i].indexOf('system_cap') >= 0) vals.splice(i, 1);
          }
          const log = tracer(m);
          const ret = ENTRY[ent](m);
          got[v] = { log, ret: JSON.stringify(ret), sys: sysHm(m) };
        });
        const same = JSON.stringify(got.on) === JSON.stringify(got.off) && JSON.stringify(got.off) === JSON.stringify(got.main);
        const sysOk = JSON.stringify(got.on.sys) === JSON.stringify(wantSys);
        if (temp === 'cold') table.push([id, ent, count(got.on.log), count(got.off.log), count(got.main.log)]);
        check('M24-' + id + '-' + ent + '-' + temp, '單店、' + label + '、' + ent + '、' + (temp === 'cold' ? '冷快取' : '熱快取') + '：true＝false＝主線（開表 ' + count(got.on.log).open + ' 次、roster ' + count(got.on.log).roster +
          '、sched_pub ' + count(got.on.log).sched_pub + '、快取讀 ' + count(got.on.log).cacheGet + '、寫 ' + count(got.on.log).cachePut + '、屬性 ' + count(got.on.log).prop + '；cgm: ' + count(got.on.log).cgm + '）',
          [same, sysOk, count(got.on.log).cgm], [true, true, 0]);
        if (!same) {
          const a = got.on.log, b = got.main.log; let i = 0; while (i < a.length && a[i] === b[i]) i++;
          console.log('    第一個不同：#' + i + ' true=' + a[i] + ' 主線=' + b[i] + '；回傳 true=' + got.on.ret + ' 主線=' + got.main.ret);
        }
      });
    });
  });
  console.log('    冷快取計數（true｜false｜主線）：');
  table.forEach(([id, ent, a, b, c]) => console.log('      ' + id + ' ' + ent + '：' + JSON.stringify(a) + ' ｜ ' + JSON.stringify(b) + ' ｜ ' + JSON.stringify(c)));
  // 多店者、本店有班只晚 15 分（B1 後半）：多店那條沿用 11/23 那條路讀到的本店結果、直接停 → 讀取也跟主線逐次相同（不重讀本店、不讀名冊）
  Object.keys(ENTRY).forEach((ent) => {
    const got = {};
    Object.keys(VER).forEach((v) => {
      const m = world(D2 + 'T01:45:00', Object.assign({ sched: BOTH(pub([['E01', W('A')]], [['A', '16:00', '01:15']])) }, VER[v]));
      const log = tracer(m); const ret = ENTRY[ent](m); got[v] = { log, ret: JSON.stringify(ret), sys: sysHm(m) };
    });
    check('M24-m-' + ent, '多店者、本店有班只晚 15 分、' + ent + '、冷快取：true＝false＝主線（沿用本店結果、不重讀、不讀 cgm:）；收卡 01:30',
      [JSON.stringify(got.on) === JSON.stringify(got.off) && JSON.stringify(got.off) === JSON.stringify(got.main), got.on.sys, count(got.on.log).cgm], [true, ['12-11 01:30'], 0]);
  });
  // 反向對照：把門檻拿掉（等於審查時的 50f8fdb 寫法）→ 情境 a 冷快取一定要測到不同（證明這組測試抓得到 B1）
  const NOGATE = CAP_SRC.replace("if (!mc && !(Array.isArray(peerHit) && peerHit.length)) return false;", '');
  if (NOGATE === CAP_SRC) throw new Error('找不到 B1 門檻那一行');
  const mk = (src) => { const m = world(D2 + 'T01:45:00', { peers: single, sched: SC[0][2].sched, src }); const log = tracer(m); m.sb.capSweep(); return log; };
  const lg = mk(NOGATE), lm = mk(CAP_MAIN);
  check('M24-ctl', '反向對照：拿掉門檻（＝審查的 50f8fdb 行為）→ 單店、本店沒排、冷快取會多讀名冊、多寫 cgm:（這組測試抓得到 B1）',
    [JSON.stringify(lg) === JSON.stringify(lm), count(lg).cgm > 0, count(lg).roster > count(lm).roster], [false, true, true]);
}

console.log('\n════ 十、本店班表損壞／不確定 → 不借別家店的班（2026-12-15 外部審查 RARE-1）════');
// 世界＝實例（測試甲：光復 E01、金山 J05 11:30–20:30；12/10 10:53／13:34／17:52 上；12/11 01:45 掃描＋開頁）；只換光復那一份發布資料
{
  const JS = pub([['J05', W('MDGF.S3')]], [['MDGF.S3', '11:30', '20:30']]);
  const raw = (rows) => JSON.stringify({ start: '2026-11-29', shifts: [{ id: 'X', name: 'X', start: '09:00', end: '18:00' }], rows });
  const cells28 = (over) => Array.from({ length: 28 }, (_, i) => (Object.prototype.hasOwnProperty.call(over || {}, i) ? over[i] : { t: '' }));
  const R1 = [
    ['ok', '光復有發布、資料完整、沒有他的列（實例）→ 確定沒排 → 看金山 → grace', raw([{ emp_id: 'E77', name: '別人', cells: cells28({ [IDX]: { t: 'W', s: 'X' } }) }]), GRACE],
    ['ok2', '光復有發布、他的列完整、那一格空白 → 確定沒排 → grace', raw([{ emp_id: 'E01', name: '測試', cells: cells28() }]), GRACE],
    ['a', '他的列缺 cells', raw([{ emp_id: 'E01', name: '測試' }]), CARD],
    ['b', '他的列 cells 被截短到 5 格（那一格不在）', raw([{ emp_id: 'E01', name: '測試', cells: cells28().slice(0, 5) }]), CARD],
    ['b2', '他的列 cells 被截短到 20 格（那一格還在、空白，但不是 28 格）', raw([{ emp_id: 'E01', name: '測試', cells: cells28().slice(0, 20) }]), CARD],
    ['b3', '他的列那一格是 null（不是物件）', raw([{ emp_id: 'E01', name: '測試', cells: cells28({ [IDX]: null }) }]), CARD],
    ['b4', '他的列那一格 t 不認得（X）', raw([{ emp_id: 'E01', name: '測試', cells: cells28({ [IDX]: { t: 'X' } }) }]), CARD],
    ['b5', '同一個工號兩列', raw([{ emp_id: 'E01', name: '測試', cells: cells28() }, { emp_id: 'E01', name: '測試', cells: cells28() }]), CARD],
    ['c', '光復那一期的發布資料 JSON 解析失敗', '{"start":"2026-11-29","rows":[', CARD],
    ['d', '光復那一期 rows 不是陣列', JSON.stringify({ start: '2026-11-29', shifts: [], rows: { E77: 1 } }), CARD],
    ['e', '光復這期沒發布（沒有那一列＝分不出沒發布與快取遺失）', null, CARD],
  ];
  R1.forEach(([id, label, data, want]) => {
    const sched = data === null ? { mztjs: JS } : { '': data, mztjs: JS };
    check('M25-' + id, label, sweep(world(D2 + 'T01:45:00', { sched })), want);
  });
  // 前一天（12/09）光復那一格損壞（W 班別找不到）：分不出這段是不是前一天夜班 → 判不了 → 照舊
  check('M25-f', '光復前一天那一格 W 班別找不到（日期歸屬判不了）、當天沒他的列 → 照舊收卡',
    sweep(world(D2 + 'T01:45:00', { sched: { '': raw([{ emp_id: 'E01', name: '測試', cells: cells28({ [IDX - 1]: { t: 'W', s: 'NOPE' } }) }]), mztjs: JS } })), CARD);
  check('M25-g', '金山身分他的列 cells 被截短（別家店判不了）→ 整個照舊',
    sweep(world(D2 + 'T01:45:00', { sched: withOwn({ mztjs: JSON.stringify({ start: '2026-11-29', shifts: [{ id: 'S', name: 'S', start: '11:30', end: '20:30' }], rows: [{ emp_id: 'J05', name: '測試', cells: cells28({ [IDX]: { t: 'W', s: 'S' } }).slice(0, 15) }] }) }) })), CARD);
  // 快取索引格式合法、但遺失光復這一期：先掃一次（給寬限、快取變熱），再把索引裡光復那期拿掉 → 第二次判斷不可借金山的班
  {
    const m = world(D2 + 'T01:45:00');
    const first = sweep(m);
    const idx = JSON.parse(m.cache['capgr1:i'].v);
    const had = Object.prototype.hasOwnProperty.call(idx.k, '|T02');
    delete idx.k['|T02']; m.cache['capgr1:i'].v = JSON.stringify(idx);
    const second = sweep(m, D2 + 'T01:47:00');   // 班表快取 5 分鐘內
    check('M25-h', '快取索引合法但遺失光復這期（金山那期還在）：第一次 grace、拿掉索引後第二次照舊寫 01:30 卡',
      [first, had, second], [GRACE, true, [['12-11 01:30'], 'LOCK01:30']]);
  }
}

console.log('\n════ 十之二、本店那一格 W 寬鬆讀得到、嚴格判不了（截短但那格還在、同工號兩列）→ 多店者照舊、單店者跟主線相同（2026-12-15 2b 缺口）════');
// 手算：光復班別 X 09:00–18:00；滿 10＝12/11 01:30，比 18:00 晚 7.5 小時。
//   K1 多店者、他的列 cells 只有 20 格（第 11 格 W 還在）：11/23 寬鬆讀法讀到 18:00、但不是 28 格＝判不了 → 照舊 01:30 系統卡（修前會 grace）。
//   K2 多店者、同工號兩列（前一列空白、後一列第 11 格 W）：寬鬆讀法取後一列 18:00、同工號多列＝判不了 → 照舊 01:30 系統卡（修前會 grace）。
//   K3／K4 同樣資料、單店同仁：11/23 那條路寬鬆讀法照舊給寬限（主線行為）→ grace；常數 true＝false＝主線 8949706，讀取逐次相同。
//   K5 多店者、他的列完整 28 格第 11 格 W（對照組）→ grace（嚴格也對到）。
{
  const raw = (rows) => JSON.stringify({ start: '2026-11-29', shifts: [{ id: 'X', name: 'X', start: '09:00', end: '18:00' }], rows });
  const cells28 = (over) => Array.from({ length: 28 }, (_, i) => (Object.prototype.hasOwnProperty.call(over || {}, i) ? over[i] : { t: '' }));
  const JS = pub([['J05', W('MDGF.S3')]], [['MDGF.S3', '11:30', '20:30']]);
  const SHORTKEEP = raw([{ emp_id: 'E01', name: '測試', cells: cells28({ [IDX]: { t: 'W', s: 'X' } }).slice(0, 20) }]);
  const DUPKEEP = raw([{ emp_id: 'E01', name: '測試', cells: cells28() }, { emp_id: 'E01', name: '測試', cells: cells28({ [IDX]: { t: 'W', s: 'X' } }) }]);
  const FULL = raw([{ emp_id: 'E01', name: '測試', cells: cells28({ [IDX]: { t: 'W', s: 'X' } }) }]);
  const single = { SS_B: { code: 'mztjs', roster: [peerRow('J05', '測試丙')] } };
  const VER = { on: { multi: true }, off: { multi: null }, main: { src: CAP_MAIN } };
  const run3 = (opt) => { const got = {}; Object.keys(VER).forEach((v) => { const m = world(D2 + 'T01:45:00', Object.assign({}, opt, VER[v])); const log = tracer(m); const r = sweep(m); got[v] = { log, r }; }); return got; };
  const eq3 = (g) => JSON.stringify(g.on) === JSON.stringify(g.off) && JSON.stringify(g.off) === JSON.stringify(g.main);
  [['K1', 'shortkeep', SHORTKEEP], ['K2', 'dupkeep', DUPKEEP]].forEach(([id, nm, data]) => {
    const g = run3({ sched: { '': data, mztjs: JS } });
    check('M28-' + id, '多店者、本店 ' + nm + '（寬鬆讀到 18:00、嚴格判不了）、金山 11:30–20:30 → 照舊 01:30 系統卡；true＝false＝主線、讀取逐次相同（沒有多讀任何東西）',
      [g.on.r, eq3(g), count(g.on.log).cgm], [CARD, true, 0]);
  });
  [['K3', 'shortkeep', SHORTKEEP], ['K4', 'dupkeep', DUPKEEP]].forEach(([id, nm, data]) => {
    const g = run3({ peers: single, sched: { '': data, mztjs: JS } });
    check('M28-' + id, '單店同仁、本店 ' + nm + ' → 11/23 那條路照主線給寬限；true＝false＝主線、讀取逐次相同',
      [g.on.r, eq3(g), count(g.on.log).cgm], [GRACE, true, 0]);
  });
  check('M28-K5', '對照組：多店者、本店他的列完整、那格 W 09:00–18:00 → grace（嚴格也對到）',
    sweep(world(D2 + 'T01:45:00', { sched: { '': FULL, mztjs: JS } })), GRACE);
  // 反向對照：拿掉這次補的那一行 → K1、K2 會變成 grace（證明這兩案抓得到缺口）
  const LINE = "    if (end !== null && !(own.strict && own.strict.k === 'w' && own.strict.end === end)) return false;";
  const NOFIX = CAP_SRC.replace(LINE, '');
  if (NOFIX === CAP_SRC) throw new Error('找不到 2b 嚴格判定那一行');
  // 只看第一次判斷（01:45 掃描）：修前那一次會 grace；之後開頁時名冊快取已熱（capGraceMultiCached_ 認出多店）、走嚴格版而收卡——修前同一人掃描與開頁結果不一致，就是這個缺口
  const scanOnly = (src, data) => { const m = world(D2 + 'T01:45:00', { src, sched: { '': data, mztjs: JS } }); m.sb.capSweep(); return sysHm(m); };
  check('M28-ctl', '反向對照：拿掉嚴格判定那一行 → 多店者 shortkeep、dupkeep 的 01:45 掃描都不寫卡（＝修前行為）；有那一行 → 都寫 01:30 卡',
    [scanOnly(NOFIX, SHORTKEEP), scanOnly(NOFIX, DUPKEEP), scanOnly(CAP_SRC, SHORTKEEP), scanOnly(CAP_SRC, DUPKEEP)], [[], [], ['12-11 01:30'], ['12-11 01:30']]);
}

console.log('\n════ 十一、同一次判斷本店班表先失敗後成功 → 照舊（2026-12-15 外部審查 RARE-3）════');
{
  // a：寬限用的班表讀取（capGraceSched_，寬限命名空間）第一次丟錯、之後都成功 → 11/23 那條路 capSchedEnd_ 吞掉回 null；多店那條不可再讀一次就給寬限
  const once = (m) => { const o = m.sb.capGraceSched_; let n = 0; m.sb.capGraceSched_ = function (alias, p, ck) { if (!ck && n++ === 0) throw new Error('讀班表逾時（第一次）'); return o.apply(this, arguments); }; return () => n; };
  { const m = world(D2 + 'T01:45:00'); const n = once(m); const r = sweep(m);
    check('M26-a', '本店班表第一次讀取丟錯、第二次以後成功（實例資料）→ 照舊寫 01:30 卡（once() 整個沙盒只注入一次：掃描那次判斷裡本店第一次讀取丟錯、之後讀取成功，仍照舊；之後開頁沿用已寫的卡）', [r, n() >= 1], [CARD, true]); }
  { const m = world(D2 + 'T01:45:00'); const n = once(m); const c = status(m).cap || {};
    check('M26-a2', '同上、只開頁（單一入口）→ 鎖 01:30、寫卡', [c.locked ? 'LOCK' + c.sys_hm : c.grace_hm ? 'grace' + c.grace_hm : 'free', sysHm(m), n() >= 1], ['LOCK01:30', ['12-11 01:30'], true]); }
  // b：打不開光復試算表（capGraceLoad_ 把開表失敗轉成 null，不丟錯）第一次、之後正常 → 也算出過錯 → 照舊
  { const m = world(D2 + 'T01:45:00'); const ol = m.sb.capGraceLoad_; let armed = 0, hits = 0;
    m.sb.capGraceLoad_ = function (ck) { if ((!ck || ck === 'capgr1:') && armed === 0) { armed = 1; const sa = m.sb.SpreadsheetApp; m.sb.SpreadsheetApp = Object.assign({}, sa, { openById: (id) => { if (id === 'SELF') { hits++; throw new Error('打不開（第一次）'); } return sa.openById(id); } });
      try { return ol.apply(this, arguments); } finally { m.sb.SpreadsheetApp = sa; } } return ol.apply(this, arguments); };
    const c = status(m).cap || {};
    check('M26-b', '光復試算表第一次打不開（讀班表回 null、不丟錯）、之後正常 → 照舊鎖 01:30、寫卡', [c.locked ? 'LOCK' + c.sys_hm : c.grace_hm ? 'grace' + c.grace_hm : 'free', sysHm(m), hits >= 1], ['LOCK01:30', ['12-11 01:30'], true]); }
  // 對照：不注入 → grace（證明上面是注入造成的）
  { const m = world(D2 + 'T01:45:00'); const c = status(m).cap || {};
    check('M26-ctl', '對照：同一組資料不注入 → 開頁 grace 01:30、沒有卡', [c.grace_hm || null, sysHm(m)], ['01:30', []]); }
  // c：快取已認出多店（capGraceMultiCached_ 為真、11/23 那條路不讀班表）→ 多店那條自己第一次讀就丟錯 → 照舊
  { const m = world(D2 + 'T01:45:00'); status(m);   // 第一次：寬限、cgs:／cgm: 變熱
    m.setNow(D2 + 'T01:50:00'); for (const k of Object.keys(m.cache)) if (/^capgr1:/.test(k)) delete m.cache[k];
    const mc = m.sb.capGraceMultiCached_({ emp_id: 'E01', name: '測試甲' }); const n = once(m); const c = status(m).cap || {};
    check('M26-c', '快取已認出多店、多店那條第一次讀本店班表丟錯 → 照舊鎖 01:30', [mc, c.locked ? 'LOCK' + c.sys_hm : 'grace', n() >= 1], [true, 'LOCK01:30', true]); }
}

console.log('\n════ 十二、三個入口各自獨立（2026-12-15 外部審查 NOTE-5）：只掃描、只開頁、只按打卡，各一個全新沙盒 ════');
// 原本的 sweep() 先掃描、再開頁、才讀系統卡：拿掉其中一個入口的寬限判斷，另一個入口會補寫卡，斷言照樣過。這一節每個入口各建一個沙盒，只跑那一個入口。
// 預期（手算，同 M1／M12／M13）：實例滿 10＝12/11 01:30。寬限＝不寫卡；照現狀＝寫 12/11 01:30 的系統卡、鎖。
// 按上班（in）：寬限＝放行（多一張上班卡、沒有系統卡）；照現狀＝擋（cap_locked）＋系統卡 01:30。
// 按下班（out）：本人按下班一律照舊（M12，設計第 1 節第 4 點）：擋（cap_locked）＋寫滿額時間 01:30 的系統卡，不論有沒有寬限。
const INS = (m) => m.self.sh.events.values.filter((x) => x[1] === 'E01' && x[2] === 'in').length;
const NOCARD = ['12-11 01:30'];
const E3 = {
  scan: (m) => { m.setNow(D2 + 'T01:45:00'); m.sb.capSweep(); return { sys: sysHm(m) }; },
  status: (m) => { m.setNow(D2 + 'T01:45:00'); const s = status(m), c = s.cap || {}; return { st: c.locked ? 'LOCK' + c.sys_hm : c.grace_hm ? 'grace' + c.grace_hm : 'free', sys: sysHm(m) }; },
  in: (m) => { m.setNow(D2 + 'T01:45:00'); const r = punch(m, 'in'); return { ok: !!r.ok, status: r.ok ? 'ok' : r.status, sys: sysHm(m), ins: INS(m) }; },
  out: (m) => { m.setNow(D2 + 'T01:50:00'); const r = punch(m, 'out'); return { ok: !!r.ok, status: r.ok ? 'ok' : r.status, sys: sysHm(m) }; },
};
const wantE3 = (grace) => ({
  scan: { sys: grace ? [] : NOCARD },
  status: { st: grace ? 'grace01:30' : 'LOCK01:30', sys: grace ? [] : NOCARD },
  in: grace ? { ok: true, status: 'ok', sys: [], ins: 3 } : { ok: false, status: 'cap_locked', sys: NOCARD, ins: 2 },
  out: { ok: false, status: 'cap_locked', sys: NOCARD },
});
{
  const single = { SS_B: { code: 'mztjs', roster: [peerRow('J05', '測試丙')] } };   // 金山那一筆是別人＝單店同仁
  const cases = [
    ['E1', '實例（光復沒排他、金山身分排 11:30–20:30）→ 寬限', {}, true],
    ['E2', '別店只晚 15 分（光復自己排 16:00–01:15、金山有班）→ 照舊收卡', { sched: BOTH(pub([['E01', W('A')]], [['A', '16:00', '01:15']])) }, false],
    ['E3', '別店班表只晚 15 分（光復沒排他、金山排 11:30–01:15）→ 照舊收卡', { sched: withOwn({ mztjs: pub([['J05', W('S')]], [['S', '11:30', '01:15']]) }) }, false],
    ['E4', '同名多筆（金山兩筆在職）→ 照舊收卡', { peers: { SS_B: { code: 'mztjs', roster: [peerRow('J05'), peerRow('J06')] } } }, false],
    ['E5', '名冊讀取失敗（金山沒有 roster 分頁）→ 照舊收卡', { peers: { SS_B: { code: 'mztjs', roster: [peerRow('J05')], noRoster: true } } }, false],
    ['E6', '單店同仁、光復自己排 09:00–18:00（11/23 那條路給寬限）→ 寬限', { peers: single, sched: { '': pub([['E01', W('A')]], [['A', '09:00', '18:00']]) } }, true],
    ['E7', '單店同仁、光復沒排 → 照舊收卡', { peers: single }, false],
    ['E8', '多店者、光復自己排 09:00–18:00（本店有班晚超過 30 分）→ 寬限', { sched: BOTH(pub([['E01', W('A')]], [['A', '09:00', '18:00']])) }, true],
    ['E9', '多店者、光復那天排例假 R（有排對不到、不看金山）→ 照舊收卡', { sched: BOTH(pub([['E01', { t: 'R' }]], [])) }, false],
    ['E10', '常數明確 false（換版前）、同實例 → 照舊收卡', { multi: null }, false],
    ["E11", "REST_CAP_ON '4'、同實例 → 照舊收卡（'4' 不走多店）", { cap: '4' }, false],
    ['E12', '光復班表損壞（他的列缺 cells）、同實例 → 照舊收卡（不借金山的班）',
      { sched: { '': JSON.stringify({ start: '2026-11-29', shifts: [], rows: [{ emp_id: 'E01', name: '測試' }] }), mztjs: pub([['J05', W('MDGF.S3')]], [['MDGF.S3', '11:30', '20:30']]) } }, false],
  ];
  cases.forEach(([id, label, opt, grace]) => {
    const want = wantE3(grace);
    Object.keys(E3).forEach((ent) => {
      const m = world(D2 + 'T01:45:00', opt);
      check('M27-' + id + '-' + ent, '【只' + ({ scan: '掃描', status: '開頁', in: '按上班', out: '按下班' })[ent] + '】' + label, E3[ent](m), want[ent]);
    });
  });
  // 本店班表讀取「先失敗後成功」也各入口單獨驗（M26-a2 已有只開頁；這裡補只掃描、只按上班）：第一次讀班表丟錯、之後成功 → 照舊收卡
  const once = (m) => { const o = m.sb.capGraceSched_; let n = 0; m.sb.capGraceSched_ = function (alias, p, ck) { if (!ck && n++ === 0) throw new Error('讀班表逾時（第一次）'); return o.apply(this, arguments); }; return () => n; };
  ['scan', 'in'].forEach((ent) => {
    const m = world(D2 + 'T01:45:00'); const n = once(m);
    check('M27-F-' + ent, '【只' + (ent === 'scan' ? '掃描' : '按上班') + '】本店班表第一次讀取丟錯、之後成功 → 照舊收卡（不靠第二次讀取給寬限）', [E3[ent](m), n() >= 1], [wantE3(false)[ent], true]);
  });
}

done();
