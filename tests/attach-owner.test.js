// 光復附件「是誰傳的」收緊（2026-12-22，包 B）：上傳寫標記、讀檔入口只收營運系統那把鑰匙、只有「申請人＝上傳者」的單算數。
// 三個開關預設全關：ATTACH_OWNER_ON／ATTACH_GET_OPS_ONLY 沒設＝讀檔回應與舊版（ATTACH_BASE，預設 31457a0）逐欄相同；
// 上傳預設就會寫標記（ATTACH_OWNER_MARK=off 才不寫）——這是唯一預設就生效的行為變化。
// 手算案例見設計文件第 7 節（案例 1–14；15 是營運系統 duty.js 包 A）。人名、工號、店代碼一律虛構。
'use strict';
const assert = require('assert');
const { world, defaultSheets, uidOf, R, gitShow, PNG } = require('./helpers/attach-world');
const NEW = R('apps-script/LineHub.gs'), OLD = gitShow('apps-script/LineHub.gs');
let n = 0, bad = 0;   // ATTACH_KEEP_GOING=1：失敗也繼續跑完（拿舊版證明新測試不是空的），結束碼仍非 0
const ok = (name, fn) => { try { fn(); n++; console.log('✓ ' + name); } catch (e) { if (!process.env.ATTACH_KEEP_GOING) { console.error('✗ ' + name); throw e; } bad++; console.log('✗ ' + name + '  ← ' + String(e && e.message).split('\n')[0].slice(0, 90)); } };
const eq = assert.deepStrictEqual, J = (x) => JSON.parse(JSON.stringify(x));
const sigs = (w) => w.log.filter((x) => x[0] !== 'getProp');   // 副作用紀錄（讀屬性不算；另外單獨驗）

// ── 場景：V(gf,G09) 用 LINE 傳檔 F；各店申請表自己填；store＝店家端「這把鑰匙看得到什麼」──
function scene(src, o) {
  o = o || {};
  const w = world(src, Object.assign({
    store: (st, p) => {
      const ss = st.code === '' ? 'SS_GF' : st.ss_id, rows = w.sheets[ss].requests;
      const shown = (o.shown && o.shown[st.code]) || null;
      const keep = (r) => (!shown || shown.indexOf(r.id) >= 0);
      const pub = (r) => ({ id: r.id, emp_id: r.emp_id, attach_id: r.attach_id, status: r.status, date: r.date });
      if (p.action === 'mgr_req_pending') return { ok: true, items: rows.filter((r) => r.status === 'pending' && keep(r)).map(pub) };
      const by = {}; rows.filter((r) => r.status === 'approved' && r.date === p.date && keep(r)).forEach((r) => { (by[r.emp_id] = by[r.emp_id] || []).push(pub(r)); });
      return { ok: true, date: p.date, by_emp: by };
    },
  }, o.props ? { props: o.props } : {}, o.w || {}));
  return w;
}
const reqRow = (id, emp, att, status, date) => ({ id, emp_id: emp, attach_id: att, status: status || 'pending', date: date || '2026-12-20', created_at: '2026-12-19T10:' + id.slice(-2) });
function uploadAs(w, tok) { const r = w.put({ id_token: tok || 'TOK_V', data_url: PNG }); assert.strictEqual(r.ok, true, JSON.stringify(r)); return r.attach_id; }
function ready(src, rowsFn, o) {   // 傳檔、填申請表
  const w = scene(src, o), F = uploadAs(w);
  Object.keys(rowsFn(F)).forEach((ss) => { w.sheets[ss].requests = rowsFn(F)[ss]; });
  return { w, F };
}
const OPSK = 'OPS', MGRK = 'MK';
const getAs = (w, key, F, store, date) => w.get(Object.assign({ store: store === undefined ? '' : store, mgr_key: key, attach_id: F }, date ? { date } : {}));
const setMode = (w, k, v) => { if (v === undefined || v === null) delete w.props[k]; else w.props[k] = v; };

// ══ 1. 上傳 ══
ok('上傳：說明欄是 dzyatt1 ＋ JSON（店代碼, 工號, LINE 雜湊 32 碼, 時間）；沒有姓名', () => {
  const w = scene(NEW), F = uploadAs(w);
  const d = w.files[F].desc; assert.ok(d.indexOf('dzyatt1 ') === 0);
  const o = JSON.parse(d.slice(8)); eq(o.a, [['', 'G09'], ['cf', 'C17']]);
  assert.ok(/^[0-9a-f]{32}$/.test(o.u)); assert.ok(typeof o.t === 'number');
  assert.ok(d.indexOf('測試') < 0, '說明欄不放姓名');
  assert.ok(d.indexOf(uidOf('V')) < 0, 'LINE 帳號只放雜湊');
});
ok('上傳：綁兩家店（光復 G09、央廚 C17）時兩組都有；工號 G09 不是純數字，原樣', () => {
  const w = scene(NEW), F = uploadAs(w), o = JSON.parse(w.files[F].desc.slice(8));
  eq(o.a, [['', 'G09'], ['cf', 'C17']]);
});
ok('上傳：setDescription 丟例外 → 檔丟垃圾桶、回 busy、不回 attach_id', () => {
  const w = scene(NEW, { w: { setDescThrows: true } });
  const r = w.put({ id_token: 'TOK_V', data_url: PNG });
  eq(r, { ok: false, error: 'busy', message: '附件沒有上傳成功，請再試一次' });
  assert.ok(w.log.some((x) => x[0] === 'setTrashed' && x[2] === true));
});
ok('上傳：丟垃圾桶也失敗 → 照樣回 busy（不丟例外）', () => {
  const w = scene(NEW, { w: { setDescThrows: true, trashThrows: true } });
  assert.strictEqual(w.put({ id_token: 'TOK_V', data_url: PNG }).error, 'busy');
});
ok('上傳：ATTACH_OWNER_MARK=off → 不呼叫 setDescription，回應與舊版逐欄相同、副作用紀錄相同', () => {
  const a = scene(NEW, { props: { ATTACH_OWNER_MARK: 'off' } }), b = scene(OLD);
  const ra = a.put({ id_token: 'TOK_V', data_url: PNG }), rb = b.put({ id_token: 'TOK_V', data_url: PNG });
  eq(ra, rb); eq(sigs(a), sigs(b)); assert.ok(!a.log.some((x) => x[0] === 'setDescription'));
});
ok('上傳：預設（沒設 MARK）＝唯一的行為變化：回應 {ok, attach_id} 與舊版逐欄相同，只多一次 setDescription', () => {
  const a = scene(NEW), b = scene(OLD);
  const ra = a.put({ id_token: 'TOK_V', data_url: PNG }), rb = b.put({ id_token: 'TOK_V', data_url: PNG });
  eq(ra, rb); eq(sigs(a).filter((x) => x[0] !== 'setDescription'), sigs(b)); assert.strictEqual(sigs(a).filter((x) => x[0] === 'setDescription').length, 1);
});
ok('上傳：各種拒絕（壞 token、沒綁、節流、壞檔、太大）與舊版逐欄相同，而且沒建檔、沒寫說明', () => {
  const cases = [
    { id_token: 'BAD', data_url: PNG }, { id_token: 'TOK_Z', data_url: PNG }, { id_token: 'TOK_V', data_url: 'data:text/plain;base64,AAAA' },
    { id_token: 'TOK_V', data_url: 'data:image/jpeg;base64,' + Buffer.alloc(3 * 1024 * 1024 + 1).toString('base64') }, { id_token: 'TOK_V' },
  ];
  cases.forEach((c) => {
    [{}, { throttled: true }].forEach((wo) => {
      const a = scene(NEW, { w: Object.assign({ tokens: { TOK_V: uidOf('V'), TOK_Z: uidOf('Z') } }, wo) }), b = scene(OLD, { w: Object.assign({ tokens: { TOK_V: uidOf('V'), TOK_Z: uidOf('Z') } }, wo) });
      eq(a.put(c), b.put(c)); eq(sigs(a), sigs(b));
    });
  });
});
ok('上傳：Drive 建檔就失敗＝照舊丟例外（沒有新增的吞例外）', () => {
  [NEW, OLD].forEach((src) => { const w = scene(src, { w: { createThrows: true } }); assert.throws(() => w.put({ id_token: 'TOK_V', data_url: PNG }), /drive down/); });
});

