/* 總部（鏡像門市）讀申請單：連鏡像來源店（央廚）裡本店同仁的單一起讀（2026-12-03，payRequestsFor_）。
 * 背景：總部打卡表靠 Mirror.gs 每天從央廚抄 events／approved／leave，沒抄 requests；總部同仁在央廚開的加班單
 *   總部讀不到 → ot_info.ot_form_missing 誤報 → 鎖月被擋。
 * 守的事：
 *   ① 總部同仁的單只在央廚 requests → 讀得到、缺單提醒消失
 *   ② 央廚其他人（不是鏡像名單上的工號）不會被帶進總部，同名也不會
 *   ③ 同一張單兩邊都有（之後 Mirror 也抄 requests）不算兩次
 *   ④ 沒有鏡像列的店：回傳同一個陣列、結果與改動前（82f7c99）逐筆相同（隨機 300 組）
 *   ⑤ 讀來源店失敗：照現行只看本店（缺單照樣列，不會默默當成有單）；本店讀失敗照舊回 null
 *   ⑥ 疑似曠職的「那天有申請」（payKzFacts_）同一套
 * 同仁一律用代號。 */
const fs = require('fs'), vm = require('vm'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(ROOT + '/apps-script/' + f, 'utf8');
const mkSb = () => ({ console,
  SpreadsheetApp: { getActive: () => ({ getSheetByName: () => null }), openById: () => ({ getSheetByName: () => null }) },
  Utilities: { formatDate: (d) => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10) },
  Logger: { log() {} }, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
  CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) } });
const load = (payroll) => { const sb = mkSb(); vm.createContext(sb); vm.runInContext(read('Code.gs') + '\n' + payroll + '\n' + read('Rest.gs') + '\n' + read('Requests.gs'), sb); return sb; };
/* 假打卡表：__T[門市][分頁]＝列；__FAIL[門市|分頁]＝丟例外；門市表 __S */
const STUB = `payHasClock=function(){return true;};
  payClockRead=function(s,sh){ s=payStore(s); globalThis.__READS.push(s+'|'+sh); if((globalThis.__FAIL||{})[s+'|'+sh]) throw new Error('boom');
    const t=(globalThis.__T||{})[s]||{}; return t[sh]||(t[sh]=[]); };
  payStoreRow=function(c){ c=payStore(c); return (globalThis.__S||[]).filter(function(x){return x.code===c;})[0]||null; };`;
const mk = (src) => { const sb = load(src); vm.runInContext(STUB, sb); return sb; };
const NEW = mk(read('Payroll.gs'));
const BASE = '82f7c99';   // 改動前的主線（固定 commit，主線之後再變也照比這一版）
const OLD = mk(execFileSync('git', ['-C', ROOT, 'show', BASE + ':apps-script/Payroll.gs'], { encoding: 'utf8' }));
let p = 0, f = 0;
const chk = (n, g, w) => { const ok = JSON.stringify(g) === JSON.stringify(w); ok ? p++ : f++; console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(g) + (ok ? '' : ' ← 應為 ' + JSON.stringify(w))); };
const J = (x) => JSON.parse(JSON.stringify(x));
const set = (sb, T, S, FAIL) => { sb.__T = J(T); sb.__S = S || STORES; sb.__FAIL = FAIL || {}; sb.__READS = []; };
const run = (sb, expr) => J(vm.runInContext(expr, sb));

