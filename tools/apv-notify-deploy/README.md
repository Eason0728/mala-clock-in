# 表單簽核「輪到你簽」LINE 私訊：打卡端上線包（只部署光復）

規格：dzy repo `docs/approvals/line-notify-spec.md` 的 A.2、A.3、C、G「包 2」。
程式：`apps-script/ApvNotify.gs`（新檔）＋ `apps-script/LineHub.gs` 的 `LINE_HUB_HANDLERS` 多一行。測試：`node tests/line-hub-apv-notify.test.js`。

## 做什麼
光復打卡後端多一個服務動作 `line_hub_apv_notify`：管理系統（Mac mini）送「要通知誰（店代碼＋打卡工號）＋訊息全文＋冪等鍵」，
光復查名冊的 `line_user_id`、用官方帳號機器人權杖 push、回每則結果代碼（**任何情況都不回 userId**）。
不新增試算表分頁、不改既有分頁欄位；`AttAlert.gs`、`Payroll.gs`、webhook、綁定流程都沒動。

## 兩個開關（都是光復「指令碼屬性」，上線包不碰）
| 鍵 | 意思 |
|---|---|
| `APV_NOTIFY_ON` | 恰好字串 `1` 才開；沒設或其他值＝關（新動作回 `{ok:false,error:'off'}`，不讀名冊、不 push） |
| `APV_NOTIFY_MONTH_CAP` | 每月上限（非負整數）。沒設或不合法＝程式預設 **60**；已送則數記在指令碼屬性 `APV_NOTIFY_N_<YYYYMM>`（台北月份），只算真的送出（200）的 |

## 上線包做什麼、不做什麼
- 只換光復：**新增 `ApvNotify.js`**、`LineHub.js` **只多一行**。其他八店沒有 LineHub.js，不會被碰。
- **不整檔換 LineHub.js**：2026-12-23 查，光復服務中的 LineHub.js 比 `origin/main` 的 LineHub.gs 多了「不到場加綁主店」（PR #244，未合併）。
  整檔換成主線版會把它退掉。所以這包把那一行插進**服務中**的檔（錨點＝`line_hub_dzy_remind_put` 那一項的下一行，且必須在 `LINE_HUB_HANDLERS` 表的最後），其餘逐字不動。
- 不碰指令碼屬性、不發任何 LINE 訊息（探針用錯的服務金鑰、`items:[]`，只會回 `unauthorized`）。

## 指令（大腦做；每條單獨一行貼，不要帶 `#` 註解）
先 fetch、核對來源：
```
git -C ~/dev/mala-clock-in fetch origin
bash ~/dev/mala-clock-in/tools/apv-notify-deploy/deploy_apv.sh --ref <commit>
```
只檢查（預設）：唯讀。`clasp pull` 只拉到系統暫存資料夾、比完就刪；不寫雲端、不寫 mala-gas、不建鎖。會印 `--expect-apv` 該帶的碼。
未合併進 `origin/main` 的 ref 可以檢查，`--go` 會被擋。

部署：
```
bash ~/dev/mala-clock-in/tools/apv-notify-deploy/deploy_apv.sh --ref <commit> --expect-apv <ApvNotify.gs 的 sha1 前 12 碼> --go
```
步驟：來源 → 時段與結算期 → 鎖與 update-all → mala-gas 乾淨 → 三方比對（雲端 HEAD＝服務中＝mala-gas）→ 算出新 LineHub.js → node --check
→ push → version → redeploy → 拉回新版逐檔比對 → 寫回 mala-gas 並本機 commit（**不 push**）→ 探針（錯金鑰打新動作要回 `unauthorized`）。
完成後：`git -C ~/dev/mala-gas push`。

**時段**（台北；照 req-self-month-1215 同一套，沿用未重新核對）：只在每天 01:00–03:15、14:00–16:30 `--go`；硬擋（含開始前 5 分）03:20–04:50、05:25–07:10、08:25–11:00、19:50–22:00；
每月 1–5 號結算期不上；別包的鎖（`_brain_out` 深度 1–4、playbook `clock-to-mini/*`、att179）或 update-all 在跑都不上。
`--window-ok "<主管原話>"` 只把「不在允許時段、也不在硬擋」放行（且距下一個硬擋至少 15 分）。

**部署後**：新動作對沒開開關的光復一律回 `off`，行為與現在相同。LineHub.js 在 mini 快速通道引擎載入清單裡、ApvNotify.js 不在：mini 引擎副本裡新動作回 `off`（無害）；
要讓引擎副本與雲端一致可 `update-all.sh --restart clock-relay`（先 `--dry-run`），不重啟也不影響功能。

**退回**：
```
bash ~/dev/mala-clock-in/tools/apv-notify-deploy/rollback_apv.sh
bash ~/dev/mala-clock-in/tools/apv-notify-deploy/rollback_apv.sh --go
```
預設只看；`--go` 把服務中版本、雲端 HEAD、mala-gas 一起退回上線前（ApvNotify.js 移除、LineHub.js 回舊內容）；不受時段限制。
**最快的停法不用退程式**：光復編輯器刪掉指令碼屬性 `APV_NOTIFY_ON`（立刻生效）。已送出的 LINE 訊息收不回來。

## 假跑
`bash test_apv.sh`（假 clasp、假 git、假 mala-gas，全在暫存資料夾）。

## 上線前要再核一次（未確認）
`X-Line-Retry-Key` 與 409 的意義（程式把 409 當「已受理過」＝成功）**沒有對 LINE 官方文件核對過**（寫程式時沒上網查）。
