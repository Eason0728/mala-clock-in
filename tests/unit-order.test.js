/* 門市下拉固定順序（2026-12-31）：只排印出來的選項，STORE_LIST 本身不排（用索引編輯、整份存回後端）。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
let fail = 0;
const eq = (g, w, name) => { const c = JSON.stringify(g) === JSON.stringify(w); if (!c) fail++; console.log((c ? '✓ ' : '✗ ') + name + (c ? '' : '  ' + JSON.stringify({ got: g, want: w }))); };

const m = /^function unitSorted\([\s\S]*?\n}/m.exec(H);
if (!m) throw new Error('payroll.html 找不到 unitSorted');
const ctx = {}; vm.createContext(ctx); vm.runInContext(m[0] + '\nthis.f=unitSorted;', ctx);
const run = (codes) => { const list = codes.map((code) => ({ code })); const out = ctx.f(list, (s) => s.code); return { out: Array.from(out, (s) => s.code), src: list.map((s) => s.code) }; };

const ORDER = ['HQ', 'MZTHQ', 'SSLHQ', 'CF', 'MZTRG', 'MZTLZL', 'MZTGF', 'MZTJS', 'MZTWX', 'MZTMC', 'SSLGF'];
const mixed = ['NEW2', 'SSLGF', 'MZTJS', 'HQ', 'NEW1', 'MZTMC', 'CF', 'MZTWX', 'SSLHQ', 'MZTGF', 'MZTHQ', 'MZTLZL', 'MZTRG'];
const r = run(mixed);
eq(r.out, ORDER.concat(['NEW2', 'NEW1']), '總部→辦公室→央廚→門市由北到南；沒列到的照原相對順序排最後');
eq(r.src, mixed, '原陣列不動');
eq(run([' mztjs ', 'hq']).out, ['hq', ' mztjs '], '代碼比對不分大小寫、忽略前後空白');

for (const [re, name] of [
  [/unitSorted\(list,x=>x\.code\)\.map/, '支援明細門市下拉'],
  [/sel\.innerHTML=unitSorted\(STORE_LIST,s=>s\.code\)\.map/, '頁首門市下拉'],
  [/全部單位<\/option>'\+unitSorted\(STORE_LIST,s=>s\.code\)\.map/, '特休總覽單位下拉'],
  [/全部門市<\/option>'\+unitSorted\(stores,c=>c\)\.map/, '操作紀錄門市下拉'],
]) eq(re.test(H), true, name + '有套固定順序');
eq(/STORE=String\(STORE_LIST\[0\]\.code\)/.test(H), true, '預設店仍取原陣列第一家');
eq(/STORE_LIST\s*=\s*unitSorted|STORE_LIST\.sort\(/.test(H), false, 'STORE_LIST 本身沒有被排序');

console.log(fail ? `❌ ${fail} 項失敗` : '✅ 門市下拉順序');
process.exitCode = fail ? 1 : 0;
