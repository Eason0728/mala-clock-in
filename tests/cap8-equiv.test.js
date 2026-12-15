/* 休息日／例假 8 小時（2026-12-03；國定假日改定同正常出勤＝10）不變式：
 *  ① 開關關（沒設、填錯值）＝現行：跟主線（CAP8_BASE，預設 79c1b0e；12-03 原為 afb860c）逐位元組相同——每一步回應、寫進的列、讀表次數、快取鍵；
 *     屬性讀取只多「CAP8_REST_ON」那一次（收卡開著時才讀），relay_pull 回應相同。
 *  ② 開關開、不是 8 小時日（上班日、請假日、空白、沒發布、發布不穩定、讀不到）＝現行：回應與寫入跟開關關相同。
 *  ③ 開關開、8 小時日：鎖卡時刻＝主線演算法把門檻換成 8 算出的時刻（主線檔案只把 CAP_H 改 8 跑），其餘相同。
 *  ⑤ 原本 10 小時會鎖住的人，開關開不會變成不鎖，而且系統卡不會比較晚。
 *  ⑥ 一般上班日與國定假日（薪資清單有這天、格子是 W／L國／其他請假／空白）都不會被 8 小時鎖：開關開跟開關關每一步相同。
 * 用真函式跑（Code／Liff／Rest／Requests／Cap10／RelayG）；隨機日程、名字一律假名。 */
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');
const { make, T, at, check, done, R } = require('./helpers/gs-sandbox');
const { multiOff } = require('./helpers/cap-multi');
const BASE = process.env.CAP8_BASE || '79c1b0e';   // 2026-12-04 換到新主線（PR 294–299 合併後）
const git = (f) => execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', BASE + ':' + f], { encoding: 'utf8' });
const OLD = { cap: git('apps-script/Cap10.gs'), relay: git('apps-script/RelayG.gs') };
if (OLD.cap.indexOf('CAP8_REST_ON') >= 0) throw new Error('基準 ' + BASE + ' 已經有 8 小時日，CAP8_BASE 指錯');
// 2026-12-15：「開關關＝主線逐位元組相同」＝多店寬限常數 CAP_GRACE_MULTI_ON 關著；出貨值已改 true，這裡明確以 false 載入（新行為見 cap10-grace-multi.test.js）
const NEW = { cap: multiOff(R('apps-script/Cap10.gs')), relay: R('apps-script/RelayG.gs') };
const OLD8 = OLD.cap.replace('var CAP_H = 10;', 'var CAP_H = 8;');
if (OLD8 === OLD.cap) throw new Error('主線 Cap10.gs 找不到 var CAP_H = 10;');
const N = Number(process.env.CAP8_EQ_N) || 400;