// ══ 2. 工號正規化、說明欄解析 ══
ok('reqAttEmp_：0007、7、\'0007、" 0007 " 視為同一人；E07 與 E7 不同；007E 不被改', () => {
  const w = scene(NEW), f = (v) => w.run('reqAttEmp_')(v);
  ['0007', 7, "'0007", ' 0007 ', "' 0007"].forEach((v) => assert.strictEqual(f(v), '7'));
  assert.notStrictEqual(f('E07'), f('E7')); assert.strictEqual(f('E07'), 'E07'); assert.strictEqual(f('007E'), '007E');
  assert.strictEqual(f('0'), '0'); assert.strictEqual(f('000'), '0'); assert.strictEqual(f(null), ''); assert.strictEqual(f(undefined), '');
});
ok('reqAttOwnerOf_：別的內容、壞 JSON、a 不是陣列、說明欄讀不到、空字串 → null（照舊規則）', () => {
  const w = scene(NEW), f = (d, thr) => { const x = w.mkFile('T' + Math.random(), d); x.descThrows = !!thr; return w.run('reqAttOwnerOf_')(x.api); };
  [undefined, '', '備註：甲', 'dzyatt1 {壞掉', 'dzyatt1 {"a":"x"}', 'dzyatt1 null', 'dzyatt1 ', 'dzyatt2 {"a":[]}', ' dzyatt1 {"a":[]}'].forEach((d) => assert.strictEqual(f(d), null, String(d)));
  assert.strictEqual(f('dzyatt1 {"a":[]}', true), null);
  eq(JSON.parse(JSON.stringify(f('dzyatt1 {"a":[["","9"]],"u":"abc"}'))), { a: [['', '9']], u: 'abc', b: false });
  assert.strictEqual(f('dzyatt1 {"a":[["","9"]],"u":5}').u, '');
});

