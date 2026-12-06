/* 支援店記的假提醒：補休列已經被補休抵加班拿去抵了，就不再說「薪資沒扣」（主管 2026-12-01 定案甲：補休那幾筆不再顯示，其他假別照舊）。
 *   判斷共用 payCompXotH_ 的結果（used＝真的算進抵扣的 leave 列）：2026-11 起（payCompXotOn_）、正職、支援帳號被補休帳認到、
 *   沒有讀不全（comp_xerr）、名冊認得出是誰、本店沒有同一筆的鏡像列；其中任何一條不成立，補休列照舊提醒。
 *   2026-10 以前、沒有支援帳號的人：輸出與基準（65b7258）逐位元組相同。這包不改任何金額。
 *   對照：基準＝25050ae 的 Payroll.gs（65b7258 疊上跨店請款固定費率；合成上線包 release/pay-r347b 用，單獨 6fef497 時是 65b7258）；金額欄位兩版必須逐位元組相同，差別只有 ot_info.support_leave。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), cp = require('child_process');
const { load, ftEmp, ptEmp } = require('./helpers/payroll-vm');
const ROOT = path.join(__dirname, '..');
const KEY = 'test-admin-key';
const J = (x) => JSON.parse(JSON.stringify(x));
const SRC_NEW = process.env.COMP_OT_SRC ? fs.readFileSync(process.env.COMP_OT_SRC, 'utf8') : require('./helpers/strip-no-trip-meal')(require('./helpers/strip-sched-free')(fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8')));   // 2026-12-02：先換回出差餐費／伙食費預設（strip-no-trip-meal）再跟基準比（這兩項由 no-trip-meal-1202.test.js 守）
/* SRC_OLD＝這次改動前（光復服務中的版本 65b7258，補休已抵支援店補休）：金額逐位元組比的是它；SRC_6535＝再往前的 6535bf5，只給最後一段「改動範圍」清點用。 */
const gitShow = (commit, sha1) => {
  const s = cp.execFileSync('git', ['-C', ROOT, 'show', commit + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const h = require('crypto').createHash('sha1').update(s).digest('hex');
  if (h.slice(0, 12) !== sha1) throw new Error('比對基準內容不對：' + commit.slice(0, 7) + ' ' + h.slice(0, 12));
  return s;
};
const SRC_OLD = gitShow('25050ae9908d9f754010dc604f24d9bf33e873d7', '5e4a270466bd');   // 合成上線包（release/pay-r347b）：基準＝65b7258 疊上跨店請款固定費率（25050ae，Payroll.gs 5e4a270466bd）；這支只守「提醒句」，金額逐位元組比它，所以請款新規則兩邊都有、不會誤判
const SRC_6535 = gitShow('6535bf576546220ba55778b3692935e8ae494e59', '7a8910f9696e');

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

const sl = (x) => (x.ot_info || {}).support_leave;
const slk = (x) => (sl(x) || []).map((i) => [i.date, i.type, i.hours]);
/** 去掉 ot_info.support_leave 之後整份結果（金額與其他欄位）要逐位元組相同 */
const noSl = (r) => { const c = J(r); (c.results || []).forEach((x) => { if (x.ot_info) delete x.ot_info.support_leave; }); return c; };
const supDay = (ck, date, h) => ck['ck-lzl'].approved.push(AP(date, 'LZ13', h || 4));   // 這天在六張犁有核定支援時數（才會被提醒）

console.log('══ 1) 11 月正職：補休不提醒、其他假別照舊 ══');
{
  const sc = scene(); homeA(sc.ck); supDay(sc.ck, '2026-11-20'); supComp(sc.ck, '2026-11-20', 3);
  const { a, b, A, B } = both(sc);
  eq([slk(A), slk(B), oi(B, 'comp_h')], [[['2026-11-20', '補休', 3]], [], 3], 'T1 基準有提醒；新版補休已抵（comp_h 3）→ 不提醒、整句不出現');
  eq(JSON.stringify(noSl(a)) === JSON.stringify(noSl(b)), true, 'T1 其餘整份輸出（金額）逐位元組相同');
  eq('support_leave' in B.ot_info, false, 'T1 扣到 0 筆：ot_info 沒有 support_leave 欄');
}
for (const ty of ['事假', '病假']) {
  const sc = scene(); homeA(sc.ck); supDay(sc.ck, '2026-11-20'); supComp(sc.ck, '2026-11-20', 3, '甲員');
  sc.ck['ck-lzl'].leave.pop(); sc.ck['ck-lzl'].leave.push(LV('2026-11-20', '甲員', ty, 4));
  const { a, b, A, B } = both(sc);
  eq([slk(A), slk(B)], [[['2026-11-20', ty, 4]], [['2026-11-20', ty, 4]]], 'T2 ' + ty + '：照舊提醒（兩版相同）');
  eq(JSON.stringify(a) === JSON.stringify(b), true, 'T2 ' + ty + '：整份輸出逐位元組相同');
}
{
  const sc = scene(); homeA(sc.ck); supDay(sc.ck, '2026-11-20'); supDay(sc.ck, '2026-11-21'); supDay(sc.ck, '2026-11-22');
  supComp(sc.ck, '2026-11-20', 3); sc.ck['ck-lzl'].leave.push(LV('2026-11-21', '甲員', '事假', 4), LV('2026-11-22', '甲員', '補休', 1));
  const { a, b, A, B } = both(sc);
  eq([slk(A).length, slk(B)], [3, [['2026-11-21', '事假', 4]]], 'T3 補休 2 筆＋事假 1 筆：只剩事假那筆（筆數 3 → 1）');
  eq([JSON.stringify(noSl(a)) === JSON.stringify(noSl(b)), oi(B, 'comp_h')], [true, 4], 'T3 金額逐位元組相同、補休 4 小時都抵了');
}

console.log('\n══ 2) 補休列沒有被抵掉的情形：照舊提醒 ══');
{
  // 時薪制：不抵，補休列仍提醒
  const sc = scene(); sc.data.xmap = sc.data.xmap.filter((x) => x.emp_id !== 'LZ13');
  sc.ck['ck-hq'].approved.push(AP('2026-11-03', 'P01', 10)); sc.ck['ck-lzl'].approved.push(AP('2026-11-20', 'LZ14', 6)); supComp(sc.ck, '2026-11-20', 3, '丙員');
  const { a, b, A, B } = (() => { const a = calc(env(sc, { src: SRC_OLD })), b = calc(env(sc)); return { a, b, A: one(a, 'P01'), B: one(b, 'P01') }; })();
  eq([slk(A), slk(B), JSON.stringify(a) === JSON.stringify(b)], [[['2026-11-20', '補休', 3]], [['2026-11-20', '補休', 3]], true], 'T4 時薪制：補休列仍提醒，整份輸出逐位元組相同');
}
{
  // comp_xerr（支援店名冊讀不到）：補休沒讀全 → 提醒照舊
  const sc = scene(); homeA(sc.ck); supDay(sc.ck, '2026-11-20'); supComp(sc.ck, '2026-11-20', 3);
  const pre = "__THROW = function (id, sh) { return id === 'ck-lzl' && sh === 'roster'; };";
  const { a, b, B } = both(sc, { pre });
  eq([oi(B, 'comp_xerr'), slk(B), JSON.stringify(a) === JSON.stringify(b)], [true, [['2026-11-20', '補休', 3]], true], 'T5 comp_xerr：補休列仍提醒，整份輸出逐位元組相同');
}
{
  // 支援店名冊同名兩列：補休不算（分不出是誰）→ 提醒照舊
  const sc = scene(); homeA(sc.ck); supDay(sc.ck, '2026-11-20'); supComp(sc.ck, '2026-11-20', 3);
  sc.ck['ck-lzl'].roster.push({ emp_id: 'LZ30', name: '甲員', active: true });
  const { a, b, B } = both(sc);
  eq([oi(B, 'comp_h'), slk(B), JSON.stringify(a) === JSON.stringify(b)], [0, [['2026-11-20', '補休', 3]], true], 'T6 名冊同名兩列：補休沒抵、仍提醒、整份輸出相同');
}
{
  // 本店已有同一筆的鏡像列：正本不再加（本店鏡像那份已抵）→ 這筆新邏輯沒拿，提醒照舊
  const sc = scene(); sc.ck['ck-hq'].approved.push(AP('2026-11-03', 'Z10', 10)); supDay(sc.ck, '2026-11-20');
  supComp(sc.ck, '2026-11-20', 1); sc.ck['ck-hq'].leave.push(LV('2026-11-20', '甲員', '補休', 1, { mirror_src: 'MZTLZL' }));
  const { a, b, B } = both(sc);
  eq([slk(B), JSON.stringify(a) === JSON.stringify(b)], [[['2026-11-20', '補休', 1]], true], 'T7 本店有同一筆鏡像列：照舊提醒、整份輸出相同');
}
{
  // 同一個人兩筆補休：11/20 本店已有鏡像列（這筆新邏輯沒拿）、11/21 照抵 → 只剩 11/20 那筆提醒（已抵的才拿掉，不是整類拿掉）
  const sc = scene(); homeA(sc.ck); supDay(sc.ck, '2026-11-20'); supDay(sc.ck, '2026-11-21');
  supComp(sc.ck, '2026-11-20', 1); supComp(sc.ck, '2026-11-21', 2); sc.ck['ck-hq'].leave.push(LV('2026-11-20', '甲員', '補休', 1, { mirror_src: 'MZTLZL' }));
  const { a, b, B } = both(sc);
  eq([slk(B), oi(B, 'comp_h'), JSON.stringify(noSl(a)) === JSON.stringify(noSl(b))], [[['2026-11-20', '補休', 1]], 3, true], 'T12 兩筆補休（一筆本店已有鏡像、一筆照抵）：只拿掉照抵的那筆');
}
{
  // 補休是別人的（名冊上是丁員）：不是這位的 → 這位的 leave 列只有姓名一致才列；丁員的補休不會出現在提醒也不被抵
  const sc = scene(); homeA(sc.ck); supDay(sc.ck, '2026-11-20'); supComp(sc.ck, '2026-11-20', 3, '丁員');
  const { a, b, B } = both(sc);
  eq([slk(B), JSON.stringify(a) === JSON.stringify(b)], [[], true], 'T8 別人的補休：沒提醒、沒抵、輸出相同');
}
{
  // 月中草稿（今天 11/20＝算到 11/19）
  const sc = scene(); homeA(sc.ck); supDay(sc.ck, '2026-11-18'); supDay(sc.ck, '2026-11-25'); supComp(sc.ck, '2026-11-18', 1); supComp(sc.ck, '2026-11-25', 2);
  const a = calc(env(sc, { src: SRC_OLD, today: '2026-11-20' })), b = calc(env(sc, { today: '2026-11-20' }));
  eq([slk(one(a)), slk(one(b)), oi(one(b), 'comp_h'), JSON.stringify(noSl(a)) === JSON.stringify(noSl(b))], [[['2026-11-18', '補休', 1]], [], 1, true], 'T11 月中草稿：截止日內已抵的補休（11/18）不提醒，11/25 還沒到（不抵、也不在提醒裡）；金額相同');
}

console.log('\n══ 3) 10 月與沒有支援帳號的人：輸出不變 ══');
{
  const sc = scene(); homeA(sc.ck); supDay(sc.ck, '2026-10-20'); supComp(sc.ck, '2026-10-20', 3);
  sc.ck['ck-hq'].approved.push(AP('2026-10-03', 'Z10', 10));
  const pre = "PAY_XSUP_FROM = '2026-10'; PAY_OT_DAILY_FROM = '2026-10'; PAY_MZT_COMP_FROM = '2026-10';";   // 把其他月份開關提早到 10 月，證明擋住的是補休抵扣自己的起算月（PAY_COMP_XOT_FROM）
  const a = calc(env(sc, { src: SRC_OLD, pre }), '2026-10'), b = calc(env(sc, { pre }), '2026-10');
  eq([slk(one(a)), slk(one(b)), JSON.stringify(a) === JSON.stringify(b)], [[['2026-10-20', '補休', 3]], [['2026-10-20', '補休', 3]], true], 'T9 10 月：補休列照舊提醒，整份輸出逐位元組相同');
  const c = calc(env(sc, { src: SRC_OLD }), '2026-10'), d = calc(env(sc), '2026-10');
  eq(JSON.stringify(c) === JSON.stringify(d), true, 'T9 10 月（原樣）整份輸出逐位元組相同');
}
{
  const sc = scene(); sc.data.xmap = []; homeA(sc.ck); supComp(sc.ck, '2026-11-20', 3);   // 沒有任何支援帳號
  const a = calc(env(sc, { src: SRC_OLD })), b = calc(env(sc));
  eq([JSON.stringify(a) === JSON.stringify(b), slk(one(b))], [true, []], 'T10 沒有支援帳號：整份輸出逐位元組相同、沒有提醒');
}

console.log('\n══ 4) 改動範圍：拿掉這次加的幾處，Payroll.gs 跟 6535bf5 逐位元組相同（含上一包補休抵加班的那幾處）══');
{
  /* 2026-12-01（出勤資料存檔不凍結疊在 main ce0be60 上）：工作樹多了存檔不凍結的改動，這一段改對 main ce0be60（sha1 aeeb6034a34b）清點；
     存檔不凍結相對 ce0be60 的改動範圍另由 tests/att-save-no-freeze.test.js §7 守。有指定 COMP_OT_SRC、讀不到 ce0be60（淺層複製）就照舊讀工作樹。 */
  let SRC_HEAD = SRC_NEW;
  if (!process.env.COMP_OT_SRC) { try { SRC_HEAD = gitShow('ce0be60334c91ac7a5ecfe1c895e0c1c65669bd5', 'aeeb6034a34b'); } catch (e) { SRC_HEAD = SRC_NEW; } }
  const r = require('./helpers/comp-ot-strip')(SRC_HEAD);
  // 合成包：同一份 Payroll.gs 還含跨店請款固定費率（請款兩段＋擋項 1 防線），先換回 6535bf5 原文（請款規則由 sup-flat-rate.test.js 驗），其餘位元組仍須逐位元組相同
  const sp = require('./helpers/claim-legacy.js').spliceLegacyClaim(r.src, SRC_6535);
  eq([r.missing, sp.missing, sp.src === SRC_6535], [[], [], true], '每一處（' + r.n + '）找得到、拿掉後（請款兩段換回基準）跟 6535bf5 相同');
}

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
