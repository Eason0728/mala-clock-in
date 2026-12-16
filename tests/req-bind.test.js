// 核定工時綁定申請單（2026-11-06 Eason）：超過 8 小時要有加班單、少卡要有忘打卡單，沒有就整天送不出；
// 超過 7 天同仁補不了 → 店長在管理系統代開（mgr_req_proxy），代開的單只有總監層級（營運系統代轉時帶 director_ok）能審。
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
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
    appendRow(row) { data.push(row.slice()); },
    getLastColumn() { return data[0] ? data[0].length : 0; },
    getLastRow() { return data.length; },      // 2026-11-26 打回改成先讀再寫、出錯倒回（Requests.gs reqMoveApply_）：留底分頁要看最後一列、倒回時刪列（同真的試算表）
    deleteRow(r) { data.splice(r - 1, 1); },
  };
}
function makeEnv(now) {
  const sheets = {
    managers: sheet('managers', [['name', 'key', 'active', 'allow_acting'], ['測試主管', 'MK', 'true', ''], ['門市營運系統', 'SYS', 'true', 'TRUE']]),
    roster: sheet('roster', [['emp_id', 'name', 'active', 'line_user_id'], ['E01', '測試一', 'true', 'U1'], ['E02', '測試二', 'true', '']]),
  };
  const props = { REQ_STRICT_FROM: '2026-11-11', REQ_RELAX_DOC: 'off' };   // 第 4 批（2026-12-02）：這支測改之前的擋法，A01 放寬開關固定關；放行另見 att-ux-b4.test.js   // 2026-11-17 加嚴預設改 11/1 起；這支有測加嚴前的日子，固定用原本的 11/11
  let nowIso = now || '2026-11-20T16:00:00+08:00';
  let rnd = 0;
  const seqMath = Object.assign(Object.create(Math), { random: () => (rnd++ % 1296) / 1296 });
  const sb = {
    console, Date, JSON, Math: seqMath, String, Number, isNaN, isFinite, parseInt, Object, Array, RegExp,
    CONFIG: {},
    getSS: () => ({ getSheetByName: (nm) => sheets[nm] || null, insertSheet: (nm) => (sheets[nm] = sheet(nm)) }),
    readSheetAsObjects: (sh) => {
      const h = sh.data[0] || [];
      return { headers: h, rows: sh.data.slice(1).map((r, i) => { const o = { __rowIndex: i + 2 }; h.forEach((k, j) => { o[k] = r[j] === undefined ? '' : r[j]; }); return o; }) };
    },
    normCellDate: (v) => String(v), normCellTs: (v) => String(v),
    nowTaipeiIso: () => nowIso, todayTaipeiStr: () => nowIso.slice(0, 10),
    liffEvents_: () => sb.__events,
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
  };
  sb.__events = [];
  vm.createContext(sb);
  vm.runInContext([extractConst(codeSrc, 'LEAVE_TYPES'), extract(codeSrc, 'findManagerByKey'), extract(codeSrc, 'actingName_'), extract(codeSrc, 'sheetSafeText_'),
                   extract(codeSrc, 'findRosterByEmpId'), extract(codeSrc, 'gapExplainedByBreak'),
                   fs.readFileSync(ROOT + '/apps-script/Requests.gs', 'utf8')].join('\n'), sb);
  // 這支測代開與綁單，測試的「今天」在 11/20：先把 T01 不限期限（11/28 以前 11 月的日子同仁能自己補）關掉，照 4 天規則測（T01 那段見 req-past-4d.test.js）
  vm.runInContext("REQ_PAST_OPEN_TO_ = '2026-10-31';", sb);
  sb.__sheets = sheets; sb.__props = props;
  return sb;
}
const D = '2026-11-10';
const ms = (hm, d) => Date.parse((d || D) + 'T' + hm + ':00+08:00');
const P = (a, b) => ({ startMs: ms(a), endMs: ms(b) });
const S = (a, b) => ({ inMs: a ? ms(a) : null, outMs: b ? ms(b) : null });
const BRK = { startMs: ms('12:00'), endMs: ms('13:00') };
// 直接往 requests 分頁塞已核准／審核中的單
function addReq(sb, r) {
  const ss = sb.getSS();
  const sh = sb.reqSheet_(ss, true);
  const row = Object.assign({ id: 'x' + Math.random(), created_at: '2026-11-10T20:00:00+08:00', emp_id: 'E01', name: '測試一', date: D, status: 'approved' }, r);
  sh.appendRow(sb.reqHeads_(sh).map((h) => (row[h] === undefined ? '' : row[h])));
}

/* ── 少幾張卡 ── */
const sb0 = makeEnv();
ok('打卡完整一段＝0 張', () => assert.strictEqual(sb0.reqBindMissCards_([P('09:00', '17:00')], [S('08:55', '17:05')], null), 0));
ok('央廚中午休息帶：兩段核定、一段打卡＝0 張', () => assert.strictEqual(sb0.reqBindMissCards_([P('08:00', '12:00'), P('13:00', '17:00')], [S('07:58', '17:02')], BRK), 0));
ok('沒有休息帶的店中間休息沒打＝2 張', () => assert.strictEqual(sb0.reqBindMissCards_([P('11:00', '14:00'), P('17:00', '21:00')], [S('11:00', '21:00')], null), 2));
ok('拆段核定（間隔 0）＝0 張', () => assert.strictEqual(sb0.reqBindMissCards_([P('09:00', '17:00'), P('17:00', '19:00')], [S('09:00', '19:00')], null), 0));
ok('只有上班卡＝1 張', () => assert.strictEqual(sb0.reqBindMissCards_([P('09:00', '17:00')], [S('08:55', null)], null), 1));
ok('完全沒打卡＝2 張', () => assert.strictEqual(sb0.reqBindMissCards_([P('09:00', '17:00')], [], null), 2));
ok('兩段各自打卡＝0 張', () => assert.strictEqual(sb0.reqBindMissCards_([P('11:00', '14:00'), P('17:00', '21:00')], [S('11:00', '14:00'), S('17:00', '21:00')], null), 0));
ok('第二段只有下班卡＝1 張', () => assert.strictEqual(sb0.reqBindMissCards_([P('11:00', '14:00'), P('17:00', '21:00')], [S('11:00', '14:00'), S(null, '21:00')], null), 1));

