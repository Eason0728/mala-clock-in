/* 薪資頁少發請求（2026-11-29，perf/payroll-fewer-calls）——不開瀏覽器，抓 payroll.html 的函式原文丟進 vm 實跑。
 *   一、開頁不預抓 payroll_trend：bootRun 只發 payroll_master_get＋payroll_month；趨勢等 loadDash（儀表板要顯示）才抓，同一個店月抓過就不重抓（vGet），清快取（重算等）後重抓
 *   二、payroll_leave_type_get／payroll_leave_event_get：每家門市只讀一次（切回同一家、切月份＝重跑 loadMonth 的那一行都不再發）；
 *        存假別設定、還原預設、存事件日（含失敗）之後暫存失效、再讀會重抓；寫入集團共用列會影響每家店，所以失效是全部門市一起
 *        暫存逾時（LC_TTL）重抓；回應不 ok、或回來時已切店／版本變了＝不存；套用到畫面的清單是另一份拷貝（編輯清單不會弄髒暫存）
 *   二之二、存檔前強制重讀（2026-11-30）：存假別設定／存事件日送出前一律不看暫存、重讀一次；後端內容跟畫面讀進來時不同（別的分頁或別人存過）＝不存、換上最新內容；
 *        讀不到＝不存；重讀期間切店或版本變了＝不存；相同＝照存。還原預設不比對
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
      STORE: 'S', STORE_LIST: [], MASTER: null, CFG: null, CFG_DIRTY: {}, MASTER_ST: '', CFG_ST: '', STORES_OK: false, SCOPE: '*', HOLEMP: [], ELEC_DAYS: null, ELEC_KEY: '', LOAD_SEQ: 0, RES_GEN: {}, EMBED: true, ADMIN_KEY: 'k', LOCAL_HOST: false, HOLSYNC: {},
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
      STORE: 'S', ym: () => month, $: (id) => (id === 'dashCost' ? box : null), VCACHE: {}, VGEN: 0, DASH: [], renderDash() {},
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

  /* ═════ 二、假別設定／事件日暫存 ═════ */
  console.log('══ 二、假別設定／事件日每家門市讀一次 ══');
  const mk = (over) => {
    const log = [], srv = { lt: { A: ['A假別'], B: ['B假別'] }, lev: { A: [{ emp_id: 'a1' }], B: [{ emp_id: 'b1' }] } };
    let now = 1e12;
    const ctx = Object.assign({
      STORE: 'A', WRITING: 0, WRITE_WAITERS: [], BOOT_BUSY: 0, setTimeout, ONCE: {}, LCACHE: { lt: {}, lev: {} }, LC_TTL: 600000, LT_VER: 0, LEV_VER: 0,
      LT_LIST: [], LT_ST: '', LT_IS_DEFAULT: false, LT_KZ_ON: false, LEV_LIST: [], LEV_ST: '', LT_BASE: '', LEV_BASE: '', SAVE_UNSURE_MSG: 'U', toasts: [], errs: [],
      $: () => null, renderLeaveTypes() {}, renderLeaveEvents() {}, applyScopeUi() {}, toast: (t) => ctx.toasts.push(t), confirm: () => true,
      loadingStop: () => false, dataStop: () => false, saveFX: async (btn, label, fn) => { try { const r = await fn(); return r !== false; } catch (e) { ctx.errs.push(e.message); return false; } },
      Date: { now: () => now },
      post: async (a, b) => {
        log.push({ a, st: ctx.STORE });
        if (a === 'payroll_leave_type_get') return ctx._ltFail ? { ok: false } : { ok: true, types: JSON.parse(JSON.stringify(srv.lt[ctx.STORE])), is_default: false, store_specific: true };
        if (a === 'payroll_leave_event_get') return ctx._levFail ? { ok: false } : { ok: true, events: JSON.parse(JSON.stringify(srv.lev[ctx.STORE])) };
        if (a === 'payroll_leave_type_set') { if (ctx._setFail) return { ok: false, message: 'x' }; srv.lt[ctx.STORE] = (b.types && b.types.length) ? b.types : ['預設']; return { ok: true }; }
        if (a === 'payroll_leave_event_set') { srv.lev[ctx.STORE] = b.events; return { ok: true }; }
        return { ok: true };
      },
      _tick: (ms) => { now += ms; },
    }, over || {});
    ctx.wpost = ctx.post;
    vm.createContext(ctx);
    vm.runInContext(['onceFor', 'lcGet', 'lcSet', 'loadLeaveTypes', 'loadLeaveTypes1', 'loadLeaveEvents', 'loadLeaveEvents1', 'saveLeaveTypes', 'resetLeaveTypes', 'saveLeaveEvents', 'writeIdle', 'ltSig', 'levSig', 'ltApply', 'levApply'].map(fnSrc).join('\n'), ctx);
    // loadMonth 讀成功時的那一行（payroll.html 內原文照跑：切門市／切月份都會走）
    const line = /LT_LIST=\[\]; LT_ST=''; loadLeaveTypes\(\); LEV_LIST=\[\]; LEV_ST=''; loadLeaveEvents\(\);/.exec(H);
    ctx.monthLoaded = () => vm.runInContext(line[0], ctx);
    return { ctx, log, srv };
  };
  {
    const { ctx, log } = mk();
    ctx.monthLoaded(); await settle();                       // 開頁 A
    ok(count(log, 'payroll_leave_type_get') === 1 && count(log, 'payroll_leave_event_get') === 1, '開頁（A）各發一次');
    ctx.monthLoaded(); await settle();                       // 切月份（同一家）
    ok(count(log, 'payroll_leave_type_get') === 1 && count(log, 'payroll_leave_event_get') === 1, '同一家切月份（loadMonth 再跑一次）不再發', log.length);
    ctx.STORE = 'B'; ctx.monthLoaded(); await settle();      // 切到 B
    ok(count(log, 'payroll_leave_type_get') === 2 && count(log, 'payroll_leave_event_get') === 2 && ctx.LT_LIST[0] === 'B假別' && ctx.LEV_LIST[0].emp_id === 'b1' && ctx.LT_ST === 'B' && ctx.LEV_ST === 'B', '切到 B：各發一次，清單是 B 的、旗標＝B');
    ctx.STORE = 'A'; ctx.monthLoaded(); await settle();      // 切回 A
    ok(count(log, 'payroll_leave_type_get') === 2 && count(log, 'payroll_leave_event_get') === 2, '切回 A：各只發一次（沒有第三次）', log);
    ok(ctx.LT_LIST[0] === 'A假別' && ctx.LEV_LIST[0].emp_id === 'a1' && ctx.LT_ST === 'A' && ctx.LEV_ST === 'A' && ctx.LT_KZ_ON === false, '切回 A：從暫存套上的是 A 的清單、旗標＝A（存檔守門照常放行）', { lt: ctx.LT_LIST, st: ctx.LT_ST });
    // 編輯畫面上的清單不會弄髒暫存
    ctx.LT_LIST[0] = '被改掉'; ctx.LEV_LIST[0].emp_id = '被改掉';
    ctx.monthLoaded(); await settle();
    ok(ctx.LT_LIST[0] === 'A假別' && ctx.LEV_LIST[0].emp_id === 'a1', '畫面上改了清單沒存，再載入回到後端原樣（暫存是另一份拷貝）');
  }
  {
    // 存假別設定 → 暫存全部失效
    const { ctx, log } = mk();
    ctx.monthLoaded(); await settle(); ctx.STORE = 'B'; ctx.monthLoaded(); await settle(); ctx.STORE = 'A'; ctx.monthLoaded(); await settle();   // 切回 A（暫存命中，不發）
    const base = count(log, 'payroll_leave_type_get');
    ok(base === 2 && ctx.LT_ST === 'A', '前置：A、B 都讀過，畫面是 A');
    ctx.LT_LIST = [{ code: 'x', name: '新假別' }];
    const n0 = log.length;
    await ctx.saveLeaveTypes(null); await settle();
    ok(log.slice(n0).map((x) => x.a).join() === 'payroll_leave_type_get,payroll_leave_type_set,payroll_leave_type_get', '存假別設定：先強制重讀（暫存還新也照發）→ 存 → 存完重讀', log.slice(n0));
    ok(count(log, 'payroll_leave_type_get') === base + 2, '存假別設定：存前、存完兩次重讀都確實發了請求（不是用暫存）', count(log, 'payroll_leave_type_get'));
    ok(ctx.LT_LIST[0] && ctx.LT_LIST[0].code === 'x', '存完畫面是後端剛存的內容');
    ctx.monthLoaded(); await settle();
    const afterSave = count(log, 'payroll_leave_type_get');
    ctx.STORE = 'B'; ctx.monthLoaded(); await settle();
    ok(count(log, 'payroll_leave_type_get') === afterSave + 1 && ctx.LT_LIST[0] === 'B假別', '存假別設定後：沒存過的 B 店也要重抓（集團共用列會影響每一家）');
    ctx.STORE = 'A'; ctx.monthLoaded(); await settle();
    ok(count(log, 'payroll_leave_type_get') === afterSave + 1, '重抓之後再切回 A：又回到只讀一次');
  }
  {
    // 存失敗也失效（寧可多抓）
    const { ctx, log } = mk();
    ctx.monthLoaded(); await settle();
    ctx.LT_ST = 'A'; ctx.LT_LIST = [{ code: 'x', name: '新假別' }]; ctx._setFail = true; const v0 = ctx.LT_VER; await ctx.saveLeaveTypes(null); await settle();
    const c1 = count(log, 'payroll_leave_type_get');
    ctx.monthLoaded(); await settle();
    ok(ctx.LT_VER === v0 + 1 && count(log, 'payroll_leave_type_get') === c1 + 1, '存假別設定失敗：版本已加一，下一次載入重抓', { v0, v: ctx.LT_VER });
  }
  {
    // 還原預設
    const { ctx, log } = mk();
    ctx.monthLoaded(); await settle();
    const c0 = count(log, 'payroll_leave_type_get');
    await ctx.resetLeaveTypes(); await settle();
    ok(count(log, 'payroll_leave_type_get') === c0 + 1 && ctx.LT_LIST[0] === '預設', '還原預設：重讀發請求、畫面是還原後的內容');
    ctx.monthLoaded(); await settle();
    ok(count(log, 'payroll_leave_type_get') === c0 + 1, '還原後重讀的那份又進暫存，之後不重發');
  }
  {
    // 存事件日：事件日暫存失效；假別設定暫存不受影響
    const { ctx, log } = mk();
    ctx.monthLoaded(); await settle();
    const t0 = count(log, 'payroll_leave_type_get'), e0 = count(log, 'payroll_leave_event_get');
    ctx.LEV_ST = 'A'; ctx.LEV_LIST = [{ emp_id: 'a9', code: 'c', event_date: '2026-11-01' }];
    await ctx.saveLeaveEvents(null); await settle();
    ok(count(log, 'payroll_leave_event_get') === e0 + 2 && ctx.LEV_LIST[0].emp_id === 'a9', '存事件日：存前強制重讀＋存完重讀各發一次、畫面是剛存的');
    ctx.monthLoaded(); await settle();
    ok(count(log, 'payroll_leave_event_get') === e0 + 2 && count(log, 'payroll_leave_type_get') === t0, '之後切月份：事件日不重發（重讀的那份已暫存）、假別設定沒被牽連');
    // 存事件日要求「再開會重抓」：存之前的暫存必須被丟掉
    const { ctx: c2, log: l2 } = mk();
    c2.monthLoaded(); await settle();
    const e1 = count(l2, 'payroll_leave_event_get');
    c2.LEV_ST = 'A'; c2.LEV_LIST = [{ emp_id: 'a8', code: 'c', event_date: '2026-11-02' }];
    c2._setFail = false;
    // 模擬「存了、但存完的重讀被別的流程擋掉」：直接看版本號有沒有加
    const v0 = c2.LEV_VER; await c2.saveLeaveEvents(null); await settle();
    ok(c2.LEV_VER === v0 + 2, '存事件日：送出時與成功時版本各加一（暫存靠版本號失效）', { v0, v: c2.LEV_VER });
  }
  {
    // 二之二、存檔前強制重讀：別的分頁／別人在暫存期間改過同一家 → 不存、換上最新內容
    const { ctx, log, srv } = mk();
    ctx.monthLoaded(); await settle();                                    // A 讀進來（進暫存）
    srv.lt.A = ['別人剛存的']; srv.lev.A = [{ emp_id: '別人剛存的' }];     // 別的分頁存過（這個分頁的暫存還是舊的、也還沒逾時）
    ctx.LT_LIST = [{ code: 'mine', name: '我的修改' }];
    const n0 = log.length;
    const r1 = await ctx.saveLeaveTypes(null); await settle();
    ok(r1 === false && count(log.slice(n0), 'payroll_leave_type_set') === 0, '假別設定：後端已被別人改過 → 不送 payroll_leave_type_set', log.slice(n0));
    ok(ctx.LT_LIST[0] === '別人剛存的' && ctx.LT_ST === 'A' && /已被改過/.test(ctx.errs[0] || ''), '假別設定：畫面換成最新的內容、提示「已被改過…請重新修改後再存」', { lt: ctx.LT_LIST, errs: ctx.errs });
    ctx.monthLoaded(); await settle();
    ok(count(log.slice(n0), 'payroll_leave_type_get') === 1 && ctx.LT_LIST[0] === '別人剛存的', '假別設定：衝突時讀到的最新內容也更新了暫存（之後切月份不再發、也不會退回舊的）', log.slice(n0));
    ctx.LT_LIST = [{ code: 'mine', name: '我的修改' }];
    const r2 = await ctx.saveLeaveTypes(null); await settle();
    ok(r2 === true && srv.lt.A[0].code === 'mine', '假別設定：換上最新內容後再改再存 → 這次照存', srv.lt.A);
    ctx.LEV_LIST = [{ emp_id: 'mine', code: 'c', event_date: '2026-11-03' }];
    const n1 = log.length;
    const r3 = await ctx.saveLeaveEvents(null); await settle();
    ok(r3 === false && count(log.slice(n1), 'payroll_leave_event_set') === 0 && ctx.LEV_LIST[0].emp_id === '別人剛存的' && /已被改過/.test(ctx.errs[ctx.errs.length - 1] || ''), '事件日：後端已被別人改過 → 不送、畫面換成最新、提示', { lev: ctx.LEV_LIST, posts: log.slice(n1) });
    ctx.LEV_LIST = [{ emp_id: 'mine', code: 'c', event_date: '2026-11-03' }];
    const r4 = await ctx.saveLeaveEvents(null); await settle();
    ok(r4 === true && srv.lev.A[0].emp_id === 'mine', '事件日：換上最新後再存 → 照存');
  }
  {
    // 存檔前重讀失敗 → 不存（不退回「沒確認就存」）
    const { ctx, log } = mk();
    ctx.monthLoaded(); await settle();
    ctx._ltFail = true; ctx._levFail = true; const n0 = log.length;
    ctx.LT_LIST = [{ code: 'mine', name: '我的修改' }]; ctx.LEV_LIST = [{ emp_id: 'mine', code: 'c', event_date: '2026-11-03' }];
    const r1 = await ctx.saveLeaveTypes(null), r2 = await ctx.saveLeaveEvents(null); await settle();
    ok(r1 === false && r2 === false && count(log.slice(n0), 'payroll_leave_type_set') === 0 && count(log.slice(n0), 'payroll_leave_event_set') === 0 && ctx.errs.length === 2 && ctx.errs.every((m) => /讀不到最新/.test(m)), '存檔前重讀失敗：兩種都不送、提示「讀不到最新…這次沒有儲存」', { errs: ctx.errs, posts: log.slice(n0) });
    ok(ctx.LT_LIST[0].code === 'mine' && ctx.LEV_LIST[0].emp_id === 'mine' && ctx.WRITING === 0, '存檔前重讀失敗：畫面上的修改留著（沒有被清掉），寫入計數歸零');
  }
  {
    // 存檔前重讀期間切店 → 不存
    const { ctx, log } = mk();
    ctx.monthLoaded(); await settle();
    const real = ctx.post; ctx.wpost = async (a, b) => { const r = await real(a, b); if (a === 'payroll_leave_type_get') ctx.STORE = 'B'; return r; };
    ctx.LT_LIST = [{ code: 'mine', name: '我的修改' }];
    const r = await ctx.saveLeaveTypes(null); await settle();
    ok(r === false && count(log, 'payroll_leave_type_set') === 0 && /門市換了/.test(ctx.errs[0] || ''), '存檔前重讀期間切到別家店：不送（不會把 A 的修改寫進 B）', { errs: ctx.errs });
  }
  {
    // 重讀是走 wpost（算寫入：別的讀取排隊、別的儲存被擋）
    ok(/const cur=await wpost\('payroll_leave_type_get'\);/.test(fnSrc('saveLeaveTypes')) && /const cur=await wpost\('payroll_leave_event_get'\);/.test(fnSrc('saveLeaveEvents')), '存檔前重讀走 wpost（不走暫存、不走 loadLeaveTypes1）');
    ok(fnSrc('saveLeaveTypes').indexOf("wpost('payroll_leave_type_get')") < fnSrc('saveLeaveTypes').indexOf('LT_VER++') && fnSrc('saveLeaveEvents').indexOf("wpost('payroll_leave_event_get')") < fnSrc('saveLeaveEvents').indexOf('LEV_VER++'), '重讀在寫入柵欄（版本加一）之前');
    ok(!/wpost\('payroll_leave_type_get'\)/.test(fnSrc('resetLeaveTypes')), '還原預設不做比對（本來就是整份換成預設）');
  }
  {
    // 逾時
    const { ctx, log } = mk();
    ctx.monthLoaded(); await settle();
    ctx._tick(9 * 60 * 1000); ctx.monthLoaded(); await settle();
    ok(count(log, 'payroll_leave_type_get') === 1, '9 分鐘內還用暫存');
    ctx._tick(2 * 60 * 1000); ctx.monthLoaded(); await settle();
    ok(count(log, 'payroll_leave_type_get') === 2 && count(log, 'payroll_leave_event_get') === 2, '超過 10 分鐘（LC_TTL）：重抓');
  }
  {
    // 讀取失敗不存
    const { ctx, log } = mk({ _ltFail: true });
    ctx.monthLoaded(); await settle();
    ctx._ltFail = false; ctx.monthLoaded(); await settle();
    ok(count(log, 'payroll_leave_type_get') === 2 && ctx.LT_ST === 'A', '讀取失敗（ok:false）不進暫存：下一次載入照樣發請求');
  }
  {
    // 回來時已切店＝不存、不套用
    const log = [], q = [];
    const mkd = () => { let res; const p = new Promise((r) => { res = r; }); return { p, res }; };
    const ctx = { STORE: 'A', WRITING: 0, WRITE_WAITERS: [], BOOT_BUSY: 0, setTimeout, ONCE: {}, LCACHE: { lt: {}, lev: {} }, LC_TTL: 600000, LT_VER: 0, LEV_VER: 0, LT_LIST: [], LT_ST: '', LEV_LIST: [], LEV_ST: '', $: () => null, renderLeaveTypes() {}, renderLeaveEvents() {}, applyScopeUi() {},
      post: (a) => { const d = mkd(); q.push({ a, d, st: ctx.STORE }); return d.p; } };
    vm.createContext(ctx);
    vm.runInContext(['onceFor', 'lcGet', 'lcSet', 'loadLeaveTypes', 'loadLeaveTypes1', 'loadLeaveEvents', 'loadLeaveEvents1', 'writeIdle'].map(fnSrc).join('\n'), ctx);
    ctx.loadLeaveTypes(); ctx.loadLeaveEvents();
    ctx.STORE = 'B';                                   // 等回應時切店
    q.forEach((x) => x.d.res(x.a === 'payroll_leave_type_get' ? { ok: true, types: ['A的'] } : { ok: true, events: [{ emp_id: 'A的' }] }));
    await settle();
    ok(ctx.LT_ST === '' && ctx.LEV_ST === '' && !ctx.LCACHE.lt.A && !ctx.LCACHE.lev.A, '回應回來時已切店：不套用、也不進暫存（暫存不會放進別家店的位置）', { lt: Object.keys(ctx.LCACHE.lt), lev: Object.keys(ctx.LCACHE.lev) });
    // 回來時版本變了（中間有寫入）＝不存
    q.length = 0; ctx.STORE = 'A'; ctx.loadLeaveTypes(); ctx.LT_VER++; q.forEach((x) => x.d.res({ ok: true, types: ['寫入前發出的'] })); await settle();
    ok(!ctx.LCACHE.lt.A && ctx.LT_ST === '', '回應回來時版本已變（寫入前發出的讀取）：不套用、不進暫存');
  }

  /* ═════ 三、payroll_holiday_sync 沒改 ═════ */
  console.log('══ 三、紅字同步維持原樣 ══');
  ok(/if\(!scopeLimited\(\)\) syncHol\(\);/.test(fnSrc('bootRun')), 'bootRun 仍然（非限定門市範圍時）呼叫 syncHol');
  ok(/post\('payroll_holiday_sync',\{years:ys,operator:'auto \(薪資頁開啟\)'\}\)/.test(fnSrc('syncHol')), 'syncHol 仍然送 payroll_holiday_sync（沒有加日期記號略過）');

  console.log('\n小計：通過 ' + pass + '、失敗 ' + fail);
  finished = true; process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error(e); finished = true; process.exitCode = 1; });
