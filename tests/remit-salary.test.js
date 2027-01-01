/* 匯款清單「薪資」分頁的薪資後端（2026-12-09，主管定案做法 C；docs/remit-salary/progress.md）
 *
 * 規則白話版（照主管定案 10 題）：
 *   ① 只有「這家店這個月的 run 全部 final（已鎖定）」才列人；草稿／一半鎖一半沒鎖／沒資料只回狀態、不回任何金額。
 *   ② 有門市範圍（管理系統代轉帶 scope）時只回範圍內的店；帶 store 但不在範圍＝scope_forbidden。
 *   ③ 一人一筆；同一人兩家店都有薪資 → 兩筆（各店照各自 run）。
 *   ⑥ 實付四捨五入是 0 的不列；負數照列（畫面標紅、不可標記）；計時、正職、離職當月都列。
 *   ⑧ 金額＝run.net（＝薪資單「實付金額」）；解鎖改金額後再鎖，回的就是新金額（比對「金額已變動」在管理系統做）。
 *   ⑩ 薪資單上的獎金都已在 net 裡：bonus 只是把 bonus_*（業績／績效／專案）明細加總給財務看，不另外加；全勤 attend_bonus 不算（主管 12/09）。
 *   帳戶：存主檔 bank_json；清單只回遮中段（前 3 後 4）；全碼要 payroll_bank_reveal（每次記操作紀錄）；
 *         只有 payroll_bank_set 能改（記 payroll_bank_log 改前改後＋操作紀錄）；payroll_master_set 一律沿用現有值；主檔回應一律不帶。
 *
 * 手算對照（2026-11，假資料，代號同仁）：
 *   H1 光復 E01：run.net 30500 → 30500；明細有 業績獎金 2000、績效獎金 800、全勤獎金 1000、職能津貼 2000 → bonus＝2800（全勤、職能不算獎金）
 *   H2 光復 E02：run.net 0 → 不列
 *   H3 光復 E03：run.net −350 → 列 −350（負數）
 *   H4 光復 E04：run.net 12000.4 → 12000；E05 run.net 0.4 → 四捨五入 0 → 不列
 *   H5 光復 E06（離職日 2026-11-15）：run.net 8000 → 列、left＝true
 *   H6 央廚 E01（同一人在央廚也有薪資）：run.net 5000 → 第二筆；光復＋央廚合計兩筆，不合併
 *   H7 光復合計＝30500−350＋12000＋8000＝50150（4 人）；央廚 5000（1 人）
 *   H8 美村草稿 → status draft、0 筆；總部沒有 run → none
 *   H9 光復解鎖、E04 改成 12500 再鎖 → 列 12500
 * 假人一律代號，沒有真實姓名、帳號。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { execFileSync } = require('child_process');
const { createSpreadsheet } = require('./helpers/sheets-like');
const ROOT = path.join(__dirname, '..');
const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
const NEW_GS = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const git = (args) => { try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); } catch (e) { return null; } };
const BASE = process.env.REMIT_BASE || String(git(['merge-base', 'HEAD', 'origin/main']) || '').trim();
const BASE_RAW = BASE ? git(['show', BASE + ':apps-script/Payroll.gs']) : null;
/* 合併進 main 之後，merge-base 就是 main 自己（已經含本功能），拿它當「改版前」會比錯（2026-12-09 #324 合併後 CI 第 7 節兩項紅）。
   比照 tests/job-allow.test.js：基準已含本功能 → 改用「本版拿掉本功能」（helpers/strip-remit-salary）當改版前；
   「本功能只有新增、沒動到既有程式」的逐位元組證明改看固定的一對 commit：送審頭 cac95dd 拿掉本功能＝合併前主線 384d6eb（第 7 節）。 */
const REMIT_MARK = '/* ═══════════════════ 匯款清單「薪資」分頁（';
const REMIT_PRE = '384d6eb058a1f51a2070378fe616da03a76883a3', REMIT_FEAT = 'cac95ddf232bf54802f63a70059b229b90b9b786';
const MERGED = !!BASE_RAW && BASE_RAW.indexOf(REMIT_MARK) >= 0;
const BASE_GS = MERGED ? require('./helpers/strip-remit-salary')(NEW_GS) : BASE_RAW;
const BASE_LABEL = BASE ? BASE.slice(0, 7) + (MERGED ? '（已含本功能 → 改用本版拿掉本功能）' : '') : '?';

let pass = 0, fail = 0;
const fails = [];
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++; else { fail++; fails.push(n); }
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};
const J = (x) => JSON.parse(JSON.stringify(x));

