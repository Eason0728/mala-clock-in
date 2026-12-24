// 考勤 B2 補洞（2026-12-25，疊在 clk2 / #376 上；12/25 01:05 外部審查找到兩個「很少見」的擋項）
//
// B2-A：被擋下的重複上班卡（status＝rejected_duplicate）距前一張有效上班卡 ≥ 60 分鐘時，pairShifts 會把它當新一段的起點（既有行為、別的功能在用），
//       新版 reqPeerDayHasWork_ 因此把它算成「這天在別家有上班」；舊版只認 status＝ok。→ 新版算有上班但舊版不算（反向放行）。
//       修法：舊版的判斷留作必要條件（舊版也成立才算）。
// B2-B：打卡時間若是 UTC 文字（…Z），新版直接截前十字判日期（12/01T18:30Z 判成 12/01，其實是台北 12/02 02:30）。
//       修法：傳進 dayPunchSegments 前，文字時間一律先解析成時間點、再轉成台北時間文字。
//
// 跑法：node tests/clk2-b2-peer-work.test.js
//   CLK2B2_SEEDS=101,202,303  CLK2B2_N=2000  性質測試的種子與每個種子幾組
// 性質測試的「舊版判斷」在這裡照 e98729f 的 Requests.gs（reqPeerOne_ 的 events.some）自己重寫，不 import 被測的函式當答案。
// 人名、工號全是代號。
'use strict';
const SB = require('./helpers/gs-sandbox');
const { make, T, check, show, done } = SB;

const ME = { emp_id: 'E01', name: '甲', key: 'K1', device_id: 'D1', active: 'TRUE' };
const NOW = T('2026-12-10T10:00:00');
const tpeText = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 19) + '+08:00';   // 台北 ISO 文字（測試自己算）

// ── 一、反例：別家店 PEERA 的 E01，用 reqPeerDay_ 整條跑（含 pairShifts／dayPunchSegments／真的讀試算表格式）──
// rows：[ts（原樣放進格子：文字或 'DATE:ms' 代表 Date 物件）, type, status]
function peerDay(date, rows) {
  const m = make({ now: NOW, props: { REQ_STRICT_FROM: '2026-11-01', REQ_FT8_FROM: '2026-11-01' },
    self: { roster: [ME], events: [] }, peers: { PEERA: { roster: [ME], events: rows.map((r) => ['2000-01-01T00:00:00', 'E01', r[1], r[2]]) } } });
  const vals = m.peers.PEERA.sh.events.values;   // 第 0 列是表頭；直接蓋掉 ts 格（沙盒的簡寫會硬補 +08:00，放不進 Z 文字）
  rows.forEach((r, i) => { vals[i + 1][0] = typeof r[0] === 'string' && r[0].startsWith('DATE:') ? new m.sb.Date(Number(r[0].slice(5))) : r[0]; });
  const r = m.sb.reqPeerDay_('甲', date, true);
  return { worked: r.worked, pending: r.pending, failed: r.failed };
}
const NOT = { worked: false, pending: false, failed: false };
const PEND = { worked: true, pending: true, failed: false };

// B2-A（審查報告重現輸入）：10/31 22:00 上班 ok、11/01 01:00 上班 rejected_duplicate，查 11/01
check('B2-A 反例', '別家 10/31 22:00 上班(ok)＋11/01 01:00 上班(rejected_duplicate)，查 11/01：沒有上班（舊版不算）',
  peerDay('2026-11-01', [['2026-10-31T22:00:00+08:00', 'in', 'ok'], ['2026-11-01T01:00:00+08:00', 'in', 'rejected_duplicate']]), NOT);
check('B2-A 反例2', '同上但被擋的卡在 11/01 09:00（距前一張 11 小時）：也不算', 
  peerDay('2026-11-01', [['2026-10-31T22:00:00+08:00', 'in', 'ok'], ['2026-11-01T09:00:00+08:00', 'in', 'rejected_duplicate']]), NOT);
check('B2-A 對照', '對照：11/01 01:00 這張是成功的上班卡：照舊算（先放行）',
  peerDay('2026-11-01', [['2026-10-31T22:00:00+08:00', 'in', 'ok'], ['2026-11-01T01:00:00+08:00', 'in', 'ok']]), PEND);
