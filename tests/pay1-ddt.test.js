/* PAY-1 特休未休折算：資料帶入測試（2026-12-30，PR #370 上線後補）。
 *
 * 引擎＝真程式（helpers/payroll-vm 載入 Code.gs＋Payroll.gs＋Requests.gs，只把試算表換成記憶體假表）。
 * 資料每次執行重抽：正職／計時（有投保、沒投保）、年資未滿半年／半年～一年／1、2、3～4、5～9、10 年以上、年中到職、
 * 離職當月（月中、週年前一天、新年度第一天、鎖定後延後離職日）、調店、僅支援列、別店同工號、已休 0／零頭／半天／全休完／超休、
 * 月薪與時薪隨機（分層挑出剛好 x.5 元的組合）。假工號、假姓名。
 * 另有每次固定放的邊界組（12 人）：小辛辣計時、到職日 1 號，滿 6 個月／1／2／3／5／10 年剛好落在某月 1 號，在職與當月離職各一。
 * 年資加給差一天（「滿 6 個月的次月起」寫成當月起）只有「滿 6 個月當月離職」那一人分得出來，所以不能靠隨機抽。
 *
 * 計時工時比例要用到「哪幾個月有薪資列」，由本檔只看資料判斷、並跟系統回的列對（不照系統回什麼記帳）：
 *   離職月之後＝沒有；在職且工時分頁有這個月的列＝有。
 *   到職月之前（在職 0 天）：當月有假單或工時資料才有一列 0 時數（payMonthActivity_ 註解的規則）；這一列鎖定後算進 12 個月平均
 *   （需求沒寫到職前的月份該不該算，本檔照「結算過的月份」算；出題裡只有到職前被填了事假的人會遇到）。
 *   判斷不出來的情況：在職但工時分頁沒有這個月的列（只剩打卡資料，本檔沒造打卡）＝不比、不算進比例，另外計數印在統計行（目前的出題不會產生，應為 0）。
 *   只比計時（正職的薪資列不影響折算）。
 *
 * 預期值全部由本檔照規格自己算（不呼叫系統任何計算函式），分數用 BigInt 有理數、最後才四捨五入（剛好 .5 進位）。
 * 規格出處：docs/payroll/requirements.md 第 8、10、10b 節；skill mala-payroll references/leave.md「2026-12-29 PAY-1」與計時特休段；PR #370。
 *   特休天數（勞基法§38 週年制）：滿 6 個月 3 天、滿 1 年 7、2 年 10、3～4 年 14、5～9 年 15、10 年起每年加 1、上限 30。月底到職取該月最後一天。
 *   結算月：週年期屆滿前一日所在月份；離職月另結離職日所在那一期（週年日還沒到＝上一期）。同一年度只發一次。
 *   時數：2026-12 起用沒取整的剩餘、最後取兩位；2026-11 先取一位（計時額度也先取一位）。
 *   時薪：正職＝月工資（底薪＋職能＋職務＋夜間＋店長＋編輯＋績效上限，伙食費 0）÷30÷8；計時＝時薪＋滿勤加給 10＋年資加給 10
 *         （滿勤：勾了、當月 ≥100H、缺勤 0；年資：滿 6 個月之後的次月起；非小辛辣門市兩項都 0）。
 *   計時特休比例＝前 12 個月（不含本月）結算過的月份平均時數 ÷174，最多 1；沒投保（勞保自付與公司負擔都 0）沒有特休。
 *
 * 已知差異（照規格算與系統不符，2026-12-30 本檔首次發現，薪資金額＝只回報、未改產品）。不是放寬預期：本檔另照「那個錯法」再算一份，
 * 系統必須剛好等於那一份才歸類為已知差異，兩份都不符就是失敗。
 *   K1 別店同工號、姓名不同的人在「工時」分頁手填的特休時數，被當成本人的：本人那個月的請假紀錄整個換成那一列的時數（折算可能少發，也可能多發）。apps-script/Payroll.gs payAnnualInfo 的 usedIn（savedRows 只比 emp_id）。
 *   K2 別店同工號的人的結算列（工時，或只有折算的 0 工時列），被算進本人（計時）的特休工時比例。apps-script/Payroll.gs payPtAnnualRatio（只比 emp_id）。
 *   K3 計時特休比例的「前 12 個月」實際只取 11 個月（起點少算一個月）。apps-script/Payroll.gs payPtAnnualRatio 的 from。
 *   K4 2026-11（含以前）取一位小數用浮點 Math.round，剛好 x.x5 的值會往下（例 3.8−3.25 → 0.5，四捨五入應是 0.6）。apps-script/Payroll.gs payR1。
 *      需求寫「2026-11 以前照舊」，是否要算錯誤由主管決定。
 * 修好產品後這幾項的計數會歸零；要改成「出現就失敗」把下面 KNOWN_OK 改成 false。
 *
 * 跑法：node tests/pay1-ddt.test.js　重現：E2E_SEED=<種子>　組數：DDT_WORLDS（預設 80〔2026-12-30 由 64 加：計時 2027/1/1 以前沒有特休後有折算的人月變少，門檻不降、多抽〕、最少 50，每個世界 6 人；少於 50 直接失敗）
 * 抓錯自驗（只改記憶體裡載入的程式、不動磁碟）：DDT_MUTATE=floor｜nopaid｜used｜tenure　→ 應該要紅。 */
'use strict';
const vm = require('vm'), fs = require('fs'), path = require('path');
const H = require('./helpers/payroll-vm');

