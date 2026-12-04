/* 出勤紀錄表「（已離職）」標示（payroll.html，2026-12-04）：
 * 不能只看打卡名冊的 active（人在別的單位打卡、這個單位帳號刻意停用時 active=false 但人在職），要看該單位薪資主檔。
 * 從真檔的 ATTX-PURE 區抽出純函式實跑；另掃原始碼確認畫面／列印／Excel 三處都走同一個 attLeftMark。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
const a = H.indexOf('/* ATTX-PURE-BEGIN */'), b = H.indexOf('/* ATTX-PURE-END */');
if (a < 0 || b < 0) throw new Error('找不到 ATTX-PURE 區');
const sb = {}; vm.createContext(sb); vm.runInContext(H.slice(a, b), sb);

let pass = 0, fail = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${n}${ok ? '' : ': ' + JSON.stringify(got) + ' ← 應為 ' + JSON.stringify(want)}`); };

const TODAY = '2026-12-04', LEFT = '（已離職）';
const mk = (o) => Object.assign({ emp_id: 'HQ-01', active: 'true', leave_date: '' }, o);
const X = (master, extra) => Object.assign({ master, prefix: '', today: TODAY }, extra || {});
const off = { emp_id: 'HQ-01', name: 'x', active: false };   // 打卡名冊帳號停用
const on = { emp_id: 'HQ-01', name: 'x', active: true };

// 1. 驗收四情境
chk('打卡帳號停用、主檔在職、沒離職日 → 不標（央廚打卡、總部發薪）', sb.attLeftMark(off, X([mk()])), '');
chk('打卡帳號停用、主檔離職日已過 → 標', sb.attLeftMark(off, X([mk({ active: 'false', leave_date: '2026-11-30' })])), LEFT);
chk('打卡帳號停用、主檔離職日還沒到 → 不標', sb.attLeftMark(off, X([mk({ leave_date: '2026-12-31' })])), '');
chk('離職日就是今天（最後一天上班）→ 不標', sb.attLeftMark(off, X([mk({ leave_date: TODAY })])), '');
chk('離職日已過、主檔還沒按停用 → 標', sb.attLeftMark(off, X([mk({ active: 'true', leave_date: '2026-12-03' })])), LEFT);
chk('主檔停用但離職日在未來 → 不標', sb.attLeftMark(off, X([mk({ active: 'false', leave_date: '2026-12-31' })])), '');
chk('主檔停用、沒填離職日 → 標（主檔說不在職）', sb.attLeftMark(off, X([mk({ active: 'false' })])), LEFT);
chk('主檔 active 是布林 false 也認', sb.attLeftMark(off, X([mk({ active: false })])), LEFT);
chk('離職日帶時間字串（Date 物件轉出）也認日期', sb.attLeftMark(off, X([mk({ active: 'false', leave_date: '2026-11-30T00:00:00.000Z' })])), LEFT);

// 2. 查無 / 沒載入：不憑打卡帳號停用斷定離職
chk('主檔查無此人 → 不標', sb.attLeftMark(off, X([mk({ emp_id: 'HQ-99', active: 'false', leave_date: '2020-01-01' })])), '');
chk('主檔沒載入（null）→ 不標', sb.attLeftMark(off, X(null)), '');
chk('沒有 x 參數 → 不標', sb.attLeftMark(off), '');
chk('主檔是空陣列 → 不標', sb.attLeftMark(off, X([])), '');
chk('主檔同工號兩列（對不到唯一一列）→ 不標', sb.attLeftMark(off, X([mk({ active: 'false', leave_date: '2020-01-01' }), mk()])), '');

// 3. 打卡帳號啟用：一律不標（跟舊寫法相同）
chk('打卡帳號啟用 → 不標（即使主檔離職日已過）', sb.attLeftMark(on, X([mk({ active: 'false', leave_date: '2026-01-01' })])), '');

// 4. 工號對應：原樣、再加門市前綴
chk('主檔工號帶前綴（打卡 01 ↔ 主檔 HQ-01）→ 對得到', sb.attLeftMark({ emp_id: '01', active: false }, X([mk({ active: 'false', leave_date: '2026-11-30' })], { prefix: 'HQ-' })), LEFT);
chk('沒給前綴就不亂猜', sb.attLeftMark({ emp_id: '01', active: false }, X([mk({ active: 'false', leave_date: '2026-11-30' })])), '');
chk('原樣先於前綴', sb.attLeftMark({ emp_id: 'HQ-01', active: false }, X([mk(), mk({ emp_id: 'HQ-HQ-01', active: 'false', leave_date: '2020-01-01' })], { prefix: 'HQ-' })), '');

// 5. 預設「今天」是台北日期（不傳 today）
const real = sb.attTodayTpe();
chk('attTodayTpe 格式 YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(real), true);
chk('離職日 2000-01-01、沒傳 today → 標', sb.attLeftMark(off, { master: [mk({ active: 'false', leave_date: '2000-01-01' })], prefix: '' }), LEFT);
chk('離職日 2999-01-01、沒傳 today → 不標', sb.attLeftMark(off, { master: [mk({ active: 'false', leave_date: '2999-01-01' })], prefix: '' }), '');

// 6. 三處顯示（下拉、畫面、Excel）都走同一個 attLeftMark，舊寫法不得殘留
chk('原始碼不再有 e.active?\'\':\'（已離職）\'', /e\.active\?''\s*:\s*'（已離職）'/.test(H), false);
chk('三處都呼叫 attLeftMark', (H.match(/attLeftMark\(e,ATTX\)/g) || []).length, 3);
chk('「（已離職）」字串只在 attLeftMark 一處（其餘區域不得直接寫）', (H.slice(0, a) + H.slice(b)).split('\n').filter(l => /'（已離職）'/.test(l)).length, 0);

console.log(`\n${fail ? '❌' : '✅'} ${pass} 通過／${fail} 失敗`); process.exit(fail ? 1 : 0);
