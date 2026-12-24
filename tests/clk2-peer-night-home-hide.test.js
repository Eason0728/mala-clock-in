// 考勤 B2、B3（2026-12-24，修正包 clk2；12/23 全系統驗證外部審查考勤包找到、主管同意照推薦修）
//
// B2：前一天跨夜班的下班卡（這天 06:00 以後才打、跟前一天的上班卡配成一段）被 reqPeerOne_ 當成「這天在別家有打卡、還沒核定」，
//     這天的滿 8 小時（ft8）與支援店加班單（ot_hours）檢查就先放行。改成照 dayPunchSegments 的配對與日期歸屬；
//     這天在別家真的有新的上班卡照舊算（照舊先放行），隔天凌晨的孤單下班卡照舊不算。
// B3：不算本店支援的人（REQ_HOME_EMPS）兼值班主管（REQ_UPPER_EMPS／本店主管列），本店主管在「待核清單」mgr_req_pending、
//     「當日申請」mgr_req_day 看得到他的單與打卡。改成直接看 home 名單（同 mgr_req_month）；名單讀不到＝全部當 home（不露）。
//
// 跑法：node tests/clk2-peer-night-home-hide.test.js
//   CLK2_SRC=base  拿修正前寫法（helpers/strip-clk2.js 把本分支 Requests.gs 的 B2、B3 改動換回去；其他檔照本分支）跑同一組斷言＝修正前重現（應該紅）
//   CLK2_SEEDS=11,22,33  CLK2_N=300  新舊隨機對照的種子與每個種子幾個世界
// 人名、工號全是代號（甲乙丙、E01…）。
'use strict';
const fs = require('fs'), path = require('path');
const SB = require('./helpers/gs-sandbox');
const { make, T, check, show, done } = SB;
const stripClk2 = require('./helpers/strip-clk2');
const USE_BASE = process.env.CLK2_SRC === 'base';

// ── 修正前版本的沙盒：只把 Requests.gs 換成 strip-clk2 換回的寫法（只在記憶體，不寫檔）；別的檔照本分支，之後別的 PR 合進來也只比這兩處 ──
let baseReq = null;
function makeBase(opts) {
  const real = fs.readFileSync;
  fs.readFileSync = function (p, enc) {
    const rel = path.relative(SB.ROOT, String(p));
    if (rel === 'apps-script/Requests.gs') { if (baseReq === null) baseReq = stripClk2(real.call(fs, p, 'utf8')); return baseReq; }
    return real.apply(fs, arguments);
  };
  try { return make(opts); } finally { fs.readFileSync = real; }
}
const mk = (o) => (USE_BASE ? makeBase(o) : make(o));
console.log('受測版本：' + (USE_BASE ? '修正前寫法（strip-clk2）' : '本分支工作樹'));

const D = '2026-11-20', D1 = '2026-11-21', Dm = '2026-11-19';
const ME = { emp_id: 'E01', name: '甲', key: 'K1', device_id: 'D1', active: 'TRUE' };
const ev = (ts, type, st) => [ts + ':00', 'E01', type, st];

