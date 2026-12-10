// 已發布班表快取分塊（SchedPub.gs schedPubLoad_）：總量超過 90KB 後舊的「整包一個鍵」寫不進 CacheService、快取全失效，
// 每次讀都鎖＋讀整張 sched_pub＋全部 JSON.parse（打卡端 payroll_leave_options 7 秒→11 秒）。改成分塊快取後：
//  ① 班表 > 90KB 第二次讀命中快取、不讀表　② 快取組回來＝讀表內容（深比對、鍵順序也一樣）　③ 寫入班表後下一次讀拿到新內容
//  ④ 缺一塊／版本不一致／長度對不上／解析失敗 → 退回讀表且結果正確　⑤ < 90KB 小班表行為跟現行相同
// 假資料、假 CacheService（有 TTL、單值上限 100KB、鍵上限 250 字）、假試算表。
// 改動前的程式對照：SCHEDPUB_SRC=<舊版 SchedPub.gs 路徑> node tests/schedpub-chunk-cache.test.js（①應紅）
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC = process.env.SCHEDPUB_SRC || path.join(ROOT, 'apps-script/SchedPub.gs');
const codeSrc = fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8');
function extract(src, name) {
  const i = src.indexOf('function ' + name + '('); if (i < 0) throw new Error('找不到 ' + name);
  let d = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) { j++; break; } }
  return src.slice(i, j);
}
let n = 0, fails = 0;
const ok = (name, fn) => { try { fn(); n++; console.log('✓ ' + name); } catch (e) { fails++; console.log('✗ ' + name + '\n    ' + String(e.message).split('\n').slice(0, 4).join(' | ') + '\n    ' + String(e.stack).split('\n').filter((l) => /schedpub-chunk-cache\.test/.test(l)).slice(0, 1).join('')); } };
const bytes = (s) => Buffer.byteLength(s, 'utf8');
const J = (x) => JSON.parse(JSON.stringify(x));

function make() {
  const W = { clock: 0, store: new Map(), rows: [['store', 'period', 'seq', 'data', 'last_op', 'updated_at']], sheetReads: 0, lockTries: 0, lockOk: true, cachePutThrows: false, props: { SCHED_SVC_KEY: 'SK' } };
  const live = (k) => { const e = W.store.get(k); if (!e) return null; if (e.exp <= W.clock) { W.store.delete(k); return null; } return e.v; };
  const cache = {
    get: (k) => live(k),
    getAll: (ks) => { const o = {}; ks.forEach((k) => { const v = live(k); if (v !== null) o[k] = v; }); return o; },
    put: (k, v, sec) => { if (W.cachePutThrows) throw new Error('cache down'); if (k.length > 250) throw new Error('key too long'); if (bytes(String(v)) > 100 * 1024) throw new Error('Argument too large: value'); W.store.set(k, { v: String(v), exp: W.clock + (sec || 600) * 1000 }); },
    putAll: (o, sec) => { if (W.cachePutThrows) throw new Error('cache down'); Object.keys(o).forEach((k) => cache.put(k, o[k], sec)); },
    remove: (k) => { W.store.delete(k); },
    removeAll: (ks) => { ks.forEach((k) => W.store.delete(k)); },
  };
  const sheet = {
    getDataRange: () => { W.sheetReads++; return { getValues: () => W.rows.map((r) => r.slice()) }; },
    getLastRow: () => W.rows.length,
    getRange: (r, c, nr, nc) => { const o = { setNumberFormat: () => o, setValues: (v) => { W.rows[r - 1] = v[0].slice(); } }; return o; },
  };
  const sb = {
    console, Date, JSON, Math, String, Number, isNaN, parseInt, Object, Array, Buffer, unescape, encodeURIComponent,
    CacheService: { getScriptCache: () => cache },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => W.props[k] || null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => { W.lockTries++; return W.lockOk; }, releaseLock() {} }) },
    getSS: () => ({ getSheetByName: (nm) => (nm === 'sched_pub' ? sheet : null), insertSheet: () => sheet }),
  };
  vm.createContext(sb);
  vm.runInContext(extract(codeSrc, 'kzPubX_') + '\nvar KZ_PUB_X_ = { dir: 1, hq_off: 1, away: 1, late: 1, hol: 1 };\n' + fs.readFileSync(SRC, 'utf8'), sb);
  return { W, sb, cache };
}

