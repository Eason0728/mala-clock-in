/**
 * 自訂加薪／扣款每月沿用——外部審查第 3 輪（Codex 2026-12-29）的重現與同類窮舉。
 *   V  結果版本：畫面上那份薪資不是後端現在那一份 → 不能鎖定、匯出、列印（兩分頁窮舉＋隨機）
 *   O  後端整版退回舊版、頁面還是新的：存檔、清除、鎖定、匯出都不會讓舊版寫壞資料（每一種 PAY_ATT_FW_FROM）
 *   A  金額只有一條規則、前端不先轉成數字：1e3、0x10、310 個 9、超過 9,999,999 → 壞值
 *   N  名稱只有一條規則：去頭尾空白、全空白＝沒有名稱、有金額沒名稱＝預設名稱
 * 確認修正前會紅：CC_REF=db2ead9 node tests/custom-carry-r5.test.js（只跑每節第 1 組重現）
 * V7 預設跑長度 2 全部＋兩種開頭各接長度 2；CC_LEN=3 跑長度 3 全部
 */
'use strict';
const vm = require('vm'), cp = require('child_process'), path = require('path');
const { ST, J, E, row, ADD, env, lines, draft, browser, fnSrc } = require('./helpers/custom-carry-page');
const OLDRUN = !!process.env.CC_REF;
let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const S = JSON.stringify;
const eq = (got, want, m) => { const g = S(got), w = S(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); } };
const FWS = ['2026-11', '2026-12', '2027-01', '9999-12', '', null, '2026/12'];
const nz = (L) => (L || []).filter((x) => x[1]);
const DEC = (o) => row('2026-12', 'E1', o), NOV = (o) => row('2026-11', 'E1', o);
const OWN = { custom_add_label: '津貼', custom_add_amt: 500 };
const isFinal = (s) => s.__DATA.run.some((r) => r.ym === '2026-12' && r.status === 'final');
const open = async (s) => { const p = browser(s, '2026-12'); await p.loadMonth(); return p; };
/** 按「鎖定本月」：回 { 鎖, 看到（按之前的薪資計算頁）, 格子（按之前）, 進（鎖進去的明細） } */
async function lock(p, s) { const 看到 = p.shown(), 格子 = nz(p.grid()); await p.toggleLock(); return { 鎖: isFinal(s), 看到, 格子, 進: draft(s) }; }
const good = (r) => S(r.看到) === S(r.進) && S(r.格子) === S(r.進);
/** 按匯出：回印出去的那份（這個人的自訂項），或 null＝沒放行 */
async function out(p) {
  let got = null;
  const fn = () => { if (p.customOutStop && p.customOutStop()) return undefined; const w = p.outCheck && p.outCheck(fn); if (w) return w; got = p.shown(); return undefined; };
  await fn(); return got;
}
/** 存著的（這一家店這個月現在生效的）自訂項 */
const saved = (s) => { const b = s.post('payroll_inputs', { ym: '2026-12' }).custom_base.by.E1; return b ? nz(b.add.v).concat(nz(b.ded.v).map((x) => ['扣' + x[0], x[1]])) : []; };
const daily = (s) => s.post('payroll_calc', { ym: '2026-12' });   // 每日草稿重算（payAsOfRun_）叫的就是這一支、只帶月份和門市

