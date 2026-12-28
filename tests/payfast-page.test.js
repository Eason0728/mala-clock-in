/* 薪資快速通道 C1-4：薪資頁「先算先顯示、Google 確認」（2026-12-17，feat/payfast-page）——不開瀏覽器，抓 payroll.html 的原文丟進 vm 實跑（做法同 pay-smooth-switch.test.js、dzy-embed.test.js）。
 *   A 比對先算與 Google：只看金額與數量（逐人 run 欄＋逐項 qty／rate／amount），數字字串與數字視為相同；多人少人、提醒清單、月中算到哪天不同要抓得到
 *   B 橋接：沒帶 preview 的呼叫送出的訊息跟改版前逐欄相同；帶了才多 preview:1；先算結果只收父頁＋管理系統網址、id 要對、正式結果回來之後一律丟掉
 *   C 先算的收下條件：最新一次請求、店月沒切走、有資料時間、成功結果、沒鎖定、月資料沒在讀、名單沒待確認、沒讀取失敗旗標、同店同月同單位——任何一條不成立就丟掉（畫面不動）
 *   D 一次重算的所有出口：成功（相同＝標示收掉；不同＝提示數字已更新）、失敗／逾時（還原＋通知管理系統丟掉＋提示）、切走（還原）、被擋回系統忙碌（收掉）、例外離開
 *   E 原文檢查：先算的程式段不碰 localStorage／sessionStorage／console；post 最低一層擋；doCalc 沒預覽時送出的選項跟改版前相同；所有會寫的入口都經過 readBusy／monUnsureStop／readExportStop／pvStop
 * 瀏覽器端的真畫面（橫條、擋按鈕、切月份／單位、Chromium＋WebKit、360／768／1280）在 tests/ui/payfast-page-e2e.py。
 * 用法：node tests/payfast-page.test.js（結束碼 0＝全過） */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const H = fs.readFileSync(path.join(process.env.PAY_HTML_ROOT || ROOT, 'payroll.html'), 'utf8');
let pass = 0, fail = 0;
const pending = [];
const ok = (c, n, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra))); };
function fnSrc(name) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(H);
  if (!m) throw new Error('找不到函式 ' + name);
  let d = 0, j = H.indexOf('{', m.index);
  for (; j < H.length; j++) { if (H[j] === '{') d++; else if (H[j] === '}' && --d === 0) break; }
  return H.slice(m.index, j + 1);
}
function constSrc(name) { const m = new RegExp('const ' + name + '=[^\\n]*').exec(H); if (!m) throw new Error('找不到 const ' + name); return m[0].replace(/\s*\/\/.*$/, ''); }
const person = (id, name, net, extra) => Object.assign({ emp_id: id, name, is_full_time: true, ratio: 1, total_hours: 176, base_hours: 176, surplus_hours: 0, ot_paid_hours: 0, support_hours: 0, gross: net + 100, deduction: 100, net,
  earn: [{ item_key: 'base_pay', item_label: '底薪', qty: null, rate: null, amount: net + 100 }], ded: [{ item_key: 'labor_ins', item_label: '勞保', qty: null, rate: null, amount: 100 }] }, extra || {});
const res = (ps, extra) => Object.assign({ ok: true, ym: '2026-11', store: 'A', results: ps }, extra || {});

