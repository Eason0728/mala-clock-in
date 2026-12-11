/* 健保眷屬人數 health_dep（2026-12-07）
 *
 * 主管 2026-12-07 對七題的回覆原話：「1,照推薦 2,眷屬上限只能填三個人 3,從12月開始 4,要 5,不要 6,可以 7,不加」。
 *
 * 規則白話版：
 *   主檔「健保費」health_ins＝本人一口的整月金額（不乘在職比例，同改版前）。主檔多一欄「健保眷屬人數」health_dep（試算表 payroll_master 最後一欄）。
 *   健保扣款＝本人金額先四捨五入成整數 ×（1＋眷屬人數）。眷屬人數只收空白或 0、1、2、3（空白＝0）：
 *   4 以上、負數、小數、文字 → 存主檔整批不存（畫面先擋、後端 bad_dep 是最後防線），提示「眷屬最多 3 人」。
 *   任何月份都乘（2026-12-11 擋項③改；原本早於 2026-12 不看）。項目名稱仍是「健保費」，有眷屬時小字「N 口 × 單價」。
 *
 * 手算對照（本人 500，2026-12）：空白 500｜0 500｜1 人 1,000（2 口 × 500）｜2 人 1,500｜3 人 2,000（4 口 × 500）
 *   本人 443.4、3 人 → 443×4＝1,772（不是 round(1773.6)＝1,774）｜本人 443.5、1 人 → 444×2＝888
 *   2026-11 填 3 人 → 2,000（擋項③起；原本 500）｜計時 2 人 → 1,500｜12/16 到職正職 1 人 → 1,000（健保不折算）｜健保費空白填 2 人 → 不出列
 *
 * 不變式（擋項標準）：沒填眷屬（沒欄／空白／0）→ 跟改版前（HDEP_BASE，預設＝本分支與 origin/main 的分岔點）逐位元組相同：
 *   payCalcOne 整份結果、整條鏈（handlePayrollCalc 回應、run／item 分頁、後端與前端損益）、主檔讀寫回應與試算表格子。
 *   改版前那一版已含本功能（合併之後）就改用「本版拿掉健保眷屬人數」（helpers/strip-health-dep.js）；沒合併前另驗「本版拿掉＝分岔點逐字相同」。
 * 用法：node tests/health-dep.test.js（HDEP_N＝整條鏈隨機世界數，預設 150；HDEP_SEED；HDEP_BASE＝基準 commit）
 * 假人一律代號，沒有真實姓名、沒有真實薪資。 */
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
const BASE = process.env.HDEP_BASE || String(git(['merge-base', 'HEAD', 'origin/main']) || '').trim().slice(0, 7) || 'da92b22';
const gitGs = git(['show', BASE + ':apps-script/Payroll.gs']);
const gitHtml = git(['show', BASE + ':payroll.html']);
if (!gitGs || !gitHtml) { console.log('✗ 讀不到基準 ' + BASE + ' 的 Payroll.gs／payroll.html（不跳過，跳過會假綠燈）'); console.log('\n❌ 0 過、1 失敗'); process.exit(1); }
const NEW_GS = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const NEW_HTML = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
let STRIPPED = null, stripErr = '';
try { STRIPPED = require('./helpers/strip-health-dep')(NEW_GS); } catch (e) { stripErr = String(e.message || e); }
const MERGED = /health_dep/.test(gitGs);
if (MERGED && !STRIPPED) { console.log('✗ 基準已含健保眷屬人數、本版又拿不掉（' + stripErr + '）：沒有可比的基準'); console.log('\n❌ 0 過、1 失敗'); process.exit(1); }
const baseGs = MERGED ? STRIPPED : gitGs;
const baseHtml = MERGED ? NEW_HTML : gitHtml;
console.log('基準：' + BASE + (MERGED ? '（已含健保眷屬人數 → 改用本版拿掉健保眷屬人數）' : ''));
if (!MERGED) {
  const same = STRIPPED === gitGs;
  if (same) pass++; else { fail++; fails.push('strip'); }
  console.log((same ? '✓ ' : '✗ ') + '本版拿掉健保眷屬人數（strip-health-dep）後跟基準 ' + BASE + ' 的 Payroll.gs 逐字相同（改動只有那幾處；co_health、鎖月、手動明細都沒動）' + (stripErr ? '：' + stripErr : ''));
}

/* ═════ 1. 手算對照（payCalcOne 單人）═════ */
console.log('══ 1) 手算對照 ══');
const H = require('./helpers/payroll-vm');
const S = H.load();
const SB = H.load({ payrollSrc: baseGs });   // 基準引擎
const hl = (r) => r.ded.find((x) => x.item_key === 'health_ins') || null;
const calc = (e, ym, att, S0) => J((S0 || S).call('payCalcOne', e, ym, H.baseAtt(att || { hours: 176 }), H.cfg, 9));
const HL = (e, ym) => { const x = hl(calc(e, ym)); return x ? [x.item_label, x.qty, x.rate, x.amount] : null; };
const FT5 = (dep, over) => H.ftEmp(Object.assign({ health_ins: 500 }, dep === undefined ? {} : { health_dep: dep }, over || {}));
{
  chk('C1 本人 500、沒有眷屬欄 → 500，沒有小字', HL(FT5(undefined), '2026-12'), ['健保費', null, null, 500]);
  chk('C2 眷屬空白 → 500', HL(FT5(''), '2026-12'), ['健保費', null, null, 500]);
  chk('C3 眷屬 0 → 500', HL(FT5(0), '2026-12'), ['健保費', null, null, 500]);
  chk('C3b 眷屬「0」（字串）→ 500', HL(FT5('0'), '2026-12'), ['健保費', null, null, 500]);
  chk('C4 眷屬 1 人 → 1,000（2 口 × 500）', HL(FT5(1), '2026-12'), ['健保費', 2, 500, 1000]);
  chk('C5 眷屬 2 人 → 1,500（3 口 × 500）', HL(FT5(2), '2026-12'), ['健保費', 3, 500, 1500]);
  chk('C6 眷屬 3 人 → 2,000（4 口 × 500）', HL(FT5(3), '2026-12'), ['健保費', 4, 500, 2000]);
  chk('C7 本人 443.4、3 人 → 先取整 443 再 ×4＝1,772（不是 1,774）', HL(FT5(3, { health_ins: 443.4 }), '2026-12'), ['健保費', 4, 443, 1772]);
  chk('C8 本人 443.5、1 人 → 444 × 2＝888', HL(FT5(1, { health_ins: 443.5 }), '2026-12'), ['健保費', 2, 444, 888]);
  chk('C8b 本人「470」（字串）、1 人 → 940', HL(FT5('1', { health_ins: '470' }), '2026-12'), ['健保費', 2, 470, 940]);
  chk('C9 2026-11（早於起算月）填 3 人 → 2,000（4 口 × 500；擋項③：轉換後重算 11 月＝轉換前合計，不少扣）', HL(FT5(3), '2026-11'), ['健保費', 4, 500, 2000]);
  chk('C9b 2026-06 填 2 人 → 1,500（3 口 × 500，同上）', HL(FT5(2), '2026-06'), ['健保費', 3, 500, 1500]);
  chk('C10 2027-01 填 2 人 → 1,500', HL(FT5(2), '2027-01'), ['健保費', 3, 500, 1500]);
  chk('C11 計時同仁 2 人 → 1,500（計時一樣適用）', HL(H.ptEmp({ health_ins: 500, health_dep: 2 }), '2026-12'), ['健保費', 3, 500, 1500]);
  const mid = calc(FT5(1, { hire_date: '2026-12-16', labor_ins: 600 }), '2026-12', { hours: 88 });
  chk('C12 12/16 到職正職、1 人 → 1,000（健保不折算）；勞保照在職比例 16/30＝320', [hl(mid).amount, mid.ded.find((x) => x.item_key === 'labor_ins').amount], [1000, 320]);
  chk('C13 健保費空白、填 2 人 → 不出健保列', HL(FT5(2, { health_ins: '' }), '2026-12'), null);
  chk('C13b 健保費 0、填 3 人 → 不出健保列', HL(FT5(3, { health_ins: 0 }), '2026-12'), null);
  chk('C13c 健保費負數 −500、填 2 人 → 照改版前（−500、不乘）', HL(FT5(2, { health_ins: -500 }), '2026-12'), ['健保費', null, null, -500]);
  chk('C14 試算表被直接改成 5（存檔路徑擋不到）→ 照上限 4 口', HL(FT5('5'), '2026-12'), ['健保費', 4, 500, 2000]);
  chk('C14b 直接改成 −1／1.5／abc → 當 0', ['-1', 1.5, 'abc', -1].map((v) => HL(FT5(v), '2026-12')[3]), [500, 500, 500, 500]);
  chk('C14c 全形「２」→ 2 人', HL(FT5('２'), '2026-12'), ['健保費', 3, 500, 1500]);
  const r0 = calc(FT5(0), '2026-12'), r2 = calc(FT5(2), '2026-12');
  chk('C15 應收不變、扣款多 1,000、實付少 1,000；健保列位置不變', [r2.gross - r0.gross, r2.deduction - r0.deduction, r2.net - r0.net, r2.ded.map((x) => x.item_key).join() === r0.ded.map((x) => x.item_key).join()], [0, 1000, -1000, true]);
}

