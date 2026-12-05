# G 線契約｜寫回 Google（`wb|` 簽名、`DUTY_AUTH`、`req_submit` 單號）

- 撰寫：G 線子對話（Opus），2026-11-21。程式在 mala-clock-in 分支 `p25-g-p3-3`（worktree `~/dev/_wt/p25-g-google`），只動 `apps-script/DutyFeed.gs`、`apps-script/Requests.gs`。
- 讀者：S 線（營運系統寫回隊伍 `duty-mirror.js`、`duty-auth.js`、`ops/duty-auth.sh`、`req-line.js`）、E 線（engine 照跑同一份 Requests.gs 時要知道新開關）、大腦。
- 狀態：**v4.1（2026-11-21，補洞 gate-holes）**：`final_orphan_scan`、`backfill_missing_groups` 在 mini 模式也擋套用，並列出 mini 模式下每個會寫 approved／requests／leave 的入口怎麼處理（第 11 節）。v4（2026-11-21，方案 A）：LINE 申請 `req_submit`／`req_cancel` 可用 mini 的簽名寫回、不需要 id_token（第 10 節；Eason 定案四題全照推薦）。v3.1：撤銷工具在 mini 模式擋套用（第 9 節）。v3：驗收五點修正（第 8 節）。v2：拿掉 `DUTY_APPROVE_LOCK`（併進 #195 的鎖）、加第 5 節遠端設定 `auth_cfg`、第 3.5 節寫明重送時怎麼用指紋確認。v1 → v2 差異見第 7 節。改欄位會在 PR 標題寫「契約改動」並通知 S 線。正本＝本檔；playbook `docs/clock-to-mini/contracts/g-line.md` 是複本。
- 依據：設計 `phase2-5-design.md` §4.1–4.4；plan P3-3；並行排程 1.3 G 線。

## 1. 一句話
九店 Google 端（只換 `DutyFeed.js`＋`Requests.js`）多三件事，**全部預設關**：
1. 核定 `mgr_approve`、審單 `mgr_req_decide`／`mgr_req_decide_batch`、作廢 `mgr_req_void` 可以帶 **mini 的寫回簽名**（`wb_id`、`wb_ts`、`wb_sig`）；簽過名的同一個 `wb_id` 只寫一次。
2. 指令碼屬性 `DUTY_AUTH=mini` 時，上面四個動作**只收簽過名的**，其他一律回 `moved_to_mini`。
3. LINE 送申請 `req_submit` 可以帶單號 `req_id`；同一個單號只寫一次（重送回原本那張）。
4. （v4）LINE 送申請／取消 `req_submit`、`req_cancel` 可以帶 mini 的寫回簽名＋營運系統代管主管金鑰，代替手機的 `id_token`（第 10 節）；沒帶＝跟現在逐字相同。

## 2. 開關（各店指令碼屬性；全部沒設＝跟現在逐字相同）
| 屬性 | 值 | 預設 | 分類 | 填錯值 |
|---|---|---|---|---|
| `DUTY_AUTH` | `mini`／`on`＝只收 mini；空／`google`／`off`／`shadow`＝現行（**全系統只有這一張表**，`auth_cfg` 也用） | 沒設＝現行 | 放寬性規則（交出核定權） | **認不得的值＝現行（不交出核定權）**＋警告（執行紀錄 `console.warn`；`auth_cfg get` 回 `unknown_value:true`）。正常只由 `auth_cfg` 寫 `mini` 或空字串 |
| `DUTY_VER_STRICT` | 空＝關；`0`／`off`／`false`／`no`＝關；其他＝開 | 沒設＝關 | 保護性檢查（兩個舊缺口：帶 `base_ver` 讀不到版本＝擋；寫入前在 #195 那把指令碼鎖內再比一次版本） | 當開 |
- `DUTY_AUTH=mini` 時，`DUTY_VER_STRICT` 一律當開（不看屬性）。
- v1 的 `DUTY_APPROVE_LOCK` 已拿掉：#195 已在 `handleMgrApprove` 寫入前拿指令碼鎖（`REQ_PEND_BLOCK` 沒關就拿，預設就生效），P3-3 改成在同一把鎖內再比一次版本，不另外包一層鎖（兩層同一把鎖會巢狀，實測每筆都 `busy`）。
- 簽名用的金鑰與店代碼沿用門鈴已設好的 `DUTY_PUSH_KEY`（≥ 32 字）、`DUTY_PUSH_STORE`，**不新增金鑰**；營運系統那一邊是保險箱 `push:<店>`（同 `server/duty-push.js` 驗門鈴用的那把）。
- 讀屬性的成本：上面四個動作（不含 `dry_run`）每次多一次 `getProperties()`；其他動作不多讀。
- `req_submit` 的 `req_id` 沒有開關：**呼叫端不帶就跟現在一樣**（現在沒有任何頁面帶）。

