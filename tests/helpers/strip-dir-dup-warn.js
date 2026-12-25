/* 「總監工號重複提醒」（PR 274，payDirMatch_ 工號重複時多推一筆 warn kind 'dup_id'）從 Payroll.gs 拿掉之後的原始碼（＝改動前的寫法）。
 * 給「跟某個舊基準（本功能之前的主線）逐位元組相同」那幾支測試用：它們守的是別的功能；本功能的行為由 tests/director-dup-warn.test.js 守。
 * 拿不掉（原句對不上）就丟錯，不會靜靜放過。 */
'use strict';
module.exports = function stripDirDupWarn(src) {
  src = require('./strip-attach-owner')(src);   // 附件收緊（2026-12-22）：每條 strip 鏈的根先把它拿掉
  const rules = [
    [" *       warn:[{name, kind:'dup'|'dup_dir'|'dup_id'|'loose'|'none', n}] }", " *       warn:[{name, kind:'dup'|'dup_dir'|'loose'|'none', n}] }"],
    ['；none＝主檔沒有這個人；dup_id＝認得到唯一一列、但那一列的「計薪單位＋工號」在主檔有 n 列（工號重複，不當總監處理）。 */', '；none＝主檔沒有這個人。 */'],
    ["    if (idN[k] !== 1) { out.warn.push({ name: String(h.d[0].name || '').trim(), kind: 'dup_id', n: idN[k] }); return; }   // 同一計薪單位同一工號不只一列：不認、照舊；提醒會計（2026-12-02 主管「都照推薦」）",
     '    if (idN[k] !== 1) return;   // 同一計薪單位同一工號不只一列：不認、照舊（不提醒，避免多一句會計看得到的新字）'],
  ];
  let s = String(src);
  rules.forEach((r) => { if (s.split(r[0]).length !== 2) throw new Error('strip-dir-dup-warn：找不到（或不只一處）要拿掉的句子 ' + r[0].slice(0, 40)); s = s.replace(r[0], () => r[1]); });
  return s;
};
