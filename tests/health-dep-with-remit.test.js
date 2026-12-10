/* 健保眷屬人數（health_dep，#318）疊在匯款帳戶（bank_json，#324）之後：兩個後加欄在同一張主檔上互不干擾。
 * 2026-12-09 #318 rebase 到匯款清單薪資分頁之後補的。後加欄＝PAY_LATE_COLS_.master＝['job_allow','bank_json','health_dep']。
 *   R1 先設帳戶、再存眷屬：表頭依序多 bank_json、health_dep；帳戶格原封不動；主檔讀取回應沒有 bank_json、有 health_dep（只有填了的人）
 *   R2 先存眷屬、再設帳戶：表頭依序多 health_dep、bank_json；眷屬格不動；帳戶讀取照常
 *   R3 畫面送來的主檔夾帶 bank_json（想改帳戶）＋缺 health_dep 鍵：帳戶一律沿用試算表、眷屬沿用原值（缺鍵＝保留）
 *   R4 眷屬人數 4（不合格）：bad_dep、整批不存、一格不動
 *   R5 兩欄都有之後再設帳戶／存主檔：不互相蓋掉；同工號兩列（對不準）：帳戶與眷屬各自擋下、一格不動
 * 假人一律代號，沒有真實姓名、帳號。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { createSpreadsheet } = require('./helpers/sheets-like');
const ROOT = path.join(__dirname, '..');
const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
const GS = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++; else fail++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};
const J = (x) => JSON.parse(JSON.stringify(x));

function mk(ss) {
  const sb = { console: { log() {}, error() {}, warn() {} }, Logger: { log() {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    Utilities: { formatDate: (d) => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10) },
    SpreadsheetApp: { flush() {} } };
  vm.createContext(sb);
  vm.runInContext(C + '\n' + GS, sb, { filename: 'gs' });
  sb.SpreadsheetApp.getActive = () => ss; sb.SpreadsheetApp.openById = () => ss; sb.__SS = ss;
  vm.runInContext(`getSS = function () { return __SS; }; CONFIG.ADMIN_KEY = 'k'; nowTaipeiIso = function () { return '2026-12-09T10:00:00+08:00'; }; currentYmTaipei = function () { return '2026-12'; };`, sb);
  const F = (n) => vm.runInContext(n, sb);
  return { F, H: (a) => (b) => J(F('PAYROLL_HANDLERS')[a](b)) };
}
const colsOf = (kind) => { const s = {}; vm.createContext(s); vm.runInContext(GS.slice(GS.indexOf('const PAY_SHEETS'), GS.indexOf('};', GS.indexOf('const PAY_SHEETS')) + 2).replace('const PAY_SHEETS', 'var PAY_SHEETS'), s); return J(vm.runInContext('PAY_SHEETS', s)[kind]); };
const MCOLS = colsOf('master').filter((c) => c !== 'job_allow' && c !== 'health_dep');   // 正式表上線時還沒有這兩欄
const M = (id, name, store, extra) => Object.assign({ emp_id: id, name, is_full_time: 'true', wage: 0, base: 30000, ot_rate: 0, skill_allow: 0, night_allow: 0, mgr_allow: 0,
  editor_allow: 0, attend_cap: 0, labor_ins: 0, health_ins: 500, group_ins: 0, pension: 0, dormitory: 0, hire_date: '2020-01-01', leave_date: '', active: 'true',
  updated_at: '', meal_allow: 0, store, gap_rate: 0, co_labor: 0, co_health: 0, co_pension: 0, yearend_months: '' }, extra || {});
function world() {
  const ss = createSpreadsheet({ defaultMaxCols: 40 });
  ss.seed('payroll_master', [MCOLS].concat([M('E01', '甲君', 'SSLGF'), M('E02', '乙君', 'SSLGF'), M('E01', '甲君', 'CF')].map((m) => MCOLS.map((c) => (m[c] === undefined ? '' : m[c])))), true);
  ss.seed('payroll_store', [colsOf('store')].concat([{ code: 'SSLGF', name: '測試光復店', dzy_node: 'sxl-gf', active: 'true', sort: 1 }, { code: 'CF', name: '測試央廚', dzy_node: 'ck', active: 'true', sort: 2 }]
    .map((s) => colsOf('store').map((c) => (s[c] === undefined ? '' : s[c])))));
  ss.seed('payroll_audit', [colsOf('audit')]);
  return ss;
}
const sheet = (ss) => ss.getSheetByName('payroll_master');
const hdr = (ss) => sheet(ss).getRange(1, 1, 1, sheet(ss).getLastColumn()).getValues()[0];
const cell = (ss, col, id, st) => { const h = hdr(ss), c = h.indexOf(col) + 1, v = sheet(ss).getRange(1, 1, sheet(ss).getLastRow(), h.length).getValues();
  const r = v.findIndex((x) => x[0] === id && x[h.indexOf('store')] === st); return c > 0 && r > 0 ? v[r][c - 1] : undefined; };
const dump = (ss) => JSON.stringify(ss.getSheets().map((s) => [s.name, s.getLastRow() ? s.getRange(1, 1, s.getLastRow(), Math.max(1, s.getLastColumn())).getValues() : []]));
const bk = { bank_code: '004', bank_name: '', branch: '', acct_name: '', acct_no: '123456789' };

function api(ss) {
  const W = mk(ss);
  const GET = W.H('payroll_bank_get'), SET = W.H('payroll_bank_set'), MGET = W.H('payroll_master_get'), MSET = W.H('payroll_master_set');
  const rev = (id) => GET({ admin_key: 'k', store: 'SSLGF' }).rows.find((r) => r.emp_id === id).rev;
  return { GET, SET, MGET, MSET, setBank: (id, b) => SET({ admin_key: 'k', store: 'SSLGF', emp_id: id, bank: b || bk, rev: rev(id) }),
    master: () => MGET({ admin_key: 'k', store: 'SSLGF' }).master };
}
const save = (A, mut) => { const m = A.master(); mut(m); return A.MSET({ admin_key: 'k', store: 'SSLGF', master: m }); };

console.log('══ R1 先設帳戶、再存眷屬 ══');
{
  const ss = world(), A = api(ss);
  const b0 = A.setBank('E01');
  chk('設帳戶成功、表頭多 bank_json（最後一欄）', [b0.ok, hdr(ss).slice(-1)], [true, ['bank_json']]);
  const bankCell = cell(ss, 'bank_json', 'E01', 'SSLGF');
  chk('主檔讀取：沒有 bank_json、也沒有 health_dep（沒人填）', A.master().some((m) => 'bank_json' in m || 'health_dep' in m), false);
  const s1 = save(A, (m) => { m[0].health_dep = 2; });
  chk('存眷屬 2 成功；表頭依序 …bank_json、health_dep', [s1.ok, hdr(ss).slice(-2)], [true, ['bank_json', 'health_dep']]);
  chk('E01 帳戶格原封不動、眷屬格＝2、E02 眷屬格空白', [cell(ss, 'bank_json', 'E01', 'SSLGF') === bankCell, cell(ss, 'health_dep', 'E01', 'SSLGF'), cell(ss, 'health_dep', 'E02', 'SSLGF')], [true, 2, '']);
  chk('央廚同工號 E01 兩欄都沒被碰', [cell(ss, 'bank_json', 'E01', 'CF'), cell(ss, 'health_dep', 'E01', 'CF')], ['', '']);
  const m = A.master();
  chk('主檔讀取：只有填了的人帶 health_dep（2），任何人都沒有 bank_json', [m.map((x) => x.health_dep), m.some((x) => 'bank_json' in x)], [[2, undefined], false]);
  chk('帳戶讀取照常（遮碼、E02 沒帳戶）', A.GET({ admin_key: 'k', store: 'SSLGF' }).rows.map((r) => [r.emp_id, !!r.bank]), [['E01', true], ['E02', false]]);
}

console.log('\n══ R2 先存眷屬、再設帳戶 ══');
{
  const ss = world(), A = api(ss);
  const s1 = save(A, (m) => { m[1].health_dep = 3; });
  chk('存眷屬 3（乙君）成功、表頭多 health_dep', [s1.ok, hdr(ss).slice(-1)], [true, ['health_dep']]);
  const b0 = A.setBank('E01');
  chk('再設帳戶：表頭依序 …health_dep、bank_json；眷屬格不動', [b0.ok, hdr(ss).slice(-2), cell(ss, 'health_dep', 'E02', 'SSLGF')], [true, ['health_dep', 'bank_json'], 3]);
  chk('帳戶只寫在甲君那一格', [cell(ss, 'bank_json', 'E01', 'SSLGF') !== '', cell(ss, 'bank_json', 'E02', 'SSLGF'), cell(ss, 'bank_json', 'E01', 'CF')], [true, '', '']);
  const s2 = A.setBank('E01', Object.assign({}, bk, { acct_no: '987654321' }));
  chk('改帳號：眷屬格仍不動', [s2.ok, cell(ss, 'health_dep', 'E02', 'SSLGF')], [true, 3]);
}

console.log('\n══ R3 畫面送來夾帶 bank_json、缺 health_dep 鍵 ══');
{
  const ss = world(), A = api(ss);
  A.setBank('E01'); save(A, (m) => { m[0].health_dep = 2; });
  const bankCell = cell(ss, 'bank_json', 'E01', 'SSLGF');
  const m = A.master(); m.forEach((x) => { delete x.health_dep; }); m[0].bank_json = '{"hacked":1}'; m[1].bank_json = '{"hacked":2}'; m[0].base = 31000;
  const r = A.MSET({ admin_key: 'k', store: 'SSLGF', master: m });
  chk('存成功、底薪照改', [r.ok, cell(ss, 'base', 'E01', 'SSLGF')], [true, 31000]);
  chk('帳戶：送來的 bank_json 一律不採信（甲君沿用原值、乙君仍空白）', [cell(ss, 'bank_json', 'E01', 'SSLGF') === bankCell, cell(ss, 'bank_json', 'E02', 'SSLGF')], [true, '']);
  chk('眷屬：缺鍵＝保留原值（甲君仍 2）', [cell(ss, 'health_dep', 'E01', 'SSLGF'), cell(ss, 'health_dep', 'E02', 'SSLGF')], [2, '']);
}

console.log('\n══ R4 眷屬 4 人不合格 ══');
{
  const ss = world(), A = api(ss);
  A.setBank('E01');
  const m4 = A.master(); m4[0].health_dep = 4;   // 先讀一次再拿基準：只比「存檔前後」
  const before = dump(ss);
  const r = A.MSET({ admin_key: 'k', store: 'SSLGF', master: m4 });
  chk('bad_dep、整批不存、一格不動（含帳戶）', [r.ok, r.error, dump(ss) === before], [false, 'bad_dep', true]);
}

console.log('\n══ R5 兩欄都有之後再互相操作、同工號兩列 ══');
{
  const ss = world(), A = api(ss);
  A.setBank('E01'); save(A, (m) => { m[0].health_dep = 1; });
  const h0 = hdr(ss).join('|');
  A.setBank('E02', Object.assign({}, bk, { acct_no: '555555555' }));
  chk('再替乙君設帳戶：只多一格，表頭沒變，甲君眷屬不動', [hdr(ss).join('|') === h0, cell(ss, 'health_dep', 'E01', 'SSLGF'), cell(ss, 'bank_json', 'E02', 'SSLGF') !== ''], [true, 1, true]);
  const dup = A.master(); dup.push(Object.assign({}, dup[0]));
  const bf = dump(ss);
  const r = A.MSET({ admin_key: 'k', store: 'SSLGF', master: dup });
  chk('送來兩列同工號（甲君有帳戶也有眷屬）→ master_dup_emp、一格不動', [r.ok, r.error, dump(ss) === bf], [false, 'master_dup_emp', true]);
  const dup2 = A.master().map((x) => { delete x.health_dep; return x; }); dup2.push(Object.assign({}, dup2[0]));
  const r2 = A.MSET({ admin_key: 'k', store: 'SSLGF', master: dup2 });
  chk('缺眷屬鍵又同工號兩列 → 也擋、一格不動', [r2.ok, r2.error, dump(ss) === bf], [false, 'master_dup_emp', true]);
}

console.log('\n' + (fail ? '❌ ' : '✅ ') + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
