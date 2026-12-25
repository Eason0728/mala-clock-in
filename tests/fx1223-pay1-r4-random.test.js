/* PAY-1 第 4 輪：特休折算「同一服務年度只發一次、也不漏發」的隨機操作序列（引擎＝真程式 payroll-vm；人名代號、資料全部虛構）。
 *
 * 每一組：一位正職（到職日隨機、含月底 28～31 號），在 2026-11～2028-06 之間隨機做
 *   鎖月、解鎖、更正到職日（跟原始到職日差 ≤ 29 天）、改離職日（提前／延後／跨週年／週年前一天／清空）、補登特休（0.25～8H）；
 *   最後把每個週年到期月、離職月（還沒鎖的）依序鎖完。
 * 每次鎖月前用獨立的 oracle（不呼叫系統函式）算「這個月該發幾小時」：
 *   要結的年度＝這個月到期的那一年（週年前一天在這個月）＋離職日所在的那一年（離職月才有）；
 *   某年度已發＝別的已鎖月份有折算列、而且那列寫的年度起算日（照當時的到職日換成第幾年）就是這一年；
 *   該發＝沒發過的年度各自「天數×8－那一年已休」（不小於 0）相加，2026-12 起取兩位、之前取一位。
 * 判定：系統 ＞ oracle＝多發（失敗）；系統 ＜ oracle 而且沒有 annual_check 提醒＝沒提醒的漏發（失敗）；
 *       最後每一年（照最後的到職日）所有已鎖月份分到的時數合計 ＞ 那一年額度＝失敗。
 * 用法：node tests/fx1223-pay1-r4-random.test.js（FX_BIG=1＝到職日更正 ±200 天、只印統計；FX_SEEDS＝逗號分隔種子，預設 20261224,31415926,777001；FX_N＝每個種子組數，預設 700；
 *       FX_SRC＝拿別版 Payroll.gs 跑同一套序列、只印統計不判失敗，用來對照） */
'use strict';
const vm = require('vm'), fs = require('fs');
const H = require('./helpers/payroll-vm');
const J = (x) => JSON.parse(JSON.stringify(x));
const KEY = 'k', ST = 'SSLGF';
const SEEDS = String(process.env.FX_SEEDS || '20261224,31415926,777001').split(',').map(Number);
const NS = +(process.env.FX_N || 700);
const SRC = process.env.FX_SRC ? fs.readFileSync(process.env.FX_SRC, 'utf8') : null;
const BIG = process.env.FX_BIG === '1';   // 到職日更正超過保證範圍（±200 天）：只印統計、不判失敗（看退回月份判斷＋提醒的情形）

const pad = (n) => String(n).padStart(2, '0');
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
function addM(h, n) { const [y, m, d] = h.split('-').map(Number); const t = y * 12 + (m - 1) + n; const yy = Math.floor(t / 12), mm = t % 12 + 1; return yy + '-' + pad(mm) + '-' + pad(Math.min(d, dim(yy, mm))); }
const addD = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ymAdd = (ym, k) => { let [y, m] = ym.split('-').map(Number); m += k; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return y + '-' + pad(m); };
const monthsOf = (a, b) => { const o = []; for (let x = a; x <= b; x = ymAdd(x, 1)) o.push(x); return o; };
const R1 = (v) => Math.round(v * 10) / 10, R2 = (v) => Math.round(v * 100) / 100;
const MS = monthsOf('2026-11', '2028-06');
/* 某個到職日的各特休年度：k＝0 是滿半年那期（3 天），k≥1 是第 k 年（勞基法 §38 天數） */
function periods(hire) {
  const o = [{ k: 0, ps: addM(hire, 6), pe: addM(hire, 12), days: 3 }];
  for (let k = 1; k <= 8; k++) o.push({ k, ps: addM(hire, 12 * k), pe: addM(hire, 12 * k + 12), days: k < 2 ? 7 : k < 3 ? 10 : k < 5 ? 14 : k < 10 ? 15 : Math.min(30, 15 + (k - 9)) });
  return o;
}

