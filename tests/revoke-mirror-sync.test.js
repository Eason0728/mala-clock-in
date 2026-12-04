/* 作廢假單時，同步拿掉別家抄過去的鏡像列（2026-12-03 主管選「乙，作廢時同步拿掉」；分支 fix/revoke-clear-mirror）
 *
 * 世界（tests/helpers/revoke-mirror-world.js）：央廚（來源、被抄）＋總部（抄入方，Mirror.gs 每天 04:00 拉）兩個獨立沙盒，
 * 各自載入真 Code／Liff／Rest／Requests／DutyFeed／Mirror。特休已用用真 Payroll.gs payAnnualInfo 算（tests/helpers/payroll-vm.js）。
 *  R  重現：作廢後總部的鏡像列殘留 → 總部薪資特休已用多算 8 小時（改版前紅、改版後綠）
 *  C  邊界：同名不同人、同日兩張只作廢一張、時數不同、抄到兩個單位、代號別名、表開不了、清到一半失敗、刪前那列被改、
 *          鎖月後、在抄入方作廢、作廢後重新申請、重抄時段、不是被抄的人、沒設定檔、設定寫錯、開關
 *  D  不變式：清理完成後任何單位都沒有這張單搬走的那幾列的鏡像；其他每一列（含抄入方自己的同內容列）位置與內容都沒變；
 *          再跑一次重抄，結果跟「沒有同步、等重抄」完全相同
 *  E  開關關＝跟改版前逐位元組相同（git show 基準的 Requests.gs、Mirror.gs 跑同一組情境比回應＋整份試算表）
 *  F  作廢的讀寫次數對照（改版前 vs 改版後）
 * 名字、ID、金鑰全部是假的。 */
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const W = require('./helpers/revoke-mirror-world');
const PV = require('./helpers/payroll-vm');
const { check, show, done, ROOT } = W.H;
const { D, D2, DA } = W;

const rowsOf = (vals) => { const h = vals[0]; return vals.slice(1).map((r) => { const o = {}; h.forEach((k, i) => { o[k] = r[i] === undefined ? '' : r[i]; }); return o; }); };
const mirrorRows = (w, m, sheet, code) => rowsOf(w.sheet(m, sheet)).filter((r) => String(r.mirror_src || '') === (code || 'CF'));
const lvKey = (r) => [r['日期'], r['姓名'], r['假別'], r['時數'], r.mirror_src || ''].join('|');
const apKey = (r) => [r.date, r.emp_id, r.approved_hours, r.status_text, r.mirror_src || ''].join('|');
/** 總部薪資的特休已用（真 payAnnualInfo；總部表的 leave 原樣交給薪資讀，含鏡像列） */
function annualUsed(leaveVals) {
  const s = PV.load({ data: { master: [PV.ftEmp({ emp_id: 'HQ-01', name: '測試甲', store: 'HQ', hire_date: '2021-01-01' })] },
    clock: { HQ: { leave: rowsOf(leaveVals) } }, today: '2026-12-03', now: '2026-12-03T10:00:00+08:00' });
  return s.call('payAnnualInfo', '2026-12', 'HQ')['HQ-01'].used_h;
}
/** 不靠 Mirror.gs 的獨立判斷：抄入方 vals 裡「mirror_src ∈ codes、而且依表頭逐欄（字面）等於 moved 某一列」的列號（0 起，不含表頭） */
function oracleHits(vals, moved, codes) {
  const H = vals[0], mi = H.indexOf('mirror_src'), hit = [];
  vals.slice(1).forEach((r, i) => {
    if (codes.indexOf(String(r[mi] == null ? '' : r[mi])) < 0) return;
    if (moved.some((m) => H.every((h, j) => j === mi || String(r[j] == null ? '' : r[j]) === String(m.o[h] == null ? '' : m.o[h])))) hit.push(i);
  });
  return hit;
}
/** 央廚這次搬到留底分頁的列（去掉留底多出來的欄）→ [{o:{表頭:值}}] */
function movedFrom(w, bak, n) {
  const v = w.sheet(w.cf, bak);
  if (!v) return [];
  const H = v[0].slice(0, n);
  return v.slice(1).map((r) => { const o = {}; H.forEach((h, i) => { o[h] = r[i]; }); return { o }; });
}
/** D 節的不變式：before／after 是同一份試算表的整份快照；hitIdx＝before 該分頁裡應該被拿掉的列號 */
function invariant(tag, before, after, hits) {
  Object.keys(before).forEach((sh) => {
    const want = before[sh].filter((r, i) => !(hits[sh] || []).some((x) => x + 1 === i));
    check(tag + '-' + sh, '「' + sh + '」：只少了這次搬走的列的鏡像，其他每一列位置、內容都沒變', after[sh], want);
  });
  check(tag + '-sheets', '分頁清單沒變（抄入方不多不少）', Object.keys(after), Object.keys(before));
}

