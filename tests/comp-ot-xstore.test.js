/* 補休抵加班也算支援店帳號的補休（2026-12-01 主管定案：「不分主店跟支援連加班費計算一起改」「加班費不分主店與支援，11月開始」；
 *   三個細節「都照本店做法」；支援帳號認定共用補休帳 r7 那一套）
 *
 * 規則（白話）：
 *   2026-11 起（PAY_COMP_XOT_FROM）的正職，當月拿來抵加班的補休＝本店打卡表 leave 分頁的補休（改版前就這樣）
 *     ＋時數有帶進這位薪資的支援店帳號、那家打卡表 leave 分頁的補休（帳號認定＝payCompXsup_().accts，同補休帳 r7；認人＝那家名冊同名只有一列；鏡像列不算）。
 *   抵的順序與限制照本店（payOtDailySum 沒動）：照加班日期早到晚，每天先抵 1.34、再抵 1.67；休息日只抵前 2 小時；例假、國定假日、選舉日不抵；
 *     抵不掉的記 comp_over_h，鎖月擋 comp_over（既有字句）。計時不抵、也不讀。
 *   只看 leave 分頁（核定時寫入）：審核中、已核准還沒核定的補休申請不抵（同本店），作廢時 leave 列會被搬走。
 *   讀不到（支援店 leave／名冊分頁讀不到或不存在、對照表讀不到、補休帳認到的帳號不在這次時數帶入裡）不當 0：ot_info.comp_xerr，鎖月 recheck_failed（沿用 r7 字句）。
 *   2026-10 以前：一張表都不多讀，輸出跟 717195f 逐位元組相同。
 *
 * 手算對照（全部寫死，不從程式反推）：月工資 M＝30000＋3000＋3000＋3000＋伙食 2000＝41000；R＝M÷240＝170.8333；1.34R＝228.9167；1.67R＝285.2917；一日＝M÷30。
 *   A  11/03 本店 10H（1.34×2）、11/05 本店 11H（1.34×2＋1.67×1）；支援補休 3 → 抵 11/03 的 2、11/05 的 1.34 段 1。
 *      基準 1.34×4＝915.67→916、1.67×1＝285；新 1.34×1＝229、1.67×1＝285 → 實付 −687。
 *   A2 11/03 11H（1.34×2＋1.67×1）、11/05 10H（1.34×2）；支援補休 3 → 先抵 11/03 的 1.34 段 2、再 11/03 的 1.67 段 1（日期優先，同一天先 1.34）。
 *      基準 916＋285＝1201；新 1.34×2＝457.83→458 → −743。
 *   B  11/08 休息日在支援店上 5H（前 2H×1.34、3–8H×1.67）；支援補休 3 → 只抵前 2H，抵不掉 1 → comp_over 1。
 *      基準 (2×1.34＋3×1.67)×R＝1313.69→1314；新 3×1.67×R＝855.88→856 → −458。
 *   C  11/09 例假上 10H；支援補休 1 → 抵不掉 1，金額不變。D 國定假日 11/11 同。E 選舉日 11/12 同。
 *   F  計時有支援帳號、支援店有補休 3 → 不讀名冊／不抵，輸出與讀表順序跟基準相同。
 *   G  本店補休 1（11/20）＋支援補休 2（同一天 11/20）＝3（不同打卡表相加）：基準只抵 1 → 1.34×3＝687；新 1.34×1＝229 → −458。
 *   J  支援補休 10/31 2、11/01 0.5、11/30 1、12/01 2 → 11 月只算 1.5：1.34×2.5＝572.29→572 → −344。
 *   P  月中草稿（今天 11/20＝算到 11/19）：支援補休 11/18 1、11/25 2 → 只算 1。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), cp = require('child_process');
const { load, ftEmp, ptEmp } = require('./helpers/payroll-vm');
const ROOT = path.join(__dirname, '..');
const KEY = 'test-admin-key';
const J = (x) => JSON.parse(JSON.stringify(x));
const SRC_NEW = process.env.COMP_OT_SRC ? fs.readFileSync(process.env.COMP_OT_SRC, 'utf8') : fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const BASE_COMMIT = '717195fe787f3260b5d84050c54dc603d68510aa', BASE_SHA1 = '9078bd1ad133';
const SRC_OLD = (() => {
  const s = cp.execFileSync('git', ['-C', ROOT, 'show', BASE_COMMIT + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const h = require('crypto').createHash('sha1').update(s).digest('hex');
  if (h.slice(0, 12) !== BASE_SHA1) throw new Error('比對基準內容不對：' + h.slice(0, 12));
  return s;
})();

let pass = 0, fail = 0;
const eq = (got, want, n) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '\n    得到 ' + JSON.stringify(got) + '\n    應為 ' + JSON.stringify(want))); };

/* ── 假環境：門市表 clock_ss_id 指到 CK 的鍵；W.THROW(store, sheet) 回 true＝丟例外；W.MISSING＝['ck-lzl|leave']＝分頁不存在 ── */
const STORES = () => [
  { code: 'SSLGF', name: '小辛辣光復', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' },
  { code: 'HQ', name: '總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: '*' },
  { code: 'MZTHQ', name: '墨竹亭總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: 'mzt' },
  { code: 'MZTLZL', name: '墨竹亭六張犁', clock_ss_id: 'ck-lzl', emp_prefix: '', active: 'true', support_group: 'mzt' },
  { code: 'MZTGF', name: '墨竹亭光復', clock_ss_id: 'ck-gf', emp_prefix: '', active: 'true', support_group: 'mzt' },
];
const XROW = (no, pay, acct, id, o) => Object.assign({ emp_no: no, pay_store: pay, acct_store: acct, emp_id: id, not_support: 'false', state: 'confirmed', synced_at: '2026-11-20T09:00:00+08:00' }, o);
const AP = (date, emp_id, h) => ({ date, emp_id, name: '', periods: '09:00-' + (9 + h) + ':00', approved_hours: h, status_text: '', manager_name: '值班主管', entered_at: date + 'T23:00:00+08:00' });
const LV = (date, name, type, h, o) => Object.assign({ '日期': date, '姓名': name, '假別': type, '時數': h }, o || {});
const RQ = (id, emp, date, kind, o) => Object.assign({ id, emp_id: emp, name: '甲員', kind, date, leave_type: '', start: '', end: '', hours: 1, status: 'approved', voided_at: '' }, o);

/** 基本情境：甲員 Z10 主檔在 MZTHQ（總部表），六張犁帳號 LZ13 時數帶進來；ot＝加班單（避開缺加班單擋項，不影響金額） */
function scene(o) {
  o = o || {};
  const master = [ftEmp({ emp_id: 'Z10', name: '甲員', store: 'MZTHQ' }), ptEmp({ emp_id: 'P01', name: '丙員', store: 'MZTHQ' })];
  const xmap = [XROW('E132', 'MZTHQ', 'HQ', 'Z10'), XROW('E132', 'MZTHQ', 'MZTLZL', 'LZ13'), XROW('E140', 'MZTHQ', 'HQ', 'P01'), XROW('E140', 'MZTHQ', 'MZTLZL', 'LZ14')];
  const ck = {
    'ck-hq': { roster: [{ emp_id: 'Z10', name: '甲員', active: true }, { emp_id: 'P01', name: '丙員', active: true }], events: [], approved: [], leave: [], requests: [] },
    'ck-lzl': { roster: [{ emp_id: 'LZ13', name: '甲員', active: true }, { emp_id: 'LZ14', name: '丙員', active: true }, { emp_id: 'LZ20', name: '丁員', active: true }], events: [], approved: [], leave: [], requests: [] },
    'ck-gf': { roster: [], events: [], approved: [], leave: [], requests: [] },
    LOCAL: { roster: [], events: [], approved: [], leave: [], requests: [] },
  };
  const data = { master, xmap, store: STORES(), holiday: [{ ym: '2026-11', red_days: 9, note: '', dates: o.holDates || '', store: '' }, { ym: '2026-10', red_days: 9, note: '', dates: '', store: '' }],
    config: [], run: [], item: [], input: [], bonus: [], audit: [], leave_type: [], leave_span: [], leave_event: [], cost_snapshot: [], hol_emp: o.holEmp || [] };
  return { data, ck, sched: o.sched || {} };
}
function env(sc, opt) {
  opt = opt || {};
  const s = load({ data: J(sc.data), clock: {}, today: opt.today || '2026-12-02', payrollSrc: opt.src || SRC_NEW });
  s.__CK = J(sc.ck); s.__READS = []; s.__PREADS = []; s.__SCHED = J(sc.sched); s.__MISSING = opt.missing || [];
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)};
    getSS = function () { return null; };   // 補休帳的對照表改走 payRead（假資料）；選舉假名單也走 payRead
    payClockRead = function (store, sheet) {
      var row = (__DATA.store || []).filter(function (x) { return String(x.code) === String(store); })[0];
      var id = row && row.clock_ss_id ? row.clock_ss_id : 'LOCAL';
      __READS.push(store + ':' + sheet);
      if (globalThis.__THROW && globalThis.__THROW(id, sheet)) throw new Error('打不開 ' + store + ' ' + sheet);
      if (globalThis.__ALIAS && globalThis.__ALIAS[id]) id = globalThis.__ALIAS[id];   // 兩種寫法指到同一份表（G3）
      if (__MISSING.indexOf(id + '|' + sheet) >= 0) { if (typeof PAY_CLOCK_MISSING !== 'undefined') PAY_CLOCK_MISSING[payStore(store) + '|' + sheet] = true; return []; }
      return ((__CK[id] || {})[sheet] || []).map(function (r) { return Object.assign({}, r); });
    };
    var __prc = payRead; payRead = function (k) { __PREADS.push(k); return __prc(k); };   // 薪資分頁讀了哪些（隨機段比對讀表次數用）
    paySchedIndex_ = function () { return {}; };
    paySchedMonth_ = function (ym, st, emps) { var o = {}; emps.forEach(function (e) { o[e.emp_id] = JSON.parse(JSON.stringify(__SCHED[e.emp_id] || {})); }); return o; };
    paySchedMissingAll_ = function () { return []; }; payUnapprovedAll_ = function () { return []; }; payLeaveMismatch_ = function () { return []; };`, s);
  if (opt.pre) vm.runInContext(opt.pre, s);
  s.post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
  return s;
}
const calc = (s, ym, st) => s.post('handlePayrollCalc', { ym: ym || '2026-11', store: st || 'MZTHQ' });
const lock = (s, ym, st) => s.post('handlePayrollFinalize', { ym: ym || '2026-11', store: st || 'MZTHQ', lock: true });
const one = (r, id) => (r.results || []).find((x) => x.emp_id === (id || 'Z10')) || null;
const ot = (x) => [].concat(x.earn || []).filter((i) => /^ot_/.test(i.item_key)).map((i) => [i.item_key, i.qty, i.amount]);
const oi = (x, k) => (x.ot_info || {})[k];
const both = (sc, opt, ym, st) => { const a = calc(env(sc, Object.assign({}, opt, { src: SRC_OLD })), ym, st), b = calc(env(sc, opt), ym, st); return { a, b, A: one(a), B: one(b) }; };
/* A 的加班日（本店 11/03 10H、11/05 11H） */
const homeA = (ck) => { ck['ck-hq'].approved.push(AP('2026-11-03', 'Z10', 10), AP('2026-11-05', 'Z10', 11)); };
const supComp = (ck, date, h, name, o) => { ck['ck-lzl'].leave.push(LV(date, name || '甲員', '補休', h, o)); };

console.log('══ 1) 抵扣順序：平日 1.34 → 1.67、照日期 ══');
{
  const sc = scene(); homeA(sc.ck); supComp(sc.ck, '2026-11-20', 3);
  const { A, B } = both(sc);
  eq([ot(A), oi(A, 'comp_h')], [[['ot_w43', 4, 916], ['ot_w53', 1, 285]], 0], 'A 基準（717195f）：支援補休不抵，1.34×4＝916、1.67×1＝285');
  eq([ot(B), oi(B, 'comp_h'), oi(B, 'comp_over_h'), B.net - A.net], [[['ot_w43', 1, 229], ['ot_w53', 1, 285]], 3, 0, -687], 'A 新版：支援補休 3 抵 11/03 的 1.34×2、11/05 的 1.34×1 → 1.34×1＝229，實付 −687');
  const sc2 = scene(); sc2.ck['ck-hq'].approved.push(AP('2026-11-03', 'Z10', 11), AP('2026-11-05', 'Z10', 10)); supComp(sc2.ck, '2026-11-20', 3);
  const r2 = both(sc2);
  eq([ot(r2.A), ot(r2.B), r2.B.net - r2.A.net], [[['ot_w43', 4, 916], ['ot_w53', 1, 285]], [['ot_w43', 2, 458]], -743],
    'A2：先抵較早那天（11/03）的 1.34 段 2、再同一天的 1.67 段 1，11/05 的 1.34×2＝458 留著 → −743');
}

console.log('\n══ 2) 休息日只抵前 2 小時；例假、國定假日、選舉日不抵 ══');
{
  const sc = scene({ sched: { Z10: { '2026-11-08': { t: 'H' } } } });
  sc.ck['ck-lzl'].approved.push(AP('2026-11-08', 'LZ13', 5)); supComp(sc.ck, '2026-11-20', 3);
  sc.ck['ck-lzl'].requests.push(RQ('ot1', 'LZ13', '2026-11-08', 'ot', { hours: 5 }), RQ('ot2', 'LZ13', '2026-11-04', 'ot', { hours: 2 }));   // ot2 只讓補休帳不是負的（才走得到 comp_over 那道），那天沒有核定時數、不影響薪資
  const { A, B, b } = both(sc);
  eq([ot(A), ot(B), oi(B, 'comp_h'), oi(B, 'comp_over_h'), B.net - A.net], [[['ot_rest', 5, 1314]], [['ot_rest', 3, 856]], 2, 1, -458],
    'B 休息日（在支援店上 5H）：補休 3 只抵前 2H，1.67 段 3H 照付 856、抵不掉 1 → −458');
  const s = env(sc); s.post('handlePayrollCalc', { ym: '2026-11', store: 'MZTHQ' });
  const L = lock(s);
  eq([L.error, (L.list || []).map((x) => [x.name, x.h])], ['comp_over', [['甲員', 1]]], 'B 鎖月：抵不掉的 1 小時照現行擋 comp_over（既有字句）');
  void b;
}
{
  const sc = scene({ sched: { Z10: { '2026-11-09': { t: 'R' } } } });
  sc.ck['ck-hq'].approved.push(AP('2026-11-09', 'Z10', 10)); supComp(sc.ck, '2026-11-20', 1);
  const { A, B } = both(sc);
  eq([B.net - A.net, ot(B), oi(B, 'comp_h'), oi(B, 'comp_over_h')], [0, ot(A), 0, 1], 'C 例假 10H：支援補休 1 不能抵，金額不變、抵不掉 1');
}
{
  const sc = scene({ holDates: '2026-11-11' });
  sc.ck['ck-hq'].approved.push(AP('2026-11-11', 'Z10', 10)); supComp(sc.ck, '2026-11-20', 1);
  const { A, B } = both(sc);
  eq([B.net - A.net, oi(B, 'comp_h'), oi(B, 'comp_over_h'), (B.ot_info.hol || []).length], [0, 0, 1, 1], 'D 國定假日 10H：不能抵，抵不掉 1');
}
{
  const sc = scene({ sched: { Z10: { '2026-11-12': { t: 'W' } } }, holEmp: [{ ym: '2026-11', store: 'MZTHQ', date: '2026-11-12', emp_id: 'Z10' }] });
  sc.ck['ck-hq'].approved.push(AP('2026-11-12', 'Z10', 10)); supComp(sc.ck, '2026-11-20', 1);
  const { A, B } = both(sc);
  eq([B.net - A.net, oi(B, 'comp_h'), oi(B, 'comp_over_h'), B.ot_info.elec], [0, 0, 1, ['2026-11-12']], 'E 選舉日 10H：照國定假日不能抵，抵不掉 1');
}

console.log('\n══ 3) 計時不抵、不讀 ══');
{
  const sc = scene(); sc.data.xmap = sc.data.xmap.filter((x) => x.emp_id !== 'LZ13');   // 只有計時丙員有支援帳號
  sc.ck['ck-hq'].approved.push(AP('2026-11-03', 'P01', 10)); sc.ck['ck-lzl'].approved.push(AP('2026-11-04', 'LZ14', 6)); supComp(sc.ck, '2026-11-20', 3, '丙員');
  const so = env(sc, { src: SRC_OLD }), sn = env(sc);
  const a = calc(so), b = calc(sn);
  eq([JSON.stringify(one(a, 'P01')) === JSON.stringify(one(b, 'P01')), JSON.stringify(so.__READS) === JSON.stringify(sn.__READS)], [true, true], 'F 計時：輸出逐位元組相同、讀表順序相同（沒讀六張犁名冊）');
}

console.log('\n══ 4) 作廢、還沒核定的申請 ══');
{
  const sc = scene(); homeA(sc.ck);
  sc.ck['ck-lzl'].requests.push(RQ('v1', 'LZ13', '2026-11-20', 'leave', { leave_type: '補休', hours: 3, status: 'voided', voided_at: '2026-11-21T10:00:00+08:00' }));
  const r = both(sc);
  eq(JSON.stringify(r.A) === JSON.stringify(r.B), true, 'H1 支援帳號的補休單已作廢（leave 列已搬走）：不抵、跟基準逐位元組相同');
  const sc2 = scene(); homeA(sc2.ck);
  sc2.ck['ck-lzl'].requests.push(RQ('a1', 'LZ13', '2026-11-20', 'leave', { leave_type: '補休', hours: 3, status: 'approved', voided_at: '2026-11-21T10:00:00+08:00' }));
  sc2.ck['ck-lzl'].requests.push(RQ('a2', 'LZ13', '2026-11-21', 'leave', { leave_type: '補休', hours: 2, status: 'pending' }));
  sc2.ck['ck-lzl'].requests.push(RQ('a3', 'LZ13', '2026-11-22', 'leave', { leave_type: '補休', hours: 1, status: 'approved' }));
  const r2 = both(sc2);
  eq(JSON.stringify(r2.A) === JSON.stringify(r2.B), true, 'H2 有作廢標記、審核中、已核准還沒核定（leave 分頁沒有列）的補休申請：都不抵（照本店只看 leave 分頁），跟基準相同');
}

console.log('\n══ 5) 同名、兩個總部代號共用同一張打卡表；主店與支援同一天都有補休 ══');
{
  const sc = scene(); homeA(sc.ck);
  sc.data.xmap.push(XROW('E132', 'MZTHQ', 'MZTHQ', 'Z10'), XROW('E132', 'MZTHQ', 'SSLHQ', 'Z10'));   // 同一張總部表的另兩個代號（SSLHQ 不在門市表）
  sc.ck['ck-hq'].leave.push(LV('2026-11-20', '甲員', '補休', 1)); supComp(sc.ck, '2026-11-20', 2);
  const { A, B } = both(sc);
  eq([oi(A, 'comp_h'), ot(A)], [1, [['ot_w43', 3, 687], ['ot_w53', 1, 285]]], 'G 基準：只抵本店補休 1');
  eq([oi(B, 'comp_h'), ot(B), B.net - A.net], [3, [['ot_w43', 1, 229], ['ot_w53', 1, 285]], -458], 'G 新版：本店 1＋支援 2（同一天、不同打卡表相加）＝3；總部表只算一次（HQ／MZTHQ 帳號不當支援）→ −458');
  const sc2 = scene(); homeA(sc2.ck);
  sc2.data.store.push({ code: 'SSLHQ', name: '小辛辣總部', clock_ss_id: 'ck-hq', emp_prefix: '', active: 'true', support_group: 'sxl' });
  sc2.data.xmap = [XROW('E132', 'MZTHQ', 'HQ', 'Z10'), XROW('E132', 'MZTHQ', 'MZTLZL', 'LZ13'), XROW('E132', 'MZTHQ', 'SSLHQ', 'HQ10b')];
  sc2.ck['ck-hq'].roster.push({ emp_id: 'HQ10b', name: '甲員Ｂ', active: true });   // 總部表上另一個帳號（名冊另一個名字）
  sc2.ck['ck-hq'].leave.push(LV('2026-11-20', '甲員', '補休', 1), LV('2026-11-21', '甲員Ｂ', '補休', 1)); supComp(sc2.ck, '2026-11-20', 2);
  const r2 = both(sc2);
  eq([oi(r2.A, 'comp_h'), oi(r2.B, 'comp_h'), r2.B.net - r2.A.net], [1, 3, -458], 'G2 同一張總部表另有別的代號帳號（SSLHQ／HQ10b）：跟本店共用打卡表＝不當支援，它的補休不抵（3，不是 4）');
}

{
  // G3：預設店（SSLGF，打卡表留空＝本系統試算表）跟明填同一份 ID 的代號（SSLX）是同一份表；自動帶入核心比原字串會把 SSLX 帳號當支援，
  //     補休帳 r7 用正規化後的識別排除（hist＝本店）→ 薪資抵加班也不算它（同 r7），本店那份 leave 只照姓名算一次
  const sc = scene();
  sc.data.store.push({ code: 'SSLX', name: '小辛辣別名', clock_ss_id: 'SELF-ID', emp_prefix: '', active: 'true', support_group: 'sxl' });
  sc.data.master = [ftEmp({ emp_id: 'E05', name: '甲員', store: 'SSLGF' })];
  sc.data.xmap = [XROW('E300', 'SSLGF', 'SSLGF', 'E05'), XROW('E300', 'SSLGF', 'SSLX', 'X05')];
  sc.ck.LOCAL.roster = [{ emp_id: 'E05', name: '甲員', active: true }, { emp_id: 'X05', name: '甲員二', active: true }];
  sc.ck.LOCAL.approved.push(AP('2026-11-03', 'E05', 10), AP('2026-11-05', 'E05', 11));
  sc.ck.LOCAL.leave.push(LV('2026-11-20', '甲員二', '補休', 3));
  const pre = "spreadsheetId = function () { return 'SELF-ID'; }; globalThis.__ALIAS = { 'SELF-ID': 'LOCAL' };";
  const a = calc(env(sc, { src: SRC_OLD, pre }), '2026-11', 'SSLGF'), b = calc(env(sc, { pre }), '2026-11', 'SSLGF');
  eq([JSON.stringify(one(a, 'E05')) === JSON.stringify(one(b, 'E05')), oi(one(b, 'E05'), 'comp_h'), oi(one(b, 'E05'), 'comp_xerr')], [true, 0, undefined],
    'G3 預設店留空與明填同一份 ID 的別名帳號：跟本店同一份表＝不當支援（同補休帳 r7），不多抵');
}

{
  // S：兩家支援店（六張犁 LZ13、光復 GF13）都有補休：不同打卡表相加 1＋2＝3（同本店與支援相加）
  const sc = scene(); homeA(sc.ck);
  sc.data.xmap.push(XROW('E132', 'MZTHQ', 'MZTGF', 'GF13'));
  sc.ck['ck-gf'].roster = [{ emp_id: 'GF13', name: '甲員', active: true }];
  supComp(sc.ck, '2026-11-20', 1); sc.ck['ck-gf'].leave.push(LV('2026-11-21', '甲員', '補休', 2));
  const { A, B } = both(sc);
  eq([oi(B, 'comp_h'), ot(B), B.net - A.net], [3, [['ot_w43', 1, 229], ['ot_w53', 1, 285]], -687], 'S 兩家支援店各有補休 1、2：相加 3 → 跟 A 一樣 −687');
}

console.log('\n══ 6) 月底月初、月中草稿 ══');
{
  const sc = scene(); homeA(sc.ck);
  supComp(sc.ck, '2026-10-31', 2); supComp(sc.ck, '2026-11-01', 0.5); supComp(sc.ck, '2026-11-30', 1); supComp(sc.ck, '2026-12-01', 2);
  const { A, B } = both(sc);
  eq([oi(B, 'comp_h'), ot(B), B.net - A.net], [1.5, [['ot_w43', 2.5, 572], ['ot_w53', 1, 285]], -344], 'J 10/31、12/01 不算，11/01＋11/30＝1.5 → 1.34×2.5＝572，−344');
}
{
  const sc = scene(); sc.ck['ck-hq'].approved.push(AP('2026-11-03', 'Z10', 10)); supComp(sc.ck, '2026-11-18', 1); supComp(sc.ck, '2026-11-25', 2);
  const s = env(sc, { today: '2026-11-20' }); const r = calc(s); const B = one(r);
  eq([r.as_of || (r.asof && r.asof.as_of) || null, oi(B, 'comp_h'), ot(B)], ['2026-11-19', 1, [['ot_w43', 1, 229]]], 'P 月中草稿算到 11/19：11/25 的支援補休還不算（只算 11/18 的 1）');
}

console.log('\n══ 7) 讀不到不當 0 ══');
function errCase(label, setup, opt) {
  const sc = scene(); homeA(sc.ck); supComp(sc.ck, '2026-11-20', 3);
  if (setup) setup(sc);
  const s = env(sc, opt); const r = calc(s); const B = one(r);
  return { r, B, s, label };
}
{
  const x = errCase('leave 讀不到', null, { pre: "__THROW = function (id, sh) { return id === 'ck-lzl' && sh === 'leave'; };" });
  eq([x.r.ok, oi(x.B, 'comp_xerr'), oi(x.B, 'comp_h')], [true, true, 0], 'K1 支援店 leave 分頁讀不到：計算照樣完成、ot_info.comp_xerr、不抵（不當成「沒有補休」靜默放過）');
  const x2 = errCase('leave 不存在', null, { missing: ['ck-lzl|leave'] });
  eq(oi(x2.B, 'comp_xerr'), true, 'K2 支援店 leave 分頁不存在（試算表開得起來）：comp_xerr');
  const x3 = errCase('名冊讀不到', null, { pre: "__THROW = function (id, sh) { return id === 'ck-lzl' && sh === 'roster'; };" });
  eq([oi(x3.B, 'comp_xerr'), oi(x3.B, 'comp_h')], [true, 0], 'K3 支援店名冊讀不到（leave 列對不回帳號）：comp_xerr');
  // K4：對照表整個讀不到 → 自動帶入本身就是空的（支援時數也沒帶進來，改版前就這樣），薪資這邊跟基準相同；鎖月時補休帳 r7 讀不到對照表 → recheck_failed
  const sc4 = scene(); homeA(sc4.ck); supComp(sc4.ck, '2026-11-20', 3);
  const preX = "var __pr = payRead; payRead = function (k) { if (k === 'xmap') throw new Error('對照表打不開'); return __pr(k); };";
  const k4 = both(sc4, { pre: preX });
  const s4 = env(sc4, { pre: preX }); calc(s4);
  eq([JSON.stringify(k4.A) === JSON.stringify(k4.B), lock(s4).error], [true, 'recheck_failed'], 'K4 對照表讀不到：薪資跟基準相同（支援時數也沒帶）、鎖月由補休帳 r7 擋 recheck_failed');
  // K5：時數帶入讀到的對照表跟補休帳讀到的不一樣（第一次讀少了六張犁那列）：補休帳認到的六張犁帳號不在這次時數帶入裡 → 不抵、comp_xerr；光復那個帳號照抵
  const sc5 = scene(); homeA(sc5.ck); supComp(sc5.ck, '2026-11-20', 3);
  sc5.data.xmap.push(XROW('E132', 'MZTHQ', 'MZTGF', 'GF13')); sc5.ck['ck-gf'].roster = [{ emp_id: 'GF13', name: '甲員', active: true }]; sc5.ck['ck-gf'].leave.push(LV('2026-11-21', '甲員', '補休', 1));
  const x5 = (() => { const s = env(sc5, { pre: "var __pr = payRead, __n = 0; payRead = function (k) { var r = __pr(k); if (k === 'xmap' && __n++ === 0) r = r.filter(function (x) { return x.acct_store !== 'MZTLZL'; }); return r; };" }); return one(calc(s)); })();
  eq([oi(x5, 'comp_xerr'), oi(x5, 'comp_h')], [true, 1], 'K5 時數帶入與補休帳讀到的對照表不同：沒帶時數的帳號不抵、comp_xerr；有帶的照抵 1');
  // K7：時數帶入讀到對照表、補休帳那邊再讀卻讀不到（正式環境同一請求有快取，這裡用假環境逼出來）→ 帳號清單讀不全 → comp_xerr
  const x7 = errCase('補休帳讀對照表失敗', null, { pre: "var __pr = payRead, __n = 0; payRead = function (k) { if (k === 'xmap' && __n++ > 0) throw new Error('第二次打不開'); return __pr(k); };" });
  eq([oi(x7.B, 'comp_xerr'), oi(x7.B, 'comp_h')], [true, 0], 'K7 補休帳那邊讀對照表失敗（時數帶入讀得到）：comp_xerr、不抵');
  const sc6 = scene(); homeA(sc6.ck);
  const n6 = both(sc6, { pre: "__THROW = function (id, sh) { return id === 'ck-lzl' && sh === 'roster'; };" });
  eq([oi(n6.B, 'comp_xerr'), JSON.stringify(n6.A) === JSON.stringify(n6.B)], [undefined, true], 'K6 支援店沒有補休列時不讀名冊：名冊壞了也不標、跟基準相同');
}

console.log('\n══ 8) 鎖月：comp_xerr → recheck_failed（沿用 r7 字句）；草稿與重算旗標不同 → stale_run ══');
{
  const base = () => { const sc = scene(); homeA(sc.ck); return sc; };
  // 只在算薪水時讀不到（補休帳那段讀得到）：r7 的補休帳不會擋，靠 comp_xerr 擋
  const inCalc = "var __hc = handlePayrollCalc; handlePayrollCalc = function (b) { globalThis.__IN = 1; try { return __hc(b); } finally { globalThis.__IN = 0; } };";
  const sc = base(); supComp(sc.ck, '2026-11-20', 3); sc.ck['ck-lzl'].requests.push(RQ('o9', 'LZ13', '2026-11-04', 'ot', { hours: 3 }));   // 加班單只讓補休帳不是負的（才走得到補休抵加班那道）
  const s = env(sc, { pre: inCalc + "__THROW = function (id, sh) { return globalThis.__IN && id === 'ck-lzl' && sh === 'leave'; };" });
  calc(s);
  const L = lock(s);
  eq([L.error, /位同仁在支援店帳號的加班單或補休沒讀到/.test(L.message || '')], ['recheck_failed', true], 'L1 草稿與重算都讀不到：鎖月 recheck_failed（r7 同一句），不鎖');
  vm.runInContext('__THROW = null;', s);
  const L2 = lock(s);
  eq(L2.error, 'stale_run', 'L2 再按一次時讀得到了：重算跟草稿不同 → stale_run（前端自動重算）');
  calc(s);
  const L3 = lock(s);
  eq(L3.error === 'recheck_failed' || L3.error === 'stale_run', false, 'L3 重算後：不再因為 comp_xerr 擋（' + (L3.error || 'ok') + '）');
  // 支援店其實沒有補休：讀到讀不到金額都一樣，只有旗標不同 → 靠重算比對的旗標判斷要重算（不然會一直卡在 recheck_failed）
  const sc4 = base();
  const s4 = env(sc4, { pre: "globalThis.__BAD = 1; __THROW = function (id, sh) { return globalThis.__BAD && id === 'ck-lzl' && sh === 'leave'; };" });
  calc(s4);
  vm.runInContext('globalThis.__BAD = 0;', s4);
  eq(lock(s4).error, 'stale_run', 'L4 草稿讀不到、現在讀得到（金額相同）：旗標不同 → stale_run，不會一直 recheck_failed');
  const s5 = env(base(), { pre: "globalThis.__BAD = 0; __THROW = function (id, sh) { return globalThis.__BAD && id === 'ck-lzl' && sh === 'leave'; };" });
  calc(s5);
  vm.runInContext('globalThis.__BAD = 1;', s5);
  eq(lock(s5).error, 'stale_run', 'L5 草稿讀得到、現在讀不到：stale_run');
}

console.log('\n══ 9) 起算月閘門（PAY_COMP_XOT_FROM＝2026-11）══');
{
  const sc = scene(); sc.ck['ck-hq'].approved.push(AP('2026-10-03', 'Z10', 10), AP('2026-10-05', 'Z10', 11)); supComp(sc.ck, '2026-10-20', 3);
  const so = env(sc, { src: SRC_OLD }), sn = env(sc);
  const a = calc(so, '2026-10'), b = calc(sn, '2026-10');
  eq([JSON.stringify(a) === JSON.stringify(b), JSON.stringify(so.__READS) === JSON.stringify(sn.__READS)], [true, true], 'M1 2026-10：輸出與讀表順序都跟基準逐位元組相同');
  // 10 月本來就沒有逐日加班、自動帶入，墨竹亭也還不抵補休：把這三個都提早到 10 月，只剩這次的閘門擋
  const pre = "PAY_XSUP_FROM = '2026-10'; PAY_OT_DAILY_FROM = '2026-10'; PAY_MZT_COMP_FROM = '2026-10';";
  const so2 = env(sc, { src: SRC_OLD, pre }), sn2 = env(sc, { pre });
  const a2 = calc(so2, '2026-10'), b2 = calc(sn2, '2026-10');
  eq([JSON.stringify(a2) === JSON.stringify(b2), oi(one(b2), 'comp_h'), JSON.stringify(so2.__READS) === JSON.stringify(sn2.__READS)], [true, 0, true],
    'M2 自動帶入、逐日加班、墨竹亭抵補休都提早到 10 月：10 月支援補休仍不抵、也不多讀（閘門獨立）');
  const sn3 = env(sc, { pre: pre + " PAY_COMP_XOT_FROM = '2026-10';" });
  eq(oi(one(calc(sn3, '2026-10')), 'comp_h'), 3, 'M3 對照：把閘門也移到 10 月，同一份資料就會抵 3（證明擋住的是閘門）');
  const s4 = env(scene(), { pre });
  const pc = (ym) => J(s4.call('payCalcOne', ftEmp({ emp_id: 'Z10' }), ym, { hours: 10, support: [], leaves: {}, bonuses: [], comp_xsup_h: 2, comp_xerr: true,
    daily: { dates: [ym + '-03'], sched: {}, day_h: { [ym + '-03']: 10 }, day_leave: {}, hol: {}, until: '' } }, { daily_hours: 8 }, 9, null));
  const p10 = pc('2026-10'), p11 = pc('2026-11');
  eq([oi(p10, 'comp_h'), oi(p10, 'comp_xerr'), oi(p11, 'comp_h'), oi(p11, 'comp_xerr')], [0, undefined, 2, true],
    'M4 payCalcOne 本身也看閘門：10 月帶了 comp_xsup_h／comp_xerr 也不加、不帶；11 月才算');
}

console.log('\n══ 10) 認人：同名、鏡像列、別人的補休 ══');
{
  const sc = scene(); homeA(sc.ck);
  sc.ck['ck-lzl'].roster.push({ emp_id: 'LZ30', name: '甲員', active: true });   // 六張犁名冊同名兩列
  supComp(sc.ck, '2026-11-20', 3);
  const r = both(sc);
  eq([JSON.stringify(r.A) === JSON.stringify(r.B), oi(r.B, 'comp_xerr')], [true, undefined], 'N 支援店名冊同名兩列：分不出是誰 → 不算（同補休帳 r7 不猜；見進度檔風險）');
  const sc2 = scene(); homeA(sc2.ck);
  supComp(sc2.ck, '2026-11-20', 3, '甲員', { mirror_src: 'CF' }); supComp(sc2.ck, '2026-11-21', 2, '丁員');
  const r2 = both(sc2);
  eq(JSON.stringify(r2.A) === JSON.stringify(r2.B), true, 'O 鏡像列、別人的補休：不算');
}

console.log('\n══ 11) 沒有支援帳號的人：輸出與讀表順序跟基準相同（隨機 40 組）══');
{
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let okOut = 0, okRead = 0; const N = 40;
  for (let i = 0; i < N; i++) {
    const sc = scene();
    if (rnd() < 0.5) sc.data.xmap = sc.data.xmap.filter((x) => x.acct_store !== 'MZTLZL');   // 沒有支援帳號
    else sc.data.xmap = sc.data.xmap.map((x) => (x.acct_store === 'MZTLZL' ? Object.assign({}, x, rnd() < 0.5 ? { not_support: 'true' } : { acct_only: 'true' }) : x));   // 有對照但不是支援
    for (let d = 1; d <= 28; d += 1 + Math.floor(rnd() * 4)) sc.ck['ck-hq'].approved.push(AP('2026-11-' + ('0' + d).slice(-2), 'Z10', 7 + Math.floor(rnd() * 5)));
    if (rnd() < 0.6) sc.ck['ck-hq'].leave.push(LV('2026-11-1' + Math.floor(rnd() * 9), '甲員', '補休', 0.5 + Math.floor(rnd() * 4)));
    supComp(sc.ck, '2026-11-2' + Math.floor(rnd() * 8), 1 + Math.floor(rnd() * 3));
    const so = env(sc, { src: SRC_OLD }), sn = env(sc);
    const a = calc(so), b = calc(sn);
    if (JSON.stringify(a) === JSON.stringify(b)) okOut++;
    if (JSON.stringify(so.__READS) === JSON.stringify(sn.__READS) && JSON.stringify(so.__PREADS) === JSON.stringify(sn.__PREADS)) okRead++;
  }
  eq([okOut, okRead], [N, N], '隨機 ' + N + ' 組：handlePayrollCalc 回應逐位元組相同、打卡表與薪資分頁的讀取順序都相同');
}

console.log('\n══ 12) 補休帳（r7）不受影響：同一份資料月帳、負數名單跟基準相同 ══');
{
  const sc = scene(); homeA(sc.ck); supComp(sc.ck, '2026-11-20', 3); sc.ck['ck-lzl'].requests.push(RQ('c1', 'LZ13', '2026-11-20', 'leave', { leave_type: '補休', hours: 3 }), RQ('o1', 'LZ13', '2026-11-04', 'ot', { hours: 1 }));
  const bk = (src) => { const s = env(sc, { src }); return J(vm.runInContext(`(function(){ var b = payCompMonthBook('2026-11'); var e = payRead('master')[0]; var c = b.forEmp(e, 'MZTHQ'); return [c.ot_h, c.used_h, c.balance_h, payCompNegatives('2026-11', 'MZTHQ').map(function(x){ return x.emp_id + '=' + x.balance_h; })]; })()`, s)); };
  eq(bk(SRC_NEW), bk(SRC_OLD), '月帳［加班, 補休, 餘額, 負數名單］兩版相同（補休帳照舊扣一次、薪資抵加班另算一次，兩本帳各自只算一次）');
}

console.log('\n══ 13) 改動範圍：把這次加的幾處拿掉，Payroll.gs 跟 717195f 逐位元組相同 ══');
{
  const strip = require('./helpers/comp-ot-strip');
  const r = strip(SRC_NEW);
  eq(r.missing, [], '每一處都找得到（' + r.n + ' 處）');
  eq(r.src === SRC_OLD, true, '拿掉後跟 717195f 逐位元組相同');
}

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
