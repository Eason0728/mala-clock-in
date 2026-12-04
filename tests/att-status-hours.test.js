/* 出勤紀錄表（2026-12-04 主管）：①狀態欄帶出差、補休與各種假別的時數；②「未入帳的卡（不計）」整欄拿掉（畫面、列印、Excel）。
 * 從 payroll.html 抽真函式實跑；純顯示，不動請假欄與任何合計。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
const PURE = H.slice(H.indexOf('/* ATTX-PURE-BEGIN */'), H.indexOf('/* ATTX-PURE-END */'));
const sb = {}; vm.createContext(sb); vm.runInContext(PURE, sb);
let pass = 0, fail = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${n}${ok ? '' : ': ' + JSON.stringify(got) + ' ← 應為 ' + JSON.stringify(want)}`); };
const L = (...a) => a.map(([type, hours]) => ({ type, hours }));
const base = { date: '2026-11-03', weekday: '二', segments: [], invalid: [], approved: true, periods: '', approved_hours: 8, status_text: '正常', leave: [] };
const st = (o, sep) => sb.attDayCells(Object.assign({}, base, o), sep).status;

console.log('══ 狀態欄時數 ══');
chk('一般上班：逐字不變', [st({}), st({ status_text: '遲到5分、早退12分' }), st({ approved: false, status_text: '' })], ['正常', '遲到5分、早退12分', '']);
chk('整天出差 → 出差 8H（不重複「出差、出差 8H」）', st({ status_text: '出差', leave: L(['出差', 8]) }), '出差 8H');
chk('出差＋核准加班 → 出差 8H、加班 2H', st({ status_text: '出差', leave: L(['出差', 8]), ot_h: 2 }), '出差 8H、加班 2H');
chk('部分出差、其餘上班 → 正常、出差 1.5H', st({ leave: L(['出差', 1.5]) }), '正常、出差 1.5H');
chk('狀態多項時就地補時數', st({ status_text: '出差、遲到5分', leave: L(['出差', 4]) }), '出差 4H、遲到5分');
chk('半天補休＋上班 → 正常、補休 4H', st({ leave: L(['補休', 4]) }), '正常、補休 4H');
chk('整天請假 → 全天請假換成實際假別', st({ approved_hours: 0, status_text: '全天請假', leave: L(['特休假', 8]) }), '特休假 8H');
chk('整天請兩種假', st({ approved_hours: 0, status_text: '全天請假', leave: L(['補休', 4], ['事假', 4]) }), '補休 4H、事假 4H');
chk('同日同假別兩張單（上午、下午）相加', st({ leave: L(['病假', 1.5], ['病假', 2.25]) }), '正常、病假 3.75H');
chk('時數是字串、浮點誤差', st({ leave: L(['事假', '0.1'], ['事假', '0.2']) }), '正常、事假 0.3H');
chk('還沒核定、有請假登記', st({ approved: false, status_text: '', leave: L(['補休', 4]) }), '補休 4H');
chk('有打卡還沒核定＋請假', st({ approved: false, status_text: '', segments: [{ in: '09:00', out: '13:00' }], leave: L(['補休', 4]) }), '待主管核定、補休 4H');
console.log('══ 讀不到或沒填：少講，不猜 ══');
chk('出差沒填時數 → 照原字樣', st({ status_text: '出差', leave: L(['出差', null]) }), '出差');
chk('整天請假沒填時數 → 照原字樣', st({ status_text: '全天請假', leave: L(['事假', null]) }), '全天請假');
chk('兩種假一種沒填 → 全天請假留著，只寫有時數的', st({ status_text: '全天請假', leave: L(['事假', 4], ['病假', null]) }), '全天請假、事假 4H');
chk('同假別一筆有填一筆沒填 → 合計不明，不寫', st({ leave: L(['事假', 4], ['事假', null]) }), '正常');
chk('時數 0、不是數字、假別空白 → 不寫', [st({ leave: L(['事假', 0]) }), st({ leave: L(['事假', 'x']) }), st({ leave: L(['', 4]) })], ['正常', '正常', '正常']);
chk('沒有 leave 欄（更舊的後端）不會壞', st({ leave: undefined }), '正常');
chk('狀態已寫好時數 → 不重複', st({ status_text: '補休 4H', leave: L(['補休', 4]) }), '補休 4H');
console.log('══ 其他欄不變 ══');
chk('請假欄、核定時數照舊', (c => [c.leave, c.hours])(sb.attDayCells(Object.assign({}, base, { leave: L(['補休', 4], ['事假', null]) }))), ['補休 4H；事假', 8]);
chk('忘刷卡、⚠ 第 N 天照舊接在後面', st({ status_text: '出差', leave: L(['出差', 8]), miss_note: '補 14:00 下班', ot_h: 0.5, miss_n: 3 }, '、'), '出差 8H、忘刷卡（補 14:00 下班）、加班 0.5H、⚠ 本月第 3 天忘刷');

console.log('══ 「未入帳的卡」整欄拿掉：畫面、列印、Excel 欄位一致 ══');
const COLS = ['日期', '星期', '實際打卡', '主管核定時段', '核定時數', '請假', '狀態'];
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const emp = { name: '甲員', emp_id: 'E1', active: true, totals: { approved_hours: 8, leave_hours: 8, work_days: 1, pending_days: 0, miss_count: 0 },
  days: [Object.assign({}, base, { status_text: '出差', leave: L(['出差', 8]), invalid: [{ time: '08:10', type: 'in', label: '超出範圍，未入帳' }] })] };
const data = { store_name: '測試店', ym: '2026-11', generated_at: '2026-12-04T10:00:00+08:00' };
const s2 = { esc, ATTX: { data } }; vm.createContext(s2);
vm.runInContext(PURE + H.slice(H.indexOf('function attSheetHtml'), H.indexOf('/* 出勤紀錄表的 📎')), s2);
const html = s2.attSheetHtml(emp);
chk('畫面／列印表頭', [...html.matchAll(/<th>(.*?)<\/th>/g)].map(m => m[1]), COLS);
chk('畫面每列格數、欄寬數＝表頭數', [(html.match(/<td/g) || []).length, (html.match(/<col /g) || []).length], [7, 7]);
chk('欄寬合計 100%', [...html.matchAll(/<col style="width:([\d.]+)%"/g)].reduce((a, m) => a + Number(m[1]), 0), 100);
chk('畫面沒有未入帳的卡（欄名、內容、附註）', /未入帳/.test(html), false);
let sheet = null, ws = null;
const s3 = { esc, ATTX: { data }, toast() {}, attEnsure: async () => [emp], attLoadXlsxLib: async () => {}, XLSX: { utils: { book_new: () => ({}), aoa_to_sheet: a => { sheet = a; return (ws = {}); }, book_append_sheet() {} }, writeFile() {} } };
vm.createContext(s3);
vm.runInContext(PURE + H.slice(H.indexOf('async function exportAttExcel'), H.indexOf('async function exportAttPDF')), s3);
s3.exportAttExcel().then(() => {
  const i = sheet.findIndex(r => r[0] === '日期');
  chk('Excel 表頭同畫面', sheet[i], COLS);
  chk('Excel 當天列', sheet[i + 1], ['2026-11-03', '二', '', '', 8, '出差 8H', '出差 8H']);
  chk('Excel 欄寬數＝欄數、沒有未入帳的卡', [ws['!cols'].length, /未入帳/.test(JSON.stringify(sheet))], [7, false]);
  console.log(`\n${fail ? '❌' : '✅'} ${pass} 通過／${fail} 失敗`); process.exit(fail ? 1 : 0);
}, e => { console.error(e); process.exit(1); });
