/* 超時通知（當日出勤滿 10 小時）「核定」括號要跟時段對得上（2026-12-30）
 * 起因：「10 小時（核定 10＋請假 0；12:00-13:30,16:00-23:30）」時段只有 9 小時，另外 1 小時是出差（核定列只存時段）。
 * 只改說明文字：沒有差額時輸出（回傳與通知字）要跟改版前（固定基準 d0e35b5）一字不差；時數、誰列入、順序一律相同。名字、工號一律假的。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BASE = 'd0e35b5';
const NEW = rd('apps-script/Payroll.gs'), CODE = rd('apps-script/Code.gs');
const OLD = cp.execFileSync('git', ['-C', ROOT, 'show', BASE + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 });

let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};

const extract = (src, name) => {
  const i = src.indexOf('\nfunction ' + name + '(');
  if (i < 0) throw new Error('找不到 ' + name);
  return src.slice(i, src.indexOf('\n}', i + 1) + 2);
};
const oneLine = (src, name) => { const m = new RegExp('\\nfunction ' + name + '\\(.*\\}[^\\n]*').exec(src); return m ? m[0] : extract(src, name); };
function load(pay) {
  const sb = { PAY_DAY_MAX_H: 10, payNum: (v) => Number(v) || 0 };
  vm.createContext(sb);
  vm.runInContext(['buildLatestApprovedMap', 'normCellDate', 'normCellTs'].map((f) => extract(CODE, f)).join('\n') +
    oneLine(pay, 'payIsMirrorRow_') + ['payDayLoadOver_', 'payRestOverLine_', 'payRestOverText_'].map((f) => extract(pay, f)).join('\n'), sb);
  return sb;
}
const N = load(NEW), O = load(OLD);
const D = '2026-11-20';
const ap = (emp, name, h, periods, extra) => Object.assign({ date: D, emp_id: emp, name, approved_hours: h, periods: periods || '', entered_at: D + 'T22:00:00+08:00' }, extra || {});
const lv = (name, type, h, extra) => Object.assign({ '日期': D, '姓名': name, '假別': type, '時數': h }, extra || {});
const st = (store, store_name, approved, leave) => ({ store, store_name, approved, leave: leave || [] });
const J = (x) => JSON.parse(JSON.stringify(x));
const list = (S, stores) => J(S.payDayLoadOver_(D, stores));
const lines = (S, stores) => Array.from(S.payDayLoadOver_(D, stores)).map((x) => S.payRestOverLine_(x));

console.log('══ a) 沒有差額：跟改版前一字不差 ══');
{
  const cases = [
    ['一般兩段', [st('A', '甲店', [ap('A1', '王一', 10, '12:00-14:00,16:00-24:00'.replace('24:00', '00:00'))])]],
    ['加請假', [st('A', '甲店', [ap('A1', '王一', 8, '09:00-17:00')], [lv('王一', '特休假', 2)])]],
    ['跨夜', [st('A', '甲店', [ap('A1', '王一', 10.5, '16:00-02:30')])]],
    ['不整除的分鐘', [st('A', '甲店', [ap('A1', '王一', 10.33, '08:00-12:10,13:00-19:10')])]],
    ['跨店', [st('A', '甲店', [ap('A1', '王一', 6, '09:00-15:00')]), st('B', '乙店', [ap('B7', '王一', 4, '17:00-21:00')])]],
    ['登記了出差但核定沒比時段多', [st('A', '甲店', [ap('A1', '王一', 10, '09:00-19:00')], [lv('王一', '出差', 2)])]],
    ['核定比時段少', [st('A', '甲店', [ap('A1', '王一', 10, '08:00-19:00')])]],
    ['時段格式看不懂', [st('A', '甲店', [ap('A1', '王一', 10, '早班')], [lv('王一', '出差', 1)])]]
  ];
  cases.forEach(([n, s]) => {
    chk('a ' + n + '：回傳相同、通知行相同', [JSON.stringify(list(N, s)) === JSON.stringify(list(O, s)), lines(N, s)], [true, lines(O, s)]);
    chk('a ' + n + '：有列到人（不是空比空）', lines(N, s).length, 1);
  });
}

console.log('\n══ b) 有出差 1 小時 ══');
{
  const s = [st('A', '甲店', [ap('A1', '王一', 10, '12:00-13:30,16:00-23:30')], [lv('王一', '出差', 1)])];
  chk('b 改版前', lines(O, s), ['王一 10 小時（核定 10＋請假 0；12:00-13:30,16:00-23:30）']);
  chk('b 改版後', lines(N, s), ['王一 10 小時（核定 10，含出差 1＋請假 0；12:00-13:30,16:00-23:30）']);
  const t = [st('A', '甲店', [ap('A1', '王一', 9, '12:00-13:30,16:00-22:30')], [lv('王一', '出差', 1), lv('王一', '事假', 1)])];
  chk('b 出差＋請假', lines(N, t), ['王一 10 小時（核定 9，含出差 1＋請假 1；12:00-13:30,16:00-22:30）']);
}

console.log('\n══ c) 整天出差、時段空白 ══');
{
  const s = [st('A', '甲店', [ap('A1', '王一', 10, '')], [lv('王一', '出差', 10)])];
  chk('c', lines(N, s), ['王一 10 小時（核定 10，含出差 10＋請假 0）']);
}

console.log('\n══ d) 跨店，時段以「；」連接 ══');
{
  const s = [st('A', '甲店', [ap('A1', '王一', 7, '09:00-15:00')], [lv('王一', '出差', 1)]), st('B', '乙店', [ap('B7', '王一', 4, '17:00-21:00')])];
  chk('d', lines(N, s), ['王一 11 小時（核定 11，含出差 1＋請假 0；甲店 09:00-15:00；乙店 17:00-21:00）']);
  const t = [st('A', '甲店', [ap('A1', '王一', 2, '')], [lv('王一', '出差', 2)]), st('B', '乙店', [ap('B7', '王一', 8, '12:00-20:00')])];
  chk('d 一家整天出差、一家上班', lines(N, t), ['王一 10 小時（核定 10，含出差 2＋請假 0；甲店 ；乙店 12:00-20:00）']);
}

console.log('\n══ 差額不是（或不全是）出差 ══');
{
  const s = [st('A', '甲店', [ap('A1', '王一', 10, '09:00-18:00')])];
  chk('e 拿不到出差時數', lines(N, s), ['王一 10 小時（核定 10（含時段外 1）＋請假 0；09:00-18:00）']);
  const t = [st('A', '甲店', [ap('A1', '王一', 10.5, '09:00-18:00')], [lv('王一', '出差', 1)])];
  chk('f 出差只解釋一部分', lines(N, t), ['王一 10.5 小時（核定 10.5，含出差 1、時段外 0.5＋請假 0；09:00-18:00）']);
  const u = [st('A', '甲店', [ap('A1', '王一', 10, '09:00-18:00')], [lv('王一', '出差', 3)])];
  chk('g 出差登記比差額多：只講到差額', lines(N, u), ['王一 10 小時（核定 10，含出差 1＋請假 0；09:00-18:00）']);
  const m = [st('HQ', '總部', [ap('HQ-01', '王一', 10, '09:00-18:00')], [lv('王一', '出差', 1, { mirror_src: 'CF' })])];
  chk('h 鏡像列的出差不拿來用', lines(N, m), ['王一 10 小時（核定 10（含時段外 1）＋請假 0；09:00-18:00）']);
}

console.log('\n══ i) 跨店正負差額互抵（用整個人的淨差額，Codex B1）══');
{
  const two = (hA, perA, hB, perB, leave) => [st('A', '甲店', [ap('A1', '王一', hA, perA)], leave), st('B', '乙店', [ap('B7', '王一', hB, perB)])];
  const z = two(6, '09:00-14:00', 4, '14:00-19:00');
  chk('i +1／-1：回傳與通知字跟改版前一字不差', [JSON.stringify(list(N, z)) === JSON.stringify(list(O, z)), lines(N, z)], [true, ['王一 10 小時（核定 10＋請假 0；甲店 09:00-14:00；乙店 14:00-19:00）']]);
  const zt = two(6, '09:00-14:00', 4, '14:00-19:00', [lv('王一', '出差', 1)]);
  chk('i +1／-1 又有出差：淨差額 0，不帶說明', [list(N, zt)[0].approved_note === undefined, lines(N, zt)], [true, lines(O, zt)]);
  chk('i +1／-2：淨差額小於 0，不帶說明', list(N, two(6, '09:00-14:00', 4, '14:00-20:00'))[0].approved_note === undefined, true);
  chk('i +2／-1：只講淨差額 1', list(N, two(7, '09:00-14:00', 4, '14:00-19:00'))[0].approved_note, '（含時段外 1）');
  chk('i +2／-1、出差 2：出差最多講到淨差額', list(N, two(7, '09:00-14:00', 4, '14:00-19:00', [lv('王一', '出差', 2)]))[0].approved_note, '，含出差 1');
  chk('i 真的時段外（+1／0）照樣標', lines(N, two(6, '09:00-14:00', 5, '14:00-19:00')), ['王一 11 小時（核定 11（含時段外 1）＋請假 0；甲店 09:00-14:00；乙店 14:00-19:00）']);
  const other = [st('A', '甲店', [ap('A1', '王一', 5, '09:00-14:00')], [lv('王一', '出差', 1)]), st('B', '乙店', [ap('B7', '王一', 6, '14:00-19:00')])];
  chk('i 出差登記在沒有差額那家：照舊不算出差', list(N, other)[0].approved_note, '（含時段外 1）');
  const bad = two(7, '09:00-14:00', 4, '早班', [lv('王一', '出差', 1)]);
  chk('i 有一家時段看不懂：整個人都不標', [list(N, bad)[0].approved_note === undefined, lines(N, bad)], [true, lines(O, bad)]);
}

console.log('\n══ j) 姓名撞到 Object 原型屬性名（Codex B2）══');
{
  const tryRun = (f) => { try { return f(); } catch (e) { return 'ERR ' + e.name; } };
  ['constructor', 'toString', '__proto__', 'hasOwnProperty'].forEach((nm) => {
    const s = [st('A', '甲店', [ap('A1', '王一', 10, '09:00-19:00')], [lv(nm, '出差', 1), lv(nm, '事假', 1)])];
    chk('j 沒有核定的「' + nm + '」出差列：不丟錯、照常列王一', tryRun(() => lines(load(NEW), s)), ['王一 10 小時（核定 10＋請假 0；09:00-19:00）']);
    const t = [st('A', '甲店', [ap('A1', nm, 10, '09:00-18:00')], [lv(nm, '出差', 1)])];
    chk('j 「' + nm + '」本人有核定又出差：說明正確', tryRun(() => lines(load(NEW), t)), [nm + ' 10 小時（核定 10，含出差 1＋請假 0；09:00-18:00）']);
  });
}

console.log('\n══ k) 分鐘級時段：整個人用分鐘算，不可逐筆換小時再捨入（Codex B3）══');
{
  const hm = (n) => String(Math.floor(n / 60) % 24).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  const seg = (min) => '08:00-' + hm(480 + min);
  const three = (hours, mins, leave) => hours.map((h, i) => st('S' + i, ['甲店', '乙店', '丙店'][i], [ap('E' + i, '王一', h, seg(mins[i]))], leave && leave[i]));
  const same = (s) => [JSON.stringify(list(N, s)) === JSON.stringify(list(O, s)), lines(N, s)[0] === lines(O, s)[0], lines(N, s).length];
  chk('k 外審案例 3／3／4、182／182／236 分＝600 分：回傳與通知字跟改版前一字不差',
    same([st('A', '甲店', [ap('A1', '王一', 3, '08:00-11:02')]), st('B', '乙店', [ap('B1', '王一', 3, '12:00-15:02')]), st('C', '丙店', [ap('C1', '王一', 4, '16:00-19:56')])]), [true, true, 1]);
  chk('k 逐筆會進位的 178／178／244：合計 600 分，不帶說明', same(three([3, 3, 4], [178, 178, 244])), [true, true, 1]);
  chk('k 進位方向、真的多 1 小時：剛好講 1（不是 0.99）', list(N, three([3, 3, 5], [178, 178, 244]))[0].approved_note, '（含時段外 1）');
  chk('k 捨去方向、真的多 1 小時：剛好講 1（不是 1.01）', list(N, three([3, 3, 5], [182, 182, 236]))[0].approved_note, '（含時段外 1）');
  chk('k 每筆核定＝自己時段四捨五入（3.17＋3.17＋3.67＝10.01）：不帶說明', same(three([3.17, 3.17, 3.67], [190, 190, 220])), [true, true, 1]);
  chk('k 手填兩位小數、合計剛好等於時段（3.01＋3.01＋3.98＝10）：不帶說明', same(three([3.01, 3.01, 3.98], [200, 200, 200])), [true, true, 1]);
  const tr = (h) => [[lv('王一', '出差', h)], [lv('王一', '出差', h)]];
  chk('k 兩店各出差 0.33（核定 8.33×2）：講登記的 0.66、沒有時段外', list(N, three([8.33, 8.33], [480, 480], tr(0.33)))[0].approved_note, '，含出差 0.66');
  chk('k 出差登記 1.01（不是整分鐘）：不冒出時段外 0.01', list(N, three([9.01, 3], [480, 180], [[lv('王一', '出差', 1.01)]]))[0].approved_note, '，含出差 1.01');
  chk('k 同店三列出差 0.17（各約 10 分）＝核定多 0.51', list(N, three([10.51], [600], [[lv('王一', '出差', 0.17), lv('王一', '出差', 0.17), lv('王一', '出差', 0.17)]]))[0].approved_note, '，含出差 0.51');
  chk('k 含出差、核定合計本來就大於時段合計（4.03＋6，時段 182＋360 分）：照樣講含出差 1', list(N, three([4.03, 6], [182, 360], [[lv('王一', '出差', 1)]]))[0].approved_note, '，含出差 1');
  /* 手填、換回整分鐘對不上的核定（3.01、3.98、4.01…）：照原值算，講的就是「核定合計－時段合計」 */
  chk('k 手填 3.01＋3.01＋4.01＝10.03、時段 10 小時：講 0.03（不是逐筆捨入的 0.05）', list(N, three([3.01, 3.01, 4.01], [180, 180, 240]))[0].approved_note, '（含時段外 0.03）');
  chk('k 手填 3.98＋3.01＋3.01＝10、時段 602 分（核定較少）：不帶說明', same(three([3.98, 3.01, 3.01], [240, 181, 181])), [true, true, 1]);
  chk('k 手填 3.34＋3.34＋3.32＝10、時段 600 分：不帶說明', same(three([3.34, 3.34, 3.32], [200, 200, 200])), [true, true, 1]);
  chk('k 手填單筆 10.01、時段 600 分：講 0.01', list(N, three([10.01], [600]))[0].approved_note, '（含時段外 0.01）');

  let seed = 1230003;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  let ran = 0, noteWhenEven = 0, wrongExtra = 0, notedDerived = 0;
  while (ran < 3000) {
    const n = 2 + rnd(2), K = 10 + rnd(4), mins = [];
    for (let i = 0; i < n - 1; i++) mins.push(101 + rnd(200));
    mins.push(K * 60 - mins.reduce((a, b) => a + b, 0));
    if (mins.some((m) => m <= 0 || m >= 1440 || m % 60 === 0)) continue;
    ran++;
    /* 核定合計＝K 小時＝時段合計分鐘（以 15 分鐘為單位隨意分給各店） */
    const hours = [];
    let left = K * 4;
    for (let i = 0; i < n - 1; i++) { const q = rnd(Math.floor(left / 2) + 1); hours.push(q / 4); left -= q; }
    hours.push(left / 4);
    const even = three(hours, mins);
    if ('approved_note' in list(N, even)[0]) noteWhenEven++;
    const extra = [0.25, 0.5, 1, 1.5][rnd(4)], more = hours.slice();
    more[rnd(n)] += extra;
    if (list(N, three(more, mins))[0].approved_note !== '（含時段外 ' + extra + '）') wrongExtra++;
    /* 每筆核定＝自己時段四捨五入到兩位（系統核定的寫法）：沒有多的 */
    const derived = list(N, three(mins.map((m) => Math.round(m / 60 * 100) / 100), mins))[0];
    if (derived && 'approved_note' in derived) notedDerived++;
  }
  chk('k 3000 組分鐘級：核定合計＝時段合計分鐘時一律不帶說明', noteWhenEven, 0);
  chk('k 3000 組分鐘級：多核 X 小時就剛好講 X', wrongExtra, 0);
  chk('k 3000 組分鐘級：每筆照時段核定（逐筆兩位小數）不帶說明', notedDerived, 0);
}