const SEED = process.env.E2E_SEED ? Number(process.env.E2E_SEED) >>> 0 : (Date.now() ^ (process.pid << 16) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
const NW = Number(process.env.DDT_WORLDS || 80), PER = 6, KEY = 'k';
const KNOWN_OK = process.env.DDT_STRICT !== '1';   // DDT_STRICT=1：已知差異也算失敗（產品修好後用）
console.log('種子 ' + SEED + '（重現：E2E_SEED=' + SEED + ' node tests/pay1-ddt.test.js）');
const MIN_NW = 50;   // 少於這個數，分層與金額的門檻驗不到，不能算通過
if (!(Number.isInteger(NW) && NW >= MIN_NW)) { console.log('❌ pay1-ddt：DDT_WORLDS=' + process.env.DDT_WORLDS + ' 少於最低 ' + MIN_NW + '，沒有驗、不算通過'); process.exit(2); }

/* ───────── 抓錯自驗：記憶體裡改產品程式 ───────── */
const PAY_SRC = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8');
const MUT = {
  floor: ['function payRoundLast_(v) { return Math.round(payNum(v) + 1e-9); }', 'function payRoundLast_(v) { return Math.floor(payNum(v) + 1e-9); }'],
  nopaid: ["if (x.ym === String(ym)) return;\n      const inYear", "return;\n      const inYear"],
  used: ['used += x.h;\n      });\n      return used;', 'used += 0;\n      });\n      return used;'],
  tenure: ['return monthStart > due ? plus : 0;', 'return monthStart >= due ? plus : 0;'],
};
let SRC = PAY_SRC;
if (process.env.DDT_MUTATE) {
  const m = MUT[process.env.DDT_MUTATE];
  if (!m || SRC.split(m[0]).length !== 2) { console.log('✗ DDT_MUTATE 找不到要改的那一段：' + process.env.DDT_MUTATE); process.exit(2); }
  SRC = SRC.replace(m[0], m[1]);
  console.log('⚠ 抓錯自驗模式：記憶體裡的 Payroll.gs 已動手腳（' + process.env.DDT_MUTATE + '），預期要紅');
}

/* ───────── 亂數 ───────── */
let rs = SEED;
function rnd() { rs = (rs + 0x6D2B79F5) >>> 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (a) => a[ri(0, a.length - 1)];
const chance = (p) => rnd() < p;
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = ri(0, i); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; };
function deck(weights) { let bag = []; return () => { if (!bag.length) { Object.keys(weights).forEach((k) => { for (let i = 0; i < weights[k]; i++) bag.push(k); }); shuffle(bag); } return bag.pop(); }; }

/* ───────── 日期 ───────── */
const pad = (n) => String(n).padStart(2, '0');
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const ymAdd = (ym, k) => { const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + k; return Math.floor(t / 12) + '-' + pad(t % 12 + 1); };
const dayIn = (ym, d) => ym + '-' + pad(Math.min(d, dim(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)))));
const addM = (s, n) => dayIn(ymAdd(s.slice(0, 7), n), Number(s.slice(8, 10)));
const addD = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const diffD = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const monthsOf = (a, b) => { const o = []; for (let x = a; x <= b; x = ymAdd(x, 1)) o.push(x); return o; };
const SIM = monthsOf('2026-11', '2027-12');
const HIST = monthsOf('2025-11', '2026-10');

/* ───────── 有理數 ───────── */
const gcd = (a, b) => { while (b) { const t = a % b; a = b; b = t; } return a < 0n ? -a : a; };
const F = (n, d) => { n = BigInt(n); d = BigInt(d === undefined ? 1 : d); const g = gcd(n, d) || 1n; return { n: n / g, d: d / g }; };
const H100 = (h) => F(Math.round(h * 100), 100);
const add = (a, b) => F(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a, b) => F(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a, b) => F(a.n * b.n, a.d * b.d);
const max0 = (a) => (a.n < 0n ? F(0) : a);
/** 非負有理數乘 scale 後四捨五入（剛好 .5 進位） */
const half = (a, scale) => Number((2n * a.n * BigInt(scale) + a.d) / (2n * a.d));
const isHalf = (a) => a.d === 2n;

/* ───────── 規格：特休年度 ───────── */
const daysOf = (k) => (k === 0 ? 3 : k === 1 ? 7 : k === 2 ? 10 : k < 5 ? 14 : k < 10 ? 15 : Math.min(30, 15 + (k - 9)));
function periods(hire) {
  const out = [{ k: 0, ps: addM(hire, 6), pe: addM(hire, 12) }];
  for (let k = 1; k <= 32; k++) out.push({ k, ps: addM(hire, 12 * k), pe: addM(hire, 12 * k + 12) });
  return out;
}
/** 手填工時那一列的特休時數有多少算進年度 p（需求：週年日在月中時，有逐日紀錄照日期比例，沒有就看週年日 ≤15 算新年度、≥16 算舊年度；第一個年度整筆收） */
function manualShare(m, h, p, dated) {
  if ((m + '-31') < p.ps || (m + '-01') >= p.pe) return F(0);
  const startsMid = p.ps.slice(0, 7) === m && p.ps.slice(8) !== '01';
  const endsMid = p.pe.slice(0, 7) === m && p.pe.slice(8) !== '01';
  if (!startsMid && !endsMid) return H100(h);
  if (startsMid && p.k === 0) return H100(h);
  let total = F(0), inside = F(0);
  dated.forEach((x) => { if (x.d.slice(0, 7) !== m) return; total = add(total, H100(x.h)); if (x.d >= p.ps && x.d < p.pe) inside = add(inside, H100(x.h)); });
  if (total.n > 0n) return mul(H100(h), F(inside.n * total.d, inside.d * total.n));
  if (startsMid && p.first) return H100(h);   // 計時第一個可發放年度、沒有逐日紀錄：整筆收（有逐日紀錄的上面已照日期切）
  const day = Number((startsMid ? p.ps : p.pe).slice(8));
  return startsMid ? (day <= 15 ? H100(h) : F(0)) : (day >= 16 ? H100(h) : F(0));
}
/** 某年度已休。merge＝true：混進別店同工號那個人的手填列（只用來辨認已知差異 K1；照規格算時是 false） */
function usedIn(P, p, merge) {
  const manual = P.inputs.filter((r) => r.hours_manual !== '0').map((r) => ({ m: r.ym, h: r.annual_h || 0 }))
    .concat(merge ? P.ghostInputs.map((r) => ({ m: r.ym, h: r.annual_h || 0 })) : []);
  const manualMonths = {};
  let u = F(0);
  manual.forEach((r) => {
    if ((r.m + '-31') < p.ps || (r.m + '-01') >= p.pe) return;
    manualMonths[r.m] = true;
    u = add(u, manualShare(r.m, r.h, p, P.leaves));
  });
  P.leaves.forEach((x) => { if (x.d >= p.ps && x.d < p.pe && !manualMonths[x.d.slice(0, 7)]) u = add(u, H100(x.h)); });
  return u;
}
/** 計時工時比例：前 12 個月（不含本月）有結算列的月份平均 ÷174，上限 1。
 *  fl 只用來辨認已知差異：runs＝K2（混進別店同工號的列）、w11＝K3（只取 11 個月）；照規格算時兩個都是 false。 */
