/* 集團總覽的欄名（2026-12-22）：total_cost＝薪資費用＋公司負擔，沒有加減跨店支援，欄名叫「本店付出」並註明「未含跨店支援」，
 * 避免跟儀表板 2026-11 起含支援加減的「人事總成本」混淆。只改字，各欄數字與順序不變。全部虛構資料。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
let pass = 0, fail = 0;
const eq = (g, w, n) => { const c = JSON.stringify(g) === JSON.stringify(w); c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c ? '' : '  ' + JSON.stringify({ got: g, want: w }))); };

const section = (H.match(/<section class="panel" id="p-group">[\s\S]*?<\/section>/) || [''])[0];
const hint = section.match(/<p class="hint" data-short="([^"]*)">([\s\S]*?)<\/p>/) || ['', '', ''];
eq(hint[1], '各門市當月人事成本並列與合計；本店付出未含跨店支援。', '收合時看得到的短說明有註明未含跨店支援');
eq(hint[2].includes('本店付出＝薪資費用＋公司負擔，未含跨店支援；2026 年 11 月起，含支援加減的數字請看儀表板。'), true, '完整說明寫清楚算法與去哪裡看含支援的數字');

const i = H.indexOf('function renderGroup('), j = H.indexOf('\n}\n', i);
const els = { groupBody: { innerHTML: '' }, groupYm: { textContent: '' } };
const ctx = { $: (id) => els[id], esc: (s) => String(s), nf: (v) => Math.round(Number(v) || 0).toLocaleString('en-US'), n: (v) => Number(v) || 0, r2: (v) => Math.round(v * 100) / 100, COST_LIVE_TAG: '' };
vm.createContext(ctx);
vm.runInContext(H.slice(i, j + 2), ctx);
ctx.renderGroup({ ym: '2026-11',
  rows: [{ store: 'AAA', name: '測試一店', has: true, people: 3, hours: 400, overtime: 1100, bonus: 1200, salary_cost: 101000, company: 9000, total_cost: 110000, net: 98000, status: 'final' },
         { store: 'BBB', name: '測試二店', has: false, company: 500 }],
  sum: { people: 3, hours: 400, overtime: 1100, bonus: 1200, salary_cost: 101000, company: 9500, total_cost: 110500, net: 98000 } });
const T = els.groupBody.innerHTML;
const text = (s) => s.replace(/<[^>]+>/g, '').trim();
const cells = (tr) => [...tr.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((m) => text(m[1]));
const trs = [...T.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => cells(m[1]));
eq(trs[0], ['門市', '人數', '總工時', '加班費', '獎金', '薪資費用', '公司負擔', '本店付出未含跨店支援', '實付', '狀態'], '表頭：第 8 欄叫本店付出並註明未含跨店支援');
eq(trs[1].slice(1, 9), ['3', '400', '1,100', '1,200', '101,000', '9,000', '110,000', '98,000'], '門市列數字照 total_cost 等欄位');
eq(trs[3], ['合計 2 店', '3', '400', '1,100', '1,200', '101,000', '9,500', '110,500', '98,000', ''], '合計列數字照 sum');
eq((section + T).includes('人事總成本'), false, '集團總覽分頁不再出現「人事總成本」');

console.log(`\n${pass} 通過、${fail} 失敗`);
process.exit(fail ? 1 : 0);