// ── B2-1：reqPeerDay_ 直接看（A 店＝別家 PEERA；本店 SELF 只是登入的地方） ──
function peerDay(aEvents, o) {
  const m = mk({ now: T('2026-11-22T10:00:00'), props: { REQ_STRICT_FROM: '2026-11-01', REQ_FT8_FROM: '2026-11-01' },
    self: { roster: [ME], events: [] }, peers: { PEERA: { roster: [ME], events: aEvents, approved: (o && o.approved) || [] } } });
  const r = m.sb.reqPeerDay_('甲', D, true);
  return { worked: r.worked, pending: r.pending, names: r.names.join(','), failed: r.failed };
}
const NOT = { worked: false, pending: false, names: '', failed: false };
const PEND = { worked: true, pending: true, names: 'p0', failed: false };
for (const hm of ['06:00', '06:01', '06:15', '08:59', '12:00']) {
  check('B2-1 ' + hm, '前一天 22:00 上班、這天 ' + hm + ' 下班（跨夜班）：不算這天在別家有上班', peerDay([ev(Dm + 'T22:00', 'in'), ev(D + 'T' + hm, 'out')]), NOT);
}
check('B2-1 05:59', '對照：前一天 22:00 上班、這天 05:59 下班：本來就不算', peerDay([ev(Dm + 'T22:00', 'in'), ev(D + 'T05:59', 'out')]), NOT);
check('B2-1 16h', '前一天 16:00 上班沒打下班、這天 07:30 下班（15.5 小時內，跟考勤頁一樣配成前一天的一段）：不算', peerDay([ev(Dm + 'T16:00', 'in'), ev(D + 'T07:30', 'out')]), NOT);
check('B2-2 真上班', '前一天跨夜 06:30 下班，這天 14:00 又在別家上班：照舊算（先放行）', peerDay([ev(Dm + 'T22:00', 'in'), ev(D + 'T06:30', 'out'), ev(D + 'T14:00', 'in'), ev(D + 'T18:00', 'out')]), PEND);
check('B2-2 只有上班卡', '這天 14:00 上班卡、沒下班卡：照舊算', peerDay([ev(D + 'T14:00', 'in')]), PEND);
check('B2-2 前夜跨夜＋這天只有上班卡', '前一天跨夜 06:30 下班、這天 23:00 上班卡：照舊算', peerDay([ev(Dm + 'T22:00', 'in'), ev(D + 'T06:30', 'out'), ev(D + 'T23:00', 'in')]), PEND);
check('B2-2 忘打上班卡', '這天只有 10:00 下班卡（前一天沒上班卡）：照舊算（忘了打上班卡）', peerDay([ev(D + 'T10:00', 'out')]), PEND);
check('B2-2 超過 16 小時', '前一天 10:00 上班沒打下班、這天 08:00 下班（22 小時配不成一段＝孤單下班卡）：照舊算', peerDay([ev(Dm + 'T10:00', 'in'), ev(D + 'T08:00', 'out')]), PEND);
check('B2-2 這天晚班跨夜', '這天 22:00 上班、隔天 03:00 下班：照舊算', peerDay([ev(D + 'T22:00', 'in'), ev(D1 + 'T03:00', 'out')]), PEND);
check('B2-2 隔天凌晨孤單下班卡', '這天沒上班卡、隔天 05:00 孤單下班卡（考勤頁歸這天）：照舊不算（不放寬）', peerDay([ev(D1 + 'T05:00', 'out')]), NOT);
check('B2-2 前一天的卡被擋', '前一天 22:00 上班卡是失敗的（不算數）、這天 06:30 下班：孤單下班卡、照舊算', peerDay([ev(Dm + 'T22:00', 'in', 'rejected_geo'), ev(D + 'T06:30', 'out')]), PEND);
check('B2-2 已核定', '前一天跨夜、這天別家已核定 4 小時：照舊用核定時數', (function () {
  const m = mk({ now: T('2026-11-22T10:00:00'), props: { REQ_FT8_FROM: '2026-11-01' }, self: { roster: [ME], events: [] },
    peers: { PEERA: { roster: [ME], events: [ev(Dm + 'T22:00', 'in'), ev(D + 'T06:30', 'out'), ev(D + 'T14:00', 'in'), ev(D + 'T18:00', 'out')],
      approved: [[D, 'E01', '甲', '14:00-18:00', 4, '正常', '值班主管', D + 'T19:00:00+08:00', '', '']] } } });
  const r = m.sb.reqPeerDay_('甲', D, true); return { worked: r.worked, pending: r.pending, work: r.work };
})(), { worked: true, pending: false, work: 4 });
// 決定（替主管）：孤單下班卡剛好 06:00:xx，考勤頁（loneOutDate_ 看到分）歸前一天；這裡跟著歸前一天＝不算這天（原本算＝先放行）
check('B2-3 孤單 06:00:30', '這天只有 06:00:30 孤單下班卡：跟考勤頁一樣歸前一天、不算這天（從嚴）', peerDay([[D + 'T06:00:30', 'E01', 'out']]), NOT);

