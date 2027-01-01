/**
 * 自訂加薪／扣款每月沿用——外部審查（Codex 2026-12-28 第 2 輪）的重現與回歸（設計 docs/decisions/0007「畫面與後端怎麼對」）。
 *   A  刪空沿用的加薪→儲存→同一頁填回一樣的數字→重算：畫面、計入、鎖定要一致
 *   B  別人先把這個月改成自己的，原分頁只改另一邊再存：不可以畫面 0、薪資 2000
 *   C  金額只有一條規則：存檔與計算送入、試算表來源、已鎖定明細、影子匯出，壞值一律擋
 *   D  同類窮舉：存檔後、重算後、衝突後、重算失敗後、另一分頁改過後、換月再換回後…，畫面＝計入＝鎖定，或被擋
 *   E  舊版頁面、退回舊版後端、停用功能：一格不寫
 * A、B、C、D 每一種 PAY_ATT_FW_FROM 都跑（它是「逐欄手填」從哪個月起用：≤ 當月＝新存法 att_fmt 2，> 當月＝舊存法整列存；格式不對當 2026-11）。
 * 確認修正前會紅：CC_REF=c13461d node tests/custom-carry-r2.test.js
 */
'use strict';
const { ST, J, E, row, ADD, env, lines, draft, browser } = require('./helpers/custom-carry-page');
const vm = require('vm');
let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const eq = (got, want, m) => { const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); } };
const FWS = ['2026-11', '2026-12', '2027-01', '9999-12', '', null, '2026/12'];
const D200 = { custom_ded_label: '制服', custom_ded_amt: 200 };
const nz = (L) => (L || []).filter((x) => x[1]);
/** 三者：格子裡的、薪資計算頁的（null＝沒有顯示，匯出列印都擋）、草稿明細 */
const tri = (p, s) => [nz(p.grid()), p.shown(), draft(s)];
/** 真的按「鎖定本月」：回 鎖進去的明細，或 '擋'。鎖成功時畫面會重讀，再看格子一次 */
async function lock(p, s) {
  await p.toggleLock();
  const fin = s.__DATA.run.some((r) => r.ym === '2026-12' && r.status === 'final');
  return fin ? [draft(s), nz(p.grid()), p.shown()] : '擋';
}
const L3 = (x) => [x, x, x];
const open = async (s, ym) => { const p = browser(s, ym); await p.loadMonth(); return p; };

