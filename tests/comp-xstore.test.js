/* 補休帳納入支援店帳號（2026-12-01 主管定案 A）
 *
 * 規則（白話）：某位同仁（某家計薪店的主檔）的補休帳，除了「歷任單位」打卡表上照姓名找到的單，
 *   再加上對照表（payroll_xmap）同一員工編號、時數算給這家的其他帳號上的：已核准加班單（正）、審核中／已核准補休單與 leave 分頁補休（負）。
 *   「時數算給這家」＝跟跨店支援自動帶入同一個判斷（paySupportAutoCore_）：已確認、非 acct_only、非 not_support、計薪店＝這家、同組；
 *   那家店自己有這個帳號的在職主檔（dup_pay）＝歸那家；同一帳號確認給兩個人（dup_acct）兩邊都不算；跟本店共用打卡表的帳號不是支援。
 *   帳號所在的打卡表已在歷任單位裡＝不再讀一次。申請單照帳號（emp_id）認；leave 分頁照那家店名冊「這個姓名只有一列＝這個帳號」才算。
 *   讀不到（對照表、那家店的申請／請假／名冊）不當 0：這個人的帳多 incomplete:true，鎖月回 recheck_failed。
 *
 * 事情經過（去識別化：真人換成「甲員」，工號 Z10、六張犁帳號 LZ13）：主檔在墨竹亭總部（MZTHQ，打卡表＝總部表），
 *   加班單 13 張 16.25 小時都開在六張犁帳號；補休總部 11/16 1、六張犁 11/23 0.5、11/25 0.75、11/26 0.5、11/27 3（另兩張作廢）。
 *   改前：加班 0、補休 1、欠 1 → 鎖月 comp_negative 擋住。改後：加班 16.25、補休 5.75、剩 10.5。
 *
 * 手算對照（全部寫死，不從程式反推）：見各段註解。基準版＝COMP_XSTORE_BASE（預設 6c3a8bb＝分段計時版，服務中預期 514dcc46e579）。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const C = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
const P_NEW = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const BASE = process.env.COMP_XSTORE_BASE || '491c23e';   // 替代基準分支（分段計時 PR 254 沒上線時）：服務中 29d9b5ad9c9f
const P_OLD = execFileSync('git', ['show', BASE + ':apps-script/Payroll.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });

let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};

/* 假環境（同 comp-mirror-once）：門市表 clock_ss_id 指到 SHEETS 的鍵；W.FAIL＝['S-LZL|requests', 'xmap', …] 模擬讀不到（丟例外）。
   __LOG 記讀打卡表順序、__PR 記讀薪資分頁（看 xmap 有沒有被讀）。 */
function ctx(P, W) {
  const sb = {
    console, Logger: { log() {} },
    SpreadsheetApp: { flush: () => {}, getActive: () => null, openById: () => null },
    Utilities: { formatDate: (d) => d.toISOString().slice(0, 10), sleep() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'ATT_ALERT_SVC_KEY' ? 'SVC' : null), setProperty() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  };
  vm.createContext(sb);
  vm.runInContext(C + '\n' + P, sb);
  sb.__W = W; sb.__LOG = []; sb.__PR = [];
  vm.runInContext(`
    payClockRead = function (store, sheet) {
      var c = payStore(store), row = (globalThis.__W.DB.store || []).filter(function (s) { return String(s.code) === c; })[0];
      var id = row ? String(row.clock_ss_id || '') : '';
      if (!id && c === PAY_DEFAULT_STORE) id = 'LOCAL';
      globalThis.__LOG.push(c + '|' + sheet);
      if (!id) return [];
      if ((globalThis.__W.FAIL || []).indexOf(id + '|' + sheet) >= 0) throw new Error('門市 ' + c + ' 的打卡試算表開不起來');
      if ((globalThis.__W.MISSING || []).indexOf(id + '|' + sheet) >= 0) { if (typeof PAY_CLOCK_MISSING !== 'undefined') PAY_CLOCK_MISSING[c + '|' + sheet] = true; return []; }   // 試算表開得起來、分頁不存在（同正式 payClockRead；基準版沒有這張表）
      return (((globalThis.__W.SHEETS[id] || {})[sheet]) || []).slice();
    };
    payRead = function (kind) {
      globalThis.__PR.push(kind);
      if ((globalThis.__W.FAIL || []).indexOf(kind) >= 0) throw new Error('讀不到 ' + kind);
      return (globalThis.__W.DB[kind] || []).slice();
    };
    payStoreList = function () { return (globalThis.__W.DB.store || []).slice(); };
    checkAdmin = function (b) { return b.admin_key === 'ADM'; };
    paySchedIndex_ = function () { return {}; };
    paySchedMonth_ = function (ym, st, emps) { var o = {}; emps.forEach(function (e) { o[e.emp_id] = (globalThis.__W.SCHED || {})[e.emp_id] || {}; }); return o; };
    payHolidayRow = function () { return null; };
    payHolMoved_ = function () { return {}; };
    todayTaipeiStr = function () { return '2026-12-02'; };
  `, sb);
  return sb;
}
const run = (P, W, expr) => { const sb = ctx(P, W); const out = vm.runInContext(expr, sb); return { out: out === undefined ? undefined : JSON.parse(JSON.stringify(out)), log: sb.__LOG.slice(), pr: sb.__PR.slice() }; };
const book = (P, W, ym, emp, st) => run(P, W, `(function(){ var e = payRead('master').filter(function(m){ return String(m.emp_id) === ${JSON.stringify(emp)}; })[0];
  var c = payCompMonthBook(${JSON.stringify(ym)}).forEmp(e, ${JSON.stringify(st || '')} || e.store); return [c.ot_h, c.used_h, c.balance_h]; })()`).out;
const bookFull = (P, W, ym, emp) => run(P, W, `(function(){ var e = payRead('master').filter(function(m){ return String(m.emp_id) === ${JSON.stringify(emp)}; })[0];
  var b = payCompMonthBook(${JSON.stringify(ym)}); var c = b.forEmp(e, e.store); return { c: c, empErr: b.empErr(e.emp_id), xErr: b.xErrIds(), kindErr: b.kindErr() }; })()`);
const pbook = (P, W, from, to, emp) => run(P, W, `(function(){ var e = payRead('master').filter(function(m){ return String(m.emp_id) === ${JSON.stringify(emp)}; })[0];
  var c = payCompPeriodBook(${JSON.stringify(from)}, ${JSON.stringify(to)}).forEmp(e, e.store); return [c.ot_h, c.used_h, c.balance_h, !!c.incomplete]; })()`).out;
