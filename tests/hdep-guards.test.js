/* 健保眷屬人數：Codex 2026-12-11 三個擋項的重現與防線（fix/hdep-guards-1211）
 *
 * 規則白話版（這支測試守的事）：
 *   ① 轉換只做一半（只填眷屬、健保費仍是含眷屬合計；或只把健保費改成本人金額、眷屬沒填）＝健保扣款跟上個月已鎖定的數字不同。
 *      2026-11 起鎖定前比「這個月草稿的健保扣款」跟「上個月已鎖定的健保扣款」：不同就擋（health_changed），列出每人上月→本月；
 *      會計看過按確定（送回同一份清單的指紋 confirm_health）才鎖，確定的內容寫進鎖定那筆操作紀錄。上個月沒鎖、上個月沒有健保扣款、上個月沒有這個人＝不比。
 *      員工設定存檔時：這次新填眷屬人數的人先跳確認框，提醒健保費要填本人一口的金額。
 *   ② 舊分頁覆蓋：主檔讀出時，有填眷屬的人多帶 hdep_v（「健保費|眷屬」）；存檔時健保費、眷屬兩欄跟試算表現值比，
 *      在你讀出之後被別人改過、而你送的又跟現值不同 → 整批不存（master_health_stale），不會存成「舊合計 × 新口數」。
 *   ③ 2026-12 以前的月份不乘眷屬（PAY_HDEP_FROM，主管 2026-12-11 決定「維持12月起」，payHealthDed_ 跟 main 逐字相同）。
 *      轉換後才重算 11 月（本人 500＋眷屬 1 → 只扣 500）＝少扣；不在程式裡乘回去，改由 ① 在 11 月鎖定時擋下（跟 10 月已鎖定的 1,000 比），由會計處理。
 *      11 月沒鎖就跳過去鎖 12 月：12 月跟 11 月比，11 月不是整月已鎖定＝沒有可比的數字 → 不擋（12 月照乘，金額本身正確）。
 *   沒有人填眷屬：任何月份金額跟 main（2026-12-11 合併後改成 cdeeb63＝含 #329 鎖月擋；原本 90d02c7，PR 318 上線版）逐元相同；沒填眷屬的主檔讀寫回應也逐位元組相同。
 *   有填眷屬、2026-11 以前的月份：payCalcOne 整份結果跟 main 逐位元組相同（③ 不乘）。
 *
 * 手算對照（本人金額先取整再乘口數）：
 *   H1 11 月已鎖 1,000；12 月主檔 1,000＋眷屬 1 → 草稿 2,000 → 鎖定擋，列「上月 1,000 → 本月 2,000」
 *   H2 11 月已鎖 1,000；12 月主檔 500＋眷屬空白 → 草稿 500 → 鎖定擋，列「上月 1,000 → 本月 500」
 *   H3 11 月已鎖 1,000；12 月主檔 500＋眷屬 1 → 1,000 → 不擋
 *   H4 主檔 500＋眷屬 1，重算 2026-11 → 500（11 月不乘）；10 月已鎖 1,000 → 鎖定擋，列「上月 1,000 → 本月 500」
 *   H4' 會計按確定 → 11 月鎖成 500；12 月 500＋眷屬 1 → 1,000，跟 11 月 500 不同 → 再擋一次，列「上月 500 → 本月 1,000（2 口 × 500）」
 *   H5 主檔 1,000＋眷屬 1，重算 2026-11 → 1,000（不乘）＝10 月 1,000 → 不擋；12 月 → 2,000 → 擋（同 H1）
 *   H7 11 月還沒鎖（草稿）、主檔 500＋眷屬 1、直接鎖 12 月 → 1,000、沒有可比的上月 → 不擋
 *   H6 舊分頁 B（讀出時 1,000、沒眷屬）在 A 存 500＋1 之後存 → 不存，試算表仍是 500＋1（12 月扣 1,000）
 *
 * 用法：node tests/hdep-guards.test.js
 *       HG_SRC=base node tests/hdep-guards.test.js → 拿 main（HG_BASE，預設 90d02c7）的 Payroll.gs／payroll.html 跑同一組斷言（修前重現用，預期擋項那幾條失敗）
 * 假人一律代號，沒有真實姓名、沒有真實薪資。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const fails = [];
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++; else { fail++; fails.push(n.split('：')[0]); }
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};
const J = (x) => JSON.parse(JSON.stringify(x));
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const git = (args) => { try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); } catch (e) { return null; } };
const BASE = process.env.HG_BASE || 'cdeeb63';   // 2026-12-11 合進 main cdeeb63（含 #329 鎖月擋、#330、#331）後，對照基準改成那一版（原本 90d02c7）
const MAIN_GS = git(['show', BASE + ':apps-script/Payroll.gs']), MAIN_HTML = git(['show', BASE + ':payroll.html']);
if (!MAIN_GS || !MAIN_HTML) { console.log('✗ 讀不到 ' + BASE + ' 的 Payroll.gs／payroll.html（不跳過，跳過會假綠燈）'); console.log('\n❌ 0 過、1 失敗'); process.exit(1); }
const ON_BASE = process.env.HG_SRC === 'base';
const GS = ON_BASE ? MAIN_GS : fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const HTML = ON_BASE ? MAIN_HTML : fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
console.log('受測：' + (ON_BASE ? BASE + '（main，修前）' : '工作目錄') + '；對照：' + BASE);

const H = require('./helpers/payroll-vm');
const YM_PREV = { '2026-12': '2026-11', '2026-11': '2026-10', '2027-01': '2026-12' };
/* 一家店（SSLGF）一個月：主檔、上個月已鎖定的 run＋健保明細、本月紅字天數。先算草稿（handlePayrollCalc）再鎖定。 */
const world = (src, master, ym, prevHealth, opt) => {
  opt = opt || {};
  const pv = YM_PREV[ym];
  const run = [], item = [];
  if (prevHealth !== undefined) {
    run.push({ ym: pv, emp_id: 'E1', name: '測試甲', store: 'SSLGF', status: opt.prevDraft ? 'draft' : 'final', net: 1 });
    if (prevHealth) item.push({ ym: pv, emp_id: 'E1', store: 'SSLGF', item_key: 'health_ins', item_label: '健保費', item_type: 'deduction', qty: '', rate: '', amount: prevHealth, source: 'auto' });
    if (opt.prevManual) item.push({ ym: pv, emp_id: 'E1', store: 'SSLGF', item_key: 'health_ins', item_label: '健保費調整', item_type: 'deduction', qty: '', rate: '', amount: opt.prevManual, source: 'manual' });
  }
  const s = H.load({ payrollSrc: src, today: '2027-01-05', data: { master: J(master), run, item,
    holiday: [{ ym: ym, store: '', red_days: 9, dates: '' }] } });
  vm.runInContext("CONFIG.ADMIN_KEY = 'k';", s);
  const calc = J(s.call('handlePayrollCalc', { admin_key: 'k', ym: ym, store: 'SSLGF' }));
  const r = (calc.results || []).find((x) => x.emp_id === 'E1');
  const hl = r && r.ded.find((x) => x.item_key === 'health_ins');
  // 每次鎖定＝Apps Script 一次新的執行：全域旗標 PAY_SF_READ_BAD（班表查不到放行用，記這次執行的缺頁／讀失敗）要清掉；
  // 沙盒跨呼叫會留著上一次的旗標（合 #329 後鎖月擋會讀 xmap，第二次鎖定會被上一次留下的 missing|xmap 誤擋成 sched_missing）
  const lock = (extra) => J((vm.runInContext('PAY_SF_READ_BAD = {};', s), s.call('PAYROLL_HANDLERS.payroll_finalize', Object.assign({ admin_key: 'k', store: 'SSLGF', ym: ym, lock: true, operator: '測試' }, extra || {}))));
  return { s, calc, hl: hl ? [hl.qty, hl.rate, hl.amount] : null, net: r ? r.net : null, lock };
};
const emp = (o) => [Object.assign(H.ftEmp({ emp_id: 'E1', name: '測試甲' }), o)];
const statusOf = (s, ym) => (s.__DATA.run || []).filter((x) => x.ym === ym).map((x) => x.status);