const STORES = [{ code: 'HQ', clock_ss_id: 'ss-hq' }, { code: 'CF', clock_ss_id: 'ss-cf' }, { code: 'SSLGF', clock_ss_id: '' }];
const D = '2026-11-30', D2 = '2026-11-20';
const req = (o) => Object.assign({ id: 'r' + Math.random().toString(36).slice(2, 8), kind: 'ot', status: 'approved', date: D, hours: 2, emp_id: '', name: '' }, o);
// 總部打卡表：甲（HQ-01）的核定是從央廚鏡像來的（mirror_src=CF）；乙（HQ-02）是總部自己打卡的同仁
const HQ_APPR = [
  { date: D, emp_id: 'HQ-01', name: '代號甲', hours: 10, mirror_src: 'CF' },
  { date: D2, emp_id: 'HQ-01', name: '代號甲', hours: 8, mirror_src: 'CF' },
  { date: D, emp_id: 'HQ-02', name: '代號乙', hours: 9, mirror_src: '' },
];
const base = () => ({
  HQ: { approved: HQ_APPR, requests: [req({ id: 'h1', emp_id: 'HQ-02', name: '代號乙', hours: 1 })] },
  CF: { approved: [], requests: [
    req({ id: 'rmx-a', emp_id: 'HQ-01', name: '代號甲', hours: 2 }),                       // 甲的加班單只在央廚
    req({ id: 'c1', emp_id: 'CF05', name: '代號丙', hours: 3 }),                           // 央廚自己的人
    req({ id: 'c2', emp_id: 'CF06', name: '代號甲', hours: 5, date: D2 }),                 // 央廚同名的另一個人（不能靠姓名帶進來）
    req({ id: 'c3', emp_id: 'HQ-01', name: '代號甲', kind: 'trip', hours: 8, date: D2 }),  // 甲的出差單
    req({ id: 'c4', emp_id: 'HQ-01', name: '代號甲', status: 'pending', hours: 4, date: D2 }),
    req({ id: 'c5', emp_id: 'HQ-09', name: '代號丁', hours: 1 }),                          // HQ- 開頭但不在鏡像名單（總部沒有他的鏡像列）
  ] },
});

// ① 甲的單只在央廚 → 讀得到
set(NEW, base());
let M = run(NEW, "payOtFormsMonth_('HQ','2026-11')");
chk('① 甲（HQ-01）央廚的加班單 11/30 2H 讀得到（工號鍵）', (M['id:HQ-01'] || {}).ot, { [D]: 2 });
chk('① 姓名鍵（薪資比對用）也有', (M['代號甲'] || {}).ot, { [D]: 2 });
chk('① 甲的出差單也讀得到', (M['id:HQ-01'] || {}).trip_h, { [D2]: 8 });
chk('① 審核中的不算（現行規則）', ((M['id:HQ-01'] || {}).ot || {})[D2], undefined);
chk('① 總部自己的單照舊', M['id:HQ-02'].ot, { [D]: 1 });
set(OLD, base());
const Mo = run(OLD, "payOtFormsMonth_('HQ','2026-11')");
chk('① 對照：改動前讀不到甲的單', Mo['id:HQ-01'], undefined);
const att = (forms) => ({ ot_own_h: { [D]: 10 }, ot_forms: forms || { ot: {}, trip: {} }, daily: { sched: { [D]: { t: 'W' } }, hol: {} } });
vm.runInContext('globalThis.__CHK=payOtFormCheck_', NEW);
chk('① 改動前：11/30 上班日核定 10H、沒單 → 缺 2H', J(NEW.__CHK(att(Mo['代號甲']))).missing, [{ date: D, need: 2, have: 0 }]);
chk('① 改動後：讀到 2H 加班單 → 缺單提醒消失', J(NEW.__CHK(att(M['代號甲']))).missing, []);

// ② 央廚其他人不會進來
chk('② 央廚的人（CF05）沒有被帶進總部', [M['id:CF05'], M['代號丙']], [null, null].map(() => undefined));
chk('② 央廚同名不同工號（CF06）沒有被帶進總部：甲 11/20 沒有 5H 加班', ((M['代號甲'] || {}).ot || {})[D2], undefined);
chk('② HQ- 開頭但總部沒有他的鏡像列（HQ-09）也不帶', M['id:HQ-09'], undefined);
const R = run(NEW, "payRequestsFor_('HQ')").map((r) => r.id).sort();
chk('② payRequestsFor_ 只多帶甲的 4 張（含審核中，篩選交給呼叫端）', R, ['c3', 'c4', 'h1', 'rmx-a']);