const neg = (P, W, ym, st) => run(P, W, `payCompNegatives(${JSON.stringify(ym)}, ${JSON.stringify(st)}).map(function(x){ return [x.emp_id, x.balance_h]; })`).out;
/* 鎖月（handlePayrollFinalize）只走到補休帳那段：重算比對、逐日加班、跨帳號重複先關掉（那幾段有自己的測試）；回 error 或 'passed_comp'（過了補休帳那段） */
// 用複本跑：鎖月後面的步驟會改到 run 列
const finComp = (P, W, ym, st) => run(P, JSON.parse(JSON.stringify(W)), `(function(){ payLockRecheckOn = function(){ return false; }; payOtDailyOn = function(){ return false; }; payDupXacctOn_ = function(){ return false; };
  var called = 0, orig = payCompMonthBook; payCompMonthBook = function (a, b) { called++; return orig(a, b); };   // 走到補休帳那段才會叫它
  var r; try { r = handlePayrollFinalize({ admin_key: 'ADM', ym: ${JSON.stringify(ym)}, store: ${JSON.stringify(st)}, lock: true }); } catch (e) { r = { error: 'threw:' + e.message }; }
  if (r && (r.error === 'comp_negative' || r.error === 'recheck_failed')) return [r.error, r.message];
  return called ? 'passed_comp' : ['not_reached', r && r.error]; })()`).out;   // 叫過補休帳、又沒被它擋＝過了（後面的步驟在這個假環境會丟例外，不管）

const FT = (o) => Object.assign({ is_full_time: 'true', active: 'true', store: 'SSLGF', hire_date: '2026-10-01', leave_date: '' }, o);
let rid = 0;
const RQ = (o) => Object.assign({ id: 'r' + (++rid), name: '甲員', emp_id: 'Z10', kind: 'ot', date: '2026-11-03', hours: 2, status: 'approved' }, o);
const LV = (d, n, t, h, mirror) => Object.assign({ '日期': d, '姓名': n, '假別': t, '時數': h }, mirror ? { mirror_src: mirror } : {});
const XM = (o) => Object.assign({ emp_no: 'E132', pay_store: 'MZTHQ', state: 'confirmed', not_support: false, acct_only: '' }, o);
const STORES = [{ code: 'SSLGF', name: '小辛辣 光復店', clock_ss_id: '', support_group: 'sxl' }, { code: 'CF', name: '央廚', clock_ss_id: 'S-CF', support_group: '*' },
                { code: 'HQ', name: '總部', clock_ss_id: 'S-HQ', support_group: '*' }, { code: 'MZTHQ', name: '墨竹亭品牌辦公室', clock_ss_id: 'S-HQ', support_group: 'mzt' },
                { code: 'SSLHQ', name: '小辛辣品牌辦公室', clock_ss_id: 'S-HQ', support_group: 'sxl' }, { code: 'MZTLZL', name: '墨竹亭 六張犁店', clock_ss_id: 'S-LZL', support_group: 'mzt' },
                { code: 'MZTGF', name: '墨竹亭 光復店', clock_ss_id: 'S-MZTGF', support_group: 'mzt' }, { code: 'MZTJS', name: '墨竹亭 金山店', clock_ss_id: 'S-MZTJS', support_group: 'mzt' }];
const clone = (x) => JSON.parse(JSON.stringify(x));

/* ═══ 1) 重現（去識別化）═══ */
console.log('══ 1) 重現：主檔在 MZTHQ、加班單全在六張犁帳號 ══');
const LZ = (o) => RQ(Object.assign({ emp_id: 'LZ13' }, o));
const LZL_REQ = [LZ({ date: '2026-11-02', hours: 0.25 }), LZ({ date: '2026-11-03', hours: 2.75, status: 'voided' }), LZ({ date: '2026-11-03', hours: 0.75, status: 'cancelled' }),
  LZ({ date: '2026-11-03', hours: 1 }), LZ({ date: '2026-11-03', hours: 1 }), LZ({ date: '2026-11-04', hours: 1 }), LZ({ date: '2026-11-05', hours: 1, status: 'cancelled' }),
  LZ({ date: '2026-11-07', hours: 2 }), LZ({ date: '2026-11-08', hours: 1.25 }), LZ({ date: '2026-11-09', hours: 1.5, status: 'voided' }), LZ({ date: '2026-11-12', hours: 2 }),
  LZ({ date: '2026-11-13', hours: 0.5 }), LZ({ date: '2026-11-15', hours: 0.5 }), LZ({ date: '2026-11-17', hours: 0.5 }), LZ({ date: '2026-11-17', hours: 0.25 }),
  LZ({ date: '2026-11-21', hours: 4 }), LZ({ date: '2026-11-24', hours: 2 }),
  LZ({ kind: 'trip', leave_type: '出差', date: '2026-11-16', hours: 7, status: 'voided' }),
  LZ({ kind: 'leave', leave_type: '補休', date: '2026-11-16', hours: 1, status: 'voided' }), LZ({ kind: 'leave', leave_type: '補休', date: '2026-11-23', hours: 0.5 }),
  LZ({ kind: 'leave', leave_type: '補休', date: '2026-11-24', hours: 0.75, status: 'voided' }), LZ({ kind: 'leave', leave_type: '補休', date: '2026-11-25', hours: 0.75 }),
  LZ({ kind: 'leave', leave_type: '補休', date: '2026-11-26', hours: 0.5 }), LZ({ kind: 'leave', leave_type: '補休', date: '2026-11-27', hours: 3 }),
  RQ({ emp_id: 'LZ20', name: '丁員', date: '2026-11-10', hours: 9 })];
const LZL_LV = [LV('2026-11-23', '甲員', '補休', 0.5), LV('2026-11-25', '甲員', '補休', 0.75), LV('2026-11-26', '甲員', '補休', 0.5), LV('2026-11-27', '甲員', '補休', 3),
  LV('2026-11-10', '丁員', '補休', 4)];