/* ───────── A 比對 ───────── */
{
  const ctx = vm.createContext({});
  vm.runInContext(['PV_RUN_F', 'pvNorm', 'pvCanon', 'pvSig', 'pvDiff'].map(n => n === 'PV_RUN_F' ? 'const PV_RUN_F=' + /const PV_RUN_F=(\[[^\]]*\])/.exec(H)[1] + ';' : fnSrc(n)).join('\n') + '\n;this.pvDiff=pvDiff;this.pvNorm=pvNorm;', ctx);
  const A = [person('1', '甲', 1000), person('2', '乙', 2000)];
  ok(ctx.pvDiff(res(A), res(JSON.parse(JSON.stringify(A)))) === null, 'A1 完全相同 → null');
  const strNum = JSON.parse(JSON.stringify(A)); strNum[0].net = '1000'; strNum[0].earn[0].amount = '1100.0'; strNum[0].total_hours = '176';
  ok(ctx.pvDiff(res(A), res(strNum)) === null, 'A2 數字寫成字串（"1000"、"1100.0"）視為相同');
  const one = JSON.parse(JSON.stringify(A)); one[1].net = 2001;
  const d1 = ctx.pvDiff(res(A), res(one));
  ok(d1 && d1.n === 1 && d1.names[0] === '乙', 'A3 差 1 元的人要抓到（乙）', d1);
  const item = JSON.parse(JSON.stringify(A)); item[0].earn[0].qty = 5;
  ok(ctx.pvDiff(res(A), res(item)) && ctx.pvDiff(res(A), res(item)).names[0] === '甲', 'A4 逐項 qty 不同也抓到');
  ok(ctx.pvDiff(res(A), res([A[0]])) && ctx.pvDiff(res(A), res([A[0]])).n === 1, 'A5 先算多一個人 → 抓到');
  ok(ctx.pvDiff(res([A[0]]), res(A)) && ctx.pvDiff(res([A[0]]), res(A)).names[0] === '乙', 'A6 Google 多一個人 → 抓到');
  const f = ctx.pvDiff(res(A), res(A, { leave_mismatch: [{ emp_id: '1' }] }));
  ok(f && f.n === 0 && f.flags === true, 'A7 只有提醒清單不同 → n=0、flags=true');
  ok(ctx.pvDiff(res(A, { asof: { as_of: '2026-12-16' } }), res(A, { asof: { as_of: '2026-12-17' } })) && ctx.pvDiff(res(A, { asof: { as_of: '2026-12-16' } }), res(A, { asof: { as_of: '2026-12-17' } })).flags, 'A8 月中算到哪天不同 → 抓到');
  ok(ctx.pvDiff(res(A, { config: { a: 1 }, collected: { x: 1 } }), res(A, { config: { a: 2 }, collected: { x: 2 } })) === null, 'A9 config、collected 不比（不是金額）');
  ok(ctx.pvDiff(res(A), res(A, { dup_xacct_on: true })).flags, 'A10 跨帳號重複檢查開關不同 → 抓到');
  // 總額相同、只有明細不同：也要出「數字已更新」（2026-12-17 驗收補的缺口：逐項費率、扣項明細以前沒有測試守）
  const mealA = person('1', '甲', 1000, { earn: [{ item_key: 'base_pay', item_label: '底薪', qty: null, rate: null, amount: 1000 }, { item_key: 'meal', item_label: '伙食', qty: 22, rate: 100, amount: 2200 }], gross: 3200 });
  const mealR = JSON.parse(JSON.stringify(mealA)); mealR.earn[1].rate = 99.9;   // 數量、金額、總額都一樣，只有費率不同
  const dr = ctx.pvDiff(res([mealA]), res([mealR]));
  ok(dr && dr.n === 1 && dr.names[0] === '甲' && mealA.net === mealR.net && mealA.gross === mealR.gross && mealA.earn[1].amount === mealR.earn[1].amount && mealA.earn[1].qty === mealR.earn[1].qty, 'A12 總額、金額、數量都相同、只有逐項費率不同 → 抓到', dr);
  const dedA = person('1', '甲', 1000, { deduction: 300, ded: [{ item_key: 'labor_ins', item_label: '勞保', qty: null, rate: null, amount: 300 }] });
  const dedB = JSON.parse(JSON.stringify(dedA)); dedB.ded = [{ item_key: 'labor_ins', item_label: '勞保', qty: null, rate: null, amount: 200 }, { item_key: 'health_ins', item_label: '健保', qty: null, rate: null, amount: 100 }];   // 扣項總額 300 一樣、明細拆法不同
  const dd = ctx.pvDiff(res([dedA]), res([dedB]));
  ok(dd && dd.n === 1 && dd.names[0] === '甲' && dedA.deduction === dedB.deduction && dedA.net === dedB.net, 'A13 扣項總額相同、只有扣項明細不同 → 抓到', dd);
  const dedK = JSON.parse(JSON.stringify(dedA)); dedK.ded[0].item_key = 'pension';   // 同金額、換了項目
  ok(ctx.pvDiff(res([dedA]), res([dedK])) && ctx.pvDiff(res([dedA]), res([dedK])).n === 1, 'A14 同金額、扣項換了項目名稱（item_key）→ 抓到');
  // 2026-12-18 資深審查 N2：ot_info 要納入比對（影響跨店請款加成金額、超時／不足欄、「免打卡」）；沒有與空物件視為相同、欄位順序不影響
  const oiA = JSON.parse(JSON.stringify(A)); oiA[0].ot_info = { xclaim: { B: 120 }, over_cap: false, leave_offset_h: 2 };
  const oiSame = JSON.parse(JSON.stringify(oiA)); oiSame[0].ot_info = { leave_offset_h: '2', over_cap: false, xclaim: { B: '120' } };   // 順序不同、數字寫成字串
  ok(ctx.pvDiff(res(oiA), res(oiSame)) === null, 'A15 ot_info 相同（欄位順序不同、數字字串）、其他欄相同 → 一致（null）');
  const oiDiff = JSON.parse(JSON.stringify(oiA)); oiDiff[0].ot_info.xclaim.B = 130;
  const dOi = ctx.pvDiff(res(oiA), res(oiDiff));
  ok(dOi && dOi.n === 1 && dOi.names[0] === '甲', 'A16 只有 ot_info 不同（跨店請款加成）、其他欄全同 → 判定不一致、點名甲', dOi);
  const oiFlag = JSON.parse(JSON.stringify(oiA)); oiFlag[0].ot_info.dir_exempt = true;   // 免打卡
  ok(ctx.pvDiff(res(oiA), res(oiFlag)) && ctx.pvDiff(res(oiA), res(oiFlag)).n === 1, 'A17 ot_info 多一個 dir_exempt → 判定不一致');
  const oiNone = JSON.parse(JSON.stringify(A)), oiEmpty = JSON.parse(JSON.stringify(A)), oiNull = JSON.parse(JSON.stringify(A)); oiEmpty[0].ot_info = {}; oiNull[0].ot_info = null; oiNull[1].ot_info = { over_cap: null };
  ok(ctx.pvDiff(res(oiNone), res(oiEmpty)) === null && ctx.pvDiff(res(oiNone), res(oiNull)) === null && ctx.pvDiff(res(oiEmpty), res(oiNull)) === null, 'A18 沒有 ot_info、空物件、null、只有 null 值的物件 → 互相視為相同（不誤報）');
  ok(ctx.pvDiff(res(oiNone), res(oiA)) && ctx.pvDiff(res(oiA), res(oiNone)), 'A19 一邊沒有 ot_info、一邊有實質內容 → 不一致（兩個方向都抓到）');
  ok(ctx.pvNorm('') === null && ctx.pvNorm(undefined) === null && ctx.pvNorm(true) === 'true' && ctx.pvNorm('12') === 12 && ctx.pvNorm('甲') === '甲', 'A11 pvNorm：空＝null、布林、數字字串、文字');
}

