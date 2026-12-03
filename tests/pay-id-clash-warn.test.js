/**
 * 主檔工號＝打卡名冊上另一個人（姓名不同，含停用帳號）的帳號代碼 → 薪資頁灰字提醒（2026-12-02 主管「甲，加提醒」）
 *  暫定字句（payroll.html ID_CLASH_TPL）：「{主檔姓名}：主檔工號與打卡帳號「{帳號姓名}（已停用）」同號但姓名不同，這個帳號的打卡與假單會算到這位，請確認」
 *  口徑＝引擎取資料的同一個鍵（String(emp_id) 原樣）、同一份名冊（payClockRead(本計薪單位,'roster')）、同一份名單（payInRoster_）。
 *  ①payIdClash_ 判斷：同號不同名（啟用／停用）提醒；同號同名、主檔工號名冊沒有、別的計薪單位同工號、主檔停用不在計算名單、
 *    姓名只差空白／全形半形、帳號或主檔姓名空白 → 不提醒；主檔停用但離職日在本月以後 → 提醒；名冊讀不到、沒有打卡 → []
 *  ②payroll_month：有才帶 id_clash；拿掉 id_clash 後整份與改版前（afb860c；原為 336f00a）逐位元組相同；沒有同號時整份逐位元組相同；
 *    payroll_calc、鎖定回應逐位元組相同（金額、鎖月不動）；已鎖定月份不帶；payIdClash_ 丟例外時整份照常；
 *    跟 PR 274 的 dir_warn dup_id 同時成立兩個都帶；總監也提醒
 *  ③讀取次數：payroll_month 讀到的（門市, 分頁）種類與改版前完全相同（正式環境 payClockRead 有請求內快取 ⇒ 多 0 次 Google 讀取）；payRead 次數相同
 *  ④畫面：idClashRows 字句原文、（已停用）、esc()、多筆各一行；renderOtInfo 與 dir_warn 並存兩行都在；沒有就不多一行
 * 全部虛構門市與同仁；期望值手寫。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process'), crypto = require('crypto');
const { load, ftEmp, ptEmp } = require('./helpers/payroll-vm');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + g + '\n   規則要 ' + w); }
};
const J = (x) => JSON.parse(JSON.stringify(x));
const KEY = 'test-admin-key';
const AS = path.join(__dirname, '..', 'apps-script');
const NEWP = fs.readFileSync(path.join(AS, 'Payroll.gs'), 'utf8');
const SP = fs.readFileSync(path.join(AS, 'SchedPub.gs'), 'utf8');

// 改版前的基準：固定 commit。不用 origin/main（會跟著變）。
// 原為 336f00a（origin/main 4c21c88 ＋ PR 274 頭 031e860 的合併，sha1 5bca727bdac2）；2026-12-03 換基準到主線 afb860c（sha1 6acdc88aeb63）。
const BASE_COMMIT = 'afb860c', BASE_SHA1 = '6acdc88aeb63';
function loadBase() {
  let src;
  try { src = cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE_COMMIT + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { throw new Error('取不到比對基準 ' + BASE_COMMIT + ':apps-script/Payroll.gs（淺層複製？請 git fetch --unshallow）：' + String(e.message).split('\n')[0]); }
  const sha = crypto.createHash('sha1').update(src).digest('hex');
  if (sha.slice(0, BASE_SHA1.length) !== BASE_SHA1) throw new Error('比對基準內容不對：sha1 ' + sha.slice(0, 12) + '，應為 ' + BASE_SHA1);
  return src;
}
const OLDP = loadBase();

const STORES = () => [
  { code: 'SSLGF', name: '小辛辣光復', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' },
  { code: 'HQ', name: '總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'MZTHQ', name: '墨竹亭總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'SSLHQ', name: '小辛辣總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'MZTJS', name: '墨竹亭金山', clock_ss_id: 'ck-js', emp_prefix: '', active: 'true', support_group: '*' },
];
const HOLROWS = () => [
  { ym: '2026-11', red_days: 9, note: '', dates: '', store: '' },
  { ym: '2026-12', red_days: 9, note: '', dates: '2026-12-25', store: '' },
];
const AP = (date, emp_id, h) => ({ date, emp_id, name: '', periods: '09:00-' + (9 + h) + ':00', approved_hours: h, status_text: '', manager_name: '值班主管', entered_at: date + 'T23:00:00+08:00' });
const RO = (emp_id, name, active) => ({ emp_id, name, key: '', device_id: '', active: active === false ? 'FALSE' : 'TRUE' });

/* MZTHQ 主檔（計算名單＝在職，或停用但離職日在本月以後） */
const MASTER = () => [
  ftEmp({ emp_id: 'HQ-13', name: '總監丁', store: 'MZTHQ', base: 52000 }),           // 撞號（啟用帳號「別人甲」）；也是總監
  ftEmp({ emp_id: 'HQ-14', name: '同仁戊', store: 'MZTHQ' }),                         // 撞號（停用帳號「別人乙」）
  ftEmp({ emp_id: 'N01', name: '同仁乙', store: 'MZTHQ' }),                           // 名冊同號同名
  ftEmp({ emp_id: 'W01', name: '林小明', store: 'MZTHQ' }),                           // 名冊寫成「林　小明」（全形空白）
  ftEmp({ emp_id: 'W02', name: 'ＡＢ同仁', store: 'MZTHQ' }),                         // 名冊寫成「AB同仁」（半形）
  ftEmp({ emp_id: 'Z01', name: '同仁己', store: 'MZTHQ' }),                           // 名冊沒有這個工號
  ftEmp({ emp_id: 'X01', name: '離職庚', store: 'MZTHQ', active: 'false', leave_date: '' }),            // 停用、不在計算名單
  ftEmp({ emp_id: 'X02', name: '離職辛', store: 'MZTHQ', active: 'false', leave_date: '2026-12-20' }),  // 停用、離職日在本月 → 在計算名單
  ptEmp({ emp_id: 'B01', name: '計時壬', store: 'MZTHQ' }),                           // 名冊同號、姓名空白
  ftEmp({ emp_id: 'K01', name: '金山癸', store: 'MZTJS' }),                           // 別的計薪單位：工號 K01
];
const ROSTER = () => [
  RO('HQ-13', '別人甲'), RO('HQ-14', '別人乙', false), RO('N01', '同仁乙'), RO('W01', '林　小明'), RO('W02', 'AB同仁'),
  RO('X01', '別人丙'), RO('X02', '別人丁', false), RO('B01', ''),
  RO('K01', '總部某人'),   // MZTHQ 名冊有 K01（別人），但 K01 主檔在 MZTJS：金山的引擎讀金山名冊，不會讀到這一筆
];
function scene(over) {
  over = over || {};
  const master = over.master || MASTER();
  const clock = {
    MZTHQ: { roster: over.roster || ROSTER(), events: [], leave: [], requests: [], approved: [AP('2026-12-01', 'N01', 8), AP('2026-12-02', 'HQ-14', 8), AP('2026-12-03', 'B01', 6)] },
    MZTJS: { roster: over.rosterJs || [RO('K01', '金山癸')], events: [], leave: [], requests: [], approved: [AP('2026-12-01', 'K01', 8)] },
  };
  const data = { master, xmap: [], store: STORES(), holiday: HOLROWS(), config: [], run: [], item: [], input: [], bonus: [], audit: [],
    leave_type: [], leave_span: [], leave_event: [], cost_snapshot: [] };
  return { data, clock };
}
function env(sc, opt) {
  opt = opt || {};
  const s = load({ data: J(sc.data), clock: J(sc.clock), today: opt.today || '2027-01-05', payrollSrc: (opt.src || NEWP) + '\n' + SP });
  s.__PROPS = Object.assign({}, opt.props || {}); s.__KEYS = {};
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)};
    PropertiesService = { getScriptProperties: function () { return {
      getProperty: function (k) { return Object.prototype.hasOwnProperty.call(__PROPS, k) ? __PROPS[k] : null; },
      setProperty: function (k, v) { __PROPS[k] = String(v); } }; } };
    schedPubLoad_ = function () { return {}; };
    paySchedMissingAll_=function(){return [];};payUnapprovedAll_=function(){return [];};payCompNegatives=function(){return [];};payLeaveMismatch_=function(){return [];};
    (function(){ var orig = payClockRead; payClockRead = function (store, sheet) { __KEYS[payStore(store) + '|' + sheet] = true; return orig(store, sheet); }; })();`, s);
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
  return s;
}
const MON = (s, ym, st) => s.post('handlePayrollMonth', { ym: ym || '2026-12', store: st || 'MZTHQ' });
const calc = (s, ym, st) => s.post('handlePayrollCalc', { ym: ym || '2026-12', store: st || 'MZTHQ' });
const lock = (s, ym, st) => s.post('handlePayrollFinalize', { ym: ym || '2026-12', store: st || 'MZTHQ', lock: true, operator: '測試' });
const drop = (x) => { x = J(x); delete x.id_clash; return x; };
const WANT = [
  { emp_id: 'HQ-13', name: '總監丁', acct: '別人甲', acct_off: false },
  { emp_id: 'HQ-14', name: '同仁戊', acct: '別人乙', acct_off: true },
  { emp_id: 'X02', name: '離職辛', acct: '別人丁', acct_off: true },
];

console.log('══ ① payIdClash_ ══');
{
  const s = env(scene());
  const C = (st, ym, master) => J(s.call('payIdClash_', st, ym, master));
  const mz = MASTER().filter((m) => m.store === 'MZTHQ');
  const got = C('MZTHQ', '2026-12', mz);
  eq(got, WANT, '同號不同名：HQ-13（啟用帳號）、HQ-14（停用帳號）、X02（主檔停用但離職日在本月）各一筆，依主檔順序');
  const ids = got.map((x) => x.emp_id);
  eq(['N01', 'W01', 'W02', 'Z01', 'X01', 'B01'].filter((i) => ids.indexOf(i) >= 0), [], '不提醒：N01 同名、W01 全形空白、W02 全形英文、Z01 名冊沒有、X01 停用不在計算名單、B01 帳號姓名空白');
  eq(C('MZTJS', '2026-12', MASTER().filter((m) => m.store === 'MZTJS')), [], '別的計薪單位（金山 K01）：只看金山名冊（同引擎 payCollect 讀本計薪單位打卡表），MZTHQ 名冊的 K01 不算');
  eq(C('MZTHQ', '2026-12', MASTER().filter((m) => m.store === 'MZTJS')), [], '主檔列不屬於這個計薪單位：不檢查（payInRoster_ 同計算名單）');
  eq(C('MZTHQ', '2027-01', mz).map((x) => x.emp_id), ['HQ-13', 'HQ-14'], '2027-01：X02 離職日 12/20 不在計算名單 → 不提醒');
  // 主檔姓名空白：認不出是誰，不提醒
  eq(C('MZTHQ', '2026-12', [ftEmp({ emp_id: 'HQ-13', name: '  ', store: 'MZTHQ' })]), [], '主檔姓名空白 → 不提醒');
  // 鍵原樣比對（同引擎 collected[String(e.emp_id)]）：名冊 ' HQ-13'（多空白）引擎取不到 → 不提醒；數字工號 13 對 '13' → 提醒
  const s2 = env(scene({ roster: [RO(' HQ-13', '別人甲'), { emp_id: 13, name: '別人戊', active: true }] }));
  eq(J(s2.call('payIdClash_', 'MZTHQ', '2026-12', [ftEmp({ emp_id: 'HQ-13', name: '總監丁', store: 'MZTHQ' }), ftEmp({ emp_id: '13', name: '同仁子', store: 'MZTHQ' })])),
    [{ emp_id: '13', name: '同仁子', acct: '別人戊', acct_off: false }], '工號原樣比對（同引擎鍵）：名冊多空白的不算；數字 13 與文字 "13" 相同');
  // 同號兩個帳號（一個同名、一個不同名）：只列不同名的；同一帳號姓名重複兩列只列一次
  const s3 = env(scene({ roster: [RO('HQ-13', '總監丁'), RO('HQ-13', '別人甲', false), RO('HQ-13', '別人甲', false)] }));
  eq(J(s3.call('payIdClash_', 'MZTHQ', '2026-12', [ftEmp({ emp_id: 'HQ-13', name: '總監丁', store: 'MZTHQ' })])),
    [{ emp_id: 'HQ-13', name: '總監丁', acct: '別人甲', acct_off: true }], '同號有同名帳號＋不同名帳號：只列不同名那個，重複列只列一次');
  // 名冊讀不到：[]
  const s4 = env(scene());
  vm.runInContext('payClockRead = function () { throw new Error("讀不到"); };', s4);
  eq(J(s4.call('payIdClash_', 'MZTHQ', '2026-12', mz)), [], '名冊讀取丟例外 → []（不提醒）');
  const s5 = env(scene());
  vm.runInContext('payHasClock = function () { return false; };', s5);
  eq(J(s5.call('payIdClash_', 'MZTHQ', '2026-12', mz)), [], '沒有打卡的計薪單位 → []');
  eq(C('MZTHQ', '2026-12', null), [], '主檔 null → []');
  const s6 = env(scene({ roster: [] }));
  eq(J(s6.call('payIdClash_', 'MZTHQ', '2026-12', mz)), [], '名冊是空的 → []');
}

console.log('\n══ ② payroll_month ══');
{
  const sc = scene();
  const a = env(sc, { src: OLDP }), b = env(sc);
  calc(a); calc(b);
  const ma = MON(a), mb = MON(b);
  eq('id_clash' in ma, false, '前提（改版前）：沒有 id_clash');
  eq(mb.id_clash, WANT, '本版：草稿月份帶 id_clash（3 筆）');
  eq(JSON.stringify(drop(mb)) === JSON.stringify(ma), true, '拿掉 id_clash 後 payroll_month 整份（金額、明細、其他提醒）跟改版前逐位元組相同');
  eq(JSON.stringify(calc(b)) === JSON.stringify(calc(a)), true, 'payroll_calc 回應跟改版前逐位元組相同（金額、時數不動）');
  // 引擎行為對照（說明提醒為什麼成立）：HQ-14 帳號「別人乙」的 12/02 核定 8 小時，確實算到主檔 HQ-14 同仁戊
  const r14 = (calc(b).results || []).find((x) => x.emp_id === 'HQ-14');
  eq(r14 && r14.total_hours, 8, '對照：停用帳號「別人乙」(HQ-14) 的核定 8 小時算進主檔 HQ-14 同仁戊（引擎不看姓名，這就是要提醒的原因）');
  const la = lock(a), lb = lock(b);
  eq(JSON.stringify(lb) === JSON.stringify(la), true, '鎖定回應跟改版前逐位元組相同（鎖月判斷不動）');
  const fa = MON(a), fb = MON(b);
  eq(['id_clash' in fb, JSON.stringify(fb) === JSON.stringify(fa)], [false, true], '已鎖定月份：不帶 id_clash，整份跟改版前逐位元組相同');
}
{
  // 沒有同號不同名：整份逐位元組相同
  const rosterOk = ROSTER().filter((r) => ['HQ-13', 'HQ-14', 'X02'].indexOf(r.emp_id) < 0);
  const sc = scene({ roster: rosterOk });
  const a = env(sc, { src: OLDP }), b = env(sc);
  calc(a); calc(b);
  eq(JSON.stringify(MON(b)) === JSON.stringify(MON(a)), true, '沒有同號不同名：payroll_month 整份跟改版前逐位元組相同（不多欄位）');
  // 沒算過草稿的月份（run 不存在）也照常
  const a2 = env(sc, { src: OLDP }), b2 = env(sc);
  eq(JSON.stringify(MON(b2, '2026-11')) === JSON.stringify(MON(a2, '2026-11')), true, '沒有同號：其他月份（自動算草稿那條路）也逐位元組相同');
}
{
  // payIdClash_ 丟例外：不帶 id_clash，其他照常
  const sc = scene();
  const a = env(sc, { src: OLDP }), b = env(sc);
  vm.runInContext('payIdClash_ = function () { throw new Error("壞掉"); };', b);
  calc(a); calc(b);
  const mb = MON(b);
  eq([mb.ok, 'id_clash' in mb, JSON.stringify(mb) === JSON.stringify(MON(a))], [true, false, true], 'payIdClash_ 丟例外：payroll_month 照常成功、不帶 id_clash、整份跟改版前相同');
}
{
  // 跟 PR 274 dir_warn dup_id 同時成立：總監丁 HQ-13 主檔兩列（第二列是計時「別人甲」），名冊 HQ-13＝別人甲
  const master = MASTER().concat([ptEmp({ emp_id: 'HQ-13', name: '別人甲', store: 'MZTHQ' })]);
  const props = { PAY_DIR_LIST: JSON.stringify({ synced_at: '2026-12-01T10:00:00.000Z', rows: [{ emp_no: 'DZY061', name: '總監丁', title: 'hm', unit: 'dzy-hq' }] }) };
  const sc = scene({ master });
  const a = env(sc, { src: OLDP, props }), b = env(sc, { props });
  calc(a); calc(b);
  const ma = MON(a), mb = MON(b);
  eq(mb.dir_warn, [{ name: '總監丁', kind: 'dup_id', n: 2 }], '274 的 dir_warn：總監丁 dup_id 照樣帶');
  eq(mb.id_clash.filter((x) => x.emp_id === 'HQ-13'), [{ emp_id: 'HQ-13', name: '總監丁', acct: '別人甲', acct_off: false }], '同時 id_clash：總監丁那一列提醒；同號同名的「別人甲」主檔列不提醒');
  eq(JSON.stringify(drop(mb)) === JSON.stringify(ma), true, '兩個同時成立：拿掉 id_clash 後跟改版前逐位元組相同');
}

console.log('\n══ ③ 讀取次數 ══');
{
  const sc = scene();
  const a = env(sc, { src: OLDP }), b = env(sc);
  calc(a); calc(b);
  a.__KEYS = {}; b.__KEYS = {}; a.__COUNT = {}; b.__COUNT = {};
  vm.runInContext('__KEYS = {}; __COUNT = {};', a); vm.runInContext('__KEYS = {}; __COUNT = {};', b);
  MON(a); MON(b);
  const ka = Object.keys(vm.runInContext('__KEYS', a)).sort(), kb = Object.keys(vm.runInContext('__KEYS', b)).sort();
  eq([kb, ka.indexOf('MZTHQ|roster') >= 0], [ka, true], 'payroll_month 讀到的（門市|分頁）種類跟改版前相同（' + ka.join('、') + '）；名冊改版前就讀過 ⇒ 正式環境請求內快取命中，多 0 次讀取');
  const ca = vm.runInContext('__COUNT', a), cb = vm.runInContext('__COUNT', b);
  const pr = (c) => Object.keys(c).filter((k) => k.indexOf('payRead:') === 0).sort().map((k) => k + '=' + c[k]);
  eq(pr(cb), pr(ca), 'payRead 各分頁次數跟改版前相同（主檔用同一份 masterM，不多讀）');
  eq((cb['clock:roster'] || 0) - (ca['clock:roster'] || 0), 1, '（測試替身沒有快取）payClockRead roster 多呼叫 1 次＝正式環境命中 PAY_CLOCK_CACHE 的那一次');
}

console.log('\n══ ③b 改動範圍 ══');
{
  let same = false, why = '';
  try { same = require('./helpers/strip-id-clash')(NEWP) === OLDP; } catch (e) { why = String(e.message || e); }
  eq(same, true, 'Payroll.gs 拿掉本件兩處（payIdClash_ 函式、payroll_month 一行）後跟 ' + BASE_COMMIT + ' 逐字相同' + (why ? '：' + why : ''));
}

console.log('\n══ ④ 畫面（payroll.html）══');
{
  const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
  const grab = (name) => { const i = H.indexOf('function ' + name + '('); if (i < 0) throw new Error('找不到 ' + name); let d = 0, j = H.indexOf('{', i); for (; j < H.length; j++) { if (H[j] === '{') d++; else if (H[j] === '}' && --d === 0) break; } return H.slice(i, j + 1); };
  const constLine = (name) => { const m = new RegExp('\\nconst ' + name + "='[^'\\n]*';").exec(H); if (!m) throw new Error('找不到常數 ' + name); return m[0]; };
  const esc = (x) => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const ctx = { esc };
  vm.createContext(ctx); vm.runInContext(constLine('ID_CLASH_TPL') + constLine('ID_CLASH_OFF') + '\n' + grab('idClashRows') + '\n' + grab('dirWarnRows') + '\nthis.idClashRows=idClashRows;this.dirWarnRows=dirWarnRows;', ctx);
  eq(ctx.idClashRows([{ emp_id: 'HQ-13', name: '總監丁', acct: '別人甲', acct_off: false }]),
    ['<li style="color:var(--muted)">總監丁：主檔工號與打卡帳號「別人甲」同號但姓名不同，這個帳號的打卡與假單會算到這位，請確認</li>'], '啟用帳號：灰字一行，字句原文');
  eq(ctx.idClashRows([{ emp_id: 'HQ-14', name: '同仁戊', acct: '別人乙', acct_off: true }]),
    ['<li style="color:var(--muted)">同仁戊：主檔工號與打卡帳號「別人乙（已停用）」同號但姓名不同，這個帳號的打卡與假單會算到這位，請確認</li>'], '停用帳號：姓名後加「（已停用）」');
  eq(ctx.idClashRows([{ name: '<b>甲</b>&', acct: '$& {name} $1', acct_off: false }])[0],
    '<li style="color:var(--muted)">&lt;b&gt;甲&lt;/b&gt;&amp;：主檔工號與打卡帳號「$&amp; {name} $1」同號但姓名不同，這個帳號的打卡與假單會算到這位，請確認</li>', '姓名經過 esc()；姓名裡的 $&、{name} 不被當成替換符號');
  eq(ctx.idClashRows(WANT).length, 3, '多筆：各一行');
  eq([ctx.idClashRows([]), ctx.idClashRows(null)], [[], []], '沒有 → 不多一行');
  eq((H.match(/ID_CLASH_TPL='/g) || []).length, 1, '字句只定義一處（ID_CLASH_TPL）');
  eq(/ID_CLASH=r\.id_clash\|\|\[\]/.test(H), true, 'loadMonth 讀 payroll_month 的 id_clash');
  // renderOtInfo：跟 274 的 dir_warn dup_id 並存
  const fnSrc = (name) => { const m = new RegExp('\\n(async function|function) ' + name + '\\(').exec(H); const start = m.index + 1, rest = H.slice(start + 10); const nx = /\n(async function |function |\/\* ═|let |const )/.exec(rest); return H.slice(start, start + 10 + nx.index); };
  const render = (idc, dw) => {
    const box = { innerHTML: '' };
    const c2 = { console, $: () => box, ROSTER_MISS: [], SAME_NAME: [], RESULTS: [], OT_PERIOD: {}, OT_MONTH_CAP: 54, NOT_IN_PAY: [], ZERO_RATIO: [], LEAVE_MM: [], HOL_GAP: [], esc, r2: (v) => Math.round(v * 100) / 100 };
    if (idc) c2.ID_CLASH = idc;
    if (dw) c2.DIR_WARN = dw;
    vm.createContext(c2);
    vm.runInContext(constLine('ID_CLASH_TPL') + constLine('ID_CLASH_OFF') + '\n' + grab('idClashRows') + '\n' + grab('dirWarnRows') + '\n' + fnSrc('renderOtInfo') + '\nrenderOtInfo({});', c2);
    return box.innerHTML;
  };
  const both = render([WANT[0]], [{ name: '總監丁', kind: 'dup_id', n: 2 }]);
  eq([both.indexOf('主檔工號重複，這位不當總監處理：總監丁') >= 0, both.indexOf('總監丁：主檔工號與打卡帳號「別人甲」同號但姓名不同') >= 0, (both.match(/<li /g) || []).length],
    [true, true, 2], 'renderOtInfo：dir_warn dup_id 與 id_clash 同時成立 → 兩行都在');
  eq(both.indexOf('<h3 style="margin:0 0 6px">工號、加班與班表提醒</h3>') >= 0, true, '提醒區標題含「工號」');
  eq(render([], null), '', '沒有任何提醒 → 提醒區空白');
  eq(render(undefined, null), '', '沒有 ID_CLASH 變數（舊測試只抽 renderOtInfo）也不會壞');
  const G = fs.readFileSync(path.join(__dirname, '..', 'payroll-guide.html'), 'utf8');
  eq(G.indexOf('主檔工號與打卡名冊上另一個姓名不同的帳號') > 0, true, 'payroll-guide.html 有對應說明');
}
console.log(`\n結果：${pass} 過、${fail} 失敗`);
process.exit(fail ? 1 : 0);
