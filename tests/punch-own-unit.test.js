/* 打卡紀錄分頁（payroll_punch）只列這個單位的同仁（2026-12-05 主管：比照出勤紀錄表）。判斷＝payAttOwnUnit_，誰屬於哪個單位由 tests/att-own-unit.test.js 守；
 * 這裡守：逐日列、總表、同仁選單三處都濾、單人查詢也濾、主檔讀不到怎麼回，以及「沒有共用打卡表的門市，回應與改動前逐位元相同」。全部虛構資料。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const CODE = read('apps-script/Code.gs'), NEW = read('apps-script/Payroll.gs'), OLD = require('./helpers/strip-att-own-unit')(NEW);
let pass = 0, fail = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${n}${ok ? '' : ': ' + JSON.stringify(got) + ' ← 應為 ' + JSON.stringify(want)}`); };
const J = x => JSON.parse(JSON.stringify(x));
const S = (code, id) => ({ code, name: code + '店', clock_ss_id: id, active: 'true' });
const M = (emp_id, store, active, leave_date) => ({ emp_id, store, name: 'n' + emp_id, active: active || 'true', leave_date: leave_date || '' });
const E = (emp_id, ts, type, status) => ({ emp_id, ts: ts + ':00+08:00', type, status: status || 'ok', within_range: 'true', distance_m: 5 });
const A = (date, emp_id, h, o) => Object.assign({ date, emp_id, name: emp_id, periods: '10:00-18:00', approved_hours: h, status_text: '遲到5分', manager_name: '主管', entered_at: date + 'T22:00:00+08:00' }, o);
const R = (emp_id, active) => ({ emp_id, name: 'n' + emp_id, active: active || 'true' });
/* 每個人都有：打卡（含一筆被擋）、核定、請假、忘刷 → 三處都會帶出他 */
const tab = ids => ({ roster: ids.map(x => R(x)), requests: [],
  events: ids.flatMap(x => [E(x, '2026-11-04T10:00', 'in'), E(x, '2026-11-04T18:00', 'out'), E(x, '2026-11-05T10:00', 'in'), E(x, '2026-11-06T10:00', 'in', 'rejected_device')]),
  approved: ids.map(x => A('2026-11-04', x, 8)), leave: ids.map(x => ({ '日期': '2026-11-07', '姓名': 'n' + x, '假別': '事假', '時數': 4 })) });
function world() {
  return { DB: { store: [S('SSLGF', ''), S('HQ', 'TAB'), S('MZTHQ', 'TAB'), S('SSLHQ', 'TAB'), S('CF', 'CFTAB')],
    master: [M('H1', 'HQ'), M('Z1', 'MZTHQ'), M('T1', 'HQ', 'false', '2026-10-15'), M('T1', 'MZTHQ'), M('T2', 'MZTHQ', 'false'), M('T2', 'HQ'), M('C1', 'CF')],
    xmap: [{ emp_no: 'P1', pay_store: 'SSLHQ', acct_store: 'HQ', emp_id: 'S9', state: 'confirmed', acct_only: '' }] },
    CLOCK: { LOCAL: tab(['G1', 'H1']), CFTAB: tab(['C1', 'Z1']), TAB: tab(['H1', 'Z1', 'T1', 'T2', 'S9', 'N1']) } };   // N1＝哪裡都查無
}
function run(src, body, w, broken) {
  const log = [];
  const sb = { console, Logger: { log() {} }, SpreadsheetApp: { getActive: () => null, openById: () => null },
    Utilities: { formatDate: d => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 19) + '+08:00' }, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) } };
  vm.createContext(sb); vm.runInContext(CODE + '\n' + src, sb);
  Object.assign(sb, { __W: J(w || world()), __L: log, __B: broken || [] });
  vm.runInContext(`
    payClockRead = function (s, sheet) {
      var row = __W.DB.store.filter(function (x) { return x.code === payStore(s); })[0], id = (row && row.clock_ss_id) || 'LOCAL';
      return (__W.CLOCK[id] || {})[sheet] || [];
    };
    payRead = function (k) { __L.push(k); if (__B.includes(k)) throw new Error('讀不到'); return __W.DB[k] || []; };
    checkAdmin = function () { return true; }; todayTaipeiStr = function () { return '2026-12-04'; };`, sb);
  const r = J(vm.runInContext('PAYROLL_HANDLERS', sb).payroll_punch(Object.assign({ ym: '2026-11', store: 'MZTHQ' }, body)));   // 走正式入口（含範圍守門）
  Object.defineProperty(r, 'log', { value: log, enumerable: false });
  return r;
}
const ids = l => [...new Set(l.map(x => x.emp_id))].sort().join(' ');
const three = r => r.ok ? [ids(r.rows), ids(r.summary), ids(r.roster)] : r.error;
const same = s => [s, s, s];

