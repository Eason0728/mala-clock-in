// 網頁版「我的薪資」（my_payslip）：同店同工號換過人時，前一位已鎖定的薪資單不給現任看（2026-12-04）。
// 判斷跟 LINE 薪資明細同一支（LineHub.gs lineHubPayRuns_）。用九店世界（真函式＋真薪資模組）跑；
// OLD 是改版前（main afb860c，正式 @361）payMyPayslipFor_ 取薪資列的原文：①證明原錯重現 ②沒有換過人的同仁新舊逐字相同 ③LINE 端逐字相同。
'use strict';
const fs = require('fs'), path = require('path');
const { buildWorld, R, H, SS } = require('./helpers/gs-world');
const { check, done, T } = H;

const SRC = fs.readFileSync(path.join(H.ROOT, 'apps-script/Payroll.gs'), 'utf8');
const cut = (name) => { const i = SRC.indexOf('function ' + name + '('), j = SRC.indexOf('\n}\n', i); return SRC.slice(i, j + 2); };
const NEW_FN = cut('payMyPayslipFor_');
const OLD_PICK = `  const run = payRead('run').filter(function (r) {
    return String(r.ym) === ym && String(r.emp_id) === String(me.emp_id) && payStore(r.store) === stMy;
  })[0];
`;
const a = NEW_FN.indexOf('  // 哪些薪資列是本人的'), b = NEW_FN.indexOf('  const annual = payAnnualInfo(');
check('0', '對得到要換掉的那一段', a > 0 && b > a, true);
const OLD = NEW_FN.slice(0, a) + OLD_PICK + NEW_FN.slice(b);

const PAYSTORES = [
  { code: 'SSLGF', name: '小辛辣 新竹光復', clock_ss_id: '', active: 'true', sort: 1, brand: 'sxl' },
  { code: 'MZTJS', name: '墨竹亭 金山', clock_ss_id: SS('mztjs'), active: 'true', sort: 3, brand: 'mzt' },
  { code: 'MZTGF', name: '墨竹亭 光復', clock_ss_id: SS('mztgf'), active: 'true', sort: 4, brand: 'mzt' },
  { code: 'SSLHQ', name: '總部甲', clock_ss_id: SS('hq'), active: 'true', sort: 6, brand: '' },
  { code: 'MZTHQ', name: '總部乙', clock_ss_id: SS('hq'), active: 'true', sort: 7, brand: '' },
];
const MH = ['emp_id', 'name', 'is_full_time', 'base', 'hire_date', 'active', 'store'];
const RH = ['ym', 'emp_id', 'name', 'is_full_time', 'gross', 'deduction', 'net', 'status', 'store'];
const IH = ['ym', 'emp_id', 'item_type', 'item_key', 'item_label', 'qty', 'rate', 'amount', 'source', 'memo', 'store'];
const M = (emp_id, name, store, active, ft) => ({ emp_id, name, store, active: active !== false, is_full_time: ft !== false, base: 30000, hire_date: '2024-01-01' });
const run = (ym, emp_id, name, store, net, status) => ({ ym, emp_id, name, store, net, gross: net, deduction: 0, is_full_time: true, status: status || 'final' });
const acc = (emp_id, name, o) => R(Object.assign({ emp_id, name, key: 'K-' + emp_id, line_user_id: 'U1' }, o));

/** o: rosters, master, runs, runHead（薪資列的欄位）；old＝改版前 */
function world(o, old) {
  const w = buildWorld({ now: T('2026-12-04T10:00:00'), payroll: true, payStores: PAYSTORES, rosters: o.rosters });
  const put = (nm, h, rows) => w.addSheet('', nm, [h].concat((rows || []).map((r) => h.map((k) => (r[k] === undefined ? '' : r[k])))));
  put('payroll_master', MH, o.master);
  put('payroll_run', o.runHead || RH, o.runs);
  put('payroll_item', IH, (o.runs || []).map((r) => ({ ym: r.ym, emp_id: r.emp_id, store: r.store, item_type: 'earning', item_key: 'base', item_label: '底薪', amount: r.net })));
  if (old) w.hub.run(OLD);
  w.slip = (key, ym) => w.hubPost({ action: 'my_payslip', key, ym });
  return w;
}
const net = (j) => (j && j.ready ? j.result.net : null);
const G = (o) => Object.assign({ rosters: { mztgf: [acc('G04', '測試甲')] }, master: [M('G04', '測試甲', 'MZTGF')] }, o);
const g = (ym, name, n, st) => run(ym, 'G04', name, 'MZTGF', n, st);

