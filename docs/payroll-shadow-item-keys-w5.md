# 薪資影子匯出 w5：item_key 逐項歸類（item_label／memo 允許清單的依據）

Payroll.gs 行號以 feat/payshadow-w5 為準。`source` 欄在 :8065／:8066 一律以 `auto` 寫入（含 custom_*、bonus_*），所以 `source = auto` 不代表是程式固定文字；
匯出端改看 `item_key` 允許清單（`PAY_SHADOW_ITEM_LABEL_KEYS_`、`PAY_SHADOW_ITEM_MEMO_KEYS_`，Payroll.gs 緊接在 `PAY_SHADOW_W5_` 後面）：
只有 `source` 剛好是 `auto`、而且 `item_key` 在清單內才出；清單外（含沒登記的新 key）一律不出（回應列裡沒有這個鍵）。

`tests/payroll-shadow-export-w5.test.js` 會掃 Payroll.gs 所有會產生 item 的 key，逐一對照本表：多一個 key 而本表沒有、或本表的「進清單」欄跟常數不一致，測試就紅。
**加 key 的流程**：先查它的名稱與備註不含任何人填的內容，再改本表、兩個常數、測試登記。

分類：固定＝程式內寫死的文字；固定＋數字＝固定文字加倍率、天數、分鐘、時數（來自常數或計算）；含人填＝文字取自會計、同仁或設定表輸入。

## 一、進 label 清單（名稱固定，或固定＋數字）

| item_key | 產生處 | label | memo | label 清單 | memo 清單 |
|---|---|---|---|---|---|
| `base_salary` | :3381 | 固定「底薪」 | 無 | 是 | 否 |
| `overtime` | :3394 | 固定「加班」（舊月份算法） | 無 | 是 | 否 |
| `shortfall_hours` | :3397 | 固定「不足時數」（舊月份算法） | 無 | 是 | 否 |
| `ot_w43` | :3270 | 固定＋倍率常數 PAY_OT_MUL_*（:2930-2931） | 無 | 是 | 否 |
| `ot_w53` | :3271 | 固定＋倍率常數 | 無 | 是 | 否 |
| `ot_rest` | :3275 | 固定「休息日出勤（加成）」 | 固定＋數字：「前2H×倍率 時數H、3–8H×…」（:3276，倍率常數與時數） | 是 | 是 |
| `ot_rdo` | :3280 | 固定「例假出勤（加發一日）」 | 無 | 是 | 否 |
| `ot_hol` | :3281、:3283 | 固定「國定假日出勤（加發時數）」；選舉日用常數 PAY_ELEC_LABEL（:2954「選舉日出勤」） | 無 | 是 | 否 |
| `ot_rdo_h` | :3285 | 固定「例假出勤加倍」 | 無 | 是 | 否 |
| `attend_bonus` | :3411 | 固定「績效獎金／全勤獎金」＋原因（payAttendVoid :3759：固定文字加忘刷天數、遲到／早退分鐘；payFamilyOverVoid_ :2850：固定文字加假別上限天數）；原因文字全是固定文字加數字 | 無 | 是 | 否 |
| `meal_sub` | :3416 | 固定「餐費補助」 | 無 | 是 | 否 |
| `hourly_wage` | :3439 | 固定「薪資（時數）」 | 無 | 是 | 否 |
| `pt_attend_plus` | :3440 | 固定「滿勤加給」 | 無 | 是 | 否 |
| `pt_tenure_plus` | :3441 | 固定「年資加給」 | 無 | 是 | 否 |
| `pt_annual` | :3476 | 固定「特休（計時）」 | 無 | 是 | 否 |
| `skill_allow` | :3481 | 固定「職能津貼」 | 無 | 是 | 否 |
| `job_allow` | :3485 | 固定「職務加給」 | 無 | 是 | 否 |
| `night_allow` | :3487 | 固定「夜間津貼」 | 無 | 是 | 否 |
| `mgr_allow` | :3488 | 固定「店長津貼」 | 無 | 是 | 否 |
| `editor_allow` | :3489 | 固定「小編津貼」 | 無 | 是 | 否 |
| `annual_payout` | :3539 | 固定「特休未休折算」 | 2026-12-23 起（PAY-1）系統寫「特休年度起算日 YYYY-MM-DD」（只有日期，給 paidBefore 認年度） | 是 | 否 |
| `late_deduct` | :3559 | 固定「遲到不計薪」 | 無 | 是 | 否 |
| `early_deduct` | :3568 | 固定「早退不計薪」 | 無 | 是 | 否 |
| `absent_deduct` | :2593 | 固定 PAY_KZ_LABEL（:2514）＋天數數字 | 無 | 是 | 否 |
| `labor_ins` | :3616 | 固定「勞保費」 | 無 | 是 | 否 |
| `dormitory` | :3619 | 固定「宿舍自付額」 | 無 | 是 | 否 |
| `health_ins` | :1945、:1947（:3620 呼叫） | 固定「健保費」（人事成本分類依這個名稱分組） | 無 | 是 | 否 |
| `group_ins` | :3621 | 固定「團保費」 | 無 | 是 | 否 |
| `pension` | :3622 | 固定「退休金」 | 無 | 是 | 否 |

