/* 超時通知「核定」括號補講出差／時段外時數（2026-12-30，payDayLoadOver_／payRestOverLine_）從 Payroll.gs 拿掉之後的原始碼
 * （＝改動前 d0e35b5，逐位元組）。給「跟某個舊基準逐字相同」那幾支測試用（strip-attach-owner 開頭先套這個，每條鏈的根）；
 * 本功能的行為由 tests/overload-notify-trip.test.js 守。已經是舊寫法就原樣回傳；只剩一部分就丟錯。 */
'use strict';
/* 整段新增的說明程式（spanH、noteOf）：逐字固定在這裡，改一個字凍結測試就會要求重看。不可改成測試時從 Payroll.gs 擷取。 */
const NOTE_BLOCK = String.raw`  /* 核定時數比時段合計多的部分要在通知裡講出來（2026-12-30；只加說明文字，時數、門檻、誰列入都不看這段）：
     出差欄的時數加在核定時數裡、核定列的 periods 沒有它。時段格式看不懂（回 null）＝無法確認合計，那個人整筆不標。 */
  const spanMin = function (periods) {   // 回整數分鐘
    let min = 0;
    const ok = periods.split(',').every(function (seg) {
      if (!seg.trim()) return true;
      const m = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(seg);
      if (!m) return false;
      const d = (Number(m[3]) * 60 + Number(m[4])) - (Number(m[1]) * 60 + Number(m[2]));
      min += d > 0 ? d : d + 1440;   // 跨夜同核定時的算法
      return true;
    });
    return ok ? min : null;
  };
  const noteOf = function (p) {
    /* 通知顯示的是跨店合併後的核定與時段，所以看整個人的淨差額（多的少的互抵）；合計對得上就什麼都不標。
       一律用分鐘比，最後才換成小時（逐筆換小時再捨入，加起來會差出 0.01）。
       核定時數是每筆四捨五入到兩位小數：換回整分鐘後再捨入一次等於原值的，就用整分鐘；對不回去的（手填等）照原值算 */
    const gapBy = {};
    let net = 0, hSum = 0, span = 0;
    const known = p.parts.every(function (x) {
      const w = spanMin(x.periods);
      if (w === null) return false;
      const m = Math.round(x.h * 60);
      const g = (r2(m / 60) === x.h ? m : x.h * 60) - w;
      net += g; hSum += x.h; span += w;
      if (g > 0) gapBy[x.si] = (gapBy[x.si] || 0) + g;
      return true;
    });
    if (!known || net < 0.5 || Math.round(hSum * 60) <= span) return '';   // 不到半分鐘、或核定合計沒有比時段合計多＝不標
    /* 出差只算登記那家、最多講到那家的差額，合起來也不超過淨差額 */
    let tripH = 0, tripMin = 0;
    Object.keys(gapBy).forEach(function (si) {
      const t = p.trip[si] || 0;
      tripH += Math.min(r2(gapBy[si] / 60), t);
      tripMin += Math.min(gapBy[si], t * 60);
    });
    const all = r2(net / 60), trip = r2(Math.min(tripH, all));
    const rest = net - tripMin < 0.5 ? 0 : r2(all - trip);   // 出差以分鐘算已蓋滿，就不再冒出 0.01
    if (trip > 0) return '，含出差 ' + trip + (rest > 0 ? '、時段外 ' + rest : '');
    return rest > 0 ? '（含時段外 ' + rest + '）' : '';
  };
`;
const SWAPS = [   // [新寫法, 舊寫法]
  ["parts: [], leave_h: 0, trip: {} }; order.push(nm); }", "parts: [], leave_h: 0 }; order.push(nm); }"],
  ["  stores.forEach(function (s, si) {\n    (s.leave || []).forEach(function (l) {", "  stores.forEach(function (s) {\n    (s.leave || []).forEach(function (l) {"],
  ["      if (t === '出差' && h > 0 && isFinite(h)) {   // 只給通知的說明文字用，不加進任何時數\n        const q = by[nmOf(l['姓名'])];\n        if (q) q.trip[si] = (q.trip[si] || 0) + h;\n      }\n", ''],
  ["    const row = { store: main.store, store_name: main.store_name, emp_id: main.emp_id, name: p.name, hours: tot,\n                  approved_h: r2(ap), leave_h: r2(p.leave_h),\n                  periods: p.parts.length > 1 ? p.parts.map(function (x) { return x.store_name + ' ' + x.periods; }).join('；') : main.periods };\n    const note = noteOf(p);\n    if (note) row.approved_note = note;   // 沒有差額就不帶這欄（回傳與通知字跟以前一樣）\n    out.push(row);\n",
    "    out.push({ store: main.store, store_name: main.store_name, emp_id: main.emp_id, name: p.name, hours: tot,\n               approved_h: r2(ap), leave_h: r2(p.leave_h),\n               periods: p.parts.length > 1 ? p.parts.map(function (x) { return x.store_name + ' ' + x.periods; }).join('；') : main.periods });\n"],
  ["x.approved_h + (x.approved_note || '') + '＋請假 '", "x.approved_h + '＋請假 '"],
  ["function payDayLoadOver_(date, stores) {\n  const by = Object.create(null), order = [];   // 用姓名當鍵：不繼承原型，姓名叫 constructor、__proto__ 之類也不會出錯\n",
    "function payDayLoadOver_(date, stores) {\n  const by = {}, order = [];\n"],
  [NOTE_BLOCK, '']
];
const cnt = (s, x) => s.split(x).length - 1;
module.exports = function stripOverloadTrip(src) {
  let s = String(src);
  const n = SWAPS.map((w) => cnt(s, w[0]));
  if (n.every((x) => x === 0)) return s;   // 都沒有＝本來就是舊寫法
  if (!n.every((x) => x === 1)) throw new Error('strip-overload-trip：各段出現次數 ' + n.join('/') + '（要各剛好 1 次，或都 0 次）');
  SWAPS.forEach((w) => { s = s.replace(w[0], () => w[1]); });
  return s;
};
