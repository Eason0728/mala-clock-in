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
    "  const usedBs = payEmpReused_(add, [], stBs, null, '');   // 這個編號在本店的薪資紀錄是另一個人（2026-12-25 定案：換人一律給新工號）→ 整批不帶入\n" +
    "  if (usedBs.block.length) return payEmpReusedErr_(usedBs.block);\n",
   "  let add = pick(payRead('master'));\n" +
    "  if (!add.length) return { ok: true, added: 0, names: [] };\n"],
  ["  let rejJob = null;\n" +
    "  const clockMs = payEmpClockFor_(mine, stMs);   // 有新編號才在鎖外讀本店打卡名冊（換人沿用舊工號的檢查，見 payEmpReused_）；沒有新編號＝null、不讀\n" +
    "  if (clockMs && clockMs.ok === false) return clockMs;\n" +
    "  try {\n" +
    "    if (!payWriteLocked_(body.confirm_rename ? ['master', 'run', 'input', 'audit'] : ['master'], function () {\n" +
    "      const key = function (r) { return payStore(r.store) + '|' + String(r.emp_id).trim(); };\n" +
    "      const cur = payDupPick_(payRead('master'), mine, key);   // 表上已經有兩列同編號、這次只送其中一位：先認出是哪一列（平常原樣）\n",
   "  let rejJob = null;\n" +
    "  try {\n" +
    "    if (!payWriteLocked_(['master'], function () {\n" +
    "      const cur = payRead('master');\n" +
    "      const key = function (r) { return payStore(r.store) + '|' + String(r.emp_id).trim(); };\n"],
  ["      const dupE = payDupEmp_(cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine)).filter(function (x) { return mine.some(function (m) { return key(m) === x.key; }); });\n" +
    "      if (dupE.length) { rejJob = payDupEmpErr_(dupE, true); return; }   // 存進去會變成同店同工號兩列：不存\n" +
    "      const reu = payEmpReused_(mine, cur, stMs, clockMs, body.confirm_rename);   // 換人沿用舊工號／只改姓名（題 1、題 2）\n" +
    "      if (reu.block.length) { rejJob = payEmpReusedErr_(reu.block); return; }\n" +
    "      const hst = payHdepStale_(mine, curBy, key);",
   "      const hst = payHdepStale_(mine, curBy, key);"],
  ["      if (reu.ask.length && !reu.confirmed) { rejJob = { ok: false, error: 'rename_confirm', list: reu.ask, sig: reu.sig, message: payRenameAskMsg_(reu.ask) }; return; }   // 放最後：其他檢查都過了才問\n" +
    "      payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));\n" +
    "      if (reu.ask.length) payAppend('audit', payRenameAudit_(reu.ask, now, stMs, body.operator));\n",
   "      payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));\n"],
  ["    if (usedElse[id]) why.push('編號 ' + id + ' 已經出現在 ' + usedElse[id] + ' 的薪資資料');\n" +
    "    const hireYm = hire ? hire.slice(0, 7) : '';\n" +
    "    const usedBy = payEmpRunName_(o.runs, st, id, nm);   // 本店薪資紀錄裡這個編號是另一個人（2026-12-25 定案：換人一律給新工號）\n" +
    "    if (usedBy.other) why.push('編號 ' + id + ' 在本店的薪資紀錄是「' + usedBy.other + '」的，換人請給新工號');\n" +
    "    else if (!usedBy.same && hireYm && payEmpHasInput_(o.inputs, st, id, hireYm)) why.push('編號 ' + id + ' 在到職月以前已經有工時資料、查不到是誰的，請確認是不是同一個人（換人請給新工號；同一個人請按「帶入」）');\n",
   "    if (usedElse[id]) why.push('編號 ' + id + ' 已經出現在 ' + usedElse[id] + ' 的薪資資料');\n" +
    "    const hireYm = hire ? hire.slice(0, 7) : '';\n"],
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
    "    const nd = payApprovedNameDiff_(stM, ym, masterM);\n" +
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
  ["/** 加班月表：有店試算失敗時（例：名單兩列同編號），那些人沿用分頁上同一週期的舊數字；不然他從表上消失，打卡端就不擋了（2027-01-02）。\n" +
    " *  rows＝這次算出來的（第 0 列表頭）、before＝分頁舊內容、keep＝{失敗店主檔姓名去空白:true}、start＝這一期起日。\n" +
    " *  這次沒有他的列＝舊列照抄（日期留上次成功那天，打卡端就不會把舊的「休息日」當今天的）；有（別家店算出一部分）＝時數取大的。 */\n" +
    "function payOtCarry_(rows, before, keep, start) {\n" +
    "  const out = rows.slice(), at = Object.create(null);\n" +
    "  out.forEach(function (r, i) { if (i) at[r[0]] = i; });\n" +
    "  (before || []).slice(1).forEach(function (r) {\n" +
    "    const nm = String(r[0] || '');\n" +
    "    if (!keep[nm] || normCellDate(r[5]) !== start) return;\n" +
    "    const i = at[nm];\n" +
    "    if (i === undefined) { at[nm] = out.length; out.push(r.slice(0, 7)); }\n" +
    "    else if (payNum(r[1]) > payNum(out[i][1])) out[i] = [nm, r[1]].concat(out[i].slice(2));\n" +
    "  });\n" +
    "  return out;\n" +
    "}\n", ""],
  ["  const keep = Object.create(null);   // 試算失敗的店的人（主檔姓名）：下面沿用分頁上的舊數字（payOtCarry_）\n" +
    "  if (errors.length) payRead('master').forEach(function (m) { if (errors.indexOf(payStore(m.store)) >= 0) keep[String(m.name || '').replace(/\\s/g, '')] = true; });\n", ""],
  ["      const nc = Math.max(7, lastC);\n" +
    "      const before = last && lastC ? sh.getRange(1, 1, last, nc).getValues() : [];   // 先留舊內容再設格式（設 '@' 會改變日期格讀回的樣子）\n" +
    "      const put = errors.length ? payOtCarry_(rows, before, keep, range.start) : rows;\n" +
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
