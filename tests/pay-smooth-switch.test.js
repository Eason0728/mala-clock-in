/* 薪酬頁切換順暢包（2026-12-07，feat/payroll-smooth-switch）——不開瀏覽器，抓 payroll.html 的函式原文丟進 vm 實跑（同 pay-rw-mutex.test.js 的做法）。
 *   A 讀取中可以再切：被取代的舊讀取晚回來不套用、不讓整頁一直灰；還在排隊沒送出的不送
 *   B 名單自動同步只擋同一家店（所有月份）的月資料讀取；別家店照讀；其他寫入照舊全擋；規則一（寫入遇到寫入在途不送）不變
 *   C 切換時開著的分頁跟月資料同時讀；同一支不重發；月資料沒帶指紋（可能自動重算）→ 趨勢重抓；舊店的打卡紀錄不套到新店
 *   D 讀取過久提示（20 秒）＋重試：重試只送讀取、只套用一次、名單同步不多送；沒送出的原請求不送；重試也照規則二排隊
 *   E 先顯示上次結果：只有切換才顯示、新資料到了收掉、讀取失敗留著；覆蓋層期間任何寫入不送；舊資料不進表單（ATT／MASTER／BONUS／RESULTS／RUN_FP／MON_UNSURE）
 *   覆蓋層的真畫面（複本消毒、按鈕停用、灰底、提示列）在 tests/ui/pay-smooth-switch-e2e.py（Chromium＋WebKit）。
 * 用法：node tests/pay-smooth-switch.test.js（結束碼 0＝全過；沒跑到最後＝3） */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const H = fs.readFileSync(path.join(process.env.PAY_HTML_ROOT || ROOT, 'payroll.html'), 'utf8');
