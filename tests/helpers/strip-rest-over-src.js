/* 超時檢查「同一份打卡表只讀一次」（2026-12-09，payRestOverList_）從 Payroll.gs 拿掉之後的原始碼（＝改動前的寫法，逐位元組）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-asof-rotate 開頭先套這個）；本修正的行為由 tests/rest-over-shared-src.test.js 守。
 * 已經是舊寫法就原樣回傳；新段落對不上就丟錯。 */
'use strict';
const NEW_HEAD = "function payRestOverList_(date) {\n  const stores = [];\n  /* 同一份打卡試算表只讀一次（2026-12-09）：HQ／MZTHQ／SSLHQ 三個總部計薪單位共用總部打卡表，以前三家各讀一次、同一列核定加三遍（12/8 核定 10 小時被報成 30）。\n     來源＝門市表 clock_ss_id（去頭尾空白；貼成網址取 /d/ 後那段）；沒填＝本系統試算表（只有預設店會走到，payHasClock 已擋掉其他沒填的）。\n     先到先用（payStoreList 的店序），掛在第一家名下（＝以前三份一樣多時 payDayLoadOver_ 挑的那家）；不同試算表照舊跨店相加。\n     只影響超時提醒（payroll_rest_check 查詢、09:00 通知）：薪資計算不走這支，payDayLoadOver_／payStoreList／payClockRead 都沒改。 */\n  const seenSrc = {};\n  const srcOf = function (row) {\n    let raw = String((row && row.clock_ss_id) || '').trim();\n    if (!raw) { try { raw = payStore(row.code) === PAY_DEFAULT_STORE ? String(spreadsheetId() || '').trim() : ''; } catch (e) { raw = ''; } }   // 只有預設店留空＝本系統試算表\n    const m = raw.match(/\\/d\\/([a-zA-Z0-9\\-_]+)/);\n    return m ? m[1] : raw;\n  };\n";
const NEW_LOOP = "    if (!payHasClock(s.code)) return;\n    const src = srcOf(s);\n    if (src && seenSrc[src]) return;\n    if (src) seenSrc[src] = true;\n";
const OLD_HEAD = "function payRestOverList_(date) {\n  const stores = [];\n";
const OLD_LOOP = "    if (!payHasClock(s.code)) return;\n";
module.exports = function stripRestOverSrc(src) {
  let s = require('./strip-redo-lock')(String(src));   // 2026-12-10 鎖月擋（核定之後又核准的單）一起拿掉：整條 strip 鏈從這裡開始
  const a = s.split(NEW_HEAD).length - 1, b = s.split(NEW_LOOP).length - 1;
  if (a === 0 && b === 0) return s;
  if (a !== 1 || b !== 1) throw new Error('strip-rest-over-src：段落出現次數 ' + a + '/' + b + '（要各剛好 1 次，或都 0 次）');
  return s.replace(NEW_HEAD, OLD_HEAD).replace(NEW_LOOP, OLD_LOOP);
};