/* ═════ R：重現 ═════ */
console.log('══ R 重現：作廢後總部鏡像殘留 → 特休已用多算 ══');
{
  const w = W.buildWorld();
  const base = annualUsed([['日期', '姓名', '假別', '時數', 'mirror_src'], [DA, '測試甲', '特休假', 8, 'CF']]);
  check('R0', '對照組：只有 11/20 那天特休時，特休已用 8 小時', base, 8);
  check('R1', '作廢前：總部有央廚抄來的 12/1 特休鏡像列、特休已用 16', { n: mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).length, used: annualUsed(w.sheet(w.hq, 'leave')) }, { n: 1, used: 16 });
  const v = w.voidAt(w.cf, 'rA');
  check('R2', '央廚作廢成功、本店打回 1 列核定＋1 列假別', { ok: v.ok, revoked: v.revoked }, { ok: true, revoked: { approved: 1, leave: 1 } });
  check('R3', '作廢後「立刻」：總部 leave 沒有 12/1 那筆特休鏡像（改版前要等隔天 04:00）', mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).map(lvKey), []);
  check('R4', '作廢後「立刻」：總部 approved 沒有 HQ-01 12/1 的鏡像核定', mirrorRows(w, w.hq, 'approved').filter((r) => r.date === D).map(apKey), []);
  check('R5', '作廢後「立刻」試算：特休已用＝沒有那筆假的數字（8，不是 16）', annualUsed(w.sheet(w.hq, 'leave')), base);
  check('R6', '別天（11/20、12/2）的鏡像列都還在', { lv: mirrorRows(w, w.hq, 'leave').map(lvKey), ap: mirrorRows(w, w.hq, 'approved').map(apKey) },
    { lv: [DA + '|測試甲|特休假|8|CF'], ap: [DA + '|HQ-01|0|全天請假|CF', D2 + '|HQ-01|8|正常|CF'] });
  check('R7', '回應多一個 mirror 摘要', v.mirror, { result: 'done', targets: [{ target: '總部', removed: { approved: 1, leave: 1 }, mismatch: 0, other: 0 }] });
  const log = rowsOf(w.sheet(w.cf, 'mirror_push_log'));
  check('R8', '央廚 mirror_push_log 記兩列 removed（含原列內容，可照抄復原）', log.map((r) => [r.req_id, r.sheet, r.code, r.result, JSON.parse(r.row)['時數'] === undefined ? JSON.parse(r.row).approved_hours : JSON.parse(r.row)['時數']]),
    [['rA', 'approved', 'CF', 'removed', 0], ['rA', 'leave', 'CF', 'removed', 8]]);
}

