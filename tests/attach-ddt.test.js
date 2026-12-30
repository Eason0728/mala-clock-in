/* 附件讀取收緊（PR #366，2026-12-22）：「誰看得到哪個附件」隨機矩陣（資料帶入測試，2026-12-30）。
 *
 * 引擎＝真程式：光復中樞（Code.gs＋LineHub.gs＋Requests.gs＋Payroll.gs）與三家分店各一個沙盒（helpers/gs-sandbox），
 * 全部從 doPost 打進去；分店的 mgr_req_pending／mgr_req_day 由中樞經假的 UrlFetchApp 打到分店沙盒的 doPost。
 * 只有雲端硬碟換成本檔的記憶體假貨（每個檔內容不同，才驗得出給的是不是那一個檔）。不連網路；人、工號、LINE、金鑰全虛構。
 *
 * 每個世界重抽：店主管／營運系統鑰匙／停用鑰匙、同仁（跨店帳號、沒綁 LINE、停用、上傳後才加入的支援帳號、純數字工號）、
 * 附件（本人上傳、沒寫標記、上線前舊檔、資料夾外、不存在）、申請單（待審／已核准／退回／作廢，含拿別人附件編號送的單）、
 * 不算支援名單（含名單壞掉）。逐格：店 × 身分 × 附件 × 日期寫法，四種開關組合全跑，另加一組 log 或亂填的值。
 * 另跑管理者入口 payroll_attach_get（含負責門市 scope）與上傳入口 line_hub_attach_put。
 *
 * 預期值由本檔照規格自己列（不呼叫系統的判斷函式）。規格：PR #366、附件收緊設計（2026-12-22）、LineHub.gs 開關說明。
 *   主管入口：店要認得 → 鑰匙是那家店啟用中的主管列 → ATTACH_GET_OPS_ONLY=1 時只收 allow_acting 那把 → 那家店有單掛這個檔 → 檔在附件資料夾
 *     → 沒帶日期看待審清單、帶日期看那天已核准的單；不算支援的人只有「營運系統鑰匙＋有效 acting_name」看得到
 *     → ATTACH_OWNER_ON=1 且檔有上傳標記時，只有「申請人＝上傳者」的單算數（上傳當下的（店,工號），或那家名冊該工號綁的就是上傳者的 LINE）。
 *   管理者入口：管理金鑰＋（有帶 scope 要含那個門市）→ 那家打卡表有「已核准」單掛這個檔 → 檔在資料夾 → 同樣的上傳者規則；不看名單與 OPS_ONLY。
 *   開關只有字串 '1' 算開；'log' 與其他值＝回應跟沒開一樣。
 *
 * 跑法：node tests/attach-ddt.test.js　重現：E2E_SEED=<種子>　世界數：DDT_WORLDS（預設 30、最少 8；少於 8 直接失敗）
 * 抓錯自驗（只改記憶體裡的函式、不動磁碟）：DDT_MUTATE=owner｜ops｜home｜pay → 應該要紅。 */
