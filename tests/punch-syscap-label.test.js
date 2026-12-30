/* 打卡紀錄分頁的「系統補下班卡」標示（2026-12-30 主管：忘打下班卡、由系統補的日子，狀態只寫「正常」看不出來）。
 * 只加字，時數與金額不動。後端守：只有 source=system_cap 的卡多帶 sys；前端守：標示只在狀態欄、不把「正常」變紅、舊回應畫面不變。
 * 前後端都抽真檔實跑，資料全部虛構。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${n}${ok ? '' : ': ' + JSON.stringify(got) + ' ← 應為 ' + JSON.stringify(want)}`); };

// ── 前端：抽出 renderPunch 整支函式 ──
const H = read('payroll.html');
const a = H.indexOf('function renderPunch(r){'), b = H.indexOf('\n}\n', a) + 3;
function statusCell(row) {
  const box = { innerHTML: '' };
  const sb = { String, box };
  vm.createContext(sb);
  vm.runInContext('const esc=s=>String(s==null?"":s), r2=n=>n, ym=()=>"2026-12", punchSyncWho=()=>{}, $=id=>id==="punchBody"?box:{};' + H.slice(a, b), sb);
  sb.renderPunch({ rows: [Object.assign({ date: '2026-12-27', name: '甲一', approved_hours: 10, periods: '12:00-22:00', manager_name: '主管' }, row)] });
  const cells = [...box.innerHTML.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1]);
  return cells[5];   // 第 6 欄＝狀態
}
const IN = { time: '12:00', type: 'in', status: 'ok' }, OUT = { time: '22:00', type: 'out', status: 'ok' };
const SYS = Object.assign({ sys: true }, OUT), TAG = '<span class="tag ft">系統補下班卡</span>';

chk('1 系統補卡＋正常：正常後面加標示、沒有變紅', statusCell({ status_text: '正常', punches: [IN, SYS] }), '<span class="">正常</span> ' + TAG);
chk('1 系統補卡＋狀態空白：只顯示標示（不留「—」）', statusCell({ status_text: '', punches: [IN, SYS] }), TAG);
chk('1 系統補卡＋遲到：遲到照舊紅字，標示不在紅字裡', statusCell({ status_text: '遲到5分', punches: [IN, SYS] }), '<span class="bad">遲到5分</span> ' + TAG);
chk('2 第一段下班忘刷卡、沒有系統補卡：跟改前一樣', statusCell({ status_text: '第一段下班忘刷卡', punches: [IN, OUT] }), '<span class="bad">第一段下班忘刷卡</span>');
chk('3 舊後端的回應（沒有 sys 欄位）：正常', statusCell({ status_text: '正常', punches: [IN, OUT] }), '<span class="">正常</span>');
chk('3 舊後端的回應：狀態空白仍是「—」', statusCell({ status_text: '', punches: [IN, OUT] }), '—');
chk('3 當天沒有任何打卡', statusCell({ status_text: '', punches: [] }), '—');
chk('系統卡被擋（status 不是 ok）：不標', statusCell({ status_text: '', punches: [IN, Object.assign({}, SYS, { status: 'rejected_duplicate' })] }), '—');

// ── 後端：handlePayrollPunch 帶出系統補卡標記 ──
const E = (emp_id, ts, type, source, status) => Object.assign({ emp_id, ts: ts + ':00+08:00', type, status: status || 'ok', within_range: 'true', distance_m: 5 }, source === undefined ? {} : { source });
const sb = { console, Logger: { log() {} }, SpreadsheetApp: { getActive: () => null, openById: () => null },
  Utilities: { formatDate: d => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 19) + '+08:00' }, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) } };
vm.createContext(sb); vm.runInContext(read('apps-script/Code.gs') + '\n' + read('apps-script/Payroll.gs'), sb);
sb.__EV = [E('G1', '2026-12-27T12:00', 'in', ''), E('G1', '2026-12-27T22:00', 'out', 'system_cap'),
  E('G2', '2026-12-27T12:00', 'in'), E('G2', '2026-12-27T20:00', 'out', 'mini')];
vm.runInContext(`
  payClockRead = function (s, sheet) { return sheet === 'events' ? __EV : []; };
  payRead = function () { return []; }; payHasClock = function () { return true; }; payAttOwnUnit_ = function () { return null; };
  checkAdmin = function () { return true; }; todayTaipeiStr = function () { return '2026-12-30'; };`, sb);
const r = JSON.parse(JSON.stringify(vm.runInContext('handlePayrollPunch', sb)({ ym: '2026-12', store: 'SSLGF' })));
const P = id => r.rows.find(x => x.emp_id === id).punches;
chk('4 系統補的下班卡帶 sys', P('G1')[1], { time: '22:00', type: 'out', status: 'ok', within: 'true', dist: 5, sys: true });
chk('4 同一天的上班卡不帶', 'sys' in P('G1')[0], false);
chk('4 一般卡（沒有 source 欄、mini 寫入）都不帶', P('G2').map(p => 'sys' in p), [false, false]);
chk('4 回應裡不帶 source 原值', /source|system_cap|"mini"/.test(JSON.stringify(r)), false);

console.log(`\n${fail ? '❌' : '✅'} ${pass} 通過／${fail} 失敗`); process.exit(fail ? 1 : 0);