function ptRatio(P, ym, fl) {
  const from = ymAdd(ym, fl.w11 ? -11 : -12), by = {};
  const feed = (m, h) => { if (m >= from && m < ym) by[m] = (by[m] || 0) + Math.round(h * 100); };
  P.hist.forEach((r) => feed(r.ym, r.total + r.support));
  Object.keys(P.simRuns).forEach((m) => feed(m, P.simRuns[m]));
  if (fl.runs) P.ghostRuns.forEach((r) => feed(r.ym, r.total + r.support));
  const ks = Object.keys(by);
  if (!ks.length) return F(0);
  const r = F(ks.reduce((a, k) => a + by[k], 0), 100 * ks.length * 174);
  return r.n > r.d ? F(1) : r;
}
function monthlyWage(e) { return e.base + e.skill_allow + e.job_allow + e.night_allow + e.mgr_allow + e.editor_allow + e.attend_cap; }
function ptWage(P, ym) {
  const e = P.e;
  if (e.store !== 'SSLGF') return e.wage;
  const row = P.inputs.find((r) => r.ym === ym);
  const absent = P.personal.some((d) => d.slice(0, 7) === ym);   // 當月有事假＝缺勤天數不是 0
  const attend = row && row.full_attend === 'true' && row.hours >= 100 && !absent ? 10 : 0;
  const tenure = (ym + '-01') > addM(e.hire_date, 6) ? 10 : 0;
  return e.wage + attend + tenure;
}
/** 這個月該發多少。回 { h, amt, set:[這筆涵蓋的年度起算日], half } */
function expect(P, ym, flags) {
  const fl = flags || {};
  const e = P.e, none = { h: 0, amt: 0, set: [], half: false };
  if (!P.ft && !P.insured) return none;
  const ld = e.leave_date;
  if (ld && ld.slice(0, 7) < ym) return none;
  if (e.hire_date > dayIn(ym, 31)) return none;
  /* 主管 2026-12-30：計時特休 2027/1/1 起依到職週年發放、不回溯＝起算日更早的年度視為沒有；第一個有的年度之前沒有舊年度可收。2026-11 薪資照舊（不追回已發的） */
  const all = periods(e.hire_date).filter((p) => P.ft || ym < '2026-12' || p.ps >= '2027-01-01');
  all.forEach((p, i) => { p.first = i === 0; });
  const settle = all.filter((p) => addD(p.pe, -1).slice(0, 7) === ym);
  const leavingP = ld && ld.slice(0, 7) === ym ? all.find((p) => p.ps <= ld && ld < p.pe) : null;
  const want = settle.slice();
  if (leavingP && !want.some((p) => p.ps === leavingP.ps)) want.push(leavingP);
  const ratio = P.ft ? F(1) : ptRatio(P, ym, fl);
  const early = ym < '2026-12';
  /* 取一位小數（2026-12 以前）：照規格四捨五入。fl.tie 只用來辨認已知差異 K4（剛好一半時往下捨） */
  const h10 = (a) => { const up = half(a, 10); return fl.tie && (a.n * 20n) % a.d === 0n && ((a.n * 20n) / a.d) % 2n === 1n ? up - 1 : up; };
  let sum = F(0); const set = [];
  want.forEach((p) => {
    const bySettle = settle.some((q) => q.ps === p.ps);
    /* 週年結算不看手動明細（PR #370 第 5 輪 R1、決定 3：離職月裡「上一年度那部分」也算週年結算）。
       離職日剛好是週年前一天（這一期同時是到期期與離職期）需求沒寫，本檔當離職結算（看手動明細＝不重發那一邊）。 */
    const annivOnly = bySettle && !(leavingP && leavingP.ps === p.ps);
    const paid = P.paid.filter((x) => x.ps === p.ps && x.ym !== ym && !(annivOnly && x.manual));
    if (paid.length) return;
    let quota = mul(F(daysOf(p.k) * 8), ratio);
    /* 需求 B2：2026-12 以前「離職結算」的計時額度是先取一位再減已休（週年結算本來就用原值） */
    if (early && !P.ft && leavingP && p.ps === leavingP.ps) quota = F(h10(quota), 10);
    sum = add(sum, max0(sub(quota, usedIn(P, p, !!fl.input))));
    set.push(p.ps);
  });
  const h100 = early ? h10(sum) * 10 : half(sum, 100);
  if (!(h100 > 0)) return none;
  const rate = P.ft ? F(monthlyWage(e), 240) : F(ptWage(P, ym));
  const exact = mul(F(h100, 100), rate);
  return { h: h100 / 100, amt: half(exact, 1), set, half: isHalf(exact) };
}

/* ───────── 出題 ───────── */
const dIdent = deck({ ft: 11, pt: 6, ptNone: 1 });
const dTenure = deck({ none: 2, half: 4, y1: 3, y2: 2, y3: 2, y5: 2, y10: 2 });
const dEvent = deck({ settle: 6, leaveMid: 3, leaveEnd: 2, leaveNew: 2, leaveExtend: 3, midYear: 2 });
const dUsed = deck({ zero: 2, partial: 4, halfday: 2, all: 1, over: 1 });
const dCross = deck({ none: 8, support: 2, transfer: 2, xidPay: 2, xidInput: 1, xidRun: 1, priorPaid: 2, priorYearTag: 2, manualItem: 2 });
const dX5 = deck({ yes: 2, no: 3 });
const TK = { none: 0, half: 0, y1: 1, y2: 2, y3: 3, y5: 5, y10: 10 };
const OTHER = { SSLGF: 'MZTQA', MZTQA: 'SSLGF' };