check('B2-A 對照2', '對照：只有被擋的卡、前面沒有成功的上班卡：不算（pairShifts 本來就忽略）',
  peerDay('2026-11-01', [['2026-11-01T01:00:00+08:00', 'in', 'rejected_duplicate']]), NOT);

// B2-B（審查報告重現輸入）：UTC 文字 2026-12-01T18:30:00Z ＝ 台北 12/02 02:30，只有一張成功上班卡
const UTC = '2026-12-01T18:30:00Z', UTCMS = Date.parse(UTC);
check('B2-B 反例', 'UTC 文字 12/01 18:30Z（台北 12/02 02:30）的上班卡，查 12/01：不算（舊版、日期物件、+08:00 文字都不算）',
  peerDay('2026-12-01', [[UTC, 'in', 'ok']]), NOT);
check('B2-B 查真正那天', '同一張卡查 12/02：算（先放行）', peerDay('2026-12-02', [[UTC, 'in', 'ok']]), PEND);
check('B2-B 不變 +08:00', '+08:00 文字 2026-12-02T02:30:00+08:00，查 12/01：不算；查 12/02：算',
  [peerDay('2026-12-01', [['2026-12-02T02:30:00+08:00', 'in', 'ok']]), peerDay('2026-12-02', [['2026-12-02T02:30:00+08:00', 'in', 'ok']])], [NOT, PEND]);
check('B2-B 不變 Date', '日期物件（同一瞬間），查 12/01：不算；查 12/02：算',
  [peerDay('2026-12-01', [['DATE:' + UTCMS, 'in', 'ok']]), peerDay('2026-12-02', [['DATE:' + UTCMS, 'in', 'ok']])], [NOT, PEND]);
check('B2-B 帶毫秒 Z', '帶毫秒的 Z 文字 2026-12-01T18:30:00.000Z，查 12/01：不算；查 12/02：算',
  [peerDay('2026-12-01', [['2026-12-01T18:30:00.000Z', 'in', 'ok']]), peerDay('2026-12-02', [['2026-12-01T18:30:00.000Z', 'in', 'ok']])], [NOT, PEND]);
check('B2-B 跨夜配對', 'Z 文字的跨夜班：12/01 14:00Z（台北 22:00）上班、12/01 22:30Z（台北 12/02 06:30）下班，查 12/02：不算（跨夜班的下班卡）；查 12/01：算',
  [peerDay('2026-12-02', [['2026-12-01T14:00:00Z', 'in', 'ok'], ['2026-12-01T22:30:00Z', 'out', 'ok']]), peerDay('2026-12-01', [['2026-12-01T14:00:00Z', 'in', 'ok'], ['2026-12-01T22:30:00Z', 'out', 'ok']])], [NOT, PEND]);

