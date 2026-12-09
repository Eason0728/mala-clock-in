/* relay_pull 帶 REQ_SEG2_KINDS 給 mini 核定引擎（2026-12-09，PR 491 演練抓到的差異）
 * 事實：mini 核定引擎的指令碼屬性只來自 relay_pull 的 props（白名單 RELAYG_PROPS_）。
 *   白名單沒有 REQ_SEG2_KINDS → 正本店手機送兩段時 mini 回 seg2_off、req_info 也不給「加第二段」，Google 本來會收。
 * 這裡驗：① Google 有設 → relay_pull 帶出去；沒設 → 不帶（回應跟改前相同）
 *        ② 白名單外的鍵（金鑰、別的開關、長得像的鍵）照樣擋住
 *        ③ 端到端：拿 relay_pull 的 props 當 mini 引擎的屬性，req_info 回 seg2_kinds、送兩段不再回 seg2_off；
 *           對照組：拿掉這個鍵（＝改前的 mini）就回 seg2_off
 * 用真函式跑（tests/helpers/gs-sandbox），金鑰、名字都是假的。 */
'use strict';
const { make, T, check, done, R } = require('./helpers/gs-sandbox');

const KEY = 'relay-key-for-tests-0123456789';
const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const NOW = T('2026-11-17T10:00:00');

/** 一家 Google 店：指令碼屬性 = props；回 relay_pull 給 mini 的 props */
function pull(props) {
  const m = make({ now: NOW, props: Object.assign({ RELAY_KEY: KEY }, props), self: { roster: [ME], events: [] } });
  m.run(R('apps-script/RelayG.gs'));
  const r = m.sb.handleRelayPull_({ relay_key: KEY, with: { props: true } });
  return JSON.parse(JSON.stringify(r.props));
}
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

// ① 帶／不帶
check('G1', '有設 ot,leave → 原值帶出去', pull({ REQ_SEG2_KINDS: 'ot,leave' }), { REQ_SEG2_KINDS: 'ot,leave' });
check('G2', '有設 ot,leave,trip → 原值帶出去（不由這裡改寫，mini 用同一支 reqSeg2Kinds_ 解析）', pull({ REQ_SEG2_KINDS: 'ot,leave,trip' }), { REQ_SEG2_KINDS: 'ot,leave,trip' });
check('G3', '沒設 → props 沒有這個鍵（回應跟改前一樣）', pull({}), {});
check('G4', '設成空字串 → 照原樣帶空字串（有設才帶；mini 讀到空字串＝全關，跟 Google 一樣）', pull({ REQ_SEG2_KINDS: '' }), { REQ_SEG2_KINDS: '' });

// ② 白名單外照擋
const decoys = { RELAY_KEY: KEY, REQ_SEG2_KINDS_X: 'ot', REQ_SEG2: 'ot', req_seg2_kinds: 'ot', G_PRIMARY: '{"on":true}', ADMIN_KEY: 'secret-a', REQ_STRICT_FROM: '2026-11-01', REQ_BIND_FROM: 'off' };
check('G5', '白名單外的鍵（金鑰、長得像的鍵、別的開關）一個都不帶', pull(Object.assign({ REQ_SEG2_KINDS: 'ot' }, decoys)), { REQ_SEG2_KINDS: 'ot' });
check('G6', '只有白名單外的鍵 → props 空', pull(decoys), {});
{
  const m = make({ now: NOW, props: { RELAY_KEY: KEY, REQ_SEG2_KINDS: 'ot' }, self: { roster: [ME], events: [] } });
  m.run(R('apps-script/RelayG.gs'));
  check('G7', '白名單長度只多一個，原有四個鍵還在', m.sb.RELAYG_PROPS_.slice().sort(), ['KUANGZHI_FROM', 'REQ_SEG2_KINDS', 'REST_CAP_ON', 'REST_OT_ON', 'REST_RULE_ON']);
}

// ③ 端到端
{
  const withKey = mini(pull({ REQ_SEG2_KINDS: 'ot,leave' }));
  check('E1', 'mini 引擎拿到 relay_pull 的 props 後：req_info 回 seg2_kinds', withKey.sb.handleReqInfo_({ id_token: 'TOK_U1' }).seg2_kinds, ['ot', 'leave']);
  const r = twoSeg(withKey);
  check('E2', 'mini 引擎收兩段（不再回 seg2_off）', [r.ok, r.error || ''], [true, '']);

  const noKey = mini({});   // 改前的 mini：props 沒有這個鍵
  check('E3', '對照組（改前）：mini 的 req_info 沒有 seg2_kinds', noKey.sb.handleReqInfo_({ id_token: 'TOK_U1' }).seg2_kinds, []);
  const r0 = twoSeg(noKey);
  check('E4', '對照組（改前）：送兩段回 seg2_off', [r0.ok, r0.error], [false, 'seg2_off']);
}
done();
