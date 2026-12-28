/* 自訂加扣沿用：外部審查各輪測試共用的「後端＋瀏覽器」。前端是從 payroll.html 抓真的函式（saveAtt、doCalc、toggleLock…）接真的後端跑；資料全部虛構。
 * 環境變數 CC_REF＝git 版本：改用那一版的 Payroll.gs 與 payroll.html 跑同一份測試（用來確認「修正前會紅」）。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const { load, ftEmp } = require('./payroll-vm');
const ROOT = path.join(__dirname, '..', '..');
const at = (f) => process.env.CC_REF ? cp.execFileSync('git', ['-C', ROOT, 'show', process.env.CC_REF + ':' + f], { encoding: 'utf8', maxBuffer: 1 << 27 }) : fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = at('payroll.html'), GS_SRC = process.env.CC_REF ? at('apps-script/Payroll.gs') : undefined;
const J = (x) => JSON.parse(JSON.stringify(x));
const ST = 'SSLGF';
const E = (id, o) => ftEmp(Object.assign({ emp_id: id, name: '代號' + id }, o || {}));
const row = (ym, emp, o) => Object.assign({ ym, emp_id: emp, store: ST, hours: '', extra_ot: 0, personal_h: '', sick_h: '', menstrual_h: '', disaster_h: '', annual_h: '', deduct_days: '', work_days: '', holiday_h: '',
  wage_override: 0, dorm_override: '', meal_on: 0, full_attend: 0, support: '[]', updated_at: 't', hours_manual: '2', custom_add_label: '', custom_add_amt: 0, custom_add_more: '[]', custom_ded_label: '', custom_ded_amt: 0 }, o || {});
const ADD = { custom_add_label: '津貼', custom_add_amt: 1000 };
const HOL = ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02'].map((ym) => ({ ym, red_days: 9, dates: '', note: '', store: '' }));
function env(o) {
  o = o || {};
  const s = load({ today: '2027-01-05', payrollSrc: o.src || GS_SRC, data: { master: J(o.master || [E('E1'), E('E2')]), input: J(o.input || []), run: J(o.run || []), item: J(o.item || []), holiday: J(HOL), config: [], bonus: [], audit: [], leave_type: [], leave_span: [], leave_event: [], xmap: [], cost_snapshot: [],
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
  const log = { toasts: [], posts: [], alerts: [], bad: [] }, NEW = HTML.includes('function customApply(');
  const btn = () => ({ disabled: false, textContent: '', title: '', classList: { add(x) { log.done = x; }, remove() { log.done = ''; } } });
  const els = { saveAttBtn: btn(), lockBtn: btn() };
  const c = vm.createContext({ console: { warn() {} }, setTimeout: () => 0, setInterval: () => 1, clearInterval() {}, log, $: (id) => els[id] || null, ym: () => c.__ym, __ym: ym || '2026-12', STORE: ST, XSUP_FROM: '2026-11',
    STATUS: 'draft', RESULTS: [], ATT: {}, ATT0: {}, ATT_FMT: 0, ATT_VER: '', ATT_DIRTY: false, ATT_KEY: '', MASTER: [], CARRY: null, CARRY_STALE: false, ELEC_STALE: false, CFG: {}, CFG_ST: '', renderCfg() {}, confirmLeaveAtt: () => true, supEmpName: (x) => x, supStoreName: (x) => x, ASOF: null, COST_SNAP: null, STORE_LIST: [], BONUS: [], BONUS_KEY: '',
    RES_GEN: {}, ELEC_PEND: {}, MON_UNSURE: {}, LOAD_INFLIGHT: null, LOCK_BUSY: false, BOOT_BUSY: 0, WRITING: 0, WRITE_WAITERS: [], LOAD_WAITERS: [], NOT_IN_PAY: [], ZERO_RATIO: [], LEAVE_MM: [], DUPX_ON: false, HOL_GAP: [], ATT_FOREIGN_MSG: 'F', SAVE_UNSURE_MSG: 'S',
    toast: (t, bad) => { log.toasts.push([String(t), !!bad]); }, alert: (t) => log.alerts.push(String(t)), confirm: () => true, prompt: () => 'x',
    markAttDirty() { c.ATT_DIRTY = true; }, setBusy() {}, renderAtt() {}, renderRun() {}, renderSlipSel() {}, renderElec() {}, elecBtns() {}, vClear() {}, vDrop() {}, scopeLimited: () => false, supCrossBlock: () => false, asofFromCalc() {}, lockBlockedBox: (e, m) => log.alerts.push(m), costTotals: () => ({}), costStable: () => ({}), costDetail: () => ({}),
    setResults: (a) => { c.RESULTS = a || []; }, post: async (act, b) => { log.posts.push([act, J(b)]); if (c.__fail && c.__fail[act]) return J(c.__fail[act]); return s.post(act, b); } });
  vm.runInContext([line('const n=v=>'), line('const supIsAuto='), line('const ATT_PUNCH_COLS='), line('const ATT_QTR_COLS='), line('const ATT_QTR_MAX='), line('const ATT_SUP_ALIAS='), line('const CALC_INPUTS '), line('const CARRY_STALE_MSG='), line('const CALC_STALE_MSG='), line('const CARRY_OK='), line('const carryMd='), line('let CALC_STALE='), line('let CUST0='), line('let OUT_SEEN='), line('const CUSTOM_KEYS='), line('const CUSTOM_UNSAVED_MSG='), line('const customBlank='), line('const CUSTOM_LABEL='), line('const CUSTOM_OUT_DIRTY_MSG='), line('const CUSTOM_OUT_STALE_MSG='), line('const CUSTOM_OUT_UNSURE_MSG='), line('const BACK_OLD_MSG='), "var nf=x=>String(x);"]
    .concat(['writeFence', 'attBtnIdle', 'attForeign', 'bonusForeign', 'dataStop', 'readBusy', 'loadingStop', 'wpost', 'wakeWriteWaiters', 'writeIdle', 'elecPending', 'monUnsure', 'monBlocked', 'attSendable', 'attClone', 'attFmtFrom', 'attFw', 'attLegacyRow', 'attIsManual', 'attFieldEdited', 'attQtrOk', 'attQtrBad', 'attSupKey', 'attSupQtrBad', 'attCalcBody', 'attQtrStop', 'attQtrCell', 'attQtrMsgCell', 'attQtrList', 'attHumanSet',
      'attSavePayload', 'attAfterSave', 'attRevert', 'saveAtt', 'clearAtt', 'attClearConfirm', 'doCalc', 'doCalcAfterLoad', 'saveFX', 'saveBonus', 'toggleLock', 'carrySame', 'carryOff', 'carryAfterSave', 'carryAsk', 'customList', 'customEditMap', 'customCopy', 'supDecide', 'setMode', 'calcPend', 'calcDone', 'calcFailed', 'customConflict', 'customOn', 'customApply', 'customBase', 'customVal', 'customNow', 'customBody', 'customChanged', 'customDirty', 'customLate', 'customSet', 'attNoCustom', 'attStrip', 'carryTag', 'carryTagHtml', 'addCustomAdd', 'customName', 'customAmt', 'customOne', 'customOutStop', 'backAsk', 'backNew', 'outCheck'].map((f) => fnSrc(f))).join('\n'), c);
  c.log = log; c.els = els;
  /** 開頁：跟 loadMonth 套用回應的方式一樣（那幾行直接從 payroll.html 抓） */
  const applyLines = ["if(r.run){setResults(r.run.results||[],STORE)", 'ELEC_STALE=(!!r.elec_stale', 'CARRY_STALE=!!r.carry_stale', 'CALC_STALE=!!CALC_PEND'].map((h) => { const i = HTML.indexOf(h); return i < 0 ? '' : HTML.slice(i, HTML.indexOf('\n', i)); }).join('\n');
  c.loadMonth = async () => { const r = c.__r = s.post('payroll_month', { ym: c.__ym, att_fmt: 2 }); if (!r.ok) return false; c.CARRY = r.custom_carry || null; c.ATT = r.inputs || {}; c.attFmtFrom(r); if (NEW) c.customApply(r); c.ATT_DIRTY = false; c.MASTER = r.master; c.ATT_KEY = c.BONUS_KEY = ST + '|' + c.__ym;
    vm.runInContext("(function(r,reqKey){" + applyLines + "\n})(__r,STORE+'|'+ym())", c); return true; };
  /** 改出勤格子。自訂項的鍵（custom_*）換成在格子裡打字；其他照寫進 ATT */
  c.edit = (emp, o) => { const x = Object.assign({}, o);
    if (NEW) { ['add', 'ded'].forEach((g) => { const l = x['custom_' + g + '_label'], a = x['custom_' + g + '_amt']; if (l !== undefined || a !== undefined) c.type(emp, g, 0, l, a); delete x['custom_' + g + '_label']; delete x['custom_' + g + '_amt']; });
      if (x.custom_add_more) { x.custom_add_more.forEach((m, i) => c.type(emp, 'add', i + 1, m.label, m.amt)); delete x.custom_add_more; } }
    Object.assign(c.ATT[emp] = c.ATT[emp] || {}, x); c.ATT_DIRTY = true; };
  c.document = { getElementById: () => null };
  /** 在格子裡打字：side＝add｜ded、i＝第幾筆（0 起）、name／amt＝打進去的字（undefined＝不動那一格）。舊版（CC_REF）走它自己的 ATT 寫法 */
  c.type = (emp, side, i, name, amt) => {
    const el = (v) => ({ value: String(v), validity: { badInput: false } });
    if (NEW) { if (name !== undefined) c.customSet(emp, side, i, 0, el(name)); if (amt !== undefined) c.customSet(emp, side, i, 1, el(amt)); }
    else { const A = c.ATT[emp] = c.ATT[emp] || {}; if (side === 'add' && i > 0) { A.custom_add_more = A.custom_add_more || []; while (A.custom_add_more.length < i) A.custom_add_more.push({ label: '', amt: 0 }); if (name !== undefined) A.custom_add_more[i - 1].label = name; if (amt !== undefined) A.custom_add_more[i - 1].amt = c.n(amt); }
      else { if (name !== undefined) A['custom_' + side + '_label'] = name; if (amt !== undefined) A['custom_' + side + '_amt'] = c.n(amt); } }
    c.ATT_DIRTY = true;
  };
  c.off = (emp, side) => { c.carryOff(emp, side); c.ATT_DIRTY = true; };
  /** 出勤格子裡現在的自訂項（有內容的），形狀同 shown：[[名稱,金額],…,['扣名稱',金額]] */
  c.grid = (emp) => { const id = emp || 'E1', f = (L) => (L || []).filter((x) => String(x[0]).trim() || c.n(x[1])).map((x) => [x[0], c.n(x[1])]);
    return f(NEW ? c.customVal(id, 'add') : c.customList(c.ATT[id], 'add')).concat(f(NEW ? c.customVal(id, 'ded') : c.customList(c.ATT[id], 'ded')).map((x) => ['扣' + x[0], x[1]])); };
  c.last = () => log.toasts[log.toasts.length - 1] || ['', false];
  c.shown = (emp) => { const r = c.RESULTS.find((x) => x.emp_id === (emp || 'E1')); return r ? lines(r) : null; };
  return c;
}
/** 直接打 API 的測試用：把一份請求換成「剛開頁的現行薪資頁」會送的樣子——自訂項從 inputs 拿出來，改放 custom（現在的指紋＋inputs 給的值，沒給就是現況）。
 *  post(動作,內容)＝打後端的方法；後端沒給 custom_base（2026-11 以前、舊版後端）＝原樣送。 */
