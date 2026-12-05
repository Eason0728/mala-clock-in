# 考勤異常月結附「核定逾期次數」圖片（光復 AttAlert.gs，2026-12-01）

規格正本在 mala-store-ops `docs/att-alert/spec.md` 6.6（口徑、產圖、圖片網址），本檔只寫打卡端這一半。

## 主管原話
「我要每個月一號候補出每個單位在上一個月度核定時數逾期的次數。一個單位一行。做成整理表制作成一張圖片，每月一號候補帶出。做得到嗎」→ 口徑確認後「照推薦，開工」。

## 打卡端做什麼
- mini 每月 1 日寄放月結（`att_alert_enqueue`，batch `monthly-YYYY-MM`、`notice:[…]`）時多帶 `image:[網址]`；網址是 mini 營運系統自己放的 PNG（`https://<Funnel 主機>/store/att-img/<32 碼>.png`，不用登入）。
- `handleAttAlertEnqueue`：`image` 寫成 section＝`image` 的列（line＝網址）。**只收**：
  - 光復指令碼屬性 `ATT_IMG_URL_PREFIX`（`https://` 開頭、`/` 結尾）開頭；
  - 剩下的部分剛好是 32 碼小寫 hex＋`.png`（`../`、子資料夾、帶參數、大寫、別的副檔名都不收）；
  - 整串 ≤ 2000 字；每批最多 1 張。
  不合格的圖丟掉（`console.warn`、回 `{ok:true, image_dropped:N}`），**文字照收**，不回 bad_input、不讓月結失敗。沒設 `ATT_IMG_URL_PREFIX`＝一張都不收（＝跟沒有這功能一樣）。
- `image` 跟 `notice`／`comp` 一樣是旁支：不取代考勤異常、不被考勤批次取代、不改當天狀態機（09:30 保底照舊）。
- 帶出（`attAlertCompose_`）：順序＝公告文字（含月結）→ 同一批的圖 → 本期加班補休 → 考勤異常；沒有文字的批的圖放在所有公告之後。一次 reply 最多 5 則（LINE 上限），超過從最後面截：例如月結 3 則＋圖＋加班補休＝5 則時考勤異常被截；月結文字自己就滿 5 則時圖被截。被截的列記 `truncated`（不重發）。寄放後前綴改了、網址不再合格的圖不送、記 `truncated`。
- 送出（`attAlertReply_`）：文字照舊 `{type:'text'}`；圖片送 `{type:'image', originalContentUrl, previewImageUrl}`（原圖＝預覽圖，mini 的 PNG 約 125KB）。

## 上線與退回
- 只部署**光復**（其他八店沒有 `ATT_ALERT_SVC_KEY`，這段不會跑）。上線包：mini `~/加盟名單平台/_brain_out/att-monthly/deploy-clock/`（只換 `AttAlert.js`，有只檢查、退回腳本）。
- 上線後由 Eason 在光復指令碼屬性加 `ATT_IMG_URL_PREFIX`＝mini 營運系統 `.env` 的 `ATT_IMG_URL_BASE` 同一串（不是金鑰，但含 Funnel 主機名，不寫進這個公開 repo）。沒加之前圖一律丟、只有文字。
- 退回：換回舊版 `AttAlert.js` 即可。舊版收到 `image` 欄位會忽略（文字照收），讀到分頁裡的 `image` 列也不出錯（只是不送圖）；測試 `tests/att-alert-image.test.js` I40、I41 用 `git show 491c23e:apps-script/AttAlert.gs` 實跑過。

## 測試與夾具
- `tests/att-alert-image.test.js`（寄放、白名單、旁支、5 則上限、截掉記 truncated、reply 的 image message、舊版退回）。
- 共用夾具 `tests/fixtures/att-alert-image-v1.json`＝mala-store-ops `test/fixtures/att-alert-image-v1.json`，**兩份逐字相同**。
