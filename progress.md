# 總監排班 第一包：薪資頁免打卡（progress）

接手的人先讀這份。最後更新：2026-12-01 晚（資深工程師）。

## 任務
- 開工確認頁（主管已同意，唯一依據）：`~/加盟名單平台/_brain_out/director-sched-1201/kickoff.html`
- 設計全文：同資料夾 `proposal.md`；本包照第 523–568 行「第 0 包結果併入：薪資端怎麼認總監（改寫 D 段）」的做法 ④。
- 第二包（營運系統把總監帶進總部班表，mala-store-ops）由另一位做，本包不碰。
- 原則：**只顯示，不改任何人的實發金額**（主管「甲，只顯示」）。

## 分支與 PR
| repo | worktree | 分支 | 基準 |
|---|---|---|---|
| mala-clock-in | `~/dev/_wt/director-pay-1201` | `feat/director-pay-exempt` | origin/main 6d760db |
| dzy（平台正本） | `~/dev/_wt/director-pay-1201-dzy` | `feat/director-pay-list` | origin/main f26f3ff |

平台的 `apps-script/platform/StaffClock.gs` 正本在 dzy；dzy-minikit `apps/dzy-platform/gas/StaffClock.gs` 是 `kit/bin/sync-gas.sh` 照 `app.json` 的 `gasSource` 同步過去的複本，**本包沒改 minikit**，部署時由大腦跑 sync-gas。

## 規則白話版（紅燈類：改之前先寫）
1. **名單從哪來**：管理系統在職同仁，單位是總部三個（dzy-hq、mala-hq、mzt-hq），職稱是 hm／odir／bd／ceo／gm／chair（＝營運系統 `HQ_DIRECTOR_TITLES` 去掉廚藝總監 rdd；主管「廚藝總監不用」）。
2. **怎麼送到薪資**：沿用「打卡對照」同一條路：薪資頁打開 → 對照超過 6 小時沒同步 → 前端向管理系統要 `payroll_dzy_xmap`（平台 `payrollXmap`）→ 回應多一欄 `directors` → 前端連同對照一起送 `payroll_xmap_set` → 薪資後端存進指令碼屬性 `PAY_DIR_LIST`。
   - 管理系統只在「全部門市」或負責門市含 HQ／MZTHQ／SSLHQ 的人呼叫時才給名單；薪資端也照同一個條件才存。
   - 舊快照不蓋新快照；名單最多 100 筆。
3. **怎麼認人**：薪資主檔裡計薪單位是 HQ／MZTHQ／SSLHQ 的列（在職、停用都算），姓名去掉頭尾空白後完全相同、而且剛好一列，才算這位總監。比法跟請假只有姓名時的 `payLeavePicker_` 一樣（`String(name).trim()`），不另做全形半形、中間空白轉換。
   - 同名兩列以上、兩位總監對到同一列、寫法不同（全形半形或中間空白）、主檔沒有這個人 → 不認，照現狀顯示，薪資頁出提醒（只提示、不擋鎖定）。
4. **認出來之後**（只在 2026-11 起的逐日算法月份、而且正在算的是 HQ／MZTHQ／SSLHQ）：
   - 不列「有排班沒來」（`ot_info.no_show=[]`、`absent_alert=false`、`absent_streak=0`）。
   - 正職、本店核定時數 0、支援時數 0 → `ot_info.dir_exempt=true` → 薪資頁「超時／不足」顯示「免打卡」，CSV／Excel 匯出那欄也寫「免打卡」。
   - 有時數的總監照實顯示超時／不足（只是不列有排班沒來）。
5. **不動的**：應發、扣款、實付、每個薪資項目、`surplus_hours`、`base_hours`、`ot_paid_hours`、鎖月檢查（班表查不到、有打卡沒核定…）全部照舊。
6. **名單讀不到／沒同步過／是空的** → 什麼都不做，所有輸出跟改版前逐位元組相同。