// ── B2-4：別家自己算好給 Mac mini 的摘要（peer_day_digest → reqPeerDigest_）同一套 ──
function digest(evs) {
  const m = mk({ now: T('2026-11-22T10:00:00'), self: { roster: [ME], events: evs } });
  const r = m.sb.handlePeerDayDigest_({ mgr_key: 'MK', date: D });
  return r.people['甲'] ? { w: r.people['甲'].w, r: r.people['甲'].r } : null;
}
for (const hm of ['06:00', '06:01', '08:59', '12:00']) check('B2-4 摘要 ' + hm, '摘要：前一天跨夜、這天 ' + hm + ' 下班：這天沒有這個人', digest([ev(Dm + 'T22:00', 'in'), ev(D + 'T' + hm, 'out')]), null);
check('B2-4 摘要 真上班', '摘要：這天 14:00 上班：w=true', digest([ev(Dm + 'T22:00', 'in'), ev(D + 'T06:30', 'out'), ev(D + 'T14:00', 'in')]), { w: true, r: 0 });

// ── B2-5：整條核定（同驗收員 b2.js）：B 店（本店、支援帳號）夜班 18–03 9 小時沒加班單、14–18 4 小時沒假單 ──
function approve(aEvents, bEvents, periods, extra) {
  const m = mk({ now: T('2026-11-22T10:00:00'), props: { REQ_STRICT_FROM: '2026-11-01', REQ_FT8_FROM: '2026-11-01' },
    self: { roster: [ME], events: bEvents }, peers: { PEERA: { roster: [ME], events: aEvents } } });
  const r = m.sb.handleMgrApprove(Object.assign({ mgr_key: 'AK', acting_name: '主管乙（DZY002）', sched_day: 'W', sched_ft: true, sched_support: true, sched_home: 'p0',
    sched_spans: periods, date: D, emp_id: 'E01', periods, dry_run: true }, extra || {}));
  return { ok: !!r.ok, rules: (r.probs || []).map((p) => p.rule).join(',') };
}
const nightB = [ev(D + 'T18:00', 'in'), ev(D1 + 'T03:00', 'out')], P9 = [{ start: '18:00', end: '03:00' }];
const dayB = [ev(D + 'T14:00', 'in'), ev(D + 'T18:00', 'out')], P4 = [{ start: '14:00', end: '18:00' }];
for (const hm of ['06:00', '06:01', '08:59', '12:00']) {
  const a = [ev(Dm + 'T22:00', 'in'), ev(D + 'T' + hm, 'out')];
  check('B2-5 9h ' + hm, 'A 店前夜跨夜 ' + hm + ' 下班，B 店 9 小時沒加班單：要擋 ot_hours', approve(a, nightB, P9), { ok: false, rules: 'ot_hours' });
  check('B2-5 4h 支援 ' + hm, 'A 店前夜跨夜 ' + hm + ' 下班，B 店（支援）4 小時：要擋 ft8', approve(a, dayB, P4), { ok: false, rules: 'ft8' });
  check('B2-5 4h 原單位 ' + hm, '同上、B 店是原單位身分：要擋 ft8', approve(a, dayB, P4, { sched_support: false }), { ok: false, rules: 'ft8' });
}
check('B2-5 真跨店', 'A 店這天 08:00–12:00 真的有上班還沒核定、B 店 4 小時：照舊先放行', approve([ev(D + 'T08:00', 'in'), ev(D + 'T12:00', 'out')], dayB, P4), { ok: true, rules: '' });
check('B2-5 真跨店＋前夜', 'A 店前夜跨夜 06:30 下班＋這天 09:00 又上班、B 店 4 小時：照舊先放行', approve([ev(Dm + 'T22:00', 'in'), ev(D + 'T06:30', 'out'), ev(D + 'T09:00', 'in'), ev(D + 'T12:00', 'out')], dayB, P4), { ok: true, rules: '' });

