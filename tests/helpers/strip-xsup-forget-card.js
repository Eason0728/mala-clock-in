/* 「支援門市的『…忘刷卡』也算忘刷」（payXsupForgetCards_＋PAY_XSUP_FORGET_CARD_FROM＋paySupportAutoCore_ 一行，2026-12-05）從 Payroll.gs 拿掉之後的原始碼
 * （＝改動前 2d53eb9 的寫法：函式、常數拿掉，core 那行換回原本就地判斷的三行）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-att-own-unit 開頭先套這個，strip-web-payslip／strip-att-note／strip-hq-mirror-req／strip-dir-dup-warn 都會經過它，所以任何套用順序都行）；
 * 本功能的行為由 tests/xsup-forget-card.test.js 守。已經是舊寫法就原樣回傳；只改掉一部分（對不上）就丟錯，不會靜靜放過。 */
'use strict';
const FN_BEGIN = '/** 支援門市（別家店）一天的核定狀態算幾張忘刷卡';
const FN_END = '    parts.forEach(function (t) { if (/^(第.+段)?(上班|下班)忘刷卡$/.test(t)) g += 1; });\n  }\n  return g;\n}\n\n';
const CONST = "/* 支援門市的「上班忘刷卡／下班忘刷卡／第N段上班忘刷卡／第N段下班忘刷卡」也算忘刷（payXsupForgetCards_）的起始月份。\n * 主管 2026-12-05 定案、2026-11 薪資起（跟支援門市併績效 PAY_RULES4_FROM 同月）。要退回：改晚（例 '9999-12'）＝回到只認「…無打卡」。 */\nvar PAY_XSUP_FORGET_CARD_FROM = '2026-11';\n";
const LINE_NEW = "          const g = payXsupForgetCards_(rec.status_text, ym);   // 無打卡、整段沒打、2026-11 起含「…忘刷卡」（判斷只在這一支）\n";
const LINE_OLD = "          let g = payMissingCards(rec.status_text);\n          // 整段沒打卡也算忘刷（同 payNoPunchSeg_；那支在測試抽取範圍外，這裡就地判斷）\n          if (!g && String(rec.status_text || '').split('、').some(function (x) { return x.trim() === '該段無打卡'; })) g = 2;\n";
module.exports = function stripXsupForgetCard(src) {
  let s = require('./strip-sched-free')(String(src));   // 鎖月班表查不到放行零資料的人（2026-12-06）也先換回
  const cnt = (x) => s.split(x).length - 1;
  const n = [cnt(FN_BEGIN), cnt(FN_END), cnt(CONST), cnt(LINE_NEW)];
  if (n.every((x) => x === 0)) return s;
  if (!n.every((x) => x === 1)) throw new Error('strip-xsup-forget-card：函式開頭／結尾、常數、core 那行出現次數 ' + n.join('/') + '（要各剛好 1 次，或都 0 次）');
  const a = s.indexOf(FN_BEGIN), b = s.indexOf(FN_END, a);
  if (b < 0 || b - a > 3000) throw new Error('strip-xsup-forget-card：函式段落對不上');
  s = s.slice(0, a) + s.slice(b + FN_END.length);
  s = s.replace(CONST, () => '').replace(LINE_NEW, () => LINE_OLD);
  if (/payXsupForgetCards_|PAY_XSUP_FORGET_CARD_FROM/.test(s)) throw new Error('strip-xsup-forget-card：還有沒拿乾淨的地方');
  return s;
};