## 二、不進清單（label 與 memo 都一律不出）

| item_key | 產生處 | 為什麼不出 |
|---|---|---|
| `custom_add` | :3493、:3496 | 含人填：會計在工時分頁填的 custom_add_label／custom_add_more 的 label（沒填才用「自訂加薪」） |
| `custom_ded` | :3623 | 含人填：會計填的 custom_ded_label（沒填才用「自訂扣款」） |
| `bonus_sales`、`bonus_perf`、`bonus_project` | :3505 | 含人填：獎金分頁的 label（沒填才用固定名）；bonus_type 不認得時 key 也是 `bonus_project` |
| `cross_store` | :3516 | 含人填：「支援－」加工時分頁支援列的門市文字（自由填） |
| `holiday_double` | :3445、:3450、:3459、:3464 | 部分列的名稱含「（支援＋門市名稱）」（x.name 或 x.code，來自門市表與支援欄）；同一個 key 有固定與含設定文字兩種名稱，key 層級分不開，所以整個 key 不出（門市名稱本來就在 store.name，要不要放寬由主管決定） |
| `*_leave`（`sick_leave`、`personal_leave`、`menstrual_leave`、`disaster_leave`、其他假別代碼＋`_leave`） | :3607（名稱 :3606） | 含設定表文字：label＝假別表（payroll_leave_type）的 name，會計可改名、可新增代碼；key 家族是開放的、列不完。假別名稱可由 w2 起已匯出的 leave_type.name 以代碼對 |
| `trip_meal` | :3492 | 舊 key：固定「出差餐費」，2026-11 起 payTripMealOn_ 恆為 false，不再產生；舊月份可能留有，不登記 |
| `comp_bank`、`comp_expire` | 舊制補休（git ef2bab8／e58006b，改制後已不產生；:8170 註解） | 舊 key：comp_bank 的 memo 含加班申請 id 與日期；不登記 |
| 其他任何沒列在本表的 key（含未來新增） | － | 沒查過就不出；測試掃到程式新增 key 而本表沒有會變紅 |

## 三、memo 的來源

會產生 memo 的只有：`ot_rest`（:3275-3276，固定文字與數字，進 memo 清單）、`annual_payout`（PAY-1，系統產生的特休年度起算日，不進清單）、舊制 `comp_bank`（含加班申請 id，不進）、人工明細列（handlePayrollItemUpsert :8546 強制 source＝manual，會計自由輸入，本來就不出）。
其餘 `payItemRow`（:8167-8170）寫的 memo 都是空字串。

## 四、殘留風險

清單只能擋「key 對應的文字來源」。會計若直接進試算表手改某個 source＝auto 列的 item_label 或 memo（不經系統），key 在清單內時那段手改文字仍會被匯出；
下次重新計算會被覆蓋回固定文字。這屬於資料被繞過系統修改，不在這個清單的防線內。

`cross_store` 項目的 item_label 是「支援－<門市>」（apps-script/Payroll.gs :3516），那段 `<門市>` 是支援列門市欄的手填文字，存檔時原樣保留（paySupportStrip_ :4515 只整理欄位、不改 store 的字）；
它不是固定的店代碼——代碼要靠 paySupportCode_（:4485-4491）用別名表 PAY_SUPPORT_NAME_ALIAS（:4445）或門市表另外對。所以同一家店只要寫法不同（簡稱、含空白、錯字），匯出的鍵就不同，下游不能把這段字當成穩定的店代碼來比對或彙總。
