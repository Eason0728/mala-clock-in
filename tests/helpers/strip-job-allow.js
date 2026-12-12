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
  "  // 只認：跟目前快取同一次讀的那份（快取被整個換掉＝不算數）、而且是在目前這把寫鎖內讀的、這張表沒有不拿鎖的寫入者\n  const late0 = PAY_LATE_COLS_[kind] || [];   // 職務加給（2026-12-02）：後加的欄不照位置寫，照表頭名字找欄（見 payLateColInfo_）\n  const raw = rc && PAY_READ_CACHE[kind] === rc.rows && rc.gen && rc.gen === PAY_IN_LOCK_ && !PAY_RAW_UNLOCKED_WRITER_[kind] && !late0.length ? rc.vals : null;\n  payInvalidate(kind);",
  "  // 只認：跟目前快取同一次讀的那份（快取被整個換掉＝不算數）、而且是在目前這把寫鎖內讀的、這張表沒有不拿鎖的寫入者\n  const raw = rc && PAY_READ_CACHE[kind] === rc.rows && rc.gen && rc.gen === PAY_IN_LOCK_ && !PAY_RAW_UNLOCKED_WRITER_[kind] ? rc.vals : null;\n  payInvalidate(kind);"
 ],
 [
  "  payInvalidate(kind);\n  const sh = paySheet(kind);\n  let cols = late0.length ? PAY_SHEETS[kind].filter(function (c) { return late0.indexOf(c) < 0; }) : PAY_SHEETS[kind], late = [];\n  const infos = {};\n  if (late0.length) {\n    // 先解析欄位、還沒寫任何東西：衝突就整個不寫（丟 pay_code 錯誤，存主檔回 master_col_conflict）；沒有這欄、這批也都沒填＝不建欄\n    const n0 = cols.length;\n    late0.forEach(function (c) {\n      const info = payLateColInfo_(sh, c, n0);\n      if (info.err) { if (payLateNeed_(null, rows, c) || /有公式|出現在前|欄都叫/.test(info.why)) throw payLateErr_(info); return; }\n      if (payLateNeed_(info, rows, c)) { infos[c] = info; late.push(c); }\n    });\n    // 後加的欄剛好緊接在後面（第 N+1 欄起連續，平常就是這樣）＝併進同一次寫入，跟其他分頁一樣一次套用；中間隔著別人放的欄才另外逐欄寫（payLateColsPut_）\n    if (late.length && late.every(function (c, i) { return infos[c].col === n0 + 1 + i; })) { cols = cols.concat(late); late = []; }\n  }\n  const nc = cols.length;\n  payEnsureCols_(sh, nc);   // 新分頁格線不夠寬時先加欄（讀舊內容也要用到第 nc 欄）\n  const tmW = payTmT0_();   // 計時（PAY_TIMING）：開檔另記 open.self，這裡算讀舊內容＋設格式＋寫入",
  "  payInvalidate(kind);\n  const sh = paySheet(kind), cols = PAY_SHEETS[kind], nc = cols.length;\n  const tmW = payTmT0_();   // 計時（PAY_TIMING）：開檔另記 open.self，這裡算讀舊內容＋設格式＋寫入"
 ],
 [
  "  const undoW = paySafePut_(sh, 1, nc, h, values, before, PAY_SHEET_NAME[kind] || kind, inv);\n  const undoL = late.length ? payLateColsPut_(sh, kind, late, nc, h, rows, inv, undoW, infos) : null;\n  payTmIo_('write.' + kind, tmW, rows.length);",
  "  const undoW = paySafePut_(sh, 1, nc, h, values, before, PAY_SHEET_NAME[kind] || kind, inv);\n  payTmIo_('write.' + kind, tmW, rows.length);"
 ],
 [
  "  payTmIo_('write.' + kind, tmW, rows.length);\n  return undoL || undoW;\n}\n/* 後加的欄（PAY_LATE_COLS_，2026-12-02 主檔 job_allow；Codex 第一、二輪）：讀寫都照表頭名字對欄，絕不蓋別人放在那裡的東西。\n *  payLateColInfo_ 是唯一的欄位解析（寫入整張、追加、存主檔前的檢查都用它）：\n *   表頭剛好一個這個名字（在前 baseN 欄之後）＝用那欄，但那欄有任何公式 → 衝突；\n *   表頭有兩個以上 → 衝突（不猜用哪一個）；\n *   表頭沒有 → 候選＝「表頭最後一個非空欄」的下一欄，那欄任何一格有值或公式 → 衝突（不往後找）。\n *  衝突回 { err: 'master_col_conflict', why }，呼叫端拒絕寫入。沒有這欄、這批也都沒填＝不建欄（跟改版前逐格相同）。 */\nvar PAY_LATE_COLS_ = { master: ['job_allow'] };\nfunction payColLetter_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }\nfunction payLateColInfo_(sh, name, baseN) {\n  if (typeof sh.getLastColumn !== 'function') return { col: baseN + 1, exists: false };   // 測試替身沒有這個方法＝當成緊接在後（同 payEnsureCols_ 的略過寫法）\n  const lastC = sh.getLastColumn(), lastR = sh.getLastRow();\n  const hdr = lastC > 0 ? sh.getRange(1, 1, 1, lastC).getValues()[0] : [];\n  const txt = function (v) { return String(v == null ? '' : v).trim(); };\n  const hits = [];\n  for (let i = 0; i < hdr.length; i++) if (txt(hdr[i]) === name) hits.push(i);\n  const used = function (c, withValues) {   // 第 c 欄（1 起）有沒有公式（withValues：或任何值）\n    if (lastR < 1 || c > lastC) return false;\n    const rg = sh.getRange(1, c, lastR, 1);\n    const f = typeof rg.getFormulas === 'function' ? rg.getFormulas() : [];\n    if (f.some(function (r) { return txt(r[0]) !== ''; })) return true;\n    return !!withValues && rg.getValues().some(function (r) { return r[0] !== '' && r[0] != null; });\n  };\n  const bad = function (why) { return { err: 'master_col_conflict', why: why }; };\n  if (hits.length > 1) return bad('表頭有 ' + hits.length + ' 欄都叫 ' + name + '（' + hits.map(function (i) { return payColLetter_(i + 1); }).join('、') + '），不知道該用哪一欄');\n  if (hits.length === 1) {\n    if (hits[0] < baseN) return bad(name + ' 出現在前 ' + baseN + ' 欄（' + payColLetter_(hits[0] + 1) + '），欄位順序被動過');\n    if (used(hits[0] + 1, false)) return bad(name + ' 那一欄（' + payColLetter_(hits[0] + 1) + '）有公式');\n    return { col: hits[0] + 1, exists: true };\n  }\n  let last = -1;\n  for (let j = 0; j < hdr.length; j++) if (txt(hdr[j]) !== '') last = j;\n  const p = Math.max(last + 2, baseN + 1);\n  if (used(p, true)) return bad('要新增的 ' + name + ' 欄（' + payColLetter_(p) + '）已經有東西');\n  return { col: p, exists: false };\n}\n/** 後加欄這次要不要寫：表頭已有這欄（照寫，含空白）或這批有人填了非空白／非 0 的值。都沒有＝不碰（不建欄）。 */\nfunction payLateNeed_(info, rows, c) {\n  return !!(info && info.exists) || (rows || []).some(function (r) { return r && !payJobBlank_(r[c]); });\n}\nfunction payLateErr_(info) {\n  const e = new Error('薪資主檔的職務加給欄位對不上，這次沒有儲存：' + info.why + '。請在試算表 payroll_master 整理表頭後再存。');\n  e.pay_code = info.err;\n  return e;\n}\n/** payReplaceAll 的後加欄：每欄一次 paySafePut_（只動那一欄 h 列）；任一欄失敗就把已寫的欄與主區塊（undoW）倒回去再丟錯。回整體 undo()。 */\nfunction payLateColsPut_(sh, kind, late, baseN, h, rows, inv, undoW, infos) {\n  const undos = [undoW];\n  try {\n    late.forEach(function (c) {\n      const p = infos[c].col;\n      payEnsureCols_(sh, p);\n      const vals = [[c]].concat(rows.map(function (r) { return [r[c] == null ? '' : payCellSafe_(r[c])]; }));\n      const before = sh.getRange(1, p, h, 1).getValues();\n      undos.push(paySafePut_(sh, 1, 1, h, vals, before, PAY_SHEET_NAME[kind] || kind, inv, p));\n    });\n  } catch (err) {\n    let back = true;\n    for (let i = undos.length - 1; i >= 0; i--) { try { undos[i](); } catch (e2) { back = false; } }\n    if (!back) err.message = String(err.message || err) + '（前面已寫好的欄退回失敗，內容可能新舊混在一起，請立刻通知 Eason）';\n    throw err;\n  }\n  return function undo() { for (let i = undos.length - 1; i >= 0; i--) undos[i](); };\n}",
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
  "  const values = rows.map(function (r) { return cols.map(function (c) { return r[c] == null ? '' : payCellSafe_(r[c]); }); });\n  late.forEach(function (c) {   // 先檢查（還沒寫任何東西）\n    if (rows.some(function (r) { return r && !payJobBlank_(r[c]); })) { const i0 = payLateColInfo_(sh, c, cols.length); if (i0.err) throw payLateErr_(i0); }\n  });\n  const r0 = sh.getLastRow() + 1;\n  sh.getRange(r0, 1, values.length, cols.length).setValues(values);\n  late.forEach(function (c) {\n    if (!rows.some(function (r) { return r && !payJobBlank_(r[c]); })) return;   // 這批都沒填＝不碰那欄\n    const info = payLateColInfo_(sh, c, cols.length);\n    if (info.err) throw payLateErr_(info);\n    const p = info.col;\n    payEnsureCols_(sh, p);\n    if (!info.exists) sh.getRange(1, p).setValue(c);\n    sh.getRange(r0, p, rows.length, 1).setValues(rows.map(function (r) { return [r[c] == null ? '' : payCellSafe_(r[c])]; }));\n  });\n  payTmIo_('append.' + kind, tmA, rows.length);",
  "  const values = rows.map(function (r) { return cols.map(function (c) { return r[c] == null ? '' : payCellSafe_(r[c]); }); });\n  sh.getRange(sh.getLastRow() + 1, 1, values.length, cols.length).setValues(values);\n  payTmIo_('append.' + kind, tmA, rows.length);"
 ],
 [
  " *  草稿裡有、現在算不到的人不算差異（主檔已改離職的人，重算會讓整列消失）。 */\n/* 職能津貼／職務加給明細的簽名（Codex 第一輪擋項 5）：兩項各自「有沒有這行、金額多少」。草稿明細（item 分頁）與重算結果（earn）用同一個函式算，\n * 合計相同但拆法不同（職能 2,000 → 職能 1,000＋職務 1,000）也算過期。 */\nfunction payAllowSig_(lines) {\n  return JSON.stringify(['skill_allow', 'job_allow'].map(function (k) {\n    const xs = (lines || []).filter(function (x) { return x && String(x.item_key) === k; });\n    return xs.length ? Math.round(xs.reduce(function (t, x) { return t + payNum(x.amount); }, 0) * 100) / 100 : null;\n  }));\n}\n/** 鎖月前：這個人的草稿明細跟重算的職能／職務明細不同＝過期。\n *  只在跟職務加給有關時才比（Codex 第二輪擋項 6）：主檔從來沒有職務加給欄＝完全不比、不多讀（跟改版前相同）；\n *  有欄時，只比「草稿有職務加給明細、重算有職務加給明細、或主檔這個人職務加給不是 0」的人。草稿這個人沒有任何明細列（舊資料）＝不比。\n *  草稿只看自動產生的明細（source＝auto；重算的 earn 也只有自動列）。 */\nfunction payJobColExists_() {\n  return payRead('master').some(function (m) { return m && Object.prototype.hasOwnProperty.call(m, 'job_allow'); });\n}\nfunction payAllowStale_(cache, ym, st, r) {\n  if (cache.on === undefined) cache.on = payJobColExists_();\n  if (!cache.on) return false;\n  if (!cache.by) {\n    cache.by = {}; cache.m = {};\n    payRead('item').forEach(function (i) {\n      if (String(i.ym) !== ym || payStore(i.store) !== st || String(i.source || 'auto') !== 'auto') return;\n      const k = String(i.emp_id);\n      (cache.by[k] = cache.by[k] || []).push(i);\n    });\n    payRead('master').forEach(function (m) { if (payStore(m.store) === st) cache.m[String(m.emp_id).trim()] = m; });\n  }\n  const mine = cache.by[String(r.emp_id)];\n  if (!mine || !mine.length) return false;\n  const draft = mine.filter(function (i) { return String(i.item_type) === 'earning'; });\n  const hasJ = function (L) { return (L || []).some(function (x) { return x && String(x.item_key) === 'job_allow'; }); };\n  const mm = cache.m[String(r.emp_id).trim()];\n  if (!hasJ(draft) && !hasJ(r.earn) && !(mm && !payJobBlank_(mm.job_allow))) return false;\n  return payAllowSig_(draft) !== payAllowSig_(r.earn);\n}\n/** 2026-10 以前的月份（鎖月前不重算比對，PAY_LOCK_RECHECK_FROM）也要擋職務加給明細過期（Codex 第二輪擋項 7）：\n *  主檔有職務加給欄才做——重算一次（不寫入）、只比職能／職務明細；沒有欄＝什麼都不做（跟改版前相同）。 */\nfunction payAllowOnlyStale_(body, ym, st) {\n  if (!payJobColExists_()) return { list: [] };\n  const runs = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === st; });\n  if (!runs.length) return { list: [] };\n  let calc;\n  try { calc = handlePayrollCalc(Object.assign({}, body, { ym: ym, store: st, dry_run: true, inputs: body.inputs || {} })); }\n  catch (err) { return { error: String((err && err.message) || err) }; }\n  if (!calc || !calc.ok) return { error: String((calc && (calc.message || calc.error)) || 'calc_failed') };\n  const byId = {}, cache = {}, list = [];\n  runs.forEach(function (r) { byId[String(r.emp_id)] = r; });\n  (calc.results || []).forEach(function (r) {\n    const old = byId[String(r.emp_id)];\n    if (old && payAllowStale_(cache, ym, st, r)) list.push({ name: r.name, old_net: payNum(old.net), new_net: payNum(r.net), money: false, allow: true });\n  });\n  return { list: list };\n}\nfunction payLockStale_(body, ym, st) {",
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
  " * 其他字串（\"1,5\"、\"8H\"、\"abc\"）照舊 parseFloat，行為不變。數字直接回傳（熱路徑不多做事）。 */\n/* 十進位精確相加（職務加給，Codex 第二輪擋項 5）：照兩個數字的十進位寫法（String(x)＝能還原成同一個數字的最短寫法）\n * 依小數位數放大成整數（BigInt）相加，再轉回數字；不預先取到固定位數。0＋0.4999999＝0.4999999；1024.07＋(−1022.57)＝1.5。 */\nfunction payDecParse_(x) {\n  const m = /^(-?)(\\d+)(?:\\.(\\d+))?(?:e([+-]?\\d+))?$/i.exec(String(x));\n  if (!m) return null;\n  let digits = m[2] + (m[3] || ''), scale = (m[3] || '').length - (m[4] ? parseInt(m[4], 10) : 0);\n  if (scale < 0) { digits += new Array(-scale + 1).join('0'); scale = 0; }\n  return { n: BigInt(m[1] + digits), s: scale };\n}\nfunction payDecAdd_(a, b) {\n  const x = payDecParse_(a), y = payDecParse_(b);\n  if (!x || !y) return a + b;\n  const s = Math.max(x.s, y.s), TEN = BigInt(10);\n  const t = x.n * (TEN ** BigInt(s - x.s)) + y.n * (TEN ** BigInt(s - y.s));\n  const neg = t < BigInt(0);\n  let d = (neg ? -t : t).toString();\n  if (s > 0) { while (d.length < s + 1) d = '0' + d; d = d.slice(0, d.length - s) + '.' + d.slice(d.length - s); }\n  return Number((neg ? '-' : '') + d);\n}\nfunction payNum(v) {",
  " * 其他字串（\"1,5\"、\"8H\"、\"abc\"）照舊 parseFloat，行為不變。數字直接回傳（熱路徑不多做事）。 */\nfunction payNum(v) {"
 ],
 [
  "var PAY_MASTER_AMOUNT_FIELDS_ = [['wage', '時薪'], ['base', '底薪'], ['ot_rate', '加班費率'], ['skill_allow', '職能津貼'],\n  ['job_allow', '職務加給'], ['night_allow', '夜間津貼'], ['mgr_allow', '店長津貼'], ['editor_allow', '小編津貼'], ['attend_cap', '績效獎金上限'],\n  ['meal_allow', '餐費補助/日'], ['labor_ins', '勞保費'], ['health_ins', '健保費'], ['group_ins', '團保費'],",
  "var PAY_MASTER_AMOUNT_FIELDS_ = [['wage', '時薪'], ['base', '底薪'], ['ot_rate', '加班費率'], ['skill_allow', '職能津貼'],\n  ['night_allow', '夜間津貼'], ['mgr_allow', '店長津貼'], ['editor_allow', '小編津貼'], ['attend_cap', '績效獎金上限'],\n  ['meal_allow', '餐費補助/日'], ['gap_rate', '差額費率'], ['labor_ins', '勞保費'], ['health_ins', '健保費'], ['group_ins', '團保費'],"
 ],
 [
  "  ['co_pension', '公司負擔退休金'], ['yearend_months', '年終月數']];\n/* 職務加給（job_allow，2026-12-02）空白或 0＝沒有這項：主檔讀取回應不帶這個鍵，存過主檔（表頭多了這欄）之後再讀，回應仍跟改版前逐位元組相同（Codex 第一輪擋項 1）。\n * 0 也省略（不像職能 0 照回）：職能欄一直都在，回 0 是現況；職務是新欄，0 跟沒填算錢一樣，回應也要一樣，畫面那格就顯示空白。 */\nfunction payJobBlank_(v) {\n  if (v == null) return true;\n  const t = String(v).trim();\n  return t === '' || (isFinite(Number(t)) && Number(t) === 0);\n}\nfunction payMasterOut_(rows) {\n  return (rows || []).map(function (r) {\n    if (!r || !Object.prototype.hasOwnProperty.call(r, 'job_allow') || !payJobBlank_(r.job_allow)) return r;\n    const o = {};\n    Object.keys(r).forEach(function (k) { if (k !== 'job_allow') o[k] = r[k]; });\n    return o;\n  });\n}\nfunction payMasterAmountBad_(rows) {",
  "  ['co_pension', '公司負擔退休金'], ['yearend_months', '年終月數']];\nfunction payMasterAmountBad_(rows) {"
 ],
 [
  "function payLateBaseFT(e, ym, cfg) {\n  // 職務加給（job_allow，2026-12-02）比照職能：跟職能先加在一起再進基數。十進位精確相加（payDecAdd_）：1,024.07＋(−1,022.57)＝1.5、0＋0.4999999＝0.4999999（Codex 第一、二輪擋項 4／5）；職務 0 時原值不動\n  const m = payNum(e.base) + (payNum(e.job_allow) ? payDecAdd_(payNum(e.skill_allow), payNum(e.job_allow)) : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow)\n    + (String(ym) >= PAY_LATE_ATTEND_FROM ? payNum(e.attend_cap) : 0);",
  "function payLateBaseFT(e, ym, cfg) {\n  const m = payNum(e.base) + payNum(e.skill_allow) + payNum(e.night_allow) + payNum(e.mgr_allow)\n    + (String(ym) >= PAY_LATE_ATTEND_FROM ? payNum(e.attend_cap) : 0);"
 ],
 [
  "  const meal = payCfgNum(cfg, 'ot_meal_fixed', PAY_OT_MEAL_FIXED);\n  return payNum(e.base) + (payNum(e.job_allow) ? payDecAdd_(payNum(e.skill_allow), payNum(e.job_allow)) : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow) +   // 職務加給比照職能（2026-12-02）\n         payNum(e.editor_allow) + payNum(e.attend_cap) + meal;",
  "  const meal = payCfgNum(cfg, 'ot_meal_fixed', PAY_OT_MEAL_FIXED);\n  return payNum(e.base) + payNum(e.skill_allow) + payNum(e.night_allow) + payNum(e.mgr_allow) +\n         payNum(e.editor_allow) + payNum(e.attend_cap) + meal;"
 ],
 [
  "function payLeaveFullPay_(e) {\n  return payNum(e.base) + (payNum(e.job_allow) ? payDecAdd_(payNum(e.skill_allow), payNum(e.job_allow)) : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow) + payNum(e.attend_cap);\n}",
  "function payLeaveFullPay_(e) {\n  return payNum(e.base) + payNum(e.skill_allow) + payNum(e.night_allow) + payNum(e.mgr_allow) + payNum(e.attend_cap);\n}"
 ],
 [
  "  if (payNum(e.skill_allow))  push(earn, 'skill_allow', '職能津貼', null, null, payNum(e.skill_allow) * pr);\n  /* 職務加給（2026-12-02，主管「全部比照職能津貼」）：獨立一行、正職照在職比例折算。\n     金額＝（職能＋職務）折算後取整 − 職能折算後取整：兩行加起來一定等於「職能多 X」那一行，應收、實付、損益合計逐元相同；\n     各自取整的話月中到職會差 1 元。職能那一行不變；職能是 0 時就等於職務自己折算取整。 */\n  if (payNum(e.job_allow))    push(earn, 'job_allow', '職務加給', null, null,\n    payR0(payDecAdd_(payNum(e.skill_allow), payNum(e.job_allow)) * pr) - payR0(payNum(e.skill_allow) * pr));\n  if (payNum(e.night_allow))  push(earn, 'night_allow', '夜間津貼', null, null, payNum(e.night_allow) * pr);",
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
  "  const mine = body.master.map(function (m) { m.updated_at = now; m.store = payStore(m.store || stMs); return m; });\n  /* 職務加給（Codex 第一、二輪）：送來的列「沒有 job_allow 這個鍵」＝保留試算表現有值（舊畫面、或讀取時空白被省略）；有鍵（含空字串）＝照送來的存。\n     鎖內重讀再對（同工號＋同店）。要保留的值不是空白、但同店同工號在試算表或這次送來的列有兩列以上 → 對不準，整批不存（master_dup_emp），不猜。\n     欄位對不上（表頭重複、要寫的欄有公式或別人的東西）→ payReplaceAll 丟 pay_code，回 master_col_conflict，一格都沒寫。 */\n  const hasJob = function (m) { return Object.prototype.hasOwnProperty.call(m, 'job_allow'); };\n  let rejJob = null;\n  try {\n    if (!payWriteLocked_(['master'], function () {\n      const cur = payRead('master');\n      const lack = mine.filter(function (m) { return !hasJob(m); });\n      if (lack.length) {\n        const key = function (r) { return payStore(r.store) + '|' + String(r.emp_id).trim(); };\n        const curBy = {}, lackN = {};\n        cur.forEach(function (r) { const k = key(r); (curBy[k] = curBy[k] || []).push(r); });\n        lack.forEach(function (m) { const k = key(m); lackN[k] = (lackN[k] || 0) + 1; });\n        const dup = [];\n        Object.keys(lackN).forEach(function (k) {\n          const cs = curBy[k] || [];\n          if (cs.some(function (r) { return hasJob(r) && !payJobBlank_(r.job_allow); }) && (cs.length !== 1 || lackN[k] !== 1)) dup.push(k.split('|')[1]);\n        });\n        if (dup.length) { rejJob = { ok: false, error: 'master_dup_emp', cells: dup,\n          message: '同一家店有重複的員工編號，這幾位的職務加給對不準是哪一列，這次沒有儲存（請重新載入員工設定、刪掉重複的那一列再存）：' + dup.join('、') }; return; }\n        lack.forEach(function (m) { const cs = curBy[key(m)] || []; if (cs.length === 1 && hasJob(cs[0])) m.job_allow = cs[0].job_allow; });\n      }\n      payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));\n    })) return PAY_BUSY_;\n  } catch (err) {\n    if (err && err.pay_code) return { ok: false, error: err.pay_code, message: String(err.message || err) };\n    throw err;\n  }\n  if (rejJob) return rejJob;\n  return { ok: true, count: mine.length, store: stMs };",
  "  const mine = body.master.map(function (m) { m.updated_at = now; m.store = payStore(m.store || stMs); return m; });\n  if (!payReplaceKeep_('master', function (m) { return payStore(m.store) !== stMs; }, mine)) return PAY_BUSY_;\n  return { ok: true, count: mine.length, store: stMs };"
 ],
 [
  "  const inputs = FW ? payInputsBase(ym, st, CUT || undefined, { punch: true }) : (CUT ? payInputsBase(ym, st, CUT) : payInputsBase(ym, st));\n  const master = payMasterOut_(payRead('master').filter(function (m) { return payStore(m.store) === st; }));\n  const res = { ok: true, ym: ym, store: st, inputs: inputs, master: master };",
  "  const inputs = FW ? payInputsBase(ym, st, CUT || undefined, { punch: true }) : (CUT ? payInputsBase(ym, st, CUT) : payInputsBase(ym, st));\n  const master = payRead('master').filter(function (m) { return payStore(m.store) === st; });\n  const res = { ok: true, ym: ym, store: st, inputs: inputs, master: master };"
 ],
 [
  "  const resM = { ok: true, ym: ym, store: stM, has_clock: payHasClock(stM), inputs: inputs, run: run, annual: (payTmMark_('month.checks'), payAnnualInfo(ym, stM)),\n           master: (payTmMark_('month.annual'), payMasterOut_(masterM)), roster_mismatch: rosterMiss.length ? rosterMiss : undefined, same_name: sameName.length ? sameName : undefined,   // 沒有就不帶（回應形狀與改版前相同）\n           ot_period: (function (m) { return Object.keys(m).length ? m : undefined; })(payOtPeriodMap_(stM)),   // 沒有就不帶（回應形狀與改版前相同）",
  "  const resM = { ok: true, ym: ym, store: stM, has_clock: payHasClock(stM), inputs: inputs, run: run, annual: (payTmMark_('month.checks'), payAnnualInfo(ym, stM)),\n           master: (payTmMark_('month.annual'), masterM), roster_mismatch: rosterMiss.length ? rosterMiss : undefined, same_name: sameName.length ? sameName : undefined,   // 沒有就不帶（回應形狀與改版前相同）\n           ot_period: (function (m) { return Object.keys(m).length ? m : undefined; })(payOtPeriodMap_(stM)),   // 沒有就不帶（回應形狀與改版前相同）"
 ],
 [
  "  let LOCK_SUP = null;   // r7：後端從定案草稿列組的請款逐筆（2026-11 起），存快照時取代畫面送來的請款欄位\n  if (lock && !payLockRecheckOn(ym)) {   // 職務加給（Codex 第二輪擋項 7）：舊月份只比職能／職務明細；主檔沒有職務加給欄＝不做\n    const st7 = payAllowOnlyStale_(body, ym, stF);\n    if (st7.error) return { ok: false, error: 'recheck_failed', message: '鎖定前重算比對失敗，這次沒有鎖定，請再按一次：' + st7.error };\n    if (st7.list.length) return { ok: false, error: 'stale_run', list: st7.list,\n      message: '試算後資料有改過，下面的同仁和目前的草稿不同，不能直接鎖定。請重新計算、確認新數字後再鎖定：\\n' + st7.list.slice(0, 30).map(function (x) { return x.name + '：職能津貼／職務加給明細不同'; }).join('\\n') };\n  }\n  if (lock && payLockRecheckOn(ym)) {",
  "  let LOCK_SUP = null;   // r7：後端從定案草稿列組的請款逐筆（2026-11 起），存快照時取代畫面送來的請款欄位\n  if (lock && payLockRecheckOn(ym)) {"
 ],
 [
  "        if (x.is_new) return x.name + '：草稿沒有這個人';\n        return x.name + '：' + (x.money ? '實付 ' + x.old_net + ' → ' + x.new_net : x.allow ? '職能津貼／職務加給明細不同' : '加班單或補休檢查結果不同');\n      }).join('\\n') + (stale.list.length > 30 ? '\\n…共 ' + stale.list.length + ' 人' : '') };",
  "        if (x.is_new) return x.name + '：草稿沒有這個人';\n        return x.name + '：' + (x.money ? '實付 ' + x.old_net + ' → ' + x.new_net : '加班單或補休檢查結果不同');\n      }).join('\\n') + (stale.list.length > 30 ? '\\n…共 ' + stale.list.length + ' 人' : '') };"
 ],
 [
  "      if (mo > 0) {\n        var bse = payNum(mEmp.base) + (payNum(mEmp.job_allow) ? payDecAdd_(payNum(mEmp.skill_allow), payNum(mEmp.job_allow)) : payNum(mEmp.skill_allow)) + payNum(mEmp.night_allow) + payNum(mEmp.mgr_allow) + payNum(mEmp.attend_cap);\n        g.ye += bse * mo / 12 * pr;",
  "      if (mo > 0) {\n        var bse = payNum(mEmp.base) + payNum(mEmp.skill_allow) + payNum(mEmp.night_allow) + payNum(mEmp.mgr_allow) + payNum(mEmp.attend_cap);\n        g.ye += bse * mo / 12 * pr;"
 ],
 [
  "      else if (k === 'attend_bonus') g.attend += a;\n      else if (k === 'night_allow' || k === 'skill_allow' || k === 'job_allow') g.allow += a;   // 職務加給跟職能同科目（2026-12-02）\n      else if (k === 'mgr_allow') g.mgr += a;",
  "      else if (k === 'attend_bonus') g.attend += a;\n      else if (k === 'night_allow' || k === 'skill_allow') g.allow += a;\n      else if (k === 'mgr_allow') g.mgr += a;"
 ]
];
module.exports = function stripJobAllow(src) {
  // 2026-12-07：健保眷屬人數（health_dep）建在職務加給的後加欄做法上、2026-12-09 又疊在匯款清單薪資分頁之後，所以先拿掉它（回到匯款版），再依序拿匯款、w3，最後才拿得掉職務加給
  let s = require('./strip-shadow-w3')(require('./strip-remit-salary')(require('./strip-health-dep')(String(src))));   // 先換回較晚的：健保眷屬人數、匯款清單薪資分頁（2026-12-09）、薪資影子匯出 w3（2026-12-07，白名單也寫了 job_allow）
  PAIRS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-job-allow：第 ' + (i + 1) + ' 段應該剛好出現 1 次，實際 ' + n + ' 次');
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (/job_allow/.test(s)) throw new Error('strip-job-allow：拿完還有 job_allow');
  return s;
};
