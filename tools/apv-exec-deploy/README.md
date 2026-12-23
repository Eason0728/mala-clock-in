# 表單簽核 LINE 私訊 v1.2（私訊第一行可以是招呼語）：打卡端上線包（只換光復的 ApvNotify.js）

設計正本：`~/加盟名單平台/_brain_out/apv-notify-exec-1223/design.md` 的 B6、C、E 包 3。
程式：`apps-script/ApvNotify.gs`（只改 `apvNotifyTextOk_`＋新增 `apvNotifyGreetOk_`、兩個常數；`LineHub.gs`、`AttAlert.gs`、`ApvBind.gs` 零改動）。
規則範例檔：`tests/fixtures/apv-notify-greet-v1.json`（dzy-minikit 放逐字相同的一份，兩邊測試各自釘 sha256）。契約 `apv-notify-contract-v1.json` 不動（v 仍是 1，text 規則只放寬成超集合）。
測試：`node tests/line-hub-apv-notify.test.js`（原 31 項＋新 12 項）、`bash tools/apv-exec-deploy/test_apv_exec.sh`（上線包假跑 45 項）。

## 規則（兩邊一字不差）
text 通過的條件＝以下兩種開頭擇一，**再加上**原本全部檢查（≤1000 字、網址只准 `https://dzy.mozhuting.com/` 開頭、拿掉合格網址後不准剩 http／`://` 痕跡）：
1. 舊開頭：以「【表單簽核】」開頭（逐字照舊，**不要求有網址**）。
2. 招呼語格式（v1.2 新）：
   - 第一行（到第一個 `\n` 為止）1–40 字（JS `String.length`）、不能全是空白；
   - 第一行不准有任何控制字元（U+0000–001F、007F–009F，含 tab、`\r`）與零寬／方向控制字元（U+200B–200F、2028–202E、2060–2064、FEFF）；
   - 第一行不准有「【」「】」、不准有 `http` 或 `://`（不分大小寫）；
   - 第二行（第一個 `\n` 之後）必須以「【待辦提醒】」開頭（前面不能有空白或空行）；
   - 整段**至少要有一個** `https://dzy.mozhuting.com/` 開頭的網址（設計沒寫、這包加的：防止被拿來發沒有任何連結的任意文字）。
不符回整批 `bad_input`（不發、不讀名冊）。開關 `APV_NOTIFY_ON`、每月上限、6 小時去重、綁定全部不變。

## 做什麼
光復服務中只換 **ApvNotify.js** 一個檔（新增約 20 行，其餘逐字不動）。LineHub.js（含未合併的 PR #244 內容）、AttAlert.js、ApvBind.js、程式碼.js、其他八店都不碰。
不碰指令碼屬性、不發任何 LINE（探針用錯的服務金鑰、`items:[]`，只會回 `unauthorized`）。

## 上線前的檢查（腳本內建，不符就停、不換）
- 三方一致：雲端 HEAD＝服務中版本＝`~/dev/mala-gas/mala-clock-in`。
- **線上版＝上一包上線的預期版**：服務中 `ApvNotify.js` sha1＝`c8c671d1584a…`（origin/main `3e10a07` 的 ApvNotify.gs，光復 @395）、`ApvBind.js` sha1＝`b0cfe1ba5e3c…`，`LineHub.js` 還有處理行與私訊攔截。
  `AttAlert.js`、`LineHub.js` 與上一包上線時不同只會提示（別包可能動過），不擋。
- 來源：ref 的 ApvNotify.gs 要有 v1.2 標記（`APV_NOTIFY_TEXT_HEAD2`）、`node --check` 通過、與線上版差異不超過 120 行；`--go` 要求 ref 已合併進 origin/main，且 `--expect-apv` 與印出的指紋相符。
- 時段（台北，照上一包與九店上線包慣例）：只在每天 **01:00–03:15** 或 **14:00–16:30** 可 `--go`；硬擋（含開始前 5 分）03:20–04:50、05:25–07:10（光復薪資重算）、08:25–11:00（含 08:25–09:20）、19:50–22:00；
  每月 **1–5 號**結算期一律不上；別包的鎖（`_brain_out` 深度 1–4、playbook `clock-to-mini/*`、att179）或 `update-all` 在跑都不上。
  `--window-ok "<主管原話>"` 只把「不在允許時段、也不在硬擋」放行（距下一個硬擋至少 15 分）。

## 指令（大腦做；每條單獨一行貼，不要帶 `#` 註解）
先只檢查（唯讀；`clasp pull` 只拉到系統暫存資料夾、比完就刪，不寫雲端、不寫 mala-gas、不建鎖）：
```
bash ~/dev/mala-clock-in/tools/apv-exec-deploy/deploy_apv_exec.sh --ref <commit> --dry-run
```
部署（在允許時段內；`<前 12 碼>` 用上一行印出的 `--expect-apv`）：
```
bash ~/dev/mala-clock-in/tools/apv-exec-deploy/deploy_apv_exec.sh --ref <commit> --expect-apv <前 12 碼> --go
```
步驟：來源 → 時段與結算期 → 鎖與 update-all → mala-gas 乾淨 → 三方比對 → 線上版＝預期版 → push → version → redeploy → 拉回新版逐檔比對（只有 ApvNotify.js 變）
→ 寫回 mala-gas 並本機 commit（**不 push**）→ 探針（錯金鑰回 `unauthorized`＝服務正常）。完成後：`git -C ~/dev/mala-gas push`。
探針測不出新規則本身（那要真金鑰與真收件人）；新規則是否生效以「拉回逐檔比對＝新檔案」為準，真正的招呼語私訊靠平台端 dry 與第一則實發確認。

上線後由大腦把 mini 的 `APV_EXEC_GREET_FIRST` 改 1 並重啟（平台端另案）。**順序不可倒**：打卡端沒上之前 `GREET_FIRST=1` 會讓 exec 那批整批 `bad_input`。

## 退回
```
bash ~/dev/mala-clock-in/tools/apv-exec-deploy/rollback_apv_exec.sh
bash ~/dev/mala-clock-in/tools/apv-exec-deploy/rollback_apv_exec.sh --go
```
預設只看；`--go` 把服務中版本、雲端 HEAD、mala-gas 一起退回上線前（ApvNotify.js 回 @395 那份）；不受時段限制。沒有 runs 紀錄時用 `--to 395`。
退回前先把 mini 的 `APV_EXEC_GREET_FIRST` 改回 0（或刪掉 `APV_EXEC_NOTIFY_EMPS`），否則招呼語開頭的私訊會被舊版打卡端擋成 `bad_input`。
已送出的 LINE 訊息收不回來。

## 假跑
`bash test_apv_exec.sh`（假 clasp、假 git、假 mala-gas，全在暫存資料夾）。