// ── B2-6：舊的 reqPeerWorked_(name, date)（加班單作廢 ot_void 用、讀 Rest.gs）不能被蓋掉：同名會讓 ot_void 那條丟錯 ──
const addReq = (m, row) => { const sh = m.sb.reqSheet_(m.self, true); sh.appendRow(m.sb.reqHeads_(sh).map((h) => (row[h] === undefined ? '' : row[h]))); };
{
  const m = mk({ now: T('2026-11-22T10:00:00'), self: { roster: [ME], events: [] } });
  check('B2-6 舊函式還在', 'reqPeerWorked_ 仍是原本兩個參數那支（沒被新函式蓋掉）', [typeof m.sb.reqPeerWorked_, m.sb.reqPeerWorked_.length, typeof m.sb.reqPeerDayHasWork_ === 'function' || USE_BASE], ['function', 2, true]);
  const otVoid = (fn, aEvents) => {
    const w = fn({ now: T('2026-11-22T10:00:00'), props: { REQ_STRICT_FROM: '2026-11-01', REQ_FT8_FROM: '2026-11-01' },
      self: { roster: [ME], events: dayB0 }, peers: { PEERA: { roster: [ME], events: aEvents } } });
    addReq(w, { id: 'R9', created_at: D + 'T08:00:00+08:00', emp_id: 'E01', name: '甲', date: D, status: 'approved', kind: 'ot', start: '18:00', end: '19:00', hours: 1 });
    const r = w.sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '主管乙（DZY002）', sched_day: 'W', date: D, emp_id: 'E01', periods: [{ start: '14:00', end: '18:00' }], dry_run: true });
    return { ok: !!r.ok, error: r.error || '', rules: (r.probs || []).map((x) => x.rule).join(',') };
  };
  const dayB0 = [ev(D + 'T14:00', 'in'), ev(D + 'T18:00', 'out')];
  check('B2-6 ot_void 別家沒卡', '4 小時＋已核准 1 小時加班單、別家沒卡：照舊要作廢加班單（ot_void），不丟錯', otVoid(mk, []), { ok: false, error: 'need_request', rules: 'ot_void,ot_punch' });
  check('B2-6 ot_void 新舊相同', '同上、別家這天有上班卡：新舊結果逐字相同', JSON.stringify(otVoid(make, [ev(D + 'T08:00', 'in'), ev(D + 'T12:00', 'out')])), JSON.stringify(otVoid(makeBase, [ev(D + 'T08:00', 'in'), ev(D + 'T12:00', 'out')])));
}

