// 2026-12-26 主管：「國定假日當天沒出勤就是國定假日假，不可以排其他假別」「同仁在 line 送單這塊要擋」。
// 正職的請假單「請假日期」是國定假日＝不收（同仁送單、主管代開）；跨午夜只看請假日期。加班、忘打卡、出差、計時不擋。起算 REQ_HOL_LEAVE_FROM（預設 2027-01-01）。
// 用九店世界跑真函式：金山（沒有薪資模組）→ 光復 line_hub_hol_leave 走真的 doPost。名字、工號一律假的。
'use strict';
const crypto = require('crypto');
const { buildWorld, R, H, SS } = require('./helpers/gs-world');
const { check, done, T, make } = H;

const HUB = 'https://script.google.com/macros/s/TEST-PAYROLL/exec';
const PAYSTORES = [
  { code: 'SSLGF', name: '小辛辣 新竹光復', clock_ss_id: '', active: 'true', sort: 1, brand: 'sxl' },
  { code: 'MZTJS', name: '墨竹亭 金山', clock_ss_id: SS('mztjs'), active: 'true', sort: 3, brand: 'mzt' },
  { code: 'HQ', name: '總部', clock_ss_id: SS('hq'), active: 'true', sort: 6, brand: '' },
];
// 薪資 payroll_holiday 的正職國定假日加發日（平日節日＋補假日）。2027-02-06、02-07（週末春節）不算，改認 02-09、02-10。
const HOLIDAYS = [
  ['2026-12', 9, '', '2026-12-25', ''],
  ['2027-01', 11, '', '2027-01-01', ''],
  ['2027-02', 13, '', '2027-02-04, 2027-02-05, 2027-02-08, 2027-02-09, 2027-02-10', ''],
];
const MH = ['emp_id', 'name', 'is_full_time', 'base', 'hire_date', 'active', 'store'];
const M = (emp_id, name, store, ft) => [emp_id, name, ft, 36000, '2024-01-01', true, store];
const MASTER = [
  M('E01', '光正', 'SSLGF', true), M('E02', '光計', 'SSLGF', false),
  M('J01', '金正', 'MZTJS', true), M('J02', '金計', 'MZTJS', false),
  M('H02', '總正', 'HQ', true),
];
const who = (emp_id, name, uid, extra) => R(Object.assign({ emp_id, name, key: 'K-' + emp_id, device_id: 'D-' + emp_id, line_user_id: uid }, extra || {}));