// 假班表：每家店一期、每期 people 個人 × 28 格。name 用中文（UTF-8 一字 3 位元組）；nameLen 控制單列大小
function body(store, people, o) {
  o = o || {};
  const rows = [];
  for (let i = 0; i < people; i++) {
    const cells = [];
    for (let d = 0; d < 28; d++) cells.push((d + i) % 7 === 6 ? { t: 'R' } : (d + i) % 11 === 0 ? { t: 'L', l: '特' } : { t: 'W', s: 'A', w: 'S' + (i % 3) });
    rows.push({ emp_id: store + 'E' + String(i).padStart(3, '0'), name: (o.name || '測試同仁') + i, cells });
  }
  return { svcKey: 'SK', v: 2, store, period: o.period || 'T02', seq: o.seq || 1, op_id: o.op || ('op-' + store + '-' + (o.seq || 1)), start: '2026-11-29', days: 28,
    shifts: [{ id: 'A', name: '早班', start: '10:00', end: '19:00', break_min: 60 }], stations: [{ id: 'S0', name: '外場' }, { id: 'S1', name: '內場' }, { id: 'S2', name: '吧檯' }],
    rows, notes: [{ d: '2026-11-30', lunch: '團體 20 人', dinner: '' }] };
}
function publishAll(m, stores, people, o) { stores.forEach((s) => { const r = m.sb.handleSchedPublish_(body(s, people, o)); assert.strictEqual(r.ok, true, JSON.stringify(r)); }); m.W.sheetReads = 0; }   // 發布本身也會讀表一次，計數從零開始只算 schedPubLoad_
// 約 112KB：三家店各約 38KB（跟 12/10 實況同量級；單列上限 45000 字）
const BIG = (m, o) => publishAll(m, ['', 'M1', 'M2'], 62, o);
const dataBytes = (m) => m.W.rows.slice(1).reduce((a, r) => a + bytes(String(r[3])), 0);
const cacheKeys = (m) => Array.from(m.W.store.keys());
const chunkKeys = (m) => cacheKeys(m).filter((k) => /^schedpub:v2:c:/.test(k));

console.log('━━ 分塊快取：班表 > 90KB ━━');

ok('前置：假班表總量 > 90KB、每一列 ≤ 45000 字（寫入端上限）；整包字串寫不進 100KB 以下的單一鍵', () => {
  const m = make(); BIG(m);
  assert.ok(dataBytes(m) > 100000, '總量 ' + dataBytes(m));
  m.W.rows.slice(1).forEach((r) => assert.ok(String(r[3]).length <= 45000));
  assert.strictEqual(m.W.rows.length, 4);
});

ok('① 班表 > 90KB：第一次讀表並建快取；第二、三次命中快取——不讀表、不拿鎖', () => {
  const m = make(); BIG(m);
  const a = m.sb.schedPubLoad_();
  assert.strictEqual(m.W.sheetReads, 1); const lk = m.W.lockTries;
  const b = m.sb.schedPubLoad_(), c = m.sb.schedPubLoad_();
  assert.strictEqual(m.W.sheetReads, 1, '第二、三次不該再讀表（讀表次數 ' + m.W.sheetReads + '）');
  assert.strictEqual(m.W.lockTries, lk, '命中快取不該拿鎖');
  assert.deepStrictEqual(Object.keys(a).sort(), ['M1|T02', 'M2|T02', '|T02']);
  assert.deepStrictEqual(J(b), J(c));
});

