// 白名單外假別「可以用」的答案暫存（2026-12-13）：真的 Code.gs 的 leaveTypeAllowedByPayroll 跑在假的 UrlFetch／CacheService／指令碼屬性上。
// 釘住：①第一次打薪酬端、TTL 內第二次不打、過期再問 ②不允許不暫存 ③錯誤（逾時、壞回應、HTTP 例外）不暫存
// ④開關 off 完全走舊路（不讀寫快取、每次都問）⑤快取讀／寫／讀開關丟例外＝與舊版回答一樣（不擋也不多放行）
// ⑥不同假別／店／主管金鑰／薪酬網址互不污染 ⑦同專案有薪資模組（光復）走直接查函式、不碰快取與網路
// ⑧沒有 CacheService／PropertiesService／Utilities 的環境（舊測試沙盒）也不丟例外
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const crypto = require('crypto');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓ ' + name); };

// o.types：薪酬端目前回的假別清單；o.mode：'ok'｜'deny'｜'badjson'｜'throw'｜'notok'
function env(o) {
  o = o || {};
  const st = { fetches: [], now: 0, store: new Map(), props: Object.assign({}, o.props), puts: [], gets: 0, types: (o.types || ['補休']).slice(), mode: o.mode || 'ok' };
  const signed = (b) => (b > 127 ? b - 256 : b);
  const sb = { console, Date, JSON, Math, String, Number, isNaN, isFinite, parseInt, parseFloat, Object, Array, RegExp, Error, Buffer };
  sb.UrlFetchApp = { fetch(url, opt) {
    st.fetches.push({ url, body: JSON.parse(opt.payload) });
    if (st.mode === 'throw') throw new Error('timeout');
    if (st.mode === 'badjson') return { getContentText: () => '<html>' };
    if (st.mode === 'notok') return { getContentText: () => JSON.stringify({ ok: false, error: 'unauthorized' }) };
    if (st.mode === 'notok_types') return { getContentText: () => JSON.stringify({ ok: false, error: 'unauthorized', types: st.types.map((name) => ({ name })) }) };
    return { getContentText: () => JSON.stringify({ ok: true, types: st.types.map((name) => ({ name })) }) };
  } };
  if (!o.noCache) sb.CacheService = { getScriptCache: () => ({
    get: (k) => { st.gets++; if (o.cacheGetThrows) throw new Error('cache get down'); const e = st.store.get(k); return e && e.exp > st.now ? e.v : null; },
    put: (k, v, ttl) => { if (o.cachePutThrows) throw new Error('cache put down'); st.puts.push({ k, v, ttl }); st.store.set(k, { v: String(v), exp: st.now + ttl * 1000 }); },
  }) };
  if (!o.noProps) sb.PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => { if (o.propsThrow) throw new Error('props down'); return Object.prototype.hasOwnProperty.call(st.props, k) ? st.props[k] : null; } }) };
  if (!o.noUtil) sb.Utilities = {
    computeDigest: (alg, v) => Array.from(crypto.createHash('sha256').update(String(v)).digest()).map(signed),
    base64EncodeWebSafe: (b) => Buffer.from(b.map((x) => x & 255)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' },
  };
  vm.createContext(sb);
  vm.runInContext(code, sb);
  vm.runInContext("CONFIG.PAYROLL_API = 'https://payroll.invalid/exec'; CONFIG.PAYROLL_STORE = 'CF';", sb);
  sb.__st = st;
  sb.setCfg = (api, store) => vm.runInContext('CONFIG.PAYROLL_API = ' + JSON.stringify(api) + '; CONFIG.PAYROLL_STORE = ' + JSON.stringify(store) + ';', sb);
  return sb;
}

