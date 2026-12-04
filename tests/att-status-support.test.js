/* 出勤紀錄表狀態欄「支援 ○○店 4H」（2026-12-04 主管）。後端 payAttSupport_（Payroll.gs）＋前端 attSupNote（payroll.html）。
 * 支援的判斷共用薪資端 paySupportAutoCore_；這裡守：誰該有、誰不該有、讀不到時不壞，以及「除了 support 欄位，整個回應與改動前逐位元相同」。全部虛構資料。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const CODE = read('apps-script/Code.gs'), NEW = read('apps-script/Payroll.gs'), OLD = require('./helpers/strip-att-support')(NEW);
let pass = 0, fail = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${n}${ok ? '' : ': ' + JSON.stringify(got) + ' ← 應為 ' + JSON.stringify(want)}`); };
const J = x => JSON.parse(JSON.stringify(x));
const S = (code, name, id, g) => ({ code, name, clock_ss_id: id, active: 'true', support_group: g });
const A = (date, emp_id, h, o) => Object.assign({ date, emp_id, name: emp_id, periods: h ? '10:00-18:00' : '', approved_hours: h, status_text: '正常', manager_name: 'M', entered_at: date + 'T22:00:00+08:00' }, o);
const X = (emp_no, pay_store, acct_store, emp_id, o) => Object.assign({ emp_no, pay_store, acct_store, emp_id, not_support: 'false', state: 'confirmed', acct_only: '', synced_at: '2026-12-01T00:00:00+08:00' }, o);
const R = (emp_id, name) => ({ emp_id, name, active: 'true' });
const M = (emp_id, store) => ({ emp_id, store, name: emp_id, active: 'true' });
const empty = { roster: [], approved: [], events: [], leave: [], requests: [] };
function world() {
  return {
    DB: {
      store: [S('SSLGF', '麻的小辛辣 新竹光復店', '', 'sxl'), S('SSLHQ', '小辛辣品牌辦公室', 'HQ', 'sxl'), S('HQ', '總部', 'HQ', '*'), S('CF', '央廚', 'CF', '*'), S('CF2', '央廚二', 'CF', '*'),
        S('MZTJS', '墨竹亭 金山店', 'JS', 'mzt'), S('MZTGF', '墨竹亭 光復店', 'GF', 'mzt')],
      master: [M('E1', 'MZTGF'), M('E2', 'MZTGF'), M('7', 'MZTGF'), M('E4', 'MZTGF'), M('HQ-01', 'HQ'), M('HQ-02', 'HQ'), M('HQ-02', 'SSLHQ')],   // HQ-02 兩個總部單位都有主檔：共用打卡表的單位只列自己的人（att-own-unit）
      xmap: [X('P0', 'MZTGF', 'MZTGF', 'E4'), X('P0', 'MZTGF', 'CF2', 'C4'),                       // 央廚二與央廚同一份打卡表（先讀到的是 CF2）
        X('P1', 'MZTGF', 'MZTGF', 'E1'), X('P1', 'MZTGF', 'MZTJS', 'J9'), X('P1', 'MZTGF', 'CF', 'C9'), X('P1', 'MZTGF', 'SSLGF', 'S9'),   // 去三家、工號都不同
        X('P2', 'MZTGF', 'MZTGF', 'E2'),                                                            // 沒去別家；金山剛好有同工號、同名的人
        X('P3', 'MZTGF', 'MZTGF', '007'), X('P3', 'MZTGF', 'MZTJS', 'J7', { state: 'suggested' }),  // 對照還沒確認
        X('H1', 'HQ', 'HQ', 'HQ-01'), X('H1', 'HQ', 'CF', 'HQ-01', { not_support: 'true' }),        // 總部發薪、央廚上班
        X('H2', 'HQ', 'HQ', 'HQ-02'), X('H2', 'HQ', 'CF', 'HQ-02'), X('H2', 'HQ', 'MZTJS', 'J2')],  // 有鏡像但沒標 not_support
    },
    CLOCK: {
      LOCAL: Object.assign({}, empty, { approved: [A('2026-11-05', 'S9', 3)] }),
      GF: Object.assign({}, empty, { roster: [R('E1', '甲'), R('E2', '乙'), R('7', '丙'), R('E4', '己')],
        approved: [A('2026-11-04', 'E1', 4), A('2026-11-04', 'E2', 8)],
        leave: [{ '日期': '2026-11-04', '姓名': '甲', '假別': '補休', '時數': 4 }] }),
      JS: Object.assign({}, empty, { roster: [R('E2', '乙'), R('J9', '甲')],
        approved: [A('2026-11-04', 'J9', 2), A('2026-11-04', 'J9', 4, { entered_at: '2026-11-04T23:00:00+08:00' }), A('2026-11-05', 'J9', 0), A('2026-10-31', 'J9', 8), A('2026-12-01', 'J9', 8),
          A('2026-11-04', 'E2', 8), A('2026-11-04', 'J7', 8), A('2026-11-06', 'J2', 5)] }),
      CF: Object.assign({}, empty, { approved: [A('2026-11-04', 'C9', 1.5), A('2026-11-10', 'C9', 8, { periods: '', status_text: '出差' }), A('2026-11-07', 'C4', 2),
        A('2026-11-03', 'HQ-01', 8), A('2026-11-03', 'HQ-02', 8)] }),
      HQ: Object.assign({}, empty, { roster: [R('HQ-01', '丁'), R('HQ-02', '戊')],
        approved: [A('2026-11-03', 'HQ-01', 8, { mirror_src: 'CF' }), A('2026-11-03', 'HQ-02', 8, { mirror_src: 'CF' })] }),
    },
  };
}
function run(src, w, body, broken) {
  const log = [];
  const sb = { console, Logger: { log() {} }, SpreadsheetApp: { getActive: () => null, openById: () => null },
    Utilities: { formatDate: d => d.toISOString() }, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) } };
  vm.createContext(sb); vm.runInContext(CODE + '\n' + src, sb);
  Object.assign(sb, { __W: J(w), __L: log, __B: broken || [] });
  vm.runInContext(`
    payClockRead = function (s, sheet) {
      var c = payStore(s), row = __W.DB.store.filter(function (x) { return x.code === c; })[0];
      var id = (row && row.clock_ss_id) || 'LOCAL';
      __L.push(id + '|' + sheet);
      if (__B.includes(id)) throw new Error('開不起來');
      return (__W.CLOCK[id] || {})[sheet] || [];
    };
    payRead = function (k) { if (__B.includes(k)) throw new Error('讀不到'); return __W.DB[k] || []; };
    checkAdmin = function () { return true; }; nowTaipeiIso = function () { return 'T'; }; todayTaipeiStr = function () { return '2026-12-04'; };`, sb);
  const r = J(sb.handlePayrollAttendanceExport(Object.assign({ ym: '2026-11', store: 'MZTGF' }, body)));
  if (!r.ok) throw new Error(JSON.stringify(r));
  Object.defineProperty(r, 'log', { value: log, enumerable: false });
  return r;
}
const sup = (r, emp) => { const o = {}; r.employees.find(e => e.emp_id === emp).days.forEach(d => { if (d.support) o[d.date.slice(5)] = d.support; }); return o; };

console.log('══ 後端：誰有支援時數 ══');
const g = run(NEW, world());
chk('去別單位：工號不同照打卡對照認人；同日兩家都列；取最新核定；跨月、0 小時不列；跨品牌也列；整天出差標 trip', sup(g, 'E1'), {
  '11-04': [{ name: '墨竹亭 金山店', hours: 4 }, { name: '央廚', hours: 1.5 }], '11-05': [{ name: '麻的小辛辣 新竹光復店', hours: 3 }], '11-10': [{ name: '央廚', hours: 8, trip: true }] });
chk('別家剛好有同工號、同名的人：不算到他頭上', sup(g, 'E2'), {});
chk('對照還沒確認：不列', sup(g, '7'), {});
chk('兩個單位代碼共用一份打卡表：照列', sup(g, 'E4'), { '11-07': [{ name: '央廚二', hours: 2 }] });
const h = run(NEW, world(), { store: 'HQ' });
chk('總部發薪、央廚上班（not_support）：不是支援', sup(h, 'HQ-01'), {});
chk('央廚那天已鏡像進總部：不重複列；真的去別店那天照列', sup(h, 'HQ-02'), { '11-06': [{ name: '墨竹亭 金山店', hours: 5 }] });
const js = run(NEW, world(), { store: 'MZTJS' });
chk('在被支援單位匯出：就是那邊的核定時數，不另標支援、不帶出他原單位的資料', [sup(js, 'J9'), js.employees.find(e => e.emp_id === 'J9').days[3].approved_hours], [{}, 4]);
chk('別家只讀 approved、每家一次（不讀打卡事件）', g.log.filter(x => !x.startsWith('GF|')).sort(), ['CF|approved', 'JS|approved', 'LOCAL|approved']);
chk('共用總部打卡表的品牌辦公室：不會把總部的人算成支援', sup(run(NEW, world(), { store: 'SSLHQ' }), 'HQ-02'), {});

console.log('══ 純顯示：其他欄位與改動前逐位元相同 ══');
const strip = r => JSON.stringify(r, (k, v) => (k === 'support' || k === 'support_partial') ? undefined : v);
for (const store of ['MZTGF', 'HQ', 'MZTJS', 'SSLGF', 'SSLHQ']) chk(store + '：去掉 support 後＝改動前', strip(run(NEW, world(), { store })) === strip(run(OLD, world(), { store })), true);
chk('（對照）改動前真的沒有 support、這一版真的有', [/"support"/.test(JSON.stringify(run(OLD, world()))), /"support"/.test(JSON.stringify(g))], [false, true]);
const o10 = run(NEW, world(), { ym: '2026-10' });
chk('2026-11 以前（薪資端還沒有自動帶入）：整個回應相同、不讀別家', [JSON.stringify(o10) === JSON.stringify(run(OLD, world(), { ym: '2026-10' })), o10.log.every(x => x.startsWith('GF|'))], [true, true]);

console.log('══ 讀不到：少講一句，出勤表照出 ══');
const b1 = run(NEW, world(), {}, ['JS']);
chk('金山讀不到 → 只少金山那句、其他照列、回 support_partial', [sup(b1, 'E1')['11-04'], b1.support_partial, strip(b1) === strip(g)], [[{ name: '央廚', hours: 1.5 }], true, true]);
const b2 = run(NEW, world(), {}, ['xmap']);
chk('打卡對照讀不到 → 沒有支援、表照出', [sup(b2, 'E1'), b2.support_partial, strip(b2) === strip(g)], [{}, true, true]);
const b3 = run(NEW.replace('PAY_ATT_SUP_MS_ = 20000', 'PAY_ATT_SUP_MS_ = -1'), world());
chk('讀太久 → 剩下的單位不讀，表照出', [sup(b3, 'E1'), b3.support_partial, b3.log.every(x => x.startsWith('GF|'))], [{}, true, true]);
chk('全部讀得到 → 不帶 support_partial', 'support_partial' in g, false);

console.log('══ 前端字樣 ══');
const H = read('payroll.html'), f = {}; vm.createContext(f);
vm.runInContext(H.slice(H.indexOf('/* ATTX-PURE-BEGIN */'), H.indexOf('/* ATTX-PURE-END */')), f);
const st = (emp, d) => f.attDayCells(g.employees.find(e => e.emp_id === emp).days.find(x => x.date === d)).status;
chk('上班＋補休＋支援兩家', st('E1', '2026-11-04'), '正常、補休 4H、支援 墨竹亭金山店 4H、支援 央廚 1.5H');
chk('只有支援的日子', st('E1', '2026-11-05'), '支援 麻的小辛辣新竹光復店 3H');
chk('支援帳號上的整天出差不寫成支援', st('E1', '2026-11-10'), '出差 8H（記在央廚）');
chk('新畫面配舊後端：不顯示支援、不會壞', f.attDayCells(run(OLD, world()).employees.find(e => e.emp_id === 'E1').days[3]).status, '正常、補休 4H');
chk('怪資料：時數 0、空名單不寫', [f.attSupNote({ support: [{ name: 'X', hours: 0 }] }), f.attSupNote({ support: [] }), f.attSupNote({})], ['', '', '']);
console.log(`\n${fail ? '❌' : '✅'} ${pass} 通過／${fail} 失敗`); process.exit(fail ? 1 : 0);