function runSeed(seed0) {
  let seed = seed0 >>> 0;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 1) / 0x80000000; };
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const pick = (a) => a[ri(0, a.length - 1)];
  const st = { seqs: 0, locks: 0, lockFail: 0, paidLocks: 0, over: 0, overNote: 0, underSilent: 0, underNote: 0, capOver: 0, ops: {}, ex: [] };
  for (let it = 0; it < NS; it++) {
    const y0 = ri(2024, 2026), m0 = y0 === 2026 ? ri(1, 4) : ri(1, 12);
    const d0 = pick([1, 2, 10, 15, 16, 28, 29, 30, 31]);
    const hire0 = y0 + '-' + pad(m0) + '-' + pad(Math.min(d0, dim(y0, m0)));
    let hire = hire0;
    const leave0 = rnd() < 0.3 ? '' : pick(MS) + '-' + pad(pick([1, 10, 15, 20, 28, 30, 31]));
    const fixLd = (s) => { if (!s) return s; const [y, m, d] = s.split('-').map(Number); return y + '-' + pad(m) + '-' + pad(Math.min(d, dim(y, m))); };
    const master = [H.ftEmp({ emp_id: 'Z1', name: '代號Z1', health_ins: 0, store: ST, hire_date: hire0, leave_date: fixLd(leave0) })];
    const data = { master, holiday: monthsOf('2025-01', '2029-12').map((ym) => ({ ym, red_days: 9, note: '', dates: '', store: '' })), config: [], run: [], item: [], input: [], bonus: [], audit: [],
      leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [], store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] };
    const clock = { [ST]: { roster: [{ emp_id: 'Z1', name: '代號Z1', active: true }], approved: [], events: [], leave: [], requests: [] } };
    const s = H.load(Object.assign({ data, clock, today: '2029-01-05' }, SRC ? { payrollSrc: SRC } : {}));
    vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; paySchedMissingAll_ = function(){ return []; }; payLeaveMismatch_ = function(){ return []; }; currentYmTaipei = function () { return __TODAY.slice(0, 7); };`, s);
    const post = (fn, body) => J(s.call(fn, Object.assign({ admin_key: KEY }, body)));
    const M = () => s.__DATA.master[0];
    const leaves = [];          // [日期, 時數]
    const lockHire = {};        // 月份 → 鎖定時的到職日（換算那一列標記是第幾年）
    const parts = {};           // 月份 → {k: 時數}（系統跟 oracle 相同時記下各年度分到多少）
    const log = [];
    const isFinal = (ym) => s.__DATA.run.some((r) => r.ym === ym && r.emp_id === 'Z1' && String(r.status) === 'final');
    const lockedMonths = () => MS.filter(isFinal);
    /* 別的已鎖月份已發過哪幾年（照寫入當時的到職日把標記換成第幾年） */
    function paidKs(exceptYm) {
      const ks = new Set();
      s.__DATA.item.forEach((x) => {
        if (x.item_key !== 'annual_payout' || x.emp_id !== 'Z1' || !(Number(x.amount) > 0) || x.ym === exceptYm || !isFinal(x.ym)) return;
        const tags = (String(x.memo || '').match(/\d{4}-\d{2}-\d{2}/g) || []);
        const P = periods(lockHire[x.ym]);
        tags.forEach((t) => { const p = P.find((q) => q.ps === t); if (p) ks.add(p.k); else ks.add('?' + t); });
      });
      return ks;
    }
    function oracle(ym) {
      const ld = M().leave_date;
      if (ld && ld < ym + '-01') return null;   // 已離職：不在名單
      const P = periods(hire);
      const set = [];
      const ps0 = P.find((p) => addD(p.pe, -1).slice(0, 7) === ym); if (ps0) set.push(ps0);
      if (ld && ld.slice(0, 7) === ym) { const pl = P.find((p) => p.ps <= ld && ld < p.pe); if (pl && set.indexOf(pl) < 0) set.push(pl); }
      const paid = paidKs(ym);
      const out = {}; let tot = 0;
      set.forEach((p) => {
        if (paid.has(p.k)) return;
        const used = leaves.filter((l) => l[0] >= p.ps && l[0] < p.pe).reduce((a, l) => a + l[1], 0);
        const h = Math.max(0, p.days * 8 - used); out[p.k] = h; tot += h;
      });
      return { tot: ym < '2026-12' ? R1(tot) : R2(tot), parts: out };
    }
    function lock(ym) {
      const ld0 = M().leave_date;
      if (ld0 && ld0 < ym + '-01') return;   // 離職日之後的月份不算薪資（名單上不該有他），不鎖
      const exp = oracle(ym);
      const c = post('handlePayrollCalc', { ym, store: ST });
      const row = (c.results || []).find((x) => x.emp_id === 'Z1');
      const it = row && row.earn.find((i) => i.item_key === 'annual_payout');
      const sys = it ? Number(it.qty) : 0, note = row ? (row.annual_check || '') : '';
      const f = post('handlePayrollFinalize', { ym, store: ST, lock: true, operator: 'QA' });
      st.locks++;
      if (!(c.ok && f.ok)) { st.lockFail++; st.failWhy = st.failWhy || {}; const w = String(c.error || f.error); st.failWhy[w] = (st.failWhy[w] || 0) + 1; log.push(['lockfail', ym, w]); return; }
      lockHire[ym] = hire;
      if (sys > 0) st.paidLocks++;
      const want = exp ? exp.tot : 0;
      if (sys > want + 0.005) { st.over++; if (note) st.overNote++; bad('多發', ym, sys, want, note); }
      else if (sys < want - 0.005) { if (note) st.underNote++; else { st.underSilent++; bad('沒提醒的漏發', ym, sys, want, note); } }
      parts[ym] = Math.abs(sys - want) <= 0.005 && exp ? exp.parts : null;
      log.push(['lock', ym, sys, want]);
    }
    function bad(kind, ym, sys, want, note) { if (st.ex.length < 8) st.ex.push({ kind, seed: seed0, it, hire0, hire, ld: M().leave_date, ym, sys, want, note, leaves: leaves.slice(), log: log.slice() }); }
    const ops = ri(4, 10);
    for (let o = 0; o < ops; o++) {
      const t = ri(0, 5);
      st.ops[t] = (st.ops[t] || 0) + 1;
      if (t === 0 || t === 5) { const ld1 = M().leave_date; const ms = MS.filter((m) => !isFinal(m) && !(ld1 && ld1 < m + '-01')); if (ms.length) lock(pick(ms)); }
      else if (t === 1) {
        const ms = lockedMonths(); if (!ms.length) continue;
        const m = pick(ms); const u = post('handlePayrollFinalize', { ym: m, store: ST, lock: false, reason: 'QA', operator: 'QA' });
        log.push(['unlock', m, !!u.ok]);
        if (u.ok && rnd() < 0.5) lock(m);
      } else if (t === 2) {
        hire = addD(hire0, BIG ? ri(-200, 200) || 1 : pick([-29, -15, -3, -2, -1, 1, 2, 3, 7, 15, 29]));
        M().hire_date = hire; log.push(['hire', hire]);
      } else if (t === 3) {
        const P = periods(hire), p = pick(P.slice(0, 4)), cur = M().leave_date;
        const c2 = ri(0, 6);
        let ld = c2 === 0 ? '' : c2 === 1 ? addD(p.pe, -1) : c2 === 2 ? p.pe : c2 === 3 ? addD(p.pe, 1) : c2 === 4 ? pick(MS) + '-' + pad(pick([1, 15, 28, 31]))
          : (cur ? addM(cur, pick([-13, -6, -2, -1, 1, 2, 6, 12, 13])) : pick(MS) + '-15');
        ld = fixLd(ld); M().leave_date = ld; log.push(['leave', ld]);
      } else {
        const P = periods(hire);
        const d = addD(P[0].ps, ri(-20, 900));
        const h = pick([0.25, 0.5, 1, 4, 8]);
        s.__CLOCK[ST].leave.push({ '日期': d, '姓名': '代號Z1', '假別': '特休假', '時數': h }); leaves.push([d, h]); log.push(['annual', d, h]);
      }
    }
    // 收尾：每個週年到期月、離職月（還沒鎖的）依序鎖完
    const P = periods(hire), ld = M().leave_date;
    MS.forEach((ym) => {
      if (isFinal(ym)) return;
      if (ld && ld < ym + '-01') return;
      const due = P.some((p) => addD(p.pe, -1).slice(0, 7) === ym) || (ld && ld.slice(0, 7) === ym);
      if (due) lock(ym);
    });
    // 每一年（照最後的到職日）分到的時數合計不超過那一年額度
    const byK = {};
    lockedMonths().forEach((ym) => { const pt = parts[ym]; if (!pt) return; Object.keys(pt).forEach((k) => { byK[k] = (byK[k] || 0) + pt[k]; }); });
    Object.keys(byK).forEach((k) => { const p = P.find((q) => String(q.k) === k); if (byK[k] > p.days * 8 + 0.005) { st.capOver++; bad('超過年度上限', '-', byK[k], p.days * 8, ''); } });
    st.seqs++;
  }
  return st;
}

let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const tot = { seqs: 0, locks: 0, lockFail: 0, paidLocks: 0, over: 0, overNote: 0, underSilent: 0, underNote: 0, capOver: 0 };
SEEDS.forEach((sd) => {
  const r = runSeed(sd);
  Object.keys(tot).forEach((k) => { tot[k] += r[k]; });
  console.log('種子 ' + sd + '：' + r.seqs + ' 組、鎖月 ' + r.locks + ' 次（失敗 ' + r.lockFail + '、有折算 ' + r.paidLocks + '）；多發 ' + r.over + '（其中有提醒 ' + r.overNote + '）、沒提醒的漏發 ' + r.underSilent + '、有提醒的少發 ' + r.underNote + '、超過年度上限 ' + r.capOver + '｜操作次數 ' + JSON.stringify(r.ops));
  if (r.failWhy) console.log('  鎖月失敗原因：' + JSON.stringify(r.failWhy));
  r.ex.forEach((x) => console.log('  例：' + JSON.stringify(x)));
  if (!SRC && !BIG) eq('R-' + sd + ' 多發 0、沒提醒的漏發 0、超過年度上限 0、鎖月都成功', [r.over, r.underSilent, r.capOver, r.lockFail], [0, 0, 0, 0]);
});
console.log('合計：' + JSON.stringify(tot));
if (!SRC && !BIG) eq('R-合計至少 2,000 組、有折算的鎖月至少 1,000 次', [tot.seqs >= 2000, tot.paidLocks >= 1000], [true, true]);
console.log('\n' + (fail ? '❌' : '✅') + ' PAY-1 第 4 輪隨機操作序列：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
