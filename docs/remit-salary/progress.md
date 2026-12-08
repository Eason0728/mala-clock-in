# 匯款清單「薪資」分頁（做法 C）進度

跨三個 repo 的同一件事（分支都叫 `feat/remit-salary-tab`）：
- mala-clock-in：薪資後端純讀 action（payroll_net_list／payroll_bank_get／payroll_bank_reveal）、主檔匯款帳戶欄（bank_json）＋修改 action（payroll_bank_set，留紀錄）、薪資頁員工設定的帳戶編輯
- dzy：代轉白名單、匯款清單「薪資」分頁、已匯款標記（新檔 RemitSalary.gs，不碰 Approvals.gs）
- dzy-minikit：平台副本（gas/RemitSalary.gs、Auth.gs、Code.gs）、app.json、SOURCE.sha256

硬規則：不推損益（不經 apv_remit_extra、apv_pnl）；Payroll.gs 金額邏輯不動；不合併、不部署。

## 定案 10 題（主管 2026-12-09「照推薦開工」）
1 只在鎖月（run 全部 final）後出現　2 platform.remit＋該店 payroll.store@X 都要（財務部／admin 的「全部門市」算有）
3 一人一筆　4 帳戶存薪資主檔、沿用門市權限、每次修改留紀錄　5 沒帳號照列、可標記
6 計時／正職／離職當月都列，實付 0 不列，負數列出標紅不可標記　7 兩店分兩筆
8 標記存當下金額，之後不同紅字「金額已變動」　9 不做網銀檔　10 薪資單上的獎金都已含在實付（補充：只有沒列進薪資單、另外發的不放）

## 進度
- [ ] 薪資後端（mala-clock-in）
- [ ] 平台後端（dzy apps-script）
- [ ] 前端 modules/remit 薪資分頁
- [ ] minikit 副本與清單
- [ ] 三個 repo 全部測試
