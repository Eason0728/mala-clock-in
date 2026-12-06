# 薪資「乙」＝一次讀回多張表（PAY_BATCH_READ 三段開關）— 進度（合併前可刪這個檔）

- 分支 `perf/pay-batch-read`（worktree `~/dev/_wt/pay-batch-read`，從 origin/main 37f27c5；Payroll.gs 底版 sha1 e97a0b39dd1d＝光復 gf@370）。
- 舊草稿 PR #258（perf/pay-read-batch-shadow）不動；本分支只取它「型別轉換＋逐格比」做法，G1（補記 rso）、G2（只開一次）不帶。
- 基準全套測試（main 37f27c5，worktree `~/dev/_wt/pay-batch-read-base`）：339 檔全過。

## 做法（apps-script/Payroll.gs）
- 一整段新程式緊接 `payClockMissing_` 後：`一次讀回多張 … BEGIN`～`END`。
- 既有函式 7 處單行掛勾（有 `typeof PAY_BR_` 防護）：paySheet 建分頁、payRead、payInvalidate、payWriteLocked_、payClockRead、payOtMonthSync_、註冊 `payBrWrap_(PAYROLL_HANDLERS)`。
- 開關 `PAY_BATCH_READ`：off（預設／任何其他值）、compare、on。
- 清單：快取 `PAY_BR_PLAN|<單位>`（6 小時）＝同單位上次請求第一次讀過的每一張；用不用看當下（同 ID＋分頁編號＋同名、沒寫過、不在鎖內、只用一次）。
- 比對紀錄：指令碼屬性 `PAY_BATCH_READ_STAT`（鎖等不到且有差異／失敗時另存 `PAY_BATCH_READ_LOST_*`）；看：payroll_status 帶 `batch_read:true` 或編輯器 `payBatchReadReport()`；清：`payBatchReadReset()`。

## 測試
- `tests/pay-batch-read.test.js` 138 過；`tests/helpers/strip-batch-read.js`（拿掉＝37f27c5 逐字），已串在 strip-run-fp 開頭。
- 估秒依 mini server.log `timing:payroll`（見 PR 說明）。

## 狀態
- [x] 實作、測試、strip
- [x] run-all 340 檔全過（bbd2fcc）
- [x] PR #314（非草稿）
- 不做：合併、部署、clasp、改屬性、按授權。
