// 作廢同步對照語料（tests/revoke-mirror-sync.test.js 第 E、F 節用）：同一組情境跑一次，印出 JSON（回應＋兩家店整份試算表＋讀寫次數）。
// 用 GS_ROOT 指到舊版（git show 基準）或新版的 apps-script；開關用環境變數 RMS（'off'／'on'／''＝沒設）。
'use strict';
const W = require('./revoke-mirror-world');
const { make, T } = W.H;
const props = () => (process.env.RMS === 'off' ? { REVOKE_MIRROR_SYNC: 'off' } : process.env.RMS === 'on' ? { REVOKE_MIRROR_SYNC: 'on' } : {});
const out = {};
const rec = (name, w, res) => { out[name] = { res: res, cf: w.snap(w.cf), hq: w.snap(w.hq), cnt: Object.assign({}, w.cnt) }; };

// S1：央廚作廢總部 HQ-01 的特休單（總部有鏡像列）
{ const w = W.buildWorld({ cfProps: props(), hqProps: props() }); rec('S1_cf_void_mirrored', w, w.voidAt(w.cf, 'rA')); }
// S2：央廚作廢自己同仁 CF01 的單（不是被抄的人）
{ const w = W.buildWorld({ cfProps: props(), hqProps: props() }); rec('S2_cf_void_own', w, w.voidAt(w.cf, 'rC')); }
// S3：在抄入方（總部）作廢 HQ-01 一張開在總部的單：總部 leave 有央廚抄來的同名同日鏡像列＋總部自己的一列
{
  const w = W.buildWorld({ cfProps: props(), hqProps: props(), hqLv: W.HQ_LV.concat([[W.D, '測試甲', '出差', 2]]),
    hqAp: W.HQ_AP.concat([W.AP(W.D, 'HQ-01', '測試甲', '17:00-19:00', 2, '正常')]),
    hqReqs: [{ id: 'rH', emp_id: 'HQ-01', name: '測試甲', kind: 'trip', date: W.D, hours: 2, reason: '總部代開' }] });
  rec('S3_hq_void', w, w.voidAt(w.hq, 'rH'));
}
// S4：錯誤路徑（找不到、理由空白、已作廢再作廢）
{
  const w = W.buildWorld({ cfProps: props(), hqProps: props() });
  const r = [w.voidAt(w.cf, 'nope'), w.cf.sb.handleMgrReqVoid_({ mgr_key: 'MK', id: 'rA', reason: '  ' }), w.voidAt(w.cf, 'rC'), w.voidAt(w.cf, 'rC')];
  rec('S4_errors', w, r);
}
// S5：一般店（沒有 Mirror.gs、沒有鏡像欄）作廢＝其他七店
{
  const m = make({ now: T('2026-12-03T10:00:00'), props: props(), self: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', active: 'TRUE' }],
    approved: [W.AP(W.D, 'E01', '測試一', '', 0, '全天請假')], leave: [[W.D, '測試一', '病假', 8]] } });
  W.addReqs(m, [{ id: 'rE', emp_id: 'E01', name: '測試一', kind: 'leave', date: W.D, leave_type: '病假', hours: 8, reason: 'x' }]);
  const res = m.sb.handleMgrReqVoid_({ mgr_key: 'MK', id: 'rE', reason: '改' });
  const snap = {}; Object.keys(m.self.sh).sort().forEach((k) => { snap[k] = m.self.sh[k].values; });
  out.S5_plain_store = { res: res, cf: snap, hq: null, cnt: {} };
}
process.stdout.write(JSON.stringify(out));