/** now：台北時間字串；o：{gfProps, jsProps, noHolidaySheet} */
function world(now, o) {
  o = o || {};
  const w = buildWorld({ now: T(now), payroll: true, payStores: PAYSTORES,
    rosters: {
      '': [who('E01', '光正', 'U1'), who('E02', '光計', 'U2')],
      mztjs: [who('J01', '金正', 'U3'), who('J02', '金計', 'U4'), who('J03', '金新', 'U5'), who('S07', '總正', 'U6')],
      hq: [who('H02', '總正', 'U6')],   // 支援帳號的原單位（同一支 LINE）
    },
    storeProps: { '': o.gfProps || {}, mztjs: Object.assign({ REQ_SEG2_KINDS: 'ot,leave,trip' }, o.jsProps || {}) },
    config: { mztjs: { PAYROLL_API: HUB, PAYROLL_STORE: 'MZTJS' } },
  });
  // 支援帳號：名冊多兩欄 src_store／src_emp_id（SvcStaff.gs 自動加入時寫的）
  const rs = w.stores.mztjs.self.sh.roster.values, head = rs[0];
  head.push('src_store', 'src_emp_id');
  rs.slice(1).forEach((r) => { while (r.length < head.length - 2) r.push(''); r.push(r[0] === 'S07' ? 'hq' : '', r[0] === 'S07' ? 'H02' : ''); });
  w.stores.mztjs.self.sh.managers.values.forEach((r) => { while (r.length < 5) r.push(''); });
  w.addSheet('', 'payroll_master', [MH].concat(MASTER));
  if (!o.noHolidaySheet) w.addSheet('', 'payroll_holiday', [['ym', 'red_days', 'note', 'dates', 'store']].concat(HOLIDAYS));
  // 金山 → 光復（伺服器對伺服器）：走光復真的 doPost
  const sb = w.stores.mztjs.sb, orig = sb.UrlFetchApp.fetch;
  w.asked = [];
  w.hubReply = null;   // 測試要假裝光復的回應時填函式
  sb.UrlFetchApp.fetch = (url, opt) => {
    if (url !== HUB) return orig(url, opt);
    const b = JSON.parse(opt.payload);
    w.asked.push(b);
    const r = w.hubReply ? w.hubReply(b) : undefined;
    const out = r !== undefined ? r : w.hubPost(b);
    return { getResponseCode: () => 200, getContentText: () => (typeof out === 'string' ? out : JSON.stringify(out)) };
  };
  w.holAsked = () => w.asked.filter((b) => b.action === 'line_hub_hol_leave');
  w.rows = (code) => { const sh = w.stores[code].self.sh.requests; return sh ? sh.values.length - 1 : 0; };
  w.send = (code, tok, b) => { w.advance(1000); return w.post(code, Object.assign({ action: 'req_submit', id_token: 'TOK_' + tok }, b)); };
  w.proxy = (code, emp_id, b) => { w.advance(1000); return w.post(code, Object.assign({ action: 'mgr_req_proxy', mgr_key: 'AK', acting_name: '測試主管', emp_id }, b)); };
  return w;
}
const L = (date, o) => Object.assign({ kind: 'leave', date, leave_type: '事假', hours: 4, reason: '家裡有事' }, o || {});
const res = (r) => (r.ok ? 'ok' : r.error);
const warnsOf = (fn) => { const o = console.warn, got = []; console.warn = (...a) => got.push(a.join(' ')); try { return [fn(), got]; } finally { console.warn = o; } };
const MSG = (md) => md + ' 是國定假日，當天沒出勤就是國定假日假，不用也不能另外請假。當天有來上班、時數不滿 8 小時也不用補單。班表上這天的國定假日假已經移到別天的，請找主管移回 ' + md + '。';
const NOW = '2026-12-28T10:00:00';

const STORES = [['光復', '', 'U1', 'U2'], ['金山', 'mztjs', 'U3', 'U4']];
STORES.forEach(([name, code, ft, pt]) => {
  console.log('\n════ ' + name + '：同仁送單 ════');
  const w = world(NOW);
  ['特休假', '事假', '補休', '病假', '婚假'].forEach((type, i) => {
    const r = w.send(code, ft, L('2027-01-01', { leave_type: type }));
    check(name + '-正職-' + i, '正職 1/1 請' + type + ' → 擋、訊息正確', [r.ok, r.error, r.message], [false, 'holiday_no_leave', MSG('1/1')]);
  });
  check(name + '-10', '一張都沒寫進申請表', w.rows(code), 0);
  const ot = w.send(code, ft, { kind: 'ot', date: '2027-01-01', start: '18:00', end: '19:00', reason: '盤點' });
  const trip = w.send(code, ft, { kind: 'trip', date: '2027-01-01', hours: 8, place: '總部', why: '開會' });
  check(name + '-11', '正職 1/1 的加班單、出差單照收', [res(ot), res(trip)], ['ok', 'ok']);
  w.setNow('2027-01-01T23:00:00');
  const miss = w.send(code, ft, { kind: 'miss', date: '2027-01-01', miss_type: 'both', start: '09:00', end: '13:00', reason: '忘記打卡' });
  check(name + '-12', '正職 1/1 的忘打卡單照收', res(miss), 'ok');
  check(name + '-13', '計時 1/1 請事假、特休以外假別照收', res(w.send(code, pt, L('2027-01-01'))), 'ok');
  check(name + '-14', '正職非國定假日（1/4）請假照收', res(w.send(code, ft, L('2027-01-04'))), 'ok');
});

