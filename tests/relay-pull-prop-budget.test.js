/* relay_pull 屬性讀取預算（2026-12-13，PR 327 外部審查擋項）
 * 事實：Apps Script 每日屬性讀取額度 5 萬次（DutyFeed.gs 另有記）；主要店 mini 每 30 秒拉一次＝一天 2,880 次 relay_pull。
 *   69a9013（白名單 22 鍵、逐鍵 getProperty）每次帶 props 的拉回讀 29 次＝一天 83,520 次，超額；main（白名單 4 鍵）每次 11 次＝31,680 次。
 * 修法：props 整份一次 getProperties()（算 1 次），白名單、特例鍵、DUTY_VER_STRICT／DUTY_AUTH／REQ_RELAX_DOC 都從這份挑。
 * 驗：① 呼叫預算：用計數的假 PropertiesService 跑一次 relay_pull，讀取呼叫（getProperty＋getProperties）≤ main 版，且 ≤ 3（REQ_RELAX_DOC 開時 4），一天 2,880 次不超 5 萬
 *     ② 回應等價：同一組屬性夾具下，整份回應跟 69a9013 逐位元組相同（JSON 字串逐字比）
 *     ③ getProperties 讀失敗時的行為跟逐鍵時相同（特例鍵吞掉、白名單那步才丟）
 * 金鑰、名字都是假的。 */
'use strict';
const { execFileSync } = require('child_process');
const { make, T, check, done, R, ROOT } = require('./helpers/gs-sandbox');