const W1 = {
  DB: { master: [FT({ emp_id: 'Z10', name: '甲員', store: 'MZTHQ' }), FT({ emp_id: 'LZ13', name: '甲員', store: 'MZTLZL', active: 'false' }),
                 FT({ emp_id: 'LZ20', name: '丁員', store: 'MZTLZL' })],
        run: [{ ym: '2026-11', emp_id: 'Z10', store: 'MZTHQ' }], input: [], store: STORES,
        xmap: [XM({ acct_store: 'HQ', emp_id: 'Z10' }), XM({ acct_store: 'MZTLZL', emp_id: 'LZ13' }),
               XM({ emp_no: 'E200', pay_store: 'MZTLZL', acct_store: 'MZTLZL', emp_id: 'LZ20' })] },
  SHEETS: { 'S-HQ': { requests: [RQ({ kind: 'trip', leave_type: '出差', date: '2026-11-16', hours: 7 }), RQ({ kind: 'leave', leave_type: '補休', date: '2026-11-16', hours: 1 })],
                      leave: [LV('2026-11-16', '甲員', '出差', 7), LV('2026-11-16', '甲員', '補休', 1)], roster: [{ emp_id: 'Z10', name: '甲員', active: true }] },
            'S-LZL': { requests: LZL_REQ, leave: LZL_LV, roster: [{ emp_id: 'LZ13', name: '甲員', active: true }, { emp_id: 'LZ20', name: '丁員', active: true }] } },
};
// 手算：加班（六張犁已核准）0.25＋1＋1＋1＋2＋1.25＋2＋0.5＋0.5＋0.5＋0.25＋4＋2＝16.25（作廢 2.75、1.5，取消 0.75、1 不算；丁員 9 是別人）
//       補休 11/16 總部 申請 1／leave 1 取大＝1；六張犁 11/23 0.5、11/25 0.75、11/26 0.5、11/27 3（申請＝leave 同天取大）；作廢 11/16 1、11/24 0.75 不算 → 5.75
//       剩 16.25 − 5.75 ＝ 10.5
chk('基準版（' + BASE + '）：加班 0、補休 1、欠 1', book(P_OLD, W1, '2026-11', 'Z10'), [0, 1, -1]);
chk('這一版：加班 16.25、補休 5.75、剩 10.5', book(P_NEW, W1, '2026-11', 'Z10'), [16.25, 5.75, 10.5]);
chk('鎖月負數名單：基準擋 Z10 −1、這一版沒有', [neg(P_OLD, W1, '2026-11', 'MZTHQ'), neg(P_NEW, W1, '2026-11', 'MZTHQ')], [[['Z10', -1]], []]);
chk('鎖月（handlePayrollFinalize 補休帳那段）：基準 comp_negative、這一版通過', [finComp(P_OLD, W1, '2026-11', 'MZTHQ')[0], finComp(P_NEW, W1, '2026-11', 'MZTHQ')], ['comp_negative', 'passed_comp']);
chk('期間帳 11/01～11/28 同一套：基準 0/1、這一版 16.25/5.75', [pbook(P_OLD, W1, '2026-11-01', '2026-11-28', 'Z10').slice(0, 3), pbook(P_NEW, W1, '2026-11-01', '2026-11-28', 'Z10').slice(0, 3)], [[0, 1, -1], [16.25, 5.75, 10.5, ]]);
chk('六張犁自己的人（丁員 LZ20）不受影響：加班 9、補休 4，兩版相同', [book(P_OLD, W1, '2026-11', 'LZ20'), book(P_NEW, W1, '2026-11', 'LZ20')], [[9, 4, 5], [9, 4, 5]]);
const rd = run(P_NEW, W1, `payCompMonthBook('2026-11').forEmp(payRead('master')[0], 'MZTHQ')`);
chk('讀表：總部 requests／leave、六張犁 requests／leave／roster 各一次', rd.log, ['MZTHQ|requests', 'MZTHQ|leave', 'MZTLZL|requests', 'MZTLZL|leave', 'MZTLZL|roster']);
chk('2026-10 月帳：不讀對照表、輸出跟基準相同', (() => { const W = clone(W1); W.SHEETS['S-LZL'].requests.push(LZ({ date: '2026-10-20', hours: 3 }));
  const n = run(P_NEW, W, `(function(){ var c = payCompMonthBook('2026-10').forEmp(payRead('master')[0], 'MZTHQ'); return [c.ot_h, c.used_h, c.balance_h]; })()`);
  return [n.out, n.pr.indexOf('xmap') >= 0, JSON.stringify(book(P_OLD, W, '2026-10', 'Z10')) === JSON.stringify(n.out)]; })(), [[0, 0, 0], false, true]);
// 期間帳跨月：10/25～11/05，10 月的六張犁加班不算（10 月沒有自動帶入＝不歸 Z10），11 月的算
chk('期間帳跨月 10/25～11/05：只算 11 月的支援帳號單（0.25＋1＋1＋1＝3.25）', (() => { const W = clone(W1); W.SHEETS['S-LZL'].requests.push(LZ({ date: '2026-10-28', hours: 3 }));
  return pbook(P_NEW, W, '2026-10-25', '2026-11-05', 'Z10'); })(), [3.25, 0, 3.25, false]);

/* ═══ 2) 對稱：只加不扣會放過 ═══ */
console.log('\n══ 2) 加班與補休對稱 ══');
const W2 = clone(W1);
W2.SHEETS['S-LZL'].requests = LZL_REQ.filter((r) => r.kind !== 'ot');   // 六張犁只有補休、沒有加班
// 手算：基準 0/1/−1；這一版補休 1＋0.5＋0.75＋0.5＋3＝5.75、加班 0 → −5.75（負得更多，照擋）
chk('只有支援店補休、沒有加班：基準 −1 → 這一版 −5.75（更負、照擋）', [book(P_OLD, W2, '2026-11', 'Z10'), book(P_NEW, W2, '2026-11', 'Z10')], [[0, 1, -1], [0, 5.75, -5.75]]);
const W2b = clone(W1);
W2b.SHEETS['S-HQ'].requests.push(RQ({ date: '2026-11-05', hours: 2 }));   // 總部帳號加班 2
W2b.SHEETS['S-LZL'].requests = LZL_REQ.filter((r) => r.kind !== 'ot');
// 手算：基準 2−1＝1（放過）；實際 2−5.75＝−3.75（該擋）
chk('本店加班 2、支援店補休 4.75：基準 +1 放過 → 這一版 −3.75 擋', [book(P_OLD, W2b, '2026-11', 'Z10'), neg(P_NEW, W2b, '2026-11', 'MZTHQ')], [[2, 1, 1], [['Z10', -3.75]]]);
const W2c = clone(W1);
W2c.SHEETS['S-HQ'].requests.push(RQ({ kind: 'leave', leave_type: '補休', date: '2026-11-23', hours: 2 }));   // 同一天總部也請 2
// 手算：11/23 申請 總部 2＋六張犁 0.5＝2.5、leave 六張犁 0.5 → 取大 2.5；補休 1＋2.5＋0.75＋0.5＋3＝7.75；剩 16.25−7.75＝8.5
chk('同一天本店與支援店各請一段：相加（11/23 2＋0.5），補休 7.75', book(P_NEW, W2c, '2026-11', 'Z10'), [16.25, 7.75, 8.5]);