// ══ 3. 手算案例（開關 ATTACH_OWNER_ON=1；金鑰用營運系統那把 OPS）══
function onWorld(rowsFn, o) { const r = ready(NEW, rowsFn, o); setMode(r.w, 'ATTACH_OWNER_ON', '1'); return r; }
ok('案例1：V(G09) 傳 F 送請假 R1，待審，主管看 F → 給', () => {
  const { w, F } = onWorld((F) => ({ SS_GF: [reqRow('R001', 'G09', F)] }));
  assert.strictEqual(getAs(w, OPSK, F).ok, true);
});
ok('案例2：R1 已核准，帶日期看 → 給', () => {
  const { w, F } = onWorld((F) => ({ SS_GF: [reqRow('R001', 'G09', F, 'approved', '2026-12-20')] }));
  assert.strictEqual(getAs(w, OPSK, F, '', '2026-12-20').ok, true);
});
ok('案例3：V 看自己的 R1（#542 本人分支，店家端回傳含 R1）→ 給', () => {
  const { w, F } = onWorld((F) => ({ SS_GF: [reqRow('R001', 'G09', F, 'approved', '2026-12-20')] }), { shown: { '': ['R001'] } });
  assert.strictEqual(getAs(w, OPSK, F, '', '2026-12-20').ok, true);
});
ok('案例4：X(G03) 偽造 R2 帶 F，待審；店家端只列 R2 → 找不到（改前：給）；兩張都列 → 給（R1 算數）', () => {
  const rows = (F) => ({ SS_GF: [reqRow('R001', 'G09', F), reqRow('R002', 'G03', F)] });
  const a = onWorld(rows, { shown: { '': ['R002'] } }); eq(getAs(a.w, OPSK, a.F), { ok: false, error: 'not_found' });
  const b = ready(OLD, rows, { shown: { '': ['R002'] } }); assert.strictEqual(getAs(b.w, OPSK, b.F).ok, true, '舊版會給 V 的檔');
  const c = onWorld(rows); assert.strictEqual(getAs(c.w, OPSK, c.F).ok, true);
});
ok('案例5：R1(12-20)、R2(12-21) 皆核准，X 帶 12-21 看 → 找不到；帶 12-20 看 → 給', () => {
  const rows = (F) => ({ SS_GF: [reqRow('R001', 'G09', F, 'approved', '2026-12-20'), reqRow('R002', 'G03', F, 'approved', '2026-12-21')] });
  const { w, F } = onWorld(rows);
  eq(getAs(w, OPSK, F, '', '2026-12-21'), { ok: false, error: 'not_found' }); assert.strictEqual(getAs(w, OPSK, F, '', '2026-12-20').ok, true);
});
ok('案例7：X 在 cf 店偽造 R3(C05) 帶 F → 找不到（cf 沒有算數的單；名冊 C05 綁的是 X 的 LINE）', () => {
  const { w, F } = onWorld((F) => ({ SS_CF: [reqRow('R003', 'C05', F)] }));
  eq(getAs(w, OPSK, F, 'cf'), { ok: false, error: 'not_found' });
});
ok('案例8：一次兩段 R4a、R4b 同一人同一檔 → 給', () => {
  const { w, F } = onWorld((F) => ({ SS_GF: [reqRow('R04a', 'G09', F), reqRow('R04b', 'G09', F)] }));
  assert.strictEqual(getAs(w, OPSK, F).ok, true);
});
ok('案例9：V 上傳當下只綁光復，後來才加入 cf 支援帳號 C17（同一支 LINE）→ 讀 cf 名冊認出 → 給', () => {
  const sh = defaultSheets(); const cfRoster = sh.SS_CF.roster; sh.SS_CF.roster = [];   // 上傳當下 cf 還沒有 C17
  const w = scene(NEW, { w: { sheets: sh } }); const F = uploadAs(w);
  eq(JSON.parse(w.files[F].desc.slice(8)).a, [['', 'G09']]);
  sh.SS_CF.roster = cfRoster; sh.SS_CF.requests = [reqRow('R005', 'C17', F)]; setMode(w, 'ATTACH_OWNER_ON', '1');
  assert.strictEqual(getAs(w, OPSK, F, 'cf').ok, true);
  sh.SS_CF.roster = [{ emp_id: 'C17', name: '測試甲', active: 'TRUE', line_user_id: uidOf('X') }];   // C17 其實是別支 LINE → 擋
  eq(getAs(w, OPSK, F, 'cf'), { ok: false, error: 'not_found' });
  sh.SS_CF.roster = [{ emp_id: 'C17', name: '測試甲', active: 'TRUE', line_user_id: '' }];          // 沒綁 LINE → 擋
  eq(getAs(w, OPSK, F, 'cf'), { ok: false, error: 'not_found' });
});
ok('案例10：舊檔（沒有標記）V 的 R6 與 X 的偽造 R7 → 照舊規則，兩張都給', () => {
  const w = scene(NEW); const f = w.mkFile('OLDFILE0123456789', '');
  w.sheets.SS_GF.requests = [reqRow('R006', 'G09', f.id), reqRow('R007', 'G03', f.id)]; setMode(w, 'ATTACH_OWNER_ON', '1');
  assert.strictEqual(getAs(w, OPSK, f.id).ok, true);
  const w2 = scene(NEW, { shown: { '': ['R007'] } }); const f2 = w2.mkFile('OLDFILE0123456789', ''); w2.sheets.SS_GF.requests = [reqRow('R006', 'G09', f2.id), reqRow('R007', 'G03', f2.id)]; setMode(w2, 'ATTACH_OWNER_ON', '1');
  assert.strictEqual(getAs(w2, OPSK, f2.id).ok, true);
});
ok('案例11：標記寫 0009（字串）、申請表工號是數字 9 → 給；標記 [["","0009"]] 與 "E09" 不同人', () => {
  const w = scene(NEW); const f = w.mkFile('MARKEDFILE012345', 'dzyatt1 ' + JSON.stringify({ a: [['', '0009']], u: 'zz', t: 1 }));
  w.sheets.SS_GF.requests = [reqRow('R008', 9, f.id)]; setMode(w, 'ATTACH_OWNER_ON', '1');
  assert.strictEqual(getAs(w, OPSK, f.id).ok, true);
  w.sheets.SS_GF.requests = [reqRow('R008', 'E09', f.id)]; eq(getAs(w, OPSK, f.id), { ok: false, error: 'not_found' });
});
ok('案例12：開關沒開 → X 帶 D2 看偽造單照給（與舊版一樣）；log → 照給＋ATT_NOTE.OWNER 加 1；on → 找不到', () => {
  const rows = (F) => ({ SS_GF: [reqRow('R001', 'G09', F, 'approved', '2026-12-20'), reqRow('R002', 'G03', F, 'approved', '2026-12-21')] });
  const { w, F } = ready(NEW, rows);
  assert.strictEqual(getAs(w, OPSK, F, '', '2026-12-21').ok, true); assert.ok(!('ATT_NOTE' in w.props));
  setMode(w, 'ATTACH_OWNER_ON', 'log');
  assert.strictEqual(getAs(w, OPSK, F, '', '2026-12-21').ok, true);
  const note = JSON.parse(w.props.ATT_NOTE); const days = Object.keys(note.OWNER); eq(days.length, 1); assert.strictEqual(note.OWNER[days[0]], 1);
  assert.strictEqual(getAs(w, OPSK, F, '', '2026-12-20').ok, true); assert.strictEqual(JSON.parse(w.props.ATT_NOTE).OWNER[days[0]], 1, '算數的單不計數');
  setMode(w, 'ATTACH_OWNER_ON', '1'); eq(getAs(w, OPSK, F, '', '2026-12-21'), { ok: false, error: 'not_found' });
});
ok('案例13：ATTACH_GET_OPS_ONLY=1，主管個人金鑰 → unauthorized 而且沒有問店家；log → 照給＋NONOPS 加 1；營運系統那把不計數', () => {
  const { w, F } = ready(NEW, (F) => ({ SS_GF: [reqRow('R001', 'G09', F)] }));
  setMode(w, 'ATTACH_GET_OPS_ONLY', '1');
  const before = w.log.length; eq(getAs(w, MGRK, F), { ok: false, error: 'unauthorized' });
  assert.ok(!w.log.slice(before).some((x) => x[0] === 'store'), '沒往下問店家');
  setMode(w, 'ATTACH_GET_OPS_ONLY', 'log'); assert.strictEqual(getAs(w, MGRK, F).ok, true);
  const nn = JSON.parse(w.props.ATT_NOTE).NONOPS; eq(Object.keys(nn).map((k) => nn[k]), [2]);   // on 擋一次也計一次、log 一次
  assert.strictEqual(getAs(w, OPSK, F).ok, true); eq(Object.keys(JSON.parse(w.props.ATT_NOTE).NONOPS).map((k) => JSON.parse(w.props.ATT_NOTE).NONOPS[k]), [2]);
});
ok('案例14：ATTACH_GET_OPS_ONLY=1，營運系統那把鑰匙 → 給；allow_acting 的 TRUE／true／\'true\' 都算；FALSE、空白、沒有這欄都不算', () => {
  [true, 'TRUE', 'true', 'True'].forEach((v) => { const { w, F } = ready(NEW, (F) => ({ SS_GF: [reqRow('R001', 'G09', F)] })); w.sheets.SS_GF.managers = [{ key: 'K9', active: 'TRUE', allow_acting: v }]; setMode(w, 'ATTACH_GET_OPS_ONLY', '1'); assert.strictEqual(getAs(w, 'K9', F).ok, true, String(v)); });
  [false, 'FALSE', '', undefined, 'no', 0].forEach((v) => { const { w, F } = ready(NEW, (F) => ({ SS_GF: [reqRow('R001', 'G09', F)] })); const m = { key: 'K9', active: 'TRUE' }; if (v !== undefined) m.allow_acting = v; w.sheets.SS_GF.managers = [m]; setMode(w, 'ATTACH_GET_OPS_ONLY', '1'); eq(getAs(w, 'K9', F), { ok: false, error: 'unauthorized' }, String(v)); });
});
ok('開關值：只有 \'1\' 算 on、\'log\' 算 log；其他任何值（on、true、空白、0）一律當沒設', () => {
  ['on', 'true', '', '0', 'ON', ' 1', 'LOG'].forEach((v) => {
    const { w, F } = ready(NEW, (F) => ({ SS_GF: [reqRow('R001', 'G09', F), reqRow('R002', 'G03', F)] }), { shown: { '': ['R002'] } });
    setMode(w, 'ATTACH_OWNER_ON', v); setMode(w, 'ATTACH_GET_OPS_ONLY', v);
    assert.strictEqual(getAs(w, MGRK, F).ok, true, '值 ' + JSON.stringify(v)); assert.ok(!('ATT_NOTE' in w.props));
  });
});

