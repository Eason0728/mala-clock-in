/* 薪資草稿每日重算的排程修正（2026-12-09；Payroll.gs payAsOfDaily／payAsOfDailyCont／payAsOfRun_／payAsOfTasks_）
 *  起因：12/09 06:26 告警五家的 11、12 月全部「時間不夠，留給下次」——
 *   ①時間守門在「已鎖定就跳過」之前，已鎖的 11 月也被列成失敗；②店的順序固定，後面的店每天被擠掉。
 *  這支測（時鐘、門市清單、handlePayrollCalc 都是假的；只驗排程，不驗金額）：
 *   a 已鎖定／整月的上個月／1 號的本月：不算、不是失敗、不進告警
 *   b 本月優先（草稿 run_at 舊的先）、上個月只在草稿還有 as_of 時才算，排在本月後面
 *   c 時間不夠 → 排一個 3 分鐘後的一次性觸發器 payAsOfDailyCont 接著算，同一時間最多一個、一天最多接 6 次、沒進展不接、
 *     接續紀錄不見了只照算一次不再接；接不了的明天排最前面
 *   d 告警只在最後一次發：真的算失敗的＋到最後都沒輪到的
 *   e 不新增指令碼屬性；全部做得完時回應與改版前同形（{done, fails, ms}）、不碰觸發器與快取
 *   f 金額不變的依據：handlePayrollCalc 收到的參數跟改版前一樣；計算本體（handlePayrollCalc、payCalcOne 等）跟改版前 main 逐字相同；
 *     拿掉本段（strip-asof-rotate）＝改版前 main 逐位元組相同
 * 全部虛構店名。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8');
const C = rd('Code.gs'), SP = rd('SchedPub.gs'), P = rd('Payroll.gs');

let pass = 0, fail = 0;
function chk(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? '✓ ' : '✗ ') + name + (ok ? '' : '\n    實得 ' + JSON.stringify(got) + '\n    應為 ' + JSON.stringify(want)));
}
const J = (x) => JSON.parse(JSON.stringify(x));

/* 假世界：cost＝每家算一次花幾秒（預設 40 秒）；err＝這些店月回失敗；locked＝回 locked */
function world(o) {
  const cache = {}, props = {}, log = [];
  const triggers = [];
  let tid = 0;
  const sb = { console, Logger: { log() {} },
    Utilities: { formatDate() { throw new Error('not used'); } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null),
      setProperty: (k, v) => { log.push('prop.set:' + k); props[k] = String(v); },
      deleteProperty: (k) => { log.push('prop.del:' + k); delete props[k]; },
      getProperties: () => Object.assign({}, props) }) },
    CacheService: { getScriptCache: () => {
      if (o.cacheBroken) throw new Error('cache down');
      return { get: (k) => { log.push('cache.get:' + k); return k in cache ? cache[k] : null; },
        put: (k, v, ttl) => { log.push('cache.put:' + k + ':' + ttl); cache[k] = String(v); },
        remove: (k) => { log.push('cache.remove:' + k); delete cache[k]; } };
    } },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { flush() {}, getActive: () => ({ getSheetByName: () => null }), openById: () => ({ getSheetByName: () => null }) },
    ScriptApp: {
      getProjectTriggers: () => { log.push('trig.list'); return triggers.slice(); },
      deleteTrigger: (t) => { log.push('trig.del:' + t.fn); const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
      newTrigger: (fn) => ({ timeBased: () => ({ after: (ms) => ({ create: () => {
        if (o.triggerFull) throw new Error('This script has too many triggers.');
        const t = { id: ++tid, fn, after: ms, getHandlerFunction: () => fn };
        triggers.push(t); log.push('trig.new:' + fn + ':' + ms); return t;
      } }) }) }),
    },
  };
  vm.createContext(sb);
  vm.runInContext(C + '\n' + P + '\n' + SP, sb);
  sb.__DB = J(o.db); sb.__TODAY = o.today; sb.__NOTIFY = []; sb.__CALLS = []; sb.__NOW = 1e12;
  sb.__COST = o.cost || {}; sb.__ERR = o.err || {}; sb.__LOCKED = o.locked || {};
  vm.runInContext(`
    Date.now = function () { return __NOW; };
    payRead = function (k) { return JSON.parse(JSON.stringify(__DB[k] || [])); };
    todayTaipeiStr = function () { return __TODAY; };
    payInboxNotify_ = function (t, x, key, from, prefix) { __NOTIFY.push([t, x, key, from, prefix]); return true; };
    CONFIG.ADMIN_KEY = 'K';
    handlePayrollCalc = function (b) {
      __CALLS.push(JSON.parse(JSON.stringify(b)));
      var k = b.store + ' ' + b.ym;
      __NOW += 1000 * (__COST[k] != null ? __COST[k] : 40);
      if (__ERR[k]) return { ok: false, error: 'boom', message: __ERR[k] };
      if (__LOCKED[k]) return { ok: false, error: 'locked' };
      var at = __TODAY + 'T06:00:00+08:00';
      __DB.run = __DB.run.filter(function (r) { return !(r.store === b.store && r.ym === b.ym); })
        .concat([{ ym: b.ym, store: b.store, emp_id: 'E1', status: 'draft', run_at: at, as_of: b.ym === __TODAY.slice(0, 7) ? 'Y' : '' }]);
      return { ok: true };
    };
  `, sb);
  const fn = (n) => vm.runInContext(n, sb);
  return { sb, fn, log, triggers, cache, props,
    daily: () => J(fn('payAsOfDaily')()), cont: () => J(fn('payAsOfDailyCont')()),
    calls: () => J(sb.__CALLS).map((c) => c.store + ' ' + c.ym), notify: () => J(sb.__NOTIFY) };
}

