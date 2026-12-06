/**
 * 薪資頁提醒區：鎖月「班表查不到」放行零資料的人（後端 PR 311，ot_info.sched_free）之後的畫面（2026-12-06）。
 *  ① 標了 sched_free 的人不列「班表上查不到…補發布班表前不能鎖定」
 *  ② 沒標的人照列（文字不變）
 *  ③ 全部都被放行 → 提醒區沒有「不能鎖定」，只剩一行淡色「N 位同仁本月沒有出勤資料，不用查班表」
 *  ④ 同名兩列只算一位；姓名經過 esc()；沒有人被放行就沒有那一行
 * 全部虛構同仁。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + g + '\n   應為 ' + w); }
};
const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
const fn = H.slice(H.indexOf('function renderOtInfo('), H.indexOf('async function toggleLock('));
const render = (results) => {
  const box = { innerHTML: '' };
  const ctx = { console, $: () => box, ROSTER_MISS: [], SAME_NAME: [], RESULTS: results, OT_PERIOD: {}, OT_MONTH_CAP: 54, NOT_IN_PAY: [], ZERO_RATIO: [], LEAVE_MM: [], HOL_GAP: [], DUPX_ON: false,
    esc: (x) => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
    r2: (v) => Math.round(v * 100) / 100 };
  vm.createContext(ctx);
  vm.runInContext(fn.slice(0, fn.lastIndexOf('}') + 1) + '\nrenderOtInfo({});', ctx);
  return box.innerHTML;
};
const P = (name, missing, free) => ({ name, ot_info: Object.assign({ ot_h: 0, missing }, free === undefined ? {} : { sched_free: free }) });
const MISS_TXT = (n, d) => '<b class="bad">' + n + '</b>：' + d.length + ' 天在班表上查不到（' + d.map((x) => x.slice(5).replace('-', '/')).join('、') + '）——<b>補發布班表前不能鎖定</b>';
const FREE_TXT = (n, names) => n + ' 位同仁本月沒有出勤資料，不用查班表（' + names + '）';

{
  const html = render([P('測試甲', ['2026-11-03', '2026-11-04'], true), P('測試乙', ['2026-11-05'])]);
  eq(html.indexOf('測試甲</b>：') < 0, true, '① 標 sched_free 的人不列「查不到」那行');
  eq(html.indexOf(MISS_TXT('測試乙', ['2026-11-05'])) >= 0, true, '② 沒標的人照列，文字不變');
  eq(html.indexOf(FREE_TXT(1, '測試甲')) >= 0, true, '② 同時多一行淡色「1 位同仁本月沒有出勤資料，不用查班表（測試甲）」');
  eq(html.indexOf('<li style="color:var(--muted)">' + FREE_TXT(1, '測試甲') + '</li>') >= 0, true, '淡色（muted）小字行');
}
{
  const html = render([P('測試甲', ['2026-11-03'], true), P('測試丙', ['2026-11-09', '2026-11-10'], true)]);
  eq(html.indexOf('不能鎖定') < 0 && html.indexOf('在班表上查不到') < 0, true, '③ 全部被放行 → 沒有「不能鎖定」、沒有「查不到」');
  eq(html.indexOf(FREE_TXT(2, '測試甲、測試丙')) >= 0, true, '③ 只剩一行：2 位同仁本月沒有出勤資料，不用查班表（測試甲、測試丙）');
}
{
  const html = render([P('測試甲', ['2026-11-03'], true), P('測試甲', ['2026-11-04'], true)]);
  eq(html.indexOf(FREE_TXT(1, '測試甲')) >= 0, true, '④ 同名兩列（同仁在兩個單位）只算 1 位');
  eq(render([P('<i>丁</i>', ['2026-11-03'], true)]).indexOf('（&lt;i&gt;丁&lt;/i&gt;）') > 0, true, '④ 姓名經過 esc()');
  eq(render([P('測試乙', ['2026-11-05'])]).indexOf('不用查班表') < 0, true, '④ 沒有人被放行 → 不多那一行');
  eq(render([P('測試乙', ['2026-11-05'], false)]).indexOf('補發布班表前不能鎖定') > 0, true, '④ sched_free 為 false 視同沒標');
  eq(render([P('測試戊', [], true)]), '', '④ 沒有查不到的日子（missing 空）→ 不提、提醒區空白');
  eq(render([P('測試甲', ['2026-11-03'], true)]).indexOf('class="card"') > 0, true, '提醒區照樣畫出外框');
}
console.log(`\n結果：${pass} 過、${fail} 失敗`);
process.exit(fail ? 1 : 0);
