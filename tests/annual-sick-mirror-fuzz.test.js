/* PR 253 鏡像列關卡（payMirrorGate_）的不變式隨機對照（2026-12-03 驗收第 2 輪；產生器與檢查改寫自驗收員的 fuzz_mirror.js）。
 *
 * 不變式：只有確認同一筆用量已由正本計入這位同仁時，才可以跳過鏡像；任何不確定都照算鏡像。
 * 可檢查的形式（逐位同仁、逐條路徑：年度上限 ②、婚假、特休 11 月／12 月）：
 *   ①這一版計入的列是基準（afb860c，改版前）的子集；同一列不算兩次；
 *   ②每少算的一列都是鏡像列，而且對得到一筆「這一版確實計入這位同仁、還沒被別的鏡像用掉」的正本
 *     （正本在 mirror_src 指的那一份表、同假別、同日期、同時數）——按「表＋鍵」數量配對；
 *   ③特休已用、年度上限已用（含生理假一天一次）數值只會少、不會多。
 * 世界裡刻意放：別名（CF／CF2、HQ／MZTHQ 同一份表）、mirror_src 大小寫與空白、同一筆正本被抄到兩份不同的表、
 *   自己抄自己（總部表的列 mirror_src＝HQ／MZTHQ）、讀取丟錯（BAD）、沒有分頁（NOSH）、空表（EMPT）、沒設表（NOID）、
 *   缺姓名／假別／日期／時數、同名不同人（到職離職日分人）、手動工時、婚假事件日、生理假。
 * 算法：在累加處埋點記下「被算進去的列 id」（只加記錄、不改計算），兩版各跑一次比對。
 * 對照組：拿 PR 253 外部審查第 2 輪前的 7a9212e（別名各自一個清單）跑同一批世界，檢查要抓得到違反（證明這支測試不是空轉）。
 * 環境變數（都可不設）：ANNUAL_MIRROR_FUZZ_BASE（預設 afb860c）、ANNUAL_MIRROR_FUZZ_NEW（預設工作樹；填 commit 就拿那一版）、
 *   ANNUAL_MIRROR_FUZZ_N（每個種子幾組，預設 400）、ANNUAL_MIRROR_FUZZ_CTRL（對照組 commit，預設 7a9212e；填 none 跳過）。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const gitShow = (ref) => execFileSync('git', ['show', ref + ':apps-script/Payroll.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
const BASE = process.env.ANNUAL_MIRROR_FUZZ_BASE || 'afb860c';
const P_BASE = gitShow(BASE);
const P_NEW = process.env.ANNUAL_MIRROR_FUZZ_NEW ? gitShow(process.env.ANNUAL_MIRROR_FUZZ_NEW) : fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const CTRL = process.env.ANNUAL_MIRROR_FUZZ_CTRL || '7a9212e';
const N = Number(process.env.ANNUAL_MIRROR_FUZZ_N || 400);
const SEEDS = [11, 12, 13];

let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};

/* 埋點：三個累加處記下被算進去的列（U＝年度上限 ②、M＝婚假、A＝特休逐日紀錄）；找不到埋點位置就丟錯（不會靜靜放過） */
function instrument(P, isBase) {
  const rep = (a, b) => { if (P.split(a).length !== 2) throw new Error('埋點位置不是剛好一處：' + a.slice(0, 60)); P = P.replace(a, () => b); };
  const LOG = (loop) => `globalThis.__CNT.push(['${loop}', e.emp_id, l._id]);`;
  if (isBase) {
    rep("if (code === 'menstrual' && payMensDayOn_(ym)) {", LOG('U') + " if (code === 'menstrual' && payMensDayOn_(ym)) {");
    rep("prior += (Number(l['時數']) || 0) / dayH;", LOG('M') + " prior += (Number(l['時數']) || 0) / dayH;");
    rep("myAnnualLeaves.push({ d: d, h: Number(l['時數']) || 0 });", LOG('A') + " myAnnualLeaves.push({ d: d, h: Number(l['時數']) || 0 });");
  } else {
    rep("if (skipM(l, st2)) return;\n        if (c.code === 'menstrual'", "if (skipM(l, st2)) return;\n        " + LOG('U') + " if (c.code === 'menstrual'");
    rep("if (skipMar(l, st2)) return;   // 同上 ②", "if (skipMar(l, st2)) return; " + LOG('M'));
    rep("if (skipM(l, st2)) return;\n        myAnnualLeaves.push", "if (skipM(l, st2)) return;\n        " + LOG('A') + " myAnnualLeaves.push");
  }
  return P;
}
function ctx(P, W) {
  const sb = { console, Logger: { log() {} },
    SpreadsheetApp: { flush: () => {}, getActive: () => null, openById: () => null },
    Utilities: { formatDate: (d) => d.toISOString().slice(0, 10), sleep() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) } };
  vm.createContext(sb); vm.runInContext(C + '\n' + P, sb);
  sb.__W = W; sb.__CNT = [];
  vm.runInContext(`
    payClockRead = function (store, sheet) {
      var c = payStore(store), row = (globalThis.__W.DB.store || []).filter(function (s) { return String(s.code) === c; })[0];
      var id = row ? String(row.clock_ss_id || '') : '';
      if (!id && c === PAY_DEFAULT_STORE) id = 'LOCAL';
      if ((globalThis.__W.THROW || []).indexOf(c) >= 0) throw new Error('打卡試算表開不起來（測試）');
      if (!id) return [];
      return (((globalThis.__W.SHEETS[id] || {})[sheet]) || []).map(function (r) { return Object.assign({}, r); });
    };
    payHasClock  = function (store) { var c = payStore(store), row = (globalThis.__W.DB.store || []).filter(function (s) { return String(s.code) === c; })[0]; return c === PAY_DEFAULT_STORE || !!(row && row.clock_ss_id); };
    payClockMissing_ = function (store, sn) { return ((globalThis.__W.MISSING || []).indexOf(payStore(store) + '|' + sn) >= 0); };
    payRead      = function (kind) { return (globalThis.__W.DB[kind] || []).map(function (r) { return Object.assign({}, r); }); };
    payStoreList = function () { return (globalThis.__W.DB.store || []).slice(); };
    todayTaipeiStr = function () { return '2026-12-05'; };
    nowTaipeiIso = function () { return '2026-12-05T09:00:00+08:00'; };
    currentYmTaipei = function () { return '2026-12'; };
  `, sb);
  return sb;
}
const J = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const UB = (ym, st) => `payLeaveUsedBefore(${JSON.stringify(ym)}, ${JSON.stringify(st)}, payLeaveTypes(${JSON.stringify(st)}), { daily_hours: 8 }, payRead('master').filter(function(m){ return payStore(m.store) === payStore(${JSON.stringify(st)}); }))`;
const FT = (o) => Object.assign({ is_full_time: 'true', active: 'true', store: 'HQ', base: 30000, skill_allow: 0, night_allow: 0, mgr_allow: 0, attend_cap: 0,
  ot_rate: 0, wage: 0, labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, dormitory: 0, meal_allow: 0, leave_date: '' }, o);