/* ── 核定檢查 ── */
ok('8 小時整、打卡完整＝放行', () => {
  const sb = makeEnv();
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D, 8, [P('09:00', '17:00')], [S('09:00', '17:00')], null), null);
});
ok('9.5 小時沒加班單＝擋，訊息講缺 1.5 小時', () => {
  const sb = makeEnv();
  const r = sb.reqBindCheck_(sb.getSS(), 'E01', D, 9.5, [P('09:00', '18:30')], [S('09:00', '18:30')], null);
  assert.strictEqual(r.error, 'need_request');
  assert.ok(/1\.5 小時要有加班單/.test(r.message), r.message);
  assert.strictEqual(r.need.ot_hours, 1.5);
});
ok('加班單 1 小時不夠蓋 1.5 小時＝擋；再一張 0.5 小時就放行', () => {
  const sb = makeEnv();
  addReq(sb, { kind: 'ot', start: '17:00', end: '18:00', hours: 1 });
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D, 9.5, [P('09:00', '18:30')], [S('09:00', '18:30')], null).error, 'need_request');
  addReq(sb, { kind: 'ot', start: '18:00', end: '18:30', hours: 0.5 });
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D, 9.5, [P('09:00', '18:30')], [S('09:00', '18:30')], null), null);
});
ok('審核中的加班單不算，訊息提醒先去審核', () => {
  const sb = makeEnv();
  addReq(sb, { kind: 'ot', start: '17:00', end: '18:30', hours: 1.5, status: 'pending' });
  const r = sb.reqBindCheck_(sb.getSS(), 'E01', D, 9.5, [P('09:00', '18:30')], [S('09:00', '18:30')], null);
  assert.ok(/1 張申請還在審核中/.test(r.message), r.message);
});
ok('沒綁 LINE：第一張還在審核，訊息帶沒綁 LINE，可繼續代開第二張；有綁 LINE 不帶', () => {
  const sb = makeEnv();
  addReq(sb, { kind: 'miss', emp_id: 'E02', miss_type: 'out', end: '18:30', status: 'pending' });
  const r = sb.reqBindCheck_(sb.getSS(), 'E02', D, 9.5, [P('09:00', '18:30')], [S('09:00', '18:30')], null);
  assert.ok(/1 張申請還在審核中/.test(r.message) && /沒綁 LINE/.test(r.message), r.message);
  addReq(sb, { kind: 'miss', emp_id: 'E01', miss_type: 'out', end: '18:30', status: 'pending' });
  const r2 = sb.reqBindCheck_(sb.getSS(), 'E01', D, 9.5, [P('09:00', '18:30')], [S('09:00', '18:30')], null);
  assert.ok(!/沒綁 LINE/.test(r2.message), r2.message);
});
ok('別人的單、別天的單不算', () => {
  const sb = makeEnv();
  addReq(sb, { kind: 'ot', hours: 2, emp_id: 'E02' });
  addReq(sb, { kind: 'ot', hours: 2, date: '2026-11-11' });
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D, 9.5, [P('09:00', '18:30')], [S('09:00', '18:30')], null).error, 'need_request');
});
ok('少下班卡：有已核准的忘打卡（補下班）就放行', () => {
  const sb = makeEnv();
  const args = [sb.getSS(), 'E01', D, 8, [P('09:00', '17:00')], [S('09:00', null)], null];
  assert.ok(/少了 1 張打卡/.test(sb.reqBindCheck_(...args).message));
  addReq(sb, { kind: 'miss', miss_type: 'out', end: '17:00' });
  assert.strictEqual(sb.reqBindCheck_(...args), null);
});
ok('中間休息沒打 2 張：補休息單（算 2 張）就放行', () => {
  const sb = makeEnv();
  const args = [sb.getSS(), 'E01', D, 7, [P('11:00', '14:00'), P('17:00', '21:00')], [S('11:00', '21:00')], null];
  assert.strictEqual(sb.reqBindCheck_(...args).need.miss_cards, 2);
  addReq(sb, { kind: 'miss', miss_type: 'break', start: '17:00', end: '14:00' });
  assert.strictEqual(sb.reqBindCheck_(...args), null);
});
ok('那天有已核准的出差單：整天沒打卡不擋；有打卡湊不成完整一段照樣要忘打卡單（2026-11-10 Eason；超時仍要加班單）', () => {
  const sb = makeEnv();
  addReq(sb, { kind: 'trip', leave_type: '出差', hours: 4 });
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D, 8, [P('09:00', '17:00')], [], null), null);
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D, 8, [P('09:00', '17:00')], [S('09:00', null)], null).error, 'need_request');
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D, 8, [P('09:00', '13:00'), P('14:00', '18:00')], [S('09:00', '13:00')], null), null, '出差半天：另一段打卡完整 → 不用忘打卡單');
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D, 9, [P('09:00', '18:00')], [], null).error, 'need_request');
});
ok('超時＋缺卡兩個問題一起講', () => {
  const sb = makeEnv();
  const r = sb.reqBindCheck_(sb.getSS(), 'E01', D, 10, [P('09:00', '19:00')], [S('09:00', null)], null);
  assert.ok(/加班單/.test(r.message) && /忘打卡單/.test(r.message), r.message);
});
ok('整天請假（沒有時段）不看', () => {
  const sb = makeEnv();
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D, 0, [], [], null), null);
});
ok('上線日以前的日子不擋；REQ_BIND_FROM 可改、off 整個關掉', () => {
  const sb = makeEnv();
  const a = (d) => sb.reqBindCheck_(sb.getSS(), 'E01', d, 9, [P('09:00', '18:00')], [], null);
  assert.strictEqual(a('2026-10-31'), null);
  assert.strictEqual(a('2026-11-01').error, 'need_request');   // 2026-11-13 起算日改 11/1
  assert.strictEqual(a('2026-11-05').error, 'need_request');
  sb.__props.REQ_BIND_FROM = '2026-12-01';
  assert.strictEqual(a('2026-11-10'), null);
  sb.__props.REQ_BIND_FROM = 'off';
  assert.strictEqual(a('2026-12-10'), null);
});