## 3. 寫回簽名 `wb|`
### 3.1 請求長相
原本的請求（含 `mgr_key`、`acting_name` 等全部欄位，跟營運系統現在送的一樣）**多三欄**：
```json
{
  "action": "mgr_approve", "mgr_key": "…", "acting_name": "店長甲（DZY001）",
  "date": "2026-11-21", "emp_id": "E012", "periods": [{"start":"10:00","end":"15:00"}], "base_ver": "Qm9vZm9vYmFyYmF6",
  "wb_id": "wb-gf-000123-1a2b", "wb_ts": 1763712000000, "wb_sig": "<64 個小寫十六進位>"
}
```
| 欄 | 規則 |
|---|---|
| `wb_id` | 寫回單號，`/^[A-Za-z0-9_-]{8,64}$/`。**同一筆寫回重送時不變**；Google 用它防重寫。一個 `wb_id` 只對應一個動作與一組對象，不可重用。防重記號鍵含動作名稱（`dwb:<動作>:<wb_id>`），所以手機若讓不同動作共用同一個 `wb_id`，彼此**不會**被當成對方的重放（各自照簽名與一般規則處理）；同動作同 `wb_id` 才是重放 |
| `wb_ts` | 簽名當下的時間（毫秒，數字）。Google 只收 **現在 ±10 分鐘**。重送時可以（也應該）重簽：換 `wb_ts`、`wb_sig`，`wb_id` 不變 |
| `wb_sig` | `HMAC-SHA256(key=DUTY_PUSH_KEY, msg=簽名字串)` 的小寫十六進位（64 字） |

### 3.2 簽名字串
用 `|` 接起來（UTF-8；各欄照字面，數字用十進位文字）：
```
wb|1|<店代碼>|<action>|<wb_id>|<wb_ts>|<對象>
```
- `<店代碼>`＝該店 `DUTY_PUSH_STORE`（gf、mztjs…，跟門鈴同一個；mini 那邊就是保險箱 `push:<店>` 的 `<店>`）。
- `<對象>` 依動作：
| action | `<對象>` |
|---|---|
| `mgr_approve` | `<emp_id>|<date>|<base_ver>` |
| `mgr_req_decide` | `<id>|<decision>` |
| `mgr_req_decide_batch` | `<ids 用逗號接，照請求裡的順序>|<decision>` |
| `mgr_req_void` | `<id>` |
- `emp_id`、`id` 照請求裡的值轉文字；缺的欄用空字串（例：沒帶 `base_ver` 就是結尾 `…|2026-11-21|`）。
- 簽名綁住「店＋動作＋單號＋時間＋對誰」，時數、理由等內容沒綁（仍要正確的 `mgr_key` 才能過原本的權限檢查）。

範例（假金鑰 `k`×32＝`kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk`、店 `gf`）：
```
msg = "wb|1|gf|mgr_approve|wb-gf-000123-1a2b|1763712000000|E012|2026-11-21|Qm9vZm9vYmFyYmF6"
sig = "70fb31e2d50b704638823055eab0131de269ea4f818d7b73a95d41d18c6ea80b"   （tests/duty-auth.test.js W01 用同一組值比對 Google 端算的結果）
```
Node：`crypto.createHmac('sha256', key).update(msg, 'utf8').digest('hex')`（跟門鈴 `dutyPushSign_` 同一套 Apps Script 函式）。

### 3.3 Google 怎麼判（順序）
1. 動作不是上面四個，或 `dry_run:true` → 照現在（`mgr_approve_check`、只檢查不寫入都不擋、不驗簽）。
2. 請求有沒有帶 `wb_*`（三欄任一欄出現就算帶）：
   - `DUTY_AUTH=mini`：**沒帶 → `moved_to_mini`**；帶了但不合格 → 回對應錯誤（3.4），不寫。
   - 現行模式（沒設）：沒帶 → 照現在；帶了但不合格 → **當沒帶**（照現在，不防重）；帶了且合格 → 照現在判＋防重。
3. 簽名合格後，`DUTY_AUTH=mini` 的 `mgr_approve` 還要有 `base_ver`，沒有 → `need_base_ver`。
4. **防重（同一把指令碼鎖內查＋放記號）**：拿鎖（最多等 10 秒，拿不到 → `busy`）→ 查記號 `dwb:<動作>:<wb_id>`（2026-11-21 起鍵含動作名稱；記號內存的 `a`＝動作，讀到時還要比一次，不同當沒命中。舊格式 `dwb:<wb_id>` 只在換版後最多 6 小時內還會讀到，動作相同才算命中，見 10.5）：
   - 已寫好 → 直接回當時的成功結果，加 `dup:true`（不再寫）。
   - 正在寫（另一個執行剛放的記號）→ `busy`（`wb_pending:true`）。
   - 沒有 → 放「正在寫」記號（10 分鐘），放鎖，照原本流程判＋寫。
5. 寫完：成功（`ok:true`）→ 記號改「已寫好」並存結果，**留 6 小時**；失敗或丟例外 → 記號拿掉（下一次重送會重新判）。
6. `mgr_approve` 帶 `base_ver`、`DUTY_VER_STRICT` 開（或 `mini`）時：讀不到版本 → `ver_unknown`；寫入前在 #195 那把指令碼鎖內（最多等 10 秒，拿不到 → `busy`）再比一次版本，對不上 → `stale_ver`。`REQ_PEND_BLOCK=off` 時也照樣拿這把鎖。

