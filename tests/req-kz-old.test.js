/* 2026-12-15 主管選 B：同仁自己補請假／出差，日期早於原本 4 天期限（＝這次新放行的範圍）而且那天已被認定曠職 → 擋，請店長代開（維持總監把關）。
 * 為什麼：自己補的單只需部門主管核准，核定後曠職登記會被整天換掉，曠職扣款與當月績效獎金歸零會跟著消失。
 * 今天一律注入 12/20（假時鐘）；全部虛構姓名工號。
 * 不變的對照：4 天內、代開、加班、別人被認定、開關關——結果一律跟「那天沒有曠職資料」的世界逐項相同。 */
'use strict';
const { make, T, check, done } = require('./helpers/gs-sandbox');

const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const YOU = { emp_id: 'E02', name: '測試二', key: 'K2', device_id: 'D2', active: 'TRUE', line_user_id: 'U2' };
const NOW = '2026-12-20T10:00:00';
const OLD = '2026-12-03', NEAR = '2026-12-17';
const apKz = (d, id, name) => [d, id, name, '', 0, '全天請假', '店長甲（DZY023）', d + 'T20:00:00+08:00', '', ''];
const apWork = (d, id, name) => [d, id, name, '10:00-18:00', 8, '正常', '店長甲（DZY023）', d + 'T20:00:00+08:00', '', ''];
const lvKz = (d, name) => [d, name, '曠職', 8];
const MSG = '這天已被認定曠職，超過 4 天不能自己補申請，請店長代開';
const MSG_FAIL = '暫時無法確認這天的出勤認定，請稍後再試，或請店長代開';

/** kz：{ 日期: 'me'|'you'|'work' }  me＝本人已認定曠職、you＝別人、work＝本人那天核定一般工時（沒曠職） */
function world(kz, o) {
  o = o || {};
  const approved = [], leave = [];
  Object.keys(kz || {}).forEach((d) => {
    const w = kz[d];
    if (w === 'me') { approved.push(apKz(d, 'E01', '測試一')); leave.push(lvKz(d, '測試一')); }
    else if (w === 'you') { approved.push(apKz(d, 'E02', '測試二')); leave.push(lvKz(d, '測試二')); approved.push(apWork(d, 'E01', '測試一')); }
    else if (w === 'work') approved.push(apWork(d, 'E01', '測試一'));
  });
  const props = Object.assign({ REQ_SEG2_KINDS: 'ot,leave,trip' }, o.from === null ? {} : { KUANGZHI_FROM: o.from || '2026-12-01' });
  return make({ now: T(NOW), props, self: { roster: [ME, YOU], events: [], approved, leave } });
}
const submit = (m, body) => { m.advance(1000); m.run('READ_MEMO_ = null;'); return m.sb.handleReqSubmit_(Object.assign({ id_token: 'TOK_U1' }, body)); };
const J = (x) => JSON.parse(JSON.stringify(x));
const L = (date, type) => ({ kind: 'leave', date, leave_type: type || '事假', hours: 4, reason: '家裡有事' });
const TR = (date) => ({ kind: 'trip', date, hours: 8, place: '總部', why: '開會' });
const OT = (date) => ({ kind: 'ot', date, start: '18:00', end: '19:00', reason: '盤點' });
const seg = (a, b) => ({ start: a, end: b });
const LS = (date, type) => ({ kind: 'leave', date, leave_type: type || '事假', reason: '看醫生', segments: [seg('09:00', '10:00'), seg('11:00', '12:00')] });
const TS = (date) => ({ kind: 'trip', date, place: '總部', why: '開會', segments: [seg('09:00', '10:00'), seg('11:00', '12:00')] });
const brief = (r) => (r.ok ? 'ok' : r.error + '｜' + r.message);
const nRows = (m) => { const sh = m.self.sh.requests; return sh ? sh.values.length - 1 : 0; };

console.log('\n════ (a) 12/3 已認定曠職，今天 12/20：自己補請假（事假、補休、特休）、出差 → 擋、訊息逐字 ════');
[['事假', L(OLD)], ['補休', L(OLD, '補休')], ['特休假', L(OLD, '特休假')], ['出差', TR(OLD)]].forEach(([name, body], i) => {
  const m = world({ [OLD]: 'me' });
  const r = submit(m, body);
  check('A' + (i + 1), name + '：擋下，錯誤碼 kz_marked_old、訊息逐字、沒寫任何一列', [brief(r), nRows(m)], ['kz_marked_old｜' + MSG, 0]);
});

console.log('\n════ (b) 12/3 沒有被認定曠職 → 可送（跟那天沒有曠職資料完全一樣） ════');
{
  const m = world({ [OLD]: 'work' });
  check('B1', '12/3 本人那天核定一般工時（沒曠職）→ 事假可送、寫 1 列', [brief(submit(m, L(OLD))), nRows(m)], ['ok', 1]);
  const m2 = world({});
  check('B2', '12/3 完全沒有核定與曠職資料 → 出差可送', brief(submit(m2, TR(OLD))), 'ok');
  const m3 = world({ [OLD]: 'work' });
  check('B3', '12/3 核定一般工時 → 出差可送', brief(submit(m3, TR(OLD))), 'ok');
}

