/* 「已離職」判斷（payAnnualGone_）的離職日型別 × 執行時區（2026-12-31 外部審查兩輪各抓到一種：字串被截斷、日期物件照執行環境時區換日；紅燈：薪資金額）。
 * 規則：字串整格剛好是真實的 YYYY-MM-DD（前後空白不計）、或日期物件（換成台北日期）才算有離職日；其他一律當沒填＝跟疊上來之前的 #406 相同。
 * 世界：正職月工資 39,000（時薪 162.5）、2023-12-15 到職，算 2026-12：滿 2 年那期 10 天＝80H＝13,000；離職在 12/15 以後另加滿 3 年那期 14 天，共 192H＝31,200。
 *   離職日                                              已離職？  2026-12 折算
 *   字串 2026-11-30、前後有空白的 2026-11-30              是        沒有這一列
 *   字串 2026-12-01                                       否        80H
 *   字串 2026-12-31                                       否        192H
 *   字串 多字／少字／不存在的日期／斜線／民國／帶時間／中文   否        80H（同 #406）
 *   日期物件 台北 11/01 00:00、11/30 00:00、11/30 23:59:59  是        沒有這一列
 *   日期物件 台北 12/01 00:00（UTC 還是 11/30）            否        80H
 *   日期物件 台北 12/31 00:00、12/31 23:59:59             否        192H
 *   壞掉的日期物件、數字（含試算表序號）、布林、物件、空白、null、沒有這一欄   否   80H（同 #406）
 * 上面每一格在 Asia/Taipei、UTC、America/Los_Angeles 三個時區各開一個子行程實跑，三邊要完全相同；「否」的格子整包結果跟同一個時區的 #406 逐字相同。
 * 主線既有、這裡沒動：「離職當月」（leavingNow）仍照執行環境時區取日期物件，所以台北 12/15 00:00 這種換日剛好跨過週年日的，折算在三個時區會不同（跟 #406 相同）。
 * 用法：node tests/fx1230-leave-date-tz.test.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const D = (y, m, d, hh, mi, ss) => ({ date: Date.UTC(y, m - 1, d, (hh || 0) - 8, mi || 0, ss || 0) });   // 台北時間
const CELLS = [   // [名稱, 離職日, 已離職？, 折算]
  ['字串 上月最後一天', '2026-11-30', true, null], ['字串 前後有空白', ' 2026-11-30 ', true, null], ['字串 很久以前', '2025-01-31', true, null],
  ['字串 當月 1 日', '2026-12-01', false, [80, 13000]], ['字串 當月最後一天', '2026-12-31', false, [192, 31200]], ['字串 下個月', '2027-01-05', false, [80, 13000]],
  ...['2026-10-310', '2026-11-30x', '2026-11-30 改', '2026-11-3', '2026-11', '20261130', '2026-11-31', '2026-02-30', '2026-13-01', '2026/11/30', '115-11-30', '已離職',
    '2026-11-30T00:00:00', '2026-11-29T16:00:00.000Z', '2026-11-30T00:00:00+08:00', '2026-11-30 00:00:00'].map((x) => ['字串 不合法 ' + x, x, false, [80, 13000]]),
  ['日期物件 台北 11/01 00:00', D(2026, 11, 1), true, null], ['日期物件 台北 11/30 00:00', D(2026, 11, 30), true, null], ['日期物件 台北 11/30 23:59:59', D(2026, 11, 30, 23, 59, 59), true, null],
  ['日期物件 台北 12/01 00:00', D(2026, 12, 1), false, [80, 13000]], ['日期物件 台北 12/31 00:00', D(2026, 12, 31), false, [192, 31200]], ['日期物件 台北 12/31 23:59:59', D(2026, 12, 31, 23, 59, 59), false, [192, 31200]],
  ['壞掉的日期物件', { date: 'bad' }, false, [80, 13000]],
  ...[46356, 20261130, 0, true, false].map((x) => [typeof x + ' ' + x, x, false, [80, 13000]]), ['物件', {}, false, [80, 13000]], ['空字串', '', false, [80, 13000]], ['只有空白', '  ', false, [80, 13000]], ['null', null, false, [80, 13000]], ['沒有這一欄', { none: 1 }, false, [80, 13000]],
];
const XTRA = [['日期物件 台北 12/15 00:00', D(2026, 12, 15), '2026-12'], ['日期物件 台北 12/01 00:00，算 11 月', D(2026, 12, 1), '2026-11'], ['日期物件 台北 11/01 00:00，算 11 月', D(2026, 11, 1), '2026-11'], ['日期物件 台北 11/01 00:00，算 10 月', D(2026, 11, 1), '2026-10'], ['日期物件 台北 9/30，算 10 月', D(2026, 9, 30), '2026-10']];

if (process.argv[2] === 'child') {
  const H = require('./helpers/payroll-vm'), NOW = fs.readFileSync(path.join(__dirname, '../apps-script/Payroll.gs'), 'utf8'), OLD = require('./helpers/strip-fx1230-annual')(NOW);
  const J = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x)), ST = 'SSLGF';
  const env = (src, ym, leave) => {
    const E = (id, o) => H.ftEmp(Object.assign({ emp_id: id, name: '代號' + id, health_ins: 0, store: ST }, o)), master = [E('B', { hire_date: '2022-03-01' }), E('X', { hire_date: '2023-12-15' })];
    const s = H.load({ today: '2028-06-05', payrollSrc: src, data: { master, holiday: ['2026-10', '2026-11', '2026-12'].map((y) => ({ ym: y, red_days: 9, note: '', dates: '', store: '' })), config: [], run: [], item: [], input: [], bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
      store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] }, clock: { [ST]: { roster: [], approved: [], events: [], leave: [], requests: [] } } });
    vm.runInContext("CONFIG.ADMIN_KEY = 'k'; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };", s);
    const x = s.__DATA.master.find((m) => m.emp_id === 'X');
    if (leave && leave.none) delete x.leave_date;
    else if (leave && typeof leave === 'object' && 'date' in leave) { s.__ms = leave.date; x.leave_date = vm.runInContext('new Date(__ms)', s); if (!vm.runInContext('(function (d) { return d instanceof Date; })', s)(x.leave_date)) throw new Error('不是引擎認得的日期物件'); }
    else x.leave_date = leave;
    return s;
  };
  const calc = (src, ym, leave) => { const r = J(env(src, ym, leave).call('handlePayrollCalc', { admin_key: 'k', store: ST, ym, dry_run: true })); if (!r.ok) throw new Error(JSON.stringify(r)); return r.results; };
  const pay = (rows) => { const r = rows.find((x) => x.emp_id === 'X'); if (!r) return null; const i = r.earn.find((x) => x.item_key === 'annual_payout'); return i ? [Number(i.qty), Number(i.amount)] : [0, 0]; };
  const gone = (leave, ym) => { const s = env(NOW, ym, leave); return s.call('payAnnualGone_', s.__DATA.master.find((m) => m.emp_id === 'X'), ym); };
  const one = (leave, ym) => { const a = calc(NOW, ym, leave), b = calc(OLD, ym, leave); return { gone: gone(leave, ym), pay: pay(a), same: JSON.stringify(a) === JSON.stringify(b), oldPay: pay(b) }; };
  const s2 = env(NOW, '2026-12', D(2026, 12, 1));   // 本人查詢：同一個判斷
  s2.__DATA.master.unshift(H.ftEmp({ emp_id: 'X', name: '新人', health_ins: 0, store: ST, hire_date: '2025-02-10' }));
  const mine = ['2026-12', '2027-01'].map((ym) => ['新人', '代號X'].map((name) => !s2.call('payAnnualNotMine_', { emp_id: 'X', name }, ST, ym)));
  console.log(JSON.stringify({ off: new Date(Date.UTC(2026, 11, 1)).getTimezoneOffset(), cells: CELLS.map((c) => one(c[1], '2026-12')), xtra: XTRA.map((c) => one(c[1], c[2])), mine }));
  process.exit(0);
}
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const ZONES = { 'Asia/Taipei': -480, UTC: 0, 'America/Los_Angeles': 480 };
const R = Object.keys(ZONES).map((TZ) => JSON.parse(cp.execFileSync(process.execPath, [__filename, 'child'], { env: Object.assign({}, process.env, { TZ }), maxBuffer: 64e6 }).toString()));
eq('三個子行程真的在三個時區', R.map((r) => r.off), Object.values(ZONES));
console.log('\n══ 型別 × 時區（台北／UTC／洛杉磯） ══');
CELLS.forEach((c, i) => {
  const x = R.map((r) => r.cells[i]);
  eq(`${c[0]}：${c[2] ? '已離職、沒有這一列' : '不算已離職、' + c[3][0] + 'H＝' + c[3][1] + '、整包同 #406'}（三個時區）`, x.map((y) => [y.gone, y.pay, c[2] ? null : y.same]), x.map(() => [c[2], c[3], c[2] ? null : true]));
});
console.log('\n══ 換日剛好跨過週年日或月份：判斷不受時區影響，結果跟同時區的 #406 相同 ══');
XTRA.forEach((c, i) => eq(c[0], R.map((r) => [r.xtra[i].gone, r.xtra[i].same]), R.map(() => [false, true])));
eq('本人查詢認人也用同一個判斷：舊人台北 12/1 離職、排後面 → 12 月資料是舊人的（新人不給、舊人給）；1 月是新人的，三個時區相同', R.map((r) => r.mine), R.map(() => [[false, true], [true, false]]));
console.log(fail ? `\n❌ ${fail} 項失敗（通過 ${pass}）` : `\n✅ 離職日型別 × 時區全部正確 (${pass}/${pass})`);
process.exit(fail ? 1 : 0);
