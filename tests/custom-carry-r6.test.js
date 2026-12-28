/**
 * 自訂加薪／扣款每月沿用——驗收發現的兩個「誤擋」（2026-12-29）。
 *   W  結果版本：剛算好的那一份、跟寫進試算表再讀回來的那一份，版本要相同（否則第一次鎖定、匯出被誤擋，還誤稱別的分頁重算過）
 *   S  切月份、切門市一開始就丟掉上一個店月的自訂項基準與版本狀態（讀取失敗時不可拿殘留狀態送出、誤報「系統剛換過版本」）
 * 測試替身的寫入＝照 Google 試算表的轉型（數字字串變數字、日期樣式變日期、true/false 變布林、開頭 ' 拿掉）。
 * 確認修正前會紅：CC_REF=07f7a05 node tests/custom-carry-r6.test.js
 */
'use strict';
const vm = require('vm');
const { ST, J, E, row, env, draft, browser, fnSrc, line } = require('./helpers/custom-carry-page');
let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const S = JSON.stringify;
const eq = (got, want, m) => { const g = S(got), w = S(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); } };
const DEC = (o) => row('2026-12', 'E1', o), NOV = (o) => row('2026-11', 'E1', o);

/* ── 試算表的替身：setValues 寫進一格之後，讀回來會是什麼 ──
 * WIDE＝全形數字會不會也被轉成數字（正式試算表會不會轉：未確認，兩種都要過） */
let WIDE = false;
const TEXT_COLS = { ym: 1, as_of: 1 };
function cell(s, v, textCol) {
  if (typeof v !== 'string') return v;
  if (v.charAt(0) === "'") return v.slice(1);
  if (textCol || v === '') return v;
  const h = WIDE ? v.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ') : v, t = h.trim();
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === 'true';
  const n = /^([+-]?)[$]?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(e[+-]?\d+)?(%?)$/i.exec(t);
  if (n) return Number(n[1] + n[2].replace(/,/g, '') + (n[3] || '')) / (n[4] ? 100 : 1);
  let d;
  if ((d = /^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/.exec(t)) || (d = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(t))) return new s.VmDate(+d[1], d[2] - 1, +d[3]);
  if ((d = /^(\d{1,2})[\/-](\d{1,2})$/.exec(t)) || (d = /^(\d{1,2})月(\d{1,2})日$/.exec(t))) return new s.VmDate(2026, d[1] - 1, +d[2]);
  if (/^\s*[=+]/.test(v)) return '#ERROR!';   // 只有半形開頭才是公式
  return v;
}
function write(s, rows) {
  return rows.map((r) => { const o = {}; Object.keys(r).forEach((c) => { o[c] = r[c] == null ? '' : cell(s, s.call('payCellSafe_', r[c]), TEXT_COLS[c]); }); return o; });
}
/** 重算寫回 run／item 時照試算表轉型 */
function sheety(s) {
  s.__write = (rows) => write(s, rows);
  vm.runInContext("var __ra = payReplaceAll; payReplaceAll = function (kind, rows) { return __ra(kind, kind === 'run' || kind === 'item' ? __write(rows) : rows); };", s);
  return s;
}

const RUN = () => ({ ym: '2026-12', emp_id: 'E1', store: ST, name: '代號甲', is_full_time: 'true', ratio: 1, total_hours: 160, support_hours: 0, base_hours: 160, surplus_hours: 0, ot_paid_hours: 0, gross: 30500, deduction: 0, net: 30500,
  support_auto_h: '', as_of: '', ot_info: '{"ot_h":0}', carry_names: '2026-12|' + ST + '|E1|{"used":"ab"}', status: 'draft', run_at: 't' });
