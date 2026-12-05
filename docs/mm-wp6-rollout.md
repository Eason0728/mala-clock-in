# 考勤正本搬 mini｜Google 端換版（WP6＋A1）九店換版手冊

> 2026-12-04 丙準備；**2026-12-06 資深工程師以當天 05:00 九店換完 cap8（PR 290＋307）後的服務中版本重算**（舊版的 sha1／增減行作廢）。
> **這份只是手冊與紀錄表；換版（clasp push／version／redeploy）由大腦做。** 上線包：`~/加盟名單平台/_brain_out/wp6-deploy-1206/`（README 有逐步指令）。
> 依據：`~/加盟名單平台/_brain_out/mini-master-1204/design.md` 第 9 節、progress.md〈12/05〉；契約 `docs/contract-writeback.md` 第 12 節。

## 換什麼
九店各自的 Apps Script 專案，換四個檔：`Requests.js`、`DutyFeed.js`、`RelayG.js`（整檔換）＋`程式碼.js`（**只換程式部分**：三方合併，各店 CONFIG 原封接回、不印不存；總部 Mirror 掛鉤、央廚第二打卡點這兩個本機補丁原樣留著）。
其他檔照服務中版本原樣推回（光復 `薪資.js`＝`7724e7a3f3e3`、`LineHub.js`＝`aaea2a10743c` 釘死）。

部署來源：分支 `feat/mm-wp6-int2` 的合併 commit **`dcd1fb9`**（`dcd1fb9e4c78a19f44cf9ff23ae3e814a4476112`）＝ main `4483deb`（含 PR 290、307、309）`merge --no-ff` `origin/feat/mm-wp6-int` `22b01b4`，零衝突。這個分支後面只多文件 commit，`apps-script/` 跟 `dcd1fb9` 相同。

## 綁死的值（內容 sha1＝`shasum`；numstat＝`git diff --numstat 4483deb dcd1fb9`）
| 雲端檔 | 服務中應該是（＝main `4483deb`） | 新檔（`dcd1fb9`） | 增減行 | 允許改動的頂層名稱 |
|---|---|---|---|---|
| `Requests.js` | `8192a3e6a616`（＝cap8 12/06 上線那份） | `8b3295a8d363` | +57 −9 | `handleReqAttach_`、`reqMgrApproveHomeRaw_`、`reqMgrApproveHomeIn_`、`REQ_APPROVE_MSEQ_`、`REQ_MSEQ_PREFIX_`、`REQ_MSEQ_MAX_`、`REQ_MSEQ_KEEP_DAYS_`、`reqMSeqList_`、`reqMSeqSeen_`、`reqMSeqMark_`、`reqMSeqDupRes_` |
| `DutyFeed.js` | `ba54e7b1abb0` | `633ebae0c1d7` | +17 −4 | `dutyMSeqOf_`、`dutyWbMaster_`、`dutyWbTarget_`、`dutyWbCheck_`、`dutyAuthRun_`、`DUTY_LINE_ACTIONS_`（`dutyLineWbRun_` 只改註解） |
| `RelayG.js` | `675218011dbd`（＝cap8 12/06 上線那份） | `bd9f61f9bfc0` | +25 −9 | `RELAYG_ROW_SHEETS_`、`RELAYG_ROW_BASE_`、`relayGRowsOut_`、`handleRelayPull_`、`relayGLockRowsIn_`、`relayGLockRowsBlock_` |
| `程式碼.js`（Code.gs） | 程式部分＝`d3008106f9e0`（＋本機補丁） | 程式部分＝`102789e2f000`（每店 CONFIG 不同，整檔 sha1 見上線包 `stores/<店>/manifest.json`） | +7 −1 | `handleMgrApprove` |

- diff-of-diff（上線包每次重算）：服務中→新檔的增減行＝WP6 自己的增減行（`99981fe→22b01b4`），反向 WP6 頭→新檔＝主線 `99981fe→4483deb` 的增減行；四檔都成立。
- 12/06 唯讀 clasp 拉九店服務中（mztrg@110 mztwx@98 mztjs@146 mztlzl@136 mztgf@139 mztmc@116 cf@159 hq@162 gf@367）：四檔都＝上表「服務中應該是」，九店 diff-of-diff 全相符。
- `req-line.js`（GitHub Pages）：main `54f55e6afed8` → `367a1e40104b`；**合併到 main 才發布**，逐店開關 `SUBMIT_MINI_STORES = []`、總開關 `SUBMIT_MINI = false`，瑞光文心另有 2027-01-01 日期閘。