/* 十家店（A..J），都有主檔；本月草稿 run_at 不同天（越後面的店越舊＝昨天沒輪到）；上個月：A、B 鎖定，C 還有 as_of，其他整月草稿 */
const ST = 'ABCDEFGHIJ'.split('');
function db(opt) {
  opt = opt || {};
  const store = ST.map((s) => ({ code: s, active: 'true' })).concat([{ code: 'Z', active: 'true' }, { code: 'X', active: 'false' }]);
  const master = ST.map((s) => ({ emp_id: 'E1', store: s, active: 'true' })).concat([{ emp_id: 'E9', store: 'X', active: 'true' }]);   // Z 沒主檔、X 停用
  const run = [];
  ST.forEach((s, i) => {
    const prev = { ym: '2026-11', store: s, emp_id: 'E1', status: 'draft', run_at: '2026-12-02T06:01:00+08:00', as_of: '' };
    if (s === 'A' || s === 'B') prev.status = 'final';
    if (s === 'C') { prev.as_of = '2026-11-29'; prev.run_at = '2026-11-30T06:00:00+08:00'; }
    run.push(prev);
    const day = opt.curDay ? opt.curDay(s, i) : (i < 6 ? '2026-12-08' : '2026-12-07');   // A..F 昨天算過、G..J 前天（昨天沒輪到）
    run.push({ ym: '2026-12', store: s, emp_id: 'E1', status: 'draft', run_at: day + 'T06:0' + (i % 10) + ':00+08:00', as_of: '2026-12-06' });
  });
  return { store, master, run };
}