### 3.4 回應一覽（`ok:false` 時 HTTP 仍是 200，看 `error`）
| `error` | 什麼時候 | 營運系統該怎麼做 | 範例 |
|---|---|---|---|
| （成功） | 照原本動作的成功回應 | 標寫回完成 | `{"ok":true,"date":"2026-11-21","emp_id":"E012",…}` |
| 成功＋`dup:true` | 同一個 `wb_id` 先前已寫好（6 小時內） | 標寫回完成（**不是**衝突） | `{"ok":true,…,"dup":true,"wb_id":"wb-gf-000123-1a2b"}` |
| `moved_to_mini` | `DUTY_AUTH=mini`、沒帶簽名（舊門市核定頁、手打 API） | 營運系統不該收到；收到＝自己忘了簽，當程式錯誤 | `{"ok":false,"error":"moved_to_mini","message":"核定已改在管理系統。系統暫停時請等恢復，不要改用其他頁面。"}` |
| `bad_wb` | `wb_id` 格式錯、`wb_ts` 不是數字、`wb_sig` 不是 64 字十六進位 | 不重試，列衝突（程式錯誤） | `{"ok":false,"error":"bad_wb","message":"寫回欄位格式不對"}` |
| `wb_no_key` | `DUTY_AUTH=mini` 但這家店 `DUTY_PUSH_KEY`／`DUTY_PUSH_STORE` 沒設好 | 不重試，通知（這家店不該切 mini） | `{"ok":false,"error":"wb_no_key","message":"這家店還沒設好寫回金鑰"}` |
| `wb_ts` | `wb_ts` 超出 Google 現在 ±10 分鐘 | 重簽（新 `wb_ts`）再送；連續發生＝mini 時鐘偏了 | `{"ok":false,"error":"wb_ts","message":"寫回簽名時間超過 10 分鐘","now":1763712900000}` |
| `bad_sig` | 簽名對不上（金鑰、店代碼、對象欄不同） | 不重試，列衝突並通知 | `{"ok":false,"error":"bad_sig","message":"寫回簽名不對"}` |
| `need_base_ver` | `mini` 模式、簽名的 `mgr_approve` 沒帶 `base_ver` | 不重試，程式錯誤 | `{"ok":false,"error":"need_base_ver","message":"核定要帶版本"}` |
| `busy` | 鎖拿不到；或同一個 `wb_id` 正在寫（`wb_pending:true`） | **重試**（同 `wb_id`、可重簽） | `{"ok":false,"error":"busy","message":"系統忙碌，請再按一次"}`／`{"ok":false,"error":"busy","message":"這筆正在寫入，請幾秒後再送一次","wb_pending":true}` |
| `ver_unknown` | 帶了 `base_ver`，Google 讀不到現在的版本（讀不到當天資料、名單裡沒有這個人、算不出版本） | **重試**（設計 §4.5：3 次仍失敗＝衝突） | `{"ok":false,"error":"ver_unknown","message":"資料正在更新，請幾秒後再按一次"}` |
| `stale_ver` | 版本對不上（現有行為，沒變） | 衝突，不重試 | `{"ok":false,"error":"stale_ver","message":"…","cur_ver":"…"}` |
| 原本的各種規則錯誤 | `not_pending`、`need_proof`、`pay_locked`、`unauthorized`… | 照設計 §4.5：真衝突 | 照原本 |

### 3.5 營運系統要注意的三件事
1. **6 小時後記號會消失**（CacheService 上限）。重送超過 5 小時還沒成功就不要再送，改走對帳。記號被 Google 提早清掉時，Google 就照原本流程再判一次：核定會因 `base_ver` 已變而回 `stale_ver`、審單回 `not_pending`（「這筆已經處理過了」）、作廢回 `not_approved`。**重送（第 2 次以上）收到這三種，先照下面確認是不是自己上一次其實已經寫進去，再決定算不算衝突**：
   - **第一步：當天指紋**（R 線契約 `r-line.md` 第 4 節）。用 `relay_pull {with:{fp:true}}` 重拉這家店的指紋（或等下一次每小時對帳），取 `fp.<表>[<日期>]`：核定看 `approved`、審單與作廢看 `requests`（日期＝申請單的 `date`）。mini 用自己原始表、同一套 `rowCanon`／`fpOfRows` 算同一天，值是 `"<列數>:<雜湊>"`。**兩邊相同＝Google 那天跟 mini 一模一樣＝自己那筆已寫進去，標完成**。
   - **第二步：指紋不同時看那一列**（`relay_pull {with:{rows:true}}`，或 R 線副本表 `g_approved`／`g_requests` 重拉後）：
     - 核定：`approved` 有 `date`＝那天、`emp_id`＝那人、`periods`、`approved_hours`、`status_text`、`manager_name` 都等於 mini 寫回的值，而且沒有更晚的列（`entered_at` 最大的那列就是它）。`entered_at` 是 Google 寫入時間，不比。另一個捷徑：`stale_ver` 回應帶 `cur_ver`，跟 mini 照自己寫完後的原始列用同一套 `dutyVerOf_` 算出的版本相同，也算同一筆。
     - 審單：`requests` 那個 `id` 的 `status` 是自己的決定（`approved`／`rejected`），`decided_by` 是自己送的核定人姓名（`acting_name`），退回的 `reject_reason` 也相同。
     - 作廢：那個 `id` 的 `status`＝`voided`，`voided_by`、`void_reason` 跟自己送的一樣。
   - 兩步都對不上＝真衝突（別人改過），列「衝突待處理」。
2. 一筆寫回只有一個 `wb_id`；批次審單（`mgr_req_decide_batch`）整批一個 `wb_id`，成功結果裡的 `done`／`skipped` 照原本。
3. 同一店同時送很多筆會排同一把指令碼鎖：一筆一筆送（隊伍本來就是逐筆），不要並發。

## 4. `req_submit` 單號（LINE 送申請）
### 4.1 請求
原本 `req_submit` 的欄位（`id_token`、`kind`、`date`…，含兩段以上的 `segments`）多一欄：
```json
{ "action": "req_submit", "id_token": "…", "kind": "ot", "date": "2026-11-21", "start": "18:00", "end": "20:00", "reason": "…",
  "req_id": "r0123456789abcdef" }
```
- `req_id`：`/^r[0-9a-f]{16}$/`（跟打卡單號同一個格式）；手機產生，**送 mini 與改送 Google 用同一個**。
- 沒帶或空字串＝跟現在完全一樣（Google 自己編號）。帶了但格式不對 → `{"ok":false,"error":"bad_req_id","message":"申請單號格式不對"}`（不寫）。

