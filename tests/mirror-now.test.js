/* 立刻同步（2026-12-01 主管定案甲案）：總部 Mirror.gs（就地覆寫、記變動、單子 mirror_kick、4 支觸發器：04、12、18、23）
 * ＋光復 MirrorNow.gs（payroll_mirror_now：權限、單子、等不到結果改讀單子）＋兩邊接起來跑一次。
 * 從真檔載入 Code.gs＋Mirror.gs／MirrorNow.gs 進 vm，試算表用假的記憶體版本。假資料全部虛構（測試甲～丙），不含真實姓名／ID。
 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const R = f => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8');
const CODE = R('Code.gs'), MIRROR = R('Mirror.gs'), MNOW = R('MirrorNow.gs'), PAYROLL = R('Payroll.gs');

let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${n}${ok ? '' : '\n    got  ' + JSON.stringify(got) + '\n    want ' + JSON.stringify(want)}`);
};

/* ───────── 假試算表（記每一次寫入；可以注入失敗）───────── */
function FakeBook() {
  const book = {}, ops = { writes: 0, deletes: 0, log: [], failOn: null, onWrite: null };
  function FakeSheet(name, headers, rows) { this.name = name; this.headers = headers.slice(); this.rows = rows.map(r => r.slice()); this.fmt = {}; }
  const P = FakeSheet.prototype;
  P.getDataRange = function () { const all = [this.headers].concat(this.rows); return { getValues: () => all.map(r => r.slice()) }; };
  P.getLastRow = function () { return this.rows.length + 1; };
  P.getLastColumn = function () { return this.headers.length; };
  P.deleteRows = function (start, cnt) {
    if (ops.failOn === 'delete') throw new Error('假的刪列失敗');
    ops.writes++; ops.deletes++; ops.log.push(['del', this.name, start, cnt]); this.rows.splice(start - 2, cnt); if (ops.onWrite) ops.onWrite(this);
  };
  P.appendRow = function (row) { ops.writes++; ops.log.push(['append', this.name]); this.rows.push(row.slice()); if (ops.onWrite) ops.onWrite(this); };
  P.getRange = function (r, c, nr, nc) {
    const self = this; nr = nr || 1; nc = nc || 1;
    const api = {
      setNumberFormat(f) { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) self.fmt[(r + i) + ',' + (c + j)] = f; return api; },
      getValues() { const out = []; for (let i = 0; i < nr; i++) { const row = r + i === 1 ? self.headers : (self.rows[r + i - 2] || []); const o = []; for (let j = 0; j < nc; j++) o.push(row[c + j - 1] == null ? '' : row[c + j - 1]); out.push(o); } return out; },
      setValue(v) { api._put([[v]]); return api; },
      setValues(vv) { api._put(vv); return api; },
      _put(vv) {
        if (ops.failOn === 'put' && self.name !== 'mirror_req') throw new Error('假的寫入失敗');
        ops.writes++; ops.log.push(['put', self.name, r, vv.length]);
        for (let i = 0; i < vv.length; i++) for (let j = 0; j < vv[i].length; j++) {
          const R0 = r + i, C0 = c + j, v = vv[i][j];
          if (R0 === 1) { while (self.headers.length < C0) self.headers.push(''); self.headers[C0 - 1] = v; }
          else { while (self.rows.length < R0 - 1) self.rows.push([]); const row = self.rows[R0 - 2]; while (row.length < C0) row.push(''); row[C0 - 1] = v; }
        }
        if (ops.onWrite) ops.onWrite(self);
      },
    };
    return api;
  };
  function FakeSS(id) { this.id = id; this.sheets = {}; }
  FakeSS.prototype.getSheetByName = function (n) { return this.sheets[n] || null; };
  FakeSS.prototype.insertSheet = function (n) { ops.log.push(['insertSheet', n]); return (this.sheets[n] = new FakeSheet(n, [], [])); };
  FakeSS.prototype.add = function (name, headers, rows) { this.sheets[name] = new FakeSheet(name, headers, rows || []); return this.sheets[name]; };
  FakeSS.prototype.getId = function () { return this.id; };
  return { book, ops, mk: id => (book[id] = new FakeSS(id)) };
}

const pad = n => ('0' + n).slice(-2);
const utilities = { formatDate(d, tz, fmt) {
  const t = new Date(d.getTime() + 8 * 3600e3);
  const ymd = t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate());
  if (fmt === 'yyyy-MM-dd') return ymd;
  if (fmt === 'yyyy-MM') return ymd.slice(0, 7);
  return ymd + 'T' + pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()) + ':' + pad(t.getUTCSeconds()) + '+08:00';
}, getUuid: () => 'uuid-0000-1111',
  // 同 Apps Script：computeDigest 回「有號位元組」陣列（-128～127）
  DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
  computeDigest: (alg, str) => Array.from(require('crypto').createHash(alg).update(String(str), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)) };

/* ───────── 總部（Code.gs＋Mirror.gs）───────── */
function hqWorld(fb, opts) {
  opts = opts || {};
  const sb = { console, Logger: { log() {} }, Utilities: utilities };
  vm.createContext(sb);
  sb.SpreadsheetApp = { openById: id => { if (!fb.book[id]) throw new Error('no such sheet ' + id); return fb.book[id]; }, flush() {} };
  const props = {};
  sb.PropertiesService = { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) };
  // 不可重入（同 Apps Script：別的執行拿著鎖時 tryLock 等不到）；onTry＝拿鎖前插一段（模擬別的執行同時做事）
  const lock = { busy: false, held: false, order: [], onTry: null };
  sb.LockService = { getScriptLock: () => ({ tryLock: () => { if (lock.onTry) { const f = lock.onTry; lock.onTry = null; f(); } if (lock.busy || lock.held) return false; lock.held = true; lock.order.push('lock'); return true; }, releaseLock() { lock.held = false; lock.order.push('release'); } }) };
  let triggers = (opts.triggers || []).slice(), failAt = null;
  sb.ScriptApp = {
    getProjectTriggers: () => triggers.map(t => ({ getHandlerFunction: () => t.fn, __t: t })),
    deleteTrigger: h => { triggers = triggers.filter(t => t !== h.__t); },
    newTrigger: fn => { const spec = { fn }; const api = {
      timeBased: () => api, everyDays: n => { spec.every = n + 'day'; return api; }, atHour: h => { spec.hour = h; return api; },
      create: () => { if (failAt !== null && triggers.filter(t => t.fn === fn).length === failAt) throw new Error('觸發器太多'); triggers.push(spec); } }; return api; },
  };
  vm.runInContext(CODE, sb);
  vm.runInContext(MIRROR, sb);
  vm.runInContext("spreadsheetId = function () { return 'HQ_SS'; }; checkAdmin = function (b) { return b.admin_key === 'RIGHT'; }; getSS = function () { return SpreadsheetApp.openById('HQ_SS'); };", sb);
  const feed = [];
  if (opts.feed !== false) sb.dutyFeedNote_ = (body, res) => { feed.push({ a: body.action, d: (body.dates || []).slice(), ok: res.ok, held: lock.held }); };
  sb.MIRROR_SOURCES = [{ code: 'CF', ss_id: 'CF_SS', emp_prefix: 'HQ-' }];
  return { sb, props, lock, feed, triggers: () => triggers, failTriggerAt: n => { failAt = n; },
    call: (fn, ...a) => vm.runInContext(fn, sb)(...a), get: e => vm.runInContext(e, sb) };
}

