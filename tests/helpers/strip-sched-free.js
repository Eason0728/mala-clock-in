/* 「鎖月班表查不到放行零資料的人」（paySchedFree_／paySchedFreeCtx_／paySchedFreeFor_／paySchedFreeSkip_＋handlePayrollCalc 標 sched_free＋payLockStale_ 回 free＋鎖月套用，2026-12-06）
 * 從 Payroll.gs 拿掉之後的原始碼（＝改動前 4483deb 的寫法）。
 * 給「跟某個舊基準逐字相同」那幾支測試用（strip-xsup-forget-card 開頭先套這個，strip-att-own-unit／strip-web-payslip／strip-att-note／strip-hq-mirror-req 都會經過它，所以任何套用順序都行）；
 * 本功能的行為由 tests/sched-free-lock.test.js 守（含「拿掉後跟 4483deb 逐位元組相同」）。已經是舊寫法就原樣回傳；只改掉一部分（對不上）就丟錯，不會靜靜放過。 */
'use strict';
const FN_BEGIN = '/* ═══ 鎖月「班表查不到」：當月在這個計薪單位沒有任何出勤資料的人不查班表';
const FN_END = "  return miss.filter(function (x) { return free[String(x.emp_id).trim()] !== true; });\n}\n";
const PAIRS = [
  ["  /* 鎖月「班表查不到」放行（2026-12-06）：這次重算（最新資料）認定沒有出勤資料的人（ot_info.sched_free）。同一工號有一列沒標就不放行。\n     這次執行有任何放行判斷依賴的讀表缺頁／讀失敗（paySchedFreeReadBad_）＝整店誰都不放行。 */\n  const free = {}, sfBad = paySchedFreeReadBad_(st);\n  (calc.results || []).forEach(function (r) {\n    const k = String(r.emp_id).trim(), on = !sfBad && !!(r.ot_info && r.ot_info.sched_free === true);\n    free[k] = (free[k] === undefined ? true : free[k]) && on;\n  });\n  return { list: list, claim: claim, sup_rows: supRows, sup_err: supErr, sup_legacy: supLegacy, sup_unknown: supUnknown, free: free };\n",
   "  return { list: list, claim: claim, sup_rows: supRows, sup_err: supErr, sup_legacy: supLegacy, sup_unknown: supUnknown };\n"],
  ["\n  let SF_CTX = null;   // 班表查不到放行（paySchedFreeCtx_）：第一次有人查不到班表才建", ''],
  ["    /* 鎖月「班表查不到」放行（paySchedFree_，2026-12-06）：只看本月有日子查不到班表的人；沒有出勤資料才標 sched_free（其他人 ot_info 不變） */\n    if (DAILY && one.ot_info && (one.ot_info.missing || []).length) {\n      if (!SF_CTX) SF_CTX = paySchedFreeCtx_(st, ym, XSUP, KZ_FACTS);\n      if (paySchedFreeFor_(SF_CTX, st, e, att, c, OT_FORMS, XSUP)) one.ot_info.sched_free = true;\n    }\n", ''],
  ["  let LOCK_FREE = null;   // 鎖定前重算認定「本月沒有任何出勤資料」的人（paySchedFree_）；沒跑重算＝null＝班表查不到照舊全擋\n", ''],
  ["    LOCK_FREE = stale.free || null;\n", ''],
  ["    /* 名單上的正職總監不檢查班表（2026-12-02 主管「都照推薦」甲）；本月在這個單位沒有任何出勤資料的人也不檢查（2026-12-06 主管「照推薦：自動判斷」，paySchedFree_） */\n    const miss = payDirSchedSkip_(ym, stF, paySchedFreeSkip_(paySchedMissingAll_(ym, stF), LOCK_FREE));\n",
   "    const miss = payDirSchedSkip_(ym, stF, paySchedMissingAll_(ym, stF));   // 名單上的正職總監不檢查班表（2026-12-02 主管「都照推薦」甲）\n"],
  ["    PAY_SF_READ_BAD['created|' + kind] = true;   // 班表查不到放行：這次執行讀到的是剛建的空表（原本不存在）＝讀不到，不放行（paySchedFreeReadBad_）\n",
   ""],
  ["  let shR, tmR, got;\n  try { shR = paySheet(kind); tmR = payTmT0_(); got = readSheetAsObjects(shR); }   // 計時（PAY_TIMING）：開檔另記 open.self，這裡只算讀格子\n  catch (e) { PAY_SF_READ_BAD['readerr|' + kind] = true; throw e; }   // 班表查不到放行：讀失敗先記下（呼叫端吞掉例外也擋得住），照樣丟\n",
   "  const shR = paySheet(kind), tmR = payTmT0_();   // 計時（PAY_TIMING）：開檔另記 open.self，這裡只算讀格子\n  const got = readSheetAsObjects(shR);\n"],
  ["  var rows = [], ss, tmC, sh;\n  try {\n    ss = payClockSS(store, true);          // 未連打卡的門市回 null → 視為沒有資料\n    tmC = payTmT0_();   // 計時（PAY_TIMING）：開檔另記 open.*，這裡算找分頁＋讀格子\n    sh = ss ? ss.getSheetByName(sheetName) : null;\n    if (sh) rows = readSheetAsObjects(sh).rows.map(stripRowIndex);\n  } catch (e) { PAY_SF_READ_BAD['clockerr|' + key] = true; throw e; }   // 班表查不到放行：開表／讀表失敗先記下（呼叫端吞掉例外也擋得住），照樣丟\n  if (!ss) PAY_SF_READ_BAD['nolink|' + payStore(store)] = true;   // 班表查不到放行：沒連打卡（paySchedFreeReadBad_ 只對計薪單位以外的店算數）\n  else if (!sh) PAY_CLOCK_MISSING[key] = true;\n",
   "  var rows = [];\n  const ss = payClockSS(store, true);          // 未連打卡的門市回 null → 視為沒有資料\n  const tmC = payTmT0_();   // 計時（PAY_TIMING）：開檔另記 open.*，這裡算找分頁＋讀格子\n  const sh = ss ? ss.getSheetByName(sheetName) : null;\n  if (sh) rows = readSheetAsObjects(sh).rows.map(stripRowIndex);\n  else if (ss) PAY_CLOCK_MISSING[key] = true;\n"],
  ["  let ss, rows;\n  try { ss = getSS(); } catch (e) { PAY_SF_READ_BAD['readerr|xmap'] = true; throw e; }   // 班表查不到放行：讀失敗先記下，照樣丟\n  if (!ss || typeof ss.getSheetByName !== 'function') rows = payRead('xmap') || [];   // 只有測試替身會走這裡\n  else {\n    let sh;\n    try { sh = ss.getSheetByName(PAY_SHEET_NAME.xmap); } catch (e) { PAY_SF_READ_BAD['readerr|xmap'] = true; throw e; }\n    if (!sh) { rows = []; PAY_SF_READ_BAD['missing|xmap'] = true; }   // 班表查不到放行：對照表不存在＝讀不到，不放行\n",
   "  const ss = getSS();\n  let rows;\n  if (!ss || typeof ss.getSheetByName !== 'function') rows = payRead('xmap') || [];   // 只有測試替身會走這裡\n  else {\n    const sh = ss.getSheetByName(PAY_SHEET_NAME.xmap);\n    if (!sh) rows = [];\n"],
  ["    else { try { rows = readSheetAsObjects(sh).rows.map(stripRowIndex); } catch (e) { PAY_SF_READ_BAD['readerr|xmap'] = true; throw e; } }   // 直接讀這一張",
   "    else rows = readSheetAsObjects(sh).rows.map(stripRowIndex);   // 直接讀這一張"],
  ["  /* 班表查不到放行收尾（2026-12-06 送審第三輪）：逐人標 sched_free 之後才讀到的缺頁／讀失敗也算——這次執行有任何一筆（paySchedFreeReadBad_）就清掉這次所有 sched_free，\n     草稿標記跟鎖定前重算的判斷一致。沒有人查不到班表（SF_CTX 沒建）＝不做事。 */\n  if (SF_CTX && paySchedFreeReadBad_(st)) results.forEach(function (r) { if (r.ot_info && r.ot_info.sched_free) delete r.ot_info.sched_free; });\n",
   ""],
  ["  if (!rows.length && PAY_SF_NONEMPTY_[kind]) PAY_SF_READ_BAD['empty|' + kind] = true;   // 班表查不到放行：對照表／手動工時整張是空的（頁面載入會把不見的分頁重建成空表）＝讀不到，不放行\n",
   ""],
  ["  if (!rows.length) PAY_SF_READ_BAD['empty|xmap'] = true;   // 班表查不到放行：同 payRead（對照表整張空＝讀不到）\n",
   ""],
];
module.exports = function stripSchedFree(src) {
  let s = require('./strip-run-fp')(String(src));   // 鎖完不重讀（2026-12-06，晚於本功能）一起拿掉：經過這支的舊基準比對都不含它
  const cnt = (x) => s.split(x).length - 1;
  const n = [cnt(FN_BEGIN), cnt(FN_END)].concat(PAIRS.map((p) => cnt(p[0])));
  if (n.every((x) => x === 0)) return s;
  if (!n.every((x) => x === 1)) throw new Error('strip-sched-free：函式段落與各處改動出現次數 ' + n.join('/') + '（要各剛好 1 次，或都 0 次）');
  const a = s.indexOf(FN_BEGIN), b = s.indexOf(FN_END, a);
  if (b < 0 || b - a > 16000) throw new Error('strip-sched-free：函式段落對不上');
  s = s.slice(0, a) + s.slice(b + FN_END.length);
  PAIRS.forEach((p) => { s = s.replace(p[0], () => p[1]); });
  if (/paySchedFree|sched_free|LOCK_FREE|SF_CTX|PAY_SF_/.test(s)) throw new Error('strip-sched-free：還有沒拿乾淨的地方');
  return s;
};
