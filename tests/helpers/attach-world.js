// 附件「是誰傳的」收緊（2026-12-22）測試用小世界：把光復 LineHub.gs（或指定的舊版原始碼）載進沙盒，
// Google 服務換成記憶體假貨，所有副作用（建檔、改說明、丟垃圾桶、屬性讀寫、問店家）都記進 log。
// 人名、工號、LINE 帳號、店代碼一律虛構（公開 repo）。不連網路、不讀任何金鑰。
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const R = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
// 舊版基準（這包改動之前的主線）；設 ATTACH_BASE 可換
const BASE = process.env.ATTACH_BASE || '31457a052f6ce58b191053c49ae3fe6126fab1ab';
const gitShow = (f) => execFileSync('git', ['-C', ROOT, 'show', BASE + ':' + f], { encoding: 'utf8', maxBuffer: 64 << 20 });

const STORES = [
  { code: '', name: '測試光復', ss_id: '', api: 'https://example.invalid/gf', lat: 0, lng: 0, radius_m: 20 },
  { code: 'cf', name: '測試央廚', ss_id: 'SS_CF', api: 'https://example.invalid/cf', lat: 0, lng: 0, radius_m: 20 },
  { code: 'hq', name: '測試總部', ss_id: 'SS_HQ', api: 'https://example.invalid/hq', lat: 0, lng: 0, radius_m: 20 },
];
const uidOf = (n) => 'U' + n;   // 假 LINE 帳號
// 預設各店名冊／申請表／主管表；opts.sheets 可整個換掉
function defaultSheets() {
  const mgrs = [
    { name: '測試主管', key: 'MK', active: 'TRUE', allow_acting: 'FALSE' },
    { name: '營運系統', key: 'OPS', active: 'TRUE', allow_acting: 'TRUE' },
  ];
  return {
    SS_GF: { roster: [
      { emp_id: 'G09', name: '測試甲', active: 'TRUE', line_user_id: uidOf('V') },
      { emp_id: 'G03', name: '測試乙', active: 'TRUE', line_user_id: uidOf('X') },
      { emp_id: 'G11', name: '測試丙', active: 'TRUE', line_user_id: '' },
    ], requests: [], managers: mgrs.slice() },
    SS_CF: { roster: [
      { emp_id: 'C17', name: '測試甲', active: 'TRUE', line_user_id: uidOf('V') },
      { emp_id: 'C05', name: '測試乙', active: 'TRUE', line_user_id: uidOf('X') },
    ], requests: [], managers: mgrs.slice() },
    SS_HQ: { roster: [{ emp_id: 'H01', name: '測試丁', active: 'TRUE', line_user_id: uidOf('H') }], requests: [], managers: mgrs.slice() },
  };
}
function world(lhSrc, o) {
  o = o || {};
  const log = [], logger = [], counters = { descReads: 0 }, props = Object.assign({ REQ_ATTACH_FOLDER: 'FOLDER' }, o.props || {});
  const files = {}; let seq = 0;
  const sheets = o.sheets || defaultSheets();
  const mkFile = (id, desc, inFolder) => {
    const f = { id, desc: desc === undefined ? '' : desc, trashed: false, inFolder: inFolder !== false, body: 'x' };
    f.api = {
      getId: () => id,
      getParents: () => { let d = !f.inFolder; return { hasNext: () => !d, next: () => { d = true; return { getId: () => 'FOLDER' }; } }; },
      getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [1, 2] }),
      getDescription: () => { counters.descReads++; if (f.descThrows) throw new Error('boom'); return f.desc; },
      setDescription: (d) => { log.push(['setDescription', id, d]); if (o.setDescThrows || f.setThrows) throw new Error('cannot set'); f.desc = d; },
      setTrashed: (v) => { log.push(['setTrashed', id, v]); if (o.trashThrows) throw new Error('cannot trash'); f.trashed = v; },
    };
    files[id] = f; return f;
  };
  const folder = {
    getId: () => 'NEWFOLDER',    createFile: () => { if (o.createThrows) throw new Error('drive down'); const f = mkFile('NEWFILE' + (++seq) + 'abcdefghij', ''); log.push(['createFile', f.id]); return f.api; },
    getFiles: () => { const ids = Object.keys(files).filter((k) => files[k].inFolder); let i = 0; return { hasNext: () => i < ids.length, next: () => files[ids[i++]].api }; },
  };
  const propApi = {
    getProperty: (k) => { log.push(['getProp', k]); if (o.getPropThrows && o.getPropThrows[k]) throw new Error('props down'); return Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null; },
    setProperty: (k, v) => { log.push(['setProp', k, v]); props[k] = String(v); },
    deleteProperty: (k) => { log.push(['delProp', k]); delete props[k]; },
    getProperties: () => Object.assign({}, props),
  };
  const sb = {
    console, Date, Math, JSON, String, Number, Object, Array, RegExp, Error, isNaN, isFinite, Buffer,
    Logger: { log: (s) => logger.push(String(s)) },
    PropertiesService: { getScriptProperties: () => propApi },
    CacheService: { getScriptCache: () => ({ get: () => null, put: () => {}, removeAll: () => {} }) },
    DriveApp: { getFolderById: () => { if (o.getFolderThrows) throw new Error('drive hiccup'); return folder; }, createFolder: () => { log.push(['createFolder']); return folder; }, getFileById: (id) => { if (!files[id]) throw new Error('no such file'); return files[id].api; } },
    Utilities: {
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')), base64Encode: () => 'AQI=', newBlob: (b, m, n) => ({ b, m, n }),
      formatDate: (d, tz, f) => { const t = new Date(d.getTime() + 8 * 3600000), z = (v) => ('0' + v).slice(-2); const ymd = t.getUTCFullYear() + z(t.getUTCMonth() + 1) + z(t.getUTCDate()); return f === 'yyyyMMdd' ? ymd : ymd + '-' + z(t.getUTCHours()) + z(t.getUTCMinutes()) + z(t.getUTCSeconds()); },
      getUuid: () => 'abcdef12-0000-0000-0000-000000000000',
      computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(String(s), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
      DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' },
    },
    SpreadsheetApp: { openById: (id) => { if (!sheets[id]) throw new Error('no ss'); log.push(['openById', id]); return ssOf(id); } },
    LINE_HUB_STORES_CONFIG: STORES,
  };
  const ssOf = (id) => ({ getId: () => id, getSheetByName: (n) => (sheets[id] && sheets[id][n] ? { __ss: id, name: n, rows: sheets[id][n] } : null) });
  vm.createContext(sb);
  vm.runInContext(lhSrc, sb);
  sb.__w = { log, sheets, o };
  sb.getSS = () => ssOf('SS_GF');
  sb.readSheetAsObjects = (sh) => ({ rows: sh.rows.map((r) => Object.assign({}, r)) });
  sb.findManagerByKey = (rows, key) => { if (!String(key == null ? '' : key).trim()) return undefined; return rows.filter((r) => String(r.key) === String(key) && String(r.active).toLowerCase() === 'true')[0]; };
  sb.lineHubThrottled_ = () => !!o.throttled;
  sb.verifyLineIdToken_ = (t) => (o.tokens || { TOK_V: uidOf('V'), TOK_X: uidOf('X'), TOK_G: uidOf('G11') })[t] || null;
  sb.lineHubCallStore_ = (st, payload) => { log.push(['store', String(st.code), payload.action, payload.mgr_key, payload.date || '']); return o.store ? o.store(st, payload) : null; };
  const call = (fn, a) => JSON.parse(JSON.stringify(vm.runInContext(fn, sb)(a)));
  return { sb, log, logger, counters, props, files, sheets, mkFile, call, put: (b) => call('handleLineHubAttachPut_', b), get: (b) => call('handleLineHubAttachGet_', b),
    run: (src) => vm.runInContext(src, sb), ssOf };
}
const PNG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
module.exports = { world, defaultSheets, STORES, uidOf, R, gitShow, BASE, PNG, vm };