/* ── Code.gs 掛鉤位置 ── */
ok('handleMgrApprove 在寫入核定前呼叫 reqBindCheck_，舊 Requests 沒有就跳過', () => {
  const fn = extract(codeSrc, 'handleMgrApprove');
  const i = fn.indexOf("typeof reqBindCheck_ === 'function'"), j = fn.indexOf('appendApprovedRow_(');
  assert.ok(i > 0 && j > i, '掛鉤要在 appendApprovedRow_ 之前');
  assert.ok(/reqBindCheck_\(ss, String\(body\.emp_id\), date, approvedHours, periodsMs, punchMs, noPunchBreakWindow\(date\),/.test(fn));
});

/* ── 主管代開 ── */
const ACT = { mgr_key: 'SYS', acting_name: '林店長（S1）' };
const proxyBody = (o) => Object.assign({ action: 'mgr_req_proxy', emp_id: 'E01', kind: 'ot', date: '2026-11-10', start: '18:00', end: '19:30', reason: '盤點' }, ACT, o);
ok('代開只能用營運系統個人帳號（本店主管鑰匙不行）', () => {
  const sb = makeEnv();
  assert.strictEqual(sb.handleMgrReqProxy_(proxyBody({ mgr_key: 'MK', acting_name: undefined })).error, 'acting_only');
});
ok('4 天內不能代開（2026-11-14 由 7 改 4）；超過 90 天也不行', () => {
  const sb = makeEnv();
  assert.strictEqual(sb.handleMgrReqProxy_(proxyBody({ date: '2026-11-16' })).error, 'not_old');
  assert.strictEqual(sb.handleMgrReqProxy_(proxyBody({ date: '2026-08-01' })).error, 'too_old');
});
ok('沒綁 LINE：今天和 7 天內可代開，一樣送總監審；未來日期不行；有綁 LINE 照舊不行', () => {
  const sb = makeEnv();
  const r = sb.handleMgrReqProxy_(proxyBody({ emp_id: 'E02', date: '2026-11-13' }));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.request.proxy_by, '林店長（S1）');
  assert.strictEqual(sb.handleMgrReqProxy_(proxyBody({ emp_id: 'E02', kind: 'leave', leave_type: '事假', hours: 4, reason: '家裡有事', date: sb.todayTaipeiStr() })).ok, true);
  assert.strictEqual(sb.handleMgrReqProxy_(proxyBody({ emp_id: 'E02', date: '2026-12-31' })).error, 'not_old');
  assert.strictEqual(sb.handleMgrReqProxy_(proxyBody({ emp_id: 'E01', date: '2026-11-16' })).error, 'not_old');
  assert.strictEqual(sb.handleMgrReqProxy_(proxyBody({ emp_id: 'E02', date: '2026-08-01' })).error, 'too_old');
});
ok('核定被擋：沒綁 LINE 叫店長代開，有綁 LINE 照舊叫同仁補', () => {
  const sb = makeEnv();
  const a = sb.reqBindCheck_(sb.getSS(), 'E02', D, 9.5, [P('09:00', '18:30')], [S('09:00', '18:30')], null);
  assert.ok(/沒綁 LINE/.test(a.message) && /代開申請/.test(a.message), a.message);
  const b = sb.reqBindCheck_(sb.getSS(), 'E01', D, 9.5, [P('09:00', '18:30')], [S('09:00', '18:30')], null);
  assert.ok(!/沒綁 LINE/.test(b.message) && /在 LINE/.test(b.message), b.message);
});
ok('只限加班、忘打卡', () => {
  const sb = makeEnv();
  assert.strictEqual(sb.handleMgrReqProxy_(proxyBody({ kind: 'xx' })).error, 'bad_kind');
});
ok('代開成功：審核中、記代開人、摘要標代開人姓名', () => {
  const sb = makeEnv();
  const r = sb.handleMgrReqProxy_(proxyBody());
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.request.status, 'pending');
  assert.strictEqual(r.request.proxy_by, '林店長（S1）');
  assert.ok(/（林店長代開）$/.test(r.summary), r.summary);
});
ok('忘打卡代開照樣檢查那天真的缺卡', () => {
  const sb = makeEnv();
  sb.__events = [{ ts: '2026-11-10T09:00:00+08:00', emp_id: 'E01', type: 'in', status: 'ok' }];
  const bad = sb.handleMgrReqProxy_(proxyBody({ kind: 'miss', miss_type: 'in', start: '09:00', end: '' }));
  assert.strictEqual(bad.error, 'not_missing');
  const good = sb.handleMgrReqProxy_(proxyBody({ kind: 'miss', miss_type: 'out', start: '', end: '17:00' }));
  assert.ok(good.ok, JSON.stringify(good));
});
ok('代開的單：本店主管、沒有 director_ok、代開人自己都不能審；總監層級可以', () => {
  const sb = makeEnv();
  const id = sb.handleMgrReqProxy_(proxyBody()).request.id;
  assert.strictEqual(sb.handleMgrReqDecide_({ mgr_key: 'MK', id, decision: 'approve' }).error, 'director_review');
  assert.strictEqual(sb.handleMgrReqDecide_(Object.assign({ id, decision: 'approve' }, ACT)).error, 'director_review');
  assert.strictEqual(sb.handleMgrReqDecide_(Object.assign({ id, decision: 'approve', director_ok: true }, ACT)).error, 'self_proxy');
  assert.strictEqual(sb.handleMgrReqDecide_({ mgr_key: 'SYS', acting_name: '王總監（S9）', id, decision: 'approve', director_ok: 'true' }).error, 'director_review', '字串 true 不算');
  const r = sb.handleMgrReqDecide_({ mgr_key: 'SYS', acting_name: '王總監（S9）', id, decision: 'approve', director_ok: true });
  assert.ok(r.ok && r.status === 'approved', JSON.stringify(r));
});
ok('待審清單：代開的單標 upper／director', () => {
  const sb = makeEnv();
  sb.handleMgrReqProxy_(proxyBody());
  const it = sb.handleMgrReqPending_({ mgr_key: 'MK' }).items[0];
  assert.strictEqual(it.upper, true);
  assert.strictEqual(it.upper_kind, 'director');
});
ok('批次核准跳過代開的單；作廢也要總監層級', () => {
  const sb = makeEnv();
  const id = sb.handleMgrReqProxy_(proxyBody()).request.id;
  const b = sb.handleMgrReqDecideBatch_({ mgr_key: 'MK', ids: [id], decision: 'approve' });
  assert.strictEqual(b.done.length, 0);
  assert.ok(/總監層級/.test(b.skipped[0].reason));
  sb.handleMgrReqDecide_({ mgr_key: 'SYS', acting_name: '王總監（S9）', id, decision: 'approve', director_ok: true });
  assert.strictEqual(sb.handleMgrReqVoid_({ mgr_key: 'MK', id, reason: '錯' }).error, 'director_review');
  assert.ok(sb.handleMgrReqVoid_({ mgr_key: 'SYS', acting_name: '王總監（S9）', id, reason: '錯', director_ok: true }).ok);
});
ok('代開核准後，那天核定就過得了加班那關', () => {
  const sb = makeEnv();
  const id = sb.handleMgrReqProxy_(proxyBody({ start: '17:00', end: '18:30' })).request.id;
  sb.handleMgrReqDecide_({ mgr_key: 'SYS', acting_name: '王總監（S9）', id, decision: 'approve', director_ok: true });
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D, 9.5, [P('09:00', '18:30')], [S('09:00', '18:30')], null), null);
});
ok('同仁自己送的單不受影響（照舊本店主管審）', () => {
  const sb = makeEnv();
  addReq(sb, { id: 'own1', kind: 'ot', hours: 1, status: 'pending' });
  assert.ok(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: 'own1', decision: 'approve' }).ok);
});