/** 載入 Code.gs＋Payroll.gs（src）到 vm，試算表＝ss（仿真 Google 試算表）。回 F(名稱) 與鎖計數。 */
function mk(src, ss) {
  const cnt = { lock: 0 };
  const sb = { console: { log() {}, error() {}, warn() {} }, Logger: { log() {} },
    LockService: { getScriptLock: () => { cnt.lock++; return { tryLock: () => true, releaseLock() {} }; } },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    Utilities: { formatDate: (d) => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10) },
    SpreadsheetApp: { flush() {} } };
  vm.createContext(sb);
  vm.runInContext(C + '\n' + src, sb, { filename: 'gs' });
  sb.SpreadsheetApp.getActive = () => ss; sb.SpreadsheetApp.openById = () => ss; sb.__SS = ss;
  vm.runInContext(`getSS = function () { return __SS; }; CONFIG.ADMIN_KEY = 'k'; nowTaipeiIso = function () { return '2026-12-09T10:00:00+08:00'; }; currentYmTaipei = function () { return '2026-12'; };`, sb);
  const F = (n) => vm.runInContext(n, sb);
  return { F, cnt, H: (a) => (b) => J(F('PAYROLL_HANDLERS')[a](b)) };
}
const colsOf = (kind) => { const s = {}; vm.createContext(s); vm.runInContext(NEW_GS.slice(NEW_GS.indexOf('const PAY_SHEETS'), NEW_GS.indexOf('};', NEW_GS.indexOf('const PAY_SHEETS')) + 2).replace('const PAY_SHEETS', 'var PAY_SHEETS'), s); return s.PAY_SHEETS[kind]; };
const MCOLS = colsOf('master').filter((c) => c !== 'job_allow' && c !== 'health_dep');   // 正式表可能還沒有職務加給、健保眷屬人數（#318，12/11 排在匯款之後上線）欄：用 27 欄的樣子
const RCOLS = colsOf('run'), ICOLS = colsOf('item'), SCOLS = colsOf('store'), ACOLS = colsOf('audit');
const row = (cols, o) => cols.map((c) => (o[c] === undefined ? '' : o[c]));
const M = (id, name, store, extra) => Object.assign({ emp_id: id, name, is_full_time: 'true', wage: 0, base: 30000, ot_rate: 0, skill_allow: 0, night_allow: 0, mgr_allow: 0,
  editor_allow: 0, attend_cap: 0, labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, dormitory: 0, hire_date: '2020-01-01', leave_date: '', active: 'true',
  updated_at: '', meal_allow: 0, store, gap_rate: 0, co_labor: 0, co_health: 0, co_pension: 0, yearend_months: '' }, extra || {});
const R = (ym, id, name, store, net, status, ft) => ({ ym, emp_id: id, name, is_full_time: ft === false ? 'false' : 'true', ratio: 1, total_hours: 176, base_hours: 176,
  surplus_hours: 0, ot_paid_hours: 0, gross: net, deduction: 0, net, status, run_at: '2026-12-01T09:00:00+08:00', support_hours: 0, store });
const I = (ym, id, store, key, label, amount) => ({ ym, emp_id: id, item_type: 'earning', item_key: key, item_label: label, qty: '', rate: '', amount, source: 'auto', memo: '', store });

function world(opt) {
  opt = opt || {};
  const ss = createSpreadsheet({ defaultMaxCols: 40 });
  const master = [M('E01', '甲君', 'SSLGF'), M('E02', '乙君', 'SSLGF'), M('E03', '丙君', 'SSLGF', { is_full_time: 'false', base: 0, wage: 200 }), M('E04', '丁君', 'SSLGF'),
    M('E05', '戊君', 'SSLGF'), M('E06', '己君', 'SSLGF', { leave_date: '2026-11-15' }), M('E01', '甲君', 'CF'), M('M01', '庚君', 'MZTMC')].concat(opt.master || []);
  ss.seed('payroll_master', [MCOLS].concat(master.map((m) => row(MCOLS, m))), true);
  const run = [R('2026-11', 'E01', '甲君', 'SSLGF', 30500, 'final'), R('2026-11', 'E02', '乙君', 'SSLGF', 0, 'final'), R('2026-11', 'E03', '丙君', 'SSLGF', -350, 'final', false),
    R('2026-11', 'E04', '丁君', 'SSLGF', 12000.4, 'final'), R('2026-11', 'E05', '戊君', 'SSLGF', 0.4, 'final'), R('2026-11', 'E06', '己君', 'SSLGF', 8000, 'final'),
    R('2026-11', 'E01', '甲君', 'CF', 5000, 'final'), R('2026-11', 'M01', '庚君', 'MZTMC', 26000, 'draft'), R('2026-10', 'E01', '甲君', 'SSLGF', 99999, 'final')];
  ss.seed('payroll_run', [RCOLS].concat(run.map((r) => row(RCOLS, r))), true);   // 正式表 ym 等欄早就鎖文字（payForceTextCols）
  const item = [I('2026-11', 'E01', 'SSLGF', 'bonus_sales', '業績獎金', 2000), I('2026-11', 'E01', 'SSLGF', 'attend_bonus', '全勤獎金', 1000), I('2026-11', 'E01', 'SSLGF', 'bonus_perf', '績效獎金', 800),
    I('2026-11', 'E01', 'SSLGF', 'skill_allow', '職能津貼', 2000), I('2026-11', 'E01', 'CF', 'bonus_project', '專案獎金', 500),
    Object.assign(I('2026-11', 'E04', 'SSLGF', 'bonus_perf', '績效獎金', 700), { item_type: 'deduction' })];   // 扣項不算獎金
  ss.seed('payroll_item', [ICOLS].concat(item.map((r) => row(ICOLS, r))), true);
  ss.seed('payroll_store', [SCOLS].concat([
    { code: 'SSLGF', name: '測試光復店', dzy_node: 'sxl-gf', active: 'true', sort: 1 }, { code: 'CF', name: '測試央廚', dzy_node: 'ck', active: 'true', sort: 2 },
    { code: 'MZTMC', name: '測試美村店', dzy_node: 'mzt-mc', active: 'true', sort: 3 }, { code: 'HQ', name: '測試總部', dzy_node: 'hq', active: 'true', sort: 4 },
    { code: 'OLD', name: '已停用店', dzy_node: '', active: 'false', sort: 5 }].map((s) => row(SCOLS, s))));
  ss.seed('payroll_audit', [ACOLS]);
  return ss;
}
const dump = (ss) => JSON.stringify(ss.getSheets().map((s) => [s.name, s.getLastRow() ? s.getRange(1, 1, s.getLastRow(), Math.max(1, s.getLastColumn())).getValues() : []]));
const brief = (r) => r.rows.map((x) => [x.store, x.emp_id, x.net]);