const EV_H = ['ts', 'emp_id', 'type', 'lat', 'lng', 'distance_m', 'within_range', 'device_id', 'device_match', 'status', 'accuracy_m'];
const AP_H = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at'];
const LV_H = ['日期', '姓名', '假別', '時數'];
const RO_H = ['emp_id', 'name', 'key', 'device_id', 'device_bound_at', 'active', 'shift_in', 'shift_out'];
const ev = (ts, emp, type, status) => [ts, emp, type, 24.1, 120.7, 10, true, 'dev-' + emp, true, status || 'ok', 8];
const T = (d, hm) => `2026-09-${d}T${hm}:00+08:00`;

function buildCF(fb) {
  const cf = fb.mk('CF_SS');
  cf.add('roster', RO_H, [['CF01', '測試一', 'k1', '', '', true, '', ''], ['HQ-01', '測試甲', 'k3', '', '', true, '', '']]);
  cf.add('events', EV_H, [
    ev(T('01', '08:02'), 'CF01', 'in'),
    ev(T('01', '08:31'), 'HQ-01', 'in'), ev(T('01', '17:36'), 'HQ-01', 'out'),
    ev(T('02', '08:29'), 'HQ-01', 'in'), ev(T('02', '17:31'), 'HQ-01', 'out'),
    ev(T('03', '08:35'), 'HQ-01', 'in'),
  ]);
  cf.add('approved', AP_H, [
    ['2026-09-01', 'HQ-01', '測試甲', '08:30-17:30', 9, '正常', 'm', T('02', '09:00')],
    ['2026-09-02', 'HQ-01', '測試甲', '08:30-17:30', 9, '正常', 'm', T('03', '09:00')],
  ]);
  cf.add('leave', LV_H, [['2026-09-15', '測試甲', '病假', 4], ['2026-09-15', '測試一', '事假', 2]]);
  return cf;
}
function buildHQ(fb) {
  const hq = fb.mk('HQ_SS');
  hq.add('roster', RO_H, [['HQ-01', '測試甲', 'kk1', '', '', false, '', ''], ['HQ-02', '測試乙', 'kk2', '', '', true, '', '']]);
  hq.add('events', EV_H.concat(['mirror_src']), [ev(T('01', '09:00'), 'HQ-02', 'in').concat(['']), ev(T('01', '18:00'), 'HQ-02', 'out').concat([''])]);
  hq.add('approved', AP_H.concat(['mirror_src']), [['2026-09-01', 'HQ-02', '測試乙', '09:00-18:00', 9, '正常', 'm2', T('02', '09:00'), '']]);
  hq.add('leave', LV_H.concat(['mirror_src']), [['2026-09-20', '測試乙', '事假', 2, '']]);
  return hq;
}
function fresh(opts) { const fb = FakeBook(); buildCF(fb); const hq = buildHQ(fb); const w = hqWorld(fb, opts); return { fb, hq, w, cf: fb.book.CF_SS }; }
const mi = sh => sh.headers.indexOf('mirror_src');
const mirrorRows = sh => sh.rows.filter(r => r[mi(sh)] === 'CF');
const ownIdx = sh => sh.rows.map((r, i) => r[mi(sh)] ? null : [i, JSON.stringify(r)]).filter(Boolean);

/* ═════ 一、就地覆寫：平常不刪列、不重複、總部自己的列不位移 ═════ */
console.log('══ 一、就地覆寫 ══');
{
  const { fb, hq, w, cf } = fresh();
  w.call('mirrorCore_', true);
  // 鏡像之後總部又有人打卡（排在鏡像列下面）——這列就是「刪舊列會讓它上移」的那種
  hq.sheets.events.rows.push(ev(T('04', '09:00'), 'HQ-02', 'in').concat(['']));
  const ownBefore = ownIdx(hq.sheets.events);
  cf.sheets.events.rows.push(ev(T('04', '08:30'), 'HQ-01', 'in'));   // 來源多一筆
  let maxCF = 0; fb.ops.onWrite = sh => { if (sh.name === 'events') maxCF = Math.max(maxCF, mirrorRows(sh).length); };
  fb.ops.deletes = 0;
  const r = w.call('mirrorCore_', true);
  fb.ops.onWrite = null;
  chk('來源多一筆：回報 removed 5／added 6（筆數語意不變）', r.sources[0].tables.events, { removed: 5, added: 6 });
  chk('沒有刪任何列', fb.ops.deletes, 0);
  chk('總部自己的列（含鏡像後才打的卡）列號與內容完全不動', ownIdx(hq.sheets.events), ownBefore);
  chk('寫入過程中任何一刻鏡像列都不超過 6 筆（不會整批重複）', maxCF <= 6, true);
  chk('結果：鏡像列＝來源 HQ-01 的 6 筆', mirrorRows(hq.sheets.events).map(x => x[0]).sort(), cf.sheets.events.rows.filter(x => x[1] === 'HQ-01').map(x => x[0]).sort());
}
{
  const { fb, hq, w, cf } = fresh();
  w.call('mirrorCore_', true);
  const n0 = hq.sheets.events.rows.length;
  cf.sheets.events.rows = cf.sheets.events.rows.filter(x => x[0] !== T('02', '08:29'));   // 來源少一筆
  fb.ops.deletes = 0;
  const r = w.call('mirrorCore_', true);
  chk('來源少一筆：只刪一列', [r.sources[0].tables.events, fb.ops.deletes, hq.sheets.events.rows.length], [{ removed: 5, added: 4 }, 1, n0 - 1]);
  chk('被刪的那筆不在了、其餘鏡像列都在', mirrorRows(hq.sheets.events).map(x => x[0]).sort(), [T('01', '08:31'), T('01', '17:36'), T('02', '17:31'), T('03', '08:35')]);
  const r2 = w.call('mirrorCore_', true);
  chk('再跑一次穩定（removed＝added＝4）', r2.sources[0].tables.events, { removed: 4, added: 4 });
}
{
  // 舊鏡像列不連續（中間夾著總部自己的列）：分段覆寫，夾在中間的列不動
  const { hq, w } = fresh();
  w.call('mirrorCore_', true);
  const sh = hq.sheets.events, own = ev(T('09', '09:00'), 'HQ-02', 'in').concat(['']);
  const firstCF = sh.rows.findIndex(r => r[mi(sh)] === 'CF');
  sh.rows.splice(firstCF + 2, 0, own);
  const at = sh.rows.indexOf(own);
  w.call('mirrorCore_', true);
  chk('夾在鏡像列中間的總部列：位置與內容不動', [sh.rows.indexOf(own), JSON.stringify(sh.rows[at])], [at, JSON.stringify(own)]);
  chk('鏡像列仍是 5 筆', mirrorRows(sh).length, 5);
}

