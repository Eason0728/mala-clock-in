/* 薪資頁「儲存主檔」遇到背景「同仁名單自動同步」在途（2026-12-04，fix/save-master-wait-sync）——不開瀏覽器，抓 payroll.html 的函式原文丟進 vm 實跑。
 * 以前：autoSyncMaster 的 wpost 在途時 WRITING>0，saveMaster 第一行 loadingStop() 擋掉——只閃一下「存取中…」、沒送出、之後也不補存。
 * 現在：擋住的唯一原因是這支同步時，按鈕停用顯示「存取中…」，等同步「寫入結束＋結果併進 MASTER」都做完，再送一次（送的是併入後的 MASTER，含使用者還沒存的編輯）。
 *   A 同步中按儲存：同步完成後只送一次，內容含使用者編輯（改編號）與同步併入的新人、離職日、停用；成功顯示「✓ 存檔完成」
 *   B 連按兩次（有按鈕、沒按鈕）只送一次
 *   C 等待中切門市／月資料讀取開始／主檔被整份換掉 → 不送、按鈕還原、有提示
 *   D 其他原因照舊擋：月資料讀取在途、其他寫入在途 → 不等、不送、提示照舊
 *   E 沒有同步時行為與主線相同
 *   F 同步失敗：結果不明（逾時／斷線／壞回應／例外）→ 不送、MASTER_ST 作廢、提示；後端明確忙碌（沒寫入）／回 ok 但沒有 autosync → 照送
 * PAY_HTML_ROOT＝拿別的版本的 payroll.html 跑（改版前 origin/main 的目錄：A、B 應該紅）。 用法：node tests/save-master-wait-sync.test.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const T = fs.readFileSync(path.join(process.env.PAY_HTML_ROOT || ROOT, 'payroll.html'), 'utf8');
let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const ok = (c, n, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra))); };
function fnSrc(name) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(T);
  if (!m) return '';
  let d = 0, j = T.indexOf('{', m.index);
  for (; j < T.length; j++) { if (T[j] === '{') d++; else if (T[j] === '}' && --d === 0) break; }
  return T.slice(m.index, j + 1);
}
const clone = (x) => JSON.parse(JSON.stringify(x));
const defer = () => { let res; const p = new Promise((r) => { res = r; }); return { p, res }; };
const settle = () => new Promise((r) => setTimeout(r, 15));
const FN = ['readBusy', 'loadingStop', 'wpost', 'wakeWriteWaiters', 'writeIdle', 'writeFence', 'dataStop', 'saveFX', 'masterEditLock', 'saveMasterAfterSync', 'saveMaster', 'autoSyncMaster', 'autoSyncMaster1'];

const SYNC_OK = { ok: true, autosync: { added: [{ emp_id: 'N1', name: '新人', is_full_time: 'false', hire_date: '2026-12-01' }], changed: [{ emp_id: 'A', name: '甲', kind: 'leave', leave_date: '2026-12-03', old: '' }, { emp_id: 'B', name: '乙', kind: 'stop', leave_date: '2026-12-01', old: '' }], flags: [], recent: [] } };

function mk(o) {
  o = o || {};
  const log = { saves: [], syncs: 0, toasts: [], posts: [] };
  const SRV = { master: [{ emp_id: 'A', name: '甲', base: 1, active: 'true', leave_date: '' }, { emp_id: 'B', name: '乙', base: 2, active: 'true', leave_date: '' }, { emp_id: 'C', name: '丙', base: 3, active: 'true', leave_date: '' }] };
  const sync = defer();   // 同步的回應：測試自己決定何時、回什麼
  const ctx = { STORE: 'STORE' in o ? o.STORE : 'S', _ym: '2026-12', ym: () => ctx._ym, RES_GEN: {}, LOAD_INFLIGHT: null, BOOT_BUSY: 0, ONCE: {}, WRITING: 0, WRITE_WAITERS: [], MSYNC: null, MSYNC_RUN: null, MASTER_WAIT: false,
    MASTER: clone(SRV.master), MASTER_ST: 'STORE' in o ? o.STORE : 'S', SAVE_UNSURE_MSG: 'U', BR_BUSY: '系統忙碌，請稍後再試',
    setTimeout: (f, ms) => (ms >= 1000 ? 0 : setTimeout(f, ms)), clearTimeout, toast: (t) => log.toasts.push(t), syncCurStore: () => String(ctx.STORE || 'SSLGF').toUpperCase(),
    renderEmp: () => {}, renderAtt: () => {}, vClear: () => {},
    post: (a, body) => {
      log.posts.push(a + (body && body.mode ? ':' + body.mode : ''));
      if (a === 'payroll_master_set' && body && body.mode === 'autosync') { log.syncs++; return sync.p; }
      if (a === 'payroll_master_set') { log.saves.push(clone(body.master)); SRV.master = clone(body.master); return Promise.resolve({ ok: true }); }
      return Promise.resolve({ ok: true });
    } };
  // 假畫面：只記 #p-emp／#staffSync 有沒有被鎖（inert）、焦點在哪個欄位、blur 有沒有被叫
  const els = {}; ['p-emp', 'staffSync'].forEach((id) => { els[id] = { inert: false, locks: 0, style: { opacity: '' }, setAttribute(n) { if (n === 'inert') { this.inert = true; this.locks++; } }, removeAttribute(n) { if (n === 'inert') this.inert = false; } }; });
  const fld = { blurred: 0, closest: (sel) => (sel === '#p-emp' ? els['p-emp'] : null), blur() { this.blurred++; } };
  ctx.document = { getElementById: (id) => els[id] || null, activeElement: o.focus ? fld : null };
  ctx.els = els; ctx.fld = fld;
  vm.createContext(ctx);
  vm.runInContext(FN.map(fnSrc).join('\n'), ctx);
  const btn = () => ({ disabled: false, textContent: '儲存主檔', isConnected: true, cls: new Set(), classList: { add() {}, remove() {} } });
  return { ctx, log, SRV, sync, btn,
    startSync: () => ctx.autoSyncMaster(ctx.syncCurStore(), { store: ctx.syncCurStore(), staff: [] }) };
}
const SYNC_NOTHING = { ok: true, autosync: { added: [], changed: [], flags: [], recent: [] } };

(async () => {
  /* A 同步中按儲存 */
  {
    const t = mk(); const b = t.btn();
    const sp = t.startSync(); await settle();
    t.ctx.MASTER[2].emp_id = 'C2';   // 使用者在畫面上改了編號（還沒存；同步沒碰這一列）
    const sv = t.ctx.saveMaster(b); await settle();
    ok(t.log.saves.length === 0 && b.disabled === true && b.textContent === '存取中…', 'A1 同步中按儲存：先不送、按鈕停用顯示「存取中…」', { saves: t.log.saves.length, d: b.disabled, tx: b.textContent });
    ok(t.ctx.els['p-emp'].inert && t.ctx.els['staffSync'].inert && t.ctx.els['p-emp'].style.opacity === '.6', 'A1b 等待中：員工設定區塊與同仁名單比對區都被鎖（inert＋灰階）');
    t.sync.res(clone(SYNC_OK)); await sp; const r = await sv; await settle();
    ok(!t.ctx.els['p-emp'].inert && !t.ctx.els['staffSync'].inert && t.ctx.els['p-emp'].style.opacity === '', 'A2b 存完：解鎖');
    ok(t.log.saves.length === 1, 'A2 同步完成後只送一次', t.log.saves.length);
    const m = t.log.saves[0] || [], by = (id) => m.find((e) => e.emp_id === id);
    ok(!!by('C2') && !by('C'), 'A3 送出的內容含使用者改的編號（C→C2）', m.map((e) => e.emp_id));
    ok(!!by('N1') && by('N1').name === '新人', 'A4 同步併入的新人沒被蓋掉', m.map((e) => e.emp_id));
    ok(by('A') && by('A').leave_date === '2026-12-03', 'A5 同步填的離職日沒被蓋掉', by('A'));
    ok(by('B') && by('B').active === 'false', 'A6 同步停用的人沒被蓋掉', by('B'));
    ok(r === true && b.textContent === '✓ 存檔完成', 'A7 成功顯示「✓ 存檔完成」', { r, tx: b.textContent });
    ok(t.log.posts.join() === 'payroll_master_set:autosync,payroll_master_set', 'A8 請求順序：先同步、後儲存', t.log.posts);
  }
  /* A9 使用者剛好改了「同步要改的那一列」的編號：同步併不進去，送出會把後端剛寫的停用蓋掉 → 不送 */
  {
    const t = mk(); const b = t.btn();
    const sp = t.startSync(); await settle();
    t.ctx.MASTER[1].emp_id = 'B2';
    const sv = t.ctx.saveMaster(b); await settle();
    t.sync.res(clone(SYNC_OK)); await sp; const r = await sv; await settle();
    ok(r === false && t.log.saves.length === 0 && t.ctx.MASTER_ST === '' && t.log.toasts.includes('U') && b.textContent === '儲存主檔' && b.disabled === false, 'A9 同步要改的那一列被使用者改了編號：不送（免得蓋掉停用）、提示重新整理、按鈕還原', { r, n: t.log.saves.length, st: t.ctx.MASTER_ST });
  }
  /* B 連按兩次 */
  for (const withBtn of [true, false]) {
    const t = mk(); const b = withBtn ? t.btn() : null;
    const sp = t.startSync(); await settle();
    const s1 = t.ctx.saveMaster(b), s2 = t.ctx.saveMaster(b), s3 = t.ctx.saveMaster(b); await settle();
    t.sync.res(clone(SYNC_OK)); await sp; const rs = await Promise.all([s1, s2, s3]); await settle();
    ok(t.log.saves.length === 1 && rs[0] === true && rs[1] === false && rs[2] === false, 'B 連按三次只送一次（' + (withBtn ? '有' : '沒有') + '按鈕）', { n: t.log.saves.length, rs });
  }
  /* C 等待中環境變了 → 不送、按鈕還原、有提示 */
  const cases = [
    ['切了門市', (t) => { t.ctx.STORE = 'T'; }, 'U'],
    ['月資料開始讀取', (t) => { t.ctx.LOAD_INFLIGHT = { seq: 1, key: 'S|2026-12' }; }, '讀取中…'],
    ['MASTER 陣列被整份換掉', (t) => { t.ctx.MASTER = clone(t.SRV.master); }, 'U'],
    ['MASTER_ST 變成別店', (t) => { t.ctx.MASTER_ST = 'T'; }, 'U'],
    ['等的時候有別的寫入開始', (t) => { t.ctx.WRITING++; }, '存取中…'],
  ];
  for (const [name, mut, tip] of cases) {
    const t = mk(); const b = t.btn();
    const sp = t.startSync(); await settle();
    const sv = t.ctx.saveMaster(b); await settle();
    mut(t); t.log.toasts.length = 0;
    t.sync.res(clone(SYNC_OK)); await sp; const r = await sv; await settle();
    ok(t.log.saves.length === 0 && r === false, 'C 等待中' + name + '：不送', { n: t.log.saves.length, r });
    ok(!t.ctx.els['p-emp'].inert && !t.ctx.els['staffSync'].inert && t.ctx.els['p-emp'].locks === 1, 'C 等待中' + name + '：有鎖過、而且已解鎖');
    ok(b.disabled === false && b.textContent === '儲存主檔', 'C 等待中' + name + '：按鈕還原', { d: b.disabled, tx: b.textContent });
    ok(t.log.toasts.includes(tip), 'C 等待中' + name + '：提示「' + tip + '」（沒有默默丟掉）', t.log.toasts);
  }
  /* D 其他原因照舊擋 */
  {
    const t = mk(); const b = t.btn(); t.ctx.LOAD_INFLIGHT = { seq: 1, key: 'S|2026-12' };   // 月資料讀取在途（讀完會換掉 MASTER）
    const sp = t.startSync(); await settle();
    const r = await t.ctx.saveMaster(b); await settle();
    ok(t.ctx.els['p-emp'].locks === 0, 'D1c 照舊擋的路徑不鎖');
    ok(r === false && t.log.saves.length === 0 && b.disabled === false && b.textContent === '儲存主檔' && t.log.toasts.at(-1) === '讀取中…', 'D1 月資料讀取在途（同步也在跑）：照舊擋、不等、提示「讀取中…」', { r, tx: b.textContent, toasts: t.log.toasts });
    t.sync.res(clone(SYNC_NOTHING)); await sp; await settle();
    ok(t.log.saves.length === 0, 'D1b 同步結束後也沒有偷偷補送', t.log.saves.length);
  }
  {
    const t = mk(); const b = t.btn(); t.ctx.BOOT_BUSY = 1;
    const sp = t.startSync(); await settle();
    const r = await t.ctx.saveMaster(b); t.sync.res(clone(SYNC_NOTHING)); await sp; await settle();
    ok(r === false && t.log.saves.length === 0 && t.log.toasts.at(-1) === '讀取中…', 'D2 開頁載入中：照舊擋', t.log.toasts);
  }
  {
    const t = mk(); const b = t.btn();
    const sp = t.startSync(); await settle();
    t.ctx.WRITING++;   // 另一件寫入（例如存獎金）在途：WRITING=2
    const r = await t.ctx.saveMaster(b); await settle();
    ok(r === false && t.log.saves.length === 0 && b.disabled === false && b.textContent === '儲存主檔' && t.log.toasts.at(-1) === '存取中…', 'D3 另有其他寫入在途：照舊擋、不等、提示「存取中…」', { r, toasts: t.log.toasts });
    t.sync.res(clone(SYNC_NOTHING)); await sp; await settle();
    ok(t.log.saves.length === 0, 'D3b 同步結束後也沒有偷偷補送', t.log.saves.length);
  }
  {
    const t = mk(); const b = t.btn();   // 只有別的寫入在途（沒有同步）：照舊
    t.ctx.WRITING = 1;
    const r = await t.ctx.saveMaster(b);
    ok(r === false && t.log.saves.length === 0 && t.log.toasts.at(-1) === '存取中…', 'D4 沒有同步、別的寫入在途：照舊擋', t.log.toasts);
  }
  /* E 沒有同步：與主線相同 */
  {
    const t = mk(); const b = t.btn(); t.ctx.MASTER[0].base = 9;
    const r = await t.ctx.saveMaster(b); await settle();
    ok(t.ctx.els['p-emp'].locks === 0 && t.ctx.els['staffSync'].locks === 0, 'E0 沒有同步時的一般儲存：完全不鎖（與主線相同）');
    ok(r === true && t.log.saves.length === 1 && t.log.saves[0][0].base === 9 && b.textContent === '✓ 存檔完成' && t.log.posts.join() === 'payroll_master_set', 'E1 沒有同步：直接送一次、顯示「✓ 存檔完成」', { r, posts: t.log.posts });
    const t2 = mk(); t2.ctx.MASTER_ST = 'X';
    const r2 = await t2.ctx.saveMaster(t2.btn());
    ok(r2 === false && t2.log.saves.length === 0 && t2.log.toasts.at(-1) === 'U', 'E2 沒有同步、主檔來源不對：照舊擋並提示', t2.log.toasts);
  }
  /* F 同步失敗 */
  const fails = [
    ['逾時', (t) => t.sync.res({ ok: false, error: 'timeout', message: '等候逾時，請稍後再試' }), false],
    ['斷線', (t) => t.sync.res({ ok: false, error: 'network' }), false],
    ['回應壞掉', (t) => t.sync.res({ ok: false, error: 'bad_response' }), false],
    ['丟例外', (t) => { t.sync.rej(new Error('boom')); }, false],
    ['後端忙碌（明確沒寫入）', (t) => t.sync.res({ ok: false, error: 'busy', message: '薪資資料正在被另一台裝置儲存，請幾秒後再按一次' }), true],
    ['系統忙碌（代轉擋下、沒送到後端）', (t) => t.sync.res({ ok: false, error: '系統忙碌，請稍後再試' }), true],
    ['後端還沒有自動同步功能（回 ok、沒有 autosync）', (t) => t.sync.res({ ok: true }), true],
  ];
  for (const [name, fire, sends] of fails) {
    const t = mk(); const b = t.btn();
    t.sync.rej = (e) => { t.sync.res(Promise.reject(e)); };
    const sp = t.startSync(); await settle();
    t.ctx.MASTER[0].base = 9;
    const sv = t.ctx.saveMaster(b); await settle();
    fire(t); await sp.catch(() => {}); const r = await sv; await settle();
    ok(!t.ctx.els['p-emp'].inert && !t.ctx.els['staffSync'].inert && t.ctx.els['p-emp'].locks === 1, 'F 同步失敗（' + name + '）：有鎖過、而且已解鎖');
    if (sends) ok(r === true && t.log.saves.length === 1 && t.log.saves[0][0].base === 9 && t.ctx.MASTER_ST === 'S', 'F 同步失敗（' + name + '）：照常送出儲存', { r, n: t.log.saves.length });
    else ok(r === false && t.log.saves.length === 0 && t.ctx.MASTER_ST === '' && t.log.toasts.includes('U') && b.disabled === false && b.textContent === '儲存主檔',
      'F 同步結果不明（' + name + '）：不送、MASTER_ST 作廢、按鈕還原、提示重新整理', { r, n: t.log.saves.length, st: t.ctx.MASTER_ST, toasts: t.log.toasts });
  }
  {   // F 之後：使用者再按一次也不送（要重新整理讀回主檔）
    const t = mk(); const b = t.btn();
    t.sync.rej = (e) => { t.sync.res(Promise.reject(e)); };
    const sp = t.startSync(); await settle(); const sv = t.ctx.saveMaster(b); await settle();
    t.sync.res({ ok: false, error: 'timeout' }); await sp; await sv; await settle(); t.log.toasts.length = 0;
    const r = await t.ctx.saveMaster(b);
    ok(r === false && t.log.saves.length === 0 && t.log.toasts.at(-1) === 'U', 'F 結果不明之後再按：照樣不送（防止用舊畫面蓋掉後端已寫入的新人）', t.log.toasts);
  }
  /* H STORE 寫法與同步用的門市（syncCurStore 一律大寫、空字串＝SSLGF）不同：後端有寫入但併不進畫面 MASTER → 不送；後端沒寫入 → 照送 */
  for (const sName of ['mztjs', '']) {
    for (const wrote of [true, false]) {
      const t = mk({ STORE: sName }); const b = t.btn();
      const sp = t.startSync(); await settle();
      t.ctx.MASTER[0].base = 9;
      const sv = t.ctx.saveMaster(b); await settle();
      t.sync.res(clone(wrote ? SYNC_OK : SYNC_NOTHING)); await sp; const r = await sv; await settle();
      const tag = 'H STORE=' + JSON.stringify(sName) + '、後端' + (wrote ? '有' : '沒有') + '寫入';
      if (wrote) ok(r === false && t.log.saves.length === 0 && t.ctx.MASTER_ST === '' && t.log.toasts.includes('U') && b.disabled === false && b.textContent === '儲存主檔' && !t.ctx.MASTER.some((e) => e.emp_id === 'N1'),
        tag + '：併不進畫面 MASTER → 不送、MASTER_ST 作廢、提示、按鈕還原', { r, n: t.log.saves.length, st: t.ctx.MASTER_ST });
      else ok(r === true && t.log.saves.length === 1 && t.log.saves[0][0].base === 9, tag + '：照常送出', { r, n: t.log.saves.length });
    }
  }

  /* I 逐格表（外部審查第三輪）：同步會寫進 MASTER 的每一種動作 × 使用者同時做的事。每格都要「不掉資料、不謊報已存」：
       自動送出 → 送出的主檔同時含同步的結果與使用者的編輯、畫面顯示「✓ 存檔完成」；
       不自動送 → 沒有任何 payroll_master_set（儲存）、MASTER_ST 作廢、提示 SAVE_UNSURE_MSG、按鈕還原，而且使用者打的字還在畫面上。 */
  const mkRow = (id, name, o) => Object.assign({ emp_id: id, name, base: 1, active: 'true', leave_date: '' }, o || {});
  const ROWS = () => [mkRow('A', '甲'), mkRow('B', '乙'), mkRow('C', '丙')];
  const syncOf = (added, changed) => ({ ok: true, autosync: { added: added || [], changed: changed || [], flags: [], recent: [] } });
  const NEW = { emp_id: 'N1', name: '新人', is_full_time: 'false', hire_date: '2026-12-01' };
  const LV = (id, name, to, old) => ({ emp_id: id, name, kind: 'leave', leave_date: to, old: old || '' });
  const ST = (id, name, last) => ({ emp_id: id, name, kind: 'stop', leave_date: last, old: '' });
  // [名稱, 同步回應, 使用者動作（在同步開始前 pre 或同步期間 dur）, 期望：'send' 或 'hold'，送出後檢查／沒送時檢查]
  const GRID = [
    ['新人×使用者新增同編號列（自動編號撞上）', syncOf([NEW]), { dur: (c) => { c.MASTER.push(mkRow('N1', '手動新增')); } }, 'hold', (c) => c.MASTER.filter((e) => e.emp_id === 'N1').length === 1 && c.MASTER.find((e) => e.emp_id === 'N1').name === '手動新增'],
    ['新人×同編號列在同步開始前就加好（沒存）', syncOf([NEW]), { pre: (c) => { c.MASTER.push(mkRow('N1', '手動新增')); } }, 'hold', () => true],
    ['新人×使用者新增不同編號列', syncOf([NEW]), { dur: (c) => { c.MASTER.push(mkRow('N9', '手動新增')); } }, 'send', (m) => !!m.find((e) => e.emp_id === 'N1') && !!m.find((e) => e.emp_id === 'N9')],
    ['新人×使用者改了別人的編號', syncOf([NEW]), { dur: (c) => { c.MASTER[2].emp_id = 'C2'; } }, 'send', (m) => !!m.find((e) => e.emp_id === 'N1') && !!m.find((e) => e.emp_id === 'C2')],
    ['離職日×使用者在同步期間改成第三個值', syncOf([], [LV('A', '甲', '2026-12-03')]), { dur: (c) => { c.MASTER[0].leave_date = '2026-12-20'; } }, 'hold', (c) => c.MASTER[0].leave_date === '2026-12-20'],
    ['離職日×使用者在同步開始前就改好沒存（第三個值）', syncOf([], [LV('A', '甲', '2026-12-03')]), { pre: (c) => { c.MASTER[0].leave_date = '2026-12-20'; } }, 'hold', (c) => c.MASTER[0].leave_date === '2026-12-20'],
    ['離職日×後端原本有日期、使用者改成別的日期', syncOf([], [LV('A', '甲', '2026-12-03', '2026-12-01')]), { pre: (c) => { c.MASTER[0].leave_date = '2026-12-01'; }, dur: (c) => { c.MASTER[0].leave_date = '2026-12-20'; } }, 'hold', (c) => c.MASTER[0].leave_date === '2026-12-20'],
    ['離職日×後端原本有日期、使用者清空', syncOf([], [LV('A', '甲', '2026-12-03', '2026-12-01')]), { pre: (c) => { c.MASTER[0].leave_date = '2026-12-01'; }, dur: (c) => { c.MASTER[0].leave_date = ''; } }, 'hold', (c) => c.MASTER[0].leave_date === ''],
    ['離職日×使用者改成跟同步一樣', syncOf([], [LV('A', '甲', '2026-12-03')]), { dur: (c) => { c.MASTER[0].leave_date = '2026-12-03'; } }, 'send', (m) => m[0].leave_date === '2026-12-03'],
    ['離職日×使用者沒動（畫面＝後端原值）', syncOf([], [LV('A', '甲', '2026-12-03', '2026-12-01')]), { pre: (c) => { c.MASTER[0].leave_date = '2026-12-01'; } }, 'send', (m) => m[0].leave_date === '2026-12-03'],
    ['離職日×使用者改編號（找不到那一列）', syncOf([], [LV('A', '甲', '2026-12-03')]), { dur: (c) => { c.MASTER[0].emp_id = 'A2'; } }, 'hold', (c) => c.MASTER[0].emp_id === 'A2' && c.MASTER[0].leave_date === ''],
    ['離職日×該列不見了（目前畫面沒有刪列功能，仍守住）', syncOf([], [LV('A', '甲', '2026-12-03')]), { dur: (c) => { c.MASTER.splice(0, 1); } }, 'hold', (c) => c.MASTER.length === 2],
    ['離職日×別列借走了那個編號（同編號兩列）', syncOf([], [LV('A', '甲', '2026-12-03')]), { dur: (c) => { c.MASTER[2].emp_id = 'A'; } }, 'hold', () => true],
    ['離職日×使用者把那列編號讓給另一個人（姓名對不上）', syncOf([], [LV('A', '甲', '2026-12-03')]), { dur: (c) => { c.MASTER[0].emp_id = 'A2'; c.MASTER[2].emp_id = 'A'; } }, 'hold', () => true],
    ['離職日×使用者改了同一列的別格（底薪）', syncOf([], [LV('A', '甲', '2026-12-03')]), { dur: (c) => { c.MASTER[0].base = 77; } }, 'send', (m) => m[0].leave_date === '2026-12-03' && m[0].base === 77],
    ['停用×使用者沒動', syncOf([], [ST('B', '乙', '2026-12-01')]), {}, 'send', (m) => m[1].active === 'false'],
    ['停用×使用者自己取消在職（同一格、結果一樣）', syncOf([], [ST('B', '乙', '2026-12-01')]), { dur: (c) => { c.MASTER[1].active = 'false'; } }, 'send', (m) => m[1].active === 'false'],
    ['停用×使用者改編號', syncOf([], [ST('B', '乙', '2026-12-01')]), { dur: (c) => { c.MASTER[1].emp_id = 'B2'; } }, 'hold', (c) => c.MASTER[1].emp_id === 'B2'],
    ['停用×該列不見了', syncOf([], [ST('B', '乙', '2026-12-01')]), { dur: (c) => { c.MASTER.splice(1, 1); } }, 'hold', (c) => c.MASTER.length === 2],
    ['停用×使用者改了同一列的離職日（沒有離職日異動：同步時畫面＝後端）', syncOf([], [ST('B', '乙', '2026-12-01')]), { dur: (c) => { c.MASTER[1].leave_date = '2026-12-09'; } }, 'send', (m) => m[1].active === 'false' && m[1].leave_date === '2026-12-09'],
    ['停用（含離職日）×使用者把離職日改成第三個值', syncOf([], [LV('B', '乙', '2026-12-01'), ST('B', '乙', '2026-12-01')]), { dur: (c) => { c.MASTER[1].leave_date = '2026-12-09'; } }, 'hold', (c) => c.MASTER[1].leave_date === '2026-12-09'],
    ['新人＋離職＋停用同時、使用者都沒動', syncOf([NEW], [LV('A', '甲', '2026-12-03'), ST('B', '乙', '2026-12-01')]), {}, 'send', (m) => !!m.find((e) => e.emp_id === 'N1') && m[0].leave_date === '2026-12-03' && m[1].active === 'false'],
  ];
  for (const [name, resp, act, want, chk] of GRID) {
    const t = mk(); t.ctx.MASTER = ROWS(); const b = t.btn();
    if (act.pre) act.pre(t.ctx);
    const sp = t.startSync(); await settle();
    const sv = t.ctx.saveMaster(b); await settle();
    if (act.dur) act.dur(t.ctx);
    t.log.toasts.length = 0;
    t.sync.res(clone(resp)); await sp; const r = await sv; await settle();
    ok(!t.ctx.els['p-emp'].inert && !t.ctx.els['staffSync'].inert && t.ctx.els['p-emp'].locks === 1, 'I ' + name + '：有鎖過、而且已解鎖');
    if (want === 'send') {
      const m = t.log.saves[0] || [];
      ok(r === true && t.log.saves.length === 1 && chk(m) === true && b.textContent === '✓ 存檔完成', 'I ' + name + '：自動送出一次、內容含同步結果與使用者編輯、顯示存檔完成', { r, n: t.log.saves.length, m, tx: b.textContent });
    } else {
      ok(r === false && t.log.saves.length === 0 && t.ctx.MASTER_ST === '' && t.log.toasts.includes('U') && b.disabled === false && b.textContent === '儲存主檔' && chk(t.ctx) === true, 'I ' + name + '：不送、MASTER_ST 作廢、提示、按鈕還原、使用者打的字還在', { r, n: t.log.saves.length, st: t.ctx.MASTER_ST, toasts: t.log.toasts, tx: b.textContent });
    }
  }
  {   // I 沒有人在等存檔：既有行為不變（同步值照樣併進畫面、不動 MASTER_ST）
    const t = mk(); t.ctx.MASTER = ROWS(); t.ctx.MASTER[0].leave_date = '2026-12-20';
    const sp = t.startSync(); await settle(); t.sync.res(clone(syncOf([NEW], [LV('A', '甲', '2026-12-03'), ST('B', '乙', '2026-12-01')]))); await sp; await settle();
    ok(t.log.saves.length === 0 && t.ctx.MASTER_ST === 'S' && t.ctx.MASTER[0].leave_date === '2026-12-03' && t.ctx.MASTER[1].active === 'false' && t.ctx.MASTER.some((e) => e.emp_id === 'N1'), 'I 沒有人在等存檔：同步照舊併入（含蓋掉離職日，與主線相同）、不送、不動 MASTER_ST', { st: t.ctx.MASTER_ST, m: t.ctx.MASTER });
  }
  /* J 按下儲存時欄位還有焦點（Safari 點按鈕不會移走焦點）：鎖之前先 blur 讓它提交；沒有焦點在員工設定就不動 */
  {
    const t = mk({ focus: true }); const sp = t.startSync(); await settle(); const sv = t.ctx.saveMaster(t.btn()); await settle();
    t.sync.res(clone(SYNC_NOTHING)); await sp; await sv; await settle();
    ok(t.ctx.fld.blurred === 1 && t.log.saves.length === 1, 'J 欄位還有焦點時按儲存：鎖之前先 blur（提交最後打的字）、照常送出', { b: t.ctx.fld.blurred, n: t.log.saves.length });
    const t2 = mk(); const sp2 = t2.startSync(); await settle(); const sv2 = t2.ctx.saveMaster(t2.btn()); await settle();
    t2.sync.res(clone(SYNC_NOTHING)); await sp2; await sv2; await settle();
    ok(t2.ctx.fld.blurred === 0, 'J2 焦點不在員工設定：不動');
  }
  {   // K 送出時丟例外（假的 post 對儲存 reject）：saveFX 接住；解鎖仍要發生
    const t = mk(); const orig = t.ctx.post; t.ctx.post = (a, body) => (a === 'payroll_master_set' && !(body && body.mode) ? Promise.reject(new Error('boom')) : orig(a, body));
    const sp = t.startSync(); await settle(); const sv = t.ctx.saveMaster(t.btn()); await settle();
    t.sync.res(clone(SYNC_NOTHING)); await sp; const r = await sv.catch(() => 'threw'); await settle();
    ok(!t.ctx.els['p-emp'].inert && !t.ctx.els['staffSync'].inert && t.ctx.els['p-emp'].locks === 1, 'K 送出時丟例外：已解鎖（finally）', { r });
  }
  /* G 同步結束後 MSYNC_RUN 一定清掉、WRITING 歸零（不卡死） */
  {
    const t = mk(); const sp = t.startSync(); await settle(); t.sync.res(clone(SYNC_OK)); await sp; await settle();
    ok(t.ctx.MSYNC_RUN === null && t.ctx.WRITING === 0 && t.ctx.MASTER_WAIT === false, 'G 同步結束：MSYNC_RUN 清掉、WRITING 歸零、沒有殘留等待旗標', { run: t.ctx.MSYNC_RUN, w: t.ctx.WRITING });
  }
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通過、' + fail + ' 失敗');
  finished = true; process.exitCode = fail ? 1 : 0;
})();
