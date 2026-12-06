/* 「鎖完不重讀」（payRunFp_＋payroll_month 的 run.fp＋鎖定回應的 run_fp，2026-12-06）從 Payroll.gs 拿掉之後的原始碼（＝改動前 439a735 的寫法）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-sched-free 開頭先套這個，所以經過 strip-sched-free 的鏈都會一起拿掉）；
 * 本功能的行為由 tests/payroll-lock-no-reload.test.js 守（含「拿掉後跟 439a735 逐位元組相同」）。
 * 已經是舊寫法就原樣回傳；只改掉一部分（對不上）就丟錯，不會靜靜放過。 */
'use strict';
const FN_BEGIN = '/* 鎖完不重讀（2026-12-06 主管選甲）：某店某月「從 run＋item 重建出來、畫面上顯示的那份」';
const FN_END = "    return 'v1:' + hex;\n  } catch (e) { return ''; }\n}\n";   // 含前面的 payRunFpOn_
const PAIRS = [
  ["  const runRead = run;   // 鎖完不重讀：只有「直接從 run＋item 重建」的那份才帶指紋（中間自動重算過＝畫面拿到的是試算結果的形狀，不帶）\n", ''],
  ["  /* 鎖完不重讀（2026-12-06）：run.fp＝這次回給畫面的 results 的指紋（最後才算，前面任何處理過 results 都算在內）。\n     鎖定成功時後端回「鎖進去那份」的指紋（handlePayrollFinalize 的 run_fp），前端兩個一樣才不重讀。舊前端不看這欄。 */\n  if (run && run === runRead) { const fpM = payRunFp_(ym, stM, run.results); if (fpM) run.fp = fpM; }\n", ''],
];
const FIN_BEGIN = '  /* 鎖完不重讀（2026-12-06 主管選甲）：鎖好之後，用跟 payroll_month 同一支 payBuildRunResults 從試算表重新讀出「鎖進去的那份」';
const FIN_END = "    payTmMark_('fin.run_fp');   // 鎖好後重讀 run／item 算指紋\n  }\n";
module.exports = function stripRunFp(src) {
  let s = require('./strip-batch-read')(String(src));   // 一次讀回多張（2026-12-06）一起拿掉
  const cnt = (x) => s.split(x).length - 1;
  const n = [cnt(FN_BEGIN), cnt(FN_END), cnt(FIN_BEGIN), cnt(FIN_END)].concat(PAIRS.map((p) => cnt(p[0])));
  if (n.every((x) => x === 0)) return s;
  if (!n.every((x) => x === 1)) throw new Error('strip-run-fp：函式段落與各處改動出現次數 ' + n.join('/') + '（要各剛好 1 次，或都 0 次）');
  const cut = (b0, e0) => { const a = s.indexOf(b0), b = s.indexOf(e0, a); if (a < 0 || b < 0) throw new Error('strip-run-fp：段落順序不對'); s = s.slice(0, a) + s.slice(b + e0.length); };
  cut(FN_BEGIN, FN_END);
  cut(FIN_BEGIN, FIN_END);
  PAIRS.forEach((p) => { s = s.replace(p[0], p[1]); });
  return s;
};
