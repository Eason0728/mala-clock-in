/* 總監免打卡（2026-12-01 總監排班第一包，feat/director-pay-exempt，基準 6d760db）在 Payroll.gs 加的每一處：拿掉之後應該跟 6d760db 逐位元組相同。
 * tests/director-exempt.test.js（驗證拿掉後＝基準）、tests/comp-xstore.test.js 第 8 段、tests/att-save-no-freeze.test.js §7（改動範圍清點）共用。
 * 回 { src, n, missing:[找不到的那幾處] }。
 *
 * ⚠ 第 2 條規則用 [\s\S]*? 整段吃掉 payDirList_～payDirSchedSkip_，清點測試本身看不到這段裡面改了什麼。所以釘住這段的 sha1（SECTION_SHA1）：
 *   內容跟釘住的不同 → 這條規則當成「找不到」放進 missing（各清點測試的「要嘛全部都在、要嘛全部都不在」會紅）。
 *   這段是刻意改的：改完重新算 sha1 更新下面的值（node -e 印法見 tests/director-exempt.test.js 第 ② 段註解），並在 commit 說明為什麼改。 */
'use strict';
const crypto = require('crypto');
const SECTION_SHA1 = '4aaf6f86095def86';   // 2026-12-02 dup_id 提醒（payDirMatch_ 工號重複時多回一筆 warn，主管「都照推薦」）；前版 b5630798193872d1：第七輪（Codex 第二輪）：空對空以「有效名單」判斷；第六輪 20074d4bc6093152：認人以主檔列為單位、計時照舊、空名單第一次零寫入、看不懂的時間與超過上限拒收；前版 89ced4270c773690（第五輪）、44eea08c8d8a4140（第四輪）、622e05c36a466f70（第二輪）
const SECTION_RE = /\n\n\/\* ═+ 總監免打卡（2026-12-01 總監排班第一包[\s\S]*?\nfunction payDirWarnView_\(st, ym\) \{[\s\S]*?\n  return w\.length \? w : null;\n\}\n\/\*\* 鎖月「班表查不到」[\s\S]*?\nfunction payDirSchedSkip_\(ym, st, miss\) \{[\s\S]*?\n  return miss\.filter\([^\n]*\n\}/;
const RULES = [
  ['handlePayrollXmapSet 帶名單時存',
    /\n  const res = \{ ok: true, count: clean\.length, dropped: dropped, synced_at: synced \};\n  if \(Array\.isArray\(body\.directors\)\) \{ const dr = payDirSave_\([^\n]*\n  return res;\n\}/,
    '\n  return { ok: true, count: clean.length, dropped: dropped, synced_at: synced };\n}'],
  ['總監免打卡函式區段（payDirList_～payDirSchedSkip_）', SECTION_RE, ''],
  ['handlePayrollCalc 總監免打卡那段',
    /\n  \/\* 總監免打卡（2026-12-01 總監排班第一包）：只動認出來的總監[^\n]*\n[^\n]*\n  if \(payOtDailyOn\(ym\) && PAY_DIR_STORES_\.indexOf\(st\) >= 0\) \{\n[\s\S]*?\n    \}\n  \}/, ''],
  ['handlePayrollFinalize 班表查不到略過正職總監', /payDirSchedSkip_\(ym, stF, (paySchedMissingAll_\(ym, stF\))\);[^\n]*/, '$1;'],
  ['handlePayrollMonth dir_warn', /\n  \{ let dw = null; try \{ dw = \(run && run\.status === 'final'\) \? null : payDirWarnView_\(stM, ym\); \}[^\n]*/, ''],
];
const sectionSha = (src) => { const m = src.match(SECTION_RE); return m ? crypto.createHash('sha1').update(m[0]).digest('hex').slice(0, SECTION_SHA1.length) : null; };
module.exports = function strip(src) {
  const missing = [];
  RULES.forEach(([name, re, to]) => {
    if (!re.test(src)) { missing.push(name); return; }
    if (re === SECTION_RE) { const h = sectionSha(src); if (h !== SECTION_SHA1) { missing.push(name + '（內容跟釘住的 sha1 ' + SECTION_SHA1 + ' 不同：' + h + '）'); return; } }
    src = src.replace(re, to);
  });
  return { src, n: RULES.length, missing };
};
module.exports.RULES = RULES;
module.exports.SECTION_SHA1 = SECTION_SHA1;
module.exports.sectionSha = sectionSha;