console.log('══ 1) 匯款名單（payroll_net_list）══');
{
  const ss = world(), W = mk(NEW_GS, ss), NL = W.H('payroll_net_list');
  const before = dump(ss), lock0 = W.cnt.lock;
  const a = NL({ admin_key: 'k', ym: '2026-11', scope: '*' });
  chk('H1–H6 不限門市：光復 4 筆＋央廚 1 筆，實付四捨五入；0 與 0.4 不列；負數照列', brief(a), [['SSLGF', 'E01', 30500], ['SSLGF', 'E03', -350], ['SSLGF', 'E04', 12000], ['SSLGF', 'E06', 8000], ['CF', 'E01', 5000]]);
  chk('H3／H5 型態與離職當月：丙君計時、己君 left', a.rows.map((x) => [x.emp_id, x.is_full_time, x.left]), [['E01', true, false], ['E03', false, false], ['E04', true, false], ['E06', true, true], ['E01', true, false]]);
  chk('H1 其中獎金＝業績 2000＋績效 800＝2800（全勤 1000、職能、扣項都不算，主管 12/09）；央廚專案 500', a.rows.map((x) => x.bonus), [2800, 0, 0, 0, 500]);
  chk('H1 獎金明細照薪資單標籤（沒有全勤）', a.rows[0].bonus_items, [{ label: '業績獎金', amount: 2000 }, { label: '績效獎金', amount: 800 }]);
  chk('H1 實付照 run.net（獎金欄只是顯示，不加不減）', a.rows[0].net, 30500);
  chk('H7／H8 各店狀態、人數、合計（停用店不列；草稿／沒資料不回金額）', a.stores.map((s) => [s.store, s.status, s.people, s.total]),
    [['SSLGF', 'final', 4, 50150], ['CF', 'final', 1, 5000], ['MZTMC', 'draft', undefined, undefined], ['HQ', 'none', undefined, undefined]]);
  chk('草稿月的人完全不出現（美村 M01 26000 不在 rows）', a.rows.some((x) => x.emp_id === 'M01'), false);
  chk('店名、平台單位代碼照薪資門市表', a.stores.slice(0, 2).map((s) => [s.name, s.dzy_node]), [['測試光復店', 'sxl-gf'], ['測試央廚', 'ck']]);
  chk('純讀取：試算表逐格不變、沒拿寫鎖', [dump(ss) === before, W.cnt.lock - lock0], [true, 0]);
  const b = NL({ admin_key: 'k', ym: '2026-11' });
  chk('沒帶 scope（直連總管理金鑰）＝不限', brief(b), brief(a));
  chk('10 月只有 10 月的 run', brief(NL({ admin_key: 'k', ym: '2026-10', scope: '*' })), [['SSLGF', 'E01', 99999]]);
  chk('帳戶還沒設定：bank null、沒有 bank_bad', [a.rows[0].bank, 'bank_bad' in a.rows[0]], [null, false]);
}

console.log('\n══ 2) 門市範圍與權限 ══');
{
  const ss = world(), W = mk(NEW_GS, ss), NL = W.H('payroll_net_list');
  chk('scope [CF]：只有央廚', [NL({ admin_key: 'k', ym: '2026-11', scope: ['CF'] }).stores.map((s) => s.store), brief(NL({ admin_key: 'k', ym: '2026-11', scope: ['CF'] }))], [['CF'], [['CF', 'E01', 5000]]]);
  chk('scope [cf ]（小寫、空白）照樣認得', brief(NL({ admin_key: 'k', ym: '2026-11', scope: ['cf '] })), [['CF', 'E01', 5000]]);
  chk('scope []：一家都沒有', [NL({ admin_key: 'k', ym: '2026-11', scope: [] }).stores, NL({ admin_key: 'k', ym: '2026-11', scope: [] }).rows], [[], []]);
  chk('scope [MZTMC]（草稿）：只有狀態，沒有任何人', [NL({ admin_key: 'k', ym: '2026-11', scope: ['MZTMC'] }).stores.map((s) => s.status), NL({ admin_key: 'k', ym: '2026-11', scope: ['MZTMC'] }).rows], [['draft'], []]);
  chk('帶 store＝範圍內：只回那家', brief(NL({ admin_key: 'k', ym: '2026-11', scope: ['CF', 'SSLGF'], store: 'cf' })), [['CF', 'E01', 5000]]);
  const f = NL({ admin_key: 'k', ym: '2026-11', scope: ['CF'], store: 'SSLGF' });
  chk('帶 store＝範圍外 → scope_forbidden', [f.ok, f.error], [false, 'scope_forbidden']);
  chk('scope 形狀錯 → scope_bad', NL({ admin_key: 'k', ym: '2026-11', scope: 'CF' }).error, 'scope_bad');
  chk('管理金鑰錯 → unauthorized', NL({ admin_key: 'x', ym: '2026-11', scope: ['CF'] }).error, 'unauthorized');
  chk('月份格式錯 → bad_ym', NL({ admin_key: 'k', ym: '2026-13', scope: '*' }).error, 'bad_ym');
}