/* ── a＋b：順序、已鎖不算失敗 ── */
{
  const W = world({ db: db(), today: '2026-12-09', cost: {} });
  const out = W.daily();
  chk('b 本月優先、草稿舊的先（G..J 前天、A..F 昨天），上個月的月中草稿 C 排最後；做到 270 秒停（40 秒一家→7 家）',
    W.calls(), ['G 2026-12', 'H 2026-12', 'I 2026-12', 'J 2026-12', 'A 2026-12', 'B 2026-12', 'C 2026-12']);
  chk('a 已鎖定的 A、B 11 月與整月的 D..J 11 月：不在 done／fails／left', [out.fails, out.left], [[], ['D 2026-12', 'E 2026-12', 'F 2026-12', 'C 2026-11']]);
  chk('c 沒做完：排一個 3 分鐘後的 payAsOfDailyCont，回 cont:1', [W.triggers.map((t) => [t.fn, t.after]), out.cont], [[['payAsOfDailyCont', 180000]], 1]);
  chk('d 還在接續中不發告警', W.notify().length, 0);
  chk('e 沒寫任何指令碼屬性（接續紀錄放快取）', [W.log.filter((l) => /^prop\./.test(l)), Object.keys(W.props)], [[], []]);
  chk('c 接續紀錄：快取 PAY_ASOF_CHAIN（6 小時）', [W.log.filter((l) => /^cache\.put/.test(l)), JSON.parse(W.cache.PAY_ASOF_CHAIN)], [['cache.put:PAY_ASOF_CHAIN:21600'], { day: '2026-12-09', hop: 1, err: {} }]);
  chk('f handlePayrollCalc 收到的參數跟改版前一樣（admin_key、ym、store 三個）', J(W.sb.__CALLS[0]), { admin_key: 'K', ym: '2026-12', store: 'G' });

  /* 3 分鐘後接續：先刪自己、今天算過的不再算、把剩下的做完 */
  W.sb.__NOW += 180000;
  const o2 = W.cont();
  chk('c 接續：剩下的 D、E、F 本月與 C 的 11 月做完；今天算過的 7 家不重算', [o2.done, o2.fails, o2.left], [['D 2026-12', 'E 2026-12', 'F 2026-12', 'C 2026-11'], [], undefined]);
  chk('c 接續跑完：觸發器一個都不留、快取清掉', [W.triggers.length, 'PAY_ASOF_CHAIN' in W.cache], [0, false]);
  chk('c＋a 一整天下來：十家本月都算到、C 的 11 月換成整月；A、B 鎖定的 11 月沒被呼叫', [Array.from(new Set(W.calls())).sort(), W.calls().length],
    [['A 2026-12', 'B 2026-12', 'C 2026-11', 'C 2026-12', 'D 2026-12', 'E 2026-12', 'F 2026-12', 'G 2026-12', 'H 2026-12', 'I 2026-12', 'J 2026-12'], 11]);
  chk('d 全部算到、沒有失敗：不發告警', W.notify().length, 0);
}

/* ── a：1 號的本月不算、上個月整月的不算 → 什麼都不用做也不是失敗；全部做得完時回應同改版前、不碰觸發器與快取 ── */
{
  const d = db();
  d.run.forEach((r) => { if (r.ym === '2026-11' && r.store === 'C') r.as_of = ''; });
  const W = world({ db: d, today: '2026-12-01' });
  const out = W.daily();
  chk('a 12/1：本月不算、11 月都已鎖或整月 → 沒有呼叫、沒有失敗、沒有告警', [W.calls(), out.fails, W.notify().length], [[], [], 0]);
  chk('e 做得完：回應只有 done／fails／ms（同改版前），不碰觸發器、快取、屬性', [Object.keys(out), W.log], [['done', 'fails', 'ms'], []]);
  const W2 = world({ db: db(), today: '2026-12-01' });
  const o2 = W2.daily();
  chk('b 12/1：只把 C 的 11 月月中草稿換成整月', [o2.done, Object.keys(o2)], [['C 2026-11'], ['done', 'fails', 'ms']]);
}

/* ── a：上個月已鎖定、但鎖定列還帶 as_of（守 payAsOfTasks_ 的「已鎖定就跳過」：拿掉那行，這裡會把鎖定的 11 月拿去重算） ── */
{
  const d = db();
  d.run.forEach((r) => { if (r.ym === '2026-11' && (r.store === 'A' || r.store === 'B')) r.as_of = '2026-11-29'; });
  const W = world({ db: d, today: '2026-12-09', cost: { } });
  ST.forEach((s) => { W.sb.__COST[s + ' 2026-12'] = 1; });   // 本月每家 1 秒，一次做得完
  const out = W.daily();
  chk('a 11 月已鎖定但帶 as_of 的 A、B：不呼叫計算、不在 done／fails／left、不告警', [W.calls().filter((k) => /2026-11$/.test(k)), out.fails, out.left, W.notify().length],
    [['C 2026-11'], [], undefined, 0]);
  chk('a 鎖定列原封不動（status final、as_of 還在）', J(W.sb.__DB.run).filter((r) => r.ym === '2026-11' && (r.store === 'A' || r.store === 'B')).map((r) => [r.store, r.status, r.as_of]),
    [['A', 'final', '2026-11-29'], ['B', 'final', '2026-11-29']]);
}

