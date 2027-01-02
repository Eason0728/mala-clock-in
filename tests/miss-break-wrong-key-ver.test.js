/* 「休息回來時上班按錯成下班」的標記 wk_ok 不可以改到核定用的版本號（2027-01-02）。真函式跑（gs-sandbox），名字、工號一律假的。
 * 起因：版本號（DutyFeed.gs dutyVerOf_）把整包打卡段拿去算，打卡段多了 wk_ok，「上班、下班、下班」的日子改版前後版本號就不同。
 *   畫面讀 Google 的副本、判定用快速通道引擎的店，兩邊換版有先後，主管核定會一直被退 stale_ver。
 * 修法：Code.gs handleMgrDay 算版本前把標記收起來、算完放回（算版本只有這一條路：mgr_day with_ver、dutyVerGuard_、快速通道 duty_ver 都走它）。
 * 這支測：四種程式組合（都舊、都新、只換一個檔）互當「副本」與「引擎」，版本號逐字相同、核定不因版本被退、結果跟沒帶版本時一樣；資料真的變了照樣退。
 * 隨機組數 WK_VER_N（預設 1500）、種子 WK_SEED。 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const strip = require('./helpers/strip-wrong-key'), HP = require.resolve('./helpers/gs-sandbox');
const { T, iso, check, done, ROOT } = require(HP);
const D = '2027-01-05', D1 = '2027-01-06', PEND = 'pending_device_approval';
const P = (...a) => a.map((x) => ({ start: x.slice(0, 5), end: x.slice(6) }));

/* ── 四種程式組合，各一個沙盒重複用 ── */
const tmp = [];
process.on('exit', () => tmp.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function engine(oldFiles) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-ver-')); tmp.push(dir);
  fs.cpSync(path.join(ROOT, 'apps-script'), path.join(dir, 'apps-script'), { recursive: true });
  for (const [f, k] of [['Requests.gs', 'requests'], ['Code.gs', 'code']]) if (oldFiles.includes(f)) fs.writeFileSync(path.join(dir, 'apps-script', f), strip[k](fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8')));
  const keep = process.env.GS_ROOT, mod = require.cache[HP];
  process.env.GS_ROOT = dir; delete require.cache[HP];
  const m = require(HP).make({ now: T('2027-01-07T12:00:00'), self: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' }] } });
  require.cache[HP] = mod; if (keep === undefined) delete process.env.GS_ROOT; else process.env.GS_ROOT = keep;
  m.sb.console = { log() {}, warn() {}, error() {}, info() {} };
  const S = m.self.sh, h0 = { events: S.events.values[0].slice(), approved: S.approved.values[0].slice() };
  const post = (b) => { m.advance(61000); return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ mgr_key: 'AK', acting_name: '店長甲', date: D }, b)) } }).text); };
  return {
    m, S,
    /** 換成這個日子；rows＝申請分頁整張（沒給＝沒有單） */
    put(ev, rows) {
      S.events.values.length = 0; S.events.values.push(h0.events.slice(), ...ev.map((e) => [iso(T(e.t)), 'E01', e.type, 24.78, 121.01, 5, true, 'D1', true, e.st || 'ok', 10]));
      S.approved.values.length = 0; S.approved.values.push(h0.approved.slice()); delete S.requests;
      Object.keys(m.cache).forEach((k) => delete m.cache[k]); vm.runInContext('REQ_PEER_MEMO_ = {};', m.sb); m.setNow('2027-01-07T12:00:00');
      if (rows) { m.self.insertSheet('requests'); S.requests.values.length = 0; rows.forEach((r) => S.requests.values.push(r.slice())); }
    },
    day: () => post({ action: 'mgr_day', with_ver: true }).employees.find((e) => e.emp_id === 'E01'),
    duty: () => JSON.parse(vm.runInContext('JSON.stringify(handleMgrDay({ mgr_key: "AK", date: ' + JSON.stringify(D) + ', with_ver: true }))', m.sb)).employees[0].ver,      // 快速通道引擎 duty_ver 的叫法
    approve: (periods, o) => post(Object.assign({ action: 'mgr_approve', emp_id: 'E01', periods, sched_day: 'W', diff_reason: '測試' }, o)),
  };
}
const E = { 都舊: engine(['Requests.gs', 'Code.gs']), 都新: engine([]), '只換程式碼.js': engine(['Requests.gs']), '只換 Requests.js': engine(['Code.gs']) };
const names = Object.keys(E), old = E.都舊, now = E.都新;

