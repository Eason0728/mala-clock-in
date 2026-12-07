/* 員工設定畫面拿掉「差額費率」（gap_rate，2026-12-02 Eason 決定）的守門測試。
 *
 * 規則：
 *   ① 員工設定畫面（renderEmp）正職、計時都不再出現「差額費率」欄、也沒有 gap_rate 的輸入框。
 *   ② 主檔欄 gap_rate 與既有值保留：前端存檔（真的跑 saveMaster）把整份 MASTER 送去 payroll_master_set
 *      （整店取代），MASTER 列物件仍帶著 gap_rate，所以畫面上改別的欄、按儲存後，試算表的 gap_rate 逐位元不變。
 *   ③ 2026-10 以前跨店請款的算法（缺口×差額費率＋其餘×支援門市費率）沒動：前端／後端仍讀主檔 gap_rate。
 * 全部虛構同仁（代號）。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { load, ftEmp, ptEmp } = require('./helpers/payroll-vm');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '｜實際 ' + g + '｜期望 ' + w); }
};
const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
const GS = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
function slice(startMark, endMark) {
  const a = HTML.indexOf(startMark); if (a < 0) throw new Error('抽不到起點 ' + startMark);
  const b = HTML.indexOf(endMark, a); if (b < 0) throw new Error('抽不到終點 ' + endMark);
  return HTML.slice(a, b + endMark.length);
}

const KEY = 'test-admin-key', ST = 'SSLGF';
const data = {
  master: [ftEmp({ emp_id: 'E01', name: '代號甲', gap_rate: 300 }), ptEmp({ emp_id: 'P02', name: '代號乙', gap_rate: 150 }),
           ftEmp({ emp_id: 'E03', name: '代號丙', gap_rate: '' })],
  holiday: [], config: [], run: [], item: [], input: [], bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
  store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }],
};
const s = load({ data, clock: { [ST]: { roster: [], approved: [], events: [], leave: [], requests: [] } }, today: '2026-12-02' });
vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)}; currentYmTaipei = function () { return __TODAY.slice(0, 7); }; payHolidaySync = function () { return {}; };`, s);
const post = (fn, body) => JSON.parse(JSON.stringify(s.call(fn, Object.assign({ admin_key: KEY }, body))));

/* 前端：真的載入 esc／EF／renderEmp／saveMaster，MASTER 來自後端 payroll_master_get 的回應（跟畫面開頁同一條路） */
const got = post('handlePayrollMasterGet', { store: ST });
const MASTER = got.master;
let html = '', sent = null, last = null;
const sb = {
  String, Object, Array, Number, Math, JSON, RegExp, Promise,
  MASTER, MASTER_ST: ST, STORE: ST, ATT: {}, CFG: {}, HAS_CLOCK: true,
  isFT: e => String(e.is_full_time) === 'true',
  n: v => { const x = parseFloat(v); return isNaN(x) ? 0 : x; },
  $: id => id === 'empList' ? { set innerHTML(v) { html = v; }, get innerHTML() { return html; } } : { disabled: false, title: '' },
  MSYNC_RUN: null, MASTER_WAIT: false, WRITING: 0, readBusy: () => false, syncCurStore: () => ST,
  loadingStop: () => false, dataStop: () => false, writeFence() {}, toast() {},
  saveFX: async (btn, label, fn) => fn(),
  wpost: async (action, body) => { sent = JSON.parse(JSON.stringify(body)); last = post('handlePayrollMasterSet', Object.assign({ store: ST }, body)); return last; },
  SAVE_UNSURE_MSG: '',
};
vm.createContext(sb);
vm.runInContext([slice('const esc=s=>String', ".replace(/'/g,'&#39;');"), slice('const EF=[', '];'),
  slice('function renderEmp(){', "\n  }).join('');\n}"), slice('async function saveMaster(btn){', "\n  });\n}")].join('\n'), sb);

/* ① 畫面 */
vm.runInContext('renderEmp()', sb);
eq(html.includes('差額費率'), false, '① 員工設定畫面（正職＋計時）沒有「差額費率」字樣');
eq(/gap_rate/.test(html), false, '① 畫面沒有 gap_rate 欄位（含 onchange 寫入）');
eq(['姓名', '底薪', '時薪', '餐費補助/日', '勞保費', '年終月數'].every(t => html.includes('<label>' + t + '</label>')), true, '① 其他欄位照常顯示（姓名、底薪、時薪、餐費補助、勞保費、年終月數）');
/* 正職 2 位：EF 21 欄 − 時薪＝20，共 40；計時 1 位：21 欄 − 底薪／加班費率／績效獎金上限／餐費／職能／職務／夜間／店長津貼 8 項＝13；合計 53（拿掉差額費率前是 56）。
   2026-12-07 健保眷屬人數（health_dep）每位多一格（正職、計時都顯示）：EF 22 欄 → 42＋14＝56；差額費率仍是少掉的那 3 格。 */