// ══ 4. 三個開關 × 帶日期／不帶 × 有標記／沒標記 ══
ok('矩陣：{OWNER 沒設／log／1} × {帶日期／不帶} × {有標記／舊檔} × {單是 V 的／偽造}：結果符合手算', () => {
  let cnt = 0;
  ['unset', 'log', '1'].forEach((mode) => [false, true].forEach((withDate) => [true, false].forEach((marked) => ['V', 'X'].forEach((who) => {
    const w = scene(NEW, { shown: { '': [who === 'V' ? 'RV' : 'RX'] } });
    const F = marked ? uploadAs(w) : w.mkFile('OLDFILE0123456789', '').id;
    const st = withDate ? 'approved' : 'pending';
    w.sheets.SS_GF.requests = [reqRow('RV', 'G09', F, st, '2026-12-20'), reqRow('RX', 'G03', F, st, '2026-12-20')];
    if (mode !== 'unset') setMode(w, 'ATTACH_OWNER_ON', mode);
    const r = getAs(w, OPSK, F, '', withDate ? '2026-12-20' : undefined);
    const expectOk = !(mode === '1' && marked && who === 'X');
    assert.strictEqual(r.ok, expectOk, [mode, withDate, marked, who].join('/')); cnt++;
    const noted = 'ATT_NOTE' in w.props; assert.strictEqual(noted, mode === 'log' && marked && who === 'X', 'note ' + [mode, withDate, marked, who].join('/'));
  }))));
  assert.strictEqual(cnt, 24);
});
ok('on：標記沒有 u（空字串）且工號對不上 → 擋，不讀名冊也不當掉', () => {
  const w = scene(NEW); const f = w.mkFile('MARKEDFILE012345', 'dzyatt1 ' + JSON.stringify({ a: [['', 'G09']], u: '', t: 1 }));
  w.sheets.SS_GF.requests = [reqRow('R002', 'G03', f.id)]; setMode(w, 'ATTACH_OWNER_ON', '1');
  eq(getAs(w, OPSK, f.id), { ok: false, error: 'not_found' }); assert.ok(!w.log.some((x) => x[0] === 'openById' && x[1] === 'SS_CF'));
});
ok('on：名冊讀不出來（丟例外）→ 當作對不上而擋，不丟例外給呼叫端', () => {
  const w = scene(NEW); const f = w.mkFile('MARKEDFILE012345', 'dzyatt1 ' + JSON.stringify({ a: [['', 'G09']], u: 'x'.repeat(32), t: 1 }));
  w.sheets.SS_GF.requests = [reqRow('R002', 'G03', f.id)]; setMode(w, 'ATTACH_OWNER_ON', '1');
  w.sb.readSheetAsObjects = (sh) => { if (sh.name === 'roster') throw new Error('roster down'); return { rows: sh.rows }; };
  eq(getAs(w, OPSK, f.id), { ok: false, error: 'not_found' });
});
ok('on：店家讀不到 → 仍是 busy（不因開關而改）；bad_date 不變', () => {
  const { w, F } = onWorld((F) => ({ SS_GF: [reqRow('R001', 'G09', F)] }), { w: { store: () => null } });
  assert.strictEqual(getAs(w, OPSK, F).error, 'busy'); assert.strictEqual(getAs(w, OPSK, F, '', '2026/12/20').error, 'bad_date');
});