console.log('\n════ 起算日與開關 ════');
STORES.forEach(([name, code, ft]) => {
  const w = world(NOW);
  check(name + '-起算前', '12/25（也是國定假日，但在 2027-01-01 以前）照收', res(w.send(code, ft, L('2026-12-25'))), 'ok');
  check(name + '-起算前-不打網路', '起算日前不問光復', w.holAsked().length, 0);
});
[['off', 'ok'], ['亂填', 'holiday_no_leave'], ['2027-01-02', 'ok'], ['2026-12-26', 'holiday_no_leave']].forEach(([v, want]) => {
  const w = world(NOW, { jsProps: { REQ_HOL_LEAVE_FROM: v }, gfProps: { REQ_HOL_LEAVE_FROM: v } });
  check('開關-' + v, 'REQ_HOL_LEAVE_FROM=' + v + '：光復、金山 1/1', [res(w.send('', 'U1', L('2027-01-01'))), res(w.send('mztjs', 'U3', L('2027-01-01')))], [want, want]);
});
{
  const w = world(NOW, { jsProps: { REQ_HOL_LEAVE_FROM: '2026-12-01' } });
  check('開關-往前', '屬性往前設也不回頭擋規則定案（12/26）以前的日子（12/25）', res(w.send('mztjs', 'U3', L('2026-12-25'))), 'ok');
}
{
  const w = world(NOW);
  let reads = 0;
  const ps = w.stores.mztjs.sb.PropertiesService.getScriptProperties();
  w.stores.mztjs.sb.PropertiesService = { getScriptProperties: () => Object.assign({}, ps, { getProperty: (k) => { if (k === 'REQ_HOL_LEAVE_FROM') reads++; return ps.getProperty(k); } }) };
  w.send('mztjs', 'U3', L('2026-12-25'));
  const before = reads;
  w.send('mztjs', 'U3', L('2027-01-04'));
  check('下限日-不讀屬性', '12/26 以前的請假日不讀起算日屬性；之後的才讀', [before, reads > before], [0, true]);
}
{   // 邊界：12/26（含）不讀屬性、不擋；12/27 起才讀、才擋
  const w = world('2026-12-26T10:00:00', { jsProps: { REQ_HOL_LEAVE_FROM: '2026-12-01' } });
  let reads = 0;
  const ps = w.stores.mztjs.sb.PropertiesService.getScriptProperties();
  w.stores.mztjs.sb.PropertiesService = { getScriptProperties: () => Object.assign({}, ps, { getProperty: (k) => { if (k === 'REQ_HOL_LEAVE_FROM') reads++; return ps.getProperty(k); } }) };
  w.stores[''].self.sh.payroll_holiday.values.forEach((r) => { if (r[0] === '2026-12') r[3] = '2026-12-25, 2026-12-26, 2026-12-27'; });
  const r26 = res(w.send('mztjs', 'U3', L('2026-12-26'))), n26 = reads;
  const r27 = res(w.send('mztjs', 'U3', L('2026-12-27')));
  check('下限日-邊界', '節日表列 12/26、12/27：12/26 照收且不讀屬性；12/27 讀屬性並擋', [r26, n26, r27, reads > n26], ['ok', 0, 'holiday_no_leave', true]);
}

console.log('\n════ 跨午夜、多段 ════');
STORES.forEach(([name, code, ft]) => {
  const w = world(NOW);
  const a = w.send(code, ft, L('2026-12-31', { hours: undefined, start: '22:00', end: '02:00' }));
  check(name + '-跨夜-前一天', '12/31 22:00–02:00 算 12/31 上班那天 → 照收', res(a), 'ok');
  const b = w.send(code, ft, L('2027-01-01', { hours: undefined, start: '22:00', end: '02:00' }));
  check(name + '-跨夜-當天', '1/1 22:00–02:00 請假日期是 1/1 → 擋', [b.error, b.message], ['holiday_no_leave', MSG('1/1')]);
  if (code) {
    const s = w.send(code, ft, L('2027-01-01', { hours: undefined, segments: [{ start: '09:00', end: '11:00' }, { start: '14:00', end: '16:00' }] }));
    check(name + '-兩段', '1/1 一次兩段 → 整張擋、一列都沒寫', [s.error, s.message, w.rows(code)], ['holiday_no_leave', MSG('1/1'), 1]);
    const s2 = w.send(code, ft, L('2026-12-30', { hours: undefined, segments: [{ start: '09:00', end: '11:00' }, { start: '23:00', end: '01:00' }] }));
    check(name + '-兩段非假日', '12/30 兩段（含跨到 12/31）照收', res(s2), 'ok');
  }
});

console.log('\n════ 2027-01-24 前後：補假日（薪資節日表）════');
STORES.forEach(([name, code, ft]) => {
  const w = world('2027-01-30T10:00:00');
  check(name + '-春節週末', '2/6（六，週末節日）不擋', res(w.send(code, ft, L('2027-02-06'))), 'ok');
  const r = w.send(code, ft, L('2027-02-09'));
  check(name + '-春節補假', '2/9（補假日）擋', [r.error, r.message], ['holiday_no_leave', MSG('2/9')]);
  check(name + '-春節平日', '2/4（四）擋', res(w.send(code, ft, L('2027-02-04'))), 'holiday_no_leave');
});