function makePerson(n, forced) {
  const ident = forced.ident || dIdent(), tenure = dTenure(), event = dEvent(), used = dUsed(), x5 = dX5() === 'yes';
  let cross = dCross();
  const ft = ident === 'ft', insured = ident === 'pt';
  if (cross === 'xidRun' && ft) cross = 'xidInput';
  const store = cross === 'transfer' || chance(0.6) ? 'SSLGF' : 'MZTQA';
  let k = TK[tenure];
  if (tenure === 'y3') k = pick([3, 4]);
  if (tenure === 'y5') k = pick([5, 7, 9]);
  if (tenure === 'y10') k = pick([10, 11, 14, 25]);
  const span = k === 0 ? 12 : 12 * k + 12;
  const T = tenure === 'half' || event === 'midYear' ? pick(monthsOf('2026-11', '2027-08')) : pick(monthsOf('2026-11', '2027-09'));
  const day = pick([1, 1, 2, 10, 15, 16, 17, 28, 29, 30, 31, ri(3, 27)]);
  let hire = dayIn(ymAdd(T, -span), day);
  if (day === 1) hire = dayIn(ymAdd(T, -span + 1), 1);
  if (tenure === 'none') hire = dayIn(ymAdd(T, -ri(1, 4)), day);
  const all = periods(hire);
  const p = all[k];
  const e = { emp_id: 'Q' + n, name: '測試' + n, is_full_time: ft ? 'true' : 'false', base: ft ? ri(2600, 5200) * 10 : 0, skill_allow: ft ? pick([0, 0, 1000, 2500, 3000]) : 0,
    job_allow: ft ? pick([0, 0, 0, 500, 1500]) : 0, night_allow: ft ? pick([0, 1000, 3000]) : 0, mgr_allow: ft ? pick([0, 0, 5000]) : 0, editor_allow: ft ? pick([0, 0, 800]) : 0,
    attend_cap: ft ? pick([0, 2000, 3000]) : 0, wage: ft ? 0 : ri(183, 260), labor_ins: insured && chance(0.7) ? 500 : 0, co_labor: 0, health_ins: 0, group_ins: 0, pension: 0,
    dormitory: 0, meal_allow: 0, ot_rate: 240, hire_date: hire, leave_date: '', active: 'true', store };
  if (insured && !e.labor_ins) e.co_labor = 900;
  let ld = '';
  if (event.indexOf('leave') === 0 || tenure === 'none') {
    const lo = p.ps > '2026-11-01' ? p.ps : '2026-11-01';
    const hi = addD(p.pe, -1) < '2027-12-31' ? addD(p.pe, -1) : '2027-12-31';
    if (tenure === 'none') ld = dayIn(T, 31);
    else if (lo <= hi) {
      if (event === 'leaveEnd') ld = hi;
      else if (event === 'leaveNew' && p.pe >= '2026-11-01' && p.pe <= '2027-12-31') ld = p.pe;
      else ld = addD(lo, ri(0, diffD(lo, hi)));
    }
  }
  if (ld) { e.leave_date = ld; e.active = 'false'; }
  const personal = chance(0.3) ? [dayIn(pick(SIM), ri(1, 28))] : [];
  const P = { e, ft, insured, personal, tag: { ident, tenure, event, used, cross, store, x5: x5 ? 'yes' : 'no' }, T, k, p, leaves: [], inputs: [], hist: [], simRuns: {},
    paid: [], ghostInputs: [], ghostRuns: [], extra: { run: [], item: [], input: [] }, dead: false, extend: event === 'leaveExtend' && !!ld };

  /* 計時：過去 12 個月的結算列（工時水準分高中低）；正職只在調店時需要 */
  const level = pick([30, 70, 110, 150, 174, 200]);
  const otherStore = OTHER[store];
  if (!ft || cross === 'transfer') {
    HIST.forEach((m) => {
      if (m < hire.slice(0, 7) || chance(0.12)) return;
      const h = Math.max(1, level + ri(-20, 20)) + pick([0, 0, 0.5, 0.25, 0.75]);
      const st = cross === 'transfer' && m < '2026-07' ? otherStore : store;
      P.hist.push({ ym: m, store: st, total: h, support: chance(0.15) ? ri(1, 12) : 0 });
    });
    if (cross === 'transfer' && !P.hist.some((r) => r.store === otherStore)) P.hist.push({ ym: '2026-03', store: otherStore, total: level, support: 0 });
  }

  /* 已休特休：落在目標年度內、到職後、離職日以前 */
  const endD = ld && ld < addD(p.pe, -1) ? ld : addD(p.pe, -1);
  const quotaRough = daysOf(p.k) * 8 * (ft ? 1 : Math.min(1, level / 174));
  let target = 0;
  if (used === 'partial') target = ri(1, Math.max(1, Math.floor(quotaRough * 4) - 1)) / 4;
  if (used === 'halfday') target = 4 * ri(1, Math.max(1, Math.floor(quotaRough / 4) - 1));
  if (used === 'all') target = Math.ceil(quotaRough * 4) / 4;
  if (used === 'over') target = Math.ceil(quotaRough) + 8;
  if (p.ps <= endD) {
    let left = target, guard = 0;
    while (left > 0 && guard++ < 200) {
      const h = used === 'halfday' ? 4 : Math.min(left, pick([0.25, 0.5, 0.75, 1, 2, 4, 4, 8, 8]));
      P.leaves.push({ d: addD(p.ps, ri(0, diffD(p.ps, endD))), h, store }); left -= h;
    }
  }
  /* 上一年度也有休（不可混進這一年） */
  if (p.k > 0 && chance(0.5)) { const q = all[p.k - 1]; P.leaves.push({ d: addD(q.ps, ri(0, diffD(q.ps, addD(q.pe, -1)))), h: pick([4, 8, 1.5]), store }); }
  if (cross === 'transfer') P.leaves.forEach((x) => { if (x.d < '2026-07-01') x.store = otherStore; });

  /* 手填工時列：計時每個月都手填時數（那個月的特休以手填的 annual_h 為準）；正職偶爾手填 */
  const mkRow = (m, o) => Object.assign({ ym: m, emp_id: e.emp_id, store, hours: 0, extra_ot: 0, deduct_days: 0, support: '[]', hours_manual: '1', annual_h: '', full_attend: '' }, o);
  SIM.forEach((m) => {
    if (m < hire.slice(0, 7)) return;
    const dated = P.leaves.filter((x) => x.d.slice(0, 7) === m).reduce((a, x) => a + x.h, 0);
    if (!ft) {
      const h = Math.max(1, level + ri(-20, 20)) + pick([0, 0, 0.5, 0.25]);
      P.inputs.push(mkRow(m, { hours: h, annual_h: dated ? (chance(0.8) ? dated : pick([4, 8])) : (chance(0.05) && m <= endD.slice(0, 7) ? pick([4, 8]) : ''), full_attend: chance(0.3) ? 'true' : '' }));
    } else if (chance(0.18) && (!ld || m <= ld.slice(0, 7))) {
      P.inputs.push(mkRow(m, { hours: 176, annual_h: dated && chance(0.7) ? dated : (chance(0.4) && m >= p.ps.slice(0, 7) && m <= endD.slice(0, 7) ? pick([4, 8, 2.5]) : '') }));
    }
  });
  if (cross === 'support') {   // 僅支援列：那個月的請假表照算（不可被這一列蓋掉）
    const ms = SIM.filter((m) => m >= hire.slice(0, 7) && m >= p.ps.slice(0, 7) && m <= endD.slice(0, 7));
    if (ms.length) {
      const m = pick(ms);
      if (!P.leaves.some((x) => x.d.slice(0, 7) === m)) { const d = dayIn(m, ri(1, 28)); if (d >= p.ps && d <= endD) P.leaves.push({ d, h: pick([4, 8]), store }); }
      P.inputs = P.inputs.filter((r) => r.ym !== m);
      const sh = ri(1, 24);
      P.inputs.push(mkRow(m, { hours: '', hours_manual: '0', support: JSON.stringify([{ store: otherStore, hours: sh, rate: 200 }]), supportH: sh }));
      P.supportMonth = m;
    }
  }

  /* 已鎖定的舊紀錄 */
  const payRow = (ym, st, nm, ps, src, hireAt) => {
    /* 折算列一定掛在一筆結算列上：本人的＝那個月也算一個結算過的月份；別人的＝0 工時列（只有 K2 的算法會算到它） */
    if (nm !== e.name) P.ghostRuns.push({ ym, store: st, total: 0, support: 0 });
    else if (!ft && !P.hist.some((r) => r.ym === ym)) P.hist.push({ ym, store: st, total: Math.max(1, level + ri(-20, 20)), support: 0 });
    P.extra.run.push({ ym, emp_id: e.emp_id, name: nm, store: st, status: 'final', net: 1, ratio: 1, is_full_time: ft ? 'true' : 'false', total_hours: '', support_hours: '' });
    P.extra.item.push({ ym, emp_id: e.emp_id, item_type: 'earning', item_key: 'annual_payout', item_label: '特休未休折算', qty: 8, rate: 100, amount: 800, source: src,
      memo: src === 'auto' ? '特休年度起算日 ' + ps + '（到職 ' + hireAt + '）' : '', store: st });
  };
  const insideYms = monthsOf(ymAdd(p.ps.slice(0, 7), 1), ymAdd(T, -1)).filter((m) => m < '2026-11' && m <= addD(p.pe, -1).slice(0, 7));
  if (cross === 'priorPaid') {
    const m = ymAdd('2026-11', -ri(1, 3));
    if (m >= p.ps.slice(0, 7)) { payRow(m, store, e.name, p.ps, 'auto', hire); P.paid.push({ ym: m, ps: p.ps }); }
  }
  if (cross === 'priorYearTag' && p.k > 0 && p.ps.slice(0, 7) < '2026-11') {
    const q = all[p.k - 1], m = p.ps.slice(0, 7);
    payRow(m, store, e.name, q.ps, 'auto', hire); P.paid.push({ ym: m, ps: q.ps });
  }
  if (cross === 'manualItem' && insideYms.length) {
    const m = pick(insideYms);
    payRow(m, store, e.name, p.ps, 'manual', hire); P.paid.push({ ym: m, ps: p.ps, manual: true });
  }
  /* 別店同工號、姓名不同的人（不可影響本人） */
  const ghostName = '別人' + n;
  if (cross === 'xidPay') {
    const m = ymAdd('2026-11', -ri(1, 3));
    payRow(m, otherStore, ghostName, p.ps, 'auto', addD(hire, ri(-90, 90)));
  }
  if (cross === 'xidInput') {
    const ms = monthsOf(p.ps.slice(0, 7), endD.slice(0, 7)).slice(-6);
    if (ms.length) { const m = pick(ms); const r = mkRow(m, { store: otherStore, hours: 160, annual_h: pick([4, 8, 16]) }); P.ghostInputs.push(r); }
  }
  if (cross === 'xidRun') HIST.forEach((m) => { P.ghostRuns.push({ ym: m, store: otherStore, total: pick([10, 40, 170, 200]), support: 0 }); });
  P.ghostName = ghostName;

  /* x.5 分層：照規格先算目標月的時數，再挑月薪／時薪讓金額剛好落在 .5 */
  if (x5) {
    const tm = ld && ld.slice(0, 7) < T ? ld.slice(0, 7) : T;
    if (tm >= '2026-11' && !P.paid.length) {
      SIM.filter((m) => m < tm).forEach((m) => { const r = P.inputs.find((x) => x.ym === m); if (!ft && r) P.simRuns[m] = r.hours_manual === '0' ? r.supportH : r.hours; });
      const probe = expect(P, tm);
      P.simRuns = {};
      if (probe.h > 0) {
        const h = Math.round(probe.h * 100);
        if (ft) { for (let d = 0; d < 48000; d += 10) if ((h * (monthlyWage(e) + d)) % 24000 === 12000) { e.base += d; break; } } else {
          const plus = ptWage(P, tm) - e.wage;
          for (let w = e.wage; w < e.wage + 200; w++) if ((h * (w + plus)) % 100 === 50) { e.wage = w; break; }
        }
      }
    }
  }
  return P;
}