// ══ 5. 開關全關＝與舊版逐欄相同（三個開關都沒設／填了非法值）══
ok('開關全關：約 40 種請求，讀檔回應、店家請求、副作用紀錄與舊版（ATTACH_BASE）逐欄相同；除了開關屬性的讀取外沒有多讀任何屬性、沒有寫任何屬性', () => {
  const SWITCH = ['ATTACH_OWNER_ON', 'ATTACH_GET_OPS_ONLY', 'ATTACH_OWNER_MARK'];
  const shownSets = [null, ['R001'], ['R002'], []];
  let cnt = 0;
  [{}, { ATTACH_OWNER_ON: 'zzz', ATTACH_GET_OPS_ONLY: '' }].forEach((props) => shownSets.forEach((shown) => {
    const mk = (src) => { const r = ready(src, (F) => ({ SS_GF: [reqRow('R001', 'G09', F, 'pending', '2026-12-20'), reqRow('R002', 'G03', F, 'approved', '2026-12-21')], SS_CF: [reqRow('R003', 'C05', F)] }), { shown: shown ? { '': shown, cf: shown } : null, props }); return r; };
    const A = mk(NEW), B = mk(OLD);
    // 兩邊各自上傳過一次，檔名相同；用相同 id 做後續請求
    const cases = [];
    ['', 'cf', 'zz'].forEach((store) => ['OPS', 'MK', 'BAD', ''].forEach((key) => [undefined, '2026-12-21', '2026-12-20', '2026/12/20'].forEach((date) => cases.push({ store, key, date }))));
    cases.slice(0, 48).forEach((c) => {
      A.w.log.length = 0; B.w.log.length = 0;
      const ra = getAs(A.w, c.key, A.F, c.store, c.date), rb = getAs(B.w, c.key, B.F, c.store, c.date);
      eq(ra, rb, JSON.stringify(c)); eq(sigs(A.w), sigs(B.w), JSON.stringify(c));
      const extra = A.w.log.filter((x) => x[0] === 'getProp' && SWITCH.indexOf(x[1]) < 0).map((x) => x[1]), base = B.w.log.filter((x) => x[0] === 'getProp').map((x) => x[1]);
      eq(extra, base, JSON.stringify(c)); assert.ok(!A.w.log.some((x) => x[0] === 'setProp' || x[0] === 'delProp'));
      cnt++;
    });
  }));
  assert.ok(cnt >= 40, '請求數 ' + cnt);
});
ok('開關全關：沒有標記的舊檔不論開關（log／1）一律與舊版相同（舊檔不會突然讀不到）', () => {
  ['log', '1'].forEach((mode) => {
    const w = scene(NEW, { shown: { '': ['R007'] } }), b = scene(OLD, { shown: { '': ['R007'] } });
    [w, b].forEach((x) => { const f = x.mkFile('OLDFILE0123456789', ''); x.sheets.SS_GF.requests = [reqRow('R006', 'G09', f.id), reqRow('R007', 'G03', f.id)]; });
    setMode(w, 'ATTACH_OWNER_ON', mode);
    eq(getAs(w, OPSK, 'OLDFILE0123456789'), getAs(b, OPSK, 'OLDFILE0123456789'));
  });
});

// ══ 6. 切開關的編輯器函式 ══
ok('reqAttachOwnerSetLog／On／Off：只改 ATTACH_OWNER_ON；ops_only 與 mark 同理；不收其他鍵與值', () => {
  const w = scene(NEW), r = (f) => w.run(f)();
  r('reqAttachOwnerSetLog'); assert.strictEqual(w.props.ATTACH_OWNER_ON, 'log'); r('reqAttachOwnerSetOn'); assert.strictEqual(w.props.ATTACH_OWNER_ON, '1');
  r('reqAttachOwnerSetOff'); assert.ok(!('ATTACH_OWNER_ON' in w.props));
  r('reqAttachOpsOnlySetLog'); assert.strictEqual(w.props.ATTACH_GET_OPS_ONLY, 'log'); r('reqAttachOpsOnlySetOn'); assert.strictEqual(w.props.ATTACH_GET_OPS_ONLY, '1'); r('reqAttachOpsOnlySetOff'); assert.ok(!('ATTACH_GET_OPS_ONLY' in w.props));
  r('reqAttachMarkSetOff'); assert.strictEqual(w.props.ATTACH_OWNER_MARK, 'off'); r('reqAttachMarkSetDefault'); assert.ok(!('ATTACH_OWNER_MARK' in w.props));
  const set = w.run('reqAttSwitchSet_');
  [['ATTACH_OWNER_ON', 'on'], ['ATTACH_OWNER_MARK', '1'], ['ATTACH_OWNER_MARK', 'log'], ['REQ_ATTACH_FOLDER', null], ['PAY_BATCH_READ', 'on'], ['ATTACH_OWNER_ON', 'x']].forEach((a) => assert.throws(() => set(a[0], a[1]), /不收/));
  assert.strictEqual(w.props.REQ_ATTACH_FOLDER, 'FOLDER');
});
ok('MARK=off 之後再上傳：不寫標記；MarkSetDefault 之後又寫', () => {
  const w = scene(NEW); w.run('reqAttachMarkSetOff')(); const F1 = uploadAs(w); assert.strictEqual(w.files[F1].desc, '');
  w.run('reqAttachMarkSetDefault')(); const F2 = uploadAs(w); assert.ok(w.files[F2].desc.indexOf('dzyatt1 ') === 0);
});
ok('reqAttNote_：同一天累加、只留最近 14 天、寫不進去不丟例外', () => {
  const w = scene(NEW, { props: { ATT_NOTE: JSON.stringify({ OWNER: (() => { const o = {}; for (let i = 1; i <= 16; i++) o['202611' + ('0' + i).slice(-2)] = 1; return o; })() }) } });
  w.run('reqAttNote_')('OWNER'); w.run('reqAttNote_')('OWNER');
  const o = JSON.parse(w.props.ATT_NOTE).OWNER, ks = Object.keys(o); assert.strictEqual(ks.length, 14); assert.strictEqual(o[ks[ks.length - 1]], 2);
  w.props.ATT_NOTE = '壞掉'; w.run('reqAttNote_')('NONOPS'); assert.strictEqual(Object.keys(JSON.parse(w.props.ATT_NOTE).NONOPS).length, 1);
  const w2 = scene(NEW); w2.sb.PropertiesService = { getScriptProperties: () => ({ getProperty: () => { throw new Error('x'); }, setProperty: () => { throw new Error('x'); } }) };
  w2.run('reqAttNote_')('OWNER');
});