(async () => {
console.log('── V 結果版本 ──');
for (const fw of ['2026-11', '2027-01']) for (const who of ['另一分頁開頁', '每日草稿重算', '另一分頁按重新計算']) {
  const lab = '（FW=' + fw + '、' + who + '）';
  const s = env({ fw, input: [DEC(OWN)] }), p = await open(s), q = await open(s); await p.doCalc();
  p.type('E1', 'add', 0, undefined, 900); await p.doCalc(); p.type('E1', 'add', 0, undefined, 500);
  if (who === '每日草稿重算') daily(s); else if (who === '另一分頁開頁') await q.loadMonth(); else await q.doCalc();
  eq([p.shown(), draft(s)], [[['津貼', 900]], [['津貼', 500]]], 'V1 前提' + lab + '甲畫面 900、後端那份已經是 500');
  eq(await out(p), null, 'V1 ' + lab + '甲匯出、列印 → 擋');
  if (p.shown() === null || S(p.shown()) === S(draft(s))) { p.type('E1', 'add', 0, undefined, 900); await p.doCalc(); p.type('E1', 'add', 0, undefined, 500); daily(s); }   // 匯出被擋時畫面已自動換新 → 重做一次舊畫面，單獨驗鎖定
  const r = await lock(p, s);
  eq([r.看到, r.鎖, r.進], [[['津貼', 900]], false, [['津貼', 500]]], 'V1 ' + lab + '甲直接鎖定 → 不鎖（修正前：看到 900、鎖進 500）');
  if (OLDRUN) continue;
  eq([S(p.shown()) !== S([['津貼', 900]]), /重新計算|重新整理/.test(p.log.alerts.concat(p.log.toasts.map((t) => t[0])).join())], [true, true], 'V1 ' + lab + '　舊的 900 不留在畫面、講要怎麼做');
  await p.doCalc(); const r2 = await lock(p, s);
  eq([r2.鎖, good(r2), r2.進], [true, true, [['津貼', 500]]], 'V1 ' + lab + '　重新計算後看到 500 → 鎖得了（不會卡死）');
}
if (!OLDRUN) {
  { // 直接打 API
    const s = env({ input: [DEC(OWN)] }), m = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 }), c = daily(s), st = s.post('payroll_status', { ym: '2026-12' }), m2 = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 });
    eq([/^r1-2-\d+-[0-9a-f]{16}$/.test(c.run_ver), m2.run_ver === c.run_ver, st.run_ver === c.run_ver, daily(s).run_ver === c.run_ver, !m.run || m.run_ver === c.run_ver], [true, true, true, true, true], 'V2 開頁、重算、狀態查詢給同一份草稿同一個版本；重算出一樣的內容 → 版本不變（不會每天早上都要重新整理）');
    const by = { E1: { add: { fp: m2.custom_base.by.E1.add.fp, v: [['津貼', 500]] }, ded: { fp: m2.custom_base.none, v: [] } } };
    const f = (o) => s.post('payroll_finalize', Object.assign({ ym: '2026-12', lock: true, inputs: {}, custom: { by } }, o));
    eq([f({}).error, f({ run_ver: '' }).error, f({ run_ver: m2.run_ver + '0' }).error, f({ run_ver: null }).error, isFinal(s)], ['page_old', 'result_old', 'result_old', 'result_old', false], 'V3 有送自訂項卻沒送版本、送空的、送錯的 → 都不鎖');
    s.__DATA.item.find((x) => x.item_key === 'custom_add').amount = 501; vm.runInContext("payInvalidate('item');", s);
    eq(f({ run_ver: m2.run_ver }).ok, false, 'V3 試算表的明細被人手改過 → 版本就不同，不鎖');
    eq(['2026-10', '2026-11'].map((ym) => { const a = s.post('payroll_calc', { ym }), b = s.post('payroll_month', { ym, att_fmt: 2 }), d = s.post('payroll_status', { ym }); return [a, b, d].some((x) => 'run_ver' in x || 'custom_ver' in x); }), [false, false], 'V4 2026-11 以前的回應沒有這兩個欄位');
  }
  { // 等寫鎖的時候草稿被換掉（鎖外比過了）
    const s = env({ input: [DEC(OWN)] }), p = await open(s); await p.doCalc();
    s.__on = false; s.__hits = 0;
    s.__swap = () => { if (!s.__on) return; s.__hits++; s.__on = false; s.__DATA.item.push({ ym: '2026-12', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'x', item_label: '別人剛加的', qty: '', rate: '', amount: 9, source: 'auto' }); };
    vm.runInContext("var __wl = payWriteLocked_; payWriteLocked_ = function () { __swap(); payInvalidate('item'); return __wl.apply(null, arguments); };", s);
    s.__on = true; const r = await lock(p, s);
    eq([s.__hits, r.鎖], [1, false], 'V5 鎖外比過之後、拿到寫鎖之前明細被換掉 → 寫鎖內再比一次，不鎖');
  }
  { // 試算表轉型：剛算好的（記憶體）跟讀回來的（轉型過）要是同一個版本，否則永遠鎖不了
    const run = [{ ym: '2026-12', emp_id: 'E1', store: ST, name: '代號E1', is_full_time: true, ratio: 1, gross: 100.1 + 0.2, deduction: 0, net: 100.3, ot_info: '{"a":1}', carry_names: '2026-12|SSLGF|E1|{}' }];
    const item = (l, a) => [{ ym: '2026-12', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'bonus_x', item_label: l, qty: '', rate: null, amount: a, source: 'auto' }];
    const s = env({}), v = (r, i) => s.call('payRunVer_', '2026-12', ST, r, i), back = [Object.assign({}, run[0], { is_full_time: 'TRUE', deduction: '', as_of: '', support_auto_h: '', status: 'final', run_at: 'x' })];
    /* = + 開頭：寫入前一定過 payCellSafe_ 轉成全形，讀回來的是全形字、不會是公式錯誤（2026-12-29 起名稱逐字比「寫進試算表後的字」）。 */
    const cast = [['12/1', new Date(2026, 11, 1)], ['2026年12月1日', new Date(2026, 11, 1)], ['001', 1], ['TRUE', true], ['=cmd', '＝cmd'], ["'獎金", '獎金'], ['+獎金', '＋獎金'], [' 獎金 ', '獎金'], ['業績獎金', '業績獎金']];
    eq(cast.filter(([a, b]) => v(run, item(a, 5)) !== v(back, item(b, '5'))).map((x) => x[0]), [], 'V6 名稱被轉成日期、數字、布林、全形，欄位空白或變字串 → 版本相同');
    eq([['=cmd', '#NAME?'], ['+獎金', '#ERROR!']].filter(([a, b]) => v(run, item(a, 5)) === v(back, item(b, '5'))).map((x) => x[0]), [], 'V6 名稱格真的變成公式錯誤 → 版本不同');
    eq([v(run, item('業績獎金', 5)) === v(run, item('年節獎金', 5)), v(run, item('業績獎金', 5)) === v(run, item('業績獎金', 6)), v(run, []) === v(run, item('業績獎金', 5)), v([], [])], [false, false, false, ''], 'V6 名稱、金額、筆數真的不同 → 版本不同；沒有草稿＝空的');
  }
  { // 窮舉：兩分頁 ×｛打 900、打回 500、存、重算、開頁｝＋每日重算；每一種順序之後兩個分頁各試匯出、鎖定
    const envs = [env({ fw: '2026-11', input: [] }), env({ fw: '2027-01', input: [] })], bad = [], cnt = { 順序: 0, 鎖成: 0, 擋: 0, 印成: 0, 印擋: 0, 卡死: 0 };
    const OPS = { 打900: (p) => p.type('E1', 'add', 0, '津貼', 900), 打500: (p) => p.type('E1', 'add', 0, '津貼', 500), 存: (p) => p.saveAtt(), 算: (p) => p.doCalc(), 開: (p) => p.loadMonth() };
    const all = []; ['甲', '乙'].forEach((w) => Object.keys(OPS).forEach((o) => all.push(w + o))); all.push('每日');
    const TB = ['input', 'run', 'item', 'audit', 'cost_snapshot'];
    const reset = (e) => { TB.forEach((k) => { e.__DATA[k].length = 0; }); e.__DATA.input.push(DEC(OWN)); vm.runInContext(S(TB) + '.forEach(function (k) { payInvalidate(k); });', e); };
    const replay = async (e, seq) => { reset(e); const T = { 甲: await open(e), 乙: await open(e) }; for (const o of seq) { if (o === '每日') daily(e); else await OPS[o.slice(1)](T[o[0]]); } return T; };
    const N = Number(process.env.CC_LEN) || 2, seqs = [];
    const grow = (q) => { if (q.length === N) { seqs.push(q); return; } all.forEach((o) => grow(q.concat(o))); }; grow([]);
    all.forEach((a) => all.forEach((b) => { seqs.push(['甲打900', '甲算', a, b]); seqs.push(['甲打900', '甲存', a, b]); }));
    for (let i = 0; i < seqs.length; i++) {
      const e = envs[i % 2], q = seqs[i]; cnt.順序++;
      for (const w of ['甲', '乙']) {
        const p = (await replay(e, q))[w], x = await out(p);
        if (x === null) cnt.印擋++; else { cnt.印成++; if (S(x) !== S(draft(e)) || S(x) !== S(saved(e)) || S(x) !== S(nz(p.grid()))) bad.push(['印', w, q.join(), x, draft(e), saved(e), p.grid()]); }
        const p2 = (await replay(e, q))[w], r = await lock(p2, e);
        if (r.鎖) { cnt.鎖成++; if (!good(r) || S(saved(e)) !== S(r.進)) bad.push(['鎖', w, q.join(), r]); continue; }
        cnt.擋++; await p2.loadMonth(); const r4 = await lock(p2, e);
        if (!r4.鎖 || !good(r4)) { cnt.卡死++; bad.push(['卡死', w, q.join(), r4, p2.log.toasts.slice(-2)]); }
      }
    }
    eq(bad.slice(0, 3), [], 'V7 窮舉 ' + cnt.順序 + ' 種順序 × 兩個分頁：鎖進去的＝看到的＝格子＝存著的；印出去的也是；被擋的重新整理後一定鎖得了');
    eq([cnt.鎖成, cnt.擋, cnt.印成, cnt.印擋].map((x) => x >= 50).concat(cnt.卡死), [true, true, true, true, 0], 'V7 （前提）' + S(cnt));
  }
  { // 隨機：再加上第二筆、扣款、名稱、不沿用、清除、上個月改、算失敗、鎖定、解鎖
    let seed = 20261229; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    const bad = [], cnt = { 步: 0, 鎖成: 0, 擋: 0, 印成: 0, 印擋: 0, 解鎖: 0 };
    for (let w = 0; w < 210; w++) {
      const fw = FWS[w % FWS.length], s = env({ fw, input: [[], [NOV(ADD)], [DEC(OWN)], [NOV(ADD), DEC({ custom_ded_label: '制服', custom_ded_amt: 20 })]][rnd(4)] }), T = [await open(s), await open(s)], hist = ['FW=' + S(fw)];
      for (let k = 0; k < 16; k++) {
        const i = rnd(2), p = T[i], g = rnd(2) ? 'add' : 'ded', v = [0, 50, 700, 1000, ''][rnd(5)], nm = ['津貼', ' 津貼 ', '   ', '別名'][rnd(4)];
        const OPS = {
          打字: () => p.type('E1', g, 0, v === '' ? '' : nm, v), 加第二筆: () => p.type('E1', 'add', 1, '計畫', 5), 不沿用: () => p.off('E1', g),
          存: () => p.saveAtt(), 算: () => p.doCalc(), 算2: () => p.doCalc(), 重開: () => p.loadMonth(), 清除: () => p.clearAtt(), 每日: () => { daily(s); },
          上月改: () => { const r = s.nov(); if (r) { r.custom_add_amt = [0, 1000, 2000][rnd(3)]; vm.runInContext("payInvalidate('input');", s); } },
          算失敗: async () => { p.__fail = { payroll_calc: { ok: false, error: 'busy', message: '忙碌' } }; await p.saveAtt(); p.__fail = null; },
          印: async () => { const x = await out(p); if (x === null) { cnt.印擋++; return; } cnt.印成++; if (S(nz(x)) !== S(draft(s)) || (!isFinal(s) && S(draft(s)) !== S(saved(s)))) bad.push(['印', hist.join(), x, draft(s), saved(s)]); },
          鎖: async () => {
            if (p.STATUS === 'final') return;
            const was = isFinal(s), r = await lock(p, s);
            if (!r.鎖 || was) { cnt.擋++; return; }
            cnt.鎖成++; if (!good(r)) bad.push(['鎖', hist.join(), r]);
            const q = await open(s); if (S(nz(q.grid())) !== S(r.進) || S(q.shown()) !== S(r.進)) bad.push(['鎖後重開', hist.join(), r, q.grid(), q.shown()]);
          },
          解鎖: async () => { if (p.STATUS === 'final') { await p.toggleLock(); cnt.解鎖++; } }
        };
        const names = Object.keys(OPS), op = names[rnd(names.length)]; hist.push(i + op + (op === '打字' ? g + nm + v : op === '不沿用' ? g : '')); await OPS[op](); cnt.步++;
      }
    }
    eq(bad.slice(0, 3), [], 'V8 隨機 210 輪、兩個分頁各種交錯（含鎖定、解鎖、每日重算、沒存就算、名稱前後空白）：鎖進去、印出去的都是看到的、而且是存著的');
    eq([cnt.鎖成, cnt.擋, cnt.印成, cnt.印擋, cnt.解鎖].map((x) => x >= 10), [true, true, true, true, true], 'V8 （前提）' + S(cnt));
  }
}

