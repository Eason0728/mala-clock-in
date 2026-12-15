/* 滿 10 小時收卡：班表寬限「兩家以上名冊在職的人」（2026-12-15 主管「照建議改」，推翻 11/23「排除跨店的人」；
 * Cap10.gs capGraceOk_／capGraceMulti_／capGraceRosterMap_／capGraceSchedAt_；設計 docs/cap10-newdef/sched-grace-multi.md）
 *
 * 規則白話版（開關：程式常數 CAP_GRACE_MULTI_ON 恰為 true＋那家店 REST_CAP_ON 恰為 '2'；任何一個不是 → 跟改版前一樣）：
 *   1. 只在 11/23 那條路（只在本店名冊在職、本店班表晚超過 30 分）不給的時候才看這條；兩家以上名冊在職的人也可以拿寬限。
 *   2. 名冊：九家（測試世界換成 2～3 家）都讀取成功、REST_PEERS_ 家數夠、這個姓名在每一家至多一筆在職、本店恰一筆是本人、至少一家別店也有。
 *   3. 班表：本店對到班就用本店；本店「完全沒排」（沒有這個人的列、空白格、沒發布）才看別家店身分的班，恰好一家對到才用。
 *      本店有排但對不到（例假、休息、上班卡比下班晚）、零家、兩家以上 → 照舊收卡。
 *   4. 滿 10 那一刻比用到的班表下班晚「超過」30 分才給（剛好 30 照舊）；10／8 小時門檻、取整、假單全部不動；只停系統主動代記（掃描、開頁、按上班）。
 *
 * 手算對照（光復＝本店 gf、金山＝別家店 mztjs；同仁「測試甲」光復工號 E01、金山工號 J05；期別 T02 從 11/29 起，12/10 是第 11 格）：
 *   M1  12/10 光復 10:53 上、13:34 下、17:52 上，之後沒刷；光復班表沒有他；金山身分排 11:30–20:30。
 *       取整 11:00–13:30＝2.5 小時；18:00 起再 7.5 小時 → 滿 10＝12/11 01:30；比 20:30 晚 5 小時 → 開關開：不寫卡、開頁回 grace 01:30。
 *   M1b 同 M1、常數 false（出貨預設）→ 照現狀 01:30 系統卡。M1c 同 M1、REST_CAP_ON '4' → 照現狀 01:30（'4' 不走這條）。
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
 */
'use strict';
const { make, T, at, check, done, R } = require('./helpers/gs-sandbox');
const CAP_SRC_REAL = R('apps-script/Cap10.gs');
// 測試世界只有 2～3 家店：「REST_PEERS_ 至少 9 家」換成 2（M5 用正式 9）。ON＝把出貨預設 false 的常數打開；OFF＝出貨原樣
const CAP_OFF = CAP_SRC_REAL.replace('var CAP_SINGLE_STORES = 9;', 'var CAP_SINGLE_STORES = 2;');
const CAP_SRC = CAP_OFF.replace('var CAP_GRACE_MULTI_ON = false;', 'var CAP_GRACE_MULTI_ON = true;');
const CAP_REAL_ON = CAP_SRC_REAL.replace('var CAP_GRACE_MULTI_ON = false;', 'var CAP_GRACE_MULTI_ON = true;');
if (CAP_OFF === CAP_SRC_REAL || CAP_SRC === CAP_OFF || CAP_REAL_ON === CAP_SRC_REAL) throw new Error('找不到 CAP_SINGLE_STORES／CAP_GRACE_MULTI_ON');