console.log('\n══ 3) 鎖定狀態：草稿、一半鎖、解鎖改金額再鎖 ══');
{
  const ss = world(), W = mk(NEW_GS, ss), NL = W.H('payroll_net_list');
  const sh = ss.getSheetByName('payroll_run');
  const stCol = RCOLS.indexOf('status') + 1, netCol = RCOLS.indexOf('net') + 1;
  const setRun = (r, col, v) => { sh.getRange(r, col).setValue(v); W.F('payInvalidate')('run'); };
  setRun(2, stCol, 'draft');   // 光復 E01 那列改回草稿＝一半鎖一半沒鎖
  const m = NL({ admin_key: 'k', ym: '2026-11', scope: '*' });
  chk('一半鎖一半沒鎖（mixed）：那家店整家不列', [m.stores[0].status, m.rows.filter((x) => x.store === 'SSLGF').length], ['mixed', 0]);
  for (let r = 2; r <= 7; r++) setRun(r, stCol, 'draft');
  chk('整家解鎖（草稿）：不列', NL({ admin_key: 'k', ym: '2026-11', scope: '*' }).rows.filter((x) => x.store === 'SSLGF').length, 0);
  setRun(5, netCol, 12500);   // E04 改金額
  for (let r = 2; r <= 7; r++) setRun(r, stCol, 'final');
  chk('H9 再鎖：E04 列新金額 12500', NL({ admin_key: 'k', ym: '2026-11', scope: '*' }).rows.filter((x) => x.emp_id === 'E04').map((x) => x.net), [12500]);
}