/* ── d：算失敗的照報、locked 不算失敗、失敗的不在接續時重試；告警只在最後一次發一封 ── */
{
  const W = world({ db: db(), today: '2026-12-09', err: { 'H 2026-12': '讀不到主檔' }, locked: { 'I 2026-12': true } });
  const o1 = W.daily();
  chk('d 第一次：H 失敗記下來、I 被鎖（locked）不算失敗；還沒做完先不告警', [o1.fails, o1.done.indexOf('I 2026-12'), W.notify().length], [['H 2026-12：讀不到主檔'], -1, 0]);
  W.sb.__NOW += 180000;
  const o2 = W.cont();
  chk('d 接續：H 不重試', W.calls().filter((k) => k === 'H 2026-12').length, 1);
  const n = W.notify();
  chk('d 最後一次才發一封告警，只列 H（I 的 locked 不列、做完的不列）', [n.length, n[0] && n[0][1], n[0] && n[0][2], n[0] && n[0][4]],
    [1, 'H 2026-12：讀不到主檔', 'asof-fail-2026-12-09', 'payasof']);
  chk('d 接續回應的 fails 只有這次的（H 前一次已記）', o2.fails, []);
}

/* ── c：沒有觸發器可建（觸發器滿了）→ 不接、把沒輪到的報出來；明天這幾家排最前面 ── */
{
  const W = world({ db: db(), today: '2026-12-09', triggerFull: true });
  const o1 = W.daily();
  const n = W.notify();
  chk('c 建不了觸發器：不接（沒有 cont）、快取清掉、告警列出沒輪到的 4 個', [o1.cont, 'PAY_ASOF_CHAIN' in W.cache, n.length, (n[0] || [])[1]],
    [undefined, false, 1, ['D 2026-12', 'E 2026-12', 'F 2026-12', 'C 2026-11'].map((k) => k + '：今天沒算到（時間不夠，已接續 0 次），明天排最前面').join('\n')]);
  /* 隔天：昨天沒輪到的 D、E、F 草稿最舊 → 排最前面；C 的 11 月仍在本月之後 */
  const W2 = world({ db: J(W.sb.__DB), today: '2026-12-10' });
  W2.daily();
  chk('c 隔天從昨天沒輪到的店接著做（D、E、F 先；其餘昨天同一時間算的照門市順序）', W2.calls().slice(0, 4), ['D 2026-12', 'E 2026-12', 'F 2026-12', 'A 2026-12']);
}

/* ── c：快取壞了（寫不進接續紀錄）→ 不接（不然沒次數可數） ── */
{
  const W = world({ db: db(), today: '2026-12-09', cacheBroken: true });
  const o1 = W.daily();
  chk('c 快取寫不進去：不建觸發器、直接告警沒輪到的', [W.triggers.length, o1.cont, W.notify().length], [0, undefined, 1]);
}

/* ── c：上限與不堆疊。每家 250 秒（一次只做得完 2 家）、二十家：接到第 6 次就停、告警列剩下的；任何時候觸發器最多一個 ── */
{
  const many = 'ABCDEFGHIJKLMNOPQRST'.split('');
  const d = { store: many.map((s) => ({ code: s, active: 'true' })), master: many.map((s) => ({ emp_id: 'E1', store: s, active: 'true' })),
    run: many.map((s, i) => ({ ym: '2026-12', store: s, emp_id: 'E1', status: 'draft', run_at: '2026-12-0' + (1 + (i % 8)) + 'T06:00:00+08:00', as_of: '2026-12-06' })) };
  const cost = {}; many.forEach((s) => { cost[s + ' 2026-12'] = 250; });
  const W = world({ db: d, today: '2026-12-09', cost });
  let o = W.daily(), hops = 0, maxTrig = W.triggers.length;
  while (o.cont && hops < 20) { W.sb.__NOW += 180000; o = W.cont(); hops++; maxTrig = Math.max(maxTrig, W.triggers.length); }
  chk('c 一天最多接 6 次（加 06:00 共 7 次、每次 2 家＝14 家）', [hops, W.calls().length, Array.from(new Set(W.calls())).length], [6, 14, 14]);
  chk('c 任何時候觸發器最多一個，最後不留', [maxTrig, W.triggers.length], [1, 0]);
  const n = W.notify();
  chk('d 最後一次告警：列出沒輪到的 6 家（已接續 6 次）', [n.length, (n[0] || [])[1].split('\n').length, /已接續 6 次/.test((n[0] || [])[1])], [1, 6, true]);
  /* 先前留下來的同名觸發器（例如手動多建了一個）：排下一次前先刪掉，不會變兩個 */
  const W3 = world({ db: d, today: '2026-12-09', cost });
  W3.triggers.push({ fn: 'payAsOfDailyCont', getHandlerFunction: () => 'payAsOfDailyCont' }, { fn: 'payRestOverDaily', getHandlerFunction: () => 'payRestOverDaily' });
  W3.daily();
  chk('c 排下一次前先刪同名舊的：payAsOfDailyCont 只剩一個、別的觸發器不動', W3.triggers.map((t) => t.fn).sort(), ['payAsOfDailyCont', 'payRestOverDaily']);
}