console.log('\n── O 後端整版退回舊版、頁面還是新的 ──');
const gitShow = (ref) => cp.execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', ref + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 1 << 27 });
for (const ref of ['8710df3', '6f09e8b', '3b7125f']) {   // 功能分支開始前、2026-12-29 的主線、併 PAY-1 後的主線
  const OLD = gitShow(ref);
  for (const fw of FWS) {
    const lab = '（退回 ' + ref + '、FW=' + S(fw) + '）', rows = [DEC(Object.assign({ hours: 100, hours_manual: '1' }, OWN))];
    const swap = (p, o) => { p.post = async (a, b) => { p.log.posts.push([a, J(b)]); return o.post(a, b); }; };
    const ACT = { 只改工時就存: async (p) => { p.edit('E1', { hours: 120, _manual: true }); await p.saveAtt(); }, 改自訂項就存: async (p) => { p.type('E1', 'add', 0, undefined, 800); await p.saveAtt(); }, 清除本月全部手填: (p) => p.clearAtt() };
    for (const k of Object.keys(ACT)) {
      const s = env({ fw, input: rows }), o = env({ src: OLD, fw, input: rows }), p = await open(s), b4 = S(o.__DATA.input);
      swap(p, o); await ACT[k](p);
      eq([S(o.__DATA.input) === b4, p.shown(), /重新整理/.test(p.log.toasts.filter((t) => t[1]).map((t) => t[0]).join())], [true, null, true], 'O1 ' + lab + k + ' → 舊後端一格不寫、舊金額不留、請人重新整理');
    }
    if (OLDRUN) continue;
    const s = env({ fw, input: rows }), o = env({ src: OLD, fw, input: rows }), p = await open(s); await p.doCalc(); o.post('payroll_calc', { ym: '2026-12' });
    const snap = () => S([o.__DATA.input, o.__DATA.run, o.__DATA.item]), b4 = snap(); swap(p, o);
    p.log.posts.length = 0; const x = await out(p);
    eq([x, p.log.posts.map((y) => y[0]), /換過版本/.test(p.last()[0])], [null, ['payroll_status'], true], 'O2 ' + lab + '匯出、列印 → 先問狀態、發現後端不是這一版就擋');
    const r = await open(s); swap(r, o); r.log.posts.length = 0; await r.toggleLock();
    eq([isFinal(o), r.log.posts.map((y) => y[0]), snap() === b4], [false, ['payroll_status'], true], 'O2 ' + lab + '鎖定 → 不送鎖定，舊後端什麼都沒動');
    const t = await open(s); swap(t, o); const c = await t.doCalc();
    eq([c, t.shown(), /換過版本/.test(t.last()[0]), S(o.__DATA.input) === S(JSON.parse(b4)[0])], [false, null, true, true], 'O2 ' + lab + '重新計算 → 舊後端算的不套用、工時列沒動');
  }
}
if (!OLDRUN) {
  const s = env({ fw: '2027-01', input: [DEC(OWN)] }), p = await open(s), q = await open(s);
  q.edit('E2', { extra_ot: 3 }); await q.saveAtt(); const b4 = S(s.__DATA.input); p.edit('E2', { extra_ot: 9 }); await p.saveAtt();
  eq([S(s.__DATA.input) === b4, p.shown()], [true, null], 'O3 舊存法的月份：別人先存過工時，這頁再存 → 也擋（版本一律送、一律比；以前舊存法會直接蓋掉）');
  for (const e of [{ ok: false, error: 'network' }, { ok: false, error: 'FORBIDDEN' }, { ok: false, error: 'status_read_failed' }]) {
    const t = await open(env({ input: [DEC(OWN)] })); await t.doCalc(); t.__fail = { payroll_status: e };
    eq([await out(t), t.shown(), /沒辦法確認/.test(t.last()[0])], [null, [['津貼', 500]], true], 'O4 狀態查不到（' + e.error + '）→ 不匯出、講清楚，畫面不動');
  }
}

