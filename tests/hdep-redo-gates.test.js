/* 鎖定流程兩道閘並存（2026-12-11 合 main cdeeb63 時加）：
 *   #329 鎖月擋「核定之後又核准的單、還沒重新核定」（redo_days／redo_check_failed；緊急關閉 PAY_REDO_BYPASS＝'1'）
 *   #332 健保扣款跟上月已鎖定的不同要確認（health_changed；畫面按確定送回 confirm_health＝清單指紋）
 *
 * 規則白話版：
 *   先後：redo_days 是「擋下不能鎖」，健保是「看過按確定就能鎖」。健保確認排在所有擋下檢查（含 redo_days）之後、寫入鎖之前。
 *     → 兩道都中：先回 redo_days，不會先問健保；重核、重算後再按鎖定，才問健保。
 *   互不放行：confirm_health 只放行健保那一道，帶了正確指紋 redo_days 照擋；PAY_REDO_BYPASS＝'1' 只跳過 redo_days，健保照問。
 *   指紋不會被 redo_days 用掉：後端不記「已確認」，指紋＝這一刻的清單（店｜月｜工號:種類:上月>本月…）；被 redo_days 擋下時不寫任何東西，
 *     同一份清單的指紋在重核之後照樣有效（清單變了指紋就對不上，要重新確認）。
 *   都沒中（沒人填眷屬、健保跟上月相同、沒有核定後才核准的單）：計算、鎖定、重送鎖定、解鎖的回應與 run／audit／item 跟 main cdeeb63 逐位元組相同。
 *
 * 手算對照（台中美村 MZTMC，代號甲 MZTMC01；11 月已鎖定、健保 1,000）：
 *   G1 12 月 1,000＋眷屬 1＝2,000、有 12/2、12/4 兩天要重核 → 鎖定回 redo_days（不是 health_changed），仍草稿、沒寫稽核
 *   G2 同 G1 帶正確指紋→ 仍 redo_days
 *   G3 重核、重算 → 鎖定回 health_changed、指紋仍是同一份（MZTMC|2026-12|MZTMC01:diff:1000>2000=2x1000）；帶 G2 那個指紋 → 鎖定，稽核寫「MZTMC01 1000→2000」
 *   G4 同 G1 但 PAY_REDO_BYPASS＝'1' → 回 health_changed（緊急關閉不繞過健保）；帶指紋 → 鎖定
 *   G5 只有要重核的日子（健保 1,000、沒眷屬＝跟上月相同）→ redo_days，回應跟 main 逐位元組相同；重核後鎖定，稽核沒有健保字樣
 *   G6 只有健保變動（沒有要重核的日子）→ health_changed；main 同樣資料直接鎖（對照：這道是 #332 新加的）；帶指紋 → 鎖定
 *   G7 都沒中：2026-12、2026-11 整條（計算、鎖定、重送、解鎖）跟 main 逐位元組相同
 * 用法：node tests/hdep-redo-gates.test.js（HRG_BASE＝對照 commit，預設 cdeeb63）
 * 全部虛構門市代號與同仁，沒有真實薪資。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const { load, ftEmp } = require('./helpers/payroll-vm');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 1500) + '\n   規則要 ' + String(w).slice(0, 1500)); }
};
const KEY = 'test-admin-key';
const J = (x) => JSON.parse(JSON.stringify(x));
const ROOT = path.join(__dirname, '..');
const BASE = process.env.HRG_BASE || 'cdeeb63';
const bareRunVer = require('./helpers/bare-run-ver');   // 本版 2026-12 起 payroll_calc 多的 run_ver：驗過格式才拿掉
let MAIN_GS = null;
try { MAIN_GS = cp.execFileSync('git', ['-C', ROOT, 'show', BASE + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { MAIN_GS = null; }
if (!MAIN_GS) { console.log('✗ 讀不到 ' + BASE + ' 的 Payroll.gs（不跳過，跳過會假綠燈）'); console.log('\n❌ hdep-redo-gates：0 過、1 錯'); process.exit(1); }
const NOW_GS = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const NOW_CMP = require('./helpers/strip-fx1223-pay1')(NOW_GS);   // 2026-12-23 薪資 PAY-1（特休折算備註、x.5 進位）先拿掉再跟 main 比：由 tests/fx1223-pay1.test.js 守
eq([/payRedoLock_/.test(MAIN_GS), /payHchgList_/.test(MAIN_GS), /payRedoLock_/.test(NOW_GS), /payHchgList_/.test(NOW_GS)], [true, false, true, true], '對照基準 ' + BASE + ' 有 #329 鎖月擋、沒有 #332 健保確認；本版兩道都有');

/* 場景沿用 tests/redo-lock.test.js（美村計薪：代號甲＝美村 01＋總部 HQ-16；12/2 跨店重疊、12/4 加班單沒算進核定） */
const STORES = () => [
  { code: 'SSLGF', name: '小辛辣光復', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' },
  { code: 'HQ', name: '總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'MZTHQ', name: '墨竹亭總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: 'mzt' },
  { code: 'MZTMC', name: '台中美村', clock_ss_id: 'ck-mc', emp_prefix: 'MZTMC', active: 'true', support_group: 'mzt' },
  { code: 'MZTJS', name: '墨竹亭金山', clock_ss_id: 'ck-js', emp_prefix: '', active: 'true', support_group: 'mzt' },
];
const XROW = (no, pay, acct, id) => ({ emp_no: no, pay_store: pay, acct_store: acct, emp_id: id, not_support: 'false', state: 'confirmed', synced_at: '2026-12-01T09:00:00+08:00' });
const AP = (date, emp_id, periods, h, at, o) => Object.assign({ date, emp_id, name: '', periods, approved_hours: h, status_text: '正常', manager_name: '值班主管', entered_at: at, mirror_src: '' }, o);
const RQ = (id, emp, date, kind, start, end, h, dec) => ({ id, emp_id: emp, name: '', kind, date, leave_type: kind === 'trip' ? '出差' : '', start, end, hours: h, status: 'approved', decided_at: dec, voided_at: '' });
const PREV = { '2026-12': '2026-11', '2026-11': '2026-10' };

/** o.redo＝有要重核的日子；o.dep＝代號甲填眷屬 1；o.prevHealth＝上個月已鎖定的健保（undefined＝上個月沒資料） */
function scene(ym, o) {
  const d = (dd) => ym + '-' + dd, at = (dd, hm) => ym + '-' + dd + 'T' + hm + ':00+08:00';
  const a = { emp_id: 'MZTMC01', name: '代號甲', store: 'MZTMC', health_ins: 1000 };
  if (o.dep) a.health_dep = 1;
  const master = [ftEmp(a), ftEmp({ emp_id: 'MZTMC02', name: '代號乙', store: 'MZTMC' })];
  const clock = {
    'ck-mc': { roster: [], events: [], leave: [],
      approved: [AP(d('02'), '01', '12:10-16:10', 4, at('03', '08:28')), AP(d('04'), '01', '13:00-21:00', 8, at('05', '08:24')),
        AP(d('03'), '01', '12:00-16:00', 4, at('04', '08:00')), AP(d('04'), '02', '09:00-17:00', 8, at('05', '08:24'))],
      requests: o.redo ? [RQ('rq-mc-4', '01', d('04'), 'ot', '21:00', '21:15', 0.25, at('06', '19:38'))] : [] },
    'ck-hq': { roster: [], events: [], leave: [{ '日期': d('02'), '姓名': '代號甲', '假別': '出差', '時數': 1 }],
      approved: [AP(d('02'), 'HQ-16', '', 1, at('03', '14:30'), { status_text: '出差' })],
      requests: (o.redo ? [RQ('rq-hq-1', 'HQ-16', d('02'), 'trip', '15:00', '16:00', 1, at('03', '14:17'))] : [])
        .concat([RQ('rq-hq-3', 'HQ-16', d('03'), 'trip', '16:00', '17:00', 1, at('04', '09:00'))]) },
    'ck-js': { roster: [], events: [], approved: [], leave: [], requests: [] },
    LOCAL: { roster: [], events: [], approved: [], leave: [], requests: [] },
  };
  const run = [], item = [];
  if (o.prevHealth !== undefined) {
    const pv = PREV[ym];
    run.push({ ym: pv, emp_id: 'MZTMC01', name: '代號甲', store: 'MZTMC', status: 'final', net: 1 }, { ym: pv, emp_id: 'MZTMC02', name: '代號乙', store: 'MZTMC', status: 'final', net: 1 });
    if (o.prevHealth) item.push({ ym: pv, emp_id: 'MZTMC01', store: 'MZTMC', item_key: 'health_ins', item_label: '健保費', item_type: 'deduction', qty: '', rate: '', amount: o.prevHealth, source: 'auto' });
  }
  const data = { master, xmap: [XROW('DZY100', 'MZTMC', 'MZTMC', '01'), XROW('DZY100', 'MZTMC', 'HQ', 'HQ-16'), XROW('DZY101', 'MZTMC', 'MZTMC', '02')], store: STORES(),
    holiday: [{ ym, red_days: 10, note: '', dates: '', store: '' }],
    config: [], run, item, input: [], bonus: [], audit: [], leave_type: [], leave_span: [], leave_event: [], cost_snapshot: [] };
  return { data, clock };
}
function env(sc, opt) {
  opt = opt || {};
  const s = load({ data: J(sc.data), clock: {}, today: opt.today || '2027-01-03', props: opt.props || {}, payrollSrc: opt.src || NOW_CMP });
  s.__CK = J(sc.clock);
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)};
    payClockRead = function (store, sheet) {
      var row = (__DATA.store || []).filter(function (x) { return String(x.code) === String(store); })[0];
      var id = row && row.clock_ss_id ? row.clock_ss_id : 'LOCAL';
      return ((__CK[id] || {})[sheet] || []).map(function (r) { return Object.assign({}, r); });
    };`, s);
  // 其他鎖月關卡（班表、有打卡沒核定、補休、請假對帳）不是這次要驗的：一律放行（同 redo-lock.test.js）
  vm.runInContext('paySchedMissingAll_=function(){return [];};payUnapprovedAll_=function(){return [];};payCompNegatives=function(){return [];};payLeaveMismatch_=function(){return [];};', s);
  // 每次呼叫＝Apps Script 一次新的執行：清掉跨呼叫殘留的執行期旗標
  s.post = (fn, body) => { vm.runInContext('PAY_SF_READ_BAD = {};', s); return J(s.call(fn, Object.assign({ admin_key: KEY }, body))); };
  return s;
}
const lock = (s, ym, extra) => s.post('handlePayrollFinalize', Object.assign({ ym, store: 'MZTMC', lock: true, operator: '測試' }, extra || {}));
const calc = (s, ym) => s.post('handlePayrollCalc', { ym, store: 'MZTMC' });
const redo = (s) => {   // 美村重核：12/2 扣掉 15:00–16:00、12/4 核到 21:15（同 redo-lock.test.js ②）
  s.__CK['ck-mc'].approved.push(AP('2026-12-02', '01', '12:10-15:00,16:00-16:10', 3, '2026-12-10T10:00:00+08:00'));
  s.__CK['ck-mc'].approved.push(AP('2026-12-04', '01', '13:00-21:15', 8.25, '2026-12-10T19:13:00+08:00'));
};
const st = (s, ym) => s.__DATA.run.filter((r) => r.ym === ym).map((r) => r.status);
const lockAud = (s) => (s.__DATA.audit || []).filter((x) => x.action === 'lock');
const SIG = 'MZTMC|2026-12|MZTMC01:diff:1000>2000=2x1000';   // 第二輪（Codex r2 C）起指紋＝店｜月｜工號:種類:上月>本月=口數x本人金額

console.log('══ 兩道都中 ══');
{
  const s = env(scene('2026-12', { redo: true, dep: true, prevHealth: 1000 }));
  calc(s, '2026-12');
  const hl = s.__DATA.item.filter((i) => i.ym === '2026-12' && i.emp_id === 'MZTMC01' && i.item_key === 'health_ins').map((i) => i.amount);
  eq(hl, [2000], 'G1 草稿：代號甲 1,000＋眷屬 1＝2,000');
  eq(J(s.call('payHchgList_', s.__DATA.run, s.__DATA.item, '2026-12', 'MZTMC')).sig, SIG, 'G1 健保清單指紋＝' + SIG + '（上月 1,000 → 本月 2,000）');
  const L1 = lock(s, '2026-12');
  eq([L1.ok, L1.error, 'sig' in L1, st(s, '2026-12'), lockAud(s).length], [false, 'redo_days', false, ['draft', 'draft'], 0], 'G1 先回 redo_days（不是 health_changed、不帶健保指紋），仍草稿、沒寫稽核');
  const L2 = lock(s, '2026-12', { confirm_health: SIG });
  eq([L2.ok, L2.error, st(s, '2026-12'), lockAud(s).length], [false, 'redo_days', ['draft', 'draft'], 0], 'G2 帶正確健保指紋 → redo_days 照擋（confirm_health 不放行鎖月擋）');
  eq(J(L2), J(L1), 'G2 帶不帶指紋，redo_days 回應逐位元組相同');
  redo(s); calc(s, '2026-12');
  const L3 = lock(s, '2026-12');
  eq([L3.ok, L3.error, L3.sig, (L3.list || []).map((x) => [x.emp_id, x.prev, x.now])], [false, 'health_changed', SIG, [['MZTMC01', 1000, 2000]]], 'G3 重核、重算後 → 換健保確認，指紋仍是同一份');
  const L4 = lock(s, '2026-12', { confirm_health: SIG });
  eq([L4.ok, L4.status, st(s, '2026-12'), /健保扣款跟上月不同已確認：MZTMC01 1000→2000/.test((lockAud(s)[0] || {}).reason || '')], [true, 'final', ['final', 'final'], true],
    'G3 帶 G2 時送過的同一個指紋 → 鎖定（被 redo_days 擋下時沒有用掉確認），稽核寫明確認內容');
}
{
  const s = env(scene('2026-12', { redo: true, dep: true, prevHealth: 1000 }), { props: { PAY_REDO_BYPASS: '1' } });
  calc(s, '2026-12');
  const L1 = lock(s, '2026-12');
  eq([L1.ok, L1.error, L1.sig, st(s, '2026-12')], [false, 'health_changed', SIG, ['draft', 'draft']], 'G4 緊急關閉鎖月擋（PAY_REDO_BYPASS＝1）→ 健保確認照問（不被繞過）');
  const L2 = lock(s, '2026-12', { confirm_health: SIG });
  eq([L2.ok, st(s, '2026-12')], [true, ['final', 'final']], 'G4 帶指紋 → 鎖定');
}

console.log('\n══ 只中一道 ══');
{
  const run = (src) => {
    const s = env(scene('2026-12', { redo: true, prevHealth: 1000 }), { src });
    const r1 = src ? calc(s, '2026-12') : bareRunVer(calc(s, '2026-12'), '2026-12'), r2 = lock(s, '2026-12'), r3 = lock(s, '2026-12', src ? {} : { confirm_health: 'x' });
    redo(s);
    const r4 = calc(s, '2026-12'), r5 = lock(s, '2026-12');
    return { s, r: [r1, r2, r3, r4, r5] };
  };
  const a = run(undefined), b = run(MAIN_GS);
  eq([a.r[1].error, a.r[2].error, a.r[4].ok, a.r[4].status], ['redo_days', 'redo_days', true, 'final'], 'G5 只有要重核的日子（健保跟上月相同）→ redo_days；重核後直接鎖定，不問健保');
  eq([JSON.stringify(a.r.slice(0, 2)) === JSON.stringify(b.r.slice(0, 2)), JSON.stringify(a.r[4]) === JSON.stringify(b.r[4])], [true, true], 'G5 計算、redo_days、重核後鎖定的回應跟 ' + BASE + ' 逐位元組相同');
  eq([JSON.stringify(a.s.__DATA.run) === JSON.stringify(b.s.__DATA.run), JSON.stringify(a.s.__DATA.item) === JSON.stringify(b.s.__DATA.item), JSON.stringify(a.s.__DATA.audit) === JSON.stringify(b.s.__DATA.audit), /健保/.test(JSON.stringify(a.s.__DATA.audit))],
    [true, true, true, false], 'G5 run／item／audit 跟 ' + BASE + ' 逐位元組相同，稽核沒有健保字樣');
}
{
  const s = env(scene('2026-12', { dep: true, prevHealth: 1000 })), m = env(scene('2026-12', { dep: true, prevHealth: 1000 }), { src: MAIN_GS });
  calc(s, '2026-12'); calc(m, '2026-12');
  const L1 = lock(s, '2026-12');
  eq([L1.ok, L1.error, L1.sig], [false, 'health_changed', SIG], 'G6 只有健保變動（沒有要重核的日子）→ health_changed');
  eq([lock(m, '2026-12').status], ['final'], 'G6 對照：' + BASE + ' 同樣資料直接鎖（健保確認是 #332 新加的）');
  const L2 = lock(s, '2026-12', { confirm_health: SIG });
  eq([L2.ok, L2.status], [true, 'final'], 'G6 帶指紋 → 鎖定（鎖月擋查過、沒擋）');
}

console.log('\n══ 都沒中：跟 ' + BASE + ' 逐位元組相同 ══');
for (const [ym, today, prev] of [['2026-12', '2027-01-03', 1000], ['2026-11', '2026-12-03', 1000], ['2026-12', '2027-01-03', undefined]]) {
  const run = (src) => {
    const s = env(scene(ym, { prevHealth: prev }), { today, src });
    const r1 = src ? calc(s, ym) : bareRunVer(calc(s, ym), ym), r2 = lock(s, ym), r3 = lock(s, ym);
    const r4 = s.post('handlePayrollFinalize', { ym, store: 'MZTMC', lock: false, reason: '測試' });
    return [r1, r2, r3, r4, s.__DATA.run, s.__DATA.audit, s.__DATA.item];
  };
  const a = run(undefined), b = run(MAIN_GS);
  eq([a[1].ok, a[1].status, JSON.stringify(a) === JSON.stringify(b)], [true, 'final', true],
    'G7 ' + ym + '（上月' + (prev === undefined ? '沒資料' : '已鎖 ' + prev) + '）：計算、鎖定、重送鎖定、解鎖的回應與 run／audit／item 跟 ' + BASE + ' 逐位元組相同');
}

console.log(`\n${fail ? '❌' : '✅'} hdep-redo-gates：${pass} 過、${fail} 錯`);
process.exit(fail ? 1 : 0);