const ITEM = () => ({ ym: '2026-12', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'custom_add', item_label: '業績獎金', qty: '', rate: '', amount: 500, source: 'auto', memo: '' });
const LONG = 'あ'.repeat(40000);
const WORDS = ['-借支', '=借支', '+借支', '@借支', ' -借支', '  =x', '\t@扣', '-A', "'-借支", "' =借支", "'=abc", "''獎金", "'獎金", '＝借支', '－借支', '-500', '+12', '-5.5', 500, 0, '500', ' 500 ', '1,000', '１２３', '－５００', '５０％', '50%', '$100', '¥100', 'NT$100', '(100)', '１２／１',
  '12/1', '12-1', '2026-12-01', '2026/12/1', '2026年12月1日', '12月1日', '10:30', '001', "'001", '1e3', ' 津貼 ', '津貼 ', '　津貼', '津貼', true, false, 'TRUE', ' true ', 'false', null, undefined, '', '   ', '#N/A', '業績獎金', 'A1', LONG, LONG + '尾'];

(async () => {
console.log('── W 結果版本：剛算好的＝寫進試算表再讀回來的 ──');
{
  const s = env({}), v = (r, i) => s.call('payRunVer_', '2026-12', ST, r, i);
  const fields = [['run', 'emp_id'], ['run', 'name'], ['run', 'is_full_time'], ['run', 'ratio'], ['run', 'total_hours'], ['run', 'support_hours'], ['run', 'base_hours'], ['run', 'surplus_hours'], ['run', 'ot_paid_hours'], ['run', 'gross'], ['run', 'deduction'], ['run', 'net'], ['run', 'support_auto_h'],
    ['run', 'ot_info'], ['run', 'carry_names'], ['item', 'emp_id'], ['item', 'item_type'], ['item', 'item_key'], ['item', 'item_label'], ['item', 'qty'], ['item', 'rate'], ['item', 'amount'], ['item', 'source']];
  for (const [kind, f] of fields) {
    const bad = [];
    for (WIDE of [false, true]) for (const x of WORDS) {
      const r = [RUN()], i = [ITEM()]; (kind === 'run' ? r : i)[0][f] = x;
      const r1 = write(s, r), i1 = write(s, i), a = v(r, i), b = v(r1, i1), c = v(write(s, r1), write(s, i1));   // 寫一次讀回、下一次重算再整張寫一次
      if (!(a === b && b === c)) bad.push([WIDE ? '全形也轉' : '全形不轉', String(x).slice(0, 20), a === b ? '第二次寫入後不同' : '第一次寫入後不同']);
    }
    eq(bad.slice(0, 4), [], 'W1 ' + kind + '.' + f + '：' + WORDS.length + ' 種值 × 兩種全形行為，版本不變');
  }
  { const bad = [];   // as_of 是文字格式欄，值只由引擎給
    for (const x of ['', null, undefined, '2026-12-15', ' 2026-12-15 ']) { const r = [Object.assign(RUN(), { as_of: x })]; if (v(r, [ITEM()]) !== v(write(s, r), [ITEM()])) bad.push(x); }
    eq(bad, [], 'W1 run.as_of：版本不變'); }
  const diff = (kind, f, a, b) => { const p = (x) => { const r = [RUN()], i = [ITEM()]; (kind === 'run' ? r : i)[0][f] = x; return v(write(s, r), write(s, i)); }; return p(a) !== p(b); };
  WIDE = false;
  eq([diff('item', 'amount', 500, 501), diff('item', 'amount', -500, 500), diff('item', 'amount', '', 1), diff('run', 'net', 30500, 30501), diff('item', 'item_label', '業績獎金', '年節獎金'), diff('item', 'item_label', '-借支', '借支'), diff('item', 'item_label', '津貼', '津貼二'),
    diff('run', 'emp_id', 'E1', 'E2'), diff('item', 'item_key', 'custom_add', 'custom_ded'), diff('item', 'item_type', 'earning', 'deduction'), diff('run', 'name', '代號甲', '代號乙'), diff('run', 'ot_info', '{"ot_h":0}', '{"ot_h":1}'), diff('run', 'carry_names', 'a|{"used":"1"}', 'a|{"used":"2"}'),
    diff('run', 'ot_info', LONG, LONG + '尾'), diff('run', 'is_full_time', 'true', 'false')], Array(15).fill(true), 'W2 真的不同（金額、項目、工號、姓名、提醒、名稱指紋、長字串尾巴）→ 版本照樣不同');
}

console.log('\n── W3 整條路：重算 → 第一次就鎖得了 ──');
{
  const NAMES = ['-借支', '=借支', '+借支', '@借支', ' -借支', "'-借支", '-500', '１２３', '５０％', '12/1', '001', 'TRUE', '#N/A', '(100)', '¥100', '津貼'];
  const bad = [];
  for (WIDE of [false, true]) for (const nm of NAMES) for (const from of ['當月', '沿用上月']) {
    const o = { custom_add_label: nm, custom_add_amt: 500, custom_ded_label: nm, custom_ded_amt: 20 };
    const s = sheety(env({ input: [from === '當月' ? DEC(o) : NOV(o)] }));
    const c = s.post('payroll_calc', { ym: '2026-12' }), st = s.post('payroll_status', { ym: '2026-12' }), m = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 });
    const p = browser(s, '2026-12'); await p.loadMonth(); await p.doCalc(); await p.toggleLock();
    const locked = s.__DATA.run.some((r) => r.ym === '2026-12' && r.status === 'final');
    if (!(c.ok && c.run_ver === st.run_ver && c.run_ver === m.run_ver && !st.carry_stale && locked)) bad.push([WIDE, nm, from, c.run_ver === st.run_ver, st.carry_stale, locked, p.log.alerts.concat(p.log.toasts.slice(-2).map((t) => t[0])).join('｜').slice(0, 200)]);
  }
  eq(bad.slice(0, 3), [], 'W3 名稱 ' + NAMES.length + ' 種 × 當月自填／沿用上月 × 兩種全形行為：重算版本＝查詢＝開頁，第一次按鎖定就鎖得了');
}
{ // 重現：工時分頁放名稱「-借支」→ 重新計算 → 鎖定
  WIDE = false;
  const s = sheety(env({ input: [DEC({ custom_add_label: '-借支', custom_add_amt: 500 })] })), p = browser(s, '2026-12'); await p.loadMonth(); await p.doCalc(); await p.toggleLock();
  eq([s.__DATA.run.some((r) => r.status === 'final'), draft(s), p.log.alerts.filter((a) => /別的分頁/.test(a)).length], [true, [['－借支', 500]], 0], 'W4 名稱「-借支」：重新計算 → 鎖定一次就成功，沒有「別的分頁重算過」');
}
{ // 同一類：手打在主檔的姓名、手打在明細分頁的手動項目、手打成文字的工號
  WIDE = false;
  const s = sheety(env({ master: [E('E1', { name: '-代號甲' }), E('E2', { name: '=代號乙' })], item: [{ ym: '2026-12', emp_id: 'E2', store: ST, item_type: 'earning', item_key: '-man', item_label: '+手動', qty: '', rate: '', amount: '100', source: 'manual', memo: '' }] }));
  const c = s.post('payroll_calc', { ym: '2026-12' }), st = s.post('payroll_status', { ym: '2026-12' });
  eq([c.ok, c.run_ver === st.run_ver], [true, true], 'W5 手打的姓名（= - 開頭）與手動明細：重算版本＝查詢版本');
  const p = browser(s, '2026-12'); await p.loadMonth(); await p.doCalc(); await p.toggleLock();
  eq(s.__DATA.run.some((r) => r.status === 'final'), true, 'W5 　第一次就鎖得了');
}

