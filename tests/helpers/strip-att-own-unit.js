/* 「出勤紀錄表只列這個單位的同仁」與「打卡紀錄只列這個單位的同仁」（payAttOwnUnit_＋出勤紀錄表、打卡紀錄兩支 handler 各兩處，2026-12-04／05）從 Payroll.gs 拿掉之後的原始碼（＝改動前的寫法）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-web-payslip 開頭先套這個，所以任何套用順序都行）；本功能的行為由 tests/att-own-unit.test.js、tests/punch-own-unit.test.js 守。
 * 已經是舊寫法就原樣回傳；只改掉一半就丟錯，不會靜靜放過。 */
'use strict';
const FN = ['/* 出勤紀錄表只列這個單位的同仁', "    return by ? by[home] === true : seeAll;\n  };\n}\n"];
const CALL = ['  let isOwn;\n  try { isOwn = payAttOwnUnit_(', '請稍後再試；一直這樣請找系統管理者。\' };\n  }\n'];
const USE = ['  if (isOwn) built.employees = ', 'return isOwn(e.emp_id); });\n'];
const PCALL = ['  let ownP;', "請稍後再試；一直這樣請找系統管理者。' };\n  }\n"];
const PUSE = ['  const mineP = function (list) {', '照舊看整張打卡表\n'];
const ALL = [FN, CALL, USE, PCALL, PUSE];
module.exports = function stripAttOwnUnit(src) {
  let s = require('./strip-xsup-forget-card')(String(src));   // 支援門市忘刷卡算忘刷（2026-12-05）也先換回，所以任何套用順序都行
  const n = ALL.filter((x) => s.includes(x[0])).length;
  if (!n) return s;
  if (n !== ALL.length) throw new Error('strip-att-own-unit：只找到 ' + n + '/' + ALL.length + ' 處');
  ALL.forEach((x) => {
    const a = s.indexOf(x[0]), b = s.indexOf(x[1], a);
    if (b < 0) throw new Error('strip-att-own-unit：段落找不到結尾「' + x[0].slice(0, 20) + '」');
    s = s.slice(0, a) + s.slice(b + x[1].length);
  });
  s = s.replace('rows: mineP(rows), summary: mineP(summary),', 'rows: rows, summary: summary,').replace('roster: mineP(roster).filter(', 'roster: roster.filter(');
  if (/payAttOwnUnit_|isOwn|ownP|mineP/.test(s)) throw new Error('strip-att-own-unit：還有沒拿乾淨的地方');
  return s;
};