/* ───────── 固定邊界組（每次都放） ───────── */
const THRESH = [6, 12, 24, 36, 60, 120];   // 特休門檻（到職後幾個月）
function makeBoundary(n, months, leaving) {
  /* 門檻落在這個月 1 號。計時特休 2027/1/1 起才發放（2026-12-30）→ 要驗得到折算，結算的那個年度起算日要在 2027-01-01 以後：
     當月離職、滿 6 個月＝1～7 月；滿 1 年在職（結滿半年那期）＝7 月以後；滿 2 年以上在職（結前一整年）＝2028-01（12 月結） */
  const M = pick(leaving || months === 6 ? monthsOf('2027-01', '2027-07') : months === 12 ? monthsOf('2027-07', '2028-01') : ['2028-01']);
  const hire = ymAdd(M, -months) + '-01';
  const k = months === 6 ? 0 : months / 12;
  const p = periods(hire)[leaving || months === 6 ? k : k - 1];
  const e = { emp_id: 'Q' + n, name: '測試' + n, is_full_time: 'false', base: 0, skill_allow: 0, job_allow: 0, night_allow: 0, mgr_allow: 0, editor_allow: 0, attend_cap: 0,
    wage: ri(183, 260), labor_ins: 500, co_labor: 0, health_ins: 0, group_ins: 0, pension: 0, dormitory: 0, meal_allow: 0, ot_rate: 240,
    hire_date: hire, leave_date: leaving ? dayIn(M, pick([1, 1, ri(2, 28)])) : '', active: leaving ? 'false' : 'true', store: 'SSLGF' };
  const P = { e, ft: false, insured: true, personal: [], tag: { boundary: months + '個月' + (leaving ? '當月離職' : '在職') }, T: M, k, p, leaves: [], inputs: [], hist: [], simRuns: {},
    paid: [], ghostInputs: [], ghostRuns: [], ghostName: '別人' + n, extra: { run: [], item: [], input: [] }, dead: false, extend: false,
    bound: { due: leaving ? M : months === 6 ? ymAdd(M, 5) : ymAdd(M, -1), paidIn: [] } };   // due＝這一組一定要有折算的月份
  const level = pick([110, 150, 174]);
  HIST.forEach((m) => { if (m >= hire.slice(0, 7)) P.hist.push({ ym: m, store: e.store, total: level + ri(-20, 20), support: 0 }); });
  SIM.forEach((m) => { if (m >= hire.slice(0, 7)) P.inputs.push({ ym: m, emp_id: e.emp_id, store: e.store, hours: level + ri(-20, 20), extra_ot: 0, deduct_days: 0, support: '[]', hours_manual: '1', annual_h: '', full_attend: chance(0.5) ? 'true' : '' }); });
  return P;
}