console.log('\n── A 金額只有一條規則 ──');
const N310 = '9'.repeat(310);
const BIG = { '1e3': '1e3', '1E3': '1E3', '1e+3': '1e+3', '0x10': '0x10', '0b1': '0b1', '310 個 9': N310, '1e400': '1e400', Infinity: 'Infinity', 10000000: '10000000', '-10000000': '-10000000', '9999999.5': '9999999.5', '1_000': '1_000', '900oops': '900oops', '1,00': '1,00', '１ｅ３': '１ｅ３' };
for (const fw of ['2026-11', '2027-01']) for (const g of ['add', 'ded']) for (const k of Object.keys(BIG)) {
  if (OLDRUN && !/^(1e3|310)/.test(k)) continue;
  const s = env({ fw, input: [] }), p = await open(s), b4 = S(s.__DATA.input); p.type('E1', g, 0, '津貼', BIG[k]); await p.saveAtt();
  eq([S(s.__DATA.input) === b4, p.last()[1], /自訂(加薪|扣款)第 1 筆/.test(p.last()[0])], [true, true, true], 'A1 （FW=' + fw + '）格子' + (g === 'add' ? '加薪' : '扣款') + '打 ' + k + ' → 存不進去、指出哪一格');
}
if (!OLDRUN) {
  {
    const s = env({ input: [] }), p = await open(s), vals = [], pool = ['', ' ', '0', '-0', '5', ' 5 ', '1,000', '１，０００', '-1,000.5', '+7', '.5', '5.', '0.4', '-0.5', '1.5', '2.5', '-2.5', '9999999', '-9999999', '9,999,999', '9999999.4', '10000000', N310, '1e3', '0x1F', '0o7', 'NaN', '-Infinity', 'abc', '１２', '１e３', '12 3', '--5', '１００．５', '\t8', '　8　', 0, -0, 3.5, -3.5, 9999999, 9999999.1, 1e21, NaN, Infinity, -Infinity, null, undefined, true, false, [], [5], {}];
    for (const a of pool) for (const l of ['', '   ', '　', ' 津貼 ', '津貼', '0']) for (const g of ['add', 'ded']) vals.push([l, a, g]);
    const diff = vals.filter(([l, a, g]) => S(p.customOne(l, a, g)) !== S(s.call('payCustomOne_', l, a, false, g))).map(([l, a, g]) => [l, String(a), typeof a, g, p.customOne(l, a, g), s.call('payCustomOne_', l, a, false, g)]);
    eq([vals.length, diff.slice(0, 5)], [vals.length, []], 'A2 畫面的規則（customOne）跟後端（payCustomOne_）逐值相同：' + vals.length + ' 組');
  }
  for (const g of ['add', 'more', 'ded']) for (const [k, V] of [['310 個 9', N310], ['10000000', 10000000], ['1e3', '1e3'], ['1e21', 1e21]]) for (const ym of ['2026-11', '2026-12']) {   // 來源（上個月、當月）、明細、影子匯出
    const o = g === 'ded' ? { custom_ded_label: '制服', custom_ded_amt: V } : g === 'add' ? { custom_add_label: '津貼', custom_add_amt: V } : { custom_add_label: '津貼', custom_add_amt: 1, custom_add_more: S([{ label: '二', amt: V }]) };
    const s = env({ input: [row(ym, 'E1', o)] }), p = await open(s); await p.doCalc(); const r = await lock(p, s); s.__r = row('2026-12', 'E1', o);
    const sh = J(vm.runInContext("payShadowPick_('input', __r, ['custom_add_amt','custom_add_more','custom_ded_amt'], {}, {})", s));
    eq([draft(s), r.鎖, S(sh).includes('"!"')], [[], false, true], 'A3 試算表' + ym + ' ' + g + '＝' + k + ' → 不算、不沿用、鎖不了；影子匯出送「!」');
  }
  for (const V of [N310, 10000000, '1e3']) {
    const s = env({ run: [{ ym: '2026-11', emp_id: 'E1', name: '代號E1', store: ST, status: 'final', gross: 1, deduction: 1, net: 1 }], item: [{ ym: '2026-11', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'custom_add', item_label: '津貼', amount: V, source: 'auto' }] }), p = await open(s); await p.doCalc();
    eq([draft(s), (await lock(p, s)).鎖], [[], false], 'A4 已鎖定的上個月明細＝' + String(V).slice(0, 9) + ' → 不沿用、鎖不了');
  }
  {
    const s = env({ input: [] }), i = s.post('payroll_inputs', { ym: '2026-12' }), by = { E1: { add: { fp: i.custom_base.none, v: [['津貼', '10000000']] }, ded: { fp: i.custom_base.none, v: [] } } };
    const r = s.post('payroll_calc', { ym: '2026-12', inputs: {}, custom: { by } }); eq([r.ok, /太大/.test(r.message)], [false, true], 'A5 直接打 API 送太大的數字重算 → 拒收，說金額太大');
    const p = await open(s); p.type('E1', 'add', 0, '津貼', '9,999,999'); await p.saveAtt(); eq([draft(s), p.grid()], [[['津貼', 9999999]], [['津貼', 9999999]]], 'A5 剛好 9,999,999（有千分位）→ 可以存');
  }
}