/* ═════ 二、記變動（DutyFeed）：給 mini 手改提醒與考勤副本 ═════ */
console.log('\n══ 二、記變動 ══');
{
  const { w, cf } = fresh();
  const r1 = w.call('mirrorCore_', true);
  chk('第一次：內容有變的日子＝所有鏡像列的日子', r1.changed_dates, ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-15']);
  const FD = '2026-09-01,2026-09-02,2026-09-15';   // 只有 approved（09-01、09-02）與 leave（09-15）的日子；events 的 09-03 不記（擋項 3）
  chk('寫之前、寫完各記一筆 mirror_run，只帶 approved／leave 的日子、都在鎖外（門鈴不拉長持鎖）', w.feed.map(f => [f.a, f.d.join(','), f.held]), [['mirror_run', FD, false], ['mirror_run', FD, false]]);
  w.feed.length = 0;
  const r2 = w.call('mirrorCore_', true);
  chk('來源沒變再跑：沒有變動的日子、不記', [r2.changed_dates, w.feed.length], [[], 0]);
  cf.sheets.approved.rows[1][5] = '遲到3分';   // 09-02 的核定改了狀態
  const r3 = w.call('mirrorCore_', true);
  chk('只改 09-02 的核定：只記 09-02', [r3.changed_dates, w.feed.map(f => f.d)], [['2026-09-02'], [['2026-09-02'], ['2026-09-02']]]);
  w.feed.length = 0;
  w.call('mirrorCore_', false);
  chk('乾跑不記變動', w.feed.length, 0);
}
{
  const { w, cf } = fresh();
  for (let d = 1; d <= 45; d++) cf.sheets.approved.rows.push([(d > 30 ? '2026-11-' : '2026-10-') + pad((d % 31) + 1), 'HQ-01', '測試甲', '08:00-17:00', 8, '正常', 'm', T('20', '09:00')]);
  const r = w.call('mirrorCore_', true);
  chk('超過 40 天：記一筆不帶日期的（mini 當成系統寫的）', [r.changed_dates.length > 40, w.feed[0].d], [true, []]);
}
{
  // 現況重現：以前 04:00 觸發器那次沒記變動 → mini 04:35 誤報手改。現在觸發器入口也會記
  const { w, hq } = fresh();
  w.call('mirrorFromSources');
  chk('觸發器入口 mirrorFromSources 也記變動', w.feed.length, 2);
  const req = hq.sheets.mirror_req;
  chk('觸發器入口在 mirror_req 記一列自動同步（ok、操作人＝（自動））', [!!req, req && req.rows.length, req && req.rows[0][3], req && req.rows[0][4], req && /^auto:\d{14}$/.test(req.rows[0][0])], [true, 1, '（自動）', 'ok', true]);
  chk('自動同步那列的摘要不含姓名', /測試/.test(req.rows[0][6]), false);
}
{
  const { w } = fresh({ feed: false });
  chk('沒有 DutyFeed（dutyFeedNote_ 不存在）照常同步', w.call('mirrorCore_', true).ok, true);
}

/* ═════ 三、鎖：讀來源在鎖外、鎖內才認領單子與寫入 ═════ */
console.log('\n══ 三、鎖 ══');
{
  const { fb, w } = fresh();
  w.lock.busy = true;
  const r = w.call('mirrorCore_', true);
  chk('鎖被占用→busy、零寫入', [r.error, fb.ops.writes], ['busy', 0]);
  w.lock.busy = false;
  const seen = [];
  w.call('mirrorCore_', true, { claim: () => { seen.push(w.lock.held); return null; } });
  chk('claim 在拿到鎖之後才呼叫', seen, [true]);
  const n = fb.ops.writes;
  const v = w.call('mirrorCore_', true, { claim: () => ({ ok: false, error: 'ticket_used' }) });
  chk('claim 否決＝不寫、鎖有放掉', [v.error, fb.ops.writes === n, w.lock.held], ['ticket_used', true, false]);
  const r2 = w.call('mirrorCore_', true);
  chk('回應帶耗時三段（毫秒）', Object.keys(r2.ms), ['read_src', 'lock_wait', 'target']);
}

/* ═════ 四、單子 mirror_kick ═════ */
console.log('\n══ 四、mirror_kick ══');
const NOW = () => utilities.formatDate(new Date(), '', 'iso');
function addTicket(hq, t, at, state) {
  const sh = hq.sheets.mirror_req || hq.add('mirror_req', ['ticket', 'requested_at', 'store', 'operator', 'state', 'done_at', 'detail'], []);
  sh.rows.push([t, at || NOW(), 'HQ', '會計測試', state || '', '', '']);
  return sh;
}
const TK = 'payTEST0000aaaa1111';
{
  const { fb, hq, w } = fresh();
  chk('單號格式不對→no_ticket', w.call('handleMirrorKick', { ticket: 'x' }).error, 'no_ticket');
  chk('沒有 mirror_req 分頁→no_ticket、零寫入', [w.call('handleMirrorKick', { ticket: TK }).error, fb.ops.writes], ['no_ticket', 0]);
  addTicket(hq, 'payOTHER000000000000');
  chk('單子不存在→no_ticket、events 沒動', [w.call('handleMirrorKick', { ticket: TK }).error, mirrorRows(hq.sheets.events).length], ['no_ticket', 0]);
}
{
  const { fb, hq, w } = fresh();
  const sh = addTicket(hq, TK);
  const body = { action: 'mirror_kick', ticket: TK };
  const r = w.call('handleMirrorKick', body);
  chk('有效單子→同步成功', [r.ok, mirrorRows(hq.sheets.events).length], [true, 5]);
  chk('單子 state＝ok、有完成時間', [sh.rows[0][4], /^\d{4}-\d\d-\d\dT/.test(sh.rows[0][5])], ['ok', true]);
  chk('單子摘要只有筆數（不含姓名）', [/測試/.test(sh.rows[0][6]), JSON.parse(sh.rows[0][6]).added.events], [false, 5]);
  chk('回應不帶 warnings／日子明細，只帶筆數', [('warnings' in r), ('changed_dates' in r), r.changed_n], [false, false, 4]);
  chk('標 dry_run＝doPost 不再記一筆不帶日期的變動', body.dry_run, true);
  const n = fb.ops.writes;
  const r2 = w.call('handleMirrorKick', { ticket: TK });
  chk('同一張單再送→no_ticket（不說狀態）、不再同步', [JSON.stringify(r2), fb.ops.writes], [JSON.stringify({ ok: false, error: 'no_ticket' }), n]);
}
{
  const { hq, w } = fresh();
  const old = utilities.formatDate(new Date(Date.now() - 11 * 60000), '', 'iso');
  const sh = addTicket(hq, TK, old);
  const r = w.call('handleMirrorKick', { ticket: TK });
  chk('超過 10 分鐘的單→no_ticket、不同步、單子不寫（state 仍空白）', [r.error, mirrorRows(hq.sheets.events).length, sh.rows[0][4]], ['no_ticket', 0, '']);
}
{
  const { hq, w } = fresh();
  const sh = addTicket(hq, TK);
  w.lock.busy = true;
  const r = w.call('handleMirrorKick', { ticket: TK });
  chk('鎖被占用→busy、單子 state busy', [r.error, sh.rows[0][4]], ['busy', 'busy']);
}
{
  const { fb, hq, w } = fresh();
  w.call('mirrorCore_', true);
  hq.sheets.events.rows.push(ev(T('05', '09:00'), 'HQ-02', 'in').concat(['']));
  fb.book.CF_SS.sheets.events.rows.push(ev(T('05', '08:00'), 'HQ-01', 'in'));
  const sh = addTicket(hq, TK);
  fb.ops.failOn = 'put';
  const r = w.call('handleMirrorKick', { ticket: TK });
  fb.ops.failOn = null;
  chk('寫到一半出錯→apply_failed、單子 fail、鎖放掉', [r.error, sh.rows[0][4], w.lock.held], ['apply_failed', 'fail', false]);
}
{
  const { hq, w } = fresh();
  const sh = addTicket(hq, TK);
  // 認領前別人先用掉（在 find 之後、拿鎖之前 state 變了）
  const orig = w.get('mirrorReqFind_');
  let n = 0;
  w.sb.mirrorReqFind_ = (s, t) => { const x = orig(s, t); if (++n === 2 && x) { s.rows[x.row - 2][4] = 'running'; x.state = 'running'; } return x; };
  const r = w.call('handleMirrorKick', { ticket: TK });
  chk('認領時發現已被用→no_ticket、不寫 events、單子不被改回', [r.error, mirrorRows(hq.sheets.events).length, sh.rows[0][4]], ['no_ticket', 0, 'running']);
}

/* ═════ 五、觸發器 ═════ */
console.log('\n══ 五、觸發器 ══');
{
  const { w } = fresh({ triggers: [{ fn: 'dailyMonthlyRebuild', every: '1day', hour: 5 }, { fn: 'mirrorFromSources', every: '1day', hour: 4 }] });
  const r = w.call('setupMirrorTrigger');
  w.call('setupMirrorTrigger');
  const mine = w.triggers().filter(t => t.fn === 'mirrorFromSources').map(t => t.hour);
  chk('跑兩次：mirrorFromSources 剛好 4 支（04、12、18、23；23 點是 12/01 晚主管定案加的）', [r.ok, r.hours, mine], [true, [4, 12, 18, 23], [4, 12, 18, 23]]);
  chk('每個時段都避開 19:50–22:00 打烊尖峰（atHour(h) 在 h:00–h+1:00 間跑：h 不可是 19、20、21）', r.hours.filter(h => h >= 19 && h <= 21), []);
  chk('別的觸發器不動', w.triggers().filter(t => t.fn === 'dailyMonthlyRebuild').length, 1);
  w.failTriggerAt(1);
  const bad = w.call('setupMirrorTrigger');
  chk('建到一半失敗→ok:false、說只建出幾支', [bad.ok, bad.error, w.triggers().filter(t => t.fn === 'mirrorFromSources').length], [false, 'trigger_create_failed', 1]);
  w.failTriggerAt(null);
  chk('再跑一次就補齊 4 支', [w.call('setupMirrorTrigger').ok, w.triggers().filter(t => t.fn === 'mirrorFromSources').length], [true, 4]);
  chk('mirror_setup_trigger 仍要管理金鑰', w.call('handleMirrorSetupTrigger', { admin_key: 'x' }).error, 'unauthorized');
}

/* ═════ 六、光復 MirrorNow.gs ═════ */
console.log('\n══ 六、光復 payroll_mirror_now ══');
const HQ_API = 'https://script.google.com/macros/s/HQ_TEST_DEPLOY/exec';
function gfWorld(fb, opt) {
  opt = opt || {};
  const sb = { console, Logger: { log() {} }, Utilities: utilities };
  vm.createContext(sb);
  vm.runInContext(CODE, sb);   // normCellTs、nowTaipeiIso
  vm.runInContext(MNOW, sb);
  const audit = [], fetches = [];
  const stores = opt.stores || { HQ: { code: 'HQ', clock_ss_id: 'HQ_SS' }, GF: { code: 'GF', clock_ss_id: '' }, X: { code: 'X', clock_ss_id: 'X_SS' } };
  sb.checkAdmin = b => b.admin_key === 'GF_RIGHT';
  sb.payStore = s => String(s || 'GF').trim().toUpperCase();
  sb.payStoreRow = c => stores[c] || null;
  sb.payClockSS = c => { const r = stores[c]; return r && r.clock_ss_id ? (fb.book[r.clock_ss_id] || null) : null; };
  sb.lineHubStores_ = () => (opt.hubs || [{ code: '', ss_id: '', api: 'https://script.google.com/macros/s/GF/exec' }, { code: 'hq', ss_id: 'HQ_SS', api: HQ_API }, { code: 'x', ss_id: 'X_SS', api: '' }]);
  sb.payAppend = (k, rows) => { audit.push([k, rows]); };
  sb.SpreadsheetApp = { flush() {}, openById: id => fb.book[id] };
  sb.UrlFetchApp = { fetch: (url, o) => { fetches.push([url, JSON.parse(o.payload)]); if (opt.fetch) return opt.fetch(url, JSON.parse(o.payload)); throw new Error('沒有設定假網路'); } };
  return { sb, audit, fetches, call: (fn, ...a) => vm.runInContext(fn, sb)(...a), id: (k, st) => vm.runInContext('mirrorNowTicketId_', sb)(st || 'HQ', k) };
}
const G = (b) => Object.assign({ action: 'payroll_mirror_now', admin_key: 'GF_RIGHT', store: 'HQ', operator: '會計測試' }, b);
{
  const fb = FakeBook(); buildCF(fb); const hq = buildHQ(fb);
  const g = gfWorld(fb);
  chk('沒有管理金鑰→unauthorized、沒打網路', [g.call('handlePayrollMirrorNow', G({ admin_key: 'NO', ticket: TK })).error, g.fetches.length], ['unauthorized', 0]);
  chk('查詢動作不接受 mode run（執行要用寫入動作）→bad_mode', g.call('handlePayrollMirrorStatus', G({ mode: 'run' })).error, 'bad_mode');
  chk('probe：沒連打卡的單位→不顯示', g.call('handlePayrollMirrorStatus', G({ store: 'GF' })), { ok: true, available: false, reason: 'no_clock' });
  chk('probe：LINE 店清單沒有那份表的後端網址→不顯示', g.call('handlePayrollMirrorStatus', G({ store: 'X' })).reason, 'no_api');
  chk('probe：總部表有 mirror_src、還沒同步過→顯示、上次同步 null', g.call('handlePayrollMirrorStatus', G({})), { ok: true, available: true, last_ok: null });
  hq.sheets.events.headers = EV_H.slice();
  chk('probe：打卡表沒有 mirror_src 欄（沒在鏡像）→不顯示', g.call('handlePayrollMirrorStatus', G({})).reason, 'no_mirror');
  hq.sheets.events.headers = EV_H.concat(['mirror_src']);
  chk('run：單號格式不對→bad_ticket', g.call('handlePayrollMirrorNow', G({ ticket: 'short' })).error, 'bad_ticket');
  chk('run：不能同步的單位→not_available', g.call('handlePayrollMirrorNow', G({ store: 'GF', ticket: TK })).error, 'not_available');
  chk('status：沒有這張單→no_ticket', g.call('handlePayrollMirrorStatus', G({ mode: 'status', ticket: TK })).error, 'no_ticket');
  addTicket(hq, 'auto-20260901040500', '2026-09-01T04:05:00+08:00', 'ok').rows[0][5] = '2026-09-01T04:05:09+08:00';
  addTicket(hq, 'payMANUAL00000000000', '2026-09-01T10:00:00+08:00', 'ok').rows[1][5] = '2026-09-01T10:00:30+08:00';
  addTicket(hq, 'auto-20260901120700', '2026-09-01T12:07:00+08:00', 'fail').rows[2][5] = '2026-09-01T12:07:30+08:00';
  chk('probe：上次同步＝最近一次成功（失敗的不算）', g.call('handlePayrollMirrorStatus', G({})).last_ok, { at: '2026-09-01T10:00:30+08:00', auto: false });
}
{
  const fb = FakeBook(); buildCF(fb); const hq = buildHQ(fb);
  const g = gfWorld(fb, { fetch: () => ({ getContentText: () => JSON.stringify({ ok: true, changed_n: 3, done_at: '2026-12-01T12:31:05+08:00', sources: [], warnings: ['不該出現'] }) }) });
  const r = g.call('handlePayrollMirrorNow', G({ ticket: TK }));
  chk('run 成功：回 ok、state ok、changed_n', r, { ok: true, state: 'ok', done_at: '2026-12-01T12:31:05+08:00', changed_n: 3 });
  const req = hq.sheets.mirror_req;
  chk('在總部表建 mirror_req、寫一張單（單號、單位、操作人、state 空白）', [req.headers, req.rows[0][0], req.rows[0][2], req.rows[0][3], req.rows[0][4]], [['ticket', 'requested_at', 'store', 'operator', 'state', 'done_at', 'detail'], g.id(TK), 'HQ', '會計測試', '']);
  chk('表裡存的單號＝後端依單位＋冪等鍵雜湊出來的（m＋40 個十六進位字），不是前端帶來的值', [/^m[0-9a-f]{40}$/.test(req.rows[0][0]), req.rows[0][0] !== TK, g.id(TK, 'SSLHQ') !== g.id(TK, 'HQ')], [true, true, true]);
  chk('打的是 LINE 店清單裡總部的網址，內容只有 action＋ticket（衍生單號、不帶任何金鑰）', g.fetches, [[HQ_API, { action: 'mirror_kick', ticket: g.id(TK) }]]);
  chk('寫一筆薪資操作紀錄（誰按的）', [g.audit.length, g.audit[0][0], g.audit[0][1][0].action, g.audit[0][1][0].operator], [1, 'audit', 'mirror_now', '會計測試']);
}
{
  const fb = FakeBook(); buildCF(fb); const hq = buildHQ(fb);
  let reply = { ok: false, error: 'busy' };
  const g = gfWorld(fb, { fetch: () => ({ getContentText: () => JSON.stringify(reply) }) });
  chk('總部回 busy→busy', g.call('handlePayrollMirrorNow', G({ ticket: TK })).error, 'busy');
  reply = { ok: false, error: 'mirror_plan_failed', detail: '...' };
  chk('總部回同步失敗→failed＋代碼', g.call('handlePayrollMirrorNow', G({ ticket: 'payTEST0000bbbb2222' })), { ok: false, error: 'failed', code: 'mirror_plan_failed' });
  chk('總部回 busy 但單子空白：光復把單子標 busy（不擋接下來的按鈕）', hq.sheets.mirror_req.rows[0][4], 'busy');
  chk('　回失敗的那張標 fail、代碼寫進摘要', [hq.sheets.mirror_req.rows[1][4], JSON.parse(hq.sheets.mirror_req.rows[1][6]).error], ['fail', 'mirror_plan_failed']);
  reply = { ok: false, error: 'unknown_action' };
  chk('總部還是舊版（unknown_action）→failed（代碼 unknown_action）', g.call('handlePayrollMirrorNow', G({ ticket: 'payTEST0000cccc3333' })), { ok: false, error: 'failed', code: 'unknown_action' });
  // 總部回 no_ticket（不說原因）：光復讀單子——有人在跑＝pending；單子沒人動過＝總部真的讀不到 → 失敗並標掉
  reply = { ok: false, error: 'no_ticket' };
  g.sb.UrlFetchApp.fetch = (url, o) => { const p = JSON.parse(o.payload); const row = hq.sheets.mirror_req.rows.find(r => r[0] === p.ticket); if (p.ticket === g.id('payTEST0000dddd4444')) row[4] = 'running'; return { getContentText: () => JSON.stringify(reply) }; };
  chk('總部回 no_ticket、單子 running（別的請求在跑）→pending running', g.call('handlePayrollMirrorNow', G({ ticket: 'payTEST0000dddd4444' })), { ok: false, error: 'pending', state: 'running' });
  hq.sheets.mirror_req.rows.find(r => r[0] === g.id('payTEST0000dddd4444'))[4] = 'ok';   // 上一張跑完（免得 3 分鐘內擋第二張）
  chk('總部回 no_ticket、單子沒人動過→failed no_ticket、單子標 fail', [g.call('handlePayrollMirrorNow', G({ ticket: 'payTEST0000eeee5555' })), hq.sheets.mirror_req.rows.find(r => r[0] === g.id('payTEST0000eeee5555'))[4]], [{ ok: false, error: 'failed', code: 'no_ticket' }, 'fail']);
}
{
  const fb = FakeBook(); buildCF(fb); const hq = buildHQ(fb);
  const g = gfWorld(fb, { fetch: () => { hq.sheets.mirror_req.rows[0][4] = 'running'; throw new Error('Timeout'); } });
  chk('等總部逾時、單子 running→pending running', g.call('handlePayrollMirrorNow', G({ ticket: TK })), { ok: false, error: 'pending', state: 'running' });
  hq.sheets.mirror_req.rows[0][4] = 'ok'; hq.sheets.mirror_req.rows[0][5] = '2026-12-01T12:32:00+08:00'; hq.sheets.mirror_req.rows[0][6] = JSON.stringify({ added: {}, changed_days: 0 });
  const n = g.fetches.length;
  chk('之後查 status→ok（changed_n 0）', g.call('handlePayrollMirrorStatus', G({ mode: 'status', ticket: TK })), { ok: true, state: 'ok', done_at: '2026-12-01T12:32:00+08:00', changed_n: 0 });
  chk('同一張單再按 run→回現況、不再打總部', [g.call('handlePayrollMirrorNow', G({ ticket: TK })).state, g.fetches.length], ['ok', n]);
}
{
  const fb = FakeBook(); buildCF(fb); const hq = buildHQ(fb);
  const g = gfWorld(fb, { fetch: () => { throw new Error('連不上'); } });
  addTicket(hq, 'paySOMEONE0000000000', NOW(), 'running');
  chk('3 分鐘內已有一張還沒結果→running、不開新單', [g.call('handlePayrollMirrorNow', G({ ticket: TK })).error, hq.sheets.mirror_req.rows.length], ['running', 1]);
  hq.sheets.mirror_req.rows[0][1] = utilities.formatDate(new Date(Date.now() - 4 * 60000), '', 'iso');
  const r = g.call('handlePayrollMirrorNow', G({ ticket: TK }));
  chk('超過 3 分鐘就不擋；連不上且單子還是空白→pending waiting', [r.error, r.state, hq.sheets.mirror_req.rows.length], ['pending', 'waiting', 2]);
  const n = g.fetches.length;
  g.call('handlePayrollMirrorNow', G({ ticket: TK }));
  chk('同一張單還在等（總部沒收到）→再敲一次總部、不開新單', [g.fetches.length, hq.sheets.mirror_req.rows.length], [n + 1, 2]);
  chk('單子 failed 的 detail 帶代碼', (hq.sheets.mirror_req.rows[1][4] = 'fail', hq.sheets.mirror_req.rows[1][6] = '{"error":"apply_failed"}', g.call('handlePayrollMirrorStatus', G({ mode: 'status', ticket: TK }))), { ok: false, error: 'failed', code: 'apply_failed' });
}

/* ═════ 七、Payroll.gs 掛載：範圍守門、沒部署 MirrorNow 不會壞 ═════ */
console.log('\n══ 七、Payroll.gs 掛載 ══');
{
  const sb = { console, Logger: { log() {} }, Utilities: utilities }; vm.createContext(sb);
  sb.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null }) };
  vm.runInContext(CODE, sb); vm.runInContext(PAYROLL, sb);
  vm.runInContext("checkAdmin = function (b) { return b.admin_key === 'GF_RIGHT'; }; payRead = function () { return []; };", sb);
  const H = vm.runInContext('PAYROLL_HANDLERS', sb);
  chk('PAYROLL_HANDLERS 有 payroll_mirror_status（讀）與 payroll_mirror_now（寫）', [typeof H.payroll_mirror_status, typeof H.payroll_mirror_now], ['function', 'function']);
  chk('查詢動作也要範圍：範圍外→scope_forbidden', H.payroll_mirror_status({ admin_key: 'GF_RIGHT', store: 'HQ', scope: ['CF'] }).error, 'scope_forbidden');
  chk('MirrorNow.js 還沒部署→not_deployed（薪資後端照常載入）', H.payroll_mirror_now({ admin_key: 'GF_RIGHT', store: 'HQ' }).error, 'not_deployed');
  chk('負責門市範圍外→scope_forbidden', H.payroll_mirror_now({ admin_key: 'GF_RIGHT', store: 'HQ', scope: ['CF'] }).error, 'scope_forbidden');
  chk('帶範圍但金鑰錯→unauthorized', H.payroll_mirror_now({ admin_key: 'NO', store: 'HQ', scope: ['HQ'] }).error, 'unauthorized');
  vm.runInContext(MNOW, sb);
  vm.runInContext("payStoreRow = function () { return null; };", sb);
  chk('範圍內＋已部署→交給 MirrorNow（這裡沒有打卡表＝不顯示）', H.payroll_mirror_status({ admin_key: 'GF_RIGHT', store: 'HQ', scope: ['HQ'] }), { ok: true, available: false, reason: 'no_clock' });
  chk('寫入動作範圍內＋這裡沒有打卡表→not_available', H.payroll_mirror_now({ admin_key: 'GF_RIGHT', store: 'HQ', scope: ['HQ'], ticket: 'payTEST0000aaaa1111' }).error, 'not_available');
  chk('不在 PAY_SCOPE_ADMIN_ONLY（負責總部的會計可以按）', ['payroll_mirror_now', 'payroll_mirror_status'].map(a => vm.runInContext('PAY_SCOPE_ADMIN_ONLY', sb).indexOf(a)), [-1, -1]);
  chk('DutyFeed 當讀取（payroll_ 開頭、不在寫入清單）：光復不會記變動', /payroll_mirror/.test(R('DutyFeed.gs')), false);
}