// ③ 同一張單兩邊都有 → 只算一次（本店那列優先）
const T3 = base();
T3.HQ.requests.push(req({ id: 'rmx-a', emp_id: 'HQ-01', name: '代號甲', hours: 2, mirror_src: 'CF' }));
set(NEW, T3);
chk('③ 同一張單（id 相同）總部也有一份：仍是 2H，不是 4H', (run(NEW, "payOtFormsMonth_('HQ','2026-11')")['id:HQ-01'] || {}).ot, { [D]: 2 });
const T3b = base();
T3b.CF.requests.push(req({ id: 'x9', emp_id: 'HQ-01', name: '代號甲', hours: 7, mirror_src: 'HQ' }));
set(NEW, T3b);
chk('③ 來源店自己的鏡像列（mirror_src 有值）不帶', (run(NEW, "payOtFormsMonth_('HQ','2026-11')")['id:HQ-01'] || {}).ot, { [D]: 2 });

// ④ 沒有鏡像的店：同一個陣列、跟改動前逐筆相同、不讀別店
set(NEW, base());
vm.runInContext("globalThis.__same = payRequestsFor_('CF') === payClockRead('CF','requests')", NEW);
chk('④ 央廚（沒有鏡像列）：回傳的就是本店那個陣列本身', NEW.__same, true);
set(NEW, base()); run(NEW, "payOtFormsMonth_('SSLGF','2026-11')");
chk('④ 光復（沒有鏡像列）：只讀本店 requests／approved，不碰別店', NEW.__READS.filter((x) => !/^SSLGF\|/.test(x)), []);
let seed = 11, diffs = 0, n = 0;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
for (let i = 0; i < 300; i++) {
  const st = pick(['SSLGF', 'CF', 'MZTJS']);
  const rows = [];
  for (let k = 0; k < 8; k++) rows.push({ id: 'q' + k, kind: pick(['ot', 'trip', 'leave', 'miss']), status: pick(['approved', 'pending', 'rejected']),
    date: '2026-11-' + String(10 + Math.floor(rnd() * 20)), hours: Math.round(rnd() * 40) / 4, emp_id: pick(['E1', 'E2', 'HQ-01', '']), name: pick(['代號一', '代號二', ' 代號一 ']),
    voided_at: rnd() < 0.1 ? '2026-11-30' : '' });
  const T = { [st]: { requests: rows, approved: [{ date: '2026-11-11', emp_id: 'E1', mirror_src: '' }], events: [], leave: [], roster: [] },
    CF: { requests: [req({ id: 'zz', emp_id: 'E1', name: '代號一' })], approved: [] } };
  set(NEW, T); set(OLD, T);
  const a = JSON.stringify(run(NEW, `payOtFormsMonth_('${st}','2026-11')`)), b = JSON.stringify(run(OLD, `payOtFormsMonth_('${st}','2026-11')`));
  const ka = JSON.stringify(run(NEW, `payKzFacts_('${st}','2026-11')`)), kb = JSON.stringify(run(OLD, `payKzFacts_('${st}','2026-11')`));
  n++; if (a !== b || ka !== kb) diffs++;
}
chk('④ 沒有鏡像列的店：300 組隨機申請單，加班單表與曠職事實跟改動前逐字相同', [n, diffs], [300, 0]);

// ⑤ 讀來源店失敗：只看本店（甲照樣缺單，不會默默當成有單）
set(NEW, base(), STORES, { 'CF|requests': true });
M = run(NEW, "payOtFormsMonth_('HQ','2026-11')") || {};
chk('⑤ 央廚 requests 讀不到：甲沒有單（照現行）、總部自己的單照舊', [M['id:HQ-01'], (M['id:HQ-02'] || {}).ot], [undefined, { [D]: 1 }]);
chk('⑤ 央廚讀不到：甲 11/30 照樣列缺單 2H', J(NEW.__CHK(att(M['代號甲'] || { ot: {}, trip: {} }))).missing, [{ date: D, need: 2, have: 0 }]);
set(NEW, base(), STORES, { 'HQ|requests': true });
chk('⑤ 本店 requests 讀不到：照舊回 null（不檢查，跟改動前一樣）', run(NEW, "String(payOtFormsMonth_('HQ','2026-11'))"), 'null');
set(OLD, base(), STORES, { 'HQ|requests': true });
chk('⑤ 對照：改動前本店讀不到也是 null', run(OLD, "String(payOtFormsMonth_('HQ','2026-11'))"), 'null');
set(NEW, base(), STORES, { 'HQ|approved': true });
M = run(NEW, "payOtFormsMonth_('HQ','2026-11')") || {};
chk('⑤ 本店 approved 讀不到（判斷不了有沒有鏡像）：只看本店', [M['id:HQ-01'], (M['id:HQ-02'] || {}).ot], [undefined, { [D]: 1 }]);
set(NEW, base(), [{ code: 'HQ', clock_ss_id: 'ss-cf' }, { code: 'CF', clock_ss_id: 'ss-cf' }]);
chk('⑤ 總部指向的就是央廚那份打卡表（同一個 ID）：不重複讀', run(NEW, "payRequestsFor_('HQ')").map((r) => r.id), ['h1']);
const T5 = base(); T5.HQ.approved = HQ_APPR.concat([{ date: D, emp_id: 'HQ-05', mirror_src: 'HQ' }]);
set(NEW, T5);
chk('⑤ 鏡像列寫的來源是自己（HQ）：略過', run(NEW, "payOtFormsMonth_('HQ','2026-11')")['id:HQ-05'], undefined);