// ── B3：待核清單、當日申請隱藏 home 名單的人 ──
const E02 = { emp_id: 'E02', name: '乙', key: 'K2', device_id: 'D2', active: 'TRUE' };
function b3env(props, status, managers) {
  const m = mk({ now: T('2026-11-21T10:00:00'), props: Object.assign({ REQ_STRICT_FROM: '2026-11-01' }, props),
    self: { roster: [ME, E02], events: [[D + 'T09:00:00', 'E01', 'in'], [D + 'T13:00:00', 'E01', 'out'], [D + 'T09:00:00', 'E02', 'in'], [D + 'T13:00:00', 'E02', 'out']],
      managers: managers || [['值班主管', 'MK', 'true', '', ''], ['營運系統代管', 'AK', 'true', 'true', '']] } });
  const sh = m.sb.reqSheet_(m.self, true);
  [['R0', 'E01', '甲'], ['R1', 'E02', '乙']].forEach(([id, e, n]) => {
    const row = { id, created_at: D + 'T08:00:00+08:00', emp_id: e, name: n, date: D, status, kind: 'leave', leave_type: '事假', start: '09:00', end: '13:00', hours: 4 };
    sh.appendRow(m.sb.reqHeads_(sh).map((h) => (row[h] === undefined ? '' : row[h])));
  });
  return m;
}
function views(props, managers, key) {
  const auth = key === 'AK' ? { mgr_key: 'AK', acting_name: '主管乙（DZY002）' } : { mgr_key: key || 'MK' };
  const p = b3env(props, 'pending', managers).sb.handleMgrReqPending_(auth);
  const a = b3env(props, 'approved', managers).sb;
  const d = a.handleMgrReqDay_(Object.assign({ date: D }, auth));
  return { pending: (p.items || []).map((x) => x.emp_id + (x.upper_kind ? ':' + x.upper_kind : '') + (x.punches ? '/' + x.punches.length : '')).join(','),
    day: Object.keys(d.by_emp || {}).join(',') };
}
const UP = { REQ_UPPER_ON: '1' };
check('B3-1 home＋別店主管', 'HOME=[E01]、REQ_UPPER_EMPS=[E01]：本店主管兩個入口都看不到 E01', views(Object.assign({ REQ_HOME_EMPS: '["E01"]', REQ_UPPER_EMPS: '["E01"]' }, UP)), { pending: 'E02/2', day: 'E02' });
check('B3-1 home＋本店主管列', 'HOME=[E01]、E01 是本店值班主管列（managers emp_id）：看不到 E01', views(Object.assign({ REQ_HOME_EMPS: '["E01"]' }, UP),
  [['值班主管', 'MK', 'true', '', ''], ['甲主管', 'MK1', 'true', '', 'E01'], ['營運系統代管', 'AK', 'true', 'true', '']]), { pending: 'E02/2', day: 'E02' });
check('B3-1 home＋部門', 'HOME=[E01]、REQ_DEPT_EMPS=[E01]：看不到 E01（原本就看不到）', views(Object.assign({ REQ_HOME_EMPS: '["E01"]', REQ_DEPT_EMPS: '["E01"]' }, UP)), { pending: 'E02/2', day: 'E02' });
check('B3-1 總開關關', 'UPPER_ON=0：看不到 E01（原本就看不到）', views({ REQ_UPPER_ON: '0', REQ_HOME_EMPS: '["E01"]', REQ_UPPER_EMPS: '["E01"]' }), { pending: 'E02/2', day: 'E02' });
check('B3-2 管理系統代核', '帶 acting_name 的營運系統鑰匙：照常看得到 E01（主店／所屬部門的人照常審）', views(Object.assign({ REQ_HOME_EMPS: '["E01"]', REQ_UPPER_EMPS: '["E01"]' }, UP), null, 'AK'), { pending: 'E01:mgr/2,E02/2', day: 'E01,E02' });
check('B3-2 他主店', '他主店（沒把他列 home、他是別店主管）：本店主管照常看得到、標 mgr', views(Object.assign({ REQ_UPPER_EMPS: '["E01"]' }, UP)), { pending: 'E01:mgr/2,E02/2', day: 'E01,E02' });
check('B3-2 一般支援', '不在 home 名單的支援同仁：照常看得到', views({ REQ_UPPER_ON: '1' }), { pending: 'E01/2,E02/2', day: 'E01,E02' });
check('B3-3 名單讀壞沒有上次', 'REQ_HOME_EMPS 不是 JSON、沒有 _LAST：全部當 home，不多露（含兼主管的 E01）', views(Object.assign({ REQ_HOME_EMPS: 'not-json', REQ_UPPER_EMPS: '["E01"]' }, UP)), { pending: '', day: '' });
check('B3-3 名單讀壞有上次', 'REQ_HOME_EMPS 讀壞、_LAST=["E01"]：照上次的名單藏 E01', views(Object.assign({ REQ_HOME_EMPS: 'not-json', REQ_HOME_EMPS_LAST: '["E01"]', REQ_UPPER_EMPS: '["E01"]' }, UP)), { pending: 'E02/2', day: 'E02' });
check('B3-3 名單讀壞＋代核', 'REQ_HOME_EMPS 讀壞：帶 acting 的照常看得到（不受名單影響）', views(Object.assign({ REQ_HOME_EMPS: 'not-json', REQ_UPPER_EMPS: '["E01"]' }, UP), null, 'AK'), { pending: 'E01:mgr/2,E02:home/2', day: 'E01,E02' });   // 標記照舊（跟基準一樣）