/* ═════ 2. 存主檔驗證（後端最後防線）═════ */
console.log('\n══ 2) 存主檔驗證 ══');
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
  vm.runInContext(`getSS = function () { return __SS; }; CONFIG.ADMIN_KEY = 'k'; nowTaipeiIso = function () { return '2026-12-07T09:00:00+08:00'; }; currentYmTaipei = function () { return '2026-12'; };`, sb);
  return (n) => vm.runInContext(n, sb);
};
const OLD27 = ['emp_id', 'name', 'is_full_time', 'wage', 'base', 'ot_rate', 'skill_allow', 'night_allow', 'mgr_allow', 'editor_allow', 'attend_cap', 'labor_ins', 'health_ins', 'group_ins',
  'pension', 'dormitory', 'hire_date', 'leave_date', 'active', 'updated_at', 'meal_allow', 'store', 'gap_rate', 'co_labor', 'co_health', 'co_pension', 'yearend_months'];
const seedRows = [['A01', '甲君', 'true', 0, 30000, 0, 2000, 0, 0, 0, 3000, 700, 500, 0, 1800, 0, '2020-01-01', '', 'true', '', 0, 'SSLGF', 0, 0, 0, 0, ''],
                  ['A02', '乙君', 'false', 200, 0, 0, 0, 0, 0, 0, 0, 0, 470, 0, 0, 0, '2026-10-01', '', 'true', '', 0, 'SSLGF', 0, 0, 0, 0, '']];
// withJob：正式試算表有沒有 job_allow 欄（有人填過職務加給才會有）——兩種都要測
const sheet = (withJob, extraCols, extraVals) => {
  const ss = createSpreadsheet({ defaultMaxCols: withJob ? 28 + (extraCols || []).length : 27 + (extraCols || []).length });
  const hdr = OLD27.concat(withJob ? ['job_allow'] : []).concat(extraCols || []);
  const rows = seedRows.map((r, i) => r.concat(withJob ? [i ? '' : 1000] : []).concat(extraVals ? extraVals[i] : []));
  const sh = ss.seed('payroll_master', [hdr].concat(rows));
  return { ss, sh };
};
const cellsOf = (sh) => sh.getRange(1, 1, sh.getLastRow(), sh.getMaxColumns()).getValues().map((r) => r.map((v) => (Object.prototype.toString.call(v) === '[object Date]') ? 'D' + v.getTime() : v));
const GET = (F, st) => J(F('handlePayrollMasterGet')({ admin_key: 'k', store: st || 'SSLGF' }));
const SET = (F, master, st) => J(F('handlePayrollMasterSet')({ admin_key: 'k', store: st || 'SSLGF', master: master }));
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
{
  const S2 = (rows) => { const r = J(rows); const bad = S.call('payMasterDepBad_', r); return [bad, r.map((x) => x.health_dep)]; };
  chk('V1 合格值：空白、0、「0」、3、「３」（全形）、「 2 」、null → 存成 \'\'／0～3', S2([{ emp_id: 'E1', health_dep: '' }, { emp_id: 'E2', health_dep: 0 }, { emp_id: 'E3', health_dep: '0' }, { emp_id: 'E4', health_dep: 3 },
    { emp_id: 'E5', health_dep: '３' }, { emp_id: 'E6', health_dep: ' 2 ' }, { emp_id: 'E7', health_dep: null }]), [[], ['', 0, 0, 3, 3, 2, '']]);
  const BADV = [4, '4', 5, '10', -1, '-1', 1.5, '1.5', '1.0', 'abc', '二', '+1', true, '3人', '  30'];
  chk('V2 不合格值逐一擋下：' + BADV.map((v) => JSON.stringify(v)).join(' '), BADV.map((v) => S.call('payMasterDepBad_', [{ emp_id: 'E9', health_dep: v }]).length), BADV.map(() => 1));
  chk('V3 一格不合整批不改（合格的那格也維持原字串）', S2([{ emp_id: 'E1', health_dep: '３' }, { emp_id: 'E2', health_dep: 4 }]), [['E2 健保眷屬人數'], ['３', 4]]);
  chk('V4 沒帶這個鍵＝不檢查', S.call('payMasterDepBad_', [{ emp_id: 'E1' }]), []);
  // 經 handlePayrollMasterSet（仿真試算表）：擋下時一格不動、回 bad_dep、訊息開頭「眷屬最多 3 人」
  ['4', -1, '1.5', 'abc'].forEach((v) => {
    const w = sheet(false); const F = mk(NEW_GS, w.ss);
    const before = JSON.stringify(cellsOf(w.sh));
    const m = J(GET(F).master); m[1].health_dep = v;
    const r = SET(F, m);
    chk('V5 存主檔填 ' + JSON.stringify(v) + ' → bad_dep、「眷屬最多 3 人」、只列「A02 健保眷屬人數」、試算表一格不動、格線仍 27 欄',
      [r.ok, r.error, /^眷屬最多 3 人/.test(r.message || ''), r.cells, JSON.stringify(cellsOf(w.sh)) === before, w.sh.getMaxColumns()], [false, 'bad_dep', true, ['A02 健保眷屬人數'], true, 27]);
  });
}

