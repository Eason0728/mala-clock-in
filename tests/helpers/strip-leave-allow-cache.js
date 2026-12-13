/* 白名單外假別「可以用」的答案暫存（2026-12-13，mala-clock-in PR 338）從 Code.gs 拿掉之後的原始碼（逐段換回改動前 2816206 的原文）。
 * 給「Code.gs 跟某個舊基準逐位元組相同」那幾支守門測試用：它們守的是別的功能沒動到 Code.gs；
 * 暫存本身由 tests/leave-allow-cache.test.js 守，那支也驗「拿掉之後跟 origin/main 那版逐位元組相同」。
 * 每一段（含前後兩行定位原文）都要剛好出現一次，對不上就丟錯，不會靜靜放過。已經是舊寫法＝原樣回傳。
 * 不用正規式，不吃別的改動：Code.gs 在這幾段以外被改到，還原結果就不會等於舊基準，守門測試照樣紅。 */
'use strict';
const HUNKS = [
  ["  // 央廚／總部 → 打薪酬後端（帶主管金鑰，薪酬端會反查該店 managers 分頁驗身分）\n  if (!CONFIG.PAYROLL_API) return false;\n  // 「允許」的答案暫存 10 分鐘（2026-12-13）：薪酬端這一問每次 12–18 秒，背景預檢每輪都問一次（補休等白名單外的假別）。\n  // 只暫存「允許」；不允許、錯誤、逾時都不暫存（下次照舊重問）。快取壞了或開關關掉＝ck 是 null，走下面原本的路。\n  const ck = leaveAllowCacheKey_(leaveType, mgrKey);\n  if (ck && leaveAllowCacheHit_(ck)) return true;\n  try {\n    const resp = UrlFetchApp.fetch(CONFIG.PAYROLL_API, {\n", "  // 央廚／總部 → 打薪酬後端（帶主管金鑰，薪酬端會反查該店 managers 分頁驗身分）\n  if (!CONFIG.PAYROLL_API) return false;\n  try {\n    const resp = UrlFetchApp.fetch(CONFIG.PAYROLL_API, {\n"],
  ["    });\n    const data = JSON.parse(resp.getContentText());\n    const allowed = !!(data && data.ok && (data.types || []).some(function (t) {\n      return String(t.name).trim() === leaveType;\n    }));\n    if (allowed && ck) leaveAllowCachePut_(ck);\n    return allowed;\n  } catch (err) { return false; }\n}\n\n/* ── 白名單外假別「可以用」的答案暫存（2026-12-13）──\n   答案只看四個條件：薪酬後端網址、這家店（PAYROLL_STORE）、假別名稱、主管金鑰（薪酬端用它驗身分）；\n   不含任何人的額度或請假紀錄（那些在薪酬端回的 quotas，這支只看 types 假別清單）。\n   快取鍵＝版本字首＋這四個條件合起來的 SHA-256（金鑰與網址都不明文進快取鍵）。\n   開關：指令碼屬性 LEAVE_ALLOW_CACHE，預設開；設成 off（不分大小寫）＝完全走舊路、每次直接問薪酬端。\n   讀開關或快取任何一步丟例外＝當作沒有快取，走舊路，既不擋單也不放行。 */\nvar LEAVE_ALLOW_CACHE_PROP_ = 'LEAVE_ALLOW_CACHE';\nvar LEAVE_ALLOW_CACHE_PREFIX_ = 'lvok1:';   // 版本字首：改鍵的組法就換成 lvok2:，舊的自然過期\nvar LEAVE_ALLOW_CACHE_TTL_S_ = 600;         // 10 分鐘\nfunction leaveAllowCacheKey_(leaveType, mgrKey) {\n  try {\n    if (String(PropertiesService.getScriptProperties().getProperty(LEAVE_ALLOW_CACHE_PROP_) || '').trim().toLowerCase() === 'off') return null;\n    const cond = JSON.stringify([String(CONFIG.PAYROLL_API || ''), String(CONFIG.PAYROLL_STORE || ''), String(leaveType), String(mgrKey || '')]);\n    return LEAVE_ALLOW_CACHE_PREFIX_ + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, cond, Utilities.Charset.UTF_8));\n  } catch (err) { return null; }\n}\nfunction leaveAllowCacheHit_(ck) {\n  try { return CacheService.getScriptCache().get(ck) === '1'; } catch (err) { return false; }\n}\nfunction leaveAllowCachePut_(ck) {\n  try { CacheService.getScriptCache().put(ck, '1', LEAVE_ALLOW_CACHE_TTL_S_); } catch (err) { /* 暫存失敗＝下次再問，不影響這次答案 */ }\n}\n\n", "    });\n    const data = JSON.parse(resp.getContentText());\n    return !!(data && data.ok && (data.types || []).some(function (t) {\n      return String(t.name).trim() === leaveType;\n    }));\n  } catch (err) { return false; }\n}\n\n"]
];
module.exports = function stripLeaveAllowCache(src) {
  const found = HUNKS.filter(function (h) { return src.indexOf(h[0]) >= 0; }).length;
  if (found === 0) return src;
  if (found !== HUNKS.length) throw new Error('strip-leave-allow-cache：只找到 ' + found + '/' + HUNKS.length + ' 處');
  let s = src;
  HUNKS.forEach(function (h) {
    if (s.split(h[0]).length !== 2) throw new Error('strip-leave-allow-cache：有一段不是剛好出現一次');
    s = s.replace(h[0], function () { return h[1]; });
  });
  return s;
};
