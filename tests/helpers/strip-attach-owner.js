/* 附件「是誰傳的」收緊（2026-12-22，包 B）在 Payroll.gs 的改動拿掉之後的原始碼（＝改動前 31457a0 的 handlePayrollAttachGet）。
 * 給「跟某個舊基準逐字相同／頂層函式清單」那幾支測試用：它們守的是別的功能沒動到；本功能由 tests/attach-owner-pay.test.js 守
 * （含「ATTACH_OWNER_ON 沒設＝與舊版逐欄相同」）。接在各條 strip 鏈最前面（每條鏈的根）。
 * 只動 handlePayrollAttachGet 這一個函式：函式裡有 reqAttOwnerMode_ 才換回舊寫法；本來就是舊寫法（或沒有這個函式，例如 Code.gs）＝原樣回傳。 */
'use strict';
const OLD_FN = "function handlePayrollAttachGet(body) {\n  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };\n  const st = payStore(body.store), id = String(body.attach_id || '');\n  if (!id || !payHasClock(st)) return { ok: false, error: 'not_found' };\n  if (!payClockRead(st, 'requests').some(function (q) { return String(q.attach_id || '') === id && String(q.status) === 'approved'; }))\n    return { ok: false, error: 'not_found' };\n  const file = reqAttachFile_(id);\n  if (!file) return { ok: false, error: 'not_found' };\n  const blob = file.getBlob();\n  return { ok: true, mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };\n}\n";
module.exports = function stripAttachOwner(src) {
  // 每條 strip 鏈的根先拿掉後來的功能：超時通知補講出差時數（2026-12-30）、本人確認 self_ok（2026-12-30）、自訂加扣每月沿用（2026-12-28）。本來就沒有＝原樣
  const s = require('./strip-custom-carry')(require('./strip-self-ok')(require('./strip-overload-trip')(String(src))));
  const a = s.indexOf('\nfunction handlePayrollAttachGet(body) {');
  if (a < 0) return s;
  const b = s.indexOf('\n}\n', a + 1);
  if (b < 0) throw new Error('strip-attach-owner：找不到 handlePayrollAttachGet 的結尾');
  const fn = s.slice(a + 1, b + 3);
  if (fn.indexOf('reqAttOwnerMode_') < 0) return s;
  if (fn.indexOf('reqAttHubCodeOfSs_') < 0 || fn.indexOf('reqAttLegitIds_') < 0) throw new Error('strip-attach-owner：函式只剩一部分本功能，不是預期的寫法');
  return s.slice(0, a + 1) + OLD_FN + s.slice(b + 3);
};