console.log('\n════ (c) 4 天內（12/17）已認定曠職 → 跟那天沒有曠職資料的世界相同（可送，且不多讀任何分頁） ════');
{
  const withKz = world({ [NEAR]: 'me' }), without = world({});
  check('C1', '請假：兩個世界結果相同＝ok', [brief(submit(withKz, L(NEAR))), brief(submit(without, L(NEAR)))], ['ok', 'ok']);
  check('C2', '出差：兩個世界結果相同＝ok', [brief(submit(world({ [NEAR]: 'me' }), TR(NEAR))), brief(submit(world({}), TR(NEAR)))], ['ok', 'ok']);
  // 讀取次數：4 天內送單不能因為這道檢查多讀 approved／leave（有曠職資料與沒有的世界讀同樣次數，且不進 kzMarkedDay_）
  const m = world({ [NEAR]: 'me' });
  let called = 0;
  const orig = m.sb.kzMarkedDay_; m.sb.kzMarkedDay_ = function () { called++; return orig.apply(this, arguments); };
  const orig2 = m.sb.reqApprovedMap_; let apCalls = 0; m.sb.reqApprovedMap_ = function () { apCalls++; return orig2.apply(this, arguments); };
  submit(m, L(NEAR));
  check('C3', '4 天內送單：沒進 kzMarkedDay_、沒讀核定表', [called, apCalls], [0, 0]);
  const m2 = world({ [OLD]: 'me' });
  let called2 = 0; const o3 = m2.sb.kzMarkedDay_; m2.sb.kzMarkedDay_ = function () { called2++; return o3.apply(this, arguments); };
  submit(m2, L(OLD));
  check('C4', '新放行範圍送單：才進 kzMarkedDay_（1 次）', called2, 1);
}

console.log('\n════ (d) 主管代開 12/3（已認定曠職）→ 跟那天沒有曠職資料的世界相同（不加這道檢查） ════');
{
  const px = (m, o) => J(m.sb.handleMgrReqProxy_(Object.assign({ mgr_key: 'AK', acting_name: '店長甲', emp_id: 'E01', kind: 'leave', date: OLD, leave_type: '事假', hours: 4, reason: '補單' }, o || {})));
  const a = px(world({ [OLD]: 'me' })), b = px(world({}));
  check('D1', '代開請假：兩個世界一樣', [brief(a), brief(b)], [brief(b), brief(b)]);
  check('D2', '代開請假：不是 kz_marked_old', a.error !== 'kz_marked_old' && a.error !== 'kz_check_failed', true);
  const c = px(world({ [OLD]: 'me' }), { kind: 'trip', leave_type: undefined, place: '總部', why: '開會' }), d = px(world({}), { kind: 'trip', leave_type: undefined, place: '總部', why: '開會' });
  check('D3', '代開出差：兩個世界一樣', brief(c), brief(d));
  // 代開時就算讀取會丟例外也不受影響
  const m = world({ [OLD]: 'me' }); m.sb.kzMarkedDay_ = () => { throw new Error('boom'); };
  check('D4', '代開：kzMarkedDay_ 丟例外也不受影響（根本沒呼叫）', brief(px(m)), brief(b));
}

console.log('\n════ (e) 兩段式送單：其中一段落在已認定曠職日（兩段同一天）→ 整張擋，0 列 ════');
{
  const m = world({ [OLD]: 'me' });
  check('E1', '請假兩段 12/3 → kz_marked_old、0 列', [brief(submit(m, LS(OLD))), nRows(m)], ['kz_marked_old｜' + MSG, 0]);
  const m2 = world({ [OLD]: 'me' });
  check('E2', '出差兩段 12/3 → kz_marked_old、0 列', [brief(submit(m2, TS(OLD))), nRows(m2)], ['kz_marked_old｜' + MSG, 0]);
  const m3 = world({ [OLD]: 'work' });
  check('E3', '對照：請假兩段 12/3 沒曠職 → 可送、2 列', [brief(submit(m3, LS(OLD))), nRows(m3)], ['ok', 2]);
  const m4 = world({ [NEAR]: 'me' });
  check('E4', '對照：請假兩段 12/17（4 天內）已認定曠職 → 可送、2 列', [brief(submit(m4, LS(NEAR))), nRows(m4)], ['ok', 2]);
}