const D = '2026-12-10', D2 = '2026-12-11', IDX = 11;   // 12/10＝T02 第 11 格（T02 從 11/29 起）
const HERE = Object.assign({ accuracy: 10 }, at(3));
const SP_HEAD = ['store', 'period', 'seq', 'data', 'last_op', 'updated_at'];
const ME = { emp_id: 'E01', name: '測試甲', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const OTHER = { emp_id: 'E09', name: '測試丙', key: 'K9', device_id: 'D9', active: 'TRUE' };
const peerRow = (id, name) => ({ emp_id: id, name: name || '測試 甲', key: 'K' + id, device_id: 'D' + id, active: 'TRUE' });   // 名字中間有空白：同一人認定去空白
const EV = [[D + 'T10:53:00', 'E01', 'in'], [D + 'T13:34:00', 'E01', 'out'], [D + 'T17:52:00', 'E01', 'in']];

/** 一期班表：rows＝[[工號, 格子]]（格子放在第 IDX 格，其他格空白）；shifts＝[[id, start, end]] */
const pub = (rows, shifts) => JSON.stringify({ start: '2026-11-29', shifts: (shifts || []).map(([id, s, e]) => ({ id, name: id, start: s, end: e })),
  rows: rows.map(([emp, cell]) => ({ emp_id: emp, name: '測試', cells: Array.from({ length: 28 }, (_, i) => (i === IDX ? cell : { t: '' })) })) });
const W = (s) => ({ t: 'W', s });

/** opt：cap（REST_CAP_ON，預設 '2'）、multi（null＝常數 false 的出貨原樣；預設 true）、selfRoster、peers（{SS_B:{code, roster}}）、
 *  sched（{alias: pub()}；alias '' 是光復）、real（用正式 9 家門檻）、extraPeers（REST_PEERS_ 多列的店） */
function world(now, opt) {
  opt = opt || {};
  const props = { REQ_BIND_FROM: 'off', REST_CAP_ON: opt.cap === undefined ? '2' : opt.cap };
  if (opt.prop) props.CAP_GRACE_MULTI = opt.prop;
  const peers = opt.peers === undefined ? { SS_B: { code: 'mztjs', roster: [peerRow('J05')] } } : opt.peers;
  const pb = {};
  Object.keys(peers).forEach((id) => { pb[id] = { roster: peers[id].roster, events: peers[id].events || [] }; });
  const m = make({ now: T(now), props, self: { roster: opt.selfRoster || [ME], events: opt.events || EV }, peers: pb });
  m.run(opt.real ? CAP_REAL_ON : opt.multi === null ? CAP_OFF : CAP_SRC);
  m.sb.REST_PEERS_ = Object.keys(peers).map((id) => ({ code: peers[id].code, ss: id })).concat([{ code: 'gf', ss: 'SELF' }], opt.extraPeers || []);
  Object.keys(peers).forEach((id) => { if (peers[id].noRoster) delete m.peers[id].sh.roster; });
  const sh = m.self.insertSheet('sched_pub');
  sh.appendRow(SP_HEAD);
  const sched = opt.sched === undefined ? { '': pub([['E77', W('X')]], [['X', '09:00', '18:00']]), mztjs: pub([['J05', W('MDGF.S3')]], [['MDGF.S3', '11:30', '20:30']]) } : opt.sched;
  Object.keys(sched).forEach((alias) => sh.appendRow([alias, 'T02', 1, sched[alias], 'op', '']));
  return m;
}
const status = (m) => m.sb.handleLiffStatus_({ id_token: 'TOK_U1' });
const punch = (m, type) => m.sb.handleLiffPunch_(Object.assign({ id_token: 'TOK_U1', type: type, confirm_same: true }, HERE));
const sysHm = (m) => m.self.sh.events.values.filter((r) => r.indexOf('system_cap') >= 0).map((r) => String(r[0]).slice(5, 16).replace('T', ' '));
/** 01:45 掃描一次、再開頁 → [系統卡, 開頁結果] */
const sweep = (m, t) => { m.setNow(t || D2 + 'T01:45:00'); m.sb.capSweep(); const c = status(m).cap || {}; return [sysHm(m), c.locked ? 'LOCK' + c.sys_hm : c.grace_hm ? 'grace' + c.grace_hm : 'free']; };
const CARD = [['12-11 01:30'], 'LOCK01:30'], GRACE = [[], 'grace01:30'];

console.log('\n════ 一、實例：打卡店沒有他的班、別家店身分有排 ════');
check('M1★', '光復 10:53／13:34／17:52 上、沒下班；光復班表沒有他、金山身分排 11:30–20:30；滿 10＝01:30 晚 5 小時 → 不寫卡、開頁 grace 01:30',
  sweep(world(D2 + 'T01:45:00')), GRACE);
check('M1b', '同上、常數 false（出貨預設）→ 照現狀 01:30 系統卡、鎖', sweep(world(D2 + 'T01:45:00', { multi: null })), CARD);
check('M1b2', "同上、常數 false、有人設了屬性 CAP_GRACE_MULTI='1' → 照現狀（沒有屬性開關）", sweep(world(D2 + 'T01:45:00', { multi: null, prop: '1' })), CARD);
check('M1c', "同上、REST_CAP_ON '4' → 照現狀（'4' 不走多店寬限）", sweep(world(D2 + 'T01:45:00', { cap: '4' })), CARD);
check('M1d', "同上、REST_CAP_ON '1' → 照現狀", sweep(world(D2 + 'T01:45:00', { cap: '1' })), CARD);
check('M1e', '光復這期沒發布（sched_pub 沒有光復那列）→ 也算「完全沒排」→ 看金山 → grace',
  sweep(world(D2 + 'T01:45:00', { sched: { mztjs: pub([['J05', W('MDGF.S3')]], [['MDGF.S3', '11:30', '20:30']]) } })), GRACE);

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
check('M6b', '金山身分那天是例假 R → 照現狀', sweep(world(D2 + 'T01:45:00', { sched: { mztjs: pub([['J05', { t: 'R' }]], []) } })), CARD);
check('M6c', '金山身分那格是 W 但班別找不到（格式怪）→ 照現狀', sweep(world(D2 + 'T01:45:00', { sched: { mztjs: pub([['J05', W('NOPE')]], [['X', '11:30', '20:30']]) } })), CARD);

console.log('\n════ 四、本店有排就用本店、不去看別家店 ════');
const BOTH = (own) => ({ '': own, mztjs: pub([['J05', W('MDGF.S3')]], [['MDGF.S3', '11:30', '20:30']]) });
check('M7', '光復那天排例假 R（有排）、金山 W → 不看金山 → 照現狀', sweep(world(D2 + 'T01:45:00', { sched: BOTH(pub([['E01', { t: 'R' }]], [])) })), CARD);
check('M8', '光復自己排 09:00–18:00、兩家名冊 → 用光復的班、晚超過 30 → grace', sweep(world(D2 + 'T01:45:00', { sched: BOTH(pub([['E01', W('A')]], [['A', '09:00', '18:00']])) })), GRACE);
check('M8b', '同上、開關關 → 照現狀（11/23 排除跨店的人）', sweep(world(D2 + 'T01:45:00', { multi: null, sched: BOTH(pub([['E01', W('A')]], [['A', '09:00', '18:00']])) })), CARD);
check('M9', '光復自己排 16:00–01:15、01:30 只晚 15 分 → 照現狀（不因金山 20:30 改判）', sweep(world(D2 + 'T01:45:00', { sched: BOTH(pub([['E01', W('A')]], [['A', '16:00', '01:15']])) })), CARD);

console.log('\n════ 五、30 分門檻、兩家別店都有班 ════');
check('M10a', '金山 11:30–01:00（跨午夜）：01:30 剛好晚 30 → 照現狀', sweep(world(D2 + 'T01:45:00', { sched: { mztjs: pub([['J05', W('S')]], [['S', '11:30', '01:00']]) } })), CARD);
check('M10b', '金山 11:30–00:45：晚 45 → grace', sweep(world(D2 + 'T01:45:00', { sched: { mztjs: pub([['J05', W('S')]], [['S', '11:30', '00:45']]) } })), GRACE);
{
  const peers = { SS_B: { code: 'mztjs', roster: [peerRow('J05')] }, SS_C: { code: 'mztgf', roster: [peerRow('G03')] } };
  const s2 = { mztjs: pub([['J05', W('S')]], [['S', '11:30', '20:30']]), mztgf: pub([['G03', W('S')]], [['S', '12:00', '21:00']]) };
  check('M11a', '三家名冊、金山與竹北身分都排了當天的班 → 照現狀', sweep(world(D2 + 'T01:45:00', { peers, sched: s2 })), CARD);
  check('M11b', '三家名冊、只有竹北身分有班 → grace', sweep(world(D2 + 'T01:45:00', { peers, sched: { mztgf: s2.mztgf } })), GRACE);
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
    /\(mode === 'auto' \|\| mode === 'in'\) && !r\.due\.store && r\.need !== CAP_REST_H && capGraceOn_\(\) && !\(fillOn && capPeerPunchToday_\(ev, now\)\) && capGraceOk_\(me, r\.due, cv\)\)/.test(src), true);
  check('M16', '30 分門檻、10 小時門檻沒動', [/var CAP_GRACE_MIN = 30;/.test(src), /var CAP_H = 10;/.test(src)], [true, true]);
}

done();
