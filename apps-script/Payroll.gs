/**
 * 麻的小辛辣 — 薪資結算模組
 * ---------------------------------------------------------------------------
 * 這個檔案只「新增」，不修改 Code.gs 的任何既有邏輯（打卡與核定完全不受影響）。
 * Code.gs 的 doPost 只加了一行掛載 PAYROLL_HANDLERS。
 *
 * 分頁：payroll_master / payroll_config / payroll_holiday / payroll_run
 *       payroll_item / payroll_audit
 *
 * 計算規則正本見 ~/mala-payroll/docs/spec.md，2026-06 已用 SD 分頁 6 人對帳全數相符。
 */

const PAY_SHEETS = {
  master:  ['emp_id','name','is_full_time','wage','base','ot_rate','skill_allow','night_allow',
            'mgr_allow','editor_allow','attend_cap','labor_ins','health_ins','group_ins',
            'pension','dormitory','hire_date','leave_date','active','updated_at','meal_allow','store','gap_rate','co_labor','co_health','co_pension',
            // 2026-08-23：年終獎金月數（只影響每月「提列」的人事成本，不影響實付）。
            // 留空＝用參數設定的全店預設 yearend_months。
            'yearend_months',
            // 2026-12-02：職務加給（正職加項，主管原話「全部比照職能津貼」）。只能 append 在最後，不可插中間打亂既有欄位順序。
            //   空白／0＝跟改版前完全一樣；算法每一處都跟 skill_allow 同一套（見 payCalcOne、payOtMonthWage、payLeaveFullPay_、payLateBaseFT、損益分類）。
            'job_allow',
            // 2026-12-07：健保眷屬人數（主管：眷屬上限只能填三個人、從 12 月開始）。同樣只能 append 在最後。
            //   空白／0＝跟改版前完全一樣；只收 0～3 的整數（payMasterDepBad_），計算見 payHealthDed_。
            'health_dep'],
  config:  ['key','value','note','store'],
  holiday: ['ym','red_days','note','dates','store'],   // store 空白＝集團共用；填了＝該門市專屬（覆寫集團）   // dates＝該月國定假日的具體日期（逗號分隔），計時當天出勤＝時薪雙倍
  // support_group（2026-11-05 追加）：跨店支援自動帶入的「同組」判斷（sxl／mzt／*）。空白＝自己一組（不帶入任何店）。
  store:   ['code','name','clock_ss_id','dzy_node','emp_prefix','active','sort','brand','support_group'],
  bonus:   ['ym','store','emp_id','bonus_type','label','amount','memo','updated_at'],
  run:     ['ym','emp_id','name','is_full_time','ratio','total_hours','base_hours','surplus_hours',
            'ot_paid_hours','gross','deduction','net','status','run_at','support_hours','store',
            // support_auto_h（2026-11-05 追加）：計算當下「打卡帶入」的支援時數合計。payroll_month 只拿它跟這次的帶入值比，
            // 判斷草稿是不是因為別家門市核定變了而過期（手填差異不算過期）。生效月之前／對照沒同步時不寫。
            'support_auto_h',
            // ot_info（2026-11-06 追加）：加班逐日判斷的提醒（本月加班時數、班表查不到的日子、排班沒核定的日子、例假出勤日）JSON。2026-11 之前不寫。
            'ot_info',
            // as_of（2026-11-17 追加）：月中草稿算到哪一天（YYYY-MM-DD）。空白＝整月算法。見 payAsOfMode_。
            'as_of',
            // elec_fp（2026-11-22 選舉假，Codex 第三次 B1）：這份草稿計算時用的選舉假名單指紋（payElecFp_）。沒有名單＝空白（舊草稿同樣空白）。
            // 載入（payroll_month）、鎖定（handlePayrollFinalize）都拿它跟現在的名單比，不同＝草稿過期（payRunElecStale_）。
            'elec_fp'],
  item:    ['ym','emp_id','item_type','item_key','item_label','qty','rate','amount','source','memo','store'],
  input:   ['ym','emp_id','hours','extra_ot','personal_h','sick_h','annual_h','deduct_days','support','updated_at','menstrual_h','disaster_h','full_attend','work_days','wage_override','dorm_override','meal_on','custom_add_label','custom_add_amt','custom_ded_label','custom_ded_amt','store','holiday_h','custom_add_more',
            // hours_manual（2026-11-05 追加）：'0'＝「僅 support」列（只存跨店支援，本店時數照打卡歸集，
            // 只有 payroll_support_decide 會建）；空白（改版前的舊列）／'1'＝整筆手動（行為不變）。
            'hours_manual',
            // custom_own（2026-12-28 自訂加扣每月沿用）：這一列的自訂加薪／扣款由當月作主（填過或清掉過）的記號，見 payCarryMark_。
            // 後加欄（PAY_LATE_COLS_）：沒有人需要記號就不建欄。
            'custom_own'],
  audit:   ['ts','ym','action','operator','reason','store'],
  // 假別參數表（2026-08-22）：一列一種假，值班核定下拉／薪資扣款／額度上限共用同一份正本。
  // store 空白＝集團共用；填了＝該門市專屬（覆寫集團），與 payroll_config 同一套覆寫規則。
  leave_type: ['code','name','pay_ratio','count_absent','offset_shortfall','cap_days','cap_basis',
               'over_ratio','merge_into','cap_per_month','tenure_months','under_ratio',
               'active','sort','note','store',
               // 2026-08-23 追加：min_unit＝最小請假單位（hour／half／day）；
               // window_before／window_days／window_max＝期限規則（見 payLeaveWindow）
               'min_unit','window_before','window_days','window_max',
               // 2026-08-23：這天算不算「餐費補助的出勤日」。出差另有差旅費，設 false 不重複給。
               'count_meal_day',
               // 2026-08-23：這種假對全勤的影響。留空＝沿用 count_absent（遞減）；
               // none＝完全不影響、deduct＝按天遞減、void＝直接讓當月全勤歸零
               'attend_effect'],
  // 留職停薪區間表（2026-08-22）：育嬰留停以月申請動輒 6 個月以上，不可能逐日填 leave 分頁，
  // 所以長區間記在這裡（起訖日）；以日申請的 30 日照舊走 leave 分頁逐日一筆。
  leave_span: ['emp_id','name','store','code','child','unit','start','end','months','days',
               'memo','updated_at'],
  // 假別事件日（2026-08-23）：期限規則要有「事件那天」才算得出可請期間。
  // 例：婚假＝結婚登記日、產假／陪產假＝分娩日、流產假＝流產日。喪假無期限故不必填。
  leave_event: ['emp_id','name','store','code','event_date','memo','updated_at'],
  // 損益系統快照（T14，mala-pnl-auto#15，2026-09-25 加）：「鎖定本月」時把前端算好的
  // costTotals() 依穩定鍵整理後存一份，pnlPayroll 端點只讀這張表，不重算。
  // 不含姓名／員工編號／逐人金額——support_json 只到「門市」層級。只在 handlePayrollFinalize
  // 的鎖定流程寫入（見 pnlSnapshotUpsert_／pnlSnapshotRemove_），唯讀端點本身零寫入
  // （見 pnlReadSnapshot_）。
  // 打卡對照快照（2026-11-05，跨店支援自動帶入）：管理系統「同仁名單 → 打卡對照」同步過來，整表覆寫（scope 下只換負責門市的列）。
  // 一列＝一位同仁（emp_no＝DZY 編號）在某家打卡店（acct_store）的一個打卡帳號（emp_id）。不存姓名等個資。
  // acct_only（2026-11-05 GPT 上線前審查 #3／#5）：負責門市不含發薪店的人同步進來的列，只給打卡店看提醒，不影響發薪。
  //   離職同仁的對照由管理系統保留到離職月份的下個月底（payXmapBuild_），薪資這邊不另記移除日（Fable 複審：標記法會依同步順序算錯）。
  xmap: ['emp_no','pay_store','acct_store','emp_id','not_support','synced_at','state','acct_only'],
  cost_snapshot: ['ym','store','base_ft','ot_ft','attend_ft','allow_ft','mgr','meal','other','pt',
                  'bonus_sales','bonus_perf','bonus_proj','ins_ft_deduct','dorm_ft_deduct','ins_pt_deduct','dorm_pt_deduct',
                  'co_labor','co_health','co_pension','co_owner','co_group','ins_self','yearend',
                  'support_json','total','updated_at',
                  // detail_json（2026-11-13 薪資挑錯第 7 項）：鎖定當下成本分類頁／儀表板／集團總覽用到的逐人值
                  // （公司負擔三項、年終月數與提列、差額費率）、跨店請款逐筆明細、公司負擔哪幾項是「依人員自動加總」。
                  // 已鎖定月份三個畫面改讀這份，鎖定後改主檔或參數不會再讓已鎖定月份的數字跟著變。
                  // 只存在這張分頁、只給管理者畫面讀；損益端點 pnlPayroll 不回這一欄（不外流逐人明細）。
                  'detail_json'],
  // 選舉假名單（2026-11-22 Eason）：一次選舉一份；一列＝某店某月某選舉日勾選的一位同仁（emp_id＝薪資主檔編號）。
  // 沒有這張分頁或沒有列＝沒有人放選舉假，薪資跟改版前完全一樣。規則見 payElecApply_。
  hol_emp: ['ym','date','store','emp_id','name','note','updated_at'],
};
/** 餐費補助門檻：當天「實際核定工時」要達這個時數才認列一天（核定時數＝實際上班時段，
 *  全天請假核定 0、假別另存 leave 分頁，所以特休／請假／出差自然不會被算進來）。*/
const MEAL_MIN_HOURS = 6;   // 預設值；實際以 payroll_config 的 meal_min_hours 為準（可依門市覆寫）

const PAY_SHEET_NAME = {
  master:'payroll_master', config:'payroll_config', holiday:'payroll_holiday',
  run:'payroll_run', item:'payroll_item', input:'payroll_input', audit:'payroll_audit',
  store:'payroll_store', bonus:'payroll_bonus',
  leave_type:'payroll_leave_type', leave_span:'payroll_leave_span',
  leave_event:'payroll_leave_event',
  cost_snapshot:'payroll_cost_snapshot',
  xmap:'payroll_xmap',
  hol_emp:'payroll_hol_emp',
};

/** 單店期間的預設門市（階段一多店上線後改為必填，屆時移除此預設） */
const PAY_DEFAULT_STORE = 'SSLGF';
/** 呼叫端沒帶 store 時一律套用預設店，確保階段 0 行為與單店完全相同 */
function payStore(v) { return String(v || PAY_DEFAULT_STORE); }
const PAY_CONFIG_DEFAULT = [
  ['daily_hours', 8, '每日基本工時'],
  ['attend_deduct_per_day', 100, '全勤每日倒扣金額'],
  // 年終獎金：每月先提列（成本認列），不進同仁的實付。只有正職提列。
  ['yearend_months', 1, '年終獎金月數（全店預設，主檔可逐人覆寫）'],
  // 遲到分鐘不計薪（Eason 2026-08-23 定案）。true＝啟用；遲到「照舊也扣全勤」，兩個都扣。
  ['pt_attend_min_hours', 100, '計時全勤津貼的最低時數門檻'],
  ['late_deduct', 'true', '遲到分鐘不計薪（true/false）'],
  // 從哪個月開始按分鐘扣（YYYY-MM，空白＝一直都扣）。2026-10-10 Eason：央廚九月先不扣、十月起扣。
  ['late_deduct_from', '', '遲到按分鐘扣的起始月份（YYYY-MM，空白＝不限）'],
  ['late_div_days', 30, '遲到費率分母（天）'],
  ['late_div_hours', 8, '遲到費率分母（時）'],
  // ── 全勤「門檻式歸零」參數（2026-08-23，央廚／總部用；填 0 或留空＝不啟用，光復維持純遞減）──
  ['attend_void_forget', 0, '忘刷達幾次(含)以上→全勤歸零，0＝不啟用'],
  // 哪些日子算進「每日倒扣」（2026-10-10 Eason：央廚／總部全勤是全有全無，只有病假一天扣 100，
  // 忘刷／遲到／早退只看上面的門檻歸零、當天不倒扣）。all＝改版前行為（光復）；leave＝只算請假日。
  ['attend_deduct_basis', 'all', '每日倒扣算哪些日子：all＝遲到早退忘刷請假都算、leave＝只算請假日'],
  ['attend_forget_unit', 'punch', '忘刷計數單位：punch＝每漏一張卡算一次、day＝同一天只算一次（2026-11 起一律以天計，這個設定只管 10 月以前）'],
  ['attend_void_late_min', 0, '遲到累計達幾分鐘(含)以上→全勤歸零，0＝不啟用'],
  ['attend_void_early_min', 0, '早退累計達幾分鐘(含)以上→全勤歸零，0＝不啟用'],
  ['leave_div_days', 30, '事假費率分母（天）'],
  ['leave_div_hours', 8, '事假費率分母（時）'],
  /* ⚠ sick_ratio：畫面已下架、計算不讀、這一列保留只為了回應形狀不變（薪酬挑錯第 11 項，Eason 2026-11-11 確認；2026-11-11 補洞定案保留）。
     ・畫面已下架：薪資頁參數卡沒有這一欄，前端存檔不再送這個鍵（payroll.html 的 CFG_OBSOLETE）。
     ・計算不讀：2026-08-23 起病假的給薪比例改讀假別表，整支 Payroll.gs 沒有任何程式讀這個鍵，改它的值不影響任何金額。
     ・保留的原因：payroll_month／payroll_master_get 回應的 config、config_src 照這張表出鍵，拿掉這一列回應會少一個鍵；
       tests/support-auto-regression.test.js 拿 origin/main 的回應整份比對，為了這個放寬比對不值得。不要再把它接回畫面或計算。 */
  ['sick_ratio', 0.5, '病假占事假比例'],
  ['payday', 10, '發薪日'],
  // ── 計時同仁的時薪加給（2026-08-24 改為參數，原本寫死在引擎裡）──
  // 有效時薪 ＝ 基本時薪 ＋ 滿勤加給（勾選才給）＋ 年資加給（滿門檻的次月起），兩者可疊加。
  // ⚠ 填 0 ＝該門市不給這項加給（0 是合法值，不是「沒設定」）。
  ['pt_attend_plus', 10, '計時滿勤加給（元/時，勾選才給；0＝不給）'],
  ['pt_tenure_plus', 10, '計時年資加給（元/時；0＝不給）'],
  ['pt_tenure_months', 6, '年資加給門檻（滿幾個月之後的次月起）'],
  // ⚠ shortfall_deduct 已於 2026-08-23 移除：2026-08 改版後「不足時數一律倒扣（先抵已請假時數）」，
  //    引擎不再讀這個開關，留著只會讓人以為關得掉。前端存檔會把殘留的 key 一併清掉（CFG_OBSOLETE）。
  ['meal_min_hours', 6, '餐費補助門檻：當日核定工時達此時數才認列一天'],
];

/* ═══════════════════ 分段計時（2026-11-29，只量不改；指令碼屬性 PAY_TIMING）═══════════════════
 * 目的：量出 payroll_month／payroll_calc／payroll_finalize／payroll_input_set 的時間花在哪
 *       （開本店打卡表、讀別店打卡、特休、班表、逐人計算、寫回 run／item…），下一步才決定要不要做暫存、少重算、只寫本店本月。
 * 開關＝指令碼屬性 PAY_TIMING（去頭尾空白、不分大小寫）：
 *   on   → 上面四支請求結束時寫一行執行紀錄（console.log，開頭「PAY_TIMING 」）；回應不變。
 *   resp → 同上，另在回應最後多一個 _timing 欄位（前端不認得、不讀）。
 *   ⚠ 會計的請求是 mini 代轉的匿名網頁請求（沒帶 Google 登入），這種執行的 console.log 在編輯器「執行項目」多半看不到
 *     （2026-11-30 查：官方文件沒寫，社群實測匿名請求看不到；未在本專案實測）。要收數字用 resp，由 mini 代轉從回應取下 _timing 記進它的紀錄檔。
 *   沒設、空白、其他任何值、讀屬性失敗 → 完全不計時：不讀時鐘、不改回應，跟改版前逐位元組相同。
 * 內容只有段落名稱、毫秒、筆數／人數、結果代碼（ok 或錯誤代碼）；沒有金額、姓名、工號、門市代碼。
 * 不寫任何試算表分頁、不寫指令碼屬性、不碰 CacheService。
 * 計時本身出錯（時鐘、組字串、寫紀錄）一律吞掉、這次當作沒計時；薪資動作照常（原本的例外照樣往外丟）。
 * 段落＝上一個記號（payTmMark_）到這個記號的毫秒，同名累加；payroll_month 開頁順便重算、鎖定前的試算，
 * 會在同一份紀錄裡多出 calc.* 段落（cnt.calc_runs＝這次請求跑了幾次完整試算）。
 * io＝實際讀寫試算表的次數、毫秒、列數（請求內快取命中不算）：read.<分頁>、write.<分頁>、append.<分頁>、
 * clock.own.<分頁>／clock.other.<分頁>（本店／別店打卡表，不含開檔）、open.self／open.own／open.other（開試算表）、
 * sched.load（已發布班表）、lock.wait（等寫鎖）、lock.flush（寫完送出）。 */
var PAY_TM_ = null;   // 目前這個請求的計時（沒開＝null；所有 payTm*_ 先看它，null 就什麼都不做）
const PAY_TM_ACTIONS_ = ['payroll_month', 'payroll_calc', 'payroll_finalize', 'payroll_input_set'];
const PAY_TM_KEY_RE_ = /^[a-z0-9_.]{1,60}$/;
function payTmClock_() { return Date.now(); }
/** 0＝關、1＝只寫執行紀錄、2＝另加回應欄位；認不得的值一律當關 */
function payTmMode_() {
  let v = '';
  try { v = String(PropertiesService.getScriptProperties().getProperty('PAY_TIMING') || '').trim().toLowerCase(); } catch (e) { v = ''; }
  return v === 'on' ? 1 : (v === 'resp' ? 2 : 0);
}
function payTmKey_(s) { s = String(s); return PAY_TM_KEY_RE_.test(s) ? s : 'x'; }
/** 段落記號：上一個記號到現在的毫秒記在 name */
function payTmMark_(name) {
  const fr = PAY_TM_;
  if (!fr || fr.bad) return;
  try { const t = payTmClock_(), k = payTmKey_(name); fr.seg[k] = (fr.seg[k] || 0) + (t - fr.last); fr.last = t; }
  catch (e) { fr.bad = true; }
}
/** 計數（人數、跑了幾次試算） */
function payTmCnt_(name, n) {
  const fr = PAY_TM_;
  if (!fr || fr.bad) return;
  try { const k = payTmKey_(name), v = Number(n); fr.cnt[k] = (fr.cnt[k] || 0) + (isFinite(v) ? v : 0); }
  catch (e) { fr.bad = true; }
}
/** 讀寫前取時間；沒開回 null */
function payTmT0_() {
  const fr = PAY_TM_;
  if (!fr || fr.bad) return null;
  try { return payTmClock_(); } catch (e) { fr.bad = true; return null; }
}
/** 一次讀寫：次數＋1、毫秒、列數 */
function payTmIo_(name, t0, rows) {
  const fr = PAY_TM_;
  if (!fr || fr.bad || t0 == null) return;
  try {
    const k = payTmKey_(name), o = fr.io[k] = fr.io[k] || { n: 0, ms: 0, rows: 0 }, r = Number(rows);
    o.n += 1; o.ms += payTmClock_() - t0; o.rows += isFinite(r) ? r : 0;
  } catch (e) { fr.bad = true; }
}
/** 打卡表是本店還是別店（只回 own／other；別店另記家數，不記代碼） */
function payTmSide_(store) {
  const fr = PAY_TM_;
  if (!fr || fr.bad) return 'own';
  try {
    if (fr.st === undefined) fr.st = payStore(fr.body && typeof fr.body === 'object' ? fr.body.store : '');
    const c = payStore(store);
    if (c === fr.st) return 'own';
    fr.oth[c] = 1;
    return 'other';
  } catch (e) { fr.bad = true; return 'own'; }
}
function payTmBegin_(action, body) {
  if (PAY_TM_) return null;   // 已經在計時（不該發生：四支互相不經分派表呼叫）→ 併進外層那份
  const mode = payTmMode_();
  if (!mode) return null;
  try {
    const t = payTmClock_();
    if (typeof t !== 'number' || !isFinite(t)) return null;
    PAY_TM_ = { action: payTmKey_(action), mode: mode, t0: t, last: t, seg: {}, io: {}, cnt: {}, oth: {}, body: body, st: undefined, bad: false };
    return PAY_TM_;
  } catch (e) { PAY_TM_ = null; return null; }
}
/** 收尾：組好計時摘要、寫一行執行紀錄；計時出過錯回 null（＝這次當作沒計時） */
function payTmEnd_(fr, res, threw) {
  try {
    if (PAY_TM_ === fr) PAY_TM_ = null;
    if (!fr || fr.bad) return null;
    const ms = payTmClock_() - fr.t0;
    let used = 0;
    Object.keys(fr.seg).forEach(function (k) { used += fr.seg[k]; });
    const seg = {};
    Object.keys(fr.seg).forEach(function (k) { seg[k] = fr.seg[k]; });
    seg.rest = ms - used;   // 最後一個記號到結束（含守門與回應裁切）
    const cnt = {};
    Object.keys(fr.cnt).forEach(function (k) { cnt[k] = fr.cnt[k]; });
    cnt.stores_other = Object.keys(fr.oth).length;
    const err = (res && typeof res === 'object' && res.ok === false) ? String(res.error || '') : '';
    const out = { v: 1, action: fr.action, ms: ms,
                  res: threw ? 'threw' : (!res || typeof res !== 'object') ? 'none' : (res.ok === false ? (PAY_TM_KEY_RE_.test(err) ? err : 'other') : 'ok'),
                  seg: seg, io: fr.io, cnt: cnt };
    try { console.log('PAY_TIMING ' + JSON.stringify(out)); } catch (e) { /* 紀錄寫不出去不影響 */ }
    return out;
  } catch (e) { return null; }
}
/** resp 模式：回一份淺複本、最後加 _timing（不改原物件：PAY_BUSY_ 這類共用常數物件也會被回傳） */
function payTmAttach_(fr, out, res) {
  try {
    if (!fr || fr.mode !== 2 || !out || !res || typeof res !== 'object' || Array.isArray(res)) return res;
    const o = {};
    Object.keys(res).forEach(function (k) { o[k] = res[k]; });
    o._timing = out;
    return o;
  } catch (e) { return res; }
}
/** 把四支 handler 包一層計時（在 payScopeWrap_ 之後包：守門與回應裁切也算在內）。沒開＝直接呼叫原 handler。 */
function payTmWrap_(handlers) {
  PAY_TM_ACTIONS_.forEach(function (action) {
    const inner = handlers[action];
    if (typeof inner !== 'function') return;
    handlers[action] = function (body) {
      const fr = payTmBegin_(action, body);
      if (!fr) return inner(body);
      let res, out = null, threw = true;
      try { res = inner(body); threw = false; }
      finally { out = payTmEnd_(fr, threw ? undefined : res, threw); }
      return payTmAttach_(fr, out, res);
    };
  });
}

/* ═══════════════════ 請假選項計時（2026-12-12，只量不改；請求欄位 tm_probe）BEGIN ═══════════════════
 * 只包 payroll_leave_options。開關＝這次請求 body.tm_probe === true（布林 true；'true'、1 等其他值一律當沒帶）。不讀 PAY_TIMING、不讀任何屬性。
 * 帶了、是管理金鑰（見下）、回應 ok:true、不是 lock_only → 回應最後多一個 _timing（格式同 PAY_TIMING resp，段落名 lo.*）＋一行 PAY_TIMING 執行紀錄。
 * 沒帶（現有所有呼叫端）→ 直接呼叫原 handler，跟改版前逐位元組相同。不寫試算表、不寫屬性、不碰 CacheService；計時出錯一律吞掉。
 * 不能併進 PAY_TM_ACTIONS_：payBrWrap_ 也照那份清單包（會把請假選項帶進一次讀回多張）；PAY_TIMING 已是 resp 時副本對帳會整包不一致。
 * 只給管理金鑰（2026-12-12 外部審查擋項）：_timing 有別店申請分頁列數、集團主檔列數、別店家數，主管只該看本店額度。
 *   所以先判「是不是不帶範圍的管理金鑰」（同 checkAdmin：只比 CONFIG.ADMIN_KEY 常數，不讀屬性、不碰試算表、不寫紀錄），
 *   不是（主管金鑰、同仁、金鑰錯、帶門市範圍的會計）＝跟沒帶旗標一樣直接呼叫原 handler，不開計時、不讀時鐘、不多寫紀錄。 */
function payTmProbeAdmin_(body) {
  try { return (body.scope === undefined || body.scope === '*') && checkAdmin(body) === true; } catch (e) { return false; }
}
function payTmBeginProbe_(action, body) {
  if (PAY_TM_) return null;
  try {
    const t = payTmClock_();
    if (typeof t !== 'number' || !isFinite(t)) return null;
    PAY_TM_ = { action: payTmKey_(action), mode: 2, t0: t, last: t, seg: {}, io: {}, cnt: {}, oth: {}, body: body, st: undefined, bad: false };
    return PAY_TM_;
  } catch (e) { PAY_TM_ = null; return null; }
}
function payTmProbeWrap_(handlers) {
  const action = 'payroll_leave_options', inner = handlers[action];
  if (typeof inner !== 'function') return;
  handlers[action] = function (body) {
    if (!body || typeof body !== 'object' || body.tm_probe !== true || body.lock_only === true || !payTmProbeAdmin_(body)) return inner(body);
    const fr = payTmBeginProbe_(action, body);
    if (!fr) return inner(body);
    let res, out = null, threw = true;
    try { res = inner(body); threw = false; }
    finally { out = payTmEnd_(fr, threw ? undefined : res, threw); }
    return (res && typeof res === 'object' && res.ok === true) ? payTmAttach_(fr, out, res) : res;
  };
}
/* ═══════════════════ 請假選項計時 END ═══════════════════ */

/* ═══════════════════ 分頁工具 ═══════════════════ */

function paySheet(kind) {
  const tmS = payTmT0_();
  const ss = getSS();
  payTmIo_('open.self', tmS, 0);
  const name = PAY_SHEET_NAME[kind];
  let sh = ss.getSheetByName(name);
  if (!sh) {
    PAY_SF_READ_BAD['created|' + kind] = true;   // 班表查不到放行：這次執行讀到的是剛建的空表（原本不存在）＝讀不到，不放行（paySchedFreeReadBad_）
    if (typeof PAY_BR_ !== 'undefined' && PAY_BR_) payBrKill_('');   // 一次讀回多張：建了分頁之後照舊一張一張讀
    sh = ss.insertSheet(name);
    const cols = PAY_SHEETS[kind].filter(function (c) { return c !== 'custom_own'; });   // 工時分頁的後加欄（2026-12-28）：有人清掉過沿用值才建
    payEnsureCols_(sh, cols.length);   // 新分頁預設只有 26 欄（A–Z），主檔已超過
    sh.getRange(1, 1, 1, cols.length).setValues([cols]);
    sh.setFrozenRows(1);
    if (kind === 'config') {
      sh.getRange(2, 1, PAY_CONFIG_DEFAULT.length, 3).setValues(PAY_CONFIG_DEFAULT);
    }
  }
  return sh;
}

function ensurePayrollSheets() {
  Object.keys(PAY_SHEETS).forEach(function (k) { if (k !== 'hol_emp') paySheet(k); });   // 選舉假名單第一次按儲存才建（沒有名單時跟改版前一樣）
  return { ok: true, sheets: Object.keys(PAY_SHEET_NAME).map(function (k) { return PAY_SHEET_NAME[k]; }) };
}

/** 讀分頁。⚠ 加「本次請求內」快取：Apps Script 每次全表讀取很慢，
 *  同一請求裡重複讀同一張表（特休／集團總覽／計算都會）會把時間拉到數十秒。
 *  任何寫入（payReplaceAll／payAppend）都必須讓對應的快取失效。 */
var PAY_READ_CACHE = {};
/* 讀的當下順手留一份「格子原值」（PAY_RAW_CACHE，2026-11-22 寫入防壞）：payReplaceAll 寫壞時拿它還原，
   不用再多讀一次整張表。呼叫端會改 payRead 回的物件（例：鎖定時把 status 改成 final），所以這份是讀的當下抄出來的值，
   不跟回傳的物件共用。只在這支檔案內部用。 */
var PAY_RAW_CACHE = {};
/* 讀的當下那份只在「讀和寫都在同一次 payWriteLocked_ 寫鎖內」才拿來還原（Codex 複審 2026-11-22）：鎖外讀的，中間別台可能已經存了新內容
   （列數不變也一樣），失敗時拿它還原會把別台剛存的蓋掉。PAY_IN_LOCK_＝目前這把寫鎖的編號（不在鎖內＝0）。
   PAY_RAW_UNLOCKED_WRITER_：有（或曾有）「不拿寫鎖就寫」的呼叫端的表（holiday 有 payHolidaySync；master 的名冊帶入 2026-11-22 起已進鎖），就算自己在鎖內讀也不能信那份，一律寫前當場讀。
   一次性的 handlePayrollMigrateStore 也不拿寫鎖，但只在搬資料那一次手動跑，不列進來（見 PR #211 殘餘風險）。 */
//   （PAY_LOCK_GEN_／PAY_IN_LOCK_ 宣告在 payWriteLocked_ 旁邊：tests/config-single-save.test.js 只抽那一段出來跑）
var PAY_RAW_UNLOCKED_WRITER_ = { holiday: 1, master: 1 };   // master：帶入名冊已改成鎖內追加，仍保險起見寫前當場讀（存主檔不在 06:00 路徑上，多讀一次無感）
function payRead(kind) {
  if (PAY_READ_CACHE[kind]) return PAY_READ_CACHE[kind];
  let shR, tmR, got;
  try { shR = paySheet(kind); tmR = payTmT0_(); got = (typeof PAY_BR_ !== 'undefined' && PAY_BR_) ? payBrGot_(shR, 'p|' + kind) : readSheetAsObjects(shR); }   // 計時（PAY_TIMING）：開檔另記 open.self，這裡只算讀格子
  catch (e) { PAY_SF_READ_BAD['readerr|' + kind] = true; throw e; }   // 班表查不到放行：讀失敗先記下（呼叫端吞掉例外也擋得住），照樣丟
  const rows = got.rows.map(stripRowIndex);
  if (!rows.length && PAY_SF_NONEMPTY_[kind]) PAY_SF_READ_BAD['empty|' + kind] = true;   // 班表查不到放行：對照表／手動工時整張是空的（頁面載入會把不見的分頁重建成空表）＝讀不到，不放行
  payTmIo_('read.' + kind, tmR, rows.length);
  PAY_READ_CACHE[kind] = rows;
  /* 只有分頁上的表頭跟 PAY_SHEETS 一模一樣（前 N 欄同名同順序、後面沒有重複的欄名）時，依欄名抄出來的值才等於格子原位；
     有人調過欄位順序或插了別的欄 → 不留，payReplaceAll 改成直接讀格子（還原才會原位放回）。 */
  const cols = PAY_SHEETS[kind], hdr = got.headers || [];
  if (cols && payHdrSame_(hdr, cols)) PAY_RAW_CACHE[kind] = { rows: rows, gen: PAY_IN_LOCK_, vals: rows.map(function (r) { return cols.map(function (c) { return r[c] === undefined || r[c] === null ? '' : r[c]; }); }) };
  return rows;
}
function payHdrSame_(hdr, cols) {
  for (let i = 0; i < cols.length; i++) if (String(hdr[i] == null ? '' : hdr[i]) !== cols[i]) return false;
  for (let j = cols.length; j < hdr.length; j++) if (cols.indexOf(String(hdr[j])) >= 0) return false;
  return true;
}
function payInvalidate(kind) { delete PAY_READ_CACHE[kind]; delete PAY_RAW_CACHE[kind]; if (typeof PAY_BR_ !== 'undefined' && PAY_BR_) payBrKill_('p|' + kind); }
/** 選舉假名單（payroll_hol_emp）：分頁不存在就回空陣列、不建分頁（計算是唯讀路徑，不能因為讀一次就多一張分頁）。 */
var PAY_ELEC_PIN_ = null;   // 定案流程固定的名單快照（Codex 複審 K1a）：設了就一律回這一份，試算與補休檢查用同一版
function payHolEmpRows_() {
  if (PAY_ELEC_PIN_) return PAY_ELEC_PIN_;
  if (PAY_READ_CACHE.hol_emp) return PAY_READ_CACHE.hol_emp;
  try {
    const ss = getSS();
    if (ss && typeof ss.getSheetByName === 'function' && !ss.getSheetByName(PAY_SHEET_NAME.hol_emp)) { PAY_READ_CACHE.hol_emp = []; return PAY_READ_CACHE.hol_emp; }   // 空結果也進請求內快取
  } catch (e) { /* 讀不到試算表物件（測試替身）時交給 payRead */ }
  return payRead('hol_emp') || [];
}

/* ⚠ Sheets 會把 '2026-08'、'2020-01-01' 這種字串自動轉成日期儲存格，讀回變 Date 物件、比對全失敗
   （ym 對不到 → no_holiday／查不到 run；hire_date 壞 → payRatio 錯）。寫入前把這些字串欄鎖成文字格式 '@'。*/
function payForceTextCols(sh, cols, kind) {
  // ⚠ 純日期字串一定要鎖文字格式，否則 Sheets 轉成 Date 物件、之後比對全失敗。
  //   event_date／start／end 是 2026-08-23 新增的假別事件日與留停區間，漏了就會踩同一個坑。
  // value：payroll_config 的參數值（2026-11-04 唯讀證實：央廚 late_deduct_from '2026-10' 被轉成日期，遲到按分鐘扣從沒生效）。
  //   鎖文字後讀回一律是字串，payConfig 的 cast 會把 'true'／'false'／數字字串轉回來。
  const TEXT = { ym: 1, hire_date: 1, leave_date: 1, dates: 1, as_of: 1,
                 event_date: 1, start: 1, end: 1, value: 1 };
  // 打卡對照：編號一律文字（'001' 這類打卡編號被轉成數字 1 就對不回打卡表）。只限這張表，其他表的格式不動。
  const EXTRA = kind === 'xmap' ? { emp_no: 1, emp_id: 1, pay_store: 1, acct_store: 1, synced_at: 1 }
    : kind === 'hol_emp' ? { date: 1, emp_id: 1, store: 1 } : {};   // 選舉假名單：日期與編號一律文字
  cols.forEach(function (c, i) {
    if (TEXT[c] || EXTRA[c]) sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat('@');
  });
}

/* 寫進試算表前的最後一關（2026-11-10 資安審計）：文字開頭的 = + - @ 會被 Sheets 當公式，
   財務帳號就能在姓名、備註埋公式讀別店薪資。沿用打卡端 sheetSafeText_ 的全形轉換。
   純數字字串（-500、+12）不是公式，保持原樣；非字串（數字、布林）也不動。 */
const PAY_NUMERIC_TEXT_ = /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?%?\s*$/i;
function payCellSafe_(v) {
  return (typeof v !== 'string' || PAY_NUMERIC_TEXT_.test(v)) ? v : sheetSafeText_(v);
}
/* 員工編號只收英數、底線、連字號：編號會進薪資頁的按鈕和各分頁的比對鍵，夾帶引號或標籤就能跑程式。 */
const PAY_EMP_ID_RE_ = /^[A-Za-z0-9_-]{1,32}$/;
const PAY_BAD_EMP_ID_ = { ok: false, error: 'bad_emp_id', message: '員工編號只能用英文、數字、底線和連字號，最多 32 字' };

/** 整張覆寫（保留表頭）——用於 master / holiday / run / item 的重建。
 *  寫入防壞（2026-11-22）：以前是「先清空整張、再寫新資料」，中間失敗（逾時、配額、單格太長、送出失敗）會留下空表或半張表，
 *  另一台同時在讀的也會讀到空表。現在改成：
 *   ① 不先清空：新資料和「要清掉的舊列」（補空字串）合成一次 setValues 寫完，試算表一次套用，別人只會讀到舊的或新的；
 *   ② 寫之前留一份舊內容（優先用 payRead 讀的當下抄的那份，沒有才多讀一次），寫入或送出（flush）丟例外就用同一招寫回舊內容，
 *      再把錯誤丟給呼叫端（訊息說有沒有還原成功）；
 *   ③ 列數超過分頁格線先加列（以前會在清空之後才發現範圍超出 → 整張變空）。
 *  寫完的內容與舊寫法逐格相同（空字串＝空格，跟 clearContent 一樣）。
 *  回傳 undo()：把這張表寫回這次呼叫之前的內容（一次要寫好幾張表的 payReplaceMany_ 用；其他呼叫端不理它，跟以前一樣）。 */
function payReplaceAll(kind, rows) {
  const rc = PAY_RAW_CACHE[kind];
  // 只認：跟目前快取同一次讀的那份（快取被整個換掉＝不算數）、而且是在目前這把寫鎖內讀的、這張表沒有不拿鎖的寫入者
  const late0 = kind === 'run' ? payRunLate_(rows) : PAY_LATE_COLS_[kind] || [];   // 職務加給（2026-12-02）：後加的欄不照位置寫，照表頭名字找欄（見 payLateColInfo_）
  const raw = rc && PAY_READ_CACHE[kind] === rc.rows && rc.gen && rc.gen === PAY_IN_LOCK_ && !PAY_RAW_UNLOCKED_WRITER_[kind] && !late0.length ? rc.vals : null;
  payInvalidate(kind);
  const sh = paySheet(kind);
  let cols = late0.length ? PAY_SHEETS[kind].filter(function (c) { return late0.indexOf(c) < 0; }) : PAY_SHEETS[kind], late = [];
  const infos = {};
  if (late0.length) {
    // 先解析欄位、還沒寫任何東西：衝突就整個不寫（丟 pay_code 錯誤，存主檔回 master_col_conflict）；沒有這欄、這批也都沒填＝不建欄
    const n0 = cols.length;
    const taken = [];   // 這次要新建的欄（兩個後加欄都要新建時依序排，不搶同一欄；2026-12-07）
    late0.forEach(function (c) {
      const info = payLateColInfo_(sh, c, n0, taken);
      if (info.err) { if (payLateNeed_(null, rows, c) || /有公式|出現在前|欄都叫/.test(info.why)) throw payLateErr_(info); return; }
      if (payLateNeed_(info, rows, c)) { infos[c] = info; late.push(c); if (!info.exists) taken.push(info.col); }
    });
    late.sort(function (a, b) { return infos[a].col - infos[b].col; });   // 照分頁上的欄序（先建了健保眷屬人數、後來才建職務加給時，順序跟 PAY_SHEETS 相反）
    // 後加的欄剛好緊接在後面（第 N+1 欄起連續，平常就是這樣）＝併進同一次寫入，跟其他分頁一樣一次套用；中間隔著別人放的欄才另外逐欄寫（payLateColsPut_）
    if (late.length && late.every(function (c, i) { return infos[c].col === n0 + 1 + i; })) { cols = cols.concat(late); late = []; }
  }
  const nc = cols.length;
  payEnsureCols_(sh, nc);   // 新分頁格線不夠寬時先加欄（讀舊內容也要用到第 nc 欄）
  const tmW = payTmT0_();   // 計時（PAY_TIMING）：開檔另記 open.self，這裡算讀舊內容＋設格式＋寫入
  const last = sh.getLastRow();
  const oldN = last > 1 ? last - 1 : 0;
  /* 表頭跟資料一起寫（2026-11-22）：第 1 列寫 PAY_SHEETS 的欄名（同步表頭，schema 只 append），第 2 列起寫資料，同一次寫入。
     還原也一起：寫入前第 1～N 欄的原樣（含表頭列、原本的欄位順序、插在中間的別的欄）整塊放回，分頁上表頭順序被人調過也不會放錯欄。 */
  const values = [cols.slice()].concat(rows.map(function (r) { return cols.map(function (c) { return r[c] == null ? '' : payCellSafe_(r[c]); }); }));
  const h = Math.max(oldN + 1, values.length);   // 這次要蓋的列數（含表頭）：舊的、新的取大的
  payEnsureRows_(sh, h);
  // 舊內容（含表頭列）：讀的當下抄的那份列數對得上才用（表頭跟 PAY_SHEETS 不一樣時 payRead 本來就不留）；沒有就讀一次格子原樣。設文字格式之前讀。
  const before = (raw && raw.length === oldN) ? [cols.slice()].concat(raw) : sh.getRange(1, 1, Math.max(last, 1), nc).getValues();
  payForceTextCols(sh, cols, kind);
  const inv = function () { payInvalidate(kind); };
  const undoW = paySafePut_(sh, 1, nc, h, values, before, PAY_SHEET_NAME[kind] || kind, inv);
  const undoL = late.length ? payLateColsPut_(sh, kind, late, nc, h, rows, inv, undoW, infos) : null;
  payTmIo_('write.' + kind, tmW, rows.length);
  return undoL || undoW;
}
/* 後加的欄（PAY_LATE_COLS_，2026-12-02 主檔 job_allow；Codex 第一、二輪）：讀寫都照表頭名字對欄，絕不蓋別人放在那裡的東西。
 *  payLateColInfo_ 是唯一的欄位解析（寫入整張、追加、存主檔前的檢查都用它）：
 *   表頭剛好一個這個名字（在前 baseN 欄之後）＝用那欄，但那欄有任何公式 → 衝突；
 *   表頭有兩個以上 → 衝突（不猜用哪一個）；
 *   表頭沒有 → 候選＝「表頭最後一個非空欄」的下一欄，那欄任何一格有值或公式 → 衝突（不往後找）。
 *  衝突回 { err: 'master_col_conflict', why }，呼叫端拒絕寫入。沒有這欄、這批也都沒填＝不建欄（跟改版前逐格相同）。 */
var PAY_LATE_COLS_ = { master: ['job_allow', 'bank_json', 'health_dep'] };   // bank_json（2026-12-09 匯款清單薪資分頁）：同仁匯款帳戶，只有 payroll_bank_set 會寫，見「匯款清單薪資分頁」一節；health_dep：健保眷屬人數（2026-12-07），同一套後加欄做法
PAY_LATE_COLS_.input = ['custom_own'];   // 工時分頁的後加欄（自訂加扣沿用，2026-12-28）
/* 月結彙總的後加欄 carry_names（2026-12-28 自訂加扣每月沿用）：草稿沿用的自訂項名稱，綁月份、門市、工號（payCarryNamesStr_）。名稱只放這一欄；
 * ot_info.carry 只有金額——薪資影子匯出會整欄帶出 ot_info（舊版程式也會），這一欄不在任何版本的匯出白名單。
 * 這批列有人帶這個鍵（這次有人沿用，或分頁上已經有這欄、讀出來就帶著）才處理；還沒有任何人沿用過＝不建欄、不多讀，跟改版前逐格相同。 */
function payRunLate_(rows) { return (rows || []).some(function (r) { return r && r.carry_names !== undefined; }) ? ['carry_names'] : []; }
var PAY_LATE_COL_LABEL_ = { job_allow: '職務加給', bank_json: '匯款帳戶', health_dep: '健保眷屬人數', custom_own: '自訂加扣當月作主記號', carry_names: '沿用自訂項名稱' };
function payColLetter_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
/*  taken（2026-12-07 健保眷屬人數，第二個後加欄）：同一次寫入裡「前面已經排好要新增的欄」的欄號；表頭沒有這欄時，候選欄排在它們後面，
 *  兩欄都要新建時才不會搶到同一欄。沒傳＝跟以前一樣。 */
function payLateColInfo_(sh, name, baseN, taken) {
  const tk = (taken || []).reduce(function (a, c) { return Math.max(a, c); }, 0);
  if (typeof sh.getLastColumn !== 'function') return { col: Math.max(baseN + 1, tk + 1), exists: false };   // 測試替身沒有這個方法＝當成緊接在後（同 payEnsureCols_ 的略過寫法）
  const lastC = sh.getLastColumn(), lastR = sh.getLastRow();
  const hdr = lastC > 0 ? sh.getRange(1, 1, 1, lastC).getValues()[0] : [];
  const txt = function (v) { return String(v == null ? '' : v).trim(); };
  const hits = [];
  for (let i = 0; i < hdr.length; i++) if (txt(hdr[i]) === name) hits.push(i);
  const used = function (c, withValues) {   // 第 c 欄（1 起）有沒有公式（withValues：或任何值）
    if (lastR < 1 || c > lastC) return false;
    const rg = sh.getRange(1, c, lastR, 1);
    const f = typeof rg.getFormulas === 'function' ? rg.getFormulas() : [];
    if (f.some(function (r) { return txt(r[0]) !== ''; })) return true;
    return !!withValues && rg.getValues().some(function (r) { return r[0] !== '' && r[0] != null; });
  };
  const bad = function (why) { return { err: 'master_col_conflict', why: why, name: name }; };
  if (hits.length > 1) return bad('表頭有 ' + hits.length + ' 欄都叫 ' + name + '（' + hits.map(function (i) { return payColLetter_(i + 1); }).join('、') + '），不知道該用哪一欄');
  if (hits.length === 1) {
    if (hits[0] < baseN) return bad(name + ' 出現在前 ' + baseN + ' 欄（' + payColLetter_(hits[0] + 1) + '），欄位順序被動過');
    if (used(hits[0] + 1, false)) return bad(name + ' 那一欄（' + payColLetter_(hits[0] + 1) + '）有公式');
    return { col: hits[0] + 1, exists: true };
  }
  let last = -1;
  for (let j = 0; j < hdr.length; j++) if (txt(hdr[j]) !== '') last = j;
  const p = Math.max(last + 2, baseN + 1, tk + 1);
  if (used(p, true)) return bad('要新增的 ' + name + ' 欄（' + payColLetter_(p) + '）已經有東西');
  return { col: p, exists: false };
}
/** 後加欄這次要不要寫：表頭已有這欄（照寫，含空白）或這批有人填了非空白／非 0 的值。都沒有＝不碰（不建欄）。 */
function payLateNeed_(info, rows, c) {
  return !!(info && info.exists) || (rows || []).some(function (r) { return r && !payJobBlank_(r[c]); });
}
function payLateErr_(info) {
  const inp = !!info && info.name === 'custom_own', run = !!info && info.name === 'carry_names';   // 工時、月結分頁的後加欄（2026-12-28）：說對分頁名稱
  const e = new Error((run ? '月結分頁的' : inp ? '工時分頁的' : '薪資主檔的') + (PAY_LATE_COL_LABEL_[info && info.name] || '職務加給') + '欄位對不上，這次沒有儲存：' + info.why + '。請在試算表 ' + (run ? 'payroll_run' : inp ? 'payroll_input' : 'payroll_master') + ' 整理表頭後再存。');
  e.pay_code = info.err;
  return e;
}
/** payReplaceAll 的後加欄：每欄一次 paySafePut_（只動那一欄 h 列）；任一欄失敗就把已寫的欄與主區塊（undoW）倒回去再丟錯。回整體 undo()。 */
function payLateColsPut_(sh, kind, late, baseN, h, rows, inv, undoW, infos) {
  const undos = [undoW];
  try {
    late.forEach(function (c) {
      const p = infos[c].col;
      payEnsureCols_(sh, p);
      const vals = [[c]].concat(rows.map(function (r) { return [r[c] == null ? '' : payCellSafe_(r[c])]; }));
      const before = sh.getRange(1, p, h, 1).getValues();
      undos.push(paySafePut_(sh, 1, 1, h, vals, before, PAY_SHEET_NAME[kind] || kind, inv, p));
    });
  } catch (err) {
    let back = true;
    for (let i = undos.length - 1; i >= 0; i--) { try { undos[i](); } catch (e2) { back = false; } }
    if (!back) err.message = String(err.message || err) + '（前面已寫好的欄退回失敗，內容可能新舊混在一起，請立刻通知 Eason）';
    throw err;
  }
  return function undo() { for (let i = undos.length - 1; i >= 0; i--) undos[i](); };
}
/** 格線不夠 need 列就先加列（以前在清空之後才發現範圍超出 → 整張變空）。 */
function payEnsureRows_(sh, need) {
  const maxR = sh.getMaxRows();
  if (need > maxR) sh.insertRowsAfter(maxR, need - maxR);
}
/** 格線不夠 need 欄就先加欄（2026-12-02 主檔 append job_allow：格線範圍外 getRange 會丟例外，見 tests/helpers/sheets-like.js 第 17 條）。
 *  夠寬＝什麼都不做；測試替身沒有這兩個方法就略過（同 Requests.gs 加欄的寫法）。 */
function payEnsureCols_(sh, need) {
  if (!sh || typeof sh.getMaxColumns !== 'function' || typeof sh.insertColumnsAfter !== 'function') return;
  const maxC = sh.getMaxColumns();
  if (need > maxC) sh.insertColumnsAfter(maxC, need - maxC);
}
/** 安全覆寫（payReplaceAll 與各店 ot_month 共用）：從第 r0 列起 h 列 × nc 欄，一次 setValues 寫 values（不足的列、欄補空字串＝清掉）並當場送出；
 *  失敗就把 before 用同一招寫回再丟錯（訊息說有沒有還原成功）。成功回 undo()。onTouch：每次動到這張表時呼叫（清讀取快取用）。 */
function paySafePut_(sh, r0, nc, h, values, before, label, onTouch, c0) {
  const touch = function () { if (onTouch) onTouch(); };
  if (!h) return function () {};
  const put = function (vals) {
    const out = [];
    for (let i = 0; i < h; i++) {
      const row = (vals[i] || []).slice(0, nc);
      while (row.length < nc) row.push('');
      out.push(row);
    }
    sh.getRange(r0, c0 || 1, h, nc).setValues(out);
    payFlush_();   // 排隊中的寫入在這裡送出：送出失敗也在這裡丟出來，才接得到、還原得了
  };
  try { put(values); }
  catch (err) {
    touch();
    let restored = true;
    try { put(before); } catch (err2) { restored = false; try { console.error('薪資覆寫還原失敗 ' + label + '：' + err2); } catch (e3) {} }
    touch();
    throw payWriteErr_(label, err, restored);
  }
  return function undo() {
    touch();
    put(before);
    touch();
  };
}
function payFlush_() { if (typeof SpreadsheetApp !== 'undefined' && SpreadsheetApp && typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush(); }
function payWriteErr_(kind, err, restored) {
  const e = new Error('薪資分頁 ' + kind + ' 寫入失敗，' +
    (restored ? '已還原成寫入前的內容，請再按一次' : '還原也失敗，分頁內容可能不完整，請立刻通知 Eason') + '：' + (err && err.message || err));
  e.pay_kind = kind; e.pay_restored = restored;
  return e;
}
/** 一次寫好幾張表（[[kind, rows], ...] 依序寫）：後面那張失敗，前面已寫好的依相反順序寫回原內容，再把錯誤丟出去——
 *  要嘛全部換新、要嘛全部維持原樣。退回本身也失敗時錯誤訊息會說，並維持「依序寫」原本的順序保護（例：薪資計算的彙總最後寫）。 */
function payReplaceMany_(pairs) {
  const undos = [];
  try {
    pairs.forEach(function (p) {
      const u = payReplaceAll(p[0], typeof p[1] === 'function' ? p[1]() : p[1]);
      undos.push(typeof u === 'function' ? u : function () {});   // 測試把 payReplaceAll 換成假的時沒有 undo
    });
  } catch (err) {
    let allBack = true;
    for (let i = undos.length - 1; i >= 0; i--) {
      try { undos[i](); } catch (err2) { allBack = false; try { console.error('payReplaceMany_ 退回失敗 ' + pairs[i][0] + '：' + err2); } catch (e3) {} }
    }
    if (!allBack) err.message = String(err.message || err) + '（先寫好的分頁退回失敗，內容可能新舊混在一起，請立刻通知 Eason）';
    throw err;
  }
}

/* 寫回段加鎖（2026-11-04 夜間 QA #6）：各 handler 都是「開頭讀整張 → 算 → 用『別店列＋本店新列』整張覆寫」，
   兩店同時重算時，後寫的那支拿開頭讀到的舊整張蓋回去，先存的那店就被洗掉。
   只鎖寫回那一兩秒（重算本身可能幾十秒，不放進鎖裡，否則 LINE 綁定／送申請要排隊；打卡不用這把鎖）：
   fn 在鎖內執行，裡面一律 payRead 重讀最新整張（進鎖時已 payInvalidate），再篩、再寫。等不到鎖回 false。 */
const PAY_BUSY_ = { ok: false, error: 'busy', message: '薪資資料正在被另一台裝置儲存，請幾秒後再按一次' };
var PAY_LOCK_GEN_ = 0, PAY_IN_LOCK_ = 0;   // 寫鎖編號（見 PAY_RAW_CACHE 說明）
function payWriteLocked_(kinds, fn) {
  const lock = LockService.getScriptLock();
  // 計時（PAY_TIMING）：等寫鎖多久。typeof 先查：tests/config-single-save.test.js 只抽這一段出來跑（沒有計時工具＝不計時）
  const tmL = (typeof payTmT0_ === 'function') ? payTmT0_() : null;
  if (!lock.tryLock(30000)) { if (tmL != null) payTmIo_('lock.wait', tmL, 0); return false; }
  if (tmL != null) payTmIo_('lock.wait', tmL, 0);
  const prevLock = PAY_IN_LOCK_;
  PAY_IN_LOCK_ = ++PAY_LOCK_GEN_;   // 這把鎖的編號：鎖內 payRead 讀的那份才給 payReplaceAll 還原用
  if (typeof PAY_BR_ !== 'undefined' && PAY_BR_) payBrKill_('');   // 一次讀回多張（PAY_BATCH_READ）：進過寫鎖之後這次請求一律照舊一張一張讀
  try {
    kinds.forEach(payInvalidate);
    fn();
    const tmF = tmL != null ? payTmT0_() : null;
    SpreadsheetApp.flush();
    if (tmF != null) payTmIo_('lock.flush', tmF, 0);
    return true;
  } finally { PAY_IN_LOCK_ = prevLock; lock.releaseLock(); }
}
/** 鎖內重讀整張、留下 keep 為真的列、接上 rows 寫回。 */
function payReplaceKeep_(kind, keep, rows) {
  return payWriteLocked_([kind], function () { payReplaceAll(kind, payRead(kind).filter(keep).concat(rows)); });
}

function payAppend(kind, rows) {
  payInvalidate(kind);
  if (!rows.length) return;
  const late = PAY_LATE_COLS_[kind] || [];   // 後加的欄照表頭名字寫（同 payReplaceAll）；這批都沒填就不碰那欄
  const sh = paySheet(kind), cols = late.length ? PAY_SHEETS[kind].filter(function (c) { return late.indexOf(c) < 0; }) : PAY_SHEETS[kind];
  const tmA = payTmT0_();   // 計時（PAY_TIMING）
  payEnsureCols_(sh, cols.length);   // 新分頁格線不夠寬時先加欄
  payForceTextCols(sh, cols, kind);
  const values = rows.map(function (r) { return cols.map(function (c) { return r[c] == null ? '' : payCellSafe_(r[c]); }); });
  const takenA = [];   // 同 payReplaceAll：兩欄都要新建時依序排
  late.forEach(function (c) {   // 先檢查（還沒寫任何東西）
    if (rows.some(function (r) { return r && !payJobBlank_(r[c]); })) { const i0 = payLateColInfo_(sh, c, cols.length, takenA); if (i0.err) throw payLateErr_(i0); if (!i0.exists) takenA.push(i0.col); }
  });
  const r0 = sh.getLastRow() + 1;
  sh.getRange(r0, 1, values.length, cols.length).setValues(values);
  late.forEach(function (c) {
    if (!rows.some(function (r) { return r && !payJobBlank_(r[c]); })) return;   // 這批都沒填＝不碰那欄
    const info = payLateColInfo_(sh, c, cols.length);
    if (info.err) throw payLateErr_(info);
    const p = info.col;
    payEnsureCols_(sh, p);
    if (!info.exists) sh.getRange(1, p).setValue(c);
    sh.getRange(r0, p, rows.length, 1).setValues(rows.map(function (r) { return [r[c] == null ? '' : payCellSafe_(r[c])]; }));
  });
  payTmIo_('append.' + kind, tmA, rows.length);
}

/** 參數取值順序：該門市覆寫 → 集團預設（store 空白）→ 程式內建 PAY_CONFIG_DEFAULT */
function payConfig(store) {
  const st = store ? String(store) : '';
  const glob = {}, own = {};
  function cast(v) {
    const s2 = String(v);
    return (s2 === 'true') ? true : (s2 === 'false') ? false :
           (s2 !== '' && isFinite(Number(s2)) ? Number(s2) : s2);
  }
  payRead('config').forEach(function (r) {
    const rs = String(r.store || '');
    if (rs === '') glob[r.key] = cast(r.value);
    else if (st && rs === st) own[r.key] = cast(r.value);
  });
  const out = {};
  PAY_CONFIG_DEFAULT.forEach(function (d) { out[d[0]] = d[1]; });
  Object.keys(glob).forEach(function (k) { out[k] = glob[k]; });
  Object.keys(own).forEach(function (k) { out[k] = own[k]; });
  return out;
}
/** 參數來源標示（設定頁用）：回 {key: 'own'|'global'|'builtin'} */
function payConfigSource(store) {
  const st = store ? String(store) : '';
  const src = {};
  PAY_CONFIG_DEFAULT.forEach(function (d) { src[d[0]] = 'builtin'; });
  payRead('config').forEach(function (r) {
    const rs = String(r.store || '');
    if (rs === '') { if (src[r.key] !== 'own') src[r.key] = 'global'; }
    else if (st && rs === st) src[r.key] = 'own';
  });
  return src;
}

/* ═══════════════════ 門市工具（多店：各店打卡各自一份試算表）═══════════════════ */

function payStoreRow(code) {
  const c = payStore(code);
  return payRead('store').filter(function (s) { return String(s.code) === c; })[0] || null;
}
/** 該門市的打卡試算表；門市表沒填 clock_ss_id 就用本地試算表（＝光復現況，行為不變）。
 *  同一次請求內快取，避免重複 openById。 */
var PAY_SS_CACHE = {};
/** 該門市有沒有連打卡系統（預設店永遠有；其他店要填 clock_ss_id） */
function payHasClock(store) {
  const c = payStore(store);
  if (c === PAY_DEFAULT_STORE) return true;
  const row = payStoreRow(c);
  return !!(row && String(row.clock_ss_id || ''));
}
/** 取該門市的打卡試算表。soft=true 時，未連打卡的門市回 null（＝手動輸入模式），不丟錯。 */
function payClockSS(store, soft) {
  const c = payStore(store);
  if (PAY_SS_CACHE[c]) return PAY_SS_CACHE[c];
  const row = payStoreRow(c);
  const id = row ? String(row.clock_ss_id || '') : '';
  var ss;
  if (!id) {
    // 預設店（光復）留空＝用本系統所在的試算表。
    // 其他門市留空＝還沒接打卡：手動輸入模式回 null；真的需要打卡資料的功能才丟錯。
    if (c !== PAY_DEFAULT_STORE) {
      if (soft) return null;
      throw new Error('門市 ' + c + ' 尚未連結打卡系統（未設定「打卡試算表 ID」）。此門市的工時請在「出勤資料」手動輸入；若要自動歸集，請到 參數設定 → 門市設定 填入試算表 ID。');
    }
    const tmO = payTmT0_();   // 計時（PAY_TIMING）：開打卡試算表
    ss = getSS();
    payTmIo_('open.' + payTmSide_(c), tmO, 0);
  }
  else {
    const tmO = payTmT0_();
    try { ss = SpreadsheetApp.openById(id); }
    catch (e) {
      // 試算表 ID 不回給呼叫端（Code.gs 會把例外字串當 detail 回傳）；只寫進執行紀錄給系統管理者查（payroll-scope fix2-5）
      Logger.log('payClockSS 開不起來：門市 ' + c + ' clock_ss_id=' + id + '：' + (e && e.message));
      throw new Error('門市 ' + c + ' 的打卡試算表開不起來，請找系統管理者檢查門市設定');
    }
    payTmIo_('open.' + payTmSide_(c), tmO, 0);
  }
  PAY_SS_CACHE[c] = ss;
  return ss;
}
/** 讀某門市打卡試算表的某張分頁（請求內快取）。
 *  ⚠ payCollect、payAnnualInfo、payroll_punch 都會讀同幾張表，不快取就是重複全表讀取。 */
var PAY_CLOCK_CACHE = {};
var PAY_CLOCK_MISSING = {};   // 試算表開得起來、但這張分頁不存在的「門市|分頁」（2026-12-01 補休帳支援店帳號用：缺頁≠空頁；回傳值照舊是 []）
function payClockRead(store, sheetName) {
  const key = payStore(store) + '|' + sheetName;
  if (PAY_CLOCK_CACHE[key]) return PAY_CLOCK_CACHE[key];
  var rows = [], ss, tmC, sh;
  try {
    ss = payClockSS(store, true);          // 未連打卡的門市回 null → 視為沒有資料
    tmC = payTmT0_();   // 計時（PAY_TIMING）：開檔另記 open.*，這裡算找分頁＋讀格子
    sh = ss ? ss.getSheetByName(sheetName) : null;
    if (sh) rows = ((typeof PAY_BR_ !== 'undefined' && PAY_BR_) ? payBrGot_(sh, 'c|' + key) : readSheetAsObjects(sh)).rows.map(stripRowIndex);
  } catch (e) { PAY_SF_READ_BAD['clockerr|' + key] = true; throw e; }   // 班表查不到放行：開表／讀表失敗先記下（呼叫端吞掉例外也擋得住），照樣丟
  if (!ss) PAY_SF_READ_BAD['nolink|' + payStore(store)] = true;   // 班表查不到放行：沒連打卡（paySchedFreeReadBad_ 只對計薪單位以外的店算數）
  else if (!sh) PAY_CLOCK_MISSING[key] = true;
  // events.ts 有人手貼成「2026-07-15 09:00:00」時 Sheets 會轉成 Date：先正規化，忘刷卡統計與總表才切得到日期（2026-11-04 仿試算表測試；Code.gs 每條路徑都這樣做）
  if (sheetName === 'events') rows.forEach(function (r) { r.ts = normCellTs(r.ts); });
  if (tmC != null) payTmIo_('clock.' + payTmSide_(store) + '.' + String(sheetName).toLowerCase().replace(/[^a-z0-9_]/g, ''), tmC, rows.length);
  PAY_CLOCK_CACHE[key] = rows;
  return rows;
}

/** 這張分頁是不是「試算表開得起來但分頁不存在」（要先 payClockRead 過）。舊路徑不看它，行為不變。 */
function payClockMissing_(store, sheetName) { return !!PAY_CLOCK_MISSING[payStore(store) + '|' + sheetName]; }
/* ═══════════════════ 一次讀回多張（2026-12-06，指令碼屬性 PAY_BATCH_READ）BEGIN ═══════════════════
 * 為什麼：鎖定、重算、開頁的時間 8 成花在讀試算表，每讀一張約 0.2–0.3 秒、慢在「一張接一張」（總部鎖定要讀 6 家別店打卡表、25 張分頁）。
 *         Apps Script 唯一能同時送的方法是 UrlFetchApp.fetchAll：請求一開始用 Sheets API（spreadsheets.get）每份試算表一個呼叫、全部同時送，
 *         之後 payRead／payClockRead 第一次讀那張表時直接用讀回來的格子，不再一張一張讀。
 * 三段開關＝指令碼屬性 PAY_BATCH_READ（去頭尾空白、不分大小寫）。切換用管理動作 payroll_batch_read_set（admin_key＋mode:'off'|'compare'|'on'，2026-12-07）：
 *   光復指令碼屬性已滿 50 個，編輯器不能再新增、超過 50 個整區變唯讀，所以不靠編輯器設。'off'＝刪掉這個屬性。
 *   沒設、off、空白、其他任何值、讀屬性失敗 → 關：完全照現行讀法（只多讀這一個屬性），不送任何 Sheets API、不碰快取、不寫紀錄。
 *   compare → 比對：計算一律用現行讀法讀到的值（回應、寫入跟關一模一樣）；另外在請求開頭用新讀法同時讀一份，
 *             現行讀法每讀一張就跟新讀法那份逐格比，次數、不同格數、哪張表哪一格、兩邊型別代碼記進比對紀錄（不記任何格子的值）。
 *   on      → 開：用新讀法讀到的格子；新讀法沒讀到、讀失敗、這張不支援、已經寫過或進過寫鎖 → 那張照現行讀法讀（只會變慢，不會用錯）。
 * 只包 payroll_month／payroll_calc／payroll_finalize／payroll_input_set 四支（同 PAY_TIMING）；06:00 每日重算等排程不經這層 → 照舊讀。
 * 要讀哪些表：上一次同一計薪單位的請求「實際讀過」的清單（快取 PAY_BR_PLAN|<單位>，6 小時）；沒有清單＝這次照舊讀、只記清單。
 *   清單只決定先讀哪幾張；用不用一律看這次請求當下的條件（同一份試算表、同一張分頁編號與名稱、沒寫過、不在寫鎖內），清單錯了只會少省或白讀。
 * 什麼時候不用新讀法那份（照現行讀法）：
 *   進過寫鎖（payWriteLocked_）、建過分頁、要寫打卡表（ot_month）之後：這次請求剩下的全部；payInvalidate(某張)：那一張。
 *   同一張第二次以後的讀（現行本來就有請求內快取；失效後重讀一律現行讀法）。
 *   試算表時區不是 Asia/Taipei、分頁有錯誤值格（#N/A 等）、範圍不是從 A1 開始、回應形狀不對 → 那張（或那份）不支援。
 * 型別對照（spreadsheets.get 的 effectiveValue＋effectiveFormat.numberFormat.type，目標＝getDataRange().getValues()）：
 *   stringValue → 字串（含 '001' 這種文字數字）；boolValue → 布林；numberValue → 數字（含百分比、貨幣、文字格式裡的數字）；
 *   numberValue 且格式 DATE／TIME／DATE_TIME → Date（序號以 1899-12-30 台北時間起算，四捨五入到毫秒）；
 *   沒有 effectiveValue：有公式＝''（算進範圍）、沒公式＝空白格；範圍＝有內容的最後一列、最後一欄；整張沒內容＝[['']]。
 *   還原後交給原本的 readSheetAsObjects 組物件（表頭、各列、__rowIndex 都同一支函式產生）。
 * 比對紀錄：只用一個指令碼屬性 PAY_BATCH_READ_STAT（每次請求結束更新一次；只有次數、型別代碼、分頁代號，沒有值、姓名、金額、試算表 ID）。
 *   單值上限 PAY_BR_STAT_MAX_ 位元組（Apps Script 每值 9 KB）：超過先丟最舊的差異明細（cut）、再丟最舊的日子（days_cut），都計數。
 *   統計鎖拿不到：這次摘要放進指令碼快取固定 4 格（不佔指令碼屬性、不跟拿著鎖的那個請求搶同一個屬性），下次拿到鎖時併進來；
 *   4 格滿了＝丟掉、在快取計數，併進主紀錄的 drop。（2026-12-07 前是另外 5 個屬性 PAY_BATCH_READ_LOST_0..3／_DROP，摘要照讀、重設時一起清。）
 *   看法：payroll_status 帶 batch_read:true（回應多 batch_read 摘要），或在編輯器執行 payBatchReadReport()。重新開始計算：payBatchReadReset()。
 *   屬性數：關＝0 個；compare／on＝開關＋紀錄 2 個；切回 off 後紀錄留著（1 個），payBatchReadReset() 才清。
 * 需要：光復 Apps Script 專案的 Google Cloud 專案啟用 Google Sheets API（編輯器「服務」加 Google Sheets API）。沒啟用＝API 回 403，
 *   compare／on 都自動照現行讀法，紀錄 fail.perm 會一直加。授權範圍不變（試算表、對外連線本來就有）。
 * 任何一步出錯一律吞掉、照現行讀法；不改任何金額規則。 */
var PAY_BR_ = null;   // 這個請求的一次讀回狀態（關＝null；payRead／payClockRead 先看它，null 就走原本那行）
const PAY_BR_PROP_ = 'PAY_BATCH_READ';
const PAY_BR_STAT_ = 'PAY_BATCH_READ_STAT';
const PAY_BR_LOST_ = 'PAY_BATCH_READ_LOST_';   // 舊版（2026-12-06）的暫存格屬性字首（0..3＋DROP）：本版不再寫，摘要照讀、重設時清掉
const PAY_BR_API_ = 'https://sheets.googleapis.com/v4/spreadsheets/';
const PAY_BR_FIELDS_ = 'properties.timeZone,sheets(properties(sheetId,title),data(startRow,startColumn,rowData.values(effectiveValue,userEnteredValue.formulaValue,effectiveFormat.numberFormat.type)))';
const PAY_BR_TZ_ = 'Asia/Taipei', PAY_BR_TZ_MS_ = 8 * 3600000;
const PAY_BR_PLAN_TTL_ = 21600, PAY_BR_PLAN_MAX_ = 80, PAY_BR_LAST_MAX_ = 20, PAY_BR_DAYS_ = 40;
const PAY_BR_UNS_ = { uns: 'err' };   // 有錯誤值格（或認不得的值）＝這張不支援
const PAY_BR_OLD_ = { uns: 'old' };   // 日期／時間格早於 1980-01-01（台北 1974–75 有夏令時間，固定 +8 會差 1 小時）＝這張照舊讀；純時間格（序號 0–1，1899-12-30）除外
const PAY_BR_FMT_ = { uns: 'fmt' };   // 認不得的數字格式種類（例如將來出現 DURATION）＝這張照舊讀
const PAY_BR_D1980_ = 29221;          // 1980-01-01 的試算表日期序號
const PAY_BR_NUMTY_ = { '': 1, NUMBER_FORMAT_TYPE_UNSPECIFIED: 1, TEXT: 1, NUMBER: 1, PERCENT: 1, CURRENCY: 1, SCIENTIFIC: 1 };   // 這幾種＝getValues 給數字
const PAY_BR_SLOTS_ = 4, PAY_BR_SLOT_MAX_ = 2000, PAY_BR_LOCK_MS_ = 10;   // 統計鎖拿不到：最多 4 格暫存、每格 ≤2000 字；鎖只試 10 毫秒（不讓請求結尾多等）
const PAY_BR_DROP_ = 'PAY_BATCH_READ_LOST_DROP';   // 舊版丟棄計數屬性（本版不再寫）
const PAY_BR_STAT_MAX_ = 8500;   // 比對紀錄單值上限（UTF-8 位元組；Apps Script 每個屬性值 9 KB）
const PAY_BR_PEND_ = 'PAY_BR_PEND|', PAY_BR_PEND_DROP_ = 'PAY_BR_PEND|drop', PAY_BR_PEND_TTL_ = 21600;   // 鎖拿不到時的快取暫存格（0..3）與丟棄計數；6 小時
const PAY_BR_MODES_ = { off: 1, compare: 1, on: 1 };   // payroll_batch_read_set 只收這三個字（原樣、小寫）
/** 1＝比對、2＝開；認不得的值一律當關（0） */
function payBrMode_() {
  let v = '';
  try { v = String(PropertiesService.getScriptProperties().getProperty(PAY_BR_PROP_) || '').trim().toLowerCase(); } catch (e) { v = ''; }
  return v === 'compare' ? 1 : (v === 'on' ? 2 : 0);
}
function payBrNew_(mode, action, store) {
  return { mode: mode, action: String(action), store: String(store), pre: {}, seen: {}, reads: [], dead: false, deadLab: {}, drop: {}, plan: [],
           st: { calls: 0, ok: 0, sheets: 0, ms: 0, used: 0, fb: {}, fail: {}, uns: {}, cmp: 0, same: 0, diff: 0, cells: 0, ty: {}, det: [] } };
}
function payBrCnt_(o, k, n) { o[k] = (o[k] || 0) + (n === undefined ? 1 : n); }
/** 寫入或失效：lab 空字串＝這次請求剩下的全部不用；'p|<kind>'＝那一張 */
function payBrKill_(lab) {
  const br = PAY_BR_;
  if (!br) return;
  if (!lab) br.dead = true; else br.deadLab[lab] = true;
}
function payBrA1_(title) { return "'" + String(title).replace(/'/g, "''") + "'"; }
/** 一格 → getValues 會給的值；PAY_BR_UNS_＝錯誤值或認不得；null＝沒有內容（算範圍用） */
function payBrCell_(cell) {
  if (!cell || typeof cell !== 'object') return null;
  const ev = cell.effectiveValue;
  const hasF = !!(cell.userEnteredValue && typeof cell.userEnteredValue === 'object' && cell.userEnteredValue.formulaValue !== undefined);
  if (!ev || typeof ev !== 'object') return hasF ? '' : null;
  if (ev.errorValue !== undefined) return PAY_BR_UNS_;
  if (ev.stringValue !== undefined) return String(ev.stringValue);
  if (ev.boolValue !== undefined) return ev.boolValue === true;
  if (ev.numberValue !== undefined) {
    const n = Number(ev.numberValue);
    if (!isFinite(n)) return PAY_BR_UNS_;
    const nf = cell.effectiveFormat && cell.effectiveFormat.numberFormat, ty = nf ? String(nf.type || '') : '';
    if (ty === 'DATE' || ty === 'TIME' || ty === 'DATE_TIME') {
      if (n < PAY_BR_D1980_ && !(n >= 0 && n < 1)) return PAY_BR_OLD_;
      // 四捨五入到毫秒（不是無條件捨去：整秒時間有約三成在浮點運算後差 1 毫秒，捨去會錯）
      return new Date(Math.round((n - 25569) * 86400000) - PAY_BR_TZ_MS_);
    }
    if (!PAY_BR_NUMTY_[ty]) return PAY_BR_FMT_;
    return n;
  }
  return PAY_BR_UNS_;
}
/** GridData → 跟 getDataRange().getValues() 同形狀的二維陣列；不支援回 { uns: 原因 } */
function payBrGrid_(data) {
  if (!data || typeof data !== 'object') return { uns: 'shape' };
  if ((data.startRow || 0) !== 0 || (data.startColumn || 0) !== 0) return { uns: 'shape' };
  const rd = Array.isArray(data.rowData) ? data.rowData : [];
  const raw = [];
  let lastR = -1, lastC = -1, bad = '';
  for (let i = 0; i < rd.length && !bad; i++) {
    const vals = (rd[i] && Array.isArray(rd[i].values)) ? rd[i].values : [];
    const row = raw[i] = [];
    for (let j = 0; j < vals.length; j++) {
      const v = payBrCell_(vals[j]);
      if (v === PAY_BR_UNS_ || v === PAY_BR_OLD_ || v === PAY_BR_FMT_) { bad = v.uns; break; }
      row[j] = v;
      if (v !== null) { if (i > lastR) lastR = i; if (j > lastC) lastC = j; }
    }
  }
  if (bad) return { uns: bad };
  if (lastR < 0) return [['']];
  const out = [];
  for (let i = 0; i <= lastR; i++) {
    const src = raw[i] || [], row = [];
    for (let j = 0; j <= lastC; j++) row.push(src[j] === null || src[j] === undefined ? '' : src[j]);
    out.push(row);
  }
  return out;
}
/** 給 readSheetAsObjects 的假分頁：只有 getDataRange().getValues() 與 getName()；刻意沒有 getSheetId（不進 READ_MEMO_） */
function payBrFake_(title, grid) {
  return { getDataRange: function () { return { getValues: function () { return grid; } }; }, getName: function () { return String(title); } };
}
/** 請求開頭：照清單每份試算表送一個 spreadsheets.get，全部同時送；結果放 br.pre['<試算表ID>|<分頁編號>'] */
function payBrPrefetch_(br, plan) {
  const byId = {}, ids = [];
  (plan || []).forEach(function (e) {
    if (!Array.isArray(e) || !e[0] || e[2] === undefined) return;
    const id = String(e[0]);
    if (!byId[id]) { byId[id] = {}; ids.push(id); }
    byId[id][String(e[2])] = 1;
  });
  if (!ids.length) return;
  const st = br.st, t0 = Date.now(), tm = (typeof payTmT0_ === 'function') ? payTmT0_() : null;
  let tok = '';
  try { tok = String(ScriptApp.getOAuthToken() || ''); } catch (e) { tok = ''; }
  if (!tok) { payBrCnt_(st.fail, 'tok', ids.length); return; }
  const reqs = ids.map(function (id) {
    return { url: PAY_BR_API_ + encodeURIComponent(id) + '?includeGridData=true&fields=' + encodeURIComponent(PAY_BR_FIELDS_) +
                  Object.keys(byId[id]).map(function (t) { return '&ranges=' + encodeURIComponent(payBrA1_(t)); }).join(''),
             method: 'get', headers: { Authorization: 'Bearer ' + tok }, muteHttpExceptions: true };
  });
  st.calls += reqs.length;
  let resps = null;
  try { resps = UrlFetchApp.fetchAll(reqs); } catch (e) { resps = null; }
  ids.forEach(function (id, i) {
    const resp = resps && resps[i];
    if (!resp) { payBrCnt_(st.fail, 'ex'); return; }
    let code = 0;
    try { code = Number(resp.getResponseCode()); } catch (e) { code = 0; }
    if (code !== 200) {
      payBrCnt_(st.fail, code === 429 ? 'quota' : (code === 401 || code === 403) ? 'perm' : code === 400 ? 'bad_req' : 'http');
      if (code === 400 || code === 404) br.drop[id] = true;   // 清單裡有已經不存在的分頁／試算表：這份從清單拿掉，下次重新學
      return;
    }
    let j = null;
    try { j = JSON.parse(resp.getContentText()); } catch (e) { j = null; }
    if (!j || typeof j !== 'object' || !Array.isArray(j.sheets)) { payBrCnt_(st.fail, 'json'); return; }
    st.ok++;
    const tz = j.properties && j.properties.timeZone;
    j.sheets.forEach(function (sh) {
      const p = sh && sh.properties;
      if (!p || p.sheetId === undefined || p.title === undefined) { payBrCnt_(st.uns, 'shape'); return; }
      let grid;
      if (tz !== PAY_BR_TZ_) grid = { uns: 'tz' };
      else if (!Array.isArray(sh.data) || sh.data.length !== 1) grid = { uns: 'shape' };
      else grid = payBrGrid_(sh.data[0]);
      if (Array.isArray(grid)) st.sheets++; else payBrCnt_(st.uns, grid.uns);
      br.pre[id + '|' + String(p.sheetId)] = { t: String(p.title), grid: Array.isArray(grid) ? grid : null, uns: Array.isArray(grid) ? '' : grid.uns };
    });
  });
  st.ms += Date.now() - t0;
  if (tm != null && typeof payTmIo_ === 'function') payTmIo_('br.fetch', tm, st.sheets);
}
/** 型別代碼（只記代碼不記值）：1 字串 2 空字串 3 數字 4 布林 5 日期 6 沒有這格／這列 7 null 8 其他 */
function payBrTy_(v) {
  if (v === undefined) return 6;
  if (v === null) return 7;
  if (v instanceof Date) return 5;
  if (typeof v === 'string') return v === '' ? 2 : 1;
  if (typeof v === 'number') return 3;
  if (typeof v === 'boolean') return 4;
  return 8;
}
function payBrEq_(a, b) {
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  return typeof a === typeof b && a === b;
}
/** 逐格比兩份 readSheetAsObjects 的結果（表頭算第 1 列；各列依欄名比，欄號＝表頭裡那個名字最後出現的位置）。型別配對記成「現行_新」 */
function payBrCmp_(cur, bat) {
  const r = { rc: cur.rows.length, rb: bat.rows.length, d: 0, r: 0, c: 0, tc: 0, tb: 0, ty: {} };
  const note = function (row, col, a, b) {
    r.d++;
    const k = 't' + payBrTy_(a) + '_' + payBrTy_(b);
    r.ty[k] = (r.ty[k] || 0) + 1;
    if (!r.r) { r.r = row; r.c = col; r.tc = payBrTy_(a); r.tb = payBrTy_(b); }
  };
  const hc = cur.headers || [], hb = bat.headers || [];
  for (let j = 0; j < Math.max(hc.length, hb.length); j++) if (!payBrEq_(hc[j], hb[j])) note(1, j + 1, hc[j], hb[j]);
  const names = hc.map(String);
  for (let i = 0; i < Math.max(cur.rows.length, bat.rows.length); i++) {
    const a = cur.rows[i], b = bat.rows[i];
    if (!a || !b) { note(i + 2, 0, a, b); continue; }
    const keys = {};
    Object.keys(a).forEach(function (k) { keys[k] = 1; });
    Object.keys(b).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).forEach(function (k) { if (!payBrEq_(a[k], b[k])) note(i + 2, names.lastIndexOf(k) + 1, a[k], b[k]); });
  }
  return r;
}
/** 分頁代號（紀錄用）：p.<薪資表種類>、c.<門市代碼小寫>.<分頁名>；只留 a-z0-9_. */
function payBrKey_(lab) {
  const p = String(lab).split('|');
  const k = p[0] === 'p' ? 'p.' + p[1] : 'c.' + String(p[1] || '').toLowerCase() + '.' + String(p.slice(2).join('_')).toLowerCase();
  return k.replace(/[^a-z0-9_.]/g, '').slice(0, 50) || 'x';
}
/** payRead／payClockRead 第一次讀某張表（PAY_BR_ 不是 null 才會叫到這裡）。回傳跟 readSheetAsObjects(sh) 同形狀。 */
function payBrGot_(sh, lab) {
  const br = PAY_BR_;
  let id = '', gid = '', title = '';
  try { id = String(sh.getParent().getId()); gid = String(sh.getSheetId()); title = String(sh.getName()); } catch (e) { id = ''; }
  const k = id + '|' + gid;
  const ent = id ? br.pre[k] : null;
  if (ent) delete br.pre[k];   // 只用一次：之後同一張的讀取有請求內快取，失效後重讀一律現行讀法
  const inLock = typeof PAY_IN_LOCK_ !== 'undefined' && !!PAY_IN_LOCK_;
  if (id && !br.seen[k]) { br.seen[k] = 1; br.reads.push([id, gid, title]); }   // 學清單：這次請求第一次讀的每一張都記（同一單位別支動作可能在寫入前就讀到它）
  let why = '';
  if (!id) why = 'id';
  else if (inLock) why = 'lock';
  else if (br.dead || br.deadLab[lab]) why = 'dead';
  else if (!ent) why = 'none';
  else if (ent.uns) why = 'uns';
  else if (ent.t !== title) why = 'title';
  if (br.mode === 2) {
    if (!why) {
      let got = null;
      try { got = readSheetAsObjects(payBrFake_(title, ent.grid)); } catch (e) { got = null; }
      if (got && Array.isArray(got.rows)) { br.st.used++; return got; }
      why = 'conv';
    }
    payBrCnt_(br.st.fb, why);
    return readSheetAsObjects(sh);
  }
  const cur = readSheetAsObjects(sh);   // 比對：計算一律用現行讀法這份；讀失敗照樣往外丟（跟關一樣）
  if (why) { payBrCnt_(br.st.fb, why); return cur; }
  try {
    const bat = readSheetAsObjects(payBrFake_(title, ent.grid));
    const c = payBrCmp_({ headers: cur.headers || [], rows: cur.rows || [] }, { headers: bat.headers || [], rows: bat.rows || [] });
    const st = br.st;
    st.cmp++;
    if (!c.d) st.same++;
    else {
      st.diff++; st.cells += c.d;
      Object.keys(c.ty).forEach(function (t) { payBrCnt_(st.ty, t, c.ty[t]); });
      if (st.det.length < 8) st.det.push({ k: payBrKey_(lab), rc: c.rc, rb: c.rb, d: c.d, r: c.r, c: c.c, tc: c.tc, tb: c.tb });
    }
  } catch (e) { payBrCnt_(br.st.fb, 'cmp_err'); }
  return cur;
}
function payBrPlanKey_(store) { return 'PAY_BR_PLAN|' + String(store).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40); }
function payBrPlanGet_(store) {
  try {
    const s = CacheService.getScriptCache().get(payBrPlanKey_(store));
    const a = s ? JSON.parse(s) : null;
    return Array.isArray(a) ? a : [];
  } catch (e) { return []; }
}
/** 清單＝這次實際讀的＋舊清單（拿掉這次 400／404 的試算表）；有變才寫回 */
function payBrPlanSave_(br) {
  try {
    const old = br.plan || [], seen = {}, out = [];
    const add = function (e) {
      if (!Array.isArray(e) || !e[0] || br.drop[String(e[0])]) return;
      const k = String(e[0]) + '|' + String(e[1]);
      if (seen[k] || out.length >= PAY_BR_PLAN_MAX_) return;
      seen[k] = 1; out.push([String(e[0]), String(e[1]), String(e[2])]);
    };
    br.reads.forEach(add);
    old.forEach(add);
    const key = function (a) { return a.map(function (e) { return e.join('|'); }).sort().join('\n'); };
    if (key(out) !== key(old)) CacheService.getScriptCache().put(payBrPlanKey_(br.store), JSON.stringify(out), PAY_BR_PLAN_TTL_);
  } catch (e) { /* 清單存不了：下次照舊讀 */ }
}
function payBrDay_() { try { return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd'); } catch (e) { return ''; } }
function payBrSum_(o) { let n = 0; Object.keys(o || {}).forEach(function (k) { n += Number(o[k]) || 0; }); return n; }
/** 這次請求的摘要併進比對紀錄 S（只有次數與代碼） */
function payBrMerge_(S, br) {
  const st = br.st, day = payBrDay_(), now = (typeof nowTaipeiIso === 'function') ? nowTaipeiIso() : '';
  S.v = 1;
  if (!S.from) S.from = now;
  S.last = now;
  const T = S.tot = S.tot || {};
  payBrCnt_(T, br.mode === 2 ? 'req_on' : 'req_cmp');
  payBrCnt_(T, 'calls', st.calls); payBrCnt_(T, 'calls_ok', st.ok); payBrCnt_(T, 'pre_sheets', st.sheets); payBrCnt_(T, 'pre_ms', st.ms);
  payBrCnt_(T, 'used', st.used); payBrCnt_(T, 'cmp', st.cmp); payBrCnt_(T, 'same', st.same); payBrCnt_(T, 'diff', st.diff); payBrCnt_(T, 'cells', st.cells);
  ['fb', 'fail', 'uns', 'ty'].forEach(function (g) { S[g] = S[g] || {}; Object.keys(st[g]).forEach(function (k) { payBrCnt_(S[g], k, st[g][k]); }); });
  S.day = S.day || {};
  const d = S.day[day] = S.day[day] || [0, 0, 0, 0, 0, 0, 0, 0];   // [請求, 比了幾張, 不同幾張, 不同幾格, 用新讀法幾張, 照舊讀幾張, 讀失敗幾次, 相同幾張]
  d[0]++; d[1] += st.cmp; d[2] += st.diff; d[3] += st.cells; d[4] += st.used; d[5] += payBrSum_(st.fb); d[6] += payBrSum_(st.fail); d[7] += st.same;
  const days = Object.keys(S.day).sort();
  while (days.length > PAY_BR_DAYS_) delete S.day[days.shift()];
  S.diffs = S.diffs || [];
  st.det.forEach(function (x) { S.diffs.push(Object.assign({ at: now, a: br.action.replace(/^payroll_/, ''), m: br.mode }, x)); });
  while (S.diffs.length > PAY_BR_LAST_MAX_) S.diffs.shift();
  return S;
}
/** 另一份摘要 x（暫存格）的次數併進 S */
function payBrAdd_(S, x) {
  S.tot = S.tot || {};
  Object.keys(x.tot || {}).forEach(function (t) { payBrCnt_(S.tot, t, Number(x.tot[t]) || 0); });
  ['fb', 'fail', 'uns', 'ty'].forEach(function (g) { S[g] = S[g] || {}; Object.keys(x[g] || {}).forEach(function (t) { payBrCnt_(S[g], t, Number(x[g][t]) || 0); }); });
  S.day = S.day || {};
  Object.keys(x.day || {}).forEach(function (d) { const a = S.day[d] = S.day[d] || [0, 0, 0, 0, 0, 0, 0, 0]; (x.day[d] || []).forEach(function (v, i) { a[i] = (a[i] || 0) + (Number(v) || 0); }); });
  if (x.cut) payBrCnt_(S, 'cut', Number(x.cut) || 0);
  S.diffs = (S.diffs || []).concat(x.diffs || []);
  while (S.diffs.length > PAY_BR_LAST_MAX_) S.diffs.shift();
  if (x.from && (!S.from || x.from < S.from)) S.from = x.from;
  if (x.last && (!S.last || x.last > S.last)) S.last = x.last;
  return S;
}
function payBrLen_(s) { try { return unescape(encodeURIComponent(s)).length; } catch (e) { return String(s).length * 3; } }
/** 比對紀錄 S 轉成要存的字串，守 PAY_BR_STAT_MAX_：先丟最舊的差異明細（cut）、再丟最舊的日子（days_cut）；還是太長（不該發生）只留總數（trunc） */
function payBrFit_(S) {
  let s = JSON.stringify(S);
  while (payBrLen_(s) > PAY_BR_STAT_MAX_ && S.diffs && S.diffs.length) { S.diffs.shift(); payBrCnt_(S, 'cut'); s = JSON.stringify(S); }
  const days = Object.keys(S.day || {}).sort();
  while (payBrLen_(s) > PAY_BR_STAT_MAX_ && days.length) { delete S.day[days.shift()]; payBrCnt_(S, 'days_cut'); s = JSON.stringify(S); }
  if (payBrLen_(s) > PAY_BR_STAT_MAX_) {
    const T = {};
    ['v', 'from', 'last', 'tot', 'drop', 'cut', 'days_cut', 'trunc'].forEach(function (k) { if (S[k] !== undefined) T[k] = S[k]; });
    payBrCnt_(T, 'trunc');
    s = JSON.stringify(T);
  }
  return s;
}
function payBrCache_() { try { return CacheService.getScriptCache(); } catch (e) { return null; } }
function payBrPendKeys_() { const k = []; for (let i = 0; i < PAY_BR_SLOTS_; i++) k.push(PAY_BR_PEND_ + i); return k; }
function payBrJson_(raw) { try { const x = raw ? JSON.parse(raw) : null; return x && typeof x === 'object' ? x : null; } catch (e) { return null; } }
/** 丟棄計數 {n, diff} 加總 */
function payBrDropAdd_(a, b) { return { n: (Number((a || {}).n) || 0) + (Number((b || {}).n) || 0), diff: (Number((a || {}).diff) || 0) + (Number((b || {}).diff) || 0) }; }
/** 存比對紀錄（只寫 PAY_BATCH_READ_STAT 這一個屬性）：統計鎖只試 PAY_BR_LOCK_MS_（不讓請求結尾多等）。
 *  拿到鎖：主紀錄＋把快取暫存格與丟棄計數併進來（寫好主紀錄才清快取），守單值上限。
 *  拿不到：這時拿著鎖的請求正在改主紀錄，不碰屬性；摘要放進快取第一個空格（共 PAY_BR_SLOTS_ 格、每格 ≤ PAY_BR_SLOT_MAX_ 字，超過先砍差異明細並計數）；
 *  格子全滿就丟掉，只在快取 PAY_BR_PEND|drop 記丟了幾次、其中幾張不同（下次拿到鎖併進主紀錄 drop）。 */
function payBrSaveStat_(br) {
  let lock = null, got = false;
  // 先用使用者鎖（網頁應用程式以部署者身分執行＝所有請求同一人，不跟薪資寫鎖 getScriptLock 搶）；拿不到這種鎖（丟例外）才退用指令碼鎖
  try { lock = LockService.getUserLock(); } catch (e) { lock = null; }
  try { if (!lock) lock = LockService.getScriptLock(); got = !!lock.tryLock(PAY_BR_LOCK_MS_); } catch (e) { got = false; }
  try {
    const C = payBrCache_();
    if (got) {
      const P = PropertiesService.getScriptProperties();
      const S = payBrJson_(P.getProperty(PAY_BR_STAT_)) || {};
      payBrMerge_(S, br);
      const keys = payBrPendKeys_().concat([PAY_BR_PEND_DROP_]);
      let pend = {};
      try { pend = (C && C.getAll(keys)) || {}; } catch (e) { pend = {}; }
      const drained = [];
      keys.forEach(function (k) {
        const raw = pend[k];
        if (raw === null || raw === undefined) return;
        drained.push(k);
        const x = payBrJson_(raw);
        if (!x) return;
        if (k === PAY_BR_PEND_DROP_) S.drop = payBrDropAdd_(S.drop, x);
        else if (x.tot) payBrAdd_(S, x);
      });
      P.setProperty(PAY_BR_STAT_, payBrFit_(S));
      if (drained.length) { try { C.removeAll(drained); } catch (e) { /* 下次再併（次數會重複算，寧多不漏） */ } }
      return;
    }
    if (!C) return;   // 沒有快取服務（不該發生）：這次紀錄不存，不影響薪資動作
    const x = payBrMerge_({}, br);
    let s = JSON.stringify(x);
    while (s.length > PAY_BR_SLOT_MAX_ && x.diffs && x.diffs.length) { x.diffs.pop(); payBrCnt_(x, 'cut'); s = JSON.stringify(x); }
    if (s.length > PAY_BR_SLOT_MAX_) { x.ty = {}; x.day = {}; s = JSON.stringify(x); }   // 還是太長（類型組合很多）：只留總數
    const start = Math.floor(Math.random() * PAY_BR_SLOTS_);
    for (let k = 0; k < PAY_BR_SLOTS_ && s.length <= PAY_BR_SLOT_MAX_; k++) {
      const key = PAY_BR_PEND_ + ((start + k) % PAY_BR_SLOTS_);
      if (C.get(key)) continue;
      C.put(key, s, PAY_BR_PEND_TTL_);
      return;
    }
    const d = payBrDropAdd_(payBrJson_(C.get(PAY_BR_PEND_DROP_)), { n: 1, diff: Number(br.st.diff) || 0 });
    C.put(PAY_BR_PEND_DROP_, JSON.stringify(d), PAY_BR_PEND_TTL_);
  } catch (e) { /* 紀錄寫不了：不影響薪資動作 */ }
  finally { try { if (got) lock.releaseLock(); } catch (e) { /* 不影響 */ } }
}
function payBrBegin_(action, body) {
  if (PAY_BR_) return null;
  const mode = payBrMode_();
  if (!mode) return null;
  try {
    if (!body || typeof body !== 'object' || typeof checkAdmin !== 'function' || !checkAdmin(body)) return null;   // 沒過金鑰的請求不送 Sheets API
    const br = payBrNew_(mode, action, payStore(body.store));
    br.plan = payBrPlanGet_(br.store);
    PAY_BR_ = br;
    try { payBrPrefetch_(br, br.plan); } catch (e) { payBrCnt_(br.st.fail, 'ex'); br.pre = {}; }
    return br;
  } catch (e) { PAY_BR_ = null; return null; }
}
function payBrEnd_(br) {
  if (PAY_BR_ === br) PAY_BR_ = null;
  if (!br) return;
  try {
    const st = br.st;
    if (typeof payTmCnt_ === 'function') {
      payTmCnt_('br_mode', br.mode); payTmCnt_('br_used', st.used); payTmCnt_('br_cmp', st.cmp); payTmCnt_('br_diff_cells', st.cells);
      payTmCnt_('br_fb', payBrSum_(st.fb)); payTmCnt_('br_fail', payBrSum_(st.fail));
    }
  } catch (e) { /* 計時欄位不影響 */ }
  payBrPlanSave_(br);
  payBrSaveStat_(br);
}
/** 比對紀錄摘要（唯讀；沒有值、姓名、金額、試算表 ID）。主紀錄＋還沒併進來的快取暫存格＋舊版暫存屬性（若還在） */
function payBrReport_() {
  const P = PropertiesService.getScriptProperties();
  const raw = P.getProperty(PAY_BR_STAT_) || '';
  const S = payBrJson_(raw) || {}, statBytes = payBrLen_(raw);
  let lost = 0, drop = S.drop || {};
  const C = payBrCache_();
  let pend = {};
  try { pend = (C && C.getAll(payBrPendKeys_().concat([PAY_BR_PEND_DROP_]))) || {}; } catch (e) { pend = {}; }
  payBrPendKeys_().forEach(function (k) { const x = payBrJson_(pend[k]); if (x && x.tot) { lost++; payBrAdd_(S, x); } });
  drop = payBrDropAdd_(drop, payBrJson_(pend[PAY_BR_PEND_DROP_]));
  let legacy = 0;
  for (let i = 0; i < PAY_BR_SLOTS_; i++) {   // 舊版（2026-12-06）鎖拿不到時寫的屬性暫存格：本版不再寫，有就照算
    const x = payBrJson_(P.getProperty(PAY_BR_LOST_ + i));
    if (x) legacy++;
    if (x && x.tot) { lost++; payBrAdd_(S, x); }
  }
  const oldDrop = payBrJson_(P.getProperty(PAY_BR_DROP_));
  if (oldDrop) { legacy++; drop = payBrDropAdd_(drop, oldDrop); }
  const T = S.tot || {}, nReq = (T.req_cmp || 0) + (T.req_on || 0);
  const days = Object.keys(S.day || {}).sort().map(function (d) {
    const a = S.day[d];
    return { date: d, req: a[0], compared: a[1], diff_sheets: a[2], diff_cells: a[3], used: a[4], fallback: a[5], fail: a[6], same: a[7] };
  });
  const mode = payBrMode_();
  return { mode: mode === 2 ? 'on' : mode === 1 ? 'compare' : 'off', from: S.from || '', last: S.last || '',
           requests: nReq, req_compare: T.req_cmp || 0, req_on: T.req_on || 0,
           compared_sheets: T.cmp || 0, same_sheets: T.same || 0, diff_sheets: T.diff || 0, diff_cells: T.cells || 0,
           used_sheets: T.used || 0, prefetch_calls: T.calls || 0, prefetch_ok: T.calls_ok || 0,
           prefetch_ms_avg: nReq ? Math.round((T.pre_ms || 0) / nReq) : 0,
           fallback: S.fb || {}, fail: S.fail || {}, unsupported: S.uns || {}, type_pairs: S.ty || {},
           days: days, last_diffs: (S.diffs || []).slice(-PAY_BR_LAST_MAX_), lost_keys: lost,
           lost_dropped: Number(drop.n) || 0, lost_dropped_diff: Number(drop.diff) || 0, diff_detail_cut: Number(S.cut) || 0,
           days_cut: Number(S.days_cut) || 0, stat_truncated: Number(S.trunc) || 0, stat_bytes: statBytes, legacy_keys: legacy,
           verdict: !(T.cmp) ? 'no_data' : ((T.diff || 0) > 0 || (Number(drop.diff) || 0) > 0) ? 'has_diff' : 'zero_diff_so_far' };
}
/** 編輯器手動執行：印出比對紀錄摘要（唯讀） */
function payBatchReadReport() { const r = payBrReport_(); console.log('PAY_BATCH_READ ' + JSON.stringify(r)); return r; }
/** 編輯器手動執行：清掉比對紀錄，重新開始算（不改開關）：主紀錄、快取暫存格、舊版暫存屬性（PAY_BATCH_READ_LOST_*）一起清 */
function payBatchReadReset() {
  const P = PropertiesService.getScriptProperties();
  P.deleteProperty(PAY_BR_STAT_);
  Object.keys(P.getProperties()).forEach(function (k) { if (k.indexOf(PAY_BR_LOST_) === 0) P.deleteProperty(k); });
  const C = payBrCache_();
  try { if (C) C.removeAll(payBrPendKeys_().concat([PAY_BR_PEND_DROP_])); } catch (e) { /* 快取 6 小時後自己清 */ }
  return { ok: true };
}
/** 管理動作 payroll_batch_read_set {admin_key, mode}：只設 PAY_BATCH_READ 這一個屬性（'off'＝刪掉）；mode 只收 'off'／'compare'／'on' 原字，其他一律 bad_mode、不寫。
 *  帶門市範圍（scope 不是 '*'）一律擋：集團功能，限系統管理者。回 {ok, mode_before, mode_after}（照 payBrMode_ 讀回來的實際模式）。 */
function handlePayrollBatchReadSet_(body) {
  if (!body || typeof body !== 'object' || typeof checkAdmin !== 'function' || !checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  if (body.scope !== undefined && body.scope !== '*') return { ok: false, error: 'scope_forbidden', detail: '集團功能，限系統管理者' };
  const want = body.mode;
  if (typeof want !== 'string' || !Object.prototype.hasOwnProperty.call(PAY_BR_MODES_, want)) return { ok: false, error: 'bad_mode' };
  const name = function (m) { return m === 2 ? 'on' : m === 1 ? 'compare' : 'off'; };
  const before = name(payBrMode_());
  try {
    const P = PropertiesService.getScriptProperties();
    if (want === 'off') P.deleteProperty(PAY_BR_PROP_); else P.setProperty(PAY_BR_PROP_, want);
  } catch (e) { return { ok: false, error: 'set_failed', mode_before: before }; }
  const after = name(payBrMode_());
  try { console.log('PAY_BATCH_READ set ' + before + ' -> ' + after); } catch (e) { /* 只是執行紀錄 */ }
  return after === want ? { ok: true, mode_before: before, mode_after: after } : { ok: false, error: 'not_applied', mode_before: before, mode_after: after };
}
/** 管理動作 trip_cover_set {admin_key, mode}（2026-12-07）：只切 REQ_CARD_TRIP_COVER 這一個屬性（出差單整段蓋住卡差就免選原因；Requests.gs reqTripCoverOn_ 恰為 '1' 才算開）。
 *  為什麼在這裡：光復指令碼屬性滿 50 個，編輯器不能新增；薪資.js 只有光復有，放這裡只換光復一檔，九店共用的 Requests／程式碼不用動。跟 payroll_batch_read_set 同類（只切一個寫死的屬性）。
 *  mode 只收原字：'on'＝設成 '1'、'off'＝刪掉、'get'＝只讀不寫；其他一律 bad_mode、不寫。值不能自己指定、夾帶欄位無效（不是通用屬性設定器）。帶門市範圍（scope 不是 '*'）擋。
 *  回 on／off：{ok, on_before, on_after}；get：{ok, on}。屬性在但不是 '1'（等於關）多回 other:true，不回值。讀失敗 read_failed、寫入丟例外 set_failed、寫完讀回來不對 not_applied。
 *  放在「一次讀回多張」BEGIN／END 段內（strip-batch-read 會連這支一起拿掉，各舊基準逐字測試不受影響）；哪天拿掉一次讀回多張，這支要搬出來。 */
function handleTripCoverSet_(body) {
  if (!body || typeof body !== 'object' || typeof checkAdmin !== 'function' || !checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  if (body.scope !== undefined && body.scope !== '*') return { ok: false, error: 'scope_forbidden', detail: '集團功能，限系統管理者' };
  const want = body.mode;
  if (want !== 'on' && want !== 'off' && want !== 'get') return { ok: false, error: 'bad_mode' };
  const KEY = 'REQ_CARD_TRIP_COVER';
  const read = function () { const v = PropertiesService.getScriptProperties().getProperty(KEY); return { on: v === '1', other: v !== null && v !== undefined && v !== '1' }; };
  const tag = function (o, r) { if (r.other) o.other = true; return o; };
  let b;
  try { b = read(); } catch (e) { return { ok: false, error: 'read_failed' }; }
  if (want === 'get') return tag({ ok: true, on: b.on }, b);
  try {
    const P = PropertiesService.getScriptProperties();
    if (want === 'on') P.setProperty(KEY, '1'); else P.deleteProperty(KEY);
  } catch (e) { return { ok: false, error: 'set_failed', on_before: b.on }; }
  let a;
  try { a = read(); } catch (e) { return { ok: false, error: 'not_applied', on_before: b.on }; }
  try { console.log('REQ_CARD_TRIP_COVER set ' + b.on + ' -> ' + a.on); } catch (e) { /* 只是執行紀錄 */ }
  return a.on === (want === 'on') && !a.other ? { ok: true, on_before: b.on, on_after: a.on } : tag({ ok: false, error: 'not_applied', on_before: b.on, on_after: a.on }, a);
}
/** 包四支會讀大量表的動作；payroll_status 帶 batch_read:true 且金鑰正確（回 ok）時附上比對紀錄摘要；加上切開關的管理動作。關＝直接呼叫原 handler。 */
function payBrWrap_(handlers) {
  PAY_TM_ACTIONS_.forEach(function (action) {
    const inner = handlers[action];
    if (typeof inner !== 'function') return;
    handlers[action] = function (body) {
      const br = payBrBegin_(action, body);
      if (!br) return inner(body);
      try { return inner(body); }
      finally { payBrEnd_(br); }
    };
  });
  const innerS = handlers.payroll_status;
  if (typeof innerS === 'function') handlers.payroll_status = function (body) {
    const res = innerS(body);
    if (!body || typeof body !== 'object' || body.batch_read !== true || !res || typeof res !== 'object' || res.ok !== true) return res;
    try { const o = {}; Object.keys(res).forEach(function (k) { o[k] = res[k]; }); o.batch_read = payBrReport_(); return o; }
    catch (e) { return res; }
  };
  handlers.payroll_batch_read_set = handlePayrollBatchReadSet_;   // 切開關（2026-12-07；光復指令碼屬性滿 50 個，編輯器加不了）
  handlers.trip_cover_set = handleTripCoverSet_;   // 切出差單蓋住卡差開關 REQ_CARD_TRIP_COVER（2026-12-07；同上，光復屬性滿 50 個）
}
/* ═══════════════════ 一次讀回多張 END ═══════════════════ */
/** 啟用中的門市清單；門市表是空的就回一個預設店（單店期間） */
function payStoreList() {
  const rows = payRead('store').filter(function (s) { return String(s.active).toLowerCase() !== 'false'; });
  if (rows.length) {
    return rows.sort(function (a, b) { return (payNum(a.sort) || 99) - (payNum(b.sort) || 99); });
  }
  return [{ code: PAY_DEFAULT_STORE, name: '麻的小辛辣 新竹光復店', clock_ss_id: '', dzy_node: 'sxl-gf', emp_prefix: '', active: 'true', sort: 1 }];
}
/** 一次算出「每個員工待過哪些門市」→ {emp_id:[store,...]}。
 *  ⚠ 不要寫成「每個員工各掃一次表」，9 人就會變成 27 次全表讀取、請求直接超時。 */
function payEmpStoresMap() {
  const map = {};
  function mark(id, st) {
    const k = String(id);
    (map[k] = map[k] || {})[payStore(st)] = true;
  }
  payRead('master').forEach(function (m) { mark(m.emp_id, m.store); });
  payRead('run').forEach(function (r) { mark(r.emp_id, r.store); });
  payRead('input').forEach(function (r) { mark(r.emp_id, r.store); });
  const out = {};
  Object.keys(map).forEach(function (k) { out[k] = Object.keys(map[k]); });
  return out;
}
/** 單一員工的歷任門市（薄包裝，內部走上面那張表） */
function payEmpStores(empId) { return payEmpStoresMap()[String(empId)] || []; }

/* ═══════════════════ 工時歸集（重點：直接讀既有打卡資料）═══════════════════ */

/**
 * 從 approved / leave / events 歸集某月每人的薪資輸入。
 * 這就是「不用人工把工時搬進薪資系統」的那一段。
 */
/** cutoffDate（'YYYY-MM-DD'，選填）：只給 T15 估算端點用——只歸集「當天 <= cutoffDate」的
 *  核定／打卡／請假資料，其餘呼叫端（payInputsBase 等既有 11+ 個呼叫路徑其實只有這一個）不傳
 *  第五個參數，行為與加這個參數之前完全相同。加這個參數是為了「至昨天」的估算口徑要排除
 *  今天可能還沒核定完的部分日資料，不是為了改變既有的整月歸集邏輯。 */
function payCollect(ym, minH, store, holidayDates, cutoffDate) {
  // 門檻不是正數（0、負數、空白、非數字）＝沒設定，用預設（薪酬挑錯第 3 項）。這支會被測試單獨抽出來跑，所以就地判斷。
  const MEALMIN = (isFinite(Number(minH)) && Number(minH) > 0) ? Number(minH) : MEAL_MIN_HOURS;
  // 國定假日的具體日期（計時同仁雙薪用）；沒給就是空集合，行為與加這個功能之前相同
  // 2026-11-17 三項更正的生效判斷：這支會被測試單獨抽出來跑，所以就地判斷、不呼叫外面的函式
  const R4 = String(ym) >= (typeof PAY_RULES4_FROM !== 'undefined' ? PAY_RULES4_FROM : '2026-11');
  // 出差餐費（2026-12-02 拿掉）：PAY_TRIP_MEAL_OFF_FROM 起不給、不讀申請單地點、不列沒申請單提醒
  const TM = R4 && String(ym) < (typeof PAY_TRIP_MEAL_OFF_FROM !== 'undefined' ? PAY_TRIP_MEAL_OFF_FROM : '2026-11');
  const HOLSET = {};
  (holidayDates || []).forEach(function (d) { HOLSET[String(d).trim()] = true; });
  const LTYPES = payLeaveTypes(store);
  const LTMAP = {};
  LTYPES.forEach(function (t) { LTMAP[t.code] = t; });
  // 曠職生效日（2026-11-26；這支會被測試單獨抽出來跑，所以就地判斷有沒有那支）：null＝關，下面曠職的處理全部不作用
  const KZF = (typeof payKzFrom_ === 'function') ? payKzFrom_() : null;
  const roster   = payClockRead(store, 'roster');
  const approved = payClockRead(store, 'approved');
  const events   = payClockRead(store, 'events');
  const leaves   = payClockRead(store, 'leave');

  const approvedMap = buildLatestApprovedMap(approved);   // { date: { emp_id: {...} } }
  const pickLeaveEmp = payLeavePicker_(store, roster);
  const SDFT = {};   // 同日補休＋加班：本店正職工號索引（payCompSdFt_，第一次用到才建）

  const out = {};
  function slot(emp) {
    if (!out[emp]) out[emp] = {
      hours: 0, extra_ot: 0,
      personal_h: 0, sick_h: 0, menstrual_h: 0, annual_h: 0, disaster_h: 0, other_h: 0,
      deduct_days: 0, _days: {}, _ld: {}, work_days: 0, _wd: {}, _dh: {}, _dp: {}, _trip: {}, _mens: {}, holiday_h: 0,
      _lh: {},   // 2026-11 起逐日加班用：每天請假時數
      leaves: {},   // { 假別code: 時數 }＝新的正本；上面五個舊欄位同步維護供手動輸入與既有報表用
      // 全勤門檻式歸零用（2026-08-23）：忘刷次數／忘刷天數／遲到累計分鐘／早退累計分鐘／假別觸發歸零
      forget_punch: 0, forget_day: 0, _fd: {}, late_min: 0, early_min: 0, attend_void: false,
    };
    return out[emp];
  }
  function markDay(emp, d) { slot(emp)._days[d] = true; }

  // 1) 核定時數 ＋ 遲到／早退日
  Object.keys(approvedMap).forEach(function (d) {
    if (String(d).slice(0, 7) !== ym) return;
    if (cutoffDate && String(d) > cutoffDate) return;
    Object.keys(approvedMap[d]).forEach(function (emp) {
      const rec = approvedMap[d][emp];
      const dayH = Number(rec.approved_hours) || 0;
      slot(emp).hours += dayH;
      // 餐費補助出勤天數：當日實際核定工時滿 MEAL_MIN_HOURS 才算一天（未滿不補、請假/特休/出差核定 0 不算）
      // 餐費補助出勤天數。出差日（假別表 count_meal_day=false）要扣掉出差時數再判斷門檻，
      // 這裡先記下核定時數，等下面讀完 leave 分頁知道出差幾小時再決定（見函式尾端）。
      if (dayH >= MEALMIN) slot(emp)._wd[d] = true;
      slot(emp)._dh[d] = (slot(emp)._dh[d] || 0) + dayH;
      if (rec.periods) slot(emp)._dp[d] = String(rec.periods);
      // 國定假日當天的出勤時數（計時同仁雙薪的基礎；時數本身照樣算進總時數）
      if (HOLSET[String(d)]) slot(emp).holiday_h += dayH;
      const st = String(rec.status_text || '');
      if (payHasLateEarly(st).any) markDay(emp, d);
      // 累計遲到／早退分鐘數（全勤門檻用）。狀態字串是「遲到5分」「早退12分」，多項用「、」串。
      // ⚠ 一定要 split('、') 逐項比對，直接 indexOf 抓不到第二項的數字。
      st.split('、').forEach(function (part) {
        const m = String(part).match(/^(遲到|早退)(\d+(?:\.\d+)?)分/);
        if (!m) return;
        if (m[1] === '遲到') slot(emp).late_min += Number(m[2]);
        else slot(emp).early_min += Number(m[2]);
      });
    });
  });

  // 2) 忘刷卡日（沿用既有 pairShifts 的判定，不重寫規則）
  //    主管認定的重複打卡不算忘刷（2026-11-06 Eason；認定存在核定紀錄 dup_ignore，見 Code.gs dupIgnoreSet_）
  const paired = pairShifts(dropDupIgnored_(events, dupIgnoreSet_(approvedMap)));
  const todayStr = todayTaipeiStr();
  function markForget(empId, d, cards) {
    const sl = slot(empId);
    sl.forget_punch += (cards || 1);   // 每漏一張卡算一次
    sl._fd[d] = true;                  // 同一天只算一次（另一種計數單位）
    markDay(empId, d);
  }
  paired.unmatchedIns.forEach(function (e) {
    const d = tsDateStr(e.ts);
    if (d.slice(0, 7) !== ym || d === todayStr) return;   // 今天未配對＝上班中，不算忘刷
    if (cutoffDate && d > cutoffDate) return;
    markForget(String(e.emp_id), d);
  });
  paired.unmatchedOuts.forEach(function (e) {
    // 凌晨 06:00 以前的孤單下班卡算前一天（跨夜班，2026-11-10 Eason；同核定狀態與申請單）
    const d = payRules3On_(ym) ? loneOutDate_(e.ts) : tsDateStr(e.ts);   // 11 月起凌晨下班卡算前一天
    if (d.slice(0, 7) !== ym) return;
    if (cutoffDate && d > cutoffDate) return;
    markForget(String(e.emp_id), d);
  });
  // 2b) 「第N段下班／上班無打卡」也算忘刷（2026-09-21 建立，2026-09-29 改成逐段標示）。
  //     中間漏刷一組上下班卡時，頭尾那兩張卡被 pairShifts 配成一長段，unmatchedIns/Outs
  //     都是空的 → 上面兩圈一筆都抓不到。結果是「頭尾各刷一張、中間兩張都沒刷」的人
  //     忘刷次數 0、全勤照領，反而比老實刷四張只漏一張的人少被扣——規則對不老實的人寬鬆。
  //     改從核定狀態把它補回來（判定本身仍然只有 computeApprovalStatus 一套，不重寫規則）。
  //     現在一行就是一張卡，與上面「每漏一張卡算一次」同口徑；forget_day 照樣同一天只算 1 天。
  //     ⚠ 不跳過今天：這是核定時段之間的缺口，主管核定時人早就下班了，
  //       沒有 unmatchedIns 那種「今天＝還在上班中」的歧義。
  //     中間休息沒打卡（2026-11-02 Eason）：同仁用忘打卡申請補「休息開始下班＋回來上班」一組、主管核准了，
  //     核定狀態會寫「第一段下班無打卡、第二段上班無打卡」兩張——這一組只算 1 次。
  const breakReq = {};
  payClockRead(store, 'requests').forEach(function (r) {
    if (String(r.kind) !== 'miss' || String(r.miss_type) !== 'break' || String(r.status) !== 'approved') return;
    const k = String(r.emp_id) + '|' + String(normCellDate(r.date));
    breakReq[k] = (breakReq[k] || 0) + 1;
  });
  // 出差申請單的地點（①，2026-11 起；2026-12-02 出差餐費拿掉後不再讀）：工號|日期 → 地點；同一天多張，只要有一張是「其他地點」就算其他地點
  const tripReq = {};
  if (TM) payClockRead(store, 'requests').forEach(function (r) {
    if (String(r.kind) !== 'trip' || String(r.status) !== 'approved') return;
    const k = String(r.emp_id) + '|' + String(normCellDate(r.date));
    const pl = payTripPlaceOf_(r.reason);
    if (tripReq[k] === undefined || (pl && !payTripNoMealPlace_(pl))) tripReq[k] = pl;
  });
  Object.keys(approvedMap).forEach(function (d) {
    if (String(d).slice(0, 7) !== ym) return;
    if (cutoffDate && String(d) > cutoffDate) return;
    Object.keys(approvedMap[d]).forEach(function (emp) {
      let g = payMissingCards(approvedMap[d][emp].status_text);
      const nb = breakReq[String(emp) + '|' + d] || 0;
      if (g >= 2 && nb) g = Math.max(1, g - Math.min(nb, Math.floor(g / 2)));
      // 整段沒打卡（「該段無打卡」）也算忘刷，同一天只算 1 天；「打卡未入帳，主管補登」（有打但被擋）不算（2026-11 起，Eason 2026-11-10 確認）
      if (!g && payNoPunchSeg_(approvedMap[d][emp].status_text) && payRules3On_(ym)) g = 2;
      if (g) markForget(String(emp), d, g);
    });
  });

  // 3) 請假時數（分假別）＋ 請假日
  leaves.forEach(function (l) {
    // ⚠ leave 分頁表頭是中文（日期/姓名/假別/時數，見 Code.gs LEAVE_HEADERS），不是英文 key！
    //   原本讀 l.name/l.date/l.hours/l.type 全 undefined → 請假整批被跳過。沿用月表(buildMonthlySheet)同一套中文 key。
    // leave 日期被 Sheets 存成 Date 物件時，用 normCellDate 正規化（避免日期陷阱）。
    const d = normCellDate(l['日期']);
    const emp = pickLeaveEmp(l['姓名'], d);
    if (!emp) return;
    if (d.slice(0, 7) !== ym) return;
    if (cutoffDate && d > cutoffDate) return;
    const h = Number(l['時數']) || 0;
    const t = String(l['假別'] || '');
    const s = slot(emp);
    // 改版前這裡是寫死的關鍵字比對（含『事』→全扣…），新增假別必漏改；現在一律查假別表。
    let code = payLeaveCode(t, LTYPES);
    // 曠職（開關開著才有這種假別）：生效日之前的日子照改之前（對不到假別＝不扣款、算缺勤日），不回溯（第 11 題）
    const kzLeave = !!(KZF && code && payIsKzType(LTMAP[code]));
    if (kzLeave && d < KZF) code = null;
    const kzDay = kzLeave && !!code;
    const lt = code ? LTMAP[code] : null;
    if (code) s.leaves[code] = payR2((s.leaves[code] || 0) + h);
    if (code && h > 0 && typeof payCompSdOn_ === 'function' && payCompSdOn_(ym) && (code === PAY_COMP_CODE || payIsCompType(LTMAP[code])) && payCompSdFt_(SDFT, store, emp)) { const dc = s.day_comp = s.day_comp || {}; dc[d] = payR2((dc[d] || 0) + h); }   // 逐日補休（同日補休＋加班用；跟 payCalcOne 的 comp_h 同一個判斷、同一批列；計時不帶）
    if (kzDay) (s.kz_days = s.kz_days || []).push({ date: d, h: payR2(h) });   // 扣款（payKzDeduct_）與薪資頁「已認定」用
    // 舊的五個欄位繼續維護：工時分頁的手動輸入欄與既有報表都還在讀它們
    if (code === 'personal')       s.personal_h += h;
    else if (code === 'menstrual') { s.menstrual_h += h; s._mens[d] = payR2((s._mens[d] || 0) + h); }
    else if (code === 'disaster')  s.disaster_h += h;
    else if (code === 'sick')      s.sick_h += h;
    else if (code === 'annual')    s.annual_h += h;
    else                           s.other_h += h;
    // 這種假對全勤的影響：attend_effect 留空＝沿用 count_absent（改版前行為）
    let ae = lt ? (lt.attend_effect || (lt.count_absent ? 'deduct' : 'none')) : 'deduct';
    if (code === 'personal' && payRules3On_(ym) && !payIsSslStore_(store)) ae = 'void';   // 非小辛辣：當月有事假績效整筆取消（3-3，Eason 2026-11-08 確認）
    if (ae === 'void' && kzDay) s.kz_void = true;     // 曠職整筆歸零另外記，名稱寫「（當月有曠職）」（句 20）
    else if (ae === 'void') s.attend_void = true;     // 例：央廚／總部「有事假就沒全勤」
    s._lh[d] = payR2((s._lh[d] || 0) + h);
    // 病假一年 30 天內不扣全勤（出勤認定清單 C6，2026-11 起）：先記下病假日，超過的天數由計算端（知道今年已用幾天）加回缺勤
    if (ae === 'deduct' || ae === 'void') { markDay(emp, d); s._ld[d] = true; }
    // 出差之類「不算餐費出勤日」的，把當天從餐費天數扣掉
    // 時數留白＝整天出差（出差是整天的旗標，舊資料多半不填時數）→ 記成 Infinity，當天一定不算
    if (lt && lt.count_meal_day === false && !kzDay) s._trip[d] = (s._trip[d] || 0) + (h > 0 ? h : Infinity);   // 認定的曠職不走這條（外部審查第二輪 B：曠職列被設成不算餐費日也不影響）
  });

  // attend_deduct_basis='leave'：缺勤天數只算請假日（央廚／總部）；忘刷／遲到只走門檻歸零
  let leaveOnly = false;
  try { leaveOnly = payPerfLeaveOnly_(store, ym, payConfig(store)); } catch (e) {}
  /* 出差日的餐費（2026-10-10 Eason：當天有打卡時數＋出差時數時，以打卡時數計算）：
     打卡時數＝當天核定 − 出差時數，滿門檻才算一天。整天出差（核定就是出差時段）＝0，不算；
     出差 1.5H、其餘上班 8.5H＝算。出差時數留白＝整天出差，不算。改版前只要當天有出差就整天不算。 */
  Object.keys(out).forEach(function (emp) {
    const o = out[emp];
    Object.keys(o._trip).forEach(function (d) {
      if ((o._dh[d] || 0) - o._trip[d] < MEALMIN) delete o._wd[d];
      if (!TM) return;
      // ①出差餐費：其他地點＝那天固定 100（不再另算餐費補助）；六個地點＝不給；沒有申請單＝不給、列提醒
      const pl = tripReq[String(emp) + '|' + d];
      if (pl === undefined || pl === '') (o._tripNo = o._tripNo || []).push(d);
      else if (!payTripNoMealPlace_(pl)) { o.trip_meal_days = (o.trip_meal_days || 0) + 1; delete o._wd[d]; }
    });
  });
  Object.keys(out).forEach(function (emp) {
    const o = out[emp];
    if (payOtDailyOn(ym)) {   // 2026-11 之前的月份不多任何欄位（回應與改版前逐欄相同）
      o.day_h = o._dh; o.day_leave = o._lh; o.day_periods = o._dp;
    }
    // 生理假看次數：每個請假日一次，依日期先後（3-7）。原本跟著逐日加班（payOtDailyOn）才給，逐日加班關掉時一列 12H 就退回「時數÷8」算成 1.5 次；
    // 2026-11-18 改成生理假一天算一次（PAY_MENSTRUAL_DAY_FROM）起也一定給。兩個起算月都是 2026-11，正式環境結果不變。
    if (payOtDailyOn(ym) || (typeof payMensDayOn_ === 'function' && payMensDayOn_(ym))) {   // typeof：單元測試只抽 payCollect 這一段
      const md = Object.keys(o._mens).sort();
      if (md.length) o.menstrual_times = md.map(function (x) { return o._mens[x]; });
    }
    if (R4) {   // ②支援門市併績效要跟本店比對日期
      o.abs_dates = Object.keys(o._days).sort(); o.forget_dates = Object.keys(o._fd).sort();
    }
    if (TM) {   // ①出差餐費（2026-12-02 拿掉：TM 一律 false，不再帶這兩欄）
      o.trip_meal_days = payNum(o.trip_meal_days);
      o.trip_noform = (o._tripNo || []).sort();
    }
    delete o._tripNo;
    if (o.kz_days) {   // 同一天兩列（手填）合併、依日期
      const kd = {};
      o.kz_days.forEach(function (x) { kd[x.date] = payR2((kd[x.date] || 0) + payNum(x.h)); });
      o.kz_days = Object.keys(kd).sort().map(function (d) { return { date: d, h: kd[d] }; });
    }
    delete o._lh; delete o._mens;
    out[emp].deduct_days = Object.keys(leaveOnly ? out[emp]._ld : out[emp]._days).length;
    out[emp].work_days = Object.keys(out[emp]._wd).length;
    out[emp].forget_day = Object.keys(out[emp]._fd).length;
    delete out[emp]._days; delete out[emp]._ld; delete out[emp]._wd; delete out[emp]._fd;
    delete out[emp]._dh; delete out[emp]._dp; delete out[emp]._trip;
  });
  return out;
}


/** 核定狀態有「該段無打卡」（整段沒打卡、靠主管補登）→ true。逐項整項比對，「主管說該段無打卡」這種不算 */
function payNoPunchSeg_(statusText) {
  return String(statusText || '').split('、').some(function (p) { return p.trim() === '該段無打卡'; });
}

/** 請假分頁只有姓名：同店同名多筆時，用在職與到離職日判斷是誰（Eason 2026-11-09）。沒有同名的情況和原本完全一樣，也不多讀主檔。
 *  rows＝名冊或主檔列；回傳 pick(姓名, 日期) → 工號。判斷不出來時：只有一位在職就給他，否則維持原本的最後一筆，畫面會標紅。 */
function payLeavePicker_(st, rows, masterRows) {
  const byName = {};
  (rows || []).forEach(function (r) { const n = String(r.name || '').trim(); if (n) (byName[n] = byName[n] || []).push(r); });
  let ctx = null;
  function masters() {
    if (ctx) return ctx;
    const stN = payStore(st), by = {};
    const all = masterRows || payRead('master').filter(function (m) { return payStore(m.store) === stN; });
    const prefix = all.length ? String((payStoreRow(stN) || {}).emp_prefix || '').trim() : '';
    all.forEach(function (m) {
      const id = String(m.emp_id).trim();
      by[id] = m;
      if (prefix && id.indexOf(prefix) === 0) by[id.slice(prefix.length)] = m;
    });
    ctx = by;
    return by;
  }
  const isActive = function (r) { return String(r.active).toLowerCase() === 'true'; };
  function covers(r, date) {
    const m = masters()[String(r.emp_id).trim()], removed = payDateStr(r.removed_at);
    if (removed && date > removed) return false;
    if (m) {
      const hire = payDateStr(m.hire_date), left = payDateStr(m.leave_date);
      if (hire && date < hire) return false;
      if (left && date > left) return false;
      return true;
    }
    return removed ? true : isActive(r);
  }
  return function (name, date) {
    const list = byName[String(name || '').trim()] || [];
    if (!list.length) return '';
    if (list.length === 1) return String(list[0].emp_id);
    const cover = list.filter(function (r) { return covers(r, date); });
    if (cover.length === 1) return String(cover[0].emp_id);
    const pool = cover.length ? cover : list, act = pool.filter(isActive);
    return String((act.length === 1 ? act[0] : pool[pool.length - 1]).emp_id);
  };
}
/** 本月有請假紀錄、而且打卡名冊同名的人：薪資頁標紅請人確認。沒有回空陣列。 */
function payLeaveSameName_(st, ym) {
  st = payStore(st);
  if (!payHasClock(st)) return [];
  let roster = [], leaves = [];
  try { roster = payClockRead(st, 'roster') || []; leaves = payClockRead(st, 'leave') || []; } catch (e) { return []; }
  const ids = {};
  roster.forEach(function (r) { const n = String(r.name || '').trim(); if (n) (ids[n] = ids[n] || []).push(String(r.emp_id)); });
  const pick = payLeavePicker_(st, roster), by = {};
  leaves.forEach(function (l) {
    const n = String(l['姓名'] || '').trim(), d = normCellDate(l['日期']);
    if (!ids[n] || ids[n].length < 2 || String(d).slice(0, 7) !== ym) return;
    const x = by[n] = by[n] || { name: n, emp_ids: ids[n], rows: 0, to: [] };
    x.rows++;
    const to = pick(n, d);
    if (x.to.indexOf(to) < 0) x.to.push(to);
  });
  return Object.keys(by).map(function (k) { return by[k]; });
}
/** 同店主檔同名的姓名。累計請假額度靠姓名比對，同名時要用到離職日分開。 */
function payLeaveDupNames_(st) {
  const stN = payStore(st), n = {}, out = {};
  payRead('master').forEach(function (m) {
    if (payStore(m.store) !== stN) return;
    const k = String(m.name || '').trim();
    if (!k) return;
    n[k] = (n[k] || 0) + 1;
    if (n[k] > 1) out[k] = true;
  });
  return out;
}
function payLeaveDateMine_(e, date, dup) {
  if (!dup[String(e.name || '').trim()]) return true;
  const hire = payDateStr(e.hire_date), left = payDateStr(e.leave_date);
  return !(hire && date < hire) && !(left && date > left);
}
/** 計時同仁在國定假日去別店支援的時數與費率（規則：計時當天加倍）。對應不到支援列的不算。 */
function paySupportHolDouble_(support, entry, holDates, storeBy, until) {
  const hol = {}, out = [];
  (holDates || []).forEach(function (d) { hol[String(d).trim()] = true; });
  ((entry && entry.stores) || []).forEach(function (a) {
    const h = payR2((a.days || []).reduce(function (t, x) { return hol[x.date] && (!until || x.date <= until) ? t + payNum(x.hours) : t; }, 0));
    if (!(h > 0)) return;
    const rows = (support || []).filter(function (x) { return paySupportCode_(x, storeBy) === a.code; });
    if (!rows.length) return;
    const paid = rows.reduce(function (t, x) { return t + payNum(x.hours); }, 0);
    out.push({ code: a.code, name: a.name, hours: payR2(Math.min(h, paid)), rate: payNum(rows[0].rate) });
  });
  return out;
}
/** 計時同仁選舉日去別店支援的加倍時數（Codex B2）：同一家支援店的採計時數（支援列 hours）由國定假日加倍先用
 *  （跟 paySupportHolDouble_ 單獨存在時完全一樣），剩下的才給選舉日，兩種加倍合計不超過採計時數。 */
function paySupportElecDouble_(support, entry, holDates, elecDates, storeBy, until) {
  const hol = {}, el = {}, out = [];
  (holDates || []).forEach(function (d) { hol[String(d).trim()] = true; });
  (elecDates || []).forEach(function (d) { el[String(d).trim()] = true; });
  ((entry && entry.stores) || []).forEach(function (a) {
    const sum = function (m) { return payR2((a.days || []).reduce(function (t, x) { return m[x.date] && (!until || x.date <= until) ? t + payNum(x.hours) : t; }, 0)); };
    const he = sum(el);
    if (!(he > 0)) return;
    const rows = (support || []).filter(function (x) { return paySupportCode_(x, storeBy) === a.code; });
    if (!rows.length) return;
    const paid = rows.reduce(function (t, x) { return t + payNum(x.hours); }, 0);
    const left = Math.max(0, paid - Math.min(sum(hol), paid));
    const h = payR2(Math.min(he, left));
    out.push({ code: a.code, name: a.name, hours: h, rate: payNum(rows[0].rate), want: he });   // hours 0 也回：want＞hours＝被採計時數截掉（提醒用，Codex 複審 K4b）
  });
  return out;
}
/* ── 月中草稿算到昨天（Eason 2026-11-17 定案：薪酬頁本月草稿直接顯示「做到昨天賺了多少」，整個月過完才變回整月算法）──
 * 只有「今天所在的月份」走這條；過去的月份、未來的月份一律整月算法（鎖定用的數字不變）。
 * 算法跟損益月中估算（handlePnlLaborEstimate_）同一套：打卡歸集只到 as_of、主檔複本的離職日設成 as_of 借用在職比例折算。
 * dry_run＋full_month＝強制整月（月加班同步、加班試算用，行為跟改版前相同）；寫入一律照日期決定，不能指定。 */
var PAY_ASOF_FROM = '2026-11';
function payAsOfMode_(ym, body) {
  if (String(ym) < PAY_ASOF_FROM) return { on: false };
  if (body && body.dry_run && body.full_month) return { on: false };
  const today = todayTaipeiStr();
  if (String(ym) !== today.slice(0, 7)) return { on: false };
  const asOf = pnlAsOfDate_(ym, today);
  if (!asOf) return { on: true, day1: true };   // 1 號還沒有「昨天」
  return { on: true, as_of: asOf, days_elapsed: parseInt(asOf.slice(8, 10), 10), days_in_month: payDaysIn(ym) };
}
/** 這個月的顯示資料要不要截到 as_of：本月、不是 1 號、而且沒有鎖定 → 回 as_of；其他回 ''。 */
function payAsOfCut_(ym, run) {
  if (run && run.status === 'final') return '';
  const am = payAsOfMode_(ym, null);
  return (am.on && !am.day1) ? am.as_of : '';
}
/** 主檔複本：離職日設成 as_of（本來就更早離職的照原本）。不寫回任何地方。 */
function payAsOfEmp_(e, asOf) {
  const orig = payDateStr(e.leave_date), out = {};
  Object.keys(e).forEach(function (k) { out[k] = e[k]; });
  out.leave_date = (orig && orig <= asOf) ? orig : asOf;
  return out;
}

/* 請款比對（r3 起；r9 Codex 第六次定案：只比結果、不比費率）：鎖月「草稿 vs 重算」時，連「向誰請、請多少」一起比。
   只看草稿列存的請款逐筆 ot_info.xsup（它已經是加成歸屬、指定金額、請款時薪都算完的結果），照被支援門市（正規化代碼；沒有代碼用店名）合計：
   時數、指定金額合計與有沒有指定、加成時數、加成金額、最終請款金額。費率、xr／xclaim／cross_ot 都不另外比——
   它們有影響請款時一定會反映在上面這幾個數字；沒影響（例如全是指定金額）就不該擋。
   容差見下（r10：整數分、逐人 2 分、被支援門市累計 50 分）。
   只在跨店請款生效月份（PAY_XCLAIM_FROM）以後比；更早的月份、沒有請款的人都是空的，鎖月行為跟正式版相同。
   上線前的舊草稿沒有 xsup＝空的：重算有請款就會不同（要求重算一次，既有設計）。 */
/* r10（Codex 第七次）：金額一律換成整數「分」、時數換成整數「百分之一小時」再比（不用浮點數相減）。
   逐人逐店容差 2 分（指定金額合計、加成金額、最終請款金額）：同店多筆按時數計價、加成換掛另一筆時，逐筆取兩位再加總最多差 1 分（兩筆）；
   時數、加成時數、有沒有指定要完全相同。另外 payLockStale_ 把通過逐人容差的差額照被支援門市累加，任何一家店超過 50 分就擋。 */
var PAY_XCLAIM_TOL_CENT = 2, PAY_XCLAIM_STORE_TOL_CENT = 50;
function payXclaimAgg_(oi) {
  let o = oi; if (typeof oi === 'string') { try { o = JSON.parse(oi || '{}'); } catch (e) { o = {}; } }
  o = o || {};
  const c100 = function (v) { return Math.round(payNum(v) * 100); }, out = {};
  (o.xsup || []).forEach(function (x) {
    const c = payXsupCode_(x.code), k = c ? 'C:' + c : 'N:' + String(x.store == null ? '' : x.store).trim();
    const b = out[k] = out[k] || { h: 0, fx: 0, hasFx: false, oh: 0, oa: 0, amt: 0 };
    const fx = x.fixedAmt != null ? c100(x.fixedAmt) : (x.fixed ? c100(x.amount) : 0);   // 合併列（一人超過 2 萬字）存 fixedAmt，混合的也照它
    b.h += c100(x.hours); b.fx += fx; b.hasFx = b.hasFx || !!x.fixed || fx > 0; b.oh += c100(x.otH); b.oa += c100(x.otAdd); b.amt += c100(x.amount);
  });
  return out;   // 金額＝分、時數＝百分之一小時，都是整數
}
/** 逐人逐店比：回 { same（每家店都在容差內）, d:{店: {fx, oa, amt}}（重算 − 草稿，分，帶正負號，只列在容差內的店） }。生效月份以前一律相同。 */
function payXclaimDiff_(ym, a, b) {
  const out = { same: true, d: {} };
  if (!payXclaimOn_(ym)) return out;
  const A = payXclaimAgg_(a), B = payXclaimAgg_(b), keys = {};
  Object.keys(A).concat(Object.keys(B)).forEach(function (k) { keys[k] = 1; });
  const Z = { h: 0, fx: 0, hasFx: false, oh: 0, oa: 0, amt: 0 }, T = PAY_XCLAIM_TOL_CENT;
  Object.keys(keys).forEach(function (k) {
    const x = A[k] || Z, y = B[k] || Z;
    const ok = x.h === y.h && x.oh === y.oh && x.hasFx === y.hasFx && Math.abs(y.fx - x.fx) <= T && Math.abs(y.oa - x.oa) <= T && Math.abs(y.amt - x.amt) <= T;
    if (!ok) { out.same = false; return; }
    if (y.fx !== x.fx || y.oa !== x.oa || y.amt !== x.amt) out.d[k] = { fx: y.fx - x.fx, oa: y.oa - x.oa, amt: y.amt - x.amt };
  });
  return out;
}
/** 單一同仁：請款結果在逐人容差內（不含門市累計，那道在 payLockStale_）。 */
function payXclaimSame_(ym, a, b) { return payXclaimDiff_(ym, a, b).same; }
/** 請款摘要字串（給測試與人看；鎖月比對用 payXclaimSame_）：照門市排好的合計，沒有請款＝''。 */
function payXclaimSig_(ym, oi) {
  if (!payXclaimOn_(ym)) return '';
  const A = payXclaimAgg_(oi), ks = Object.keys(A).sort();
  return ks.length ? JSON.stringify(ks.map(function (k) { const b = A[k]; return [k, b.h, b.fx, b.hasFx, b.oh, b.oa, b.amt]; })) : '';
}
/** 跨店請款固定費率（2026-11 起；第一輪外部審查擋項 1）：草稿列存的請款逐筆（ot_info.xsup）是不是新規則算的。
 *  新規則算的每一筆：費率＝這位同仁的固定費率（原單位總部 300、其餘 250，同 handlePayrollCalc 照本店主檔找）、沒有指定金額、沒有加成、沒有缺口段。
 *  部署前（舊算法）留下的草稿只要有一筆不是 → 回 true＝過期：payLockStale_ 對重算名單裡的人擋下要求重算（既有 stale_run 句子），
 *  不在重算名單的人改走舊草稿補算退路（sup_legacy，用鎖月當下的支援列照新規則補算）。不靠金額容差判斷。
 *  2026-10 以前（費率回 null）、草稿沒有請款逐筆一律回 false＝行為不變。 */
function paySupFlatStale_(ym, oi, empId, st) {
  if (pnlSupClaimRate_(ym, {}, {}, null) == null) return false;
  let o = oi; if (typeof oi === 'string') { try { o = JSON.parse(oi || '{}'); } catch (e) { o = {}; } }
  const xs = (o && o.xsup) || [];
  if (!Array.isArray(xs) || !xs.length) return false;
  let m = {};
  payRead('master').forEach(function (x) { if (payStore(x.store) === st && String(x.emp_id) === String(empId)) m = x; });
  const cr = pnlSupClaimRate_(ym, {}, m, null);
  return xs.some(function (x) {
    return !x || payNum(x.rate) !== cr || !!x.fixed || payNum(x.fixedAmt) !== 0 || payNum(x.otAdd) !== 0 || payNum(x.otH) !== 0 || payNum(x.gapH) !== 0;
  });
}
/** 鎖定前用最新資料試算一次，和草稿比（2026-10 起，見 PAY_LOCK_RECHECK_FROM）。回 { list } 差異名單；算不出來回 { error }。
 *  草稿裡有、現在算不到的人不算差異（主檔已改離職的人，重算會讓整列消失）。 */
/* 職能津貼／職務加給明細的簽名（Codex 第一輪擋項 5）：兩項各自「有沒有這行、金額多少」。草稿明細（item 分頁）與重算結果（earn）用同一個函式算，
 * 合計相同但拆法不同（職能 2,000 → 職能 1,000＋職務 1,000）也算過期。 */
function payAllowSig_(lines) {
  return JSON.stringify(['skill_allow', 'job_allow'].map(function (k) {
    const xs = (lines || []).filter(function (x) { return x && String(x.item_key) === k; });
    return xs.length ? Math.round(xs.reduce(function (t, x) { return t + payNum(x.amount); }, 0) * 100) / 100 : null;
  }));
}
/** 鎖月前：這個人的草稿明細跟重算的職能／職務明細不同＝過期。
 *  只在跟職務加給有關時才比（Codex 第二輪擋項 6）：主檔從來沒有職務加給欄＝完全不比、不多讀（跟改版前相同）；
 *  有欄時，只比「草稿有職務加給明細、重算有職務加給明細、或主檔這個人職務加給不是 0」的人。草稿這個人沒有任何明細列（舊資料）＝不比。
 *  草稿只看自動產生的明細（source＝auto；重算的 earn 也只有自動列）。 */
function payJobColExists_() {
  return payRead('master').some(function (m) { return m && Object.prototype.hasOwnProperty.call(m, 'job_allow'); });
}
function payAllowStale_(cache, ym, st, r) {
  if (cache.on === undefined) cache.on = payJobColExists_();
  if (!cache.on) return false;
  if (!cache.by) {
    cache.by = {}; cache.m = {};
    payRead('item').forEach(function (i) {
      if (String(i.ym) !== ym || payStore(i.store) !== st || String(i.source || 'auto') !== 'auto') return;
      const k = String(i.emp_id);
      (cache.by[k] = cache.by[k] || []).push(i);
    });
    payRead('master').forEach(function (m) { if (payStore(m.store) === st) cache.m[String(m.emp_id).trim()] = m; });
  }
  const mine = cache.by[String(r.emp_id)];
  if (!mine || !mine.length) return false;
  const draft = mine.filter(function (i) { return String(i.item_type) === 'earning'; });
  const hasJ = function (L) { return (L || []).some(function (x) { return x && String(x.item_key) === 'job_allow'; }); };
  const mm = cache.m[String(r.emp_id).trim()];
  if (!hasJ(draft) && !hasJ(r.earn) && !(mm && !payJobBlank_(mm.job_allow))) return false;
  return payAllowSig_(draft) !== payAllowSig_(r.earn);
}
/** 2026-10 以前的月份（鎖月前不重算比對，PAY_LOCK_RECHECK_FROM）也要擋職務加給明細過期（Codex 第二輪擋項 7）：
 *  主檔有職務加給欄才做——重算一次（不寫入）、只比職能／職務明細；沒有欄＝什麼都不做（跟改版前相同）。 */
function payAllowOnlyStale_(body, ym, st) {
  if (!payJobColExists_()) return { list: [] };
  const runs = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === st; });
  if (!runs.length) return { list: [] };
  let calc;
  try { calc = handlePayrollCalc(Object.assign({}, body, { ym: ym, store: st, dry_run: true, inputs: body.inputs || {} })); }
  catch (err) { return { error: String((err && err.message) || err) }; }
  if (!calc || !calc.ok) return { error: String((calc && (calc.message || calc.error)) || 'calc_failed') };
  const byId = {}, cache = {}, list = [];
  runs.forEach(function (r) { byId[String(r.emp_id)] = r; });
  (calc.results || []).forEach(function (r) {
    const old = byId[String(r.emp_id)];
    if (old && payAllowStale_(cache, ym, st, r)) list.push({ name: r.name, old_net: payNum(old.net), new_net: payNum(r.net), money: false, allow: true });
  });
  return { list: list };
}
function payLockStale_(body, ym, st) {
  const runs = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === st; });
  if (!runs.length) return { list: [] };
  payTmMark_('fin.recheck_prep');   // 分段計時（PAY_TIMING）：讀草稿；下面整次試算記在 calc.*
  let calc;
  try { calc = handlePayrollCalc(Object.assign({}, body, { ym: ym, store: st, dry_run: true, inputs: body.inputs || {} })); }
  catch (err) { return { error: String((err && err.message) || err) }; }
  if (calc && (calc.error === 'att_qtr' || calc.error === 'carry_conflict' || calc.error === 'custom_bad' || calc.error === 'page_old' || calc.error === 'master_dup_emp')) return { qtr: calc };   // 鎖定帶來的未存出勤值不合時數規則：不鎖（外部審查第二輪擋項 2）
  if (!calc || !calc.ok) return { error: String((calc && (calc.message || calc.error)) || 'calc_failed') };
  const byId = {}, list = [];
  runs.forEach(function (r) { byId[String(r.emp_id)] = r; });
  const kzOn = payKzMonth_(ym, payKzFrom_()) && payKzLockBlockOn_();
  const gate = function (raw) {
    let o = raw; if (typeof raw === 'string') { try { o = JSON.parse(raw || '{}'); } catch (e) { o = {}; } }
    o = o || {};
    const dg = payDupXacctOn_(ym) ? payDupXacctGate_(o) : null;   // 跨帳號重複（2026-11-23）：開關關著一律不看（草稿留著開著時的舊旗標也不看，Codex P1）；草稿與重算都沒有＝不加，比對字串跟改版前相同
    const base = dg ? [payNum(o.comp_over_h), o.ot_form_missing || [], dg] : [payNum(o.comp_over_h), o.ot_form_missing || []];
    if (kzOn) base.push(o.kz_suspect || []);   // 曠職（2026-11-26）：疑似清單跟草稿不同＝要重算（只有鎖月擋開關開著才加，比對字串跟改版前相同）
    if (o.carry || o.custom_err || o.custom_ded_err) base.push(['carry', payCarryKey_(o.carry), (o.carry && o.carry.off) || [], o.custom_err || '', o.custom_ded_err || '']);   // 沿用的名稱改了、金額沒變也要重算（2026-12 起、有才加）
    if (o.comp_xerr) base.push('comp_xerr');   // 支援店帳號補休沒讀全（PAY_COMP_XOT_FROM 起才會有）：草稿與重算一邊有一邊沒有＝要重算（兩邊都沒有＝不加，比對字串跟改版前相同）
    return JSON.stringify(base);
  };
  const draftItems = {};   // 職務加給（Codex 第一輪擋項 5）：草稿明細（item 分頁），第一次要用才讀
  let claim = false;   // r3：只有請款不同（不列進名單，finalize 用既有「試算後資料有改過」那句擋）
  const cum = {};   // r10：逐人容差內的差額照被支援門市累加（分）——指定金額、加成金額、最終金額三項都看（指定金額或加成各自正負抵銷時，最終金額看不出來）
  (calc.results || []).forEach(function (r) {
    const old = byId[String(r.emp_id)];
    if (!old) { list.push({ name: r.name, is_new: true, new_net: r.net }); return; }
    const money = ['gross', 'deduction', 'net'].some(function (k) { return Math.abs(payNum(old[k]) - payNum(r[k])) >= 0.5; });
    if (money || gate(old.carry_names ? payRunOtInfo_(old) : old.ot_info) !== gate(r.ot_info)) list.push({ name: r.name, old_net: payNum(old.net), new_net: payNum(r.net), money: money });
    else if (payAllowStale_(draftItems, ym, st, r)) list.push({ name: r.name, old_net: payNum(old.net), new_net: payNum(r.net), money: false, allow: true });
    else {   // r9：只比請款結果；r10：逐人 2 分容差＋被支援門市累計
      const xd = payXclaimDiff_(ym, old.ot_info, r.ot_info);
      if (!xd.same || paySupFlatStale_(ym, old.ot_info, r.emp_id, st)) claim = true;   // 固定費率（第一輪外部審查擋項 1）：草稿的請款不是新規則算的＝過期
      else Object.keys(xd.d).forEach(function (k) {
        const c = cum[k] = cum[k] || { fx: 0, oa: 0, amt: 0 };
        c.fx += xd.d[k].fx; c.oa += xd.d[k].oa; c.amt += xd.d[k].amt;
      });
    }
  });
  if (!claim && Object.keys(cum).some(function (k) { const c = cum[k]; return Math.abs(c.amt) > PAY_XCLAIM_STORE_TOL_CENT || Math.abs(c.fx) > PAY_XCLAIM_STORE_TOL_CENT || Math.abs(c.oa) > PAY_XCLAIM_STORE_TOL_CENT; })) claim = true;
  /* r7（Codex 第四次）：請款跟薪資草稿綁在同一份資料——算草稿時每人這次實際採計的請款逐筆存在草稿列 ot_info.xsup（handlePayrollCalc）。
     鎖月的請款快照＝「實際被定案的草稿列」各自存的 xsup 合起來（照草稿順序），不再另外組。
     仍在重算名單的人：上面比對（payXclaimSame_，照門市合計的請款結果）草稿存的跟這次重算不同就擋（既有句子）；
     草稿有、重算沒有的人（主檔改停用／離職，正式版照草稿定案）：不比、直接用草稿存的那份。
     退路：上線前的舊草稿沒有 xsup、而且這個人不在重算名單 → 用他的草稿結果＋已存檔／這次帶來的支援列＋自動帶入補算（sup_legacy，finalize 記稽核）。
     在重算名單、舊草稿沒有 xsup 的人：重算有 xsup 時摘要不同已擋；重算也沒有＝沒有支援，不用補。 */
  let supRows = null, supErr = '', supLegacy = [], supUnknown = [];
  if (payXclaimOn_(ym)) {
    try {
      const inCalc = {};
      (calc.results || []).forEach(function (r) { inCalc[String(r.emp_id)] = true; });
      const perEmp = {}, legacy = {};
      runs.forEach(function (rw) {
        const id = String(rw.emp_id);
        let oi = rw.ot_info; if (typeof oi === 'string') { try { oi = JSON.parse(oi || '{}'); } catch (e) { oi = {}; } }
        oi = oi || {};
        if (Array.isArray(oi.xsup) && (inCalc[id] || !paySupFlatStale_(ym, oi, id, st))) perEmp[id] = oi.xsup;   // 固定費率：不在重算名單、草稿請款不是新規則算的 → 走下面補算退路
        else if (!inCalc[id]) legacy[id] = true;
      });
      const legacyIds = Object.keys(legacy);
      if (legacyIds.length) {
        const built = payBuildRunResults(ym, st) || { results: [] };
        const cut = payAsOfCut_(ym, { status: String(runs[0].status || '') });
        const saved = cut ? payInputsBase(ym, st, cut) : payInputsBase(ym, st);
        const sent = body.inputs || {};
        // 自動帶入照 handlePayrollCalc 同一套合進來；自動帶入核心只帶名冊內的人 → 這幾位在算的時候暫時當在職（只在這裡、不寫任何東西）
        let XS = null;
        if (payXsupOn_(ym)) {
          const dX = payXsupData_(false);
          if (cut) dX.until = String(cut);
          dX.master = (dX.master || []).map(function (m) {
            return (payStore(m.store) === st && legacy[String(m.emp_id).trim()]) ? Object.assign({}, m, { active: 'true', leave_date: '' }) : m;
          });
          XS = paySupportAutoCore_(ym, st, dX);
        }
        const ctx = XS ? { home: st, storeBy: payXsupStoreBy_(payRead('store')), dropCross: !XS.empty } : null;
        const mSt = payRead('master').filter(function (m) { return payStore(m.store) === st; }), mAll = {};
        mSt.forEach(function (m) { mAll[String(m.emp_id).trim()] = m; });
        const cfgL = payConfig(st);
        built.results.forEach(function (r) {
          const id = String(r.emp_id);
          if (!legacy[id]) return;
          const src = sent[id] || sent[r.emp_id] || saved[id] || saved[r.emp_id] || {};
          let sup = src.support_error ? [] : (src.support || []).filter(function (x) { return x && !x.cross; });
          if (XS && !src.support_error) sup = payMergeSupport_(sup, XS.byEmp[id.trim()], mAll[id.trim()] || { emp_id: id }, ctx).support;
          const one = {}; one[r.emp_id] = sup;
          perEmp[id] = paySupRowsStore_(paySupClaimRows_(ym, [r], mSt, one, cfgL));
          /* 稽核（r8／r9／r10 驗收員）：現在查得到支援（補算出請款、有支援列或自動帶入）→ 點名「已補算」；
             現在查不到、但舊草稿的薪資有支援的跡象（支援時數、計時的「支援－○○」加項）→ 點名「補不回來」；
             完全沒有任何支援跡象 → 不記。 */
          const draftSup = payNum(r.support_hours) > 0 || (r.earn || []).some(function (x) { return x && x.item_key === 'cross_store' && payNum(x.amount); });
          if (perEmp[id].length || sup.length) supLegacy.push(id);
          else if (draftSup) supUnknown.push(id);
        });
      }
      supRows = [];
      runs.forEach(function (rw) { supRows = supRows.concat(perEmp[String(rw.emp_id)] || []); });
    } catch (e) { supRows = null; supErr = String((e && e.message) || e); }
  }
  /* 鎖月「班表查不到」放行（2026-12-06）：這次重算（最新資料）認定沒有出勤資料的人（ot_info.sched_free）。同一工號有一列沒標就不放行。
     這次執行有任何放行判斷依賴的讀表缺頁／讀失敗（paySchedFreeReadBad_）＝整店誰都不放行。 */
  const free = {}, sfBad = paySchedFreeReadBad_(st);
  (calc.results || []).forEach(function (r) {
    const k = String(r.emp_id).trim(), on = !sfBad && !!(r.ot_info && r.ot_info.sched_free === true);
    free[k] = (free[k] === undefined ? true : free[k]) && on;
  });
  /* 第 7 輪 R2：這次鎖定前重算算出的特休折算提醒（payCalcOne 的 annual_check 文字，跟開頁補提醒用的是同一支 payAnnualInfo），工號 → 文字；只給 finalize 補存草稿列沒存的那幾句 */
  const annualChk = {};
  (calc.results || []).forEach(function (r) { if (r && r.annual_check) annualChk[String(r.emp_id)] = String(r.annual_check); });
  return { list: list, claim: claim, sup_rows: supRows, sup_err: supErr, sup_legacy: supLegacy, sup_unknown: supUnknown, free: free, annual_chk: annualChk };
}

/* ═══════════════════ 計算引擎（與 ~/mala-payroll 已驗證版本同一套公式）═══════════════════ */

function payR0(v) { return Math.round(v); }
/* ── 健保自付（健保眷屬人數 health_dep，主管 2026-12-07 定案）──
 * 主檔「健保費」health_ins＝本人一口的整月金額（會計照健保署負擔金額表填，不乘在職比例，同改版前）。
 * 扣款＝本人金額先四捨五入成整數 ×（1＋眷屬人數）；眷屬人數只認 0～3（存檔時已擋；試算表被直接改成別的值：4 以上的整數當 3、其他不合當 0）。
 * 薪資月早於 PAY_HDEP_FROM、或眷屬 0／空白 → 回跟改版前一模一樣的列（qty、rate 都是 null，金額 payR0(本人金額)）。
 * 有眷屬：同一個 item_key／item_label「健保費」（人事成本分類依 label 分組，不可改名），qty＝口數（含本人）、rate＝本人金額 → 薪資單小字「4 口 × 500」。
 * 本人金額是負數（不是正常填法）也照改版前，不乘。只在 payNum(e.health_ins) 不是 0 時呼叫。 */
var PAY_HDEP_FROM = '2026-12';   // 主管：「從12月開始」。之前的月份就算解鎖重算也不看眷屬人數
var PAY_HDEP_CAP = 3;            // 主管：「眷屬上限只能填三個人」
/** 存檔與計算共用的眷屬人數解析：合格回 '' 或 0～3 的整數；不合格（4 以上、負數、小數含「1.0」、文字）回 null。全形數字照轉半形。
 *  放在引擎區段（function payR0 之後）：有幾支測試只抽 payR0～Handlers 這段來跑。 */
function payHdepParse_(v) {
  if (v == null) return '';
  if (typeof v === 'number') return (Number.isInteger(v) && v >= 0 && v <= PAY_HDEP_CAP) ? v : null;
  if (typeof v !== 'string') return null;
  const t = v.replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); }).trim();
  if (t === '') return '';
  return /^[0-9]$/.test(t) && Number(t) <= PAY_HDEP_CAP ? Number(t) : null;
}
function payHdepCount_(v) {
  const x = payHdepParse_(v);
  if (x === null) {   // 不是存檔路徑寫進去的值（有人直接改試算表）：整數超過上限照上限，其他當 0
    const t = String(v == null ? '' : v).replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); }).trim();
    return /^[0-9]+$/.test(t) && Number(t) > PAY_HDEP_CAP ? PAY_HDEP_CAP : 0;
  }
  return x === '' ? 0 : x;
}
function payHealthDed_(e, ym) {
  const H = payNum(e.health_ins);
  const k = (String(ym) >= PAY_HDEP_FROM && H > 0) ? payHdepCount_(e.health_dep) : 0;
  if (!k) return { item_key: 'health_ins', item_label: '健保費', qty: null, rate: null, amount: payR0(H) };
  const one = payR0(H);
  return { item_key: 'health_ins', item_label: '健保費', qty: 1 + k, rate: one, amount: one * (1 + k) };
}
function payR2(v) { return Math.round(v * 100) / 100; }
/** 假別時數一律四捨五入到小數第一位（Eason 2026-10-05） */
function payR1(v) { return Math.round(v * 10) / 10; }
/* 數值讀取（F18，11/10 薪酬驗收，Eason 2026-11-19）：試算表裡手打的 "28,000"（千分位）、全形「２８０００」「２８，０００」
 * 以前 parseFloat 讀到逗號就停（28 元）、讀不懂全形（0 元）。現在先把全形英數符號換成半形；整串是標準千分位寫法才拿掉逗號。
 * 其他字串（"1,5"、"8H"、"abc"）照舊 parseFloat，行為不變。數字直接回傳（熱路徑不多做事）。 */
/* 十進位精確相加（職務加給，Codex 第二輪擋項 5）：照兩個數字的十進位寫法（String(x)＝能還原成同一個數字的最短寫法）
 * 依小數位數放大成整數（BigInt）相加，再轉回數字；不預先取到固定位數。0＋0.4999999＝0.4999999；1024.07＋(−1022.57)＝1.5。 */
function payDecParse_(x) {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(x));
  if (!m) return null;
  let digits = m[2] + (m[3] || ''), scale = (m[3] || '').length - (m[4] ? parseInt(m[4], 10) : 0);
  if (scale < 0) { digits += new Array(-scale + 1).join('0'); scale = 0; }
  return { n: BigInt(m[1] + digits), s: scale };
}
function payDecAdd_(a, b) {
  const x = payDecParse_(a), y = payDecParse_(b);
  if (!x || !y) return a + b;
  const s = Math.max(x.s, y.s), TEN = BigInt(10);
  const t = x.n * (TEN ** BigInt(s - x.s)) + y.n * (TEN ** BigInt(s - y.s));
  const neg = t < BigInt(0);
  let d = (neg ? -t : t).toString();
  if (s > 0) { while (d.length < s + 1) d = '0' + d; d = d.slice(0, d.length - s) + '.' + d.slice(d.length - s); }
  return Number((neg ? '-' : '') + d);
}
function payNum(v) {
  if (typeof v === 'number') return isNaN(v) ? 0 : v;
  if (typeof v === 'string' && /[^\x00-\x7f]|,/.test(v)) v = payNumNorm_(v);
  const x = parseFloat(v); return isNaN(x) ? 0 : x;
}
/** 全形 → 半形（數字、逗號、小數點、正負號；全形空白 → 半形空白）；整串符合「1,234,567.89」才去掉逗號。回字串。 */
function payNumNorm_(s) {
  s = String(s).replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).replace(/　/g, ' ');
  const t = s.trim();
  return /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, '') : s;
}
/** 存檔／紅字天數用的嚴格版（F17、F18）：空白／只有空格／null 回 ''；轉得成乾淨數字回 Number；轉不了回 null（呼叫端擋下）。 */
function payNumStrict_(v) {
  if (v === '' || v == null) return '';
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const t = payNumNorm_(v).trim();
  if (t === '') return '';
  return /^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(t) ? Number(t) : null;
}
/** 布林讀取：接受 true/1/'1'/'true'/'TRUE'（試算表可能存成數字或字串） */
function payBool(v) { return v === true || v === 1 || v === '1' || String(v).toLowerCase() === 'true'; }

function payDaysIn(ym) {
  const y = parseInt(ym.slice(0, 4), 10), m = parseInt(ym.slice(5, 7), 10);
  return new Date(y, m, 0).getDate();
}

/** d 加 m 個月；目標月份沒有那一天就取該月最後一天（8/31＋6＝2/28、1/31＋1＝2/28）。JS 的 setMonth 會溢位到下個月。 */
function payAddMonthsClamp_(d, m) {
  const y = d.getFullYear(), mo = d.getMonth() + m, day = d.getDate();
  const last = new Date(y, mo + 1, 0).getDate();
  return new Date(y, mo, Math.min(day, last));
}


/** 到職／離職日字串（相容 Sheets 把純日期存成 Date 物件的陷阱）→ 'yyyy-MM-dd' */
function payDateStr(v) {
  if (v instanceof Date) return v.getFullYear() + '-' + pad2(v.getMonth() + 1) + '-' + pad2(v.getDate());
  return String(v || '').trim().slice(0, 10);
}

/** 主檔存檔用的到職日／離職日檢查（薪酬挑錯第 13 項，Eason 2026-11-11 確認）：只收空白或 YYYY-MM-DD，而且要是真實存在的日期。
 *  '2026/10/12'、'115/10/12' 這種寫法 payRatio 認不得，會當成整月在職、發整月薪水，所以存檔時就擋。
 *  第 13 項補洞（2026-11-11）：試算表把純日期存成 Date 物件，payroll_master_get／payroll_month 回給前端時 JSON 會變成
 *  '2023-07-02T16:00:00.000Z'（台北 07-03 00:00），前端原樣送回會被擋、整家店存不進去。所以這兩種先換成台北日期再檢查：
 *   ・Date 物件 → 台北時區的 YYYY-MM-DD（payTaipeiYmd_，不靠執行環境的時區）
 *   ・JSON 的 ISO 時間字串（YYYY-MM-DDTHH:MM:SS(.sss)Z，日期與時分秒都要真實存在）→ 台北時區的 YYYY-MM-DD
 *  其他字串只去頭尾空白（不截斷）：斜線、民國年、沒有時區的 '2026-10-12T00:00:00'、帶位移的 '+08:00' 都不收。
 *  回 { ok, value }：value＝要存進去的字串（空白一律存 ''）。 */
function payMasterDateCheck_(v) {
  const isDate = v instanceof Date;
  let t = isDate ? payTaipeiYmd_(v.getTime()) : String(v == null ? '' : v).trim();
  if (isDate && t === '') return { ok: false, value: '' };   // 壞掉的 Date 物件
  if (t === '') return { ok: true, value: '' };
  const realDay = function (y, mo, d) { return mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(y, mo, 0).getDate(); };
  const iso = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(t);
  if (iso) {
    const y = +iso[1], mo = +iso[2], d = +iso[3], hh = +iso[4], mi = +iso[5], ss = +iso[6];
    if (!realDay(y, mo, d) || hh > 23 || mi > 59 || ss > 59) return { ok: false, value: t };
    t = payTaipeiYmd_(Date.UTC(y, mo - 1, d, hh, mi, ss, iso[7] ? +(iso[7] + '00').slice(0, 3) : 0));
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return { ok: false, value: t };
  return { ok: realDay(+m[1], +m[2], +m[3]), value: t };
}
/** 某個時間點（毫秒）在台北（UTC+8，沒有日光節約）是哪一天 → 'yyyy-MM-dd'；不是有效時間回 ''。不靠執行環境的時區。 */
function payTaipeiYmd_(ms) {
  if (typeof ms !== 'number' || isNaN(ms)) return '';
  const t = new Date(ms + 8 * 3600000);
  if (isNaN(t.getTime())) return '';
  return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate());
}
/** 整批主檔的到職日／離職日檢查：回不合格的格子（「編號 欄位名」，照送來的順序）；
 *  全部合格時把正規化後的字串寫回各列。純函式，不碰試算表。 */
function payMasterDateBad_(rows) {
  const bad = [], fix = [];
  (rows || []).forEach(function (m) {
    [['hire_date', '到職日'], ['leave_date', '離職日']].forEach(function (f) {
      const c = payMasterDateCheck_(m[f[0]]);
      if (!c.ok) bad.push(String(m.emp_id).trim() + ' ' + f[1]);
      else fix.push([m, f[0], c.value]);
    });
  });
  if (!bad.length) fix.forEach(function (x) { x[0][x[1]] = x[2]; });
  return bad;
}
/* 主檔金額欄（F18，Eason 2026-11-19）：存主檔時 "28,000"、全形「２８０００」轉成數字存；空白照舊空白；
 * 轉不了的（「二萬八」「28000元」「28,00」）整批不存，回「編號 欄位名」清單（不帶使用者填的原文，同到職日那條）。
 * 全部合格才把轉好的數字寫回 rows。欄位名跟薪資頁主檔表（payroll.html EF）同一組。 */
var PAY_MASTER_AMOUNT_FIELDS_ = [['wage', '時薪'], ['base', '底薪'], ['ot_rate', '加班費率'], ['skill_allow', '職能津貼'],
  ['job_allow', '職務加給'], ['night_allow', '夜間津貼'], ['mgr_allow', '店長津貼'], ['editor_allow', '小編津貼'], ['attend_cap', '績效獎金上限'],
  ['meal_allow', '餐費補助/日'], ['labor_ins', '勞保費'], ['health_ins', '健保費'], ['group_ins', '團保費'],
  ['pension', '退休金'], ['dormitory', '宿舍費'], ['co_labor', '公司負擔勞保'], ['co_health', '公司負擔健保'],
  ['co_pension', '公司負擔退休金'], ['yearend_months', '年終月數']];
/* 職務加給（job_allow，2026-12-02）空白或 0＝沒有這項：主檔讀取回應不帶這個鍵，存過主檔（表頭多了這欄）之後再讀，回應仍跟改版前逐位元組相同（Codex 第一輪擋項 1）。
 * 0 也省略（不像職能 0 照回）：職能欄一直都在，回 0 是現況；職務是新欄，0 跟沒填算錢一樣，回應也要一樣，畫面那格就顯示空白。 */
function payJobBlank_(v) {
  if (v == null) return true;
  const t = String(v).trim();
  return t === '' || (isFinite(Number(t)) && Number(t) === 0);
}
/* 健保眷屬人數（health_dep，2026-12-07）同一套：空白或 0 不帶鍵。payMasterOut_ 對兩個後加欄都照這條。
 * 例外：眷屬人數像 0 卻不合格（「0.0」「-0」，payHdepParse_ 回 null）照原樣帶，畫面才標得出來、改得掉（鎖定前會擋這種值）。 */
function payMasterOut_(rows) {
  const LC = PAY_LATE_COLS_.master;
  const drop = function (k, v) { return LC.indexOf(k) >= 0 && payJobBlank_(v) && !(k === 'health_dep' && payHdepParse_(v) === null); };
  return (rows || []).map(function (r) {
    if (r && Object.prototype.hasOwnProperty.call(r, 'bank_json')) r = payBankOmit_(r);   // 匯款帳戶（2026-12-09）：主檔回應一律不帶（另走 payroll_bank_get），沒有帳戶欄時回應跟改版前逐位元組相同
    if (r && Object.prototype.hasOwnProperty.call(r, 'health_dep') && payHdepShown_(r.health_dep)) r = Object.assign({}, r, { hdep_v: payHdepTok_(r) });   // 健保兩欄讀出時的值（Codex 2026-12-11 擋項②，見 payHdepStale_）；沒填眷屬不帶＝回應跟改版前相同
    if (!r || !LC.some(function (c) { return Object.prototype.hasOwnProperty.call(r, c) && drop(c, r[c]); })) return r;
    const o = {};
    Object.keys(r).forEach(function (k) { if (!drop(k, r[k])) o[k] = r[k]; });
    return o;
  });
}
/* 健保眷屬人數（health_dep，主管 2026-12-07：「眷屬上限只能填三個人」）：存主檔時只收空白或 0、1、2、3 的整數（全形數字照轉半形）。
 * 4 以上、負數、小數（含「1.0」）、文字一律整批不存，回「編號 健保眷屬人數」清單（不帶使用者填的原文）。不存實際人數。
 * 全部合格才把轉好的值寫回 rows（數字 0～3；空白照舊空字串）。送來的列沒有這個鍵＝不檢查（保留試算表原值，見 handlePayrollMasterSet）。 */
// （解析共用 payHdepParse_，放在引擎區段 payR0 之後）
function payMasterDepBad_(rows) {
  const bad = [], fix = [];
  (rows || []).forEach(function (m) {
    if (!m || !Object.prototype.hasOwnProperty.call(m, 'health_dep')) return;
    const v = payHdepParse_(m.health_dep);
    if (v === null) bad.push(String(m.emp_id).trim() + ' 健保眷屬人數');
    else fix.push([m, v]);
  });
  if (!bad.length) fix.forEach(function (x) { x[0].health_dep = x[1]; });
  return bad;
}
/* ── 健保兩欄一起比，防舊分頁覆蓋（Codex 2026-12-11 擋項②）──
 * 問題：同一位會計開兩個分頁 A、B（都是健保費 1,000、沒眷屬）。A 存「500＋眷屬 1」；B 只改餐費再存，整列送回舊的健保費 1,000、
 *   沒有眷屬鍵 → 後端照「沒鍵＝保留」補回眷屬 1 → 存成 1,000 × 2 口＝扣 2,000。
 * 做法：主檔讀出時，有填眷屬的人多帶 hdep_v＝「健保費|眷屬」（payMasterOut_）；畫面原樣送回。存檔時（寫鎖內）逐人比：
 *   送來的兩欄（沒鍵的眷屬已補成現值）跟試算表現值相同 → 放行；
 *   不同、而且讀出之後試算表那兩欄已經被別人改過（帶了 hdep_v 卻跟現值不同；或沒帶 hdep_v＝讀出時沒眷屬、現在卻有）→ 整批不存（master_health_stale）。
 *   沒填眷屬的人（讀出、現在都沒有）不比，跟改版前一樣。 */
function payHdepShown_(v) { return !(payJobBlank_(v) && payHdepParse_(v) !== null); }   // 跟 payMasterOut_ 帶不帶 health_dep 同一條
function payHdepTok_(r) {
  const d = r ? r.health_dep : '', x = payHdepParse_(d);
  return payNum(r ? r.health_ins : 0) + '|' + (x === null ? 'x' + String(d) : (x === '' ? 0 : x));
}
function payHdepStale_(mine, curBy, key) {
  const out = [];
  mine.forEach(function (m) {
    const cs = curBy[key(m)] || [];
    if (cs.length !== 1) return;   // 新的人、重複工號：不在這裡判斷
    const tC = payHdepTok_(cs[0]);
    if (payHdepTok_(m) === tC) return;
    const moved = Object.prototype.hasOwnProperty.call(m, 'hdep_v') ? String(m.hdep_v) !== tC
      : (Object.prototype.hasOwnProperty.call(cs[0], 'health_dep') && payHdepShown_(cs[0].health_dep));
    if (moved && !out.some(function (x) { return x.emp_id === String(m.emp_id).trim(); })) out.push({ emp_id: String(m.emp_id).trim(), name: String(m.name || '') });
  });
  return out;
}
function payHdepTokMap_(rows) {   // 存檔成功回給畫面：有填眷屬的人存好之後的 hdep_v（畫面換上，同一頁再存才不會被當成舊分頁）
  const o = {}; let n = 0;
  (rows || []).forEach(function (m) { if (m && Object.prototype.hasOwnProperty.call(m, 'health_dep') && payHdepShown_(m.health_dep)) { o[String(m.emp_id).trim()] = payHdepTok_(m); n++; } });
  return n ? o : null;
}
function payMasterAmountBad_(rows) {
  const bad = [], fix = [];
  (rows || []).forEach(function (m) {
    PAY_MASTER_AMOUNT_FIELDS_.forEach(function (f) {
      if (!Object.prototype.hasOwnProperty.call(m, f[0])) return;
      const v = payNumStrict_(m[f[0]]);
      if (v === null) bad.push(String(m.emp_id).trim() + ' ' + f[1]);
      else fix.push([m, f[0], v]);
    });
  });
  if (!bad.length) fix.forEach(function (x) { x[0][x[1]] = x[2]; });
  return bad;
}

/** 特休額度（台灣勞基法§38 週年制）：以薪資月月底為基準日，回當前週年期 {days, ps, pe}。
 *  滿6月未滿1年3日；1年7日；2年10日；3年14日；5年15日；10年起每年+1、上限30日。年資未滿6月回 days:0。 */
/** 計時特休的工時比例（勞基法§38 部分工時：依工作時間比例計給）：
 *  前 12 個月（不含本月）薪資結算過的月份，平均每月核定時數 ÷ 全時每月工時（全年 2088 小時÷12＝174，出勤規範 3-18），最多 1。
 *  沒有任何結算過的月份＝0（新人第一個月看不到額度，結算一個月之後才有）。 */
var PAY_PT_FULL_MONTH_H = 2088 / 12;
/** 計時同仁有沒有投保勞保（主檔自付或公司負擔有填）：出勤規範 3-18 未投保者不適用特休。 */
function payPtInsured_(e) { return payNum(e.labor_ins) > 0 || payNum(e.co_labor) > 0; }
function payPtAnnualRatio(runRows, empId, ym) {
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7);
  const from = (m === 12 ? y : y - 1) + '-' + pad2(m === 12 ? 1 : m + 1);   // 12 個月前的下個月
  const byYm = {};
  (runRows || []).forEach(function (r) {
    const k = String(r.ym);
    if (String(r.emp_id) !== String(empId) || k >= ym || k < from) return;
    byYm[k] = (byYm[k] || 0) + payNum(r.total_hours) + payNum(r.support_hours);
  });
  const ks = Object.keys(byYm);
  if (!ks.length) return 0;
  const avg = ks.reduce(function (t, k) { return t + byYm[k]; }, 0) / ks.length;
  return Math.min(1, avg / PAY_PT_FULL_MONTH_H);
}
function payAnnualQuota(hireStr, ym) {
  const hs = payDateStr(hireStr); if (!hs) return null;
  const h = new Date(hs + 'T00:00:00'); if (isNaN(h)) return null;
  const asof = new Date(ym + '-' + pad2(payDaysIn(ym)) + 'T00:00:00');
  let months = (asof.getFullYear() - h.getFullYear()) * 12 + (asof.getMonth() - h.getMonth());
  // （2026-11-04 夜間 QA）「滿 N 個月」的那天，該月沒有到職日（8/31 的 2 月）就用該月最後一天（同 payAddMonthsClamp_、民法 §121）。
  //  asof 本來就是該月最後一天，所以月數＝曆月差，不再因為 asof 日 < 到職日少算一個月（8/31 到職、2026-02 原本回 5，應為 6）。
  if (months < 6) return { days: 0, ps: '', pe: '' };
  function addM(d, m) { return payAddMonthsClamp_(d, m); }   // 月底到職不溢位（8/31＋6 個月＝2/28，不是 3/3；2026-11-04 對抗驗證）
  const fmt = function (d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
  if (months < 12) return { days: 3, ps: fmt(addM(h, 6)), pe: fmt(addM(h, 12)) };
  const y = Math.floor(months / 12);
  const days = y < 2 ? 7 : y < 3 ? 10 : y < 5 ? 14 : y < 10 ? 15 : Math.min(30, 15 + (y - 9));
  return { days: days, ps: fmt(addM(h, y * 12)), pe: fmt(addM(h, (y + 1) * 12)) };
}

/** 手動工時那一列的特休時數，有多少算進週年期 qp（薪酬挑錯第 5 項，Eason 2026-11-11 確認）。
 *  手動列只有月份、沒有日期；週年日落在那個月而且不是 1 號時，這個月會同時碰到新舊兩個年度，
 *  同一筆時數只能算進其中一個年度：
 *   ① 那個月請假分頁有這個人的特休逐日紀錄（dated＝[{d:'YYYY-MM-DD', h:時數}]，合計 > 0）→ 依日期切；
 *      手動總時數與逐日合計不同時，按逐日的比例分配手動總時數。
 *   ② 沒有逐日紀錄 → 週年日（幾號）≤15 整筆算新年度、≥16 整筆算舊年度。
 *  其餘月份照舊：整個月在週年期內就全算、在外面就不算。回傳未取整的時數。
 *  noPrev＝true（第 5 項補洞，2026-11-11）：這一期是第一個特休年度（起算日＝到職滿六個月那天），之前沒有舊年度可收。
 *   這一期從這個月的月中開始時，手動列整筆算進這一期——不看起算日幾號，有逐日紀錄時起算日之前的日子也算進來
 *   （否則那筆特休兩個年度都沒算到）。 */
function payAnnualManualShare_(m, hours, qp, dated, noPrev) {
  const h = payNum(hours);
  if (!qp || !qp.ps || !qp.pe) return 0;
  if ((m + '-31') < qp.ps || (m + '-01') >= qp.pe) return 0;   // 整個月在這一期之外
  const psIn = qp.ps.slice(0, 7) === m && qp.ps.slice(8, 10) !== '01';   // 這一期從這個月的月中開始（這一期是新年度）
  const peIn = qp.pe.slice(0, 7) === m && qp.pe.slice(8, 10) !== '01';   // 這一期在這個月的月中結束（這一期是舊年度）
  if (!psIn && !peIn) return h;                                // 整個月都在這一期裡
  if (psIn && noPrev) return h;                                // 第一個特休年度的起點：沒有舊年度可收，整筆算這一期
  let total = 0, inside = 0;
  (dated || []).forEach(function (x) {
    const d = String(x.d || ''), v = Number(x.h) || 0;
    if (d.slice(0, 7) !== m || v <= 0) return;
    total += v;
    if (d >= qp.ps && d < qp.pe) inside += v;
  });
  if (total > 0) return h * inside / total;
  const day = +(psIn ? qp.ps : qp.pe).slice(8, 10);
  return psIn ? (day <= 15 ? h : 0) : (day >= 16 ? h : 0);
}

/** 計時同仁的特休 2027/1/1 起才發放、不回溯（主管 2026-12-30）：特休年度的起算日早於這一天的那一期視為沒有——
 *  不給額度、不顯示、不折代金。正職不看這個常數。 */
var PAY_PT_ANNUAL_FROM = '2027-01-01';
/** 上面那條從哪個計算月份起套用：更早的薪資（含解鎖重算）照舊規則，不追回已發的（主管 2026-12-30）。給同仁看的查詢不分月份都套用（payAnnualInfo 的 view）。 */
var PAY_PT_ANNUAL_CALC_FROM = '2026-12';
/** 第一個特休年度的起算日（到職滿六個月那天，月底到職不溢位）；到職日讀不出來回 ''。
 *  payAnnualInfo 用它判斷某一期之前有沒有舊年度（qp.ps 等於這一天＝沒有）。
 *  pt＝計時同仁：第一個起算日不早於 PAY_PT_ANNUAL_FROM 的年度（之前的年度都視為沒有）。 */
function payAnnualFirstPs_(hireStr, pt) {
  const hs = payDateStr(hireStr); if (!hs) return '';
  const h = new Date(hs + 'T00:00:00'); if (isNaN(h)) return '';
  const at = function (k) { const d = payAddMonthsClamp_(h, k); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
  if (!pt) return at(6);
  let k = 6;
  while (at(k) < PAY_PT_ANNUAL_FROM) k += (k === 6 ? 6 : 12);   // 起算日＝滿 6 個月、滿 1 年、2 年…（同 payAnnualQuota）
  return at(k);
}
/** 特休未休折算那一列的 memo：寫明這筆涵蓋哪幾個特休年度（起算日），之後 payAnnualInfo 的 paidBefore 依年度認已付（PAY-1 #2）。
 *  第 5 輪（R3）：後面帶寫入當時的到職日「（到職 YYYY-MM-DD）」，之後主檔到職日改過就出提醒（不改金額判斷）；到職日不是 YYYY-MM-DD 就不帶括號。
 *  例「特休年度起算日 2026-07-28（到職 2026-01-28）」。memo 不顯示在薪資單上；沒有年度資料回 ''（不寫 memo，跟改版前同一列）。 */
function payAnnualPayoutMemo_(psList, hireStr) {
  const L = (psList || []).filter(function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(String(x)); });
  if (!L.length) return '';
  const h = payDateStr(hireStr);
  return '特休年度起算日 ' + L.join('、') + (/^\d{4}-\d{2}-\d{2}$/.test(h) ? '（到職 ' + h + '）' : '');
}
/** 反解 memo 裡的特休年度起算日：只認 payAnnualPayoutMemo_ 寫的固定格式（整段剛好是「特休年度起算日 日期（、日期…）」，
 *  後面可有可無「（到職 日期）」——第 4 輪以前寫的沒有括號，照認）。
 *  memo 空白、人工文字（就算含日期，例「2026-12-31 補發」）一律回 []＝沒有年度標記（PAY-1 第 2 輪風險 B）。 */
var PAY_ANNUAL_MEMO_RE_ = /^特休年度起算日 (\d{4}-\d{2}-\d{2}(、\d{4}-\d{2}-\d{2})*)(（到職 (\d{4}-\d{2}-\d{2})）)?$/;
function payAnnualPayoutTags_(memo) {
  const m = String(memo == null ? '' : memo).match(PAY_ANNUAL_MEMO_RE_);   // 不先 trim：頭尾有空白＝不是系統寫的（PAY-1 第 4 輪 B4）
  return m ? m[1].split('、') : [];
}
/** memo 裡寫入當時的到職日（第 5 輪 R3）；舊格式（沒有括號）、不是系統格式回 ''。 */
function payAnnualPayoutHire_(memo) {
  const m = String(memo == null ? '' : memo).match(PAY_ANNUAL_MEMO_RE_);
  return m && m[4] ? m[4] : '';
}
/** 年度標記對到現在的哪一個特休年度（PAY-1 第 4 輪 B1：到職日更正後，舊標記的起算日跟現在算的差幾天）。
 *  現在的各年度起算日＝到職＋6 個月、到職＋12、24、36…個月（payAddMonthsClamp_，同 payAnnualQuota）；回傳離標記最近的那一個與相差天數。
 *  相鄰兩個起算日至少差 181 天（半年期那段最短），相差 ≤ PAY_ANNUAL_TAG_SHIFT_DAYS（62 天）時「最近的那一個」不會認錯年度
 *  （到職日更正不超過 62 天＋月底夾限 3 天，離別的年度還有 ≥ 116 天）。差更多＝當成沒有年度標記（走舊紀錄判斷＋提醒）。
 *  到職日讀不出來、標記格式不對回 null。 */
var PAY_ANNUAL_TAG_SHIFT_DAYS = 62;
function payAnnualTagNear_(hireStr, tag) {
  const hs = payDateStr(hireStr), ts = String(tag || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hs) || !/^\d{4}-\d{2}-\d{2}$/.test(ts)) return null;
  const h = new Date(hs + 'T00:00:00'), t = new Date(ts + 'T00:00:00');
  if (isNaN(h.getTime()) || isNaN(t.getTime())) return null;
  let best = null;
  for (let k = 6; k <= 12 * 100; k += (k === 6 ? 6 : 12)) {
    const d = payAddMonthsClamp_(h, k);
    const dd = Math.round((d.getTime() - t.getTime()) / 86400000);
    if (!best || Math.abs(dd) < best.d) best = { ps: d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()), d: Math.abs(dd) };
    if (dd > 400) break;
  }
  return best;
}
/** 特休折算的人工確認提醒（PAY-1 第 3 輪 2）：payAnnualInfo 的 payout_check → 薪資計算結果的 annual_check（只給會計看，不進 run 表、不上薪資單）。
 *  可以是一個或多個（陣列，第 4 輪：上一年度與這個年度分別查已付），多個用「；」接起來。 */
function payAnnualCheckText_(c) {
  if (!c) return '';
  if (Array.isArray(c)) return c.map(payAnnualCheckText_).filter(function (x) { return x; }).join('；');
  if (c.kind === 'legacy_unpaid') return '特休折算：' + c.ym + ' 有沒有年度標記的舊折算紀錄（改版前已鎖或手動明細），系統當成已發、這次不發，請人工確認是否已發';
  if (c.kind === 'legacy_paid') return '特休折算：' + c.ym + ' 的舊結算紀錄 ' + c.qty + 'H 比上一年度現在算的剩餘 ' + c.left_h + 'H 多，系統當成上一年度的週年結算、這次照發新年度，請人工確認當時是否已一起發過';
  if (c.kind === 'hire_shift') return '特休折算：' + c.ym + ' 已發的折算寫的年度起算日 ' + c.tag + ' 跟現在算的 ' + c.ps + ' 不同（到職日改過？），系統當成同一年度已發、這次不發，請人工確認';
  if (c.kind === 'far_tag') return '特休折算：' + c.ym + ' 已發的折算寫的年度起算日 ' + c.tag + ' 跟現在的到職日差超過 62 天（到職日改過？），認不出是哪一年，系統依月份當成這個年度已發、這次不發，請人工確認';
  if (c.kind === 'hire_moved') return '特休折算：' + c.ym + ' 已發的折算寫的年度起算日 ' + c.tag + ' 跟現在的到職日算的不同（到職日改過？），系統當成別的年度、這次照發 ' + c.ps + ' 起的年度，請人工確認沒有重發';
  // 第 5 輪：同工號姓名不同（X1／R5）、紀錄沒有姓名、週年結算遇到手動明細（R1）、memo 的到職日跟現在不同（R3）
  if (c.kind === 'other_name') return '特休折算：' + c.ym + ' 有同工號但姓名不同的人的折算紀錄，系統當成別人的紀錄、這次照算；若是同一人改過姓名，請人工確認沒有重發';
  if (c.kind === 'name_unknown') return '特休折算：' + c.ym + ' 的折算紀錄（或這個人的主檔）沒有姓名，認不出是不是同一人，系統當成這個人的紀錄判斷，請人工確認';
  if (c.kind === 'manual_skip') return '特休折算：' + c.ym + ' 有手動輸入的特休折算明細，週年結算不看手動明細、這次照算，請人工確認沒有重發';
  if (c.kind === 'hire_changed') return '特休折算：' + c.ym + ' 已發的折算寫的到職日 ' + c.hire + ' 跟現在主檔的到職日 ' + c.now + ' 不同，年度可能對錯，請人工確認這次的金額沒有重發也沒有漏發';
  if (c.kind === 'read_fail') return '特休折算：讀不到已發的折算紀錄（薪資結果／明細分頁），這次先不發，請重新計算；仍讀不到請人工確認後再鎖定';
  return '';
}

/** 打卡工號 → 薪資主檔那一列（找不到回 undefined）。st＝薪資門市代碼；別家店的打卡工號可能沒帶 emp_prefix，兩種都認。 */
function payAnnualMaster_(st, empId) {
  st = payStore(st);
  const id = String(empId == null ? '' : empId).trim();
  if (!id) return undefined;
  const prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();
  return payRead('master').filter(function (x) {
    const xid = String(x.emp_id).trim();
    return payStore(x.store) === st && (xid === id || (prefix && xid === prefix + id));
  })[0];
}
/** 這個人可以開始請特休的日子（到職滿六個月那天；計時＝第一個可發放年度的起算日，payAnnualFirstPs_；到職日讀薪資主檔，同計薪）。1113 紅燈 d3。
 *  找不到人或沒填到職日回 ''（＝不擋）。 */
function payAnnualFromOf_(st, empId) {
  const m = payAnnualMaster_(st, empId);
  return m ? payAnnualFirstPs_(m.hire_date, payFtKnown_(m) === false) : '';
}
/** 計時同仁到職滿六個月那天（2027/1/1 以前送的特休單照這天審，Requests.gs reqAnnualBlockMsg_）；不是計時回 ''。
 *  身分空白＝不知道，送單照原本滿六個月那天擋（payFtKnown_，同生理假）。 */
function payAnnualPtHalfOf_(st, empId) {
  const m = payAnnualMaster_(st, empId);
  return payFtKnown_(m) === false ? payAnnualFirstPs_(m.hire_date) : '';
}

/** 該門市有效的紅字天數清單（每月一筆，該店專屬優先），附 _src 標示來源供前端顯示 */
function payHolidayList(store) {
  const st = String(store || '');
  const rows = payRead('holiday');
  const byYm = {};
  rows.forEach(function (h) {
    const ym = String(h.ym), rs = String(h.store || '');
    if (rs === '') { if (!byYm[ym] || byYm[ym]._src !== 'own') { h._src = 'global'; byYm[ym] = h; } }
    else if (st && rs === st) { h._src = 'own'; byYm[ym] = h; }
  });
  return Object.keys(byYm).sort().map(function (k) { return byYm[k]; });
}

/** 取某門市某月的紅字天數設定：先找該門市專屬，沒有才用集團共用（store 空白）。
 *  ⚠ 這裡不可以用 payStore()——holiday 的空白代表「全集團共用」，不是預設店。 */
function payHolidayRow(ym, store) {
  const st = String(store || '');
  const rows = payRead('holiday').filter(function (h) { return String(h.ym) === String(ym); });
  const own = rows.filter(function (h) { return String(h.store || '') === st && st !== ''; })[0];
  if (own) return own;
  return rows.filter(function (h) { return String(h.store || '') === ''; })[0] || null;
}
/* 紅字天數那格要是數字（F17，11/10 薪酬驗收，Eason 2026-11-19）：空白不能當 0 天——以前 payNum('')＝0，
 * 10 月正職 baseH 變 31×8＝248、倒扣 21120 也沒有提示。0 是合法值（照算）；全形「１１」讀成 11。
 * 回 {ok:true, value} 或 {ok:false, error:'red_days_blank'|'red_days_bad', message}。
 * 薪資計算（handlePayrollCalc）擋下；損益估算把它當「沒設定紅字天數」（red_days_missing）；同步把空白當成不一樣。 */
function payRedDaysCheck_(row, ym) {
  const where = (row && String(row.store || '') !== '') ? '本店專屬' : '集團共用';
  const v = payNumStrict_(row ? row.red_days : '');
  const fix = '請管理者到薪資試算表的 payroll_holiday 分頁補上 ' + ym + '（' + where + '那一列）的 red_days，這個月沒有紅字就填 0，補好再重新計算';
  if (v === '') return { ok: false, error: 'red_days_blank', message: ym + ' 的紅字天數是空白，不能當 0 天算（基本工時會變多、正職會被倒扣），這次沒有計算。' + fix };
  if (v === null) return { ok: false, error: 'red_days_bad', message: ym + ' 的紅字天數不是數字，這次沒有計算。' + fix };
  return { ok: true, value: v };
}

/** 解析某月的國定假日日期清單。
 *  ⚠ 只填一天時 Sheets 會把 '2026-10-10' 存成日期物件，讀回是 Date 而不是字串——
 *  一律先過 payDateStr 正規化，否則比對不到打卡日期、雙薪會靜默失效。 */
function payHolidayDates(holRow) {
  if (!holRow) return [];
  const v = holRow.dates;
  if (v instanceof Date) return [payDateStr(v)];
  return String(v || '').split(/[,，\s]+/).filter(Boolean).map(function (x) { return payDateStr(x); });
}

/* ── 已鎖定月份不能再改（薪酬挑錯第 1 項，Eason 2026-11-11 確認）──
   鎖定＝該店該月 payroll_run 有 status='final' 的列。以下三支都是純函式（不讀寫試算表），handler 把讀到的列傳進來。 */
/** 該店該月是否已鎖定。runs＝payroll_run 全部列；st＝payStore() 過的門市代碼。 */
function payMonthLocked_(runs, ym, st) {
  return (runs || []).some(function (r) {
    return String(r.ym) === String(ym) && payStore(r.store) === st && String(r.status) === 'final';
  });
}
/** 該店該月有月結列、而且每一列都是 final（F21：已鎖定再送鎖定＝不用再做一次）。有任何一列是草稿就回 false。 */
function payMonthAllFinal_(runs, ym, st) {
  const mine = (runs || []).filter(function (r) { return String(r.ym) === String(ym) && payStore(r.store) === st; });
  return mine.length > 0 && mine.every(function (r) { return String(r.status) === 'final'; });
}
function payLockedMsg_(ym, what) { return ym + ' 已鎖定，請先解鎖再修改' + (what || ''); }
/** 紅字天數整批覆寫前的檢查：回「這次覆寫會動到的已鎖定月份」（由小到大），沒有就回 []。
 *  只看 red_days 與 dates（備註不影響薪資）；某月那一列前後不一樣、被刪、或新增都算有動到。
 *  stH 有值＝該店專屬列，看該店該月有沒有鎖定；stH 空白＝集團共用列，看所有「該月沒有專屬列」的店（有專屬列的店不吃共用列）。
 *  oldRows＝holiday 分頁現況全部列；newRows＝這次送來、要取代 stH 那一組的列；runs＝payroll_run 全部列。 */
function payHolidayLockedYms_(oldRows, newRows, stH, runs) {
  stH = String(stH || '');
  const sig = function (rows) {
    const by = {};
    (rows || []).forEach(function (h) {
      if (!h) return;
      const k = String(h.ym);
      (by[k] = by[k] || []).push(payNum(h.red_days) + '|' + payHolidayDates(h).slice().sort().join(','));
    });
    return by;
  };
  const a = sig((oldRows || []).filter(function (h) { return String(h.store || '') === stH; })), b = sig(newRows);
  const touched = {};
  Object.keys(a).concat(Object.keys(b)).forEach(function (k) {
    if ((a[k] || []).join(';') !== (b[k] || []).join(';')) touched[k] = 1;
  });
  const hasOwn = {};   // 'ym|店' → 該店該月有專屬列
  (oldRows || []).forEach(function (h) { const s = String(h.store || ''); if (s) hasOwn[String(h.ym) + '|' + s] = 1; });
  return Object.keys(touched).sort().filter(function (k) {
    return (runs || []).some(function (r) {
      if (String(r.ym) !== k || String(r.status) !== 'final') return false;
      const rs = payStore(r.store);
      return stH ? rs === stH : !hasOwn[k + '|' + rs];
    });
  });
}
/** 紅字天數自動同步（payHolidaySync，只動集團共用列）用：yms 這幾個月裡，哪些月份有「使用集團共用列的門市」已鎖定
 *  （薪酬挑錯第 1 項補洞，2026-11-11）。該月有專屬列的門市不吃共用列，不算。回由小到大、不重複的月份。
 *  holidayRows＝holiday 分頁現況全部列；runs＝payroll_run 全部列。純函式。 */
function payHolidaySyncLockedYms_(yms, holidayRows, runs) {
  const hasOwn = {}, want = {};
  (holidayRows || []).forEach(function (h) { const s = String(h.store || ''); if (s) hasOwn[String(h.ym) + '|' + s] = 1; });
  (yms || []).forEach(function (k) { want[String(k)] = 1; });
  return Object.keys(want).sort().filter(function (k) {
    return (runs || []).some(function (r) {
      return String(r.ym) === k && String(r.status) === 'final' && !hasOwn[k + '|' + payStore(r.store)];
    });
  });
}

/** 在職比例：月中到職／離職才折算，整月在職回 1 */
function payRatio(e, ym) {
  const D = payDaysIn(ym);
  const first = new Date(ym + '-01T00:00:00');
  const last  = new Date(ym + '-' + pad2(D) + 'T00:00:00');
  let s = first, t = last;
  const hs = payDateStr(e.hire_date), ls = payDateStr(e.leave_date);
  if (hs) { const h = new Date(hs + 'T00:00:00'); if (!isNaN(h) && h > s) s = h; }
  if (ls) { const l = new Date(ls + 'T00:00:00'); if (!isNaN(l) && l < t) t = l; }
  if (s > t) return 0;
  const d = Math.round((t - s) / 86400000) + 1;
  return Math.min(1, d / D);
}

/* ── 薪資名單（薪酬挑錯第 2 項，Eason 2026-11-11 確認）──
 * 進名單：主檔「在職」，或「已停用但離職日落在這個月」（月中離職的人停用後，離職當月那一列還在）。 */
function payInRoster_(m, st, ym) {
  if (payStore(m.store) !== st) return false;
  return payInRosterYm_(m, ym);
}
/** 名單判斷不看門市的那一半（跨店支援自動帶入也用這一支，門市由呼叫端自己比）。 */
function payInRosterYm_(m, ym) {
  if (String(m.active).toLowerCase() === 'true') return true;
  // 已停用但填了離職日：離職月份（含）以前的月份都還在名單裡（在職天數由 payRatio 算；離職後的月份比例 0、沒有資料就不產生列）。
  // 2026-11-11 複查：只收「離職月份＝這個月」時，11/15 離職的人重算 10 月草稿會整列消失。
  const ld = payDateStr(m.leave_date);
  return /^\d{4}-\d{2}-\d{2}$/.test(ld) && ld.slice(0, 7) >= String(ym);
}
/** 這個月有沒有任何時數、支援、請假、自訂加扣、獎金、特休折算（att＝送進 payCalcOne 的那一包；ym 有帶才看特休折算）。
 *  在職天數 0 的人要有其中一項才產生列；支援欄壞掉（supportError）也當成有資料，不讓它無聲消失。 */
function payMonthActivity_(att, supportError, ym) {
  att = att || {};
  if (supportError) return true;
  // 這個月剛好是特休折算月、而且有時數可折 → 照修改前產生列，那筆折算不消失（條件同 payCalcOne 發 annual_payout 的那一行）
  if (ym && att.annual && att.annual.payout_ym === String(ym)
      && payNum(att.annual.payout_h != null ? att.annual.payout_h : att.annual.left_h) > 0) return true;
  if (payNum(att.hours) || payNum(att.extra_ot) || payNum(att.holiday_h)) return true;
  if ((att.support || []).some(function (x) { return x && (payNum(x.hours) || payNum(x.amount)); })) return true;
  if (['personal_h', 'sick_h', 'menstrual_h', 'disaster_h', 'annual_h'].some(function (k) { return payNum(att[k]); })) return true;
  const lv = att.leaves || {};
  if (Object.keys(lv).some(function (k) { return payNum(lv[k]); })) return true;
  if (payNum(att.custom_add_amt) || payNum(att.custom_ded_amt)) return true;
  if ((att.custom_add_more || []).some(function (x) { return x && payNum(x.amt); })) return true;
  if ((att.bonuses || []).some(function (b) { return b && payNum(b.amount); })) return true;
  return false;
}
/** 主檔已停用、離職日不在這個月、這個月卻有核定時數或手動工時的人：不進薪資，只回清單讓畫面提醒。
 *  inputs＝payInputsBase 的結果（打卡歸集＋手動工時）。只放 emp_id、name、hours。
 *  runRows＝這個月的月結列（草稿或鎖定都算）：月結裡已經有這個人的列＝當時有算進薪資 → 不列入提醒。 */
function payNotInPayroll_(masterAll, st, ym, inputs, runRows) {
  const out = [], inRun = {};
  (runRows || []).forEach(function (r) { if (r) inRun[String(r.emp_id)] = true; });
  (masterAll || []).forEach(function (m) {
    if (payStore(m.store) !== st || payInRoster_(m, st, ym)) return;
    if (inRun[String(m.emp_id)]) return;
    const h = payR2(payNum(((inputs || {})[String(m.emp_id)] || {}).hours));
    if (h > 0) out.push({ emp_id: String(m.emp_id), name: String(m.name || ''), hours: h });
  });
  return out;
}
/** 這個月在職天數 0（到職日在月底之後／離職日在月初之前）卻有一列薪資的人：照舊算，只回清單讓畫面提醒。
 *  rows＝這個月的結果列（剛算好的 results 或月結還原的列都可以）。只放 emp_id、name、hours（核定時數）。 */
function payZeroRatioRows_(masterAll, st, ym, rows) {
  const by = {};
  (masterAll || []).forEach(function (m) { if (payStore(m.store) === st) by[String(m.emp_id)] = m; });
  const out = [];
  (rows || []).forEach(function (r) {
    const m = r ? by[String(r.emp_id)] : null;
    if (!m || payRatio(m, ym) > 0) return;
    out.push({ emp_id: String(m.emp_id), name: String(m.name || ''), hours: payR2(payNum(r.total_hours)) });
  });
  return out;
}

/* 正職月中到職／離職改用「固定 30 天」折算金額（Eason 2026-11-10：正職同仁都用 30 天算，與會計 SD 同口徑）。
 * 金額比例＝在職天數 ÷30（上限 1；整月在職＝1），底薪、全勤、職能／夜間／店長津貼、勞保、宿舍、公司負擔都用它。
 * 基本工時（不足／加班判斷）照舊用實際天數比例。計時同仁不變。之前月份照舊（實際天數）。 */
var PAY_RATIO30_FROM = '2026-10';
function payRatio30(e, ym) {
  const P = payRatio(e, ym);
  if (P >= 1 || P <= 0) return P;
  return Math.min(1, payR2(P * payDaysIn(ym)) / 30);
}

/** 參數取值：未設定（欄位不存在／空白）才用預設；**0 是合法值**（例：某店不給加給就填 0），
 *  所以不能用 `payNum(v) || dflt` ——那會把 0 當成沒設定。 */
function payCfgNum(cfg, key, dflt) {
  const v = (cfg || {})[key];
  return (v === undefined || v === null || String(v).trim() === '') ? dflt : payNum(v);
}

/** 一定要是正數的參數（分母、門檻、每日工時）：0、負數、空白、非數字都沒有意義，一律當成沒設定、用預設值
 *  （薪酬挑錯第 3 項，Eason 2026-11-11 確認）。畫面上把欄位清空會存成 0：每日工時 0 → 整個月都算加班、
 *  事假分母 0 → 實付 NaN、遲到分母 0 → 扣款無限大、餐費門檻 0 → 整天請假也算一天。
 *  ⚠ 金額欄（每日倒扣、滿勤加給…）的 0 是合法值，那些照舊用 payCfgNum，不走這支。
 *  ⚠ 鍵的清單與 handlePayrollConfigSet 裡擋存檔的那份、payroll.html 的 CFG_POS 是同一組，要改三處一起改。 */
var PAY_CFG_POS_DEFAULT = { daily_hours: 8, leave_div_days: 30, leave_div_hours: 8,
  late_div_days: 30, late_div_hours: 8, meal_min_hours: 6 };
function payCfgPos_(cfg, key) {
  const v = (cfg || {})[key], d = PAY_CFG_POS_DEFAULT[key];
  if (v === undefined || v === null || typeof v === 'boolean') return d;
  const x = Number(String(v).trim());
  return (isFinite(x) && x > 0) ? x : d;
}

/** 計時「年資加給」：任職滿指定月數「之後的次月」起，時薪 +N。
 *  例（預設 6 個月／+10）：到職 6/5 → 12/5 滿半年 → 隔年 1 月起（該月 1 號晚於滿期日才算）。
 *  ⚠ 2026-08-24 起金額與年資門檻改為門市可覆寫參數（pt_tenure_plus／pt_tenure_months），
 *    不再寫死——央廚等門市的加給規則可能與光復不同。cfg 沒帶＝用預設，行為與改版前相同。 */
function payTenurePlus(e, ym, cfg) {
  const plus = payCfgNum(cfg, 'pt_tenure_plus', 10);
  /* ⚠ 門檻 0／負數／非數字一律視為「沒設定」→ 用預設 6（2026-08-24 實際踩到）。
     金額欄的 0 是合法值（某店不給加給），但**門檻的 0 沒有合理語意**——
     「到職當天就算年資已滿」等於直接調高基本時薪，不是年資加給。
     而設定頁的欄位一旦被清空，n('') 就是 0，存進去之後全體計時同仁會被誤加 10 元
     （光復的 pt_tenure_months 就是這樣變成 0 的，A 君 2026-05 因此多算了年資加給）。*/
  var months = payCfgNum(cfg, 'pt_tenure_months', 6);
  if (!(months > 0)) months = 6;
  if (!plus) return 0;
  const hs = payDateStr(e.hire_date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hs)) return 0;
  const h = new Date(hs + 'T00:00:00');
  const due = payAddMonthsClamp_(h, months);   // 月底到職不溢位（8/31 到職＋6 個月＝2/28；原本溢位成 3/3、晚一個月才加，2026-11-04 對抗驗證）
  const monthStart = new Date(ym + '-01T00:00:00');
  return monthStart > due ? plus : 0;
}

/* ═══════════════════ 補休：每月加減結算（2026-11-01 Eason 改制，取代 2026-10-09 的存入＋6 個月到期）═══════════════════
 * ①只有正職能請補休 ②每人每月一本帳：本月核准的加班申請時數是正的、本月的補休時數是負的，相減＝補休帳
 *   （不跨月、沒有到期）。所有核准的加班都算，加班申請不再分「加班費／換補休」。
 * ③可以先休後補、不設上限（LINE、值班核定頁、營運系統都不擋餘額）；補休帳是負的：
 *   每月 20、25 號檢查通知（通知匣＋該店值班主管），**有負數就不能鎖定本月**（不自動扣）。
 * ④薪資：補休不再算成出勤時數（不抵不足），月底淨加班照加班費率發——休掉的補休直接從加班時數裡扣。
 *   PAY_COMP_MONTHLY_FROM 以前的月份照舊算法（那時沒有補休，留著只是保險）。
 * 補休時數＝每天取「leave 分頁假別補休的時數」與「審核中／已核准的補休申請時數」較大者（核定進 leave 之後不重算）。
 * ⚠ 放在 payR0～Handlers 之間：純函式，測試與 payroll_mock.js 會切這一段。 */
var PAY_COMP_CODE = 'comp';
var PAY_COMP_NAME = '補休';
var PAY_COMP_MONTHLY_FROM = '2026-10';
/* 補休帳的加班時數和薪資同一套（Eason 2026-11-10）：加班日是休息日只算前 2 小時、例假與國定假日不算（2026-11 起；之前月份照舊全算） */
var PAY_COMP_OTKIND_FROM = '2026-11';
/* 補休抵加班也算支援店帳號的補休（2026-12-01 主管定案「加班費不分主店與支援，11月開始」；10 月以前「不理會」）。起算月閘門就這一個值：
 *   handlePayrollCalc 只在 ≥ 這個月才讀支援店帳號的補休（payCompXotH_）；payCalcOne 只在 ≥ 這個月才把它加進 comp_h、才寫 ot_info.comp_xerr（鎖月與重算比對只看這個旗標）。
 *   抵的規則照本店（主管 2026-12-01「都照本店做法」）：payOtDailySum 的順序與限制一行沒動，抵不掉的照舊記 comp_over_h、擋鎖月；計時不抵。 */
var PAY_COMP_XOT_FROM = '2026-11';
function payCompXotOn_(ym) { return String(ym || '') >= PAY_COMP_XOT_FROM; }
/** 這種假是不是補休（假別表沒有這列時，程式內建也認得「補休」二字） */
function payIsCompType(t) { return !!t && (String(t.code) === PAY_COMP_CODE || String(t.name).trim() === PAY_COMP_NAME); }
/** 這家店適不適用補休：全部門市都適用（2026-11-14 Eason「墨竹亭一起開放」，取代出勤規範 4-6 墨竹亭不適用）。
 *  留著這支是給假別下拉（payroll_leave_options）與 LINE 申請頁（LineHub）共用的開關；之後要再關掉某家店改這裡。 */
function payCompStoreOn_(store) { return true; }
/** 墨竹亭補休從哪個月的薪資起抵加班（之前月份照舊：墨竹亭補休不抵加班、全部算抵不掉；10 月以前數字不變） */
var PAY_MZT_COMP_FROM = '2026-11';
/** 程式內建的補休假別（Eason 還沒在 payroll_leave_type 加這列時用）：全薪、不扣全勤；時數不抵不足（從當月加班扣）。 */
function payCompDefaultType() {
  return { code: PAY_COMP_CODE, name: PAY_COMP_NAME, pay_ratio: 1, count_absent: false, offset_shortfall: false,
           cap_days: null, cap_basis: '', over_ratio: 0, merge_into: '', cap_per_month: null,
           tenure_months: null, under_ratio: 0, min_unit: 'hour', window_before: null, window_days: null, window_max: null,
           attend_effect: '', count_meal_day: true, sort: 9990,
           note: '補休：用當月核准的加班抵（每月加減結算，不跨月）；全薪、不扣全勤，時數不抵不足（程式內建）' };
}
/* ══ 曠職（2026-11-26 主管定案；合約 docs/kuangzhi/contract.md 第 7、8 節）══
 * 生效日開關在 Code.gs kzFrom_()（指令碼屬性 KUANGZHI_FROM；沒設／壞值＝關＝這一段全部不作用，跟改之前逐字相同）。
 * 開著時：假別表沒有曠職列就補內建列（仿補休）；績效走假別設定的「對全勤」（內建＝整筆歸零，名稱「績效獎金（當月有曠職）」）；
 * 扣款只走 payKzDeduct_（一般假別的「時數 × 扣款時薪 ×（1 − 給薪比例）」不套到曠職）。 */
var PAY_KZ_CODE = 'absent';
var PAY_KZ_NAME = '曠職';
// 第 6 題主管定案（2026-11-26）：「第六題，使用全薪÷ 30 × 曠職天數」＋兩點「都照建議」：
//   全薪＝跟事假扣款時薪同一組（底薪＋職能＋夜間＋店長加給＋績效上限，payLeaveFullPay_）；半天班按班表時數比例（8 小時 1 天、4 小時 0.5 天）。
//   既有做法：金額最後一步四捨五入到元、月中到職不折算。計時（全薪 0）＝金額 0（6-4）；不連帶扣例假休息日（6-3）。
var PAY_KZ_DAY_DIV = 30;                       // 全薪 ÷ 30（主管原話）
var PAY_KZ_LABEL = '曠職(無薪) {N}天';         // 薪資單扣款列名稱（逐句表句 21 的 H 換成天；大腦正在請主管確認，要改只改這裡）
var PAY_KZ_NOTE = '曠職：主管在核定頁認定的無故缺勤。只能由「認定曠職」按鈕產生，一般假別下拉與同仁請假單都選不到。';   // 句 23
var PAY_KZ_LATE_STORES_RE_ = /^MZT(RG|WX)$/i;   // 瑞光、文心：2027-01-01 前不算疑似（第 3-6 題；同 Code.gs KZ_LATE_STORES_RE_）
var PAY_KZ_LATE_STORES_FROM_ = '2027-01-01';
/** 生效日（Code.gs kzFrom_；薪資測試只抽 Payroll 一段時沒有那支 → 當成關） */
function payKzFrom_() { try { return typeof kzFrom_ === 'function' ? kzFrom_() : null; } catch (e) { return null; } }
/** 這個月有沒有 ≥ 生效日的日子 */
function payKzMonth_(ym, from) { return !!from && /^\d{4}-\d{2}$/.test(String(ym || '')) && String(ym) >= String(from).slice(0, 7); }
function payIsKzType(t) { return !!t && (String(t.code) === PAY_KZ_CODE || String(t.name == null ? '' : t.name).trim() === PAY_KZ_NAME); }
function payKzDefaultType() {
  return { code: PAY_KZ_CODE, name: PAY_KZ_NAME, pay_ratio: 0, count_absent: true, offset_shortfall: false,
           cap_days: null, cap_basis: '', over_ratio: 0, merge_into: '', cap_per_month: null,
           tenure_months: null, under_ratio: 0, min_unit: 'hour', window_before: null, window_days: null, window_max: null,
           attend_effect: 'void',      // 第 7 題 C：當月有曠職，績效獎金整筆歸零（各店可在假別設定改）
           count_meal_day: true, sort: 9980, note: PAY_KZ_NOTE };
}
/** 曠職假別鎖（2026-11-28 主管定案外部審查擋項 2 選 B）：開關開著時，假別設定不能把「曠職」改名、停用、刪除，也不能存成讓認定的曠職歸集不到的樣子。
 *  字集中在這裡（暫用，主管確認中；之後只換這一行）。 */
var PAY_KZ_TYPE_LOCK_MSG = '「曠職」是系統認定曠職用的假別，不能改名、停用或刪除。';
/** 名稱比對用的正規化：全形半形統一（NFKC）、拿掉所有空白（含全形空白）。只給曠職假別鎖判斷「是不是叫曠職」用。 */
function payKzNm_(v) { let x = String(v == null ? '' : v); try { x = x.normalize('NFKC'); } catch (e) { /* 舊環境沒有 normalize：只去空白 */ } return x.replace(/\s+/g, ''); }
/** 這家店（store）生效清單裡的曠職類列（代碼 absent，或名稱正規化後是曠職），只看會影響歸集與全勤的內容。比對「這次存檔有沒有動到曠職類列」用。 */
function payKzRowsOf_(rows, store) {
  return payLeaveTypes(store, rows || []).filter(function (x) { return String(x.code) === PAY_KZ_CODE || payKzNm_(x.name) === PAY_KZ_NAME; });
}
/** 這份假別表（rows＝payroll_leave_type 全部列）在這家店（store）開關開著時合不合規：
 *  生效清單裡「名稱正規化後是曠職」的列恰好一列、而且就是代碼 absent 那列（表上沒有曠職列時＝內建列，也是 absent），
 *  沒有「代碼 absent、名稱不是曠職」的別名列，而且 payLeaveCode('曠職') 對到的就是它（認定寫的曠職歸集到它、全勤照它）。只讀、不寫。 */
function payKzTypeOk_(rows, store) {
  const list = payLeaveTypes(store, rows || []);
  const named = list.filter(function (x) { return payKzNm_(x.name) === PAY_KZ_NAME; });
  if (named.length !== 1 || String(named[0].code) !== PAY_KZ_CODE || String(named[0].name).trim() !== PAY_KZ_NAME) return false;
  // 外部審查第二輪 B：曠職列只能調「對全勤」（attend_effect／count_absent）；會讓曠職影響別的假別或金額的欄位要是預設值：
  //   併入（merge_into）空白、可抵不足（offset_shortfall）不勾、算餐費日（count_meal_day）不關。給薪比例、額度、年資、期限等欄位計算端本來就不看（曠職不走一般假別扣款）。
  if (String(named[0].merge_into || '').trim() !== '' || named[0].offset_shortfall === true || named[0].count_meal_day === false) return false;
  if (list.some(function (x) { return String(x.code) === PAY_KZ_CODE && String(x.name).trim() !== PAY_KZ_NAME; })) return false;
  return payLeaveCode(PAY_KZ_NAME, list) === PAY_KZ_CODE;
}
/** 存假別設定前的曠職鎖（開關開著才檢查；關＝回 null，跟主線一樣）：
 *  ①這次存的範圍（st）原本有的「代碼 absent」列（含停用的），存了之後要還在、名稱「曠職」、啟用——擋改名、停用、刪除。
 *    其他代碼卻叫曠職的列不保護（它們本來就不合規；改掉名字＝修好，歸集回到 absent 那列或內建列）；
 *  ②受影響的每家店（st 有值＝那家；空白＝集團共用，所有門市＋預設店）：這次存檔動到了那家的曠職類列（payKzRowsOf_ 前後不同）→ 存完那家必須合規（payKzTypeOk_）。
 *     擋：把別的假別改名叫曠職、新增一列叫曠職但代碼不同、新增代碼 absent 的別名、讓歸集或全勤改由別列決定。
 *     原本就不合規的店（開開關前就兩列同名、改名或停用）：這次沒動到曠職類列＝照存（合法的一般存檔不會被擋死）；動到了就要一次改到合規。
 *  那種既有不合規的店靠上線前檢查 tools/kuangzhi-type-check.py 先改好。 */
function payKzTypeLockCheck_(oldRows, newRows, st) {
  if (!payKzFrom_()) return null;
  const inScope = function (r) { return String(r.store || '').trim() === st; };
  const deny = { ok: false, error: 'kz_type_locked', message: PAY_KZ_TYPE_LOCK_MSG };
  const olds = (oldRows || []).filter(function (r) { return inScope(r) && String(r.code || '').trim() === PAY_KZ_CODE; });
  for (let i = 0; i < olds.length; i++) {
    const code = String(olds[i].code).trim();
    const hit = (newRows || []).filter(function (r) { return inScope(r) && String(r.code || '').trim() === code; })[0];
    if (!hit || String(hit.name || '').trim() !== PAY_KZ_NAME || (payBool(hit.active) === false && String(hit.active).trim() !== '')) return deny;
  }
  let stores = [st];
  if (!st) { stores = ['']; try { payRead('store').forEach(function (x) { const c = String(x.code || '').trim(); if (c && stores.indexOf(c) < 0) stores.push(c); }); } catch (e) { /* 讀不到門市表：只看預設店 */ } }
  for (let j = 0; j < stores.length; j++) {
    const touched = JSON.stringify(payKzRowsOf_(oldRows, stores[j])) !== JSON.stringify(payKzRowsOf_(newRows, stores[j]));
    if (touched && !payKzTypeOk_(newRows, stores[j])) return deny;
  }
  return null;
}
/** 開關開著、表上（含停用列）沒有曠職列 → 補內建列（排最後）。開關關＝原樣 */
function payWithKzType(list, seen) {
  if (!payKzFrom_() || seen || list.some(payIsKzType)) return list;
  return list.concat([payKzDefaultType()]);
}
/** 曠職天數：每個曠職日「班表時數 ÷ 每日基本工時（參數 daily_hours，預設 8）」、單日最多 1 天，當月加總。 */
function payKzDays_(days, cfg) {
  const dh = payCfgPos_(cfg, 'daily_hours');
  return (days || []).reduce(function (t, x) { return t + Math.min(1, Math.max(0, payNum(x && x.h)) / dh); }, 0);
}
/** 曠職扣多少——唯一的計算處（合約第 7 節）。e＝薪資主檔一人；days＝[{date, h}] 認定的曠職日與各自的班表時數；回扣款列陣列。
 *  扣款＝全薪 ÷ 30 × 曠職天數，最後一步才四捨五入到元（不先把每天的金額取整）。全薪不因月中到職折算；計時全薪 0 → 照印一列 $0。 */
function payKzDeduct_(e, ym, days, cfg) {
  if (!days || !days.length) return [];
  const n = payKzDays_(days, cfg), full = payLeaveFullPay_(e);
  const shown = Math.round(n * 10) / 10;   // 名稱顯示到小數一位、整數不帶小數點
  return [{ item_key: 'absent_deduct', item_label: PAY_KZ_LABEL.replace('{N}', String(shown)), qty: payR2(n), rate: payR2(full / PAY_KZ_DAY_DIV),
            amount: payRoundLast_(full / PAY_KZ_DAY_DIV * n) }];
}
/** 上線檢查（tools/kuangzhi-release-check.js 叫）：回還沒解決的問題陣列（空＝可以上線）。佔位旗標已拿掉；舊版（還有旗標）一律不過 */
function payKzReleaseProblems_() {
  const out = [];
  if (typeof KUANGZHI_DEDUCT_PENDING !== 'undefined') out.push('曠職扣款還有「待主管確認」佔位旗標（Payroll.gs KUANGZHI_DEDUCT_PENDING）');
  if (typeof payLeaveFullPay_ !== 'function') out.push('找不到全薪基數 payLeaveFullPay_');
  return out;
}
/** 疑似曠職沒處理擋鎖月（第 8 題 A）：先用獨立開關包住、預設不擋只提醒（2026-11-26 大腦：等合約 v1.2 排除名單兩端做完再開）。
 *  光復指令碼屬性 KUANGZHI_LOCK_BLOCK＝on 才擋；沒設、空白、其他值＝不擋（鎖定與草稿比對跟主線相同）。 */
function payKzLockBlockOn_() {
  try { return String(PropertiesService.getScriptProperties().getProperty('KUANGZHI_LOCK_BLOCK') || '').trim().toLowerCase() === 'on'; } catch (e) { return false; }
}

/** 某人某月的補休帳（純計算）：ots＝[{date,h}] 本月核准加班；leaves＝[{date,h}] leave 分頁補休；reqs＝[{date,h}] 審核中／已核准補休申請。
 *  回 {ot_h, used_h, balance_h}（balance 可為負）。 */
function payCompMonthCalc(ots, leaves, reqs, kinds) {
  const sumBy = function (xs) {
    const m = {};
    (xs || []).forEach(function (x) { const h = payNum(x.h); if (h > 0) m[String(x.date)] = payR2((m[String(x.date)] || 0) + h); });
    return m;
  };
  const L = sumBy(leaves), R = sumBy(reqs);
  let used = 0;
  Object.keys(L).concat(Object.keys(R)).filter(function (d, i, a) { return a.indexOf(d) === i; })
    .forEach(function (d) { used = payR2(used + Math.max(L[d] || 0, R[d] || 0)); });
  let ot = payR2((ots || []).reduce(function (a, x) { return a + Math.max(0, payNum(x.h)); }, 0));
  if (kinds) {   // kinds＝{日期: 'H'|'R'|'HOL'|'W'|''}：同一天先合計再依日別算（H 前 2 小時、R／HOL 不算、其他全算）；沒有這天的日別＝查不到班表＝全算
    const byDay = {};
    (ots || []).forEach(function (x) { const h = Math.max(0, payNum(x.h)); if (h > 0) byDay[String(x.date)] = payR2((byDay[String(x.date)] || 0) + h); });
    ot = 0;
    Object.keys(byDay).forEach(function (d) {
      const k = kinds[d], h = byDay[d];
      ot = payR2(ot + (k === 'H' ? Math.min(h, 2) : (k === 'R' || k === 'HOL') ? 0 : h));
    });
  }
  return { ot_h: ot, used_h: used, balance_h: payR2(ot - used) };
}

/* ═══════════════════ 加班費新算法：逐日判斷（2026-11-06 Eason 定案，2026-11 薪資起）═══════════════════
 * 規格 ~/Desktop/Claude/系統/打卡/加班費新算法_規格草案_20261106.md；出勤認定清單 D1／D2／D4／D8／D9／D10／E4。
 * 每天先看排班管理發布的班表（sched_pub）那一格，再看當天核定時數（本店＋同品牌別店支援合計）：
 *   上班日（W）／請假日（L）：超過 8 小時 → 前 2 小時 ×1.34、其後 ×1.67（8 小時內月薪已含，出勤規範 4-4）
 *   休息日（H）：全部時數另給 → 前 2 小時 ×1.34、第 3–8 小時 ×1.67、第 9 小時起 ×2.67
 *   例假（R）：有上班就加發一日（月工資 ÷30）；國定假日：8 小時內加發上班時數的時薪（月工資 ÷240，出勤規範 6-3）；兩者超過 8 小時照平日加班
 *   計時：時數本來就照時薪給，只加「加成」那一段（+0.34、+0.67、+1.67、例假 +1 倍，出勤規範 4-5）；
 *         國定假日維持既有的 holiday_double（當天整天加一倍），不另加逐日加成。
 * 加班時薪＝月工資 ÷240（不取整，金額才四捨五入）；月工資＝本薪＋職能＋夜間＋店長＋小編＋績效獎金上限（原全勤上限）＋伙食費（參數 ot_meal_fixed，2026-12-02 起預設 0＝伙食津貼已取消）。
 * 正職不再有「不足時數」倒扣；整月加班合計（平日加班＋休息日出勤時數）超過 54 小時只標紅、不擋。
 * 補休（每月加減）：本月休掉的補休時數依加班日期先後扣（4-7）；可抵平日全部與休息日前 2 小時（4-6），例假、國定假日出勤不能抵（4-10）；
 *   抵不掉的時數記 comp_over_h，不能鎖定。墨竹亭 2026-11 薪資起也適用（PAY_MZT_COMP_FROM，Eason 2026-11-14；之前月份墨竹亭不抵）。
 * ⚠ 放在 payR0～Handlers 之間：純函式，測試與 payroll_mock.js 只切這一段。 */
/* 遲到／早退每分鐘費率（正職）的基數自這個月起含全勤上限（Eason 2026-11-07，全部門市）。
 * 之前月份照舊：底薪＋職能＋夜間＋店長。 */
var PAY_LATE_ATTEND_FROM = '2026-10';
/** 正職遲到／早退的月基數（分子）：底薪＋職能（＋職務）＋夜間＋店長（＋全勤上限，PAY_LATE_ATTEND_FROM 起）。 */
function payLateNumFT_(e, ym) {
  // 職務加給（job_allow，2026-12-02）比照職能：跟職能先加在一起再進基數。十進位精確相加（payDecAdd_）：1,024.07＋(−1,022.57)＝1.5、0＋0.4999999＝0.4999999（Codex 第一、二輪擋項 4／5）；職務 0 時原值不動
  return payNum(e.base) + (payNum(e.job_allow) ? payDecAdd_(payNum(e.skill_allow), payNum(e.job_allow)) : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow)
    + (String(ym) >= PAY_LATE_ATTEND_FROM ? payNum(e.attend_cap) : 0);
}
function payLateBaseFT(e, ym, cfg) {
  return payLateNumFT_(e, ym) / payCfgPos_(cfg, 'late_div_days') / payCfgPos_(cfg, 'late_div_hours') / 60;
}
/** 遲到／早退扣款金額。PAY_HALFUP_FROM（2026-12）起：先乘分鐘數、再除完整分母，最後 payRoundLast_（剛好 x.5 元進位）。
 *  正職＝基數 × 分鐘 ÷（late_div_days × late_div_hours × 60）；計時＝有效時薪 × 分鐘 ÷ 60。
 *  例：37,000 × 36 ÷ 14,400 ＝ 92.5 → 93（原本每分鐘費率連除後再乘，得 92.4999… → 92）。
 *  之前月份照舊：每分鐘費率 × 分鐘數直接 Math.round（逐位元不變）。 */
function payLateAmt_(e, ym, cfg, ft, ptWage, min) {
  if (!payHalfUpOn_(ym)) return payR0((ft ? payLateBaseFT(e, ym, cfg) : ptWage / 60) * min);
  if (!ft) return payRoundLast_(ptWage * min / 60);
  return payRoundLast_(payLateNumFT_(e, ym) * min / (payCfgPos_(cfg, 'late_div_days') * payCfgPos_(cfg, 'late_div_hours') * 60));
}
var PAY_OT_DAILY_FROM = '2026-11';
/* 出勤規範第 3 批（Eason 2026-11-08 確認），2026-11 薪資起：
 *   績效（原全勤）分兩套：小辛辣（SSL*）照舊每天扣；其他單位每日倒扣只算請假日，歸零門檻照舊（6-6、2-3、6-16）。
 *   忘刷一律同一天算 1 次（2-3）。計時滿勤、年資加給只有小辛辣有，其他店歸 0（6-4）。
 *   寫在程式不改參數表：參數沒有月份，改表會動到還沒鎖定的 10 月草稿。 */
var PAY_RULES3_FROM = '2026-11';
/* 出勤規範第 4 批（Eason 2026-11-08）：28 天週期加班 36H 黃字、46H 紅字並擋會變成加班的上班卡（4-15、4-17）；
 * 超過 8H 沒有核准的加班單不能鎖月（4-2，2026-11-11 起算）；平日出差不得報加班（5-1，只提醒）；曠職提醒（2-8）。 */
var PAY_ANNUAL_SETTLE_FROM = '2026-05';   // 薪酬系統第一個月；測試基準用來關掉
var PAY_OT_WARN_H = 36;
var PAY_OT_STOP_H = 46;
var PAY_OT_FORM_FROM = '2026-11-11';
var PAY_OT_FORM_TOL_H = 0.25;   // 同核定的 15 分鐘容差
/** 核定時段字串（10:00-14:00,17:00-21:00）拆成段，時數按長度分配到核定時數；看不懂回一段、s＝null。 */
function payOtSegs_(periods, hours, tag) {
  const h = payNum(hours), list = [];
  String(periods || '').split(',').forEach(function (p) {
    const m = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/.exec(p);
    if (!m) return;
    const s = Number(m[1]) * 60 + Number(m[2]); let e = Number(m[3]) * 60 + Number(m[4]);
    if (e <= s) e += 1440;
    list.push({ s: s, min: e - s });
  });
  const total = list.reduce(function (a, x) { return a + x.min; }, 0);
  if (!total) return [{ s: null, h: h, tag: tag }];
  return list.map(function (x) { return { s: x.s, h: h * x.min / total, tag: tag }; });
}
/** 跨店同日合計超過 8 小時的加班算哪家（2026-11-18 Eason 改，取代 11-09「做到超過 8 小時的那家」；同打卡端 Requests.gs reqFt8Split_）：
 *  不分誰先上後上，算支援單位；支援單位最多吸收它自己那天的時數，超過的留本店（原單位）。
 *  支援兩家以上：只在支援單位之間比，時數最長的那家吸收；一樣長算後上班（核定最早開始較晚）的那家。
 *  只看併進本店計薪的同一單位支援（xEntry.stores，paySameGroup_：墨竹亭↔總部、總部↔小辛辣同一單位，小辛辣↔墨竹亭不同）。
 *  回 { 日期: [{code, name, acct, home, need}] }，只列當天有支援時數的日子；need 是 0 的不列（沒超過 8 小時回空陣列）。
 *  逐日的各店時數、吸收者在 payOtCrossDays_（請款與加班單檢查共用同一份判斷）。 */
function payOtCrossNeed_(col, xEntry, legacy) {
  const out = {}, days = payOtCrossDays_(col, xEntry, legacy);
  Object.keys(days).forEach(function (d) {
    const x = days[d], res = [];
    if (x.at_home > 0) res.push({ code: '', name: '', acct: '', home: true, need: x.at_home });
    if (x.at_sup > 0) res.push({ code: x.abs.code, name: x.abs.name, acct: x.abs.acct, home: false, need: x.at_sup });
    out[d] = res;
  });
  return out;
}
/** 跨店逐日（純函式，2026-11-22 從 payOtCrossNeed_ 抽出）：{ 日期: { home_h, comb, need, sups:[{code,name,acct,h,fs}], abs（吸收的支援店，沒有＝null）, at_sup, at_home } }。
 *  吸收者：時數最長；一樣長取核定最早開始較晚（後上班）；開始也一樣（或都不知道）取門市代碼小的（Eason 2026-11-22 D7）。 */
/*  legacy＝true（r5 Codex 擋項 3）：照正式版（2026-11-22 前）的同分順序——時數、開始都一樣時取先遇到的（帶入順序），不用 D7 代碼小。
 *  只給加班單檢查的「正式版基準」用（payOtFormCheck_ 的 base），請款照 D7。 */
function payOtCrossDays_(col, xEntry, legacy) {
  const out = {}, byDay = {};
  ((xEntry && xEntry.stores) || []).forEach(function (st, i) {
    (st.days || []).forEach(function (x) {
      if (!(payNum(x.hours) > 0)) return;
      (byDay[x.date] = byDay[x.date] || []).push({ st: st, x: x, i: i });
    });
  });
  const firstStart = function (periods) {
    const m = /(\d{1,2}):(\d{2})/.exec(String(periods || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  Object.keys(byDay).forEach(function (d) {
    const homeH = payNum(((col && col.day_h) || {})[d]);
    const sups = {};      // 同一家店同一天多筆合併
    byDay[d].forEach(function (b) {
      const k = String(b.i);
      const fs = firstStart(b.x.periods);
      if (!sups[k]) sups[k] = { st: b.st, h: 0, fs: fs, i: b.i };
      sups[k].h += payNum(b.x.hours);
      if (fs !== null && (sups[k].fs === null || fs < sups[k].fs)) sups[k].fs = fs;
    });
    const list = Object.keys(sups).map(function (k) { return sups[k]; });
    const comb = homeH + list.reduce(function (a, x) { return a + x.h; }, 0);
    const need = Math.max(0, payR2(comb - 8));
    let abs = null;
    list.forEach(function (x) {
      if (!(x.h > 0)) return;
      if (!abs || x.h > abs.h + 0.005) { abs = x; return; }
      if (Math.abs(x.h - abs.h) > 0.005) return;
      if (x.fs !== null && (abs.fs === null || x.fs > abs.fs)) { abs = x; return; }   // 一樣長：後上班那家
      if (!legacy && x.fs === abs.fs && String(x.st.code || '') < String(abs.st.code || '')) abs = x;   // 開始也一樣：門市代碼小的（D7）
    });
    const atSup = abs ? payR2(Math.min(need, abs.h)) : 0, atHome = payR2(need - atSup);
    const view = function (x) { return { code: String(x.st.code || ''), name: String(x.st.name || ''), acct: x.st.acct || '', h: payR2(x.h), fs: x.fs }; };
    out[d] = { home_h: payR2(homeH), comb: payR2(comb), need: need, sups: list.map(view), abs: abs ? view(abs) : null, at_sup: atSup, at_home: atHome };
  });
  return out;
}
/** att.ot_own_h＝本店逐日核定；att.ot_forms＝{ot:{日期:已核准加班單時數}, trip:{日期:true}, trip_h:{日期:已核准出差單時數}}；
 *  att.ot_cross＝payOtCrossNeed_ 的結果、att.ot_forms_x＝{門市代碼: 該店加班單}（讀不到的店不檢查）。沒帶（舊呼叫端）＝不檢查。
 *  opt.ft（2026-11-22 Eason D5，payCalcOne 傳入；沒帶＝照舊）：跨店那天照打卡端現行要求——
 *    只有「正職、原單位班表那格是上班日 W」才照跨店拆（同 Requests.gs reqFt8_：sched_ft＝正職且那天 W）；
 *    其他（計時、休息日、例假、請假日、國定假日假、班表查不到）每家店各自算（同 reqStrictOtNeed_）：
 *    原單位那格是休息日／例假＝本店時數整天要單，其他＝本店超過 8 小時；支援店（支援帳號在支援店沒有班表）＝那家超過 8 小時。 */
function payOtFormCheck_(att, opt) {
  const out = { missing: [], trip_ot: [] };
  const own = att.ot_own_h, f = att.ot_forms;
  if (!own || !f) return out;
  const cross = att.ot_cross || {};
  const xdays = att.ot_xdays || null, d5 = !!(opt && typeof opt.ft === 'boolean' && xdays);
  /* D5 只能放寬、不能比正式版（2026-11-22 以前的規則）更嚴（Codex 2026-11-22 擋項 4：國定假日＋班表休息日 H 重疊，
     舊規則國定假日優先、新的逐店分支看原始 H，會多擋一張本店單）。所以 D5 的缺單只留「舊規則也缺」的那一筆（同日期、同店），
     時數取兩者較小。舊規則＝不帶 opt 的同一支（d5 關閉，路徑與正式版逐行相同）。 */
  // 基準側用正式版的同分順序（att.ot_cross_legacy；沒帶＝跟 ot_cross 一樣，r5 Codex 擋項 3）
  const base = d5 ? payOtFormCheck_(att.ot_cross_legacy ? Object.assign({}, att, { ot_cross: att.ot_cross_legacy }) : att) : null;
  const formOf = function (code, acct) {   // 支援店的加班單（讀不到那家＝null，不檢查）
    const fx = (att.ot_forms_x || {})[code];
    if (!fx) return null;
    return fx['id:' + acct] || fx[String(att.ot_name || '').trim()] || { ot: {} };
  };
  Object.keys(cross).sort().forEach(function (d) {
    if (d < PAY_OT_FORM_FROM) return;
    const cell = (((att.daily || {}).sched) || {})[d] || null, ct = cell ? String(cell.t || '') : '';
    if (d5 && xdays[d] && !(opt.ft && ct === 'W')) {
      const ownNeed = (ct === 'H' || ct === 'R') ? payR2(payNum(own[d])) : payR2(payNum(own[d]) - 8), ownHave = payNum(f.ot[d]);
      if (ownNeed > 0 && ownHave + PAY_OT_FORM_TOL_H < ownNeed) out.missing.push({ date: d, need: ownNeed, have: ownHave });
      xdays[d].sups.forEach(function (s) {
        const need = payR2(s.h - 8);
        if (!(need > 0)) return;
        const form = formOf(s.code, s.acct);
        if (!form) return;
        const have = payNum(form.ot[d]);
        if (have + PAY_OT_FORM_TOL_H < need) out.missing.push({ date: d, need: need, have: have, store: s.code, store_name: s.name });
      });
      return;
    }
    const kd0 = payOtKindOf((((att.daily || {}).sched) || {})[d] || null, !!((att.daily || {}).hol || {})[d]);
    const list = (kd0 === 'H' || kd0 === 'R') && !cross[d].some(function (x) { return x.home; })
      ? cross[d].concat([{ code: '', name: '', acct: '', home: true, need: 0 }]) : cross[d];   // 本店休息日、例假：本店那段整天都要單（2026-11-18 起本店可能沒有分到跨店加班）
    list.forEach(function (x) {
      if (d5 && x.home && !(payNum(own[d]) > 0)) return;   // D5：原單位那天沒上班（只在兩家以上支援店做）＝打卡端不會叫原單位開單（reqFt8_ 根本不在原單位跑）
      let form = f;
      if (!x.home) {
        const fx = (att.ot_forms_x || {})[x.code];
        if (!fx) return;
        form = fx['id:' + x.acct] || fx[String(att.ot_name || '').trim()] || { ot: {} };
      }
      const have = payNum(form.ot[d]);
      const kd = payOtKindOf((((att.daily || {}).sched) || {})[d] || null, !!((att.daily || {}).hol || {})[d]);
      if (x.home && (kd === 'H' || kd === 'R')) x = Object.assign({}, x, { need: payR2(Math.max(payNum(x.need), payNum(own[d]))) });   // 本店休息日、例假：本店時數整天都要單
      if (have + PAY_OT_FORM_TOL_H < x.need) out.missing.push(x.home ? { date: d, need: x.need, have: have } : { date: d, need: x.need, have: have, store: x.code, store_name: x.name });
    });
  });
  Object.keys(own).sort().forEach(function (d) {
    if (d < PAY_OT_FORM_FROM || cross[d]) return;
    /* 休息日、例假當天出勤的時數全部要有加班單（比照考勤，Eason 2026-11-10）；上班日／國定假日照舊超過 8 小時的部分 */
    const kind = payOtKindOf((((att.daily || {}).sched) || {})[d] || null, !!((att.daily || {}).hol || {})[d]);
    const need = (kind === 'H' || kind === 'R') ? payR2(payNum(own[d])) : payR2(payNum(own[d]) - 8), have = payNum(f.ot[d]);
    if (need > 0 && have + PAY_OT_FORM_TOL_H < need) out.missing.push({ date: d, need: need, have: have });
  });
  const dl = att.daily || {};
  /* 平日出差有加班單（只提醒）：2026-11-23 主管定只在「整天出差」才提醒——出差＋本店上班合計超過 8 小時照現行算加班。
     整天出差＝當天已核准出差單時數合計＝本店核定時數（核定 0／還沒核定／沒有 trip_h＝不算整天出差）。 */
  Object.keys(f.trip).sort().forEach(function (d) {
    if (d < PAY_OT_FORM_FROM || !(payNum(f.ot[d]) > 0)) return;
    const kind = payOtKindOf((dl.sched || {})[d] || null, !!(dl.hol || {})[d]);
    const ownH = payR2(payNum(own[d])), tripH = payR2(payNum((f.trip_h || {})[d]));
    if (kind !== 'H' && kind !== 'R' && kind !== 'HOL' && ownH > 0 && tripH === ownH) out.trip_ot.push(d);
  });
  if (base) {
    const old = {}, newDates = {}, kept = {};
    base.missing.forEach(function (x) { old[x.date + '|' + String(x.store || '')] = x; });
    out.missing.forEach(function (x) { newDates[x.date] = true; });
    out.missing = out.missing.filter(function (x) { return old[x.date + '|' + String(x.store || '')]; }).map(function (x) {
      const o = old[x.date + '|' + String(x.store || '')];
      kept[x.date] = true;
      return payNum(o.need) < payNum(x.need) ? o : x;
    });
    /* r5：同一天兩邊都說缺單、但缺在不同店（同分時正式版算先遇到的店、新版算代碼小的）→ 照正式版那幾筆要（不會比正式版嚴，也不會整天都不要單） */
    base.missing.forEach(function (x) { if (newDates[x.date] && !kept[x.date]) out.missing.push(x); });
    out.missing.sort(function (p1, p2) { return String(p1.date).localeCompare(String(p2.date)); });
  }
  return out;
}
/** 墨竹亭全時同仁每日出勤要滿 8 小時（含出差、請假，出勤規範 4-6）：排工作日、到昨天為止、當天有出勤或請假卻不滿 8 小時的日子。只提醒。 */
function payMztShortDays_(e, d) {
  const out = [];
  if (!/^MZT/.test(String(e.store || '')) || !d) return out;
  (d.dates || []).forEach(function (date) {
    if (d.until && date > d.until) return;
    const cell = (d.sched || {})[date];
    if (!cell || String(cell.t) !== 'W' || (d.hol || {})[date]) return;
    const total = payR2(payNum((d.day_h || {})[date]) + payNum((d.day_leave || {})[date]));
    if (total > 0 && total < 8) out.push({ date: date, h: total });
  });
  return out;
}
/** 事假＋家庭照顧假今年累計超過事假上限的天數（3-3）。事假的已用天數含家庭照顧假逾上限併入的部分，這裡只補回沒併入的那段。 */
function payPersonalOverDays_(att, cfg, ltypes) {
  const u = att.leave_usage || {}, dayH = payCfgPos_(cfg, 'daily_hours'), lv = payAttLeaves(att) || {};
  const capOf = function (c, d) { const t = (ltypes || []).filter(function (x) { return x.code === c; })[0]; return t && payNum(t.cap_days) > 0 ? payNum(t.cap_days) : d; };
  const p = payNum((u.personal || {}).used_before_days), fam = payNum((u.family || {}).used_before_days);
  const total = p + Math.min(fam, capOf('family', 7)) + (payNum(lv.personal) + payNum(lv.family)) / dayH;
  return payR2(Math.max(0, total - capOf('personal', 14)));
}
/** 非小辛辣：家庭照顧假今年累計超過上限，第 8 天起視同事假，績效整筆取消（Eason 2026-11-09 定案，2026-11 起）。回原因字句，沒有回空字串。 */
function payFamilyOverVoid_(att, e, ym, cfg, ltypes) {
  if (!payRules3On_(ym) || payIsSslStore_(e.store)) return '';
  const h = payNum((payAttLeaves(att) || {}).family);
  if (!(h > 0)) return '';
  const t = (ltypes || []).filter(function (x) { return x.code === 'family'; })[0];
  const cap = t && payNum(t.cap_days) > 0 ? payNum(t.cap_days) : 7;
  const before = payNum(((att.leave_usage || {}).family || {}).used_before_days);
  return before + h / payCfgPos_(cfg, 'daily_hours') > cap + 0.001 ? '家庭照顧假超過 ' + cap + ' 天' : '';
}
function payRules3On_(ym) { return String(ym) >= PAY_RULES3_FROM; }
function payIsSslStore_(store) { return /^SSL/.test(String(store || 'SSLGF')); }
/* ── 2026-11-17 Eason 三項更正（2026-11 薪資起）──
 * ①出差餐費（2026-12-02 拿掉，見下方 PAY_TRIP_MEAL_OFF_FROM；以下是當初的規則）：出差到六個地點（墨竹亭新竹光復、新竹金山、台北六張犁、總部、台北瑞光、台中美村）不給餐費；
 *   其他地點那天固定給 100 元（正職、計時都給；不看主檔每日餐費、不用勾餐費補助），那天不再另算餐費補助。
 *   地點看出差申請單（LINE 申請頁下拉；主管代開）。沒有申請單、主管直接核定成出差的＝不給，薪資頁列提醒。
 * ②同品牌支援門市的遲到、早退、忘刷併進績效獎金（缺勤天數、歸零門檻、計時滿勤加給同一套）。推翻 11/05、11/07「績效只看本店」。
 * ③跨店請款＝支援時數 × 支援同仁時薪（正職＝月工資÷240、計時＝當月實際時薪），在成本分類（payroll.html costTotals）。 */
var PAY_RULES4_FROM = '2026-11';
function payRules4On_(ym) { return String(ym) >= PAY_RULES4_FROM; }
/* 出差餐費拿掉（Eason 2026-12-02）：這個月份起不再產生出差餐費（trip_meal）、不再列「出差沒有申請單、沒給出差餐費」提醒、
 * 也不再讀出差申請單的地點；原本「其他地點那天改領出差餐費、不算餐費補助」一併取消＝那天回到一般餐費補助規則
 * （打卡時數 − 出差時數滿門檻才算一天，跟六個地點、跟 2026-10 以前相同）。
 * 出差餐費本來就只在 PAY_RULES4_FROM（2026-11）起才有，兩個都是 2026-11＝任何月份都不會產生；2026-10 以前結果不變。
 * 要恢復：把這個月份改晚（例 '9999-12'）。payCollect 會被測試單獨抽出來跑，那裡就地判斷（沒有這個常數＝當成 2026-11）。 */
var PAY_TRIP_MEAL_OFF_FROM = '2026-11';
function payTripMealOn_(ym) { return payRules4On_(ym) && String(ym) < PAY_TRIP_MEAL_OFF_FROM; }
var PAY_TRIP_MEAL_AMT = 100;
var PAY_TRIP_NOMEAL_KEYS = ['光復', '金山', '六張犁', '瑞光', '美村', '總部'];
/** 出差地點是不是「不給餐費」的六個地點。下拉選項是「總部辦公室／新竹光復／新竹金山／台北六張犁／台北瑞光／台中美村」；
 *  舊的自由填文字（主管代開）用關鍵字比對，寧可不給也不多給。 */
function payTripNoMealPlace_(place) {
  const t = String(place == null ? '' : place).replace(/[\s\u3000]/g, '');
  if (!t) return true;
  return PAY_TRIP_NOMEAL_KEYS.some(function (k) { return t.indexOf(k) !== -1; });
}
/** 出差申請單上的地點（Requests.gs reqTripReason_ 的格式「地點：X；事由：Y」）。這支會被測試單獨抽出來跑，不依賴 Requests.gs。 */
function payTripPlaceOf_(reason) {
  const m = /^地點：(.*?)；事由：/.exec(String(reason == null ? '' : reason));
  return m ? m[1] : '';
}
/** 支援門市併進績效（②）：entry＝paySupportAutoCore_ 的 byEmp[本人]；c＝本店歸集值（abs_dates／forget_dates）；
 *  leaveOnly＝這家店每日倒扣只算請假日（非小辛辣）。同一天本店已算過的不重複算。
 *  回 { deduct_days, forget_day, forget_punch }（都是「要另外加上去」的量；分鐘沿用 payXsupLateEarly_）。 */
function payXsupPerf_(entry, c, leaveOnly) {
  const o = { deduct_days: 0, forget_day: 0, forget_punch: 0 };
  const abs = {}, fd = {};
  ((c && c.abs_dates) || []).forEach(function (d) { abs[d] = true; });
  ((c && c.forget_dates) || []).forEach(function (d) { fd[d] = true; });
  ((entry && entry.stores) || []).forEach(function (s) {
    (s.abs_dates || []).forEach(function (d) { if (!abs[d]) { abs[d] = true; if (!leaveOnly) o.deduct_days++; } });
    (s.forget_dates || []).forEach(function (d) { if (!fd[d]) { fd[d] = true; o.forget_day++; } });
    o.forget_punch += payNum(s.forget_cards);
  });
  return o;
}
/** 績效判斷用的出勤值＝本店＋同品牌支援門市（②）。只給 payAttendVoid／績效倒扣／計時滿勤加給用；遲到早退扣款另有自己的加總。 */
function payPerfAtt_(att, ym) {
  if (!payRules4On_(ym)) return att;
  const x = {};
  Object.keys(att).forEach(function (k) { x[k] = att[k]; });
  x.late_min = payNum(att.late_min) + payNum(att.xsup_late_min);
  x.early_min = payNum(att.early_min) + payNum(att.xsup_early_min);
  x.forget_day = payNum(att.forget_day) + payNum(att.xsup_forget_day);
  x.forget_punch = payNum(att.forget_punch) + payNum(att.xsup_forget_punch);
  x.deduct_days = payNum(att.deduct_days) + payNum(att.xsup_deduct_days);
  return x;
}
function payPerfLeaveOnly_(store, ym, cfg) {
  return String((cfg || {}).attend_deduct_basis || 'all') === 'leave' || (payRules3On_(ym) && !payIsSslStore_(store));
}
function payRules3Cfg_(cfg, store, ym) {
  if (!payRules3On_(ym)) return cfg;
  const o = Object.assign({}, cfg, { attend_forget_unit: 'day' });
  if (!payIsSslStore_(store)) { o.pt_attend_plus = 0; o.pt_tenure_plus = 0; }
  return o;
}
var PAY_OT_MEAL_FIXED = 0;           // 伙食費（算進月工資）：2026-11-06 原訂固定 2,000，2026-12-02 Eason 取消＝0。參數表 ot_meal_fixed 有填照填的算，空白才用這個預設
var PAY_OT_DIV = 240;                // 加班時薪分母
var PAY_OT_DAY_DIV = 30;             // 一日工資分母（例假／國定假日加發一日、特休未休折算）
var PAY_OT_MONTH_CAP = 54;           // 每月加班上限（只標紅）
var PAY_OT_MUL_FT = { a: 1.34, b: 1.67, c: 2.67 };   // 正職加班倍率（出勤規範 4-4，取代 4/3、5/3、8/3）
var PAY_OT_MUL_PT = { a: 0.34, b: 0.67, c: 1.67 };   // 計時加成（出勤規範 4-5）
var PAY_OT_FORCE_ = false;           // 只給 payroll_ot_preview 用：試算時把新算法套到任何月份（同一個請求內，算完就關）
function payOtDailyOn(ym) { return PAY_OT_FORCE_ || String(ym || '') >= PAY_OT_DAILY_FROM; }
/* 鎖定前「用最新資料重算、和草稿比」從這個月起做（薪酬挑錯第 8 項，Eason 2026-11-11 確認）：原本跟著逐日加班只做 2026-11 起，
 * 10 月的草稿算完後主檔、打卡或規則改過也照鎖舊數字。只管 handlePayrollFinalize 那一道比對；
 * 補休抵不掉、加班單、班表、未核定四道檢查仍看 payOtDailyOn（2026-11 起）。2026-09 以前不比對。 */
var PAY_LOCK_RECHECK_FROM = '2026-10';
function payLockRecheckOn(ym) { return String(ym || '') >= PAY_LOCK_RECHECK_FROM; }
/* 鎖定前比對「已核准請假單」與 leave 分頁從這個月起做（1113 紅燈 a1，Eason 2026-11-13 選 A）。2026-10 以前的月份有手填的請假登記，不比。 */
var PAY_LEAVE_MATCH_FROM = '2026-11';
function payLeaveMatchOn(ym) { return String(ym || '') >= PAY_LEAVE_MATCH_FROM; }
/** 月工資總額（不乘在職比例：費率是職位的費率） */
function payOtMonthWage(e, cfg) {
  const meal = payCfgNum(cfg, 'ot_meal_fixed', PAY_OT_MEAL_FIXED);
  return payNum(e.base) + (payNum(e.job_allow) ? payDecAdd_(payNum(e.skill_allow), payNum(e.job_allow)) : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow) +   // 職務加給比照職能（2026-12-02）
         payNum(e.editor_allow) + payNum(e.attend_cap) + meal;
}
/* ── 選舉假逐人名單（Eason 2026-11-22 定案，payroll_hol_emp 分頁，一次選舉一份）──
 * 名單上的同仁、選舉日班表是上班日（W）→ 那天照國定假日算（正職 8 小時內加發時數 × 月工資÷240、計時當天時數再給一倍），項目名稱「選舉日出勤」。
 * 不套用：班表是休息日 H、例假 R（照原本休息日／例假算，不能讓人因為被勾選而少領）、請假 L、查不到班表；同一天已經是國定假日（以國定假日為準）。
 * 補休照國定假日（Eason 2026-11-22 00:40）：選舉日的加班不能抵補休、補休帳也不算（payOtDailySum 的 pool、payCompMonthBook／payCompPeriodBook 的 otKinds 都把套用的選舉日當國定假日）。
 *   已經拿那天加班抵掉的補休 → 補休帳變負、照現行規則擋鎖定；名單存檔時先提醒（handlePayrollHolEmpSet 的 warn）。
 * 純函式，放在引擎區段（payroll_mock.js 會一起切）。 */
var PAY_ELEC_LABEL = '選舉日出勤';
/* 生效月份（Codex 審查 S1）：存名單、正式計算、損益估算、補休帳一律同一個條件；不跟 PAY_OT_FORCE_（payroll_ot_preview 強制新算法）走。 */
var PAY_ELEC_FROM = '2026-11';
/* 計時「手填國定假日時數和打卡不同」（att.elec_hol_manual）時，去別店支援的選舉日加倍也一起停發、只提醒（Codex 第三次 B3；Eason 2026-11-22 確認）。
   ⇩ 翻轉點：改成 false＝只停本店、支援照發（回到 42b122b 的行為）。只有 payCalcOne 計時那段讀它，損益估算走同一支 payCalcOne。 */
var PAY_ELEC_MANUAL_STOPS_SUP = true;
/** 計時去別店支援的選舉日加倍「實際發的」時數（att.sup_elec 套上手填衝突停發；停發的列 hours＝0、stopped＝true、want 照舊）。
 *  payCalcOne 與跨店請款（#210 payOtCrossClaim_）都要用這一份，不要直接讀 att.sup_elec（停發的時數不可以再拿去請款）。純函式。 */
function payElecSupPaid_(att) {
  const stop = !!(att && att.elec_hol_manual) && PAY_ELEC_MANUAL_STOPS_SUP;
  return ((att && att.sup_elec) || []).map(function (x) { return stop ? Object.assign({}, x, { hours: 0, stopped: true }) : x; });
}
function payElecOn_(ym) { return String(ym || '') >= PAY_ELEC_FROM; }
/** Sheets 把文字轉成 Date 時一律用台北日期讀（Codex S3：執行環境時區不是台北時，台北 11/01 00:00 會讀成 10/31） */
function payElecYmd_(v) {
  if (v instanceof Date) return payTaipeiYmd_(v.getTime());
  return String(v == null ? '' : v).trim().slice(0, 10);
}
function payYmStr_(v) {
  if (v instanceof Date) return payTaipeiYmd_(v.getTime()).slice(0, 7);
  return String(v == null ? '' : v).trim();
}
/** 本店本月名單的列（店、月對得上、日期是該月的真實格式），保持試算表順序 */
function payElecRowsOf_(rows, ym, st) {
  return (rows || []).filter(function (r) {
    if (!r || payYmStr_(r.ym) !== String(ym) || payStore(String(r.store == null ? '' : r.store).trim()) !== st) return false;
    const d = payElecYmd_(r.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d.slice(0, 7) !== String(ym)) return false;
    const dc = payMasterDateCheck_(d);   // 2026-11-31 這種不存在的日期不算（Codex 複審 S3：不可遮掉合法日期）
    return dc.ok && dc.value === d;
  });
}
/** 本店本月名單裡、第一個日期以外的其他日期（直接編表才會有；畫面提醒用） */
function payElecOtherDates_(rows, ym, st) {
  const d0 = payElecDateOf_(rows, ym, st), out = [];
  payElecRowsOf_(rows, ym, st).forEach(function (r) { const d = payElecYmd_(r.date); if (d !== d0 && out.indexOf(d) < 0) out.push(d); });
  return out.sort();
}
/** 一店一月只認一個選舉日（Codex S3）：名單第一列的日期；直接編表多出別的日期的列不算（畫面同樣只認這一天） */
function payElecDateOf_(rows, ym, st) {
  const mine = payElecRowsOf_(rows, ym, st);
  return mine.length ? payElecYmd_(mine[0].date) : '';
}
/** 名單列 → 這位同仁這個月在這家店被勾選的選舉日（0 或 1 天）。rows＝payroll_hol_emp 全部列。 */
function payElecDates_(rows, ym, st, empId) {
  const id = String(empId == null ? '' : empId).trim();
  if (!id) return [];
  const d0 = payElecDateOf_(rows, ym, st);
  if (!d0) return [];
  return payElecRowsOf_(rows, ym, st).some(function (r) {
    return payElecYmd_(r.date) === d0 && String(r.emp_id == null ? '' : r.emp_id).trim() === id;
  }) ? [d0] : [];
}
/** 本店本月名單的指紋（Codex B1：鎖定、重算寫回前，在寫鎖內比對計算時用的名單跟現在表上的是不是同一份） */
function payElecFp_(rows, ym, st) {
  const d0 = payElecDateOf_(rows, ym, st);
  if (!d0) return '';
  return d0 + '|' + payElecRowsOf_(rows, ym, st).filter(function (r) { return payElecYmd_(r.date) === d0; })
    .map(function (r) { return String(r.emp_id == null ? '' : r.emp_id).trim(); })
    .filter(function (v, i, a) { return v && a.indexOf(v) === i; }).sort().join(',');
}
/** 現在表上的名單指紋，讀名單的條件跟 handlePayrollCalc 一樣（逐日月份＋生效月份）；沒有名單＝''。 */
function payElecFpNow_(ym, st) {
  return (payOtDailyOn(ym) && payElecOn_(ym)) ? payElecFp_(payHolEmpRows_(), ym, st) : '';
}
/** 草稿列存的名單指紋（舊草稿沒有這欄＝''）。runRows＝payroll_run 全部列。 */
function payRunElecFp_(runRows, ym, st) {
  const r = (runRows || []).filter(function (x) { return String(x.ym) === String(ym) && payStore(x.store) === st; })[0];
  return r ? String(r.elec_fp == null ? '' : r.elec_fp).trim() : '';
}
/** 草稿過期（Codex 第三次 B1）：本店本月草稿計算時用的名單 ≠ fpNow（現在的名單）。載入、匯出、鎖定共用這一條。
 *  沒有草稿、已鎖定 → false；沒有名單又是舊草稿 → '' === '' → false（跟改版前一樣）。 */
function payRunElecStale_(runRows, ym, st, fpNow) {
  const mine = (runRows || []).filter(function (x) { return String(x.ym) === String(ym) && payStore(x.store) === st; });
  if (!mine.length || String(mine[0].status) === 'final') return false;
  return payRunElecFp_(mine, ym, st) !== String(fpNow || '');
}
/** 固定長度摘要（損益快取鍵用，Codex 第三次 SHOULD-FIX：快取鍵上限 250 字元）：兩組 32 位元 FNV-1a → 16 個十六進位字元。純函式。 */
function payHash16_(s) {
  s = String(s == null ? '' : s);
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0; b = (b ^ (b >>> 15)) >>> 0;
  }
  return ('0000000' + a.toString(16)).slice(-8) + ('0000000' + b.toString(16)).slice(-8);
}
/** 被勾選的同仁有「沒有日期的手填支援」（主管 2026-11-22）：每家支援店的採計時數（support 列 hours）多於該店逐日帶入的時數 → 多出來的那段沒有日期，
 *  分不出是不是選舉日，回 [{store}] 給提醒區。只是提醒、不改金額。storeBy＝payXsupStoreBy_；xEntry＝跨店支援自動帶入（沒有＝全部算沒有日期）。純函式。 */
function payElecSupNoDate_(support, xEntry, storeBy) {
  const dated = {}, paid = {}, name = {}, order = [];
  ((xEntry && xEntry.stores) || []).forEach(function (a) {
    dated[a.code] = payR2((dated[a.code] || 0) + (a.days || []).reduce(function (t, x) { return t + payNum(x.hours); }, 0));
  });
  (support || []).forEach(function (x) {
    const k = paySupportCode_(x, storeBy || {}) || String((x && (x.store || x.code)) || '').trim();
    if (!(k in paid)) { paid[k] = 0; name[k] = String((x && (x.store || x.code)) || k); order.push(k); }
    paid[k] = payR2(paid[k] + payNum(x && x.hours));
  });
  return order.filter(function (k) { return paid[k] > (dated[k] || 0) + 0.005; }).map(function (k) { return { store: name[k] }; });
}
/** 實際套用的選舉日：班表那格是上班日 W，而且不在國定假日清單（holRaw＝payroll_holiday 的日期，調移前）。 */
function payElecApply_(dates, sched, holRaw) {
  const hol = {};
  (holRaw || []).forEach(function (d) { hol[String(d).trim()] = true; });
  return (dates || []).filter(function (d) {
    const c = (sched || {})[d];
    return !!c && String(c.t || '') === 'W' && !hol[d];
  });
}
/** 計時：本店當天核定時數加總（col.day_h），只算套用的選舉日。 */
function payElecOwnH_(col, dates) {
  return payR2((dates || []).reduce(function (t, d) { return t + payNum(((col && col.day_h) || {})[d]); }, 0));
}
/** 某一天怎麼拆：kind＝W（上班日，L 請假日同）／H（休息日）／R（例假）／HOL（國定假日）；h＝當天核定合計 */
function payOtDayBreak(kind, h) {
  h = payR2(Math.max(0, payNum(h)));
  const o = { w43: 0, w53: 0, r43: 0, r53: 0, r83: 0, day: 0 };
  if (!(h > 0)) return o;
  if (kind === 'H') {
    o.r43 = Math.min(h, 2); o.r53 = payR2(Math.min(Math.max(h - 2, 0), 6)); o.r83 = payR2(Math.max(h - 8, 0));
    return o;
  }
  const over = payR2(Math.max(h - 8, 0));
  o.w43 = Math.min(over, 2); o.w53 = payR2(over - o.w43);
  if (kind === 'R' || kind === 'HOL') o.day = 1;
  return o;
}
/** 班表一格 → kind。國定假日（薪資的節日清單，或班表「國」）優先；班表查不到回 ''。 */
function payOtKindOf(cell, isHol) {
  if (isHol || (cell && String(cell.t) === 'L' && String(cell.l || '') === '國')) return 'HOL';
  const t = cell ? String(cell.t || '') : '';
  if (t === 'H' || t === 'R') return t;
  if (t === 'W' || t === 'L') return 'W';
  return '';
}
/* ═══ 同一天有補休又有加班：補休不扣兩次（2027-01-01 主管同意改算法方向）BEGIN ═══
 * 問題：那天補休 0.25（提早走）、加班單 0.5、核定 8.25 → 原本只看核定，加班認 8.25−8＝0.25，月底再扣補休 0.25＝0；正確是 0.5−0.25＝0.25。
 * 規則（正職、上班日 W〔含請假日、班表查不到先當上班日〕、PAY_COMP_SD_FROM 薪資起）：
 *   那天的加班＝max(舊算法 max(核定−8, 0)，min(max(核定＋當天補休−8, 0)，當天已核准、沒作廢的加班單時數))；前 2 小時 1.34、其後 1.67，月底照舊從加班扣補休。
 *   絕不低於舊算法。休息日、例假、國定假日、選舉日、計時、其他假別（特休、事假…）都不動。
 * 逐日補休來源（跟 comp_h 同一批 leave 列，不另外認人）：本店＝payCollect 的 day_comp；支援店帳號＝payCompXotH_ 的 days（att.comp_xsup_day）。
 *   兩邊合計跟這次要扣的 comp_h 對不起來 → 整個人都不加回（照舊算法，寧可不加也不多給）。
 * 沒動的：28 天週期加班（ot_days，36／46 小時）照實際核定時數；補休帳、加班單缺單檢查也沒動。 */
var PAY_COMP_SD_FROM = '2026-12';
function payCompSdOn_(ym) { return String(ym || '') >= PAY_COMP_SD_FROM; }
/* 〈加班單上限〉主管 2027-01-01 定案「有加班單才補」：加回後的加班最多算到當天已核准的加班單時數。為什麼：12 月實際資料裡多數是補休多登記、沒有加班單，不是真的加班。
 *   forms＝{日期: 時數}；沒有或讀不到（null）＝0＝照舊算法。 */
function payCompSdCap_(over, forms, date) {
  return Math.min(over, Math.max(0, payNum((forms || {})[date])));
}
/** payCalcOne 用：→ { comp_sd: { days:{日期: 補休時數}, forms } }；沒有逐日補休、或合計跟 compH 對不起來 → {}（照舊算法）。 */
function payCompSdIn_(att, compH) {
  if (att.comp_xerr) return {};   // 支援門市補休沒讀全：整個人照舊算法
  const days = {}; let sum = 0;
  [(att.daily || {}).day_comp, att.comp_xsup_day].forEach(function (m) {
    Object.keys(m || {}).forEach(function (d) { const h = payNum(m[d]); if (h > 0) { days[d] = payR2((days[d] || 0) + h); sum += h; } });
  });
  if (!(sum > 0) || Math.abs(sum - payNum(compH)) > 0.005) return {};
  return { comp_sd: { days: days, forms: att.comp_sd_forms || null } };
}
/** payOtDailySum 每天呼叫一次：要加回的上班日把分段 b 換成加回後的，合計 S 一起補上差額；S.comp_sd_add＝{日期: 多認的加班時數}（有加才有）。 */
function payCompSdApply_(S, b, sd, date, kind, h) {
  const c = payNum(sd.days[date]);
  if (kind !== 'W' || !(h > 0) || !(c > 0)) return;
  const old = payR2(b.w43 + b.w53), over = payR2(payCompSdCap_(Math.max(payR2(h + c - 8), 0), sd.forms, date));
  if (!(over > old)) return;
  const nb = payOtDayBreak('W', 8 + over);
  ['w43', 'w53'].forEach(function (k) { S[k] = payR2(S[k] + nb[k] - b[k]); b[k] = nb[k]; });
  (S.comp_sd_add = S.comp_sd_add || {})[date] = payR2(over - old);
}
/** 跨店請款：加回的那幾天，吸收的時數照加回後的加班重分（規則同 payOtCrossDays_：支援單位最多吸收它自己那天的時數，其餘留本店）。沒有加回＝原樣回傳。 */
function payCompSdCross_(cross, xdays, S) {
  if (!cross || !xdays || !S || !S.comp_sd_add) return cross;
  const out = Object.assign({}, cross);
  Object.keys(S.comp_sd_add).forEach(function (d) {
    const x = xdays[d], b = S.day_break[d];
    if (!x || !b) return;
    const need = payR2(b.w43 + b.w53), sup = x.abs ? payR2(Math.min(need, x.abs.h)) : 0, home = payR2(need - sup), res = [];
    if (home > 0) res.push({ code: '', name: '', acct: '', home: true, need: home });
    if (sup > 0) res.push({ code: x.abs.code, name: x.abs.name, acct: x.abs.acct, home: false, need: sup });
    out[d] = res;
  });
  return out;
}
/** 跨店請款：加回的那天，1.34／1.67 兩段先決定取兩位的合計、1.67 段吸收差額（各自取兩位會合計多 0.01，超過支援門市自己的時數）。其他日子原值回傳。 */
function payCompSdSplit_(S, d, h43, h53) {
  if (!S || !S.comp_sd_add || !S.comp_sd_add[d]) return [h43, h53];
  const a = payR2(h43);
  return [a, payR2(payR2(h43 + h53) - a)];
}
/* ═══ 同一天有補休又有加班 END ═══ */
/** 逐日統計（純函式）。d＝{ dates:[…本月在職日…], sched:{date:cell}, day_h:{date:時數}, day_leave:{date:時數},
 *    hol:{date:true}, until:'YYYY-MM-DD'（之後的日子還沒到，不判沒來）, comp_h, extra_ot }
 *  回 { w43,w53,r43,r53,r83, rdo_days,hol_days, rdo_dates:[], missing:[], no_show:[], ot_month_h } */
function payOtDailySum(d) {
  const S = { w43: 0, w53: 0, r43: 0, r53: 0, r83: 0, rdo_days: 0, rdo_h: 0, hol_days: 0, hol_h: 0, no_show_streak: 0, ot_days: {}, rdo_dates: [], hol_dates: [], missing: [], no_show: [] };
  S.day_break = {};
  const pool = [];   // 補休可以抵的加班，依日期先後（4-6、4-7、4-10）
  let absentRun = 0;   // 連續幾個應出勤日沒來（2-8）
  (d.dates || []).forEach(function (date) {
    const cell = (d.sched || {})[date] || null;
    const isHol = !!(d.hol || {})[date];
    const kind = payOtKindOf(cell, isHol);
    const h = payNum((d.day_h || {})[date]);
    if (!cell || !String(cell.t || '')) S.missing.push(date);
    // 有排班、沒核定、沒請假：只提醒（Eason 2026-11-06：不自動扣）
    const scheduledWork = cell && (String(cell.t) === 'W' || (String(cell.t) === 'H' && cell.s));
    if (scheduledWork && !isHol && (!d.until || date <= d.until)) {
      if (!(h > 0) && !(payNum((d.day_leave || {})[date]) > 0)) { S.no_show.push(date); absentRun++; S.no_show_streak = Math.max(S.no_show_streak, absentRun); }
      else absentRun = 0;
    }
    const b = payOtDayBreak(kind || 'W', h);   // 班表查不到的日子先當上班日算（鎖定會被擋，補發布後重算）
    ['w43', 'w53', 'r43', 'r53', 'r83'].forEach(function (k) { S[k] = payR2(S[k] + b[k]); });
    { const dayOt = payR2(b.w43 + b.w53 + b.r43 + b.r53 + b.r83); if (dayOt > 0) S.ot_days[date] = dayOt; }
    if (d.comp_sd) payCompSdApply_(S, b, d.comp_sd, date, kind || 'W', h);   // 同日補休＋加班（上面 ot_days 照實際核定，不含加回）
    // 選舉假（d.elec，見 payElecApply_）：日別、補休都照國定假日（超過 8 小時的加班不能抵補休，Eason 2026-11-22 00:40）；elec 只用來把明細名稱分開
    const isElec = !!(d.elec || {})[date];
    // 逐日分段（2026-11-22 跨店請款 N4 用；不影響任何金額）：kind 空白＝班表查不到，金額照上班日算
    if (h > 0) S.day_break[date] = { kind: kind || 'W', elec: isElec, h: payR2(h), w43: b.w43, w53: b.w53, r43: b.r43, r53: b.r53, r83: b.r83 };
    if (kind === 'H') { if (b.r43 > 0) pool.push({ date: date, k: 'r43', h: b.r43 }); }
    else if (kind !== 'R' && kind !== 'HOL') {
      if (b.w43 > 0) pool.push({ date: date, k: 'w43', h: b.w43 });
      if (b.w53 > 0) pool.push({ date: date, k: 'w53', h: b.w53 });
    }
    if (b.day && kind === 'R') { S.rdo_days++; S.rdo_h = payR2((S.rdo_h || 0) + h); S.rdo_dates.push(date); }
    if (b.day && kind === 'HOL' && isElec) { S.elec_h = payR2((S.elec_h || 0) + Math.min(h, 8)); (S.elec_dates = S.elec_dates || []).push(date); }
    else if (b.day && kind === 'HOL') { S.hol_days++; S.hol_h = payR2(S.hol_h + Math.min(h, 8)); S.hol_dates.push(date); }
  });
  const extraOt = Math.max(0, payNum(d.extra_ot));
  S.w43 = payR2(S.w43 + extraOt);   // 舊的「逐日加班」手填欄：照平日前 2 小時給
  if (extraOt > 0) pool.push({ date: '9999-12-31', k: 'w43', h: extraOt });   // 手填沒有日期，排最後
  let comp = Math.max(0, payNum(d.comp_h));
  S.comp_used_h = 0;
  pool.sort(function (x, y) { return String(x.date).localeCompare(String(y.date)); });
  if (!d.comp_off) pool.forEach(function (p) {
    const x = Math.min(comp, p.h);
    S[p.k] = payR2(S[p.k] - x); comp = payR2(comp - x); S.comp_used_h = payR2(S.comp_used_h + x);
    p.left = payR2(p.h - x);
  });
  // 補休抵完每天還剩的平日加班（2026-11-18：跨店請款的加班加成只算沒被補休抵掉的）
  S.ot_left = {};
  S.r43_left = {};   // 休息日前 2 小時補休抵完還剩多少（2026-11-22 D4：跨店請款休息日加成也只算沒被補休抵掉的）
  pool.forEach(function (p) {
    if (p.k === 'r43') { S.r43_left[p.date] = payR2((S.r43_left[p.date] || 0) + (p.left === undefined ? p.h : p.left)); return; }
    if (p.k !== 'w43' && p.k !== 'w53') return;
    const o = S.ot_left[p.date] = S.ot_left[p.date] || { w43: 0, w53: 0 };
    o[p.k] = payR2(o[p.k] + (p.left === undefined ? p.h : p.left));
  });
  S.comp_over_h = comp;   // 抵不掉的補休：不能鎖定，要改成其他假別
  S.ot_month_h = payR2(S.w43 + S.w53 + S.r43 + S.r53 + S.r83);
  return S;
}
/** 跨店請款的加班加成（2026-11-18 Eason：支援單位吸收加班費，只加加成那段）：
 *  每天被支援店吸收的加班時數（att.ot_cross 的非本店列）佔當天加班的比例 × 補休抵完還剩的平日加班（1.34／1.67 兩段）。
 *  回 [{code, name, h43, h53}]（同一家店整月合計）；請款金額＝h43×0.34＋h53×0.67 再乘請款時薪（payroll.html costTotals）。 */
function payOtCrossPremium_(S, cross) {
  const by = {}, order = [];
  Object.keys(cross || {}).sort().forEach(function (d) {
    const list = cross[d] || [];
    const tot = list.reduce(function (a, x) { return a + payNum(x.need); }, 0);
    const left = (S && S.ot_left && S.ot_left[d]) || null;
    if (!(tot > 0) || !left) return;
    list.forEach(function (x) {
      if (x.home || !(payNum(x.need) > 0)) return;
      const f = payNum(x.need) / tot, k = String(x.code || x.name || '');
      if (!by[k]) { by[k] = { code: String(x.code || ''), name: String(x.name || ''), h43: 0, h53: 0 }; order.push(k); }
      const sp = payCompSdSplit_(S, d, left.w43 * f, left.w53 * f);
      by[k].h43 += sp[0]; by[k].h53 += sp[1];
    });
  });
  return order.map(function (k) { const o = by[k]; o.h43 = payR2(o.h43); o.h53 = payR2(o.h53); return o; }).filter(function (o) { return o.h43 > 0 || o.h53 > 0; });
}
/* ── 跨店請款：休息日、例假、國定假日、選舉日（2026-11-22 Eason N4、定案 D1–D4、D7）──
 * 平日：照 2026-11-18 現行（payOtCrossPremium_ 同一套：吸收那家佔當天超過 8 小時的比例 × 補休抵完剩的 1.34／1.67 時數）。
 * 休息日／例假／國定假日／選舉日（日別看本人原單位班表＋國定假日清單，同薪資 payOtKindOf）：
 *   超過 8 小時那段照平日現行吸收規則分（D3；支援單位最多吸收自己那天的時數，D1）：
 *     休息日第 9 小時起 r83、例假／國定／選舉日超過 8 的 1.34／1.67 段（這兩種本來就不能抵補休，直接取當天分段）× 吸收比例 → 吸收那家；
 *   8 小時以內照兩邊時數比例分（D3，比例怎麼算看 PAY_XCLAIM_SHARE）：
 *     休息日前 2 小時（補休抵完剩的，D4）×0.34、3–8 小時×0.67；
 *     正職：例假加發一日＝8 倍數小時、國定假日／選舉日加發＝min(當天合計, 8) 倍數小時；
 *     計時：例假＝那家當天時數×1（計時例假整天加倍）；國定假日／選舉日＝本店已發的支援加倍時數（att.sup_hol／payElecSupPaid_(att)，逐店；選舉日手填衝突停發的列 hours＝0、不請）。
 * 回 [{code, name, h43, h53, r43, r53, r83, d8, hx}]（每家整月合計、各段取兩位）；
 * 請款加成＝(h43×0.34＋h53×0.67＋r43×0.34＋r53×0.67＋r83×1.67＋d8＋hx)×請款時薪（payroll.html costTotals）。
 * ⚠ 只算請款，不碰任何人的應發扣款。 */
var PAY_XCLAIM_FROM = '2026-11';
var PAY_XCLAIM_VER = 'n4-1122';
/* D3「8 小時以內照兩邊時數比例」的比例（待 Eason 確認，集中在這裡切換）：
 *   'w8'＝各單位時數扣掉它分到的超過 8 小時那段後的比例（加總＝8；休息日原 5＋支援 5 → 支援 3/8）；
 *   'total'＝當天各單位總時數比例（休息日原 5＋支援 5 → 支援 5/10）。 */
var PAY_XCLAIM_SHARE = 'w8';
function payXclaimOn_(ym) { return String(ym || '') >= PAY_XCLAIM_FROM; }
/** 某天各單位「8 小時以內」佔比：{ _home: 比例, 門市代碼: 比例 }。x＝payOtCrossDays_ 的一天。 */
function payXclaimShare_(x, mode) {
  const out = { _home: 0 };
  const m = mode || PAY_XCLAIM_SHARE;
  if (m === 'total') {
    const tot = x.comb;
    out._home = tot > 0 ? x.home_h / tot : 0;
    x.sups.forEach(function (s) { out[s.code] = tot > 0 ? s.h / tot : 0; });
    return out;
  }
  const w = { _home: x.home_h - x.at_home };
  x.sups.forEach(function (s) { w[s.code] = s.h - (x.abs && s.code === x.abs.code ? x.at_sup : 0); });
  if (w._home < 0) {   // 原單位分到的超過 8 比它自己的時數還多（支援三家以上的極端情況）：不夠扣的按其他支援店時數比例扣
    const lack = -w._home; w._home = 0;
    const others = x.sups.filter(function (s) { return !(x.abs && s.code === x.abs.code); });
    const tot = others.reduce(function (a, s) { return a + Math.max(0, w[s.code]); }, 0);
    others.forEach(function (s) { w[s.code] = tot > 0 ? Math.max(0, w[s.code] - lack * Math.max(0, w[s.code]) / tot) : 0; });
  }
  const tot = Object.keys(w).reduce(function (a, k) { return a + Math.max(0, w[k]); }, 0);
  Object.keys(w).forEach(function (k) { out[k] = tot > 0 ? Math.max(0, w[k]) / tot : 0; });
  return out;
}
function payOtCrossClaim_(S, xdays, cross, ft, supHol, supElec, ym, mode) {
  if (!payXclaimOn_(ym)) return [];
  const by = {}, order = [];
  const acc = function (code, name) {
    const k = String(code || '');
    if (!by[k]) { by[k] = { code: k, name: String(name || ''), h43: 0, h53: 0, r43: 0, r53: 0, r83: 0, d8: 0, hx: 0 }; order.push(k); }
    return by[k];
  };
  const nameOf = {};
  Object.keys(xdays || {}).forEach(function (d) { (xdays[d].sups || []).forEach(function (s) { nameOf[s.code] = s.name; }); });
  // 平日：同 payOtCrossPremium_（逐字同一套，只是不在這裡取兩位）
  Object.keys(cross || {}).sort().forEach(function (d) {
    const list = cross[d] || [];
    const tot = list.reduce(function (a, x) { return a + payNum(x.need); }, 0);
    const left = (S && S.ot_left && S.ot_left[d]) || null;
    if (!(tot > 0) || !left) return;
    list.forEach(function (x) {
      if (x.home || !(payNum(x.need) > 0)) return;
      const f = payNum(x.need) / tot, o = acc(x.code || x.name, x.name);
      const sp = payCompSdSplit_(S, d, left.w43 * f, left.w53 * f);
      o.h43 += sp[0]; o.h53 += sp[1];
    });
  });
  // 休息日、例假、國定假日、選舉日
  Object.keys(xdays || {}).sort().forEach(function (d) {
    const x = xdays[d], b = ((S && S.day_break) || {})[d];
    if (!b || b.kind === 'W' || !x.sups.length) return;
    const fA = x.need > 0 && x.abs ? x.at_sup / x.need : 0;
    const sh = payXclaimShare_(x, mode);
    if (b.kind === 'H') {
      if (x.abs && fA > 0) acc(x.abs.code, x.abs.name).r83 += b.r83 * fA;
      const r43 = (S.r43_left && S.r43_left[d] !== undefined) ? S.r43_left[d] : b.r43;
      x.sups.forEach(function (s) { const o = acc(s.code, s.name); o.r43 += r43 * sh[s.code]; o.r53 += b.r53 * sh[s.code]; });
      return;
    }
    if (b.kind !== 'R' && b.kind !== 'HOL') return;
    if (x.abs && fA > 0) { const o = acc(x.abs.code, x.abs.name); o.h43 += b.w43 * fA; o.h53 += b.w53 * fA; }
    if (ft) {
      const unit = b.kind === 'R' ? 8 : Math.min(b.h, 8);
      x.sups.forEach(function (s) { acc(s.code, s.name).d8 += unit * sh[s.code]; });
    } else if (b.kind === 'R') {
      x.sups.forEach(function (s) { acc(s.code, s.name).hx += s.h; });
    }
  });
  // 計時國定假日、選舉日：本店已發的支援加倍（逐店時數，同薪資單「國定假日加倍（支援○○）」「選舉日出勤（支援○○）」）
  if (!ft) (supHol || []).concat(supElec || []).forEach(function (h) {
    if (!(payNum(h.hours) > 0)) return;
    acc(h.code, h.name || nameOf[h.code]).hx += payNum(h.hours);
  });
  return order.map(function (k) {
    const o = by[k];
    ['h43', 'h53', 'r43', 'r53', 'r83', 'd8', 'hx'].forEach(function (f) { o[f] = payR2(o[f]); });
    return o;
  }).filter(function (o) { return o.h43 > 0 || o.h53 > 0 || o.r43 > 0 || o.r53 > 0 || o.r83 > 0 || o.d8 > 0 || o.hx > 0; });
}
/** 逐日加班 → 薪資單明細（push 由 payCalcOne 傳入）。ft：正職給全額倍率；計時只給加成（w＝有效時薪）。 */
function payOtDailyItems(S, ft, M, w, push) {
  const R = ft ? M / PAY_OT_DIV : w;          // 一小時的「1 倍」
  const mul = ft ? PAY_OT_MUL_FT : PAY_OT_MUL_PT;
  const tag = ft ? '' : '加成';
  if (S.w43 > 0) push('ot_w43', '平日加班' + tag + '（' + mul.a + '）', S.w43, payR2(R * mul.a), S.w43 * R * mul.a);
  if (S.w53 > 0) push('ot_w53', '平日加班' + tag + '（' + mul.b + '）', S.w53, payR2(R * mul.b), S.w53 * R * mul.b);
  const restH = payR2(S.r43 + S.r53 + S.r83);
  if (restH > 0) {
    const amt = (S.r43 * mul.a + S.r53 * mul.b + S.r83 * mul.c) * R;
    push('ot_rest', '休息日出勤' + tag, restH, null, amt,
         '前2H×' + mul.a + ' ' + S.r43 + 'H、3–8H×' + mul.b + ' ' + S.r53 + 'H' + (S.r83 ? '、9H起×' + mul.c + ' ' + S.r83 + 'H' : ''));
  }
  if (ft) {
    const day = M / PAY_OT_DAY_DIV;
    if (S.rdo_days) push('ot_rdo', '例假出勤（加發一日）', S.rdo_days, payR2(day), S.rdo_days * day);
    if (S.hol_h > 0) push('ot_hol', '國定假日出勤（加發時數）', S.hol_h, payR2(R), S.hol_h * R);
    // 選舉假：金額同國定假日（8 小時內加發時數 × 月工資÷240），項目名稱獨立（Eason 2026-11-22）；item_key 沿用 ot_hol，成本分類、顯示單位不用另改
    if (S.elec_h > 0) push('ot_hol', PAY_ELEC_LABEL, S.elec_h, payR2(R), S.elec_h * R);
  } else if (S.rdo_h > 0) {
    push('ot_rdo_h', '例假出勤加倍', S.rdo_h, payR2(w), S.rdo_h * w);
  }
}
/** 加班類明細（成本分類「加班」科目、儀表板加班費占比都用這個判斷） */
function payIsOtKey(k) { return String(k) === 'overtime' || /^ot_/.test(String(k)); }

/* 正職加班「上班＋可抵扣假」口徑的生效月份（Eason 2026-10-02）。
 * 更早的月份是打卡上線前，工時從考勤機報表手動填、加班已另填在逐日加班 extra_ot，
 * 那時的 hours 不一定是純上班（有的直接填滿 184）——套新口徑會把假重複算成加班。
 * 2026-08 已發薪，Eason 決定不補回、維持舊算法 → 生效月份為 2026-09。
 * ⚠ 放在 payR0～Handlers 之間：payroll_mock.js 與測試只切這一段。 */
const PAY_OT_NET_FROM = '2026-09';
/* 兩個「太早取整」的位置改成最後才四捨五入（薪酬挑錯第 4、10 項，Eason 2026-11-11 確認）。
 *   都只從 2026-11 薪資起；2026-10 以前的月份逐欄不變（tests/round-late-annual-leave.test.js 守）。
 *   第 4 項 PAY_ANNUAL_RAW_FROM：特休未休折算金額＝時數 × 沒有取整的時薪；rate 欄照舊顯示取到小數 2 位的值。
 *   第 10 項 PAY_LEAVE_RAW_FROM：請假扣款金額＝時數 × 整數扣款時薪 ×（1 − 給薪比例），逾上限那段用 over_ratio，
 *            兩段加總後才四捨五入；rate 欄顯示沒有取整的單價（163 × 0.5 ＝ 81.5）。
 *            扣款時薪本身（整數、含全勤上限）不動——天災假、事假照現行。 */
var PAY_ANNUAL_RAW_FROM = '2026-11';
var PAY_LEAVE_RAW_FROM = '2026-11';
/** 最後一步的四捨五入。先乘後取整時，0.2 這類比例在浮點數裡會差一點點（2.5 × 163 × 0.2 算出 81.49999…），
 *  加一個遠小於 1 分錢的量再取整，剛好 .5 的才會照規則進位。 */
function payRoundLast_(v) { return Math.round(payNum(v) + 1e-9); }
/* 剛好 x.5 元照四捨五入進位、特休折算時數不先取一位（2026-12-23 全系統驗證 PAY-1，主管照推薦）。2026-12 薪資起；
 *   2026-11 以前（已發薪、已鎖定）的月份逐欄不變——解鎖重算也照舊，不會多出 1 元差額。
 *   ① 加班、例假、國定假日、選舉假加發（payOtDailyItems 那幾列）：每一列各自用 payRoundLast_ 取整（各明細分開取整的規則不變）。
 *      原本 (2×1.34＋4×1.67)×30,500÷240＝1,189.5 在浮點數裡是 1,189.4999…，Math.round 給 1,189。
 *   ② 遲到、早退按分鐘扣：月工資基數 × 分鐘數 ÷（30×8×60）先乘後除，再用 payRoundLast_（37,000×36÷14,400＝92.5 → 93）。
 *      單價欄照舊顯示每分鐘費率取兩位。
 *   ③ 特休未休折算（週年結算、離職結算兩條路）：時數用沒取整的剩餘時數（取到兩位）乘時薪；畫面的 used_h／left_h 照舊一位。
 *   改這個月份＝改一行。 */
var PAY_HALFUP_FROM = '2026-12';
function payHalfUpOn_(ym) { return String(ym) >= PAY_HALFUP_FROM; }
/** 特休未休折算金額（第 4 項）。rawRate＝沒有取整的時薪；舊月份照舊用取到 2 位的時薪乘。 */
function payAnnualPayoutAmt_(ym, hours, rawRate) {
  if (String(ym) < PAY_ANNUAL_RAW_FROM) return payR0(hours * payR2(rawRate));
  return payRoundLast_(hours * rawRate);
}
/** 請假扣款一列的金額與單價（第 10 項）。rate＝整數扣款時薪；ratio／overRatio＝上限內／逾上限的給薪比例。
 *  回 { amt, unit }：unit 是上限內那段的單價（給 rate 欄用）。 */
function payLeaveDeduct_(ym, withinH, overH, rate, ratio, overRatio) {
  // 全扣（給薪 0）與全薪的部分照現行逐段算（Eason 2026-11-11：事假、天災假照現行；只改半薪假的取整）
  const whole = function (x) { return payNum(x) === 0 || payNum(x) === 1; };
  if (String(ym) < PAY_LEAVE_RAW_FROM || (whole(ratio) && whole(overRatio))) {
    const r1 = payR0(rate * (1 - ratio)), r2 = payR0(rate * (1 - overRatio));
    return { amt: withinH * r1 + overH * r2, unit: r1 };
  }
  return { amt: payRoundLast_(withinH * rate * (1 - ratio) + overH * rate * (1 - overRatio)),
           unit: payR2(rate * (1 - ratio)) };
}

/** 請假扣款與曠職扣款共用的「全薪」：底薪＋職能＋夜間＋店長加給＋績效上限（未折算；2026-11-26 從請假扣款時薪抽出來，算式不變） */
function payLeaveFullPay_(e) {
  return payNum(e.base) + (payNum(e.job_allow) ? payDecAdd_(payNum(e.skill_allow), payNum(e.job_allow)) : payNum(e.skill_allow)) + payNum(e.night_allow) + payNum(e.mgr_allow) + payNum(e.attend_cap);
}

function payCalcOne(e, ym, att, cfg, redDays, ltypes) {
  cfg = payRules3Cfg_(cfg, e.store, ym);
  // 假別規則一律由 ltypes（payroll_leave_type）決定；不傳時退回內建預設，
  // 這樣 payroll_mock.js 只抽這支函式也算得出來，不必碰試算表。
  const LT = (ltypes && ltypes.length) ? ltypes : payLeaveTypes('');
  const LTM = {}; LT.forEach(function (t) { LTM[t.code] = t; });
  const ft = String(e.is_full_time).toLowerCase() === 'true' || e.is_full_time === true;
  const D = payDaysIn(ym), PD = payRatio(e, ym);   // PD＝實際天數比例（基本工時用）
  const P = (ft && String(ym) >= PAY_RATIO30_FROM) ? payRatio30(e, ym) : PD;   // 金額折算比例
  const earn = [], ded = [];
  function push(L, key, label, qty, rate, amt, memo) {
    const x = { item_key: key, item_label: label, qty: qty, rate: rate, amount: payR0(amt) };
    if (memo) x.memo = memo;
    L.push(x);
  }
  // 加班類每一列的金額（PAY_HALFUP_FROM 起剛好 x.5 元照規則進位；之前月份原值交給 push 的 Math.round，逐位元不變）
  const otAmt = function (a) { return payHalfUpOn_(ym) ? payRoundLast_(a) : a; };
  // 加班費新算法（2026-11 起）：有逐日資料（att.daily）才走逐日判斷；沒有的呼叫端（舊月份、單元測試）照舊
  const daily = payOtDailyOn(ym) && !!att.daily;
  const MW = payOtMonthWage(e, cfg);   // 月工資總額（加班時薪÷240、一日工資÷30 的基數）
  let otS = null;                      // 逐日統計結果（回傳給前端顯示提醒）

  let baseH = null, surplus = null, otPaid = null;
  let leaveOffsetH = null;   // 可抵不足的假合計（唯讀，只給前端「超時/不足」欄顯示用；不參與任何金額，2026-12-02）
  let ptWage = 0;   // 計時同仁的有效時薪（基本＋滿勤加給＋年資加給），遲到扣款要用
  let ptAttendInfo = null;   // 計時全勤津貼的判定結果（前端顯示時薪組成用）
  let ptElecWarn = null;     // 計時選舉日出勤沒有全額加發的原因（提醒區用；沒有就不帶）
  let ptElecSupWarn = null;  // 計時去別店支援的選舉日加倍被店級採計時數截掉（提醒區用）
  const supportH = (att.support || []).reduce(function (a, s) { return a + payNum(s.hours); }, 0);

  if (ft) {
    // 正職：加班／不足時數以「本店核定＋支援」的總時數對基本工時判斷（支援併入，用員工加班費率）
    baseH = payR2((D - redDays) * payCfgPos_(cfg, 'daily_hours') * PD);
    surplus = payR2((att.hours + supportH) - baseH);   // 純上班−基本（顯示用，不含假）
    // 可抵扣的假（假別表 offset_shortfall）。這些假另有扣款／給薪處理，在時數上視同已出勤。
    const LMAP = payAttLeaves(att);
    let paidLeave = 0;
    const compMonthly = String(ym) >= PAY_COMP_MONTHLY_FROM;
    Object.keys(LMAP).forEach(function (c) {
      const t = LTM[c];
      // 補休（2026-11-01 改制）：不算出勤時數，休掉的時數直接從當月加班扣（假別表就算勾了可抵不足也一樣）；
      // 改制前的月份照舊制（補休視同出勤），不看內建列已經改成不抵
      if (c === PAY_COMP_CODE || payIsCompType(t)) { if (!compMonthly) paidLeave += payNum(LMAP[c]); return; }
      if ((typeof payKzFrom_ === 'function' && typeof payIsKzType === 'function' && payKzFrom_() && payIsKzType(t))) return;   // 曠職（外部審查第二輪 B，2026-11-28）：開關開著時曠職時數一律不抵不足（曠職列被勾「可抵不足」也一樣；預設本來就不抵）
      if (!t || t.offset_shortfall) paidLeave += payNum(LMAP[c]);
    });
    // 淨時數＝上班＋支援＋可抵扣假 − 基本（Eason 2026-10-02 定案）：正→加班、負→不足倒扣。
    // 改版前加班只看 surplus，請假只抵不足，抵完多出來的被吃掉——當月有請假的正職，
    // 某天上 8.5H 那 0.5H 永遠拿不到加班費（A 君 2026-09 實例）。不足倒扣的結果與改版前相同。
    const netH = payR2(surplus + paidLeave);
    leaveOffsetH = payR2(paidLeave);   // 同上：只存起來給 ot_info 帶出去，下面的計算不讀它
    const otBase = String(ym) >= PAY_OT_NET_FROM ? netH : surplus;   // 生效月份前沿用舊口徑
    push(earn, 'base_salary', '底薪', null, null, payNum(e.base) * P);
    if (daily) {
      // 2026-11 起：逐日判斷，不再整月加總、也不再「不足時數」倒扣（Eason 2026-11-06）
      let compH = !compMonthly ? 0 : Object.keys(LMAP).reduce(function (t, c) {
          return t + ((c === PAY_COMP_CODE || payIsCompType(LTM[c])) ? payNum(LMAP[c]) : 0); }, 0);
      // 支援店帳號 leave 分頁的補休（handlePayrollCalc 算好放 att.comp_xsup_h，2026-11 起；沒有＝不加，跟改版前逐位元組相同）
      if (payNum(att.comp_xsup_h) > 0 && payCompXotOn_(ym)) compH = payR2(compH + payNum(att.comp_xsup_h));
      otS = payOtDailySum(Object.assign({}, att.daily, {
        comp_off: /^MZT/.test(String(e.store || '')) && String(ym) < PAY_MZT_COMP_FROM, extra_ot: att.extra_ot, comp_h: compH }, payCompSdOn_(ym) ? payCompSdIn_(att, compH) : null));
      otPaid = otS.ot_month_h;
      payOtDailyItems(otS, true, MW, 0, function (k, l, q, r, a, m) { push(earn, k, l, q, r, otAmt(a), m); });
    } else {
      otPaid = payR2((otBase > 0 ? otBase : 0) + payNum(att.extra_ot));
      if (otPaid > 0) push(earn, 'overtime', '加班', otPaid, payNum(e.ot_rate), otPaid * payNum(e.ot_rate));
      if (netH < 0) {
        const shortH = payR2(-netH);
        if (shortH > 0) push(ded, 'shortfall_hours', '不足時數', shortH, payNum(e.ot_rate), shortH * payNum(e.ot_rate));
      }
    }
    if (payNum(e.attend_cap) > 0) {
      /* 全勤獎金＝遞減式（缺勤天數 × 每日倒扣）。
       * 2026-08-23 加「門檻式歸零」：忘刷次數／遲到累計分鐘／早退累計分鐘任一達門檻，或請了
       * attend_effect='void' 的假（例：央廚／總部「有事假就沒全勤」）→ 整筆歸零。
       * ⚠ 三個門檻參數預設 0＝不啟用，assend_effect 預設留空＝沿用舊行為，
       *   所以沒設定的門市（光復）算出來與改版前完全相同。 */
      const attP = payPerfAtt_(att, ym);   // 2026-11 起含同品牌支援門市的遲到、早退、忘刷
      const voidReason = payAttendVoid(attP, cfg, ym) || payFamilyOverVoid_(att, e, ym, cfg, ltypes);
      const bonusAmt = voidReason ? 0
        : Math.max(0, payNum(e.attend_cap) * P - attP.deduct_days * payNum(cfg.attend_deduct_per_day));
      // 2026-11 起改名「績效獎金」（出勤認定清單 E1），規則不變
      push(earn, 'attend_bonus', (payOtDailyOn(ym) ? '績效獎金' : '全勤獎金') + (voidReason ? '（' + voidReason + '）' : ''), null, null, bonusAmt);
    }
    // 餐費補助（正職）：工時分頁勾選才算＝出勤天數 × 餐費補助/日（主檔 meal_allow，無預設）。按實際天數不另乘 P。
    const mealRate = payNum(e.meal_allow);
    const wd = payNum(att.work_days);
    if (payBool(att.meal_on) && mealRate > 0 && wd > 0) push(earn, 'meal_sub', '餐費補助', wd, mealRate, wd * mealRate);
  } else {
    // 計時：本店時數 × 時薪；時薪加給＝滿勤(工時分頁手動打勾)+10、年資(滿半年次月起)+10，可疊加
    // 本月時薪：工時分頁填了 wage_override 就用該月值，否則用主檔 wage（計時每月時薪可不同、又保留歷史）
    let w = payNum(att.wage_override) > 0 ? payNum(att.wage_override) : payNum(e.wage);
    const wBase = w;                         // 基本時薪（不含加給）——薪資單要單獨顯示這個
    // E1 全勤津貼（2026-08-23 改）：勾選＝有資格，**實際符不符合由系統自動偵測**
    //   （時數達門檻且缺勤 0），與餐費補助同一套「勾了才算＋自動判定」的做法。
    //   改版前是「勾了就給」，管理者要自己判斷條件；現在勾錯也不會多給。
    const ptAttend = payPtAttendCheck(payPerfAtt_(att, ym), cfg);
    w += ptAttend.plus;
    const tenPlus = payTenurePlus(e, ym, cfg);   // E2 年資加給（金額與年資門檻同樣可依門市覆寫）
    w += tenPlus;
    ptWage = w;   // 存到外層：下面的「遲到不計薪」要用同一個有效時薪，不另立標準
    ptAttendInfo = ptAttend;   // 帶到回傳值，前端要顯示「有沒有加到全勤津貼、為什麼」
    /* 薪資單要看得到時薪組成（Eason 2026-09-03）：基本時薪一列，兩個加給各一列，
       同仁才知道 225 是怎麼來的。三列的 rate 分別是基本／滿勤／年資，qty 都是同一份時數。
       ⚠ 總額必須與拆列前的「時數 × 有效時薪」**完全相同**——各列分別 payR0 會差 1 元，
          所以先算兩個加給，基本那列＝總額扣掉加給，run 的 gross 才不會因為拆列而變動。
       ⚠ holiday_double 與遲到不計薪仍用有效時薪 w，不受拆列影響。 */
    const totalWage = payR0(att.hours * w);
    const amtAttend = ptAttend.plus ? payR0(att.hours * ptAttend.plus) : 0;
    const amtTenure = tenPlus       ? payR0(att.hours * tenPlus)       : 0;
    push(earn, 'hourly_wage', '薪資（時數）', payR2(att.hours), wBase, totalWage - amtAttend - amtTenure);
    if (amtAttend) push(earn, 'pt_attend_plus', '滿勤加給', payR2(att.hours), ptAttend.plus, amtAttend);
    if (amtTenure) push(earn, 'pt_tenure_plus', '年資加給', payR2(att.hours), tenPlus,       amtTenure);
    // 國定假日出勤：計時同仁時薪雙倍（正職是給假、不另計）。
    // 時數本身已含在上面的總時數裡，這裡只補「多的那一倍」。
    const holH = payR2(Math.min(payNum(att.holiday_h), payNum(att.hours)));
    if (holH > 0) push(earn, 'holiday_double', '國定假日加倍', holH, w, otAmt(holH * w));
    if (daily) {
      // 國定假日去別店支援：別店不算這個人的薪資，由本店用支援費率補發多的那一倍（2026-11 起）
      (att.sup_hol || []).forEach(function (x) {
        const r = payNum(x.rate) || w;
        push(earn, 'holiday_double', '國定假日加倍（支援' + String(x.name || x.code || '') + '）', x.hours, r, otAmt(x.hours * r));
      });
      // 選舉假（Eason 2026-11-22）：勾選、班表上班日、當天有出勤 → 跟國定假日一樣當天時數再給一倍；item_key 沿用 holiday_double，名稱獨立
      /* 本店時數跟國定假日加倍共用當月總時數上限（國定假日先算）。手填的國定假日時數跟打卡歸集不同時（att.elec_hol_manual），
         分不出那幾小時是不是選舉日 → 不自動加發，提醒區列出來由管理者確認（Codex B3，先採不多發，規則待 Eason 定）。 */
      const elecWant = payR2(payNum(att.elec_h));
      const elecStop = !!att.elec_hol_manual;                               // 手填衝突：本店不自動發
      // 手填衝突時支援也不自動發：payElecSupPaid_ 依翻轉點 PAY_ELEC_MANUAL_STOPS_SUP 把那幾列標 stopped
      const elecH = elecStop ? 0 : payR2(Math.min(elecWant, Math.max(0, payNum(att.hours) - holH)));
      if (elecH > 0) push(earn, 'holiday_double', PAY_ELEC_LABEL, elecH, w, otAmt(elecH * w));
      let elecSupStopped = 0;   // 因手填衝突沒發的支援選舉日時數（提醒用）
      payElecSupPaid_(att).forEach(function (x) {
        if (x.stopped) { elecSupStopped = payR2(elecSupStopped + Math.max(0, payNum(x.want))); return; }
        const r = payNum(x.rate) || w;
        if (payNum(x.hours) > 0) push(earn, 'holiday_double', PAY_ELEC_LABEL + '（支援' + String(x.name || x.code || '') + '）', x.hours, r, otAmt(x.hours * r));
        if (payNum(x.want) > payNum(x.hours) + 0.005) (ptElecSupWarn = ptElecSupWarn || []).push({ store: String(x.name || x.code || ''), want: payR2(payNum(x.want)), paid: payR2(payNum(x.hours)) });
      });
      // 提醒：手填衝突時，本店＋支援（當天只在別店支援也算）有選舉日時數就提醒；否則照舊只看本店被總時數上限截掉
      if (elecStop && payR2(elecWant + elecSupStopped) > 0) ptElecWarn = { want: payR2(elecWant + elecSupStopped), paid: 0, reason: 'hol_manual' };
      else if (elecWant > 0 && elecH < elecWant) ptElecWarn = { want: elecWant, paid: elecH, reason: elecStop ? 'hol_manual' : 'cap' };
      // 2026-11 起：一天超過 8 小時、休息日、例假的加成（時數本身上面已照時薪給，這裡只加多的那段）
      otS = payOtDailySum(Object.assign({}, att.daily, { extra_ot: 0, comp_h: 0 }));
      otPaid = otS.ot_month_h;
      payOtDailyItems(otS, false, 0, w, function (k, l, q, r, a, m) { push(earn, k, l, q, r, otAmt(a), m); });
      // 計時特休（出勤認定清單 E2）：請特休的時數照有效時薪給（計時本來只按上班時數領錢）
      const ptAnnualH = payNum(payAttLeaves(att).annual);
      if (ptAnnualH > 0) push(earn, 'pt_annual', '特休（計時）', payR2(ptAnnualH), w, ptAnnualH * w);
    }
  }

  const pr = ft ? P : 1;
  if (payNum(e.skill_allow))  push(earn, 'skill_allow', '職能津貼', null, null, payNum(e.skill_allow) * pr);
  /* 職務加給（2026-12-02，主管「全部比照職能津貼」）：獨立一行、正職照在職比例折算。
     金額＝（職能＋職務）折算後取整 − 職能折算後取整：兩行加起來一定等於「職能多 X」那一行，應收、實付、損益合計逐元相同；
     各自取整的話月中到職會差 1 元。職能那一行不變；職能是 0 時就等於職務自己折算取整。 */
  if (payNum(e.job_allow))    push(earn, 'job_allow', '職務加給', null, null,
    payR0(payDecAdd_(payNum(e.skill_allow), payNum(e.job_allow)) * pr) - payR0(payNum(e.skill_allow) * pr));
  if (payNum(e.night_allow))  push(earn, 'night_allow', '夜間津貼', null, null, payNum(e.night_allow) * pr);
  if (payNum(e.mgr_allow))    push(earn, 'mgr_allow', '店長津貼', null, null, payNum(e.mgr_allow) * pr);
  if (payNum(e.editor_allow)) push(earn, 'editor_allow', '小編津貼', null, null, payNum(e.editor_allow));
  // 自訂加薪／扣款（工時分頁逐月填，名稱自訂）
  // ①出差餐費（2026-11 起，正職計時都給）：出差到六個地點以外，每天固定 100。2026-12-02 拿掉（payTripMealOn_ 一律 false）
  if (payTripMealOn_(ym) && payNum(att.trip_meal_days) > 0) push(earn, 'trip_meal', '出差餐費', payNum(att.trip_meal_days), PAY_TRIP_MEAL_AMT, payNum(att.trip_meal_days) * PAY_TRIP_MEAL_AMT);
  if (payNum(att.custom_add_amt)) push(earn, 'custom_add', String(att.custom_add_label || '自訂加薪'), null, null, payNum(att.custom_add_amt));
  // 第二筆以後（2026-10-10 Eason：同一人同月要能有多筆自訂加薪，例：8月分紅＋AI種子計畫補助）
  (att.custom_add_more || []).forEach(function (x) {
    if (x && payNum(x.amt)) push(earn, 'custom_add', String(x.label || '自訂加薪'), null, null, payNum(x.amt));
  });
  // 獎金（獎金分頁登記，逐筆併入加項；item_key 帶類型供成本分類歸科目）
  const BONUS_KEY = { sales: 'bonus_sales', perf: 'bonus_perf', project: 'bonus_project' };
  const BONUS_DEF = { sales: '業績獎金', perf: '績效獎金', project: '專案獎金' };
  (att.bonuses || []).forEach(function (b) {
    const amt = payNum(b.amount);
    if (!amt) return;
    const t = String(b.bonus_type || 'project');
    push(earn, BONUS_KEY[t] || 'bonus_project', String(b.label || BONUS_DEF[t] || '獎金'), null, null, amt);
  });

  /* 跨店支援明細：
     - 計時：支援時數 × 支援門市費率，獨立加項（留空金額＝時數×費率；填了以填的為準）。
     - 正職：支援時數已併入上面的總時數、以員工加班費率計酬，這裡不再獨立列（門市/費率仍保留於工時分頁供記錄）。 */
  if (!ft) {
    (att.support || []).forEach(function (s) {
      const h = payNum(s.hours), rt = payNum(s.rate);
      const amt = (s.amount === '' || s.amount == null) ? h * rt : payNum(s.amount);
      if (!amt && !h) return;
      push(earn, 'cross_store', '支援' + (s.store ? '－' + s.store : ''), h, rt, amt);
    });
  }

  // 請假扣款：費率用「未折算」的全額（費率是職位時薪，不因月中到職而改變）
  const rateRaw = payLeaveFullPay_(e) / payCfgPos_(cfg, 'leave_div_days') / payCfgPos_(cfg, 'leave_div_hours');
  const rate = payR0(rateRaw);
  /* 請假扣款：一律查假別表算，不再逐種假寫死。
   *   扣款率 ＝ rate ×（1 − 給薪比例）：事假 0%→全扣、病假 50%→扣一半、特休 100%→不扣。
   *   年度上限：超過 cap_days 的部分改用 over_ratio（病假逾 30 日→無薪全扣）。
   *   年資門檻：年資未達 tenure_months 者用 under_ratio（產假未滿 6 個月→減半）。
   *   att.leave_usage 帶「本月之前」已用日數，沒帶＝當作 0（單月獨立計算）。 */
  /* 特休未休完折算工資（勞基法§38，2026-08-23 加）
   * 只在「週年期屆滿前一日所在的月份」發一次；折算率用平日每小時工資額（＝下方請假費率同一條）。
   * 計時同仁沒有特休（att.annual 為 null），自然不會進來。 */
  const annualH = att.annual ? payNum(att.annual.payout_h != null ? att.annual.payout_h : att.annual.left_h) : 0;
  if (att.annual && att.annual.payout_ym === ym && annualH > 0) {
    // 折算時薪不先取整（2026-10-05 Eason：39,000÷30÷8＝162.5，不是 163）；只有最後金額四捨五入
    // 2026-11 起（出勤認定清單 E3）：正職改「月工資 ÷30 ÷每日工時」；計時＝有效時薪
    const ah = payR2(annualH);
    // 2026-11 起（薪酬挑錯第 4 項）：金額用沒有取整的時薪乘、最後才四捨五入；rate 欄照舊顯示 2 位
    const aRaw = !payOtDailyOn(ym) ? rateRaw
      : (ft ? MW / PAY_OT_DAY_DIV / payCfgPos_(cfg, 'daily_hours') : ptWage);
    push(earn, 'annual_payout', '特休未休折算', ah, payR2(aRaw), payAnnualPayoutAmt_(ym, ah, aRaw), payAnnualPayoutMemo_(att.annual.payout_ps, e.hire_date));
  }

  /* 遲到分鐘不計薪（Eason 2026-08-23 定案）
   *   正職：(底薪＋職能＋夜間＋店長＋全勤上限) ÷ 30 ÷ 8 ÷ 60 × 當月實際遲到分鐘
   *          全勤上限自 PAY_LATE_ATTEND_FROM（2026-10）起算進基數，全部門市（Eason 2026-11-07）；
   *          之前月份照舊不含（當初理由：全勤已另外因遲到被扣）。
   *   計時：有效時薪 ÷ 60 × 當月實際遲到分鐘（有效時薪＝基本時薪＋滿勤加給＋年資加給，
   *          與他實際領錢的那個時薪同一個，不另立標準）。
   *   遲到「照舊也扣全勤」是 Eason 指定的——這兩件事並存，不是二擇一。
   *   att.late_min 由 payCollect 從核定狀態字串解析（「遲到5分、早退3分」要 split('、')）。
   *   att.xsup_late_min／xsup_early_min＝同組支援門市的遲到／早退分鐘（2026-11 起有，跟著跨店支援自動帶入），
   *   用本店費率一起扣（Eason 2026-11-07）；全勤判斷只看 att.late_min，不含支援門市。 */
  const lateMin = payNum(att.late_min) + payNum(att.xsup_late_min);
  const lateFrom = String(cfg.late_deduct_from || '').trim();
  if (lateMin > 0 && payBool(cfg.late_deduct) && !(lateFrom && String(ym) < lateFrom)) {
    const lateBase = ft
      ? payLateBaseFT(e, ym, cfg)
      : ptWage / 60;
    const lateAmt = payLateAmt_(e, ym, cfg, ft, ptWage, lateMin);   // 2026-12 起先乘後除、x.5 進位（PAY_HALFUP_FROM）
    if (lateAmt > 0) push(ded, 'late_deduct', '遲到不計薪', lateMin, payR2(lateBase), lateAmt);
  }
  // 早退比照遲到按分鐘扣（出勤認定清單 B4，2026-11 起）：同一個費率、同一個開關與起始月份
  const earlyMin = payNum(att.early_min) + payNum(att.xsup_early_min);
  if (payOtDailyOn(ym) && earlyMin > 0 && payBool(cfg.late_deduct) && !(lateFrom && String(ym) < lateFrom)) {
    const earlyBase = ft
      ? payLateBaseFT(e, ym, cfg)
      : ptWage / 60;
    const earlyAmt = payLateAmt_(e, ym, cfg, ft, ptWage, earlyMin);   // 同遲到
    if (earlyAmt > 0) push(ded, 'early_deduct', '早退不計薪', earlyMin, payR2(earlyBase), earlyAmt);
  }

  const LEAVES = payAttLeaves(att);
  const dayH = payLeaveDayHours(cfg);
  const tenureM = payTenureMonths(e.hire_date, ym);
  Object.keys(LEAVES).sort().forEach(function (code) {
    const h = payNum(LEAVES[code]);
    if (!h) return;
    const t = LTM[code];
    if (!t) return;   // 對不到假別＝不扣款，與改版前的 other_h 行為相同
    if (payIsKzType(t) && payKzFrom_()) return;   // 曠職不走一般假別扣款，只走 payKzDeduct_（下面）
    let ratio = t.pay_ratio;
    if (t.tenure_months != null && tenureM != null && tenureM < t.tenure_months) ratio = t.under_ratio;
    if (code === 'menstrual' && String(ym) < PAY_MENSTRUAL_FULL_FROM) ratio = 0.5;   // 3 次內全薪從 2026-11 起，之前月份照舊半薪
    const usage = (att.leave_usage || {})[code] || {};
    const before = payNum(usage.used_before_days);
    let overH = 0;
    if (t.cap_days != null && t.cap_basis !== 'tenure') {
      const days = h / dayH;
      const within = Math.max(0, Math.min(days, t.cap_days - before));
      overH = payR2(Math.max(0, days - within) * dayH);
      /* 生理假 3 次內全薪看次數不看時數（Eason 2026-10-23、3-7）：同月多個半天，每個請假日算 1 次。
         逐筆資料和總時數對不上（手動改過時數）就維持上面的算法。 */
      const times = att.menstrual_times;
      if (code === 'menstrual' && String(ym) >= PAY_MENSTRUAL_FULL_FROM && Array.isArray(times) &&
          payR2(times.reduce(function (a, b) { return a + payNum(b); }, 0)) === payR2(h)) {
        overH = payR2(times.slice(Math.max(0, Math.ceil(t.cap_days - before))).reduce(function (a, b) { return a + payNum(b); }, 0));
      }
    }
    const withinH = payR2(h - overH);
    // 2026-11 起（薪酬挑錯第 10 項）：時數 × 整數時薪 ×（1 − 給薪比例）最後才四捨五入；之前月份照舊先把單價取整
    const LD = payLeaveDeduct_(ym, withinH, overH, rate, ratio, t.over_ratio);
    const r1 = LD.unit, amt = LD.amt;
    // 全薪假（特休、婚喪、公傷、公假…）本來就不該有扣款列。
    // ⚠ 但「該扣卻扣到 0」的必須照印——計時同仁 base=0 → rate=0 → 事假金額 0，
    //    舊版會印出「事假 8H $0」這一列，濾掉會讓計時的薪資單少一列（金額不變但看得出差別）。
    if (!amt && ratio >= 1) return;
    const label = t.name + (ratio === 0 ? '(無薪)' : '') + (overH > 0 ? '（含逾上限 ' + payR2(overH / dayH) + ' 日）' : '');
    push(ded, code + '_leave', label, h, (overH > 0 ? null : r1), amt);
  });

  // 曠職扣款（2026-11-26）：唯一計算處 payKzDeduct_；沒有曠職＝不加任何列
  if (att.kz_days && att.kz_days.length && payKzFrom_()) payKzDeduct_(e, ym, att.kz_days, cfg).forEach(function (x) { ded.push(x); });

  // 勞保與宿舍折算；健保、團保、退休金算整月。
  // ⚠ 2026-08-23 修正：規則正本「勞保、宿舍×P」不分正職計時——原本這兩行乘的是 pr（計時恆為 1），
  //   計時同仁月中到職／離職會被收整月的勞保與宿舍。改乘 P（正職 pr===P，行為不變）。
  if (payNum(e.labor_ins))  push(ded, 'labor_ins', '勞保費', null, null, payNum(e.labor_ins) * P);
  // 宿舍費隨月：工時分頁填了「本月宿舍費」（含 0＝本月免收）就用該月值，空白＝用主檔
  const dormFee = (att.dorm_override === '' || att.dorm_override == null) ? payNum(e.dormitory) : payNum(att.dorm_override);
  if (dormFee) push(ded, 'dormitory', '宿舍自付額', null, null, dormFee * P);
  if (payNum(e.health_ins)) ded.push(payHealthDed_(e, ym));   // 健保眷屬人數（2026-12-07）：沒填眷屬＝跟改版前同一列（見 payHealthDed_）
  if (payNum(e.group_ins))  push(ded, 'group_ins', '團保費', null, null, payNum(e.group_ins));
  if (payNum(e.pension))    push(ded, 'pension', '退休金', null, null, payNum(e.pension));
  if (payNum(att.custom_ded_amt)) push(ded, 'custom_ded', String(att.custom_ded_label || '自訂扣款'), null, null, payNum(att.custom_ded_amt));

  const gross = earn.reduce(function (a, b) { return a + b.amount; }, 0);
  const deduct = ded.reduce(function (a, b) { return a + b.amount; }, 0);
  const out = {
    emp_id: e.emp_id, name: e.name, is_full_time: ft, ratio: P,
    total_hours: payR2(att.hours), support_hours: payR2(supportH),
    base_hours: baseH, surplus_hours: surplus, ot_paid_hours: otPaid,
    earn: earn, ded: ded, gross: gross, deduction: deduct, net: gross - deduct, leave_rate: rate,
    pt_attend: ptAttendInfo,
  };
  if (otS && payTripMealOn_(ym) && att.trip_noform && att.trip_noform.length) out._trip_noform = att.trip_noform.slice();
  if (otS) out.ot_info = { ot_h: otS.ot_month_h, over_cap: otS.ot_month_h > PAY_OT_MONTH_CAP, missing: otS.missing,
    no_show: otS.no_show, rdo: otS.rdo_dates, hol: otS.hol_dates, comp_h: otS.comp_used_h, comp_over_h: otS.comp_over_h,
    manual_sup_h: payNum(att.daily.manual_sup_h) };
  if (otS && leaveOffsetH > 0 && surplus < 0) out.ot_info.leave_offset_h = leaveOffsetH;   // 只有「上班不足、又有可抵不足的假」才帶（其餘＝不帶，回應形狀與改版前相同）；畫面「超時/不足」欄用它把假補回去，只改顯示
  if (otS && otS.elec_dates && otS.elec_dates.length) out.ot_info.elec = otS.elec_dates.slice();   // 選舉假有算到的日子（沒有就不帶，回應形狀不變）
  if (otS && att.comp_xerr && payCompXotOn_(ym)) out.ot_info.comp_xerr = true;   // 支援店帳號的補休沒讀全（讀不到不當 0）：鎖月回 recheck_failed（沒有就不帶）
  if (otS && att.elec_nodaily) ptElecWarn = { want: 0, paid: 0, reason: 'no_daily' };   // 被勾選、班表上班日，卻沒有逐日打卡資料（純手填工時；正職計時都會）
  if (otS && ptElecWarn) out.ot_info.elec_warn = ptElecWarn;   // 選舉日出勤沒有全額加發（hol_manual＝手填國定假日時數、cap＝本月總時數不夠、no_daily＝沒有逐日資料）
  if (otS && ptElecSupWarn) out.ot_info.elec_sup_warn = ptElecSupWarn;   // 計時支援的選舉日加倍被採計時數截掉
  if (otS && att.elec_sup_nodate && att.elec_sup_nodate.length) out.ot_info.elec_sup_nodate = att.elec_sup_nodate.slice();   // 被勾選、有沒有日期的手填支援（只提醒，主管 2026-11-22）
  if (att.annual && att.annual.payout_check) out.annual_check = payAnnualCheckText_(att.annual.payout_check);   // 特休折算要人工確認（PAY-1 第 3 輪 2；沒有就不帶，回應形狀不變；不進 run 表）
  if (otS) {
    const chk = payOtFormCheck_(att, { ft: ft });   // D5（2026-11-22）：跨店那天照打卡端現行要求
    out._ot_days = otS.ot_days;   // 實際加班（補休前），給 28 天週期加總（payOtMonthSync_）；不進 run 表
    out.ot_info.ot_form_missing = chk.missing;
    const xNeed = payCompSdCross_(att.ot_cross, att.ot_xdays, otS);   // 同日補休＋加班：請款照加回後的加班分（沒有加回＝att.ot_cross 本身）
    if (att.ot_cross) { const cp = payOtCrossPremium_(otS, xNeed); if (cp.length) out.ot_info.cross_ot = cp; }   // 跨店請款加班加成（2026-11-18）
    // 跨店請款含休息日／例假／國定假日／選舉日（2026-11-22 N4、D2–D4）：有 xr 戳記的 ot_info 前端才用新公式，沒有（舊月份、鎖定時存的舊 ot_info）照舊公式
    if (att.ot_xdays && payXclaimOn_(ym)) {
      out.ot_info.xr = PAY_XCLAIM_VER;
      const xc = payOtCrossClaim_(otS, att.ot_xdays, xNeed, ft, att.sup_hol, payElecSupPaid_(att), ym);   // 選舉日讀實際加發（手填衝突停發的不請，#209 r3）
      if (xc.length) out.ot_info.xclaim = xc;
    }
    out.ot_info.trip_ot = chk.trip_ot;
    out.ot_info.absent_alert = otS.no_show_streak >= 3 || otS.no_show.length >= 6;
    out.ot_info.absent_streak = otS.no_show_streak;
    if (att.kz_scan) payKzOtInfo_(out.ot_info, att);   // 曠職（2026-11-26）：只有開關開、這個月有 ≥ 生效日的日子才有 kz_scan
    if (out._trip_noform) out.ot_info.trip_noform = out._trip_noform;   // 出差沒有申請單（看不到地點）：沒給出差餐費，只提醒
    delete out._trip_noform;
    out.ot_info.short_8h = ft ? payMztShortDays_(e, att.daily) : [];
    const marPrior = payNum(((att.leave_usage || {}).marriage || {}).no_event_prior_days), marNow = payNum((payAttLeaves(att) || {}).marriage);
    if (marPrior > 0 && marNow > 0) out.ot_info.marriage_cross = { prior_days: marPrior, month_days: payR2(marNow / payCfgPos_(cfg, 'daily_hours')) };
    out.ot_info.personal_over_days = payPersonalOverDays_(att, cfg, ltypes);
    if (att.support_leave && att.support_leave.length) out.ot_info.support_leave = att.support_leave;   // 支援店記的假：只提醒，薪資沒扣
  }
  return out;
}

/* run row ＋ item rows → 還原成 payCalcOne 形狀的 result（前端只認這一種形狀）。
 * ⚠ 放在引擎區段（Handlers 標記之前），讓 payroll_mock.js 能一併抽出、測到本重組邏輯。
 * 攤平時 payItemRow 會把 null 的 qty/rate 寫成 ''，這裡一律還原成 null（前端用 !=null 判斷是否顯示時數/單價）。*/
function payRunItemsToResult(run, items, forAdmin) {
  function toLine(i) {
    return {
      item_key:  i.item_key,
      item_label: i.item_label,
      qty:  (i.qty  === '' || i.qty  == null) ? null : Number(i.qty),
      rate: (i.rate === '' || i.rate == null) ? null : Number(i.rate),
      amount: Number(i.amount),
    };
  }
  const earn = items.filter(function (i) { return String(i.item_type) === 'earning'; }).map(toLine);
  const ded  = items.filter(function (i) { return String(i.item_type) === 'deduction'; }).map(toLine);
  const out = {
    emp_id: run.emp_id, name: run.name, is_full_time: run.is_full_time, ratio: Number(run.ratio),
    total_hours: Number(run.total_hours), support_hours: Number(run.support_hours) || 0, base_hours: Number(run.base_hours),
    surplus_hours: Number(run.surplus_hours), ot_paid_hours: Number(run.ot_paid_hours),
    earn: earn, ded: ded,
    gross: Number(run.gross), deduction: Number(run.deduction), net: Number(run.net),
  };
  const oi = payRunOtInfo_(run);
  if (oi) {
    /* PAY-1 第 6 輪：ot_info.annual_check＝特休折算的人工確認提醒（給會計看）。管理端（forAdmin）才搬到每人最上層的 annual_check，
       其他呼叫端（同仁薪資單、LINE 薪資卡）一律拿掉；拿掉之後沒有別的欄位就不帶 ot_info（跟沒有提醒的列相同）。 */
    if (oi.annual_check !== undefined && typeof oi === 'object') {
      const ac = String(oi.annual_check || '');
      const o2 = Object.assign({}, oi); delete o2.annual_check;
      if (forAdmin && ac) out.annual_check = ac;
      if (Object.keys(o2).length) out.ot_info = o2;
    } else out.ot_info = oi;   // 2026-11 起才有；之前的月份回應形狀不變
  }
  return out;
}
function payParseOtInfo(v) {
  if (v === '' || v == null) return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(String(v)); } catch (e) { return null; }
}

/* 排班系統(mala_employees 一筆) → 薪資主檔欄位。只對映排班「有」的欄位；
   缺口欄位(勞健保/團保/退休金/小編津貼/在職/離職)不在這裡，交給 payMergeScheduleMaster 保留既有值。 */
function paySchedFieldsToMaster(s) {
  function num(v) { return (v === '' || v == null || isNaN(Number(v))) ? 0 : Number(v); }
  return {
    emp_id: String(s.id),
    name: s.name,
    is_full_time: (s.isFullTime === true || String(s.isFullTime).toLowerCase() === 'true') ? 'true' : 'false',
    wage: num(s.wage), base: num(s.base), ot_rate: num(s.otRate),
    skill_allow: num(s.skillAllow), night_allow: num(s.nightAllow), mgr_allow: num(s.mgrAllow),
    attend_cap: num(s.attendBonus), dormitory: num(s.dormitory),
    hire_date: s.hireDate || '',
  };
}

/* 合併：以既有主檔為底，套上排班帶來的欄位；缺口欄位沿用既有值(新人給預設)。
   ⚠ 放引擎區段讓 payroll_mock.js 抽出、測得到「缺口保留」邏輯——這正是手動微調不被帶入蓋掉的關鍵。
   既有主檔裡排班沒有的人(離職但沒清)會原封保留，不會被刪。 */
/* nameToEmp：{排班姓名 → 打卡 roster 的 emp_id}。⚠ 排班系統自己的 id（uid）與打卡 emp_id 是兩套，
   工時歸集(payCollect)用的是 roster emp_id，所以主檔必須也用 roster emp_id，否則計算時工時接不到人（全 0）。
   唯一能對起來的是姓名。傳 nameToEmp 時以它為準；沒傳時（mock 單元測試）退回用排班自己的 id。
   姓名在 roster 找不到的排班員工 → 收進 skipped、不寫入（沒有打卡身分就無法計薪）。*/
function payMergeScheduleMaster(existing, schedEmployees, nameToEmp) {
  const GAP = { editor_allow: 0, job_allow: 0, labor_ins: 0, health_ins: 0, health_dep: '', group_ins: 0, pension: 0, leave_date: '', active: 'true' };
  const byId = {};
  (existing || []).forEach(function (m) { byId[String(m.emp_id)] = m; });
  const updated = [], added = [], skipped = [];
  (schedEmployees || []).forEach(function (s) {
    const nm = String(s.name || '').trim();
    const empId = nameToEmp ? nameToEmp[nm] : String(s.id);
    if (!empId) { skipped.push(nm || String(s.id)); return; }
    const mapped = paySchedFieldsToMaster(s);
    mapped.emp_id = String(empId);   // 用打卡 roster 的 emp_id，不是排班自己的 id
    const prev = byId[mapped.emp_id];
    const gap = {};
    Object.keys(GAP).forEach(function (k) {
      gap[k] = (prev && prev[k] !== undefined && prev[k] !== '') ? prev[k] : GAP[k];
    });
    byId[mapped.emp_id] = Object.assign({}, gap, mapped);   // gap 先、mapped 後：排班欄位覆蓋，缺口欄位保留
    (prev ? updated : added).push(mapped.name);
  });
  return { master: Object.keys(byId).map(function (k) { return byId[k]; }), updated: updated, added: added, skipped: skipped };
}

/** 某日期字串的前一日（yyyy-MM-dd）。空字串或格式不對就原樣回傳。 */
function payDayBefore(dstr) {
  const d = payDateStr(dstr);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return String(dstr || '');
  const x = new Date(d + 'T00:00:00');
  if (isNaN(x.getTime())) return d;
  x.setDate(x.getDate() - 1);
  return x.getFullYear() + '-' + pad2(x.getMonth() + 1) + '-' + pad2(x.getDate());
}

/** 全勤是否整筆歸零；回歸零原因字串，沒歸零回空字串。
 *  參數全部可依門市覆寫（payroll_config 的 store 欄），預設 0／空＝不啟用。 */
function payAttendVoid(att, cfg, ym) {
  if (att.kz_void) return '當月有曠職';   // 第 7 題 C（2026-11-26）：句 20「績效獎金（當月有曠職）」
  if (att.attend_void) return '請假未達全勤';
  // 2026-11 起忘刷一律以天計（Eason 2026-11-10：同一天不管漏幾張、整段沒打都算 1 次）；10 月以前照門市設定
  const unit = (ym && payRules3On_(ym)) ? 'day' : String((cfg || {}).attend_forget_unit || 'punch');
  const fCap = payNum((cfg || {}).attend_void_forget);
  if (fCap > 0) {
    const n = (unit === 'day') ? payNum(att.forget_day) : payNum(att.forget_punch);
    if (n >= fCap) return '忘刷' + n + (unit === 'day' ? '天' : '次');
  }
  const lCap = payNum((cfg || {}).attend_void_late_min);
  if (lCap > 0 && payNum(att.late_min) >= lCap) return '遲到累計' + payR2(att.late_min) + '分';
  const eCap = payNum((cfg || {}).attend_void_early_min);
  if (eCap > 0 && payNum(att.early_min) >= eCap) return '早退累計' + payR2(att.early_min) + '分';
  return '';
}

/** 計時全勤津貼是否「實際符合」（Eason 2026-08-23 改成與餐費補助同一套邏輯）：
 *  勾選＝**有這項補助的資格**，實際給不給由系統自動偵測。兩個條件都成立才加。
 *    ①當月時數 ≥ 門檻（預設 100H，`pt_attend_min_hours` 可依門市覆寫）
 *    ②缺勤天數為 0（遲到／早退／忘刷／請假都算在 deduct_days，依假別表的 count_absent）
 *  ⚠ 手動輸入工時的月份 deduct_days 是人工填的，這裡照樣吃那個值——
 *    以前改成純手動就是因為那種月份抓不到缺勤，現在等於「你填 0 就算全勤」，語意一致。
 *  回 { on:是否勾選, qualified:是否符合, hours, deduct_days, min_hours, plus } */
function payPtAttendCheck(att, cfg) {
  const on = payBool(att.full_attend);
  const minH = payCfgNum(cfg, 'pt_attend_min_hours', 100);
  const h = payNum(att.hours);
  const dd = payNum(att.deduct_days);
  const qualified = h >= minH && dd === 0;
  return { on: on, qualified: qualified, hours: h, deduct_days: dd, min_hours: minH,
           plus: (on && qualified) ? payCfgNum(cfg, 'pt_attend_plus', 10) : 0 };
}

/** 狀態字串裡有沒有「真的」遲到／早退。
 *  ⚠ 不能用 indexOf('遲到')——「主管認定不計遲到」也含這兩個字，會被誤判成遲到而扣全勤
 *    （2026-09-01 加那個註記時當場踩到）。狀態是多項用「、」串的，要逐項判**開頭**。 */
function payHasLateEarly(statusText) {
  const parts = String(statusText || '').split('、');
  let late = false, early = false;
  parts.forEach(function (x) {
    const t = String(x).trim();
    if (t.indexOf('遲到') === 0) late = true;
    if (t.indexOf('早退') === 0) early = true;
  });
  return { late: late, early: early, any: late || early };
}

/** 狀態字串裡「第N段下班無打卡／第N段上班無打卡」共幾張（沒有就 0）。
 *  2026-09-29 起取代舊的「少刷N組卡」：**一行＝漏一張卡**，所以回傳的就是張數，
 *  呼叫端不必再乘 2（舊版回傳的是組數）。
 *  ⚠ 刻意不引用 Code.gs 的常數：payHasLateEarly 解析「遲到／早退」也是在這裡寫字面值，
 *    兩邊同一個慣例；真要改字樣，grep '段下班無打卡' 兩檔一起改。
 *  ⚠ 與 payHasLateEarly 同理，要 split('、') 逐項判**結尾**，不能整串 indexOf。 */
function payMissingCards(statusText) {
  let n = 0;
  String(statusText || '').split('、').forEach(function (x) {
    const t = String(x).trim();
    if (/^第.+段(上班|下班)無打卡$/.test(t)) n += 1;
  });
  return n;
}

/** 支援門市（別家店）一天的核定狀態算幾張忘刷卡（0＝這天不算忘刷）。paySupportAutoCore_ 的 forget_dates／forget_cards
 *  只用這一支判斷（薪資計算、損益估算都經 paySupportAutoCore_，不另寫第二套）。
 *  ①「第N段上班／下班無打卡」一行一張（payMissingCards）；②沒有①、但有「該段無打卡」（整段沒打）＝2 張（同 payNoPunchSeg_）；
 *  ③ PAY_XSUP_FORGET_CARD_FROM 起，另加「上班忘刷卡」「下班忘刷卡」「第N段上班忘刷卡」「第N段下班忘刷卡」一行一張
 *    （Code.gs computeApprovalStatus 只打了一張卡時標的字樣；本店是從打卡紀錄的孤卡算，支援門市只有核定狀態可看，
 *    之前只認「…無打卡」→ 別店忘刷漏算。主管 2026-12-05「是同一人，要修」，2026-11 薪資起）。
 *  不算：「上班中」（還沒到打下班卡的時候，每天重算會改掉）、「打卡未入帳，主管補登」、「出差」、遲到早退、主管認定類、其他字樣。
 *  逐項整項比對（split('、')＋trim＋^…$），不可整串 indexOf：「主管說下班忘刷卡」這種不算。
 *  ⚠ 只給支援門市用：本店的「…忘刷卡」已由 payCollect 從孤卡算過，本店再讀狀態會重複。payMissingCards 不能改（本店也用）。
 *  ⚠ 放在 payR0～Handlers 之間（測試與 payroll_mock 只抽這段），只用同段的 payMissingCards 與常數。 */
function payXsupForgetCards_(statusText, ym) {
  const parts = String(statusText || '').split('、').map(function (x) { return String(x).trim(); });
  let g = payMissingCards(statusText);
  if (!g && parts.indexOf('該段無打卡') !== -1) g = 2;
  if (String(ym || '') >= PAY_XSUP_FORGET_CARD_FROM) {
    parts.forEach(function (t) { if (/^(第.+段)?(上班|下班)忘刷卡$/.test(t)) g += 1; });
  }
  return g;
}

/** 把 att 上的請假時數整理成 { 假別code: 時數 }。
 *  ⚠ 這五個舊欄位（personal_h…disaster_h）在工時分頁有手動輸入格，payInputsBase 已經處理過
 *  「空白＝用歸集值、有填＝以填的為準」，所以這裡一律以它們為準，其餘假別才取 att.leaves。 */
function payAttLeaves(att) {
  const out = {};
  const raw = (att && att.leaves) || {};
  Object.keys(raw).forEach(function (k) { if (payNum(raw[k])) out[k] = payNum(raw[k]); });
  const legacy = { personal: 'personal_h', sick: 'sick_h', menstrual: 'menstrual_h',
                   annual: 'annual_h', disaster: 'disaster_h' };
  Object.keys(legacy).forEach(function (code) {
    const v = payNum(att[legacy[code]]);
    if (v) out[code] = v; else delete out[code];
  });
  return out;
}

/** 到職到該月月底的年資（月數）。到職日沒填回 null（呼叫端一律當作「年資門檻不適用」）。 */
function payTenureMonths(hireDate, ym) {
  const hd = payDateStr(hireDate);
  if (!hd || !/^\d{4}-\d{2}-\d{2}$/.test(hd)) return null;
  const hy = parseInt(hd.slice(0, 4), 10), hm = parseInt(hd.slice(5, 7), 10), hdd = parseInt(hd.slice(8, 10), 10);
  const y = parseInt(String(ym).slice(0, 4), 10), m = parseInt(String(ym).slice(5, 7), 10);
  // （2026-11-04 夜間 QA）月底到職者（8/31、1/31…）「滿 N 個月」那天該月沒有那一日，用該月最後一天（同 payAddMonthsClamp_）；
  //  ym 當月月底一定 ≥ 那一天，所以年資月數＝曆月差，不再因 eom < 到職日少算一個月。
  const months = (y - hy) * 12 + (m - hm);
  return Math.max(0, months);
}

/** 每位員工在「本月之前」已用掉的假別日數（給年度上限用）。
 *  回 { emp_id: { code: { used_before_days } } }
 *
 *  ⚠ 三個必守的點：
 *   ① 跨店累計——沿用特休那套 payEmpStoresMap()，調店不會讓額度歸零。
 *   ② 只算「本月之前」——本月的時數要留給 payCalcOne 自己切「上限內／逾上限」。
 *   ③ 迴圈外把表讀完再進迴圈（payRead／payClockRead 都不准出現在逐人迴圈裡，效能鐵則）。
 *  cap_basis 是 event（婚喪產檢）或 tenure（特休）的不在這裡處理：
 *  前者一年可能發生多次、後者額度另由 payAnnualQuota 算。 */
var PAY_MARRIAGE_EVENT_FROM = '2026-11';
function payDateAddDays_(d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }
function payLeaveUsedBefore(ym, store, ltypes, cfg, master) {
  const out = {};
  /* 婚假（Eason 2026-11-09 定案）：有結婚日＝同一次結婚的期限內跨月累計 14 天；沒結婚日＝不累計，薪資頁標黃提醒。 */
  const marT = String(ym) < PAY_MARRIAGE_EVENT_FROM ? null : (ltypes || []).filter(function (t) { return t.code === 'marriage' && t.cap_days != null && t.cap_basis === 'event'; })[0];
  const capped = (ltypes || []).filter(function (t) {
    return t.cap_days != null && (t.cap_basis === 'calendar' || t.cap_basis === 'child');
  });
  if (!capped.length && !marT) return out;

  const dayH = payLeaveDayHours(cfg);
  const marEvents = marT ? payLeaveEventMap(store) : {};
  const year = String(ym).slice(0, 4);
  const firstOfMonth = ym + '-01';
  const empStores = payEmpStoresMap();
  const stA = payStore(store);
  const dupNames = payLeaveDupNames_(stA);
  let HK_ = null; const HKB = function () { return HK_ || (HK_ = payHistKeyCtx_()); };   // 歷任單位去重的識別快取（有人兩個以上才建）

  const leaveCache = {};
  function leavesOf(st) {
    if (leaveCache[st]) return leaveCache[st];
    let rows = [];
    try { rows = payClockRead(st, 'leave'); } catch (err) { rows = []; }
    leaveCache[st] = rows;
    return rows;
  }
  const savedRows = payRead('input');           // 打卡上線前的月份，假別時數在手動工時裡
  const legacyCol = { personal: 'personal_h', sick: 'sick_h', menstrual: 'menstrual_h',
                      annual: 'annual_h', disaster: 'disaster_h' };

  /* 同月以手動為準（PAY_LEAVE_DEDUP_FROM 起，2026-11-18 Eason「假別重複要修」）：跟 payLeaveFlatRows（同仁／主管看的額度）同一套——
     只取本店的手動工時列；本店某人某月有手動列（「僅 support」列除外，它不蓋本店時數，見 payInputsBase），那個月本店 leave 分頁的列就不再算。
     原本兩邊都加：按過「儲存工時」的月份病假、事假、生理假都算兩次（scratchpad menstrual/diag-leave-used-before.md）；
     而且手動列只比工號、不比門市，別家店同工號的人會被算進來。計算月份早於起算月＝照舊（已鎖月份逐字不變）。 */
  const dedup = payLeaveDedupOn_(ym);
  (master || []).forEach(function (e) {
    const emp = String(e.emp_id);
    const acc = {};
    const manualM = {};   // 'yyyy-MM' → 本店這個月由手動工時作主（dedup 才用）
    // ① 手動工時（只有舊的五個欄位有格子）
    savedRows.forEach(function (r) {
      if (String(r.emp_id) !== emp) return;
      if (dedup && payStore(r.store) !== stA) return;
      const m = String(r.ym);
      if (!/^\d{4}-\d{2}$/.test(m) || m.slice(0, 4) !== year || m >= ym) return;
      if (dedup && !payInputSupportOnly_(r)) {
        if (payInputFw_(r)) {   // 逐欄手填列（2026-12-01）：只有「有填」的假別欄由手動作主，空白的照 leave 分頁算
          const fs = payInputFwSet_(r);
          if (manualM[m] !== true) Object.keys(legacyCol).forEach(function (c) { if (fs[legacyCol[c]]) (manualM[m] = manualM[m] || {})[c] = true; });
        } else manualM[m] = true;
      }
      capped.forEach(function (t) {
        const col = legacyCol[t.code];
        if (col) acc[t.code] = (acc[t.code] || 0) + payLeaveQuotaDays_(t.code, r[col], dayH);
      });
    });
    // ② leave 分頁（歷任門市）
    const mensSeen = {};   // 生理假一天算一次（PAY_MENSTRUAL_DAY_FROM 起）：同一天幾列（含兩家店都記）只算 1，時數空白也算 1
    payHistDedup_(empStores[emp] || [stA], payStore(e.store), HKB).forEach(function (st2) {   // 同一張打卡表只讀一次（2026-12-01 主管：只算薪資主檔那一家）
      leavesOf(st2).forEach(function (l) {
        if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;
        const d = normCellDate(l['日期']);
        if (!d || d.slice(0, 4) !== year || d >= firstOfMonth) return;
        if (!payLeaveDateMine_(e, d, dupNames)) return;
        const code = payLeaveCode(String(l['假別'] || ''), ltypes);
        if (!code) return;
        // 同月以手動為準、不重複計——只限手動工時有欄位的假別（事／病／生理／特休／天災）；家庭照顧、住院傷病等沒有欄位的照 leave 列算（Eason 2026-11-18 選 A）
        if (dedup && st2 === stA && legacyCol[code] && (manualM[d.slice(0, 7)] === true || (manualM[d.slice(0, 7)] && manualM[d.slice(0, 7)][code]))) return;
        if (code === 'menstrual' && payMensDayOn_(ym)) {
          if (!mensSeen[d]) acc[code] = (acc[code] || 0) + 1;
          mensSeen[d] = true;
          return;
        }
        acc[code] = (acc[code] || 0) + payLeaveQuotaDays_(code, Number(l['時數']) || 0, dayH);
      });
    });
    // ③ 併入：家庭照顧假（出勤規範 3-11）、生理假都是逾上限的部分才併入
    (ltypes || []).forEach(function (t) {
      if (!t.merge_into) return;
      if ((typeof payKzFrom_ === 'function' && typeof payIsKzType === 'function' && payKzFrom_() && payIsKzType(t))) return;   // 曠職（外部審查第二輪 B，2026-11-28）：開關開著時曠職列的「併入」一律不算——認定的曠職不能吃別的假別額度
      const u = acc[t.code] || 0;
      if (!u) return;
      const add = (t.cap_days == null) ? u : Math.max(0, u - t.cap_days);
      if (add > 0) acc[t.merge_into] = (acc[t.merge_into] || 0) + add;
    });
    const slot = {};
    capped.forEach(function (t) { slot[t.code] = { used_before_days: payR2(acc[t.code] || 0) }; });
    if (marT) {
      const ev = (marEvents[emp.trim()] || {}).marriage || '';
      const lo = ev ? payDateAddDays_(ev, -(payNum(marT.window_before) || 10)) : payDateAddDays_(firstOfMonth, -(payNum(marT.window_max) || 365));
      const hi = ev ? payDateAddDays_(ev, payNum(marT.window_max) || 365) : firstOfMonth;
      let prior = 0;
      payHistDedup_(empStores[emp] || [stA], payStore(e.store), HKB).forEach(function (st2) {   // 同上
        leavesOf(st2).forEach(function (l) {
          if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;
          const d = normCellDate(l['日期']);
          if (!d || d >= firstOfMonth || d < lo || d > hi || !payLeaveDateMine_(e, d, dupNames)) return;
          if (payLeaveCode(String(l['假別'] || ''), ltypes) !== 'marriage') return;
          prior += (Number(l['時數']) || 0) / dayH;
        });
      });
      slot.marriage = ev ? { used_before_days: payR2(prior) } : { used_before_days: 0, no_event_prior_days: payR2(prior) };
    }
    out[emp] = slot;
  });
  return out;
}

/* ═══════════════════ 假別參數表（2026-08-22 上線）═══════════════════
 *  在此之前，假別是「用關鍵字比對寫死在程式裡」的（含『事』→全扣、含『病』→半薪…），
 *  新增一種假就要改 Code.gs／manager.html／mock 三處＋薪資引擎，漏一處就默默算成全薪。
 *  現在改成資料驅動：payroll_leave_type 一列一種假，值班核定的下拉、薪資扣款、額度上限
 *  全部讀同一張表。Eason 在表上加一列就多一種假，不必改程式。
 *
 *  ⚠ 表是空的時候一律回 PAY_LEAVE_DEFAULTS（下方內建），所以「還沒建表」不會讓系統壞掉。 */

/** 給薪比例：1＝全薪不扣、0.5＝半薪、0＝無薪全額扣。
 *  count_absent＝計入缺勤天數（扣全勤）；offset_shortfall＝抵扣不足時數（那天沒上班不該再倒扣）。
 *  cap_days＋cap_basis＝年度上限；超過上限的部分改用 over_ratio 計薪。
 *  merge_into＝超過上限後併入哪個假別的額度（法規用語「併入○○假計算」）。
 *  tenure_months＋under_ratio＝年資未達門檻時的給薪比例（產假：未滿 6 個月減半）。 */
const PAY_LEAVE_DEFAULTS = [
  // ⚠ count_absent（扣全勤）2026-08-23 Eason 定案改為「依法」：只有事假／病假／住院傷病假可扣全勤。
  //    特休、生理、家庭照顧、喪假、婚假依勞工請假規則§9 與性平法§21 不得扣發全勤獎金，全部改 false。
  //    （改版初期為了不動既有數字曾一律沿用舊的 8 種 true，正式環境已於同日改為現在這套，本表跟上。）
  // min_unit：hour＝可用小時請、half＝半日、day＝只能整日。
  // window_before／window_days／window_max：期限規則，以「事件日」為基準（payroll_leave_event）。
  //    例婚假＝結婚登記日前 10 日起、3 個月內請畢、經同意可延至 1 年。
  // code            name                        pay  absent short cap  basis       over merge      permo ten under unit    wbef wdays wmax  note
  ['annual',        '特休假',                    1,   false, true, '',  'tenure',   0,   '',        '',   '', '',   'hour', '',  '',   '',   '勞基法§38 依年資 3/7/10/14/15…30 天；年度終結未休完自動折算工資'],
  ['personal',      '事假',                      0,   true,  true, 14,  'calendar', 0,   '',        '',   '', '',   'hour', '',  '',   '',   '勞工請假規則§7 全年 14 日，不給薪'],
  ['sick',          '病假',                      0.5, true,  true, 30,  'calendar', 0,   '',        '',   '', '',   'hour', '',  '',   '',   '勞工請假規則§4 未住院全年 30 日內半薪，超過不給薪。⚠2026新制：1 年內未逾 10 日不得為不利處分'],
  ['sick_hosp',     '住院傷病假',                0.5, true,  true, 365, 'calendar', 0,   '',        '',   '', '',   'hour', '',  '',   '',   '住院傷病假 2 年內合計不超過 1 年；與未住院病假合計亦不得逾 1 年'],
  ['prenatal_rest', '安胎休養假',                0.5, false, true, 365, 'calendar', 0,   'sick_hosp','',  '', '',   'hour', '',  '',   '',   '性平法§15 併入住院傷病假計算，2 年合計不超過 1 年；須醫師診斷需安胎休養。半薪'],
  ['menstrual',     '生理假',                    1,   false, true, 3,   'calendar', 0.5, 'sick',    1,    '', '',   'hour', '',  '',   '',   '性平法§14 每月 1 日；全年 3 日不併入病假，超過的併入病假額度（仍半薪）'],
  ['family',        '家庭照顧假',                0,   false, true, 7,   'calendar', 0,   'personal','',   '', '',   'hour', '',  '',   '',   '性平法§20 全年 7 日、併入事假 14 日額度、不給薪'],
  ['funeral8',      '喪假（父母・配偶）',        1,   false, true, 8,   'event',    0,   '',        '',   '', '',   'hour', '',  '',   '',   '勞工請假規則§3 父母、養父母、繼父母、配偶喪亡：8 日，工資照給；只計工作日、可用小時請'],
  ['funeral6',      '喪假（祖父母・子女・配偶父母）', 1, false, true, 6, 'event',    0,   '',        '',   '', '',   'hour', '',  '',   '',   '祖父母、子女、配偶之父母／養父母／繼父母喪亡：6 日，工資照給'],
  ['funeral3',      '喪假（曾祖父母・兄弟姊妹）',1,   false, true, 3,   'event',    0,   '',        '',   '', '',   'hour', '',  '',   '',   '曾祖父母、兄弟姊妹、配偶之祖父母喪亡：3 日，工資照給'],
  ['marriage',      '婚假',                      1,   false, true, 14,   'event',    0,   '',        '',   '', '',   'hour', 10,  90,   365,  '勞工請假規則§2 8 日，工資照給；結婚登記日前 10 日起 3 個月內請畢，經雇主同意可延至 1 年'],
  ['disaster',      '天災假',                    0,   false, true, '',  '',         0,   '',        '',   '', '',   'day',  '',  '',   '',   '天災事變停止上班，不給薪但不扣全勤'],
  ['occupational',  '公傷病假',                  1,   false, true, '',  '',         0,   '',        '',   '', '',   'hour', '',  '',   '',   '勞基法§59 職災醫療中不能工作期間，原領工資照給，無日數上限'],
  ['maternity',     '產假（分娩）',              1,   false, true, 56,  'event',    0,   '',        '',   6,  0.5,  'day',  '',  '',   '',   '勞基法§50 分娩前後 8 週；年資未滿 6 個月工資減半'],
  ['miscarriage3',  '流產假（妊娠3個月以上）',   1,   false, true, 28,  'event',    0,   '',        '',   6,  0.5,  'day',  '',  '',   '',   '勞基法§50 妊娠 3 個月以上流產：4 週；年資未滿 6 個月工資減半'],
  ['miscarriage2',  '流產假（妊娠2～未滿3個月）',0,   false, true, 7,   'event',    0,   '',        '',   '', '',   'day',  '',  '',   '',   '性平法§15 妊娠 2 個月以上未滿 3 個月流產：1 週；不適用工資照給規定（預設不給薪，公司要給可改）'],
  ['miscarriage1',  '流產假（妊娠未滿2個月）',   0,   false, true, 5,   'event',    0,   '',        '',   '', '',   'day',  '',  '',   '',   '性平法§15 妊娠未滿 2 個月流產：5 日；不適用工資照給規定（預設不給薪，公司要給可改）'],
  ['prenatal',      '產檢假',                    1,   false, true, 7,   'event',    0,   '',        '',   '', '',   'half', '',  '',   '',   '性平法§15 7 日，工資照給；限懷孕期間使用，可用半日或小時請，未休完不折算'],
  ['paternity',     '陪產檢及陪產假',            1,   false, true, 7,   'event',    0,   '',        '',   '', '',   'half', 7,   14,   '',   '性平法施行細則§7 於配偶分娩「當日及其前後合計 15 日」內擇 7 日請畢＝分娩日前後各 7 天（前7＋當日＋後7＝15 日）'],
  ['official',      '公假',                      1,   false, true, '',  '',         0,   '',        '',   '', '',   'hour', '',  '',   '',   '依事實需要給假，工資照給'],
  ['jobseek',       '謀職假',                    1,   false, true, '',  '',         0,   '',        '',   '', '',   'hour', '',  '',   '',   '勞基法§16 預告終止契約期間，每週不超過 2 日之工作時間，工資照給'],
  ['parental',      '育嬰假',                    0,   false, true, 720, 'child',    0,   '',        '',   '', '',   'day',  '',  '',   '',   '育嬰留停：每一子女 3 歲前最長 2 年（24 個月＝720 日）；另有「以日 30 日」「以月未滿 6 個月 2 次」兩條線'],
  // ⚠ 出差不是請假，是「在工作、只是人不在店裡」——放在這張表只是為了共用值班核定頁的下拉。
  //    給薪 100%、不扣全勤，時數走主管核定的時段（照常計薪），所以 offset_shortfall 設 false
  //    避免與已計入的工時重複折抵。最後一欄 false＝當天不給餐費補助（出差另有差旅費）。
  ['trip',          '出差',                      1,   false, false, '', '',         0,   '',        '',   '', '',   'hour', '',  '',   '',   '出差：時數照算、工資照給、不扣全勤；當天不計餐費補助（另有差旅費）', false],
];

/** 育嬰留停專屬額度（性平法§16＋育嬰留停實施辦法，Eason 2026-08-22 指定）
 *  以日申請合計上限 30 日；以月申請未滿 6 個月者以 2 次為限，6 個月以上不限次數。
 *  這三條線各自獨立檢查，且以日申請的日數同樣併入 24 個月總額。 */
const PAY_PARENTAL = {
  code: 'parental',
  total_months: 24,     // 每一子女總額（月）
  day_unit_cap: 30,     // 以日為單位申請，合計上限（日）
  short_month_cap: 2,   // 以月申請但未滿 6 個月者，次數上限
  short_month_len: 6,   // 「未滿 6 個月」的門檻
};

/** 期限欄（window_before／window_days／window_max）讀值。2026-11-14：格子看起來空白、其實藏了空格或「—」這類非數字時，
 *  舊寫法 payNum() 會變成 0＝「期限 0 天」，值班核定就對沒設期限的喪假跳「還沒登記事件日」。
 *  一律：空白／非數字／負數＝沒設定（null）；window_days、window_max 還要大於 0（0 天期限沒有意義）。window_before 0 合法。 */
function payWinNum_(v, allowZero) {
  if (v == null) return null;
  const s = String(v).trim();
  if (s === '') return null;
  const x = Number(s);
  if (!isFinite(x) || x < 0 || (!allowZero && x === 0)) return null;
  return x;
}

/** 讀假別表；表不存在或全空 → 回內建預設（系統不會因為沒建表而壞掉）。
 *  依門市覆寫：該店專屬列（store 有填）優先於集團共用列（store 空白），與參數設定同一套規則。 */
function payLeaveTypes(store, rowsOverride) {
  // ⚠ payroll_mock.js 只抽「payR0 → Handlers」這段，payStore／payRead 不在切片內，
  //    所以兩者都要包 try——本機測試才不會 ReferenceError，且自動退回內建預設。
  //    rowsOverride（2026-11-28 曠職假別鎖）：只有存檔前模擬「存了之後」才帶；其他呼叫一律不帶＝照舊讀表
  let st = '';
  try { st = payStore(store); } catch (err) { st = String(store || ''); }
  let rows = [];
  try { rows = rowsOverride !== undefined ? rowsOverride : payRead('leave_type'); } catch (err) { rows = []; }
  const pick = {};
  let compOff = false;   // 表上有補休列但停用了 → 尊重設定，不補內建列
  let kzSeen = false;    // 曠職（2026-11-26）：表上（這家店或集團共用）已有曠職列（含停用）→ 以表為準，不補內建列
  rows.forEach(function (r) {
    const code = String(r.code || '').trim();
    if (!code) return;
    if (payIsKzType({ code: code, name: r.name }) && (!String(r.store || '').trim() || payStore(r.store) === st)) kzSeen = true;
    if (payBool(r.active) === false && String(r.active).trim() !== '') {
      if (payIsCompType({ code: code, name: r.name }) && (!String(r.store || '').trim() || payStore(r.store) === st)) compOff = true;
      return;
    }
    const rs = String(r.store || '').trim();
    if (rs && payStore(rs) !== st) return;          // 別店專屬列，跳過
    if (pick[code] && !rs) return;                  // 已有該店專屬列，集團預設不覆蓋
    pick[code] = {
      code: code,
      name: String(r.name || '').trim(),
      pay_ratio: payNum(r.pay_ratio),
      count_absent: payBool(r.count_absent),
      offset_shortfall: payBool(r.offset_shortfall),
      cap_days: (r.cap_days === '' || r.cap_days == null) ? null : payNum(r.cap_days),
      cap_basis: String(r.cap_basis || '').trim(),
      over_ratio: payNum(r.over_ratio),
      merge_into: String(r.merge_into || '').trim(),
      cap_per_month: (r.cap_per_month === '' || r.cap_per_month == null) ? null : payNum(r.cap_per_month),
      tenure_months: (r.tenure_months === '' || r.tenure_months == null) ? null : payNum(r.tenure_months),
      under_ratio: payNum(r.under_ratio),
      min_unit: String(r.min_unit || 'hour').trim(),
      window_before: payWinNum_(r.window_before, true),
      window_days:   payWinNum_(r.window_days),
      window_max:    payWinNum_(r.window_max),
      attend_effect: String(r.attend_effect || '').trim(),
      // 留空一律當 true（＝改版前行為：有核定滿 6H 就算一天）
      // ⚠ Sheets 會把字串 'false' 存成**布林 FALSE**，此時 `r.x || ''` 會把 false 吃成空字串
      //   → 判成 true，出差就又給餐費了（實際踩過）。布林要先單獨判。
      count_meal_day: (r.count_meal_day === false
                       || String(r.count_meal_day == null ? '' : r.count_meal_day).trim().toLowerCase() === 'false')
                      ? false : true,
      sort: payNum(r.sort),
      note: String(r.note || ''),
    };
  });
  const list = Object.keys(pick).map(function (k) { return pick[k]; });
  if (list.length) {
    list.sort(function (a, b) { return (a.sort || 0) - (b.sort || 0); });
    return payWithKzType(compOff ? list : payWithCompType(list), kzSeen);
  }
  return payWithKzType(payWithCompType(PAY_LEAVE_DEFAULTS.map(function (d, i) {
    return {
      code: d[0], name: d[1], pay_ratio: d[2], count_absent: d[3], offset_shortfall: d[4],
      cap_days: (d[5] === '' ? null : d[5]), cap_basis: d[6], over_ratio: d[7], merge_into: d[8],
      cap_per_month: (d[9] === '' ? null : d[9]),
      tenure_months: (d[10] === '' ? null : d[10]), under_ratio: (d[11] === '' ? 0 : d[11]),
      min_unit: d[12] || 'hour',
      window_before: (d[13] === '' ? null : d[13]),
      window_days:   (d[14] === '' ? null : d[14]),
      window_max:    (d[15] === '' ? null : d[15]),
      attend_effect: '',   // 內建預設一律留空＝沿用 count_absent，避免動到既有全勤計算
      count_meal_day: (d[17] === false ? false : true),
      sort: (i + 1) * 10, note: d[16],
    };
  })), false);
}
/** 補休（2026-10-09）：假別表沒有補休這列時，補上程式內建的那列（排最後）——Eason 還沒加表也能請、能算。
 *  表上已經有（code＝comp 或名稱＝補休）就完全以表為準。放最後是為了不影響其他假別名稱的比對順序（payLeaveCode）。 */
function payWithCompType(list) {
  if (list.some(payIsCompType)) return list;
  return list.concat([payCompDefaultType()]);
}

/** 把 leave 分頁的中文假別名對到假別表的 code。
 *  比對順序：①完全相同 ②表上的名字是輸入的開頭或反之（容忍「病假(住院)」這類寫法）
 *  ③舊資料的關鍵字後備（含『事』『生理』『災』『病』『特』），確保改版前的紀錄照樣算得出來。
 *  都對不到 → 回 null，呼叫端記進 other_h（不扣款，行為與改版前相同）。 */
function payLeaveCode(name, types) {
  const n = String(name || '').trim();
  if (!n) return null;
  for (let i = 0; i < types.length; i++) if (types[i].name === n) return types[i].code;
  for (let i = 0; i < types.length; i++) {
    const tn = types[i].name;
    if (tn && (n.indexOf(tn) === 0 || tn.indexOf(n) === 0)) return types[i].code;
  }
  const has = function (s) { return n.indexOf(s) !== -1; };
  if (has('育嬰')) return 'parental';
  if (has('公傷') || has('職災')) return 'occupational';
  if (has('安胎')) return 'prenatal_rest';
  if (has('謀職')) return 'jobseek';
  if (has('住院')) return 'sick_hosp';
  if (has('產檢') && !has('陪')) return 'prenatal';
  if (has('陪產')) return 'paternity';
  if (has('流產')) return 'miscarriage3';   // 舊資料沒分週數，歸最常見的「3個月以上」，需要時人工改
  if (has('產')) return 'maternity';
  if (has('家庭')) return 'family';
  if (has('喪')) return 'funeral8';         // 舊資料沒分親等，歸日數最高的一級（8 日）以免少給
  if (has('婚')) return 'marriage';
  if (has('公假')) return 'official';
  if (has('生理')) return 'menstrual';   // 要排在『病』之前
  if (has('事')) return 'personal';
  if (has('災')) return 'disaster';
  if (has('病')) return 'sick';
  if (has('特')) return 'annual';
  return null;
}

/** 假別的可請期間（期限規則，2026-08-23）。
 *  以「事件日」為基準：婚假＝結婚登記日、產假／陪產假＝分娩日、流產假＝流產日。
 *    window_before：事件日「前」幾天就可以開始請（婚假 10、陪產假 15）
 *    window_days  ：自起算日起算，幾天內要請畢（婚假 90＝3 個月、陪產假 15）
 *    window_max   ：經雇主同意可延長到幾天（婚假 365＝1 年）
 *  回 { has:是否有期限規則, from, to, to_max } —— 沒設定 window_days 就是「無期限」。 */
function payLeaveWindow(type, eventDate) {
  const t = type || {};
  if (payWinNum_(t.window_days) == null) return { has: false };
  const ev = payDateStr(eventDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ev)) return { has: true, need_event: true };
  function shift(d, n) {
    const x = new Date(d + 'T00:00:00');
    x.setDate(x.getDate() + n);
    return x.getFullYear() + '-' + pad2(x.getMonth() + 1) + '-' + pad2(x.getDate());
  }
  const from = shift(ev, -(payNum(t.window_before) || 0));
  return {
    has: true, event: ev, from: from,
    to: shift(from, payNum(t.window_days)),
    to_max: (t.window_max == null) ? null : shift(from, payNum(t.window_max)),
  };
}

/** 某天請某種假有沒有超過期限。回 { ok, state, msg }
 *  state：'ok'／'need_event'（還沒登記事件日）／'extend'（超過期限但在可延長範圍）／'over'（超過）／'early'（太早） */
function payLeaveWindowCheck(type, eventDate, leaveDate) {
  const w = payLeaveWindow(type, eventDate);
  if (!w.has) return { ok: true, state: 'ok' };
  if (w.need_event) return { ok: true, state: 'need_event',
    msg: (type.name || '') + ' 有期限規定，但尚未登記事件日（結婚登記日／分娩日等），系統無法檢查期限' };
  const d = payDateStr(leaveDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return { ok: true, state: 'ok' };
  if (d < w.from) return { ok: false, state: 'early',
    msg: type.name + ' 最早只能從 ' + w.from + ' 開始請（事件日 ' + w.event + '）' };
  if (d <= w.to) return { ok: true, state: 'ok' };
  if (w.to_max && d <= w.to_max) return { ok: true, state: 'extend',
    msg: type.name + ' 已超過 ' + w.to + ' 的期限，需雇主同意才可延至 ' + w.to_max };
  return { ok: false, state: 'over',
    msg: type.name + ' 請畢期限是 ' + w.to + (w.to_max ? '（經同意最多延至 ' + w.to_max + '）' : '') + '，已超過' };
}

/** 讀某店的假別事件日 → { emp_id: { code: 'yyyy-MM-dd' } }（同人同假別取最新一筆） */
function payLeaveEventMap(store) {
  const st = payStore(store);
  let rows = [];
  try { rows = payRead('leave_event'); } catch (err) { rows = []; }
  const out = {};
  rows.forEach(function (r) {
    if (payStore(r.store) !== st) return;
    const emp = String(r.emp_id || '').trim(), code = String(r.code || '').trim();
    const d = payDateStr(r.event_date);
    if (!emp || !code || !d) return;
    if (!out[emp]) out[emp] = {};
    if (!out[emp][code] || String(r.updated_at || '') >= String(out[emp][code].__u || '')) {
      out[emp][code] = d; out[emp][code + '__u'] = String(r.updated_at || '');
    }
  });
  return out;
}

/** 一天等於幾小時（額度是「日」、系統記「時」，換算基準）。*/
/** 生理假 3 次內全薪的起始月份（出勤規範 3-7）。 */
var PAY_MENSTRUAL_FULL_FROM = '2026-11';
/** 生理假「一天算一次」的起算月份（Eason 2026-11-18：一天內不管請幾個小時、幾列都算一次；時數空白的列也算一次）。
 *  計算月份（或額度表的月份）早於它：照舊每列 ceil(時數/8)、空白 0 次。退回＝改成 '9999-12'。
 *  只動 leave 分頁（有日期）的列；手動工時是整月時數、沒有日期，維持 ceil(月合計/8)。 */
var PAY_MENSTRUAL_DAY_FROM = '2026-11';
function payMensDayOn_(ym) { return String(ym) >= PAY_MENSTRUAL_DAY_FROM; }
/** 正職／計時（生理假「計時人員不適用」用，2026-11-18）：主檔 is_full_time 寫 true／false 才算知道，空白或其他＝null（判斷不出來，不擋）。 */
function payFtKnown_(m) {
  if (!m) return null;
  if (m.is_full_time === true || m.is_full_time === false) return m.is_full_time;
  const v = String(m.is_full_time == null ? '' : m.is_full_time).trim().toLowerCase();
  return v === 'true' ? true : v === 'false' ? false : null;
}
/** 幾筆主檔的正職／計時：全部一致才算知道，有不一致或都空白＝null */
function payFtOfRows_(rows) {
  const vals = (rows || []).map(payFtKnown_);
  if (!vals.length || vals.some(function (v) { return v === null; })) return null;
  return vals.every(function (v) { return v === vals[0]; }) ? vals[0] : null;
}
/** 某位打卡同仁（me：emp_id、name；store：他打卡那家）的正職／計時：先找同店同工號的主檔，沒有再找別店「同工號也同姓名」的（同 payMineMaster_）；
 *  同一層找到好幾筆而說法不一致＝null。 */
function payFtOfMe_(me, store) {
  const rows = payRead('master').filter(function (m) { return String(m.emp_id) === String(me.emp_id); });
  const st = payStore(store), nm = String(me.name || '').trim();
  const same = rows.filter(function (m) { return payStore(m.store) === st; });
  if (same.length) return payFtOfRows_(same);
  return payFtOfRows_(rows.filter(function (m) { return nm && String(m.name || '').trim() === nm; }));
}
/** 「本月之前已用額度」同月以手動為準的起算月（2026-11-18 Eason「假別重複要修」）。跟生理假分開一個常數：兩件事可以各自退回。
 *  計算月份早於它＝照舊兩邊都加、手動列不比門市。退回＝改成 '9999-12'。 */
var PAY_LEAVE_DEDUP_FROM = '2026-11';
function payLeaveDedupOn_(ym) { return String(ym) >= PAY_LEAVE_DEDUP_FROM; }
/** 「僅 support」手動列（hours_manual='0'，payroll_support_decide 建的）：只帶支援時數，本店時數與假別照打卡歸集（payInputsBase） */
function payInputSupportOnly_(r) { return String(r.hours_manual == null ? '' : r.hours_manual).trim() === '0'; }
/** 時數換成額度用掉的「日」：生理假看次數不看時數，請 4H 也算一次（Eason 2026-10-23）。 */
function payLeaveQuotaDays_(code, h, dayH) {
  const days = payNum(h) / dayH;
  return (code === 'menstrual' && days > 0) ? Math.ceil(days) : days;
}
function payLeaveDayHours(cfg) {
  return payCfgPos_(cfg, 'daily_hours');
}

/** 算某員工各假別的已用額度與剩餘。
 *  ⚠ 跨店累計：與特休同一個原則（payEmpStores 掃歷任門市），調店不會讓額度歸零。
 *  回 { code: {used_days, cap_days, remain_days, basis, blocked, over_days} }
 *  basis 為 'event'（婚喪產這類一年可能發生多次的）→ blocked 永遠 false，只回數字供顯示，
 *  因為系統無法判斷「這是第幾次事件」，硬擋會擋錯真正該准的假。 */
function payLeaveUsage(empId, ym, types, cfg, storesMap, leavesByStore, spans) {
  const dayH = payLeaveDayHours(cfg);
  const year = String(ym || '').slice(0, 4);
  const used = {};        // code -> 已用「日」
  const perMonth = {};    // code -> { 'yyyy-MM': 日 }
  // 生理假一天算一次（PAY_MENSTRUAL_DAY_FROM 起）：同一天幾列都只算 1；手動工時（manual，沒有日期）照舊 ceil(月合計/8)，
  // 用「yyyy-MM#k」當代號放進 dates，讓送單端知道那個月已經用過。
  const mensDay = payMensDayOn_(ym), mensSeen = {}, mensDates = [];

  (leavesByStore || []).forEach(function (l) {
    if (String(l.emp_id) !== String(empId)) return;
    const d = String(l.date || '');
    const code = l.code;
    if (!code) return;
    let days = payLeaveQuotaDays_(code, l.hours, dayH);
    if (code === 'menstrual' && mensDay) {
      if (l.manual) {
        for (let k = 1; k <= days; k++) if (d.slice(0, 4) === year) mensDates.push(d.slice(0, 7) + '#' + k);
      } else {
        days = mensSeen[d] ? 0 : 1;
        if (days && d.slice(0, 4) === year) mensDates.push(d);
        mensSeen[d] = true;
      }
    }
    if (d.slice(0, 4) === year) used[code] = (used[code] || 0) + days;
    const m = d.slice(0, 7);
    if (!perMonth[code]) perMonth[code] = {};
    perMonth[code][m] = (perMonth[code][m] || 0) + days;
  });

  // 併入：家庭照顧假超過 7 日（出勤規範 3-11）、生理假超過 3 次，超過的部分才併入
  const merged = {};
  types.forEach(function (t) {
    if (!t.merge_into) return;
    if ((typeof payKzFrom_ === 'function' && typeof payIsKzType === 'function' && payKzFrom_() && payIsKzType(t))) return;   // 曠職列的「併入」開關開著時不算（同上，額度卡與送單擋的口徑也一樣）
    const u = used[t.code] || 0;
    const cap = t.cap_days;
    const over = (cap == null) ? 0 : Math.max(0, u - cap);
    const add = over;
    if (add > 0) merged[t.merge_into] = (merged[t.merge_into] || 0) + add;
  });

  const out = {};
  types.forEach(function (t) {
    const u = payR2((used[t.code] || 0) + (merged[t.code] || 0));
    let cap = t.cap_days;
    if (t.cap_basis === 'tenure') cap = null;   // 特休額度另由 payAnnualQuota 算，不在這裡擋
    const basis = t.cap_basis || '';
    const remain = (cap == null) ? null : payR2(cap - u);
    // 時數直接由「未取整的天數」換算再四捨五入到一位小數——先把天數取到兩位再 ×8
    // 會出現 44.5H→5.56 天→44.48H 這種誤差（2026-10-05 光復一位同仁事假）
    const uRaw = (used[t.code] || 0) + (merged[t.code] || 0);
    out[t.code] = {
      used_days: u,
      used_h: payR1(uRaw * dayH),
      cap_h: (cap == null) ? null : payR1(cap * dayH),
      remain_h: (cap == null) ? null : payR1((cap - uRaw) * dayH),
      cap_days: cap,
      remain_days: remain,
      basis: basis,
      over_days: (cap == null) ? 0 : payR2(Math.max(0, u - cap)),
      // 只有「曆年」與「每子女」制才硬擋；事件別（婚喪產檢）一年可能發生多次，擋了會擋錯
      blocked: (cap != null && (basis === 'calendar' || basis === 'child') && u >= cap),
      per_month: perMonth[t.code] || {},
      month_cap: t.cap_per_month,
    };
    // 生理假多帶次數與已用日期（2026-11-18；送單端用來判斷同一天、每月一次、第幾次）
    if (t.code === 'menstrual' && mensDay) {
      out[t.code].used_n = u;
      out[t.code].dates = mensDates.slice().sort();
    }
  });

  // 育嬰留停三條線
  const p = payParentalUsage(empId, spans, leavesByStore, dayH);
  if (out[PAY_PARENTAL.code]) {
    out[PAY_PARENTAL.code].parental = p;
    out[PAY_PARENTAL.code].blocked = p.blocked;
  }
  return out;
}

/** 育嬰留停額度：每一子女分開算。
 *  ①總額 24 個月（以日申請的天數換算成月一併計入）
 *  ②以日申請合計 30 日
 *  ③以月申請未滿 6 個月者以 2 次為限（6 個月以上不限次數）*/
function payParentalUsage(empId, spans, leavesByStore, dayH) {
  const byChild = {};
  function slot(c) {
    const k = String(c || '').trim() || '(未指定)';
    if (!byChild[k]) byChild[k] = { child: k, month_used: 0, day_used: 0, short_count: 0, spans: [] };
    return byChild[k];
  }
  (spans || []).forEach(function (s) {
    if (String(s.emp_id) !== String(empId)) return;
    if (String(s.code || '').trim() !== PAY_PARENTAL.code) return;
    const sl = slot(s.child);
    const unit = String(s.unit || 'month').trim();
    if (unit === 'day') {
      sl.day_used += payNum(s.days) || payLeaveSpanDays(s);
    } else {
      const mo = payNum(s.months) || payR2(payLeaveSpanDays(s) / 30);
      sl.month_used += mo;
      if (mo > 0 && mo < PAY_PARENTAL.short_month_len) sl.short_count += 1;
    }
    sl.spans.push(s);
  });
  // leave 分頁裡逐日填的育嬰假也算進「以日申請」
  (leavesByStore || []).forEach(function (l) {
    if (String(l.emp_id) !== String(empId)) return;
    if (l.code !== PAY_PARENTAL.code) return;
    slot(l.child).day_used += payNum(l.hours) / dayH;
  });

  const children = Object.keys(byChild).map(function (k) {
    const c = byChild[k];
    const totalMonths = payR2(c.month_used + c.day_used / 30);
    return {
      child: c.child,
      month_used: payR2(c.month_used),
      day_used: payR2(c.day_used),
      short_count: c.short_count,
      total_months: totalMonths,
      total_remain_months: payR2(PAY_PARENTAL.total_months - totalMonths),
      day_remain: payR2(PAY_PARENTAL.day_unit_cap - c.day_used),
      short_remain: PAY_PARENTAL.short_month_cap - c.short_count,
      over_total: totalMonths >= PAY_PARENTAL.total_months,
      over_day: c.day_used >= PAY_PARENTAL.day_unit_cap,
      over_short: c.short_count >= PAY_PARENTAL.short_month_cap,
    };
  });
  // 任何一個子女的額度還沒用完 → 不擋（因為新的一胎會有新額度）
  const blocked = children.length > 0 && children.every(function (c) { return c.over_total; });
  return { children: children, blocked: blocked, rule: PAY_PARENTAL };
}

/** 區間天數（含頭尾），start/end 任一為空回 0。*/
function payLeaveSpanDays(s) {
  const a = payDateStr(s.start), b = payDateStr(s.end);
  if (!a || !b) return 0;
  const d1 = new Date(a + 'T00:00:00'), d2 = new Date(b + 'T00:00:00');
  if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return 0;
  return Math.max(0, Math.round((d2 - d1) / 86400000) + 1);
}

/* ═══════════════════ 跨店支援自動帶入（2026-11-05，docs/support-auto）═══════════════════
 * 2026-11 起：同仁在「同組其他店」主管已核定的時數，計算時自動帶進跨店支援（auto 列）。
 * 認人＝管理系統「同仁名單 → 打卡對照」快照（payroll_xmap，confirmed 才算），不用姓名。
 * ⚠ 放在 payR0～Handlers 之間（payroll_mock.js 只抽這段）：這裡不准直接用 payStore／payRead／payClockRead，
 *   讀資料一律由 paySupportAuto_（包裝）傳進 paySupportAutoCore_（純函式），本段其餘都是純函式。
 * ⚠ ym < PAY_XSUP_FROM 一律不動作（回 null），輸出與改版前逐欄相同（tests/support-auto-regression.test.js 守）。
 * ⚠ 去重與「本人在本店的帳號」一律比打卡表（clock_ss_id），不比門市代碼（SSLHQ／MZTHQ 與 HQ 共用一份打卡表）。 */
var PAY_XSUP_FROM = '2026-11';
/* 支援門市的「上班忘刷卡／下班忘刷卡／第N段上班忘刷卡／第N段下班忘刷卡」也算忘刷（payXsupForgetCards_）的起始月份。
 * 主管 2026-12-05 定案、2026-11 薪資起（跟支援門市併績效 PAY_RULES4_FROM 同月）。要退回：改晚（例 '9999-12'）＝回到只認「…無打卡」。 */
var PAY_XSUP_FORGET_CARD_FROM = '2026-11';
/* 舊手填列只有中文門市名（payroll.html 舊 STORES 下拉＋早期簡寫）→ 薪酬門市代碼。
 * 比對前去掉所有空白。認不出來的一律不猜：該人本月整個不自動帶入（manual_unresolved，spec §7-1）。
 * ⚠「光復」單獨兩字不收：小辛辣光復／墨竹亭光復都叫光復，猜錯就是付錯店。 */
var PAY_SUPPORT_NAME_ALIAS = {
  '小辛辣光復': 'SSLGF', '麻的小辛辣光復': 'SSLGF', '小辛辣新竹光復': 'SSLGF',
  '墨竹亭金山': 'MZTJS', '墨金': 'MZTJS',
  '墨竹亭光復': 'MZTGF', '墨復': 'MZTGF',
  '墨竹亭六張犁': 'MZTLZL',
  '央廚': 'CF', '中央廚房': 'CF',
};
function payXsupOn_(ym) { return String(ym || '') >= PAY_XSUP_FROM; }
function payXsupCode_(v) { return String(v == null ? '' : v).trim().toUpperCase(); }
/** 主檔／工時列的門市（空白＝預設店，與 payStore 同口徑；payStore 不在 mock 切片內所以自己寫） */
function payXsupRowStore_(v) {
  const c = payXsupCode_(v);
  return c || (typeof PAY_DEFAULT_STORE !== 'undefined' ? PAY_DEFAULT_STORE : 'SSLGF');
}
/** 打卡編號比對用（spec 審查 #5）：字串化、去空白、去前導零（Sheets 會把 '007' 轉成數字 7）。xmap 與 approved 兩邊都過這一支。 */
function payXsupId_(v) {
  const t = String(v == null ? '' : v).trim();
  return /^\d+$/.test(t) ? String(t.replace(/^0+(?=\d)/, '')) : t;
}
function payXsupBool_(v) { return v === true || String(v == null ? '' : v).trim().toLowerCase() === 'true'; }
/** 同組判斷（spec §1.1）：任一為 *，或兩者非空且相等。空白＝自己一組。 */
function paySameGroup_(a, b) {
  a = String(a == null ? '' : a).trim(); b = String(b == null ? '' : b).trim();
  if (a === '*' || b === '*') return true;
  return !!a && a === b;
}
/** 門市表 → { 代碼大寫: row } */
function payXsupStoreBy_(stores) {
  const by = {};
  (stores || []).forEach(function (s) { const c = payXsupCode_(s && s.code); if (c) by[c] = s; });
  return by;
}
/** 打卡表的識別：有 clock_ss_id 就用它；預設店留空＝本系統所在試算表；其他店留空＝沒有打卡（回 ''）。 */
function payXsupClockKey_(code, storeBy) {
  const c = payXsupCode_(code), row = storeBy[c];
  const id = row ? String(row.clock_ss_id || '').trim() : '';
  if (id) return 'ID:' + id;
  return c === payXsupRowStore_('') ? 'LOCAL' : '';
}
/** 支援列 → 門市代碼。新列看 code；舊列只有中文名 → 別名表／門市表的名稱／代碼本身。認不出回 ''。 */
function paySupportCode_(s, storeBy) {
  if (!s) return '';
  const c = payXsupCode_(s.code);
  if (c && storeBy[c]) return c;
  const raw = String(s.store == null ? '' : s.store).replace(/\s+/g, '');
  if (!raw) return '';
  if (PAY_SUPPORT_NAME_ALIAS[raw]) return PAY_SUPPORT_NAME_ALIAS[raw];
  const up = raw.toUpperCase();
  if (storeBy[up]) return up;
  const codes = Object.keys(storeBy);
  for (let i = 0; i < codes.length; i++) {
    if (String(storeBy[codes[i]].name || '').replace(/\s+/g, '') === raw) return codes[i];
  }
  return '';
}
/** 空白的支援列（剛按「＋新增支援」還沒填）：不算認不出門市 */
function paySupportBlank_(s) {
  return !s || (!String(s.store == null ? '' : s.store).trim() && !String(s.code == null ? '' : s.code).trim()
    && !payNum(s.hours) && (s.amount === '' || s.amount == null || !payNum(s.amount)));
}
function payXsupIsAuto_(s) { return !!s && (s.auto === true || String(s.auto) === 'true'); }
/** 每人「別家門市核定」可帶入的時數合計（byEmp[].stores，不含跨組與 dup_pay）。過期判斷只看這個，手填怎麼改都不影響。 */
function payXsupAutoSums_(auto) {
  const o = {};
  Object.keys((auto && auto.byEmp) || {}).forEach(function (k) {
    o[k] = payR2((auto.byEmp[k].stores || []).reduce(function (t, x) { return t + payNum(x.hours); }, 0));
  });
  return o;
}
/** 存檔前整理支援列（spec §3.3）：丟掉 auto 列，手填列只留白名單欄位（逐日明細等顯示用欄位不落地）。 */
function paySupportStrip_(list) {
  return (Array.isArray(list) ? list : []).filter(function (s) { return s && typeof s === 'object' && !payXsupIsAuto_(s); })
    .map(function (s) {
      const o = { store: s.store == null ? '' : s.store, hours: s.hours, rate: s.rate, amount: s.amount == null ? '' : s.amount };
      if (s.code != null && String(s.code).trim()) o.code = payXsupCode_(s.code);
      if (s.keep === true || String(s.keep) === 'true') { o.keep = true; o.auto_h = payR2(payNum(s.auto_h)); }
      return o;
    });
}

/** 核定狀態字串「遲到5分、早退12分」→ 分鐘數（多項用「、」串，要逐項比，同 payCollect）。 */
function payLateEarlyMin_(st) {
  const o = { late: 0, early: 0 };
  String(st || '').split('、').forEach(function (part) {
    const m = String(part).match(/^(遲到|早退)(\d+(?:\.\d+)?)分/);
    if (m) o[m[1] === '遲到' ? 'late' : 'early'] += Number(m[2]);
  });
  return o;
}
/** 同組支援門市（會帶入時數的那些，不含跨品牌與 dup_pay）的遲到／早退分鐘合計。
 *  支援門市遲到也按分鐘扣（Eason 2026-11-07）；只進扣款、不進全勤（支援門市出勤不列入全勤，Eason 2026-11-05）。 */
function payXsupLateEarly_(entry) {
  const o = { late: 0, early: 0 };
  ((entry && entry.stores) || []).forEach(function (s) { o.late += payNum(s.late_min); o.early += payNum(s.early_min); });
  return { late: payR2(o.late), early: payR2(o.early) };
}

/**
 * 純函式本體（spec §3.1＋§7-3／5／9／11）。d＝{ xmap, stores, master, approvedMap(code), events(code), tsDate, today, days }。
 * 回 { empty, synced_at, byEmp:{ 本店emp_id: { stores:[{code,name,hours,days,pending_days}], cross:[…], dup:[code] } },
 *      unmapped:[{emp_no,acct_store,emp_id}], dup_pay:[{emp_id,code}], pending:[{emp_id,code,days}] }；ym < 生效月回 null。
 */
/** 打卡對照哪些列算數——跨店支援自動帶入與跨帳號重複檢查（payDupXacctStore_）共用這兩支，認人口徑只有一份（2026-11-23 驗收）：
 *  payXsupPayRows_＝排除 acct_only；payXsupConfirmed_＝state 是 confirmed（空白當 confirmed，同改版前的寫法；大小寫不同不算）。 */
function payXsupPayRows_(xmap) { return (xmap || []).filter(function (r) { return !payXsupBool_(r.acct_only); }); }
function payXsupConfirmed_(r) { return String(r.state || 'confirmed').trim() === 'confirmed'; }
function paySupportAutoCore_(ym, home, d) {
  if (!payXsupOn_(ym)) return null;
  home = payXsupCode_(home);
  const storeBy = payXsupStoreBy_(d.stores);
  const homeKey = payXsupClockKey_(home, storeBy);
  const homeGroup = storeBy[home] ? storeBy[home].support_group : '';
  // acct_only 列只給打卡店提醒：不算「已同步」、不進計薪（Fable 複審 #4）
  const xmap = payXsupPayRows_(d.xmap);
  let synced = '';
  xmap.forEach(function (r) { const t = String(r.synced_at || ''); if (t > synced) synced = t; });
  const out = { empty: !xmap.length, synced_at: synced, byEmp: {}, unmapped: [], dup_pay: [], dup_acct: [], pending: [] };
  // 同一個打卡帳號確認給兩個人（GPT #6）：兩邊都不帶入、列提醒，否則 8H 會發成 16H
  const owners = {};
  xmap.forEach(function (r) {
    if (!payXsupConfirmed_(r)) return;
    const k = (payXsupClockKey_(r.acct_store, storeBy) || payXsupCode_(r.acct_store)) + '|' + payXsupId_(r.emp_id);
    (owners[k] = owners[k] || {})[String(r.emp_no)] = true;
  });
  // 主檔（在職）依打卡表分：dup_pay 要看「用同一份打卡表的門市」有沒有同一個編號
  const masterByKey = {}, homeMaster = {};   // homeMaster：正規化編號 → 主檔上的原編號
  (d.master || []).forEach(function (m) {
    const st = payXsupRowStore_(m.store), id = payXsupId_(m.emp_id);
    // 本店的人跟計薪名單同一個判斷（payInRosterYm_）：在職，或已停用但離職日在這個月——月中離職停用後，離職當月的支援照樣帶入
    if (st === home && payInRosterYm_(m, ym)) homeMaster[id] = String(m.emp_id == null ? '' : m.emp_id).trim();
    if (String(m.active).toLowerCase() !== 'true') return;   // dup_pay 照舊只看在職（GPT #11：空白／1 兩邊都不算在職）
    const k = payXsupClockKey_(st, storeBy);
    if (k) (masterByKey[k] = masterByKey[k] || {})[id] = true;
  });
  const mapCache = {}, evCache = {};
  function approvedOf(code, key) {   // { 日期: { 正規化編號: 核定列 } }
    if (mapCache[key]) return mapCache[key];
    const raw = d.approvedMap(code) || {}, o = {};
    Object.keys(raw).forEach(function (day) {
      o[day] = {};
      Object.keys(raw[day] || {}).forEach(function (id) { o[day][payXsupId_(id)] = raw[day][id]; });
    });
    mapCache[key] = o;
    return o;
  }
  function pendingOf(code, key) {   // { emp_id: { 日期: true } }：本月有打卡、但主管還沒核定的日子
    if (evCache[key]) return evCache[key];
    const amap = approvedOf(code, key), o = {};
    (d.events ? (d.events(code) || []) : []).forEach(function (e) {
      const day = d.tsDate(e.ts);
      if (String(day).slice(0, 7) !== ym || (d.today && day >= d.today)) return;
      const id = payXsupId_(e.emp_id);
      if (amap[day] && amap[day][id]) return;
      (o[id] = o[id] || {})[day] = true;
    });
    evCache[key] = o;
    return o;
  }
  const groups = {};
  xmap.forEach(function (r) {
    if (payXsupCode_(r.pay_store) !== home) return;
    const state = String(r.state || 'confirmed').trim();
    if (state === 'suggested') { out.unmapped.push({ emp_no: String(r.emp_no), acct_store: payXsupCode_(r.acct_store), emp_id: String(r.emp_id) }); return; }
    if (!payXsupConfirmed_(r)) return;
    (groups[String(r.emp_no)] = groups[String(r.emp_no)] || []).push(r);
  });
  Object.keys(groups).forEach(function (no) {
    const accts = groups[no];
    const isHome = function (r) {
      const k = payXsupClockKey_(r.acct_store, storeBy);
      return homeKey ? k === homeKey : payXsupCode_(r.acct_store) === home;
    };
    const mine = accts.filter(function (r) { return isHome(r) && homeMaster[payXsupId_(r.emp_id)]; })[0];
    if (!mine) return;   // 本店主檔找不到本人：不帶入（spec §3.1-2）
    const empId = homeMaster[payXsupId_(mine.emp_id)];
    const entry = { stores: [], cross: [], dup: [] };
    const seen = {};
    accts.forEach(function (r) {
      if (isHome(r)) return;                         // 本店（含共用同一份打卡表的門市）＝不是支援
      if (payXsupBool_(r.not_support)) return;       // 個人例外（例：總部薪資、央廚打卡且已 Mirror）
      const S = payXsupCode_(r.acct_store), key = payXsupClockKey_(S, storeBy);
      if (!key || key === homeKey) return;
      const eid = payXsupId_(r.emp_id);
      if (Object.keys(owners[key + '|' + eid] || {}).length > 1) {
        if (!seen[key + '|' + eid]) out.dup_acct.push({ emp_id: empId, code: S, acct: String(r.emp_id) });
        seen[key + '|' + eid] = true;
        return;
      }
      if (seen[key + '|' + eid]) return;             // 共用打卡表：同一份表同一個帳號只算一次（§7-5）
      seen[key + '|' + eid] = true;
      const amap = approvedOf(S, key);
      let hours = 0, late = 0, early = 0; const days = [];
      const absD = [], fgD = []; let fgCards = 0;   // ②併績效：遲到／早退／忘刷的日子（看核定狀態，同本店 payCollect 的判斷）
      Object.keys(amap).sort().forEach(function (day) {
        if (String(day).slice(0, 7) !== ym || (d.until && day > d.until)) return;
        const rec = amap[day][eid];
        if (!rec) return;
        const le = payLateEarlyMin_(rec.status_text);
        late += le.late; early += le.early;
        if (payRules4On_(ym)) {
          const g = payXsupForgetCards_(rec.status_text, ym);   // 無打卡、整段沒打、2026-11 起含「…忘刷卡」（判斷只在這一支）
          if (g) { fgD.push(day); fgCards += g; }
          if (g || payHasLateEarly(rec.status_text).any) absD.push(day);
        }
        const h = payNum(rec.approved_hours);
        if (!h) return;
        hours += h;
        if (d.days) days.push({ date: day, periods: String(rec.periods || ''), hours: payR2(h), manager_name: String(rec.manager_name || '') });
      });
      const pend = Object.keys(pendingOf(S, key)[eid] || {}).length;
      const row = { code: S, name: String((storeBy[S] || {}).name || S), hours: payR2(hours), pending_days: pend,
                    late_min: payR2(late), early_min: payR2(early) };
      if (d.days) { row.days = days; row.acct = eid; }
      if (payRules4On_(ym)) { row.abs_dates = absD; row.forget_dates = fgD; row.forget_cards = fgCards; }
      if (pend) out.pending.push({ emp_id: empId, code: S, days: pend });
      if (!paySameGroup_(homeGroup, (storeBy[S] || {}).support_group)) { entry.cross.push(row); return; }
      if ((masterByKey[key] || {})[eid]) {           // 打卡店主檔也有他＝會被付兩次 → 不帶入、列待處理（§7-11）
        entry.dup.push(S); out.dup_pay.push({ emp_id: empId, code: S, hours: row.hours });
        return;
      }
      entry.stores.push(row);
    });
    out.byEmp[empId] = entry;
  });
  return out;
}

/** 跨品牌打卡、本店（打卡店 S）沒有主檔的人（spec §3.4 cross_no_master，在 S 端看）。純函式，d 同上。 */
function payCrossIncomingCore_(ym, S, d) {
  if (!payXsupOn_(ym)) return [];
  S = payXsupCode_(S);
  const storeBy = payXsupStoreBy_(d.stores);
  const sKey = payXsupClockKey_(S, storeBy), sGroup = (storeBy[S] || {}).support_group;
  if (!sKey || !String(sGroup == null ? '' : sGroup).trim()) return [];
  const have = {};
  (d.master || []).forEach(function (m) {
    if (String(m.active).toLowerCase() !== 'true') return;
    if (payXsupClockKey_(payXsupRowStore_(m.store), storeBy) === sKey) have[payXsupId_(m.emp_id)] = true;
  });
  let amap = null;
  const out = [], seen = {};
  (d.xmap || []).forEach(function (r) {
    if (String(r.state || 'confirmed').trim() !== 'confirmed' || payXsupBool_(r.not_support)) return;
    if (payXsupClockKey_(r.acct_store, storeBy) !== sKey) return;
    const P = payXsupCode_(r.pay_store), pGroup = (storeBy[P] || {}).support_group;
    if (payXsupClockKey_(P, storeBy) === sKey) return;
    if (!String(pGroup == null ? '' : pGroup).trim() || paySameGroup_(pGroup, sGroup)) return;
    const eid = payXsupId_(r.emp_id);
    if (have[eid] || seen[eid]) return;
    if (!amap) {
      const raw = d.approvedMap(S) || {};
      amap = {};
      Object.keys(raw).forEach(function (day) { amap[day] = {}; Object.keys(raw[day] || {}).forEach(function (id) { amap[day][payXsupId_(id)] = raw[day][id]; }); });
    }
    let h = 0;
    Object.keys(amap).forEach(function (day) {
      if (String(day).slice(0, 7) === ym && amap[day][eid]) h += payNum(amap[day][eid].approved_hours);
    });
    if (!h) return;
    seen[eid] = true;
    out.push({ emp_id: String(r.emp_id).trim(), pay_store: P, hours: payR2(h) });
  });
  return out;
}

/**
 * 一位同仁的支援列合併（spec §3.2＋§7-1／2／12）。純函式。
 * support＝工時列（或前端送來）的支援陣列；entry＝paySupportAutoCore_ 的 byEmp[emp]（可為 undefined）；e＝主檔列。
 * ctx＝{ home, storeBy }。回 { support, diffs, unresolved, cross }。
 * ·auto 列一律先丟掉再重算（舊頁面送上來的凍結值不算數）。
 * ·有任一手填列認不出門市 → 整個人不帶入（unresolved）。
 * ·手填列的門市與本店不同組 → cross（前端標紅擋存檔／重算）；兩邊都還沒設 support_group 時不判（上線過渡期不誤擋）。
 * ·有手填且時數相同 → 不動；不同 → 不動、列差異（keep＋auto_h＝這次打卡值 → 不再提醒）；沒有手填 → 加 auto 列。
 * ·費率（4B）：正職＝主檔 ot_rate；計時＝主檔 wage（不含本月 wage_override 與加給）。
 */
function payMergeSupport_(support, entry, e, ctx) {
  const manual = (support || []).filter(function (s) { return !payXsupIsAuto_(s); });
  const out = { support: manual.slice(), diffs: [], unresolved: false, cross: [] };
  const storeBy = ctx.storeBy || {}, home = payXsupCode_(ctx.home);
  const homeGroup = String((storeBy[home] || {}).support_group || '').trim();
  let unresolved = false;
  const codes = manual.map(function (s) {
    if (paySupportBlank_(s)) return '';
    const c = paySupportCode_(s, storeBy);
    if (!c) unresolved = true;
    return c;
  });
  const isCross = codes.map(function (c) {
    if (!c || c === home) return false;
    const g = String((storeBy[c] || {}).support_group || '').trim();
    return !!(homeGroup && g && !paySameGroup_(homeGroup, g));
  });
  codes.forEach(function (c, i) { if (isCross[i] && out.cross.indexOf(c) < 0) out.cross.push(c); });
  /* 跨品牌手填列不計（審查 #3）：2026-11 起由打卡那家店發薪，原店再算就付兩次。
     ctx.dropCross（＝對照已同步）才剔除；剔除的列放 crossRows，畫面另外標紅給人移除。 */
  if (ctx.dropCross) {
    out.crossRows = manual.filter(function (s, i) { return isCross[i]; });
    out.support = manual.filter(function (s, i) { return !isCross[i]; });
  }
  if (unresolved) { out.unresolved = true; return out; }
  if (!entry || !e) return out;
  const ft = String(e.is_full_time).toLowerCase() === 'true' || e.is_full_time === true;
  const rate = ft ? payNum(e.ot_rate) : payNum(e.wage);
  (entry.stores || []).forEach(function (a) {
    const idx = [];
    codes.forEach(function (c, i) { if (c === a.code) idx.push(i); });
    if (!idx.length) {
      if (payNum(a.hours) > 0) out.support.push({ code: a.code, store: a.name, hours: payR2(a.hours), rate: rate, amount: '', auto: true });
      return;
    }
    const mh = payR2(idx.reduce(function (t, i) { return t + payNum(manual[i].hours); }, 0));
    const ah = payR2(a.hours);
    if (mh === ah) return;
    const kept = idx.every(function (i) {
      const s = manual[i];
      return (s.keep === true || String(s.keep) === 'true') && s.auto_h !== '' && s.auto_h != null && payR2(payNum(s.auto_h)) === ah;
    });
    if (kept) return;
    out.diffs.push({ code: a.code, name: a.name, manual: mh, auto: ah });
  });
  return out;
}

/**
 * 把自動帶入套到整份工時（payroll_month／payroll_inputs 顯示用，也給計算用）。純函式。
 * inputs＝{emp:{…support}}（就地改 support）；master＝本店主檔列；auto＝paySupportAutoCore_ 的結果；
 * incoming＝payCrossIncomingCore_ 的結果。回 support_auto（前端提醒列與逐日明細用）。
 */
function payApplySupportAuto_(inputs, master, auto, ctx, incoming) {
  const sa = { synced_at: auto.synced_at, empty: auto.empty, diffs: [], auto_h: payXsupAutoSums_(auto), pending_days: auto.pending.slice(),
               unmapped: auto.unmapped.slice(), detail: {},
               warn: { manual_unresolved: [], cross_manual: [], dup_pay: auto.dup_pay.slice(), dup_acct: (auto.dup_acct || []).slice(), cross_no_master: incoming || [], support_error: [] } };
  const mBy = {};
  (master || []).forEach(function (m) { mBy[String(m.emp_id).trim()] = m; });
  const ids = {};
  Object.keys(inputs).forEach(function (k) { ids[k] = true; });
  Object.keys(auto.byEmp).forEach(function (k) { if (mBy[k]) ids[k] = true; });
  Object.keys(ids).forEach(function (emp) {
    const e = mBy[String(emp).trim()];
    const A = inputs[emp] || (inputs[emp] = { hours: 0, extra_ot: 0, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0,
                                             annual_h: 0, deduct_days: 0, work_days: 0, support: [] });
    if (A.support_error) { sa.warn.support_error.push(emp); return; }   // 支援欄壞掉的人一律不帶入（前端會擋存檔；審查 #2）
    const ent = auto.byEmp[String(emp).trim()];
    const r = payMergeSupport_(A.support || [], ent, e, ctx);
    // 畫面用：剔除的跨品牌列照樣放回去、標 cross（存檔時 paySupportStrip_ 會去掉這個標記；前端標紅擋存檔）
    const shown = r.support.concat((r.crossRows || []).map(function (x) { return Object.assign({}, x, { cross: true }); }));
    if (A.support !== undefined || shown.length) A.support = shown;   // 沒有支援欄的人不多塞一個空陣列（輸出與改版前相同）
    if (r.unresolved) sa.warn.manual_unresolved.push(emp);
    r.cross.forEach(function (c) { sa.warn.cross_manual.push({ emp_id: emp, code: c }); });
    r.diffs.forEach(function (x) { sa.diffs.push({ emp_id: emp, code: x.code, name: x.name, manual: x.manual, auto: x.auto }); });
    if (ent) (ent.stores || []).concat(ent.cross || []).forEach(function (s) {
      if (s.days) (sa.detail[emp] = sa.detail[emp] || {})[s.code] = { name: s.name, hours: s.hours, days: s.days };
    });
  });
  return sa;
}

/* ═══════════════════ Handlers ═══════════════════ */

function handlePayrollSetup(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  return ensurePayrollSheets();
}

/* 帶入排班主檔＋(可選)當月紅字天數。
   ⚠ 排班資料由「前端(payroll.html)在瀏覽器讀 token-free Gist」後 POST 進來（body.employees／body.red_days），
   後端不做 UrlFetch——這樣後端就不需要 external_request 連外權限（免額外授權、攻擊面更小）。
   一鍵帶入：覆蓋排班有的欄位，缺口欄位保留既有(見 payMergeScheduleMaster)，帶入後仍可在薪資頁手動微調。*/

/* ═══════════════════ 同店同工號給了另一個人：薪資端擋（2027-01-02）BEGIN ═══════════════════
 * 規則（主管 2026-12-25「同一家店換人一律給新工號」；2027-01-02 四題定案）：人的識別＝店＋工號，姓名當核對碼。
 *   題 1：換人沿用舊工號 → 不存，請給新工號。
 *   題 2：只改姓名 → 先確認是同一個人（rename_confirm＋sig，重送帶 confirm_rename）才存、留操作紀錄；姓名和到職日一起改、或那位已離職（有離職日或已停用）→ 不存。
 *   題 4：同一個月名單裡真的有兩列同編號 → 整家店不能試算、不能鎖，直到會計改好；損益估算回 NO_DATA。
 * 為什麼：出勤、獎金、手動工時、明細、特休、匯款帳戶都以工號對人，兩列同工號時兩個人會各拿到兩人合計的時數。
 * 姓名一律用 payKzNm_ 比（全形半形、空白不算不同）。主檔已經存在、姓名沒變的列一律不查（現有「主檔與名冊同編號不同姓名」的人照常存）。
 * 其餘（新的編號、主檔那一列沒有姓名）不看改前改後，看「這個編號在這家店留下的東西是誰的」（payEmpHist_，2027-01-02 外部審查第 1 輪）：
 *   先清空姓名再填別人、刪掉舊列再新增、從打卡名冊建立、自動同步、整批夾帶別家店的列，都走同一支，而且在寫鎖內用當下的資料判斷。 */
/** 同店同編號兩列以上的：[{key:'店|編號', emp_id, names}]；沒有回 []。編號空白的有一列就算（emp_id 是 ''）：時數、明細都以編號對人，空白＝對不到人。 */
function payDupEmp_(rows) {
  const by = Object.create(null);
  (rows || []).forEach(function (m) {
    const id = String(m && m.emp_id != null ? m.emp_id : '').trim();
    const k = payStore(m && m.store) + '|' + id;
    (by[k] = by[k] || []).push(m || {});
  });
  return Object.keys(by).filter(function (k) { return by[k].length > 1 || k.slice(-1) === '|'; }).map(function (k) {
    return { key: k, emp_id: k.slice(k.indexOf('|') + 1), names: by[k].map(function (m) { return String(m.name || ''); }) };
  });
}
/** 前一位已停用、離職月也過了（不在這個月名單），同一個編號現在是名單裡的另一列：這個月只看名單裡那一列——
 *  「沒有算進薪資」「在職 0 天」「金額沒填」「有填眷屬」都不會拿前一位的資料來說。沒有同編號的人＝原陣列。 */
function payMasterLive_(rows, st, ym) {
  const dup = Object.create(null), live = Object.create(null);
  payDupEmp_((rows || []).filter(function (m) { return payStore(m.store) === st; })).forEach(function (x) { dup[x.emp_id] = 1; });
  if (!Object.keys(dup).length) return rows;
  rows.forEach(function (m) { const id = String(m.emp_id).trim(); if (dup[id] && payInRoster_(m, st, ym)) live[id] = 1; });
  return rows.filter(function (m) { return !live[String(m.emp_id).trim()] || payStore(m.store) !== st || payInRoster_(m, st, ym); });
}
function payDupEmpLine_(x) { return (x.emp_id ? '編號 ' + x.emp_id : '沒有編號') + '：' + x.names.map(function (n) { return n || '（沒有姓名）'; }).join('、'); }
/** save＝存主檔時擋下的（這次沒有儲存）；沒帶＝試算、鎖定時擋下的。 */
function payDupEmpErr_(list, save) {
  const two = list.filter(function (x) { return x.emp_id; }), no = list.filter(function (x) { return !x.emp_id; });
  const stop = save ? '這次沒有儲存' : '分不出時數、獎金是誰的，這家店先不能試算、也不能鎖定', end = save ? '再儲存。' : '，儲存後重新計算。';
  return { ok: false, error: 'master_dup_emp', cells: list.map(function (x) { return x.emp_id; }),
    list: list.map(function (x) { return { emp_id: x.emp_id, names: x.names }; }),
    message: (two.length ? '同一家店有兩個人用同一個員工編號，' + stop + '：' + two.map(payDupEmpLine_).join('；')
      + '。換人請給新工號：請到「員工設定」把後來的那一位改成新的編號（原本那一位離職了也要留著他自己的編號）' + end : '')
      + (no.length ? '薪資主檔有人的員工編號是空白，' + stop + '：' + no.map(payDupEmpLine_).join('；') + '。請到「員工設定」補上編號' + end : '') };
}
/** 兩邊姓名都有填而且不同。 */
function payEmpNameDiff_(a, b) { const x = payKzNm_(a), y = payKzNm_(b); return !!x && !!y && x !== y; }
/** 認人時會讀的表（寫鎖內要重讀最新的）：有姓名的＝薪資列、留停區間、假別事件、選舉假；只有編號的＝工時、手動明細、獎金；有同仁工號的＝打卡對照。 */
const PAY_EMP_HIST_KINDS_ = ['master', 'run', 'input', 'item', 'bonus', 'leave_span', 'leave_event', 'hol_emp', 'audit', 'xmap'];
/** 進寫鎖後、讀打卡端認人之前呼叫：丟掉這家店在鎖外（或這次請求前面）讀過的名冊、核定、門市設定（編號前綴、打卡表是哪一份），接下來讀到的才是現在的
 *  （2027-01-02 外部審查第 2 輪 B10：等寫鎖的時候別人剛好核定了前一位的工時）。門市換了打卡表才重開，沒換就沿用開好的那份。
 *  打卡端是各店自己的專案在寫、不拿這把鎖：讀完到存好之間才進來的核定擋不到，那等於「先存好主檔、之後才核定」，由開頁的姓名不同提醒（payApprovedNameDiff_）接手。
 *  先 payFlush_：名冊建立、自動同步在鎖外讀過同一批格子，正式環境會不會在同一次執行裡回舊值沒有驗過，送出排隊中的操作再讀是保險（第 3 輪 N13；不多讀表）。 */
function payEmpClockForget_(st) {
  payFlush_();
  const idOf = function () { return String((payStoreRow(st) || {}).clock_ss_id || ''); };
  const was = PAY_READ_CACHE.store ? idOf() : null;
  payInvalidate('store');
  if (PAY_SS_CACHE[st] && idOf() !== was) delete PAY_SS_CACHE[st];
  ['roster', 'approved'].forEach(function (t) { delete PAY_CLOCK_CACHE[st + '|' + t]; delete PAY_CLOCK_MISSING[st + '|' + t]; });
}
/** 本店打卡端跟編號有關、有姓名的兩張：名冊、核定 → {prefix, roster, approved}；沒連打卡＝null；讀不到、或連名冊分頁都沒有＝{ok:false}（不當成沒有人用過）。
 *  申請單不看：有上過班的人一定有核定；打卡紀錄（events）只有編號、新人第一天就會有，分不出是誰，也不看。 */
function payEmpClockOf_(st) {
  try {
    if (!payHasClock(st)) return null;
    const roster = payClockRead(st, 'roster') || [];
    if (payClockMissing_(st, 'roster')) throw new Error('沒有名冊分頁');
    return { prefix: String((payStoreRow(st) || {}).emp_prefix || '').trim(), roster: roster, approved: payClockRead(st, 'approved') || [] };
  } catch (e) { return { ok: false, error: 'clock_read_failed', message: '讀不到本店打卡名冊或核定，沒辦法確認新的員工編號有沒有別人用過，這次沒有儲存，請再按一次' }; }
}
/** 打卡對照裡，本店打卡表的帳號 id 掛在哪幾個同仁工號 → [{no, sup:[{code, acct}]}]（2027-01-02 外部審查第 3 輪 B12）。
 *  sup＝那個工號在別家店、時數會帶進本店這個編號的支援帳號；條件照 paySupportAutoCore_（計薪店＝本店、已確認、不是 acct_only、不是 not_support、不同一份打卡表），
 *  差別只有跨品牌的也算（現在不帶錢，但一樣是「這個編號是誰的」）。對照沒有姓名，主檔沒有同仁工號，所以只有自動同步（名單帶 emp_no）能直接比。 */
function payEmpXmapOf_(st, id) {
  const storeBy = payXsupStoreBy_(payRead('store')), home = payXsupCode_(st), homeKey = payXsupClockKey_(home, storeBy), key = payXsupId_(id), by = Object.create(null);
  const isHome = function (r) { return homeKey ? payXsupClockKey_(r.acct_store, storeBy) === homeKey : payXsupCode_(r.acct_store) === home; };
  const isMe = function (r) { return isHome(r) && payXsupId_(r.emp_id) === key; };
  payXsupPayRows_(payRead('xmap')).forEach(function (r) {
    if (!payXsupConfirmed_(r)) return;
    const no = String(r.emp_no == null ? '' : r.emp_no).trim();
    (by[no] = by[no] || []).push(r);
  });
  return Object.keys(by).filter(function (no) { return by[no].some(isMe); }).map(function (no) {
    const mine = by[no].filter(function (r) { return payXsupCode_(r.pay_store) === home; });
    return { no: no, sup: !mine.some(isMe) ? [] : mine.filter(function (r) {
      return !isHome(r) && !payXsupBool_(r.not_support) && !!payXsupClockKey_(r.acct_store, storeBy);
    }).map(function (r) { return { code: payXsupCode_(r.acct_store), acct: payXsupId_(r.emp_id) }; }) };
  });
}
function payEmpNo_(v) { return payXsupId_(v).toUpperCase(); }
/** 「同仁工號 E1（另有 央廚 的支援帳號）」 */
function payEmpXmapTxt_(x) {
  const names = [];
  x.sup.forEach(function (a) { const n = String((payStoreRow(a.code) || {}).name || a.code); if (names.indexOf(n) < 0) names.push(n); });
  return '同仁工號 ' + x.no + (names.length ? '（另有 ' + names.join('、') + ' 的支援帳號）' : '');
}
/** 認人的唯一判斷：編號 id 在 st 這家店留下的東西是誰的（存主檔、從打卡名冊建立、自動同步都走這支）。回 { other, from, anon, xmap, both, rost }：
 *   other＋from＝有一筆是別人的姓名（from：run 薪資紀錄、leave 假別登記、clock 打卡名冊、approved 打卡核定）→ 不可以給 name。
 *     四類各看各的，任何一類指向別人就擋；同一類或別類「也有 name 自己的紀錄」不能抵銷（2027-01-02 外部審查第 2 輪 B9：以前有本人的薪資列就降級成問一聲）；
 *   anon＝有查不到是誰的東西（工時、手動明細、獎金，或沒寫姓名的列）→ 要問。工時、明細、獎金在「同一個月有 name 自己的薪資列」時是他的，不問；別的月份的薪資列不算數；
 *   xmap＝打卡對照裡這個編號掛在誰身上（payEmpXmapOf_）。知道 name 的同仁工號 no（自動同步）→ 只留「掛在別的工號」的，有就不可以給 name；
 *     不知道（no 沒帶：存主檔、名冊建立）→ 只留「有別家店支援帳號、時數會帶進來」的，要問。一般人在對照裡都有自己那一列，不能有列就問；
 *   both、rost 只決定被擋時講哪一句，不影響擋不擋：both＝薪資紀錄、假別、打卡核定裡同時有 name 和別人（值＝別人的姓名），可能是改過名 → payEmpBothMsg_；
 *     打卡名冊不算，它只代表「現在誰拿這個編號」，換人時上面本來就是新人自己。rost＝名冊上這個編號已經是 name → 給新工號時打卡端也要一起換（payEmpClockTip_）。
 *  name 空白＝任何有姓名的紀錄都算別人。 */
function payEmpHist_(st, id, name, clock, no) {
  const me = payKzNm_(name), o = { other: '', from: '', anon: false, both: '', rost: false }, own = Object.create(null);   // own＝有本人薪資列的月份
  let mine = false, old = '';   // 名冊以外的三類裡：有沒有 name 自己、別人是誰
  const idOf = function (r) { return String(r && r.emp_id != null ? r.emp_id : '').trim(); };
  const here = function (r) { return idOf(r) === id && payStore(r.store) === st; };
  const see = function (rows, from) {
    let last = '';
    rows.forEach(function (r) {
      const n = payKzNm_(r.name);
      if (!n) { if (from !== 'clock') o.anon = true; }   // 名冊列沒有姓名不算資料
      else if (n !== me) last = String(r.name);
      else if (from === 'clock') o.rost = true;
      else { mine = true; if (from === 'run') own[String(r.ym)] = 1; }
    });
    if (last && !o.other) { o.other = last; o.from = from; }
    if (last && !old && from !== 'clock') old = last;
  };
  see(payRead('run').filter(here), 'run');
  see(payRead('leave_span').concat(payRead('leave_event'), payHolEmpRows_()).filter(here), 'leave');
  if (clock) {
    const hit = function (r) { const c = idOf(r); return !!c && (c === id || (!!clock.prefix && clock.prefix + c === id)); };
    see(clock.roster.filter(hit), 'clock');
    see(clock.approved.filter(hit), 'approved');
  }
  const loose = function (r) { return here(r) && !own[String(r.ym)]; };
  if (payRead('input').some(loose) || payRead('bonus').some(loose) || payRead('item').some(function (r) { return String(r.source) === 'manual' && loose(r); })) o.anon = true;
  if (mine) o.both = old;
  o.xmap = payEmpXmapOf_(st, id).filter(function (x) { return no === undefined ? x.sup.length > 0 : payEmpNo_(x.no) !== payEmpNo_(no); });
  return o;
}
/** 表上已經有兩列同編號、這次只送其中一位（會計正在改好它）：姓名剛好對到一列 → 只留那一列當「原本的值」（職務加給、眷屬、匯款帳戶才對得到人）。
 *  沒有重複、對不到、或兩列同名 → 原樣（後面照舊擋）。 */
function payDupPick_(cur, mine, key) {
  const drop = [];
  payDupEmp_(cur).forEach(function (x) {
    const ms = mine.filter(function (m) { return key(m) === x.key; });
    if (ms.length !== 1 || !payKzNm_(ms[0].name)) return;
    const rows = cur.filter(function (r) { return key(r) === x.key; });
    const hit = rows.filter(function (r) { return payKzNm_(r.name) === payKzNm_(ms[0].name); });
    if (hit.length === 1) rows.forEach(function (r) { if (r !== hit[0]) drop.push(r); });
  });
  return drop.length ? cur.filter(function (r) { return drop.indexOf(r) < 0; }) : cur;
}
/** 存檔前逐列認人，要在寫鎖內、還沒寫任何東西之前呼叫（mine＝要寫進去的列、cur＝鎖內重讀的主檔、confirm＝畫面送回的指紋）。
 *  clocks＝{店: 鎖內讀好的 payEmpClockOf_}，沒有的店要用到才讀（照每一列要寫進去的店，一批可以帶好幾家）：既有的列姓名都沒變＝一張都不讀。
 *  回 {block:[{emp_id, old, name, why, store?}], ask:[同], sig, confirmed, err}。store 只在不是 st 那家時帶；err＝打卡端讀不到，不可以存。
 *  why：擋＝left／hire／dup／blank（姓名清空，或沒填姓名就用別人用過的編號）、run／leave／clock／approved（payEmpHist_ 的 from）；
 *       問＝rename（只改姓名）、input（有資料、查不到是誰的）、xmap（打卡對照掛在某個有支援帳號的同仁工號，那一項多帶 xmap＝說明文字）。 */
function payEmpReused_(mine, cur, st, clocks, confirm) {
  const block = [], ask = [];
  let err = null;
  mine.forEach(function (m) {
    if (err) return;
    const ms = payStore(m.store), id = String(m.emp_id).trim(), me = payKzNm_(m.name);
    const was = cur.filter(function (r) { return payStore(r.store) === ms && String(r.emp_id).trim() === id; }), named = was.filter(function (r) { return payKzNm_(r.name); });
    const put = function (to, why, old) {
      const x = { emp_id: id, old: String(old || ''), name: String(m.name || ''), why: why };
      if (ms !== st) x.store = ms;
      to.push(x);
    };
    if (named.length) {
      if (named.some(function (r) { return payKzNm_(r.name) === me; })) return;   // 姓名沒變
      const r = named[named.length - 1];
      if (!me) put(block, 'blank', r.name);   // 姓名清空＝把「這個編號是誰的」抹掉，下一次就能填別人（匯款帳戶還留在那一列）
      else if (named.length > 1) put(block, 'dup', r.name);
      else if (payDateStr(r.leave_date) || !payMsyncOn_(r)) put(block, 'left', r.name);
      else if (payMsyncYmd_(r.hire_date) !== payMsyncYmd_(m.hire_date)) put(block, 'hire', r.name);
      else put(ask, 'rename', r.name);
      return;
    }
    if (!me && was.length) return;   // 本來就沒有姓名、這次也沒填：填姓名那一次再查
    if (!(ms in clocks)) { payEmpClockForget_(ms); clocks[ms] = payEmpClockOf_(ms); }
    if (clocks[ms] && clocks[ms].ok === false) { err = clocks[ms]; return; }
    const h = payEmpHist_(ms, id, m.name, clocks[ms]);
    if (h.other) { put(block, me ? h.from : 'blank', h.other); const b = block[block.length - 1]; if (h.both) b.both = h.both; if (h.rost) b.rost = true; }   // both、rost：只用來選訊息
    else {
      const anon = h.anon || was.some(function (r) { return !payBankBlank_(r.bank_json); });
      if (!me) { if (anon || h.xmap.length) put(block, 'blank', ''); return; }
      if (anon) put(ask, 'input', '');
      h.xmap.forEach(function (x) { put(ask, 'xmap', ''); ask[ask.length - 1].xmap = payEmpXmapTxt_(x); });
    }
  });
  const sig = ask.length ? payHash16_(JSON.stringify([st, ask.map(function (x) { return [x.emp_id, x.why, x.old, x.name].concat(x.store ? [x.store] : [], x.xmap ? [x.xmap] : []); })])) : '';
  return { block: block, ask: ask, sig: sig, confirmed: !!sig && String(confirm || '') === sig, err: err };
}
/** 換人、而打卡名冊上這個編號已經是新人：只在薪資端給新編號沒用，打卡端要一起換。這時也不能叫人把姓名改回舊的（名冊是新姓名，一樣會被擋）。 */
function payEmpClockTip_(id) {
  return '編號 ' + id + ' 的打卡帳號也要一起換成新編號，否則出勤帶不到；如果其實是同一個人改過名，請通知資訊部';
}
/** 薪資紀錄、假別、打卡核定裡本來就有兩個姓名、這次送的是其中一個（改過名後主檔那一列被刪掉又加回，或編號早就給過兩個人）：分不出是哪一種，照樣擋，
 *  但不能叫人改回舊姓名（舊姓名一樣會被擋），也不能叫人自己給新編號（打卡端還是原本的編號，出勤帶不到）→ 找資訊部。 */
function payEmpBothMsg_(id, name, old) {
  return '編號 ' + id + ' 在本店的歷史紀錄裡有不同姓名（「' + name + '」和「' + old + '」，可能是改過名，也可能是換過人），系統無法確認是不是同一個人。請通知資訊部處理，先不要改姓名，也不要自己另給編號（打卡端還是原本的編號，出勤會帶不到）';
}
function payEmpReusedErr_(all) {
  const both = all.filter(function (x) { return x.both; }), list = all.filter(function (x) { return !x.both; });
  const WHY = { left: '（已離職或停用）', hire: '（姓名和到職日一起改了）', run: '（本店薪資紀錄）', leave: '（本店假別登記）', clock: '（本店打卡名冊）', approved: '（本店打卡核定）' };
  const has = function (a) { return list.some(function (x) { return a.indexOf(x.why) >= 0; }); };
  return { ok: false, error: 'emp_reused', cells: all.map(function (x) { return x.emp_id; }), list: all,
    message: '這次沒有儲存。' + both.map(function (x) { return (x.store ? x.store + ' ' : '') + payEmpBothMsg_(x.emp_id, x.name, x.both) + '。'; }).join('') + (!list.length ? '' : '換人請給新工號，不能沿用別人用過的編號：' + list.map(function (x) { return (x.store ? x.store + ' ' : '') + '編號 ' + x.emp_id + ' 原本' + (x.old ? '是「' + x.old + '」' : '就有資料、查不到是誰的') + (WHY[x.why] || '') + '，這次是「' + (x.name || '（空白）') + '」'; }).join('；')
      + '。' + (has(['hire']) ? '如果是同一個人改姓名，請先只改姓名存一次，到職日另外再改。' : '')
      + (has(['blank']) ? '姓名不能空白；離職的人請填離職日，那一列要留著。' : '')
      + (has(['left', 'hire']) ? '換人時，新人的打卡帳號如果已經用了這個編號，也要一起換成新編號，否則出勤帶不到。' : '')   // 這兩種在主檔就擋下、沒讀名冊（不為了訊息多讀表），所以寫「如果」
      + list.filter(function (x) { return x.rost; }).map(function (x) { return (x.store ? x.store + ' ' : '') + payEmpClockTip_(x.emp_id) + '。'; }).join('')
      + (list.some(function (x) { return !x.rost && ['run', 'leave', 'clock', 'approved'].indexOf(x.why) >= 0; }) ? '如果只是姓名寫法不同，請改成跟原本一樣再存。' : '')) };
}
function payRenameAskMsg_(list) {
  return '請先確認下面是同一個人：\n' + list.map(function (x) {
    const id = (x.store ? x.store + ' ' : '') + '編號 ' + x.emp_id;
    return x.why === 'input' ? '・' + id + '「' + x.name + '」：這個編號以前就有工時、獎金、加扣或匯款帳戶，查不到是誰的'
      : x.why === 'xmap' ? '・' + id + '「' + x.name + '」：打卡對照裡這個編號是' + x.xmap + '，存了以後別家店的支援時數會算給這位；請對一下這位的同仁工號是不是這一個'
      : '・' + id + '：「' + x.old + '」改成「' + x.name + '」';
  }).join('\n') + '\n\n同一個人才可以繼續。如果是換了另一個人，請給他新的編號，不要沿用。';
}
function payRenameAudit_(list, now, st, operator) {
  return list.map(function (x) {
    return { ts: now, ym: String(now).slice(0, 7), action: 'master_rename', operator: String(operator || 'admin'), store: x.store || st,
      reason: x.why === 'rename' ? '改姓名 ' + x.emp_id + '：' + payMsyncNm_(x.old) + ' → ' + payMsyncNm_(x.name) + '，已確認是同一個人'
        : x.why === 'xmap' ? '新增 ' + x.emp_id + ' ' + payMsyncNm_(x.name) + '：打卡對照是' + payMsyncNm_(x.xmap) + '，已確認是同一個人'
        : '新增 ' + x.emp_id + ' ' + payMsyncNm_(x.name) + '：編號以前有工時、獎金、加扣或匯款帳戶，已確認是同一個人' };
  });
}
/** 確認過改名才呼叫（寫鎖內，主檔剛寫好；undo＝payReplaceAll 回的倒回函式）：操作紀錄寫不進去 → 主檔倒回去再丟錯，不留下「改了名、沒有紀錄」的主檔。 */
function payRenameLog_(asks, undo, now, st, operator) {
  try { payAppend('audit', payRenameAudit_(asks, now, st, operator)); payFlush_(); }
  catch (err) {
    let back = typeof undo === 'function';
    if (back) { try { undo(); } catch (e2) { back = false; } }
    const e = new Error('操作紀錄寫不進去，' + (back ? '這次沒有儲存（員工設定已還原），請再按一次' : '員工設定也還原失敗，請重新載入員工設定確認內容、並通知 Eason') + '：' + (err && err.message || err));
    e.pay_code = 'audit_write_failed';
    throw e;
  }
}
/** 只提醒：這個月打卡核定列上的姓名跟主檔那個編號的姓名不同（試算表被人直接把舊人那一列改成新人時，主檔只剩一列、上面都擋不到）。讀不到回 []。
 *  inputs＝這次開頁已經合進自動帶入支援的工時：帶進來的支援時數，那家店核定列上的姓名也要比（B12：已經存進去的、或存了之後對照才確認的）；
 *  只看真的有帶時數進來的支援帳號，對照與那家的核定這次請求都讀過了，不多讀表。 */
function payApprovedNameDiff_(st, ym, master, inputs) {
  const by = Object.create(null), out = Object.create(null);
  const see = function (id, name, tail) {
    const m = by[id];
    if (!m || !payEmpNameDiff_(m.name, name)) return;
    const o = out[id] = out[id] || { emp_id: id, name: String(m.name), seen: [] }, t = String(name) + tail;
    if (o.seen.indexOf(t) < 0) o.seen.push(t);
  };
  (master || []).forEach(function (m) { if (payInRoster_(m, st, ym)) by[String(m.emp_id).trim()] = m; });
  try {
    if (payHasClock(st)) {
      const prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();
      (payClockRead(st, 'approved') || []).forEach(function (a) {
        if (payDateStr(a.date).slice(0, 7) !== ym) return;
        const c = String(a.emp_id == null ? '' : a.emp_id).trim();
        see(by[c] ? c : prefix + c, a.name, '');
      });
    }
  } catch (e) { return []; }
  Object.keys(by).forEach(function (id) {
    const auto = ((inputs && inputs[id] && inputs[id].support) || []).filter(function (s) { return payXsupIsAuto_(s) && payNum(s.hours) > 0; });
    if (!auto.length) return;
    try {
      payEmpXmapOf_(st, id).forEach(function (x) {
        x.sup.forEach(function (a) {
          const s = auto.filter(function (y) { return payXsupCode_(y.code) === a.code; })[0];
          if (!s) return;
          (payClockRead(a.code, 'approved') || []).forEach(function (r) {
            if (payDateStr(r.date).slice(0, 7) === ym && payXsupId_(r.emp_id) === a.acct && payNum(r.approved_hours) > 0) see(id, r.name, '（' + String(s.store || a.code) + ' 支援）');
          });
        });
      });
    } catch (e) { /* 這一位的支援讀不到＝不提醒，其他照列 */ }
  });
  return Object.keys(out).map(function (k) { return out[k]; });
}
/* ═══════════════════ 同店同工號給了另一個人：薪資端擋 END ═══════════════════ */

function handlePayrollBootstrap(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  ensurePayrollSheets();
  const stBs = payStore(body.store);
  if (!payHasClock(stBs)) return { ok: false, error: 'no_clock',
    message: '門市 ' + stBs + ' 尚未連結打卡系統，沒有名冊可帶入。請在「員工設定」手動新增同仁，或先到 參數設定 → 門市設定 填入打卡試算表 ID。' };
  let roster = payClockRead(stBs, 'roster');
  const prefixBs = function () { const r = payStoreRow(stBs); return r ? String(r.emp_prefix || '') : ''; };
  let prefix = prefixBs();
  const pick = function (masterRows) {   // 名冊裡在職、還不在本店主檔的人
    const existing = {};
    masterRows.forEach(function (m) { if (payStore(m.store) === stBs) existing[String(m.emp_id)] = true; });
    return roster
      .filter(function (r) { return String(r.active).toLowerCase() === 'true' && !existing[prefix + String(r.emp_id)]; })
      .map(function (r) {
        return { emp_id: prefix + r.emp_id, name: r.name, is_full_time: 'false', wage: 0, base: 0, ot_rate: 0,
                 skill_allow: 0, night_allow: 0, mgr_allow: 0, editor_allow: 0, attend_cap: 0,
                 labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, dormitory: 0,
                 hire_date: '', leave_date: '', active: 'true', updated_at: nowTaipeiIso(), store: stBs };
      });
  };
  /* 兩段（2026-11-22 Codex 第三輪）：先在鎖外判斷，沒有人要加就直接回 0 人（跟改版前一樣，不等鎖、不會回忙碌）；
     有人要加才進寫鎖、鎖內重讀主檔再判斷一次（別台剛加完就回 0 人）再追加——存主檔（鎖內整張覆寫）失敗還原時才不會清掉剛帶入的人，
     兩台同時按也不會重複帶入。 */
  let add = pick(payRead('master'));
  if (!add.length) return { ok: true, added: 0, names: [] };
  let rejBs = null;
  try {
    if (!payWriteLocked_(PAY_EMP_HIST_KINDS_, function () {
      payEmpClockForget_(stBs);   // 名冊、核定、編號前綴都在鎖內重讀：要加誰、編號是誰的，看的是同一份現在的資料
      const clockBs = payEmpClockOf_(stBs);
      if (!clockBs || clockBs.ok === false) { rejBs = clockBs || { ok: false, error: 'no_clock', message: '門市 ' + stBs + ' 的打卡試算表設定剛被改掉，這次沒有帶入，請重新載入後再試' }; return; }
      roster = clockBs.roster; prefix = prefixBs();
      const curBs = payRead('master');
      add = pick(curBs);
      if (!add.length) return;
      const keyBs = function (m) { return payStore(m.store) + '|' + String(m.emp_id).trim(); };
      const dupBs = payDupEmp_(curBs.concat(add)).filter(function (x) { return add.some(function (m) { return keyBs(m) === x.key; }); });   // 名冊自己有兩列同編號、編號空白
      if (dupBs.length) { rejBs = payDupEmpErr_(dupBs, true); return; }
      const usedBs = payEmpReused_(add, curBs, stBs, (function (o) { o[stBs] = clockBs; return o; })({}), body.confirm_rename);   // 看鎖內最後真的要加的那幾位
      if (usedBs.err) { rejBs = usedBs.err; return; }
      if (usedBs.block.length) { rejBs = payEmpReusedErr_(usedBs.block); return; }   // 編號是別人用過的 → 整批不帶入
      if (usedBs.ask.length && !usedBs.confirmed) { rejBs = { ok: false, error: 'rename_confirm', list: usedBs.ask, sig: usedBs.sig, message: payRenameAskMsg_(usedBs.ask) }; return; }
      if (usedBs.ask.length) payAppend('audit', payRenameAudit_(usedBs.ask, nowTaipeiIso(), stBs, body.operator));   // 追加沒有倒回的寫法：先記確認、再加人（寧可多一筆確認，不要加了人沒有紀錄）
      payAppend('master', add);
    })) return PAY_BUSY_;
  } catch (err) {
    if (err && err.pay_code) return { ok: false, error: err.pay_code, message: String(err.message || err) };
    throw err;
  }
  if (rejBs) return rejBs;
  return { ok: true, added: add.length, names: add.map(function (a) { return a.name; }) };
}

function handlePayrollMasterGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const stG = payStore(body.store);
  const out = { ok: true, store: stG,
           master: payMasterOut_(payRead('master').filter(function (m) { return payStore(m.store) === stG; })),
           config: payConfig(stG), config_src: payConfigSource(stG),
           stores: payRead('store').filter(function (x) { return String(x.active).toLowerCase() !== 'false'; }),
           holidays: payHolidayList(stG) };
  // 節日表改由營運系統發布（PAY_HOL_SOURCE=mini）：多帶版本與顯示資料，讓不呼叫 payroll_holiday_sync 的共用登入（有門市範圍）也看得到版本行；開關預設時回應不變
  if (payHolSource_() === 'mini') Object.assign(out, payHolMiniInfo_(out.holidays, [Number(currentYmTaipei().slice(0, 4))]));
  return out;
}
/** 本店本月的選舉假名單（給薪資頁卡片，只隨 payroll_month 回）：只回認得的那一個日期的列；沒有回 null。不回姓名（畫面用主檔對）。 */
function payHolEmpFor_(st, ym) {
  if (!payElecOn_(ym)) return null;
  const rows = payHolEmpRows_(), d0 = payElecDateOf_(rows, ym, st);
  if (!d0) return null;
  return payElecRowsOf_(rows, ym, st).filter(function (r) { return payElecYmd_(r.date) === d0; })
    .map(function (r) { return { ym: String(ym), date: d0, emp_id: String(r.emp_id == null ? '' : r.emp_id).trim(), note: String(r.note == null ? '' : r.note) }; });
}

function handlePayrollMasterSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  if (body && body.mode === 'autosync') return handlePayrollMasterAutosync(body);   // 同仁名單自動同步（2026-12-02），見 handlePayrollMasterAutosync
  if (!Array.isArray(body.master)) return { ok: false, error: 'master_required' };
  if (body.master.some(function (m) { return !PAY_EMP_ID_RE_.test(String(m && m.emp_id != null ? m.emp_id : '').trim()); })) return PAY_BAD_EMP_ID_;
  /* 到職日／離職日只收空白或 YYYY-MM-DD 的真實日期，有一格不合就整批不存（薪酬挑錯第 13 項，Eason 2026-11-11 確認）。
     訊息只帶編號（上面已驗過格式）與欄位名，不帶使用者填的原文。 */
  const badDates = payMasterDateBad_(body.master);
  if (badDates.length) return { ok: false, error: 'bad_date', cells: badDates,
    message: '到職日、離職日只能留空，或填 YYYY-MM-DD 而且是真實存在的日期（例：2026-10-12），這次沒有儲存：' + badDates.join('、') };
  const badAmt = payMasterAmountBad_(body.master);   // F18：千分位、全形轉成數字；轉不了的整批不存
  if (badAmt.length) return { ok: false, error: 'bad_amount', cells: badAmt,
    message: '金額欄只能留空或填數字（可以有千分位逗號、全形數字），下面這幾格看不懂，這次沒有儲存：' + badAmt.join('、') };
  const badDep = payMasterDepBad_(body.master);   // 健保眷屬人數（2026-12-07）：只收空白或 0～3 的整數
  if (badDep.length) return { ok: false, error: 'bad_dep', cells: badDep,
    message: '眷屬最多 3 人：健保眷屬人數只能留空或填 0、1、2、3，下面這幾格不合，這次沒有儲存：' + badDep.join('、') };
  const now = nowTaipeiIso();
  const stMs = payStore(body.store);
  const mine = body.master.map(function (m) { m.updated_at = now; m.store = payStore(m.store || stMs); return m; });
  /* 職務加給（Codex 第一、二輪）：送來的列「沒有 job_allow 這個鍵」＝保留試算表現有值（舊畫面、或讀取時空白被省略）；有鍵（含空字串）＝照送來的存。
     鎖內重讀再對（同工號＋同店）。要保留的值不是空白、但同店同工號在試算表或這次送來的列有兩列以上 → 對不準，整批不存（master_dup_emp），不猜。
     欄位對不上（表頭重複、要寫的欄有公式或別人的東西）→ payReplaceAll 丟 pay_code，回 master_col_conflict，一格都沒寫。 */
  /* 健保眷屬人數（health_dep，2026-12-07）照同一條：兩個後加欄（PAY_LATE_COLS_.master）逐欄做「沒有鍵＝保留原值」；重複工號擋下時列出是哪一項對不準。 */
  const LC = PAY_LATE_COLS_.master.filter(function (c) { return c !== 'bank_json'; });   // 匯款帳戶 bank_json 不在這條：它走 payBankKeep_（見下，送來的一律不採信）
  const hasCol = function (m, c) { return Object.prototype.hasOwnProperty.call(m, c); };
  let rejJob = null;
  try {
    if (!payWriteLocked_(PAY_EMP_HIST_KINDS_, function () {
      const key = function (r) { return payStore(r.store) + '|' + String(r.emp_id).trim(); };
      const cur = payDupPick_(payRead('master'), mine, key);   // 表上已經有兩列同編號、這次只送其中一位：先認出是哪一列（平常原樣）
      const curBy = {};
      cur.forEach(function (r) { const k = key(r); (curBy[k] = curBy[k] || []).push(r); });
      const dup = [], dupLb = [], keep = [];
      LC.forEach(function (c) {
        const lack = mine.filter(function (m) { return !hasCol(m, c); });
        if (!lack.length) return;
        const lackN = {};
        lack.forEach(function (m) { const k = key(m); lackN[k] = (lackN[k] || 0) + 1; });
        let hit = false;
        Object.keys(lackN).forEach(function (k) {
          const cs = curBy[k] || [];
          if (cs.some(function (r) { return hasCol(r, c) && !payJobBlank_(r[c]); }) && (cs.length !== 1 || lackN[k] !== 1)) {
            hit = true; const id = k.split('|')[1]; if (dup.indexOf(id) < 0) dup.push(id);
          }
        });
        if (hit) dupLb.push(PAY_LATE_COL_LABEL_[c] || c);
        keep.push([c, lack]);
      });
      if (dup.length) { rejJob = { ok: false, error: 'master_dup_emp', cells: dup,
        message: '同一家店有重複的員工編號，這幾位的' + dupLb.join('、') + '對不準是哪一列，這次沒有儲存（請重新載入員工設定、刪掉重複的那一列再存）：' + dup.join('、') }; return; }
      keep.forEach(function (x) {
        const c = x[0];
        x[1].forEach(function (m) { const cs = curBy[key(m)] || []; if (cs.length === 1 && hasCol(cs[0], c)) m[c] = cs[0][c]; });
      });
      const dupE = payDupEmp_(cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine)).filter(function (x) { return mine.some(function (m) { return key(m) === x.key; }); });
      if (dupE.length) { rejJob = payDupEmpErr_(dupE, true); return; }   // 存進去會變成同店同工號兩列：不存
      const reu = payEmpReused_(mine, cur, stMs, {}, body.confirm_rename);   // 換人沿用舊工號／只改姓名（題 1、題 2）；有新編號才讀那家店的打卡端，而且在這把鎖裡讀
      if (reu.err) { rejJob = reu.err; return; }
      if (reu.block.length) { rejJob = payEmpReusedErr_(reu.block); return; }
      const hst = payHdepStale_(mine, curBy, key);   // 健保兩欄防舊分頁覆蓋（Codex 2026-12-11 擋項②）：要在上面補完「沒鍵＝保留」之後比
      if (hst.length) { rejJob = { ok: false, error: 'master_health_stale', cells: hst.map(function (x) { return x.emp_id; }),
        message: '這幾位的健保費或健保眷屬人數，在你打開這一頁之後已經被改過（可能是另一個分頁或另一個人）。為了不把兩欄存成對不上的組合（會多扣或少扣健保），這次整批沒有儲存。請重新整理頁面、重新載入員工設定後再改：'
          + hst.map(function (x) { return x.name + '（' + x.emp_id + '）'; }).join('、') }; return; }
      mine.forEach(function (m) { delete m.hdep_v; });
      payBankKeep_(cur, mine, stMs);   // 匯款帳戶（2026-12-09）：一律沿用試算表現有值，送來的不採信（只有 payroll_bank_set 能改）
      if (reu.ask.length && !reu.confirmed) { rejJob = { ok: false, error: 'rename_confirm', list: reu.ask, sig: reu.sig, message: payRenameAskMsg_(reu.ask) }; return; }   // 放最後：其他檢查都過了才問
      const undoMs = payReplaceAll('master', cur.filter(function (m) { return payStore(m.store) !== stMs; }).concat(mine));
      if (reu.ask.length) payRenameLog_(reu.ask, undoMs, now, stMs, body.operator);
    })) return PAY_BUSY_;
  } catch (err) {
    if (err && err.pay_code) return { ok: false, error: err.pay_code, message: String(err.message || err) };
    throw err;
  }
  if (rejJob) return rejJob;
  const hv = payHdepTokMap_(mine);   // 有填眷屬的人才帶（沒人填＝回應跟改版前相同）
  return hv ? { ok: true, count: mine.length, store: stMs, hdep_v: hv } : { ok: true, count: mine.length, store: stMs };
}

/* ═════ 同仁名單 → 薪資主檔 自動同步（2026-12-02 Eason：新增／離職要自動帶入、自動停用，不靠會計手按）═════
 * 觸發：薪資頁（嵌在管理系統）每次讀到某店的同仁名單（payroll_dzy_staff），就把那份名單原樣送 payroll_master_set {mode:'autosync', roster}。
 *   沿用 payroll_master_set 這個名字＝沿用管理系統既有的寫入白名單、payroll.write 權限、試跑模式攔截、門市範圍守門，管理系統不必改、沒有部署先後問題。
 * 只做「有正面證據、而且有日期」的事：
 *   ・新人：同仁名單在職、本店主檔沒有、有本店打卡編號、有職稱、有到職日、打卡名冊有這個編號而且在職、姓名一致、
 *     別家店主檔沒有同名在職（或到職月以後才離職）的人、別家店的薪資資料沒用過這個編號 → 加一列；金額欄全部空白（＝待補，鎖定會擋）。
 *   ・離職日：同仁名單的「最後上班日」→ 主檔 leave_date（同一天；payRatio、特休折算都含當天）。
 *     主檔空白才寫；主檔已有日期而且不是自動同步寫的（手填）→ 不改、列待確認。
 *   ・停用：同仁名單已離職（最後上班日已過）或已停用、主檔離職日已經是那一天 → active=false（離職月仍在名單裡，見 payInRosterYm_）。
 *   ・撤銷離職：主檔離職日是自動同步寫的、同仁名單已經沒有最後上班日 → 清掉。
 * 不自動做（回 flags，畫面列「待確認」）：沒有日期的停用、復職、跨店調動、名冊對不上、離職日落在已鎖定月份、手填的離職日跟名單不同。
 * 已鎖定月份：離職日（舊值或新值）所在月份已鎖定 → 不動。新增的人到職月已鎖定 → 照加（不改已鎖定的數字），列提醒。
 * 冪等：重跑不會再有變動；金額欄、到職日、正職／計時、姓名，既有列一律不碰。每一筆變動寫一列操作紀錄（action＝master_auto_*）。 */
var PAY_MSYNC_FROM = '2026-12';      // 鎖定時「金額未填」擋下的起始月份（之前的月份照改版前）
var PAY_MSYNC_ACTIONS = ['master_auto_add', 'master_auto_leave', 'master_auto_stop'];
var PAY_MSYNC_MAX_STOP = 5;          // 一次要自動停用超過這個人數、而且超過本店在職三成＝名單可能壞了，這次停用全部不做（列待確認）

function payMsyncNorm_(v) { return String(v == null ? '' : v).replace(/[\s　]+/g, ''); }
/** 名單或主檔的日期 → 'YYYY-MM-DD'；空白或不是真實日期回 ''。 */
function payMsyncYmd_(v) { const c = payMasterDateCheck_(v); return (c.ok && c.value) ? c.value : ''; }
/** 寫進操作紀錄的姓名：去掉 [ ]，姓名裡就不可能出現 [leave:…] 標記冒充「自動寫的離職日」（2026-12-02 驗收員低風險 1）。 */
function payMsyncNm_(v) { return String(v == null ? '' : v).replace(/[\[\]［］]/g, ''); }
function payMsyncOn_(m) { return String(m && m.active).toLowerCase() === 'true' || (m && m.active === true); }

/** 操作紀錄裡每個編號「最後一次由自動同步寫進主檔的離職日」：{emp_id: 'YYYY-MM-DD' 或 ''（自動清掉）}。
 *  理由欄尾端的 [leave:編號:日期] 是給這裡認的標記（新增時帶了離職日也會記）。 */
function payMsyncAutoLeave_(auditRows, st) {
  const out = {};
  (auditRows || []).forEach(function (a) {
    if ((String(a.action) !== 'master_auto_leave' && String(a.action) !== 'master_auto_add') || payStore(a.store) !== st) return;
    const m = /\[leave:([A-Za-z0-9_-]{1,32}):(\d{4}-\d{2}-\d{2})?\]\s*$/.exec(String(a.reason || ''));   // 只認理由欄最尾端的標記（姓名在前面，而且寫入時已去掉 [ ]）
    if (m) out[m[1]] = m[2] || '';
  });
  return out;
}

/** 這位同仁在別家店有 confirmed 打卡對照嗎（2026-12-03 主管：「央廚打卡、總部發薪」的人不是缺帳號，不列「還沒有本店打卡編號」）。
 *  平台 roster 在本店沒有打卡編號、但別家打卡店有 confirmed 對照時，staff 那一列多帶 clock_elsewhere（打卡店代碼陣列）。
 *  舊版平台沒有這個欄位（或不是陣列、只有空字串）＝false＝跟改版前一樣照列。只影響要不要列提示，不影響帶入、離職、停用與任何金額。 */
function payMsyncClockElsewhere_(p) {
  const a = p && p.clock_elsewhere;
  return Array.isArray(a) && a.some(function (x) { return String(x == null ? '' : x).trim() !== ''; });
}

/** 純函式：算這次要做什麼。o＝{ st, roster:{staff:[…]}, masterAll：主檔全部門市, runs, inputs, clock:{編號:名冊列}|null（null＝本店沒有打卡表，不檢查）,
 *  prefix, autoLeave }。回 { adds:[新列], sets:[{row, kind:'leave'|'stop', leave_date?, old?, last?}], flags:[{code, emp_id, emp_no, name, msg}] }。
 *  sets 的 row 就是 o.masterAll 裡的那個物件（套用時直接改它）。 */
function payMsyncPlan_(o) {
  const st = o.st, staff = (o.roster && Array.isArray(o.roster.staff)) ? o.roster.staff : [];
  const mine = [], other = [];
  (o.masterAll || []).forEach(function (m) { (payStore(m && m.store) === st ? mine : other).push(m); });
  const byId = {}, dupId = {};
  mine.forEach(function (m) {
    const k = String(m.emp_id == null ? '' : m.emp_id).trim();
    if (!k) return;
    if (byId[k]) dupId[k] = 1;
    byId[k] = m;
  });
  const pre = String(o.prefix || '').trim();
  const keyOf = function (id) { return byId[id] ? id : (pre && byId[pre + id] ? pre + id : ''); };
  const locked = function (ym) { return !!ym && payMonthLocked_(o.runs || [], ym, st); };
  const usedElse = {};   // 別家店的主檔、工時已經用過的編號 → 那家店
  other.forEach(function (m) { const k = String(m.emp_id == null ? '' : m.emp_id).trim(); if (k && !usedElse[k]) usedElse[k] = payStore(m.store); });
  (o.inputs || []).forEach(function (r) {
    if (payStore(r && r.store) === st) return;
    const k = String(r.emp_id == null ? '' : r.emp_id).trim(); if (k && !usedElse[k]) usedElse[k] = payStore(r.store);
  });
  const autoLeave = o.autoLeave || {};
  const adds = [], sets = [], flags = [], stops = [];
  const flag = function (code, p, row, msg) {
    flags.push({ code: code, emp_id: String((row && row.emp_id) || (p && p.emp_id) || '').trim(), emp_no: String((p && p.emp_no) || ''),
                 name: String((p && p.name) || (row && row.name) || ''), msg: msg });
  };
  /** 主檔離職日對齊名單；回 true＝已經一致或排了要改；false＝不動（已列 flag） */
  function leave(p, row, target) {
    const raw = payDateStr(row.leave_date), cur = payMsyncYmd_(row.leave_date);
    if (raw && !cur) { flag('leave_bad', p, row, '主檔離職日「' + raw + '」不是正確日期，系統沒有處理，請到員工設定改'); return false; }
    if (cur === target) return true;
    const lk = [cur.slice(0, 7), target.slice(0, 7)].filter(function (y) { return locked(y); });
    if (lk.length) {
      flag('leave_locked', p, row, '同仁名單最後上班日是 ' + (target || '（沒有）') + '、主檔離職日是 ' + (cur || '（空白）') + '，牽涉已鎖定的 ' + lk[0]
        + '，系統不改已鎖定月份：要改請先解鎖，再到員工設定改'); return false;
    }
    const rid = String(row.emp_id).trim();
    if (cur && autoLeave[rid] !== cur) {
      flag('leave_mismatch', p, row, '主檔離職日 ' + cur + '（手填）跟同仁名單' + (target ? '的最後上班日 ' + target : '（沒有登記離職）') + '不同，系統不改手填的日期，請確認哪個對');
      return false;
    }
    const hire = payMsyncYmd_(row.hire_date);
    if (target && hire && target < hire) { flag('leave_before_hire', p, row, '同仁名單最後上班日 ' + target + ' 早於主檔到職日 ' + hire + '，系統沒有處理，請確認'); return false; }
    sets.push({ row: row, kind: 'leave', leave_date: target, old: cur });
    return true;
  }
  const pid = function (p) { const x = String(p && p.emp_id != null ? p.emp_id : '').trim(); return x && pre && x.indexOf(pre) !== 0 ? pre + x : x; };   // 有沒有帶店別前綴算同一個編號（同 keyOf）
  const sameId = Object.create(null);   // 這份同仁名單裡，同一個編號有哪幾筆（不分在職、離職）
  staff.forEach(function (p) { const k = pid(p); if (k) (sameId[k] = sameId[k] || []).push(String(p.name == null ? '' : p.name).trim() || '（沒有姓名）'); });
  function addNew(p, id, nm, hire, last) {
    const why = [], two = sameId[pid(p)];
    if (two.length > 1) why.push('同仁名單裡有 ' + two.length + ' 筆都是編號 ' + id + '（' + two.join('、') + '）：換人請給新工號，同一個人請只留一筆');   // 每一筆都不帶入（2027-01-02）
    if (!PAY_EMP_ID_RE_.test(id)) why.push('打卡編號格式不對');
    if (!String(p.title || '').trim()) why.push('同仁名單沒有職稱，無法判斷正職／計時');
    if (!hire) why.push('同仁名單沒有到職日');
    if (last && hire && last < hire) why.push('最後上班日早於到職日');
    const sameHere = mine.filter(function (m) { return payMsyncOn_(m) && payMsyncNorm_(m.name) && payMsyncNorm_(m.name) === payMsyncNorm_(nm); });
    if (sameHere.length) why.push('本店主檔已有同名「' + sameHere[0].name + '」（編號 ' + sameHere[0].emp_id + '），請先確認是不是同一人');
    if (usedElse[id]) why.push('編號 ' + id + ' 已經出現在 ' + usedElse[id] + ' 的薪資資料');
    const hireYm = hire ? hire.slice(0, 7) : '';
    const sameOther = other.filter(function (m) {
      if (!payMsyncNorm_(m.name) || payMsyncNorm_(m.name) !== payMsyncNorm_(nm)) return false;
      if (payMsyncOn_(m)) return true;
      const l = payMsyncYmd_(m.leave_date);
      return !!l && (!hireYm || l.slice(0, 7) >= hireYm);
    });
    if (sameOther.length) why.push('別家店（' + payStore(sameOther[0].store) + '）主檔有同名的人還在職或剛離職，可能是跨店調動：請先在原店填最後一天，再到這裡手動帶入並確認到職日（不然兩家店各發一次底薪）');
    const clk = typeof o.clock === 'function' ? o.clock() : o.clock;   // 鎖內＝要加人時才重讀名冊
    if (clk) {
      const c = clk[id];
      if (!c) why.push('本店打卡名冊找不到編號 ' + id + '（薪資工號必須等於打卡編號）');
      else if (!payMsyncOn_(c)) why.push('本店打卡名冊的 ' + id + ' 已停用');
      else if (payMsyncNorm_(c.name) !== payMsyncNorm_(nm)) why.push('本店打卡名冊 ' + id + ' 的姓名是「' + String(c.name || '') + '」，跟同仁名單不同');
    }
    if (!why.length) {   // 前面都過了才查（要多讀幾張表）：這個編號在本店留下的東西是誰的（跟存主檔同一支 payEmpHist_；到職月當月的也算，同一個月也可能換人）
      const h = o.hist(id, nm, String(p.emp_no == null ? '' : p.emp_no).trim());
      if (h.err) why.push(h.err);
      else if (h.both) why.push(payEmpBothMsg_(id, nm, h.both));
      else if (h.other) why.push('編號 ' + id + ' 在本店的' + ({ run: '薪資紀錄', leave: '假別登記', clock: '打卡名冊', approved: '打卡核定' })[h.from] + '是「' + h.other + '」的，換人請給新工號。' + payEmpClockTip_(id));   // 走到這裡名冊上一定已經是這個人（上面對過姓名）
      else if (h.xmap.length) why.push('打卡對照裡編號 ' + id + ' 是' + h.xmap.map(payEmpXmapTxt_).join('、') + '，這位的同仁工號是 ' + (p.emp_no || '（空白）') + '：換人請給新工號；同一個人、或對照剛改過，請先確認管理系統的打卡對照，再按「帶入」');
      else if (h.anon) why.push('編號 ' + id + ' 已經有工時、獎金或加扣資料、查不到是誰的，請確認是不是同一個人（換人請給新工號；同一個人請按「帶入」）');
    }
    if (why.length) { flag('new_blocked', p, null, '沒有自動帶入：' + why.join('；')); return; }
    const row = {};
    PAY_SHEETS.master.forEach(function (k) { row[k] = ''; });   // 金額欄全部空白＝待補
    row.emp_id = id; row.name = nm; row.is_full_time = String(p.title).trim() === 'pt' ? 'false' : 'true';   // 同 payroll.html syncAdd：職稱 pt＝計時
    row.hire_date = hire; row.leave_date = last; row.active = 'true'; row.store = st;
    adds.push(row);
    if (locked(hireYm)) flag('hire_locked', p, row, '已自動帶入，但到職月 ' + hireYm + ' 已鎖定，鎖定的薪資沒有這位：要補發請解鎖重算');
  }
  staff.forEach(function (p) {
    if (!p || typeof p !== 'object') return;
    const id = String(p.emp_id == null ? '' : p.emp_id).trim(), nm = String(p.name == null ? '' : p.name).trim(), state = String(p.state || '');
    const last = payMsyncYmd_(p.last_day), hire = payMsyncYmd_(p.hire_date);
    if (p.last_day && !last) { flag('bad_date', p, null, '同仁名單的最後上班日格式不對，系統沒有處理'); return; }
    if (!id) { if (state === 'active' && !payMsyncClockElsewhere_(p)) flag('no_clock_id', p, null, '還沒有本店打卡編號，打卡帳號建好後才會自動帶入'); return; }
    if (dupId[id] || (pre && dupId[pre + id])) { flag('dup_master', p, null, '本店主檔有兩列都是編號 ' + id + '，自動同步不處理這位，請先刪掉重複的那一列'); return; }
    const k = keyOf(id), row = k ? byId[k] : null;
    if (row && payEmpNameDiff_(row.name, nm)) {   // 主檔那一列是另一個人（或姓名寫法不同）：離職日、停用都不動（以前會清掉或填到前一位身上）
      const on = payMsyncOn_(row);
      if (state === 'active' || ((state === 'left' || state === 'disabled') && (on || (last && !payDateStr(row.leave_date) && !locked(last.slice(0, 7))))))
        flag('emp_reused', p, row, '編號 ' + k + ' 在薪資主檔是「' + String(row.name) + '」，同仁名單是「' + nm + '」，系統沒有處理：換人請給新工號' + (on && !payDateStr(row.leave_date) ? '；同一個人改姓名請到「員工設定」改成一致' : ''));
      return;
    }
    if (state === 'active') {
      if (!row) { addNew(p, id, nm, hire, last); return; }
      if (!payMsyncOn_(row)) { flag('rehire', p, row, '同仁名單是在職、薪資主檔是停用（復職？）。系統不自動復職：請按「重新啟用」並填復職日'); return; }
      leave(p, row, last);   // 預先登記的離職（最後上班日還沒到）先寫離職日，在職照舊；撤銷離職則清掉自動寫的日期
      return;
    }
    if (state !== 'left' && state !== 'disabled') return;
    if (!row) return;   // 本店主檔本來就沒有這個人
    if (!payMsyncOn_(row)) {   // 已經停用：只補「空白」的離職日（未鎖定月份），其他不動也不提醒
      if (last && !payDateStr(row.leave_date) && !locked(last.slice(0, 7))) sets.push({ row: row, kind: 'leave', leave_date: last, old: '' });
      return;
    }
    if (!last) { flag('stop_no_date', p, row, (state === 'disabled' ? '同仁名單已停用' : '同仁名單已離職') + '，但沒有最後上班日，系統不知道薪水算到哪一天，沒有自動停用：請按「停用」填在本店的最後一天'); return; }
    if (leave(p, row, last)) stops.push({ p: p, row: row, last: last });
  });
  const onN = mine.filter(payMsyncOn_).length;
  if (stops.length > PAY_MSYNC_MAX_STOP && stops.length > onN * 0.3) {
    const skip = stops.map(function (s) { return s.row; });
    for (let i = sets.length - 1; i >= 0; i--) if (skip.indexOf(sets[i].row) >= 0) sets.splice(i, 1);
    stops.forEach(function (s) { flag('too_many_stop', s.p, s.row, '這次同仁名單有 ' + stops.length + ' 人要停用（本店在職 ' + onN + ' 人），超過安全上限，全部先不自動停用，請確認名單後手動處理'); });
  } else {
    stops.forEach(function (s) { sets.push({ row: s.row, kind: 'stop', last: s.last }); });
  }
  return { adds: adds, sets: sets, flags: flags };
}

/** 照計畫改主檔列（就地改 sets 的 row），回要寫的操作紀錄列。 */
function payMsyncApply_(plan, st, now, operator) {
  const audit = [];
  plan.adds.forEach(function (r) {
    r.updated_at = now;
    audit.push({ ts: now, ym: String(r.hire_date).slice(0, 7), action: 'master_auto_add', operator: operator, store: st,
      reason: '新增 ' + r.emp_id + ' ' + payMsyncNm_(r.name) + '（' + (r.is_full_time === 'true' ? '正職' : '計時') + '，到職 ' + r.hire_date
        + (r.leave_date ? '，最後上班日 ' + r.leave_date : '') + '；底薪／時薪等金額待補）' + (r.leave_date ? ' [leave:' + r.emp_id + ':' + r.leave_date + ']' : '') });
  });
  plan.sets.forEach(function (s) {
    const r = s.row, id = String(r.emp_id).trim();
    r.updated_at = now;
    if (s.kind === 'leave') {
      r.leave_date = s.leave_date;
      audit.push({ ts: now, ym: String(s.leave_date || s.old).slice(0, 7), action: 'master_auto_leave', operator: operator, store: st,
        reason: '離職日 ' + id + ' ' + payMsyncNm_(r.name) + '：' + (s.old || '（空白）') + ' → ' + (s.leave_date || '（空白，同仁名單撤銷離職）') + ' [leave:' + id + ':' + s.leave_date + ']' });
    } else if (s.kind === 'stop') {
      r.active = 'false';
      audit.push({ ts: now, ym: String(s.last).slice(0, 7), action: 'master_auto_stop', operator: operator, store: st,
        reason: '停用 ' + id + ' ' + payMsyncNm_(r.name) + '（同仁名單已離職或停用，最後上班日 ' + s.last + '；離職月照算到這一天）' });
    }
  });
  return audit;
}

/** 最近 62 天這家店的自動異動（新的在前，最多 60 筆）；理由去掉機器用的 [leave:…] 標記。讀不到回 []。 */
function payMsyncRecent_(st, today) {
  let rows = [];
  try { rows = payRead('audit'); } catch (e) { return []; }
  const d = new Date(String(today) + 'T00:00:00'); d.setDate(d.getDate() - 62);
  const from = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  return rows.filter(function (a) {
    return PAY_MSYNC_ACTIONS.indexOf(String(a.action)) >= 0 && payStore(a.store) === st && String(a.ts).slice(0, 10) >= from;
  }).map(function (a) {
    return { ts: String(a.ts), ym: String(a.ym), action: String(a.action), reason: String(a.reason || '').replace(/\s*\[leave:[^\]]*\]/g, '') };
  }).reverse().slice(0, 60);
}

/** payroll_master_set {mode:'autosync', store, roster:{store, staff:[…]}, operator?}（呼叫端已驗管理金鑰；門市範圍由 payScopeGuard_ 照 payroll_master_set 守）。
 *  回 { ok, store, autosync:{ added:[…], changed:[…], flags:[…], recent:[…] } }。沒有要改的＝不進寫鎖。 */
function handlePayrollMasterAutosync(body) {
  const st = payStore(body.store);
  const ro = body.roster;
  if (!ro || typeof ro !== 'object' || !Array.isArray(ro.staff)) return { ok: false, error: 'roster_required', message: '沒有帶同仁名單，這次沒有自動同步' };
  if (String(ro.store == null ? '' : ro.store).trim().toUpperCase() !== String(st).toUpperCase())
    return { ok: false, error: 'roster_store_mismatch', message: '同仁名單是別家店的，這次沒有自動同步' };
  if (ro.staff.length > 3000) return { ok: false, error: 'roster_too_big', message: '同仁名單太大，這次沒有自動同步' };
  const now = nowTaipeiIso(), today = todayTaipeiStr();
  let prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();
  const clockBy = function (rows) { const by = {}; rows.forEach(function (r) { const k = String(r && r.emp_id != null ? r.emp_id : '').trim(); if (k) by[k] = r; }); return by; };
  let clock = null;
  if (payHasClock(st)) {
    let rows;
    try { rows = payClockRead(st, 'roster') || []; } catch (e) { return { ok: false, error: 'clock_read_failed', message: '讀不到本店打卡名冊，這次沒有自動同步' }; }
    clock = clockBy(rows);
  }
  const op = '同仁名單自動同步' + (String(body.operator || '').trim() ? '（' + String(body.operator).trim().slice(0, 40) + ' 開薪資頁）' : '');
  let master = null;
  let clockSy;   // 認人要看的打卡端：真的要加人時才讀；進寫鎖後（freshSy）重讀一次
  const clockOfSy = function () { if (clockSy === undefined) clockSy = payEmpClockOf_(st); return clockSy; };
  const hist = function (id, nm, no) {
    const c = clockOfSy(), bad = { err: '讀不到本店的打卡名冊、核定或薪資資料，這次沒辦法確認編號有沒有別人用過' };
    if (c && c.ok === false) return bad;
    try { return payEmpHist_(st, id, nm, c, no); } catch (e) { return bad; }
  };
  const freshSy = function () {   // 鎖外讀的名冊、核定、編號前綴都不用了；只有停用、改離職日的那次不會去讀打卡端
    payEmpClockForget_(st);
    prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();
    clockSy = undefined;
    clock = function () { const c = clockOfSy(); return c && c.ok !== false ? clockBy(c.roster) : null; };   // 讀不到＝這裡不比，接著 hist 會擋
  };
  const mk = function () {
    let audit = [], inputs = [];
    try { audit = payRead('audit'); } catch (e) { audit = []; }   // 讀不到＝當作離職日都是手填（只會少改、不會多改）
    try { inputs = payRead('input'); } catch (e) { inputs = []; }
    master = payRead('master');
    return payMsyncPlan_({ st: st, roster: ro, masterAll: master, runs: payRead('run'), inputs: inputs, clock: clock, prefix: prefix,
                           autoLeave: payMsyncAutoLeave_(audit, st), hist: hist });
  };
  let plan = mk(), done = null;
  if (plan.adds.length || plan.sets.length) {
    try {
      if (!payWriteLocked_(PAY_EMP_HIST_KINDS_, function () {
        freshSy();
        plan = mk();   // 鎖內重讀再算一次：別台剛同步完就什麼都不做（不重複加、不重複記）
        if (!plan.adds.length && !plan.sets.length) return;
        const audit = payMsyncApply_(plan, st, now, op);
        payReplaceAll('master', master.concat(plan.adds));
        payAppend('audit', audit);
        done = plan;
      })) return PAY_BUSY_;
    } catch (err) {
      if (err && err.pay_code) return { ok: false, error: err.pay_code, message: String(err.message || err) };
      throw err;
    }
  }
  const res = { added: [], changed: [], flags: plan.flags, recent: payMsyncRecent_(st, today) };
  if (done) {
    res.added = done.adds.map(function (r) { return { emp_id: r.emp_id, name: r.name, is_full_time: r.is_full_time, hire_date: r.hire_date, leave_date: r.leave_date }; });
    res.changed = done.sets.map(function (s) {
      return { emp_id: String(s.row.emp_id).trim(), name: String(s.row.name || ''), kind: s.kind, leave_date: s.kind === 'leave' ? s.leave_date : s.last, old: s.old || '' };
    });
  }
  return { ok: true, store: st, autosync: res };
}

/** 鎖定前／開頁提醒：這個月有薪資列、主檔金額卻沒填（正職底薪 ≤ 0；計時時薪 ≤ 0 而且本月有時數、也沒填本月時薪）的人。
 *  rows＝[{emp_id, total_hours}]（這家店這個月的月結列或計算結果）；wageOvr(emp_id)＝本月工時分頁填的時薪（沒有回 0）。
 *  PAY_MSYNC_FROM 以前的月份一律回 []（不改舊月份的行為）。
 *  健保眷屬人數不合格（2026-12-07 驗收補修；主管 12/02「會影響薪資金額的都要擋」）：試算表被直接改成存檔擋得下的值
 *  （4 以上、負數、小數、「03」、文字）→ 另列 {field:'health_dep', value:原值}，鎖定前擋。判斷跟存檔 payMasterDepBad_ 同一支 payHdepParse_，不另寫。
 *  PAY_HDEP_FROM 以前的月份不看（那些月份不乘眷屬）；沒有這個鍵、空白、0～3 不列（沒填眷屬的人回傳跟改版前相同）。
 *  有填眷屬（1～3）但本人健保費沒填（≤ 0）（Codex 第一輪擋項 1）：引擎不出健保列＝整列少扣 → 列 {field:'health_ins_dep'}，鎖定前擋。
 *  跟「金額沒填」同一種處理：存主檔不擋（員工設定小字紅字），算薪提醒區紅字、鎖定擋。 */
function payMasterAmountMissing_(masterRows, rows, ym, st, wageOvr) {
  if (String(ym) < PAY_MSYNC_FROM) return [];
  const by = {};
  (masterRows || []).forEach(function (m) { if (payStore(m.store) === st) by[String(m.emp_id).trim()] = m; });
  const out = [];
  (rows || []).forEach(function (r) {
    const id = String(r && r.emp_id != null ? r.emp_id : '').trim(), m = by[id];
    if (!m) return;
    if (payIsFt(m)) { if (!(payNum(m.base) > 0)) out.push({ emp_id: id, name: String(m.name || ''), field: 'base' }); }
    else if (!(payNum(m.wage) > 0) && !(payNum(wageOvr ? wageOvr(id) : 0) > 0) && payNum(r.total_hours) > 0) out.push({ emp_id: id, name: String(m.name || ''), field: 'wage' });
    if (String(ym) >= PAY_HDEP_FROM && Object.prototype.hasOwnProperty.call(m, 'health_dep') && payHdepParse_(m.health_dep) === null)
      out.push({ emp_id: id, name: String(m.name || ''), field: 'health_dep', value: String(m.health_dep) });
    else if (String(ym) >= PAY_HDEP_FROM && Object.prototype.hasOwnProperty.call(m, 'health_dep') && payHdepParse_(m.health_dep) > 0 && !(payNum(m.health_ins) > 0))
      out.push({ emp_id: id, name: String(m.name || ''), field: 'health_ins_dep' });
  });
  return out;
}
/* ── 健保扣款跟上個月不同：鎖定前先確認（Codex 2026-12-11 擋項①；第二輪 r2 補「沒得比」與指紋綁店月）──
 * 轉換只做一半（只填眷屬、健保費仍是含眷屬合計 → 多扣；只把健保費改成本人一口、眷屬沒填 → 少扣），單看主檔分不出來，
 * 但兩種都會讓「這個月的健保扣款」跟「上個月已鎖定的健保扣款」不同。鎖定前逐人看，三種情況列出（why）：
 *   'diff'  PAY_HCHG_FROM 起：上個月這家店整月已鎖定、這個人上個月有薪資列、上個月主檔算出來的健保（item_key health_ins、不含手動調整）> 0、
 *           跟這個月草稿不同 → 列。所有人都適用（沒填眷屬的人只會因為這條被列，跟第一輪相同）。
 *   'nodep' 有填眷屬（主檔眷屬欄不是空白／0，同 hdep_v 的 payHdepShown_）而且月份早於 PAY_HDEP_FROM（這些月份不乘眷屬，主管 12/11「維持12月起」）
 *           → 一律列（不管上月有沒有、是多少、相不相同；Codex r2 ③：10 月扣 0、11 月轉換後重算只扣本人 500 也要經過確認）。
 *           那幾個月算出來的必定只有本人一口，系統無從判斷那個月該不該含眷屬；金額照草稿，要不要補扣由主管決定（系統不自動乘）。
 *   'nocmp' 有填眷屬、PAY_HDEP_FROM 起，但沒有上月可比（上月這家店沒整月鎖定、這個人上月沒有薪資列、上月健保扣 0）→ 列。
 *           理由：12 月起金額雖照規則乘，但「主檔兩欄對不對」唯一的自動對照就是上月已鎖定的數字；沒得比時改由會計看一次。
 *           上月已鎖定且相同 → 不列（穩定之後每月不會多問）。
 *   沒填眷屬的人只有 'diff'；沒有上月可比 → 不比（跟第一輪、跟沒有這道防線時相同的鎖定回應）。
 * 列出就擋（health_changed）；畫面請會計看過按確定，送回同一份清單的指紋（confirm_health＝sig）才鎖，確認內容寫進鎖定那筆操作紀錄。
 * 指紋＝店｜月｜每人「工號:種類:上月>本月=口數x本人金額@主檔健保費|眷屬」（第二輪 C：別的店月、同金額不同口數組合、主檔兩欄不同都用不上）。
 *   指紋不是密碼：有管理金鑰的人自己組得出來；它只保證「按確定時看到的清單＝這次要鎖的清單」，防的是誤按，不是防有金鑰的人。
 * 金額一律照草稿，這裡不改任何數字。master＝payRead('master')（全部列；只看同店，同工號多列取最後一列＝跟試算時同一條）。 */
var PAY_HCHG_FROM = '2026-11';   // 'diff' 從 11 月起比：轉換後才重算 11 月的少扣、或 11 月就只做一半的轉換，都在 11 月鎖定時擋下
function payHchgDep_(master, st) {   // 同店主檔「有填眷屬」的人：{工號: 主檔列}
  const by = {}, dep = {};
  (master || []).forEach(function (m) { if (m && payStore(m.store) === st) by[String(m.emp_id).trim()] = m; });
  Object.keys(by).forEach(function (id) { const m = by[id]; if (Object.prototype.hasOwnProperty.call(m, 'health_dep') && payHdepShown_(m.health_dep)) dep[id] = m; });
  return dep;
}
function payHchgList_(runs, items, ym, st, master) {
  ym = String(ym);
  const y = Number(ym.slice(0, 4)), mo = Number(ym.slice(5, 7));
  const pv = mo === 1 ? (y - 1) + '-12' : y + '-' + ('0' + (mo - 1)).slice(-2);
  const dep = payHchgDep_(master, st), anyDep = Object.keys(dep).length > 0;
  const cmpOn = ym >= PAY_HCHG_FROM, prevOk = cmpOn && payMonthAllFinal_(runs, pv, st);
  if (!prevOk && !anyDep) return { prev_ym: pv, list: [], sig: '' };   // 沒人填眷屬：跟第一輪相同（上月沒整月鎖定＝不比）
  const hl = function (m) {
    const o = {};
    (items || []).forEach(function (i) {
      if (String(i.ym) !== m || payStore(i.store) !== st || String(i.item_key) !== 'health_ins' || String(i.source) === 'manual') return;
      const id = String(i.emp_id).trim(); (o[id] = o[id] || { amt: 0, qty: i.qty, rate: i.rate }).amt += payNum(i.amount);
    });
    return o;
  };
  const P = prevOk ? hl(pv) : {}, N = hl(ym), had = {};
  if (prevOk) runs.forEach(function (r) { if (String(r.ym) === pv && payStore(r.store) === st) had[String(r.emp_id).trim()] = 1; });
  const nodepM = ym < PAY_HDEP_FROM;
  const out = [];
  runs.forEach(function (r) {
    if (String(r.ym) !== ym || payStore(r.store) !== st) return;
    const id = String(r.emp_id).trim(), m = dep[id], p = P[id] ? Math.round(P[id].amt) : 0, x = N[id], n = x ? Math.round(x.amt) : 0;
    if (out.some(function (o) { return o.emp_id === id; })) return;
    const cmp = prevOk && !!had[id] && p > 0;
    const why = m && nodepM ? 'nodep' : m && !cmp ? 'nocmp' : (cmp && p !== n) ? 'diff' : '';
    if (!why) return;
    const o = { emp_id: id, name: String(r.name || ''), prev: cmp ? p : null, now: n, qty: x && payNum(x.qty) > 1 ? payNum(x.qty) : null, rate: x && payNum(x.qty) > 1 ? payNum(x.rate) : null };
    if (why !== 'diff') { o.why = why; o.ins = payNum(m.health_ins); o.dep = String(m.health_dep).trim(); o.tok = payHdepTok_(m); }   // 沒填眷屬的人列的內容跟第一輪相同（沒有這幾個鍵）
    out.push(o);
  });
  out.sort(function (a, b) { return a.emp_id < b.emp_id ? -1 : a.emp_id > b.emp_id ? 1 : 0; });
  return { prev_ym: pv, list: out, sig: out.length ? st + '|' + ym + '|' + out.map(function (o) {
    return o.emp_id + ':' + (o.why || 'diff') + ':' + (o.prev == null ? '-' : o.prev) + '>' + o.now + (o.qty ? '=' + o.qty + 'x' + o.rate : '') + (o.tok ? '@' + o.tok : '');
  }).join(',') : '' };
}
function payHchgMsg_(hc) {
  const f = function (v) { return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  const L = hc.list, onlyDiff = !L.some(function (o) { return o.why; });
  const line = function (o) {
    const q = o.qty ? '（' + o.qty + ' 口 × ' + f(o.rate) + '）' : '';
    if (!o.why) return o.name + '（' + o.emp_id + '）：上月 ' + f(o.prev) + ' → 本月 ' + f(o.now) + q;
    const head = o.name + '（' + o.emp_id + '）：' + (o.prev != null ? '上月 ' + f(o.prev) + ' → ' : '') + '本月扣 ' + f(o.now) + q + '；';
    return head + (o.why === 'nodep' ? '本月不乘眷屬（主檔健保費（本人）' + f(o.ins) + '＋眷屬 ' + o.dep + '，' + PAY_HDEP_FROM + ' 起的月份才乘）' : '上月沒有已鎖定的健保扣款可比');
  };
  const notes = [];
  if (L.some(function (o) { return o.why === 'nodep'; })) notes.push('「本月不乘眷屬」：' + PAY_HDEP_FROM + ' 以前的月份只扣本人一口（主管決定「維持12月起」）。這個人在那個月如果已經有眷屬、應該扣合計，請先按「取消」，回報主管決定怎麼補扣（系統不會自動乘）。');
  if (L.some(function (o) { return o.why === 'nocmp'; })) notes.push('「上月沒有可比」：上個月這家店還沒整月鎖定、這個人上個月沒有薪資列、或上個月沒扣健保；有填眷屬的人請對一下「健保費（本人）× 口數」是不是本人一口乘口數。');
  return (onlyDiff ? '下面這幾位的健保扣款跟上個月（' + hc.prev_ym + '，已鎖定）不同，請先確認再鎖定。\n' : '下面這幾位的健保扣款請先確認再鎖定（跟上個月 ' + hc.prev_ym + ' 已鎖定的不同、或有填健保眷屬人數但沒有可以對照的數字）。\n')
    + '如果是在改成「健保費（本人）＋健保眷屬人數」：健保費（本人）要填本人一口的金額、眷屬人數填幾人，兩欄都要改；只改一欄會多扣或少扣。\n'
    + L.map(line).join('\n')
    + (notes.length ? '\n' + notes.join('\n') : '')
    + '\n確認沒錯再按「確定」鎖定；不對請到「員工設定」改好、重新計算。';
}
function payHchgNote_(hc) {   // 寫進鎖定那筆操作紀錄（沒填眷屬的人格式跟第一輪相同：「E1 1000→2000」）
  return '健保扣款跟上月不同已確認：' + hc.list.map(function (o) {
    return o.emp_id + ' ' + (o.prev == null ? '無上月' : o.prev) + '→' + o.now + (o.why === 'nodep' ? '（不乘眷屬，主檔 ' + o.tok + '）' : o.why === 'nocmp' ? '（主檔 ' + o.tok + '）' : '');
  }).join('、');
}

/* ── 選舉假名單的投票日清單（2026-11-22 Eason 選項 7B）──
 * 清單內的日期直接存；清單外的日期要前端帶 confirm_off_list:true（只認布林 true；字串 "true"、1、"yes"、缺少一律當沒確認＝擋），
 * 存成功時操作紀錄那一列的說明多記「（不在投票日清單）」。只管存名單，不影響任何金額算法、誰能勾。
 * 之後有補選、公投：在這裡加日期（YYYY-MM-DD）即可，邏輯不用改。前端顯示的投票日一律由 payroll_month 的 elec_vote_days 帶出（不另寫一份）。 */
var PAY_ELEC_VOTE_DAYS = ['2026-11-28'];
/** 某月的投票日（照清單順序；沒有回空陣列）。 */
function payElecVoteDaysOf_(ym) {
  const p = String(ym || '') + '-';
  return PAY_ELEC_VOTE_DAYS.filter(function (d) { return String(d).slice(0, 8) === p; });
}
/** 清單外日期沒確認時的說明（舊版畫面也看得懂）：沿用確認框前兩句。該月清單沒有日期時括號寫「（本月沒有投票日）」（Eason 2026-11-22 定案）。 */
function payElecOffListMsg_(date, days) {
  return date + ' 不在投票日清單' + (days.length ? '（本月投票日是 ' + days.join('、') + '）' : '（本月沒有投票日）') + '。選錯日期會讓名單上的人選舉日加發算錯。';
}

/** {action:'payroll_hol_emp_set', admin_key, store, ym, date, emp_ids:[...], note?, operator?, confirm_off_list?}
 *  存某店某月的選舉假名單（整份取代該店該月的列；emp_ids 空陣列＝清除）。2026-11-22 Eason 定案（一次選舉一份）。
 *  權限比照薪資主檔：管理金鑰＋門市範圍（payScopeGuard_ 檢查每個 emp_id 都在負責門市主檔）；已鎖定月份不能改（payMonthLocked_）。
 *  每個編號都要在本店主檔；日期要是該月的真實日期。只記人數到操作紀錄，不記姓名。 */
function handlePayrollHolEmpSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym == null ? '' : body.ym).trim(), st = payStore(body.store);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return { ok: false, error: 'bad_ym', message: '月份要填 YYYY-MM' };
  if (!payElecOn_(ym)) return { ok: false, error: 'elec_not_open', message: '選舉假名單從 ' + PAY_ELEC_FROM + ' 起才能用，' + ym + ' 的薪資不會套用' };   // Codex S1
  if (!Array.isArray(body.emp_ids)) return { ok: false, error: 'emp_ids_required', message: '要帶勾選名單（可以是空的）' };
  const ids = [];
  for (let i = 0; i < body.emp_ids.length; i++) {
    const id = String(body.emp_ids[i] == null ? '' : body.emp_ids[i]).trim();
    if (!PAY_EMP_ID_RE_.test(id)) return PAY_BAD_EMP_ID_;
    if (ids.indexOf(id) < 0) ids.push(id);
  }
  const date = String(body.date == null ? '' : body.date).trim();
  if (ids.length) {
    const dc = payMasterDateCheck_(date);
    if (!date || !dc.ok || dc.value !== date || date.slice(0, 7) !== ym)
      return { ok: false, error: 'bad_date', message: '選舉日期要填 ' + ym + ' 裡真實存在的日期（YYYY-MM-DD）' };
  }
  const nameOf = {};
  payRead('master').forEach(function (m) { if (payStore(m.store) === st) nameOf[String(m.emp_id).trim()] = String(m.name || ''); });
  const notIn = ids.filter(function (id) { return !Object.prototype.hasOwnProperty.call(nameOf, id); });
  if (notIn.length) return { ok: false, error: 'not_in_master', emp_ids: notIn, message: '下面這些編號不在本店薪資主檔，這次沒有儲存：' + notIn.join('、') };
  if (payMonthLocked_(payRead('run'), ym, st)) return { ok: false, error: 'locked', message: payLockedMsg_(ym, '選舉假名單') };
  // 投票日清單（7B）：既有檢查都過了才看。清除名單（沒勾人）不看日期。只認布林 true，其他值一律當沒確認。
  const voteDays = payElecVoteDaysOf_(ym);
  const offList = ids.length > 0 && PAY_ELEC_VOTE_DAYS.indexOf(date) < 0;
  if (offList && body.confirm_off_list !== true)
    return { ok: false, error: 'elec_date_unconfirmed', date: date, vote_days: voteDays, message: payElecOffListMsg_(date, voteDays) };
  const now = nowTaipeiIso(), note = String(body.note == null ? '' : body.note).slice(0, 100);
  const rows = ids.map(function (id) { return { ym: ym, date: date, store: st, emp_id: id, name: nameOf[id], note: note, updated_at: now }; });
  let lockedNow = false, snapBefore = null, snapAfter = null;
  if (!payWriteLocked_(['hol_emp', 'run'], function () {
    if (payMonthLocked_(payRead('run'), ym, st)) { lockedNow = true; return; }   // 拿到寫鎖後再查一次（別台剛鎖定）
    snapBefore = payRead('hol_emp').slice();   // 補休提醒用的「存檔前／後」兩份名單都取自寫鎖內同一份快照（Codex S2）
    const keep = snapBefore.filter(function (r) {
      return !(payYmStr_(r.ym) === ym && payStore(String(r.store == null ? '' : r.store).trim()) === st);
    });
    snapAfter = keep.concat(rows);
    payReplaceAll('hol_emp', snapAfter);
  })) return PAY_BUSY_;
  if (lockedNow) return { ok: false, error: 'locked', message: payLockedMsg_(ym, '選舉假名單') };
  payAppend('audit', [{ ts: now, ym: ym, action: 'hol_emp_set', operator: String(body.operator || 'admin'),
                        reason: st + ' 選舉假名單 ' + (date || '（清除）') + (offList ? '（不在投票日清單）' : '') + ' 共 ' + rows.length + ' 人', store: st }]);
  const res = { ok: true, count: rows.length, ym: ym, date: ids.length ? date : '', store: st };
  if (offList) res.off_list = true;   // 只有清單外日期才帶（清單內回應形狀不變）
  // 損益月中估算有 600 秒快取（同年月／門市／截止日）：名單改了就清掉這一格（Codex S4）
  try { var pk = 'pnlestimate|' + ym + '|' + st + '|' + pnlAsOfDate_(ym, todayTaipeiStr()); CacheService.getScriptCache().remove(pk); if (payXclaimOn_(ym)) CacheService.getScriptCache().remove(pk + '|' + PAY_XCLAIM_VER); } catch (e) { /* 清不掉就等它過期 */ }
  /* 選舉假那天的加班不能抵補休（Eason 2026-11-22 00:40）：勾選的人那天的加班如果已經拿去抵補休，補休帳會變負、本月鎖不了。
     存檔照樣成功，回人數提醒（不列姓名），鎖定時 comp_negative 會再列出是誰。
     比的是勾選的每一位（含當月離職的正職），名單用寫鎖內同一份快照；新變負或比存檔前更負都算（Codex S2）。
     檢查本身失敗（讀不到、班表日別查不到）→ 回 warn_check_failed，畫面分得出「零人」和「沒檢查成」。 */
  if (ids.length && snapBefore) {
    try {
      const b0 = payCompMonthBook(ym, { elecRows: snapBefore }), b1 = payCompMonthBook(ym, { elecRows: snapAfter });
      const master = payRead('master').filter(function (m) { return payStore(m.store) === st && payIsFt(m) && ids.indexOf(String(m.emp_id).trim()) >= 0; });
      let n = 0;
      master.forEach(function (e) {
        const c0 = b0.forEmp(e, st), c1 = b1.forEmp(e, st);
        if (c1.balance_h < 0 && c1.balance_h < c0.balance_h - 0.005) n++;
      });
      if (b0.kindErr() || b1.kindErr()) throw new Error('kind');
      if (n) {
        res.warn_comp_negative = n;
        res.warn_message = '已儲存。其中 ' + n + ' 人選舉日的加班先前已拿去抵補休；選舉假那天的加班不能抵補休，這 ' + n +
          ' 人的補休帳會變成負的，本月會鎖不了。請把多請的補休改成其他假別，或補核准加班申請。';
      }
    } catch (e) {
      res.warn_check_failed = true;
      res.warn_message = '已儲存，但這次沒能檢查補休帳（讀取失敗）。請到「6 薪資計算」重新計算看提醒；鎖定時會再檢查一次。';
    }
  }
  return res;
}

function handlePayrollConfigSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const stC = String(body.store || '');   // 空白＝寫集團預設；有值＝寫該門市覆寫
  const rows = Object.keys(body.config || {}).map(function (k) {
    return { key: k, value: String(body.config[k]), note: '', store: stC };
  });
  if (!rows.length) return { ok: false, error: 'config_required' };
  /* 一定要是正數的六個參數（分母、門檻、每日工時）：送來的值不是正數 → 整批不存（薪酬挑錯第 3 項，Eason 2026-11-11 確認）。
     金額欄的 0 是合法值，不在這張表裡。鍵與引擎的 PAY_CFG_POS_DEFAULT 同一組；
     這支會被 tests/config-single-save.test.js 單獨抽出來跑，所以清單寫在函式裡面。 */
  const posLabel = { daily_hours: '每日基本工時', leave_div_days: '事假費率分母（天）', leave_div_hours: '事假費率分母（時）',
    late_div_days: '遲到費率分母（天）', late_div_hours: '遲到費率分母（時）', meal_min_hours: '餐費補助門檻' };
  const badKeys = rows.filter(function (r) {
    if (!Object.prototype.hasOwnProperty.call(posLabel, r.key)) return false;
    const x = Number(String(r.value).trim());
    return typeof body.config[r.key] === 'boolean' || !(isFinite(x) && x > 0);
  }).map(function (r) { return r.key; });
  if (badKeys.length) return { ok: false, error: 'bad_value', keys: badKeys,
    message: badKeys.map(function (k) { return '「' + posLabel[k] + '」'; }).join('、') + '要填大於 0 的數字，這次沒有儲存' };
  /* 單項儲存（2026-10-10 Eason：「只套用到目前門市要一次單獨儲存一項，不要全部項目連動」）：
     帶 keys:true 時只換送來的這幾個鍵，同一 scope 的其他參數原樣保留。
     不帶＝舊行為（整批覆寫該 scope），setMode 等舊呼叫不受影響。 */
  if (body.keys === true) {
    const ks = {};
    rows.forEach(function (r) { ks[r.key] = true; });
    if (!payReplaceKeep_('config', function (r) {
      return !(String(r.store || '') === stC && ks[r.key]);
    }, rows)) return PAY_BUSY_;
    return { ok: true, keys: Object.keys(ks), store: stC };
  }
  if (!payReplaceKeep_('config', function (r) { return String(r.store || '') !== stC; }, rows)) return PAY_BUSY_;
  return { ok: true };
}

function handlePayrollHolidaySet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  if (!Array.isArray(body.holidays)) return { ok: false, error: 'holidays_required' };
  // 節日表改由營運系統發布（PAY_HOL_SOURCE=mini）：集團列只能由營運系統發布、本店專屬不再接受新的（第 4 題），整批覆寫一律擋（開關沒開時照舊）
  if (payHolSource_() === 'mini') return { ok: false, error: 'hol_source_mini',
    message: '節日表現在由營運系統發布，薪資這邊不能手動改紅字天數或國定假日；要改請到營運系統確認並發布新版。' };
  const stH = String(body.store || '');   // 空白＝集團共用；有值＝該門市專屬
  const mine = body.holidays.map(function (h) { h.store = stH; return h; });
  // 已鎖定月份那一列的 red_days／dates 有變動、被刪、或新增 → 整批不存（薪酬挑錯第 1 項）。在寫鎖內用最新資料比對。
  let lockedYms = [], pastNew = [];
  if (!payWriteLocked_(['holiday', 'run'], function () {
    const all = payRead('holiday');
    lockedYms = payHolidayLockedYms_(all, mine, stH, payRead('run'));
    if (lockedYms.length) return;
    pastNew = payHolSetPastNew_(all, mine, stH, currentYmTaipei());
    if (pastNew.length) return;
    payReplaceAll('holiday', all.filter(function (h) { return String(h.store || '') !== stH; }).concat(mine));
  })) return PAY_BUSY_;
  if (lockedYms.length) return { ok: false, error: 'locked', yms: lockedYms,
    message: payLockedMsg_(lockedYms.join('、'), '紅字天數') };
  if (pastNew.length) return { ok: false, error: 'hol_past_add', yms: pastNew,
    message: '已經過去的月份不能新增紅字天數：' + pastNew.join('、') + '（過去月份缺了不補，主管 2026-11-25 定案），整批沒有儲存。要補請資訊部人工到薪資試算表的 payroll_holiday 分頁處理。' };
  return { ok: true, count: mine.length, store: stH };
}

/** 整批儲存（payroll_holiday_set）要新增的「已經過去的月份」列（Codex 節日表第 2 輪；主管 2026-11-25「甲，也套用」：過去月份缺了不補）。
 *  同一個儲存範圍（stH：空白＝集團共用、有值＝該門市專屬）裡原本沒有、這次要新增，而且月份 < 台北本月（nowYm＝currentYmTaipei()）的月份，排序回傳。
 *  只擋新增；既有過去列的修改／刪除照舊只受鎖定檢查（payHolidayLockedYms_）管。獨立一段：要拿掉這條限制，刪這個函式與 handlePayrollHolidaySet 裡的兩處呼叫即可。 */
function payHolSetPastNew_(all, mine, stH, nowYm) {
  const had = {}, out = [];
  all.forEach(function (h) { if (String(h.store || '') === stH) had[String(h.ym)] = true; });
  mine.forEach(function (h) { const k = String(h.ym); if (k < String(nowYm) && !had[k] && out.indexOf(k) < 0) out.push(k); });
  return out.sort();
}

/** 人事行政總處「中華民國政府行政機關辦公日曆表」（政府資料開放平臺 dataset 14718）。
 *  回該年所有放假日（含週末）與備註；只讀不寫。
 *  ⚠ 這個 CSV 沒有跨網域授權（CORS），瀏覽器抓不到，所以一定要由後端代抓。
 *  ⚠ 每年的檔案網址不固定（還會出「更新版」），一律先查資料集的檔案清單再挑，不可寫死網址。
 *  CSV 欄位：西元日期(yyyymmdd)／星期／是否放假(2＝放假、0＝上班)／備註。 */
function payGovCalendar(year) {
  year = Number(year);
  if (!(year >= 2017 && year <= 2100)) return { ok: false, error: 'bad_year' };
  const roc = year - 1911, cacheKey = 'govcal_' + year;
  const cache = CacheService.getScriptCache();
  const hit = cache.get(cacheKey);
  if (hit) return JSON.parse(hit);
  try {
    const meta = JSON.parse(UrlFetchApp.fetch('https://data.gov.tw/api/v2/rest/dataset/14718',
      { muteHttpExceptions: true }).getContentText());
    const dist = ((meta.result || meta).distribution || []).filter(function (d) {
      const t = String(d.resourceDescription || '');
      return t.indexOf(roc + '年') === 0 && t.indexOf('辦公日曆表') >= 0 && t.indexOf('Google') < 0
        && String(d.resourceFormat || '').toUpperCase() === 'CSV';
    });
    if (!dist.length) return { ok: false, error: 'not_published',
      message: '人事行政總處還沒公布 ' + year + ' 年（民國 ' + roc + ' 年）的辦公日曆表' };
    // 同一年有「更新版」時取上傳月份最新的那份（網址裡的 dgpa/files/YYYYMM/）
    const upAt = function (d) { const m = String(d.resourceDownloadUrl || '').match(/files\/(\d{6})\//); return m ? m[1] : ''; };
    const pick = dist.reduce(function (a, b) { return upAt(b) >= upAt(a) ? b : a; });
    const blob = UrlFetchApp.fetch(pick.resourceDownloadUrl, { muteHttpExceptions: true }).getBlob();
    let txt = blob.getDataAsString('UTF-8');
    if (txt.indexOf('西元日期') < 0) txt = blob.getDataAsString('Big5');   // 舊年度的檔案是 Big5
    const days = [];
    txt.replace(/^﻿/, '').split(/\r?\n/).forEach(function (line) {
      const c = line.split(',');
      const m = String(c[0] || '').trim().match(/^(\d{4})(\d{2})(\d{2})$/);
      if (!m || String(c[2] || '').trim() !== '2') return;
      days.push({ date: m[1] + '-' + m[2] + '-' + m[3], week: String(c[1] || '').trim(),
                  note: String(c[3] || '').trim() });
    });
    if (!days.length) return { ok: false, error: 'parse_failed', message: '人事行政總處的檔案讀不懂（格式可能改了）' };
    const out = { ok: true, year: year, title: String(pick.resourceDescription || ''), source: pick.resourceDownloadUrl, days: days };
    try { cache.put(cacheKey, JSON.stringify(out), 21600); } catch (e) {}   // 6 小時；太大放不進去就算了
    return out;
  } catch (e) {
    Logger.log('payGovCalendar: ' + e);
    return { ok: false, error: 'fetch_failed', message: '連不上人事行政總處的資料：' + String(e.message || e) };
  }
}
function handlePayrollGovHolidays(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  return payGovCalendar(body.year);
}

/* 紅字天數整年自動同步（2026-09-18 Eason：「直接帶入整年度，不用再手動輸入」）。
 * 規則（動任何一條前先讀 skill 的「紅字天數」一節）：
 *  - 紅字天數＝行事曆上該月「是否放假=2」的天數（含週末、補假、調整放假）；Eason 手填的 5～9 月逐月與此相同。
 *  - 國定假日雙薪日期（Eason 2026-09-18 定案：「有國定假日跟補假，雙薪以補假日期為主」）：
 *      節日落在平日 → 節日當天；節日落在週末且有對應補假 → 改算補假那天（節日當天不算）；
 *      落在週末卻找不到補假 → 保留節日當天（不讓雙薪憑空消失）。調整放假不算。
 *    ⚠ 法律上這是「調移」，需同仁本人同意（勞動部）；同意書由公司處理，程式只照規則算。
 *  - 只動「集團共用」列（store 空白）；本店專屬列照舊優先、不碰。
 *  - ⚠ 只改「本月與未來」的月份；已經過去的月份若已存在就不動——那些月份多半已發薪，
 *    回頭改紅字天數或加國定假日，重算就會改到已發的錢。缺的過去月份才補（且不早於 PAY_HOL_SYNC_FROM）。
 *  - ⚠ 國定假日雙薪 2026-08-22 才上線，PAY_HOL_DOUBLE_FROM 之前的月份不寫日期（比照遲到規則「8 月起生效、不回頭」）。 */
const PAY_HOL_SYNC_FROM = '2026-05';     // 薪酬系統第一個月；更早的月份不建列（建了會被自動試算出一堆空的薪資）
const PAY_HOL_DOUBLE_FROM = '2026-08';   // 國定假日計時雙薪的生效月份
const PAY_HOL_NOT_HOLIDAY = /補假|調整放假/;   // 不是節日本身
const PAY_HOL_COMP = /補假/;                  // 公務機關的補假日

/** 算出雙薪日期：回 { dates:[…], moved:{節日:補假日} }。
 *  配對＝每個週末節日找「前後 7 天內、還沒被配走、最近的」補假（週六補前一個上班日、週日補後一個，連假會往後推）。
 *  extraComp＝鄰近年度的補假（元旦逢週六時補假在前一年 12/31），只拿來配對、不加進本年日期。 */
function payHolidayDoublePlan(days, extraComp) {
  const dn = function (s) { const p = String(s).split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000; };
  const weekend = function (s) { const w = new Date(dn(s) * 86400000).getUTCDay(); return w === 0 || w === 6; };
  const comp = days.filter(function (d) { return PAY_HOL_COMP.test(d.note || ''); }).map(function (d) { return d.date; });
  const pool = comp.concat(extraComp || []), used = {}, moved = {}, dates = comp.slice();
  days.filter(function (d) { return d.note && !PAY_HOL_NOT_HOLIDAY.test(d.note); })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; })
    .forEach(function (h) {
      if (!weekend(h.date)) { dates.push(h.date); return; }
      let best = null;
      pool.forEach(function (c) {
        if (used[c]) return;
        const g = Math.abs(dn(c) - dn(h.date));
        if (g <= 7 && (!best || g < best.g)) best = { c: c, g: g };
      });
      if (best) { used[best.c] = true; moved[h.date] = best.c; } else dates.push(h.date);
    });
  return { dates: dates.filter(function (d, i, a) { return a.indexOf(d) === i; }).sort(), moved: moved };
}

function payHolidayGovRows(cal, extraComp) {
  const by = {};
  for (let m = 1; m <= 12; m++) {
    const ym = cal.year + '-' + ('0' + m).slice(-2);
    by[ym] = { ym: ym, red_days: 0, note: '依人事行政總處' + cal.title, dates: [] };
  }
  (cal.days || []).forEach(function (d) { const r = by[String(d.date).slice(0, 7)]; if (r) r.red_days++; });
  const plan = payHolidayDoublePlan(cal.days || [], extraComp);
  plan.dates.forEach(function (d) { const r = by[d.slice(0, 7)]; if (r && r.ym >= PAY_HOL_DOUBLE_FROM) r.dates.push(d); });
  Object.keys(by).forEach(function (k) { by[k].dates = by[k].dates.sort().join(', '); });
  return { rows: by, moved: plan.moved };
}

function payHolidaySync(years, operator) {
  const nowYm = currentYmTaipei();
  const status = [], names = {}, want = {}, moved = {};
  (years || []).forEach(function (y) {
    const cal = payGovCalendar(y);
    if (!cal.ok) { status.push({ year: Number(y), ok: false, error: cal.error, message: cal.message }); return; }
    status.push({ year: cal.year, ok: true, title: cal.title });
    (cal.days || []).forEach(function (d) { if (d.note) names[d.date] = d.note; });
    // 元旦逢週六 → 補假在前一年 12/31，要拿前一年的行事曆來配對，否則元旦當天會被當成「找不到補假」而重複算
    let extra = [];
    const edge = (cal.days || []).some(function (d) {
      return d.note && !PAY_HOL_NOT_HOLIDAY.test(d.note) && String(d.date).slice(5) <= '01-07';
    });
    if (edge) {
      const prev = payGovCalendar(Number(y) - 1);
      if (prev.ok) extra = prev.days.filter(function (d) {
        return PAY_HOL_COMP.test(d.note || '') && String(d.date).slice(5) >= '12-25';
      }).map(function (d) { return d.date; });
    }
    const plan = payHolidayGovRows(cal, extra);
    Object.keys(plan.moved).forEach(function (h) { moved[h] = plan.moved[h]; });
    Object.keys(plan.rows).forEach(function (k) { if (k >= PAY_HOL_SYNC_FROM) want[k] = plan.rows[k]; });
  });
  const all = payRead('holiday'), changed = [];
  /* 已鎖定月份不動（薪酬挑錯第 1 項補洞，2026-11-11）：這支只動集團共用列；某個月份只要有任何「使用集團共用列的門市」
     已鎖定，就不改也不補那個月的列，回傳 skipped_locked 列出。先找出這次會動到的月份，有才讀 payroll_run。 */
  // F17：那格空白／不是數字也算「不一樣」，本月以後的集團列會被補上（不然紅字 0 天的月份會一直被計算擋下）
  const differs = function (r, w) { return !(payRedDaysCheck_(r, String(r.ym)).ok && payNum(r.red_days) === w.red_days && payHolidayDates(r).join(', ') === w.dates); };
  const seen = {}, cand = [];
  all.forEach(function (r) {
    const k = String(r.ym);
    if (String(r.store || '') !== '' || !want[k]) return;
    seen[k] = true;
    if (k >= nowYm && differs(r, want[k])) cand.push(k);
  });
  /* 已經過去的月份缺列不補（主管 2026-11-25 定案：「過去的月份整月沒有節日資料時，不補上」，現行做法也套用）：
     「已經過去」＝月份 < 台北本月 currentYmTaipei()（跟推送 payHolPubPlan_、算薪擋下同一個判斷）。開頁同步、算薪缺列時的同步、退回 gov 後的同步都走這裡。
     沒有過去缺列時 cand 跟改動前完全相同（回應與分頁寫入逐字相同，tools/hol-gov-equiv.js）。 */
  const pastMissing = [];
  Object.keys(want).forEach(function (k) { if (seen[k]) return; if (k < nowYm) pastMissing.push(k); else cand.push(k); });
  const skipped = cand.length ? payHolidaySyncLockedYms_(cand, all, payRead('run')) : [];
  const isSkipped = {};
  skipped.forEach(function (k) { isSkipped[k] = true; });
  const out = all.map(function (r) {
    const k = String(r.ym);
    if (String(r.store || '') !== '' || !want[k]) return r;
    const w = want[k]; delete want[k];
    if (k < nowYm) return r;   // 已經過去且已存在的月份不動
    if (!differs(r, w)) return r;
    if (isSkipped[k]) return r;   // 已有門市鎖定：不動
    changed.push(k);
    return { ym: k, red_days: w.red_days, note: w.note, dates: w.dates, store: '' };
  });
  Object.keys(want).sort().forEach(function (k) {   // 還沒有的月份：補上
    if (k < nowYm) return;      // 已經過去的月份缺列：不補（見上方 pastMissing）
    if (isSkipped[k]) return;   // 已有門市鎖定：不補
    const w = want[k];
    out.push({ ym: k, red_days: w.red_days, note: w.note, dates: w.dates, store: '' });
    changed.push(k);
  });
  let skipMsg = skipped.length ? skipped.join('、') + ' 已有門市鎖定，這次沒有同步紅字天數（要更新請先解鎖）' : '';
  pastMissing.sort();
  if (pastMissing.length) skipMsg += (skipMsg ? '；' : '') + payHolPastSyncText_(pastMissing);
  if (changed.length) {
    payReplaceAll('holiday', out);
    payAppend('audit', [{ ts: nowTaipeiIso(), ym: '', action: 'holiday_sync', operator: String(operator || 'auto'),
      reason: '依人事行政總處辦公日曆表更新紅字天數：' + changed.join('、'), store: '' }]);
  }
  const res = { status: status, names: names, moved: moved, changed: changed, skipped_locked: skipped, message: skipMsg };
  if (pastMissing.length) res.past_missing = pastMissing;   // 只有過去缺列時才多這個欄位（沒有時回應跟改動前相同）
  return res;
}

function handlePayrollHolidaySync(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const years = (Array.isArray(body.years) ? body.years : [body.year])
    .map(Number).filter(function (y, i, a) { return y >= 2017 && y <= 2100 && a.indexOf(y) === i; });
  if (!years.length) return { ok: false, error: 'bad_year' };
  if (payHolSource_() === 'mini') return payHolSyncMini_(years, body);   // 節日表改由營運系統發布：不連人事行政總處、不寫分頁（見下方「節日表由營運系統發布」）
  const r = payHolidaySync(years, body.operator);
  const out = { ok: true, changed: r.changed, status: r.status, names: r.names, moved: r.moved,
           skipped_locked: r.skipped_locked, message: r.message,   // 已有門市鎖定而沒有同步的月份與說明（沒有就是 []、''）
           sync_from: PAY_HOL_SYNC_FROM, double_from: PAY_HOL_DOUBLE_FROM,
           holidays: payHolidayList(payStore(body.store)) };
  if (r.past_missing) out.past_missing = r.past_missing;   // 已經過去、缺列沒補的月份（只有有的時候才出現，沒有時回應跟改動前相同）
  return out;
}

/* ═══════════════════ 節日表由營運系統發布（節日表只留一份，第 2 個改動，2026-11-24） ═══════════════════
 * 主管裁示：「整個系統只會有一份節日表，節日表的日期都是參照行政院人事處頒布的行事曆」。
 * 正本在營運系統（mala-store-ops server/holidays/master.json，人資主管確認後生效），由營運系統推送每月「紅字天數＋國定假日加發日」過來。
 * 這一段只換「payroll_holiday 分頁的資料從哪裡來」；讀分頁的計算（payHolidayRow／payHolidayDates／payRedDaysCheck_ 與所有用到它們的地方）一個字都沒改。
 * 說明文件：docs/holiday-publish/README.md。
 *
 * 開關：指令碼屬性 PAY_HOL_SOURCE
 *   沒設、'gov'、其他任何值 ＝ 現行做法（薪資頁打開與算薪缺列時自己向人事行政總處抓行事曆、payHolidaySync 寫分頁）。跟改版前逐步相同。
 *   'mini'（不分大小寫、前後空白不算）＝ 只收營運系統推送：
 *     ・payroll_holiday_sync（薪資頁打開時背景呼叫）：不連外、不寫分頁，只回目前分頁內容＋收到的版本；缺本月資料時 message 說明。
 *     ・payroll_calc 該月沒有列：不再自己同步，回 no_holiday 並說明要去營運系統發布（不會當成沒有節日）。
 *     ・payroll_holiday_set（手動整批覆寫）：擋下（第 4 題：本店專屬不再接受新的；集團列只能由營運系統發布）。
 *   改回預設（刪掉屬性或設 gov）＝ 立即退回現行做法，分頁內容不用搬。
 *
 * 推送動作 payroll_holiday_publish（服務金鑰，指令碼屬性 PAY_HOL_SVC_KEY；沒設＝全部拒絕）：
 *   ・PAY_HOL_SOURCE 不是 mini 時只接受 dry_run（試推：回報會改哪些月份，不寫入）。
 *   ・內容整份檢查，不合格整份拒收（bad_payload，分頁一格不動）；版本不能倒退（version_rollback）；同版本內容不同（version_conflict）。
 *   ・同版本同內容重送：不寫入、回 added:false（reapply:true 才把分頁跟這一版對齊）。
 *   ・只動「集團共用」列（store 空白）、只動本月與未來的月份；已經過去的月份一律不動（有差異、缺列都只回報）；
 *     使用集團列的門市已鎖定的月份跳過（payHolidaySyncLockedYms_，同 payHolidaySync）；本店專屬列一律不碰。
 *   ・寫入在寫鎖內（payWriteLocked_），成功後記一筆稽核 holiday_publish，版本記在指令碼屬性 PAY_HOL_PUB。 */
const PAY_HOL_PUB_PROP_ = 'PAY_HOL_PUB';          // 目前生效的版本 {version, hash, published_at, confirmed_by, source, received_at, years}
const PAY_HOL_PUB_VIEW_PROP_ = 'PAY_HOL_PUB_VIEW'; // 薪資頁顯示用 {moved, names}（只影響畫面上的節日名稱與「替哪天補假」）
const PAY_HOL_PUB_V_ = 1;
const PAY_HOL_PUB_MAX_ROWS_ = 240;                // 最多 20 年
const PAY_HOL_PUB_YEAR_MIN_ = 105, PAY_HOL_PUB_YEAR_MAX_ = 130;   // 整年紅字天數合理範圍（106～116 年原檔每年 115～121 天）
const PAY_HOL_PUB_WKND_LO_ = 3, PAY_HOL_PUB_WKND_HI_ = 9;        // 每月紅字天數＝週末天數 −3 ～ ＋9（補行上班最多讓週末少幾天、連假最多多幾天）

/** 節日資料來源：'mini'＝只收營運系統推送；其他一律 'gov'（現行做法）。每次都當場讀屬性（改完下一個請求就生效）。 */
function payHolSource_() {
  let v = '';
  try { v = String(PropertiesService.getScriptProperties().getProperty('PAY_HOL_SOURCE') || ''); } catch (e) { v = ''; }
  return v.trim().toLowerCase() === 'mini' ? 'mini' : 'gov';
}
function payHolPubSvcOk_(body) {
  let key = '';
  try { key = String(PropertiesService.getScriptProperties().getProperty('PAY_HOL_SVC_KEY') || ''); } catch (e) { key = ''; }
  return !!key && typeof body.svcKey === 'string' && payHolCtEq_(body.svcKey, key);
}
/** 定時比對（獨立審查第 1 輪殘餘 c）：Apps Script 沒有內建的定時比較，自己寫。不論在哪一個字元不同、長度差多少，
 *  都跑滿「較長那一邊」的長度、不提前結束；長度不同另外記進結果。只回 true／false，不回傳或記錄任何一邊的內容。 */
function payHolCtEq_(a, b) {
  a = String(a); b = String(b);
  const n = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < n; i++) diff |= (i < a.length ? a.charCodeAt(i) : 0) ^ (i < b.length ? b.charCodeAt(i) : 0);
  return diff === 0;
}
function payHolPubState_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PAY_HOL_PUB_PROP_);
    const o = raw ? JSON.parse(raw) : null;
    return o && typeof o === 'object' && typeof o.version === 'string' ? o : null;
  } catch (e) { return null; }
}
function payHolPubView_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PAY_HOL_PUB_VIEW_PROP_);
    const o = raw ? JSON.parse(raw) : null;
    return o && typeof o === 'object' ? o : {};
  } catch (e) { return {}; }
}
/** 版本比大小：'2027-3' → [2027, 3]。a<b 回負數、相同回 0、a>b 回正數。 */
function payHolVerCmp_(a, b) {
  const pa = String(a).split('-').map(Number), pb = String(b).split('-').map(Number);
  return (pa[0] - pb[0]) || (pa[1] - pb[1]);
}
/** 內容指紋（同版本重送判斷用；不是安全用途）：53 位元 cyrb53，對同一份字串永遠相同。 */
function payHolPubHash_(s) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}
const PAY_HOL_DATE_RE_ = /^\d{4}-\d{2}-\d{2}$/;
function payHolIsDate_(s) {
  if (typeof s !== 'string' || !PAY_HOL_DATE_RE_.test(s)) return false;
  const p = s.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
}
/** 某月週末（六、日）天數 */
function payHolWeekends_(ym) {
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7), n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let c = 0;
  for (let d = 1; d <= n; d++) { const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); if (w === 0 || w === 6) c++; }
  return c;
}

/** 推送內容檢查（純函式，不讀寫任何東西）。nowYm＝台北本月。
 *  合格回 {ok:true, version, rows:{ym:{ym,red_days,note,dates}}（全部月份）, years:[…], hash, meta:{published_at, confirmed_by, source}, view:{moved, names}}；
 *  不合格回 {ok:false, error:'bad_payload', problems:[…], message}（problems 最多列 20 條）。 */
function payHolPubValidate_(body, nowYm) {
  const P = [];
  const bad = function (m) { if (P.length < 20) P.push(m); };
  const isObj = function (o) { return !!o && typeof o === 'object' && !Array.isArray(o); };
  if (body.v !== PAY_HOL_PUB_V_) bad('v 要是 ' + PAY_HOL_PUB_V_);
  const ver = body.version;
  const vm_ = typeof ver === 'string' ? /^(\d{4})-([1-9]\d{0,3})$/.exec(ver) : null;
  if (!vm_) bad('version 格式要是「西元年-第幾版」，例 2027-3');
  const pubAt = body.published_at;
  if (typeof pubAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?([+-]\d{2}:\d{2}|Z)$/.test(pubAt) || !payHolIsDate_(pubAt.slice(0, 10))) bad('published_at 要是含時區的時間，例 2026-12-01T06:10:00+08:00');
  const optStr = function (k, max) { const v = body[k]; if (v === undefined || v === null || v === '') return ''; if (typeof v !== 'string' || v.length > max) { bad(k + ' 要是 ' + max + ' 字以內的文字'); return ''; } return v; };
  const confirmedBy = optStr('confirmed_by', 40), source = optStr('source', 200);
  if (body.dry_run !== undefined && typeof body.dry_run !== 'boolean') bad('dry_run 只能是 true／false');
  if (body.reapply !== undefined && typeof body.reapply !== 'boolean') bad('reapply 只能是 true／false');
  const rowsIn = body.rows;
  const rows = {}, byYear = {};
  if (!isObj(rowsIn)) bad('rows 要是以月份為鍵的物件（營運系統 payrollRows().rows）');
  else {
    const keys = Object.keys(rowsIn);
    if (!keys.length) bad('rows 是空的：不接受空表');
    if (keys.length > PAY_HOL_PUB_MAX_ROWS_) bad('rows 超過 ' + PAY_HOL_PUB_MAX_ROWS_ + ' 個月');
    keys.slice(0, PAY_HOL_PUB_MAX_ROWS_).forEach(function (k) {
      const r = rowsIn[k];
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(k) || +k.slice(0, 4) < 2017 || +k.slice(0, 4) > 2100) { bad('月份鍵 ' + String(k).slice(0, 20) + ' 格式不對（要 YYYY-MM，2017～2100 年）'); return; }
      if (!isObj(r)) { bad(k + ' 那一列不是物件'); return; }
      const extra = Object.keys(r).filter(function (x) { return ['ym', 'red_days', 'note', 'dates', 'store'].indexOf(x) < 0; });
      if (extra.length) bad(k + ' 有不認得的欄位：' + extra.slice(0, 5).join('、'));
      if (r.store !== undefined && r.store !== '') bad(k + ' 帶了門市（store）：本店專屬節日不再接受新的，推送只能是集團共用');
      if (r.ym !== k) bad(k + ' 那一列的 ym 跟鍵不同');
      const n = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7), 0)).getUTCDate(), wk = payHolWeekends_(k);
      const rd = r.red_days;
      if (typeof rd !== 'number' || !Number.isInteger(rd)) bad(k + ' 的 red_days 要是整數');
      else if (rd < Math.max(0, wk - PAY_HOL_PUB_WKND_LO_) || rd > Math.min(n, wk + PAY_HOL_PUB_WKND_HI_)) bad(k + ' 的紅字天數 ' + rd + ' 不合理（這個月週末 ' + wk + ' 天，合理範圍 ' + Math.max(0, wk - PAY_HOL_PUB_WKND_LO_) + '～' + Math.min(n, wk + PAY_HOL_PUB_WKND_HI_) + '）');
      if (r.note !== undefined && (typeof r.note !== 'string' || r.note.length > 200)) bad(k + ' 的 note 要是 200 字以內的文字');
      const ds = r.dates;
      let list = [];
      if (typeof ds !== 'string') bad(k + ' 的 dates 要是文字（逗號加空白分隔的 YYYY-MM-DD，沒有就空字串）');
      else if (ds !== '') {
        if (!/^\d{4}-\d{2}-\d{2}(, \d{4}-\d{2}-\d{2})*$/.test(ds)) bad(k + ' 的 dates 格式不對（要「YYYY-MM-DD, YYYY-MM-DD」）');
        else {
          list = ds.split(', ');
          list.forEach(function (d) { if (!payHolIsDate_(d)) bad(k + ' 的 dates 有不存在的日期 ' + d); else if (d.slice(0, 7) !== k) bad(k + ' 的 dates 有別的月份的日期 ' + d); });
          for (let i = 1; i < list.length; i++) if (!(list[i - 1] < list[i])) { bad(k + ' 的 dates 要由小到大、不能重複'); break; }
          if (k < PAY_HOL_DOUBLE_FROM) bad(k + ' 在國定假日加發生效（' + PAY_HOL_DOUBLE_FROM + '）之前，dates 要是空的');
          if (typeof rd === 'number' && list.length > rd) bad(k + ' 的加發日 ' + list.length + ' 天比紅字天數 ' + rd + ' 還多');
        }
      }
      rows[k] = { ym: k, red_days: rd, note: typeof r.note === 'string' ? r.note : '', dates: typeof ds === 'string' ? ds : '' };
      (byYear[k.slice(0, 4)] = byYear[k.slice(0, 4)] || []).push(k);
    });
  }
  const years = Object.keys(byYear).sort();
  years.forEach(function (y) {
    if (byYear[y].length !== 12) bad(y + ' 年只有 ' + byYear[y].length + ' 個月：一年要整年 12 個月一起送，不接受半套');
    else {
      let t = 0; byYear[y].forEach(function (k) { if (typeof rows[k].red_days === 'number') t += rows[k].red_days; });
      if (t < PAY_HOL_PUB_YEAR_MIN_ || t > PAY_HOL_PUB_YEAR_MAX_) bad(y + ' 年紅字天數合計 ' + t + ' 天不合理（合理範圍 ' + PAY_HOL_PUB_YEAR_MIN_ + '～' + PAY_HOL_PUB_YEAR_MAX_ + '）');
    }
  });
  for (let i = 1; i < years.length; i++) if (+years[i] !== +years[i - 1] + 1) { bad('年份中間斷掉（' + years[i - 1] + '→' + years[i] + '）'); break; }
  const nowY = String(nowYm).slice(0, 4);
  if (years.length && years.indexOf(nowY) < 0) bad('沒有今年（' + nowY + '）的資料');
  if (vm_ && years.length && vm_[1] !== years[years.length - 1]) bad('version 的年份 ' + vm_[1] + ' 跟內容最後一年 ' + years[years.length - 1] + ' 不同');
  // 顯示用（選填）：moved＝{週末節日:補假日}、names＝{日期:原檔備註}
  const view = {};
  if (body.moved !== undefined) {
    if (!isObj(body.moved) || Object.keys(body.moved).length > 400) bad('moved 要是 {日期:日期} 物件（最多 400 筆）');
    else { Object.keys(body.moved).forEach(function (k) { if (!payHolIsDate_(k) || !payHolIsDate_(body.moved[k])) bad('moved 有不是日期的內容'); }); view.moved = body.moved; }
  }
  if (body.names !== undefined) {
    if (!isObj(body.names) || Object.keys(body.names).length > 1000) bad('names 要是 {日期:名稱} 物件（最多 1000 筆）');
    else { Object.keys(body.names).forEach(function (k) { const v = body.names[k]; if (!payHolIsDate_(k) || typeof v !== 'string' || v.length > 40) bad('names 有不是「日期:40 字以內名稱」的內容'); }); view.names = body.names; }
  }
  if (P.length) return { ok: false, error: 'bad_payload', problems: P,
    message: '節日表推送內容不合格，整份沒有收（薪資的節日資料沒有變動）：' + P.slice(0, 3).join('；') + (P.length > 3 ? '…等 ' + P.length + ' 項' : '') };
  /* 指紋只算紅字天數與加發日，不算說明（note）（獨立審查第 1 輪殘餘 d）：營運系統只在節日內容變時升版，來源標題更新（note＝「依人事行政總處＋標題」）
     維持同版；薪資這邊寫分頁也本來就不看說明（payHolPubPlan_ 的 differs）。說明算進指紋會讓同版只換標題被當成 version_conflict。 */
  const canon = Object.keys(rows).sort().map(function (k) { const r = rows[k]; return [k, r.red_days, r.dates].join('|'); }).join('\n');
  return { ok: true, version: ver, rows: rows, years: years, hash: payHolPubHash_(canon),
           meta: { published_at: pubAt, confirmed_by: confirmedBy, source: source }, view: view };
}

/** 套用計畫（純函式）：all＝holiday 分頁全部列；rows＝推送的全部月份；runs＝payroll_run 全部列（只在有候選月份時才用）。
 *  規則照 payHolidaySync（只動集團列、本月與未來、鎖定跳過），差別：已經過去的月份連缺列也不補（第 9 題「一律不動」；2026-11-25 主管再定案：整月沒有資料也不補）。
 *  回 {out（寫回整張用）, added, updated, skipped_locked, skipped_past（過去月份內容跟推送不同）, past_missing（過去月份缺列）, own_rows}。 */
function payHolPubPlan_(all, rows, nowYm, runsFn) {
  const want = {};
  Object.keys(rows).forEach(function (k) { if (k >= PAY_HOL_SYNC_FROM) want[k] = rows[k]; });
  const differs = function (r, w) { return !(payRedDaysCheck_(r, String(r.ym)).ok && payNum(r.red_days) === w.red_days && payHolidayDates(r).join(', ') === w.dates); };
  const seen = {}, cand = [], skippedPast = [], pastMissing = [];
  let own = 0;
  all.forEach(function (r) {
    if (String(r.store || '') !== '') { own++; return; }
    const k = String(r.ym);
    if (!want[k] || seen[k]) return;
    seen[k] = true;
    if (!differs(r, want[k])) return;
    if (k < nowYm) skippedPast.push(k); else cand.push(k);
  });
  Object.keys(want).forEach(function (k) { if (seen[k]) return; if (k < nowYm) pastMissing.push(k); else cand.push(k); });
  const skipped = cand.length ? payHolidaySyncLockedYms_(cand, all, runsFn()) : [];
  const isSkipped = {}, isCand = {};
  skipped.forEach(function (k) { isSkipped[k] = true; });
  cand.forEach(function (k) { if (!isSkipped[k]) isCand[k] = true; });
  const done = {}, updated = [], added = [];
  const out = all.map(function (r) {
    const k = String(r.ym);
    if (String(r.store || '') !== '' || !isCand[k] || done[k]) return r;
    done[k] = true; updated.push(k);
    const w = want[k];
    return { ym: k, red_days: w.red_days, note: w.note, dates: w.dates, store: '' };
  });
  Object.keys(isCand).sort().forEach(function (k) {
    if (done[k]) return;
    const w = want[k];
    out.push({ ym: k, red_days: w.red_days, note: w.note, dates: w.dates, store: '' });
    added.push(k);
  });
  return { out: out, added: added.sort(), updated: updated.sort(), skipped_locked: skipped, skipped_past: skippedPast.sort(),
           past_missing: pastMissing.sort(), own_rows: own };
}

/** {action:'payroll_holiday_publish', svcKey, v:1, version, published_at, confirmed_by（正式推送必填、試推選填）, source?, rows:{YYYY-MM:{ym,red_days,note,dates}}, moved?, names?, dry_run?, reapply?}
 *  格式與回應見 docs/holiday-publish/README.md。 */
function handlePayrollHolidayPublish(body) {
  body = body || {};
  if (!payHolPubSvcOk_(body)) return { ok: false, error: 'unauthorized' };
  const nowYm = currentYmTaipei();
  const chk = payHolPubValidate_(body, nowYm);
  if (!chk.ok) return chk;
  const mode = payHolSource_(), dry = body.dry_run === true;
  // 正式推送（含 reapply）一定要帶確認人（獨立審查第 1 輪殘餘 b；已定案「人資主管確認過的版本才生效」）。試推可以不帶。
  // 錯誤碼沿用 bad_payload（營運系統已認得、列為拒收不重送），不另開新碼。
  if (!dry && !chk.meta.confirmed_by) return { ok: false, error: 'bad_payload', problems: ['正式推送要帶 confirmed_by（確認這一版的人）'],
    message: '節日表推送沒有帶確認人，整份沒有收（薪資的節日資料沒有變動）：人資主管確認過的版本才能正式推送' };
  if (mode !== 'mini' && !dry) return { ok: false, error: 'hol_source_gov', mode: mode,
    message: '薪資的節日資料目前還是自己向人事行政總處抓（PAY_HOL_SOURCE 不是 mini），這次只接受試推（dry_run），沒有寫入' };
  const st0 = payHolPubState_();
  if (st0 && payHolVerCmp_(chk.version, st0.version) < 0) return { ok: false, error: 'version_rollback', version: chk.version, current: st0.version,
    message: '節日表版本 ' + chk.version + ' 比薪資目前用的 ' + st0.version + ' 舊，沒有收' };
  const same = !!(st0 && payHolVerCmp_(chk.version, st0.version) === 0);
  if (same && st0.hash !== chk.hash) return { ok: false, error: 'version_conflict', version: chk.version,
    message: '節日表版本 ' + chk.version + ' 內容跟上次收到的同版本不一樣（同一版本不能改內容，請營運系統升版再發布），沒有收' };
  const apply = !same || body.reapply === true;
  /* 不寫的路徑（試推、同版本沒帶 reapply）一律用 payReadNoCreate_：payRead → paySheet 在分頁不存在時會建分頁、寫表頭、凍結首列，
     試推（gov 也會收）因此有寫入、開關照舊時行為跟改動前不同（獨立審查第 1 輪擋項 1）。分頁不存在＝當成沒有列，照樣算出預覽。 */
  const ro = dry || !apply, rd = ro ? payReadNoCreate_ : payRead;
  let plan = null, wrote = false;
  const work = function () {
    const all = rd('holiday');
    plan = payHolPubPlan_(all, chk.rows, nowYm, function () { return rd('run'); });
    if (ro) return;
    const changed = plan.added.concat(plan.updated).sort();
    if (changed.length) payReplaceAll('holiday', plan.out);
    const parts = [];
    if (plan.added.length) parts.push('新增 ' + plan.added.join('、'));
    if (plan.updated.length) parts.push('內容有變 ' + plan.updated.join('、'));
    if (!changed.length) parts.push('沒有月份要改');
    if (plan.skipped_locked.length) parts.push('已鎖定跳過 ' + plan.skipped_locked.join('、'));
    if (plan.skipped_past.length || plan.past_missing.length) parts.push('已經過去的月份不動 ' + plan.skipped_past.concat(plan.past_missing).sort().join('、'));
    payAppend('audit', [{ ts: nowTaipeiIso(), ym: '', action: 'holiday_publish',
      operator: 'mini' + (chk.meta.confirmed_by ? '（' + chk.meta.confirmed_by + '確認）' : ''),
      reason: '營運系統節日表 ' + (same ? '重新套用 ' : '') + '版本 ' + chk.version + '（發布 ' + chk.meta.published_at + '）：' + parts.join('；'), store: '' }]);
    wrote = true;
  };
  if (ro) work();   // 只讀：不取寫鎖
  else if (!payWriteLocked_(['holiday', 'run'], work)) return PAY_BUSY_;
  // 這次沒跟上這一版的月份（已鎖定、已經過去內容不同、已經過去缺列）：記下來給薪資頁版本行顯示
  const lag = plan ? { locked: plan.skipped_locked, past: plan.skipped_past, missing: plan.past_missing } : null;
  if (wrote && same) {   // reapply：版本不變，只更新「沒跟上的月份」
    const st1 = Object.assign({}, st0, { lag: lag });
    PropertiesService.getScriptProperties().setProperty(PAY_HOL_PUB_PROP_, JSON.stringify(st1));
  }
  if (wrote && !same) {   // 分頁與稽核都寫好了才記版本（記版本失敗：下次同版本重送會再比一次、補記，不會重複改分頁）
    /* 順序：先寫顯示資料、最後才記版本（獨立審查第 1 輪殘餘 a）。版本紀錄＝這一版「全部寫完」的記號：
       顯示資料寫失敗 → 版本沒記 → 同版重送仍當新版本，分頁相同不會再改，顯示資料與版本會補齊；
       以前先記版本，顯示資料寫失敗時同版重送回「沒變」、補不回來。 */
    const props = PropertiesService.getScriptProperties();
    let v = JSON.stringify(chk.view);
    if (v.length > 8500) v = JSON.stringify({ moved: chk.view.moved });   // 屬性單格上限約 9KB；名稱放不下就只留補假對照
    if (v.length > 8500) v = '{}';
    props.setProperty(PAY_HOL_PUB_VIEW_PROP_, v);
    props.setProperty(PAY_HOL_PUB_PROP_, JSON.stringify({ version: chk.version, hash: chk.hash, published_at: chk.meta.published_at,
      confirmed_by: chk.meta.confirmed_by, source: chk.meta.source, received_at: nowTaipeiIso(), years: chk.years, lag: lag }));
  }
  const changed = plan.added.concat(plan.updated).sort();
  const res = { ok: true, mode: mode, dry_run: dry, version: chk.version, current: st0 ? st0.version : '',
    added: dry ? !same : (!same && wrote),
    months_new: plan.added, months_changed: plan.updated, skipped_locked: plan.skipped_locked,
    skipped_past: plan.skipped_past, past_missing: plan.past_missing, own_rows: plan.own_rows };
  if (dry) res.would_change = changed; else res.changed = apply ? changed : [];
  if (same && !apply) res.drift = changed;   // 同版本重送：分頁跟這一版不同的月份（沒有寫；要對齊帶 reapply:true）
  return Object.assign(res, payHolPastRefusal_(plan));
}

/** 已經過去的月份一律不寫（主管 2026-11-25 定案＝方案乙：「過去的月份整月沒有節日資料時，不補上。」）。
 *  推送是整份節日表（今年 1 月起都在裡面），不能因為過去月份整份拒收（本月與未來照常寫）；過去月份在回應裡逐月講明拒絕：
 *  有月份＝{past_code:'hol_past_frozen', past_refused:[月份], past_message:白話}；沒有＝{}（回應跟以前逐字相同）。
 *  試推、正式推送、reapply 都一樣。「已經過去」沿用 payHolPubPlan_ 的判斷（月份 < 台北本月 currentYmTaipei()）。 */
function payHolPastRefusal_(plan) {
  const miss = (plan && plan.past_missing) || [], diff = (plan && plan.skipped_past) || [];
  if (!miss.length && !diff.length) return {};
  const parts = [];
  if (miss.length) parts.push(miss.join('、') + ' 整月沒有節日資料，不會補上，這幾個月不能在系統裡計算薪資，要人工到薪資試算表的 payroll_holiday 分頁補上（系統外處理）');
  if (diff.length) parts.push(diff.join('、') + ' 跟這一版不同，不會改，維持原本的內容（已發的薪資不變），要改只能在系統外處理');
  return { past_code: 'hol_past_frozen', past_refused: miss.concat(diff).sort(),
    past_message: '已經過去的月份不寫入節日資料（整月沒有資料也不補）：' + parts.join('；') + '。' };
}

/** 已經過去的月份整月沒有節日資料（主管 2026-11-25 定案：不補上，現行做法也套用）：算薪擋下的那一句（gov、mini 共用）。 */
function payHolPastNoRowText_(ym) {
  return '薪資計算（' + ym + '）：這個月已經過去、整月沒有節日資料；已經過去的月份系統不會補上紅字天數與國定假日，這次沒有計算。' +
    '要算這個月，請聯絡資訊部人工到薪資試算表的 payroll_holiday 分頁補上這個月（系統外處理）。';
}
/** 現行做法（gov）開頁同步時，已經過去、缺列沒補的月份（排序過的陣列）給畫面的一句。 */
function payHolPastSyncText_(yms) {
  return yms.join('、') + ' 已經過去、整月沒有節日資料，系統不會補上（不能計算薪資）；要算請聯絡資訊部人工到薪資試算表的 payroll_holiday 分頁補上';
}
/** 只收推送時某月沒有節日資料的回應（算薪用）。ym 已經過去＝推送與任何管道都不補，只能人工到分頁補（系統外處理）；本月或未來＝請營運系統發布。 */
function payHolNoRowMsg_(ym, nowYm) {
  if (String(ym) < String(nowYm)) return { ok: false, error: 'no_holiday', hol_source: 'mini', hol_past: true, message: payHolPastNoRowText_(ym) };
  return { ok: false, error: 'no_holiday', hol_source: 'mini',
    message: '薪資計算（' + ym + '）：還沒有這個月的節日資料，這次沒有計算。請先到營運系統確認並發布 ' + String(ym).slice(0, 4) + ' 年節日表，再重新計算。' };
}
/** 只收推送時給畫面的資料（payroll_holiday_sync、payroll_master_get 共用）：list＝該店有效的紅字天數清單；years＝要檢查缺列的年份。 */
function payHolMiniInfo_(list, years) {
  const pub = payHolPubState_(), view = payHolPubView_(), has = {};
  (list || []).forEach(function (h) { has[String(h.ym)] = true; });
  const missing = [];
  years.forEach(function (y) { for (let m = 1; m <= 12; m++) { const k = y + '-' + ('0' + m).slice(-2); if (k >= PAY_HOL_SYNC_FROM && !has[k]) missing.push(k); } });
  const nowYm = currentYmTaipei();
  let msg = '';
  if (!pub) msg = '請先到營運系統確認並發布節日表。';   // 版本行已經寫「還沒有收到任何一版」
  else if (!has[nowYm]) msg = '還沒有 ' + nowYm + ' 的節日資料，這個月不能計算薪資；請先到營運系統確認並發布 ' + nowYm.slice(0, 4) + ' 年節日表。';
  const lag = pub && pub.lag && typeof pub.lag === 'object' ? pub.lag : null;
  return { hol_source: 'mini', names: view.names || {}, moved: view.moved || {}, double_from: PAY_HOL_DOUBLE_FROM, hol_message: msg, hol_missing: missing,
           hol_pub: pub ? { version: pub.version, published_at: pub.published_at, confirmed_by: pub.confirmed_by || '', source: pub.source || '', received_at: pub.received_at || '',
                            lag: { locked: (lag && lag.locked) || [], past: (lag && lag.past) || [], missing: (lag && lag.missing) || [] } } : null };
}
/** payroll_holiday_sync 在 PAY_HOL_SOURCE=mini 時：不連外、不寫，只回分頁現況＋收到的版本（回應形狀同現行，多 hol_source／hol_pub／hol_missing）。 */
function payHolSyncMini_(years, body) {
  // 唯讀：節日分頁不存在＝沒有列，不經 payHolidayList → payRead → paySheet 建分頁（獨立審查第 1 輪擋項 1）
  const has = !!getSS().getSheetByName(PAY_SHEET_NAME.holiday);
  const list = has ? payHolidayList(payStore(body.store)) : [], info = payHolMiniInfo_(list, years);
  return { ok: true, changed: [], status: [], names: info.names, moved: info.moved,
           skipped_locked: [], message: info.hol_message, sync_from: PAY_HOL_SYNC_FROM, double_from: PAY_HOL_DOUBLE_FROM,
           holidays: list, hol_source: 'mini', hol_pub: info.hol_pub, hol_missing: info.hol_missing };
}

/** {action:'payroll_holiday_own_list', admin_key} → 現有的「本店專屬」紅字天數列（唯讀，給主管看；第 4 題：舊的不動、列出來）。
 *  回 {ok, count, rows:[{ym, store, red_days, dates, note, global_red_days, global_dates, same_as_global}]}，依月份、門市排序。 */
function handlePayrollHolidayOwnList(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const all = payReadNoCreate_('holiday'), glob = {};   // 唯讀：分頁不存在不建（獨立審查第 1 輪擋項 1）
  all.forEach(function (h) { const k = String(h.ym); if (String(h.store || '') === '' && !glob[k]) glob[k] = h; });
  const rows = all.filter(function (h) { return String(h.store || '') !== ''; }).map(function (h) {
    const k = String(h.ym), g = glob[k] || null;
    const ds = payHolidayDates(h).join(', '), gds = g ? payHolidayDates(g).join(', ') : '';
    return { ym: k, store: String(h.store), red_days: h.red_days, dates: ds, note: String(h.note || ''),
             global_red_days: g ? g.red_days : null, global_dates: g ? gds : null,
             same_as_global: !!g && String(payNum(g.red_days)) === String(payNum(h.red_days)) && gds === ds };
  }).sort(function (a, b) { return a.ym < b.ym ? -1 : a.ym > b.ym ? 1 : (a.store < b.store ? -1 : a.store > b.store ? 1 : 0); });
  return { ok: true, count: rows.length, rows: rows };
}

/* ═══ 計時國定假日照「門市另設表」給班表（2026-11-28 主管定案「吃門市另設表」；Codex 第 2 輪擋項 2）═══
 * 計時的節日當天與 N 照該單位的本店專屬列（沒有專屬列照集團），薪資（payPtHolDates_）跟班表要同一份。
 * 換算只在這裡做一次：本店專屬列存的是正職雙薪日（含補假日），計時清單照 payPtHolDates_ 換回節日當天
 *   （專屬列少了某個補假日＝它替的那個節日計時也不算；多放的日子不在對照表＝照原樣算計時國定假日）。
 * {action:'payroll_holiday_pt_own', svcKey, v:1}（營運系統每天讀；金鑰同節日表推送 PAY_HOL_SVC_KEY；唯讀，分頁不存在不建）
 *   → { ok, v:1, from, units:[{ unit, sched, prefix, pt:[{id, name}], months:{ 'YYYY-MM':[計時國定假日] } }] }
 *   只列「計時清單跟集團計時清單不同」的單位與月份（專屬列那個月與前後一個月：補假可能跨月）；只看 PAY_PT_HOL_MOVE_FROM 起的月份。
 *   sched＝班表發布代號（paySchedCode_）、prefix＝工號前綴、pt＝這個單位主檔的計時同仁（!payIsFt），營運系統照 payHolMovedCore_ 的找法對班表上的人。
 *   沒有任何專屬列＝units:[]，不多讀其他分頁。 */
function payPtOwnUnits_(all, master, stores) {
  const own = {};
  all.forEach(function (h) { const s = String(h.store || ''); if (s !== '') (own[s] = own[s] || {})[String(h.ym)] = true; });
  const shift = function (ym, n) { const y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n; return (y + Math.floor(m / 12)) + '-' + pad2(((m % 12) + 12) % 12 + 1); };
  const units = [];
  Object.keys(own).sort().forEach(function (st) {
    const cand = {};
    Object.keys(own[st]).forEach(function (ym) {
      if (!/^\d{4}-\d{2}$/.test(ym)) return;
      [-1, 0, 1].forEach(function (n) { const m = shift(ym, n); if (payPtHolOn_(m)) cand[m] = true; });
    });
    const months = {};
    Object.keys(cand).sort().forEach(function (ym) {
      const mine = payPtHolDates_(ym, st, payHolidayDates(payHolidayRow(ym, st))).map(function (d) { return String(d).trim(); }).sort();
      const glob = payPtHolDates_(ym, '', payHolidayDates(payHolidayRow(ym, ''))).map(function (d) { return String(d).trim(); }).sort();
      if (mine.join(',') !== glob.join(',')) months[ym] = mine;
    });
    if (!Object.keys(months).length) return;
    const yms = Object.keys(months);
    const pt = master.filter(function (m) { return payStore(m.store) === st && !payIsFt(m) && yms.some(function (ym) { return payInRosterYm_(m, ym); }); })
      .map(function (m) { return { id: String(m.emp_id).trim(), name: String(m.name || '').trim() }; })
      .sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    const srow = stores.filter(function (s) { return String(s.code) === payStore(st); })[0] || {};
    units.push({ unit: st, sched: paySchedCode_(st), prefix: String(srow.emp_prefix || '').trim(), pt: pt, months: months });
  });
  return units;
}
function handlePayrollHolidayPtOwn(body) {
  body = body || {};
  if (!payHolPubSvcOk_(body)) return { ok: false, error: 'unauthorized' };
  const all = payReadNoCreate_('holiday');
  const anyOwn = all.some(function (h) { return String(h.store || '') !== ''; });
  const units = anyOwn ? payPtOwnUnits_(all, payReadNoCreate_('master'), payReadNoCreate_('store')) : [];
  return { ok: true, v: 1, from: String(PAY_PT_HOL_MOVE_FROM == null ? '' : PAY_PT_HOL_MOVE_FROM).trim(), units: units };
}

/* ═════ 出勤資料存檔不凍結（2026-12-01，fix/att-save-no-freeze）═════
   問題：薪資頁「儲存工時」會把畫面上每個人整列存成手填（hours_manual='1'），之後讀取整列用存的值、不再看打卡，
         會計只是幫一個人填自訂加薪，全店時數就停在存檔那天。
   新格式「逐欄手填列」hours_manual='2'：下面 9 個「打卡算得出來」的欄位，格子空白＝沿用打卡歸集、有填＝手填（之後不跟打卡）；
         其他欄（額外加班、自訂加扣、時薪、宿舍費、全勤／餐費勾選、跨店支援）跟以前一樣照存。
   只有新版薪資頁送 att_fmt:2、且該人帶 _edit（手改過的欄位清單）才寫新格式；舊版頁面、舊格式列（'1'／空白）、「僅 support」列（'0'）行為一字不變。
   讀取端（payInputsBase、假別額度、特休已用）只對 '2' 列多看「格子是不是空白」，金額計算引擎不動。 */
var PAY_ATT_FW_FROM = '2026-11';   // 這個月份起才接受新格式（之前的月份照舊整列存）；填錯（不是 YYYY-MM）一律當 '2026-11'
var PAY_ATT_PUNCH_COLS = ['hours', 'personal_h', 'sick_h', 'menstrual_h', 'disaster_h', 'annual_h', 'deduct_days', 'work_days', 'holiday_h'];
function payAttFwOn_(ym) {
  const f = String(PAY_ATT_FW_FROM == null ? '' : PAY_ATT_FW_FROM).trim();
  return String(ym) >= (/^\d{4}-\d{2}$/.test(f) ? f : '2026-11');
}
/** 逐欄手填列（hours_manual='2'） */
function payInputFw_(r) { return !!r && String(r.hours_manual == null ? '' : r.hours_manual).trim() === '2'; }
/** 格子是空白（逐欄手填列裡＝沿用打卡） */
function payCellBlank_(v) { return v === '' || v == null; }
/** 逐欄手填列裡「有填」的打卡欄位 → {欄位:true} */
function payInputFwSet_(r) {
  const o = {};
  PAY_ATT_PUNCH_COLS.forEach(function (k) { if (!payCellBlank_(r[k])) o[k] = true; });
  return o;
}
/** 這家店這個月工時列的版本（新版薪資頁存檔時帶回來比，期間有人存過／清除過就不蓋掉）。整列逐格算，沒有列＝'0-811c9dc5'。 */
function payAttVer_(ym, st, carry) {   // carry（2026-12-28）：這個月沿用自上個月的值（payCarryMap_().map）也算進版本——開頁後上個月改過、或上線前就開著的分頁，存檔會請人重新整理；沒有沿用＝跟改版前同一個值
  const cols = PAY_SHEETS.input.filter(function (c) { return c !== 'custom_own'; });
  let h = 0x811c9dc5, n = 0;
  payRead('input').forEach(function (r) {
    if (String(r.ym) !== ym || payStore(r.store) !== st) return;
    n++;
    const s = cols.map(function (c) { const v = r[c]; return (v instanceof Date) ? v.toISOString() : String(v == null ? '' : v); }).join('\u0001')
      + (r.custom_own ? '\u0001' + r.custom_own : '') + '\u0002';
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  });
  const cs = Object.keys(carry || {}).sort().map(function (k) { return k + payCarryKey_(carry[k]); }).join('\u0002');
  for (let i = 0; i < cs.length; i++) { h ^= cs.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return (payCarryOn_(ym) ? 'c' : '') + n + '-' + (h >>> 0).toString(16);   // 'c'＝自訂加扣改走 body.custom 的月份：退回舊版程式後，開著的新頁面存檔會被舊程式的格式檢查擋下（不會把自訂項存成空白）；反過來也擋
}

/* ═══════════════════ 自訂加薪／扣款每月沿用（2026-12-28）BEGIN ═══════════════════
 * 主管 2026-12-28：新月份自動沿用上個月的自訂加薪（含多筆）與自訂扣款，全部都帶、直接算進薪資，2026-12 起（11 月帶進 12 月）。
 * 設計與過渡月口徑：docs/decisions/0007-自訂加扣每月沿用-20261228.md。
 * 白話規則（加薪、扣款各看各的；同店同工號）：
 *   ①當月那一邊有填、或有人清掉過（custom_own 有記）＝用當月的；清掉＝0，之後的月份也不再帶。
 *   ②當月那一邊沒填、也沒人清過＝沿用上個月的有效值；上個月也是沿用來的就再往前看（讀的時候才推算，不寫回試算表，沒人按儲存也接得下去）。
 *   ③往前看到「已鎖定」的月份就停：用那個月真正發出去的明細（payroll_item），不看之後改過的工時列。
 *   ④不帶：不在當月計薪名單、當月在職 0 天、中間有月份不在職、到職日晚於上個月底（同工號換人／重新到職；列在 skipped 讓畫面提醒）。
 *   ⑤上個月的自訂加薪格式壞掉＝不帶、記錯誤、鎖定前擋（不可以默默變 0，也不帶壞掉的值）。
 *   ⑥已鎖定的當月：照鎖定當時草稿記的沿用清單顯示（run.ot_info.carry），金額本來就讀快照。
 * 起算月份填錯（不是 YYYY-MM）＝整個不開（維持沒有沿用）；要停用＝改成很後面的月份（例 '9999-12'）。 */
var PAY_CARRY_FROM = '2026-12';
var PAY_CARRY_LABEL_ = { add: '自訂加薪', ded: '自訂扣款' };   // 名稱空白時的顯示字（同 payCalcOne 的明細）
var PAY_CARRY_G_ = ['add', 'ded'];
function payCarryOn_(ym) {
  const f = String(PAY_CARRY_FROM == null ? '' : PAY_CARRY_FROM).trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(f)) return false;
  ym = String(ym == null ? '' : ym);
  return /^\d{4}-\d{2}$/.test(ym) && ym >= f;
}
function payPrevYm_(ym) {
  const y = Number(String(ym).slice(0, 4)), m = Number(String(ym).slice(5, 7));
  return m <= 1 ? (y - 1) + '-12' : y + '-' + ('0' + (m - 1)).slice(-2);
}
/** 一邊的自訂項 → [[名稱, 金額], …]（有名稱或有金額的才算一筆；g＝'add'|'ded'）。o 可以是工時列，也可以是 paySavedInputs／前端送來的物件。 */
function payCarryList_(o, g) {
  const one = function (l, a) { return payCustomOne_(l, a, true, g); };   // 名稱、金額都照唯一那一條（壞值由呼叫端先用 payCarryErr_ 擋）
  let L = g === 'ded' ? [one(o.custom_ded_label, o.custom_ded_amt)] : [one(o.custom_add_label, o.custom_add_amt)];
  if (g === 'add') {
    let more = o.custom_add_more;
    if (typeof more === 'string') { try { more = JSON.parse(more || '[]'); } catch (e) { more = []; } }   // 壞掉的另外由 payCarryMoreErr_ 報
    if (Array.isArray(more)) L = L.concat(more.filter(Boolean).map(function (x) { return one(x.label, x.amt); }));
  }
  return L.filter(Boolean);
}
/** 沿用用的標準形：只留有金額的、名稱空白補預設字、金額四捨五入到元（＝那個月明細實際發的數字）。 */
function payCarryNorm_(list, g) {
  return list.map(function (x) { return [payCustomName_(x[0]) || PAY_CARRY_LABEL_[g], payR0(x[1])]; }).filter(function (x) { return x[1]; });
}
/* 自訂項的唯一一條檢查規則（外部審查 2026-12-28 第 2 輪；存檔與計算送入、試算表來源、已鎖定明細、影子匯出都用 payCustomOne_）：
 *   一筆＝名稱＋金額。名稱空白而且金額空白（或 0）＝空筆，忽略；其他情況金額必須是有限數字（字串要整串看得懂，千分位、全形可以）。
 *   只有空格、null、沒有金額、true、「900oops」、「1e3」、「0x10」一律是壞值，不可以當 0、也不可以取前面的數字。
 *   絕對值超過 PAY_CUSTOM_MAX_（9,999,999）也是壞值（2026-12-29 外部審查第 3 輪：輸入防呆，擋多打幾個 0 與溢位成 Infinity，不是薪資口徑）。
 *   名稱（2026-12-29）也只有一條規則 payCustomName_：去頭尾空白，全空白＝沒有名稱；有金額沒有名稱＝用預設名稱（自訂加薪／自訂扣款），格子、指紋、薪資單、鎖定都是這個字。
 *   畫面（payroll.html 的 customOne）是同一條規則的另一份，tests/custom-carry-r5.test.js 逐值比兩邊。
 *   回出去的金額一律是計薪端同一支 payR0 取整後的整數（2026-12-28：畫面、指紋、存檔寫入、薪資同一個數）；沒有名稱而取整後是 0 的也是空筆。 */
var PAY_CUSTOM_MAX_ = 9999999;
function payCustomAmt_(v) {
  const x = typeof v === 'number' ? v : typeof v === 'string' ? payNumStrict_(v) : null;
  return typeof x === 'number' && Math.abs(x) <= PAY_CUSTOM_MAX_ ? x : null;   // NaN、Infinity 比大小都不成立＝壞值
}
/** 壞金額的說明（固定文字，不帶原值） */
function payCustomWhy_(v) {
  if (v == null || (typeof v === 'string' && !v.trim())) return '沒有填金額';
  const x = typeof v === 'string' ? payNumStrict_(v) : v;
  return typeof x === 'number' && !isNaN(x) && payCustomAmt_(v) === null ? '金額太大（最多 9,999,999）' : '金額不是數字';
}
/** 自訂項名稱的唯一一條規則：照字串看、去頭尾空白；全空白＝''（沒有名稱）。 */
function payCustomName_(v) { return String(v == null ? '' : v).trim(); }
/** 回 [名稱, 金額]；空筆 → null；壞值 → false。cell＝值來自試算表的格子（沒有這一欄／空格＝空白；名稱可能被試算表轉成日期等，照字串看）。
 *  g＝'add'|'ded'：有金額沒有名稱時補預設名稱（沒給 g＝只檢查、不看名稱的呼叫端）。 */
function payCustomOne_(label, amt, cell, g) {
  if (!cell && label != null && typeof label !== 'string' && typeof label !== 'number') return false;
  const l = payCustomName_(label), named = !!l;
  if (amt === '' || (cell && amt == null)) return named ? false : null;
  const a = payCustomAmt_(amt);
  if (a === null) return false;
  const n = payR0(a);
  return !named && n === 0 ? null : [l || PAY_CARRY_LABEL_[g] || '', n];
}
/** 工時列的複本，自訂項裡看得懂的換成標準形：金額＝payR0 取整後的整數、名稱＝payCustomOne_ 的名稱（空白、讀不懂、本來就標準的原樣）；沒有要換的回原物件。2026-12 起的月份才用。 */
function payRoundCustom_(r) {
  const int = function (v) { const a = payCustomAmt_(v); return a === null || payR0(a) === a ? v : payR0(a); };
  let o = r, more = r.custom_add_more, hit = false;
  const set = function (k, v) { if (o === r) o = Object.assign({}, r); o[k] = v; };
  const name = function (l, a, g) { const z = payCustomOne_(l, a, true, g), t = z ? z[0] : z === null ? '' : l; return String(l == null ? '' : l) === String(t == null ? '' : t) ? l : t; };
  [['custom_add_label', 'custom_add_amt', 'add'], ['custom_ded_label', 'custom_ded_amt', 'ded']].forEach(function (k) {
    const v = int(r[k[1]]), t = name(r[k[0]], r[k[1]], k[2]);
    if (v !== r[k[1]]) set(k[1], v);
    if (t !== r[k[0]]) set(k[0], t);
  });
  if (typeof more === 'string') { try { more = JSON.parse(more || '[]'); } catch (e) { more = null; } }
  if (Array.isArray(more)) {
    const L = more.map(function (x) {
      if (!x) return x;
      const v = int(x.amt), t = name(x.label, x.amt, 'add');
      if (v === x.amt && t === x.label) return x;
      hit = true; return Object.assign({}, x, { label: t, amt: v });
    });
    if (hit) set('custom_add_more', typeof r.custom_add_more === 'string' ? JSON.stringify(L) : L);
  }
  return o;
}
/** 第二筆以後的自訂加薪（試算表那一格）讀不出來 → 說明字；正常或空白 → ''。
 *  說明字會進 ot_info、會被匯出：只能是固定文字加筆數，不可以帶原值。 */
function payCarryMoreErr_(v) {
  if (v === '' || v == null) return '';
  let L = v;
  if (!Array.isArray(L)) { try { L = JSON.parse(v); } catch (e) { return '無法解析'; } }
  if (!Array.isArray(L)) return '不是陣列格式';
  for (let i = 0; i < L.length; i++) {
    const x = L[i], at = '第 ' + (i + 2) + ' 筆';
    if (!x || typeof x !== 'object' || Array.isArray(x)) return at + '格式不對';
    if (payCustomOne_(x.label, x.amt) === false) return at + payCustomWhy_(x.amt);
  }
  return '';
}
/** 工時列的一邊（g＝'add'|'ded'）讀不出來 → 說明字；正常或空白 → ''。計薪、沿用、匯出共用這一支（2026-12 起的月份才看；更早的月份只在被沿用時看）。 */
function payCarryErr_(r, g) {
  if (!r) return '';
  if (g === 'ded') return payCustomOne_(r.custom_ded_label, r.custom_ded_amt, true) === false ? payCustomWhy_(r.custom_ded_amt) : '';
  return payCarryMoreErr_(r.custom_add_more) || (payCustomOne_(r.custom_add_label, r.custom_add_amt, true) === false ? '第 1 筆' + payCustomWhy_(r.custom_add_amt) : '');
}
/** 工時列的 custom_own（「這一邊由當月作主」的記號）：'月|工號|A'、'D' 或 'AD'。月與工號要跟這一列相同才認——
 *  萬一退回舊版程式存過檔（舊版不會搬這一欄，記號會留在別人的列上），對不上的記號就當沒有。 */
function payCarryMark_(r) {
  const p = String((r && r.custom_own) == null ? '' : r.custom_own).split('|');
  const ok = p.length === 3 && p[0] === String(r.ym) && p[1] === String(r.emp_id);
  return { add: ok && p[2].indexOf('A') >= 0, ded: ok && p[2].indexOf('D') >= 0 };
}
function payCarryMarkStr_(ym, emp, own) { return (own.add || own.ded) ? ym + '|' + emp + '|' + (own.add ? 'A' : '') + (own.ded ? 'D' : '') : ''; }
/** 這一列的這一邊是不是當月自己的：有記號、有填、或格式壞掉（壞掉＝當月有東西，不可以被上個月的值蓋過去） */
function payCarryOwn_(r, g) { return !!r && (payCarryMark_(r)[g] || payCarryList_(r, g).length > 0 || !!payCarryErr_(r, g)); }

/** 某店某月「有哪些沿用自上個月」→ { map:{工號:{from, add?, ded?, err?}}, skipped:[{emp_id,name,from,add?,ded?}] }。
 *  只列當月沒有自己值的那一邊。起算月之前、已鎖定的月份不要呼叫（呼叫端 payCarryNow_ 會分）。只讀，不寫任何分頁。
 *  rd＝讀表的方法（省略＝payRead）；薪資影子匯出 w6 給自己已經讀好的列，同一套判定、不另外寫一份。 */
function payCarryMap_(ym, st, rd) {
  rd = rd || payRead;
  const out = { map: {}, skipped: [] };
  if (!payCarryOn_(ym)) return out;
  st = payStore(st);
  const rows = {}, locked = {};
  rd('input').forEach(function (r) { if (payStore(r.store) === st) rows[String(r.ym) + '|' + String(r.emp_id)] = r; });
  const runs = rd('run');
  const isLocked = function (m) { if (!(m in locked)) locked[m] = payMonthLocked_(runs, m, st); return locked[m]; };
  let paid = null;   // 已鎖定月份真正發出去的自訂項（用到才讀 item）：'月|工號|add' → [[名稱,金額]]；有一筆金額不是數字＝null（報錯，不猜）
  const paidOf = function (m, emp, g) {
    if (!paid) {
      paid = {};
      rd('item').forEach(function (i) {
        const k = String(i.item_key);
        if ((k !== 'custom_add' && k !== 'custom_ded') || String(i.source) === 'manual' || payStore(i.store) !== st) return;
        const id = String(i.ym) + '|' + String(i.emp_id) + '|' + (k === 'custom_add' ? 'add' : 'ded');
        const x = payCustomOne_(i.item_label, i.amount, true, k === 'custom_add' ? 'add' : 'ded');
        if (x === false || paid[id] === null) { paid[id] = null; return; }
        if (x) (paid[id] = paid[id] || []).push(x);
      });
    }
    const L = paid[m + '|' + emp + '|' + g];
    return L === null ? null : payCarryNorm_(L || [], g);
  };
  const people = {};
  rd('master').forEach(function (m) {
    if (!payInRoster_(m, st, ym) || !(payRatio(m, ym) > 0)) return;
    const id = String(m.emp_id), old = people[id];
    if (!old || payDateStr(m.hire_date) > payDateStr(old.hire_date)) people[id] = m;   // 同工號兩列都在名單：看到職日較晚的那位（保守）
  });
  Object.keys(people).forEach(function (emp) {
    const e = people[emp], hs = payDateStr(e.hire_date), hire = /^\d{4}-\d{2}-\d{2}$/.test(hs) ? hs : '';
    const K = {}, S = {};
    PAY_CARRY_G_.forEach(function (g) {
      if (payCarryOwn_(rows[ym + '|' + emp], g)) return;
      let cur = ym, late = false;
      for (;;) {
        const pv = payPrevYm_(cur);
        if (hire && hire > pv + '-' + pad2(payDaysIn(pv))) late = true;       // 上個月還沒到職：那個月的值不是這個人的
        else if (!(payRatio(e, pv) > 0)) return;                              // 上個月不在職（資料異常也不猜）
        const r = rows[pv + '|' + emp], own = payCarryOwn_(r, g);
        let L = null;
        const fail = function (why) { if (!late) (K.err = K.err || {})[g] = pv + ' 的' + PAY_CARRY_LABEL_[g] + '在試算表裡格式壞了（' + why + '）'; };
        const why = own ? payCarryErr_(r, g) : '';
        if (why) { fail(why); return; }
        if (isLocked(pv)) { L = paidOf(pv, emp, g); if (L === null) { fail('已鎖定的明細金額讀不出來'); return; } }
        else if (own) L = payCarryNorm_(payCarryList_(r, g), g);
        else if (!payCarryOn_(pv)) return;                                    // 起算月的前一個月也沒有：到底了
        if (L) { if (L.length) (late ? S : K)[g] = L; return; }
        cur = pv;
      }
    });
    const from = payPrevYm_(ym);
    if (Object.keys(K).length) out.map[emp] = Object.assign({ from: from }, K);
    if (Object.keys(S).length) out.skipped.push(Object.assign({ emp_id: emp, name: String(e.name || ''), from: from, hire_date: hs }, S));
  });
  return out;
}
/** 比對用字串（同一份沿用＝同一串） */
function payCarryKey_(K) { return K ? JSON.stringify([K.from, K.add || 0, K.ded || 0, (K.err && K.err.add) || 0].concat(K.err && K.err.ded ? [K.err.ded] : [])) : ''; }
/* 存檔時名稱與金額分開放（外部審查 2026-12-28 第 5 條：整版退回後，舊版匯出會把 ot_info 原樣帶出去）：
 *   ot_info.carry 只留金額（名稱一律空白）；名稱另存 payroll_run 的 carry_names 欄＝'月|門市|工號|{"add":[…],"ded":[…]}'。
 *   讀回來由 payRunOtInfo_ 合併；記號對不上這一列（退回舊版期間重算過、欄位沒跟著動）＝當沒有名稱 → 草稿判過期、會自動重算；已鎖定的用「自訂加薪／自訂扣款」顯示。 */
function payCarryBare_(oi) {
  if (!oi || !oi.carry) return oi;
  const k = Object.assign({}, oi.carry);
  PAY_CARRY_G_.forEach(function (g) { if (Array.isArray(k[g])) k[g] = k[g].map(function (x) { return ['', payNum(x && x[1])]; }); });
  return Object.assign({}, oi, { carry: k });
}
function payCarryNamesStr_(ym, st, emp, K, used) {   // used＝payCustomNamesSig_（這份草稿的自訂項實際用的名稱指紋）
  const o = {};
  PAY_CARRY_G_.forEach(function (g) { if (Array.isArray(K[g])) o[g] = K[g].map(function (x) { return String(x[0]); }); });
  if (used) o.used = used;
  return ym + '|' + st + '|' + emp + '|' + JSON.stringify(o);
}
/** 自訂項名稱的指紋（add、ded＝名稱清單；空白名稱當預設字，同 payCarryNorm_）。兩邊都空＝''。
 *  用指紋、不拿明細分頁讀回的名稱比：名稱寫進試算表可能被轉型（日期、數字），那樣比會永遠判過期、鎖不了。 */
function payCustomNamesSig_(add, ded) {
  if (!add.length && !ded.length) return '';
  const f = function (L, g) { return L.map(function (n) { return payCustomName_(n) || PAY_CARRY_LABEL_[g]; }); };
  return payCustomHash_(JSON.stringify([f(add, 'add'), f(ded, 'ded')]));
}
/** 草稿彙總列記的名稱指紋；沒有（舊程式算的、影子沙盒沒有這一欄、列錯位）→ ''。 */
function payRunNamesUsed_(row) {
  const head = String(row.ym) + '|' + payStore(row.store) + '|' + String(row.emp_id) + '|', v = String(row.carry_names == null ? '' : row.carry_names);
  if (v.indexOf(head) !== 0) return '';
  try { return String((JSON.parse(v.slice(head.length)) || {}).used || ''); } catch (e) { return ''; }
}
/** 一列 payroll_run 的 ot_info（物件；沒有回 null），carry 裡的名稱從 carry_names 補回來。所有要看 ot_info.carry 的地方都走這支。 */
function payRunOtInfo_(row) {
  const oi = payParseOtInfo(row.ot_info);
  if (!oi || !oi.carry) return oi;
  const head = String(row.ym) + '|' + payStore(row.store) + '|' + String(row.emp_id) + '|', v = String(row.carry_names == null ? '' : row.carry_names);
  let nm = {};
  if (v.indexOf(head) === 0) { try { nm = JSON.parse(v.slice(head.length)) || {}; } catch (e) { nm = {}; } }
  const k = Object.assign({}, oi.carry);
  PAY_CARRY_G_.forEach(function (g) {
    if (!Array.isArray(k[g])) return;
    const N = Array.isArray(nm[g]) && nm[g].length === k[g].length ? nm[g] : [];
    k[g] = k[g].map(function (x, i) { return [String((x && x[0]) || (N[i] == null ? '' : N[i])), payNum(x && x[1])]; });
  });
  return Object.assign({}, oi, { carry: k });
}
/** 把一邊的清單放回 custom_* 欄位（第一筆＝label/amt，其後＝more，跟畫面與存檔同一個形狀） */
function payCarryPut_(o, g, L) {
  const a = (L && L[0]) || ['', 0];
  if (g === 'ded') { o.custom_ded_label = a[0]; o.custom_ded_amt = a[1]; return; }
  o.custom_add_label = a[0]; o.custom_add_amt = a[1];
  o.custom_add_more = ((L || []).slice(1)).map(function (x) { return { label: x[0], amt: x[1] }; });
}
/** 這家店這個月「現在生效」的沿用值（形狀同 payCarryMap_）：已鎖定＝照鎖定當時記下來的，不再往前推算；其他＝往前推算。rd 同 payCarryMap_。 */
function payCarryNow_(ym, st, rd) {
  const runs = (rd || payRead)('run');
  if (!payMonthLocked_(runs, ym, st)) return payCarryMap_(ym, st, rd);
  const map = {};
  runs.forEach(function (r) {
    if (String(r.ym) !== ym || payStore(r.store) !== st) return;
    const c = (payRunOtInfo_(r) || {}).carry;
    if (!c) return;
    const K = { from: c.from };
    PAY_CARRY_G_.forEach(function (g) { if (c[g] && (c.off || []).indexOf(g) < 0) K[g] = c[g].map(function (x) { return [x[0] || PAY_CARRY_LABEL_[g], x[1]]; }); });
    if (K.add || K.ded) map[String(r.emp_id)] = K;
  });
  return { map: map, skipped: [] };
}
/** 把沿用值合進 inputs（就地；payInputsBase 之後呼叫）：custom_* 換成上個月的值，並多帶 _carry＝{from, add?, ded?, err?}。
 *  回沿用說明（payCarryInfo_）；起算月之前回 null、inputs 一格不動。payroll_month／payroll_inputs／計算三處共用。 */
function payCarryApply_(ym, st, inputs) {
  if (!payCarryOn_(ym)) return null;
  st = payStore(st);
  const M = payCarryNow_(ym, st), map = M.map;
  Object.keys(map).forEach(function (emp) {
    const o = inputs[emp] = inputs[emp] || {}, K = map[emp];
    PAY_CARRY_G_.forEach(function (g) { if (K[g]) payCarryPut_(o, g, K[g]); });
    o._carry = K;
  });
  return { ym: ym, st: st, map: map, skipped: M.skipped };
}
/* ── 畫面與後端怎麼對（外部審查 2026-12-28 第 2 輪起，取代「前端說哪一邊改過」）──
 *  讀取（payroll_month／payroll_inputs）與每次存檔成功，後端都回 custom_base＝{ none, by:{工號:{add:{fp,k,v,from?,why?}, ded:{…}}} }：
 *    v＝這一邊現在生效的清單 [[名稱,金額],…]（讀不出來＝null）、fp＝這一邊現況的指紋、k＝own 當月自己的｜clear 當月清掉的｜carry 沿用｜err 上個月讀不出來｜bad 當月讀不出來｜none 都沒有。
 *    兩邊都 none 的人不列，指紋就是 none。
 *  存檔、計算、鎖定，畫面都送 body.custom＝{ by:{工號:{add:{fp,v}, ded:{fp,v}}} }：fp 原樣送回、v＝現在格子裡的值；不說「我改了沒有」。
 *  後端自己判（payCustomIn_）：fp 跟現在的不同 → 整包不寫、請人重新整理；fp 相同、v 相同 → 沒改；fp 相同、v 不同 → 改了（空的＝刻意清空）。
 *  inputs 裡不再帶 custom_*（帶了、或沒有 body.custom＝舊版頁面，不收）。 */
function payCustomSide_(r, K, g) {
  const why = r ? payCarryErr_(r, g) : '';
  if (why) return { k: 'bad', v: null, why: why };
  const L = r ? payCarryList_(r, g) : [];
  if (L.length) return { k: 'own', v: L };
  if (r && payCarryMark_(r)[g]) return { k: 'clear', v: [] };
  if (K && K.err && K.err[g]) return { k: 'err', v: null, from: K.from, why: K.err[g] };
  if (K && K[g]) return { k: 'carry', v: K[g], from: K.from };
  return { k: 'none', v: [] };
}
/** 字串指紋（兩個不同起點的 32 位元雜湊接起來；只用來比「是不是同一個狀態」，不是密碼） */
function payCustomHash_(s) {
  return [0x811c9dc5, 0x1000193b].map(function (h) {
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + (h >>> 0).toString(16)).slice(-8);
  }).join('');
}
/** 這家店這個月（主檔上的每個人、兩邊）自訂項的現況。map＝payCarryNow_().map。已鎖定的月份 v＝真正發出去的明細（畫面顯示＝鎖定的金額），指紋給一個不會相符的字。rd 同 payCarryMap_。 */
function payCustomBase_(ym, st, map, rd) {
  rd = rd || payRead; st = payStore(st);
  const rows = {}, out = { none: 'none|' + ym + '|' + st, by: {} }, ids = {}, fin = payMonthLocked_(rd('run'), ym, st);
  rd('input').forEach(function (r) { if (String(r.ym) === ym && payStore(r.store) === st) rows[String(r.emp_id)] = r; });
  rd('master').forEach(function (m) { if (payStore(m.store) === st) ids[String(m.emp_id)] = true; });
  const paid = fin ? payCustomPaid_(rd('item'), ym, st) : null;
  Object.keys(ids).forEach(function (emp) {
    const x = {}, r = rows[emp], K = (map || {})[emp];
    PAY_CARRY_G_.forEach(function (g) {
      let d;
      if (fin) { const L = (paid[emp] || {})[g] || []; d = { k: !L.length ? 'none' : K && K[g] ? 'carry' : 'own', v: L, fp: 'final' }; if (d.k === 'carry') d.from = K.from; }
      else {
        d = payCustomSide_(r, K, g);
        const raw = d.k !== 'bad' ? 0 : g === 'ded' ? [String(r.custom_ded_label), String(r.custom_ded_amt)] : [String(r.custom_add_label), String(r.custom_add_amt), String(r.custom_add_more)];
        d.fp = d.k === 'none' ? out.none : d.k + '|' + payCustomHash_(JSON.stringify([ym, st, emp, g, d.k, d.from || '', d.v, d.why || '', raw, r ? payCarryMark_(r)[g] : false]));
      }
      x[g] = d;
    });
    if (x.add.k !== 'none' || x.ded.k !== 'none') out.by[emp] = x;
  });
  return out;
}
/** 某店某月明細裡自動算進去的自訂項：{工號:{add:[[名稱,金額]], ded:[…]}}（不含手動明細、不含 0 元） */
function payCustomPaid_(items, ym, st) {
  const out = {};
  (items || []).forEach(function (i) {
    const k = String(i.item_key);
    if ((k !== 'custom_add' && k !== 'custom_ded') || String(i.ym) !== ym || payStore(i.store) !== st || String(i.source) === 'manual' || !payNum(i.amount)) return;
    const o = out[String(i.emp_id)] = out[String(i.emp_id)] || { add: [], ded: [] };
    o[k === 'custom_add' ? 'add' : 'ded'].push([String(i.item_label == null ? '' : i.item_label), payNum(i.amount)]);
  });
  return out;
}
var PAY_CUSTOM_OLD_ = { ok: false, error: 'page_old', message: '薪資頁已經更新，這次沒有儲存、沒有重新計算、也沒有鎖定。請先記下你剛改的數字，重新整理頁面後再改一次。' };
var PAY_CUSTOM_KEYS_ = ['custom_add_label', 'custom_add_amt', 'custom_add_more', 'custom_ded_label', 'custom_ded_amt'];
/** 畫面送來的自訂項（body.custom）跟現況（base＝payCustomBase_）比。回 { err:回應物件 }，或 { ed:{工號:{add?:[[名稱,金額]], ded?:[…]}} }（只列真的改了的那一邊；空陣列＝刻意清空）。
 *  fpOnly＝只比指紋、不看值（整月清除用）。 */
function payCustomIn_(body, base, conflictErr, fpOnly) {
  const by = body.custom && typeof body.custom === 'object' && !Array.isArray(body.custom) ? body.custom.by : null, inputs = body.inputs || {};
  if (!by || typeof by !== 'object' || Array.isArray(by)) return { err: PAY_CUSTOM_OLD_ };
  if (Object.keys(inputs).some(function (emp) { const a = inputs[emp]; return a && typeof a === 'object' && PAY_CUSTOM_KEYS_.some(function (k) { return a[k] !== undefined; }); })) return { err: PAY_CUSTOM_OLD_ };
  const nm = {}, ids = {}, conf = [], bad = [], ed = {}, st = base.none.split('|')[2];
  payRead('master').forEach(function (m) { if (payStore(m.store) === st) nm[String(m.emp_id)] = String(m.name || '') || String(m.emp_id); });
  const who = function (emp) { return nm[emp] ? nm[emp] + '（' + emp + '）' : emp; };
  Object.keys(by).concat(Object.keys(base.by)).forEach(function (k) { ids[k] = true; });
  let shape = false;
  Object.keys(ids).sort().forEach(function (emp) {
    const x = Object.prototype.hasOwnProperty.call(by, emp) ? by[emp] : null, b = base.by[emp];
    if (!x) { conf.push(who(emp)); return; }   // 現在有自訂項、畫面卻不知道這個人
    let clash = false;
    PAY_CARRY_G_.forEach(function (g) {
      const s = x[g], cur = b ? b[g] : { fp: base.none, k: 'none', v: [] };
      if (!s || typeof s !== 'object' || typeof s.fp !== 'string' || (!fpOnly && s.v === undefined)) { shape = true; return; }
      if (s.fp !== cur.fp) { clash = true; return; }
      if (fpOnly) return;
      const what = who(emp) + ' ' + PAY_CARRY_LABEL_[g];
      if (s.v === null) { if (cur.v !== null) bad.push(what); return; }   // null＝畫面上仍是「讀不出來」，沒有動
      if (!Array.isArray(s.v)) { bad.push(what); return; }
      const L = [];
      let ng = false;
      s.v.forEach(function (y, i) {
        const z = Array.isArray(y) && y.length === 2 ? payCustomOne_(y[0], y[1], false, g) : false;
        if (z === false) {
          const why = payCustomWhy_(Array.isArray(y) ? y[1] : null);
          ng = true; bad.push(what + '第 ' + (i + 1) + ' 筆' + (Array.isArray(y) && String(y[0] == null ? '' : y[0]).trim() ? '「' + String(y[0]).trim().slice(0, 20) + '」' : '') + why);
        }
        else if (z) L.push(z);
      });
      if (ng) return;
      if (g === 'ded' && L.length > 1) { bad.push(what + '（只能一筆）'); return; }
      if (cur.v !== null && JSON.stringify(L) === JSON.stringify(cur.v)) return;
      if (!nm[emp]) { clash = true; return; }   // 這家店的主檔已經沒有這個人
      if (cur.k === 'bad') { bad.push(what + '（試算表原本的資料壞了，請資訊部先修好那一格）'); return; }
      (ed[emp] = ed[emp] || {})[g] = L;
    });
    if (clash) conf.push(who(emp));
  });
  if (shape) return { err: PAY_CUSTOM_OLD_ };
  if (conf.length) return { err: { ok: false, error: conflictErr, message: (conflictErr === 'att_conflict' ? PAY_ATT_CONFLICT_MSG + '有差的同仁：' : PAY_CARRY_CONFLICT_MSG_) + conf.slice(0, 20).join('、') } };
  if (bad.length) return { err: { ok: false, error: 'custom_bad', message: '自訂加薪／扣款有填得不對的地方，這次沒有儲存、沒有重新計算、也沒有鎖定（要給 0 元請填 0；不要了就把名稱也清掉）。請改正：' + bad.join('、') } };
  return { ed: ed };
}
/** 鎖定前：畫面上的自訂項要跟現況一致，而且都存好了（只存在畫面上的金額不可以鎖進去：解鎖重算就不見）。沒問題回 null。
 *  沒帶 body.custom：這家店這個月兩邊都沒有任何自訂項、也沒送未存的出勤值，才放行。 */
function payCustomLockGate_(body, ym, st) {
  const base = payCustomBase_(ym, st, payCarryNow_(ym, st).map);
  if (body.custom === undefined && !Object.keys(body.inputs || {}).length && !Object.keys(base.by).length) return null;
  const c = payCustomIn_(body, base, 'carry_conflict');
  if (c.err) return c.err;
  return Object.keys(c.ed).length ? { ok: false, error: 'custom_unsaved', message: '自訂加薪／扣款改了還沒儲存，這次沒有鎖定。請先到「出勤資料」按「儲存工時」，看過新的金額後再鎖定。' } : null;
}
var PAY_CARRY_CONFLICT_MSG_ = '你打開這一頁之後，自訂加薪／扣款改過了（上個月的資料，或別人存過這個月的資料），這次沒有重新計算、也沒有鎖定。請先記下你剛改的數字，重新整理頁面後再改一次。有差的同仁：';
/** 存檔時把自訂項寫進工時列 r（就地改）：ed＝payCustomIn_ 判定這個人改了的；沒改的那一邊照試算表現況（old）原樣留、沿用的留空白不記號。
 *  回 true＝這一列有自訂項的內容（不只是記號）。 */
function payCustomSave_(r, old, ed) {
  const own = { add: false, ded: false };
  let has = false;
  payCarryPut_(r, 'add', []); payCarryPut_(r, 'ded', []); r.custom_add_more = '[]';
  PAY_CARRY_G_.forEach(function (g) {
    const L = ed && ed[g];
    if (L) {
      payCarryPut_(r, g, L); own[g] = true;
      if (g === 'add') r.custom_add_more = JSON.stringify(r.custom_add_more);
      if (L.length) has = true;
      return;
    }
    if (!old) return;
    const k = payCustomSide_(old, null, g).k;
    if (k === 'own' || k === 'bad') {
      const src = k === 'own' ? payRoundCustom_(old) : old;   // 自己的那一邊：寫回去的也是取整後的數；讀不出來的原樣不動
      (g === 'ded' ? ['custom_ded_label', 'custom_ded_amt'] : ['custom_add_label', 'custom_add_amt', 'custom_add_more']).forEach(function (c) { r[c] = src[c]; });
      has = true;
    }
    own[g] = payCarryMark_(old)[g];
  });
  r.custom_own = payCarryMarkStr_(r.ym, r.emp_id, own);
  return has;
}
/** 2026-12 起的工時列：自訂項讀不出來的那一邊整邊當空白（畫面那一邊顯示「讀取失敗」，所以金額也整邊不算，不留一半），錯誤另外由 payCarryErr_ 報、鎖定會擋。沒壞回原物件。 */
function paySaneCustom_(r) {
  const eA = r && payCarryErr_(r, 'add'), eD = r && payCarryErr_(r, 'ded');
  if (!eA && !eD) return r;
  const o = Object.assign({}, r);
  if (eA) { o.custom_add_label = ''; o.custom_add_amt = 0; o.custom_add_more = '[]'; }
  if (eD) { o.custom_ded_label = ''; o.custom_ded_amt = 0; }
  return o;
}
/** 出勤欄位沒有東西要存（inputs 沒送）、但自訂項有內容或有記號的人：各留一列。cur＝試算表現有的列、ed＝payCustomIn_ 的 ed。
 *  有內容＝逐欄手填列（'2'，打卡欄位留空白）；只有「當月作主」記號＝'0'。兩種本店時數都照打卡、不凍結。 */
function payCustomRest_(ym, st, sent, cur, ed, now) {
  const out = [], ids = {};
  Object.keys(cur).concat(Object.keys(ed)).forEach(function (k) { ids[k] = true; });
  Object.keys(ids).forEach(function (emp) {
    if (Object.prototype.hasOwnProperty.call(sent, emp)) return;
    const r = { ym: ym, emp_id: emp, store: st, support: '[]', updated_at: now, full_attend: 0, meal_on: 0, dorm_override: '', extra_ot: 0, wage_override: 0 };
    const has = payCustomSave_(r, cur[emp], ed[emp]);
    if (!has && !r.custom_own) return;
    r.hours_manual = has ? '2' : '0';
    PAY_ATT_PUNCH_COLS.forEach(function (k) { r[k] = has ? '' : 0; });
    out.push(r);
  });
  return out;
}
/** 本月沿用清單（畫面與鎖定前確認用）。per＝{工號: {from, add?, ded?, err?, off?}}；nameOf(工號)。
 *  回 { from, list:[{emp_id,name,add?,ded?}], errors:[{emp_id,name,message}], skipped, sig }；三者都空回 null（回應不多欄位）。
 *  sig＝這份清單的指紋（鎖定時帶回來，保證看過的清單＝這次要鎖的清單；不是密碼）。 */
function payCarryInfo_(ym, st, per, nameOf, skipped) {
  const list = [], errors = [];
  Object.keys(per).sort().forEach(function (emp) {
    const K = per[emp], x = { emp_id: emp, name: nameOf(emp) };
    PAY_CARRY_G_.forEach(function (g) { if (K[g] && (K.off || []).indexOf(g) < 0) x[g] = K[g]; });
    if (x.add || x.ded) list.push(x);
    if (K.err) errors.push({ emp_id: emp, name: nameOf(emp), message: PAY_CARRY_G_.map(function (g) { return K.err[g]; }).filter(Boolean).join('；') });
  });
  if (!list.length && !errors.length && !(skipped || []).length) return null;
  const res = { from: payPrevYm_(ym), list: list, errors: errors, sig: list.length ? payStore(st) + '|' + ym + '|' + JSON.stringify(list.map(function (x) { return [x.emp_id, x.add || 0, x.ded || 0]; })) : '' };
  if (skipped && skipped.length) res.skipped = skipped;
  return res;
}
/** 回應用：有草稿／鎖定列就照那份實際算進去的（results[].ot_info.carry），沒有才照工時資料。 */
function payCarryView_(C, results) {
  if (!C) return null;
  const nm = {}, per = {};
  payRead('master').forEach(function (m) { if (payStore(m.store) === C.st) nm[String(m.emp_id)] = String(m.name || ''); });
  if (results && results.length) results.forEach(function (r) { const c = r.ot_info && r.ot_info.carry; if (c) per[String(r.emp_id)] = c; if (r.name) nm[String(r.emp_id)] = String(r.name); });
  else Object.keys(C.map).forEach(function (k) { per[k] = C.map[k]; });
  return payCarryInfo_(C.ym, C.st, per, function (id) { return nm[id] || ''; }, C.skipped);
}
/** 草稿算的時候用的沿用值，跟現在推算出來的不一樣（上個月改過、剛上線、有人清掉）→ true＝草稿過期。 */
function payCarryStale_(C, results) {
  if (!C) return false;
  const had = {}, ids = {};
  (results || []).forEach(function (r) { had[String(r.emp_id)] = payCarryKey_(r.ot_info && r.ot_info.carry); ids[String(r.emp_id)] = true; });
  Object.keys(C.map).forEach(function (k) { ids[k] = true; });
  return Object.keys(ids).some(function (k) { return (had[k] || '') !== payCarryKey_(C.map[k]); });
}
/** 某店某月的草稿是不是用舊的沿用值算的（儀表板趨勢、集團總覽、跨店支援帳、payroll_status、鎖定寫鎖內共用；選舉假名單的 payRunElecStale_ 用在哪，這支就用在哪）。
 *  runRows＝payroll_run 的列（全部或只有該店該月都可以）。沒有草稿、已鎖定、起算月（2026-12）之前 → false，不多讀任何表。
 *  判斷跟開頁（handlePayrollMonth）同一套：payCarryNow_ 現在推算的 vs 草稿列記的 ot_info.carry。rd 同 payCarryMap_。 */
function payRunCarryStale_(runRows, ym, st, rd) {
  if (!payCarryOn_(ym)) return false;
  st = payStore(st); ym = String(ym);
  const mine = (runRows || []).filter(function (x) { return String(x.ym) === ym && payStore(x.store) === st; });
  if (!mine.length || String(mine[0].status) === 'final') return false;
  const map = payCarryNow_(ym, st, rd).map, had = mine.map(function (r) { return { emp_id: r.emp_id, ot_info: payRunOtInfo_(r) }; });
  if (payCarryStale_({ map: map }, had)) return true;
  if (had.some(function (r) { const c = r.ot_info && r.ot_info.carry; return !!(c && (c.off || []).length); })) return true;   // 這份草稿是拿「改了沒存」的畫面算的：照現在存著的資料重算
  return payCustomDraftDiff_(ym, st, mine, map, rd);
}
/** 草稿明細裡的自訂項金額與名稱，跟現在生效的（當月自己的＋沿用的）逐人逐筆比；有一筆不同 → true。
 *  抓「存了當月自己的、還沒重算」「拿沒存的畫面算過草稿」。金額比明細；名稱比彙總列記的指紋（payRunNamesUsed_，沒有指紋就只比金額）。 */
function payCustomDraftDiff_(ym, st, mine, map, rd) {
  const R = rd || payRead, base = payCustomBase_(ym, st, map, rd).by, paid = payCustomPaid_(R('item'), ym, st), ids = {}, in_ = {};
  const used = {};
  mine.forEach(function (r) { ids[String(r.emp_id)] = true; used[String(r.emp_id)] = payRunNamesUsed_(r); });
  R('master').forEach(function (m) { if (base[String(m.emp_id)] && payInRoster_(m, st, ym)) in_[String(m.emp_id)] = true; });
  const amt = function (L) { return JSON.stringify((L || []).map(function (x) { return x[1]; })); };
  return Object.keys(Object.assign({}, ids, in_)).some(function (emp) {
    const now = {};
    PAY_CARRY_G_.forEach(function (g) { now[g] = payCarryNorm_(((base[emp] || {})[g] || {}).v || [], g); });
    if (PAY_CARRY_G_.some(function (g) { return amt((paid[emp] || {})[g]) !== amt(now[g]); })) return true;
    const nm = function (L) { return L.map(function (x) { return x[0]; }); };
    return !!used[emp] && used[emp] !== payCustomNamesSig_(nm(now.add), nm(now.ded));
  });
}
/* ── 結果版本（外部審查 2026-12-29 第 3 輪第 1 項）：「畫面上這份薪資」是不是「試算表現在這份草稿」──
 *  payRunVer_＝這家店這個月 payroll_run＋payroll_item 內容的指紋：每人應發、應扣、實付、時數、提醒（ot_info）、沿用與自訂項名稱（carry_names），每一筆明細的項目、數量、費率、金額。
 *  payroll_month、payroll_calc、payroll_status 都回 run_ver（2026-12 起）；畫面跟著那份結果留著，鎖定時送回 body.run_ver 由後端比（鎖外一次、寫鎖內重讀再一次），
 *  匯出、列印前先問 payroll_status 最新的來比。不看是誰、哪個分頁、哪一次重算的：內容不同就擋，內容相同（例：每日重算算出一樣的）不擋。
 *  從內容算、不另外存：舊版程式重算過、有人手改試算表也比得出來。
 *  試算表會轉型的字（名稱像數字、日期）不能逐字比，否則剛算好的跟讀回來的會不同、永遠鎖不了：那種字當「?」；自訂項的名稱另有 carry_names 的指紋（一定是文字）。
 *  每個值都先換成「寫進試算表（payCellSafe_＋轉型）再讀回來會變成的樣子」再算（payVerStr_、payVerNum_、payVerName_），剛重算的跟讀回來的才是同一個版本。 */
function payRunVer_(ym, st, runRows, itemRows) {
  st = payStore(st); ym = String(ym);
  const mine = function (x) { return String(x.ym) === ym && payStore(x.store) === st; };
  const num = payVerNum_, str = payVerStr_;
  const text = payVerName_;
  const R = (runRows || []).filter(mine).map(function (r) {
    return JSON.stringify([str(r.emp_id), text(r.name), payBool(str(r.is_full_time)), ['ratio', 'total_hours', 'support_hours', 'base_hours', 'surplus_hours', 'ot_paid_hours', 'gross', 'deduction', 'net', 'support_auto_h'].map(function (k) { return num(r[k]); }),
      payDateStr(r.as_of), str(r.ot_info), str(r.carry_names)]);
  });
  if (!R.length) return '';
  const I = (itemRows || []).filter(mine).map(function (i) {
    return JSON.stringify([str(i.emp_id), str(i.item_type), str(i.item_key), text(i.item_label), num(i.qty), num(i.rate), num(i.amount), str(i.source)]);
  });
  return 'r1-' + R.length + '-' + I.length + '-' + payCustomHash_(R.sort().join('\n') + '\n\n' + I.sort().join('\n'));
}
/* 版本用的值正規化（2026-12-29）：同一格「記憶體裡剛算好的」跟「寫進試算表讀回來的」要得到同一個結果。 */
const PAY_VER_DATE_RE_ = /^(\d{1,4}[\/\-]\d{1,2}([\/\-]\d{1,4})?|(\d{2,4}年)?\d{1,2}月\d{1,2}日|\d{1,2}:\d{2}(:\d{2})?)(\s.*)?$/;
/** 數字欄：千分位、全形照 payNum；$、% 照試算表轉型後的值；日期樣式、日期格＝0。 */
function payVerNum_(v) {
  let x;
  if (typeof v === 'string') {
    const h = payNumNorm_(v).replace(/^[\s']+/, '').trim();
    x = PAY_VER_DATE_RE_.test(h) ? 0 : payNum(h.replace(/^([+-]?)\$/, '$1'));
    if (/%$/.test(h)) x /= 100;
  } else x = payNum(v);
  return Math.round(x * 10000) / 10000 || 0;
}
/** 文字欄（工號、項目代號、來源、提醒、名稱指紋）：公式開頭轉全形、像數字的當數字、像日期的當「?」、true／false 轉大寫、頭尾空白與開頭的 ' 去掉。 */
function payVerStr_(v) {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'object') return '?';   // 日期格
  const t = payCellSafe_(String(v).replace(/^[\s']+/, '').trim()), h = payNumNorm_(t).trim();
  if (/^(true|false)$/i.test(h)) return h.toUpperCase();
  if (PAY_VER_DATE_RE_.test(h)) return '?';
  return PAY_NUMERIC_TEXT_.test(h.replace(/^([+-]?)\$/, '$1')) ? String(payVerNum_(h)) : t;
}
/* 名稱欄（姓名、明細名稱）：用「寫進試算表後的字」（同一支 payCellSafe_）逐字比，全形 ＝＋－＠ 開頭的也逐字比。
 * 只有數字、日期樣式（試算表會自動轉型、讀回來不是原字）當「?」，理由見 docs/decisions/0007。 */
const PAY_VER_NAME_DATE_RE_ = /^((\d{1,4}[\/\-]\d{1,2}([\/\-]\d{1,4})?|(\d{2,4}年)?\d{1,2}月\d{1,2}日)(\s+\d{1,2}:\d{2}(:\d{2})?)?|\d{1,2}:\d{2}(:\d{2})?)(\s*[AP]M)?$/i;
function payVerName_(v) {
  if (typeof v !== 'string') return '?';
  const t = payCellSafe_(v.replace(/^[\s']+/, '').trim()), h = payNumNorm_(t).trim();
  if (!/[^\d\sA-Za-z年月日上下午時分秒:\/.\-+,%$＄元]/.test(t)) return '?';   // 原本就不比的數字、日期、英數樣式
  // 全形寫的數字、日期、true／false（試算表會不會照半形轉型未確認，兩種都要對得上），以及會計式負數 (100)
  const n = payNumNorm_(h.replace(/^\(\s*(.*?)\s*\)$/, '$1').replace(/^([+-]?)(NT)?\$/i, '$1'));
  return PAY_NUMERIC_TEXT_.test(n) || PAY_VER_NAME_DATE_RE_.test(h) || /^(true|false)$/i.test(h) ? '?' : t;
}
var PAY_RUN_VER_LAST_ = '';   // 這次執行裡最後一次重算寫進去的那份的版本（payroll_month 開頁自動重算後，畫面拿到的就是那份）
/** 鎖定用：畫面送來的 run_ver 跟現在的草稿比；一樣回 null。沒送 run_ver：連 custom 也沒送＝舊頁面、而且整家店沒有自訂項（payCustomLockGate_ 已擋其他的）才放行。 */
function payRunVerGate_(body, runRows, itemRows, ym, st) {
  if (body.run_ver === undefined) return body.custom === undefined ? null : PAY_CUSTOM_OLD_;
  return body.run_ver === payRunVer_(ym, st, runRows, itemRows) ? null : PAY_RESULT_OLD_;
}
var PAY_RESULT_OLD_ = { ok: false, error: 'result_old', message: '你看到的薪資不是系統現在這一份（別的分頁或每日排程重新計算過），這次沒有鎖定。請按「重新計算」或重新整理頁面，看過新的金額後再鎖定。' };
/** 重算寫回前（寫鎖內）：剛算好的這批列用的沿用值，跟現在推算的還一不一樣（只看沿用；當月未存的修改本來就會跟試算表不同） */
function payRunCarryMoved_(runRows, ym, st) {
  return payCarryStale_({ map: payCarryNow_(ym, st).map }, (runRows || []).map(function (r) { return { emp_id: r.emp_id, ot_info: payRunOtInfo_(r) }; }));
}
/** 鎖定前（草稿已跟最新資料比對過之後）：①自訂加薪資料壞掉的人＝擋；②有沿用項、還沒看過這份清單＝回清單請人確認。沒有就回 null。解鎖不看。 */
function payCarryLock_(ym, st, runs, confirmSig) {
  if (!payCarryOn_(ym)) return null;
  const per = {}, nm = {}, bad = [];
  runs.forEach(function (r) {
    if (String(r.ym) !== ym || payStore(r.store) !== st) return;
    const o = payRunOtInfo_(r) || {}, id = String(r.emp_id);
    nm[id] = String(r.name || '');
    if (o.carry) per[id] = o.carry;
    if (o.custom_err) bad.push({ emp_id: id, name: nm[id], message: ym + ' 的自訂加薪在試算表裡格式壞了（' + o.custom_err + '），請資訊部修好試算表那一格' });
    if (o.custom_ded_err) bad.push({ emp_id: id, name: nm[id], message: ym + ' 的自訂扣款在試算表裡格式壞了（' + o.custom_ded_err + '），請資訊部修好試算表那一格' });
  });
  const I = payCarryInfo_(ym, st, per, function (id) { return nm[id] || ''; }) || { list: [], errors: [], sig: '' };
  const errs = I.errors.concat(bad);
  if (errs.length) return { ok: false, error: 'custom_add_broken', list: errs,
    message: '下面這幾位的自訂加薪／扣款讀不出來，金額沒有算進去，不能鎖定。上個月壞掉的請在「出勤資料」直接填這個月的（沒有就按「本月不沿用」）。改好、儲存、重新計算後再鎖定：\n'
      + errs.map(function (x) { return x.name + '（' + x.emp_id + '）：' + x.message; }).join('\n') };
  if (I.list.length && String(confirmSig || '') !== I.sig) return { ok: false, error: 'carry_confirm', list: I.list, sig: I.sig, prev_ym: I.from, message: payCarryMsg_(ym, I) };
  return I.list.length ? { ok: true, note: '沿用上月自訂項已確認：' + I.list.length + ' 人' } : null;
}
function payCarryMsg_(ym, I) {
  const f = function (v) { return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  const part = function (L, sign) { return L.map(function (x) { return x[0] + ' ' + (x[1] < 0 ? '-' : '') + sign + f(Math.abs(x[1])); }).join('、'); };
  return ym + ' 有 ' + I.list.length + ' 位同仁的自訂加薪／扣款是沿用上個月（' + I.from + '）的，已經算進應發，請確認這個月還要不要：\n'
    + I.list.map(function (x) { return x.name + '（' + x.emp_id + '）：' + [x.add ? part(x.add, '+') : '', x.ded ? '扣 ' + part(x.ded, '') : ''].filter(Boolean).join('；'); }).join('\n');
}
/* ═══════════════════ 自訂加薪／扣款每月沿用 END ═══════════════════ */

/** 只歸集不計算——讓管理者先看工時對不對，再按計算 */
/** 讀 payroll_input 分頁的手動工時覆蓋（某月）→ {emp_id:{hours,extra_ot,...,support:[]}} */
function paySavedInputs(ym, store) {
  const st = payStore(store);
  const out = {}, strict = payCarryOn_(ym);   // strict（2026-12 起）：自訂加薪／扣款的金額一格一格嚴格認，壞掉的不算、報錯（payCarryErr_）；更早的月份照舊
  payRead('input').forEach(function (r) {
    if (String(r.ym) !== ym) return;
    if (payStore(r.store) !== st) return;
    const errA = strict ? payCarryErr_(r, 'add') : '', errD = strict ? payCarryErr_(r, 'ded') : '';
    if (errA || errD) r = paySaneCustom_(r);
    if (strict) r = payRoundCustom_(r);   // 有效值＝取整後的整數（讀取回傳、畫面、計薪同一個數）
    /* 跨店支援是 JSON 字串存在儲存格裡。原本寫 `catch(e){ sup=[] }` **靜默吞掉**——
       只要字串壞掉（手動編輯、貼上智慧引號、被 Sheets 自動判型、截斷），支援時數就無聲無息
       變成 0，薪水少算幾萬也沒有任何提示；更糟的是下一次「儲存工時」會把這個空值寫回去，
       原始資料永久消失。改為：記下原始值與錯誤，回傳 support_error 讓前端擋下並顯示。 */
    var sup = [], supErr = '';
    if (r.support !== '' && r.support != null) {
      try {
        sup = JSON.parse(r.support);
        if (!Array.isArray(sup)) { supErr = '不是陣列格式'; sup = []; }
      } catch (e) {
        supErr = '無法解析';
        sup = [];
        try {
          Logger.log('⚠ payroll_input 支援時數解析失敗 ym=' + r.ym + ' emp=' + r.emp_id
                     + ' store=' + r.store + ' 原值=' + String(r.support).slice(0, 200));
        } catch (e2) { /* Logger 在某些執行環境不存在，不能因此讓整支掛掉 */ }
      }
    }
    // 第二筆以後的自訂加薪（JSON），比照支援時數：解析失敗要回報、不可靜默歸零
    var addMore = [], addMoreErr = '';
    if (r.custom_add_more !== '' && r.custom_add_more != null) {
      try {
        addMore = JSON.parse(r.custom_add_more);
        if (!Array.isArray(addMore)) { addMoreErr = '不是陣列格式'; addMore = []; }
      } catch (e) {
        addMoreErr = '無法解析'; addMore = [];
        try { Logger.log('⚠ payroll_input 自訂加薪解析失敗 ym=' + r.ym + ' emp=' + r.emp_id + ' 原值=' + String(r.custom_add_more).slice(0, 200)); } catch (e2) {}
      }
    }
    // 名稱：2026-12 起照字串看（名稱打 0、false 被試算表轉型後，格子與薪資單要是同一個字）；更早的月份照舊
    const text = function (v) { return strict ? String(v == null ? '' : v) : String(v || ''); };
    if (strict) addMore = addMore.map(function (x) { return x && x.label != null && typeof x.label !== 'string' ? Object.assign({}, x, { label: String(x.label) }) : x; });
    out[String(r.emp_id)] = {
      hours: payNum(r.hours), extra_ot: payNum(r.extra_ot),
      personal_h: payNum(r.personal_h), sick_h: payNum(r.sick_h), menstrual_h: payNum(r.menstrual_h), disaster_h: payNum(r.disaster_h), annual_h: payNum(r.annual_h),
      deduct_days: payNum(r.deduct_days), support: sup, support_error: supErr, full_attend: payBool(r.full_attend),
      work_days: payNum(r.work_days), wage_override: payNum(r.wage_override), meal_on: payBool(r.meal_on),
      holiday_h: (r.holiday_h === '' || r.holiday_h == null) ? '' : payNum(r.holiday_h),
      custom_add_label: text(r.custom_add_label), custom_add_amt: payNum(r.custom_add_amt),
      custom_add_more: addMore, custom_add_more_error: errA || addMoreErr,
      custom_ded_label: text(r.custom_ded_label), custom_ded_amt: payNum(r.custom_ded_amt),
      dorm_override: (r.dorm_override === '' || r.dorm_override == null) ? '' : payNum(r.dorm_override),
    };
    if (errD) out[String(r.emp_id)].custom_ded_error = errD;
    // 「僅 support」列（hours_manual='0'，只有 payroll_support_decide 會建）：只帶支援欄，本店時數照打卡歸集。
    // 舊列 hours_manual 空白＝整筆手動，物件形狀與改版前完全相同（不多一個欄位）。
    if (String(r.hours_manual == null ? '' : r.hours_manual).trim() === '0') out[String(r.emp_id)]._support_only = true;
    // 逐欄手填列（'2'）：記下哪幾個打卡欄位有填；空白的由 payInputsBase 換成打卡歸集值。舊列不加這個欄位（物件形狀不變）。
    else if (payInputFw_(r)) out[String(r.emp_id)]._fw = payInputFwSet_(r);
  });
  return out;
}

/** 只能由打卡核定算出來的欄位：手動列（payroll_input）沒有這些欄，整筆取代時必須 fallback 回歸集值。
 *  ⚠ 新增這類欄位（來源是 payCollect、schema 沒有對應欄）時要一起加進來，否則會靜靜歸零。 */
const PAY_PUNCH_ONLY_NUM = ['late_min', 'early_min', 'forget_punch', 'forget_day'];

/** 工時基底＝打卡歸集(payCollect) 疊上手動覆蓋(payroll_input)；saved 有該員就整筆蓋掉歸集值，
 *  但 PAY_PUNCH_ONLY_NUM 與 attend_void 例外（見函式內註解）。
 *  供「工時分頁顯示」與「計算」共用，確保兩邊一致。
 *  cutoffDate（'YYYY-MM-DD'，選填，T15 估算端點用）：透傳給 payCollect，只影響「打卡歸集」
 *  那一半；payroll_input 手動覆蓋本來就沒有日期粒度（管理者存檔當下就是整月一筆），不受影響。
 *  既有唯一呼叫路徑 handlePayrollCalc 不傳第三參數，行為不變。 */
function payInputsBase(ym, store, cutoffDate, opt) {   // opt.punch（2026-12-01，只有新版薪資頁的讀取會帶）：舊格式手填列也附上打卡歸集值 _punch，給畫面比對；沒帶＝回應與改版前相同
  const st = payStore(store);
  const holRow = payHolidayRow(ym, st);
  const holDates = payHolidayDates(holRow);
  const cfgSt = payConfig(st);
  const base = payCollect(ym, payCfgPos_(cfgSt, 'meal_min_hours'), st, holDates, cutoffDate);
  /* 計時的國定假日時數改用節日當天（2026-11-28 主管定案第 5 條，PAY_PT_HOL_MOVE_FROM 起）：payCollect 用的是正職的雙薪日（逢週末＝補假日），
     計時那份這個月跟正職不同時（有週末節日要換回）才重算＝計時清單那幾天的本店核定時數（day_h，跟 payCollect 累加 holiday_h 同一份時數、同一個截止日）。
     出勤資料畫面、手填沒填時的沿用值、計算都吃這一份。兩份相同（例 2026-12、2027-01 沒有週末節日）＝這段什麼都不做、不多讀主檔。 */
  const ptHol = payPtHolDates_(ym, st, holDates);
  if (ptHol !== holDates) {
    const ftBy = {};
    payRead('master').forEach(function (m) { if (payStore(m.store) === st) ftBy[String(m.emp_id)] = payIsFt(m); });
    Object.keys(base).forEach(function (emp) {
      if (ftBy[emp] !== false || !base[emp].day_h) return;   // 正職、主檔找不到的人、沒有逐日資料：照舊
      base[emp].holiday_h = payR2(ptHol.reduce(function (t, d) { return t + payNum(base[emp].day_h[d]); }, 0));
    });
  }
  const saved = paySavedInputs(ym, st);
  /* 每日倒扣只算請假日的門市（央廚／總部，2026-10-10）：有打卡資料的人，缺勤天數一律取歸集值。
     手動列存的 deduct_days 是按「儲存工時」當下、用舊口徑（忘刷／遲到也算）算出的快照，
     沿用會讓忘刷那天照樣扣 100（陳建樺 2026-09 實例：手動列 1 天、新口徑 0 天）。
     沒有打卡資料的人（純手動月份）照舊用手填值。 */
  const leaveOnly = payPerfLeaveOnly_(st, ym, cfgSt);
  Object.keys(saved).forEach(function (emp) {
    const col = base[emp] || {}, sv = saved[emp];
    if (sv._support_only) {   // 僅 support 列：本店時數不凍結（spec §7-4），只換支援欄
      const keep = base[emp] || {};
      keep.support = sv.support; keep.support_error = sv.support_error;
      base[emp] = keep;
      return;
    }
    // 整筆手動列（2026-11 起）：標給前端看，存檔時不可以因為「數值全 0」就略過（GPT #2：人工填 0 的會被刪掉、改發打卡工時）
    if (payXsupOn_(ym)) sv._manual = true;
    /* 逐欄手填列（'2'，2026-12-01）：沒填的打卡欄位換成打卡歸集值（＝沒有這一列時會拿到的值）；有填的才用手填值。
       _punch＝這 9 欄的打卡歸集值（畫面寫「打卡 X」、算差多少用）；舊格式列只在 opt.punch 時才附（回應形狀不變）。 */
    const fwSet = sv._fw || null;
    delete sv._fw;
    if (fwSet || (opt && opt.punch)) {
      const pv = {};
      PAY_ATT_PUNCH_COLS.forEach(function (k) { pv[k] = payNum(col[k]); });
      if (fwSet) PAY_ATT_PUNCH_COLS.forEach(function (k) { if (!fwSet[k]) sv[k] = pv[k]; });
      sv._punch = pv;
    }
    // 國定假日時數：手動工時沒填就沿用打卡歸集出來的值
    //（這個欄位是後加的，先前存過的月份都是空白，不 fallback 會全部變 0）
    if (sv.holiday_h === '' || sv.holiday_h == null) sv.holiday_h = payNum(col.holiday_h);
    /* ⚠ 打卡才算得出來的四個欄位一律 fallback 回歸集值（2026-09-03 修）。
       payroll_input 的 schema 根本沒有這幾欄（paySavedInputs／handlePayrollInputSet 都沒寫），
       所以「整筆取代」會讓它們全部變 0/false —— 而 handlePayrollCalc 的 collected 就是本函式，
       結果是**只要那個月按過一次「儲存工時」，遲到不計薪與忘刷／遲到門檻歸零就全部失效**。
       實例：光復 2026-08 打卡有遲到（3／3／8 分）但薪資明細一筆 late_deduct 都沒有。
       這幾欄的正本永遠是打卡核定，手動列不可能有更好的值，所以無條件取歸集值，
       不像 hours／deduct_days 那樣「手動優先」。 */
    PAY_PUNCH_ONLY_NUM.forEach(function (k) { sv[k] = payNum(col[k]); });
    sv.attend_void = !!col.attend_void;
    // （2026-11-04 夜間 QA）leaves（家庭照顧／婚／喪／公傷…）與 other_h 同樣只有歸集值、payroll_input 沒這欄：
    //  整筆取代會讓它們消失（扣款與抵不足時數都算錯），所以一律取歸集值，重算結果與沒存檔前一致。
    sv.leaves = col.leaves || {};
    sv.other_h = payNum(col.other_h);
    // 2026-11-17：支援門市併績效要用的本店日期、出差沒申請單的日子，同樣只有歸集值
    if (payTripMealOn_(ym)) sv.trip_meal_days = payNum(col.trip_meal_days);   // ①出差餐費只看歸集值（2026-12-02 拿掉）
    if (col.abs_dates) sv.abs_dates = col.abs_dates;
    if (col.forget_dates) sv.forget_dates = col.forget_dates;
    if (col.trip_noform) sv.trip_noform = col.trip_noform;
    if (col.menstrual_times) sv.menstrual_times = col.menstrual_times;
    if (col.kz_void) sv.kz_void = true;       // 曠職（2026-11-26）：只有歸集值
    if (col.kz_days) sv.kz_days = col.kz_days;
    if (leaveOnly && base[emp]) sv.deduct_days = payNum(col.deduct_days);
    // 2026-11 起逐日加班：每天的核定／請假時數只有打卡算得出來（手動列沒有日期）；
    // 病假 30 天內不扣全勤也改了缺勤天數的算法，有打卡資料的人一律取歸集值
    if (payOtDailyOn(ym)) {
      sv.day_h = col.day_h || {}; sv.day_leave = col.day_leave || {};
      if (col.day_comp) sv.day_comp = col.day_comp;   // 逐日補休（同日補休＋加班用）
      if (base[emp]) sv.deduct_days = payNum(col.deduct_days);
    }
    if (fwSet) {   // 給畫面：_fmt＝2 是逐欄手填列；_hm＝實際採用手填值的欄位（缺勤天數被上面換回打卡值的就不算）
      sv._fmt = 2;
      sv._hm = PAY_ATT_PUNCH_COLS.filter(function (k) {
        return fwSet[k] && !(k === 'deduct_days' && base[emp] && (leaveOnly || payOtDailyOn(ym)));
      });
    }
    base[emp] = sv;
  });
  return base;
}

function handlePayrollInputs(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  const st = payStore(body.store);
  // 月中草稿（2026-11-17）：本月沒鎖定時只算到昨天，跟 payroll_month 同一個範圍
  const CUT = payAsOfCut_(ym, payRead('run').some(function (r) { return String(r.ym) === ym && payStore(r.store) === st && String(r.status) === 'final'; }) ? { status: 'final' } : null);
  const FW = body.att_fmt === 2;   // 新版薪資頁（2026-12-01）：附打卡歸集值與工時列版本；沒帶＝回應與改版前相同
  const inputs = FW ? payInputsBase(ym, st, CUT || undefined, { punch: true }) : (CUT ? payInputsBase(ym, st, CUT) : payInputsBase(ym, st));
  const CARRY = payCarryApply_(ym, st, inputs);   // 自訂加扣沿用上個月（2026-12 起；之前回 null、inputs 不動）
  const master = payMasterOut_(payRead('master').filter(function (m) { return payStore(m.store) === st; }));
  const res = { ok: true, ym: ym, store: st, inputs: inputs, master: master };
  if (CARRY) res.custom_base = payCustomBase_(ym, st, CARRY.map);   // 自訂項現在的值與指紋（2026-12 起才帶）
  { const cv = payCarryView_(CARRY, null); if (cv) res.custom_carry = cv; }
  if (FW && payAttFwOn_(ym) && payXsupOn_(ym)) { res.att_fmt = 2; res.att_ver = payAttVer_(ym, st, CARRY && CARRY.map); }   // 只有接受逐欄手填的月份才帶（前端看到才用新存法）
  if (CARRY) res.custom_ver = payAttVer_(ym, st, CARRY.map);   // 存檔版本（2026-12 起一律帶，不管新舊存法；畫面存檔都要送回，見 payAttVer_ 的 'c'）
  const sa = CUT ? payXsupApply_(ym, st, inputs, false, CUT) : payXsupApply_(ym, st, inputs, false);   // 不產逐日明細（spec §7-10）
  if (sa) res.support_auto = sa;
  return res;
}

/** 儲存/覆蓋某月手動工時；inputs 空＝清除該月手動覆蓋（還原成打卡歸集）。 */
function handlePayrollInputSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  const inputs = body.inputs || {};
  const now = nowTaipeiIso();
  // ⚠ 2026-08-24 修：本支原本**完全沒有門市概念**——寫入不帶 store、刪除只比 ym。
  //   後果：在 A 店按一次「儲存工時」，會把同月**所有門市**的手動工時整批刪掉，
  //   而寫進去的列 store 空白（＝payStore('') 回 SSLGF）又被當成光復的資料。
  //   實際事故：央廚存 2026-07 工時 → 光復 7 月的工時與跨店支援（72H／93H）被洗掉，
  //   央廚自己的 13 筆卻讀不回來（讀取端有 store 過濾）。
  //   十一支整批覆寫的 handler 裡，只有這支漏了門市過濾——與 master／config／run／item
  //   ／bonus／leave_* 的寫法對齊即可。
  const st = payStore(body.store);
  // 已鎖定的月份不能再存／清除工時（薪酬挑錯第 1 項）；拿到寫鎖後還會再查一次。
  payTmMark_('input.auth');   // 分段計時（PAY_TIMING；沒開＝什麼都不做）：守門＋驗金鑰
  if (payMonthLocked_(payRead('run'), ym, st)) return { ok: false, error: 'locked', message: payLockedMsg_(ym, '工時') };
  payTmMark_('input.lock_check');   // 讀 run 看有沒有鎖定
  const xsup = payXsupOn_(ym);
  /* 審查 #1（2026-11-05）：本店打卡歸集裡沒有這個人（只在別店有時數）時，畫面上的 hours:0＋auto 列
     不可以存成「整筆手動」——存了之後本店核定就流不進來。2026-11 起：
       ·其他欄全 0／未填、剔除 auto 後沒有支援 → 不寫列
       ·其他欄全 0／未填、只剩手填支援 → 寫「僅 support」列（hours_manual='0'）
     本店有歸集的人照舊整筆手動（行為不變）。歸集讀不到（例外）時也照舊。 */
  let colHome = null;
  if (xsup) {
    try { colHome = payCollect(ym, payCfgPos_(payConfig(st), 'meal_min_hours'), st, payHolidayDates(payHolidayRow(ym, st))); }
    catch (e) { colHome = null; }
  }
  payTmMark_('input.own_clock');   // 本店打卡歸集（判斷空白列用）
  /* 新版薪資頁（2026-12-01）：att_fmt:2＋該人帶 _edit（手改過的打卡欄位清單）→ 寫逐欄手填列（hours_manual='2'，沒改的打卡欄位留空白＝沿用打卡）。
     沒帶 _edit 的人（新版頁面原樣送回的舊格式列）、舊版頁面整包 → 跟以前一模一樣。att_ver：讀取時的工時列版本，存檔時對不上＝期間有人存過或清除過，不寫。 */
  const FW = body.att_fmt === 2 && xsup && payAttFwOn_(ym);
  /* 驗收 B／C（2026-12-01）：新版頁面（att_fmt:2）的存檔一律要帶合法的版本（payAttVer_ 的格式「列數-十六進位」），沒帶／格式不對 → 一格不寫
     （不然送 att_fmt:2 卻不帶版本就繞過同時存檔的檢查）；有帶 _edit 卻不是陣列 → 整包拒絕、一格不寫（不可以退回整列手填把那個人凍結）。
     沒有 att_fmt 的舊版頁面不受影響（照舊不比版本）。提示沿用版本不符那一句（請重新整理後再改），不另加畫面字句。 */
  const verIn = body.att_fmt === 2 ? body.att_ver : null;
  if (body.att_fmt === 2 && !(typeof verIn === 'string' && (payCarryOn_(ym) ? /^c\d+-[0-9a-f]{1,8}$/ : /^\d+-[0-9a-f]{1,8}$/).test(verIn))) return { ok: false, error: 'att_ver_bad', message: PAY_ATT_CONFLICT_MSG };
  if (body.att_fmt === 2 && Object.keys(inputs).some(function (emp) { const a = inputs[emp]; return a && a._edit !== undefined && !Array.isArray(a._edit); })) return { ok: false, error: 'bad_edit', message: PAY_ATT_CONFLICT_MSG };
  /* 時數只認整數或 .25、.5、.75（主管 2026-12-01，外部審查第一輪；前端 attQtrOk 同一條規則）；五點定案（主管 2026-12-01）：
     額外加班、手填支援時數也套用；全勤扣減天數不套用；負數不收；單格上限 744。
     驗「這次改的」：手填清單（_edit）裡的時數格、額外加班、手填支援列的時數，跟工時表現有那一格／那一人手填支援時數不同就要合規則；不符合 → 一格不寫。
     既有值、出勤天數、全勤扣減天數、打卡帶入的支援列、沒帶 _edit 的舊格式列的打卡欄位不驗。 */
  if (FW) {
    const cur = {};
    payRead('input').forEach(function (r) { if (String(r.ym) === ym && payStore(r.store) === st) cur[String(r.emp_id)] = r; });
    const qBad = [];
    Object.keys(inputs).forEach(function (emp) {
      const a = inputs[emp];
      if (!a) return;
      const row = cur[emp] || null;
      const cols = (Array.isArray(a._edit) ? a._edit.map(String) : []).filter(function (k) { return PAY_ATT_QTR_COLS[k] && k !== 'extra_ot'; }).concat(['extra_ot']);
      cols.forEach(function (k) {
        if (a[k] === undefined && k === 'extra_ot') return;
        const v = payNum(a[k]), old = row ? row[k] : '';
        if (!payCellBlank_(old) && payNum(old) === v) return;
        if (!payAttQtrOk_(v)) qBad.push(emp + ' ' + PAY_ATT_QTR_COLS[k] + ' ' + v);
      });
      let oldSup = [];
      if (row) { try { const o = (row.support === '' || row.support == null) ? [] : JSON.parse(row.support); if (Array.isArray(o)) oldSup = o; } catch (e) { oldSup = []; } }
      paySupQtrBad_(a.support, oldSup).forEach(function (v) { qBad.push(emp + ' 支援時數 ' + v); });
    });
    if (qBad.length) return { ok: false, error: 'att_qtr', message: '時數只能填整數或 .25、.5、.75，這次沒有儲存。不符合的格子：' + qBad.join('、') };
  }
  /* 自訂加扣（2026-12 起）：inputs 不帶自訂項，另走 body.custom（值＋開頁時的指紋），判定全在 payCustomIn_。沒帶＝舊版頁面，不收。
     整月清除（清除鈕：inputs 空、沒帶 att_save）＝當月自訂項與記號一起清，回到沿用上個月；一樣要比指紋。 */
  const CON = payCarryOn_(ym), CROW = {}, CLEAR = !Object.keys(inputs).length && body.att_save !== 1;
  if (!CON && body.custom !== undefined) return PAY_CUSTOM_OLD_;   // 開頁之後沿用功能被停用：這一包沒有 custom_*，照舊存會變空白
  let CIN = { ed: {} };
  if (CON) {
    CIN = payCustomIn_(body, payCustomBase_(ym, st, payCarryMap_(ym, st).map), 'att_conflict', CLEAR);
    if (CIN.err) return CIN.err;
    payRead('input').forEach(function (r) { if (String(r.ym) === ym && payStore(r.store) === st) CROW[String(r.emp_id)] = r; });
  }
  const fwEd = {};   // 逐欄手填列：工號 → 有幾個手填的打卡欄位
  const rows = Object.keys(inputs).map(function (emp) {
    const a = inputs[emp] || {};
    const r = {
      ym: ym, emp_id: emp, store: st,
      hours: payNum(a.hours), extra_ot: payNum(a.extra_ot),
      personal_h: payNum(a.personal_h), sick_h: payNum(a.sick_h), menstrual_h: payNum(a.menstrual_h), disaster_h: payNum(a.disaster_h), annual_h: payNum(a.annual_h),
      // 2026-11 起：打卡帶入的 auto 列不落地（永遠跟著打卡重算，spec §3.3）；手填列只留白名單欄位。生效月之前原樣照存。
      deduct_days: payNum(a.deduct_days), support: JSON.stringify(xsup ? paySupportStrip_(a.support) : (a.support || [])), updated_at: now,
      hours_manual: xsup ? '1' : '',   // 生效月之前不寫新語意（GPT #12；空白本來就＝整筆手動）
      full_attend: payBool(a.full_attend) ? 1 : 0,
      work_days: payNum(a.work_days), wage_override: payNum(a.wage_override), meal_on: payBool(a.meal_on) ? 1 : 0, holiday_h: payNum(a.holiday_h),
      custom_add_label: String(a.custom_add_label||''), custom_add_amt: payNum(a.custom_add_amt),
      custom_ded_label: String(a.custom_ded_label||''), custom_ded_amt: payNum(a.custom_ded_amt),
      dorm_override: (a.dorm_override === '' || a.dorm_override == null) ? '' : payNum(a.dorm_override),
      custom_add_more: JSON.stringify((a.custom_add_more || []).filter(function (x) {
        return x && (String(x.label || '').trim() || payNum(x.amt));
      }).map(function (x) { return { label: String(x.label || ''), amt: payNum(x.amt) }; })),
    };
    if (FW && Array.isArray(a._edit)) {
      const ed = {};
      a._edit.forEach(function (k) { ed[String(k)] = true; });
      PAY_ATT_PUNCH_COLS.forEach(function (k) { if (!ed[k]) r[k] = ''; });
      r.hours_manual = '2';
      fwEd[emp] = PAY_ATT_PUNCH_COLS.filter(function (k) { return ed[k]; }).length;
    }
    if (CON) payCustomSave_(r, CROW[emp], CIN.ed[emp]);
    return r;
  }).filter(function (r) {
    if (CON && (payCarryErr_(r, 'add') || payCarryErr_(r, 'ded'))) return true;   // 試算表原本就壞掉的自訂項：整列留著，不可以因為讀起來像空白就丟掉
    // 只剩「自訂加扣由當月作主」記號的人：留一列但本店時數照打卡（同「僅 support」列），不可以略過（略過＝記號不見、又沿用回來）
    if (r.custom_own && payInputRowBlank_(r) && r.support === '[]' && (fwEd[r.emp_id] === 0 || (colHome && !colHome[r.emp_id]) || (!FW && !(inputs[r.emp_id] || {})._manual))) { r.hours_manual = '0'; PAY_ATT_PUNCH_COLS.forEach(function (k) { r[k] = 0; }); return true; }
    // 逐欄手填列：打卡欄位都沒改、其他欄也都空白、沒有手填支援＝跟沒有這一列一樣，不寫（整個人照打卡）
    if (fwEd[r.emp_id] === 0 && payInputRowBlank_(r) && r.support === '[]') return false;
    if (!colHome || colHome[r.emp_id] || !payInputRowBlank_(r)) return true;
    if (r.support === '[]') return false;
    r.hours_manual = '0';
    return true;
  });
  let nSaved = rows.length;
  if (CON && !CLEAR) payCustomRest_(ym, st, inputs, CROW, CIN.ed, now).forEach(function (r) { rows.push(r); if (r.hours_manual === '2') nSaved++; });
  payTmMark_('input.build');   // 組工時列
  payTmCnt_('input.rows', rows.length);
  // 只換「本月＋本店」，其他月份與其他門市原封不動
  let lockedNow = false, verConflict = false, verOut = '', cErr = null, carryNow = null;
  const verNow = function () { carryNow = CON ? payCarryMap_(ym, st).map : null; return payAttVer_(ym, st, carryNow); };
  try { if (!payWriteLocked_(['input', 'run'], function () {
    if (payMonthLocked_(payRead('run'), ym, st)) { lockedNow = true; return; }   // 鎖外查完到拿到寫鎖之間被鎖定
    if (verIn !== null && verNow() !== verIn) { verConflict = true; return; }   // 開頁之後有人存過／清除過（新版頁面才比）
    if (CON) {   // 等寫鎖的時候自訂項的來源被改了（上個月、本月、上個月剛鎖定、到離職日）→ 一格不寫
      ['item', 'master'].forEach(payInvalidate);
      const again = payCustomIn_(body, payCustomBase_(ym, st, payCarryMap_(ym, st).map), 'att_conflict', CLEAR);
      if (again.err) { cErr = again.err; return; }
    }
    payReplaceAll('input', payRead('input').filter(function (r) {
      return String(r.ym) !== ym || payStore(r.store) !== st;
    }).concat(rows));
    if (FW) verOut = verNow();   // 寫完重讀（payReplaceAll 已清快取），回給畫面當下一次存檔的版本
    else if (CON) verOut = verNow();      // 舊存法（PAY_ATT_FW_FROM 還沒到的月份）也要回存完的現況
  })) return PAY_BUSY_; }
  catch (err) { if (err && err.pay_code) return { ok: false, error: err.pay_code, message: String(err.message || err) }; throw err; }   // custom_own 欄位對不上：一格都沒寫
  payTmMark_('input.write');   // 寫回 input（含等寫鎖；整張重寫；忙碌時這段記在 rest）
  if (cErr) return cErr;
  if (verConflict) return { ok: false, error: 'att_conflict', message: PAY_ATT_CONFLICT_MSG };
  if (lockedNow) return { ok: false, error: 'locked', message: payLockedMsg_(ym, '工時') };
  if (FW) {
    const fres = { ok: true, ym: ym, store: st, count: nSaved, att_ver: verOut };
    if (CON) fres.custom_base = payCustomBase_(ym, st, carryNow);   // 存完之後從試算表重讀的現況：畫面一律照這份重畫
    if (CON) fres.custom_ver = verOut;
    return fres;
  }
  const ores = { ok: true, ym: ym, store: st, count: nSaved };
  if (CON) ores.custom_base = payCustomBase_(ym, st, carryNow);
  if (CON) ores.custom_ver = verOut;
  return ores;
}
var PAY_ATT_QTR_COLS = { hours: '本店核定時數', personal_h: '事假 H', sick_h: '病假 H', menstrual_h: '生理假 H', disaster_h: '天災假 H', annual_h: '特休 H', holiday_h: '國定假日時數', extra_ot: '額外加班 H' };
var PAY_ATT_QTR_MAX = 744;   // 單格上限（主管 2026-12-01）
/** 時數合規則：0.25 的倍數（整數或 .25、.5、.75；0.25 的倍數在浮點數裡是精確值）、不是負數、不超過 744 */
function payAttQtrOk_(v) { const x = payNum(v); return Number.isInteger(x * 4) && x >= 0 && x <= PAY_ATT_QTR_MAX; }
/** 手填支援列的「格」＝同一家支援店。外部審查第二輪擋項 1：既有值例外只認同一家店原有的時數，不可拿別家店的舊值放行（例：A 店 3.3、B 店 4 對調）。
 *  同一家店多列：照值一對一配（列順序、刪一列再加回同值都算原值）。打卡帶入的列不算。
 *  第三輪擋項：店名與代碼先照計薪同一套（paySupportCode_：代碼在門市表→代碼；否則店名去空白→別名表→當代碼→門市表名稱）解析成同一家店，
 *  舊列只有店名「測試二店」、重選成有代碼的同一家店時仍是同一格。保守：店名對到兩家以上門市（同名）就不合併，維持原樣（店名或原代碼當鍵）；
 *  解析不到的舊列也維持原樣。storeBy＝payXsupStoreBy_(門市表)。前端 attSupKey 同一套（別名表抄一份，tests/att-save-no-freeze.test.js 比兩邊一致）。 */
function paySupQtrKey_(x, storeBy) {
  const c = payXsupCode_(x.code), B = storeBy || {};
  if (c && B[c]) return 'C:' + c;
  const raw = String(x.store == null ? '' : x.store).replace(/\s+/g, '');
  if (raw) {
    if (PAY_SUPPORT_NAME_ALIAS[raw]) return 'C:' + PAY_SUPPORT_NAME_ALIAS[raw];
    if (B[raw.toUpperCase()]) return 'C:' + raw.toUpperCase();
    const hit = Object.keys(B).filter(function (k) { return String(B[k].name || '').replace(/\s+/g, '') === raw; });
    if (hit.length === 1) return 'C:' + hit[0];
  }
  return c ? 'C:' + c : 'S:' + raw;
}
/** newList 裡這次多出來（同一家店原本沒有這個值）又不合規則的支援時數 */
function paySupQtrBad_(newList, oldList) {
  const left = {}, out = [];
  let B = null;
  const key = function (x) { if (B === null) { try { B = payXsupStoreBy_(payRead('store')); } catch (e) { B = {}; } } return paySupQtrKey_(x, B); };
  (Array.isArray(oldList) ? oldList : []).forEach(function (x) { if (x && typeof x === 'object' && !payXsupIsAuto_(x)) (left[key(x)] = left[key(x)] || []).push(payNum(x.hours)); });
  (Array.isArray(newList) ? newList : []).forEach(function (x) {
    if (!x || typeof x !== 'object' || payXsupIsAuto_(x)) return;
    const v = payNum(x.hours), l = left[key(x)] || [], i = l.indexOf(v);
    if (i >= 0) { l.splice(i, 1); return; }
    if (!payAttQtrOk_(v)) out.push(v);
  });
  return out;
}
/** 重算／鎖定前重算（外部審查第二輪擋項 2）：新版薪資頁（att_fmt 2）送來畫面未存的出勤值時，跟這次算的底（打卡歸集＋已存工時）不同的時數套同一條規則。
 *  一般時數格只看前端標的「改過的格」（att_edit：{工號:[欄位]}，同存檔的 _edit；沒動、只是開頁後打卡又變的格子不驗）；額外加班、手填支援每人都比底。
 *  回不合規則清單（空＝放行）。沒帶 att_fmt 2 的舊版頁面不經這裡（行為同改版前）。 */
function payAttQtrCalcBad_(override, collected, edit) {
  const qBad = [], E = (edit && typeof edit === 'object' && !Array.isArray(edit)) ? edit : {};
  Object.keys(override || {}).forEach(function (emp) {
    const o = override[emp];
    if (!o || typeof o !== 'object') return;
    const c = (collected || {})[emp] || {};
    const cols = (Array.isArray(E[emp]) ? E[emp].map(String) : []).filter(function (k) { return PAY_ATT_QTR_COLS[k] && k !== 'extra_ot'; }).concat(['extra_ot']);
    cols.forEach(function (k) {
      if (o[k] === undefined) return;
      const v = payNum(o[k]);
      if (v === payNum(c[k])) return;
      if (!payAttQtrOk_(v)) qBad.push(emp + ' ' + PAY_ATT_QTR_COLS[k] + ' ' + v);
    });
    if (o.support !== undefined) paySupQtrBad_(o.support, c.support).forEach(function (v) { qBad.push(emp + ' 支援時數 ' + v); });
  });
  return qBad;
}
var PAY_ATT_CONFLICT_MSG = '你打開這一頁之後，有人改過這個月的出勤資料（或按了清除），為了不蓋掉別人的修改，這次沒有儲存。請先記下你剛改的數字，重新整理頁面後再改一次。';

/* ═══════════════════ 加班費新算法：班表與逐日資料（2026-11 起）═══════════════════
 * 班表正本＝排班管理（營運系統）發布到光復打卡試算表 sched_pub 的資料（SchedPub.gs schedPubLoad_）。
 * 店別：打卡店代碼（光復＝空字串、其他＝小寫，例 mztjs／cf／hq）；同仁＝打卡名冊工號。
 * 薪資主檔工號＝門市 emp_prefix＋打卡工號（多數店 prefix 空白）；在別家打卡、班表由總部填的人
 * （例：總部薪資、央廚打卡）由打卡那家店發布 → 本店找不到時，到別家找「工號＋姓名都對得上」的那一列。 */
function paySchedCode_(st) { st = payStore(st); return st === PAY_DEFAULT_STORE ? '' : String(st).toLowerCase(); }
function payMonthDates_(ym) {
  const out = [], D = payDaysIn(ym);
  for (let i = 1; i <= D; i++) out.push(ym + '-' + pad2(i));
  return out;
}
/** 這個人本月在職的日子（到職日～離職日） */
function payEmpDates_(e, ym) {
  const hs = payDateStr(e.hire_date), ls = payDateStr(e.leave_date);
  return payMonthDates_(ym).filter(function (d) {
    return !(/^\d{4}-\d{2}-\d{2}$/.test(hs) && d < hs) && !(/^\d{4}-\d{2}-\d{2}$/.test(ls) && d > ls);
  });
}
/** 已發布班表整理成 { 'code|period': { byId: {工號: row}, start } }；讀不到回 {}（呼叫端會把每天都當「查不到」） */
function paySchedIndex_() {
  let pub = {};
  const tmP = payTmT0_();   // 計時（PAY_TIMING）
  try { pub = (typeof schedPubLoad_ === 'function') ? (schedPubLoad_() || {}) : {}; } catch (e) { pub = {}; }
  payTmIo_('sched.load', tmP, 0);
  const idx = {};
  Object.keys(pub).forEach(function (k) {
    const data = pub[k] || {}, byId = {};
    (data.rows || []).forEach(function (r) { byId[String(r.emp_id).trim()] = r; });
    idx[k] = { byId: byId };
  });
  return idx;
}
/** 某店某月每位同仁的班表格子：{ emp_id: { date: {t, s?, l?} } }（查不到的日子不列） */
function paySchedMonth_(ym, st, master, idx) {
  idx = idx || paySchedIndex_();
  if (typeof schedPubPeriodOf_ !== 'function') {   // 沒有班表模組（SchedPub.gs 只部署在光復這套）：每天都當查不到
    const none = {}; master.forEach(function (m) { none[String(m.emp_id)] = {}; }); return none;
  }
  const code = paySchedCode_(st);
  const prefix = String((payStoreRow(payStore(st)) || {}).emp_prefix || '').trim();
  const keys = Object.keys(idx);
  const out = {};
  master.forEach(function (m) {
    const id = String(m.emp_id).trim(), name = String(m.name || '').trim();
    const ids = [id];
    if (prefix && id.indexOf(prefix) === 0 && id.length > prefix.length) ids.push(id.slice(prefix.length));
    const days = {};
    payMonthDates_(ym).forEach(function (d) {
      const p = schedPubPeriodOf_(d);
      if (!p) return;
      const i = schedPubIndex_(d);
      let row = null;
      const own = idx[code + '|' + p];
      if (own) for (let j = 0; j < ids.length && !row; j++) row = own.byId[ids[j]] || null;
      if (!row) {   // 在別家打卡、由那家發布（工號與姓名都要對得上，避免撞號）
        for (let k = 0; k < keys.length && !row; k++) {
          if (keys[k].split('|')[1] !== p || keys[k] === code + '|' + p) continue;
          for (let j = 0; j < ids.length && !row; j++) {
            const r = idx[keys[k]].byId[ids[j]];
            if (r && String(r.name || '').trim() === name) row = r;
          }
        }
      }
      const cell = row ? (row.cells || [])[i] : null;
      if (cell && String(cell.t || '')) days[d] = cell;
    });
    out[String(m.emp_id)] = days;
  });
  return out;
}
/* ═══ 計時同仁的國定假日（2026-11-28 主管定案；班表端同時在 mala-store-ops 開放計時排「國定假日假」）═══
 * ①計時在同一個 28 天週期有排 L國，原國定假日當天上班當一般上班日、不給「國定假日加倍」——照正職 payHolMoved_ 的抵法（payHolMovedPt_）。
 * ②計時排 L國 那天維持 0 元，不新增任何給薪項目（程式本來就沒有，只有上班時數才有錢）。
 * ⑤計時的國定假日一律認「節日當天」：逢週末時計時要節日當天上班才加倍，補假那天上班是一般日（payPtHolDates_）。正職完全不變（照 payroll_holiday 的雙薪日＝補假日）。
 * ⑥開關 PAY_PT_HOL_MOVE_FROM：ym ≥ 這個月份才套；之前的月份與改版前逐位元組相同。
 *   這是放寬性規則：填錯值（不是 YYYY-MM）＝整個不開、維持現行。要停用＝改成很後面的月份（例 '9999-12'）重新上線。
 * 手填國定假日時數：同期有抵掉的日子時，那幾天本店核定時數從國定假日時數扣掉（最少 0），跟自動算的一致（payPtHolMovedOwnH_）。 */
var PAY_PT_HOL_MOVE_FROM = '2026-12';
function payPtHolOn_(ym) {
  const f = String(PAY_PT_HOL_MOVE_FROM == null ? '' : PAY_PT_HOL_MOVE_FROM).trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(f)) return false;   // 填錯＝不開（維持現行）
  ym = String(ym == null ? '' : ym);
  return /^\d{4}-\d{2}$/.test(ym) && ym >= f;
}
/* 逢週末的國定假日 → 正職雙薪改到的補假日（{節日:補假日}）。照人事行政總處 115、116 年辦公日曆表（tests/fixtures/holidays 原檔）用 payHolidayDoublePlan 算出，
 * tests/pt-hol-move.test.js 會拿原檔重算逐筆比對（與營運系統節日正本推送的 moved 也相同）。
 * 最後一筆：116 年檔 2027-12-31 是補假（替 2028 元旦週六；116 年單獨算配不到，所以正職 2027-12 照算 12/31），計時改算 2028-01-01。
 * ⚠ 薪資分頁只存正職的雙薪日、沒有存「哪天是替哪個節日補的」，所以計時要靠這張表換回節日當天。
 *   每年人事行政總處公布新年度辦公日曆表後要補上那一年（tests/pt-hol-move.test.js 每年 10 月起會提醒明年還沒補）；沒補的年份計時照正職的雙薪日算（現行）。 */
var PAY_PT_HOL_ACTUAL_ = {
  '2026-02-15': '2026-02-20', '2026-02-28': '2026-02-27', '2026-04-04': '2026-04-03', '2026-04-05': '2026-04-06',
  '2026-10-10': '2026-10-09', '2026-10-25': '2026-10-26',
  '2027-02-06': '2027-02-09', '2027-02-07': '2027-02-10', '2027-02-28': '2027-03-01', '2027-04-04': '2027-04-06',
  '2027-05-01': '2027-04-30', '2027-10-10': '2027-10-11', '2027-12-25': '2027-12-24',
  '2028-01-01': '2027-12-31',
};
var PAY_PT_HOL_ACTUAL_YEARS_ = [2026, 2027];   // 已經照辦公日曆表補齊的年份（提醒用）
/** 計時這個月的國定假日清單（節日當天）。ftDates＝該店該月 payroll_holiday 那列的雙薪日（payHolidayDates，正職用）。
 *  補假日換回它替的節日：補假日在本月而且在正職清單 → 拿掉；節日在本月、它的補假日在那個月的正職清單 → 加上（補假可能在別的月）。
 *  一組對照只在兩邊月份都套用新規則時才換（跨開關月份不重複給、也不兩邊都沒給）。開關沒開或這個月沒有要換的 → 原樣回 ftDates（同一個陣列）。 */
function payPtHolDates_(ym, st, ftDates) {
  ym = String(ym);
  if (!payPtHolOn_(ym)) return ftDates;
  const ft = (ftDates || []).map(function (d) { return String(d).trim(); });
  const rm = {}, add = [];
  let other = null;
  Object.keys(PAY_PT_HOL_ACTUAL_).forEach(function (h) {
    const b = PAY_PT_HOL_ACTUAL_[h];
    if (h.slice(0, 7) !== ym && b.slice(0, 7) !== ym) return;
    if (!payPtHolOn_(h.slice(0, 7)) || !payPtHolOn_(b.slice(0, 7))) return;
    if (b.slice(0, 7) === ym) { if (ft.indexOf(b) >= 0) { rm[b] = true; if (h.slice(0, 7) === ym) add.push(h); } return; }
    // 節日在本月、補假在別的月：看那個月的正職清單有沒有那天（本店專屬列優先，同 payHolidayRow）
    other = other || {};
    const mo = b.slice(0, 7);
    if (!(mo in other)) other[mo] = payHolidayDates(payHolidayRow(mo, st)).map(function (d) { return String(d).trim(); });
    if (other[mo].indexOf(b) >= 0) add.push(h);
  });
  if (!Object.keys(rm).length && !add.length) return ftDates;
  return ft.filter(function (d) { return !rm[d]; }).concat(add)
    .filter(function (d, i, a) { return a.indexOf(d) === i; }).sort();
}
/** 計時同期排 L國 抵掉的國定假日，本店那幾天的核定時數合計（從國定假日時數扣掉用）。moved＝payHolMovedPt_ 的一人份；col＝打卡歸集（day_h）。 */
function payPtHolMovedOwnH_(col, moved, ym) {
  if (!moved) return 0;
  return payR2(Object.keys(moved).reduce(function (t, d) {
    return String(d).slice(0, 7) === String(ym) ? t + payNum(((col && col.day_h) || {})[d]) : t;
  }, 0));
}
/** 國定假日調移（2026-11-10 Eason）：正職在同一個 28 天週期有排「國定假日假」（班表 L＋國），原本的國定假日當天上班就當一般上班日，不給雙薪。
 *  先把排在國定假日當天的國定假日假對掉那天，剩下的依日期先後抵本期其他國定假日。計時不適用。沒有班表模組回 {}。
 *  回 { emp_id: { 'YYYY-MM-DD': true } }（只列本月、這次不給雙薪的國定假日） */
function payHolMoved_(ym, st, master, holDates, idx) {
  return payHolMovedCore_(ym, st, master, holDates, idx, function (m) { return payBool(m.is_full_time); },
    function (mo) { return payHolidayDates(payHolidayRow(mo, st)); });
}
/** 計時版（2026-11-28 主管定案，PAY_PT_HOL_MOVE_FROM 起）：同一套抵法，只看計時同仁（跟 payCalcOne 同一個正職判斷 payIsFt），
 *  清單用計時自己的國定假日（節日當天，payPtHolDates_）；本期跨到的別月份也換成計時清單。開關沒開回 {}。 */
function payHolMovedPt_(ym, st, master, ptDates, idx) {
  if (!payPtHolOn_(ym)) return {};
  if (typeof schedPubPeriodOf_ !== 'function' || !(ptDates || []).length) return {};
  idx = idx || paySchedIndex_();
  /* 先看班表上有沒有「可能是計時同仁」的 L國（本店那期任何人的，或別店那期跟計時同名的人的；比 payHolMovedCore_ 的對人方式寬）：
     沒有就不用算，也不多讀任何分頁（大部分月份、大部分門市都是這樣）。 */
  const code = paySchedCode_(st), names = {}, ps = {};
  (master || []).forEach(function (m) { if (!payIsFt(m)) names[String(m.name || '').trim()] = true; });
  ptDates.forEach(function (d) { d = String(d).trim(); if (d.slice(0, 7) === ym && schedPubPeriodOf_(d)) ps[schedPubPeriodOf_(d)] = true; });
  const guoRow = function (r) { return (r && r.cells || []).some(function (c) { return c && String(c.t) === 'L' && String(c.l || '') === '國'; }); };
  const any = Object.keys(names).length && Object.keys(idx).some(function (k) {
    const p = k.split('|')[1];
    if (!ps[p]) return false;
    const own = k === code + '|' + p, by = idx[k].byId || {};
    return Object.keys(by).some(function (id) { return guoRow(by[id]) && (own || names[String(by[id].name || '').trim()]); });
  });
  if (!any) return {};
  return payHolMovedCore_(ym, st, master, ptDates, idx, function (m) { return !payIsFt(m); },
    function (mo) { return payPtHolDates_(mo, st, payHolidayDates(payHolidayRow(mo, st))); }, true);
}
/** 抵法本體（正職、計時共用）。pick(m)＝這個人要不要算；otherMonth(mo)＝本期跨到的別月份的國定假日清單。
 *  cap（只有計時傳 true，2026-11-28 定案第 3 條「上限＝本期在職國定假日天數」；Codex 第 2 輪擋項 1）：這一期只採計在職日的 L國、依日期先後前 N 筆，
 *  N＝本期國定假日落在在職日的天數（到職／離職看主檔 hire_date／leave_date）；第 N+1 筆起當作沒排（不對掉也不抵任何節日）。
 *  跟班表 mala-store-ops rules.js ptHolChecks 同一套（C7 擋的就是第 N+1 筆）：央廚（只提醒）、總部（違反照存）的班表多排了也會發布，薪資這裡不能採計。
 *  被抵的節日照舊由早到晚、含到職前的（主管「中途到職照現在的算法就好」）。正職不傳 cap＝跟改版前逐位元組相同。 */
function payHolMovedCore_(ym, st, master, holDates, idx, pick, otherMonth, cap) {
  const out = {};
  if (typeof schedPubPeriodOf_ !== 'function' || !(holDates || []).length) return out;
  idx = idx || paySchedIndex_();
  const code = paySchedCode_(st), keys = Object.keys(idx);
  const prefix = String((payStoreRow(payStore(st)) || {}).emp_prefix || '').trim();
  const periods = {};
  holDates.forEach(function (d) { d = String(d).trim(); if (d.slice(0, 7) === ym && schedPubPeriodOf_(d)) periods[schedPubPeriodOf_(d)] = payPeriodRange_(d); });
  Object.keys(periods).forEach(function (p) {
    const r = periods[p];
    const yms = r.start.slice(0, 7) === r.end.slice(0, 7) ? [r.start.slice(0, 7)] : [r.start.slice(0, 7), r.end.slice(0, 7)];
    let all = [];
    yms.forEach(function (mo) { all = all.concat(mo === ym ? holDates.map(function (x) { return String(x).trim(); }) : otherMonth(mo)); });
    const hols = [];
    all.forEach(function (d) { if (d >= r.start && d <= r.end && hols.indexOf(d) === -1) hols.push(d); });
    hols.sort();
    if (!hols.length) return;
    master.forEach(function (m) {
      if (!pick(m)) return;
      const id = String(m.emp_id).trim(), name = String(m.name || '').trim(), ids = [id];
      if (prefix && id.indexOf(prefix) === 0 && id.length > prefix.length) ids.push(id.slice(prefix.length));
      let row = null;
      const own = idx[code + '|' + p];
      if (own) for (let j = 0; j < ids.length && !row; j++) row = own.byId[ids[j]] || null;
      for (let k = 0; k < keys.length && !row; k++) {
        if (keys[k].split('|')[1] !== p || keys[k] === code + '|' + p) continue;
        for (let j = 0; j < ids.length && !row; j++) { const x = idx[keys[k]].byId[ids[j]]; if (x && String(x.name || '').trim() === name) row = x; }
      }
      if (!row) return;
      let guo = [];
      (row.cells || []).forEach(function (c, i) { if (c && String(c.t) === 'L' && String(c.l || '') === '國') guo.push(schedPubAddDays_(r.start, i)); });
      if (cap) {
        const hs = payDateStr(m.hire_date), ls = payDateStr(m.leave_date);
        const on = function (d) { return !(/^\d{4}-\d{2}-\d{2}$/.test(hs) && d < hs) && !(/^\d{4}-\d{2}-\d{2}$/.test(ls) && d > ls); };   // 同 payEmpDates_
        guo = guo.filter(on).sort().slice(0, hols.filter(on).length);
      }
      let left = guo.filter(function (d) { return hols.indexOf(d) === -1; }).length;
      hols.forEach(function (d) {
        if (guo.indexOf(d) !== -1 || left <= 0) return;
        left--;
        if (d.slice(0, 7) === ym) (out[String(m.emp_id)] = out[String(m.emp_id)] || {})[d] = true;
      });
    });
  });
  return out;
}
function payHolKeep_(holDates, moved) {
  return moved ? (holDates || []).filter(function (d) { return !moved[String(d).trim()]; }) : holDates;
}
/* ── 班表排了「國定假日假」、薪資國定假日清單卻沒有那一天（2026-11-23 主管：「做薪資端加『班表排了國定假日假、但薪資節日表沒有那一天』的提示」）──
 * 只提示：不動任何金額、不擋試算、不擋鎖定。只做這個方向（清單有、班表沒排＝不提示）。
 * 班表＝handlePayrollCalc 已讀的 SCHED（paySchedMonth_，引擎逐日判斷用的同一份；跨店發布、總部／央廚照它的找法）；
 * 清單＝HOLD（payHolidayDates(payroll_holiday 該月那列)，雙薪判斷 HOLSET／payDailyFor_ 用的同一份）。不多讀任何分頁。
 * 每人存在草稿 ot_info.hol_gap（日期陣列，只在有的時候加）；回應另帶彙總 hol_sched_gap [{date, n, names}]（開關開著、而且有才帶）。
 * 開關 PAY_HOL_GAP_FROM：ym ≥ 這個月份才偵測與帶；之前的月份與改版前逐位元組相同。填錯值（不是 YYYY-MM）照 2026-12。
 * 要停用＝改成很後面的月份（例 '9999-12'）重新上線；關掉後草稿上留著的 hol_gap 畫面也不顯示（只有回應帶 hol_sched_gap 才顯示）。 */
var PAY_HOL_GAP_FROM = '2026-12';
var PAY_HOL_GAP_DEFAULT_ = '2026-12';
function payHolGapOn_(ym) {
  let f = String(PAY_HOL_GAP_FROM == null ? '' : PAY_HOL_GAP_FROM).trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(f)) f = PAY_HOL_GAP_DEFAULT_;
  ym = String(ym == null ? '' : ym);
  return /^\d{4}-\d{2}$/.test(ym) && ym >= f;
}
/** 純函式。sched＝這個人本月班表格子 {date: {t, l}}（paySchedMonth_ 的一人份）；holDates＝薪資國定假日清單；dates＝要看的日子（在職日）。
 *  回「班表那格是 L＋國、這天又不在清單裡」的日子（照 dates 的順序）。日別判斷跟 payOtKindOf 的 L＋國 同一個寫法。 */
function payHolGap_(sched, holDates, dates) {
  const hol = {};
  (holDates || []).forEach(function (d) { hol[String(d).trim()] = true; });
  return (dates || []).filter(function (d) {
    const c = (sched || {})[d];
    return !!(c && String(c.t) === 'L' && String(c.l || '') === '國' && !hol[String(d)]);
  });
}
/** 回應用的彙總（payroll_calc／payroll_month 帶 hol_sched_gap）：[{date, n, names}] 依日期；開關沒開或沒有任何一天 → null（不帶）。
 *  results 的 ot_info 可以是物件或 JSON 字串（payroll_month 讀草稿）。 */
function payHolGapView_(ym, results) {
  if (!payHolGapOn_(ym)) return null;
  const by = {};
  (results || []).forEach(function (r) {
    let o = r && r.ot_info; if (typeof o === 'string') { try { o = JSON.parse(o || '{}'); } catch (e) { o = {}; } }
    const g = (o && Array.isArray(o.hol_gap)) ? o.hol_gap : [];
    g.forEach(function (d) {
      d = String(d);
      if (d.slice(0, 7) !== ym) return;
      const b = by[d] = by[d] || { date: d, n: 0, names: [] };
      b.n++; b.names.push(String((r.name != null && String(r.name).trim() !== '') ? r.name : r.emp_id));
    });
  });
  const out = Object.keys(by).sort().map(function (k) { return by[k]; });
  return out.length ? out : null;
}
/** 一個人的逐日資料（給 payCalcOne 的 att.daily）。col＝打卡歸集（day_h／day_leave）；xEntry＝跨店支援自動帶入（同品牌別店，含逐日）；
 *  supportH＝這次計薪採用的支援時數合計（手填＋帶入），多出逐日帶入的部分沒有日期 → 只列提醒 manual_sup_h。 */
function payDailyFor_(e, ym, col, xEntry, sched, holDates, until, supportH, elecDates) {
  const dayH = {};
  Object.keys((col && col.day_h) || {}).forEach(function (d) { dayH[d] = payNum(col.day_h[d]); });
  let autoH = 0;
  ((xEntry && xEntry.stores) || []).forEach(function (s) {
    (s.days || []).forEach(function (x) {
      const h = payNum(x.hours);
      dayH[x.date] = payR2((dayH[x.date] || 0) + h); autoH += h;
    });
  });
  const hol = {};
  (holDates || []).forEach(function (d) { hol[String(d).trim()] = true; });
  const out = { dates: payEmpDates_(e, ym), sched: sched || {}, day_h: dayH, day_leave: (col && col.day_leave) || {},
           hol: hol, until: until || '', manual_sup_h: payR2(Math.max(0, payNum(supportH) - autoH)) };
  if (col && col.day_comp) out.day_comp = col.day_comp;   // 逐日補休（同日補休＋加班用；沒有就不加欄位）
  // 選舉假（payElecApply_ 過濾後的日子）：日別當國定假日（hol），另記 elec 讓明細用「選舉日出勤」；補休也照國定假日（不能抵，Eason 2026-11-22）。沒有就不加欄位
  if (elecDates && elecDates.length) {
    out.elec = {};
    elecDates.forEach(function (d) { d = String(d).trim(); hol[d] = true; out.elec[d] = true; });
  }
  return out;
}
/* ── 曠職：疑似清單（2026-11-26；合約第 3 節）──
 * 事實由薪資這端自己的資料填，判定一律交給 Code.gs kzSuspect_（營運系統搬同一份、跑同一份案例檔）。 */
/** 這家店這個月每人「那天有沒有東西」：{ emp_id: { punch:{date:1}, ap:{date:1}, lv:{date:1}, rq:{date:1} } }。payClockRead 有快取，不多開試算表。 */
function payKzFacts_(st, ym) {
  const by = {};
  const one = function (id) { id = String(id == null ? '' : id).trim(); return id ? (by[id] = by[id] || { punch: {}, ap: {}, lv: {}, rq: {} }) : null; };
  const inYm = function (d) { return String(d).slice(0, 7) === ym; };
  (payClockRead(st, 'events') || []).forEach(function (e) {   // 不分狀態（被擋的、新手機待核准的也算有來過）；隔天 06:00 前的下班卡算前一天
    const ts = String(normCellTs(e.ts) || ''), x = one(e.emp_id);
    if (!x || !ts) return;
    const d = tsDateStr(ts);
    if (inYm(d)) x.punch[d] = 1;
    if (String(e.type) === 'out' && tsHm(ts) <= LONE_EARLY_OUT_HM) { const p = addDaysStr(d, -1); if (inYm(p)) x.punch[p] = 1; }
  });
  const ap = buildLatestApprovedMap(payClockRead(st, 'approved') || []);
  Object.keys(ap).forEach(function (d) { if (inYm(d)) Object.keys(ap[d]).forEach(function (id) { const x = one(id); if (x) x.ap[d] = 1; }); });
  const pick = payLeavePicker_(st, payClockRead(st, 'roster') || []);
  (payClockRead(st, 'leave') || []).forEach(function (l) {
    const d = normCellDate(l['日期']);
    if (!inYm(d)) return;
    const x = one(pick(l['姓名'], d));
    if (x) x.lv[d] = 1;
  });
  (payRequestsFor_(st) || []).forEach(function (r) {   // 鏡像門市（總部）連來源店裡本店同仁的單（2026-12-03）
    const k = String(r.kind || ''), stt = String(r.status || ''), d = normCellDate(r.date);
    if ((k !== 'leave' && k !== 'trip' && k !== 'miss') || (stt !== 'pending' && stt !== 'approved') || String(r.voided_at || '').trim() || !inYm(d)) return;
    const x = one(r.emp_id);
    if (x) x.rq[d] = 1;
  });
  return by;
}
/** 一個人：daily＝payDailyFor_ 的結果（dates 已照月中截止）；f＝payKzFacts_ 的一人份；kzDays＝已認定 [{date,h}]。
 *  回 { from, suspect:[日期], suspect_streak, marked_streak }。連續＝班表上班日依序算，中間別的上班日會斷、休假日不算也不斷。
 *  排除的上班日（瑞光文心上線前、班表格子帶有效 x）不列疑似，連續也照「別的上班日」斷開（跟改之前的瑞光文心同一個處理）。
 *  國定假日＝薪資自己的清單（daily.hol）或格子 x='hol'（v1.3：營運系統節日表，含週末節日當天與補假日）；兩者都只是「不列疑似」，結果相同。
 *  x 只影響疑似；已認定的曠職（leave 分頁）照算、照扣。 */
function payKzScan_(daily, f, from, st, kzDays) {
  f = f || {}; daily = daily || {};
  const elec = daily.elec || {}, hol = daily.hol || {}, sched = daily.sched || {};
  const marked = {};
  (kzDays || []).forEach(function (x) { if (x && x.date >= from) marked[x.date] = true; });
  const late = PAY_KZ_LATE_STORES_RE_.test(String(st || ''));
  const out = { from: from, suspect: [], suspect_streak: 0, marked_streak: 0 };
  let runS = 0, runM = 0;
  (daily.dates || []).forEach(function (d) {
    if (d < from || (daily.until && d > daily.until)) return;
    const cell = sched[d];
    const work = !!cell && String(cell.t || '') === 'W';
    const sus = typeof kzSuspect_ === 'function' && kzSuspect_({
      work: work, hol: !!hol[d] && !elec[d],
      punch: !!(f.punch || {})[d], approved: !!(f.ap || {})[d] || payNum((daily.day_h || {})[d]) > 0,
      leave: !!(f.lv || {})[d] || payNum((daily.day_leave || {})[d]) > 0, req: !!(f.rq || {})[d],
      // 排除：瑞光文心上線前（薪資自己看得到），或已發布班表那格帶了有效的排除代號 x（合約 v1.2：總監、總部同仁開關關、支援帳號列等由營運系統判；v1.3 加 hol＝營運系統節日表的國定假日）
      excluded: (late && d < PAY_KZ_LATE_STORES_FROM_) || (typeof kzPubX_ === 'function' && kzPubX_(cell) !== ''), date: d, from: from, until: daily.until || '' });
    if (sus) out.suspect.push(d);
    if (marked[d]) { runM++; out.marked_streak = Math.max(out.marked_streak, runM); runS = 0; }
    else if (sus) { runS++; out.suspect_streak = Math.max(out.suspect_streak, runS); runM = 0; }
    else if (work) { runS = 0; runM = 0; }
  });
  return out;
}
/** 曠職的 ot_info（payCalcOne 叫）：只加「已認定」（kz_marked／kz_marked_streak／kz_marked_alert）。沒有的欄位不帶。
 *  乙（2026-11-28 主管定案，過渡到丙）：薪資頁**不出疑似曠職清單**（kz_suspect／kz_suspect_streak／kz_suspect_alert 一律不帶）——
 *  payKzScan_ 看不到別品牌帳號的打卡與單，會誤列；疑似以營運系統核定頁為準。「有排班沒核定」（no_show／absent_alert／absent_streak）照改版前：
 *  呼叫端（payCalcOne）已用整月算好，這裡不再改（原本只留生效日之前的日子）。金額不經過這裡（扣款只看已認定的曠職列，payKzDeduct_）。
 *  連帶：鎖月擋與草稿過時比對讀的是草稿 ot_info.kz_suspect → 乙期間一律是空的 → KUANGZHI_LOCK_BLOCK 開了也等同關（不擋）；合約寫明乙期間不開。 */
function payKzOtInfo_(oi, att) {
  const sc = att.kz_scan, from = sc.from;
  const mk = (att.kz_days || []).filter(function (x) { return x.date >= from; });
  if (mk.length) {
    oi.kz_marked = mk.map(function (x) { return { date: x.date, h: x.h }; });
    oi.kz_marked_streak = sc.marked_streak;
    oi.kz_marked_alert = sc.marked_streak >= 3 || mk.length >= 6;          // 第 10 題 B：句 18
  }
}

/** 支援店記的假（只提醒，薪資沒扣，Eason 2026-11-10）：同品牌支援店（paySupportAutoCore_ 的 entry.stores）的 leave 分頁，
 *  這位同仁在「支援當天」（那家店有核定支援時數的日子）記的假。純函式。leaveBy＝{店代碼: leave 分頁列 | null（讀不到就略過）}。
 *  回 [{date, store, store_name, type, hours}]，依日期。 */
function paySupportLeaveList_(entry, name, leaveBy, ym) {
  const out = [], nm = String(name || '').trim();
  if (!nm) return out;
  ((entry && entry.stores) || []).forEach(function (s) {
    const rows = (leaveBy || {})[s.code];
    if (!rows) return;
    const days = {};
    (s.days || []).forEach(function (x) { if (payNum(x.hours) > 0) days[String(x.date)] = true; });
    rows.forEach(function (l) {
      if (String(l['姓名'] || '').trim() !== nm) return;
      const d = normCellDate(l['日期']);
      if (String(d).slice(0, 7) !== ym || !days[d]) return;
      out.push({ date: d, store: s.code, store_name: s.name || s.code, type: String(l['假別'] || '').trim(), hours: payNum(l['時數']) });
    });
  });
  return out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
}
/** 本店的申請單（requests 分頁）＋鏡像來源店裡「屬於本店同仁」的申請單（2026-12-03，總部同仁在央廚申請的單）。
 *  為什麼：總部打卡表靠 Mirror.gs 每天從央廚抄 events／approved／leave（MIRROR_TABLES），**沒有抄 requests**；
 *    總部同仁在央廚打卡，加班／出差／請假／忘打卡單也開在央廚的 requests → 只讀本店會讀不到，誤報缺單。
 *  怎麼認鏡像來源與「本店同仁」：本店 approved 分頁裡 mirror_src 有值的列（payIsMirrorRow_，Mirror.gs 寫的）。
 *    來源＝那些列的 mirror_src；本店同仁＝那些列的 emp_id（＝Mirror 依 emp_prefix 挑進來的人，例：HQ-01）。
 *    Mirror 的設定檔只在總部專案（MirrorConfig.js，不進 repo），薪資這邊讀不到，所以看它實際抄進來的列。
 *  只帶來源店 requests 裡 emp_id 在名單內的列（工號比對，不用姓名跨店認人）；來源店自己的鏡像列（mirror_src 有值）不帶。
 *  同一張單（id 相同）本店已有、或別的來源已帶過＝不重複（本店那列優先；之後 Mirror 也抄 requests 時不會算兩次）。
 *  開關：本店 approved 沒有任何鏡像列＝直接回 payClockRead(st, 'requests') 本身（同一個陣列，與改之前逐位元組相同），不讀任何別店。
 *  讀來源店失敗＝那家不帶（照現行只看本店：缺單照樣列，不會默默當成有單），寫執行紀錄。本店讀失敗照舊丟例外給呼叫端。
 *  用的地方：payOtFormsMonth_（加班單缺單、平日整天出差有加班單）、payKzFacts_（疑似曠職的「那天有申請」）。都不改金額。
 *  刻意不用的地方（會動金額、或已另有鏡像處理）：payCollect 的忘刷休息單（忘刷次數→全勤／績效）、補休帳、
 *    payLeaveMismatch_（已逐列照 mirror_src 去來源店找）、payDupXacctStore_（排除鏡像、另照打卡對照讀各帳號）、出勤紀錄表與附件。 */
function payRequestsFor_(st) {
  const home = payClockRead(st, 'requests');
  let appr;
  try { appr = payClockRead(st, 'approved') || []; } catch (e) { return home; }   // 讀不到 approved＝不知道有沒有鏡像，照現行只看本店
  const ids = {}, srcs = [];   // 來源代號 → {工號:true}
  appr.forEach(function (r) {
    if (!payIsMirrorRow_(r)) return;
    const src = payStore(String(r.mirror_src).trim()), id = String(r.emp_id == null ? '' : r.emp_id).trim();
    if (!id || src === payStore(st)) return;
    if (!ids[src]) { ids[src] = {}; srcs.push(src); }
    ids[src][id] = true;
  });
  if (!srcs.length) return home;
  const seen = {};
  (home || []).forEach(function (r) { const k = String(r.id == null ? '' : r.id).trim(); if (k) seen[k] = true; });
  const myRow = payStoreRow(payStore(st)) || {}, mySs = String(myRow.clock_ss_id || '').trim();
  let extra = [];
  srcs.sort().forEach(function (src) {
    const sRow = payStoreRow(src) || {};
    if (mySs && String(sRow.clock_ss_id || '').trim() === mySs) return;   // 來源跟本店是同一份打卡表＝本店那份已經讀過
    let rows;
    try { rows = payClockRead(src, 'requests') || []; }
    catch (e) { Logger.log('payRequestsFor_ 讀不到鏡像來源 ' + src + ' 的 requests（' + st + ' 只看本店）：' + (e && e.message)); return; }
    rows.forEach(function (r) {
      if (payIsMirrorRow_(r)) return;
      const id = String(r.emp_id == null ? '' : r.emp_id).trim();
      if (!id || !ids[src][id]) return;
      const k = String(r.id == null ? '' : r.id).trim();
      if (k) { if (seen[k]) return; seen[k] = true; }
      extra.push(r);
    });
  });
  return extra.length ? (home || []).concat(extra) : home;
}
/** 這家店本月已核准的加班單、出差單（以姓名分人）。沒連打卡或讀不到回 null＝不檢查。
 *  總部這類鏡像門市連來源店（央廚）裡本店同仁的單一起看（payRequestsFor_；2026-12-03）。 */
function payOtFormsMonth_(st, ym) {
  if (!payHasClock(st)) return null;
  let rows;
  try { rows = payRequestsFor_(st); } catch (e) { return null; }
  const out = {};
  (rows || []).forEach(function (r) {
    if (String(r.status) !== 'approved') return;
    const kind = String(r.kind), d = normCellDate(r.date);
    if ((kind !== 'ot' && kind !== 'trip') || String(d).slice(0, 7) !== ym) return;
    const nm = String(r.name || '').trim(), id = String(r.emp_id || '').trim();
    [nm].concat(id ? ['id:' + id] : []).forEach(function (k) {
      const x = out[k] = out[k] || { ot: {}, trip: {}, trip_h: {} };
      if (kind === 'ot') x.ot[d] = payR2(payNum(x.ot[d]) + payNum(r.hours));
      else { x.trip[d] = true; x.trip_h[d] = payR2(payNum(x.trip_h[d]) + payNum(r.hours)); }   // trip_h：出差單時數逐日合計（整天出差判斷用）
    });
  });
  return out;
}
/** 今天在哪一個 28 天週期（與排班 period.js、SchedPub 同一個起算日）→ {start, end}。 */
function payPeriodRange_(date) {
  const base = Date.UTC(2026, 10, 1), day = 86400000;
  const n = Math.floor((Date.parse(date + 'T00:00:00Z') - base) / day / 28);
  const iso = function (ms) { return new Date(ms).toISOString().slice(0, 10); };
  return { start: iso(base + n * 28 * day), end: iso(base + (n * 28 + 27) * day) };
}
/** 加班月表：有店試算失敗時（例：名單兩列同編號），分頁 tab（一家店一張）上哪些人可以沿用舊數字 → {姓名去空白: 'old'|'part'|'same'}（2027-01-02）。
 *  分頁以姓名認人、時數是同名各店合計（拆不出各店），所以先分清楚這張分頁是哪一種（calc＝這次有算的店）：
 *   'old'＝他只在失敗的店；
 *   'part'＝算得出來的店也有同名的，而 tab 就是他在的那家失敗的店（這次的數字少了這家店）；
 *   'same'＝tab 算得出來，而且同名的每一列編號都相同（同一個人跨店，舊合計全是他自己的）；
 *   其他＝tab 算得出來、同名的有不同編號（舊合計混了別人的，拆不開），或 tab 沒有他＝不在裡面：照這次算的寫，跟沒有沿用一樣。 */
function payOtKeep_(master, errors, yms, calc, tab) {
  const bad = Object.create(null), good = Object.create(null), at = Object.create(null), keep = Object.create(null);
  (master || []).forEach(function (m) {
    const nm = String(m.name || '').replace(/\s/g, ''), st = payStore(m.store), id = String(m.emp_id == null ? '' : m.emp_id).trim();
    if (!nm || calc.indexOf(st) < 0 || !yms.some(function (y) { return payInRoster_(m, st, y); })) return;   // 沒有算的店（沒連打卡、停用）不會有他的時數，不能當成「算得出來」
    const t = errors.indexOf(st) >= 0 ? bad : good;
    (t[nm] = t[nm] || []).push(id);
    if (st === tab) at[nm] = 1;
  });
  const tabBad = errors.indexOf(tab) >= 0;
  Object.keys(bad).forEach(function (nm) {
    if (!good[nm]) keep[nm] = 'old';
    else if (tabBad) { if (at[nm]) keep[nm] = 'part'; }
    else if (good[nm].concat(bad[nm]).every(function (id) { return id && id === bad[nm][0]; })) keep[nm] = 'same';
  });
  return keep;
}
/** rows＝這次算出來的（第 0 列表頭）、before＝這張分頁的舊內容、keep＝payOtKeep_、start＝這一期起日。
 *  這次沒有他的列＝同一期的舊列整列照抄（日期留上次成功那天，打卡端就不會把舊的「休息日」當今天的）；不然他從表上消失，打卡端就不擋了。
 *  這次有他的列＝只會把時數往上補到舊合計，這次自己算出來的永遠不改小、不改成不擋（2027-01-02 外部審查第 2 輪 B11）：
 *   ・這次自己就滿 46 小時＝休息日照這次的（不靠舊數字就成立）。
 *   ・舊合計才讓他滿 46 小時＝不能再配上「今天休息日」變成還沒上班就擋（少算的那家店今天排不排班不知道，第 1 輪 B8）：
 *     'same' 整列用這次的；'part' 時數留舊合計（失敗那家店的人不變少）、休息日寫 FALSE。 */
function payOtCarry_(rows, before, keep, start) {
  const out = rows.slice(), at = Object.create(null);
  out.forEach(function (r, i) { if (i) at[r[0]] = i; });
  (before || []).slice(1).forEach(function (r) {
    const nm = String(r[0] || ''), i = at[nm];
    if (!keep[nm] || normCellDate(r[5]) !== start) return;
    if (i === undefined) { at[nm] = out.length; out.push(r.slice(0, 7)); return; }
    const now = out[i], full = payNum(now[1]) >= PAY_OT_STOP_H;
    if (keep[nm] === 'old' || !(payNum(r[1]) > payNum(now[1]))) return;
    if (keep[nm] === 'same' && !full && payNum(r[1]) >= PAY_OT_STOP_H && now[2] === 'TRUE') return;
    out[i] = [nm, r[1], keep[nm] === 'part' && !full ? 'FALSE' : now[2]].concat(now.slice(3));
  });
  return out;
}
/** 把每個人這一期（28 天）的加班時數與今天是不是休息日寫進各店 ot_month 分頁，給打卡端（Rest.gs）判斷 36／46 小時（4-15、4-17）。
 *  時數＝主管已核定到目前為止；每天 09:00 跟著超時檢查跑一次。某家算不出來就略過並記錯。姓名跨店相加（5-8）。 */
function payOtMonthSync_() {
  const today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd'), ym = today.slice(0, 7);
  const stores = payRead('store').filter(function (s) { return String(s.active).toLowerCase() !== 'false' && payHasClock(s.code); });
  const by = {}, errors = [], range = payPeriodRange_(today);
  const yms = range.start.slice(0, 7) === range.end.slice(0, 7) ? [range.start.slice(0, 7)] : [range.start.slice(0, 7), range.end.slice(0, 7)];
  stores.forEach(function (s) {
    const st = payStore(s.code);
    try {
      yms.forEach(function (m) {
        const r = handlePayrollCalc({ admin_key: CONFIG.ADMIN_KEY, ym: m, store: st, dry_run: true, full_month: true });
        if (!r || !r.ok) throw new Error((r && r.error) || 'calc_failed');
        (r.results || []).forEach(function (x) {
          const nm = String(x.name || '').replace(/\s/g, '');
          if (!nm || !x.ot_info || x.ot_info.ot_h === undefined) return;   // r7：只有 xsup 的 ot_info（沒有逐日資料）不算
          const row = by[nm] = by[nm] || { h: 0, rest: false, work: false };
          Object.keys(x._ot_days || {}).forEach(function (d) { if (d >= range.start && d <= range.end) row.h = payR2(row.h + payNum(x._ot_days[d])); });
          if (m !== ym) return;
          const elecToday = ((r._elec || {})[String(x.emp_id)] || []).indexOf(today) >= 0;   // 選舉假套用的那天跟國定假日一樣算休息日
          const holL = (r._hol_pt && x.is_full_time === false) ? r._hol_pt : r._hol;   // 計時認節日當天（2026-11-28 定案；跟正職相同時沒有 _hol_pt）
          const kind = payOtKindOf(((r._sched || {})[String(x.emp_id)] || {})[today] || null, (holL || []).map(String).indexOf(today) >= 0 || elecToday);
          if (kind === 'H' || kind === 'R' || kind === 'HOL') row.rest = true; else if (kind) row.work = true;
        });
      });
    } catch (e) { errors.push(st); Logger.log('ot_month 算不出來 ' + st + '：' + e); }
  });
  const stamp = nowTaipeiIso();
  const rows = [['name', 'ot_h', 'rest', 'date', 'updated_at', 'period_start', 'period_end']].concat(Object.keys(by).map(function (nm) {
    return [nm, by[nm].h, (by[nm].rest && !by[nm].work) ? 'TRUE' : 'FALSE', today, stamp, range.start, range.end];
  }));
  const writeErrors = [];
  const mstO = errors.length ? payRead('master') : null, calcO = stores.map(function (s) { return payStore(s.code); });   // 有店試算失敗：那些人下面沿用分頁上的舊數字（payOtCarry_）
  stores.forEach(function (s) {
    try {
      const ss = payClockSS(s.code);
      if (typeof PAY_BR_ !== 'undefined' && PAY_BR_) payBrKill_('');   // 一次讀回多張：要寫打卡表了，之後照舊一張一張讀
      const sh = ss.getSheetByName('ot_month') || ss.insertSheet('ot_month');
      /* 寫入防壞（2026-11-22）：以前先 clearContents 整張再寫，寫入失敗＝這家店的 36／46 小時檢查整張沒資料。
         現在跟 payReplaceAll 同一套（paySafePut_）：一次寫完「表頭＋新列＋要清掉的舊格（補空字串）」，失敗就寫回舊內容、記進 write_errors。
         清的範圍照舊是整張有內容的地方（列、欄都取舊的與新的較大者），文字格式照舊只設在表頭＋新列的 7 欄。 */
      const last = sh.getLastRow(), lastC = sh.getLastColumn();
      const nc = Math.max(7, lastC);
      const before = last && lastC ? sh.getRange(1, 1, last, nc).getValues() : [];   // 先留舊內容再設格式（設 '@' 會改變日期格讀回的樣子）
      const put = errors.length ? payOtCarry_(rows, before, payOtKeep_(mstO, errors, yms, calcO, payStore(s.code)), range.start) : rows;
      const h = Math.max(last, put.length);
      payEnsureRows_(sh, h);
      sh.getRange(1, 1, put.length, 7).setNumberFormat('@');
      paySafePut_(sh, 1, nc, h, put.map(function (x) { return x.map(String); }), before, 'ot_month（' + String(s.code) + '）');
    } catch (e) { writeErrors.push(String(s.code)); Logger.log('ot_month 寫不進去 ' + s.code + '：' + e); }
  });
  return { ok: true, date: today, stores: stores.length, people: rows.length - 1, errors: errors, write_errors: writeErrors,
           warn: Object.keys(by).filter(function (n) { return by[n].h > PAY_OT_WARN_H && by[n].h < PAY_OT_STOP_H; }).length,
           stop: Object.keys(by).filter(function (n) { return by[n].h >= PAY_OT_STOP_H; }).length };
}
/** 薪資頁用：這家店 ot_month 分頁今天的週期加班時數 {姓名去空白: 時數}；沒有就空物件。 */
function payOtPeriodMap_(st) {
  const out = {};
  try {
    const today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
    payClockRead(st, 'ot_month').forEach(function (r) { const ps = String(r.period_start || '').slice(0, 10), pe = String(r.period_end || '').slice(0, 10); if (ps ? (today >= ps && today <= pe) : String(r.date).slice(0, 10) === today) out[String(r.name)] = payNum(r.ot_h); });
  } catch (e) {}
  return out;
}
function handlePayrollOtMonthSync(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  return payOtMonthSync_();
}
/** 鎖定前檢查：本店每位在職同仁本月每一天都要在已發布的班表上查得到（Eason 2026-11-06：查不到就不能鎖定） */
function paySchedMissingAll_(ym, st) {
  const master = payRead('master').filter(function (m) { return String(m.active).toLowerCase() === 'true' && payStore(m.store) === payStore(st); });
  const sched = paySchedMonth_(ym, st, master);
  const out = [];
  master.forEach(function (m) {
    const have = sched[String(m.emp_id)] || {};
    const miss = payEmpDates_(m, ym).filter(function (d) { return !have[d]; });
    if (miss.length) out.push({ emp_id: String(m.emp_id), name: String(m.name || ''), days: miss.length, first: miss[0], last: miss[miss.length - 1] });
  });
  return out;
}
/* ═══ 鎖月「班表查不到」：當月在這個計薪單位沒有任何出勤資料的人不查班表（2026-12-06 主管「照推薦：自動判斷」）═══
 * 主管硬界線：「會影響薪資金額的都要擋」——只有「這個人的班表不論排什麼，薪資引擎算出的金額都一樣」才放行。
 * 引擎讀班表會動到金額的地方，全部都要「那天有時數」才有錢：逐日加班 payOtDailySum／payOtDayBreak（day_h＝本店核定＋支援帶入，0 小時那天各段都是 0）、
 *   國定假日調移 payHolMoved_／payHolMovedPt_（只決定哪天算雙薪；計時扣抵看 day_h）、選舉假 payElecApply_（elec_h／sup_elec 看當天時數）、
 *   跨店請款 payOtCrossClaim_（day_break 要有時數）。曠職扣款只看已認定的 kz_days、績效／遲到／請假扣款看出勤資料，都不看班表。
 * 所以「沒有任何出勤資料」＝下面全部都沒有（任何一項有＝照舊查班表），而且一律看引擎這次算薪用的同一份資料：
 *   ① att（送進 payCalcOne 的那一包）：核定／手填時數、逐日時數 daily.day_h、逐日請假 day_leave、各假別、忘刷、遲到早退、缺勤日、出勤天數、
 *      曠職、手填加班、國定假日時數、支援列（手填＋自動帶入，有一列就算）、支援店遲到早退忘刷、支援店補休、支援欄壞掉；
 *   ② 已核准的加班單、出差單（payOtFormsMonth_ 的結果，引擎檢查缺單用的同一份）；有打卡表卻讀不到＝不知道＝不放行；
 *   ③ 跨店支援自動帶入這個人（paySupportAuto_ 結果）有時數、遲到早退、忘刷、還沒核定的天數，或重複帳號有時數；
 *   這次執行有任何讀表缺頁、自動建表、開不了或讀失敗（paySchedFreeReadBad_，旗標記在讀表底層）＝整店不放行；
 *   ④ 本店打卡表這個人的任何一筆：打卡（不分狀態）、核定、請假登記、請假／出差／忘打卡單（待審或已核准、沒作廢）——曠職判斷用的同一支 payKzFacts_；
 *      工號照主檔原樣、去掉 emp_prefix，另把打卡名冊同名的人一起看（主檔工號跟打卡對不上時，用名字還是找得到那幾筆）。讀不到＝不放行。
 * 不算資料（班表不會改這些金額）：獎金、自訂加扣、手動明細、特休折算、選舉假名單、宿舍、本月時薪。
 * 單據只算上面列的：加班單只看已核准（②）；待審、已駁回的加班單，以及已駁回、已作廢的請假／出差／忘打卡單都不算資料、不擋（引擎算錢只用核定時數與已核准加班單，這些單不進金額）。
 * 結果只寫在「本月真的有日子查不到班表」的人的 ot_info.sched_free（其他人草稿逐位元組不變）；鎖月時拿「鎖定前重算」那一次的結果（payLockStale_），
 * 不拿草稿：草稿之後多了資料（例：補登一天特休，金額不變），重算就不再放行。總監豁免 payDirSchedSkip_ 照舊並存。 */
/** 純函式：x＝{ unknown, support_error, forms:[{ot,trip}…], xsup:{stores,cross}, xsup_pending, xsup_dup, facts:[{punch,ap,lv,rq}…] } */
function paySchedFree_(att, x) {
  att = att || {}; x = x || {};
  if (x.unknown || x.support_error) return false;
  const nz = function (v) { return payNum(v) !== 0; };
  const anyVal = function (o) { return Object.keys(o || {}).some(function (k) { return nz(o[k]); }); };
  const anyKey = function (o) { return Object.keys(o || {}).length > 0; };
  if (['hours', 'extra_ot', 'holiday_h', 'work_days', 'personal_h', 'sick_h', 'menstrual_h', 'disaster_h', 'annual_h', 'deduct_days',
       'forget_punch', 'forget_day', 'late_min', 'early_min', 'trip_meal_days', 'elec_h', 'comp_xsup_h',
       'xsup_late_min', 'xsup_early_min', 'xsup_deduct_days', 'xsup_forget_day', 'xsup_forget_punch'].some(function (k) { return nz(att[k]); })) return false;
  if (att.attend_void || att.kz_void || att.comp_xerr) return false;
  if ((att.kz_days || []).length || (att.menstrual_times || []).length || (att.trip_noform || []).length) return false;
  if (anyVal(att.leaves) || (att.support || []).length) return false;
  const d = att.daily || {};
  if (anyVal(d.day_h) || anyVal(d.day_leave) || nz(d.manual_sup_h)) return false;
  if ((x.forms || []).some(function (f) { return f && (anyKey(f.ot) || anyKey(f.trip)); })) return false;
  const rowOn = function (r) {
    return r && (nz(r.hours) || nz(r.pending_days) || nz(r.late_min) || nz(r.early_min) || nz(r.forget_cards) ||
      (r.days || []).length || (r.abs_dates || []).length || (r.forget_dates || []).length);
  };
  const xe = x.xsup || {};
  if ((xe.stores || []).some(rowOn) || (xe.cross || []).some(rowOn) || x.xsup_pending || x.xsup_dup) return false;
  if ((x.facts || []).some(function (f) { return f && (anyKey(f.punch) || anyKey(f.ap) || anyKey(f.lv) || anyKey(f.rq)); })) return false;
  return true;
}
/** handlePayrollCalc 用：本店打卡表逐人事實（payKzFacts_，曠職開著時直接用同一份 kzFacts）、名冊同名對照、支援待核定／重複帳號。
 *  只在有人本月查不到班表時才建（班表齊全的店一張表都不多讀）。讀不到回 { ok:false }＝這次誰都不放行。 */
function paySchedFreeCtx_(st, ym, xsup, kzFacts) {
  try {
    const facts = kzFacts || payKzFacts_(st, ym) || {};
    const byName = {}, pend = {}, dup = {};
    (payClockRead(st, 'roster') || []).forEach(function (r) {
      const n = String(r.name == null ? '' : r.name).replace(/\s/g, '');
      if (n) (byName[n] = byName[n] || []).push(String(r.emp_id == null ? '' : r.emp_id).trim());
    });
    if (xsup) {
      (xsup.pending || []).forEach(function (p) { if (p && payNum(p.days)) pend[String(p.emp_id).trim()] = true; });
      (xsup.dup_pay || []).forEach(function (p) { if (p && payNum(p.hours)) dup[String(p.emp_id).trim()] = true; });
    }
    return { ok: true, facts: facts, byName: byName, pend: pend, dup: dup, prefix: String((payStoreRow(payStore(st)) || {}).emp_prefix || '').trim() };
  } catch (err) { try { Logger.log('sched_free ctx: ' + err); } catch (e2) {} return { ok: false }; }
}
/** 一個人：e＝主檔列、att＝送進 payCalcOne 的那一包、c＝打卡歸集（support_error）、forms＝payOtFormsMonth_ 結果（null＝沒有或讀不到）。 */
function paySchedFreeFor_(ctx, st, e, att, c, forms, xsup) {
  if (!ctx || !ctx.ok || paySchedFreeReadBad_(st)) return false;
  const id = String(e.emp_id == null ? '' : e.emp_id).trim();
  const ids = [id];
  if (ctx.prefix && id.indexOf(ctx.prefix) === 0 && id.length > ctx.prefix.length) ids.push(id.slice(ctx.prefix.length));
  (ctx.byName[String(e.name == null ? '' : e.name).replace(/\s/g, '')] || []).forEach(function (x) { if (x && ids.indexOf(x) < 0) ids.push(x); });
  const fl = [att && att.ot_forms];
  if (forms) ids.forEach(function (x) { fl.push(forms['id:' + x]); });
  return paySchedFree_(att, {
    unknown: !forms && payHasClock(st),
    support_error: !!(c && c.support_error),
    forms: fl,
    xsup: xsup ? xsup.byEmp[id] : null,
    xsup_pending: !!ctx.pend[id], xsup_dup: !!ctx.dup[id],
    facts: ids.map(function (x) { return ctx.facts[x]; }),
  });
}
/** 單一關卡（2026-12-06 送審第一～三輪：「讀不到被當成空」）：這次執行有沒有任何讀表「缺頁、自動建表、開不了、讀失敗（含被呼叫端吞掉的例外）」。
 *  有＝整店誰都不放行（試算收尾清掉 sched_free、鎖定前重算收尾整份 free 不給）。旗標一律在讀表底層記，不在呼叫點記：
 *   · paySheet：分頁不存在、這次自動建出來（薪資系統分頁平常由 ensurePayrollSheets 在頁面載入時建齊，試算／鎖定時建表＝原本那張不見了）→ created|分頁
 *   · payRead：開表／讀格子丟例外 → readerr|分頁（再照樣丟）
 *   · payRead 讀到整張是空的、而且是「工時會從這裡來」的表（PAY_SF_NONEMPTY_：支援對照 xmap、手動工時 input、門市表 store）→ empty|分頁。
 *     為什麼要這條：頁面載入（handlePayrollBootstrap → ensurePayrollSheets）會把不見的分頁重建成只有表頭的空表，之後的試算／鎖定看到的是「存在但空」，
 *     created 旗標只抓得到「這一次執行自己建的」。正式環境這兩張平常都有資料（對照表同步過、各店有手動工時列），整張空＝當成讀不到
 *   · payCompXmapRows_（補休帳讀對照表，不經 payRead）：對照表不存在 → missing|xmap；整張空 → empty|xmap；丟例外 → readerr|xmap
 *   · payClockRead：試算表開得起來但分頁不存在 → PAY_CLOCK_MISSING（任何店、任何分頁都算）；開表／讀格子丟例外 → clockerr|店|分頁；
 *     門市沒連打卡（payClockSS soft 回 null）→ nolink|店：計薪單位自己沒連打卡＝手動輸入模式（工時在 att 裡，照常判斷），不算；別的店（支援帳號、鏡像來源）沒連打卡卻被讀＝不放行
 *  不在這一關的讀取（不是放行依據）：班表 schedPubLoad_（零資料的人班表怎麼排金額都一樣）、選舉假名單 payHolEmpRows_（分頁第一次存檔才建，不存在＝沒有名單；名單不算資料）、
 *  payReadNoCreate_（只在狀態、節日表端點用，不在試算／鎖定路徑）。 */
var PAY_SF_READ_BAD = {};
var PAY_SF_NONEMPTY_ = { xmap: 1, input: 1, store: 1 };   // store：整張空時本店找不到自己的列、會被當成「沒連打卡」
function paySchedFreeReadBad_(st) {
  if (Object.keys(PAY_CLOCK_MISSING).length) return true;
  const home = 'nolink|' + payStore(st || '');
  return Object.keys(PAY_SF_READ_BAD).some(function (k) { return k !== home; });
}
/** 鎖月：從「班表查不到」名單拿掉鎖定前重算認定沒有出勤資料的人。free＝{ 工號: true }（同一工號有一列不放行就不放行）；沒有＝照舊。 */
function paySchedFreeSkip_(miss, free) {
  if (!free || !miss || !miss.length) return miss;
  return miss.filter(function (x) { return free[String(x.emp_id).trim()] !== true; });
}

/** 鎖定前檢查：本店在職同仁本月到昨天為止，有成功的打卡（status=ok）、approved 分頁卻沒有核定紀錄的日子（Eason 2026-11-10：沒核定就不能鎖）。
 *  日別＝上班卡那天（跨夜班的下班卡歸上班那天，沿用 pairShifts）；只有下班卡沒上班卡的（忘打上班）歸下班那天。回 [{emp_id, name, date}]，依日期、工號。 */
function payUnapprovedAll_(ym, st) {
  st = payStore(st);
  if (!payHasClock(st)) return [];
  const until = payYesterday_();
  const prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();
  const byClock = {};
  payRead('master').forEach(function (m) {
    if (String(m.active).toLowerCase() !== 'true' || payStore(m.store) !== st) return;
    const id = String(m.emp_id).trim();
    byClock[id] = m;
    if (prefix && id.indexOf(prefix) === 0 && id.length > prefix.length) byClock[id.slice(prefix.length)] = m;
  });
  const events = payClockRead(st, 'events').map(function (e) { return Object.assign({}, e, { ts: normCellTs(e.ts) }); });
  const approvedMap = buildLatestApprovedMap(payClockRead(st, 'approved'));
  const seen = {}, out = [];
  function mark(e) {
    const clockId = String(e.emp_id).trim(), m = byClock[clockId], d = tsDateStr(e.ts);
    if (!m || d.slice(0, 7) !== ym || d > until || seen[clockId + '|' + d]) return;
    if (payEmpDates_(m, ym).indexOf(d) < 0) return;
    seen[clockId + '|' + d] = true;
    if (approvedMap[d] && approvedMap[d][String(e.emp_id)]) return;
    out.push({ emp_id: String(m.emp_id), name: String(m.name || ''), date: d });
  }
  events.forEach(function (e) { if (String(e.status) === 'ok' && e.type === 'in') mark(e); });
  pairShifts(events).unmatchedOuts.forEach(mark);
  return out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.emp_id < b.emp_id ? -1 : a.emp_id > b.emp_id ? 1 : 0); });
}

/* ═══════════════════ 跨帳號重複出差／請假（2026-11-23 主管定案；設計 _brain_out/dup-trip-leave/design.md 方案 A，第一階段）═══════════════════
 * 同一個人（打卡對照 payroll_xmap 裡 confirmed 的列，跟跨店支援自動帶入同一份）同一天有兩張已核准、沒作廢的出差／請假單（補休也算），
 * 而且時段重疊（任一張只填時數＝整天；跨夜照 Requests.gs reqOverlap_ 的 B29；剛好接在一起不算）→ 偵測出來。
 * 鎖月只擋「會讓薪資重複的」三種（主管定案 A）：
 *   ① 兩個帳號都是出差，兩邊時數都進這次計薪（本店帳號，或 paySupportAutoCore_ 會帶入時數的同單位支援帳號：confirmed、不是 not_support／dup_pay）；
 *   ② 一張出差、一張請假，請假那張在計薪那家店（本店帳號）；
 *   ③ 同一個帳號裡兩張重疊的已核准單。
 * 其他重複（例：支援店的假不扣薪、跨單位出差）只在計算結果提醒、不擋。
 * 金額算法一律不動：這裡只偵測，結果放進草稿 ot_info.dup_xacct，handlePayrollFinalize 照它擋（同 ot_form_missing 的做法）。
 * 開關 PAY_DUP_XACCT_FROM（保護性檢查）：ym ≥ 這個月份才偵測、才擋；要退回＝改成很後面的月份（例 '9999-12'），薪資後端換版。
 *   填錯值（不是 YYYY-MM）＝照上線月份 2026-11 維持擋，不會因為打錯字就默默不擋。關著時 handlePayrollCalc／finalize 跟改版前逐位元組相同、不多讀任何分頁。
 * 第二階段（主管核准時擋，mala-store-ops）重用：payDupOverlap_、payDupXacctCore_ 是純函式（不碰試算表、不用 Apps Script API），
 *   mala-store-ops server/dup-xacct.js 是同義移植；兩邊共用案例檔 tests/fixtures/dup-xacct-cases-v1.json（兩份必須逐字相同）。 */
var PAY_DUP_XACCT_FROM = '2026-11';
var PAY_DUP_XACCT_DEFAULT_ = '2026-11';
function payDupXacctOn_(ym) {
  let f = String(PAY_DUP_XACCT_FROM == null ? '' : PAY_DUP_XACCT_FROM).trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(f)) f = PAY_DUP_XACCT_DEFAULT_;   // 填錯值＝維持擋
  ym = String(ym == null ? '' : ym);
  return /^\d{4}-\d{2}$/.test(ym) && ym >= f;
}
function payDupMin_(hm) { const m = /^(\d{2}):(\d{2})$/.exec(String(hm == null ? '' : hm)); return m ? (+m[1]) * 60 + (+m[2]) : null; }
/** 兩張單的時段有沒有重疊。任一張沒有完整起訖（只填時數）＝整天，一定重疊（同 Requests.gs reqSameThing_ 口徑）；
 *  end ≤ start＝跨夜到隔天；另一段寫凌晨時間也當同一個凌晨比（同 reqOverlap_ B29）；剛好接在一起（12:00 接 12:00）不算。 */
function payDupOverlap_(a, b) {
  let s1 = payDupMin_(a && a.start), e1 = payDupMin_(a && a.end), s2 = payDupMin_(b && b.start), e2 = payDupMin_(b && b.end);
  if (s1 === null || e1 === null || s2 === null || e2 === null) return true;
  if (e1 <= s1) e1 += 1440;
  if (e2 <= s2) e2 += 1440;
  return (s1 < e2 && s2 < e1) || (s1 < e2 + 1440 && s2 + 1440 < e1) || (s1 + 1440 < e2 && s2 < e1 + 1440);
}
var PAY_DUP_ROLE_ORDER_ = { home: 0, pay: 1, remind: 2 };
/* ②「請假在計薪那家店＋另一帳號出差」：true＝出差那張不論在哪個帳號都擋（照主管定案 A 字面，現行）；
   false＝出差那個帳號的時數不進這次計薪（跨單位、not_support…）時只提醒。主管 2026-11-23 定案維持 true；要改只動這一行（mala-store-ops server/dup-xacct.js 同名常數一起改）。 */
var PAY_DUP_R2_ANY_TRIP_ = true;
/**
 * 純函式。accts：[{ key, store, store_name, acct, role, rows:[{ id, kind, status, date, leave_type, start, end, hours, voided_at, mirror_src }] }]
 *   key＝打卡表＋帳號（共用同一份打卡表的門市給同一個 key）；role：home＝計薪那家店的帳號、pay＝時數會帶進這次計薪的支援帳號、remind＝其他。
 *   rows 的 date＝'YYYY-MM-DD'、start／end＝'HH:MM' 或空白（呼叫端先正規化）。
 * opt：{ ym?（只看這個月）, statuses?（預設 ['approved']；第二階段核准當下可帶 ['approved','pending']） }
 * 回 [{ date, kind:'trip'|'leave'|'mixed', cats, pay, approved, a, b }]，依日期、帳號（本店→帶入→其他）排序；
 *   cats：'a'＝兩個帳號、'b'＝同一帳號同類、'c'＝一張出差一張請假（'a' 可以同時是 'c'）；pay＝會讓薪資重複（①②③，鎖月擋）。
 */
function payDupXacctCore_(accts, opt) {
  opt = opt || {};
  const sts = opt.statuses || ['approved'];
  const T = function (v) { return String(v == null ? '' : v).trim(); };
  const items = [], seen = {};
  (accts || []).forEach(function (A) {
    ((A && A.rows) || []).forEach(function (r) {
      const kind = T(r.kind), d = T(r.date).slice(0, 10), st = T(r.status);
      if ((kind !== 'trip' && kind !== 'leave') || sts.indexOf(st) < 0) return;
      if (T(r.voided_at) || T(r.mirror_src)) return;   // 作廢的、總部 Mirror 抄自央廚的列不算
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || (opt.ym && d.slice(0, 7) !== String(opt.ym))) return;
      const uk = T(A.key) + '|' + T(r.id);
      if (T(r.id)) { if (seen[uk]) return; seen[uk] = true; }   // 同一份表同一張單只算一次
      items.push({ A: A, r: r, kind: kind, date: d, st: st });
    });
  });
  const ord = function (x) {
    const o = PAY_DUP_ROLE_ORDER_[T(x.A.role)];
    return [x.date, o == null ? 9 : o, T(x.A.store), T(x.A.acct), T(x.r.start), T(x.r.id)];
  };
  items.sort(function (x, y) {
    const a = ord(x), b = ord(y);
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return 0;
  });
  const side = function (x) {
    const full = payDupMin_(x.r.start) !== null && payDupMin_(x.r.end) !== null, h = Number(x.r.hours);
    return { key: T(x.A.key), store: T(x.A.store), store_name: T(x.A.store_name) || T(x.A.store), acct: T(x.A.acct), role: T(x.A.role), id: T(x.r.id),
             kind: x.kind, type: x.kind === 'trip' ? '出差' : T(x.r.leave_type), start: full ? T(x.r.start) : '', end: full ? T(x.r.end) : '',
             hours: isFinite(h) ? Math.round(h * 100) / 100 : 0, status: x.st };
  };
  const inPay = function (role) { return role === 'home' || role === 'pay'; };
  const out = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length && items[j].date === items[i].date; j++) {
      const x = items[i], y = items[j];
      if (!payDupOverlap_(x.r, y.r)) continue;
      if (payDupUntimedFit_(x, y, items)) continue;   // 同帳號同一天兩張至少一張沒填時段（另一張沒填或有有效時段）、時數合計 ≤ 8：不算重疊（主管 2026-12-01）
      const same = T(x.A.key) === T(y.A.key);
      const cats = same ? [x.kind === y.kind ? 'b' : 'c'] : (x.kind === y.kind ? ['a'] : ['a', 'c']);
      let pay;
      if (same) pay = true;                                                           // ③
      else if (x.kind === 'trip' && y.kind === 'trip') pay = inPay(T(x.A.role)) && inPay(T(y.A.role));   // ①
      else if (x.kind !== y.kind) {                                                    // ②
        const lv = x.kind === 'leave' ? x : y, tr = x.kind === 'leave' ? y : x;
        pay = T(lv.A.role) === 'home' && (PAY_DUP_R2_ANY_TRIP_ || inPay(T(tr.A.role)));
      }
      else pay = false;                                                               // 請假＋請假、不同帳號：只提醒
      out.push({ date: x.date, kind: x.kind === y.kind ? x.kind : 'mixed', cats: cats, pay: pay,
                 approved: x.st === 'approved' && y.st === 'approved', a: side(x), b: side(y) });
    }
  }
  return out;
}
/** 同一個帳號、同一天兩張已核准單都沒填時段時，改看時數合計有沒有超過一天 8 小時（主管 2026-12-01 定案「可以」）：
 *  不超過＝放行（例：出差 7＋補休 1、特休 4＋事假 4）；超過＝照舊擋（例：出差 8＋補休 1）。兩張都有時段的照原本比時段（兩張都有時段的不放行）。
 *  一張沒填時段、另一張有有效時段（開始、結束都是合法時間）也一樣看時數合計（主管 2026-12-01：代開的假沒有時間欄，例：補休 15:00–16:30 1.5＋特休 0.25）。
 *  只影響這支重複單檢查（鎖月擋不擋、薪資頁提醒），不改任何薪資金額。
 *  規則沒講到的一律維持現行（回 false＝照舊當重疊）：
 *   ·「沒填時段」只認原始欄位真的空白（payDupRow_ 的 nospan；沒經 payDupRow_ 的列一律照擋）；填了無效時間（25:00）、只填開始或只填結束的，既不算沒填也不算有時段；
 *   ·兩張都有時段；·這個帳號這一天的單不是剛好兩張（三張以上）；·任一張時數空白、0 或不是數字；
 *   ·兩張不是同一個帳號（跨帳號照原規則）；·同一種（兩張出差，或同一種假別兩張）；·任一張不是已核准（第二階段核准當下也看審核中的單時）。
 *  x、y＝payDupXacctCore_ 的 items 元素 {A, r, kind, date, st}；items＝全部（數同帳號同一天有幾張）。 */
function payDupUntimedFit_(x, y, items) {
  const T = function (v) { return String(v == null ? '' : v).trim(); };
  if (T(x.A.key) !== T(y.A.key) || x.date !== y.date) return false;
  if (x.st !== 'approved' || y.st !== 'approved') return false;
  // 原始欄位真的空白才算「沒填時段」（payDupRow_；填了無效時間如 25:00 照舊擋）
  const untimed = function (r) { return r.nospan === true && !T(r.start) && !T(r.end); };
  const timed = function (r) { return payDupMin_(r.start) !== null && payDupMin_(r.end) !== null; };   // 開始、結束都是合法 HH:MM
  const ux = untimed(x.r), uy = untimed(y.r);
  if (!((ux && uy) || (ux && timed(y.r)) || (uy && timed(x.r)))) return false;
  const tx = x.kind === 'trip' ? '出差' : T(x.r.leave_type), ty = y.kind === 'trip' ? '出差' : T(y.r.leave_type);
  if (!tx || !ty || tx === ty) return false;
  const hx = Number(x.r.hours), hy = Number(y.r.hours);
  if (!(isFinite(hx) && hx > 0 && isFinite(hy) && hy > 0)) return false;
  let n = 0;
  (items || []).forEach(function (i) { if (T(i.A.key) === T(x.A.key) && i.date === x.date) n++; });
  if (n !== 2) return false;
  return hx + hy <= 8 + 1e-9;   // 不先捨入：任何超過 8 的都擋（例 7＋1.004）；1e-9 只吸收浮點誤差（外部審查第五輪）
}
/** 'HH:MM'（容忍 Sheets 轉成 Date、'9:00'）；不合法回 ''（同 Requests.gs reqHm_） */
function payDupHm_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, 'Asia/Taipei', 'HH:mm');
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v).trim());
  if (!m) return '';
  const h = +m[1], mi = +m[2];
  return (h <= 23 && mi <= 59) ? ('0' + h).slice(-2) + ':' + m[2] : '';
}
/** requests 分頁一列 → payDupXacctCore_ 吃的形狀 */
function payDupRow_(r) {
  const S = function (v) { return String(v == null ? '' : v).trim(); };
  return { id: S(r.id), emp_id: S(r.emp_id), kind: S(r.kind), status: S(r.status), date: normCellDate(r.date), leave_type: S(r.leave_type),
           start: payDupHm_(r.start), end: payDupHm_(r.end), hours: payNum(r.hours),
           voided_at: (r.voided_at === null || r.voided_at === undefined || r.voided_at === '') ? '' : S(normCellTs(r.voided_at)), mirror_src: S(r.mirror_src),
           nospan: S(r.start) === '' && S(r.end) === '' };   // 原始開始／結束欄都真的空白（填了但無效的不算；payDupUntimedFit_ 用，外部審查第五輪）
}
function payDupMd_(d) { return (+String(d).slice(5, 7)) + '/' + (+String(d).slice(8, 10)); }
function payDupSpan_(s) { return (s.start && s.end ? s.start + '–' + s.end + ' ' : '整天 ') + payR2(payNum(s.hours)) + ' 小時'; }
/** 一筆重複的白話（會計看）。code＝管理系統員工代號（打卡對照的 emp_no；沒有對照用薪資主檔工號）。
 *  pay（鎖月擋）：「11/5 DZY010 出差：總部（HQ-03）整天 8 小時＋墨竹亭光復（MZTGF01）整天 8 小時」（design.md 草稿）。
 *  只提醒、出差＋支援店的假：design.md 草稿原句。其他只提醒的：同一個句型的延伸（待主管看過，見 PR 說明「待預覽文字」）。 */
function payDupXacctLine_(x, code) {
  const a = x.a, b = x.b, md = payDupMd_(x.date);
  if (x.pay) {
    const one = a.type === b.type;
    const sideTxt = function (s) { return s.store_name + '（' + s.acct + '）' + (one ? '' : s.type + ' ') + payDupSpan_(s); };
    return md + ' ' + code + ' ' + (one ? a.type : a.type + '＋' + b.type) + '：' + sideTxt(a) + '＋' + sideTxt(b);
  }
  if (x.kind === 'mixed') {
    const L = a.kind === 'leave' ? a : b, T = a.kind === 'leave' ? b : a;
    return '提醒：' + md + ' ' + L.store_name + '帳號（' + L.acct + '）登記了' + L.type + ' ' + payR2(payNum(L.hours)) + ' 小時，跟' + T.store_name + '的出差時段重疊。支援店的假不會扣薪，請確認是不是重複申請。';
  }
  return '提醒：' + md + ' ' + b.store_name + '帳號（' + b.acct + '）登記了' + b.type + ' ' + payDupSpan_(b) + '，跟' + a.store_name + '帳號（' + a.acct + '）的' + a.type + '時段重疊，請確認是不是重複申請。';
}
/** 存進草稿 ot_info.dup_xacct 的一筆（只留畫面與鎖月要用的欄位） */
function payDupXacctSlim_(x, code) {
  const s = function (v) { return { store: v.store, acct: v.acct, kind: v.kind, type: v.type, start: v.start, end: v.end, hours: v.hours }; };
  return { date: x.date, pay: !!x.pay, cats: x.cats, line: payDupXacctLine_(x, code), a: s(x.a), b: s(x.b) };
}
/**
 * 這次計薪每位同仁的跨帳號重複（handlePayrollCalc 用）。開關沒開回 null、什麼都不讀。
 * master＝這次計薪名單；XSUP＝paySupportAuto_ 的結果：支援帳號在 XSUP.byEmp[工號].stores 裡（同一份打卡表）＝時數會帶進這次計薪（role pay），
 *   跟引擎同一個判斷；跨單位、not_support、dup_pay、dup_acct、沒有 XSUP（2026-11 以前）＝remind。
 * 本店帳號＝薪資主檔工號（原樣、去掉 emp_prefix，同 payUnapprovedAll_）＋打卡對照裡同一份打卡表的帳號。對照沒確認、acct_only 的列不算同一人。
 * 回 { 工號: [payDupXacctSlim_…] }，沒有重複的人不列。讀不到分頁會丟例外（呼叫端接住、改成擋鎖定）。
 */
/** 這位同仁這次計薪實際採用的支援列裡，有沒有手填（不是自動帶入）且時數 > 0 的跨店支援（任何一家店）。0、空白＝當沒有。 */
function payDupHasManualSup_(support) {
  return (Array.isArray(support) ? support : []).some(function (x) { return x && typeof x === 'object' && !payXsupIsAuto_(x) && payNum(x.hours) > 0; });
}
function payDupXacctStore_(ym, st, master, XSUP, supBy) {
  if (!payDupXacctOn_(ym)) return null;
  const storeBy = payXsupStoreBy_(payRead('store'));
  const home = payXsupCode_(st), homeKey = payXsupClockKey_(home, storeBy);
  /* 對照表讀不到＝丟例外（呼叫端改成 dup_xacct_check_failed 擋鎖定）：不可以當空表、只剩本店帳號被檢查（驗收 2026-11-23 第 2 項）。 */
  const xmap = payRead('xmap') || [];
  /* 認人口徑跟跨店支援自動帶入（引擎）共用同一支：payXsupPayRows_（排除 acct_only）＋payXsupConfirmed_（state 空白也算 confirmed、大小寫不同不算）。
     打卡端 AttDigest.gs（行政群清單）嚴格要 confirmed，state 空白的帳號兩邊會不一樣（見 PR 說明已知差異）。
     不看 pay_store（驗收第 1 項）：對照表的計薪店跟薪資主檔不一致（例：主檔 MZTHQ、對照寫 HQ，三個總部代號 HQ／MZTHQ／SSLHQ 共用總部打卡表）時，
     照樣用「本店打卡表裡的帳號＝這位主檔同仁」把整組認進來。哪個帳號的時數進這次計薪仍照引擎（XSUP）判斷，所以不會多擋也不會少擋：
     pay_store 不一致時引擎沒有帶入支援時數，① 只提醒；② ③ 照擋。 */
  const groups = {};
  payXsupPayRows_(xmap).forEach(function (r) {
    if (!payXsupConfirmed_(r)) return;
    (groups[String(r.emp_no)] = groups[String(r.emp_no)] || []).push(r);
  });
  const isHomeAcct = function (code) { const k = payXsupClockKey_(code, storeBy); return homeKey ? k === homeKey : payXsupCode_(code) === home; };
  const prefix = String((storeBy[home] || {}).emp_prefix || '').trim();
  const reqCache = {};
  const reqOf = function (code) {   // 同一份打卡表只整理一次（payClockRead 本身也有請求內快取）
    const k = payXsupClockKey_(code, storeBy) || payXsupCode_(code);
    if (!reqCache[k]) reqCache[k] = (payClockRead(code, 'requests') || []).map(payDupRow_);
    return reqCache[k];
  };
  const nameOf = function (code) { return String((storeBy[payXsupCode_(code)] || {}).name || code); };
  const out = {};
  let homeAppr = null;   // 本店 approved（同 payCollect 的讀法），Mirror 那條路才用
  (master || []).forEach(function (e) {
    const raw = String(e.emp_id == null ? '' : e.emp_id).trim(), mid = payXsupId_(raw);
    if (!mid) return;
    const homeIds = {};
    homeIds[mid] = true;
    if (prefix && raw.indexOf(prefix) === 0 && raw.length > prefix.length) homeIds[payXsupId_(raw.slice(prefix.length))] = true;
    let no = '', rows = [];
    Object.keys(groups).some(function (k) {
      if (!groups[k].some(function (r) { return isHomeAcct(r.acct_store) && homeIds[payXsupId_(r.emp_id)]; })) return false;
      no = k; rows = groups[k]; return true;
    });
    const hx = rows.filter(function (r) { return isHomeAcct(r.acct_store); });
    hx.forEach(function (r) { homeIds[payXsupId_(r.emp_id)] = true; });
    const hStore = hx.length ? payXsupCode_(hx[0].acct_store) : home;
    const accts = [{ key: (homeKey || home) + '|home', store: hStore, store_name: nameOf(hStore), acct: hx.length ? String(hx[0].emp_id).trim() : raw, role: 'home',
                     rows: reqOf(home).filter(function (q) { return homeIds[payXsupId_(q.emp_id)]; }) }];
    const entry = XSUP && XSUP.byEmp ? XSUP.byEmp[raw] : null;
    /* 支援帳號的時數「實際有沒有進這次計薪」看引擎結果，兩條路：
       ①跨店支援自動帶入：在 XSUP.byEmp[工號].stores（同單位、非 not_support／dup_pay／dup_acct；pay_store 不一致時引擎沒帶入＝不在這裡）；
       ②總部 Mirror：央廚帳號的核定被抄進本店打卡表（mirror_src），payCollect 讀本店 approved（buildLatestApprovedMap）時就算進本店時數（not_support 的人也一樣）。
       手填的跨店支援時數沒有日期、也不知道是哪個帳號，對不回來 → 下面「保守擋」（主管 2026-11-23 定案）。 */
    const mirrored = function (S, ck) {
      if (!homeAppr) homeAppr = buildLatestApprovedMap(payClockRead(home, 'approved') || []);
      return Object.keys(homeAppr).some(function (d) {
        if (String(d).slice(0, 7) !== ym) return false;
        return Object.keys(homeAppr[d]).some(function (id) {
          const rec = homeAppr[d][id], m = payXsupCode_(rec && rec.mirror_src);
          return !!m && homeIds[payXsupId_(id)] && (m === S || payXsupClockKey_(m, storeBy) === ck) && payNum(rec.approved_hours) > 0;
        });
      });
    };
    const seenK = {};
    rows.forEach(function (r) {
      const S = payXsupCode_(r.acct_store);
      if (isHomeAcct(S)) return;
      const ck = payXsupClockKey_(S, storeBy);
      if (!ck) return;   // 那家店沒有打卡表＝沒有申請單可看
      const eid = payXsupId_(r.emp_id), key = ck + '|' + eid;
      if (seenK[key]) return;
      seenK[key] = true;
      const inPay = (!!entry && (entry.stores || []).some(function (s) {
        return payXsupClockKey_(s.code, storeBy) === ck && (s.acct == null || payXsupId_(s.acct) === eid);
      })) || mirrored(S, ck);
      accts.push({ key: key, store: S, store_name: nameOf(S), acct: String(r.emp_id).trim(), role: inPay ? 'pay' : 'remind',
                   rows: reqOf(S).filter(function (q) { return payXsupId_(q.emp_id) === eid; }) });
    });
    const list = payDupXacctCore_(accts, { ym: ym });
    /* 主管 2026-11-23 定案（保守擋）：手填的跨店支援時數沒有日期與帳號、對不回是哪一天，所以這個月有手填支援（任何一家店、> 0）時，
       ①「兩個帳號同一天都是出差」原本因為另一帳號時數沒經自動帶入／Mirror 進計薪而只提醒的，改成擋。只限①，其他只提醒的不動。 */
    if (supBy && payDupHasManualSup_(supBy[raw] || supBy[String(e.emp_id)])) list.forEach(function (x) {
      if (!x.pay && x.kind === 'trip' && x.cats.length === 1 && x.cats[0] === 'a') x.pay = true;
    });
    if (!list.length) return;
    const code = no || raw;
    out[raw] = list.map(function (x) { return payDupXacctSlim_(x, code); });
  });
  return out;
}
/** 回應要不要帶 dup_xacct_on（畫面顯示跨帳號重複提醒的唯一依據）：開關開著、而且結果裡真的有 dup_xacct／dup_xacct_err 才帶。
 *  開關關著（草稿留著開著時的舊旗標也一樣）或沒有重複＝不帶，回應跟主線逐字相同。 */
function payDupXacctShow_(ym, results) {
  if (!payDupXacctOn_(ym)) return false;
  return (results || []).some(function (r) {
    let o = r && r.ot_info; if (typeof o === 'string') { try { o = JSON.parse(o || '{}'); } catch (e) { o = {}; } }
    return !!o && ((Array.isArray(o.dup_xacct) && o.dup_xacct.length > 0) || !!o.dup_xacct_err);
  });
}
var PAY_DUP_XACCT_MSG_ = '不能鎖定：下面的同仁同一天在兩個打卡帳號重複申請出差或請假，薪資會重複計算工時。請先請人資作廢多出來的那張、該帳號重新核定，再按「重新計算」後鎖定。';
/** 鎖定前比對（payLockStale_）用：只看會擋鎖定的那幾筆與檢查失敗旗標；草稿與重算都沒有＝回 null（比對字串跟改版前相同） */
function payDupXacctGate_(o) {
  const l = Array.isArray(o && o.dup_xacct) ? o.dup_xacct.filter(function (x) { return x && x.pay; }).map(function (x) { return String(x.line); }) : [];
  if (!l.length && !(o && o.dup_xacct_err)) return null;
  return [l, !!(o && o.dup_xacct_err)];
}

/** 鎖定前檢查（1113 紅燈 a1）：本店 requests 分頁已核准的請假單（kind=leave，含補休）與出差單（kind=trip，對 leave 的「出差」）
 *  vs leave 分頁的假別列，依「姓名＋日期＋假別」兩邊比，只比有沒有（時數不比）。
 *  leave 分頁只有 日期／姓名／假別／時數 四欄、沒有來源欄；寫入的只有值班核定（replaceLeaveRows）與手填，
 *  沒有系統自動產生的列（國定假日、例假不寫 leave），所以不另外排除。
 *  例外：總部鏡像列（payIsMirrorRow_，Mirror.gs 從央廚抄來、多一欄 mirror_src）——正本與假單都在來源店（2026-11-29 修）。
 *    鏡像列改去「各自的來源店（mirror_src）的 requests」找已核准的單：同一個姓名＋日期＋假別有幾家來源，每一家都要有；任何一家沒有＝照樣列「請假登記有、請假單沒有」（不會兩邊都不查）。
 *    本店沒有鏡像列時不讀任何別店的表，結果與改之前逐字相同。
 *  只看本店薪資主檔上的人（依姓名）；審核中、退回、作廢的單不算。回 [{emp_id, name, date, type, side:'request'|'leave'}]，依日期、姓名、假別。 */
function payLeaveMismatch_(ym, st) {
  st = payStore(st);
  if (!payLeaveMatchOn(ym) || !payHasClock(st)) return [];
  const byName = {};
  payRead('master').forEach(function (m) { if (payStore(m.store) === st) byName[String(m.name || '').trim()] = String(m.emp_id); });
  const has = function (name) { return Object.prototype.hasOwnProperty.call(byName, name); };
  const reqs = {}, leaves = {}, info = {}, mirrorOf = {};   // mirrorOf：有鏡像列登記的 key → 這些鏡像列各自的來源店代號（去重）
  const kzF = payKzFrom_();   // 曠職（2026-11-26）：生效日起認定的曠職沒有假單，不算「登記有、單沒有」；開關關＝照舊
  payClockRead(st, 'requests').forEach(function (r) {
    if (String(r.status) !== 'approved' || (r.kind !== 'leave' && r.kind !== 'trip')) return;
    const date = normCellDate(r.date), name = String(r.name || '').trim();
    const type = r.kind === 'trip' ? '出差' : String(r.leave_type || '').trim();
    if (date.slice(0, 7) !== ym || !type || !has(name)) return;
    const k = name + '|' + date + '|' + type; reqs[k] = true; info[k] = { name: name, date: date, type: type };
  });
  payClockRead(st, 'leave').forEach(function (l) {
    const date = normCellDate(l['日期']), name = String(l['姓名'] || '').trim(), type = String(l['假別'] || '').trim();
    if (date.slice(0, 7) !== ym || !type || !has(name)) return;
    if (kzF && type === PAY_KZ_NAME && date >= kzF) return;
    const k = name + '|' + date + '|' + type;
    if (payIsMirrorRow_(l)) { const src = payStore(String(l.mirror_src).trim()), ms = (mirrorOf[k] = mirrorOf[k] || []); if (ms.indexOf(src) < 0) ms.push(src); info[k] = info[k] || { name: name, date: date, type: type }; return; }
    leaves[k] = true; info[k] = { name: name, date: date, type: type };
  });
  const srcReqs = {};   // 來源店 → 已核准請假／出差單的 key（用到才讀）
  const srcHas = function (src, k) {
    if (!(src in srcReqs)) {
      const m = {};
      payClockRead(src, 'requests').forEach(function (r) {
        if (String(r.status) !== 'approved' || (r.kind !== 'leave' && r.kind !== 'trip')) return;
        const date = normCellDate(r.date), type = r.kind === 'trip' ? '出差' : String(r.leave_type || '').trim();
        if (date.slice(0, 7) === ym && type) m[String(r.name || '').trim() + '|' + date + '|' + type] = true;
      });
      srcReqs[src] = m;
    }
    return !!srcReqs[src][k];
  };
  const out = [];
  Object.keys(info).forEach(function (k) {
    if (reqs[k] && (leaves[k] || k in mirrorOf)) return;
    if (!reqs[k] && !leaves[k] && (k in mirrorOf) && mirrorOf[k].every(function (src) { return srcHas(src, k); })) return;   // 只有鏡像列：每一筆的來源店都有已核准的單（跟列的順序無關）
    const x = info[k];
    out.push({ emp_id: byName[x.name], name: x.name, date: x.date, type: x.type, side: reqs[k] ? 'request' : 'leave' });
  });
  return out.sort(function (a, b) { return a.date.localeCompare(b.date) || a.name.localeCompare(b.name) || a.type.localeCompare(b.type); });
}
/** leave_mismatch 一筆的白話：11/3 代號甲 事假：請假單有、請假登記沒有 */
function payLeaveMismatchLine_(x) {
  return (+x.date.slice(5, 7)) + '/' + (+x.date.slice(8, 10)) + ' ' + x.name + ' ' + x.type + '：' +
    (x.side === 'request' ? '請假單有、請假登記沒有' : '請假登記有、請假單沒有');
}

/* ═══════════════════ 鎖月擋：核定之後又核准的單、還沒重新核定（2026-12-10）BEGIN ═══════════════════
 * 依據：跨店出差重疊三項補強 design.md 第 1 節第 3 項「鎖月擋（金額保護）」、第 2 節 3a／3c／2e、第 4 節鎖月訊息；
 *       主管 2026-12-10「開工，都照推薦」（題 1A：標紅要重核＋鎖月擋；題 6：從 2026-12 薪資起擋，11 月不回溯）。
 * 為什麼要擋（不擋金額會錯）：
 *   R1 同一帳號同一天：主管核定之後才核准的加班單，加班時段沒有整段落在目前核定時段裡 → 加班費只看逐日核定時數（payOtDailySum 用 day_h），
 *      加班單不進時數；payOtFormCheck_ 只抓「單不夠」，多出來的單不擋 → 不重核＝少發。
 *   R3 同一人、不同打卡帳號：別的帳號已核准、有起訖的出差／請假單，跟這個帳號這天目前核定時段重疊（不管誰先誰後）
 *      → 同一段時間兩邊各算一次（payCollect 逐店 hours += approved_hours；跨店合計 comb 超過 8 的部分給加班；有薪假＋上班重複發）。
 *   R2（同店請假／出差單沒進請假登記）已由 payLeaveMismatch_ 擋，這裡不重做。
 * 認人：薪資「打卡帳號對照」payroll_xmap 同一 emp_no（confirmed、不是 acct_only），跟 #226 payDupXacctStore_／跨店支援自動帶入用同一組函式
 *   （payXsupPayRows_、payXsupConfirmed_、payXsupClockKey_、payXsupId_），不用姓名。對照不到的人只看本店帳號（R1 照擋、R3 無從比對＝不擋）。
 * 起算月份＝程式常數 PAY_REDO_FROM（保護性）：不是 YYYY-MM 的值照 2026-12 維持擋。光復指令碼屬性已滿 50 個，不新增屬性；
 *   緊急關閉＝管理動作 redo_lock_bypass_set（只切 PAY_REDO_BYPASS 這一鍵；恰為 '1' 才跳過檢查，其他值、讀不到一律照擋）。
 * 不寫任何表、不改任何金額；只在鎖定（不是解鎖）時跑。讀不到某家店的表＝丟例外，呼叫端改成 redo_check_failed 擋鎖定（不當成沒有）。
 * 跟營運系統 server/duty-redo.js 同一份規則，用契約測資 tests/fixtures/redo-contract.json（payRedoCore_ 的輸入輸出）對照。 */
var PAY_REDO_FROM = '2026-12';
var PAY_REDO_DEFAULT_ = '2026-12';
var PAY_REDO_BYPASS_PROP_ = 'PAY_REDO_BYPASS';
function payRedoOn_(ym) {
  let f = String(PAY_REDO_FROM == null ? '' : PAY_REDO_FROM).trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(f)) f = PAY_REDO_DEFAULT_;   // 填錯值＝維持擋
  ym = String(ym == null ? '' : ym);
  return /^\d{4}-\d{2}$/.test(ym) && ym >= f;
}
/** 緊急關閉：指令碼屬性 PAY_REDO_BYPASS 恰為 '1' 才跳過；沒設、其他值、讀屬性丟例外＝照擋（保護性） */
function payRedoBypassed_() {
  try { return PropertiesService.getScriptProperties().getProperty(PAY_REDO_BYPASS_PROP_) === '1'; }
  catch (e) { return false; }
}
/** 'HH:MM' 起訖 → [開始分, 結束分]（結束 ≤ 開始＝跨夜到隔天）；任一不合法回 null */
function payRedoSpan_(start, end) {
  const s = payDupMin_(start), e = payDupMin_(end);
  if (s === null || e === null) return null;
  return [s, e <= s ? e + 1440 : e];
}
/** 核定時段字串 'HH:MM-HH:MM,HH:MM-HH:MM' → [[開始分, 結束分]…]（同 Code.gs parsePeriodsStr 的切法）；看不懂的那段不放進去（R1 當沒蓋住、R3 不比） */
function payRedoPeriods_(s) {
  const out = [];
  String(s == null ? '' : s).split(',').forEach(function (part) {
    part = part.trim();
    if (!part) return;
    const kv = part.split('-'), sp = kv.length === 2 ? payRedoSpan_(kv[0].trim(), kv[1].trim()) : null;
    if (sp) out.push(sp);
  });
  return out;
}
/** [a,b] 有沒有被 list 的聯集整段蓋住 */
function payRedoCovered_(a, b, list) {
  const L = list.slice().sort(function (x, y) { return x[0] - y[0]; });
  let cur = a;
  for (let i = 0; i < L.length && cur < b; i++) {
    if (L[i][0] > cur) break;
    if (L[i][1] > cur) cur = L[i][1];
  }
  return cur >= b;
}
function payRedoDayN_(d) { return Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000); }
function payRedoMs_(v) { const t = Date.parse(String(v == null ? '' : v).trim()); return isFinite(t) ? t : null; }
/**
 * 純函式（不碰試算表；只用 Code.gs 的 lateLeadApprAtMap_）。一位同仁的全部打卡帳號 → 要重核的日子。
 * accts：[{ key, store, store_name, acct, approved:[{emp_id, date, periods, entered_at, manager_name, mirror_src}],
 *          requests:[{id, emp_id, kind, status, date, start, end, hours, leave_type, decided_at, voided_at, mirror_src}] }]
 *   key＝打卡表＋帳號（不同 key＝不同打卡帳號，R3 只比不同 key）；date＝'YYYY-MM-DD'；start／end／periods＝'HH:MM'；時間戳＝ISO（+08:00）。
 * opt：{ ym }＝只標這個月的日子（核定那天）；請假／出差單可以在前一天或隔天（跨夜）。
 * 回 [{ rule:'R1'|'R3', date, key, store, store_name, acct, req_key, req_store, req_store_name, req_acct, req_id, kind, type, start, end, hours }]，
 *   依日期、核定帳號（輸入順序）、規則（R1 先）、單的帳號、開始時間、單號排序。規則：
 *   目前核定＝那天 entered_at 最晚的一列（同 buildLatestApprovedMap：一樣晚（同一秒）取後面那列＝輸入順序在後，系統重算列也算）；
 *   同一個帳號的核定列與單用 payXsupId_ 比員編（去頭尾空白、純數字去前導零：'01' 跟 1 是同一人）。
 *   主管核定時間＝排除 manager_name 結尾「（系統重算）」的最晚 entered_at（Code.gs lateLeadApprAtMap_）。
 *   總部鏡像列（mirror_src 有值，核定與單都是）一律不看：正本在來源店，來源店帳號在對照裡就會被檢查。
 *   R1：已核准、沒作廢的加班單，decided_at 晚於主管核定時間，而且單的時段沒有整段落在目前核定時段（聯集）裡；
 *       跨夜：單的時段也照隔天凌晨比一次，有一種蓋得住就算蓋住。單沒填完整起訖＝無法確認、照擋；時段看不懂的核定段不算蓋住。
 *       那天沒有核定列、讀不到 decided_at 或主管核定時間＝不標（無從判斷先後）。
 *   R3：別的打卡帳號（key 不同）已核准、沒作廢、起訖完整的出差或請假單，跟這個帳號這天目前核定時段在絕對時間上重疊（剛好相接不算；
 *       單在前一天或隔天也比，跨夜照結束 ≤ 開始＝隔天）。只填時數、整天沒時段的單不標（只顯示）。
 */
function payRedoCore_(accts, opt) {
  opt = opt || {};
  const T = function (v) { return String(v == null ? '' : v).trim(); };
  const ym = T(opt.ym);
  const isDay = function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d); };
  const inYm = function (d) { return isDay(d) && (!ym || d.slice(0, 7) === ym); };
  const okReq = function (r) { return T(r.status) === 'approved' && !T(r.voided_at) && !T(r.mirror_src) && isDay(T(r.date).slice(0, 10)); };
  const AC = (accts || []).map(function (A, ai) {
    const ap = ((A && A.approved) || []).filter(function (r) { return !T(r.mirror_src); });
    const latest = {};
    ap.forEach(function (r) {
      const d = T(r.date).slice(0, 10), k = d + '|' + payXsupId_(r.emp_id), ex = latest[k];
      if (!ex || T(r.entered_at) >= T(ex.entered_at)) latest[k] = r;
    });
    const mgrAt = lateLeadApprAtMap_(ap.map(function (r) { return { date: T(r.date).slice(0, 10), emp_id: payXsupId_(r.emp_id), entered_at: T(r.entered_at), manager_name: T(r.manager_name) }; }));
    return { A: A, i: ai, key: T(A && A.key), latest: latest, mgrAt: mgrAt, reqs: ((A && A.requests) || []).filter(okReq) };
  });
  const side = function (X) { return { key: X.key, store: T(X.A.store), store_name: T(X.A.store_name) || T(X.A.store), acct: T(X.A.acct) }; };
  const out = [], seen = {};
  const push = function (rule, d, B, X, q) {
    const k = [rule, d, B.key, X.key, T(q.id), T(q.date), T(q.start), T(q.end)].join('|');
    if (seen[k]) return;
    seen[k] = true;
    const b = side(B), x = side(X), h = Number(q.hours), kind = T(q.kind), full = !!payRedoSpan_(q.start, q.end);
    out.push({ rule: rule, date: d, key: b.key, store: b.store, store_name: b.store_name, acct: b.acct,
               req_key: x.key, req_store: x.store, req_store_name: x.store_name, req_acct: x.acct, req_id: T(q.id), kind: kind,
               type: kind === 'trip' ? '出差' : kind === 'ot' ? '加班' : T(q.leave_type), start: full ? T(q.start) : '', end: full ? T(q.end) : '',
               hours: isFinite(h) ? Math.round(h * 100) / 100 : 0, _o: [d, B.i, rule === 'R1' ? 0 : 1, X.i, T(q.start), T(q.id)] });
  };
  AC.forEach(function (B) {
    B.reqs.forEach(function (q) {   // R1
      if (T(q.kind) !== 'ot') return;
      const d = T(q.date).slice(0, 10), k = d + '|' + payXsupId_(q.emp_id);
      if (!inYm(d) || !B.latest[k]) return;
      const dec = payRedoMs_(q.decided_at), mgr = payRedoMs_(B.mgrAt[k]);
      if (dec === null || mgr === null || !(dec > mgr)) return;
      const sp = payRedoSpan_(q.start, q.end), P = payRedoPeriods_(B.latest[k].periods);
      if (sp && (payRedoCovered_(sp[0], sp[1], P) || payRedoCovered_(sp[0] + 1440, sp[1] + 1440, P))) return;
      push('R1', d, B, B, q);
    });
    Object.keys(B.latest).forEach(function (k) {   // R3
      const d = k.slice(0, 10);
      if (!inYm(d)) return;
      const P = payRedoPeriods_(B.latest[k].periods);
      if (!P.length) return;
      const dn = payRedoDayN_(d);
      AC.forEach(function (X) {
        if (X.key === B.key) return;
        X.reqs.forEach(function (q) {
          const kind = T(q.kind);
          if (kind !== 'trip' && kind !== 'leave') return;
          const off = (payRedoDayN_(T(q.date).slice(0, 10)) - dn) * 1440;
          if (Math.abs(off) > 1440) return;
          const sp = payRedoSpan_(q.start, q.end);
          if (!sp) return;
          const a = sp[0] + off, b = sp[1] + off;
          if (P.some(function (p) { return a < p[1] && p[0] < b; })) push('R3', d, B, X, q);
        });
      });
    });
  });
  out.sort(function (x, y) {
    for (let i = 0; i < x._o.length; i++) if (x._o[i] !== y._o[i]) return x._o[i] < y._o[i] ? -1 : 1;
    return 0;
  });
  out.forEach(function (x) { delete x._o; });
  return out;
}
/** 申請單一列 → payRedoCore_ 吃的形狀（沿用 #226 payDupRow_ 的正規化，多帶 decided_at；emp_id 過 payXsupId_） */
function payRedoReqRow_(r) {
  const o = payDupRow_(r);
  o.emp_id = payXsupId_(r.emp_id);
  o.decided_at = (r.decided_at === null || r.decided_at === undefined || r.decided_at === '') ? '' : String(normCellTs(r.decided_at)).trim();
  return o;
}
/** 核定一列 → payRedoCore_ 吃的形狀 */
function payRedoApRow_(r) {
  const S = function (v) { return String(v == null ? '' : v).trim(); };
  return { emp_id: payXsupId_(r.emp_id), date: normCellDate(r.date), periods: S(r.periods),
           entered_at: (r.entered_at === null || r.entered_at === undefined || r.entered_at === '') ? '' : S(normCellTs(r.entered_at)),
           manager_name: S(r.manager_name), mirror_src: S(r.mirror_src) };
}
/**
 * 這次計薪名單（payInRoster_）每位同仁要重核的日子（鎖定前用）。開關沒開、已緊急關閉回 []、什麼都不讀。
 * 只留核定那一邊是「本次計薪實際採計時數」的帳號（見下面 payKey 的說明）；其他帳號的日子由它自己那家計薪擋。
 * 帳號＝本店帳號（主檔工號原樣與去 emp_prefix，同 payDupXacctStore_）＋打卡對照同一 emp_no 的其他帳號（認人口徑跟 payDupXacctStore_ 逐行相同）。
 * 回 [{ emp_id, name, code, list:[payRedoCore_…] }]，沒有的人不列。讀不到對照表或某家店的打卡表＝丟例外（呼叫端擋鎖定）。
 */
function payRedoDays_(ym, st) {
  st = payStore(st);
  if (!payRedoOn_(ym) || payRedoBypassed_()) return [];
  const storeBy = payXsupStoreBy_(payRead('store'));
  const home = payXsupCode_(st), homeKey = payXsupClockKey_(home, storeBy);
  const xmap = payRead('xmap') || [];
  const groups = {};
  payXsupPayRows_(xmap).forEach(function (r) {
    if (!payXsupConfirmed_(r)) return;
    (groups[String(r.emp_no)] = groups[String(r.emp_no)] || []).push(r);
  });
  const isHomeAcct = function (code) { const k = payXsupClockKey_(code, storeBy); return homeKey ? k === homeKey : payXsupCode_(code) === home; };
  const prefix = String((storeBy[home] || {}).emp_prefix || '').trim();
  const cache = {};
  const rowsOf = function (code, ck) {   // 同一份打卡表只整理一次；沒有打卡表＝沒有資料（不讀）
    if (!ck) return { ap: [], rq: [] };
    if (!cache[ck]) {
      const read = function (sheet) {   // 試算表開得起來、分頁卻不存在＝讀不到（不當成空表，同補休帳的 payClockMissing_ 口徑）
        const rows = payClockRead(code, sheet) || [];
        if (payClockMissing_(code, sheet)) throw new Error('門市 ' + payXsupCode_(code) + ' 的打卡試算表沒有 ' + sheet + ' 分頁');
        return rows;
      };
      cache[ck] = { ap: read('approved').map(payRedoApRow_), rq: read('requests').map(payRedoReqRow_) };
    }
    return cache[ck];
  };
  const nameOf = function (code) { return String((storeBy[payXsupCode_(code)] || {}).name || code); };
  /* 核定那一邊（要重核的那天）只看「本次計薪實際採計時數」的帳號（Codex 第 1 輪擋項 2）：判斷跟 #226 payDupXacctStore_ 的 role pay 同一套——
     ①跨店支援自動帶入：paySupportAuto_（＝paySupportAutoCore_，計薪本身用的同一支）結果 byEmp[工號].stores 裡有這份打卡表＋帳號（not_support、跨單位、dup_pay、dup_acct 都不在裡面）；
     ②總部鏡像：本店核定有 mirror_src 指到那家、時數 > 0（payCollect 讀本店 approved 時就算進來）；
     ③手填支援（工時列 support 有不是自動帶入、時數 > 0 的列）：沒有日期與帳號 → 手填那家門市（paySupportCode_）同一份打卡表的帳號全部算採計；
       支援欄讀不懂或門市解析不出來 → 保守：其他帳號全部算採計。
     自動帶入結果是 null（生效月之前、不該發生）＝保守：全部算採計。帳號層級，不再縮到「採計的那幾天」：當天核定 0 小時的支援日不在帶入的 days 裡，
     縮到天會漏掉「核定 0、之後才核准加班單」少發的情況。單據那一邊（R3 的出差／請假）仍看這個人的全部帳號：重疊的時數由採計核定那家的計薪擋。 */
  let XSUP = paySupportAuto_(ym, st, true);
  if (XSUP && XSUP.empty && payXsupPayRows_(xmap).length) XSUP = null;   // 自動帶入那邊讀對照表失敗（payXsupData_ 吞掉例外當空表）而這裡讀得到＝不可信，保守：全部算採計
  let homeAppr = null;
  const mirrored = function (homeIds, S, ck) {
    if (!homeAppr) homeAppr = buildLatestApprovedMap(payClockRead(home, 'approved') || []);
    return Object.keys(homeAppr).some(function (d) {
      if (String(d).slice(0, 7) !== ym) return false;
      return Object.keys(homeAppr[d]).some(function (id) {
        const rec = homeAppr[d][id], m = payXsupCode_(rec && rec.mirror_src);
        return !!m && homeIds[payXsupId_(id)] && (m === S || payXsupClockKey_(m, storeBy) === ck) && payNum(rec.approved_hours) > 0;
      });
    });
  };
  let inputs = null;
  /* 手填支援 → 採計哪幾份打卡表（Codex 第 2 輪擋項）：回 true＝保守全部算；否則 { 打卡表識別: true }。
     每一列用計薪同一支 paySupportCode_ 解析門市、換成打卡表識別（payXsupClockKey_）比對；只算不是自動帶入、時數 > 0 的列（同 payDupHasManualSup_）。
     支援欄讀不懂、不是陣列、或有一列解析不出門市 → true（保守，照舊）。 */
  const manualCks = function (raw) {
    if (!inputs) inputs = payRead('input').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === st; });
    const cks = {};
    const all = inputs.filter(function (r) { return String(r.emp_id == null ? '' : r.emp_id).trim() === raw; }).some(function (r) {
      if (r.support === '' || r.support == null) return false;
      let sup;
      try { sup = JSON.parse(r.support); } catch (e) { return true; }   // 讀不懂＝當有（保守）
      if (!Array.isArray(sup)) return true;
      return sup.some(function (x) {
        if (!payDupHasManualSup_([x])) return false;
        const c = paySupportCode_(x, storeBy);
        if (!c) return true;   // 門市讀不懂＝保守全部算
        const k = payXsupClockKey_(c, storeBy);
        if (k) cks[k] = true;
        return false;
      });
    });
    return all ? true : cks;
  };
  const out = [];
  payRead('master').filter(function (m) { return payInRoster_(m, st, ym); }).forEach(function (e) {
    const raw = String(e.emp_id == null ? '' : e.emp_id).trim(), mid = payXsupId_(raw);
    if (!mid) return;
    const homeIds = {};
    homeIds[mid] = true;
    if (prefix && raw.indexOf(prefix) === 0 && raw.length > prefix.length) homeIds[payXsupId_(raw.slice(prefix.length))] = true;
    let no = '', rows = [];
    Object.keys(groups).some(function (k) {
      if (!groups[k].some(function (r) { return isHomeAcct(r.acct_store) && homeIds[payXsupId_(r.emp_id)]; })) return false;
      no = k; rows = groups[k]; return true;
    });
    const hx = rows.filter(function (r) { return isHomeAcct(r.acct_store); });
    hx.forEach(function (r) { homeIds[payXsupId_(r.emp_id)] = true; });
    const hStore = hx.length ? payXsupCode_(hx[0].acct_store) : home;
    const H = rowsOf(home, homeKey);
    const mine = function (q) { return homeIds[q.emp_id] === true; };
    const accts = [{ key: (homeKey || home) + '|home', store: hStore, store_name: nameOf(hStore), acct: hx.length ? String(hx[0].emp_id).trim() : raw,
                     approved: H.ap.filter(mine), requests: H.rq.filter(mine) }];
    const seenK = {}, payKey = {};
    payKey[accts[0].key] = true;   // 本店帳號一定採計
    const entry = XSUP && XSUP.byEmp ? XSUP.byEmp[raw] : null, manual = rows.length > 1 ? manualCks(raw) : {};
    rows.forEach(function (r) {
      const S = payXsupCode_(r.acct_store);
      if (isHomeAcct(S)) return;
      const ck = payXsupClockKey_(S, storeBy);
      if (!ck) return;   // 那家店沒有打卡表＝沒有核定、沒有單可看
      const eid = payXsupId_(r.emp_id), key = ck + '|' + eid;
      if (seenK[key]) return;
      seenK[key] = true;
      const R = rowsOf(S, ck), his = function (q) { return q.emp_id === eid; };
      accts.push({ key: key, store: S, store_name: nameOf(S), acct: String(r.emp_id).trim(), approved: R.ap.filter(his), requests: R.rq.filter(his) });
      if (!XSUP || manual === true || manual[ck] === true || (!!entry && (entry.stores || []).some(function (s) {
        return payXsupClockKey_(s.code, storeBy) === ck && (s.acct == null || payXsupId_(s.acct) === eid);
      })) || mirrored(homeIds, S, ck)) payKey[key] = true;
    });
    const list = payRedoCore_(accts, { ym: ym }).filter(function (x) { return payKey[x.key] === true; });
    if (list.length) out.push({ emp_id: raw, name: String(e.name || ''), code: no || raw, list: list });
  });
  return out;
}
/** 一天一行（同一人、同一個核定帳號、同一天的原因用「；」接）：12/2 代號甲（台中美村：總部出差 15:00–16:00 跟核定重疊） */
function payRedoLines_(days) {
  const by = {}, keys = [];
  (days || []).forEach(function (p) {
    p.list.forEach(function (x) {
      const k = x.date + '|' + p.emp_id + '|' + x.key;
      if (!by[k]) { by[k] = { date: x.date, emp_id: p.emp_id, name: p.name, store_name: x.store_name, why: [] }; keys.push(k); }
      const span = x.start && x.end ? x.start + '–' + x.end : payR2(payNum(x.hours)) + ' 小時（沒填時段）';
      by[k].why.push(x.rule === 'R1' ? '加班單 ' + span + ' 沒算進核定' : x.req_store_name + x.type + ' ' + span + ' 跟核定重疊');
    });
  });
  keys.sort();   // 日期｜工號｜帳號
  return keys.map(function (k) { const x = by[k]; return (+x.date.slice(5, 7)) + '/' + (+x.date.slice(8, 10)) + ' ' + x.name + '（' + x.store_name + '：' + x.why.join('；') + '）'; });
}
/** 鎖定前檢查：有要重核的日子回擋住的回應，沒有回 null。讀不到會丟例外（呼叫端改成 redo_check_failed）。 */
function payRedoLock_(ym, st) {
  const days = payRedoDays_(ym, st);
  if (!days.length) return null;
  const lines = payRedoLines_(days);
  return { ok: false, error: 'redo_days', list: days.map(function (p) { return { emp_id: p.emp_id, name: p.name, code: p.code, list: p.list }; }),
    message: '下面 ' + lines.length + ' 天核定之後又核准了單、還沒重新核定，不能鎖定（請該店主管重新核定那天）：\n' +
      lines.slice(0, 30).join('\n') + (lines.length > 30 ? '\n…共 ' + lines.length + ' 天' : '') };
}
/** 管理動作 redo_lock_bypass_set {admin_key, mode}（2026-12-10）：只切 PAY_REDO_BYPASS 這一個屬性＝緊急關閉上面的鎖月擋。
 *  為什麼是管理動作：光復指令碼屬性滿 50 個，編輯器不能新增（同 payroll_batch_read_set、trip_cover_set 前例）。
 *  mode 只收原字：'on'＝設成 '1'（跳過檢查＝鎖月不擋）、'off'＝刪掉屬性（回到預設：照擋）、'get'＝只讀；其他一律 bad_mode、不寫。
 *  值不能自己指定、夾帶欄位無效（不是通用屬性設定器）。只認總管理金鑰；帶門市範圍（scope 不是 '*'）擋。
 *  ⚠ on 之後屬性變 51 個：編輯器「指令碼屬性」區變唯讀（不能新增也不能改），用完請送 off 刪掉回到 50 個。
 *  回 on／off：{ok, on_before, on_after}；get：{ok, on}。屬性在但不是 '1'（等於照擋）多回 other:true，不回值。讀失敗 read_failed、寫入丟例外 set_failed、寫完讀回來不對 not_applied。 */
function handlePayRedoBypassSet_(body) {
  if (!body || typeof body !== 'object' || typeof checkAdmin !== 'function' || !checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  if (body.scope !== undefined && body.scope !== '*') return { ok: false, error: 'scope_forbidden', detail: '集團功能，限系統管理者' };
  const want = body.mode;
  if (want !== 'on' && want !== 'off' && want !== 'get') return { ok: false, error: 'bad_mode' };
  const KEY = PAY_REDO_BYPASS_PROP_;
  const read = function () { const v = PropertiesService.getScriptProperties().getProperty(KEY); return { on: v === '1', other: v !== null && v !== undefined && v !== '1' }; };
  const tag = function (o, r) { if (r.other) o.other = true; return o; };
  let b;
  try { b = read(); } catch (e) { return { ok: false, error: 'read_failed' }; }
  if (want === 'get') return tag({ ok: true, on: b.on }, b);
  try {
    const P = PropertiesService.getScriptProperties();
    if (want === 'on') P.setProperty(KEY, '1'); else P.deleteProperty(KEY);
  } catch (e) { return { ok: false, error: 'set_failed', on_before: b.on }; }
  let a;
  try { a = read(); } catch (e) { return { ok: false, error: 'not_applied', on_before: b.on }; }
  try { console.log('PAY_REDO_BYPASS set ' + b.on + ' -> ' + a.on); } catch (e) { /* 只是執行紀錄 */ }
  return a.on === (want === 'on') && !a.other ? { ok: true, on_before: b.on, on_after: a.on } : tag({ ok: false, error: 'not_applied', on_before: b.on, on_after: a.on }, a);
}
/* ═══════════════════ 鎖月擋：核定之後又核准的單 END ═══════════════════ */

function handlePayrollCalc(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  payTmMark_('calc.auth');   // 分段計時（PAY_TIMING；沒開＝什麼都不做）。自己單獨被呼叫時＝守門＋驗金鑰；被 payroll_month／鎖定呼叫時≈0
  payTmCnt_('calc_runs', 1);

  const runs = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === payStore(body.store); });
  if (runs.length && String(runs[0].status) === 'final' && !body.force && !body.dry_run) {
    return { ok: false, error: 'locked', message: ym + ' 已鎖定，請先解鎖再重算' };
  }
  // （2026-11-04 夜間 QA）force 只用來跳過「資料有變動」之類的確認，不能無聲解鎖已定案月份（重算會把 status 改回 draft、也不寫稽核）；
  //  要重算先走解鎖（會寫稽核）。
  if (runs.length && String(runs[0].status) === 'final' && body.force && !body.dry_run) {
    return { ok: false, error: 'finalized', message: ym + ' 已定案，請先解鎖（會留稽核）再重算' };
  }

  let holiday = payHolidayRow(ym, payStore(body.store));
  // 節日表改由營運系統發布（PAY_HOL_SOURCE=mini）時不自己同步：缺列就說清楚要去營運系統發布，不當成沒有節日（開關沒開時這一行不成立、照舊）
  //   已經過去的月份：一律不補（主管 2026-11-25 定案），叫人去營運系統發布也補不回來 → 人工到 payroll_holiday 分頁補（docs/holiday-publish/README.md 第 3 節）
  if (!holiday && payHolSource_() === 'mini') return payHolNoRowMsg_(ym, currentYmTaipei());
  //   現行做法（gov）也一樣（主管 2026-11-25「甲，也套用」）：已經過去的月份缺列不同步、不補，直接擋下（同一句話：payHolPastNoRowText_）
  if (!holiday && String(ym) < currentYmTaipei()) return { ok: false, error: 'no_holiday', hol_past: true, message: payHolPastNoRowText_(ym) };
  if (!holiday) {   // 紅字天數改成自動帶入（2026-09-18）：沒有就先依人事行政總處同步該年再找一次
    try { payHolidaySync([Number(ym.slice(0, 4))]); } catch (e) { Logger.log('holiday sync in calc: ' + e); }
    holiday = payHolidayRow(ym, payStore(body.store));
  }
  if (!holiday) return { ok: false, error: 'no_holiday', message: ym + ' 沒有紅字天數（人事行政總處可能還沒公布該年行事曆）' };
  const redChk = payRedDaysCheck_(holiday, ym);   // F17：空白／不是數字 → 擋下請人補，不當 0 天
  if (!redChk.ok) return redChk;
  const redDays = redChk.value;
  payTmMark_('calc.prep');   // 讀 run、紅字天數

  const st = payStore(body.store);
  const cfg = payConfig(st);
  // 名單＝在職，或已停用但離職日在這個月（薪酬挑錯第 2 項，Eason 2026-11-11 確認）
  const masterAll = payMasterLive_(payRead('master'), st, ym);
  const master = masterAll.filter(function (m) { return payInRoster_(m, st, ym); });
  const DUPE = payDupEmp_(master);   // 這個月名單裡同一個編號兩列：時數、獎金、明細、特休都以編號對人，兩個人會各拿到合計 → 整家店不試算（題 4）
  if (DUPE.length) return payDupEmpErr_(DUPE);
  const AM = payAsOfMode_(ym, body);                    // 本月＝算到昨天；其他月份 on:false
  const ASOF = (AM.on && !AM.day1) ? AM.as_of : '';     // 空字串＝整月算法（以下每一處都跟改版前相同）
  payTmMark_('calc.master');   // 參數、主檔
  const collected = ASOF ? payInputsBase(ym, st, ASOF) : payInputsBase(ym, st);   // 打卡歸集＋已儲存的手動覆蓋
  payTmMark_('calc.own_clock');   // 開本店打卡表、讀 roster／approved／leave／events、歸集、已存工時
  const NOT_IN = payNotInPayroll_(masterAll, st, ym, collected);   // 停用且離職日不在本月、卻有時數的人（只提醒）
  const CARRY = payCarryApply_(ym, st, collected), CARRY_BY = {};   // 自訂加扣沿用上個月（2026-12 起；之前回 null、collected 不動）
  // 手動明細（下面保留 manual、只重建 auto 也用這一份）；在職天數 0 的人有手動明細也照舊產生列
  const keptManual = payRead('item').filter(function (i) {
    return String(i.ym) === ym && payStore(i.store) === st && String(i.source) === 'manual';
  });
  const manualByEmp = {};
  keptManual.forEach(function (i) { (manualByEmp[String(i.emp_id)] = manualByEmp[String(i.emp_id)] || []).push(i); });
  // 當月該店獎金，依員工分組
  const bonusBy = {};
  payRead('bonus').forEach(function (b) {
    if (String(b.ym) !== ym || payStore(b.store) !== st) return;
    const k = String(b.emp_id);
    (bonusBy[k] = bonusBy[k] || []).push({ bonus_type: b.bonus_type, label: b.label, amount: payNum(b.amount) });
  });
  const override = body.inputs || {};   // 本次前端送來的即時編輯（未存的也要算）
  if (body.att_fmt === 2) {   // 新版薪資頁送來的未存出勤值：時數規則同存檔（外部審查第二輪擋項 2；不寫草稿、不鎖月）
    const qBad = payAttQtrCalcBad_(override, collected, body.att_edit);
    if (qBad.length) return { ok: false, error: 'att_qtr', message: '時數只能填整數或 .25、.5、.75，這次沒有儲存。不符合的格子：' + qBad.join('、') };
  }
  let CED = {};   // 自訂項：畫面上改了還沒存的（{工號:{add?,ded?}}，payCustomIn_ 比指紋判的）
  if (CARRY ? (body.custom !== undefined || Object.keys(override).length) : body.custom !== undefined) {   // 都沒帶＝程式自己發的重算，一律照後端現在的值；有送出勤值卻沒帶 custom＝舊版頁面，不收
    const ci = CARRY ? payCustomIn_(body, payCustomBase_(ym, st, CARRY.map), 'carry_conflict') : { err: PAY_CUSTOM_OLD_ };
    if (ci.err) return ci.err;
    CED = ci.ed;
  }
  payTmMark_('calc.items_bonus');   // 手動明細、獎金

  // 假別表與「本月之前已用額度」都在迴圈外算好——逐人迴圈裡不准出現 payRead（效能鐵則）
  const OT_FORMS = payOtFormsMonth_(st, ym);
  const LTYPES_FOR_CALC = payLeaveTypes(st);
  const USAGE_BEFORE = payLeaveUsedBefore(ym, st, LTYPES_FOR_CALC, cfg, master);
  payTmMark_('calc.forms_leave');   // 加班單、假別、本月之前已用額度
  const ANNUAL_INFO = payAnnualInfo(ym, st);   // 特休額度／已用／週年期，折算工資要用（迴圈外算一次）
  payTmMark_('calc.annual');   // 特休
  // 跨店支援自動帶入（2026-11 起；之前回 null＝完全不動）。迴圈外讀一次，逐人只做純函式合併。
  const DAILY = payOtDailyOn(ym);   // 2026-11 起加班逐日判斷：要逐日的支援時數、班表、國定假日
  const XSUP = ASOF ? paySupportAuto_(ym, st, DAILY, ASOF) : paySupportAuto_(ym, st, DAILY);
  payTmMark_('calc.xsup');   // 跨店支援：讀別店打卡表的核定／打卡
  const SIDX = DAILY ? paySchedIndex_() : null;
  const SCHED = DAILY ? paySchedMonth_(ym, st, master, SIDX) : null;
  const HOLD = DAILY ? payHolidayDates(holiday) : null;
  const HOLMV = DAILY ? payHolMoved_(ym, st, master, HOLD, SIDX) : {};
  // 計時（2026-11-28 定案，PAY_PT_HOL_MOVE_FROM 起）：國定假日認節日當天（HOLD_PT）、同期排 L國 照正職的抵法（HOLMV_PT）。開關沒開＝HOLD_PT 就是 HOLD、HOLMV_PT 空
  const HOLD_PT = DAILY ? payPtHolDates_(ym, st, HOLD) : null;
  const HOLMV_PT = DAILY ? payHolMovedPt_(ym, st, master, HOLD_PT, SIDX) : {};
  payTmMark_('calc.sched');   // 班表、國定假日移假
  const ELEC_ROWS = (DAILY && payElecOn_(ym)) ? payHolEmpRows_() : [];   // 選舉假名單（分頁不存在＝空，不建分頁；2026-11 前不讀）
  const ELEC_FP = payElecFp_(ELEC_ROWS, ym, st);   // 寫回前在寫鎖內比對（Codex B1）
  const ELEC_ON = {};   // 工號 → 實際套用的選舉日（給 payOtMonthSync_ 的休息日旗標）
  const UNTIL = DAILY ? (ASOF || payYesterday_()) : '';
  // 曠職（2026-11-26）：開關開、這個月有 ≥ 生效日的日子才讀（payClockRead 有快取）；關＝null，下面全部不作用
  const KZF = DAILY ? payKzFrom_() : null;
  const KZ_FACTS = payKzMonth_(ym, KZF) ? payKzFacts_(st, ym) : null;
  payTmMark_('calc.elec_kz');   // 選舉假名單、曠職
  const OT_FORMS_X = {};   // 支援店的加班單（跨店超過 8 小時由做到超過的那家開）；迴圈外讀
  if (XSUP && OT_FORMS) Object.keys(XSUP.byEmp).forEach(function (id) {
    (XSUP.byEmp[id].stores || []).forEach(function (s) {
      if (!(s.code in OT_FORMS_X) && (s.days || []).some(function (x) { return x.date >= PAY_OT_FORM_FROM; })) OT_FORMS_X[s.code] = payOtFormsMonth_(s.code, ym);
    });
  });
  const SUP_LEAVE_ROWS = {};   // 支援店的 leave 分頁（只讀，支援店記的假只提醒不扣錢）；迴圈外讀一次，讀不到的店略過
  if (XSUP && DAILY) Object.keys(XSUP.byEmp).forEach(function (id) {
    (XSUP.byEmp[id].stores || []).forEach(function (s) {
      if (s.code in SUP_LEAVE_ROWS) return;
      try { SUP_LEAVE_ROWS[s.code] = payClockRead(s.code, 'leave') || []; } catch (err) { SUP_LEAVE_ROWS[s.code] = null; }
    });
  });
  const XCTX = XSUP ? { home: st, storeBy: payXsupStoreBy_(payRead('store')), dropCross: !XSUP.empty } : null;
  // 每人這次「別家門市核定」可帶入的時數合計（不論有沒有被手填蓋過）→ 寫進 run.support_auto_h，payroll_month 只拿它判斷過期
  const XAUTO_H = XSUP ? payXsupAutoSums_(XSUP) : {};
  const XSA = XSUP ? payApplySupportAuto_({}, [], { synced_at: XSUP.synced_at, empty: XSUP.empty, byEmp: {}, unmapped: XSUP.unmapped,
                                                    dup_pay: XSUP.dup_pay, dup_acct: XSUP.dup_acct, pending: XSUP.pending }, XCTX, null) : null;

  /* 補休抵加班算進支援店帳號的補休（PAY_COMP_XOT_FROM 起，payCompXotH_）：有支援帳號的正職才用到，用到才建；讀表走 payClockRead（請求內快取），讀不到記下來不當 0 */
  let CXS = null; const CX_FAIL = {}, CX_BYNAME = {};
  const cxRows = function (c, sh) { try { return payClockRead(c, sh) || []; } catch (err) { CX_FAIL[payStore(c) + '|' + sh] = true; return []; } };
  const cxBad = function (c, sh) { return !!CX_FAIL[payStore(c) + '|' + sh] || payClockMissing_(c, sh); };
  const cxIn = function (d) { return String(d).slice(0, 7) === ym && (!ASOF || String(d) <= ASOF); };
  payTmMark_('calc.xsup_forms');   // 支援店的加班單、請假表
  const SD_ROWS = {};   // 同日補休＋加班：各店申請單（payCompSdForms_ 的快取）
  const results = [], SUP_BY = {};   // SUP_BY：每人這次計算實際用的支援列（r7：存成草稿列的請款逐筆 ot_info.xsup）
  let SF_CTX = null;   // 班表查不到放行（paySchedFreeCtx_）：第一次有人查不到班表才建
  (AM.day1 ? [] : master).forEach(function (e) {
    const eC = ASOF ? payAsOfEmp_(e, ASOF) : e;   // 月中：離職日＝as_of 的複本，只給在職比例與 payCalcOne 用（同損益估算）
    const c = collected[String(e.emp_id)] || {};
    const o = override[String(e.emp_id)] || {};
    const att = {
      hours:      o.hours      !== undefined ? payNum(o.hours)      : payNum(c.hours),
      extra_ot:   o.extra_ot   !== undefined ? payNum(o.extra_ot)   : payNum(c.extra_ot),
      personal_h: o.personal_h !== undefined ? payNum(o.personal_h) : payNum(c.personal_h),
      sick_h:     o.sick_h     !== undefined ? payNum(o.sick_h)     : payNum(c.sick_h),
      menstrual_h:o.menstrual_h!== undefined ? payNum(o.menstrual_h): payNum(c.menstrual_h),
      disaster_h: o.disaster_h !== undefined ? payNum(o.disaster_h) : payNum(c.disaster_h),
      annual_h:   o.annual_h   !== undefined ? payNum(o.annual_h)   : payNum(c.annual_h),
      deduct_days:o.deduct_days!== undefined ? payNum(o.deduct_days): payNum(c.deduct_days),
      support:    o.support    !== undefined ? o.support            : (c.support || []),
      full_attend:o.full_attend!== undefined ? payBool(o.full_attend): payBool(c.full_attend),
      work_days:  o.work_days  !== undefined ? payNum(o.work_days)  : payNum(c.work_days),
      wage_override: o.wage_override !== undefined ? payNum(o.wage_override) : payNum(c.wage_override),
      dorm_override: o.dorm_override !== undefined ? o.dorm_override : (c.dorm_override != null ? c.dorm_override : ''),
      meal_on:    o.meal_on    !== undefined ? payBool(o.meal_on)   : payBool(c.meal_on),
      holiday_h:  o.holiday_h  !== undefined ? payNum(o.holiday_h)  : payNum(c.holiday_h),
      custom_add_label: o.custom_add_label !== undefined ? o.custom_add_label : (c.custom_add_label||''),
      custom_add_amt:   o.custom_add_amt   !== undefined ? payNum(o.custom_add_amt) : payNum(c.custom_add_amt),
      custom_add_more:  o.custom_add_more  !== undefined ? (o.custom_add_more || []) : (c.custom_add_more || []),
      custom_ded_label: o.custom_ded_label !== undefined ? o.custom_ded_label : (c.custom_ded_label||''),
      custom_ded_amt:   o.custom_ded_amt   !== undefined ? payNum(o.custom_ded_amt) : payNum(c.custom_ded_amt),
      bonuses: bonusBy[String(e.emp_id)] || [],
      // 五個舊欄位以外的假別（家庭照顧／婚／喪／公傷／產／育嬰…）走這裡
      leaves: (o.leaves !== undefined ? o.leaves : (c.leaves || {})),
      // 年度上限用：本月之前已用幾日（病假 30 日、事假 14 日…）
      leave_usage: USAGE_BEFORE[String(e.emp_id)] || {},
      // 特休週年期與剩餘時數；週年期屆滿當月要折算工資（計時同仁為 null）
      annual: ANNUAL_INFO[String(e.emp_id)] || null,
      // 全勤門檻用（手動輸入工時的月份沒有這些資料→0／false→不會觸發歸零）
      forget_punch: o.forget_punch !== undefined ? payNum(o.forget_punch) : payNum(c.forget_punch),
      forget_day:   o.forget_day   !== undefined ? payNum(o.forget_day)   : payNum(c.forget_day),
      late_min:     o.late_min     !== undefined ? payNum(o.late_min)     : payNum(c.late_min),
      early_min:    o.early_min    !== undefined ? payNum(o.early_min)    : payNum(c.early_min),
      attend_void:  o.attend_void  !== undefined ? payBool(o.attend_void) : !!c.attend_void,
      menstrual_times: c.menstrual_times || null,
      trip_meal_days: payNum(c.trip_meal_days), trip_noform: c.trip_noform || [],   // ①出差餐費（只看歸集值）
    };
    if (CARRY) {   // 自訂項：畫面上改了還沒存的照畫面算（那一邊如果原本是沿用，記進 off）；其他一律用後端現在的值
      const ce = CED[String(e.emp_id)] || {}, off = PAY_CARRY_G_.filter(function (g) { if (ce[g]) payCarryPut_(att, g, ce[g]); return ce[g] && c._carry && c._carry[g]; });
      if (c._carry) CARRY_BY[String(e.emp_id)] = off.length ? Object.assign({}, c._carry, { off: off }) : c._carry;
    }
    if (c.kz_void) att.kz_void = true;      // 曠職（2026-11-26）：只有歸集值、手動列蓋不掉；沒有就不加欄位
    if (c.kz_days) att.kz_days = c.kz_days;
    const ZERO_DAYS = payRatio(eC, ym) <= 0;   // 這個月在職天數 0（還沒到職／上個月以前已離職）
    if (XSUP && c.support_error) XSA.warn.support_error.push(String(e.emp_id));   // 支援欄壞掉：一律不帶入（審查 #2）
    else if (XSUP) {
      const mg = payMergeSupport_(att.support, XSUP.byEmp[String(e.emp_id).trim()], e, XCTX);
      att.support = mg.support;
      const xle = payXsupLateEarly_(XSUP.byEmp[String(e.emp_id).trim()]);
      att.xsup_late_min = xle.late; att.xsup_early_min = xle.early;
      if (payRules4On_(ym)) {   // ②支援門市的遲到、早退、忘刷併進績效
        const xp = payXsupPerf_(XSUP.byEmp[String(e.emp_id).trim()], c, payPerfLeaveOnly_(st, ym, payConfig(st)));
        att.xsup_deduct_days = xp.deduct_days; att.xsup_forget_day = xp.forget_day; att.xsup_forget_punch = xp.forget_punch;
      }

      if (mg.unresolved) XSA.warn.manual_unresolved.push(String(e.emp_id));
      mg.cross.forEach(function (c) { XSA.warn.cross_manual.push({ emp_id: String(e.emp_id), code: c }); });
      mg.diffs.forEach(function (x) { XSA.diffs.push({ emp_id: String(e.emp_id), code: x.code, name: x.name, manual: x.manual, auto: x.auto }); });
    }
    if (DAILY) {
      const id = String(e.emp_id);
      const supH = (att.support || []).reduce(function (t, x) { return t + payNum(x && x.hours); }, 0);
      // 這個人的國定假日清單與抵掉的日子：正職＝HOLD／HOLMV（不變）；計時在開關之後＝節日當天 HOLD_PT／HOLMV_PT（2026-11-28 定案）
      const PTN = !payIsFt(e) && payPtHolOn_(ym);
      const HL = PTN ? HOLD_PT : HOLD, MV = PTN ? HOLMV_PT[id] : HOLMV[id];
      const elecOn = payElecApply_(payElecDates_(ELEC_ROWS, ym, st, id), SCHED[id], HL);   // 選舉假：勾選＋上班日＋不是國定假日
      if (elecOn.length) ELEC_ON[id] = elecOn;
      att.daily = payDailyFor_(e, ym, c, XSUP ? XSUP.byEmp[id.trim()] : null, SCHED[id], payHolKeep_(HL, MV), UNTIL, supH, elecOn);
      if (elecOn.length) {
        const cut = function (ds) { return ASOF ? ds.filter(function (d) { return d <= ASOF; }) : ds; };
        att.elec_h = payElecOwnH_(c, cut(elecOn));   // 計時加倍用（本店時數）
        if (payR2(payNum(att.holiday_h)) !== payElecOwnH_(c, cut(HL))) att.elec_hol_manual = true;   // 國定假日時數被手改過（Codex B3）
        if (!Object.keys(att.daily.day_h || {}).length && (payNum(att.hours) > 0 || supH > 0)) att.elec_nodaily = true;   // 純手填工時（含只手填支援、本店 0，Codex 第三次）：沒有逐日資料判斷不了選舉日時數（Codex 複審 K4a）
        else { const nd = payElecSupNoDate_(att.support, XSUP ? XSUP.byEmp[id.trim()] : null, XCTX ? XCTX.storeBy : {}); if (nd.length) att.elec_sup_nodate = nd; }   // 有逐日資料、但有沒有日期的手填支援（只提醒）
        if (XSUP) att.sup_elec = paySupportElecDouble_(att.support, XSUP.byEmp[id.trim()], PTN ? payHolKeep_(HL, MV) : HOLD, elecOn, XCTX.storeBy, ASOF || undefined);
      }
      // 計時同期排 L國 抵掉的國定假日：那幾天的本店核定時數不加倍（自動帶的、手填的都一樣，最少 0；2026-11-28 定案第 1 條）
      if (PTN && MV) att.holiday_h = payR2(Math.max(0, payNum(att.holiday_h) - payPtHolMovedOwnH_(c, MV, ym)));
      if (ASOF) {   // 月中只算到 as_of；之後「班表查不到」的日子照舊提醒（月底前要補發布，不然到時候鎖不了），不影響金額
        att._miss_later = att.daily.dates.filter(function (d) { const cell = att.daily.sched[d]; return d > ASOF && !(cell && String(cell.t || '')); });
        att.daily.dates = att.daily.dates.filter(function (d) { return d <= ASOF; });
      }
      if (KZ_FACTS) att.kz_scan = payKzScan_(att.daily, KZ_FACTS[id.trim()], KZF, st, att.kz_days);   // 曠職疑似清單（月中已照 as_of 截掉）
      let cxUsed = null;   // 支援店補休真的抵了哪幾列（支援店記的假提醒用）
      if (XSUP && payCompXotOn_(ym) && XSUP.byEmp[id.trim()] && (XSUP.byEmp[id.trim()].stores || []).length) {   // 支援店帳號的補休也從加班抵（2026-11 起；這次有自動帶入支援帳號的人才做，其他人一張表都不多讀）；計時不抵、不讀（accts 先看正職）
        const cx = payCompXotH_(CXS || (CXS = payCompXsup_()), e, st, ym, XSUP.byEmp[id.trim()], cxRows, cxBad, cxIn, CX_BYNAME);
        if (cx.h > 0) att.comp_xsup_h = cx.h;
        if (cx.h > 0 && payCompSdOn_(ym)) att.comp_xsup_day = cx.days;   // 同日補休＋加班用
        if (cx.err) att.comp_xerr = true;
        else if (cx.h > 0) cxUsed = cx.used;
      }
      if (payCompSdNeed_(e, ym, att)) att.comp_sd_forms = payCompSdForms_(SD_ROWS, st, ym, e, XSUP ? XSUP.byEmp[id.trim()] : null);   // 同日補休＋加班：當天加班單（用得到的人才讀）
      const HS = PTN ? payHolKeep_(HL, MV) : HOLD;   // 計時去別店支援的加倍：節日當天、抵掉的那天不補發（正職照舊 HOLD）
      if (XSUP) att.sup_hol = ASOF ? paySupportHolDouble_(att.support, XSUP.byEmp[id.trim()], HS, XCTX.storeBy, ASOF)
                                   : paySupportHolDouble_(att.support, XSUP.byEmp[id.trim()], HS, XCTX.storeBy);
      if (XSUP && XSUP.byEmp[id.trim()]) {
        const sl = payCompXotRest_(paySupportLeaveList_(XSUP.byEmp[id.trim()], e.name, SUP_LEAVE_ROWS, ym), cxUsed, CXS, e.name);   // 補休已抵加班的不再提醒（甲案）
        if (sl.length) att.support_leave = sl;
      }
      /* 跨店逐日（2026-11-22 a5）：只要有同單位支援就算——請款用的是核定時數，跟讀不讀得到加班單無關；
         原本只在讀得到加班單時才算，讀不到時請款加成會靜默變 0。加班單檢查照舊：讀不到加班單（沒有 ot_own_h／ot_forms）就整段不檢查。 */
      if (XSUP && XSUP.byEmp[id.trim()]) {
        att.ot_xdays = payOtCrossDays_(c, XSUP.byEmp[id.trim()]);
        att.ot_cross = payOtCrossNeed_(c, XSUP.byEmp[id.trim()]);
        att.ot_cross_legacy = payOtCrossNeed_(c, XSUP.byEmp[id.trim()], true);   // 加班單檢查的正式版基準（r5）
      }
      if (OT_FORMS) {
        att.ot_own_h = (c && c.day_h) || {}; att.ot_forms = OT_FORMS[String(e.name || '').trim()] || { ot: {}, trip: {} };
        if (XSUP && XSUP.byEmp[id.trim()]) { att.ot_forms_x = OT_FORMS_X; att.ot_name = e.name; }
      }
    }
    // 在職天數 0 且沒有任何時數、支援、請假、自訂加扣、獎金、手動明細 → 不產生列；有其中一項照舊計算
    // 例外：這個月是他的特休折算月且有時數可折 → 照修改前產生列（payMonthActivity_ 第三個參數）
    if (ZERO_DAYS && !payMonthActivity_(att, c.support_error, ym) && !(manualByEmp[String(e.emp_id)] || []).length) return;
    const one = payCalcOne(eC, ym, att, cfg, redDays, LTYPES_FOR_CALC);
    if (att._miss_later && att._miss_later.length && one.ot_info) one.ot_info.missing = (one.ot_info.missing || []).concat(att._miss_later);
    /* 鎖月「班表查不到」放行（paySchedFree_，2026-12-06）：只看本月有日子查不到班表的人；沒有出勤資料才標 sched_free（其他人 ot_info 不變） */
    if (DAILY && one.ot_info && (one.ot_info.missing || []).length) {
      if (!SF_CTX) SF_CTX = paySchedFreeCtx_(st, ym, XSUP, KZ_FACTS);
      if (paySchedFreeFor_(SF_CTX, st, e, att, c, OT_FORMS, XSUP)) one.ot_info.sched_free = true;
    }
    results.push(one);
    SUP_BY[String(e.emp_id)] = att.support || [];
  });
  payTmMark_('calc.per_emp');   // 逐人計算
  payTmCnt_('calc.emp', results.length);

  /* 跨帳號重複出差／請假（2026-11-23，payDupXacctStore_）：只偵測、不動金額；結果進草稿 ot_info.dup_xacct，鎖定時 pay:true 的擋。
     開關沒開＝這段完全不做事、不多讀任何分頁。偵測丟例外＝每人記 dup_xacct_err，鎖定時擋（保護性：寧可擋，不默默放行）。 */
  if (!AM.day1 && payDupXacctOn_(ym)) {
    let DUPX = null, dupErr = false;
    try { DUPX = payDupXacctStore_(ym, st, master, XSUP, SUP_BY) || {}; } catch (err) { dupErr = true; Logger.log('dup_xacct in calc: ' + err); }
    results.forEach(function (r) {
      const l = DUPX ? DUPX[String(r.emp_id).trim()] : null;
      if (!dupErr && !(l && l.length)) return;
      if (!r.ot_info) r.ot_info = {};
      if (dupErr) r.ot_info.dup_xacct_err = true; else r.ot_info.dup_xacct = l;
    });
  }

  payTmMark_('calc.dup_xacct');   // 跨帳號重複出差／請假
  /* 班表排了國定假日假、薪資國定假日清單沒有那天（2026-12 起，payHolGap_）：只提示，不動金額、不擋試算與鎖定。
     用上面已讀的 SCHED（引擎同一份班表）與 HOLD（雙薪判斷同一份清單），不多讀任何分頁；看整個月的在職日（月中草稿也先提醒還沒到的日子）。
     出錯只記 log、不提示（提示不能讓試算失敗）。開關沒開／2026-11 以前（沒有 SCHED）＝整段不做事。 */
  if (!AM.day1 && SCHED && HOLD && payHolGapOn_(ym)) {
    try {
      const mByG = {};
      master.forEach(function (m) { mByG[String(m.emp_id)] = m; });
      results.forEach(function (r) {
        const e = mByG[String(r.emp_id)];
        if (!e) return;
        const g = payHolGap_(SCHED[String(r.emp_id)], (!payIsFt(e) && payPtHolOn_(ym)) ? HOLD_PT : HOLD, payEmpDates_(e, ym));   // 計時比對節日當天（2026-11-28 定案）
        if (!g.length) return;
        if (!r.ot_info) r.ot_info = {};
        r.ot_info.hol_gap = g;
      });
    } catch (err) { Logger.log('hol_gap in calc: ' + err); }
  }
  /* 總監免打卡（2026-12-01 總監排班第一包）：只動認出來的總監的 ot_info 提醒與 dir_exempt（payDirApply_），金額不動。
     沒有名單／讀不到／不是三個總部計薪單位＝整段不做事（跟改版前逐位元組相同）。放在請款逐筆前面：請款不看這幾個欄位。 */
  if (payOtDailyOn(ym) && PAY_DIR_STORES_.indexOf(st) >= 0) {
    const DIRL = payDirList_();
    if (DIRL && DIRL.length) {
      const dm = payDirMatch_(DIRL, masterAll);
      results.forEach(function (r) { payDirApply_(r, dm.row[st + '|' + String(r.emp_id).trim()]); });
    }
  }

  /* 自訂加扣沿用（2026-12-28）：這份草稿用了哪些沿用值記進 ot_info.carry（開頁判斷過期、鎖定前清單、鎖定後顯示都讀這份）；
     當月自訂加薪資料壞掉的人記 ot_info.custom_err（鎖定前擋）。金額上面已經算好，這裡不動。 */
  if (CARRY) results.forEach(function (r) {
    const id = String(r.emp_id), k = CARRY_BY[id], bad = (collected[id] || {}).custom_add_more_error, badD = (collected[id] || {}).custom_ded_error;
    if (!k && !bad && !badD) return;
    if (!r.ot_info) r.ot_info = {};
    if (k) r.ot_info.carry = k;
    if (bad) r.ot_info.custom_err = bad;
    if (badD) r.ot_info.custom_ded_err = badD;
  });

  /* r7：每人這次實際採計的請款逐筆存進 ot_info.xsup（跟 payroll.html costDetail 的 sup 同形狀、同取位），鎖月快照只從這裡來。
     2026-11 起、有支援列的人才有；沒有 ot_info（沒有逐日資料）的人只為它建一個 ot_info。 */
  if (payXclaimOn_(ym)) {
    const mByX = {};
    masterAll.forEach(function (m) { if (payStore(m.store) === st) mByX[String(m.emp_id)] = m; });
    results.forEach(function (r) {
      const one = {}; one[r.emp_id] = SUP_BY[String(r.emp_id)] || [];
      const xs = paySupRowsStore_(paySupClaimRows_(ym, [r], [mByX[String(r.emp_id)] || {}], one, cfg));
      /* r8（Codex 第五次）：沒有支援的人也存 xsup: []＝「這列草稿的請款已經算過、結果是空的」。鎖月看到有這個鍵（含空的）就照草稿；
         沒有這個鍵才是上線前的舊草稿、走退路。沒有 ot_info（沒有逐日資料）的人只為它建一個（前端提醒區只看有 ot_h 的 ot_info）。 */
      if (!r.ot_info) r.ot_info = {};
      r.ot_info.xsup = paySupRowsFit_(xs);
      if (JSON.stringify(r.ot_info).length > PAY_SNAP_CELL_SAFE) { try { console.warn('ot_info 超過安全字數：' + st + ' ' + ym + ' ' + r.emp_id); } catch (e) {} }
    });
  }
  payTmMark_('calc.gap_xclaim');   // 國定假日缺口提示、請款逐筆
  /* 班表查不到放行收尾（2026-12-06 送審第三輪）：逐人標 sched_free 之後才讀到的缺頁／讀失敗也算——這次執行有任何一筆（paySchedFreeReadBad_）就清掉這次所有 sched_free，
     草稿標記跟鎖定前重算的判斷一致。沒有人查不到班表（SF_CTX 沒建）＝不做事。 */
  if (SF_CTX && paySchedFreeReadBad_(st)) results.forEach(function (r) { if (r.ot_info && r.ot_info.sched_free) delete r.ot_info.sched_free; });
  // 保留 manual 明細（keptManual／manualByEmp，上面已讀），只重建 auto
  const now = nowTaipeiIso();
  const itemRows = [], runRows = [];
  results.forEach(function (r) {
    const mine = manualByEmp[String(r.emp_id)] || [];
    mine.forEach(function (i) {
      const amt = payNum(i.amount);
      if (String(i.item_type) === 'earning') r.gross += amt; else r.deduction += amt;
    });
    r.net = r.gross - r.deduction;

    r.earn.forEach(function (x) { itemRows.push(payItemRow(ym, r.emp_id, 'earning', x, 'auto', st)); });
    r.ded.forEach(function (x) { itemRows.push(payItemRow(ym, r.emp_id, 'deduction', x, 'auto', st)); });
    mine.forEach(function (i) { itemRows.push(i); });

    runRows.push({
      ym: ym, emp_id: r.emp_id, name: r.name, is_full_time: r.is_full_time, ratio: r.ratio,
      total_hours: r.total_hours, support_hours: r.support_hours, base_hours: r.base_hours, surplus_hours: r.surplus_hours,
      ot_paid_hours: r.ot_paid_hours, gross: r.gross, deduction: r.deduction, net: r.net,
      status: 'draft', run_at: now, store: st,
    });
    if (XSUP && !XSUP.empty) runRows[runRows.length - 1].support_auto_h = XAUTO_H[String(r.emp_id)] || 0;
    /* PAY-1 第 6 輪（對抗審查 B1）：特休折算的人工確認提醒（payCalcOne 的 annual_check 文字）存進草稿列 ot_info.annual_check，開頁讀草稿、鎖定後讀都帶得出來；
       按「重新計算」、每天 06:00 排程、開頁自動重算都走這一段。只存文字、不碰任何金額與時數；沒有提醒的人不加（草稿列跟改版前相同）。
       回應（results）本身不動：annual_check 照舊在每人的最上層。 */
    const oiW = r.annual_check ? Object.assign({}, r.ot_info || {}, { annual_check: r.annual_check }) : r.ot_info;
    if (oiW) runRows[runRows.length - 1].ot_info = JSON.stringify(payCarryBare_(oiW));   // 沿用的名稱不寫進 ot_info（會被匯出）
    // 沿用的名稱、以及這份草稿自訂項實際用的名稱指紋（改了沒存就重算的名稱，靠它判過期）
    const names = function (L, k) { return L.filter(function (x) { return x.item_key === k && x.amount; }).map(function (x) { return x.item_label; }); };
    const used = CARRY ? payCustomNamesSig_(names(r.earn, 'custom_add'), names(r.ded, 'custom_ded')) : '';
    const kept = r.ot_info && r.ot_info.carry;
    if (kept || used) runRows[runRows.length - 1].carry_names = payCarryNamesStr_(ym, st, String(r.emp_id), kept || {}, used);
    if (ASOF) runRows[runRows.length - 1].as_of = ASOF;
    if (ELEC_FP) runRows[runRows.length - 1].elec_fp = ELEC_FP;   // 這份草稿用的名單（沒有名單不寫，跟改版前同一列）
  });
  if (AM.day1) keptManual.forEach(function (i) { itemRows.push(i); });   // 1 號沒有列：手動明細原樣留著，明天起照常併入
  const ASOF_INFO = !AM.on ? null : (AM.day1 ? { day1: true } : { as_of: AM.as_of, days_elapsed: AM.days_elapsed, days_in_month: AM.days_in_month });

  const ZERO_ROWS = payZeroRatioRows_(masterAll, st, ym, results);   // 在職天數 0 卻有列的人（照舊算，只提醒）
  payTmMark_('calc.build_rows');   // 組 run／item 列
  payTmCnt_('calc.item_rows', itemRows.length);
  if (body.dry_run) {   // 唯讀試算（payroll_ot_preview）：不寫 run／item
    const dres = { ok: true, ym: ym, store: st, results: results, red_days: redDays, dry_run: true };
    if (typeof SCHED !== 'undefined') { dres._sched = SCHED; dres._hol = HOLD; }   // 只給 payOtMonthSync_；試算回應不帶
    if (HOLD_PT && HOLD_PT !== HOLD) dres._hol_pt = HOLD_PT;   // 計時的國定假日（節日當天）跟正職不同時才帶（同上，只給 payOtMonthSync_）
    if (Object.keys(ELEC_ON).length) dres._elec = ELEC_ON;   // 選舉假套用的日子（同上，只給 payOtMonthSync_；沒有就不帶）
    if (ASOF_INFO) dres.asof = ASOF_INFO;
    if (NOT_IN.length) dres.not_in_payroll = NOT_IN;
    if (ZERO_ROWS.length) dres.zero_ratio_with_data = ZERO_ROWS;
    if (payDupXacctShow_(ym, results)) dres.dup_xacct_on = true;   // 跨帳號重複檢查開著才帶（畫面只在有這個旗標時顯示那類提醒；關著時回應形狀跟主線相同，Codex 第二輪）
    { const hg = payHolGapView_(ym, results); if (hg) dres.hol_sched_gap = hg; }   // 班表排國定假日假、清單沒有的日子（2026-12 起、有才帶）
    return dres;
  }
  let lockedMeanwhile = false;
  let elecChanged = false, carryChanged = false, dupStop = null;
  const wrote = payWriteLocked_(['run', 'item'], function () {
    const runNow = payRead('run');
    // 算的這段時間別台剛好按了鎖定 → 不蓋（否則定案的月份被改回草稿）
    lockedMeanwhile = runNow.some(function (r) { return String(r.ym) === ym && payStore(r.store) === st && String(r.status) === 'final'; });
    if (lockedMeanwhile) return;
    // 算的這段時間選舉假名單被改了 → 不寫這份草稿（Codex B1；沒有名單時兩邊都是空字串）
    if (DAILY && payElecOn_(ym)) { payInvalidate('hol_emp'); if (payElecFp_(payHolEmpRows_(), ym, st) !== ELEC_FP) { elecChanged = true; return; } }
    // 算的這段時間沿用的來源被改了（上個月的自訂項、本月按了不沿用、上個月剛鎖定、到離職日）→ 不寫這份草稿（2026-12 起；run、item 這把鎖已重讀）
    if (CARRY) {
      payInvalidate('input'); payInvalidate('master');
      if (payRunCarryMoved_(runRows, ym, st) || (body.custom !== undefined && payCustomIn_(body, payCustomBase_(ym, st, payCarryNow_(ym, st).map), 'carry_conflict').err)) { carryChanged = true; return; }
    } else payInvalidate('master');
    const dupW = payDupEmp_(payRead('master').filter(function (m) { return payInRoster_(m, st, ym); }));   // 算的這段時間名單變成兩列同編號（或編號空白）→ 不寫這份草稿（題 4）。2026-12 起上面剛重讀過主檔，不用再讀
    if (dupW.length) { dupStop = payDupEmpErr_(dupW); return; }
    const mineOut = function (r) { return String(r.ym) !== ym || payStore(r.store) !== st; };
    /* 有選舉假名單（新的或舊草稿上的指紋）時先寫明細、最後才寫帶新指紋的彙總（Codex 第四次 B2）：明細沒寫成，彙總還是舊指紋 → 仍判過期，
       不會讓新指紋替不完整的草稿背書。沒有名單時照舊（先彙總後明細），跟 45ccbec 一樣。 */
    /* 兩張一起寫（2026-11-22 寫入防壞）：後寫的那張失敗，先寫好的那張退回原內容，不會留下「彙總是新的、明細是舊的」。 */
    const itemPair = ['item', function () { return payRead('item').filter(mineOut).concat(itemRows); }];
    const runPair = ['run', function () { return runNow.filter(mineOut).concat(runRows); }];
    if (ELEC_FP || payRunElecFp_(runNow, ym, st) || CARRY) {   // CARRY：彙總裡的 ot_info.carry 也是「這份草稿用哪些沿用值」的指紋，同樣最後才寫
      payReplaceMany_([itemPair, runPair]);
    } else {
      payReplaceMany_([runPair, itemPair]);
    }
  });
  payTmMark_('calc.write');   // 寫回 run／item（含等寫鎖；整張重寫）
  if (!wrote) return PAY_BUSY_;
  if (lockedMeanwhile) return { ok: false, error: 'locked', message: ym + ' 剛被鎖定，這次重算沒有寫入' };
  if (elecChanged) return { ok: false, error: 'hol_emp_changed', message: '計算途中選舉假名單有改過，這次重算沒有寫入，請再按一次重新計算' };
  if (carryChanged) return { ok: false, error: 'carry_changed', message: '計算途中沿用的自訂加薪／扣款有改過，這次重算沒有寫入，請再按一次重新計算' };
  if (dupStop) return dupStop;

  const res = { ok: true, ym: ym, store: st, results: results, config: cfg, red_days: redDays, collected: collected };
  { const cv = payCarryView_(CARRY, results); if (cv) res.custom_carry = cv; }   // 本月沿用清單（2026-12 起、有才帶）
  if (CARRY) res.run_ver = PAY_RUN_VER_LAST_ = payRunVer_(ym, st, runRows, itemRows);   // 這份結果的版本（2026-12 起）
  if (XSA) res.support_auto = XSA;
  if (ASOF_INFO) res.asof = ASOF_INFO;   // 月中草稿才帶
  if (NOT_IN.length) res.not_in_payroll = NOT_IN;   // 沒有就不帶（回應形狀與改版前相同）
  if (ZERO_ROWS.length) res.zero_ratio_with_data = ZERO_ROWS;   // 沒有就不帶
  if (payDupXacctShow_(ym, results)) res.dup_xacct_on = true;   // 跨帳號重複檢查開著才帶（同上）
  { const hg = payHolGapView_(ym, results); if (hg) res.hol_sched_gap = hg; }   // 班表排國定假日假、清單沒有的日子（2026-12 起、有才帶；只提示）
  /* 請假單和請假登記對不上（1113 紅燈 a1）：畫面先標紅，鎖定時會擋。讀不到不影響試算；沒有就不帶。 */
  try { const LM = payLeaveMismatch_(ym, st); if (LM.length) res.leave_mismatch = LM; } catch (e) { Logger.log('leave_mismatch in calc: ' + e); }
  payTmMark_('calc.leave_mismatch');   // 請假單對不上
  return res;
}

/** 新舊算法唯讀並列試算（2026-11-06，加班費新算法上線前給 Eason 看；之後也可拿來對帳）：
 *  {admin_key, ym, store} → 同一份資料用舊算法、新算法各算一次，**都不寫入**，回每人的金額與加班相關明細。 */
function handlePayrollOtPreview(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  const st = payStore(body.store);
  const KEEP = /^(ot_|overtime$|shortfall_hours$|attend_bonus$|early_deduct$|late_deduct$|annual_payout$|pt_annual$|holiday_double$|hourly_wage$|cross_store$)/;
  const slim = function (r) {
    return { emp_id: r.emp_id, name: r.name, ft: r.is_full_time, hours: r.total_hours, support_h: r.support_hours,
             ot_h: r.ot_paid_hours, gross: r.gross, deduction: r.deduction, net: r.net, ot_info: r.ot_info || null,
             items: [].concat(r.earn.map(function (x) { return [x.item_key, x.item_label, x.qty, x.rate, x.amount, 'e']; }),
                              r.ded.map(function (x) { return [x.item_key, x.item_label, x.qty, x.rate, x.amount, 'd']; }))
                      .filter(function (x) { return KEEP.test(x[0]); }) };
  };
  const was = PAY_OT_FORCE_, fromWas = PAY_OT_DAILY_FROM;
  let oldR, newR;
  try {
    PAY_OT_FORCE_ = false; PAY_OT_DAILY_FROM = '9999-12';
    oldR = handlePayrollCalc({ admin_key: body.admin_key, ym: ym, store: st, dry_run: true, full_month: true });
    PAY_OT_FORCE_ = true;
    newR = handlePayrollCalc({ admin_key: body.admin_key, ym: ym, store: st, dry_run: true, full_month: true });
  } finally { PAY_OT_FORCE_ = was; PAY_OT_DAILY_FROM = fromWas; }
  if (!oldR || !oldR.ok) return oldR || { ok: false, error: 'calc_failed' };
  if (!newR || !newR.ok) return newR || { ok: false, error: 'calc_failed' };
  const runs = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === st; });
  return { ok: true, ym: ym, store: st, status: runs.length ? String(runs[0].status) : '', red_days: oldR.red_days,
           old: oldR.results.map(slim), new: newR.results.map(slim) };
}

function payItemRow(ym, empId, type, x, source, store) {
  return { ym: ym, emp_id: empId, item_type: type, item_key: x.item_key, item_label: x.item_label,
           qty: x.qty == null ? '' : x.qty, rate: x.rate == null ? '' : x.rate,
           amount: x.amount, source: source, memo: x.memo || '', store: payStore(store) };   // memo：舊制補休 comp_bank 會帶（2026-11-01 改制後已不產生）
}

function handlePayrollGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || '');
  let run = payRead('run').filter(function (r) { return String(r.ym) === ym; });
  let item = payRead('item').filter(function (i) { return String(i.ym) === ym; });
  /* 自訂加扣沿用（2026-12 起；外部審查 2026-12-28 第 6 條）：來源改過、還沒重算的草稿，那家店的薪資列與明細都不回（舊金額不離開後端），只說是哪幾家。
     carry_names 是內部欄位（沿用名稱），一律不回；更早的月份回應跟改版前相同。 */
  const stale = {};
  if (payCarryOn_(ym)) run.forEach(function (r) { const s = payStore(r.store); if (!(s in stale)) stale[s] = payRunCarryStale_(run, ym, s); });
  const fresh = function (r) { return !stale[payStore(r.store)]; }, bad = Object.keys(stale).filter(function (s) { return stale[s]; }).sort();
  if (bad.length) { run = run.filter(fresh); item = item.filter(fresh); }
  run.forEach(function (r) { delete r.carry_names; });
  const res = { ok: true, ym: ym, run: run, item: item, config: payConfig() };
  if (bad.length) res.carry_stale = bad;
  return res;
}

/** 主檔工號在本店打卡名冊找不到的人（2026-11-06：光復 A 君主檔 E10、打卡 E11，打卡時數與班表都對不到人）。
 *  比對法與 paySchedMonth_ 相同：主檔工號原樣、或去掉 emp_prefix。名冊裡有同名的人就一併回他的打卡工號，方便改。
 *  沒有打卡的店（has_clock＝false）不檢查；讀不到名冊也不報（不讓提醒拖垮整頁）。 */
function payRosterMismatch_(st, master) {
  st = payStore(st);
  if (!payHasClock(st)) return [];
  let roster = [];
  try { roster = payClockRead(st, 'roster') || []; } catch (e) { return []; }
  if (!roster.length) return [];
  const ids = {}, byName = {};
  roster.forEach(function (r) {
    ids[String(r.emp_id).trim()] = true;
    const n = String(r.name || '').trim();
    if (n) (byName[n] = byName[n] || []).push(String(r.emp_id).trim());
  });
  const prefix = String((payStoreRow(st) || {}).emp_prefix || '').trim();
  const out = [];
  (master || []).forEach(function (m) {
    if (String(m.active).toLowerCase() !== 'true' || payStore(m.store) !== st) return;
    const id = String(m.emp_id).trim();
    if (ids[id] || (prefix && id.indexOf(prefix) === 0 && ids[id.slice(prefix.length)])) return;
    out.push({ emp_id: id, name: String(m.name || ''), roster_ids: byName[String(m.name || '').trim()] || [] });
  });
  return out;
}

/** 從 run 列＋item 列重建 {results, status}（每人用 payRunItemsToResult 還原 earn/ded）；無資料回 null。 */
function payBuildRunResults(ym, store) {
  const stB = payStore(store);
  const runRows = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === stB; });
  if (!runRows.length) return null;
  const items = payRead('item').filter(function (i) { return String(i.ym) === ym && payStore(i.store) === stB; });
  const byEmp = {};
  items.forEach(function (i) { (byEmp[String(i.emp_id)] = byEmp[String(i.emp_id)] || []).push(i); });
  const results = runRows.map(function (run) { return payRunItemsToResult(run, byEmp[String(run.emp_id)] || [], true); });   // 第 6 輪：管理端帶出草稿列存的特休折算提醒
  const out = { results: results, status: String(runRows[0].status || 'draft') };
  const ao = payDateStr(runRows[0].as_of);   // 月中草稿才有（整月算法是空白，回應形狀不變）
  if (ao) out.as_of = ao;
  return out;
}
/* 鎖完不重讀（2026-12-06 主管選甲）：某店某月「從 run＋item 重建出來、畫面上顯示的那份」(payBuildRunResults 的 results) 的指紋。
 *  - 輸入就是回應裡 run.results 的同一份物件，用 JSON.stringify 串起來（＝送到瀏覽器的那串字）：任何一個金額差一分、明細多一列少一列、
 *    提醒欄（ot_info）任何一個字不同，字串就不同；status 不在 results 裡（鎖定只改 status），所以鎖定前後同一份草稿的指紋相同。
 *  - 前面加版本、月份、計薪單位：別的店／別的月份不會撞到同一個指紋。
 *  - 沒有 Utilities.computeDigest（本機測試沙盒）或算失敗 → 回 ''＝不帶指紋，前端照舊鎖完重讀（不會因為少了指紋而跳過重讀）。 */
function payRunFpOn_() { return typeof Utilities !== 'undefined' && !!Utilities && typeof Utilities.computeDigest === 'function'; }
function payRunFp_(ym, st, results) {
  try {
    if (!payRunFpOn_()) return '';
    const s = 'runfp1|' + String(ym) + '|' + payStore(st) + '|' + JSON.stringify(results || []);
    const b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
    if (!b || !b.length) return '';
    let hex = '';
    for (let i = 0; i < b.length; i++) hex += ('0' + ((b[i] + 256) % 256).toString(16)).slice(-2);
    return 'v1:' + hex;
  } catch (e) { return ''; }
}

/** 切月份一次到位：一個請求回 工時(inputs)＋月結(run)；沒算過且該月有紅字天數就自動算一次。
 *  取代前端「payroll_inputs→payroll_get→payroll_calc」三次往返，切月份大幅變快。 */
function handlePayrollMonth(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  const stM = payStore(body.store);
  payTmMark_('month.auth');   // 分段計時（PAY_TIMING；沒開＝什麼都不做）：守門＋驗金鑰
  let run = payBuildRunResults(ym, stM);
  const runRead = run;   // 鎖完不重讀：只有「直接從 run＋item 重建」的那份才帶指紋（中間自動重算過＝畫面拿到的是試算結果的形狀，不帶）
  const verRead = run && payCarryOn_(ym) ? payRunVer_(ym, stM, payRead('run'), payRead('item')) : '';   // 跟上面那份草稿同一次讀的列（2026-12 起）
  payTmMark_('month.run_load');   // 讀 run／item 組草稿
  /* 月中草稿（2026-11-17）：本月的出勤資料也只算到昨天，跟薪資計算同一個範圍（不然兩頁時數對不起來，
     而且「別家門市核定有沒有變」會拿算到今天的值去比算到昨天的草稿，每次開頁都重算）。已鎖定、其他月份 CUT＝''，照舊。 */
  const CUT = payAsOfCut_(ym, run);
  const FW = body.att_fmt === 2;   // 新版薪資頁（2026-12-01）：舊格式手填列也附打卡歸集值、回應多帶工時列版本；沒帶＝回應與改版前相同
  const inputs = FW ? payInputsBase(ym, stM, CUT || undefined, { punch: true }) : (CUT ? payInputsBase(ym, stM, CUT) : payInputsBase(ym, stM));
  const CARRY = payCarryApply_(ym, stM, inputs);   // 自訂加扣沿用上個月（2026-12 起；之前回 null、inputs 不動）
  const attVer = FW ? payAttVer_(ym, stM, CARRY && CARRY.map) : '';   // 跟上面那份工時同一次讀的工時列
  payTmMark_('month.own_clock');   // 開本店打卡表、讀各分頁、歸集、已存工時
  const sa = CUT ? payXsupApply_(ym, stM, inputs, true, CUT) : payXsupApply_(ym, stM, inputs, true);   // 2026-11 起：顯示用工時帶入 auto 列＋提醒（之前回 null，輸出不變）
  payTmMark_('month.xsup');   // 跨店支援：讀別店打卡表
  /* run 快照過期（spec §7-6）：打卡核定改了、對照同步了，草稿裡的支援時數就不再是現在的值。
     草稿 → 自動重算一次；已鎖定 → 只標 stale 不重算。對照從沒同步過（empty）時不判。 */
  let triedCalc = false;   // 這次開頁已經自動重算過（選舉假過期判斷不再重算第二次）
  if (sa && run && !sa.empty) {
    // 只比「打卡帶入」的時數（審查 #4）：手填和存檔值不同（例：用未存的影本重算）不算過期，不可以被靜默蓋掉
    const want = sa.auto_h || {}, had = {};
    payRead('run').forEach(function (r) { if (String(r.ym) === ym && payStore(r.store) === stM) had[String(r.emp_id)] = payR2(payNum(r.support_auto_h)); });
    // 比「草稿裡的人 ∪ 這次要帶入的人」：草稿之後新增的同仁也要看得到（GPT #7）
    const ids = {};
    (run.results || []).forEach(function (r) { ids[String(r.emp_id)] = true; });
    Object.keys(want).forEach(function (k) { if (want[k]) ids[k] = true; });
    const stale = Object.keys(ids).some(function (k) { return (had[k] || 0) !== (want[k] || 0); });
    if (stale && run.status === 'final') sa.stale = true;
    else if (stale) {
      triedCalc = true;
      payTmMark_('month.recalc_check');   // 判斷要不要重算（下面整次試算記在 calc.*）
      const calc = handlePayrollCalc({ admin_key: body.admin_key, ym: ym, store: stM });
      if (calc && calc.ok) { run = { results: calc.results, status: 'draft' }; sa.recalc = true; if (calc.asof && calc.asof.as_of) run.as_of = calc.asof.as_of; }
    }
  }
  /* 月中草稿（2026-11-17）：本月草稿要是「算到昨天」那一份。沒有每天排程跑到、或跨月後草稿還停在月中數字 → 開頁自動重算一次。
     已鎖定不動；1 號沒有昨天，不算。 */
  const amM = payAsOfMode_(ym, null);
  let asofFail = false;
  if (run && run.status !== 'final' && !(sa && sa.recalc)) {
    const day1 = amM.on && amM.day1;
    const want = (amM.on && !day1) ? amM.as_of : '';   // 本月＝昨天；其他月份＝空白（整月）；1 號＝本月不該有列
    if (day1 || (run.as_of || '') !== want) {
      let calc = null;
      triedCalc = true;
      payTmMark_('month.recalc_check');
      try { calc = handlePayrollCalc({ admin_key: body.admin_key, ym: ym, store: stM }); } catch (e) { Logger.log('asof recalc in month: ' + e); }
      if (calc && calc.ok) { run = (calc.results || []).length ? { results: calc.results, status: 'draft' } : null; if (run && want) run.as_of = want; }
      else asofFail = true;   // 忙碌中、沒有紅字天數…：畫面照舊草稿，並標「沒更新成功」
    }
  }
  /* 自訂加扣沿用（2026-12-28）：草稿用的沿用值跟現在推算的不同（上個月改過、剛上線）→ 開頁自動重算一次；沒重算成功標 carry_stale（同 elec_stale：畫面不顯示舊數字、不能匯出、不能鎖定；鎖定另有 payLockStale_ 擋）。已鎖定不動。 */
  let carryStale = false, carryRecalc = false;
  if (run && run.status !== 'final' && payRunCarryStale_(payRead('run'), ym, stM)) {
    let calc = null;
    payTmMark_('month.recalc_check');
    if (!triedCalc) { triedCalc = true; try { calc = handlePayrollCalc({ admin_key: body.admin_key, ym: ym, store: stM }); } catch (e) { Logger.log('carry recalc in month: ' + e); } }   // 上面剛重算失敗過就不再算第二次，直接標過期
    if (calc && calc.ok) { carryRecalc = true; run = (calc.results || []).length ? { results: calc.results, status: 'draft' } : null; if (run && calc.asof && calc.asof.as_of) run.as_of = calc.asof.as_of; }
    else carryStale = true;
  }
  /* 選舉假名單改過、草稿還是舊名單算的（例：存名單成功但接著的重算失敗，Codex 第三次 B1）：開頁自動重算一次；
     還是沒成功 → 回 elec_stale，畫面不顯示舊數字、不能匯出（鎖定另有 payRunElecStale_ 擋）。沒有名單時永遠不成立（回應形狀不變）。 */
  let elecStale = false, elecCalcTried = false, elecRecalc = false;
  if (run && run.status !== 'final' && payElecOn_(ym) && payRunElecStale_(payRead('run'), ym, stM, payElecFpNow_(ym, stM))) {
    let calc = null;
    payTmMark_('month.recalc_check');
    if (!triedCalc) { elecCalcTried = true; try { calc = handlePayrollCalc({ admin_key: body.admin_key, ym: ym, store: stM }); } catch (e) { Logger.log('elec recalc in month: ' + e); } }
    if (calc && calc.ok) { elecRecalc = true; run = (calc.results || []).length ? { results: calc.results, status: 'draft' } : null; if (run && calc.asof && calc.asof.as_of) run.as_of = calc.asof.as_of; }
    payInvalidate('run');
    if (payRunElecStale_(payRead('run'), ym, stM, payElecFpNow_(ym, stM))) elecStale = true;
  }
  if (!run && !(amM.on && amM.day1) && !elecCalcTried) {   // 選舉假那段剛重算過（例：回零列）就不再算第二次（Codex 第四次 S-b）
    const hol = payHolidayRow(ym, stM);
    // ⚠ 紅字天數整年自動帶入後，未來月份也有列了；只是翻到未來月份不可以就自動試算並寫入，
    //   否則會先存一份全是 0 的草稿，到了那個月打開看到的是那份舊草稿（要按重新計算才會更新）。
    if (hol && ym <= currentYmTaipei()) {
      payTmMark_('month.recalc_check');
      const calc = handlePayrollCalc({ admin_key: body.admin_key, ym: ym, store: stM, inputs: body.inputs || {} });
      if (calc && calc.ok) { run = { results: calc.results, status: 'draft' }; if (calc.asof && calc.asof.as_of) run.as_of = calc.asof.as_of; }
    }
  }
  payTmMark_('month.recalc_check');   // 重算之後的收尾（沒有重算＝判斷本身）
  /* 月中草稿的說明資料：算到哪一天、有打卡還沒核定的日子（只在本月草稿帶；讀不到不影響開頁）。 */
  let asofM;
  if (amM.on && (!run || run.status !== 'final')) {
    asofM = amM.day1 ? { day1: true } : { as_of: amM.as_of, days_elapsed: amM.days_elapsed, days_in_month: amM.days_in_month };
    if (run && !amM.day1 && (run.as_of || '') !== amM.as_of) {   // 草稿實際算到哪一天，照實講（沒更新成功時不要寫成昨天）
      asofM.as_of = run.as_of || ''; asofM.days_elapsed = run.as_of ? parseInt(run.as_of.slice(8, 10), 10) : 0; asofM.stale = true;
    }
    if (asofFail) asofM.stale = true;
    if (run && !amM.day1) {
      asofM.run_at = payRunAt_(ym, stM);
      try { asofM.unapproved = payUnapprovedAll_(ym, stM).map(function (x) { return { date: x.date, name: x.name }; }); } catch (e) { asofM.unapproved_failed = true; }
    }
  }
  payTmMark_('month.unapproved');   // 本月草稿：再掃一次有打卡沒核定
  /* 已鎖定月份帶上鎖定當下的成本快照（2026-11-13 薪資挑錯第 7 項）：成本分類頁的公司負擔／年終提列／跨店請款改讀這份。
     沒有快照（本功能上線前鎖的月份）就不帶，前端照舊即時算並標「即時值（鎖定時沒有快照）」。草稿月份不帶（回應形狀不變）。 */
  if (run && run.status === 'final') {
    const cs = paySnapView_(payCostSnapIndex_()[ym + '|' + stM]);
    if (cs) run.cost_snap = cs;
  }
  const masterM = payRead('master').filter(function (m) { return payStore(m.store) === stM; });
  let rosterMiss = [], sameName = [];
  try { rosterMiss = payRosterMismatch_(stM, masterM); } catch (e) { rosterMiss = []; }
  try { sameName = payLeaveSameName_(stM, ym); } catch (e) { sameName = []; }
  // 停用且離職日不在本月、卻有時數的人（薪酬挑錯第 2 項）；月結（草稿或鎖定）裡已經有他的列就不提醒
  const liveM = payMasterLive_(masterM, stM, ym);
  const notIn = payNotInPayroll_(liveM, stM, ym, inputs, run ? run.results : null);
  const zeroRows = payZeroRatioRows_(liveM, stM, ym, run ? run.results : null);   // 在職天數 0 卻有列的人
  if (carryStale) { run = { results: [], status: run.status }; }   // 草稿還是舊的沿用值、這次又沒重算成功：舊薪資列不離開後端（舊版頁面不認得 carry_stale，2026-12-28 外部審查第 6 條）
  payTmMark_('month.checks');   // 成本快照、名冊比對、同名、停用有時數、在職 0 天
  const resM = { ok: true, ym: ym, store: stM, has_clock: payHasClock(stM), inputs: inputs, run: run, annual: (payTmMark_('month.checks'), payAnnualInfo(ym, stM)),
           master: (payTmMark_('month.annual'), payMasterOut_(masterM)), roster_mismatch: rosterMiss.length ? rosterMiss : undefined, same_name: sameName.length ? sameName : undefined,   // 沒有就不帶（回應形狀與改版前相同）
           ot_period: (function (m) { return Object.keys(m).length ? m : undefined; })(payOtPeriodMap_(stM)),   // 沒有就不帶（回應形狀與改版前相同）
           config: payConfig(stM), config_src: payConfigSource(stM),
           bonuses: payRead('bonus').filter(function (b) { return String(b.ym) === ym && payStore(b.store) === stM; }),
           stores: payRead('store').filter(function (x) { return String(x.active).toLowerCase() !== 'false'; }),
           holidays: payHolidayList(stM), support_auto: sa || undefined,
           asof: asofM,   // 本月草稿才帶（其他月份 undefined，回應形狀不變）
           not_in_payroll: notIn.length ? notIn : undefined,   // 沒有就不帶（回應形狀與改版前相同）
           zero_ratio_with_data: zeroRows.length ? zeroRows : undefined };
  if (CARRY) resM.custom_base = payCustomBase_(ym, stM, CARRY.map);   // 自訂項現在的值與指紋（2026-12 起才帶）
  { const cv = payCarryView_(CARRY, run ? run.results : null); if (cv) resM.custom_carry = cv; }   // 本月沿用清單（2026-12 起、有才帶）
  if (CARRY) { resM.custom_ver = attVer || payAttVer_(ym, stM, CARRY.map); resM.run_ver = carryStale || !run ? '' : run.results === (runRead && runRead.results) ? verRead : PAY_RUN_VER_LAST_; }   // 存檔版本、這份結果的版本（2026-12 起）
  if (!run || run.status !== 'final') {   // 草稿月份才看、有才帶（回應形狀不變）
    const de = payDupEmp_(masterM.filter(function (m) { return payInRoster_(m, stM, ym); }));
    if (de.length) { const dr = payDupEmpErr_(de); resM.master_dup = { list: dr.list, message: dr.message }; }   // 上面的自動重算都會被擋下：把原因帶到畫面
    const nd = payApprovedNameDiff_(stM, ym, masterM, inputs);
    if (nd.length) resM.emp_name_diff = nd;   // 只提醒：這個月打卡核定的姓名跟主檔不同
  }
  if (carryRecalc) resM.carry_recalc = true;   // 這次開頁因沿用值不同重算過草稿
  if (carryStale) resM.carry_stale = true;     // 該重算但沒成功：run.results 已清空，畫面請人按重新計算
  /* PAY-1 第 6 輪（對抗審查 B1）：草稿列沒有存下來的特休折算提醒（第 6 輪上線前算的草稿，或算的當下沒有、之後才有）→ 用這次開頁已經算好的 payAnnualInfo 的 payout_check 補上。
     唯讀、不多算一次、不碰任何金額；只補草稿（已鎖定月份用現在的資料判斷舊月份會失真，沒存的就不補）；已經有的（存下來的、或這次重算帶的）不覆蓋。 */
  if (run && run.status !== 'final' && resM.annual) {
    (run.results || []).forEach(function (r) {
      if (r.annual_check) return;
      const a = resM.annual[String(r.emp_id)];
      const t = a && a.payout_check ? payAnnualCheckText_(a.payout_check) : '';
      if (t) r.annual_check = t;
    });
  }
  payTmMark_('month.resp_build');   // 回應其他欄位：參數、獎金、門市、紅字天數、加班週期
  // 選舉假名單：只帶本店本月、有才加屬性（Codex B5：沒有名單時連值為 undefined 的屬性都不加）
  const heM = payHolEmpFor_(stM, ym);
  if (heM) resM.hol_emp = heM;
  if (payElecOn_(ym)) resM.elec_vote_days = payElecVoteDaysOf_(ym);   // 本月投票日（可能是空陣列）；名單能用的月份才帶，前端說明行與確認框只讀這一份
  if (elecStale) resM.elec_stale = true;   // 草稿不是用現在的名單算的（只有這種情況才帶）
  if (payDupXacctShow_(ym, run ? run.results : null)) resM.dup_xacct_on = true;   // 跨帳號重複檢查開著才帶：關著時草稿上留著的舊 dup_xacct 畫面不顯示（Codex 第二輪），回應跟主線相同
  { let dw = null; try { dw = (run && run.status === 'final') ? null : payDirWarnView_(stM, ym); } catch (e) { dw = null; } if (dw) resM.dir_warn = dw; }   // 總監名單對不到唯一一位（2026-12-01 總監排班第一包）：草稿、總部三個計薪單位、有名單、有對不到的才帶（已鎖定月份不帶：這行是用現在的名單即時算，不是鎖定當時的快照）
  { const hg = payHolGapView_(ym, run ? run.results : null); if (hg) resM.hol_sched_gap = hg; }   // 班表排國定假日假、清單沒有的日子：從草稿／鎖定列的 ot_info.hol_gap 彙總，不另讀班表（2026-12 起、有才帶；已鎖定月份照樣帶，同其他提醒）
  if (elecRecalc && !elecStale) resM.elec_recalc = true;   // 這次開頁因名單改過重算了草稿：前端丟掉先前預抓的趨勢（Codex 第四次 B3）
  if (heM && payElecOn_(ym)) { const od = payElecOtherDates_(payHolEmpRows_(), ym, stM); if (od.length) resM.hol_emp_other_dates = od; }   // 直接編表多出的日期（畫面提醒，Codex 複審 S3）
  if (FW && payAttFwOn_(ym) && payXsupOn_(ym)) { resM.att_fmt = 2; resM.att_ver = attVer; }   // 新版薪資頁才帶（2026-12-01）：後端看得懂逐欄手填；att_ver 存檔時帶回來比
  payTmMark_('month.elec_tail');   // 選舉假名單、其他提示
  /* 鎖完不重讀（2026-12-06）：run.fp＝這次回給畫面的 results 的指紋（最後才算，前面任何處理過 results 都算在內）。
     鎖定成功時後端回「鎖進去那份」的指紋（handlePayrollFinalize 的 run_fp），前端兩個一樣才不重讀。舊前端不看這欄。 */
  if (run && run === runRead) { const fpM = payRunFp_(ym, stM, run.results); if (fpM) run.fp = fpM; }
  payTmCnt_('month.emp', masterM.length);
  return resM;
}

/** 這家店這個月草稿的計算時間（run_at，取最新一筆）；沒有回 ''。 */
function payRunAt_(ym, st) {
  let at = '';
  payRead('run').forEach(function (r) { if (String(r.ym) === ym && payStore(r.store) === st && String(r.run_at || '') > at) at = String(r.run_at || ''); });
  return at;
}

/** {action:'payroll_status', admin_key, store, ym} → 這家店這個月的月結狀態（待辦 10，2026-11-22）。
 *  用途：薪資頁按「鎖定本月」後回應斷掉／逾時，用它確認剛才那次到底有沒有鎖成功。
 *  ⚠ 純唯讀：不重算、不寫任何分頁、不取鎖、不建分頁（分頁不存在＝沒有資料），也不碰 CacheService。
 *    payroll_month 不能拿來確認：草稿過期時它會自動重算寫回（別家核定變了、月中草稿日期不對、選舉假名單改過）。
 *  權限＝payroll_month（選舉假名單的讀取路徑）：管理金鑰＋門市範圍（payScopeWrap_ 一樣包，store 要在負責範圍內）。
 *  回 { ok, ym, store, status:'final'|'draft'|'none'|'mixed', rows, run_at, elec_stale }（2026-12 起多帶 carry_stale）：
 *    final＝該店該月每一列都是 final；draft＝都不是；none＝還沒有月結列；mixed＝有 final 也有草稿（不該發生，照實回）。
 *    elec_stale＝草稿不是用現在的選舉假名單算的（同 payroll_month 的判斷；已鎖定、沒有名單一律 false）。
 *    carry_stale＝草稿不是用現在的沿用值算的（自訂加扣每月沿用；同 payroll_month 的判斷，已鎖定一律 false）。
 *    run_ver＝現在這份草稿（或已鎖定那份）的版本（payRunVer_；2026-12 起），畫面匯出、列印、鎖定前拿來比。
 *  讀不到（開試算表、查分頁、讀格子丟例外）→ 回 { ok:false, error:'status_read_failed' }，不回 status：
 *    前端當成「狀態查不到」（擋匯出與鎖定、請人重新整理），不可當成「這個月沒有資料／沒有名單」（Codex 複審 SHOULD-FIX 2，2026-11-22）。 */
function handlePayrollStatus(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String((body && body.ym) || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  const st = payStore(body.store);
  let runs;
  try { runs = payReadNoCreate_('run'); } catch (e) { return { ok: false, error: 'status_read_failed' }; }
  const mine = runs.filter(function (r) { return String(r.ym) === ym && payStore(r.store) === st; });
  const nFinal = mine.filter(function (r) { return String(r.status) === 'final'; }).length;
  const status = !mine.length ? 'none' : nFinal === mine.length ? 'final' : nFinal ? 'mixed' : 'draft';
  let at = '';
  mine.forEach(function (r) { if (String(r.run_at || '') > at) at = String(r.run_at || ''); });
  let elecStale = false;
  if (status === 'draft' && payElecOn_(ym)) {
    /* 名單指紋＝payElecFpNow_ 的條件（逐日月份＋生效月份）與算法，只是名單改用不建分頁的讀法（payHolEmpRows_ 預查失敗會落回 payRead → paySheet 建分頁）。
       ⚠ payElecFpNow_ 的條件改了這裡要一起改（tests/payroll-status.test.js 第 2、5 段會抓到 elec_stale 不一致）。 */
    let hol = null;
    try { hol = payOtDailyOn(ym) ? payReadNoCreate_('hol_emp') : null; } catch (e) { return { ok: false, error: 'status_read_failed' }; }
    try { elecStale = payRunElecStale_(mine, ym, st, hol ? payElecFp_(hol, ym, st) : ''); } catch (e) { elecStale = false; }
  }
  const resS = { ok: true, ym: ym, store: st, status: status, rows: mine.length, run_at: at, elec_stale: elecStale };
  if (payCarryOn_(ym)) {   // 自訂加扣沿用（2026-12 起才帶、才讀表）：一樣用不建分頁的讀法，每張表最多讀一次；讀不到＝查不到，不可以當成沒過期
    const memo = { run: runs };
    try { resS.carry_stale = status === 'draft' && payRunCarryStale_(mine, ym, st, function (k) { return memo[k] || (memo[k] = payReadNoCreate_(k)); });
      resS.run_ver = mine.length ? payRunVer_(ym, st, mine, memo.item || (memo.item = payReadNoCreate_('item'))) : ''; }   // 匯出、列印、鎖定前畫面拿來比（2026-12-29）
    catch (e) { return { ok: false, error: 'status_read_failed' }; }
  }
  return resS;
}
/** 讀分頁但不建分頁（payroll_status；節日表推送的試推／不寫路徑與 payroll_holiday_own_list，2026-11-25）：分頁不存在＝[]；開試算表、查分頁、讀格子丟例外 → 照樣丟給呼叫端。
 *  用這一次 getSheetByName 拿到的分頁物件直接讀格子（同 payRead 的 readSheetAsObjects＋stripRowIndex），不經 payRead／paySheet：
 *  以前預查丟例外會被吞掉、落回 payRead → paySheet，分頁不存在時就建分頁＋寫表頭（Codex 複審 SHOULD-FIX 2，2026-11-22）。
 *  不讀也不寫請求內快取（PAY_READ_CACHE／PAY_RAW_CACHE）；payRead／paySheet 給其他路徑的行為不變。 */
function payReadNoCreate_(kind) {
  const sh = getSS().getSheetByName(PAY_SHEET_NAME[kind]);
  if (!sh) return [];
  return readSheetAsObjects(sh).rows.map(stripRowIndex);
}

/* 每天 06:00 自動重算草稿（Eason 2026-11-17）：有薪資主檔的門市，重算「本月（算到昨天）」。
   上個月只在草稿還停在月中數字（as_of 有值）時換成整月一次；已經是整月的上個月草稿不再每天重寫——
   會計看過的數字不可以無聲被換掉，鎖定前的重算比對（payLockStale_）才提醒得到（獨立審查 #1）。
   已鎖定的月份不碰；任何一家失敗只記通知匣，不影響其他家。觸發器用 payroll_rest_trigger_setup 一起建。
   2026-12-09 排程修正（只動順序與守門，算法 handlePayrollCalc／payCalcOne 一個字沒動）：
   ①先把「要算的店月」整理好再開始計時：已鎖定、整月的上個月、1 號的本月本來就不算，不再被時間守門列成失敗（以前已鎖的 11 月也進告警）。
   ②本月優先、草稿最舊（run_at 最早）的店先算＝昨天沒輪到的店今天排最前面；上個月的月中草稿排在本月之後。
   ③時間不夠時排一個幾分鐘後的一次性觸發器（payAsOfDailyCont）接著算，同一時間最多一個、一天最多接 PAY_ASOF_CONT_MAX_ 次，
     每次都要有進展才再接；接續狀態放指令碼快取（不新增指令碼屬性：光復已滿 50 個）。
   ④告警只在最後一次發：真的算失敗的＋到最後都沒輪到的。 */
var PAY_ASOF_BUDGET_MS_ = 270000;                 // 每次觸發器開始新的一家前，已經跑超過這麼久就停（Apps Script 單次上限 6 分鐘）
var PAY_ASOF_CONT_FN_ = 'payAsOfDailyCont';      // 接續用的一次性觸發器 handler
var PAY_ASOF_CONT_DELAY_MS_ = 3 * 60 * 1000;     // 幾分鐘後接續
var PAY_ASOF_CONT_MAX_ = 6;                       // 一天最多接續幾次（加上 06:00 那次，最多 7 次）
var PAY_ASOF_CHAIN_KEY_ = 'PAY_ASOF_CHAIN';      // 指令碼快取鍵：{day, hop, err:{'店 月':'原因'}}（不是指令碼屬性）
function payAsOfDaily() { return payAsOfRun_(false); }
/** 接續那幾次：先刪掉觸發自己的一次性觸發器（不留殘骸），再接著算 */
function payAsOfDailyCont() {
  try { ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === PAY_ASOF_CONT_FN_) ScriptApp.deleteTrigger(t); }); } catch (e) { Logger.log('asof cont cleanup: ' + e); }
  return payAsOfRun_(true);
}
/** run_at（字串或被試算表轉成的日期）→ 毫秒；讀不出來＝0（當成最舊，排最前面） */
function payAsOfMs_(v) {
  if (v && typeof v === 'object' && typeof v.getTime === 'function') { const n = v.getTime(); return isNaN(n) ? 0 : n; }
  const n = Date.parse(String(v || ''));
  return isNaN(n) ? 0 : n;
}
/** 今天要算的店月（只讀，不計時）。cont＝接續的那幾次：本月草稿今天已經算過的不再算。回 [{st, ym, k}]，本月在前（草稿舊的先）、上個月在後。 */
function payAsOfTasks_(today, cont) {
  const cur = today.slice(0, 7), prev = pnlPrevYm_(cur);
  const masters = payRead('master'), day0 = Date.parse(today + 'T00:00:00+08:00');
  const curT = [], prevT = [], seen = {};
  let i = 0, runsAll = null;   // run 表等真的有店要看才讀（讀表順序同改版前：主檔、門市、草稿）
  payRead('store').filter(function (s) { return String(s.active).toLowerCase() !== 'false'; }).forEach(function (s) {
    const st = payStore(s.code);
    if (!masters.some(function (m) { return payInRoster_(m, st, cur) || payInRoster_(m, st, prev); })) return;   // 沒主檔的店不算
    [prev, cur].forEach(function (ym) {
      const k = st + ' ' + ym;
      if (seen[k]) return;
      seen[k] = true;
      if (!runsAll) runsAll = payRead('run');
      const runs = runsAll.filter(function (r) { return String(r.ym) === ym && payStore(r.store) === st; });
      if (runs.length && String(runs[0].status) === 'final') return;                                     // 已鎖定：不算、也不是失敗
      if (ym === prev && !runs.some(function (r) { return payDateStr(r.as_of); })) return;                // 上個月：只把月中草稿換成整月
      if (ym === cur && today.slice(8, 10) === '01') return;
      let at = 0;
      runs.forEach(function (r) { const n = payAsOfMs_(r.run_at); if (n > at) at = n; });
      if (cont && ym === cur && at >= day0) return;                                                       // 接續：今天已經算過
      (ym === cur ? curT : prevT).push({ st: st, ym: ym, k: k, at: at, i: i++ });
    });
  });
  curT.sort(function (a, b) { return (a.at - b.at) || (a.i - b.i); });
  return curT.concat(prevT);
}
function payAsOfChainGet_(today) {
  try {
    const raw = CacheService.getScriptCache().get(PAY_ASOF_CHAIN_KEY_);
    const o = raw ? JSON.parse(raw) : null;
    return o && o.day === today && typeof o.hop === 'number' ? { day: o.day, hop: o.hop, err: (o.err && typeof o.err === 'object') ? o.err : {} } : null;
  } catch (e) { return null; }
}
/** 排下一次接續：先刪掉同名的（同一時間最多一個），再建一個。快取寫不進去就不接（沒有次數上限可數）。成功回 true。 */
function payAsOfSchedule_(chain) {
  try { CacheService.getScriptCache().put(PAY_ASOF_CHAIN_KEY_, JSON.stringify(chain), 21600); } catch (e) { return false; }
  try {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === PAY_ASOF_CONT_FN_) ScriptApp.deleteTrigger(t); });
    ScriptApp.newTrigger(PAY_ASOF_CONT_FN_).timeBased().after(PAY_ASOF_CONT_DELAY_MS_).create();
    return true;
  } catch (e) {
    Logger.log('asof schedule: ' + e);
    try { CacheService.getScriptCache().remove(PAY_ASOF_CHAIN_KEY_); } catch (e2) { /* 6 小時後自己過期 */ }
    return false;
  }
}
function payAsOfRun_(cont) {
  const today = todayTaipeiStr();
  const fails = [], done = [], left = [];
  const t0 = Date.now();
  /* 接續：快取的接續紀錄是今天的才算數；不見了（過期、被清）＝這次照算，但不再往下接（沒有次數可數，免得無限接） */
  const chain = cont ? payAsOfChainGet_(today) : null;
  const errPrev = chain ? chain.err : {};
  const errNow = {};
  payAsOfTasks_(today, cont).forEach(function (t) {
    if (Object.prototype.hasOwnProperty.call(errPrev, t.k)) return;                  // 前幾次已經算失敗的不再重試（最後一起報）
    if (Date.now() - t0 > PAY_ASOF_BUDGET_MS_) { left.push(t.k); return; }
    try {
      const r = handlePayrollCalc({ admin_key: CONFIG.ADMIN_KEY, ym: t.ym, store: t.st });
      if (!r || !r.ok) { if (!r || r.error !== 'locked') { const why = ((r && (r.message || r.error)) || 'calc_failed') + (r && r.error === 'master_dup_emp' && t.ym === today.slice(0, 7) ? '。該店加班時數暫用上次成功的數字' : ''); fails.push(t.k + '：' + why); errNow[t.k] = String(why); } }
      else done.push(t.k);
    } catch (err) { fails.push(t.k + '：' + err); errNow[t.k] = String(err); }
  });
  const out = { done: done, fails: fails, ms: Date.now() - t0 };
  const hop = cont ? (chain ? chain.hop + 1 : PAY_ASOF_CONT_MAX_ + 1) : 1;           // 這次之後是第幾次接續
  if (left.length) {
    out.left = left;
    const err = {};
    Object.keys(errPrev).forEach(function (k) { err[k] = errPrev[k]; });
    Object.keys(errNow).forEach(function (k) { err[k] = errNow[k]; });
    if ((done.length || fails.length) && hop <= PAY_ASOF_CONT_MAX_ && payAsOfSchedule_({ day: today, hop: hop, err: err })) {
      out.cont = hop;                                                                 // 交給下一次，告警等最後一次再發
      return out;
    }
  }
  if (cont) { try { CacheService.getScriptCache().remove(PAY_ASOF_CHAIN_KEY_); } catch (e) { /* 6 小時後自己過期 */ } }
  const all = Object.keys(errPrev).map(function (k) { return k + '：' + errPrev[k]; }).concat(fails)
    .concat(left.map(function (k) { return k + '：今天沒算到（時間不夠，已接續 ' + Math.min(hop - 1, PAY_ASOF_CONT_MAX_) + ' 次），明天排最前面'; }));
  if (all.length) { try { payInboxNotify_('薪資草稿每日重算有店失敗', all.join('\n'), 'asof-fail-' + today, '薪資草稿', 'payasof'); } catch (e) { Logger.log('asof notify: ' + e); } }
  return out;
}

function handlePayrollItemUpsert(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const it = body.item;
  if (!it || !it.ym || !it.emp_id) return { ok: false, error: 'item_required' };
  // （2026-11-04 夜間 QA）已定案（final）的月份不能再偷加／改明細項；要改先解鎖（會寫稽核）。
  const itRuns = payRead('run').filter(function (r) { return String(r.ym) === String(it.ym) && payStore(r.store) === payStore(it.store); });
  if (itRuns.length && String(itRuns[0].status) === 'final') {
    return { ok: false, error: 'finalized', message: String(it.ym) + ' 已定案，請先解鎖再改明細項' };
  }
  if (!body.remove) it.source = 'manual';
  if (!payReplaceKeep_('item', function (i) {
    return !(String(i.ym) === String(it.ym) && String(i.emp_id) === String(it.emp_id) &&
             String(i.item_key) === String(it.item_key) && String(i.source) === 'manual');
  }, body.remove ? [] : [it])) return PAY_BUSY_;
  return { ok: true };
}

function handlePayrollFinalize(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || ''), lock = !!body.lock;
  if (!lock && !body.reason) return { ok: false, error: 'reason_required', message: '解鎖必須填原因' };
  const stF = payStore(body.store);
  payTmMark_('fin.auth');   // 分段計時（PAY_TIMING；沒開＝什麼都不做）：守門＋驗金鑰
  /* 已經鎖定的月份再送鎖定（F21，Eason 2026-11-19）：通常是前端回應半路斷掉後又送一次。直接回 ok＋already:true，
     不跑鎖定前的檢查、不再寫第二筆 lock 稽核、不動損益快照（重送的請求可能沒帶快照，照舊流程會把第一次的快照清掉）。
     寫鎖裡面還會再看一次（兩個請求幾乎同時到）。解鎖不在這次範圍，照舊。 */
  if (lock) {
    const mineF = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === stF; });
    if (payMonthAllFinal_(mineF, ym, stF)) return { ok: true, ym: ym, status: 'final', count: mineF.length, already: true };
    const dupR = payDupEmp_(mineF);   // 草稿裡同一個編號有兩列（改動前留下的、或直接改試算表）：名單也還重複＝講清楚是誰；名單已經改好＝草稿是舊的，照 stale_run 重算
    if (dupR.length) {
      const dupM = payDupEmp_(payRead('master').filter(function (m) { return payInRoster_(m, stF, ym); }));
      return dupM.length ? payDupEmpErr_(dupM) : { ok: false, error: 'stale_run', list: [], message: '草稿裡同一個員工編號有兩列（' + dupR.map(payDupEmpLine_).join('；') + '），不能直接鎖定。請重新計算、確認新數字後再鎖定。' };
    }
  }
  /* 月中草稿不能鎖定（Eason 2026-11-17）：本月還沒過完，草稿是「算到昨天」的數字；整個月過完、草稿變回整月算法才能鎖。解鎖不擋。 */
  if (lock && String(ym) >= PAY_ASOF_FROM) {
    if (String(ym) >= todayTaipeiStr().slice(0, 7)) return { ok: false, error: 'month_not_over', message: ym + ' 還沒過完，現在的數字只算到昨天，不能鎖定。請等這個月過完再鎖定。' };
    if (payRead('run').some(function (r) { return String(r.ym) === ym && payStore(r.store) === stF && payDateStr(r.as_of); }))
      return { ok: false, error: 'stale_run', list: [], message: '草稿還是月中（只算到某一天）的數字，不能直接鎖定。請按「重新計算」換成整月數字、確認後再鎖定。' };
  }
  if (lock && payCarryOn_(ym)) { const cg = payCustomLockGate_(body, ym, stF); if (cg) return cg; }   // 自訂加扣（2026-12 起）：畫面看到的要跟現況一致、而且都存好了
  if (lock && payCarryOn_(ym)) { const vg = payRunVerGate_(body, payRead('run'), payRead('item'), ym, stF); if (vg) return vg; }   // 畫面上那份薪資要就是現在這份草稿（2026-12-29；寫鎖內重讀再比一次）
  payTmMark_('fin.precheck');   // 已鎖定、月中草稿
  /* 主檔金額未填不能鎖定（2026-12-02 同仁名單自動同步：自動帶入的新人金額是空白，不能默默用 0 元定案）。
     PAY_MSYNC_FROM 以前的月份不擋（跟改版前一樣）；解鎖不擋。 */
  if (lock && String(ym) >= PAY_MSYNC_FROM) {
    const runsA = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === stF; });
    let inpA = [];
    try { inpA = payRead('input'); } catch (e) { inpA = []; }
    const ovrA = function (id) {
      const x = inpA.filter(function (r) { return String(r.ym) === ym && payStore(r.store) === stF && String(r.emp_id).trim() === id; }).pop();
      return x ? payNum(x.wage_override) : 0;
    };
    const mstA = payRead('master'), dupA = payDupEmp_(mstA.filter(function (m) { return payInRoster_(m, stF, ym); }));   // 名單有兩列同編號（題 4）：不鎖，直接講是哪個編號、哪幾位。放在本來就要讀主檔的地方，讀表順序不變
    if (dupA.length) return payDupEmpErr_(dupA);
    const missA = payMasterAmountMissing_(payMasterLive_(mstA, stF, ym), runsA, ym, stF, ovrA);
    // 只有金額沒填＝訊息跟改版前一字不差；有健保眷屬人數不合格才換開頭那句（error 代碼不變，畫面照舊顯示 message）
    if (missA.length) return { ok: false, error: 'master_amount_missing', list: missA,
      message: (missA.some(function (x) { return x.field === 'health_dep' || x.field === 'health_ins_dep'; })
        ? '下面這幾位薪資主檔有金額沒填、或健保眷屬人數不合格，不能鎖定。請到「員工設定」改好、儲存，重新計算後再鎖定：\n'
        : '下面這幾位薪資主檔的金額還沒填，算出來會是 0 元，不能鎖定。請到「員工設定」填好、儲存，重新計算後再鎖定：\n')
        + missA.map(function (x) { return x.name + '（' + x.emp_id + '）：' + (x.field === 'health_dep' ? '健保眷屬人數不合格：' + x.value : x.field === 'health_ins_dep' ? '有填健保眷屬人數但健保費（本人）空白' : x.field === 'base' ? '正職底薪' : '計時時薪'); }).join('\n') };
  }
  // 選舉假名單：在草稿比對之前固定一份快照（後面的試算、補休檢查都用這一份），寫鎖內再跟表上現況比一次（Codex B1、複審 K1a）
  PAY_ELEC_PIN_ = null;
  const ELEC_FP0 = (lock && payElecOn_(ym)) ? payElecFp_((PAY_ELEC_PIN_ = payHolEmpRows_().slice()), ym, stF) : null;
  // 要定案的草稿：比對前記下內容指紋，寫鎖內確認還是同一份（另一個重算在中間換掉草稿就不鎖，Codex 複審 K1b）
  const RUN_SIG0 = lock ? payRunSig_(payRead('run'), ym, stF) : null;
  try {
  /* 草稿不是用現在的名單算的（存名單後重算失敗、舊草稿還在，Codex 第三次 B1）：金額可能一樣、只差提醒，重算比對抓不到 → 直接擋，前端照 stale_run 自動重算。
     沒有名單、舊草稿沒有指紋欄 → '' === ''，不擋（跟改版前一樣）。 */
  if (ELEC_FP0 !== null && payRunElecStale_(payRead('run'), ym, stF, ELEC_FP0))
    return { ok: false, error: 'stale_run', list: [], message: '試算後選舉假名單有改過，不能直接鎖定。請重新計算、確認新數字後再鎖定。' };
  /* 鎖定前用最新資料重算比對（Eason 2026-11-09）：試算後主檔、打卡或假單改過，就不鎖舊數字，前端會自動重算給人看過再鎖。解鎖不擋。
     起始月份 PAY_LOCK_RECHECK_FROM（2026-10；薪酬挑錯第 8 項，Eason 2026-11-11 確認），2026-09 以前的月份不動。 */
  payTmMark_('fin.sig');   // 選舉假名單快照、草稿指紋
  let LOCK_FREE = null;   // 鎖定前重算認定「本月沒有任何出勤資料」的人（paySchedFree_）；沒跑重算＝null＝班表查不到照舊全擋
  let LOCK_SUP = null;   // r7：後端從定案草稿列組的請款逐筆（2026-11 起），存快照時取代畫面送來的請款欄位
  let LOCK_ANNUAL = null;   // PAY-1 第 7 輪 R2：鎖定前重算的特休折算提醒（工號 → 文字）；沒跑重算＝null＝不補
  if (lock && !payLockRecheckOn(ym)) {   // 職務加給（Codex 第二輪擋項 7）：舊月份只比職能／職務明細；主檔沒有職務加給欄＝不做
    const st7 = payAllowOnlyStale_(body, ym, stF);
    if (st7.error) return { ok: false, error: 'recheck_failed', message: '鎖定前重算比對失敗，這次沒有鎖定，請再按一次：' + st7.error };
    if (st7.list.length) return { ok: false, error: 'stale_run', list: st7.list,
      message: '試算後資料有改過，下面的同仁和目前的草稿不同，不能直接鎖定。請重新計算、確認新數字後再鎖定：\n' + st7.list.slice(0, 30).map(function (x) { return x.name + '：職能津貼／職務加給明細不同'; }).join('\n') };
  }
  if (lock && payLockRecheckOn(ym)) {
    const stale = payLockStale_(body, ym, stF);
    payTmMark_('fin.recheck_cmp');   // 鎖定前試算之後：逐人比對、請款逐筆（試算本身記在 calc.*）
    if (stale.qtr) return stale.qtr;
    if (stale.error) return { ok: false, error: 'recheck_failed', message: '鎖定前重算比對失敗，這次沒有鎖定，請再按一次：' + stale.error };
    if (stale.list.length) return { ok: false, error: 'stale_run', list: stale.list,
      message: '試算後資料有改過，下面的同仁和目前的草稿不同，不能直接鎖定。請重新計算、確認新數字後再鎖定：\n' + stale.list.slice(0, 30).map(function (x) {
        if (x.is_new) return x.name + '：草稿沒有這個人';
        return x.name + '：' + (x.money ? '實付 ' + x.old_net + ' → ' + x.new_net : x.allow ? '職能津貼／職務加給明細不同' : '加班單或補休檢查結果不同');
      }).join('\n') + (stale.list.length > 30 ? '\n…共 ' + stale.list.length + ' 人' : '') };
    /* r3（Codex 擋項 3）：草稿的請款跟現在重算的不同，或畫面送來算快照用的請款（xclaim_fp）跟重算不同 → 不鎖、不存那份快照；
       前端照 stale_run 自動重算。舊前端沒送 xclaim_fp＝只比草稿。2026-10 以前、沒有跨店的店：摘要都是空的，不會擋。 */
    /* r7：只比後端自己的資料（草稿 vs 重算，兩邊都在重算名單裡的人）。畫面送的請款指紋（r3）不再當擋的依據——
       快照完全由後端從定案的草稿列產生，畫面那份不用了；草稿有、重算沒有的人照正式版放行。 */
    if (stale.claim)
      return { ok: false, error: 'stale_run', list: [], message: '試算後資料有改過，不能直接鎖定。請重新計算、確認新數字後再鎖定。' };
    LOCK_SUP = { rows: stale.sup_rows, err: stale.sup_err || '', legacy: stale.sup_legacy || [], unknown: stale.sup_unknown || [] };
    LOCK_FREE = stale.free || null;
    LOCK_ANNUAL = stale.annual_chk || null;
  }
  payTmMark_('fin.recheck_cmp');
  /* 補休帳是負的不能鎖定（Eason 2026-11-01：不自動扣，擋住鎖定）。解鎖不擋。 */
  if (lock && ym >= PAY_COMP_MONTHLY_FROM) {
    const bkF = payCompMonthBook(ym);
    const neg = payCompNegatives(ym, stF, bkF);
    /* 支援店帳號那段沒讀全（2026-12-01，payCompXsup_）：讀不到的單不當 0（當 0 會把欠補休的人放過、或把有加班的人誤擋）→ 不鎖、請再按一次。
       只看這次檢查到的同仁裡有支援店帳號、而且那段讀不到的；沒有支援店帳號的店這段永遠是空的（跟改版前一樣）。 */
    const xErr = typeof bkF.xErrIds === 'function' ? bkF.xErrIds() : [];
    if (xErr.length) return { ok: false, error: 'recheck_failed', list: [],
      message: '有 ' + xErr.length + ' 位同仁在支援店帳號的加班單或補休沒讀到，補休帳檢查沒做完，這次沒有鎖定，請再按一次' };
    if (neg.length) return { ok: false, error: 'comp_negative', list: neg,
      message: '補休帳是負的，不能鎖定（請補核准加班申請，或把多請的補休改成其他假別）：\n' + neg.map(payCompNegLine).join('\n') };
    /* 選舉假名單上的正職，補休帳讀表失敗（讀不到那家店的申請／請假表、日別查詢出錯）→ 選舉日的加班可能被當成可抵、變負的帳看不到 → 不鎖（Codex 第三次 S2）。
       只看名單上的人：沒有名單時這段不做任何事（跟改版前一樣）。 */
    if (ELEC_FP0) {
      const errIds = payCompElecErrIds_(ym, stF, bkF);
      if (errIds.length) return { ok: false, error: 'recheck_failed', list: [], message: '選舉假名單上有 ' + errIds.length + ' 位同仁的補休帳沒讀到，這次沒有鎖定，請再按一次' };
    }
  }
  payTmMark_('fin.comp');   // 補休帳
  /* 補休抵不掉不能鎖定（出勤規範 4-6、4-10）：休息日第 3 小時起、例假、國定假日的加班不能抵，多請的補休要改成其他假別。解鎖不擋。 */
  if (lock && payOtDailyOn(ym)) {
    let xotErr = 0;   // 補休抵加班（PAY_COMP_XOT_FROM 起才會有）：草稿 ot_info.comp_xerr＝支援店帳號的補休沒讀全（上面重算比對已確認草稿跟現在重算的這個旗標一致）
    const over = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === stF; }).map(function (r) {
      let o = {}; try { o = JSON.parse(r.ot_info || '{}') || {}; } catch (e) { o = {}; }
      if (o.comp_xerr) xotErr++;
      return { name: r.name, h: payNum(o.comp_over_h) };
    }).filter(function (x) { return x.h > 0; });
    if (xotErr) return { ok: false, error: 'recheck_failed', list: [],   // 讀不到不當 0：沿用補休帳（r7）支援店帳號讀不到的同一句，不鎖、請再按一次
      message: '有 ' + xotErr + ' 位同仁在支援店帳號的加班單或補休沒讀到，補休帳檢查沒做完，這次沒有鎖定，請再按一次' };
    if (over.length) return { ok: false, error: 'comp_over', list: over,
      message: '下面的同仁補休比可以抵的加班多，不能鎖定（休息日第 3 小時起、例假、國定假日、選舉日的加班不能抵）。請把多請的補休改成其他假別：\n' +
        over.map(function (x) { return x.name + '：' + x.h + ' 小時'; }).join('\n') };
  }
  /* 跨帳號重複出差／請假不能鎖定（2026-11-23 主管定案 A：只擋會讓薪資重複的①②③，payDupXacctCore_ 的 pay:true）。
     看草稿 ot_info（上面 payLockStale_ 已用最新資料重算比對過；草稿之後才多出或作廢的重複會先回 stale_run 重算）。
     放在「缺加班單」前面：重複出差多出來的時數會被當成缺加班單，先講真正的原因。開關沒開（payDupXacctOn_）＝整段不看。解鎖不擋。 */
  if (lock && payDupXacctOn_(ym)) {
    const dRuns = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === stF; }).map(function (r) {
      let o = {}; try { o = JSON.parse(r.ot_info || '{}') || {}; } catch (e) { o = {}; }
      return { name: r.name, emp_id: String(r.emp_id), err: !!o.dup_xacct_err, list: (Array.isArray(o.dup_xacct) ? o.dup_xacct : []).filter(function (x) { return x && x.pay; }) };
    });
    if (dRuns.some(function (x) { return x.err; })) return { ok: false, error: 'dup_xacct_check_failed', list: [],
      message: '檢查「跨帳號重複出差／請假」失敗，這次沒有鎖定，請按「重新計算」後再鎖定一次' };
    const dup = dRuns.filter(function (x) { return x.list.length; });
    if (dup.length) {
      const lines = [];
      dup.forEach(function (x) { x.list.forEach(function (y) { lines.push('・' + y.line); }); });
      return { ok: false, error: 'dup_xacct', list: dup.map(function (x) { return { name: x.name, emp_id: x.emp_id, list: x.list }; }),
        message: PAY_DUP_XACCT_MSG_ + '\n' + lines.slice(0, 30).join('\n') + (lines.length > 30 ? '\n…共 ' + lines.length + ' 筆' : '') };
    }
  }
  /* 超過 8H 沒有核准的加班單不能鎖定（出勤規範 4-2，2026-11-11 起算）。解鎖不擋。 */
  if (lock && payOtDailyOn(ym)) {
    const noForm = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === stF; }).map(function (r) {
      let o = {}; try { o = JSON.parse(r.ot_info || '{}') || {}; } catch (e) { o = {}; }
      return { name: r.name, list: o.ot_form_missing || [] };
    }).filter(function (x) { return x.list.length; });
    if (noForm.length) return { ok: false, error: 'ot_form_missing', list: noForm,
      message: '下面的同仁當天超過 8 小時，卻沒有足夠的已核准加班單，補單前不能鎖定：\n' +
        noForm.map(function (x) { return x.name + '：' + x.list.map(function (y) { return y.date.slice(5) + ' 少 ' + payR2(y.need - y.have) + ' 小時' + (y.store_name ? '（要在' + y.store_name + '開）' : ''); }).join('、'); }).join('\n') };
  }
  payTmMark_('fin.run_gates');   // 補休抵不掉、跨帳號重複、缺加班單（看草稿 ot_info）
  /* 班表查不到不能鎖定（Eason 2026-11-06）：2026-11 起加班看班表判斷休息日／例假，
     某人某月有任何一天在排班管理發布的班表上查不到，就要先去補發布班表。解鎖不擋。 */
  if (lock && payOtDailyOn(ym)) {
    /* 名單上的正職總監不檢查班表（2026-12-02 主管「都照推薦」甲）；本月在這個單位沒有任何出勤資料的人也不檢查（2026-12-06 主管「照推薦：自動判斷」，paySchedFree_） */
    const miss = payDirSchedSkip_(ym, stF, paySchedFreeSkip_(paySchedMissingAll_(ym, stF), LOCK_FREE));
    if (miss.length) return { ok: false, error: 'sched_missing', list: miss,
      message: '下面的同仁有日子在排班管理發布的班表上查不到，不能鎖定（加班要看班表判斷休息日、例假）。請先到排班管理把那幾天排好並發布：\n' +
        miss.map(function (x) { return x.name + '：' + x.days + ' 天查不到（' + x.first.slice(5) + (x.days > 1 ? '～' + x.last.slice(5) : '') + '）'; }).join('\n') };
  }
  payTmMark_('fin.sched_missing');   // 班表查不到
  /* 有打卡但還沒核定不能鎖定（Eason 2026-11-10）：到昨天為止，本月在職同仁有成功的打卡、approved 分頁卻沒有核定紀錄。解鎖不擋。 */
  if (lock && payOtDailyOn(ym)) {
    let un;
    try { un = payUnapprovedAll_(ym, stF); } catch (err) { return { ok: false, error: 'unapproved_check_failed', message: '檢查「有打卡沒核定」失敗，這次沒有鎖定，請再按一次：' + err }; }
    if (un.length) return { ok: false, error: 'unapproved', list: un,
      message: '還有 ' + un.length + ' 天有打卡但沒核定，請主管先核定完再鎖定：' +
        un.slice(0, 30).map(function (x) { return (+x.date.slice(5, 7)) + '/' + (+x.date.slice(8, 10)) + ' ' + x.name; }).join('、') + (un.length > 30 ? ' 等' : '') };
  }
  payTmMark_('fin.unapproved');   // 有打卡沒核定
  /* 請假單和請假登記對不上不能鎖定（1113 紅燈 a1，Eason 2026-11-13 選 A；PAY_LEAVE_MATCH_FROM 起）：已核准的假單那天沒登記、或登記了卻沒有已核准的單。解鎖不擋。 */
  if (lock && payLeaveMatchOn(ym)) {
    let lm;
    try { lm = payLeaveMismatch_(ym, stF); } catch (err) { return { ok: false, error: 'leave_mismatch_check_failed', message: '檢查「請假單和請假登記對不上」失敗，這次沒有鎖定，請再按一次：' + err }; }
    if (lm.length) return { ok: false, error: 'leave_mismatch', list: lm,
      message: '下面 ' + lm.length + ' 筆請假單和請假登記對不上，不能鎖定（請假單有、請假登記沒有＝請主管把那天重新核定一次；請假登記有、請假單沒有＝請同仁補請假單，或主管重新核定改掉那天的登記）：\n' +
        lm.slice(0, 30).map(payLeaveMismatchLine_).join('\n') + (lm.length > 30 ? '\n…共 ' + lm.length + ' 筆' : '') };
  }
  payTmMark_('fin.leave_mismatch');   // 請假單對不上
  /* 核定之後又核准的單、還沒重新核定不能鎖定（2026-12-10 主管「開工，都照推薦」題 1A、題 6；PAY_REDO_FROM 起；R1 加班單沒算進核定、R3 跟別的帳號的出差／請假重疊）。
     直接讀現在的核定與申請單（不看草稿）；讀不到＝不鎖、請再按一次（不當成沒有）。緊急關閉＝redo_lock_bypass_set。解鎖不擋。 */
  if (lock && payRedoOn_(ym) && !payRedoBypassed_()) {
    let rd;
    try { rd = payRedoLock_(ym, stF); } catch (err) { return { ok: false, error: 'redo_check_failed', message: '檢查「核定之後又核准的單」失敗，這次沒有鎖定，請再按一次：' + err }; }
    if (rd) return rd;
  }
  /* 疑似曠職還沒處理不能鎖定（2026-11-26 開工確認第 8 題 A）：開關開、這個月有 ≥ 生效日的日子才看；看草稿 ot_info.kz_suspect
     （上面 payLockStale_ 已用最新資料重算比對過，疑似清單跟草稿不同會先回 stale_run）。訊息＝句 22。解鎖不擋。 */
  if (lock && payKzMonth_(ym, payKzFrom_()) && payKzLockBlockOn_()) {   // KUANGZHI_LOCK_BLOCK＝on 才擋（預設不擋、只在薪資頁提醒）
    const kzList = [];
    payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === stF; }).forEach(function (r) {
      let o = {}; try { o = JSON.parse(r.ot_info || '{}') || {}; } catch (e) { o = {}; }
      (o.kz_suspect || []).forEach(function (d) { kzList.push({ date: String(d), name: String(r.name || ''), emp_id: String(r.emp_id) }); });
    });
    kzList.sort(function (a, b) { return a.date.localeCompare(b.date) || a.emp_id.localeCompare(b.emp_id); });   // 日期、工號（不靠姓名的語系排序）
    if (kzList.length) return { ok: false, error: 'kz_suspect', list: kzList,
      message: '下面 ' + kzList.length + ' 天是疑似曠職還沒處理，不能鎖定（請主管補單、核定，或認定曠職；班表排錯的請先改班表並發布）：' +
        kzList.map(function (x) { return (+x.date.slice(5, 7)) + '/' + (+x.date.slice(8, 10)) + ' ' + x.name; }).join('、') };
  }
  payTmMark_('fin.kz');   // 疑似曠職
  /* 打卡正本在 Mac mini 時（G＋備援，RelayG.gs）：mini 和 Google 這個月的打卡筆數要一致才能鎖（Eason 2026-11-15 選「擋下」）。解鎖不擋。 */
  if (lock && typeof payGReconBlock_ === 'function' && typeof relayGMode_ === 'function' && relayGMode_().on) {   // 沒切換＝完全不看、不多開試算表（Fable 審查 A2）
    let gb = null;
    try { const gss = payClockSS(stF, true); gb = payGReconBlock_(ym, gss ? gss.getId() : ''); }
    catch (err) { gb = { error: 'g_recon_check_failed', message: '檢查打卡正本對帳失敗，這次沒有鎖定，請再按一次：' + err }; }
    if (gb) return { ok: false, error: gb.error, message: gb.message };
  }
  payTmMark_('fin.g_recon');   // 打卡正本對帳
  /* 健保扣款跟上個月已鎖定的不同 → 先確認再鎖（Codex 2026-12-11 擋項①，見 payHchgList_）。解鎖不擋。
     放在所有「擋下不能鎖」的檢查（重算比對、補休、重複、缺單、有打卡沒核定、請假對帳、核定之後又核准的單 redo_days、疑似曠職、打卡正本對帳）之後、寫入鎖之前：
     ①草稿已確定是用最新主檔算的；②會計只在其他檢查都過了才被問，按確定後重送仍會把上面每一道再檢查一次（confirm_health 只放行這一道）；
     ③被上面任何一道擋下時還沒走到這裡，不會先問健保又被擋、白白用掉確認（2026-12-11 合 #329 鎖月擋時移到這裡，原本在重算比對之後）。 */
  let HCHG_NOTE = '';
  /* 第二輪（Codex r2 ③）：有填眷屬的人在 PAY_HCHG_FROM 以前的月份也要看（'nodep'）；沒人填眷屬、月份又早於 PAY_HCHG_FROM → 不讀 run／item（跟改版前一樣） */
  const mstH = lock ? payMasterLive_(payRead('master'), stF, ym) : null;
  if (lock) { const dupH = payDupEmp_(mstH.filter(function (m) { return payInRoster_(m, stF, ym); })); if (dupH.length) return payDupEmpErr_(dupH); }   // 2026-11 以前的月份在這裡擋（上面那道從 PAY_MSYNC_FROM 起才讀主檔）
  if (lock && (String(ym) >= PAY_HCHG_FROM || Object.keys(payHchgDep_(mstH, stF)).length)) {
    const hc = payHchgList_(payRead('run'), payRead('item'), ym, stF, mstH);
    if (hc.list.length && String(body.confirm_health || '') !== hc.sig)
      return { ok: false, error: 'health_changed', list: hc.list, sig: hc.sig, prev_ym: hc.prev_ym, message: payHchgMsg_(hc) };
    if (hc.list.length) HCHG_NOTE = payHchgNote_(hc);
  }
  /* 自訂加扣沿用上個月（2026-12-28，2026-12 起）：資料壞掉的擋；有沿用項要會計看過清單再鎖（confirm_carry＝清單指紋）。
     放在健保確認旁邊、所有「擋下不能鎖」的檢查之後：草稿已確定是用最新的沿用值算的。解鎖不看。 */
  if (lock && payCarryOn_(ym)) {
    const cl = payCarryLock_(ym, stF, payRead('run'), body.confirm_carry);
    if (cl && !cl.ok) return cl;
    if (cl) HCHG_NOTE = cl.note + (HCHG_NOTE ? '；' + HCHG_NOTE : '');
  }
  let n = 0, savedSnap = null, already = false, elecChanged = false, runChanged = false, carryChanged = false, verStop = null;
  /* 稽核與損益快照也是「讀整張再寫回」的共用分頁，和鎖定狀態放在同一把鎖裡，兩店同時定案才不會互相蓋掉（2026-11-10）。 */
  if (!payWriteLocked_(['run', 'audit', 'cost_snapshot'], function () {
    const rows = payRead('run');
    if (lock && payMonthAllFinal_(rows, ym, stF)) {   // F21：等鎖的這段時間另一個請求已經鎖好了
      already = true;
      n = rows.filter(function (r) { return String(r.ym) === ym && payStore(r.store) === stF; }).length;
      return;
    }
    /* 選舉假名單在上面的草稿比對、補休檢查之後被改了（Codex B1）：那些檢查用的是舊名單 → 不鎖，前端照 stale_run 自動重算 */
    if (lock && ELEC_FP0 !== null) { PAY_ELEC_PIN_ = null; payInvalidate('hol_emp'); if (payElecFp_(payHolEmpRows_(), ym, stF) !== ELEC_FP0 || payRunElecStale_(rows, ym, stF, ELEC_FP0)) { elecChanged = true; return; } }
    if (lock && payRunSig_(rows, ym, stF) !== RUN_SIG0) { runChanged = true; return; }   // 草稿在比對之後被換掉
    /* 自訂加扣沿用（2026-12 起）：鎖外比對（payLockStale_）之後，上個月的自訂項、本月的「不沿用」、上個月的鎖定狀態或到離職日被改了 → 不鎖（同上面選舉假名單）。
       三張表在這把鎖裡重讀，不用鎖外讀過的那份。 */
    if (lock && payCarryOn_(ym)) { ['input', 'item', 'master'].forEach(payInvalidate); if (payRunCarryStale_(rows, ym, stF)) { carryChanged = true; return; } }
    if (lock && payCarryOn_(ym) && (verStop = payRunVerGate_(body, rows, payRead('item'), ym, stF))) return;
    if (lock) {   // 鎖外檢查之後，名單才變成兩列同編號（或編號空白）：真正寫 final 之前再看一次現在的主檔（題 4）。2026-12 起上面沿用那段剛在這把鎖裡重讀過主檔，不用再讀
      if (!payCarryOn_(ym)) payInvalidate('master');
      const dupL = payDupEmp_(payRead('master').filter(function (m) { return payInRoster_(m, stF, ym); }));
      if (dupL.length) { verStop = payDupEmpErr_(dupL); return; }
    }
    rows.forEach(function (r) { if (String(r.ym) === ym && payStore(r.store) === stF) { r.status = lock ? 'final' : 'draft'; n++; if (lock && LOCK_ANNUAL) payRunKeepAnnualChk_(r, LOCK_ANNUAL); } });
    if (n) payReplaceAll('run', rows);
    if (!n) return;
    payAppend('audit', [{ ts: nowTaipeiIso(), ym: ym, action: lock ? 'lock' : 'unlock',
                          operator: String(body.operator || 'admin'), reason: String(body.reason || '') + (HCHG_NOTE ? (body.reason ? '；' : '') + HCHG_NOTE : ''), store: stF }]);
    /* 損益系統快照（T14，Eason 2026-09-25 選方案 C）：只在「鎖定」（不是解鎖）且前端有送
       cost_snapshot 時才寫新快照。鎖定本身在上面已經完成了，快照寫入失敗絕對不可以讓鎖定
       失敗——try/catch 接住，失敗只記一筆稽核方便之後追查，不影響這次呼叫的回應。
       ⚠ 2026-09-25 審查修正：兩種情況要清掉「舊快照殘留」，否則端點會把上一輪鎖定留下的
       舊數字誤當成這次的答案繼續回傳——①解鎖時（這個月不再是定案數字）②鎖定但沒送
       cost_snapshot（沒有新資料可信，寧可讓端點誠實回 NO_SNAPSHOT，也不要用舊資料充數）。
       移除同樣包 try/catch，失敗不影響鎖定/解鎖本身。 */
    if (lock && body.cost_snapshot) {
      try {
        /* r7：請款逐筆一律用後端的（LOCK_SUP.rows）。只有組請款丟例外（rows＝null）才退回畫面送的，並在這裡（鎖月寫鎖內、真的採用畫面那份時）記稽核；
           舊草稿退路（sup_legacy）也記一筆。稽核寫不進去至少留執行紀錄。 */
        const xaud = function (action, reason) {
          try { payAppend('audit', [{ ts: nowTaipeiIso(), ym: ym, action: action, operator: String(body.operator || 'admin'), reason: String(reason).slice(0, 300), store: stF }]); }
          catch (auditErr) { try { console.error(action + ' 稽核寫入失敗：' + stF + ' ' + ym + ' ' + reason + ' / ' + auditErr); } catch (e2) {} }
        };
        let snapIn = body.cost_snapshot;
        if (LOCK_SUP && LOCK_SUP.rows) snapIn = paySnapWithSup_(body.cost_snapshot, LOCK_SUP.rows);
        savedSnap = paySnapView_(pnlSnapshotUpsert_(ym, stF, snapIn));
        // r8：快照寫成功後才記（寫失敗只會有下面 catch 的 pnl_snapshot_fail 一筆，不會互相矛盾）
        if (LOCK_SUP && !LOCK_SUP.rows && LOCK_SUP.err) xaud('xclaim_snap_fail', '已採用畫面送的請款快照（後端組請款失敗：' + LOCK_SUP.err + '）');
        /* 舊草稿退路（r9）：工號比姓名短，原因欄 300 字一筆最多放 15 個工號、超過分多筆；第一筆寫總人數。 */
        if (LOCK_SUP && LOCK_SUP.rows && LOCK_SUP.legacy.length) {
          const L = LOCK_SUP.legacy;
          for (let i0 = 0; i0 < L.length; i0 += 15) xaud('xclaim_snap_legacy', (i0 === 0 ? '共 ' + L.length + ' 位同仁照上線前的舊草稿定案，請款是用鎖月當下的支援列補算（不含休息日／例假／國定假日／選舉日的加成，支援列被改過或清掉也補不回來），請重算或人工核對。' : '（續）') + '工號：' + L.slice(i0, i0 + 15).join('、'));
        }
        if (LOCK_SUP && LOCK_SUP.rows && LOCK_SUP.unknown.length) {
          const U = LOCK_SUP.unknown;
          for (let i0 = 0; i0 < U.length; i0 += 15) xaud('xclaim_snap_legacy', (i0 === 0 ? '有 ' + U.length + ' 位同仁照上線前的舊草稿定案，草稿當時有支援、但現在查不到支援列，請款補不回來（補算為 0），請重算或人工核對。' : '（續）') + '工號：' + U.slice(i0, i0 + 15).join('、'));
        }
      } catch (snapErr) {
        payAppend('audit', [{ ts: nowTaipeiIso(), ym: ym, action: 'pnl_snapshot_fail',
                              operator: String(body.operator || 'admin'),
                              reason: String((snapErr && snapErr.message) || snapErr), store: stF }]);
      }
    } else {
      try {
        pnlSnapshotRemove_(ym, stF);
      } catch (rmErr) {
        payAppend('audit', [{ ts: nowTaipeiIso(), ym: ym, action: 'pnl_snapshot_remove_fail',
                              operator: String(body.operator || 'admin'),
                              reason: String((rmErr && rmErr.message) || rmErr), store: stF }]);
      }
    }
  })) return PAY_BUSY_;
  payTmMark_('fin.write');   // 寫鎖內：改 run 狀態（整張重寫）、稽核、成本快照（忙碌時這段記在 rest）
  if (elecChanged) return { ok: false, error: 'stale_run', list: [], message: '試算後選舉假名單有改過，不能直接鎖定。請重新計算、確認新數字後再鎖定。' };
  if (carryChanged) return { ok: false, error: 'stale_run', list: [], message: '試算後沿用的自訂加薪／扣款有改過，不能直接鎖定。請重新計算、確認新數字後再鎖定。' };
  if (verStop) return verStop;
  if (runChanged) return { ok: false, error: 'stale_run', list: [], message: '試算後資料有改過，不能直接鎖定。請重新計算、確認新數字後再鎖定。' };
  if (!n) return { ok: false, error: 'no_run', message: ym + ' 還沒有月結資料' };
  if (already) return { ok: true, ym: ym, status: 'final', count: n, already: true };
  /* cost_snap（2026-11-13）：鎖定且快照寫成功才帶，前端鎖完不用重整就改讀快照；沒寫成功前端照舊標「即時值」。 */
  const out = { ok: true, ym: ym, status: lock ? 'final' : 'draft', count: n };
  if (lock && savedSnap) out.cost_snap = savedSnap;
  /* 鎖完不重讀（2026-12-06 主管選甲）：鎖好之後，用跟 payroll_month 同一支 payBuildRunResults 從試算表重新讀出「鎖進去的那份」，回它的指紋 run_fp。
     兩張表都先作廢本次請求的讀取快取（run 剛寫過、item 可能是鎖定前試算時讀的），讀到的就是重新整理頁面會看到的內容。
     前端拿它跟畫面上那份的指紋（payroll_month 的 run.fp）比，一樣才不重讀；不一樣、沒帶、讀失敗 → 照舊重讀整頁。
     讀到的不是每一列都 final（極少見：剛好有人解鎖）＝不帶。這段丟例外也不影響鎖定本身（已經鎖好了）。算不出指紋（沒有 computeDigest）就不讀。 */
  if (lock && payRunFpOn_()) {
    try {
      payInvalidate('run'); payInvalidate('item');
      if (payMonthAllFinal_(payRead('run'), ym, stF)) {
        const builtF = payBuildRunResults(ym, stF);
        const fpF = builtF ? payRunFp_(ym, stF, builtF.results) : '';
        if (fpF) out.run_fp = fpF;
        if (fpF && payCarryOn_(ym)) out.run_ver = payRunVer_(ym, stF, payRead('run'), payRead('item'));   // 鎖定時可能補存特休折算提醒（ot_info.annual_check）→ 版本跟鎖之前不同；鎖完不重讀的畫面要換成這個，匯出、列印才不會誤擋
      }
    } catch (fpErr) { /* 不帶指紋＝前端照舊重讀 */ }
    payTmMark_('fin.run_fp');   // 鎖好後重讀 run／item 算指紋
  }
  return out;
  } finally { PAY_ELEC_PIN_ = null; }   // 名單快照只在這次定案內有效
}
/** PAY-1 第 7 輪 R2（2026-12-25 Codex 審第 6 輪，主管同意）：舊草稿（第 6 輪前算的、或算的當下沒有提醒）開頁時才補出的特休折算提醒，
 *  原本只在回應裡、沒寫回試算表 → 鎖完重讀就不見。鎖定時（寫鎖內、草稿指紋比對過之後）把鎖定前重算算出的提醒補存進這一列的 ot_info.annual_check。
 *  ·只補草稿列「沒有存」的（已經存的那句不覆蓋，同第 6 輪開頁補的規則）；重算這個人沒有提醒＝不寫。
 *  ·ot_info 空白＝新建 {annual_check}；ot_info 是壞掉的字串（解析不了）或不是物件＝不動（不可蓋掉原本的內容）。
 *  ·只動 ot_info 的 annual_check 這一個鍵：金額、時數、明細、鎖定條件、匯出的其他欄位都不碰（ot_info 其他鍵的讀法都只看指定欄位，見第 6 輪審查 4.1）。
 *  chk＝工號 → 提醒文字。 */
function payRunKeepAnnualChk_(r, chk) {
  const t = chk[String(r.emp_id)];
  if (!t) return;
  let oi = r.ot_info;
  if (oi === '' || oi == null) oi = {};
  else if (typeof oi === 'string') { try { oi = JSON.parse(oi); } catch (e) { return; } }
  if (!oi || typeof oi !== 'object' || Array.isArray(oi)) return;
  if (oi.annual_check) return;
  r.ot_info = JSON.stringify(Object.assign({}, oi, { annual_check: t }));
}
/** 某店某月草稿列的內容指紋（不含 status）：定案時確認寫鎖內要鎖的就是鎖外比對過的那一份（Codex 複審 K1b） */
function payRunSig_(rows, ym, st) {
  const byEmp = function (a, b) { const x = String(a.emp_id), y = String(b.emp_id); return x === y ? 0 : (x < y ? -1 : 1); };
  return JSON.stringify((rows || []).filter(function (r) { return String(r.ym) === String(ym) && payStore(r.store) === st; })
    .map(function (r) { const o = {}; Object.keys(r).sort().forEach(function (k) { if (k !== 'status') o[k] = r[k] instanceof Date ? r[k].getTime() : r[k]; }); return o; })
    .sort(byEmp));
}

/** 改版前沒有年度標記、落在上一年度週年結算月（＝新年度起算月）的那筆折算，用來分辨「上一年度週年結算」與「當時月底離職、新舊年度一起結」（PAY-1 第 3 輪 2）。
 *  left_h＝上一年度現在算得出來的剩餘（取一位，同改版前寫法）；gap_h＝新年度到那個月底為止剩的（新年度額度－起算日到月底的特休，取一位）。
 *  兩種假設的時數差 G＝gap_h；分界 cut_h＝min(L＋G／2, 上一年度整年額度 full_h)——週年結算不可能超過上一年度整年額度，超過一定是連新年度一起結。
 *  r0＝工時比例（正職 1）；usedFn＝payAnnualInfo 的 usedIn。 */
function payAnnualOldSplit_(e, qp, r0, settleYm, usedFn) {
  const pq = payAnnualQuota(e.hire_date, payDayBefore(qp.ps.slice(0, 7) + '-01').slice(0, 7));
  const full = pq && pq.days > 0 ? payR1(pq.days * 8 * r0) : 0;
  const left = pq && pq.days > 0 ? payR1(Math.max(0, pq.days * 8 * r0 - usedFn(pq))) : 0;
  const cut = { days: qp.days, ps: qp.ps, pe: payNextYm_(settleYm) + '-01' };
  const gap = payR1(Math.max(0, qp.days * 8 * r0 - usedFn(cut)));
  return { left_h: left, gap_h: gap, full_h: full, cut_h: Math.min(left + gap / 2, full) };
}
/**
 * 員工自助查詢：以打卡專屬連結的 key 反查 emp_id。
 * 絕不接受前端傳入的 emp_id——否則改網址就能看別人的薪水。
 */
/** 每人剩餘特休（工時分頁與員工薪資單共用）：額度=payAnnualQuota、已用=當前週年期內 leave 分頁特休時數合計。
 *  view＝給同仁看的剩餘特休（薪資單、班表）：計時新規則不分月份都套用（回頭查 2026-11 也不顯示）；薪資計算不帶。 */
function payAnnualInfo(ym, store, view) {
  const stA = payStore(store);
  const master = payRead('master').filter(function (m) { return payStore(m.store) === stA; });
  const dupNames = payLeaveDupNames_(stA);
  /** 依門市讀 leave（跨店調動要把歷任門市的特休都算進已用）；同一次請求快取 */
  const empStores = payEmpStoresMap();   // 一次算完，避免逐人重掃
  let HK_ = null; const HKB = function () { return HK_ || (HK_ = payHistKeyCtx_()); };   // 歷任單位去重的識別快取（有人兩個以上才建）
  const leaveCache = {};
  function leavesOf(st) {
    if (leaveCache[st]) return leaveCache[st];
    var rows = [];
    try { rows = payClockRead(st, 'leave'); }
    catch (e) { rows = []; }   // 某店試算表暫時開不起來不該讓整頁掛掉
    leaveCache[st] = rows;
    return rows;
  }
  const out = {};
  const savedRows = payRead('input');   // 手動工時（打卡上線前的月份特休 key 在這裡，不在 leave 分頁）
  const ptOn = payOtDailyOn(ym);
  /* 第 7 輪 B2（2026-12-25 Codex 審第 6 輪，主管同意）：這裡第一次讀 run 表（計時工時比例用）讀不到，原本整個 payAnnualInfo 直接丟例外
     （薪資計算整頁失敗、沒有提醒）。改成跟已付紀錄讀不到（第 4 輪 E3）同一套：這個月要折算的人一律 0 元＋read_fail 提醒、計算照常完成。
     run 表讀不到＝已付紀錄也分不出來 → paidBefore 直接當讀不到（不再重讀一次：重讀成功時計時工時比例仍是空的，會變成 0 元又沒有提醒）。
     計時同仁的工時比例也靠這張表：這個月不是折算月的計時同仁回 null（跟「沒有特休資料」同一個形狀，不顯示一個錯的 0 額度）。
     讀得到＝一行都沒變（不是 ptOn 的月份本來就不讀，也不會進這裡）。 */
  let runRows = [], runErr = false;
  if (ptOn) { try { runRows = payRead('run'); } catch (err) { runRows = []; runErr = true; } }
  /* 離職當月的特休折算只發一次（1113 紅燈 d1，Eason 2026-11-13 選 A）：更早的已鎖定月份（run 狀態 final）
     item 分頁已經有這個人的 annual_payout、而且那個月落在這次折算的特休年度內（≥ 年度起算月）→ 這個月不再發。
     草稿月份不算；上一個特休年度的折算（年度起算月之前）不算。用到才讀；讀不到＝這次不發＋提醒（第 4 輪 E3，原本當作沒發過照發）。 */
  let paidIdx = null, paidErr = false;
  /* 已付紀錄依「特休年度」認（2026-12-23 全系統驗證 PAY-1 #2，主管照推薦）：
     原本只比月份——非 1 號到職的人，上一個特休年度（含滿半年那期）的週年結算月＝新年度的起算月，
     那筆上一年度的折算被當成新年度已發過，之後離職結算漏發（例：到職 2025-11-15，11 月結半年 24H 已鎖，12 月離職的 56H 發 0）。
     ① 系統寫的紀錄：source 是 auto、memo 整段剛好是「特休年度起算日 YYYY-MM-DD（、…）」（payAnnualPayoutTags_ 只認這個格式）
        → 寫到這個年度起算日的那筆，不管鎖在哪個月（含這個月之後的已鎖月份）都算已發（第 3 輪 1：離職日先延後鎖了、再改早，原本會重發）。
        這個月自己那筆不算（鎖定後再試算，同改版前）。
        人工輸入的 memo（例「2026-12-31 補發」，有日期也一樣）、手動明細（source manual，就算照抄系統格式）一律當成沒有年度標記，走 ②。
     ② 沒有年度標記的紀錄（改版前已鎖、或手動明細）：月份落在這個年度內 [年度起算月, 年度最後一個月]（這個月除外）＝已發
        （改版前只看這個月之前；第 3 輪 1 起之後的已鎖月份也算）。
        只有一種例外——那個月剛好是上一年度的週年結算月（起算日不是 1 號、而且之前有上一年度），要分辨那筆是「上一年度的週年結算」
        還是「當時月底離職、新舊年度一起結」（payAnnualOldSplit_，第 3 輪 2）：
          · 那個月的鎖定列在職比例不足一個月＝當時就是離職月 → 離職結算，算新年度已發；
          · 比例是 1：拿那筆時數跟兩種假設比——週年結算≈上一年度現在算的剩餘（L），月底離職≈L＋新年度到那個月底剩的（G）。
            超過 L＋G／2（或超過上一年度整年額度——週年結算不可能比它多）才當成離職結算（算已發）；其餘當成週年結算、照發新年度。
            判錯要有人在鎖定後改了請假紀錄超過 G／2，而且判錯的金額不會超過 G 小時（新年度現在剩的 ≤ G）。
     ③ 會計看得到的提醒（payout_check，payCalcOne 轉成 annual_check 文字）：沒有年度標記的紀錄讓這次不發（legacy_unpaid）、
        或被當成週年結算但時數比上一年度現在算的剩餘多（legacy_paid，可能當時已一起發過）。
     1 號到職：上一年度的結算月在起算月之前，本來就不在範圍內，金額行為不變（之後的已鎖月份也算已發＝第 3 輪 1）。
     第 4 輪：① 系統標記只認 source 剛好是 auto（B4）；標記跟現在的起算日差 1～62 天（到職日更正過）時對到最近的年度（B1，payAnnualTagNear_）；
     ② 的分界照需求「超過才算」不加 0.05H（B3）；週年到期要結的上一年度（settle）也用同一套查已付（E1／E2）。
     第 5 輪（2026-12-24 主管同意，只修三處）：
       X1／R5 已付索引只用工號認人：那一列鎖定時 run 的姓名跟這個人主檔姓名不同（payKzNm_ 正規化：全形半形、空白差異當同一人，
         同 PR #277 同號不同人的認人寫法；比讀請假紀錄的 trim 相等更寬＝更容易當成同一人、不會因此多發）＝別人的紀錄，整列跳過
         （別店同工號不同人不再吃掉這個人的折算；同店換人沿用工號，前一位的列不算、也不出「到職日改過？」）。
         同一人調店（姓名相同）照舊算已發。姓名查不到（run 列或主檔姓名空白）＝照舊當成這個人的紀錄（從嚴：寧可少發有提醒）＋name_unknown 提醒。
         被跳過的列如果原本會算進這個年度（月份在年度內或標記剛好是這個年度），出 other_name 提醒（同一人改名的情況靠它追）。
       R1 forSettle（週年結算那一路，pbS）：source 是 manual 的列不算已發，月份在年度內就出 manual_skip 提醒（＝主線週年不查已付的金額）；離職那一路不變。
       R3 memo 帶寫入當時的到職日：跟現在主檔不同（月份在這個年度前後一年內）一律出 hire_changed 提醒，金額判斷不變（62 天規則照舊）。
       新的提醒放 extra（不改 check 原本的形狀），呼叫端接在原本的提醒後面。 */
  function paidBefore(e, qp, ratio, firstPs, usedFn, ft, forSettle) {
    if (!paidIdx && runErr) { paidIdx = {}; paidErr = true; }   // 第 7 輪 B2：開頭讀 run 表就失敗＝已付紀錄讀不到
    if (!paidIdx) {
      paidIdx = {};
      try {
        const fin = {};
        payRead('run').forEach(function (r) { if (String(r.status) === 'final') fin[String(r.ym) + '|' + payStore(r.store) + '|' + String(r.emp_id)] = r; });
        payRead('item').forEach(function (i) {
          if (String(i.item_key) !== 'annual_payout' || !(payNum(i.amount) > 0)) return;
          const run = fin[String(i.ym) + '|' + payStore(i.store) + '|' + String(i.emp_id)];
          if (!run) return;
          const rr = (run.ratio === '' || run.ratio == null) ? null : payNum(run.ratio);
          (paidIdx[String(i.emp_id)] = paidIdx[String(i.emp_id)] || []).push({ ym: String(i.ym),
            tags: String(i.source) === 'auto' ? payAnnualPayoutTags_(i.memo) : [], qty: payNum(i.qty),   // 只認系統寫的（source 剛好是 auto；空白、manual、其他都不算，第 4 輪 B4）
            nm: payKzNm_(run.name), manual: String(i.source) === 'manual',   // 第 5 輪：鎖定當時的姓名（X1／R5）、手動明細（R1）
            hire: String(i.source) === 'auto' ? payAnnualPayoutHire_(i.memo) : '',   // 第 5 輪 R3：寫入當時的到職日（舊格式沒有＝''）
            partial: rr !== null && rr > 0 && rr < 1 - 1e-9,   // 那個月在職比例不足一個月＝當時是離職月
            ft: (run.is_full_time === '' || run.is_full_time == null) ? null : (run.is_full_time === true || String(run.is_full_time).toLowerCase() === 'true') });   // 那個月鎖定時的身分（第 4 輪：計時轉正職）
        });
      } catch (err) { paidIdx = {}; paidErr = true; }
    }
    if (paidErr) return { ym: '', fail: true, check: { kind: 'read_fail' } };   // 讀不到已付紀錄：不當成沒發過（第 4 輪 E3），呼叫端這次不發＋提醒
    const fromYm = qp.ps.slice(0, 7), endYm = payDayBefore(qp.pe).slice(0, 7);
    const nearFrom = (+fromYm.slice(0, 4) - 1) + fromYm.slice(4), nearEnd = (+endYm.slice(0, 4) + 1) + endYm.slice(4);   // 這個年度前後各一年（到職日改過的提醒範圍）
    // 上一年度的週年結算月＝起算日前一天所在的月份；起算日不是 1 號時就是起算月本身
    const prevSettleYm = (firstPs && qp.ps !== firstPs && qp.ps.slice(8, 10) !== '01') ? payDayBefore(qp.ps).slice(0, 7) : '';
    let tagYm = '', oldYm = '', check = null, split = null, shift = null, exact = false, moved = null, oldFar = '';
    const myNm = payKzNm_(e.name), myHire = payDateStr(e.hire_date), extra = [];
    let other = null, anon = null, manualS = null, hireChg = null;
    (paidIdx[String(e.emp_id)] || []).forEach(function (x) {
      if (x.ym === String(ym)) return;
      const inYear = x.ym >= fromYm && x.ym <= endYm;
      if (myNm && x.nm && myNm !== x.nm) {   // 第 5 輪 X1／R5：同工號、姓名不同＝別人的紀錄，不看
        if (!other && (inYear || x.tags.indexOf(qp.ps) >= 0)) other = { kind: 'other_name', ym: x.ym };
        return;
      }
      if ((!myNm || !x.nm) && !anon && (inYear || x.tags.indexOf(qp.ps) >= 0)) anon = { kind: 'name_unknown', ym: x.ym };   // 認不出是誰：照舊當成這個人的
      if (forSettle && x.manual) {   // 第 5 輪 R1：週年結算不認手動明細
        if (inYear && !manualS) manualS = { kind: 'manual_skip', ym: x.ym };
        return;
      }
      if (x.hire && x.hire !== myHire && x.ym >= nearFrom && x.ym <= nearEnd && !hireChg) hireChg = { kind: 'hire_changed', ym: x.ym, hire: x.hire, now: myHire };   // 第 5 輪 R3
      let xFar = '';   // 這一筆的標記認不出年度（差超過 62 天）＝當成沒有標記，記下來給提醒用
      if (x.tags.length) {
        /* 第 4 輪 B1：標記跟現在的起算日不完全相同（到職日更正過）時，對到離它最近的起算日（≤ 62 天，payAnnualTagNear_）——
           是這個年度＝已發（出 hire_shift 提醒）；是別的年度＝不算。差超過 62 天的標記認不出年度 → 這一筆當成沒有標記、往下走舊紀錄判斷。 */
        let hit = false, fuzzy = null, far = false, off = null;
        x.tags.forEach(function (t) {
          if (t === qp.ps) { hit = true; return; }
          const n = payAnnualTagNear_(e.hire_date, t);
          if (!n || n.d > PAY_ANNUAL_TAG_SHIFT_DAYS) { far = true; off = off || t; return; }
          if (n.d > 0) { off = off || t; if (n.ps === qp.ps && !fuzzy) fuzzy = t; }
        });
        if (hit || fuzzy) {
          if (x.ym > tagYm) tagYm = x.ym;
          if (!hit && (!shift || x.ym > shift.ym)) shift = { ym: x.ym, tag: fuzzy };
          if (hit) exact = true;
          return;
        }
        // 標記跟現在的到職日對不上（差 1～62 天對到別的年度、或差更多），月份在這個年度前後一年內：照發的話提醒會計確認沒有重發
        if (off && x.ym >= nearFrom && x.ym <= nearEnd && !moved) moved = { ym: x.ym, tag: off };
        if (!far) return;
        xFar = off;
      }
      if (!(x.ym >= fromYm && x.ym <= endYm)) return;
      if (prevSettleYm && x.ym === prevSettleYm && !x.partial) {
        // 工時比例看那個月鎖定時的身分（run 列 is_full_time；沒有才看現在的）：計時轉正職後，用正職的 24H／56H 重建分界會把當時計時的離職結算判成週年結算而重發（第 4 輪，審查殘餘風險 1）
        const ftThen = x.ft == null ? ft : x.ft;
        if (!split) split = payAnnualOldSplit_(e, qp, ftThen ? 1 : (payNum(payPtAnnualRatio(runRows, e.emp_id, x.ym)) || ratio), prevSettleYm, usedFn);
        /* 第 4 輪 B3：照需求的比較式「超過 min(L＋G／2, F) 才算已發」，不再多加 0.05H；1e-6 只吸收浮點誤差（23.8＋28 跟 51.8 差一個位元），
           不會把明確超過分界的（例 3.8＞3.75）判成未發。 */
        if (!(x.qty > split.cut_h + 1e-6)) {   // 當成上一年度的週年結算：新年度沒發
          if (x.qty > split.left_h + 1e-6 && !check) check = { kind: 'legacy_paid', ym: x.ym, qty: payR2(x.qty), left_h: split.left_h };
          return;
        }
      }
      if (x.ym > oldYm) { oldYm = x.ym; oldFar = xFar; }
    });
    [other, anon, manualS, hireChg].forEach(function (c) { if (c) extra.push(c); });
    if (tagYm) return { ym: tagYm > oldYm ? tagYm : oldYm, check: (shift && !exact) ? { kind: 'hire_shift', ym: shift.ym, tag: shift.tag, ps: qp.ps } : null, extra: extra };
    if (oldYm) return { ym: oldYm, check: oldFar ? { kind: 'far_tag', ym: oldYm, tag: oldFar } : { kind: 'legacy_unpaid', ym: oldYm }, extra: extra };
    return { ym: '', check: check || (moved ? { kind: 'hire_moved', ym: moved.ym, tag: moved.tag, ps: qp.ps } : null), extra: extra };
  }
  master.forEach(function (e) {
    // 計時同仁：2026-10 以前沒有特休（Eason 2026-08 定案）；2026-11 起依工時比例給（出勤認定清單 E2、四週變形 C21：報到日起算）
    // 2026-12-30 主管改：起算日 2027/1/1 以後的年度才給，之前的不追認（下面 firstPs 那一行與 settleNow）
    const ft = String(e.is_full_time).toLowerCase() === 'true' || e.is_full_time === true;
    if (!ft && (!ptOn || !payPtInsured_(e))) { out[String(e.emp_id)] = null; return; }
    let q = payAnnualQuota(e.hire_date, ym);
    if (!q) { out[String(e.emp_id)] = null; return; }
    /* 離職當月剩下的特休折算（6-10）：離職日在這個月，週年日還沒到就用上一個週年期 */
    const lastDay = payDateStr(e.leave_date);
    const leavingNow = payRules3On_(ym) && lastDay.slice(0, 7) === ym;
    if (leavingNow && q.ps && q.ps > lastDay) q = payAnnualQuota(e.hire_date, payDayBefore(ym + '-01').slice(0, 7));
    const ratio = ft ? 1 : payPtAnnualRatio(runRows, e.emp_id, ym);
    // 這個人在 leave 分頁的特休逐日紀錄（歷任門市）：每人掃一次，usedIn 兩個年度共用
    const myAnnualLeaves = [];
    payHistDedup_(empStores[String(e.emp_id)] || [stA], payStore(e.store), HKB).forEach(function (st2) {   // 同一張打卡表只讀一次（2026-12-01 主管：只算薪資主檔那一家）
      leavesOf(st2).forEach(function (l) {
        if (String(l['姓名'] || '').trim() !== String(e.name || '').trim()) return;
        if (String(l['假別'] || '').indexOf('特') === -1) return;
        const d = normCellDate(l['日期']);
        if (!payLeaveDateMine_(e, d, dupNames)) return;
        myAnnualLeaves.push({ d: d, h: Number(l['時數']) || 0 });
      });
    });
    const ptNew = !ft && (view || String(ym) >= PAY_PT_ANNUAL_CALC_FROM);   // 計時新規則；2026-11 以前的薪資計算照舊
    const halfPs = payAnnualFirstPs_(e.hire_date);   // 第一個特休年度的起算日（滿六個月那天）；qp.ps 等於它＝之前沒有舊年度。已付紀錄的辨識（paidBefore）只看這個
    const firstPs = ptNew ? payAnnualFirstPs_(e.hire_date, true) : halfPs;   // 第一個可發放年度的起算日：只決定額度與折算資格
    if (ptNew && q.ps < firstPs) { out[String(e.emp_id)] = null; return; }   // 計時：這一期早於 2027/1/1 起算＝沒有特休（PAY_PT_ANNUAL_FROM）
    const usedIn = function (qp, hist) {   // hist＝給已付紀錄辨識用（usedHist）：照原本規則，不套計時新規則那一行
      let used = 0;
      let noPrev = !!(halfPs && qp.ps === halfPs);
      /* 計時第一個可發放年度的前面其實有被拿掉的年度：起算月有逐日紀錄就照日期切，起算日之前休的不扣進這一期；沒有逐日紀錄才整筆算這一期（同正職第一期） */
      if (!hist && qp.ps === firstPs && firstPs !== halfPs) noPrev = !myAnnualLeaves.some(function (x) { return x.d.slice(0, 7) === qp.ps.slice(0, 7) && x.h > 0; });
      // ① 手動工時的特休（annual_h）：該月落在週年期內就累計；同月以手動為準（覆蓋語意，與計薪一致）。
      //    週年日在那個月的月中 → 只算進一個年度（payAnnualManualShare_：有逐日紀錄照日期，沒有就看週年日幾號）。
      //    第一個特休年度的起點（noPrev）沒有舊年度可收 → 整筆算進新年度。
      const inputMonths = {};
      savedRows.forEach(function (r) {
        if (String(r.emp_id) !== String(e.emp_id)) return;
        const m = String(r.ym);
        if (!/^\d{4}-\d{2}$/.test(m)) return;
        if (!qp.ps || (m + '-31') < qp.ps || (m + '-01') >= qp.pe) return;
        /* 「僅 support」列（hours_manual='0'，只帶跨店支援，本店時數與假別照打卡歸集）不算手動月份（PAY-1 #3，2026-12-23）：
           原本會把那個月請假表的特休整批略過（已休 8H 變 0H、多發折算）。跟 payLeaveUsedBefore／payLeaveFlatRows 同一套、同一個起算月。 */
        if (payLeaveDedupOn_(ym) && payInputSupportOnly_(r)) return;
        if (payInputFw_(r) && payCellBlank_(r.annual_h)) return;   // 逐欄手填列沒填特休＝沿用 leave 分頁（2026-12-01）
        inputMonths[m] = true;
        used += payAnnualManualShare_(m, r.annual_h, qp, myAnnualLeaves, noPrev);
      });
      // ② leave 分頁的特休：掃該員工「歷任門市」的請假紀錄；只算沒有手動工時覆蓋的月份，避免同月重複計
      myAnnualLeaves.forEach(function (x) {
        if (!(qp.ps && x.d >= qp.ps && x.d < qp.pe)) return;
        if (inputMonths[x.d.slice(0, 7)]) return;
        used += x.h;
      });
      return used;
    };
    const usedHist = function (qp) { return usedIn(qp, true); };
    const used = usedIn(q);
    // payout_ym＝週年期「屆滿前一日」所在的月份：勞基法§38 特休因年度終結而未休完者應折算工資。
    // 例到職 10/01 → 到 9/30，算 9 月薪資；到職 10/15 → 到 10/14，算 10 月薪資（Eason 2026-11-08）。
    // q 用月底算，10/15 到職的人一進 10 月 q 已是新年度，所以要回頭看上個月的那一期才結得到舊年度。
    const settle = String(ym) < PAY_ANNUAL_SETTLE_FROM ? null : payAnnualQuota(e.hire_date, payDayBefore(ym + '-01').slice(0, 7));
    const settleNow = !!(settle && settle.days > 0 && settle.pe && payDayBefore(settle.pe).slice(0, 7) === ym) && (!ptNew || settle.ps >= firstPs);   // 計時：不發放的那一期屆滿也不折算
    const quotaH = payR1(q.days * 8 * ratio);
    out[String(e.emp_id)] = { days: q.days, quota_h: quotaH, used_h: payR1(used),
                              left_h: payR1(quotaH - used),
                              ps: q.ps, pe: q.pe, payout_ym: (leavingNow || settleNow) ? ym : payDayBefore(q.pe).slice(0, 7) };
    // 離職當月：q 若已是新週年期，舊週年期剩下的也要一起結；q 就是到期那一期時，照 left_h 不重複算
    const o = out[String(e.emp_id)];
    if (runErr && !ft && o.payout_ym !== ym) { out[String(e.emp_id)] = null; return; }   // 第 7 輪 B2：計時工時比例讀不到、這個月也不折算 → 不給錯的額度
    /* 折算時數（PAY-1 #4）：PAY_HALFUP_FROM 起用沒取整的剩餘時數（取到兩位），之前月份照舊先取一位。
       畫面的 used_h／left_h 一律一位（顯示規則不變）；payCalcOne 用 payout_h（有就用它，沒有才用 left_h）。
       payout_ps＝這個月折算涵蓋的特休年度起算日，payCalcOne 寫進 annual_payout 的 memo，之後 paidBefore 依年度認已付。 */
    const hr = payHalfUpOn_(ym) ? payR2 : payR1;
    /* 計時的額度（第 4 輪 B2）：PAY_HALFUP_FROM 起折算用沒取整的額度（天數×8×工時比例）減已休、最後才取兩位
       （例 24×100÷174＝13.7931… → 13.79H×200＝2,758，原本先取一位 13.8H → 2,760）；quota_h／left_h 照舊一位。正職比例 1，額度本來就是整數，不受影響。 */
    const qBase = payHalfUpOn_(ym) ? q.days * 8 * ratio : quotaH;
    const withSettle = settleNow && (!leavingNow || settle.ps !== q.ps);   // 這個月要結上一年度（週年到期）
    /* 已付紀錄（d1＋PAY-1 #2）：這個年度（q，離職才看）與要結的上一年度（settle，第 4 輪 E1／E2）分別查，只發還沒發過的部分再合計。
       E1：先做離職折算鎖了（例 11 月結半年 24H），之後離職日延後跨過週年 → 12 月原本把那 24H 再結一次；1 號到職同理（E2）。 */
    const pb = (leavingNow && q.ps) ? paidBefore(e, q, ratio, halfPs, usedHist, ft) : null;
    const pbS = withSettle ? paidBefore(e, settle, ratio, halfPs, usedHist, ft, true) : null;   // 第 5 輪 R1：週年那一路不認手動明細
    const paidYm = pb ? pb.ym : '';   // d1：這個特休年度的折算已在別的鎖定月份發過
    const paidS = pbS ? pbS.ym : '';  // 上一年度已在別的鎖定月份發過
    if ((runErr && o.payout_ym === ym) || (pb && pb.fail) || (pbS && pbS.fail)) {   // 第 7 輪 B2：開頭讀 run 表失敗、這個月要折算的人同一套
      // 第 4 輪 E3：讀不到已付紀錄（run／item 分頁）＝分不出發過沒有，這次不發、給會計提醒（原本當成沒發過照發，可能整筆重發）
      o.payout_h = 0;
      o.payout_check = { kind: 'read_fail' };
    } else {
      if (withSettle) {
        const withNew = leavingNow && !paidYm;
        o.payout_h = hr((paidS ? 0 : Math.max(0, settle.days * 8 * ratio - usedIn(settle))) + (withNew ? Math.max(0, qBase - used) : 0));
        o.payout_ps = (paidS ? [] : [settle.ps]).concat(withNew ? [q.ps] : []);
      }
      else if (paidYm) o.payout_h = 0;
      else if (o.payout_ym === ym && q.ps) {
        o.payout_ps = [q.ps];
        if (payHalfUpOn_(ym)) o.payout_h = payR2(Math.max(0, qBase - used));
      }
      if (paidYm || paidS) out[String(e.emp_id)].payout_paid_ym = paidYm || paidS;
      // 給會計看的提醒（第 3 輪 2／第 4 輪）：沒有年度標記的舊紀錄參與判斷、到職日改過而對到同一年度；兩個年度都有就兩則
      const cks = [pbS && pbS.check, pb && pb.check].filter(function (c) { return c; });
      // 第 5 輪的提醒接在後面；兩個年度查到同一列的同一則只留一則
      const seen = {};
      [].concat((pbS && pbS.extra) || [], (pb && pb.extra) || []).forEach(function (c) { const k = JSON.stringify(c); if (!seen[k]) { seen[k] = 1; cks.push(c); } });
      if (cks.length) o.payout_check = cks.length === 1 ? cks[0] : cks;
    }
    if (!ft) out[String(e.emp_id)].ratio = payR2(ratio);   // 計時：工時比例（畫面說明用）
  });
  return out;
}

/* ═══════════════════ 補休：讀資料（規則本身在引擎區段的 payCompMonthCalc）═══════════════════ */

/** 總部鏡像列：Mirror.gs 從別家打卡表（央廚）抄進本表的列（mirror_src 有值）。正本在來源那家，跨店加總時不算。
 *  補休帳（payCompUsedRows_）與當日出勤滿 10 小時（payDayLoadOver_）共用這一個判斷。 */
function payIsMirrorRow_(r) { return !!String((r && r.mirror_src) || '').trim(); }
/** 補休已用的來源列（月補休帳、期間補休帳共用；2026-11-29 修鏡像列重複計）。
 *  鏡像列（payIsMirrorRow_）不算：正本在來源那家（央廚），本人歷任單位有那家就會從那裡讀到。
 *  原本總部同仁的補休會算成「央廚正本＋總部鏡像列（每個指到總部打卡表的歷任代號各讀一次）」好幾份。
 *  不同打卡表各自的補休（同一天兩家店各請一段）照舊相加；leave 與申請同一天取大的仍在 payCompMonthCalc。
 *  ⚠ 只排除鏡像列，不做「同一份打卡表只讀一次」：兩個代號指向同一份表時，那份表的加班單與補休會一起算兩次（改版前就這樣，
 *    正負號不變）；只把補休去重、加班照算兩次，會把真的欠補休的人算成不欠、讓鎖月放過（見 PR 說明）。要修得連加班一起改，另案。
 *  加班（kind=ot）不經過這裡，照呼叫端原本的讀法。
 *  回 { take(reqRows, leaveRows, by?), leaves, reqs }：呼叫端照原本的順序逐店讀表後交進來（讀表次數、順序不變）。
 *  by（2026-12-01，支援店帳號用，見 payCompXsup_）＝{ req(r, d), leave(l, d) }：改用帳號認人（不比姓名）；沒給＝照原本比姓名，一行沒動。 */
function payCompUsedRows_(name, inRange) {
  const leaves = [], reqs = [];
  function takeBy(reqRows, leaveRows, by) {
    (reqRows || []).forEach(function (r) {
      const d = normCellDate(r.date), h = payNum(r.hours);
      if (!inRange(d) || !(h > 0) || !by.req(r, d)) return;
      if (payReqVoided_(r)) return;   // 有作廢標記（voided_at）的單不算，狀態欄寫什麼都一樣（外部審查第五輪；同 payDupXacctCore_）
      const status = String(r.status);
      if (String(r.kind) === 'leave' && String(r.leave_type || '').trim() === PAY_COMP_NAME &&
          (status === 'pending' || status === 'approved')) reqs.push({ date: d, h: h });
    });
    (leaveRows || []).forEach(function (l) {
      if (payIsMirrorRow_(l)) return;
      if (String(l['假別'] || '').trim() !== PAY_COMP_NAME) return;
      const d = normCellDate(l['日期']), h = Number(l['時數']) || 0;
      if (inRange(d) && h > 0 && by.leave(l, d)) leaves.push({ date: d, h: h });
    });
  }
  return {
    leaves: leaves, reqs: reqs,
    take: function (reqRows, leaveRows, by) {
      if (by) return takeBy(reqRows, leaveRows, by);
      (reqRows || []).forEach(function (r) {
        if (String(r.name || '').trim() !== name) return;
        const d = normCellDate(r.date), h = payNum(r.hours);
        if (!inRange(d) || !(h > 0)) return;
        const status = String(r.status);
        if (String(r.kind) === 'leave' && String(r.leave_type || '').trim() === PAY_COMP_NAME &&
            (status === 'pending' || status === 'approved')) reqs.push({ date: d, h: h });
      });
      (leaveRows || []).forEach(function (l) {
        if (payIsMirrorRow_(l)) return;
        if (String(l['姓名'] || '').trim() !== name || String(l['假別'] || '').trim() !== PAY_COMP_NAME) return;
        const d = normCellDate(l['日期']), h = Number(l['時數']) || 0;
        if (inRange(d) && h > 0) leaves.push({ date: d, h: h });
      });
    },
  };
}

/* 補休帳：同一個人在支援店帳號的加班單與補休（2026-12-01 主管定案 A）
 * 以前補休帳只讀「歷任單位」（payEmpStoresMap）的打卡表、照姓名認人；加班單開在支援店帳號的人（例：主檔在總部、加班都在六張犁帳號）
 * 會被算成只有補休、沒有加班，鎖月 comp_negative 擋住。
 * 誰的單算給誰＝跟跨店支援自動帶入（paySupportAutoCore_）同一個判斷：那個帳號的核定時數帶進哪位主檔的薪資，它的加班單與補休就算進那位的補休帳。
 *   ·對照表同一員工編號、計薪店＝這家、已確認、非 acct_only、非 not_support、同組（跨品牌不算）；同一個帳號確認給兩個人（dup_acct）兩邊都不算；
 *   ·那家店自己也有這個帳號的在職主檔（dup_pay）＝時數歸那家發、補休帳也歸那家（那位主檔本來就讀自己的表），這邊不算；
 *   ·跟本店共用打卡表的帳號（HQ／MZTHQ／SSLHQ 共用總部表）不是支援；同一份打卡表的同一帳號只算一次。
 *   直接呼叫 paySupportAutoCore_（核定表、打卡紀錄給空的＝只拿「哪些帳號算給誰」，不多讀核定），認人口徑只有一份。
 * 不重讀：帳號所在的打卡表已經在這個人的歷任單位裡（照姓名讀過）＝跳過，那份表維持改版前的算法。
 * 加班與補休對稱：同一個帳號的已核准加班單、審核中／已核准補休單、leave 分頁補休一起算（只加不扣會把真的欠補休的人放過）。
 * 認人用帳號代號：requests 比 emp_id；leave 分頁沒有 emp_id，用那家店自己的打卡名冊把姓名對回帳號（名冊同名兩列以上不猜，見 payCompXsupBy_；不拿主檔姓名去別家比）。
 * 讀不到（對照表、那家店的申請／請假／名冊分頁）不當 0：回 err，呼叫端把這個人的帳標 incomplete，鎖月改回 recheck_failed。
 * months 都在 PAY_XSUP_FROM（2026-11）之前、或這位是計時（沒有補休帳）＝一張表都不多讀、什麼都不回，跟改版前相同。 */
function payCompXsup_() {
  let loaded = null;   // { xmap, stores, master, storeBy, homes, self, selfBad, actByKey, ownByKey } 或 false（讀不到）
  const coreBy = {};
  /* 沒有支援帳號的店不多做事（Codex 第三輪：連分段計時的開表計數都不可以變）：載入時只讀對照表＋主檔／門市表（請求內快取），
     只記「對照表上有哪些計薪店」；掃主檔、解析表識別（payCompSheetKey_）一律等到真的有核心核可的支援帳號才做。 */
  function load() {
    if (loaded !== null) return loaded;
    try {
      const xmap = payCompXmapRows_(), homes = {};
      payXsupPayRows_(xmap).forEach(function (r) { if (payXsupConfirmed_(r)) homes[payXsupCode_(r.pay_store)] = true; });
      const stores = payRead('store');
      loaded = { xmap: xmap, stores: stores, master: payRead('master'), storeBy: payXsupStoreBy_(stores), homes: homes,
                 self: null, selfBad: false, actByKey: null, ownByKey: null };
    } catch (e) { loaded = false; }
    return loaded;
  }
  /* 用「正規化後的打卡表識別」（payCompSheetKey_）自己重做核心裡依賴表識別的兩個判斷（Codex 第二輪擋項：核心對同一份表可能用 LOCAL 與 ID:… 兩種識別，
     別名代號會繞過 dup_pay／dup_acct；核心＝薪資金額的自動帶入，這次不動，補休帳這邊再過一道）。只在有候選支援帳號時建一次：
     actByKey＝在職主檔（同核心：active 是 true）在哪份表、哪個編號；ownByKey＝已確認、非 acct_only 的對照列，哪份表的哪個帳號確認給了哪些員工編號。 */
  function maps(L) {
    if (L.actByKey) return;
    const act = {}, own = {};
    L.master.forEach(function (m) {
      if (String(m.active).toLowerCase() !== 'true') return;
      const k = payCompSheetKey_(payXsupRowStore_(m.store), L);
      if (k) act[k + '|' + payXsupId_(m.emp_id)] = true;
    });
    payXsupPayRows_(L.xmap).forEach(function (r) {
      if (!payXsupConfirmed_(r)) return;
      const k = (payCompSheetKey_(r.acct_store, L) || payXsupCode_(r.acct_store)) + '|' + payXsupId_(r.emp_id);
      (own[k] = own[k] || {})[String(r.emp_no)] = true;
    });
    L.actByKey = act; L.ownByKey = own;
  }
  return {
    /** e＝主檔列、home＝這次算的計薪店、months＝[YYYY-MM…]、hist＝已照姓名讀過的歷任門市代碼
     *  → { list:[{code, key, acct, months:{ym:true}}], err:bool }（key＝實際那份打卡表） */
    accts: function (e, home, months, hist) {
      const ms = (months || []).filter(function (m) { return payXsupOn_(m); });
      if (!ms.length || !payIsFt(e)) return { list: [], err: false };   // 計時沒有補休帳（allowed:false，畫面不顯示、鎖月不查）：不多讀
      const L = load();
      if (!L) return { list: [], err: true };
      const H = payXsupCode_(home);
      if (!L.homes[H]) return { list: [], err: false };   // 對照表上沒有任何已確認、算給這家的列＝這家不會有支援帳號：不掃主檔、不解析表識別
      const id = String(e.emp_id == null ? '' : e.emp_id).trim();
      const cand = [];
      try {
        ms.forEach(function (ym) {
          const ck = ym + '|' + H;
          if (!(ck in coreBy)) coreBy[ck] = paySupportAutoCore_(ym, H, { xmap: L.xmap, stores: L.stores, master: L.master,
            approvedMap: function () { return {}; }, events: function () { return []; }, tsDate: function () { return ''; }, today: '', days: true });
          const ent = coreBy[ck] && coreBy[ck].byEmp ? coreBy[ck].byEmp[id] : null;
          ((ent && ent.stores) || []).forEach(function (s) { cand.push({ ym: ym, s: s }); });
        });
        if (!cand.length) return { list: [], err: false };   // 核心沒有核可這位的支援帳號：到此為止
        maps(L);
        const skip = {};
        (hist || []).forEach(function (c) { const k = payCompSheetKey_(c, L); if (k) skip[k] = true; });   // 歷任單位（含本店）那幾份表：照姓名讀過，不再當支援
        const by = {}, list = [];
        cand.forEach(function (x) {
          const s = x.s, key = payCompSheetKey_(s.code, L), acct = payXsupId_(s.acct);
          if (!key || skip[key] || !acct) return;   // 沒有打卡表／跟歷任單位（含本店）同一份表／帳號代號空白（驗收員 2026-12-01）＝不納入
          const k = key + '|' + acct;
          if (L.actByKey[k]) return;   // dup_pay（正規化後）：那份表對應的任一計薪店有這個帳號的在職主檔＝時數歸那家，補休帳也歸那家
          if (Object.keys(L.ownByKey[k] || {}).length > 1) return;   // dup_acct（正規化後）：同一份表的同一帳號確認給兩個員工編號＝兩邊都不算
          if (!by[k]) { by[k] = { code: payXsupCode_(s.code), key: key, acct: acct, months: {} }; list.push(by[k]); }
          by[k].months[x.ym] = true;
        });
        /* 本系統試算表 ID 拿不到時，預設店那份表沒辦法跟明填 ID 的別名對起來：還有要算進來的支援帳號＝不靜默照未正規化算，這位的帳標讀不全（鎖月 recheck_failed）。
           全部被排除（list 空）＝正規化只會排除得更多，結果一樣，不標。 */
        if (L.selfBad && list.length) return { list: [], err: true };
        return { list: list, err: false };
      } catch (err) { return { list: [], err: true }; }
    },
    /** 門市代碼 → 正規化後的打卡表識別（同 accts 的 key；payCompXotH_ 比鏡像列來源用）。載入失敗或沒有打卡表回 ''。 */
    sheetKey: function (code) { const L = load(); return L ? payCompSheetKey_(code, L) : ''; },
  };
}
/** 歷任單位依實際打卡表去重（2026-12-01 主管定案：同一張打卡表對到多個計薪代號時「只計算薪資主檔那一家」）。
 *  例：歷任單位 [MZTHQ, HQ]、兩個代號共用總部打卡表 → 只讀一次（原本加班單、補休都算兩份）。
 *  同一份表留 homeCode（＝這位同仁薪資主檔所在的單位）；homeCode 不在那一組就留第一個。沒有打卡表的代號原樣留著（讀起來本來就是空的）。
 *  順序＝每份表第一次出現的位置。清單只有 0–1 個代號＝原樣回傳，不讀門市表、不解析識別（跟改版前逐位元組相同）。
 *  合併的依據＝「實際拿去開表的字串」（payHistRawKey_：門市設定 clock_ss_id 原字串，不去空白；預設店留空＝本系統試算表 ID）完全相同，
 *  也就是兩個代號開的是同一次 openById、讀到的一定是同一份（外部審查第五輪 A／B：去空白後相同、原字串不同時，留下的那個可能開不起來，
 *  歷任單位讀不到又是靜默當空 → 少算）。字串不同就不合併，照改版前兩個都讀。L＝{self} 快取（payHistKeyCtx_）。 */
function payHistDedup_(sts, homeCode, L) {
  if (!sts || sts.length < 2) return sts;
  if (typeof L === 'function') L = L();   // 呼叫端可以傳「要用到才建」的函式（只有兩個以上才建）
  const H = payStore(homeCode), keyOf = {}, firstAt = {}, has = {};
  sts.forEach(function (c, i) {
    const k = payHistRawKey_(c, L) || ('NONE:' + c);
    keyOf[c] = k;
    if (!(k in firstAt)) firstAt[k] = i;
    if (c === H) has[k] = true;
  });
  const out = [];
  sts.forEach(function (c, i) {
    const k = keyOf[c];
    if (firstAt[k] !== i) return;
    out.push(has[k] ? H : c);
  });
  return out;
}
/** payHistDedup_ 用的識別快取（同一請求內共用門市表）；要用到才建 */
function payHistKeyCtx_() { return { storeBy: payXsupStoreBy_(payRead('store')), self: null, selfBad: false, rawSelf: null }; }
/** 歷任單位讀打卡表時「實際拿去開表的字串」（同 payClockSS：門市表 clock_ss_id 原字串；預設店留空＝getSS() 開的 spreadsheetId()）。
 *  沒有打卡表回 ''。預設店拿不到本系統 ID 時回 'DEFAULT:'＋代碼（不跟任何明填 ID 合併）。 */
function payHistRawKey_(code, L) {
  const c = payStore(code), row = payStoreRow(c);
  const raw = row ? String(row.clock_ss_id || '') : '';
  if (raw) return 'RAW:' + raw;
  if (c !== PAY_DEFAULT_STORE) return '';
  if (L.rawSelf === null) {
    let sid = '';
    try { sid = typeof spreadsheetId === 'function' ? String(spreadsheetId() || '') : ''; } catch (e) { sid = ''; }
    L.rawSelf = sid ? 'RAW:' + sid : 'DEFAULT:' + c;
  }
  return L.rawSelf;
}
/** 補休帳用到的打卡表識別一律經過這裡（Codex 第二輪：同一份表不可以有兩種識別）：payXsupClockKey_ 的結果，
 *  預設店留空的 'LOCAL' 換成本系統試算表的 ID（'ID:…'），跟明填同一份 ID 的代號視為同一份。
 *  本系統 ID 直接取 CONFIG（spreadsheetId()，不開任何表、不經 payClockSS，分段計時的開表計數不變；Codex 第三輪）；
 *  取不到＝L.selfBad（呼叫端把這位標讀不全），識別先照 'LOCAL'。
 *  L＝payCompXsup_ 的 loaded（storeBy、self 快取）。沒有打卡表回 ''。補休帳區段內不准直接比 payXsupClockKey_ 的值（tests/comp-xstore.test.js 掃原始碼守）。 */
function payCompSheetKey_(code, L) {
  const k = payXsupClockKey_(code, L.storeBy);
  if (k !== 'LOCAL') return k;
  if (L.self === null) {
    let sid = '';
    try { sid = typeof spreadsheetId === 'function' ? String(spreadsheetId() || '').trim() : ''; } catch (e) { sid = ''; }
    if (!sid || /\s/.test(sid)) { L.selfBad = true; L.self = k; }   // 沒有函式、丟例外、空白＝拿不到
    else L.self = 'ID:' + sid;
  }
  return L.self;
}
/** 對照表（只讀、不建表）：分頁不存在＝沒有對照（payRead 會建分頁寫表頭，補休帳是唯讀入口，Codex 第一輪擋項 4；同 payHolEmpRows_ 的寫法）。
 *  同一請求只讀一次（Codex 第四輪：選舉假存檔一個請求建兩份月帳，各讀一次＝多一個失敗點）：讀到的結果（含「分頁不存在」的空陣列）存進請求內快取，
 *  用獨立的鍵 PAY_COMP_XMAP_KEY_（不是 'xmap'：薪資引擎經 payRead('xmap') 的既有路徑、PAY_RAW_CACHE 都不受影響；補休帳只讀不改列內容，共用也不會互相污染）。
 *  讀到一半出錯照樣丟例外（呼叫端當「讀不到」），不快取（下一次照常重讀）。 */
var PAY_COMP_XMAP_KEY_ = '__comp_xmap_ro';
function payCompXmapRows_() {
  if (PAY_READ_CACHE.xmap) return PAY_READ_CACHE.xmap;   // 同一請求別處讀過（例：鎖月前的重算）＝不再讀
  if (PAY_READ_CACHE[PAY_COMP_XMAP_KEY_]) return PAY_READ_CACHE[PAY_COMP_XMAP_KEY_];   // 補休帳自己讀過
  let ss, rows;
  try { ss = getSS(); } catch (e) { PAY_SF_READ_BAD['readerr|xmap'] = true; throw e; }   // 班表查不到放行：讀失敗先記下，照樣丟
  if (!ss || typeof ss.getSheetByName !== 'function') rows = payRead('xmap') || [];   // 只有測試替身會走這裡
  else {
    let sh;
    try { sh = ss.getSheetByName(PAY_SHEET_NAME.xmap); } catch (e) { PAY_SF_READ_BAD['readerr|xmap'] = true; throw e; }
    if (!sh) { rows = []; PAY_SF_READ_BAD['missing|xmap'] = true; }   // 班表查不到放行：對照表不存在＝讀不到，不放行
    else if (typeof sh.getDataRange !== 'function') rows = payRead('xmap') || [];   // 只有測試替身會走這裡（假分頁物件，資料在替身的 payRead）
    else { try { rows = readSheetAsObjects(sh).rows.map(stripRowIndex); } catch (e) { PAY_SF_READ_BAD['readerr|xmap'] = true; throw e; } }   // 直接讀這一張（payRead 會再經 paySheet 開一次本系統試算表；Codex 第三輪：少開一次）
  }
  if (!rows.length) PAY_SF_READ_BAD['empty|xmap'] = true;   // 班表查不到放行：同 payRead（對照表整張空＝讀不到）
  PAY_READ_CACHE[PAY_COMP_XMAP_KEY_] = rows;
  return rows;
}
/** 支援帳號那段的讀表與加總（月帳、期間帳共用）。list＝payCompXsup_().accts 的 list；rowsOf(code, sheet) 讀表；
 *  bad(code, sheet)＝這張分頁讀不到或不存在；inRange(d)；mOk(a, d)＝這天這個帳號算不算這位；byName＝payCompXsupBy_ 的快取。
 *  補休「同一天申請與 leave 取大」只在同一份打卡表內做，不同打卡表（含本店那邊）各自取大後相加（Codex 第一輪擋項 1）。
 *  加班照日期交回呼叫端，跟本店的加班同一天先合計再看日別（休息日同日合計只算前 2 小時，同 payOtDailySum）。
 *  回 { ots:[{date,h}], used_h, err } */
function payCompXsupRows_(list, rowsOf, bad, inRange, mOk, byName) {
  const ots = [], groups = {};
  let err = false;
  list.forEach(function (a) {
    const fail = function (sheet) { if (bad(a.code, sheet)) err = true; };
    const rq = rowsOf(a.code, 'requests'); fail('requests');
    rq.forEach(function (r) {
      if (payXsupId_(r.emp_id) !== a.acct) return;
      const d = normCellDate(r.date), h = payNum(r.hours);
      if (!inRange(d) || !(h > 0) || !mOk(a, d)) return;
      if (String(r.kind) === 'ot' && String(r.status) === 'approved' && !payReqVoided_(r)) ots.push({ date: d, h: h });   // 有作廢標記的不算（外部審查第五輪）
    });
    const lv = rowsOf(a.code, 'leave'); fail('leave');
    const g = groups[a.key] = groups[a.key] || payCompUsedRows_('', inRange);
    g.take(rq, lv, payCompXsupBy_(a, function (d) { return mOk(a, d); }, function () { const ro = rowsOf(a.code, 'roster'); fail('roster'); return ro; }, byName));
  });
  let used = 0;
  Object.keys(groups).forEach(function (k) { used = payR2(used + payCompMonthCalc([], groups[k].leaves, groups[k].reqs, null).used_h); });
  return { ots: ots, used_h: used, err: err };
}
/** 薪資計算（補休抵加班，PAY_COMP_XOT_FROM 起）：這位正職本月在支援店帳號的補休時數。
 *  帳號＝補休帳同一套（payCompXsup_().accts：對照表、dup_pay／dup_acct、共用打卡表、表識別正規化），hist 只給本店——
 *    薪資這邊照姓名讀過的只有本店那份 leave 分頁（payCollect），歷任單位的表薪資本來就不讀。
 *  時數照本店（主管 2026-12-01「都照本店做法」）：本店抵加班只看 leave 分頁的補休（核定時寫入；審核中、已核准還沒核定的申請不抵，作廢時 leave 列會被搬走），
 *    支援帳號也只看那家 leave 分頁；認人照補休帳（payCompXsupBy_：那家名冊同名只有一列＝這個帳號；鏡像列不算，payCompUsedRows_）。同一份表內照日期合計，不同表相加。
 *  跟時數帶入同一批帳號：補休帳認到、這次自動帶入（entry＝XSUP.byEmp[工號].stores）卻沒有的帳號＝兩邊讀到的對照表不同 → 不算、標 err。
 *    （呼叫端只在 entry 有支援帳號時才叫；對照表讀不到時自動帶入本身就是空的、時數也沒帶，這裡不另外補抓，見進度檔。）
 *  rowsOf(code, sheet) 讀表；bad(code, sheet)＝讀不到或分頁不存在；inRange(d)＝本月（月中草稿到截止日）；byName＝payCompXsupBy_ 的快取。
 *  回 { h, err }；err＝有讀不到的（呼叫端記 att.comp_xerr，鎖月 recheck_failed，不當 0）。 */
function payCompXotH_(XS, e, st, ym, entry, rowsOf, bad, inRange, byName) {
  const xs = XS.accts(e, st, [ym], [st]);
  let err = !!xs.err;
  if (!xs.list.length) return { h: 0, err: err };
  const inAuto = {};
  ((entry && entry.stores) || []).forEach(function (s) { inAuto[payXsupCode_(s.code) + '|' + payXsupId_(s.acct)] = true; });
  const groups = {}, used = {};   // used＝真的被算進補休時數的 leave 列 {表識別|日期|姓名: true}（支援店記的假提醒用，payCompXotRest_）
  let mir = null;   // 本店 leave 分頁的鏡像補休列：支援店有補休列才整理（同一請求讀過，payClockRead 快取）
  const isComp = function (l) { return String(l['假別'] || '').trim() === PAY_COMP_NAME; };
  const dk = function (l) { return String(l['姓名'] || '').trim() + '|' + normCellDate(l['日期']); };
  xs.list.forEach(function (a) {
    if (!inAuto[a.code + '|' + a.acct]) { err = true; return; }
    let lv = rowsOf(a.code, 'leave');
    if (bad(a.code, 'leave')) err = true;
    /* 本店 payCollect 不排除鏡像列（payIsMirrorRow_）：本店 leave 有「同一家來源店（mirror_src 指到同一份打卡表，代碼相同自然也是；同 payDupXacctStore_ 的 mirrored）、
       同姓名、同一天」的鏡像補休列＝那天那筆已經在本店抵過，正本不再加（外部審查第一輪擋項：同一筆補休只抵一次）。還沒抄過來的日子照算。 */
    if (lv.some(function (l) { return !payIsMirrorRow_(l) && isComp(l); })) {
      if (mir === null) { mir = (rowsOf(st, 'leave') || []).filter(function (l) { return payIsMirrorRow_(l) && isComp(l); }); if (bad(st, 'leave')) err = true; }
      const done = {};
      mir.forEach(function (l) { const k = XS.sheetKey(payXsupCode_(l.mirror_src)); if (k && k === a.key) done[dk(l)] = true; });
      lv = lv.filter(function (l) { return !done[dk(l)]; });
    }
    const g = groups[a.key] = groups[a.key] || payCompUsedRows_('', inRange);
    const by = payCompXsupBy_(a, function () { return true; }, function () { const ro = rowsOf(a.code, 'roster'); if (bad(a.code, 'roster')) err = true; return ro; }, byName), lvOk = by.leave;
    by.leave = function (l, d) { const ok = lvOk(l, d); if (ok) used[a.key + '|' + d + '|' + String(l['姓名'] || '').trim()] = true; return ok; };   // take 只在其他條件都過了才問這一句＝true 的就是算進去的列
    g.take([], lv, by);
  });
  let h = 0;
  Object.keys(groups).forEach(function (k) { h = payR2(h + payCompMonthCalc([], groups[k].leaves, [], null).used_h); });
  const days = {};   // 逐日補休（同日補休＋加班用）：跟上面 h 同一批列
  Object.keys(groups).forEach(function (k) { groups[k].leaves.forEach(function (x) { days[x.date] = payR2((days[x.date] || 0) + x.h); }); });
  return { h: h, err: err, used: used, days: days };
}
/* ── 同一天有補休又有加班：讀當天加班單（規則在引擎區段 payCompSdCap_）BEGIN ── */
/** 這個人這個月有沒有「上班＋補休超過 8 小時」的日子（正職、PAY_COMP_SD_FROM 起）。沒有＝不讀申請單。日別由引擎判斷，這裡只決定要不要讀。 */
function payCompSdNeed_(e, ym, att) {
  if (!payCompSdOn_(ym) || !payIsFt(e)) return false;
  const a = (att.daily || {}).day_comp || {}, b = att.comp_xsup_day || {}, H = (att.daily || {}).day_h || {};
  return Object.keys(a).concat(Object.keys(b)).some(function (d) { return payNum(H[d]) > 0 && payR2(payNum(H[d]) + payNum(a[d]) + payNum(b[d])) > 8; });
}
/** 這個打卡工號在這家店的薪資主檔是不是正職（計時的出勤回應不帶 day_comp）。idx＝每次 payCollect 一個，主檔只掃一次；工號照原樣比（同 handlePayrollCalc 取 collected）。 */
function payCompSdFt_(idx, store, emp) {
  if (!idx.by) { idx.by = {}; payRead('master').forEach(function (m) { if (payStore(m.store) === payStore(store) && payIsFt(m)) idx.by[String(m.emp_id)] = true; }); }
  return !!idx.by[String(emp)];
}
/** 一家店的申請單＝payRequestsFor_，但先確認它會用到的表都讀得到（它自己會吞掉鏡像來源的讀取失敗）：
 *  本店 requests、approved（看有沒有鏡像列）、每個鏡像來源的 requests。沒連打卡、讀取失敗、分頁不存在 → null＝資料不完整。 */
function payCompSdRows_(code) {
  const read = function (c, sheet) {
    if (!payHasClock(c)) throw new Error('沒連打卡 ' + c);
    const rows = payClockRead(c, sheet) || [];
    if (payClockMissing_(c, sheet)) throw new Error('沒有分頁 ' + c + ' ' + sheet);
    return rows;
  };
  try {
    read(code, 'requests');
    const src = {};
    read(code, 'approved').forEach(function (r) { if (payIsMirrorRow_(r)) src[payStore(String(r.mirror_src).trim())] = true; });
    Object.keys(src).forEach(function (c) { if (c !== payStore(code)) read(c, 'requests'); });
    return payRequestsFor_(code) || [];
  } catch (err) { return null; }
}
/** 這個人本月每天已核准、沒作廢的加班單時數 {日期: 時數}；認不清或資料不完整回 null（整個人整月照舊算法，寧可少補、不多給）。
 *  本店只認兩條，不推論（2027-01-02；去前綴、打卡對照、名冊、姓名都不拿來認單）：
 *    (a) 單上工號＝主檔原始工號＝本人的單（跟本店核定時數歸人同一個鍵；總部鏡像來源的單也一樣）；
 *    (b) 本月有「同姓名、工號不同或空白」的單＝分不出是誰的 → null。已知限制：同店同名的兩個人、月中換過工號的人會落到這裡，那個月不補。
 *  支援店（entry＝有帶時數進來的）：照帳號代號認（同補休帳）。讀表走 payClockRead 請求內快取，同一張單不重複算；rowsBy＝同一次計算共用的各店列（讀不到的也記著）。 */
function payCompSdForms_(rowsBy, st, ym, e, entry) {
  const out = {}, seen = {}, nm = String(e.name || '').trim();
  const take = function (code, acct, own) {
    if (!(code in rowsBy)) rowsBy[code] = payCompSdRows_(code);
    return !!rowsBy[code] && !!acct && rowsBy[code].every(function (r) {
      const d = normCellDate(r.date), h = payNum(r.hours), emp = payXsupId_(r.emp_id), id = String(r.id == null ? '' : r.id).trim(), k = id + '|' + d;
      if (String(r.kind) !== 'ot' || String(r.status) !== 'approved' || payReqVoided_(r) || String(d).slice(0, 7) !== ym) return true;
      if (emp !== acct) return !own || String(r.name || '').trim() !== nm;   // (b)
      if (!(h > 0) || (id && seen[emp + '|' + k])) return true;
      seen[emp + '|' + k] = true;
      out[d] = payR2((out[d] || 0) + h);
      return true;
    });
  };
  const ok = take(payStore(st), payXsupId_(e.emp_id), true) &&
    ((entry && entry.stores) || []).every(function (s) { return take(payStore(s.code), payXsupId_(s.acct), false); });
  return ok ? out : null;
}
/* ── 同一天有補休又有加班：讀當天加班單 END ── */
/** 支援店記的假提醒（paySupportLeaveList_）拿掉「補休、而且已經被 payCompXotH_ 算進抵加班」的列（主管 2026-12-01 甲案：補休不再提醒，其他假別照舊）。
 *  used＝payCompXotH_ 回的 used；null＝這人這次沒有抵支援補休（沒有支援帳號、計時、補休讀不全 comp_xerr、時數 0）＝原樣回傳。
 *  跟抵扣同一個判斷：payCompXotH_ 沒算進去的補休列（名冊同名兩列、帳號不在帶入名單、本店已有鏡像列、不在本月／截止日內）都會留著。 */
function payCompXotRest_(list, used, XS, name) {
  if (!used) return list;
  const nm = String(name || '').trim();
  return list.filter(function (x) {
    if (x.type !== PAY_COMP_NAME) return true;
    const k = XS.sheetKey(payXsupCode_(x.store));
    return !(k && used[k + '|' + x.date + '|' + nm]);
  });
}
/** 申請單有沒有作廢標記（voided_at 有值；Sheets 可能轉成 Date）。支援帳號那段用（同 payDupXacctCore_ 的判斷）；歷任單位舊路不看（改版前就這樣，另案）。 */
function payReqVoided_(r) { const v = r && r.voided_at; return !(v === null || v === undefined || String(v).trim() === ''); }
/** 'YYYY-MM' 的下一個月（期間補休帳列月份用） */
function payNextYm_(ym) {
  const y = Number(String(ym).slice(0, 4)), m = Number(String(ym).slice(5, 7));
  return m >= 12 ? (y + 1) + '-01' : y + '-' + (m < 9 ? '0' : '') + (m + 1);
}
/** 一個支援帳號在某店的列：交給 payCompUsedRows_.take 的 by（帳號認人）。mOk(d)：月帳＝一律 true；期間帳＝那天的月份這個帳號算不算這位。
 *  leave 分頁沒有 emp_id：用那家店的打卡名冊把姓名對回帳號，只認「名冊上這個姓名只有一列、而且就是這個帳號」。
 *  名冊同名兩列以上＝分不出是誰 → 這列不算（不猜；payLeavePicker_ 遇到同名會照在職／最後一列猜，猜錯就吃到同名同事的補休）。
 *  申請單（requests）有 emp_id，一律照帳號算，不受同名影響；leave 列通常是核准申請時寫的、同一天取大，所以不會因此少算自己的。
 *  roster()＝那家店打卡名冊（有補休 leave 列才讀；每次用到都呼叫，讀不到由呼叫端記）；byName＝同一請求內各店共用的「姓名 → 帳號」快取。 */
function payCompXsupBy_(a, mOk, roster, byName) {
  return {
    req: function (r, d) { return payXsupId_(r.emp_id) === a.acct && mOk(d); },
    leave: function (l, d) {
      if (!mOk(d)) return false;
      const ro = roster();
      if (!(a.code in byName)) {
        const m = {};
        (ro || []).forEach(function (r) { const n = String((r && r.name) || '').trim(); if (n) (m[n] = m[n] || []).push(payXsupId_(r.emp_id)); });
        byName[a.code] = m;
      }
      const hit = byName[a.code][String(l['姓名'] || '').trim()] || [];
      return hit.length === 1 && hit[0] === a.acct;
    },
  };
}
/** 一次把補休帳要的表讀好（效能鐵則：逐人迴圈裡不准 payRead／payClockRead）：各店 requests、leave 分頁，用到才讀、讀過快取。
 *  forEmp(e, store)＝{allowed, ym, ot_h, used_h, balance_h}。對人：歷任門市（payEmpStoresMap）＋本店，用姓名對（同 leave 分頁的對法）。 */
function payCompMonthBook(ym, opt) {
  const empStores = payEmpStoresMap();
  const cache = {}, readFail = {}, errBy = {};
  let kindErrN = 0;   // 讀不到、日別查不到的次數（kindErr()）
  let curErr = false;   // 目前這位同仁（forEmp 進行中）有沒有讀表失敗或日別查詢出錯（empErr，鎖定檢查用，Codex 第三次 S2）
  function rowsOf(st, sheet) {
    const k = st + '|' + sheet;
    if (!(k in cache)) { try { cache[k] = payClockRead(st, sheet); } catch (e) { cache[k] = []; kindErrN++; readFail[k] = true; } }   // 某店暫時開不起來不該讓整頁掛掉（存名單的補休提醒算「沒檢查成」）
    if (readFail[k]) curErr = true;
    return cache[k];
  }
  let sIdx = null; const holBy = {}; let elecRows = (opt && opt.elecRows) || null;   // opt.elecRows：指定名單快照（存名單時的補休提醒）
  /** 這位同仁本月核准加班單日期的班表日別（只在 PAY_COMP_OTKIND_FROM 之後的月份、有加班單時才查）；整個查不到回 null＝照舊全算 */
  function otKinds(e, store, ots) {
    if (String(ym) < PAY_COMP_OTKIND_FROM || !ots.length) return null;
    try {
      const st = payStore(store);
      if (!sIdx) sIdx = paySchedIndex_();
      if (!(st in holBy)) { const hr = payHolidayRow(ym, st); holBy[st] = hr ? payHolidayDates(hr) : []; }
      const cells = paySchedMonth_(ym, st, [e], sIdx)[String(e.emp_id)] || {};
      const mv = (payHolMoved_(ym, st, [e], holBy[st], sIdx) || {})[String(e.emp_id)] || {};
      if (elecRows === null) elecRows = payElecOn_(ym) ? payHolEmpRows_() : [];   // 選舉假：套用的那天補休照國定假日（同 payOtDailySum）
      const hol = payHolKeep_(holBy[st], mv).map(function (d) { return String(d).trim(); })
        .concat(payElecApply_(payElecDates_(elecRows, ym, st, String(e.emp_id)), cells, holBy[st]));
      const out = {};
      ots.forEach(function (x) {
        const d = String(x.date);
        out[d] = payOtKindOf(cells[d] || null, hol.indexOf(d) >= 0);   // 班表查不到時仍看節日清單（與薪資 payOtDailySum 一致，Fable 審查）
        if (!cells[d]) kindErrN++;   // 加班那天班表缺格：日別是猜的（存名單的補休提醒算「沒檢查成」，Codex 複審 S2）
      });
      return out;
    } catch (err) { kindErrN++; curErr = true; kindThrew = true; return null; }
  }
  let kindThrew = false;   // 目前這位同仁的日別查詢丟過例外（支援帳號的人要標讀不全用）
  const XS = payCompXsup_(), xErrBy = {}, byName = {};   // 支援店帳號（2026-12-01，payCompXsup_）
  let HK = null;   // 歷任單位去重用的識別快取（有人歷任單位兩個以上才建）
  return {
    kindErr: function () { return kindErrN > 0; },   // 有人的班表日別查不到（照舊全算）→ 存名單的補休提醒算「沒檢查成」
    empErr: function (id) { return !!errBy[String(id == null ? '' : id).trim()]; },   // 這位同仁的帳讀表失敗／日別查詢出錯（班表缺格不算：鎖定另有 sched_missing）
    /** 支援店帳號那段沒讀全（對照表、那家店的申請／請假／名冊讀不到）的同仁工號（鎖月：有就不鎖，回 recheck_failed） */
    xErrIds: function () { return Object.keys(xErrBy); },
    forEmp: function (e, store) {
      curErr = false;
      const name = String(e.name || '').trim();
      let sts = (empStores[String(e.emp_id)] || []).slice();
      if (sts.indexOf(payStore(store)) < 0) sts.push(payStore(store));
      if (sts.length > 1) sts = payHistDedup_(sts, payStore(e.store), HK || (HK = payHistKeyCtx_()));   // 同一張打卡表只讀一次（留薪資主檔那一家）
      const ots = [], used = payCompUsedRows_(name, function (d) { return String(d).slice(0, 7) === ym; });
      sts.forEach(function (st) {
        const rq = rowsOf(st, 'requests');
        rq.forEach(function (r) {
          if (String(r.name || '').trim() !== name) return;
          const d = normCellDate(r.date), h = payNum(r.hours);
          if (String(d).slice(0, 7) !== ym || !(h > 0)) return;
          if (String(r.kind) === 'ot' && String(r.status) === 'approved') ots.push({ date: d, h: h });
        });
        used.take(rq, rowsOf(st, 'leave'));   // 補休已用：鏡像列不算（payCompUsedRows_）
      });
      /* 支援店帳號（payCompXsup_）：對照表同一員工編號、時數算給這家的其他帳號，加班單與補休一起算進來；沒有這種帳號＝這段什麼都不做（不多讀任何打卡表） */
      const xs = XS.accts(e, payStore(store), [ym], sts);
      const xr = payCompXsupRows_(xs.list, rowsOf, function (c, sh) { return !!readFail[c + '|' + sh] || payClockMissing_(c, sh); },
        function (d) { return String(d).slice(0, 7) === ym; }, function () { return true; }, byName);
      let xErr = xs.err || xr.err;
      const allOts = xr.ots.length ? ots.concat(xr.ots) : ots;
      kindThrew = false;
      const c = payCompMonthCalc(allOts, used.leaves, used.reqs, otKinds(e, store, allOts));
      if (xs.list.length && kindThrew) xErr = true;   // 有支援帳號的人日別查詢丟例外：加班可能全算 → 也標讀不全（Codex 可見性）
      if (xr.used_h) { c.used_h = payR2(c.used_h + xr.used_h); c.balance_h = payR2(c.ot_h - c.used_h); }   // 支援店那幾份表各自取大後加上（沒有支援帳號＝不動）
      c.allowed = payIsFt(e); c.ym = ym;
      if (xErr) { c.incomplete = true; curErr = true; xErrBy[String(e.emp_id).trim()] = true; if (xs.err || xr.err) kindErrN++; }   // 只有讀不到時才多這一欄（其他人回應形狀不變）
      if (curErr) errBy[String(e.emp_id).trim()] = true;
      return c;
    },
  };
}

/** 台北今天（Code.gs 的 todayTaipeiStr；只載入 Payroll.gs 的測試環境沒有它就自己算） */
function payCompToday() {
  try { return todayTaipeiStr(); } catch (e) { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }
}
/** 正職判斷（與 payCalcOne 同一條） */
function payIsFt(e) { return !!e && (String(e.is_full_time).toLowerCase() === 'true' || e.is_full_time === true); }

/** 某店某月補休帳是負的正職：[{emp_id, name, ot_h, used_h, balance_h}]（鎖定前、20／25 號檢查共用）。 */
function payCompNegatives(ym, store, book) {
  const st = payStore(store);
  const bk = book || payCompMonthBook(ym);
  const out = [];
  // 選舉假名單上的人（含當月離職、主檔已停用）也要檢查：選舉日的加班不能抵補休，會讓他的補休帳變負（Codex 複審 S2）
  const elecIds = {};
  if (payElecOn_(ym)) { const er = payHolEmpRows_(), d0 = payElecDateOf_(er, ym, st);
    payElecRowsOf_(er, ym, st).forEach(function (r) { if (payElecYmd_(r.date) === d0) elecIds[String(r.emp_id == null ? '' : r.emp_id).trim()] = true; }); }
  payRead('master').forEach(function (e) {
    const elected = !!elecIds[String(e.emp_id).trim()] && payInRoster_(e, st, ym);
    if ((String(e.active).toLowerCase() !== 'true' && !elected) || payStore(e.store) !== st || !payIsFt(e)) return;
    const c = bk.forEmp(e, st);
    if (c.balance_h < 0) out.push({ emp_id: String(e.emp_id), name: String(e.name), ot_h: c.ot_h, used_h: c.used_h, balance_h: c.balance_h });
  });
  return out;
}
/** 選舉假名單上（本店本月、在計薪名冊）的正職裡，補休帳讀表失敗的人（book 要先跑過 payCompNegatives）。沒有名單回 []。 */
function payCompElecErrIds_(ym, store, book) {
  const st = payStore(store);
  if (!payElecOn_(ym) || !book || typeof book.empErr !== 'function') return [];
  const er = payHolEmpRows_(), d0 = payElecDateOf_(er, ym, st);
  const ids = payElecRowsOf_(er, ym, st).filter(function (r) { return payElecYmd_(r.date) === d0; })
    .map(function (r) { return String(r.emp_id == null ? '' : r.emp_id).trim(); });
  return payRead('master').filter(function (e) {
    const id = String(e.emp_id).trim();
    return ids.indexOf(id) >= 0 && payInRoster_(e, st, ym) && payIsFt(e) && book.empErr(id);
  }).map(function (e) { return String(e.emp_id).trim(); });
}
/** 一行字：「A 君：加班 4 − 補休 8 ＝ −4 小時」 */
function payCompNegLine(x) {
  return x.name + '：加班 ' + x.ot_h + ' − 補休 ' + x.used_h + ' ＝ ' + x.balance_h + ' 小時';
}

/** {action:'payroll_comp_check', admin_key, ym?} → 各店補休帳是負的正職（唯讀，給管理者與排程用）。 */
function handlePayrollCompCheck(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = /^\d{4}-\d{2}$/.test(String(body.ym || '')) ? String(body.ym) : payCompToday().slice(0, 7);
  return { ok: true, ym: ym, stores: payCompCheckAll_(ym) };
}
function payCompCheckAll_(ym) {
  const book = payCompMonthBook(ym);
  const out = [];
  const seenX = {};
  payStoreList().forEach(function (s) {
    const list = payCompNegatives(ym, s.code, book);
    const xe = book.xErrIds().filter(function (id) { if (seenX[id]) return false; seenX[id] = true; return true; });   // 這家店檢查到、支援店帳號那段讀不全的人（2026-12-01；沒有就不帶這欄）
    if (list.length || xe.length) out.push(Object.assign({ store: payStore(s.code), name: String(s.name || s.code), list: list }, xe.length ? { incomplete: xe } : {}));
  });
  return out;
}

/* ═══════════════════ 期間補休帳（2026-11-14 Eason：班表截止前 15／10／5 天，行政群列各單位正職本期加班、補休）═══════════════════
 * 跟月補休帳 payCompMonthBook 同一套規則（payCompMonthCalc）：加班＝核准加班單（休息日同日合計只算前 2 小時、例假／國定假日不算）；
 * 補休＝leave 分頁補休 與 審核中／已核准補休申請，同一天取大的；剩／欠＝加班 − 補休。只是把「這個月」換成「from～to」（班表一期 28 天，會跨月）。
 * 唯讀、只給提醒用，不影響薪資計算；月補休帳那支一行沒動。墨竹亭也算（Eason 2026-11-14：墨竹亭現在開放補休）。 */
function payCompPeriodBook(from, to) {
  const empStores = payEmpStoresMap();
  const cache = {}, readFail = {};
  function rowsOf(st, sheet) {
    const k = st + '|' + sheet;
    if (!(k in cache)) { try { cache[k] = payClockRead(st, sheet); } catch (e) { cache[k] = []; readFail[k] = true; } }   // readFail 只給支援店帳號那段用（歷任單位照舊吞掉）
    return cache[k];
  }
  const inRange = function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d)) && d >= from && d <= to; };
  const months = [];   // 期間涵蓋的月份（支援店帳號逐月認：那天的月份這個帳號有沒有算給這位）
  for (let m = String(from).slice(0, 7); m <= String(to).slice(0, 7) && months.length < 3; m = payNextYm_(m)) months.push(m);
  const XS = payCompXsup_(), byName = {};
  let HK = null;   // 歷任單位去重用的識別快取（同月帳）
  let sIdx = null; const holBy = {}; let elecRows = null;
  /** 加班單日期的班表日別：逐月查（期間跨月）；某個月查不到就那個月照舊全算（同月補休帳） */
  function otKinds(e, store, ots) {
    if (!ots.length) return null;
    const st = payStore(store), out = {};
    ots.map(function (x) { return String(x.date).slice(0, 7); }).filter(function (v, i, a) { return a.indexOf(v) === i; }).forEach(function (ym) {
      if (String(ym) < PAY_COMP_OTKIND_FROM) return;
      try {
        if (!sIdx) sIdx = paySchedIndex_();
        const hk = st + '|' + ym;
        if (!(hk in holBy)) { const hr = payHolidayRow(ym, st); holBy[hk] = hr ? payHolidayDates(hr) : []; }
        const cells = paySchedMonth_(ym, st, [e], sIdx)[String(e.emp_id)] || {};
        const mv = (payHolMoved_(ym, st, [e], holBy[hk], sIdx) || {})[String(e.emp_id)] || {};
        if (elecRows === null) elecRows = payHolEmpRows_();   // 選舉假：套用的那天照國定假日（同月補休帳；全部列，月份由 payElecDates_ 篩）
        const hol = payHolKeep_(holBy[hk], mv).map(function (d) { return String(d).trim(); })
          .concat(payElecOn_(ym) ? payElecApply_(payElecDates_(elecRows, ym, st, String(e.emp_id)), cells, holBy[hk]) : []);
        ots.forEach(function (x) {
          const d = String(x.date);
          if (d.slice(0, 7) === ym) out[d] = payOtKindOf(cells[d] || null, hol.indexOf(d) >= 0);
        });
      } catch (err) { kindThrew = true; /* 這個月查不到：這個月的加班照舊全算（有支援帳號的人另標讀不全） */ }
    });
    return out;
  }
  let kindThrew = false;
  return {
    forEmp: function (e, store) {
      const name = String(e.name || '').trim();
      let sts = (empStores[String(e.emp_id)] || []).slice();
      if (sts.indexOf(payStore(store)) < 0) sts.push(payStore(store));
      if (sts.length > 1) sts = payHistDedup_(sts, payStore(e.store), HK || (HK = payHistKeyCtx_()));   // 同月帳：同一張打卡表只讀一次
      const ots = [], used = payCompUsedRows_(name, inRange);
      sts.forEach(function (st) {
        const rq = rowsOf(st, 'requests');
        rq.forEach(function (r) {
          if (String(r.name || '').trim() !== name) return;
          const d = normCellDate(r.date), h = payNum(r.hours);
          if (!inRange(d) || !(h > 0)) return;
          if (String(r.kind) === 'ot' && String(r.status) === 'approved') ots.push({ date: d, h: h });
        });
        used.take(rq, rowsOf(st, 'leave'));   // 補休已用：同月補休帳（payCompUsedRows_）
      });
      /* 支援店帳號：同月補休帳（payCompXsup_），只是逐月認帳號（那天所在的月份，這個帳號的時數算給這位才算） */
      const xs = XS.accts(e, payStore(store), months, sts);
      const xr = payCompXsupRows_(xs.list, rowsOf, function (c, sh) { return !!readFail[c + '|' + sh] || payClockMissing_(c, sh); },
        inRange, function (a, d) { return !!a.months[String(d).slice(0, 7)]; }, byName);
      let xErr = xs.err || xr.err;
      const allOts = xr.ots.length ? ots.concat(xr.ots) : ots;
      kindThrew = false;
      const c = payCompMonthCalc(allOts, used.leaves, used.reqs, otKinds(e, store, allOts));
      if (xs.list.length && kindThrew) xErr = true;
      if (xr.used_h) { c.used_h = payR2(c.used_h + xr.used_h); c.balance_h = payR2(c.ot_h - c.used_h); }
      c.allowed = payIsFt(e); c.from = from; c.to = to;
      if (xErr) c.incomplete = true;   // 只有讀不到時才多這一欄
      return c;
    },
  };
}
/** mini 呼叫用的金鑰：同考勤提醒（光復指令碼屬性 ATT_ALERT_SVC_KEY）；沒設＝不開放 */
function payCompSvcOk_(body) {
  let key = '';
  try { key = String(PropertiesService.getScriptProperties().getProperty('ATT_ALERT_SVC_KEY') || ''); } catch (e) { key = ''; }
  return !!key && typeof body.svcKey === 'string' && body.svcKey === key;
}
/** {action:'payroll_comp_period', svcKey|admin_key, from, to, roster?} → 各店在職正職、這段期間有加班或補休的人（唯讀）。
 *  回 {ok, from, to, stores:[{store, name, list:[{emp_id, name, ot_h, used_h, balance_h}]}]}，門市依門市表順序，兩個都是 0 的不列。 */
function handlePayrollCompPeriod(body) {
  body = body || {};
  if (!checkAdmin(body) && !payCompSvcOk_(body)) return { ok: false, error: 'unauthorized' };
  const from = String(body.from || ''), to = String(body.to || '');
  const okD = function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z')); };
  if (!okD(from) || !okD(to) || from > to || (Date.parse(to) - Date.parse(from)) / 86400000 > 40) return { ok: false, error: 'bad_input' };
  const book = payCompPeriodBook(from, to);
  const master = payRead('master');
  const stores = [];
  payStoreList().forEach(function (s) {
    const st = payStore(s.code), list = [];
    master.forEach(function (e) {
      if (String(e.active).toLowerCase() !== 'true' || payStore(e.store) !== st || !payIsFt(e)) return;
      const c = book.forEmp(e, st);
      if (c.ot_h > 0 || c.used_h > 0 || c.incomplete) list.push(Object.assign({ emp_id: String(e.emp_id), name: String(e.name), ot_h: c.ot_h, used_h: c.used_h, balance_h: c.balance_h },
        c.incomplete ? { incomplete: true } : {}));   // incomplete：支援店帳號那段讀不到（2026-12-01；只有這時才帶）
    });
    if (list.length) stores.push({ store: st, name: String(s.name || s.code), list: list });
  });
  const out = { ok: true, from: from, to: to, stores: stores };
  // roster:true（2026-11-14）：另回全部在職正職（給 mini 判斷排班沒標正職／計時的人，例：央廚固定排班），只有門市、編號、姓名
  if (body.roster === true) out.ft = master.filter(function (e) { return String(e.active).toLowerCase() === 'true' && payIsFt(e); })
    .map(function (e) { return { store: payStore(e.store), emp_id: String(e.emp_id), name: String(e.name).trim() }; });
  return out;
}

/* 補休為負的 20／25 號提醒：已停用（Eason 2026-11-22 定案：「補休為負的提醒不做。現在小幫手已經有定期整理提醒在群組了，不個別提醒主管。」）。
   原本每天 09:00 觸發器跑、20、25 號檢查各店補休帳，有負數就寫通知匣＋用打卡官方帳號私訊值班主管（2026-11-01 起）。
   ⚠ payCompCheckDaily 這個名字要留著：正式端若還有舊觸發器，函式不見會每天報錯；它現在什麼都不做。
     舊觸發器用 payroll_comp_trigger_setup 清掉（現在只刪不建）。
   鎖月時「補休帳是負的不能鎖定」（handlePayrollFinalize → payCompNegatives／payCompNegLine）是鎖月規則，不是提醒，照舊。
   原本的 payCompCheckRun_（檢查＋通知）、payCompPushManagers_（私訊值班主管）沒有其他呼叫者，一起刪掉（要找回看 git 歷史 49dc85e）。 */
// 通知匣網址（payInboxNotify_ 用：每日重算失敗、月加班同步、當日出勤滿 10 小時）
var PAY_NOTIFY_INBOX_URL = 'https://script.google.com/macros/s/AKfycbyZ-sVl9KbKhotjsFhKg9Id7j4qgNRf6wSlSCacoBe7lATkuJFb9_ShCaicAJuLOak/exec';
function payCompCheckDaily() { return; }
/** 通知匣一般件；成功判準 ok===true && added===true。任何情況都不拋例外。 */
function payInboxNotify_(title, text, keyEvent, from, prefix) {
  try {
    const tok = PropertiesService.getScriptProperties().getProperty('NOTIFY_INBOX_TOKEN');
    if (!tok) { Logger.log('通知匣沒設密碼（NOTIFY_INBOX_TOKEN）：' + title); return false; }
    const payload = JSON.stringify({ action: 'add', token: tok, from: from || '補休檢查', title: String(title).slice(0, 60),
      text: String(text).slice(0, 1000), level: 'normal', key: (prefix || 'compcheck') + ':' + String(keyEvent).toLowerCase().replace(/[^a-z0-9-]/g, '') });
    for (let i = 0; i < 3; i++) {
      try {
        const res = UrlFetchApp.fetch(PAY_NOTIFY_INBOX_URL, { method: 'post', contentType: 'application/json', payload: payload,
          muteHttpExceptions: true, followRedirects: true });
        if (res.getResponseCode() === 200) {
          const d = JSON.parse(res.getContentText());
          if (d && d.ok === true && d.added === true) return true;
        }
      } catch (err) { Logger.log('通知匣第 ' + (i + 1) + ' 次寫入失敗：' + err); }
      if (i < 2) Utilities.sleep(i ? 15000 : 5000);
    }
    return false;
  } catch (err) { return false; }
}
/** {action:'payroll_comp_trigger_setup', admin_key} → 只刪不建（2026-11-22 補休提醒停用）：把 handler 是 payCompCheckDaily 的觸發器全部刪掉，
 *  回 { ok, removed:<刪了幾個>, triggers:[剩下的 handler 名稱] }。其他觸發器（payRestOverDaily、payAsOfDaily…）不動。重跑安全（第二次 removed＝0）。 */
function handlePayrollCompTriggerSetup(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'payCompCheckDaily') { ScriptApp.deleteTrigger(t); removed++; } });
  return { ok: true, removed: removed, triggers: ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); }) };
}

/* 單日核定超過 10 小時（2026-11-01 Eason；2026-11-23 起改「當日出勤滿 10 小時」，見下）：照實核定、不擋，每天 09:00 把各店「前一天」的人列進通知匣（一般件）。
   打卡端的上班卡擋法在 Rest.gs；這裡只看主管實際核了幾小時（approved 分頁，同一天多筆取最新）。
   總部的 HQ- 同仁由央廚表鏡像過去（Mirror.js），兩家店同一人同一天只列一次。觸發器用 payroll_rest_trigger_setup 建。 */
var PAY_DAY_MAX_H = 10;
/* 2026-11-23 Eason 新定義：當日出勤＝核定時數（已含出差）＋已核准請假時數（leave 分頁，出差那列不重算）；「滿 10」含剛好 10 小時。
   同一人（姓名去空白）跨店加總；總部鏡像列（mirror_src 有值）不算（原本靠「同名只列一次」擋重複，改加總後要明確排除）。
   設計：~/加盟名單平台/_brain_out/cap10-newdef/design.md §6.2 */
function payRestOverList_(date) {
  const stores = [];
  /* 同一份打卡試算表只讀一次（2026-12-09）：HQ／MZTHQ／SSLHQ 三個總部計薪單位共用總部打卡表，以前三家各讀一次、同一列核定加三遍（12/8 核定 10 小時被報成 30）。
     來源＝門市表 clock_ss_id（去頭尾空白；貼成網址取 /d/ 後那段）；沒填＝本系統試算表（只有預設店會走到，payHasClock 已擋掉其他沒填的）。
     先到先用（payStoreList 的店序），掛在第一家名下（＝以前三份一樣多時 payDayLoadOver_ 挑的那家）；不同試算表照舊跨店相加。
     只影響超時提醒（payroll_rest_check 查詢、09:00 通知）：薪資計算不走這支，payDayLoadOver_／payStoreList／payClockRead 都沒改。 */
  const seenSrc = {};
  const srcOf = function (row) {
    let raw = String((row && row.clock_ss_id) || '').trim();
    if (!raw) { try { raw = payStore(row.code) === PAY_DEFAULT_STORE ? String(spreadsheetId() || '').trim() : ''; } catch (e) { raw = ''; } }   // 只有預設店留空＝本系統試算表
    const m = raw.match(/\/d\/([a-zA-Z0-9\-_]+)/);
    return m ? m[1] : raw;
  };
  payStoreList().forEach(function (s) {
    if (!payHasClock(s.code)) return;
    const src = srcOf(s);
    if (src && seenSrc[src]) return;
    if (src) seenSrc[src] = true;
    var leave = [];
    try { leave = payClockRead(s.code, 'leave') || []; } catch (e) { leave = []; }   // 讀不到請假＝少算（只會少列，不會多列）
    stores.push({ store: payStore(s.code), store_name: String(s.name || s.code), approved: payClockRead(s.code, 'approved'), leave: leave });
  });
  return payDayLoadOver_(date, stores);
}
/** 純計算（測試、試算共用）：stores＝[{store, store_name, approved:列, leave:列}]（店序）→ 當日出勤滿 10 小時的人。
 *  每人一筆：store／store_name＝核定時數最多那家（一樣多取店序前面），hours＝核定＋請假合計，approved_h、leave_h 分開帶；
 *  periods：只有一家＝那家的時段（同以前）；跨店＝各家「店名 時段」用「；」接。 */
function payDayLoadOver_(date, stores) {
  const by = Object.create(null), order = [];   // 用姓名當鍵：不繼承原型，姓名叫 constructor、__proto__ 之類也不會出錯
  const nmOf = function (v) { return String(v == null ? '' : v).replace(/\s/g, ''); };
  const r2 = function (x) { return Math.round(x * 100) / 100; };
  stores.forEach(function (s, si) {
    const own = (s.approved || []).filter(function (r) { return !payIsMirrorRow_(r); });
    const day = buildLatestApprovedMap(own)[date] || {};
    Object.keys(day).forEach(function (emp) {
      const r = day[emp], nm = nmOf(r.name || emp);
      if (!by[nm]) { by[nm] = { name: String(r.name || emp), parts: [], leave_h: 0, trip: {} }; order.push(nm); }
      by[nm].parts.push({ si: si, store: s.store, store_name: s.store_name, emp_id: emp, h: payNum(r.approved_hours), periods: String(r.periods || '') });
    });
  });
  stores.forEach(function (s, si) {
    (s.leave || []).forEach(function (l) {
      if (payIsMirrorRow_(l) || normCellDate(l['日期']) !== date) return;
      const t = String(l['假別'] || '').trim(), h = Number(l['時數']);
      if (t === '出差' && h > 0 && isFinite(h)) {   // 只給通知的說明文字用，不加進任何時數
        const q = by[nmOf(l['姓名'])];
        if (q) q.trip[si] = (q.trip[si] || 0) + h;
      }
      if (!t || t === '出差' || l['時數'] === '' || l['時數'] == null || !isFinite(h) || h <= 0) return;   // 出差時數已在核定時數裡
      const nm = nmOf(l['姓名']);
      if (by[nm]) by[nm].leave_h += h;   // 只看那天有核定的人（沒核定＝還沒進「核定」通知）
    });
  });
  /* 核定時數比時段合計多的部分要在通知裡講出來（2026-12-30；只加說明文字，時數、門檻、誰列入都不看這段）：
     出差欄的時數加在核定時數裡、核定列的 periods 沒有它。時段格式看不懂（回 null）＝無法確認合計，那個人整筆不標。 */
  const spanMin = function (periods) {   // 回整數分鐘
    let min = 0;
    const ok = periods.split(',').every(function (seg) {
      if (!seg.trim()) return true;
      const m = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(seg);
      if (!m) return false;
      const d = (Number(m[3]) * 60 + Number(m[4])) - (Number(m[1]) * 60 + Number(m[2]));
      min += d > 0 ? d : d + 1440;   // 跨夜同核定時的算法
      return true;
    });
    return ok ? min : null;
  };
  const noteOf = function (p) {
    /* 通知顯示的是跨店合併後的核定與時段，所以看整個人的淨差額（多的少的互抵）；合計對得上就什麼都不標。
       一律用分鐘比，最後才換成小時（逐筆換小時再捨入，加起來會差出 0.01）。
       核定時數是每筆四捨五入到兩位小數：換回整分鐘後再捨入一次等於原值的，就用整分鐘；對不回去的（手填等）照原值算 */
    const gapBy = {};
    let net = 0, hSum = 0, span = 0;
    const known = p.parts.every(function (x) {
      const w = spanMin(x.periods);
      if (w === null) return false;
      const m = Math.round(x.h * 60);
      const g = (r2(m / 60) === x.h ? m : x.h * 60) - w;
      net += g; hSum += x.h; span += w;
      if (g > 0) gapBy[x.si] = (gapBy[x.si] || 0) + g;
      return true;
    });
    if (!known || net < 0.5 || Math.round(hSum * 60) <= span) return '';   // 不到半分鐘、或核定合計沒有比時段合計多＝不標
    /* 出差只算登記那家、最多講到那家的差額，合起來也不超過淨差額 */
    let tripH = 0, tripMin = 0;
    Object.keys(gapBy).forEach(function (si) {
      const t = p.trip[si] || 0;
      tripH += Math.min(r2(gapBy[si] / 60), t);
      tripMin += Math.min(gapBy[si], t * 60);
    });
    const all = r2(net / 60), trip = r2(Math.min(tripH, all));
    const rest = net - tripMin < 0.5 ? 0 : r2(all - trip);   // 出差以分鐘算已蓋滿，就不再冒出 0.01
    if (trip > 0) return '，含出差 ' + trip + (rest > 0 ? '、時段外 ' + rest : '');
    return rest > 0 ? '（含時段外 ' + rest + '）' : '';
  };
  const out = [];
  order.forEach(function (nm) {
    const p = by[nm], ap = p.parts.reduce(function (a, x) { return a + x.h; }, 0), tot = r2(ap + p.leave_h);
    if (tot < PAY_DAY_MAX_H) return;
    const main = p.parts.slice().sort(function (a, b) { return (b.h - a.h) || (a.si - b.si); })[0];
    const row = { store: main.store, store_name: main.store_name, emp_id: main.emp_id, name: p.name, hours: tot,
                  approved_h: r2(ap), leave_h: r2(p.leave_h),
                  periods: p.parts.length > 1 ? p.parts.map(function (x) { return x.store_name + ' ' + x.periods; }).join('；') : main.periods };
    const note = noteOf(p);
    if (note) row.approved_note = note;   // 沒有差額就不帶這欄（回傳與通知字跟以前一樣）
    out.push(row);
  });
  return out;
}
function payYesterday_() {
  return Utilities.formatDate(new Date(Date.now() - 86400000), 'Asia/Taipei', 'yyyy-MM-dd');
}
/** {action:'payroll_rest_check', admin_key, date?} → 那天（預設昨天）當日出勤（核定＋請假）滿 10 小時的人（唯讀；2026-11-23 起新定義）。 */
function handlePayrollRestCheck(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '')) ? String(body.date) : payYesterday_();
  return { ok: true, date: date, list: payRestOverList_(date) };
}
function payRestOverDaily() {
  payRestOverRun_(payYesterday_());
  try {
    const r = payOtMonthSync_();
    if (r.errors.length || r.write_errors.length) payInboxNotify_('月加班同步有店失敗', '算不出來：' + r.errors.join('、') + '；寫不進去：' + r.write_errors.join('、') + (r.errors.length ? '。該店加班時數暫用上次成功的數字' : ''), 'otmonth-fail-' + r.date, '超時檢查', 'otmonth');
  } catch (e) { payInboxNotify_('月加班同步失敗', String(e), 'otmonth-fail-' + payYesterday_(), '超時檢查', 'otmonth'); }
}
/** 實際檢查＋通知（date 可指定，給手動補跑）。任何一步失敗都不拋例外。 */
function payRestOverRun_(date) {
  const md = (+date.slice(5, 7)) + '/' + (+date.slice(8, 10));
  let list = [];
  try { list = payRestOverList_(date); } catch (err) {
    payInboxNotify_('超時檢查讀不到資料', md + ' 核定工時檢查失敗：' + err, 'restover-fail-' + date, '超時檢查', 'restover');
    return { list: [], inbox: false, error: String(err) };
  }
  if (!list.length) return { list: [], inbox: false };
  const by = {};
  list.forEach(function (x) { (by[x.store_name] = by[x.store_name] || []).push(x); });
  const lines = Object.keys(by).map(function (st) {
    return '【' + st + '】\n' + by[st].map(payRestOverLine_).join('\n');
  });
  const msg = payRestOverText_(md, list.length, lines);
  const inbox = payInboxNotify_(msg.title, msg.text, 'restover-' + date, '超時檢查', 'restover');
  return { list: list, inbox: inbox };
}
/* 09:00 通知匣的字（2026-11-23 主管定第 9 點：標題「M/D 當日出勤滿 10 小時：N 人」、每人「X 小時（核定 a＋請假 b；時段）」）。
   內文第一行、最後一句是跟著新定義改的建議字（待主管看）。 */
function payRestOverLine_(x) {
  return x.name + ' ' + x.hours + ' 小時（核定 ' + x.approved_h + (x.approved_note || '') + '＋請假 ' + x.leave_h + (x.periods ? '；' + x.periods : '') + '）';
}
function payRestOverText_(md, n, lines) {
  return { title: md + ' 當日出勤滿 ' + PAY_DAY_MAX_H + ' 小時：' + n + ' 人',
           text: md + ' 各店當日出勤（核定＋已核准請假）滿一天 ' + PAY_DAY_MAX_H + ' 小時（照實核定、已照付）：\n' + lines.join('\n') +
                 '\n\n請提醒店長排班與下班時間控制在未滿 ' + PAY_DAY_MAX_H + ' 小時（含請假）。' };
}
/** {action:'payroll_rest_trigger_setup', admin_key} → 建每天 09:00 的 payRestOverDaily（同名先刪，重跑不疊）。 */
function handlePayrollRestTriggerSetup(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'payRestOverDaily' || t.getHandlerFunction() === 'payAsOfDaily') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('payRestOverDaily').timeBased().everyDays(1).atHour(9).inTimezone('Asia/Taipei').create();
  ScriptApp.newTrigger('payAsOfDaily').timeBased().everyDays(1).atHour(6).inTimezone('Asia/Taipei').create();   // 薪資草稿每日重算（2026-11-17）
  return { ok: true, triggers: ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); }) };
}

/** 打卡紀錄查詢（管理者）：某月每人每日的原始打卡事件＋主管核定結果。
 *  只讀不寫，資料直接來自打卡系統的 events／approved 分頁（與月表同源）。*/
function handlePayrollPunch(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  const only = body.emp_id ? String(body.emp_id) : '';
  const stP = payStore(body.store);
  if (!payHasClock(stP)) return { ok: false, error: 'no_clock',
    message: '門市 ' + stP + ' 尚未連結打卡系統，沒有打卡紀錄可看。' };
  let ownP;   // 共用打卡表的單位只列自己的人（2026-12-05 主管：比照出勤紀錄表，同一支判斷）；其他門市是 null＝不過濾
  try { ownP = payAttOwnUnit_(stP, ym, payScopeOf_(body)); }
  catch (e) {
    Logger.log('payAttOwnUnit_：' + (e && e.message));
    return { ok: false, error: '暫時讀不到薪資主檔，請稍後再試',   // 打卡紀錄分頁直接顯示 error 這一欄，所以寫中文
      message: '暫時讀不到薪資主檔，分不出哪些人屬於這個單位，所以先不列出打卡紀錄。請稍後再試；一直這樣請找系統管理者。' };
  }
  const roster = payClockRead(stP, 'roster');
  const nameById = {};
  roster.forEach(function (r) { nameById[String(r.emp_id)] = r.name; });
  const events = payClockRead(stP, 'events');
  const approvedMap = buildLatestApprovedMap(payClockRead(stP, 'approved'));

  const byKey = {};
  function slot(d, emp) {
    const k = d + '|' + emp;
    if (!byKey[k]) byKey[k] = { date: d, emp_id: String(emp), name: nameById[emp] || emp,
      punches: [], approved_hours: '', status_text: '', periods: '', manager_name: '' };
    return byKey[k];
  }
  events.forEach(function (e) {
    const ts = normCellTs(e.ts), d = tsDateStr(ts);
    if (d.slice(0, 7) !== ym) return;
    const emp = String(e.emp_id);
    if (only && only !== emp) return;
    const p = { time: tsHm(ts), type: String(e.type || ''), status: String(e.status || ''),
      within: String(e.within_range || ''), dist: e.distance_m === '' || e.distance_m == null ? '' : Number(e.distance_m) };
    if (String(e.source || '') === 'system_cap') p.sys = true;   // 系統補的下班卡（同 Cap10.gs CAP_SRC）；一般卡不帶這個欄位
    slot(d, emp).punches.push(p);
  });
  Object.keys(approvedMap).forEach(function (d) {
    if (String(d).slice(0, 7) !== ym) return;
    Object.keys(approvedMap[d]).forEach(function (emp) {
      if (only && only !== String(emp)) return;
      const rec = approvedMap[d][emp], t = slot(d, emp);
      t.approved_hours = rec.approved_hours === '' || rec.approved_hours == null ? '' : Number(rec.approved_hours);
      t.status_text = String(rec.status_text || '');
      t.periods = String(rec.periods || '');
      t.manager_name = String(rec.manager_name || '');
    });
  });
  const rows = Object.keys(byKey).sort().map(function (k) { return byKey[k]; });
  rows.forEach(function (r) { r.punches.sort(function (a, b) { return a.time < b.time ? -1 : 1; }); });

  /* 總表：全體同仁當月統計（不受單人篩選影響）
     出勤工時＝核定時數合計；異常筆數＝status!=='ok' 的打卡事件數；
     請假時數＝leave 分頁該月合計；忘刷＝pairShifts 未配對的日數＋核定狀態標「少刷N組卡」的日數；
     遲到／早退＝核定狀態字樣的日數 */
  const sum = {};
  function box(emp) {
    if (!sum[emp]) sum[emp] = { emp_id: String(emp), name: nameById[emp] || emp,
      hours: 0, abnormal: 0, leave_h: 0, miss: 0, late: 0, early: 0 };
    return sum[emp];
  }
  const roster_active = roster.filter(function (r) { return String(r.active).toLowerCase() === 'true'; });
  roster_active.forEach(function (r) { box(String(r.emp_id)); });
  Object.keys(approvedMap).forEach(function (d) {
    if (String(d).slice(0, 7) !== ym) return;
    Object.keys(approvedMap[d]).forEach(function (emp) {
      const rec = approvedMap[d][emp], b = box(emp);
      b.hours += Number(rec.approved_hours) || 0;
      const st = String(rec.status_text || '');
      const le = payHasLateEarly(st);
      if (le.late) b.late++;
      if (le.early) b.early++;
    });
  });
  events.forEach(function (e) {
    const d = tsDateStr(normCellTs(e.ts));
    if (d.slice(0, 7) !== ym) return;
    if (String(e.status) !== 'ok') box(String(e.emp_id)).abnormal++;
  });
  const paired = pairShifts(dropDupIgnored_(events, dupIgnoreSet_(approvedMap)));   // 主管認定的重複卡不算忘刷（同 payCollect）
  const today = todayTaipeiStr();
  const missDays = {};
  function markMiss(e, skipToday) {
    const d = (skipToday || !payRules3On_(ym)) ? tsDateStr(e.ts) : loneOutDate_(e.ts);   // 下班卡凌晨 06:00 前算前一天（同 payCollect）
    if (d.slice(0, 7) !== ym) return;
    if (skipToday && d === today) return;   // 今天未配對＝上班中，不算忘刷（同 payCollect）
    missDays[String(e.emp_id) + '|' + d] = true;
  }
  paired.unmatchedIns.forEach(function (e) { markMiss(e, true); });
  paired.unmatchedOuts.forEach(function (e) { markMiss(e, false); });
  // 「第N段下班／上班無打卡」的日子也算忘刷日（與 payCollect 2b) 同一口徑，否則總表跟薪資對不起來）
  Object.keys(approvedMap).forEach(function (d) {
    if (String(d).slice(0, 7) !== ym) return;
    Object.keys(approvedMap[d]).forEach(function (emp) {
      const st = String(approvedMap[d][emp].status_text || '');
      if (payMissingCards(st) || (payNoPunchSeg_(st) && payRules3On_(ym))) missDays[String(emp) + '|' + d] = true;   // 整段沒打卡同 payCollect
    });
  });
  Object.keys(missDays).forEach(function (k) { box(k.split('|')[0]).miss++; });
  {
    const pickLeaveEmp = payLeavePicker_(stP, roster);
    payClockRead(stP, 'leave').forEach(function (l) {
      const emp = pickLeaveEmp(l['姓名'], normCellDate(l['日期']));
      if (!emp) return;
      if (normCellDate(l['日期']).slice(0, 7) !== ym) return;
      box(emp).leave_h += Number(l['時數']) || 0;
    });
  }
  const summary = Object.keys(sum).map(function (k) {
    const b = sum[k]; b.hours = payR2(b.hours); b.leave_h = payR2(b.leave_h); return b;
  }).sort(function (a, b) { return String(a.emp_id) < String(b.emp_id) ? -1 : 1; });

  const mineP = function (list) { return ownP ? list.filter(function (x) { return ownP(x.emp_id); }) : list; };   // 最後才濾：忘刷配對、請假認人照舊看整張打卡表
  return { ok: true, ym: ym, rows: mineP(rows), summary: mineP(summary),
    roster: mineP(roster).filter(function (r) { return String(r.active).toLowerCase() === 'true'; })
                  .map(function (r) { return { emp_id: String(r.emp_id), name: r.name }; }) };
}

/* ═══════════════════ 出勤紀錄匯出（2026-10-09，唯讀）═══════════════════
 * 用途：正式出勤紀錄（勞基法施行細則第 21 條，逐日記載至分鐘），給勞檢／稽核／同仁索取。
 * 依人、依月，整月每一天都列（沒上班的日子也列、空白）。
 * 純函式 payAttendanceBuild 不碰試算表，供 tests/attendance-export.test.js 用 vm 抽出實跑。
 * ⚠ 日期／時間一律過 normCellDate／normCellTs（Sheets 會把日期轉成 Date 物件）；
 *   核定取最新沿用 buildLatestApprovedMap、跨夜歸上班那天沿用 dayPunchSegments（pairShifts），不自己重寫。 */
var PAY_ATT_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
function payAttStatusLabel(status) {
  const s = String(status || '');
  if (s === 'rejected_out_of_range') return '超出範圍，未入帳';
  if (s === 'pending_device_approval') return '新裝置待核准，未入帳';
  if (s === 'rejected_duplicate') return '重複打卡，被系統擋下';
  if (s === 'rejected_device') return '裝置不符，被系統擋下';
  return '未入帳（' + s + '）';
}
function payAttendanceBuild(ym, rosterRows, eventRows, approvedRows, leaveRows, onlyEmp, requestRows, store, noteRows) {
  const y = Number(ym.slice(0, 4)), mo = Number(ym.slice(5, 7));
  const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const dates = [];
  for (var d = 1; d <= dim; d++) dates.push(ym + '-' + (d < 10 ? '0' : '') + d);

  const events = eventRows.map(function (e) {
    return { ts: normCellTs(e.ts), emp_id: String(e.emp_id), type: String(e.type || ''), status: String(e.status || '') };
  });
  const approvedMap = buildLatestApprovedMap(approvedRows);
  const segEvents = dropDupIgnored_(events, dupIgnoreSet_(approvedMap));   // 打卡段不列主管認定的重複卡（2026-11-06）
  const pickLeaveEmp = payLeavePicker_(store || '', rosterRows, store ? undefined : []);

  // 同仁：在職者＋當月有任何紀錄者（離職前的最後一個月也要匯得出來）
  const has = {};
  events.forEach(function (e) { if (tsDateStr(e.ts).slice(0, 7) === ym) has[e.emp_id] = true; });
  Object.keys(approvedMap).forEach(function (dt) {
    if (dt.slice(0, 7) !== ym) return;
    Object.keys(approvedMap[dt]).forEach(function (emp) { has[String(emp)] = true; });
  });
  const leaveBy = {};      // emp -> date -> [{type,hours}]
  leaveRows.forEach(function (l) {
    const dt = normCellDate(l['日期']);
    const emp = pickLeaveEmp(l['姓名'], dt);
    if (!emp || dt.slice(0, 7) !== ym) return;
    has[emp] = true;
    const hrs = l['時數'] === '' || l['時數'] == null ? null : Number(l['時數']);
    ((leaveBy[emp] = leaveBy[emp] || {})[dt] = (leaveBy[emp][dt] || [])).push({ type: String(l['假別'] || ''), hours: isNaN(hrs) ? null : hrs });
  });
  // 已核准申請附的證明（2026-10-30）：emp -> date -> [{label, attach_id}]；作廢、退回、審核中不算
  const attachBy = {};
  (requestRows || []).forEach(function (q) {
    const aid = String(q.attach_id || ''), dt = normCellDate(q.date);
    if (!aid || String(q.status) !== 'approved' || dt.slice(0, 7) !== ym) return;
    const emp = String(q.emp_id);
    ((attachBy[emp] = attachBy[emp] || {})[dt] = (attachBy[emp][dt] || [])).push({ label: String(q.leave_type || q.kind || ''), attach_id: aid });
  });
  // 忘打卡補登第幾次（2026-11-06 Eason：主管核准的忘打卡申請，同一人同一個月依日期排；第 3 次起出勤紀錄表標記）：emp -> date -> N
  const missBy = {}, missList = {};
  (requestRows || []).forEach(function (q) {
    const dt = normCellDate(q.date);
    if (String(q.kind) !== 'miss' || String(q.status) !== 'approved' || dt.slice(0, 7) !== ym) return;
    (missList[String(q.emp_id)] = missList[String(q.emp_id)] || []).push({ dt: dt, c: String(normCellTs(q.created_at) || '') });
  });
  Object.keys(missList).forEach(function (emp) {   // 本月第幾「天」忘打卡（Eason 2026-11-10）：同一天多張只算同一天，依日期先後編號
    const days = {};
    missList[emp].forEach(function (x) { days[x.dt] = true; });
    Object.keys(days).sort().forEach(function (dt, i) { (missBy[emp] = missBy[emp] || {})[dt] = i + 1; });
  });
  // 備注顯示用（2026-12-03，只給畫面「狀態」欄；不影響上面的 miss_n、miss_count，也不碰核定、時數、金額）：
  //  ①忘打卡單補什麼：只收已核准、本月、補上班（in）／補下班（out）／上下班（both）；break（中間休息）維持原樣不顯示。
  //    「核准、本月」的條件與上面 miss_n 那圈相同。
  //  ②加班單時數：kind=ot、已核准、沒作廢（payReqVoided_，同薪資端 payCompXsupRows_）、時數>0；日期＝單上的日期（同 payOtFormsMonth_），同日多張合計。
  //  noteRows 由 handler 傳 payRequestsFor_（總部這類鏡像門市連央廚裡本店同仁的單，同 payOtFormsMonth_）；沒傳＝用 requestRows。
  const missNoteBy = {}, otHBy = {};
  (noteRows || requestRows || []).forEach(function (q) {
    const dt = normCellDate(q.date);
    if (String(q.status) !== 'approved' || dt.slice(0, 7) !== ym) return;
    const emp = String(q.emp_id);
    if (String(q.kind) === 'ot') {
      const h = payNum(q.hours);
      if (payReqVoided_(q) || !(h > 0)) return;
      (otHBy[emp] = otHBy[emp] || {})[dt] = payR2(((otHBy[emp] || {})[dt] || 0) + h);
      return;
    }
    const mt = String(q.miss_type || '');
    if (String(q.kind) !== 'miss' || (mt !== 'in' && mt !== 'out' && mt !== 'both')) return;
    const list = ((missNoteBy[emp] = missNoteBy[emp] || {})[dt] = (missNoteBy[emp][dt] || []));
    const hmIn = payDupHm_(q.start), hmOut = payDupHm_(q.end);
    if (mt === 'in' || mt === 'both') list.push({ hm: hmIn, t: '補' + (hmIn ? ' ' + hmIn + ' ' : '') + '上班' });
    if (mt === 'out' || mt === 'both') list.push({ hm: hmOut, t: '補' + (hmOut ? ' ' + hmOut + ' ' : '') + '下班' });
  });
  function missNoteText_(emp, dt) {   // 同一天多張：依時間先後、相同字樣只留一個，用「、」串
    const list = ((missNoteBy[emp] || {})[dt] || []).slice().sort(function (a, b) {
      if (a.hm === b.hm) return a.t < b.t ? -1 : a.t > b.t ? 1 : 0;
      if (!a.hm) return 1;
      if (!b.hm) return -1;
      return a.hm < b.hm ? -1 : 1;
    });
    const out = [];
    list.forEach(function (x) { if (out.indexOf(x.t) < 0) out.push(x.t); });
    return out.join('、');
  }
  const people = rosterRows.filter(function (r) {
    const emp = String(r.emp_id);
    if (onlyEmp && onlyEmp !== emp) return false;
    return String(r.active).toLowerCase() === 'true' || has[emp];
  }).sort(function (a, b) { return String(a.emp_id) < String(b.emp_id) ? -1 : 1; });

  const employees = people.map(function (r) {
    const emp = String(r.emp_id);
    const mine = segEvents.filter(function (e) { return e.emp_id === emp; });
    var apprH = 0, leaveH = 0, workDays = 0, pendingDays = 0;
    const days = dates.map(function (dt) {
      const seg = dayPunchSegments(mine, emp, dt).segments;
      const invalid = mine.filter(function (e) { return tsDateStr(e.ts) === dt && e.status !== 'ok'; })
        .sort(function (a, b) { return a.ts < b.ts ? -1 : 1; })
        .map(function (e) { return { time: tsHm(e.ts), type: e.type, status: e.status, label: payAttStatusLabel(e.status) }; });
      const rec = (approvedMap[dt] || {})[emp];
      const lv = ((leaveBy[emp] || {})[dt] || []);
      const lvH = lv.reduce(function (a, x) { return a + (x.hours || 0); }, 0);
      var row = {
        date: dt, weekday: PAY_ATT_WEEKDAYS[new Date(dt + 'T00:00:00Z').getUTCDay()],
        segments: seg, invalid: invalid, approved: !!rec,
        periods: rec ? String(rec.periods || '') : '',
        approved_hours: rec && rec.approved_hours !== '' && rec.approved_hours != null ? Number(rec.approved_hours) : null,
        status_text: rec ? String(rec.status_text || '') : '',
        manager: rec ? String(rec.manager_name || '') : '',
        leave: lv, leave_hours: Math.round(lvH * 100) / 100,
        attach: (attachBy[emp] || {})[dt] || [],
        miss_n: (missBy[emp] || {})[dt] || null,   // 這天是本月第幾天有核准的忘打卡（同一天多張算同一天；第 3 天起畫面與 Excel 標記）
        miss_note: missNoteText_(emp, dt),         // 備注顯示用：這天核准的上班／下班忘刷單補什麼（例「補 14:00 下班」）；沒有＝''
        ot_h: (otHBy[emp] || {})[dt] || null       // 備注顯示用：這天核准的加班單時數合計（例 0.5）；沒有＝null。不是核定時數，不進任何合計
      };
      if (row.approved_hours != null) { apprH += row.approved_hours; if (row.approved_hours > 0) workDays++; }
      else if (seg.length) pendingDays++;
      leaveH += lvH;
      return row;
    });
    return { emp_id: emp, name: String(r.name || ''), active: String(r.active).toLowerCase() === 'true',
      days: days, totals: { approved_hours: Math.round(apprH * 100) / 100, leave_hours: Math.round(leaveH * 100) / 100,
        work_days: workDays, pending_days: pendingDays, miss_count: (missList[emp] || []).length } };
  });
  return { employees: employees };
}
/* 出勤紀錄表只列這個單位的同仁（2026-12-04 主管）：只管跟別的單位共用同一份打卡表的（總部、墨竹亭總部、小辛辣總部），其他門市回 null＝不過濾、不多讀任何表。
 *  一位同仁屬於哪個單位，依序看（前一項有答案就不看下一項；可以同時屬於兩個單位）：
 *   ①這個月在哪個單位的薪資名單（payInRosterYm_：在職，或停用但離職日在這個月以後）②打卡對照確認的發薪單位 ③主檔有他的列（停用也算）。
 *  三項都沒有（新人還沒建檔、也沒有對照）＝分不出來：共用的每個單位都列，但只給看得到全部這些單位的人（sc＝payScopeOf_ 的結果）。
 *  主檔讀不到或是空的就丟錯，由呼叫端回錯誤——不可以當成沒有人，也不可以放出整張打卡表。 */
function payAttOwnUnit_(st, ym, sc) {
  const home = payXsupCode_(st), storeBy = payXsupStoreBy_(payRead('store')), key = payXsupClockKey_(home, storeBy);
  const units = Object.keys(storeBy).filter(function (c) {   // 已停用的單位選不到，不算共用（不然只剩它認得的人會從每個單位消失）
    return key && payXsupClockKey_(c, storeBy) === key && (c === home || String(storeBy[c].active).toLowerCase() !== 'false');
  });
  if (units.length < 2) return null;
  const inRoster = {}, paidBy = {}, inMaster = {};
  const put = function (o, empId, unit) { const k = payXsupId_(empId); if (units.indexOf(unit) >= 0) (o[k] = o[k] || {})[unit] = true; };
  const master = payRead('master');
  if (!master.length) throw new Error('薪資主檔是空的');
  master.forEach(function (m) {
    const u = payXsupRowStore_(m.store);
    put(inMaster, m.emp_id, u);
    if (payInRosterYm_(m, ym)) put(inRoster, m.emp_id, u);
  });
  payXsupPayRows_(payRead('xmap')).forEach(function (r) {
    if (payXsupConfirmed_(r) && payXsupClockKey_(r.acct_store, storeBy) === key) put(paidBy, r.emp_id, payXsupCode_(r.pay_store));
  });
  const seeAll = !Array.isArray(sc) || units.every(function (u) { return sc.indexOf(u) >= 0; });
  return function (empId) {
    const k = payXsupId_(empId), by = inRoster[k] || paidBy[k] || inMaster[k];
    return by ? by[home] === true : seeAll;
  };
}
/* 出勤紀錄表「支援 ○○店 4H」（2026-12-04 主管）：替本店同仁有支援的日子多帶 support:[{name, hours, trip?}]，其他欄位一個字都不動，不進任何合計。
 *  哪些算支援＝薪資頁「跨店支援逐日明細」同一份結果（paySupportAutoCore_ 的 stores＋cross：打卡對照認人、別家主管已核定、not_support 不算、2026-11 起）；
 *  總部鏡像抄進本店的那天，來源店不再列一次。trip＝那天在支援帳號是整天出差，不是支援上班。
 *  只帶計薪單位是這家店的人；別家的打卡表讀不到、或讀太久（PAY_ATT_SUP_MS_）＝那家不列。回 true＝有沒讀到的。 */
var PAY_ATT_SUP_MS_ = 20000;
function payAttSupport_(st, ym, employees) {
  if (!payXsupOn_(ym)) return false;
  let miss = false;
  try {
    const d = payXsupData_(true), read = d.approvedMap, t0 = Date.now(), trip = {}, mirror = {}, by = {};
    const storeBy = payXsupStoreBy_(d.stores), ck = function (c) { return payXsupClockKey_(c, storeBy); };   // 共用同一份打卡表的門市算同一家
    d.events = null;   // 只要已核定的，不讀別家打卡事件
    d.approvedMap = function (code) {
      let m = {};
      try { if (Date.now() - t0 > PAY_ATT_SUP_MS_) throw new Error('timeout'); m = read(code); }
      catch (e) { miss = true; Logger.log('payAttSupport_ 沒讀到 ' + code + '：' + (e && e.message)); }
      Object.keys(m).forEach(function (dt) {
        Object.keys(m[dt]).forEach(function (id) {
          const r = m[dt][id];
          if (!String(r.periods || '') && String(r.status_text || '').split('、').indexOf('出差') >= 0) trip[ck(code) + '|' + payXsupId_(id) + '|' + dt] = true;
        });
      });
      return m;
    };
    const auto = paySupportAutoCore_(ym, st, d);
    if (auto.empty) miss = true;   // 打卡對照沒同步或讀不到＝不知道誰有支援
    payClockRead(st, 'approved').forEach(function (r) {
      if (payIsMirrorRow_(r)) mirror[payXsupId_(r.emp_id) + '|' + normCellDate(r.date) + '|' + ck(r.mirror_src)] = true;
    });
    Object.keys(auto.byEmp).forEach(function (id) {
      const ent = auto.byEmp[id], k = payXsupId_(id);
      ent.stores.concat(ent.cross).forEach(function (s) {
        s.days.forEach(function (x) {
          if (mirror[k + '|' + x.date + '|' + ck(s.code)]) return;
          const o = { name: s.name, hours: x.hours };
          if (trip[ck(s.code) + '|' + s.acct + '|' + x.date]) o.trip = true;
          ((by[k] = by[k] || {})[x.date] = by[k][x.date] || []).push(o);
        });
      });
    });
    employees.forEach(function (e) {
      const mine = by[payXsupId_(e.emp_id)];
      if (mine) e.days.forEach(function (x) { if (mine[x.date]) x.support = mine[x.date]; });
    });
  } catch (e) { miss = true; Logger.log('payAttSupport_：' + (e && e.message)); }   // 支援只是附註：出勤表照常出
  return miss;
}
/** 管理者：某店某月出勤紀錄（逐日、整月）。{admin_key, store, ym, emp_id?} 唯讀，不寫任何東西。 */
function handlePayrollAttendanceExport(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return { ok: false, error: 'bad_ym' };
  const st = payStore(body.store);
  if (!payHasClock(st)) return { ok: false, error: 'no_clock',
    message: '門市 ' + st + ' 尚未連結打卡系統，沒有出勤紀錄可匯出。' };
  let isOwn;
  try { isOwn = payAttOwnUnit_(st, ym, payScopeOf_(body)); }
  catch (e) {
    Logger.log('payAttOwnUnit_：' + (e && e.message));
    return { ok: false, error: 'master_unreadable', message: '暫時讀不到薪資主檔，分不出哪些人屬於這個單位，所以先不列出勤紀錄。請稍後再試；一直這樣請找系統管理者。' };
  }
  const srow = payStoreRow(st) || {};
  const built = payAttendanceBuild(ym, payClockRead(st, 'roster'), payClockRead(st, 'events'),
    payClockRead(st, 'approved'), payClockRead(st, 'leave'), body.emp_id ? String(body.emp_id) : '', payClockRead(st, 'requests'), st, payRequestsFor_(st));
  if (isOwn) built.employees = built.employees.filter(function (e) { return isOwn(e.emp_id); });
  const supMiss = payAttSupport_(st, ym, built.employees);
  return { ok: true, store: st, store_name: String(srow.name || st), ym: ym,
    generated_at: nowTaipeiIso(), employees: built.employees, support_partial: supMiss || undefined };
}
/** 管理者：出勤紀錄表上的申請證明（2026-10-30）。{admin_key, store, attach_id} → {ok, mime, data}。
 *  驗：這個附件掛在那家店某筆已核准的申請上、而且檔案在附件資料夾裡（不能拿 ID 撈任意雲端檔）。唯讀。 */
function handlePayrollAttachGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const st = payStore(body.store), id = String(body.attach_id || '');
  if (!id || !payHasClock(st)) return { ok: false, error: 'not_found' };
  const rows = payClockRead(st, 'requests').filter(function (q) { return String(q.attach_id || '') === id && String(q.status) === 'approved'; });
  if (!rows.length) return { ok: false, error: 'not_found' };
  const file = reqAttachFile_(id);
  if (!file) return { ok: false, error: 'not_found' };
  let om;
  try { om = typeof reqAttOwnerMode_ === 'function' ? reqAttOwnerMode_() : 'off'; }
  catch (e) { return { ok: false, error: 'busy', message: '暫時讀不到附件設定，請再試一次' }; }   // 讀開關失敗：保守、請再試一次（不當成 off）
  if (om !== 'off') {   // 上傳者（2026-12-22，同 line_hub_attach_get；ATTACH_OWNER_ON：沒設＝照舊、log＝只計數、1＝這家店要有一張「申請人＝上傳者」的已核准單才給；沒標記的舊檔照舊）
    const code = reqAttHubCodeOfSs_(payClockSS(st, true));   // 薪資店代號 → 光復打卡中樞的店代碼（比試算表 ID；對不到＝只靠名冊 LINE 比對）
    const legit = reqAttLegitIds_(file, code === null ? '\u0000' : code, rows, function () { return payClockRead(st, 'roster'); });
    if (legit === undefined) {   // 說明欄讀不到（≠沒標記）：1＝請再試一次、不退回舊規則；log＝照舊給檔、另記一筆讀取失敗
      if (om === 'on') return { ok: false, error: 'busy', message: '暫時讀不到附件設定，請再試一次' };
      reqAttNote_('OWNER_ERR');
    } else if (legit !== null && !rows.some(function (q) { return legit[String(q.id)] === 1; })) {
      if (om === 'on') return { ok: false, error: 'not_found' };
      reqAttNote_('OWNER_PAY');
    }
  }
  const blob = file.getBlob();
  return { ok: true, mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

/* ═══════════════════ 操作紀錄（payroll_audit 唯讀，2026-11-04） ═══════════════════
 * 管理系統薪酬管理「操作紀錄」分頁讀這支：定案／解鎖、假別設定、假日同步等寫進 payroll_audit 的列，新到舊，最多 1000 筆。
 * body：ym（選填，YYYY-MM；只回該月份的列）、store（選填）、limit（選填，1～1000）。
 * 範圍（body.scope 是門市陣列）：只回 store 在負責範圍內的列；store 空白的「全域列」（假日同步、集團假別設定等）只有系統管理者／舊路看得到。
 * operator 原樣回（管理系統代轉時由 mini 覆寫成「姓名（帳號）（管理系統）」）。純讀、不寫任何東西。 */
const PAY_OPLOG_MAX = 1000;
function handlePayrollAuditGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym == null ? '' : body.ym).trim();
  if (ym && !/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return { ok: false, error: 'bad_ym' };
  const sc = payScopeOf_(body), scoped = Array.isArray(sc);
  const rawSt = String(body.store == null ? '' : body.store).trim();
  const stF = rawSt ? payScopeNorm_(rawSt) : '';
  let limit = Number(body.limit);
  if (!isFinite(limit) || limit < 1) limit = PAY_OPLOG_MAX;
  limit = Math.min(Math.floor(limit), PAY_OPLOG_MAX);
  ensurePayrollSheets();
  const out = [];
  payRead('audit').forEach(function (r, i) {
    const rs = String(r.store == null ? '' : r.store).trim().toUpperCase();
    if (scoped && (!rs || sc.indexOf(rs) < 0)) return;
    if (stF && rs !== stF) return;
    const rym = String(r.ym == null ? '' : r.ym).trim();
    if (ym && rym !== ym) return;
    out.push({ ts: String(normCellTs(r.ts) || ''), ym: rym, action: String(r.action == null ? '' : r.action),
               operator: String(r.operator == null ? '' : r.operator), reason: String(r.reason == null ? '' : r.reason),
               store: rs, __i: i });
  });
  out.sort(function (a, b) { return a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : b.__i - a.__i; });
  const total = out.length;
  const items = out.slice(0, limit).map(function (x) { delete x.__i; return x; });
  return { ok: true, items: items, total: total, truncated: total > items.length };
}

/* ═══════════════════ 跨店支援自動帶入：讀資料＋handler（2026-11-05；規則本身在引擎區段）═══════════════════ */

/** 讀 xmap／門市表／主檔／打卡核定，交給 paySupportAutoCore_。ym < PAY_XSUP_FROM 回 null（一張表都不讀）。 */
function paySupportAuto_(ym, home, withDays, until) {
  if (!payXsupOn_(ym)) return null;
  const d = payXsupData_(withDays);
  if (until) d.until = String(until);   // 損益估算：只算到 as_of（含）
  return paySupportAutoCore_(ym, home, d);
}
function payXsupData_(withDays) {
  let xmap = [];
  try { xmap = payRead('xmap'); } catch (e) { xmap = []; }
  return {
    xmap: xmap, stores: payRead('store'), master: payRead('master'),
    approvedMap: function (code) { return buildLatestApprovedMap(payClockRead(code, 'approved')); },
    events: function (code) { return payClockRead(code, 'events'); },
    tsDate: tsDateStr, today: todayTaipeiStr(), days: !!withDays,
  };
}
/** payroll_month／payroll_inputs 共用：把 auto 列合進 inputs（就地）並回 support_auto；生效月之前回 null。 */
function payXsupApply_(ym, st, inputs, withDays, until) {
  if (!payXsupOn_(ym)) return null;
  const d = payXsupData_(withDays);
  if (until) d.until = String(until);   // 月中草稿：別家門市的核定也只算到 as_of（跟 handlePayrollCalc 寫進 run 的 support_auto_h 同一個範圍）
  const auto = paySupportAutoCore_(ym, st, d);
  const master = d.master.filter(function (m) { return payInRoster_(m, st, ym); });   // 跟計薪名單同一個判斷
  const incoming = payCrossIncomingCore_(ym, st, d);
  return payApplySupportAuto_(inputs, master, auto, { home: st, storeBy: payXsupStoreBy_(d.stores), dropCross: !auto.empty }, incoming);
}

/** 工時列除了支援以外全部是 0／空白（＝使用者沒動過，審查 #1） */
function payInputRowBlank_(r) {
  const NUMS = ['hours', 'extra_ot', 'personal_h', 'sick_h', 'menstrual_h', 'disaster_h', 'annual_h', 'deduct_days', 'work_days',
                'wage_override', 'holiday_h', 'custom_add_amt', 'custom_ded_amt', 'full_attend', 'meal_on'];
  for (let i = 0; i < NUMS.length; i++) if (payNum(r[NUMS[i]])) return false;
  if (String(r.custom_add_label || '').trim() || String(r.custom_ded_label || '').trim()) return false;
  if (r.dorm_override !== '' && r.dorm_override != null) return false;
  return r.custom_add_more === '[]' || !r.custom_add_more;
}
/** 打卡對照寫入（dzy 同步）：{rows:[{emp_no,pay_store,acct_store,emp_id,state,not_support}], synced_at}。
 *  ·pay_store／acct_store 必須是門市表現有代碼，否則丟棄（不經 payStore() 補預設店——空白不可以變成光復，§7-8）；state 一定要帶（GPT #5）。
 *  ·有 scope 時：pay_store∈L 的列＝本次決定發薪歸屬，整批換掉；pay_store∉L、acct_store∈L 的列存成 acct_only，
 *    只給打卡店看「有打卡沒主檔」提醒，不影響別店發薪（GPT #3／#5：不可以刪掉、也不可以偽造別店的對照）。
 *  ·舊快照不可以蓋新快照（GPT #10）：synced_at 比現有的舊 → stale_snapshot。
 *  ·離職同仁（GPT #4）：管理系統保留到離職月份的下個月底，上個月還沒算完薪水時對照仍在；這裡照快照整批換。
 *  ·同一人、同一份打卡表、同一個帳號只留一列（共用打卡表去重，§7-5）。 */
function handlePayrollXmapSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  if (!Array.isArray(body.rows)) return { ok: false, error: 'rows_required' };
  const synced = String(body.synced_at || '').trim() || nowTaipeiIso();
  const storeBy = payXsupStoreBy_(payRead('store'));
  const sc = payScopeOf_(body), L = Array.isArray(sc) ? sc : null;
  const inL = function (c) { return !L || L.indexOf(payXsupCode_(c)) >= 0; };
  const ck = function (x) { return payXsupClockKey_(x.acct_store, storeBy) || payXsupCode_(x.acct_store); };
  const fullKey = function (x) { return String(x.emp_no) + '|' + payXsupCode_(x.pay_store) + '|' + ck(x) + '|' + payXsupId_(x.emp_id) + '|' + String(x.state || 'confirmed'); };
  let dropped = 0;
  const clean = [], seen = {};
  body.rows.forEach(function (r) {
    if (!r || typeof r !== 'object') { dropped++; return; }
    const ps = payXsupCode_(r.pay_store), as = payXsupCode_(r.acct_store);
    const eid = String(r.emp_id == null ? '' : r.emp_id).trim(), no = String(r.emp_no == null ? '' : r.emp_no).trim();
    const state = String(r.state == null ? '' : r.state).trim();
    if (!ps || !as || !storeBy[ps] || !storeBy[as] || !eid || !no || (state !== 'confirmed' && state !== 'suggested')) { dropped++; return; }
    if (!inL(ps) && !inL(as)) { dropped++; return; }
    const row = { emp_no: no, pay_store: ps, acct_store: as, emp_id: eid,
                  not_support: payXsupBool_(r.not_support) ? 'true' : 'false', synced_at: synced, state: state,
                  acct_only: inL(ps) ? '' : 'true' };
    const k = fullKey(row) + '|' + row.acct_only;
    if (seen[k]) return;
    seen[k] = true;
    clean.push(row);
  });
  const auth = clean.filter(function (x) { return !x.acct_only; });
  const accOnly = clean.filter(function (x) { return x.acct_only; });
  const tNew = Date.parse(synced);
  let staleSnap = false;
  const wrote = payWriteLocked_(['xmap'], function () {
    const all = payRead('xmap');   // 讀不到就不寫（2026-11-22 寫入防壞）：以前當成空表，整張覆寫會把別家店的對照清掉
    const mine = all.filter(function (x) { return !payXsupBool_(x.acct_only) && inL(x.pay_store); });   // 這次有權決定的列
    let newest = NaN;
    mine.forEach(function (x) {
      const v = Date.parse(String(x.synced_at || ''));
      if (!isNaN(v) && (isNaN(newest) || v > newest)) newest = v;
    });
    if (!isNaN(tNew) && !isNaN(newest) && tNew < newest) { staleSnap = true; return; }
    const rest = all.filter(function (x) {
      if (!payXsupBool_(x.acct_only)) return !inL(x.pay_store);
      return !inL(x.acct_store) && !inL(x.pay_store);   // 打卡端提醒列：本次負責的打卡店重給；發薪店本人同步過就由正式列取代
    });
    const authKeys = {};
    rest.concat(auth).forEach(function (x) { if (!payXsupBool_(x.acct_only)) authKeys[fullKey(x)] = true; });
    const acc = accOnly.filter(function (x) { return !authKeys[fullKey(x)]; });
    payReplaceAll('xmap', rest.concat(auth, acc));
  });
  if (!wrote) return PAY_BUSY_;
  if (staleSnap) return { ok: false, error: 'stale_snapshot', message: '對照快照比現有的舊，沒有寫入' };
  const res = { ok: true, count: clean.length, dropped: dropped, synced_at: synced };
  if (Array.isArray(body.directors)) { const dr = payDirSave_(body.directors, synced, L, body.operator); if (dr) res.directors = dr; }   // 總監名單（2026-12-01 總監排班第一包）：沒帶＝回應與改版前相同、名單不動
  return res;
}
/** 打卡對照讀取：回 rows＋synced_at（最新一筆）。有 scope 時只回 pay_store 在負責門市的列（trim 另守一次）。 */
function handlePayrollXmapGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const sc = payScopeOf_(body), L = Array.isArray(sc) ? sc : null;
  let rows = [];
  try { rows = payRead('xmap'); } catch (e) { rows = []; }
  rows = rows.filter(function (r) {
    return !L || L.indexOf(payXsupCode_(r.pay_store)) >= 0 || L.indexOf(payXsupCode_(r.acct_store)) >= 0;
  }).map(function (r) {
    return { emp_no: String(r.emp_no), pay_store: payXsupCode_(r.pay_store), acct_store: payXsupCode_(r.acct_store),
             emp_id: String(r.emp_id), not_support: payXsupBool_(r.not_support), state: String(r.state || 'confirmed'),
             acct_only: payXsupBool_(r.acct_only), synced_at: String(r.synced_at || '') };
  });
  let synced = '';
  // acct_only 是別店同步留下的提醒列，不代表本店同步過（Fable 複審 #4：否則前端 6 小時內不會再同步本店對照）
  rows.forEach(function (r) { if (!r.acct_only && r.synced_at > synced) synced = r.synced_at; });
  return { ok: true, rows: rows, synced_at: synced };
}

/* ═══════════════════ 總監免打卡（2026-12-01 總監排班第一包，主管「甲，只顯示」）═══════════════════
 * 總監以上（廚藝總監除外）不打卡、不產生時數。薪資頁對他們不列「有排班沒來」，沒有任何時數的正職「超時／不足」顯示「免打卡」。
 * 只改提醒與顯示：金額、surplus_hours、鎖月檢查都不動。依據：~/加盟名單平台/_brain_out/director-sched-1201/proposal.md 第 551–568 行（做法 ④）。
 *  ·名單來源：管理系統（dzy StaffClock.gs payDirBuild_）跟打卡對照同一條管道帶來（payroll_dzy_xmap → payroll_xmap_set 的 directors），
 *    存在指令碼屬性 PAY_DIR_LIST（{synced_at, rows:[{emp_no,name,title,unit}]}）。薪資頁打開、對照超過 6 小時沒同步時更新一次。
 *  ·認人：薪資主檔裡三個總部計薪單位（HQ／MZTHQ／SSLHQ）的列（在職、停用都算），姓名去頭尾空白後完全相同、而且只有一列（跟請假只有姓名時
 *    payLeavePicker_ 同一個比法：String(name).trim()，不另做全形半形或中間空白的轉換）。同名兩列以上、兩位總監對到同一列＝不認，照現狀顯示並提醒。
 *  ·名單沒同步過、讀不到、是空的，或正在算的不是三個總部計薪單位 → 全部照改版前（逐位元組相同）。 */
var PAY_DIR_PROP_ = 'PAY_DIR_LIST';
var PAY_DIR_STORES_ = ['HQ', 'MZTHQ', 'SSLHQ'];
var PAY_DIR_MAX_ = 100;
/** 讀名單：回 rows 陣列；沒同步過、壞掉、不是陣列 → null（＝沒有名單，呼叫端整段不做事） */
function payDirList_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PAY_DIR_PROP_);
    const o = raw ? JSON.parse(raw) : null;
    return o && typeof o === 'object' && Array.isArray(o.rows) ? o.rows : null;
  } catch (e) { return null; }
}
/** 存名單（payroll_xmap_set 帶 directors 時）。L＝負責門市（null＝全部）：負責範圍不含任何總部計薪單位 → 不存。
 *  回 {saved:n} 或 {skipped:'scope'|'bad_synced_at'|'future'|'too_many'|'stale'|'too_big'}；skipped 時名單維持原樣。
 *  回 null＝目前有效名單是空的（沒有屬性、已存空名單、已存內容壞掉）而且這次也是空的：不寫、呼叫端回應不帶 directors（跟改版前逐位元組相同）。
 *  非空名單再收到空名單＝清空（寫入＋稽核）。
 *  ·synced_at 比「現在＋10 分鐘」還晚 → 拒收（不然之後每次正常同步都會被當成舊快照）；已存的若是這種未來時間，不拿來擋（下一次正常同步可以蓋掉）。
 *  ·內容（工號、姓名、職稱、單位）有變才寫一筆稽核 dir_list_set（筆數變化、新增／移除／改了哪些工號；不記姓名）；內容沒變的例行同步只更新屬性、不寫稽核。 */
function payDirSave_(list, synced, L, operator) {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty(PAY_DIR_PROP_);
  const s = function (v, max) { return String(v == null ? '' : v).trim().slice(0, max); };
  const rows = [], seen = Object.create(null);   // 用工號／姓名當鍵的物件一律沒有原型（工號或姓名剛好是 constructor、__proto__ 也不會出錯）
  list.forEach(function (d) {
    if (!d || typeof d !== 'object') return;
    const r = { emp_no: s(d.emp_no, 20), name: s(d.name, 40), title: s(d.title, 20), unit: s(d.unit, 20) };
    if (!r.emp_no || !r.name || r.title === 'rdd' || seen[r.emp_no]) return;   // 廚藝總監不算（主管 2026-12-01「廚藝總監不用」；管理系統端也已排除）
    seen[r.emp_no] = true;
    rows.push(r);
  });
  let old = null;
  try { old = JSON.parse(raw || 'null'); } catch (e) { old = null; }
  const oldRows = old && typeof old === 'object' && Array.isArray(old.rows) ? old.rows : [];   // 目前有效名單（沒有屬性、壞掉、不是陣列＝空）
  if (!oldRows.length && !rows.length) return null;   // 有效名單是空的、這次也是空的＝什麼都不做、回應不多欄位（跟改版前逐位元組相同；Codex 第一、二輪擋項）
  if (L && !PAY_DIR_STORES_.some(function (c) { return L.indexOf(c) >= 0; })) return { skipped: 'scope' };
  const nowMs = Date.now(), tNew = Date.parse(String(synced || ''));
  if (isNaN(tNew)) return { skipped: 'bad_synced_at', message: '名單的同步時間看不懂，沒有寫入' };   // 看不懂的時間不能拿來比先後（Codex 殘餘 b）
  if (tNew > nowMs + 10 * 60000) return { skipped: 'future', message: '名單的同步時間比現在晚超過 10 分鐘，沒有寫入' };
  if (rows.length > PAY_DIR_MAX_) return { skipped: 'too_many', message: '名單超過 ' + PAY_DIR_MAX_ + ' 筆，整份沒有寫入' };   // 不存前 N 筆當完整名單
  const tOld = old ? Date.parse(String(old.synced_at || '')) : NaN;
  if (!isNaN(tOld) && tOld <= nowMs + 10 * 60000 && tNew < tOld) return { skipped: 'stale' };   // 舊快照不蓋新快照（同打卡對照）；已存的是未來時間＝不算
  const txt = JSON.stringify({ synced_at: String(synced || ''), rows: rows });
  if (txt.length > 8500) return { skipped: 'too_big' };   // 屬性單格上限約 9KB
  props.setProperty(PAY_DIR_PROP_, txt);
  const key = function (r) { return [r.emp_no, r.name, r.title, r.unit].map(function (v) { return String(v == null ? '' : v); }).join('\u0001'); };
  const byOld = Object.create(null), byNew = Object.create(null);
  oldRows.forEach(function (r) { if (r && r.emp_no != null) byOld[String(r.emp_no)] = key(r); });
  rows.forEach(function (r) { byNew[r.emp_no] = key(r); });
  const add = Object.keys(byNew).filter(function (k) { return !(k in byOld); }).sort();
  const del = Object.keys(byOld).filter(function (k) { return !(k in byNew); }).sort();
  const chg = Object.keys(byNew).filter(function (k) { return (k in byOld) && byOld[k] !== byNew[k]; }).sort();
  if (!old || add.length || del.length || chg.length) {
    const part = function (lb, a) { return a.length ? '、' + lb + ' ' + a.length + '（' + a.slice(0, 20).join('、') + (a.length > 20 ? ' 等' : '') + '）' : ''; };
    try {
      payAppend('audit', [{ ts: nowTaipeiIso(), ym: '', action: 'dir_list_set', operator: String(operator || 'admin'),
        reason: ('總監名單 ' + (old ? oldRows.length : '（第一次）') + '→' + rows.length + ' 筆' + part('新增', add) + part('移除', del) + part('改', chg)).slice(0, 300), store: '' }]);
    } catch (e) { Logger.log('dir_list_set audit: ' + e); }   // 稽核寫不進去不擋名單（名單已存好）
  }
  return { saved: rows.length };
}
/** 認人（純函式）：rows＝名單、master＝薪資主檔全部列。判斷以「主檔列」為單位：
 *  名單姓名在三個總部計薪單位的主檔（在職、停用都算）只對到一列，而且那一列的「計薪單位＋工號」在主檔裡只有它一列，才算認出那一列。
 *  同一計薪單位內同一個工號有兩列以上（含停用列）＝不認（那個工號拿去查正職、查班表都可能是別人，Codex 第一輪擋項 1）。
 *  回 { byKey:{'<計薪單位>|<主檔工號>': 管理系統工號}, row:{同一個鍵: {emp_no, ft, active}}（ft／active＝認出的那一列本身是不是正職、在職）,
 *       warn:[{name, kind:'dup'|'dup_dir'|'dup_id'|'loose'|'none', n}] }
 *  kind：dup＝三個總部單位裡同名 n 列；dup_dir＝兩位以上總監對到同一列；loose＝去掉全形半形、中間空白後才對得到（寫法不同，不認）；none＝主檔沒有這個人；dup_id＝認得到唯一一列、但那一列的「計薪單位＋工號」在主檔有 n 列（工號重複，不當總監處理）。 */
function payDirMatch_(rows, master) {
  const out = { byKey: Object.create(null), row: Object.create(null), warn: [] };
  if (!Array.isArray(rows) || !rows.length) return out;
  const byName = Object.create(null), loose = Object.create(null), idN = Object.create(null);   // 姓名、工號當鍵：沒有原型（主檔姓名是 constructor、toString、__proto__ 也不會拿到內建屬性）
  (master || []).forEach(function (m) {
    const st = payStore(m && m.store);
    if (PAY_DIR_STORES_.indexOf(st) < 0) return;
    const k = st + '|' + String(m.emp_id).trim();
    idN[k] = (idN[k] || 0) + 1;
    const n = String((m && m.name) || '').trim();
    if (!n) return;
    (byName[n] = byName[n] || []).push({ k: k, m: m });
    loose[payKzNm_(n)] = true;
  });
  const hit = Object.create(null);
  rows.forEach(function (d) {
    if (!d || String(d.title || '') === 'rdd') return;
    const n = String(d.name || '').trim();
    if (!n) return;
    const list = byName[n] || [];
    if (list.length === 1) { const k = list[0].k; (hit[k] = hit[k] || { m: list[0].m, d: [] }).d.push(d); }
    else out.warn.push({ name: n, kind: list.length ? 'dup' : (loose[payKzNm_(n)] ? 'loose' : 'none'), n: list.length });
  });
  Object.keys(hit).forEach(function (k) {
    const h = hit[k];
    if (h.d.length > 1) { h.d.forEach(function (d) { out.warn.push({ name: String(d.name || '').trim(), kind: 'dup_dir', n: h.d.length }); }); return; }
    if (idN[k] !== 1) { out.warn.push({ name: String(h.d[0].name || '').trim(), kind: 'dup_id', n: idN[k] }); return; }   // 同一計薪單位同一工號不只一列：不認、照舊；提醒會計（2026-12-02 主管「都照推薦」）
    out.byKey[k] = String(h.d[0].emp_no || '');
    out.row[k] = { emp_no: out.byKey[k], ft: payIsFt(h.m), active: String(h.m.active).toLowerCase() === 'true' };
  });
  return out;
}
/** 對一位認出來的正職總監改提醒與顯示（只動 ot_info 的 no_show／absent_alert／absent_streak／dir_exempt）。h＝payDirMatch_ 的 row[鍵]（同一列主檔）。
 *  計時、沒有逐日資料的列完全不動（Codex 第一輪殘餘 a：計時照舊）。 */
function payDirApply_(r, h) {
  const o = r && r.ot_info;
  if (!o || o.ot_h === undefined || !h || !h.ft || r.is_full_time !== true) return false;
  o.no_show = []; o.absent_alert = false; o.absent_streak = 0;
  if (!(payNum(r.total_hours) > 0) && !(payNum(r.support_hours) > 0)) o.dir_exempt = true;
  return true;
}
/** payroll_month 用：逐日算法的月份（免打卡只在這些月份生效）、三個總部計薪單位、有名單、有對不到唯一一位的 → 回 warn；否則 null（回應不帶）。
 *  主檔用 payRead('master')（同一請求已讀過，有快取，不多讀分頁） */
function payDirWarnView_(st, ym) {
  if (!payOtDailyOn(ym) || PAY_DIR_STORES_.indexOf(payStore(st)) < 0) return null;
  const rows = payDirList_();
  if (!rows || !rows.length) return null;
  const w = payDirMatch_(rows, payRead('master')).warn;
  return w.length ? w : null;
}
/** 鎖月「班表查不到」（handlePayrollFinalize）：名單認出的正職總監不檢查班表（2026-12-02 主管「都照推薦」第 1 題甲：
 *  「名單上的總監鎖月時不檢查班表。只放寬擋項，不換班表來源」）。只從 miss 拿掉那幾位，班表來源、paySchedMonth_、任何計算都不動。
 *  放寬性規則，認不準一律照舊擋：名單沒有／讀不到／空的、不是三個總部計薪單位、payDirMatch_ 沒認出（同名、寫法不同、主檔沒有、廚藝總監），
 *  以及計時（計時照時數計薪，班表日別會影響加成，保守起見只放寬正職）、同一計薪單位同一工號不只一列。認人與放寬共用 payDirMatch_ 同一份「主檔列」結果。 */
function payDirSchedSkip_(ym, st, miss) {
  if (!miss || !miss.length || !payOtDailyOn(ym) || PAY_DIR_STORES_.indexOf(payStore(st)) < 0) return miss;
  const rows = payDirList_();
  if (!rows || !rows.length) return miss;
  const dm = payDirMatch_(rows, payRead('master'));
  /* 拿掉的每一項都要對得上同一筆主檔列：工號在本計薪單位只有一列（payDirMatch_ 已保證）、那一列就是認出的總監、正職、在職 */
  return miss.filter(function (x) { const h = dm.row[payStore(st) + '|' + String(x.emp_id).trim()]; return !(h && h.ft && h.active); });
}
/** 差異逐筆決定（spec §7-4）：{store, ym, emp_id, code, choice:'auto'|'keep', auto_h}。
 *  只改該員那一列 payroll_input 的 support 欄，不碰本店時數（不借道整份「儲存工時」，不會把歸集值凍結成手動列）。
 *  auto＝刪掉該店的手填列（下次計算就變打卡帶入）；keep＝該店手填列加 keep＋auto_h（打卡值再變才會再提醒）。
 *  「僅 support」列（hours_manual='0'，由「儲存工時」對本店沒有歸集的人建立）刪到沒有支援就整列移除。
 *  不會新建列；找不到該員工時數列回 ok:false／no_row。 */
function handlePayrollSupportDecide(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  if (!payXsupOn_(ym)) return { ok: false, error: 'xsup_off', message: PAY_XSUP_FROM + ' 以前的月份沒有打卡帶入' };
  const st = payStore(body.store);
  const emp = String(body.emp_id == null ? '' : body.emp_id).trim();
  const code = payXsupCode_(body.code);
  const choice = String(body.choice || '');
  if (!emp || !code) return { ok: false, error: 'bad_request' };
  if (choice !== 'auto' && choice !== 'keep') return { ok: false, error: 'bad_choice' };
  const isFinal = function () { return payRead('run').some(function (r) { return String(r.ym) === ym && payStore(r.store) === st && String(r.status) === 'final'; }); };
  if (isFinal()) return { ok: false, error: 'locked', message: ym + ' 已鎖定，請先解鎖' };
  const storeBy = payXsupStoreBy_(payRead('store'));
  let result = 'ok';
  const wrote = payWriteLocked_(['input', 'run'], function () {
    if (isFinal()) { result = 'locked'; return; }   // 鎖外查完到拿到寫鎖之間被鎖定（GPT #9）
    const all = payRead('input');
    let idx = -1;
    all.forEach(function (r, i) { if (idx < 0 && String(r.ym) === ym && payStore(r.store) === st && String(r.emp_id).trim() === emp) idx = i; });
    if (idx < 0) { result = 'no_row'; return; }
    const r = Object.assign({}, all[idx]);
    let sup;
    try { sup = (r.support === '' || r.support == null) ? [] : JSON.parse(r.support); } catch (e) { result = 'support_error'; return; }
    if (!Array.isArray(sup)) { result = 'support_error'; return; }
    const hit = function (s) { return s && !payXsupIsAuto_(s) && paySupportCode_(s, storeBy) === code; };
    if (!sup.some(hit)) { result = 'no_manual'; return; }
    if (choice === 'auto') sup = sup.filter(function (s) { return !hit(s); });
    else sup = sup.map(function (s) { return hit(s) ? Object.assign({}, s, { code: code, keep: true, auto_h: payR2(payNum(body.auto_h)) }) : s; });
    r.support = JSON.stringify(sup);
    r.updated_at = nowTaipeiIso();
    const rest = all.filter(function (x, i) { return i !== idx; });
    const supOnly = String(r.hours_manual == null ? '' : r.hours_manual).trim() === '0';
    payReplaceAll('input', (supOnly && !sup.length && !r.custom_own) ? rest : rest.concat([r]));
  });
  if (!wrote) return PAY_BUSY_;
  if (result === 'locked') return { ok: false, error: 'locked', message: ym + ' 已鎖定，請先解鎖' };
  if (result === 'support_error') return { ok: false, error: 'support_error', message: '這位同仁的支援資料格式壞了，請先修正' };
  if (result === 'no_row') return { ok: false, error: 'no_row' };   // 沒有工時列＝沒有手填可決定（審查 #6；前端顯示並重新載入）
  const res = { ok: true, ym: ym, store: st, emp_id: emp, code: code, choice: choice, result: result };
  /* 改成打卡值：草稿裡還是舊手填的金額，而 support_auto_h 前後一樣、payroll_month 判不出過期（GPT #1）→ 這裡直接重算。
     沒算過的月份不主動算（照舊由開頁決定）；重算失敗不影響這次決定，前端會照常重讀。 */
  if (result === 'ok' && choice === 'auto' && payBuildRunResults(ym, st)) {
    const calc = handlePayrollCalc({ admin_key: body.admin_key, ym: ym, store: st });
    res.recalc = !!(calc && calc.ok);
  }
  return res;
}

/* ═══════════════════ 門市表 ═══════════════════ */

function handlePayrollStoreGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  ensurePayrollSheets();
  return { ok: true, stores: payRead('store') };
}
function handlePayrollStoreSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  if (!Array.isArray(body.stores)) return { ok: false, error: 'stores_required' };
  payReplaceAll('store', body.stores);
  return { ok: true, count: body.stores.length };
}

/* ═══════════════════ 獎金登記 ═══════════════════ */

const PAY_BONUS_TYPES = ['sales', 'perf', 'project'];

function handlePayrollBonusGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || ''), st = payStore(body.store);
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  return { ok: true, ym: ym, store: st,
           bonuses: payRead('bonus').filter(function (b) { return String(b.ym) === ym && payStore(b.store) === st; }) };
}

/** 覆寫某店某月的全部獎金（前端整批送）。金額 0 或空的列自動略過。 */
function handlePayrollBonusSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || ''), st = payStore(body.store);
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  if (!Array.isArray(body.bonuses)) return { ok: false, error: 'bonuses_required' };
  // 已鎖定的月份不能再存獎金（薪酬挑錯第 1 項）；拿到寫鎖後還會再查一次。
  if (payMonthLocked_(payRead('run'), ym, st)) return { ok: false, error: 'locked', message: payLockedMsg_(ym, '獎金') };
  const now = nowTaipeiIso();
  const rows = body.bonuses
    .filter(function (b) { return b && String(b.emp_id || '') !== '' && payNum(b.amount) !== 0; })
    .map(function (b) {
      const t = PAY_BONUS_TYPES.indexOf(String(b.bonus_type)) >= 0 ? String(b.bonus_type) : 'project';
      return { ym: ym, store: st, emp_id: String(b.emp_id), bonus_type: t,
               label: String(b.label || ''), amount: payNum(b.amount),
               memo: String(b.memo || ''), updated_at: now };
    });
  let lockedNow = false;
  if (!payWriteLocked_(['bonus', 'run'], function () {
    if (payMonthLocked_(payRead('run'), ym, st)) { lockedNow = true; return; }   // 鎖外查完到拿到寫鎖之間被鎖定
    payReplaceAll('bonus', payRead('bonus').filter(function (b) { return String(b.ym) !== ym || payStore(b.store) !== st; }).concat(rows));
  })) return PAY_BUSY_;
  if (lockedNow) return { ok: false, error: 'locked', message: payLockedMsg_(ym, '獎金') };
  return { ok: true, ym: ym, store: st, count: rows.length };
}

/* ═══════════════════ 儀表板：人事成本趨勢 ═══════════════════ */

/** 回近 N 個月的彙總（依門市）。資料全部取自既有 run／item，不需額外輸入。 */
/** 成本口徑「要扣回」的扣項（薪資費用小計＝應收−這些）：
 *    ①任何請假扣款（/_leave$/，新假別自動涵蓋）②不足時數倒扣
 *    ②之二 遲到扣款 late_deduct／早退扣款 early_deduct（薪酬挑錯第 6 項，Eason 2026-11-11 確認：
 *      跟不足倒扣一樣是「真的少領」；成本分類頁 isCostReduceKey 與損益端點 pnlIsCostReduceKey_ 早就扣了，
 *      這裡漏掉 → 儀表板趨勢／集團總覽的薪資費用比成本分類頁多一筆遲到早退扣款）
 *    ③宿舍代扣（2026-08-24 Eason 改口徑：同仁付的房租不是人事成本，從薪資費用扣除、另列租金收入）
 *  ⚠ 勞健保自付額**不在此列**——那是薪資的一部分，只是代扣去繳保費，仍算人事成本。
 *  與 payroll.html 的 isCostReduceKey＋宿舍、payroll_mock 的 isReduce 同一口徑。
 *  ⚠ 2026-08-23 前這裡是兩份寫死的五個舊 key——新假別（住院傷病、安胎、家庭照顧…）的扣款
 *    沒被扣回，儀表板趨勢與集團總覽的薪資費用被高估。改口徑要三處一起：本函式／payroll.html／mock。 */
/** 同仁自付的勞健保／團保／退休金（2026-08-24 起從薪資費用扣除）。
 *  ⚠ 與宿舍不同：這筆錢公司代扣後要繳給勞保局／健保署，**必須加回保險成本**，
 *    否則人事總成本會少一筆（公司確實付出去了）。宿舍才是真的留在公司（租金收入）。 */
function payIsInsSelfKey(k) {
  const s = String(k);
  return s === 'labor_ins' || s === 'health_ins' || s === 'group_ins' || s === 'pension';
}
function payIsReduceKey(k) {
  const s = String(k);
  return /_leave$/.test(s) || s === 'shortfall_hours' || s === 'late_deduct' || s === 'early_deduct'
      || s === 'absent_deduct'   // 曠職扣款（2026-11-28 外部審查殘餘：跟請假扣款一樣是真的少領，成本要扣回）
      || s === 'dormitory' || payIsInsSelfKey(s);
}

/* ── 公司負擔勞保／健保／退休金：依員工主檔逐人加總（2026-08-24 修前後端不一致）──
 * 背景：這三項早就改成「員工設定逐人填、系統自動加總」，但只有 payroll.html 跟上，
 * 儀表板與集團總覽還在讀參數設定的手填值 → 同一家店在兩個畫面數字不同
 * （央廚實測差 40,365：主檔加總 63,426 vs 參數 23,061）。
 * ⚠ 折算方式必須與 payroll.html 的 costTotals 一致：勞保／退休金按在職比例、健保整月。
 * ⚠ 負責人勞健保（co_owner，全公司一份分攤）與團險（co_group，每店一份）維持參數手填，
 *   那兩項不是逐人費用。 */

/** 一次讀 master 建「門市 → {emp_id: 公司負擔三項}」對照表（效能鐵則：不可在逐人／逐店迴圈裡 payRead）。 */
function payMasterInsMap() {
  const out = {};
  payRead('master').forEach(function (m) {
    const st = payStore(m.store);
    (out[st] = out[st] || {})[String(m.emp_id)] = {
      l: payNum(m.co_labor), h: payNum(m.co_health), p: payNum(m.co_pension) };
  });
  return out;
}

/** 依該月 run 列逐人加總公司負擔；主檔全沒填（合計 0）回 null，呼叫端退回參數手填值。 */
function payAutoCompanyIns(runs, insMap) {
  var L = 0, H = 0, P = 0;
  (runs || []).forEach(function (r) {
    const m = (insMap || {})[String(r.emp_id)];
    if (!m) return;
    const pr = String(r.is_full_time).toLowerCase() === 'true' ? payNum(r.ratio) : 1;
    L += m.l * pr; H += m.h; P += m.p * pr;
  });
  return (L + H + P) > 0 ? { l: L, h: H, p: P } : null;
}

/** 公司負擔合計＝(逐人加總或參數值) ＋ 負責人勞健保 ＋ 團險。
 *  個別項目為 0 時退回參數值——與 payroll.html 的 `if(autoCo[k]>0) co[k]=autoCo[k]` 一致。 */
function payCompanyTotal(cfg, auto) {
  const l = (auto && auto.l > 0) ? auto.l : payNum(cfg.co_labor);
  const h = (auto && auto.h > 0) ? auto.h : payNum(cfg.co_health);
  const p = (auto && auto.p > 0) ? auto.p : payNum(cfg.co_pension);
  return l + h + p + payNum(cfg.co_owner) + payNum(cfg.co_group);
}

/* ═══════════ DASHXSUP BEGIN：儀表板趨勢的跨店支援調整（2026-12-22 主管定案） ═══════════
 * 2026-11 起：本店人事成本 ＝ 原 total_cost ＋ 別店同仁來本店支援的請款金額 － 本店同仁去別店支援的請款金額。
 * 只給 handlePayrollTrend 用，全部唯讀；total_cost 等既有欄位不動。2026-10 以前不呼叫（回應逐位元組不變）。
 * 一本帳：payDashXsupLedger_ 先整理「某月、派出店 → 被支援店代碼 → 金額（整數分）」，來支援與去支援都從它取，兩邊必然同一個數字。
 *   派出店那個月的 run 全部 final＝鎖定，讀鎖定快照 detail_json（sup_code，沒有才加逐筆 sup；同 pnlXsupCost_）；否則讀草稿 run.ot_info.xsup。逐店二選一，不會兩邊都加。
 * 不計入、但一定列出來：
 *   why（整家店這個月都不計）：no_snapshot＝鎖定了但沒有快照、或快照沒有請款明細（不拿草稿頂替）；
 *                              recalc＝草稿的選舉假名單改過（payRunElecStale_，跟該店自己那頁變 has:false 同一個判斷），要重新計算；
 *                              carry＝草稿的自訂加扣沿用值是舊的（payRunCarryStale_，同上：跟該店自己那頁變 has:false 同一個判斷），要重新計算；
 *                              stale＝草稿是舊算法留下的（paySupFlatStale_ 同一個判斷，或有支援時數卻沒有請款逐筆），要重新計算；
 *   nocode（逐筆）：沒有門市代碼、或代碼不在門市表；快照逐筆被截斷時用 sup_total − sup_code 合計抓出來；
 *   cross （逐筆）：兩店支援群組不同（跨品牌由打卡店直接發薪，已在那家店的薪資裡；判斷同 payMergeSupport_ 的 isCross，任一邊沒設群組不判）。
 * 本店這個月沒有有效薪資（has:false）但有別店來支援：該列照舊 has:false，多帶 xsup（total 當 0），派出店扣掉的那筆才有店加；沒有人來支援＝照舊只有 {ym, has:false}。
 * 只到門市層級，不回同仁姓名、工號。 */
var PAY_DASH_XSUP_FROM = '2026-11';
function payDashXsupCent_(v) { return Math.round(payNum(v) * 100); }
/** 對照表（一次請求只建一次，逐月、逐店迴圈都從這裡查）：snapIdx＝payCostSnapIndex_()，呼叫端已讀好。 */
function payDashXsupCtx_(snapIdx) {
  const ctx = { snap: snapIdx || {}, runBy: {}, emp: {}, elecBy: {}, stores: payRead('store'), storeBy: {} };
  ctx.storeBy = payXsupStoreBy_(ctx.stores);
  payRead('run').forEach(function (r) {
    const ym = String(r.ym), s = payStore(r.store);
    if (ym < PAY_DASH_XSUP_FROM) return;
    const by = ctx.runBy[ym] = ctx.runBy[ym] || {};
    (by[s] = by[s] || []).push(r);
  });
  payRead('master').forEach(function (m) { ctx.emp[payStore(m.store) + '|' + String(m.emp_id)] = m; });   // 同店同工號取最後一列（同 paySupFlatStale_）
  payHolEmpRows_().forEach(function (r) {   // 選舉假名單照「月|店」分好（鍵的取法同 payElecRowsOf_），逐店不掃整張
    if (!r) return;
    const k = payYmStr_(r.ym) + '|' + payStore(String(r.store == null ? '' : r.store).trim());
    (ctx.elecBy[k] = ctx.elecBy[k] || []).push(r);
  });
  return ctx;
}
/** 一位同仁的草稿請款是不是舊算法算的：同 paySupFlatStale_，差別只在主檔列由對照表給（m），不逐人掃整張主檔。兩支判斷相同由 tests/dash-xsup-cost.test.js 守。 */
function payDashXsupStale_(ym, xs, m) {
  const cr = pnlSupClaimRate_(ym, {}, m || {}, null);
  if (cr == null || !Array.isArray(xs) || !xs.length) return false;
  return xs.some(function (x) {
    return !x || payNum(x.rate) !== cr || !!x.fixed || payNum(x.fixedAmt) !== 0 || payNum(x.otAdd) !== 0 || payNum(x.otH) !== 0 || payNum(x.gapH) !== 0;
  });
}
/** 某店某月的草稿是不是因為選舉假名單改過而過期：同 handlePayrollTrend 把該列變 has:false 的那個判斷，名單改從對照表拿。rs＝該店該月的 run 列。 */
function payDashXsupRecalc_(ctx, ym, s, rs) {
  return payElecOn_(ym) && payRunElecStale_(rs, ym, s, payOtDailyOn(ym) ? payElecFp_(ctx.elecBy[ym + '|' + s] || [], ym, s) : '');
}
/** 某月的帳：[{ store, src:'snapshot'|'draft', why, to:{代碼:分}, nocode:{rows,cent}, cross:{代碼:分}, point:{代碼:true} }]，照門市代碼排。point 只在 why 有值時填（列有沒有指向某店）。 */
function payDashXsupLedger_(ctx, ym) {
  const by = ctx.runBy[ym] || {};
  const groupOf = function (c) { const g = (ctx.storeBy[c] || {}).support_group; return String(g == null ? '' : g).trim(); };
  return Object.keys(by).sort().map(function (s) {
    const rs = by[s], from = payXsupCode_(s), fin = rs.every(function (r) { return String(r.status) === 'final'; });
    const L = { store: from, src: fin ? 'snapshot' : 'draft', why: '', to: {}, nocode: { rows: 0, cent: 0 }, cross: {}, point: {} };
    const add = function (code, cent, n) {
      const c = payXsupCode_(code);
      if (c === from) return;   // 派出店＝被支援店：不是支援
      if (!c || !ctx.storeBy[c]) { L.nocode.rows += n; L.nocode.cent += cent; return; }
      const a = groupOf(from), b = groupOf(c), box = (a && b && !paySameGroup_(a, b)) ? L.cross : L.to;
      box[c] = (box[c] || 0) + cent;
    };
    let rows = [], stale = false;   // 草稿列的請款逐筆（鎖定沒快照時只拿來看指向哪幾家店，不拿金額）
    const readRuns = function () {
      rs.forEach(function (r) {
        let oi = r.ot_info; if (typeof oi === 'string') { try { oi = JSON.parse(oi || '{}'); } catch (e) { oi = {}; } }
        const xs = (oi || {}).xsup;
        if (Array.isArray(xs) ? payDashXsupStale_(ym, xs, ctx.emp[s + '|' + String(r.emp_id)]) : payNum(r.support_hours) > 0) stale = true;
        if (Array.isArray(xs)) rows = rows.concat(xs.filter(Boolean));
      });
    };
    if (fin) {
      let d = null; const sn = ctx.snap[ym + '|' + s];
      if (sn) { try { d = JSON.parse(sn.detail_json || 'null'); } catch (e) { d = null; } }
      const sup = (d && Array.isArray(d.sup)) ? d.sup.filter(Boolean) : null, sc = d && d.sup_code && typeof d.sup_code === 'object' ? d.sup_code : null;
      if (sc) {
        const seen = {}; let sum = 0;   // seen：看得到的逐筆筆數；sup_code 是截斷前的彙總，金額一律用它
        (sup || []).forEach(function (x) { const c = payXsupCode_(x.code); seen[c] = (seen[c] || 0) + 1; });
        Object.keys(sc).forEach(function (k) { const cent = payDashXsupCent_(sc[k]); sum += cent; add(k, cent, seen[payXsupCode_(k)] || 1); });
        // 沒有門市代碼的列不進 sup_code：總額減掉彙總就是它們的金額，逐筆被截斷也抓得到（筆數只剩看得到的，至少 1）
        const blank = d.sup_total == null
          ? (sup || []).reduce(function (t, x) { return t + (payXsupCode_(x.code) ? 0 : payDashXsupCent_(x.amount)); }, 0) : payDashXsupCent_(d.sup_total) - sum;
        if (blank || seen['']) add('', blank, seen[''] || 1);
      } else if (sup) sup.forEach(function (x) { add(x.code, payDashXsupCent_(x.amount), 1); });
      else L.why = 'no_snapshot';
      if (L.why) readRuns();
    } else {
      readRuns();
      if (payDashXsupRecalc_(ctx, ym, s, rs)) L.why = 'recalc';
      else if (payRunCarryStale_(rs, ym, s)) L.why = 'carry';
      else if (stale) L.why = 'stale';
      else rows.forEach(function (x) { add(x.code, payDashXsupCent_(x.amount), 1); });
    }
    if (L.why) rows.forEach(function (x) { L.point[payXsupCode_(x.code)] = true; });
    return L;
  });
}
/** 趨勢某一列的 xsup 欄位：st＝本店，total＝這一列的 total_cost（has:false 的列給 0）。金額取兩位。
 *  nodata.billed＝本店已從成本扣掉、請款給那家店的金額（那家店自己那頁看得到加上去的同一筆）。 */
function payDashXsupView_(ctx, ym, st, total) {
  const stK = payXsupCode_(st), led = payDashXsupLedger_(ctx, ym), yuan = function (c) { return payR2(c / 100); };
  const row = function (c) { return ctx.storeBy[c] || {}; };
  const nm = function (c) { return { store: c, name: String(row(c).name || c) }; };
  const near = function (c) { const g = String(row(stK).support_group == null ? '' : row(stK).support_group).trim(); return !!g && paySameGroup_(g, row(c).support_group); };   // 同支援群組（寫法同 pnlXsupCost_）
  const o = { in: 0, out: 0, adjusted: 0, est: false, in_src: [], out_dst: [], out_src: '', nodata: [], nocode: [], cross: [] }, seen = {};
  let inC = 0, outC = 0;
  const own = led.filter(function (L) { return L.store === stK; })[0], billed = own ? own.to : {};   // why 有值時 to 是空的
  const lack = function (c, why) { o.nodata.push(Object.assign(nm(c), { why: why, billed: yuan(billed[c] || 0) })); };
  if (!own) { o.est = true; lack(stK, 'none'); }
  led.forEach(function (L) {
    const mine = L.store === stK;
    seen[L.store] = true;
    if (mine && L.src === 'draft') o.est = true;
    if (L.why) { if (mine || near(L.store) || L.point[stK]) lack(L.store, L.why); return; }
    if (mine) {
      o.out_src = L.src;
      Object.keys(L.to).sort().forEach(function (c) { if (!L.to[c]) return; outC += L.to[c]; o.out_dst.push(Object.assign(nm(c), { amount: yuan(L.to[c]) })); });
    } else if (L.to[stK]) {
      inC += L.to[stK]; o.in_src.push(Object.assign(nm(L.store), { amount: yuan(L.to[stK]), src: L.src }));
      if (L.src === 'draft') o.est = true;
    }
    if (L.nocode.rows) o.nocode.push(Object.assign(nm(L.store), { rows: L.nocode.rows, amount: yuan(L.nocode.cent) }));   // 別店的也列：不知道去哪家，可能就是本店
    Object.keys(L.cross).sort().forEach(function (c) { if (mine || c === stK) o.cross.push(Object.assign(nm(L.store), { to: c, to_name: nm(c).name, amount: yuan(L.cross[c]) })); });
  });
  // 同支援群組、啟用中、這個月連草稿都沒有的店（同 pnlXsupCost_ 的 pending）
  ctx.stores.forEach(function (r) {
    const c = payXsupCode_(r.code);
    if (!c || c === stK || seen[c] || String(r.active).toLowerCase() === 'false' || !near(c)) return;
    seen[c] = true; lack(c, 'none');
  });
  o.in = yuan(inC); o.out = yuan(outC); o.adjusted = payR2(payNum(total) + (inC - outC) / 100);
  return o;
}
/* ═══════════ DASHXSUP END ═══════════ */

function handlePayrollTrend(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const st = payStore(body.store);
  const months = Math.min(24, Math.max(1, payNum(body.months) || 12));
  const endYm = /^\d{4}-\d{2}$/.test(String(body.ym || '')) ? String(body.ym) : currentYmTaipei();
  // 產生月份清單（由舊到新）
  const list = [];
  var y = parseInt(endYm.slice(0, 4), 10), m = parseInt(endYm.slice(5, 7), 10);
  for (var i = months - 1; i >= 0; i--) {
    var yy = y, mm = m - i;
    while (mm <= 0) { mm += 12; yy--; }
    list.push(yy + '-' + pad2(mm));
  }
  const runs = payRead('run').filter(function (r) { return payStore(r.store) === st; });
  const items = payRead('item').filter(function (i) { return payStore(i.store) === st; });
  const insMap = (payMasterInsMap())[st] || {};   // 迴圈外先建表
  const snapIdx = payCostSnapIndex_();   // 已鎖定月份的成本快照（迴圈外先讀一次）
  let XSC = null;   // DASHXSUP：跨店支援對照表（第一個 2026-11 以後的月份才建，整次請求只建一次；都是舊月份＝不多讀任何表）
  const runByYm = {}, itemByYm = {};
  runs.forEach(function (r) { (runByYm[String(r.ym)] = runByYm[String(r.ym)] || []).push(r); });
  items.forEach(function (i) { (itemByYm[String(i.ym)] = itemByYm[String(i.ym)] || []).push(i); });

  const out = list.map(function (ym) {
    const rs = runByYm[ym] || [], its = itemByYm[ym] || [];
    if (!rs.length) return { ym: ym, has: false };
    // 選舉假名單改過、草稿還是舊名單算的：舊金額不當成有效草稿，比照「還沒有草稿」（Codex 第四次 B3；沒有名單時不會成立）
    if (payElecOn_(ym) && payRunElecStale_(rs, ym, st, payElecFpNow_(ym, st))) return { ym: ym, has: false };
    if (payRunCarryStale_(rs, ym, st)) return { ym: ym, has: false };   // 自訂加扣的沿用值改過、草稿還是舊的：同上
    var gross = 0, hours = 0, ft = 0, pt = 0, ot = 0, reduce = 0, bonus = 0, supportH = 0, insSelf = 0, custAdd = 0;
    // 每人的加班費（拆「支援造成的加班」用）
    const otByEmp = {};
    its.forEach(function (i) {
      const k = String(i.item_key), a = payNum(i.amount);
      if (String(i.item_type) === 'earning') {
        if (payIsOtKey(k)) { ot += a; otByEmp[String(i.emp_id)] = (otByEmp[String(i.emp_id)] || 0) + a; }
        if (k.indexOf('bonus_') === 0) bonus += a;
        // 自訂加薪不計入薪資費用（2026-08-24）：性質不定（行銷／補發…），成本分類獨立列出讓人自己歸科目
        if (k === 'custom_add') custAdd += a;
      } else if (payIsReduceKey(k)) {
        reduce += a;
        if (payIsInsSelfKey(k)) insSelf += a;   // 自付額：從薪資費用扣掉，但下面要加回保險成本
      }
    });
    // 支援造成的加班費：支援時數把超時墊高的那一段，按時數比例攤回金額
    //   支援造成的加班時數 = max(超時,0) − max(超時−支援時數,0)
    var otSupport = 0;
    rs.forEach(function (r) {
      gross += payNum(r.gross); hours += payNum(r.total_hours);
      supportH += payNum(r.support_hours);
      if (String(r.is_full_time).toLowerCase() === 'true') ft++; else pt++;
      const otPaidH = payNum(r.ot_paid_hours);
      const amt = otByEmp[String(r.emp_id)] || 0;
      if (otPaidH > 0 && amt > 0) {
        const sp = payNum(r.surplus_hours), sup = payNum(r.support_hours);
        const hSup = Math.max(sp, 0) - Math.max(sp - sup, 0);   // 支援墊高的加班時數
        if (hSup > 0) otSupport += amt * Math.min(1, hSup / otPaidH);
      }
    });
    const otLocal = ot - otSupport;
    const cfg = payConfig(st);
    // 公司負擔改為依主檔逐人加總（與成本分類頁一致），主檔沒填才退回參數手填值
    // 已鎖定月份（2026-11-13 薪資挑錯第 7 項）：有快照就用鎖定當下的公司負擔，鎖定後改主檔／參數不再影響
    const fin = rs.every(function (r) { return String(r.status) === 'final'; });
    const sn = fin ? snapIdx[ym + '|' + st] : null;
    const co = sn ? paySnapCompany_(sn) : payCompanyTotal(cfg, payAutoCompanyIns(rs, insMap));
    const salaryCost = gross - reduce - custAdd;
    // 保險成本＝公司負擔＋代扣的同仁自付額（＝實際繳出去的金額）；總成本因此與改口徑前相同
    const insCost = co + insSelf;
    const people = ft + pt;
    const rowT = { ym: ym, has: true,
             salary_cost: payR0(salaryCost), company: payR0(insCost), ins_self: payR0(insSelf),
             total_cost: payR0(salaryCost + insCost),
             overtime: payR0(ot), overtime_support: payR0(otSupport), overtime_local: payR0(otLocal),
             support_hours: payR2(supportH), bonus: payR0(bonus),
             people: people, ft: ft, pt: pt, hours: payR2(hours),
             ot_ratio: salaryCost > 0 ? Math.round(ot / salaryCost * 1000) / 10 : 0,
             ot_ratio_local: salaryCost > 0 ? Math.round(otLocal / salaryCost * 1000) / 10 : 0,
             avg_hours: people ? payR2(hours / people) : 0,
             avg_net: people ? payR0(rs.reduce(function (a, r) { return a + payNum(r.net); }, 0) / people) : 0,
             status: String(rs[0].status || 'draft') };
    // cost_src：snapshot＝讀鎖定快照；live＝已鎖定但沒有快照（畫面標「即時值」）。草稿月份不帶（回應形狀不變）。
    if (fin) rowT.cost_src = sn ? 'snapshot' : 'live';
    if (ym >= PAY_DASH_XSUP_FROM) {   // DASHXSUP：調整後人事成本（只加新欄位）
      const ao = fin ? '' : payDateStr(rs[0].as_of);   // 月中試算：這份草稿實際算到哪一天
      if (ao) rowT.as_of = ao;
      XSC = XSC || payDashXsupCtx_(snapIdx);
      rowT.xsup = payDashXsupView_(XSC, ym, st, rowT.total_cost);
    }
    return rowT;
  });
  out.forEach(function (r) {   // DASHXSUP：本店這個月沒有有效薪資、但有別店來支援 → has:false 照舊，多帶 xsup
    if (r.has || r.ym < PAY_DASH_XSUP_FROM) return;
    XSC = XSC || payDashXsupCtx_(snapIdx);
    const x = payDashXsupView_(XSC, r.ym, st, 0);
    if (x.in > 0) r.xsup = x;
  });
  return { ok: true, store: st, months: out };
}

/* ═══════════════════ 集團總覽 ═══════════════════ */

/** 某月各門市的人事成本並列＋合計。成本口徑與前端 costRows 一致：
 *  薪資費用＝應收−(請假扣款+不足倒扣)；公司負擔取該店參數；總成本＝兩者相加。 */
function handlePayrollGroup(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String(body.ym || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'bad_ym' };
  const runs = payRead('run').filter(function (r) { return String(r.ym) === ym; });
  const items = payRead('item').filter(function (i) { return String(i.ym) === ym; });
  const runBy = {}, itemBy = {};
  runs.forEach(function (r) { (runBy[payStore(r.store)] = runBy[payStore(r.store)] || []).push(r); });
  items.forEach(function (i) { (itemBy[payStore(i.store)] = itemBy[payStore(i.store)] || []).push(i); });

  const insMapAll = payMasterInsMap();   // 迴圈外先建表（不可在逐店迴圈裡 payRead）
  const snapIdx = payCostSnapIndex_();   // 已鎖定月份的成本快照（迴圈外先讀一次）
  const rows = payStoreList().map(function (st) {
    const code = String(st.code), its = itemBy[code] || [];
    let rs = runBy[code] || [];
    if (rs.length && payElecOn_(ym) && payRunElecStale_(rs, ym, payStore(code), payElecFpNow_(ym, payStore(code)))) rs = [];   // 選舉假草稿過期 → 比照還沒有草稿（Codex 第四次 B3）
    if (rs.length && payRunCarryStale_(rs, ym, code)) rs = [];   // 自訂加扣的沿用值改過、草稿還是舊的：同上
    const cfg = payConfig(code);
    // 公司負擔改為依主檔逐人加總（與成本分類頁一致），主檔沒填才退回參數手填值
    // 已鎖定月份（2026-11-13 薪資挑錯第 7 項）：有快照就用鎖定當下的公司負擔
    const fin = rs.length > 0 && rs.every(function (r) { return String(r.status) === 'final'; });
    const sn = fin ? snapIdx[ym + '|' + code] : null;
    const co = sn ? paySnapCompany_(sn) : payCompanyTotal(cfg, payAutoCompanyIns(rs, insMapAll[code] || {}));
    if (!rs.length) return { store: code, name: String(st.name || code), has: false, company: payR0(co) };
    var gross = 0, net = 0, hours = 0, ft = 0, pt = 0, ot = 0, bonus = 0, reduce = 0, insSelf = 0, custAdd = 0;
    rs.forEach(function (r) {
      gross += payNum(r.gross); net += payNum(r.net); hours += payNum(r.total_hours);
      if (String(r.is_full_time).toLowerCase() === 'true') ft++; else pt++;
    });
    its.forEach(function (i) {
      const k = String(i.item_key), a = payNum(i.amount);
      if (String(i.item_type) === 'earning') {
        if (payIsOtKey(k)) ot += a;
        if (k.indexOf('bonus_') === 0) bonus += a;
        if (k === 'custom_add') custAdd += a;   // 不計入薪資費用（同 trend）
      } else if (payIsReduceKey(k)) {
        reduce += a;
        if (payIsInsSelfKey(k)) insSelf += a;   // 自付額：薪資費用扣掉、保險成本加回
      }
    });
    const salaryCost = gross - reduce - custAdd;
    const insCost = co + insSelf;   // 保險成本＝公司負擔＋代扣自付額
    const rowG = { store: code, name: String(st.name || code), has: true,
             people: ft + pt, ft: ft, pt: pt, hours: payR2(hours),
             gross: payR0(gross), net: payR0(net), overtime: payR0(ot), bonus: payR0(bonus),
             salary_cost: payR0(salaryCost), company: payR0(insCost), ins_self: payR0(insSelf),
             total_cost: payR0(salaryCost + insCost),
             status: String(rs[0].status || 'draft') };
    if (fin) rowG.cost_src = sn ? 'snapshot' : 'live';   // 同 trend：草稿不帶
    return rowG;
  });
  const sum = { people: 0, hours: 0, gross: 0, net: 0, overtime: 0, bonus: 0, salary_cost: 0, company: 0, total_cost: 0 };
  rows.forEach(function (r) {
    if (!r.has) { sum.company += payNum(r.company); sum.total_cost += payNum(r.company); return; }
    ['people','hours','gross','net','overtime','bonus','salary_cost','company','total_cost'].forEach(function (k) {
      sum[k] += payNum(r[k]);
    });
  });
  return { ok: true, ym: ym, rows: rows, sum: sum };
}

/* ═══════════════════ 一次性遷移：既有資料補門市 ═══════════════════ */

/** 把 store 為空的既有列補成預設門市（只跑一次；重複執行安全）。 */
function handlePayrollMigrateStore(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  ensurePayrollSheets();
  const st = payStore(body.store);
  const done = {};
  ['master', 'input', 'run', 'item', 'audit'].forEach(function (kind) {
    const rows = payRead(kind);
    var n = 0;
    rows.forEach(function (r) { if (String(r.store || '') === '') { r.store = st; n++; } });
    if (n) payReplaceAll(kind, rows);
    done[kind] = n;
  });
  // 門市表若空，建立預設門市列
  if (!payRead('store').length) {
    payAppend('store', [{ code: st, name: '麻的小辛辣 新竹光復店', clock_ss_id: '',
                          dzy_node: 'sxl-gf', emp_prefix: '', active: 'true', sort: 1 }]);
    done.store_created = 1;
  }
  return { ok: true, store: st, filled: done };
}

/** 請假資料有兩個來源，額度一定要兩邊都算（2026-08-27 Eason 指出 6、7 月沒被算進去）。
 *
 *  ① 打卡系統 `leave` 分頁——主管在值班核定頁登記的，打卡上線後的月份走這裡。
 *  ② 薪資的 `payroll_input` 手動工時——打卡上線前、或還沒裝打卡的門市，請假時數是直接
 *     填在工時分頁的「事假 H／病假 H…」欄位裡，**不會**進 leave 分頁。
 *
 *  ⚠ 只讀 ① 會讓額度嚴重低估：實際踩到的例子是 B 君病假已用 133.73H（5–8 月），
 *    只算 leave 分頁卻只有 32.48H；央廚 7 月六位同仁的請假更是一筆都沒算到。
 *  ⚠ 同一個月兩邊都有資料時「以手動為準」——因為計薪本來就是這個規則
 *    （payInputsBase 的手動列會整筆蓋掉歸集值），額度跟著計薪走才不會出現
 *    「薪水扣了但額度沒扣」的矛盾。這也與 payAnnualInfo 算特休的做法一致。 */
var PAY_INPUT_LEAVE_FIELDS = [
  { field: 'personal_h',  code: 'personal'  },
  { field: 'sick_h',      code: 'sick'      },
  { field: 'menstrual_h', code: 'menstrual' },
  { field: 'annual_h',    code: 'annual'    },
  { field: 'disaster_h',  code: 'disaster'  },
];
/** ym（選填，額度表的月份）：早於 PAY_LEAVE_DEDUP_FROM＝照舊（「僅 support」列也算手動月份、手動月份所有假別的 leave 列都略過）；
 *  沒帶或起算月起：「僅 support」列不算手動月份；手動月份只略過手動工時有欄位的假別，家庭照顧、住院傷病等沒有欄位的照 leave 列算
 *  （跟計薪 payLeaveUsedBefore 同一套，Eason 2026-11-18）。 */
var PAY_INPUT_LEAVE_CODE_ = { personal: 1, sick: 1, menstrual: 1, annual: 1, disaster: 1 };   // ＝PAY_INPUT_LEAVE_FIELDS 的 code
function payLeaveFlatRows(store, types, nameToEmp, pickEmp, ym) {
  const st = payStore(store);
  const out = [];
  const fix = !ym || payLeaveDedupOn_(ym);
  const manualMonths = {};   // 'emp_id|yyyy-MM' → 該月由手動工時作主
  payRead('input').forEach(function (r) {
    if (payStore(r.store) !== st) return;
    const m = String(r.ym);
    if (!/^\d{4}-\d{2}$/.test(m)) return;
    const emp = String(r.emp_id);
    // 「僅 support」列不蓋本店時數與假別（payInputsBase 也是照打卡歸集），不當成手動月份（2026-11-18；原本會把那個月的 leave 列整批略過）
    const mk = emp + '|' + m;
    if (payInputFw_(r)) {   // 逐欄手填列（2026-12-01）：只有「有填」的假別欄由手動作主，空白的照 leave 分頁算（不論 fix）
      const fs = payInputFwSet_(r);
      if (manualMonths[mk] !== true) PAY_INPUT_LEAVE_FIELDS.forEach(function (f) { if (fs[f.field]) (manualMonths[mk] = manualMonths[mk] || {})[f.code] = true; });
    } else if (!fix || !payInputSupportOnly_(r)) manualMonths[mk] = true;
    PAY_INPUT_LEAVE_FIELDS.forEach(function (f) {
      const h = payNum(r[f.field]);
      if (!h) return;
      // 手動工時只有「整月時數」沒有日期，掛在該月 1 號——曆年與每月上限的判斷都只看年月
      out.push({ emp_id: emp, date: m + '-01', hours: h, code: f.code, manual: true });   // manual：整月時數（生理假一天算一次只看有日期的列）
    });
  });
  let leaveRows = [];
  try { leaveRows = payClockRead(st, 'leave'); } catch (err) { leaveRows = []; }
  leaveRows.forEach(function (l) {
    const d = normCellDate(l['日期']);
    const emp = pickEmp ? pickEmp(l['姓名'], d) : nameToEmp[String(l['姓名'] || '').trim()];
    if (!emp) return;
    const code = payLeaveCode(String(l['假別'] || ''), types);
    const mm = manualMonths[emp + '|' + String(d).slice(0, 7)];
    if (mm === true && (!fix || PAY_INPUT_LEAVE_CODE_[code])) return;   // 同月以手動為準，不重複計（手動有欄位的假別）
    if (mm && mm !== true && mm[code]) return;   // 逐欄手填列：只略過有手填的那幾種假
    out.push({ emp_id: emp, date: d, hours: Number(l['時數']) || 0, code: code });
  });
  return out;
}

/** 同仁自己看得到的假別額度（2026-08-27）。
 *  ⚠ 規則與值班核定頁／薪資頁完全同源（都呼叫 payLeaveUsage），不另寫一套，
 *    否則同仁看到的剩餘天數會跟主管看到的對不上，那比不顯示更糟。
 *  顯示範圍刻意收斂：事假與病假一律列（同仁最常問的就這兩個），
 *  其他假別只在「今年真的請過」時才出現——避免每個人都看到育嬰假 720 日、安胎休養假這些
 *  跟他無關的項目。要放寬就改 MY_LEAVE_ALWAYS。 */
var MY_LEAVE_ALWAYS = ['personal', 'sick'];
function payMyLeaveQuota(empId, empName, ym, store) {
  const st = payStore(store);
  const kzHide = !!payKzFrom_();   // 曠職（2026-11-26）：同仁的假別額度卡不列（同仁只在 LINE 出勤班表看到曠職）
  const types = payLeaveTypes(st).filter(function (t) { return !(kzHide && payIsKzType(t)); });
  const cfg = payConfig(st);
  const dayH = payLeaveDayHours(cfg);
  // 兩個來源都要（leave 分頁＋手動工時），只有本人的列
  const nameMap = {}; nameMap[String(empName || '').trim()] = String(empId);
  const flat = payLeaveFlatRows(st, types, nameMap, null, ym)
    .filter(function (x) { return String(x.emp_id) === String(empId); });
  let spans = [];
  try { spans = payRead('leave_span'); } catch (err) { spans = []; }
  const q = payLeaveUsage(String(empId), ym, types, cfg, null, flat, spans);
  const out = [];
  types.forEach(function (t) {
    const v = q[t.code] || {};
    const used = Number(v.used_days) || 0;
    // 特休不列在這裡：它是週年制、額度由 payAnnualQuota 另算，混進來會顯示成「無上限」誤導同仁
    if (v.basis === 'tenure' || t.cap_basis === 'tenure') return;
    if (payIsCompType(t)) return;   // 補休另外一列（payMyPayslipFor_ 的 comp：餘額＋最早到期日），不在這裡顯示成「無上限」
    if (!used && MY_LEAVE_ALWAYS.indexOf(t.code) < 0) return;
    // 額度法規是以「日」定的，但畫面統一用時數呈現（Eason 2026-08-27 指定，
    // 與特休、核定工時、薪資單全部同一個單位），所以日與時數兩種都回，前端只顯示時數。
    out.push({ code: t.code, name: t.name, basis: v.basis || '',
               used_days: payR2(used), used_h: v.used_h,
               cap_days: v.cap_days == null ? null : payR2(v.cap_days),
               cap_h: v.cap_h,
               remain_days: v.remain_days == null ? null : payR2(v.remain_days),
               remain_h: v.remain_h,
               blocked: !!v.blocked });
    // 生理假用「次」（2026-11-18）：次數＋已用日期（手動工時月份是「yyyy-MM#k」代號），送單端判斷同一天／每月一次／第幾次
    if (t.code === 'menstrual' && v.used_n != null) { out[out.length - 1].used_n = payR2(v.used_n); out[out.length - 1].dates = (v.dates || []).slice(); }
  });
  // 請過的排前面，同仁一眼看到自己動用了哪些
  out.sort(function (a, b) { return (b.used_days || 0) - (a.used_days || 0); });
  return out;
}

function handleMyPayslip(body) {
  const key = String(body.key || '');
  if (!key) return { ok: false, error: 'unauthorized' };
  // 跨店驗身分：逐店讀該店打卡名冊比對金鑰，找到即停（各店打卡各自一份試算表）
  var me = null, meStore = '';
  const stList = payStoreList();
  for (var si = 0; si < stList.length; si++) {
    var code = String(stList[si].code);
    var rs = [];
    try { rs = payClockRead(code, 'roster'); }
    catch (e) { continue; }
    var hit = findRosterByKey(rs, key);
    if (hit) { me = hit; meStore = code; break; }
  }
  if (!me) return { ok: false, error: 'unauthorized' };
  // 離職後 60 天內還能查自己的薪資單，超過就關（2026-10-09 Eason；規則在 LineHub.gs lineHubCanView_，與 LINE 一致）。
  // 沒部署 LineHub 的環境（不該發生）一律只給在職的人查。
  if (String(me.active).toLowerCase() !== 'true' &&
      !(typeof lineHubCanView_ === 'function' && lineHubCanView_(me))) return { ok: false, error: 'left_expired' };
  return payMyPayslipFor_(me, meStore, String(body.ym || currentYmTaipei()));
}

/** 已確認身分的同仁（名冊列 me、在 meStore 找到）→ 薪資單回應。
 *  my_payslip（專屬連結金鑰）與 line_my_payslip（LINE 身分，LineHub.gs）共用這一支，回應格式完全相同。 */
/* 查自己薪資時，用打卡名冊的身分找主檔（2026-11-10 資安審計）：編號可能跨店重複，只比編號會拿到別店同編號的人。
   先找本店；本店沒有，只接受別店「同編號也同姓名」的主檔（跨店同仁的主檔可能掛在別店）；都沒有就當沒主檔。 */
function payMineMaster_(me, meStore) {
  const rows = payRead('master').filter(function (m) { return String(m.emp_id) === String(me.emp_id); });
  const st = payStore(meStore), nm = String(me.name || '').trim();
  return rows.filter(function (m) { return payStore(m.store) === st; })[0] ||
         rows.filter(function (m) { return nm && String(m.name || '').trim() === nm; })[0];
}

function payMyPayslipFor_(me, meStore, ym) {
  // 員工所屬門市（主檔為準；找不到就用打卡名冊所在門市）
  const mineMaster = payMineMaster_(me, meStore);
  const stMy = payStore((mineMaster && mineMaster.store) || meStore);
  // 哪些薪資列是本人的：跟 LINE 薪資明細同一個判斷（LineHub.gs lineHubPayRuns_；同店同工號換過人時，前一位已鎖定的月份不給現任看，2026-12-04）。
  // 沒部署 LineHub 的環境（不該發生）＝只看工號與門市。
  const mineRuns = typeof lineHubPayRuns_ === 'function' ? lineHubPayRuns_({ me: me, store: meStore }) : payRead('run').filter(function (r) {
    return String(r.emp_id) === String(me.emp_id) && payStore(r.store) === stMy;
  });
  const run = mineRuns.filter(function (r) { return String(r.ym) === ym; })[0];
  const annual = payAnnualInfo(ym, stMy, true)[String(me.emp_id)] || null;
  if (annual) delete annual.payout_check;   // 給會計看的提醒（PAY-1 第 3 輪 2），不給同仁
  /* 計時同仁一律不顯示假別額度（Eason 2026-09-03 定案，與「計時沒有特休」同一個政策）。
     回空陣列，前端 payLeaveCard 的 `if (!list || !list.length) return ''` 就整張卡不畫。
     ⚠ 主檔查不到的人也當計時處理——bootstrap 建出來的預設身分就是計時，
     寧可不顯示，也不要對還沒設定身分的新人顯示錯的額度。 */
  const meFullTime = !!mineMaster && (mineMaster.is_full_time === true ||
    String(mineMaster.is_full_time).toLowerCase() === 'true');
  // 假別額度與薪資結算與否無關（同仁隨時都該查得到自己還剩多少假），所以三個回傳路徑都要帶
  const leaveQuota = meFullTime ? payMyLeaveQuota(me.emp_id, me.name, ym, stMy) : [];
  // 補休（2026-11-01 改每月加減結算）：看「今天這個月」的補休帳（不是查詢的月份）；計時同仁回 allowed:false。出錯就不顯示，不影響薪資單。
  let comp = null;
  try {
    comp = mineMaster ? payCompMonthBook(payCompToday().slice(0, 7)).forEmp(mineMaster, stMy) : { allowed: false, ot_h: 0, used_h: 0, balance_h: 0 };
  } catch (err) { comp = null; }
  if (!run) return { ok: true, ym: ym, name: me.name, ready: false, message: '本月薪資尚未結算',
                     annual: annual, leave_quota: leaveQuota, comp: comp };
  if (String(run.status) !== 'final') {
    return { ok: true, ym: ym, name: me.name, ready: false, message: '本月薪資結算中，尚未定案',
             annual: annual, leave_quota: leaveQuota, comp: comp };
  }
  const items = payRead('item').filter(function (i) {
    return String(i.ym) === ym && String(i.emp_id) === String(me.emp_id) && payStore(i.store) === stMy;
  });
  return { ok: true, ym: ym, name: me.name, ready: true, annual: annual, leave_quota: leaveQuota, comp: comp,
           result: payRunItemsToResult(run, items), payday: payConfig().payday };
}

/* ═══════════════════ 掛載點 ═══════════════════ */

/* ─────────── 假別參數表 handlers（2026-08-22）─────────── */

/** {action:'payroll_leave_type_get', admin_key, store?} → 該店生效的假別清單＋是否為內建預設。 */
function handlePayrollLeaveTypeGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const st = payStore(body.store);
  let raw = [];
  try { raw = payRead('leave_type'); } catch (err) { raw = []; }
  // ⚠ is_default 要看「這家店」有沒有自訂列——用 raw.length 會在任何一家店存過之後
  //   讓所有店都顯示「已自訂」（踩過）。空 store 的列是集團共用，也算自訂。
  const mine = raw.filter(function (r) {
    const rs = String(r.store || '').trim();
    return rs === '' || payStore(rs) === st;
  });
  const res = { ok: true, store: st, types: payLeaveTypes(st),
           is_default: mine.length === 0,
           store_specific: raw.some(function (r) { return String(r.store || '').trim() === st; }),
           rule_parental: PAY_PARENTAL };
  if (payKzFrom_()) res.kz_on = true;   // 曠職（2026-11-26）：假別設定頁在曠職列下面顯示句 23（開關關＝回應不變）
  return res;
}

/** {action:'payroll_leave_type_set', admin_key, store, types:[...]} → 只換該店範圍，保留他店。
 *  ⚠ 沿用主檔／參數的規則：絕不整張覆寫（會洗掉別店的設定，踩過）。 */
function handlePayrollLeaveTypeSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const st = String(body.store || '').trim();   // 空字串＝集團共用列，不要套 payStore
  const incoming = (body.types || []).map(function (t) {
    return {
      code: String(t.code || '').trim(), name: String(t.name || '').trim(),
      pay_ratio: payNum(t.pay_ratio), count_absent: !!t.count_absent,
      offset_shortfall: !!t.offset_shortfall,
      cap_days: (t.cap_days === '' || t.cap_days == null) ? '' : payNum(t.cap_days),
      cap_basis: String(t.cap_basis || '').trim(), over_ratio: payNum(t.over_ratio),
      merge_into: String(t.merge_into || '').trim(),
      cap_per_month: (t.cap_per_month === '' || t.cap_per_month == null) ? '' : payNum(t.cap_per_month),
      tenure_months: (t.tenure_months === '' || t.tenure_months == null) ? '' : payNum(t.tenure_months),
      under_ratio: payNum(t.under_ratio),
      // ⚠ 2026-08-23：這六欄是後來加的，一定要跟著存——漏了會在存檔時把期限規則、
      //   出差的餐費排除、對全勤的設定全部清成預設值（實際踩過，寫壞過央廚與總部）。
      min_unit: String(t.min_unit || 'hour').trim(),
      // 存檔時一起清掉看不見的非數字（見 payWinNum_），避免下次讀又變成期限 0 天
      window_before: payWinNum_(t.window_before, true) == null ? '' : payWinNum_(t.window_before, true),
      window_days:   payWinNum_(t.window_days) == null ? '' : payWinNum_(t.window_days),
      window_max:    payWinNum_(t.window_max) == null ? '' : payWinNum_(t.window_max),
      attend_effect: String(t.attend_effect || '').trim(),
      count_meal_day: (t.count_meal_day === false ? 'false' : 'true'),
      active: (t.active === false ? 'false' : 'true'), sort: payNum(t.sort),
      note: String(t.note || ''), store: st,
    };
  }).filter(function (t) { return t.code && t.name; });
  // 出差改名鎖（2026-08-23 審查修正）：打卡端的出差判斷寫死「出差」二字
  // （三家店後端各有一份 TRIP_NOTE／LEAVE_TYPES）。這裡改名的話，核定送出的字串對不上
  // → 出差保護靜默失效（出差日被當忘刷卡扣全勤），不會報任何錯。要改名得三家店後端一起改，
  // 所以在寫入端擋下並講清楚，把「靜默壞掉」變成「改不動＋有說明」。
  const tripRenamed = incoming.filter(function (t) { return t.code === 'trip' && t.name !== '出差'; })[0];
  if (tripRenamed) {
    return { ok: false, error: 'trip_name_locked',
             message: '「出差」不能改名（打卡端核定狀態寫死此名稱）；要改名需同步修改三家店打卡後端，請聯絡 Eason。' };
  }
  /* 讀不到就不寫（2026-11-22 寫入防壞，同 #210 成本快照）：以前讀失敗當成空表，整張覆寫會把別家店的列清掉；現在讓錯誤直接回給呼叫端 */
  const rows = payRead('leave_type');
  const kept = rows.filter(function (r) { return String(r.store || '').trim() !== st; });
  const kzLock = payKzTypeLockCheck_(rows, kept.concat(incoming), st);   // 曠職假別鎖（開關開著才檢查；關＝null）
  if (kzLock) return kzLock;
  payReplaceAll('leave_type', kept.concat(incoming));
  payAppend('audit', [{ ts: nowTaipeiIso(), ym: '', action: 'leave_type_set',
                        operator: String(body.operator || 'admin'),
                        reason: st + ' 假別設定共 ' + incoming.length + ' 列', store: st }]);
  return { ok: true, saved: incoming.length };
}

/** {action:'payroll_leave_span_get', admin_key, store?} → 留職停薪區間（含每人額度結算）。 */
function handlePayrollLeaveSpanGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const st = payStore(body.store);
  let spans = [];
  try { spans = payRead('leave_span'); } catch (err) { spans = []; }
  const mine = spans.filter(function (r) { return payStore(r.store) === st; });
  const master = payRead('master').filter(function (m) { return payStore(m.store) === st; });
  const quota = {};
  master.forEach(function (e) {
    quota[String(e.emp_id)] = payParentalUsage(String(e.emp_id), mine, [], 8);
  });
  return { ok: true, store: st, spans: mine, quota: quota, rule: PAY_PARENTAL };
}

/** {action:'payroll_leave_span_set', admin_key, store, spans:[...]} → 只換該店範圍。 */
function handlePayrollLeaveSpanSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const st = payStore(body.store);
  const now = nowTaipeiIso();
  const incoming = (body.spans || []).map(function (r) {
    return { emp_id: String(r.emp_id || '').trim(), name: String(r.name || '').trim(), store: st,
             code: String(r.code || 'parental').trim(), child: String(r.child || '').trim(),
             unit: (String(r.unit || 'month').trim() === 'day' ? 'day' : 'month'),
             start: payDateStr(r.start), end: payDateStr(r.end),
             months: payNum(r.months), days: payNum(r.days),
             memo: String(r.memo || ''), updated_at: now };
  }).filter(function (r) { return r.emp_id; });
  /* 讀不到就不寫（2026-11-22 寫入防壞，同 #210 成本快照）：以前讀失敗當成空表，整張覆寫會把別家店的列清掉；現在讓錯誤直接回給呼叫端 */
  const rows = payRead('leave_span');
  const kept = rows.filter(function (r) { return payStore(r.store) !== st; });
  payReplaceAll('leave_span', kept.concat(incoming));
  payAppend('audit', [{ ts: nowTaipeiIso(), ym: '', action: 'leave_span_set',
                        operator: String(body.operator || 'admin'),
                        reason: st + ' 留停區間共 ' + incoming.length + ' 列', store: st }]);
  return { ok: true, saved: incoming.length };
}

/** {action:'payroll_leave_options', store, mgr_key|admin_key, ym?} → 假別清單 ＋ 每位同仁的
 *  已用與剩餘額度（額度用完的回 blocked）。兩個畫面共用：值班核定頁的假別下拉（值班主管金鑰）、
 *  薪資頁工時分頁的「假別額度」（管理金鑰，2026-08-27 加）。
 *
 *  ⚠ 身分驗證跨後端：薪酬是全集團共用一套，不認得央廚／總部的主管金鑰，
 *    所以主管那條反過來開該店自己的打卡試算表比對 managers 分頁——與 my_payslip 跨店驗身分同一招。 */
/** payroll_leave_options／payroll_annual_left 共用的身分驗證：管理金鑰（薪資頁）直接放行，否則走值班主管金鑰那條。
 *  通過回 null，不通過回錯誤物件。 */
function payLeaveAuth_(body, st) {
  if (checkAdmin(body)) return null;
  const key = String(body.mgr_key || '').trim();
  if (!key) return { ok: false, error: 'unauthorized' };
  // 薪酬門市表沒有這家店（或沒填 clock_ss_id）＝薪資還沒接這家店的打卡：回 no_clock_ss，不要讀到空的 managers 再回 unauthorized
  // （2026-10-28：墨竹亭光復 MZTGF 不在門市表，營運系統一直記成「主管金鑰無效」，其實金鑰是對的）
  if (!payHasClock(st)) return { ok: false, error: 'no_clock_ss' };
  let mgrs = [];
  try { mgrs = payClockRead(st, 'managers'); } catch (err) { return { ok: false, error: 'no_clock_ss' }; }
  const hit = mgrs.filter(function (m) {
    return String(m.key) === key && String(m.active).toLowerCase() === 'true';
  })[0];
  return hit ? null : { ok: false, error: 'unauthorized' };
}

/** 本人確認（2026-12-30 主管選「薪資端加本人確認」；營運系統補休明細「看得到自己那一列」用）。純函式，唯讀，不影響任何計算。
 *  sc＝{emp_id, name}：營運系統伺服器從管理系統的登入身分取的（工號＝本人已確認的打卡帳號）；st＝薪酬門市；all＝主檔全部列。
 *  三項都成立才回 true：這家店在職主檔這個工號只有一列；那一列姓名就是他；全部門市在職主檔沒有第二個同名（補休帳照姓名對單，同名會混到別人）。
 *  工號：查重用寬的（去空白、去前導零，同 payXsupId_），認人用嚴的（要跟主檔工號一字不差＝quotas 的鍵）；姓名照同仁名單對主檔那支 payMsyncNorm_（只去空白）。
 *  只回真假，不回姓名、不說原因。 */
function paySelfOk_(sc, st, all) {
  if (!sc || typeof sc !== 'object' || typeof sc.emp_id !== 'string' || typeof sc.name !== 'string') return false;
  const id = sc.emp_id, nm = payMsyncNorm_(sc.name);
  if (!payXsupId_(id) || !nm) return false;
  const on = (all || []).filter(payMsyncOn_);
  const hit = on.filter(function (m) { return payStore(m.store) === st && payXsupId_(m.emp_id) === payXsupId_(id); });
  return hit.length === 1 && String(hit[0].emp_id) === id && payMsyncNorm_(hit[0].name) === nm
    && on.filter(function (m) { return payMsyncNorm_(m.name) === nm; }).length === 1;
}

function handlePayrollLeaveOptions(body) {
  const st = payStore(body.store);
  const deny = payLeaveAuth_(body, st);
  if (deny) return deny;
  payTmMark_('lo.auth');   // 請假選項計時

  const ym = /^\d{4}-\d{2}$/.test(String(body.ym || '')) ? body.ym : nowTaipeiIso().slice(0, 7);
  // lock_only（2026-11-15，鎖月後考勤不能再動）：營運系統每次核定前只想知道「這家店這個月鎖了沒」，
  //   不要為此把假別、額度整套算一遍。只回 locked；讀不到 payroll_run 就不給這欄（營運系統當作不知道、不擋）。
  if (body.lock_only === true) {
    let lk;
    try { lk = payMonthLocked_(payRead('run'), ym, st); } catch (err) { lk = undefined; }
    return Object.assign({ ok: true, store: st, ym: ym, lock_only: true }, typeof lk === 'boolean' ? { locked: lk } : {});
  }
  const compOn = payCompStoreOn_(st);
  // 曠職（2026-11-26）：開關開著時不出現在任何下拉（核定頁、打卡端主管頁、LINE 額度卡；只能由「認定曠職」產生）
  const kzHide = !!payKzFrom_();
  const types = payLeaveTypes(st).filter(function (t) { return (compOn || !payIsCompType(t)) && !(kzHide && payIsKzType(t)); });
  const cfg = payConfig(st);
  payTmMark_('lo.types_cfg');   // 請假選項計時
  const master = payRead('master').filter(function (m) {
    return String(m.active).toLowerCase() === 'true' && payStore(m.store) === st;
  });
  let spans = [];
  try { spans = payRead('leave_span'); } catch (err) { spans = []; }
  payTmMark_('lo.master_span');   // 請假選項計時

  // 額度要看「整個曆年」，含本月已請的——與計薪的 used_before 不同，這裡是給主管當下判斷用
  const dayH = payLeaveDayHours(cfg);
  const nameToEmp = {};
  master.forEach(function (e) { nameToEmp[String(e.name).trim()] = String(e.emp_id); });
  // leave 分頁 ＋ 手動工時兩個來源（見 payLeaveFlatRows）。同仁端走同一支，兩邊數字保證一致。
  const flat = payLeaveFlatRows(st, types, nameToEmp, payLeavePicker_(st, master, master), ym);
  payTmMark_('lo.flat');   // 請假選項計時
  const quotas = {};
  let compBook = null;
  try { compBook = compOn ? payCompMonthBook(ym) : null; } catch (err) { compBook = null; }
  payTmMark_('lo.book_new');   // 請假選項計時
  const compCode = (types.filter(payIsCompType)[0] || {}).code || PAY_COMP_CODE;   // 表上自訂的補休列 code 可能不是 comp
  master.forEach(function (e) {
    quotas[String(e.emp_id)] = payLeaveUsage(String(e.emp_id), ym, types, cfg, null, flat, spans);
    // 計時人員不適用生理假（Eason 2026-11-18）：主管代開時各店後端拿這欄判斷（正本＝薪資主檔 is_full_time）
    if (quotas[String(e.emp_id)].menstrual) {
      const ftv = payFtOfRows_(master.filter(function (x) { return String(x.emp_id) === String(e.emp_id); }));   // 空白、同店同工號說法不一＝不給（不擋）
      if (ftv !== null) quotas[String(e.emp_id)].menstrual.ft = ftv;
    }
    payTmMark_('lo.usage');   // 請假選項計時
    // 補休帳（2026-11-01 改每月加減結算）：值班核定頁的下拉標「本月剩 N 小時」；只有計時反灰，餘額不夠也照常核定（可以先休後補）
    if (compBook) {
      try {
        const cs = compBook.forEmp(e, st);
        cs.comp = true; cs.monthly = true; cs.cap_days = null; cs.blocked = !cs.allowed;
        quotas[String(e.emp_id)][compCode] = cs;
      } catch (err) { /* 算不出來就沒有額度提示，不擋核定 */ }
    }
    payTmMark_('lo.comp');   // 請假選項計時
  });
  // locked（2026-11-13，營運系統「人資退回給店長重核」，Eason 鎖月 A）：這家店這個月薪資是否已「鎖定本月」（payroll_run status=final）。唯讀，不影響任何計算；
  //   讀不到 payroll_run 就不給這欄（營運系統當作「不知道」，照樣可退回但提示）
  let locked;
  try { locked = payMonthLocked_(payRead('run'), ym, st); } catch (err) { locked = undefined; }
  payTmMark_('lo.locked');   // 請假選項計時
  // self_ok（2026-12-30）：營運系統帶 self_check 問「這個工號那一列是不是登入者本人」，確認得了才多回這一欄；沒帶、確認不了＝回應跟以前一字不差。只認營運伺服器的服務金鑰（payCompSvcOk_，同期間補休帳）：主管金鑰、管理金鑰自己帶 self_check＝當作沒帶，不能拿來猜別人的姓名工號
  const selfOk = body.self_check !== undefined && payCompSvcOk_(body) && paySelfOk_(body.self_check, st, payRead('master'));
  payTmCnt_('lo.emp', master.length);   // 請假選項計時
  return Object.assign({ ok: true, store: st, ym: ym, types: types, quotas: quotas,
           day_hours: dayH, rule_parental: PAY_PARENTAL,
           // 期限規則要用：某人某假別的事件日（結婚登記日／分娩日…），前端據此擋過期的假
           events: payLeaveEventMap(st) }, typeof locked === 'boolean' ? { locked: locked } : {}, selfOk ? { self_ok: true } : {});
}

/** {action:'payroll_annual_left', store, mgr_key|admin_key, ym?} → 每位正職的剩餘特休（唯讀）。
 *  給門市營運系統「自動排班」班表在名字下方顯示（2026-10-12 Eason）。數字跟薪資頁工時分頁、
 *  同仁薪資單同一支 payAnnualInfo，計時同仁沒有特休回 null。另開一支、不併進 payroll_leave_options，
 *  是因為 payAnnualInfo 要掃各店 leave 分頁，併進去會拖慢核定頁的假別下拉。 */
function handlePayrollAnnualLeft(body) {
  const st = payStore(body.store);
  const deny = payLeaveAuth_(body, st);
  if (deny) return deny;
  const ym = /^\d{4}-\d{2}$/.test(String(body.ym || '')) ? body.ym : nowTaipeiIso().slice(0, 7);
  const info = payAnnualInfo(ym, st, true);
  const annual = {};
  Object.keys(info).forEach(function (e) {
    const a = info[e];
    annual[e] = a ? { left_days: Math.round(a.left_h / 8 * 10) / 10, left_h: a.left_h, days: a.days, used_h: a.used_h, pe: a.pe } : null;
  });
  return { ok: true, store: st, ym: ym, annual: annual };
}

/** {action:'payroll_annual_from', mgr_key|admin_key, store, emp_id} → {ok, annual_from}（1113 紅燈 d3）：
 *  別家店主管代開、核准特休時問「到職滿六個月那天」（計時＝第一個可發放年度的起算日，滿六個月那天另放 annual_pt_half）。驗證同 payroll_annual_left（那家店的主管金鑰）。 */
function handlePayrollAnnualFrom(body) {
  const st = payStore(body.store);
  const deny = payLeaveAuth_(body, st);
  if (deny) return deny;
  const out = { ok: true, annual_from: payAnnualFromOf_(st, body.emp_id) };
  const half = payAnnualPtHalfOf_(st, body.emp_id);
  if (half) out.annual_pt_half = half;   // 計時才帶
  return out;
}

/** {action:'payroll_leave_event_get', admin_key, store?} → 該店的假別事件日。 */
function handlePayrollLeaveEventGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const st = payStore(body.store);
  let rows = [];
  try { rows = payRead('leave_event'); } catch (err) { rows = []; }
  return { ok: true, store: st, events: rows.filter(function (r) { return payStore(r.store) === st; }) };
}

/** {action:'payroll_leave_event_set', admin_key, store, events:[...]} → 只換該店範圍，保留他店。 */
function handlePayrollLeaveEventSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const st = payStore(body.store);
  const now = nowTaipeiIso();
  const incoming = (body.events || []).map(function (r) {
    return { emp_id: String(r.emp_id || '').trim(), name: String(r.name || '').trim(), store: st,
             code: String(r.code || '').trim(), event_date: payDateStr(r.event_date),
             memo: String(r.memo || ''), updated_at: now };
  }).filter(function (r) { return r.emp_id && r.code && r.event_date; });
  /* 讀不到就不寫（2026-11-22 寫入防壞，同 #210 成本快照）：以前讀失敗當成空表，整張覆寫會把別家店的列清掉；現在讓錯誤直接回給呼叫端 */
  const rows = payRead('leave_event');
  const kept = rows.filter(function (r) { return payStore(r.store) !== st; });
  payReplaceAll('leave_event', kept.concat(incoming));
  payAppend('audit', [{ ts: now, ym: '', action: 'leave_event_set',
                        operator: String(body.operator || 'admin'),
                        reason: st + ' 假別事件日共 ' + incoming.length + ' 筆', store: st }]);
  return { ok: true, saved: incoming.length };
}

/* ═══════════════════ 匯款清單「薪資」分頁（2026-12-09，管理系統 modules/remit；docs/remit-salary/progress.md） ═══════════════════
 * 主管定案（做法 C）：只在鎖月後出現；一人一筆、兩店分兩筆；實付 0 不列、負數照列（畫面標紅、不可標記）；不做網銀檔；不推損益。
 * 金額＝payroll_run.net（＝薪資單「實付金額」，鎖定後不再變），只讀 run 全部 final 的店月，不重算、不寫 run／item／損益快照。
 * 薪資單上的獎金（獎金分頁的業績／績效／專案、全勤／績效獎金、自訂加薪、手動明細）都已經在 net 裡（薪資計算的加項 → 應收 → 實付）；
 *   bonus／bonus_items 只是把 bonus_* 這幾行（業績／績效／專案獎金；全勤 attend_bonus 不算，主管 12/09）另外列出來給財務看，不另外加。
 * 同仁匯款帳戶存主檔 bank_json 欄（PAY_LATE_COLS_，跟職務加給同一套照表頭名字寫）：
 *   只有 payroll_bank_set 能改，每次記 payroll_bank_log（誰、何時、改前改後原值）＋操作紀錄（遮中段）；
 *   payroll_master_set 一律沿用試算表現有值（payBankKeep_），主檔回應一律不帶（payMasterOut_ → payBankOmit_）。
 * ⚠ 這一節不碰任何金額計算；store 一律用薪資門市代碼（跟管理系統 payroll.store@X 的 X 同一套，不必對照平台單位）。 */
var PAY_BANK_FIELDS_ = ['bank_code', 'bank_name', 'branch', 'acct_name', 'acct_no'];
var PAY_BANK_LOG_SHEET_ = 'payroll_bank_log';
var PAY_BANK_LOG_COLS_ = ['ts', 'store', 'emp_id', 'name', 'operator', 'before_json', 'after_json'];
var PAY_NET_BONUS_KEYS_ = /^bonus_/;   // 主管 2026-12-09：其中獎金只算獎金分頁的業績／績效／專案（bonus_sales／bonus_perf／bonus_project）；全勤 attend_bonus 不算

function payBankStr_(v) { return v == null ? '' : String(v).trim(); }
function payBankBlank_(v) { return payBankStr_(v) === ''; }
function payBankCmp_(a, b) { return a === b ? 0 : (a < b ? -1 : 1); }
/** 主檔列拿掉 bank_json（複本，不動讀取快取裡的物件） */
function payBankOmit_(r) {
  const o = {};
  Object.keys(r).forEach(function (k) { if (k !== 'bank_json') o[k] = r[k]; });
  return o;
}
/** 主檔 bank_json 格 → { bank:{五欄}|null, bad:true|undefined }。空白＝沒有帳戶；看不懂＝bad（畫面標「帳戶資料壞了」）。 */
function payBankParse_(v) {
  const s = payBankStr_(v);
  if (!s) return { bank: null };
  let o = null;
  try { o = JSON.parse(s); } catch (e) { o = null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { bank: null, bad: true };
  const b = {};
  PAY_BANK_FIELDS_.forEach(function (k) { b[k] = payBankStr_(o[k]); });
  return b.acct_no ? { bank: b } : { bank: null, bad: true };
}
/** 帳號遮中段：數字留前 3 後 4（7 碼以下只留後 3） */
function payBankMask_(no) {
  const d = String(no == null ? '' : no).replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.length <= 7) return '•••' + d.slice(-3);
  return d.slice(0, 3) + new Array(d.length - 6).join('•') + d.slice(-4);
}
function payBankMaskedView_(b) {
  if (!b) return null;
  return { bank_code: b.bank_code, bank_name: b.bank_name, branch: b.branch, acct_name: b.acct_name, acct_mask: payBankMask_(b.acct_no) };
}
function payBankText_(b) { return b ? [b.bank_code, b.bank_name, b.branch, payBankMask_(b.acct_no)].filter(Boolean).join(' ') : '（沒有帳戶）'; }
/** 送來的帳戶 → { bank } ｜ { clear:true } ｜ { err }（規則同管理系統廠商帳戶 checkVendor，另外帳號、銀行代碼必填）。 */
function payBankClean_(x) {
  if (x === null) return { clear: true };
  if (!x || typeof x !== 'object' || Array.isArray(x)) return { err: '帳戶格式不對' };
  const b = {};
  for (let i = 0; i < PAY_BANK_FIELDS_.length; i++) {
    const v = x[PAY_BANK_FIELDS_[i]];
    if (v != null && typeof v !== 'string' && typeof v !== 'number') return { err: '帳戶格式不對' };
    b[PAY_BANK_FIELDS_[i]] = payBankStr_(v);
  }
  b.acct_no = b.acct_no.replace(/\s+/g, '');
  if (PAY_BANK_FIELDS_.every(function (k) { return !b[k]; })) return { clear: true };
  if (!/^\d{3}$/.test(b.bank_code)) return { err: '銀行代碼要是 3 位數字' };
  if (b.bank_name.length > 30) return { err: '銀行名稱最多 30 字' };
  if (b.branch.length > 30) return { err: '分行最多 30 字' };
  if (b.acct_name.length > 60) return { err: '戶名最多 60 字' };
  const digits = b.acct_no.replace(/-/g, '');
  if (!/^[0-9-]+$/.test(b.acct_no) || digits.length < 6 || digits.length > 16 || /^-|-$|--/.test(b.acct_no)) return { err: '帳號只能是 6～16 位數字（可用 - 分段）' };
  return { bank: b };
}
function payBankJson_(b) {
  if (!b) return '';
  const o = {};
  PAY_BANK_FIELDS_.forEach(function (k) { o[k] = b[k]; });
  return JSON.stringify(o);
}

/** payroll_master_set 寫回前（鎖內）：本店要整批換掉的那些舊列（cur 裡 store＝st）照工號把 bank_json 帶到送來的列，送來的 bank_json 一律丟掉。
 *  同店同工號舊列兩列以上、或送來的列有兩列同工號，而且舊列有帳戶 → 對不準，丟 master_dup_emp（呼叫端回錯、一格不寫）。
 *  以工號為鍵的表一律 Object.create(null)（Codex 12/09 擋項 2：工號 constructor／__proto__ 不能撞到物件內建屬性）。 */
function payBankKeep_(cur, mine, st) {
  const old = Object.create(null);
  (cur || []).forEach(function (r) {
    if (!r || payStore(r.store) !== st) return;
    const k = payBankStr_(r.emp_id);
    (old[k] = old[k] || []).push(r);
  });
  const seen = Object.create(null);
  (mine || []).forEach(function (m) {
    if (!m || typeof m !== 'object') return;
    delete m.bank_json;
    const k = payBankStr_(m.emp_id);
    seen[k] = (seen[k] || 0) + 1;
  });
  const bad = [];
  Object.keys(seen).forEach(function (k) {
    const os = old[k] || [];
    if ((os.length > 1 || seen[k] > 1) && os.some(function (r) { return !payBankBlank_(r.bank_json); })) bad.push(k);
  });
  if (bad.length) {
    const e = new Error('同一家店有重複的員工編號，這幾位的匯款帳戶對不準是哪一列，這次沒有儲存（請重新載入員工設定、刪掉重複的那一列再存）：' + bad.join('、'));
    e.pay_code = 'master_dup_emp';
    throw e;
  }
  (mine || []).forEach(function (m) {
    if (!m || typeof m !== 'object') return;
    const os = old[payBankStr_(m.emp_id)] || [];
    if (os.length === 1 && Object.prototype.hasOwnProperty.call(os[0], 'bank_json')) m.bank_json = os[0].bank_json;
  });
}

/** 有門市範圍時的允許清單（payScopeNorm_ 過的代碼陣列）；null＝不限 */
function payNetScope_(body) {
  const sc = payScopeOf_(body);
  return Array.isArray(sc) ? sc : null;
}
function payNetStatus_(rows) {
  if (!rows.length) return 'none';
  const nf = rows.filter(function (r) { return String(r.status) === 'final'; }).length;
  return nf === rows.length ? 'final' : (nf ? 'mixed' : 'draft');
}

/** payroll_net_list {ym, store?}：已鎖定店月的每人實付（純讀取）。
 *  回 { ok, ym, stores:[{store,name,dzy_node,status,people,total}], rows:[{store,emp_id,name,is_full_time,net,bonus,bonus_items,left,bank,bank_bad}] }。
 *  stores 列出負責範圍內每家店這個月的狀態（草稿／沒資料只回狀態，不回任何金額）；rows 只有 final 的店、實付四捨五入不是 0 的人（負數照列）。 */
function handlePayrollNetList(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String((body && body.ym) || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return { ok: false, error: 'bad_ym' };
  const allow = payNetScope_(body);
  const one = payBankStr_(body.store) ? payScopeNorm_(body.store) : '';
  const okSt = function (c) { return (!allow || allow.indexOf(c) >= 0) && (!one || c === one); };
  const runBy = Object.create(null);
  payRead('run').forEach(function (r) {
    if (String(r.ym) !== ym) return;
    const c = payScopeNorm_(r.store);
    (runBy[c] = runBy[c] || []).push(r);
  });
  const meta = Object.create(null), order = [];
  payRead('store').forEach(function (s) {
    const c = payScopeNorm_(s.code);
    if (meta[c]) return;
    meta[c] = { name: payBankStr_(s.name), dzy_node: payBankStr_(s.dzy_node), sort: Number(s.sort) || 0, active: String(s.active).toLowerCase() !== 'false' };
    order.push(c);
  });
  Object.keys(runBy).forEach(function (c) { if (!meta[c]) { meta[c] = { name: '', dzy_node: '', sort: 9999, active: true }; order.push(c); } });
  const codes = order.filter(function (c) { return okSt(c) && (meta[c].active || runBy[c]); })
    .sort(function (a, b) { return (meta[a].sort - meta[b].sort) || payBankCmp_(a, b); });
  const anyFinal = codes.some(function (c) { return payNetStatus_(runBy[c] || []) === 'final'; });
  const itemsBy = Object.create(null), masterBy = Object.create(null);
  if (anyFinal) {
    payRead('item').forEach(function (i) {
      if (String(i.ym) !== ym || String(i.item_type) !== 'earning' || !PAY_NET_BONUS_KEYS_.test(String(i.item_key))) return;
      const k = payScopeNorm_(i.store) + '|' + payBankStr_(i.emp_id);
      (itemsBy[k] = itemsBy[k] || []).push({ label: String(i.item_label == null ? '' : i.item_label), amount: Number(i.amount) || 0 });
    });
    payRead('master').forEach(function (m) {
      const k = payScopeNorm_(m.store) + '|' + payBankStr_(m.emp_id);
      (masterBy[k] = masterBy[k] || []).push(m);
    });
  }
  const rows = [];
  const stores = codes.map(function (c) {
    const rs = runBy[c] || [], status = payNetStatus_(rs);
    const out = { store: c, name: meta[c].name || c, dzy_node: meta[c].dzy_node, status: status };
    if (status !== 'final') return out;
    let people = 0, total = 0;
    rs.slice().sort(function (a, b) { return payBankCmp_(payBankStr_(a.emp_id), payBankStr_(b.emp_id)); }).forEach(function (r) {
      const raw = Number(r.net);
      const net = (isFinite(raw) && payBankStr_(r.net) !== '') ? Math.round(raw) : null;
      if (net === 0) return;   // 定案 6：實付 0 不列
      const id = payBankStr_(r.emp_id), k = c + '|' + id;
      const ms = masterBy[k] || [];
      let bk = { bank: null };
      if (ms.length === 1) bk = payBankParse_(ms[0].bank_json);
      else if (ms.length > 1 && ms.some(function (m) { return !payBankBlank_(m.bank_json); })) bk = { bank: null, bad: true };   // 同店同工號兩列：對不準就不給帳戶
      const bi = itemsBy[k] || [];
      const lv = ms.length === 1 ? payDateStr(ms[0].leave_date) : '';
      const row = { store: c, emp_id: id, name: String(r.name == null ? '' : r.name),
        is_full_time: String(r.is_full_time).toLowerCase() === 'true' || r.is_full_time === true,
        net: net, bonus: Math.round(bi.reduce(function (t, x) { return t + x.amount; }, 0)), bonus_items: bi,
        left: !!lv && lv.slice(0, 7) === ym, bank: payBankMaskedView_(bk.bank) };
      if (net === null) row.net_bad = true;
      if (bk.bad) row.bank_bad = true;
      rows.push(row);
      people++;
      if (net !== null) total += net;
    });
    out.people = people;
    out.total = total;
    return out;
  });
  return { ok: true, ym: ym, stores: stores, rows: rows };
}

/** payroll_bank_reveal {ym, store}：某店某月（已鎖定）名單上每人的帳號全碼。每次記一筆操作紀錄（記不進去就不給）。 */
function handlePayrollBankReveal(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ym = String((body && body.ym) || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return { ok: false, error: 'bad_ym' };
  if (!payBankStr_(body.store)) return { ok: false, error: 'store_required' };
  const st = payStore(payBankStr_(body.store)), c = payScopeNorm_(st);
  const list = handlePayrollNetList({ admin_key: body.admin_key, ym: ym, store: c });
  if (!list.ok) return list;
  const sInfo = list.stores.filter(function (s) { return s.store === c; })[0];
  if (!sInfo || sInfo.status !== 'final') return { ok: false, error: 'not_final', message: ym + ' 這家店還沒鎖定，沒有匯款名單' };
  const masterBy = Object.create(null);
  payRead('master').forEach(function (m) {
    if (payScopeNorm_(m.store) !== c) return;
    const k = payBankStr_(m.emp_id);
    (masterBy[k] = masterBy[k] || []).push(m);
  });
  const accts = Object.create(null);
  let n = 0;
  list.rows.forEach(function (r) {
    const ms = masterBy[r.emp_id] || [];
    const b = ms.length === 1 ? payBankParse_(ms[0].bank_json).bank : null;
    if (b) { accts[r.emp_id] = { acct_no: b.acct_no }; n++; }
  });
  if (!payWriteLocked_(['audit'], function () {
    payAppend('audit', [{ ts: nowTaipeiIso(), ym: ym, action: 'bank_reveal', operator: String(body.operator || 'admin'),
                          reason: '匯款清單看帳號全碼：' + n + ' 人', store: st }]);
  })) return PAY_BUSY_;
  return { ok: true, ym: ym, store: c, accts: accts };
}

/** 匯款帳戶修改紀錄分頁（第一次寫才建）。create=false 時沒有就回 null。 */
function payBankLogSheet_(create) {
  const ss = getSS();
  let sh = ss.getSheetByName(PAY_BANK_LOG_SHEET_);
  if (!sh && create) {
    sh = ss.insertSheet(PAY_BANK_LOG_SHEET_);
    sh.getRange(1, 1, 1, PAY_BANK_LOG_COLS_.length).setValues([PAY_BANK_LOG_COLS_]);
  }
  return sh || null;
}
function payBankLogRows_() {
  const sh = payBankLogSheet_(false);
  if (!sh) return [];
  return readSheetAsObjects(sh).rows.map(stripRowIndex).filter(function (l) { return !payBankBlank_(l.emp_id); });   // 倒回時清空的列不算
}
/** 追加一筆帳戶修改紀錄；回 undo()（把剛寫的那一列清空——後面的操作紀錄寫不進去、主檔倒回時，修改紀錄也一起倒回，Codex 12/09）。 */
function payBankLogAppend_(row) {
  const sh = payBankLogSheet_(true);
  const r0 = sh.getLastRow() + 1;
  const rg = sh.getRange(r0, 1, 1, PAY_BANK_LOG_COLS_.length);
  if (typeof rg.setNumberFormat === 'function') rg.setNumberFormat('@');   // 工號 0007、帳號前導零不被轉成數字
  rg.setValues([PAY_BANK_LOG_COLS_.map(function (k) { return row[k] == null ? '' : payCellSafe_(String(row[k])); })]);
  payFlush_();
  return function undo() {
    sh.getRange(r0, 1, 1, PAY_BANK_LOG_COLS_.length).setValues([PAY_BANK_LOG_COLS_.map(function () { return ''; })]);
    payFlush_();
  };
}

/** 帳戶版本（給 payroll_bank_set 的樂觀鎖）：遮好的帳戶＋這位同仁最後一筆修改紀錄的時間＋修改紀錄筆數。
 *  筆數：同一秒內兩次只改遮掉的中段時，遮碼與時間都一樣，靠筆數分辨（Codex 12/09）。
 *  不含全碼、也不含全碼的雜湊（中段只有幾碼，雜湊可以被猜回來）。 */
function payBankRev_(p, last) {
  return (p.bad ? 'bad' : JSON.stringify(payBankMaskedView_(p.bank))) + '|' + String(last ? last.ts : '') + '|' + String(last ? last.n : 0);
}
/** 本店每位同仁的帳戶修改紀錄：{ emp_id: { ts:最後一筆的時間, n:筆數 } } */
function payBankLastTs_(c) {
  const out = Object.create(null);
  payBankLogRows_().forEach(function (l) {
    if (payScopeNorm_(l.store) !== c) return;
    const k = payBankStr_(l.emp_id), o = out[k] || (out[k] = { ts: '', n: 0 });
    o.ts = String(l.ts == null ? '' : l.ts); o.n++;
  });
  return out;
}

/** payroll_bank_get {store}：本店主檔每位同仁的匯款帳戶（**只給遮中段**，給薪資頁員工設定顯示用）＋版本 rev＋最近 5 筆修改紀錄（遮中段）。純讀取。
 *  全碼只能經 payroll_bank_reveal（每次留操作紀錄）；這支任何情況都不回全碼（驗收 2026-12-09）。 */
function handlePayrollBankGet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const st = payStore(body.store), c = payScopeNorm_(st);
  const logBy = Object.create(null), last = Object.create(null);
  payBankLogRows_().forEach(function (l) {
    if (payScopeNorm_(l.store) !== c) return;
    const k = payBankStr_(l.emp_id), ts = String(l.ts == null ? '' : l.ts), o = last[k] || (last[k] = { ts: '', n: 0 });
    o.ts = ts; o.n++;
    (logBy[k] = logBy[k] || []).push({ ts: ts, operator: String(l.operator == null ? '' : l.operator),
      before: payBankText_(payBankParse_(l.before_json).bank), after: payBankText_(payBankParse_(l.after_json).bank) });
  });
  const rows = payRead('master').filter(function (m) { return payScopeNorm_(m.store) === c; }).map(function (m) {
    const p = payBankParse_(m.bank_json), id = payBankStr_(m.emp_id);
    const o = { emp_id: id, name: String(m.name == null ? '' : m.name), bank: payBankMaskedView_(p.bank), rev: payBankRev_(p, last[id]),
                log: (logBy[id] || []).slice(-5).reverse() };
    if (p.bad) o.bank_bad = true;
    return o;
  });
  return { ok: true, store: st, rows: rows };
}

/** payroll_bank_set {store, emp_id, bank:{bank_code,bank_name,branch,acct_name,acct_no}|null, rev}
 *  rev＝payroll_bank_get 給的版本：跟現在不同＝別人剛改過，回 conflict 不存。
 *  bank.acct_no 空白、其他欄有填＝帳號沿用現在的（畫面看不到全碼，不改帳號時留空）；沒有舊帳號就要填。bank null 或五欄全空＝刪掉帳戶。
 *  寫主檔（鎖內重讀、只寫這一列的 bank_json 那一格，payBankCellPut_）→ 記 payroll_bank_log（改前改後原值）＋操作紀錄（遮中段）；
 *  紀錄寫不進去就把主檔那一格與已寫的修改紀錄都倒回去。回應只給遮中段。 */
/** 鎖內讀主檔原樣（不經讀取快取，跟 readSheetAsObjects 同樣照表頭名字對欄）：[{ row:試算表列號（表頭是第 1 列）, m:該列物件 }] */
function payBankMasterRows_(sh) {
  const vals = sh.getDataRange().getValues();
  const hdr = vals[0] || [], out = [];
  for (let i = 1; i < vals.length; i++) {
    const m = {};
    hdr.forEach(function (h, j) { m[h] = vals[i][j]; });
    out.push({ row: i + 1, m: m });
  }
  return out;
}
/** 只寫主檔第 row 列的 bank_json 那一格（Codex 12/09 擋項 1）：不整張寫回，別列（別人、別店）的格子與公式一格都不碰。
 *  欄位照表頭名字找（payLateColInfo_，跟 payReplaceAll 的後加欄同一套：表頭重複、那欄有公式、要新增的位置已有東西 → 丟 master_col_conflict，一格都沒寫）；
 *  表頭還沒有 bank_json 就先寫表頭（位置同 payReplaceAll 會建的位置）。回 undo()：倒回這一格與這次新建的表頭。 */
function payBankCellPut_(sh, row, want) {
  const late = PAY_LATE_COLS_.master;
  const baseN = PAY_SHEETS.master.filter(function (c) { return late.indexOf(c) < 0; }).length;
  const info = payLateColInfo_(sh, 'bank_json', baseN);
  if (info.err) throw payLateErr_(info);
  const label = PAY_SHEET_NAME.master || 'master', inv = function () { payInvalidate('master'); };
  payEnsureCols_(sh, info.col);
  const undos = [];
  try {
    if (!info.exists) undos.push(paySafePut_(sh, 1, 1, 1, [['bank_json']], sh.getRange(1, info.col, 1, 1).getValues(), label, inv, info.col));
    undos.push(paySafePut_(sh, row, 1, 1, [[payCellSafe_(want)]], sh.getRange(row, info.col, 1, 1).getValues(), label, inv, info.col));
  } catch (err) {
    for (let i = undos.length - 1; i >= 0; i--) { try { undos[i](); } catch (e2) { /* 已在 paySafePut_ 的訊息裡 */ } }
    throw err;
  }
  inv();
  return function undo() { for (let i = undos.length - 1; i >= 0; i--) undos[i](); };
}
function handlePayrollBankSet(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const id = payBankStr_(body.emp_id);
  if (!PAY_EMP_ID_RE_.test(id)) return PAY_BAD_EMP_ID_;
  const st = payStore(body.store), c = payScopeNorm_(st);
  if (typeof body.rev !== 'string') return { ok: false, error: 'bad_request', message: '缺少帳戶版本，請重新整理再改' };
  const x = body.bank;
  if (x !== null && (!x || typeof x !== 'object' || Array.isArray(x))) return { ok: false, error: 'bad_bank', message: '帳戶格式不對' };
  const keepNo = x !== null && payBankBlank_(x.acct_no) && PAY_BANK_FIELDS_.some(function (k) { return k !== 'acct_no' && !payBankBlank_(x[k]); });
  let res = null;
  try {
    if (!payWriteLocked_(['master', 'audit'], function () {
      const msh = paySheet('master');
      const hit = payBankMasterRows_(msh).filter(function (x) { return payScopeNorm_(x.m.store) === c && payBankStr_(x.m.emp_id) === id; });
      if (!hit.length) { res = { ok: false, error: 'not_found', message: '本店薪資主檔找不到編號 ' + id }; return; }
      if (hit.length > 1) { res = { ok: false, error: 'master_dup_emp', cells: [id], message: '本店薪資主檔有兩列都是編號 ' + id + '，請先刪掉重複的那一列再設定帳戶' }; return; }
      const m = hit[0].m, old = payBankParse_(m.bank_json);
      if (!old.bad && payBankRev_(old, payBankLastTs_(c)[id]) !== body.rev) { res = { ok: false, error: 'conflict', message: '這位同仁的帳戶剛被別人改過，請重新整理再改' }; return; }
      let send = x;
      if (keepNo) {
        if (!old.bank) { res = { ok: false, error: 'bad_bank', message: '請填帳號（這位同仁還沒有帳號可以沿用）' }; return; }
        send = {};
        PAY_BANK_FIELDS_.forEach(function (k) { send[k] = x[k]; });
        send.acct_no = old.bank.acct_no;
      }
      const cl = payBankClean_(send);
      if (cl.err) { res = { ok: false, error: 'bad_bank', message: cl.err }; return; }
      const want = cl.clear ? '' : payBankJson_(cl.bank);
      const oldJ = old.bank ? payBankJson_(old.bank) : '';
      if (!old.bad && oldJ === want) { res = { ok: true, unchanged: true, bank: payBankMaskedView_(cl.bank || null) }; return; }
      const before = payBankStr_(m.bank_json);
      const undo = payBankCellPut_(msh, hit[0].row, want);
      let undoLog = null;
      try {
        const now = nowTaipeiIso(), op = String(body.operator || 'admin'), nm = String(m.name == null ? '' : m.name);
        undoLog = payBankLogAppend_({ ts: now, store: st, emp_id: id, name: nm, operator: op, before_json: before, after_json: want });
        payAppend('audit', [{ ts: now, ym: '', action: 'bank_set', operator: op, store: st,
          reason: '匯款帳戶 ' + id + ' ' + nm + '：' + (old.bad ? '（格式壞了）' : payBankText_(old.bank)) + ' → ' + payBankText_(cl.bank || null) }]);
      } catch (err) {
        if (undoLog) { try { undoLog(); } catch (e2) { try { console.error('帳戶修改紀錄倒回失敗：' + e2); } catch (e3) {} } }
        undo();
        throw err;
      }
      res = { ok: true, bank: payBankMaskedView_(cl.bank || null) };
    })) return PAY_BUSY_;
  } catch (err) {
    if (err && err.pay_code) return { ok: false, error: err.pay_code, message: String(err.message || err) };
    throw err;
  }
  return res;
}
/* ═══════════════════ 匯款清單「薪資」分頁 END ═══════════════════ */

/* ═══════════════════ 門市範圍（body.scope）守門與回應裁切 ═══════════════════
 * 管理系統（平台）負責門市權限，經 Mac mini 代轉時每個薪資請求都帶 body.scope：
 *   沒有欄位／'*' → 不限制（舊路與系統管理者）；字串陣列 → 只能碰名單內的門市；其他形狀 → scope_bad。
 * 只守門與裁切，不改任何計算。比較前門市代碼一律 trim＋大寫（payStore 再補預設店）。 */
const PAY_SCOPE_ADMIN_ONLY = ['payroll_group', 'payroll_store_set', 'payroll_holiday_sync', 'payroll_get',
                              'payroll_shadow_export',   // 薪資影子唯讀匯出：全部門市、全部同仁，只給總管理金鑰（2026-11-22 P4-1）
                              'payroll_comp_check', 'payroll_comp_trigger_setup', 'payroll_comp_period',   // 補休檢查看全部門市（2026-11-01）
                              'payroll_rest_check', 'payroll_rest_trigger_setup',   // 超時檢查看全部門市（2026-11-01）
                              'payroll_ot_preview', 'payroll_ot_month_sync',
                              'payroll_holiday_publish', 'payroll_holiday_own_list', 'payroll_holiday_pt_own',   // 節日表由營運系統發布（2026-11-24）：集團功能，帶門市範圍一律擋
                              'payroll_migrate_store', 'payroll_item_upsert', 'payroll_leave_span_set'];   // 這三個沒有逐列比對門市，只給全權管理者（2026-11-10 資安審計）   // 加班費新舊並列試算（2026-11-06）只給總管理

function payScopeNorm_(v) { return payStore(String(v == null ? '' : v).trim()).toUpperCase(); }

/** 回 null（沒欄位）｜'*'｜正規化後的門市陣列｜'BAD' */
function payScopeOf_(body) {
  if (!body || typeof body !== 'object' || body.scope === undefined) return null;
  const s = body.scope;
  if (s === '*') return '*';
  if (!Array.isArray(s)) return 'BAD';
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (typeof s[i] !== 'string' || !s[i].trim()) return 'BAD';
    out.push(payScopeNorm_(s[i]));
  }
  return out;
}

function payScopeDeny_(detail, empIds) {
  const r = { ok: false, error: 'scope_forbidden', detail: detail };
  if (empIds) r.emp_ids = empIds;
  return r;
}

/** 請求端守門：通過回 null，否則回要直接回給呼叫端的錯誤物件 */
function payScopeGuard_(action, body) {
  const sc = payScopeOf_(body);
  if (sc === 'BAD') return { ok: false, error: 'scope_bad', detail: 'scope 必須是 * 或門市代碼陣列' };
  if (sc === null || sc === '*') return null;
  if (PAY_SCOPE_ADMIN_ONLY.indexOf(action) >= 0) return payScopeDeny_('集團功能，限系統管理者');
  /* 從打卡名冊建立：會把整個打卡名冊（共用打卡表時含別店的人）寫進主檔，不經 emp_out_of_scope 檢查 → 限系統管理者（fix2-3） */
  if (action === 'payroll_bootstrap') return payScopeDeny_('admin_only');
  if (action === 'payroll_store_get') return null;
  if (action === 'payroll_net_list' && !String(body.store == null ? '' : body.store).trim()) return null;   // 匯款清單薪資（2026-12-09）：沒帶門市＝handler 只回負責門市（payNetScope_）
  const st = payScopeNorm_(body.store);
  const inL = function (s) { return sc.indexOf(s) >= 0; };
  /* 操作紀錄（唯讀）：沒帶 store＝由 handler 只留負責門市的列；帶了就要在負責範圍內 */
  if (action === 'payroll_audit_get') return String(body.store == null ? '' : body.store).trim() && !inL(st) ? payScopeDeny_('門市 ' + st + ' 不在負責範圍') : null;
  if (action === 'payroll_master_get' && sc.length === 0) return null;   // 空名單：回空殼（見 trim）
  if (action === 'payroll_config_set' && !String(body.store || '').trim()) return payScopeDeny_('集團預設參數限系統管理者');
  if (action === 'payroll_leave_type_set' && !String(body.store || '').trim()) return payScopeDeny_('集團共用假別限系統管理者');
  if (!inL(st)) return payScopeDeny_('門市 ' + st + ' 不在負責範圍');
  if (action === 'payroll_master_set') {
    const rows = Array.isArray(body.master) ? body.master : [];
    for (let i = 0; i < rows.length; i++) {
      const to = payScopeNorm_((rows[i] && rows[i].store) || st);
      if (!inL(to)) return payScopeDeny_('不能把人員移到負責範圍外的門市 ' + to);
    }
    /* 新加進本店主檔的編號，若已出現在範圍外門市的主檔或工時 → 擋（final review I2：
       特休／假別統計以 emp_id 跨店讀工時，借別店員工的編號建檔就能動到別店的人）。本店主檔原有的人照常。 */
    const here = {}, foreign = {};
    payRead('master').forEach(function (m) {
      const k = payScopeId_(m && m.emp_id), s = payScopeNorm_(m && m.store);
      if (s === st) here[k] = true; else if (!inL(s)) foreign[k] = true;
    });
    let inp = [];
    try { inp = payRead('input'); } catch (err) { inp = []; }
    inp.forEach(function (r) { if (!inL(payScopeNorm_(r && r.store))) foreign[payScopeId_(r && r.emp_id)] = true; });
    for (let j = 0; j < rows.length; j++) {
      const k = payScopeId_(rows[j] && rows[j].emp_id);
      if (k && !here[k] && foreign[k]) return payScopeDeny_('emp_out_of_scope', [k]);
    }
  }
  /* 工時／假別事件日／獎金：每個 emp_id 都要在負責門市的主檔裡（final review I2；獎金 fix2-4）。
     前端 saveAtt 有範圍時只送本店主檔的人（工時表裡也有只打卡、未建主檔的編號）。
     獎金 bonuses:[{emp_id,amount,...}]：金額 0 的列 handler 會略過，但這裡照樣檢查（每個非空 emp_id）。 */
  /* 打卡對照寫入（2026-11-05，spec §7-7）：每一列的 pay_store 都要在負責門市內 */
  if (action === 'payroll_xmap_set') {
    const xr = Array.isArray(body.rows) ? body.rows : [];
    for (let i = 0; i < xr.length; i++) {
      const ps = payXsupCode_(xr[i] && xr[i].pay_store), as = payXsupCode_(xr[i] && xr[i].acct_store);
      if (!inL(ps) && !inL(as)) return payScopeDeny_('打卡對照的門市 ' + (ps || '（空白）') + '／' + (as || '（空白）') + ' 不在負責範圍');
    }
  }
  if (action === 'payroll_input_set' || action === 'payroll_leave_event_set' || action === 'payroll_bonus_set' || action === 'payroll_support_decide' || action === 'payroll_hol_emp_set' || action === 'payroll_bank_set') {
    const listOf = function (arr) { return (Array.isArray(arr) ? arr : []).map(function (r) { return r && r.emp_id; }); };
    const ids = action === 'payroll_input_set'
      ? Object.keys(body.inputs && typeof body.inputs === 'object' ? body.inputs : {})
      : (action === 'payroll_support_decide' || action === 'payroll_bank_set') ? [body.emp_id]
      : action === 'payroll_hol_emp_set' ? (Array.isArray(body.emp_ids) ? body.emp_ids : [])
      : listOf(action === 'payroll_bonus_set' ? body.bonuses : body.events);
    const own = {};
    payRead('master').forEach(function (m) { if (inL(payScopeNorm_(m && m.store))) own[payScopeId_(m && m.emp_id)] = true; });
    const bad = [];
    ids.forEach(function (id) { const k = payScopeId_(id); if (k && !own[k] && bad.indexOf(k) < 0) bad.push(k); });
    if (bad.length) return payScopeDeny_('emp_out_of_scope', bad);
  }
  return null;
}

function payScopeId_(v) { return String(v == null ? '' : v).trim(); }

/** 回應端裁切：scope 為陣列時，stores 只留名單內且去掉 clock_ss_id；master_get 一律多回 scope */
function payScopeTrim_(action, body, res) {
  if (!res || typeof res !== 'object') return res;
  const sc = payScopeOf_(body);
  if (action === 'payroll_master_get' && res.ok) res.scope = (Array.isArray(sc) ? sc : '*');
  if (!Array.isArray(sc)) return res;
  if (action === 'payroll_xmap_get' && res.ok && Array.isArray(res.rows)) {
    res.rows = res.rows.filter(function (r) { return sc.indexOf(payXsupCode_(r && r.pay_store)) >= 0 || sc.indexOf(payXsupCode_(r && r.acct_store)) >= 0; });
  }
  if (['payroll_master_get', 'payroll_month', 'payroll_store_get'].indexOf(action) >= 0 && Array.isArray(res.stores)) {
    res.stores = res.stores.filter(function (s) { return sc.indexOf(payScopeNorm_(s && s.code)) >= 0; })
      .map(function (s) { const c = {}; Object.keys(s).forEach(function (k) { if (k !== 'clock_ss_id') c[k] = s[k]; }); return c; });
  }
  return res;
}

/** 就地把每個 handler 包成 guard → 原 handler → trim（Code.gs 於請求時才複製 PAYROLL_HANDLERS，所以就地包有效） */
function payScopeWrap_(handlers) {
  Object.keys(handlers).forEach(function (action) {
    const orig = handlers[action];
    handlers[action] = function (body) {
      /* 帶 scope 的請求先驗管理金鑰再守門（fix2-1）：守門會讀主檔／工時、回 emp_ids，
         不先驗金鑰的話，沒金鑰的人能拿 scope_forbidden／emp_out_of_scope 探出員工編號。 */
      if (body && typeof body === 'object' && body.scope !== undefined && !checkAdmin(body)) return { ok: false, error: 'unauthorized' };
      const deny = payScopeGuard_(action, body);
      if (deny) return deny;
      /* 有範圍時 store 先正規化（trim＋大寫）再交給 handler（final review I3）：
         守門比的是正規化後的代碼，handler 不正規化，' cf ' 會寫成另一家「店」。'*'／沒欄位不動。 */
      if (Array.isArray(payScopeOf_(body)) && action !== 'payroll_audit_get' && !(action === 'payroll_net_list' && !String(body.store == null ? '' : body.store).trim())) {   // 匯款清單薪資（2026-12-09）沒帶門市＝負責的全部門市，同樣不補預設店   // 操作紀錄的 store 可以空白（＝負責的全部門市），不能被補成預設店
        body.store = payScopeNorm_(body.store);
        if (action === 'payroll_master_set' && Array.isArray(body.master)) {
          body.master.forEach(function (m) { if (m && String(m.store == null ? '' : m.store).trim()) m.store = payScopeNorm_(m.store); });
        }
      }
      if (action === 'payroll_master_get') {
        const sc = payScopeOf_(body);
        if (Array.isArray(sc) && sc.length === 0) {
          if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
          return { ok: true, stores: [], master: [], config: {}, scope: [] };
        }
      }
      return payScopeTrim_(action, body, orig(body));
    };
  });
}

const PAYROLL_HANDLERS = {
  payroll_setup:        handlePayrollSetup,
  payroll_bootstrap:    handlePayrollBootstrap,
  payroll_master_get:   handlePayrollMasterGet,
  payroll_master_set:   handlePayrollMasterSet,
  payroll_config_set:   handlePayrollConfigSet,
  payroll_holiday_set:  handlePayrollHolidaySet,
  payroll_hol_emp_set:  handlePayrollHolEmpSet,   // 選舉假名單（2026-11-22）；讀取併在 payroll_master_get 的 hol_emp
  payroll_gov_holidays: handlePayrollGovHolidays,
  payroll_holiday_sync: handlePayrollHolidaySync,
  payroll_holiday_publish:  handlePayrollHolidayPublish,   // 營運系統推送節日表（服務金鑰 PAY_HOL_SVC_KEY，2026-11-24）
  payroll_holiday_own_list: handlePayrollHolidayOwnList,   // 現有本店專屬紅字天數列（唯讀，2026-11-24）
  payroll_holiday_pt_own:   handlePayrollHolidayPtOwn,     // 計時國定假日照門市另設表給班表（唯讀，金鑰同推送 PAY_HOL_SVC_KEY，2026-11-28）
  payroll_inputs:      handlePayrollInputs,
  payroll_input_set:    handlePayrollInputSet,
  payroll_month:        handlePayrollMonth,
  payroll_status:       handlePayrollStatus,   // 月結狀態唯讀查詢（鎖定逾時後確認用，2026-11-22 待辦 10）
  payroll_shadow_export: handlePayrollShadowExport,   // 薪資影子唯讀匯出給 Mac mini（2026-11-22 P4-1，只限總管理金鑰）
  payroll_calc:         handlePayrollCalc,
  payroll_ot_month_sync: handlePayrollOtMonthSync,   // 月加班 36／46 小時同步到各店（4-15，只給總管理）
  payroll_ot_preview:   handlePayrollOtPreview,   // 加班費新舊算法唯讀並列（2026-11-06）
  payroll_get:          handlePayrollGet,
  payroll_item_upsert:  handlePayrollItemUpsert,
  payroll_finalize:     handlePayrollFinalize,
  my_payslip:           handleMyPayslip,
  payroll_punch:        handlePayrollPunch,
  payroll_attendance_export: handlePayrollAttendanceExport,
  payroll_attach_get: handlePayrollAttachGet,
  payroll_audit_get:    handlePayrollAuditGet,
  payroll_store_get:    handlePayrollStoreGet,
  payroll_store_set:    handlePayrollStoreSet,
  payroll_bonus_get:    handlePayrollBonusGet,
  payroll_bonus_set:    handlePayrollBonusSet,
  payroll_trend:        handlePayrollTrend,
  payroll_group:        handlePayrollGroup,
  payroll_migrate_store: handlePayrollMigrateStore,
  payroll_leave_event_get: handlePayrollLeaveEventGet,
  payroll_leave_event_set: handlePayrollLeaveEventSet,
  payroll_leave_type_get:  handlePayrollLeaveTypeGet,
  payroll_leave_type_set:  handlePayrollLeaveTypeSet,
  payroll_leave_span_get:  handlePayrollLeaveSpanGet,
  payroll_leave_span_set:  handlePayrollLeaveSpanSet,
  payroll_leave_options:   handlePayrollLeaveOptions,
  payroll_comp_check:      handlePayrollCompCheck,
  payroll_comp_period:     handlePayrollCompPeriod,   // 期間補休帳（班表截止前提醒，2026-11-14）
  payroll_comp_trigger_setup: handlePayrollCompTriggerSetup,
  payroll_rest_check:      handlePayrollRestCheck,
  payroll_rest_trigger_setup: handlePayrollRestTriggerSetup,
  payroll_annual_left:     handlePayrollAnnualLeft,
  payroll_annual_from:     handlePayrollAnnualFrom,   // 1113 紅燈 d3：到職滿六個月才能請特休
  payroll_xmap_set:        handlePayrollXmapSet,
  payroll_xmap_get:        handlePayrollXmapGet,
  payroll_support_decide:  handlePayrollSupportDecide,
  pnlPayroll:              handlePnlPayroll_,
  pnlLaborEstimate:        handlePnlLaborEstimate_,
  payroll_net_list:        handlePayrollNetList,      // 匯款清單薪資分頁（2026-12-09）：已鎖定月份每人實付，純讀取
  payroll_bank_get:        handlePayrollBankGet,      // 員工設定：本店同仁匯款帳戶＋最近修改紀錄，純讀取
  payroll_bank_set:        handlePayrollBankSet,      // 員工設定：改一位同仁的匯款帳戶（記 payroll_bank_log＋操作紀錄）
  payroll_bank_reveal:     handlePayrollBankReveal,   // 匯款清單薪資分頁：看某店某月帳號全碼（記操作紀錄）
};
payScopeWrap_(PAYROLL_HANDLERS);
payBrWrap_(PAYROLL_HANDLERS);   // 一次讀回多張（PAY_BATCH_READ，2026-12-06）：只包 payroll_month／calc／finalize／input_set（＋payroll_status 帶 batch_read 時附比對紀錄）；關＝直接呼叫原 handler
payTmWrap_(PAYROLL_HANDLERS);   // 分段計時（PAY_TIMING，2026-11-29）：只包 payroll_month／calc／finalize／input_set；沒開＝直接呼叫原 handler
payTmProbeWrap_(PAYROLL_HANDLERS);   // 請假選項計時（2026-12-12）：只包 payroll_leave_options，body.tm_probe===true 才量；沒帶＝直接呼叫原 handler
PAYROLL_HANDLERS.redo_lock_bypass_set = handlePayRedoBypassSet_;   // 緊急關閉「核定之後又核准的單」鎖月擋（2026-12-10；光復指令碼屬性滿 50 個，同 trip_cover_set 掛在包裝之後、自己驗金鑰與範圍）

// ---------- 損益系統唯讀端點（T14，mala-pnl-auto#15） ----------
// 給集團「通用門市自動損益系統」讀某門市當月人事成本（依穩定鍵）用。
// Eason 2026-09-25 選方案 C：按「鎖定本月」時，前端把算好的 costTotals()（穩定鍵版本，
// 見 payroll.html 的 costStable()）隨 payroll_finalize(lock:true) 一起送上來，後端只存
// 進新分頁 payroll_cost_snapshot，不重算——保證這支端點回的數字跟畫面上人事成本分類
// 逐項一致，不會有前後端各自算一次、口徑慢慢漂移的風險（口徑本身還在調整中，見
// mala-payroll skill「人事成本分類」那節 2026-09-03 已經改過三次）。
//
// ⚠ 快照**不含**：custom_add／custom_ded（自訂加薪／扣款，畫面上本來就獨立列、不計入
// 薪資費用，性質不定要人自己判斷科目歸屬）、宿舍收入（g.dorm，畫面上是「已從薪資費用
// 扣除，損益表勿重複計列」的參考區塊，不是損益表的正式科目）。損益系統這兩塊要用其他
// 管道手動取得，不要假設 pnlPayroll 的 total 已經包含它們——它本來就沒有，跟畫面上
// 「人事總成本」那個數字的定義完全一致（那個數字本身也不含這兩塊）。
//
// 請求（跟既有 payroll_* 動作同一種格式，doPost 把整包 body 原樣傳給 handler，
// 不是 {action, payload:{...}} 那種巢狀寫法）：
//   POST {action:'pnlPayroll', key, ym:'YYYY-MM', store}
//
// handlePnlPayroll_ 本身完全唯讀：不呼叫任何 setValue/setValues/appendRow/insertSheet/
// deleteRow/clear/DriveApp.create/PropertiesService...set.../LockService。CacheService 的
// get/put 只用來記金鑰錯誤次數，不是分頁寫入。讀快照走 pnlReadSnapshot_，直接
// getSheetByName、分頁不存在就回 null，不透過會在分頁不存在時 insertSheet 的 paySheet()。
// pnlSnapshotUpsert_／pnlSnapshotRemove_ 才是真正的寫入，只從 handlePayrollFinalize 的
// 鎖定/解鎖流程呼叫（Eason 核准「鎖定流程可以多一次對新分頁的寫入」），端點本身不會呼叫它們。
//
// 不含任何人名、員工編號、逐人金額：rows 全部是科目彙總，support 只到「門市」層級，
// 而且白名單化（見 pnlSanitizeSupport_）不信任前端傳來的鍵/型別。

/* 損益系統金鑰比對：型別/長度先擋，長度一致才逐字元 XOR 累加、比對到底（定時比較），
   避免用 === 在第一個不同字元就提早 return 洩漏時間差。連續失敗 20 次鎖 10 分鐘
   （CacheService，跟 checkAdmin 用的 ADMIN_KEY 是兩把完全不同的鑰匙、互不影響；
   2026-09-25 審查把門檻從 5 次調高到 20 次——這支端點給自動化系統定期輪詢用，
   5 次太容易被系統本身的重試/多門市輪詢誤觸發，20 次仍然能擋住真正的暴力猜測）。
   門檻剛好被跨過的那一刻（第 20 次失敗）記一筆 audit，之後在鎖定期間再打不重複記。
   回傳 null＝通過；否則回傳要放進 error 欄的字串代碼。
   endpoint（選填，T15 審查加）：只影響第 20 次失敗那筆 audit 的文字，讓稽核表看得出來是
   哪一支端點被打——pnlPayroll／pnlLaborEstimate 共用同一把 PNL_KEY、同一套失敗計數
   （CACHE_KEY 不變，鎖定狀態互相影響是刻意的：同一把鑰匙的暴力猜測不分是打哪一支端點），
   不傳＝沿用舊文字 'pnlPayroll'（既有呼叫路徑 handlePnlPayroll_ 沒有跟著這次一起改，
   行為與加這個參數之前完全相同）。 */
var PNL_KEY_MAX_FAILS = 20;
function checkPnlKey_(key, endpoint) {
  var cache = CacheService.getScriptCache();
  var CACHE_KEY = 'pnlkeyfail_payroll';
  var fails = Number(cache.get(CACHE_KEY) || 0);
  if (fails >= PNL_KEY_MAX_FAILS) return 'AUTH_LOCKED';

  var real = PropertiesService.getScriptProperties().getProperty('PNL_KEY');
  var match = false;
  if (real && typeof key === 'string' && key.length === real.length) {
    var diff = 0;
    for (var i = 0; i < real.length; i++) diff |= real.charCodeAt(i) ^ key.charCodeAt(i);
    match = diff === 0;
  }
  if (!match) {
    var next = fails + 1;
    cache.put(CACHE_KEY, String(next), 600);
    if (next >= PNL_KEY_MAX_FAILS) {
      try {
        payAppend('audit', [{ ts: nowTaipeiIso(), ym: '', action: 'pnl_key_locked',
                              operator: 'system', reason: (endpoint || 'pnlPayroll') + ' 金鑰連續失敗達 ' + PNL_KEY_MAX_FAILS + ' 次，鎖定 10 分鐘', store: '' }]);
      } catch (auditErr) { /* 記錄失敗也不能擋住原本的 AUTH 回應 */ }
    }
    return 'AUTH';
  }
  cache.remove(CACHE_KEY);
  return null;
}

/* support 白名單化（2026-09-25 審查要求）：不信任前端傳來的物件結構——只留字串鍵、
   限制鍵長與鍵數，每個值一律 payNum() 轉數字，擋住異常巨大或型別怪異的 payload
   把快照分頁弄壞（例如鍵是超長字串、值是巢狀物件、或想塞 __proto__ 這種鍵名）。 */
var PNL_SUPPORT_MAX_KEYS = 50;
var PNL_SUPPORT_MAX_KEY_LEN = 40;
function pnlSanitizeSupport_(support) {
  var out = {};
  if (!support || typeof support !== 'object') return out;
  var keys = Object.keys(support).filter(function (k) {
    return typeof k === 'string' && k.length > 0 && k.length <= PNL_SUPPORT_MAX_KEY_LEN &&
      k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
  }).slice(0, PNL_SUPPORT_MAX_KEYS);
  keys.forEach(function (k) { out[k] = payNum(support[k]); });
  return out;
}

/* 寫入：只從 handlePayrollFinalize 的鎖定流程呼叫。同 (ym, store) 覆寫（upsert），
   跟既有 handlePayrollLeaveEventSet 同一套「讀→濾掉同鍵→append→整表覆寫」手法。
   金額欄位一律 payNum() 防呆（前端理論上都是數字，但別假設）；support 先過
   pnlSanitizeSupport_ 白名單化，只到門市層級、不含姓名。 */
/* 快照一格的字數上限保護（r4）：Google 試算表一格最多 50,000 字；payReplaceAll 是「先清空整張、再寫」，
   寫入丟例外時整張 cost_snapshot（別的月份、別的店）已經被清掉。所以寫之前把 detail_json 縮到安全門檻內：
   先從尾端減逐筆支援明細（sup），還不夠再減逐人明細（emp）；門市彙總 sup_code 與各合計欄不動（損益照樣對），
   截過的在 detail 留 sup_trunc／emp_trunc（原筆數）。畫面讀到 sup_trunc 就改用「門市合計」那種既有顯示（不加新字）。 */
var PAY_SNAP_CELL_SAFE = 45000;
function paySnapDetailFit_(d) {
  if (!d) return d;
  var s = JSON.stringify(d);
  if (s.length <= PAY_SNAP_CELL_SAFE) return d;
  var o = JSON.parse(s), n0 = (o.sup || []).length, e0 = (o.emp || []).length;
  while (JSON.stringify(o).length > PAY_SNAP_CELL_SAFE && ((o.sup || []).length || (o.emp || []).length)) {
    if ((o.sup || []).length) { o.sup = o.sup.slice(0, Math.floor(o.sup.length * 0.9)); o.sup_trunc = n0; }
    else { o.emp = o.emp.slice(0, Math.floor(o.emp.length * 0.9)); o.emp_trunc = e0; }
  }
  return o;
}
function pnlSnapshotUpsert_(ym, store, snap) {
  /* r4：讀不到現有快照就不寫（以前當成空表，整張覆寫會把別的月份、別的店清掉）；丟出去由 handlePayrollFinalize 的 try/catch 記稽核，鎖定照樣成功 */
  var rows = payRead('cost_snapshot');
  var kept = rows.filter(function (r) { return !(String(r.ym) === ym && payStore(r.store) === store); });
  var row = {
    ym: ym, store: store,
    base_ft: payNum(snap.base_ft), ot_ft: payNum(snap.ot_ft), attend_ft: payNum(snap.attend_ft),
    allow_ft: payNum(snap.allow_ft), mgr: payNum(snap.mgr), meal: payNum(snap.meal),
    other: payNum(snap.other), pt: payNum(snap.pt),
    bonus_sales: payNum(snap.bonus_sales), bonus_perf: payNum(snap.bonus_perf), bonus_proj: payNum(snap.bonus_proj),
    ins_ft_deduct: payNum(snap.ins_ft_deduct), dorm_ft_deduct: payNum(snap.dorm_ft_deduct), ins_pt_deduct: payNum(snap.ins_pt_deduct), dorm_pt_deduct: payNum(snap.dorm_pt_deduct),
    co_labor: payNum(snap.co_labor), co_health: payNum(snap.co_health), co_pension: payNum(snap.co_pension),
    co_owner: payNum(snap.co_owner), co_group: payNum(snap.co_group),
    ins_self: payNum(snap.ins_self), yearend: payNum(snap.yearend),
    support_json: JSON.stringify(pnlSanitizeSupport_(snap.support)),
    total: payNum(snap.total), updated_at: nowTaipeiIso(),
    detail_json: JSON.stringify(paySnapDetailFit_(paySnapDetailSanitize_(snap.detail)))
  };
  // 最後一關：任何一格超過上限就不寫（寫了會先清空整張再失敗）
  var all = kept.concat([row]), tooLong = '';
  all.forEach(function (r) { Object.keys(r).forEach(function (k) { if (!tooLong && typeof r[k] === 'string' && r[k].length > 49000) tooLong = k; }); });
  if (tooLong) throw new Error('cost_snapshot ' + tooLong + ' 超過一格字數上限，沒有寫入');
  payReplaceAll('cost_snapshot', all);
  return row;
}

/* detail 白名單化（2026-11-13 薪資挑錯第 7 項）：跟 pnlSanitizeSupport_ 同一個原則——不信任前端傳來的結構，
   只留認得的鍵、數字一律 payNum()、字串截長、筆數設上限。沒送 detail（舊版前端）→ 存 null，畫面退回只用合計欄。 */
var PAY_SNAP_DETAIL_MAX = 500;
function paySnapDetailSanitize_(d) {
  if (!d || typeof d !== 'object') return null;
  var str = function (v) { return String(v == null ? '' : v).slice(0, PNL_SUPPORT_MAX_KEY_LEN); };
  var bool = function (v) { return v === true || String(v).toLowerCase() === 'true'; };
  var coAuto = {};
  ['co_labor', 'co_health', 'co_pension'].forEach(function (k) { coAuto[k] = bool((d.co_auto || {})[k]); });
  var emp = (Array.isArray(d.emp) ? d.emp : []).slice(0, PAY_SNAP_DETAIL_MAX).map(function (e) {
    e = e || {};
    return { emp_id: str(e.emp_id), ft: bool(e.ft), ratio: payNum(e.ratio),
             co_labor: payNum(e.co_labor), co_health: payNum(e.co_health), co_pension: payNum(e.co_pension),
             yearend_months: payNum(e.yearend_months), yearend: payNum(e.yearend), gap_rate: payNum(e.gap_rate) };
  });
  /* 被支援門市彙總（r3 Codex 擋項 6）：在截斷前用全部逐筆算 {門市代碼: 金額}，損益 xsup_cost 用這份，逐筆超過上限也不少算。
     沒有門市代碼的列不進彙總（同 pnlXsupCost_）。2026-11-22 以前的快照沒有這欄＝照舊加逐筆。 */
  var supAll = Array.isArray(d.sup) ? d.sup : [], supCode = {};
  supAll.forEach(function (x) { var c = payXsupCode_(str((x || {}).code)); if (c) supCode[c] = payR2((supCode[c] || 0) + payNum((x || {}).amount)); });
  var sup = supAll.slice(0, PAY_SNAP_DETAIL_MAX).map(function (x) {
    x = x || {};
    var o = { emp_id: str(x.emp_id), ft: bool(x.ft), store: str(x.store) || '（未指定）', code: payXsupCode_(str(x.code)),
             hours: payNum(x.hours), rate: payNum(x.rate), gapH: payNum(x.gapH), gapRate: payNum(x.gapRate),
             amount: payNum(x.amount), fixed: bool(x.fixed) };
    if (x.otH != null || x.otAdd != null) { o.otH = payNum(x.otH); o.otAdd = payNum(x.otAdd); }   // 加班／假日加成（r3 擋項 5：鎖定後明細照樣顯示；舊前端沒送＝不帶）
    return o;
  });
  var outD = { v: 1, co_auto: coAuto, emp: emp, sup: sup };
  if (Array.isArray(d.sup) && d.sup.some(function (x) { return x && Object.prototype.hasOwnProperty.call(x, 'code'); })) {
    outD.sup_code = supCode;
    outD.sup_total = payR2(supAll.reduce(function (t, x) { return t + payNum((x || {}).amount); }, 0));   // r5：逐筆被截斷時畫面合計用這個（support_json 只留 50 個門市名稱）
  }
  return outD;
}

/* 移除某 (ym, store) 的快照（2026-09-25 審查加）。用在：①解鎖時——這個月不再是定案
   數字，舊快照留著會讓端點把上一輪鎖定的答案誤當成現在的答案繼續回傳；②鎖定但沒送
   cost_snapshot——沒有新資料可信，寧可讓端點誠實回 NO_SNAPSHOT，也不要用舊資料充數。
   只寫快照分頁，只從 handlePayrollFinalize 呼叫，try/catch 包住不影響鎖定/解鎖本身。
   沒有東西可刪就不寫（省一次 API 往返）。 */
function pnlSnapshotRemove_(ym, store) {
  var rows = [];
  try { rows = payRead('cost_snapshot'); } catch (e) { rows = []; }
  var kept = rows.filter(function (r) { return !(String(r.ym) === ym && payStore(r.store) === store); });
  if (kept.length === rows.length) return;
  payReplaceAll('cost_snapshot', kept);
}

/* 只給唯讀端點用：直接 getSheetByName，分頁不存在、或沒有這個 (ym, store) 的快照，
   一律回 null——絕不透過 payRead()／paySheet()，那條路徑在分頁不存在時會 insertSheet
   建表頭。理論上同一 (ym, store) 只會有一筆（pnlSnapshotUpsert_ 是 upsert），
   保險起見取最後一筆命中的。 */
function pnlReadSnapshot_(ym, store) {
  return payCostSnapIndex_()[ym + '|' + payStore(store)] || null;
}

/* 快照分頁唯讀讀取（2026-11-13 抽出來共用）：分頁不存在回空陣列，不透過會 insertSheet 的 paySheet()。
   損益端點、payroll_month、儀表板、集團總覽都走這裡，一次請求只讀一次分頁。 */
function payCostSnapRows_() {
  var sh = getSS().getSheetByName(PAY_SHEET_NAME.cost_snapshot);
  if (!sh) return [];
  return readSheetAsObjects(sh).rows.map(stripRowIndex);
}
/** {'YYYY-MM|門市': 快照列}；同鍵理論上只有一筆（upsert），保險起見取最後一筆。 */
function payCostSnapIndex_() {
  var out = {};
  var rows = [];
  try { rows = payCostSnapRows_() || []; } catch (e) { rows = []; }   // 快照讀不到不可以拖垮整頁，退回即時值
  rows.forEach(function (r) { out[String(r.ym) + '|' + payStore(r.store)] = r; });
  return out;
}
/** 快照列 → 給管理者畫面用的物件（成本分類頁讀這份）。沒有快照回 null。 */
function paySnapView_(row) {
  if (!row) return null;
  var support = {}, detail = null;
  try { support = JSON.parse(row.support_json || '{}') || {}; } catch (e) { support = {}; }
  try { detail = row.detail_json ? JSON.parse(row.detail_json) : null; } catch (e) { detail = null; }
  return { co_labor: payNum(row.co_labor), co_health: payNum(row.co_health), co_pension: payNum(row.co_pension),
           co_owner: payNum(row.co_owner), co_group: payNum(row.co_group),
           ins_self: payNum(row.ins_self), yearend: payNum(row.yearend), total: payNum(row.total),
           support: support, detail: detail, updated_at: String(row.updated_at || '') };
}
/** 快照裡的公司負擔合計（勞保＋健保＋退休金＋負責人＋團險），與 payCompanyTotal 同口徑、但用鎖定當下的值。 */
function paySnapCompany_(row) {
  return payNum(row.co_labor) + payNum(row.co_health) + payNum(row.co_pension) + payNum(row.co_owner) + payNum(row.co_group);
}

/** {action:'pnlPayroll', key, ym, store} → 讀「鎖定本月」時存的人事成本快照，完全唯讀。
 *  該月未鎖定（任何一位同仁的 run 狀態不是 final）→ NOT_FINAL，不回草稿數字。
 *  已鎖定但找不到快照（鎖定當下沒送 cost_snapshot，或這個月是在本功能上線前鎖的，
 *  或快照寫入失敗過，或曾經解鎖過而快照被清掉）→ NO_SNAPSHOT，訊息教 Eason 怎麼補
 *  （解鎖→鎖定）。個人姓名、逐人金額一律不回；support 只到門市層級。 */
function handlePnlPayroll_(body) {
  var keyErr = checkPnlKey_(body.key, 'pnlPayroll');
  if (keyErr) return { ok: false, error: keyErr };

  var ym = String(body.ym || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'BAD_INPUT' };
  var st = payStore(body.store);

  var runRows = payRead('run').filter(function (r) { return String(r.ym) === ym && payStore(r.store) === st; });
  if (!runRows.length) return { ok: false, error: 'NOT_FINAL' };
  var allFinal = runRows.every(function (r) { return r.status === 'final'; });
  if (!allFinal) return { ok: false, error: 'NOT_FINAL' };

  var snap = pnlReadSnapshot_(ym, st);
  if (!snap) {
    return { ok: false, error: 'NO_SNAPSHOT',
      message: '這個月鎖定時還沒有這支快照功能，或快照寫入失敗，請重新鎖定一次（解鎖→鎖定）補上快照' };
  }

  var support = {};
  try { support = JSON.parse(snap.support_json || '{}'); } catch (e) { support = {}; }
  var xs = payXclaimOn_(ym) ? pnlXsupCost_(ym, st) : null;   // 2026-10 以前回應逐欄不變

  var out = {
    ok: true, ym: ym, store: st,
    rows: {
      base_ft: payNum(snap.base_ft), ot_ft: payNum(snap.ot_ft), attend_ft: payNum(snap.attend_ft),
      allow_ft: payNum(snap.allow_ft), mgr: payNum(snap.mgr), meal: payNum(snap.meal),
      other: payNum(snap.other), pt: payNum(snap.pt),
      bonus_sales: payNum(snap.bonus_sales), bonus_perf: payNum(snap.bonus_perf), bonus_proj: payNum(snap.bonus_proj),
      ins_ft_deduct: payNum(snap.ins_ft_deduct), dorm_ft_deduct: payNum(snap.dorm_ft_deduct), ins_pt_deduct: payNum(snap.ins_pt_deduct), dorm_pt_deduct: payNum(snap.dorm_pt_deduct),
      co_labor: payNum(snap.co_labor), co_health: payNum(snap.co_health), co_pension: payNum(snap.co_pension),
      co_owner: payNum(snap.co_owner), co_group: payNum(snap.co_group),
      ins_self: payNum(snap.ins_self), yearend: payNum(snap.yearend)
    },
    support: support,
    total: payNum(snap.total)
  };
  if (xs) { out.rows.xsup_cost = xs.amount; out.xsup_pending = xs.pending; }   // xsup_pending（r3 SHOULD-FIX a）：同月還沒鎖、或鎖了沒快照的別家門市代碼（那幾家請本店的錢還沒進來）
  return out;
}
/* 他店支援人力成本（2026-11-22 Eason D6）：別家店鎖定快照的跨店請款逐筆明細（detail_json.sup，2026-11-22 起帶 code）裡，
   被支援門市＝本店的金額合計。只讀快照、不重算；舊快照（沒有 code）一律不算（N5：之前月份不回溯）。
   pending＝同月還沒鎖定、或鎖了沒快照的別家店（那幾家請本店的錢還沒進來；端點回應欄位不變，所以不回傳，
   損益月結定稿前照舊重拉一次連接器就會補進來）。
   ⚠ total 不含這筆（total 是本店自己的薪資成本，損益那邊另掛科目 xsup_cost）。 */
function pnlXsupCost_(ym, st) {
  var out = { amount: 0, pending: [] };
  var idx = payCostSnapIndex_(), byStore = {};
  var stK = payXsupCode_(st);   // r5（Codex 擋項 2）：門市代碼一律 payXsupCode_（去空白、大寫）再比；快照索引仍用表上原字串
  payRead('run').forEach(function (r) {
    if (String(r.ym) !== ym) return;
    var s = payStore(r.store);
    if (payXsupCode_(s) === stK) return;
    byStore[s] = byStore[s] !== false && r.status === 'final';
  });
  Object.keys(byStore).sort().forEach(function (s) {
    var row = idx[ym + '|' + s];
    if (!byStore[s] || !row) { out.pending.push(s); return; }
    var d = null;
    try { d = JSON.parse(row.detail_json || 'null'); } catch (e) { d = null; }
    if (d && d.sup_code && typeof d.sup_code === 'object') Object.keys(d.sup_code).forEach(function (k) { if (payXsupCode_(k) === stK) out.amount += payNum(d.sup_code[k]); });   // r3：截斷前的彙總
    else ((d && d.sup) || []).forEach(function (x) { if (x && payXsupCode_(x.code) === stK) out.amount += payNum(x.amount); });
  });
  /* r5（全資料驗證 C）：同支援群組（門市表 support_group，paySameGroup_）、啟用中、這個月連草稿都沒有的店也列進 pending（從沒算過薪資的店請本店的錢還沒進來）。
     門市表讀不到就照舊只列有草稿的店。 */
  try {
    var stores = payRead('store'), me = null;
    stores.forEach(function (r) { if (payXsupCode_(r.code) === stK) me = r; });
    if (me && String(me.support_group == null ? '' : me.support_group).trim()) {
      var seen = {};
      Object.keys(byStore).forEach(function (s) { seen[payXsupCode_(s)] = true; });
      stores.forEach(function (r) {
        var c = payXsupCode_(r.code);
        if (!c || c === stK || seen[c] || String(r.active).toLowerCase() === 'false') return;
        if (!paySameGroup_(me.support_group, r.support_group)) return;
        seen[c] = true; out.pending.push(String(r.code).trim());
      });
    }
  } catch (e) { /* 門市表讀不到：不影響金額 */ }
  out.amount = payR2(out.amount);
  return out;
}

// ---------- 損益系統唯讀端點（T15，mala-pnl-auto，月中人事成本估算） ----------
// pnlPayroll（上面）只在「鎖定本月」時回鎖定快照的定案數字；損益系統想在月中就先看一份
// 估算值（給草稿損益表參考），本端點就是給這個用的：即時重算「當月 1 日至昨天（台北）」
// 的人事成本，鍵與 pnlPayroll 完全相同，另外多回 as_of／days_elapsed／days_in_month／method。
//
// ⚠ 這不是另一套算薪水的邏輯——底薪/加班/請假扣款/保險/年終提列全部原封不動呼叫既有的
// payCalcOne（跟 handlePayrollCalc 用的是同一支函式），估算只做這幾件事：
//   ① 用 payCollect 的新 cutoffDate 參數（透過 payInputsBase 的新 cutoffDate 第三參數傳入），
//      只歸集「昨天以前」的核定/打卡/請假資料，再疊上 payroll_input 手動覆蓋（support／
//      meal_on／full_attend／wage_override／手動輸入門市的整月工時），與 handlePayrollCalc
//      用的 payInputsBase 同一套合併規則（2026-09-27 審查加——原本只呼叫 payCollect，
//      漏掉手動覆蓋那一半，跨店支援請款、計時全勤/餐費補助勾選、PT 時薪調整、無打卡門市
//      的工時都會估成 0）；
//   ② 給 payCalcOne 一份「虛擬離職日＝昨天（或員工原本的到職/離職日，取較早者）」的員工物件，
//      借用 payRatio 既有的「月中到職／離職才折算」機制算出「已過天數 ÷ 當月天數」的比例——
//      這跟底薪/固定津貼要求的「月薪×已過天數÷當月天數」是同一條公式，不必另寫一套折算邏輯，
//      也不會動到 payRatio 本身（leave_date 在 payCalcOne 整條路徑上只有 payRatio 這一處會讀，
//      改的是傳入的複本，不影響試算表或呼叫端手上的原始 e）。
// 人事成本分類（base_ft/ot_ft/pt/co_labor…那組穩定鍵）則是 payroll.html costTotals()／
// costStable() 的逐字 port（見 pnlEstimateClassify_，改動記錄同一份規則正本：
// mala-payroll skill「人事成本分類」那節）——分類是「怎麼把 payCalcOne 已經算好的 earn/ded
// 歸科目」，不是重新計算金額，所以不算「另寫一套薪資引擎」。tests/pnl-labor-estimate-anti-drift
// .test.js 直接從 payroll.html 抽出 costTotals/costStable/allocGapHours，用同一組輸入跟
// pnlEstimateClassify_ 比對，兩邊口徑一旦漂移測試就會紅。
//
// 估不了／刻意不含（與 pnlPayroll 對齊，見 docs/pnl-labor-estimate.md「可估／不可估的鍵」）：
//   custom_add／custom_ded（自訂加薪扣款，性質不定要人自己判斷科目）、
//   宿舍收入 g.dorm（已從薪資費用扣除的參考區塊，不是正式科目）。
// `red_days_missing:true`（2026-09-27 審查加）：當月紅字天數還沒設定時附上這個旗標，
// 損益端看到就該顯示提醒——這種情況下 redDays 當 0 計，只影響加班/不足時數門檻，不影響底薪。
//
// 完全唯讀：進分頁前先用 pnlEstimateSheetsReady_() 逐一 getSheetByName 確認分頁存在
// （缺分頁→NO_DATA），絕不透過會在分頁不存在時 insertSheet 的 payRead()/paySheet()——
// 確認過存在之後才呼叫 payRead／payConfig／payHolidayRow／payLeaveTypes 等既有唯讀 helper，
// 這些 helper 內部雖然走 payRead()，但因為分頁已確認存在，insertSheet 分支永遠不會被觸發。
// payRead／payClockRead／payInputsBase／payCollect／payCalcOne／pnlEstimateClassify_ 全部
// 只讀，不呼叫 setValue/setValues/appendRow/insertSheet/deleteRow/clear/
// PropertiesService...set.../LockService；CacheService 用在兩處，都不是分頁寫入：
// checkPnlKey_ 的金鑰失敗計數（與 pnlPayroll 共用同一把 PNL_KEY、同一套 20 次鎖 10 分鐘，
// 但 audit 文字用 endpoint 參數區分是哪支端點被打）、以及本端點自己按 (ym,store,asOf) 做的
// 10 分鐘結果快取（cache key 前綴 `pnlestimate|`，與 checkPnlKey_ 的
// `pnlkeyfail_payroll` 是不同的 cache key，互不影響）。
//
// 請求：POST {action:'pnlLaborEstimate', key, ym:'YYYY-MM', store}   // 平面 body，同既有慣例
// ym 只能是「今天所在月份」或「上個月」——更早的月份本來就該已經鎖定，請改打 pnlPayroll 讀
// 定案快照；比 pnlPayroll 更新的月份（下個月以後）沒有意義，一律 BAD_INPUT。

/** 'YYYY-MM' → 上一個月的 'YYYY-MM'（跨年正確：1 月的上個月是去年 12 月）。 */
function pnlPrevYm_(ym) {
  var y = parseInt(ym.slice(0, 4), 10), m = parseInt(ym.slice(5, 7), 10);
  m -= 1;
  if (m < 1) { m = 12; y -= 1; }
  return y + '-' + pad2(m);
}

/** 估算基準日：
 *   ym＝當月 → 「昨天」（今天是 1 號就沒有昨天可估，回 null，端點回 NO_DATA）；
 *   ym＝上月 → 上月一定已經整月過完，基準日＝上月最後一天（等同整月估算，只是用即時
 *     打卡重算、不是鎖定快照——月初 1～10 號左右上月可能還沒按「鎖定本月」時特別有用）。
 *   純字串運算，不碰 Date 物件的 getDate()/setDate()——那兩個方法讀寫的是「執行環境的
 *   本地時區」欄位，Apps Script 專案時區設對了沒事，但本機 Node 測試環境不一定是台北時區，
 *   會導致月初/月底跨日錯位，字串運算才能在任何執行環境下都得到與台北時間一致的答案。 */
function pnlAsOfDate_(ym, today) {
  var curYm = String(today).slice(0, 7);
  if (ym === curYm) {
    var d = parseInt(String(today).slice(8, 10), 10) - 1;
    if (d < 1) return null;
    return ym + '-' + pad2(d);
  }
  return ym + '-' + pad2(payDaysIn(ym));
}

/** 缺口時數由各支援列平均分擔；逐字 port 自 payroll.html 的 allocGapHours（跨店支援請款用）。 */
function pnlAllocGapHours_(hoursArr, gap) {
  var alloc = hoursArr.map(function () { return 0; });
  var remain = gap, active = hoursArr.map(function (_, i) { return i; });
  while (remain > 1e-6 && active.length) {
    var share = remain / active.length, used = 0, next = [];
    active.forEach(function (i) {
      var cap = hoursArr[i] - alloc[i];
      var take = Math.min(share, cap);
      alloc[i] += take; used += take;
      if (cap - take > 1e-6) next.push(i);
    });
    if (used <= 1e-9) break;
    remain -= used; active = next;
  }
  return alloc;
}

var PNL_CO_ITEMS = ['co_labor', 'co_health', 'co_pension', 'co_owner', 'co_group'];
var PNL_COST_REDUCE_EXTRA = ['shortfall_hours', 'late_deduct', 'early_deduct', 'absent_deduct'];   // absent_deduct：曠職扣款（2026-11-28）
function pnlIsCostReduceKey_(k) { return /_leave$/.test(String(k)) || PNL_COST_REDUCE_EXTRA.indexOf(k) >= 0; }
var PNL_INS_SELF_KEYS = ['labor_ins', 'health_ins', 'group_ins', 'pension'];

/** 人事成本分類（估算版）：逐字對照 payroll.html 的 costTotals()＋costStable()，只是資料
 *  來源從前端 RESULTS/MASTER/ATT/CFG 換成本端點剛算好的 results/master/att/cfg。
 *  ⚠ costRows()/costStable() 口徑改了，這裡要一起改——三處同一份規則正本
 *  （見 mala-payroll skill「人事成本分類」那節，2026-09-03 已經改過三次）。
 *  刻意不含 custom_add／custom_ded／宿舍收入 g.dorm，與 costStable() 對齊。 */
/** 跨店請款時薪：payroll.html supClaimRate 的逐字 port。2026-10 以前回 null＝照舊兩段式。
 *  2026-11 起（主管 2026-12-01 定案，取代 2026-11-17 的「支援同仁時薪」）：只看同仁原單位（薪資主檔所在計薪單位 m.store），
 *  總部 HQ／MZTHQ／SSLHQ＝300、其餘（門市、央廚）＝250；不看職級、不分正職計時。不分加班、金額欄手填不採用見 paySupClaimRows_。 */
var PAY_SUP_FLAT_HQ = ['HQ', 'MZTHQ', 'SSLHQ'];
/** 跨店請款金額（2026-11 起固定費率）取到分：回「整數分」＝ 時數 × 費率 × 100 四捨五入（第二輪外部審查擋項：浮點乘法 1.02598×250＝256.49499…會取成 256.49）。
 *  做法：時數用 String(h)（最短往返十進位表示）拆成整數位數字＋小數位數 k，跟整數費率做直式乘法（每一位進位都遠小於 2^53），
 *  得到精確的十進位乘積，再看捨去那段第一位決定進位——整段都是整數／字串運算，不經過二進位小數，所以落在半分的情形一定進位。
 *  正確範圍：時數是最多 15 位有效數字的十進位數（畫面輸入、試算表、JSON 存回來的值都是；15 位內的十進位數轉成浮點數再 String() 一定還原成同一個數），
 *  費率是 0～100 萬的整數（新規則只有 250／300），金額不超過 2^53 分。超出範圍（不是有限數、費率不是整數）退回 Math.round(h×rt×100)。
 *  負數照 Math.round 的慣例（−x.5 往正方向）。payroll.html supCents 逐字同一份（測試比對本體）。 */
function paySupCents_(h, rt) {
  var s = String(h), m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(s);
  if (!m || Math.floor(rt) !== rt || rt < 0 || rt > 1e6) return Math.round(h * rt * 100);
  var ds = m[2] + (m[3] || ''), k = (m[3] || '').length - (m[4] ? parseInt(m[4], 10) : 0), out = '', c = 0, i, v;
  for (i = ds.length - 1; i >= 0; i--) { v = (ds.charCodeAt(i) - 48) * rt + c; out = String(v % 10) + out; c = Math.floor(v / 10); }
  if (c) out = String(c) + out;
  var e = k - 2, cents;
  if (e <= 0) { for (i = 0; i < -e; i++) out += '0'; cents = Number(out); }
  else {
    while (out.length <= e) out = '0' + out;
    var rem = out.slice(out.length - e), f = rem.charAt(0);
    var up = m[1] ? (f > '5' || (f === '5' && /[1-9]/.test(rem.slice(1)))) : f >= '5';
    cents = Number(out.slice(0, out.length - e)) + (up ? 1 : 0);
  }
  return (m[1] && cents) ? -cents : cents;
}
function pnlSupClaimRate_(ym, r, m, cfg) {
  if (!(String(ym || '') >= '2026-11')) return null;
  return PAY_SUP_FLAT_HQ.indexOf(payXsupRowStore_(m && m.store)) >= 0 ? 300 : 250;
}
/** 跨店請款加成：payroll.html supXAddAll 的逐字 port（2026-11-22；r3 Codex 擋項 1）。有 xr 戳記用 xclaim（含休息日／例假／國定假日／選舉日），沒有照舊 cross_ot。
 *  引擎的 xclaim／cross_ot 已經是「這個人、這家店、整月」的合計 → 每家店只入帳一次：給同一家店「沒有指定金額」的支援列（有門市代碼的優先，r4）；
 *  同一家拆成好幾筆時其他列不再加（以前每筆都加一次＝重複請款）。全部是指定金額的列＝整筆以填的為準，不加（既有語意）。
 *  比對：兩邊都有門市代碼只比代碼；有一邊沒有代碼才比店名。sup＝支援列、rts＝每列的請款時薪；回 [{h, add}]（跟 sup 同順序）。 */
function pnlSupXAddAll_(r, sup, rts) {
  var oi = r.ot_info || {};
  var out = sup.map(function () { return { h: 0, add: 0 }; });
  var hit = function (c, x) {
    var cc = payXsupCode_(c.code), xc = payXsupCode_(x.code);   // r5：代碼去空白、大寫再比
    return (cc && xc) ? cc === xc : (!!c.name && c.name === x.store);
  };
  var list = oi.xr ? (oi.xclaim || []) : (oi.cross_ot || []);
  list.forEach(function (c) {
    // r4：優先給「有門市代碼」的列（快照的門市彙總 sup_code 只收有代碼的列，給沒代碼那列被支援店損益會少算）；同店都沒代碼才給第一筆
    var i = -1, j = -1;
    for (var k = 0; k < sup.length; k++) {
      if (payNum(sup[k].amount) || !hit(c, sup[k])) continue;
      if (j < 0) j = k;
      if (String(sup[k].code || '').trim()) { i = k; break; }
    }
    if (i < 0) i = j;
    if (i < 0) return;
    var h = oi.xr ? payNum(c.h43) + payNum(c.h53) + payNum(c.r43) + payNum(c.r53) + payNum(c.r83) + payNum(c.d8) + payNum(c.hx) : payNum(c.h43) + payNum(c.h53);
    var m = oi.xr ? payNum(c.h43) * 0.34 + payNum(c.h53) * 0.67 + payNum(c.r43) * 0.34 + payNum(c.r53) * 0.67 + payNum(c.r83) * 1.67 + payNum(c.d8) + payNum(c.hx) : payNum(c.h43) * 0.34 + payNum(c.h53) * 0.67;
    out[i].h += h; out[i].add += m * rts[i];
  });
  return out;
}
/** 跨店請款逐筆（r5）：payroll.html costTotals 的支援列那段逐字 port，輸出跟前端 costDetail 的 sup 同形狀（數字同樣取兩位）。
 *  supBy＝{工號: 支援列}；master＝主檔列（照工號找）。鎖月存快照（paySnapWithSup_）與月中估算（pnlEstimateClassify_）共用。 */
function paySupClaimRows_(ym, results, master, supBy, cfg) {
  var mBy = {}, out = [];
  (master || []).forEach(function (m) { mBy[String(m.emp_id)] = m; });
  (results || []).forEach(function (r) {
    var mEmp = mBy[String(r.emp_id)] || {};
    var sup = ((supBy || {})[r.emp_id] || []).filter(function (x) { return payNum(x.hours) || payNum(x.amount); });
    if (!sup.length) return;
    var gapRate = payNum(mEmp.gap_rate);
    var gapH = r.base_hours != null ? Math.max(0, payNum(r.base_hours) - payNum(r.total_hours)) : 0;
    var alloc = pnlAllocGapHours_(sup.map(function (x) { return payNum(x.hours); }), gapH);
    var cr = pnlSupClaimRate_(ym, r, mEmp, cfg);
    // 2026-11 起（cr 有值）：不分加班（加成歸 0）、金額欄手填不採用＝一律時數×固定費率（主管 2026-12-01 定案）；2026-10 以前照舊
    var xadd = cr != null ? sup.map(function () { return { h: 0, add: 0 }; }) : pnlSupXAddAll_(r, sup, sup.map(function (x) { return payNum(x.rate); }));
    sup.forEach(function (x, i) {
      var h = payNum(x.hours), rt = cr != null ? cr : payNum(x.rate);
      var t1 = (cr == null && gapRate > 0) ? alloc[i] : 0, t2 = h - t1;
      var otAdd = xadd[i].add;
      var fx = cr == null && !!payNum(x.amount);
      // 2026-11 起先取到分（第一輪外部審查擋項 2）：草稿、快照、損益、前端 costTotals 都從這個已取到分的金額出發，畫面再取整，鎖定前後顯示一致
      var amt = cr != null ? paySupCents_(h, rt) / 100 : (payNum(x.amount) || (t1 * gapRate + t2 * rt + otAdd));
      out.push({ emp_id: String(r.emp_id), ft: !!r.is_full_time, store: x.store || '（未指定）', code: String(x.code || ''),
                 hours: h, rate: rt, gapH: t1, gapRate: gapRate, otH: xadd[i].h, otAdd: otAdd, amount: amt, fixed: fx });
    });
  });
  return out;
}
/** 請款逐筆 → 存檔形狀（同 payroll.html costDetail 的 sup：時數、金額、加成取兩位；費率不取位）。草稿列 ot_info.xsup 與鎖定快照共用。 */
function paySupRowsStore_(rows) {
  return (rows || []).map(function (x) {
    return { emp_id: String(x.emp_id), ft: !!x.ft, store: x.store, code: String(x.code || ''), hours: payR2(payNum(x.hours)), rate: payNum(x.rate), gapH: payR2(payNum(x.gapH)),
             gapRate: payNum(x.gapRate), amount: payR2(payNum(x.amount)), fixed: !!x.fixed, otH: payR2(payNum(x.otH)), otAdd: payR2(payNum(x.otAdd)) };
  });
}
/** 一個人的 xsup 太長（一格 5 萬字；正常一筆約 200 字、一人幾筆）→ 合成每家店一筆（金額合計不變）。實務上碰不到，只是保險。 */
var PAY_XSUP_MAX_CHARS = 20000;
function paySupRowsFit_(rows) {
  if (JSON.stringify(rows).length <= PAY_XSUP_MAX_CHARS) return rows;
  var by = {}, order = [];
  rows.forEach(function (x) {
    var k = String(x.code || '') + '|' + String(x.store || '');
    if (!by[k]) { by[k] = { emp_id: x.emp_id, ft: x.ft, store: x.store, code: x.code, hours: 0, rate: x.rate, gapH: 0, gapRate: x.gapRate, amount: 0, fixed: true, otH: 0, otAdd: 0, merged: 0, fixedAmt: 0 }; order.push(k); }
    var o = by[k]; o.hours = payR2(o.hours + x.hours); o.gapH = payR2(o.gapH + x.gapH); o.amount = payR2(o.amount + x.amount); o.otH = payR2(o.otH + x.otH); o.otAdd = payR2(o.otAdd + x.otAdd); o.merged++;
    if (x.fixed) o.fixedAmt = payR2(o.fixedAmt + x.amount); else o.fixed = false;   // fixed＝合併的全是指定金額；fixedAmt＝其中指定金額的合計（快照與比對照樣用 amount）
  });
  return order.map(function (k) { return by[k]; });
}
/** 鎖定快照換上後端的請款：support（門市名稱合計，同 costStable）、detail.sup（存檔形狀）。其他欄位照畫面送的。 */
function paySnapWithSup_(snap, rows) {
  var support = {};
  var st2 = paySupRowsStore_(rows);
  st2.forEach(function (x) { var st = x.store || '（未指定）'; support[st] = payR2((support[st] || 0) + x.amount); });
  var d = Object.assign({ v: 1, co_auto: {}, emp: [] }, (snap && snap.detail) || {});
  d.sup = st2;
  return Object.assign({}, snap || {}, { support: support, detail: d });
}
function pnlEstimateClassify_(results, master, att, cfg, ym) {
  var g = { base: 0, ot: 0, attend: 0, allow: 0, mgr: 0, pt: 0, other: 0, meal: 0, bs: 0, bp: 0, bj: 0,
            reduceFT: 0, reducePT: 0, dormFT: 0, dormPT: 0, ins: 0, insFT: 0, insPT: 0,
            sup: [], coL: 0, coH: 0, coP: 0, ye: 0 };
  var masterById = {};
  master.forEach(function (m) { masterById[String(m.emp_id)] = m; });

  results.forEach(function (r) {
    var mEmp = masterById[String(r.emp_id)] || {};
    var pr = r.is_full_time ? payNum(r.ratio) : 1;
    g.coL += payNum(mEmp.co_labor) * pr; g.coH += payNum(mEmp.co_health); g.coP += payNum(mEmp.co_pension) * pr;

    if (r.is_full_time) {
      var mo = (mEmp.yearend_months === '' || mEmp.yearend_months == null) ? payNum(cfg.yearend_months) : payNum(mEmp.yearend_months);
      if (mo > 0) {
        var bse = payNum(mEmp.base) + (payNum(mEmp.job_allow) ? payDecAdd_(payNum(mEmp.skill_allow), payNum(mEmp.job_allow)) : payNum(mEmp.skill_allow)) + payNum(mEmp.night_allow) + payNum(mEmp.mgr_allow) + payNum(mEmp.attend_cap);
        g.ye += bse * mo / 12 * pr;
      }
    }

    var supByOne = {}; supByOne[r.emp_id] = (att[r.emp_id] || {}).support || [];
    paySupClaimRows_(ym, [r], [mEmp], supByOne, cfg).forEach(function (x) { g.sup.push({ store: x.store, amount: x.amount }); });   // 同 payroll.html costTotals（r5 抽成 paySupClaimRows_）

    r.earn.forEach(function (x) {
      var k = x.item_key, a = x.amount;
      if (k === 'bonus_sales') { g.bs += a; return; }
      if (k === 'bonus_perf') { g.bp += a; return; }
      if (k === 'bonus_project') { g.bj += a; return; }
      if (k === 'custom_add') { return; }   // 估算不計入，與 costStable() 對齊
      if (!r.is_full_time) { g.pt += a; return; }
      if (k === 'base_salary') g.base += a;
      else if (payIsOtKey(k)) g.ot += a;
      else if (k === 'attend_bonus') g.attend += a;
      else if (k === 'night_allow' || k === 'skill_allow' || k === 'job_allow') g.allow += a;   // 職務加給跟職能同科目（2026-12-02）
      else if (k === 'mgr_allow') g.mgr += a;
      else if (k === 'meal_sub' || k === 'trip_meal') g.meal += a;
      else g.other += a;
    });
    r.ded.forEach(function (x) {
      if (pnlIsCostReduceKey_(x.item_key)) {
        if (r.is_full_time) g.reduceFT += x.amount; else g.reducePT += x.amount;
        return;
      }
      if (x.item_key === 'dormitory' && x.amount) {
        if (r.is_full_time) g.dormFT += x.amount; else g.dormPT += x.amount;
        return;
      }
      if (x.item_key === 'custom_ded' && x.amount) { return; }   // 估算不計入
      if (PNL_INS_SELF_KEYS.indexOf(x.item_key) >= 0 && x.amount) {
        g.ins += x.amount;
        if (r.is_full_time) g.insFT += x.amount; else g.insPT += x.amount;
      }
    });
  });

  var co = {};
  PNL_CO_ITEMS.forEach(function (k) { co[k] = payNum(cfg[k]); });
  var autoCo = { co_labor: g.coL, co_health: g.coH, co_pension: g.coP };
  var coAuto = (g.coL + g.coH + g.coP) > 0;
  if (coAuto) Object.keys(autoCo).forEach(function (k) { if (autoCo[k] > 0) co[k] = autoCo[k]; });

  var baseNet = g.base - g.reduceFT, ptNet = g.pt - g.reducePT - g.insPT - g.dormPT;
  var salaryGross = baseNet + g.ot + g.attend + g.allow + g.mgr + ptNet + g.other + g.meal + g.bs + g.bp + g.bj;
  var salaryCost = salaryGross - g.insFT - g.dormFT;
  var coTotal = PNL_CO_ITEMS.reduce(function (a, k) { return a + co[k]; }, 0);
  var yearend = payR0(g.ye);
  var total = salaryCost + coTotal + g.ins + yearend;

  var support = {};
  g.sup.forEach(function (x) { support[x.store] = payR2((support[x.store] || 0) + x.amount); });

  return {
    base_ft: payR2(baseNet), ot_ft: payR2(g.ot), attend_ft: payR2(g.attend), allow_ft: payR2(g.allow),
    mgr: payR2(g.mgr), meal: payR2(g.meal), other: payR2(g.other), pt: payR2(g.pt - g.reducePT),
    ins_pt_deduct: -payR2(g.insPT), dorm_pt_deduct: -payR2(g.dormPT),
    bonus_sales: payR2(g.bs), bonus_perf: payR2(g.bp), bonus_proj: payR2(g.bj),
    ins_ft_deduct: -payR2(g.insFT), dorm_ft_deduct: -payR2(g.dormFT),
    co_labor: payR2(co.co_labor), co_health: payR2(co.co_health), co_pension: payR2(co.co_pension),
    co_owner: payR2(co.co_owner), co_group: payR2(co.co_group),
    ins_self: payR2(g.ins), yearend: yearend,
    support: support, total: payR2(total),
  };
}

/** {action:'pnlLaborEstimate', key, ym, store} → 即時估算「當月 1 日至昨天」的人事成本，
 *  鍵與 pnlPayroll 相同，另回 as_of/days_elapsed/days_in_month/method。完全唯讀，見上方說明。 */
// T15 審查（Fable）追加：讀分頁一律先確認分頁存在（getSheetByName，缺分頁→NO_DATA），
// 不透過會在分頁不存在時 insertSheet 的 payRead()/paySheet()。
// 'run'（2026-09-27 第二輪審查加）：雖然本端點自己不讀 payroll_run，但 payroll_setup
// 一次建齊全部分頁，run 分頁存不存在是「這家店有沒有初始化過薪資系統」最直接的信號——
// 漏了它，一家從沒跑過薪資的店仍可能因為 master/config/holiday/leave_type/bonus/input
// 六張都存在（例如只執行過部分初始化）而被判定「就緒」，多列一張更保守。
var PNL_ESTIMATE_REQUIRED_SHEETS = ['master', 'config', 'holiday', 'leave_type', 'bonus', 'input', 'run'];
function pnlEstimateSheetsReady_() {
  var ss = getSS();
  return PNL_ESTIMATE_REQUIRED_SHEETS.every(function (k) { return !!ss.getSheetByName(PAY_SHEET_NAME[k]); });
}

// T15 審查追加：同 (ym, store, asOf) 10 分鐘內吃快取——asOf 每天才變一次，快取範圍最多是
// 「今天之內」，損益系統短時間內重複輪詢不用每次都整套重算。CacheService，不是分頁寫入
// （與 checkPnlKey_ 的失敗計數快取同一種豁免，見 pnlPayroll 的唯讀說明）。
var PNL_ESTIMATE_CACHE_SEC = 600;

/** {action:'pnlLaborEstimate', key, ym, store} → 即時估算「當月 1 日至昨天」的人事成本，
 *  鍵與 pnlPayroll 相同，另回 as_of/days_elapsed/days_in_month/method。完全唯讀，見上方說明。 */
function handlePnlLaborEstimate_(body) {
  var keyErr = checkPnlKey_(body.key, 'pnlLaborEstimate');
  if (keyErr) return { ok: false, error: keyErr };

  var ym = String(body.ym || '');
  if (!/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'BAD_INPUT' };
  var today = todayTaipeiStr();
  var curYm = today.slice(0, 7);
  var prevYm = pnlPrevYm_(curYm);
  if (ym !== curYm && ym !== prevYm) {
    return { ok: false, error: 'BAD_INPUT', message: 'ym 只能是當月或上個月；更早的月份請改打 pnlPayroll 讀定案快照' };
  }

  var st = payStore(body.store);
  var asOf = pnlAsOfDate_(ym, today);
  if (!asOf) return { ok: false, error: 'NO_DATA', message: '本月第 1 天，還沒有已過天數可估算' };
  var daysInMonth = payDaysIn(ym);
  var daysElapsed = Math.min(daysInMonth, parseInt(asOf.slice(8, 10), 10));

  var cache = CacheService.getScriptCache();
  var elecFpE = payElecOn_(ym) ? payElecFp_(payHolEmpRows_(), ym, st) : '';
  var cacheKey = 'pnlestimate|' + ym + '|' + st + '|' + asOf + (elecFpE ? '|e' + payHash16_(elecFpE) : '') + (payXclaimOn_(ym) ? '|' + PAY_XCLAIM_VER : '');   // 請款公式版本（r3 SHOULD-FIX b：部署後不回舊公式的快取）   // 名單用固定 16 字元摘要（完整工號串可能超過快取鍵 250 字元上限，Codex 第三次）   // 名單改了就換鍵（Codex 複審：清掉後舊請求回填舊值）；沒有名單鍵不變
  var cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (parseErr) { /* 壞掉的快取當沒有，往下重算 */ }
  }

  if (!pnlEstimateSheetsReady_()) {
    return { ok: false, error: 'NO_DATA', message: '薪資分頁尚未初始化（尚未執行過 payroll_setup）' };
  }

  // 名單跟 handlePayrollCalc 同一個判斷（payInRoster_）：在職，或已停用但離職日在這個月
  var master = payRead('master').filter(function (m) { return payInRoster_(m, st, ym); });
  if (!master.length) return { ok: false, error: 'NO_DATA', message: st + ' 沒有在職同仁主檔' };
  if (payDupEmp_(master).length) return { ok: false, error: 'NO_DATA', message: st + ' 薪資主檔有重複的員工編號，改好之前不估算' };   // 損益端收到非 ok 會改用比例推估

  var holRow = payHolidayRow(ym, st);
  var holDates = payHolidayDates(holRow);
  var redChkE = holRow ? payRedDaysCheck_(holRow, ym) : null;   // F17：那格空白／不是數字＝跟沒設定同一種情況
  var redDaysMissing = !holRow || !redChkE.ok;
  var redDays = redDaysMissing ? 0 : redChkE.value;   // 沒設定紅字天數＝先當 0，見下方 red_days_missing

  var cfg = payConfig(st);
  // 打卡歸集（只到 asOf）疊上 payroll_input 手動覆蓋——support/meal_on/full_attend/wage_override
  // 與手動輸入門市的整月工時都在這裡一起帶進來，跟 handlePayrollCalc 的 collected 同一套合併
  // 規則（payInputsBase 本身沒有改，只是新增了可選的 cutoffDate 第三參數）。
  var att = payInputsBase(ym, st, asOf);
  // 跨店支援自動帶入（2026-11 起，Eason 11-05「一起接上」）：跟 handlePayrollCalc 同一套合併，只算到 as_of；之前的月份回 null 不動
  var XS = paySupportAuto_(ym, st, payOtDailyOn(ym), asOf);   // 2026-11 起加班逐日判斷要逐日的支援時數
  if (XS) {
    var XC = { home: st, storeBy: payXsupStoreBy_(payRead('store')), dropCross: !XS.empty };
    master.forEach(function (e) {
      var id = String(e.emp_id), c = att[id] || (att[id] = {});
      if (c.support_error) return;   // 支援欄壞掉的人不帶入（同計薪）
      c.support = payMergeSupport_(c.support || [], XS.byEmp[id.trim()], e, XC).support;
    });
  }

  var bonusBy = {};
  payRead('bonus').forEach(function (b) {
    if (String(b.ym) !== ym || payStore(b.store) !== st) return;
    // 「基準日之後才登記的獎金不算」只在 ym＝當月（還在進行中的月份）才有意義；ym＝上個月時
    // 上個月本來就已經整月過完，獎金常常是次月才補登記，不能因為 updated_at 晚於 as_of 就
    // 整筆漏掉——那樣上個月的估算永遠少計已經確定屬於上個月的獎金。
    if (ym === curYm) {
      var upd = String(b.updated_at || '').slice(0, 10);
      if (upd && upd > asOf) return;
    }
    var k = String(b.emp_id);
    (bonusBy[k] = bonusBy[k] || []).push({ bonus_type: b.bonus_type, label: b.label, amount: payNum(b.amount) });
  });

  var LTYPES = payLeaveTypes(st);
  var USAGE_BEFORE = payLeaveUsedBefore(ym, st, LTYPES, cfg, master);
  var ANNUAL_INFO = payAnnualInfo(ym, st);

  var PNL_SCHED = null;

  var PNL_HOLMV = {};
  var PNL_HOLD_PT = null, PNL_HOLMV_PT = {};
  var PNL_ELEC = null;
  var PNL_SD_ROWS = {};   // 同日補休＋加班：各店申請單
  var results = master.map(function (e) {
    var c = att[String(e.emp_id)] || {};
    var a = {
      hours: payNum(c.hours), extra_ot: payNum(c.extra_ot),
      personal_h: payNum(c.personal_h), sick_h: payNum(c.sick_h), menstrual_h: payNum(c.menstrual_h),
      disaster_h: payNum(c.disaster_h), annual_h: payNum(c.annual_h), deduct_days: payNum(c.deduct_days),
      support: c.support || [], full_attend: payBool(c.full_attend), work_days: payNum(c.work_days),
      wage_override: payNum(c.wage_override), dorm_override: (c.dorm_override === '' || c.dorm_override == null) ? '' : payNum(c.dorm_override),
      meal_on: payBool(c.meal_on), holiday_h: payNum(c.holiday_h),
      custom_add_label: c.custom_add_label || '', custom_add_amt: payNum(c.custom_add_amt),
      custom_ded_label: c.custom_ded_label || '', custom_ded_amt: payNum(c.custom_ded_amt),
      bonuses: bonusBy[String(e.emp_id)] || [], leaves: c.leaves || {},
      leave_usage: USAGE_BEFORE[String(e.emp_id)] || {}, annual: ANNUAL_INFO[String(e.emp_id)] || null,
      forget_punch: payNum(c.forget_punch), forget_day: payNum(c.forget_day),
      late_min: payNum(c.late_min), early_min: payNum(c.early_min), attend_void: !!c.attend_void,
      menstrual_times: c.menstrual_times || null,
      xsup_late_min: XS ? payXsupLateEarly_(XS.byEmp[String(e.emp_id).trim()]).late : 0,
      xsup_early_min: XS ? payXsupLateEarly_(XS.byEmp[String(e.emp_id).trim()]).early : 0,
      trip_meal_days: payNum(c.trip_meal_days),
    };
    if (c.kz_void) a.kz_void = true;      // 曠職（2026-11-26）：跟 handlePayrollCalc 同一套（沒有就不加欄位）
    if (c.kz_days) a.kz_days = c.kz_days;
    if (XS && payRules4On_(ym)) {
      const xp = payXsupPerf_(XS.byEmp[String(e.emp_id).trim()], c, payPerfLeaveOnly_(st, ym, payConfig(st)));
      att.xsup_deduct_days = xp.deduct_days; att.xsup_forget_day = xp.forget_day; att.xsup_forget_punch = xp.forget_punch;
    }
    // 虛擬離職日＝昨天，借用 payRatio 既有的「月中到職/離職才折算」機制算出「已過天數÷當月
    // 天數」；員工本來就有更早的到職日或離職日時，取較早的那個（字串比較，'YYYY-MM-DD' 可直接比大小）。
    if (payOtDailyOn(ym)) {   // 跟 handlePayrollCalc 同一套逐日加班（班表、國定假日、同品牌支援逐日合計），只算到 as_of
      if (!PNL_SCHED) { const pidx = paySchedIndex_(); PNL_SCHED = paySchedMonth_(ym, st, master, pidx); PNL_HOLMV = payHolMoved_(ym, st, master, holDates, pidx);
        PNL_HOLD_PT = payPtHolDates_(ym, st, holDates); PNL_HOLMV_PT = payHolMovedPt_(ym, st, master, PNL_HOLD_PT, pidx); }   // 計時（同 handlePayrollCalc，2026-11-28 定案）
      var PTN = !payIsFt(e) && payPtHolOn_(ym);
      var HL = PTN ? PNL_HOLD_PT : holDates, MV = PTN ? PNL_HOLMV_PT[String(e.emp_id)] : PNL_HOLMV[String(e.emp_id)];
      var supH = (a.support || []).reduce(function (t, x) { return t + payNum(x && x.hours); }, 0);
      if (PNL_ELEC === null) PNL_ELEC = payElecOn_(ym) ? payHolEmpRows_() : [];   // 選舉假名單（同 handlePayrollCalc）
      var elecOn = payElecApply_(payElecDates_(PNL_ELEC, ym, st, String(e.emp_id)), PNL_SCHED[String(e.emp_id)], HL);
      a.daily = payDailyFor_(e, ym, c, XS ? XS.byEmp[String(e.emp_id).trim()] : null, PNL_SCHED[String(e.emp_id)], payHolKeep_(HL, MV), asOf, supH, elecOn);
      a.daily.dates = a.daily.dates.filter(function (d) { return d <= asOf; });
      if (XS) a.sup_hol = paySupportHolDouble_(a.support, XS.byEmp[String(e.emp_id).trim()], PTN ? payHolKeep_(HL, MV) : holDates, payXsupStoreBy_(payRead('store')), asOf);
      if (elecOn.length) {
        a.elec_h = payElecOwnH_(c, elecOn.filter(function (d) { return d <= asOf; }));
        if (payR2(payNum(a.holiday_h)) !== payElecOwnH_(c, HL.filter(function (d) { return d <= asOf; }))) a.elec_hol_manual = true;   // 同 handlePayrollCalc（Codex B3）
        if (!Object.keys(a.daily.day_h || {}).length && (payNum(a.hours) > 0 || supH > 0)) a.elec_nodaily = true;   // 同 handlePayrollCalc（含只手填支援）
        else { var ndE = payElecSupNoDate_(a.support, XS ? XS.byEmp[String(e.emp_id).trim()] : null, payXsupStoreBy_(payRead('store'))); if (ndE.length) a.elec_sup_nodate = ndE; }   // 同 handlePayrollCalc
        if (XS) a.sup_elec = paySupportElecDouble_(a.support, XS.byEmp[String(e.emp_id).trim()], PTN ? payHolKeep_(HL, MV) : holDates, elecOn, payXsupStoreBy_(payRead('store')), asOf);   // 與國定假日共用採計時數（Codex B2）
      }
      if (PTN && MV) a.holiday_h = payR2(Math.max(0, payNum(a.holiday_h) - payPtHolMovedOwnH_(c, MV, ym)));   // 同 handlePayrollCalc（計時同期排 L國 抵掉的那天不加倍）
      if (payCompSdNeed_(e, ym, a)) a.comp_sd_forms = payCompSdForms_(PNL_SD_ROWS, st, ym, e, XS ? XS.byEmp[String(e.emp_id).trim()] : null);   // 同日補休＋加班（同 handlePayrollCalc）
      // 跨店請款的加班加成（2026-11-22 a6）：月中估算原本沒有 ot_cross，請款一直少了加成；跟 handlePayrollCalc 同一套（XS 已截到 asOf）
      if (XS && XS.byEmp[String(e.emp_id).trim()]) {
        a.ot_xdays = payOtCrossDays_(c, XS.byEmp[String(e.emp_id).trim()]);
        a.ot_cross = payOtCrossNeed_(c, XS.byEmp[String(e.emp_id).trim()]);
        a.ot_cross_legacy = payOtCrossNeed_(c, XS.byEmp[String(e.emp_id).trim()], true);   // 同 handlePayrollCalc（r5）
      }
    }
    var origLeave = payDateStr(e.leave_date);
    var virtualLeave = (origLeave && origLeave <= asOf) ? origLeave : asOf;
    var eEst = {};
    Object.keys(e).forEach(function (k) { eEst[k] = e[k]; });
    eEst.leave_date = virtualLeave;
    /* 在職 0 天（到 as_of 為止還沒到職、或已離職）又沒有任何資料（核定時數、請假、支援、加扣項、獎金、特休折算；
       同 payroll_calc 不產生列的 payMonthActivity_）→ 跳過，不再整筆算公司負擔健保（1113 紅燈 d2，Eason 2026-11-13 選 A）。有資料的照舊。 */
    if (payRatio(eEst, ym) <= 0 && !payMonthActivity_(a, c.support_error, ym)) return null;
    return payCalcOne(eEst, ym, a, cfg, redDays, LTYPES);
  }).filter(function (r) { return r; });

  var snap = pnlEstimateClassify_(results, master, att, cfg, ym);
  var result = {
    ok: true, ym: ym, store: st,
    as_of: asOf, days_elapsed: daysElapsed, days_in_month: daysInMonth,
    method: (ym === curYm ? 'partial_month_to_date' : 'prior_month_recomputed') +
      '｜底薪與固定津貼＝月薪×(截至 as_of 的在職比例，沿用 payRatio 的到職/離職折算機制，' +
      '虛擬設一個「離職日＝as_of」)；PT/加班/餐費/全勤＝as_of 前已核定工時×費率，並疊上 ' +
      'payroll_input 手動覆蓋的 support/meal_on/full_attend/wage_override 與手動輸入門市的整月 ' +
      '工時（同 handlePayrollCalc 的合併規則，手動覆蓋存在時整筆蓋過打卡歸集，與既有系統一致）；' +
      '勞健保公司負擔/退休金按同一在職比例折算；年終提列＝月提列額×在職比例；跨店支援請款＝' +
      'as_of 前已記錄或手動填寫的支援時數。獎金：ym＝當月時只計入 as_of 前登記的；ym＝上個月時' +
      '不論登記日一律計入（次月才登記很常見）。與 pnlPayroll 定案快照的差異：本端點即時重算、' +
      '不看鎖定狀態。',
    rows: {
      base_ft: snap.base_ft, ot_ft: snap.ot_ft, attend_ft: snap.attend_ft, allow_ft: snap.allow_ft,
      mgr: snap.mgr, meal: snap.meal, other: snap.other, pt: snap.pt,
      bonus_sales: snap.bonus_sales, bonus_perf: snap.bonus_perf, bonus_proj: snap.bonus_proj,
      ins_ft_deduct: snap.ins_ft_deduct, dorm_ft_deduct: snap.dorm_ft_deduct,
      ins_pt_deduct: snap.ins_pt_deduct, dorm_pt_deduct: snap.dorm_pt_deduct,
      co_labor: snap.co_labor, co_health: snap.co_health, co_pension: snap.co_pension,
      co_owner: snap.co_owner, co_group: snap.co_group, ins_self: snap.ins_self, yearend: snap.yearend,
    },
    support: snap.support, total: snap.total,
    not_estimated: ['custom_add', 'custom_ded', 'dorm_income（g.dorm，宿舍收入參考區塊）'],
  };
  if (redDaysMissing) result.red_days_missing = true;   // 損益端看到這個旗標就該顯示提醒（見 issue #46）
  var elecWarnN = results.filter(function (r) { return r.ot_info && (r.ot_info.elec_warn || r.ot_info.elec_sup_warn || r.ot_info.elec_sup_nodate); }).length;
  if (elecWarnN) result.elec_warn_count = elecWarnN;   // 選舉日出勤沒有全額加發的人數（只提醒；估算不會比薪資多算）

  try { cache.put(cacheKey, JSON.stringify(result), PNL_ESTIMATE_CACHE_SEC); } catch (cacheErr) { /* 快取失敗不影響回應 */ }
  return result;
}

/* ═══════════════════ 薪資影子唯讀匯出 payroll_shadow_export（P4-1，2026-11-22） ═══════════════════
 * 給 Mac mini 每天凌晨拉薪資資料做「影子試算」（mini 用同一份 Payroll.gs 算一次、跟這邊的結果逐人逐欄比；只比對、不切換、不影響發薪）。
 * 契約：dzy-mini-playbook docs/clock-to-mini/contracts/p-line-payshadow.md；mini 端 mala-clock-mini mini/payshadow-pull.js、payshadow-whitelist.js。
 *
 * 請求（同既有 payroll_* 格式）：{action:'payroll_shadow_export', admin_key, ym:'YYYY-MM', whitelist_version:'w1'|'w2'}
 *   ・只限總管理金鑰：checkAdmin；帶門市範圍（scope 陣列）的金鑰由 PAY_SCOPE_ADMIN_ONLY 擋（scope_forbidden），主管金鑰、沒金鑰、錯金鑰 → unauthorized。
 *   ・先驗金鑰，再看版本、月份，最後才讀分頁：金鑰不對什麼都不回（月份在不在、分頁在不在、筆數都不回）。
 *   ・ym 只收台北時間「本月往前 3 個月」到「本月」；其他（含未來月份、格式不對）→ bad_ym。
 * 回應：{ok:true, format:'payshadow-v1', whitelist_version, ym, generated_at, counts:{分頁:筆數}, flags:{只有計數}, tables:{分頁:[列]}}
 *   ・每一列都是「照白名單逐欄挑出來組的新物件」（不是拿原列刪欄位）：分頁上多出來的欄、名單外的欄一律不會出現。
 *     分頁上沒有的欄（舊表頭）就不放這個鍵（跟這邊讀到 undefined 一樣）。
 *   ・值只會是字串、數字、布林或 null；日期儲存格一律轉台北日期 'YYYY-MM-DD'。
 *   ・整張回的表與只回 ym 那個月的表見 PAY_SHADOW_TABLES_ 的 month。一次回齊、不分批：分批的話兩次請求之間有人存檔，
 *     拼起來的就不是同一個時間點的資料，影子比對反而會誤判；量超過上限回 too_many_rows、不截斷。
 *   ・錯誤：unauthorized｜scope_forbidden｜whitelist_version_mismatch｜bad_ym｜no_sheet（master／store／run 分頁不存在，帶 table）｜
 *     too_many_rows（帶 table）｜read_failed（開試算表、查分頁、讀格子丟例外；不回任何細節）。
 * ⚠ 完全唯讀：只用 getSheetByName、getLastRow／getLastColumn、getRange(...).getValues() 讀格子（有上限，見 payShadowReadBounded_；不用整張讀的 readSheetAsObjects）；不經 paySheet（分頁不存在會建分頁）、不經 payRead（不進請求內快取）、
 *   不寫任何分頁、不寫指令碼屬性、不建觸發器、不取鎖、不碰 CacheService、不寫 payroll_audit、不重算——
 *   payroll_month 在草稿過期時會自動重算寫回，這支不走那條路：分頁上是什麼就給什麼（過期草稿也照給），沒有就回空陣列。
 *   payroll_ 開頭、不在 DutyFeed.gs 的 DUTY_FEED_PAYROLL_WRITES_ → 自動算唯讀，不記變動。
 * 白名單（Eason 2026-11-21 定案「照建議」）：
 *   w1＝契約草案 v1（§5.3 已同意的 A 類），跟 mini 端目前 payshadow-whitelist.js 的 WHITELIST 逐字相同；
 *   w2＝w1＋契約第 3 節建議同意的 B 類：主檔 name、active；假別參數；每月手填（不抄兩個 label，custom_add_more 只留金額）；
 *       獎金（不抄 label／memo）；留職停薪區間（child 換成代號）；打卡對照。leave_event（結婚／分娩日）先不抄。
 *       選舉假名單 hol_emp（2026-11-23 主管同意，w2 從沒上線過所以直接加進 w2、不開 w3）：只出 ym、date、store、emp_id
 *       ＝計算 payElecRowsOf_／payElecDates_ 用到的全部欄位；name（姓名）、note（主管自填文字）、updated_at 一律不出
 *       （比照 leave_span／leave_event 不抄 name／memo／updated_at）。只回 ym 那個月；分頁不存在＝空陣列（沒有名單是常態，不回 no_sheet）。
 *   兩版都收，讓 mini 端可以晚一步換 w2；要加欄位＝先問 Eason，兩邊一起加、版本號加 1。白名單外的分頁（leave_event、audit、cost_snapshot）一律不抄。 */
const PAY_SHADOW_FORMAT_ = 'payshadow-v1';
const PAY_SHADOW_W1_ = {
  master: ['emp_id', 'is_full_time', 'wage', 'base', 'ot_rate',
    'skill_allow', 'night_allow', 'mgr_allow', 'editor_allow', 'attend_cap', 'meal_allow',
    'labor_ins', 'health_ins', 'group_ins', 'pension', 'co_labor', 'co_health', 'co_pension',
    'dormitory', 'hire_date', 'leave_date', 'store'],
  config: ['key', 'value', 'store'],
  holiday: ['ym', 'red_days', 'dates', 'store'],
  store: ['code', 'name', 'emp_prefix', 'active', 'sort', 'support_group'],
  run: ['ym', 'emp_id', 'store', 'is_full_time', 'ratio', 'total_hours', 'base_hours', 'surplus_hours',
    'ot_paid_hours', 'support_hours', 'support_auto_h', 'gross', 'deduction', 'net', 'as_of'],
  item: ['ym', 'emp_id', 'store', 'item_type', 'item_key', 'qty', 'rate', 'amount', 'source'],
};
const PAY_SHADOW_W2_ = {
  master: PAY_SHADOW_W1_.master.concat(['name', 'active']),
  config: PAY_SHADOW_W1_.config,
  holiday: PAY_SHADOW_W1_.holiday,
  store: PAY_SHADOW_W1_.store,
  /* run 多 status（draft／final）、run_at（這份結果什麼時候算的）：同店月草稿與已鎖並存、草稿過期時，mini 才分得出該拿哪一份比（Codex 217 r1 §4，2026-11-23） */
  run: PAY_SHADOW_W1_.run.concat(['status', 'run_at']),
  item: PAY_SHADOW_W1_.item,
  leave_type: ['code', 'name', 'pay_ratio', 'count_absent', 'offset_shortfall', 'cap_days', 'cap_basis', 'over_ratio',
    'merge_into', 'cap_per_month', 'tenure_months', 'under_ratio', 'active', 'sort', 'store', 'min_unit',
    'window_before', 'window_days', 'window_max', 'count_meal_day', 'attend_effect'],
  input: ['ym', 'emp_id', 'store', 'hours', 'extra_ot', 'personal_h', 'sick_h', 'annual_h', 'menstrual_h', 'disaster_h',
    'holiday_h', 'deduct_days', 'full_attend', 'work_days', 'wage_override', 'dorm_override', 'meal_on',
    'custom_add_amt', 'custom_ded_amt', 'hours_manual', 'support', 'custom_add_more'],
  bonus: ['ym', 'store', 'emp_id', 'bonus_type', 'amount'],
  leave_span: ['emp_id', 'store', 'code', 'child', 'unit', 'start', 'end', 'months', 'days'],
  xmap: ['emp_no', 'pay_store', 'acct_store', 'emp_id', 'not_support', 'state', 'acct_only'],
  hol_emp: ['ym', 'date', 'store', 'emp_id'],   // 不出 name／note／updated_at（2026-11-23 主管同意的前提）
};
/* w3（2026-12-07；主管 11/26「Ａ」＋12/07「甲，都帶」）＝w2＋下面幾樣。全部是影子算薪真的會讀、w2 沒帶的輸入（缺了影子就會算錯，比不出零差異）：
 *   master.job_allow：職務加給（2026-12-02 上線，payCalcOne 等四處用；跟已經抄的 skill_allow 同一類金額）。
 *   holiday 改出 ym 前後各一個月（ym1）：payHolMoved_ 國定假日調移，28 天班表週期跨月時讀鄰月節日列。沒有個資。
 *   store.clock_h：打卡試算表 ID 的 SHA-256 前 16 碼（不出原 ID）。payHasClock／payXsupClockKey_ 只看「有沒有」與「是不是同一份」，雜湊保留這兩個關係；
 *     ID 前後有空白（payClockSS 用原字串開、payXsupClockKey_ 用去空白比，兩者語意會不同）→ 出 '!'（這一格不可用），計入 flags.store_clock_ws。
 *   run_hist：請求月往前 12 個月（ym−12～ym−1）的 run 列，只有 ym、emp_id、store、status、total_hours、support_hours（只有時數與狀態，沒有金額）。
 *     用途：payPtAnnualRatio（計時特休比例，前 12 個月平均工時）、payAnnualInfo 的 paidBefore（看更早的月份是不是已鎖定）。
 *   payout_hist：同期間 payroll_item 裡 item_key＝annual_payout 且金額 > 0 的列，只出 ym、emp_id、store（不出金額）。
 *     用途：paidBefore（離職當月特休折算只發一次：更早已鎖定月份發過就不再發）；計算只看「金額 > 0」。
 *   emp_stores：每位同仁待過哪些計薪單位（工號＋門市，全期間去重；＝payEmpStoresMap 的結果：master、run、input 全部月份）。沒有月份、沒有金額。
 *   props：指令碼屬性，只出 PAY_SHADOW_PROPS_ 白名單逐一列名的鍵（值＝字串或 null）；不是白名單的鍵一律不讀、不出。
 *   marriage_event（主管 12/07「甲，帶」：只帶婚假事件日）：emp_id、store、event_date。來源 payroll_leave_event 裡 code＝marriage 的列；
 *     計算端只有 payLeaveUsedBefore 讀它（payLeaveEventMap(store) 只取 .marriage，Payroll.gs 約 3736、3814）：有結婚日＝那次結婚的期限內跨月累計，
 *     沒有＝預設回看 365 天＋黃字提醒。結婚日不論早晚都會改變結果（有沒有這一列本身就不同），所以整張帶、不切期間。
 *     匯出端先照 payLeaveEventMap 實際的挑法挑好每人一列（同店同人多列＝最後一列贏：計算端的 updated_at 比較因 __u 鍵名寫錯永遠成立，既有缺陷另案；
 *     工號或日期空白／壞掉的列略過），所以不用帶 updated_at；不帶 name、memo（事由文字）、其他種類的事件日（喪假、陪產等：計算路徑不讀）。
 * w1／w2 的回應與改版前逐位元組相同（tests/payroll-shadow-export-w3.test.js 第 1 節）。 */
const PAY_SHADOW_W3_ = (function () {
  const o = {};
  Object.keys(PAY_SHADOW_W2_).forEach(function (t) { o[t] = PAY_SHADOW_W2_[t].slice(); });
  o.master = o.master.concat(['job_allow']);
  o.store = o.store.concat(['clock_h']);
  o.run_hist = ['ym', 'emp_id', 'store', 'status', 'total_hours', 'support_hours'];
  o.payout_hist = ['ym', 'emp_id', 'store'];
  o.emp_stores = ['emp_id', 'store'];
  o.marriage_event = ['emp_id', 'store', 'event_date'];
  o.props = ['key', 'value'];
  return o;
})();
/* w4（2026-12-12；主管 12/10「w4 匯出白名單加健保眷屬人數」）＝w3＋master.health_dep（健保眷屬人數，2026-12-11 上線，payHealthDed_ 讀它算健保自付）。就這一欄，其他表、其他欄一個都沒動。
 *   主檔分頁還沒有 health_dep 欄（沒人填過、欄還沒建）＝不放這個鍵（payShadowPick_／payShadowReadBounded_ 的既有規則），w4 回應就跟 w3 逐欄相同。
 *   值照主檔儲存格原樣出（不轉型、不正規化：「0.0」「-0」「4」照原樣給，解析與上限一樣由計算端 payHdepParse_ 做）。
 *   w1／w2／w3 的回應與改版前逐位元組相同（tests/payroll-shadow-export-w4.test.js）。權限檢查（checkAdmin、PAY_SCOPE_ADMIN_ONLY）、版本與月份檢查一個字沒動。 */
const PAY_SHADOW_W4_ = (function () {
  const o = {};
  Object.keys(PAY_SHADOW_W3_).forEach(function (t) { o[t] = PAY_SHADOW_W3_[t].slice(); });
  o.master = o.master.concat(['health_dep']);
  return o;
})();
/* w5（2026-12-17；主管 12/17 同意「Q3 選甲」：run 與 item 全欄，落地存放）＝w4＋兩張表多四欄，只有讀取匯出，不動任何計算、寫入、鎖定、權限。其他表、其他欄一個都沒動。
 *   run＋ot_info：加班逐日判斷與各種提醒／擋項的 JSON 字串（payCalcOne 的 out.ot_info；鎖月與草稿過期比對讀它）。內容是日期、時數、旗標、門市名稱、打卡帳號、假別名稱；沒有姓名、金額以外的個資。
 *   run＋elec_fp：這份草稿計算時用的選舉假名單指紋（payElecFp_；沒有名單＝空白）。
 *   item＋item_label：明細名稱。**允許清單**（PAY_SHADOW_ITEM_LABEL_KEYS_，逐一列名）：只有 source 剛好是 auto、而且 item_key 在清單內才出；清單外一律不出。
 *     source＝auto 不代表是程式固定文字：custom_add／custom_ded（會計填的 custom_*_label）、獎金類 bonus_*（獎金分頁的 label）、cross_store（支援門市自由填）、
 *     *_leave（假別名稱，會計可改、可新增代碼）、holiday_double（含支援門市名稱）在 payItemRow 一律以 auto 寫入，所以不能只看 source。
 *   item＋memo：備註。允許清單另列（PAY_SHADOW_ITEM_MEMO_KEYS_，只有 ot_rest：固定文字與倍率、時數數字）；其餘一律不出。
 *   兩份清單與每個 item_key 的逐項歸類（附行號）在 docs/payroll-shadow-item-keys-w5.md；程式多一個 item_key 而沒登記在那裡，tests/payroll-shadow-export-w5.test.js 會紅。
 *   刻意不出：run.name（姓名；w2 起主檔已有 master.name，同一個工號對得到，不重複落地）。表上其他欄（銀行帳號、身分證、電話、地址）本來就沒有這幾欄，PAY_SHEETS 沒有；
 *   之後分頁多出來的新欄預設不出（白名單逐一列名），tests/payroll-shadow-export-w5.test.js 會因「沒列在白名單也沒列在刻意不出」而變紅。
 *   要明確帶 whitelist_version:'w5' 才給；w1～w4 的回應與改版前逐位元組相同。權限檢查（checkAdmin、PAY_SCOPE_ADMIN_ONLY）、版本與月份檢查一個字沒動。 */
const PAY_SHADOW_W5_ = (function () {
  const o = {};
  Object.keys(PAY_SHADOW_W4_).forEach(function (t) { o[t] = PAY_SHADOW_W4_[t].slice(); });
  o.run = o.run.concat(['ot_info', 'elec_fp']);
  o.item = o.item.concat(['item_label', 'memo']);
  return o;
})();
/* w6（2026-12-28；主管同日「薪資影子同步也一起做」）＝w5＋一張表 custom_carry（自訂加扣每月沿用，docs/decisions/0007）。其他表、其他欄一個都沒動。
 *   一列＝一筆沿用：ym（請求月）、emp_id、store、side（add＝加薪／ded＝扣款）、amount（元）；同一人同一邊多筆照原順序多列。
 *   有列＝這一邊沿用上個月、金額是判定後的有效值；沒有列＝當月自己填、清掉過、沒有可沿用的、或讀不出來（那邊本來就算 0）。
 *   判定用計算端同一支 payCarryNow_（未鎖定往前推算、已鎖定照鎖定當時記的），資料用這次匯出已經讀進來的列，不另外讀分頁、不經 payRead。
 *   不出：名稱（會計自由輸入）、上個月的工時列金額（維持「非請求月不抄金額」）、custom_own 記號（判定已經做完，不需要）。2026-11 以前＝空表。
 *   run.ot_info 裡的 carry 也帶著名稱：匯出時一律清空，只留金額（payShadowOtInfo_，w5、w6 都經過）。
 *   要明確帶 whitelist_version:'w6' 才給。mini 端不認得 w6 之前只會要 w5。 */
const PAY_SHADOW_W6_ = (function () {
  const o = {};
  Object.keys(PAY_SHADOW_W5_).forEach(function (t) { o[t] = PAY_SHADOW_W5_[t].slice(); });
  o.custom_carry = ['ym', 'emp_id', 'store', 'side', 'amount'];
  return o;
})();
/** w6 判定沿用要多讀、但不輸出的欄（輸出照白名單逐欄挑，這幾欄不會出現）：名稱只看有沒有填、custom_own 是當月作主記號、source 用來排除手動明細。 */
function payShadowCarryCols_(p, wl) {
  const cols = p.cols || wl[p.out];
  if (p.out === 'input') return cols.concat(['custom_add_label', 'custom_ded_label', 'custom_own']);
  return p.out === 'payout_hist' ? cols.concat(['source']) : cols;
}
/** w6 的 custom_carry 表：每家店用同一批列各推算一次（店跟店分開，不互帶）。 */
function payShadowCarryRows_(ym, raw) {
  const runs = raw.run.concat(raw.run_hist), sts = {}, out = [];
  const rd = function (kind) { return kind === 'run' ? runs : kind === 'item' ? raw.payout_hist : raw[kind]; };   // input、master 直接用 raw 那份
  raw.master.concat(raw.run).forEach(function (r) { sts[payStore(r.store)] = true; });
  Object.keys(sts).sort().forEach(function (st) {
    const map = payCarryNow_(ym, st, rd).map;
    Object.keys(map).sort().forEach(function (emp) {
      PAY_CARRY_G_.forEach(function (g) { (map[emp][g] || []).forEach(function (x) { out.push({ ym: ym, emp_id: emp, store: st, side: g, amount: payNum(x[1]) }); }); });
    });
  });
  return out;
}
/** 匯出的 ot_info：carry 裡的名稱（會計自由輸入）清成空白，只留金額；沒有 carry 的照原字串。有 carry 卻解析不了＝空白（不帶原文）。 */
function payShadowOtInfo_(v) {
  if (typeof v !== 'string' || v.indexOf('"carry"') < 0) return v;
  let o;
  try { o = JSON.parse(v); } catch (e) { return ''; }
  if (!o || typeof o !== 'object' || !o.carry) return v;
  const c = o.carry, k = { from: c.from };
  PAY_CARRY_G_.forEach(function (g) { if (Array.isArray(c[g])) k[g] = c[g].map(function (x) { return ['', payNum(x && x[1])]; }); });
  if (Array.isArray(c.off)) k.off = c.off;
  if (c.err) k.err = c.err;   // 固定文字加月份、筆數（payCarryErr_），沒有名稱也沒有原值
  o.carry = k;
  return JSON.stringify(o);
}
/* w5 item_label／memo 的允許清單（逐一列名；清單外的 item_key 含 custom_add、custom_ded、bonus_*、*_leave、cross_store、holiday_double、舊月份 key、未來新增的 key 一律不出）。
 *   label 清單：每個 key 的名稱都是程式內固定文字，或固定文字加數字（倍率、天數、分鐘）。memo 清單：只有 ot_rest 的備註（固定文字加倍率與時數數字）。
 *   要加 key＝先在 docs/payroll-shadow-item-keys-w5.md 查過它的名稱與備註不含任何人填的內容，再兩邊（mini 端不用改，它只收）一起登記。 */
const PAY_SHADOW_ITEM_LABEL_KEYS_ = ['base_salary', 'overtime', 'shortfall_hours', 'ot_w43', 'ot_w53', 'ot_rest', 'ot_rdo', 'ot_hol', 'ot_rdo_h',
  'attend_bonus', 'meal_sub', 'hourly_wage', 'pt_attend_plus', 'pt_tenure_plus', 'pt_annual', 'skill_allow', 'job_allow', 'night_allow', 'mgr_allow',
  'editor_allow', 'annual_payout', 'late_deduct', 'early_deduct', 'absent_deduct', 'labor_ins', 'dormitory', 'health_ins', 'group_ins', 'pension'];
const PAY_SHADOW_ITEM_MEMO_KEYS_ = ['ot_rest'];
function payShadowItemTextOk_(r, keys) { return String(r.source) === 'auto' && keys.indexOf(String(r.item_key)) >= 0; }
/* 匯出的指令碼屬性白名單（逐一列名，不用排除法）：薪資試算路徑（handlePayrollCalc）會讀、而且不是金鑰的開關。
 *   KUANGZHI_FROM：曠職生效日（Code.gs kzFrom_，會動曠職扣款與績效歸零）；PAY_HOL_SOURCE：節日來源（缺節日列時決定回哪一種訊息）。
 *   不出：金鑰類（*_KEY／*_TOKEN／*_SECRET）、PAY_DIR_LIST（總監名單，含姓名；只影響提醒、不動金額）、計時與比對紀錄類（PAY_TIMING、PAY_BATCH_READ*）。
 *   要加一個鍵＝先問主管、兩邊（mini 端白名單）一起加。 */
const PAY_SHADOW_PROPS_ = ['KUANGZHI_FROM', 'PAY_HOL_SOURCE'];
const PAY_SHADOW_HIST_BACK_ = 12;
const PAY_SHADOW_WHITELISTS_ = { w1: PAY_SHADOW_W1_, w2: PAY_SHADOW_W2_, w3: PAY_SHADOW_W3_, w4: PAY_SHADOW_W4_, w5: PAY_SHADOW_W5_, w6: PAY_SHADOW_W6_ };
/* 每張表怎麼讀：month＝'ym' 只回這個月；'win13' 只回 ym 往前 12 個月 ～ 台北本月（手填工時；主管 2026-11-23 定案方案 b＋大腦補請求月之後到本月，見 PAY_SHADOW_INPUT_EARLY_）；false＝整張。need＝分頁不存在要回 no_sheet（其他分頁不存在＝空陣列）。
   max＝筆數上限（超過回 too_many_rows、不截斷）；master／config／store／run 2,000、item 60,000 照契約 4.2b，其餘依各表性質另定。 */
const PAY_SHADOW_TABLES_ = {
  master:     { month: false,   need: true,  max: 2000 },
  config:     { month: false,   need: false, max: 2000 },
  holiday:    { month: 'ym',    need: false, max: 2000 },
  store:      { month: false,   need: true,  max: 2000 },
  run:        { month: 'ym',    need: true,  max: 2000 },
  item:       { month: 'ym',    need: false, max: 60000 },
  leave_type: { month: false,   need: false, max: 2000 },
  input:      { month: 'win13', need: false, max: 60000 },
  bonus:      { month: 'ym',    need: false, max: 20000 },
  leave_span: { month: false,   need: false, max: 5000 },
  xmap:       { month: false,   need: false, max: 5000 },
  hol_emp:    { month: 'ym',    need: false, max: 5000 },
};

function handlePayrollShadowExport(body) {
  if (!checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  const ver = String((body && body.whitelist_version) || '');
  if (!Object.prototype.hasOwnProperty.call(PAY_SHADOW_WHITELISTS_, ver)) return { ok: false, error: 'whitelist_version_mismatch' };
  const ym = String((body && body.ym) || '');
  const curYm = String(todayTaipeiStr()).slice(0, 7);   // 台北本月：月份檢查與手填工時範圍（win13 的上界）共用這一個時鐘
  if (!payShadowYmOk_(ym, curYm)) return { ok: false, error: 'bad_ym' };
  if (ver === 'w3') return payShadowExportW3_(ym, curYm);   // w3 另走一支（w1／w2 下面的程式一個字沒動）
  if (ver === 'w4') return payShadowExportW3_(ym, curYm, 'w4');   // w4＝w3 的讀法與轉換，只有白名單多 master.health_dep（同一支，傳版本）
  if (ver === 'w5') return payShadowExportW3_(ym, curYm, 'w5');   // w5＝w4 的讀法與轉換，白名單多 run.ot_info／elec_fp、item.item_label／memo（人工列不出名稱與備註）
  if (ver === 'w6') return payShadowExportW3_(ym, curYm, 'w6');   // w6＝w5 的讀法與轉換，多一張 custom_carry（自訂加扣沿用的有效金額）
  const wl = PAY_SHADOW_WHITELISTS_[ver];
  const names = Object.keys(wl);
  const raw = {};
  try {
    const ss = getSS();
    /* 第一輪：只查分頁與列數、欄數（getLastRow／getLastColumn），一格都不取值。任何一張超過上限就立刻停（Codex 217 r1 擋項三）。 */
    const shs = {};
    for (let i = 0; i < names.length; i++) {
      const t = names[i], spec = PAY_SHADOW_TABLES_[t];
      const sh = ss.getSheetByName(PAY_SHEET_NAME[t]);
      if (!sh) {
        if (spec.need) return { ok: false, error: 'no_sheet', table: t };
        continue;
      }
      const lr = Number(sh.getLastRow()) || 0, lc = Number(sh.getLastColumn()) || 0;
      if (lc > PAY_SHADOW_MAX_COLS_) return { ok: false, error: 'too_many_rows', table: t, limit: 'cols' };
      if (Math.max(0, lr - 1) > (spec.month ? PAY_SHADOW_RAW_MAX_ROWS_ : spec.max)) return { ok: false, error: 'too_many_rows', table: t, limit: 'rows' };
      shs[t] = { sh: sh, lr: lr, lc: lc };
    }
    /* 第二輪：有上限地讀（表頭 → 月份欄 → 只取需要的列段與欄段）；累計取值格數有預算，超過就停、後面的表不讀。 */
    const budget = { left: PAY_SHADOW_CELL_BUDGET_ };
    var changed = 0;   // 月份欄篩過之後、第二次讀到的那一列月份已不在範圍內 → 丟掉的筆數（Codex 217 r2 新擋項一）
    for (let i = 0; i < names.length; i++) {
      const t = names[i];
      if (!shs[t]) { raw[t] = []; continue; }
      const got = payShadowReadBounded_(shs[t], wl[t], PAY_SHADOW_TABLES_[t], ym, budget, curYm, PAY_SHADOW_REQUIRED_[t] || []);
      if (got.error === 'bad_header') return { ok: false, error: 'bad_header', table: t, missing: got.missing };
      if (got.error) return { ok: false, error: 'too_many_rows', table: t, limit: got.error };
      raw[t] = got.rows;
      changed += got.changed || 0;
    }
  } catch (e) {
    return { ok: false, error: 'read_failed' };
  }
  const tables = {}, counts = {}, flags = { input_support_bad: 0, input_add_more_bad: 0, config_keys_dropped: 0,
                                         rows_changed_during_read: changed, rows_ym_nonstandard: 0 };
  for (let i = 0; i < names.length; i++) {
    const t = names[i], spec = PAY_SHADOW_TABLES_[t];
    let rows = raw[t];
    if (t === 'config') {   // 參數只出薪資計算會讀的鍵（PAY_SHADOW_CONFIG_KEYS_）；其他鍵不出、只計數（Codex 217 r1 殘餘風險）
      rows = rows.filter(function (r) {
        const ok = Object.prototype.hasOwnProperty.call(PAY_SHADOW_CONFIG_KEYS_, String(r && r.key));
        if (!ok) flags.config_keys_dropped++;
        return ok;
      });
    }
    if (spec.month) {
      /* 輸出的月份一律是正規化後的 YYYY-MM（Codex 217 r2 殘餘風險）。計算端對 run／item／holiday／bonus／input 一律用
         String(r.ym) === ym 逐字比：月份格是 Date 或前後有空白的列，Google 本來就不算 → 不出（計入 flags.rows_ym_nonstandard），
         出了反而讓 mini 多算。hol_emp 計算端用 payYmStr_（Date 轉台北年月、去空白）→ 照它正規化後輸出。 */
      rows = rows.filter(function (r) {
        const norm = payShadowYmOf_(r.ym);
        if (t !== 'hol_emp' && String(r.ym) !== norm) { flags.rows_ym_nonstandard++; return false; }
        r.ym = norm;
        return true;
      });
    }
    if (rows.length > spec.max) return { ok: false, error: 'too_many_rows', table: t, limit: 'rows' };
    const childCode = t === 'leave_span' ? payShadowChildCodes_(rows) : null;
    tables[t] = rows.map(function (r) {
      /* 手填工時：請求月那一列照白名單全出；其他月份（早於或晚於請求月）只出 PAY_SHADOW_INPUT_EARLY_（沒有金額） */
      const cols = (t === 'input' && r.ym !== ym) ? PAY_SHADOW_INPUT_EARLY_.filter(function (c) { return wl[t].indexOf(c) >= 0; }) : wl[t];
      return payShadowPick_(t, r, cols, childCode, flags);
    });
    counts[t] = tables[t].length;
  }
  return { ok: true, format: PAY_SHADOW_FORMAT_, whitelist_version: ver, ym: ym,
           generated_at: nowTaipeiIso(), counts: counts, flags: flags, tables: tables };
}

/* ═══ w3 匯出（2026-12-07）：權限、版本、月份檢查都在 handlePayrollShadowExport 做完才進來（只限總管理金鑰 checkAdmin；帶門市範圍的金鑰由 PAY_SCOPE_ADMIN_ONLY 擋）。
 * 讀法跟 w1／w2 同一套：先只查列數欄數、再有上限地讀（payShadowReadBounded_）、累計格數預算；完全唯讀（不經 paySheet／payRead，不寫、不取鎖、不碰快取）。
 * 讀取計畫每一項＝{ out：輸出到哪張表, sheet：讀哪張分頁, cols：要讀的欄（省略＝白名單）, spec }；同一張分頁可以讀不只一次（emp_stores 另讀工號與門市兩欄）。 */
const PAY_SHADOW_W3_READ_ = [
  { out: 'master', sheet: 'master', spec: { month: false, need: true, max: 2000 } },
  { out: 'config', sheet: 'config', spec: { month: false, need: false, max: 2000 } },
  { out: 'holiday', sheet: 'holiday', spec: { month: 'ym1', need: false, max: 2000 } },
  { out: 'store', sheet: 'store', spec: { month: false, need: true, max: 2000 }, cols: ['code', 'name', 'emp_prefix', 'active', 'sort', 'support_group', 'clock_ss_id'] },
  { out: 'run', sheet: 'run', spec: { month: 'ym', need: true, max: 2000 } },
  { out: 'item', sheet: 'item', spec: { month: 'ym', need: false, max: 60000 } },
  { out: 'leave_type', sheet: 'leave_type', spec: { month: false, need: false, max: 2000 } },
  { out: 'input', sheet: 'input', spec: { month: 'win13', need: false, max: 60000 } },
  { out: 'bonus', sheet: 'bonus', spec: { month: 'ym', need: false, max: 20000 } },
  { out: 'leave_span', sheet: 'leave_span', spec: { month: false, need: false, max: 5000 } },
  { out: 'xmap', sheet: 'xmap', spec: { month: false, need: false, max: 5000 } },
  { out: 'hol_emp', sheet: 'hol_emp', spec: { month: 'ym', need: false, max: 5000 } },
  { out: 'run_hist', sheet: 'run', spec: { month: 'hist', need: false, max: 30000 } },
  { out: 'payout_hist', sheet: 'item', spec: { month: 'hist', need: false, max: 200000 }, cols: ['ym', 'emp_id', 'store', 'item_key', 'amount'] },
  { out: 'emp_stores:master', sheet: 'master', spec: { month: false, need: false, max: 2000 }, cols: ['emp_id', 'store'] },
  { out: 'emp_stores:run', sheet: 'run', spec: { month: false, need: false, max: 200000 }, cols: ['emp_id', 'store'] },
  { out: 'emp_stores:input', sheet: 'input', spec: { month: false, need: false, max: 200000 }, cols: ['emp_id', 'store'] },
  { out: 'marriage_event', sheet: 'leave_event', spec: { month: false, need: false, max: 20000 }, cols: ['emp_id', 'store', 'code', 'event_date', 'updated_at'],
    reqRows: ['emp_id', 'store', 'code', 'event_date'] },   // 有資料列才要求（＝payLeaveEventMap 實際讀的欄）；缺欄回 bad_header，不回空陣列冒充「沒有婚假」（Codex w3 第 1 輪觀察，12/08）
];
const PAY_SHADOW_W3_MAX_ = { run_hist: 30000, payout_hist: 20000, emp_stores: 20000, marriage_event: 5000, custom_carry: 20000 };

function payShadowExportW3_(ym, curYm, ver) {
  const W6 = ver === 'w6', CARRY = W6 && payCarryOn_(ym);   // CARRY：請求月有沒有「自訂加扣沿用」（2026-12 起）
  const wl = W6 ? PAY_SHADOW_W6_ : ver === 'w5' ? PAY_SHADOW_W5_ : ver === 'w4' ? PAY_SHADOW_W4_ : PAY_SHADOW_W3_;
  const plan = PAY_SHADOW_W3_READ_;
  const raw = {};
  let changed = 0;
  try {
    const ss = getSS();
    const shs = [];
    for (let i = 0; i < plan.length; i++) {
      const p = plan[i], tName = p.out.split(':')[0];
      const sh = ss.getSheetByName(PAY_SHEET_NAME[p.sheet]);
      if (!sh) {
        if (p.spec.need) return { ok: false, error: 'no_sheet', table: tName };
        shs.push(null); continue;
      }
      const lr = Number(sh.getLastRow()) || 0, lc = Number(sh.getLastColumn()) || 0;
      if (lc > PAY_SHADOW_MAX_COLS_) return { ok: false, error: 'too_many_rows', table: tName, limit: 'cols' };
      if (Math.max(0, lr - 1) > (p.spec.month ? PAY_SHADOW_RAW_MAX_ROWS_ : p.spec.max)) return { ok: false, error: 'too_many_rows', table: tName, limit: 'rows' };
      shs.push({ sh: sh, lr: lr, lc: lc });
    }
    const budget = { left: PAY_SHADOW_CELL_BUDGET_ };
    for (let i = 0; i < plan.length; i++) {
      const p = plan[i], tName = p.out.split(':')[0];
      if (!shs[i]) { raw[p.out] = []; continue; }
      const req = p.out.indexOf('emp_stores:') === 0 ? [] : p.reqRows ? (shs[i].lr >= 2 ? p.reqRows : []) : (PAY_SHADOW_REQUIRED_[p.sheet] || []);   // reqRows：分頁不存在或只有表頭＝空陣列
      const got = payShadowReadBounded_(shs[i], CARRY ? payShadowCarryCols_(p, wl) : p.cols || wl[p.out], p.spec, ym, budget, curYm, req);
      if (got.error === 'bad_header') return { ok: false, error: 'bad_header', table: tName, missing: got.missing };
      if (got.error) return { ok: false, error: 'too_many_rows', table: tName, limit: got.error };
      raw[p.out] = got.rows;
      changed += got.changed || 0;
    }
  } catch (e) {
    return { ok: false, error: 'read_failed' };
  }
  const flags = { input_support_bad: 0, input_add_more_bad: 0, config_keys_dropped: 0, rows_changed_during_read: changed, rows_ym_nonstandard: 0, store_clock_ws: 0 };
  const tables = {}, counts = {};
  const specOf = {};
  plan.forEach(function (p) { if (p.out.indexOf(':') < 0) specOf[p.out] = p.spec; });
  /* w2 那幾張：轉換規則跟 handlePayrollShadowExport 逐條相同（參數鍵白名單、月份正規化、手填工時早期欄、留停子女代號） */
  const BASE = Object.keys(PAY_SHADOW_W2_);
  for (let i = 0; i < BASE.length; i++) {
    const t = BASE[i], spec = specOf[t];
    let rows = raw[t];
    if (t === 'config') {
      rows = rows.filter(function (r) {
        const ok = Object.prototype.hasOwnProperty.call(PAY_SHADOW_CONFIG_KEYS_, String(r && r.key));
        if (!ok) flags.config_keys_dropped++;
        return ok;
      });
    }
    if (spec.month) {
      rows = rows.filter(function (r) {
        const norm = payShadowYmOf_(r.ym);
        if (t !== 'hol_emp' && String(r.ym) !== norm) { flags.rows_ym_nonstandard++; return false; }
        r.ym = norm;
        return true;
      });
    }
    if (rows.length > spec.max) return { ok: false, error: 'too_many_rows', table: t, limit: 'rows' };
    const childCode = t === 'leave_span' ? payShadowChildCodes_(rows) : null;
    tables[t] = rows.map(function (r) {
      const cols = (t === 'input' && r.ym !== ym) ? PAY_SHADOW_INPUT_EARLY_.filter(function (c) { return wl[t].indexOf(c) >= 0; })
        : (t === 'item' && (ver === 'w5' || W6)) ? wl[t].filter(function (c) { return (c !== 'item_label' || payShadowItemTextOk_(r, PAY_SHADOW_ITEM_LABEL_KEYS_)) && (c !== 'memo' || payShadowItemTextOk_(r, PAY_SHADOW_ITEM_MEMO_KEYS_)); })   // w5：名稱與備註走允許清單（source 剛好是 auto 且 item_key 在清單內才出）；source＝auto 的列也可能含會計自填文字
        : wl[t].filter(function (c) { return c !== 'clock_h'; });
      const o = payShadowPick_(t, r, cols, childCode, flags);
      if (t === 'store') o.clock_h = payShadowClockH_(r.clock_ss_id, flags);
      if (t === 'run' && o.ot_info) o.ot_info = payShadowOtInfo_(o.ot_info);
      return o;
    });
    counts[t] = tables[t].length;
  }
  function ymStd(r) {
    const norm = payShadowYmOf_(r.ym);
    if (String(r.ym) !== norm) { flags.rows_ym_nonstandard++; return false; }
    return true;
  }
  /* run_hist：月份不標準的列不出（同 run）；只出白名單 6 欄 */
  tables.run_hist = raw.run_hist.filter(ymStd).map(function (r) { return payShadowPick_('run_hist', r, wl.run_hist, null, flags); });
  /* payout_hist：item_key＝annual_payout 且金額 > 0（paidBefore 同一個條件）；只出 ym、emp_id、store */
  tables.payout_hist = raw.payout_hist.filter(function (r) { return ymStd(r) && String(r.item_key) === 'annual_payout' && payNum(r.amount) > 0; })
    .map(function (r) { return payShadowPick_('payout_hist', r, wl.payout_hist, null, flags); });
  /* emp_stores：payEmpStoresMap 同一個算法（String(工號) × payStore(門市)，master、run、input 全部列），去重、照工號再門市排序 */
  const seen = {}, pairs = [];
  ['emp_stores:master', 'emp_stores:run', 'emp_stores:input'].forEach(function (k) {
    raw[k].forEach(function (r) {
      const id = String(r.emp_id), st = payStore(r.store), key = id + '|' + st;
      if (seen[key]) return;
      seen[key] = true; pairs.push({ emp_id: id, store: st });
    });
  });
  pairs.sort(function (a, b) { return a.emp_id.localeCompare(b.emp_id) || a.store.localeCompare(b.store); });
  tables.emp_stores = pairs;
  /* marriage_event：照 payLeaveEventMap 實際的挑法（code、工號去空白，code 大小寫照原樣只認 marriage；工號、日期空白或壞掉略過；同店同人多列＝最後一列贏），每人一列。
   * 為什麼不看 updated_at：計算端 payLeaveEventMap 比的是 out[emp][code].__u，但寫進去的是 out[emp][code + '__u']，比較永遠成立＝實際最後一列贏
   * （既有缺陷，正式計薪，另案、這裡不改）；匯出要跟計算端看到的一樣（驗收 12/08）。 */
  const mar = {}, marKeys = [];
  raw.marriage_event.forEach(function (r) {
    const emp = String(r.emp_id || '').trim(), code = String(r.code || '').trim(), d = payDateStr(r.event_date);
    if (!emp || code !== 'marriage' || !d) return;
    const st = payStore(r.store), k = st + '|' + emp;
    if (!mar[k]) marKeys.push(k);
    mar[k] = { emp_id: emp, store: st, event_date: d };   // 最後一列贏（＝payLeaveEventMap 實際行為）
  });
  marKeys.sort();
  tables.marriage_event = marKeys.map(function (k) { return { emp_id: mar[k].emp_id, store: mar[k].store, event_date: mar[k].event_date }; });
  /* props：只讀白名單上的鍵（逐一 getProperty，不用 getProperties） */
  try {
    const P = PropertiesService.getScriptProperties();
    tables.props = PAY_SHADOW_PROPS_.map(function (k) { const v = P.getProperty(k); return { key: k, value: v === null || v === undefined ? null : String(v) }; });
  } catch (e) {
    return { ok: false, error: 'read_failed' };
  }
  if (W6) tables.custom_carry = CARRY ? payShadowCarryRows_(ym, raw) : [];
  const extra = ['run_hist', 'payout_hist', 'emp_stores', 'marriage_event'].concat(W6 ? ['custom_carry'] : []);
  for (let i = 0; i < extra.length; i++) {
    if (tables[extra[i]].length > PAY_SHADOW_W3_MAX_[extra[i]]) return { ok: false, error: 'too_many_rows', table: extra[i], limit: 'rows' };
  }
  extra.concat(['props']).forEach(function (t) { counts[t] = tables[t].length; });
  return { ok: true, format: PAY_SHADOW_FORMAT_, whitelist_version: W6 ? 'w6' : ver === 'w5' ? 'w5' : ver === 'w4' ? 'w4' : 'w3', ym: ym,
           generated_at: nowTaipeiIso(), counts: counts, flags: flags, tables: tables };
}
/** 打卡試算表 ID → SHA-256 前 16 碼（小寫十六進位）；空白＝''；前後有空白＝'!'（計入 flags.store_clock_ws，見 PAY_SHADOW_W3_ 註解）。不出原 ID。 */
function payShadowClockH_(v, flags) {
  const s = v === null || v === undefined ? '' : String(v);
  if (s === '') return '';
  if (s.trim() !== s) { if (flags) flags.store_clock_ws++; return '!'; }
  const b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  let h = '';
  for (let i = 0; i < 8; i++) h += ('0' + ((b[i] + 256) % 256).toString(16)).slice(-2);
  return h;
}

/* 讀取上限（Codex 217 r1 擋項三，2026-11-23）：
   ・PAY_SHADOW_MAX_COLS_：任何一張表欄數 > 60 → too_many_rows（limit:'cols'），不取值。薪資分頁最寬的是 run／input（PAY_SHEETS 不到 40 欄），留一倍餘裕。
   ・整張回的表：列數（扣表頭）> 該表 max → 不取值就回（limit:'rows'）。
   ・分月份的表：列數 > PAY_SHADOW_RAW_MAX_ROWS_（200,000）→ 不取值就回；沒超過先只讀「表頭＋月份那一欄」，篩出這次要的列，
     超過該表 max 就停；再只讀「第一筆到最後一筆符合的列」×「白名單欄位所在的欄段」。
   ・PAY_SHADOW_CELL_BUDGET_：一次請求累計取值格數上限 3,000,000（＝Google 試算表單一檔 1,000 萬格上限的 3 成）；每次取值前先扣，不夠就停（limit:'cells'）。
   月份篩選只能縮到「列段」：同一月份的列不保證排在一起（重算是整段刪掉再接在最後），列段中間夾的別月份列照樣會被取值、再丟掉。 */
const PAY_SHADOW_MAX_COLS_ = 60;
const PAY_SHADOW_RAW_MAX_ROWS_ = 200000;
const PAY_SHADOW_CELL_BUDGET_ = 3000000;

/* 參數表只出這些鍵＝計算真的會讀的：PAY_CONFIG_DEFAULT 全部（含 payCfgPos_ 的分母類）＋ot_meal_fixed（伙食費，算進月工資，payCfgNum）＋
   公司負擔五項 PNL_CO_ITEMS（人事成本用）。鍵要逐字相同（payConfig 也是逐字比 r.key）。日後計算多讀一個參數鍵，要在這裡加，否則影子會少那個鍵。 */
const PAY_SHADOW_CONFIG_KEYS_ = (function () {
  const o = {};
  PAY_CONFIG_DEFAULT.forEach(function (d) { o[d[0]] = true; });
  ['ot_meal_fixed', 'co_labor', 'co_health', 'co_pension', 'co_owner', 'co_group'].forEach(function (k) { o[k] = true; });
  return o;
})();

/** 有上限地讀一張表 → {rows:[{欄:值}], changed}｜{error:'rows'|'cells'}｜{error:'bad_header', missing:[欄名]}。
 *  只放白名單的欄（與 readSheetAsObjects 同語意：同名欄後面的蓋前面的、沒有的欄＝undefined）。
 *  必要欄（PAY_SHADOW_REQUIRED_）有任何一個不在表頭 → bad_header（不回空物件列、也不回空陣列冒充「沒有資料」；Codex 217 r2 新擋項二）。
 *  分月份的表：先讀月份欄篩列號，第二次讀列段時再對「實際讀到的那一列」驗一次月份，不在範圍內就丟掉、計 changed（Codex 217 r2 新擋項一）。 */
function payShadowReadBounded_(info, cols, spec, ym, budget, curYm, required) {
  const sh = info.sh, lr = info.lr, lc = info.lc;
  if (lr < 1 || lc < 1) return { rows: [], changed: 0 };
  function take(r, c, nr, nc) {
    budget.left -= nr * nc;
    if (budget.left < 0) return null;
    return sh.getRange(r, c, nr, nc).getValues();
  }
  const head = take(1, 1, 1, lc);
  if (!head) return { error: 'cells' };
  const at = {};   // 欄名 → 欄號（1 起算；同名取最後一欄）
  head[0].forEach(function (h, i) { at[String(h)] = i + 1; });
  const missing = (required || []).filter(function (c) { return at[c] === undefined; });
  if (missing.length) return { error: 'bad_header', missing: missing };
  if (lr < 2) return { rows: [], changed: 0 };
  const want = cols.slice();
  if (spec.month && want.indexOf('ym') < 0) want.push('ym');
  const idx = want.filter(function (c) { return at[c] !== undefined; }).map(function (c) { return at[c]; });
  let r0 = 2, r1 = lr, keep = null;
  if (spec.month) {
    const ymCol = take(2, at.ym, lr - 1, 1);
    if (!ymCol) return { error: 'cells' };
    keep = {};
    let n = 0;
    ymCol.forEach(function (row, i) {
      if (!payShadowInRange_({ ym: row[0] }, spec.month, ym, curYm)) return;
      keep[i + 2] = true; n++;
      if (n === 1) r0 = i + 2;
      r1 = i + 2;
    });
    if (n > spec.max) return { error: 'rows' };
    if (!n) return { rows: [], changed: 0 };
  }
  const c0 = Math.min.apply(null, idx), c1 = Math.max.apply(null, idx);
  const vals = take(r0, c0, r1 - r0 + 1, c1 - c0 + 1);
  if (!vals) return { error: 'cells' };
  const names = Object.keys(at).filter(function (k) { return want.indexOf(k) >= 0; });
  const rows = [];
  let changed = 0;
  vals.forEach(function (v, i) {
    if (keep && !keep[r0 + i]) return;
    if (spec.month && !payShadowInRange_({ ym: v[at.ym - c0] }, spec.month, ym, curYm)) { changed++; return; }   // 兩次讀取之間月份被改掉
    const o = {};
    names.forEach(function (k) { o[k] = v[at[k] - c0]; });
    rows.push(o);
  });
  return { rows: rows, changed: changed };
}
/* 每張表的必要欄（白名單裡的邏輯欄名）：分月份的表要有 ym，再加計算用來對人／對鍵的欄。表頭缺任何一個 → bad_header。 */
const PAY_SHADOW_REQUIRED_ = {
  master: ['emp_id'], config: ['key', 'value'], holiday: ['ym'], store: ['code'],
  run: ['ym', 'emp_id'], item: ['ym', 'emp_id'], leave_type: ['code'], input: ['ym', 'emp_id'],
  bonus: ['ym', 'emp_id'], leave_span: ['emp_id'], xmap: ['emp_id'], hol_emp: ['ym', 'emp_id'],
};

/** ym 合法＝YYYY-MM（月份 01–12），且在 cur（台北本月）往前 3 個月到 cur 之間。 */
function payShadowYmOk_(ym, cur) {
  const a = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ym), b = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(cur);
  if (!a || !b) return false;
  const diff = (Number(b[1]) * 12 + Number(b[2])) - (Number(a[1]) * 12 + Number(a[2]));
  return diff >= 0 && diff <= 3;
}

/** 這一列的月份（字串去頭尾空白；日期儲存格＝台北日期的年月；其他＝''）。 */
function payShadowYmOf_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return payTaipeiYmd_(v.getTime()).slice(0, 7);
  return v == null ? '' : String(v).trim();
}

function payShadowInRange_(r, mode, ym, curYm) {
  if (!mode) return true;
  const m = payShadowYmOf_(r && r.ym);
  if (mode === 'ym') return m === ym;
  /* w3 才用的兩種（2026-12-07）：ym1＝ym 前後各一個月；hist＝ym−12～ym−1。月份要嚴格 YYYY-MM（01–12）。 */
  if (mode === 'ym1' || mode === 'hist') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return false;
    const d = (Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7))) - (Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)));
    return mode === 'ym1' ? (d >= -1 && d <= 1) : (d >= -PAY_SHADOW_HIST_BACK_ && d <= -1);
  }
  /* win13：ym 往前 12 個月 ～ 台北本月 curYm（含兩端）。月份要嚴格 YYYY-MM（01–12）；2026-00 這種、晚於本月（預先填的下個月）不回。
     curYm 沒給（不該發生）＝上界就是 ym。 */
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return false;
  function n(s) { return Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)); }
  const hi = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(curYm || '')) && n(curYm) > n(ym) ? n(curYm) : n(ym);
  return n(m) >= n(ym) - PAY_SHADOW_INPUT_BACK_ && n(m) <= hi;
}
/* 手填工時的範圍與早期月份欄位（主管 2026-11-23 定案方案 b「只抄最近 12 個月、舊月份不抄金額」）：
   ・往前幾個月：13 個月（ym−12～ym）。計算端讀請求月以前手填列的只有兩處：
     ①payLeaveUsedBefore（曆年上限）：同年 1 月～上個月 → 最早 ym−11；
     ②payAnnualInfo 的 usedIn（週年制特休）：週年期 [ps, pe)。本期 q＝payAnnualQuota(到職日, ym) 的 ps 最早 ym−11；
       但屆滿折算 settle 與離職當月改用的上一期＝payAnnualQuota(到職日, 上個月)，ps 最早落在 ym−12
       （例：11/15 到職、ym＝2026-11 → settle.ps＝2025-11-15，2025-11 的 annual_h 依 payAnnualManualShare_ 可能算進去）。所以要 13 個月。
   ・早於請求月的列只出：工號、門市、月份、hours_manual（payInputSupportOnly_ 判斷「僅 support」列）、
     五個假別時數（payLeaveUsedBefore 的 legacyCol 與 usedIn 的 annual_h）。計算端讀早期列只用到這些，沒有任何金額欄。
   ・與計算端的差異：計算端月份只驗 /^\d{4}-\d{2}$/（收 2026-00）；這裡嚴格到 01–12，所以萬一手填表真有 2026-00 這種列（寫入端
     handlePayrollInputSet 也只驗兩位數），Google 會把它算進當年的曆年上限、mini 不會 → 影子會出差異（寧可報差異，不送不合理的月份）。
   ・請求月之後到台北本月的列也出（只出上面那 10 欄、沒有金額；大腦 2026-11-23 依主管「非請求月不抄金額」原則定案）：
     Google 回頭重算舊月份時，usedIn 的週年期 [ps, pe) 會算到請求月之後月份的 annual_h（只有這一欄；payLeaveUsedBefore 只看請求月以前）。
     晚於本月的列（預先填的）不出。請求月＝本月時沒有「之後」的列。 */
const PAY_SHADOW_INPUT_BACK_ = 12;
/* support 不在早期欄（Codex 217 r2）：計算讀非請求月的手填列從不讀 support 的內容——「僅 support 列」的判斷 payInputSupportOnly_
   只看 hours_manual（'0'＝僅 support）。support 內層有費率、金額，非請求月不帶金額 → 整欄不出（9 欄）。 */
const PAY_SHADOW_INPUT_EARLY_ = ['ym', 'emp_id', 'store', 'hours_manual', 'personal_h', 'sick_h', 'menstrual_h', 'disaster_h', 'annual_h'];

/** 一格的值 → 字串／數字／布林／null（日期儲存格＝台北 'YYYY-MM-DD'；NaN／Infinity＝null；其他型別轉字串）。 */
function payShadowVal_(v) {
  if (v === null || v === undefined) return null;
  if (Object.prototype.toString.call(v) === '[object Date]') { const s = payTaipeiYmd_(v.getTime()); return s || null; }
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  return String(v);
}

/** 照白名單逐欄挑出來組新物件。分頁上沒有這一欄（undefined）＝不放這個鍵。 */
function payShadowPick_(table, r, cols, childCode, flags) {
  const o = {};
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i];
    if (!r || r[c] === undefined) continue;
    let v = r[c];
    // 2026-12 起金額嚴格認：計薪端不算的壞值，這裡不可以變成 900 送出去
    if (table === 'input' && (c === 'custom_add_amt' || c === 'custom_ded_amt') && payCarryOn_(r.ym) && payCarryErr_(c === 'custom_ded_amt' ? r : Object.assign({}, r, { custom_add_more: '' }), c === 'custom_ded_amt' ? 'ded' : 'add')) v = '!';   // 壞掉的金額不送原文（可能是人打的字）
    else if (table === 'input' && c === 'custom_add_more') { v = payCarryOn_(r.ym) && payCarryMoreErr_(v) ? '!' : payShadowAddMore_(v); if (flags && (v === '!' || v === '{}')) flags.input_add_more_bad++; }
    else if (table === 'input' && c === 'support') { v = payShadowSupport_(v); if (flags && (v === '!' || v === '{}')) flags.input_support_bad++; }
    else if (table === 'leave_span' && c === 'child') v = childCode[payShadowChildKey_(r)] || '';
    else if (table === 'run' && c === 'run_at' && Object.prototype.toString.call(v) === '[object Date]') { o[c] = payShadowTs_(v); continue; }
    o[c] = payShadowVal_(v);
  }
  return o;
}

/* 跨店支援（手填工時 support 欄，JSON 字串）：內層每個物件也逐欄挑，只留計算會讀的鍵（Codex 217 r1 擋項二，2026-11-23）。
   會讀的鍵：store／code（paySupportCode_ 認門市）、hours、rate、amount（payCalcOne 支援加項、payMergeSupport_、國定假日／選舉日加倍）、
   auto（payXsupIsAuto_）、keep／auto_h（payMergeSupport_ 差異不再提醒）、cross（handlePayrollGet 濾掉跨品牌列）。＝paySupportStrip_ 存檔白名單＋auto、cross。
   值只留字串／數字／布林／null（物件、陣列一律丟掉）。2026-11 生效前的支援是原樣存的，內層多出來的鍵（例：電話）不送出。
   解析不了 → '!'、解析得了但不是陣列 → '{}'（照樣解析不了／照樣不是陣列，計算端一樣走 support_error；不帶原文），並計入 flags.input_support_bad；
   陣列裡不是物件的元素 → null（計算端 payNum(null.hours) 前都先判 x &&，跟原值一樣不算）。 */
const PAY_SHADOW_SUPPORT_KEYS_ = ['store', 'code', 'hours', 'rate', 'amount', 'auto', 'keep', 'auto_h', 'cross'];
function payShadowSupport_(v) {
  if (v === '' || v == null) return v;
  let arr;
  try { arr = JSON.parse(String(v)); } catch (e) { return '!'; }
  if (!Array.isArray(arr)) return '{}';
  return JSON.stringify(arr.map(function (x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
    const o = {};
    PAY_SHADOW_SUPPORT_KEYS_.forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(x, k)) return;
      const y = x[k];
      if (y === null || typeof y === 'string' || typeof y === 'boolean') o[k] = y;
      else if (typeof y === 'number') o[k] = isFinite(y) ? y : null;
    });
    return o;
  }));
}

/** 時間儲存格 → 台北 'YYYY-MM-DDTHH:mm:ss+08:00'（run_at 被試算表轉成日期時不能只留日期）。 */
function payShadowTs_(d) {
  const ms = d.getTime();
  if (typeof ms !== 'number' || isNaN(ms)) return null;
  const t = new Date(ms + 8 * 3600000);
  return t.getUTCFullYear() + '-' + ('0' + (t.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + t.getUTCDate()).slice(-2) + 'T' +
    ('0' + t.getUTCHours()).slice(-2) + ':' + ('0' + t.getUTCMinutes()).slice(-2) + ':' + ('0' + t.getUTCSeconds()).slice(-2) + '+08:00';
}

/** 第二筆以後的自訂加薪（JSON 字串）只留金額：[{label, amt}] → [{amt: payNum(amt)}]，筆數與順序不變（名目文字不送出）。
 *  這邊的計算只看 payNum(x.amt)，所以照樣算得出一樣的金額；空白照原樣（''）；
 *  解析不了 → '!'（照樣解析不了，不帶原文）；解析得了但不是陣列 → '{}'（照樣不是陣列）。 */
function payShadowAddMore_(v) {
  if (v === '' || v == null) return v;
  let arr;
  try { arr = JSON.parse(String(v)); } catch (e) { return '!'; }
  if (!Array.isArray(arr)) return '{}';
  return JSON.stringify(arr.map(function (x) { return x && typeof x === 'object' ? { amt: payNum(x.amt) } : null; }));
}

/** 留職停薪區間的子女標記：這邊只拿來分「同一人的哪一個子女」（payParentalUsage 的 slot，去頭尾空白、空白＝(未指定)）。
 *  換成代號：同一人的不同子女依原值排序編 c1、c2…，空白（含 '(未指定)'）一律空白；不送原值、也不用可被猜回的雜湊。 */
function payShadowChildKey_(r) {
  const c = String((r && r.child) == null ? '' : r.child).trim();
  return c && c !== '(未指定)' ? String(r.emp_id) + '\u0000' + c : '';
}
function payShadowChildCodes_(rows) {
  const byEmp = {};
  rows.forEach(function (r) {
    const k = payShadowChildKey_(r);
    if (!k) return;
    const e = String(r.emp_id);
    (byEmp[e] = byEmp[e] || {})[k] = true;
  });
  const out = {};
  Object.keys(byEmp).forEach(function (e) {
    Object.keys(byEmp[e]).sort().forEach(function (k, i) { out[k] = 'c' + (i + 1); });
  });
  return out;
}