/** 這個月系統該不該有這個人的薪資列（只看資料，不看系統回什麼）。true／false／null＝判斷不出（見檔頭） */
function rowShould(P, ym) {
  const e = P.e;
  if (e.leave_date && e.leave_date.slice(0, 7) < ym) return false;   // 離職月之後不在計薪名單
  const hasInput = P.inputs.some((r) => r.ym === ym);
  if (ym < e.hire_date.slice(0, 7)) {   // 到職月之前（在職 0 天）：當月有假單或工時資料才出一列 0 時數
    return hasInput || P.personal.concat(P.leaves.filter((x) => x.store === e.store).map((x) => x.d)).some((d) => d.slice(0, 7) === ym);
  }
  return hasInput ? true : null;
}

/* ───────── 一個世界 ───────── */
const stats = { persons: 0, cmp: 0, paid: 0, half: 0, locks: 0, relock: 0, recheck: 0, extend: 0, notes: 0, lockFail: 0, fail: 0, dup: 0, k1: 0, k2: 0, k3: 0, k4: 0, byTag: {}, paidBy: {}, x5paid: 0, rows: 0, rowUnknown: 0, bound: 0, boundOk: 0 };
const fails = [], knownEx = {};
let knownMonths = 0;
const tagCount = (k, v) => { const o = stats.byTag[k] = stats.byTag[k] || {}; o[v] = (o[v] || 0) + 1; };

