/* 職務加給 job_allow（2026-12-02，主管原話「要新增一項」「全部比照職能津貼」）
 *
 * 規則白話版：
 *   主檔多一欄「職務加給」（job_allow，試算表 payroll_master 最後一欄）。凡是職能津貼（skill_allow）用到的地方，職務加給都一起算：
 *   ①薪資單獨立一行「職務加給」 ②正職月中到職／離職照在職比例折算 ③加班時薪的月工資（payOtMonthWage）
 *   ④選舉日／國定假日／例假出勤加發（同一個月工資） ⑤請假、曠職的全薪（payLeaveFullPay_）、遲到早退每分鐘基數（payLateBaseFT）
 *   ⑥特休未休折算 ⑦損益人事成本歸職能同科目（allow_ft），年終提列基數也含。
 *   折算取整：職務那行＝round((職能＋職務)×比例) − round(職能×比例)，兩行合計＝「職能多 X」那一行（各自取整月中到職會差 1 元）。
 * 不變式（擋項標準）：
 *   ①職務加給 0／空白／主檔沒這欄 → 跟改版前逐位元組相同（計算回應、run／item 分頁、後端與前端損益分類）。
 *     改版前＝JOB_BASE（預設＝本分支與 origin/main 的分岔點）；那一版已經含職務加給（合併之後）就改用「本版拿掉職務加給」（helpers/strip-job-allow.js），
 *     沒合併前另驗「本版拿掉職務加給＝分岔點的 Payroll.gs 逐字相同」，證明改動只有 strip 列的那幾處。
 *   ②職務加給 X → 除了多一行「職務加給」、職能那行不變之外，所有金額都等於「職能多 X、職務 0」。
 * 用法：node tests/job-allow.test.js（JOB_N＝隨機世界數，預設 600 × 8 人；JOB_SEED；JOB_BASE＝基準 commit）
 * 假人一律代號，沒有真實姓名。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const fails = [];
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++; else { fail++; fails.push(n); }
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};
const J = (x) => JSON.parse(JSON.stringify(x));
const git = (args) => { try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); } catch (e) { return null; } };
const BASE = process.env.JOB_BASE || String(git(['merge-base', 'HEAD', 'origin/main']) || '').trim().slice(0, 7) || '196c9ff';
const gitGs = git(['show', BASE + ':apps-script/Payroll.gs']);
const gitHtml = git(['show', BASE + ':payroll.html']);
if (!gitGs || !gitHtml) { console.log('✗ 讀不到基準 ' + BASE + ' 的 Payroll.gs／payroll.html（不跳過，跳過會假綠燈）'); console.log('\n❌ 0 過、1 失敗'); process.exit(1); }
const NEW_GS = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const NEW_HTML = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
let STRIPPED = null, stripErr = '';
try { STRIPPED = require('./helpers/strip-job-allow')(NEW_GS); } catch (e) { stripErr = String(e.message || e); }   // 拿不掉只記一項失敗，其他照跑（改壞程式的變異測試才看得到每一項）
const MERGED = /job_allow/.test(gitGs);   // 基準已含職務加給（合併之後）
if (MERGED && !STRIPPED) { console.log('✗ 基準已含職務加給、本版又拿不掉（' + stripErr + '）：沒有可比的基準'); console.log('\n❌ 0 過、1 失敗'); process.exit(1); }
const baseGs = MERGED ? STRIPPED : gitGs;
const baseHtml = MERGED ? NEW_HTML : gitHtml;   // 合併後前端沒有可比的舊版：職務 0 時兩邊同一份（不變式②仍照驗）
console.log('基準：' + BASE + (MERGED ? '（已含職務加給 → 改用本版拿掉職務加給）' : ''));
if (!MERGED) {
  const same = STRIPPED === gitGs;
  if (same) pass++; else { fail++; fails.push('strip'); }
  console.log((same ? '✓ ' : '✗ ') + '本版拿掉職務加給（strip-job-allow）後跟基準 ' + BASE + ' 的 Payroll.gs 逐字相同（改動只有那幾處）' + (stripErr ? '：' + stripErr : ''));
}

/* ═════ 1. 手算對照（payCalcOne 單人，整份 Code＋Payroll＋Requests 載進 vm）═════ */
console.log('══ 1) 手算對照 ══');
const H = require('./helpers/payroll-vm');
const S = H.load();
const cfgL = Object.assign({}, H.cfg, { late_deduct: true, yearend_months: 1 });
const amt = (r, k) => { const x = [].concat(r.earn, r.ded).find((i) => i.item_key === k); return x ? x.amount : null; };
const FT0 = { base: 30000, skill_allow: 2000, job_allow: 1000, night_allow: 0, mgr_allow: 0, editor_allow: 0, attend_cap: 0 };
{
  // H1 整月：職能 2,000、職務 1,000 → 兩行各照金額
  const e = H.ftEmp(FT0);
  const r = J(S.call('payCalcOne', e, '2026-10', H.baseAtt({ hours: 176 }), cfgL, 9));
  chk('H1 整月：職能 2000、職務 1000 各一行，職務排在職能後面', [amt(r, 'skill_allow'), amt(r, 'job_allow'), r.earn.map((x) => x.item_key).indexOf('job_allow') - r.earn.map((x) => x.item_key).indexOf('skill_allow')], [2000, 1000, 1]);
  chk('H1 薪資單標籤「職務加給」', r.earn.find((x) => x.item_key === 'job_allow').item_label, '職務加給');
  // H8 損益：職能＋職務都進 allow_ft；年終提列基數 30000＋2000＋1000＝33000 × 1 月 ÷12 ＝ 2750
  const p = J(S.call('pnlEstimateClassify_', [r], [e], {}, cfgL, '2026-10'));
  chk('H8 損益 allow_ft＝3000（職能 2000＋職務 1000 同科目）、年終提列 2750', [p.allow_ft, p.yearend], [3000, 2750]);
}
{
  // H2 月中到職 11/30（在職 1 天，比例 1/30）：職能 1000 → round(33.33)=33；職務＝round(2000/30＝66.67)=67 − 33 ＝ 34
  const r = J(S.call('payCalcOne', H.ftEmp(Object.assign({}, FT0, { skill_allow: 1000, job_allow: 1000, hire_date: '2026-11-30' })), '2026-11', H.baseAtt({ hours: 8 }), cfgL, 9));
  chk('H2 11/30 到職：職能 33、職務 34（合計 67＝職能 2000 折算）', [amt(r, 'skill_allow'), amt(r, 'job_allow')], [33, 34]);
  // H2b 職能 0、職務 1000，11/12 到職（在職 19 天）→ 1000×19/30＝633.33 → 633，薪資單沒有職能那行
  const r2 = J(S.call('payCalcOne', H.ftEmp(Object.assign({}, FT0, { skill_allow: 0, job_allow: 1000, hire_date: '2026-11-12' })), '2026-11', H.baseAtt({ hours: 120 }), cfgL, 9));
  chk('H2b 11/12 到職、職能 0：職務 633、沒有職能行', [amt(r2, 'skill_allow'), amt(r2, 'job_allow')], [null, 633]);
}
{
  // H3 事假 8H（2026-10）：全薪 30000＋2000＋1000＋績效上限 3000＝36000 → 扣款時薪 36000÷30÷8＝150 → 1200（沒有職務時 35000÷240＝145.83→146）
  const e = H.ftEmp(Object.assign({}, FT0, { attend_cap: 3000 }));
  const r = J(S.call('payCalcOne', e, '2026-10', H.baseAtt({ hours: 168, personal_h: 8, leaves: { personal: 8 }, deduct_days: 1 }), cfgL, 9));
  chk('H3 事假：扣款時薪 150、事假 8H 扣 1200', [r.leave_rate, amt(r, 'personal_leave')], [150, 1200]);
  chk('H7 曠職／請假共用全薪 payLeaveFullPay_＝36000', S.call('payLeaveFullPay_', e), 36000);
  // H4 遲到 10 分（2026-11，基數含績效上限）：36000÷30÷8÷60＝2.5 元／分 → 25
  const r4 = J(S.call('payCalcOne', e, '2026-11', H.baseAtt({ hours: 176, late_min: 10 }), cfgL, 9));
  chk('H4 遲到 10 分：每分 2.5、扣 25', [r4.ded.find((x) => x.item_key === 'late_deduct').rate, amt(r4, 'late_deduct')], [2.5, 25]);
  // H4b 2026-09（PAY_LATE_ATTEND_FROM 之前，不含績效上限）：33000÷14400＝2.2917 元／分 × 12 ＝ 27.5 → 28
  chk('H4b 2026-09 遲到基數不含績效上限、職務照算：payLateBaseFT×12', Math.round(S.call('payLateBaseFT', e, '2026-09', cfgL) * 12), 28);
}
{
  // H5 月工資：30000＋2000＋1000＋夜間 500＋小編 250＋績效 3000＋伙食 2000＝38750 → 加班時薪 161.458、例假加發一日 1291.67
  const e = H.ftEmp(Object.assign({}, FT0, { night_allow: 500, editor_allow: 250, attend_cap: 3000 }));
  const mw = S.call('payOtMonthWage', e, cfgL);
  chk('H5 月工資 38750（加班時薪 ÷240、一日 ÷30 都用它）', [mw, Math.round(mw / 240 * 1000) / 1000], [38750, 161.458]);
  // H6 特休未休折算（2026-11 起＝月工資÷30÷8）：30000＋2000＋1000＋伙食 2000＝35000 → 145.833×8＝1166.67 → 1167
  const r6 = J(S.call('payCalcOne', H.ftEmp(FT0), '2026-11', H.baseAtt({ hours: 176, annual: { payout_ym: '2026-11', payout_h: 8, left_h: 8 } }), cfgL, 9));
  chk('H6 特休未休 8H 折算 1167（時薪 145.83）', [amt(r6, 'annual_payout'), r6.earn.find((x) => x.item_key === 'annual_payout').rate], [1167, 145.83]);
}
{
  // 主檔金額欄：千分位、全形轉數字；看不懂的回「編號 職務加給」
  const rows = [{ emp_id: 'E01', job_allow: '1,500' }, { emp_id: 'E02', job_allow: '１２００' }];
  chk('主檔金額欄：職務加給「1,500」「１２００」轉數字', [S.call('payMasterAmountBad_', rows), rows.map((x) => x.job_allow)], [[], [1500, 1200]]);
  chk('主檔金額欄：職務加給看不懂整批不存', S.call('payMasterAmountBad_', [{ emp_id: 'E03', job_allow: '一千' }]), ['E03 職務加給']);
  chk('PAY_SHEETS.master：job_allow 在最後一欄，前面 27 欄跟基準同順序',
    (() => { const b = vm.runInContext('PAY_SHEETS.master', (() => { const s = {}; vm.createContext(s); vm.runInContext(baseGs.slice(0, baseGs.indexOf('const PAY_SHEETS')) + baseGs.slice(baseGs.indexOf('const PAY_SHEETS'), baseGs.indexOf('};', baseGs.indexOf('const PAY_SHEETS')) + 2).replace('const PAY_SHEETS', 'var PAY_SHEETS'), s); return s; })());
      const n = vm.runInContext('PAY_SHEETS.master', S); return [JSON.stringify(n.slice(0, b.length)) === JSON.stringify(b), n.length - b.length, n[n.length - 1]]; })(),
    [true, 1, 'job_allow']);
}