// ── 二、隨機性質：新版算有上班 ⇒ 舊版也算（B2-A 防線）；且新版的結果不因為時間的寫法（Date／+08:00／Z）而不同（B2-B 防線）──
const D = '2026-12-01', DM = '2026-11-30';
const dayStart = Date.parse(D + 'T00:00:00+08:00'), dayEnd = dayStart + 86400000;
// 舊版判斷（照 e98729f Requests.gs reqPeerOne_ 的 events.some 重寫；ts 先轉成時間點，不看字串）
const oldWorked = (ids, events) => events.some((e) => {
  const t = e.ts instanceof Date ? e.ts.getTime() : Date.parse(String(e.ts));
  return ids.indexOf(String(e.emp_id)) >= 0 && !String(e.mirror_src || '').trim() && e.status === 'ok' && t < dayEnd && (String(e.type) === 'in' ? t >= dayStart : t >= dayStart + 6 * 3600000);
});
const seeds = String(process.env.CLK2B2_SEEDS || '101,202,303').split(',').map(Number);
const N = Number(process.env.CLK2B2_N) || 2000;
const rng = (s) => () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];
const m0 = make({ now: NOW, self: { roster: [ME], events: [] } });
const fn = m0.sb.reqPeerDayHasWork_;
const dsDate = (ms) => new m0.sb.Date(ms);
let total = 0, newTrue = 0, oldTrue = 0, bad = 0, rep = 0, hasRejDup = 0, hasZ = 0, newFalseOldTrue = 0; const badEx = [], repEx = [];
seeds.forEach((seed) => {
  const r = rng(seed);
  for (let w = 0; w < N; w++) {
    const n = Math.floor(r() * 7);
    const base = [];
    for (let i = 0; i < n; i++) {
      // 前一天 00:00 到隔天 24:00（台北）之間的任一分鐘（偏愛整點與跨午夜附近）
      const mins = pick(r, [Math.floor(r() * 4320), Math.floor(r() * 4320), (1 + Math.floor(r() * 3)) * 1440 + pick(r, [-1, 0, 1, 359, 360, 361]), 1440 + Math.floor(r() * 12) * 60 + pick(r, [0, 30])]);
      const ms = Date.parse(DM + 'T00:00:00+08:00') + mins * 60000 + pick(r, [0, 0, 0, 30000]);
      base.push({ ms, emp_id: pick(r, ['E01', 'E01', 'E01', 'E02']), type: pick(r, ['in', 'in', 'out']),
        status: pick(r, ['ok', 'ok', 'ok', 'rejected_duplicate', 'rejected_duplicate', 'rejected_geo']), mirror_src: r() < 0.05 ? 'X' : '' });
    }
    const mkEvs = (formOf) => base.map((b, i) => ({ ts: formOf(b, i), emp_id: b.emp_id, type: b.type, status: b.status, mirror_src: b.mirror_src }));
    // 混用寫法：每張卡各自隨機 Date／+08:00 文字／Z 文字（帶或不帶毫秒）
    const forms = base.map(() => pick(r, ['date', 'tpe', 'z', 'zms']));
    const mixed = mkEvs((b, i) => forms[i] === 'date' ? dsDate(b.ms) : forms[i] === 'tpe' ? tpeText(b.ms) : forms[i] === 'z' ? new Date(b.ms).toISOString().replace('.000Z', 'Z') : new Date(b.ms).toISOString());
    const allTpe = mkEvs((b) => tpeText(b.ms)), allDate = mkEvs((b) => dsDate(b.ms));
    const ids = ['E01'];
    const nw = !!fn(ids, D, mixed, dayStart, dayEnd), ol = oldWorked(ids, mixed);
    total++; if (nw) newTrue++; if (ol) oldTrue++; if (!nw && ol) newFalseOldTrue++;
    if (base.some((b) => b.status === 'rejected_duplicate')) hasRejDup++;
    if (forms.some((f) => f[0] === 'z')) hasZ++;
    if (nw && !ol) { bad++; if (badEx.length < 3) badEx.push({ seed, w, cards: mixed.map((e, i) => (forms[i] === 'date' ? 'DATE ' : '') + (e.ts instanceof Date ? tpeText(e.ts.getTime()) : e.ts) + ' ' + e.type + ' ' + e.status) }); }
    // 寫法不同、同一瞬間：三種寫法結果要一樣
    const a = !!fn(ids, D, allTpe, dayStart, dayEnd), b = !!fn(ids, D, allDate, dayStart, dayEnd);
    if (a !== nw || b !== nw) { rep++; if (repEx.length < 3) repEx.push({ seed, w, mixed: nw, tpe: a, date: b, forms }); }
  }
});
show('P-1 統計', '隨機卡序列：共 N 組、新版算有上班 A、舊版算有上班 B、（新版有且舊版沒有）C、（舊版有新版沒有＝已接受的跨夜班）D；含被擋重複卡的組數、含 Z 文字的組數',
  { seeds, perSeed: N, total, newTrue, oldTrue, newTrueOldFalse: bad, newFalseOldTrue, withRejectedDup: hasRejDup, withZText: hasZ });
check('P-1 包含關係', '新版算有上班 ⇒ 舊版也算有上班（新版有、舊版沒有的組數＝0）', { bad, ex: badEx }, { bad: 0, ex: [] });
check('P-2 寫法不影響', '同一組卡，混用 Date／+08:00／Z 文字、全用 +08:00、全用 Date：新版結果逐組相同', { diff: rep, ex: repEx }, { diff: 0, ex: [] });
check('P-3 有測到', '隨機資料真的有涵蓋：含被擋重複卡、含 Z 文字、新舊都有算上班的組、有舊版算有而新版不算的組（對照組）', [hasRejDup > 100, hasZ > 100, newTrue > 100, newFalseOldTrue > 0], [true, true, true, true]);
done();