console.log('\n════ 支援帳號、查不到人 ════');
{
  const w = world(NOW);
  check('支援-LINE', '總部正職用金山支援帳號送 1/1 → 擋', res(w.send('mztjs', 'U6', L('2027-01-01'))), 'holiday_no_leave');
  check('查不到', '薪資主檔沒有這個人＝不知道是不是正職，不擋', res(w.send('mztjs', 'U5', L('2027-01-01'))), 'ok');
}

console.log('\n════ 身分以送單那家店的帳號為準；判不準一律不擋 ════');
const setCol = (w, code, sheet, emp, col, val) => { const v = w.stores[code].self.sh[sheet].values, h = v[0]; v.slice(1).forEach((r) => { if (r[h.indexOf('emp_id')] === emp) r[h.indexOf(col)] = val; }); };
{   // 同一支 LINE：光復正職 E01、金山計時 J02
  const w = world(NOW);
  setCol(w, 'mztjs', 'roster', 'J02', 'line_user_id', 'U1');
  check('雙身分-計時那家', '同一支 LINE 光復正職、金山計時：在金山送 1/1 照收', res(w.send('mztjs', 'U1', L('2027-01-01'))), 'ok');
  check('雙身分-正職那家', '同一支 LINE 在光復送 1/1 → 擋', res(w.send('', 'U1', L('2027-01-01'))), 'holiday_no_leave');
}
{   // 反過來：光復計時 E02、金山正職 J01
  const w = world(NOW);
  setCol(w, '', 'roster', 'E02', 'line_user_id', 'U3');
  check('雙身分-反向', '同一支 LINE 金山正職、光復計時：金山擋、光復照收', [res(w.send('mztjs', 'U3', L('2027-01-01'))), res(w.send('', 'U3', L('2027-01-01')))], ['holiday_no_leave', 'ok']);
}
STORES.forEach(([name, code, ft]) => {
  const emp = code ? 'J01' : 'E01';
  {   // 工號換人：名冊是新人、主檔還是前一位正職
    const w = world(NOW);
    setCol(w, code, 'roster', emp, 'name', '新來的');
    const [r, got] = warnsOf(() => res(w.send(code, ft, L('2027-01-01'))));
    check(name + '-工號換人', '主檔姓名不符＝判不準：照收、記 log（不含姓名工號）', [r, got.some((x) => /主檔對不到唯一一筆/.test(x)), got.some((x) => /新來的|E01|J01/.test(x))], ['ok', true, false]);
  }
  {   // 同店同工號兩筆同姓名
    const w = world(NOW);
    const m = w.stores[''].self.sh.payroll_master.values, row = m.slice(1).filter((r) => r[0] === emp)[0];
    m.push(row.slice());
    const [r] = warnsOf(() => res(w.send(code, ft, L('2027-01-01'))));
    check(name + '-主檔重複', '主檔同店同工號兩筆＝判不準：照收', r, 'ok');
  }
});
{   // 支援帳號工號跟本店別人重複：看原單位（src_emp_id），不看本店那個工號
  const w = world(NOW);
  setCol(w, 'mztjs', 'roster', 'S07', 'emp_id', 'J02');
  w.stores.mztjs.self.sh.roster.values = w.stores.mztjs.self.sh.roster.values.filter((r, i) => !(i > 0 && r[1] === '金計'));
  check('支援-工號重複', '支援帳號工號撞本店計時 J02：仍照原單位（正職）擋', res(w.send('mztjs', 'U6', L('2027-01-01'))), 'holiday_no_leave');
}
{   // 光復舊版／沒有節日表：放行要記 log
  ['unknown_action', 'hol_unavailable'].forEach((err) => {
    const w = world(NOW);
    w.hubReply = (b) => b.action === 'line_hub_hol_leave' ? { ok: false, error: err } : undefined;
    const [r, got] = warnsOf(() => res(w.send('mztjs', 'U3', L('2027-01-01'))));
    check('放行記log-' + err, '光復回 ' + err + ' → 放行、記 log', [r, got.some((x) => x.indexOf(err) >= 0)], ['ok', true]);
  });
}