console.log('══ 共用打卡表：逐日列、總表、同仁選單都只列自己單位的人 ══');
chk('（對照）改動前：整張打卡表', three(run(OLD, {})), same('H1 N1 S9 T1 T2 Z1'));
chk('墨竹亭總部', three(run(NEW, { scope: ['MZTHQ'] })), same('T1 Z1'));
chk('總部', three(run(NEW, { store: 'HQ', scope: ['HQ'] })), same('H1 T2'));
chk('小辛辣總部（沒建主檔，看打卡對照）', three(run(NEW, { store: 'SSLHQ', scope: ['SSLHQ'] })), same('S9'));
chk('分不出單位的 N1：看得到全部單位的人才列，而且三個單位都列', ['HQ', 'MZTHQ', 'SSLHQ'].map(store => three(run(NEW, { store }))), [same('H1 N1 T2'), same('N1 T1 Z1'), same('N1 S9')]);
chk('受限的回應裡，完全找不到別單位的人（工號、姓名）', /H1|S9|N1|T2/.test(JSON.stringify(run(NEW, { scope: ['MZTHQ'] }))), false);
chk('單人查詢：自己單位的給', [ids(run(NEW, { emp_id: 'Z1' }).rows), run(NEW, { emp_id: 'Z1' }).rows.length], ['Z1', 3]);
chk('單人查詢：別單位的人跟查無此人一樣（逐日列是空的）', JSON.stringify(run(NEW, { emp_id: 'H1' })) === JSON.stringify(run(NEW, { emp_id: 'NOBODY' })), true);

console.log('══ 列出來的人，內容與改動前逐位元相同 ══');
for (const store of ['HQ', 'MZTHQ', 'SSLHQ']) {
  const n = run(NEW, { store }), o = run(OLD, { store }), keep = new Set(n.roster.map(x => x.emp_id));
  ['rows', 'summary', 'roster'].forEach(k => { o[k] = o[k].filter(x => keep.has(x.emp_id)); });
  chk(store, JSON.stringify(n) === JSON.stringify(o), true);
}
chk('總表的忘刷、遲到、請假、異常都還在', run(NEW, {}).summary.find(x => x.emp_id === 'Z1'), { emp_id: 'Z1', name: 'nZ1', hours: 8, abnormal: 1, leave_h: 4, miss: 1, late: 1, early: 0 });

console.log('══ 主檔讀不到：講清楚，不是空表也不是全部放出 ══');
const noM = world(); noM.DB.master = [];
for (const [n, r] of [['主檔讀取失敗', run(NEW, {}, null, ['master'])], ['主檔是空的', run(NEW, {}, noM)], ['打卡對照讀取失敗', run(NEW, {}, null, ['xmap'])]])
  chk(n + '（分頁顯示的是 error 這一欄，要是看得懂的中文）', [r.ok, r.error, /讀不到薪資主檔/.test(r.message), 'rows' in r || 'roster' in r || 'summary' in r], [false, '暫時讀不到薪資主檔，請稍後再試', true, false]);

console.log('══ 沒有共用打卡表的門市：回應逐位元相同、不多讀表；主檔壞了也照出 ══');
for (const store of ['SSLGF', 'CF']) for (const b of [[], ['master', 'xmap']]) for (const emp_id of ['', 'C1'])
  chk([store, b, emp_id].join(' '), JSON.stringify(run(NEW, { store, emp_id }, null, b)) === JSON.stringify(run(OLD, { store, emp_id }, null, b)), true);
chk('沒讀主檔、沒讀打卡對照', run(NEW, { store: 'CF' }).log.filter(x => x !== 'store'), []);
console.log(`\n${fail ? '❌' : '✅'} ${pass} 通過／${fail} 失敗`); process.exit(fail ? 1 : 0);
