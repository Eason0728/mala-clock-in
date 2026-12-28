/**
 * 自訂加薪／扣款每月沿用——外部審查（Codex 2026-12-28 第 1 輪）7 條的重現與回歸（設計 docs/decisions/0007）。
 *   R1 開著的舊畫面：上個月被改過之後，原樣送回的舊沿用值不可當成「當月手改」（計算、鎖定、不帶版本的存檔三條路都測）
 *   R2 PAY_ATT_FW_FROM 任何允許值：按「本月不沿用」都存得進去
 *   R3 金額壞值（"900oops"、"oops"、缺金額、元素不是物件…）：不歸零、不沿用、報錯、擋鎖定；送進來的壞值不寫
 *   R4 存檔成功、重算失敗：不說完成、舊金額不留在畫面（匯出、列印、鎖定都擋）
 *   R5 整版退回上一版：舊匯出程式（w5）讀不到沿用名稱
 *   R6 來源已改、草稿還沒重算：payroll_get／payroll_month 不回舊金額
 * R7（mini 的 carry_known）在 mala-clock-mini test/payshadow-w6-carry.test.js。
 * 前端是從 payroll.html 抓真的函式（saveAtt、doCalc、toggleLock…）接真的後端跑；資料全部虛構。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const { load, ftEmp } = require('./helpers/payroll-vm');
const GS = require('./helpers/gs-sandbox');
let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const eq = (got, want, m) => { const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); } };
const J = (x) => JSON.parse(JSON.stringify(x));
const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
const BASE = '8710df3';   // 上線中的版本（沒有沿用功能）＝整版退回會回到的程式
const ST = 'SSLGF';
const E = (id, o) => ftEmp(Object.assign({ emp_id: id, name: '代號' + id }, o || {}));
const row = (ym, emp, o) => Object.assign({ ym, emp_id: emp, store: ST, hours: '', extra_ot: 0, personal_h: '', sick_h: '', menstrual_h: '', disaster_h: '', annual_h: '', deduct_days: '', work_days: '', holiday_h: '',
  wage_override: 0, dorm_override: '', meal_on: 0, full_attend: 0, support: '[]', updated_at: 't', hours_manual: '2', custom_add_label: '', custom_add_amt: 0, custom_add_more: '[]', custom_ded_label: '', custom_ded_amt: 0 }, o || {});
const ADD = { custom_add_label: '津貼', custom_add_amt: 1000 };
const HOL = ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02'].map((ym) => ({ ym, red_days: 9, dates: '', note: '', store: '' }));
function env(o) {
  o = o || {};
  const s = load({ today: '2027-01-05', payrollSrc: o.src, data: { master: J(o.master || [E('E1'), E('E2')]), input: J(o.input || []), run: J(o.run || []), item: J(o.item || []), holiday: J(HOL), config: [], bonus: [], audit: [], leave_type: [], leave_span: [], leave_event: [], xmap: [], cost_snapshot: [],
    store: [{ code: ST, name: '甲店', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }, { code: 'SSLHQ', name: '乙店', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] }, clock: o.clock || {} });
  vm.runInContext("CONFIG.ADMIN_KEY='k'; currentYmTaipei = function () { return __TODAY.slice(0,7); }; payHolidaySync = function () { return {}; }; payReadNoCreate_ = function (k) { return payRead(k); };", s);
  if ('fw' in o) vm.runInContext('PAY_ATT_FW_FROM = ' + JSON.stringify(o.fw) + ';', s);
  s.post = (act, b) => { vm.runInContext('PAY_SF_READ_BAD = {};', s); 
    try { return J(s.call('PAYROLL_HANDLERS.' + act, Object.assign({ admin_key: 'k', store: ST }, J(b || {})))); } catch (e) { return { ok: false, error: 'THROW ' + e.message }; } };
  s.rows = (ym, emp) => s.__DATA.input.filter((r) => r.ym === ym && (!emp || r.emp_id === emp));
  s.nov = (emp) => s.rows('2026-11', emp || 'E1')[0];
  return s;
}
const lines = (r) => r.earn.filter((x) => x.item_key === 'custom_add').map((x) => [x.item_label, x.amount]).concat(r.ded.filter((x) => x.item_key === 'custom_ded').map((x) => ['扣' + x.item_label, x.amount]));
const draft = (s, emp, ym) => s.__DATA.item.filter((x) => x.ym === (ym || '2026-12') && x.emp_id === (emp || 'E1') && /^custom_/.test(x.item_key)).map((x) => [(x.item_key === 'custom_ded' ? '扣' : '') + x.item_label, x.amount]);

/* ── 瀏覽器：payroll.html 真的函式 ── */
function fnSrc(name, html) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(html || HTML);
  if (!m) return '';
  let d = 0, h = html || HTML, j = h.indexOf('{', m.index);
  for (; j < h.length; j++) { if (h[j] === '{') d++; else if (h[j] === '}' && --d === 0) break; }
  return h.slice(m.index, j + 1);
}
const line = (head) => { const i = HTML.indexOf(head); if (i < 0) return ''; return HTML.slice(i, HTML.indexOf('\n', i)).replace(/^(const|let) /, 'var '); };
function browser(s, ym) {
  const log = { toasts: [], posts: [], alerts: [], bad: [] };
  const btn = () => ({ disabled: false, textContent: '', title: '', classList: { add(x) { log.done = x; }, remove() { log.done = ''; } } });
  const els = { saveAttBtn: btn(), lockBtn: btn() };
  const c = vm.createContext({ console: { warn() {} }, setTimeout: () => 0, setInterval: () => 1, clearInterval() {}, log, $: (id) => els[id] || null, ym: () => c.__ym, __ym: ym || '2026-12', STORE: ST, XSUP_FROM: '2026-11',
    STATUS: 'draft', RESULTS: [], ATT: {}, ATT0: {}, ATT_FMT: 0, ATT_VER: '', ATT_DIRTY: false, ATT_KEY: '', MASTER: [], CARRY: null, CARRY_STALE: false, ELEC_STALE: false, CFG: {}, CFG_ST: '', renderCfg() {}, confirmLeaveAtt: () => true, supEmpName: (x) => x, supStoreName: (x) => x, ASOF: null, COST_SNAP: null, STORE_LIST: [], BONUS: [], BONUS_KEY: '',
    RES_GEN: {}, ELEC_PEND: {}, MON_UNSURE: {}, LOAD_INFLIGHT: null, LOCK_BUSY: false, BOOT_BUSY: 0, WRITING: 0, WRITE_WAITERS: [], LOAD_WAITERS: [], NOT_IN_PAY: [], ZERO_RATIO: [], LEAVE_MM: [], DUPX_ON: false, HOL_GAP: [], ATT_FOREIGN_MSG: 'F', SAVE_UNSURE_MSG: 'S',
    toast: (t, bad) => { log.toasts.push([String(t), !!bad]); }, alert: (t) => log.alerts.push(String(t)), confirm: () => true, prompt: () => 'x',
    markAttDirty() { c.ATT_DIRTY = true; }, setBusy() {}, renderAtt() {}, renderRun() {}, renderSlipSel() {}, renderElec() {}, elecBtns() {}, vClear() {}, vDrop() {}, scopeLimited: () => false, supCrossBlock: () => false, asofFromCalc() {}, lockBlockedBox: (e, m) => log.alerts.push(m), costTotals: () => ({}), costStable: () => ({}), costDetail: () => ({}),
    setResults: (a) => { c.RESULTS = a || []; }, post: async (act, b) => { log.posts.push([act, J(b)]); if (c.__fail && c.__fail[act]) return J(c.__fail[act]); return s.post(act, b); } });
  vm.runInContext([line('const n=v=>'), line('const supIsAuto='), line('const ATT_PUNCH_COLS='), line('const ATT_QTR_COLS='), line('const ATT_QTR_MAX='), line('const ATT_SUP_ALIAS='), line('const CALC_INPUTS '), line('const CARRY_STALE_MSG='), line('const CALC_STALE_MSG='), line('const CARRY_OK='), line('const carryMd='), line('let CALC_STALE='), "var nf=x=>String(x);"]
    .concat(['writeFence', 'attBtnIdle', 'attForeign', 'bonusForeign', 'dataStop', 'readBusy', 'loadingStop', 'wpost', 'wakeWriteWaiters', 'writeIdle', 'elecPending', 'monUnsure', 'monBlocked', 'attSendable', 'attClone', 'attFmtFrom', 'attFw', 'attLegacyRow', 'attIsManual', 'attFieldEdited', 'attQtrOk', 'attQtrBad', 'attSupKey', 'attSupQtrBad', 'attCalcBody', 'attQtrStop', 'attQtrCell', 'attQtrMsgCell', 'attQtrList', 'attHumanSet',
      'attSavePayload', 'attAfterSave', 'attRevert', 'saveAtt', 'doCalc', 'doCalcAfterLoad', 'saveFX', 'saveBonus', 'toggleLock', 'carrySame', 'carryOff', 'carryAfterSave', 'carryAsk', 'customList', 'customEditMap', 'customCopy', 'supDecide', 'setMode', 'calcPend', 'calcDone', 'calcFailed'].map((f) => fnSrc(f))).join('\n'), c);
  c.log = log; c.els = els;
  /** 開頁：跟 loadMonth 套用回應的方式一樣（那幾行直接從 payroll.html 抓） */
  const applyLines = ["if(r.run){setResults(r.run.results||[],STORE)", 'ELEC_STALE=(!!r.elec_stale', 'CARRY_STALE=!!r.carry_stale', 'CALC_STALE=!!CALC_PEND'].map((h) => { const i = HTML.indexOf(h); return i < 0 ? '' : HTML.slice(i, HTML.indexOf('\n', i)); }).join('\n');
  c.loadMonth = async () => { const r = c.__r = s.post('payroll_month', { ym: c.__ym, att_fmt: 2 }); if (!r.ok) return false; c.CARRY = r.custom_carry || null; c.ATT = r.inputs || {}; c.attFmtFrom(r); c.ATT_DIRTY = false; c.MASTER = r.master; c.ATT_KEY = c.BONUS_KEY = ST + '|' + c.__ym;
    vm.runInContext("(function(r,reqKey){" + applyLines + "\n})(__r,STORE+'|'+ym())", c); return true; };
  c.edit = (emp, o) => { Object.assign(c.ATT[emp] = c.ATT[emp] || {}, o); c.ATT_DIRTY = true; };
  c.last = () => log.toasts[log.toasts.length - 1] || ['', false];
  c.shown = (emp) => { const r = c.RESULTS.find((x) => x.emp_id === (emp || 'E1')); return r ? lines(r) : null; };
  return c;
}
const RE_RELOAD = /重新整理/;