/* ═════ 2. 主檔讀寫往返（仿真試算表：格線 27 欄的舊分頁、表頭沒有 job_allow）═════ */
console.log('\n══ 2) 主檔讀寫往返 ══');
{
  const { createSpreadsheet } = require('./helpers/sheets-like');
  const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
  const mk = (src, ss) => {
    const sb = { console: { log() {}, error() {}, warn() {} }, Logger: { log() {} },
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
      CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
      PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
      Utilities: { formatDate: (d) => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10) },
      SpreadsheetApp: { flush() {} } };
    vm.createContext(sb);
    vm.runInContext(C + '\n' + src, sb, { filename: 'gs' });
    sb.SpreadsheetApp.getActive = () => ss; sb.SpreadsheetApp.openById = () => ss; sb.__SS = ss;
    vm.runInContext(`getSS = function () { return __SS; }; CONFIG.ADMIN_KEY = 'k'; nowTaipeiIso = function () { return '2026-12-02T09:00:00+08:00'; }; currentYmTaipei = function () { return '2026-12'; };`, sb);
    return (n) => vm.runInContext(n, sb);
  };
  const OLD_COLS = ['emp_id', 'name', 'is_full_time', 'wage', 'base', 'ot_rate', 'skill_allow', 'night_allow', 'mgr_allow', 'editor_allow', 'attend_cap', 'labor_ins', 'health_ins', 'group_ins',
    'pension', 'dormitory', 'hire_date', 'leave_date', 'active', 'updated_at', 'meal_allow', 'store', 'gap_rate', 'co_labor', 'co_health', 'co_pension', 'yearend_months'];
  const seedRows = [['A01', '甲君', 'true', 0, 30000, 0, 2000, 0, 0, 0, 3000, 700, 500, 0, 1800, 0, '2020-01-01', '', 'true', '', 0, 'SSLGF', 0, 0, 0, 0, ''],
                    ['A02', '乙君', 'false', 200, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '2026-10-01', '', 'true', '', 0, 'SSLGF', 0, 0, 0, 0, '']];
  const fresh = () => { const ss = createSpreadsheet({ defaultMaxCols: 27 }); const sh = ss.seed('payroll_master', [OLD_COLS].concat(seedRows)); return { ss, sh }; };
  const cellsOf = (sh) => sh.getRange(1, 1, sh.getLastRow(), sh.getMaxColumns()).getValues().map((r) => r.map((v) => (v instanceof Date || Object.prototype.toString.call(v) === '[object Date]') ? 'D' + v.getTime() : v));
  // ①改版前 vs 本版：同一份 27 欄舊分頁、存同一份（沒有 job_allow 的）主檔 → 前 27 欄逐格相同，本版只多第 28 欄（表頭 job_allow、資料空白）
  const w0 = fresh(), w1 = fresh();
  const Fo = mk(baseGs, w0.ss), Fn = mk(NEW_GS, w1.ss);
  const g0 = J(Fo('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })), g1 = J(Fn('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' }));
  chk('讀：舊分頁（沒有 job_allow 欄）本版讀回跟改版前相同', JSON.stringify(g1.master) === JSON.stringify(g0.master), true);
  const s0 = Fo('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: J(g0.master) }), s1 = Fn('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: J(g1.master) });
  chk('存：回應相同', J(s1), J(s0));
  const c0 = cellsOf(w0.sh), c1 = cellsOf(w1.sh);
  chk('存：格線 27 欄自動加到 28 欄（不丟例外）', [w0.sh.getMaxColumns(), w1.sh.getMaxColumns()], [27, 28]);
  chk('存：前 27 欄逐格相同，第 28 欄＝表頭 job_allow＋資料空白', [JSON.stringify(c1.map((r) => r.slice(0, 27))) === JSON.stringify(c0), c1.map((r) => r[27])], [true, ['job_allow', '', '']]);
  // Codex 第一輪擋項 1：存過之後（表頭多了 job_allow）再讀，回應仍跟改版前逐位元組相同；職務填 0 也一樣
  const ga0 = J(Fo('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })), ga1 = J(Fn('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' }));
  chk('擋項1 存→再讀：職務空白時讀取回應跟改版前逐位元組相同（不帶 job_allow 鍵）', JSON.stringify(ga1) === JSON.stringify(ga0), true);
  const z0 = J(ga0.master), z1 = J(ga1.master); z0[0].job_allow = 0; z1[0].job_allow = 0; z0[1].job_allow = '0'; z1[1].job_allow = '0';
  Fo('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: z0 }); Fn('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: z1 });
  const gz0 = J(Fo('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })), gz1 = J(Fn('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' }));
  chk('擋項1 職務填 0 → 存 → 再讀：回應跟改版前逐位元組相同、試算表那格是 0', [JSON.stringify(gz1) === JSON.stringify(gz0), cellsOf(w1.sh).map((r) => r[27])], [true, ['job_allow', 0, 0]]);
  const in0 = J(Fo('handlePayrollInputs')({ admin_key: 'k', store: 'SSLGF', ym: '2026-11' })), in1 = J(Fn('handlePayrollInputs')({ admin_key: 'k', store: 'SSLGF', ym: '2026-11' }));
  chk('擋項1 payroll_inputs 帶的主檔也一樣（職務 0 不帶鍵）', [in1.ok, JSON.stringify(in1.master) === JSON.stringify(in0.master)], [true, true]);
  // ②本版：填職務加給「1,000」→ 存成 1000 → 讀回 1000（別人 0＝不帶鍵）；再存一次（沒改）值不變
  const m = J(gz1.master); m[0].job_allow = '1,000';
  const s2 = J(Fn('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: m }));
  const g2 = J(Fn('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' }));
  chk('往返：職務加給 1,000 存檔成功、讀回 1000、別人沒有這個鍵', [s2.ok, g2.master.map((x) => ('job_allow' in x) ? x.job_allow : '無')], [true, [1000, '無']]);
  Fn('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: J(g2.master) });
  chk('往返：再存一次值不變、欄位順序不變', [J(Fn('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })).master.map((x) => x.job_allow), cellsOf(w1.sh)[0]], [[1000, undefined], OLD_COLS.concat(['job_allow'])]);
  // ③Codex 第一輪擋項 3 重現：舊分頁（開頁時還沒有職務加給，物件沒有 job_allow 鍵）改同店另一位再整店存 → 甲的 1000 保留
  const stale = J(g1.master).map((x) => { const o = Object.assign({}, x); delete o.job_allow; return o; }); stale[1].base = 1;
  chk('擋項3 舊分頁送來的物件確實沒有 job_allow 鍵', stale.every((x) => !('job_allow' in x)), true);
  Fn('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: stale });
  const g3 = J(Fn('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' }));
  chk('擋項3 舊分頁整店存檔：甲的職務加給 1000 保留、乙改的底薪有存', [g3.master[0].job_allow, g3.master[1].base], [1000, 1]);
  const clr = J(g3.master); clr[0].job_allow = '';
  Fn('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: clr });
  chk('擋項3 有鍵且空字串＝明確清空', 'job_allow' in J(Fn('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })).master[0], false);
  // 別店同工號不會被拿來補（照同工號＋同店對）
  const ss4 = createSpreadsheet({ defaultMaxCols: 30 });
  ss4.seed('payroll_master', [OLD_COLS.concat(['job_allow'])].concat([seedRows[0].concat([700])]).concat([seedRows[0].map((v, i) => (i === 21 ? 'MZTGF' : v)).concat([900])]));
  const F4 = mk(NEW_GS, ss4);
  const g4 = J(F4('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })).master.map((x) => { const o = Object.assign({}, x); delete o.job_allow; return o; });
  F4('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: g4 });
  chk('擋項3 同工號兩家店：沒帶鍵時各自保留自己店的值（700／900）', [J(F4('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })).master[0].job_allow, J(F4('handlePayrollMasterGet')({ admin_key: 'k', store: 'MZTGF' })).master[0].job_allow], [700, 900]);
  // ④Codex 第一輪擋項 2 重現：舊主檔 AB1:AB3 已有 remark／keep-a／keep-b → 存檔後那三格不變，職務加給放到 AC
  const mkAB = (extra, asText) => { const ss = createSpreadsheet({ defaultMaxCols: 28 }); const sh = ss.seed('payroll_master', [OLD_COLS.concat(extra[0])].concat(seedRows.map((r, i) => r.concat(extra[i + 1]))), asText); return { ss, sh }; };
  const wab0 = mkAB(['remark', 'keep-a', 'keep-b']), wab1 = mkAB(['remark', 'keep-a', 'keep-b']);
  const Fab0 = mk(baseGs, wab0.ss), Fab1 = mk(NEW_GS, wab1.ss);
  const gab0 = J(Fab0('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })), gab1 = J(Fab1('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' }));
  Fab0('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: J(gab0.master) }); Fab1('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: J(gab1.master) });
  chk('擋項2 AB 欄有東西：原樣存檔後 AB1:AB3 不變（改版前也不變）', [cellsOf(wab0.sh).map((r) => r[27]), cellsOf(wab1.sh).map((r) => r[27])], [['remark', 'keep-a', 'keep-b'], ['remark', 'keep-a', 'keep-b']]);
  chk('擋項2 職務加給放到 AC（表頭最後一個非空欄之後的第一個全空欄）、前 28 欄跟改版前逐格相同', [cellsOf(wab1.sh).map((r) => r[28]), JSON.stringify(cellsOf(wab1.sh).map((r) => r.slice(0, 28))) === JSON.stringify(cellsOf(wab0.sh))], [['job_allow', '', ''], true]);
  chk('擋項2 存後再讀：回應跟改版前逐位元組相同', JSON.stringify(J(Fab1('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' }))) === JSON.stringify(J(Fab0('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' }))), true);
  const mab = J(Fab1('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })).master; mab[1].job_allow = 300;
  Fab1('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: mab });
  chk('擋項2 填值再存：AB 仍不變、AC 有值、讀回 300', [cellsOf(wab1.sh).map((r) => r[27]), cellsOf(wab1.sh).map((r) => r[28]), J(Fab1('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })).master[1].job_allow], [['remark', 'keep-a', 'keep-b'], ['job_allow', '', 300], 300]);
  // 隔著別人的欄時是兩次寫入（主區塊＋職務那欄）：職務那欄寫失敗 → 主區塊也倒回，整張回到寫入前、呼叫端收到錯誤
  {
    const wf = mkAB(['remark', 'keep-a', 'keep-b'], true); const Ff = mk(NEW_GS, wf.ss);   // 到職日是文字格（正式表早就鎖文字；還原寫回日期物件的型別問題是既有的還原機制，不在這次範圍）
    const gf = J(Ff('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })).master; gf[0].base = 31111; gf[1].job_allow = 40;
    const before = JSON.stringify(cellsOf(wf.sh));
    const og = wf.sh.getRange.bind(wf.sh); let armed = true;
    wf.sh.getRange = function (r, c, nr, ncc) { const rg = og(r, c, nr, ncc); if (c === 29 && armed) { const sv = rg.setValues.bind(rg); rg.setValues = function (v) { if (armed) { armed = false; throw new Error('模擬寫入失敗'); } return sv(v); }; } return rg; };
    let threw = false; try { Ff('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: gf }); } catch (e) { threw = /模擬寫入失敗/.test(String(e.message)); }
    wf.sh.getRange = og;
    chk('擋項2 隔欄寫入：職務那欄寫失敗 → 呼叫端收到錯誤、整張（含主區塊、AB）回到寫入前、多開的那欄是空的', [threw, JSON.stringify(cellsOf(wf.sh).map((r) => r.slice(0, 28))) === before, cellsOf(wf.sh).every((r) => r[28] === '' || r[28] === undefined)], [true, true, true]);   // 格線可能多加了一欄（空的）
  }
  // AB 表頭空白但資料列有值 → 那欄不能用，放 AC
  const wh = mkAB(['', '', 'x']); const Fh = mk(NEW_GS, wh.ss);
  const gh = J(Fh('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })).master; gh[0].job_allow = 50;
  Fh('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: gh });
  chk('擋項2 AB 表頭空白、AB3 有值 → AB 不動、職務放 AC', [cellsOf(wh.sh).map((r) => r[27]), cellsOf(wh.sh).map((r) => r[28])], [['', '', 'x'], ['job_allow', 50, '']]);
  // 表頭已經有 job_allow（在 AD）→ 照名字用那欄
  const wd = (() => { const ss = createSpreadsheet({ defaultMaxCols: 30 }); const sh = ss.seed('payroll_master', [OLD_COLS.concat(['remark', 'memo2', 'job_allow'])].concat(seedRows.map((r, i) => r.concat(['a' + i, 'b' + i, i ? '' : 800])))); return { ss, sh }; })();
  const Fd = mk(NEW_GS, wd.ss);
  const gd = J(Fd('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })).master;
  chk('擋項2 表頭已有 job_allow（AD）：讀回 800', gd[0].job_allow, 800);
  gd[1].job_allow = 60; Fd('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: gd });
  chk('擋項2 表頭已有 job_allow：照名字寫回 AD、AB／AC 不變、沒有多開欄', [cellsOf(wd.sh).map((r) => r.slice(27)), wd.sh.getMaxColumns()], [[['remark', 'memo2', 'job_allow'], ['a0', 'b0', 800], ['a1', 'b1', 60]], 30]);
  // 從名冊建立同仁（payAppend）：這批沒填職務加給 → 不碰後加欄（AB 仍是別人的）
  const wap = mkAB(['remark', 'keep-a', 'keep-b']); const Fap = mk(NEW_GS, wap.ss);
  Fap('(function(){ payAppend("master", [{ emp_id: "A03", name: "丙君", store: "SSLGF", active: "true" }]); })')();
  chk('擋項2 payAppend 沒填職務：AB 欄不動、第 4 列 AB 空白、沒開新欄', [cellsOf(wap.sh).map((r) => r[27]), wap.sh.getMaxColumns()], [['remark', 'keep-a', 'keep-b', ''], 28]);
  Fap('(function(){ payAppend("master", [{ emp_id: "A04", name: "丁君", store: "SSLGF", active: "true", job_allow: 70 }]); })')();
  chk('擋項2 payAppend 有填職務：放 AC（表頭補 job_allow）、AB 不動', [cellsOf(wap.sh).map((r) => r[27]), cellsOf(wap.sh).map((r) => r[28])], [['remark', 'keep-a', 'keep-b', '', ''], ['job_allow', '', '', '', 70]]);
  // ⑤新分頁（格線只有預設 26 欄）也建得起來
  const ss3 = createSpreadsheet({});
  const F3 = mk(NEW_GS, ss3);
  F3('handlePayrollMasterSet')({ admin_key: 'k', store: 'SSLGF', master: [{ emp_id: 'B01', name: '丙君', is_full_time: 'true', base: 30000, job_allow: 500, store: 'SSLGF' }] });
  chk('新分頁（預設 26 欄）存主檔：加到 28 欄、讀回 500', [ss3.getSheetByName('payroll_master').getMaxColumns(), J(F3('handlePayrollMasterGet')({ admin_key: 'k', store: 'SSLGF' })).master[0].job_allow], [28, 500]);
}

/* ═════ 3. 既有回歸夾具：engine-diff（2160 組 × 新舊引擎逐項對拆，--strict）═════ */
console.log('\n══ 3) engine-diff 基準 vs 本版（不變式①，主檔沒有 job_allow）══');
{
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'jobsallow-'));
  const bp = path.join(tmp, 'base.gs'); fs.writeFileSync(bp, baseGs);
  let out = '', code = 0;
  try { out = execFileSync('node', [path.join(__dirname, 'engine-diff.js'), bp, path.join(ROOT, 'apps-script', 'Payroll.gs'), '--strict'], { encoding: 'utf8' }); }
  catch (e) { code = e.status; out = String(e.stdout || ''); }
  fs.rmSync(tmp, { recursive: true, force: true });
  const last = out.trim().split('\n').slice(-3).join(' ｜ ');
  chk('engine-diff --strict 結束碼 0（' + last.slice(0, 160) + '）', code, 0);
}

/* ═════ 4. 隨機整條鏈（handlePayrollCalc：打卡→班表→payCollect→payCalcOne→run／item），不變式①② ═════ */
console.log('\n══ 4) 隨機整條鏈 ══');
const T = fs.readFileSync(path.join(__dirname, 'election-day-emp.test.js'), 'utf8');
const cut = T.indexOf('const BASE_REF');
const mod = { exports: {} };
new Function('require', 'module', '__dirname', T.slice(0, cut).replace("'use strict';", '') + '\nmodule.exports = { world, W, H, R, E, DAYS };')(require, mod, __dirname);
const { world, W, R, E, DAYS } = mod.exports;
const Hc = mod.exports.H;
const mkWorld = (gs) => {
  const w = world({ only: [], elec: [], gs });
  w.DB.store.push({ code: 'SSLHQ', name: '支援店', clock_ss_id: 'ck-hq', active: 'true', support_group: 'sxl' });
  w.F('(function(){ payXsupData_ = function(withDays){ return { xmap: payRead("xmap"), stores: payRead("store"), master: payRead("master"), approvedMap: function(c){ return globalThis.__AP[c] || {}; }, events: function(){ return []; }, tsDate: function(s){ return String(s).slice(0,10); }, today: "2026-12-01", days: !!withDays }; }; })')();
  return w;
};
const WO = mkWorld(baseGs), WN = mkWorld(NEW_GS);
// 前端損益分類（payroll.html costTotals → costStable），改版前／本版各一份
const front = (html) => {
  const ai = html.indexOf('const COST_REDUCE_EXTRA='), bi = html.indexOf('function renderCost(){');
  const sb = { console }; vm.createContext(sb);
  vm.runInContext('const n=v=>{const x=parseFloat(v);return isNaN(x)?0:x};const r2=v=>Math.round(v*100)/100;const ym=()=>"2026-11";const esc=v=>String(v);const nf=v=>String(v);' + html.slice(ai, bi), sb);
  return (results, master, cfg) => { vm.runInContext('RESULTS=' + JSON.stringify(results) + ';MASTER=' + JSON.stringify(master) + ';ATT={};CFG=' + JSON.stringify(cfg) + ';STATUS="draft";COST_SNAP=null;', sb); return J(vm.runInContext('costStable(costTotals())', sb)); };
};
const FRO = front(baseHtml), FRN = front(NEW_HTML);

const NW = parseInt(process.env.JOB_N || '600', 10);
let seed = parseInt(process.env.JOB_SEED || '20261202', 10) >>> 0;
const rnd = () => { seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; seed ^= seed >>> 13; return (seed >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const chance = (p) => rnd() < p;
const D30 = DAYS(30), D28 = DAYS(28);
const PER = (h) => h >= 10 ? '10:00-21:00' : h >= 8 ? '10:00-19:00' : h >= 6 ? '10:00-16:00' : '10:00-14:00';
const AP = (h) => ({ approved_hours: h, status_text: '正常', periods: PER(h), manager_name: '主管' });

function scenario() {
  const master = [], rows = [], approved = [], requests = [], leave = [], input = [], xmap = [], apHQ = {};
  const holDates = pick(['', '', '2026-11-10', E]);
  for (let i = 0; i < 8; i++) {
    const emp = 'E' + (i + 1), name = '人' + i + '君', ft = chance(0.7);
    const hire = ft ? pick(['2020-01-01', '2020-01-01', '2024-12-01', '2023-12-01', '2026-11-12', '2026-11-30', '2026-11-03']) : pick(['2026-10-01', '2025-03-01', '2026-11-16']);
    const dep = chance(0.1);
    master.push({ emp_id: emp, name, store: 'SSLGF', is_full_time: ft ? 'true' : 'false',
      base: ft ? pick([28000, 30000, 33000, 34000, 36500]) : 0, skill_allow: chance(0.5) ? pick([500, 1000, 1500, 2000, 3000, 1333.33, 777.7]) : (ft ? 0 : pick([0, 0, 300])),
      night_allow: pick([0, 0, 1000, 3000]), mgr_allow: ft ? pick([0, 0, 2000, 5000]) : 0, editor_allow: pick([0, 0, 250]), attend_cap: ft ? pick([0, 2000, 3000]) : 0,
      ot_rate: 0, wage: ft ? 0 : pick([200, 210, 250]), labor_ins: pick([0, 700]), health_ins: pick([0, 500]), group_ins: 0, pension: 0, dormitory: pick([0, 0, 1500]),
      hire_date: hire, leave_date: dep ? pick(['2026-11-20', '2026-11-29']) : '', meal_allow: 0, active: 'true', yearend_months: pick(['', '', 1, 2]) });
    const cells = D28.map((d) => d === E ? pick([W, W, W, Hc, R, null]) : pick([W, W, W, W, Hc, Hc, R]));
    rows.push({ emp_id: emp, name, cells });
    const onlySup = chance(0.1);
    D28.forEach((d, k) => {
      if (d < hire) return;
      const c = cells[k]; if (!c) return;
      if (c.t === 'W' && chance(0.08)) { leave.push({ '日期': d, '姓名': name, '假別': pick(['事假', '病假', '特休', '事假']), '時數': pick([4, 8]) }); return; }
      let h = d === E ? (onlySup ? 0 : pick([0, 4, 8, 8, 10, 12])) : (c.t === 'W' ? pick([0, 8, 8, 8, 10]) : (chance(0.15) ? pick([4, 8]) : 0));
      if (h > 0) approved.push({ date: d, emp_id: emp, name, approved_hours: h, periods: PER(h), entered_at: d + 'T22:00:00+08:00', manager_name: '主管',
        status_text: pick(['正常', '正常', '正常', '正常', '遲到7分', '遲到5分、早退3分', '早退12分']) });
      const otNeed = c.t === 'W' ? Math.max(0, h - 8) : h;
      if (otNeed > 0 && chance(0.8)) requests.push({ id: 'R' + i + k, kind: 'ot', status: 'approved', date: d, name, emp_id: emp, hours: otNeed, created_at: d + 'T08:00:00+08:00' });
    });
    if (ft && chance(0.15)) { const d = pick(['2026-11-12', '2026-11-20']); const h = pick([2, 4]);
      leave.push({ '日期': d, '姓名': name, '假別': '補休', '時數': h });
      requests.push({ id: 'C' + i, kind: 'leave', leave_type: '補休', status: 'approved', date: d, name, emp_id: emp, hours: h, created_at: d + 'T08:00:00+08:00' }); }
    if (onlySup || chance(0.25)) {
      xmap.push({ emp_no: String(i + 1), pay_store: 'SSLGF', acct_store: 'SSLGF', emp_id: emp, state: 'confirmed', not_support: 'false', synced_at: '2026-11-05' },
                { emp_no: String(i + 1), pay_store: 'SSLGF', acct_store: 'SSLHQ', emp_id: 'H' + (i + 1), state: 'confirmed', not_support: 'false', synced_at: '2026-11-05' });
      if (onlySup || chance(0.6)) (apHQ[E] = apHQ[E] || {})['H' + (i + 1)] = AP(pick([4, 8]));
      if (chance(0.4)) (apHQ['2026-11-10'] = apHQ['2026-11-10'] || {})['H' + (i + 1)] = AP(pick([4, 8]));
    }
    const man = pick(['none', 'none', 'none', 'none', 'hol', 'hours', 'sup']);
    if (man !== 'none') {
      const own = approved.filter((a) => a.emp_id === emp).reduce((t, a) => t + a.approved_hours, 0);
      const row = { ym: '2026-11', emp_id: emp, store: 'SSLGF', hours: own, extra_ot: 0, deduct_days: 0, support: '', hours_manual: '' };
      if (man === 'hol') row.holiday_h = pick([4, 8]);
      if (man === 'hours') row.hours = Math.max(0, own - pick([4, 8, 16]));
      if (man === 'sup') { row.hours_manual = '0'; row.support = JSON.stringify([{ code: 'SSLHQ', store: '支援店', hours: pick([4, 8]), rate: ft ? 150 : 200, keep: true }]); }
      input.push(row);
    }
  }
  const elec = master.filter(() => chance(0.5)).map((m) => ({ ym: '2026-11', date: E, store: 'SSLGF', emp_id: m.emp_id, name: '', note: '', updated_at: '' }));
  return { master, rows, approved, requests, leave, input, xmap, apHQ, holDates, elec };
}
function runCalc(w, sc, master) {
  w.DB.master = J(master); w.DB.input = J(sc.input); w.DB.xmap = J(sc.xmap); w.DB.hol_emp = J(sc.elec);
  w.DB.holiday = [{ ym: '2026-11', store: '', red_days: 9, dates: sc.holDates }];
  w.DB.run = []; w.DB.item = [];
  w.sb.__C = { roster: master.map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: J(sc.approved), events: [], leave: J(sc.leave), requests: J(sc.requests) };
  w.sb.__AP = { SSLHQ: J(sc.apHQ) };
  w.sb.__PUB = { '|T01': { start: '2026-11-01', shifts: [{ id: 'A', name: 'A班', start: '10:00', end: '19:00', break_min: 60 }], rows: sc.rows },
                 '|T02': { start: '2026-11-29', shifts: [], rows: sc.rows.map((r) => ({ emp_id: r.emp_id, name: r.name, cells: Array(28).fill(Hc) })) } };
  const res = J(w.F('handlePayrollCalc')({ admin_key: 'x', ym: '2026-11', store: 'SSLGF' }));
  const cfg = J(w.F('payConfig')('SSLGF'));
  return { res, run: J(w.DB.run), item: J(w.DB.item), cfg, pnl: res.ok ? J(w.F('pnlEstimateClassify_')(res.results, J(master), {}, cfg, '2026-11')) : null };
}
// 不變式②：A（職能 s、職務 X）的薪資單把職務那行併回職能（職能 0 時改名成職能），應等於 B（職能 s＋X、職務 0）
function mergeJob(earn) {
  const out = J(earn), j = out.findIndex((x) => x.item_key === 'job_allow');
  if (j < 0) return out;
  const job = out[j], s = out.findIndex((x) => x.item_key === 'skill_allow');
  if (s >= 0) { out[s].amount = out[s].amount + job.amount; out.splice(j, 1); }
  else { job.item_key = 'skill_allow'; job.item_label = '職能津貼'; }
  return out;
}
const lineAmt = (r, k) => { const x = r.earn.find((i) => i.item_key === k); return x ? x.amount : 0; };

const st = { worlds: 0, people: 0, inv1: 0, inv1bad: 0, inv2: 0, inv2bad: 0, skillSame: 0, calcFail: 0, cov: {} };
const cov = (k) => { st.cov[k] = (st.cov[k] || 0) + 1; };
const bad1 = [], bad2 = [];
for (let it = 0; it < NW; it++) {
  const sc = scenario(); st.worlds++;
  // ── 不變式①：主檔沒有 job_allow／0／空白，三種輪流 ──
  const kind = it % 3, m1 = J(sc.master).map((m) => { if (kind === 1) m.job_allow = 0; else if (kind === 2) m.job_allow = ''; return m; });
  const o = runCalc(WO, sc, sc.master), n1 = runCalc(WN, sc, m1);
  if (!o.res.ok || !n1.res.ok) { st.calcFail++; bad1.push(['calc失敗', it, o.res.error, n1.res.error]); continue; }
  st.inv1++;
  const same1 = JSON.stringify(o.res) === JSON.stringify(n1.res) && JSON.stringify(o.run) === JSON.stringify(n1.run) && JSON.stringify(o.item) === JSON.stringify(n1.item)
    && JSON.stringify(o.pnl) === JSON.stringify(n1.pnl)
    && JSON.stringify(FRO(o.res.results, sc.master, o.cfg)) === JSON.stringify(FRN(n1.res.results, m1, n1.cfg));
  if (!same1) { st.inv1bad++; if (bad1.length < 3) bad1.push([it, kind]); }
  // ── 不變式②：每人隨機 X（全員都給，含計時、職能 0 的人）──
  const XS = sc.master.map(() => pick([100, 500, 1000, 2000, 777.7, 1333, 2500.5]));
  const mA = J(sc.master).map((m, i) => Object.assign(m, { job_allow: XS[i] }));
  const mB = J(sc.master).map((m, i) => Object.assign(m, { skill_allow: (Math.round(m.skill_allow * 100) + Math.round(XS[i] * 100)) / 100, job_allow: 0 }));   // 對照組＝以分為單位的整數相加（獨立的十進位合計）
  const a = runCalc(WN, sc, mA), b = runCalc(WN, sc, mB);
  if (!a.res.ok || !b.res.ok) { st.calcFail++; bad2.push(['calc失敗', it, a.res.error, b.res.error]); continue; }
  st.inv2++;
  const byN = {}; n1.res.results.forEach((r) => { byN[r.emp_id] = r; });
  let ok2 = a.res.results.length === b.res.results.length;
  a.res.results.forEach((ra, i) => {
    const rb = b.res.results[i], r0 = byN[ra.emp_id]; st.people++;
    const ea = Object.assign({}, ra, { earn: mergeJob(ra.earn) });
    if (JSON.stringify(ea) !== JSON.stringify(rb)) { ok2 = false; if (bad2.length < 3) bad2.push([it, ra.emp_id, 'result']); }
    // 職能那一行不變（跟職務 0 的本版同一人比）
    if (lineAmt(ra, 'skill_allow') === lineAmt(r0, 'skill_allow')) st.skillSame++; else { ok2 = false; if (bad2.length < 3) bad2.push([it, ra.emp_id, 'skill']); }
    if (ra.earn.some((x) => x.item_key === 'job_allow')) cov('有職務加給行');
    if (ra.is_full_time && ra.ratio > 0 && ra.ratio < 1) cov('正職在職比例<1');
    [].concat(ra.earn, ra.ded).forEach((x) => {
      const k = x.item_key;
      if (/_leave$/.test(k)) cov('請假扣款'); if (k === 'personal_leave') cov('事假');
      if (k === 'late_deduct') cov('遲到'); if (k === 'early_deduct') cov('早退');
      if (/^ot_/.test(k) && k !== 'ot_rest' && k !== 'ot_rdo' && k !== 'ot_hol') cov('平日加班'); if (k === 'ot_rest') cov('休息日');
      if (k === 'ot_rdo' || k === 'ot_rdo_h') cov('例假'); if (k === 'ot_hol' || k === 'holiday_double') cov('國定假日');
      if (String(x.item_label).indexOf('選舉日出勤') === 0) cov('選舉日'); if (k === 'annual_payout') cov('特休折算');
      if (k === 'cross_store') cov('跨店支援（計時）');
    });
    if (ra.support_hours > 0) cov('跨店支援');
  });
  // run 分頁逐列相同；item 分頁把職務併回職能後相同；損益（後端、前端）逐鍵相同
  const mergeItems = (items) => { const out = []; const by = {}; items.forEach((x) => { if (x.item_key === 'job_allow' || x.item_key === 'skill_allow') { const k = x.emp_id; if (!by[k]) { by[k] = Object.assign({}, x, { item_key: 'skill_allow', item_label: '職能津貼', amount: 0 }); out.push(by[k]); } by[k].amount += x.amount; } else out.push(x); }); return out; };
  if (JSON.stringify(a.run) !== JSON.stringify(b.run)) { ok2 = false; bad2.push([it, 'run']); }
  if (JSON.stringify(mergeItems(a.item)) !== JSON.stringify(mergeItems(b.item))) { ok2 = false; bad2.push([it, 'item']); }
  if (JSON.stringify(a.pnl) !== JSON.stringify(b.pnl)) { ok2 = false; bad2.push([it, 'pnl', a.pnl && a.pnl.allow_ft, b.pnl && b.pnl.allow_ft]); }
  if (JSON.stringify(FRN(a.res.results, mA, a.cfg)) !== JSON.stringify(FRN(b.res.results, mB, b.cfg))) { ok2 = false; bad2.push([it, 'front']); }
  if (!ok2) st.inv2bad++;
}
chk('不變式① ' + st.inv1 + ' 個世界（' + st.inv1 * 8 + ' 人次；主檔沒有欄／0／空白輪流）：計算回應、run、item、後端損益、前端損益分類跟基準 ' + BASE + ' 逐位元組相同（不同 ' + st.inv1bad + '）' + (bad1.length ? ' 例：' + JSON.stringify(bad1) : ''),
  [st.inv1bad, st.calcFail, st.inv1 === NW], [0, 0, true]);
chk('不變式② ' + st.inv2 + ' 個世界、' + st.people + ' 人次：職務 X vs 職能多 X 的應收、扣款、實付、每一項、run、item、後端／前端損益全同（不同 ' + st.inv2bad + '）' + (bad2.length ? ' 例：' + JSON.stringify(bad2) : ''),
  [st.inv2bad, st.people >= 1000], [0, true]);
chk('不變式② 職能那一行跟職務 0 時相同', st.skillSame, st.people);
/* ═════ 5. 十進位安全加法（Codex 第一輪擋項 4）：職能＋職務在十進位剛好落在 .5 時，不能因為浮點變成 .4999… 少 1 元 ═════ */
console.log('\n══ 5) 十進位安全加法 ══');
{
  const run1 = (e, ym, att) => J(S.call('payCalcOne', H.ftEmp(e), ym, H.baseAtt(att), cfgL, 9));
  const E0 = { base: 30000, night_allow: 0, mgr_allow: 0, editor_allow: 0, attend_cap: 0 };
  const a = run1(Object.assign({}, E0, { skill_allow: 1024.07, job_allow: -1022.57 }), '2026-10', { hours: 176 });
  const b = run1(Object.assign({}, E0, { skill_allow: 1.5, job_allow: 0 }), '2026-10', { hours: 176 });
  chk('擋項4 重現：職能 1,024.07＋職務 −1,022.57（十進位 1.50）＝職能直接填 1.50：應收、實付都 30,002', [a.gross, a.net, b.gross, b.net], [30002, 30002, 30002, 30002]);
  chk('擋項4 重現：拆列＝職能 1,024、職務 −1,022（合計 2＝1.50 取整）', [a.earn.find((x) => x.item_key === 'skill_allow').amount, a.earn.find((x) => x.item_key === 'job_allow').amount], [1024, -1022]);
  // 隨機：金額以「分」為單位的整數產生（含負數、剛好 .50、職能 0），對照組的職能＝(分＋分)/100（獨立的十進位合計，不經過程式的加法）；
  // 月份／到離職／請假／遲到／特休折算隨機，比整份結果（職務那行併回職能後）
  let seed5 = 20261203, n5 = 0, bad5 = 0, half5 = 0, neg5 = 0, prorate5 = 0; const ex5 = [];
  const r5 = () => { seed5 = (Math.imul(seed5 ^ (seed5 >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; seed5 ^= seed5 >>> 13; return (seed5 >>> 0) / 4294967296; };
  const p5 = (xs) => xs[Math.floor(r5() * xs.length)];
  // 先抽合計（常常剛好 .50、可正可負），再抽職能（0、任意分、負數），職務＝合計−職能：兩個任意小數加起來剛好在取整門檻上（Codex 的例子就是這種）
  const pickTotal = () => { const k = p5(['half', 'half', 'any', 'int']), sg = r5() < 0.3 ? -1 : 1;
    if (k === 'half') return sg * (Math.round(r5() * 3000) * 100 + 50); if (k === 'int') return sg * Math.round(r5() * 3000) * 100; return Math.round(r5() * 400000) - 100000; };
  const pickSkill = () => { const k = p5(['zero', 'any', 'any', 'neg']); if (k === 'zero') return 0; return Math.round(r5() * 300000) * (k === 'neg' ? -1 : 1); };
  for (let i = 0; i < 4000; i++) {
    const T = pickTotal(), cs = pickSkill(); let cj = T - cs; if (!cj) cj = 1;   // 職務一定不是 0
    const ym = p5(['2026-09', '2026-10', '2026-11']);
    const hire = p5(['2020-01-01', '2020-01-01', ym + '-12', ym + '-30', ym + '-03']);
    const leave = p5(['', '', '', ym + '-20']);
    const ft = p5([true, true, true, false]);
    const e = Object.assign({}, E0, { base: ft ? p5([28000, 30000, 33000]) : 0, wage: ft ? 0 : 200, is_full_time: ft ? 'true' : 'false', attend_cap: ft ? p5([0, 3000]) : 0,
      hire_date: hire, leave_date: leave, night_allow: p5([0, 1000]) });
    const att = { hours: p5([0, 80, 176]), late_min: p5([0, 0, 7]), early_min: p5([0, 0, 3]), personal_h: 0, leaves: {} };
    const lv = p5([0, 0, 4, 8]); if (lv) { att.personal_h = lv; att.leaves = { personal: lv }; }
    if (ft && p5([0, 0, 1])) att.annual = { payout_ym: ym, payout_h: p5([4, 8]), left_h: 8 };
    const A = run1(Object.assign({}, e, { skill_allow: cs / 100, job_allow: cj / 100 }), ym, att);
    const B = run1(Object.assign({}, e, { skill_allow: (cs + cj) / 100, job_allow: 0 }), ym, att);
    n5++; if ((cs + cj) % 100 === 50 || (cs + cj) % 100 === -50) half5++; if (cs < 0 || cj < 0) neg5++; if (ft && A.ratio > 0 && A.ratio < 1) prorate5++;
    const Am = Object.assign({}, A, { earn: mergeJob(A.earn) });
    if (JSON.stringify(Am) !== JSON.stringify(B)) { bad5++; if (ex5.length < 3) ex5.push([cs, cj, ym, hire, A.gross, B.gross]); }
  }
  chk('擋項4 隨機 ' + n5 + ' 組（.50 結尾 ' + half5 + '、含負數 ' + neg5 + '、正職折算 ' + prorate5 + '）：職務 X＝職能多 X（對照組用以分為單位的整數合計）整份結果全同（不同 ' + bad5 + '）' + (ex5.length ? ' 例：' + JSON.stringify(ex5) : ''),
    [bad5, half5 > 300, neg5 > 300, prorate5 > 300], [0, true, true, true]);
}

/* ═════ 6. 鎖月過期判斷看職能／職務明細（Codex 第一輪擋項 5）═════ */
console.log('\n══ 6) 鎖月過期判斷 ══');
{
  const sc = scenario();
  const m0 = J(sc.master).map((m) => Object.assign(m, { is_full_time: 'true', base: 30000, skill_allow: 2000, job_allow: 0, hire_date: '2020-01-01', leave_date: '' }));
  runCalc(WN, sc, m0);   // 算草稿：DB.run／DB.item 寫好
  const stale = () => J(WN.F('payLockStale_')({ admin_key: 'x' }, '2026-11', 'SSLGF'));
  chk('擋項5 對照組：主檔沒改 → 不過期', stale().list.length, 0);
  WN.DB.master = J(m0).map((m, i) => (i === 0 ? Object.assign(m, { skill_allow: 1000, job_allow: 1000 }) : m));
  const s1 = stale();
  const r0 = s1.list.find((x) => x.name === m0[0].name) || {};
  chk('擋項5 重現：職能 2,000 → 職能 1,000＋職務 1,000（實付相同）→ 這位列進過期名單（allow）、其他人不列', [s1.list.length, r0.allow === true, r0.old_net === r0.new_net], [1, true, true]);
  WN.DB.master = J(m0).map((m, i) => (i === 0 ? Object.assign(m, { skill_allow: 1000, night_allow: m.night_allow + 1000 }) : m));
  chk('擋項5 職能 2,000 → 職能 1,000＋夜間多 1,000（合計相同）也算過期', stale().list.length, 1);
  WN.DB.master = J(m0);
  const keep = WN.DB.item; WN.DB.item = keep.filter((x) => x.emp_id !== m0[0].emp_id);
  WN.DB.master = J(m0).map((m, i) => (i === 0 ? Object.assign(m, { skill_allow: 1000, job_allow: 1000 }) : m));
  chk('擋項5 草稿這個人沒有任何明細列（舊資料）＝不比', stale().list.filter((x) => x.allow).length, 0);
  WN.DB.item = keep;
  // 鎖月訊息
  const msg = WN.F('(function(l){ return l.map(function (x) { return x.name + "：" + (x.money ? "實付 " + x.old_net + " → " + x.new_net : x.allow ? "職能津貼／職務加給明細不同" : "加班單或補休檢查結果不同"); }); })');
  chk('擋項5 鎖月擋下的說明：職能津貼／職務加給明細不同', /職能津貼／職務加給明細不同/.test(fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8')) && msg([{ name: 'x', allow: true }])[0], 'x：職能津貼／職務加給明細不同');
}

const NEED = ['有職務加給行', '正職在職比例<1', '請假扣款', '事假', '遲到', '早退', '平日加班', '休息日', '例假', '國定假日', '選舉日', '特休折算', '跨店支援'];
console.log('  覆蓋：' + JSON.stringify(st.cov));
chk('隨機情境覆蓋到每一類（月中到職、請假、事假、遲到、早退、加班、休息日、例假、國定假日、選舉日、特休折算、跨店支援）', NEED.filter((k) => !st.cov[k]), []);

console.log(`\n${fail ? '❌' : '✅'} ${pass} 過、${fail} 失敗` + (fail ? '：' + fails.join('；') : ''));
process.exit(fail ? 1 : 0);