/* ═════ 八、接起來跑：光復 → 總部 ═════ */
console.log('\n══ 八、光復按下 → 總部同步 ══');
{
  const fb = FakeBook(); const cf = buildCF(fb); const hq = buildHQ(fb);
  const w = hqWorld(fb);
  w.call('mirrorCore_', true);
  cf.sheets.events.rows.push(ev(T('06', '08:10'), 'HQ-01', 'in'));   // 央廚剛打的卡
  const g = gfWorld(fb, { fetch: (url, p) => { const body = Object.assign({}, p); const res = w.call('handleMirrorKick', body); return { getContentText: () => JSON.stringify(res) }; } });
  w.feed.length = 0;
  const r = g.call('handlePayrollMirrorNow', G({ ticket: TK }));
  chk('按下後回成功、只有 09-06 有變', [r.ok, r.state, r.changed_n], [true, 'ok', 1]);
  chk('總部表已有剛打的卡', hq.sheets.events.rows.some(x => x[0] === T('06', '08:10') && x[mi(hq.sheets.events)] === 'CF'), true);
  chk('只有 events 變：不記變動（mini 不比 events，記了反而替同日 leave 背書）', w.feed.length, 0);
  chk('probe 顯示上次同步（手動）', g.call('handlePayrollMirrorStatus', G({})).last_ok.auto, false);
  const n = mirrorRows(hq.sheets.events).length;
  chk('同一張單再按→不會再同步一次', [g.call('handlePayrollMirrorNow', G({ ticket: TK })).state, mirrorRows(hq.sheets.events).length], ['ok', n]);
}