### 4.2 語意（全部在 `req_submit` 原本那把指令碼鎖內）
- 申請單編號（requests 分頁的 `id` 欄）**直接用 `req_id`**；一次送多段時第 n 段用 `<req_id>_<n>`（`_1`、`_2`…）。所以 mini 端用同一個編號就對得上 Google 那一列，之後審單、作廢都用這個 `id`。
- 鎖內先找 requests 分頁有沒有 `id`＝`req_id` 或開頭是 `<req_id>_` 的列：
  - 有，而且都是這位同仁的 → **不寫**，回當時那張（或那幾張）單現在的樣子，加 `dup:true`（狀態可能已經不是審核中，照實回）。
  - 有，但不是這位同仁的 → `{"ok":false,"error":"req_id_taken","message":"申請單號重複，請重新送出"}`（不寫，也不回別人的單）。
  - 沒有 → 照原本規則判、寫，編號用 `req_id`；寫完放鎖前 `SpreadsheetApp.flush()`。
- 這是查試算表本身（不是暫存記號），所以**沒有時間限制**：mini 停機一天後回來再送，同一個單號還是只算一張。
- **同號查重排在鎖月、額度等檢查之前**（v3）：已寫過的單號，就算那個月後來鎖了，補送也回 `dup`，不回 `pay_locked`。
- 回應形狀跟原本一樣（單張：`{ok, request, summary}`；多段：照原本多段的回應），重送多 `dup:true`。
- `DUTY_AUTH` 不影響 `req_submit`（設計 §4.3：LINE 送出不擋）。身分照舊用 `id_token` 驗：mini 代送時要帶手機的 `id_token`（LINE 的 token 約 1 小時過期；過期 → 原本的 `invalid_token` 類錯誤，mini 要讓手機重送或走對帳）。~~沒有「用簽名代替 id_token」的路~~ **v4 起有**：見第 10 節（Eason 2026-11-21 定案方案 A）。

## 5. 遠端設定 `auth_cfg`（給 `ops/duty-auth.sh`）
這台沒有別的方式改指令碼屬性，所以比照門鈴的 `push_cfg` 開一個設定動作（掛在 `duty_changes` 底下，不新增動作名稱，不記成考勤變動）。
```json
{ "action": "duty_changes", "mgr_key": "<營運系統代管主管金鑰>", "admin_key": "<管理金鑰>", "acting_name": "資訊部（DZY000）",
  "auth_cfg": { "mode": "mini", "ver_strict": true, "ts": 1763712000000, "nonce": "cfg-gf-0001-7f3a", "sig": "<64 個小寫十六進位>" } }
{ "action": "duty_changes", "mgr_key": "…", "admin_key": "…", "auth_cfg": { "get": true } }
```
- **驗證（三把金鑰都要有）**：①主管金鑰（`managers` 分頁上在職的那把）＋②管理金鑰 `admin_key`（同 `push_cfg`）＋③這家店已設門鈴金鑰時，還要 mini 的設定簽名：
  `sig = HMAC-SHA256(DUTY_PUSH_KEY, "cfg|2|<店代碼>|<mode 照請求原字小寫>|<ver_strict：1／0／沒帶寫 ->|<ts>|<nonce>")`，`ts` 只收 Google 現在 **±2 分鐘**；
  `nonce`＝一次性單號 `/^[A-Za-z0-9_-]{8,64}$/`，每次呼叫都要新的；用過的（暫存區 10 分鐘＋`DUTY_AUTH_LOG` 的 `n` 兩處查）回 `replay`、不動。
  沒設門鈴金鑰的店（瑞光、文心）只能設 `google`（＝現行），切 `mini` 一律 `need_key`。
- **值**：`mode` 只認 `google`、`mini`（別名 `off`、`shadow`＝`google`；`on`＝`mini`）。營運系統的 shadow 模式在 Google 端就是 `google`。`ver_strict` 只認 `true`／`false`，沒帶＝不動。**其他任何值 → `bad_input`，屬性一個都不動（維持原值）**。
- **只寫白名單**：`DUTY_AUTH`（mini→`mini`、google→空字串）、`DUTY_VER_STRICT`（true→`1`、false→空字串）。不碰金鑰、店代碼、其他屬性（有測試）。
- **紀錄**：每次寫入記一筆到 Apps Script 執行紀錄，並存進指令碼屬性 `DUTY_AUTH_LOG`（最近 20 筆 `{at, by, mode, ver_strict, from, n}`；`n`＝nonce；`by`＝主管名單上的名字＋`acting_name`，不含金鑰）。`get:true` 讀得到。
- **回應**：
  - 成功 `{"ok":true,"auth_cfg":{"mode":"mini","ver_strict":true},"changed":true}`
  - 讀現況 `{"ok":true,"auth_cfg":{…},"log":[{"at":"2026-11-21T15:00:00+08:00","by":"營運系統代管／資訊部（DZY000）","mode":"mini","ver_strict":true,"from":"google"}]}`
  - 錯誤：`unauthorized`（任一把金鑰錯）、`bad_sig`（缺簽名、缺 nonce 或簽名錯）、`wb_ts`（超過 ±2 分鐘，附 `now`）、`replay`（nonce 用過）、`bad_input`（值認不得）、`need_key`（沒門鈴金鑰卻要切 mini）、`busy`、`not_supported`（那家店的 `Requests.js` 還是舊版）。
