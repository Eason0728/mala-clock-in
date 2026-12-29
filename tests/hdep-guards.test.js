/* 健保眷屬人數：Codex 2026-12-11 三個擋項的重現與防線（fix/hdep-guards-1211）
 *
 * 規則白話版（這支測試守的事）：
 *   ① 轉換只做一半（只填眷屬、健保費仍是含眷屬合計；或只把健保費改成本人金額、眷屬沒填）＝健保扣款跟上個月已鎖定的數字不同。
 *      2026-11 起鎖定前比「這個月草稿的健保扣款」跟「上個月已鎖定的健保扣款」：不同就擋（health_changed），列出每人上月→本月；
 *      會計看過按確定（送回同一份清單的指紋 confirm_health）才鎖，確定的內容寫進鎖定那筆操作紀錄。上個月沒鎖、上個月沒有健保扣款、上個月沒有這個人＝不比（沒填眷屬的人；有填眷屬的人第二輪起「沒得比」也要確認，見 part5）。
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
const GS = ON_BASE ? MAIN_GS : require('./helpers/strip-fx1223-pay1')(fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8'));   // 2026-12-23 薪資 PAY-1（特休折算備註、x.5 進位）先拿掉再跟 main 比：由 tests/fx1223-pay1.test.js 守
const HTML = ON_BASE ? MAIN_HTML : fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
console.log('受測：' + (ON_BASE ? BASE + '（main，修前）' : '工作目錄') + '；對照：' + BASE);

const H = require('./helpers/payroll-vm');
const YM_PREV = { '2026-12': '2026-11', '2026-11': '2026-10', '2026-10': '2026-09', '2027-01': '2026-12' };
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
  // opt.prevOther：上個月這家店整月已鎖定、但只有別人（E2）的薪資列＝E1 上月沒有薪資列（新進、復職）
  if (opt.prevOther) run.push({ ym: pv, emp_id: 'E2', name: '測試乙', store: 'SSLGF', status: 'final', net: 1 });
  const s = H.load({ payrollSrc: src, today: opt.today || '2027-01-05', data: { master: J(master), run, item,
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
  chk('③a H4 11 月鎖定被擋 health_changed、列「上月 1,000 → 本月扣 500；本月不乘眷屬」（r2：有填眷屬的人 12 月以前一律列）、11 月仍是草稿',
    [fa.ok, fa.error, fa.prev_ym, J(fa.list || []).map((x) => [x.emp_id, x.prev, x.now, x.qty]), /測試甲（E1）：上月 1,000 → 本月扣 500；本月不乘眷屬（主檔健保費（本人）500＋眷屬 1/.test(fa.message || ''), statusOf(a.s, '2026-11')],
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
  const fb3 = b.lock();
  chk('③b H5 11 月轉換只填了眷屬（1,000＋1）→ 11 月不乘＝1,000＝10 月；r2 起有填眷屬的人 12 月以前一律列（nodep），按確定照 1,000 鎖（第一輪是不擋）',
    [b.hl, fb3.error, J(fb3.list || []).map((x) => [x.why, x.prev, x.now]), b.lock({ confirm_health: fb3.sig }).ok], [[null, null, 1000], 'health_changed', [['nodep', 1000, 1000]], true]);
  const c = world(GS, emp({ health_ins: 500 }), '2026-11', 1000);
  chk('③c 11 月只把健保費改成 500、眷屬空白 → 草稿 500、鎖定擋', [c.hl, c.lock().error], [[null, null, 500], 'health_changed']);
  const d = world(GS, emp({ health_ins: 500, health_dep: 1 }), '2026-06');
  chk('③d 更早的月份（2026-06）解鎖重算：500＋1 → 500（不乘）', d.hl, [null, null, 500]);
  const e = world(GS, emp({ health_ins: 500, health_dep: 1 }), '2026-12', 500, { prevDraft: true });
  const fe = e.lock();
  chk('③e H7 11 月還沒鎖（草稿）就直接鎖 12 月：12 月 1,000、上月不是整月已鎖定＝沒得比；r2 起有填眷屬的人沒得比要確認（nocmp），按確定照 1,000 鎖（第一輪是不擋）',
    [e.hl, fe.ok, fe.error, J(fe.list || []).map((x) => [x.why, x.prev, x.now, x.qty, x.rate]), statusOf(e.s, '2026-12')], [[2, 500, 1000], false, 'health_changed', [['nocmp', null, 1000, 2, 500]], ['draft']]);
  chk('③e 按確定 → 12 月鎖成 1,000', [e.lock({ confirm_health: fe.sig }).ok, statusOf(e.s, '2026-12')], [true, ['final']]);
  part5();
}

/* ═════ 第二輪（Codex 2026-12-11 r2）：A 有填眷屬沒得比、B 健保費改了存檔確認、C 指紋綁店月與內容 ═════
 * 規則白話版：
 *   A 有填眷屬（主檔眷屬欄不是空白／0）的人，鎖定時只要「這個月的健保扣款沒有被上月已鎖定的同一個數字證實」就列出確認：
 *     - 2026-12 以前的月份（不乘眷屬）：一律列（不管上月有沒有、是多少）——這些月份算出來的必定只有本人一口，系統無從判斷那個月該不該含眷屬。
 *     - 2026-12 起：上月整月沒鎖、上月沒有這個人、上月健保扣 0 → 列（沒得比）；上月已鎖定且相同 → 不列；不同 → 照原本列。
 *     沒填眷屬的人一律照原本（只在上月已鎖定且不同時列），鎖定回應跟 main 逐位元組相同（④、G7）。
 *   B 員工設定存檔：健保費或眷屬人數這次有改的人，先跳確認框列出結果（眷屬空白＝只扣本人一口）；只改別的欄不問。
 *   C 確認指紋＝店｜月｜每人（工號:種類:上月>本月=口數x本人金額@主檔兩欄），別的店月、別的口數組合用不上。
 * 手算對照（本人金額先取整再乘）：
 *   A1 10 月已鎖、E1 健保 0；11 月主檔 500＋眷屬 1 → 11 月扣 500（不乘）→ 列「本月扣 500；本月不乘眷屬」（Codex r2 ③）
 *   A5 10 月已鎖 1,000；11 月主檔 1,000＋眷屬 1 → 1,000＝上月 → 仍列（不乘眷屬的月份一律列）
 *   A9 11 月已鎖、E1 健保 0；12 月主檔 500＋眷屬 1 → 1,000（2 口 × 500）→ 列「上月沒有可比」
 *   A13 11 月已鎖 1,000；12 月 500＋眷屬 1 → 1,000 → 不列
 *   B1 健保費 1,000 → 500、眷屬空白 → 確認框「健保費 500，眷屬人數空白＝只扣本人一口」 */
