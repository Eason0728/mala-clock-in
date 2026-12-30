/**
 * 自訂加薪／扣款每月沿用——驗收找到的「畫面＝計入＝鎖定」破口與小項（2026-12-28）。
 *   N  當月自己的自訂項只改名稱、沒存檔就重算 → 重新整理後不可以畫面原名、薪資單新名還能鎖
 *   D  2026-12 起金額一律用計薪的取整結果：畫面、讀取回傳、存檔寫入、薪資同一個整數
 *   M  金額空白的訊息不可以說「不是數字」
 *   T  只按「本月不沿用」存檔成功不顯示「0 人」
 * 確認修正前會紅：CC_REF=e38ad4b node tests/custom-carry-r3.test.js
 */
'use strict';
const { ST, J, E, row, env, lines, draft, browser } = require('./helpers/custom-carry-page');
let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const eq = (got, want, m) => { const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); } };
const nz = (L) => (L || []).filter((x) => x[1]);
const tri = (p, s) => [nz(p.grid()), p.shown(), draft(s)];
async function lock(p, s) {
  await p.toggleLock();
  return s.__DATA.run.some((r) => r.ym === '2026-12' && r.status === 'final') ? [draft(s), nz(p.grid()), p.shown()] : '擋';
}
const L3 = (x) => [x, x, x];
const open = async (s, ym) => { const p = browser(s, ym); await p.loadMonth(); return p; };
const stale = (s) => s.call('payRunCarryStale_', s.__DATA.run, '2026-12', ST);
const DEC = (o) => row('2026-12', 'E1', o), NOV = (o) => row('2026-11', 'E1', o);
const OWN = { custom_add_label: '舊名', custom_add_amt: 500, custom_add_more: '[{"label":"舊二","amt":5}]', custom_ded_label: '舊扣', custom_ded_amt: 20 };
const SAVED = [['舊名', 500], ['舊二', 5], ['扣舊扣', 20]];

