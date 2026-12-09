/* 薪資草稿每日重算的排程修正（2026-12-09：payAsOfDaily 本月優先、草稿舊的先算、時間不夠排 payAsOfDailyCont 接續、告警只報真的沒算到的）
 * 從 Payroll.gs 拿掉之後的原始碼（＝改動前 main 384d6eb 的 payAsOfDaily 段落，逐位元組）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-batch-read 開頭先套這個）；本修正的行為由 tests/pay-asof-rotate.test.js 守。
 * 已經是舊寫法就原樣回傳；新段落對不上就丟錯，不會靜靜放過。 */
'use strict';
const BEGIN = '/* 每天 06:00 自動重算草稿（Eason 2026-11-17）';
const END = 'function handlePayrollItemUpsert(body)';
const MARK = 'function payAsOfRun_(cont)';
const OLD = "/* 每天 06:00 自動重算草稿（Eason 2026-11-17）：有薪資主檔的門市，重算「本月（算到昨天）」。\n   上個月只在草稿還停在月中數字（as_of 有值）時換成整月一次；已經是整月的上個月草稿不再每天重寫——\n   會計看過的數字不可以無聲被換掉，鎖定前的重算比對（payLockStale_）才提醒得到（獨立審查 #1）。\n   已鎖定的月份不碰；任何一家失敗只記通知匣，不影響其他家。觸發器用 payroll_rest_trigger_setup 一起建。 */\nfunction payAsOfDaily() {\n  const today = todayTaipeiStr(), cur = today.slice(0, 7), prev = pnlPrevYm_(cur);\n  const masters = payRead('master'), fails = [], done = [];\n  const t0 = Date.now();\n  payRead('store').filter(function (s) { return String(s.active).toLowerCase() !== 'false'; }).forEach(function (s) {\n    const st = payStore(s.code);\n    if (!masters.some(function (m) { return payInRoster_(m, st, cur) || payInRoster_(m, st, prev); })) return;   // 沒主檔的店不算\n    [prev, cur].forEach(function (ym) {\n      if (Date.now() - t0 > 270000) { fails.push(st + ' ' + ym + '：時間不夠，留給下次'); return; }   // Apps Script 單次上限 6 分鐘\n      try {\n        const runs = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === st; });\n        if (runs.length && String(runs[0].status) === 'final') return;\n        if (ym === prev && !runs.some(function (r) { return payDateStr(r.as_of); })) return;   // 上個月：只把月中草稿換成整月\n        if (ym === cur && today.slice(8, 10) === '01') return;\n        const r = handlePayrollCalc({ admin_key: CONFIG.ADMIN_KEY, ym: ym, store: st });\n        if (!r || !r.ok) { if (!r || r.error !== 'locked') fails.push(st + ' ' + ym + '：' + ((r && (r.message || r.error)) || 'calc_failed')); }\n        else done.push(st + ' ' + ym);\n      } catch (err) { fails.push(st + ' ' + ym + '：' + err); }\n    });\n  });\n  if (fails.length) { try { payInboxNotify_('薪資草稿每日重算有店失敗', fails.join('\\n'), 'asof-fail-' + today, '薪資草稿', 'payasof'); } catch (e) { Logger.log('asof notify: ' + e); } }\n  return { done: done, fails: fails, ms: Date.now() - t0 };\n}\n\n";
module.exports = function stripAsofRotate(src) {
  let s = require('./strip-rest-over-src')(String(src));   // 同一天的超時檢查修正（同一份打卡表只讀一次）一起拿掉
  const n = s.split(MARK).length - 1;
  if (n === 0) return s;
  if (n !== 1) throw new Error('strip-asof-rotate：payAsOfRun_ 出現 ' + n + ' 次');
  const a = s.indexOf(BEGIN), b = s.indexOf(END, a);
  if (a < 0 || b < 0 || s.indexOf(MARK) < a || s.indexOf(MARK) > b) throw new Error('strip-asof-rotate：段落找不到');
  return s.slice(0, a) + OLD + s.slice(b);
};