- 生效：下一筆核定就照新模式（不快取）。

## 5b. 版本與退回
- 上線（D2）：九店換 `DutyFeed.js`＋`Requests.js`（＋`程式碼.js` 的程式部分，設定區逐位元組保留），屬性全空 → 跟現在一樣。
- 開：`ops/duty-auth.sh <店> mini --go` 用第 5 節設 `DUTY_AUTH=mini`（S 線）；舊缺口修正可以逐店先開 `DUTY_VER_STRICT`（`auth_cfg {mode:'google', ver_strict:true}`）。
- 退回：清空屬性（秒級，下一筆生效）；程式退回＝部署包 `p3g/rollback_one.sh <店>`。

## 6. 測試對照
`tests/duty-auth.test.js`（寫回、模式、鎖）、`tests/duty-auth-cfg.test.js`（第 5 節）、`tests/req-submit-id.test.js`（第 4 節）、`tests/duty-auth-same.test.js`（屬性全空＝跟改版前逐字相同）、`tests/line-wb.test.js`（第 10 節：12 組權限對照＋外部入口冒名）、`tests/line-wb-same.test.js`（沒帶簽名的 LINE 申請＝跟 6c5f137 逐字相同）、`tests/revoke-mini-block.test.js`（第 9 節）、`tests/gate-holes-mini.test.js`（第 11 節：擋套用、預覽不擋、google 類＝跟 dcd5c50 逐字相同、刻意放行的入口連 mini 都逐字相同）。範例 JSON 直接取自測試輸出。S 線寫假 Google 時照第 3.4、4.2、5 節。

## 7. v1 → v2 差異（S 線要對的）
- 拿掉 `DUTY_APPROVE_LOCK`。鎖等待從 20 秒改成 10 秒（#195 那把）；`busy` 的意思不變，照樣重送。
- 新增第 5 節 `auth_cfg`（`ops/duty-auth.sh` 要改成呼叫它）。
- 第 3.5 節寫明重送時怎麼用指紋與原始列確認。

## 8. v2 → v3（2026-11-21 驗收五點）
- **P1**：`DUTY_AUTH` 只剩一張表（第 2 節）；`shadow` 一律＝現行；認不得的值＝現行＋警告（原本當 mini）。
- **P2**：`auth_cfg` 簽名改 `cfg|2|…|ts|nonce`，時間窗 ±2 分鐘、nonce 一次性（第 5 節）。**S 線 `ops/duty-auth.sh` 要改成帶 `nonce`**。
- **P4**：`req_submit` 同號查重提前（第 4.2 節）。
- **P5（說明，不改程式）`dup` 記號只在暫存區 6 小時的風險**：
  - 核定寫回的簽名只在 `wb_ts` ±10 分鐘內有效，所以**被別人攔下重放**只可能發生在簽名後 10 分鐘內；這段時間「已寫好」記號一定還在（6 小時、正常不會 10 分鐘就被清），重放直接回 `dup`。
  - 6 小時只限制 **mini 自己重送**（每次重簽、`wb_id` 不變）。記號提早被清或超過 6 小時，Google 就照原流程再判：核定有 `base_ver`（第二次一定 `stale_ver`）、審單看狀態（`not_pending`）、作廢看狀態（`not_approved`），**不會重寫**；營運系統照第 3.5 節用指紋確認是不是自己寫過的，不會誤判成衝突。
  - 所以不另外在試算表或屬性留永久記號：屬性每天寫入有額度、試算表要新分頁或新欄（會改指紋與表結構），換到的只是「回 `dup` 而不是回原流程錯誤」，安全性沒變。`req_submit` 的單號本來就查試算表（永久）。

## 9. v3.1：`bind_revoke`／`ft8_revoke` 在 mini 模式擋套用（2026-11-21 大腦定案）
- 店切 mini 後核定正本在 mini；Google 端再把已核定日搬到 `approved_revoked` 會讓兩邊不一致，所以 `apply:true` 擋，**只預覽（`apply` 沒帶／false）不擋**。
- 保護性檢查（`Requests.gs` `reqRevokeMiniBlock_`，在 `bindRevokeRun_` 拿到指令碼鎖之後查，跟 `auth_cfg` 切換互斥）：

| `DUTY_AUTH` | `apply:true` 的結果 |
|---|---|
| `mini`／`on` | `{ok:false, error:'moved_to_mini', message}`，一筆都不搬 |
| 認不得的值 | `{ok:false, error:'auth_unknown', message}`（核定照 P1 留在 Google，但搬資料的動作等值改正再做） |
| 讀不到指令碼屬性 | `{ok:false, error:'auth_unknown', message}` |
| 沒設、空、`google`／`off`／`shadow` | 跟改版前逐字相同（`tests/revoke-mini-block.test.js` 第四段跟 main 比回應與兩張表） |

- 管理金鑰錯照舊先回 `unauthorized`。要在 mini 模式下撤銷：先用 `auth_cfg` 把該店切回 google，做完再切回 mini；或由 mini 端處理。營運系統呼叫這兩個動作時要認得 `moved_to_mini`／`auth_unknown`。

## 10. v4：LINE 申請的簽名寫回（方案 A，2026-11-21 Eason 定案四題全照推薦）
為什麼：mini 已收的 LINE 申請原本要帶手機的 `id_token` 代送（營運系統只放記憶體 ≤2 小時），Mac mini 重開或憑證過期就送不了（`line_token_lost`）。改成 mini 驗完 LINE 身分後用 mini 的簽名寫回。

