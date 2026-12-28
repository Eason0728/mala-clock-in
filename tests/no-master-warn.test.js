// node tests/no-master-warn.test.js —— 「薪資計算」頁提醒：本月在本店打卡／在職、卻沒有薪資主檔的人（2026-12-28）。
// 薪資只算主檔裡的人，沒主檔＝靜默漏發。這個改動只加提醒：後端是獨立的唯讀動作 payroll_no_master，
// payroll_month、金額、名單、鎖定條件一律不變（第 3 段對拆改版前的 Payroll.gs）。全部假資料、假姓名。
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const { load, ftEmp, ptEmp } = require('./helpers/payroll-vm');
const ROOT = path.join(__dirname, '..');
const KEY = 'test-admin-key', ST = 'SSLGF';
const BASE_COMMIT = 'daf41fb';   // 加提醒之前的 main

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '｜實際 ' + g + '｜要 ' + w); }
};
const J = (x) => JSON.parse(JSON.stringify(x));

const STORES = [
  { code: 'SSLGF', name: '甲店', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' },
  { code: 'CF', name: '乙廚', clock_ss_id: 'ck-cf', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'HQ', name: '丙總部', clock_ss_id: 'ck-cf', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'MZTJS', name: '丁店', clock_ss_id: 'ck-js', emp_prefix: 'JS', active: 'true', support_group: 'mzt' },
];
const ap = (date, emp, name, h) => ({ date: date, emp_id: emp, name: name, periods: '09:00-17:00', approved_hours: h, status_text: '正常', manager_name: 'x', entered_at: date + 'T20:00:00+08:00' });
const ev = (date, emp, name, type) => ({ ts: date + 'T' + (type === 'in' ? '09:00:00' : '17:00:00') + '+08:00', emp_id: emp, name: name, type: type });
const ro = (id, name, active) => ({ emp_id: id, name: name, active: active !== false });
const X = (no, pay, acct, id, more) => Object.assign({ emp_no: no, pay_store: pay, acct_store: acct, emp_id: id, state: 'confirmed', not_support: 'false', synced_at: '2026-11-05' }, more || {});

function world(o) {
  o = o || {};
  const data = {
    master: J(o.master || []), store: J(o.store || STORES), xmap: J(o.xmap || []),
    holiday: [{ ym: '2026-10', red_days: 8, note: '', dates: '', store: '' }, { ym: '2026-11', red_days: 10, note: '', dates: '', store: '' }],
    config: [], run: J(o.run || []), item: [], input: [], bonus: [], audit: [], leave_type: [], leave_span: [], leave_event: [], cost_snapshot: [],
  };
  const sheets = (x) => Object.assign({ roster: [], approved: [], events: [], leave: [], requests: [] }, x || {});
  const clock = { SSLGF: sheets(o.gf), CF: sheets(o.cf), HQ: sheets(o.cf), MZTJS: sheets(o.js) };
  const S = load({ data: data, clock: clock, today: o.today || '2026-12-05', payrollSrc: o.src });
  // 班表查不到會擋 11 月的鎖定；班表不是這支測試的主題，新舊版一律代掉，讓鎖定那條路真的走完
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; currentYmTaipei = function () { return __TODAY.slice(0, 7); };
    payReadNoCreate_ = function (kind) { return (__DATA[kind] || []).map(function (r) { return Object.assign({}, r); }); };
    paySchedMissingAll_ = function () { return []; };`, S);
  S.post = (fn, body) => J(S.call(fn, Object.assign({ admin_key: KEY }, body)));
  return S;
}
const month = (S, store, ym) => S.post('handlePayrollMonth', { ym: ym || '2026-11', store: store || ST });
const list = (S, store, ym) => S.post('handlePayrollNoMaster', { ym: ym || '2026-11', store: store || ST });
const ids = (r) => r.no_master.map((x) => x.emp_id).sort();
const E = (id, name, more) => ftEmp(Object.assign({ emp_id: id, name: name }, more || {}));

/* ══ 1. 後端唯讀動作 payroll_no_master ══ */
const GF = {
  roster: [ro('E01', '代號甲'), ro('E02', '代號乙'), ro('E03', '代號丙', false), ro('E04', '代號丁', false), ro('E05', '代號戊'), ro('E06', '代號己')],
  approved: [ap('2026-11-03', 'E01', '代號甲', 8), ap('2026-11-03', 'E02', '代號乙', 8), ap('2026-11-04', 'E02', '代號乙', 4.5),
    ap('2026-11-03', 'E04', '代號丁', 6), ap('2026-10-30', 'E06', '代號己', 8), ap('2026-11-07', 'E01', '代號甲', 0)],
  events: [ev('2026-11-10', 'E05', '代號戊', 'in'), ev('2026-11-10', 'E05', '代號戊', 'out'), ev('2026-11-11', 'E05', '代號戊', 'in')],
};
{
  const r = list(world({ master: [E('E01', '代號甲')], gf: GF }));
  eq([r.ok, r.ym, r.store], [true, '2026-11', ST], '1a 回應帶店與月');
  eq(ids(r), ['E02', 'E04', 'E05'], '1b 缺主檔的列出；有主檔（E01）、離職且本月沒時數（E03）、只有上月時數（E06）、在職但本月沒打卡不在後端清單');
  eq(r.no_master.find((x) => x.emp_id === 'E02'), { emp_id: 'E02', name: '代號乙', hours: 12.5, days: 0 }, '1c 依據：核定 12.5 小時');
  eq(r.no_master.find((x) => x.emp_id === 'E04').hours, 6, '1d 已離職（名冊停用）但本月有時數 → 照列');
  eq(r.no_master.find((x) => x.emp_id === 'E05'), { emp_id: 'E05', name: '代號戊', hours: 0, days: 2 }, '1e 只有打卡沒核定 → 天數');
  eq(list(world({ master: [E('E01', '代號甲'), E('E02', '代號乙'), E('E04', '代號丁'), E('E05', '代號戊')], gf: GF })).no_master, [], '1f 全部有主檔 → 空清單');
  eq(ids(list(world({ master: [E('E01', '代號甲'), E('E02', '代號乙', { active: 'false' }), E('E04', '代號丁'), E('E05', '代號戊')], gf: GF }))), [], '1g 本店主檔停用＝有主檔（由 not_in_payroll 提醒）');
}
{
  // 共用打卡表（乙廚／丙總部）：總部發薪的人在乙廚打卡不列；乙廚沒主檔的人兩邊都列、標共用
  const cf = { roster: [ro('HQ-01', '代號總'), ro('CF14', '代號廚')], approved: [ap('2026-11-03', 'HQ-01', '代號總', 8), ap('2026-11-03', 'CF14', '代號廚', 8)] };
  const m = [E('HQ-01', '代號總', { store: 'HQ' })];
  const r = list(world({ master: m, cf: cf }), 'CF');
  eq(r.no_master, [{ emp_id: 'CF14', name: '代號廚', hours: 8, days: 0, shared: ['HQ'] }], '1h 乙廚頁：總部主檔的人不列');
  eq(ids(list(world({ master: m.concat(E('CF14', '代號廚', { store: 'CF' })), cf: cf }), 'HQ')), [], '1i 總部頁：乙廚有主檔的人不列');
}
{
  // 跨店支援
  const js = { roster: [ro('JS01', '代號支')], approved: [ap('2026-11-03', 'JS01', '代號支', 8)] };
  const home = E('G07', '代號支', { store: 'SSLGF' });
  const x = [X('D1', 'SSLGF', 'SSLGF', 'G07'), X('D1', 'SSLGF', 'MZTJS', 'JS01')];
  const r1 = list(world({ master: [home], js: js, xmap: x }), 'MZTJS');
  eq(r1.no_master, [{ emp_id: 'JS01', name: '代號支', hours: 8, days: 0, pay_store: 'SSLGF', cross: true, same_name: ['SSLGF'] }], '1j 跨品牌支援、本店沒主檔 → 照列（本店發薪）');
  const gfCf = { roster: [ro('E09', '代號援')], approved: [ap('2026-11-03', 'E09', '代號援', 8)] };
  const x2 = [X('D2', 'CF', 'CF', 'CF09'), X('D2', 'CF', 'SSLGF', 'E09')];
  eq(ids(list(world({ master: [E('CF09', '代號援', { store: 'CF' })], gf: gfCf, xmap: x2 }))), [], '1k 同組支援、打卡對照到的發薪店有主檔 → 不列');
  const r3 = list(world({ master: [], gf: gfCf, xmap: x2 }));
  eq([r3.no_master[0].pay_store, !!r3.no_master[0].cross], ['CF', false], '1l 對照到發薪店、但那邊沒主檔 → 列出並帶發薪店');
  eq(ids(list(world({ master: [E('E09', '代號援', { store: 'CF' })], gf: gfCf }))), [], '1m 同組別店同編號同姓名 → 不列');
  const r4 = list(world({ master: [E('CF09', '代號援', { store: 'CF' })], gf: gfCf }));
  eq(r4.no_master[0].same_name, ['CF'], '1n 沒對照、別店同名不同編號 → 列出並標同名');
  eq(ids(list(world({ master: [E('E09', '別人', { store: 'CF' })], gf: gfCf }))), ['E09'], '1o 別店同編號但不同姓名 → 照列');
  eq(ids(list(world({ master: [E('CF09', '代號援', { store: 'CF', active: 'false', leave_date: '2026-09-30' })], gf: gfCf, xmap: x2 }))), ['E09'], '1p 發薪店主檔在本月前已離職 → 照列');
}
{
  // 主檔工號＝前綴＋打卡編號
  const js = { roster: [ro('05', '代號前')], approved: [ap('2026-11-03', '05', '代號前', 8)] };
  eq(ids(list(world({ master: [E('JS05', '代號前', { store: 'MZTJS' })], js: js }), 'MZTJS')), [], '1q 前綴工號算有主檔');
}
{
  // 月中草稿：只看到昨天；已鎖定看整月
  const gf = { roster: [ro('E02', '代號乙')], approved: [ap('2026-11-20', 'E02', '代號乙', 8)] };
  eq(ids(list(world({ master: [], gf: gf, today: '2026-11-10' }))), [], '1r 月中：截止日之後的不算');
  eq(ids(list(world({ master: [], gf: gf, today: '2026-11-25' }))), ['E02'], '1s 月中：截止日之前的照列');
  const locked = [{ ym: '2026-11', store: ST, emp_id: 'E99', status: 'final' }];
  eq(ids(list(world({ master: [], gf: gf, today: '2026-11-10', run: locked }))), ['E02'], '1t 已鎖定的月份看整月');
}
{
  // 檢查本身壞掉要講出來，而且不影響 payroll_month
  const S = world({ master: [] });
  vm.runInContext('payNoMaster_ = function () { throw new Error("x"); };', S);
  eq(list(S), { ok: false, error: 'no_master_read_failed' }, '1u 檢查失敗 → ok:false，不回清單');
  const r = month(S);
  eq([r.ok, 'no_master' in r, 'no_master_error' in r], [true, false, false], '1v 開頁回應不帶任何本功能欄位');
}
{
  // 權限＝payroll_month；唯讀
  const S = world({ master: [], gf: GF });
  eq(S.post('handlePayrollNoMaster', { ym: '2026-11', store: ST, admin_key: 'wrong' }), { ok: false, error: 'unauthorized' }, '1w 金鑰錯 → unauthorized');
  eq(S.post('handlePayrollNoMaster', { ym: '2026-1', store: ST }), { ok: false, error: 'bad_ym' }, '1x 月份格式');
  const handlers = vm.runInContext('PAYROLL_HANDLERS', S);
  const gate = (action, scope, store) => {
    const body = { admin_key: KEY, ym: '2026-11', store: store };
    if (scope !== undefined) body.scope = scope;
    const r = J(handlers[action](body));
    return r.ok ? 'ok' : r.error + '/' + String(r.detail || '');
  };
  const cases = [[undefined, ST], ['*', ST], [['SSLGF'], ST], [['CF'], ST], [[], ST], ['SSLGF', ST], [['CF'], 'CF'], [['SSLGF'], '']];
  eq(cases.map((c) => gate('payroll_no_master', c[0], c[1])), cases.map((c) => gate('payroll_month', c[0], c[1])), '1y 各種負責門市範圍：放行／擋下與 payroll_month 一模一樣');
  eq(gate('payroll_no_master', ['CF'], ST).split('/')[0], 'scope_forbidden', '1z 範圍外的店擋下');
  const before = JSON.stringify(S.__DATA);
  list(S);
  eq(JSON.stringify(S.__DATA) === before, true, '1z2 呼叫後資料分頁一格都沒變');
}

/* ══ 2. 前端 ══ */
const H = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
function grab(name) {
  const i = H.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('找不到 ' + name);
  const j = H.indexOf('\n}\n', i);
  return H.slice(i, j + 3);
}
const F = {};
new Function('exports', 'const esc=s=>String(s);\n'
  + H.match(/^const syncNorm=.*$/m)[0] + '\n' + H.match(/^const SYNC_STATE=.*$/m)[0] + '\n'
  + grab('staffDiff') + grab('noMasterItems') + grab('noMasterHtml')
  + 'exports.diff=staffDiff; exports.items=noMasterItems; exports.html=noMasterHtml;')(F);
const FAIL_TEXT = /缺主檔檢查讀取失敗，請重新整理/;
{
  const master = [{ emp_id: 'E01', name: '代號甲', active: 'true' }, { emp_id: 'E03', name: '代號丙', active: 'false' }];
  const P = (id, name, state, more) => Object.assign({ emp_id: id, emp_no: 'D' + id, name: name, state: state, title: 'ft', unit_name: '甲店', hire_date: '2026-10-01' }, more || {});
  const roster = { staff: [P('E01', '代號甲', 'active'), P('E02', '代號乙', 'active'), P('E03', '代號丙', 'left'), P('E05', '代號新', 'active'),
    P('E07', '代號晚', 'active', { hire_date: '2026-12-01' }), P('', '代號甲', 'active'), P('', '代號無', 'active', { title: '' })], ids: {} };
  const items = F.diff(master, roster, 'SSLGF').items;
  const punch = [{ emp_id: 'E01', name: '代號甲', hours: 8, days: 0 }, { emp_id: 'E02', name: '代號乙', hours: 12.5, days: 0 }];
  const d = F.items({ master, punch, items, final: false, ym: '2026-11', flags: [] });
  eq(d.sure.map((x) => x.name), ['代號乙', '代號新', '代號無'], '2a 缺主檔者出現（打卡與名單併一列）；有主檔、已離職且無時數、下個月才到職、主檔已有同名者不出現');
  const text = F.html(d, { final: false, unit: '甲店' });
  eq([/代號乙.*?甲店.*?本月核定工時 12\.5 小時、同仁名單在職/.test(text), /代號新.*?同仁名單在職/.test(text), /按他的「帶入」/.test(text), /重新計算/.test(text), /不要用「從打卡名冊建立」/.test(text)],
    [true, true, true, true, true], '2b 人名、單位、依據、操作指引');
  eq(/還不能帶入/.test(text), true, '2c 帶不進去的寫原因');
  eq(F.html(F.items({ master: master.concat({ emp_id: 'E02', name: '代號乙', active: 'true' }), punch, items: [], final: false, ym: '2026-11' }), { final: false }), '', '2d 補建後、沒有缺漏 → 不顯示');
  const locked = F.items({ master, punch, items, final: true, ym: '2026-11' });
  eq(locked.sure.map((x) => x.name), ['代號乙'], '2e 已鎖定月份只列有打卡佐證的人');
  eq(/已鎖定的薪資沒有算到[\s\S]*解鎖本月/.test(F.html(locked, { final: true })), true, '2f 已鎖定的指引');
  const m = F.items({ master, punch: [{ emp_id: 'X1', name: '代號援', hours: 8, days: 0, same_name: ['CF'] }], items: [], final: false, ym: '2026-11' });
  eq([m.sure.length, m.maybe.length, /不要在本店建/.test(F.html(m, { final: false }))], [0, 1, true], '2g 別店同名的分開列，不叫人直接建');
  eq(FAIL_TEXT.test(F.html({ sure: [], maybe: [] }, { error: true })), true, '2h 讀取失敗要講');
  eq([FAIL_TEXT.test(F.html(d, { error: true })), /代號新/.test(F.html(d, { error: true }))], [true, true], '2i 讀取失敗但同仁名單看得出缺的人 → 名單照列、也講讀取失敗');
}

/* 另外讀清單那支（loadNoMaster）＋畫框（renderNoMaster） */
function page(post) {
  return new Function('post', `let STORE='SSLGF', YM='2026-11', NO_MASTER=[], NO_MASTER_ERR=false, NO_MASTER_KEY='', NO_MASTER_SEQ=0, MASTER_ST='SSLGF', STATUS='draft';
    const MASTER=[], STORE_LIST=[{code:'SSLGF',name:'甲店'}], SYNC_ROSTER=null, SYNC_KEY='', MSYNC=null, box={innerHTML:''};
    const ym=()=>YM, $=id=>id==='noMasterBox'?box:null, esc=s=>String(s), syncCurStore=()=>'', supStoreName=c=>c;
    ${grab('noMasterItems')}${grab('noMasterHtml')}${grab('renderNoMaster')}async ${grab('loadNoMaster')}
    return { load: loadNoMaster, render: renderNoMaster, html: ()=>box.innerHTML, setYm: v=>{YM=v;} };`)(post);
}
const ONE = { ok: true, no_master: [{ emp_id: 'E02', name: '代號乙', hours: 8, days: 0 }] };
async function front() {
  const calls = [];
  const good = page(async (a, b, o) => { calls.push([a, b, !!o.noRetry, !!o.noToast, !!o.quiet]); return ONE; });
  await good.load();
  eq(calls, [['payroll_no_master', { ym: '2026-11', store: 'SSLGF' }, true, true, true]], '2j 呼叫唯讀動作、失敗不跳提示打擾原頁面');
  eq(/代號乙/.test(good.html()), true, '2k 有缺漏就畫出來');
  good.setYm('2026-12'); good.render();
  eq(good.html(), '', '2l 換月份：上一個月的名單收掉');
  const none = page(async () => ({ ok: true, no_master: [] }));
  await none.load();
  eq(none.html(), '', '2m 沒有缺漏 → 不顯示');
  const bad = [async () => ({ ok: false, error: 'timeout' }), async () => ({ ok: false, error: 'unknown_action' }), async () => ({ ok: true }), async () => { throw new Error('x'); }];
  const texts = [];
  for (const post of bad) { const p = page(post); await p.load(); texts.push(FAIL_TEXT.test(p.html())); }
  eq(texts, [true, true, true, true], '2n 逾時／後端不認得／回應沒帶清單／丟例外 → 一律顯示讀取失敗');
  let done;
  const slow = page(() => new Promise((res) => { done = res; }));
  const waiting = slow.load(); slow.setYm('2026-12'); done(ONE); await waiting;
  eq(slow.html(), '', '2o 回應回來時已換月：不套用');
  eq([/loadNoMaster\(\)/.test(H.slice(H.indexOf('async function loadMonth('), H.indexOf('async function doCalc('))),
    /loadNoMaster\(\)/.test(H.slice(H.indexOf('async function doCalc('), H.indexOf('const NET_MEM')))], [true, true], '2p 載入月份與重新計算之後都會讀');
}

/* ══ 3. 對拆改版前：payroll_month 原樣、全員結算與鎖定結果完全相同 ══ */
function compare() {
  const OLD = cp.execFileSync('git', ['-C', ROOT, 'show', BASE_COMMIT + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const scene = () => ({
    master: [E('E01', '代號甲', { health_ins: 470 }), ptEmp({ emp_id: 'P01', name: '代號丙' }), E('E03', '代號停', { active: 'false' }), E('CF09', '代號援', { store: 'CF' })],
    gf: { roster: [ro('E01', '代號甲'), ro('P01', '代號丙'), ro('E02', '代號缺'), ro('E03', '代號停'), ro('E09', '代號援')],
      approved: [ap('2026-10-03', 'E01', '代號甲', 9), ap('2026-10-04', 'P01', '代號丙', 8), ap('2026-10-05', 'E02', '代號缺', 8), ap('2026-10-06', 'E03', '代號停', 8),
        ap('2026-11-03', 'E01', '代號甲', 10), ap('2026-11-04', 'P01', '代號丙', 8), ap('2026-11-05', 'E02', '代號缺', 8), ap('2026-11-06', 'E09', '代號援', 8)] },
    xmap: [X('D2', 'CF', 'CF', 'CF09'), X('D2', 'CF', 'SSLGF', 'E09')],
  });
  const strip = require('./helpers/strip-no-master');
  const NOW = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
  eq(strip(NOW) === OLD, true, '3 扣掉本功能後 Payroll.gs 跟 ' + BASE_COMMIT + ' 逐位元組相同');
  eq(strip(OLD) === OLD, true, '3 本來就沒有本功能的原始碼原樣回傳');
  const fnSrc = (src, name) => { const i = src.indexOf('\nfunction ' + name + '('); return src.slice(i, src.indexOf('\n}\n', i) + 3); };
  eq(fnSrc(NOW, 'handlePayrollMonth') === fnSrc(OLD, 'handlePayrollMonth'), true, '3 handlePayrollMonth 跟改版前逐字相同');
  const throws = (src) => { try { strip(src); return false; } catch (e) { return /strip-no-master/.test(e.message); } };
  const END = '/* ═════ 沒有薪資主檔的提醒 END ═════ */\n\n';
  eq([throws(NOW.replace(END, '')), throws(NOW + END), throws(NOW.replace('if (shared.length) row.shared = shared;', 'row.shared = shared;')),
      throws(NOW.replace(/\n  payroll_no_master:[^\n]*/, '')), throws(NOW + '\npayNoMaster_();\n')],
    [true, true, true, true, true], '3 起訖註解少了／多了、段落被改、登記行不見、別處多呼叫 → strip 一律丟錯');
  ['2026-10', '2026-11'].forEach((ym) => {
    const run = (src) => {
      const S = world(Object.assign(scene(), { src: src }));
      const calc = S.post('handlePayrollCalc', { ym: ym, store: ST });
      const before = month(S, ST, ym);
      if (!src) list(S, ST, ym);   // 新版：中間多叫一次唯讀動作
      const lock = S.post('handlePayrollFinalize', { ym: ym, store: ST, lock: true });
      const after = month(S, ST, ym);
      return { calc, before, lock, after, run: S.__DATA.run, item: S.__DATA.item };
    };
    const a = run(OLD), b = run(undefined);
    eq([b.calc.ok, (b.calc.results || []).length > 0, b.lock.ok], [true, true, true], '3 ' + ym + ' 有算出結果、鎖得成');
    ['calc', 'before', 'lock', 'after', 'run', 'item'].forEach((k) => eq(JSON.stringify(b[k]) === JSON.stringify(a[k]), true, '3 ' + ym + ' ' + k + ' 與改版前逐字相同'));
  });
}

front().then(() => {
  compare();
  console.log(`\n${pass} 通過、${fail} 失敗`);
  process.exit(fail ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