console.log('\n════ (f) 讀取失敗 → 擋（fail closed）；4 天內不受影響 ════');
{
  const m = world({ [OLD]: 'me' }); m.sb.kzMarkedDay_ = () => { throw new Error('讀不到請假登記'); };
  const r = submit(m, L(OLD));
  check('F1', '請假登記讀取丟例外、12/3 → kz_check_failed、訊息逐字、0 列', [brief(r), nRows(m)], ['kz_check_failed｜' + MSG_FAIL, 0]);
  const m2 = world({ [OLD]: 'me' }); m2.sb.reqApprovedMap_ = () => { throw new Error('讀不到核定表'); };
  check('F2', '核定表讀取丟例外、出差 12/3 → kz_check_failed', brief(submit(m2, TR(OLD))), 'kz_check_failed｜' + MSG_FAIL);
  const m3 = world({ [OLD]: 'me' }); m3.sb.kzOn_ = () => { throw new Error('生效日讀不到'); };
  check('F3', '生效日讀取丟例外 → kz_check_failed', brief(submit(m3, L(OLD))), 'kz_check_failed｜' + MSG_FAIL);
  const m4 = world({ [NEAR]: 'me' }); m4.sb.kzMarkedDay_ = () => { throw new Error('x'); }; m4.sb.reqApprovedMap_ = () => { throw new Error('y'); };
  check('F4', '同樣讀取壞掉、日期 12/17（4 天內）→ 不受影響，可送', brief(submit(m4, L(NEAR))), 'ok');
  const m5 = world({ [OLD]: 'me' }); m5.sb.kzMarkedDay_ = () => { throw new Error('x'); };
  check('F5', '兩段式、讀取丟例外 → 整張擋、0 列', [brief(submit(m5, LS(OLD))), nRows(m5)], ['kz_check_failed｜' + MSG_FAIL, 0]);
}

console.log('\n════ (g) 別的同仁同一天被認定曠職 → 不影響本人 ════');
{
  const m = world({ [OLD]: 'you' });
  check('G1', '12/3 只有測試二被認定、本人核定一般工時 → 本人事假可送', brief(submit(m, L(OLD))), 'ok');
  const m2 = world({ [OLD]: 'you' });
  check('G2', '12/3 只有測試二被認定 → 本人出差可送', brief(submit(m2, TR(OLD))), 'ok');
}

console.log('\n════ (h) 加班、忘打卡不變；開關關、生效日前不變 ════');
{
  const a = submit(world({ [NEAR]: 'me' }), OT(NEAR)), b = submit(world({}), OT(NEAR));
  check('H1', '加班 12/17 在曠職日 → 跟沒有曠職資料的世界相同', brief(a), brief(b));
  const a2 = submit(world({ [OLD]: 'me' }), OT(OLD)), b2 = submit(world({}), OT(OLD));
  check('H2', '加班 12/3（超過 4 天）→ 仍 too_old，與沒有曠職資料相同（不是 kz 錯誤）', [brief(a2), brief(b2)], ['too_old｜超過 4 天不能自己申請加班，請店長代開', 'too_old｜超過 4 天不能自己申請加班，請店長代開']);
  const miss = { kind: 'miss', date: NEAR, miss_type: 'out', end: '18:00', reason: '忘記按' };
  check('H3', '忘打卡 12/17 在曠職日 → 跟沒有曠職資料的世界相同', brief(submit(world({ [NEAR]: 'me' }), miss)), brief(submit(world({}), miss)));
  const off = world({ [OLD]: 'me' }, { from: null });
  check('H4', '曠職開關沒設（關）→ 12/3 請假可送，跟以前一樣', brief(submit(off, L(OLD))), 'ok');
  const early = world({ [OLD]: 'me' }, { from: '2026-12-10' });
  check('H5', '生效日 12/10（12/3 在生效日前）→ 可送', brief(submit(early, L(OLD))), 'ok');
  const old = submit(world({ [OLD]: 'me' }), L('2026-11-20'));
  check('H6', '上月日期 11/20 → 仍是 too_old（放寬範圍不含上月），不是 kz 錯誤', old.error, 'too_old');
}

console.log('\n════ 簽名寫回路徑（dutyLineWbRun_ → handleReqSubmit_(body, wbWho)）也經過同一道檢查 ════');
{
  const run = (kz, body) => { const m = world(kz); const who = m.sb.reqWbWho_({ emp_id: 'E01' }); m.advance(1000); m.run('READ_MEMO_ = null;'); return [J(m.sb.handleReqSubmit_(body, who)), m]; };
  const [r, m] = run({ [OLD]: 'me' }, L(OLD));
  check('W1', '帶 wbWho（寫回入口）、12/3 已認定曠職 → kz_marked_old、0 列', [brief(r), nRows(m)], ['kz_marked_old｜' + MSG, 0]);
  const [r2] = run({ [OLD]: 'work' }, L(OLD));
  check('W2', '對照：寫回、12/3 沒曠職 → 可送', brief(r2), 'ok');
  const [r3, m3] = run({ [OLD]: 'me' }, LS(OLD));
  check('W3', '寫回、兩段式 → 整張擋、0 列', [brief(r3), nRows(m3)], ['kz_marked_old｜' + MSG, 0]);
}
done();
