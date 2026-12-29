/* 薪酬頁改版（2026-12-16，只改畫面）的守門測試。不開瀏覽器，抓 payroll.html 的原始碼與純函式出來跑。
 *  (a) 改版前主線（134ce99）所有 p.hint 說明原文、note warn 操作警告，改版後一個字都還在
 *  (b) 改版前所有 onclick／onchange 用到的函式名，改版後函式都還在、而且還有人叫得到（入口）
 *  (c) 改版前員工設定每個欄位（EF 的每個鍵、編號、正職、在職），改版後的編輯欄都還有；而且每個人的欄位集合跟改版前一模一樣
 *  (d) stepStates：每一格的狀態字（算不出來＝「—」）
 *  (e) 握手：舊殼（沒回 steps）不畫進度條；新殼回 steps 才畫；獨立網址不畫；來源、origin 不對的訊息不理；點進度條只送 dzy-payroll-go
 *  (f) 不更動送出內容：renderEmp 的輸出沒有 onclick（事件走委派）、欄位 onchange 與改版前逐字相同
 * 全部虛構資料（測試一…）。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'payroll-hints-134ce99.json'), 'utf8'));
let pass = 0, fail = 0;
const ok = (c, n, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra).slice(0, 400))); };
const eq = (g, w, n) => ok(JSON.stringify(g) === JSON.stringify(w), n, { got: g, want: w });

/* 改版前的主線檔：優先用 git（釘死 134ce99），拿不到（淺層複製）就只用 fixtures 裡抄下來的原文 */
let OLD = null;
try { OLD = cp.execFileSync('git', ['show', '134ce99:payroll.html'], { cwd: path.join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }); } catch (e) { OLD = null; }
console.log(OLD ? '（用 git 取得 134ce99 的 payroll.html）' : '（git 裡沒有 134ce99，改用 tests/fixtures/payroll-hints-134ce99.json；(b)(c) 的對照用不了、跳過）');

const slice = (src, a, b) => { const i = src.indexOf(a); if (i < 0) throw new Error('找不到 ' + a); const j = src.indexOf(b, i); if (j < 0) throw new Error('找不到結尾 ' + b); return src.slice(i, j + b.length); };
const decode = (s) => s;