/* ═══ 3) 不重複計 ═══ */
console.log('\n══ 3) 不重複計：鏡像列、支援店自己的主檔、共用總部表、歷任單位已有 ══');
// ① 鏡像列：支援店 leave 有鏡像列（mirror_src）→ 不算
const W3a = clone(W1); W3a.SHEETS['S-LZL'].leave.push(LV('2026-11-18', '甲員', '補休', 4, 'CF'));
chk('① 支援店的鏡像列不算：仍 16.25/5.75/10.5', book(P_NEW, W3a, '2026-11', 'Z10'), [16.25, 5.75, 10.5]);
// ② 六張犁自己也有 LZ13 的在職主檔（dup_pay）：時數歸六張犁 → Z10 不算；六張犁那位照名字讀自己的表
const W3b = clone(W1); W3b.DB.master[1].active = 'true';
// 手算：Z10 0/1/−1（跟基準一樣）；LZ13（六張犁主檔）照姓名讀六張犁表：加班 16.25、補休 4.75、剩 11.5
chk('② 支援店有這個帳號的在職主檔：Z10 不算（跟基準同 −1），六張犁那位 16.25/4.75/11.5', [book(P_NEW, W3b, '2026-11', 'Z10'), book(P_NEW, W3b, '2026-11', 'LZ13')], [[0, 1, -1], [16.25, 4.75, 11.5]]);
chk('② 停用的六張犁主檔（現況）：只在 Z10 算一次；六張犁鎖月不檢查停用的人', [book(P_NEW, W1, '2026-11', 'Z10'), neg(P_NEW, W1, '2026-11', 'MZTLZL')], [[16.25, 5.75, 10.5], []]);
// ③ 共用總部表：對照表另有一個在總部表（SSLHQ 代號）的帳號 → 跟本店同一份表＝不是支援，不再讀
const W3c = clone(W1); W3c.DB.xmap.push(XM({ acct_store: 'SSLHQ', emp_id: 'Z10' }));
const r3c = run(P_NEW, W3c, `(function(){ var c = payCompMonthBook('2026-11').forEmp(payRead('master')[0], 'MZTHQ'); return [c.ot_h, c.used_h, c.balance_h]; })()`);
chk('③ 共用總部表的帳號不算支援：仍 10.5，總部表只讀一次', [r3c.out, r3c.log.filter((x) => /requests/.test(x))], [[16.25, 5.75, 10.5], ['MZTHQ|requests', 'MZTLZL|requests']]);
// ④ 歷任單位已有六張犁（run 列 store=MZTLZL）：照姓名已讀過 → 支援那段跳過，不讀第二次
const W3d = clone(W1); W3d.DB.run.push({ ym: '2026-10', emp_id: 'Z10', store: 'MZTLZL' });
const r3d = run(P_NEW, W3d, `(function(){ var c = payCompMonthBook('2026-11').forEmp(payRead('master')[0], 'MZTHQ'); return [c.ot_h, c.used_h, c.balance_h]; })()`);
chk('④ 歷任單位已有六張犁：兩版都 16.25/5.75/10.5（照姓名），六張犁表只讀一次、不讀名冊',
  [book(P_OLD, W3d, '2026-11', 'Z10'), r3d.out, r3d.log.filter((x) => /MZTLZL/.test(x))], [[16.25, 5.75, 10.5], [16.25, 5.75, 10.5], ['MZTLZL|requests', 'MZTLZL|leave']]);
// dup_acct：同一個六張犁帳號確認給兩個人 → 兩邊都不算
const W3e = clone(W1); W3e.DB.xmap.push(XM({ emp_no: 'E999', acct_store: 'MZTLZL', emp_id: 'LZ13' }));
chk('同一帳號確認給兩個人（dup_acct）：不算（−1）', book(P_NEW, W3e, '2026-11', 'Z10'), [0, 1, -1]);

/* ═══ 4) 不納入的對照 ═══ */
console.log('\n══ 4) 不納入：沒確認、acct_only、計薪店不是這家、跨品牌、not_support ══');
const variant = (fn) => { const W = clone(W1); fn(W.DB.xmap[1], W); return book(P_NEW, W, '2026-11', 'Z10'); };
chk('對照 suggested（未確認）：不算', variant((x) => { x.state = 'suggested'; }), [0, 1, -1]);
chk('對照 state 是其他值（rejected）：不算', variant((x) => { x.state = 'rejected'; }), [0, 1, -1]);
chk('對照 acct_only＝true：不算', variant((x) => { x.acct_only = 'true'; }), [0, 1, -1]);
chk('計薪店不是這家（pay_store＝MZTGF）：不算', variant((x) => { x.pay_store = 'MZTGF'; }), [0, 1, -1]);
chk('not_support：不算', variant((x) => { x.not_support = true; }), [0, 1, -1]);
chk('跨品牌（支援帳號在小辛辣光復 sxl 組）：不算', variant((x, W) => { x.acct_store = 'SSLGF'; W.SHEETS.LOCAL = W.SHEETS['S-LZL']; }), [0, 1, -1]);
chk('員工編號不同（同名的另一個人）：不算', variant((x) => { x.emp_no = 'E777'; }), [0, 1, -1]);
chk('state 空白（舊列，跟跨店支援帶入同口徑當 confirmed）：算', variant((x) => { x.state = ''; }), [16.25, 5.75, 10.5]);
(() => {   // 計時（沒有補休帳）：支援那段不做，跟基準逐位元組相同、不多讀
  const W = clone(W1); W.DB.master[0].is_full_time = 'false';
  const q = `payCompMonthBook('2026-11').forEmp(payRead('master')[0], 'MZTHQ')`, n = run(P_NEW, W, q), o = run(P_OLD, W, q);
  chk('計時同仁有支援帳號：跟基準逐位元組相同、不讀六張犁', [JSON.stringify(n.out) === JSON.stringify(o.out), n.log.some((x) => /MZTLZL/.test(x)), n.out.allowed], [true, false, false]);
})();

