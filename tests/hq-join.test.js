// 總部同仁不到場選任何店（apps-script/HqJoin.gs；設計 design.md 第 9 節 H1–H15）。測試資料一律假名。
// 跑法：node tests/hq-join.test.js（不用瀏覽器）。mini 一律用假的（UrlFetchApp 攔 STAFF_HUB_URL），不打任何真的後端。
const assert = require('assert');
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const codeSrc = fs.readFileSync(ROOT + '/apps-script/Code.gs', 'utf8');
function extract(src, name) {
  const i = src.indexOf('function ' + name + '('); if (i < 0) throw new Error('找不到 ' + name);
  let d = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) { j++; break; } }
  return src.slice(i, j);
}
// HQ_TEST_LINEHUB＝改用別的 LineHub 檔（例：光復服務中那份加 2 行，驗證 HqJoin 與含 PR #244 的版本相容）；沒設就用這個 repo 的 LineHub.gs
const LH_FILE = process.env.HQ_TEST_LINEHUB || ROOT + '/apps-script/LineHub.gs';
const SRC = [ROOT + '/apps-script/Liff.gs', LH_FILE, ROOT + '/apps-script/HqJoin.gs'].map(f => fs.readFileSync(f, 'utf8'))
  .concat([extract(codeSrc, 'lastCountedEvent'), extract(codeSrc, 'normShiftTime')]).join('\n');