console.log('\n════ 主管代開（營運系統代送）════');
{
  const w = world('2027-01-10T10:00:00');
  const P = (date, o) => Object.assign({ kind: 'leave', date, leave_type: '事假', hours: 4, reason: '補登' }, o || {});
  STORES.forEach(([name, code]) => {
    const ftId = code ? 'J01' : 'E01', ptId = code ? 'J02' : 'E02';
    ['事假', '特休假', '補休'].forEach((type, i) => {
      const r = w.proxy(code, ftId, P('2027-01-01', { leave_type: type }));
      check(name + '-代開-' + i, '代開正職 1/1 ' + type + ' → 擋', [r.error, r.message], ['holiday_no_leave', MSG('1/1')]);
    });
    check(name + '-代開-計時', '代開計時 1/1 事假照收', res(w.proxy(code, ptId, P('2027-01-01'))), 'ok');
    check(name + '-代開-平日', '代開正職 1/4 事假照收', res(w.proxy(code, ftId, P('2027-01-04'))), 'ok');
    check(name + '-代開-加班', '代開正職 1/1 加班照收', res(w.proxy(code, ftId, { kind: 'ot', date: '2027-01-01', start: '18:00', end: '19:00', reason: '盤點' })), 'ok');
  });
  check('代開-支援', '代開總部正職的金山支援帳號 1/1 → 擋', res(w.proxy('mztjs', 'S07', P('2027-01-01'))), 'holiday_no_leave');
}

console.log('\n════ 別家店問光復：問不到、記住、誰能問 ════');
{
  const cases = [['連不上', () => { throw new Error('連不上'); }], ['回的不是 JSON', () => '<html>'], ['光復還沒換版', () => ({ ok: false, error: 'unknown_action' })], ['光復回錯誤', () => ({ ok: false, error: 'server_error' })]];
  cases.forEach(([name, fn]) => {
    const w = world(NOW);
    w.stores.mztjs.sb.console = { log() {}, warn() {}, error() {} };
    w.hubReply = (b) => (b.action === 'line_hub_hol_leave' ? fn() : undefined);
    check('問不到-' + name, '同仁有 token：不擋（照收）', res(w.send('mztjs', 'U3', L('2027-01-01'))), 'ok');
  });
  const w = world(NOW);
  w.hubReply = (b) => (b.action === 'line_hub_hol_leave' ? { ok: false, error: 'too_many' } : undefined);
  check('問太多次', '光復回 too_many → busy、不寫', [res(w.send('mztjs', 'U3', L('2027-01-01'))), w.rows('mztjs')], ['busy', 0]);
}
{
  const w = world(NOW);
  w.send('mztjs', 'U3', L('2027-01-04'));
  w.send('mztjs', 'U3', L('2027-01-05'));
  check('記住', '同一個月的平常日只問光復一次', w.holAsked().length, 1);
  w.send('mztjs', 'U3', L('2027-01-01'));
  check('記住-假日', '國定假日還是要問（看本人是不是正職）', w.holAsked().length, 2);
  check('問的內容', '同仁送單只帶 LINE 憑證（加工號指出是哪個帳號）、不帶金鑰', Object.keys(w.holAsked()[1]).sort(), ['action', 'date', 'emp_id', 'id_token', 'store']);
  const n = w.holAsked().length;
  w.send('mztjs', 'U3', { kind: 'ot', date: '2027-01-01', start: '18:00', end: '19:00', reason: '盤點' });
  check('加班不問', '加班單不問光復', w.holAsked().length, n);
}
{
  const w = world(NOW);
  const q = (b) => w.hubPost(Object.assign({ action: 'line_hub_hol_leave', store: 'MZTJS', date: '2027-01-01' }, b));
  check('權限-01', '沒有憑證、沒有金鑰 → unauthorized', q({ emp_id: 'J01' }).error, 'unauthorized');
  check('權限-02', '金鑰不對 → unauthorized', q({ mgr_key: 'NOPE', emp_id: 'J01' }).error, 'unauthorized');
  check('權限-03', 'LINE 憑證不對 → invalid_id_token', q({ id_token: 'BAD' }).error, 'invalid_id_token');
}
{
  const w = world(NOW, { noHolidaySheet: true });
  check('沒節日表', '光復沒有節日分頁（Mac mini 核定引擎副本）：不擋、不建分頁', [res(w.send('', 'U1', L('2027-01-01'))), res(w.send('mztjs', 'U3', L('2027-01-01'))), !!w.stores[''].self.sh.payroll_holiday], ['ok', 'ok', false]);
}