/* ═════ 擋項① 轉換只存一欄 ═════ */
console.log('══ 擋項① 轉換只做一半 ══');
{
  const a = world(GS, emp({ health_ins: 1000, health_dep: 1 }), '2026-12', 1000);
  const fa = a.lock();
  chk('①a H1 只填眷屬 1、健保費仍 1,000：草稿 2,000（2 口 × 1,000）', a.hl, [2, 1000, 2000]);
  chk('①a H1 鎖定被擋 health_changed、列「上月 1,000 → 本月 2,000」、這個月仍是草稿（修前：直接鎖成 2,000）',
    [fa.ok, fa.error, J(fa.list || []).map((x) => [x.emp_id, x.prev, x.now]), statusOf(a.s, '2026-12')], [false, 'health_changed', [['E1', 1000, 2000]], ['draft']]);
  chk('①a 訊息講清楚兩欄都要改', /健保費（本人）.*眷屬人數|眷屬人數.*健保費（本人）/.test(fa.message || '') && /測試甲（E1）：上月 1,000 → 本月 2,000/.test(fa.message || ''), true);
  const fa2 = a.lock({ confirm_health: 'E1:1000>1500' });
  chk('①a 送錯的確認指紋（不是這份清單）→ 照擋', [fa2.ok, fa2.error], [false, 'health_changed']);
  const fa3 = a.lock({ confirm_health: fa.sig });
  const aud = (a.s.__DATA.audit || []).filter((x) => x.action === 'lock').pop() || {};
  chk('①a 會計看過按確定（送回同一份指紋）→ 鎖定、操作紀錄寫明確認了哪幾位', [fa3.ok, statusOf(a.s, '2026-12'), /健保扣款跟上月不同已確認：E1 1000→2000/.test(aud.reason || '')], [true, ['final'], true]);

  const b = world(GS, emp({ health_ins: 500 }), '2026-12', 1000);
  const fb = b.lock();
  chk('①b H2 只把健保費改成 500、眷屬空白：草稿 500；鎖定被擋、列「上月 1,000 → 本月 500」（修前：直接鎖成 500）',
    [b.hl, fb.ok, fb.error, J(fb.list || []).map((x) => [x.emp_id, x.prev, x.now])], [[null, null, 500], false, 'health_changed', [['E1', 1000, 500]]]);

  const c = world(GS, emp({ health_ins: 500, health_dep: 1 }), '2026-12', 1000);
  chk('①c H3 對照：500＋眷屬 1＝1,000，跟上月相同 → 不擋、鎖定成功', [c.hl, c.lock().ok], [[2, 500, 1000], true]);
  const d = world(GS, emp({ health_ins: 500 }), '2026-12', 1000, { prevDraft: true });
  chk('①d 上個月還沒鎖（草稿）＝沒有可比的數字 → 不擋', d.lock().ok, true);
  const e = world(GS, emp({ health_ins: 500 }), '2026-12', 0);
  chk('①e 上個月沒有健保扣款（新加保）→ 不擋', e.lock().ok, true);
  const f = world(GS, emp({ health_ins: 1000 }), '2026-12', 1000, { prevManual: -500 });
  chk('①f 上個月另有手動「健保費調整」−500：只比主檔算出來的那列（1,000＝1,000）→ 不擋', f.lock().ok, true);
  const g = world(GS, emp({ health_ins: 1200 }), '2026-12', 1000);
  const fg = g.lock();
  chk('①g 沒填眷屬、健保費 1,000 → 1,200（投保級距調整）：一樣要確認一次（金額不變，只多一步確認）', [g.hl, fg.error, g.lock({ confirm_health: fg.sig }).ok], [[null, null, 1200], 'health_changed', true]);

  // 員工設定存檔：這次新填眷屬人數的人（讀出時沒有 hdep_v）先跳確認框
  const sliceHtml = (src, a0, b0) => { const i = src.indexOf(a0); const j = src.indexOf(b0, i); if (i < 0 || j < 0) throw new Error('切不到 ' + a0); return src.slice(i, j + b0.length); };
  let sent = null, asked = [], answer = false;
  const sb = { String, Object, Array, Number, Math, JSON, RegExp, Promise,
    MASTER: [{ emp_id: 'T01', name: '測甲', is_full_time: 'true', base: 30000, health_ins: 1000, health_dep: '1', active: 'true' },
             { emp_id: 'T02', name: '測乙', is_full_time: 'true', base: 30000, health_ins: 500, health_dep: 1, hdep_v: '500|1', active: 'true' },
             { emp_id: 'T03', name: '測丙', is_full_time: 'false', wage: 200, health_ins: 470, active: 'true' }],
    MASTER_ST: 'S', STORE: 'S', MSYNC_RUN: null, MASTER_WAIT: false, WRITING: 0, readBusy: () => false, syncCurStore: () => 'S',
    loadingStop: () => false, dataStop: () => false, writeFence() {}, toast() {}, renderEmp() {},
    confirm: (t) => { asked.push(t); return answer; },
    saveFX: async (btn, label, fn) => fn(), wpost: async (a0, body) => { sent = J(body); return { ok: true, hdep_v: { T01: '1000|1', T02: '500|1' } }; }, SAVE_UNSURE_MSG: '' };
  vm.createContext(sb);
  vm.runInContext([sliceHtml(HTML, 'const n=v=>{', '};'), sliceHtml(HTML, 'const nf=v=>', ';'), sliceHtml(HTML, 'function hdepVal(v){', '\n}'), sliceHtml(HTML, 'async function saveMaster(btn){', '\n  });\n}')].join('\n'), sb);
  (async () => {
    const r1 = await vm.runInContext('saveMaster', sb)(null);
    chk('①h 存檔：測甲這次新填眷屬 1、健保費 1,000 → 先問「健保費要填本人一口」、列 1,000 × 2 口 ＝ 2,000；按取消不送（修前：直接送出）',
      [asked.length, /本人一口/.test(asked[0] || ''), /測甲（T01）：健保費 1,000 × 2 口 ＝ 2,000/.test(asked[0] || ''), /測乙/.test(asked[0] || ''), r1, sent], [1, true, true, false, false, null]);
    answer = true; asked = [];
    const r2 = await vm.runInContext('saveMaster', sb)(null);
    chk('①h 按確定 → 送出；存好後照回應更新 hdep_v，同一頁再存不再問', [r2 !== false, !!sent, sb.MASTER[0].hdep_v, sb.MASTER[2].hdep_v === undefined], [true, true, '1000|1', true]);
    asked = []; sent = null;
    await vm.runInContext('saveMaster', sb)(null);
    chk('①h 再存一次：不再跳確認框', [asked.length, !!sent], [0, true]);
    part2();
  })().catch((e) => { chk('①h 前端沙盒', String(e && e.message || e), ''); part2(); });
}