/* ── 核定加嚴（2026-11-11 起）── */
const D2 = '2026-11-20';
const P2 = (a, b) => ({ startMs: ms(a, D2), endMs: ms(b, D2) });
const S2 = (a, b) => ({ inMs: a ? ms(a, D2) : null, outMs: b ? ms(b, D2) : null });
const R2 = (o) => Object.assign({ date: D2 }, o);
const chk = (sb, h, ps, ss, opt) => sb.reqBindCheck_(sb.getSS(), 'E01', D2, h, ps, ss, null, opt);
const full95 = [P2('09:00', '18:30')], seg95 = [S2('09:00', '18:30')];
ok('11/10 以前只跑舊規則：時段不對不擋', () => {
  const sb = makeEnv();
  addReq(sb, { date: '2026-11-10', kind: 'ot', start: '06:00', end: '07:30', hours: 1.5 });
  const P15 = (a, b) => ({ startMs: ms(a, '2026-11-10'), endMs: ms(b, '2026-11-10') });
  const S15 = (a, b) => ({ inMs: ms(a, '2026-11-10'), outMs: ms(b, '2026-11-10') });
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', '2026-11-10', 9.5, [P15('09:00', '18:30')], [S15('09:00', '18:30')], null, {}), null);
});
ok('規則 1：時段在核定內放行；前後 15 分鐘內放行；超過擋', () => {
  let sb = makeEnv(); addReq(sb, R2({ kind: 'ot', start: '17:00', end: '18:30', hours: 1.5 }));
  assert.strictEqual(chk(sb, 9.5, full95, seg95, {}), null);
  sb = makeEnv(); addReq(sb, R2({ kind: 'ot', start: '17:15', end: '18:45', hours: 1.5 }));
  assert.strictEqual(chk(sb, 9.5, full95, seg95, {}), null);
  sb = makeEnv(); addReq(sb, R2({ kind: 'ot', start: '17:30', end: '19:00', hours: 1.5 }));
  const r = chk(sb, 9.5, full95, seg95, {});
  assert.strictEqual(r.error, 'need_request'); assert.ok(/不在核定時段內/.test(r.message), r.message);
});
ok('規則 1：跨夜班凌晨的加班單算得進去；當天有出差時數不比時段', () => {
  let sb = makeEnv(); addReq(sb, R2({ kind: 'ot', start: '00:00', end: '01:30', hours: 1.5 }));
  const night = [{ startMs: ms('16:00', D2), endMs: ms('01:30', '2026-11-21') }];
  assert.strictEqual(chk(sb, 9.5, night, [{ inMs: night[0].startMs, outMs: night[0].endMs }], {}), null);
  sb = makeEnv(); addReq(sb, R2({ kind: 'ot', start: '06:00', end: '07:30', hours: 1.5 })); addReq(sb, R2({ kind: 'trip', leave_type: '出差', hours: 2 }));
  assert.strictEqual(chk(sb, 9.5, [P2('09:00', '16:30')], [S2('09:00', '16:30')], { trip_hours: 2, leaves: [{ type: '出差', hours: 2 }] }), null);
});
ok('規則 2：單少擋、多 15 分鐘內放行、多更多擋', () => {
  let sb = makeEnv(); addReq(sb, R2({ kind: 'ot', start: '17:00', end: '18:15', hours: 1.25 }));
  assert.ok(/1\.5 小時要有加班單/.test(chk(sb, 9.5, full95, seg95, {}).message));
  sb = makeEnv(); addReq(sb, R2({ kind: 'ot', start: '17:00', end: '18:45', hours: 1.75 }));
  assert.strictEqual(chk(sb, 9.5, full95, seg95, {}), null);
  sb = makeEnv(); addReq(sb, R2({ kind: 'ot', start: '17:00', end: '18:45', hours: 2 }));
  assert.ok(/多超過 15 分鐘/.test(chk(sb, 9.5, full95, seg95, {}).message));
});
ok('規則 2：休息日／例假整天都算加班；班表查不到或上班日照一般日', () => {
  const ps = [P2('10:00', '14:00')], ss = [S2('10:00', '14:00')];
  let sb = makeEnv();
  assert.ok(/都算加班/.test(chk(sb, 4, ps, ss, { sched_day: 'H' }).message));
  assert.ok(/都算加班/.test(chk(sb, 4, ps, ss, { sched_day: 'R' }).message));
  assert.strictEqual(chk(sb, 4, ps, ss, { sched_day: 'W' }), null);
  assert.strictEqual(chk(sb, 4, ps, ss, {}), null);
  sb = makeEnv(); addReq(sb, R2({ kind: 'ot', start: '10:00', end: '14:00', hours: 4 }));
  assert.strictEqual(chk(sb, 4, ps, ss, { sched_day: 'H' }), null);
  assert.ok(/請先把加班單作廢/.test(chk(sb, 4, ps, ss, {}).message), '查不到班表＝一般日，未滿 8 小時有單要作廢');
  assert.strictEqual(chk(sb, 4, ps, ss, { acting: false }), null, '舊值班頁不知道班表，休息日的加班單不能被判成要作廢');
});
ok('規則 3：沒單擋、假別不同擋、時數不同擋、有單沒登記擋、相符放行', () => {
  const ps = [P2('09:00', '13:00')], ss = [S2('09:00', '13:00')];
  let sb = makeEnv();
  assert.ok(/沒有已核准的假單/.test(chk(sb, 4, ps, ss, { leaves: [{ type: '病假', hours: 4 }] }).message));
  sb = makeEnv(); addReq(sb, R2({ kind: 'leave', leave_type: '事假', hours: 4 }));
  const m = chk(sb, 4, ps, ss, { leaves: [{ type: '病假', hours: 4 }] }).message;
  assert.ok(/病假/.test(m) && /有已核准的事假/.test(m), m);
  sb = makeEnv(); addReq(sb, R2({ kind: 'leave', leave_type: '病假', hours: 4 }));
  assert.ok(/已核准的單是 4 小時/.test(chk(sb, 4, ps, ss, { leaves: [{ type: '病假', hours: 3 }] }).message));
  assert.ok(/核定沒有登記/.test(chk(sb, 4, ps, ss, { leaves: [] }).message));
  assert.strictEqual(chk(sb, 4, ps, ss, { leaves: [{ type: '病假', hours: 4 }] }), null);
});
ok('規則 3：整天請假（沒有時段）也看；審核中的假單不算', () => {
  let sb = makeEnv();
  assert.strictEqual(chk(sb, 0, [], [], { leaves: [{ type: '特休', hours: 8 }] }).error, 'need_request');
  addReq(sb, R2({ kind: 'leave', leave_type: '特休', hours: 8, status: 'pending' }));
  assert.ok(/審核中/.test(chk(sb, 0, [], [], { leaves: [{ type: '特休', hours: 8 }] }).message));
  sb = makeEnv(); addReq(sb, R2({ kind: 'leave', leave_type: '特休', hours: 8 }));
  assert.strictEqual(chk(sb, 0, [], [], { leaves: [{ type: '特休', hours: 8 }] }), null);
});
ok('規則 4（2026-11-14 改）：只看核定比打卡多；早到晚走不擋、遲到那段不算、寫原因不再放行、休息帶扣掉', () => {
  const sb = makeEnv();
  sb.__props.REQ_CARD_REASON_FROM = 'off';      // 這段只測「核定比打卡多」；每張卡差 30 分要原因另外測（檔尾）
  // 打卡比核定多（核定 09:00–16:30、打卡到 17:00）：多出的不算，不用原因
  assert.strictEqual(chk(sb, 7.5, [P2('09:00', '16:30')], [S2('09:00', '17:00')], {}), null);
  // 核定比打卡多 30 分鐘（核定到 17:00、16:30 就下班）：要有單，逐條回 over_credit、要補申請
  const r = chk(sb, 8, [P2('09:00', '17:00')], [S2('09:00', '16:30')], {});
  assert.strictEqual(r.error, 'need_request'); assert.strictEqual(r.need.over_min, 30);
  assert.strictEqual(JSON.stringify(r.probs.map((x) => x.rule)), '["over_credit"]'); assert.strictEqual(r.need_doc, true); assert.ok(/補申請/.test(r.message));
  // 寫原因不再放行
  assert.strictEqual(chk(sb, 8, [P2('09:00', '17:00')], [S2('09:00', '16:30')], { diff_reason: '店長同意' }).error, 'need_request');
  // 29 分鐘：放行
  assert.strictEqual(chk(sb, 8, [P2('09:00', '17:00')], [{ inMs: ms('09:00', D2), outMs: ms('16:31', D2) }], {}), null);
  // 遲到 45 分（核定留班表開頭）：遲到那段不算比打卡多（打卡端照標遲到、薪資照扣）
  assert.strictEqual(chk(sb, 8, [P2('09:00', '17:00')], [S2('09:45', '17:00')], {}), null);
  // 休息帶不打卡：扣掉
  const brk = { startMs: ms('12:00', D2), endMs: ms('13:00', D2) };
  assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D2, 8, [P2('08:00', '12:00'), P2('13:00', '17:00')], [S2('08:00', '17:00')], brk, {}), null);
  // 中途離開 1 小時、核定照整天：比打卡多 60 分
  const r2 = sb.reqBindCheck_(sb.getSS(), 'E01', D2, 8, [P2('08:00', '12:00'), P2('13:00', '17:00')], [S2('08:00', '14:00'), S2('15:00', '17:00')], brk, {});
  assert.strictEqual(r2.need.over_min, 60);
});
ok('開關：REQ_STRICT_FROM off 只關加嚴；REQ_BIND_FROM off 全關', () => {
  let sb = makeEnv(); sb.__props.REQ_STRICT_FROM = 'off'; addReq(sb, R2({ kind: 'ot', start: '06:00', end: '07:30', hours: 1.5 }));
  assert.ok(/沒有打卡紀錄/.test(chk(sb, 9.5, full95, seg95, {}).message));   // 加班單要有打卡佐證另有開關（2026-11-14）
  sb.__props.REQ_OT_PUNCH_FROM = 'off';
  assert.strictEqual(chk(sb, 9.5, full95, seg95, {}), null);
  assert.strictEqual(chk(sb, 10, [P2('09:00', '19:00')], [S2('09:00', '19:00')], {}).error, 'need_request');
  sb = makeEnv(); sb.__props.REQ_BIND_FROM = 'off';
  assert.strictEqual(chk(sb, 10, [P2('09:00', '19:00')], [S2('09:00', '19:00')], {}), null);
});
ok('代開假單與出差單：超過 7 天可開、7 天內不行、核准後核定過得了', () => {
  const sb = makeEnv();
  const base = { mgr_key: 'SYS', acting_name: '王店長（S1）', emp_id: 'E01', date: D, reason: '補單' };
  assert.strictEqual(sb.handleMgrReqProxy_(Object.assign({}, base, { kind: 'leave', leave_type: '事假', hours: 4, date: '2026-11-18' })).error, 'not_old');
  assert.strictEqual(sb.handleMgrReqProxy_(Object.assign({}, base, { kind: 'leave', leave_type: '事假', hours: 4, reason: '' })).error, 'need_reason');
  const a = sb.handleMgrReqProxy_(Object.assign({}, base, { kind: 'leave', leave_type: '事假', hours: 4 }));
  assert.ok(a.ok, JSON.stringify(a));
  assert.strictEqual(sb.handleMgrReqDecide_({ mgr_key: 'MK', id: a.request.id, decision: 'approve' }).error, 'director_review');
  assert.ok(sb.handleMgrReqDecide_({ mgr_key: 'SYS', acting_name: '王總監（S9）', id: a.request.id, decision: 'approve', director_ok: true }).ok);
  const t = sb.handleMgrReqProxy_(Object.assign({}, base, { kind: 'trip', hours: 3, place: '總部辦公室', why: '會議', date: '2026-11-09' }));
  assert.ok(t.ok, JSON.stringify(t));
});
ok('核定紀錄：有原因才補 diff_reason 欄，沒有就照舊 8 欄', () => {
  const sb = makeEnv();
  vm.runInContext(extractConst(codeSrc, 'APPROVED_HEADERS') + extract(codeSrc, 'appendApprovedRow_'), sb);
  const sh = sheet('approved', [['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at']]);
  const row8 = [D2, 'E01', '測試一', '09:00-16:30', 7.5, '正常', '主管', 'x'];
  sb.appendApprovedRow_(sh, row8, [], '');
  assert.strictEqual(sh.data[0].length, 8); assert.strictEqual(sh.data[1].length, 8);
  sb.appendApprovedRow_(sh, row8, [], '提早離開');
  assert.deepStrictEqual(sh.data[0].slice(8), ['dup_ignore', 'diff_reason']);
  assert.strictEqual(sh.data[2][9], '提早離開'); assert.strictEqual(sh.data[2][8], '');
  sb.appendApprovedRow_(sh, row8, ['t1'], '');
  assert.strictEqual(sh.data[3][8], '["t1"]');
});
ok('只讀試算：列出問題、不寫入', () => {
  const sb = makeEnv();
  addReq(sb, R2({ kind: 'ot', start: '06:00', end: '07:30', hours: 1.5 }));
  const sheets = sb.__sheets;
  sheets.approved = sheet('approved', [['date', 'emp_id', 'name', 'periods', 'approved_hours'], [D2, 'E01', '測試一', '09:00-18:30', 9.5], [D2, 'E02', '測試二', '09:00-17:00', 8]]);
  sheets.events = sheet('events', [['ts']]); sheets.leave = sheet('leave', [['日期', '姓名', '假別', '時數'], [D2, '測試二', '病假', 1]]);
  Object.assign(sb, {
    checkAdmin: (b) => b.admin_key === 'AK',
    buildLatestApprovedMap: (rows) => { const m = {}; rows.forEach((r) => { (m[r.date] = m[r.date] || {})[r.emp_id] = r; }); return m; },
    dupIgnoreSet_: () => ({}), dropDupIgnored_: (e) => e, noPunchBreakWindow: () => null, addDaysStr: (d) => d,
    parsePeriodsStr: (x) => String(x).split(',').map((y) => ({ start: y.split('-')[0], end: y.split('-')[1] })),
    dayPunchSegments: (e, emp) => ({ segments: [emp === 'E01' ? { in: '09:00', out: '18:30' } : { in: '09:00', out: '17:00' }] }),
  });
  const before = JSON.stringify(sheets);
  assert.strictEqual(sb.handleApproveStrictPreview_({ admin_key: 'x', from: D2, to: D2 }).error, 'unauthorized');
  const r = sb.handleApproveStrictPreview_({ admin_key: 'AK', from: D2, to: D2 });
  assert.strictEqual(r.scanned, 2); assert.strictEqual(r.items.length, 2);
  assert.strictEqual(r.items[0].probs[0].rule, 'ot_slot');
  assert.strictEqual(r.items[1].probs[0].rule, 'leave');
  assert.strictEqual(JSON.stringify(sheets), before);
});
/* ── 已核定但缺單的日子打回待核定（2026-11-13，bind_revoke）── */
ok('bind_revoke：試算只讀；apply 把缺加班單、缺忘打卡單那幾天的核定列搬到 approved_revoked，有單的不動', () => {
  const sb = makeEnv('2026-11-13T10:00:00+08:00');
  const DA = '2026-11-03', DB = '2026-11-04';
  addReq(sb, { emp_id: 'E02', name: '測試二', date: DA, kind: 'ot', start: '17:00', end: '18:00', hours: 1 });
  const sheets = sb.__sheets;
  const H = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'mirror_src'];
  sheets.approved = sheet('approved', [H,
    [DA, 'E01', '測試一', '09:00-18:00', 9, '正常', '店長', '2026-11-03T22:00:00+08:00'],      // 舊的一筆
    [DA, 'E01', '測試一', '09:00-18:30', 9.5, '正常', '店長', '2026-11-03T23:00:00+08:00'],    // 最新：缺 1.5 小時加班單
    [DA, 'E02', '測試二', '09:00-18:00', 9, '正常', '店長', '2026-11-03T22:00:00+08:00'],      // 有 1 小時加班單：不動
    [DB, 'E01', '測試一', '09:00-17:00', 8, '下班忘刷卡', '店長', '2026-11-04T22:00:00+08:00'], // 少 1 張卡沒有忘打卡單
    ['2026-10-31', 'E01', '測試一', '09:00-19:00', 10, '正常', '店長', '2026-10-31T22:00:00+08:00'],
    [DB, 'HQ-01', '鏡像', '09:00-19:00', 10, '正常', '店長', '2026-11-04T22:00:00+08:00', 'CF']]);   // 鏡像列：不看、不搬
  const sh = sheets.approved;
  sh.getDataRange = () => ({ getValues: () => sh.data.map((r) => r.slice()) });
  sh.deleteRow = (r) => { sh.data.splice(r - 1, 1); };
  sheets.events = sheet('events', [['ts']]); sheets.leave = sheet('leave', [['日期', '姓名', '假別', '時數']]);
  Object.assign(sb, {
    checkAdmin: (b) => b.admin_key === 'AK',
    buildLatestApprovedMap: (rows) => { const m = {}; rows.forEach((r) => { const c = (m[r.date] = m[r.date] || {}); if (!c[r.emp_id] || r.entered_at >= c[r.emp_id].entered_at) c[r.emp_id] = r; }); return m; },
    dupIgnoreSet_: () => ({}), dropDupIgnored_: (e) => e, noPunchBreakWindow: () => null, addDaysStr: (d) => d,
    parsePeriodsStr: (x) => String(x).split(',').map((y) => ({ start: y.split('-')[0], end: y.split('-')[1] })),
    dayPunchSegments: (e, emp, d) => ({ segments: [d === DB ? { in: '09:00', out: null } : emp === 'E01' ? { in: '09:00', out: '18:30' } : { in: '09:00', out: '18:00' }] }),
    SpreadsheetApp: { flush() {} },
  });
  assert.strictEqual(sb.handleBindRevoke_({ admin_key: 'x', from: DA, to: DB }).error, 'unauthorized');
  assert.strictEqual(sb.handleBindRevoke_({ admin_key: 'AK', from: '2026-10-31', to: DB }).error, 'before_bind');
  assert.strictEqual(sb.handleBindRevoke_({ admin_key: 'AK', from: DA, to: '2026-11-11' }).error, 'strict_range');
  const before = JSON.stringify(sh.data);
  const pv = sb.handleBindRevoke_({ admin_key: 'AK', from: '2026-11-01', to: '2026-11-05' });
  assert.strictEqual(pv.apply, false); assert.strictEqual(pv.scanned, 3);
  assert.strictEqual(JSON.stringify(pv.items.map((x) => x.date + ' ' + x.emp_id)), JSON.stringify([DA + ' E01', DB + ' E01']));
  assert.ok(/加班單/.test(pv.items[0].probs[0]), pv.items[0].probs[0]);
  assert.ok(/忘打卡單/.test(pv.items[1].probs[0]), pv.items[1].probs[0]);
  assert.strictEqual(JSON.stringify(sh.data), before);   // 試算不寫
  assert.ok(!sheets.approved_revoked);
  const ap = sb.handleBindRevoke_({ admin_key: 'AK', from: '2026-11-01', to: '2026-11-05', apply: true });
  assert.strictEqual(ap.moved, 3);   // E01 11/3 兩筆（含舊的）＋ E01 11/4 一筆
  assert.strictEqual(JSON.stringify(sh.data.slice(1).map((r) => r[0] + ' ' + r[1])), JSON.stringify([DA + ' E02', '2026-10-31 E01', DB + ' HQ-01']));
  const bak = sheets.approved_revoked.data;
  assert.strictEqual(JSON.stringify(bak[0]), JSON.stringify(H.concat(['revoked_at', 'revoke_reason'])));
  assert.strictEqual(bak.length, 4);
  assert.deepStrictEqual(bak.slice(1).map((r) => r[4]), [9, 9.5, 8]);   // 原順序留底、數字原樣
  assert.ok(bak.slice(1).every((r) => r[9] === '2026-11-13T10:00:00+08:00' && r[10]));
  const again = sb.handleBindRevoke_({ admin_key: 'AK', from: '2026-11-01', to: '2026-11-05', apply: true });
  assert.strictEqual(again.moved, 0);   // 再跑一次不會多搬
});