/* ───────── B 橋接 ───────── */
{
  const a = H.indexOf('const LOCAL_HOST='), b = H.indexOf("if(EMBED) window.parent.postMessage({type:'dzy-payroll-ready'");
  const seg = H.slice(a, H.indexOf('\n', b) + 1);
  const sent = [], listeners = [], previews = [];
  const parent = { postMessage: (msg, origin) => sent.push({ msg, origin }) };
  const win = { addEventListener: (t, f) => { if (t === 'message') listeners.push(f); } };
  win.parent = parent;
  const ctx = vm.createContext({ location: { hostname: 'eason0728.github.io', search: '?embed=dzy' }, document: { referrer: '' }, URL, URLSearchParams, setTimeout, clearTimeout, Date, window: win, ADMIN_KEY: '',
    pvOnPreview: (pv, r, t) => previews.push({ pv, r, t }), pvCancel: () => previews.push('cancel') });
  vm.runInContext(seg + '\n;this.__x={EMBED,DZY_ORIGIN,bridgeCall,BR_PV,BR_WAIT};', ctx);
  const X = ctx.__x, ORI = 'https://dzy.mozhuting.com';
  ok(X.EMBED === true, 'B0 前提：嵌入模式');
  X.bridgeCall('payroll_month', { ym: '2026-11' });
  ok(Object.keys(sent[sent.length - 1].msg).sort().join() === 'action,body,id,type,v', 'B1 沒帶 preview 的呼叫：訊息欄位跟改版前逐欄相同（type、v、id、action、body）', sent[sent.length - 1].msg);
  const pv = {}; const p = X.bridgeCall('payroll_calc', { ym: '2026-11' }, pv);
  const m2 = sent[sent.length - 1].msg;
  ok(m2.preview === 1 && pv.id === m2.id && X.BR_PV[m2.id] === pv && pv.recv === false, 'B2 帶 pv：訊息多 preview:1、控制物件記下 id、登記到 BR_PV', m2);
  const fire = (e) => listeners.forEach((f) => f(e));
  const prev = (over) => Object.assign({ source: parent, origin: ORI, data: { type: 'dzy-payroll-preview', v: 1, id: m2.id, result: { ok: true, results: [] }, data_at: '2026-12-17T01:00:00.000Z' } }, over || {});
  fire(prev({ origin: 'https://evil.example' })); fire(prev({ source: {} })); fire(prev({ data: { type: 'dzy-payroll-preview', v: 2, id: m2.id } })); fire(prev({ data: { type: 'dzy-payroll-preview', v: 1, id: 'c999' } })); fire(prev({ data: { type: 'dzy-payroll-preview', v: 1 } }));
  ok(previews.length === 0 && pv.recv === false, 'B3 別的網址、別的視窗、版本不對、id 不認得、沒有 id → 一律忽略');
  fire(prev());
  ok(previews.length === 1 && previews[0].pv === pv && previews[0].t === '2026-12-17T01:00:00.000Z' && pv.recv === true, 'B4 正確的先算結果 → 交給 pvOnPreview（帶資料時間）、記下「預覽收過了」');
  const voids = [];
  ctx.pvVoid = (pv0) => voids.push(pv0);
  const vmsg = (over) => Object.assign({ source: parent, origin: ORI, data: { type: 'dzy-payroll-preview', v: 1, id: m2.id, preview_void: true } }, over || {});
  fire(vmsg({ origin: 'https://evil.example' })); fire(vmsg({ source: {} })); fire(vmsg({ data: { type: 'dzy-payroll-preview', v: 1, id: 'c999', preview_void: true } })); fire(vmsg({ data: { type: 'dzy-payroll-preview', v: 1, id: m2.id, preview_void: 1 } }));
  ok(voids.length === 0, 'B4b preview_void：別的網址、別的視窗、id 不認得、欄位不是 true → 忽略');
  const pc = previews.length;   // preview_void:1（不是 true）的訊息會被當成一般先算結果送進 pvOnPreview（它會因為沒有 results 而丟掉）
  fire(vmsg());
  ok(voids.length === 1 && voids[0] === pv, 'B4c 正確的 preview_void → 交給 pvVoid（不需要先算結果）');
  fire({ source: parent, origin: ORI, data: { type: 'dzy-payroll-result', v: 1, id: m2.id, result: { ok: true } } });
  fire(vmsg());
  ok(voids.length === 1, 'B5b 正式結果之後才到的 preview_void → 忽略（兩個都到也只做一次）');
  ok(X.BR_PV[m2.id] === undefined, 'B5 正式結果回來：登記清掉');
  fire(prev());
  ok(previews.length === pc, 'B6 正式結果之後才到的先算結果 → 丟掉（比 Google 晚到）');
  // 逾時（130 秒）也要清登記：用假計時器
  const sent2 = []; const timers = [];
  const win2 = { addEventListener() {} }; win2.parent = { postMessage: (m) => sent2.push(m) };
  const ctx2 = vm.createContext({ location: { hostname: 'eason0728.github.io', search: '?embed=dzy' }, document: { referrer: '' }, URL, URLSearchParams, setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout() {}, Date, window: win2, ADMIN_KEY: '' });
  vm.runInContext(seg + '\n;this.__x={bridgeCall,BR_PV};', ctx2);
  const pvT = {}; const pr = ctx2.__x.bridgeCall('payroll_calc', {}, pvT);
  const tm = timers.find(t => t.ms === 130000); tm.f();
  pending.push(pr.then(r => { ok(r.error === 'timeout' && Object.keys(ctx2.__x.BR_PV).length === 0, 'B7 頁面等 130 秒逾時：回 timeout、登記清掉'); }));
}