const KEY = 'relay-key-for-tests-0123456789';
const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const NOW = T('2026-11-17T10:00:00');
const PRE = process.env.RELAYG_PRE || '69a9013';   // 修正前（PR 327 審查頭）
const MAIN = process.env.RELAYG_BASE || 'f66c407';  // 修正前的 main（白名單 4 鍵）
const gitSrc = (r) => execFileSync('git', ['show', r + ':apps-script/RelayG.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const SRC = { now: R('apps-script/RelayG.gs'), pre: gitSrc(PRE), main: gitSrc(MAIN) };
const PER_DAY = 2880, QUOTA = 50000;

const ALL22 = {
  REST_RULE_ON: '1', REST_CAP_ON: '2', REST_OT_ON: '1', KUANGZHI_FROM: '2026-11-01',
  REQ_SEG2_KINDS: 'ot,leave', REQ_BIND_FROM: 'off', REQ_STRICT_FROM: '2026-12-01', REQ_FT8_FROM: 'off', REQ_OT_PUNCH_FROM: ' 2026-12-05 ',
  REQ_CARD_REASON_FROM: 'off', REQ_GAP_LATE_FROM: '2026-12-10', REQ_GAP_LATE_SCOPE: 'all', REQ_MENS_RULES: 'off', REQ_SICK_USED_UP: 'off',
  REQ_PEND_BLOCK: 'off', REQ_LONE_OVER: 'off', REQ_UPPER_ON: '1', REQ_UPPER_EMPS: '["E07","E08"]', REQ_DEPT_EMPS: '["E01"]', REQ_HOME_EMPS: '["E02"]',
  REQ_DEPT_EMPS_LAST: '["E01"]', REQ_HOME_EMPS_LAST: '["E02"]' };
const DECOYS = { ADMIN_KEY: 'secret-a', QR_SECRET: 'secret-q', REQ_ATTACH_FOLDER: 'folder-id-xyz', DUTY_PUSH_KEY: 'secret-p', G_PRIMARY: '{"on":true}', G_LOCK_ROWS: '0',
  ATT_GROUP_ID: 'g1', PAY_TIMING: 'on', REQ_SEG2_KINDS_X: 'ot', req_seg2_kinds: 'ot', constructor: 'x', toString: 'y' };
const EMPTY = {}; Object.keys(ALL22).forEach((k) => { EMPTY[k] = ''; });

// 夾具：[名稱, 屬性]。涵蓋全部未設、部分設、空字串、名單 JSON、特例鍵（CAP8／TRIP／VER_STRICT／AUTH／RELAX）、白名單外
const FIX = [
  ['全部未設', {}],
  ['22 鍵全設', ALL22],
  ['部分設（舊四鍵＋兩個新鍵）', { REST_RULE_ON: '1', KUANGZHI_FROM: '2026-11-01', REQ_SEG2_KINDS: 'leave', REQ_PEND_BLOCK: 'off' }],
  ['22 鍵全是空字串', EMPTY],
  ['空字串混有設', Object.assign({}, ALL22, { REQ_SEG2_KINDS: '', REQ_DEPT_EMPS: '', REST_CAP_ON: '' })],
  ['名單 JSON：空陣列、壞 JSON、很長', { REQ_UPPER_EMPS: '[]', REQ_DEPT_EMPS: '{壞', REQ_HOME_EMPS: JSON.stringify(Array.from({ length: 500 }, (_, i) => 'E' + i)), REQ_DEPT_EMPS_LAST: '[]', REQ_HOME_EMPS_LAST: '' }],
  ['CAP8_REST_ON＝1', { CAP8_REST_ON: '1' }], ['CAP8_REST_ON＝0／空／帶空白', { CAP8_REST_ON: '0' }], ['CAP8_REST_ON＝" 1"', { CAP8_REST_ON: ' 1' }],
  ['REQ_CARD_TRIP_COVER＝1', { REQ_CARD_TRIP_COVER: '1' }], ['REQ_CARD_TRIP_COVER＝true', { REQ_CARD_TRIP_COVER: 'true' }],
  ['DUTY_VER_STRICT＝on', { DUTY_VER_STRICT: 'on' }], ['DUTY_VER_STRICT＝off', { DUTY_VER_STRICT: 'off' }], ['DUTY_VER_STRICT＝空白', { DUTY_VER_STRICT: '  ' }],
  ['DUTY_AUTH＝mini', { DUTY_AUTH: 'mini' }], ['DUTY_AUTH＝on', { DUTY_AUTH: 'on' }], ['DUTY_AUTH＝亂碼', { DUTY_AUTH: 'zzz' }], ['DUTY_AUTH＝shadow＋STRICT＝1', { DUTY_AUTH: 'shadow', DUTY_VER_STRICT: '1' }],
  ['REQ_RELAX_DOC＝on（帶空白）', { REQ_RELAX_DOC: '  on ' }], ['REQ_RELAX_DOC＝1', { REQ_RELAX_DOC: '1' }], ['REQ_RELAX_DOC＝off', { REQ_RELAX_DOC: 'off' }],
  ['REQ_RELAX_DOC＝亂碼', { REQ_RELAX_DOC: 'maybe' }], ['REQ_RELAX_DOC＝空字串', { REQ_RELAX_DOC: '' }],
  ['特例鍵全開＋22 鍵全設', Object.assign({ CAP8_REST_ON: '1', REQ_CARD_TRIP_COVER: '1', DUTY_VER_STRICT: 'on', DUTY_AUTH: 'mini', REQ_RELAX_DOC: 'on' }, ALL22)],
  ['白名單外（金鑰、資料夾、G_*、constructor、toString）', DECOYS],
  ['白名單外＋22 鍵＋特例', Object.assign({ CAP8_REST_ON: '1', REQ_RELAX_DOC: 'on' }, ALL22, DECOYS)],
  ['值有中文、符號、換行', { REQ_SEG2_KINDS: 'ot，leave\n', REQ_GAP_LATE_SCOPE: '全部', REST_RULE_ON: '0' }],
];
// with 組合：只要 props／全帶／沒帶 props
const WITHS = [['props', { props: true }], ['全帶', { roster: true, props: true, sheets: true, rows: true, fp: true }], ['全帶＋m_rows', { roster: true, props: true, sheets: true, rows: true, fp: true, m_rows: true }], ['沒帶 props', { roster: true }]];

/** 一次 relay_pull：回 { json（整份回應的 JSON 字串）, reads（getProperty＋getProperties 次數）, g, gs, s } */
function pull(src, props, w, opt) {
  opt = opt || {};
  const m = make({ now: NOW, props: Object.assign({ RELAY_KEY: KEY }, props), self: { roster: [ME], events: [['2026-11-17T08:00:00', 'E01', 'in']] } });
  m.run(src);
  const orig = m.sb.PropertiesService.getScriptProperties, c = { g: 0, gs: 0, s: 0 };
  m.sb.PropertiesService = { getScriptProperties: () => { const o = orig(); return {
    getProperty: (k) => { c.g++; return o.getProperty(k); },
    getProperties: () => { c.gs++; if (opt.failAll) throw new Error('getProperties 失敗'); return o.getProperties(); },
    setProperty: (k, v) => { c.s++; return o.setProperty(k, v); }, deleteProperty: (k) => o.deleteProperty(k) }; } };
  let json, err = '';
  try { json = JSON.stringify(opt.viaPost ? JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify({ action: 'relay_pull', relay_key: KEY, with: w }) } }).text) : m.sb.handleRelayPull_({ relay_key: KEY, with: w })); }
  catch (e) { err = String(e.message || e); }
  return { json, err, reads: c.g + c.gs, g: c.g, gs: c.gs, s: c.s };
}