/* ═════ C：邊界 ═════ */
console.log('\n══ C 邊界 ══');
// C1 同名不同人
{
  const ros = [{ emp_id: 'HQ-01', name: '測試甲', key: 'K3', active: 'TRUE' }, { emp_id: 'CF05', name: '測試甲', key: 'K5', active: 'TRUE' }];
  const w = W.buildWorld({ cfRoster: ros, cfAp: W.CF_AP.concat([W.AP(D, 'CF05', '測試甲', '09:00-17:00', 8, '正常')]),
    cfReqs: [W.REQ_A, { id: 'r5', emp_id: 'CF05', name: '測試甲', kind: 'leave', date: D, leave_type: '特休假', hours: 8, reason: 'x' }] });
  check('C1-0', '同名：重抄時 leave 靠姓名比對的一律不抄（Mirror.gs 既有規則），approved 照工號抄', { lv: mirrorRows(w, w.hq, 'leave').length, ap: mirrorRows(w, w.hq, 'approved').map((r) => r.emp_id) }, { lv: 0, ap: ['HQ-01', 'HQ-01', 'HQ-01'] });
  const hqLv = w.sheet(w.hq, 'leave');
  const v = w.voidAt(w.cf, 'rA');
  check('C1-1', '作廢 HQ-01：央廚假別紀錄算名冊最後一位（CF05）的，不搬；只打回 HQ-01 的核定', v.revoked, { approved: 1, leave: 0 });
  check('C1-2', '總部只拿掉 HQ-01 12/1 的鏡像核定；leave 一列都沒動', { ap: mirrorRows(w, w.hq, 'approved').filter((r) => r.date === D).length, lv: w.sheet(w.hq, 'leave') }, { ap: 0, lv: hqLv });
  const hqAp = w.sheet(w.hq, 'approved');
  w.resetCnt();
  const v2 = w.voidAt(w.cf, 'r5');
  check('C1-3', '作廢 CF05（不是被抄的人）：回應沒有 mirror、完全沒開總部的表、總部不變', { mirror: v2.mirror, open: w.cnt['CF.openById(HQ_SS)'] || 0, ap: w.sheet(w.hq, 'approved') }, { mirror: undefined, open: 0, ap: hqAp });
}
// C2 同日兩張假單只作廢一張
{
  const w = W.buildWorld({ cfLv: [[D, '測試甲', '特休假', 4], [D, '測試甲', '病假', 4], [DA, '測試甲', '特休假', 8]],
    cfReqs: [Object.assign({}, W.REQ_A, { hours: 4 }), { id: 'rB', emp_id: 'HQ-01', name: '測試甲', kind: 'leave', date: D, leave_type: '病假', hours: 4, reason: 'y' }] });
  const v = w.voidAt(w.cf, 'rA');
  check('C2-1', '作廢特休 4 那張：央廚照既有「整天打回」把當天兩列假別都搬走（病假那張單仍是已核准，那天回待核定）', v.revoked, { approved: 1, leave: 2 });
  check('C2-2', '總部跟著拿掉這次搬走的兩列（＝下次重抄的結果），11/20 不動', mirrorRows(w, w.hq, 'leave').map(lvKey), [DA + '|測試甲|特休假|8|CF']);
  check('C2-3', '病假那張單在央廚仍是已核准（只作廢一張）', W.H && w.cf.sb.reqRows_(w.cf.self).filter((r) => r.id === 'rB')[0].status, 'approved');
}
// C3 時數不同（央廚改過核定、總部還沒重抄）
{
  const w = W.buildWorld();
  const lv = w.cf.self.sh.leave.values; lv.forEach((r, i) => { if (i && r[0] === D && r[1] === '測試甲') r[3] = 4; });   // 央廚把 12/1 改成 4 小時，總部鏡像仍是 8
  const v = w.voidAt(w.cf, 'rA');
  check('C3-1', '對不到（央廚搬走的是 4、總部鏡像是 8）：leave 那列不動；核定照拿；摘要 partial、mismatch 1', { lv: mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).map(lvKey), m: v.mirror },
    { lv: [D + '|測試甲|特休假|8|CF'], m: { result: 'partial', targets: [{ target: '總部', removed: { approved: 1, leave: 0 }, mismatch: 1, other: 0 }] } });
  check('C3-2', 'mirror_push_log 有 mismatch 一列', rowsOf(w.sheet(w.cf, 'mirror_push_log')).filter((r) => r.result === 'mismatch').map((r) => r.sheet), ['leave']);
  w.mirror();
  check('C3-3', '下一次重抄自然修正（總部沒有 12/1 的特休鏡像）', mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).length, 0);
}
// C4 抄到兩個單位
{
  const w = W.buildWorld({ hq2: true, targets: [{ label: '總部', ss_id: 'HQ_SS', codes: ['CF'], emp_prefix: 'HQ-' }, { label: '第二單位', ss_id: 'HQ2_SS', codes: ['CF'], emp_prefix: 'HQ-' }] });
  const v = w.voidAt(w.cf, 'rA');
  check('C4-1', '兩個抄入方都拿掉', [mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).length, mirrorRows(w, w.hq2, 'leave').filter((r) => r['日期'] === D).length, v.mirror.targets.map((t) => t.removed)],
    [0, 0, [{ approved: 1, leave: 1 }, { approved: 1, leave: 1 }]]);
  const w2 = W.buildWorld({ hq2: true, down: { HQ_SS: true }, targets: [{ label: '總部', ss_id: 'HQ_SS', codes: ['CF'], emp_prefix: 'HQ-' }, { label: '第二單位', ss_id: 'HQ2_SS', codes: ['CF'], emp_prefix: 'HQ-' }] });
  const v2 = w2.voidAt(w2.cf, 'rA');
  check('C4-2', '其中一家開不了：另一家照拿，摘要 partial', { r: v2.mirror.result, t: v2.mirror.targets.map((t) => [t.target, t.error || '', t.removed.leave]) }, { r: 'partial', t: [['總部', 'open_failed', 0], ['第二單位', '', 1]] });
}
// C5 來源代號別名（兩個代碼指同一份央廚表）
{
  const src = [{ code: 'CF', ss_id: 'CF_SS', emp_prefix: 'HQ-' }, { code: 'CK', ss_id: 'CF_SS', emp_prefix: 'HQ-' }];
  const w = W.buildWorld({ sources: src, targets: [{ label: '總部', ss_id: 'HQ_SS', codes: ['CF', 'CK'], emp_prefix: 'HQ-' }] });
  check('C5-0', '別名：總部同一列有 CF、CK 兩份', ['CF', 'CK'].map((c) => mirrorRows(w, w.hq, 'leave', c).filter((r) => r['日期'] === D).length), [1, 1]);
  const v = w.voidAt(w.cf, 'rA');
  check('C5-1', 'codes 兩個都填：兩份都拿掉', [['CF', 'CK'].map((c) => mirrorRows(w, w.hq, 'leave', c).filter((r) => r['日期'] === D).length), v.mirror.targets[0].removed], [[0, 0], { approved: 2, leave: 2 }]);
  const w2 = W.buildWorld({ sources: src, targets: [{ label: '總部', ss_id: 'HQ_SS', codes: ['CF'], emp_prefix: 'HQ-' }] });
  const v2 = w2.voidAt(w2.cf, 'rA');
  check('C5-2', 'codes 少填 CK：只拿 CF 那份、CK 不動，記 other_code 提醒（下次重抄才會清）', { n: ['CF', 'CK'].map((c) => mirrorRows(w2, w2.hq, 'leave', c).filter((r) => r['日期'] === D).length), other: v2.mirror.targets[0].other,
    log: rowsOf(w2.sheet(w2.cf, 'mirror_push_log')).filter((r) => r.result === 'other_code').length }, { n: [0, 1], other: 2, log: 2 });
}
// C6 別家表開不了／沒權限
{
  const w = W.buildWorld({ down: { HQ_SS: true } });
  const hqBefore = w.snap(w.hq);
  const v = w.voidAt(w.cf, 'rA');
  check('C6-1', '總部的表開不了：作廢照樣成功、回應標 failed／open_failed、總部一格都沒動', { ok: v.ok, status: v.status, m: v.mirror, same: JSON.stringify(w.snap(w.hq)) === JSON.stringify(hqBefore) },
    { ok: true, status: 'voided', m: { result: 'failed', targets: [{ target: '總部', removed: { approved: 0, leave: 0 }, mismatch: 0, other: 0, error: 'open_failed' }] }, same: true });
  check('C6-2', 'mirror_push_log 記 open_failed（含原因）', rowsOf(w.sheet(w.cf, 'mirror_push_log')).map((r) => [r.result, /無法開啟/.test(r.detail)]), [['open_failed', true]]);
  delete w.books.HQ_SS; w.books.HQ_SS = w.hq.self;   // 恢復
  w.mirror();
  check('C6-3', '下一次重抄自然修正', mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).length, 0);
}
// C7 清理到一半失敗（核定拿掉了、假別刪的時候出錯）
{
  const w = W.buildWorld();
  const lvSh = w.hq.self.sh.leave, orig = lvSh.deleteRow;
  lvSh.deleteRow = () => { throw new Error('Service Spreadsheets timed out'); };
  const v = w.voidAt(w.cf, 'rA');
  check('C7-1', '刪到一半出錯：作廢照樣成功、核定已拿掉、假別還在、摘要 partial／write_failed', { ok: v.ok, m: v.mirror, lv: mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).length },
    { ok: true, m: { result: 'partial', targets: [{ target: '總部', removed: { approved: 1, leave: 0 }, mismatch: 0, other: 0, error: 'write_failed' }] }, lv: 1 });
  lvSh.deleteRow = orig;
  w.mirror();
  check('C7-2', '下一次重抄自然修正', mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).length, 0);
}
// C8 刪之前那一列已經變了（模擬抄入方剛好在改表、列號位移）
{
  const w = W.buildWorld();
  const lvSh = w.hq.self.sh.leave, gr = lvSh.getRange;
  lvSh.getRange = function (r, c, nr, nc) {   // 只有「單列確認」那次讀（1 列、整列寬）回傳上一列的內容
    const rng = gr.apply(lvSh, arguments);
    if (typeof r === 'number' && nr === 1 && c === 1 && nc === lvSh.values[0].length) { const f = rng.getValues; rng.getValues = () => [lvSh.values[r - 2].slice()]; void f; }
    return rng;
  };
  const before = w.sheet(w.hq, 'leave');
  const v = w.voidAt(w.cf, 'rA');
  check('C8-1', '那一列對不上：不刪（leave 原封不動）、摘要標 changed', { lv: w.sheet(w.hq, 'leave'), err: v.mirror.targets[0].error, rm: v.mirror.targets[0].removed }, { lv: before, err: 'changed', rm: { approved: 1, leave: 0 } });
}
// C9 鎖月後
{
  const w = W.buildWorld();
  w.cf.run("payLockedBlock_ = function () { return { ok: false, error: 'payroll_locked', message: '這個月的薪資已經鎖定' }; };");
  const cf0 = w.snap(w.cf), hq0 = w.snap(w.hq);
  const v = w.voidAt(w.cf, 'rA');
  check('C9-1', '鎖月：作廢被擋（既有規則），兩家店一格都沒動、沒有 log', { err: v.error, cf: JSON.stringify(w.snap(w.cf)) === JSON.stringify(cf0), hq: JSON.stringify(w.snap(w.hq)) === JSON.stringify(hq0) }, { err: 'payroll_locked', cf: true, hq: true });
}
// C10 在抄入方（總部）作廢（約束 5：leave 搬移沒排除鏡像列）
{
  const mk = (props) => W.buildWorld({ hqProps: props, hqLv: W.HQ_LV.concat([[D, '測試甲', '出差', 2]]), hqAp: W.HQ_AP.concat([W.AP(D, 'HQ-01', '測試甲', '17:00-19:00', 2, '正常')]),
    hqReqs: [{ id: 'rH', emp_id: 'HQ-01', name: '測試甲', kind: 'trip', date: D, hours: 2, reason: '總部代開' }] });
  const w = mk({});
  const v = w.voidAt(w.hq, 'rH');
  check('C10-1', '總部作廢：只搬總部自己的核定 1 列＋假別 1 列（出差 2）；央廚抄來的 12/1 特休鏡像不搬', { revoked: v.revoked, mirror: v.mirror, kept: mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).map(lvKey), bak: rowsOf(w.sheet(w.hq, 'leave_revoked')).map((r) => r['假別']) },
    { revoked: { approved: 1, leave: 1 }, mirror: undefined, kept: [D + '|測試甲|特休假|8|CF'], bak: ['出差'] });
  const w2 = mk({ REVOKE_MIRROR_SYNC: 'off' });
  const v2 = w2.voidAt(w2.hq, 'rH');
  check('C10-2', '開關 off：照改版前連鏡像列一起搬（重現原本的不對稱：特休鏡像被當成總部的搬走）', { revoked: v2.revoked, kept: mirrorRows(w2, w2.hq, 'leave').filter((r) => r['日期'] === D).length }, { revoked: { approved: 1, leave: 2 }, kept: 0 });
}
// C11 作廢後當天重新申請、重新核定
{
  const w = W.buildWorld();
  w.voidAt(w.cf, 'rA');
  W.addReqs(w.cf, [{ id: 'rN', emp_id: 'HQ-01', name: '測試甲', kind: 'leave', date: D, leave_type: '特休假', hours: 4, reason: '改半天' }]);
  w.cf.self.sh.leave.values.push([D, '測試甲', '特休假', 4]);
  w.cf.self.sh.approved.values.push(W.AP(D, 'HQ-01', '測試甲', '13:00-17:00', 4, '正常', '2026-12-03T11:00:00+08:00'));
  check('C11-1', '重新核定後、重抄前：總部還沒有新的（跟任何新核定一樣等 04:00）', mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).length, 0);
  w.mirror();
  check('C11-2', '重抄後：總部有新的 4 小時、特休已用 8＋4', { lv: mirrorRows(w, w.hq, 'leave').filter((r) => r['日期'] === D).map(lvKey), used: annualUsed(w.sheet(w.hq, 'leave')) }, { lv: [D + '|測試甲|特休假|4|CF'], used: 12 });
}
// C12 重抄時段（03:45–05:15）不動抄入方
{
  const w = W.buildWorld({ now: '2026-12-03T04:30:00' });
  const hq0 = w.snap(w.hq);
  const v = w.voidAt(w.cf, 'rA');
  check('C12-1', '04:30 作廢：作廢成功、總部不動、摘要 skipped、log 記 skipped', { ok: v.ok, m: v.mirror, hq: JSON.stringify(w.snap(w.hq)) === JSON.stringify(hq0), log: rowsOf(w.sheet(w.cf, 'mirror_push_log')).map((r) => r.result) },
    { ok: true, m: { result: 'skipped', reason: 'mirror_window' }, hq: true, log: ['skipped'] });
  ['03:44:59', '05:15:00'].forEach((t, i) => {
    const w2 = W.buildWorld({ now: '2026-12-03T' + t });
    check('C12-' + (i + 2), t + ' 不在時段內：照常同步', w2.voidAt(w2.cf, 'rA').mirror.result, 'done');
  });
}
// C13 沒設定檔、設定寫錯
{
  const w = W.buildWorld({ targets: null });
  const hq0 = w.snap(w.hq);
  const v = w.voidAt(w.cf, 'rA');
  check('C13-1', '沒有 MirrorPushConfig（其他店、mini 核定引擎）：回應沒有 mirror、總部不動、沒有 log 分頁', { m: v.mirror, hq: JSON.stringify(w.snap(w.hq)) === JSON.stringify(hq0), log: w.sheet(w.cf, 'mirror_push_log') }, { m: undefined, hq: true, log: null });
  const w2 = W.buildWorld({ targets: [{ label: '總部', ss_id: 'PASTE_總部打卡試算表ID', codes: ['CF'], emp_prefix: 'HQ-' }] });
  const v2 = w2.voidAt(w2.cf, 'rA');
  check('C13-2', '設定還是佔位：作廢照樣成功、摘要 failed／bad_config、log 一列', { ok: v2.ok, m: v2.mirror, log: rowsOf(w2.sheet(w2.cf, 'mirror_push_log')).map((r) => r.result) }, { ok: true, m: { result: 'failed', error: 'bad_config' }, log: ['bad_config'] });
  const w3 = W.buildWorld({ targets: [{ label: '總部', ss_id: 'HQ_SS', codes: [], emp_prefix: 'HQ-' }] });
  check('C13-3', 'codes 空：bad_config', w3.voidAt(w3.cf, 'rA').mirror.error, 'bad_config');
  const w4 = W.buildWorld({ targets: [{ label: '總部', ss_id: 'HQ_SS', codes: ['CF'], emp_prefix: ' ' }] });
  check('C13-4', 'emp_prefix 空白：bad_config（不會把每個人都當被抄的人）', w4.voidAt(w4.cf, 'rA').mirror.error, 'bad_config');
}
// C14 開關
{
  const run = (val) => { const w = W.buildWorld({ cfProps: val === undefined ? {} : { REVOKE_MIRROR_SYNC: val } }); const v = w.voidAt(w.cf, 'rA'); return v.mirror ? v.mirror.result : 'off'; };
  check('C14-1', '開關：沒設／空白／on／亂填（of、0、false、no）＝開；off、 OFF 、Off＝關', [undefined, '', 'on', 'of', '0', 'false', 'no', 'off', ' OFF ', 'Off'].map(run),
    ['done', 'done', 'done', 'done', 'done', 'done', 'done', 'off', 'off', 'off']);
}
// C15 抄入方自己有一列內容完全相同（mirror_src 空白）
{
  const w = W.buildWorld({ hqLv: W.HQ_LV.concat([[D, '測試甲', '特休假', 8]]) });
  w.voidAt(w.cf, 'rA');
  check('C15-1', '總部自己的同內容列（沒有 mirror_src）不動，只拿掉鏡像那列', rowsOf(w.sheet(w.hq, 'leave')).filter((r) => r['日期'] === D && r['姓名'] === '測試甲').map(lvKey), [D + '|測試甲|特休假|8|']);
}