console.log('\n── N 名稱照「寫進試算表後的字」逐字比（全形開頭不可放寬）──');
{
  const s = env({}), v = (r, i) => s.call('payRunVer_', '2026-12', ST, r, i);
  const ver = (kind, f, x) => { const r = [RUN()], i = [ITEM()]; (kind === 'run' ? r : i)[0][f] = x; return v(write(s, r), write(s, i)); };
  const PAIRS = [['－借支', '－借款'], ['＝獎', '＋獎'], ['＝借支', '＝借款'], ['＠扣甲', '＠扣乙'], ['(津貼)', '(津帖)'], ['¥100', '¥200'], ['￥100', '￥200'], ['€100', '€200'], ['£100', '£200'], ['ＡＢ', 'ＡＣ'], ['#1津貼', '#2津貼'], ['12/1 獎金', '12/2 獎金']];
  for (const [kind, f] of [['item', 'item_label'], ['run', 'name']]) {
    const same = [];
    for (WIDE of [false, true]) for (const [a, b] of PAIRS) if (ver(kind, f, a) === ver(kind, f, b)) same.push([WIDE ? '全形也轉' : '全形不轉', a, b]);
    eq(same, [], 'N1 ' + kind + '.' + f + '：' + PAIRS.length + ' 組只差名稱 → 版本不同');
  }
  WIDE = false;
  { // 試算表把名稱轉成數字（(100) 會計式負數、全形金額）：剛算好的＝讀回來的
    const bad = [];
    for (const [raw, back] of [['(100)', -100], ['（１００）', -100], ['(NT$1,000)', -1000], ['＄１，０００', 1000], ['１２：３０', new s.VmDate(1899, 11, 30, 12, 30)]]) {
      const r = [RUN()], i = [ITEM()];
      if (v(r, [Object.assign(ITEM(), { item_label: raw })]) !== v(r, [Object.assign(ITEM(), { item_label: back })])) bad.push([raw, 'item']);
      if (v([Object.assign(RUN(), { name: raw })], i) !== v([Object.assign(RUN(), { name: back })], i)) bad.push([raw, 'run']);
    }
    eq(bad, [], 'N2 會被轉成數字／時間的名稱：轉型前後版本相同');
  }
}
for (const [label, a, b] of [['－借支→－借款', '－借支', '－借款'], ['＝獎→＋獎', '＝獎', '＋獎']]) { // 重算後直接在試算表明細分頁手改
  WIDE = false;
  const s = sheety(env({ item: [{ ym: '2026-12', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'man1', item_label: a, qty: '', rate: '', amount: 100, source: 'manual', memo: '' }] }));
  const p = browser(s, '2026-12'); await p.loadMonth(); await p.doCalc();
  const before = s.post('payroll_status', { ym: '2026-12' }).run_ver;
  s.__DATA.item.filter((x) => x.item_key === 'man1')[0].item_label = b;
  const after = s.post('payroll_status', { ym: '2026-12' }).run_ver;
  await p.toggleLock();
  eq([String(before) !== '', before !== after, s.__DATA.run.some((r) => r.status === 'final')], [true, true, false], 'N3 明細名稱手改 ' + label + ' → 版本改變，舊畫面鎖不了');
}
{ // 半形開頭手打在明細分頁 → 重算 → 第一次就鎖得了
  WIDE = false;
  const s = sheety(env({ item: [{ ym: '2026-12', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'man1', item_label: '-借支', qty: '', rate: '', amount: 100, source: 'manual', memo: '' }] }));
  const c = s.post('payroll_calc', { ym: '2026-12' }), st = s.post('payroll_status', { ym: '2026-12' });
  const p = browser(s, '2026-12'); await p.loadMonth(); await p.doCalc(); await p.toggleLock();
  eq([c.run_ver === st.run_ver, s.__DATA.run.some((r) => r.status === 'final')], [true, true], 'N4 手打半形「-借支」→ 重算後第一次鎖定不誤擋');
}

