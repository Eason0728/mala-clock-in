/* 2026-12 起 payroll_calc 的回應多一欄 run_ver（結果版本，docs/decisions/0007）。跟舊版逐字比的測試用這支拿掉它：
   2026-12 起一定要有、格式要對才拿掉；2026-11 以前一定不可以有。其他任何一欄不同，照樣比得出來。 */
'use strict';
module.exports = function bareRunVer(r, ym) {
  if (!r || !r.ok) { if (r && 'run_ver' in r) throw new Error('失敗的回應不該有 run_ver'); return r; }
  if (ym < '2026-12') { if ('run_ver' in r) throw new Error(ym + ' 不該有 run_ver'); return r; }
  if (!/^r1-\d+-\d+-[0-9a-f]{16}$/.test(r.run_ver)) throw new Error(ym + ' 的 run_ver 不對：' + r.run_ver);
  const o = Object.assign({}, r); delete o.run_ver; return o;
};