let seed = 1; const setSeed = (s) => { seed = s >>> 0 || 1; };
const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

const STORES = [['HQ', 'S-HQ'], ['MZTHQ', 'S-HQ'], ['CF', 'S-CF'], ['CF2', 'S-CF'], ['KT', 'S-KT'], ['BAD', 'S-BAD'], ['NOSH', 'S-NOSH'], ['EMPT', 'S-EMPT'], ['NOID', '']].map(([c, i]) => ({ code: c, name: c, clock_ss_id: i }));
const sheetOfCode = (c) => { const k = String(c).trim().toUpperCase(); const s = STORES.find((x) => x.code === k); return s ? s.clock_ss_id : null; };
const TYPES = ['特休假', '特休假', '病假', '病假', '婚假', '事假', '生理假'];
const CANON = { '特休假': 'annual', '病假': 'sick', '婚假': 'marriage', '事假': 'personal', '生理假': 'menstrual' };
const canon = (t) => { t = String(t || ''); return t.indexOf('特') >= 0 ? 'annual' : (CANON[t.trim()] || t); };
const DATES = ['2026-03-02', '2026-03-03', '2026-09-10', '2026-09-11', '2026-11-05', '2026-05-20', '2026-10-08'];
const NAMES = ['甲員', '甲員', '甲員', '甲員 ', '甲員（央廚）', '乙員'];
const SRCS = ['CF', 'CF', ' cf ', 'Cf', 'CF2', 'KT', 'BAD', 'NOSH', 'EMPT', 'XX', 'HQ', 'MZTHQ', 'NOID', ' mzthq'];
function genWorld() {
  let id = 0; const meta = {};
  const W = { DB: { master: [], run: [], input: [], item: [], store: STORES, leave_event: [], holiday: [] }, SHEETS: {}, THROW: ['BAD'], MISSING: ['NOSH|leave'] };
  ['S-HQ', 'S-CF', 'S-KT', 'S-BAD', 'S-NOSH', 'S-EMPT'].forEach((s) => { W.SHEETS[s] = { leave: [], requests: [] }; });
  const home = pick(['HQ', 'HQ', 'HQ', 'MZTHQ', 'CF', 'KT']);
  const dup = rnd() < 0.2;
  W.DB.master.push(FT({ emp_id: 'E1', name: '甲員', store: home, hire_date: dup ? '2025-01-01' : pick(['2019-03-01', '2020-12-01', '2021-11-15']), leave_date: dup ? '2026-06-30' : '', active: dup ? 'false' : 'true' }));
  if (dup) W.DB.master.push(FT({ emp_id: 'E2', name: '甲員', store: home, hire_date: '2026-07-01' }));
  W.DB.master.push(FT({ emp_id: 'E3', name: '乙員', store: home, hire_date: '2018-01-01' }));
  const others = ['HQ', 'MZTHQ', 'CF', 'CF2', 'KT', 'BAD', 'NOSH', 'EMPT', 'NOID'].filter(() => rnd() < 0.45);   // 歷任：多代號同表（HQ／MZTHQ、CF／CF2）會被 payHistDedup_ 合併
  others.forEach((c) => W.DB.run.push({ ym: '2026-0' + pick([3, 6, 8]), emp_id: 'E1', store: c }));
  if (dup) others.forEach((c) => { if (rnd() < 0.5) W.DB.run.push({ ym: '2026-09', emp_id: 'E2', store: c }); });
  if (rnd() < 0.35) W.DB.input.push({ ym: pick(['2026-03', '2026-09', '2026-11']), emp_id: 'E1', store: home, annual_h: pick([8, 16]), sick_h: pick([8, 16]) });
  if (rnd() < 0.2) W.DB.leave_event.push({ store: home, emp_id: 'E1', code: 'marriage', event_date: '2026-09-01', updated_at: '2026-01-01' });
  const rowIn = (sheet, r) => {
    r._id = ++id;
    if (rnd() < 0.04) delete r['姓名']; if (rnd() < 0.03) delete r['假別']; if (rnd() < 0.03) r['日期'] = ''; if (rnd() < 0.03) delete r['時數'];
    W.SHEETS[sheet].leave.push(r);
    meta[r._id] = { sheet, type: r['假別'], d: r['日期'], h: r['時數'], mirror: !!String(r.mirror_src || '').trim(), src: r.mirror_src };
    return r;
  };
  const origs = [];
  ['S-CF', 'S-KT', 'S-HQ', 'S-BAD', 'S-EMPT', 'S-NOSH'].forEach((s) => { const k = Math.floor(rnd() * 5); for (let i = 0; i < k; i++) origs.push([s, rowIn(s, { '日期': pick(DATES), '姓名': pick(NAMES), '假別': pick(TYPES), '時數': pick([4, 8]) })]); });
  origs.forEach(([s, o]) => {
    if (rnd() >= 0.6) return;
    const reps = 1 + Math.floor(rnd() * 2);   // 同一筆正本可能被抄進兩份不同的表、或同一份表兩列
    for (let i = 0; i < reps; i++) {
      const dst = rnd() < 0.7 ? 'S-HQ' : pick(['S-CF', 'S-KT', 'S-HQ']);   // 也會抄回自己那份表（自己抄自己）
      const src = rnd() < 0.7 ? ({ 'S-CF': pick(['CF', ' cf ', 'CF2', 'Cf', ' cf2']), 'S-KT': pick(['KT', 'kt ']), 'S-HQ': pick(['HQ', 'MZTHQ', ' mzthq']), 'S-BAD': 'BAD', 'S-EMPT': 'EMPT', 'S-NOSH': 'NOSH' })[s] : pick(SRCS);
      const m = { '日期': o['日期'], '姓名': o['姓名'], '假別': o['假別'], '時數': o['時數'], mirror_src: src };
      if (rnd() < 0.12) m['姓名'] = pick(NAMES); if (rnd() < 0.1) m['假別'] = pick(TYPES); if (rnd() < 0.1) m['日期'] = pick(DATES); if (rnd() < 0.1) m['時數'] = pick([4, 8]);
      rowIn(dst, m);
    }
  });
  const extra = Math.floor(rnd() * 3); for (let i = 0; i < extra; i++) rowIn('S-HQ', { '日期': pick(DATES), '姓名': '甲員', '假別': pick(TYPES), '時數': pick([4, 8]), mirror_src: pick(SRCS) });
  W._meta = meta; return W;
}
function runVer(P, W) {
  const sb = ctx(P, W);
  const get = (expr) => { sb.__CNT = []; const out = J(vm.runInContext(expr, sb)); const c = {}; sb.__CNT.forEach(([lp, emp, id]) => { (c[lp + '|' + emp] = c[lp + '|' + emp] || []).push(id); }); return { out, cnt: c }; };
  const home = W.DB.master[0].store;
  return { U: get(UB('2026-12', home)), A: get(`payAnnualInfo('2026-11','${home}')`), A2: get(`payAnnualInfo('2026-12','${home}')`) };
}
const key = (m) => canon(m.type) + '|' + m.d + '|' + (Number(m.h) || 0);
function check(W, base, v) {
  const viol = []; const meta = W._meta;
  ['U', 'A', 'A2'].forEach((part) => {
    const b = base[part].cnt, n = v[part].cnt;
    new Set(Object.keys(b).concat(Object.keys(n))).forEach((k) => {
      const bs = new Set(b[k] || []), ns = new Set(n[k] || []);
      ns.forEach((id) => { if (!bs.has(id)) viol.push(part + ' ' + k + '：這一版多算一列'); });
      if ((n[k] || []).length !== ns.size) viol.push(part + ' ' + k + '：這一版同一列算兩次');
      const need = {}, have = {};
      [...bs].filter((id) => !ns.has(id)).forEach((id) => {
        const m = meta[id];
        if (!m.mirror) { viol.push(part + ' ' + k + '：少算的不是鏡像列'); return; }
        const kk = (sheetOfCode(m.src) || '??') + '#' + key(m); need[kk] = (need[kk] || 0) + 1;
      });
      (n[k] || []).forEach((id) => { const m = meta[id]; if (m.mirror) return; const kk = m.sheet + '#' + key(m); have[kk] = (have[kk] || 0) + 1; });
      Object.keys(need).forEach((kk) => { if ((have[kk] || 0) < need[kk]) viol.push(part + ' ' + k + '：少算的鏡像對不到足夠的正本 ' + kk.split('#')[0]); });
    });
  });
  const ba = base.A.out, va = v.A.out; Object.keys(ba).forEach((k) => { if (va[k] && ba[k] && va[k].used_h > ba[k].used_h) viol.push('A used_h 這一版比基準多'); });
  const bu = base.U.out, vu = v.U.out; Object.keys(bu).forEach((k) => Object.keys(bu[k] || {}).forEach((c) => { const x = (bu[k][c] || {}).used_before_days, y = ((vu[k] || {})[c] || {}).used_before_days; if (y > x) viol.push('U ' + c + ' 這一版比基準多'); }));
  return viol;
}
function sweep(P, label, n) {
  const PB = instrument(P_BASE, true), PV = instrument(P, false);
  let nv = 0, nonTrivial = 0, skipped = 0; const cats = {};
  SEEDS.forEach((sd) => {
    setSeed(sd);
    for (let i = 0; i < n; i++) {
      const W = genWorld();
      const b = runVer(PB, W), v = runVer(PV, W);
      if (Object.values(b.A.cnt).concat(Object.values(b.U.cnt)).some((a) => a.length)) nonTrivial++;
      ['U', 'A', 'A2'].forEach((p) => Object.keys(b[p].cnt).forEach((k) => { skipped += (b[p].cnt[k] || []).length - ((v[p].cnt[k] || []).length); }));
      const viol = check(W, b, v);
      if (viol.length) { nv++; viol.forEach((x) => { const c = x.replace(/E\d/g, 'E'); cats[c] = (cats[c] || 0) + 1; }); }
    }
  });
  console.log('   ' + label + '：種子 ' + SEEDS.join('／') + ' × ' + n + ' 組；有東西可算 ' + nonTrivial + ' 組；鏡像被跳過（基準−這一版）合計 ' + skipped + ' 列；違反 ' + nv + ' 組' + (nv ? ' ' + JSON.stringify(cats) : ''));
  return { nv, nonTrivial, skipped };
}

console.log('══ 鏡像關卡不變式隨機對照（基準 ' + BASE + '、這一版 ' + (process.env.ANNUAL_MIRROR_FUZZ_NEW || '工作樹') + '）══');
const r = sweep(P_NEW, '這一版', N);
chk('這一版：違反不變式 0 組（計入列是基準的子集、每少算一列都對得到同一份表一筆計入的正本、數值只少不多）', r.nv, 0);
chk('樣本有意義：有東西可算的組數 ≥ 90%、鏡像確實有被跳過（不是全部照算）', [r.nonTrivial >= SEEDS.length * N * 0.9, r.skipped > 0], [true, true]);
if (CTRL !== 'none') {
  const rc = sweep(gitShow(CTRL), '對照組 ' + CTRL, Math.min(N, 300));
  chk('對照組 ' + CTRL + '（別名各自一個正本清單）抓得到違反（這支測試不是空轉）', rc.nv > 0, true);
}

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