console.log('\n══ 4) 匯款帳戶：設定、紀錄、遮碼、全碼、主檔存檔沿用 ══');
{
  const ss = world(), W = mk(NEW_GS, ss);
  const SET = W.H('payroll_bank_set'), GET = W.H('payroll_bank_get'), NL = W.H('payroll_net_list'), RV = W.H('payroll_bank_reveal');
  const MGET = W.H('payroll_master_get'), MSET = W.H('payroll_master_set');
  const msh = ss.getSheetByName('payroll_master');
  const hdr = () => msh.getRange(1, 1, 1, msh.getLastColumn()).getValues()[0];
  const bk = { bank_code: '004', bank_name: '測試銀行', branch: '測試分行', acct_name: '甲君', acct_no: '0012345678901' };
  const MASK = { bank_code: '004', bank_name: '測試銀行', branch: '測試分行', acct_name: '甲君', acct_mask: '001••••••8901' };
  const FULL = '0012345678901';
  const revOf = (st, id) => GET({ admin_key: 'k', store: st }).rows.find((r) => r.emp_id === id).rev;
  const g0 = GET({ admin_key: 'k', store: 'SSLGF', scope: ['SSLGF'] });
  chk('一開始沒有帳戶、沒有紀錄；每列有版本 rev', [g0.ok, g0.rows.map((r) => r.bank), g0.rows[0].log, typeof g0.rows[0].rev], [true, [null, null, null, null, null, null], [], 'string']);
  chk('沒有帳戶欄時，主檔讀取跟改版前相同（沒有 bank_json 鍵）', MGET({ admin_key: 'k', store: 'SSLGF' }).master.some((m) => 'bank_json' in m), false);
  const s1 = SET({ admin_key: 'k', store: 'SSLGF', scope: ['SSLGF'], emp_id: 'E01', bank: bk, rev: g0.rows[0].rev, operator: '測試會計（管理系統）' });
  chk('設定帳戶成功；主檔多一欄 bank_json（接在最後一欄後面）', [s1.ok, hdr().slice(-1)[0], hdr().length], [true, 'bank_json', MCOLS.length + 1]);
  chk('設定帳戶的回應只有遮中段（不回全碼）', [s1.bank, JSON.stringify(s1).indexOf(FULL)], [MASK, -1]);
  const g1 = GET({ admin_key: 'k', store: 'SSLGF' });
  chk('讀帳戶 bank_get 只給遮中段；整個回應裡沒有全碼（驗收 12/09：全碼只能經 bank_reveal、有紀錄）', [g1.rows[0].bank, JSON.stringify(g1).indexOf(FULL), JSON.stringify(g1).indexOf('acct_no')], [MASK, -1, -1]);
  chk('別人（同店）不受影響、別店的甲君也不受影響', [g1.rows.slice(1).map((r) => r.bank), GET({ admin_key: 'k', store: 'CF' }).rows[0].bank], [[null, null, null, null, null], null]);
  chk('修改紀錄：誰、何時、改前改後（遮中段）', g1.rows[0].log, [{ ts: '2026-12-09T10:00:00+08:00', operator: '測試會計（管理系統）', before: '（沒有帳戶）', after: '004 測試銀行 測試分行 001••••••8901' }]);
  const lsh = ss.getSheetByName('payroll_bank_log');
  const lrow = lsh.getRange(2, 1, 1, 7).getValues()[0];
  chk('payroll_bank_log 存改前改後原值（全碼、帳號前導零還在，工號是文字）', [lrow[2], lrow[5], JSON.parse(lrow[6]).acct_no], ['E01', '', '0012345678901']);
  const au = ss.getSheetByName('payroll_audit'); const arow = au.getRange(au.getLastRow(), 1, 1, ACOLS.length).getValues()[0];
  chk('操作紀錄一筆 bank_set、理由只有遮中段的帳號', [arow[ACOLS.indexOf('action')], /0012345678901/.test(arow[ACOLS.indexOf('reason')]), /001••••••8901/.test(arow[ACOLS.indexOf('reason')])], ['bank_set', false, true]);
  chk('主檔讀取（payroll_master_get）不帶 bank_json', MGET({ admin_key: 'k', store: 'SSLGF' }).master.some((m) => 'bank_json' in m), false);
  const nl = NL({ admin_key: 'k', ym: '2026-11', scope: '*' });
  chk('匯款名單只給遮中段；回應裡沒有全碼', [nl.rows[0].bank, JSON.stringify(nl).indexOf('0012345678901')], [{ bank_code: '004', bank_name: '測試銀行', branch: '測試分行', acct_name: '甲君', acct_mask: '001••••••8901' }, -1]);
  chk('央廚的甲君（同工號別店）沒有帳戶', nl.rows[4].bank, null);
  // 主檔整店存檔：送來的列沒有帳戶 → 沿用；夾帶 bank_json → 不採信
  const ms = MGET({ admin_key: 'k', store: 'SSLGF' }).master;
  ms[1].base = 31000; ms[0].bank_json = '{"bank_code":"999","acct_no":"11111111"}';
  const r2 = MSET({ admin_key: 'k', store: 'SSLGF', master: ms });
  chk('主檔整店存檔成功、乙君底薪有存、甲君帳戶沿用（夾帶的不採信）', [r2.ok, MGET({ admin_key: 'k', store: 'SSLGF' }).master[1].base, GET({ admin_key: 'k', store: 'SSLGF' }).rows[0].bank], [true, 31000, MASK]);
  // 同店重複工號＋有帳戶 → 拒絕、一格不動
  const dupMs = MGET({ admin_key: 'k', store: 'SSLGF' }).master; dupMs.push(Object.assign({}, dupMs[0]));
  const bf = dump(ss);
  const r3 = MSET({ admin_key: 'k', store: 'SSLGF', master: dupMs });
  chk('送來兩列同工號（甲君有帳戶）→ master_dup_emp、一格不動', [r3.ok, r3.error, dump(ss) === bf], [false, 'master_dup_emp', true]);
  // 樂觀鎖：畫面讀到的舊值跟現在不同
  const c1 = SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: Object.assign({}, bk, { acct_no: '22223333' }), rev: g0.rows[0].rev });
  chk('rev 是舊的（畫面讀完別人又改過）→ conflict、不存', [c1.ok, c1.error, GET({ admin_key: 'k', store: 'SSLGF' }).rows[0].bank.acct_mask], [false, 'conflict', '001••••••8901']);
  chk('沒帶 rev → bad_request、不存', SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: bk }).error, 'bad_request');
  const s2 = SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: Object.assign({}, bk, { acct_no: '2222-3333-44' }), rev: revOf('SSLGF', 'E01'), operator: '乙會計' });
  chk('改帳號（含 -）成功、紀錄兩筆（新的在前）', [s2.ok, GET({ admin_key: 'k', store: 'SSLGF' }).rows[0].log.map((l) => l.operator)], [true, ['乙會計', '測試會計（管理系統）']]);
  const s3 = SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: Object.assign({}, bk, { acct_no: '2222-3333-44' }), rev: revOf('SSLGF', 'E01') });
  chk('一樣的值再存＝unchanged、不多記紀錄', [s3.ok, s3.unchanged, GET({ admin_key: 'k', store: 'SSLGF' }).rows[0].log.length], [true, true, 2]);
  // 驗證規則
  // 帳號留空＝沿用（畫面看不到全碼，只改銀行名稱等其他欄）
  const k1 = SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: Object.assign({}, bk, { bank_name: '改名銀行', acct_no: '' }), rev: revOf('SSLGF', 'E01'), operator: '丙會計' });
  chk('帳號留空、改銀行名稱 → 帳號沿用（遮中段還是同一個）、紀錄多一筆', [k1.ok, k1.bank.bank_name, k1.bank.acct_mask, GET({ admin_key: 'k', store: 'SSLGF' }).rows[0].log.length], [true, '改名銀行', '222•••3344', 3]);
  chk('帳號留空但這位還沒有帳號 → bad_bank', SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'E02', bank: { bank_code: '004', bank_name: '', branch: '', acct_name: '', acct_no: '' }, rev: revOf('SSLGF', 'E02') }).error, 'bad_bank');
  const bad = (b) => SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'E02', bank: b, rev: revOf('SSLGF', 'E02') });
  chk('格式檢查：銀行代碼 3 碼、帳號 6～16 碼、不收亂碼、不收少了 bank', [bad(Object.assign({}, bk, { bank_code: '04' })).error, bad(Object.assign({}, bk, { acct_no: '12345' })).error,
    bad(Object.assign({}, bk, { acct_no: '12a45678' })).error, bad(Object.assign({}, bk, { acct_no: '-1234567' })).error, SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'E02', rev: revOf('SSLGF', 'E02') }).error],
    ['bad_bank', 'bad_bank', 'bad_bank', 'bad_bank', 'bad_bank']);
  chk('找不到人 → not_found', SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'Z99', bank: bk, rev: '' }).error, 'not_found');
  // 全碼
  const rv = RV({ admin_key: 'k', ym: '2026-11', store: 'SSLGF', scope: ['SSLGF'], operator: '測試會計' });
  chk('全碼：只有名單上、有帳戶的人；記一筆操作紀錄', [rv.ok, rv.accts, au.getRange(au.getLastRow(), 1, 1, ACOLS.length).getValues()[0][ACOLS.indexOf('action')]], [true, { E01: { acct_no: '2222-3333-44' } }, 'bank_reveal']);
  chk('全碼：草稿店 → not_final', RV({ admin_key: 'k', ym: '2026-11', store: 'MZTMC' }).error, 'not_final');
  chk('全碼：範圍外 → scope_forbidden；沒帶店（總管理金鑰）→ store_required', [RV({ admin_key: 'k', ym: '2026-11', store: 'SSLGF', scope: ['CF'] }).error, RV({ admin_key: 'k', ym: '2026-11' }).error], ['scope_forbidden', 'store_required']);
  // 清掉
  const cl = SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: null, rev: revOf('SSLGF', 'E01') });
  chk('清掉帳戶：bank null、紀錄四筆', [cl.ok, GET({ admin_key: 'k', store: 'SSLGF' }).rows[0].bank, GET({ admin_key: 'k', store: 'SSLGF' }).rows[0].log.length], [true, null, 4]);
  // 範圍
  chk('帳戶設定的門市範圍：店不在範圍 → scope_forbidden；工號不在負責門市主檔 → emp_out_of_scope', [
    SET({ admin_key: 'k', store: 'SSLGF', scope: ['CF'], emp_id: 'E01', bank: bk, rev: '' }).error,
    SET({ admin_key: 'k', store: 'CF', scope: ['CF'], emp_id: 'M01', bank: bk, rev: '' }).detail], ['scope_forbidden', 'emp_out_of_scope']);
  chk('帳戶讀取的門市範圍：店不在範圍 → scope_forbidden', GET({ admin_key: 'k', store: 'SSLGF', scope: ['CF'] }).error, 'scope_forbidden');
  // 主檔看不懂的帳戶格 → bank_bad
  const bc = hdr().indexOf('bank_json') + 1, rE02 = msh.getRange(1, 1, msh.getLastRow(), MCOLS.length).getValues().findIndex((r) => r[0] === 'E02' && r[MCOLS.indexOf('store')] === 'SSLGF') + 1;
  msh.getRange(rE02, bc).setValue('not json'); W.F('payInvalidate')('master');
  chk('帳戶格壞了 → bank_bad（名單與讀取都標）', [GET({ admin_key: 'k', store: 'SSLGF' }).rows[1].bank_bad, NL({ admin_key: 'k', ym: '2026-11', scope: ['SSLGF'] }).rows.length], [true, 4]);
}