console.log('\n── N 名稱只有一條規則 ──');
for (const [g, def, k] of [['add', '自訂加薪', ''], ['ded', '自訂扣款', '扣']]) for (const fw of ['2026-11', '2027-01']) {
  const lab = '（FW=' + fw + '）' + def, own = g === 'add' ? { custom_add_label: def, custom_add_amt: 500 } : { custom_ded_label: def, custom_ded_amt: 500 };
  const s = env({ fw, input: [DEC(own)] }), p = await open(s); await p.doCalc(); p.type('E1', g, 0, '   ', undefined); await p.doCalc(); await p.loadMonth();
  eq([p.grid(), p.shown(), draft(s)], [[[k + def, 500]], [[k + def, 500]], [[k + def, 500]]], 'N1 ' + lab + '改成三個空格沒存就重算、重新載入 → 格子、薪資單、明細都是預設名稱（修正前薪資單是三個空格）');
  const r = await lock(p, s); eq([r.鎖, good(r)], [true, true], 'N1 ' + lab + '　鎖定一致');
}
if (!OLDRUN) {
  const bad = []; let n = 0;
  for (const g of ['add', 'more', 'ded']) for (const l of ['津貼', ' 津貼', '津貼 ', '　津貼　', '\t津貼\n', '', ' ', '　　', '自訂加薪', ' 自訂加薪 ', '0', 0, 12]) for (const how of ['存', '試算表當月', '試算表上月', '沒存就算再重開']) {
    const cell = (x) => (g === 'ded' ? { custom_ded_label: x, custom_ded_amt: 500 } : g === 'add' ? { custom_add_label: x, custom_add_amt: 500 } : { custom_add_label: '一', custom_add_amt: 1, custom_add_more: S([{ label: x, amt: 500 }]) });
    const def = g === 'ded' ? '自訂扣款' : '自訂加薪', t = String(l).trim() || def, want = g === 'ded' ? [['扣' + t, 500]] : g === 'add' ? [[t, 500]] : [['一', 1], [t, 500]];
    const raw = how === '試算表當月' ? [DEC(cell(l))] : how === '試算表上月' ? [NOV(cell(l))] : how === '沒存就算再重開' ? [DEC(cell(t))] : [];
    const s = env({ fw: n % 2 ? '2026-11' : '2027-01', input: raw }), p = await open(s), G = g === 'ded' ? 'ded' : 'add', I = g === 'more' ? 1 : 0; n++;
    if (how === '存') { if (I) p.type('E1', 'add', 0, '一', 1); p.type('E1', G, I, l, 500); await p.saveAtt(); }
    if (how === '沒存就算再重開') { p.type('E1', G, I, l); await p.doCalc(); await p.loadMonth(); }
    if (how.indexOf('試算表') === 0) { vm.runInContext('paySchedMissingAll_ = function () { return []; };', s); await p.doCalc(); p.edit('E2', { extra_ot: 1 }); await p.saveAtt(); }
    const stale = s.post('payroll_status', { ym: '2026-12' }).carry_stale, r = await lock(p, s), nx = lines(s.post('payroll_calc', { ym: '2027-01' }).results.find((x) => x.emp_id === 'E1'));
    if (!(r.鎖 && good(r) && S(r.進) === S(want) && !stale && S(nx) === S(want))) bad.push([g, l, how, r, want, stale, nx]);
  }
  eq([n, bad.slice(0, 3)], [156, []], 'N2 名稱 × 哪一格 × 怎麼進來（存、試算表當月、上月、沒存就算再重開）' + n + ' 種：格子＝薪資單＝鎖定＝標準名稱，沿用到 1 月也一樣');
  for (const l of [false, true, null, [], {}]) {   // 名稱根本不是文字或數字（只可能是人手改壞的）：不猜，整格當壞值
    const b = env({ input: [DEC({ custom_add_label: '一', custom_add_amt: 1, custom_add_more: S([{ label: l, amt: 500 }]) })] }), t = await open(b); await t.doCalc(); const r = await lock(t, b);
    eq([r.鎖, S(r.看到) === S(r.進), S(r.格子) === S(r.進)], [l === null, true, true], 'N2 第二筆的名稱是 ' + S(l) + ' → 三邊一致' + (r.鎖 ? '' : '、鎖不了'));
  }
  const s = env({ input: [DEC(OWN)] }), p = await open(s); await p.doCalc(); p.type('E1', 'add', 0, ' 津貼 ');
  eq([p.customDirty(), p.grid()], [false, [['津貼', 500]]], 'N3 只是前後多打空格 → 不算改過、格子立刻去掉');
  p.type('E1', 'add', 0, '  '); eq([p.customDirty(), p.customBody().by.E1.add.v], [true, [['', 500]]], 'N3 名稱清空、金額還在 → 算改過（會變成預設名稱）');
  const f = env({ input: [NOV({ custom_add_label: '  ', custom_add_amt: 500 })] }), a = f.post('payroll_calc', { ym: '2026-11' });
  const old = env({ src: gitShow('8710df3'), input: [NOV({ custom_add_label: '  ', custom_add_amt: 500 })] }).post('payroll_calc', { ym: '2026-11' });
  eq(S(a) === S(old), true, 'N4 2026-11 照舊（回應逐字不變）');
}
finished = true;
console.log('\n' + pass + ' 通過，' + fail + ' 失敗');
if (fail) process.exitCode = 1;
})().catch((e) => { finished = true; console.error(e); process.exitCode = 1; });
