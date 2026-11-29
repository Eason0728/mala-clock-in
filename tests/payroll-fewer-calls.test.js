/* 薪資頁少發請求（2026-11-29，perf/payroll-fewer-calls）——不開瀏覽器，抓 payroll.html 的函式原文丟進 vm 實跑。
 *   一、開頁不預抓 payroll_trend：bootRun 只發 payroll_master_get＋payroll_month；趨勢等 loadDash（儀表板要顯示）才抓，同一個店月抓過就不重抓（vGet），清快取（重算等）後重抓
 *   二、payroll_leave_type_get／payroll_leave_event_get：只在「2 參數設定」開著時讀（載入月資料時那頁沒開＝不讀、標成還沒讀到；進那頁才讀）；沒有暫存（2026-11-30 取代 11-29 的分頁內暫存）。
 *        含外部審查第一輪兩個擋項的最小重現：①同店切月份後存檔第一次就成功、別人的修改保留 ②按下儲存後的編輯不會進這次請求
 *   三、payroll_holiday_sync 這次沒有改（它會寫節日表、回應是紅字天數頁節日名稱的唯一來源）：這裡鎖住 boot 仍然呼叫 syncHol、syncHol 仍然送 payroll_holiday_sync
 * 用法：node tests/payroll-fewer-calls.test.js（結束碼 0＝全過） */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = fs.readFileSync(path.join(process.env.PAY_HTML_ROOT || path.join(__dirname, '..'), 'payroll.html'), 'utf8');
let pass = 0, fail = 0, finished = false;
process.on('exit', (c) => { if (!finished) { console.error('✗ 測試沒有跑到最後（有 Promise 永遠沒完成）'); process.exitCode = 3; } });
const ok = (c, n, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra))); };
function fnSrc(name) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(H);
  if (!m) return '';
  let d = 0, j = H.indexOf('{', m.index);
  for (; j < H.length; j++) { if (H[j] === '{') d++; else if (H[j] === '}' && --d === 0) break; }
  return H.slice(m.index, j + 1);
}
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
const count = (log, a) => log.filter((x) => x.a === a).length;