const cards = (...a) => a.map((x) => { const [hm, type, st, d] = x.split(' '); return { t: (d || D) + 'T' + hm + ':00', type, st: st && st !== '-' ? st : 'ok' }; }).sort((x, y) => (x.t < y.t ? -1 : 1));
const marked = (e) => e.segments.some((s) => s.wk_ok === true);
const CORE = P('10:00-14:30', '18:00-22:00');
/** 主案例的單（休息 14:30–18:00＋加班 14:00–14:30，都核准）：舊版送不出去，所以用都新的送、整張表照抄給每一套（單號、時間都一樣） */
const REQS = (() => {
  now.put(cards('10:00 in', '17:59 out', '22:02 out'));
  const sub = (b) => { now.m.advance(1000); const r = now.m.sb.handleReqSubmit_(Object.assign({ id_token: 'TOK_U1', date: D, reason: '按錯' }, b)); if (!r.ok) throw new Error(r.error); };
  sub({ kind: 'miss', miss_type: 'break', end: '14:30', start: '18:00' }); sub({ kind: 'ot', start: '14:00', end: '14:30' });
  const v = now.S.requests.values; v.slice(1).forEach((r) => { r[v[0].indexOf('status')] = 'approved'; });
  return v.map((r) => r.slice());
})();
// [名稱, 打卡, 核定時段, 會不會有標記, 申請單]
const CASES = [
  ['上班、下班、下班，沒有任何單', cards('10:00 in', '14:30 out', '22:00 out'), P('10:00-14:30'), true],
  ['連按兩次下班', cards('10:00 in', '22:00 out', '22:10 out'), P('10:00-22:00'), true],
  ['主案例（回來按錯 17:59，休息單＋加班單都核准）', cards('10:00 in', '17:59 out', '22:02 out'), CORE, true, REQS],
  ['主案例（按錯 18:01）', cards('10:00 in', '18:01 out', '22:02 out'), CORE, true, REQS],
  ['跨夜：最後下班 01:30', cards('15:00 in', '19:00 out', '01:30 out - ' + D1), P('15:00-19:00'), true],
  ['一般日子四張卡', cards('10:00 in', '14:30 out', '18:00 in', '22:00 out'), CORE, false],
  ['一般日子兩張卡', cards('10:00 in', '22:00 out'), P('10:00-22:00'), false],
  ['只漏下班', cards('10:00 in'), P('10:00-14:00'), false],
  ['沒打卡', [], P('10:00-14:00'), false],
];
const res = (r) => JSON.stringify([r.ok, r.error, r.approved_hours, r.status_text, r.probs, r.message]);

console.log('\n════ A 版本號逐字相同；核定不因版本被退 ════');
for (const [nm, ev, periods, mk, rows] of CASES) {
  const seen = {}, duty = {};
  for (const k of names) { E[k].put(ev, rows); seen[k] = E[k].day(); duty[k] = E[k].duty(); }
  const v0 = seen.都舊.ver;
  check('A1', nm + '：四種組合的版本號都跟改之前逐字相同（畫面、核定重算與快速通道的叫法）', [/^[\w-]{16}$/.test(v0), names.filter((k) => seen[k].ver !== v0 || duty[k] !== v0)], [true, []]);
  check('A2', nm + '：標記照樣給營運系統（換過程式碼.js 的才有），其他欄位逐字不變', names.map((k) => [marked(seen[k]), JSON.stringify(seen[k], (q, x) => (q === 'wk_ok' ? undefined : x)) === JSON.stringify(seen.都舊)]),
    names.map((k) => [mk && (k === '都新' || k === '只換程式碼.js'), true]));
  const bad = []; let oks = 0;
  for (const strict of ['', '1']) for (const eng of names) {
    const run = (o) => { E[eng].put(ev, rows); E[eng].m.props.DUTY_VER_STRICT = strict; const r = E[eng].approve(periods, o); delete E[eng].m.props.DUTY_VER_STRICT; return res(r); };
    const plain = run({});
    for (const copy of names) { const r = run({ base_ver: seen[copy].ver }); if (r === plain && !/stale_ver|ver_unknown/.test(r)) oks++; else bad.push(['引擎' + eng, '副本' + copy, strict, r.slice(0, 120)]); }
  }
  check('A3', nm + '：4 種引擎 × 4 種副本 × 版本嚴格開關，核定結果都跟沒帶版本時一樣', [oks, bad], [32, []]);
}
{
  const r = names.map((k) => { E[k].put(CASES[2][1], REQS); const x = E[k].approve(CORE, { base_ver: E[k].day().ver }); return [k, x.ok ? 'ok ' + x.approved_hours + ' ' + x.status_text : x.error]; });
  check('A4', '主案例：兩個檔都新才核得過（8.5、沒有早退）；還有舊檔的照舊擋，原因不是版本', r.map(([k, x]) => (k === '都新' ? x : [/^ok/.test(x), x === 'stale_ver'])), ['', '', '', ''].map((x, i) => (i === 1 ? 'ok 8.5 第二段上班忘刷卡' : [false, false])));
}