/* ══ (a) 說明原文 ══ */
console.log('\n══ (a) 說明原文一個字都沒少 ══');
{
  const newHints = [...H.matchAll(/<p class="hint"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => m[1]);
  const newNotes = [...H.matchAll(/<div class="note warn"[^>]*>([\s\S]*?)<\/div>/g)].map((m) => m[1]);
  /* 刻意改寫的說明（只列規格要求改的那幾句）：2026-12-22 趨勢圖加了斜線／灰色圖例，原句「灰色柱＝該月尚未結算」不準，改由圖例說明。 */
  /* 2026-12-22 集團總覽的欄名「人事總成本」改「本店付出」（那一欄沒有加減跨店支援），說明跟著改。 */
  /* 2026-12-29 員工設定的新人說明改成現況（開薪資頁依同仁名單自動帶入；「從打卡名冊建立」平常不要按）。 */
  const REWORDED = {
    '第一次或有新人時按「<b>從打卡名冊建立</b>」——會用打卡系統的名冊自動帶出同仁（含正確員工編號，對得上工時），欄位先給空白／0，你再逐一填上金額後按「儲存主檔」。已存在的人不會被覆蓋。':
    '新人不用自己建：打開這家店的薪資頁時，會依同仁名單自動帶入（金額留空）。沒帶入的，在上面「同仁名單 N 人／薪資主檔 M 人」那一行按「<b>看清單 ›</b>」，到「① 新人」按「<b>帶入</b>」。帶入後點那位同仁，填好金額按「<b>儲存</b>」。<br>「從打卡名冊建立」平常不要按：打卡名冊裡還沒在這家店主檔的人會全部加進來，連來支援的別店同仁也算，同一個人可能領兩份薪水。',
    '資料取自各月已計算的薪資結果，不需另外輸入。灰色柱＝該月尚未結算。': '資料取自各月已計算的薪資結果，不需另外輸入。',
    '各門市當月人事成本並列與合計。口徑與人事成本分類一致：薪資費用＝應收−(請假扣款＋不足倒扣)，加上公司負擔＝人事總成本。': '各門市當月人事成本並列與合計。薪資費用＝應收−(請假扣款＋不足倒扣)，算法與人事成本分類一致。本店付出＝薪資費用＋公司負擔，未含跨店支援；2026 年 11 月起，含支援加減的數字請看儀表板。' };
  const lostH = FIX.hints.map((h) => REWORDED[h] || h).filter((h) => newHints.indexOf(h) < 0);
  ok(FIX.hints.length >= 24, '抄下來的原文有 ' + FIX.hints.length + ' 段 p.hint');
  eq(lostH.map((h) => h.slice(0, 30)), [], '改版前每一段 p.hint 原文（含 <b> 標記）在改版後都還在');
  const lostN = FIX.notes_warn.filter((h) => newNotes.indexOf(h) < 0);
  eq(lostN.map((h) => h.slice(0, 30)), [], '操作警告（note warn）原文都還在原位');
  if (OLD) {
    const oldH = [...OLD.matchAll(/<p class="hint"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => m[1]);
    eq(oldH, FIX.hints, 'fixtures 抄的原文跟 git 134ce99 一致');
  }
  // 有收起來的說明：短提示要有，原文在 .hint-full 裡（程式搬元素，不改字）
  ok(/function hintCollapse\(\)/.test(H) && /hint-full/.test(H) && /怎麼算的 ›/.test(H), '有「怎麼算的 ›」收合程式');
  ok((H.match(/data-short="/g) || []).length >= 15, '長說明都有一行短提示（data-short）');
  // 月中試算黃框：原文收進展開，字沒改
  ok(H.includes('正職本薪與津貼照已過天數折算，加班、扣款、計時時數只算主管已核定的。整個月過完後自動改成整月數字，才能鎖定。'), '月中試算原文收在展開裡');
  ok(/asof-line/.test(H) && /asofToggle\(this\)/.test(H), '月中試算改成一行＋怎麼算的');
}

/* ══ (b) 函式入口 ══ */
console.log('\n══ (b) 改版前 onclick／onchange 用到的函式，改版後都還在 ══');
if (OLD) {
  const names = (src) => {
    const out = new Set();
    for (const m of src.matchAll(/\bon(?:click|change|input)\s*=\s*"((?:[^"\\]|\\.)*)"/g)) {
      const body = m[1].replace(/\$\{[^}]*\}/g, '0');
      for (const f of body.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) out.add(f[2]);
    }
    return out;
  };
  const SKIP = new Set(['if', 'function', 'confirm', 'alert', 'prompt', 'Number', 'String', 'parseFloat', 'parseInt', 'Event', 'event', 'n', 'this', 'setTimeout', 'JSON', 'Math']);
  const oldN = [...names(OLD)].filter((x) => !SKIP.has(x));
  const defined = (x) => new RegExp('(?:async\\s+)?function\\s+' + x.replace('$', '\\$') + '\\s*\\(|(?:const|let|var)\\s+' + x.replace('$', '\\$') + '\\s*=').test(H);
  const callCount = (x) => (H.match(new RegExp('(?<![\\w$.])' + x.replace('$', '\\$') + '\\s*\\(', 'g')) || []).length;
  const miss = oldN.filter((x) => !defined(x));
  eq(miss, [], '改版前 handler 叫到的函式（共 ' + oldN.length + ' 個）改版後都還有定義');
  // 入口＝除了函式自己的定義，還有地方叫它（onclick 或別的程式）
  const orphan = oldN.filter((x) => callCount(x) < 2);
  eq(orphan, [], '每個函式除了定義，還有地方叫得到（沒有變成孤兒）');
  ok(oldN.indexOf('saveMaster') >= 0 && callCount('saveMaster') >= 2, 'saveMaster（原「儲存主檔」鈕）仍被「儲存」叫到');
} else ok(true, '（沒有 git 134ce99，跳過）');

/* ══ (c) 員工設定欄位 ══ */
console.log('\n══ (c) 員工設定：每個欄位編輯欄都還有 ══');
function renderEmpHtml(src, master, extra) {
  let cap = '';
  const sb = Object.assign({
    String, Object, Array, Number, Math, JSON, RegExp, MASTER: master, ATT: {}, CFG: {}, HAS_CLOCK: true,
    isFT: (e) => String(e.is_full_time) === 'true', n: (v) => { const x = parseFloat(v); return isNaN(x) ? 0 : x; },
    $: (id) => id === 'empList' ? { set innerHTML(v) { cap = v; }, get innerHTML() { return cap; } } : { disabled: false, title: '', set textContent(v) {} },
  }, extra || {});
  vm.createContext(sb);
  vm.runInContext([slice(src, 'const esc=s=>String', ".replace(/'/g,'&#39;');"), slice(src, 'const EF=[', '];'), slice(src, 'function renderEmp(){', "\n  }).join('');\n}")].join('\n'), sb);
  vm.runInContext('renderEmp()', sb);
  return cap;
}
const M = [
  { emp_id: 'T01', name: '測試一', is_full_time: 'true', base: 30000, wage: 0, active: 'true', health_ins: 500, health_dep: 1, hire_date: '2024-01-15', job_allow: 1000, labor_ins: 800 },
  { emp_id: 'T02', name: '測試二', is_full_time: 'false', base: 0, wage: 200, active: 'true', health_ins: 300, hire_date: '2024-02-15' },
  { emp_id: 'T03', name: '測試三', is_full_time: 'false', wage: 190, active: 'false' },
];
const newHtml = renderEmpHtml(H, JSON.parse(JSON.stringify(M)));
{
  const EFKEYS = [...slice(H, 'const EF=[', '];').matchAll(/\['([a-z_]+)'/g)].map((m) => m[1]);
  const keysOf = (html, i) => [...new Set([...html.matchAll(new RegExp("MASTER\\[" + i + "\\]\\['([a-z_]+)'\\]", 'g'))].map((m) => m[1]))].sort();
  ok(EFKEYS.length >= 22, '欄位表 EF 有 ' + EFKEYS.length + ' 個鍵');
  if (OLD) {
    const oldHtml = renderEmpHtml(OLD, JSON.parse(JSON.stringify(M)));
    const OEF = [...slice(OLD, 'const EF=[', '];').matchAll(/\['([a-z_]+)'/g)].map((m) => m[1]);
    eq(EFKEYS, OEF, '欄位表 EF 跟改版前相同（一個不多一個不少）');
    for (let i = 0; i < 3; i++) eq(keysOf(newHtml, i), keysOf(oldHtml, i), '第 ' + (i + 1) + ' 位：編輯欄的欄位集合跟改版前逐項相同');
    for (const k of ['emp_id', 'is_full_time', 'active']) ok(newHtml.includes('MASTER[0].' + k + '=') && oldHtml.includes('MASTER[0].' + k + '='), '編號／正職／在職控制項還在：' + k);
    // 每個欄位的 onchange 與改版前逐字相同
    const oc = (html) => [...html.matchAll(/onchange="(MASTER\[\d+\][^"]*)"/g)].map((m) => m[1]).sort();
    eq(oc(newHtml), oc(oldHtml), '所有 onchange 寫入 MASTER 的內容跟改版前逐字相同（送出的內容沒變）');
  }
  const ftKeys = keysOf(newHtml, 0), ptKeys = keysOf(newHtml, 1);
  ok(EFKEYS.every((k) => ftKeys.indexOf(k) >= 0 || ptKeys.indexOf(k) >= 0), 'EF 每個鍵，正職或計時的編輯欄至少一邊有');
  for (const t of ['薪資', '扣項', '公司負擔', '日期與帳戶']) ok(newHtml.includes('<h3 class="ec-h">' + t + '</h3>'), '編輯欄有「' + t + '」一段');
  ok(newHtml.includes('data-act="save"') && newHtml.includes('data-act="cancel"') && newHtml.includes('>儲存<') && newHtml.includes('>取消<'), '編輯欄底部有「儲存」「取消」');
  ok(!/\sonclick\s*=/.test(newHtml.replace(/&lt;[\s\S]*?&gt;/g, '')), 'renderEmp 輸出沒有 onclick（開關走事件委派，轉義測試不受影響）');
  // 清單：一人一行，欄位依序 同仁、底薪、時薪、職務加給、勞保、健保、匯款帳戶
  ok(/<th class="l">同仁<\/th><th>底薪<\/th><th>時薪<\/th><th>職務加給<\/th><th>勞保<\/th><th>健保<\/th><th class="l">匯款帳戶<\/th>/.test(newHtml), '清單欄位：同仁、底薪、時薪、職務加給、勞保、健保、匯款帳戶');
  eq((newHtml.match(/<tr class="emprow/g) || []).length, 3, '三位同仁各一行');
  ok(/<td>500<\/td>|<td>1,000<\/td>/.test(newHtml) && newHtml.includes('<td>1,000</td>'), '健保欄＝每月扣款：500 × 2 口＝1,000（沒有 ym／hdepVal 的沙盒照 2026-12 起算）');
  ok(newHtml.includes('停用'), '停用的同仁在清單上有「停用」標籤');
  // 轉義：姓名放惡意字串仍被轉義
  const bad = renderEmpHtml(H, [{ emp_id: 'T09', name: '<img src=x onerror="__F=1">', is_full_time: 'true', base: 1, active: 'true' }]);
  ok(!bad.includes('<img src=x') && bad.includes('&lt;img src=x onerror=&quot;__F=1&quot;&gt;'), '姓名酬載整串轉義（清單、編輯欄標題、欄位都是）');
}

/* ══ (d) stepStates ══ */
console.log('\n══ (d) stepStates ══');
{
  const sb = { Object, Array, Number, String, Math, JSON };
  vm.createContext(sb);
  vm.runInContext(slice(H, 'function stepStates(S){', "\n  return on;\n}"), sb);
  const st = (S) => JSON.parse(JSON.stringify(vm.runInContext('stepStates', sb)(S)));
  const by = (a, id) => a.find((x) => x.id === id);
  const act = (n) => Array.from({ length: n }, (_, i) => ({ emp_id: 'T' + i, name: '測試' + i, active: 'true' }));
  const base = () => ({ fresh: true, ym: '2026-12', nowYm: '2026-12', status: 'draft', asof: null, hasClock: true, master: act(17), results: [], bonus: [], leaveMm: [], supDiffs: [], sync: null, redDays: 8, cfgBad: [] });
  // 全部算不出來（讀取中／換店／讀取失敗＝fresh false）
  { const a = st(Object.assign(base(), { fresh: false })); eq(a.map((x) => x.text), Array(8).fill('—'), 'fresh＝false（切店、換月、讀取中、讀取失敗）：八格全部「—」'); ok(a.every((x) => x.cls === 'na'), '而且都是灰色 na'); }
  { const a = st(); eq(a.map((x) => x.text), Array(8).fill('—'), '什麼都沒給：八格全部「—」、不丟例外'); }
  eq(st(base()).map((x) => x.id), ['emp', 'cfg', 'punch', 'att', 'bonus', 'run', 'slip', 'export'], '八格順序：emp、cfg、punch、att、bonus、run、slip、export');
  // att：「N 人要補」同一人只算一次，認工號（外部審查小問題 6）
  { const mA = [{ emp_id: 'T1', name: '同名', active: 'true' }, { emp_id: 'T2', name: '同名', active: 'true' }, { emp_id: 'T3', name: '獨一', active: 'true' }];
    const n = (o) => by(st(Object.assign(base(), { master: mA }, o)), 'att').text;
    eq(n({ leaveMm: [{ emp_id: 'T1', name: '同名' }, { emp_id: 'T2', name: '同名' }] }), '2 人要補', 'att：同名不同工號算 2 人（以前用姓名去重只算 1）');
    eq(n({ leaveMm: [{ emp_id: 'T3', name: '獨一' }], supDiffs: [{ emp_id: 'T3' }] }), '1 人要補', 'att：同一人一邊有工號有姓名、一邊只有工號＝只算 1 人（以前算 2）');
    eq(n({ leaveMm: [{ emp_id: 'T3', name: '獨一' }], supDiffs: [{ name: '獨一' }] }), '1 人要補', 'att：只有姓名的那邊用姓名對回工號（獨一→T3）＝同一人只算 1');
    eq(n({ leaveMm: [{ emp_id: 'T1', name: '同名' }], supDiffs: [{ name: '同名' }] }), '2 人要補', 'att：只有姓名、姓名對得到兩個工號（對不回唯一工號）→ 用姓名另算（寧可多算一個提醒）');
    eq(n({ leaveMm: [{ name: '查無此人' }, { name: '查無此人' }] }), '1 人要補', 'att：對不到工號才用姓名，同姓名只算 1'); }
  // emp
  { let a = by(st(base()), 'emp'); eq([a.text, a.cls], ['17 人', ''], 'emp：比對還沒回來只寫「17 人」');
    a = by(st(Object.assign(base(), { sync: { ready: true, check: 1 } })), 'emp'); eq([a.text, a.cls], ['17 人・1 人待確認', 'wn'], 'emp：比對回來、1 人待確認＝橘');
    a = by(st(Object.assign(base(), { sync: { ready: true, check: 0 } })), 'emp'); eq([a.text, a.cls], ['17 人', 'ok'], 'emp：比對沒有待確認＝綠勾');
    a = by(st(Object.assign(base(), { master: [] })), 'emp'); eq([a.text, a.cls], ['還沒有人', 'wn'], 'emp：沒有在職的人＝橘');
    a = by(st(Object.assign(base(), { master: [{ active: 'false' }, { active: 'true' }] })), 'emp'); eq(a.text, '1 人', 'emp：停用的不算'); }
  // cfg
  { let a = by(st(base()), 'cfg'); eq([a.text, a.cls], ['已設定', 'ok'], 'cfg：紅字天數有＝已設定綠勾');
    a = by(st(Object.assign(base(), { redDays: null })), 'cfg'); eq([a.text, a.cls], ['缺紅字天數', 'wn'], 'cfg：紅字天數空白＝橘、寫缺什麼');
    a = by(st(Object.assign(base(), { redDays: undefined })), 'cfg'); eq(a.text, '缺紅字天數', 'cfg：這個月沒有紅字天數那一列＝缺');
    a = by(st(Object.assign(base(), { redDays: 0 })), 'cfg'); eq([a.text, a.cls], ['已設定', 'ok'], 'cfg：紅字 0 天是合法值');
    a = by(st(Object.assign(base(), { redDays: 'abc' })), 'cfg'); eq(a.text, '缺紅字天數', 'cfg：紅字天數不是數字＝缺');
    a = by(st(Object.assign(base(), { cfgBad: ['每日基本工時'] })), 'cfg'); eq(a.text, '缺每日基本工時', 'cfg：必要參數不是正數也寫出來');
    a = by(st(Object.assign(base(), { redDays: null, cfgBad: ['每日基本工時'] })), 'cfg'); eq(a.text, '缺紅字天數、每日基本工時', 'cfg：缺兩樣都寫'); }
  // punch
  { const asof = { as_of: '2026-12-15', days_elapsed: 15, days_in_month: 31, unapproved: [] };
    let a = by(st(Object.assign(base(), { asof, results: [{ emp_id: 'T0' }] })), 'punch'); eq([a.text, a.cls], ['已帶入 12/15', 'ok'], 'punch：月中＝已帶入 12/15（讀 ASOF.as_of）');
    a = by(st(Object.assign(base(), { ym: '2026-11', asof: null, results: [{ emp_id: 'T0' }] })), 'punch'); eq([a.text, a.cls], ['整月已帶入', 'ok'], 'punch：過去月份有算過＝整月已帶入');
    a = by(st(Object.assign(base(), { ym: '2026-11', asof: null, results: [] })), 'punch'); eq(a.text, '—', 'punch：過去月份但沒算過＝「—」（不猜）');
    a = by(st(Object.assign(base(), { ym: '2027-01', asof: null, results: [{ emp_id: 'T0' }] })), 'punch'); eq(a.text, '—', 'punch：未來的月份＝「—」');
    a = by(st(Object.assign(base(), { hasClock: false })), 'punch'); eq(a.text, '手動輸入', 'punch：沒連打卡系統的門市＝手動輸入');
    a = by(st(Object.assign(base(), { asof: { day1: true } })), 'punch'); eq(a.text, '—', 'punch：1 號還沒有昨天＝「—」'); }
  // att
  { const asof = { as_of: '2026-12-15', unapproved: [{ emp_id: 'T1', name: '測試一', date: '2026-12-10' }, { emp_id: 'T1', name: '測試一', date: '2026-12-11' }, { emp_id: 'T2', name: '測試二', date: '2026-12-12' }] };
    let a = by(st(Object.assign(base(), { asof })), 'att'); eq([a.text, a.cls], ['2 人要補', 'wn'], 'att：有打卡沒核定，同一人多天只算 1 人');
    a = by(st(Object.assign(base(), { leaveMm: [{ emp_id: 'T3', name: '測試三' }], supDiffs: [{ emp_id: 'T4' }], results: [{ emp_id: 'T5', name: '測試五', ot_info: { missing: ['2026-12-01'] } }, { emp_id: 'T6', name: '測試六', ot_info: { missing: ['2026-12-01'], sched_free: true } }, { emp_id: 'T7', name: '測試七', ot_info: { comp_over_h: 2 } }, { emp_id: 'T8', name: '測試八', ot_info: { ot_form_missing: [{ date: '2026-12-02' }] } }] })), 'att');
    eq(a.text, '5 人要補', 'att：請假單對不上、跨店手填差異、班表查不到（沒出勤資料的不算）、補休抵不掉、缺加班單，各自算人');
    a = by(st(base()), 'att'); eq([a.text, a.cls], ['—', 'na'], 'att：沒有任何提醒＝「—」，不亂打綠勾');
    a = by(st(Object.assign(base(), { status: 'final', results: [{ emp_id: 'T0' }] })), 'att'); eq([a.text, a.cls], ['已核定', 'ok'], 'att：已鎖定月份＝已核定綠勾（鎖定時這些檢查都過了）'); }
  // bonus
  { let a = by(st(base()), 'bonus'); eq([a.text, a.cls], ['還沒填', ''], 'bonus：沒登記＝還沒填（灰）');
    a = by(st(Object.assign(base(), { bonus: [{ emp_id: 'T1' }, { emp_id: 'T1' }, { emp_id: 'T2' }] })), 'bonus'); eq([a.text, a.cls], ['已登記 2 人', 'ok'], 'bonus：有登記＝已登記 N 人（同一人多筆算 1 人）'); }
  // run
  { const r1 = [{ emp_id: 'T0' }];
    let a = by(st(base()), 'run'); eq(a.text, '還沒算', 'run：還沒有結果＝還沒算');
    a = by(st(Object.assign(base(), { results: r1 })), 'run'); eq(a.text, '草稿', 'run：整月草稿');
    a = by(st(Object.assign(base(), { results: r1, asof: { as_of: '2026-12-15' } })), 'run'); eq(a.text, '月中試算', 'run：月中試算');
    a = by(st(Object.assign(base(), { results: r1, status: 'final' })), 'run'); eq([a.text, a.cls], ['已鎖定', 'ok'], 'run：已鎖定＝綠勾'); }
  // slip／export
  { const a = st(Object.assign(base(), { results: [{ emp_id: 'T0' }], status: 'final' })); eq([by(a, 'slip').text, by(a, 'export').text], ['—', '—'], 'slip、export：沒有可靠資料＝「—」'); }
  // 第二輪：編輯欄有未存的修改（人在別的分頁）→ 第 1 格橘色「有修改沒存」；存了或放棄（empDirty 變 false）就回原字
  { let a = by(st(Object.assign(base(), { empDirty: true, sync: { ready: true, check: 0 } })), 'emp'); eq([a.text, a.cls], ['有修改沒存', 'wn'], 'emp：編輯欄有未存的修改＝橘色「有修改沒存」');
    a = by(st(Object.assign(base(), { empDirty: false, sync: { ready: true, check: 0 } })), 'emp'); eq([a.text, a.cls], ['17 人', 'ok'], 'emp：存了或放棄之後恢復原字（綠勾）');
    a = by(st(Object.assign(base(), { empDirty: true, fresh: false })), 'emp'); eq(a.text, '—', 'emp：換店換月讀取中（fresh＝false）時仍是「—」，不顯示有修改沒存');
    a = by(st(Object.assign(base(), { empDirty: true, master: [] })), 'emp'); eq(a.text, '有修改沒存', 'emp：新增同仁還沒存（主檔沒有別的在職）也提醒'); }
  // 純函式：不改傳進來的東西
  { const S = base(); S.master = act(2); const before = JSON.stringify(S); st(S); eq(JSON.stringify(S), before, '純函式：不改傳進來的資料'); }
  ok(!/post\(|bridgeCall|fetch\(/.test(slice(H, 'function stepStates(S){', "\n  return on;\n}")), 'stepStates 裡沒有任何請求');
  ok(!/post\(|bridgeCall|fetch\(/.test(slice(H, 'function stepsInput(){', '\n}')), 'stepsInput 只讀記憶體、沒有請求');
}

/* ══ (d2) stepsInput 的 empDirty：只有「編輯欄真的有未存修改、而且人不在員工設定頁」才是 true ══ */
console.log('\n══ (d2) stepsInput.empDirty／切店同步清空 ══');
{
  const mkIn = (panel, dirty) => { const sb = { STORE: 'CF', ym: () => '2026-12', HOL: {}, CFG: {}, CFG_POS: {}, ATT_KEY: 'CF|2026-12', MASTER_ST: 'CF', LOAD_INFLIGHT: null, monUnsure: () => false, STATUS: 'draft', ASOF: null, HAS_CLOCK: true, MASTER: [], RESULTS: [], BONUS: [], LEAVE_MM: [], SUPA: null, SYNC_ROSTER: null, SYNC_KEY: '', SYNC_CNT: null, syncCurStore: () => 'CF', nowYmTpe: () => '2026-12', Object, Array, Number, String, Math, JSON, isFinite,
      document: { querySelector: () => ({ dataset: { p: panel } }) }, empDirty: () => dirty };
    vm.createContext(sb); vm.runInContext(slice(H, 'function stepsInput(){', '\n}'), sb); return vm.runInContext('stepsInput', sb)(); };
  eq(mkIn('run', true).empDirty, true, 'stepsInput：有未存修改、人在薪資計算頁 → empDirty true');
  eq(mkIn('emp', true).empDirty, false, 'stepsInput：人就在員工設定頁 → false（編輯欄自己有標籤）');
  eq(mkIn('run', false).empDirty, false, 'stepsInput：沒有未存修改 → false');
  // 切店、換月：在同一個動作裡就同步重畫（不是排計時器）
  const sw = slice(H, 'async function switchStore(code){', '\n}'), ymc = slice(H, "$('ym').addEventListener('change',function(){", '\n});');
  for (const [nm, src, first] of [['switchStore', sw, 'loadMonth()'], ['換月 change', ymc, 'loadMonth()']]) {
    const i = src.indexOf('topUiNow()'), j = src.indexOf(first);
    ok(i > 0 && j > i && !/topUiSoon\(\)/.test(src), nm + '：先同步 topUiNow()（清成「—」）再讀資料，沒有改用計時器的 topUiSoon'); }
  ok(/function topUiNow\(\)\{[^\n]*clearTimeout\(TOPUI_T\)[^\n]*topUiRender\(\)/.test(H), 'topUiNow：取消排著的計時器、立刻重畫');
}

/* ══ (e) 握手 ══ */
console.log('\n══ (e) 握手：舊殼、新殼、獨立網址 ══');
{
  const ORIGIN = 'https://dzy.mozhuting.com';
  function world(embed) {
    const sent = [], listeners = [];
    const mkEl = () => ({ hidden: true, innerHTML: '', _l: {}, addEventListener(t, f) { this._l[t] = f; }, querySelector() { return null; }, scrollWidth: 0, clientWidth: 0 });
    const els = { stepBar: mkEl(), hdLinks: mkEl(), hdLinks2: mkEl(), permPop: mkEl() };
    const parent = { postMessage: (m, o) => sent.push({ m, o }) };
    const win = { addEventListener: (t, f) => { if (t === 'message') listeners.push(f); }, parent: embed ? parent : null };
    if (!embed) win.parent = win;
    const sb = {
      String, Object, Array, Number, Math, JSON, RegExp, Date, Intl, setTimeout: (f) => { f(); return 1; }, clearTimeout() {},
      window: win, document: { documentElement: { classList: { add() {} } }, querySelector: () => ({ dataset: { p: 'run' } }) },
      $: (id) => els[id] || null, EMBED: embed, DZY_ORIGIN: ORIGIN, scopeLimited: () => false,
      esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
      STORE: 'CF', ym: () => '2026-12', HOL: { '2026-12': 8 }, CFG: {}, CFG_POS: {}, ATT_KEY: '', MASTER_ST: '', LOAD_INFLIGHT: null, monUnsure: () => false, STATUS: 'draft', ASOF: null, HAS_CLOCK: true,
      MASTER: [], RESULTS: [], BONUS: [], LEAVE_MM: [], SUPA: null, SYNC_ROSTER: null, SYNC_KEY: '', SYNC_CNT: null, syncCurStore: () => 'CF',
    };
    vm.createContext(sb);
    vm.runInContext(slice(H, 'let TOPUI_T=0;', "  ['stepBar','hdLinks','hdLinks2'].forEach(id=>{ const el=$(id); if(el) el.addEventListener('click',h); });\n})();") + '\n;this.__x={get CAN(){return STEPS_CAN}, topUiRender, topUiGo, topUiNow};', sb);
    return { sb, sent, listeners, els, parent };
  }
  const fire = (w, e) => w.listeners.forEach((f) => f(e));
  const can = ['emp', 'cfg', 'punch', 'att', 'bonus', 'run', 'slip', 'export', 'dash', 'attexp', 'oplog', 'guide'];
  // 1) 新頁面＋舊殼：沒收到 steps → 不畫（選單仍由殼畫）
  { const w = world(true); w.sb.__x.topUiRender();
    ok(w.els.stepBar.hidden && w.els.hdLinks.hidden && w.els.hdLinks2.hidden, '舊殼（沒回 steps）：進度條、小連結都不畫');
    fire(w, { source: w.parent, origin: ORIGIN, data: { type: 'dzy-payroll-nav', v: 1, p: 'run' } });
    ok(w.els.stepBar.hidden, '收到 dzy-payroll-nav 不會讓進度條出現（只有 steps 才會）'); }
  // 2) 新頁面＋新殼：收到 steps 才畫；只畫 can 裡的分頁
  { const w = world(true);
    fire(w, { source: w.parent, origin: ORIGIN, data: { type: 'dzy-payroll-steps', v: 1, can } });
    ok(!w.els.stepBar.hidden && !w.els.hdLinks.hidden, '新殼：收到 steps 後畫進度條與小連結');
    const ids = [...w.els.stepBar.innerHTML.matchAll(/data-go="([a-z]+)"/g)].map((m) => m[1]);
    eq(ids, ['emp', 'cfg', 'punch', 'att', 'bonus', 'run', 'slip', 'export'], '進度條八格依序');
    ok(/class="stp[^"]*on"[^>]*data-go="run"[^>]*aria-current="step"/.test(w.els.stepBar.innerHTML), '目前這格（run）有 aria-current="step"、藍底 on');
    const links = [...w.els.hdLinks.innerHTML.matchAll(/data-go="([a-z]+)"/g)].map((m) => m[1]);
    eq(links, ['dash', 'attexp', 'oplog', 'guide'], 'can 沒有 group → 集團總覽不畫；其他小連結照順序');
    ok(w.els.hdLinks.innerHTML.includes('薪資資料只有被開通「薪酬計算」權限的人看得到；所有修改都會記錄是誰做的。'), '手冊旁邊的提示含原句');
    // 點進度條只送 go，不自己切
    w.sb.__x.topUiGo('slip');
    const go = w.sent.filter((x) => x.m.type === 'dzy-payroll-go');
    eq(go.map((x) => [x.m, x.o]), [[{ type: 'dzy-payroll-go', v: 1, p: 'slip' }, ORIGIN]], '點進度條：送 dzy-payroll-go（v:1、p、targetOrigin 寫死）');
    w.sb.__x.topUiGo('hack'); w.sb.__x.topUiGo('group');
    eq(w.sent.filter((x) => x.m.type === 'dzy-payroll-go').length, 1, 'can 沒有的分頁（hack、group）不送'); }
  // 3) 可看的分頁少：只畫能看的
  { const w = world(true);
    fire(w, { source: w.parent, origin: ORIGIN, data: { type: 'dzy-payroll-steps', v: 1, can: ['emp', 'run', 'group', 'nope', 5] } });
    const ids = [...w.els.stepBar.innerHTML.matchAll(/data-go="([a-z]+)"/g)].map((m) => m[1]);
    eq(ids, ['emp', 'run'], 'can 只有 emp、run → 只畫這兩格（不認得的 id、非字串丟掉）');
    eq([...w.els.hdLinks.innerHTML.matchAll(/data-go="([a-z]+)"/g)].map((m) => m[1]), ['group'], 'can 有 group → 集團總覽才畫'); }
  // 4) 來源不對的訊息不理
  { const w = world(true);
    fire(w, { source: w.parent, origin: 'https://evil.example', data: { type: 'dzy-payroll-steps', v: 1, can } });
    fire(w, { source: {}, origin: ORIGIN, data: { type: 'dzy-payroll-steps', v: 1, can } });
    fire(w, { source: w.parent, origin: ORIGIN, data: { type: 'dzy-payroll-steps', v: 2, can } });
    fire(w, { source: w.parent, origin: ORIGIN, data: { type: 'dzy-payroll-steps', v: 1, can: 'run' } });
    ok(w.els.stepBar.hidden, 'origin 不對、不是父頁、v 不對、can 不是陣列的 steps 訊息全部不理'); }
  // 5) 獨立網址（?k=）：不是嵌入，不畫、不送任何訊息
  { const w = world(false);
    fire(w, { source: w.sb.window, origin: ORIGIN, data: { type: 'dzy-payroll-steps', v: 1, can } });
    w.sb.__x.topUiRender(); w.sb.__x.topUiGo('run');
    ok(w.els.stepBar.hidden && w.sent.length === 0, '獨立網址：不畫進度條與小連結、不送訊息（側欄照舊）'); }
  // ready 訊息（既有 dzy-embed 測試的切法）：多了 steps:1
  { const a = H.indexOf('const LOCAL_HOST='), b = H.indexOf("if(EMBED) window.parent.postMessage({type:'dzy-payroll-ready'");
    const seg = H.slice(a, H.indexOf('\n', b) + 1);
    const run = (framed, search) => { const sent = []; const parent = { postMessage: (m, o) => sent.push({ m, o }) }; const win = { addEventListener() {} }; win.parent = framed ? parent : win;
      const ctx = { location: { hostname: 'eason0728.github.io', search }, document: { referrer: '' }, URL, URLSearchParams, setTimeout, clearTimeout, Date, window: win, ADMIN_KEY: new URLSearchParams(search).get('k') || '' };
      vm.createContext(ctx); vm.runInContext(seg, ctx); return sent; };
    eq(run(true, '?embed=dzy').map((x) => [x.m, x.o]), [[{ type: 'dzy-payroll-ready', v: 1, steps: 1 }, ORIGIN]], '嵌入：ready 訊息＝{type,v:1,steps:1}、targetOrigin 寫死');
    eq(run(true, '?embed=dzy&k=abc').length, 0, '有 ?k= 的獨立網址：不送 ready'); }
}

/* ══ (f) 其他守住的東西 ══ */
console.log('\n══ (f) 其他 ══');
{
  ok(/function masterEditLock\(on\)/.test(H) && /setAttribute\('inert',''\)/.test(H), 'masterEditLock（inert）還在');
  ok(/#empList/.test(slice(H, 'function masterEditLock(on){', '\n}')) || /p-emp/.test(slice(H, 'function masterEditLock(on){', '\n}')), 'masterEditLock 鎖的還是整個員工設定分頁（#p-emp）');
  ok(/function empModalSync\(\)/.test(H) && /aria-modal/.test(H) && /DRAWER_INERT/.test(H) && /MASTER_LK/.test(H), '手機編輯欄抽屜：對話框屬性＋inert 與 masterEditLock 各記各的');
  ok(/@media print\{\.emp-card,\.emp-back\{display:none!important\}/.test(H), '列印：員工設定的編輯欄與遮罩不印');
  ok(/html\.embed\[data-fz="3"\]\{--fz:1\.3/.test(H), 'html.embed 的 --fz 放大還在');
  ok(/html\.embed\.ui-new\{--bg:#f5f5f7/.test(H), 'html.embed.ui-new 配色還在');
  ok(/@media print\{[^}]*\.sidebar,\.topbar,\.noprint\{display:none!important\}/.test(H), '列印規則還在（頁頂、側欄不印）');
  ok(/onclick="toggleLock\(\)"/.test(H) && /onclick="doCalc\(\)"/.test(H), '重新計算、鎖定本月仍直接叫 doCalc／toggleLock');
  ok(/aria-disabled/.test(H) && !/lb\.disabled=true.*aria-disabled/.test(H), '月中鎖不了＝aria-disabled（看起來灰，點了仍走 toggleLock 的擋法）');
  ok(/id="storeSel" onchange="switchStore\(this\.value\)"/.test(H) && /id="ym"/.test(H) && /id="lock"/.test(H), '#storeSel、#ym、#lock 與 onchange 保留');
  ok(/class="mspin"/.test(H) && /class="mload-txt"/.test(H), '讀取中轉圈與文字保留');
  ok(/aria-current="step"/.test(H), '進度條目前那格 aria-current="step"');
}

/* ══ (g) 摘要列「上月」：只有同店上個月的實付總額真的已在記憶體才顯示 ══ */
console.log('\n══ (g) 上月小字 ══');
{
  const seg = H.slice(H.indexOf('const NET_MEM=new Map();'), H.indexOf('\n  const cell=(cls,lb,v,u,sub)=>')) + "\n  w.innerHTML=prev;\n}";
  function mk() {
    const el = { innerHTML: '' }; let curYm = '2026-12'; const sb = { RESULTS: [], STORE: 'CF', ym: () => curYm, ATT_KEY: '', STATUS: 'draft', ASOF: null, $: () => el, nf: (v) => String(v), r2: (v) => String(v), Math, Number, String, isFinite, Map };
    vm.createContext(sb); vm.runInContext(seg.replace('function renderStats(){', 'function renderStats(){') + '\n;this.__r=renderStats;', sb);
    const view = (store, ymv, results, extra) => { sb.STORE = store; curYm = ymv; sb.RESULTS = results; sb.ATT_KEY = store + '|' + ymv; sb.STATUS = 'draft'; sb.ASOF = null; Object.assign(sb, extra || {}); sb.__r(); return el.innerHTML; };
    return { view };
  }
  const R = (a) => a.map((n, i) => ({ emp_id: 'T' + i, gross: n, deduction: 0, net: n, total_hours: 1 }));
  { const w = mk();
    eq(w.view('CF', '2026-12', R([100])), '', '沒有看過上個月：整行不顯示（不猜、不推算）');
    w.view('CF', '2026-11', R([100, 50, 81400]));
    eq(w.view('CF', '2026-12', R([100])), '上月 81550', '看過同店上個月：顯示上月實付總額（全部同仁 net 加總，不是人均）');
    eq(w.view('SS', '2026-12', R([100])), '', '別家店的上月不能拿來用');
    // 月中試算（算到一半）的數字不記
    const w2 = mk(); w2.view('CF', '2026-11', R([777]), { ASOF: { as_of: '2026-11-15' } });
    eq(w2.view('CF', '2026-12', R([1])), '', '上個月是月中試算（算到一半）的數字：不拿來當上月');
    // 畫面上的資料不是這個店月（切換中）：不記
    const w3 = mk(); w3.view('CF', '2026-11', R([777]), { ATT_KEY: 'CF|2026-10' });
    eq(w3.view('CF', '2026-12', R([1])), '', '畫面資料還不是這個店月（ATT_KEY 對不上）：不記');
    // 1 月的上月是前一年 12 月
    const w4 = mk(); w4.view('CF', '2026-12', R([555])); eq(w4.view('CF', '2027-01', R([1])), '上月 555', '1 月的上月＝前一年 12 月'); }
  ok(!/人均/.test(slice(H, 'function renderStats(){', '\n}')), '摘要列不再有「人均」寫法');
  ok(!/post\(|bridgeCall|fetch\(/.test(slice(H, 'function renderStats(){', '\n}')), 'renderStats 沒有任何請求');
}

/* ══ (h) 編輯欄對應的人（穩定識別）、背景重讀時未存修改的帶法 ══ */
console.log('\n══ (h) 編輯欄穩定識別與 empCarry ══');
{
  const seg = H.slice(H.indexOf('const RKEY=new WeakMap();'), H.indexOf('\nfunction empBankCell(e){'));
  function mk(master) {
    const toasts = [];
    const sb = { MASTER: master, STORE: 'A', STORE_LIST: [{ code: 'A', emp_prefix: 'A' }], toast: (m, b) => toasts.push(m), hSnap() {}, $: () => null, window: {}, document: { activeElement: null }, JSON, Object, Array, Number, String, WeakMap, Math, parseInt };
    vm.createContext(sb); vm.runInContext('let EMP_OPEN=-1, EMP_SNAP=null, EMP_NOTE=null;\n' + seg + '\n;this.__x={rowKey,empIdxByKey,empOpenIdx,empCarry,empNextId,empSnapPatch,start(i,isNew){EMP_SNAP={obj:MASTER[i],json:JSON.stringify(MASTER[i]),isNew:!!isNew};EMP_OPEN=i;},get SNAP(){return EMP_SNAP},get OPEN(){return EMP_OPEN},get NOTE(){return EMP_NOTE}};', sb);
    return { sb, toasts, x: sb.__x };
  }
  const E = (id, nm, extra) => Object.assign({ emp_id: id, name: nm, base: 30000, leave_date: '', active: 'true' }, extra || {});
  // 開著的人用物件認：前面插一列、索引全位移，編輯欄跟著人走
  { const m = [E('A01', '測試一'), E('A02', '測試二')], w = mk(m); w.x.start(1);
    m.unshift(E('A00', '測試零')); eq(w.x.empOpenIdx(), 2, '主檔前面插一列：編輯欄對應的索引跟著人走（1 → 2），不是留在索引 1');
    m.length = 0; eq(w.x.empOpenIdx(), -1, '那個人不在了：編輯欄關閉（不指到別人）'); }
  // rowKey：同一物件同一識別、不同物件不同識別、不是物件回空字串
  { const w = mk([]), a = {}, b = {}; ok(w.x.rowKey(a) === w.x.rowKey(a) && w.x.rowKey(a) !== w.x.rowKey(b) && w.x.rowKey(null) === '', 'rowKey：同一列同一識別、不同列不同識別'); }
  // 有未存的修改：只帶「使用者改過的格子」，後端剛填的離職日不被舊值蓋回去
  { const old = [E('A01', '測試一'), E('A02', '測試二')], w = mk(old); w.x.start(1);
    old[1].base = 55555;   // 使用者在編輯欄改了底薪
    const nm = [E('A00', '測試零'), E('A01', '測試一'), E('A02', '測試二', { leave_date: '2026-12-03' })];
    w.x.empCarry(nm); w.sb.MASTER = nm; const row = nm[2];
    ok(row.base === 55555 && row.leave_date === '2026-12-03', '重讀：使用者改的底薪帶過去、後端新填的離職日照新的（不被舊值蓋回）', row);
    ok(nm[0].base === 30000 && nm[1].base === 30000, '沒有寫到別人身上');
    ok(w.x.SNAP.obj === row && JSON.parse(w.x.SNAP.json).base === 30000, '帶過去後「打開時的值」是新讀來的那份（取消會還原成它，仍標示有未存修改）');
    eq(w.toasts, [], '帶得過去就不吵'); }
  // 新增還沒存的列：沒打字也帶過去；編號撞了改下一個空號並留說明
  { const old = [E('A01', '測試一')], w = mk(old); old.push(E('A02', '')); w.x.start(1, true);
    const nm = [E('A01', '測試一'), E('A02', '同步新人')]; w.x.empCarry(nm); w.sb.MASTER = nm;
    eq(nm.length, 3, '新增未存的列：重讀後帶到新主檔最後面（沒有無聲消失）'); eq(nm[2].emp_id, 'A03', '編號撞上同步新人：改成下一個空號');
    ok(w.x.NOTE && w.x.NOTE.t.indexOf('A02') >= 0 && w.x.NOTE.t.indexOf('A03') >= 0, '編輯欄上方有一行說明（原編號、新編號）');
    eq(w.x.empOpenIdx(), 2, '編輯欄仍開在那一列'); eq(new Set(nm.map((e) => e.emp_id)).size, 3, '沒有兩列同編號'); }
  // 沒有未存修改：換成同一個人、維持開著；人不見了：關閉，沒有修改就不吵
  { const old = [E('A01', '測試一'), E('A02', '測試二')], w = mk(old); w.x.start(1);
    const nm = [E('A02', '測試二', { base: 40000 }), E('A01', '測試一')]; w.x.empCarry(nm); w.sb.MASTER = nm;
    eq([w.x.empOpenIdx(), w.x.SNAP.obj.base], [0, 40000], '沒有未存修改：編輯欄換成新讀來的同一個人（認編號）、值是新的');
    const w2 = mk([E('A01', '測試一')]); w2.x.start(0); const nm9 = [E('A09', '別人')]; w2.x.empCarry(nm9); w2.sb.MASTER = nm9; eq([w2.x.empOpenIdx(), w2.toasts.length], [-1, 0], '沒有未存修改、人不見了：關閉、不吵'); }
  { const old = [E('A01', '測試一')], w = mk(old); w.x.start(0); old[0].base = 1;
    const nm8 = [E('A09', '別人')]; w.x.empCarry(nm8); w.sb.MASTER = nm8; eq([w.x.empOpenIdx(), w.toasts.length], [-1, 1], '有未存修改但人不見了：關閉並提示「沒有帶過來」（不無聲）'); }
  // 背景同步改了開著那列的離職日：「打開時的值」跟著換，才不會被當成使用者改的、取消也不會改回去
  { const old = [E('A01', '測試一')], w = mk(old); w.x.start(0);
    old[0].leave_date = '2026-12-03'; w.x.empSnapPatch(old[0], 'leave_date', '2026-12-03');
    eq(JSON.stringify(old[0]) === w.x.SNAP.json, true, 'empSnapPatch：同步改的格子不算使用者的修改'); }
  // 來源門市不同不帶（外部審查擋項 2）
  { const old = [E('A02', '甲二', { base: 30000 })], w = mk(old); w.x.start(0); w.x.SNAP.st = 'A'; old[0].base = 55555;
    const nm = [E('B01', '乙一'), E('A02', '乙二', { base: 40000 })]; w.x.empCarry(nm, 'B'); w.sb.MASTER = nm;
    eq([w.x.empOpenIdx(), nm[1].base, nm.length], [-1, 40000, 2], '來源門市 A、目標門市 B：不帶（乙店同編號的人沒被動、沒多列）、編輯欄關閉');
    ok(w.toasts.length === 1, '有未存修改被丟下時有提示'); }
  { const old = [E('A02', '甲二')], w = mk(old); w.x.start(0); w.x.SNAP.st = 'A';
    const nm = [E('A02', '甲二', { base: 41000 })]; w.x.empCarry(nm, 'a'); w.sb.MASTER = nm;
    eq([w.x.empOpenIdx(), w.x.SNAP.obj.base], [0, 41000], '來源與目標是同一家店（大小寫不同也算同一家）：照舊帶過去'); }
  { const old = [E('A01', '甲一')], w = mk(old); w.x.start(0); w.x.SNAP.st = 'A'; old.push(Object.assign(E('A09', '新'), {})); w.x.start(1, true); w.x.SNAP.st = 'A';
    const nm = [E('B01', '乙一')]; w.x.empCarry(nm, 'B');
    eq([nm.length, w.x.empOpenIdx()], [1, -1], '新增還沒存的列：來源門市不同不放進新店主檔'); }
  // 手機薪資列：total_hours 走 esc；舊殼不改選人（原始碼層面）
  ok(/<small>\$\{r\.is_full_time\?'正職':'計時'\}・\$\{esc\(r\.total_hours\)\} 小時/.test(H), '手機薪資列：total_hours 走 esc');
  ok(/function goSlip\(empId\)\{\s*if\(EMBED&&\(STEPS_CAN===null/.test(H) && /html\.embed:not\(\.steps-on\) \.mr\{pointer-events:none/.test(H), '舊殼：goSlip 不改選人、手機薪資列不可點');
  // 編輯欄輸入前核對識別、清單列帶 data-k（原始碼層面）
  ok(/data-k="\$\{rk\(e\)\}"/.test(H) && /ev\.stopImmediatePropagation\(\);\s*ev\.stopPropagation\(\);/.test(H), '清單列與編輯欄帶 data-k；輸入前核對識別、對不上就擋下');
  ok(/const nm2=g2\.ok&&Array\.isArray\(g2\.master\)\?g2\.master:rows;\s*if\(typeof empCarry==='function'\) empCarry\(nm2,st\);/.test(H), '同仁名單寫入後重讀（帶入／停用）也走 empCarry（帶來源門市）');
  // 第 2 輪外部審查（抽屜鎖 × 同步結果不明 × 重試入口；原始碼層面，真的操作見 tests/ui/emp-drawer-lock-e2e.py）
  ok(/function empModalCard\(\)\{[^}]*if\(empForeign\(\)\) return null;/.test(H), '主檔不是這家店的：編輯欄不算開著（empModalCard 回 null），抽屜鎖解得開');
  ok(/function empGuardUi\(\)\{[\s\S]*?masterEditLock\(\);[^\n]*\n\s*if\(typeof empModalSync==='function'\) empModalSync\(\);[^\n]*\n\s*if\(typeof loadBarRender==='function'\) loadBarRender\(\);/.test(H), 'empGuardUi 改完狀態後重算抽屜鎖與重試入口');
  ok(/async function boot\(\)\{ BOOT_BUSY\+\+; if\(typeof empGuardUi==='function'\) empGuardUi\(\); try\{ return await bootRun\(\); \} finally\{ BOOT_BUSY--; if\(typeof empGuardUi==='function'\) empGuardUi\(\); \} \}/.test(H), '開頁載入結束（含失敗）後員工設定提示重算，不會一直寫「正在讀取」');
  ok(/#p-emp\.emp-foreign \.emp-card,#p-emp\.emp-foreign \.emp-back\{display:none!important\}/.test(H) && !/@media\(max-width:1000px\)\{[^}]*emp-foreign/.test(H), '主檔不是這家店的：抽屜與遮罩在任何寬度都不顯示（外審第3輪小2）');
  ok(/\} finally\{ MASTER_WAIT=false; masterEditLock\(false\); \}/.test(H), '等同步的儲存結束一定清掉 MASTER_WAIT（外審第3輪小3）');
  ok(/try\{ EMP_SAVING=sv; masterEditLock\(true\);/.test(H) && /\n  try\{\n    masterEditLock\(true\);/.test(H), '兩處 masterEditLock(true) 都在對應的 try 裡（取鎖丟例外也走 finally）');
  ok(/if\(!L&&!BOOT_BUSY&&!fail&&typeof empForeign==='function'&&empForeign\(\)/.test(H) && /請按頁面最上方黃色提示列的「重試」/.test(H) && /id="loadRetryBtn" onclick="loadRetry\(\)">重試</.test(H), '重試入口：主檔不是這家店的又沒有讀取在途時，鎖之外的提示列給「重試」；EMP_FOREIGN_MSG 與按鈕字一致');
}

console.log('\n' + (fail ? '❌ ' + fail + ' 項失敗，' : '✅ ') + pass + ' 項通過');
process.exitCode = fail ? 1 : 0;
