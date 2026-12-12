/* 健保眷屬人數（health_dep，2026-12-07）從 Payroll.gs 拿掉之後的原始碼（逐段換回 da92b22 的原句；本檔由差異自動產生，改 Payroll.gs 的健保眷屬人數要重新產生）。
 * 給「跟某個舊基準逐字相同」那幾支測試用：它們守的是別的功能沒動到金額／回應／試算表格子；
 * 健保眷屬人數本身（含「沒填眷屬時跟改版前逐元相同」）由 tests/health-dep.test.js 守，那支也驗「拿掉之後跟基準逐字相同」。
 * 每一段都要剛好出現一次，對不上就丟錯，不會靜靜放過。拿完不可再有 health_dep／payHealthDed_ 字樣。
 * 已經拿掉（原始碼裡本來就沒有健保眷屬人數）＝原樣回傳，舊基準也能直接套。 */
'use strict';
const PAIRS = [
 [
  "            //   空白／0＝跟改版前完全一樣；算法每一處都跟 skill_allow 同一套（見 payCalcOne、payOtMonthWage、payLeaveFullPay_、payLateBaseFT、損益分類）。\n            'job_allow',\n            // 2026-12-07：健保眷屬人數（主管：眷屬上限只能填三個人、從 12 月開始）。同樣只能 append 在最後。\n            //   空白／0＝跟改版前完全一樣；只收 0～3 的整數（payMasterDepBad_），計算見 payHealthDed_。\n            'health_dep'],\n  config:  ['key','value','note','store'],",
  "            //   空白／0＝跟改版前完全一樣；算法每一處都跟 skill_allow 同一套（見 payCalcOne、payOtMonthWage、payLeaveFullPay_、payLateBaseFT、損益分類）。\n            'job_allow'],\n  config:  ['key','value','note','store'],"
 ],
 [
  "    const n0 = cols.length;\n    const taken = [];   // 這次要新建的欄（兩個後加欄都要新建時依序排，不搶同一欄；2026-12-07）\n    late0.forEach(function (c) {",
  "    const n0 = cols.length;\n    late0.forEach(function (c) {"
 ],
 [
  "    late0.forEach(function (c) {\n      const info = payLateColInfo_(sh, c, n0, taken);\n      if (info.err) { if (payLateNeed_(null, rows, c) || /有公式|出現在前|欄都叫/.test(info.why)) throw payLateErr_(info); return; }",
  "    late0.forEach(function (c) {\n      const info = payLateColInfo_(sh, c, n0);\n      if (info.err) { if (payLateNeed_(null, rows, c) || /有公式|出現在前|欄都叫/.test(info.why)) throw payLateErr_(info); return; }"
 ],
 [
  "      if (info.err) { if (payLateNeed_(null, rows, c) || /有公式|出現在前|欄都叫/.test(info.why)) throw payLateErr_(info); return; }\n      if (payLateNeed_(info, rows, c)) { infos[c] = info; late.push(c); if (!info.exists) taken.push(info.col); }\n    });",
  "      if (info.err) { if (payLateNeed_(null, rows, c) || /有公式|出現在前|欄都叫/.test(info.why)) throw payLateErr_(info); return; }\n      if (payLateNeed_(info, rows, c)) { infos[c] = info; late.push(c); }\n    });"
 ],
 [
  "    });\n    late.sort(function (a, b) { return infos[a].col - infos[b].col; });   // 照分頁上的欄序（先建了健保眷屬人數、後來才建職務加給時，順序跟 PAY_SHEETS 相反）\n    // 後加的欄剛好緊接在後面（第 N+1 欄起連續，平常就是這樣）＝併進同一次寫入，跟其他分頁一樣一次套用；中間隔著別人放的欄才另外逐欄寫（payLateColsPut_）",
  "    });\n    // 後加的欄剛好緊接在後面（第 N+1 欄起連續，平常就是這樣）＝併進同一次寫入，跟其他分頁一樣一次套用；中間隔著別人放的欄才另外逐欄寫（payLateColsPut_）"
 ],
 [
  " *  衝突回 { err: 'master_col_conflict', why }，呼叫端拒絕寫入。沒有這欄、這批也都沒填＝不建欄（跟改版前逐格相同）。 */\nvar PAY_LATE_COLS_ = { master: ['job_allow', 'bank_json', 'health_dep'] };   // bank_json（2026-12-09 匯款清單薪資分頁）：同仁匯款帳戶，只有 payroll_bank_set 會寫，見「匯款清單薪資分頁」一節；health_dep：健保眷屬人數（2026-12-07），同一套後加欄做法\nvar PAY_LATE_COL_LABEL_ = { job_allow: '職務加給', bank_json: '匯款帳戶', health_dep: '健保眷屬人數' };\nfunction payColLetter_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }",
  " *  衝突回 { err: 'master_col_conflict', why }，呼叫端拒絕寫入。沒有這欄、這批也都沒填＝不建欄（跟改版前逐格相同）。 */\nvar PAY_LATE_COLS_ = { master: ['job_allow', 'bank_json'] };   // bank_json（2026-12-09 匯款清單薪資分頁）：同仁匯款帳戶，只有 payroll_bank_set 會寫，見「匯款清單薪資分頁」一節\nfunction payColLetter_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }"
 ],
 [
  "function payColLetter_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }\n/*  taken（2026-12-07 健保眷屬人數，第二個後加欄）：同一次寫入裡「前面已經排好要新增的欄」的欄號；表頭沒有這欄時，候選欄排在它們後面，\n *  兩欄都要新建時才不會搶到同一欄。沒傳＝跟以前一樣。 */\nfunction payLateColInfo_(sh, name, baseN, taken) {\n  const tk = (taken || []).reduce(function (a, c) { return Math.max(a, c); }, 0);\n  if (typeof sh.getLastColumn !== 'function') return { col: Math.max(baseN + 1, tk + 1), exists: false };   // 測試替身沒有這個方法＝當成緊接在後（同 payEnsureCols_ 的略過寫法）\n  const lastC = sh.getLastColumn(), lastR = sh.getLastRow();",
  "function payColLetter_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }\nfunction payLateColInfo_(sh, name, baseN) {\n  if (typeof sh.getLastColumn !== 'function') return { col: baseN + 1, exists: false };   // 測試替身沒有這個方法＝當成緊接在後（同 payEnsureCols_ 的略過寫法）\n  const lastC = sh.getLastColumn(), lastR = sh.getLastRow();"
 ],
 [
  "  };\n  const bad = function (why) { return { err: 'master_col_conflict', why: why, name: name }; };\n  if (hits.length > 1) return bad('表頭有 ' + hits.length + ' 欄都叫 ' + name + '（' + hits.map(function (i) { return payColLetter_(i + 1); }).join('、') + '），不知道該用哪一欄');",
  "  };\n  const bad = function (why) { return { err: 'master_col_conflict', why: why }; };\n  if (hits.length > 1) return bad('表頭有 ' + hits.length + ' 欄都叫 ' + name + '（' + hits.map(function (i) { return payColLetter_(i + 1); }).join('、') + '），不知道該用哪一欄');"
 ],
 [
  "  for (let j = 0; j < hdr.length; j++) if (txt(hdr[j]) !== '') last = j;\n  const p = Math.max(last + 2, baseN + 1, tk + 1);\n  if (used(p, true)) return bad('要新增的 ' + name + ' 欄（' + payColLetter_(p) + '）已經有東西');",
  "  for (let j = 0; j < hdr.length; j++) if (txt(hdr[j]) !== '') last = j;\n  const p = Math.max(last + 2, baseN + 1);\n  if (used(p, true)) return bad('要新增的 ' + name + ' 欄（' + payColLetter_(p) + '）已經有東西');"
 ],
 [
  "function payLateErr_(info) {\n  const e = new Error('薪資主檔的' + (PAY_LATE_COL_LABEL_[info && info.name] || '職務加給') + '欄位對不上，這次沒有儲存：' + info.why + '。請在試算表 payroll_master 整理表頭後再存。');\n  e.pay_code = info.err;",
  "function payLateErr_(info) {\n  const e = new Error('薪資主檔後加的欄位（職務加給 job_allow、匯款帳戶 bank_json）對不上，這次沒有儲存：' + info.why + '。請在試算表 payroll_master 整理表頭後再存。');\n  e.pay_code = info.err;"
 ],
 [
  "  const values = rows.map(function (r) { return cols.map(function (c) { return r[c] == null ? '' : payCellSafe_(r[c]); }); });\n  const takenA = [];   // 同 payReplaceAll：兩欄都要新建時依序排\n  late.forEach(function (c) {   // 先檢查（還沒寫任何東西）",
  "  const values = rows.map(function (r) { return cols.map(function (c) { return r[c] == null ? '' : payCellSafe_(r[c]); }); });\n  late.forEach(function (c) {   // 先檢查（還沒寫任何東西）"
 ],
 [
  "  late.forEach(function (c) {   // 先檢查（還沒寫任何東西）\n    if (rows.some(function (r) { return r && !payJobBlank_(r[c]); })) { const i0 = payLateColInfo_(sh, c, cols.length, takenA); if (i0.err) throw payLateErr_(i0); if (!i0.exists) takenA.push(i0.col); }\n  });",
  "  late.forEach(function (c) {   // 先檢查（還沒寫任何東西）\n    if (rows.some(function (r) { return r && !payJobBlank_(r[c]); })) { const i0 = payLateColInfo_(sh, c, cols.length); if (i0.err) throw payLateErr_(i0); }\n  });"
 ],
 [
  "function payR0(v) { return Math.round(v); }\n/* ── 健保自付（健保眷屬人數 health_dep，主管 2026-12-07 定案）──\n * 主檔「健保費」health_ins＝本人一口的整月金額（會計照健保署負擔金額表填，不乘在職比例，同改版前）。\n * 扣款＝本人金額先四捨五入成整數 ×（1＋眷屬人數）；眷屬人數只認 0～3（存檔時已擋；試算表被直接改成別的值：4 以上的整數當 3、其他不合當 0）。\n * 薪資月早於 PAY_HDEP_FROM、或眷屬 0／空白 → 回跟改版前一模一樣的列（qty、rate 都是 null，金額 payR0(本人金額)）。\n * 有眷屬：同一個 item_key／item_label「健保費」（人事成本分類依 label 分組，不可改名），qty＝口數（含本人）、rate＝本人金額 → 薪資單小字「4 口 × 500」。\n * 本人金額是負數（不是正常填法）也照改版前，不乘。只在 payNum(e.health_ins) 不是 0 時呼叫。 */\nvar PAY_HDEP_FROM = '2026-12';   // 主管：「從12月開始」。之前的月份就算解鎖重算也不看眷屬人數\nvar PAY_HDEP_CAP = 3;            // 主管：「眷屬上限只能填三個人」\n/** 存檔與計算共用的眷屬人數解析：合格回 '' 或 0～3 的整數；不合格（4 以上、負數、小數含「1.0」、文字）回 null。全形數字照轉半形。\n *  放在引擎區段（function payR0 之後）：有幾支測試只抽 payR0～Handlers 這段來跑。 */\nfunction payHdepParse_(v) {\n  if (v == null) return '';\n  if (typeof v === 'number') return (Number.isInteger(v) && v >= 0 && v <= PAY_HDEP_CAP) ? v : null;\n  if (typeof v !== 'string') return null;\n  const t = v.replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); }).trim();\n  if (t === '') return '';\n  return /^[0-9]$/.test(t) && Number(t) <= PAY_HDEP_CAP ? Number(t) : null;\n}\nfunction payHdepCount_(v) {\n  const x = payHdepParse_(v);\n  if (x === null) {   // 不是存檔路徑寫進去的值（有人直接改試算表）：整數超過上限照上限，其他當 0\n    const t = String(v == null ? '' : v).replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); }).trim();\n    return /^[0-9]+$/.test(t) && Number(t) > PAY_HDEP_CAP ? PAY_HDEP_CAP : 0;\n  }\n  return x === '' ? 0 : x;\n}\nfunction payHealthDed_(e, ym) {\n  const H = payNum(e.health_ins);\n  const k = (String(ym) >= PAY_HDEP_FROM && H > 0) ? payHdepCount_(e.health_dep) : 0;\n  if (!k) return { item_key: 'health_ins', item_label: '健保費', qty: null, rate: null, amount: payR0(H) };\n  const one = payR0(H);\n  return { item_key: 'health_ins', item_label: '健保費', qty: 1 + k, rate: one, amount: one * (1 + k) };\n}\nfunction payR2(v) { return Math.round(v * 100) / 100; }",
  "function payR0(v) { return Math.round(v); }\nfunction payR2(v) { return Math.round(v * 100) / 100; }"
 ],
 [
  "}\n/* 健保眷屬人數（health_dep，2026-12-07）同一套：空白或 0 不帶鍵。payMasterOut_ 對兩個後加欄都照這條。\n * 例外：眷屬人數像 0 卻不合格（「0.0」「-0」，payHdepParse_ 回 null）照原樣帶，畫面才標得出來、改得掉（鎖定前會擋這種值）。 */\nfunction payMasterOut_(rows) {",
  "}\nfunction payMasterOut_(rows) {"
 ],
 [
  "function payMasterOut_(rows) {\n  const LC = PAY_LATE_COLS_.master;\n  const drop = function (k, v) { return LC.indexOf(k) >= 0 && payJobBlank_(v) && !(k === 'health_dep' && payHdepParse_(v) === null); };\n  return (rows || []).map(function (r) {",
  "function payMasterOut_(rows) {\n  return (rows || []).map(function (r) {"
 ],
 [
  "  return (rows || []).map(function (r) {\n    if (r && Object.prototype.hasOwnProperty.call(r, 'bank_json')) r = payBankOmit_(r);   // 匯款帳戶（2026-12-09）：主檔回應一律不帶（另走 payroll_bank_get），沒有帳戶欄時回應跟改版前逐位元組相同\n    if (!r || !LC.some(function (c) { return Object.prototype.hasOwnProperty.call(r, c) && drop(c, r[c]); })) return r;\n    const o = {};",
  "  return (rows || []).map(function (r) {\n    if (r && Object.prototype.hasOwnProperty.call(r, 'bank_json')) r = payBankOmit_(r);   // 匯款帳戶（2026-12-09）：主檔回應一律不帶（另走 payroll_bank_get），沒有帳戶欄時回應跟改版前逐位元組相同\n    if (!r || !Object.prototype.hasOwnProperty.call(r, 'job_allow') || !payJobBlank_(r.job_allow)) return r;\n    const o = {};"
 ],
 [
  "    const o = {};\n    Object.keys(r).forEach(function (k) { if (!drop(k, r[k])) o[k] = r[k]; });\n    return o;",
  "    const o = {};\n    Object.keys(r).forEach(function (k) { if (k !== 'job_allow') o[k] = r[k]; });\n    return o;"
 ],
 [
  "  });\n}\n/* 健保眷屬人數（health_dep，主管 2026-12-07：「眷屬上限只能填三個人」）：存主檔時只收空白或 0、1、2、3 的整數（全形數字照轉半形）。\n * 4 以上、負數、小數（含「1.0」）、文字一律整批不存，回「編號 健保眷屬人數」清單（不帶使用者填的原文）。不存實際人數。\n * 全部合格才把轉好的值寫回 rows（數字 0～3；空白照舊空字串）。送來的列沒有這個鍵＝不檢查（保留試算表原值，見 handlePayrollMasterSet）。 */\n// （解析共用 payHdepParse_，放在引擎區段 payR0 之後）\nfunction payMasterDepBad_(rows) {\n  const bad = [], fix = [];\n  (rows || []).forEach(function (m) {\n    if (!m || !Object.prototype.hasOwnProperty.call(m, 'health_dep')) return;\n    const v = payHdepParse_(m.health_dep);\n    if (v === null) bad.push(String(m.emp_id).trim() + ' 健保眷屬人數');\n    else fix.push([m, v]);\n  });\n  if (!bad.length) fix.forEach(function (x) { x[0].health_dep = x[1]; });\n  return bad;\n}",
  "  });\n}"
 ],
 [
  "  if (dormFee) push(ded, 'dormitory', '宿舍自付額', null, null, dormFee * P);\n  if (payNum(e.health_ins)) ded.push(payHealthDed_(e, ym));   // 健保眷屬人數（2026-12-07）：沒填眷屬＝跟改版前同一列（見 payHealthDed_）\n  if (payNum(e.group_ins))  push(ded, 'group_ins', '團保費', null, null, payNum(e.group_ins));",
  "  if (dormFee) push(ded, 'dormitory', '宿舍自付額', null, null, dormFee * P);\n  if (payNum(e.health_ins)) push(ded, 'health_ins', '健保費', null, null, payNum(e.health_ins));\n  if (payNum(e.group_ins))  push(ded, 'group_ins', '團保費', null, null, payNum(e.group_ins));"
 ],
 [
  "function payMergeScheduleMaster(existing, schedEmployees, nameToEmp) {\n  const GAP = { editor_allow: 0, job_allow: 0, labor_ins: 0, health_ins: 0, health_dep: '', group_ins: 0, pension: 0, leave_date: '', active: 'true' };\n  const byId = {};",
  "function payMergeScheduleMaster(existing, schedEmployees, nameToEmp) {\n  const GAP = { editor_allow: 0, job_allow: 0, labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, leave_date: '', active: 'true' };\n  const byId = {};"
 ],
 [
  "    message: '金額欄只能留空或填數字（可以有千分位逗號、全形數字），下面這幾格看不懂，這次沒有儲存：' + badAmt.join('、') };\n  const badDep = payMasterDepBad_(body.master);   // 健保眷屬人數（2026-12-07）：只收空白或 0～3 的整數\n  if (badDep.length) return { ok: false, error: 'bad_dep', cells: badDep,\n    message: '眷屬最多 3 人：健保眷屬人數只能留空或填 0、1、2、3，下面這幾格不合，這次沒有儲存：' + badDep.join('、') };\n  const now = nowTaipeiIso();",
  "    message: '金額欄只能留空或填數字（可以有千分位逗號、全形數字），下面這幾格看不懂，這次沒有儲存：' + badAmt.join('、') };\n  const now = nowTaipeiIso();"
 ],
 [
  "     欄位對不上（表頭重複、要寫的欄有公式或別人的東西）→ payReplaceAll 丟 pay_code，回 master_col_conflict，一格都沒寫。 */\n  /* 健保眷屬人數（health_dep，2026-12-07）照同一條：兩個後加欄（PAY_LATE_COLS_.master）逐欄做「沒有鍵＝保留原值」；重複工號擋下時列出是哪一項對不準。 */\n  const LC = PAY_LATE_COLS_.master.filter(function (c) { return c !== 'bank_json'; });   // 匯款帳戶 bank_json 不在這條：它走 payBankKeep_（見下，送來的一律不採信）\n  const hasCol = function (m, c) { return Object.prototype.hasOwnProperty.call(m, c); };\n  let rejJob = null;",
  "     欄位對不上（表頭重複、要寫的欄有公式或別人的東西）→ payReplaceAll 丟 pay_code，回 master_col_conflict，一格都沒寫。 */\n  const hasJob = function (m) { return Object.prototype.hasOwnProperty.call(m, 'job_allow'); };\n  let rejJob = null;"
 ],
 [
  "      const cur = payRead('master');\n      const key = function (r) { return payStore(r.store) + '|' + String(r.emp_id).trim(); };\n      const curBy = {};\n      cur.forEach(function (r) { const k = key(r); (curBy[k] = curBy[k] || []).push(r); });\n      const dup = [], dupLb = [], keep = [];\n      LC.forEach(function (c) {\n        const lack = mine.filter(function (m) { return !hasCol(m, c); });\n        if (!lack.length) return;\n        const lackN = {};\n        lack.forEach(function (m) { const k = key(m); lackN[k] = (lackN[k] || 0) + 1; });",
  "      const cur = payRead('master');\n      const lack = mine.filter(function (m) { return !hasJob(m); });\n      if (lack.length) {\n        const key = function (r) { return payStore(r.store) + '|' + String(r.emp_id).trim(); };\n        const curBy = {}, lackN = {};\n        cur.forEach(function (r) { const k = key(r); (curBy[k] = curBy[k] || []).push(r); });\n        lack.forEach(function (m) { const k = key(m); lackN[k] = (lackN[k] || 0) + 1; });"
 ],
 [
  "        lack.forEach(function (m) { const k = key(m); lackN[k] = (lackN[k] || 0) + 1; });\n        let hit = false;\n        Object.keys(lackN).forEach(function (k) {",
  "        lack.forEach(function (m) { const k = key(m); lackN[k] = (lackN[k] || 0) + 1; });\n        const dup = [];\n        Object.keys(lackN).forEach(function (k) {"
 ],
 [
  "          const cs = curBy[k] || [];\n          if (cs.some(function (r) { return hasCol(r, c) && !payJobBlank_(r[c]); }) && (cs.length !== 1 || lackN[k] !== 1)) {\n            hit = true; const id = k.split('|')[1]; if (dup.indexOf(id) < 0) dup.push(id);\n          }\n        });",
  "          const cs = curBy[k] || [];\n          if (cs.some(function (r) { return hasJob(r) && !payJobBlank_(r.job_allow); }) && (cs.length !== 1 || lackN[k] !== 1)) dup.push(k.split('|')[1]);\n        });"
 ],
 [
  "        });\n        if (hit) dupLb.push(PAY_LATE_COL_LABEL_[c] || c);\n        keep.push([c, lack]);\n      });\n      if (dup.length) { rejJob = { ok: false, error: 'master_dup_emp', cells: dup,\n        message: '同一家店有重複的員工編號，這幾位的' + dupLb.join('、') + '對不準是哪一列，這次沒有儲存（請重新載入員工設定、刪掉重複的那一列再存）：' + dup.join('、') }; return; }\n      keep.forEach(function (x) {\n        const c = x[0];\n        x[1].forEach(function (m) { const cs = curBy[key(m)] || []; if (cs.length === 1 && hasCol(cs[0], c)) m[c] = cs[0][c]; });\n      });\n      payBankKeep_(cur, mine, stMs);   // 匯款帳戶（2026-12-09）：一律沿用試算表現有值，送來的不採信（只有 payroll_bank_set 能改）\n      payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));",
  "        });\n        if (dup.length) { rejJob = { ok: false, error: 'master_dup_emp', cells: dup,\n          message: '同一家店有重複的員工編號，這幾位的職務加給對不準是哪一列，這次沒有儲存（請重新載入員工設定、刪掉重複的那一列再存）：' + dup.join('、') }; return; }\n        lack.forEach(function (m) { const cs = curBy[key(m)] || []; if (cs.length === 1 && hasJob(cs[0])) m.job_allow = cs[0].job_allow; });\n      }\n      payBankKeep_(cur, mine, stMs);   // 匯款帳戶（2026-12-09）：一律沿用試算表現有值，送來的不採信（只有 payroll_bank_set 能改）\n      payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));"
 ],
 [
  " *  rows＝[{emp_id, total_hours}]（這家店這個月的月結列或計算結果）；wageOvr(emp_id)＝本月工時分頁填的時薪（沒有回 0）。\n *  PAY_MSYNC_FROM 以前的月份一律回 []（不改舊月份的行為）。\n *  健保眷屬人數不合格（2026-12-07 驗收補修；主管 12/02「會影響薪資金額的都要擋」）：試算表被直接改成存檔擋得下的值\n *  （4 以上、負數、小數、「03」、文字）→ 另列 {field:'health_dep', value:原值}，鎖定前擋。判斷跟存檔 payMasterDepBad_ 同一支 payHdepParse_，不另寫。\n *  PAY_HDEP_FROM 以前的月份不看（那些月份不乘眷屬）；沒有這個鍵、空白、0～3 不列（沒填眷屬的人回傳跟改版前相同）。\n *  有填眷屬（1～3）但本人健保費沒填（≤ 0）（Codex 第一輪擋項 1）：引擎不出健保列＝整列少扣 → 列 {field:'health_ins_dep'}，鎖定前擋。\n *  跟「金額沒填」同一種處理：存主檔不擋（員工設定小字紅字），算薪提醒區紅字、鎖定擋。 */\nfunction payMasterAmountMissing_(masterRows, rows, ym, st, wageOvr) {",
  " *  rows＝[{emp_id, total_hours}]（這家店這個月的月結列或計算結果）；wageOvr(emp_id)＝本月工時分頁填的時薪（沒有回 0）。\n *  PAY_MSYNC_FROM 以前的月份一律回 []（不改舊月份的行為）。 */\nfunction payMasterAmountMissing_(masterRows, rows, ym, st, wageOvr) {"
 ],
 [
  "    if (!m) return;\n    if (payIsFt(m)) { if (!(payNum(m.base) > 0)) out.push({ emp_id: id, name: String(m.name || ''), field: 'base' }); }\n    else if (!(payNum(m.wage) > 0) && !(payNum(wageOvr ? wageOvr(id) : 0) > 0) && payNum(r.total_hours) > 0) out.push({ emp_id: id, name: String(m.name || ''), field: 'wage' });\n    if (String(ym) >= PAY_HDEP_FROM && Object.prototype.hasOwnProperty.call(m, 'health_dep') && payHdepParse_(m.health_dep) === null)\n      out.push({ emp_id: id, name: String(m.name || ''), field: 'health_dep', value: String(m.health_dep) });\n    else if (String(ym) >= PAY_HDEP_FROM && Object.prototype.hasOwnProperty.call(m, 'health_dep') && payHdepParse_(m.health_dep) > 0 && !(payNum(m.health_ins) > 0))\n      out.push({ emp_id: id, name: String(m.name || ''), field: 'health_ins_dep' });\n  });",
  "    if (!m) return;\n    if (payIsFt(m)) { if (!(payNum(m.base) > 0)) out.push({ emp_id: id, name: String(m.name || ''), field: 'base' }); return; }\n    if (!(payNum(m.wage) > 0) && !(payNum(wageOvr ? wageOvr(id) : 0) > 0) && payNum(r.total_hours) > 0) out.push({ emp_id: id, name: String(m.name || ''), field: 'wage' });\n  });"
 ],
 [
  "    const missA = payMasterAmountMissing_(payRead('master'), runsA, ym, stF, ovrA);\n    // 只有金額沒填＝訊息跟改版前一字不差；有健保眷屬人數不合格才換開頭那句（error 代碼不變，畫面照舊顯示 message）\n    if (missA.length) return { ok: false, error: 'master_amount_missing', list: missA,",
  "    const missA = payMasterAmountMissing_(payRead('master'), runsA, ym, stF, ovrA);\n    if (missA.length) return { ok: false, error: 'master_amount_missing', list: missA,"
 ],
 [
  "    if (missA.length) return { ok: false, error: 'master_amount_missing', list: missA,\n      message: (missA.some(function (x) { return x.field === 'health_dep' || x.field === 'health_ins_dep'; })\n        ? '下面這幾位薪資主檔有金額沒填、或健保眷屬人數不合格，不能鎖定。請到「員工設定」改好、儲存，重新計算後再鎖定：\\n'\n        : '下面這幾位薪資主檔的金額還沒填，算出來會是 0 元，不能鎖定。請到「員工設定」填好、儲存，重新計算後再鎖定：\\n')\n        + missA.map(function (x) { return x.name + '（' + x.emp_id + '）：' + (x.field === 'health_dep' ? '健保眷屬人數不合格：' + x.value : x.field === 'health_ins_dep' ? '有填健保眷屬人數但健保費（本人）空白' : x.field === 'base' ? '正職底薪' : '計時時薪'); }).join('\\n') };\n  }",
  "    if (missA.length) return { ok: false, error: 'master_amount_missing', list: missA,\n      message: '下面這幾位薪資主檔的金額還沒填，算出來會是 0 元，不能鎖定。請到「員工設定」填好、儲存，重新計算後再鎖定：\\n'\n        + missA.map(function (x) { return x.name + '（' + x.emp_id + '）：' + (x.field === 'base' ? '正職底薪' : '計時時薪'); }).join('\\n') };\n  }"
 ]
];
/* 健保眷屬人數的防線（fix/hdep-guards-1211，Codex 2026-12-11 擋項①②；③ 主管 12/11 決定「維持12月起」，payHealthDed_ 跟 main 逐字相同、不在這裡換）：先逐段換回 PR 318 上線版（90d02c7）的原句，再照上面拿掉健保眷屬人數。
 * 本段由 git diff 90d02c7 自動產生；改到這幾段要重新產生。原始碼沒有這三道防線（舊基準）＝這段不套。 */
