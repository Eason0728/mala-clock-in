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
- [x] 薪資後端（本 repo）
- [x] 平台後端（dzy PR #188）
- [x] 前端 modules/remit 薪資分頁（dzy PR #188）
- [x] minikit 副本與清單（dzy-minikit PR #154）
- [x] 三個 repo 全部測試

## 這個 repo 改了什麼（Payroll.gs 只有新增；金額邏輯 0 行）
- 新增一節「匯款清單「薪資」分頁」（BEGIN／END 標記）：
  - `payroll_net_list {ym, store?}`：純讀取。只回 run 全部 final 的店的每人實付（run.net 四捨五入；0 不列、負數照列），
    帶 is_full_time、本月離職、其中獎金（item 的 earning 中 key 為 bonus_* ＝業績／績效／專案獎金的加總與明細；全勤 attend_bonus 不算，主管 12/09）、遮中段帳戶。沒鎖定的店只回 status。
  - `payroll_bank_get {store}`：員工設定讀帳戶，**只回遮中段**＋版本 rev＋最近 5 筆修改紀錄（遮中段）。純讀取。全碼只能經 payroll_bank_reveal（每次留紀錄）。
  - `payroll_bank_set` 帶 rev（樂觀鎖，不再帶舊帳戶全碼）；帳號留空＝沿用現在的帳號（畫面沒有全碼可預填），回應也只給遮中段。
  - `payroll_bank_set {store, emp_id, bank|null, rev}`：**只寫主檔那一格 bank_json**（payBankCellPut_，不整張寫回，別人／別店的公式不碰；Codex 12/09）；rev＝遮碼＋最後紀錄時間＋紀錄筆數，不符＝conflict；寫 payroll_bank_log（改前改後原值）＋操作紀錄（遮中段）；後面寫不進去時主檔那一格與修改紀錄一起倒回。工號當鍵的表一律 Object.create(null)（工號 constructor／__proto__ 也正常）。
  - `payroll_bank_reveal {ym, store}`：已鎖定店月名單上每人帳號全碼；每次記一筆操作紀錄 bank_reveal（記不進去就不給）。
- 主檔後加欄 PAY_LATE_COLS_.master 多一個 bank_json；payMasterOut_ 主檔回應一律不帶 bank_json；master_set 一律沿用試算表現有 bank_json（payBankKeep_）。
- payScopeGuard_／payScopeWrap_：net_list 沒帶 store＝handler 只回負責門市；bank_set 檢查工號在本店主檔。
- payroll.html 員工設定：每張卡片下方「匯款帳戶」一行＋「設定帳戶」（各自存、不跟儲存主檔一起）。

## 第 10 題補充（主管：薪資單上的獎金都要同步到匯款清單）——已核對，不需改算薪
薪資單畫面（payroll.html renderSlip）＝ run 的 earn 各列＋實付 run.net；鎖定月份由 payRunItemsToResult 從 item／run 讀回。
實付公式涵蓋薪資單每一個加項（行號為本分支 apps-script/Payroll.gs）：
- 全勤／績效獎金 attend_bonus：3283 push 進 earn
- 自訂加薪／分紅 custom_add：3365、3368
- 獎金分頁（業績 bonus_sales／績效 bonus_perf／專案 bonus_project）：3371–3378 逐筆 push 進 earn
- 特休未休折算 annual_payout：3411
- gross＝earn 全部加總：3497；net＝gross − deduct：3503
- 手動加減項：7496–7498 併進 gross／deduction 後 r.net＝r.gross − r.deduction
年終是估提（payroll.html「不進同仁的實付」），不是薪資單的列，所以不在實付、也不在匯款名單。

## 殘餘風險（驗收 12/09，主管知悉，不修）
- 同店同工號在 run 有兩列時，名單會列兩筆（主檔兩列時帳戶標「對不準」）。
- 平台 apvSalaryPaidMark 不比對實際 net（只信畫面送來的金額）；只有 platform.remit＋該店薪資權限的人能標，影響只在標記表，之後金額不同會紅字「金額已變動」。
- payLateErr_ 的衝突訊息改成同時寫出兩個後加欄（職務加給 job_allow、匯款帳戶 bank_json），實際是哪一欄看「：」後面的原因。

## 測試
- `node tests/remit-salary.test.js`：80 項（手算 H1–H9、門市範圍、草稿／混合不列、解鎖重算後金額不同、帳戶改／讀／紀錄／遮碼／全碼、strip 後跟 main 逐位元組相同、Codex 12/09 四項：只寫一格保留別列公式、怪工號、同秒改中段、紀錄一起倒回）
- `node tests/run-all.js`：346 檔全過（已 rebase 到 main 384d6eb；trip-cover-set 第五項先套 strip-remit-salary 再比）
- `node tests/engine-diff.js <main 的 Payroll.gs> apps-script/Payroll.gs --strict`：金額差異 0
