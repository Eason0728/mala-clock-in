/**
 * 自訂加薪／扣款——匯出、列印跟鎖定同一條「存好了才算數」（2026-12-29）。
 * 驗收找到：改了名稱或金額、沒按「儲存工時」就「重新計算」，鎖定擋了，匯出 Excel／PDF、列印薪資單卻放行，印出沒存檔的內容。
 *   X  改名未存、改金額未存 × 每個輸出入口 → 擋；存好後 → 放行
 *   Y  改了、重算、又改回（格子跟存的一樣，畫面上的薪資仍是沒存的值算的）→ 擋；重新計算後放行
 *   Z  過期、存後重算失敗、衝突 → 擋；沒改任何東西、只是重算被拒 → 放行（畫面上是存好的那份）
 * 確認修正前會紅：CC_REF=56a0c15 node tests/custom-carry-r4.test.js
 */
'use strict';
const vm = require('vm');
const { ST, row, env, browser, fnSrc, line } = require('./helpers/custom-carry-page');
let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const eq = (got, want, m) => { const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); } };

const OUT = ['exportExcel', 'exportPDF', 'printSlip', 'exportCSV'];
const OWN = { custom_add_label: '舊名', custom_add_amt: 500, custom_add_more: '[]', custom_ded_label: '舊扣', custom_ded_amt: 20 };
const open = async () => {
  const s = env({ input: [row('2026-12', 'E1', OWN)] }), p = browser(s, '2026-12');
  p.out = [];
  Object.assign(p, { window: { print: () => p.out.push('print') }, Blob: function (a) { this.text = a.join(''); }, URL: { createObjectURL: (b) => b.text },
    renderExport() {}, unitTitle: () => '甲店', resultsUnit: () => ST, xlsText: (x) => String(x), costRows: () => [], r2: (x) => x, mdOf: (x) => x, shortVal: () => '' });
  p.document.createElement = () => ({ click() { p.out.push(this.href); } });
  vm.runInContext([line('const CUSTOM_OUT_DIRTY_MSG='), line('const CUSTOM_OUT_STALE_MSG='), line('const MON_UNSURE_MSG=')]
    .concat(['setResults', 'monUnsureStop', 'readExportStop', 'customOutStop'].concat(OUT).map((f) => fnSrc(f))).join('\n'), p);
  await p.loadMonth(); await p.doCalc();
  return { s, p };
};
/** 逐一按每個入口：回 { 入口: '放行'｜'擋' } */
const press = async (p) => { const o = {}; for (const f of OUT) { p.out.length = 0; await p[f](); o[f] = p.out.length ? '放行' : '擋'; } return o; };   // 2026-12-29：按下去會先問後端現在是哪一份，等它問完
const all = (v) => OUT.reduce((o, f) => { o[f] = v; return o; }, {});
const said = async (p, re) => { p.log.toasts.length = 0; await p.exportExcel(); return p.log.toasts.some((t) => t[1] && re.test(t[0])); };

(async () => {
  console.log('── X 改了沒存 ──');
  for (const [lab, side, name, amt] of [['加薪改名', 'add', '沒存的新名', undefined], ['加薪改金額', 'add', undefined, 9999], ['扣款改名', 'ded', '沒存的扣', undefined], ['扣款改金額', 'ded', undefined, 777]]) {
    const { p } = await open();
    eq(await press(p), all('放行'), 'X-0 ' + lab + '：改之前四個入口都放行（對照）');
    p.type('E1', side, 0, name, amt);
    eq(await press(p), all('擋'), 'X-1 ' + lab + '：打了字還沒重算 → 擋');
    await p.doCalc();
    eq(await press(p), all('擋'), 'X-2 ' + lab + '：沒存就重新計算 → 擋');
    eq(await said(p, /儲存工時/), true, 'X-3 ' + lab + '：提示請先儲存工時');
    await p.saveAtt();
    eq(await press(p), all('放行'), 'X-4 ' + lab + '：儲存工時後放行');
    p.out.length = 0; await p.exportExcel();
    eq(p.out.join('').includes(String(name === undefined ? amt : name)), true, 'X-5 ' + lab + '：放行後匯出的是存好的新值');
  }
  { const { p } = await open(); p.off('E1', 'add'); await p.doCalc();
    eq(await press(p), all('擋'), 'X-6 按「本月不沿用／清空」沒存就重算 → 擋'); }

  console.log('── Y 改了、重算、又改回 ──');
  for (const [lab, name, amt, back] of [['名稱', '沒存的新名', undefined, ['舊名', undefined]], ['金額', undefined, 9999, [undefined, 500]]]) {
    const { p } = await open();
    p.type('E1', 'add', 0, name, amt); await p.doCalc(); p.type('E1', 'add', 0, back[0], back[1]);
    eq([p.customDirty(), await press(p)], [false, all('擋')], 'Y-1 ' + lab + '改回原值、沒重算 → 畫面上的薪資仍是沒存的值 → 擋');
    eq(await said(p, /重新計算/), true, 'Y-2 ' + lab + '提示請重新計算');
    await p.doCalc();
    eq(await press(p), all('放行'), 'Y-3 ' + lab + '重新計算後放行');
  }
  { const { p } = await open();
    p.type('E1', 'add', 0, '沒存的新名'); await p.doCalc(); await p.loadMonth();
    p.out.length = 0; await p.exportExcel();
    const t = p.out.join('');
    eq([t.includes('沒存的新名'), t === '' || t.includes('舊名')], [false, true], 'Y-4 沒存就重算後重新讀取 → 匯出不會出現沒存的名稱（後端那份草稿不原樣放出來）'); }

  console.log('── Z 過期、重算失敗、衝突 ──');
  { const { s, p } = await open();
    const real = s.post; s.post = (a, b) => { const r = real(a, b); if (a === 'payroll_month') { r.carry_stale = true; r.run = { status: 'draft' }; } return r; };
    await p.loadMonth();
    eq(await press(p), all('擋'), 'Z-1 草稿過期（carry_stale）→ 擋'); }
  { const { p } = await open(); p.type('E1', 'add', 0, undefined, 800); p.__fail = { payroll_calc: { ok: false, error: 'busy', message: '忙碌' } }; await p.saveAtt();
    eq(await press(p), all('擋'), 'Z-2 存檔成功、存後重算失敗 → 擋'); }
  { const { p } = await open(); p.__fail = { payroll_calc: { ok: false, error: 'busy', message: '忙碌' } }; await p.doCalc();
    eq(await press(p), all('放行'), 'Z-3 沒改任何東西、重新計算被拒 → 放行（畫面上是存好的那份）');
    p.type('E1', 'add', 0, '沒存的新名'); await p.doCalc();
    eq(await press(p), all('擋'), 'Z-4 改了沒存、重新計算被拒 → 擋'); }
  for (const act of ['重新計算', '儲存工時']) {
    const { s, p } = await open();
    const other = browser(s, '2026-12'); await other.loadMonth(); other.type('E1', 'add', 0, '別人改的', 1); await other.saveAtt();
    p.type('E1', 'add', 0, '沒存的新名'); if (act === '重新計算') await p.doCalc(); else await p.saveAtt();
    eq(await press(p), all('擋'), 'Z-5 別人先改過、這頁' + act + '撞衝突 → 擋');
  }
  finished = true;
  console.log('\n' + pass + ' 通過，' + fail + ' 失敗');
  if (fail) process.exitCode = 1;
})().catch((e) => { finished = true; console.error(e); process.exitCode = 1; });
