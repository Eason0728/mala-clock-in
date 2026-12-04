/* 出勤紀錄表只列這個單位的同仁（2026-12-04 主管）。HQ／MZTHQ／SSLHQ 共用同一份總部打卡表，匯出時只列「這個月算在這個單位薪資」的人。
 * 守：共用的單位怎麼分人、分不出來的人去哪、權限受限的人看不到別單位、主檔讀不到怎麼回，以及「沒有共用打卡表的門市，回應與改動前逐位元相同」。全部虛構資料。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const CODE = read('apps-script/Code.gs'), NEW = read('apps-script/Payroll.gs'), OLD = require('./helpers/strip-att-own-unit')(NEW);
let pass = 0, fail = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${n}${ok ? '' : ': ' + JSON.stringify(got) + ' ← 應為 ' + JSON.stringify(want)}`); };
const J = x => JSON.parse(JSON.stringify(x));
const S = (code, id, o) => Object.assign({ code, name: code + '店', clock_ss_id: id, active: 'true', support_group: '*' }, o);
const M = (emp_id, store, active, leave_date) => ({ emp_id, store, name: emp_id, active: active === undefined ? 'true' : active, leave_date: leave_date || '' });
const X = (emp_no, pay_store, emp_id, o) => Object.assign({ emp_no, pay_store, acct_store: 'HQ', emp_id, not_support: 'false', state: 'confirmed', acct_only: '', synced_at: '2026-12-01T00:00:00+08:00' }, o);
const A = (date, emp_id, h) => ({ date, emp_id, name: emp_id, periods: '10:00-18:00', approved_hours: h, status_text: '正常', manager_name: 'M', entered_at: date + 'T22:00:00+08:00' });
const tab = (ids, approved) => ({ roster: ids.map(x => ({ emp_id: x, name: 'n' + x, active: 'true' })), approved: approved || [], events: [], leave: [], requests: [] });

function world() {
  return {
    DB: {
      store: [S('SSLGF', ''), S('HQ', 'TAB'), S('MZTHQ', 'TAB'), S('SSLHQ', 'TAB'), S('OLDHQ', 'TAB', { active: 'false' }), S('CF', 'CFTAB')],
      master: [
        M('H1', 'HQ'), M('007', 'HQ'),            // 薪資屬於總部（工號 007 在打卡表是數字 7）
        M('Z1', 'MZTHQ'),                         // 墨竹亭總部
        M('S1', 'SSLHQ'),                         // 小辛辣總部
        M('T1', 'HQ', 'false', '2026-11-15'), M('T1', 'MZTHQ'),   // 調單位：總部停用、帶最後上班日
        M('T2', 'MZTHQ', 'false'), M('T2', 'HQ'),                 // 調單位：墨竹亭總部停用、沒填日期
        M('L1', 'MZTHQ', 'false', '2026-11-20'),  // 離職
        M('L2', 'MZTHQ', 'false'),                // 停用、沒填日期、沒有別的列
        M('D1', 'MZTHQ', 'false'),                // 墨竹亭總部停用沒填日期、打卡對照說發薪在小辛辣總部（那邊沒建檔）
        M('O1', 'OLDHQ'),                         // 只在已停用的單位有主檔
        M('N1', 'CF'),                            // 別家（不共用打卡表）剛好有同工號的人
        M('C1', 'CF'), M('G1', 'SSLGF')],
      xmap: [X('P1', 'MZTHQ', 'K1'), X('P2', 'SSLHQ', 'D1'), X('P3', 'MZTHQ', 'N2', { state: 'suggested' }), X('P4', 'MZTHQ', 'N3', { acct_only: 'true' }),
        X('P5', 'MZTHQ', 'N1', { acct_store: 'CF' }),   // 別份打卡表的對照，不算
        X('P6', 'MZTHQ', 'Z1'), X('P6', 'MZTHQ', 'C9', { acct_store: 'CF' }), X('P7', 'HQ', 'H1'), X('P7', 'HQ', 'C8', { acct_store: 'CF' })],
    },
    CLOCK: {
      LOCAL: tab(['G1', 'G9'], [A('2026-11-04', 'G1', 8)]),
      CFTAB: tab(['C1', 'C9', 'C8'], [A('2026-11-05', 'C9', 3), A('2026-11-06', 'C8', 2)]),
      TAB: tab(['H1', 7, 'Z1', 'S1', 'T1', 'T2', 'L1', 'L2', 'D1', 'O1', 'K1', 'N1', 'N2', 'N3'], [A('2026-11-04', 'H1', 8), A('2026-11-04', 'Z1', 7)]),
    },
  };
}
function run(src, body, w, broken) {
  const log = [];
  const sb = { console, Logger: { log() {} }, SpreadsheetApp: { getActive: () => null, openById: () => null },
    Utilities: { formatDate: d => d.toISOString() }, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) } };
  vm.createContext(sb); vm.runInContext(CODE + '\n' + src, sb);
  Object.assign(sb, { __W: J(w || world()), __L: log, __B: broken || [] });
  vm.runInContext(`
    payClockRead = function (s, sheet) {
      var row = __W.DB.store.filter(function (x) { return x.code === payStore(s); })[0], id = (row && row.clock_ss_id) || 'LOCAL';
      __L.push(id + '|' + sheet); return (__W.CLOCK[id] || {})[sheet] || [];
    };
    payRead = function (k) { __L.push(k); if (__B.includes(k)) throw new Error('讀不到'); return __W.DB[k] || []; };
    checkAdmin = function () { return true; }; nowTaipeiIso = function () { return 'T'; }; todayTaipeiStr = function () { return '2026-12-04'; };`, sb);
  const r = J(vm.runInContext('PAYROLL_HANDLERS', sb).payroll_attendance_export(Object.assign({ ym: '2026-11', store: 'MZTHQ' }, body)));   // 走正式入口（含範圍守門）
  Object.defineProperty(r, 'log', { value: log, enumerable: false });
  return r;
}
const ids = r => r.ok ? r.employees.map(e => e.emp_id).join(' ') : r.error;
const list = (store, o, w, b) => ids(run(NEW, Object.assign({ store }, o), w, b));

console.log('══ 共用打卡表：只列這個月算在這個單位薪資的人 ══');
const UN = 'N1 N2 N3 O1';   // 分不出單位的人：沒有主檔（別家同工號不算）、對照沒確認、acct_only、只在已停用單位有主檔
const only = (s) => s.split(' ').filter(x => !UN.split(' ').includes(x)).join(' ');
chk('（對照）改動前：三個單位都列出整張打卡表', ['HQ', 'MZTHQ', 'SSLHQ'].map(s => run(OLD, { store: s }).employees.length), [14, 14, 14]);
chk('總部 11 月：自己的人＋工號前導零＋這個月調走的 T1（最後上班日 11/15）＋調來的 T2', only(list('HQ')), '7 H1 T1 T2');
chk('墨竹亭總部 11 月：自己的人＋調來的 T1＋本月離職 L1＋停用沒日期但沒別處可去的 L2＋只有對照的 K1；沒有總部的 H1、T2', only(list('MZTHQ')), 'K1 L1 L2 T1 Z1');
chk('小辛辣總部 11 月：S1＋打卡對照說發薪在這裡的 D1', only(list('SSLHQ')), 'D1 S1');
chk('12 月：T1 只在新單位；離職的 L1 沒有別的單位 → 留在原單位，不會消失', [only(list('HQ', { ym: '2026-12' })), only(list('MZTHQ', { ym: '2026-12' }))], ['7 H1 T2', 'K1 L1 L2 T1 Z1']);
chk('10 月：T1 兩邊都列（舊單位停用前的月份），不會兩邊都不見', ['HQ', 'MZTHQ'].map(s => / T1( |$)/.test(list(s, { ym: '2026-10' }))), [true, true]);
for (const ym of ['2026-10', '2026-11', '2026-12']) {
  const all = new Set(['HQ', 'MZTHQ', 'SSLHQ'].flatMap(s => list(s, { ym }).split(' ')));
  chk(ym + '：打卡表上的每一位至少出現在一個單位', run(OLD, { store: 'HQ', ym }).employees.filter(e => !all.has(e.emp_id)).map(e => e.emp_id), []);
}

console.log('══ 分不出單位的人、權限受限的人 ══');
const un = r => ids(r).split(' ').filter(x => UN.split(' ').includes(x)).join(' ');
chk('看得到全部單位（沒帶範圍／*／範圍含三個單位）：三個單位都列，不會消失',
  [un(run(NEW, {})), un(run(NEW, { scope: '*' })), un(run(NEW, { scope: ['HQ', 'MZTHQ', 'SSLHQ'] })), un(run(NEW, { store: 'SSLHQ' }))], [UN, UN, UN, UN]);
chk('只看得到墨竹亭總部：只有自己單位的人', ids(run(NEW, { scope: ['MZTHQ'] })), 'K1 L1 L2 T1 Z1');
chk('看得到其中兩個單位：一樣不給分不出來的人', un(run(NEW, { scope: ['HQ', 'MZTHQ'] })), '');
chk('範圍外的單位照舊擋', ids(run(NEW, { store: 'HQ', scope: ['MZTHQ'] })), 'scope_forbidden');
chk('指定單人：自己單位的給、別單位的跟查無此人一樣是空的（含受限的人問分不出來的人）',
  [ids(run(NEW, { emp_id: 'Z1' })), ids(run(NEW, { emp_id: 'H1' })), ids(run(NEW, { emp_id: 'NOBODY' })), ids(run(NEW, { emp_id: 'N1', scope: ['MZTHQ'] })), ids(run(OLD, { emp_id: 'H1' }))], ['Z1', '', '', '', 'H1']);

console.log('══ 主檔讀不到：講清楚，不是空表也不是全部放出 ══');
const noM = world(); noM.DB.master = [];
for (const [n, r] of [['主檔讀取失敗', run(NEW, {}, null, ['master'])], ['主檔是空的', run(NEW, {}, noM)], ['打卡對照讀取失敗', run(NEW, {}, null, ['xmap'])]])
  chk(n, [r.ok, r.error, /讀不到薪資主檔/.test(r.message), 'employees' in r], [false, 'master_unreadable', true, false]);

console.log('══ 列出來的人，內容與改動前逐位元相同（含支援時數） ══');
for (const store of ['HQ', 'MZTHQ', 'SSLHQ']) {
  const n = run(NEW, { store }), o = run(OLD, { store });
  o.employees = o.employees.filter(e => n.employees.some(x => x.emp_id === e.emp_id));
  chk(store, JSON.stringify(n) === JSON.stringify(o), true);
}
const sup = (store, emp) => run(NEW, { store }).employees.find(e => e.emp_id === emp).days.filter(d => d.support).map(d => [d.date, d.support[0].name, d.support[0].hours]);
chk('支援掛在對的人、對的日子', [sup('MZTHQ', 'Z1'), sup('HQ', 'H1'), sup('HQ', 'T2')], [[['2026-11-05', 'CF店', 3]], [['2026-11-06', 'CF店', 2]], []]);

console.log('══ 沒有共用打卡表的門市：回應逐位元相同、不多讀表；主檔壞了也照出 ══');
for (const store of ['SSLGF', 'CF']) for (const ym of ['2026-10', '2026-11']) for (const b of [[], ['master']]) for (const emp_id of ['', 'C1'])
  chk([store, ym, b, emp_id].join(' '), JSON.stringify(run(NEW, { store, ym, emp_id }, null, b)) === JSON.stringify(run(OLD, { store, ym, emp_id }, null, b)), true);
chk('10 月（不查支援）：沒讀主檔、沒讀打卡對照', run(NEW, { store: 'CF', ym: '2026-10' }).log.filter(x => x === 'master' || x === 'xmap'), []);
const one = world(); one.DB.store.forEach(s => { if (s.code === 'MZTHQ' || s.code === 'SSLHQ') s.active = 'false'; });
chk('共用的其他單位都停用了：照舊全部列出', JSON.stringify(run(NEW, { store: 'HQ' }, one)) === JSON.stringify(run(OLD, { store: 'HQ' }, one)), true);
console.log(`\n${fail ? '❌' : '✅'} ${pass} 通過／${fail} 失敗`); process.exit(fail ? 1 : 0);