### 10.1 請求
原本 `req_submit`／`req_cancel` 的欄位，加：`emp_id`（mini 判出的工號）、`mgr_key`（**營運系統代管**的那把：managers 列 `allow_acting=TRUE`）、`wb_id`、`wb_ts`、`wb_sig`；`id_token` 營運系統記憶體裡還有就帶、沒有就不帶。
```
wb|1|<店代碼>|req_submit|<wb_id>|<wb_ts>|<emp_id>|<req_id>|<kind>|<date>
wb|1|<店代碼>|req_cancel|<wb_id>|<wb_ts>|<emp_id>|<id>
```
- `req_submit` 的 `wb_id` **必須等於** `req_id`（`^r[0-9a-f]{16}$`），不等＝`bad_wb`。`req_cancel` 的 `wb_id`＝手機為這次取消產生的單號（即使跟某張送單的 `wb_id` 相同，取消也不會被當成送單的重放）。金鑰、時間窗（±10 分鐘）、每次重送重簽、`wb_id` 不變，都同第 3 節。
- 範例（假金鑰 `k`×32、店 `mztjs`）：`msg = "wb|1|mztjs|req_submit|r0000000000000002|1763344801000|E01|r0000000000000002|leave|2026-11-16"`、`sig = "15c6b1bd601e0118da8aae622bfb91a0bee04faf24b1c856e7c91704178e4600"`（`tests/line-wb.test.js` W10 比對 Google 端算的結果；營運系統 `wbTarget` 測試用同一組值比對）。

### 10.2 Google 怎麼判（只有帶了 `wb_*` 才進這條；沒帶＝一個屬性都不多讀、逐字同 v3.1）
1. 驗簽（`dutyWbCheck_`）＋`wb_id`＝`req_id`。不合格：`DUTY_AUTH=mini` 回錯（`bad_wb／wb_no_key／wb_ts／bad_sig`）；現行模式＝當沒帶（照舊用 `id_token`，沒有就 `invalid_id_token`）。
2. 第二道：在職主管金鑰而且是營運系統代管那把（`allow_acting=TRUE`），否則 `unauthorized`（題 1）。
3. 認人：`emp_id` → 名冊在職且唯一那列；沒綁 LINE、離職、查無＝`not_bound`；一個 LINE 綁兩位在職／同工號兩列在職＝`line_identity_conflict`。帶了 `id_token` 且驗得過：要是同一個 LINE 帳號，不同＝`line_emp_mismatch`；驗不過（過期）＝當沒帶。
4. 節流照舊（全站 600／分、每人 30／分 → `too_many`）；同一個 `wb_id` 的「正在寫／已寫好」記號同第 3.3 節（`busy`／`dup`）。
5. 之後**一律照原本規則判、寫**（同號查重、鎖月、額度、特休滿半年、補休限正職、多段、重疊、只能取消自己審核中的單）。`DUTY_AUTH` 不影響。
6. **沒有 token 的非光復店**（光復店同專案、用名冊上的 LINE 帳號直接算，跟現在一樣）只換三個「問光復」的來源：
   - 鎖月：用主管金鑰問 `payroll_leave_options {lock_only:true}`（光復同一個 `payMonthLocked_`，跟 id_token 那條共用 60 秒暫存）。**問不到＝`busy`**，營運系統稍後重送（題 3：不可查不到就不擋）。
   - 特休滿半年：`payroll_annual_from`（主管核准時用的同一支）。**問不到比照鎖月回 `busy`（Eason 2026-11-21 定案）**：連不上／逾時、`ok` 不是 true、沒給 `annual_from`、給的不是日期 → 該次送單回 `busy`（營運系統稍後以同 `wb_id` 重送），不寫入、不留「正在寫」記號。問到了照舊判斷：`annual_from` 為空字串（光復明確回這個人沒有到職日資料／不適用）＝不擋；有日期且送單日早於它＝`annual_not_eligible`。只影響特休（單段、多段都是）；其他假別不多問光復；有 token 的簽名路與 id_token 路（`reqAnnualFromLine_`）、主管核准／代開（`reqAnnualFromEmp_`）都不動（查不到仍不擋）。
   - 本人額度表沒有對等來源：生理假、家庭照顧假、病假（年度用完規則開著時）回 `{"ok":false,"error":"need_line_token","message":"這張假單要用同仁本人的 LINE 登入確認額度，登入憑證已不在，請人工處理"}`，不寫（題 2＝A；營運系統列衝突 `line_token_lost`）。
7. 試算表不加欄（題 4）；Apps Script 執行紀錄留一行「LINE 簽名寫回 店 動作 單號（無 token）」，不含姓名。

### 10.3 回應一覽（新增的；其餘同原本 `req_submit`／`req_cancel` 與第 3.4 節）
| `error` | 什麼時候 | 營運系統該怎麼做 |
|---|---|---|
| （成功／`dup:true`） | 寫好／同號已寫過 | 完成 |
| `unauthorized` | 主管金鑰錯或不是代管那把 | 衝突，不重試（設定錯） |
| `not_bound`／`line_identity_conflict`／`line_emp_mismatch` | 第 3 步 | 衝突，不重試 |
| `need_line_token` | 第 6 步 | 衝突 `line_token_lost`（同現在人工處理） |
| `busy`／`too_many` | 鎖、記號、光復查不到鎖月、沒 token 的特休光復查不到滿半年那天、節流 | 重送（同 `wb_id`、重簽） |
| `not_pending`（取消，第 2 次以上） | 記號被清掉後重送 | 看副本那列 `status=cancelled`、`decided_by=本人取消` → 是＝完成 |