ok('② 快取組回來＝讀表內容（深比對；JSON 字串逐字相同＝鍵順序也一樣）；下游 schedPubDaysFor_ 的結果也相同', () => {
  const m = make(); BIG(m);
  const fromSheet = m.sb.schedPubLoad_();
  const fromCache = m.sb.schedPubLoad_();
  assert.strictEqual(m.W.sheetReads, 1);
  assert.deepStrictEqual(J(fromCache), J(fromSheet));
  assert.strictEqual(JSON.stringify(fromCache), JSON.stringify(fromSheet));
  const dates = Array.from({ length: 28 }, (_, i) => m.sb.schedPubAddDays_('2026-11-29', i));
  const mine = [{ st: { code: '' }, row: { emp_id: 'E007' } }, { st: { code: 'M1' }, row: { emp_id: 'M1E010' } }];
  assert.deepStrictEqual(J(m.sb.schedPubDaysFor_(fromCache, mine, dates)), J(m.sb.schedPubDaysFor_(fromSheet, mine, dates)));
  // 回傳的是新物件：呼叫端改它不會污染快取
  fromCache['|T02'].rows.length = 0;
  assert.strictEqual(m.sb.schedPubLoad_()['|T02'].rows.length, 62);
});

ok('分塊規格：每塊 ≤ 90000 位元組、全部鍵 ≤ 250 字、沒有任何值超過 100KB；總量 > 90KB 一定多於一塊；索引記的塊數＝實際塊數', () => {
  const m = make(); BIG(m); m.sb.schedPubLoad_();
  const ks = chunkKeys(m);
  assert.ok(ks.length >= 2, '塊數 ' + ks.length);
  ks.forEach((k) => { assert.ok(bytes(m.W.store.get(k).v) <= 90000, k + ' ' + bytes(m.W.store.get(k).v)); assert.ok(k.length <= 250); });
  const ix = JSON.parse(m.W.store.get('schedpub:v2').v);
  assert.strictEqual(ix.k.length, ks.length); assert.deepStrictEqual(ix.k.slice().sort(), ks.slice().sort());
});

ok('快取存活時間照現行 120 秒：119 秒仍命中、121 秒過期後重新讀表', () => {
  const m = make(); BIG(m); m.sb.schedPubLoad_();
  m.W.clock = 119000; m.sb.schedPubLoad_(); assert.strictEqual(m.W.sheetReads, 1);
  m.W.clock = 121000; m.sb.schedPubLoad_(); assert.strictEqual(m.W.sheetReads, 2);
  m.sb.schedPubLoad_(); assert.strictEqual(m.W.sheetReads, 2, '重建後又命中');
});

console.log('\n━━ 寫入後看到新內容 ━━');

ok('③ 寫入（發布）班表後下一次讀拿到新內容：索引與各塊一起被清、下一次讀表重建，之後又命中', () => {
  const m = make(); BIG(m);
  const before = J(m.sb.schedPubLoad_()); m.sb.schedPubLoad_();
  assert.strictEqual(m.W.sheetReads, 1);
  assert.ok(chunkKeys(m).length >= 2);
  const nb = body('M1', 62, { seq: 2, op: 'op-new', name: '改名同仁' });
  assert.strictEqual(m.sb.handleSchedPublish_(nb).ok, true);
  assert.strictEqual(cacheKeys(m).length, 0, '寫入後索引與各塊都清掉');
  m.W.sheetReads = 0;
  const after = m.sb.schedPubLoad_();
  assert.strictEqual(m.W.sheetReads, 1);
  assert.strictEqual(after['M1|T02'].rows[0].name, '改名同仁0');
  assert.strictEqual(before['M1|T02'].rows[0].name, '測試同仁0');
  assert.deepStrictEqual(J(after['|T02']), before['|T02'], '沒動的店不變');
  m.sb.schedPubLoad_(); assert.strictEqual(m.W.sheetReads, 1, '之後又命中');
  assert.strictEqual(m.sb.schedPubLoad_()['M1|T02'].rows[0].name, '改名同仁0', '命中的內容也是新的');
});

ok('③b 取消發布（墓碑）後下一次讀不再有那一期；同 op_id 重送（冪等、沒寫入）不用清快取', () => {
  const m = make(); BIG(m); m.sb.schedPubLoad_();
  assert.strictEqual(m.sb.handleSchedPublish_(body('M2', 62, { seq: 1 })).ok, true);   // 同 op_id 重送＝回上次結果、沒寫表
  assert.ok(m.W.store.has('schedpub:v2'), '冪等重送沒寫表，快取仍在');
  assert.strictEqual(m.sb.handleSchedUnpublish_({ svcKey: 'SK', v: 2, store: 'M2', period: 'T02', seq: 2, op_id: 'u1' }).ok, true);
  m.W.sheetReads = 0;
  assert.deepStrictEqual(Object.keys(m.sb.schedPubLoad_()).sort(), ['M1|T02', '|T02']);
  m.sb.schedPubLoad_(); assert.strictEqual(m.W.sheetReads, 1);
});

