/* 休息日／例假 8 小時（2026-12-03；國定假日同正常出勤）：Google 與快速通道（mini 擋卡引擎）對同一筆判定要一致。
 * Google＝測試沙盒（gs-sandbox，Date 物件照 Google 一樣存在試算表格子裡）；
 * mini＝mala-clock-relay 的真引擎（server/lib/engine.js），資料只靠 Google 這份 RelayG.gs relay_pull 回的內容（屬性、班表都經 relay_pull）。
 * 兩邊載的是同一份 Cap10.gs／Code.gs／Liff.gs／Rest.gs，比的是：屬性有沒有傳過去（RELAYG_PROPS_）、班表有沒有傳過去（RELAYG_SHEETS_ 原本就有 sched_pub）、
 * 格子經 relayGCell_ 轉成文字之後（Date → ISO 字串）判出來的是不是同一個門檻、同一張系統卡。
 * 需要 mala-clock-relay 工作資料夾（RELAY_REPO，預設 ~/dev/mala-clock-relay）；找不到整組跳過並大聲印出（REQUIRE_RELAY=1 時直接失敗）。
 * 不含：假單（mini 本來就沒有 requests 副本，已知接受的限制）、跨店（跨店讀卡另有測試）。名字一律假名、試算表 ID 全是假的。 */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { make, T, check, done, R, ROOT } = require('./helpers/gs-sandbox');
const RELAY = [process.env.RELAY_REPO, path.join(os.homedir(), 'dev/mala-clock-relay')].filter(Boolean)
  .find((p) => fs.existsSync(path.join(p, 'server/lib/engine.js')) && fs.existsSync(path.join(p, 'server/tools/fake-google.js')));
if (!RELAY) {
  console.error('\n⚠⚠⚠ cap8-mini-consistency 全部跳過：找不到 mala-clock-relay（設 RELAY_REPO=<資料夾>）\n');
  if (process.env.REQUIRE_RELAY === '1') { check('X00', 'REQUIRE_RELAY=1：一定要有 mala-clock-relay', false, true); }
  done();
  return;
}
const { makeEngine } = require(path.join(RELAY, 'server/lib/engine.js'));
const { buildGasRoot } = require(path.join(RELAY, 'server/tools/fake-google.js'));
const N = Number(process.env.CAP8_N) || 2000;

// mini 引擎要的程式資料夾：放在這個 repo 底下的暫存資料夾，跑完刪掉（不寫系統暫存區）
const TMP = path.join(ROOT, '.tmp-cap8-' + process.pid);
fs.mkdirSync(TMP, { recursive: true });
buildGasRoot(ROOT, TMP, [{ code: '', dir: 'fake-gf', ss: 'SS_GF', lat: 24.7840945, lng: 121.0157448, radius_m: 20 }]);
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {} });

const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const RK = 'RK-0123456789abcdef';
let seed = 20261203;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const z = (v) => ('0' + v).slice(-2);
const dayStr = (ms) => { const x = new Date(ms + 8 * 3600000); return x.getUTCFullYear() + '-' + z(x.getUTCMonth() + 1) + '-' + z(x.getUTCDate()); };
const isoT = (ms) => { const x = new Date(ms + 8 * 3600000); return dayStr(ms) + 'T' + z(x.getUTCHours()) + ':' + z(x.getUTCMinutes()) + ':' + z(x.getUTCSeconds()); };
const SHIFTS = [{ id: 'A', name: 'A', start: '10:00', end: '19:00', break_min: 60 }, { id: 'N', name: 'N', start: '08:00', end: '17:00', break_min: 0 }];
const CELLS = [{ t: '' }, { t: 'R' }, { t: 'H' }, { t: 'H', s: 'A' }, { t: 'W', s: 'N' }, { t: 'W', s: 'A' }, { t: 'L', l: '特' }, { t: 'L', l: '國' }, null];

