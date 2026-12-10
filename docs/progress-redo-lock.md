# 鎖月擋「核定後才核准的單、沒重核」（payRedoDays_）｜進度

- 基準：origin/main `f66c407`（#325 合併後）；服務中光復 薪資.js 可能比這個新（見 PR 說明）。
- 依據：`~/加盟名單平台/_brain_out/xstore-overlap/design.md` 第 1 節第 3 項、第 2 節 3a/3c/2e、第 4 節鎖月訊息、第 6 節案例、第 7 節風險；kickoff.html 題 1A、題 6。
- 範圍：只改 `apps-script/Payroll.gs` 與測試。不合併、不部署、不 clasp。

## 進度
- [ ] 讀懂現有鎖月流程、認人（payroll_xmap）、核定與申請單欄位
- [ ] 白話規則＋手算案例
- [ ] payRedoDays_ 實作＋接進 handlePayrollFinalize
- [ ] 管理動作 redo_lock_set（緊急關閉）
- [ ] 契約測資 tests/fixtures/redo-contract.json
- [ ] 測試（新測試＋既有 payroll 測試全跑）
- [ ] payCollect 對照（重疊沒扣 vs 扣掉後）
- [ ] PR 說明定稿

## 決定紀錄