console.log('\n════ 已送出的待審單：核准不擋 ════');
{
  const w = world(NOW, { jsProps: { REQ_HOL_LEAVE_FROM: 'off' } });
  const r = w.send('mztjs', 'U3', L('2027-01-01'));
  w.stores.mztjs.props.REQ_HOL_LEAVE_FROM = '';
  const d = w.post('mztjs', { action: 'mgr_req_decide', mgr_key: 'AK', acting_name: '測試主管', id: r.request.id, decision: 'approve' });
  check('核准舊單', '開關打開前送的 1/1 假單，主管仍可核准', res(d), 'ok');
}

console.log('\n════ 簽名寫回、沒有 LINE 憑證（mini 寫回 Google）════');
{
  const KEY = 'k'.repeat(32), D = '2027-01-01';
  const wbWorld = (hubRes) => {
    const calls = [];
    const m = make({ now: T(NOW), props: { DUTY_PUSH_KEY: KEY, DUTY_PUSH_STORE: 'mztjs', DUTY_AUTH: 'mini' },
      config: { PAYROLL_API: HUB, PAYROLL_STORE: 'MZTJS' }, self: { roster: [{ emp_id: 'J01', name: '金正', key: 'K1', active: 'TRUE', line_user_id: 'U1' }], events: [] },
      fetch: (url, opt) => {
        if (url !== HUB) return undefined;
        const b = JSON.parse(opt.payload); calls.push(b);
        if (b.action === 'payroll_leave_options') return { ok: true, store: 'MZTJS', ym: b.ym, lock_only: true, locked: false };
        if (b.action === 'line_hub_hol_leave') return hubRes(b);
        return { ok: false, error: 'unknown' };
      } });
    m.sb.console = { log() {}, warn() {}, error() {} };
    m.calls = calls;
    m.post = () => {
      const rid = 'r' + '1'.repeat(16);
      const b = Object.assign({ action: 'req_submit', mgr_key: 'AK', req_id: rid, emp_id: 'J01' }, L(D));
      b.wb_id = rid; b.wb_ts = m.sb.Date.now();
      b.wb_sig = crypto.createHmac('sha256', KEY).update(['wb', '1', 'mztjs', b.action, b.wb_id, String(b.wb_ts), [b.emp_id, b.req_id, b.kind, b.date].join('|')].join('|'), 'utf8').digest('hex');
      return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text);
    };
    return m;
  };
  const a = wbWorld((b) => ({ ok: true, date: b.date, dates: [D], ft: true }));
  check('寫回-擋', '沒有 token：用主管金鑰問、照擋', [a.post().error, a.calls.filter((c) => c.action === 'line_hub_hol_leave').map((c) => Object.keys(c).sort())[0]], ['holiday_no_leave', ['action', 'date', 'emp_id', 'mgr_key', 'name', 'store']]);
  const b = wbWorld(() => { throw new Error('連不上'); });
  check('寫回-問不到', '沒有 token、光復連不上 → busy（稍後重送）', b.post().error, 'busy');
  const c = wbWorld(() => ({ ok: false, error: 'unknown_action' }));
  check('寫回-舊光復', '光復還沒換版 → 不擋（不會一直 busy）', res(c.post()), 'ok');
}

