/* 職務加給（job_allow，PR 273）從 Payroll.gs 拿掉之後的原始碼（逐段換回 c551f67 的原句；本檔由差異自動產生，改 Payroll.gs 的職務加給要重新產生）。
 * 給「跟某個舊基準逐字相同」那幾支測試用：它們守的是別的功能沒動到金額／回應／試算表格子，
 * 職務加給本身（含「職務 0 時跟改版前逐位元組相同」）由 tests/job-allow.test.js 守，那支也驗「拿掉之後跟基準逐字相同」。
 * 每一段都要剛好出現一次，對不上就丟錯，不會靜靜放過。 */
'use strict';
const PAIRS = [
 [
  "            // 留空＝用參數設定的全店預設 yearend_months。\n            'yearend_months',\n            // 2026-12-02：職務加給（正職加項，主管原話「全部比照職能津貼」）。只能 append 在最後，不可插中間打亂既有欄位順序。\n            //   空白／0＝跟改版前完全一樣；算法每一處都跟 skill_allow 同一套（見 payCalcOne、payOtMonthWage、payLeaveFullPay_、payLateBaseFT、損益分類）。\n            'job_allow'],\n  config:  ['key','value','note','store'],",
  "            // 留空＝用參數設定的全店預設 yearend_months。\n            'yearend_months'],\n  config:  ['key','value','note','store'],"
 ],
 [
  "    sh = ss.insertSheet(name);\n    payEnsureCols_(sh, PAY_SHEETS[kind].length);   // 新分頁預設只有 26 欄（A–Z），主檔已超過\n    sh.getRange(1, 1, 1, PAY_SHEETS[kind].length).setValues([PAY_SHEETS[kind]]);",
  "    sh = ss.insertSheet(name);\n    sh.getRange(1, 1, 1, PAY_SHEETS[kind].length).setValues([PAY_SHEETS[kind]]);"
 ],
 [
  "  // 只認：跟目前快取同一次讀的那份（快取被整個換掉＝不算數）、而且是在目前這把寫鎖內讀的、這張表沒有不拿鎖的寫入者\n  const late0 = PAY_LATE_COLS_[kind] || [];   // 職務加給（2026-12-02）：後加的欄不照位置寫，照表頭名字找欄（見 payLateColPos_）\n  const raw = rc && PAY_READ_CACHE[kind] === rc.rows && rc.gen && rc.gen === PAY_IN_LOCK_ && !PAY_RAW_UNLOCKED_WRITER_[kind] && !late0.length ? rc.vals : null;\n  payInvalidate(kind);",
  "  // 只認：跟目前快取同一次讀的那份（快取被整個換掉＝不算數）、而且是在目前這把寫鎖內讀的、這張表沒有不拿鎖的寫入者\n  const raw = rc && PAY_READ_CACHE[kind] === rc.rows && rc.gen && rc.gen === PAY_IN_LOCK_ && !PAY_RAW_UNLOCKED_WRITER_[kind] ? rc.vals : null;\n  payInvalidate(kind);"
 ],
 [
  "  payInvalidate(kind);\n  const sh = paySheet(kind);\n  let cols = late0.length ? PAY_SHEETS[kind].filter(function (c) { return late0.indexOf(c) < 0; }) : PAY_SHEETS[kind], late = late0;\n  if (late0.length) {\n    // 後加的欄剛好緊接在後面（第 N+1 欄起連續，平常就是這樣）＝併進同一次寫入，跟其他分頁一樣一次套用；中間隔著別人放的欄才另外逐欄寫（payLateColsPut_）\n    const n0 = cols.length;\n    if (late0.every(function (c, i) { return payLateColPos_(sh, c, n0) === n0 + 1 + i; })) { cols = cols.concat(late0); late = []; }\n  }\n  const nc = cols.length;\n  payEnsureCols_(sh, nc);   // 新分頁格線不夠寬時先加欄（讀舊內容也要用到第 nc 欄）\n  const tmW = payTmT0_();   // 計時（PAY_TIMING）：開檔另記 open.self，這裡算讀舊內容＋設格式＋寫入",
  "  payInvalidate(kind);\n  const sh = paySheet(kind), cols = PAY_SHEETS[kind], nc = cols.length;\n  const tmW = payTmT0_();   // 計時（PAY_TIMING）：開檔另記 open.self，這裡算讀舊內容＋設格式＋寫入"
 ],
 [
  "  const undoW = paySafePut_(sh, 1, nc, h, values, before, PAY_SHEET_NAME[kind] || kind, inv);\n  const undoL = late.length ? payLateColsPut_(sh, kind, late, nc, h, rows, inv, undoW) : null;\n  payTmIo_('write.' + kind, tmW, rows.length);",
  "  const undoW = paySafePut_(sh, 1, nc, h, values, before, PAY_SHEET_NAME[kind] || kind, inv);\n  payTmIo_('write.' + kind, tmW, rows.length);"
 ],
 [
  "  payTmIo_('write.' + kind, tmW, rows.length);\n  return undoL || undoW;\n}\n/* 後加的欄（PAY_LATE_COLS_，2026-12-02 主檔 job_allow；Codex 第一輪擋項 2）：照表頭名字找欄寫，絕不蓋別人放在那裡的東西。\n *  表頭已有這個名字（第 baseN 欄之後）＝用那欄；沒有＝「表頭最後一個非空欄之後」第一個整欄全空的欄（含表頭）。 */\nvar PAY_LATE_COLS_ = { master: ['job_allow'] };\nfunction payLateColPos_(sh, name, baseN) {\n  if (typeof sh.getLastColumn !== 'function') return baseN + 1;   // 測試替身沒有這個方法＝當成緊接在後（同 payEnsureCols_ 的略過寫法）\n  const lastC = sh.getLastColumn(), lastR = sh.getLastRow();\n  const hdr = lastC > 0 ? sh.getRange(1, 1, 1, lastC).getValues()[0] : [];\n  for (let i = baseN; i < hdr.length; i++) if (String(hdr[i] == null ? '' : hdr[i]).trim() === name) return i + 1;\n  let last = -1;\n  for (let j = 0; j < hdr.length; j++) if (String(hdr[j] == null ? '' : hdr[j]).trim() !== '') last = j;\n  let p = Math.max(last + 2, baseN + 1);\n  const used = function (c) { return lastR > 0 && sh.getRange(1, c, lastR, 1).getValues().some(function (r) { return r[0] !== '' && r[0] != null; }); };\n  while (p <= lastC && used(p)) p++;\n  return p;\n}\n/** payReplaceAll 的後加欄：每欄一次 paySafePut_（只動那一欄 h 列）；任一欄失敗就把已寫的欄與主區塊（undoW）倒回去再丟錯。回整體 undo()。 */\nfunction payLateColsPut_(sh, kind, late, baseN, h, rows, inv, undoW) {\n  const undos = [undoW];\n  try {\n    late.forEach(function (c) {\n      const p = payLateColPos_(sh, c, baseN);\n      payEnsureCols_(sh, p);\n      const vals = [[c]].concat(rows.map(function (r) { return [r[c] == null ? '' : payCellSafe_(r[c])]; }));\n      const before = sh.getRange(1, p, h, 1).getValues();\n      undos.push(paySafePut_(sh, 1, 1, h, vals, before, PAY_SHEET_NAME[kind] || kind, inv, p));\n    });\n  } catch (err) {\n    let back = true;\n    for (let i = undos.length - 1; i >= 0; i--) { try { undos[i](); } catch (e2) { back = false; } }\n    if (!back) err.message = String(err.message || err) + '（前面已寫好的欄退回失敗，內容可能新舊混在一起，請立刻通知 Eason）';\n    throw err;\n  }\n  return function undo() { for (let i = undos.length - 1; i >= 0; i--) undos[i](); };\n}",
  "  payTmIo_('write.' + kind, tmW, rows.length);\n  return undoW;\n}"
 ],
 [
  "}\n/** 格線不夠 need 欄就先加欄（2026-12-02 主檔 append job_allow：格線範圍外 getRange 會丟例外，見 tests/helpers/sheets-like.js 第 17 條）。\n *  夠寬＝什麼都不做；測試替身沒有這兩個方法就略過（同 Requests.gs 加欄的寫法）。 */\nfunction payEnsureCols_(sh, need) {\n  if (!sh || typeof sh.getMaxColumns !== 'function' || typeof sh.insertColumnsAfter !== 'function') return;\n  const maxC = sh.getMaxColumns();\n  if (need > maxC) sh.insertColumnsAfter(maxC, need - maxC);\n}\n/** 安全覆寫（payReplaceAll 與各店 ot_month 共用）：從第 r0 列起 h 列 × nc 欄，一次 setValues 寫 values（不足的列、欄補空字串＝清掉）並當場送出；",
  "}\n/** 安全覆寫（payReplaceAll 與各店 ot_month 共用）：從第 r0 列起 h 列 × nc 欄，一次 setValues 寫 values（不足的列、欄補空字串＝清掉）並當場送出；"
 ],
 [
  " *  失敗就把 before 用同一招寫回再丟錯（訊息說有沒有還原成功）。成功回 undo()。onTouch：每次動到這張表時呼叫（清讀取快取用）。 */\nfunction paySafePut_(sh, r0, nc, h, values, before, label, onTouch, c0) {\n  const touch = function () { if (onTouch) onTouch(); };",
  " *  失敗就把 before 用同一招寫回再丟錯（訊息說有沒有還原成功）。成功回 undo()。onTouch：每次動到這張表時呼叫（清讀取快取用）。 */\nfunction paySafePut_(sh, r0, nc, h, values, before, label, onTouch) {\n  const touch = function () { if (onTouch) onTouch(); };"
 ],
 [
  "    }\n    sh.getRange(r0, c0 || 1, h, nc).setValues(out);\n    payFlush_();   // 排隊中的寫入在這裡送出：送出失敗也在這裡丟出來，才接得到、還原得了",
  "    }\n    sh.getRange(r0, 1, h, nc).setValues(out);\n    payFlush_();   // 排隊中的寫入在這裡送出：送出失敗也在這裡丟出來，才接得到、還原得了"
 ],
 [
  "  if (!rows.length) return;\n  const late = PAY_LATE_COLS_[kind] || [];   // 後加的欄照表頭名字寫（同 payReplaceAll）；這批都沒填就不碰那欄\n  const sh = paySheet(kind), cols = late.length ? PAY_SHEETS[kind].filter(function (c) { return late.indexOf(c) < 0; }) : PAY_SHEETS[kind];\n  const tmA = payTmT0_();   // 計時（PAY_TIMING）",
  "  if (!rows.length) return;\n  const sh = paySheet(kind), cols = PAY_SHEETS[kind];\n  const tmA = payTmT0_();   // 計時（PAY_TIMING）"
 ],
 [
  "  const tmA = payTmT0_();   // 計時（PAY_TIMING）\n  payEnsureCols_(sh, cols.length);   // 新分頁格線不夠寬時先加欄\n  payForceTextCols(sh, cols, kind);",
  "  const tmA = payTmT0_();   // 計時（PAY_TIMING）\n  payForceTextCols(sh, cols, kind);"
 ],
 [
  "  const values = rows.map(function (r) { return cols.map(function (c) { return r[c] == null ? '' : payCellSafe_(r[c]); }); });\n  const r0 = sh.getLastRow() + 1;\n  sh.getRange(r0, 1, values.length, cols.length).setValues(values);\n  late.forEach(function (c) {\n    if (!rows.some(function (r) { return r[c] != null && String(r[c]) !== ''; })) return;\n    const p = payLateColPos_(sh, c, cols.length);\n    payEnsureCols_(sh, p);\n    sh.getRange(1, p).setValue(c);\n    sh.getRange(r0, p, rows.length, 1).setValues(rows.map(function (r) { return [r[c] == null ? '' : payCellSafe_(r[c])]; }));\n  });\n  payTmIo_('append.' + kind, tmA, rows.length);",
  "  const values = rows.map(function (r) { return cols.map(function (c) { return r[c] == null ? '' : payCellSafe_(r[c]); }); });\n  sh.getRange(sh.getLastRow() + 1, 1, values.length, cols.length).setValues(values);\n  payTmIo_('append.' + kind, tmA, rows.length);"
 ],
 [
  " *  草稿裡有、現在算不到的人不算差異（主檔已改離職的人，重算會讓整列消失）。 */\n/* 職能津貼／職務加給明細的簽名（Codex 第一輪擋項 5）：兩項各自「有沒有這行、金額多少」。草稿明細（item 分頁）與重算結果（earn）用同一個函式算，\n * 合計相同但拆法不同（職能 2,000 → 職能 1,000＋職務 1,000）也算過期。 */\nfunction payAllowSig_(lines) {\n  return JSON.stringify(['skill_allow', 'job_allow'].map(function (k) {\n    const xs = (lines || []).filter(function (x) { return x && String(x.item_key) === k; });\n    return xs.length ? Math.round(xs.reduce(function (t, x) { return t + payNum(x.amount); }, 0) * 100) / 100 : null;\n  }));\n}\n/** 鎖月前：這個人的草稿明細跟重算的職能／職務明細不同＝過期。草稿這個人沒有任何明細列（舊資料、測試替身）＝不比。 */\nfunction payAllowStale_(cache, ym, st, r) {\n  if (!cache.by) {\n    cache.by = {};\n    payRead('item').forEach(function (i) {\n      if (String(i.ym) !== ym || payStore(i.store) !== st) return;\n      const k = String(i.emp_id);\n      (cache.by[k] = cache.by[k] || []).push(i);\n    });\n  }\n  const mine = cache.by[String(r.emp_id)];\n  if (!mine || !mine.length) return false;\n  return payAllowSig_(mine.filter(function (i) { return String(i.item_type) === 'earning'; })) !== payAllowSig_(r.earn);\n}\nfunction payLockStale_(body, ym, st) {",
  " *  草稿裡有、現在算不到的人不算差異（主檔已改離職的人，重算會讓整列消失）。 */\nfunction payLockStale_(body, ym, st) {"
 ],
 [
  "  };\n  const draftItems = {};   // 職務加給（Codex 第一輪擋項 5）：草稿明細（item 分頁），第一次要用才讀\n  let claim = false;   // r3：只有請款不同（不列進名單，finalize 用既有「試算後資料有改過」那句擋）",
  "  };\n  let claim = false;   // r3：只有請款不同（不列進名單，finalize 用既有「試算後資料有改過」那句擋）"
 ],
 [
  "    if (money || gate(old.ot_info) !== gate(r.ot_info)) list.push({ name: r.name, old_net: payNum(old.net), new_net: payNum(r.net), money: money });\n    else if (payAllowStale_(draftItems, ym, st, r)) list.push({ name: r.name, old_net: payNum(old.net), new_net: payNum(r.net), money: false, allow: true });\n    else {   // r9：只比請款結果；r10：逐人 2 分容差＋被支援門市累計",
  "    if (money || gate(old.ot_info) !== gate(r.ot_info)) list.push({ name: r.name, old_net: payNum(old.net), new_net: payNum(r.net), money: money });\n    else {   // r9：只比請款結果；r10：逐人 2 分容差＋被支援門市累計"
 ],
 [
  "var PAY_MASTER_AMOUNT_FIELDS_ = [['wage', '時薪'], ['base', '底薪'], ['ot_rate', '加班費率'], ['skill_allow', '職能津貼'],\n  ['job_allow', '職務加給'], ['night_allow', '夜間津貼'], ['mgr_allow', '店長津貼'], ['editor_allow', '小編津貼'], ['attend_cap', '績效獎金上限'],\n  ['meal_allow', '餐費補助/日'], ['gap_rate', '差額費率'], ['labor_ins', '勞保費'], ['health_ins', '健保費'], ['group_ins', '團保費'],",
  "var PAY_MASTER_AMOUNT_FIELDS_ = [['wage', '時薪'], ['base', '底薪'], ['ot_rate', '加班費率'], ['skill_allow', '職能津貼'],\n  ['night_allow', '夜間津貼'], ['mgr_allow', '店長津貼'], ['editor_allow', '小編津貼'], ['attend_cap', '績效獎金上限'],\n  ['meal_allow', '餐費補助/日'], ['gap_rate', '差額費率'], ['labor_ins', '勞保費'], ['health_ins', '健保費'], ['group_ins', '團保費'],"
 ],
 [
  "  ['co_pension', '公司負擔退休金'], ['yearend_months', '年終月數']];\n/* 職務加給（job_allow，2026-12-02）空白或 0＝沒有這項：主檔讀取回應不帶這個鍵，存過主檔（表頭多了這欄）之後再讀，回應仍跟改版前逐位元組相同（Codex 第一輪擋項 1）。\n * 0 也省略（不像職能 0 照回）：職能欄一直都在，回 0 是現況；職務是新欄，0 跟沒填算錢一樣，回應也要一樣，畫面那格就顯示空白。 */\nfunction payJobBlank_(v) {\n  if (v == null) return true;\n  const t = String(v).trim();\n  return t === '' || (isFinite(Number(t)) && Number(t) === 0);\n}\nfunction payMasterOut_(rows) {\n  return (rows || []).map(function (r) {\n    if (!r || !Object.prototype.hasOwnProperty.call(r, 'job_allow') || !payJobBlank_(r.job_allow)) return r;\n    const o = {};\n    Object.keys(r).forEach(function (k) { if (k !== 'job_allow') o[k] = r[k]; });\n    return o;\n  });\n}\nfunction payMasterAmountBad_(rows) {",
  "  ['co_pension', '公司負擔退休金'], ['yearend_months', '年終月數']];\nfunction payMasterAmountBad_(rows) {"
 ],
 [
  "function payLateBaseFT(e, ym, cfg) {\n  // 職務加給（job_allow，2026-12-02）比照職能：跟職能先加在一起再進基數。十進位安全加法（取到小數 6 位）：1,024.07＋(−1,022.57) 要得 1.5 不是 1.4999…（Codex 第一輪擋項 4）；職務 0 時原值不動\n  const m = payNum(e.base) + (payNum(e.job_allow) ? Math.round((payNum(e.skill_allow) + payNum(e.job_allow)) * 1e6) / 1e6 : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow)\n    + (String(ym) >= PAY_LATE_ATTEND_FROM ? payNum(e.attend_cap) : 0);",
  "function payLateBaseFT(e, ym, cfg) {\n  const m = payNum(e.base) + payNum(e.skill_allow) + payNum(e.night_allow) + payNum(e.mgr_allow)\n    + (String(ym) >= PAY_LATE_ATTEND_FROM ? payNum(e.attend_cap) : 0);"
 ],
 [
  "  const meal = payCfgNum(cfg, 'ot_meal_fixed', PAY_OT_MEAL_FIXED);\n  return payNum(e.base) + (payNum(e.job_allow) ? Math.round((payNum(e.skill_allow) + payNum(e.job_allow)) * 1e6) / 1e6 : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow) +   // 職務加給比照職能（2026-12-02）\n         payNum(e.editor_allow) + payNum(e.attend_cap) + meal;",
  "  const meal = payCfgNum(cfg, 'ot_meal_fixed', PAY_OT_MEAL_FIXED);\n  return payNum(e.base) + payNum(e.skill_allow) + payNum(e.night_allow) + payNum(e.mgr_allow) +\n         payNum(e.editor_allow) + payNum(e.attend_cap) + meal;"
 ],
 [
  "function payLeaveFullPay_(e) {\n  return payNum(e.base) + (payNum(e.job_allow) ? Math.round((payNum(e.skill_allow) + payNum(e.job_allow)) * 1e6) / 1e6 : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow) + payNum(e.attend_cap);\n}",
  "function payLeaveFullPay_(e) {\n  return payNum(e.base) + payNum(e.skill_allow) + payNum(e.night_allow) + payNum(e.mgr_allow) + payNum(e.attend_cap);\n}"
 ],
 [
  "  if (payNum(e.skill_allow))  push(earn, 'skill_allow', '職能津貼', null, null, payNum(e.skill_allow) * pr);\n  /* 職務加給（2026-12-02，主管「全部比照職能津貼」）：獨立一行、正職照在職比例折算。\n     金額＝（職能＋職務）折算後取整 − 職能折算後取整：兩行加起來一定等於「職能多 X」那一行，應收、實付、損益合計逐元相同；\n     各自取整的話月中到職會差 1 元。職能那一行不變；職能是 0 時就等於職務自己折算取整。 */\n  if (payNum(e.job_allow))    push(earn, 'job_allow', '職務加給', null, null,\n    payR0(Math.round((payNum(e.skill_allow) + payNum(e.job_allow)) * 1e6) / 1e6 * pr) - payR0(payNum(e.skill_allow) * pr));\n  if (payNum(e.night_allow))  push(earn, 'night_allow', '夜間津貼', null, null, payNum(e.night_allow) * pr);",
  "  if (payNum(e.skill_allow))  push(earn, 'skill_allow', '職能津貼', null, null, payNum(e.skill_allow) * pr);\n  if (payNum(e.night_allow))  push(earn, 'night_allow', '夜間津貼', null, null, payNum(e.night_allow) * pr);"
 ],
 [
  "function payMergeScheduleMaster(existing, schedEmployees, nameToEmp) {\n  const GAP = { editor_allow: 0, job_allow: 0, labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, leave_date: '', active: 'true' };\n  const byId = {};",
  "function payMergeScheduleMaster(existing, schedEmployees, nameToEmp) {\n  const GAP = { editor_allow: 0, labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, leave_date: '', active: 'true' };\n  const byId = {};"
 ],
 [
  "  const out = { ok: true, store: stG,\n           master: payMasterOut_(payRead('master').filter(function (m) { return payStore(m.store) === stG; })),\n           config: payConfig(stG), config_src: payConfigSource(stG),",
  "  const out = { ok: true, store: stG,\n           master: payRead('master').filter(function (m) { return payStore(m.store) === stG; }),\n           config: payConfig(stG), config_src: payConfigSource(stG),"
 ],
 [
  "  const mine = body.master.map(function (m) { m.updated_at = now; m.store = payStore(m.store || stMs); return m; });\n  /* 職務加給（Codex 第一輪擋項 3）：送來的列「沒有 job_allow 這個鍵」＝保留試算表現有值（舊畫面、或讀取時空白被省略）；有鍵（含空字串）＝照送來的存。\n     鎖內重讀再對（同工號＋同店），別台剛存的值不會被舊分頁洗掉。 */\n  const hasJob = function (m) { return Object.prototype.hasOwnProperty.call(m, 'job_allow'); };\n  if (!payWriteLocked_(['master'], function () {\n    const cur = payRead('master');\n    if (mine.some(function (m) { return !hasJob(m); })) {\n      const old = {};\n      cur.forEach(function (r) { const k = payStore(r.store) + '|' + String(r.emp_id).trim(); if (!(k in old) && hasJob(r)) old[k] = r.job_allow; });\n      mine.forEach(function (m) { const k = payStore(m.store) + '|' + String(m.emp_id).trim(); if (!hasJob(m) && (k in old)) m.job_allow = old[k]; });\n    }\n    payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));\n  })) return PAY_BUSY_;\n  return { ok: true, count: mine.length, store: stMs };",
  "  const mine = body.master.map(function (m) { m.updated_at = now; m.store = payStore(m.store || stMs); return m; });\n  if (!payReplaceKeep_('master', function (m) { return payStore(m.store) !== stMs; }, mine)) return PAY_BUSY_;\n  return { ok: true, count: mine.length, store: stMs };"
 ],
 [
  "  const inputs = FW ? payInputsBase(ym, st, CUT || undefined, { punch: true }) : (CUT ? payInputsBase(ym, st, CUT) : payInputsBase(ym, st));\n  const master = payMasterOut_(payRead('master').filter(function (m) { return payStore(m.store) === st; }));\n  const res = { ok: true, ym: ym, store: st, inputs: inputs, master: master };",
  "  const inputs = FW ? payInputsBase(ym, st, CUT || undefined, { punch: true }) : (CUT ? payInputsBase(ym, st, CUT) : payInputsBase(ym, st));\n  const master = payRead('master').filter(function (m) { return payStore(m.store) === st; });\n  const res = { ok: true, ym: ym, store: st, inputs: inputs, master: master };"
 ],
 [
  "        if (x.is_new) return x.name + '：草稿沒有這個人';\n        return x.name + '：' + (x.money ? '實付 ' + x.old_net + ' → ' + x.new_net : x.allow ? '職能津貼／職務加給明細不同' : '加班單或補休檢查結果不同');\n      }).join('\\n') + (stale.list.length > 30 ? '\\n…共 ' + stale.list.length + ' 人' : '') };",
  "        if (x.is_new) return x.name + '：草稿沒有這個人';\n        return x.name + '：' + (x.money ? '實付 ' + x.old_net + ' → ' + x.new_net : '加班單或補休檢查結果不同');\n      }).join('\\n') + (stale.list.length > 30 ? '\\n…共 ' + stale.list.length + ' 人' : '') };"
 ],
 [
  "      if (mo > 0) {\n        var bse = payNum(mEmp.base) + (payNum(mEmp.job_allow) ? Math.round((payNum(mEmp.skill_allow) + payNum(mEmp.job_allow)) * 1e6) / 1e6 : payNum(mEmp.skill_allow)) + payNum(mEmp.night_allow) + payNum(mEmp.mgr_allow) + payNum(mEmp.attend_cap);\n        g.ye += bse * mo / 12 * pr;",
  "      if (mo > 0) {\n        var bse = payNum(mEmp.base) + payNum(mEmp.skill_allow) + payNum(mEmp.night_allow) + payNum(mEmp.mgr_allow) + payNum(mEmp.attend_cap);\n        g.ye += bse * mo / 12 * pr;"
 ],
 [
  "      else if (k === 'attend_bonus') g.attend += a;\n      else if (k === 'night_allow' || k === 'skill_allow' || k === 'job_allow') g.allow += a;   // 職務加給跟職能同科目（2026-12-02）\n      else if (k === 'mgr_allow') g.mgr += a;",
  "      else if (k === 'attend_bonus') g.attend += a;\n      else if (k === 'night_allow' || k === 'skill_allow') g.allow += a;\n      else if (k === 'mgr_allow') g.mgr += a;"
 ]
];
module.exports = function stripJobAllow(src) {
  let s = src;
  PAIRS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-job-allow：第 ' + (i + 1) + ' 段應該剛好出現 1 次，實際 ' + n + ' 次');
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (/job_allow/.test(s)) throw new Error('strip-job-allow：拿完還有 job_allow');
  return s;
};
