/* 緊接忘打卡單（miss-both-adjacent）固定種子亂數測試共用：同一個行程載入兩版程式、產生資料、建沙盒、跑每天重算。
 *   before＝這個 repo 的 apps-script 複製到暫存資料夾（結束時刪掉），Code.gs 用 strip-miss-adj 拿掉本功能；不用 git（淺層 clone 也能跑），
 *   一律取自本 repo、不跟著 MISS_ADJ_ROOT。new＝這個 repo（MISS_ADJ_ROOT 可換成別版，拿來確認測試抓得到舊版的錯）。
 * 名字、工號一律假的。 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const REPO = path.join(__dirname, '..', '..');

function baseDir() {
  const src = path.join(REPO, 'apps-script');
  const code = fs.readFileSync(path.join(src, 'Code.gs'), 'utf8'), stripped = require('./strip-miss-adj')(code);
  if (stripped === code) throw new Error('沒有拿掉任何一段，基準等於新版');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miss-adj-base-'));
  process.on('exit', () => { fs.rmSync(dir, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(dir, 'apps-script'));
  fs.readdirSync(src).filter((f) => f.endsWith('.gs')).forEach((f) => fs.writeFileSync(path.join(dir, 'apps-script', f), f === 'Code.gs' ? stripped : fs.readFileSync(path.join(src, f), 'utf8')));
  return dir;
}
/** 每版各自一份 gs-sandbox（它的根目錄在載入那一刻就固定） */
function load(root) {
  const k = require.resolve('./gs-sandbox'), keep = process.env.GS_ROOT;
  process.env.GS_ROOT = root; delete require.cache[k];
  const H = require('./gs-sandbox');
  delete require.cache[k];
  if (keep === undefined) delete process.env.GS_ROOT; else process.env.GS_ROOT = keep;
  return H;
}
const versions = () => ({ before: load(baseDir()), fix: load(process.env.MISS_ADJ_ROOT || REPO) });