/* ═════ D：不變式 ═════ */
console.log('\n══ D 不變式：清理完成後沒有這張單的鏡像；其他列一列都沒被刪或被改；重抄結果相同 ══');
[
  ['D1', '一般', {}],
  ['D2', '同日兩張、只作廢一張', { cfLv: [[D, '測試甲', '特休假', 4], [D, '測試甲', '病假', 4], [DA, '測試甲', '特休假', 8]] }],
  ['D3', '代號別名', { sources: [{ code: 'CF', ss_id: 'CF_SS', emp_prefix: 'HQ-' }, { code: 'CK', ss_id: 'CF_SS', emp_prefix: 'HQ-' }], targets: [{ label: '總部', ss_id: 'HQ_SS', codes: ['CF', 'CK'], emp_prefix: 'HQ-' }] }],
  ['D4', '總部自己有同內容列＋同名別人', { hqLv: W.HQ_LV.concat([[D, '測試甲', '特休假', 8], [D, '測試乙', '特休假', 8]]) }],
  ['D5', '核定重送過（同一天兩版核定）', { cfAp: W.CF_AP.concat([W.AP(D, 'HQ-01', '測試甲', '', 0, '全天請假（重送）', '2026-12-02T15:00:00+08:00')]) }],
].forEach(([tag, desc, o]) => {
  console.log('— ' + tag + ' ' + desc);
  const w = W.buildWorld(o);
  const codes = (o.targets && o.targets[0].codes) || ['CF'];
  const before = w.snap(w.hq);
  const v = w.voidAt(w.cf, 'rA');
  const mvA = movedFrom(w, 'approved_revoked', 10), mvL = movedFrom(w, 'leave_revoked', 4);
  const hits = { approved: oracleHits(before.approved, mvA, codes), leave: oracleHits(before.leave, mvL, codes) };
  check(tag + '-0', '作廢成功、同步 done', [v.ok, v.mirror.result], [true, 'done']);
  check(tag + '-1', '清理後總部沒有任何一列是這次搬走的列的鏡像（獨立判斷，不用 Mirror.gs）', [oracleHits(w.sheet(w.hq, 'approved'), mvA, codes), oracleHits(w.sheet(w.hq, 'leave'), mvL, codes)], [[], []]);
  invariant(tag, before, w.snap(w.hq), hits);
  // 收斂：再跑一次重抄 vs 開關關（沒同步）直接重抄
  w.mirror();
  const w0 = W.buildWorld(Object.assign({}, o, { cfProps: { REVOKE_MIRROR_SYNC: 'off' } }));
  w0.voidAt(w0.cf, 'rA'); w0.mirror();
  check(tag + '-9', '再跑一次重抄後，總部整份＝「沒有同步、等重抄」的結果（同步只是提前）', w.snap(w.hq), w0.snap(w0.hq));
});