const PRE_GUARDS = [
 [
  "  return (rows || []).map(function (r) {\n    if (r && Object.prototype.hasOwnProperty.call(r, 'bank_json')) r = payBankOmit_(r);   // 匯款帳戶（2026-12-09）：主檔回應一律不帶（另走 payroll_bank_get），沒有帳戶欄時回應跟改版前逐位元組相同\n    if (r && Object.prototype.hasOwnProperty.call(r, 'health_dep') && payHdepShown_(r.health_dep)) r = Object.assign({}, r, { hdep_v: payHdepTok_(r) });   // 健保兩欄讀出時的值（Codex 2026-12-11 擋項②，見 payHdepStale_）；沒填眷屬不帶＝回應跟改版前相同\n    if (!r || !LC.some(function (c) { return Object.prototype.hasOwnProperty.call(r, c) && drop(c, r[c]); })) return r;\n    const o = {};",
  "  return (rows || []).map(function (r) {\n    if (r && Object.prototype.hasOwnProperty.call(r, 'bank_json')) r = payBankOmit_(r);   // 匯款帳戶（2026-12-09）：主檔回應一律不帶（另走 payroll_bank_get），沒有帳戶欄時回應跟改版前逐位元組相同\n    if (!r || !LC.some(function (c) { return Object.prototype.hasOwnProperty.call(r, c) && drop(c, r[c]); })) return r;\n    const o = {};"
 ],
 [
  "  return bad;\n}\n/* ── 健保兩欄一起比，防舊分頁覆蓋（Codex 2026-12-11 擋項②）──\n * 問題：同一位會計開兩個分頁 A、B（都是健保費 1,000、沒眷屬）。A 存「500＋眷屬 1」；B 只改餐費再存，整列送回舊的健保費 1,000、\n *   沒有眷屬鍵 → 後端照「沒鍵＝保留」補回眷屬 1 → 存成 1,000 × 2 口＝扣 2,000。\n * 做法：主檔讀出時，有填眷屬的人多帶 hdep_v＝「健保費|眷屬」（payMasterOut_）；畫面原樣送回。存檔時（寫鎖內）逐人比：\n *   送來的兩欄（沒鍵的眷屬已補成現值）跟試算表現值相同 → 放行；\n *   不同、而且讀出之後試算表那兩欄已經被別人改過（帶了 hdep_v 卻跟現值不同；或沒帶 hdep_v＝讀出時沒眷屬、現在卻有）→ 整批不存（master_health_stale）。\n *   沒填眷屬的人（讀出、現在都沒有）不比，跟改版前一樣。 */\nfunction payHdepShown_(v) { return !(payJobBlank_(v) && payHdepParse_(v) !== null); }   // 跟 payMasterOut_ 帶不帶 health_dep 同一條\nfunction payHdepTok_(r) {\n  const d = r ? r.health_dep : '', x = payHdepParse_(d);\n  return payNum(r ? r.health_ins : 0) + '|' + (x === null ? 'x' + String(d) : (x === '' ? 0 : x));\n}\nfunction payHdepStale_(mine, curBy, key) {\n  const out = [];\n  mine.forEach(function (m) {\n    const cs = curBy[key(m)] || [];\n    if (cs.length !== 1) return;   // 新的人、重複工號：不在這裡判斷\n    const tC = payHdepTok_(cs[0]);\n    if (payHdepTok_(m) === tC) return;\n    const moved = Object.prototype.hasOwnProperty.call(m, 'hdep_v') ? String(m.hdep_v) !== tC\n      : (Object.prototype.hasOwnProperty.call(cs[0], 'health_dep') && payHdepShown_(cs[0].health_dep));\n    if (moved && !out.some(function (x) { return x.emp_id === String(m.emp_id).trim(); })) out.push({ emp_id: String(m.emp_id).trim(), name: String(m.name || '') });\n  });\n  return out;\n}\nfunction payHdepTokMap_(rows) {   // 存檔成功回給畫面：有填眷屬的人存好之後的 hdep_v（畫面換上，同一頁再存才不會被當成舊分頁）\n  const o = {}; let n = 0;\n  (rows || []).forEach(function (m) { if (m && Object.prototype.hasOwnProperty.call(m, 'health_dep') && payHdepShown_(m.health_dep)) { o[String(m.emp_id).trim()] = payHdepTok_(m); n++; } });\n  return n ? o : null;\n}\nfunction payMasterAmountBad_(rows) {\n  const bad = [], fix = [];",
  "  return bad;\n}\nfunction payMasterAmountBad_(rows) {\n  const bad = [], fix = [];"
 ],
 [
  "        x[1].forEach(function (m) { const cs = curBy[key(m)] || []; if (cs.length === 1 && hasCol(cs[0], c)) m[c] = cs[0][c]; });\n      });\n      const hst = payHdepStale_(mine, curBy, key);   // 健保兩欄防舊分頁覆蓋（Codex 2026-12-11 擋項②）：要在上面補完「沒鍵＝保留」之後比\n      if (hst.length) { rejJob = { ok: false, error: 'master_health_stale', cells: hst.map(function (x) { return x.emp_id; }),\n        message: '這幾位的健保費或健保眷屬人數，在你打開這一頁之後已經被改過（可能是另一個分頁或另一個人）。為了不把兩欄存成對不上的組合（會多扣或少扣健保），這次整批沒有儲存。請重新整理頁面、重新載入員工設定後再改：'\n          + hst.map(function (x) { return x.name + '（' + x.emp_id + '）'; }).join('、') }; return; }\n      mine.forEach(function (m) { delete m.hdep_v; });\n      payBankKeep_(cur, mine, stMs);   // 匯款帳戶（2026-12-09）：一律沿用試算表現有值，送來的不採信（只有 payroll_bank_set 能改）\n      payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));",
  "        x[1].forEach(function (m) { const cs = curBy[key(m)] || []; if (cs.length === 1 && hasCol(cs[0], c)) m[c] = cs[0][c]; });\n      });\n      payBankKeep_(cur, mine, stMs);   // 匯款帳戶（2026-12-09）：一律沿用試算表現有值，送來的不採信（只有 payroll_bank_set 能改）\n      payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));"
 ],
 [
  "  }\n  if (rejJob) return rejJob;\n  const hv = payHdepTokMap_(mine);   // 有填眷屬的人才帶（沒人填＝回應跟改版前相同）\n  return hv ? { ok: true, count: mine.length, store: stMs, hdep_v: hv } : { ok: true, count: mine.length, store: stMs };\n}\n",
  "  }\n  if (rejJob) return rejJob;\n  return { ok: true, count: mine.length, store: stMs };\n}\n"
 ],
 [
  "  return out;\n}\n/* ── 健保扣款跟上個月不同：鎖定前先確認（Codex 2026-12-11 擋項①；第二輪 r2 補「沒得比」與指紋綁店月）──\n * 轉換只做一半（只填眷屬、健保費仍是含眷屬合計 → 多扣；只把健保費改成本人一口、眷屬沒填 → 少扣），單看主檔分不出來，\n * 但兩種都會讓「這個月的健保扣款」跟「上個月已鎖定的健保扣款」不同。鎖定前逐人看，三種情況列出（why）：\n *   'diff'  PAY_HCHG_FROM 起：上個月這家店整月已鎖定、這個人上個月有薪資列、上個月主檔算出來的健保（item_key health_ins、不含手動調整）> 0、\n *           跟這個月草稿不同 → 列。所有人都適用（沒填眷屬的人只會因為這條被列，跟第一輪相同）。\n *   'nodep' 有填眷屬（主檔眷屬欄不是空白／0，同 hdep_v 的 payHdepShown_）而且月份早於 PAY_HDEP_FROM（這些月份不乘眷屬，主管 12/11「維持12月起」）\n *           → 一律列（不管上月有沒有、是多少、相不相同；Codex r2 ③：10 月扣 0、11 月轉換後重算只扣本人 500 也要經過確認）。\n *           那幾個月算出來的必定只有本人一口，系統無從判斷那個月該不該含眷屬；金額照草稿，要不要補扣由主管決定（系統不自動乘）。\n *   'nocmp' 有填眷屬、PAY_HDEP_FROM 起，但沒有上月可比（上月這家店沒整月鎖定、這個人上月沒有薪資列、上月健保扣 0）→ 列。\n *           理由：12 月起金額雖照規則乘，但「主檔兩欄對不對」唯一的自動對照就是上月已鎖定的數字；沒得比時改由會計看一次。\n *           上月已鎖定且相同 → 不列（穩定之後每月不會多問）。\n *   沒填眷屬的人只有 'diff'；沒有上月可比 → 不比（跟第一輪、跟沒有這道防線時相同的鎖定回應）。\n * 列出就擋（health_changed）；畫面請會計看過按確定，送回同一份清單的指紋（confirm_health＝sig）才鎖，確認內容寫進鎖定那筆操作紀錄。\n * 指紋＝店｜月｜每人「工號:種類:上月>本月=口數x本人金額@主檔健保費|眷屬」（第二輪 C：別的店月、同金額不同口數組合、主檔兩欄不同都用不上）。\n *   指紋不是密碼：有管理金鑰的人自己組得出來；它只保證「按確定時看到的清單＝這次要鎖的清單」，防的是誤按，不是防有金鑰的人。\n * 金額一律照草稿，這裡不改任何數字。master＝payRead('master')（全部列；只看同店，同工號多列取最後一列＝跟試算時同一條）。 */\nvar PAY_HCHG_FROM = '2026-11';   // 'diff' 從 11 月起比：轉換後才重算 11 月的少扣、或 11 月就只做一半的轉換，都在 11 月鎖定時擋下\nfunction payHchgDep_(master, st) {   // 同店主檔「有填眷屬」的人：{工號: 主檔列}\n  const by = {}, dep = {};\n  (master || []).forEach(function (m) { if (m && payStore(m.store) === st) by[String(m.emp_id).trim()] = m; });\n  Object.keys(by).forEach(function (id) { const m = by[id]; if (Object.prototype.hasOwnProperty.call(m, 'health_dep') && payHdepShown_(m.health_dep)) dep[id] = m; });\n  return dep;\n}\nfunction payHchgList_(runs, items, ym, st, master) {\n  ym = String(ym);\n  const y = Number(ym.slice(0, 4)), mo = Number(ym.slice(5, 7));\n  const pv = mo === 1 ? (y - 1) + '-12' : y + '-' + ('0' + (mo - 1)).slice(-2);\n  const dep = payHchgDep_(master, st), anyDep = Object.keys(dep).length > 0;\n  const cmpOn = ym >= PAY_HCHG_FROM, prevOk = cmpOn && payMonthAllFinal_(runs, pv, st);\n  if (!prevOk && !anyDep) return { prev_ym: pv, list: [], sig: '' };   // 沒人填眷屬：跟第一輪相同（上月沒整月鎖定＝不比）\n  const hl = function (m) {\n    const o = {};\n    (items || []).forEach(function (i) {\n      if (String(i.ym) !== m || payStore(i.store) !== st || String(i.item_key) !== 'health_ins' || String(i.source) === 'manual') return;\n      const id = String(i.emp_id).trim(); (o[id] = o[id] || { amt: 0, qty: i.qty, rate: i.rate }).amt += payNum(i.amount);\n    });\n    return o;\n  };\n  const P = prevOk ? hl(pv) : {}, N = hl(ym), had = {};\n  if (prevOk) runs.forEach(function (r) { if (String(r.ym) === pv && payStore(r.store) === st) had[String(r.emp_id).trim()] = 1; });\n  const nodepM = ym < PAY_HDEP_FROM;\n  const out = [];\n  runs.forEach(function (r) {\n    if (String(r.ym) !== ym || payStore(r.store) !== st) return;\n    const id = String(r.emp_id).trim(), m = dep[id], p = P[id] ? Math.round(P[id].amt) : 0, x = N[id], n = x ? Math.round(x.amt) : 0;\n    if (out.some(function (o) { return o.emp_id === id; })) return;\n    const cmp = prevOk && !!had[id] && p > 0;\n    const why = m && nodepM ? 'nodep' : m && !cmp ? 'nocmp' : (cmp && p !== n) ? 'diff' : '';\n    if (!why) return;\n    const o = { emp_id: id, name: String(r.name || ''), prev: cmp ? p : null, now: n, qty: x && payNum(x.qty) > 1 ? payNum(x.qty) : null, rate: x && payNum(x.qty) > 1 ? payNum(x.rate) : null };\n    if (why !== 'diff') { o.why = why; o.ins = payNum(m.health_ins); o.dep = String(m.health_dep).trim(); o.tok = payHdepTok_(m); }   // 沒填眷屬的人列的內容跟第一輪相同（沒有這幾個鍵）\n    out.push(o);\n  });\n  out.sort(function (a, b) { return a.emp_id < b.emp_id ? -1 : a.emp_id > b.emp_id ? 1 : 0; });\n  return { prev_ym: pv, list: out, sig: out.length ? st + '|' + ym + '|' + out.map(function (o) {\n    return o.emp_id + ':' + (o.why || 'diff') + ':' + (o.prev == null ? '-' : o.prev) + '>' + o.now + (o.qty ? '=' + o.qty + 'x' + o.rate : '') + (o.tok ? '@' + o.tok : '');\n  }).join(',') : '' };\n}\nfunction payHchgMsg_(hc) {\n  const f = function (v) { return String(v).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ','); };\n  const L = hc.list, onlyDiff = !L.some(function (o) { return o.why; });\n  const line = function (o) {\n    const q = o.qty ? '（' + o.qty + ' 口 × ' + f(o.rate) + '）' : '';\n    if (!o.why) return o.name + '（' + o.emp_id + '）：上月 ' + f(o.prev) + ' → 本月 ' + f(o.now) + q;\n    const head = o.name + '（' + o.emp_id + '）：' + (o.prev != null ? '上月 ' + f(o.prev) + ' → ' : '') + '本月扣 ' + f(o.now) + q + '；';\n    return head + (o.why === 'nodep' ? '本月不乘眷屬（主檔健保費（本人）' + f(o.ins) + '＋眷屬 ' + o.dep + '，' + PAY_HDEP_FROM + ' 起的月份才乘）' : '上月沒有已鎖定的健保扣款可比');\n  };\n  const notes = [];\n  if (L.some(function (o) { return o.why === 'nodep'; })) notes.push('「本月不乘眷屬」：' + PAY_HDEP_FROM + ' 以前的月份只扣本人一口（主管決定「維持12月起」）。這個人在那個月如果已經有眷屬、應該扣合計，請先按「取消」，回報主管決定怎麼補扣（系統不會自動乘）。');\n  if (L.some(function (o) { return o.why === 'nocmp'; })) notes.push('「上月沒有可比」：上個月這家店還沒整月鎖定、這個人上個月沒有薪資列、或上個月沒扣健保；有填眷屬的人請對一下「健保費（本人）× 口數」是不是本人一口乘口數。');\n  return (onlyDiff ? '下面這幾位的健保扣款跟上個月（' + hc.prev_ym + '，已鎖定）不同，請先確認再鎖定。\\n' : '下面這幾位的健保扣款請先確認再鎖定（跟上個月 ' + hc.prev_ym + ' 已鎖定的不同、或有填健保眷屬人數但沒有可以對照的數字）。\\n')\n    + '如果是在改成「健保費（本人）＋健保眷屬人數」：健保費（本人）要填本人一口的金額、眷屬人數填幾人，兩欄都要改；只改一欄會多扣或少扣。\\n'\n    + L.map(line).join('\\n')\n    + (notes.length ? '\\n' + notes.join('\\n') : '')\n    + '\\n確認沒錯再按「確定」鎖定；不對請到「員工設定」改好、重新計算。';\n}\nfunction payHchgNote_(hc) {   // 寫進鎖定那筆操作紀錄（沒填眷屬的人格式跟第一輪相同：「E1 1000→2000」）\n  return '健保扣款跟上月不同已確認：' + hc.list.map(function (o) {\n    return o.emp_id + ' ' + (o.prev == null ? '無上月' : o.prev) + '→' + o.now + (o.why === 'nodep' ? '（不乘眷屬，主檔 ' + o.tok + '）' : o.why === 'nocmp' ? '（主檔 ' + o.tok + '）' : '');\n  }).join('、');\n}\n\n/* ── 選舉假名單的投票日清單（2026-11-22 Eason 選項 7B）──",
  "  return out;\n}\n\n/* ── 選舉假名單的投票日清單（2026-11-22 Eason 選項 7B）──"
 ],
 [
  "  payTmMark_('fin.g_recon');   // 打卡正本對帳\n  /* 健保扣款跟上個月已鎖定的不同 → 先確認再鎖（Codex 2026-12-11 擋項①，見 payHchgList_）。解鎖不擋。\n     放在所有「擋下不能鎖」的檢查（重算比對、補休、重複、缺單、有打卡沒核定、請假對帳、核定之後又核准的單 redo_days、疑似曠職、打卡正本對帳）之後、寫入鎖之前：\n     ①草稿已確定是用最新主檔算的；②會計只在其他檢查都過了才被問，按確定後重送仍會把上面每一道再檢查一次（confirm_health 只放行這一道）；\n     ③被上面任何一道擋下時還沒走到這裡，不會先問健保又被擋、白白用掉確認（2026-12-11 合 #329 鎖月擋時移到這裡，原本在重算比對之後）。 */\n  let HCHG_NOTE = '';\n  /* 第二輪（Codex r2 ③）：有填眷屬的人在 PAY_HCHG_FROM 以前的月份也要看（'nodep'）；沒人填眷屬、月份又早於 PAY_HCHG_FROM → 不讀 run／item（跟改版前一樣） */\n  const mstH = lock ? payRead('master') : null;\n  if (lock && (String(ym) >= PAY_HCHG_FROM || Object.keys(payHchgDep_(mstH, stF)).length)) {\n    const hc = payHchgList_(payRead('run'), payRead('item'), ym, stF, mstH);\n    if (hc.list.length && String(body.confirm_health || '') !== hc.sig)\n      return { ok: false, error: 'health_changed', list: hc.list, sig: hc.sig, prev_ym: hc.prev_ym, message: payHchgMsg_(hc) };\n    if (hc.list.length) HCHG_NOTE = payHchgNote_(hc);\n  }\n  let n = 0, savedSnap = null, already = false, elecChanged = false, runChanged = false;",
  "  payTmMark_('fin.g_recon');   // 打卡正本對帳\n  let n = 0, savedSnap = null, already = false, elecChanged = false, runChanged = false;"
 ],
 [
  "    if (!n) return;\n    payAppend('audit', [{ ts: nowTaipeiIso(), ym: ym, action: lock ? 'lock' : 'unlock',\n                          operator: String(body.operator || 'admin'), reason: String(body.reason || '') + (HCHG_NOTE ? (body.reason ? '；' : '') + HCHG_NOTE : ''), store: stF }]);\n    /* 損益系統快照（T14，Eason 2026-09-25 選方案 C）：只在「鎖定」（不是解鎖）且前端有送\n       cost_snapshot 時才寫新快照。鎖定本身在上面已經完成了，快照寫入失敗絕對不可以讓鎖定",
  "    if (!n) return;\n    payAppend('audit', [{ ts: nowTaipeiIso(), ym: ym, action: lock ? 'lock' : 'unlock',\n                          operator: String(body.operator || 'admin'), reason: String(body.reason || ''), store: stF }]);\n    /* 損益系統快照（T14，Eason 2026-09-25 選方案 C）：只在「鎖定」（不是解鎖）且前端有送\n       cost_snapshot 時才寫新快照。鎖定本身在上面已經完成了，快照寫入失敗絕對不可以讓鎖定"
 ]
];
module.exports = function stripHealthDep(src) {
  src = require('./strip-lo-timing')(String(src));   // 2026-12-12 請假選項計時（perf/leave-opt-timing）疊在最上面，先拿掉；原始碼本來就沒有＝原樣
  src = require('./strip-shadow-w4')(src);   // 2026-12-12 影子匯出 w4（feat/payshadow-w4）：同上先拿掉；原始碼本來就沒有＝原樣
  if (!/health_dep|payHealthDed_/.test(src)) return src;
  let s = src;
  if (/payHdepStale_|PAY_HCHG_FROM/.test(s)) PRE_GUARDS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-health-dep：防線第 ' + (i + 1) + ' 段應該剛好出現 1 次，實際 ' + n + ' 次');
    s = s.replace(p[0], function () { return p[1]; });
  });
  PAIRS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-health-dep：第 ' + (i + 1) + ' 段應該剛好出現 1 次，實際 ' + n + ' 次');
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (/health_dep|payHealthDed_|PAY_HDEP_|payHdepStale_|PAY_HCHG_|hdep_v/.test(s)) throw new Error('strip-health-dep：拿完還有健保眷屬人數的字樣');
  return s;
};
/* 只拿掉 2026-12-11 三道防線（PRE_GUARDS），保留 #318 健保眷屬人數本身：給「本版＝90d02c7（#318）＋別的功能＋防線」的逐字比對用（tests/redo-lock.test.js ⑤）。
 * 沒有防線字樣＝原樣回傳；有就每段剛好 1 次，對不上丟錯；拿完不可再有防線字樣。 */
module.exports.guards = function stripHdepGuards(src) {
  let s = require('./strip-lo-timing')(String(src));   // 2026-12-12 請假選項計時：同上先拿掉
  s = require('./strip-shadow-w4')(s);   // 2026-12-12 影子匯出 w4：同上先拿掉
  if (!/payHdepStale_|PAY_HCHG_FROM/.test(s)) return s;
  PRE_GUARDS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-health-dep.guards：防線第 ' + (i + 1) + ' 段應該剛好出現 1 次，實際 ' + n + ' 次');
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (/payHdepStale_|PAY_HCHG_|hdep_v|HCHG_NOTE/.test(s)) throw new Error('strip-health-dep.guards：拿完還有防線字樣');
  return s;
};