## 開關全關＝跟服務中逐字相同
- Google 端新行為只在請求帶下列欄位時才走：`wb_m:1`＋`m_seq`（營運系統 `DUTY_MASTER_ON` 開＋正本店才送）、`with.m_rows:true`（快速通道 `G_DUTY_MASTER` 開才帶）、鎖月回報 `src:'master'`（正本店才帶）、`req_attach` 帶 `wb_*`（正本店 LINE 補證明才排進寫回）。
- 12/06 證據：`MM_WP6_BASE=4483deb node tests/mm-wp6-google.test.js` 相符 112、不符 0；`MM_A1_BASE=4483deb node tests/mm-a1-master-approve.test.js` 相符 57、不符 0（E1：沒旗標 52 筆請求、四種模式，回應＋核定表＋指令碼屬性逐字相同）。
- 正式快速通道 `c524733` 沒有正本程式；營運系統 `a2e4212` 已有 A1 程式但開關要 `DUTY_MASTER_ON=1`（上線包 `switch_check.sh` 看 `/store/health` 有沒有 `dutyMaster` 欄）。

## 順序
1. 換版前：上線包 `test_wp6.sh`、九店只檢查、`switch_check.sh`（正本開關全關）、`mini_engine_check.sh --expect old`。
2. **九店 Google 換版**（同一包、逐店）：瑞光 → 文心 → 金山 → 六張犁 → 墨竹亭光復 → 美村 → 央廚 → 總部 → 光復（光復最後；`G_LOCK_ROWS` 在光復）。
3. mala-gas commit＋push（三個進版控的檔；`程式碼.js` 不進版控）→ 重啟快速通道（先問 Eason）→ `mini_engine_check.sh` 9／9。
4. 合併本分支的 PR → GitHub Pages 發布 `req-line.js`（開關全關）→ `pages_check.sh --expect new`。
5. 之後才輪到快速通道 WP2（`feat/mm-wp2-int`）上線、營運系統開 `DUTY_MASTER_ON`、美村切換當天改 `SUBMIT_MINI_STORES`（各自另外交辦）。

換版時開關都沒開＝回應與換版前逐字相同，所以第 2 步做到一半、或第 2～4 步之間，同仁與主管都感覺不到差別。

## 時段
同 cap8-1205：每天 14:00–16:30、每天 01:00–03:15（其他時間 `--force-time`＝主管同意）；硬性避開 03:15–04:50、05:25–07:10（光復 06:00 薪資草稿）、08:25–09:20、08:45–11:00、19:45–22:00。

## 逐店紀錄表（換完填）
| 店 | 換版前 @版本 | 換版後 @版本 | 時間 | 新檔 sha1 前 12 碼（Requests／DutyFeed／RelayG／程式碼） | 探針 | 備註 |
|---|---|---|---|---|---|---|
| 瑞光 mztrg | 110 | | | 8b3295a8d363／633ebae0c1d7／bd9f61f9bfc0／（manifest） | | |
| 文心 mztwx | 98 | | | 同上 | | |
| 金山 mztjs | 146 | | | 同上 | | |
| 六張犁 mztlzl | 136 | | | 同上 | | |
| 墨竹亭光復 mztgf | 139 | | | 同上 | | |
| 美村 mztmc | 116 | | | 同上 | | |
| 央廚 cf | 159 | | | 同上（程式碼.js 含第二打卡點補丁） | | |
| 總部 hq | 162 | | | 同上（程式碼.js 含 Mirror 補丁） | | |
| 光復 gf | 367 | | | 同上 | | 版本數約 192，上限 195 |

## 換完怎麼驗（唯讀）
- 新舊版用「部署指向那一版拉回的檔案逐位元組＝預期」判斷（上線包 deploy 內建）；**假金鑰探針分不出新舊**，只用來確認沒壞。
- 快速通道重啟後 `mini_engine_check.sh` 9／9（打卡引擎載入新 程式碼.js、核定引擎載入新四檔）。
- 正本開關開了以後（不在本包範圍）：九店 `relay_pull` 帶 `with.rows`＋`with.m_rows:true` 才有兩張打回留底與 `config.lock_rows`；**光復 `config.lock_rows.on` 必須是 `true`**（紅燈 3）。

## 退回
- 上線包 `rollback.sh <店> --go --to <換版前>`（部署、HEAD、mala-gas 四檔一起還原、回讀比對；要先確認這店不是正本店）。
- 只想停掉 A1 行為：關正本開關（營運系統 `DUTY_MASTER_ON`、快速通道 `G_DUTY_MASTER`、`SUBMIT_MINI_STORES` 清空），不用退檔。
- `req-line.js`：revert 合併 commit 或把 `SUBMIT_MINI_STORES` 清空（GitHub Pages 約 1–2 分鐘）。

## 還沒確認
- `approved_revoked`／`leave_revoked` 在各店實際的欄位、列數（只讀得到有沒有被打回過的店）。
- 光復 `G_LOCK_ROWS` 現在是否開著（要正本開關開、帶 `with.m_rows:true` 拉一次才看得到）。
- 主線 `Code.gs` 沒有央廚第二打卡點（c789208 那段只在央廚服務中）：之後任何「以主線 Code.gs 整檔覆蓋」的工具會把它蓋掉；本包用三方合併所以留著。