/* ── 作廢申請時，那天的核定一起打回待核定（2026-11-14 Eason 1A 2A）── */
function finalEnv() {
  const sb = makeEnv('2026-11-14T09:00:00+08:00');
  const sheets = sb.__sheets;
  const AH = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason', 'mirror_src'];
  sheets.approved = sheet('approved', [AH,
    ['2026-11-01', 'E01', '測試一', '09:00-16:00', 7, '正常', '店長', '2026-11-02T10:00:00+08:00'],
    ['2026-11-01', 'E01', '測試一', '09:00-17:00', 8, '正常', '店長', '2026-11-03T10:00:00+08:00'],   // 重送過一次，兩列都要搬
    ['2026-11-01', 'E02', '測試二', '09:00-17:00', 8, '正常', '店長', '2026-11-02T10:00:00+08:00'],   // 別人：不動
    ['2026-11-02', 'E01', '測試一', '09:00-17:00', 8, '正常', '店長', '2026-11-03T10:00:00+08:00'],   // 別天：不動
    ['2026-11-01', 'E01', '測試一', '09:00-17:00', 8, '正常', '店長', '2026-11-03T10:00:00+08:00', '', '', 'CF']]);   // 總部鏡像列：不動
  sheets.leave = sheet('leave', [['日期', '姓名', '假別', '時數'],
    ['2026-11-01', '測試一', '出差', 7], ['2026-11-01', '測試一 ', '特休假', 1], ['2026-11-01', '測試二', '事假', 2], ['2026-11-02', '測試一', '出差', 3]]);
  for (const nm of ['approved', 'leave']) {
    const sh = sheets[nm];
    sh.getDataRange = () => ({ getValues: () => sh.data.map((r) => r.slice()) });
    sh.deleteRow = (r) => { sh.data.splice(r - 1, 1); };
  }
  sb.SpreadsheetApp = { flush() {} };
  return sb;
}
ok('作廢已核定那天的出差單：工時核定與假別紀錄整天搬到留底，那天回待核定；別人、別天、鏡像列不動', () => {
  const sb = finalEnv(), sheets = sb.__sheets;
  const id = 'T1'; addReq(sb, { id, kind: 'trip', leave_type: '出差', date: '2026-11-01', start: '10:00', end: '17:00', hours: 7 });
  const r = sb.handleMgrReqVoid_({ mgr_key: 'MK', id, reason: '沒有出差' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.status, 'voided'); assert.strictEqual(r.date, '2026-11-01');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.revoked)), { approved: 2, leave: 2 });
  assert.deepStrictEqual(sheets.approved.data.slice(1).map((x) => x[0] + ' ' + x[1] + ' ' + (x[10] || '')), ['2026-11-01 E02 ', '2026-11-02 E01 ', '2026-11-01 E01 CF']);
  assert.deepStrictEqual(sheets.leave.data.slice(1).map((x) => x[0] + ' ' + x[1] + ' ' + x[2]), ['2026-11-01 測試二 事假', '2026-11-02 測試一 出差']);
  const ab = sheets.approved_revoked.data, lb = sheets.leave_revoked.data;
  assert.deepStrictEqual(lb[0], ['日期', '姓名', '假別', '時數', 'emp_id', 'revoked_at', 'revoke_reason']);
  assert.deepStrictEqual(lb.slice(1).map((x) => x[2] + x[3] + x[4]), ['出差7E01', '特休假1E01']);   // 數字原樣、記工號
  assert.strictEqual(ab.length, 3); assert.deepStrictEqual(ab.slice(1).map((x) => x[4]), [7, 8]);
  assert.ok(ab.slice(1).concat(lb.slice(1)).every((x) => x[x.length - 2] === '2026-11-14T09:00:00+08:00' && /作廢申請 T1（測試主管）：沒有出差/.test(x[x.length - 1])));
  const st = sb.reqRows_(sb.getSS()).find((x) => x.id === id);
  assert.strictEqual(st.status, 'voided');
});
ok('那天還沒核定：作廢跟以前一樣，什麼都不搬、不建留底分頁', () => {
  const sb = finalEnv(), sheets = sb.__sheets;
  addReq(sb, { id: 'O1', kind: 'ot', date: '2026-11-05', start: '18:00', end: '19:00', hours: 1 });
  const before = JSON.stringify([sheets.approved.data, sheets.leave.data]);
  const r = sb.handleMgrReqVoid_({ mgr_key: 'MK', id: 'O1', reason: '重複' });
  assert.ok(r.ok); assert.deepStrictEqual(JSON.parse(JSON.stringify(r.revoked)), { approved: 0, leave: 0 });
  assert.strictEqual(JSON.stringify([sheets.approved.data, sheets.leave.data]), before);
  assert.ok(!sheets.approved_revoked && !sheets.leave_revoked);
});
ok('四種單都會打回：加班、忘打卡、請假也一樣整天搬', () => {
  for (const k of [{ kind: 'ot', start: '17:00', end: '18:00', hours: 1 }, { kind: 'miss', miss_type: 'out', start: '17:00' }, { kind: 'leave', leave_type: '特休假', start: '09:00', end: '10:00', hours: 1 }]) {
    const sb = finalEnv(); addReq(sb, Object.assign({ id: 'K', date: '2026-11-01' }, k));
    const r = sb.handleMgrReqVoid_({ mgr_key: 'MK', id: 'K', reason: '錯' });
    assert.ok(r.ok, k.kind + JSON.stringify(r)); assert.strictEqual(r.revoked.approved + r.revoked.leave, 4, k.kind);
  }
});
ok('搬核定時出錯：單子不作廢，回 revoke_failed', () => {
  const sb = finalEnv(), sheets = sb.__sheets;
  addReq(sb, { id: 'F1', kind: 'trip', leave_type: '出差', date: '2026-11-01', hours: 7 });
  sheets.leave.deleteRow = () => { throw new Error('boom'); };
  const r = sb.handleMgrReqVoid_({ mgr_key: 'MK', id: 'F1', reason: '錯' });
  assert.strictEqual(r.error, 'revoke_failed');
  assert.strictEqual(sb.reqRows_(sb.getSS()).find((x) => x.id === 'F1').status, 'approved');
});
ok('舊資料掃描：只讀列出「作廢晚於核定」與「有假別沒工時核定」；apply 只清指定的人日', () => {
  const sb = finalEnv(), sheets = sb.__sheets;
  sb.checkAdmin = (b) => b.admin_key === 'AK';
  // 11/2 E01：作廢時間晚於核定 → voided；11/1 E02：核定後才作廢的單 → voided；11/3 測試二：只有假別、沒有工時核定 → orphan_leave；11/1 E01：作廢早於重新核定 → 不列
  addReq(sb, { id: 'V1', kind: 'trip', date: '2026-11-02', status: 'voided', voided_at: '2026-11-04T09:00:00+08:00', voided_by: '總監' });
  addReq(sb, { id: 'V2', kind: 'ot', emp_id: 'E02', name: '測試二', date: '2026-11-01', status: 'voided', voided_at: '2026-11-05T09:00:00+08:00' });
  addReq(sb, { id: 'V3', kind: 'trip', date: '2026-11-01', status: 'voided', voided_at: '2026-11-02T12:00:00+08:00' });
  sheets.leave.data.push(['2026-11-03', '測試二', '出差', 7], ['2026-11-03', '不在名冊', '事假', 1], ['2026-11-04', '測試二', '出差', 8]);
  sheets.approved.data.push(['2026-11-04', 'E02', '測試二', '09:00-17:00', 8, '正常', '店長', '2026-11-05T00:10:00+08:00', '', '', 'CF']);   // 總部鏡像核定＋抄來的假別：不是孤兒
  assert.strictEqual(sb.handleFinalOrphanScan_({ admin_key: 'x', from: '2026-11-01', to: '2026-11-30' }).error, 'unauthorized');
  const before = JSON.stringify([sheets.approved.data, sheets.leave.data]);
  const pv = sb.handleFinalOrphanScan_({ admin_key: 'AK', from: '2026-11-01', to: '2026-11-30' });
  assert.strictEqual(JSON.stringify([sheets.approved.data, sheets.leave.data]), before);   // 只讀
  assert.deepStrictEqual(Array.from(pv.items.map((x) => x.key + ' ' + x.probs.join(','))),
    ['2026-11-01|E02 voided', '2026-11-02|E01 voided', '2026-11-03|?不在名冊 orphan_leave', '2026-11-03|E02 orphan_leave']);
  assert.strictEqual(sb.handleFinalOrphanScan_({ admin_key: 'AK', from: '2026-11-01', to: '2026-11-30', apply: true }).error, 'no_keys');
  const ap = sb.handleFinalOrphanScan_({ admin_key: 'AK', from: '2026-11-01', to: '2026-11-30', apply: true, keys: ['2026-11-03|E02', '2026-11-03|?不在名冊', '2026-11-09|E01'] });
  assert.deepStrictEqual(Array.from(ap.done.map((x) => x.key + ' ' + x.moved.approved + '/' + x.moved.leave)), ['2026-11-03|E02 0/1']);
  assert.strictEqual(ap.skipped.length, 2);
  assert.ok(!sheets.leave.data.some((x) => x[0] === '2026-11-03' && x[1] === '測試二'));
  assert.ok(sheets.leave.data.some((x) => x[0] === '2026-11-02' && x[1] === '測試一'));   // 沒指定的不動
});
// 2026-11-15 游家輝 11/11：打卡 11:52–17:35、忘打卡單補 18:30 上班＋下班、加班單 12:00–17:30／18:30–21:15。
// 「核定比打卡多」要把已核准的忘打卡單補的卡算成有打卡（原本只看真的卡，整段 18:30–21:15＝165 分鐘都算沒打卡）
ok('核定比打卡多：已核准忘打卡單補的卡算有打卡（忘打卡到 20:15＝差 60 分擋；改成 21:15＝放行）', () => {
  const PS = [P2('12:00', '17:30'), P2('18:30', '21:15')], SS = [S2('11:52', '17:35')];
  let sb = makeEnv();
  addReq(sb, R2({ kind: 'ot', start: '12:00', end: '17:30', hours: 5.5 })); addReq(sb, R2({ kind: 'ot', start: '18:30', end: '21:15', hours: 2.75 }));
  addReq(sb, R2({ kind: 'miss', miss_type: 'both', start: '18:30', end: '20:15' }));
  const r = chk(sb, 8.25, PS, SS, { sched_day: 'H' });
  assert.ok(r && r.need && r.need.over_min === 60, JSON.stringify(r && r.need));
  sb = makeEnv();
  addReq(sb, R2({ kind: 'ot', start: '12:00', end: '17:30', hours: 5.5 })); addReq(sb, R2({ kind: 'ot', start: '18:30', end: '21:15', hours: 2.75 }));
  addReq(sb, R2({ kind: 'miss', miss_type: 'both', start: '18:30', end: '21:15' }));
  const r2 = chk(sb, 8.25, PS, SS, { sched_day: 'H' });
  assert.ok(!r2 || !(r2.probs || []).some((x) => x.rule === 'over_credit'), JSON.stringify(r2));
});
ok('reqSegsWithMiss_：補上班／補下班／補中間休息', () => {
  const sb = makeEnv();
  const f = (segs, rows) => JSON.parse(JSON.stringify(sb.reqSegsWithMiss_(segs, rows, D2)));
  assert.deepStrictEqual(f([S2(null, '17:00')], [{ kind: 'miss', miss_type: 'in', start: '09:00' }]), [S2('09:00', '17:00')]);
  assert.deepStrictEqual(f([S2('09:00', null)], [{ kind: 'miss', miss_type: 'out', end: '17:00' }]), [S2('09:00', '17:00')]);
  assert.deepStrictEqual(f([S2('09:00', '21:00')], [{ kind: 'miss', miss_type: 'break', end: '14:00', start: '17:00' }]), [S2('09:00', '14:00'), S2('17:00', '21:00')]);
  assert.deepStrictEqual(f([S2('09:00', '17:00')], [{ kind: 'ot', start: '17:00', end: '18:00' }]), [S2('09:00', '17:00')], '不是忘打卡單不動');
});

