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
module.exports = function stripHealthDep(src) {
  if (!/health_dep|payHealthDed_/.test(src)) return src;
  let s = src;
  PAIRS.forEach(function (p, i) {
    const n = s.split(p[0]).length - 1;
    if (n !== 1) throw new Error('strip-health-dep：第 ' + (i + 1) + ' 段應該剛好出現 1 次，實際 ' + n + ' 次');
    s = s.replace(p[0], function () { return p[1]; });
  });
  if (/health_dep|payHealthDed_|PAY_HDEP_/.test(s)) throw new Error('strip-health-dep：拿完還有健保眷屬人數的字樣');
  return s;
};
