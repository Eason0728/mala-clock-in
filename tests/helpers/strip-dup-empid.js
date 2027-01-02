/* 同店同工號給了另一個人：薪資端擋（2027-01-02，包 1）從 Payroll.gs 拿掉之後的原始碼（＝改動前：主線 b813181）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-custom-carry、strip-fx1223-pay1 開頭先套這個，每條 strip 鏈都會先拿掉），
 * 以及 tests/dup-empid-equiv.test.js 的新舊對照。本改動的行為由 tests/dup-empid-gate.test.js 守。
 * 新增的函式用 BEGIN／END 標記整段切；其他每一處［新寫法, 舊寫法］要剛好出現一次；一處都沒有＝原樣回傳；只剩一部分就丟錯。 */
'use strict';
const BEGIN = '/* ═══════════════════ 同店同工號給了另一個人：薪資端擋（2027-01-02）BEGIN';
const END = '/* ═══════════════════ 同店同工號給了另一個人：薪資端擋 END ═══════════════════ */\n\n';
const PAIRS = [
  ["  let add = pick(payRead('master'));\n" +
    "  if (!add.length) return { ok: true, added: 0, names: [] };\n" +
    "  let rejBs = null;\n" +
    "  try {\n" +
    "    if (!payWriteLocked_(PAY_EMP_HIST_KINDS_, function () {\n" +
    "      payEmpClockForget_(stBs);   // 名冊、核定、編號前綴都在鎖內重讀：要加誰、編號是誰的，看的是同一份現在的資料\n" +
    "      const clockBs = payEmpClockOf_(stBs);\n" +
    "      if (!clockBs || clockBs.ok === false) { rejBs = clockBs || { ok: false, error: 'no_clock', message: '門市 ' + stBs + ' 的打卡試算表設定剛被改掉，這次沒有帶入，請重新載入後再試' }; return; }\n" +
    "      roster = clockBs.roster; prefix = prefixBs();\n" +
    "      const curBs = payRead('master');\n" +
    "      add = pick(curBs);\n" +
    "      if (!add.length) return;\n" +
    "      const keyBs = function (m) { return payStore(m.store) + '|' + String(m.emp_id).trim(); };\n" +
    "      const dupBs = payDupEmp_(curBs.concat(add)).filter(function (x) { return add.some(function (m) { return keyBs(m) === x.key; }); });   // 名冊自己有兩列同編號、編號空白\n" +
    "      if (dupBs.length) { rejBs = payDupEmpErr_(dupBs, true); return; }\n" +
    "      const usedBs = payEmpReused_(add, curBs, stBs, (function (o) { o[stBs] = clockBs; return o; })({}), body.confirm_rename);   // 看鎖內最後真的要加的那幾位\n" +
    "      if (usedBs.err) { rejBs = usedBs.err; return; }\n" +
    "      if (usedBs.block.length) { rejBs = payEmpReusedErr_(usedBs.block); return; }   // 編號是別人用過的 → 整批不帶入\n" +
    "      if (usedBs.ask.length && !usedBs.confirmed) { rejBs = { ok: false, error: 'rename_confirm', list: usedBs.ask, sig: usedBs.sig, message: payRenameAskMsg_(usedBs.ask) }; return; }\n" +
    "      if (usedBs.ask.length) payAppend('audit', payRenameAudit_(usedBs.ask, nowTaipeiIso(), stBs, body.operator));   // 追加沒有倒回的寫法：先記確認、再加人（寧可多一筆確認，不要加了人沒有紀錄）\n" +
    "      payAppend('master', add);\n" +
    "    })) return PAY_BUSY_;\n" +
    "  } catch (err) {\n" +
    "    if (err && err.pay_code) return { ok: false, error: err.pay_code, message: String(err.message || err) };\n" +
    "    throw err;\n" +
    "  }\n" +
    "  if (rejBs) return rejBs;\n",
   "  let add = pick(payRead('master'));\n" +
    "  if (!add.length) return { ok: true, added: 0, names: [] };\n" +
    "  if (!payWriteLocked_(['master'], function () {\n" +
    "    add = pick(payRead('master'));\n" +
    "    if (add.length) payAppend('master', add);\n" +
    "  })) return PAY_BUSY_;\n"],
  // 從打卡名冊建立：名冊、編號前綴進鎖後要換成重讀的那份
  ["  let roster = payClockRead(stBs, 'roster');\n" +
    "  const prefixBs = function () { const r = payStoreRow(stBs); return r ? String(r.emp_prefix || '') : ''; };\n" +
    "  let prefix = prefixBs();\n",
   "  const roster = payClockRead(stBs, 'roster');\n" +
    "  const prefix = (function () { const r = payStoreRow(stBs); return r ? String(r.emp_prefix || '') : ''; })();\n"],
  ["  let rejJob = null;\n" +
    "  try {\n" +
    "    if (!payWriteLocked_(PAY_EMP_HIST_KINDS_, function () {\n" +
    "      const key = function (r) { return payStore(r.store) + '|' + String(r.emp_id).trim(); };\n" +
    "      const cur = payDupPick_(payRead('master'), mine, key);   // 表上已經有兩列同編號、這次只送其中一位：先認出是哪一列（平常原樣）\n",
   "  let rejJob = null;\n" +
    "  try {\n" +
    "    if (!payWriteLocked_(['master'], function () {\n" +
    "      const cur = payRead('master');\n" +
    "      const key = function (r) { return payStore(r.store) + '|' + String(r.emp_id).trim(); };\n"],
  ["      const dupE = payDupEmp_(cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine)).filter(function (x) { return mine.some(function (m) { return key(m) === x.key; }); });\n" +
    "      if (dupE.length) { rejJob = payDupEmpErr_(dupE, true); return; }   // 存進去會變成同店同工號兩列：不存\n" +
    "      const reu = payEmpReused_(mine, cur, stMs, {}, body.confirm_rename);   // 換人沿用舊工號／只改姓名（題 1、題 2）；有新編號才讀那家店的打卡端，而且在這把鎖裡讀\n" +
    "      if (reu.err) { rejJob = reu.err; return; }\n" +
    "      if (reu.block.length) { rejJob = payEmpReusedErr_(reu.block); return; }\n" +
    "      const hst = payHdepStale_(mine, curBy, key);",
   "      const hst = payHdepStale_(mine, curBy, key);"],
  ["      if (reu.ask.length && !reu.confirmed) { rejJob = { ok: false, error: 'rename_confirm', list: reu.ask, sig: reu.sig, message: payRenameAskMsg_(reu.ask) }; return; }   // 放最後：其他檢查都過了才問\n" +
    "      const undoMs = payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));\n" +
    "      if (reu.ask.length) payRenameLog_(reu.ask, undoMs, now, stMs, body.operator);\n",
   "      payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));\n"],
  // 同一份名單裡同一個編號有好幾筆 → 都不帶入
  ["  const pid = function (p) { const x = String(p && p.emp_id != null ? p.emp_id : '').trim(); return x && pre && x.indexOf(pre) !== 0 ? pre + x : x; };   // 有沒有帶店別前綴算同一個編號（同 keyOf）\n" +
    "  const sameId = Object.create(null);   // 這份同仁名單裡，同一個編號有哪幾筆（不分在職、離職）\n" +
    "  staff.forEach(function (p) { const k = pid(p); if (k) (sameId[k] = sameId[k] || []).push(String(p.name == null ? '' : p.name).trim() || '（沒有姓名）'); });\n" +
    "  function addNew(p, id, nm, hire, last) {\n" +
    "    const why = [], two = sameId[pid(p)];\n" +
    "    if (two.length > 1) why.push('同仁名單裡有 ' + two.length + ' 筆都是編號 ' + id + '（' + two.join('、') + '）：換人請給新工號，同一個人請只留一筆');   // 每一筆都不帶入（2027-01-02）\n",
   "  function addNew(p, id, nm, hire, last) {\n" +
    "    const why = [];\n"],
  ["    if (!why.length) {   // 前面都過了才查（要多讀幾張表）：這個編號在本店留下的東西是誰的（跟存主檔同一支 payEmpHist_；到職月當月的也算，同一個月也可能換人）\n" +
    "      const h = o.hist(id, nm, String(p.emp_no == null ? '' : p.emp_no).trim());\n" +
    "      if (h.err) why.push(h.err);\n" +
    "      else if (h.both) why.push(payEmpBothMsg_(id, nm, h.both));\n" +
    "      else if (h.other) why.push('編號 ' + id + ' 在本店的' + ({ run: '薪資紀錄', leave: '假別登記', clock: '打卡名冊', approved: '打卡核定' })[h.from] + '是「' + h.other + '」的，換人請給新工號。' + payEmpClockTip_(id));   // 走到這裡名冊上一定已經是這個人（上面對過姓名）\n" +
    "      else if (h.xmap.length) why.push('打卡對照裡編號 ' + id + ' 是' + h.xmap.map(payEmpXmapTxt_).join('、') + '，這位的同仁工號是 ' + (p.emp_no || '（空白）') + '：換人請給新工號；同一個人、或對照剛改過，請先確認管理系統的打卡對照，再按「帶入」');\n" +
    "      else if (h.anon) why.push('編號 ' + id + ' 已經有工時、獎金或加扣資料、查不到是誰的，請確認是不是同一個人（換人請給新工號；同一個人請按「帶入」）');\n" +
    "    }\n", ""],
  ["    const clk = typeof o.clock === 'function' ? o.clock() : o.clock;   // 鎖內＝要加人時才重讀名冊\n" +
    "    if (clk) {\n" +
    "      const c = clk[id];\n",
   "    if (o.clock) {\n" +
    "      const c = o.clock[id];\n"],
  ["  let prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();\n" +
    "  const clockBy = function (rows) { const by = {}; rows.forEach(function (r) { const k = String(r && r.emp_id != null ? r.emp_id : '').trim(); if (k) by[k] = r; }); return by; };\n" +
    "  let clock = null;\n",
   "  const prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();\n" +
    "  let clock = null;\n"],
  ["    clock = clockBy(rows);\n",
   "    clock = {};\n" +
    "    rows.forEach(function (r) { const k = String(r && r.emp_id != null ? r.emp_id : '').trim(); if (k) clock[k] = r; });\n"],
  ["  let clockSy;   // 認人要看的打卡端：真的要加人時才讀；進寫鎖後（freshSy）重讀一次\n" +
    "  const clockOfSy = function () { if (clockSy === undefined) clockSy = payEmpClockOf_(st); return clockSy; };\n" +
    "  const hist = function (id, nm, no) {\n" +
    "    const c = clockOfSy(), bad = { err: '讀不到本店的打卡名冊、核定或薪資資料，這次沒辦法確認編號有沒有別人用過' };\n" +
    "    if (c && c.ok === false) return bad;\n" +
    "    try { return payEmpHist_(st, id, nm, c, no); } catch (e) { return bad; }\n" +
    "  };\n" +
    "  const freshSy = function () {   // 鎖外讀的名冊、核定、編號前綴都不用了；只有停用、改離職日的那次不會去讀打卡端\n" +
    "    payEmpClockForget_(st);\n" +
    "    prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();\n" +
    "    clockSy = undefined;\n" +
    "    clock = function () { const c = clockOfSy(); return c && c.ok !== false ? clockBy(c.roster) : null; };   // 讀不到＝這裡不比，接著 hist 會擋\n" +
    "  };\n", ""],
  ["autoLeave: payMsyncAutoLeave_(audit, st), hist: hist });", "autoLeave: payMsyncAutoLeave_(audit, st) });"],
  // 試算寫草稿前，在同一把鎖裡再看一次名單（N7）；2026-11 以前的月份那把鎖原本不重讀主檔，這裡多讀一次
  ["  let elecChanged = false, carryChanged = false, dupStop = null;\n", "  let elecChanged = false, carryChanged = false;\n"],
  ["    } else payInvalidate('master');\n" +
    "    const dupW = payDupEmp_(payRead('master').filter(function (m) { return payInRoster_(m, st, ym); }));   // 算的這段時間名單變成兩列同編號（或編號空白）→ 不寫這份草稿（題 4）。2026-12 起上面剛重讀過主檔，不用再讀\n" +
    "    if (dupW.length) { dupStop = payDupEmpErr_(dupW); return; }\n", "    }\n"],
  ["  if (dupStop) return dupStop;\n", ""],
  ["      if (!payWriteLocked_(PAY_EMP_HIST_KINDS_, function () {\n        freshSy();\n        plan = mk();", "      if (!payWriteLocked_(['master', 'run', 'audit', 'input'], function () {\n        plan = mk();"],
  ["    if (lock) {   // 鎖外檢查之後，名單才變成兩列同編號（或編號空白）：真正寫 final 之前再看一次現在的主檔（題 4）。2026-12 起上面沿用那段剛在這把鎖裡重讀過主檔，不用再讀\n" +
    "      if (!payCarryOn_(ym)) payInvalidate('master');\n" +
    "      const dupL = payDupEmp_(payRead('master').filter(function (m) { return payInRoster_(m, stF, ym); }));\n" +
    "      if (dupL.length) { verStop = payDupEmpErr_(dupL); return; }\n" +
    "    }\n", ""],
  ["    const k = keyOf(id), row = k ? byId[k] : null;\n" +
    "    if (row && payEmpNameDiff_(row.name, nm)) {   // 主檔那一列是另一個人（或姓名寫法不同）：離職日、停用都不動（以前會清掉或填到前一位身上）\n" +
    "      const on = payMsyncOn_(row);\n" +
    "      if (state === 'active' || ((state === 'left' || state === 'disabled') && (on || (last && !payDateStr(row.leave_date) && !locked(last.slice(0, 7))))))\n" +
    "        flag('emp_reused', p, row, '編號 ' + k + ' 在薪資主檔是「' + String(row.name) + '」，同仁名單是「' + nm + '」，系統沒有處理：換人請給新工號' + (on && !payDateStr(row.leave_date) ? '；同一個人改姓名請到「員工設定」改成一致' : ''));\n" +
    "      return;\n" +
    "    }\n" +
    "    if (state === 'active') {\n",
   "    const k = keyOf(id), row = k ? byId[k] : null;\n" +
    "    if (state === 'active') {\n"],
  ["  const master = masterAll.filter(function (m) { return payInRoster_(m, st, ym); });\n" +
    "  const DUPE = payDupEmp_(master);   // 這個月名單裡同一個編號兩列：時數、獎金、明細、特休都以編號對人，兩個人會各拿到合計 → 整家店不試算（題 4）\n" +
    "  if (DUPE.length) return payDupEmpErr_(DUPE);\n" +
    "  const AM = payAsOfMode_(ym, body);",
   "  const master = masterAll.filter(function (m) { return payInRoster_(m, st, ym); });\n" +
    "  const AM = payAsOfMode_(ym, body);"],
  ["  const masterAll = payMasterLive_(payRead('master'), st, ym);\n" +
    "  const master = masterAll.filter(",
   "  const masterAll = payRead('master');\n" +
    "  const master = masterAll.filter("],
  ["  const liveM = payMasterLive_(masterM, stM, ym);\n" +
    "  const notIn = payNotInPayroll_(liveM, stM, ym, inputs, run ? run.results : null);\n" +
    "  const zeroRows = payZeroRatioRows_(liveM, stM, ym, run ? run.results : null);",
   "  const notIn = payNotInPayroll_(masterM, stM, ym, inputs, run ? run.results : null);\n" +
    "  const zeroRows = payZeroRatioRows_(masterM, stM, ym, run ? run.results : null);"],
  ["    const mstA = payRead('master'), dupA = payDupEmp_(mstA.filter(function (m) { return payInRoster_(m, stF, ym); }));   // 名單有兩列同編號（題 4）：不鎖，直接講是哪個編號、哪幾位。放在本來就要讀主檔的地方，讀表順序不變\n" +
    "    if (dupA.length) return payDupEmpErr_(dupA);\n" +
    "    const missA = payMasterAmountMissing_(payMasterLive_(mstA, stF, ym), runsA, ym, stF, ovrA);",
   "    const missA = payMasterAmountMissing_(payRead('master'), runsA, ym, stF, ovrA);"],
  ["  const mstH = lock ? payMasterLive_(payRead('master'), stF, ym) : null;\n" +
    "  if (lock) { const dupH = payDupEmp_(mstH.filter(function (m) { return payInRoster_(m, stF, ym); })); if (dupH.length) return payDupEmpErr_(dupH); }   // 2026-11 以前的月份在這裡擋（上面那道從 PAY_MSYNC_FROM 起才讀主檔）\n",
   "  const mstH = lock ? payRead('master') : null;\n"],
  ["calc.error === 'custom_bad' || calc.error === 'page_old' || calc.error === 'master_dup_emp')) return { qtr: calc };",
   "calc.error === 'custom_bad' || calc.error === 'page_old')) return { qtr: calc };"],
  ["  if (!run || run.status !== 'final') {   // 草稿月份才看、有才帶（回應形狀不變）\n" +
    "    const de = payDupEmp_(masterM.filter(function (m) { return payInRoster_(m, stM, ym); }));\n" +
    "    if (de.length) { const dr = payDupEmpErr_(de); resM.master_dup = { list: dr.list, message: dr.message }; }   // 上面的自動重算都會被擋下：把原因帶到畫面\n" +
    "    const nd = payApprovedNameDiff_(stM, ym, masterM, inputs);\n" +
    "    if (nd.length) resM.emp_name_diff = nd;   // 只提醒：這個月打卡核定的姓名跟主檔不同\n" +
    "  }\n" +
    "  if (carryRecalc) resM.carry_recalc = true;   // 這次開頁因沿用值不同重算過草稿\n",
   "  if (carryRecalc) resM.carry_recalc = true;   // 這次開頁因沿用值不同重算過草稿\n"],
  ["    if (payMonthAllFinal_(mineF, ym, stF)) return { ok: true, ym: ym, status: 'final', count: mineF.length, already: true };\n" +
    "    const dupR = payDupEmp_(mineF);   // 草稿裡同一個編號有兩列（改動前留下的、或直接改試算表）：名單也還重複＝講清楚是誰；名單已經改好＝草稿是舊的，照 stale_run 重算\n" +
    "    if (dupR.length) {\n" +
    "      const dupM = payDupEmp_(payRead('master').filter(function (m) { return payInRoster_(m, stF, ym); }));\n" +
    "      return dupM.length ? payDupEmpErr_(dupM) : { ok: false, error: 'stale_run', list: [], message: '草稿裡同一個員工編號有兩列（' + dupR.map(payDupEmpLine_).join('；') + '），不能直接鎖定。請重新計算、確認新數字後再鎖定。' };\n" +
    "    }\n" +
    "  }\n",
   "    if (payMonthAllFinal_(mineF, ym, stF)) return { ok: true, ym: ym, status: 'final', count: mineF.length, already: true };\n" +
    "  }\n"],
  ["  if (!master.length) return { ok: false, error: 'NO_DATA', message: st + ' 沒有在職同仁主檔' };\n" +
    "  if (payDupEmp_(master).length) return { ok: false, error: 'NO_DATA', message: st + ' 薪資主檔有重複的員工編號，改好之前不估算' };   // 損益端收到非 ok 會改用比例推估\n",
   "  if (!master.length) return { ok: false, error: 'NO_DATA', message: st + ' 沒有在職同仁主檔' };\n"],
  // 加班月表：試算失敗的店沿用舊數字（payOtCarry_）＋通知多一句
  ["/** 加班月表：有店試算失敗時（例：名單兩列同編號），分頁 tab（一家店一張）上哪些人可以沿用舊數字 → {姓名去空白: 'old'|'part'|'same'}（2027-01-02）。\n" +
    " *  分頁以姓名認人、時數是同名各店合計（拆不出各店），所以先分清楚這張分頁是哪一種（calc＝這次有算的店）：\n" +
    " *   'old'＝他只在失敗的店；\n" +
    " *   'part'＝算得出來的店也有同名的，而 tab 就是他在的那家失敗的店（這次的數字少了這家店）；\n" +
    " *   'same'＝tab 算得出來，而且同名的每一列編號都相同（同一個人跨店，舊合計全是他自己的）；\n" +
    " *   其他＝tab 算得出來、同名的有不同編號（舊合計混了別人的，拆不開），或 tab 沒有他＝不在裡面：照這次算的寫，跟沒有沿用一樣。 */\n" +
    "function payOtKeep_(master, errors, yms, calc, tab) {\n" +
    "  const bad = Object.create(null), good = Object.create(null), at = Object.create(null), keep = Object.create(null);\n" +
    "  (master || []).forEach(function (m) {\n" +
    "    const nm = String(m.name || '').replace(/\\s/g, ''), st = payStore(m.store), id = String(m.emp_id == null ? '' : m.emp_id).trim();\n" +
    "    if (!nm || calc.indexOf(st) < 0 || !yms.some(function (y) { return payInRoster_(m, st, y); })) return;   // 沒有算的店（沒連打卡、停用）不會有他的時數，不能當成「算得出來」\n" +
    "    const t = errors.indexOf(st) >= 0 ? bad : good;\n" +
    "    (t[nm] = t[nm] || []).push(id);\n" +
    "    if (st === tab) at[nm] = 1;\n" +
    "  });\n" +
    "  const tabBad = errors.indexOf(tab) >= 0;\n" +
    "  Object.keys(bad).forEach(function (nm) {\n" +
    "    if (!good[nm]) keep[nm] = 'old';\n" +
    "    else if (tabBad) { if (at[nm]) keep[nm] = 'part'; }\n" +
    "    else if (good[nm].concat(bad[nm]).every(function (id) { return id && id === bad[nm][0]; })) keep[nm] = 'same';\n" +
    "  });\n" +
    "  return keep;\n" +
    "}\n" +
    "/** rows＝這次算出來的（第 0 列表頭）、before＝這張分頁的舊內容、keep＝payOtKeep_、start＝這一期起日。\n" +
    " *  這次沒有他的列＝同一期的舊列整列照抄（日期留上次成功那天，打卡端就不會把舊的「休息日」當今天的）；不然他從表上消失，打卡端就不擋了。\n" +
    " *  這次有他的列＝只會把時數往上補到舊合計，這次自己算出來的永遠不改小、不改成不擋（2027-01-02 外部審查第 2 輪 B11）：\n" +
    " *   ・這次自己就滿 46 小時＝休息日照這次的（不靠舊數字就成立）。\n" +
    " *   ・舊合計才讓他滿 46 小時＝不能再配上「今天休息日」變成還沒上班就擋（少算的那家店今天排不排班不知道，第 1 輪 B8）：\n" +
    " *     'same' 整列用這次的；'part' 時數留舊合計（失敗那家店的人不變少）、休息日寫 FALSE。 */\n" +
    "function payOtCarry_(rows, before, keep, start) {\n" +
    "  const out = rows.slice(), at = Object.create(null);\n" +
    "  out.forEach(function (r, i) { if (i) at[r[0]] = i; });\n" +
    "  (before || []).slice(1).forEach(function (r) {\n" +
    "    const nm = String(r[0] || ''), i = at[nm];\n" +
    "    if (!keep[nm] || normCellDate(r[5]) !== start) return;\n" +
    "    if (i === undefined) { at[nm] = out.length; out.push(r.slice(0, 7)); return; }\n" +
    "    const now = out[i], full = payNum(now[1]) >= PAY_OT_STOP_H;\n" +
    "    if (keep[nm] === 'old' || !(payNum(r[1]) > payNum(now[1]))) return;\n" +
    "    if (keep[nm] === 'same' && !full && payNum(r[1]) >= PAY_OT_STOP_H && now[2] === 'TRUE') return;\n" +
    "    out[i] = [nm, r[1], keep[nm] === 'part' && !full ? 'FALSE' : now[2]].concat(now.slice(3));\n" +
    "  });\n" +
    "  return out;\n" +
    "}\n", ""],
  ["  const mstO = errors.length ? payRead('master') : null, calcO = stores.map(function (s) { return payStore(s.code); });   // 有店試算失敗：那些人下面沿用分頁上的舊數字（payOtCarry_）\n", ""],
  ["      const nc = Math.max(7, lastC);\n" +
    "      const before = last && lastC ? sh.getRange(1, 1, last, nc).getValues() : [];   // 先留舊內容再設格式（設 '@' 會改變日期格讀回的樣子）\n" +
    "      const put = errors.length ? payOtCarry_(rows, before, payOtKeep_(mstO, errors, yms, calcO, payStore(s.code)), range.start) : rows;\n" +
    "      const h = Math.max(last, put.length);\n" +
    "      payEnsureRows_(sh, h);\n" +
    "      sh.getRange(1, 1, put.length, 7).setNumberFormat('@');\n" +
    "      paySafePut_(sh, 1, nc, h, put.map(function (x) { return x.map(String); }), before, 'ot_month（' + String(s.code) + '）');\n",
   "      const nc = Math.max(7, lastC), h = Math.max(last, rows.length);\n" +
    "      payEnsureRows_(sh, h);\n" +
    "      const before = last && lastC ? sh.getRange(1, 1, last, nc).getValues() : [];   // 先留舊內容再設格式（設 '@' 會改變日期格讀回的樣子）\n" +
    "      sh.getRange(1, 1, rows.length, 7).setNumberFormat('@');\n" +
    "      paySafePut_(sh, 1, nc, h, rows.map(function (x) { return x.map(String); }), before, 'ot_month（' + String(s.code) + '）');\n"],
  ["const why = ((r && (r.message || r.error)) || 'calc_failed') + (r && r.error === 'master_dup_emp' && t.ym === today.slice(0, 7) ? '。該店加班時數暫用上次成功的數字' : '');",
   "const why = (r && (r.message || r.error)) || 'calc_failed';"],
  ["r.write_errors.join('、') + (r.errors.length ? '。該店加班時數暫用上次成功的數字' : ''), ", "r.write_errors.join('、'), "],
];
module.exports = function stripDupEmpid(src) {
  let s = String(src);
  const n = [s.split(BEGIN).length - 1, s.split(END).length - 1].concat(PAIRS.map((p) => s.split(p[0]).length - 1));
  if (n.every((x) => x === 0)) return s;   // 本來就沒有
  if (!n.every((x) => x === 1)) throw new Error('strip-dup-empid：各段出現次數 ' + n.join('/') + '（要各剛好 1 次）');
  s = s.slice(0, s.indexOf(BEGIN)) + s.slice(s.indexOf(END) + END.length);
  PAIRS.forEach((p) => { s = s.replace(p[0], () => p[1]); });
  return s;
};