console.log('\n════ B 資料真的變了：版本照改之前的規則變 ════');
{
  const base = ['10:00 in', '14:30 out', '22:00 out'];
  // [名稱, 變之前, 變之後, 版本會不會變]
  const B = [
    ['待核准的上班卡被核准', [...base, '18:00 in ' + PEND], [...base, '18:00 in'], true],
    ['待核准的第一張下班卡被核准', ['10:00 in', '14:30 out ' + PEND, '22:00 out'], base, true],
    ['待核准的最後下班卡被核准', ['10:00 in', '14:30 out', '22:00 out ' + PEND], base, true],
    ['新增一張上班卡', base, [...base, '18:00 in'], true],
    ['新增一張待核准的卡', base, [...base, '18:00 in ' + PEND], true],
    ['待核准的上班卡被拒絕', [...base, '18:00 in ' + PEND], [...base, '18:00 in rejected_device'], false],
    ['隔天凌晨多一張待核准的下班卡', base, [...base, '02:00 out ' + PEND + ' ' + D1], false],
  ];
  for (const [nm, a, b, chg] of B) {
    const two = [old, now].map((e) => [a, b].map((x) => { e.put(cards(...x)); return e.day().ver; }));
    check('B1', nm + '：版本' + (chg ? '會變' : '不變（改之前就不變）') + '，新舊一致', [two[1][0] === two[0][0], two[1][1] === two[0][1], two[1][0] !== two[1][1]], [true, true, chg]);
    const go = (o) => { now.put(cards(...b)); return now.approve(P('10:00-14:30'), o); }, r = go({ base_ver: two[1][0] });
    if (chg) check('B2', nm + '：拿變之前的畫面核定 → 退回重讀', r.error, 'stale_ver');
    else check('B2', nm + '：拿變之前的畫面核定 → 照現在的打卡判，跟重讀過再送一樣', res(r), res(go({})));
  }
  // 版本沒變、標記從沒有變成有：還待審時擋；被拒絕後拿舊畫面核定，照現在的打卡判得過、狀態正確
  const w = ['10:00 in', '17:59 out', '22:02 out'];
  now.put(cards(...w, '16:00 in ' + PEND), REQS); const x = now.day(), r0 = now.approve(CORE, { base_ver: x.ver });
  now.put(cards(...w, '16:00 in rejected_device'), REQS); const y = now.day(), r1 = now.approve(CORE, { base_ver: x.ver });
  check('B3', '主案例另有待審上班卡 → 擋（不是版本）；那張被拒絕後拿舊畫面核定 → 過、8.5、沒有早退', [x.ver === y.ver, marked(x), marked(y), r0.ok, r0.error === 'stale_ver', r1.ok ? [r1.approved_hours, /早退|遲到/.test(r1.status_text)] : r1.error], [true, false, true, false, false, [8.5, false]]);
}

console.log('\n════ C 隨機打卡：版本號逐字相同 ════');
{
  const N = Number(process.env.WK_VER_N || 1500), bad = []; let s = Number(process.env.WK_SEED || 20270102) >>> 0, mark = 0;
  const rnd = (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor(s / 4294967296 * n); }, p2 = (n) => String(n).padStart(2, '0');
  for (let i = 0; i < N; i++) {
    const t = new Set(); for (let k = 2 + rnd(5); k > 0; k--) t.add(540 + rnd(1140));
    const ev = [...t].sort((a, b) => a - b).map((x, j) => ({ t: (x >= 1440 ? D1 : D) + 'T' + p2(Math.floor(x / 60) % 24) + ':' + p2(x % 60) + ':00', type: j === 0 || rnd(3) === 0 ? 'in' : 'out', st: ['ok', 'ok', 'ok', 'ok', 'ok', PEND, 'rejected_too_soon'][rnd(7)] }));
    old.put(ev); now.put(ev); const a = old.day(), b = now.day();
    if (marked(b)) mark++;
    if (!a.ver || a.ver !== b.ver) bad.push(ev);
  }
  check('C1', N + ' 組（有標記的 ' + mark + ' 組）：版本號不同的組數', [bad.length, mark > N / 20], [0, true]);
}
done();