## 手算對照（測試 `tests/director-exempt.test.js` 都有）
2026-12：31 天、紅字天數 9 → 正職基本工時 (31−9)×8＝176。
| # | 情境 | 改版前 | 改版後 |
|---|---|---|---|
| C1 | MZTHQ 主檔「總監甲」正職、0 小時、班表平日 W | 超時／不足 −176 紅字；有排班沒來、連續缺勤警示 | 金額同；surplus_hours 仍 −176；畫面「免打卡」；不列有排班沒來 |
| C2 | 「總監戊」核定 16 小時 | −160 | 金額同；仍顯示 −160（有時數不標免打卡）；不列有排班沒來 |
| C3 | 「總監辛」MZTHQ 在職一列＋SSLHQ 停用一列同名 | — | 不認（同名 2 列），整列逐字同改版前；提醒「同名 2 位」 |
| C4 | 「董事長己」主檔沒有 | — | 不認；灰字提醒「找不到同名的人（不在這裡發薪就不用處理）」 |
| C5 | 廚藝總監「廚藝庚」（rdd），總部主檔就算有同名 | — | 不認（職稱一律排除），名單也不存 |
| C6 | 光復 SSLGF 也有一位「總監甲」 | — | 算光復時完全不受影響（只看三個總部計薪單位） |
| C7 | 撞號：主檔 HQ-13＝總監丁，別人週六 8 小時核定落在 HQ-13 | 應發 92500、實付 92500 | 完全相同；有時數不標免打卡；班表照樣查不到 |
| C8 | 名單「總 監甲」（中間空白）／「總監乙２」（全形） | — | 不認；提醒「寫法不同」 |
| C9 | 六種情境（正職、計時、有加班、有請假、例假出勤、國定假日出勤），總監甲本身符合 | 應發／扣款／實付見測試輸出 | 每個薪資項目、全店每人逐字相同 |

## 改了哪些地方（函式名）
mala-clock-in
- `apps-script/Payroll.gs`
  - `handlePayrollXmapSet`：尾端多一行，帶 `directors` 時呼叫 `payDirSave_`，回應多 `directors` 欄（沒帶＝回應同改版前）。
  - 新增（緊接 `handlePayrollXmapGet` 之後）：`PAY_DIR_PROP_`、`PAY_DIR_STORES_`、`PAY_DIR_MAX_`、`payDirList_`、`payDirSave_`、`payDirMatch_`、`payDirApply_`、`payDirWarnView_`。
  - `handlePayrollCalc`：國定假日缺口提示（hol_gap）那段之後、請款逐筆（xsup）之前加一段總監免打卡。
  - `handlePayrollMonth`：`hol_sched_gap` 那行前面加一行 `dir_warn`。
- `payroll.html`
  - `syncXmap`：管理系統有給 `directors`（陣列）才一起送。
  - `renderRun`：「超時／不足」那格 `(r.ot_info&&r.ot_info.dir_exempt)` → 灰字「免打卡」（直接寫判斷、不另包函式：既有測試會單獨抽 renderRun／匯出函式跑）。
  - 新增 `dirWarnRows`（放在 `OT_MONTH_CAP` 宣告後）。
  - `renderOtInfo`：同名提醒後面加 `dirWarnRows(DIR_WARN)`。
  - `exportCSV`、Excel 匯出：超時／不足欄 dir_exempt 時寫「免打卡」。
  - 全域 `DIR_WARN`；`loadMonth` 讀 `r.dir_warn`。
- `payroll-guide.html`：「不擋鎖定，但要看過的提醒」加一行總監免打卡說明。
- `tests/director-exempt.test.js`（新）、`tests/helpers/dir-exempt-strip.js`（新：把本包在 Payroll.gs 加的 4 處拿掉＝6d760db 逐位元組相同）。
- `tests/comp-xstore.test.js` 第 8 段、`tests/att-save-no-freeze.test.js` §7：改動範圍清點前先用 dir-exempt-strip 拿掉本包那 4 處（同既有 comp-ot-strip 的慣例）。