eq((html.match(/<div class="fld">/g) || []).length, 56, '① 欄位總數 56（拿掉差額費率少 3 格、加健保眷屬人數多 3 格）');

/* ② 在畫面上改別的欄（用畫面產生的 onchange 真的執行）再按儲存 */
const m = html.match(/onchange="(MASTER\[0\]\['base'\]=[^"]*)"/);
eq(!!m, true, '② 找得到正職底薪欄的 onchange');
sb.__v = '31000'; vm.runInContext(m[1].replace('this.value', '__v').replace('n(this.value)', 'n(__v)'), sb);
const before = JSON.parse(JSON.stringify(data.master.map(x => [x.emp_id, x.gap_rate])));
eq(before, [['E01', 300], ['P02', 150], ['E03', '']], '② 儲存前試算表 gap_rate：300／150／空白');
vm.runInContext('saveMaster(null)', sb);
eq(!!(sent && sent.master), true, '② 前端真的送出 payroll_master_set');
eq(sent.master.map(x => [x.emp_id, x.gap_rate]), [['E01', 300], ['P02', 150], ['E03', '']], '② 送出的每一列都帶著原本的 gap_rate（沒被丟掉、沒被清空）');
eq(last && last.ok, true, '② 後端回 ok');
eq(data.master.map(x => [x.emp_id, x.gap_rate]), [['E01', 300], ['P02', 150], ['E03', '']], '② 存完試算表 gap_rate 逐筆不變（300／150／空白）');
eq(data.master[0].base, 31000, '② 同一次儲存，改的底薪確實存進去');

/* ③ 2026-10 以前的請款算法沒動 */
eq(/const gapRate=n\(\(MASTER\.find\(m=>String\(m\.emp_id\)===String\(r\.emp_id\)\)\|\|\{\}\)\.gap_rate\)/.test(HTML), true, '③ 前端跨店請款仍讀主檔 gap_rate');
eq(/var gapRate = payNum\(mEmp\.gap_rate\)/.test(GS), true, '③ 後端跨店請款仍讀主檔 gap_rate');
eq(/'gap_rate'/.test(GS.slice(GS.indexOf('PAY_SHEETS'), GS.indexOf('PAY_SHEETS') + 1200)), true, '③ 主檔欄位表 PAY_SHEETS.master 仍有 gap_rate（不刪試算表欄）');


/* ④ 後端金額驗證不再管 gap_rate（畫面已無此欄，壞值不能擋存檔又沒地方修）；值照原樣存，不清、不轉 0、不轉型 */
eq(/\['gap_rate', '差額費率'\]/.test(GS.slice(GS.indexOf('var PAY_MASTER_AMOUNT_FIELDS_'), GS.indexOf('function payMasterOut_'))), false, '④ PAY_MASTER_AMOUNT_FIELDS_ 已拿掉 gap_rate');
{ const odd = ['abc', '二萬', '1,5', '１８０', 0, 180.5, '', '300'];   // 壞值、全形、千分位怪字串、0、小數、空白、數字字串：原樣
  data.master = odd.map((v, i) => ftEmp({ emp_id: 'G0' + (i + 1), name: '代號' + i, gap_rate: v }));
  const r = post('handlePayrollMasterSet', { store: ST, master: JSON.parse(JSON.stringify(data.master)) });
  eq(r.ok, true, '④ 主檔有壞值 gap_rate（abc／二萬…）照樣存得進去，不再被 bad_amount 擋');
  eq(data.master.map(x => x.gap_rate), odd, '④ 存完 gap_rate 逐筆原值保留（沒清空、沒轉 0、全形／千分位字串也沒被轉成數字）');
  const bad = post('handlePayrollMasterSet', { store: ST, master: [ftEmp({ emp_id: 'G09', base: '二萬八', gap_rate: 'abc' })] });
  eq([bad.ok, bad.error, bad.cells], [false, 'bad_amount', ['G09 底薪']], '④ 其他金額欄看不懂仍然擋（只有底薪被點名，沒有差額費率）');
  eq(data.master.map(x => x.gap_rate), odd, '④ 被擋時主檔沒動'); }

console.log(`\n${pass} 通過／${fail} 失敗`);
process.exit(fail ? 1 : 0);