function scenario() {
  const base = T('2026-11-29T00:00:00') + Math.floor(rnd() * 26) * 86400000 + 86400000;   // T02 第 2～27 天（前一天、當天、隔天都在同一期）
  const D = dayStr(base), idx = Math.round((T(D + 'T00:00:00') - T('2026-11-29T00:00:00')) / 86400000);
  const cells = []; for (let i = 0; i < 28; i++) cells.push(pick(CELLS));
  const firstIn = T(D + 'T00:00:00') + (4 + Math.floor(rnd() * 64) / 4) * 3600000 + Math.floor(rnd() * 15) * 60000;   // 04:00～19:45 之間
  const ev = []; let t = firstIn, type = 'in';
  const n = pick([1, 1, 1, 2, 3, 3, 4]);   // 單數＝最後是上班卡（正在上班）
  for (let i = 0; i < n; i++) { ev.push([isoT(t), 'E01', type]); t += (type === 'in' ? 2 + rnd() * 5 : 0.25 + rnd() * 1.5) * 3600000; type = type === 'in' ? 'out' : 'in'; }
  let now = Math.max(t - 3600000, firstIn) + (6.5 + rnd() * 5) * 3600000 - (n - 1) * 1800000;
  if (rnd() < 0.25) {   // 自己打完一整段（7.5～10.5 小時）再開頁：擋上班卡那條
    ev.length = 0; ev.push([isoT(firstIn), 'E01', 'in'], [isoT(firstIn + (7.5 + Math.floor(rnd() * 13) / 4) * 3600000 + Math.floor(rnd() * 15) * 60000), 'E01', 'out']);
    now = firstIn + (11 + rnd() * 3) * 3600000;
  }
  const upd = pick(['old', 'old', 'old', 'recent', 'late', 'bad', 'blank', 'datems']);
  const updated = upd === 'old' ? '2026-11-28T02:00:00.000Z' : upd === 'datems' ? new Date(firstIn - 20 * 60000 + Math.floor(rnd() * 3) * 500 - 500)   // 帶毫秒的日期物件（Sheets 自動轉型時）、落在 20 分鐘邊界前後
    : upd === 'recent' ? new Date(firstIn - (5 + rnd() * 30) * 60000).toISOString()
    : upd === 'late' ? new Date(firstIn + rnd() * 6 * 3600000).toISOString() : upd === 'bad' ? 'x' : '';
  const holMode = pick(['none', 'str', 'date', 'own', 'other', 'nosheet']);
  const v8 = pick(['1', '1', '1', '1', '1', '1', '0', '', 'true', undefined]);
  return { D, idx, cells, ev, now, updated, holMode, v8, pubMode: pick(['ok', 'ok', 'ok', 'ok', 'none', 'tomb', 'noemp']) };
}