/* ═════ 九、第二輪補測：併發、未來時間、多來源、舊快照、單號不洩漏、預覽不記變動 ═════ */
console.log('\n══ 九、第二輪 ══');
{
  // 同一張單在第一次同步「寫入中途」再打一次 → 一律 no_ticket（running 標記擋住；拿掉標記會變成 busy 並把單子改成 busy）
  const { fb, hq, w } = fresh();
  const sh = addTicket(hq, TK);
  let inner = null;
  fb.ops.onWrite = (x) => { if (x.name === 'events' && inner === null) { inner = 'pending'; inner = w.call('handleMirrorKick', { ticket: TK }); } };
  const r = w.call('handleMirrorKick', { ticket: TK });
  fb.ops.onWrite = null;
  chk('寫入中途再打同一張單→no_ticket', inner, { ok: false, error: 'no_ticket' });
  chk('第一次照常成功、單子最後是 ok、鏡像列沒有重複', [r.ok, sh.rows[0][4], mirrorRows(hq.sheets.events).length], [true, 'ok', 5]);
}
{
  // 兩個請求都在鎖外看到空白單；第二個等不到鎖時，第一個已經認領（running）→ 第二個回 busy 但不蓋掉 running
  const { hq, w } = fresh();
  const sh = addTicket(hq, TK);
  w.lock.busy = true;
  w.lock.onTry = () => { sh.rows[0][4] = 'running'; };
  const r = w.call('handleMirrorKick', { ticket: TK });
  w.lock.busy = false;
  chk('等不到鎖的那次回 busy、單子仍是別人的 running', [r.error, sh.rows[0][4]], ['busy', 'running']);
}
{
  const { hq, w } = fresh();
  const fut = utilities.formatDate(new Date(Date.now() + 5 * 60000), '', 'iso');
  const sh = addTicket(hq, TK, fut);
  const r = w.call('handleMirrorKick', { ticket: TK });
  chk('開單時間在未來 5 分鐘（超過容許 2 分鐘）→no_ticket、不寫、不同步', [r.error, sh.rows[0][4], mirrorRows(hq.sheets.events).length], ['no_ticket', '', 0]);
  const { hq: hq2, w: w2 } = fresh();
  const sh2 = addTicket(hq2, TK, utilities.formatDate(new Date(Date.now() + 60000), '', 'iso'));
  chk('未來 1 分鐘（時鐘誤差內）→照跑', [w2.call('handleMirrorKick', { ticket: TK }).ok, sh2.rows[0][4]], [true, 'ok']);
}
{
  // 自動同步的單號（auto:時間）與各種不合法：回應一模一樣，探不出狀態
  const { hq, w } = fresh();
  w.call('mirrorFromSources');
  const autoT = hq.sheets.mirror_req.rows[0][0];
  addTicket(hq, 'payUSED00000000000aa', NOW(), 'ok');
  addTicket(hq, 'payOLD000000000000bb', utilities.formatDate(new Date(Date.now() - 20 * 60000), '', 'iso'));
  const outs = [autoT, autoT.replace(':', '-'), 'payUSED00000000000aa', 'payOLD000000000000bb', 'payNOPE00000000000cc', 'x', ''].map(t => JSON.stringify(w.call('handleMirrorKick', { ticket: t })));
  chk('自動同步單號／已用／過期／不存在／格式錯：回應全部相同', [...new Set(outs)], [JSON.stringify({ ok: false, error: 'no_ticket' })]);
  chk('自動同步那列沒被改', hq.sheets.mirror_req.rows[0][4], 'ok');
}
{
  // 多來源：各來源只蓋自己上次的列；央廚多一筆時，另一個來源的列不搬位置、內容不變
  const fb = FakeBook(); buildCF(fb); const hq = buildHQ(fb);
  const xx = fb.mk('XX_SS');
  xx.add('roster', RO_H, [['HQ-09', '測試丙', 'k9', '', '', true, '', '']]);
  xx.add('events', EV_H, [ev(T('01', '07:00'), 'HQ-09', 'in'), ev(T('01', '15:00'), 'HQ-09', 'out')]);
  xx.add('approved', AP_H, []);
  const w = hqWorld(fb);
  w.sb.MIRROR_SOURCES = [{ code: 'CF', ss_id: 'CF_SS', emp_prefix: 'HQ-' }, { code: 'XX', ss_id: 'XX_SS', emp_prefix: 'HQ-' }];
  w.call('mirrorCore_', true);
  const sh = hq.sheets.events;
  // 讓 XX 的列夾在 CF 的列中間（之前幾次同步加在最後造成的樣子）
  const xxRows = sh.rows.filter(r => r[mi(sh)] === 'XX'); sh.rows = sh.rows.filter(r => r[mi(sh)] !== 'XX');
  const at = sh.rows.findIndex(r => r[mi(sh)] === 'CF') + 2; sh.rows.splice(at, 0, ...xxRows);
  const before = sh.rows.map((r, i) => r[mi(sh)] === 'XX' ? i + ':' + JSON.stringify(r) : null).filter(Boolean);
  fb.book.CF_SS.sheets.events.rows.push(ev(T('07', '08:00'), 'HQ-01', 'in'));
  const r = w.call('mirrorCore_', true);
  const after = sh.rows.map((r, i) => r[mi(sh)] === 'XX' ? i + ':' + JSON.stringify(r) : null).filter(Boolean);
  chk('央廚多一筆：另一來源的列位置與內容都不變', after, before);
  chk('央廚的新列加在最後、筆數正確', [r.sources.map(x => x.tables.events), JSON.stringify(sh.rows[sh.rows.length - 1].slice(0, 2))], [[{ removed: 5, added: 6 }, { removed: 2, added: 2 }], JSON.stringify([T('07', '08:00'), 'HQ-01'])]);
  chk('再跑一次逐格不變', (() => { const s1 = JSON.stringify(sh.rows); w.call('mirrorCore_', true); return JSON.stringify(sh.rows) === s1; })(), true);
}
{
  // 舊快照不蓋新資料：我讀完來源後、等鎖期間，別的同步讀了更新的來源並寫入 → 鎖內重讀
  const { fb, hq, w } = fresh();
  w.call('mirrorCore_', true);
  const cf = fb.book.CF_SS;
  const r = w.call('mirrorCore_', true, { claim: () => {
    cf.sheets.events.rows.push(ev(T('08', '08:00'), 'HQ-01', 'in'));            // 來源在我讀完之後又多一筆
    w.props.mirror_src_read_ms = String(Date.now() + 1000);                       // 別的同步用更新的來源寫過了
    return null;
  } });
  chk('偵測到別人寫過更新的來源→鎖內重讀、新的那筆有寫進去', [r.reread, mirrorRows(hq.sheets.events).some(x => x[0] === T('08', '08:00'))], [true, true]);
  const r2 = w.call('mirrorCore_', true, { claim: () => { w.props.mirror_src_read_ms = '1'; return null; } });
  chk('別人寫的是比我舊的來源→不重讀', r2.reread, false);
  chk('寫入後記下這次來源的讀取時間', Number(w.props.mirror_src_read_ms) > 1, true);
}
{
  const { fb, hq, w } = fresh();
  delete fb.book.CF_SS.sheets.events;   // 鎖外讀來源就失敗
  const sh = addTicket(hq, TK);
  const r = w.call('handleMirrorKick', { ticket: TK });
  chk('鎖外讀來源失敗→回同步失敗（不是 no_ticket）、單子標 fail', [r.error, sh.rows[0][4]], ['mirror_plan_failed', 'fail']);
}
{
  const { w } = fresh();
  const b1 = { admin_key: 'RIGHT', apply: false }, b2 = { admin_key: 'RIGHT', apply: true }, b3 = { admin_key: 'RIGHT' };
  w.call('handleMirrorRun', b1); w.call('handleMirrorRun', b2); w.call('handleMirrorSetupTrigger', b3);
  chk('mirror_run 預覽／寫入、mirror_setup_trigger 都標 dry_run（doPost 不再記不帶日期的變動）', [b1.dry_run, b2.dry_run, b3.dry_run], [true, true, true]);
  const bad = { admin_key: 'NO', apply: true }; w.call('handleMirrorRun', bad);
  chk('金鑰錯的不標（照舊回 unauthorized）', bad.dry_run, undefined);
}

