/* 打卡紀錄分頁「同仁」下拉（payroll.html，2026-12-05）：名單內容不同才重建，不能只比人數。
 * 舊寫法 PUNCH_ROSTER.length!==r.roster.length：兩個單位人數剛好一樣時，下拉留著上一個單位的名字。
 * 從真檔的 PUNCHWHO-PURE 區抽出實跑（虛構名單）；PUNCHWHO_ROOT 可指到舊版檔案所在資料夾，驗「改回舊寫法會紅」。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = process.env.PUNCHWHO_ROOT ? path.resolve(process.env.PUNCHWHO_ROOT) : path.join(__dirname, '..');
const H = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
const a = H.indexOf('/* PUNCHWHO-PURE-BEGIN */'), b = H.indexOf('/* PUNCHWHO-PURE-END */');
if (a < 0 || b < 0) { console.log('✗ 找不到 PUNCHWHO-PURE 區（舊寫法）'); process.exit(1); }

let pass = 0, fail = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${n}${ok ? '' : ': ' + JSON.stringify(got) + ' ← 應為 ' + JSON.stringify(want)}`); };

// 假 <select>：設 innerHTML 會重建選項並回到第一項（空值）；設 value 只認選項裡有的；記錄重建次數
function mkSel() {
  const s = { opts: [], v: '', rebuilds: 0 };
  Object.defineProperty(s, 'innerHTML', { set(h) { s.rebuilds++; s.opts = [...String(h).matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map(m => ({ v: m[1], t: m[2] })); s.v = s.opts.length ? s.opts[0].v : ''; }, get() { return ''; } });
  Object.defineProperty(s, 'value', { set(x) { if (s.opts.some(o => o.v === String(x))) s.v = String(x); }, get() { return s.v; } });
  return s;
}
function fresh() {
  const sb = { String, JSON }; vm.createContext(sb);
  vm.runInContext('const esc=s=>String(s==null?"":s);' + H.slice(a, b), sb);
  return sb;
}
const names = s => s.opts.map(o => o.t);
const R = (pairs) => pairs.map(([id, name]) => ({ emp_id: id, name }));
const A = R([['A01', '甲一'], ['A02', '甲二'], ['A03', '甲三']]);
const B = R([['B01', '乙一'], ['B02', '乙二'], ['B03', '乙三']]);       // 人數跟 A 一樣、內容不同
const A2 = R([['A01', '甲一'], ['A02', '甲二'], ['A03', '甲三'], ['A04', '甲四']]);   // 同單位換月份多一人
const A3 = R([['A01', '甲一'], ['A03', '甲三']]);                          // 同單位換月份少了選取的人

// 1. 人數相同、名單不同 → 更新（驗收①）
{ const sb = fresh(), sel = mkSel();
  sb.punchSyncWho(A, sel); chk('1 首次載入：選項＝全部同仁＋甲店三人', names(sel), ['全部同仁', '甲一', '甲二', '甲三']);
  sb.punchSyncWho(B, sel); chk('1 換成人數相同的乙店：選項換成乙店三人（舊寫法會留著甲店）', names(sel), ['全部同仁', '乙一', '乙二', '乙三']);
  chk('1 換單位後選取回到「全部同仁」', sel.value, ''); }
{ const sb = fresh(), sel = mkSel();
  sb.punchSyncWho(A, sel); sel.value = 'A02'; sb.punchSyncWho(B, sel);
  chk('1 原本選了甲二、換成乙店：回到「全部」（不留著不存在的人）', sel.value, ''); }
// 2. 同名單 → 不動（含選取）
{ const sb = fresh(), sel = mkSel();
  sb.punchSyncWho(A, sel); sel.value = 'A02'; const n = sel.rebuilds;
  sb.punchSyncWho(R([['A01', '甲一'], ['A02', '甲二'], ['A03', '甲三']]), sel);   // 另一個陣列、內容相同
  chk('2 同名單：沒有重建下拉', sel.rebuilds, n);
  chk('2 同名單：選取保留（甲二）', sel.value, 'A02'); }
// 3. 同單位換月份、名單變動
{ const sb = fresh(), sel = mkSel();
  sb.punchSyncWho(A, sel); sel.value = 'A03'; sb.punchSyncWho(A2, sel);
  chk('3 換月份多一人：選項更新', names(sel), ['全部同仁', '甲一', '甲二', '甲三', '甲四']);
  chk('3 該同仁還在：保留選取（甲三）', sel.value, 'A03');
  sb.punchSyncWho(A3, sel); chk('3 名單少了別人、該同仁還在：保留（甲三）', sel.value, 'A03');
  sb.punchSyncWho(R([['A01', '甲一']]), sel); chk('3 選取的同仁不在新名單：回到「全部」', sel.value, ''); }
// 4. 同工號改名 → 也要更新（內容不同）
{ const sb = fresh(), sel = mkSel();
  sb.punchSyncWho(A, sel); sb.punchSyncWho(R([['A01', '甲一'], ['A02', '甲二改'], ['A03', '甲三']]), sel);
  chk('4 同工號改名：選項更新', names(sel)[2], '甲二改'); }
// 5. 空名單／沒名單：不動（跟舊寫法相同）
{ const sb = fresh(), sel = mkSel();
  sb.punchSyncWho(A, sel); const n = sel.rebuilds;
  sb.punchSyncWho([], sel); sb.punchSyncWho(undefined, sel); sb.punchSyncWho(null, sel);
  chk('5 空名單／沒名單：不動', [sel.rebuilds, names(sel).length], [n, 4]); }
// 6. 名字含特殊字元要跳脫（沿用 esc 的行為不變）
{ const sb = fresh(); chk('6 名單鍵：工號與姓名都納入', (k => k(R([['A1', 'x']])) !== k(R([['A1', 'y']])))(vm.runInContext('punchRosterKey', sb)), true); }
// 7. 原始碼：renderPunch 走 punchSyncWho，舊的「只比人數」不得殘留；換單位重設選單
chk('7 原始碼沒有「只比人數」', /PUNCH_ROSTER\.length\s*!==\s*r\.roster\.length/.test(H), false);
chk('7 renderPunch 呼叫 punchSyncWho', /function renderPunch\(r\)\{[\s\S]{0,200}punchSyncWho\(r\.roster/.test(H), true);
chk('7 loadPunch 換單位（STORE 跟上次不同）把同仁選單歸零', /async function loadPunch[\s\S]{0,300}PUNCH_STORE!==STORE\)\{[^}]*sel\.value=''/.test(H), true);

console.log(`\n${fail ? '❌' : '✅'} ${pass} 通過／${fail} 失敗`); process.exit(fail ? 1 : 0);
