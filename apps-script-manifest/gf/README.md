# 光復打卡 Apps Script 的 appsscript.json（只給上線包綁定用）

- 這個資料夾**不會**被 `tools/deploy-to-clasp.py` 套用（它只套 `apps-script/*.gs` 的明列檔）。光復雲端的 manifest 由上線包 `br-sheetsapi-1207`（mini 本機 `_brain_out`）綁這個檔的 commit＋sha1 推上去。
- 跟服務中那份（mala-gas `mala-clock-in/appsscript.json`，sha1 `194125b2f885`）只差一處：`dependencies.enabledAdvancedServices` 加 Google Sheets API（`userSymbol` `Sheets`、`serviceId` `sheets`、`version` `v4`）。沒有加 `oauthScopes`（仍是自動偵測）、`webapp` 不變。
- 為什麼：`Payroll.gs` 一次讀回多張（`PAY_BATCH_READ`）用 `UrlFetchApp.fetchAll` 打 `sheets.googleapis.com`（`payBrPrefetch_`），需要該專案的 Google Cloud 專案啟用 Sheets API；沒啟用＝回 403，`fail.perm` 一直加，比對沒有資料（計算照舊讀，不受影響）。
  Google 文件：預設 Cloud 專案「在編輯器加進階服務、存檔時」自動啟用該 API；標準 Cloud 專案要另外到主控台啟用。程式碼裡沒有呼叫 `Sheets.*`，這個依賴只為了啟用 API。
- 授權範圍：Sheets API `spreadsheets.get` 接受 `spreadsheets`／`drive` 等範圍，光復程式本來就用 `SpreadsheetApp.openById`、`DriveApp`、`UrlFetchApp`，這兩個範圍已在；加進階服務會不會讓自動偵測多出範圍，Google 文件沒寫（未確認），上線包與說明有對策。