/* ═════ 十、外部審查第一輪擋項 ═════ */
console.log('\n══ 十、外部審查第一輪 ══');
const book = fb => JSON.stringify(Object.keys(fb.book).sort().map(id => [id, Object.keys(fb.book[id].sheets).sort().map(n => [n, fb.book[id].sheets[n].headers, fb.book[id].sheets[n].rows])]));
{
  // 擋項 1：確認是可執行的有效單之前，對外入口一律不寫（整本試算表逐格不變、寫入次數 0）
  const iso = ms => utilities.formatDate(new Date(Date.now() + ms), '', 'iso');
  const cases = [
    ['過期（11 分鐘前開、空白）', 'payCASE00000000000a1', iso(-11 * 60000), ''],
    ['未來（5 分鐘後）', 'payCASE00000000000a2', iso(5 * 60000), ''],
    ['已用（ok）', 'payCASE00000000000a3', iso(-60000), 'ok'],
    ['執行中（running）', 'payCASE00000000000a4', iso(-30000), 'running'],
    ['已過期標記（expired）', 'payCASE00000000000a5', iso(-20 * 60000), 'expired'],
  ];
  const { fb, hq, w } = fresh();
  cases.forEach(c => addTicket(hq, c[1], c[2], c[3]));
  const snap0 = book(fb), n0 = fb.ops.writes, f0 = w.feed.length;
  cases.concat([['不存在', 'payNOTHERE0000000000'], ['格式錯', 'bad ticket!'], ['自動同步單號', 'auto:20261201040501']]).forEach(c => {
    const r = w.call('handleMirrorKick', { ticket: c[1] });
    chk('擋項 1：' + c[0] + '→no_ticket、整本試算表逐格不變、零寫入、不記變動', [JSON.stringify(r), book(fb) === snap0, fb.ops.writes - n0, w.feed.length - f0], [JSON.stringify({ ok: false, error: 'no_ticket' }), true, 0, 0]);
  });
}
{
  // 擋項 2：共用同一份總部表的兩個單位（HQ、SSLHQ）：查單與重送都要核對單子的 store
  const fb = FakeBook(); buildCF(fb); const hq = buildHQ(fb);
  const stores = { HQ: { code: 'HQ', clock_ss_id: 'HQ_SS' }, SSLHQ: { code: 'SSLHQ', clock_ss_id: 'HQ_SS' } };
  const g = gfWorld(fb, { stores, fetch: () => { throw new Error('不該打總部'); } });
  addTicket(hq, g.id(TK, 'HQ'), NOW(), 'ok');   // store＝HQ
  hq.sheets.mirror_req.rows[0][5] = NOW(); hq.sheets.mirror_req.rows[0][6] = JSON.stringify({ added: {}, changed_days: 2 });
  chk('擋項 2：HQ 自己查→看得到結果', g.call('handlePayrollMirrorStatus', G({ store: 'HQ', mode: 'status', ticket: TK })).state, 'ok');
  const other = g.call('handlePayrollMirrorStatus', G({ store: 'SSLHQ', mode: 'status', ticket: TK }));
  const nothing = g.call('handlePayrollMirrorStatus', G({ store: 'SSLHQ', mode: 'status', ticket: 'payNOTHERE0000000000' }));
  chk('擋項 2：SSLHQ 拿 HQ 的單號查→跟查無此單同一個回應', JSON.stringify(other), JSON.stringify(nothing));
  chk('單位比對不分大小寫、去空白（payStore 正規化後）', g.call('handlePayrollMirrorStatus', G({ store: ' hq ', mode: 'status', ticket: TK })).state, 'ok');
  chk('「上次同步」刻意共見：同一份表，SSLHQ 也看得到（只有時間與手動／自動）', Object.keys(g.call('handlePayrollMirrorStatus', G({ store: 'SSLHQ' })).last_ok || {}).sort(), ['at', 'auto']);
}
{
  // 光復：空白單超過 10 分鐘＝回 expired（總部不會收），不寫表、不再敲總部
  const fb = FakeBook(); buildCF(fb); const hq = buildHQ(fb);
  const g = gfWorld(fb, { fetch: () => { throw new Error('不該打總部'); } });
  addTicket(hq, g.id(TK), utilities.formatDate(new Date(Date.now() - 11 * 60000), '', 'iso'), '');
  const s0 = JSON.stringify(hq.sheets.mirror_req.rows);
  chk('過期空白單：status 回 expired、run 回 expired、不寫表、不打總部',
    [g.call('handlePayrollMirrorStatus', G({ mode: 'status', ticket: TK })).error, g.call('handlePayrollMirrorNow', G({ ticket: TK })).error, JSON.stringify(hq.sheets.mirror_req.rows) === s0, g.fetches.length], ['expired', 'expired', true, 0]);
}
{
  // 擋項 3：mini 手改判斷節錄（mala-clock-relay 7167625 server/lib/primary.js handCheck 367–377 的判斷：
  //   有任何一筆不帶日期＝整段算系統寫的；否則所有紀錄的日期聯集＝背書的日子，不分表）
  const miniMasks = (feed, day) => { const noDate = feed.some(f => !f.d.length); const hit = new Set(feed.flatMap(f => f.d)); return noDate || hit.has(day); };
  const { w, cf } = fresh();
  w.call('mirrorCore_', true);
  w.feed.length = 0;
  cf.sheets.events.rows.push(ev(T('16', '08:00'), 'HQ-01', 'in'));   // 鏡像只動到 09-16 的 events
  w.call('mirrorCore_', true);
  chk('擋項 3：只有 events 在 09-16 有鏡像變動→不記任何紀錄', w.feed.length, 0);
  chk('擋項 3（對照 mini 節錄）：同日 leave 有人手改→mini 不會被這次鏡像遮住、照報', miniMasks(w.feed, '2026-09-16'), false);
  chk('　對照組（舊做法：三張表日子合併記）→會被遮住＝漏報', miniMasks([{ d: ['2026-09-16'] }], '2026-09-16'), true);
  cf.sheets.leave.rows.push(['2026-09-17', '測試甲', '事假', 2]);
  cf.sheets.events.rows.push(ev(T('18', '08:00'), 'HQ-01', 'in'));
  w.call('mirrorCore_', true);
  chk('leave 有鏡像變動的日子照記（09-17），events 的 09-18 不記', w.feed.map(f => f.d), [['2026-09-17'], ['2026-09-17']]);
  chk('殘餘（照實寫）：approved 與 leave 同日時仍互相背書', miniMasks(w.feed, '2026-09-17'), true);
}