dzy
- `apps-script/platform/StaffClock.gs`：新增 `PAY_DIR_UNITS`、`PAY_DIR_TITLES`、`PAY_DIR_PAY_STORES`、`payDirBuild_`；`handlePayrollXmap_` 回應多 `directors`。
- `test/payroll-xmap.test.mjs`：加名單測試。

## 決定紀錄
- 綠：名單存指令碼屬性，不新開分頁（新分頁要動鏡像、影子匯出、備份清單等共用段落；屬性有前例 `PAY_HOL_PUB_PROP_`）。
- 綠：提醒只在逐日算法月份、三個總部計薪單位顯示。
- 綠：「寫法不同」的提醒借用既有 `payKzNm_`（NFKC＋去空白）只用來判斷要不要說「寫法不同」，認人本身只用 trim。
- 綠：`payroll.html` 的 `renderOtInfo` 用 `typeof DIR_WARN` 防呆（既有測試只抽這支函式出來跑）。

## 待主管決定（停在這裡，沒有做）
1. **總監的「班表查不到」鎖月擋項（sched_missing）要不要處理、怎麼處理。**
   - proposal.md 第 567 行原文：「班表：`paySchedMonth_` 對名單上的人改用平台工號去找帶入列（帶入列 emp_id＝平台工號，`DIR_PUB_ON` 要開）。這樣 sched_missing 會合法通過，也不會讀到 HQ-13 那位前同仁的列。」
   - 沒做的原因：①要靠第二包把沒有打卡帳號的總監班表「送到打卡端」（`DIR_PUB_ON`），確認頁紅線原文：「把沒有打卡帳號的總監班表送到打卡端：打卡端的反應還沒確認，驗證沒過前一律不送。」②換班表來源會改變引擎的輸入：撞號那種「主檔工號名下有別人的核定時數」時，日別從「查不到（當上班日）」變成休息日／例假，加班費會變——跟確認頁紅線「任何會讓金額變動的情況，立刻停」衝突（proposal 第 568 行「0 核定時數＝0 金額，不論讀到哪份班表」只在核定 0 時成立）。
   - 現況：本包對 sched_missing 一行都沒改；總監主檔在職的兩位（MZTHQ）12 月若仍沒有發布班表，照舊會被擋（跟今天一樣）。
2. **總監的「有打卡沒核定」（unapproved）等其他鎖月檢查要不要排除**：確認頁與 proposal 都沒寫 → 沒改，照舊。

## 驗收紀錄
- 2026-12-01 23:xx 第一次全套 `node tests/run-all.js`：3/310 檔紅——①②comp-xstore、att-save-no-freeze 的「改動範圍清點」把本包新函式算成越界（已照慣例加 dir-exempt-strip 處理）③hol-sched-gap「跟 473c6cb 回應逐字相同」：在 6d760db 原樣（`~/dev/_wt/director-pay-1201-base`）也紅，是每月 1–5 號的已知日期問題，跟本包無關。
- 中途發現：既有 payslip-unit-title 測試單獨抽出 Excel 匯出函式，另包的 `surplusOut` 會 ReferenceError → 改成直接寫判斷。
- 變異測試（確認比對有效）：①payDirApply_ 偷加 1 元 → 8 項紅 ②payroll_month 永遠帶 dir_warn → 13 項紅 ③拿掉「只看三個總部計薪單位」→ 10 項以上紅。
- dzy：`node test/payroll-xmap.test.mjs` 54 passed；`test/` 101 個檔全過。
- 2026-12-01 23:20 最後一次全套 `node tests/run-all.js`（分支頭 64e4b06）：309/310 過；唯一紅的是 hol-sched-gap「跟 473c6cb 回應逐字相同」（6d760db 原樣也紅，每月 1–5 號已知日期問題）。director-exempt 88 過、0 失敗。