/* ═════ 擋項② 舊分頁把轉換弄壞 ═════ */
function part2() {
  console.log('\n══ 擋項② 同一位會計兩個分頁 ══');
  const { createSpreadsheet } = require('./helpers/sheets-like');
  const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
  const mk = (src, ss) => {
    const sb = { console: { log() {}, error() {}, warn() {} }, Logger: { log() {} },
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
      CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
      PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
      Utilities: { formatDate: (d) => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10) },
      SpreadsheetApp: { flush() {} } };
    vm.createContext(sb);
    vm.runInContext(C + '\n' + src, sb, { filename: 'gs' });
    sb.SpreadsheetApp.getActive = () => ss; sb.SpreadsheetApp.openById = () => ss; sb.__SS = ss;
    vm.runInContext(`getSS = function () { return __SS; }; CONFIG.ADMIN_KEY = 'k'; nowTaipeiIso = function () { return '2026-12-11T09:00:00+08:00'; }; currentYmTaipei = function () { return '2026-12'; };`, sb);
    return (n) => vm.runInContext(n, sb);
  };
  const OLD27 = ['emp_id', 'name', 'is_full_time', 'wage', 'base', 'ot_rate', 'skill_allow', 'night_allow', 'mgr_allow', 'editor_allow', 'attend_cap', 'labor_ins', 'health_ins', 'group_ins',
    'pension', 'dormitory', 'hire_date', 'leave_date', 'active', 'updated_at', 'meal_allow', 'store', 'gap_rate', 'co_labor', 'co_health', 'co_pension', 'yearend_months'];
  const seed = () => {
    const ss = createSpreadsheet({ defaultMaxCols: 27 });
    ss.seed('payroll_master', [OLD27,
      ['A01', '甲君', 'true', 0, 30000, 0, 2000, 0, 0, 0, 3000, 700, 1000, 0, 1800, 0, '2020-01-01', '', 'true', '', 0, 'SSLGF', 0, 0, 0, 0, ''],
      ['A02', '乙君', 'false', 200, 0, 0, 0, 0, 0, 0, 0, 0, 470, 0, 0, 0, '2026-10-01', '', 'true', '', 0, 'SSLGF', 0, 0, 0, 0, '']]);
    return ss;
  };
  const GET = (F) => J(F('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' }));
  const SET = (F, m) => J(F('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: m }));
  const pair = (F) => { const a = GET(F).master[0]; return [a.health_ins, a.health_dep === undefined ? '' : a.health_dep]; };
  const dec = (ins, dep) => { const x = J(H.load({ payrollSrc: GS }).call('payCalcOne', H.ftEmp({ health_ins: ins, health_dep: dep }), '2026-12', H.baseAtt({ hours: 176 }), H.cfg, 9)); return x.ded.find((y) => y.item_key === 'health_ins').amount; };
  const applyTok = (rows, r) => { if (r && r.hdep_v) rows.forEach((e) => { const t = r.hdep_v[e.emp_id]; if (t) e.hdep_v = t; else delete e.hdep_v; }); return rows; };
  {
    const F = mk(GS, seed());
    const tabA = GET(F).master, tabB = GET(F).master;
    tabA[0].health_ins = 500; tabA[0].health_dep = 1;
    const ra = SET(F, tabA);
    tabB[0].meal_allow = 100;
    const rb = SET(F, tabB);
    const p = pair(F);
    chk('②a H6 A 存 500＋眷屬 1 成功；B（舊分頁，1,000、沒眷屬）只改餐費再存 → 擋 master_health_stale、點名 A01',
      [ra.ok, rb.ok, rb.error, rb.cells], [true, false, 'master_health_stale', ['A01']]);
    chk('②a 試算表仍是 500＋眷屬 1、12 月扣 1,000（修前：變成 1,000＋眷屬 1＝扣 2,000）', [p, dec(p[0], p[1])], [[500, 1], 1000]);
    const fresh = GET(F).master; fresh[0].meal_allow = 100;
    chk('②b 重新載入後再存 → 成功，500＋眷屬 1 不變', [SET(F, fresh).ok, pair(F)], [true, [500, 1]]);
  }
  {
    const F = mk(GS, seed());
    const tab = GET(F).master;
    tab[0].health_ins = 500; tab[0].health_dep = 1;
    const r1 = SET(F, tab); applyTok(tab, r1);
    tab[0].health_dep = 2;
    const r2 = SET(F, tab);
    chk('②c 同一頁連存兩次（存好後照回應的 hdep_v 更新）：第二次改眷屬 2 → 成功', [r1.ok, r2.ok, pair(F)], [true, true, [500, 2]]);
  }
  {
    const F = mk(GS, seed());
    const t0 = GET(F).master; t0[0].health_ins = 500; t0[0].health_dep = 1; SET(F, t0);
    const tabA = GET(F).master, tabB = GET(F).master;
    chk('②d 讀出有眷屬的人帶 hdep_v「500|1」、沒眷屬的人不帶', [tabA[0].hdep_v, 'hdep_v' in tabA[1]], ['500|1', false]);
    tabA[0].health_dep = 2; SET(F, tabA);
    tabB[1].meal_allow = 50;
    const rb = SET(F, tabB);
    chk('②d B 讀出時 500＋1，A 改成 500＋2 後 B 存 → 擋，眷屬仍 2（修前：B 把眷屬改回 1）', [rb.ok, rb.error, pair(F)], [false, 'master_health_stale', [500, 2]]);
    const tabC = GET(F).master; tabC[1].meal_allow = 60;
    const rc = SET(F, tabC);
    const raw = F('payRead')('master').map((x) => 'hdep_v' in x);
    chk('②e 沒動到健保的正常存檔 → 成功；hdep_v 不會寫進試算表', [rc.ok, raw], [true, [false, false]]);
    const old = GET(F).master.map((x) => { const o = Object.assign({}, x); delete o.health_dep; delete o.hdep_v; return o; });
    chk('②f 舊版畫面（不帶眷屬鍵、不帶 hdep_v）健保費沒改 → 照舊保留眷屬', [SET(F, old).ok, pair(F)], [true, [500, 2]]);
    const old2 = GET(F).master.map((x) => { const o = Object.assign({}, x); delete o.health_dep; delete o.hdep_v; return o; }); old2[0].health_ins = 1000;
    chk('②g 舊版畫面（不帶眷屬鍵）把健保費改成 1,000 → 擋（不會存成 1,000 × 3 口）', [SET(F, old2).error, pair(F)], ['master_health_stale', [500, 2]]);
  }
  part3();
}

/* ═════ 擋項③ 轉換後重算 2026-11（主管 2026-12-11「維持12月起」：11 月以前不乘，由 ① 擋） ═════ */
function part3() {
  console.log('\n══ 擋項③ 轉換後重算 12 月以前的月份（不乘眷屬，由鎖定前比對擋下） ══');
  const a = world(GS, emp({ health_ins: 500, health_dep: 1 }), '2026-11', 1000);
  const fa = a.lock();
  chk('③a H4 主檔 500＋眷屬 1，重算 2026-11 → 500（11 月不乘，跟 main 相同）', a.hl, [null, null, 500]);
  chk('③a H4 11 月鎖定被擋 health_changed、列「上月 1,000 → 本月 500」、11 月仍是草稿',
    [fa.ok, fa.error, fa.prev_ym, J(fa.list || []).map((x) => [x.emp_id, x.prev, x.now, x.qty]), /測試甲（E1）：上月 1,000 → 本月 500\n/.test(fa.message || ''), statusOf(a.s, '2026-11')],
    [false, 'health_changed', '2026-10', [['E1', 1000, 500, null]], true, ['draft']]);
  const fa2 = a.lock({ confirm_health: fa.sig });
  const aud = (a.s.__DATA.audit || []).filter((x) => x.action === 'lock').pop() || {};
  chk('③a 會計按確定 → 11 月照草稿鎖成 500（程式不改金額）、操作紀錄寫「E1 1000→500」', [fa2.ok, statusOf(a.s, '2026-11'), /健保扣款跟上月不同已確認：E1 1000→500/.test(aud.reason || '')], [true, ['final'], true]);
  const a12 = world(GS, emp({ health_ins: 500, health_dep: 1 }), '2026-12', 500);
  const fa12 = a12.lock();
  chk('③a H4\' 接著 12 月：500＋眷屬 1 → 1,000，跟 11 月已鎖的 500 不同 → 再擋一次、列「上月 500 → 本月 1,000（2 口 × 500）」',
    [a12.hl, fa12.error, J(fa12.list || []).map((x) => [x.prev, x.now, x.qty, x.rate]), /上月 500 → 本月 1,000（2 口 × 500）/.test(fa12.message || '')],
    [[2, 500, 1000], 'health_changed', [[500, 1000, 2, 500]], true]);
  const b = world(GS, emp({ health_ins: 1000, health_dep: 1 }), '2026-11', 1000);
  chk('③b H5 11 月轉換只填了眷屬（1,000＋1）→ 11 月不乘＝1,000＝10 月 → 不擋（多扣要到 12 月才出現，由 ①a 擋）', [b.hl, b.lock().ok], [[null, null, 1000], true]);
  const c = world(GS, emp({ health_ins: 500 }), '2026-11', 1000);
  chk('③c 11 月只把健保費改成 500、眷屬空白 → 草稿 500、鎖定擋', [c.hl, c.lock().error], [[null, null, 500], 'health_changed']);
  const d = world(GS, emp({ health_ins: 500, health_dep: 1 }), '2026-06');
  chk('③d 更早的月份（2026-06）解鎖重算：500＋1 → 500（不乘）', d.hl, [null, null, 500]);
  const e = world(GS, emp({ health_ins: 500, health_dep: 1 }), '2026-12', 500, { prevDraft: true });
  const fe = e.lock();
  chk('③e H7 11 月還沒鎖（草稿）就直接鎖 12 月：12 月 1,000、上月不是整月已鎖定＝沒有可比的數字 → 不擋、鎖定成功', [e.hl, fe.ok, fe.error, statusOf(e.s, '2026-12')], [[2, 500, 1000], true, undefined, ['final']]);
  part4();
}

/* ═════ 對照：沒人填眷屬 → 金額跟 main 逐元相同 ═════ */
function part4() {
  console.log('\n══ 對照：沒人填眷屬，金額跟 ' + BASE + ' 逐元相同 ══');
  let seed = parseInt(process.env.HG_SEED || '20261211', 10);
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const SN = H.load({ payrollSrc: GS }), SB = H.load({ payrollSrc: MAIN_GS });
  const NODEP = [undefined, '', 0, '0', null, ' '];
  let n = 0, bad = 0; const ex = [];
  for (let i = 0; i < 3000; i++) {
    const ft = rnd() < 0.7, ym = pick(['2026-06', '2026-10', '2026-11', '2026-12', '2027-01', '2027-03']);
    const dep = pick(NODEP);
    const e = (ft ? H.ftEmp : H.ptEmp)(Object.assign({ health_ins: pick([0, '', 470, 500, 443.4, 443.5, 1000, -500, '826']), labor_ins: pick([0, 700]),
      hire_date: pick(['2020-01-01', ym + '-16', ym + '-01']), leave_date: rnd() < 0.1 ? ym + '-20' : '' }, dep === undefined ? {} : { health_dep: dep }));
    const att = H.baseAtt({ hours: pick([0, 88, 176, 190]), personal_h: pick([0, 0, 8]), sick_h: pick([0, 0, 4]) });
    const a = J(SN.call('payCalcOne', J(e), ym, J(att), H.cfg, 9)), b = J(SB.call('payCalcOne', J(e), ym, J(att), H.cfg, 9));
    n++; if (!same(a, b)) { bad++; if (ex.length < 3) ex.push([ym, e.health_ins, dep, a.net, b.net]); }
  }
  chk('④a payCalcOne 隨機 ' + n + ' 組（沒鍵／空白／0／「0」／null；2026-06～2027-03；正職、計時、月中到離職）：整份結果跟 main 逐位元組相同（不同 ' + bad + '）' + (ex.length ? ' 例：' + JSON.stringify(ex) : ''), bad, 0);
  const chain = (ym, ins, prev) => {
    const a = world(GS, emp({ health_ins: ins }), ym, prev), b = world(MAIN_GS, emp({ health_ins: ins }), ym, prev);
    return [same(a.calc, b.calc), same(a.s.__DATA.run, b.s.__DATA.run), same(a.s.__DATA.item, b.s.__DATA.item), a.hl];
  };
  chk('④b 整條鏈（算草稿）2026-12、健保 1,000、沒眷屬欄：回應、run、item 跟 main 相同', chain('2026-12', 1000, 1000), [true, true, true, [null, null, 1000]]);
  chk('④c 整條鏈 2026-11、健保 470：相同', chain('2026-11', 470, 470), [true, true, true, [null, null, 470]]);
  {
    const a = world(GS, emp({ health_ins: 1000 }), '2026-12', 1000), b = world(MAIN_GS, emp({ health_ins: 1000 }), '2026-12', 1000);
    const fa = a.lock(), fb = b.lock();
    chk('④d 健保跟上月相同（沒眷屬）→ 鎖定回應、run、item、操作紀錄跟 main 逐位元組相同', [fa.ok, same(fa, fb), same(a.s.__DATA.run, b.s.__DATA.run), same(a.s.__DATA.item, b.s.__DATA.item), same(a.s.__DATA.audit, b.s.__DATA.audit)], [true, true, true, true, true]);
  }
  {
    // ④e 有填眷屬（1～3、試算表髒值「5」「-1」「1.0」）、2026-11 以前的月份：payCalcOne 整份結果跟 main 逐位元組相同（③ 維持12月起，不乘）
    let n2 = 0, bad2 = 0; const ex2 = [];
    for (let i = 0; i < 3000; i++) {
      const ft = rnd() < 0.7, ym = pick(['2026-01', '2026-06', '2026-09', '2026-10', '2026-11']);
      const dep = pick([1, 2, 3, '1', '3', '５', '5', -1, '1.0', 4]);
      const e = (ft ? H.ftEmp : H.ptEmp)({ health_ins: pick([0, '', 470, 500, 443.4, 443.5, 1000, -500, '826']), labor_ins: pick([0, 700]), health_dep: dep,
        hire_date: pick(['2020-01-01', ym + '-16', ym + '-01']), leave_date: rnd() < 0.1 ? ym + '-20' : '' });
      const att = H.baseAtt({ hours: pick([0, 88, 176, 190]), personal_h: pick([0, 0, 8]), sick_h: pick([0, 0, 4]) });
      const a = J(SN.call('payCalcOne', J(e), ym, J(att), H.cfg, 9)), b = J(SB.call('payCalcOne', J(e), ym, J(att), H.cfg, 9));
      n2++; if (!same(a, b)) { bad2++; if (ex2.length < 3) ex2.push([ym, e.health_ins, dep, a.net, b.net]); }
    }
    chk('④e payCalcOne 隨機 ' + n2 + ' 組（有填眷屬 1～3／髒值；2026-01～2026-11）：整份結果跟 main 逐位元組相同（不同 ' + bad2 + '）' + (ex2.length ? ' 例：' + JSON.stringify(ex2) : ''), bad2, 0);
    const a = world(GS, emp({ health_ins: 500, health_dep: 1 }), '2026-11', 1000), b = world(MAIN_GS, emp({ health_ins: 500, health_dep: 1 }), '2026-11', 1000);
    chk('④f 整條鏈（算草稿）2026-11、500＋眷屬 1：回應、run、item 跟 main 相同（都是 500）', [same(a.calc, b.calc), same(a.s.__DATA.run, b.s.__DATA.run), same(a.s.__DATA.item, b.s.__DATA.item), a.hl], [true, true, true, [null, null, 500]]);
  }
  console.log(`\n${fail ? '❌' : '✅'} ${pass} 過、${fail} 失敗` + (fail ? '：' + fails.join('；') : ''));
  process.exit(fail ? 1 : 0);
}
