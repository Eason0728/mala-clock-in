/* 自訂加薪／扣款每月沿用（2026-12-28，PAY_CARRY_FROM／payCarry*_）從 Payroll.gs 拿掉之後的原始碼（＝改動前 8710df3，逐位元組）。
 * 給「跟某個舊基準逐字相同／函式清單」那幾支測試用：它們守的是別的功能沒動到；本功能的行為由 tests/custom-carry.test.js 守（含「2026-11 以前跟改動前逐字相同」）。
 * 接在每條 strip 鏈的根（strip-attach-owner 開頭）。函式區段用 BEGIN／END 標記切；其他每一處是［改動後, 改動前］一對。
 * 一處都沒有（本來就是舊寫法、或別的檔）＝原樣回傳；只剩一部分（不是剛好各 1 次）就丟錯，不會靜靜放過。 */
'use strict';
const BEGIN = '/* ═══════════════════ 自訂加薪／扣款每月沿用（2026-12-28）BEGIN';
const END = '/* ═══════════════════ 自訂加薪／扣款每月沿用 END ═══════════════════ */\n\n';
const PAIRS = [
  ["            'hours_manual',\n            // custom_own（2026-12-28 自訂加扣每月沿用）：這一列的自訂加薪／扣款由當月作主（填過或清掉過）的記號，見 payCarryMark_。\n            // 後加欄（PAY_LATE_COLS_）：沒有人需要記號就不建欄。\n            'custom_own'],\n  audit:",
    "            'hours_manual'],\n  audit:"],
  ["PAY_LATE_COLS_.input = ['custom_own'];   // 工時分頁的後加欄（自訂加扣沿用，2026-12-28）\nvar PAY_LATE_COL_LABEL_ = {",
    "var PAY_LATE_COL_LABEL_ = {"],
  ["health_dep: '健保眷屬人數', custom_own: '自訂加扣當月作主記號' };\nfunction payColLetter_",
    "health_dep: '健保眷屬人數' };\nfunction payColLetter_"],
  ["  const inp = !!info && info.name === 'custom_own';   // 工時分頁的後加欄（2026-12-28）：說對分頁名稱\n  const e = new Error((inp ? '工時分頁的' : '薪資主檔的') + (PAY_LATE_COL_LABEL_[info && info.name] || '職務加給') + '欄位對不上，這次沒有儲存：' + info.why + '。請在試算表 ' + (inp ? 'payroll_input' : 'payroll_master') + ' 整理表頭後再存。');\n",
    "  const e = new Error('薪資主檔的' + (PAY_LATE_COL_LABEL_[info && info.name] || '職務加給') + '欄位對不上，這次沒有儲存：' + info.why + '。請在試算表 payroll_master 整理表頭後再存。');\n"],
  ["    const cols = PAY_SHEETS[kind].filter(function (c) { return c !== 'custom_own'; });   // 工時分頁的後加欄（2026-12-28）：有人清掉過沿用值才建\n    payEnsureCols_(sh, cols.length);   // 新分頁預設只有 26 欄（A–Z），主檔已超過\n    sh.getRange(1, 1, 1, cols.length).setValues([cols]);\n",
    "    payEnsureCols_(sh, PAY_SHEETS[kind].length);   // 新分頁預設只有 26 欄（A–Z），主檔已超過\n    sh.getRange(1, 1, 1, PAY_SHEETS[kind].length).setValues([PAY_SHEETS[kind]]);\n"],
  ["function payAttVer_(ym, st, carry) {   // carry（2026-12-28）：這個月沿用自上個月的值（payCarryMap_().map）也算進版本——開頁後上個月改過、或上線前就開著的分頁，存檔會請人重新整理；沒有沿用＝跟改版前同一個值\n  const cols = PAY_SHEETS.input.filter(function (c) { return c !== 'custom_own'; });\n  let h = 0x811c9dc5, n = 0;",
    "function payAttVer_(ym, st) {\n  const cols = PAY_SHEETS.input;\n  let h = 0x811c9dc5, n = 0;"],
  ["    const s = cols.map(function (c) { const v = r[c]; return (v instanceof Date) ? v.toISOString() : String(v == null ? '' : v); }).join('\\u0001')\n      + (r.custom_own ? '\\u0001' + r.custom_own : '') + '\\u0002';\n    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }\n  });\n  const cs = Object.keys(carry || {}).sort().map(function (k) { return k + payCarryKey_(carry[k]); }).join('\\u0002');\n  for (let i = 0; i < cs.length; i++) { h ^= cs.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }\n  return n",
    "    const s = cols.map(function (c) { const v = r[c]; return (v instanceof Date) ? v.toISOString() : String(v == null ? '' : v); }).join('\\u0001') + '\\u0002';\n    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }\n  });\n  return n"],
  ["  const CARRY = payCarryApply_(ym, st, inputs);   // 自訂加扣沿用上個月（2026-12 起；之前回 null、inputs 不動）\n  const master = payMasterOut_(payRead('master').filter(function (m) { return payStore(m.store) === st; }));\n  const res = { ok: true, ym: ym, store: st, inputs: inputs, master: master };\n  { const cv = payCarryView_(CARRY, null); if (cv) res.custom_carry = cv; }\n  if (FW && payAttFwOn_(ym) && payXsupOn_(ym)) { res.att_fmt = 2; res.att_ver = payAttVer_(ym, st, CARRY && CARRY.map); }",
    "  const master = payMasterOut_(payRead('master').filter(function (m) { return payStore(m.store) === st; }));\n  const res = { ok: true, ym: ym, store: st, inputs: inputs, master: master };\n  if (FW && payAttFwOn_(ym) && payXsupOn_(ym)) { res.att_fmt = 2; res.att_ver = payAttVer_(ym, st); }"],
  ["  /* 自訂加扣沿用（2026-12-28，2026-12 起）：跟沿用值一樣＝沒動過，不存；不一樣（含清掉）＝當月作主，記 custom_own。\n     整月清除（清除鈕：inputs 空、沒帶 att_save）＝記號也一起清，回到沿用上個月。 */\n  const CON = payCarryOn_(ym), CMAP = CON ? payCarryMap_(ym, st).map : {}, CROW = {};\n  if (CON) payRead('input').forEach(function (r) { if (String(r.ym) === ym && payStore(r.store) === st) CROW[String(r.emp_id)] = r; });\n  const CLEAR = !Object.keys(inputs).length && body.att_save !== 1;\n  const fwEd = {};   // 逐欄手填列",
    "  const fwEd = {};   // 逐欄手填列"],
  ["      fwEd[emp] = PAY_ATT_PUNCH_COLS.filter(function (k) { return ed[k]; }).length;\n    }\n    if (CON) payCarrySave_(r, a, CROW[emp], CMAP[emp], FW);\n    return r;\n  }).filter(function (r) {\n    // 只剩「自訂加扣由當月作主」記號的人：留一列但本店時數照打卡（同「僅 support」列），不可以略過（略過＝記號不見、又沿用回來）\n    if (r.custom_own && payInputRowBlank_(r) && r.support === '[]' && (fwEd[r.emp_id] === 0 || (colHome && !colHome[r.emp_id]))) { r.hours_manual = '0'; PAY_ATT_PUNCH_COLS.forEach(function (k) { r[k] = 0; }); return true; }",
    "      fwEd[emp] = PAY_ATT_PUNCH_COLS.filter(function (k) { return ed[k]; }).length;\n    }\n    return r;\n  }).filter(function (r) {"],
  ["    r.hours_manual = '0';\n    return true;\n  });\n  const nSaved = rows.length;\n  if (CON && !CLEAR) payCarryOmitted_(ym, st, inputs, CROW, CMAP, FW, now).forEach(function (r) { rows.push(r); });\n  payTmMark_('input.build');   // 組工時列\n  payTmCnt_('input.rows', rows.length);",
    "    r.hours_manual = '0';\n    return true;\n  });\n  payTmMark_('input.build');   // 組工時列\n  payTmCnt_('input.rows', rows.length);"],
  ["  let lockedNow = false, verConflict = false, verOut = '', carryOut = null;\n  const verNow = function () { carryOut = CON ? payCarryMap_(ym, st).map : null; return payAttVer_(ym, st, carryOut); };\n  try { if (!payWriteLocked_(['input', 'run'], function () {\n    if (payMonthLocked_(payRead('run'), ym, st)) { lockedNow = true; return; }   // 鎖外查完到拿到寫鎖之間被鎖定\n    if (verIn !== null && verNow() !== verIn) { verConflict = true; return; }   // 開頁之後有人存過／清除過（新版頁面才比）\n    payReplaceAll",
    "  let lockedNow = false, verConflict = false, verOut = '';\n  if (!payWriteLocked_(['input', 'run'], function () {\n    if (payMonthLocked_(payRead('run'), ym, st)) { lockedNow = true; return; }   // 鎖外查完到拿到寫鎖之間被鎖定\n    if (verIn !== null && payAttVer_(ym, st) !== verIn) { verConflict = true; return; }   // 開頁之後有人存過／清除過（新版頁面才比）\n    payReplaceAll"],
  ["    if (FW) verOut = verNow();   // 寫完重讀（payReplaceAll 已清快取），回給畫面當下一次存檔的版本\n  })) return PAY_BUSY_; }\n  catch (err) { if (err && err.pay_code) return { ok: false, error: err.pay_code, message: String(err.message || err) }; throw err; }   // custom_own 欄位對不上：一格都沒寫",
    "    if (FW) verOut = payAttVer_(ym, st);   // 寫完重讀（payReplaceAll 已清快取），回給畫面當下一次存檔的版本\n  })) return PAY_BUSY_;"],
  ["  if (FW) {\n    const fres = { ok: true, ym: ym, store: st, count: nSaved, att_ver: verOut };\n    if (carryOut && Object.keys(carryOut).length) fres.carry = carryOut;   // 存完之後還有哪些人是沿用上個月（畫面標示用）\n    return fres;\n  }\n  return { ok: true, ym: ym, store: st, count: nSaved };",
    "  if (FW) return { ok: true, ym: ym, store: st, count: rows.length, att_ver: verOut };\n  return { ok: true, ym: ym, store: st, count: rows.length };"],
  ["(supOnly && !sup.length && !r.custom_own) ? rest : rest.concat([r])",
    "(supOnly && !sup.length) ? rest : rest.concat([r])"],
  ["  const CARRY = payCarryApply_(ym, st, collected), CARRY_BY = {};   // 自訂加扣沿用上個月（2026-12 起；之前回 null、collected 不動）\n  // 手動明細（下面保留 manual、只重建 auto 也用這一份）；在職天數 0 的人",
    "  // 手動明細（下面保留 manual、只重建 auto 也用這一份）；在職天數 0 的人"],
  ["    if (CARRY && c._carry) {   // 沿用值：畫面送來的未存修改照用（off），沒看過沿用值的舊分頁送空白不算清掉\n      const off = payCarryCalc_(att, o, c._carry);\n      CARRY_BY[String(e.emp_id)] = off.length ? Object.assign({}, c._carry, { off: off }) : c._carry;\n    }\n    if (c.kz_void) att.kz_void = true;      // 曠職（2026-11-26）：只有歸集值、手動列蓋不掉；沒有就不加欄位\n",
    "    if (c.kz_void) att.kz_void = true;      // 曠職（2026-11-26）：只有歸集值、手動列蓋不掉；沒有就不加欄位\n"],
  ["  /* 自訂加扣沿用（2026-12-28）：這份草稿用了哪些沿用值記進 ot_info.carry（開頁判斷過期、鎖定前清單、鎖定後顯示都讀這份）；\n     當月自訂加薪資料壞掉的人記 ot_info.custom_err（鎖定前擋）。金額上面已經算好，這裡不動。 */\n  if (CARRY) results.forEach(function (r) {\n    const id = String(r.emp_id), k = CARRY_BY[id], bad = (collected[id] || {}).custom_add_more_error;\n    if (!k && !bad) return;\n    if (!r.ot_info) r.ot_info = {};\n    if (k) r.ot_info.carry = k;\n    if (bad) r.ot_info.custom_err = bad;\n  });\n\n  /* r7：每人這次實際採計的請款逐筆存進 ot_info.xsup",
    "  /* r7：每人這次實際採計的請款逐筆存進 ot_info.xsup"],
  ["  { const cv = payCarryView_(CARRY, results); if (cv) res.custom_carry = cv; }   // 本月沿用清單（2026-12 起、有才帶）\n  if (XSA) res.support_auto = XSA;\n  if (ASOF_INFO) res.asof",
    "  if (XSA) res.support_auto = XSA;\n  if (ASOF_INFO) res.asof"],
  ["    if (o.carry || o.custom_err) base.push(['carry', payCarryKey_(o.carry), (o.carry && o.carry.off) || [], o.custom_err || '']);   // 沿用的名稱改了、金額沒變也要重算（2026-12 起、有才加）\n    if (o.comp_xerr) base.push('comp_xerr');",
    "    if (o.comp_xerr) base.push('comp_xerr');"],
  ["  const CARRY = payCarryApply_(ym, stM, inputs);   // 自訂加扣沿用上個月（2026-12 起；之前回 null、inputs 不動）\n  const attVer = FW ? payAttVer_(ym, stM, CARRY && CARRY.map) : '';",
    "  const attVer = FW ? payAttVer_(ym, stM) : '';"],
  ["  /* 自訂加扣沿用（2026-12-28）：草稿用的沿用值跟現在推算的不同（上個月改過、剛上線）→ 開頁自動重算一次；沒重算成功標 carry_stale（同 elec_stale：畫面不顯示舊數字、不能匯出、不能鎖定；鎖定另有 payLockStale_ 擋）。已鎖定不動。 */\n  let carryStale = false, carryRecalc = false;\n  if (run && run.status !== 'final' && payCarryStale_(CARRY, run.results)) {\n    let calc = null;\n    payTmMark_('month.recalc_check');\n    if (!triedCalc) { triedCalc = true; try { calc = handlePayrollCalc({ admin_key: body.admin_key, ym: ym, store: stM }); } catch (e) { Logger.log('carry recalc in month: ' + e); } }   // 上面剛重算失敗過就不再算第二次，直接標過期\n    if (calc && calc.ok) { carryRecalc = true; run = (calc.results || []).length ? { results: calc.results, status: 'draft' } : null; if (run && calc.asof && calc.asof.as_of) run.as_of = calc.asof.as_of; }\n    else carryStale = true;\n  }\n  /* 選舉假名單改過、草稿還是舊名單算的（例：",
    "  /* 選舉假名單改過、草稿還是舊名單算的（例："],
  ["  { const cv = payCarryView_(CARRY, run ? run.results : null); if (cv) resM.custom_carry = cv; }   // 本月沿用清單（2026-12 起、有才帶）\n  if (carryRecalc) resM.carry_recalc = true;   // 這次開頁因沿用值不同重算過草稿\n  if (carryStale) resM.carry_stale = true;     // 該重算但沒成功：畫面不顯示舊數字，請人按重新計算\n  payTmMark_('month.resp_build');   // 回應其他欄位",
    "  payTmMark_('month.resp_build');   // 回應其他欄位"],
  ["  /* 自訂加扣沿用上個月（2026-12-28，2026-12 起）：資料壞掉的擋；有沿用項要會計看過清單再鎖（confirm_carry＝清單指紋）。\n     放在健保確認旁邊、所有「擋下不能鎖」的檢查之後：草稿已確定是用最新的沿用值算的。解鎖不看。 */\n  if (lock && payCarryOn_(ym)) {\n    const cl = payCarryLock_(ym, stF, payRead('run'), body.confirm_carry);\n    if (cl && !cl.ok) return cl;\n    if (cl) HCHG_NOTE = cl.note + (HCHG_NOTE ? '；' + HCHG_NOTE : '');\n  }\n  let n = 0, savedSnap = null, already = false,",
    "  let n = 0, savedSnap = null, already = false,"],
  /* carry_stale 比照 elec_stale（payroll_status、鎖定與重算的寫鎖內、儀表板趨勢、集團總覽、跨店支援帳） */
  [" rows, run_at, elec_stale }（2026-12 起多帶 carry_stale）：\n",
    " rows, run_at, elec_stale }：\n"],
  [" *    carry_stale＝草稿不是用現在的沿用值算的（自訂加扣每月沿用；同 payroll_month 的判斷，已鎖定一律 false）。\n",
    ""],
  ["  const resS = { ok: true, ym: ym, store: st, status: status, rows: mine.length, run_at: at, elec_stale: elecStale };\n  if (payCarryOn_(ym)) {   // 自訂加扣沿用（2026-12 起才帶、才讀表）：一樣用不建分頁的讀法，每張表最多讀一次；讀不到＝查不到，不可以當成沒過期\n    const memo = { run: runs };\n    try { resS.carry_stale = status === 'draft' && payRunCarryStale_(mine, ym, st, function (k) { return memo[k] || (memo[k] = payReadNoCreate_(k)); }); }\n    catch (e) { return { ok: false, error: 'status_read_failed' }; }\n  }\n  return resS;\n",
    "  return { ok: true, ym: ym, store: st, status: status, rows: mine.length, run_at: at, elec_stale: elecStale };\n"],
  ["elecChanged = false, runChanged = false, carryChanged = false;",
    "elecChanged = false, runChanged = false;"],
  ["    /* 自訂加扣沿用（2026-12 起）：鎖外比對（payLockStale_）之後，上個月的自訂項、本月的「不沿用」、上個月的鎖定狀態或到離職日被改了 → 不鎖（同上面選舉假名單）。\n       三張表在這把鎖裡重讀，不用鎖外讀過的那份。 */\n    if (lock && payCarryOn_(ym)) { ['input', 'item', 'master'].forEach(payInvalidate); if (payRunCarryStale_(rows, ym, stF)) { carryChanged = true; return; } }\n",
    ""],
  ["  if (carryChanged) return { ok: false, error: 'stale_run', list: [], message: '試算後沿用的自訂加薪／扣款有改過，不能直接鎖定。請重新計算、確認新數字後再鎖定。' };\n",
    ""],
  [" *                              carry＝草稿的自訂加扣沿用值是舊的（payRunCarryStale_，同上：跟該店自己那頁變 has:false 同一個判斷），要重新計算；\n",
    ""],
  ["      else if (payRunCarryStale_(rs, ym, s)) L.why = 'carry';\n",
    ""],
  ["    if (payRunCarryStale_(rs, ym, st)) return { ym: ym, has: false };   // 自訂加扣的沿用值改過、草稿還是舊的：同上\n",
    ""],
  ["    if (rs.length && payRunCarryStale_(rs, ym, code)) rs = [];   // 自訂加扣的沿用值改過、草稿還是舊的：同上\n",
    ""],
  ["  let elecChanged = false, carryChanged = false;\n  const wrote =",
    "  let elecChanged = false;\n  const wrote ="],
  ["    // 算的這段時間沿用的來源被改了（上個月的自訂項、本月按了不沿用、上個月剛鎖定、到離職日）→ 不寫這份草稿（2026-12 起；run、item 這把鎖已重讀）\n    if (CARRY) { payInvalidate('input'); payInvalidate('master'); if (payRunCarryStale_(runRows, ym, st)) { carryChanged = true; return; } }\n    const mineOut = function (r) { return String(r.ym) !== ym || payStore(r.store) !== st; };\n    /* 有選舉假名單",
    "    const mineOut = function (r) { return String(r.ym) !== ym || payStore(r.store) !== st; };\n    /* 有選舉假名單"],
  ["    if (ELEC_FP || payRunElecFp_(runNow, ym, st) || CARRY) {   // CARRY：彙總裡的 ot_info.carry 也是「這份草稿用哪些沿用值」的指紋，同樣最後才寫\n",
    "    if (ELEC_FP || payRunElecFp_(runNow, ym, st)) {\n"],
  ["  if (elecChanged) return { ok: false, error: 'hol_emp_changed', message: '計算途中選舉假名單有改過，這次重算沒有寫入，請再按一次重新計算' };\n  if (carryChanged) return { ok: false, error: 'carry_changed', message: '計算途中沿用的自訂加薪／扣款有改過，這次重算沒有寫入，請再按一次重新計算' };\n",
    "  if (elecChanged) return { ok: false, error: 'hol_emp_changed', message: '計算途中選舉假名單有改過，這次重算沒有寫入，請再按一次重新計算' };\n"],
  /* 薪資影子匯出 w6（同一個功能：沿用的有效金額另出一張表）；W6 常數那一整段用 CUT 切 */
  ["const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_, w3: PAY_SHADOW_W3_, w4: PAY_SHADOW_W4_, w5: PAY_SHADOW_W5_, w6: PAY_SHADOW_W6_ };\n",
    "const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_, w3: PAY_SHADOW_W3_, w4: PAY_SHADOW_W4_, w5: PAY_SHADOW_W5_ };\n"],
  ["const PAY_SHADOW_W3_MAX_ = { run_hist: 30000, payout_hist: 20000, emp_stores: 20000, marriage_event: 5000, custom_carry: 20000 };\n",
    "const PAY_SHADOW_W3_MAX_ = { run_hist: 30000, payout_hist: 20000, emp_stores: 20000, marriage_event: 5000 };\n"],
  ["      const got = payShadowReadBounded_(shs[i], CARRY ? payShadowCarryCols_(p, wl) : p.cols || wl[p.out], p.spec, ym, budget, curYm, req);\n",
    "      const got = payShadowReadBounded_(shs[i], p.cols || wl[p.out], p.spec, ym, budget, curYm, req);\n"],
  ["        : (t === 'item' && (ver === 'w5' || W6)) ? wl[t].filter(function (c) { return (c !== 'item_label' || payShadowItemTextOk_(r, PAY_SHADOW_ITEM_LABEL_KEYS_)) && (c !== 'memo' || payShadowItemTextOk_(r, PAY_SHADOW_ITEM_MEMO_KEYS_)); })   // w5：名稱與備註走允許清單（source 剛好是 auto 且 item_key 在清單內才出）；source＝auto 的列也可能含會計自填文字\n",
    "        : (t === 'item' && ver === 'w5') ? wl[t].filter(function (c) { return (c !== 'item_label' || payShadowItemTextOk_(r, PAY_SHADOW_ITEM_LABEL_KEYS_)) && (c !== 'memo' || payShadowItemTextOk_(r, PAY_SHADOW_ITEM_MEMO_KEYS_)); })   // w5：名稱與備註走允許清單（source 剛好是 auto 且 item_key 在清單內才出）；source＝auto 的列也可能含會計自填文字\n"],
  ["  return { ok: true, format: PAY_SHADOW_FORMAT_, whitelist_version: W6 ? 'w6' : ver === 'w5' ? 'w5' : ver === 'w4' ? 'w4' : 'w3', ym: ym,\n",
    "  return { ok: true, format: PAY_SHADOW_FORMAT_, whitelist_version: ver === 'w5' ? 'w5' : ver === 'w4' ? 'w4' : 'w3', ym: ym,\n"],
  ["  if (ver === 'w6') return payShadowExportW3_(ym, curYm, 'w6');   // w6＝w5 的讀法與轉換，多一張 custom_carry（自訂加扣沿用的有效金額）\n",
    ""],
  ["  const W6 = ver === 'w6', CARRY = W6 && payCarryOn_(ym);   // CARRY：請求月有沒有「自訂加扣沿用」（2026-12 起）\n  const wl = W6 ? PAY_SHADOW_W6_ : ver === 'w5' ? PAY_SHADOW_W5_ : ver === 'w4' ? PAY_SHADOW_W4_ : PAY_SHADOW_W3_;\n",
    "  const wl = ver === 'w5' ? PAY_SHADOW_W5_ : ver === 'w4' ? PAY_SHADOW_W4_ : PAY_SHADOW_W3_;\n"],
  ["      if (t === 'run' && o.ot_info) o.ot_info = payShadowOtInfo_(o.ot_info);\n",
    ""],
  ["  if (W6) tables.custom_carry = CARRY ? payShadowCarryRows_(ym, raw) : [];\n  const extra = ['run_hist', 'payout_hist', 'emp_stores', 'marriage_event'].concat(W6 ? ['custom_carry'] : []);\n",
    "  const extra = ['run_hist', 'payout_hist', 'emp_stores', 'marriage_event'];\n"],
];
const CUT = ['/* w6（2026-12-28；主管同日「薪資影子同步也一起做」）', '/* w5 item_label／memo 的允許清單（逐一列名；'];   // 從頭切到尾（不含尾）
const cnt = (s, x) => s.split(x).length - 1;
module.exports = function stripCustomCarry(src) {
  let s = String(src);
  if (cnt(s, 'payCarry') === 0 && cnt(s, 'PAY_CARRY_') === 0) return s;
  const one = (x, what) => { const n = cnt(s, x); if (n !== 1) throw new Error('strip-custom-carry：' + what + ' 應該剛好 1 次，實際 ' + n + ' 次'); };
  one(BEGIN, '區段開頭'); one(END, '區段結尾');
  PAIRS.slice().reverse().forEach((p, i) => { one(p[0], '第 ' + (PAIRS.length - i) + ' 處'); s = s.split(p[0]).join(p[1]); });
  const a = s.indexOf(BEGIN), b = s.indexOf(END);
  if (b < a) throw new Error('strip-custom-carry：區段標記順序不對');
  s = s.slice(0, a) + s.slice(b + END.length);
  one(CUT[0], 'w6 區段開頭'); one(CUT[1], 'w6 區段結尾');
  s = s.slice(0, s.indexOf(CUT[0])) + s.slice(s.indexOf(CUT[1]));
  if (/payCarry|PAY_CARRY_|custom_own|custom_carry|PAY_SHADOW_W6_|payShadowOtInfo_|'w6'/.test(s)) throw new Error('strip-custom-carry：還有殘留');
  return s;
};