console.log('════ 1. 原錯：同店同工號換過人，主檔已改成現任 ════');
{
  const o = G({ runs: [g('2026-10', '測試丁', 88888), g('2026-11', '測試甲', 31000), g('2026-09', '測試丁', 77777, 'draft')] });
  const old = world(o, true), w = world(o);
  check('1-舊', '改版前：現任看得到前一位 10 月的金額（重現原錯）', net(old.slip('K-G04', '2026-10')), 88888);
  const j = w.slip('K-G04', '2026-10');
  check('1-a', '改版後：前一位的月份＝「本月薪資尚未結算」，沒有金額', [j.ok, j.ready, j.message, /88888/.test(JSON.stringify(j))], [true, false, '本月薪資尚未結算', false]);
  check('1-b', '回應欄位跟「本月沒有薪資單」完全一樣', JSON.stringify(Object.assign({}, j, { ym: 'x' })), JSON.stringify(Object.assign({}, w.slip('K-G04', '2026-08'), { ym: 'x' })));
  check('1-c', '本人的 11 月照看', net(w.slip('K-G04', '2026-11')), 31000);
  const d = w.slip('K-G04', '2026-09');
  check('1-d', '前一位還沒定案的月份也不露出「結算中」', d.message, '本月薪資尚未結算');
  const k = (x) => JSON.stringify([x.leave_quota, x.comp, x.annual]);
  check('1-e', '假別額度、補休、特休照回（與改版前同一份）', k(j) === k(old.slip('K-G04', '2026-10')) && j.leave_quota.length > 0 && j.comp.allowed === true, true);
}

console.log('════ 2. 姓名欄的各種樣子 ════');
{
  const see = (o, ym) => net(world(G(o)).slip('K-G04', ym || '2026-11'));
  check('2-a', '薪資列姓名含全形、半形空白仍是本人', see({ runs: [g('2026-11', '測試　甲 ', 31000)] }), 31000);
  check('2-b', '名冊與主檔的姓名含空白仍是本人', net(world({ rosters: { mztgf: [acc('G04', '測試　甲')] }, master: [M('G04', '測 試甲', 'MZTGF')], runs: [g('2026-11', '測試甲', 31000)] }).slip('K-G04', '2026-11')), 31000);
  check('2-c', '薪資列沒有姓名：有主檔看得到', see({ runs: [g('2026-11', '', 31000)] }), 31000);
  check('2-d', '薪資列沒有姓名、也沒有主檔：看不到', see({ master: [], runs: [g('2026-11', '', 31000)] }), null);
  const noName = RH.filter((h) => h !== 'name');
  check('2-e', '薪資表沒有姓名欄：有主檔看得到', see({ runHead: noName, runs: [g('2026-11', '測試甲', 31000)] }), 31000);
  check('2-f', '沒有主檔、薪資列是本人的姓名：看得到', see({ master: [], runs: [g('2026-11', '測試甲', 31000)] }), 31000);
}

console.log('════ 3. 跨店同號、離職 ════');
{
  const o = { rosters: { mztjs: [acc('E01', '測試甲')], mztgf: [R({ emp_id: 'E01', name: '測試丙', key: 'K-丙', line_user_id: 'U3' })] },
    master: [M('E01', '測試甲', 'MZTJS'), M('E01', '測試丙', 'MZTGF')], runs: [run('2026-11', 'E01', '測試丙', 'MZTGF', 99999), run('2026-11', 'E01', '測試甲', 'MZTJS', 31000)] };
  const w = world(o);
  check('3-a', '別店同工號：各看各的', [net(w.slip('K-E01', '2026-11')), net(w.slip('K-丙', '2026-11'))], [31000, 99999]);
  // 停用的舊帳號、同工號已給別人（主檔是新的人）：舊持有人用舊連結看不到新持有人的
  const h = { rosters: { mztgf: [acc('G04', '測試甲', { active: 'FALSE', removed_at: '2026-11-25T10:00:00+08:00' })] }, master: [M('G04', '測試丁', 'MZTGF')], runs: [g('2026-11', '測試丁', 88888), g('2026-10', '測試甲', 30000)] };
  check('3-b', '離職 60 天內、工號給了別人：改版前看得到新的人（重現）', net(world(h, true).slip('K-G04', '2026-11')), 88888);
  check('3-c', '改版後看不到新的人，自己的 10 月照看', [net(world(h).slip('K-G04', '2026-11')), net(world(h).slip('K-G04', '2026-10'))], [null, 30000]);
  const left = (d) => world(G({ rosters: { mztgf: [acc('G04', '測試甲', { active: 'FALSE', removed_at: d })] }, runs: [g('2026-11', '測試甲', 31000)] })).slip('K-G04', '2026-11');
  check('3-d', '離職 60 天內看得到、超過就關', [net(left('2026-10-10T10:00:00+08:00')), left('2026-09-01T10:00:00+08:00').error], [31000, 'left_expired']);
  check('3-e', '金鑰不對', world(o).slip('K-沒有這把', '2026-11').error, 'unauthorized');
}