ok('③c 讀的人沒拿到鎖：只讀不寫快取（不會把舊班表塞回快取）；拿到鎖後的下一次才寫', () => {
  const m = make(); BIG(m);
  m.W.lockOk = false;
  const out = m.sb.schedPubLoad_();
  assert.strictEqual(Object.keys(out).length, 3); assert.strictEqual(cacheKeys(m).length, 0);
  m.W.lockOk = true; m.sb.schedPubLoad_(); assert.ok(m.W.store.has('schedpub:v2'));
});

console.log('\n━━ 快取不完整或不一致 → 退回讀表 ━━');

ok('④a 缺一塊：退回讀表、結果正確、並重建（下一次又命中）', () => {
  const m = make(); BIG(m); const ref = J(m.sb.schedPubLoad_());
  const ks = chunkKeys(m); m.W.store.delete(ks[ks.length - 1]);
  const out = m.sb.schedPubLoad_();
  assert.strictEqual(m.W.sheetReads, 2); assert.deepStrictEqual(J(out), ref);
  m.sb.schedPubLoad_(); assert.strictEqual(m.W.sheetReads, 2);
});

ok('④b 版本不一致：索引換成別的版本（各塊的鍵對不上）→ 退回讀表；新版本建好後舊版本各塊不會被誤用', () => {
  const m = make(); BIG(m); const ref = J(m.sb.schedPubLoad_());
  const ix = JSON.parse(m.W.store.get('schedpub:v2').v);
  m.W.store.set('schedpub:v2', { v: JSON.stringify(Object.assign({}, ix, { t: 'other', k: ix.k.map((k) => k.replace(ix.t, 'other')) })), exp: 1e9 });
  assert.deepStrictEqual(J(m.sb.schedPubLoad_()), ref); assert.strictEqual(m.W.sheetReads, 2);
  m.sb.schedPubLoad_(); assert.strictEqual(m.W.sheetReads, 2);
});

ok('④c 塊內容對不上索引記的長度（被別的版本換掉／截斷）→ 退回讀表', () => {
  const m = make(); BIG(m); const ref = J(m.sb.schedPubLoad_());
  const k = chunkKeys(m)[0]; const e = m.W.store.get(k);
  m.W.store.set(k, { v: e.v.slice(0, e.v.length - 10) + '}', exp: e.exp });
  assert.deepStrictEqual(J(m.sb.schedPubLoad_()), ref); assert.strictEqual(m.W.sheetReads, 2);
});

ok('④d 塊長度對但不是合法 JSON、或索引本身壞掉／格式不對 → 退回讀表', () => {
  const m = make(); BIG(m); const ref = J(m.sb.schedPubLoad_());
  const k = chunkKeys(m)[0]; const e = m.W.store.get(k);
  m.W.store.set(k, { v: 'x'.repeat(e.v.length), exp: e.exp });
  assert.deepStrictEqual(J(m.sb.schedPubLoad_()), ref); assert.strictEqual(m.W.sheetReads, 2);
  ['not json', '{"v":1}', '{"v":2,"t":"a","k":["a"],"l":[]}', 'null', '[]'].forEach((bad, i) => {
    m.W.store.set('schedpub:v2', { v: bad, exp: 1e9 });
    assert.deepStrictEqual(J(m.sb.schedPubLoad_()), ref); assert.strictEqual(m.W.sheetReads, 3 + i);
  });
});