// ① 呼叫預算
{
  const base = pull(SRC.now, {}, { props: true }), pre = pull(SRC.pre, {}, { props: true }), mn = pull(SRC.main, {}, { props: true });
  console.log(`  [實測] 每次帶 props 的 relay_pull 屬性讀取：main(${MAIN})＝${mn.reads} 次、修正前(${PRE})＝${pre.reads} 次、修正後＝${base.reads} 次（getProperty ${base.g}＋getProperties ${base.gs}）`);
  console.log(`  [實測] 一天 ${PER_DAY} 次：main＝${mn.reads * PER_DAY}、修正前＝${pre.reads * PER_DAY}、修正後＝${base.reads * PER_DAY}（額度 ${QUOTA}）`);
  check('P1', '修正前（' + PRE + '）確實超額：每次讀取 × 2,880 > 5 萬（對照組沒拿錯）', pre.reads * PER_DAY > QUOTA, true);
  check('P2', 'main 版每次 × 2,880 ≤ 5 萬（基準沒拿錯）', mn.reads * PER_DAY <= QUOTA, true);
  check('P3', '修正後：帶 props 的 relay_pull 屬性讀取呼叫 ≤ 3 次（getProperties 算 1 次）', base.reads <= 3, true);
  check('P4', '修正後：一天 2,880 次拉回 ≤ 5 萬', base.reads * PER_DAY <= QUOTA, true);
  check('P5', '修正後：getProperties 只呼叫 1 次', base.gs, 1);
  FIX.forEach(([nm, props]) => {
    WITHS.forEach(([wn, w]) => {
      const a = pull(SRC.now, props, w), b = pull(SRC.main, props, w), c = pull(SRC.pre, props, w);
      if (!(a.reads <= b.reads && a.reads <= 4 + (w.m_rows ? 1 : 0) && a.reads <= c.reads)) check('PB', '預算超過：' + nm + '／' + wn + '：修正後 ' + a.reads + '、main ' + b.reads + '、修正前 ' + c.reads, false, true);
    });
  });
  check('P6', '全部夾具×with 組合：修正後的讀取次數都 ≤ main 版、≤ 修正前、且 ≤ 4（全帶＋m_rows 多讀 G_LOCK_ROWS 一次）', true, true);
  check('P7', '走 doPost 派發（含派發前的檢查）讀取次數跟直接呼叫 handleRelayPull_ 相同（修正後、main 各一）', [pull(SRC.now, ALL22, { props: true }, { viaPost: true }).reads, pull(SRC.main, ALL22, { props: true }, { viaPost: true }).reads], [base.reads, pull(SRC.main, ALL22, { props: true }).reads]);
  { const rx = pull(SRC.now, { REQ_RELAX_DOC: 'on' }, { props: true }), rxm = pull(SRC.main, { REQ_RELAX_DOC: 'on' }, { props: true }), rxp = pull(SRC.pre, { REQ_RELAX_DOC: 'on' }, { props: true });
  console.log(`  [實測] REQ_RELAX_DOC 開時：main＝${rxm.reads}、修正前＝${rxp.reads}、修正後＝${rx.reads}`);
  check('P8', 'REQ_RELAX_DOC 開時（判開後值照舊再讀 1 次）修正後 ≤ 4 次、且 ≤ main 版', [rx.reads <= 4, rx.reads <= rxm.reads], [true, true]); }
  check('P9', '沒帶 props 的拉回：修正後不多讀（沒呼叫 getProperties）', pull(SRC.now, ALL22, { roster: true }).gs, 0);
}

