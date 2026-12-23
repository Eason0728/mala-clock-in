/* 薪資 PAY-1（2026-12-23 全系統驗證後修正：特休折算依年度認已付、僅支援列不蓋已休特休、折算用兩位剩餘時數、
 * 加班／國定假日／遲到早退剛好 x.5 元進位）從 Payroll.gs 拿掉之後的原始碼（＝改動前 3e10a07 的寫法）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-dash-xsup 開頭先套這個，所以整條 strip 鏈都會先拿掉本修正）；
 * 本修正的行為由 tests/fx1223-pay1.test.js 守（含「拿掉之後跟 3e10a07 逐位元組相同」）。
 * 每一段（新寫法→舊寫法）要剛好出現一次；本來就沒有本修正＝原樣回傳；只剩一部分就丟錯，不會靜靜放過。 */
'use strict';
const PAIRS = [
[
"  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());\n}\n/** 特休未休折算那一列的 memo：寫明這筆涵蓋哪幾個特休年度（起算日），之後 payAnnualInfo 的 paidBefore 依年度認已付（PAY-1 #2）。\n *  memo 不顯示在薪資單上；沒有年度資料回 ''（不寫 memo，跟改版前同一列）。 */\nfunction payAnnualPayoutMemo_(psList) {\n  const L = (psList || []).filter(function (x) { return /^\\d{4}-\\d{2}-\\d{2}$/.test(String(x)); });\n  return L.length ? '特休年度起算日 ' + L.join('、') : '';\n}\n/** 反解 memo 裡的特休年度起算日：只認 payAnnualPayoutMemo_ 寫的固定格式（整段剛好是「特休年度起算日 日期（、日期…）」）。\n *  memo 空白、人工文字（就算含日期，例「2026-12-31 補發」）一律回 []＝沒有年度標記（PAY-1 第 2 輪風險 B）。 */\nvar PAY_ANNUAL_MEMO_RE_ = /^特休年度起算日 (\\d{4}-\\d{2}-\\d{2}(、\\d{4}-\\d{2}-\\d{2})*)$/;\nfunction payAnnualPayoutTags_(memo) {\n  const m = String(memo == null ? '' : memo).trim().match(PAY_ANNUAL_MEMO_RE_);\n  return m ? m[1].split('、') : [];\n}\n/** 特休折算的人工確認提醒（PAY-1 第 3 輪 2）：payAnnualInfo 的 payout_check → 薪資計算結果的 annual_check（只給會計看，不進 run 表、不上薪資單）。 */\nfunction payAnnualCheckText_(c) {\n  if (!c) return '';\n  if (c.kind === 'legacy_unpaid') return '特休折算：' + c.ym + ' 有沒有年度標記的舊折算紀錄（改版前已鎖或手動明細），系統當成已發、這次不發，請人工確認是否已發';\n  if (c.kind === 'legacy_paid') return '特休折算：' + c.ym + ' 的舊結算紀錄 ' + c.qty + 'H 比上一年度現在算的剩餘 ' + c.left_h + 'H 多，系統當成上一年度的週年結算、這次照發新年度，請人工確認當時是否已一起發過';\n  return '';\n}\n\n/** 這個人可以開始請特休的日子（到職滿六個月那天，payAnnualFirstPs_；到職日讀薪資主檔，同計薪）。1113 紅燈 d3。\n",
"  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());\n}\n\n/** 這個人可以開始請特休的日子（到職滿六個月那天，payAnnualFirstPs_；到職日讀薪資主檔，同計薪）。1113 紅燈 d3。\n"
],
[
"var PAY_LATE_ATTEND_FROM = '2026-10';\n/** 正職遲到／早退的月基數（分子）：底薪＋職能（＋職務）＋夜間＋店長（＋全勤上限，PAY_LATE_ATTEND_FROM 起）。 */\nfunction payLateNumFT_(e, ym) {\n  // 職務加給（job_allow，2026-12-02）比照職能：跟職能先加在一起再進基數。十進位精確相加（payDecAdd_）：1,024.07＋(−1,022.57)＝1.5、0＋0.4999999＝0.4999999（Codex 第一、二輪擋項 4／5）；職務 0 時原值不動\n  return payNum(e.base) + (payNum(e.job_allow) ? payDecAdd_(payNum(e.skill_allow), payNum(e.job_allow)) : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow)\n    + (String(ym) >= PAY_LATE_ATTEND_FROM ? payNum(e.attend_cap) : 0);\n}\nfunction payLateBaseFT(e, ym, cfg) {\n",
"var PAY_LATE_ATTEND_FROM = '2026-10';\nfunction payLateBaseFT(e, ym, cfg) {\n"
],
[
"function payLateBaseFT(e, ym, cfg) {\n  return payLateNumFT_(e, ym) / payCfgPos_(cfg, 'late_div_days') / payCfgPos_(cfg, 'late_div_hours') / 60;\n}\n/** 遲到／早退扣款金額。PAY_HALFUP_FROM（2026-12）起：先乘分鐘數、再除完整分母，最後 payRoundLast_（剛好 x.5 元進位）。\n *  正職＝基數 × 分鐘 ÷（late_div_days × late_div_hours × 60）；計時＝有效時薪 × 分鐘 ÷ 60。\n *  例：37,000 × 36 ÷ 14,400 ＝ 92.5 → 93（原本每分鐘費率連除後再乘，得 92.4999… → 92）。\n *  之前月份照舊：每分鐘費率 × 分鐘數直接 Math.round（逐位元不變）。 */\nfunction payLateAmt_(e, ym, cfg, ft, ptWage, min) {\n  if (!payHalfUpOn_(ym)) return payR0((ft ? payLateBaseFT(e, ym, cfg) : ptWage / 60) * min);\n  if (!ft) return payRoundLast_(ptWage * min / 60);\n  return payRoundLast_(payLateNumFT_(e, ym) * min / (payCfgPos_(cfg, 'late_div_days') * payCfgPos_(cfg, 'late_div_hours') * 60));\n}\n",
"function payLateBaseFT(e, ym, cfg) {\n  // 職務加給（job_allow，2026-12-02）比照職能：跟職能先加在一起再進基數。十進位精確相加（payDecAdd_）：1,024.07＋(−1,022.57)＝1.5、0＋0.4999999＝0.4999999（Codex 第一、二輪擋項 4／5）；職務 0 時原值不動\n  const m = payNum(e.base) + (payNum(e.job_allow) ? payDecAdd_(payNum(e.skill_allow), payNum(e.job_allow)) : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow)\n    + (String(ym) >= PAY_LATE_ATTEND_FROM ? payNum(e.attend_cap) : 0);\n  return m / payCfgPos_(cfg, 'late_div_days') / payCfgPos_(cfg, 'late_div_hours') / 60;\n}\n"
],
[
"function payRoundLast_(v) { return Math.round(payNum(v) + 1e-9); }\n/* 剛好 x.5 元照四捨五入進位、特休折算時數不先取一位（2026-12-23 全系統驗證 PAY-1，主管照推薦）。2026-12 薪資起；\n *   2026-11 以前（已發薪、已鎖定）的月份逐欄不變——解鎖重算也照舊，不會多出 1 元差額。\n *   ① 加班、例假、國定假日、選舉假加發（payOtDailyItems 那幾列）：每一列各自用 payRoundLast_ 取整（各明細分開取整的規則不變）。\n *      原本 (2×1.34＋4×1.67)×30,500÷240＝1,189.5 在浮點數裡是 1,189.4999…，Math.round 給 1,189。\n *   ② 遲到、早退按分鐘扣：月工資基數 × 分鐘數 ÷（30×8×60）先乘後除，再用 payRoundLast_（37,000×36÷14,400＝92.5 → 93）。\n *      單價欄照舊顯示每分鐘費率取兩位。\n *   ③ 特休未休折算（週年結算、離職結算兩條路）：時數用沒取整的剩餘時數（取到兩位）乘時薪；畫面的 used_h／left_h 照舊一位。\n *   改這個月份＝改一行。 */\nvar PAY_HALFUP_FROM = '2026-12';\nfunction payHalfUpOn_(ym) { return String(ym) >= PAY_HALFUP_FROM; }\n/** 特休未休折算金額（第 4 項）。rawRate＝沒有取整的時薪；舊月份照舊用取到 2 位的時薪乘。 */\n",
"function payRoundLast_(v) { return Math.round(payNum(v) + 1e-9); }\n/** 特休未休折算金額（第 4 項）。rawRate＝沒有取整的時薪；舊月份照舊用取到 2 位的時薪乘。 */\n"
],
[
"  }\n  // 加班類每一列的金額（PAY_HALFUP_FROM 起剛好 x.5 元照規則進位；之前月份原值交給 push 的 Math.round，逐位元不變）\n  const otAmt = function (a) { return payHalfUpOn_(ym) ? payRoundLast_(a) : a; };\n  // 加班費新算法（2026-11 起）：有逐日資料（att.daily）才走逐日判斷；沒有的呼叫端（舊月份、單元測試）照舊\n",
"  }\n  // 加班費新算法（2026-11 起）：有逐日資料（att.daily）才走逐日判斷；沒有的呼叫端（舊月份、單元測試）照舊\n"
],
[
"      otPaid = otS.ot_month_h;\n      payOtDailyItems(otS, true, MW, 0, function (k, l, q, r, a, m) { push(earn, k, l, q, r, otAmt(a), m); });\n    } else {\n",
"      otPaid = otS.ot_month_h;\n      payOtDailyItems(otS, true, MW, 0, function (k, l, q, r, a, m) { push(earn, k, l, q, r, a, m); });\n    } else {\n"
],
[
"    const holH = payR2(Math.min(payNum(att.holiday_h), payNum(att.hours)));\n    if (holH > 0) push(earn, 'holiday_double', '國定假日加倍', holH, w, otAmt(holH * w));\n    if (daily) {\n",
"    const holH = payR2(Math.min(payNum(att.holiday_h), payNum(att.hours)));\n    if (holH > 0) push(earn, 'holiday_double', '國定假日加倍', holH, w, holH * w);\n    if (daily) {\n"
],
[
"        const r = payNum(x.rate) || w;\n        push(earn, 'holiday_double', '國定假日加倍（支援' + String(x.name || x.code || '') + '）', x.hours, r, otAmt(x.hours * r));\n      });\n",
"        const r = payNum(x.rate) || w;\n        push(earn, 'holiday_double', '國定假日加倍（支援' + String(x.name || x.code || '') + '）', x.hours, r, x.hours * r);\n      });\n"
],
[
"      const elecH = elecStop ? 0 : payR2(Math.min(elecWant, Math.max(0, payNum(att.hours) - holH)));\n      if (elecH > 0) push(earn, 'holiday_double', PAY_ELEC_LABEL, elecH, w, otAmt(elecH * w));\n      let elecSupStopped = 0;   // 因手填衝突沒發的支援選舉日時數（提醒用）\n",
"      const elecH = elecStop ? 0 : payR2(Math.min(elecWant, Math.max(0, payNum(att.hours) - holH)));\n      if (elecH > 0) push(earn, 'holiday_double', PAY_ELEC_LABEL, elecH, w, elecH * w);\n      let elecSupStopped = 0;   // 因手填衝突沒發的支援選舉日時數（提醒用）\n"
],
[
"        const r = payNum(x.rate) || w;\n        if (payNum(x.hours) > 0) push(earn, 'holiday_double', PAY_ELEC_LABEL + '（支援' + String(x.name || x.code || '') + '）', x.hours, r, otAmt(x.hours * r));\n        if (payNum(x.want) > payNum(x.hours) + 0.005) (ptElecSupWarn = ptElecSupWarn || []).push({ store: String(x.name || x.code || ''), want: payR2(payNum(x.want)), paid: payR2(payNum(x.hours)) });\n",
"        const r = payNum(x.rate) || w;\n        if (payNum(x.hours) > 0) push(earn, 'holiday_double', PAY_ELEC_LABEL + '（支援' + String(x.name || x.code || '') + '）', x.hours, r, x.hours * r);\n        if (payNum(x.want) > payNum(x.hours) + 0.005) (ptElecSupWarn = ptElecSupWarn || []).push({ store: String(x.name || x.code || ''), want: payR2(payNum(x.want)), paid: payR2(payNum(x.hours)) });\n"
],
[
"      otPaid = otS.ot_month_h;\n      payOtDailyItems(otS, false, 0, w, function (k, l, q, r, a, m) { push(earn, k, l, q, r, otAmt(a), m); });\n      // 計時特休（出勤認定清單 E2）：請特休的時數照有效時薪給（計時本來只按上班時數領錢）\n",
"      otPaid = otS.ot_month_h;\n      payOtDailyItems(otS, false, 0, w, function (k, l, q, r, a, m) { push(earn, k, l, q, r, a, m); });\n      // 計時特休（出勤認定清單 E2）：請特休的時數照有效時薪給（計時本來只按上班時數領錢）\n"
],
[
"      : (ft ? MW / PAY_OT_DAY_DIV / payCfgPos_(cfg, 'daily_hours') : ptWage);\n    push(earn, 'annual_payout', '特休未休折算', ah, payR2(aRaw), payAnnualPayoutAmt_(ym, ah, aRaw), payAnnualPayoutMemo_(att.annual.payout_ps));\n  }\n",
"      : (ft ? MW / PAY_OT_DAY_DIV / payCfgPos_(cfg, 'daily_hours') : ptWage);\n    push(earn, 'annual_payout', '特休未休折算', ah, payR2(aRaw), payAnnualPayoutAmt_(ym, ah, aRaw));\n  }\n"
],
[
"      : ptWage / 60;\n    const lateAmt = payLateAmt_(e, ym, cfg, ft, ptWage, lateMin);   // 2026-12 起先乘後除、x.5 進位（PAY_HALFUP_FROM）\n    if (lateAmt > 0) push(ded, 'late_deduct', '遲到不計薪', lateMin, payR2(lateBase), lateAmt);\n",
"      : ptWage / 60;\n    const lateAmt = payR0(lateBase * lateMin);\n    if (lateAmt > 0) push(ded, 'late_deduct', '遲到不計薪', lateMin, payR2(lateBase), lateAmt);\n"
],
[
"      : ptWage / 60;\n    const earlyAmt = payLateAmt_(e, ym, cfg, ft, ptWage, earlyMin);   // 同遲到\n    if (earlyAmt > 0) push(ded, 'early_deduct', '早退不計薪', earlyMin, payR2(earlyBase), earlyAmt);\n",
"      : ptWage / 60;\n    const earlyAmt = payR0(earlyBase * earlyMin);\n    if (earlyAmt > 0) push(ded, 'early_deduct', '早退不計薪', earlyMin, payR2(earlyBase), earlyAmt);\n"
],
[
"  if (otS && att.elec_sup_nodate && att.elec_sup_nodate.length) out.ot_info.elec_sup_nodate = att.elec_sup_nodate.slice();   // 被勾選、有沒有日期的手填支援（只提醒，主管 2026-11-22）\n  if (att.annual && att.annual.payout_check) out.annual_check = payAnnualCheckText_(att.annual.payout_check);   // 特休折算要人工確認（PAY-1 第 3 輪 2；沒有就不帶，回應形狀不變；不進 run 表）\n  if (otS) {\n",
"  if (otS && att.elec_sup_nodate && att.elec_sup_nodate.length) out.ot_info.elec_sup_nodate = att.elec_sup_nodate.slice();   // 被勾選、有沒有日期的手填支援（只提醒，主管 2026-11-22）\n  if (otS) {\n"
],
[
"}\n\n/** 改版前沒有年度標記、落在上一年度週年結算月（＝新年度起算月）的那筆折算，用來分辨「上一年度週年結算」與「當時月底離職、新舊年度一起結」（PAY-1 第 3 輪 2）。\n *  left_h＝上一年度現在算得出來的剩餘（取一位，同改版前寫法）；gap_h＝新年度到那個月底為止剩的（新年度額度－起算日到月底的特休，取一位）。\n *  兩種假設的時數差 G＝gap_h；分界 cut_h＝min(L＋G／2, 上一年度整年額度 full_h)——週年結算不可能超過上一年度整年額度，超過一定是連新年度一起結。\n *  r0＝工時比例（正職 1）；usedFn＝payAnnualInfo 的 usedIn。 */\nfunction payAnnualOldSplit_(e, qp, r0, settleYm, usedFn) {\n  const pq = payAnnualQuota(e.hire_date, payDayBefore(qp.ps.slice(0, 7) + '-01').slice(0, 7));\n  const full = pq && pq.days > 0 ? payR1(pq.days * 8 * r0) : 0;\n  const left = pq && pq.days > 0 ? payR1(Math.max(0, pq.days * 8 * r0 - usedFn(pq))) : 0;\n  const cut = { days: qp.days, ps: qp.ps, pe: payNextYm_(settleYm) + '-01' };\n  const gap = payR1(Math.max(0, qp.days * 8 * r0 - usedFn(cut)));\n  return { left_h: left, gap_h: gap, full_h: full, cut_h: Math.min(left + gap / 2, full) };\n}\n/**\n * 員工自助查詢：以打卡專屬連結的 key 反查 emp_id。\n",
"}\n\n/**\n * 員工自助查詢：以打卡專屬連結的 key 反查 emp_id。\n"
],
[
"  let paidIdx = null;\n  /* 已付紀錄依「特休年度」認（2026-12-23 全系統驗證 PAY-1 #2，主管照推薦）：\n     原本只比月份——非 1 號到職的人，上一個特休年度（含滿半年那期）的週年結算月＝新年度的起算月，\n     那筆上一年度的折算被當成新年度已發過，之後離職結算漏發（例：到職 2025-11-15，11 月結半年 24H 已鎖，12 月離職的 56H 發 0）。\n     ① 系統寫的紀錄：source 是 auto、memo 整段剛好是「特休年度起算日 YYYY-MM-DD（、…）」（payAnnualPayoutTags_ 只認這個格式）\n        → 寫到這個年度起算日的那筆，不管鎖在哪個月（含這個月之後的已鎖月份）都算已發（第 3 輪 1：離職日先延後鎖了、再改早，原本會重發）。\n        這個月自己那筆不算（鎖定後再試算，同改版前）。\n        人工輸入的 memo（例「2026-12-31 補發」，有日期也一樣）、手動明細（source manual，就算照抄系統格式）一律當成沒有年度標記，走 ②。\n     ② 沒有年度標記的紀錄（改版前已鎖、或手動明細）：月份落在這個年度內 [年度起算月, 年度最後一個月]（這個月除外）＝已發\n        （改版前只看這個月之前；第 3 輪 1 起之後的已鎖月份也算）。\n        只有一種例外——那個月剛好是上一年度的週年結算月（起算日不是 1 號、而且之前有上一年度），要分辨那筆是「上一年度的週年結算」\n        還是「當時月底離職、新舊年度一起結」（payAnnualOldSplit_，第 3 輪 2）：\n          · 那個月的鎖定列在職比例不足一個月＝當時就是離職月 → 離職結算，算新年度已發；\n          · 比例是 1：拿那筆時數跟兩種假設比——週年結算≈上一年度現在算的剩餘（L），月底離職≈L＋新年度到那個月底剩的（G）。\n            超過 L＋G／2（或超過上一年度整年額度——週年結算不可能比它多）才當成離職結算（算已發）；其餘當成週年結算、照發新年度。\n            判錯要有人在鎖定後改了請假紀錄超過 G／2，而且判錯的金額不會超過 G 小時（新年度現在剩的 ≤ G）。\n     ③ 會計看得到的提醒（payout_check，payCalcOne 轉成 annual_check 文字）：沒有年度標記的紀錄讓這次不發（legacy_unpaid）、\n        或被當成週年結算但時數比上一年度現在算的剩餘多（legacy_paid，可能當時已一起發過）。\n     1 號到職：上一年度的結算月在起算月之前，本來就不在範圍內，金額行為不變（之後的已鎖月份也算已發＝第 3 輪 1）。 */\n  function paidBefore(e, qp, ratio, firstPs, usedFn, ft) {\n    if (!paidIdx) {\n",
"  let paidIdx = null;\n  function paidBefore(empId, fromYm) {\n    if (!paidIdx) {\n"
],
[
"        const fin = {};\n        payRead('run').forEach(function (r) { if (String(r.status) === 'final') fin[String(r.ym) + '|' + payStore(r.store) + '|' + String(r.emp_id)] = r; });\n        payRead('item').forEach(function (i) {\n",
"        const fin = {};\n        payRead('run').forEach(function (r) { if (String(r.status) === 'final') fin[String(r.ym) + '|' + payStore(r.store) + '|' + String(r.emp_id)] = true; });\n        payRead('item').forEach(function (i) {\n"
],
[
"          if (String(i.item_key) !== 'annual_payout' || !(payNum(i.amount) > 0)) return;\n          const run = fin[String(i.ym) + '|' + payStore(i.store) + '|' + String(i.emp_id)];\n          if (!run) return;\n          const rr = (run.ratio === '' || run.ratio == null) ? null : payNum(run.ratio);\n          (paidIdx[String(i.emp_id)] = paidIdx[String(i.emp_id)] || []).push({ ym: String(i.ym),\n            tags: String(i.source) === 'manual' ? [] : payAnnualPayoutTags_(i.memo), qty: payNum(i.qty),\n            partial: rr !== null && rr > 0 && rr < 1 - 1e-9 });   // 那個月在職比例不足一個月＝當時是離職月\n        });\n",
"          if (String(i.item_key) !== 'annual_payout' || !(payNum(i.amount) > 0)) return;\n          if (!fin[String(i.ym) + '|' + payStore(i.store) + '|' + String(i.emp_id)]) return;\n          (paidIdx[String(i.emp_id)] = paidIdx[String(i.emp_id)] || []).push(String(i.ym));\n        });\n"
],
[
"    }\n    const fromYm = qp.ps.slice(0, 7), endYm = payDayBefore(qp.pe).slice(0, 7);\n    // 上一年度的週年結算月＝起算日前一天所在的月份；起算日不是 1 號時就是起算月本身\n    const prevSettleYm = (firstPs && qp.ps !== firstPs && qp.ps.slice(8, 10) !== '01') ? payDayBefore(qp.ps).slice(0, 7) : '';\n    let tagYm = '', oldYm = '', check = null, split = null;\n    (paidIdx[String(e.emp_id)] || []).forEach(function (x) {\n      if (x.ym === String(ym)) return;\n      if (x.tags.length) { if (x.tags.indexOf(qp.ps) >= 0 && x.ym > tagYm) tagYm = x.ym; return; }\n      if (!(x.ym >= fromYm && x.ym <= endYm)) return;\n      if (prevSettleYm && x.ym === prevSettleYm && !x.partial) {\n        if (!split) split = payAnnualOldSplit_(e, qp, ft ? 1 : (payNum(payPtAnnualRatio(runRows, e.emp_id, x.ym)) || ratio), prevSettleYm, usedFn);\n        if (!(x.qty > split.cut_h + 0.05)) {   // 當成上一年度的週年結算：新年度沒發\n          if (x.qty > split.left_h + 0.05 && !check) check = { kind: 'legacy_paid', ym: x.ym, qty: payR2(x.qty), left_h: split.left_h };\n          return;\n        }\n      }\n      if (x.ym > oldYm) oldYm = x.ym;\n    });\n    if (tagYm) return { ym: tagYm > oldYm ? tagYm : oldYm, check: null };\n    if (oldYm) return { ym: oldYm, check: { kind: 'legacy_unpaid', ym: oldYm } };\n    return { ym: '', check: check };\n  }\n",
"    }\n    return (paidIdx[String(empId)] || []).filter(function (m) { return m >= fromYm && m < String(ym); }).sort().pop() || '';\n  }\n"
],
[
"        if (!qp.ps || (m + '-31') < qp.ps || (m + '-01') >= qp.pe) return;\n        /* 「僅 support」列（hours_manual='0'，只帶跨店支援，本店時數與假別照打卡歸集）不算手動月份（PAY-1 #3，2026-12-23）：\n           原本會把那個月請假表的特休整批略過（已休 8H 變 0H、多發折算）。跟 payLeaveUsedBefore／payLeaveFlatRows 同一套、同一個起算月。 */\n        if (payLeaveDedupOn_(ym) && payInputSupportOnly_(r)) return;\n        if (payInputFw_(r) && payCellBlank_(r.annual_h)) return;   // 逐欄手填列沒填特休＝沿用 leave 分頁（2026-12-01）\n",
"        if (!qp.ps || (m + '-31') < qp.ps || (m + '-01') >= qp.pe) return;\n        if (payInputFw_(r) && payCellBlank_(r.annual_h)) return;   // 逐欄手填列沒填特休＝沿用 leave 分頁（2026-12-01）\n"
],
[
"    // 離職當月：q 若已是新週年期，舊週年期剩下的也要一起結；q 就是到期那一期時，照 left_h 不重複算\n    const o = out[String(e.emp_id)];\n    /* 折算時數（PAY-1 #4）：PAY_HALFUP_FROM 起用沒取整的剩餘時數（取到兩位），之前月份照舊先取一位。\n       畫面的 used_h／left_h 一律一位（顯示規則不變）；payCalcOne 用 payout_h（有就用它，沒有才用 left_h）。\n       payout_ps＝這個月折算涵蓋的特休年度起算日，payCalcOne 寫進 annual_payout 的 memo，之後 paidBefore 依年度認已付。 */\n    const hr = payHalfUpOn_(ym) ? payR2 : payR1;\n    const pb = (leavingNow && q.ps) ? paidBefore(e, q, ratio, firstPs, usedIn, ft) : null;\n    const paidYm = pb ? pb.ym : '';   // d1：這個特休年度的折算已在別的鎖定月份發過\n    if (settleNow && (!leavingNow || settle.ps !== q.ps)) {\n      const withNew = leavingNow && !paidYm;\n      o.payout_h = hr(Math.max(0, settle.days * 8 * ratio - usedIn(settle)) + (withNew ? Math.max(0, quotaH - used) : 0));\n      o.payout_ps = withNew ? [settle.ps, q.ps] : [settle.ps];\n    }\n    else if (paidYm) o.payout_h = 0;\n    else if (o.payout_ym === ym && q.ps) {\n      o.payout_ps = [q.ps];\n      if (payHalfUpOn_(ym)) o.payout_h = payR2(Math.max(0, quotaH - used));\n    }\n    if (paidYm) out[String(e.emp_id)].payout_paid_ym = paidYm;\n",
"    // 離職當月：q 若已是新週年期，舊週年期剩下的也要一起結；q 就是到期那一期時，照 left_h 不重複算\n    const paidYm = (leavingNow && q.ps) ? paidBefore(e.emp_id, q.ps.slice(0, 7)) : '';   // d1：這個特休年度的折算已在更早的鎖定月份發過\n    if (settleNow && (!leavingNow || settle.ps !== q.ps)) out[String(e.emp_id)].payout_h = payR1(Math.max(0, settle.days * 8 * ratio - usedIn(settle)) + (leavingNow && !paidYm ? Math.max(0, quotaH - used) : 0));\n    else if (paidYm) out[String(e.emp_id)].payout_h = 0;\n    if (paidYm) out[String(e.emp_id)].payout_paid_ym = paidYm;\n"
],
[
"    if (paidYm) out[String(e.emp_id)].payout_paid_ym = paidYm;\n    if (pb && pb.check) o.payout_check = pb.check;   // 沒有年度標記的舊紀錄參與判斷：給會計看的提醒（第 3 輪 2）\n    if (!ft) out[String(e.emp_id)].ratio = payR2(ratio);   // 計時：工時比例（畫面說明用）\n",
"    if (paidYm) out[String(e.emp_id)].payout_paid_ym = paidYm;\n    if (!ft) out[String(e.emp_id)].ratio = payR2(ratio);   // 計時：工時比例（畫面說明用）\n"
],
[
"  const annual = payAnnualInfo(ym, stMy)[String(me.emp_id)] || null;\n  if (annual) delete annual.payout_check;   // 給會計看的提醒（PAY-1 第 3 輪 2），不給同仁\n  /* 計時同仁一律不顯示假別額度（Eason 2026-09-03 定案，與「計時沒有特休」同一個政策）。\n",
"  const annual = payAnnualInfo(ym, stMy)[String(me.emp_id)] || null;\n  /* 計時同仁一律不顯示假別額度（Eason 2026-09-03 定案，與「計時沒有特休」同一個政策）。\n"
]
];
module.exports = function stripFx1223Pay1(src) {
  let s = String(src);
  if (!/PAY_HALFUP_FROM/.test(s)) return s;   // 本來就沒有
  PAIRS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-fx1223-pay1：第 ' + (i + 1) + ' 段出現 ' + n + ' 次（要剛好 1 次）');
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (/PAY_HALFUP_FROM|payHalfUpOn_|payAnnualPayoutMemo_|payLateAmt_|PAY_ANNUAL_MEMO_RE_|payAnnualOldSplit_|payAnnualCheckText_/.test(s)) throw new Error('strip-fx1223-pay1：還有沒拿掉的部分');
  return s;
};
