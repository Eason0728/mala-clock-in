/* fx1223-attp（2026-12-24，成對 mala-store-ops fix/fx1223-attp）：只加測試，不動 apps-script。
 *
 * 一、二段班第一段提早走（主管 12/24 定案「一律以第一段實際離開時間算早退，不因第二段幾點打卡而變」）：
 *   營運系統 core-calc.js 改了預填（下一段開始前 15 分內回來＝跟準時回來一樣補到第一段結束、記早退）。這裡拿營運系統的預填照送打卡端，
 *   確認：(a) 不會被擋、(b) 打卡端記的早退＝卡片的早退、(c) 16:59 與 17:00 打卡端結果一樣；Code.gs 用這一版（origin/main）與 PR #372（fix/fx1223-clk1，B1 短空檔）各跑一次，兩版結果要一樣
 *   （#372 改的是「同一段核定時段裡兩段打卡、短空檔」；這裡第一段核定時段只碰到一段打卡，不該受影響）。
 *   手算（班表 11:00–15:00、17:00–21:00；打卡 11:00–13:00、X–21:00）：X＝16:45／16:59／17:00／17:15 → 預填 11–15、17–21＝8 小時、打卡端「早退120分」；
 *   X＝16:44 → 預填 11–13、16:45–21＝6.25 小時（照 11/18 驗收②，不變）。
 *   營運系統那份程式：設 STOREOPS_ROOT 讀那個資料夾的 web/modules/duty/core-calc.js；沒設用凍結副本 fixtures/storeops-core-calc.js（sha 釘在 late-lead-xcheck.test.js）。
 *
 * 二、跨夜班過了午夜才到的卡歸哪一天（主管 12/24 定案「歸開始上班那天」）：先把現況釘出來，不改程式。
 *   班表 D 23:00–隔天 07:00，上班卡打在 D+1 的 00:01／02:00／05:59／06:00／06:01，下班卡 D+1 07:00。
 *   現況（dayPunchSegments／pairShifts：完整班段一律歸上班卡那天）＝五種都歸 D+1（日曆日），D 那天沒有打卡段——跟定案（歸 D）不一樣。
 *   要改得動 Code.gs 配對與歸日（月表、薪資、申請單同一口徑），也要先定「午夜後上班卡」在 mgr_day 的寫法（營運系統 core-calc 現在把 D 的 00:15 當成 D 當天凌晨），
 *   不在這一包的範圍（交辦只准動營運系統 web/modules/duty/），回報大腦另開包。對照：沒配對的「孤單下班卡」06:00 以前歸前一天（loneOutDate_，2026-11-10）已經是這樣。
 * 名字一律假名。 */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const SB = require('./helpers/gs-sandbox');
const { make, T, check, done } = SB;
const ROOT = path.join(__dirname, '..');
const SO = process.env.STOREOPS_ROOT || '';
const FE = require(SO ? path.join(SO, 'web', 'modules', 'duty', 'core-calc.js') : path.join(__dirname, 'fixtures', 'storeops-core-calc.js'));
const CLK1 = process.env.FX1223_CLK1_REF || 'origin/fix/fx1223-clk1';

// 指定 commit 的 apps-script（只在記憶體，不寫檔；同 att-ux-b4.test.js makeBase）
const srcAt = {};
function makeAt(ref, opts) {
  if (!ref) return make(opts);
  const real = fs.readFileSync;
  fs.readFileSync = function (p) {
    const rel = path.relative(SB.ROOT, String(p));
    if (/^apps-script\/[A-Za-z0-9]+\.gs$/.test(rel)) { const k = ref + ':' + rel; if (!(k in srcAt)) srcAt[k] = cp.execFileSync('git', ['-C', ROOT, 'show', k], { encoding: 'utf8' }); return srcAt[k]; }
    return real.apply(fs, arguments);
  };
  try { return make(opts); } finally { fs.readFileSync = real; }
}
let clk1Ok = true;
try { cp.execFileSync('git', ['-C', ROOT, 'rev-parse', '--verify', '-q', CLK1 + '^{commit}'], { stdio: 'ignore' }); } catch (e) { clk1Ok = false; }

const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE' };
const D = '2026-12-10', D1 = '2026-12-11';
const PLAN = [{ start: '11:00', end: '15:00' }, { start: '17:00', end: '21:00' }];
const lateEarly = (st) => String(st || '').split('、').reduce((a, n) => { const g = /^(遲到|早退)(\d+)分/.exec(n); if (g) a[g[1] === '遲到' ? 0 : 1] += Number(g[2]); return a; }, [0, 0]);

function flow(ref, x) {
  const evs = [[D + 'T11:00:00', 'E01', 'in'], [D + 'T13:00:00', 'E01', 'out'], [D + 'T' + x + ':00', 'E01', 'in'], [D + 'T21:00:00', 'E01', 'out']];
  const m = makeAt(ref, { now: T(D1 + 'T10:00:00'), props: { REQ_STRICT_FROM: '2026-11-01' }, self: { roster: [ME], events: evs } });
  const rows = m.sb.readSheetAsObjects(m.self.sh.events).rows.map((e) => { e.ts = m.sb.normCellTs(e.ts); return e; });
  const segs = m.sb.dayPunchSegments(rows, 'E01', D).segments;
  const pre = FE.corePeriods({ segs, plan: { work: true, date: D, segs: PLAN }, reqs: [], brk: '', date: D });
  const r = m.sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '店長乙（DZY002）', sched_day: 'W', sched_spans: PLAN, date: D, emp_id: 'E01', periods: pre.periods });
  return { pre: pre.periods.map((p) => p.start + '–' + p.end).join('、'), hours: pre.hours, early: pre.early, late: pre.late, ok: !!(r && r.ok !== false && r.approved_hours !== undefined), err: r && r.error ? String(r.error) + ' ' + String(r.message || '') : '', ah: r && r.approved_hours, st: r && r.status_text };
}