function google(sc) {
  const props = { REQ_BIND_FROM: 'off', REST_CAP_ON: '1', RELAY_KEY: RK };
  if (sc.v8 !== undefined) props.CAP8_REST_ON = sc.v8;
  const m = make({ now: sc.now, props, self: { roster: [ME], events: sc.ev } });
  m.run(R('apps-script/Cap10.gs'));
  m.run(R('apps-script/RelayG.gs'));
  m.sb.REST_PEERS_ = [{ code: 'gf', ss: 'SELF' }];
  const sh = m.self.insertSheet('sched_pub');
  sh.appendRow(['store', 'period', 'seq', 'data', 'last_op', 'updated_at']);
  const data = { start: '2026-11-29', shifts: SHIFTS, rows: [{ emp_id: sc.pubMode === 'noemp' ? 'E99' : 'E01', name: '測試一', cells: sc.cells }] };
  if (sc.pubMode !== 'none') sh.appendRow(['', 'T02', 1, sc.pubMode === 'tomb' ? '' : JSON.stringify(data), 'op', sc.updated]);
  if (sc.holMode !== 'nosheet') {
    const hs = m.self.insertSheet('payroll_holiday');
    hs.appendRow(['ym', 'red_days', 'note', 'dates', 'store']);
    const ym = sc.D.slice(0, 7);
    if (sc.holMode === 'str') hs.appendRow([ym, 9, '', '2026-12-25,' + sc.D, '']);
    if (sc.holMode === 'date') hs.appendRow([ym, 9, '', new Date(T(sc.D + 'T00:00:00')), '']);   // 只填一天，Sheets 存成日期物件
    if (sc.holMode === 'own') { hs.appendRow([ym, 9, '', sc.D, '']); hs.appendRow([ym, 9, '', '2026-12-31', 'SSLGF']); }
    if (sc.holMode === 'other') hs.appendRow([ym, 9, '', '2026-12-31', '']);
  }
  return m;
}
function mini(pull, now) {
  const eng = makeEngine({ gasRoot: TMP, clock: () => now });
  eng.addStore('', 'fake-gf');
  eng.replaceData('', { heads: pull.headers, events: pull.events, roster: pull.roster, sheets: pull.sheets, props: pull.props });
  return eng.sandbox('');
}
const view = (st) => (st ? { locked: st.locked, in_block: st.in_block, sys: st.sys || null, until: st.until || null, reason: st.reason || null, hint: st.hint || null, need_h: st.need_h || null, today_h: st.today_h } : null);