(async () => {
for (const fw of FWS) {
  const lab = '（FW=' + JSON.stringify(fw) + '）', mk = (o) => env(Object.assign({ fw, input: [row('2026-11', 'E1', ADD)] }, o || {}));
  console.log('\n── PAY_ATT_FW_FROM=' + JSON.stringify(fw) + ' ──');
  { // A
    const s = mk(), p = await open(s); await p.doCalc();
    p.type('E1', 'add', 0, '', ''); await p.saveAtt();
    eq([tri(p, s), (s.rows('2026-12', 'E1')[0] || {}).custom_own], [[[], [], []], '2026-12|E1|A'], 'A-1 ' + lab + '刪空後儲存 → 畫面、計入都沒有，記號有寫');
    p.type('E1', 'add', 0, '津貼', 1000); await p.doCalc();
    eq(tri(p, s), L3([['津貼', 1000]]), 'A-2 ' + lab + '同一頁填回 1000、重算 → 三者都是 1000（修正前：畫面 1000、薪資 0）');
    eq(await lock(p, s), '擋', 'A-3 ' + lab + '填回的還沒儲存就鎖 → 擋');
    await p.saveAtt();
    eq([tri(p, s), await lock(p, s)], [L3([['津貼', 1000]]), L3([['津貼', 1000]])], 'A-4 ' + lab + '儲存後鎖定 → 鎖進 1000');
  }
  { // A 的扣款版
    const s = mk({ input: [row('2026-11', 'E1', D200)] }), p = await open(s);
    p.type('E1', 'ded', 0, '', ''); await p.saveAtt(); p.type('E1', 'ded', 0, '制服', 200); await p.saveAtt();
    eq([tri(p, s), await lock(p, s)], [L3([['扣制服', 200]]), L3([['扣制服', 200]])], 'A-5 ' + lab + '扣款同樣刪空→儲存→填回→儲存 → 三者都是 200');
  }
  { // B
    const s = mk(), p = await open(s), q = await open(s); await p.doCalc();
    q.type('E1', 'add', 0, '津貼', 2000); await q.saveAtt();
    eq(tri(q, s), L3([['津貼', 2000]]), 'B-0 ' + lab + '前提：另一個人先存成當月自己的 2000');
    const b4 = JSON.stringify(s.__DATA.input); p.log.toasts.length = 0;
    p.type('E1', 'ded', 0, '制服', 20); await p.saveAtt();
    eq([JSON.stringify(s.__DATA.input) === b4, p.shown(), /重新整理/.test(p.last()[0]), await lock(p, s)], [true, null, true, '擋'], 'B-1 ' + lab + '原分頁只加扣款再存 → 整包不寫、舊金額不顯示、請人重新整理、鎖不了');
    await p.loadMonth(); p.type('E1', 'ded', 0, '制服', 20); await p.saveAtt();
    eq([tri(p, s), await lock(p, s)], [L3([['津貼', 2000], ['扣制服', 20]]), L3([['津貼', 2000], ['扣制服', 20]])], 'B-2 ' + lab + '重新整理後再加 → 三者都是 2000 與 20');
  }
  { // 第 1 輪第 1 項：上個月在開頁之後被改過
    const s = mk(), p = await open(s); await p.doCalc(); s.nov().custom_add_amt = 2000;
    p.type('E1', 'ded', 0, '制服', 20);
    eq([await p.doCalc(), p.shown(), /重新整理/.test(p.last()[0]), await lock(p, s)], [false, null, true, '擋'], 'R1 ' + lab + '上個月改成 2000、這一頁只改扣款 → 不算、舊金額不顯示、鎖不了');
    const b4 = JSON.stringify(s.__DATA.input); await p.saveAtt();
    eq(JSON.stringify(s.__DATA.input) === b4, true, 'R1 ' + lab + '　存檔也一格不寫');
  }
  { // 第 1 輪第 2 項：本月不沿用
    const s = mk(), p = await open(s); await p.doCalc(); p.off('E1', 'add'); await p.saveAtt();
    eq([tri(p, s), s.rows('2026-12', 'E1').map((r) => [r.custom_own, String(r.hours_manual)]), lines(s.post('payroll_calc', { ym: '2027-01' }).results[0]), await lock(p, s)], [L3([]), [['2026-12|E1|A', '0']], [], L3([])], 'R2 ' + lab + '按「本月不沿用」→ 12 月、1 月都沒有，時數不凍結');
  }
  console.log('  D 同類窮舉');
  { // D1 存檔後（什麼都沒改）：沿用的仍是沿用
    const s = mk(), p = await open(s); await p.doCalc(); p.edit('E2', { extra_ot: 0 }); await p.saveAtt();
    const mine = s.rows('2026-12', 'E1');
    eq([tri(p, s), mine.every((r) => !r.custom_own && !r.custom_add_amt)], [L3([['津貼', 1000]]), true], 'D1 ' + lab + '沒改就儲存 → 還是沿用，沒有記號、沒有存成當月自己的');
    s.nov().custom_add_amt = 1100; await p.loadMonth(); eq([tri(p, s), await lock(p, s)], [L3([['津貼', 1100]]), L3([['津貼', 1100]])], 'D1 ' + lab + '　之後上個月改 1100、重新開頁 → 跟著變，鎖進 1100');
  }
  { // D2 沒存的修改＋重算 → 換月 → 換回來（修改丟掉了，草稿還是用它算的）
    const s = mk(), p = await open(s); p.type('E1', 'add', 0, undefined, 700); await p.doCalc();
    eq([tri(p, s), await lock(p, s)], [L3([['津貼', 700]]), '擋'], 'D2 ' + lab + '改 700 沒存、重算 → 畫面＝計入＝700，但沒存不能鎖');
    p.__ym = '2026-11'; await p.loadMonth(); p.__ym = '2026-12'; await p.loadMonth();
    eq([tri(p, s), await lock(p, s)], [L3([['津貼', 1000]]), L3([['津貼', 1000]])], 'D2 ' + lab + '　換月再換回 → 三者都回到 1000（不會格子 1000、薪資 700）');
  }
  { // D2b 同上，但換的是當月自己的
    const s = mk({ input: [row('2026-12', 'E1', { custom_add_label: '津貼', custom_add_amt: 500 })] }), p = await open(s); await p.doCalc(); p.type('E1', 'add', 0, undefined, 900); await p.doCalc(); await p.loadMonth();
    eq([tri(p, s), await lock(p, s)], [L3([['津貼', 500]]), L3([['津貼', 500]])], 'D2b ' + lab + '當月自己的 500 改 900 沒存、重算、重新開頁 → 三者都是 500');
  }
  { // D3 改了、算了、又改回原值沒重算 → 鎖定擋；重算後一致
    const s = mk(), p = await open(s); p.type('E1', 'add', 0, undefined, 700); await p.doCalc(); p.type('E1', 'add', 0, undefined, 1000);
    p.__fail = { payroll_calc: { ok: false, error: 'busy', message: '忙碌' } };
    eq([await lock(p, s), p.shown()], ['擋', null], 'D3 ' + lab + '改回原值沒重算就鎖 → 擋，舊的 700 不留在畫面');
    p.__fail = null; await p.doCalc(); eq([tri(p, s), await lock(p, s)], [L3([['津貼', 1000]]), L3([['津貼', 1000]])], 'D3 ' + lab + '　重算後 → 三者 1000');
  }
  { // D4 存檔成功、重算失敗 → 重新開頁（記憶體沒了）
    const s = mk(), p = await open(s); await p.doCalc(); p.type('E1', 'add', 0, undefined, 1500);
    p.__fail = { payroll_calc: { ok: false, error: 'busy', message: '忙碌' } }; await p.saveAtt();
    eq([p.grid(), p.shown(), await lock(p, s)], [[['津貼', 1500]], null, '擋'], 'D4 ' + lab + '存好、重算失敗 → 舊的 1000 不顯示、鎖不了');
    const c = vm.runInContext('handlePayrollCalc', s); vm.runInContext("handlePayrollCalc = function () { return { ok: false, error: 'busy' }; };", s);
    const q = await open(s); eq([q.shown(), await lock(q, s), s.post('payroll_get', { ym: '2026-12' }).run.length, s.post('payroll_status', { ym: '2026-12' }).carry_stale], [null, '擋', 0, true], 'D4 ' + lab + '　另開一頁、後端也重算不了 → 一樣不顯示、不回舊金額、鎖不了');
    s.__c = c; vm.runInContext('handlePayrollCalc = __c;', s); const r = await open(s);
    eq([tri(r, s), await lock(r, s)], [L3([['津貼', 1500]]), L3([['津貼', 1500]])], 'D4 ' + lab + '　後端恢復、開頁自動重算 → 三者 1500');
  }
  { // D5 衝突後
    const s = mk(), p = await open(s); await p.doCalc(); p.type('E1', 'add', 0, undefined, 1200); s.nov().custom_add_amt = 2000;
    await p.doCalc(); eq([p.shown(), p.grid(), await lock(p, s)], [null, [['津貼', 1200]], '擋'], 'D5 ' + lab + '衝突 → 舊金額不顯示、打的字留著給人記、鎖不了');
    await p.doCalc(); eq([p.shown(), await lock(p, s)], [null, '擋'], 'D5 ' + lab + '　再按一次重新計算 → 還是擋（不會第二次就過）');
    await p.loadMonth(); eq([tri(p, s), await lock(p, s)], [L3([['津貼', 2000]]), L3([['津貼', 2000]])], 'D5 ' + lab + '　重新整理 → 三者 2000');
  }
  { // D6 另一分頁改過、這一頁什麼都沒動
    const s = mk(), p = await open(s), q = await open(s); await p.doCalc(); q.type('E1', 'add', 0, undefined, 3000); await q.saveAtt();
    eq([await lock(p, s), tri(p, s)], ['擋', L3([['津貼', 3000]])], 'D6 ' + lab + '另一分頁存成 3000、這頁直接鎖 → 先擋，並自動換成 3000');
    eq(await lock(p, s), L3([['津貼', 3000]]), 'D6 ' + lab + '　看過再鎖 → 鎖進 3000');
    const s2 = mk(), a = await open(s2), b = await open(s2); await a.doCalc(); b.off('E1', 'add'); await b.saveAtt();
    eq([await a.doCalc(), tri(a, s2), await lock(a, s2)], [true, L3([]), L3([])], 'D6 ' + lab + '　另一分頁按不沿用、這頁按重新計算 → 自動重讀，三者都沒有');
  }
  { // D7 等存檔回應時又改
    const s = mk(), p = await open(s); await p.doCalc(); p.type('E1', 'add', 0, undefined, 1200);
    const real = p.post; p.post = async (a, b) => { const r = await real(a, b); if (a === 'payroll_input_set') p.type('E1', 'add', 0, undefined, 9999); return r; };
    await p.saveAtt(); p.post = real;
    eq([tri(p, s), /途中/.test(p.last()[0]), await lock(p, s)], [L3([['津貼', 1200]]), true, L3([['津貼', 1200]])], 'D7 ' + lab + '儲存途中又改成 9999 → 照存進去的 1200 重畫、講清楚沒存到');
  }
  { // D8 連續存、改另一邊、再清、再填
    const s = mk({ input: [row('2026-11', 'E1', Object.assign({}, ADD, D200))] }), p = await open(s), seq = [];
    for (const f of [() => p.type('E1', 'ded', 0, undefined, 50), () => p.type('E1', 'add', 1, '計畫', 5), () => p.off('E1', 'ded'), () => p.type('E1', 'add', 0, '', ''), () => p.type('E1', 'ded', 0, '制服', 200), () => p.off('E1', 'add'), () => p.type('E1', 'add', 0, '津貼', 1000)]) { f(); await p.saveAtt(); const t = tri(p, s); seq.push(JSON.stringify(t[0]) === JSON.stringify(t[1]) && JSON.stringify(t[1]) === JSON.stringify(t[2]) ? t[0] : t); }
    eq(seq, [[['津貼', 1000], ['扣制服', 50]], [['津貼', 1000], ['計畫', 5], ['扣制服', 50]], [['津貼', 1000], ['計畫', 5]], [['計畫', 5]], [['計畫', 5], ['扣制服', 200]], [['扣制服', 200]], [['津貼', 1000], ['扣制服', 200]]], 'D8 ' + lab + '同一頁連改七次、每次存 → 每一步三者都一致');
    eq(await lock(p, s), L3([['津貼', 1000], ['扣制服', 200]]), 'D8 ' + lab + '　最後鎖定一致');
  }
  { // D9 整月清除 → 回到沿用；別人剛改過則不清
    const s = mk(), p = await open(s); p.type('E1', 'add', 0, undefined, 700); await p.saveAtt(); p.type('E1', 'add', 0, '只打名字', ''); await p.clearAtt();
    eq([tri(p, s), await lock(p, s)], [L3([['津貼', 1000]]), L3([['津貼', 1000]])], 'D9 ' + lab + '清除本月全部手填（格子裡還有沒填完的）→ 回到沿用 1000，三者一致');
    const s2 = mk(), a = await open(s2), b = await open(s2); b.type('E1', 'add', 0, undefined, 800); await b.saveAtt(); const b4 = JSON.stringify(s2.__DATA.input); await a.clearAtt();
    eq([JSON.stringify(s2.__DATA.input) === b4, a.shown()], [true, null], 'D9 ' + lab + '　別人剛存過 → 不清、舊金額不顯示、請人重新整理');
    const s3 = mk({ input: [row('2026-11', 'E1', ADD), row('2026-12', 'E1', { custom_add_label: '津貼', custom_add_amt: 700 })] }), c = await open(s3); await c.doCalc(); const lm = c.loadMonth; c.loadMonth = async () => false; await c.clearAtt();
    eq([c.shown(), await lock(c, s3)], [null, '擋'], 'D9 ' + lab + '　清好了、但重新讀取失敗 → 清除前的 700 不顯示、鎖不了'); c.loadMonth = lm;
  }
  { // D10 鎖定 → 上個月再改 → 解鎖
    const s = mk(), p = await open(s); await p.doCalc(); await lock(p, s); s.nov().custom_add_amt = 9999; await p.loadMonth();
    eq(tri(p, s), L3([['津貼', 1000]]), 'D10 ' + lab + '鎖定後上個月被改 → 三者都還是鎖進去的 1000');
    s.__DATA.input.push(row('2026-12', 'E1', { custom_add_label: 'x', custom_add_amt: 5 })); await p.loadMonth();
    eq(tri(p, s), L3([['津貼', 1000]]), 'D10 ' + lab + '　鎖定後試算表被人手改 → 畫面照真正發出去的顯示');
    await p.toggleLock(); eq(tri(p, s), L3([['x', 5]]), 'D10 ' + lab + '　解鎖 → 自動重算，三者都是現在的值');
  }
  { // D11 離職日在這個月、已停用的人（格子原本不列）；別人在開頁後才加進主檔的人
    const s = mk(), p = await open(s); await p.doCalc(); s.__DATA.master.push(J(E('E3'))); s.__DATA.input.push(row('2026-11', 'E3', ADD));
    p.type('E1', 'ded', 0, '制服', 20); await p.saveAtt();
    eq([s.rows('2026-12').length, p.shown(), await lock(p, s)], [0, null, '擋'], 'D11 ' + lab + '開頁後多了一個有沿用的人 → 整包不寫、鎖不了（畫面沒看過他）');
  }
}

console.log('\n── C 金額只有一條規則 ──');
const BADAMT = { null: null, 缺金額: undefined, 空白: '', 三個空格: '   ', 全形空格: '　', '900oops': '900oops', oops: 'oops', true: true, 物件: {}, NaN字串: 'NaN', Infinity: 'Infinity', '1.2.3': '1.2.3', '0x10': '0x10' };
{ // C1 審查報告的原樣（舊格式放在 inputs）：不收、一格不寫
  for (const more of [[{ label: '補貼', amt: null }], [{ label: '補貼' }], [{ label: '補貼', amt: '   ' }], [null], 'x', [5]]) {
    const s = env({ input: [row('2026-11', 'E1', ADD)] }), i = s.post('payroll_inputs', { ym: '2026-12', att_fmt: 2 }), b4 = JSON.stringify(s.__DATA);
    const r = s.post('payroll_input_set', { ym: '2026-12', att_fmt: 2, att_ver: i.att_ver, att_save: 1, inputs: { E1: Object.assign(i.inputs.E1 || {}, { custom_add_more: more, _edit: [] }) }, custom_edit: { E1: ['add'] } });
    eq([r.ok, JSON.stringify(s.__DATA) === b4], [false, true], 'C1 custom_add_more=' + JSON.stringify(more) + ' → 不存、一格不寫（修正前：存成 0、沿用消失）');
  }
}
if (!process.env.CC_REF) for (const g of ['add', 'ded']) for (const k of Object.keys(BADAMT)) { // C2 現在的格式：每一種壞值、每一個入口
  const lbl = g === 'add' ? '津貼' : '制服', s = env({ input: [row('2026-11', 'E1', Object.assign({}, ADD, D200))] }), i = s.post('payroll_inputs', { ym: '2026-12', att_fmt: 2 }), b4 = JSON.stringify(s.__DATA);
  const cu = { by: J(i.custom_base.by) }; for (const e of ['E1', 'E2']) if (!cu.by[e]) cu.by[e] = { add: { fp: i.custom_base.none, v: [] }, ded: { fp: i.custom_base.none, v: [] } };
  const want = [['這次沒有儲存', 'custom_bad'], [undefined, 'custom_bad'], [undefined, 'custom_bad']];
  const item = [lbl, BADAMT[k]], put = (v) => { const c = J(cu); c.by.E1[g].v = v; return c; };
  const body = { ym: '2026-12', custom: put(J([[lbl, 1]]).map(() => item)) };
  const a = s.post('payroll_input_set', Object.assign({ inputs: {}, att_save: 1, att_fmt: 2, att_ver: i.att_ver }, body)), c = s.post('payroll_calc', Object.assign({ inputs: {} }, body)), f = s.post('payroll_finalize', Object.assign({ lock: true, inputs: {} }, body));
  eq([[a.error, c.error, f.error], /代號E1/.test(a.message) && a.message.indexOf(g === 'add' ? '自訂加薪第 1 筆' : '自訂扣款第 1 筆') > 0, JSON.stringify(s.__DATA) === b4], [want.map((x) => x[1]), true, true], 'C2 送入' + (g === 'add' ? '加薪' : '扣款') + '金額 ' + k + ' → 存檔、計算、鎖定都拒收、指出哪一格、一格不寫');
}
if (!process.env.CC_REF) { // C3 送入清單本身的形狀
  const s = env({ input: [row('2026-11', 'E1', ADD)] }), i = s.post('payroll_inputs', { ym: '2026-12', att_fmt: 2 }), b4 = JSON.stringify(s.__DATA), base = i.custom_base;
  const send = (v, g) => { const by = J(base.by); by.E2 = { add: { fp: base.none, v: [] }, ded: { fp: base.none, v: [] } }; by.E1[g || 'add'].v = v; return s.post('payroll_input_set', { ym: '2026-12', inputs: {}, att_save: 1, att_fmt: 2, att_ver: i.att_ver, custom: { by } }).error; };
  eq([[null], [5], ['x'], [[]], [['a']], [['a', 1, 2]], [[{}, 1]], 'x', 5, null].map((v) => send(v)), Array(10).fill('custom_bad'), 'C3 清單裡有 null、不是一筆的東西、名稱是物件、整個不是清單 → 都拒收');
  eq([send([['a', 1], ['b', 2]], 'ded'), JSON.stringify(s.__DATA) === b4], ['custom_bad', true], 'C3 扣款送兩筆 → 拒收（試算表只放得下一筆，不可以默默丟掉）');
}
for (const g of ['add', 'ded', 'more']) for (const k of Object.keys(BADAMT)) { // C4 試算表來源（上個月、當月）
  if (g !== 'more' && (k === '物件' || k === '缺金額')) continue;   // 格子裡不會有這種值
  const V = BADAMT[k], lbl = g === 'ded' ? { custom_ded_label: '制服', custom_ded_amt: V } : g === 'add' ? { custom_add_label: '津貼', custom_add_amt: V, custom_add_more: '[{"label":"另一筆","amt":300}]' } : { custom_add_label: '津貼', custom_add_amt: 1000, custom_add_more: JSON.stringify([{ label: '另一筆', amt: V }]) };
  const side = g === 'ded' ? 'ded' : 'add', nm = '「' + (g === 'more' ? '第二筆加薪' : g === 'add' ? '第一筆加薪' : '扣款') + '＝' + k + '」';
  for (const ym of ['2026-11', '2026-12']) {
    const s = env({ input: [row(ym, 'E1', lbl)] }), p = await open(s);
    const m = p.__r, err = ym === '2026-11' ? ((m.inputs.E1 || {})._carry || {}).err : { add: m.inputs.E1.custom_add_more_error, ded: m.inputs.E1.custom_ded_error };
    await p.doCalc();
    eq([!!(err || {})[side], draft(s), await lock(p, s)], [true, [], '擋'], 'C4 試算表' + (ym === '2026-11' ? '上個月' : '當月') + nm + '→ 報錯、那一邊整個不算不沿用、鎖不了');
  }
}
{ // C5 空筆不是壞值；0 要明確填
  const s = env({ input: [row('2026-11', 'E1', { custom_add_label: '', custom_add_amt: '', custom_add_more: '[{"label":"","amt":0},{"label":"","amt":""}]', custom_ded_label: ' ', custom_ded_amt: 0 })] }), p = await open(s);
  await p.doCalc(); eq([p.grid(), draft(s), await lock(p, s)], [[], [], L3([])], 'C5 名稱、金額都空（或 0）→ 空筆，不報錯、不沿用、鎖得了');
  const t = env({ input: [row('2026-11', 'E1', ADD)] }), q = await open(t); await q.doCalc(); const b4 = JSON.stringify(t.__DATA.input);
  q.type('E1', 'add', 0, '津貼', ''); await q.saveAtt();
  eq([JSON.stringify(t.__DATA.input) === b4, q.last()[1], await lock(q, t)], [true, true, '擋'], 'C5 只留名稱、金額清空 → 不能存（要給 0 就明確填 0）');
  q.type('E1', 'add', 0, '津貼', 0); await q.saveAtt();
  eq([t.rows('2026-12', 'E1').map((r) => [r.custom_add_label, r.custom_add_amt, r.custom_own]), draft(t), lines(t.post('payroll_calc', { ym: '2027-01' }).results[0]), await lock(q, t)], [[['津貼', 0, '2026-12|E1|A']], [], [], L3([])], 'C5 明確填 0 → 當月自己的 0，不再沿用');
}
{ // C6 已鎖定的上個月：明細金額空白或壞掉
  for (const V of ['', '   ', null, '900oops']) {
    const s = env({ run: [{ ym: '2026-11', emp_id: 'E1', name: '代號E1', store: ST, status: 'final', gross: 1, deduction: 1, net: 1 }], item: [{ ym: '2026-11', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'custom_add', item_label: '津貼', amount: V, source: 'auto' }, { ym: '2026-11', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'custom_add', item_label: '好的', amount: 300, source: 'auto' }] }), p = await open(s);
    await p.doCalc(); eq([draft(s), await lock(p, s)], [[], '擋'], 'C6 已鎖定明細金額 ' + JSON.stringify(V) + ' → 整邊不沿用（不是只帶另一筆 300）、鎖不了');
  }
}
{ // C7 影子匯出：壞掉的金額送「!」，不送原文、不送被解析成的數字
  const s = env({ input: [row('2026-12', 'E1', { custom_add_label: '津貼', custom_add_amt: '給小明900', custom_ded_label: '制服', custom_ded_amt: '   ' }), row('2026-12', 'E2', Object.assign({}, ADD, { custom_add_more: '[{"label":"b","amt":null}]' }))] });
  const pick = (r) => { s.__r = r; return J(vm.runInContext("payShadowPick_('input', __r, ['custom_add_amt','custom_add_more','custom_ded_amt'], {}, {})", s)); };
  eq([pick(s.rows('2026-12', 'E1')[0]), pick(s.rows('2026-12', 'E2')[0])], [{ custom_add_amt: '!', custom_add_more: '[]', custom_ded_amt: '!' }, { custom_add_amt: 1000, custom_add_more: '!', custom_ded_amt: 0 }], 'C7 影子匯出的壞值 → 「!」');
  eq(pick(row('2026-11', 'E1', { custom_add_label: '津貼', custom_add_amt: '900oops' })).custom_add_amt, '900oops', 'C7 　2026-11 以前照舊原樣（逐字不變）');
}
{ // C8 上個月讀不出來：按「再加一筆」沒填就存，不可以當成確認「這個月沒有」
  const s = env({ input: [row('2026-11', 'E1', { custom_add_label: '津貼', custom_add_amt: 'oops' })] }), p = await open(s);
  if (p.addCustomAdd && p.customNow) p.addCustomAdd('E1'); p.ATT_DIRTY = true; await p.saveAtt(); eq([s.rows('2026-12', 'E1').filter((r) => r.custom_own).length, await lock(p, s)], [0, '擋'], 'C8 讀不出來、只開了空格子就存 → 還是沒處理，鎖不了');
  p.off('E1', 'add'); await p.saveAtt(); eq([s.rows('2026-12', 'E1')[0].custom_own, await lock(p, s)], ['2026-12|E1|A', L3([])], 'C8 按「本月不沿用」→ 記下來、鎖得了');
  const t = env({ input: [row('2026-11', 'E1', { custom_add_label: '津貼', custom_add_amt: 'oops' })] }), q = await open(t); q.type('E1', 'add', 0, '津貼', 900); await q.saveAtt();
  eq([tri(q, t), await lock(q, t)], [L3([['津貼', 900]]), L3([['津貼', 900]])], 'C8 直接填這個月的 → 用填的');
}

console.log('\n── E 舊版頁面、退回舊版後端、停用 ──');
if (!process.env.CC_REF) {
  const s = env({ input: [row('2026-11', 'E1', ADD), row('2026-12', 'E2', { extra_ot: 1 })] }), i = s.post('payroll_inputs', { ym: '2026-12', att_fmt: 2 }), b4 = JSON.stringify(s.__DATA);
  const old = i.inputs, ver = i.att_ver.replace(/^c/, '');
  const T = { '新存法、舊版本號': ['payroll_input_set', { inputs: old, att_fmt: 2, att_ver: ver }], '新存法、現在的版本號': ['payroll_input_set', { inputs: old, att_fmt: 2, att_ver: i.att_ver }], '舊存法': ['payroll_input_set', { inputs: old }], '舊存法、沒有自訂欄': ['payroll_input_set', { inputs: { E2: { extra_ot: 5 } } }], '整月清除': ['payroll_input_set', { inputs: {} }],
    '重算帶出勤值': ['payroll_calc', { inputs: old }], '重算帶出勤值、沒有自訂欄': ['payroll_calc', { inputs: { E2: { extra_ot: 5 } } }], '鎖定': ['payroll_finalize', { lock: true, inputs: {} }], '鎖定帶出勤值': ['payroll_finalize', { lock: true, inputs: old }],
    '上一輪的 custom_edit': ['payroll_input_set', { inputs: old, att_save: 1, custom_edit: { E1: ['add'] } }], '兩種都帶': ['payroll_input_set', { inputs: old, custom: { by: {} } }], 'custom 是空的': ['payroll_input_set', { inputs: {}, att_save: 1, custom: { by: {} } }] };
  for (const k of Object.keys(T)) { const r = s.post(T[k][0], Object.assign({ ym: '2026-12' }, T[k][1])); eq([r.ok, /重新整理/.test(r.message), JSON.stringify(s.__DATA) === b4], [false, true, true], 'E1 舊版頁面「' + k + '」→ 不收、請人重新整理、一格不寫'); }
  const n = s.post('payroll_input_set', { ym: '2026-11', inputs: s.post('payroll_inputs', { ym: '2026-11' }).inputs }); eq(n.ok, true, 'E1 2026-11 的舊存法照收');
}
if (!process.env.CC_REF) { // 開著新頁面、後端整版退回上一版：新頁面存檔不可以把自訂項洗成空白
  const cp = require('child_process'), OLD = cp.execFileSync('git', ['-C', require('path').join(__dirname, '..'), 'show', '8710df3:apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 1 << 27 });
  const rows = [row('2026-12', 'E1', { custom_add_label: '津貼', custom_add_amt: 700 })], s = env({ input: rows }), o = env({ src: OLD, input: rows }), p = await open(s);
  const b4 = JSON.stringify(o.__DATA.input); p.post = async (a, b) => o.post(a, b); p.edit('E2', { extra_ot: 1 }); await p.saveAtt();
  eq([JSON.stringify(o.__DATA.input) === b4, /重新整理/.test(p.log.toasts.map((t) => t[0]).join())], [true, true], 'E2 後端退回舊版、頁面還是新的 → 舊後端的版本檢查擋下，700 還在');
  vm.runInContext("PAY_CARRY_FROM = '9999-12';", s); const b5 = JSON.stringify(s.__DATA.input), q = browser(s); await p.loadMonth(); const z = env({ input: rows }), y = await open(z); vm.runInContext("PAY_CARRY_FROM = '9999-12';", z);
  y.edit('E2', { extra_ot: 1 }); await y.saveAtt(); const c = await y.doCalc();
  eq([JSON.stringify(z.__DATA.input) === b5, c], [true, false], 'E3 開頁後功能被停用 → 存檔、重算都不收，700 還在');
}
console.log('\n── F 格子長什麼樣（payroll.html 真的 customCell、renderAtt 名單） ──');
if (!process.env.CC_REF) {
  const { fnSrc, HTML } = require('./helpers/custom-carry-page');
  const s = env({ input: [row('2026-11', 'E1', ADD), row('2026-12', 'E2', { custom_add_label: '津貼', custom_add_amt: 1000, custom_add_more: '[{"label":"b\\"<i>","amt":0}]', custom_ded_label: '制服', custom_ded_amt: 'oops' })] }), p = await open(s);
  vm.runInContext("function esc(x){return String(x).replace(/[&<>\"]/g,function(m){return {'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[m]})} function jsa(x){return \"'\"+esc(x)+\"'\"}\n" + fnSrc('customCell') + '\n' + fnSrc('carryTagHtml'), p);
  const cell = (id, g) => p.customCell(id, g), vals = (h) => [...h.matchAll(/value="([^"]*)"/g)].map((m) => m[1]), on = (h) => [...h.matchAll(/onchange="([^"]*)"/g)].map((m) => m[1]);
  eq([vals(cell('E2', 'add')), on(cell('E2', 'add'))[2], /沿用上月/.test(cell('E2', 'add')), /沿用上月/.test(cell('E1', 'add'))], [['津貼', '1000', 'b&quot;&lt;i&gt;', '0'], "customSet('E2','add',1,0,this)", false, true], 'F1 兩筆都列、0 元顯示 0（不是空白）、名稱有跳脫、每格接到對的那一筆');
  eq([vals(cell('E1', 'ded')), /再加一筆/.test(cell('E1', 'ded')), vals(cell('E9', 'add'))], [['', ''], false, ['', '']], 'F2 沒有的 → 一組空格子；扣款沒有「再加一筆」');
  eq([/讀取失敗/.test(cell('E2', 'ded')), /<input/.test(cell('E2', 'ded')), /<input/.test(cell('E2', 'add'))], [true, false, true], 'F3 當月讀不出來的那一邊 → 不給填、不顯示 0；另一邊照常');
  p.type('E1', 'add', 1, '', ''); p.type('E1', 'add', 1, 'c', 'abc'); eq([vals(cell('E1', 'add')).slice(2), p.customBody().by.E1.add.v[1]], [['c', 'abc'], ['c', 'abc']], 'F4 打了不是數字的字 → 原樣留著、原樣送給後端擋，不會默默變 0');
  p.customSet('E1', 'add', 1, 1, { value: '', validity: { badInput: true } }); eq(p.customBody().by.E1.add.v[1][1], '?', 'F5 瀏覽器說輸入不合法（value 是空的）→ 送「?」給後端擋，不當成空白');
  const list = (fw, o) => { const m = /MASTER\.filter\((e=>elecInRoster\(e,listYm\)\|\|[^\n]*?)\)\.forEach\(e=>\{\n\s*const A=ATT\[/.exec(HTML); return m[1]; };
  const M = [{ emp_id: 'E1', active: 'true' }, { emp_id: 'E2', active: 'false' }, { emp_id: 'E3', active: 'false' }], f = vm.runInContext('(' + list() + ')', p);
  vm.runInContext(['elecLeaveYmd', 'elecInRoster'].map((n) => fnSrc(n)).join('\n') + "\nvar listYm='2026-12';", p);   // 名單判斷（離職月份含以前也列，見 payroll-left-by-month.test.js）
  p.CUST0 = { none: 'n', by: { E2: {} } }; const a1 = M.filter(f).map((e) => e.emp_id); p.CUST0 = null; const a2 = M.filter(f).map((e) => e.emp_id);
  eq([a1, a2], [['E1', 'E2'], ['E1']], 'F6 已停用但這個月有自訂加扣的人也列出來（才按得到「本月不沿用」）；2026-11 以前照舊只列在職');
}
console.log('\n── G 隨機亂做（固定種子）與「算完不會永遠過期」 ──');
if (!process.env.CC_REF) {
  /* 兩個分頁隨機做事，每一步檢查：①這一頁沒有還沒存的修改、而且有顯示金額時，格子＝薪資計算頁；②鎖得進去＝格子、薪資計算頁、明細三者相同，而且等於重新開頁看到的 */
  let seed = 20261228; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  const S = JSON.stringify, bad = [], cnt = { 步: 0, 比對: 0, 鎖成: 0, 擋: 0 };
  for (let w = 0; w < 210; w++) {
    const fw = FWS[w % FWS.length], s = env({ fw, input: rnd(4) ? [row('2026-11', 'E1', Object.assign({}, ADD, rnd(2) ? D200 : {}))] : [] }), T = [await open(s), await open(s)], path = ['FW=' + S(fw)];
    for (let k = 0; k < 14; k++) {
      const i = rnd(2), p = T[i], g = rnd(2) ? 'add' : 'ded', v = [0, 50, 700, 1000, ''][rnd(5)];
      const OPS = { 打字: () => p.type('E1', g, 0, v === '' ? '' : '津貼', v), 加第二筆: () => p.type('E1', 'add', 1, '計畫', 5), 不沿用: () => p.off('E1', g), 存: () => p.saveAtt(), 算: () => p.doCalc(), 重開: () => p.loadMonth(), 清除: () => p.clearAtt(),
        上月改: () => { const r = s.nov(); if (r) r.custom_add_amt = [0, 1000, 2000][rnd(3)]; }, 算失敗: async () => { p.__fail = { payroll_calc: { ok: false, error: 'busy', message: '忙碌' } }; await p.saveAtt(); p.__fail = null; }, 鎖: async () => {
          const r = await lock(p, s); if (r === '擋') { cnt.擋++; return; } cnt.鎖成++;
          const q = await open(s); if (!(S(r[0]) === S(r[1]) && S(r[1]) === S(r[2]) && S(nz(q.grid())) === S(r[0]))) bad.push([path.join('>'), r, q.grid()]);
          await p.toggleLock(); await T[1 - i].loadMonth(); } };
      const names = Object.keys(OPS), op = names[rnd(names.length)]; path.push(i + op + (op === '打字' ? g + v : op === '不沿用' ? g : '')); await OPS[op](); cnt.步++;
      const sh = p.shown(); if (op !== '上月改' && sh !== null && !p.customDirty() && ['存', '算', '重開', '清除', '算失敗'].indexOf(op) >= 0) { cnt.比對++; const t = tri(p, s); if (!(S(t[0]) === S(t[1]) && S(t[1]) === S(t[2]))) bad.push([path.join('>'), t]); }
    }
  }
  eq(bad.slice(0, 3), [], 'G1 210 輪、每輪兩個分頁隨機 14 步：三者沒有一次不同');
  eq([cnt.比對 > 400, cnt.鎖成 > 30, cnt.擋 > 30], [true, true, true], 'G2 （前提）真的有比到、有鎖成、也有擋：' + S(cnt));
  /* 剛算好的草稿一定不算過期（不然會永遠鎖不了）：離職、到職、停用、兩家店同工號 × 小數、負數、全形、壞值、記號 */
  const M = [{}, { leave_date: '2026-11-30' }, { active: 'false', leave_date: '2026-11-30' }, { active: 'false', leave_date: '2026-12-10' }, { active: 'false' }, { hire_date: '2027-01-02' }, { hire_date: '2026-12-31' }];
  const V = [{ custom_add_label: 'a', custom_add_amt: 1000.4 }, { custom_add_label: 'a', custom_add_amt: 0.3 }, { custom_add_label: 'a', custom_add_amt: -50 }, { custom_ded_label: 'd', custom_ded_amt: 199.5 }, { custom_add_label: '2026-12-01', custom_add_amt: '1,200', custom_add_more: '[{"label":"","amt":"３００"},{"label":"z","amt":0},{"label":"q","amt":0.5}]' }, { custom_add_label: 'a', custom_add_amt: 'oops' }, { custom_add_label: 'a', custom_add_amt: 5, custom_add_more: '{' }];
  const st = []; let n = 0;
  for (const m of M) for (const a of V) for (const b of [null].concat(V)) for (const dup of [0, 1]) {
    const s = env({ master: [E('E1', m), E('E2')].concat(dup ? [E('E1', { store: 'SSLHQ' })] : []), input: [row('2026-11', 'E1', a)].concat(b ? [row('2026-12', 'E1', b)] : []) });
    n++; if (!s.post('payroll_calc', { ym: '2026-12' }).ok || s.call('payRunCarryStale_', s.__DATA.run, '2026-12', ST)) st.push([m, a, b, dup]);
  }
  eq([n, st.slice(0, 3)], [784, []], 'G3 剛算好就不算過期（784 種組合），不會卡到鎖不了');
}
finished = true;
console.log('\n' + pass + ' 通過，' + fail + ' 失敗');
if (fail) process.exitCode = 1;
})().catch((e) => { finished = true; console.error(e); process.exitCode = 1; });