/* ═════ 十一、外部審查第二輪：run 也不能區分「別單位的單號」與「不存在的單號」 ═════ */
console.log('\n══ 十一、外部審查第二輪 ══');
{
  const stores = { HQ: { code: 'HQ', clock_ss_id: 'HQ_SS' }, SSLHQ: { code: 'SSLHQ', clock_ss_id: 'HQ_SS' } };
  const HQKEY = 'payCASE00000000000a1', NOKEY = 'payNOTHERE0000000000';
  const okReply = () => ({ getContentText: () => JSON.stringify({ ok: true, changed_n: 0, done_at: '2026-12-01T20:00:00+08:00' }) });
  // 審查重現：A 世界有一張 HQ 的單（store=HQ、ok），SSLHQ 帶那個單號；B 世界沒有任何單，SSLHQ 帶不存在的單號
  const mk = (seedHq) => {
    const fb = FakeBook(); buildCF(fb); const hq = buildHQ(fb);
    const g = gfWorld(fb, { stores, fetch: okReply });
    if (seedHq) { addTicket(hq, g.id(HQKEY, 'HQ'), NOW(), 'ok'); hq.sheets.mirror_req.rows[0][5] = NOW(); hq.sheets.mirror_req.rows[0][6] = JSON.stringify({ added: {}, changed_days: 2 }); }
    return { fb, hq, g };
  };
  const A = mk(true), B = mk(false);
  const n0A = A.hq.sheets.mirror_req.rows.length, n0B = B.hq.sheets.mirror_req ? B.hq.sheets.mirror_req.rows.length : 0;
  const hqRow0 = JSON.stringify(A.hq.sheets.mirror_req.rows[0]);
  const sA = A.g.call('handlePayrollMirrorStatus', G({ store: 'SSLHQ', mode: 'status', ticket: HQKEY }));
  const sB = B.g.call('handlePayrollMirrorStatus', G({ store: 'SSLHQ', mode: 'status', ticket: NOKEY }));
  chk('status：別單位的單號 vs 不存在的單號→回應逐字相同', JSON.stringify(sA), JSON.stringify(sB));
  const rA = A.g.call('handlePayrollMirrorNow', G({ store: 'SSLHQ', ticket: HQKEY }));
  const rB = B.g.call('handlePayrollMirrorNow', G({ store: 'SSLHQ', ticket: NOKEY }));
  chk('run：回應逐字相同', JSON.stringify(rA), JSON.stringify(rB));
  chk('run：兩邊都開一張新單、都打總部一次（行為相同）', [A.hq.sheets.mirror_req.rows.length - n0A, B.hq.sheets.mirror_req.rows.length - n0B, A.g.fetches.length, B.g.fetches.length], [1, 1, 1, 1]);
  chk('run：送給總部的是 SSLHQ 自己命名空間的單號（不是 HQ 那張）', [A.g.fetches[0][1].ticket === A.g.id(HQKEY, 'SSLHQ'), A.g.fetches[0][1].ticket !== A.g.id(HQKEY, 'HQ')], [true, true]);
  chk('run：HQ 那張單一格都沒被動到', JSON.stringify(A.hq.sheets.mirror_req.rows[0]), hqRow0);
  chk('run：新單記的是 SSLHQ', A.hq.sheets.mirror_req.rows[n0A][2], 'SSLHQ');
  chk('HQ 自己用同一個冪等鍵查→仍看得到自己那張（各單位命名空間互不干擾）', A.g.call('handlePayrollMirrorStatus', G({ store: 'HQ', mode: 'status', ticket: HQKEY })).changed_n, 2);
  // 本單位重送同一個冪等鍵：不重跑
  A.hq.sheets.mirror_req.rows[n0A][4] = 'ok'; A.hq.sheets.mirror_req.rows[n0A][5] = NOW();   // 總部跑完會寫回（這裡用假網路，手動補上）
  const nF = A.g.fetches.length, nR = A.hq.sheets.mirror_req.rows.length;
  chk('SSLHQ 重送同一個冪等鍵→回現況、不開單、不打總部', [A.g.call('handlePayrollMirrorNow', G({ store: 'SSLHQ', ticket: HQKEY })).state, A.hq.sheets.mirror_req.rows.length - nR, A.g.fetches.length - nF], ['ok', 0, 0]);
  // running：B 自己有進行中的單 vs 別單位（HQ）有進行中的單 → 回應相同、不含可識別對方的資訊
  const C = mk(false), D = mk(false);
  addTicket(C.hq, C.g.id('payOWN00000000000000', 'SSLHQ'), NOW(), 'running'); C.hq.sheets.mirror_req.rows[0][2] = 'SSLHQ';
  addTicket(D.hq, D.g.id('payHQ000000000000000', 'HQ'), NOW(), 'running');
  const rc = C.g.call('handlePayrollMirrorNow', G({ store: 'SSLHQ', ticket: NOKEY })), rd = D.g.call('handlePayrollMirrorNow', G({ store: 'SSLHQ', ticket: NOKEY }));
  chk('running：自己有進行中 vs 別單位有進行中→回應逐字相同、只有 error', [JSON.stringify(rc), JSON.stringify(rd), Object.keys(rc)], [JSON.stringify({ ok: false, error: 'running' }), JSON.stringify({ ok: false, error: 'running' }), ['ok', 'error']]);
  // 回應欄位盤點：所有 status／run 回應都不帶 store、operator、row、ticket、detail
  const all = [sA, sB, rA, rB, rc, rd, A.g.call('handlePayrollMirrorStatus', G({ store: 'SSLHQ' })), A.g.call('handlePayrollMirrorStatus', G({ store: 'HQ', mode: 'status', ticket: HQKEY }))];
  chk('回應不帶 store／operator／row／ticket／detail／requested_at', all.some(o => ['store', 'operator', 'row', 'ticket', 'detail', 'requested_at'].some(k => k in o) || (o.last_ok && Object.keys(o.last_ok).some(k => k !== 'at' && k !== 'auto'))), false);
}

console.log(`\n${fail ? '❌' : '✅'} ${pass} 項通過、${fail} 項失敗`);
process.exit(fail ? 1 : 0);