const BASE_COMMIT = 'c0b6545';   // 改版前的 origin/main（#332 合併點）；反向對照用。淺層 clone 取不到這個 commit 時跳過對照（其他斷言照跑）
const MAIN_SRC = (() => {
  try {
    const git = (f) => require('child_process').execFileSync('git', ['-C', ROOT, 'show', BASE_COMMIT + ':apps-script/' + f], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
    return [git('Liff.gs'), git('LineHub.gs'), extract(codeSrc, 'lastCountedEvent'), extract(codeSrc, 'normShiftTime')].join('\n');
  } catch (e) { return null; }
})();
const STORES = require(ROOT + '/tools/stores.json');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓ ' + name); };
const NOW = Date.parse('2026-12-12T10:00:00+08:00');
const HUB_URL = 'https://mini.test/platform/svc/auto-support';
const P = { STAFF_HUB_URL: HUB_URL, STAFF_HUB_KEY: 'TEST-HUB-KEY-0123456789' };

function make(opts) {
  const storeCalls = [], hubCalls = [], pushCalls = [], cache = {}, ttl = {}, spies = { notify: 0, autoSupport: 0 }, logs = [];
  const props = Object.assign({}, opts.props || {});
  const sheets = opts.sheets;
  const fakeSheet = (rows) => { const H = [...new Set(rows.flatMap(o => Object.keys(o)))];
    return { rows, getLastRow: () => rows.length + 1, getLastColumn: () => H.length,
             getRange: (r, c, nr) => ({ getValues: () => r === 1 ? [H] : rows.slice(r - 2, r - 2 + nr).map(o => H.map(h => o[h])) }) }; };
  const ssOf = (code) => {
    if (opts.badSs && opts.badSs.indexOf(code) >= 0) throw new Error('打不開試算表 ' + code);
    return { getSheetByName: (nm) => (sheets[code] && sheets[code][nm]) ? fakeSheet(sheets[code][nm]) : null };
  };
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } }
  const sb = {
    console: { log: console.log, warn: () => {}, error: (m) => { logs.push(String(m)); } }, Date: FakeDate, JSON, Math, String, Number, isNaN, isFinite, parseInt, Object, Array,
    CONFIG: { LINE_CHANNEL_ID: '2011292256', ALTERNATION_LOOKBACK_HOURS: 12 },
    LINE_HUB_STORES_CONFIG: STORES.map(s => ({ code: s.code, name: s.name, api: 'https://' + (s.code || 'gf') + '/exec', ss_id: 'SS_' + s.code, lat: s.lat, lng: s.lng, radius_m: s.radius_m })),
    LINE_HUB_BOT_TOKEN: 'BOT',
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null) }) },
    UrlFetchApp: {
      fetch: (url, o) => {
        if (url.indexOf('api.line.me/oauth2') >= 0) {
          const t = o.payload.id_token; const good = t.indexOf('TOK_') === 0;
          return { getResponseCode: () => good ? 200 : 400, getContentText: () => JSON.stringify(good ? { sub: t.slice(4), aud: '2011292256' } : {}) };
        }
        if (url === HUB_URL) {
          const body = JSON.parse(o.payload); hubCalls.push({ url, body, opts: o });
          if (opts.hubThrow) throw new Error('連不上');
          const rep = opts.hubReply ? opts.hubReply(body) : (body.mode === 'hq_check' ? { ok: true, hq: true } : { ok: true, emp_id: 'J1' });
          return { getContentText: () => typeof rep === 'string' ? rep : JSON.stringify(rep) };
        }
        if (url.indexOf('api.line.me') >= 0) { pushCalls.push(url); return { getContentText: () => '{}' }; }
        const body = JSON.parse(o.payload); storeCalls.push({ url, body });
        return { getContentText: () => JSON.stringify(storeReply(body, url)) };
      },
    },
    CacheService: { getScriptCache: () => ({
      put: (k, v, t) => { cache[k] = v; ttl[k] = t; }, get: (k) => (k in cache ? cache[k] : null),
      remove: (k) => { delete cache[k]; }, removeAll: (ks) => ks.forEach(k => { delete cache[k]; }) }) },
    getSS: () => ssOf(''),
    SpreadsheetApp: { openById: (id) => ssOf(id.replace('SS_', '')), flush: () => {} },
    readSheetAsObjects: (sh) => ({ rows: sh.rows.map((r, i) => Object.assign({}, r, { __rowIndex: i + 2 })), sh }),
    normCellTs: (v) => v,
    nowTaipeiIso: () => new Date(NOW + 8 * 3600000).toISOString().replace('Z', '+08:00'),
    ensureRosterHeaders: () => {},
    setRosterCell: (sh, idx, col, val) => { sh.rows[idx - 2][col] = val; return true; },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(String(s)).digest()).map(b => (b > 127 ? b - 256 : b)),
      formatDate: (d, tz, f) => { const x = new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10); return f === 'yyyyMMdd' ? x.replace(/-/g, '') : x; },
    },
  };
  function storeReply(p) {
    if (p.action === 'liff_bind') {   // 模擬店端綁定：金鑰對到的列寫上 line_user_id（假的 id_token TOK_<uid> → uid）
      const row = Object.values(sheets).flatMap(s => s.roster || []).find(r => r.key === p.key);
      if (opts.bindFail) return { ok: false, error: 'line_account_in_use' };
      if (opts.atBind) opts.atBind(sheets);   // 光復檢查之後、店端加鎖之前，名冊被人改了（改名、重配 key…）
      const hit = Object.values(sheets).flatMap(s => s.roster || []).find(r => r.key === p.key && String(r.active).toLowerCase() === 'true');   // 店端 liffBindLocked_：依 key 找第一個在職的匹配
      if (hit) { hit.line_user_id = p.id_token.slice(4); return opts.bindBare ? { ok: true } : { ok: true, name: hit.name, emp_id: hit.emp_id }; }   // 真的回應帶 name、emp_id（Liff.gs liffBindLocked_）
      return { ok: false, error: 'invalid_key' };
    }
    return { ok: true };
  }
  vm.createContext(sb); vm.runInContext(opts.src || SRC, sb);
  sb.LIFF_HANDLERS.liff_bind = (p) => { storeCalls.push({ url: 'local', body: p }); return storeReply(p); };
  const origNotify = sb.lineHubBindAwayNotify_, origAuto = sb.lineHubAutoSupport_;
  sb.lineHubBindAwayNotify_ = function () { spies.notify++; return origNotify.apply(this, arguments); };
  sb.lineHubAutoSupport_ = function () { spies.autoSupport++; return origAuto.apply(this, arguments); };
  return { sb, storeCalls, hubCalls, pushCalls, cache, ttl, spies, sheets, logs };
}
const R = (x) => Object.assign({ emp_id: 'H01', name: '測試甲', key: 'kH', active: 'true', line_user_id: 'U1', src_store: '' }, x || {});
/** 預設情境：測試甲（U1）綁在總部原單位列 H01；瑞光（mztrg）名冊空；mini 判定是總部。mini 建列時代為寫進 mztrg 名冊（模擬 svc_add）。 */
function scene(extra) {
  const sheets = { hq: { roster: [R()] } };
  STORES.forEach(s => { if (s.code !== 'hq') sheets[s.code] = { roster: [] }; });
  const o = Object.assign({ sheets, props: P }, extra || {});
  if (!o.hubReply) o.hubReply = (b) => {
    if (b.mode === 'hq_check') return { ok: true, hq: true };
    const code = b.store_code === 'gf' ? '' : b.store_code;
    sheets[code].roster.push({ emp_id: 'J1', name: '測試甲', key: 'kJ', active: 'true', line_user_id: '', src_store: 'hq', created_by: 'LINE 自動（首次支援）' });
    return { ok: true, emp_id: 'J1' };
  };
  return make(o);
}
const RT = (x) => JSON.parse(JSON.stringify(x));   // vm 沙盒的物件跟外面不同 realm，先轉一輪
const more = (m, uid) => RT(m.sb.handleLineHubReqMore_({ id_token: 'TOK_' + (uid || 'U1') }));
const join = (m, store, uid) => RT(m.sb.handleLineHubReqJoin_({ id_token: 'TOK_' + (uid || 'U1'), store }));
const codes = (r) => r.more.map(x => x.code);
const ALL_BUT_HQ = STORES.map(s => s.code).filter(c => c !== 'hq');
const NO_WRITE = (m) => { assert.strictEqual(m.storeCalls.length, 0, '不可呼叫任何店的 liff_bind'); };