console.log('\n══ 隨機對照：時數、誰列入、順序跟改版前完全相同 ══');
{
  let seed = 20261230;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const PER = ['', '08:00-11:02', '09:00-17:10', '12:00-13:37,16:00-23:20', '16:00-02:09', '早班'];
  const MINS = { '': 0, '08:00-11:02': 182, '09:00-17:10': 490, '12:00-13:37,16:00-23:20': 537, '16:00-02:09': 609 };
  let diff = 0, noted = 0, rows = 0, wrong = 0;
  for (let i = 0; i < 3000; i++) {
    const stores = ['A', 'B'].map((c) => st(c, c + '店',
      ['王一', '李二', '陳三'].filter(() => rnd(3) > 0).map((nm, k) => ap(c + k, nm, [0, 8, 9, 9.5, 10, 11][rnd(6)], PER[rnd(PER.length)])),
      ['王一', '李二', '陳三'].filter(() => rnd(2) > 0).map((nm) => lv(nm, ['出差', '特休假', '事假'][rnd(3)], ['', 0, 0.5, 1, 2, 8][rnd(6)]))));
    const a = list(O, stores), b = list(N, stores);
    rows += a.length;
    b.forEach((x) => {
      /* 說明裡的數字合計＝整個人的淨差額（≤0 或有一筆時段看不懂＝不帶說明） */
      const mine = [].concat.apply([], stores.map((q) => q.approved.filter((r) => r.name === x.name)));
      const net = mine.some((r) => r.periods === '早班') ? 0 : mine.reduce((n, r) => n + Math.round(r.approved_hours * 60) - MINS[r.periods], 0) / 60;
      const said = (String(x.approved_note || '').match(/[0-9.]+/g) || []).reduce((n, v) => n + Number(v), 0);
      if (Math.abs(said - Math.max(net, 0)) > 0.011) wrong++;   // 兩位小數的捨入最多差 0.01
      if (net <= 0 && 'approved_note' in x) wrong++;
      if (x.approved_note) noted++;
      delete x.approved_note;
    });
    if (JSON.stringify(a) !== JSON.stringify(b)) diff++;
  }
  chk('3000 組：拿掉說明欄後逐字相同', diff, 0);
  chk('3000 組：說明的時數＝淨差額（沒有淨差額就沒有說明欄）', wrong, 0);
  chk('3000 組：有列到人、也有帶說明的（對照不是空的）', [rows > 1000, noted > 100], [true, true]);
}

console.log('\n══ 凍結比對用的遮罩（tests/helpers/strip-overload-trip.js）只放行核准過的寫法 ══');
{
  const strip = require('./helpers/strip-overload-trip');
  const got = strip(NEW);
  chk('遮掉後兩支函式＝改動前', ['payDayLoadOver_', 'payRestOverLine_'].map((f) => extract(got, f) === extract(OLD, f)), [true, true]);
  [['跨夜算法改一個數字', 'd + 1440', 'd + 1439'], ['說明段裡偷改請假時數', 'const noteOf = function (p) {\n', 'const noteOf = function (p) {\n    p.leave_h += 1;\n']].forEach(([n, from, to]) => {
    let threw = false;
    try { strip(NEW.replace(from, () => to)); } catch (e) { threw = true; }
    chk('遮罩拒絕：' + n, [NEW.indexOf(from) >= 0, threw], [true, true]);
  });
}

console.log('\n' + (fail ? '❌' : '✅') + ' 超時通知補講出差時數：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
