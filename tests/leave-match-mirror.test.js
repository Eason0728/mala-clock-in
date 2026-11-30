/* 鎖月前請假對帳（payLeaveMismatch_）× 總部鏡像列（2026-11-29）
 *
 * 事情經過（去識別化）：總部同仁在央廚打卡，請假單、出差單都開在央廚；Mirror.gs 把她在央廚的 leave 列抄進總部表（mirror_src=CF）。
 * 總部鎖月前的對帳只看總部自己的 requests → 7 筆鏡像列（出差 5、補休 2）全變成「請假登記有、請假單沒有」→ 總部 11 月鎖不下去。
 *
 * 規則（保護性檢查，只放寬鏡像列）：
 *  - 鏡像列（mirror_src 有值，payIsMirrorRow_）改去「來源店（mirror_src）的 requests」找已核准的單：有＝不列；沒有＝照列「登記有、單沒有」
 *    （不會變成兩邊都不查：來源店沒單時總部這邊照擋）。
 *  - 不是鏡像列的列、本店的單：照舊。
 *  - 本店沒有鏡像列：不讀別店的表，結果與改之前（git 0408b9c，LEAVE_MIRROR_BASE 可換）逐字相同、讀表順序相同。
 * 期望值手寫。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
const P_NEW = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const BASE = process.env.LEAVE_MIRROR_BASE || '0408b9c';
const P_OLD = execFileSync('git', ['show', BASE + ':apps-script/Payroll.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });

let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};
function ctx(P, W) {
  const sb = { console, Logger: { log() {} }, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) } };
  vm.createContext(sb);
  vm.runInContext(C + '\n' + P, sb);
  sb.__W = W; sb.__LOG = [];
  vm.runInContext(`
    payClockRead = function (store, sheet) {
      var c = payStore(store), row = (globalThis.__W.store || []).filter(function (s) { return String(s.code) === c; })[0];
      var id = row ? String(row.clock_ss_id || '') : '';
      if (!id && c === PAY_DEFAULT_STORE) id = 'LOCAL';
      globalThis.__LOG.push(c + '|' + sheet);
      if (!id) return [];
      return (((globalThis.__W.SHEETS[id] || {})[sheet]) || []).slice();
    };
    payRead = function (k) { return (globalThis.__W[k] || []).slice(); };`, sb);
  return sb;
}
const mm = (P, W, ym, st) => { const sb = ctx(P, W); const out = vm.runInContext(`payLeaveMismatch_(${JSON.stringify(ym)}, ${JSON.stringify(st)})`, sb);
  return { out: JSON.parse(JSON.stringify(out)).map((x) => [x.emp_id, x.date, x.type, x.side]), log: sb.__LOG.slice() }; };
const STORES = [{ code: 'SSLGF', clock_ss_id: '' }, { code: 'CF', clock_ss_id: 'S-CF' }, { code: 'HQ', clock_ss_id: 'S-HQ' },
                { code: 'MZTHQ', clock_ss_id: 'S-HQ' }, { code: 'SSLHQ', clock_ss_id: 'S-HQ' }, { code: 'MZTGF', clock_ss_id: 'S-MZTGF' }];
let rid = 0;
const RQ = (name, date, kind, type, status) => ({ id: 'r' + (++rid), name, kind, date, leave_type: type || '', hours: 8, status: status || 'approved' });
const LV = (d, n, t, mirror) => Object.assign({ '日期': d, '姓名': n, '假別': t, '時數': 8 }, mirror ? { mirror_src: mirror } : {});

console.log('══ 1) 重現：總部 7 筆鏡像列、單都在央廚 ══');
const days = ['2026-11-01', '2026-11-05', '2026-11-10', '2026-11-17', '2026-11-25'];
const W1 = { store: STORES, master: [{ emp_id: 'Z01', name: '甲員', store: 'HQ' }, { emp_id: 'Z02', name: '乙員', store: 'HQ' }],
  SHEETS: {
    'S-CF': { requests: days.map((d) => RQ('甲員', d, 'trip', '出差')).concat([RQ('甲員', '2026-11-18', 'leave', '補休'), RQ('甲員', '2026-11-24', 'leave', '補休')]),
              leave: days.map((d) => LV(d, '甲員', '出差')).concat([LV('2026-11-18', '甲員', '補休'), LV('2026-11-24', '甲員', '補休')]) },
    'S-HQ': { requests: [RQ('乙員', '2026-11-03', 'leave', '事假')],
              leave: days.map((d) => LV(d, '甲員', '出差', 'CF')).concat([LV('2026-11-18', '甲員', '補休', 'CF'), LV('2026-11-24', '甲員', '補休', 'CF'), LV('2026-11-03', '乙員', '事假')]) } } };
chk('基準版（' + BASE + '）：甲員 7 筆鏡像列全列「登記有、單沒有」', mm(P_OLD, W1, '2026-11', 'HQ').out.length, 7);
chk('這一版：央廚都有已核准的單 → 0 筆（乙員自己的事假兩邊都有，也不列）', mm(P_NEW, W1, '2026-11', 'HQ').out, []);
chk('10 月不查（PAY_LEAVE_MATCH_FROM＝2026-11，兩版都不讀表）', [mm(P_OLD, W1, '2026-10', 'HQ'), mm(P_NEW, W1, '2026-10', 'HQ')].map((x) => [x.out.length, x.log.length]), [[0, 0], [0, 0]]);

console.log('\n══ 2) 鏡像列＋來源店有單（過）／沒單（照擋）／非鏡像列沒單（照擋）══');
const W2 = { store: STORES, master: [{ emp_id: 'Z01', name: '甲員', store: 'HQ' }],
  SHEETS: {
    'S-CF': { requests: [RQ('甲員', '2026-11-05', 'trip', '出差'), RQ('甲員', '2026-11-07', 'leave', '補休', 'pending'),
                         RQ('甲員', '2026-11-08', 'leave', '補休', 'voided'), RQ('甲員', '2026-11-09', 'leave', '特休假')], leave: [] },
    'S-HQ': { requests: [RQ('甲員', '2026-11-12', 'leave', '病假')],
              leave: [LV('2026-11-05', '甲員', '出差', 'CF'),    // 來源店有已核准出差單 → 過
                      LV('2026-11-06', '甲員', '補休', 'CF'),    // 來源店沒單 → 照擋（leave）
                      LV('2026-11-07', '甲員', '補休', 'CF'),    // 來源店只有審核中 → 照擋
                      LV('2026-11-08', '甲員', '補休', 'CF'),    // 來源店的單已作廢 → 照擋
                      LV('2026-11-09', '甲員', '補休', 'CF'),    // 來源店有單但假別不同（特休假）→ 照擋
                      LV('2026-11-10', '甲員', '病假'),          // 不是鏡像列、沒單 → 照擋
                      LV('2026-11-12', '甲員', '病假', 'CF'),    // 鏡像列、本店有單 → 過（兩版都過）
                      LV('2026-11-14', '甲員', '事假', 'ZZZ')] } } };   // 來源店代號不在門市表 → 讀不到 → 照擋
const r2 = mm(P_NEW, W2, '2026-11', 'HQ');
chk('這一版：來源店有單過；沒單、審核中、作廢、假別不同、非鏡像、來源店認不得都照擋', r2.out,
  [['Z01', '2026-11-06', '補休', 'leave'], ['Z01', '2026-11-07', '補休', 'leave'], ['Z01', '2026-11-08', '補休', 'leave'], ['Z01', '2026-11-09', '補休', 'leave'],
   ['Z01', '2026-11-10', '病假', 'leave'], ['Z01', '2026-11-14', '事假', 'leave']]);
const o2 = mm(P_OLD, W2, '2026-11', 'HQ').out;
chk('基準版多擋的只有 11/05（來源店有單的那筆）；這一版的擋項都在基準裡', [o2.filter((x) => !r2.out.some((y) => JSON.stringify(y) === JSON.stringify(x))), r2.out.every((y) => o2.some((x) => JSON.stringify(x) === JSON.stringify(y)))],
  [[['Z01', '2026-11-05', '出差', 'leave']], true]);
chk('來源店的表只讀需要的（央廚、ZZZ 各一次）', r2.log.filter((x) => !x.startsWith('HQ|')), ['CF|requests', 'ZZZ|requests']);
// 鏡像列＋同一天本店也有一列自己的（非鏡像）登記、沒有本店單 → 照擋（自己那列要有自己的單）
const W3 = JSON.parse(JSON.stringify(W2)); W3.SHEETS['S-HQ'] = { requests: [], leave: [LV('2026-11-05', '甲員', '出差', 'CF'), LV('2026-11-05', '甲員', '出差')] };
chk('同一天鏡像列＋本店自己一列、本店沒單 → 照擋（兩版相同）', [mm(P_NEW, W3, '2026-11', 'HQ').out, mm(P_OLD, W3, '2026-11', 'HQ').out], [[['Z01', '2026-11-05', '出差', 'leave']], [['Z01', '2026-11-05', '出差', 'leave']]]);
// 請假單有、登記沒有：照舊只看本店的單（來源店的單不會被拉來當「本店單」）
const W4 = JSON.parse(JSON.stringify(W2)); W4.SHEETS['S-HQ'] = { requests: [RQ('甲員', '2026-11-20', 'leave', '事假')], leave: [] };
chk('本店有單、沒登記 → 照列 request（兩版相同）；來源店的單不會變成本店的「單有、登記沒有」', [mm(P_NEW, W4, '2026-11', 'HQ').out, mm(P_OLD, W4, '2026-11', 'HQ').out],
  [[['Z01', '2026-11-20', '事假', 'request']], [['Z01', '2026-11-20', '事假', 'request']]]);
chk('鏡像判斷共用 payIsMirrorRow_（payLeaveMismatch_ 裡沒有直接比 mirror_src）', (() => { const b = P_NEW.slice(P_NEW.indexOf('function payLeaveMismatch_'), P_NEW.indexOf('function payLeaveMismatchLine_'));
  return [/payIsMirrorRow_\(l\)/.test(b), /\bl\.mirror_src\b/.test(b.replace('String(l.mirror_src).trim()', ''))]; })(), [true, false]);

console.log('\n══ 2b) 同一個鍵有多筆鏡像列：每一筆到自己的來源店對（外部審查第一輪擋項）══');
const ST2 = STORES.concat([]);   // MZTGF 有自己的表 S-MZTGF
const two = (cfReq, gfReq, order, extra) => ({ store: ST2, master: [{ emp_id: 'Z01', name: '甲員', store: 'HQ' }],
  SHEETS: { 'S-CF': { requests: cfReq ? [RQ('甲員', '2026-11-05', 'leave', '補休')] : [], leave: [] },
            'S-MZTGF': { requests: gfReq ? [RQ('甲員', '2026-11-05', 'leave', '補休')] : [], leave: [] },
            'S-HQ': { requests: [], leave: (order ? [LV('2026-11-05', '甲員', '補休', 'MZTGF'), LV('2026-11-05', '甲員', '補休', 'CF')]
                                                  : [LV('2026-11-05', '甲員', '補休', 'CF'), LV('2026-11-05', '甲員', '補休', 'MZTGF')]).concat(extra || []) } } });
const ONE = [['Z01', '2026-11-05', '補休', 'leave']];
chk('兩個來源（CF、MZTGF）只有 CF 有單：兩種順序都列 1 筆（修前也是 1 筆）', [mm(P_NEW, two(true, false, 0), '2026-11', 'HQ').out, mm(P_NEW, two(true, false, 1), '2026-11', 'HQ').out, mm(P_OLD, two(true, false, 0), '2026-11', 'HQ').out], [ONE, ONE, ONE]);
chk('兩個來源只有 MZTGF 有單：兩種順序都列 1 筆', [mm(P_NEW, two(false, true, 0), '2026-11', 'HQ').out, mm(P_NEW, two(false, true, 1), '2026-11', 'HQ').out], [ONE, ONE]);
chk('兩個來源都有單：兩種順序都不列（修前列 1 筆）', [mm(P_NEW, two(true, true, 0), '2026-11', 'HQ').out, mm(P_NEW, two(true, true, 1), '2026-11', 'HQ').out, mm(P_OLD, two(true, true, 0), '2026-11', 'HQ').out], [[], [], ONE]);
chk('兩個來源都沒單：列 1 筆（同一個鍵只列一筆，修前也是 1 筆）', [mm(P_NEW, two(false, false, 0), '2026-11', 'HQ').out, mm(P_NEW, two(false, false, 1), '2026-11', 'HQ').out, mm(P_OLD, two(false, false, 0), '2026-11', 'HQ').out], [ONE, ONE, ONE]);
const same2 = (cfReq) => ({ store: ST2, master: [{ emp_id: 'Z01', name: '甲員', store: 'HQ' }],
  SHEETS: { 'S-CF': { requests: cfReq ? [RQ('甲員', '2026-11-05', 'leave', '補休')] : [], leave: [] },
            'S-HQ': { requests: [], leave: [LV('2026-11-05', '甲員', '補休', 'CF'), LV('2026-11-05', '甲員', '補休', ' CF ')] } } });
chk('同一來源同鍵兩列（含前後空白）：有單不列、沒單列 1 筆；來源店只讀一次', [mm(P_NEW, same2(true), '2026-11', 'HQ').out, mm(P_NEW, same2(false), '2026-11', 'HQ').out,
  mm(P_NEW, same2(true), '2026-11', 'HQ').log.filter((x) => x === 'CF|requests').length], [[], ONE, 1]);
// 驗收員補的兩個缺口
const trip = (has) => ({ store: ST2, master: [{ emp_id: 'Z01', name: '甲員', store: 'HQ' }],
  SHEETS: { 'S-CF': { requests: has ? [RQ('甲員', '2026-11-05', 'trip', '')] : [RQ('甲員', '2026-11-05', 'ot', ''), RQ('甲員', '2026-11-05', 'trip', '', 'pending')], leave: [] },
            'S-HQ': { requests: [], leave: [LV('2026-11-05', '甲員', '出差', 'CF')] } } });
chk('來源店的出差單（kind=trip、leave_type 空白）對「出差」鏡像列：不列；來源店只有加班單＋審核中的出差單＝照列', [mm(P_NEW, trip(true), '2026-11', 'HQ').out, mm(P_NEW, trip(false), '2026-11', 'HQ').out],
  [[], [['Z01', '2026-11-05', '出差', 'leave']]]);
const blank = { store: ST2, master: [{ emp_id: 'Z01', name: '甲員', store: 'HQ' }],
  SHEETS: { 'S-CF': { requests: [RQ('甲員', '2026-11-05', 'leave', '補休')], leave: [] },
            'S-HQ': { requests: [], leave: [LV('2026-11-05', '甲員', '補休', '   '), LV('2026-11-06', '甲員', '補休', '')] } } };
const rb = mm(P_NEW, blank, '2026-11', 'HQ');
chk('mirror_src 只有空白／空字串＝不是鏡像列：照本店規則列、不讀來源店，跟修前逐字相同', [rb.out, rb.log.some((x) => !x.startsWith('HQ|')), JSON.stringify(rb.out) === JSON.stringify(mm(P_OLD, blank, '2026-11', 'HQ').out)],
  [[['Z01', '2026-11-05', '補休', 'leave'], ['Z01', '2026-11-06', '補休', 'leave']], false, true]);

console.log('\n══ 3) 沒有鏡像列：隨機對照基準逐字相同 ══');
let seed = Number(process.env.LEAVE_MIRROR_SEED || 20261130);
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const N = Number(process.env.LEAVE_MIRROR_N || 2000);
function world(n, mirror) {
  const W = { store: STORES, master: [], SHEETS: { LOCAL: { requests: [], leave: [] }, 'S-CF': { requests: [], leave: [] }, 'S-HQ': { requests: [], leave: [] }, 'S-MZTGF': { requests: [], leave: [] } } };
  const sheetOf = { SSLGF: 'LOCAL', CF: 'S-CF', HQ: 'S-HQ', MZTHQ: 'S-HQ', SSLHQ: 'S-HQ', MZTGF: 'S-MZTGF' };
  const types = ['事假', '病假', '補休', '特休假', '出差', ' 特休假'];
  for (let i = 0; i < n; i++) {
    const nm = '員' + (i % 300), st = pick(Object.keys(sheetOf));
    if (i < 300) W.master.push({ emp_id: 'R' + i, name: rnd() < 0.05 ? nm + ' ' : nm, store: st });
    const sh = W.SHEETS[sheetOf[pick(Object.keys(sheetOf))]], d = '2026-' + pick(['10', '11', '11', '12']) + '-' + String(1 + Math.floor(rnd() * 28)).padStart(2, '0'), t = pick(types);
    const x = rnd();
    if (x < 0.45) sh.requests.push(RQ(nm, d, t.trim() === '出差' ? 'trip' : pick(['leave', 'leave', 'ot', 'miss']), t, pick(['approved', 'approved', 'pending', 'rejected', 'voided', 'cancelled'])));
    else if (x < 0.9) sh.leave.push(LV(d, rnd() < 0.05 ? nm + ' ' : nm, t));
    else { sh.requests.push(RQ(nm, d, 'leave', t)); sh.leave.push(LV(d, nm, t)); }
    if (mirror && rnd() < 0.3) { W.SHEETS['S-HQ'].leave.push(LV(d, nm, t, 'CF')); if (rnd() < 0.6) W.SHEETS['S-CF'].requests.push(RQ(nm, d, t.trim() === '出差' ? 'trip' : 'leave', t)); }
  }
  return W;
}
const W5 = world(N);
let same = true, sameLog = true, total = 0;
for (const ym of ['2026-10', '2026-11', '2026-12']) for (const st of ['SSLGF', 'CF', 'HQ', 'MZTHQ', 'SSLHQ', 'MZTGF', 'NOCLK']) {
  const a = mm(P_OLD, W5, ym, st), b = mm(P_NEW, W5, ym, st);
  total += a.out.length;
  if (JSON.stringify(a.out) !== JSON.stringify(b.out)) same = false;
  if (JSON.stringify(a.log) !== JSON.stringify(b.log)) sameLog = false;
}
chk(N + ' 筆隨機（3 個月 × 7 個代號，含三個總部代號共用總部表）擋項逐字相同、讀表順序相同', [same, sameLog], [true, true]);
chk('樣本有意義：基準擋項合計 > 200', total > 200, true);
const W6 = world(800, true);
let diffN = 0, subset = true;
for (const st of ['HQ', 'MZTHQ']) {
  const a = mm(P_OLD, W6, '2026-11', st).out.map((x) => JSON.stringify(x)), b = mm(P_NEW, W6, '2026-11', st).out.map((x) => JSON.stringify(x));
  diffN += a.length - b.length;
  if (!b.every((x) => a.includes(x))) subset = false;
}
chk('對照組（加上鏡像列、六成來源店有單）：抓得到差異、這一版的擋項都在基準裡（只少不多）', [diffN > 0, subset], [true, true]);

// 結果跟鏡像列的順序無關：兩個來源（CF、MZTGF）隨機有無單，總部表的列打亂 20 次，擋項逐字相同
const W7 = world(600, true);
W7.SHEETS['S-HQ'].leave.forEach((l, i) => { if (l.mirror_src && i % 2) { l.mirror_src = 'MZTGF'; if (rnd() < 0.5) W7.SHEETS['S-MZTGF'].requests.push(RQ(l['姓名'], l['日期'], String(l['假別']).trim() === '出差' ? 'trip' : 'leave', l['假別'])); } });
W7.SHEETS['S-HQ'].leave = W7.SHEETS['S-HQ'].leave.concat(W7.SHEETS['S-HQ'].leave.filter((l) => l.mirror_src === 'MZTGF').map((l) => Object.assign({}, l, { mirror_src: 'CF' })));
const ref7 = JSON.stringify(mm(P_NEW, W7, '2026-11', 'HQ').out);
let stable = true;
for (let t = 0; t < 20; t++) {
  const Wx = JSON.parse(JSON.stringify(W7)), a = Wx.SHEETS['S-HQ'].leave;
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  if (JSON.stringify(mm(P_NEW, Wx, '2026-11', 'HQ').out) !== ref7) stable = false;
}
chk('兩個來源混在一起、總部表的列打亂 20 次：擋項逐字相同（跟順序無關）', [stable, JSON.parse(ref7).length > 0], [true, true]);

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