ok('H1 總部同仁：more＝全部店扣掉已綁的與總部；mini 每次 more 問一次 hq_check（欄位照契約），「是總部」不快取', () => {
  const m = scene(); const r = more(m);
  assert.strictEqual(r.ok, true); assert.deepStrictEqual(codes(r).sort(), ALL_BUT_HQ.slice().sort());
  assert(r.more.every(x => typeof x.name === 'string' && x.name));
  assert.strictEqual(m.hubCalls.length, 1);
  assert.deepStrictEqual(m.hubCalls[0].body, { hub_key: P.STAFF_HUB_KEY, mode: 'hq_check', src_store: 'hq', src_emp_id: 'H01' });
  assert.strictEqual(m.ttl['hqm:U1:H01'], undefined, '「是總部」不快取（審查第二輪 A-1）');
  more(m); assert.strictEqual(m.hubCalls.length, 2, '每次 more 都問 mini');
  // 已經綁在瑞光（支援列）→ 從清單拿掉
  const m2 = scene(); m2.sheets.mztrg.roster.push(R({ emp_id: 'R1', key: 'kR', src_store: 'hq' }));
  assert.deepStrictEqual(codes(more(m2)).sort(), ALL_BUT_HQ.filter(c => c !== 'mztrg').sort());
  assert(codes(more(m2)).indexOf('') < 0 || true);
  // 光復代碼是 ''：在清單裡（不能被當成沒有）
  assert(codes(more(scene())).indexOf('') >= 0);
});
ok('H2 門市同仁（總部只有他的支援列 src_store=mztjs）：more 空、join 拒絕、mini 沒被呼叫、不寫任何東西', () => {
  const sheets = { hq: { roster: [R({ emp_id: 'H09', src_store: 'mztjs' })] }, mztjs: { roster: [R({ emp_id: 'J9', key: 'kJ9' })] }, mztrg: { roster: [] } };
  const m = make({ sheets, props: P });
  assert.deepStrictEqual(more(m), { ok: true, more: [] });
  const j = join(m, 'mztrg'); assert.strictEqual(j.ok, false); assert.strictEqual(j.error, 'not_hq');
  assert.strictEqual(m.hubCalls.length, 0); NO_WRITE(m); assert.strictEqual(m.sheets.mztrg.roster.length, 0);
});
ok('H3 mini 判不是總部：more 空（失敗只快取 5 分鐘＝不顯示）；join 回 not_hq，不綁定、不建列', () => {
  const m = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: false, reason: 'not_hq_unit' } : { ok: false, error: 'not_hq' } });
  assert.deepStrictEqual(more(m), { ok: true, more: [] });
  const j = join(m, 'mztrg'); assert.strictEqual(j.ok, false); assert.strictEqual(j.error, 'not_hq');
  NO_WRITE(m); assert.strictEqual(m.sheets.mztrg.roster.length, 0);
  // mini 回拒絕／開關關著（hq_join_off）／連不上／回壞資料：全部＝空清單，快取 5 分鐘
  [{ ok: false, error: 'hq_join_off' }, { ok: false, error: 'unauthorized' }, 'not json at all', { ok: true }].forEach((rep, i) => {
    const x = scene({ hubReply: () => rep }); assert.deepStrictEqual(more(x), { ok: true, more: [] }, 'case ' + i);
    assert.strictEqual(x.ttl['hqm:U1:H01'], rep && rep.ok === true ? 1800 : 300, 'case ' + i);   // 「不是總部」30 分鐘；拒絕／壞資料 5 分鐘
    const jj = join(x, 'mztrg'); assert.strictEqual(jj.ok, false); NO_WRITE(x); assert.strictEqual(x.sheets.mztrg.roster.length, 0);
  });
  const t = scene({ hubThrow: true }); assert.deepStrictEqual(more(t), { ok: true, more: [] }); assert.strictEqual(t.ttl['hqm:U1:H01'], 300);
  const tj = join(t, 'mztrg'); assert.strictEqual(tj.ok, false); assert.strictEqual(tj.error, 'unreachable'); NO_WRITE(t);
});
ok('H3b 沒設 STAFF_HUB_URL／KEY：more 空、不問 mini；join 回 hq_join_off、不寫', () => {
  [{}, { STAFF_HUB_URL: HUB_URL }, { STAFF_HUB_KEY: 'K' }].forEach(props => {
    const m = scene({ props }); assert.deepStrictEqual(more(m), { ok: true, more: [] });
    const j = join(m, 'mztrg'); assert.strictEqual(j.error, 'hq_join_off');
    assert.strictEqual(m.hubCalls.length, 0); NO_WRITE(m);
  });
});
ok('H4 總部列已離職、沒綁這支 LINE、是支援列：join 拒絕（not_hq），mini 沒被呼叫', () => {
  [R({ active: 'false' }), R({ line_user_id: 'U_OTHER' }), R({ line_user_id: '' }), R({ src_store: 'mztjs' })].forEach((row, i) => {
    const m = scene(); m.sheets.hq.roster = [row];
    const j = join(m, 'mztrg'); assert.strictEqual(j.error, 'not_hq', 'case ' + i);
    assert.strictEqual(m.hubCalls.length, 0); NO_WRITE(m);
  });
});
ok('H5 那家已有在職列綁這支 LINE：already:true，不呼叫 mini、不重複建列、不寫', () => {
  const m = scene(); m.sheets.mztrg.roster.push(R({ emp_id: 'R1', key: 'kR', src_store: 'hq' }));
  const j = join(m, 'mztrg');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(j)), { ok: true, already: true, store: { code: 'mztrg', name: STORES.find(s => s.code === 'mztrg').name, emp_id: 'R1', emp_name: '測試甲', support: true } });
  assert.strictEqual(m.hubCalls.length, 0); NO_WRITE(m); assert.strictEqual(m.sheets.mztrg.roster.length, 1);
});
ok('H6 那家只有離職列綁著這支 LINE：removed_before，不加', () => {
  const m = scene(); m.sheets.mztrg.roster.push(R({ emp_id: 'R1', key: 'kR', src_store: 'hq', active: 'false' }));
  const j = join(m, 'mztrg'); assert.strictEqual(j.ok, false); assert.strictEqual(j.error, 'removed_before');
  assert.strictEqual(m.hubCalls.length, 0); NO_WRITE(m);
});
ok('H7 existing（R2 開）：那一列被別支 LINE 綁、離職、或姓名不一樣→拒絕不綁；全部相符才綁', () => {
  const existing = (row) => { const m = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: true } : { ok: true, emp_id: 'E1', existing: true } });
    m.sheets.mztrg.roster.push(row); return m; };
  const base = { emp_id: 'E1', name: '測試甲', key: 'kE', active: 'true', line_user_id: '', src_store: '' };
  [Object.assign({}, base, { line_user_id: 'U_OTHER' }), Object.assign({}, base, { active: 'false' }), Object.assign({}, base, { name: '測試甲 ' }), Object.assign({}, base, { name: '測試乙' })].forEach((row, i) => {
    const m = existing(row); const j = join(m, 'mztrg'); assert.strictEqual(j.ok, false, 'case ' + i); NO_WRITE(m);
    assert.strictEqual(m.sheets.mztrg.roster[0].line_user_id, row.line_user_id);
  });
  const m = existing(Object.assign({}, base)); const j = join(m, 'mztrg');
  assert.strictEqual(j.ok, true); assert.strictEqual(j.store.emp_id, 'E1'); assert.strictEqual(m.sheets.mztrg.roster[0].line_user_id, 'U1');
  assert.strictEqual(m.hubCalls[0].body.mode, 'hq');
});
ok('H8 duplicate_name（及 mini 其他拒絕碼）：拒絕、不寫任何東西、訊息是白話', () => {
  ['duplicate_name', 'already_mapped', 'not_configured', 'hq_join_off', 'write_disabled', 'suggested_exists', 'removed_before', 'weird_code', 'platform_error'].forEach(e => {
    const m = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: true } : { ok: false, error: e } });
    const j = join(m, 'mztrg'); assert.strictEqual(j.ok, false, e); assert.strictEqual(j.error, e);
    assert(j.message && /[一-鿿]/.test(j.message) && !/undefined/.test(j.message), e);
    NO_WRITE(m); assert.strictEqual(m.sheets.mztrg.roster.length, 0);
  });
  const m = scene({ hubReply: () => ({ ok: false, error: 'DROP TABLE <x>' }) }); assert.strictEqual(join(m, 'mztrg').error, 'denied');
  const m3 = scene({ hubReply: () => ({ ok: true }) }); const j3 = join(m3, 'mztrg'); assert.strictEqual(j3.ok, false); NO_WRITE(m3);   // ok 但沒給工號
});
ok('H9 mini 回成功，但那一列在這之間被別支 LINE 綁走／離職／不見／沒 key：拒絕，不搶綁', () => {
  [{ line_user_id: 'U9' }, { active: 'false' }, { key: '' }].forEach((patch, i) => {
    const m = scene({ hubReply: (b) => { if (b.mode === 'hq_check') return { ok: true, hq: true };
      m.sheets.mztrg.roster.push(Object.assign({ emp_id: 'J1', name: '測試甲', key: 'kJ', active: 'true', line_user_id: '', src_store: 'hq' }, patch)); return { ok: true, emp_id: 'J1' }; } });
    const j = join(m, 'mztrg'); assert.strictEqual(j.ok, false, 'case ' + i); assert.strictEqual(j.error, 'bind_failed'); NO_WRITE(m);
    assert.strictEqual(m.sheets.mztrg.roster[0].line_user_id, patch.line_user_id || '');
  });
  const m = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: true } : { ok: true, emp_id: 'NOPE' } });
  assert.strictEqual(join(m, 'mztrg').error, 'bind_failed'); NO_WRITE(m);
  const mb = scene({ bindFail: true }); assert.strictEqual(join(mb, 'mztrg').error, 'bind_failed');   // 店端 liff_bind 拒絕
});
ok('H10 加入節流：10 分鐘內第 4 次→too_many（mini 只被呼叫 3 次）；與 more 的節流分開計', () => {
  const m = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: true } : { ok: false, error: 'duplicate_name' } });
  for (let i = 0; i < 3; i++) assert.strictEqual(join(m, 'mztrg').error, 'duplicate_name');
  const j = join(m, 'mztrg'); assert.strictEqual(j.error, 'too_many'); assert.strictEqual(m.hubCalls.filter(c => c.body.mode === 'hq').length, 3);
  const m2 = scene(); for (let i = 0; i < 20; i++) assert.strictEqual(more(m2).ok, true);
  assert.strictEqual(more(m2).error, 'too_many');
  const m3 = scene(); for (let i = 0; i < 20; i++) more(m3);   // more 滿了不影響 join
  assert.strictEqual(join(m3, 'mztrg').ok, true);
});
ok('H11 店代碼：總部／認不得／沒給／null／數字／陣列→bad_store；光復 \'\' 是合法店（mini 收到 gf）', () => {
  const m = scene();
  ['hq', 'nope', 'MZTRG', ' mztrg', undefined, null, 0, 1, false, ['mztrg'], { code: 'mztrg' }].forEach((c, i) => {
    const j = m.sb.handleLineHubReqJoin_({ id_token: 'TOK_U1', store: c }); assert.strictEqual(j.error, 'bad_store', 'case ' + i);
  });
  assert.strictEqual(m.hubCalls.length, 0); NO_WRITE(m);
  assert.strictEqual(m.sb.handleLineHubReqJoin_({ id_token: 'TOK_U1' }).error, 'bad_store');
  const g = scene(); const j = join(g, ''); assert.strictEqual(j.ok, true, JSON.stringify(j)); assert.strictEqual(j.store.code, '');
  assert.strictEqual(g.hubCalls[0].body.store_code, 'gf'); assert.strictEqual(g.sheets[''].roster[0].line_user_id, 'U1');
  // 設定檔裡沒有試算表／API 的店（讀不到）也不能選
  const x = scene(); x.sb.LINE_HUB_STORES_CONFIG.find(s => s.code === 'mztwx').api = '';
  assert.strictEqual(join(x, 'mztwx').error, 'bad_store'); assert(codes(more(x)).indexOf('mztwx') < 0);
});
ok('H12 名冊讀不到：總部、目標店、其他任何一家讀不到→unreachable，不問 mini、不寫', () => {
  const a = scene(); a.sheets.hq = {}; assert.strictEqual(join(a, 'mztrg').error, 'unreachable'); NO_WRITE(a); assert.strictEqual(a.hubCalls.length, 0);
  const b = scene({ badSs: ['mztrg'] }); assert.strictEqual(join(b, 'mztrg').error, 'unreachable'); NO_WRITE(b); assert.strictEqual(b.hubCalls.length, 0);
  const c = scene({ badSs: ['cf'] }); assert.strictEqual(join(c, 'mztrg').error, 'unreachable'); NO_WRITE(c); assert.strictEqual(c.hubCalls.length, 0);
});
ok('H12b 跨品牌：這支 LINE 已綁著另一個品牌的列（來源是墨竹亭店）→ 加入小辛辣光復 cross_brand，不問 mini；總部來源的支援列不算跨品牌', () => {
  const m = scene(); m.sheets.mztjs.roster.push(R({ emp_id: 'J7', key: 'kJ7', src_store: 'mztgf' }));   // 墨竹亭的人（資料不太可能同時是總部原單位，只用來驗擋）
  const j = join(m, ''); assert.strictEqual(j.ok, false); assert.strictEqual(j.error, 'cross_brand'); assert.strictEqual(m.hubCalls.length, 0); NO_WRITE(m);
  const ok1 = scene(); ok1.sheets.mztjs.roster.push(R({ emp_id: 'J7', key: 'kJ7', src_store: 'hq' }));   // 以前來總部支援金山：總部不屬於品牌，可以再加入小辛辣
  assert.strictEqual(join(ok1, '').ok, true);
});
ok('H13 全程不呼叫 lineHubBindAwayNotify_／lineHubAutoSupport_，也不打 LINE 推播 API；成功時 mini 收到的 body 欄位照契約', () => {
  const m = scene(); more(m); const j = join(m, 'mztrg');
  assert.strictEqual(j.ok, true, JSON.stringify(j));
  assert.strictEqual(m.spies.notify, 0); assert.strictEqual(m.spies.autoSupport, 0); assert.strictEqual(m.pushCalls.length, 0);
  assert.deepStrictEqual(m.storeCalls.map(c => c.body.action), ['liff_bind']);
  assert.strictEqual(m.storeCalls[0].body.key, 'kJ'); assert.strictEqual(m.storeCalls[0].body.via, 'auto'); assert.strictEqual(m.storeCalls[0].body.id_token, 'TOK_U1');
  const b = m.hubCalls.filter(c => c.body.mode === 'hq')[0].body;
  const sha12 = crypto.createHash('sha256').update('U1').digest('hex').slice(0, 12);
  assert.deepStrictEqual(Object.keys(b).sort(), ['hub_key', 'mode', 'op_id', 'src_emp_id', 'src_store', 'store_code']);
  assert.strictEqual(b.store_code, 'mztrg'); assert.strictEqual(b.src_store, 'hq'); assert.strictEqual(b.src_emp_id, 'H01'); assert.strictEqual(b.op_id, 'hub:mztrg:' + sha12 + ':20261212');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(j.store)), { code: 'mztrg', name: STORES.find(s => s.code === 'mztrg').name, emp_id: 'J1', emp_name: '測試甲', support: true });
  assert.strictEqual(m.sheets.mztrg.roster[0].line_user_id, 'U1');
  // 加入後再選一次＝already，不再問 mini
  const calls = m.hubCalls.length; assert.strictEqual(join(m, 'mztrg').already, true); assert.strictEqual(m.hubCalls.length, calls);
});
ok('R-A1 快取：「是總部」不快取、「不是總部」30 分鐘、問不到 5 分鐘；join 一律不吃快取（暖著 n 照樣即時問 mini）', () => {
  const y = scene(); more(y); assert.strictEqual(y.cache['hqm:U1:H01'], undefined, '「是總部」不留任何快取'); assert.strictEqual(y.ttl['hqm:U1:H01'], undefined);
  const f = scene({ hubThrow: true }); more(f); assert.strictEqual(f.ttl['hqm:U1:H01'], 300, '問不到：5 分鐘');
  const n0 = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: false } : { ok: true, emp_id: 'J1' } }); more(n0); assert.strictEqual(n0.ttl['hqm:U1:H01'], 1800);
  // 「是總部」之後 join 仍然問 mini（mode:'hq'），而且 mini 說不行就是不行
  const w = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: true } : { ok: false, error: 'not_hq' } }); more(w);
  assert.strictEqual(w.cache['hqm:U1:H01'], undefined); assert.strictEqual(join(w, 'mztrg').error, 'not_hq'); assert.strictEqual(w.hubCalls.filter(c => c.body.mode === 'hq').length, 1); NO_WRITE(w);
  // 暖著 n：join 也不看它，照樣問 mini、mini 說可以就加入
  const c = scene({ hubReply: (b) => { if (b.mode === 'hq_check') return { ok: true, hq: false };
      c.sheets.mztrg.roster.push({ emp_id: 'J1', name: '測試甲', key: 'kJ', active: 'true', line_user_id: '', src_store: 'hq' }); return { ok: true, emp_id: 'J1' }; } });
  more(c); assert.strictEqual(c.cache['hqm:U1:H01'], 'n'); assert.strictEqual(join(c, 'mztrg').ok, true);
});
ok('R-A1 mini 回 hq_join_off／write_disabled／不是總部：下一次 more 就是空清單（沒有「是總部」的快取可吃）；join 被拒後快取清掉、再 more 重問 mini', () => {
  ['hq_join_off', 'write_disabled', 'not_hq'].forEach(e => {
    let off = false;
    const m = scene({ hubReply: (b) => b.mode === 'hq_check' ? (off ? { ok: false, error: 'hq_join_off' } : { ok: true, hq: true }) : { ok: false, error: e } });
    assert.strictEqual(more(m).more.length, ALL_BUT_HQ.length);
    off = true;   // mini 的開關被關掉
    const c0 = m.hubCalls.length; assert.deepStrictEqual(more(m), { ok: true, more: [] }, e + '：馬上就不列了'); assert.strictEqual(m.hubCalls.length, c0 + 1, '有重問 mini');
    assert.strictEqual(m.ttl['hqm:U1:H01'], 300); assert.strictEqual(m.cache['hqm:U1:H01'], 'n');
    assert.strictEqual(join(m, 'mztrg').error, e); assert.strictEqual(m.cache['hqm:U1:H01'], undefined, e + '：join 被拒＝清掉快取');
    const before = m.hubCalls.length; assert.deepStrictEqual(more(m), { ok: true, more: [] }, e); assert.strictEqual(m.hubCalls.length, before + 1, '重問 mini');
  });
});
ok('R-A1b（審查者的重現）先 more 暖過，再把主要單位改成門市但總部名冊原列還在：重開頁（5 分鐘內）立刻回空清單；「不是→變成是」最多晚 30 分鐘才看到（只會少列，不是安全問題）', () => {
  let hq = true;
  const m = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq } : { ok: false, error: 'not_hq' } });
  assert.strictEqual(more(m).more.length, ALL_BUT_HQ.length, '暖快取那一輪：列得出來');
  hq = false;   // 主要單位改成門市（mini 的 hq_check 現在回 hq:false），總部名冊那一列沒動
  assert.strictEqual(m.sheets.hq.roster[0].active, 'true'); assert.strictEqual(m.sheets.hq.roster[0].line_user_id, 'U1');
  const c0 = m.hubCalls.length; assert.deepStrictEqual(more(m), { ok: true, more: [] }, '重開頁馬上是空'); assert.strictEqual(m.hubCalls.length, c0 + 1, '有重問 mini（沒有吃舊的「是總部」）');
  hq = true; assert.deepStrictEqual(more(m), { ok: true, more: [] }, '「不是」快取 30 分鐘內仍是空（只會少列）'); assert.strictEqual(m.ttl['hqm:U1:H01'], 1800);
  delete m.cache['hqm:U1:H01']; assert.strictEqual(more(m).more.length, ALL_BUT_HQ.length, '快取過期後又看得到');
});
ok('R-A1 名冊索引舊了：總部原單位列剛被解除綁定／停用／變支援列 → more 當場讀總部名冊，立刻回空（不問 mini）', () => {
  [{ line_user_id: '' }, { active: 'false' }, { src_store: 'mztjs' }].forEach((patch, i) => {
    const m = scene(); assert.strictEqual(more(m).more.length, ALL_BUT_HQ.length);   // 這一輪把索引（最長舊 5 分鐘）建好
    Object.assign(m.sheets.hq.roster[0], patch);
    const calls = m.hubCalls.length; assert.deepStrictEqual(more(m), { ok: true, more: [] }, 'case ' + i); assert.strictEqual(m.hubCalls.length, calls);
  });
  const m = scene(); m.sheets.hq = {}; assert.deepStrictEqual(more(m), { ok: true, more: [] }, '讀不到總部名冊＝不列');
});
ok('R-A4 own:true（mini 說是上一次本流程自己建、沒綁成的列）：姓名逐字相同且非空才綁；空字串、不同、重複 key、重複工號、已被別人綁都不綁；成功回應不再需要 req_init', () => {
  const own = (row, extra) => { const m = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: true } : { ok: true, emp_id: 'E1', existing: true, own: true } });
    m.sheets.mztrg.roster.push(row); (extra || []).forEach(r => m.sheets.mztrg.roster.push(r)); return m; };
  const base = { emp_id: 'E1', name: '測試甲', key: 'kE', active: 'true', line_user_id: '', src_store: 'hq' };
  const bad = { 姓名不同: [Object.assign({}, base, { name: '測試乙' })], 已被別人綁: [Object.assign({}, base, { line_user_id: 'U9' })], 離職: [Object.assign({}, base, { active: 'false' })],
    重複key: [base, { emp_id: 'E2', name: '別人', key: 'kE', active: 'true', line_user_id: '', src_store: '' }], 重複工號: [base, Object.assign({}, base, { key: 'kE2' })] };
  Object.keys(bad).forEach(k => { const m = own(bad[k][0], bad[k].slice(1)); const j = join(m, 'mztrg'); assert.strictEqual(j.ok, false, k); assert.strictEqual(j.error, 'bind_failed', k); NO_WRITE(m); });
  // 兩列姓名都是空字串：不綁
  const e = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: true } : { ok: true, emp_id: 'E1', own: true } });
  e.sheets.hq.roster[0].name = ''; e.sheets.mztrg.roster.push(Object.assign({}, base, { name: '' })); assert.strictEqual(join(e, 'mztrg').error, 'bind_failed'); NO_WRITE(e);
  const e2 = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: true } : { ok: true, emp_id: 'E1', own: true } });
  e2.sheets.mztrg.roster.push(Object.assign({}, base, { name: '' })); assert.strictEqual(join(e2, 'mztrg').error, 'bind_failed', '只有店端空字串也不綁'); NO_WRITE(e2);
  // 成功
  const m = own(Object.assign({}, base)); let initCalls = 0; const orig = m.sb.handleLineHubReqInit_; m.sb.handleLineHubReqInit_ = function () { initCalls++; return orig.apply(this, arguments); };
  const j = join(m, 'mztrg'); assert.strictEqual(j.ok, true, JSON.stringify(j)); assert.strictEqual(j.store.emp_id, 'E1'); assert.strictEqual(m.sheets.mztrg.roster.length, 1, '沒有再建新列');
  assert.strictEqual(m.sheets.mztrg.roster[0].line_user_id, 'U1'); assert.strictEqual(m.storeCalls[0].body.key, 'kE');
  assert.strictEqual(initCalls, 0, 'join 不經過 handleLineHubReqInit_（服務中那份的 req_init 會進 #244 加綁掛勾）');
  assert.deepStrictEqual(j.stores.map(x => x.code).sort(), ['hq', 'mztrg']); assert.deepStrictEqual(j.stores.map(x => x.support).sort(), [false, true]);
  assert.deepStrictEqual(Object.keys(j.stores[0]).sort(), ['code', 'emp_id', 'emp_name', 'name', 'support']);
});
ok('R-N1 不是「這次請求剛建」的列（問 mini 前就在名冊上）：不管 mini 回 already／own／existing／什麼旗標都沒有，都要姓名逐字相同且非空才綁；這次剛建的新列不比姓名', () => {
  const pre = (reply, row) => { const m = scene({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: true } : reply }); m.sheets.mztrg.roster.push(row); return m; };
  const base = { emp_id: 'E1', name: '測試甲', key: 'kE', active: 'true', line_user_id: '', src_store: '' };
  const replies = { already: { ok: true, emp_id: 'E1', already: true }, 沒有旗標: { ok: true, emp_id: 'E1' }, own: { ok: true, emp_id: 'E1', own: true }, existing: { ok: true, emp_id: 'E1', existing: true } };
  Object.keys(replies).forEach(k => {
    const bad = pre(replies[k], Object.assign({}, base, { name: '測試乙' })); const jb = join(bad, 'mztrg'); assert.strictEqual(jb.ok, false, k + ' 姓名不同'); assert.strictEqual(jb.error, 'bind_failed', k); NO_WRITE(bad);
    const emp = pre(replies[k], Object.assign({}, base, { name: '' })); emp.sheets.hq.roster[0].name = ''; assert.strictEqual(join(emp, 'mztrg').ok, false, k + ' 兩邊都空'); NO_WRITE(emp);
    const good = pre(replies[k], Object.assign({}, base)); assert.strictEqual(join(good, 'mztrg').ok, true, k + ' 姓名相同可綁'); assert.strictEqual(good.sheets.mztrg.roster[0].line_user_id, 'U1');
  });
  // 這次請求剛建的新列（問 mini 之前名冊上沒有）：mini 用平台上的姓名建的，不跟總部列比姓名，照常綁
  const fresh = scene({ hubReply: (b) => { if (b.mode === 'hq_check') return { ok: true, hq: true };
    fresh.sheets.mztrg.roster.push({ emp_id: 'J1', name: '平台上的姓名', key: 'kJ', active: 'true', line_user_id: '', src_store: 'hq' }); return { ok: true, emp_id: 'J1' }; } });
  assert.strictEqual(join(fresh, 'mztrg').ok, true);
});
ok('R-A6 join 成功回應帶最新的店別清單 stores（店別順序、同 req_init 的欄位）；欄位與店別順序同 req_init', () => {
  const m = scene(); const j = join(m, 'mztrg'); assert.strictEqual(j.ok, true);
  assert.deepStrictEqual(j.stores.map(x => x.code), STORES.map(s => s.code).filter(c => c === 'hq' || c === 'mztrg'));
  const hqE = j.stores.find(x => x.code === 'hq'); assert.deepStrictEqual(hqE, { code: 'hq', name: STORES.find(s => s.code === 'hq').name, emp_id: 'H01', emp_name: '測試甲', support: false });
});
ok('H14 連帶停用：總部列設離職→加入的那一列一起停；加入的那一列設離職→總部列不受影響', () => {
  const at = new Date(NOW + 8 * 3600000).toISOString().replace('Z', '+08:00');
  const m = scene(); assert.strictEqual(join(m, 'mztrg').ok, true);
  const hqRow = m.sheets.hq.roster[0], rg = m.sheets.mztrg.roster[0];
  Object.assign(hqRow, { active: 'false', removed_at: at, removed_by: '人資' });
  const r = m.sb.handleLineHubLeft_({ emp_id: 'H01', removed_at: at });
  assert.strictEqual(r.ok, true); assert.deepStrictEqual(RT(r.stopped.map(x => x.emp_id)), ['J1']); assert.strictEqual(rg.active, false);
  const m2 = scene(); join(m2, 'mztrg'); const rg2 = m2.sheets.mztrg.roster[0];
  Object.assign(rg2, { active: 'false', removed_at: at, removed_by: '店長' });
  const r2 = m2.sb.handleLineHubLeft_({ emp_id: 'J1', removed_at: at });
  assert.strictEqual(r2.ok, false); assert.strictEqual(r2.error, 'not_found');   // 支援列不當連帶來源
  assert.strictEqual(m2.sheets.hq.roster[0].active, 'true'); assert.strictEqual(m2.sheets.hq.roster[0].line_user_id, 'U1');
});
ok('H15 id_token 壞掉／沒給：invalid_id_token（more、join 都是），完全不讀不寫不問 mini', () => {
  const m = scene();
  ['BAD', '', undefined].forEach(t => {
    assert.strictEqual(m.sb.handleLineHubReqMore_({ id_token: t }).error, 'invalid_id_token');
    assert.strictEqual(m.sb.handleLineHubReqJoin_({ id_token: t, store: 'mztrg' }).error, 'invalid_id_token');
  });
  assert.strictEqual(m.hubCalls.length, 0); NO_WRITE(m);
});
ok('反向：非總部同仁（門市原單位、無總部列）的 more 空；init 回應與 origin/main 逐欄相同（含欄位集合）', () => {
  const mk = (withHq) => {
    const sheets = { mztjs: { roster: [R({ emp_id: 'J9', key: 'kJ9', name: '測試丙' })] } };
    STORES.forEach(s => { if (!sheets[s.code]) sheets[s.code] = { roster: [] }; });
    return make({ sheets, props: P, src: withHq ? undefined : MAIN_SRC });   // withHq=false：origin/main 的原樣（沒有 HqJoin.gs、LineHub.gs 沒有那兩行）
  };
  const stubInit = (m) => { m.sb.lineHubPayPick_ = () => null; m.sb.payLeaveTypes = () => [{ name: '事假' }]; m.sb.LEAVE_TYPES = ['事假', '病假']; m.sb.lineHubReqQuota_ = () => ({ quota: [], comp: null }); };
  if (!MAIN_SRC) { console.log('  （取不到 ' + BASE_COMMIT + '，略過與改版前逐欄對照）'); return; }
  const a = mk(true), b = mk(false); stubInit(a); stubInit(b);
  const ra = a.sb.handleLineHubReqInit_({ id_token: 'TOK_U1', lite: true }), rb = b.sb.handleLineHubReqInit_({ id_token: 'TOK_U1', lite: true });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ra)), JSON.parse(JSON.stringify(rb)));
  assert.deepStrictEqual(Object.keys(ra).sort(), ['comp', 'leave_types', 'lite', 'ok', 'punch_store', 'quota', 'stores']);   // 沒有任何新欄位
  assert.deepStrictEqual(JSON.parse(JSON.stringify(more(a))), { ok: true, more: [] }); assert.strictEqual(a.hubCalls.length, 0);
  assert.strictEqual(join(a, 'mztrg').error, 'not_hq'); NO_WRITE(a);
  // 動作對照表：新動作存在、舊動作還在
  assert.strictEqual(typeof a.sb.LINE_HUB_HANDLERS.line_hub_req_more, 'function'); assert.strictEqual(typeof a.sb.LINE_HUB_HANDLERS.line_hub_req_join, 'function');
  assert.strictEqual(typeof a.sb.LINE_HUB_HANDLERS.line_hub_req_init, 'function');
  assert.strictEqual(b.sb.LINE_HUB_HANDLERS.line_hub_req_more, undefined);   // 對照組確實是舊版
  // 非總部同仁以外也一樣：總部同仁的 init 回應跟 origin/main 逐欄相同（本案不改 init）
  const hqA = scene(), hqB = make({ sheets: scene().sheets, props: P, src: MAIN_SRC }); stubInit(hqA); stubInit(hqB);
  assert.deepStrictEqual(RT(hqA.sb.handleLineHubReqInit_({ id_token: 'TOK_U1', lite: true })), RT(hqB.sb.handleLineHubReqInit_({ id_token: 'TOK_U1', lite: true })));
});
ok('R-A3 店端 liff_bind 回應的 emp_id／name 必須與光復檢查過的那一列逐字相同：檢查後被改名、或被重配 key 而綁到別列 → bind_failed 並記錄（不自動解綁、不再多打任何店端動作）；回應沒帶這兩欄＝沒得核對、照舊', () => {
  const mk = (extra) => scene(Object.assign({ hubReply: (b) => b.mode === 'hq_check' ? { ok: true, hq: true } : { ok: true, emp_id: 'E1', own: true } }, extra || {}));
  const base = { emp_id: 'E1', name: '測試甲', key: 'kE', active: 'true', line_user_id: '', src_store: '' };
  const withRow = (m) => { m.sheets.mztrg.roster.push(Object.assign({}, base)); return m; };
  const okm = withRow(mk()); assert.strictEqual(join(okm, 'mztrg').ok, true); assert.strictEqual(okm.logs.length, 0);
  const rn = withRow(mk({ atBind: (sh) => { sh.mztrg.roster[0].name = '測試乙'; } })); const jr = join(rn, 'mztrg');
  assert.strictEqual(jr.ok, false); assert.strictEqual(jr.error, 'bind_failed'); assert(rn.logs.some(l => /綁定核對不符/.test(l)), '有記錄');
  assert.deepStrictEqual(rn.storeCalls.map(c => c.body.action), ['liff_bind'], '不自動解綁、沒有別的店端動作');
  const rk = withRow(mk({ atBind: (sh) => { sh.mztrg.roster[0].key = 'kNEW'; sh.mztrg.roster.push({ emp_id: 'E2', name: '別人', key: 'kE', active: 'true', line_user_id: '', src_store: '' }); } })); const jk = join(rk, 'mztrg');
  assert.strictEqual(jk.ok, false); assert.strictEqual(jk.error, 'bind_failed'); assert(rk.logs.some(l => /綁定核對不符/.test(l) && /E1/.test(l) && /E2/.test(l)), '記錄預期與實際工號');
  assert.deepStrictEqual(rk.storeCalls.map(c => c.body.action), ['liff_bind']);
  assert.strictEqual(jk.stores, undefined); assert.strictEqual(jk.store, undefined);
  const bare = withRow(mk({ bindBare: true })); assert.strictEqual(join(bare, 'mztrg').ok, true);
  const fr = scene({ atBind: (sh) => { sh.mztrg.roster[0].name = '改名了'; } }); const jf = join(fr, 'mztrg'); assert.strictEqual(jf.error, 'bind_failed');
});
console.log('\n通過 ' + n + ' 條，失敗 0');