/* ───────── C／D 收下條件與出口（假的頁面環境）───────── */
function mkPage(over) {
  const log = { drops: [], renders: 0, notes: [], bars: 0, toasts: [], classes: [], elecBtns: 0 };
  const ctx = vm.createContext(Object.assign({
    EMBED: true, DZY_ORIGIN: 'https://dzy.mozhuting.com', STORE: 'A', _ym: '2026-11', ym() { return ctx._ym; }, STATUS: 'draft', LOAD_INFLIGHT: null, BOOT_BUSY: 0, OV_ON: false, ELEC_PEND: {}, MON_UNSURE: {},
    RESULTS: [], COST_SNAP: { old: 1 }, ELEC_STALE: true, ASOF: null, NOT_IN_PAY: [], ZERO_RATIO: [], LEAVE_MM: [], DUPX_ON: false, HOL_GAP: [],
    setTimeout, clearTimeout, Date, Map, Object, JSON, Array, String, isFinite, Number, Math,
    monUnsure() { return !!ctx.MON_UNSURE[ctx.STORE + '|' + ctx.ym()]; },
    setResults(l, s) { const a = Array.isArray(l) ? l : []; Object.defineProperty(a, 'unit', { value: String(s == null ? '' : s), enumerable: false, configurable: true }); ctx.RESULTS = a; },
    asofFromCalc(r) { const a = r && r.asof; ctx.ASOF = a ? Object.assign({}, a, { run_at: new Date().toISOString() }) : null; },
    renderRun() { log.renders++; }, renderSlipSel() {}, elecBtns() { log.elecBtns++; }, topUiSoon() {}, toast(t) { log.toasts.push(t); }, esc: (s) => String(s), snapTime: (t) => 'T' + t,
    wsKey: (s) => String(s || 'SSLGF').toUpperCase(),
    document: { documentElement: { classList: { toggle(c, v) { log.classes.push([c, !!v]); } } }, querySelector: () => null, getElementById: () => null },
    window: { parent: { postMessage: (m, o) => log.drops.push({ m, o }) } },
  }, over || {}));
  const names = ['pvBlocks', 'pvOnNow', 'pvStop', 'pvStart', 'pvDropSend', 'pvSnap', 'pvPut', 'pvSync', 'pvNoteClear', 'pvNote', 'pvBarRender', 'pvOnPreview', 'pvTake', 'pvRestore', 'pvCancel', 'pvVoid', 'pvAbandon', 'PV_RUN_F', 'pvNorm', 'pvCanon', 'pvSig', 'pvDiff', 'pvEnd'];
  const pre = ['PV_ACTIONS', 'PV_READS', 'PV_MSG'].map(constSrc).join('\n') + '\nconst PV_RUN_F=' + /const PV_RUN_F=(\[[^\]]*\])/.exec(H)[1] + ';\nlet PV=null, PVH=null, PV_NOTE=null, PV_NOTE_T=0, PV_SEQ=0;\n';
  vm.runInContext(pre + names.filter(n => n !== 'PV_RUN_F').map(fnSrc).join('\n') + '\n;this.__api={pvBlocks,pvStart,pvOnPreview,pvTake,pvCancel,pvVoid,pvAbandon,pvEnd,pvStop,get PV(){return PV},get PVH(){return PVH},get NOTE(){return PV_NOTE},PV_MSG,PV_READS};', ctx);
  ctx.setResults([person('1', '甲', 1000), person('2', '乙', 2000)], 'A'); ctx.STATUS = 'draft'; ctx.COST_SNAP = { old: 1 }; ctx.ELEC_STALE = false;
  return { ctx, A: ctx.__api, log };
}
const OLD = () => [person('1', '甲', 1000), person('2', '乙', 2000)];
const GOOG = [person('1', '甲', 1111), person('2', '乙', 2000)];
const T0 = '2026-12-17T01:00:00.000Z';
{
  // C 收下條件：每一條各一個「不成立就丟掉」
  const reject = (label, setup, resp, dataAt) => {
    const { ctx, A } = mkPage(); const h = A.pvStart('A|2026-11'); if (setup) setup(ctx, h);
    A.pvOnPreview(h, resp || res(GOOG), dataAt === undefined ? T0 : dataAt);
    ok(A.PV === null && ctx.RESULTS.length === 2 && ctx.RESULTS[0].net === 1000 && ctx.COST_SNAP && ctx.COST_SNAP.old === 1, 'C ' + label + '：丟掉、畫面變數沒動');
  };
  { const { ctx, A } = mkPage(); const h = A.pvStart('A|2026-11'); A.pvOnPreview(h, res(GOOG, { asof: { as_of: '2026-11-30', days_elapsed: 30, days_in_month: 30 }, not_in_payroll: [{ emp_id: '9' }] }), T0);
    ok(A.PV && A.PV.h === h && ctx.RESULTS[0].net === 1111 && ctx.RESULTS.unit === 'A' && ctx.STATUS === 'draft' && ctx.COST_SNAP === null && ctx.ELEC_STALE === false && ctx.NOT_IN_PAY.length === 1, 'C0 對照：條件都成立 → 收下（結果帶單位、清成本快照）');
    ok(ctx.ASOF && ctx.ASOF.run_at === new Date(T0).toISOString(), 'C0 月中算到哪天的「更新時間」標先算的資料時間（不是現在）', ctx.ASOF);
    ok(A.pvStop() === true && ctx.toast && true, 'C0 先算中 pvStop() → 擋');
  }
  reject('不是最新一次請求', (c, h) => { c.__api.pvStart('A|2026-11'); });
  reject('切走了（店月不同）', (c) => { c._ym = '2026-10'; });
  reject('切走了（單位不同）', (c) => { c.STORE = 'B'; });
  reject('缺資料時間', null, null, undefined === 1 ? 0 : null);
  reject('資料時間不是字串', null, null, 123);
  reject('資料時間壞掉', null, null, '昨天');
  reject('不是成功結果', null, { ok: false, error: 'x' });
  reject('沒有 results', null, { ok: true, ym: '2026-11', store: 'A' });
  reject('results 不是陣列', null, { ok: true, results: {} });
  reject('回應的月份不同', null, res(GOOG, { ym: '2026-10' }));
  reject('回應的單位不同', null, res(GOOG, { store: 'B' }));
  reject('已鎖定的月份', (c) => { c.STATUS = 'final'; });
  reject('月資料正在讀', (c) => { c.LOAD_INFLIGHT = { seq: 1 }; });
  reject('開頁載入中', (c) => { c.BOOT_BUSY = 1; });
  reject('覆蓋層顯示中', (c) => { c.OV_ON = true; });
  reject('名單存檔待確認', (c) => { c.ELEC_PEND['A|2026-11'] = 3; });
  reject('這個月讀取失敗旗標在', (c) => { c.MON_UNSURE['A|2026-11'] = 1; });
  { const { ctx, A } = mkPage(); const h = A.pvStart('A|2026-11'); A.pvOnPreview(h, res(GOOG), T0); const before = ctx.RESULTS; A.pvOnPreview(h, res([person('1', '甲', 5555)]), T0);
    ok(ctx.RESULTS === before, 'C 已經有一份在顯示 → 第二份丟掉'); }
  { const { ctx, A } = mkPage(); const h = A.pvStart('A|2026-11'); A.pvEnd(h, null, null, false); A.pvOnPreview(h, res(GOOG), T0); ok(A.PV === null && ctx.RESULTS[0].net === 1000, 'C 這一次請求已經結束 → 先算晚到丟掉'); }
  { const { ctx, A } = mkPage({ EMBED: false }); ok(A.pvStart('A|2026-11') === null, 'C 直連模式（?k=）：沒有預覽控制物件＝完全不走這條路'); }
}
{
  // D 出口
  const run = (label, fn) => { const m = mkPage(); fn(m.ctx, m.A, m.log); };
  run('D1 成功＋相同：標示收掉、沒有提示', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c1'; h.recv = true; A.pvOnPreview(h, res(GOOG), T0);
    const d = A.pvTake(h); ok(A.PV === null && d && d.h === h, 'D1 pvTake：旗標放掉、回先算結果');
    ctx.setResults(GOOG.slice(), 'A'); A.pvEnd(h, d, res(GOOG), true);
    ok(A.NOTE === null && A.PV === null && A.PVH === null && log.drops.length === 0, 'D1 相同：沒有提示、沒有 drop', { n: A.NOTE, d: log.drops });
    ok(log.classes[log.classes.length - 1][0] === 'pay-preview' && log.classes[log.classes.length - 1][1] === false, 'D1 pay-preview 樣式旗標拿掉');
  });
  run('D2 成功＋不同：提示數字已更新、點出名字', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c1'; h.recv = true; A.pvOnPreview(h, res([person('1', '甲', 9999), person('2', '乙', 2000)]), T0);
    const d = A.pvTake(h); ctx.setResults(GOOG.slice(), 'A'); A.pvEnd(h, d, res(GOOG), true);
    ok(A.NOTE && A.NOTE.kind === 'diff' && /數字已更新/.test(A.NOTE.text) && /1 位/.test(A.NOTE.text) && /甲/.test(A.NOTE.text) && !/乙/.test(A.NOTE.text), 'D2 提示內容', A.NOTE);
    ok(log.drops.length === 0, 'D2 成功不送 drop');
  });
  run('D3 失敗：還原成按之前、通知管理系統丟掉、提示', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c7'; h.recv = true; const before = ctx.RESULTS; A.pvOnPreview(h, res(GOOG), T0);
    const d = A.pvTake(h); A.pvEnd(h, d, { ok: false, error: 'x' }, false);
    ok(ctx.RESULTS === before && ctx.RESULTS[0].net === 1000 && ctx.COST_SNAP && ctx.COST_SNAP.old === 1 && ctx.ELEC_STALE === false, 'D3 結果、成本快照回到原本（同一個陣列）');
    ok(log.drops.length === 1 && log.drops[0].m.type === 'dzy-payroll-preview-drop' && log.drops[0].m.id === 'c7' && log.drops[0].o === 'https://dzy.mozhuting.com', 'D3 送了 drop（帶那一筆的 id、寫死的網址）', log.drops);
    ok(A.NOTE && A.NOTE.kind === 'fail', 'D3 提示：沒有確認成功');
  });
  run('D4 先算被丟掉（沒顯示）但管理系統記成送過：Google 失敗也要送 drop', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c8'; h.recv = true; ctx.STATUS = 'final'; A.pvOnPreview(h, res(GOOG), T0); ctx.STATUS = 'draft';
    A.pvEnd(h, A.pvTake(h), { ok: false, error: 'x' }, false);
    ok(log.drops.length === 1 && A.NOTE === null, 'D4 送 drop、不提示（畫面本來就沒換）', { d: log.drops, n: A.NOTE });
  });
  run('D5 沒有收過預覽：失敗不送 drop', (ctx, A, log) => { const h = A.pvStart('A|2026-11'); h.id = 'c9'; A.pvEnd(h, null, { ok: false }, false); ok(log.drops.length === 0 && A.NOTE === null, 'D5 沒預覽＝完全不動作'); });
  run('D6 切走：還原、通知管理系統丟掉、重算晚回來照舊不套用', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c3'; h.recv = true; const before = ctx.RESULTS; A.pvOnPreview(h, res(GOOG), T0);
    A.pvCancel(true);
    ok(A.PV === null && A.PVH === null && ctx.RESULTS === before && log.drops.length === 1, 'D6 pvCancel：還原、PVH 清掉、送 drop');
    A.pvEnd(h, A.pvTake(h), res(GOOG), false);
    ok(log.drops.length === 1 && ctx.RESULTS === before, 'D6 之後 Google 的結果回來（沒套用）：不再多送、畫面不動');
  });
  run('D7 切走之後才到的先算：丟掉', (ctx, A) => { const h = A.pvStart('A|2026-11'); A.pvCancel(true); A.pvOnPreview(h, res(GOOG), T0); ok(A.PV === null && ctx.RESULTS[0].net === 1000, 'D7 PVH 已清掉'); });
  run('D8 被擋回系統忙碌：收掉這一次的預覽', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c4'; h.recv = true; const before = ctx.RESULTS; A.pvOnPreview(h, res(GOOG), T0);
    A.pvAbandon(h);
    ok(A.PV === null && ctx.RESULTS === before && log.drops.length === 1 && h.recv === false, 'D8 還原、送 drop、recv 歸零（重送會重新計）');
    ok(A.PVH === h, 'D8 控制物件還在（重送沿用）');
  });
  run('D9 例外離開（pvTake 沒被呼叫）：pvEnd 自己收乾淨', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c5'; h.recv = true; const before = ctx.RESULTS; A.pvOnPreview(h, res(GOOG), T0);
    A.pvEnd(h, null, null, false);
    ok(A.PV === null && ctx.RESULTS === before && log.drops.length === 1, 'D9 還原＋送 drop');
  });
  run('D10 pvEnd 重複呼叫：只做一次', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c6'; h.recv = true; A.pvOnPreview(h, res(GOOG), T0); const d = A.pvTake(h);
    A.pvEnd(h, d, { ok: false }, false); A.pvEnd(h, d, { ok: false }, false); ok(log.drops.length === 1, 'D10 drop 只送一次');
  });
  run('D11 pvStart 時還有沒確認完的：先收掉舊的', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c1'; h.recv = true; A.pvOnPreview(h, res(GOOG), T0);
    const h2 = A.pvStart('A|2026-11'); ok(A.PV === null && ctx.RESULTS[0].net === 1000 && A.PVH === h2 && h2 !== h && log.drops.length === 1, 'D11 還原舊的、送 drop、新的接手');
  });
  run('D13 只收到 preview_void：還原、送 drop、提示；之後的失敗回應不重複做', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c20'; h.recv = true; const before = ctx.RESULTS; A.pvOnPreview(h, res(GOOG), T0);
    A.pvVoid(h);
    ok(A.PV === null && ctx.RESULTS === before && log.drops.length === 1 && A.NOTE && A.NOTE.kind === 'fail', 'D13 void：還原、送 drop、提示');
    A.pvEnd(h, A.pvTake(h), { ok: false, error: 'x' }, false);
    ok(log.drops.length === 1 && ctx.RESULTS === before, 'D13 之後失敗回應到：不再多送 drop、畫面不動');
    A.pvVoid(h); ok(log.drops.length === 1, 'D13 void 重複到：只做一次');
  });
  run('D14 先收到失敗回應、void 之後才到：只做一次', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c21'; h.recv = true; A.pvOnPreview(h, res(GOOG), T0);
    A.pvEnd(h, A.pvTake(h), { ok: false, error: 'x' }, false); A.pvVoid(h);
    ok(log.drops.length === 1, 'D14 drop 一次');
  });
  run('D15 void 之後同一個請求的先算晚到：丟掉', (ctx, A) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c22'; A.pvVoid(h); A.pvOnPreview(h, res(GOOG), T0);
    ok(A.PV === null && ctx.RESULTS[0].net === 1000, 'D15 不收');
  });
  run('D16 沒顯示過先算就收到 void：只送 drop、不提示', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c23'; A.pvVoid(h);
    ok(log.drops.length === 1 && A.NOTE === null && ctx.RESULTS[0].net === 1000, 'D16');
  });
  run('D17 先算顯示中切走（已送過 drop）、之後 Google 失敗、平台送 void：要再送一次 drop（資深審查 N1，否則管理系統一直擋存檔）', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c30'; h.recv = true; const before = ctx.RESULTS; A.pvOnPreview(h, res(GOOG), T0);
    A.pvCancel(true);
    ok(log.drops.length === 1 && A.PV === null, 'D17 切走：送了第 1 次 drop（那時平台還在等 Google、這次等於沒做事）');
    A.pvVoid(h);
    ok(log.drops.length === 2 && log.drops[1].m.id === 'c30' && log.drops[1].m.type === 'dzy-payroll-preview-drop', 'D17 切走之後收到 void：再送第 2 次 drop', log.drops.length);
    A.pvVoid(h); A.pvEnd(h, null, { ok: false }, false);
    ok(log.drops.length === 2 && ctx.RESULTS === before && A.NOTE === null, 'D17 void 重複到、失敗回應到：不再多送、不跳提示（畫面本來就是切走後的）', { n: log.drops.length, note: A.NOTE });
  });
  run('D18 沒切走的 void 照舊只送一次（D13 的反面對照：清 dropFor 不能讓一般情況多送）', (ctx, A, log) => {
    const h = A.pvStart('A|2026-11'); h.id = 'c31'; h.recv = true; A.pvOnPreview(h, res(GOOG), T0);
    A.pvVoid(h); A.pvVoid(h); A.pvEnd(h, A.pvTake(h), { ok: false }, false);
    ok(log.drops.length === 1, 'D18 void、void、失敗：drop 只有 1 次', log.drops.length);
  });
  run('D19 pvOnPreview 的店月檢查本身（回應沒帶 ym／store，不靠後面的回應比對擋）：切月份、切單位後都要丟掉', (ctx, A) => {
    const bare = { ok: true, results: GOOG };   // 沒有 ym、沒有 store：後面兩道回應比對都不會擋
    const h = A.pvStart('A|2026-11'); ctx._ym = '2026-10'; A.pvOnPreview(h, bare, T0);
    ok(A.PV === null && ctx.RESULTS[0].net === 1000, 'D19 切月份後（回應沒帶 ym）：丟掉');
    const m = mkPage(); const h2 = m.A.pvStart('A|2026-11'); m.ctx.STORE = 'B'; m.A.pvOnPreview(h2, bare, T0);
    ok(m.A.PV === null && m.ctx.RESULTS[0].net === 1000, 'D19 切單位後（回應沒帶 store）：丟掉');
    const m3 = mkPage(); const h3 = m3.A.pvStart('A|2026-11'); m3.A.pvOnPreview(h3, bare, T0);
    ok(m3.A.PV && m3.ctx.RESULTS[0].net === 1111, 'D19 對照：沒切走、回應沒帶 ym／store → 收下（確認上面兩個「丟掉」是店月檢查擋的）');
  });
  run('D12 pvBlocks：讀取不擋、寫入／匯出／沒聽過的動作都擋', (ctx, A) => {
    const reads = ['payroll_month', 'payroll_master_get', 'payroll_trend', 'payroll_group', 'payroll_status', 'payroll_dzy_staff', 'payroll_punch'];
    const writes = ['payroll_calc', 'payroll_finalize', 'payroll_bonus_set', 'payroll_input_set', 'payroll_master_set', 'payroll_config_set', 'payroll_bank_set', 'payroll_attendance_export', 'payroll_holiday_sync', 'payroll_xmap_set', 'payroll_something_new'];
    ok(reads.every(a => !A.pvBlocks(a)) && writes.every(a => A.pvBlocks(a)), 'D12 讀／寫分類', { r: reads.filter(a => A.pvBlocks(a)), w: writes.filter(a => !A.pvBlocks(a)) });
  });
}

