// 薪資頁「出勤紀錄表」📎（payroll_attach_get）套用「申請人＝上傳者」（2026-12-22，包 B）。
// ATTACH_OWNER_ON 沒設＝與舊版（ATTACH_BASE，預設 31457a0）逐欄相同；log＝照給＋ATT_NOTE.OWNER_PAY 計數；1＝只有「這家店有一張算數的已核准單」才給。
// 只取 Payroll.gs 的 handlePayrollAttachGet 那一個函式放進沙盒（配 LineHub.gs 真函式）；門市範圍擋（payScopeGuard_）在 payroll-scope.test.js。人名、工號、店代碼一律虛構。
'use strict';
const assert = require('assert');
const { world, defaultSheets, uidOf, R, gitShow, PNG, vm } = require('./helpers/attach-world');
const fnOf = (src) => { const m = /^function handlePayrollAttachGet\b[\s\S]*?^}/m.exec(src); assert.ok(m, '找不到 handlePayrollAttachGet'); return m[0]; };
const NEWLH = R('apps-script/LineHub.gs'), OLDLH = gitShow('apps-script/LineHub.gs');
const NEWPAY = fnOf(R('apps-script/Payroll.gs')), OLDPAY = fnOf(gitShow('apps-script/Payroll.gs'));
let n = 0, bad = 0;   // ATTACH_KEEP_GOING=1：失敗也繼續跑完（拿舊版證明新測試不是空的），結束碼仍非 0
const ok = (name, fn) => { try { fn(); n++; console.log('✓ ' + name); } catch (e) { if (!process.env.ATTACH_KEEP_GOING) { console.error('✗ ' + name); throw e; } bad++; console.log('✗ ' + name + '  ← ' + String(e && e.message).split('\n')[0].slice(0, 90)); } };
const eq = assert.deepStrictEqual;
const reqRow = (id, emp, att, status) => ({ id, emp_id: emp, attach_id: att, status: status || 'approved', date: '2026-12-20' });
// 薪資店代號 → 打卡試算表：SSLGF＝光復本表；MZTHQ、SSLHQ 兩個代號都對到同一份總部打卡表；MZTCF＝央廚；MZTNO＝沒連打卡
const CLOCK = { SSLGF: 'SS_GF', MZTHQ: 'SS_HQ', SSLHQ: 'SS_HQ', MZTCF: 'SS_CF' };

function setup(lhSrc, paySrc, wo) {
  const w = world(lhSrc, wo), sb = w.sb, rd = (id, sh) => (w.sheets[id] && w.sheets[id][sh]) || [];
  sb.checkAdmin = (b) => b && b.admin_key === 'ADM';
  sb.payStore = (s) => String(s || 'SSLGF');
  sb.payHasClock = (st) => !!CLOCK[st];
  sb.payClockSS = (st, soft) => { if (!CLOCK[st]) { if (soft) return null; throw new Error('no clock'); } return w.ssOf(CLOCK[st]); };
  sb.payClockRead = (st, sheet) => { w.log.push(['clockRead', st, sheet]); return rd(CLOCK[st], sheet).map((r) => Object.assign({}, r)); };
  vm.runInContext(paySrc, sb);
  return { w, get: (b) => JSON.parse(JSON.stringify(sb.handlePayrollAttachGet(Object.assign({ admin_key: 'ADM' }, b)))) };
}
function ready(lhSrc, paySrc, rowsBy, props, wo) {
  const s = setup(lhSrc, paySrc, wo), w = s.w;
  const r = w.put({ id_token: 'TOK_V', data_url: PNG }); assert.strictEqual(r.ok, true);
  const rows = rowsBy(r.attach_id); Object.keys(rows).forEach((ss) => { w.sheets[ss].requests = rows[ss]; });
  Object.keys(props || {}).forEach((k) => { w.props[k] = props[k]; });
  return { s, w, F: r.attach_id };
}
const mode = (w, v) => { if (v === undefined) delete w.props.ATTACH_OWNER_ON; else w.props.ATTACH_OWNER_ON = v; };

