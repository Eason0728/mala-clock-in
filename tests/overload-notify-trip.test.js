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

console.log('\n══ 隨機對照：時數、誰列入、順序跟改版前完全相同 ══');
{
  let seed = 20261230;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const PER = ['', '09:00-17:00', '12:00-13:30,16:00-23:30', '16:00-02:00', '早班'];
  let diff = 0, noted = 0, rows = 0;
  for (let i = 0; i < 3000; i++) {
    const stores = ['A', 'B'].map((c) => st(c, c + '店',
      ['王一', '李二', '陳三'].filter(() => rnd(3) > 0).map((nm, k) => ap(c + k, nm, [0, 8, 9, 9.5, 10, 11][rnd(6)], PER[rnd(PER.length)])),
      ['王一', '李二', '陳三'].filter(() => rnd(2) > 0).map((nm) => lv(nm, ['出差', '特休假', '事假'][rnd(3)], ['', 0, 0.5, 1, 2, 8][rnd(6)]))));
    const a = list(O, stores), b = list(N, stores);
    rows += a.length;
    b.forEach((x) => { if (x.approved_note) noted++; delete x.approved_note; });
    if (JSON.stringify(a) !== JSON.stringify(b)) diff++;
  }
  chk('3000 組：拿掉說明欄後逐字相同', diff, 0);
  chk('3000 組：有列到人、也有帶說明的（對照不是空的）', [rows > 1000, noted > 100], [true, true]);
}

console.log('\n' + (fail ? '❌' : '✅') + ' 超時通知補講出差時數：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