console.log('════ 4. 沒換過人的同仁：回應逐字相同；LINE 端跟 @361 逐字相同 ════');
{
  const masters = { '使用中正職': [M('G04', '測試甲', 'MZTGF')], '計時': [M('G04', '測試甲', 'MZTGF', true, false)], '停用主檔': [M('G04', '測試甲', 'MZTGF', false)], '主檔在別店（同姓名）': [M('G04', '測試甲', 'MZTJS')], '沒有主檔': [] };
  const people = { 在職: {}, '離職 60 天內': { active: 'FALSE', removed_at: '2026-11-10T10:00:00+08:00' } };
  const runSets = { 已定案: ['final', 'final'], 草稿: ['draft', 'final'], 沒有: null };
  let n = 0, bad = [], badLine = [];
  Object.keys(masters).forEach((mk) => Object.keys(people).forEach((pk) => Object.keys(runSets).forEach((rk) => {
    const st = masters[mk].length ? masters[mk][0].store : 'MZTGF', s = runSets[rk];
    const o = { rosters: { mztgf: [acc('G04', '測試甲', people[pk])] }, master: masters[mk],
      runs: s ? [run('2026-12', 'G04', '測試甲', st, 33000, s[0]), run('2026-11', 'G04', '測試甲', st, 31000, s[1])] : [] };
    const x = world(o, true), y = world(o);
    const web = (w) => JSON.stringify(['2026-12', '2026-11', '2026-10', undefined].map((ym) => w.slip('K-G04', ym)));
    n++; if (web(x) !== web(y)) bad.push(mk + '／' + pk + '／' + rk);
    if (line(x) !== line(y)) badLine.push(mk + '／' + pk + '／' + rk);
  })));
  check('4-a', n + ' 種組合 × 4 個月份，網頁版新舊回應逐字相同', bad, []);
  check('4-b', n + ' 種組合，LINE 端（薪資卡、各月份、申請頁、額度、假別卡、補休帳）新舊逐字相同', badLine, []);
  // 換過人的情境：LINE 端也逐字相同
  const o = G({ runs: [g('2026-12', '測試丁', 66666), g('2026-11', '測試丁', 88888), g('2026-10', '測試甲', 30000)] });
  check('4-c', '換過人的情境，LINE 端新舊逐字相同，且看不到前一位的', [line(world(o, true)) === line(world(o)), /66,666|88,888|66666|88888/.test(line(world(o)))], [true, false]);
}
function line(w) {
  const call = (f) => { w.hub.run('PAY_READ_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {};'); return w.hub.run('JSON.stringify(' + f + ')'); };
  return JSON.stringify([call('lineHubPayCard_("U1")'), call('lineHubPayCard_("U1","2026-12")'), call('lineHubPayCard_("U1","2026-11")'), call('lineHubPayCard_("U1","2026-10")'),
    call('lineHubPayMessage_("U1")'), call('lineHubPayText_("U1")'), call('lineHubLeaveCard_("U1")'), call('lineHubCompFor_("U1")'),
    w.hubPost({ action: 'line_hub_req_init', id_token: 'TOK_U1' }), w.hubPost({ action: 'line_hub_req_quota', id_token: 'TOK_U1' })]);
}

console.log('════ 5. 判斷只有一份 ════');
{
  const w = world(G({ runs: [g('2026-11', '測試甲', 31000)] }));
  w.hub.run('lineHubPayRuns_ = function () { return []; };');
  check('5-a', 'LINE 的判斷說不是本人 → 網頁版也看不到（同一支函式）', net(w.slip('K-G04', '2026-11')), null);
  w.hub.run('lineHubPayRuns_ = undefined;');
  check('5-b', '沒部署 LineHub 的環境：照舊只看工號與門市', net(w.slip('K-G04', '2026-11')), 31000);
}
done();