function part5() {
  console.log('\n══ A 有填眷屬：沒得比也要確認（Codex r2 ③） ══');
  const dep1 = (ins, d) => emp({ health_ins: ins, health_dep: d === undefined ? 1 : d });
  // [代號, 月份, 主檔, 上月健保（undefined＝E1 上月沒有列）, 選項, 要列的 [why, prev, now] 或 null＝不列]
  const T = [
    ['A1 10 月已鎖、E1 健保扣 0（尚未加保）', '2026-11', dep1(500), 0, {}, ['nodep', null, 500]],
    ['A2 10 月已鎖、E1 沒有薪資列（新進／復職）', '2026-11', dep1(500), undefined, { prevOther: true }, ['nodep', null, 500]],
    ['A3 10 月還沒整月鎖定（草稿）', '2026-11', dep1(500), 1000, { prevDraft: true }, ['nodep', null, 500]],
    ['A4 10 月完全沒有資料', '2026-11', dep1(500), undefined, {}, ['nodep', null, 500]],
    ['A5 10 月已鎖 1,000、11 月 1,000＋眷屬 1 → 1,000（相同也列）', '2026-11', dep1(1000), 1000, {}, ['nodep', 1000, 1000]],
    ['A6 10 月已鎖 1,000、11 月 500＋眷屬 1 → 500', '2026-11', dep1(500), 1000, {}, ['nodep', 1000, 500]],
    ['A7 2026-10 解鎖重鎖、9 月已鎖健保 0（PAY_HCHG_FROM 以前的月份也列）', '2026-10', dep1(500), 0, {}, ['nodep', null, 500]],
    ['A8 11 月主檔健保費 0＋眷屬 1、10 月沒資料 → 扣 0 也列', '2026-11', dep1(0), undefined, {}, ['nodep', null, 0]],
    ['A9 11 月已鎖、E1 健保扣 0；12 月 500＋眷屬 1', '2026-12', dep1(500), 0, {}, ['nocmp', null, 1000]],
    ['A10 11 月已鎖、E1 沒有薪資列；12 月 500＋眷屬 1', '2026-12', dep1(500), undefined, { prevOther: true }, ['nocmp', null, 1000]],
    ['A11 11 月還沒鎖（H7）；12 月 500＋眷屬 1', '2026-12', dep1(500), 500, { prevDraft: true }, ['nocmp', null, 1000]],
    ['A12 11 月完全沒有資料；12 月 500＋眷屬 1', '2026-12', dep1(500), undefined, {}, ['nocmp', null, 1000]],
    ['A13 11 月已鎖 1,000；12 月 500＋眷屬 1＝1,000（相同）→ 不列', '2026-12', dep1(500), 1000, {}, null],
    ['A14 12 月已鎖 1,500；2027-01 500＋眷屬 2＝1,500 → 不列', '2027-01', dep1(500, 2), 1500, { today: '2027-02-05' }, null],
  ];
  for (const [nm, ym, master, prev, opt, want] of T) {
    const w = world(GS, master, ym, prev, opt);
    const f1 = w.lock();
    if (!want) { chk(nm + '：直接鎖定', [f1.ok, f1.error, statusOf(w.s, ym).slice(-1)], [true, undefined, ['final']]); continue; }
    const got = [f1.ok, f1.error, J(f1.list || []).map((x) => [x.emp_id, x.why || 'diff', x.prev, x.now]), statusOf(w.s, ym).slice(-1)];
    chk(nm + '：鎖定擋 health_changed、列 ' + JSON.stringify(want) + '、仍草稿', got, [false, 'health_changed', [['E1'].concat(want)], ['draft']]);
    const f2 = w.lock({ confirm_health: f1.sig });
    const aud = (w.s.__DATA.audit || []).filter((x) => x.action === 'lock').pop() || {};
    chk(nm + '：按確定（同一份指紋）→ 照草稿鎖定、操作紀錄有這位', [f2.ok, statusOf(w.s, ym).slice(-1), /健保扣款.*已確認：.*E1 /.test(aud.reason || '')], [true, ['final'], true]);
  }
  {
    const w = world(GS, dep1(500), '2026-11', 0);
    const m = w.lock().message || '';
    chk('A1 訊息寫明「本月不乘眷屬」、扣多少、主檔兩欄、12 月起才乘、要補扣怎麼做',
      [/測試甲（E1）：本月扣 500；本月不乘眷屬（主檔健保費（本人）500＋眷屬 1，2026-12 起的月份才乘）/.test(m), /回報主管決定怎麼補扣/.test(m)], [true, true]);
    const w9 = world(GS, dep1(500), '2026-12', 0);
    const m9 = w9.lock().message || '';
    chk('A9 訊息寫明「上月沒有已鎖定的健保扣款可比」與口數', /測試甲（E1）：本月扣 1,000（2 口 × 500）；上月沒有已鎖定的健保扣款可比/.test(m9), true);
  }
  // 對照：沒填眷屬（沒鍵、空白、0）在上面每一種「沒得比」情境：鎖定回應、run、item、操作紀錄跟 main 逐位元組相同（A 的新規則只碰有填眷屬的人）
  {
    const P = [['上月已鎖、健保 0', 0, {}], ['上月沒有這個人', undefined, { prevOther: true }], ['上月草稿', 500, { prevDraft: true }], ['上月沒資料', undefined, {}], ['上月已鎖 500（相同）', 500, {}]];
    let n = 0, bad = []; 
    for (const ym of ['2026-10', '2026-11', '2026-12']) for (const [pn, pv, po] of P) for (const d of [undefined, '', 0]) {
      const ms = emp(Object.assign({ health_ins: 500 }, d === undefined ? {} : { health_dep: d }));
      const a = world(GS, ms, ym, pv, po), b = world(MAIN_GS, ms, ym, pv, po);
      const fa = a.lock(), fb = b.lock();
      n++;
      if (!(fa.ok && same(fa, fb) && same(a.s.__DATA.run, b.s.__DATA.run) && same(a.s.__DATA.item, b.s.__DATA.item) && same(a.s.__DATA.audit, b.s.__DATA.audit))) bad.push(ym + ' ' + pn + ' 眷屬=' + JSON.stringify(d));
    }
    chk('A 對照：沒填眷屬（沒鍵／空白／0）× 2026-10～12 × 5 種上月情境（' + n + ' 組）：鎖定回應、run、item、操作紀錄跟 main 逐位元組相同', bad, []);
  }

  console.log('\n══ B 只改健保費、眷屬空白（Codex r2 ①） ══');
  {
    // B0：Codex ① 的情境（11 月已鎖 500、12 月主檔 500＋眷屬空白）在 main 也是直接鎖 500：系統不知道家裡多了眷屬（資料漏填），不是這個 PR 造成
    const a = world(GS, emp({ health_ins: 500 }), '2026-12', 500), b = world(MAIN_GS, emp({ health_ins: 500 }), '2026-12', 500);
    const fa = a.lock(), fb = b.lock();
    chk('B0 反證：11 月已鎖 500、12 月主檔 500（眷屬空白）→ 本版與 main 都直接鎖成 500，回應、run、item、操作紀錄逐位元組相同', [fa.ok, fb.ok, a.hl, same(fa, fb), same(a.s.__DATA.run, b.s.__DATA.run), same(a.s.__DATA.item, b.s.__DATA.item), same(a.s.__DATA.audit, b.s.__DATA.audit)], [true, true, [null, null, 500], true, true, true, true]);
  }
  const sliceHtml = (src, a0, b0) => { const i = src.indexOf(a0); const j = src.indexOf(b0, i); if (i < 0 || j < 0) throw new Error('切不到 ' + a0); return src.slice(i, j + b0.length); };
  let sent = null, asked = [], answer = false;
  const sb = { String, Object, Array, Number, Math, JSON, RegExp, Promise, WeakMap,
    MASTER: [{ emp_id: 'T01', name: '測甲', is_full_time: 'true', base: 30000, health_ins: 1000, active: 'true' },
             { emp_id: 'T02', name: '測乙', is_full_time: 'true', base: 30000, health_ins: 500, health_dep: 1, hdep_v: '500|1', active: 'true' },
             { emp_id: 'T03', name: '測丙', is_full_time: 'false', wage: 200, health_ins: 470, active: 'true' }],
    MASTER_ST: 'S', STORE: 'S', MSYNC_RUN: null, MASTER_WAIT: false, WRITING: 0, readBusy: () => false, syncCurStore: () => 'S',
    loadingStop: () => false, dataStop: () => false, writeFence() {}, toast() {}, renderEmp() { sb.MASTER.forEach((e) => sb.hSnap(e)); },
    confirm: (t) => { asked.push(t); return answer; },
    saveFX: async (btn, label, fn) => fn(), wpost: async (a0, body) => { sent = J(body); return { ok: true, hdep_v: { T02: '500|1' } }; }, SAVE_UNSURE_MSG: '' };
  vm.createContext(sb);
  const fe = (async () => {
    vm.runInContext([sliceHtml(HTML, 'const n=v=>{', '};'), sliceHtml(HTML, 'const nf=v=>', ';'), sliceHtml(HTML, 'function hdepVal(v){', '\n}'),
      HTML.indexOf('const HORIG=new WeakMap();') < 0 ? 'function hSnap(){}' : sliceHtml(HTML, 'const HORIG=new WeakMap();', 'HORIG.set(e,{ins:e.health_ins,dep:e.health_dep}); }'), 'this.hSnap=hSnap;',   // 修前沒有 hSnap：放空函式，照樣跑存檔流程看它問不問
      sliceHtml(HTML, 'async function saveMaster(btn){', '\n  });\n}')].join('\n'), sb);
    chk('B renderEmp 畫每一列時記下讀出時的健保兩欄（hSnap）', /typeof hSnap==='function'&&hSnap\(e\)/.test(sliceHtml(HTML, 'function renderEmp(){', "\n  }).join('');\n}")), true);
    sb.renderEmp();   // 讀出後第一次畫面＝記下 T01 1,000、T02 500＋1、T03 470
    sb.MASTER[0].health_ins = 500;   // B1：只把健保費 1,000 改成 500，眷屬留空
    const r1 = await vm.runInContext('saveMaster', sb)(null);
    chk('B1 健保費 1,000 → 500、眷屬空白：存檔前先問，寫明「眷屬人數空白＝只扣本人一口」；沒改的測乙、測丙不列；按取消不送（修前：直接送出）',
      [asked.length, /測甲（T01）：健保費 500，眷屬人數空白＝只扣本人一口（健保費 1,000 → 500）/.test(asked[0] || ''), /測乙|測丙/.test(asked[0] || ''), r1, sent], [1, true, false, false, null]);
    answer = true; asked = [];
    const r2 = await vm.runInContext('saveMaster', sb)(null);
    chk('B1 按確定 → 送出', [r2 !== false, !!sent && sent.master[0].health_ins], [true, 500]);
    asked = []; sent = null;
    await vm.runInContext('saveMaster', sb)(null);
    chk('B2 存好之後同一頁再存（健保沒再改）→ 不再問', [asked.length, !!sent], [0, true]);
    asked = []; sent = null; sb.MASTER[2].meal_allow = 100;
    await vm.runInContext('saveMaster', sb)(null);
    chk('B3 只改別的欄（餐費）→ 不問', [asked.length, !!sent], [0, true]);
    asked = []; sent = null; sb.MASTER[1].health_ins = 1000;
    await vm.runInContext('saveMaster', sb)(null);
    chk('B4 有眷屬的人健保費 500 → 1,000（眷屬 1 不變）→ 問，列「1,000 × 2 口 ＝ 2,000（健保費 500 → 1,000）」',
      [asked.length, /測乙（T02）：健保費 1,000 × 2 口 ＝ 2,000（健保費 500 → 1,000）/.test(asked[0] || '')], [1, true]);
    asked = []; sent = null; sb.MASTER[1].health_dep = '2';
    await vm.runInContext('saveMaster', sb)(null);
    chk('B5 只改眷屬 1 → 2（健保費仍是上次存的 1,000）→ 問，列「1,000 × 3 口 ＝ 3,000（眷屬 1 → 2）」', [asked.length, /測乙（T02）：健保費 1,000 × 3 口 ＝ 3,000（眷屬 1 → 2）/.test(asked[0] || '')], [1, true]);
    asked = []; sent = null; sb.MASTER[0].health_ins = 700; sb.MASTER[0].health_ins = '500'; sb.MASTER[2].health_dep = '';
    await vm.runInContext('saveMaster', sb)(null);
    chk('B6 改了又改回上次存好的值（500）、或眷屬欄從沒鍵變空白（金額不變）→ 不問', [asked.length, !!sent], [0, true]);
    chk('B7 讀出時的值記在畫面記憶體（WeakMap），不會跟著主檔送到後端變成新欄', JSON.stringify(sent || {}).indexOf('HORIG') < 0 && !Object.keys((sent || { master: [{}] }).master[0]).some((k) => /orig|snap/i.test(k)), true);
  })().catch((e) => { chk('B 前端沙盒', String(e && e.message || e), ''); });

  fe.then(() => {
    console.log('\n══ C 確認指紋綁店月與內容（Codex r2 殘餘） ══');
    const x12 = world(GS, emp({ health_ins: 1000, health_dep: 1 }), '2026-12', 1000), f12 = x12.lock();
    const x01 = world(GS, emp({ health_ins: 1000, health_dep: 1 }), '2027-01', 1000, { today: '2027-02-05' }), f01 = x01.lock();
    chk('C1 12 月與 2027-01 同樣「上月 1,000 → 本月 2,000」：指紋不同（含店、月）', [f12.error, f01.error, f12.sig !== f01.sig, /^SSLGF\|2026-12\|/.test(f12.sig || ''), /^SSLGF\|2027-01\|/.test(f01.sig || '')], ['health_changed', 'health_changed', true, true, true]);
    const r01 = x01.lock({ confirm_health: f12.sig });
    chk('C1 拿 12 月的指紋送 2027-01 → 照擋、仍草稿（修前：放行）', [r01.ok, r01.error, statusOf(x01.s, '2027-01')], [false, 'health_changed', ['draft']]);
    const y = world(GS, emp({ health_ins: 500, health_dep: 3 }), '2026-12', 1000), fy = y.lock();
    const ry = y.lock({ confirm_health: f12.sig });
    chk('C2 同店同月、同樣「1,000 → 2,000」但 4 口 × 500：2 口 × 1,000 的指紋用不上（修前：放行）', [y.hl, fy.error, fy.sig !== f12.sig, ry.ok, ry.error], [[4, 500, 2000], 'health_changed', true, false, 'health_changed']);
    chk('C3 舊格式指紋「E1:1000>2000」→ 照擋', x12.lock({ confirm_health: 'E1:1000>2000' }).error, 'health_changed');
    const runs = [{ ym: '2026-11', emp_id: 'E1', store: 'SSLGF', status: 'final' }, { ym: '2026-12', emp_id: 'E1', store: 'SSLGF', status: 'draft' },
      { ym: '2026-11', emp_id: 'E1', store: 'HQ', status: 'final' }, { ym: '2026-12', emp_id: 'E1', store: 'HQ', status: 'draft' }];
    const items = [];
    ['SSLGF', 'HQ'].forEach((st) => { items.push({ ym: '2026-11', emp_id: 'E1', store: st, item_key: 'health_ins', amount: 1000, source: 'auto' }, { ym: '2026-12', emp_id: 'E1', store: st, item_key: 'health_ins', amount: 2000, qty: 2, rate: 1000, source: 'auto' }); });
    const ss = H.load({ payrollSrc: GS });
    const hsig = (st) => { try { return J(ss.call('payHchgList_', runs, items, '2026-12', st, [])).sig; } catch (e) { return null; } };   // main 沒有這支＝null（照樣記失敗、不中斷）
    const sa = hsig('SSLGF'), sh = hsig('HQ');
    chk('C4 兩家店同一人同樣變動：指紋不同（別店的確認用不上）', [!!sa, !!sh, sa !== sh], [true, true, true]);
    const w5 = world(GS, dep1(500), '2026-11', 0), f5 = w5.lock();
    const w5b = world(GS, dep1(500, 2), '2026-11', 0), f5b = w5b.lock();
    chk('C5 不乘眷屬的月份：同樣扣 500，主檔眷屬 1 與 2 的指紋不同（主檔兩欄進指紋）', [f5.error, f5b.error, f5.sig !== f5b.sig, w5b.lock({ confirm_health: f5.sig }).error], ['health_changed', 'health_changed', true, 'health_changed']);
    part4();
  });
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
    return [same(require('./helpers/bare-run-ver')(a.calc, ym), b.calc), same(a.s.__DATA.run, b.s.__DATA.run), same(a.s.__DATA.item, b.s.__DATA.item), a.hl];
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
