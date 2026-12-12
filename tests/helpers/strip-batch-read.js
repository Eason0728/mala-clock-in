/* 「一次讀回多張」（PAY_BATCH_READ 三段開關，2026-12-06）從 Payroll.gs 拿掉之後的原始碼（＝改動前 main 37f27c5 的寫法，sha1 e97a0b39dd1d）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-run-fp 開頭先套這個，所以經過 strip-run-fp／strip-sched-free 的鏈都會一起拿掉）；
 * 本功能的行為由 tests/pay-batch-read.test.js 守（含「拿掉後跟 37f27c5 逐位元組相同」）。
 * 已經是舊寫法就原樣回傳；只改掉一部分（對不上）就丟錯，不會靜靜放過。 */
'use strict';
const BEGIN = '/* ═══════════════════ 一次讀回多張（2026-12-06，指令碼屬性 PAY_BATCH_READ）BEGIN ═══════════════════';
const END = '/* ═══════════════════ 一次讀回多張 END ═══════════════════ */\n';
const G = "(typeof PAY_BR_ !== 'undefined' && PAY_BR_)";
const PAIRS = [
  ['  try { shR = paySheet(kind); tmR = payTmT0_(); got = ' + G + " ? payBrGot_(shR, 'p|' + kind) : readSheetAsObjects(shR); }",
   '  try { shR = paySheet(kind); tmR = payTmT0_(); got = readSheetAsObjects(shR); }'],
  ["function payInvalidate(kind) { delete PAY_READ_CACHE[kind]; delete PAY_RAW_CACHE[kind]; if (typeof PAY_BR_ !== 'undefined' && PAY_BR_) payBrKill_('p|' + kind); }",
   'function payInvalidate(kind) { delete PAY_READ_CACHE[kind]; delete PAY_RAW_CACHE[kind]; }'],
  ["  if (typeof PAY_BR_ !== 'undefined' && PAY_BR_) payBrKill_('');   // 一次讀回多張（PAY_BATCH_READ）：進過寫鎖之後這次請求一律照舊一張一張讀\n", ''],
  ["    if (typeof PAY_BR_ !== 'undefined' && PAY_BR_) payBrKill_('');   // 一次讀回多張：建了分頁之後照舊一張一張讀\n", ''],
  ['    if (sh) rows = (' + G + " ? payBrGot_(sh, 'c|' + key) : readSheetAsObjects(sh)).rows.map(stripRowIndex);\n",
   '    if (sh) rows = readSheetAsObjects(sh).rows.map(stripRowIndex);\n'],
  ["      if (typeof PAY_BR_ !== 'undefined' && PAY_BR_) payBrKill_('');   // 一次讀回多張：要寫打卡表了，之後照舊一張一張讀\n", ''],
  ['payBrWrap_(PAYROLL_HANDLERS);   // 一次讀回多張（PAY_BATCH_READ，2026-12-06）：只包 payroll_month／calc／finalize／input_set（＋payroll_status 帶 batch_read 時附比對紀錄）；關＝直接呼叫原 handler\n', ''],
];
module.exports = function stripBatchRead(src) {
  let s = require('./strip-shadow-w3')(require('./strip-remit-salary')(String(src)));   // 較晚的兩包一起拿掉：匯款清單薪資分頁（2026-12-09）、薪資影子匯出 w3（2026-12-07）；經過這支的舊基準比對都不受影響
  const cnt = (x) => s.split(x).length - 1;
  const n = [cnt(BEGIN), cnt(END)].concat(PAIRS.map((p) => cnt(p[0])));
  if (n.every((x) => x === 0)) return s;
  if (!n.every((x) => x === 1)) throw new Error('strip-batch-read：段落與各處掛勾出現次數 ' + n.join('/') + '（要各剛好 1 次，或都 0 次）');
  const a = s.indexOf(BEGIN), b = s.indexOf(END, a);
  if (a < 0 || b < 0) throw new Error('strip-batch-read：段落順序不對');
  s = s.slice(0, a) + s.slice(b + END.length);
  PAIRS.forEach((p) => { s = s.replace(p[0], p[1]); });
  return s;
};