// ⑥ 疑似曠職的「那天有申請」：甲在央廚的單算進去；央廚其他人不算進總部
const T6 = base();
T6.CF.requests.push(req({ id: 'lv1', emp_id: 'HQ-01', name: '代號甲', kind: 'leave', status: 'pending', date: '2026-11-25', hours: 8 }));
T6.CF.requests.push(req({ id: 'lv2', emp_id: 'CF05', name: '代號丙', kind: 'leave', date: '2026-11-25', hours: 8 }));
Object.assign(T6.HQ, { events: [], leave: [], roster: [] });
set(NEW, T6); set(OLD, T6);
const K = run(NEW, "payKzFacts_('HQ','2026-11')"), Ko = run(OLD, "payKzFacts_('HQ','2026-11')");
chk('⑥ 改動前：甲在央廚的請假單（審核中）總部看不到', (Ko['HQ-01'] || {}).rq, {});
chk('⑥ 改動後：甲 11/20 出差單、11/25 請假單算「那天有申請」（加班單照現行不算）', (K['HQ-01'] || {}).rq, { '2026-11-20': 1, '2026-11-25': 1 });
chk('⑥ 央廚的人（CF05）不會出現在總部', K['CF05'], undefined);

// ⑦ 改動範圍：拿掉本功能（helpers/strip-hq-mirror-req）後跟改動前逐位元組相同（別支「跟舊基準比」的測試靠這個 helper）
//    （PR 274 總監工號重複提醒的 dup_id 3 行也在 Payroll.gs 裡：先用 helpers/strip-dir-dup-warn 換回舊寫法）
const OLD_SRC = execFileSync('git', ['-C', ROOT, 'show', BASE + ':apps-script/Payroll.gs'], { encoding: 'utf8' });
/* 疊在上面的「特休已用、年度上限已用不算鏡像列」（PR 253）也先換回原句（tests/helpers/strip-annual-mirror.js；範圍由 tests/annual-sick-mirror.test.js 守）；沒有那幾處＝原樣。
   2026-12-03 PR 253 換基準到 afb860c 時補上，同該 PR 對 att-save-no-freeze／comp-xstore／director-exempt 的做法 */
const AMX = require('./helpers/strip-annual-mirror')(read('Payroll.gs'));
chk('⑦ 鏡像列排除那幾處：要嘛全部都在、要嘛全部都不在', AMX.missing.length === 0 || AMX.missing.length === AMX.n, true);
const CUR_SRC = AMX.missing.length === AMX.n ? read('Payroll.gs') : AMX.src;
chk('⑦ 拿掉 payRequestsFor_ 與兩處呼叫後，Payroll.gs 跟 ' + BASE + ' 逐位元組相同', require('./helpers/strip-hq-mirror-req')(require('./helpers/strip-dir-dup-warn')(CUR_SRC)) === OLD_SRC, true);

console.log('\n' + (f ? '❌' : '✅') + ' hq-mirror-requests：' + p + ' 過、' + f + ' 失敗');
process.exit(f ? 1 : 0);