// ── 新舊隨機對照（基準 vs 本分支；CLK2_SRC=base 時兩邊一樣，跳過）──
if (!USE_BASE) {
  const seeds = String(process.env.CLK2_SEEDS || '11,22,33').split(',').map(Number);
  const N = Number(process.env.CLK2_N) || 300;
  const rng = (s) => () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const pick = (r, xs) => xs[Math.floor(r() * xs.length)];
  const pad = (n) => ('0' + n).slice(-2);
  // 判斷「這次差異是不是 B2」用測試自己寫的配對（不 import 受測模組）：成功卡依時間，下班卡配前面最近一張還開著的上班卡（16 小時內）
  function b2Explains(cards) {
    const ok = cards.filter((c) => c.st === 'ok').sort((a, b) => a.ms - b.ms);
    let open = null; const pairedOutOnD = [], loneOutOnD = [];
    ok.forEach((c) => {
      if (c.type === 'in') { open = c; return; }
      if (open && c.ms - open.ms <= 16 * 3600000) { if (c.day === D && open.day === Dm) pairedOutOnD.push(c); open = null; return; }
      open = null; if (c.day === D) loneOutOnD.push(c);
    });
    const inOnD = ok.some((c) => c.type === 'in' && c.day === D);
    const loneCounts = loneOutOnD.some((c) => c.hm > '06:00');
    // 差異只可能是：這天沒有上班卡、孤單下班卡都不算（> 06:00 的沒有），而有「配到前一天上班卡的下班卡」在 06:00 以後、或孤單卡剛好 06:00:xx
    if (inOnD || loneCounts) return '';
    if (pairedOutOnD.some((c) => c.ms >= Date.parse(D + 'T06:00:00+08:00'))) return 'paired';
    return loneOutOnD.some((c) => c.hm === '06:00') ? 'lone0600' : '';
  }
  let tot = 0, diff = 0, diffB2 = 0, bad = 0; const badEx = [], cat = {};
  let tot3 = 0, diff3 = 0, bad3 = 0, monthDiff = 0;
  seeds.forEach((seed) => {
    const r = rng(seed);
    for (let w = 0; w < N; w++) {
      // 別家 A 店這位同仁前一天到隔天的卡（0–5 張）
      const cards = [];
      const n = Math.floor(r() * 6);
      for (let i = 0; i < n; i++) {
        const day = pick(r, [Dm, Dm, D, D, D, D1]);
        const hh = pick(r, [0, 2, 3, 5, 6, 6, 6, 7, 8, 9, 12, 14, 16, 18, 20, 22, 23]), mm = pick(r, [0, 0, 1, 15, 30, 59]), ss = pick(r, [0, 0, 0, 30]);
        const hm = pad(hh) + ':' + pad(mm), ts = day + 'T' + hm + ':' + pad(ss);
        cards.push({ day, hm, ts, ms: Date.parse(ts + '+08:00'), type: pick(r, ['in', 'out']), st: pick(r, ['ok', 'ok', 'ok', 'ok', 'rejected_geo']) });
      }
      const approved = r() < 0.2 ? [[D, 'E01', '甲', '14:00-18:00', 4, '正常', '值班主管', D + 'T19:00:00+08:00', '', '']] : [];
      const aEvents = cards.map((c) => [c.ts, 'E01', c.type, c.st]);
      const bEvents = pick(r, [dayB, nightB]), periods = bEvents === dayB ? P4 : P9;
      const extra = { sched_support: pick(r, [true, false]), sched_ft: pick(r, [true, true, false]) };
      const otH = pick(r, [0, 0, 0, 1, 2]);   // 本店這天已核准的加班單（會走 ot_void／ot_hours 那幾條）
      const one = (fn) => {
        const o = { now: T('2026-11-22T10:00:00'), props: { REQ_STRICT_FROM: '2026-11-01', REQ_FT8_FROM: '2026-11-01' },
          self: { roster: [ME], events: bEvents }, peers: { PEERA: { roster: [ME], events: aEvents, approved } } };
        const m = fn(o);
        if (otH) addReq(m, { id: 'R9', created_at: D + 'T08:00:00+08:00', emp_id: 'E01', name: '甲', date: D, status: 'approved', kind: 'ot', start: '18:00', end: '20:00', hours: otH });
        const pd = m.sb.reqPeerDay_('甲', D, true);
        const ap = m.sb.handleMgrApprove(Object.assign({ mgr_key: 'AK', acting_name: '主管乙（DZY002）', sched_day: 'W', sched_home: 'p0', sched_spans: periods,
          date: D, emp_id: 'E01', periods, dry_run: true }, extra));
        const dg = fn({ now: o.now, self: { roster: [ME], events: aEvents, approved } }).sb.handlePeerDayDigest_({ mgr_key: 'MK', date: D });
        return JSON.stringify({ pd, ap, dg });
      };
      const a = one(makeBase), b = one(make);
      tot++;
      if (a !== b) {
        diff++;
        const k = b2Explains(cards);
        if (k) { diffB2++; cat[k] = (cat[k] || 0) + 1; }
        else { bad++; if (badEx.length < 3) badEx.push({ seed, w, cards: cards.map((c) => c.ts + ' ' + c.type + ' ' + c.st) }); }
      }
    }
    // B3：隨機名單、隨機主管身分、隨機單據狀態 → 待核、當日、月彙整
    for (let w = 0; w < Math.ceil(N / 3); w++) {
      const ids = ['E01', 'E02', 'E03'];
      const sub = () => JSON.stringify(ids.filter(() => r() < 0.35));
      const props = { REQ_STRICT_FROM: '2026-11-01', REQ_UPPER_ON: pick(r, ['1', '0', '']) };
      const homeRaw = pick(r, [null, sub(), sub(), 'not-json']); if (homeRaw !== null) props.REQ_HOME_EMPS = homeRaw;
      if (homeRaw === 'not-json' && r() < 0.5) props.REQ_HOME_EMPS_LAST = sub();
      if (r() < 0.6) props.REQ_UPPER_EMPS = sub();
      if (r() < 0.3) props.REQ_DEPT_EMPS = sub();
      const mgrRow = r() < 0.4 ? [['甲主管', 'MK1', 'true', '', pick(r, ids)]] : [];
      const managers = [['值班主管', 'MK', 'true', '', '']].concat(mgrRow, [['營運系統代管', 'AK', 'true', 'true', '']]);
      const roster = ids.map((id, i) => ({ emp_id: id, name: '甲乙丙'[i], key: 'K' + i, device_id: 'D' + i, active: 'TRUE' }));
      const reqs = ids.map((id, i) => ({ id: 'R' + i, created_at: D + 'T08:0' + i + ':00+08:00', emp_id: id, name: '甲乙丙'[i], date: pick(r, [D, D, Dm]),
        status: pick(r, ['pending', 'approved', 'approved', 'rejected']), kind: pick(r, ['leave', 'ot', 'miss']), leave_type: '事假', start: '09:00', end: '13:00', hours: 4,
        proxy_by: r() < 0.1 ? '主管丙' : '' }));
      const auth = r() < 0.3 ? { mgr_key: 'AK', acting_name: '主管乙（DZY002）' } : { mgr_key: pick(r, ['MK', 'MK1']) };
      const one = (fn) => {
        const m = fn({ now: T('2026-11-21T10:00:00'), props: Object.assign({}, props), self: { roster, managers,
          events: ids.flatMap((id) => [[D + 'T09:00:00', id, 'in'], [D + 'T13:00:00', id, 'out']]) } });
        const sh = m.sb.reqSheet_(m.self, true);
        reqs.forEach((row) => sh.appendRow(m.sb.reqHeads_(sh).map((h) => (row[h] === undefined ? '' : row[h]))));
        return { p: m.sb.handleMgrReqPending_(Object.assign({}, auth)), d: m.sb.handleMgrReqDay_(Object.assign({ date: D }, auth)), mo: m.sb.handleMgrReqMonth_(Object.assign({ ym: '2026-11' }, auth)) };
      };
      const a = one(makeBase), b = one(make);
      tot3++;
      if (JSON.stringify(a.mo) !== JSON.stringify(b.mo)) monthDiff++;
      // 預期：名單（自己解析）裡的人在新版兩個入口都不見；其他每一筆跟基準逐字相同
      let home = {};
      const parse = (s) => { try { const x = JSON.parse(s); if (!Array.isArray(x)) throw 0; const o = {}; x.forEach((k) => { if (typeof k === 'string' && k) o[k] = 1; }); return o; } catch (e) { return null; } };
      if (props.REQ_HOME_EMPS !== undefined) { home = parse(props.REQ_HOME_EMPS); if (!home) home = props.REQ_HOME_EMPS_LAST !== undefined && parse(props.REQ_HOME_EMPS_LAST) ? parse(props.REQ_HOME_EMPS_LAST) : { '*': 1 }; }
      const acting = !!auth.acting_name;
      const isHome = (id) => !acting && (home['*'] || home[id]);
      const expP = a.p.ok ? Object.assign({}, a.p, { items: (a.p.items || []).filter((x) => !isHome(x.emp_id)) }) : a.p;
      const expD = a.d.ok ? Object.assign({}, a.d, { by_emp: Object.fromEntries(Object.entries(a.d.by_emp).filter(([k]) => !isHome(k))) }) : a.d;
      const same = JSON.stringify(a.p) === JSON.stringify(b.p) && JSON.stringify(a.d) === JSON.stringify(b.d);
      if (!same) diff3++;
      if (JSON.stringify(expP) !== JSON.stringify(b.p) || JSON.stringify(expD) !== JSON.stringify(b.d)) { bad3++; if (badEx.length < 6) badEx.push({ seed, w, b3: true, props, auth }); }
    }
  });
  show('R-1 種子', '新舊隨機對照種子／每種子世界數', { seeds, N });
  show('R-1 B2 統計', '別家摘要＋核定（dry_run）＋peer_day_digest：共 N 世界、差異 M（其中 B2 可解釋 K）', { total: tot, diff, b2: diffB2, by_kind: cat, unexplained: bad });
  check('R-1 B2', '新舊差異都是 B2 情境（前一天跨夜班的下班卡、或孤單卡剛好 06:00:xx）', { unexplained: bad, ex: badEx.filter((x) => !x.b3) }, { unexplained: 0, ex: [] });
  check('R-1 B2 有測到', '隨機資料裡真的有 B2 差異（對照組：比對有效）', diffB2 > 0, true);
  show('R-2 B3 統計', '待核＋當日＋月彙整：共 N 世界、待核／當日有差異 M', { total: tot3, diff: diff3, unexplained: bad3, monthDiff });
  check('R-2 B3', '待核、當日：新版＝基準拿掉 home 名單的人（自己解析名單）；其他逐字相同', { unexplained: bad3, ex: badEx.filter((x) => x.b3) }, { unexplained: 0, ex: [] });
  check('R-2 月彙整', '月彙整跟基準逐字相同', monthDiff, 0);
  check('R-2 B3 有測到', '隨機資料裡真的有 B3 差異（對照組）', diff3 > 0, true);
}
done();