(async () => {
console.log('── R1 開著的舊畫面：上個月已經被改過 ──');
for (const fw of ['2026-11', '2027-01']) {
  const lab = '（PAY_ATT_FW_FROM=' + fw + '）';
  { // 只改扣款、按重新計算：加薪要跟著新的 2000，不可以少發 1000
    const s = env({ fw, input: [row('2026-11', 'E1', ADD)] }), p = browser(s); await p.loadMonth();
    s.nov().custom_add_amt = 2000;
    p.edit('E1', { custom_ded_label: '制服', custom_ded_amt: 20 });
    await p.doCalc();
    eq([draft(s), p.shown()], [[['津貼', 2000], ['扣制服', 20]], [['津貼', 2000], ['扣制服', 20]]], 'R1-1 ' + lab + '沒動過的加薪照現在的上個月（2000）算，只有改過的扣款用畫面的');
    const L = s.post('payroll_finalize', Object.assign({ ym: '2026-12', lock: true, inputs: p.ATT }, p.attCalcBody(p.ATT)[0]));
    eq([L.error, (L.list || [])[0] && L.list[0].add], ['carry_confirm', [['津貼', 2000]]], 'R1-2 ' + lab + '直接鎖定 → 沿用清單是 2000，不會鎖進 1000');
  }
  { // 來源改成 0
    const s = env({ fw, input: [row('2026-11', 'E1', ADD)] }), p = browser(s); await p.loadMonth();
    Object.assign(s.nov(), { custom_add_label: '', custom_add_amt: 0 });
    p.edit('E1', { custom_ded_label: '制服', custom_ded_amt: 20 }); await p.doCalc();
    eq(draft(s), [['扣制服', 20]], 'R1-3 ' + lab + '上個月改成 0 → 沒動過的舊 1000 不可以算進去');
  }
  { // 真的手改、而來源也變了：不猜，請人重新整理；草稿不動
    const s = env({ fw, input: [row('2026-11', 'E1', Object.assign({}, ADD, { custom_add_more: '[{"label":"計畫","amt":500}]' }))] }), p = browser(s); await p.loadMonth(); await p.doCalc();
    s.nov().custom_add_amt = 2000; const b4 = JSON.stringify([s.__DATA.run, s.__DATA.item]);
    p.edit('E1', { custom_add_more: [{ label: '計畫', amt: 600 }] });
    const ok = await p.doCalc();
    eq([ok, RE_RELOAD.test(p.last()[0]), JSON.stringify([s.__DATA.run, s.__DATA.item]) === b4], [false, true, true], 'R1-4 ' + lab + '改了第二筆、第一筆其實是舊的 1000 → 不算、不寫、請人重新整理');
    const L = s.post('payroll_finalize', Object.assign({ ym: '2026-12', lock: true, inputs: p.ATT }, p.attCalcBody(p.ATT)[0]));
    eq([L.ok, RE_RELOAD.test(L.message), s.__DATA.run.some((r) => r.status === 'final')], [false, true, false], 'R1-5 ' + lab + '同樣的畫面送鎖定 → 不鎖');
    const c0 = JSON.stringify(s.__DATA.input); await p.saveAtt();
    eq([RE_RELOAD.test(p.log.toasts.map((t) => t[0]).join()), JSON.stringify(s.__DATA.input) === c0], [true, true], 'R1-6 ' + lab + '同樣的畫面按儲存 → 一格不寫、請人重新整理');
  }
  { // 開頁時沒有沿用、之後上個月才補填：別的欄位有改也不可以把空白當成「清掉」
    const s = env({ fw, input: [row('2026-11', 'E1', { custom_ded_label: '制服', custom_ded_amt: 200 })] }), p = browser(s); await p.loadMonth();
    Object.assign(s.nov(), ADD); p.edit('E1', { extra_ot: 1 }); await p.doCalc();
    eq(draft(s), [['津貼', 1000], ['扣制服', 200]], 'R1-7 ' + lab + '開頁後上個月才補填加薪 → 照樣沿用（空白不是清掉）');
    s.post('payroll_input_set', { ym: '2026-12', inputs: J(p.ATT), att_save: 1, custom_edit: p.customEditMap ? p.customEditMap(p.ATT) : undefined });
    eq([(s.rows('2026-12', 'E1')[0] || {}).custom_own || '', lines(s.post('payroll_calc', { ym: '2026-12' }).results[0])], ['', [['津貼', 1000], ['扣制服', 200]]], 'R1-8 ' + lab + '不帶版本的存檔也一樣：沒動過的那一邊不記成當月作主');
  }
  { // 真的手改、來源沒變 → 照改的算（原本的行為不可以壞）
    const s = env({ fw, input: [row('2026-11', 'E1', ADD)] }), p = browser(s); await p.loadMonth();
    p.edit('E1', { custom_add_amt: 700 }); await p.doCalc();
    eq(draft(s), [['津貼', 700]], 'R1-9 ' + lab + '真的手改（來源沒變）→ 照 700 算');
    await p.saveAtt();
    eq([draft(s), s.rows('2026-12', 'E1')[0].custom_own], [[['津貼', 700]], '2026-12|E1|A'], 'R1-10 ' + lab + '存起來＝當月作主');
    p.edit('E1', { custom_add_amt: 750 }); eq([await p.doCalc(), draft(s)], [true, [['津貼', 750]]], 'R1-11 ' + lab + '同一頁存完再改、再算 → 不會誤判成過期');
    p.edit('E1', { custom_add_amt: 1000 }); await p.saveAtt();
    eq([draft(s), s.rows('2026-12', 'E1')[0].custom_add_amt, s.rows('2026-12', 'E1')[0].custom_own], [[['津貼', 1000]], 1000, '2026-12|E1|A'], 'R1-12 ' + lab + '再改成跟上個月一樣的 1000 → 仍是當月作主的 1000');
  }
}
{ // 自訂扣款改了還沒存、再按「改回打卡」：那個修改仍算改過
  const s = env({ input: [row('2026-11', 'E1', ADD), row('2026-12', 'E1', { hours: 10, hours_manual: '1' })] }), p = browser(s); await p.loadMonth();
  p.edit('E1', { custom_add_amt: 700 }); p.ATT.E1._punch = p.ATT.E1._punch || {}; p.attRevert('E1');
  eq(p.attCalcBody(p.ATT)[0].custom_edit, { E1: ['add'] }, 'R1-16 改了自訂加薪後按「改回打卡」→ 自訂加薪仍算改過，不會被丟掉');
}
{ // 舊版頁面（不會送「我改過哪一邊」）：靠它送回來的沿用基準值 _carry 判
  const s = env({ input: [row('2026-11', 'E1', ADD)] }), i = s.post('payroll_inputs', { ym: '2026-12', att_fmt: 2 }).inputs;
  s.nov().custom_add_amt = 2000; i.E1.custom_ded_label = '制服'; i.E1.custom_ded_amt = 20;
  eq([s.post('payroll_calc', { ym: '2026-12', inputs: i }).ok, draft(s)], [true, [['津貼', 2000], ['扣制服', 20]]], 'R1-13 舊版頁面原樣送回舊的 1000 → 不當成手改');
  s.post('payroll_input_set', { ym: '2026-12', inputs: i });
  eq([s.rows('2026-12', 'E1')[0].custom_add_amt, s.rows('2026-12', 'E1')[0].custom_own], [0, '2026-12|E1|D'], 'R1-14 舊版頁面不帶版本的存檔 → 1000 不會被存成當月自己的');
  i.E1.custom_add_amt = 1500; const c0 = JSON.stringify(s.__DATA.input), r = s.post('payroll_input_set', { ym: '2026-12', inputs: i });
  eq([r.ok, r.error, JSON.stringify(s.__DATA.input) === c0], [false, 'att_conflict', true], 'R1-15 舊版頁面真的改過、來源也變了 → 不寫、請人重新整理');
}

console.log('── R2 PAY_ATT_FW_FROM 任何值：按「本月不沿用」都記得住 ──');
for (const fw of ['2026-11', '2026-12', '2027-01', '9999-12', '', null, '2026/12']) {
  const s = env({ fw, input: [row('2026-11', 'E1', ADD)] }), p = browser(s); await p.loadMonth(); await p.doCalc();
  p.carryOff('E1', 'add'); p.ATT_DIRTY = true; await p.saveAtt();
  const w = s.rows('2026-12', 'E1')[0] || {};
  eq([w.custom_own, draft(s), p.shown(), lines(s.post('payroll_calc', { ym: '2027-01' }).results[0])], ['2026-12|E1|A', [], [], []], 'R2-1 PAY_ATT_FW_FROM=' + JSON.stringify(fw) + '：記號有寫、12 月與 1 月都沒有');
  eq(String(w.hours_manual), '0', 'R2-2 　本店時數照打卡、不會被凍結成 0（之後補打卡照樣算）');
  const q = browser(s); await q.loadMonth(); q.edit('E2', { extra_ot: 1 }); await q.saveAtt();
  eq((s.rows('2026-12', 'E1')[0] || {}).custom_own, '2026-12|E1|A', 'R2-3 　之後改別人再存 → 記號還在');
}
{ // 直接把格子刪空（不按按鈕），舊存法也要記得住
  const s = env({ fw: '2027-01', input: [row('2026-11', 'E1', ADD)] }), p = browser(s); await p.loadMonth();
  p.edit('E1', { custom_add_label: '', custom_add_amt: 0 }); await p.saveAtt();
  eq([(s.rows('2026-12', 'E1')[0] || {}).custom_own, draft(s)], ['2026-12|E1|A', []], 'R2-4 舊存法：直接刪空格子 → 一樣記成當月沒有');
}

console.log('── R3 金額壞值 ──');
const BAD = { '900oops': { custom_add_more: '[{"label":"津貼","amt":"900oops"}]' }, 'oops': { custom_add_more: '[{"label":"津貼","amt":"oops"}]' }, '沒有金額': { custom_add_more: '[{"label":"津貼"}]' }, 'null 金額': { custom_add_more: '[{"label":"津貼","amt":null}]' }, 'true': { custom_add_more: '[{"label":"津貼","amt":true}]' },
  '名稱是物件': { custom_add_more: '[{"label":{"a":1},"amt":900}]' }, '元素是數字': { custom_add_more: '[900]' }, '元素是 null': { custom_add_more: '[null]' }, '第一筆 900oops': { custom_add_label: '津貼', custom_add_amt: '900oops' }, '第一筆 1.2.3': { custom_add_label: '津貼', custom_add_amt: '1.2.3' } };
for (const k of Object.keys(BAD)) {
  const s = env({ input: [row('2026-11', 'E1', Object.assign({ custom_ded_label: '制服', custom_ded_amt: 200 }, BAD[k]))] }), i = s.post('payroll_inputs', { ym: '2026-12', att_fmt: 2 });
  s.post('payroll_calc', { ym: '2026-12' });
  const L = s.post('payroll_finalize', { ym: '2026-12', lock: true });
  eq([draft(s), !!((i.inputs.E1._carry || {}).err || {}).add, ((i.custom_carry || {}).errors || []).length, L.error], [[['扣制服', 200]], true, 1, 'custom_add_broken'], 'R3-1 上個月加薪壞值「' + k + '」→ 不沿用、有錯誤、擋鎖定；扣款照帶');
  const d = env({ input: [row('2026-12', 'E1', Object.assign({ custom_ded_label: '制服', custom_ded_amt: 200 }, BAD[k]))] }), i2 = d.post('payroll_inputs', { ym: '2026-12', att_fmt: 2 });
  d.post('payroll_calc', { ym: '2026-12' });
  eq([draft(d), !!i2.inputs.E1.custom_add_more_error, d.post('payroll_finalize', { ym: '2026-12', lock: true }).error], [[['扣制服', 200]], true, 'custom_add_broken'], 'R3-2 當月自己的壞值「' + k + '」→ 不算 900、標錯、擋鎖定');
}
for (const v of ['200oops', 'oops', true]) {
  const s = env({ input: [row('2026-11', 'E1', Object.assign({}, ADD, { custom_ded_label: '制服', custom_ded_amt: v }))] });
  s.post('payroll_calc', { ym: '2026-12' });
  eq([draft(s), s.post('payroll_finalize', { ym: '2026-12', lock: true }).error], [[['津貼', 1000]], 'custom_add_broken'], 'R3-3 上個月扣款壞值 ' + JSON.stringify(v) + ' → 不沿用、擋鎖定；加薪照帶');
  const d = env({ input: [row('2026-12', 'E1', { custom_ded_label: '制服', custom_ded_amt: v })] }), i = d.post('payroll_inputs', { ym: '2026-12', att_fmt: 2 }).inputs;
  d.post('payroll_calc', { ym: '2026-12' });
  eq([draft(d), !!i.E1.custom_ded_error, d.post('payroll_finalize', { ym: '2026-12', lock: true }).error], [[], true, 'custom_add_broken'], 'R3-4 當月扣款壞值 ' + JSON.stringify(v) + ' → 標錯、擋鎖定');
  const p = browser(d); await p.loadMonth(); p.edit('E2', { extra_ot: 1 }); const b4 = JSON.stringify(d.__DATA.input); await p.saveAtt();
  eq([p.last()[1], JSON.stringify(d.__DATA.input) === b4], [true, true], 'R3-5 　畫面不讓存（不可以用 0 蓋掉原始資料）');
  d.post('payroll_input_set', { ym: '2026-12', inputs: Object.assign({}, i, { E2: { extra_ot: 1 } }) });
  eq(d.rows('2026-12', 'E1')[0].custom_ded_amt, v, 'R3-6 　不認得這個錯誤的舊頁面硬存 → 壞掉的原始資料留著，不變成 0');
}
{ // 已鎖定的上個月：明細金額壞掉
  const s = env({ run: [{ ym: '2026-11', emp_id: 'E1', name: '代號E1', store: ST, status: 'final', gross: 1, deduction: 1, net: 1 }], item: [{ ym: '2026-11', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'custom_add', item_label: '津貼', qty: '', rate: '', amount: '900oops', source: 'auto' }] });
  s.post('payroll_calc', { ym: '2026-12' });
  eq([draft(s), s.post('payroll_finalize', { ym: '2026-12', lock: true }).error], [[], 'custom_add_broken'], 'R3-7 上個月已鎖定、明細金額壞掉 → 不沿用 900、擋鎖定');
}
{ // 送進來的壞值：存檔、計算都不收
  const s = env({ input: [] }), b4 = JSON.stringify(s.__DATA);
  for (const x of [{ custom_add_amt: '900oops' }, { custom_ded_amt: 'oops' }, { custom_add_more: [{ label: 'a', amt: '900oops' }] }, { custom_add_more: 'x' }, { custom_add_more: [5] }]) {
    const a = s.post('payroll_input_set', { ym: '2026-12', inputs: { E1: x } }), c = s.post('payroll_calc', { ym: '2026-12', inputs: { E1: x } });
    eq([a.ok, a.error, c.ok, c.error, JSON.stringify(s.__DATA) === b4], [false, 'custom_bad', false, 'custom_bad', true], 'R3-8 送來 ' + JSON.stringify(x) + ' → 存檔、計算都拒絕、一格不寫');
  }
  const N = env({ input: [row('2026-11', 'E1', { custom_add_label: '津貼', custom_add_amt: '1,200', custom_add_more: '[{"label":"b","amt":"３００"},{"label":"c","amt":-50}]' })] });
  N.post('payroll_calc', { ym: '2026-12' });
  eq(draft(N), [['津貼', 1200], ['b', 300], ['c', -50]], 'R3-9 看得懂的寫法（千分位、全形、負數）照常沿用，不誤擋');
}

console.log('── R4 存檔成功、重算失敗 ──');
for (const [nm, bad] of [['寫鎖忙碌', { ok: false, error: 'busy', message: '系統忙碌' }], ['紅字天數錯誤', { ok: false, error: 'red_days_bad', message: '紅字天數不是數字' }], ['斷線（沒有訊息）', { ok: false, error: 'network' }]]) {
  const s = env({ input: [row('2026-11', 'E1', ADD)] }), p = browser(s); await p.loadMonth(); await p.doCalc();
  eq(p.shown(), [['津貼', 1000]], 'R4-0 前提：草稿含沿用 1000');
  p.carryOff('E1', 'add'); p.ATT_DIRTY = true; p.__fail = { payroll_calc: bad }; p.log.toasts.length = 0; await p.saveAtt();
  eq([s.rows('2026-12', 'E1')[0].custom_own, p.RESULTS.length, p.CARRY, p.last()[1], /沒有完成/.test(p.last()[0]), p.els.saveAttBtn.textContent === '✓ 存檔完成'], ['2026-12|E1|A', 0, null, true, true, false], 'R4-1 ' + nm + '：有存進去、舊金額不留在畫面（匯出、列印看 RESULTS）、提示說重算沒完成、不寫「✓ 存檔完成」');
  p.log.posts.length = 0; await p.toggleLock();
  eq([p.log.posts.length, p.last()[1]], [0, true], 'R4-2 　這時按鎖定 → 不送、提示先重新計算');
  p.__fail = null; eq([await p.doCalc(), p.shown(), p.CALC_STALE], [true, [], false], 'R4-3 　之後重新計算成功 → 恢復顯示新的數字');
}
{ // 別的存檔後重算（獎金）同一套；以及重讀同一個月不可以把舊草稿放回來
  const s = env({ input: [] }), p = browser(s); await p.loadMonth(); await p.doCalc();
  p.BONUS = [{ emp_id: 'E1', bonus_type: 'sales', label: '獎', amount: 100 }]; p.__fail = { payroll_calc: { ok: false, error: 'busy', message: '系統忙碌' } };
  await p.saveBonus(p.els.saveAttBtn);
  eq([p.RESULTS.length, p.last()[1], /沒有完成/.test(p.last()[0])], [0, true, true], 'R4-4 存獎金後重算失敗 → 同樣不留舊金額、不說完成');
  await p.loadMonth(); eq([p.RESULTS.length, p.CALC_STALE], [0, true], 'R4-5 重讀這個月（草稿還是舊的）→ 仍不顯示舊金額');
  p.__fail = null; await p.doCalc(); await p.loadMonth(); eq([p.RESULTS.length > 0, p.CALC_STALE], [true, false], 'R4-6 重算成功後重讀 → 正常顯示');
  p.__fail = { payroll_support_decide: { ok: true, recalc: false } }; await p.supDecide('E1', 'MZTGF', 'auto', 1);
  eq([p.RESULTS.length, p.last()[1]], [0, true], 'R4-7 支援差異改成打卡值、後端存後重算沒成功 → 同樣不顯示舊金額');
  p.__fail = null; await p.doCalc(); p.__fail = { payroll_config_set: { ok: true }, payroll_calc: { ok: false, error: 'busy', message: '系統忙碌' } };
  p.CFG_ST = ST; await p.setMode('full_ot_mode', 'x');
  eq([p.RESULTS.length, p.last()[1]], [0, true], 'R4-8 改計薪方式後重算失敗 → 同樣不顯示舊金額');
}

console.log('── R5 整版退回上一版：舊匯出程式讀不到名稱 ──');
{
  const SEC = '機密名稱', input = [row('2026-11', 'E1', { custom_add_label: SEC + '甲', custom_add_amt: 1000, custom_add_more: '[{"label":"' + SEC + '乙","amt":500}]', custom_ded_label: SEC + '丙', custom_ded_amt: 200 }), row('2026-11', 'E2', { custom_add_label: SEC + '丁', custom_add_amt: '7oops' })];
  const world = () => { const m = GS.make({ payroll: true, now: GS.T('2027-01-05T10:00:00'), self: { roster: [], approved: [], events: [], leave: [] } }); m.sb.console = { log() {}, warn() {}, error() {}, info() {} };
    m.post = (b) => { m.run('PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {}; PAY_SF_READ_BAD = {};'); return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ admin_key: 'ADM' }, b)) } }).text); }; return m; };
  const m = world(), meta = JSON.parse(m.run('JSON.stringify({n:PAY_SHEET_NAME,s:PAY_SHEETS})'));
  const put = (k, rs) => { const c = meta.s[k].filter((x) => x !== 'custom_own'), sh = m.self.insertSheet(meta.n[k]); sh.values.push(c.slice()); rs.forEach((r) => sh.values.push(c.map((x) => (r[x] === undefined ? '' : r[x])))); };
  put('master', [E('E1'), E('E2')]); put('holiday', HOL); put('store', [{ code: ST, name: '甲店', active: 'true' }]); put('input', input);
  const calc = m.post({ action: 'payroll_calc', store: ST, ym: '2026-12' });
  eq([calc.ok, calc.custom_carry.list[0].add], [true, [[SEC + '甲', 1000], [SEC + '乙', 500]]], 'R5-0 前提：新版真的寫出含沿用的草稿，畫面拿得到名稱');
  /* 舊版程式換進同一份試算表（真的整版退回）：匯出 w5、再跑一次舊版計算 */
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'carryback-')); fs.mkdirSync(path.join(tmp, 'apps-script'));
  fs.readdirSync(path.join(ROOT, 'apps-script')).filter((f) => /\.gs$/.test(f)).forEach((f) => { let t = null; try { t = cp.execFileSync('git', ['-C', ROOT, 'show', BASE + ':apps-script/' + f], { encoding: 'utf8', maxBuffer: 1 << 27, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { t = null; } if (t !== null) fs.writeFileSync(path.join(tmp, 'apps-script', f), t); });
  const ask = (reqs, sheets) => { fs.writeFileSync(path.join(tmp, 'in.json'), JSON.stringify({ sheets, reqs }));
    fs.writeFileSync(path.join(tmp, 'run.js'), `const G=require(${JSON.stringify(path.join(ROOT, 'tests/helpers/gs-sandbox'))});const a=JSON.parse(require('fs').readFileSync(${JSON.stringify(path.join(tmp, 'in.json'))},'utf8'));
      const m=G.make({payroll:true,now:G.T('2027-01-05T10:00:00'),self:{roster:[],approved:[],events:[],leave:[]}}); m.sb.console={log(){},warn(){},error(){},info(){}};
      a.sheets.forEach(([k,v])=>{const s=m.self.getSheetByName(k)||m.self.insertSheet(k); s.values.length=0; v.forEach(r=>s.values.push(r));});
      if (m.run('typeof payCarryMap_')!=='undefined') throw new Error('不是舊版');
      const out=a.reqs.map(b=>{m.run('PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {};'); return JSON.parse(m.sb.doPost({postData:{contents:JSON.stringify(b)}}).text);});
      process.stdout.write(JSON.stringify({out,sheets:Object.keys(m.self.sh).map(k=>[k,m.self.sh[k].values])}));`);
    return JSON.parse(cp.execFileSync(process.execPath, [path.join(tmp, 'run.js')], { encoding: 'utf8', maxBuffer: 1 << 27, env: Object.assign({}, process.env, { GS_ROOT: tmp }) })); };
  const dump = () => Object.keys(m.self.sh).map((k) => [k, m.self.sh[k].values]);
  const reqs = ['w1', 'w2', 'w3', 'w4', 'w5'].map((v) => ({ admin_key: 'ADM', action: 'payroll_shadow_export', whitelist_version: v, ym: '2026-12' }));
  const r1 = ask(reqs, dump());
  const W5 = r1.out[4], oi = JSON.parse(W5.tables.run.find((r) => r.emp_id === 'E1').ot_info);
  eq([r1.out.map((x) => x.ok), r1.out.map((x) => JSON.stringify(x).indexOf(SEC) >= 0)], [[true, true, true, true, true], [false, false, false, false, false]], 'R5-1 草稿：退回後舊程式 w1～w5 匯出都找不到沿用名稱');
  eq([!!oi.carry, oi.carry && oi.carry.add.map((x) => x[1])], [true, [1000, 500]], 'R5-2 　（前提）舊程式確實有把 ot_info.carry 帶出去，裡面只剩金額');
  const fin = J(m.self.sh[meta.n.run].values), h = fin[0].indexOf('status'); fin.slice(1).forEach((r) => { r[h] = 'final'; });
  const r2 = ask(reqs, dump().map(([k, v]) => [k, k === meta.n.run ? fin : v]));
  eq(r2.out.map((x) => [x.ok, JSON.stringify(x).indexOf(SEC) >= 0]), reqs.map(() => [true, false]), 'R5-3 已鎖定列：同樣找不到');
  // 退回期間舊程式重算過草稿、之後再升回新版：錯位的名稱不可以認到別人頭上，草稿判過期 → 重算後恢復
  const r3 = ask([{ admin_key: 'ADM', action: 'payroll_calc', store: ST, ym: '2026-12' }], dump());
  r3.sheets.forEach(([k, v]) => { const sh = m.self.getSheetByName(k) || m.self.insertSheet(k); sh.values.length = 0; v.forEach((r) => sh.values.push(r)); });
  const back = m.post({ action: 'payroll_month', store: ST, ym: '2026-12', att_fmt: 2 });
  eq([r3.out[0].ok, back.carry_recalc, back.custom_carry.list.map((x) => [x.emp_id, x.add, x.ded])], [true, true, [['E1', [[SEC + '甲', 1000], [SEC + '乙', 500]], [[SEC + '丙', 200]]]]], 'R5-4 退回期間舊程式算過 → 升回新版開頁自動重算，名稱與金額都對');
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('── R6 來源已改、草稿沒重算：後端不回舊金額 ──');
{
  const s = env({ input: [row('2026-11', 'E1', ADD)] }); s.post('payroll_calc', { ym: '2026-12' }); s.post('payroll_calc', { ym: '2026-12', store: 'SSLHQ' });
  const g0 = s.post('payroll_get', { ym: '2026-12' });
  eq([g0.run.length, 'carry_stale' in g0, JSON.stringify(g0).indexOf('carry_names') < 0], [2, false, true], 'R6-0 沒過期 → payroll_get 照舊（不多欄位）');
  s.__DATA.run.push({ ym: '2026-12', emp_id: 'H1', name: '別店', store: 'SSLHQ', status: 'draft', gross: 5, deduction: 0, net: 5, ot_info: '' });
  s.nov().custom_add_amt = 2000;
  const g = s.post('payroll_get', { ym: '2026-12' });
  eq([g.ok, g.run.map((r) => r.emp_id), g.item.length, g.carry_stale], [true, ['H1'], 0, [ST]], 'R6-1 payroll_get：過期那家店的薪資列與明細都不回、標明是哪家；別家店照回');
  s.__DATA.run.forEach((r) => { r.status = 'final'; });
  eq([s.post('payroll_get', { ym: '2026-12' }).run.length, 'carry_stale' in s.post('payroll_get', { ym: '2026-12' })], [3, false], 'R6-2 已鎖定 → 不受影響');
  s.__DATA.run.forEach((r) => { r.status = 'draft'; });
  const real = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 }); eq(real.carry_recalc, true, 'R6-3 （前提）平常開頁會自動重算');
  s.nov().custom_add_amt = 3000;
  vm.runInContext("var __c = handlePayrollCalc; handlePayrollCalc = function () { return { ok: false, error: 'busy' }; };", s);
  for (const b of [{ att_fmt: 2 }, {}]) {
    const m = s.post('payroll_month', Object.assign({ ym: '2026-12' }, b)), txt = JSON.stringify([m.run, m.custom_carry]);
    eq([m.ok, m.carry_stale, m.run && m.run.status, m.run && m.run.results, /2000/.test(txt), 'fp' in (m.run || {})], [true, true, 'draft', [], false, false], 'R6-4 payroll_month 自動重算失敗（' + (b.att_fmt ? '新' : '舊') + '頁面）→ 不回舊薪資列、舊清單，只回狀態');
  }
  vm.runInContext('handlePayrollCalc = __c;', s);
  eq(lines(s.post('payroll_month', { ym: '2026-12', att_fmt: 2 }).run.results[0]), [['津貼', 3000]], 'R6-5 之後重算成功 → 新的數字');
}
finished = true;
console.log('\n' + pass + ' 通過，' + fail + ' 失敗');
if (fail) process.exitCode = 1;
})().catch((e) => { finished = true; console.error(e); process.exitCode = 1; });
