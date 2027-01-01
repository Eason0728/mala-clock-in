/* 計時特休 2027/1/1 起發放、不回溯（2026-12-30，feat/pt-annual-from-2027）從 Payroll.gs 拿掉之後的原始碼（＝改動前：主線 9ae1e18 併 PR 391）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-custom-carry、strip-fx1223-pay1 開頭先套這個，每條 strip 鏈都會先拿掉）；
 * 本改動的行為由 tests/pt-annual-from-2027.test.js 守。每一段［新寫法, 舊寫法］要剛好出現一次；一段都沒有＝原樣回傳；只剩一部分就丟錯。 */
'use strict';
const PAIRS = [
  ["/** 計時同仁的特休 2027/1/1 起才發放、不回溯（主管 2026-12-30）：特休年度的起算日早於這一天的那一期視為沒有——\n" +
    " *  不給額度、不顯示、不折代金。正職不看這個常數。 */\n" +
    "var PAY_PT_ANNUAL_FROM = '2027-01-01';\n" +
    "/** 上面那條從哪個計算月份起套用：更早的薪資（含解鎖重算）照舊規則，不追回已發的（主管 2026-12-30）。給同仁看的查詢不分月份都套用（payAnnualInfo 的 view）。 */\n" +
    "var PAY_PT_ANNUAL_CALC_FROM = '2026-12';\n" +
    "/** 第一個特休年度的起算日（到職滿六個月那天，月底到職不溢位）；到職日讀不出來回 ''。\n" +
    " *  payAnnualInfo 用它判斷某一期之前有沒有舊年度（qp.ps 等於這一天＝沒有）。\n" +
    " *  pt＝計時同仁：第一個起算日不早於 PAY_PT_ANNUAL_FROM 的年度（之前的年度都視為沒有）。 */\n" +
    "function payAnnualFirstPs_(hireStr, pt) {\n" +
    "  const hs = payDateStr(hireStr); if (!hs) return '';\n" +
    "  const h = new Date(hs + 'T00:00:00'); if (isNaN(h)) return '';\n" +
    "  const at = function (k) { const d = payAddMonthsClamp_(h, k); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };\n" +
    "  if (!pt) return at(6);\n" +
    "  let k = 6;\n" +
    "  while (at(k) < PAY_PT_ANNUAL_FROM) k += (k === 6 ? 6 : 12);   // 起算日＝滿 6 個月、滿 1 年、2 年…（同 payAnnualQuota）\n" +
    "  return at(k);\n",
   "/** 第一個特休年度的起算日（到職滿六個月那天，月底到職不溢位）；到職日讀不出來回 ''。\n" +
    " *  payAnnualInfo 用它判斷某一期之前有沒有舊年度（qp.ps 等於這一天＝沒有）。 */\n" +
    "function payAnnualFirstPs_(hireStr) {\n" +
    "  const hs = payDateStr(hireStr); if (!hs) return '';\n" +
    "  const h = new Date(hs + 'T00:00:00'); if (isNaN(h)) return '';\n" +
    "  const d = payAddMonthsClamp_(h, 6);\n" +
    "  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());\n"],
  ["/** 打卡工號 → 薪資主檔那一列（找不到回 undefined）。st＝薪資門市代碼；別家店的打卡工號可能沒帶 emp_prefix，兩種都認。 */\n" +
    "function payAnnualMaster_(st, empId) {\n" +
    "  st = payStore(st);\n" +
    "  const id = String(empId == null ? '' : empId).trim();\n" +
    "  if (!id) return undefined;\n" +
    "  const prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();\n" +
    "  return payRead('master').filter(function (x) {\n" +
    "    const xid = String(x.emp_id).trim();\n" +
    "    return payStore(x.store) === st && (xid === id || (prefix && xid === prefix + id));\n" +
    "  })[0];\n" +
    "}\n" +
    "/** 這個人可以開始請特休的日子（到職滿六個月那天；計時＝第一個可發放年度的起算日，payAnnualFirstPs_；到職日讀薪資主檔，同計薪）。1113 紅燈 d3。\n" +
    " *  找不到人或沒填到職日回 ''（＝不擋）。 */\n" +
    "function payAnnualFromOf_(st, empId) {\n" +
    "  const m = payAnnualMaster_(st, empId);\n" +
    "  return m ? payAnnualFirstPs_(m.hire_date, payFtKnown_(m) === false) : '';\n" +
    "}\n" +
    "/** 計時同仁到職滿六個月那天（2027/1/1 以前送的特休單照這天審，Requests.gs reqAnnualBlockMsg_）；不是計時回 ''。\n" +
    " *  身分空白＝不知道，送單照原本滿六個月那天擋（payFtKnown_，同生理假）。 */\n" +
    "function payAnnualPtHalfOf_(st, empId) {\n" +
    "  const m = payAnnualMaster_(st, empId);\n" +
    "  return payFtKnown_(m) === false ? payAnnualFirstPs_(m.hire_date) : '';\n",
   "/** 這個人可以開始請特休的日子（到職滿六個月那天，payAnnualFirstPs_；到職日讀薪資主檔，同計薪）。1113 紅燈 d3。\n" +
    " *  st＝薪資門市代碼；empId＝打卡工號（別家店的打卡工號可能沒帶 emp_prefix，兩種都認）。找不到人或沒填到職日回 ''（＝不擋）。 */\n" +
    "function payAnnualFromOf_(st, empId) {\n" +
    "  st = payStore(st);\n" +
    "  const id = String(empId == null ? '' : empId).trim();\n" +
    "  if (!id) return '';\n" +
    "  const prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();\n" +
    "  const m = payRead('master').filter(function (x) {\n" +
    "    const xid = String(x.emp_id).trim();\n" +
    "    return payStore(x.store) === st && (xid === id || (prefix && xid === prefix + id));\n" +
    "  })[0];\n" +
    "  return m ? payAnnualFirstPs_(m.hire_date) : '';\n"],
  ["/** 每人剩餘特休（工時分頁與員工薪資單共用）：額度=payAnnualQuota、已用=當前週年期內 leave 分頁特休時數合計。\n" +
    " *  view＝給同仁看的剩餘特休（薪資單、班表）：計時新規則不分月份都套用（回頭查 2026-11 也不顯示）；薪資計算不帶。 */\n" +
    "function payAnnualInfo(ym, store, view) {\n",
   "/** 每人剩餘特休（工時分頁與員工薪資單共用）：額度=payAnnualQuota、已用=當前週年期內 leave 分頁特休時數合計 */\n" +
    "function payAnnualInfo(ym, store) {\n"],
  ["    // 2026-12-30 主管改：起算日 2027/1/1 以後的年度才給，之前的不追認（下面 firstPs 那一行與 settleNow）\n",
   ""],
  ["    const ptNew = !ft && (view || String(ym) >= PAY_PT_ANNUAL_CALC_FROM);   // 計時新規則；2026-11 以前的薪資計算照舊\n" +
    "    const halfPs = payAnnualFirstPs_(e.hire_date);   // 第一個特休年度的起算日（滿六個月那天）；qp.ps 等於它＝之前沒有舊年度。已付紀錄的辨識（paidBefore）只看這個\n" +
    "    const firstPs = ptNew ? payAnnualFirstPs_(e.hire_date, true) : halfPs;   // 第一個可發放年度的起算日：只決定額度與折算資格\n" +
    "    if (ptNew && q.ps < firstPs) { out[String(e.emp_id)] = null; return; }   // 計時：這一期早於 2027/1/1 起算＝沒有特休（PAY_PT_ANNUAL_FROM）\n" +
    "    const usedIn = function (qp, hist) {   // hist＝給已付紀錄辨識用（usedHist）：照原本規則，不套計時新規則那一行\n" +
    "      let used = 0;\n" +
    "      let noPrev = !!(halfPs && qp.ps === halfPs);\n" +
    "      /* 計時第一個可發放年度的前面其實有被拿掉的年度：起算月有逐日紀錄就照日期切，起算日之前休的不扣進這一期；沒有逐日紀錄才整筆算這一期（同正職第一期） */\n" +
    "      if (!hist && qp.ps === firstPs && firstPs !== halfPs) noPrev = !myAnnualLeaves.some(function (x) { return x.d.slice(0, 7) === qp.ps.slice(0, 7) && x.h > 0; });\n",
   "    const firstPs = payAnnualFirstPs_(e.hire_date);   // 第一個特休年度的起算日；qp.ps 等於它＝之前沒有舊年度\n" +
    "    const usedIn = function (qp) {\n" +
    "      let used = 0;\n" +
    "      const noPrev = !!(firstPs && qp.ps === firstPs);\n"],
  ["    const usedHist = function (qp) { return usedIn(qp, true); };\n" +
    "    const used = usedIn(q);\n" +
    "    // payout_ym＝週年期「屆滿前一日」所在的月份：勞基法§38 特休因年度終結而未休完者應折算工資。\n" +
    "    // 例到職 10/01 → 到 9/30，算 9 月薪資；到職 10/15 → 到 10/14，算 10 月薪資（Eason 2026-11-08）。\n" +
    "    // q 用月底算，10/15 到職的人一進 10 月 q 已是新年度，所以要回頭看上個月的那一期才結得到舊年度。\n" +
    "    const settle = String(ym) < PAY_ANNUAL_SETTLE_FROM ? null : payAnnualQuota(e.hire_date, payDayBefore(ym + '-01').slice(0, 7));\n" +
    "    const settleNow = !!(settle && settle.days > 0 && settle.pe && payDayBefore(settle.pe).slice(0, 7) === ym) && (!ptNew || settle.ps >= firstPs);   // 計時：不發放的那一期屆滿也不折算\n",
   "    const used = usedIn(q);\n" +
    "    // payout_ym＝週年期「屆滿前一日」所在的月份：勞基法§38 特休因年度終結而未休完者應折算工資。\n" +
    "    // 例到職 10/01 → 到 9/30，算 9 月薪資；到職 10/15 → 到 10/14，算 10 月薪資（Eason 2026-11-08）。\n" +
    "    // q 用月底算，10/15 到職的人一進 10 月 q 已是新年度，所以要回頭看上個月的那一期才結得到舊年度。\n" +
    "    const settle = String(ym) < PAY_ANNUAL_SETTLE_FROM ? null : payAnnualQuota(e.hire_date, payDayBefore(ym + '-01').slice(0, 7));\n" +
    "    const settleNow = !!(settle && settle.days > 0 && settle.pe && payDayBefore(settle.pe).slice(0, 7) === ym);\n"],
  ["    const pb = (leavingNow && q.ps) ? paidBefore(e, q, ratio, halfPs, usedHist, ft) : null;\n" +
    "    const pbS = withSettle ? paidBefore(e, settle, ratio, halfPs, usedHist, ft, true) : null;   // 第 5 輪 R1：週年那一路不認手動明細\n",
   "    const pb = (leavingNow && q.ps) ? paidBefore(e, q, ratio, firstPs, usedIn, ft) : null;\n" +
    "    const pbS = withSettle ? paidBefore(e, settle, ratio, firstPs, usedIn, ft, true) : null;   // 第 5 輪 R1：週年那一路不認手動明細\n"],
  ["  const annual = payAnnualInfo(ym, stMy, true)[String(me.emp_id)] || null;\n",
   "  const annual = payAnnualInfo(ym, stMy)[String(me.emp_id)] || null;\n"],
  ["  const info = payAnnualInfo(ym, st, true);\n" +
    "  const annual = {};\n" +
    "  Object.keys(info).forEach(function (e) {\n" +
    "    const a = info[e];\n" +
    "    annual[e] = a ? { left_days: Math.round(a.left_h / 8 * 10) / 10, left_h: a.left_h, days: a.days, used_h: a.used_h, pe: a.pe } : null;\n" +
    "  });\n" +
    "  return { ok: true, store: st, ym: ym, annual: annual };\n" +
    "}\n" +
    "\n" +
    "/** {action:'payroll_annual_from', mgr_key|admin_key, store, emp_id} → {ok, annual_from}（1113 紅燈 d3）：\n" +
    " *  別家店主管代開、核准特休時問「到職滿六個月那天」（計時＝第一個可發放年度的起算日，滿六個月那天另放 annual_pt_half）。驗證同 payroll_annual_left（那家店的主管金鑰）。 */\n" +
    "function handlePayrollAnnualFrom(body) {\n" +
    "  const st = payStore(body.store);\n" +
    "  const deny = payLeaveAuth_(body, st);\n" +
    "  if (deny) return deny;\n" +
    "  const out = { ok: true, annual_from: payAnnualFromOf_(st, body.emp_id) };\n" +
    "  const half = payAnnualPtHalfOf_(st, body.emp_id);\n" +
    "  if (half) out.annual_pt_half = half;   // 計時才帶\n" +
    "  return out;\n",
   "  const info = payAnnualInfo(ym, st);\n" +
    "  const annual = {};\n" +
    "  Object.keys(info).forEach(function (e) {\n" +
    "    const a = info[e];\n" +
    "    annual[e] = a ? { left_days: Math.round(a.left_h / 8 * 10) / 10, left_h: a.left_h, days: a.days, used_h: a.used_h, pe: a.pe } : null;\n" +
    "  });\n" +
    "  return { ok: true, store: st, ym: ym, annual: annual };\n" +
    "}\n" +
    "\n" +
    "/** {action:'payroll_annual_from', mgr_key|admin_key, store, emp_id} → {ok, annual_from}（1113 紅燈 d3）：\n" +
    " *  別家店主管代開、核准特休時問「到職滿六個月那天」。驗證同 payroll_annual_left（那家店的主管金鑰）。 */\n" +
    "function handlePayrollAnnualFrom(body) {\n" +
    "  const st = payStore(body.store);\n" +
    "  const deny = payLeaveAuth_(body, st);\n" +
    "  if (deny) return deny;\n" +
    "  return { ok: true, annual_from: payAnnualFromOf_(st, body.emp_id) };\n"],
];
module.exports = function stripPtAnnual2027(src) {
  // 最先拿掉特休讀取失敗旗標（2026-12-31 fix/annual-left-read-bad，最晚疊上去的）；
  // 再拿掉離職後不折算＋計時比例認人、取滿 12 個月（2026-12-30）與計時特休比例的各店起算月（2026-12-31）。本來就沒有＝原樣
  let s = require('./strip-pt-ratio-start')(require('./strip-fx1230-annual')(require('./strip-annual-read-bad.js')(src)));
  const n = PAIRS.map((p) => s.split(p[0]).length - 1);
  if (n.every((x) => x === 0)) return s;   // 本來就沒有
  if (!n.every((x) => x === 1)) throw new Error('strip-pt-annual-2027：各段出現次數 ' + n.join('/') + '（要各剛好 1 次）');
  PAIRS.forEach((p) => { s = s.replace(p[0], () => p[1]); });
  return s;
};