/* ── c：接續時快取不見了（過期／被清）→ 照算一次、不再接；不是今天的接續紀錄也不算數 ── */
{
  const many = 'ABCDEFGH'.split('');
  const d = { store: many.map((s) => ({ code: s, active: 'true' })), master: many.map((s) => ({ emp_id: 'E1', store: s, active: 'true' })),
    run: many.map((s) => ({ ym: '2026-12', store: s, emp_id: 'E1', status: 'draft', run_at: '2026-12-07T06:00:00+08:00', as_of: '2026-12-06' })) };
  const cost = {}; many.forEach((s) => { cost[s + ' 2026-12'] = 250; });
  const W = world({ db: d, today: '2026-12-09', cost });
  W.daily();
  delete W.cache.PAY_ASOF_CHAIN;
  W.sb.__NOW += 180000;
  const o = W.cont();
  chk('c 接續紀錄不見了：照算這一次、不再建觸發器、告警列剩下的', [o.done.length, o.cont, W.triggers.length, W.notify().length], [2, undefined, 0, 1]);
  const W2 = world({ db: d, today: '2026-12-09', cost });
  W2.daily();
  W2.cache.PAY_ASOF_CHAIN = JSON.stringify({ day: '2026-12-08', hop: 1, err: {} });
  W2.sb.__NOW += 180000;
  chk('c 昨天的接續紀錄不算數（同上，不再接）', W2.cont().cont, undefined);
}

/* ── f 金額不變的依據：計算本體跟改版前 main 逐字相同；拿掉本段＝改版前 main 逐位元組 ── */
{
  let BASE = null;
  try { BASE = cp.execFileSync('git', ['-C', ROOT, 'show', (process.env.PAY_ROTATE_BASE || '384d6eb') + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { BASE = null; }
  if (!BASE) console.log('  （略過）抓不到 384d6eb 的 Payroll.gs');
  else {
    const fnSrc = (src, name) => { const a = src.indexOf('\nfunction ' + name + '('); if (a < 0) return null; const b = src.indexOf('\nfunction ', a + 1); return src.slice(a, b); };
    const CORE = ['handlePayrollCalc', 'payCalcOne', 'payInputsBase', 'payAsOfMode_', 'payCollect', 'payRatio', 'payInRoster_', 'payInRosterYm_', 'handlePayrollFinalize', 'handlePayrollMonth'];
    const PC = require('./helpers/strip-health-dep')(require('./helpers/strip-redo-lock')(P));   // 之後合進的鎖月擋（2026-12-10，redo-lock.test.js 守）與健保眷屬人數（#318，改了 payCalcOne／handlePayrollFinalize，health-dep.test.js 守）都先拿掉再比；兩支互不重疊，沒有那一段時原樣回傳
    chk('f 計算本體（' + CORE.join('、') + '）跟改版前 main 逐字相同（鎖月擋、健保眷屬人數先拿掉）', CORE.filter((f) => fnSrc(PC, f) !== fnSrc(BASE, f) || fnSrc(PC, f) === null), []);
    /* 基準固定在改版前 main（384d6eb）；之後 main 又合進別的功能（匯款清單薪資分頁 #324，2026-12-09），要先把它也拿掉才比得到 384d6eb（兩支 strip 互不重疊、可疊加；沒有那一段時 strip-remit-salary 原樣回傳） */
    chk('f 拿掉本段（strip-asof-rotate；之後合進 main 的匯款清單薪資分頁先用 strip-remit-salary 拿掉）＝改版前 main 逐位元組相同（本段以外一個字都沒改）', require('./helpers/strip-asof-rotate')(require('./helpers/strip-remit-salary')(P)) === BASE, true);
  }
}

console.log('\n' + (fail ? '❌' : '✅') + ' 每日重算排程：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