const diffs = [], cov = { n: 0, need8: 0, need10: 0, locked8: 0, in8: 0, hol: 0, dateHol: 0, unstable: 0 };
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const sc = scenario();
  const g = google(sc);
  const pull = g.sb.handleRelayPull_({ relay_key: RK, with: { roster: true, sheets: true, props: true } });
  if (!pull || !pull.ok) { diffs.push([i, 'pull 失敗', pull]); continue; }
  const msb = mini(pull, sc.now);
  const mst = msb.capCheck_(msb.getSS(), { emp_id: 'E01', name: '測試一' }, sc.now, null, undefined);
  const gst = g.sb.capCheck_(g.self, ME, sc.now, null, undefined);
  const a = JSON.stringify(view(gst)), b = JSON.stringify(view(mst));
  cov.n++;
  if (gst && gst.need_h === 8) { cov.need8++; if (gst.locked) cov.locked8++; if (gst.in_block) cov.in8++; } else cov.need10++;
  if (sc.holMode === 'str' || sc.holMode === 'date' || sc.holMode === 'own') cov.hol++;
  if (sc.holMode !== 'none' && sc.holMode !== 'nosheet' && sc.v8 === '1' && gst && gst.locked && !gst.need_h) cov.dateHol++;   // 國定假日清單有這天、照 10 鎖
  if (sc.updated !== '2026-11-28T02:00:00.000Z') cov.unstable++;
  if (a !== b) diffs.push([i, sc.D, sc.v8, sc.holMode, sc.pubMode, a, b]);
}
console.log('跑了 ' + N + ' 組（' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒）；涵蓋 ' + JSON.stringify(cov));
diffs.slice(0, 5).forEach((d) => console.log('  ✗ ' + JSON.stringify(d)));
check('X01', 'Google 與 mini：' + N + ' 組隨機日程，開頁判斷（鎖不鎖、系統卡時間、解鎖時間、字句、8／10、今日時數）全部相同', [cov.n, diffs.length], [N, 0]);
{
  // 擋項 2 在 mini：引擎裡 Cap10 的班表快取還是 H、副本已換成重發後的 W（relay_pull 帶回）→ 寫卡前略過快取重讀副本 → 照 10
  const sc = scenario(); sc.v8 = '1'; sc.pubMode = 'ok'; sc.updated = '2026-11-28T02:00:00.000Z'; sc.holMode = 'none';
  sc.cells = sc.cells.slice(); sc.cells[sc.idx] = { t: 'H' }; sc.ev = [[sc.D + 'T10:00:00', 'E01', 'in']]; sc.now = T(sc.D + 'T17:59:00');
  const g = google(sc);
  let clk = sc.now;
  const eng = makeEngine({ gasRoot: TMP, clock: () => clk });
  eng.addStore('', 'fake-gf');
  const feed = () => { const p = g.sb.handleRelayPull_({ relay_key: RK, with: { roster: true, sheets: true, props: true } }); eng.replaceData('', { heads: p.headers, events: p.events, roster: p.roster, sheets: p.sheets, props: p.props }); };
  feed();
  const msb = eng.sandbox(''), me2 = { emp_id: 'E01', name: '測試一' };
  const a0 = msb.capCheck_(msb.getSS(), me2, clk, null, 'auto');
  const row = g.self.sh.sched_pub.values[1], cells = sc.cells.slice(); cells[sc.idx] = { t: 'W', s: 'N' };
  row[3] = JSON.stringify({ start: '2026-11-29', shifts: SHIFTS, rows: [{ emp_id: 'E01', name: '測試一', cells }] }); row[5] = new Date(T(sc.D + 'T17:59:30')).toISOString();
  feed(); clk = T(sc.D + 'T18:01:00');
  const a1 = msb.capCheck_(msb.getSS(), me2, clk, null, 'out');
  check('X05', 'mini：17:59 暖快取（H）→ 副本換成 W → 18:01 按下班不鎖、不寫系統卡', [a0.locked, a1.locked, eng.eventsOf('').filter((e) => e.source === 'system_cap').length], [false, false, 0]);
}
check('X02', '涵蓋：8 小時日有鎖、有擋上班卡、國定假日清單有這天時照 10 鎖、有不穩定發布', [cov.locked8 > 50, cov.in8 > 10, cov.dateHol > 5, cov.unstable > 300], [true, true, true, true]);

// 反向對照：relay_pull 沒帶開關（舊 RelayG）→ 兩邊一定有差（證明 X01 真的比得出差異）
{
  let caught = 0;
  for (let i = 0; i < 200 && !caught; i++) {
    const sc = scenario(); sc.v8 = '1'; sc.pubMode = 'ok'; sc.updated = '2026-11-28T02:00:00.000Z'; sc.cells[sc.idx] = { t: 'H' };
    const g = google(sc);
    const pull = g.sb.handleRelayPull_({ relay_key: RK, with: { roster: true, sheets: true, props: true } });
    delete pull.props.CAP8_REST_ON;
    const msb = mini(pull, sc.now);
    const a = JSON.stringify(view(g.sb.capCheck_(g.self, ME, sc.now, null, undefined))), b = JSON.stringify(view(msb.capCheck_(msb.getSS(), { emp_id: 'E01', name: '測試一' }, sc.now, null, undefined)));
    if (a !== b) caught++;
  }
  check('X03', '反向對照：mini 沒拿到開關（舊 RelayG.js）時抓得到不一致', caught > 0, true);
}
{
  // relay_pull：開關開才多帶 CAP8_REST_ON；任何時候都不帶 payroll_holiday（國定假日不看）
  const sc = scenario(); sc.holMode = 'str';
  sc.v8 = '1'; const p1 = google(sc).sb.handleRelayPull_({ relay_key: RK, with: { sheets: true, props: true } });
  sc.v8 = undefined; const p0 = google(sc).sb.handleRelayPull_({ relay_key: RK, with: { sheets: true, props: true } });
  check('X04', 'relay_pull：開關開 props 有 CAP8_REST_ON、沒開沒有；兩種都不帶 payroll_holiday、sheets 一樣',
    [p1.props.CAP8_REST_ON, 'CAP8_REST_ON' in p0.props, 'payroll_holiday' in p1.sheets, JSON.stringify(Object.keys(p1.sheets).sort()) === JSON.stringify(Object.keys(p0.sheets).sort())], ['1', false, false, true]);
}
done();