ok('案例6：會計看光復 R2（偽造）那列的📎：同店有 R1（V 本人的已核准單）算數 → 給', () => {
  const { s, w, F } = ready(NEWLH, NEWPAY, (F) => ({ SS_GF: [reqRow('R001', 'G09', F), reqRow('R002', 'G03', F)] }), { ATTACH_OWNER_ON: '1' });
  assert.strictEqual(s.get({ store: 'SSLGF', attach_id: F }).ok, true);
});
ok('只有偽造列（X 的單）→ not_found；本人單還在審核中（不是已核准）也不算 → not_found', () => {
  let { s, F } = ready(NEWLH, NEWPAY, (F) => ({ SS_GF: [reqRow('R002', 'G03', F)] }), { ATTACH_OWNER_ON: '1' });
  eq(s.get({ store: 'SSLGF', attach_id: F }), { ok: false, error: 'not_found' });
  ({ s, F } = ready(NEWLH, NEWPAY, (F) => ({ SS_GF: [reqRow('R001', 'G09', F, 'pending'), reqRow('R002', 'G03', F)] }), { ATTACH_OWNER_ON: '1' }));
  eq(s.get({ store: 'SSLGF', attach_id: F }), { ok: false, error: 'not_found' });
});
ok('案例7：X 在 cf 偽造 R3(C05) 帶 F → cf 的會計看 → not_found', () => {
  const { s, F } = ready(NEWLH, NEWPAY, (F) => ({ SS_CF: [reqRow('R003', 'C05', F)] }), { ATTACH_OWNER_ON: '1' });
  eq(s.get({ store: 'MZTCF', attach_id: F }), { ok: false, error: 'not_found' });
});
ok('案例9（薪資版）：上傳後才加入的支援帳號 C17（同一支 LINE）在 cf → 認得 → 給', () => {
  const sh = defaultSheets(), cfRoster = sh.SS_CF.roster; sh.SS_CF.roster = [];
  const s = setup(NEWLH, NEWPAY), w = s.w; Object.assign(w.sheets, sh);
  const F = w.put({ id_token: 'TOK_V', data_url: PNG }).attach_id; sh.SS_CF.roster = cfRoster; sh.SS_CF.requests = [reqRow('R005', 'C17', F)]; mode(w, '1');
  assert.strictEqual(s.get({ store: 'MZTCF', attach_id: F }).ok, true);
});
ok('總部兩個薪資代號（MZTHQ、SSLHQ）都對到同一份打卡表、店代碼 hq：H01 傳的檔、同店的單算數', () => {
  const sh = defaultSheets(); const s = setup(NEWLH, NEWPAY), w = s.w; Object.assign(w.sheets, sh);
  w.sb.verifyLineIdToken_ = (t) => (t === 'TOK_H' ? uidOf('H') : null);
  const F = w.put({ id_token: 'TOK_H', data_url: PNG }).attach_id;
  eq(JSON.parse(w.files[F].desc.slice(8)).a, [['hq', 'H01']]);
  sh.SS_HQ.requests = [reqRow('R201', 'H01', F)]; mode(w, '1');
  ['MZTHQ', 'SSLHQ'].forEach((c) => assert.strictEqual(s.get({ store: c, attach_id: F }).ok, true, c));
  sh.SS_HQ.requests = [reqRow('R202', 'H09', F)];   // 偽造（H09 不是上傳者）
  ['MZTHQ', 'SSLHQ'].forEach((c) => eq(s.get({ store: c, attach_id: F }), { ok: false, error: 'not_found' }, c));
});
ok('舊檔（沒有標記）→ 照舊，on 也給', () => {
  const s = setup(NEWLH, NEWPAY), w = s.w, f = w.mkFile('OLDFILE0123456789', ''); w.sheets.SS_GF.requests = [reqRow('R002', 'G03', f.id)]; mode(w, '1');
  assert.strictEqual(s.get({ store: 'SSLGF', attach_id: f.id }).ok, true);
});
ok('log：照給；偽造列才計 OWNER_PAY；算數的單不計', () => {
  let { s, w, F } = ready(NEWLH, NEWPAY, (F) => ({ SS_GF: [reqRow('R002', 'G03', F)] }), { ATTACH_OWNER_ON: 'log' });
  assert.strictEqual(s.get({ store: 'SSLGF', attach_id: F }).ok, true);
  const o = JSON.parse(w.props.ATT_NOTE).OWNER_PAY; eq(Object.keys(o).map((k) => o[k]), [1]);
  ({ s, w, F } = ready(NEWLH, NEWPAY, (F) => ({ SS_GF: [reqRow('R001', 'G09', F)] }), { ATTACH_OWNER_ON: 'log' }));
  assert.strictEqual(s.get({ store: 'SSLGF', attach_id: F }).ok, true); assert.ok(!('ATT_NOTE' in w.props));
});
ok('權限不收：沒有管理金鑰 → unauthorized（開關 on 也一樣）；沒連打卡的店、沒帶編號 → not_found', () => {
  const { s, F } = ready(NEWLH, NEWPAY, (F) => ({ SS_GF: [reqRow('R001', 'G09', F)] }), { ATTACH_OWNER_ON: '1' });
  eq(s.get({ admin_key: 'BAD', store: 'SSLGF', attach_id: F }), { ok: false, error: 'unauthorized' });
  eq(s.get({ store: 'MZTNO', attach_id: F }), { ok: false, error: 'not_found' }); eq(s.get({ store: 'SSLGF' }), { ok: false, error: 'not_found' });
});
ok('只有薪資.js 換了、LineHub 還是舊的（沒有 reqAttOwnerMode_）→ 照舊給檔、不丟例外', () => {
  const s = setup(OLDLH, NEWPAY), w = s.w; const f = w.mkFile('OLDFILE0123456789', 'dzyatt1 {"a":[["","G09"]],"u":"","t":1}'); w.sheets.SS_GF.requests = [reqRow('R002', 'G03', f.id)];
  assert.strictEqual(s.get({ store: 'SSLGF', attach_id: f.id }).ok, true);
});
ok('開關沒設／填非法值＝與舊版逐欄相同（回應、讀表紀錄），不多讀任何表、不寫屬性', () => {
  const cases = [];
  ['SSLGF', 'MZTCF', 'MZTHQ', 'MZTNO'].forEach((store) => ['F', 'NOPE', ''].forEach((att) => ['ADM', 'BAD'].forEach((k) => cases.push({ store, att, k }))));
  [undefined, 'zzz', '', 'on', 'true'].forEach((v) => {
    const rows = (F) => ({ SS_GF: [reqRow('R001', 'G09', F), reqRow('R002', 'G03', F, 'pending')], SS_CF: [reqRow('R003', 'C05', F)], SS_HQ: [reqRow('R004', 'H09', F)] });
    const A = ready(NEWLH, NEWPAY, rows, v === undefined ? {} : { ATTACH_OWNER_ON: v }), B = ready(OLDLH, OLDPAY, rows, v === undefined ? {} : { ATTACH_OWNER_ON: v });
    cases.forEach((c) => {
      const att = c.att === 'F' ? A.F : c.att; const attB = c.att === 'F' ? B.F : c.att;
      A.w.log.length = 0; B.w.log.length = 0;
      eq(A.s.get({ admin_key: c.k, store: c.store, attach_id: att }), B.s.get({ admin_key: c.k, store: c.store, attach_id: attB }), JSON.stringify(c));
      eq(A.w.log.filter((x) => x[0] !== 'getProp'), B.w.log.filter((x) => x[0] !== 'getProp'), JSON.stringify(c));
    });
  });
  assert.ok(cases.length * 5 >= 100);
});
ok('B-01／B-03（薪資入口）：讀 OWNER 開關丟例外 → busy；OWNER=1 說明欄讀不到 → busy（不退回舊規則）；log 讀不到 → 照給＋記 OWNER_ERR', () => {
  const BUSY = { ok: false, error: 'busy', message: '暫時讀不到附件設定，請再試一次' };
  let { s, w, F } = ready(NEWLH, NEWPAY, (F) => ({ SS_GF: [reqRow('R002', 'G03', F)] }), { ATTACH_OWNER_ON: 'log' });
  w.sb.__w.o.getPropThrows = { ATTACH_OWNER_ON: true };
  eq(s.get({ store: 'SSLGF', attach_id: F }), BUSY);
  w.sb.__w.o.getPropThrows = {}; w.props.ATTACH_OWNER_ON = '1';
  eq(s.get({ store: 'SSLGF', attach_id: F }), { ok: false, error: 'not_found' });   // 說明欄讀得到：偽造單照擋
  w.files[F].descThrows = true;
  eq(s.get({ store: 'SSLGF', attach_id: F }), BUSY);
  w.props.ATTACH_OWNER_ON = 'log';
  assert.strictEqual(s.get({ store: 'SSLGF', attach_id: F }).ok, true);
  const note = JSON.parse(w.props.ATT_NOTE); assert.ok(note.OWNER_ERR && !note.OWNER_PAY);
  // 開關全關：說明欄讀不到也與舊版相同
  const A = ready(NEWLH, NEWPAY, (F) => ({ SS_GF: [reqRow('R002', 'G03', F)] })), B = ready(OLDLH, OLDPAY, (F) => ({ SS_GF: [reqRow('R002', 'G03', F)] }));
  A.w.files[A.F].descThrows = true; B.w.files[B.F].descThrows = true;
  A.w.counters.descReads = 0;
  eq(A.s.get({ store: 'SSLGF', attach_id: A.F }), B.s.get({ store: 'SSLGF', attach_id: B.F }));
  assert.strictEqual(A.w.counters.descReads, 0, 'B-R2-02：開關全關時薪資入口完全不讀說明欄');
  // 對照：log 模式同樣情境會讀（證明計數器有效）
  const C = ready(NEWLH, NEWPAY, (F) => ({ SS_GF: [reqRow('R002', 'G03', F)] }), { ATTACH_OWNER_ON: 'log' });
  C.w.counters.descReads = 0; assert.strictEqual(C.s.get({ store: 'SSLGF', attach_id: C.F }).ok, true); assert.ok(C.w.counters.descReads > 0);
});
ok('B-R2-02 薪資入口 off：成功給檔的情境說明欄讀取次數也是 0', () => {
  const { s, w, F } = ready(NEWLH, NEWPAY, (F) => ({ SS_GF: [reqRow('R001', 'G09', F)] }));
  w.counters.descReads = 0; assert.strictEqual(s.get({ store: 'SSLGF', attach_id: F }).ok, true); assert.strictEqual(w.counters.descReads, 0);
});
ok('B-R2-01 故障差分（刻意差異 3e）：開關全關時讀 OPS_ONLY／OWNER 丟例外 → 基準此時會給檔，刻意改為 busy（Codex r2 B-R2-01）；薪資入口不讀 OPS_ONLY 所以照給；沒有任何一條路徑給出基準不會給的檔', () => {
  const BUSY = { ok: false, error: 'busy', message: '暫時讀不到附件設定，請再試一次' };
  const store = (h) => (st, p) => {
    const rows = h.w.sheets[st.code === '' ? 'SS_GF' : st.ss_id].requests, pub = (r) => ({ id: r.id, emp_id: r.emp_id, attach_id: r.attach_id, status: r.status, date: r.date });
    if (p.action === 'mgr_req_pending') return { ok: true, items: rows.filter((r) => r.status === 'pending').map(pub) };
    const by = {}; rows.filter((r) => r.status === 'approved' && r.date === p.date).forEach((r) => { (by[r.emp_id] = by[r.emp_id] || []).push(pub(r)); });
    return { ok: true, date: p.date, by_emp: by };
  };
  const rows = (F) => ({ SS_GF: [reqRow('R001', 'G09', F, 'pending'), reqRow('R002', 'G09', F, 'approved')] });
  const build = (lh, py) => { const h = {}, r = ready(lh, py, rows, {}, { store: store(h) }); h.w = r.w; return r; };
  const mgr = (r, date) => r.w.get(Object.assign({ store: '', mgr_key: 'OPS', attach_id: r.F }, date ? { date } : {}));
  const paths = {
    主管待審: (r) => mgr(r), 主管指定日期: (r) => mgr(r, '2026-12-20'), 薪資: (r) => r.s.get({ store: 'SSLGF', attach_id: r.F }),
  };
  // 期望：[讀 OPS_ONLY 丟例外, 讀 OWNER 丟例外]
  const expectBusy = { 主管待審: [true, true], 主管指定日期: [true, true], 薪資: [false, true] };
  ['ATTACH_GET_OPS_ONLY', 'ATTACH_OWNER_ON'].forEach((k, ki) => Object.keys(paths).forEach((pn) => {
    const A = build(NEWLH, NEWPAY), B = build(OLDLH, OLDPAY);
    assert.ok(!('ATTACH_GET_OPS_ONLY' in A.w.props) && !('ATTACH_OWNER_ON' in A.w.props), '前提：開關全關');
    A.w.sb.__w.o.getPropThrows = {}; A.w.sb.__w.o.getPropThrows[k] = true;
    const base = paths[pn](B), got = paths[pn](A);
    assert.strictEqual(base.ok, true, k + '／' + pn + '：基準此時會給檔');
    if (expectBusy[pn][ki]) eq(got, BUSY, k + '／' + pn + '：刻意差異 3e，改回 busy'); else eq(got, base, k + '／' + pn + '：不讀這個開關，與基準相同');
    assert.ok(!(got.ok && !base.ok), '不給基準不會給的檔');
  }));
});
console.log('\n' + n + ' 項通過' + (bad ? '、' + bad + ' 項失敗' : ''));
if (bad) process.exitCode = 1;