/* ═════ E：開關關＝改版前逐位元組相同 ═════ */
console.log('\n══ E 開關 off ＝改版前（git show 基準）逐位元組相同 ══');
const BASE = process.env.REVOKE_MIRROR_BASE || 'afb860c';
let base = null;
try {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'revoke-mirror-base-'));
  fs.cpSync(path.join(ROOT, 'apps-script'), path.join(base, 'apps-script'), { recursive: true });
  ['Requests.gs', 'Mirror.gs'].forEach((f) => fs.writeFileSync(path.join(base, 'apps-script', f), execFileSync('git', ['-C', ROOT, 'show', BASE + ':apps-script/' + f])));
} catch (e) { console.log('• 跳過 E、F：拿不到改版前的版本 ' + BASE + '（' + String(e.message).split('\n')[0] + '）'); base = null; }
if (base) {
  const run = (root, rms) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'revoke-mirror-corpus.js')],
    { env: Object.assign({}, process.env, { GS_ROOT: root, RMS: rms }), encoding: 'utf8', maxBuffer: 64 << 20 }));
  const a = run(base, ''), off = run(ROOT, 'off'), on = run(ROOT, '');
  Object.keys(a).forEach((k) => {
    check('E-off-' + k, k + '：開關 off 的回應＋兩家店整份試算表＝改版前', { res: off[k].res, cf: off[k].cf, hq: off[k].hq }, { res: a[k].res, cf: a[k].cf, hq: a[k].hq });
    check('E-off-cnt-' + k, k + '：開關 off 的試算表讀寫次數＝改版前', off[k].cnt, a[k].cnt);
  });
  ['S2_cf_void_own', 'S4_errors', 'S5_plain_store'].forEach((k) => {
    check('E-on-' + k, k + '：開關開著、但不牽涉鏡像（不是被抄的人／錯誤路徑／一般店）＝改版前', { res: on[k].res, cf: on[k].cf, hq: on[k].hq, cnt: on[k].cnt }, { res: a[k].res, cf: a[k].cf, hq: a[k].hq, cnt: a[k].cnt });
  });
  check('E-on-S3', 'S3 在總部作廢：開關開著只差「央廚抄來的特休鏡像不搬」（leave 少搬 1 列）', { before: a.S3_hq_void.res.revoked, after: on.S3_hq_void.res.revoked }, { before: { approved: 1, leave: 2 }, after: { approved: 1, leave: 1 } });

  /* ═════ F：讀寫次數對照 ═════ */
  console.log('\n══ F 作廢的試算表讀寫次數（改版前 → 改版後）══');
  const diff = (x, y) => { const o = {}; Array.from(new Set(Object.keys(x).concat(Object.keys(y)))).sort().forEach((k) => { if ((x[k] || 0) !== (y[k] || 0)) o[k] = (x[k] || 0) + '→' + (y[k] || 0); }); return o; };
  show('F1', '作廢被抄的人（HQ-01）：改版前讀寫次數', a.S1_cf_void_mirrored.cnt);
  show('F2', '作廢被抄的人（HQ-01）：改版後多出來的', diff(a.S1_cf_void_mirrored.cnt, on.S1_cf_void_mirrored.cnt));
  check('F3', '作廢被抄的人：多出來的只有「開總部 1 次、讀總部 2 張表、逐列確認 2 次、刪 2 列、寫 log 3 次（建分頁 1、表頭 1、內容 1）」',
    diff(a.S1_cf_void_mirrored.cnt, on.S1_cf_void_mirrored.cnt),
    { 'CF.insertSheet': '2→3', 'CF.openById(HQ_SS)': '0→1', 'CF.range.setValues': '0→2', 'HQ.deleteRow': '0→2', 'HQ.getDataRange': '0→2', 'HQ.range.getValues': '0→2' });
  check('F4', '作廢其他同仁（CF01）：讀寫次數完全不變', diff(a.S2_cf_void_own.cnt, on.S2_cf_void_own.cnt), {});
  fs.rmSync(base, { recursive: true, force: true });
}
done();