function withCustom(post, act, b, clear) {
  const base = (post('payroll_inputs', Object.assign({ ym: b.ym, att_fmt: 2 }, b.store ? { store: b.store } : {})) || {}).custom_base;
  if (!base || b.custom !== undefined) return b;
  if (act === 'payroll_finalize' && b.run_ver === undefined) b = Object.assign({ run_ver: post('payroll_status', Object.assign({ ym: b.ym }, b.store ? { store: b.store } : {})).run_ver }, b);   // 剛開頁＝畫面上就是現在這份草稿（2026-12-29）
  const by = {}, inputs = {}, list = (A) => [[A.custom_add_label, A.custom_add_amt]].concat((A.custom_add_more || []).map((x) => [x.label, x.amt])).map((x) => [x[0] === undefined ? '' : x[0], x[1] === undefined ? '' : x[1]]);
  Object.keys(base.by).concat(Object.keys(b.inputs || {})).forEach((id) => { const B = base.by[id] || { add: { fp: base.none, v: [] }, ded: { fp: base.none, v: [] } }, A = (b.inputs || {})[id] || {};
    by[id] = clear ? { add: { fp: B.add.fp }, ded: { fp: B.ded.fp } } : { add: { fp: B.add.fp, v: 'custom_add_amt' in A || 'custom_add_more' in A ? list(A) : B.add.v }, ded: { fp: B.ded.fp, v: 'custom_ded_amt' in A ? [[A.custom_ded_label === undefined ? '' : A.custom_ded_label, A.custom_ded_amt]] : B.ded.v } }; });
  Object.keys(b.inputs || {}).forEach((id) => { const o = Object.assign({}, b.inputs[id]); Object.keys(o).forEach((k) => { if (/^custom_/.test(k) || k === '_carry') delete o[k]; }); inputs[id] = o; });
  return Object.assign({}, b, { inputs, custom: { by } });
}
module.exports = { withCustom, ROOT, HTML, ST, J, E, row, ADD, HOL, env, lines, draft, fnSrc, line, browser };
