/* 超時通知「核定」括號補講出差／時段外時數（2026-12-30，payDayLoadOver_／payRestOverLine_）從 Payroll.gs 拿掉之後的原始碼
 * （＝改動前 d0e35b5，逐位元組）。給「跟某個舊基準逐字相同」那幾支測試用（strip-attach-owner 開頭先套這個，每條鏈的根）；
 * 本功能的行為由 tests/overload-notify-trip.test.js 守。已經是舊寫法就原樣回傳；只剩一部分就丟錯。 */
'use strict';
const SWAPS = [   // [新寫法, 舊寫法]
  ["parts: [], leave_h: 0, trip: {} }; order.push(nm); }", "parts: [], leave_h: 0 }; order.push(nm); }"],
  ["  stores.forEach(function (s, si) {\n    (s.leave || []).forEach(function (l) {", "  stores.forEach(function (s) {\n    (s.leave || []).forEach(function (l) {"],
  ["      if (t === '出差' && h > 0 && isFinite(h)) {   // 只給通知的說明文字用，不加進任何時數\n        const q = by[nmOf(l['姓名'])];\n        if (q) q.trip[si] = (q.trip[si] || 0) + h;\n      }\n", ''],
  ["    const row = { store: main.store, store_name: main.store_name, emp_id: main.emp_id, name: p.name, hours: tot,\n                  approved_h: r2(ap), leave_h: r2(p.leave_h),\n                  periods: p.parts.length > 1 ? p.parts.map(function (x) { return x.store_name + ' ' + x.periods; }).join('；') : main.periods };\n    const note = noteOf(p);\n    if (note) row.approved_note = note;   // 沒有差額就不帶這欄（回傳與通知字跟以前一樣）\n    out.push(row);\n",
    "    out.push({ store: main.store, store_name: main.store_name, emp_id: main.emp_id, name: p.name, hours: tot,\n               approved_h: r2(ap), leave_h: r2(p.leave_h),\n               periods: p.parts.length > 1 ? p.parts.map(function (x) { return x.store_name + ' ' + x.periods; }).join('；') : main.periods });\n"],
  ["x.approved_h + (x.approved_note || '') + '＋請假 '", "x.approved_h + '＋請假 '"]
];
const HEAD = '  /* 核定時數比時段合計多的部分要在通知裡講出來（2026-12-30；';   // 這段說明到 const out 之前整段是新增的
const TAIL = '  const out = [];\n';
const cnt = (s, x) => s.split(x).length - 1;
module.exports = function stripOverloadTrip(src) {
  let s = String(src);
  const n = SWAPS.map((w) => cnt(s, w[0])).concat(cnt(s, HEAD));
  if (n.every((x) => x === 0)) return s;   // 都沒有＝本來就是舊寫法
  if (!n.every((x) => x === 1)) throw new Error('strip-overload-trip：各段出現次數 ' + n.join('/') + '（要各剛好 1 次，或都 0 次）');
  SWAPS.forEach((w) => { s = s.replace(w[0], () => w[1]); });
  const a = s.indexOf(HEAD), b = s.indexOf(TAIL, a);
  if (b < 0) throw new Error('strip-overload-trip：找不到說明段的結尾');
  return s.slice(0, a) + s.slice(b);
};