/* ═════ 3. 主檔讀寫往返（正式試算表有／沒有 job_allow 欄兩種）═════ */
console.log('\n══ 3) 主檔讀寫往返 ══');
[false, true].forEach((withJob) => {
  const tag = withJob ? '【有 job_allow 欄】' : '【沒有 job_allow 欄】';
  const nc0 = withJob ? 28 : 27;
  // 不變式①：沒填眷屬（不帶鍵／空白／0）→ 讀回、存檔回應、試算表逐格、再讀都跟改版前相同；不建欄
  const w0 = sheet(withJob), w1 = sheet(withJob);
  const Fo = mk(baseGs, w0.ss), Fn = mk(NEW_GS, w1.ss);
  const g0 = GET(Fo), g1 = GET(Fn);
  chk(tag + '讀：跟改版前相同', same(g1, g0), true);
  chk(tag + '存（沒帶眷屬鍵）：回應相同', SET(Fn, J(g1.master)), SET(Fo, J(g0.master)));
  chk(tag + '存後：試算表逐格相同、格線 ' + nc0 + ' 欄（不建欄）、再讀相同', [same(cellsOf(w1.sh), cellsOf(w0.sh)), w1.sh.getMaxColumns(), same(GET(Fn), GET(Fo))], [true, nc0, true]);
  const z1 = J(g1.master); z1[0].health_dep = 0; z1[1].health_dep = '';
  const z0 = J(g0.master);
  chk(tag + '眷屬填 0／空白 → 存檔回應、試算表、再讀都跟改版前（沒有這欄）相同', [same(SET(Fn, z1), SET(Fo, z0)), same(cellsOf(w1.sh), cellsOf(w0.sh)), w1.sh.getMaxColumns(), same(GET(Fn), GET(Fo))], [true, true, nc0, true]);
  const in0 = J(Fo('handlePayrollInputs')({ admin_key: 'k', store: 'SSLGF', ym: '2026-12' })), in1 = J(Fn('handlePayrollInputs')({ admin_key: 'k', store: 'SSLGF', ym: '2026-12' }));
  chk(tag + 'payroll_inputs 帶的主檔也相同', [in1.ok, same(in1.master, in0.master)], [true, true]);
  // 第一次填 2 → 建第 nc0+1 欄（表頭 health_dep）；0 的人讀回不帶鍵
  const m = J(GET(Fn).master); m[0].health_dep = '2';
  const s2 = SET(Fn, m), g2 = GET(Fn);
  chk(tag + '填 2：存檔成功、第 ' + (nc0 + 1) + ' 欄＝health_dep、讀回 2、乙沒有這個鍵', [s2.ok, cellsOf(w1.sh).map((r) => r[nc0]), g2.master.map((x) => ('health_dep' in x) ? x.health_dep : '無')], [true, ['health_dep', 2, ''], [2, '無']]);
  chk(tag + '填 2：前 ' + nc0 + ' 欄的表頭不變、job_allow 值不變', [cellsOf(w1.sh)[0].slice(0, nc0), withJob ? g2.master[0].job_allow : 'n/a'], [OLD27.concat(withJob ? ['job_allow'] : []), withJob ? 1000 : 'n/a']);
  // 舊畫面（沒帶 health_dep 鍵）整店存 → 甲的 2 保留；有鍵空字串＝清空；0 讀回不帶鍵
  const stale = J(g2.master).map((x) => { const o = Object.assign({}, x); delete o.health_dep; return o; }); stale[1].base = 1;
  SET(Fn, stale);
  const g3 = GET(Fn);
  chk(tag + '舊畫面整店存（沒帶鍵）：甲的 2 保留、乙改的底薪有存', [g3.master[0].health_dep, g3.master[1].base], [2, 1]);
  const clr = J(g3.master); clr[0].health_dep = 0;
  SET(Fn, clr);
  chk(tag + '改成 0 → 讀回不帶鍵（試算表那格是 0）', ['health_dep' in GET(Fn).master[0], cellsOf(w1.sh)[1][nc0]], [false, 0]);
});
{
  // 兩個後加欄同一次都要新建：job_allow 第 28 欄、health_dep 第 29 欄（不搶同一欄）
  const w = sheet(false); const F = mk(NEW_GS, w.ss);
  const m = J(GET(F).master); m[0].job_allow = 1200; m[1].health_dep = 3;
  const r = SET(F, m), g = GET(F);
  chk('兩欄同時新建：第 28 欄 job_allow、第 29 欄 health_dep，值各在各的欄', [r.ok, cellsOf(w.sh).map((x) => x[27]), cellsOf(w.sh).map((x) => x[28]), g.master[0].job_allow, g.master[1].health_dep], [true, ['job_allow', 1200, ''], ['health_dep', '', 3], 1200, 3]);
  // 先建了 health_dep（第 28 欄），之後才有人填職務加給 → job_allow 放第 29 欄；照名字讀寫，兩欄值不混
  const w2 = sheet(false); const F2 = mk(NEW_GS, w2.ss);
  const a = J(GET(F2).master); a[0].health_dep = 1; SET(F2, a);
  const b = J(GET(F2).master); b[1].job_allow = 800; const rb = SET(F2, b), gb = GET(F2);
  chk('先有 health_dep 後有 job_allow：第 28 欄 health_dep、第 29 欄 job_allow，讀回各自正確', [rb.ok, cellsOf(w2.sh)[0].slice(27), gb.master[0].health_dep, gb.master[1].job_allow, 'job_allow' in gb.master[0], 'health_dep' in gb.master[1]],
    [true, ['health_dep', 'job_allow'], 1, 800, false, false]);
  const c = J(gb.master); c[1].health_dep = '２'; SET(F2, c);
  chk('之後再存（兩欄都在）：照名字寫回、欄序不變', [cellsOf(w2.sh)[0].slice(27), GET(F2).master.map((x) => [x.health_dep, x.job_allow])], [['health_dep', 'job_allow'], [[1, undefined], [2, 800]]]);
  // 要新增的欄有別人的東西 → master_col_conflict、一格不動（訊息講健保眷屬人數）
  const w3 = sheet(false, ['', ], [['x'], ['']]); const F3 = mk(NEW_GS, w3.ss);
  const before3 = JSON.stringify(cellsOf(w3.sh));
  const d = J(GET(F3).master); d[0].health_dep = 1;
  const r3 = SET(F3, d);
  chk('要新增的 health_dep 欄（AB）已有東西 → master_col_conflict、訊息寫健保眷屬人數、一格不動', [r3.ok, r3.error, /健保眷屬人數欄位對不上/.test(r3.message || ''), JSON.stringify(cellsOf(w3.sh)) === before3], [false, 'master_col_conflict', true, true]);
  // 同店同工號兩列、沒帶鍵、其中一列有眷屬 → master_dup_emp（訊息寫健保眷屬人數），一格不動
  const ss5 = createSpreadsheet({ defaultMaxCols: 30 });
  const sh5 = ss5.seed('payroll_master', [OLD27.concat(['health_dep'])].concat([seedRows[0].concat([''])]).concat([seedRows[0].concat([2])]));
  const F5 = mk(NEW_GS, ss5);
  const before5 = JSON.stringify(cellsOf(sh5));
  const st5 = GET(F5).master.map((x) => { const o = Object.assign({}, x); delete o.health_dep; return o; });
  const r5 = SET(F5, st5);
  chk('同店同工號兩列＋沒帶鍵 → master_dup_emp、訊息寫健保眷屬人數、一格不動', [r5.ok, r5.error, /健保眷屬人數對不準/.test(r5.message || ''), JSON.stringify(cellsOf(sh5)) === before5], [false, 'master_dup_emp', true, true]);
  // 別店同工號：各自保留
  const ss6 = createSpreadsheet({ defaultMaxCols: 30 });
  ss6.seed('payroll_master', [OLD27.concat(['health_dep'])].concat([seedRows[0].concat([1])]).concat([seedRows[0].map((v, i) => (i === 21 ? 'MZTGF' : v)).concat([3])]));
  const F6 = mk(NEW_GS, ss6);
  SET(F6, GET(F6).master.map((x) => { const o = Object.assign({}, x); delete o.health_dep; return o; }));
  chk('同工號兩家店：沒帶鍵時各自保留自己店的值（1／3）', [GET(F6).master[0].health_dep, GET(F6, 'MZTGF').master[0].health_dep], [1, 3]);
  // 從打卡名冊建立（payAppend）：沒填眷屬 → 不碰後加欄
  const w7 = sheet(false); const F7 = mk(NEW_GS, w7.ss);
  F7('(function(){ payAppend("master", [{ emp_id: "A03", name: "丙君", store: "SSLGF", active: "true" }]); })')();
  chk('payAppend 沒填眷屬：不建欄', w7.sh.getMaxColumns(), 27);
  // payMasterOut_：兩個後加欄都空白／0 → 兩個鍵都拿掉；其他照原樣
  chk('payMasterOut_：job_allow 0、health_dep 空白 → 兩鍵都不帶；health_dep 2 → 帶（另帶讀出時的健保兩欄 hdep_v，2026-12-11 擋項②）', J(S.call('payMasterOut_', [{ emp_id: 'X', job_allow: 0, health_dep: '' }, { emp_id: 'Y', job_allow: '', health_dep: 2 }])), [{ emp_id: 'X' }, { emp_id: 'Y', health_dep: 2, hdep_v: '0|2' }]);
}