/* ═══ 5) 讀不到 ═══ */
console.log('\n══ 5) 支援店的表讀不到：不當 0 ══');
const W5 = clone(W1); W5.FAIL = ['S-LZL|requests'];
const f5 = bookFull(P_NEW, W5, '2026-11', 'Z10').out;
chk('六張犁申請分頁讀不到：帳標 incomplete、empErr、xErrIds＝[Z10]、kindErr', [f5.c.incomplete, f5.empErr, f5.xErr, f5.kindErr], [true, true, ['Z10'], true]);
const fin5 = finComp(P_NEW, W5, '2026-11', 'MZTHQ');
chk('鎖月：recheck_failed（不鎖、請再按一次），不是 comp_negative', [fin5[0], /支援店帳號/.test(fin5[1])], ['recheck_failed', true]);
const W5b = clone(W1); W5b.FAIL = ['S-LZL|roster'];
chk('名冊讀不到（有補休 leave 列要對）：incomplete', bookFull(P_NEW, W5b, '2026-11', 'Z10').out.c.incomplete, true);
const W5c = clone(W5b); W5c.SHEETS['S-LZL'].leave = [];
chk('名冊讀不到、但六張犁沒有補休 leave 列（用不到名冊）：不標', 'incomplete' in bookFull(P_NEW, W5c, '2026-11', 'Z10').out.c, false);
const W5d = clone(W1); W5d.FAIL = ['xmap'];
const f5d = bookFull(P_NEW, W5d, '2026-11', 'LZ20').out;
chk('對照表讀不到：2026-11 每個人都標 incomplete（不知道誰有支援帳號），鎖月 recheck_failed', [f5d.c.incomplete, f5d.c.balance_h, finComp(P_NEW, W5d, '2026-11', 'MZTLZL')[0]], [true, 5, 'recheck_failed']);
chk('對照表讀不到、2026-10：不讀、不標（跟基準相同）', 'incomplete' in bookFull(P_NEW, W5d, '2026-10', 'LZ20').out.c, false);
chk('期間帳讀不到：incomplete；payroll_comp_period 那一列帶 incomplete:true', [pbook(P_NEW, W5, '2026-11-01', '2026-11-28', 'Z10')[3],
  run(P_NEW, W5, `handlePayrollCompPeriod({ svcKey: 'SVC', from: '2026-11-01', to: '2026-11-28' }).stores.filter(function(s){ return s.store === 'MZTHQ'; })[0].list[0]`).out],
  [true, { emp_id: 'Z10', name: '甲員', ot_h: 0, used_h: 5.75, balance_h: -5.75, incomplete: true }]);   // 申請讀不到、leave 照讀（六張犁 leave 4.75＋總部 1）
const W5e = clone(W1); W5e.FAIL = ['S-MZTJS|requests'];   // 沒人用到的店壞掉
chk('跟這個人無關的店讀不到：不標、照算 10.5', [book(P_NEW, W5e, '2026-11', 'Z10'), 'incomplete' in bookFull(P_NEW, W5e, '2026-11', 'Z10').out.c], [[16.25, 5.75, 10.5], false]);
const W5f = clone(W1); W5f.FAIL = ['S-LZL|requests']; W5f.DB.xmap = W5f.DB.xmap.filter((x) => x.emp_id !== 'LZ13');
const q5f = `payCompMonthBook('2026-11').forEmp(payRead('master')[0], 'MZTHQ')`;
chk('沒有支援帳號的人：六張犁壞掉也跟基準逐位元組相同（不讀六張犁、不標）',
  [JSON.stringify(run(P_NEW, W5f, q5f).out) === JSON.stringify(run(P_OLD, W5f, q5f).out), run(P_NEW, W5f, q5f).log.some((x) => /MZTLZL/.test(x))], [true, false]);

/* ═══ 6) 同名不同人 ═══ */
console.log('\n══ 6) 同名不同人 ══');
const W6 = clone(W1);
W6.DB.master.push(FT({ emp_id: 'LZ30', name: '甲員', store: 'MZTLZL' }));   // 六張犁另一位也叫甲員（帳號 LZ30），跟 Z10 不是同一人
W6.DB.xmap.push(XM({ emp_no: 'E300', pay_store: 'MZTLZL', acct_store: 'MZTLZL', emp_id: 'LZ30' }));
W6.SHEETS['S-LZL'].roster.push({ emp_id: 'LZ30', name: '甲員', active: true });
W6.SHEETS['S-LZL'].requests.push(RQ({ emp_id: 'LZ30', date: '2026-11-06', hours: 5 }), RQ({ emp_id: 'LZ30', kind: 'leave', leave_type: '補休', date: '2026-11-19', hours: 8 }));
W6.SHEETS['S-LZL'].leave.push(LV('2026-11-19', '甲員', '補休', 8));
// 手算：Z10 申請照帳號 LZ13 → 加班 16.25 不含 LZ30 的 5；補休申請 4.75＋總部 1；六張犁 leave 名冊有兩個甲員 → leave 列一律不認（申請同天取大，自己的不會少）
//       → Z10 16.25/5.75/10.5（沒吃到 LZ30 的 11/19 補休 8）
chk('支援店有同名同事：Z10 只吃自己帳號的申請，同事的加班 5、補休 8 都不算', book(P_NEW, W6, '2026-11', 'Z10'), [16.25, 5.75, 10.5]);
const W6b = clone(W6); W6b.SHEETS['S-LZL'].requests = W6b.SHEETS['S-LZL'].requests.filter((r) => !(r.emp_id === 'LZ13' && r.kind === 'leave'));
// 只剩 leave 列（沒有申請）的情況：名冊同名分不出 → 不算（已知限制，寫在 PR）：補休只剩總部 1
chk('已知限制：支援店名冊同名、而且只有 leave 列沒有申請 → leave 列不認（補休只剩總部 1）', book(P_NEW, W6b, '2026-11', 'Z10'), [16.25, 1, 15.25]);
const W6c = clone(W1); W6c.DB.master[0].name = '甲員 ';   // 主檔姓名有空白：不影響（支援那段不用主檔姓名）
chk('主檔姓名跟支援店不同（多空白、改名）：支援那段照帳號，仍 16.25 加班', book(P_NEW, W6c, '2026-11', 'Z10')[0], 16.25);