### 10.4 「誰送的」只能從簽名包裝進來
`handleReqSubmit_`／`handleReqCancel_` 的第二個參數（已認好的人）只有 `DutyFeed.gs` `dutyLineWbRun_` 在第 1、2 步都過了才傳。`doPost` 的路由（`Liff.gs` `req_submit: function (b) { return handleReqSubmit_(b); }`）只傳一個參數，外部請求塞 `emp_id`、`who`、`wbWho`… 都不會被採用（`tests/line-wb.test.js` X01–X08 直接打 `doPost` 驗）。

### 10.5 防重記號鍵含動作名稱（2026-11-21，驗收補洞）與換版相容
- 原本鍵是 `dwb:<wb_id>`，不含動作：手機若讓「取消」用跟某張「送單」相同的 `wb_id`，取消會被當成送單的重放，回成功與送單當時的結果、實際沒取消。現在鍵是 `dwb:<動作>:<wb_id>`（`mgr_approve`、`mgr_req_decide`、`mgr_req_decide_batch`、`mgr_req_void`、`req_submit`、`req_cancel` 各一把，多段送出同 `req_submit`），讀與寫一致；記號內存的 `a` 讀取時也比一次。
- **換版瞬間**：讀取時新鍵找不到會再讀一次舊鍵 `dwb:<wb_id>`，且記號內的動作相同才算命中（動作不同＝不命中），所以換版前 6 小時內寫好的記號仍擋得住同動作重送；寫、刪只動新鍵（舊鍵自然過期）。現況沒有任何店是 mini 模式，沒有進行中的寫回。**若未來在有 mini 店時再改鍵格式，要先清空營運系統的寫回佇列（或確認沒有 6 小時內待重送的項目），再換版。**
- 營運系統（mala-clock-relay、mala-store-ops）不依賴鍵格式：搜 `dwb:` 只有 Google 端與其測試。

### 10.6 已接受風險：簽名涵蓋的欄位
簽名只綁**工號、單號、類別、日期**（取消＝工號、申請編號；核定／審單另綁各自的對象），**不綁時數、假別細項、理由**等其他欄位。要利用這點，得先攔截 mini → Google 的 HTTPS 連線並改內容，且仍須在 ±10 分鐘內、持有同一個 `wb_id`；視為可接受，不為此加欄位進簽名（加了要雙邊同步改、會破壞既有簽名範例）。

## 11. v4.1：mini 模式下所有改核定結果的入口（2026-11-21 補洞 gate-holes）
店切 mini（`DUTY_AUTH=mini`／`on`）後，Google 端只該接受 mini 簽名寫回。逐一盤點會寫 `approved`／`requests`／`leave` 的入口，處理分四類：

| 入口 | 寫什麼 | mini 模式 | 依據 |
|---|---|---|---|
| `mgr_approve`、`mgr_req_decide`、`mgr_req_decide_batch`、`mgr_req_void` | approved＋leave／requests | **只收簽名**（第 3 節，`dutyAuthRun_`） | v1 |
| `req_submit`、`req_cancel` | requests（審核中） | 有簽名走第 10 節；**沒簽名照舊**（同仁本人 id_token） | v4，刻意放行 |
| `bind_revoke`、`ft8_revoke` 的 `apply:true` | approved → approved_revoked | **擋**（第 9 節） | v3.1 |
| `final_orphan_scan` 的 `apply:true` | approved → approved_revoked、leave → leave_revoked | **擋**（本節，新增） | v4.1 |
| `backfill_missing_groups` 的 `apply:true`（含編輯器手動跑 `backfillMissingPunchGroups(…, true)`） | approved 補一列（改 status_text） | **擋**（本節，新增） | v4.1 |
| 05:00 排程 `dailyMonthlyRebuild` → `recheckPendingApprovalStatuses`；手動 `recheck_approvals` | approved 補一列（系統重算） | **照跑**（Eason 定案：薪資全勤要用）；手動那支呼叫同一個函式、不帶參數，範圍與排程相同 | 刻意放行 |
| `mgr_req_proxy`（主管代開） | requests（審核中，`proxy_by`） | **照舊**：只開審核中的單，核准仍要走 `mgr_req_decide`（只收簽名）；比照沒簽名的 `req_submit` | 刻意放行 |
| `req_attach`（補附證明） | requests.attach_id（只限本人審核中的請假） | **照舊**：不改狀態，比照 `req_cancel`；2026-12-04 起另外收 mini 簽名寫回（第 12 節） | 刻意放行 |
| `liff_punch`／`relay_append` 順手標 `seen_at` | requests.seen_at（已讀） | 照舊：只是「已告知同仁」記號 | 刻意放行 |
| `mgr_device_decision`、`approve_device`（新裝置核准／退回） | roster、events（不寫 approved） | **照舊**（主管日常操作；events 正本在 mini，快速通道定時整批拉回（預設 10 分鐘、閒時 30 分鐘）、狀態以 Google 為準；不直接寫 approved，已核定日的狀態字由 05:00 系統重算補） | 刻意放行，見下 |
| 總部 `mirror_run`／04:00 `mirrorFromSources`（Mirror.gs，只裝總部） | approved／leave 鏡像列（`mirror_src`） | 照舊；**總部要切 mini 前要另外設計** | 範圍外 |
| `setup_sheets` | approved／leave 只重寫表頭 | 照舊 | 不改資料 |

擋的規則同第 9 節（`Requests.gs` `reqMiniApplyBlock_(動作名稱)`；`reqRevokeMiniBlock_()` 改成呼叫它、撤銷的訊息逐字不變）：