console.log('\n══ 5) 沒有帳戶資料時，主檔讀寫跟改版前（' + BASE_LABEL + '）逐格相同 ══');
if (!BASE_GS) { fail++; fails.push('base'); console.log('✗ 讀不到基準 Payroll.gs（不跳過）'); }
else {
  const a = world(), b = world();
  const Wn = mk(NEW_GS, a), Wo = mk(BASE_GS, b);
  const g = (W) => W.H('payroll_master_get')({ admin_key: 'k', store: 'SSLGF' });
  chk('主檔讀取回應相同', JSON.stringify(g(Wn)) === JSON.stringify(g(Wo)), true);
  const mn = g(Wn).master, mo = g(Wo).master; mn[0].base = 33333; mo[0].base = 33333;
  const sn = Wn.H('payroll_master_set')({ admin_key: 'k', store: 'SSLGF', master: mn }), so = Wo.H('payroll_master_set')({ admin_key: 'k', store: 'SSLGF', master: mo });
  chk('主檔存檔回應相同、試算表逐格相同（不建帳戶欄）', [JSON.stringify(sn) === JSON.stringify(so), dump(a) === dump(b)], [true, true]);
  chk('存後再讀相同', JSON.stringify(g(Wn)) === JSON.stringify(g(Wo)), true);
  // 帳戶欄存在但全部空白：主檔讀取回應仍跟沒有欄時一樣
  const c = world(); const Wc = mk(NEW_GS, c);
  const bk = { bank_code: '004', bank_name: '', branch: '', acct_name: '', acct_no: '123456789' };
  const rv = () => Wc.H('payroll_bank_get')({ admin_key: 'k', store: 'SSLGF' }).rows.find((r) => r.emp_id === 'E01').rev;
  const sa = Wc.H('payroll_bank_set')({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: bk, rev: rv() });
  const sb2 = Wc.H('payroll_bank_set')({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: null, rev: rv() });
  chk('（前置）設了又清掉：兩次都成功、表頭有 bank_json', [sa.ok, sb2.ok, c.getSheetByName('payroll_master').getRange(1, 1, 1, c.getSheetByName('payroll_master').getLastColumn()).getValues()[0].indexOf('bank_json') > 0], [true, true, true]);
  chk('帳戶欄存在（全部空白）時主檔讀取回應仍跟改版前相同', JSON.stringify(g(Wc)) === JSON.stringify(g(mk(BASE_GS, world()))), true);
}