/* ═══ 7) 沒有支援帳號：隨機對照基準逐位元組相同 ═══ */
console.log('\n══ 7) 沒有對照表／沒有支援帳號：隨機對照基準逐位元組相同 ══');
const N = Number(process.env.COMP_XSTORE_N || 2000);
let seed = Number(process.env.COMP_XSTORE_SEED || 20261201);
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const UNIQ = STORES.concat([{ code: 'NOCLK', name: '沒接打卡', clock_ss_id: '', support_group: 'mzt' }]);
function genWorld(n, xmapMode) {
  const W = { DB: { master: [], run: [], input: [], store: UNIQ, xmap: [] }, SHEETS: {}, SCHED: {} };
  UNIQ.forEach((s) => { if (s.code !== 'NOCLK') W.SHEETS[s.clock_ss_id || 'LOCAL'] = W.SHEETS[s.clock_ss_id || 'LOCAL'] || { requests: [], leave: [], roster: [] }; });
  const days = []; for (let d = 25; d <= 31; d++) days.push('2026-10-' + d); for (let d = 1; d <= 30; d++) days.push('2026-11-' + String(d).padStart(2, '0')); for (let d = 1; d <= 10; d++) days.push('2026-12-' + String(d).padStart(2, '0'));
  for (let i = 0; i < n; i++) {
    const id = 'R' + i, name = '員' + i, home = pick(UNIQ).code;
    W.DB.master.push(FT({ emp_id: id, name: rnd() < 0.05 ? ' ' + name + ' ' : name, store: home, is_full_time: rnd() < 0.85 ? 'true' : 'false', active: rnd() < 0.95 ? 'true' : 'false' }));
    const others = rnd() < 0.3 ? [pick(UNIQ).code] : [];
    others.forEach((c) => W.DB[rnd() < 0.5 ? 'run' : 'input'].push({ ym: '2026-10', emp_id: id, store: c }));
    const sts = [home].concat(others);
    // 對照表：xmapMode 'none'＝空；'nosup'＝有列但沒有一列會算成支援（只有本店帳號、未確認、acct_only、計薪店別家、跨品牌、not_support、帳號在歷任單位裡）
    const homeRow = UNIQ.find((s) => s.code === home);
    if (xmapMode === 'nosup' && rnd() < 0.6) {
      W.DB.xmap.push(XM({ emp_no: 'N' + i, pay_store: home, acct_store: home, emp_id: id }));
      const other = pick(UNIQ.filter((s) => s.clock_ss_id && s.clock_ss_id !== homeRow.clock_ss_id));
      const kind = Math.floor(rnd() * 7), acct = 'A' + i;
      const row = XM({ emp_no: 'N' + i, pay_store: home, acct_store: other.code, emp_id: acct });
      if (kind === 0) row.state = 'suggested'; else if (kind === 1) row.acct_only = 'true'; else if (kind === 2) row.pay_store = pick(UNIQ.filter((s) => s.code !== home)).code;
      else if (kind === 3) row.not_support = true; else if (kind === 4) { row.acct_store = others[0] || home; } else if (kind === 5) row.state = 'rejected';
      else row.emp_no = 'X' + i;   // 編號不同＝別人
      W.DB.xmap.push(row);
      const sh = W.SHEETS[(UNIQ.find((s) => s.code === row.acct_store) || {}).clock_ss_id || 'LOCAL'];
      if (sh) for (let j = 0; j < 3; j++) sh.requests.push(RQ({ emp_id: acct, name: '另' + i, date: pick(days), hours: pick([1, 2, 4]) }));
    }
    const k = Math.floor(rnd() * 8);
    const sch = W.SCHED[id] = {};
    for (let j = 0; j < k; j++) {
      const st = pick(sts), row = UNIQ.find((s) => s.code === st), sh = W.SHEETS[row.clock_ss_id || 'LOCAL'], d = pick(days);
      if (!sh) continue;
      sch[d] = { t: pick(['W', 'W', 'H', 'R', 'L']) };
      const x = rnd();
      if (x < 0.4) sh.requests.push(RQ({ emp_id: id, name, date: d, hours: pick([0, 1, 1.5, 2, 3.25, 4, 8, -1, '']), status: pick(['approved', 'approved', 'pending', 'rejected', 'cancelled', 'voided']) }));
      else if (x < 0.7) sh.requests.push(RQ({ emp_id: id, name, kind: pick(['leave', 'leave', 'trip']), leave_type: pick(['補休', '補休', ' 補休 ', '特休假', '事假']), date: d, hours: pick([1, 2, 4, 4.5, 8, 0]), status: pick(['approved', 'pending', 'rejected', 'voided', 'cancelled']) }));
      else sh.leave.push(LV(d, rnd() < 0.1 ? name + ' ' : name, pick(['補休', '補休', '特休假', '病假']), pick([1, 2, 4, 4.5, 8, 0, ''])));
    }
  }
  return W;
}
const allBooks = `(function(){ var out = [];
  var mb = payCompMonthBook('2026-11'), mb10 = payCompMonthBook('2026-10'), pb = payCompPeriodBook('2026-10-29', '2026-12-05');
  payRead('master').forEach(function(e){ out.push([e.emp_id, mb.forEmp(e, e.store), mb10.forEmp(e, e.store), pb.forEmp(e, e.store), mb.empErr(e.emp_id)]); });
  out.push(handlePayrollCompCheck({ admin_key: 'ADM', ym: '2026-11' }));
  out.push(handlePayrollCompPeriod({ svcKey: 'SVC', from: '2026-11-01', to: '2026-11-28', roster: true }));
  out.push(payStoreList().map(function (s) { return payCompNegatives('2026-11', s.code).length; }));
  return out; })()`;
['none', 'nosup'].forEach((mode) => {
  const W = genWorld(N, mode);
  const o = run(P_OLD, W, allBooks), n = run(P_NEW, W, allBooks);
  chk(mode + '：' + N + ' 位（月帳 11／10 月、期間帳、empErr、payroll_comp_check、payroll_comp_period、鎖月負數名單）兩版逐位元組相同', JSON.stringify(n.out) === JSON.stringify(o.out), true);
  chk(mode + '：讀打卡表的順序逐筆相同（' + o.log.length + ' 次）', JSON.stringify(n.log) === JSON.stringify(o.log), true);
  const nz = o.out.slice(0, N).filter((x) => x[1].used_h > 0 || x[1].ot_h > 0).length;
  chk(mode + '：樣本有意義（11 月有加班或補休的人 > 200；對照表 ' + W.DB.xmap.length + ' 列）', nz > 200 && (mode === 'none' || W.DB.xmap.length > 500), true);
});
// 對照組：把 nosup 的對照改成真的支援帳號（第一種 → confirmed、同組），比對要抓得到差異，而且只有那些人變
(() => {
  const W = genWorld(600, 'nosup');
  const sup = {};
  W.DB.xmap.forEach((x) => { if (x.state === 'suggested') { x.state = 'confirmed'; const h = W.DB.master.find((m) => 'N' + m.emp_id.slice(1) === x.emp_no); if (h) sup[h.emp_id] = true; } });
  const o = run(P_OLD, W, allBooks).out, n = run(P_NEW, W, allBooks).out;
  const diffIds = o.slice(0, 600).filter((x, i) => JSON.stringify(x) !== JSON.stringify(n[i])).map((x) => x[0]);
  chk('對照組（未確認改成已確認）：抓得到差異，而且變的人都是有支援帳號的人', [diffIds.length > 0, diffIds.every((id) => sup[id])], [true, true]);
})();