ok('第一次問薪酬端；TTL 內第二次不再問；過了 600 秒再問一次', () => {
  const sb = env(), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 1);
  assert.strictEqual(st.puts.length, 1); assert.strictEqual(st.puts[0].ttl, 600); assert.strictEqual(st.puts[0].v, '1');
  assert(st.puts[0].k.startsWith('lvok1:'));
  st.now = 599 * 1000;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 1);
  st.now = 601 * 1000;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 2);
});
ok('快取鍵不含明文金鑰、網址、假別名', () => {
  const sb = env(); sb.leaveTypeAllowedByPayroll('補休', 'SECRET-MGR-KEY');
  const k = sb.__st.puts[0].k;
  assert(!k.includes('SECRET') && !k.includes('payroll.invalid') && !k.includes('補休') && k.length < 100, k);
});
ok('不允許（薪酬端清單沒有這個假別）不暫存，下次照問', () => {
  const sb = env({ types: ['特休'] }), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('亂寫假', 'MK'), false);
  assert.strictEqual(st.puts.length, 0);
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('亂寫假', 'MK'), false); assert.strictEqual(st.fetches.length, 2);
});
ok('薪酬端回 ok:false（金鑰不認）不暫存', () => {
  const sb = env({ mode: 'notok' }), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false); assert.strictEqual(st.puts.length, 0);
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false); assert.strictEqual(st.fetches.length, 2);
});
ok('錯誤（連線例外、壞回應）回 false、不暫存，下次照問', () => {
  ['throw', 'badjson'].forEach((mode) => {
    const sb = env({ mode }), st = sb.__st;
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false); assert.strictEqual(st.puts.length, 0);
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false); assert.strictEqual(st.fetches.length, 2);
    st.mode = 'ok';   // 薪酬端恢復後，第一次就能問到
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 3);
  });
});
ok('先允許後被薪酬端撤掉：TTL 內仍回 true（已知的 10 分鐘時差），過期後回 false', () => {
  const sb = env(), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true);
  st.types = ['特休'];
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true);
  st.now = 601 * 1000;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false);
});
ok('開關 off（含大小寫、空白）：完全走舊路，不讀不寫快取，每次都問', () => {
  ['off', 'OFF', ' Off '].forEach((v) => {
    const sb = env({ props: { LEAVE_ALLOW_CACHE: v } }), st = sb.__st;
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true);
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true);
    assert.strictEqual(st.fetches.length, 2); assert.strictEqual(st.puts.length, 0); assert.strictEqual(st.gets, 0);
  });
});
ok('開關未設、設 on、設其他值＝開著', () => {
  [undefined, 'on', '1', ''].forEach((v) => {
    const sb = env({ props: v === undefined ? {} : { LEAVE_ALLOW_CACHE: v } }), st = sb.__st;
    sb.leaveTypeAllowedByPayroll('補休', 'MK'); sb.leaveTypeAllowedByPayroll('補休', 'MK');
    assert.strictEqual(st.fetches.length, 1, String(v));
  });
});
ok('快取讀丟例外：答案與舊版相同（照問薪酬端，允許→true、不允許→false）', () => {
  let sb = env({ cacheGetThrows: true });
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(sb.__st.fetches.length, 1);
  sb = env({ cacheGetThrows: true, types: [] });
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false);
  sb = env({ cacheGetThrows: true, mode: 'throw' });
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false);
});
ok('快取寫丟例外：這次答案照回 true，不被誤當成錯誤回 false；下次照問', () => {
  const sb = env({ cachePutThrows: true }), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true);
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 2);
});
ok('讀開關丟例外：當作沒有快取、走舊路', () => {
  const sb = env({ propsThrow: true }), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true);
  assert.strictEqual(st.fetches.length, 2); assert.strictEqual(st.puts.length, 0);
});
ok('環境缺 CacheService／PropertiesService／Utilities：不丟例外、走舊路', () => {
  [{ noCache: true }, { noProps: true }, { noUtil: true }].forEach((o) => {
    const sb = env(o), st = sb.__st;
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true);
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true);
    assert.strictEqual(st.fetches.length, 2, JSON.stringify(o));
  });
});
ok('不同假別、不同店、不同主管金鑰、不同薪酬網址互不污染', () => {
  const sb = env({ types: ['補休'] }), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true);
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('天災假', 'MK'), false);   // 補休暫存了，天災假不受影響、仍要問
  assert.strictEqual(st.fetches.length, 2);
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK2'), true); assert.strictEqual(st.fetches.length, 3);   // 換金鑰重問
  sb.setCfg('https://payroll.invalid/exec', 'HQ');
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 4);     // 換店重問
  sb.setCfg('https://other.invalid/exec', 'HQ');
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 5);     // 換網址重問
  sb.setCfg('https://payroll.invalid/exec', 'CF');
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 5);     // 回原條件＝命中
  // 打出去的內容與舊版逐欄相同
  assert.deepStrictEqual(st.fetches[0].body, { action: 'payroll_leave_options', store: 'CF', mgr_key: 'MK' });
});
ok('沒有薪酬網址：回 false，不碰網路與快取（與舊版相同）', () => {
  const sb = env(); sb.setCfg('', 'CF'); const st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false);
  assert.strictEqual(st.fetches.length, 0); assert.strictEqual(st.gets, 0); assert.strictEqual(st.puts.length, 0);
});
ok('同專案有薪資模組（光復）：直接查函式，不碰快取與網路，結果照舊', () => {
  const sb = env(), st = sb.__st;
  sb.payLeaveTypes = () => [{ name: ' 補休 ' }];
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true);
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('天災假', 'MK'), false);
  assert.strictEqual(st.fetches.length, 0); assert.strictEqual(st.gets, 0); assert.strictEqual(st.puts.length, 0);
});
ok('沒傳主管金鑰（undefined）與傳空字串是不同的鍵：互相不命中，送出的請求內容與舊版相同', () => {
  let sb = env(), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', undefined), true);   // undefined 暖快取
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', ''), true);           // '' 不命中 → 再問
  assert.strictEqual(st.fetches.length, 2);
  assert.strictEqual('mgr_key' in st.fetches[0].body, false);                   // undefined：payload 省略 mgr_key
  assert.strictEqual(st.fetches[1].body.mgr_key, '');                           // ''：送出空字串
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', undefined), true);   // 各自命中自己的
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', ''), true);
  assert.strictEqual(st.fetches.length, 2);
  sb = env(); st = sb.__st;                                                      // 反過來：先暖 ''
  sb.leaveTypeAllowedByPayroll('補休', ''); sb.leaveTypeAllowedByPayroll('補休', undefined);
  assert.strictEqual(st.fetches.length, 2);
  assert.strictEqual(st.puts[0].k !== st.puts[1].k, true);
});
ok('薪酬端回 ok:false 但 types 含該假別：回 false、不暫存（與舊版相同）', () => {
  const sb = env({ mode: 'notok_types' }), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false); assert.strictEqual(st.puts.length, 0);
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false); assert.strictEqual(st.fetches.length, 2);
});
ok('命中只認值 \'1\'：快取裡是別的值（0、true、空字串、\'11\'）都不算命中，照問薪酬端', () => {
  ['0', 'true', '', '11', ' 1'].forEach((v) => {
    const sb = env(), st = sb.__st;
    sb.leaveTypeAllowedByPayroll('補休', 'MK');
    const k = st.puts[0].k;
    st.store.set(k, { v, exp: Infinity });
    st.types = ['特休'];   // 薪酬端現在說不可以
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false, JSON.stringify(v));
    assert.strictEqual(st.fetches.length, 2, JSON.stringify(v));
  });
});
// ⑨還原用的 helpers/strip-leave-allow-cache.js 必須是精確還原：還原後與改動前（2816206）的 Code.gs 逐位元組相同；
//   Code.gs 在暫存那幾段以外被改到，這條與兩支守門測試（att-note-forget、payroll-shadow-export-w4）都會紅（要更新基準 commit）。
{
  const cp = require('child_process'), strip = require('./helpers/strip-leave-allow-cache');
  let base = null;
  try { base = cp.execFileSync('git', ['show', '2816206:apps-script/Code.gs'], { cwd: path.join(__dirname, '..'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); } catch (e) { console.log('（取不到基準 2816206 的歷史，跳過逐位元對拆）'); }
  if (base !== null) ok('strip-leave-allow-cache 還原後與 2816206 的 Code.gs 逐位元組相同；已是舊寫法則原樣', () => {
    assert.strictEqual(strip(require('./helpers/strip-precheck-timing')(code)), base);      // 12/14 核定前檢查補計時（diag/lzl-precheck-slow）：先拿掉計時再還原暫存
    assert.strictEqual(strip(base), base);
    assert(!/leaveAllowCache|LEAVE_ALLOW_CACHE/.test(strip(require('./helpers/strip-precheck-timing')(code))));
  });
}
console.log('\n' + n + ' 項通過');