| `DUTY_AUTH` | `apply:true` 的結果 |
|---|---|
| `mini`／`on` | `{ok:false, error:'moved_to_mini', message}`，一列都不動；訊息含「舊資料清理」或「少刷回填」 |
| 認不得的值、讀不到指令碼屬性 | `{ok:false, error:'auth_unknown', message}` |
| 沒設、空、`google`／`off`／`shadow` | 跟改版前逐字相同（`tests/gate-holes-mini.test.js` 第四段跟 dcd5c50 比回應與七張表） |

- 位置：`final_orphan_scan` 在拿到指令碼鎖之後、掃描與搬列之前（跟 `auth_cfg` 切換互斥，同第 9 節）；`backfill_missing_groups` 在日期檢查之後、讀表之前（**這支原本就沒有鎖**，見風險）。管理金鑰錯、日期錯、沒帶 `keys` 的回應照舊（先於擋）。`apply` 只認布林 `true`，其他值＝預覽，跟原本一樣。
- 風險：`backfill_missing_groups` 套用沒有拿指令碼鎖，若正在跑的同時用 `auth_cfg` 切 mini，已開始的那一次會寫完。這支是資訊部手動跑的一次性工具，切店前確認沒有人在跑即可；要完全互斥得替它加鎖（會改 google 模式的行為，未做）。
- 營運系統呼叫這兩個動作時要認得 `moved_to_mini`／`auth_unknown`（同第 9 節）。

## 12. v5：考勤正本搬到 mini 的 Google 端換版 G1–G4（2026-12-04，mala-clock-in `feat/mm-wp6`；設計稿 `_brain_out/mini-master-1204/design.md` 第 9 節）
九店同一包、一次換版。**都是加法**：沒帶新東西時回應、試算表、屬性讀取次數跟換版前逐字相同（`tests/mm-wp6-google.test.js` 對基準版本比）。

| 代號 | 改什麼 | 檔案 | 舊版 mini／沒帶新欄位時 |
|---|---|---|---|
| G1 | **補證明收簽名**：`req_attach` 照 `req_cancel` 的寫法收 `wb_*`。簽名對象＝`工號｜申請編號｜attach_id`（`body.emp_id`、`body.id`、`body.attach_id`）；`wb_id` 要符合 `^[A-Za-z0-9_-]{8,64}$`（不必等於申請編號，補證明可重複換附件，各用新的 `wb_id`），重送同一個 `wb_id`＝`dup:true`；認人、金鑰、節流、記號全走 `dutyLineWbRun_`（第 10 節那一套），`DUTY_AUTH=mini` 簽名不合格＝回錯、google 模式＝當沒帶（照 id_token） | `Requests.gs` `handleReqAttach_`、`DutyFeed.gs` `dutyWbTarget_`／`DUTY_LINE_ACTIONS_` | 沒帶 `wb_*`：第一行不成立，照舊只用 `id_token`（DUTY_AUTH=mini 也不擋，刻意放行同第 11 節） |
| G2 | **帶列回報 `G_LOCK_ROWS`**：`relay_pull` 帶 `with.rows`／`with.fp`、**而且帶 `with.m_rows:true`**（2026-12-05 第 5 輪：快速通道正本開關開著才帶；沒帶＝回應跟改版前逐字相同）時，`config.lock_rows＝{on, scope}`（`on`＝這家店的 `G_LOCK_ROWS` 有沒有開，判斷同鎖月那支 `relayGLockRowsOn_`；`scope`＝`month`／`store`）。唯讀；只有光復（薪資鎖月在光復）的值有意義 | `RelayG.gs` `handleRelayPull_` | 沒帶列的拉回一個字不變；多的欄位舊版 mini 不看 |
| G3 | **帶列多帶兩張打回留底**（同 G2，只在 `with.m_rows:true` 時）：`rows`／`fp` 多 `approved_revoked`（日期欄 `date`）、`leave_revoked`（日期欄 `日期`）。分頁不存在＝回空表；讀不了只那張標 `rows_error`、fp 為 null | `RelayG.gs` `RELAYG_ROW_SHEETS_` | 舊版 mini 只走自己的三張表，多的兩張不看；前三張的 rows／fp／managers 逐字相同 |
| G4 | **鎖月訊息**：mini 回報 `rows.src:'master'`（選填 `rows.n`＝沒對齊總筆數）的店，「沒對齊」三種擋（`g_rows_fp`／`g_rows_unwb`／`g_rows_conflict`）的字改成「考勤正本（Mac mini）和 Google 這個月還有 N 筆沒對齊，這次沒有鎖定。請找資訊部處理。」；**擋與不擋、錯誤碼都不變**，沒比完、問不到筆數、過期、沒回報照舊字 | `RelayG.gs` `relayGLockRowsIn_`／`relayGLockRowsBlock_` | 沒帶 `src`：存進 `G_RECON` 的內容與訊息逐字相同 |

mini 端要配合的（不在本 repo）：正本開關開著時，`relay_pull` 帶列要多帶 `with.m_rows:true`；`relay_mode` 的 `recon.<店>.<月>.rows` 正本店多送 `src:'master'`；`relay_pull` 的 `rows`／`fp` 多存兩張留底；紅燈 3 的自動確認＝讀 `config.lock_rows.on`（光復必須是 `true`，否則鎖月保護全失效）。
LINE 申請頁（`req-line.js`，GitHub Pages）另案：補證明改走 `sendReq('attach', …)`，逐店開關預設全關，見 `tests/req-line-mini.test.js` 檔頭。