/* ── S 切月份、切門市 ── 用 payroll.html 真的 loadMonth */
const HQ = 'SSLHQ';
function page(o) {
  const s = env(Object.assign({ master: [E('E1'), E('E2'), E('H1', { store: HQ })], input: [DEC({ custom_add_label: '津貼', custom_add_amt: 500 }), row('2026-12', 'H1', { store: HQ, custom_add_label: '乙津', custom_add_amt: 70 })] }, o || {}));
  const c = browser(s, '2026-12'), sent = [];
  const noop = () => {};
  Object.assign(c, { LOAD_SEQ: 0, LOAD_WAITERS: [], OT_PERIOD: {}, HAS_CLOCK: true, SAME_NAME: [], DIR_WARN: [], DUPX_ON: false, ANNUAL: {}, SUPA: null, SUP_OPEN: {}, ROSTER_MISS: [], CFGSRC: {}, CFG_DIRTY: {}, QUOTA: null, QUOTA_KEY: '', STORES_OK: true, LT_VER: 0, LEV_VER: 0, LT_LIST: [], LT_ST: '', LEV_LIST: [], LEV_ST: '', ONCE: {}, MASTER_ST: '', HOLEMP: [], HOLEMP_OTHER: [], ELEC_DAYS: null, ELEC_KEY: '', RUN_FP: null, VCACHE: {},
    showLoadError: noop, hideLoadError: noop, showClockMode: noop, renderStoreSel: noop, cfgShown: () => false, loadLeaveTypes: noop, loadLeaveEvents: noop, closeQuota: noop, loadStaffSync: noop, applyHol: noop, renderEmp: noop, renderBonus: noop, monMixedRecheck: async () => {}, attGuardUi: noop, clearAttDirty: () => { c.ATT_DIRTY = false; }, loadPunch: noop, loadDash: noop, loadGroup: noop, loadBarRender: noop, OV_FAIL: '' });
  vm.runInContext(line('const ATT_FOREIGN_MSG='), c);   // 真的字句（共用替身只放一個字母）
  c.post = async (act, b) => { const body = Object.assign({ store: c.STORE }, J(b || {})); sent.push([act, body]); if (c.__hold && act === 'payroll_month') await c.__hold; if (c.__fail && c.__fail[act]) return J(c.__fail[act]); return s.post(act, body); };
  vm.runInContext(['loadMonth', 'custDrop', 'loadRetry'].map((f) => fnSrc(f)).filter(Boolean).join('\n'), c);
  c.s = s; c.sent = sent;
  c.go = async (store, ym) => { c.STORE = store; c.__ym = ym; return c.loadMonth(); };
  c.said = () => c.log.toasts.map((t) => t[0]).concat(c.log.alerts).join('｜');
  c.quiet = () => { c.log.toasts.length = 0; c.log.alerts.length = 0; sent.length = 0; };
  return c;
}
const FAIL = { payroll_month: { ok: false, error: 'timeout', message: '讀取逾時' } };
const OLD_MSG = /系統剛換過版本/;
const bodies = (c, act) => c.sent.filter((x) => x[0] === act).map((x) => x[1]);
const dirtyKeys = (b) => ['custom', 'run_ver'].filter((k) => k in b);

