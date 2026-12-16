/* relay_pull 白名單 RELAYG_PROPS_ 補齊（2026-12-09，PR 491 演練抓到 REQ_SEG2_KINDS，其餘會影響核定的鍵同日補上）
 * 事實：mini 核定引擎的指令碼屬性只來自 relay_pull 的 props（白名單）。鍵不在白名單 → mini 讀不到 → 照預設值判，跟 Google 不一樣
 *   （例：正本店手機送兩段，mini 回 seg2_off；某店 REQ_PEND_BLOCK=off，mini 還是擋）。
 * 驗：① 每個新加的鍵：Google 有設 → 原值帶出去；沒設 → 不帶
 *     ② 沒設任何新鍵的店：relay_pull 整份回應跟修改前（BASE，預設 f66c407＝這批改動前的 main）逐字相同
 *     ③ 白名單外的鍵（金鑰、資料夾 ID、Google 自己的狀態、薪資頁專用）照樣擋住
 *     ④ 端到端：拿 relay_pull 的 props 當 mini 引擎的屬性 → 各開關讀得到同一個值；對照組（修改前的 RelayG）讀成預設值
 * 用真函式跑（tests/helpers/gs-sandbox），金鑰、名字都是假的。 */
'use strict';
const { execFileSync } = require('child_process');
const path = require('path');
const { make, T, check, done, R, ROOT } = require('./helpers/gs-sandbox');