// ② 回應等價：整份回應跟修正前逐位元組相同
{
  let n = 0, bad = [];
  FIX.forEach(([nm, props]) => WITHS.forEach(([wn, w]) => {
    const a = pull(SRC.now, props, w), b = pull(SRC.pre, props, w); n++;
    if (a.json !== b.json || a.err !== b.err) bad.push(nm + '／' + wn);
  }));
  console.log(`  [實測] 回應等價：${FIX.length} 種屬性夾具 × ${WITHS.length} 種 with ＝ ${n} 組`);
  check('R1', '整份回應（JSON 字串）跟 ' + PRE + ' 逐位元組相同：' + n + ' 組', bad, []);
  check('R2', '夾具確實有東西可比（22 鍵全設的 props 有 22 個鍵、全未設是空）', [Object.keys(JSON.parse(pull(SRC.now, ALL22, { props: true }).json).props).length, JSON.parse(pull(SRC.now, {}, { props: true }).json).props], [22, {}]);
  check('R3', '特例分支有被覆蓋到：CAP8、TRIP、VER_STRICT、RELAX 各自在 props 裡出現', (() => {
    const p = JSON.parse(pull(SRC.now, { CAP8_REST_ON: '1', REQ_CARD_TRIP_COVER: '1', DUTY_VER_STRICT: 'on', REQ_RELAX_DOC: '  on ' }, { props: true }).json).props;
    return [p.CAP8_REST_ON, p.REQ_CARD_TRIP_COVER, p.DUTY_VER_STRICT, p.REQ_RELAX_DOC];
  })(), ['1', '1', '1', 'on']);
  check('R4', '空字串照帶、沒設不帶（跟 getProperty 回 null 才不帶一樣）', JSON.parse(pull(SRC.now, { REQ_SEG2_KINDS: '' }, { props: true }).json).props, { REQ_SEG2_KINDS: '' });
  check('R5', '金鑰類不出現在整份回應', ['secret-a', 'secret-q', 'secret-p', 'folder-id-xyz'].map((s) => pull(SRC.now, Object.assign({ REQ_SEG2_KINDS: 'ot' }, DECOYS), WITHS[1][1]).json.indexOf(s) >= 0), [false, false, false, false]);
  check('R6', '權限檢查不變：金鑰錯、缺、太短都 unauthorized', (() => {
    const m = make({ now: NOW, props: { RELAY_KEY: KEY, REQ_SEG2_KINDS: 'ot' }, self: { roster: [ME], events: [] } }); m.run(SRC.now);
    const o = m.sb.handleRelayPull_; const r = (b) => JSON.stringify(o(b));
    return [r({ relay_key: 'x', with: { props: true } }), r({ with: { props: true } }), r({ relay_key: KEY + 'x', with: { props: true } }), r({ relay_key: 123, with: { props: true } })];
  })(), Array(4).fill('{"ok":false,"error":"unauthorized"}'));
}

// ③ getProperties 讀失敗：跟逐鍵讀失敗一樣（特例鍵吞掉，白名單那步才丟）
{
  const fail = pull(SRC.now, ALL22, { props: true }, { failAll: true });
  check('F1', 'getProperties 丟錯 → 丟出來（跟逐鍵讀白名單丟錯一樣，不回半份 props）', [fail.json === undefined, fail.err.indexOf('getProperties 失敗') >= 0], [true, true]);
  check('F2', '沒帶 props 的拉回不受 getProperties 失敗影響', pull(SRC.now, ALL22, { roster: true }, { failAll: true }).json === pull(SRC.pre, ALL22, { roster: true }).json, true);
}
done();
