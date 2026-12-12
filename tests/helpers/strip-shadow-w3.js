/* 薪資影子匯出 w3（2026-12-07）從 Payroll.gs 拿掉之後的原始碼（＝改動前 main 的寫法）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-batch-read 開頭先套這個，所以經過 strip-batch-read／strip-run-fp／strip-sched-free… 的鏈都會一起拿掉）；
 * 本功能的行為由 tests/payroll-shadow-export-w3.test.js 守（含「w1／w2 與改版前逐位元組相同」）。
 * 已經是舊寫法就原樣回傳；只改掉一部分（對不上）就丟錯，不會靜靜放過。 */
'use strict';
const HEAD_BEGIN = '/* w3（2026-12-07；主管 11/26「Ａ」＋12/07「甲，都帶」）';
const HEAD_END = 'const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_, w3: PAY_SHADOW_W3_ };';
const HEAD_OLD = 'const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_ };';
const DISPATCH = "  if (ver === 'w3') return payShadowExportW3_(ym, curYm);   // w3 另走一支（w1／w2 下面的程式一個字沒動）\n";
const RANGE = "  /* w3 才用的兩種（2026-12-07）：ym1＝ym 前後各一個月；hist＝ym−12～ym−1。月份要嚴格 YYYY-MM（01–12）。 */\n" +
  "  if (mode === 'ym1' || mode === 'hist') {\n" +
  "    if (!/^\\d{4}-(0[1-9]|1[0-2])$/.test(m)) return false;\n" +
  "    const d = (Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7))) - (Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)));\n" +
  "    return mode === 'ym1' ? (d >= -1 && d <= 1) : (d >= -PAY_SHADOW_HIST_BACK_ && d <= -1);\n" +
  '  }\n';
const FN_BEGIN = '/* ═══ w3 匯出（2026-12-07）';
const FN_END = '/* 讀取上限（Codex 217 r1 擋項三，2026-11-23）：';
module.exports = function stripShadowW3(src) {
  let s = require('./strip-asof-rotate')(String(src));   // 2026-12-09 每日重算排程修正（晚於 w3）一起拿掉：經過這支的舊基準比對都不受影響
  const cnt = (x) => s.split(x).length - 1;
  const n = [cnt(HEAD_BEGIN), cnt(HEAD_END), cnt(DISPATCH), cnt(RANGE), cnt(FN_BEGIN)];
  if (n.every((x) => x === 0)) return s;
  if (!n.every((x) => x === 1)) throw new Error('strip-shadow-w3：各段出現次數 ' + n.join('/') + '（要各剛好 1 次，或都 0 次）');
  const a = s.indexOf(HEAD_BEGIN), b = s.indexOf(HEAD_END, a);
  s = s.slice(0, a) + HEAD_OLD + s.slice(b + HEAD_END.length);
  s = s.replace(DISPATCH, '').replace(RANGE, '');
  const c = s.indexOf(FN_BEGIN), d = s.indexOf(FN_END, c);
  if (c < 0 || d < 0) throw new Error('strip-shadow-w3：函式段落找不到結尾');
  s = s.slice(0, c) + s.slice(d);
  return s;
};