const KEY = 'relay-key-for-tests-0123456789';
const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const NOW = T('2026-11-17T10:00:00');
const BASE = process.env.RELAYG_BASE || 'f66c407';
const BASE_SRC = execFileSync('git', ['show', BASE + ':apps-script/RelayG.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// 這次新加的 18 個鍵（原有四個：REST_RULE_ON、REST_CAP_ON、REST_OT_ON、KUANGZHI_FROM）；值是各鍵實際會設的樣子
const NEW_KEYS = {
  REQ_SEG2_KINDS: 'ot,leave', REQ_BIND_FROM: 'off', REQ_STRICT_FROM: '2026-12-01', REQ_FT8_FROM: 'off', REQ_OT_PUNCH_FROM: '2026-12-05',
  REQ_CARD_REASON_FROM: 'off', REQ_GAP_LATE_FROM: '2026-12-10', REQ_GAP_LATE_SCOPE: 'all', REQ_MENS_RULES: 'off', REQ_SICK_USED_UP: 'off',
  REQ_PEND_BLOCK: 'off', REQ_LONE_OVER: 'off', REQ_UPPER_ON: '1', REQ_UPPER_EMPS: '["E07","E08"]', REQ_DEPT_EMPS: '["E01"]', REQ_HOME_EMPS: '["E02"]',
  REQ_DEPT_EMPS_LAST: '["E01"]', REQ_HOME_EMPS_LAST: '["E02"]',
};
const OLD_KEYS = { REST_RULE_ON: '1', REST_CAP_ON: '2', REST_OT_ON: '1', KUANGZHI_FROM: '2026-11-01' };
// 照樣不帶的：金鑰、資料夾 ID、Google 自己的狀態、薪資頁專用、只影響畫面的、長得像的
const DECOYS = { ADMIN_KEY: 'secret-a', QR_SECRET: 'secret-q', QR_STORE: 'gk', REQ_ATTACH_FOLDER: 'folder-id-xyz', DUTY_PUSH_KEY: 'secret-p', DUTY_PUSH_URL: 'https://example.test/x',
  G_PRIMARY: '{"on":true}', G_LOCK_ROWS: '0', G_RECON: '{}', ATT_GROUP_ID: 'g1', ATT_OUTBOX: '[]', REFRESH_CURRENT_MONTH_LAST_ROW: '9', PAY_HOL_SOURCE: 'mini', PAY_TIMING: 'on',
  KUANGZHI_LOCK_BLOCK: 'on', SCHED_STORE_FROM: '2026-11-01', LINE_BIND_CODE_ON: '1', DZY_LINE_LIFF_URL: 'https://example.test/l', STAFF_MASTER_ADD_REDIRECT: '1',
  REQ_SEG2_KINDS_X: 'ot', REQ_SEG2: 'ot', req_seg2_kinds: 'ot', REQ_UPPER_ON_X: '1', REQ_PEND_BLOCK2: 'off' };

/** 一家 Google 店：指令碼屬性 = props；src 預設用這份 RelayG.gs，可換成 BASE 的。回 relay_pull 的整份回應 */
function pullFull(props, src, withRows) {
  const m = make({ now: NOW, props: Object.assign({ RELAY_KEY: KEY }, props), self: { roster: [ME], events: [['2026-11-17T08:00:00', 'E01', 'in']] } });
  m.run(src === undefined ? R('apps-script/RelayG.gs') : src);
  const w = { roster: true, props: true, sheets: true }; if (withRows) { w.rows = true; w.fp = true; }
  return JSON.parse(JSON.stringify(m.sb.handleRelayPull_({ relay_key: KEY, with: w })));
}
const pull = (props, src) => pullFull(props, src).props;
/** 一家 mini 引擎：指令碼屬性 = relay_pull 帶來的 props（mini 引擎只有這些） */
function mini(props) {
  return make({ now: NOW, props: props, self: { roster: [ME], events: [] },
    fetch: (url, opt) => { let b = null; try { b = JSON.parse(opt.payload); } catch (e) { return undefined; }
      if (b && b.action === 'line_hub_req_quota') return { ok: true, quota: [], annual_from: '' };
      return undefined; } });
}
const twoSeg = (m) => { m.advance(1000); m.run('READ_MEMO_ = null;');
  return m.sb.handleReqSubmit_({ id_token: 'TOK_U1', date: '2026-11-16', kind: 'ot', reason: '盤點',
    segments: [{ start: '11:00', end: '14:00' }, { start: '17:00', end: '21:00' }] }); };

// ① 每個鍵：有設就帶（原值）、沒設不帶
Object.keys(NEW_KEYS).forEach((k, i) => {
  const id = 'K' + String(i + 1).padStart(2, '0');
  check(id + 'a', k + '：有設 → 原值帶出去', pull({ [k]: NEW_KEYS[k] }), { [k]: NEW_KEYS[k] });
  check(id + 'b', k + '：沒設（其他新鍵都有設）→ 不帶這個鍵', Object.prototype.hasOwnProperty.call(pull(Object.assign({}, NEW_KEYS, { [k]: undefined })), k), false);
});
check('G4', 'REQ_SEG2_KINDS 設成空字串 → 照原樣帶空字串（有設才帶；mini 讀空字串＝全關，跟 Google 一樣）', pull({ REQ_SEG2_KINDS: '' }), { REQ_SEG2_KINDS: '' });
// 補單打回 v2（2026-12-16）：白名單再加 REQ_REOPEN_ON（有設才帶、原值）
check('R1a', 'REQ_REOPEN_ON：有設 → 原值帶出去', pull({ REQ_REOPEN_ON: '1' }), { REQ_REOPEN_ON: '1' });
check('R1b', 'REQ_REOPEN_ON：沒設（其他新鍵都有設）→ 不帶這個鍵', Object.prototype.hasOwnProperty.call(pull(NEW_KEYS), 'REQ_REOPEN_ON'), false);
check('G7', '白名單＝原有四個＋新加十八個＋REQ_REOPEN_ON，共 23，沒多沒少', (() => {
  const m = make({ now: NOW, props: { RELAY_KEY: KEY }, self: { roster: [ME], events: [] } }); m.run(R('apps-script/RelayG.gs'));
  return m.sb.RELAYG_PROPS_.slice().sort();
})(), Object.keys(OLD_KEYS).concat(Object.keys(NEW_KEYS), ['REQ_REOPEN_ON']).sort());

// ② 沒設任何新鍵的店：回應跟修改前逐字相同（原有四個鍵、特例鍵、白名單外的鍵都設著也一樣）
{
  const sets = [{}, OLD_KEYS, Object.assign({}, OLD_KEYS, DECOYS), Object.assign({ CAP8_REST_ON: '1', REQ_CARD_TRIP_COVER: '1', REQ_RELAX_DOC: 'on', DUTY_VER_STRICT: 'on' }, OLD_KEYS, DECOYS)];
  sets.forEach((props, i) => {
    const a = pullFull(props, undefined, true), b = pullFull(props, BASE_SRC, true);
    check('B' + (i + 1), '沒設任何新鍵（組 ' + (i + 1) + '）：relay_pull 整份回應（含 rows、fp）跟 ' + BASE + ' 逐字相同', JSON.stringify(a), JSON.stringify(b));
  });
  check('B5', '對照：設了新鍵，回應只有 props 多出那些鍵', (() => {
    const a = pullFull(NEW_KEYS), b = pullFull(NEW_KEYS, BASE_SRC);
    const pa = a.props; delete a.props; delete b.props;
    return [JSON.stringify(a) === JSON.stringify(b), Object.keys(pa).sort()];
  })(), [true, Object.keys(NEW_KEYS).sort()]);
}

// ③ 白名單外照擋
check('X1', '白名單外的鍵（金鑰、資料夾 ID、Google 自己的狀態、薪資頁專用、長得像的鍵）一個都不帶', pull(Object.assign({ REQ_SEG2_KINDS: 'ot' }, DECOYS)), { REQ_SEG2_KINDS: 'ot' });
check('X2', '只有白名單外的鍵 → props 空', pull(DECOYS), {});
check('X3', '金鑰字串不出現在整份回應裡', ['secret-a', 'secret-q', 'secret-p', 'folder-id-xyz'].map((s) => JSON.stringify(pullFull(Object.assign({ REQ_SEG2_KINDS: 'ot' }, DECOYS))).indexOf(s) >= 0), [false, false, false, false]);

// ④ 端到端：mini 引擎拿到後，各開關讀到跟 Google 同一個值；對照組（修改前的 RelayG）讀成預設值
{
  const on = mini(pull(NEW_KEYS)), was = mini(pull(NEW_KEYS, BASE_SRC));
  const f = (m) => ({
    seg2: m.sb.handleReqInfo_({ id_token: 'TOK_U1' }).seg2_kinds, pend: m.sb.reqPendBlockOn_(), lone: m.sb.reqLoneOverOn_(), upper: m.sb.reqUpperOn_(),
    mens: m.sb.reqMensOn_(), sick: m.sb.reqSickOn_(), bind: m.sb.reqBindFrom_(), strict: m.sb.reqStrictFrom_(), ft8: m.sb.reqFt8From_(), otp: m.sb.reqOtPunchFrom_(),
    card: m.sb.reqCardReasonFrom_(), gapFrom: m.sb.reqGapLateFrom_(), gapScope: m.sb.reqGapLateScope_(),
    upperEmps: Object.keys(m.sb.reqUpperExtra_()).sort(), dept: Object.keys(m.sb.reqDeptEmps_()).sort(), home: Object.keys(m.sb.reqHomeEmps_()).sort() });
  const J = (o) => JSON.parse(JSON.stringify(o));
  check('E1', 'mini 引擎拿到 relay_pull 的 props 後，每個開關／日期／名單都跟 Google 設的一樣',
    J(f(on)), { seg2: ['ot', 'leave'], pend: false, lone: false, upper: true, mens: false, sick: false, bind: null, strict: '2026-12-01', ft8: null, otp: '2026-12-05', card: null,
      gapFrom: '2026-12-10', gapScope: 'all', upperEmps: ['E07', 'E08'], dept: ['E01'], home: ['E02'] });
  const w = J(f(was));
  check('E2', '對照組（修改前的 RelayG）：mini 全部讀成預設值，跟 Google 判得不一樣',
    [w.seg2, w.pend, w.lone, w.upper, w.mens, w.sick, w.bind !== null, w.ft8 !== null, w.upperEmps, w.dept, w.home, w.gapFrom], [[], true, true, false, true, true, true, true, [], [], [], null]);
  const r = twoSeg(on), r0 = twoSeg(was);
  check('E3', '兩段送單：新版 mini 收（不再 seg2_off）；對照組（改前）回 seg2_off', [r.ok, r.error || '', r0.ok, r0.error], [true, '', false, 'seg2_off']);
}
done();