'use strict';
const vm = require('vm'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { make } = require('./helpers/gs-sandbox');

const SEED = process.env.E2E_SEED ? Number(process.env.E2E_SEED) >>> 0 : (Date.now() ^ (process.pid << 16) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
const NW = Number(process.env.DDT_WORLDS || 30);
console.log('種子 ' + SEED + '（重現：E2E_SEED=' + SEED + ' node tests/attach-ddt.test.js）');
const MIN_NW = 8;   // 少於這個數，下面的覆蓋門檻驗不到，不能算通過
if (!(Number.isInteger(NW) && NW >= MIN_NW)) { console.log('❌ attach-ddt：DDT_WORLDS=' + process.env.DDT_WORLDS + ' 少於最低 ' + MIN_NW + '，沒有驗、不算通過'); process.exit(2); }
const MUTS = ['owner', 'ops', 'home', 'pay'];
if (process.env.DDT_MUTATE && MUTS.indexOf(process.env.DDT_MUTATE) < 0) { console.log('✗ DDT_MUTATE 不認得：' + process.env.DDT_MUTATE + '（只有 ' + MUTS.join('｜') + '）'); process.exit(2); }

let rs = SEED;
function rnd() { rs = (rs + 0x6D2B79F5) >>> 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (a) => a[ri(0, a.length - 1)];
const chance = (p) => rnd() < p;
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = ri(0, i); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; };

const CODES = ['', 'cf', 'hq', 'mz'];
const SSID = { '': 'SELF', cf: 'SS_CF', hq: 'SS_HQ', mz: 'SS_MZ' };
const PAY_STORES = [['SSLGF', ''], ['MZTCF', 'cf'], ['SSLHQ', 'hq'], ['MZTHQ', 'hq'], ['MZTQA', 'mz'], ['MZTNO', null]];
const DATES = ['2026-12-01', '2026-12-02', '2026-12-03'];
const NOW_REQ_HEAD = ['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'start', 'end', 'hours', 'miss_type', 'reason', 'attach_id', 'status',
  'decided_at', 'decided_by', 'reject_reason', 'seen_at', 'comp', 'voided_at', 'voided_by', 'void_reason', 'proxy_by', 'grp'];
const uidHash = (uid) => crypto.createHash('sha256').update('att|' + uid).digest('hex').slice(0, 32);
const norm = (v) => { const s = String(v).trim(); return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s; };

const stats = { worlds: 0, cells: 0, mgr: 0, pay: 0, put: 0, allow: 0, deny: 0, byCombo: {}, byActor: {}, byFile: {}, flipOwner: 0, flipOps: 0, homeHidden: 0, laterAllow: 0, forgedDeny: 0, forgedAllowOff: 0, leak: 0, fail: 0 };
const fails = [];
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
const bad = (info) => { stats.fail++; if (fails.length < 15) fails.push(Object.assign({ seed: SEED }, info)); };

/* ───────── 抓錯自驗：只換掉沙盒裡的函式 ───────── */
const SRC = {};
const srcOf = (f) => SRC[f] || (SRC[f] = fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8'));
function patch(sb, file, name, from, to) {
  const m = new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}').exec(srcOf(file));
  const hit = m && m[0].split(from).length === 2;
  if (!hit) { console.log('✗ DDT_MUTATE 找不到要改的那一段：' + name); process.exit(2); }
  vm.runInContext(m[0].replace(from, to), sb);
}
function mutateHub(sb) {
  const k = process.env.DDT_MUTATE;
  if (k === 'owner') patch(sb, 'LineHub.gs', 'handleLineHubAttachGet_', "if (mode === 'on' && legit !== null) seen = seenStrict;", '');
  if (k === 'ops') patch(sb, 'LineHub.gs', 'handleLineHubAttachGet_', "if (opsMode === 'on') return { ok: false, error: 'unauthorized' };", '');
  if (k === 'pay') {
    patch(sb, 'Payroll.gs', 'handlePayrollAttachGet', "if (om === 'on') return { ok: false, error: 'not_found' };", '');
    /* 路由表載入時就抓住原函式（含 scope 包裝），要連表一起換 */
    vm.runInContext('(function(){ var h = { payroll_attach_get: handlePayrollAttachGet }; payScopeWrap_(h); PAYROLL_HANDLERS.payroll_attach_get = h.payroll_attach_get; })()', sb);
  }
}
function mutateStore(sb) { if (process.env.DDT_MUTATE === 'home') patch(sb, 'Requests.gs', 'reqHomeHit_', 'return !!(', 'return false && !!('); }
if (process.env.DDT_MUTATE) console.log('⚠ 抓錯自驗模式：記憶體裡的程式已動手腳（' + process.env.DDT_MUTATE + '），預期要紅');

/* ───────── 假雲端硬碟（放在中樞沙盒） ───────── */
function makeDrive(files) {
  let seq = 0;
  const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
  const folder = (id) => ({ getId: () => id, createFile: (blob) => add({ mime: blob.getContentType(), bytes: blob.getBytes(), inFolder: true }).api });
  function add(o) {
    const id = o.id || ('UP' + (++seq) + 'x'.repeat(8));
    const f = { id, desc: o.desc || '', mime: o.mime, bytes: o.bytes, inFolder: o.inFolder !== false, trashed: false };
    f.api = { getId: () => id, getParents: () => iter(f.inFolder ? [folder('FOLDER')] : [folder('ELSEWHERE')]), getDescription: () => f.desc,
      setDescription: (d) => { f.desc = d; }, setTrashed: (v) => { f.trashed = v; }, getBlob: () => ({ getContentType: () => f.mime, getBytes: () => f.bytes }) };
    files[id] = f; return f;
  }
  return { add, app: { getFolderById: (id) => folder(id), createFolder: () => folder('FOLDER'), getFileById: (id) => { if (!files[id]) throw new Error('No item with the given ID'); return files[id].api; } } };
}

function runWorld(w) {
  stats.worlds++;
  /* ── 主管 ── */
  const mgrRows = {}, keys = {};
  CODES.forEach((c) => {
    const k = { duty: 'MK-' + c + ri(1000, 9999), ops: 'OPS-' + c + ri(1000, 9999), old: 'OLD-' + c + ri(1000, 9999), oldops: 'OLDOPS-' + c + ri(1000, 9999) };
    keys[c] = k;
    mgrRows[c] = shuffle([
      { name: '值班' + c, key: k.duty, active: pick(['true', 'TRUE', true]), allow_acting: pick(['', 'FALSE', false]) },
      { name: '營運系統', key: k.ops, active: pick(['true', 'TRUE', true]), allow_acting: pick(['true', 'TRUE', true]) },
      { name: '停用主管', key: k.old, active: pick(['FALSE', '', false]), allow_acting: '' },
      { name: '停用營運', key: k.oldops, active: 'FALSE', allow_acting: 'TRUE' },
    ]);
  });

  /* ── 同仁與帳號 ── */
  const persons = [], roster = {}; CODES.forEach((c) => { roster[c] = []; });
  let empSeq = 1;
  const newEmp = (c) => (c === 'hq' && chance(0.6) ? '00' + (10 + empSeq++) : (c || 'g').toUpperCase() + pad(empSeq++));
  const pad = (n) => String(n).padStart(2, '0');
  const addAccount = (p, c, o) => {
    const emp = newEmp(c);
    const a = { p, c, emp, bound: o.bound, active: o.active, cell: /^0\d+$/.test(emp) && chance(0.5) ? Number(emp) : emp };
    p.acc.push(a); roster[c].push(a); return a;
  };
  const nP = ri(7, 9);
  for (let i = 0; i < nP; i++) {
    const p = { uid: 'U' + w + '-' + i + '-' + ri(100, 999), tok: 'TOK' + i, acc: [] };
    persons.push(p);
    const n = i < 3 ? 2 : pick([1, 1, 2, 3]);   // 前三位一定跨店
    shuffle(CODES).slice(0, n).forEach((c, j) => addAccount(p, c, { bound: i < 3 || chance(0.85), active: (i < 3 && j === 0) || chance(0.85) }));
  }
  CODES.forEach((c) => { if (!roster[c].length) addAccount(persons[ri(0, nP - 1)], c, { bound: true, active: true }); });
  const rosterSheet = (c) => roster[c].map((a) => ({ emp_id: a.cell, name: '假名' + a.emp, key: 'RK' + a.emp, active: a.active ? 'TRUE' : 'FALSE', line_user_id: a.bound ? a.p.uid : '' }));

  /* ── 中樞與分店沙盒 ── */
  const hubStores = CODES.map((c) => ({ code: c, name: '測試' + (c || 'gf'), ss_id: c ? SSID[c] : '', api: 'https://example.invalid/' + (c || 'gf'), lat: 0, lng: 0, radius_m: 20 }));
  const lineUsers = {}; persons.forEach((p) => { lineUsers[p.tok] = { sub: p.uid }; });
  const stores = {};
  const self = (c) => ({ roster: rosterSheet(c), managers: mgrRows[c].map((m) => [m.name, m.key, m.active, m.allow_acting, '']) });
  CODES.filter((c) => c).forEach((c) => { stores[c] = make({ self: self(c), props: {} }); mutateStore(stores[c].sb); });
  const hub = make({ hub: true, payroll: true, self: self(''), hubStores, lineUsers, props: { REQ_ATTACH_FOLDER: 'FOLDER' },
    fetch: (url, o) => {
      const m = /^https:\/\/example\.invalid\/(\w+)$/.exec(url);
      if (!m) return undefined;
      const s = stores[m[1]]; clear(s);
      return s.sb.doPost({ postData: { contents: o.payload } }).text;
    } });
  mutateHub(hub.sb); mutateStore(hub.sb);
  CODES.filter((c) => c).forEach((c) => { hub.peers[SSID[c]] = stores[c].self; });
  const files = {}, drive = makeDrive(files);
  hub.sb.DriveApp = drive.app;
  const bookOf = (c) => (c ? stores[c].self : hub.self);
  function clear(m) { Object.keys(m.cache).forEach((k) => delete m.cache[k]); }
  const post = (body) => {
    clear(hub);
    vm.runInContext('["PAY_READ_CACHE","PAY_RAW_CACHE","PAY_SS_CACHE","PAY_CLOCK_CACHE","READ_MEMO_"].forEach(function(n){ try { var o = eval(n); if (o) Object.keys(o).forEach(function(k){ delete o[k]; }); } catch (e) {} })', hub.sb);
    return JSON.parse(hub.sb.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  };

  /* ── 上傳入口 ── */
  const bytesFor = () => Array.from(crypto.randomBytes(ri(12, 40)));
  const dataUrl = (mime, bytes) => 'data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64');
  const atts = [];   // {id, kind, uid, set:Set(店|工號), bytes, mime, owner}
  const accountsNow = (p) => p.acc.filter((a) => a.bound && a.active);
  function upload(p, markOff) {
    const mime = pick(['image/jpeg', 'image/png', 'application/pdf']), bytes = bytesFor();
    if (markOff) hub.props.ATTACH_OWNER_MARK = 'off'; else delete hub.props.ATTACH_OWNER_MARK;
    const r = post({ action: 'line_hub_attach_put', id_token: p.tok, data_url: dataUrl(mime, bytes) });
    delete hub.props.ATTACH_OWNER_MARK;
    stats.put++; stats.cells++;
    const mine = accountsNow(p);
    if (!mine.length) { if (r.ok || r.error !== 'not_bound') bad({ world: w, 上傳: '沒有在職綁定帳號', got: r }); return null; }
    if (!r.ok || !files[r.attach_id]) { bad({ world: w, 上傳: '應該成功', got: r }); return null; }
    const f = files[r.attach_id];
    const set = new Set(mine.map((a) => a.c + '|' + norm(a.emp)));
    if (markOff) { if (f.desc) bad({ world: w, 上傳: '關掉標記還寫了說明', got: f.desc }); } else {
      let o = null; try { o = JSON.parse(f.desc.replace(/^dzyatt1 /, '')); } catch (e) { o = null; }
      const got = o ? o.a.map((x) => x[0] + '|' + norm(x[1])).sort().join() : '';
      if (!o || f.desc.indexOf('dzyatt1 ') !== 0 || got !== Array.from(set).sort().join() || o.u !== uidHash(p.uid) || /假名/.test(f.desc)) bad({ world: w, 上傳: '標記不對', 應為: Array.from(set), got: f.desc });
    }
    const att = { id: r.attach_id, kind: markOff ? 'nomark' : 'own', owner: p, marked: !markOff, set, bytes, mime };
    atts.push(att); return att;
  }
  const uploaders = shuffle(persons.filter((p) => accountsNow(p).length));
  uploaders.slice(0, ri(4, 5)).forEach((p) => upload(p, false));
  upload(pick(uploaders), true);
  persons.filter((p) => !accountsNow(p).length).forEach((p) => upload(p, false));
  [['bad_token', 'NOPE'], ['no_token', '']].forEach((x) => {
    const n = Object.keys(files).length, r = post({ action: 'line_hub_attach_put', id_token: x[1], data_url: dataUrl('image/png', bytesFor()) });
    stats.put++; stats.cells++;
    if (r.ok || r.error !== 'invalid_id_token' || Object.keys(files).length !== n) bad({ world: w, 上傳: x[0], got: r });
  });
  {
    const n = Object.keys(files).length, r = post({ action: 'line_hub_attach_put', id_token: uploaders[0].tok, data_url: dataUrl('text/html', [60, 104]) });
    stats.put++; stats.cells++;
    if (r.ok || r.error !== 'bad_file' || Object.keys(files).length !== n) bad({ world: w, 上傳: '不收的格式', got: r });
  }
  /* 上線前舊檔、資料夾外、不存在 */
  const rawFile = (kind, o) => { const bytes = bytesFor(), id = kind.toUpperCase() + w + '-' + ri(10000, 99999); drive.add({ id, mime: 'image/jpeg', bytes, inFolder: o.inFolder, desc: o.desc }); const att = { id, kind, marked: false, set: new Set(), bytes, mime: 'image/jpeg' }; atts.push(att); return att; };
  rawFile('old', { desc: pick(['', '手動放的備註', 'dzyatt1 {壞掉']) });
  rawFile('outside', { inFolder: false });
  atts.push({ id: 'GHOST' + w + 'zzzzzzzz', kind: 'ghost', marked: false, set: new Set(), bytes: [], mime: '' });

  /* 上傳之後才變動的帳號：新加入的支援帳號、解除綁定 */
  const later = new Set();
  atts.filter((a) => a.kind === 'own').forEach((a, i) => {
    const free = CODES.filter((c) => !a.owner.acc.some((x) => x.c === c));
    if (free.length && (i === 0 || chance(0.4))) later.add(addAccount(a.owner, pick(free), { bound: true, active: chance(0.8) }));
  });
  CODES.forEach((c) => {
    const sh = bookOf(c).sh.roster, head = sh.values[0];
    sh.values.length = 1;
    rosterSheet(c).forEach((r) => sh.values.push(head.map((h) => (r[h] === undefined ? '' : r[h]))));
  });

  /* ── 申請單 ── */
  const reqs = {}; CODES.forEach((c) => { reqs[c] = []; });
  let rq = 0;
  const addReq = (c, emp, att, status, date) => { reqs[c].push({ id: 'r' + w + '-' + (++rq), emp, att, status, date: date || pick(DATES), proxy: chance(0.08) }); };
  const real = atts.filter((a) => a.kind !== 'ghost');
  const statusPick = () => pick(['pending', 'pending', 'pending', 'approved', 'approved', 'approved', 'rejected', 'cancelled', 'voided']);
  CODES.forEach((c) => {
    for (let i = ri(4, 8); i > 0; i--) {
      const att = chance(0.92) ? pick(atts) : null;
      addReq(c, chance(0.9) ? pick(roster[c]).emp : 'ZZ9', att, statusPick());
    }
    roster[c].forEach((a) => atts.filter((x) => x.owner === a.p).forEach((x) => { if (chance(0.55)) addReq(c, a.emp, x, pick(['pending', 'approved'])); }));
  });
  /* 一定要有：冒用別人的附件、上傳後才加入的帳號送的單、舊檔、資料夾外、不存在 */
  atts.filter((a) => a.owner).forEach((att) => {
    const c = pick(CODES), others = roster[c].filter((x) => x.p !== att.owner);
    if (others.length) addReq(c, pick(others).emp, att, pick(['pending', 'approved']));
  });
  later.forEach((a) => { const x = atts.find((t) => t.owner === a.p); if (x) { addReq(a.c, a.emp, x, 'pending'); addReq(a.c, a.emp, x, 'approved'); } });
  atts.filter((a) => !a.owner).forEach((att) => { const c = pick(CODES); addReq(c, pick(roster[c]).emp, att, 'pending'); addReq(c, pick(roster[c]).emp, att, 'approved'); });
  real.forEach((a) => stats.byFile[a.kind] = (stats.byFile[a.kind] || 0) + 1);
  CODES.forEach((c) => {
    const bk = bookOf(c);
    const sh = bk.insertSheet('requests');
    sh.appendRow(NOW_REQ_HEAD.slice());
    reqs[c].forEach((r) => {
      const o = { id: r.id, created_at: '2026-11-30T08:00:00+08:00', emp_id: r.emp, name: '假名' + r.emp, kind: 'leave', date: r.date, leave_type: '事假', start: '10:00', end: '18:00', hours: 8,
        attach_id: r.att ? r.att.id : '', status: r.status, proxy_by: r.proxy ? '代開人' : '' };
      sh.appendRow(NOW_REQ_HEAD.map((h) => (o[h] === undefined ? '' : o[h])));
    });
  });
  /* 薪資門市表（中樞） */
  const ps = hub.self.insertSheet('payroll_store');
  ps.appendRow(['code', 'name', 'clock_ss_id', 'dzy_node', 'emp_prefix', 'active', 'sort', 'brand', 'support_group']);
  PAY_STORES.forEach((s) => ps.appendRow([s[0], s[0] + '（虛構）', s[1] === null || s[1] === '' ? '' : SSID[s[1]], '', '', 'true', 1, '', 'sxl']));

  /* ── 不算支援名單 ── */
  const home = {};
  CODES.forEach((c, i) => {
    const props = c ? stores[c].props : hub.props;
    const mode = pick(i === 0 ? ['some', 'some', 'none'] : ['some', 'some', 'some', 'none', 'broken']);
    let set = new Set();
    if (mode === 'some') {
      const withReq = Array.from(new Set(reqs[c].filter((r) => r.att).map((r) => r.emp)));
      shuffle(withReq).slice(0, ri(1, 2)).forEach((e) => set.add(e));
      props.REQ_HOME_EMPS = JSON.stringify(Array.from(set));
    }
    if (mode === 'broken') { props.REQ_HOME_EMPS = '["壞掉'; set = null; }   // 讀不到＝全部當不算支援
    home[c] = set;
    if (chance(0.5)) props.REQ_UPPER_ON = '1';
    if (chance(0.3)) props.REQ_DEPT_EMPS = JSON.stringify([pick(roster[c]).emp]);
  });
  const isHome = (c, emp) => (home[c] === null ? true : home[c].has(emp));

  /* ───────── 規格（預期） ───────── */
  const isUploader = (att, c, emp) => att.set.has(c + '|' + norm(emp)) || roster[c].some((a) => norm(a.emp) === norm(emp) && a.bound && a.p === att.owner);
  const fileState = (att) => (att.kind === 'ghost' ? 'ghost' : att.kind === 'outside' ? 'outside' : 'ok');
  function expectMgr(c, actor, att, date, sw) {
    if (CODES.indexOf(c) < 0) return { err: 'bad_store' };
    const m = mgrRows[c].find((r) => actor.key && r.key === actor.key && String(r.active).toLowerCase() === 'true');
    if (!m) return { err: 'unauthorized' };
    const opsKey = String(m.allow_acting).toLowerCase() === 'true';
    if (sw.ops === '1' && !opsKey) return { err: 'unauthorized' };
    const rows = att ? reqs[c].filter((r) => r.att === att) : [];
    if (!rows.length) return { err: 'not_found' };
    if (fileState(att) === 'ghost') return { err: '*' };   // 不存在的檔：只要求不給
    if (fileState(att) === 'outside') return { err: 'not_found' };
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { err: '*' };
    const acting = opsKey && typeof actor.acting === 'string' && actor.acting.trim() !== '' && actor.acting.trim().length <= 40;
    let seen = rows.filter((r) => (date ? r.status === 'approved' && r.date === date : r.status === 'pending'));
    const before = seen.length;
    if (!acting) seen = seen.filter((r) => !isHome(c, r.emp));
    const hidden = before > 0 && !seen.length;
    if (sw.owner === '1' && att.marked) seen = seen.filter((r) => isUploader(att, c, r.emp));
    return seen.length ? { ok: true, rows: seen, hidden } : { err: 'not_found', hidden };
  }
  function expectPay(store, actor, att, sw) {
    const s = PAY_STORES.find((x) => x[0] === (store || 'SSLGF'));
    if (actor.scope !== undefined && actor.key !== 'ADM') return { err: 'unauthorized' };
    if (Array.isArray(actor.scope) && actor.scope.indexOf(store || 'SSLGF') < 0) return { err: 'scope_forbidden' };
    if (actor.key !== 'ADM') return { err: 'unauthorized' };
    if (!att || !s || s[1] === null) return { err: 'not_found' };
    const rows = reqs[s[1]].filter((r) => r.att === att && r.status === 'approved');
    if (!rows.length) return { err: 'not_found' };
    if (fileState(att) === 'ghost') return { err: '*' };
    if (fileState(att) === 'outside') return { err: 'not_found' };
    if (sw.owner === '1' && att.marked && !rows.some((r) => isUploader(att, s[1], r.emp))) return { err: 'not_found' };
    return { ok: true, rows };
  }
  function compare(got, want, att, info) {
    stats.cells++;
    if (want.ok) {
      stats.allow++;
      if (!got.ok || got.data !== Buffer.from(att.bytes).toString('base64') || got.mime !== att.mime) bad(Object.assign(info, { 應為: '給這個檔', got: got.ok ? '給了別的內容' : got }));
    } else {
      stats.deny++;
      if (got.ok || got.data !== undefined || got.mime !== undefined) { stats.leak++; bad(Object.assign(info, { 應為: '不給（' + want.err + '）', got: '給了檔' })); } else if (want.err !== '*' && got.error !== want.err) bad(Object.assign(info, { 應為: want.err, got: got.error }));
    }
  }

  /* ───────── 身分 ───────── */
  const actorsFor = (c) => {
    const k = keys[CODES.indexOf(c) < 0 ? '' : c], o = keys[pick(CODES.filter((x) => x !== c))];
    return [
      { tag: '本店主管', key: k.duty },
      { tag: '本店主管亂帶acting_name', key: k.duty, acting: '冒名' },
      { tag: '營運系統+acting_name', key: k.ops, acting: '督導甲' },
      { tag: '營運系統沒帶acting_name', key: k.ops },
      { tag: '營運系統acting_name無效', key: k.ops, acting: pick(['   ', '長'.repeat(41), 123]) },
      { tag: '停用主管', key: pick([k.old, k.oldops]), acting: '督導甲' },
      { tag: '別店主管', key: o.duty },
      { tag: '別店營運系統', key: o.ops, acting: '督導甲' },
      { tag: '亂填金鑰', key: 'ADM' },
      { tag: '空白金鑰', key: pick(['', '   ']) },
      { tag: '同仁只有id_token', key: undefined, id_token: pick(persons).tok },
      { tag: '沒登入', key: undefined },
    ];
  };
  const combos = [{ ops: null, owner: null }, { ops: '1', owner: null }, { ops: null, owner: '1' }, { ops: '1', owner: '1' },
    pick([{ ops: 'log', owner: 'log' }, { ops: 'log', owner: '1' }, { ops: '1', owner: 'log' }, { ops: '0', owner: 'true' }, { ops: 'TRUE', owner: 'on' }])];
  const setSw = (sw) => [['ATTACH_GET_OPS_ONLY', sw.ops], ['ATTACH_OWNER_ON', sw.owner]].forEach((x) => { if (x[1] === null) delete hub.props[x[0]]; else hub.props[x[0]] = x[1]; });
  const swName = (sw) => 'OPS_ONLY=' + (sw.ops === null ? '沒設' : sw.ops) + ' OWNER=' + (sw.owner === null ? '沒設' : sw.owner);

  /* 每一格固定好再套各種開關，才比得出開關造成的差別 */
  const cellsMgr = [];
  CODES.concat(['nope']).forEach((c) => {
    const actors = actorsFor(c);
    atts.concat([null]).forEach((att) => {
      const dates = [''];
      const appr = att && c !== 'nope' ? reqs[c].filter((r) => r.att === att && r.status === 'approved') : [];
      if (appr.length) dates.push(pick(appr).date);
      dates.push(pick(DATES.concat(['2026/12/01'])));
      (c === 'nope' || !att ? actors.filter(() => chance(0.3)) : actors).forEach((actor) => dates.forEach((date) => cellsMgr.push({ c, actor, att, date })));
    });
  });
  const payActors = (store) => [
    { tag: '管理者', key: 'ADM' }, { tag: '管理者scope含本店', key: 'ADM', scope: [store] },
    { tag: '管理者scope不含', key: 'ADM', scope: PAY_STORES.map((s) => s[0]).filter((s) => s !== store).slice(0, 2) }, { tag: '管理者scope全部', key: 'ADM', scope: '*' },
    { tag: '沒金鑰', key: undefined }, { tag: '亂填金鑰', key: 'WRONG' }, { tag: '店主管金鑰當管理金鑰', key: keys[''].ops }, { tag: '沒金鑰帶scope', key: undefined, scope: [store] },
  ];
  const cellsPay = [];
  PAY_STORES.map((s) => s[0]).concat(['NOPE']).forEach((store) => atts.concat([null]).forEach((att) => payActors(store).forEach((actor) => cellsPay.push({ store, actor, att }))));

  const base = { mgr: [], pay: [] };   // 四種開關前面三種的預期，拿來數「開關真的改變答案」幾格
  combos.forEach((sw, si) => {
    setSw(sw);
    cellsMgr.forEach((x, i) => {
      const body = { action: 'line_hub_attach_get', store: x.c, attach_id: x.att ? x.att.id : '' };
      if (x.actor.key !== undefined) body.mgr_key = x.actor.key;
      if (x.actor.acting !== undefined) body.acting_name = x.actor.acting;
      if (x.actor.id_token) body.id_token = x.actor.id_token;
      if (x.date) body.date = x.date;
      const want = expectMgr(x.c, x.actor, x.att, x.date, sw);
      compare(post(body), want, x.att, { world: w, 入口: 'line_hub_attach_get', 開關: swName(sw), store: x.c, actor: x.actor.tag, file: x.att && x.att.kind, attach: x.att && x.att.id, date: x.date,
        單: x.att && reqs[x.c] ? reqs[x.c].filter((r) => r.att === x.att).map((r) => [r.emp, r.status, r.date]) : [] });
      stats.mgr++; bump(stats.byCombo, swName(sw)); bump(stats.byActor, x.actor.tag);
      if (want.hidden) stats.homeHidden++;
      if (si === 0) base.mgr[i] = want;
      else {
        if (sw.ops === '1' && sw.owner === null && base.mgr[i].ok && !want.ok) stats.flipOps++;
        if (sw.ops === null && sw.owner === '1' && base.mgr[i].ok && !want.ok) { stats.flipOwner++; stats.forgedAllowOff++; }
      }
      if (sw.owner === '1' && x.att && x.att.marked && want.ok) {
        if (want.rows.some((r) => !x.att.set.has(x.c + '|' + norm(r.emp)) && isUploader(x.att, x.c, r.emp))) stats.laterAllow++;
      }
      if (sw.owner === '1' && x.att && x.att.marked && !want.ok && x.c !== 'nope' && reqs[x.c].some((r) => r.att === x.att && !isUploader(x.att, x.c, r.emp))) stats.forgedDeny++;
    });
    cellsPay.forEach((x, i) => {
      const body = { action: 'payroll_attach_get', store: x.store, attach_id: x.att ? x.att.id : '' };
      if (x.actor.key !== undefined) body.admin_key = x.actor.key;
      if (x.actor.scope !== undefined) body.scope = x.actor.scope;
      const want = expectPay(x.store, x.actor, x.att, sw);
      compare(post(body), want, x.att, { world: w, 入口: 'payroll_attach_get', 開關: swName(sw), store: x.store, actor: x.actor.tag, file: x.att && x.att.kind, attach: x.att && x.att.id });
      stats.pay++; bump(stats.byCombo, swName(sw)); bump(stats.byActor, '薪資:' + x.actor.tag);
      if (si === 0) base.pay[i] = want; else if (sw.owner === '1' && base.pay[i].ok && !want.ok) stats.flipOwner++;
    });
  });
}

const t0 = Date.now();
for (let w = 1; w <= NW; w++) runWorld(w);

console.log('\n── 抽樣分布（' + stats.worlds + ' 個世界） ──');
console.log('  附件種類：' + Object.keys(stats.byFile).sort().map((k) => k + '=' + stats.byFile[k]).join(' '));
console.log('  身分（格）：' + Object.keys(stats.byActor).map((k) => k + '=' + stats.byActor[k]).join(' '));
console.log('  開關組合（格）：' + Object.keys(stats.byCombo).map((k) => k + '：' + stats.byCombo[k]).join('｜'));
console.log('\n── 統計 ──');
console.log('種子 ' + SEED + '｜總格 ' + stats.cells + '（主管入口 ' + stats.mgr + '、管理者入口 ' + stats.pay + '、上傳 ' + stats.put + '）｜應給 ' + stats.allow + '、應擋 ' + stats.deny +
  '｜耗時 ' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒');
console.log('開上傳者限制後由給變擋 ' + stats.flipOwner + '｜開只收營運系統後由給變擋 ' + stats.flipOps + '｜名單藏起來 ' + stats.homeHidden + '｜靠後加帳號的 LINE 比對放行 ' + stats.laterAllow + '｜拿別人附件被擋 ' + stats.forgedDeny);
console.log('不符 ' + stats.fail + '（其中不該給卻給了檔 ' + stats.leak + '）');
fails.forEach((x) => console.log('✗ ' + JSON.stringify(x)));

const checks = [
  ['逐格回應照規格矩陣', stats.fail === 0],
  ['沒有任何一格把不該給的檔給出去', stats.leak === 0],
  ['開關四種組合＋log／亂填值都跑到', Object.keys(stats.byCombo).length >= 5],
  ['矩陣有驗到東西：應給 ≥500、應擋 ≥5000', stats.allow >= 500 && stats.deny >= 5000],
  ['開關與名單真的改變過答案（上傳者 ≥20、只收營運 ≥20、名單 ≥20、後加帳號 ≥5）', stats.flipOwner >= 20 && stats.flipOps >= 20 && stats.homeHidden >= 20 && stats.laterAllow >= 5],
];
let nbad = 0;
checks.forEach((c) => { console.log((c[1] ? '✓ ' : '✗ ') + c[0]); if (!c[1]) nbad++; });
console.log('\n' + (nbad ? '❌' : '✅') + ' attach-ddt：' + (checks.length - nbad) + ' 過、' + nbad + ' 失敗（種子 ' + SEED + '）');
process.exit(nbad ? 1 : 0);