/* ═══ 9) 外部審查第一輪（2026-12-01）四個擋項＋可見性＋驗收員發現 ═══ */
console.log('\n══ 9) 外部審查第一輪 ══');
// 擋項 1：同一天本店 2 小時審核中申請（還沒進 leave）＋支援店 2 小時 leave（沒有申請）＋支援帳號加班 3
const W9a = clone(W1);
W9a.SHEETS['S-HQ'] = { requests: [RQ({ kind: 'leave', leave_type: '補休', date: '2026-11-03', hours: 2, status: 'pending' })], leave: [], roster: [{ emp_id: 'Z10', name: '甲員' }] };
W9a.SHEETS['S-LZL'] = { requests: [LZ({ date: '2026-11-04', hours: 3 })], leave: [LV('2026-11-03', '甲員', '補休', 2)], roster: [{ emp_id: 'LZ13', name: '甲員' }] };
// 手算：兩份打卡表各自取大：總部 11/03 申請 2；六張犁 11/03 leave 2 → 4；加班 3 → −1
chk('擋項1：本店申請 2＋支援店 leave 2 同一天＝補休 4、餘額 −1（月帳／期間帳）', [book(P_NEW, W9a, '2026-11', 'Z10'), pbook(P_NEW, W9a, '2026-11-01', '2026-11-28', 'Z10').slice(0, 3)], [[3, 4, -1], [3, 4, -1]]);
chk('擋項1：鎖月 comp_negative', finComp(P_NEW, W9a, '2026-11', 'MZTHQ')[0], 'comp_negative');
const W9b = clone(W9a);   // 同一份表（支援店）裡申請 2＋leave 2 同一天仍只算一次
W9b.SHEETS['S-LZL'].requests.push(LZ({ kind: 'leave', leave_type: '補休', date: '2026-11-03', hours: 2 }));
chk('擋項1：同一份表內申請與 leave 同天照舊取大（六張犁 2，不是 4）→ 補休 2＋2＝4', book(P_NEW, W9b, '2026-11', 'Z10'), [3, 4, -1]);
// 鏡像列：總部 leave 有六張犁那筆補休的鏡像（mirror_src＝MZTLZL）→ 不算；六張犁正本照算一次
const W9c = clone(W9b); W9c.SHEETS['S-HQ'] = { requests: [], leave: [LV('2026-11-03', '甲員', '補休', 2, 'MZTLZL')], roster: [] };
chk('擋項1×鏡像列：總部的鏡像列不算、六張犁正本算一次 → 補休 2（不是 4）', book(P_NEW, W9c, '2026-11', 'Z10'), [3, 2, 1]);
// 加班跨店同一天：休息日本店 2＋支援店 3 → 同日合計只算前 2（跟薪資同一套，合併是對的）
const W9d = clone(W1); W9d.SHEETS['S-HQ'] = { requests: [RQ({ date: '2026-11-07', hours: 2 })], leave: [], roster: [] };
W9d.SHEETS['S-LZL'] = { requests: [LZ({ date: '2026-11-07', hours: 3 })], leave: [], roster: [] }; W9d.SCHED = { Z10: { '2026-11-07': { t: 'H' } } };
chk('加班跨店同一天休息日：2＋3 合計只算前 2', book(P_NEW, W9d, '2026-11', 'Z10'), [2, 0, 2]);
// 擋項 2：支援店分頁不存在
const W9e = clone(W1); W9e.MISSING = ['S-LZL|leave'];
const f9e = bookFull(P_NEW, W9e, '2026-11', 'Z10').out;
chk('擋項2：支援店 leave 分頁不存在 → incomplete、xErrIds、鎖月 recheck_failed', [f9e.c.incomplete, f9e.xErr, finComp(P_NEW, W9e, '2026-11', 'MZTHQ')[0]], [true, ['Z10'], 'recheck_failed']);
const W9f = clone(W1); W9f.MISSING = ['S-LZL|roster'];
chk('擋項2：名冊分頁不存在（有補休 leave 列要對）→ incomplete', bookFull(P_NEW, W9f, '2026-11', 'Z10').out.c.incomplete, true);
const W9g = clone(W1); W9g.MISSING = ['S-LZL|requests'];
chk('擋項2：申請分頁不存在 → incomplete（期間帳也標）', [bookFull(P_NEW, W9g, '2026-11', 'Z10').out.c.incomplete, pbook(P_NEW, W9g, '2026-11-01', '2026-11-28', 'Z10')[3]], [true, true]);
const W9h = clone(W1); W9h.SHEETS['S-LZL'].leave = [];
chk('擋項2：分頁在、只是沒有列 → 不標（照算）', 'incomplete' in bookFull(P_NEW, W9h, '2026-11', 'Z10').out.c, false);
const W9i = clone(W1); W9i.MISSING = ['S-HQ|leave']; W9i.DB.xmap = [];
const q9i = `(function(){ var b = payCompMonthBook('2026-11'); return [b.forEmp(payRead('master')[0], 'MZTHQ'), b.empErr('Z10')]; })()`;
chk('擋項2：歷任單位（舊路）分頁不存在 → 跟基準逐位元組相同（不標）', JSON.stringify(run(P_NEW, W9i, q9i).out) === JSON.stringify(run(P_OLD, W9i, q9i).out), true);
// 擋項 3：預設店留空（LOCAL）＋另一個同組代號明填同一份試算表 ID
const ST3 = STORES.concat([{ code: 'SSLX', name: '小辛辣另一代號', clock_ss_id: 'S-SELF', support_group: 'sxl' }]);
const W9j = { DB: { master: [FT({ emp_id: 'Z20', name: '戊員', store: 'SSLGF' })], run: [], input: [], store: ST3,
  xmap: [XM({ emp_no: 'E20', pay_store: 'SSLGF', acct_store: 'SSLGF', emp_id: 'Z20' }), XM({ emp_no: 'E20', pay_store: 'SSLGF', acct_store: 'SSLX', emp_id: 'A13' })] }, SHEETS: {} };
W9j.SHEETS.LOCAL = W9j.SHEETS['S-SELF'] = { requests: [RQ({ emp_id: 'A13', name: '戊員', date: '2026-11-05', hours: 2 })], leave: [], roster: [] };
const q9j = `(function(){ payClockSS = function (st) { return payStore(st) === PAY_DEFAULT_STORE ? { getId: function () { return 'S-SELF'; } } : null; };
  var c = payCompMonthBook('2026-11').forEmp(payRead('master')[0], 'SSLGF'); return [c.ot_h, c.used_h, c.balance_h]; })()`;