/* ── 每張卡跟核定差超過 30 分要原因（2026-11-16 Eason；起算日 2026-11-18 Eason 改 11/1，原 11/17）── */
{
  const D3 = '2026-11-18';
  const m3 = (hm) => Date.parse(D3 + 'T' + hm + ':00+08:00');
  const P3 = (a, b) => ({ startMs: m3(a), endMs: m3(b) }), S3 = (a, b) => ({ inMs: a ? m3(a) : null, outMs: b ? m3(b) : null });
  const B3 = { startMs: m3('12:00'), endMs: m3('13:00') };
  ok('每張卡：上班卡早 40 分、沒寫原因 → need_diff_reason，列出那張卡；寫了原因放行', () => {
    const sb = makeEnv();
    const r = sb.reqBindCheck_(sb.getSS(), 'E01', D3, 8, [P3('09:00', '17:00')], [S3('08:20', '17:05')], null);
    assert.strictEqual(r && r.error, 'need_diff_reason', JSON.stringify(r));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(r.cards)), [{ side: 'in', card: '08:20', core: '09:00', min: 40 }]);
    assert.ok(/^核定和打卡差/.test(r.message), r.message);
    assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D3, 8, [P3('09:00', '17:00')], [S3('08:20', '17:05')], null, { diff_reason: '上班卡 08:20：臨時調班' }), null);
  });
  ok('每張卡：剛好 30 分不用原因（超過 30 分才要）', () => {
    const sb = makeEnv();
    assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D3, 8, [P3('09:00', '17:00')], [S3('08:30', '17:30')], null), null);
  });
  ok('每張卡：遲到 40 分（核定從班表開始）已記成遲到 → 不用原因（2026-11-18 Eason 拿掉「遲到超過 30 分要選原因」；原斷言要原因）；主管填遲到 0＝沒涵蓋 → 要原因；09:40 到又 18:50 走 → 只有下班卡要原因；央廚中午休息帶不算差', () => {
    const sb = makeEnv();
    assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D3, 8, [P3('09:00', '17:00')], [S3('09:40', '17:00')], null), null);
    // 主管填遲到分鐘：只有他認的分鐘算已涵蓋（函式層；整條送出時「核定比打卡多」會先擋，見規則 4）
    const cd = (lg, inHm) => JSON.parse(JSON.stringify(sb.reqCardDiffs_([P3('09:00', '17:00')], [S3(inHm, '17:00')], lg))).map((c) => c.min);
    assert.deepStrictEqual(cd(null, '09:40'), [], '沒填：40 分全記成遲到 → 不用原因');
    assert.deepStrictEqual(cd(0, '09:40'), [40], '填 0（不計遲到）：沒涵蓋 → 要原因');
    assert.deepStrictEqual(cd(10, '09:40'), [], '認 10：剩 30，剛好 30 不用');
    assert.deepStrictEqual(cd(10, '09:45'), [45], '認 10：剩 35 → 要原因');
  });
  ok('每張卡（續）：09:40 到又 18:50 走 → 上班卡不用、下班卡要原因；早到 40 照舊要；早走 45（記早退）不用', () => {
    const sb = makeEnv();
    const cd = (ps, ss) => JSON.parse(JSON.stringify(sb.reqCardDiffs_(ps, ss, null))).map((c) => c.side + c.min);
    assert.deepStrictEqual(cd([P3('09:00', '18:00')], [S3('09:40', '18:50')]), ['out50']);
    assert.deepStrictEqual(cd([P3('09:00', '18:00')], [S3('08:20', '18:00')]), ['in40'], '早到不認列：照舊要原因');
    assert.deepStrictEqual(cd([P3('09:00', '18:00')], [S3('09:00', '17:15')]), [], '下班卡比核定早 45（記早退 45）：不用原因');
    assert.deepStrictEqual(cd([P3('09:30', '18:00')], [S3('09:40', '18:00')]), [], '主管把核定改成 09:30 起：差 10 本來就不用');
    assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D3, 8, [P3('08:00', '12:00'), P3('13:00', '17:00')], [S3('07:58', '17:02')], B3), null);
  });
  ok('每張卡：兩段班各自比；起算日 2026-11-01（2026-11-18 Eason：原 11/17）——10/31 不看、11/1 與 11/16 要原因；REQ_CARD_REASON_FROM=off 關掉', () => {
    const sb = makeEnv();
    const r = sb.reqBindCheck_(sb.getSS(), 'E01', D3, 8, [P3('09:00', '13:00'), P3('17:00', '21:00')], [S3('09:00', '13:45'), S3('17:00', '21:00')], null);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(r.cards)), [{ side: 'out', card: '13:45', core: '13:00', min: 45 }]);
    const onDay = (d) => sb.reqBindCheck_(sb.getSS(), 'E01', d, 8, [{ startMs: Date.parse(d + 'T09:00:00+08:00'), endMs: Date.parse(d + 'T17:00:00+08:00') }], [{ inMs: Date.parse(d + 'T08:20:00+08:00'), outMs: Date.parse(d + 'T17:00:00+08:00') }], null);
    assert.strictEqual(onDay('2026-10-31'), null, '10/31：起算日之前不看');
    assert.strictEqual((onDay('2026-11-01') || {}).error, 'need_diff_reason', '11/1 起要原因');
    assert.strictEqual((onDay('2026-11-16') || {}).error, 'need_diff_reason', '11/16（原本不看）現在要原因');
    sb.__props.REQ_CARD_REASON_FROM = '2026-11-17';
    assert.strictEqual(onDay('2026-11-16'), null, '指令碼屬性有設值仍優先');
    delete sb.__props.REQ_CARD_REASON_FROM;
    sb.__props.REQ_CARD_REASON_FROM = 'off';
    assert.strictEqual(sb.reqBindCheck_(sb.getSS(), 'E01', D3, 8, [P3('09:00', '17:00')], [S3('08:20', '17:05')], null), null);
  });
  ok('每張卡：缺單照舊先擋（need_request），原因救不了缺單', () => {
    const sb = makeEnv();
    const r = sb.reqBindCheck_(sb.getSS(), 'E01', D3, 9.5, [P3('09:00', '18:30')], [S3('08:00', '18:30')], null, { diff_reason: '臨時調班' });
    assert.strictEqual(r && r.error, 'need_request');
  });
}
console.log('req-bind: ' + n + ' 項全過');