console.log('\n── S 切月份、切門市：讀取失敗不留上一個店月的狀態 ──');
for (const [store, ym, lab] of [[ST, '2026-11', '切到 11 月'], [ST, '2027-01', '切到 1 月'], [HQ, '2026-12', '切到別家店'], [HQ, '2026-11', '切店又切月']]) {
  const c = page(); await c.go(ST, '2026-12');
  eq([c.customOn(), String(c.RESULTS.ver || '') !== ''], [true, true], 'S0 ' + lab + '　前提：12 月頁有自訂項基準與結果版本');
  c.__fail = FAIL; c.quiet(); await c.go(store, ym);
  eq([c.customOn(), c.CUST_VER, Object.keys(c.CUST).length, String(c.RESULTS.ver || ''), c.CARRY, /讀取逾時/.test(c.said())], [false, '', 0, '', null, true], 'S1 ' + lab + '讀取失敗 → 基準、存檔版本、結果版本、沿用清單全部清掉，講的是讀取失敗');
  c.quiet(); const ok = await c.doCalc();
  eq([ok, OLD_MSG.test(c.said()), bodies(c, 'payroll_calc').map(dirtyKeys)], [true, false, [[]]], 'S2 ' + lab + '按重新計算 → 不送上一個店月的自訂項、不誤報「系統剛換過版本」');
  eq([bodies(c, 'payroll_month').length, /讀取逾時/.test(c.said())], [1, true], 'S3 ' + lab + '　重算後重新讀取又失敗 → 照樣講讀取失敗');
  c.quiet(); await c.saveAtt(); await c.clearAtt();
  eq([bodies(c, 'payroll_input_set').length, /讀取/.test(c.said())], [0, true], 'S4 ' + lab + '　儲存、清除不送出（出勤資料沒讀成功）');
  c.__fail = null; c.quiet(); await c.loadRetry();
  eq([c.customOn(), OLD_MSG.test(c.said()), !!(c.CUST_VER), c.grid(store === HQ ? 'H1' : 'E1').length > 0 || ym === '2026-11'], [ym !== '2026-11', false, ym !== '2026-11', true], 'S5 ' + lab + '　重試成功 → 換成這個店月自己的基準');
}
{ // 切走失敗、再切回原月份又失敗：12 月的出勤表單不能拿來存
  const c = page(); await c.go(ST, '2026-12'); c.type('E1', 'add', 0, undefined, 900); c.ATT_DIRTY = false;   // 切月份時使用者按了「放棄」
  c.__fail = FAIL; await c.go(ST, '2026-11'); await c.go(ST, '2026-12'); c.quiet(); await c.saveAtt();
  eq([c.customOn(), bodies(c, 'payroll_input_set').length, /沒有讀取成功/.test(c.said())], [false, 0, true], 'S6 12 月→11 月失敗→12 月又失敗：按儲存不送出、講讀取沒有成功');
  c.quiet(); await c.doCalc();
  eq([OLD_MSG.test(c.said()), bodies(c, 'payroll_calc').map(dirtyKeys)], [false, [[]]], 'S6 　按重新計算：不帶放棄掉的格子');
  c.__fail = null; await c.loadRetry();
  eq([c.customOn(), c.grid()], [true, [['津貼', 500]]], 'S6 　重試成功 → 格子是存著的 500，不是放棄掉的 900');
}
{ // 同一個店月重讀失敗：基準與沒存的修改留著（不是切換）
  const c = page(); await c.go(ST, '2026-12'); c.type('E1', 'add', 0, undefined, 900);
  c.__fail = FAIL; await c.loadMonth();
  eq([c.customOn(), c.grid(), c.customDirty()], [true, [['津貼', 900]], true], 'S7 同一個店月重讀失敗 → 基準與沒存的 900 都留著');
}
{ // 別的分頁改過（畫面已擋）之後切到別的月份又讀取失敗：不可以帶著「自訂項改過了」的狀態
  const c = page(); await c.go(ST, '2026-12'); c.customConflict(ST + '|2026-12');
  eq(c.CARRY_STALE, true, 'S8 前提：12 月頁是「改過、還沒重算」');
  c.__fail = FAIL; c.quiet(); await c.go(ST, '2026-11'); await c.toggleLock();
  eq([c.CARRY_STALE, /自訂加薪／扣款改過了/.test(c.said())], [false, false], 'S8 切到 11 月讀取失敗 → 不留那個狀態與訊息');
}
{ // 讀取還在路上：一開始就清掉，不是等回應
  const c = page(); await c.go(ST, '2026-12');
  let release; c.__hold = new Promise((r) => { release = r; });
  c.STORE = ST; c.__ym = '2026-11'; const p = c.loadMonth();
  eq([c.customOn(), c.CUST_VER, String(c.RESULTS.ver || '')], [false, '', ''], 'S9 切換的當下（還沒讀到）就清掉');
  c.__hold = null; release(); await p;
  eq([c.customOn(), OLD_MSG.test(c.said())], [false, false], 'S9 　11 月讀到後：沒有基準（11 月本來就沒有這功能）');
}
{ // 正常切換（都讀得到）不受影響
  const c = page(); await c.go(ST, '2026-12'); await c.go(HQ, '2026-12');
  eq([c.customOn(), c.grid('H1'), c.shown('H1')], [true, [['乙津', 70]], [['乙津', 70]]], 'S10 切到別家店讀取成功 → 是那家店的基準');
  await c.go(ST, '2026-12'); await c.doCalc(); await c.toggleLock();
  eq(c.s.__DATA.run.some((r) => r.store === ST && r.status === 'final'), true, 'S10 　切回來照樣鎖得了');
}
finished = true;
console.log('\n' + pass + ' 通過，' + fail + ' 失敗');
if (fail) process.exitCode = 1;
})().catch((e) => { finished = true; console.error(e); process.exitCode = 1; });
