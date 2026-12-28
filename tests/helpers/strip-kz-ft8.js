/* 「認定曠職不查滿 8 小時」（2026-12-28）在 Requests.gs 加的部分，換回改動前的原文（＝mala-clock-in daf41fb）。
 * 給 tests/kz-skip-ft8.test.js 拿「改動前」逐字比對用。每一段都要剛好一次，不然丟錯（不會默默拿錯版本比）。 */
'use strict';
const die = (a) => { throw new Error('改動前的版本做不出來：' + a.slice(0, 60)); };
const cut = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0 || s.indexOf(a, i + 1) >= 0) die(a); return s.slice(0, i) + s.slice(j); };
const swap = (s, a, b) => { if (s.split(a).length !== 2) die(a); return s.replace(a, () => b); };
module.exports = function stripKzFt8(src) {
  let s = cut(src, '/** 這筆是不是「認定曠職」的樣子', 'function reqBindCheck_(');
  s = cut(s, '  // 認定曠職（2026-12-28 主管同意）', '  var ft8 = reqFt8_(date, ');
  return swap(s, 'reqKzDay_(opt, approvedHours, periods) ? Object.assign({}, opt, { sched_hol_free: true }) : opt, ok);', 'opt, ok);');
};