console.log('\n════ 節日表缺那個月、讀不到 ════');
STORES.forEach(([name, code, ft]) => {
  const w = world(NOW);   // 節日表有 2026-12、2027-01、2027-02，沒有 2027-03
  const [r, got] = warnsOf(() => res(w.send(code, ft, L('2027-03-05'))));
  const miss = got.filter((x) => /payroll_holiday 沒有 2027-03 那一列/.test(x));
  check(name + '-缺列', '只缺那個月的列＝放行、記一行（寫月份、不含姓名工號）', [r, miss.length, miss.some((x) => /光正|金正|E01|J01/.test(x))], ['ok', 1, false]);
  const [r2, got2] = warnsOf(() => res(w.send(code, ft, L('2027-01-04'))));
  check(name + '-有列', '有那個月的列＝不記', [r2, got2.filter((x) => /payroll_holiday/.test(x)).length], ['ok', 0]);
});
{
  const w = world(NOW);
  const sb = w.stores[''].sb, orig = sb.payRead;
  let broken = 0;
  sb.payRead = function (k) { if (k === 'holiday') { broken++; throw new Error('讀表壞了'); } return orig.apply(this, arguments); };
  const [r, got] = warnsOf(() => res(w.send('', 'U1', L('2027-01-01'))));
  check('讀不到-光復', '光復自己讀節日表丟錯 → 放行、記 log（不是整張報錯）', [r, broken > 0, got.some((x) => /讀不到節日表或薪資主檔/.test(x))], ['ok', true, true]);
  const [r2] = warnsOf(() => res(w.send('mztjs', 'U3', L('2027-01-01'))));
  check('讀不到-別家', '別家店問到的也是錯 → 放行', r2, 'ok');
  const [r3] = warnsOf(() => sb.reqHolLeaveBlock_('leave', '2027-01-01', { me: { emp_id: 'E01', name: '光正' }, strict: true }));
  check('讀不到-寫回', '沒有 token 的簽名寫回（strict）→ busy 稍後重送，同別家店問不到', r3 && r3.error, 'busy');
}