const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const PEER_ME = { emp_id: 'P7', name: '測試一', key: 'PK', device_id: 'PD', active: 'TRUE' };
const HERE = Object.assign({ accuracy: 10 }, at(3));
const RK = 'RK-0123456789abcdef';
const RQH = ['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'start', 'end', 'hours', 'miss_type', 'reason', 'attach_id', 'status', 'decided_at'];
let seed = 31415;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const z = (v) => ('0' + v).slice(-2);
const dayStr = (ms) => { const x = new Date(ms + 8 * 3600000); return x.getUTCFullYear() + '-' + z(x.getUTCMonth() + 1) + '-' + z(x.getUTCDate()); };
const hm = (ms) => { const x = new Date(ms + 8 * 3600000); return z(x.getUTCHours()) + ':' + z(x.getUTCMinutes()); };
const isoT = (ms) => { const x = new Date(ms + 8 * 3600000); return dayStr(ms) + 'T' + z(x.getUTCHours()) + ':' + z(x.getUTCMinutes()) + ':' + z(x.getUTCSeconds()); };
const SHIFTS = [{ id: 'A', name: 'A', start: '10:00', end: '19:00', break_min: 60 }, { id: 'N', name: 'N', start: '08:00', end: '17:00', break_min: 0 }];
const REST = [{ t: 'R' }, { t: 'H' }, { t: 'H', s: 'A' }];
const OTHER = [{ t: '' }, { t: 'W', s: 'N' }, { t: 'W', s: 'A' }, { t: 'L', l: '特' }, { t: 'L', l: '國' }, null];

function scenario(kind) {
  const base = T('2026-11-29T00:00:00') + (1 + Math.floor(rnd() * 25)) * 86400000;
  const D = dayStr(base), idx = Math.round((T(D + 'T00:00:00') - T('2026-11-29T00:00:00')) / 86400000);
  const cells = []; for (let i = 0; i < 28; i++) cells.push(pick(REST.concat(OTHER)));
  cells[idx] = kind === 'rest' ? pick(REST) : (kind === 'other' || kind === 'hol') ? pick(OTHER) : pick(REST.concat(OTHER));
  const hol = kind === 'hol' ? 'day' : pick(['none', 'none', 'day']);   // 國定假日清單一律不看（⑥）
  const firstIn = T(D + 'T00:00:00') + (5 + Math.floor(rnd() * 56) / 4) * 3600000 + Math.floor(rnd() * 15) * 60000;
  const ev = []; let t = firstIn, type = 'in';
  const n = pick([1, 1, 2, 3, 3, 4]);
  for (let i = 0; i < n; i++) { ev.push([isoT(t), 'E01', type]); t += (type === 'in' ? 2 + rnd() * 6 : 0.25 + rnd() * 1.5) * 3600000; type = type === 'in' ? 'out' : 'in'; }
  const peer = rnd() < 0.2 ? [[isoT(firstIn - (5 + rnd() * 2) * 3600000), 'P7', 'in'], [isoT(firstIn - (0.5 + rnd()) * 3600000), 'P7', 'out']] : [];
  const leave = rnd() < 0.2 ? (() => { const a = firstIn - (1 + Math.floor(rnd() * 3)) * 3600000; return [['leave', D, hm(a), hm(firstIn - 3600000 * 0), (firstIn - a) / 3600000]]; })() : null;
  const steps = [];
  let now = firstIn + (5 + rnd() * 3) * 3600000;
  for (let i = 0; i < 6; i++) { steps.push([now, pick(['st', 'st', 'in', 'out', 'sweep', 'today'])]); now += (10 + rnd() * 80) * 60000; }
  const updated = kind === 'other' ? pick(['2026-11-28T02:00:00.000Z', new Date(firstIn + 3600000).toISOString(), 'x']) : '2026-11-28T02:00:00.000Z';
  return { D, idx, cells, hol, ev, peer, leave, steps, updated, rc: pick(['1', '1', '2', '2', '3', '4']), cf: rnd() < 0.2 };
}

function world(sc, capSrc, relaySrc, v8) {
  const props = { REQ_BIND_FROM: 'off', REST_CAP_ON: sc.rc, RELAY_KEY: RK };
  if (v8 !== undefined) props.CAP8_REST_ON = v8;
  const m = make({ now: sc.steps[0][0], props, self: { roster: [ME], events: sc.ev }, peers: sc.peer.length ? { PEER1: { roster: [PEER_ME], events: sc.peer } } : undefined,
    config: sc.cf ? { NO_PUNCH_BREAK_START: '12:00', NO_PUNCH_BREAK_END: '13:00' } : undefined });
  m.run(capSrc); m.run(relaySrc);
  m.sb.REST_PEERS_ = (m.sb.REST_PEERS_ || []).filter((p) => p.ss !== 'SELF').concat([{ code: 'gf', ss: 'SELF' }]);
  const sh = m.self.insertSheet('sched_pub');
  sh.appendRow(['store', 'period', 'seq', 'data', 'last_op', 'updated_at']);
  sh.appendRow(['', 'T02', 1, JSON.stringify({ start: '2026-11-29', shifts: SHIFTS, rows: [{ emp_id: 'E01', name: '測試一', cells: sc.cells }] }), 'op', sc.updated]);
  const hs = m.self.insertSheet('payroll_holiday');
  hs.appendRow(['ym', 'red_days', 'note', 'dates', 'store']);
  if (sc.hol === 'day') hs.appendRow([sc.D.slice(0, 7), 9, '', sc.D, '']);
  if (sc.leave) { const rq = m.self.insertSheet('requests'); rq.appendRow(RQH); sc.leave.forEach((r) => rq.appendRow(['r1', '', 'E01', '', r[0], r[1], '特休假', r[2], r[3], r[4], '', '', '', 'approved', '2026-11-28T20:00:00+08:00'])); }
  // 計讀取：getSheetByName／getDataRange／getValues（各分頁）、屬性
  const reads = { sheets: [], props: [] };
  const wrapBook = (bk, tag) => { const o = bk.getSheetByName; bk.getSheetByName = (nm) => { reads.sheets.push(tag + ':' + nm); return o(nm); }; };
  wrapBook(m.self, 'self'); Object.keys(m.peers).forEach((k) => wrapBook(m.peers[k], k));
  const gp = m.sb.PropertiesService.getScriptProperties;
  m.sb.PropertiesService = { getScriptProperties: () => { const p = gp(); return Object.assign({}, p, { getProperty: (k) => { reads.props.push(k); return p.getProperty(k); } }); } };
  m.reads = reads;
  return m;
}
function run(m, sc) {
  const out = [];
  sc.steps.forEach(([t, op]) => {
    m.setNow(t);
    let r;
    if (op === 'st') r = m.sb.handleLiffStatus_({ id_token: 'TOK_U1' });
    else if (op === 'in' || op === 'out') r = m.sb.handleLiffPunch_(Object.assign({ id_token: 'TOK_U1', type: op, confirm_same: true }, HERE));
    else if (op === 'sweep') r = (m.sb.capSweep(), 'sweep');
    else r = m.sb.capTodayMs_(m.self, ME, t, null, null);
    out.push(JSON.parse(JSON.stringify(r === undefined ? null : r)));
  });
  return { out, rows: m.self.sh.events.values.map((x) => x.slice()), sheets: m.reads.sheets.slice(), props: m.reads.props.slice(), cache: Object.keys(m.cache).sort() };
}
// 2026-12-09：REQ_BIND_FROM 進了 RELAYG_PROPS_（有設才帶）。這支的假店把它設成 off（夾具用），會被帶出去；這裡測的是別的東西，所以拿掉它再比，其餘逐字不變。新鍵的測試在 relay-pull-seg2-props.test.js
const pull = (m) => { const r = m.sb.handleRelayPull_({ relay_key: RK, with: { roster: true, sheets: true, props: true } }); if (r && r.props) delete r.props.REQ_BIND_FROM; return JSON.stringify(r); };
const statusOf = (m, t) => { m.setNow(t); const c = m.sb.handleLiffStatus_({ id_token: 'TOK_U1' }).cap; return { locked: c.locked, in_block: c.in_block, sys: c.sys_hm || null, until: c.until || null }; };

console.log('════ ① 開關關＝主線 ' + BASE + ' 逐位元組 ════');
{
  const bad = [], cov = { steps: 0, locked: 0, sys: 0 };
  for (let i = 0; i < N; i++) {
    const sc = scenario('any'), v8 = pick([undefined, '0', 'true', '2', '1 ', '']);
    const a = run(world(sc, OLD.cap, OLD.relay, undefined), sc), b = run(world(sc, NEW.cap, NEW.relay, v8), sc);
    const bProps = b.props.filter((k) => k !== 'CAP8_REST_ON');
    const same = JSON.stringify(a.out) === JSON.stringify(b.out) && JSON.stringify(a.rows) === JSON.stringify(b.rows) && JSON.stringify(a.sheets) === JSON.stringify(b.sheets)
      && JSON.stringify(a.props) === JSON.stringify(bProps) && JSON.stringify(a.cache) === JSON.stringify(b.cache);
    if (!same) bad.push([i, v8, JSON.stringify(a.out).slice(0, 200), JSON.stringify(b.out).slice(0, 200), a.sheets.length, b.sheets.length]);
    cov.steps += sc.steps.length; cov.sys += a.rows.filter((r) => r.indexOf('system_cap') >= 0).length;
    cov.locked += a.out.filter((r) => r && r.cap && r.cap.locked).length;
  }
  bad.slice(0, 3).forEach((x) => console.log('  ✗ ' + JSON.stringify(x)));
  check('E01', '開關沒設／填錯值，' + N + ' 串隨機（開頁、上下班、掃描、今日出勤；REST_CAP_ON 1～4、跨店、假單、央廚休息帶）：回應、寫入列、讀表、快取鍵逐位元組相同；屬性只多讀 CAP8_REST_ON', bad.length, 0);
  check('E01c', '涵蓋：系統卡、鎖住的回應都有出現', [cov.sys > 50, cov.locked > 50], [true, true]);
  // relay_pull（開關關）
  const sc = scenario('rest');
  const pa = pull(world(sc, OLD.cap, OLD.relay)).replace(/"now":"[^"]*"/, ''), pb = pull(world(sc, NEW.cap, NEW.relay)).replace(/"now":"[^"]*"/, '');
  check('E02', 'relay_pull（開關關）：回應跟主線逐字相同（只換掉時間戳；' + pa.length + ' 字）', pa === pb, true);
  check('E03', '收卡關（REST_CAP_ON 空）＝連 CAP8_REST_ON 都不讀', (() => { const s2 = scenario('rest'); s2.rc = ''; return run(world(s2, NEW.cap, NEW.relay, '1'), s2).props.filter((x) => x === 'CAP8_REST_ON').length; })(), 0);
}

console.log('\n════ ② 開關開、不是 8 小時日＝現行 ════');
{
  const bad = [];
  for (let i = 0; i < N; i++) {
    const sc = scenario('other');
    const a = run(world(sc, OLD.cap, OLD.relay), sc), b = run(world(sc, NEW.cap, NEW.relay, '1'), sc);
    if (JSON.stringify(a.out) !== JSON.stringify(b.out) || JSON.stringify(a.rows) !== JSON.stringify(b.rows)) bad.push([i, sc.cells[sc.idx], sc.updated, JSON.stringify(a.out).slice(0, 160), JSON.stringify(b.out).slice(0, 160)]);
  }
  bad.slice(0, 3).forEach((x) => console.log('  ✗ ' + JSON.stringify(x)));
  check('E10', '上班日、請假日、空白、發布不穩定、updated_at 壞：' + N + ' 串的回應與寫入列跟主線相同', bad.length, 0);
}

console.log('\n════ ③ 8 小時日＝主線演算法換成 8 ════');
{
  const bad = []; let n8 = 0;
  for (let i = 0; i < N; i++) {
    const sc = scenario('rest'); sc.leave = null;   // 主線的「假單本身 ≥ 門檻＝資料異常」界線也會跟著變 8，這裡不放假單（假單另見 ⑤）
    const a = run(world(sc, OLD8, OLD.relay), sc), b = run(world(sc, NEW.cap, NEW.relay, '1'), sc);
    const sysA = a.rows.filter((r) => r.indexOf('system_cap') >= 0).map((r) => r[0]), sysB = b.rows.filter((r) => r.indexOf('system_cap') >= 0).map((r) => r[0]);
    const lk = (o) => o.out.map((r) => (r && r.cap ? [r.cap.locked, r.cap.in_block, r.cap.sys_hm || null, r.cap.until || null] : r && r.status ? [r.ok, r.status, r.until || null] : null));
    if (JSON.stringify(sysA) !== JSON.stringify(sysB) || JSON.stringify(lk(a)) !== JSON.stringify(lk(b))) bad.push([i, sc.cells[sc.idx], sysA, sysB]);
    n8 += sysB.length;
  }
  bad.slice(0, 3).forEach((x) => console.log('  ✗ ' + JSON.stringify(x)));
  check('E20', '休息日／例假／國定假日 ' + N + ' 串：系統卡時刻、鎖不鎖、解鎖時間跟「主線 CAP_H 改 8」相同', bad.length, 0);
  check('E20c', '涵蓋：8 小時日真的寫了系統卡', n8 > 50, true);
}

console.log('\n════ ⑥ 一般上班日、國定假日不會被 8 小時鎖 ════');
{
  const bad = []; let locked = 0;
  for (let i = 0; i < N; i++) {
    const sc = scenario('hol'); sc.updated = '2026-11-28T02:00:00.000Z';
    const a = run(world(sc, NEW.cap, NEW.relay, undefined), sc), b = run(world(sc, NEW.cap, NEW.relay, '1'), sc);
    if (JSON.stringify(a.out) !== JSON.stringify(b.out) || JSON.stringify(a.rows) !== JSON.stringify(b.rows)) bad.push([i, sc.cells[sc.idx], JSON.stringify(a.out).slice(0, 160), JSON.stringify(b.out).slice(0, 160)]);
    locked += a.rows.filter((r) => r.indexOf('system_cap') >= 0).length;
  }
  bad.slice(0, 3).forEach((x) => console.log('  ✗ ' + JSON.stringify(x)));
  check('E40', '國定假日（薪資清單有這天）格子 W／L國／L特／空白，' + N + ' 串：開關開跟關每一步回應、寫入列都相同（照 10 小時）', bad.length, 0);
  check('E40c', '涵蓋：這些日子照 10 小時有寫系統卡', locked > 20, true);
}

console.log('\n════ ⑤ 原本會被 10 小時鎖住的，開關開不會不鎖、也不會比較晚 ════');
{
  const bad = []; let both = 0, earlier = 0;
  for (let i = 0; i < N * 2; i++) {
    const sc = scenario('any');
    const t = sc.steps[sc.steps.length - 1][0] + rnd() * 6 * 3600000;
    const a = statusOf(world(sc, NEW.cap, NEW.relay, undefined), t), b = statusOf(world(sc, NEW.cap, NEW.relay, '1'), t);
    if ((a.locked || a.in_block) && !(b.locked || b.in_block)) bad.push([i, 'off 鎖 on 不鎖', a, b]);
    if (a.locked && b.locked && a.sys && b.sys) { both++; if (b.until > a.until) bad.push([i, 'on 比較晚', a, b]); if (b.until < a.until) earlier++; }
  }
  bad.slice(0, 3).forEach((x) => console.log('  ✗ ' + JSON.stringify(x)));
  check('E30', (N * 2) + ' 組隨機（含假單、跨店、REST_CAP_ON 1～4）：關著鎖住的開著一定鎖住，系統卡不會比較晚', bad.length, 0);
  check('E30c', '涵蓋：兩邊都鎖、開著比較早', [both > 30, earlier > 10], [true, true]);
}
done();