console.log('════ 一、二段班第一段提早走：營運系統新預填照送打卡端（這一版 Code.gs' + (clk1Ok ? '＋PR #372 ' + CLK1 : '；找不到 ' + CLK1 + '，#372 那版這次不跑') + '）════');
const refs = [['這一版', null]].concat(clk1Ok ? [['#372', CLK1]] : []);
for (const [lab, ref] of refs) {
  const R = {};
  for (const x of ['16:44', '16:45', '16:59', '17:00', '17:15']) R[x] = flow(ref, x);
  for (const x of ['16:45', '16:59', '17:00', '17:15']) {
    const r = R[x];
    const lt = x === '17:15' ? 15 : 0;      // 17:15＝第二段晚到 15 分：預填 15 分內對齊班表、卡片不寫遲到，打卡端照實記遲到15分（改之前就是這樣，跟這包無關）
    check('A-' + lab + '-' + x, lab + '：第二段上班卡 ' + x + ' → 預填 11–15、17–21＝8 小時、卡片早退 120；打卡端不擋、核定 8 小時、早退 120（＝卡片）' + (lt ? '、遲到 15（15 分內對齊，打卡端照實記）' : '、不記遲到'),
      [r.pre, r.hours, r.early, r.late, r.ok, r.err, r.ah, lateEarly(r.st)], ['11:00–15:00、17:00–21:00', 8, 120, 0, true, '', 8, [lt, 120]]);
  }
  check('A-' + lab + '-same', lab + '：16:59 與 17:00 打卡端寫的狀態一字不差', R['16:59'].st, R['17:00'].st);
  const r = R['16:44'];
  check('A-' + lab + '-1644', lab + '：16:44（下一段開始前 15 分以前回來＝11/18 驗收②，預填不變）→ 11–13、16:45–21＝6.25 小時、早退 0；打卡端不擋',
    [r.pre, r.hours, r.early, r.ok, r.err], ['11:00–13:00、16:45–21:00', 6.25, 0, true, '']);
}
if (clk1Ok) {
  for (const x of ['16:44', '16:45', '16:59', '17:00', '17:15']) {
    const a = flow(null, x), b = flow(CLK1, x);
    check('A-cmp-' + x, '第二段上班卡 ' + x + '：這一版與 #372 的打卡端結果一樣（核定時數、狀態、擋不擋）', [b.ok, b.ah, b.st, b.err], [a.ok, a.ah, a.st, a.err]);
  }
}

console.log('\n════ 二、跨夜班過了午夜才到的卡歸哪一天（現況，不改程式）════');
for (const x of ['00:01', '02:00', '05:59', '06:00', '06:01']) {
  const evs = [[D1 + 'T' + x + ':00', 'E01', 'in'], [D1 + 'T07:00:00', 'E01', 'out']];
  const m = make({ now: T(D1 + 'T10:00:00'), self: { roster: [ME], events: evs } });
  const rows = m.sb.readSheetAsObjects(m.self.sh.events).rows.map((e) => { e.ts = m.sb.normCellTs(e.ts); return e; });
  const sd = (d) => m.sb.dayPunchSegments(rows, 'E01', d).segments.map((s) => (s.in || '？') + '–' + (s.out || '？') + (s.cross ? '(+1)' : '')).join('、');
  check('B-' + x, '班表 ' + D + ' 23:00–07:00、上班卡 ' + D1 + ' ' + x + '：現況歸上班卡那天（' + D1 + '），開始上班那天（' + D + '）沒有打卡段——跟主管定案「歸開始上班那天」不一樣（要改 Code.gs，另開包）',
    [sd(D), sd(D1)], ['', x + '–07:00']);
  // 只有上班卡、沒有下班卡（還沒下班或忘打）：同樣歸上班卡那天
  const m2 = make({ now: T(D1 + 'T10:00:00'), self: { roster: [ME], events: [[D1 + 'T' + x + ':00', 'E01', 'in']] } });
  const rows2 = m2.sb.readSheetAsObjects(m2.self.sh.events).rows.map((e) => { e.ts = m2.sb.normCellTs(e.ts); return e; });
  check('B-' + x + '-lone', '同上、只有上班卡 ' + x + '：現況也歸 ' + D1, [m2.sb.dayPunchSegments(rows2, 'E01', D).segments.length, m2.sb.dayPunchSegments(rows2, 'E01', D1).segments.map((s) => s.in + '–' + (s.out || '？')).join('、')], [0, x + '–？']);
}
// 對照：沒配對的孤單下班卡 06:00 以前歸前一天（已經是這樣，2026-11-10）
for (const [x, want] of [['05:59', D], ['06:00', D], ['06:01', D1]]) {
  const m = make({ now: T(D1 + 'T10:00:00'), self: { roster: [ME], events: [[D1 + 'T' + x + ':00', 'E01', 'out']] } });
  check('B-out-' + x, '對照：孤單下班卡 ' + D1 + ' ' + x + ' 歸 ' + want + '（loneOutDate_，06:00 含以前歸前一天）', m.sb.loneOutDate_(D1 + 'T' + x + ':00+08:00'), want);
}
done();