// ══ 店代碼：九店 × 本店／支援 × 主檔四種擺法（同仁 LINE 送單＋主管代開兩條路結論要一樣） ══
console.log('\n════ 店代碼正規化 ════');
const ALL = ['', 'cf', 'hq', 'mztjs', 'mztgf', 'mztlzl', 'mztmc', 'mztrg', 'mztwx'];   // 打卡端代碼，光復＝空字串
const PAYCODE = (c) => (c === '' ? 'SSLGF' : c.toUpperCase());
{
  const gf = world(NOW).stores[''].sb;
  check('代碼-打卡端', '九店打卡端代碼（含支援帳號寫的 gf）都轉成薪資代碼', ALL.concat(['gf']).map((c) => gf.reqHolStore_(c)), ALL.map(PAYCODE).concat(['SSLGF']));
  check('代碼-薪資端', '薪資代碼（大寫、小寫、前後空白）轉完不變', ALL.map((c) => [gf.reqHolStore_(PAYCODE(c)), gf.reqHolStore_(' ' + PAYCODE(c).toLowerCase() + ' ')]), ALL.map((c) => [PAYCODE(c), PAYCODE(c)]));
  check('代碼-GF大寫', 'GF、Gf 也認', ['GF', 'Gf'].map((c) => gf.reqHolStore_(c)), ['SSLGF', 'SSLGF']);
}
const ALLSTORES = ALL.map((c, i) => ({ code: PAYCODE(c), name: '店' + i, clock_ss_id: c === '' ? '' : SS(c), active: 'true', sort: i + 1, brand: '' }));
/** home＝原單位、host＝送單那家店（本店帳號兩者相同）；master＝薪資主檔列 */
function cell(home, host, master, payCode) {
  const sup = host !== home, emp = sup ? 'S77' : 'E77', config = {};
  ALL.filter((c) => c).forEach((c) => { config[c] = { PAYROLL_API: HUB, PAYROLL_STORE: PAYCODE(c) }; });
  if (payCode !== undefined) config[host].PAYROLL_STORE = payCode;
  const run = (now, body) => {   // 兩條路各開一個世界（同一天送兩次會撞重複單；代開只收 7 天以前的日子）
    const w = buildWorld({ now: T(now), payroll: true, payStores: ALLSTORES, rosters: { [host]: [who(emp, '測甲', 'U9')] }, config });
    const rs = w.stores[host].self.sh.roster.values, head = rs[0];
    head.push('src_store', 'src_emp_id');
    rs.slice(1).forEach((r) => { while (r.length < head.length - 2) r.push(''); r.push(sup ? (home === '' ? 'gf' : home) : '', sup ? 'E77' : ''); });
    Object.keys(w.stores).forEach((c) => { const m = w.stores[c].self.sh.managers; if (m) m.values.forEach((r) => { while (r.length < 5) r.push(''); }); });
    w.addSheet('', 'payroll_master', [MH].concat(master));
    w.addSheet('', 'payroll_holiday', [['ym', 'red_days', 'note', 'dates', 'store']].concat(HOLIDAYS));
    ALL.filter((c) => c).forEach((c) => {
      const sb = w.stores[c].sb, orig = sb.UrlFetchApp.fetch;
      sb.UrlFetchApp.fetch = (url, opt) => {
        if (url !== HUB) return orig(url, opt);
        const out = w.hubPost(JSON.parse(opt.payload));
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(out) };
      };
    });
    return warnsOf(() => res(w.post(host, body)))[0];
  };
  return [run(NOW, Object.assign({ action: 'req_submit', id_token: 'TOK_U9' }, L('2027-01-01'))),
    run('2027-01-20T10:00:00', Object.assign({ action: 'mgr_req_proxy', mgr_key: 'AK', acting_name: '測試主管', emp_id: emp }, L('2027-01-01')))];
}
const BLOCK = 'holiday_no_leave', PASS = 'ok';
const CASES = [   // [擺法, 期望, 主檔（p＝原單位薪資代碼、q＝別家）]
  ['只在原單位（正職）', BLOCK, (p) => [M('E77', '測甲', p, true)]],
  ['只在別店（同號同名正職）', PASS, (p, q) => [M('E77', '測甲', q, true)]],
  ['兩邊同號同名：原單位正職、別店計時', BLOCK, (p, q) => [M('E77', '測甲', p, true), M('E77', '測甲', q, false)]],
  ['兩邊同號同名：原單位計時、別店正職', PASS, (p, q) => [M('E77', '測甲', p, false), M('E77', '測甲', q, true)]],
  ['原單位那列姓名不符、別店同號同名正職', PASS, (p, q) => [M('E77', '別人', p, true), M('E77', '測甲', q, true)]],
];
ALL.forEach((home) => {
  const p = PAYCODE(home), q = home === 'cf' ? 'HQ' : 'CF';
  [['本店', home], ['支援', home === '' ? 'mztjs' : home === 'mztjs' ? '' : 'mztjs']].forEach(([kind, host]) => {
    const got = CASES.map(([, , master]) => cell(home, host, master(p, q)));
    check('九店-' + (home || 'gf') + '-' + kind, (home || 'gf') + ' ' + kind + (kind === '支援' ? '（在 ' + (host || 'gf') + ' 送單）' : '') + '：[同仁送單, 主管代開] × ' + CASES.map((c) => c[0]).join('｜'),
      got, CASES.map((c) => [c[1], c[1]]));
  });
});
{   // 別家店 PAYROLL_STORE 打成小寫、前後空白：照樣擋
  ['mztjs', ' mztjs ', 'MztJs'].forEach((v, i) => {
    check('小寫-' + i, 'PAYROLL_STORE=' + JSON.stringify(v) + '：本店正職照擋', cell('mztjs', 'mztjs', CASES[0][2]('MZTJS', 'CF'), v), [BLOCK, BLOCK]);
  });
  check('小寫-主檔', '主檔門市欄打成小寫也對得到', cell('mztjs', 'mztjs', [M('E77', '測甲', 'mztjs', true)]), [BLOCK, BLOCK]);
}
{   // 支援帳號沒記原單位：判不準，不擋（不可拿送單那家店或預設店的同號同名來認）
  const w = world(NOW), gfsb = w.stores[''].sb;
  const [r] = warnsOf(() => gfsb.reqHolFtOfRow_({ emp_id: 'S07', name: '光正', src_emp_id: 'E01', src_store: '' }, 'SSLGF'));
  check('缺原單位-光復', 'src_emp_id 有、src_store 空白 → null', r, null);
  const [r2] = warnsOf(() => w.stores.mztjs.sb.reqHolLeaveBlock_('leave', '2027-01-01', { me: { emp_id: 'S07', name: '光正', src_emp_id: 'E01', src_store: '' }, mgrKey: 'AK' }));
  check('缺原單位-別家', '別家店代開路徑 → 不擋、不問光復', [r2, w.holAsked().length], [null, 0]);
}
{   // 光復沒有節日分頁：放行並記一行
  const w = world(NOW, { noHolidaySheet: true });
  const [r, got] = warnsOf(() => res(w.send('', 'U1', L('2027-01-01'))));
  check('無分頁-log', '放行、log 有一行（不含姓名工號）', [r, got.filter((x) => /沒有 payroll_holiday 分頁/.test(x)).length, got.some((x) => /光正|E01/.test(x))], ['ok', 1, false]);
}

done();