(async () => {
  console.log('── N 只改名稱、沒存檔 ──');
  for (const fw of ['2026-11', '2026-12', '9999-12']) {
    const lab = '（FW=' + fw + '）';
    for (const [nm, side, i] of [['第一筆加薪', 'add', 0], ['第二筆加薪', 'add', 1], ['扣款', 'ded', 0]]) {
      const s = env({ fw, input: [DEC(OWN)] }), p = await open(s); await p.doCalc();
      p.type('E1', side, i, '沒存的新名'); await p.doCalc();
      eq([await lock(p, s), stale(s), s.post('payroll_get', { ym: '2026-12' }).item.length], ['擋', true, 0], 'N-1 ' + lab + nm + '改名沒存、重算 → 鎖不了；草稿算過期、payroll_get 不回');
      await p.loadMonth();
      eq([tri(p, s), await lock(p, s)], [L3(SAVED), L3(SAVED)], 'N-2 ' + lab + nm + '重新整理 → 畫面、薪資單、鎖定都是存著的名稱');
    }
    { // 改名、重算、改回原名（沒重算）就鎖：格子跟存的一樣，但草稿還是新名
      const s = env({ fw, input: [DEC(OWN)] }), p = await open(s); await p.doCalc();
      p.type('E1', 'add', 0, '沒存的新名'); await p.doCalc(); p.type('E1', 'add', 0, '舊名');
      eq([await lock(p, s), draft(s).some((x) => x[0] === '沒存的新名') && s.__DATA.run.some((r) => r.status === 'final')], ['擋', false], 'N-3 ' + lab + '改回原名沒重算就鎖 → 擋（沒存的新名不會鎖進去）');
    }
    { // 沿用那一邊只改名稱
      const s = env({ fw, input: [NOV(OWN)] }), p = await open(s); await p.doCalc(); p.type('E1', 'add', 0, '沒存的新名'); await p.doCalc(); await p.loadMonth();
      eq([tri(p, s), await lock(p, s)], [L3(SAVED), L3(SAVED)], 'N-4 ' + lab + '沿用的改名沒存 → 重新整理後回到沿用名稱');
    }
    { // 存了新名稱 → 正常
      const s = env({ fw, input: [DEC(OWN)] }), p = await open(s); p.type('E1', 'add', 0, '存好的新名'); await p.saveAtt();
      const w = [['存好的新名', 500], ['舊二', 5], ['扣舊扣', 20]];
      eq([tri(p, s), stale(s), await lock(p, s)], [L3(w), false, L3(w)], 'N-5 ' + lab + '改名後儲存 → 三者是新名、不算過期、鎖得了');
    }
  }
  { // 不可以永遠過期
    const names = ['0', 0, '  ', '', '2026-12-01', '001', 'TRUE', '=cmd', '+獎金', true, false];
    const bad = [];
    for (const nm of names) for (const k of ['custom_add_label', 'custom_ded_label']) {
      const s = env({ input: [DEC({ [k]: nm, [k.replace('label', 'amt')]: 100 })] });
      const r = s.post('payroll_calc', { ym: '2026-12' }), B = s.post('payroll_inputs', { ym: '2026-12' }).custom_base.by.E1[k === 'custom_add_label' ? 'add' : 'ded'];
      const shown = lines(r.results[0])[0][0].replace(/^扣/, ''), grid = String(B.v[0][0]);
      if (!r.ok || stale(s) || (grid.trim() && grid !== shown)) bad.push([nm, k, grid, shown]);
    }
    eq(bad, [], 'N-6 數字、布林、空白、像日期或公式的名稱：格子與薪資單同名，剛算好不算過期');
    const s = env({ input: [DEC(OWN)] }); s.post('payroll_calc', { ym: '2026-12' });
    s.__DATA.item.forEach((x) => { if (/^custom_/.test(x.item_key)) x.item_label = new Date(2026, 11, 1); });
    eq(stale(s), false, 'N-7 明細的名稱被試算表轉型（讀回不是原字串）→ 不會永遠過期');
    const t = env({ input: [DEC(OWN)] }); t.post('payroll_calc', { ym: '2026-12' }); t.__DATA.run.forEach((r) => { delete r.carry_names; });
    eq(stale(t), false, 'N-8 草稿列沒有名稱指紋（舊程式算的、或影子沙盒）→ 只比金額');
    const u = env({ input: [NOV(OWN)] }); u.post('payroll_calc', { ym: '2026-11' });
    eq(u.__DATA.run.some((r) => r.carry_names), false, 'N-9 2026-11 重算不寫名稱指紋');
    const v = env({ input: [DEC(OWN)] }); v.post('payroll_calc', { ym: '2026-12' });
    eq([JSON.stringify(v.__DATA.run).indexOf('舊名') < 0, JSON.stringify(v.post('payroll_get', { ym: '2026-12' })).indexOf('carry_names')], [true, -1], 'N-10 草稿彙總列不含名稱原文、payroll_get 不回內部欄位');
  }

  console.log('── D 小數一律取整 ──');
  for (const fw of ['2026-11', '2026-12']) {
    const lab = '（FW=' + fw + '）';
    { // 試算表裡當月是小數
      const raw = { custom_add_label: '津貼', custom_add_amt: 1000.4, custom_add_more: '[{"label":"二","amt":"199.5"},{"label":"零","amt":0.4}]', custom_ded_label: '扣', custom_ded_amt: 0.6 };
      const s = env({ fw, input: [DEC(raw)] }), p = await open(s); await p.doCalc();
      const want = [['津貼', 1000], ['二', 200], ['扣扣', 1]], A = s.post('payroll_inputs', { ym: '2026-12' }).inputs.E1;
      eq([tri(p, s), [A.custom_add_amt, A.custom_add_more.map((x) => x.amt), A.custom_ded_amt]], [L3(want), [1000, [200, 0], 1]], 'D-1 ' + lab + '1000.4／199.5／0.4／0.6 → 格子、薪資、讀取回傳都是取整值');
      eq(p.grid().filter((x) => x[0] === '零'), [['零', 0]], 'D-2 ' + lab + '有名稱的 0.4 → 0');
      p.type('E2', 'add', 0, '別人', 5); await p.saveAtt();   // 改別人的自訂項：E1 沒動、照寫回去
      const r = s.rows('2026-12', 'E1')[0];
      eq([r.custom_add_amt, JSON.parse(r.custom_add_more).map((x) => Number(x.amt)), r.custom_ded_amt, tri(p, s)[2], await lock(p, s)], [1000, [200, 0], 1, want, L3(want)], 'D-3 ' + lab + '存別人的項目 → 寫進試算表的也是整數；鎖定一致');
    }
    { // 在格子裡打小數
      const s = env({ fw, input: [DEC({ custom_add_label: '津貼', custom_add_amt: 500 })] }), p = await open(s);
      p.type('E1', 'add', 0, undefined, 1000.4);
      eq(p.grid(), [['津貼', 1000]], 'D-4 ' + lab + '打 1000.4 → 格子立刻是 1000');
      await p.doCalc(); eq(tri(p, s), L3([['津貼', 1000]]), 'D-5 ' + lab + '重算 → 三者 1000');
      await p.saveAtt(); eq([s.rows('2026-12', 'E1')[0].custom_add_amt, tri(p, s), await lock(p, s)], [1000, L3([['津貼', 1000]]), L3([['津貼', 1000]])], 'D-6 ' + lab + '儲存、鎖定 → 1000');
    }
    { // 來源月（11 月）是小數
      const s = env({ fw, input: [NOV({ custom_add_label: '津貼', custom_add_amt: 1000.4, custom_add_more: '[{"label":"小","amt":0.4},{"label":"","amt":0.3}]', custom_ded_label: '扣', custom_ded_amt: '199.5' })] }), p = await open(s); await p.doCalc();
      const want = [['津貼', 1000], ['扣扣', 200]];
      eq([tri(p, s), (p.CARRY.errors || []).length, stale(s), s.nov().custom_add_amt], [L3(want), 0, false, 1000.4], 'D-7 ' + lab + '11 月小數沿用到 12 月 → 取整、不報錯、不過期、11 月那格不動');
      eq(await lock(p, s), L3(want), 'D-8 ' + lab + '鎖得了');
    }
  }
  { // 沒有名稱、取整後 0 的，跟沒有名稱的 0 一樣
    const run = (amt) => { const s = env({ input: [NOV({ custom_add_label: '津貼', custom_add_amt: 1000 }), DEC({ custom_add_amt: amt })] }); return [lines(s.post('payroll_calc', { ym: '2026-12' }).results[0]), stale(s)]; };
    eq([run(0.4), run(-0.4)], [run(0), run(0)], 'D-9 沒有名稱的 0.4、-0.4 與沒有名稱的 0 同一個結果');
    const s = env({ input: [DEC({ custom_add_label: '追扣', custom_add_amt: -1000.4 })] });
    eq(lines(s.post('payroll_calc', { ym: '2026-12' }).results[0]), [['追扣', -1000]], 'D-10 負數照同一支取整');
    const u = env({ input: [NOV({ custom_add_label: '津貼', custom_add_amt: 1000.4 })] });
    eq(u.post('payroll_inputs', { ym: '2026-11' }).inputs.E1.custom_add_amt, 1000.4, 'D-11 2026-11 讀取照舊不取整');
  }

  console.log('── M 金額空白的訊息 ──');
  {
    const s = env({ input: [] }), p = await open(s);
    p.type('E1', 'add', 0, '只有名稱', ''); p.type('E1', 'ded', 0, '扣名', ''); await p.saveAtt();
    const m = p.last()[0];
    eq([/沒有填金額/.test(m), /不是數字/.test(m), s.rows('2026-12').length], [true, false, 0], 'M-1 存檔時金額空白 → 說「沒有填金額」、不說「不是數字」');
    p.type('E1', 'add', 0, '只有名稱', 'abc'); p.type('E1', 'ded', 0, '', ''); await p.saveAtt();
    eq(/不是數字/.test(p.last()[0]), true, 'M-2 打了文字 → 仍說不是數字');
    for (const [col, o] of [['加薪第一筆', { custom_add_label: 'x', custom_add_amt: '' }], ['加薪第二筆', { custom_add_more: '[{"label":"x","amt":""}]' }], ['扣款', { custom_ded_label: 'x', custom_ded_amt: ' ' }]]) {
      const msg = (input, pick) => { const t = env({ input }); return pick(t.post('payroll_inputs', { ym: '2026-12' })); };
      const a = msg([NOV(o)], (r) => r.custom_carry.errors[0].message), g = col === '扣款' ? 'ded' : 'add', b = msg([DEC(o)], (r) => r.custom_base.by.E1[g].why);
      eq([a, b].map((x) => [/沒有填金額/.test(x), /不是數字/.test(x)]), [[true, false], [true, false]], 'M-3 試算表裡' + col + '金額空白（上月、當月）→ 說「沒有填金額」');
    }
  }

  console.log('── T 只按本月不沿用的提示 ──');
  for (const fw of ['2026-12', '9999-12']) {
    const s = env({ fw, input: [NOV({ custom_add_label: '津貼', custom_add_amt: 1000 })] }), p = await open(s); await p.doCalc(); p.off('E1', 'add'); p.log.toasts.length = 0; await p.saveAtt();
    const t = p.log.toasts.map((x) => x[0]).join('｜');
    eq([/已儲存/.test(t), /0 人/.test(t)], [true, false], 'T-1（FW=' + fw + '）只按本月不沿用 → 提示已儲存、沒有「0 人」（實際：' + t + '）');
  }
  {
    const s = env({ input: [] }), p = await open(s); p.type('E1', 'add', 0, '津貼', 5); p.log.toasts.length = 0; await p.saveAtt();
    eq(/工時已儲存（1 人）/.test(p.log.toasts.map((x) => x[0]).join()), true, 'T-2 有存到人 → 照舊顯示人數');
  }
  finished = true;
  console.log('\n' + pass + ' 通過，' + fail + ' 失敗');
  if (fail) process.exitCode = 1;
})().catch((e) => { finished = true; console.error(e); process.exitCode = 1; });