chk('擋項3：LOCAL 與明填同一份 ID：同一張加班單只算一次（基準 2、這一版 2，不是 4）', [run(P_OLD, W9j, q9j).out, run(P_NEW, W9j, q9j).out], [[2, 0, 2], [2, 0, 2]]);
// 擋項 4：薪資試算表沒有 payroll_xmap 分頁 → 不讀、不建（payRead('xmap') 會建分頁寫表頭）
const q9k = `(function(){ getSS = function () { return { getSheetByName: function (n) { return n === PAY_SHEET_NAME.xmap ? null : {}; } }; };
  var r = handlePayrollCompPeriod({ svcKey: 'SVC', from: '2026-11-01', to: '2026-11-28' }); return r.ok; })()`;
const r9k = run(P_NEW, W1, q9k);
chk('擋項4：沒有 xmap 分頁 → payroll_comp_period 照回 ok、完全沒有 payRead(\'xmap\')（不建表）、Z10 照舊只算歷任單位', [r9k.out, r9k.pr.indexOf('xmap') >= 0], [true, false]);
chk('擋項4：沒有 xmap 分頁時跟基準逐位元組相同', JSON.stringify(run(P_NEW, W1, q9k.replace('return r.ok;', 'return r;')).out) === JSON.stringify(run(P_OLD, W1, q9k.replace('return r.ok;', 'return r;')).out), true);
// 可見性：payroll_comp_check 帶 incomplete；日別查詢丟例外（有支援帳號）→ incomplete
const r9l = run(P_NEW, W5, `handlePayrollCompCheck({ admin_key: 'ADM', ym: '2026-11' }).stores.filter(function (s) { return s.store === 'MZTHQ'; })`).out;
chk('可見性：payroll_comp_check 讀不全的店多帶 incomplete:[工號]', r9l.map((x) => x.incomplete), [['Z10']]);
const thr = `paySchedMonth_ = function () { throw new Error('班表讀不到'); };`;
chk('可見性：有支援帳號、日別查詢丟例外 → 月帳／期間帳都標 incomplete', [
  run(P_NEW, W1, `(function(){ ${thr} return !!payCompMonthBook('2026-11').forEmp(payRead('master')[0], 'MZTHQ').incomplete; })()`).out,
  run(P_NEW, W1, `(function(){ ${thr} return !!payCompPeriodBook('2026-11-01', '2026-11-28').forEmp(payRead('master')[0], 'MZTHQ').incomplete; })()`).out], [true, true]);
const W9m = clone(W1); W9m.DB.xmap = []; W9m.SHEETS['S-HQ'].requests.push(RQ({ date: '2026-11-05', hours: 2 }));
const q9m = `(function(){ ${thr} return payCompMonthBook('2026-11').forEmp(payRead('master')[0], 'MZTHQ'); })()`;
chk('可見性：沒有支援帳號的人日別丟例外 → 跟基準逐位元組相同（不標）', JSON.stringify(run(P_NEW, W9m, q9m).out) === JSON.stringify(run(P_OLD, W9m, q9m).out), true);
// 驗收員：對照表已確認但 emp_id 空白 → 不納入
const W9n = clone(W1); W9n.DB.xmap[1].emp_id = '';
W9n.SHEETS['S-LZL'].requests.push(RQ({ emp_id: '', name: '某人', date: '2026-11-09', hours: 9 }), RQ({ emp_id: '', name: '某人', kind: 'leave', leave_type: '補休', date: '2026-11-10', hours: 2 }));
chk('驗收員：對照表帳號代號空白 → 不納入（emp_id 空白的單不會算給這位）', book(P_NEW, W9n, '2026-11', 'Z10'), [0, 1, -1]);

/* ═══ 8) 改動範圍：只動補休帳與鎖月那幾支，薪資計算一行沒碰 ═══ */
console.log('\n══ 8) 改動範圍 ══');
const fnMap = (src) => {   // 頂層 function 名稱 → 原始碼（到下一個頂層 function／var 為止）
  const o = {}, re = /^function ([A-Za-z0-9_$]+)\s*\(/gm; let m; const idx = [];
  while ((m = re.exec(src))) idx.push([m[1], m.index]);
  idx.forEach(([n, i], k) => { o[n] = src.slice(i, k + 1 < idx.length ? idx[k + 1][1] : src.length).replace(/\n\/\*[\s\S]*$/, ''); });
  return o;
};
const FO = fnMap(P_OLD), FN = fnMap(P_NEW);
const changed = Object.keys(FN).filter((n) => FO[n] !== FN[n]).sort();
chk('有改或新增的頂層函式只有這幾支', changed, ['handlePayrollCompPeriod', 'handlePayrollFinalize', 'payClockMissing_', 'payClockRead', 'payCompCheckAll_', 'payCompMonthBook', 'payCompPeriodBook',
  'payCompUsedRows_', 'payCompXmapRows_', 'payCompXsupBy_', 'payCompXsupRows_', 'payCompXsup_', 'payNextYm_']);
chk('payClockRead 只多一行「分頁不存在記下來」（拿掉後跟基準相同，回傳值不變）', FN.payClockRead.replace(/\n  else if \(ss\) PAY_CLOCK_MISSING\[key\] = true;/, '') === FO.payClockRead, true);
chk('沒有刪掉任何函式', Object.keys(FO).filter((n) => !(n in FN)), []);
const eng = (s) => s.slice(s.indexOf('function payR0'), s.indexOf('/* ═══════════════════ Handlers'));
chk('薪資計算引擎區段（payR0～Handlers，含 payCalcOne、payOtDailySum、paySupportAutoCore_）逐位元組相同', eng(P_NEW) === eng(P_OLD), true);
const fin = (s) => fnMap(s).handlePayrollFinalize;
chk('鎖月只多「支援店帳號讀不到 → recheck_failed」一段（拿掉那段後跟基準相同）',
  fin(P_NEW).replace(/\n    \/\* 支援店帳號那段沒讀全[\s\S]*?請再按一次' };/, '') === fin(P_OLD), true);
['handlePayrollCalc', 'handlePayrollMonth', 'handlePayrollInputs', 'payInputsBase', 'payCollect', 'payLockStale_'].forEach((n) =>
  chk(n + ' 沒有改、也沒有呼叫補休帳', [FO[n] === FN[n], /payCompMonthBook|payCompXsup_|payCompUsedRows_/.test(FN[n] || '')], [true, false]));

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