/* ═════ 4. 逐元相同對照（沒填眷屬、或早於 2026-12 → 跟改版前逐位元組相同）═════ */
console.log('\n══ 4) 逐元相同對照 ══');
let seed = parseInt(process.env.HDEP_SEED || '20261207', 10) >>> 0;
const rnd = () => { seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; seed ^= seed >>> 13; return (seed >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const chance = (p) => rnd() < p;
{
  // 4a. engine-diff（2160 組＋第二區 2026-09～2027-02，主檔沒有 health_dep）--strict
  const tmpRoot = path.join(ROOT, '.tmp-health-dep'); fs.mkdirSync(tmpRoot, { recursive: true });
  const bp = path.join(tmpRoot, 'base.gs'); fs.writeFileSync(bp, baseGs);
  let out = '', code = 0;
  try { out = execFileSync('node', [path.join(__dirname, 'engine-diff.js'), bp, path.join(ROOT, 'apps-script', 'Payroll.gs'), '--strict'], { encoding: 'utf8' }); }
  catch (e) { code = e.status; out = String(e.stdout || ''); }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  chk('4a engine-diff 基準 vs 本版 --strict 結束碼 0（' + out.trim().split('\n').slice(-2).join(' ｜ ').slice(0, 150) + '）', code, 0);
}
{
  // 4b. payCalcOne 單人隨機 4000 組：①沒填眷屬（沒鍵／空白／0／'0'／null）任何月份 → 整份結果跟基準逐位元組相同
  //     ②早於 2026-12 填眷屬（2026-12-11 擋項③起也乘）→ 同 ③
  //     ③2026-12 以後填 1～3：只有健保那一列不同（金額＝取整本人×口數），扣款、實付差同一個數，其他每一列都相同
  const YMS = ['2026-06', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02'];
  let n1 = 0, bad1 = 0, n2 = 0, bad2 = 0, n3 = 0, bad3 = 0; const ex = [];
  for (let i = 0; i < 4000; i++) {
    const ym = pick(YMS), ft = chance(0.7);
    const hire = pick(['2020-01-01', '2020-01-01', ym + '-12', ym + '-03', '2025-06-01']);
    const e = (ft ? H.ftEmp : H.ptEmp)({ base: ft ? pick([28000, 30000, 33500]) : 0, wage: ft ? 0 : pick([190, 200, 230]), skill_allow: ft ? pick([0, 2000, 1333.3]) : 0,
      labor_ins: pick([0, 700, 758.4]), health_ins: pick([0, 0, 470, 500, 443.4, 443.5, '826', '1,024', -100]), group_ins: pick([0, 300]), pension: pick([0, 1800]), dormitory: pick([0, 1500]),
      hire_date: hire, leave_date: pick(['', '', '', ym + '-20']), attend_cap: ft ? pick([0, 3000]) : 0 });
    const att = { hours: pick([0, 80, 160, 176, 190]), late_min: pick([0, 0, 7]), early_min: pick([0, 3]), personal_h: 0, leaves: {}, extra_ot: pick([0, 0, 4]) };
    const lv = pick([0, 0, 4, 8]); if (lv) { att.personal_h = lv; att.leaves = { personal: lv }; att.deduct_days = lv / 8; }
    const mode = i % 3;
    if (mode === 0 || (mode === 2 && ym >= '2026-12')) {   // ①沒填
      const k = pick(['none', '', 0, '0', null]); const en = Object.assign({}, e); if (k !== 'none') en.health_dep = k;
      const a = calc(en, ym, att, S), b = calc(e, ym, att, SB);
      n1++; if (!same(a, b)) { bad1++; if (ex.length < 3) ex.push(['①', ym, k, hl(a), hl(b)]); }
    } else {
      /* ②早於 2026-12（fix/hdep-guards-1211 擋項③起：早於起算月也乘，跟 ③ 同一條；試算表髒值「5」當 3 口、-1 當 0）
         ③2026-12 以後填 1～3 */
      const early = ym < '2026-12';
      const dv = early ? pick([1, 2, 3, '3', '5', -1]) : pick([1, 2, 3]);
      const k = { 1: 1, 2: 2, 3: 3, 5: 3, '-1': 0 }[String(dv)];
      const a = calc(Object.assign({}, e, { health_dep: dv }), ym, att, S), b = calc(e, ym, att, SB);
      const Hn = Number(String(e.health_ins).replace(/,/g, '')) || 0;
      const want = Hn > 0 && k > 0 ? Math.round(Hn) * (1 + k) : null;
      const ha = hl(a), hb = hl(b);
      const strip = (r) => Object.assign({}, r, { ded: r.ded.filter((x) => x.item_key !== 'health_ins'), deduction: 0, net: 0 });
      const diff = (ha ? ha.amount : 0) - (hb ? hb.amount : 0);
      const ok = same(strip(a), strip(b)) && (want == null ? same(ha, hb) : (ha.amount === want && ha.qty === 1 + k && ha.rate === Math.round(Hn) && ha.item_label === '健保費'))
        && a.deduction - b.deduction === diff && b.net - a.net === diff && a.ded.map((x) => x.item_key).join() === b.ded.map((x) => x.item_key).join();
      if (early) { n2++; if (!ok) { bad2++; if (ex.length < 3) ex.push(['②', ym, dv, e.health_ins, ha, hb]); } }
      else { n3++; if (!ok) { bad3++; if (ex.length < 3) ex.push(['③', ym, k, e.health_ins, ha, hb]); } }
    }
  }
  chk('4b① 沒填眷屬（沒鍵／空白／0／「0」／null）' + n1 + ' 組，任何月份：payCalcOne 整份結果跟基準逐位元組相同（不同 ' + bad1 + '）' + (ex.length ? ' 例：' + JSON.stringify(ex) : ''), [bad1, n1 > 1000], [0, true]);
  chk('4b② 早於 2026-12 填 1～3／「5」／−1 共 ' + n2 + ' 組（擋項③起早於起算月也乘）：只有健保列不同（取整本人×口數；「5」當 3 人、−1 當 0＝跟基準相同），扣款與實付差同一個數（不對 ' + bad2 + '）', [bad2, n2 > 500], [0, true]);
  chk('4b③ 2026-12 起填 1～3 共 ' + n3 + ' 組：只有健保列不同（取整本人×口數）、扣款與實付差同一個數，其他每一列相同（不對 ' + bad3 + '）', [bad3, n3 > 500], [0, true]);
}

/* 4c. 整條鏈（handlePayrollCalc：打卡→班表→payCollect→payCalcOne→run／item＋後端損益＋前端損益分類）2026-11 世界：
 *     主檔健保眷屬人數隨機（沒欄／空白／0／1～3——11 月早於起算月，填了也不算）→ 跟基準逐位元組相同 */
console.log('\n══ 4c) 整條鏈（2026-11，早於起算月）══');
const T = fs.readFileSync(path.join(__dirname, 'election-day-emp.test.js'), 'utf8');
const cut = T.indexOf('const BASE_REF');
const mod = { exports: {} };
new Function('require', 'module', '__dirname', T.slice(0, cut).replace("'use strict';", '') + '\nmodule.exports = { world, W, H, R, E, DAYS };')(require, mod, __dirname);
const { world, W, R, E, DAYS } = mod.exports;
const Hc = mod.exports.H;
const mkWorld = (gs) => world({ only: [], elec: [], gs });
const WO = mkWorld(baseGs), WN = mkWorld(NEW_GS);
const front = (html) => {
  const ai = html.indexOf('const COST_REDUCE_EXTRA='), bi = html.indexOf('function renderCost(){');
  const sb = { console }; vm.createContext(sb);
  vm.runInContext('const n=v=>{const x=parseFloat(v);return isNaN(x)?0:x};const r2=v=>Math.round(v*100)/100;const ym=()=>"2026-11";const esc=v=>String(v);const nf=v=>String(v);' + html.slice(ai, bi), sb);
  return {
    stable: (results, master, cfg) => { vm.runInContext('RESULTS=' + JSON.stringify(results) + ';MASTER=' + JSON.stringify(master) + ';ATT={};CFG=' + JSON.stringify(cfg) + ';STATUS="draft";COST_SNAP=null;', sb); return J(vm.runInContext('costStable(costTotals())', sb)); },
    raw: (results, master, cfg) => { vm.runInContext('RESULTS=' + JSON.stringify(results) + ';MASTER=' + JSON.stringify(master) + ';ATT={};CFG=' + JSON.stringify(cfg) + ';STATUS="draft";COST_SNAP=null;', sb); const g = vm.runInContext('costTotals()', sb); return { ins: g.ins, insBy: J(g.insBy), insFT: g.insFT, insPT: g.insPT }; },
  };
};
const FRO = front(baseHtml), FRN = front(NEW_HTML);
const D28 = DAYS(28);
const PER = (h) => h >= 10 ? '10:00-21:00' : h >= 8 ? '10:00-19:00' : h >= 6 ? '10:00-16:00' : '10:00-14:00';
function scenario() {
  const master = [], rows = [], approved = [], requests = [], leave = [];
  for (let i = 0; i < 8; i++) {
    const emp = 'E' + (i + 1), name = '人' + i + '君', ft = chance(0.7);
    const hire = ft ? pick(['2020-01-01', '2020-01-01', '2026-11-12', '2026-11-30']) : pick(['2026-10-01', '2025-03-01', '2026-11-16']);
    master.push({ emp_id: emp, name, store: 'SSLGF', is_full_time: ft ? 'true' : 'false',
      base: ft ? pick([28000, 30000, 33000]) : 0, skill_allow: ft ? pick([0, 1000, 2000]) : 0, night_allow: pick([0, 0, 1000]), mgr_allow: 0, editor_allow: 0, attend_cap: ft ? pick([0, 3000]) : 0,
      ot_rate: 0, wage: ft ? 0 : pick([200, 210]), labor_ins: pick([0, 700]), health_ins: pick([0, 470, 500, 443.4]), group_ins: 0, pension: 0, dormitory: pick([0, 0, 1500]),
      co_health: pick([0, 900]), hire_date: hire, leave_date: chance(0.1) ? '2026-11-20' : '', meal_allow: 0, active: 'true', yearend_months: pick(['', 1]) });
    const cells = D28.map(() => pick([W, W, W, W, Hc, Hc, R]));
    rows.push({ emp_id: emp, name, cells });
    D28.forEach((d, k) => {
      if (d < hire) return;
      const c = cells[k]; if (!c) return;
      if (c.t === 'W' && chance(0.08)) { leave.push({ '日期': d, '姓名': name, '假別': pick(['事假', '病假', '特休']), '時數': pick([4, 8]) }); return; }
      const h = c.t === 'W' ? pick([0, 8, 8, 8, 10]) : (chance(0.15) ? pick([4, 8]) : 0);
      if (h > 0) approved.push({ date: d, emp_id: emp, name, approved_hours: h, periods: PER(h), entered_at: d + 'T22:00:00+08:00', manager_name: '主管', status_text: pick(['正常', '正常', '遲到7分']) });
      const otNeed = c.t === 'W' ? Math.max(0, h - 8) : h;
      if (otNeed > 0 && chance(0.8)) requests.push({ id: 'R' + i + k, kind: 'ot', status: 'approved', date: d, name, emp_id: emp, hours: otNeed, created_at: d + 'T08:00:00+08:00' });
    });
  }
  return { master, rows, approved, requests, leave };
}
function runCalc(w, sc, master) {
  w.DB.master = J(master); w.DB.input = []; w.DB.xmap = []; w.DB.hol_emp = [];
  w.DB.holiday = [{ ym: '2026-11', store: '', red_days: 9, dates: '' }];
  w.DB.run = []; w.DB.item = [];
  w.sb.__C = { roster: master.map((m) => ({ emp_id: m.emp_id, name: m.name, active: true })), approved: J(sc.approved), events: [], leave: J(sc.leave), requests: J(sc.requests) };
  w.sb.__AP = {};
  w.sb.__PUB = { '|T01': { start: '2026-11-01', shifts: [{ id: 'A', name: 'A班', start: '10:00', end: '19:00', break_min: 60 }], rows: sc.rows },
                 '|T02': { start: '2026-11-29', shifts: [], rows: sc.rows.map((r) => ({ emp_id: r.emp_id, name: r.name, cells: Array(28).fill(Hc) })) } };
  const res = J(w.F('handlePayrollCalc')({ admin_key: 'x', ym: '2026-11', store: 'SSLGF' }));
  const cfg = J(w.F('payConfig')('SSLGF'));
  return { res, run: J(w.DB.run), item: J(w.DB.item), cfg, pnl: res.ok ? J(w.F('pnlEstimateClassify_')(res.results, J(master), {}, cfg, '2026-11')) : null };
}
{
  const NW = parseInt(process.env.HDEP_N || '150', 10);
  let nw = 0, badW = 0, calcFail = 0, withDep = 0, hasIns = 0; const exW = [];
  for (let it = 0; it < NW; it++) {
    const sc = scenario();
    const mN = J(sc.master).map((m) => { const k = pick(['none', '', 0, 1, 2, 3]); if (k !== 'none') m.health_dep = k; if (k && k !== 'none') withDep++; return m; });
    /* 擋項③（2026-12-11）起 11 月也乘：基準那份用「轉換前」的主檔＝健保費填合計（取整本人 ×（1＋眷屬））、沒有眷屬欄。
       兩邊金額必須逐元相同；唯一差別是健保那一列多了 qty／rate（N 口 × 本人金額），比之前先拿掉。沒填眷屬的人兩邊主檔一模一樣。 */
    const mO = J(sc.master).map((m, i) => { const k = Number(mN[i].health_dep) || 0; return k > 0 && Number(m.health_ins) > 0 ? Object.assign(m, { health_ins: Math.round(Number(m.health_ins)) * (1 + k) }) : m; });
    const o = runCalc(WO, sc, mO), n = runCalc(WN, sc, mN);
    if (!o.res.ok || !n.res.ok) { calcFail++; if (exW.length < 3) exW.push(['calc', it, o.res.error, n.res.error]); continue; }
    nw++;
    if (o.res.results.some((r) => r.ded.some((x) => x.item_key === 'health_ins'))) hasIns++;
    const nq = (x, blank) => { const c = J(x); const f = (d) => { if (d && d.item_key === 'health_ins') { d.qty = blank; d.rate = blank; } };
      if (Array.isArray(c)) c.forEach(f); else (c.results || []).forEach((r) => (r.ded || []).forEach(f)); return c; };
    const ok = same(nq(o.res, null), nq(n.res, null)) && same(o.run, n.run) && same(nq(o.item, ''), nq(n.item, '')) && same(o.pnl, n.pnl) && same(FRO.stable(o.res.results, mO, o.cfg), FRN.stable(n.res.results, mN, n.cfg));
    if (!ok) { badW++; if (exW.length < 3) exW.push([it]); }
  }
  chk('4c 整條鏈 ' + nw + ' 個世界（' + withDep + ' 人次填了 1～3；擋項③起 11 月也乘，基準用轉換前合計）：計算回應、run、item（健保列 qty／rate 除外）、後端損益、前端損益分類跟基準逐位元組相同（不同 ' + badW + '）' + (exW.length ? ' 例：' + JSON.stringify(exW) : ''),
    [badW, calcFail, nw === NW, withDep > 200, hasIns > NW / 2], [0, 0, true, true, true]);
}

/* ═════ 5. 人事成本分類：有眷屬時仍只有一列「健保費」═════ */
console.log('\n══ 5) 人事成本分類 ══');
{
  const ra = calc(FT5(2, { emp_id: 'E1', name: '甲' }), '2026-12'), rb = calc(H.ptEmp({ emp_id: 'P1', name: '乙', health_ins: 470 }), '2026-12', { hours: 80 });
  const rc = calc(FT5(1, { emp_id: 'E2', name: '丙', health_ins: 443.4 }), '2026-12');
  const res = [ra, rb, rc], master = [FT5(2, { emp_id: 'E1' }), H.ptEmp({ emp_id: 'P1', health_ins: 470 }), FT5(1, { emp_id: 'E2', health_ins: 443.4 })];
  const g = FRN.raw(res, master, {});
  chk('前端 costTotals：保險自付明細只有一列「健保費」＝1,500＋470＋886＝2,856（另有勞保等就各自一列）', [Object.keys(g.insBy).filter((k) => /健保/.test(k)), g.insBy['健保費'], g.insFT, g.insPT], [['健保費'], 2856, 2386, 470]);
  const p = J(S.call('pnlEstimateClassify_', res, master, {}, H.cfg, '2026-12'));
  const pb = J(SB.call('pnlEstimateClassify_', res, master, {}, H.cfg, '2026-12'));
  chk('後端損益分類：同一份計算結果，本版與基準逐位元組相同（依 item_key 歸保險自付，沒改）', same(p, pb), true);
}

/* ═════ 6. 已鎖月不重算 ═════ */
console.log('\n══ 6) 已鎖月不重算 ══');
{
  const mkS = (src) => { const s = H.load({ payrollSrc: src, today: '2027-01-05', data: {
    master: [FT5(2, { emp_id: 'E1' })],
    run: [{ ym: '2026-12', emp_id: 'E1', name: '測試甲', store: 'SSLGF', status: 'final', gross: 30000, deduction: 500, net: 29500 }],
    item: [{ ym: '2026-12', emp_id: 'E1', store: 'SSLGF', item_key: 'health_ins', item_label: '健保費', item_type: 'deduction', qty: '', rate: '', amount: 500, source: 'auto' }] } });
    vm.runInContext("CONFIG.ADMIN_KEY = 'k';", s); return s; };
  const sN = mkS(NEW_GS), sO = mkS(baseGs);
  const c1 = J(sN.call('handlePayrollCalc', { admin_key: 'k', ym: '2026-12', store: 'SSLGF' })), c0 = J(sO.call('handlePayrollCalc', { admin_key: 'k', ym: '2026-12', store: 'SSLGF' }));
  const f1 = J(sN.call('handlePayrollCalc', { admin_key: 'k', ym: '2026-12', store: 'SSLGF', force: true }));
  chk('已鎖定的 2026-12 改了眷屬人數再重算 → locked；force → finalized；回應跟改版前相同；run／item 一格不動（仍是 500）',
    [c1.error, f1.error, same(c1, c0), sN.__DATA.run[0].deduction, sN.__DATA.item[0].amount], ['locked', 'finalized', true, 500, 500]);
}

/* ═════ 7. 手動明細 payroll_item_upsert 行為不變 ═════ */
console.log('\n══ 7) 手動明細 ══');
{
  const mkS = (src) => { const s = H.load({ payrollSrc: src, data: {
    run: [{ ym: '2026-12', emp_id: 'E1', store: 'SSLGF', status: 'draft' }],
    item: [{ ym: '2026-12', emp_id: 'E1', store: 'SSLGF', item_key: 'health_ins', item_label: '健保費', item_type: 'deduction', qty: 3, rate: 500, amount: 1500, source: 'auto' }] } });
    vm.runInContext("CONFIG.ADMIN_KEY = 'k';", s); return s; };
  const sN = mkS(NEW_GS), sO = mkS(baseGs);
  const steps = [{ item: { ym: '2026-12', emp_id: 'E1', store: 'SSLGF', item_key: 'health_ins', item_label: '健保費調整', item_type: 'deduction', amount: -500 } },
                 { item: { ym: '2026-12', emp_id: 'E1', store: 'SSLGF', item_key: 'health_ins', item_label: '健保費調整', item_type: 'deduction', amount: -400 } },
                 { item: { ym: '2026-12', emp_id: 'E1', store: 'SSLGF', item_key: 'health_ins' }, remove: true }];
  const outs = steps.map((b) => [J(sN.call('handlePayrollItemUpsert', Object.assign({ admin_key: 'k' }, J(b)))), J(sN.__DATA.item), J(sO.call('handlePayrollItemUpsert', Object.assign({ admin_key: 'k' }, J(b)))), J(sO.__DATA.item)]);
  chk('新增／改／刪手動健保調整：回應與 item 分頁逐步跟改版前相同；自動那列（3 口 1,500）不被取代', [outs.every((o) => same(o[0], o[2]) && same(o[1], o[3])), outs[0][1].length, outs[0][1][0].amount, outs[2][1].length], [true, 2, 1500, 1]);
}

/* ═════ 8. 畫面：員工設定欄位、存檔前擋、薪資單小字 ═════ */
console.log('\n══ 8) 畫面 ══');
const sliceHtml = (src, a, b) => { const i = src.indexOf(a); const j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('切不到 ' + a); return src.slice(i, j + b.length); };
{
  let html = '', sent = null; const toasts = [];
  const MASTER = [{ emp_id: 'T01', name: '測甲', is_full_time: 'true', base: 30000, health_ins: 500, health_dep: 3, active: 'true' },
                  { emp_id: 'T02', name: '測乙', is_full_time: 'false', wage: 200, health_ins: '', health_dep: 2, active: 'true' },
                  { emp_id: 'T03', name: '測丙', is_full_time: 'false', wage: 200, health_ins: 470, active: 'true' }];
  const sb = { String, Object, Array, Number, Math, JSON, RegExp, Promise,
    MASTER, MASTER_ST: 'S', STORE: 'S', ATT: {}, CFG: {}, HAS_CLOCK: true,
    isFT: (e) => String(e.is_full_time) === 'true',
    $: (id) => id === 'empList' ? { set innerHTML(v) { html = v; }, get innerHTML() { return html; } } : { disabled: false, title: '' },
    MSYNC_RUN: null, MASTER_WAIT: false, WRITING: 0, readBusy: () => false, syncCurStore: () => 'S',
    loadingStop: () => false, dataStop: () => false, writeFence() {}, toast: (t) => toasts.push(t),
    saveFX: async (btn, label, fn) => fn(), wpost: async (a, body) => { sent = J(body); return { ok: true }; }, SAVE_UNSURE_MSG: '' };
  vm.createContext(sb);
  vm.runInContext([sliceHtml(NEW_HTML, 'const n=v=>{', '};'), sliceHtml(NEW_HTML, 'const nf=v=>', ";"), sliceHtml(NEW_HTML, 'const esc=s=>String', ".replace(/'/g,'&#39;');"), sliceHtml(NEW_HTML, 'const EF=[', '];'),
    sliceHtml(NEW_HTML, 'function hdepVal(v){', '\n}'), sliceHtml(NEW_HTML, 'function hdepNote(e){', '\n}'),
    sliceHtml(NEW_HTML, 'function renderEmp(){', "\n  }).join('');\n}"), sliceHtml(NEW_HTML, 'async function saveMaster(btn){', '\n  });\n}')].join('\n'), sb);
  vm.runInContext('renderEmp()', sb);
  chk('員工設定：「健保費（本人）」與「健保眷屬人數」正職、計時都有（3 人各一格）', [(html.match(/<label>健保費（本人）<\/label>/g) || []).length, (html.match(/<label>健保眷屬人數<\/label>/g) || []).length], [3, 3]);
  chk('員工設定：眷屬人數欄沒有 maxlength（不截斷貼上的「  30」，存檔前驗原字串；Codex 第一輪殘餘 C）', [/健保眷屬人數<\/label>\s*<input[^>]*maxlength/.test(html), /maxlength/.test(sliceHtml(NEW_HTML, 'function renderEmp(){', "\n  }).join('');\n}"))], [false, false]);
  chk('員工設定：眷屬人數是文字框（inputmode numeric），onchange 原字串存進 MASTER＋更新小字', /type="text" inputmode="numeric"[^>]*value="3"\s*onchange="MASTER\[0\]\['health_dep'\]=this\.value;hdepNoteUpd\(0\)"/.test(html), true);
  chk('員工設定小字：500 × 4 口 ＝ 2,000；健保費空白填眷屬 → 紅字', [/500 × 4 口 ＝ 2,000/.test(html), /填了健保眷屬人數，但健保費（本人）是空白/.test(html)], [true, true]);
  chk('hdepVal：0～3、空白、全形照收；4、-1、1.5、abc 回 null', ['', '0', 3, '３', '4', '-1', '1.5', 'abc', 4, 1.5].map((v) => vm.runInContext('hdepVal', sb)(v)), ['', 0, 3, 3, null, null, null, null, null, null]);
  (async () => {
    for (const v of ['4', '-1', '1.5', 'abc', '  30']) {
      sb.MASTER[2].health_dep = v; sent = null; toasts.length = 0;
      const r = await vm.runInContext('saveMaster', sb)(null);
      chk('存主檔前擋下 ' + JSON.stringify(v) + '：不送出、提示「眷屬最多 3 人」並指出哪一位、填了什麼（測丙（T03）健保眷屬人數不合格：' + v + '）',
        [r, sent, /^眷屬最多 3 人/.test(toasts[0] || ''), (toasts[0] || '').split('請改這幾格：')[1]], [false, null, true, '測丙（T03）健保眷屬人數不合格：' + v]);
    }
    sb.MASTER[0].health_dep = 5; sb.MASTER[2].health_dep = '03'; sent = null; toasts.length = 0;
    await vm.runInContext('saveMaster', sb)(null);
    chk('存主檔前擋下兩格（5、「03」）：兩位都列出各自的值，合格的 T02 不列', [sent, (toasts[0] || '').split('請改這幾格：')[1]], [null, '測甲（T01）健保眷屬人數不合格：5、測丙（T03）健保眷屬人數不合格：03']);
    sb.MASTER[0].health_dep = 3;
    sb.MASTER[2].health_dep = '３'; sent = null; toasts.length = 0;
    const ok = await vm.runInContext('saveMaster', sb)(null);
    chk('存主檔：全形「３」照送（後端轉數字）', [ok !== false, sent && sent.master[2].health_dep], [true, '３']);
    delete sb.MASTER[2].health_dep; sent = null;
    await vm.runInContext('saveMaster', sb)(null);
    chk('存主檔：沒有這個鍵 → 照送、不帶鍵（後端保留原值）', [!!sent, sent && ('health_dep' in sent.master[2])], [true, false]);
    finish();
  })();
}
/* ═════ 10. 試算表被直接改成不合格的眷屬值（2026-12-07 驗收補修）═════
 * 規則：存檔擋得下的值（payMasterDepBad_／payHdepParse_ 回 null）若被人直接打進試算表，不能默默算——
 * 接到既有的「主檔金額未填」機制：算薪提醒區紅字「健保眷屬人數不合格：<原值>」，2026-12 起鎖定擋下（master_amount_missing）。
 * 手算：4、「4」、5（草稿當 3 口）、「03」「3.0」-1、1.5、「x」、「0.0」（草稿當 0 口）→ 全部列出、鎖定擋；空白、0、「0」、3、「３」、沒有鍵 → 不列。 */
console.log('\n══ 10) 試算表裡的不合格眷屬值 ══');
{
  const BADS = [4, '4', 5, '03', '3.0', -1, 1.5, 'x', '0.0'];
  const OKS = ['', 0, '0', 3, '３', undefined];
  const fe = (dep) => Object.assign({ emp_id: 'E1', name: '測試甲', is_full_time: 'true', base: 30000, health_ins: 500, store: 'SSLGF' }, dep === undefined ? {} : { health_dep: dep });
  const miss = (S0, m, ym) => J(S0.call('payMasterAmountMissing_', [m], [{ emp_id: 'E1', total_hours: 0 }], ym || '2026-12', 'SSLGF', null));
  chk('X1 不合格值逐一列出（field health_dep、value＝原值）：' + BADS.map((v) => JSON.stringify(v)).join(' '),
    BADS.map((v) => miss(S, fe(v))), BADS.map((v) => [{ emp_id: 'E1', name: '測試甲', field: 'health_dep', value: String(v) }]));
  chk('X2 定義跟存檔同一條：payMasterAmountMissing_ 列的＝payMasterDepBad_ 擋的（含合格值都不列）',
    BADS.concat(OKS.filter((v) => v !== undefined)).map((v) => [miss(S, fe(v)).length, S.call('payMasterDepBad_', [{ emp_id: 'E1', health_dep: v }]).length]).every((x) => x[0] === x[1]), true);
  chk('X3 合格或沒填（空白、0、「0」、3、「３」、沒有鍵）→ 不列，跟改版前逐位元組相同', OKS.map((v) => same(miss(S, fe(v)), miss(SB, fe(v)))), OKS.map(() => true));
  chk('X4 2026-11（早於起算月）填 4 → 不列（那些月份不乘眷屬）', miss(S, fe(4), '2026-11'), []);
  chk('X5 底薪沒填＋眷屬不合格 → 兩條都列（金額那條在前，跟改版前同一句）', miss(S, Object.assign(fe(9), { base: '' })).map((x) => x.field), ['base', 'health_dep']);
  // 真的走鎖定（2026-12 月結草稿）：不合格 → 擋、訊息逐人寫原值；合格 → 不是這個錯；只有金額沒填 → 訊息跟改版前一字不差
  const fin = (src, master, ym) => {
    const s = H.load({ payrollSrc: src, today: '2027-01-05', data: { master: master,
      run: [{ ym: ym || '2026-12', emp_id: 'E1', name: '測試甲', store: 'SSLGF', status: 'draft', total_hours: 176, net: 0 }] } });
    vm.runInContext("CONFIG.ADMIN_KEY = 'k';", s);
    try { return J(s.call('PAYROLL_HANDLERS.payroll_finalize', { admin_key: 'k', store: 'SSLGF', ym: ym || '2026-12', lock: true })); } catch (e) { return { threw: String(e && e.message || e) }; }
  };
  const ftm = (o) => [Object.assign(H.ftEmp({ emp_id: 'E1', name: '測試甲', health_ins: 500 }), o)];
  const r4 = fin(NEW_GS, ftm({ health_dep: '4' }));
  chk('X6 鎖定 2026-12：試算表填「4」→ master_amount_missing、訊息「測試甲（E1）：健保眷屬人數不合格：4」',
    [r4.ok, r4.error, (r4.message || '').split('\n').slice(1), J(r4.list || [])], [false, 'master_amount_missing', ['測試甲（E1）：健保眷屬人數不合格：4'], [{ emp_id: 'E1', name: '測試甲', field: 'health_dep', value: '4' }]]);
  chk('X7 鎖定：「1.5」「x」「-1」也擋（不會默默當 0 口少扣）', ['1.5', 'x', -1].map((v) => { const r = fin(NEW_GS, ftm({ health_dep: v })); return [r.error, /健保眷屬人數不合格：/.test(r.message || '')]; }), [['master_amount_missing', true], ['master_amount_missing', true], ['master_amount_missing', true]]);
  const r2 = fin(NEW_GS, ftm({ health_dep: 2 }));
  chk('X8 鎖定：合格的 2 → 不是 master_amount_missing（後面的檢查照舊）', r2.error !== 'master_amount_missing', true);
  chk('X9 鎖定 2026-11：填 4 → 不擋（起算月以前照舊）', fin(NEW_GS, ftm({ health_dep: '4' }), '2026-11').error !== 'master_amount_missing', true);
  const rb1 = fin(NEW_GS, ftm({ base: '' })), rb0 = fin(baseGs, ftm({ base: '' }));
  chk('X10 只有底薪沒填（沒填眷屬）→ 回應跟改版前逐位元組相同（訊息開頭那句沒變）', [rb1.error, same(rb1, rb0)], ['master_amount_missing', true]);
  // payMasterOut_：看起來像 0 卻不合格（「0.0」「-0」）照原樣帶給畫面，才標得出來、改得掉；合格的 0／空白照舊不帶
  chk('X11 payMasterOut_：health_dep「0.0」「-0」帶原值；0、「0」、空白不帶鍵', J(S.call('payMasterOut_', [{ emp_id: 'A', health_dep: '0.0' }, { emp_id: 'B', health_dep: '-0' }, { emp_id: 'C', health_dep: 0 }, { emp_id: 'D', health_dep: '0' }, { emp_id: 'E', health_dep: '' }])),
    [{ emp_id: 'A', health_dep: '0.0', hdep_v: '0|x0.0' }, { emp_id: 'B', health_dep: '-0', hdep_v: '0|x-0' }, { emp_id: 'C' }, { emp_id: 'D' }, { emp_id: 'E' }]);
  // 前端：算薪提醒區（renderOtInfo → amtMissing）紅字列出原值；合格／沒填不列
  const fnSrc = (name) => {
    const m = new RegExp('\\n(async function|function) ' + name + '\\(').exec(NEW_HTML);
    if (!m) throw new Error('找不到 ' + name);
    const start = m.index + 1, rest = NEW_HTML.slice(start + 10);
    const nx = /\n(async function |function |\/\* ═|let |const )/.exec(rest);
    return NEW_HTML.slice(start, start + 10 + nx.index);
  };
  const render = (master) => {
    const box = { innerHTML: '' };
    const ctx = { console, String, Object, Number, Math, $: () => box, ROSTER_MISS: [], SAME_NAME: [], OT_PERIOD: {}, OT_MONTH_CAP: 54, NOT_IN_PAY: [], ZERO_RATIO: [], LEAVE_MM: [], HOL_GAP: [],
      RESULTS: master.map((e) => ({ emp_id: e.emp_id, total_hours: 100 })), MASTER: master, ATT: {}, r2: (v) => Math.round(v * 100) / 100 };
    vm.createContext(ctx);
    vm.runInContext([sliceHtml(NEW_HTML, 'const n=v=>{', '};'), sliceHtml(NEW_HTML, 'const esc=s=>String', ".replace(/'/g,'&#39;');"), sliceHtml(NEW_HTML, 'function hdepVal(v){', '\n}'),
      fnSrc('amtMissing'), fnSrc('renderOtInfo'), 'renderOtInfo({});'].join('\n'), ctx);
    return box.innerHTML;
  };
  const hm = render([{ emp_id: 'T01', name: '測甲', is_full_time: 'true', base: 30000, health_dep: 4 }, { emp_id: 'T02', name: '測乙<b>', is_full_time: 'false', wage: 200, health_dep: '1.5' },
    { emp_id: 'T03', name: '測丙', is_full_time: 'true', base: 30000, health_ins: 500, health_dep: 2 }, { emp_id: 'T04', name: '測丁', is_full_time: 'true', base: 30000 }]);
  chk('X12 畫面提醒區：T01「健保眷屬人數不合格：4」、T02「…：1.5」紅字（姓名過 esc）；合格 T03、沒填 T04 不列',
    [/<li class="bad"><b class="bad">測甲<\/b>（T01）：健保眷屬人數不合格：4（/.test(hm), /測乙&lt;b&gt;<\/b>（T02）：健保眷屬人數不合格：1\.5（/.test(hm), /T03|T04/.test(hm), (hm.match(/健保眷屬人數不合格/g) || []).length],
    [true, true, false, 2]);
  chk('X13 畫面提醒區：大家都沒填眷屬、金額也都有 → 提醒區空白（跟改版前一樣）', render([{ emp_id: 'T04', name: '測丁', is_full_time: 'true', base: 30000 }]), '');
  /* 有填眷屬、本人健保費空白（Codex 第一輪擋項 1）：引擎不出健保列＝整列少扣（本人 500、眷屬 2 → 應扣 1,500，實扣 0）→ 跟「金額沒填」同一套：
     存主檔不擋（員工設定小字紅字），算薪提醒區紅字、2026-12 起鎖定擋。 */
  chk('Y0 手算：眷屬 2、健保費空白 → 沒有健保列（應扣 1,500 的整列少扣，所以要擋）', [HL(FT5(2, { health_ins: '' }), '2026-12'), HL(FT5(2), '2026-12')], [null, ['健保費', 3, 500, 1500]]);
  const fi = (dep, ins, o) => Object.assign(fe(dep), { health_ins: ins }, o || {});
  chk('Y1 payMasterAmountMissing_：眷屬 2／「１」／3 且健保費空白、0 → 列 health_ins_dep；健保費 500、眷屬 0／空白／沒有鍵 → 不列',
    [miss(S, fi(2, '')), miss(S, fi('１', 0)).map((x) => x.field), miss(S, fi(3, '0')).map((x) => x.field), miss(S, fi(2, 500)), miss(S, fi(0, '')), miss(S, fi('', '')), miss(S, Object.assign(fe(undefined), { health_ins: '' }))],
    [[{ emp_id: 'E1', name: '測試甲', field: 'health_ins_dep' }], ['health_ins_dep'], ['health_ins_dep'], [], [], [], []]);
  chk('Y2 2026-11（早於起算月）眷屬 2、健保費空白 → 不列', miss(S, fi(2, ''), '2026-11'), []);
  chk('Y3 底薪也沒填 → 兩條都列（金額那條在前）', miss(S, fi(2, '', { base: '' })).map((x) => x.field), ['base', 'health_ins_dep']);
  const ry = fin(NEW_GS, ftm({ health_ins: '', health_dep: 2 }));
  chk('Y4 鎖定 2026-12：眷屬 2、健保費空白 → master_amount_missing、訊息「測試甲（E1）：有填健保眷屬人數但健保費（本人）空白」',
    [ry.ok, ry.error, (ry.message || '').split('\n').slice(1), J(ry.list || [])], [false, 'master_amount_missing', ['測試甲（E1）：有填健保眷屬人數但健保費（本人）空白'], [{ emp_id: 'E1', name: '測試甲', field: 'health_ins_dep' }]]);
  chk('Y5 鎖定：健保費空白但眷屬 0 → 不是這個錯（跟改版前一樣不擋健保費空白）', fin(NEW_GS, ftm({ health_ins: '', health_dep: 0 })).error !== 'master_amount_missing', true);
  const yh = render([{ emp_id: 'T05', name: '測戊', is_full_time: 'true', base: 30000, health_ins: '', health_dep: 2 }, { emp_id: 'T06', name: '測己', is_full_time: 'true', base: 30000, health_ins: 500, health_dep: 2 },
    { emp_id: 'T07', name: '測庚', is_full_time: 'true', base: 30000, health_ins: '' }]);
  chk('Y6 畫面提醒區：T05 紅字「有填健保眷屬人數但健保費（本人）空白」；健保費有填的 T06、沒填眷屬的 T07 不列',
    [/<li class="bad"><b class="bad">測戊<\/b>（T05）：有填健保眷屬人數但健保費（本人）空白/.test(yh), /T06|T07/.test(yh), (yh.match(/<li/g) || []).length], [true, false, 1]);
}

/* ═════ 11. 兩道防線的行為測試（驗收 M11、M16）═════ */
console.log('\n══ 11) 防線 ══');
{
  // M11：先建了 health_dep（第 28 欄）、後來才建 job_allow（第 29 欄）→ 兩個後加欄照分頁欄序排好，併進同一次 setValues（整張一次套用）。
  // 拿掉 payReplaceAll 的 late.sort 會退成逐欄另寫（中間失敗會半新半舊）——這裡數寫入次數守住。
  const w = sheet(false); const F = mk(NEW_GS, w.ss);
  const a = J(GET(F).master); a[0].health_dep = 1; SET(F, a);
  const writes = [];
  const og = w.sh.getRange.bind(w.sh);
  w.sh.getRange = function (r, c, nr, ncc) { const rg = og(r, c, nr, ncc); const sv = rg.setValues.bind(rg); rg.setValues = function (v) { writes.push([c, ncc]); return sv(v); }; return rg; };
  const b = J(GET(F).master); b[1].job_allow = 800; const rb = SET(F, b);
  w.sh.getRange = og;
  const gb = GET(F);
  chk('M11 先有 health_dep 後建 job_allow：主檔分頁只寫一次（第 1 欄起 29 欄）、值各在各的欄',
    [rb.ok, writes, cellsOf(w.sh)[0].slice(27), gb.master[0].health_dep, gb.master[1].job_allow], [true, [[1, 29]], ['health_dep', 'job_allow'], 1, 800]);
  // M16：排班帶入（payMergeScheduleMaster）覆蓋排班有的欄位，健保眷屬人數是缺口欄位 → 保留既有值；新人給空白
  const mg = J(S.call('payMergeScheduleMaster', [{ emp_id: 'A01', name: '甲君', health_ins: 500, health_dep: 2, job_allow: 1000 }],
    [{ id: 'A01', name: '甲君', isFullTime: true, base: 31000 }, { id: 'A09', name: '新君', isFullTime: false, wage: 200 }]));
  const row = (id) => mg.master.find((x) => x.emp_id === id);
  chk('M16 排班帶入：既有人的健保眷屬人數 2 保留（健保費、職務加給也保留、底薪照排班）；新人眷屬空白',
    [row('A01').health_dep, row('A01').health_ins, row('A01').job_allow, row('A01').base, 'health_dep' in row('A09'), row('A09').health_dep], [2, 500, 1000, 31000, true, '']);
}

function slipChecks() {
  const line = { item_key: 'health_ins', item_label: '健保費', qty: 4, rate: 500, amount: 2000 }, plain = { item_key: 'health_ins', item_label: '健保費', qty: null, rate: null, amount: 500 };
  // LINE 薪資卡片（LineHub.gs lineHubPayLineSub_ 實跑）
  const LH = fs.readFileSync(path.join(ROOT, 'apps-script', 'LineHub.gs'), 'utf8');
  const sbL = {}; vm.createContext(sbL);
  vm.runInContext([sliceHtml(LH, 'var LINE_HUB_HOURLY_KEYS', ';'), sliceHtml(LH, 'function lineHubR2_(v)', '}'), sliceHtml(LH, 'function lineHubPayLineSub_(x) {', '\n}')].join('\n'), sbL);
  chk('LINE 薪資卡片小字：4 口 × 500；沒有眷屬（qty null）沒有小字；加班仍是 H', [vm.runInContext('lineHubPayLineSub_', sbL)(line), vm.runInContext('lineHubPayLineSub_', sbL)(plain), vm.runInContext('lineHubPayLineSub_', sbL)({ item_key: 'overtime', qty: 2, rate: 150 })], ['4 口 × 500', '', '2H × 150']);
  // 我的薪資（clock.html payLine 實跑；各店 clock-*.html 由 tools/build-store-pages.py 產生，逐一確認同一段）
  const CK = fs.readFileSync(path.join(ROOT, 'clock.html'), 'utf8');
  const sbC = { payR2: (v) => Math.round(v * 100) / 100, payEsc: (s) => String(s), payNf: (v) => String(v), HOURY: ['overtime'] }; vm.createContext(sbC);
  vm.runInContext(sliceHtml(CK, 'function payLine(x) {', '\n  }'), sbC);
  chk('我的薪資（clock.html）：健保費 4 口 × 500；沒有眷屬沒有小字', [/4 口 × 500/.test(vm.runInContext('payLine', sbC)(line)), /span/.test(vm.runInContext('payLine', sbC)(plain))], [true, false]);
  const pl = sliceHtml(CK, 'function payLine(x) {', '\n  }');
  const stores = fs.readdirSync(ROOT).filter((f) => /^clock-.*\.html$/.test(f) && f !== 'clock-line.html');
  chk('各店打卡頁（' + stores.length + ' 個）的 payLine 跟 clock.html 同一段（有重跑產生器）', stores.filter((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').indexOf(pl) < 0), []);
  // my.html、payroll.html（薪資單、匯出）：qtyUnit 規則
  const MY = fs.readFileSync(path.join(ROOT, 'my.html'), 'utf8');
  const sbM = { HOURY: ['overtime'], String }; vm.createContext(sbM);
  vm.runInContext('var qtyUnit;' + sliceHtml(MY, 'const qtyUnit=k=>', ';').replace('const qtyUnit=', 'qtyUnit='), sbM);
  const sbP = { isHoury: (k) => k === 'overtime', isExpHoury: (k) => k === 'overtime' }; vm.createContext(sbP);
  vm.runInContext('var qtyUnit, expQtyUnit;' + sliceHtml(NEW_HTML, 'const qtyUnit=k=>', ';').replace('const qtyUnit=', 'qtyUnit=') + sliceHtml(NEW_HTML, 'const expQtyUnit=k=>', ';').replace('const expQtyUnit=', 'expQtyUnit='), sbP);
  chk('my.html／payroll.html 薪資單／匯出：health_ins 單位「 口」，其他不變', [vm.runInContext('qtyUnit', sbM)('health_ins'), vm.runInContext('qtyUnit', sbP)('health_ins'), vm.runInContext('expQtyUnit', sbP)('health_ins'), vm.runInContext('qtyUnit', sbP)('overtime'), vm.runInContext('qtyUnit', sbP)('late_deduct')],
    [' 口', ' 口', ' 口', 'H', ' 分鐘']);
}

/* ═════ 9. 範圍：薪資影子白名單不加（Q7）、公司負擔健保沒動 ═════ */
function scopeChecks() {
  console.log('\n══ 9) 範圍 ══');
  const shadow = NEW_GS.slice(NEW_GS.indexOf('PAY_SHADOW_W1_'), NEW_GS.indexOf('PAY_SHADOW_W1_') + 3000);
  chk('Q7 薪資影子白名單沒有 health_dep', /health_dep/.test(shadow), false);
  chk('PAY_HDEP_FROM＝2026-12、上限 3', [vm.runInContext('PAY_HDEP_FROM', S), vm.runInContext('PAY_HDEP_CAP', S)], ['2026-12', 3]);
  chk('PAY_SHEETS.master：health_dep 在最後一欄、前面跟基準同順序', (() => {
    const b = vm.runInContext('PAY_SHEETS.master', SB), n = vm.runInContext('PAY_SHEETS.master', S);
    return [JSON.stringify(n.slice(0, b.length)) === JSON.stringify(b), n.length - b.length, n[n.length - 1]]; })(), [true, 1, 'health_dep']);
}
let finished = false;
function finish() {
  if (finished) return; finished = true;
  slipChecks();
  scopeChecks();
  console.log(`\n${fail ? '❌' : '✅'} ${pass} 過、${fail} 失敗` + (fail ? '：' + fails.join('；') : ''));
  process.exit(fail ? 1 : 0);
}