// ══ 7. 唯讀狀態與清查 ══
function auditWorld(go) {
  // 九家表縮成三家：gf、cf、hq。檔：A1（標記 V，單 R1=V 的、R2=X 偽造）、A2（標記 V，cf 單 C17 後來加入、認得）、O1（舊檔，只有 V）、O2（舊檔，V 與 X 都用＝可疑）、O3（舊檔，同一支 LINE 的 G09 與 C17＝同一個人）、N1（不在資料夾）
  const w = scene(NEW);
  const mark = (a, u) => 'dzyatt1 ' + JSON.stringify({ a, u: u === undefined ? w.run('reqAttUidH_')(uidOf('V')) : u, t: 1 });
  w.mkFile('A1AAAAAAAAAA1', mark([['', 'G09']])); w.mkFile('A2AAAAAAAAAA2', mark([['', 'G09']]));
  w.mkFile('O1OOOOOOOOOO1', ''); w.mkFile('O2OOOOOOOOOO2', ''); w.mkFile('O3OOOOOOOOOO3', ''); w.mkFile('N1NNNNNNNNNN1', '', false);
  w.sheets.SS_GF.requests = [
    reqRow('R001', 'G09', 'A1AAAAAAAAAA1', 'approved', '2026-12-01'), reqRow('R002', 'G03', 'A1AAAAAAAAAA1', 'pending', '2026-12-02'),
    reqRow('R003', 'G09', 'O1OOOOOOOOOO1', 'approved', '2026-12-03'),
    reqRow('R004', 'G09', 'O2OOOOOOOOOO2', 'approved', '2026-12-04'), reqRow('R005', 'G03', 'O2OOOOOOOOOO2', 'approved', '2026-12-05'),
    reqRow('R006', 'G09', 'O3OOOOOOOOOO3', 'approved', '2026-12-06'),
    reqRow('R007', 'G09', 'N1NNNNNNNNNN1', 'approved', '2026-12-07'), reqRow('R008', 'G09', '', 'approved', '2026-12-08'),
    reqRow('R009', 'G03', 'A1AAAAAAAAAA1', 'rejected', '2026-12-09'),   // 被駁回的偽造單：不算「會被擋的列」
  ];
  w.sheets.SS_CF.requests = [reqRow('R101', 'C17', 'A2AAAAAAAAAA2', 'approved', '2026-12-10'), reqRow('R102', 'C17', 'O3OOOOOOOOOO3', 'approved', '2026-12-11')];
  return w;
}
ok('清查（唯讀）：筆數與手算一致；只印店代碼、單號、日期；沒有姓名；不寫任何東西', () => {
  const w = auditWorld(); w.log.length = 0;
  const r = w.run('reqAttachOwnerAudit')();
  // 檔 7 個編號（A1 A2 O1 O2 O3 N1 ＋ 無）：申請表上有編號的檔＝6；不在資料夾 1；有標記 2；舊檔 3；可疑 1（O2）
  eq([r.files, r.nofile, r.marked, r.old, r.old_multi], [6, 1, 2, 3, 1]);
  // 有標記的檔：A1 有 R001（對）、R002（待審、偽造→對不上）、R009（駁回，不算）；A2 有 R101（名冊認得 C17＝V）→ 待審／已核准的列 3、對不上 1
  eq([r.rows_marked, r.rows_mismatch], [3, 1]);
  const text = w.logger.join('\n'); assert.ok(text.indexOf('測試') < 0, '不印姓名'); assert.ok(text.indexOf('對不上：  R002') < 0);
  assert.ok(/對不上：\s*R002|對不上： R002|對不上：.* R002 2026-12-02/.test(text), text); assert.ok(/可疑：.*R004 2026-12-04/.test(text) && /可疑：.*R005 2026-12-05/.test(text));
  assert.ok(!/可疑：.*R006/.test(text), 'O3 同一支 LINE 的兩個帳號算同一個人，不可疑');
  assert.ok(!w.log.some((x) => ['setDescription', 'setTrashed', 'setProp', 'delProp'].indexOf(x[0]) >= 0), '唯讀');
  assert.ok(text.indexOf(uidOf('V')) < 0 && text.indexOf('NEWFILE') < 0);
});
ok('補標記 go：只補沒標記又沒說明的舊檔；最早那張單的（店,工號）加同一支 LINE 的其他帳號，b:1；跑完刪游標；Undo 只清 b:1', () => {
  const w = auditWorld(); w.files.O2OOOOOOOOOO2.desc = '人工備註';   // 有別的說明：不動
  const r = w.run('reqAttachOwnerBackfillGo')();
  eq([r.backfilled, r.left], [2, 0]); assert.ok(!('ATT_BF_CURSOR' in w.props));
  const m1 = JSON.parse(w.files.O1OOOOOOOOOO1.desc.slice(8)), m3 = JSON.parse(w.files.O3OOOOOOOOOO3.desc.slice(8));
  eq(m1.a, [['', 'G09'], ['cf', 'C17']]); assert.strictEqual(m1.b, 1); assert.ok(/^[0-9a-f]{32}$/.test(m1.u));
  eq(m3.a, [['cf', 'C17'], ['', 'G09']]);   // O3 最早的單是 cf 的 R102（created_at 較早），其餘帳號跟在後面 assert.strictEqual(w.files.O2OOOOOOOOOO2.desc, '人工備註');
  assert.ok(w.files.A1AAAAAAAAAA1.desc.indexOf('"b"') < 0);
  const u = w.run('reqAttachOwnerBackfillUndo')(); eq([u.cleared, u.complete], [2, true]);
  assert.strictEqual(w.files.O1OOOOOOOOOO1.desc, ''); assert.ok(w.files.A1AAAAAAAAAA1.desc.indexOf('dzyatt1 ') === 0, '上傳當下的標記不動');
  assert.strictEqual(w.files.O2OOOOOOOOOO2.desc, '人工備註');
});
ok('補標記 go 之後再開 on：舊檔被別人拿去送的單被擋、本人的單照給', () => {
  const w = auditWorld(); w.run('reqAttachOwnerBackfillGo')(); setMode(w, 'ATTACH_OWNER_ON', '1');
  // O2（V 的 R004 與 X 的 R005 共用的舊檔）補記時最早那張是 R004＝V；O2 說明欄在這個場景是空的，所以也被補記
  w.sheets.SS_GF.requests.forEach((r) => { r.status = r.id === 'R005' ? 'pending' : r.status; });
  eq(getAs(w, OPSK, 'O2OOOOOOOOOO2'), { ok: false, error: 'not_found' });   // 待審清單只有 X 的 R005
  w.sheets.SS_GF.requests.forEach((r) => { r.status = r.id === 'R004' ? 'pending' : r.status === 'pending' && r.id === 'R005' ? 'approved' : r.status; });
  assert.strictEqual(getAs(w, OPSK, 'O2OOOOOOOOOO2').ok, true);                // 待審清單只有 V 的 R004
});
ok('reqAttachNoteClear：只刪 ATT_NOTE', () => {
  const w = scene(NEW, { props: { ATT_NOTE: '{}', ATTACH_OWNER_ON: 'log' } }); w.run('reqAttachNoteClear')();
  assert.ok(!('ATT_NOTE' in w.props)); assert.strictEqual(w.props.ATTACH_OWNER_ON, 'log');
});
ok('reqAttachStatus：印開關、計數、屬性總數、檔數、每家店 managers 數字；沒有鑰匙與姓名', () => {
  const w = auditWorld(); setMode(w, 'ATTACH_OWNER_ON', 'log'); w.props.ATT_NOTE = JSON.stringify({ OWNER: { 20261222: 3 } });
  const r = w.run('reqAttachStatus')(); const text = w.logger.join('\n');
  eq(J(r.sw), { owner: 'log', ops_only: 'off', mark: 'on' }); eq(J(r.files), { total: 5, marked: 2, backfilled: 0, complete: true });
  assert.ok(/ATTACH_OWNER_ON=log/.test(text) && /OWNER（日期:筆數，最近 14 天）：\{"20261222":3\}/.test(text));
  eq(J(r.managers), [{ code: '', active: 2, allow_acting: 1 }, { code: 'cf', active: 2, allow_acting: 1 }, { code: 'hq', active: 2, allow_acting: 1 }]);
  assert.ok(typeof r.props === 'number' && r.props >= 3);
  assert.ok(!/\bMK\b|\bOPS\b/.test(text) && text.indexOf('測試') < 0 && text.indexOf('FOLDER') < 0, '不印鑰匙、姓名、資料夾 ID');
  assert.ok(!w.log.some((x) => ['setDescription', 'setTrashed', 'setProp', 'delProp'].indexOf(x[0]) >= 0));
});
ok('reqAttHubCodeOfSs_：光復＝\'\'、有 ss_id 的店回店代碼、對不到或 null＝null', () => {
  const w = scene(NEW), f = w.run('reqAttHubCodeOfSs_');
  assert.strictEqual(f(w.ssOf('SS_GF')), ''); assert.strictEqual(f(w.ssOf('SS_CF')), 'cf'); assert.strictEqual(f(w.ssOf('SS_HQ')), 'hq'); assert.strictEqual(f({ getId: () => 'SS_XX' }), null); assert.strictEqual(f(null), null);
});
ok('開關讀值：reqAttOwnerMode_／reqAttOpsMode_ 只認 1、log', () => {
  const w = scene(NEW); const f = (k, v) => { setMode(w, k, v); return w.run(k === 'ATTACH_OWNER_ON' ? 'reqAttOwnerMode_' : 'reqAttOpsMode_')(); };
  ['ATTACH_OWNER_ON', 'ATTACH_GET_OPS_ONLY'].forEach((k) => { assert.strictEqual(f(k, undefined), 'off'); assert.strictEqual(f(k, '1'), 'on'); assert.strictEqual(f(k, 'log'), 'log'); assert.strictEqual(f(k, 'on'), 'off'); });
});
// ══ 8. 審查補修（B-01／B-02／B-03）：任何失敗都不可比舊版更寬、也不可弄丟既有附件 ══
const mark = (w, a) => 'dzyatt1 ' + JSON.stringify({ a, u: w.run('reqAttUidH_')(uidOf('V')), t: 1 });
ok('B-01 上傳：讀「寫不寫標記」的開關丟例外 → 回 busy、不建檔（沒有留下沒標記又沒丟垃圾桶的檔）', () => {
  const w = scene(NEW, { w: { getPropThrows: { ATTACH_OWNER_MARK: true } } });
  eq(w.put({ id_token: 'TOK_V', data_url: PNG }), { ok: false, error: 'busy', message: '附件沒有上傳成功，請再試一次' });
  assert.ok(!w.log.some((x) => x[0] === 'createFile'), '不該建檔'); eq(Object.keys(w.files), []);
});
ok('B-01 讀檔（店家入口）：讀 OPS_ONLY 開關丟例外、讀 OWNER 開關丟例外 → 都回 busy、不丟例外、不給檔', () => {
  ['ATTACH_GET_OPS_ONLY', 'ATTACH_OWNER_ON'].forEach((k) => {
    const { w, F } = ready(NEW, (F) => ({ SS_GF: [reqRow('R001', 'G09', F)] }), { shown: null });
    w.props.ATTACH_OWNER_ON = 'log'; w.sb.__w.o.getPropThrows = {}; w.sb.__w.o.getPropThrows[k] = true;
    eq(getAs(w, OPSK, F), { ok: false, error: 'busy', message: '暫時讀不到附件設定，請再試一次' }, k);
  });
});
ok('B-02 Status：資料夾暫時取不到 → 回「沒掃完」、不建新資料夾、不改 REQ_ATTACH_FOLDER、不寫任何屬性', () => {
  const w = auditWorld(); w.sb.__w.o.getFolderThrows = true; w.log.length = 0;
  const r = w.run('reqAttachStatus')();
  eq(J(r.files), { total: 0, marked: 0, backfilled: 0, complete: false });
  assert.ok(!w.log.some((x) => x[0] === 'createFolder' || x[0] === 'setProp' || x[0] === 'delProp')); assert.strictEqual(w.props.REQ_ATTACH_FOLDER, 'FOLDER');
});
ok('B-02 Undo：資料夾取不到 → complete:false、不建資料夾、不改屬性；沒設資料夾屬性也一樣（不補建）', () => {
  const w = auditWorld(); w.sb.__w.o.getFolderThrows = true; w.log.length = 0;
  eq(J(w.run('reqAttachOwnerBackfillUndo')()), { cleared: 0, scanned: 0, complete: false });
  assert.ok(!w.log.some((x) => x[0] === 'createFolder' || x[0] === 'setProp')); assert.strictEqual(w.props.REQ_ATTACH_FOLDER, 'FOLDER');
  const w2 = auditWorld(); delete w2.props.REQ_ATTACH_FOLDER; w2.log.length = 0;
  assert.strictEqual(w2.run('reqAttachStatus')().files.complete, false); assert.strictEqual(w2.run('reqAttachOwnerBackfillUndo')().complete, false);
  assert.ok(!w2.log.some((x) => x[0] === 'createFolder' || x[0] === 'setProp')); assert.ok(!('REQ_ATTACH_FOLDER' in w2.props));
});
ok('B-02 上傳路徑維持舊行為：資料夾取不到時 lineHubAttachFolder_ 仍補建（與舊版同）', () => {
  const w = scene(NEW, { w: { getFolderThrows: true } }); w.props.REQ_ATTACH_FOLDER = 'GONE';
  w.run('lineHubAttachFolder_')(); assert.ok(w.log.some((x) => x[0] === 'createFolder'));
});
ok('B-03 OWNER=1：說明欄讀不到（有標記但這次讀失敗）→ busy，不退回舊規則給檔；說明欄讀得到時照常擋', () => {
  const { w, F } = ready(NEW, (F) => ({ SS_GF: [reqRow('R002', 'G03', F)] }), { shown: null });   // X 偽造單引用 V 的檔
  setMode(w, 'ATTACH_OWNER_ON', '1');
  eq(getAs(w, OPSK, F), { ok: false, error: 'not_found' });
  w.files[F].descThrows = true;
  eq(getAs(w, OPSK, F), { ok: false, error: 'busy', message: '暫時讀不到附件設定，請再試一次' });
  assert.ok(!w.log.some((x) => x[0] === 'setProp'));
});
ok('B-03 log：說明欄讀不到 → 照舊給檔、另記 OWNER_ERR（不記 OWNER）；開關全關時讀不到說明欄＝與舊版相同、不碰說明欄', () => {
  const { w, F } = ready(NEW, (F) => ({ SS_GF: [reqRow('R002', 'G03', F)] }), { shown: null });
  setMode(w, 'ATTACH_OWNER_ON', 'log'); w.files[F].descThrows = true;
  assert.strictEqual(getAs(w, OPSK, F).ok, true); const n2 = JSON.parse(w.props.ATT_NOTE); assert.ok(n2.OWNER_ERR && !n2.OWNER);
  const A = ready(NEW, (F) => ({ SS_GF: [reqRow('R002', 'G03', F)] }), { shown: null }), B = ready(OLD, (F) => ({ SS_GF: [reqRow('R002', 'G03', F)] }), { shown: null });
  A.w.files[A.F].descThrows = true; B.w.files[B.F].descThrows = true;
  A.w.counters.descReads = 0;
  eq(getAs(A.w, OPSK, A.F), getAs(B.w, OPSK, B.F));
  assert.strictEqual(A.w.counters.descReads, 0, 'B-R2-02：開關全關時完全不讀說明欄（待審路徑）');
});
ok('B-R2-02 off 完全不讀說明欄：待審、指定日期兩條路徑讀取次數都是 0；log 模式同樣情境會讀（對照，證明計數器有效）', () => {
  const rows = (F) => ({ SS_GF: [reqRow('R001', 'G09', F, 'pending'), reqRow('R002', 'G09', F, 'approved')] });
  const { w, F } = ready(NEW, rows, { shown: null });
  w.counters.descReads = 0;
  assert.strictEqual(getAs(w, OPSK, F).ok, true); assert.strictEqual(getAs(w, OPSK, F, '', '2026-12-20').ok, true);
  assert.strictEqual(w.counters.descReads, 0, 'off 不可讀說明欄');
  setMode(w, 'ATTACH_OWNER_ON', 'log'); w.counters.descReads = 0;
  assert.strictEqual(getAs(w, OPSK, F).ok, true); assert.ok(w.counters.descReads > 0, 'log 模式會讀說明欄（對照）');
});
ok('B-R2-01 故障差分（刻意差異 3e）：開關全關、讀 OPS_ONLY／OWNER 開關丟例外 → 回 busy（基準此時會給檔，刻意改為 busy；Codex r2 B-R2-01）；不給任何基準不會給的檔', () => {
  const BUSY = { ok: false, error: 'busy', message: '暫時讀不到附件設定，請再試一次' };
  const rows = (F) => ({ SS_GF: [reqRow('R001', 'G09', F, 'pending'), reqRow('R002', 'G09', F, 'approved')] });
  const paths = { 主管待審: (w, F) => getAs(w, OPSK, F), 主管指定日期: (w, F) => getAs(w, OPSK, F, '', '2026-12-20') };
  ['ATTACH_GET_OPS_ONLY', 'ATTACH_OWNER_ON'].forEach((k) => Object.keys(paths).forEach((pn) => {
    const A = ready(NEW, rows, { shown: null }), B = ready(OLD, rows, { shown: null });
    assert.ok(!('ATTACH_GET_OPS_ONLY' in A.w.props) && !('ATTACH_OWNER_ON' in A.w.props), '前提：開關全關');
    A.w.sb.__w.o.getPropThrows = {}; A.w.sb.__w.o.getPropThrows[k] = true;
    const base = paths[pn](B.w, B.F), got = paths[pn](A.w, A.F);
    assert.strictEqual(base.ok, true, k + '／' + pn + '：基準此時會給檔');
    eq(got, BUSY, k + '／' + pn + '：刻意差異 3e，改回 busy');
    assert.ok(!(got.ok && !base.ok), '不給基準不會給的檔');
  }));
  // 對照：開關讀得到（全關）→ 兩條路徑與基準逐欄相同
  const A = ready(NEW, rows, { shown: null }), B = ready(OLD, rows, { shown: null });
  Object.keys(paths).forEach((pn) => eq(paths[pn](A.w, A.F), paths[pn](B.w, B.F), pn));
});
console.log('\n' + n + ' 項通過' + (bad ? '、' + bad + ' 項失敗' : ''));
if (bad) process.exitCode = 1;