(async () => {
  /* ═════ 一、開頁不預抓 payroll_trend ═════ */
  console.log('══ 一、payroll_trend ══');
  ok(!/DASH_PREFETCH/.test(H), 'payroll.html 已沒有 DASH_PREFETCH（開頁預抓的程式整段拿掉）');
  ok((H.match(/post\('payroll_trend'/g) || []).length === 1 && /async function loadDash\(force\)\{[\s\S]*?post\('payroll_trend'/.test(H), "payroll_trend 只剩 loadDash 一處在發");
  {
    const log = [];
    const ctx = {
      STORE: 'S', VGEN: 0, STORE_LIST: [], MASTER: null, CFG: null, CFG_DIRTY: {}, MASTER_ST: '', CFG_ST: '', STORES_OK: false, SCOPE: '*', HOLEMP: [], ELEC_DAYS: null, ELEC_KEY: '', LOAD_SEQ: 0, RES_GEN: {}, EMBED: true, ADMIN_KEY: 'k', LOCAL_HOST: false, HOLSYNC: {},
      ym: () => '2026-11', localStorage: { setItem() {}, getItem() { return ''; } }, toast() {}, attGuardUi() {}, renderStoreSel() {}, applyHol() {}, renderEmp() {}, renderCfg() {}, applyScopeUi() {}, scopeLimited: () => false, pickScopedStore: () => '',
      loadMonth: async () => {}, syncHol: () => { log.push({ a: 'SYNC_HOL' }); }, syncXmap: () => {},
      post: async (a) => { log.push({ a }); return a === 'payroll_master_get' ? { ok: true, master: [], config: {}, stores: [], scope: '*' } : { ok: true }; },
    };
    vm.createContext(ctx);
    vm.runInContext('let BOOT_BUSY=0;\n' + ['boot', 'bootRun'].map(fnSrc).join('\n'), ctx);
    await ctx.boot(); await settle();
    const acts = log.map((x) => x.a).join();
    ok(acts === 'payroll_master_get,payroll_month,SYNC_HOL', '開頁：只發主檔＋本月（沒有 payroll_trend），背景照舊跑 syncHol（紅字同步沒改）', acts);
  }
  {
    // loadDash：第一次發一支、同一個店月再開不重發、換月份重發、vClear（重算等）後重發
    const log = [];
    let month = '2026-11';
    const box = { innerHTML: '' };
    const ctx = {
      STORE: 'S', ym: () => month, $: (id) => (id === 'dashCost' ? box : null), VCACHE: {}, VGEN: 0, DASH: [], DASH_PREFETCH: null, renderDash() {},
      post: async (a, b) => { log.push({ a, ym: b && b.ym }); return { ok: true, months: [{ ym: b.ym, has: true }] }; },
    };
    vm.createContext(ctx);
    vm.runInContext(['vKey', 'vGet', 'vSet', 'vClear', 'loadDash'].map(fnSrc).join('\n'), ctx);
    await ctx.loadDash(); await ctx.loadDash();
    ok(count(log, 'payroll_trend') === 1, '儀表板第一次顯示發一支 payroll_trend，同一個店月再開不重發', log);
    month = '2026-10'; await ctx.loadDash();
    ok(count(log, 'payroll_trend') === 2 && log[1].ym === '2026-10', '換月份＝不同條件，重抓一次');
    month = '2026-11'; await ctx.loadDash();
    ok(count(log, 'payroll_trend') === 2, '切回抓過的店月（快取還在）不重抓');
    ctx.vClear(); await ctx.loadDash();
    ok(count(log, 'payroll_trend') === 3, 'vClear（重算、鎖定、載入月資料都會清）之後重抓＝趨勢不會停在重算前的數字');
  }

  /* ═════ 二、假別設定／事件日：用到才讀（2026-11-30 取代分頁內暫存） ═════ */
  console.log('══ 二、假別設定／事件日只在「2 參數設定」開著時讀，沒有暫存 ══');
  // 載入月資料成功時那一行（payroll.html 原文；新舊版寫法都認得，方便拿舊版 payroll.html 跑同一份測試看修前行為）
  const lineM = /LT_LIST=\[\]; LT_ST='';[^\n]*?loadLeaveEvents\(\);(?: \})?/.exec(H);
  ok(!!lineM, '找得到 loadMonth 裡清空並重讀假別設定／事件日的那一行');
  ok(!/LCACHE|lcGet|lcSet|LT_BASE|LEV_BASE/.test(H), '沒有分頁內暫存、也沒有存檔前重讀比對（11-29 的 LCACHE、11-30 凌晨的 LT_BASE 都拿掉）');
  ok(/if\(b\.dataset\.p==='cfg'\) cfgLeaveLoad\(\);/.test(H), '切到「2 參數設定」會呼叫 cfgLeaveLoad');
  const mk = () => {
    const log = [], srv = { lt: { A: [{ code: 'sick', name: '病假', note: '' }, { code: 'personal', name: '事假', note: '' }], B: [{ code: 'b', name: 'B假別' }] },
      lev: { A: [{ emp_id: 'a1', code: 'marriage', event_date: '2026-11-01', memo: '' }, { emp_id: 'a2', code: 'marriage', event_date: '2026-11-02', memo: '' }], B: [{ emp_id: 'b1' }] } };
    const ctx = {
      STORE: 'A', WRITING: 0, WRITE_WAITERS: [], BOOT_BUSY: 0, LOAD_INFLIGHT: null, setTimeout, ONCE: {}, LT_VER: 0, LEV_VER: 0,
      LT_LIST: [], LT_ST: '', LT_IS_DEFAULT: false, LT_KZ_ON: false, LEV_LIST: [], LEV_ST: '', SAVE_UNSURE_MSG: 'U', toasts: [], _cfgOn: false, rendered: 0,
      LCACHE: { lt: {}, lev: {} }, LC_TTL: 600000, LT_BASE: '', LEV_BASE: '', Date,   // 只給舊版 payroll.html（11-29 暫存、11-30 凌晨重讀比對）跑同一份測試用；新版沒有這些
      $: (id) => (id === 'p-cfg' ? { classList: { contains: (c) => c === 'on' && ctx._cfgOn } } : null),
      renderLeaveTypes() { ctx.rendered++; }, renderLeaveEvents() { ctx.rendered++; }, applyScopeUi() {}, toast: (t) => ctx.toasts.push(t),
      dataStop: (foreign, msg) => { if (foreign) ctx.toasts.push(msg); return !!foreign; },
      saveFX: async (btn, label, fn) => { try { const r = await fn(); return r !== false; } catch (e) { ctx.toasts.push(e.message); return false; } },
      post: async (a, b) => {
        log.push({ a, st: ctx.STORE, body: b ? JSON.parse(JSON.stringify(b)) : null });
        if (a === 'payroll_leave_type_get') return { ok: true, types: JSON.parse(JSON.stringify(srv.lt[ctx.STORE])) };
        if (a === 'payroll_leave_event_get') return { ok: true, events: JSON.parse(JSON.stringify(srv.lev[ctx.STORE])) };
        if (a === 'payroll_leave_type_set') { srv.lt[ctx.STORE] = JSON.parse(JSON.stringify(b.types)); return { ok: true }; }
        if (a === 'payroll_leave_event_set') { srv.lev[ctx.STORE] = JSON.parse(JSON.stringify(b.events)); return { ok: true }; }
        return { ok: true };
      },
    };
    ctx.wpost = (a, b) => ctx.post(a, b);
    vm.createContext(ctx);
    vm.runInContext(['readBusy', 'loadingStop', 'onceFor', 'loadLeaveTypes', 'loadLeaveTypes1', 'loadLeaveEvents', 'loadLeaveEvents1', 'saveLeaveTypes', 'resetLeaveTypes', 'saveLeaveEvents', 'writeIdle', 'wakeWriteWaiters', 'cfgShown', 'cfgLeaveLoad', 'lcGet', 'lcSet', 'ltSig', 'levSig', 'ltApply', 'levApply'].map(fnSrc).join('\n'), ctx);
    ctx.monthLoaded = () => vm.runInContext(lineM[0], ctx);                                       // 載入月資料成功（切月份、切門市都走）
    ctx.enterCfg = () => { ctx._cfgOn = true; if (typeof ctx.cfgLeaveLoad === 'function') ctx.cfgLeaveLoad(); };   // 點「2 參數設定」（舊版沒有 cfgLeaveLoad）
    ctx.leaveCfg = () => { ctx._cfgOn = false; };
    return { ctx, log, srv };
  };
  {
    const { ctx, log } = mk();
    ctx.monthLoaded(); await settle();
    ok(count(log, 'payroll_leave_type_get') === 0 && count(log, 'payroll_leave_event_get') === 0 && ctx.LT_ST === '' && ctx.LEV_ST === '', '「2 參數設定」沒開：載入月資料不讀假別設定／事件日，標成還沒讀到（存檔守門照擋）', log.map((x) => x.a));
    ctx.monthLoaded(); await settle(); ctx.STORE = 'B'; ctx.monthLoaded(); await settle();
    ok(count(log, 'payroll_leave_type_get') === 0 && count(log, 'payroll_leave_event_get') === 0, '那頁沒開：切月份、切門市都不讀（這就是省下的請求）');
    ctx.STORE = 'A'; ctx.monthLoaded(); await settle();
    ctx.enterCfg(); await settle();
    ok(count(log, 'payroll_leave_type_get') === 1 && count(log, 'payroll_leave_event_get') === 1 && ctx.LT_ST === 'A' && ctx.LEV_ST === 'A' && ctx.LT_LIST[0].code === 'sick', '進「2 參數設定」：各讀一次、清單是 A 的、旗標＝A');
    ctx.monthLoaded(); await settle();
    ok(count(log, 'payroll_leave_type_get') === 2 && count(log, 'payroll_leave_event_get') === 2 && ctx.LT_ST === 'A', '那頁開著時切月份：照改版前每次重讀（沒有暫存）');
    ctx.LT_LIST[1].note = '還沒存'; ctx.leaveCfg(); ctx.enterCfg(); await settle();
    ok(count(log, 'payroll_leave_type_get') === 2 && ctx.LT_LIST[1].note === '還沒存', '沒切月份／門市，只是離開再回到那頁：不重讀、還沒存的修改留著（同改版前）');
    ctx.leaveCfg(); ctx.STORE = 'B'; ctx.monthLoaded(); await settle(); ctx.enterCfg(); await settle();
    ok(count(log, 'payroll_leave_type_get') === 3 && ctx.LT_LIST[0].code === 'b' && ctx.LT_ST === 'B', '那頁沒開時切到 B、再進去：讀 B 的（不會留著 A 的列）');
  }
  {
    // 外部審查擋項 1 的最小重現：甲讀過 A → 乙改 A 某一項並存好 → 甲同店切月份 → 甲改另一項存檔：第一次就要存成功、乙的修改要保留（同 0408b9c）
    const SC = [
      { kind: '假別設定', set: 'payroll_leave_type_set', other: (srv) => { srv.lt.A[0].note = '乙改病假'; }, edit: (c) => { c.LT_LIST[1].note = '甲改事假'; }, save: (c) => c.saveLeaveTypes(null),
        good: (srv) => srv.lt.A[0].note === '乙改病假' && srv.lt.A[1].note === '甲改事假' },
      { kind: '事件日', set: 'payroll_leave_event_set', other: (srv) => { srv.lev.A[0].memo = '乙改第一筆'; }, edit: (c) => { c.LEV_LIST[1].memo = '甲改第二筆'; }, save: (c) => c.saveLeaveEvents(null),
        good: (srv) => srv.lev.A[0].memo === '乙改第一筆' && srv.lev.A[1].memo === '甲改第二筆' }];
    for (const sc of SC) for (const [where, switchMonth] of [
      ['在「2 參數設定」那頁切月份', async (c) => { c.monthLoaded(); await settle(); }],
      ['到別頁切月份再回來', async (c) => { c.leaveCfg(); c.monthLoaded(); await settle(); c.enterCfg(); await settle(); }]]) {
      const { ctx, log, srv } = mk();
      ctx.monthLoaded(); ctx.enterCfg(); await settle();     // 甲讀過 A
      sc.other(srv);                                           // 乙在別的分頁存好
      await switchMonth(ctx);                                  // 甲同店切月份（10 分鐘內）
      sc.edit(ctx); const r = await sc.save(ctx); await settle();
      ok(r === true && count(log, sc.set) === 1 && sc.good(srv), '擋項 1（' + sc.kind + '，' + where + '）：甲第一次存就成功，乙的修改保留、甲的修改寫入', { r, toasts: ctx.toasts, srv: sc.kind === '事件日' ? srv.lev.A : srv.lt.A });
    }
  }
  {
    // 外部審查擋項 2 的最小重現：按下儲存後、請求回來前又改了別筆 → 這次送出的只能是按下當下的內容；存完畫面＝實際存進去的內容
    for (const sc of [
      { kind: '事件日', set: 'payroll_leave_event_set', key: 'LEV_LIST', f: 'memo', save: (c) => c.saveLeaveEvents(null), sent: (b) => b.events, srvList: (srv) => srv.lev.A },
      { kind: '假別設定', set: 'payroll_leave_type_set', key: 'LT_LIST', f: 'note', save: (c) => c.saveLeaveTypes(null), sent: (b) => b.types, srvList: (srv) => srv.lt.A }]) {
      const { ctx, log, srv } = mk();
      ctx.monthLoaded(); ctx.enterCfg(); await settle();
      let release; const held = new Promise((r) => { release = r; });
      const orig = ctx.post;
      ctx.post = async (a, b) => { if (a !== sc.set) return orig(a, b); const wire = JSON.parse(JSON.stringify(b)); log.push({ a, body: wire }); await held; return orig(a, wire); };   // 送出當下就序列化（同正式版 post 的 JSON.stringify）
      ctx[sc.key][0][sc.f] = '按下前改的';
      const p = sc.save(ctx);
      const sentAtClick = log.filter((x) => x.a === sc.set).length;          // 同一個同步段落內：寫入請求已經發出（中間沒有等待）
      ctx[sc.key][1][sc.f] = '等待期間改的';                                // 按鈕顯示「存取中…」時又改了第二筆
      await settle();
      const body = (log.filter((x) => x.a === sc.set)[0] || {}).body;
      release(); await p; await settle();
      ok(sentAtClick === 1, '擋項 2（' + sc.kind + '）：按下儲存的同一刻就發出寫入（中間沒有任何等待，等待期間的編輯進不了這次請求）', log.map((x) => x.a));
      ok(!!body && sc.sent(body)[0][sc.f] === '按下前改的' && sc.sent(body)[1][sc.f] !== '等待期間改的', '擋項 2（' + sc.kind + '）：送出的內容＝按下當下的內容', body);
      ok(sc.srvList(srv)[1][sc.f] !== '等待期間改的' && ctx[sc.key][1][sc.f] !== '等待期間改的' && ctx[sc.key][0][sc.f] === '按下前改的', '擋項 2（' + sc.kind + '）：存完重讀，畫面＝後端實際存進去的內容（等待期間的修改沒有被當成已存，畫面上看得到它不見了）', ctx[sc.key]);
    }
  }
  /* ═════ 三、payroll_holiday_sync 沒改 ═════ */
  console.log('══ 三、紅字同步維持原樣 ══');
  ok(/if\(!scopeLimited\(\)\) syncHol\(\);/.test(fnSrc('bootRun')), 'bootRun 仍然（非限定門市範圍時）呼叫 syncHol');
  ok(/post\('payroll_holiday_sync',\{years:ys,operator:'auto \(薪資頁開啟\)'\}\)/.test(fnSrc('syncHol')), 'syncHol 仍然送 payroll_holiday_sync（沒有加日期記號略過）');

  console.log('\n小計：通過 ' + pass + '、失敗 ' + fail);
  finished = true; process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error(e); finished = true; process.exitCode = 1; });