/* ── 亂數與小工具 ── */
const rng = (seed) => { let sd = seed | 0; const R = () => { sd = (sd + 0x6D2B79F5) | 0; let t = Math.imul(sd ^ (sd >>> 15), 1 | sd); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; R.i = (a, b) => a + Math.floor(R() * (b - a + 1)); R.pk = (a) => a[Math.floor(R() * a.length)]; return R; };
const hm = (m) => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const mins = (st) => { let late = 0, early = 0, miss = 0; String(st || '').split('、').forEach((x) => { let m = /^遲到(\d+)分/.exec(x); if (m) late += +m[1]; m = /^早退(\d+)分/.exec(x); if (m) early += +m[1]; if (/^第.+段(上班|下班)無打卡$/.test(x)) miss++; }); return { late, early, miss }; };
const other = (st) => String(st || '').split('、').filter((x) => x && x !== '正常' && !/^(遲到|早退)\d+分$/.test(x) && !/^第.+段(上班|下班)無打卡$/.test(x)).sort().join('、');
const quiet = () => { console.log = () => {}; console.warn = () => {}; };
const say = (s) => process.stdout.write(s + '\n');
/** 印統計與違反；有違反、或 floor 列的次數是 0（沒測到東西）＝失敗 */
function report(name, cnt, bad, floor) {
  say(name + ' ' + JSON.stringify(cnt));
  say('違反 ' + JSON.stringify(Object.fromEntries(Object.entries(bad).map(([k, x]) => [k, x.length]))));
  Object.entries(bad).forEach(([k, x]) => say('  ' + k + ' ' + JSON.stringify(x[0]).slice(0, 1300)));
  const empty = floor.filter((k) => !cnt[k]);
  if (empty.length) say('沒測到：' + empty.join('、'));
  if (Object.keys(bad).length || empty.length) { say('✗ ' + name + ' 失敗'); process.exitCode = 1; } else say('✓ ' + name + ' 通過');
}

/* ── 世界層：一家店 1～3 人同一天的打卡、申請、設定 ── */
const D1 = '2026-12-10', D0 = '2026-12-09', NOW = '2026-12-12T05:00:00';
const OFF = [0, 0, 0, 0, 5, 10, 15, 16, 20, 45];
function day(R, bw, emp, date) {
  const story = R.pk(['early', 'late', 'loneOut', 'loneIn', 'mid', 'ck', 'rand', 'rand']); let P; const cards = [], reqs = []; const rq = (o) => reqs.push(Object.assign({ emp_id: emp, date, kind: 'miss', miss_type: 'both' }, o));
  const two = R() < .45, ck = bw && R() < .7;
  P = ck ? R.pk([[[480, 720], [780, 1020]], [[600, 720], [780, 1020]], [[540, 720], [780, 795]]]) : two ? R.pk([[[660, 990], [1050, 1200]], [[600, 840], [1020, 1260]], [[600, 840], [840, 1080]]]) : R.pk([[[600, 1080]], [[540, 1020]], [[660, 1200]], [[1320, 1560]], [[300, 540]]]);
  const p = R.pk(P), a = p[0], b = p[1], g = R.pk(OFF);
  R.pk(OFF);      // 固定消耗一次亂數，資料序列跟審查用的版本一致
  if (story === 'early') { const o = b - R.pk([30, 60, 75, 120]); cards.push([a + R.pk([0, 0, -5, 10]), 'in'], [o, 'out']); rq({ start: o + g, end: R.pk([b, b, b + 30, b - 15]) }); }
  else if (story === 'late') { const i = a + R.pk([30, 60, 90]); cards.push([i, 'in'], [b + R.pk([0, 0, 5, -20]), 'out']); rq({ start: R.pk([a, a, a - 30, a + 10]), end: i - g }); }
  else if (story === 'loneOut') { const o = R.pk([a + 60, b - 60, a, bw ? 720 : b - 90]); cards.push([o, 'out']); rq({ start: o + g, end: R.pk([b, b, o + 60]) }); if (R() < .6) rq({ miss_type: 'in', start: a, end: '' }); }
  else if (story === 'loneIn') { const i = R.pk([a + 60, a + 120, b - 30]); cards.push([i, 'in']); rq({ start: R.pk([a, a, i - 60]), end: i - g }); if (R() < .6) rq({ miss_type: 'out', start: '', end: b }); }
  else if (story === 'mid') { const m1 = a + R.pk([60, 120]), gg = R.pk([5, 10, 15, 16, 30]), o = b - R.pk([30, 60]); cards.push([a, 'in'], [m1, 'out'], [m1 + gg, 'in'], [o, 'out']); rq({ start: o + g, end: b }); if (R() < .4) rq({ miss_type: 'break', start: m1 + gg, end: m1 }); }
  else if (story === 'ck') { const P2 = bw ? [[R.pk([480, 600]), 720], [780, 1020]] : P; P = P2; const i = R.pk([725, 750, 780, 790, 840, 870]); cards.push([i, 'in']); if (R() < .6) cards.push([R.pk([960, 1020, 1000]), 'out']); else rq({ miss_type: 'out', start: '', end: 1020 });
    if (R() < .7) rq({ start: R.pk([780, 720, P[0][0]]), end: i - R.pk([0, 0, 5, 16]) }); if (R() < .3) rq({ start: 960, end: 1020 }); }
  else { let c = a + R.pk([-10, 0, 0, 15, 60]); const k = R.i(0, 4); for (let j = 0; j < k; j++) { const t = R(); if (t < .75) { const o = c + R.i(2, 60) * 5; cards.push([c, 'in'], [o, 'out']); c = o + R.pk([5, 10, 15, 16, 30, 60]); } else { cards.push([c, t < .88 ? 'in' : 'out']); c += R.pk([30, 60, 120]); } }
    const pts = cards.map((x) => x[0]).concat([a, b]); for (let j = R.i(0, 2); j > 0; j--) { const s = R.pk(pts) + R.pk([0, 0, 5, 15, -60]); rq({ start: s, end: s + R.i(1, 18) * 5 }); } }
  if (R() < .25) { const pts = cards.map((x) => x[0]).concat(P.flat()); const s = R.pk(pts) + R.pk([0, 0, 5, 15, 16]); rq({ start: s, end: R.pk([s + 30, s + 60, b]) }); }
  if (R() < .2) reqs.push(Object.assign({ emp_id: emp, date }, R.pk([{ kind: 'miss', miss_type: 'out', start: '', end: b }, { kind: 'miss', miss_type: 'in', start: a, end: '' }, { kind: 'leave', leave_type: '事假', start: a, end: a + 120, hours: 2 }, { kind: 'ot', start: b, end: b + 60, hours: 1 }, { kind: 'miss', miss_type: 'both', emp_id: 'E99', start: a, end: b }, { kind: 'miss', miss_type: 'both', date: D0, start: a, end: b }])));
  reqs.forEach((q) => { ['start', 'end'].forEach((k) => { if (typeof q[k] === 'number') q[k] = (q[k] < 0 || q[k] > 1439) ? '' : hm(q[k]); }); if (q.kind === 'miss' && q.miss_type === 'both' && (!q.start || !q.end || q.start >= q.end)) { q.start = '23:00'; q.end = '23:30'; }
    const t = R(); q.status = t < .5 ? 'approved' : t < .72 ? 'voided' : t < .8 ? 'rejected' : t < .9 ? 'pending' : 'cancelled'; q.decided_at = q.status === 'pending' ? '' : R.pk(['2026-12-10T19:00:00+08:00', '2026-12-10T19:00:00+08:00', '2026-12-11T12:00:00+08:00']); q.voided_at = q.status === 'voided' ? R.pk(['2026-12-11T08:00:00+08:00', '2026-12-11T10:00:00+08:00']) : ''; });
  const hours = Math.round(P.reduce((s, x) => s + (x[1] - x[0]), 0) / 60 * 100) / 100;
  return { emp, date, P, cards, reqs, hours, periods: P.map((x) => hm(x[0]) + '-' + hm(x[1])).join(','), apprAt: R.pk(['2026-12-11T09:00:00+08:00', '2026-12-11T09:00:00+08:00', '2026-12-10T15:00:00+08:00']), lateMin: R() < .12 ? R.pk(['0', '10', '30']) : '' };
}
/** opt.bw＝指定休息帶（null＝沒有）；opt.n＝人數；opt.bindOff＝關掉綁單檢查 */
function gen(R, opt) {
  opt = opt || {};
  const bw = opt.bw !== undefined ? opt.bw : (R() < .4 ? ['12:00', '13:00'] : null), n = opt.n || R.i(1, 3), days = [];
  for (let i = 1; i <= n; i++) days.push(day(R, bw, 'E0' + i, D1));
  const props = {}; if (R() < .25) props.REQ_GAP_LATE_FROM = '2026-11-01'; if (opt.bindOff || R() < .5) { props.REQ_BIND_FROM = 'off'; props.REQ_STRICT_FROM = 'off'; }
  return { bw, days, props };
}
/** seed(day)→初始核定列的狀態字（null＝不放核定列）。__mode＝讀申請表的故障模式（missFail＝只有本功能讀不到） */
function build(H, w, seed) {
  const ev = []; w.days.forEach((d) => d.cards.forEach((c) => ev.push([(c[0] >= 1440 ? '2026-12-11' : d.date) + 'T' + hm(c[0]) + ':00', d.emp, c[1]]))); ev.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  const m = H.make({ now: H.T(NOW), payroll: true, props: Object.assign({}, w.props), config: w.bw ? { NO_PUNCH_BREAK_START: w.bw[0], NO_PUNCH_BREAK_END: w.bw[1] } : {}, self: { roster: w.days.map((d) => ({ emp_id: d.emp, name: '測試' + d.emp, active: 'TRUE', key: 'K' + d.emp, device_id: 'D1' })), events: ev } });
  const sb = m.sb, h = sb.reqSheet_(m.self, true), Hd = sb.reqHeads_(h); m.reqSheet = h; m.reqHeads = Hd; let n = 0;
  w.days.forEach((d) => d.reqs.forEach((q) => { q.id = q.id || ('q' + (n++)); h.appendRow(Hd.map((k) => (q[k] === undefined ? '' : q[k]))); }));
  if (seed) w.days.forEach((d) => { const st = seed(d); if (st != null) m.self.getSheetByName('approved').appendRow([d.date, d.emp, '測試' + d.emp, d.periods, d.hours, st, 'M', d.apprAt]); });
  sb.__rows = (k) => { const a = m.self.getSheetByName(k); return a ? sb.readSheetAsObjects(a).rows : []; }; m.run('payClockRead=(s,k)=>__rows(k)');
  sb.__keep = m.run('reqRows_'); sb.__mode = 'ok'; sb.__who = '';
  if (sb.missAdjRows_) { sb.__mk = m.run('missAdjRows_'); m.run('missAdjRows_=function(a,b){__who="我";try{return __mk(a,b)}finally{__who=""}}'); }
  m.run('reqRows_=function(ss){ if(__mode==="allFail"||(__mode==="missFail"&&__who==="我")) throw new Error("x"); return __keep(ss); }');
  return m;
}
function setReq(m, id, patch) { const v = m.reqSheet.values, Hd = m.reqHeads, i = v.findIndex((r) => r[Hd.indexOf('id')] === id); if (i < 0) return; Object.keys(patch).forEach((k) => { v[i][Hd.indexOf(k)] = patch[k]; }); }
/** 跑一晚的每天重算（有補算那支就照 dailyMonthlyRebuild 的順序接著跑） */
function recheck(m, mode) {
  const sb = m.sb; let keep = null; sb.__mode = mode || 'ok';
  if (mode === 'noSheet') { keep = m.self.sh.requests; delete m.self.sh.requests; }
  try { const c = sb.recheckPendingApprovalStatuses(); if (sb.missAdjRedo_) c.redo = sb.missAdjRedo_(); return c; }
  finally { if (keep) m.self.sh.requests = keep; sb.__mode = 'ok'; }
}
function latest(m) { const out = {}; m.approved().forEach((r) => { const k = r[0] + '|' + r[1]; out[k] = { row: r.slice(0, 10).map((x) => (x === undefined ? '' : x)), n: ((out[k] || {}).n || 0) + 1 }; }); return out; }
function pay(m) { const p = m.sb.payCollect('2026-12', 1, 'MZTMC', []), o = {}; Object.keys(p).forEach((e) => { o[e] = [p[e].late_min, p[e].early_min, p[e].forget_day, p[e].forget_punch, p[e].hours].join('/'); }); return o; }
/** 這一版的算法對「現在的資料」重算這一列會得到什麼（不寫入） */
function force(m, date, emp) {
  const sb = m.sb, ss = m.self, rows = sb.readSheetAsObjects(ss.getSheetByName('approved')).rows, map = sb.buildLatestApprovedMap(rows); if (!map[date] || !map[date][emp]) return null;
  const ev = sb.dropDupIgnored_(sb.readSheetAsObjects(ss.getSheetByName('events')).rows.map((e) => { e.ts = sb.normCellTs(e.ts); return e; }), sb.dupIgnoreSet_(map));
  const r = sb.recomputeApprovalStatusOf(ss, ev, sb.readSheetAsObjects(ss.getSheetByName('roster')).rows, date, emp, map[date][emp], { apprAt: sb.lateLeadApprAtMap_(rows) });
  return r && r.newStatusText;
}
const validBoth = (w, emp, date) => w.days.some((d) => d.reqs.some((q) => q.kind === 'miss' && q.miss_type === 'both' && q.status === 'approved' && q.emp_id === emp && q.date === date));
/** 一天的打卡段（用 before 版的函式算）與核定時段毫秒：給「初始核定列寫什麼」用 */
function preSegs(pre, d, evs) {
  const punch = pre.dayPunchSegments(evs, d.emp, d.date);
  const segs = punch.segments.map((s) => ({ in: s.in, out: s.out, inMs: s.in ? pre.hmToMs(d.date, s.in) : null, outMs: s.out ? pre.hmToMs(s.cross ? '2026-12-11' : d.date, s.out) : null }));
  const periods = d.P.map((p) => ({ start: hm(p[0]), end: hm(p[1]), startMs: pre.hmToMs(d.date, hm(p[0])), endMs: pre.hmToMs(d.date, hm(p[1])) + (p[1] % 1440 <= p[0] % 1440 ? 86400000 : 0) }));
  return { segs, periods };
}
const punchEv = (d, c) => ({ ts: (c[0] >= 1440 ? '2026-12-11' : d.date) + 'T' + hm(c[0]) + ':00+08:00', emp_id: d.emp, type: c[1], status: 'ok' });

module.exports = { versions, rng, hm, mins, other, quiet, say, report, gen, build, setReq, recheck, latest, pay, force, validBoth, preSegs, punchEv, D1, NOW };
