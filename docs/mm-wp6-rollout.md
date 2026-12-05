# 考勤正本搬 mini｜Google 端換版（G1–G4）九店換版手冊

> 2026-12-04 丙準備。**這份只是手冊與紀錄表；換版（clasp push／version／redeploy）由大腦做，PR 合併前不做。**
> 依據：`~/加盟名單平台/_brain_out/mini-master-1204/design.md` 第 9 節；契約 `docs/contract-writeback.md` 第 12 節。

## 換什麼
九店各自的 Apps Script 專案，**整檔換三個**：`Requests.js`、`DutyFeed.js`、`RelayG.js`（`程式碼.js` 不換，不用合併 CONFIG）。本包只動這三個檔的下列函式：
`Requests.gs`：`handleReqAttach_`（＋兩行註解）；`DutyFeed.gs`：`dutyWbTarget_`、`DUTY_LINE_ACTIONS_`；`RelayG.gs`：`RELAYG_ROW_SHEETS_`、`handleRelayPull_`（尾端多一行）、`relayGLockRowsIn_`、`relayGLockRowsBlock_`。

## 順序（設計稿第 9 節）
1. 快速通道 WP2（乙）先上 8803（要主管同意重啟）：能收、能存兩張新表；認不得的欄照舊忽略。
2. **九店 Google 換版**（同一包、同一輪；照 attb4 的逐店紀錄與退回）：瑞光 → 文心 → 金山 → 六張犁 → 墨竹亭光復 → 美村 → 央廚 → 總部 → 光復（光復最後；`G_LOCK_ROWS` 在光復）。
3. 營運系統開開關（美村切換當天）；`req-line.js` 逐店開關排美村切換當天合併（GitHub Pages 立即上線）。

換版時開關都沒開＝回應與換版前逐字相同（`tests/mm-wp6-google.test.js` 對基準版本比），所以第 2 步做到一半、或第 2、3 步之間，同仁與主管都感覺不到差別。

## 綁死的值（給只檢查腳本用；內容的 sha1 前 12 碼＝`shasum` 的結果，`git diff --numstat origin/main`）
| 雲端檔 | 服務中應該是（＝origin/main `79c1b0e` 那份） | 新檔（這個分支） | 增減行 |
|---|---|---|---|
| `Requests.js` | `a2b61e8a04c5`（＝attb4 12/04 上線的新檔，九店 `--go` 紀錄都在 `attb4-deploy/runs/`） | `5c71c618f1c6` | +7 −4 |
| `DutyFeed.js` | `ba54e7b1abb0`（attb4 沒動它；是不是＝九店服務中＝**未確認**，要用只檢查模式比） | `13ee048ea4d7` | +3 −2 |
| `RelayG.js` | `e4e2000a321e`（同 attb4） | `bd016e1a6072` | +19 −6 |
允許改動的頂層名稱：`handleReqAttach_`；`dutyWbTarget_`、`DUTY_LINE_ACTIONS_`、`dutyLineWbRun_`（只改註解）；`RELAYG_ROW_SHEETS_`、`handleRelayPull_`、`relayGLockRowsIn_`、`relayGLockRowsBlock_`。
2026-12-05 第 5 輪審查：RelayG 再加 `RELAYG_ROW_BASE_`、`relayGRowsOut_`（兩張留底與 lock_rows 改成 `with.m_rows:true` 才回）。⚠ 上表的 sha1、增減行與這份名單是 WP6 原版的值；A1（12/05，Requests／Code／DutyFeed）與第 5 輪之後都已變動，**換版前要照當時分支頭重算**（這次沒重算）。
**這包沒有 `mm-wp6-deploy` 腳本**（attb4 的骨架綁死四檔＋`程式碼.js` 合併，沒有真的對正式環境跑過就改常數風險大）：換版前請大腦照 attb4 的 `attb4_common.py` 改 `TARGETS`（拿掉 `程式碼.js`、`AttDigest.js`，換成上表三檔）、`DEPLOY_REF`、`--expect-sha1`，先只檢查（不加 `--go`）。

## 時段
同 attb4：平日 14:00–16:30、每天 01:00–03:15；硬性避開 03:15–04:50、05:25–07:10（光復 06:00 薪資草稿）、08:25–09:20、08:45–11:00、19:45–22:00。

## 逐店紀錄表（換完填）
| 店 | 換版前 @版本 | 換版後 @版本 | 時間 | 三檔 sha1 前 12 碼（換後） | 探針 | 備註 |
|---|---|---|---|---|---|---|
| 瑞光 mztrg | | | | | | |
| 文心 mztwx | | | | | | |
| 金山 mztjs | | | | | | |
| 六張犁 mztlzl | | | | | | |
| 墨竹亭光復 mztgf | | | | | | |
| 美村 mztmc | | | | | | |
| 央廚 cf | | | | | | |
| 總部 hq | | | | | | |
| 光復 gf | | | | | | |

## 換完怎麼驗（唯讀）
- 九店 `relay_pull`（帶 `with.rows`＋`with.fp`）：回應 `rows`／`fp` 有 5 個鍵、`config.lock_rows` 存在；不帶列的拉回沒有 `config.lock_rows`。（快速通道自己會拉，看 `/clock/g-health`、`/clock/svc/duty` 的列副本，不必手打。）
- **光復 `config.lock_rows.on` 必須是 `true`**（紅燈 3：`G_LOCK_ROWS` 是否真的開著）。不是 `true`＝鎖月保護沒開，先停、回報主管。
- 新舊版用「部署指向那一版拉回的檔案逐位元組＝預期」判斷（同 attb4）；**假金鑰探針分不出新舊**（google 模式簽名不合格＝當沒帶，回 `invalid_id_token`，跟換版前相同），探針只用來確認沒壞。

## 退回
- 單店：`clasp redeploy <既有部署 ID> -V <換版前版本>`（網址不變；版本號記在上表「換版前」）。換版前的三檔＝回到 attb4 之後的版本。
- 退回後 mini 端要同時關：營運系統不開 `DUTY_MASTER_ON`（還沒開就不用管）；快速通道舊版看不到的欄位本來就忽略。
- `req-line.js`：把 `SUBMIT_MINI_STORES` 清空或回復上一個 commit（GitHub Pages 約 1–2 分鐘）。

## 還沒確認
- 九店目前服務中的 `Requests.js`／`DutyFeed.js`／`RelayG.js` 是不是等於 origin/main（`79c1b0e`）那三份＝**未確認**（要用只檢查模式比；本機沒有 mm-wp6-deploy 對正式環境跑過）。
- `approved_revoked`／`leave_revoked` 在各店實際的欄位、列數＝未確認（只讀得到有沒有被打回過的店）。