let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後（有 Promise 永遠沒完成）'); process.exitCode = 3; } });
const ok = (c, n, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra))); };
function fnSrcFrom(T, name) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(T);
  if (!m) throw new Error('找不到函式 ' + name);
  let d = 0, j = T.indexOf('{', m.index);
  for (; j < T.length; j++) { if (T[j] === '{') d++; else if (T[j] === '}' && --d === 0) break; }
  return T.slice(m.index, j + 1);
}
function constSrc(T, name) { const m = new RegExp('const ' + name + '=[^\\n]*').exec(T); if (!m) throw new Error('找不到 const ' + name); return m[0].replace(/\/\/.*$/, ''); }
const clone = (x) => JSON.parse(JSON.stringify(x));
const defer = () => { let res; const p = new Promise(r => { res = r; }); return { p, res }; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const settle = async () => { await sleep(15); };
const noop = () => {};

const FN = ['readBusy', 'loadingStop', 'wpost', 'wakeWriteWaiters', 'writeBlocks', 'writeIdle', 'writeFence', 'doCalcAfterLoad', 'doCalc', 'loadMonth', 'setBusy', 'monUnsure', 'dataStop', 'bonusForeign', 'attForeign', 'saveFX',
  'saveBonus', 'saveMaster', 'saveMasterAfterSync', 'masterEditLock', 'autoSyncMaster', 'autoSyncMaster1', 'syncCurStore', 'switchStore', 'tabLoadsNow', 'loadDash', 'loadPunch', 'loadGroup', 'vKey', 'vGet', 'vSet', 'vClear', 'vDrop',
  'ovLoadEvt', 'ovSwitch', 'ovWant', 'loadBarInfo', 'loadRetry', 'snapTime', 'monUnsureStop', 'readExportStop', 'exportCSV', 'exportExcel', 'exportPDF', 'printSlip', 'supDecide', 'saveAtt', 'clearAtt', 'toggleLock', 'saveCfg', 'saveStores', 'saveLeaveTypes', 'saveLeaveEvents', 'saveElec', 'bootstrapFromRoster', 'attClone', 'customOn', 'customApply', 'customBase', 'customVal', 'customNow', 'customBody', 'customLate', 'customConflict', 'attNoCustom', 'attStrip', 'calcPend', 'calcDone', 'calcFailed'];

/* 假後端＋假畫面。
 *   hold：這些動作先不回（payroll_month 的回應內容＝「發出當下」的後端，最壞情況）；release(a,i) 放行第 i 支還沒回的。
 *   queueMonth：payroll_month 先排在「本頁代轉佇列」，release 時才算送出——送出前呼叫端的 opt.stale() 為 true＝不送、回 superseded（同 bridgeCallQueued）。 */
function mk(opt) {
  opt = opt || {};
  const log = { posts: [], bodies: {}, toasts: [], served: [], staffSync: 0, renderPunch: 0, renderDash: 0, renderGroup: 0, snaps: [], ls: [] };
  const SRV = {
    S: { master: [{ emp_id: 'S1', name: '甲', base: 1 }], bonus: [{ emp_id: 'S1', amount: 100 }], att: { S1: { hours: 8 } }, run: { results: [{ emp_id: 'S1', net: 1000 }], fp: 'fpS' }, ver: 1 },
    T: { master: [{ emp_id: 'T1', name: '乙', base: 2 }], bonus: [{ emp_id: 'T1', amount: 200 }], att: { T1: { hours: 9 } }, run: { results: [{ emp_id: 'T1', net: 2000 }], fp: 'fpT' }, ver: 1 },
    U: { master: [{ emp_id: 'U1', name: '丙', base: 3 }], bonus: [], att: { U1: { hours: 7 } }, run: { results: [{ emp_id: 'U1', net: 3000 }], fp: 'fpU' }, ver: 1 },
  };
  const pending = {}, hold = new Set(opt.hold || []);
  const monResp = (st, ym) => { const S = SRV[st]; return { ok: true, ym, store: st, inputs: clone(S.att), bonuses: clone(S.bonus), master: clone(S.master), config: { daily_hours: 8 }, stores: [{ code: 'S' }, { code: 'T' }, { code: 'U' }], annual: {}, has_clock: true, holidays: [],
    run: S.run ? Object.assign({ status: 'draft', results: clone(S.run.results) }, S.run.fp ? { fp: S.run.fp + ':' + ym + ':v' + S.ver } : {}) : null, _ver: S.ver }; };
  const elem = (id) => ({ id, disabled: false, style: {}, value: '', textContent: '', innerHTML: '', classList: { add: noop, remove: noop, toggle: noop, contains: (c) => c === 'on' && ('p-' + ctx._panel) === id }, setAttribute: noop, removeAttribute: noop, isConnected: true });
  const els = {};
  const body = { classList: { _on: false, toggle(c, v) { if (c === 'loading') { body.classList._on = !!v; log.loadingFlips = (log.loadingFlips || 0) + 1; } } } };
  const ctx = {
    STORE: 'S', _ym: '2026-11', ym: () => ctx._ym, _panel: 'run', RES_GEN: {}, LOAD_SEQ: 0, LOAD_INFLIGHT: null, LOAD_WAITERS: [], VGEN: 0, VCACHE: {}, CUST0: null, CUST: {}, CARRY: null, CARRY_STALE: false, CALC_STALE: false, CALC_PEND: {}, CALC_PSEQ: 0, CALC_STALE_MSG: 'CS', ATT0: {}, MON_UNSURE: {}, ELEC_PEND: {}, HOLEMP: [], HOLEMP_OTHER: [], ELEC_DAYS: null, ELEC_KEY: '', ELEC_STALE: false,
    WRITING: 0, WRITE_WAITERS: [], WRITE_AS: {}, BOOT_BUSY: 0, BUSY_N: 0, MSYNC_RUN: null, MSYNC: null, MASTER_WAIT: false, setTimeout, setInterval: () => 0, clearInterval: noop, ONCE: {}, Date, Map, Object, JSON, Promise, Intl,
    OT_PERIOD: {}, HAS_CLOCK: true, SAME_NAME: [], DIR_WARN: [], NOT_IN_PAY: [], ZERO_RATIO: [], LEAVE_MM: [], DUPX_ON: false, HOL_GAP: [], ANNUAL: {}, SUPA: null, SUP_OPEN: {}, ROSTER_MISS: [], ATT_DIRTY: false, CFGSRC: {}, QUOTA: null, QUOTA_KEY: '', RESULTS: [], STATUS: 'draft', ASOF: null, COST_SNAP: null, RUN_FP: null,
    STORES_OK: true, LOCK_BUSY: false, LT_VER: 0, LEV_VER: 0, LT_LIST: [], LEV_LIST: [], LT_ST: '', LEV_ST: '', CFG_DIRTY: {}, PUNCH_STORE: '', DASH: [],
    ATT: {}, BONUS: [], MASTER: [], CFG: {}, STORE_LIST: [], ATT_KEY: '', BONUS_KEY: '', MASTER_ST: '', CFG_ST: '', SAVE_UNSURE_MSG: 'U', ATT_FOREIGN_MSG: 'F', BR_BUSY: '系統忙碌，請稍後再試',
    SNAP: new Map(), SNAP_MAX: 12, OV_KEY: '', OV_FAIL: '', OV_ON: false, LOAD_TICK: null, SLOW_MS: 20000,
    $: (id) => (els[id] = els[id] || elem(id)), toast: (t) => log.toasts.push(t), alert: noop, confirm: () => true, prompt: () => '原因', esc: (s) => String(s), scopeLimited: () => false, supCrossBlock: () => false, attQtrStop: () => false, attCalcBody: () => [{}, []], CALC_INPUTS: () => ({}),
    confirmLeaveAtt: () => true, attFollowTop: noop, localStorage: { setItem: (k, v) => log.ls.push([k, v]) }, setResults: (l) => { ctx.RESULTS = l; }, elecBtns: noop, renderElec: noop, showLoadError: noop, renderStoreSel: noop, hideLoadError: noop, showClockMode: noop, clearAttDirty: () => { ctx.ATT_DIRTY = false; },
    closeQuota: noop, renderEmp: noop, renderAtt: noop, renderCfg: noop, renderRun: noop, renderSlipSel: noop, renderBonus: noop, applyHol: noop, attFmtFrom: noop, cfgShown: () => false, monMixedRecheck: async (k) => { log.mixed = (log.mixed || []).concat(k); }, attGuardUi: noop, lockPageSig: () => 'pg', asofFromCalc: noop, renderStaffSync: noop,
    loadStaffSync: () => { log.staffSync++; }, renderDash: () => { log.renderDash++; }, renderPunch: () => { log.renderPunch++; }, renderGroup: () => { log.renderGroup++; },
    MON_UNSURE_MSG: 'MU', attFw: () => false, attClearConfirm: () => 'x', supEmpName: (x) => x, supStoreName: (x) => x, window: { print: () => { log.printed = (log.printed || 0) + 1; } }, applyBrand: () => { log.brand = (log.brand || []).concat(ctx.STORE + (ctx.LOAD_INFLIGHT ? ':讀取中' : ':讀完')); },
    loadBarRender: noop, ovPanel: () => ctx._panel, ovSync: () => { ctx.OV_ON = !!ctx.ovWant(); },   // 只有畫面那一半換成假的（OV_ON＝要不要顯示），判斷用真的 ovWant
    snapTake: (pids, key) => { const cur = ctx.STORE + '|' + ctx._ym; key = key || cur; if (key !== cur) return; const ent = ctx.SNAP.get(key) || {}; pids.forEach(p => { ent[p] = { html: 'snap:' + key + ':' + p + ':' + JSON.stringify(ctx.RESULTS), at: Date.now() }; }); ctx.SNAP.set(key, ent); log.snaps.push(key + ':' + pids.join(',')); },
    loadRetryBtn: null,
    document: { body, querySelector: (q) => (q === '#nav button.on' ? { dataset: { p: ctx._panel } } : null), activeElement: null, getElementById: () => null },
    post: (a, body2, o) => {
      log.posts.push(a); (log.bodies[a] = log.bodies[a] || []).push(Object.assign({ _ym: ctx._ym, _store: ctx.STORE }, clone(body2 || {})));
      const st = ctx.STORE, ymNow = ctx._ym;
      const serve = (fn) => {
        if (a === 'payroll_month' && opt.queueMonth) {   // 先在本頁排隊：放行時才算送出
          const d = defer(); (pending[a] = pending[a] || []).push({ d, go: () => { if (o && typeof o.stale === 'function' && o.stale()) return { ok: false, error: 'superseded' }; log.served.push(a + ':' + st + '|' + ymNow); return fn(); } });
          return d.p;
        }
        log.served.push(a + ':' + st + '|' + ymNow);
        if (hold.has(a)) { const snap = a === 'payroll_month' ? fn() : null; const d = defer(); (pending[a] = pending[a] || []).push({ d, go: () => (a === 'payroll_month' ? snap : fn()) }); return d.p; }
        return Promise.resolve(fn());
      };
      if (a === 'payroll_month') {
        if (opt.failMonth && opt.failMonth(st, ymNow)) return serve(() => ({ ok: false, error: 'timeout', message: '等候逾時' }));
        return serve(() => monResp(st, ymNow));
      }
      if (a === 'payroll_master_set' && body2 && body2.mode === 'autosync') return serve(() => { if (opt.autosyncThrow) throw new Error('x'); const S = SRV[body2.store]; S.master.push({ emp_id: body2.store + 'N', name: '新人' }); S.ver++; return { ok: true, store: body2.store, autosync: { added: [{ emp_id: body2.store + 'N', name: '新人', is_full_time: 'false', hire_date: '2026-11-01', leave_date: '' }], changed: [], flags: [], recent: [] } }; });
      if (a === 'payroll_trend') return serve(() => ({ ok: true, months: [{ ym: ymNow, has: true, v: SRV[st].ver }] }));
      if (a === 'payroll_punch') return serve(() => ({ ok: true, rows: [{ store: st }], roster: [] }));
      if (a === 'payroll_group') return serve(() => ({ ok: true, ym: ymNow, rows: [] }));
      if (a === 'payroll_calc') return serve(() => ({ ok: true, results: [{ emp_id: st + '1', net: 9999 }], config: {} }));
      return serve(() => ({ ok: true, count: 1, config: {} }));
    },
  };
  vm.createContext(ctx);
  vm.runInContext(constSrc(H, 'wsKey') + '\n' + FN.map(n => fnSrcFrom(H, n)).join('\n'), ctx);
  const release = async (a, i) => { const q = (pending[a] || []).filter(x => !x.done); const t = i == null ? q : [q[i]]; for (const x of t) { x.done = true; let v; try { v = x.go(); x.d.res(v); } catch (e) { x.d.res(Promise.reject(e)); } } await settle(); };
  const open = (a) => (pending[a] || []).filter(x => !x.done).length;
  return { ctx, log, SRV, release, open, els, body };
}
const count = (log, a) => log.posts.filter(x => x === a).length;
const isWrite = (a) => /_set$|_finalize$|payroll_calc$|_decide$|payroll_bootstrap$|_clear$/.test(a);

(async () => {
  /* ═════ A ═════ */
  console.log('══ A 讀取中可以再切 ══');
  {
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    c.switchStore('T'); await settle();
    ok(E.open('payroll_month') === 1 && E.body.classList._on === true, 'A1-1 切到 T：月資料在途、畫面標讀取中');
    c.switchStore('U'); await settle();
    ok(E.open('payroll_month') === 2 && c.LOAD_INFLIGHT && c.LOAD_INFLIGHT.key === 'U|2026-11', 'A1-2 讀取中再切到 U：不用等 T 回來就發 U 的讀取', E.log.posts);
    ok(c.BUSY_N === 1, 'A1-3 兩支讀取在途，忙碌只佔 1 格（被取代的 T 不另佔）', c.BUSY_N);
    await E.release('payroll_month', 1);
    ok(c.MASTER_ST === 'U' && c.MASTER[0].emp_id === 'U1' && c.ATT_KEY === 'U|2026-11', 'A1-4 U 先回來：套用 U');
    ok(E.body.classList._on === false && c.BUSY_N === 0, 'A1-5 U 讀完畫面立刻恢復可按（T 還卡在 Google 也一樣）', { on: E.body.classList._on, n: c.BUSY_N });
    await E.release('payroll_month', 0);
    ok(c.MASTER_ST === 'U' && c.MASTER[0].emp_id === 'U1' && c.ATT_KEY === 'U|2026-11' && c.BONUS.length === 0, 'A1-6 T 晚回來（舊請求比新請求晚回）：不套用、畫面仍是 U');
    ok(E.body.classList._on === false && c.BUSY_N === 0, 'A1-7 T 晚回來不會讓忙碌計數變負或亂掉', c.BUSY_N);
  }
  {
    // 被取代的舊讀取先回來（新的還在路上）：不可以放開忙碌（第 2 輪：防線要有測試守著）
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    c.switchStore('T'); await settle(); c.switchStore('U'); await settle();
    await E.release('payroll_month', 0);
    ok(c.BUSY_N === 1 && E.body.classList._on === true && c.LOAD_INFLIGHT && c.LOAD_INFLIGHT.key === 'U|2026-11', 'A1-8 被取代的 T 先回來、U 還在讀：畫面仍是讀取中（舊讀取結束不放開忙碌）', { n: c.BUSY_N, on: E.body.classList._on });
    await E.release('payroll_month');
    ok(c.BUSY_N === 0 && E.body.classList._on === false && c.MASTER_ST === 'U', 'A1-9 U 回來才放開');
  }
  {
    // A→B→A：第一次 A 的回應是舊版本（後端之後改過），切回 A 的新讀取先回來
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx; c.STORE = 'T';
    c.switchStore('S'); await settle();        // S 第一支（v1）
    c.switchStore('T'); await settle();        // T
    E.SRV.S.ver = 7; E.SRV.S.master = [{ emp_id: 'S1', name: '甲', base: 77 }];
    c.switchStore('S'); await settle();        // S 第二支（v7）
    await E.release('payroll_month', 2);
    ok(c.MASTER_ST === 'S' && c.MASTER[0].base === 77, 'A2-1 切走再切回：套用最新那支（v7）');
    await E.release('payroll_month', 0); await E.release('payroll_month', 0);
    ok(c.MASTER[0].base === 77 && c.STORE === 'S' && c.BUSY_N === 0, 'A2-2 第一次 S（v1）與 T 晚回來：都不套用，主檔仍是 v7', c.MASTER);
  }
  {
    // 本頁代轉佇列：還沒送出就被取代＝不送
    const E = mk({ queueMonth: true });
    const c = E.ctx;
    c.switchStore('T'); await settle();
    c.switchStore('U'); await settle();
    await E.release('payroll_month');   // 兩支都輪到名額
    ok(E.log.served.filter(x => x.startsWith('payroll_month')).join() === 'payroll_month:U|2026-11', 'A3-1 T 的讀取還在本頁排隊時切到 U：T 不送（名額讓給 U），只送 U', E.log.served);
    ok(c.MASTER_ST === 'U' && c.BUSY_N === 0 && !c.MON_UNSURE['T|2026-11'] && !c.MON_UNSURE['U|2026-11'], 'A3-2 被取代的不當成讀取失敗（不設讀取失敗旗標、不跳錯）', c.MON_UNSURE);
  }
  {
    // 真的 bridgeCallQueued：名額滿時排隊的讀取被取代 → 不送、名額交給下一位
    const calls = [], waits = [];
    const bctx = { BR_MAX: 3, BR_RUN: 0, BR_Q: [], BR_RETRY: 2, BR_BUSY: '忙', BR_BUSY_WAIT_MS: 1, setTimeout,
      bridgeCall: (a) => { calls.push(a); const d = defer(); waits.push(d); return d.p; } };
    vm.createContext(bctx);
    vm.runInContext(constSrc(H, 'SUPERSEDED') + '\n' + ['brSlot', 'brFree', 'bridgeCallQueued'].map(n => fnSrcFrom(H, n)).join('\n'), bctx);
    const p1 = bctx.bridgeCallQueued('w1', {}), p2 = bctx.bridgeCallQueued('w2', {}), p3 = bctx.bridgeCallQueued('w3', {});
    let staleFlag = false;
    const p4 = bctx.bridgeCallQueued('payroll_month', {}, () => staleFlag);
    const p5 = bctx.bridgeCallQueued('payroll_month_new', {}, () => false);
    await settle();
    ok(calls.join() === 'w1,w2,w3' && bctx.BR_RUN === 3, 'A4-1 代轉同時 3 件：第 4、5 件在本頁排隊');
    staleFlag = true; waits[0].res({ ok: true }); await settle();
    const r4 = await p4;
    ok(r4.error === 'superseded' && calls.indexOf('payroll_month') < 0, 'A4-2 輪到時已被取代：不送、回 superseded', { r4, calls });
    ok(calls.slice(-1)[0] === 'payroll_month_new' && bctx.BR_RUN === 3, 'A4-3 名額直接交給下一位（新的讀取），在途數不多算也不少算', { calls, run: bctx.BR_RUN });
    waits.slice(1).forEach(d => d.res({ ok: true })); await p1; await p2; await p3; await p5; await settle();
    ok(bctx.BR_RUN === 0 && bctx.BR_Q.length === 0, 'A4-4 全部結束：名額歸零', bctx.BR_RUN);
  }
  {
    // 直連（?k=）：送出前看 stale
    let fetched = 0;
    const dctx = { EMBED: false, API: 'x', ADMIN_KEY: 'k', STORE: 'S', location: { pathname: '/' }, DIRECT_TIMEOUT_MS: 1000, AbortController, setTimeout, clearTimeout, toast: noop, JSON, Object, fetch: async () => { fetched++; return { text: async () => '{"ok":true}' }; } };
    vm.createContext(dctx);
    vm.runInContext(constSrc(H, 'SUPERSEDED') + '\n' + fnSrcFrom(H, 'post'), dctx);
    const r1 = await dctx.post('payroll_month', {}, { stale: () => true });
    const r2 = await dctx.post('payroll_month', {}, { stale: () => false });
    ok(r1.error === 'superseded' && r2.ok === true && fetched === 1, 'A5 直連模式：已被取代的讀取不送；沒被取代照送', { r1, fetched });
  }
  ok(!/body\.loading \.mstep\{[^}]*pointer-events:none/.test(H) && !/body\.loading \.monthbar input\[type=month\]\{[^}]*pointer-events/.test(H) && /body\.loading main\{[^}]*pointer-events:none/.test(H),
    'A6 讀取中「上個月／下個月」與月份欄可以按（不再 pointer-events:none）；真正的表單區讀取中照舊不能按');

  /* ═════ B ═════ */
  console.log('══ B 名單自動同步只擋同一家店 ══');
  {
    const E = mk({ hold: ['payroll_master_set'] });
    const c = E.ctx;
    await c.loadMonth(); c.MASTER_ST = 'S';
    const as = c.autoSyncMaster('S', { store: 'S', staff: [] }); await settle();
    ok(c.WRITING === 1 && c.WRITE_AS.S === 1, 'B1-0 S 店自動同步在途（WRITING 照舊包含它）', { W: c.WRITING, AS: c.WRITE_AS });
    const n0 = count(E.log, 'payroll_month');
    c.switchStore('T'); await settle();
    ok(count(E.log, 'payroll_month') === n0 + 1 && E.log.bodies.payroll_month.slice(-1)[0]._store === 'T', 'B1-1 切到別家店 T：不用等 S 的同步，立刻發 T 的讀取', E.log.posts);
    ok(c.MASTER_ST === 'T' && c.MASTER.every(e => e.emp_id[0] === 'T'), 'B1-2 T 的資料先套用（不含 S 的主檔）');
    const tb = c.saveBonus(null); await settle();
    ok(count(E.log, 'payroll_bonus_set') === 0 && E.log.toasts.slice(-1)[0] === '存取中…', 'B1-3 規則一不變：同步在途時按「儲存獎金」照舊不送、提示「存取中…」', E.log.toasts.slice(-2));
    await tb;
    await E.release('payroll_master_set'); await as;
    ok(c.MASTER_ST === 'T' && !c.MASTER.some(e => e.emp_id === 'SN'), 'B1-4 S 的同步寫完：不併進 T 的畫面主檔', c.MASTER);
    ok(c.WRITING === 0 && Object.keys(c.WRITE_AS).length === 0, 'B1-5 同步結束：在途計數歸零', c.WRITE_AS);
  }
  {
    const E = mk({ hold: ['payroll_master_set'] });
    const c = E.ctx;
    await c.loadMonth(); c.MASTER_ST = 'S';
    const as = c.autoSyncMaster('S', { store: 'S', staff: [] }); await settle();
    const n0 = count(E.log, 'payroll_month');
    c._ym = '2026-10'; c.ovSwitch(); const lm = c.loadMonth(); await settle();
    ok(count(E.log, 'payroll_month') === n0, 'B2-1 同一家店換月份：S 的同步沒結束前不發讀取（月資料帶整家店主檔）', E.log.posts.slice(-3));
    await E.release('payroll_master_set'); await as; await lm; await settle();
    ok(count(E.log, 'payroll_month') === n0 + 1 && E.log.bodies.payroll_month.slice(-1)[0]._ym === '2026-10', 'B2-2 同步寫完才發 S 十月的讀取');
    ok(c.MASTER.some(e => e.emp_id === 'SN') && c.MASTER_ST === 'S', 'B2-3 讀回來的主檔含同步帶入的新人（之後儲存主檔不會把新人蓋掉）', c.MASTER);
  }
  {
    const E = mk({ hold: ['payroll_master_set'] });
    const c = E.ctx;
    await c.loadMonth(); c.MASTER_ST = 'S';
    const as = c.autoSyncMaster('S', { store: 'S', staff: [] }); await settle();
    const n0 = count(E.log, 'payroll_month');
    const lm = c.loadMonth(); await settle();
    ok(count(E.log, 'payroll_month') === n0, 'B3-1 同店同月重讀：照樣等同步');
    await E.release('payroll_master_set'); await as; await lm;
    ok(count(E.log, 'payroll_month') === n0 + 1 && c.MASTER.some(e => e.emp_id === 'SN'), 'B3-2 同步完才讀，讀到新人');
  }
  {
    // 店名寫法：空白＝SSLGF、大小寫
    const E = mk({ hold: ['payroll_master_set'] });
    const c = E.ctx;
    c.WRITING = 1; c.WRITE_AS = { SSLGF: 1 };
    ok(c.writeBlocks('') === true && c.writeBlocks('sslgf') === true && c.writeBlocks('SSLGF') === true, 'B4-1 同步的店是 SSLGF：空白、小寫都視為同一家（等）');
    ok(c.writeBlocks('T') === false, 'B4-2 別家店 T 不等');
    ok(c.writeBlocks() === true && c.writeBlocks(null) === true, 'B4-3 不帶店（假別、事件日、背景同步）＝照舊等全部寫入');
    c.WRITING = 2; c.WRITE_AS = { SSLGF: 1 };
    ok(c.writeBlocks('T') === true, 'B4-4 另外還有一筆不是自動同步的寫入：別家店也要等（同改版前）');
    c.WRITING = 0; c.WRITE_AS = {};
  }
  {
    // 別的寫入（存獎金）在途：任何店的讀取照舊等
    const E = mk({ hold: ['payroll_bonus_set'] });
    const c = E.ctx;
    await c.loadMonth(); c.ATT_KEY = c.BONUS_KEY = 'S|2026-11';
    const sb = c.saveBonus(null); await settle();
    const n0 = count(E.log, 'payroll_month');
    c.switchStore('T'); await settle();
    ok(count(E.log, 'payroll_month') === n0, 'B5-1 存獎金在途時切到 T：照舊排隊（只有名單自動同步放寬）');
    await E.release('payroll_bonus_set'); await sb; await settle(); await settle();
    ok(E.log.bodies.payroll_month.some(b => b._store === 'T'), 'B5-2 存完才讀 T');
  }
  {
    // 別家店同步還在途時，另一筆寫入結束：排隊的讀取要被叫醒（不是等到 WRITING 歸零）
    const E = mk({ hold: ['payroll_master_set', 'payroll_bonus_set'] });
    const c = E.ctx;
    await c.loadMonth(); c.MASTER_ST = 'S'; c.ATT_KEY = c.BONUS_KEY = 'S|2026-11';
    const sb = c.saveBonus(null); await settle();
    c.WRITING--; const as = c.autoSyncMaster('S', { store: 'S', staff: [] }); c.WRITING++; await settle();   // 存獎金先送出（WRITING 已 1）；同步是之後才開始的（模擬切店前就開始的同步）
    c.WRITING = 2;
    const n0 = count(E.log, 'payroll_month');
    c.switchStore('T'); await settle();
    ok(count(E.log, 'payroll_month') === n0, 'B6-1 存獎金＋S 同步都在途：T 的讀取等');
    c.WRITING = 1; await E.release('payroll_bonus_set'); c.WRITING = 1; await sb; await settle(); await settle();
    ok(E.log.bodies.payroll_month.some(b => b._store === 'T') && E.open('payroll_master_set') === 1, 'B6-2 存獎金結束、S 同步還沒結束：T 的讀取被叫醒直接發', { posts: E.log.posts, w: c.WRITING });
    await E.release('payroll_master_set'); await as;
  }
  {
    const E = mk({ autosyncThrow: true });
    const c = E.ctx; c.MASTER_ST = 'S';
    await c.autoSyncMaster('S', { store: 'S', staff: [] });
    ok(c.WRITING === 0 && Object.keys(c.WRITE_AS).length === 0, 'B7 同步丟例外：在途計數照樣歸零（不會永遠擋住 S 的讀取）', { W: c.WRITING, AS: c.WRITE_AS });
  }

  /* ═════ C ═════ */
  console.log('══ C 切換時其他分頁同時讀 ══');
  {
    const E = mk({ hold: ['payroll_month', 'payroll_trend'] });
    const c = E.ctx; c._panel = 'dash';
    c.switchStore('T'); await settle();
    ok(E.log.posts.indexOf('payroll_trend') > E.log.posts.indexOf('payroll_month') && E.open('payroll_month') === 1 && count(E.log, 'payroll_trend') === 1,
      'C1-1 停在儀表板切門市：月資料還沒回來就同時發趨勢（月資料先發）', E.log.posts);
    await E.release('payroll_month');
    ok(count(E.log, 'payroll_trend') === 1, 'C1-2 月資料回來（有指紋＝沒重算）又叫一次 loadDash：同一支在讀，不重發');
    await E.release('payroll_trend');
    ok(E.log.renderDash === 1 && count(E.log, 'payroll_trend') === 1, 'C1-3 趨勢回來畫一次', E.log.renderDash);
  }
  {
    const E = mk({ hold: ['payroll_month', 'payroll_trend'] });
    const c = E.ctx; c._panel = 'dash'; E.SRV.T.run.fp = '';   // 這次後端自動重算過（不帶指紋）
    c.switchStore('T'); await settle();
    E.SRV.T.ver = 5;   // 重算寫了新草稿
    await E.release('payroll_month');
    ok(count(E.log, 'payroll_trend') === 2, 'C2-1 月資料沒帶指紋（可能自動重算）：趨勢丟掉重抓一次', E.log.posts);
    await E.release('payroll_trend', 0);
    ok(count(E.log, 'payroll_trend') === 2, 'C2-2 先前那支（重算前）回來：不採用，也不再多發第三支');
    await E.release('payroll_trend');
    ok(E.log.renderDash === 1 && c.VCACHE[c.vKey('dash')][0].v === 5, 'C2-3 畫的是重算後的趨勢', c.VCACHE[c.vKey('dash')]);
  }
  {
    const E = mk({ hold: ['payroll_month', 'payroll_punch'] });
    const c = E.ctx; c._panel = 'punch';
    c.switchStore('T'); await settle();
    ok(count(E.log, 'payroll_punch') === 1 && E.open('payroll_month') === 1, 'C3-1 停在打卡紀錄切門市：同時發打卡紀錄');
    await E.release('payroll_month');
    ok(count(E.log, 'payroll_punch') === 1, 'C3-2 月資料回來又叫 loadPunch：同一支在讀，不重發');
    c.switchStore('U'); await settle();
    await E.release('payroll_punch', 0);
    ok(E.log.renderPunch === 0 && !c.VCACHE['punch:|U|2026-11'], 'C3-3 T 的打卡紀錄在切到 U 之後才回來：不畫、不記到 U 名下', { r: E.log.renderPunch, keys: Object.keys(c.VCACHE) });
    await E.release('payroll_month'); await E.release('payroll_punch');
    ok(E.log.renderPunch >= 1 && c.VCACHE['punch:|U|2026-11'] && c.VCACHE['punch:|U|2026-11'].rows[0].store === 'U', 'C3-4 U 的打卡紀錄照常畫', Object.keys(c.VCACHE));
  }
  {
    const E = mk({ hold: ['payroll_month', 'payroll_group'] });
    const c = E.ctx; c._panel = 'group';
    c.switchStore('T'); await settle();
    ok(count(E.log, 'payroll_group') === 1 && E.open('payroll_month') === 1, 'C4-1 停在集團總覽切門市：同時發總覽');
    await E.release('payroll_month'); await E.release('payroll_group');
    ok(count(E.log, 'payroll_group') === 1 && E.log.renderGroup === 1, 'C4-2 月資料回來不重發總覽、總覽畫一次', E.log.posts);
  }

  /* ═════ D ═════ */
  console.log('══ D 讀取過久＋重試 ══');
  {
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    c.loadMonth(); await settle();
    let info = c.loadBarInfo();
    ok(info.h === '' && info.retry === false, 'D1-1 剛開始讀：不顯示提示');
    c.LOAD_INFLIGHT.t0 = Date.now() - 19000; info = c.loadBarInfo();
    ok(info.h === '' && info.retry === false, 'D1-2 19 秒：還不顯示');
    c.LOAD_INFLIGHT.t0 = Date.now() - 25000; info = c.loadBarInfo();
    ok(/還在讀取（已等 25 秒）/.test(info.h) && info.retry === true, 'D1-3 25 秒：顯示「還在讀取（已等 25 秒）」＋重試', info);
    ok(c.SLOW_MS === 20000 && /let SLOW_MS=20000;/.test(H), 'D1-4 門檻 20 秒');
    // 重試
    const n0 = count(E.log, 'payroll_month'), s0 = E.log.staffSync;
    E.SRV.S.ver = 3; E.SRV.S.master = [{ emp_id: 'S1', name: '甲', base: 33 }];   // 原請求送出後後端變了：重試讀到的是新的
    const rp = c.loadRetry(); await settle();
    ok(count(E.log, 'payroll_month') === n0 + 1 && c.loadBarInfo().h === '', 'D2-1 按重試：再發一支讀取、秒數歸零（提示收起）');
    await E.release('payroll_month', 1);   // 重試那支先回
    await E.release('payroll_month', 0);   // 原請求後回
    await rp;
    ok(c.MASTER[0].base === 33, 'D2-2 重試與原請求都回來（原請求後回）：只套用重試那支，舊的不蓋回來', c.MASTER);
    ok(E.log.staffSync === s0 + 1, 'D2-3 只套用一次：名單比對／自動同步只觸發一次', E.log.staffSync - s0);
    ok(!E.log.posts.some(isWrite), 'D2-4 整個重試過程沒有送任何寫入', E.log.posts);
    ok(c.BUSY_N === 0 && E.body.classList._on === false && !c.LOAD_INFLIGHT, 'D2-5 結束：畫面恢復');
  }
  {
    // 原請求後回、而且是失敗：不可蓋掉重試成功的結果
    const E = mk({ hold: ['payroll_month'], failMonth: () => E.ctx._failNext && !(E.ctx._failNext = false) });
    const c = E.ctx;
    c._failNext = true; c.loadMonth(); await settle();
    const rp = c.loadRetry(); await settle();
    await E.release('payroll_month', 1); await rp;
    await E.release('payroll_month', 0); await settle();
    ok(!c.MON_UNSURE['S|2026-11'] && c.ATT_KEY === 'S|2026-11' && c.OV_FAIL === '', 'D3 原請求後回而且失敗：不設讀取失敗旗標、不顯示失敗', { mu: c.MON_UNSURE, of: c.OV_FAIL });
  }
  {
    // 原請求還在本頁排隊（沒送出）就按重試：原請求不送
    const E = mk({ queueMonth: true });
    const c = E.ctx;
    c.loadMonth(); await settle();
    const rp = c.loadRetry(); await settle();
    await E.release('payroll_month'); await rp;
    ok(E.log.served.filter(x => x.startsWith('payroll_month')).length === 1 && c.ATT_KEY === 'S|2026-11', 'D4 原請求還沒送出就按重試：原請求不送，只送一次', E.log.served);
  }
  {
    // 重試照規則二排隊
    const E = mk({ hold: ['payroll_bonus_set'] });
    const c = E.ctx; await c.loadMonth(); c.ATT_KEY = c.BONUS_KEY = 'S|2026-11';
    const sb = c.saveBonus(null); await settle();
    const n0 = count(E.log, 'payroll_month');
    const rp = c.loadRetry(); await settle();
    ok(count(E.log, 'payroll_month') === n0, 'D5-1 存檔在途時按重試：讀取照樣排隊等寫入');
    await E.release('payroll_bonus_set'); await sb; await rp; await settle();
    ok(count(E.log, 'payroll_month') >= n0 + 1, 'D5-2 寫入結束才發');
  }
  {
    // 讀取失敗（有覆蓋層／沒覆蓋層）：提示列有重試
    const E = mk({ failMonth: (st) => st === 'T' });
    const c = E.ctx;
    await c.loadMonth();
    await c.switchStore('T');
    const info = c.loadBarInfo();
    ok(c.OV_FAIL === 'T|2026-11' && info.retry === true && /沒有讀取成功/.test(info.h) && c.MON_UNSURE['T|2026-11'] === 1, 'D6 讀取失敗：提示「沒有讀取成功」＋重試；讀取失敗旗標照舊設', info);
  }

  {
    // 同一個店月接手（例：等回應時這個店月重算過、自動重讀；或程式又叫一次 loadMonth）：計秒起點沿用，不從 0 重算；換店月才重算；重試另外歸零（D2-1）
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    c.loadMonth(); await settle();
    const old = Date.now() - 25000; c.LOAD_INFLIGHT.t0 = old;
    c.loadMonth(); await settle();
    ok(c.LOAD_INFLIGHT.t0 === old && c.loadBarInfo().retry === true, 'D7-1 同一個店月接手：沿用計秒起點（已等 25 秒的提示不會被歸零藏起來）', c.LOAD_INFLIGHT.t0 - old);
    c.switchStore('T'); await settle();
    ok(c.LOAD_INFLIGHT.t0 > old + 20000 && c.loadBarInfo().h === '', 'D7-2 換到別家店：從 0 開始算');
    await E.release('payroll_month');
  }
  {
    // 讀取在排隊等名單同步：重試沒有用 → 提示講在等什麼、不給重試鈕
    const E = mk({ hold: ['payroll_master_set'] });
    const c = E.ctx;
    await c.loadMonth(); c.MASTER_ST = 'S';
    const as = c.autoSyncMaster('S', { store: 'S', staff: [] }); await settle();
    const lm = c.loadMonth(); await settle();
    c.LOAD_INFLIGHT.t0 = Date.now() - 25000;
    const info = c.loadBarInfo();
    ok(c.LOAD_INFLIGHT.waitW === true && /正在等同仁名單同步或剛才的儲存完成（已等 25 秒），完成後會自動讀取最新資料，不用按重試/.test(info.h) && info.retry === false && !/Google 回應比較慢/.test(info.h), 'D8-1 同店讀取在等名單同步：提示「正在等同仁名單同步或剛才的儲存完成…不用按重試」、不給重試鈕', info);
    await E.release('payroll_master_set'); await as; await settle();
    ok(!c.LOAD_INFLIGHT || c.LOAD_INFLIGHT.waitW === false, 'D8-2 同步結束：不再標等待');
    await lm;
    ok(c.LOAD_INFLIGHT === null && c.MASTER.some(e => e.emp_id === 'SN'), 'D8-3 同步完自動讀好（讀到新人）');
  }

  /* ═════ F 匯出／列印（第 2 輪）═════ */
  console.log('══ F 讀取中不匯出、不列印 ══');
  {
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    c.loadMonth(); await E.release('payroll_month');
    const tryAll = () => { const went = []; ['exportCSV', 'exportExcel', 'exportPDF', 'printSlip'].forEach(n => { const p0 = E.log.printed || 0; try { c[n](); if ((E.log.printed || 0) > p0) went.push(n); } catch (e) { went.push(n + '(往下跑了)'); } }); return went; };
    c.switchStore('T'); await settle();
    E.log.toasts.length = 0;
    let went = tryAll();
    ok(went.length === 0 && E.log.toasts.length === 4 && E.log.toasts.every(t => t === '讀取中…'), 'F1 切店後新資料還沒回來：Excel／CSV／PDF／薪資單列印都不送（不會匯出上一家店的金額），提示「讀取中…」', { went, t: E.log.toasts });
    await E.release('payroll_month');
    c.switchStore('S'); await settle();   // 看過的 S：覆蓋層
    c.LOAD_INFLIGHT = null;               // 模擬：讀取已結束但覆蓋層還在（讀取失敗留著）
    ok(c.OV_ON === true, 'F2-0 覆蓋層顯示中');
    went = tryAll();
    ok(went.length === 0, 'F2 覆蓋層顯示中（讀取已結束）：一樣不匯出、不列印', went);
    c.OV_ON = false;
    const p0 = E.log.printed || 0; c.printSlip();
    ok((E.log.printed || 0) === p0 + 1 && c.readExportStop() === false, 'F3 讀完、沒有覆蓋層：照常列印（對照組）');
    ok(/function printSlip\(\)\{ if\(monUnsureStop\(\)\) return; if\(readExportStop\(\)\) return;/.test(H) && ['exportCSV', 'exportExcel', 'exportPDF'].every(n => new RegExp('function ' + n + '\\(\\)\\{\\n  if\\(monUnsureStop\\(\\)\\) return; if\\(readExportStop\\(\\)\\) return;').test(H)), 'F4 四個出口：第一行讀取失敗旗標（原規則不變）、第二行讀取中');
    await E.release('payroll_month');
  }
  /* ═════ H 第 3 輪：同店同月的背景同步後重讀期間放行匯出（主管選乙）═════ */
  console.log('══ H 同店同月背景同步後重讀：放行；其他照擋 ══');
  {
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    c.loadMonth(); await E.release('payroll_month');
    const applied = c.RESULTS;
    E.SRV.S.run.results = [{ emp_id: 'S1', net: 7777 }]; E.SRV.S.run.fp = '';   // 重讀時後端會自動重算成別的數字（回來前畫面不知道）
    c.loadMonth(undefined, undefined, undefined, { invalidate: 'att', expOk: true }); await settle();   // 背景打卡對照同步完的重讀（syncXmap）
    E.log.toasts.length = 0; const p0 = E.log.printed || 0;
    c.printSlip();
    ok(c.LOAD_INFLIGHT && c.LOAD_INFLIGHT.expOk && c.readExportStop() === false && (E.log.printed || 0) === p0 + 1 && E.log.toasts.length === 0, 'H1-1 背景對照同步後的同店同月重讀在途：列印／匯出放行');
    ok(c.RESULTS === applied && JSON.stringify(c.RESULTS) === JSON.stringify([{ emp_id: 'S1', net: 1000 }]), 'H1-2 放行時用的就是最後一次成功套用的月資料（同步不動草稿，RESULTS 從那次載入後沒換過）', c.RESULTS);
    c._ym = '2026-10';
    ok(c.readExportStop() === true, 'H2-0 防線：畫面上的月份跟在途重讀的店月不同（還沒開始新的讀取的那一瞬間）就擋');
    c._ym = '2026-11';
    c.switchStore('T'); await settle();
    const went = []; ['exportCSV', 'exportExcel', 'exportPDF', 'printSlip'].forEach(n => { const q = E.log.printed || 0; try { c[n](); if ((E.log.printed || 0) > q) went.push(n); } catch (e) { went.push(n + '(往下跑了)'); } });
    ok(went.length === 0 && c.readExportStop() === true, 'H2 重讀期間切到別家店：擋', went);
    await E.release('payroll_month');
  }
  {
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    c.loadMonth(); await E.release('payroll_month');
    c.loadMonth(undefined, undefined, undefined, { invalidate: 'att', expOk: true }); await settle();
    c._ym = '2026-10'; c.ovSwitch(); c.loadMonth(); await settle(); c._ym = '2026-11'; c.ovSwitch(); c.loadMonth(); await settle();
    ok(c.readExportStop() === true, 'H3 切走又切回同一個月（切換觸發的讀取，不帶 expOk）：擋');
    await E.release('payroll_month');
    c.loadMonth(undefined, undefined, undefined, { expOk: true }); await settle();
    c.OV_KEY = 'S|2026-11';
    ok(c.readExportStop() === true, 'H4 這個店月是使用者剛切過來的（OV_KEY）：就算重讀帶 expOk 也擋');
    c.OV_KEY = ''; c.loadRetry(); await settle();
    ok(c.readExportStop() === true, 'H5 重讀期間按重試：新的那支不帶 expOk → 擋（保守）');
    await E.release('payroll_month');
  }
  {
    // 存檔後的重讀但畫面不是存後的值：照擋
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    await (async () => { c.loadMonth(); await E.release('payroll_month'); })();
    c.ATT_KEY = c.BONUS_KEY = 'S|2026-11';
    const ca = c.clearAtt(); await settle();
    ok(count(E.log, 'payroll_input_set') === 1 && c.LOAD_INFLIGHT && c.readExportStop() === true, 'H6 清除工時存好後的重讀（草稿還沒重算＝畫面不是存後的值）：擋');
    await E.release('payroll_month'); await ca;
    c.ATT_KEY = 'S|2026-11';
    const sd = c.supDecide('S1', 'T', 'auto', 1, null); await settle();
    ok(count(E.log, 'payroll_support_decide') === 1 && c.LOAD_INFLIGHT && c.readExportStop() === true, 'H7 差異決定存好後的重讀（後端改了手填列）：擋');
    await E.release('payroll_month'); await sd;
    c.loadMonth(); await settle();
    ok(c.readExportStop() === true, 'H8 存檔失敗後的重讀（選舉假名單失敗、鎖定結果不明、解鎖後都走不帶 expOk 的 loadMonth）：擋');
    await E.release('payroll_month');
    const calls = (H.match(/loadMonth\([^)]*expOk:true[^)]*\)/g) || []);
    ok(calls.length === 2 && /payroll_xmap_set[\s\S]{0,200}expOk:true/.test(H) && /changed\.indexOf\(ym\(\)\)>=0&&!RESULTS\.length&&STATUS!=='final'&&!ATT_DIRTY\) loadMonth\(undefined,undefined,undefined,\{expOk:true\}\)/.test(H),
      'H9 帶 expOk 的重讀只有兩處：背景打卡對照同步、紅字同步（畫面還沒有月結）', calls);
  }

  {
    // 品牌名切換當下就換
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    c.switchStore('T'); await settle();
    ok((E.log.brand || [])[0] === 'T:讀完' && E.open('payroll_month') === 1, 'G1 切到 T：月資料還沒發出前就把左上品牌名換成 T（只換畫面）', E.log.brand);
    await E.release('payroll_month');
  }

  /* ═════ E ═════ */
  console.log('══ E 先顯示上次結果（唯讀覆蓋層）══');
  {
    const E = mk({ hold: [] });
    const c = E.ctx;
    await c.loadMonth();
    ok(E.log.snaps.indexOf('S|2026-11:emp,att,bonus,run,slip,export') >= 0 && c.SNAP.has('S|2026-11'), 'E1 月資料套用成功：記下 S 這個月六個分頁', E.log.snaps);
    ok(!E.log.ls.some(([k]) => k !== 'pay_store') && !/sessionStorage/.test(fnSrcFrom(H, 'snapTake') + fnSrcFrom(H, 'ovSync')) && !/localStorage/.test(fnSrcFrom(H, 'snapTake') + fnSrcFrom(H, 'ovSync') + fnSrcFrom(H, 'ovWant')), 'E2 複本不寫 localStorage／sessionStorage（只有原本的 pay_store）', E.log.ls);
    E.SRV.S.ver = 9; E.SRV.S.master = [{ emp_id: 'S1', name: '甲', base: 99 }]; E.SRV.S.run.results = [{ emp_id: 'S1', net: 1234 }];
    await c.switchStore('T');
    ok(c.OV_ON === false, 'E3 第一次去 T（沒看過）：沒有覆蓋層，照現在的樣子');
    E.SRV.S.ver = 9;
  }
  {
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    c.loadMonth(); await E.release('payroll_month');
    c.switchStore('T'); await E.release('payroll_month');
    ok(c.MASTER_ST === 'T', 'E4-0 先看過 S、現在在 T');
    const before = { ATT: c.ATT, MASTER: c.MASTER, BONUS: c.BONUS, RESULTS: c.RESULTS, RUN_FP: c.RUN_FP, MU: JSON.stringify(c.MON_UNSURE), ST: c.STATUS };
    E.SRV.S.master = [{ emp_id: 'S1', name: '甲', base: 55 }]; E.SRV.S.run.results = [{ emp_id: 'S1', net: 5555 }]; E.SRV.S.ver = 2;
    c._panel = 'run';
    const sw = c.switchStore('S'); await settle();
    ok(c.OV_ON === true && c.OV_KEY === 'S|2026-11' && c.ovWant().html.indexOf('1000') >= 0, 'E4-1 切回看過的 S：立刻顯示上次的結果（覆蓋層）', c.ovWant());
    ok(/這是 .* 看過的資料（灰色、不能操作）/.test(c.loadBarInfo().h), 'E4-2 提示列標時間：「這是 HH:MM 看過的資料（灰色、不能操作）…」', c.loadBarInfo().h);
    ok(c.ATT === before.ATT && c.MASTER === before.MASTER && c.BONUS === before.BONUS && c.RESULTS === before.RESULTS && c.RUN_FP === before.RUN_FP && JSON.stringify(c.MON_UNSURE) === before.MU && c.STATUS === before.ST,
      'E4-3 覆蓋層顯示時：出勤、主檔、獎金、月結、鎖完不重讀指紋、讀取失敗旗標、狀態一個都沒被動到（舊資料不進表單）');
    // 覆蓋層期間任何寫入不送
    const p0 = E.log.posts.length; c.ATT_KEY = c.BONUS_KEY = 'S|2026-11'; c.MASTER_ST = 'S'; c.CFG_ST = 'S';
    await c.saveBonus(null); await c.saveMaster(null); await c.saveAtt(); await c.clearAtt(); await c.toggleLock(); await c.doCalc(); await c.saveCfg(null); await c.saveStores(null); await c.saveLeaveTypes(null); await c.saveLeaveEvents(null); await c.saveElec(null); await c.bootstrapFromRoster();
    const sent = E.log.posts.slice(p0);
    ok(!sent.some(isWrite) && sent.length === 0, 'E5 覆蓋層期間：存獎金、存主檔、存工時、清除工時、鎖定、重新計算、存參數、存門市表、存假別、存事件日、存選舉假名單、從名冊建立——全部不送', sent);
    ok(E.log.toasts.slice(-12).every(t => t === '讀取中…'), 'E5b 被擋的提示都是既有的「讀取中…」', E.log.toasts.slice(-12));
    c.ATT_KEY = c.BONUS_KEY = 'T|2026-11'; c.MASTER_ST = 'T'; c.CFG_ST = 'T';
    c._panel = 'cfg'; c.ovSync();
    ok(c.OV_ON === false, 'E6-1 切到沒記複本的分頁（參數設定）：覆蓋層收起來');
    c._panel = 'run'; c.ovSync();
    ok(c.OV_ON === true, 'E6-2 切回薪資計算：覆蓋層回來');
    await E.release('payroll_month'); await sw;
    ok(c.OV_ON === false && c.OV_KEY === '', 'E7-1 新資料到了：覆蓋層收掉');
    ok(c.MASTER[0].base === 55 && c.RESULTS[0].net === 5555 && c.MASTER_ST === 'S' && c.ATT_KEY === 'S|2026-11', 'E7-2 表單是新讀到的後端資料（不是複本的舊數字）', { m: c.MASTER, r: c.RESULTS });
    ok(c.RUN_FP && c.RUN_FP.key === 'S|2026-11' && c.RUN_FP.res === c.RESULTS && /^fpS:2026-11:v2$/.test(c.RUN_FP.fp), 'E7-3 鎖完不重讀的指紋來自新回應（v2），跟覆蓋層無關', c.RUN_FP && c.RUN_FP.fp);
    ok(c.ovWant() === null && /5555/.test(c.SNAP.get('S|2026-11').run.html), 'E7-4 複本換成新的');
  }
  {
    // 讀取失敗：覆蓋層留著、寫入仍不送（第二道：readBusy 看 OV_ON）
    const E = mk({ failMonth: (st) => st === 'S' && E.ctx._failS });
    const c = E.ctx;
    await c.loadMonth(); await c.switchStore('T');
    c._failS = true; await c.switchStore('S');
    ok(c.OV_ON === true && c.OV_FAIL === 'S|2026-11' && !c.LOAD_INFLIGHT && c.MON_UNSURE['S|2026-11'] === 1, 'E8-1 切回 S 讀取失敗：覆蓋層留著、標讀取失敗、讀取失敗旗標照舊');
    ok(/最新資料沒有讀取成功，下面是 .* 看過的資料（灰色、不能操作）/.test(c.loadBarInfo().h) && c.loadBarInfo().retry, 'E8-2 提示改成「沒有讀取成功，下面是 HH:MM 看過的資料」＋重試', c.loadBarInfo());
    const p0 = E.log.posts.length; c.MASTER_ST = 'S'; c.ATT_KEY = c.BONUS_KEY = 'S|2026-11';   // 故意把來源標記設成這個店月：只剩覆蓋層這一道在擋
    await c.saveMaster(null); await c.saveBonus(null);
    c.MASTER_ST = ''; c.ATT_KEY = c.BONUS_KEY = '';
    ok(E.log.posts.length === p0, 'E8-3 失敗後覆蓋層還在（真的畫面藏起來）：就算從程式呼叫存檔也不送（readBusy 第二道）', E.log.posts.slice(p0));
    c._failS = false; await c.loadRetry();
    ok(c.OV_ON === false && c.OV_FAIL === '' && c.MASTER_ST === 'S' && (E.log.mixed || []).indexOf('S|2026-11') >= 0, 'E8-4 按重試讀成功：覆蓋層收掉；讀取失敗旗標照既有流程先問 payroll_status 確認不是一半鎖定才解開（monMixedRecheck）', { ov: c.OV_ON, mixed: E.log.mixed });
  }
  {
    // 只有使用者切換才顯示：存檔後的重讀不顯示（不可以顯示寫入前的舊樣子）
    const E = mk({ hold: ['payroll_month'] });
    const c = E.ctx;
    c.loadMonth(); await E.release('payroll_month');
    c.loadMonth(); await settle();
    ok(c.OV_ON === false && c.SNAP.has('S|2026-11'), 'E9 同一個店月的重讀（存檔後、鎖定後）：有複本也不顯示覆蓋層');
    await E.release('payroll_month');
  }
  {
    // 讀取失敗旗標還在（等 mixed 複查）時不記複本；重算成功才換薪資計算三頁、旗標在時不換
    const E = mk({});
    const c = E.ctx;
    c.MON_UNSURE['S|2026-11'] = 1;
    await c.loadMonth();
    ok(!E.log.snaps.some(s => s.startsWith('S|2026-11:emp')), 'E10-1 讀取失敗旗標還在（之後要複查 mixed）：這次不記複本', E.log.snaps);
    c.ATT_KEY = 'S|2026-11';
    await c.doCalc();
    ok(!E.log.snaps.some(s => /run,slip,export$/.test(s)), 'E10-2 旗標還在時重算成功：不記');
    delete c.MON_UNSURE['S|2026-11'];
    await c.doCalc();
    ok(E.log.snaps.slice(-1)[0] === 'S|2026-11:run,slip,export', 'E10-3 沒有旗標時重算成功：換成剛寫進後端的草稿', E.log.snaps);
  }
  {
    // 覆蓋層一律只在記憶體：原始碼檢查（不可有 storage 呼叫）＋快照上限
    const blk = H.slice(H.indexOf('/* ═════ 切換順暢包（2026-12-07）'), H.indexOf('/* ═════ 門市切換（階段一')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');   // 去掉註解再看
    ok(blk.length > 1000 && !/localStorage|sessionStorage|indexedDB|document\.cookie/.test(blk), 'E11 覆蓋層整段程式沒有用到 localStorage／sessionStorage／indexedDB／cookie');
    ok(/SNAP_MAX=12/.test(blk) && /while\(SNAP\.size>SNAP_MAX\) SNAP\.delete/.test(blk), 'E12 最多記 12 個店月，舊的先丟');
  }

  finished = true;
  console.log(`\n${fail ? '❌' : '✅'} ${pass} 過、${fail} 失敗`);
  process.exitCode = fail ? 1 : 0;
})().catch(e => { finished = true; console.error(e); process.exitCode = 2; });
