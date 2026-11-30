/* 出勤資料存檔不凍結（2026-12-01）的畫面測試用假後端：真的 Payroll.gs（tests/helpers/gs-sandbox.js 的假 Apps Script），
 * 只把 Google 服務換成記憶體版。全部虛構資料（同 tests/att-save-no-freeze.test.js）。只綁 127.0.0.1。
 *   node tests/ui/att-save-no-freeze-server.js <埠>       （GS_ROOT＝拿別的版本的 apps-script／payroll.html）
 *   GET  /payroll.html        → 頁面（GS_ROOT 那一份）
 *   POST /                    → doPost（跟正式 Web App 同一支）
 *   POST /__t {cmd}           → 測試用：reset（可帶 input 列）、approve（補一筆核定）、rows（讀工時表）、post（另一個分頁直接打後端）
 */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
process.env.GS_ROOT = process.env.GS_ROOT || path.join(__dirname, '..', '..');
const H = require('../helpers/gs-sandbox');
const PORT = +process.argv[2] || 0;

const NAMES = ['林測一', '陳測二', '王測三', '張測四'];
const daysOf = (ym) => { const n = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); const a = []; for (let d = 1; d <= n; d++) a.push(ym + '-' + ('0' + d).slice(-2)); return a; };
const apRow = (d, id, name, h) => [d, id, name, '10:00-' + (10 + Math.ceil(h)) + ':00', h, '正常', '值班主管', d + 'T23:00:00+08:00', '', ''];
function clockData() {
  const own = { roster: [], approved: [], events: [], leave: [] };
  NAMES.forEach((name, i) => {
    const id = 'E' + (i + 1);
    own.roster.push({ emp_id: id, name, key: 'K' + id, active: 'TRUE' });
    ['2026-10', '2026-11'].forEach((ym) => daysOf(ym).forEach((d, k) => {
      if (d > '2026-11-20') return;
      if ((k + i) % 7 === 5 || (k + i) % 7 === 6) return;
      const h = i === 3 ? 4 + (k % 4) : 8 + (k % 3 === 0 ? 1.5 : 0);
      own.approved.push(apRow(d, id, name, h));
      own.events.push([d + 'T10:0' + (k % 9) + ':00', id, 'in'], [d + 'T' + (10 + Math.ceil(h)) + ':00:00', id, 'out']);
    }));
  });
  own.leave.push(['2026-11-12', NAMES[1], '病假', 8], ['2026-11-18', NAMES[0], '特休', 8]);
  return own;
}
const MASTER = NAMES.map((name, i) => ({ emp_id: 'E' + (i + 1), name, store: 'SSLGF', is_full_time: i === 3 ? 'false' : 'true',
  base: i === 3 ? 0 : 33000 + i * 1000, skill_allow: 1000, night_allow: 0, mgr_allow: 0, attend_cap: i === 3 ? 0 : 2000, ot_rate: 0,
  wage: i === 3 ? 200 : 0, labor_ins: 700, health_ins: 500, group_ins: 0, pension: 0, dormitory: 0,
  hire_date: i === 2 ? '2026-10-06' : '2023-02-01', leave_date: '', meal_allow: 0, active: 'true' }));
const STORES = [{ code: 'SSLGF', name: '測試本店', clock_ss_id: '', active: 'true', sort: 1, support_group: 'sxl' }];
const HOLIDAY = [
  { ym: '2026-11', store: '', red_days: 9, dates: '', note: '測試' },
  { ym: '2026-12', store: '', red_days: 9, dates: '2026-12-25', note: '測試' },
];
let m = null;
function reset(input) {
  m = H.make({ now: H.T('2026-12-01T10:00:00'), self: clockData(), payroll: true });
  m.sb.console = { log: () => {}, warn: () => {}, error: () => {}, info: () => {} };
  const meta = JSON.parse(m.run('JSON.stringify({ n: PAY_SHEET_NAME, s: PAY_SHEETS })'));
  const DB = { master: MASTER, store: STORES, holiday: HOLIDAY, input: input || [] };
  Object.keys(DB).forEach((kind) => {
    const sh = m.self.insertSheet(meta.n[kind]), cols = meta.s[kind];
    sh.values.push(cols.slice());
    DB[kind].forEach((r) => sh.values.push(cols.map((c) => (r[c] === undefined ? '' : r[c]))));
  });
  m.meta = meta;
}
const RESET = 'PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {}; EMPID_TEXT_DONE_ = {}; REQ_PEER_MEMO_ = {}; LIFF_STEPS_ = null;';
const doPost = (body) => { m.run(RESET); return m.sb.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text; };
function rows() {
  const sh = m.self.getSheetByName(m.meta.n.input), cols = m.meta.s.input;
  return sh.values.slice(1).map((r) => { const o = {}; cols.forEach((c, i) => { o[c] = r[i] === undefined ? '' : r[i]; }); return o; });
}
reset();
const srv = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', () => {
    try {
      const u = req.url.split('?')[0];
      if (req.method === 'GET') {
        if (u !== '/payroll.html') { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(path.join(process.env.GS_ROOT, 'payroll.html')));
        return;
      }
      if (u === '/__t') {
        const b = JSON.parse(buf || '{}');
        let out = { ok: true };
        if (b.cmd === 'reset') reset(b.input);
        else if (b.cmd === 'approve') m.self.sh.approved.values.push(apRow(b.d, b.id, NAMES[+b.id.slice(1) - 1], b.h));
        else if (b.cmd === 'rows') out = { ok: true, rows: rows() };
        else if (b.cmd === 'post') out = JSON.parse(doPost(Object.assign({ admin_key: 'ADM', store: 'SSLGF' }, b.body)));
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(doPost(buf));
    } catch (e) { res.writeHead(500); res.end(String(e && e.stack || e)); }
  });
});
srv.listen(PORT, '127.0.0.1', () => { console.log('READY ' + srv.address().port); });