ok('④e 讀表重建時舊版本的塊還在 CacheService 裡：不會混進新結果（各塊鍵帶版本）', () => {
  const m = make(); BIG(m); m.sb.schedPubLoad_();
  const oldKeys = chunkKeys(m);
  assert.strictEqual(m.sb.handleSchedPublish_(body('', 62, { seq: 2, op: 'op-x', name: '新名' })).ok, true);
  oldKeys.forEach((k) => m.W.store.set(k, { v: '{"|T02":{"start":"STALE","shifts":[],"rows":[]}}', exp: 1e9 }));   // 假裝清不掉、而且被舊內容佔著
  const out = m.sb.schedPubLoad_();
  assert.strictEqual(out['|T02'].rows[0].name, '新名0'); assert.notStrictEqual(out['|T02'].start, 'STALE');
  assert.strictEqual(m.sb.schedPubLoad_()['|T02'].rows[0].name, '新名0');
});

console.log('\n━━ 小班表／邊界：行為跟現行相同 ━━');

ok('⑤ < 90KB 小班表：讀到的內容與現行完全相同（跟舊程式逐字比），第二次命中快取、只有一塊', () => {
  const m = make(); publishAll(m, ['', 'M1'], 20);
  assert.ok(dataBytes(m) < 90000, '' + dataBytes(m));
  const a = m.sb.schedPubLoad_(), b = m.sb.schedPubLoad_();
  assert.strictEqual(m.W.sheetReads, 1);
  assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
  // 對照：直接把試算表每列 JSON.parse 組起來（現行讀表的定義）
  const exp = {}; m.W.rows.slice(1).forEach((r) => { exp[String(r[0]) + '|' + String(r[1])] = JSON.parse(r[3]); });
  assert.strictEqual(JSON.stringify(a), JSON.stringify(exp));
  assert.ok(process.env.SCHEDPUB_SRC || chunkKeys(m).length === 1, '小班表只有一塊 ' + chunkKeys(m).length);
});

ok('沒有分頁／沒有任何班表：回 {}、不丟例外；有分頁但全是墓碑也是 {}（並可命中快取）', () => {
  const m = make(); m.W.rows = [m.W.rows[0]];
  assert.deepStrictEqual(J(m.sb.schedPubLoad_()), {}); m.sb.schedPubLoad_();
  assert.strictEqual(m.W.sheetReads, 1);
  m.W.rows.push(['', 'T02', 3, '', 'u', 'x']); m.W.store.clear();
  assert.deepStrictEqual(J(m.sb.schedPubLoad_()), {});
});

ok('壞列（data 不是 JSON）略過、其他照讀（與現行相同）', () => {
  const m = make(); publishAll(m, ['M1'], 5); m.W.rows.push(['M9', 'T02', 1, '{壞掉', 'o', 'x']);
  assert.deepStrictEqual(Object.keys(m.sb.schedPubLoad_()), ['M1|T02']);
});

ok('單一「店|期」自己就超過 90000 位元組（中文姓名）：不丟例外、結果正確、不寫快取（跟現行一樣每次讀表）', () => {
  const m = make();
  const big = { start: '2026-11-29', shifts: [], rows: [{ emp_id: 'E1', name: '測'.repeat(45000 - 200), cells: [] }] };
  assert.ok(bytes(JSON.stringify(big)) > 90000 && JSON.stringify(big).length <= 45000);
  m.W.rows.push(['M1', 'T02', 1, JSON.stringify(big), 'o', 'x']);
  const a = m.sb.schedPubLoad_(), b = m.sb.schedPubLoad_();
  assert.strictEqual(a['M1|T02'].rows[0].name.length, 45000 - 200); assert.deepStrictEqual(J(a), J(b));
  assert.strictEqual(m.W.store.size, 0);
});

ok('快取壞掉（putAll／put 丟例外）：照樣回正確結果，不丟例外', () => {
  const m = make(); BIG(m); m.W.cachePutThrows = true;
  assert.strictEqual(Object.keys(m.sb.schedPubLoad_()).length, 3);
  assert.strictEqual(Object.keys(m.sb.schedPubLoad_()).length, 3);
});

console.log('\n' + (fails ? '❌ ' + fails + ' 項失敗' : '✅ ' + n + ' 項通過') + '（' + (process.env.SCHEDPUB_SRC ? '對照舊程式' : 'SchedPub.gs') + '）');
process.exitCode = fails ? 1 : 0;