function runWorld(w, people) {
  const stores = ['SSLGF', 'MZTQA'];
  const data = { master: people.map((P) => P.e), holiday: monthsOf('2025-01', '2029-12').map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' })),
    config: [], run: [], item: [], input: [], bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
    store: stores.map((c) => ({ code: c, name: c + '（虛構）', clock_ss_id: 'SS_' + c, emp_prefix: '', active: 'true', support_group: 'sxl' })) };
  const clock = {};
  stores.forEach((c) => { clock[c] = { roster: [], approved: [], events: [], leave: [], requests: [] }; });
  people.forEach((P) => {
    const e = P.e;
    clock[e.store].roster.push({ emp_id: e.emp_id, name: e.name, active: true });
    P.leaves.forEach((x) => clock[x.store].leave.push({ '日期': x.d, '姓名': e.name, '假別': '特休假', '時數': x.h }));
    P.personal.forEach((d) => clock[e.store].leave.push({ '日期': d, '姓名': e.name, '假別': '事假', '時數': 4 }));   // 別的假不算特休（但算缺勤）
    P.hist.forEach((r) => data.run.push({ ym: r.ym, emp_id: e.emp_id, name: e.name, store: r.store, status: 'final', net: 1, ratio: 1, is_full_time: e.is_full_time, total_hours: r.total, support_hours: r.support }));
    P.inputs.forEach((r) => { const o = Object.assign({}, r); delete o.supportH; data.input.push(o); });
    P.ghostInputs.forEach((r) => data.input.push(Object.assign({}, r)));
    P.ghostRuns.forEach((r) => data.run.push({ ym: r.ym, emp_id: e.emp_id, name: P.ghostName, store: r.store, status: 'final', net: 1, ratio: 1, is_full_time: 'false', total_hours: r.total, support_hours: r.support }));
    P.extra.run.forEach((r) => {   // 同一人同月同店只會有一筆結算列
      const same = data.run.find((x) => x.ym === r.ym && x.emp_id === r.emp_id && x.store === r.store && x.name === r.name);
      if (!same) data.run.push(r);
    });
    P.extra.item.forEach((r) => data.item.push(r));
    stats.persons++;
    Object.keys(P.tag).forEach((k) => tagCount(k, P.tag[k]));
  });
  const s = H.load({ data, clock, today: '2029-01-05', payrollSrc: SRC });
  const real = /function payEmpStoresMap\(\) \{[\s\S]*?\n\}/.exec(SRC)[0];   // helpers 把它換成空表；這裡要真的（調店要讀歷任門市）
  vm.runInContext(real + `\nCONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
  const post = (fn, body) => JSON.parse(JSON.stringify(s.call(fn, Object.assign({ admin_key: KEY }, body))));
  const calc = (ym, store, dry) => post('handlePayrollCalc', dry ? { ym, store, dry_run: true } : { ym, store });
  const gotOf = (res, P) => {
    const row = (res.results || []).find((x) => x.emp_id === P.e.emp_id);
    const it = row ? row.earn.filter((i) => i.item_key === 'annual_payout') : [];
    return { h: it.reduce((a, i) => a + Number(i.qty), 0), amt: it.reduce((a, i) => a + Number(i.amount), 0), n: it.length, row, note: row ? row.annual_check || '' : '' };
  };
  const same = (g, x) => g.h === x.h && g.amt === x.amt && g.n <= 1;

  function judge(P, ym, got, phase) {
    const want = expect(P, ym);
    stats.cmp++;
    if (same(got, want)) return want;
    /* 已知差異：只試這個人用得到的錯法，系統要剛好等於某一種才算；從最少項的組合試起 */
    const avail = [];
    if (P.ghostInputs.length) avail.push(['input', 'k1']);
    if (!P.ft && P.ghostRuns.length) avail.push(['runs', 'k2']);
    if (!P.ft) avail.push(['w11', 'k3']);
    if (ym < '2026-12') avail.push(['tie', 'k4']);
    const combos = [];
    for (let mask = 1; mask < (1 << avail.length); mask++) combos.push(avail.filter((x, i) => mask & (1 << i)));
    combos.sort((a, b) => a.length - b.length);
    for (const c of combos) {
      const fl = {}; c.forEach((x) => { fl[x[0]] = true; });
      const alt = expect(P, ym, fl);
      if (!same(got, alt)) continue;
      c.forEach((x) => {
        stats[x[1]]++;
        if (!knownEx[x[1]] && c.length === 1) knownEx[x[1]] = { seed: SEED, emp: P.e.emp_id, store: P.e.store, ym, hire: P.e.hire_date, leave: P.e.leave_date, 時薪或月薪: P.ft ? monthlyWage(P.e) : ptWage(P, ym), 規格_時數金額: [want.h, want.amt], 系統_時數金額: [got.h, got.amt] };
      });
      knownMonths++;
      if (c.length === 2 && c.some((x) => x[1] === 'k4') && !knownEx.k4) knownEx.k4 = { seed: SEED, emp: P.e.emp_id, store: P.e.store, ym, 併同: c.map((x) => x[1]).join('+'), 規格_時數金額: [want.h, want.amt], 系統_時數金額: [got.h, got.amt] };
      return alt;
    }
    stats.fail++; P.dead = true;
    if (fails.length < 12) fails.push({ seed: SEED, world: w, emp: P.e.emp_id, ym, phase, tag: P.tag, hire: P.e.hire_date, leave: P.e.leave_date, ft: P.ft, wage: P.ft ? monthlyWage(P.e) : P.e.wage,
      leaves: P.leaves.map((x) => [x.d, x.h]), manual: P.inputs.filter((r) => r.annual_h !== '').map((r) => [r.ym, r.annual_h]), paid: P.paid, 規格: [want.h, want.amt], 系統: [got.h, got.amt, got.note] });
    return null;
  }

  SIM.forEach((ym) => {
    stores.forEach((store) => {
      const mine = people.filter((P) => P.e.store === store && !P.dead);
      const c = calc(ym, store);
      if (!c.ok) { stats.lockFail++; if (fails.length < 12) fails.push({ seed: SEED, world: w, ym, store, calc: c.error, msg: c.message }); return; }
      const wants = new Map();
      mine.forEach((P) => {
        const g = gotOf(c, P);
        if (!P.ft) {   // 薪資列有沒有，跟「照資料該不該有」對
          const should = rowShould(P, ym);
          if (should === null) stats.rowUnknown++; else {
            stats.rows++;
            if (!!g.row !== should) { stats.fail++; P.dead = true; if (fails.length < 12) fails.push({ seed: SEED, world: w, emp: P.e.emp_id, ym, phase: '薪資列', 照資料該有: should, 系統有: !!g.row, hire: P.e.hire_date, leave: P.e.leave_date, tag: P.tag }); return; }
          }
        }
        const want = judge(P, ym, g, '試算');
        if (!want) return;
        wants.set(P, { want, got: g });
        if (g.note) stats.notes++;
        if (g.amt > 0) {
          stats.paid++; if (want.half) { stats.half++; if (P.tag.x5 === 'yes') stats.x5paid++; }
          if (P.bound) P.bound.paidIn.push(ym);
          else { const k = P.tag.ident + '/' + P.tag.tenure; stats.paidBy[k] = (stats.paidBy[k] || 0) + 1; }
        }
      });
      if (!(c.results || []).length) return;   // 這家店這個月沒有人（都離職了）：沒有東西可鎖
      const f = post('handlePayrollFinalize', { ym, store, lock: true, operator: 'QA' });
      stats.locks++;
      if (!f.ok) { stats.lockFail++; if (fails.length < 12) fails.push({ seed: SEED, world: w, ym, store, lock: f.error, msg: f.message }); return; }
      /* 鎖定後再算：同一個月金額不變（自己那筆不算已發） */
      const again = calc(ym, store, true);
      wants.forEach((v, P) => {
        stats.recheck++;
        const g2 = gotOf(again, P);
        if (g2.h !== v.got.h || g2.amt !== v.got.amt) { stats.fail++; P.dead = true; if (fails.length < 12) fails.push({ seed: SEED, world: w, emp: P.e.emp_id, ym, phase: '鎖定後再算', before: [v.got.h, v.got.amt], after: [g2.h, g2.amt], tag: P.tag }); }
      });
      if (chance(0.12)) {   // 解鎖重算再鎖：金額不變
        const u = post('handlePayrollFinalize', { ym, store, lock: false, reason: 'QA', operator: 'QA' });
        const c2 = calc(ym, store);
        const f2 = post('handlePayrollFinalize', { ym, store, lock: true, operator: 'QA' });
        stats.relock++;
        if (!u.ok || !c2.ok || !f2.ok) { stats.lockFail++; if (fails.length < 12) fails.push({ seed: SEED, world: w, ym, store, relock: [u.error, c2.error, f2.error] }); }
        else wants.forEach((v, P) => { const g2 = gotOf(c2, P); if (g2.h !== v.got.h || g2.amt !== v.got.amt) { stats.fail++; P.dead = true; if (fails.length < 12) fails.push({ seed: SEED, world: w, emp: P.e.emp_id, ym, phase: '解鎖重算', before: [v.got.h, v.got.amt], after: [g2.h, g2.amt], tag: P.tag }); } });
      }
      /* 記帳：這個月發出去的年度；計時的工時進比例 */
      mine.forEach((P) => {
        const v = wants.get(P);
        if (v && v.got.amt > 0) v.want.set.forEach((ps) => P.paid.push({ ym, ps }));
        if (!P.ft && v && rowShould(P, ym) === true) { const r = P.inputs.find((x) => x.ym === ym); P.simRuns[ym] = !r ? 0 : r.hours_manual === '0' ? r.supportH : r.hours; }
        /* 離職當月鎖定後，離職日延後（可能跨過週年）：之後不可重發 */
        if (P.extend && P.e.leave_date.slice(0, 7) === ym) {
          const later = addD(P.e.leave_date, pick([31, 45, 75, 200, diffD(P.e.leave_date, P.p.pe) + pick([0, 5, 40])]));
          if (later.slice(0, 7) > ym) { P.e.leave_date = later; s.__DATA.master.find((m) => m.emp_id === P.e.emp_id).leave_date = later; stats.extend++; }
          P.extend = false;
        }
      });
    });
  });

  /* 整段跑完：同一個人同一個年度，系統寫下的折算列只能有一筆（不重複發） */
  people.forEach((P) => {
    const seen = {};
    s.__DATA.item.filter((x) => x.emp_id === P.e.emp_id && x.item_key === 'annual_payout' && x.source === 'auto' && SIM.indexOf(x.ym) >= 0).forEach((x) => {
      (String(x.memo).split('（')[0].match(/\d{4}-\d{2}-\d{2}/g) || []).forEach((ps) => {
        if (seen[ps]) { stats.dup++; if (fails.length < 12) fails.push({ seed: SEED, world: w, emp: P.e.emp_id, 重複發: ps, months: [seen[ps], x.ym], tag: P.tag }); }
        seen[ps] = x.ym;
      });
    });
  });
}

const t0 = Date.now();
for (let w = 1; w <= NW; w++) {
  const people = [];
  for (let i = 0; i < PER; i++) people.push(makePerson(w * 100 + i + 1, i === 0 ? { ident: 'ft' } : i === 1 ? { ident: 'pt' } : {}));
  runWorld(w, people);
}
/* 邊界組放在隨機世界之後：不影響隨機組的抽樣 */
const boundary = [];
THRESH.forEach((months, i) => [false, true].forEach((leaving, j) => boundary.push(makeBoundary((NW + 1 + Math.floor((i * 2 + j) / PER)) * 100 + (i * 2 + j) % PER + 1, months, leaving))));
for (let i = 0; i < boundary.length; i += PER) runWorld(NW + 1 + i / PER, boundary.slice(i, i + PER));
boundary.forEach((P) => {
  stats.bound++;
  if (P.bound.paidIn.indexOf(P.bound.due) >= 0) stats.boundOk++;
  else if (fails.length < 12) fails.push({ seed: SEED, 邊界組沒驗到: P.tag.boundary, emp: P.e.emp_id, 應有折算月份: P.bound.due, 實際: P.bound.paidIn });
});

console.log('\n── 抽樣分布（' + stats.persons + ' 組） ──');
Object.keys(stats.byTag).forEach((k) => console.log('  ' + k + '：' + Object.keys(stats.byTag[k]).sort().map((v) => v + '=' + stats.byTag[k][v]).join(' ')));
console.log('  有折算的人月（身分/年資）：' + Object.keys(stats.paidBy).sort().map((v) => v + '=' + stats.paidBy[v]).join(' '));
console.log('\n── 統計 ──');
console.log('種子 ' + SEED + '｜組 ' + stats.persons + '｜逐人逐月比對 ' + stats.cmp + '｜有折算人月 ' + stats.paid + '（其中剛好 x.5 元 ' + stats.half + '）｜鎖月 ' + stats.locks + '｜解鎖重鎖 ' + stats.relock +
  '｜鎖定後再算 ' + stats.recheck + '｜離職日延後 ' + stats.extend + '｜帶人工確認提醒 ' + stats.notes + '｜薪資列有無比對 ' + stats.rows + '（判斷不出 ' + stats.rowUnknown + '）｜邊界組 ' + stats.boundOk + '/' + stats.bound +
  '｜耗時 ' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒');
console.log('不符 ' + stats.fail + '｜重複發 ' + stats.dup + '｜鎖月/試算失敗 ' + stats.lockFail + '｜已知差異 ' + knownMonths + ' 人月：K1（別店同工號手填特休算進本人）' + stats.k1 +
  '、K2（別店同工號結算列算進計時比例）' + stats.k2 + '、K3（計時比例只取 11 個月）' + stats.k3 + '、K4（2026-11 時數剛好一半被往下捨）' + stats.k4);
Object.keys(knownEx).forEach((k) => console.log('  已知差異 ' + k.toUpperCase() + ' 例：' + JSON.stringify(knownEx[k])));
fails.forEach((x) => console.log('✗ ' + JSON.stringify(x)));

const checks = [
  ['逐人逐月折算時數與金額照規格（已知差異另列' + (KNOWN_OK ? '' : '；DDT_STRICT：也算失敗') + '）', stats.fail === 0 && (KNOWN_OK || knownMonths === 0)],
  ['同一年度沒有重複發', stats.dup === 0],
  ['試算與鎖月都成功', stats.lockFail === 0],
  ['至少 300 組', stats.persons >= 300],
  ['分層抽到：正職、計時有投保、計時沒投保；年資七層', Object.keys(stats.byTag.ident).length === 3 && Object.keys(stats.byTag.tenure).length === 7],
  ['固定邊界組 12 人都在該月驗到折算', stats.bound === 12 && stats.boundOk === 12],
  ['真的有驗到金額：有折算 ≥200 人月、x.5 ≥10、離職日延後 ≥10', stats.paid >= 200 && stats.half >= 10 && stats.extend >= 10],
];
let bad = 0;
checks.forEach((c) => { console.log((c[1] ? '✓ ' : '✗ ') + c[0]); if (!c[1]) bad++; });
console.log('\n' + (bad ? '❌' : '✅') + ' pay1-ddt：' + (checks.length - bad) + ' 過、' + bad + ' 失敗（種子 ' + SEED + '）');
process.exit(bad ? 1 : 0);