console.log('\n══ 6) 硬規則：這一節不寫 run／item／損益、不重算 ══');
{
  const a = NEW_GS.indexOf('/* ═══════════════════ 匯款清單「薪資」分頁'), b = NEW_GS.indexOf('/* ═══════════════════ 門市範圍（body.scope）守門與回應裁切');
  const sec = a >= 0 && b > a ? NEW_GS.slice(a, b) : '';
  chk('找得到這一節', sec.length > 1000, true);
  chk('不呼叫重算、不寫 run／item／bonus／成本快照、不碰損益端點', ['handlePayrollCalc', 'payCalcOne', "payReplaceAll('run'", "payReplaceAll('item'", "payAppend('run'", "payAppend('item'", 'pnlSnapshot', 'cost_snapshot', 'UrlFetchApp', "'bonus'"].filter((w) => sec.indexOf(w) >= 0), []);
  chk('寫入只有：主檔 bank_json 那一格（payBankCellPut_，不整張寫回）、payroll_bank_log、操作紀錄', [(sec.match(/payReplaceAll\(/g) || []).length, (sec.match(/payAppend\('([a-z_]+)'/g) || []), (sec.match(/paySafePut_\(/g) || []).length, (sec.match(/payBankCellPut_\(msh/g) || []).length], [0, ["payAppend('audit'", "payAppend('audit'"], 2, 1]);
}

console.log('\n══ 9) Codex 第一輪（12/09）：存帳戶只寫一格、工號 constructor／__proto__、同秒改中段、紀錄一起倒回 ══');
{
  // 9a 存帳戶不整張寫回：別人、別店的公式原樣留著（仿 Google：公式格讀回的是算出來的值）
  const ss = world(), W = mk(NEW_GS, ss), SET = W.H('payroll_bank_set'), GET = W.H('payroll_bank_get');
  const msh = ss.getSheetByName('payroll_master'), baseC = MCOLS.indexOf('base') + 1;
  const rowOf = (id, st) => msh.getRange(1, 1, msh.getLastRow(), MCOLS.length).getValues().findIndex((r) => r[0] === id && r[MCOLS.indexOf('store')] === st) + 1;
  const rCF = rowOf('E01', 'CF'), rE02 = rowOf('E02', 'SSLGF');
  const read0 = msh._read.bind(msh);
  msh._read = (r, c) => { const x = msh._cell(r, c); return x && x.k === 'formula' ? 30000 : read0(r, c); };
  msh.cells[rCF - 1][baseC - 1] = { k: 'formula', v: '=Z1' }; msh.cells[rE02 - 1][baseC - 1] = { k: 'formula', v: '=Z2' };
  const cellsBefore = JSON.stringify(msh.cells.map((r) => (r || []).slice(0, MCOLS.length)));
  const rv = (id) => GET({ admin_key: 'k', store: 'SSLGF' }).rows.find((r) => r.emp_id === id).rev;
  const s = SET({ admin_key: 'k', store: 'SSLGF', scope: ['SSLGF'], emp_id: 'E01', bank: { bank_code: '004', acct_no: '123456789' }, rev: rv('E01') });
  chk('9a 存帳戶成功；央廚甲君、同店乙君的底薪公式都還是公式（沒被寫成 30000）', [s.ok, msh._cell(rCF, baseC).k, msh._cell(rE02, baseC).k], [true, 'formula', 'formula']);
  chk('9a 主檔前 ' + MCOLS.length + ' 欄（帳戶欄以外）每一格原樣不動', JSON.stringify(msh.cells.map((r) => (r || []).slice(0, MCOLS.length))) === cellsBefore, true);
  const s2 = SET({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: null, rev: rv('E01') });
  chk('9a 清掉帳戶也一樣只動那一格', [s2.ok, msh._cell(rCF, baseC).k, JSON.stringify(msh.cells.map((r) => (r || []).slice(0, MCOLS.length))) === cellsBefore], [true, 'formula', true]);

  // 9b 工號是 constructor／__proto__（格式合法）：主檔存檔、帳戶讀寫、名單、全碼都正常
  const ss2 = world(), W2 = mk(NEW_GS, ss2), H2 = W2.H;
  ss2.seed('roster', [['emp_id', 'name', 'active']]);   // 2027-01-02 起新增編號會看本店打卡名冊（tests/dup-empid-gate.test.js）；連名冊分頁都沒有＝讀不到、不存
  const odd = ['constructor', '__proto__', 'toString'];
  const rsh = ss2.getSheetByName('payroll_run');
  odd.forEach((id, i) => { rsh.getRange(rsh.getLastRow() + 1, 1, 1, RCOLS.length).setNumberFormat('@'); rsh.appendRow(row(RCOLS, R('2026-11', id, '怪工號' + i, 'SSLGF', 1000 + i, 'final'))); });
  W2.F('payInvalidate')('run');
  const ms = H2('payroll_master_get')({ admin_key: 'k', store: 'SSLGF' }).master.concat(odd.map((id, i) => M(id, '怪工號' + i, 'SSLGF')));
  const m1 = H2('payroll_master_set')({ admin_key: 'k', store: 'SSLGF', master: ms });
  const m2 = H2('payroll_master_set')({ admin_key: 'k', store: 'SSLGF', master: H2('payroll_master_get')({ admin_key: 'k', store: 'SSLGF' }).master });
  chk('9b 主檔存檔（新增這三個工號、再整店存一次）都成功', [m1.ok, m1.count, m2.ok], [true, 9, true]);
  const g = () => H2('payroll_bank_get')({ admin_key: 'k', store: 'SSLGF' });
  const g0 = g();
  chk('9b 帳戶讀取成功、三人都在、紀錄是空陣列', [g0.ok, odd.map((id) => (g0.rows.find((r) => r.emp_id === id) || {}).log)], [true, [[], [], []]]);
  const sets = odd.map((id, i) => H2('payroll_bank_set')({ admin_key: 'k', store: 'SSLGF', emp_id: id, bank: { bank_code: '004', acct_no: '99988877' + i }, rev: g().rows.find((r) => r.emp_id === id).rev }).ok);
  chk('9b 三人設定帳戶都成功、各自一筆紀錄', [sets, odd.map((id) => g().rows.find((r) => r.emp_id === id).log.length)], [[true, true, true], [1, 1, 1]]);
  const m3 = H2('payroll_master_set')({ admin_key: 'k', store: 'SSLGF', master: H2('payroll_master_get')({ admin_key: 'k', store: 'SSLGF' }).master });
  chk('9b 有帳戶之後再整店存主檔：成功、帳戶沿用', [m3.ok, odd.map((id) => g().rows.find((r) => r.emp_id === id).bank.acct_mask)], [true, ['999••8770', '999••8771', '999••8772']]);
  const nl = H2('payroll_net_list')({ admin_key: 'k', ym: '2026-11', scope: ['SSLGF'] });
  chk('9b 匯款名單有這三人、帳戶遮中段', odd.map((id) => { const r = nl.rows.find((x) => x.emp_id === id); return r && r.net + ':' + r.bank.acct_mask; }), ['1000:999••8770', '1001:999••8771', '1002:999••8772']);
  const rvl = H2('payroll_bank_reveal')({ admin_key: 'k', ym: '2026-11', store: 'SSLGF' });
  chk('9b 全碼：三人都在（自己的鍵，不是物件內建屬性）', [rvl.ok, odd.map((id) => Object.prototype.hasOwnProperty.call(rvl.accts, id) && rvl.accts[id].acct_no)], [true, ['999888770', '999888771', '999888772']]);
  if (BASE_GS) {
    const ss3 = world(), Wb = mk(BASE_GS, ss3);
    const mb = Wb.H('payroll_master_get')({ admin_key: 'k', store: 'SSLGF' }).master.concat(odd.map((id, i) => M(id, '怪工號' + i, 'SSLGF')));
    chk('9b 對照：主線也收這三個工號（所以送審版不能擋）', Wb.H('payroll_master_set')({ admin_key: 'k', store: 'SSLGF', master: mb }).ok, true);
  }

  // 9c 同一秒內兩次只改遮掉的中段：第二次拿舊版本來存要 conflict
  const ss4 = world(), W4 = mk(NEW_GS, ss4), S4 = W4.H('payroll_bank_set'), G4 = W4.H('payroll_bank_get');
  const r4 = () => G4({ admin_key: 'k', store: 'SSLGF' }).rows.find((r) => r.emp_id === 'E01').rev;
  S4({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: { bank_code: '004', acct_no: '12345678901' }, rev: r4() });
  const revA = r4();
  const okB = S4({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: { bank_code: '004', acct_no: '12399678901' }, rev: revA });   // 遮碼一樣（123••••8901），時間也一樣（測試時鐘固定）
  const staleC = S4({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: { bank_code: '004', acct_no: '12300678901' }, rev: revA });
  chk('9c 第一次改中段成功；拿同一個舊版本再改 → conflict（版本含紀錄筆數）', [okB.ok, okB.bank.acct_mask, staleC.ok, staleC.error, r4() !== revA], [true, '123••••8901', false, 'conflict', true]);

  // 9d 操作紀錄寫不進去：主檔那一格、帳戶修改紀錄都倒回
  const ss5 = world(), W5 = mk(NEW_GS, ss5), S5 = W5.H('payroll_bank_set'), G5 = W5.H('payroll_bank_get');
  const r5 = () => G5({ admin_key: 'k', store: 'SSLGF' }).rows.find((r) => r.emp_id === 'E01');
  S5({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: { bank_code: '004', acct_no: '11122233' }, rev: r5().rev });
  const before5 = r5();
  W5.F("payAppend = (function (orig) { return function (kind, rows) { if (kind === 'audit') throw new Error('audit boom'); return orig(kind, rows); }; })(payAppend)");
  let threw = null; try { S5({ admin_key: 'k', store: 'SSLGF', emp_id: 'E01', bank: { bank_code: '004', acct_no: '44455566' }, rev: before5.rev }); } catch (e) { threw = String(e.message); }
  const after5 = r5();
  chk('9d 丟錯；帳戶還是原本的、修改紀錄還是 1 筆、版本沒變', [threw, after5.bank.acct_mask, after5.log.length, after5.rev === before5.rev], ['audit boom', '111•2233', 1, true]);
}

console.log('\n══ 7) 拿掉本功能（helpers/strip-remit-salary）後 Payroll.gs 跟基準逐位元組相同（＝只有新增，沒動到既有算薪程式） ══');
{
  const strip = require('./helpers/strip-remit-salary');
  if (!MERGED) chk('strip 後跟 ' + BASE_LABEL + ' 逐位元組相同', !!BASE_GS && strip(NEW_GS) === BASE_GS, true);
  else {
    const F = git(['show', REMIT_FEAT + ':apps-script/Payroll.gs']), P = git(['show', REMIT_PRE + ':apps-script/Payroll.gs']);
    chk('（已合併）送審頭 ' + REMIT_FEAT.slice(0, 7) + ' 拿掉本功能後跟合併前主線 ' + REMIT_PRE.slice(0, 7) + ' 逐位元組相同（只有新增的證明，固定這一對 commit）', !!F && !!P && strip(F) === P, true);
    chk('（已合併）本版拿掉本功能後，這一節、帳戶欄、相關 action 都不剩', [REMIT_MARK, 'bank_json', 'payroll_bank_', 'payroll_net_list', 'PAY_NET_BONUS_KEYS_'].filter((w) => BASE_GS.indexOf(w) >= 0), []);
  }
  chk('已經是舊寫法就原樣回傳（別支測試的鏈可以重複套）', !!BASE_GS && strip(BASE_GS) === BASE_GS, true);
  let threw = false; try { strip(NEW_GS.replace('payroll_bank_reveal:     handlePayrollBankReveal,', 'payroll_bank_reveal: handlePayrollBankReveal,')); } catch (e) { threw = true; }
  chk('只對得上一部分就丟錯（不會靜靜放過）', threw, true);
}

console.log('\n══ 8) 薪資頁員工設定（payroll.html）：只用遮中段、改帳戶帶 rev ══');
{
  const html = require('fs').readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
  const a = html.indexOf('匯款帳戶（2026-12-09'), b = html.indexOf('/* 統一的儲存回饋', a);
  const sec = a > 0 && b > a ? html.slice(a, b) : '';
  chk('帳戶那段找得到', sec.length > 0, true);
  chk('不讀任何 acct_no 欄位值（只有輸入框的 data-k），顯示用 acct_mask', [/\.acct_no\b|\[['"]acct_no['"]\]/.test(sec), /acct_mask/.test(sec)], [false, true]);
  chk('存帳戶帶 rev（不再帶 before 全碼）', [/payroll_bank_set',\{[^}]*rev:/.test(sec), /before:/.test(sec)], [true, false]);
  let syntaxOk = true; try { new Function(sec.slice(sec.indexOf('let BANKS='))); } catch (e) { syntaxOk = String(e.message); }
  chk('這段程式語法正確', syntaxOk, true);
}

console.log(`\n${fail ? '❌' : '✅'} ${pass} 過、${fail} 失敗` + (fail ? '：' + fails.join('；') : ''));
process.exit(fail ? 1 : 0);