/* ───────── E 原文檢查 ───────── */
{
  const a = H.indexOf('/* ═════ 先算先顯示（薪資快速通道 C1-4'), b = H.indexOf('/** 程式自己發出的重算（存獎金');
  const blk = H.slice(a, b);
  ok(a > 0 && b > a && blk.length > 3000, 'E0 找得到先算先顯示那一段');
  const code = blk.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(!/localStorage|sessionStorage|console\.|history\.|location\./.test(code), 'E1 先算的程式段不碰 localStorage／sessionStorage／console／history／location');
  ok(!/ATT_KEY|BONUS_KEY|MASTER_ST|CFG_ST|LT_ST|LEV_ST|STORES_OK|RES_GEN|RUN_FP|\bSNAP\b|snapTake|MON_UNSURE\[/.test(code.replace(/pvSnap/g, '')), 'E2 先算的程式段不設任何來源標記、不碰 RES_GEN／RUN_FP／SNAP／MON_UNSURE（A2 §6 第 2 點）');
  ok(!/\bpost\(|wpost\(|bridgeCall/.test(code), 'E3 先算的程式段不送任何請求（只會 postMessage 一種：preview-drop）');
  ok((code.match(/postMessage\(/g) || []).length === 1 && /type:'dzy-payroll-preview-drop'/.test(code), 'E3b 只有一處 postMessage：dzy-payroll-preview-drop');
  ok(/PV_ACTIONS=\['payroll_calc'\]/.test(blk), 'E4 只有 payroll_calc 會帶 preview（同管理系統 PREVIEW_ACTIONS）');
  const post = fnSrc('post');
  ok(/typeof PV!=='undefined'&&PV&&typeof pvBlocks==='function'&&pvBlocks\(action\)/.test(post), 'E5 post 最低一層：先算中、不是讀取＝不送');
  ok(/const pv=\(opt&&opt\.preview&&PV_ACTIONS\.indexOf\(action\)>=0\)\?opt\.preview:null;/.test(post) && /bridgeCallQueued\(action,Object\.assign\(\{store:STORE\},body\|\|\{\}\),stale\)\)/.test(post), 'E6 post：沒帶 preview 就是原本的 bridgeCallQueued 三個參數（跟改版前相同）');
  ok(/if\(!EMBED\)\s*return null;/.test(fnSrc('pvStart')), 'E7 直連模式沒有預覽');
  const dc = fnSrc('doCalc');
  ok(/pvh\?\{noToast:true,preview:pvh\}:\{noToast:true\}/.test(dc), 'E8 doCalc：沒有預覽控制物件時送出的選項跟改版前相同（{noToast:true}）');
  ok(/const pvDone=ok=>\{ if\(pvh&&!pvh\.ended/.test(dc) && /finally \{ pvDone\(false\); setBusy\(false\); \}/.test(dc), 'E9 doCalc：任何出口（含例外）都會收尾');
  const rb = fnSrc('readBusy'), ls = fnSrc('loadingStop'), re = fnSrc('readExportStop'), eb = fnSrc('elecBtns');
  ok(/typeof PV!=='undefined'&&PV/.test(rb) && /PV_MSG/.test(ls) && /typeof PV!=='undefined'&&PV\)\{ toast\(PV_MSG,true\); return true; \}/.test(re) && /lb\.disabled=true; if\(cb\) cb\.disabled=true/.test(eb), 'E10 readBusy／loadingStop／readExportStop／elecBtns 都認先算狀態');
  ['exportAttExcel', 'exportAttPDF', 'exportOplogExcel'].forEach(n => ok(new RegExp('function ' + n + '\\(\\)\\{\\n  if\\(typeof pvStop===\'function\'&&pvStop\\(\\)\\) return;').test(H), 'E11 ' + n + ' 第一行擋先算狀態'));
  ['exportCSV', 'exportExcel', 'exportPDF', 'printSlip'].forEach(n => ok(/^function \w+\(\)\{\s*if\(monUnsureStop\(\)\) return;\s*if\(readExportStop\(\)\) return;/.test(fnSrc(n)), 'E12 ' + n + '：先經 monUnsureStop 再經 readExportStop（後者認先算狀態）'));
  ok(/if\(typeof pvCancel==='function'\) pvCancel\(true\);[^\n]*\n\s*STORE=String\(code\)/.test(fnSrc('switchStore')), 'E13 切門市：先還原再換 STORE');
  ok(/if\(typeof pvCancel==='function'\) pvCancel\(true\);[^\n]*\n\s*YM_LAST=/.test(H), 'E14 切月份：先還原');
  ok(/addEventListener\('pagehide'/.test(blk) && /addEventListener\('pageshow'[^\n]*persisted/.test(blk), 'E15 關頁（pagehide）與上一頁快取還原（pageshow）都清掉');
  ok(/@media print\{#pvBar\{display:none!important\}html\.pay-preview body\{display:none!important\}\}/.test(H), 'E16 列印樣式：先算中整頁不印');
  // 沒有任何地方會把先算結果存進先顯示上次結果的複本：doCalc 的 snapTake 在 pvDone(true)（換成 Google 的）之後
  ok(dc.indexOf('pvDone(true)') > 0 && dc.indexOf('pvDone(true)') < dc.indexOf('snapTake('), 'E17 snapTake（上次結果複本）在換成 Google 的數字之後才記');
}
Promise.all(pending).then(() => {
  console.log((fail ? '❌ 有失敗 ' : '✅ 全部通過 ') + pass + '/' + (pass + fail));
  setTimeout(() => process.exit(fail ? 1 : 0), 50);
});
