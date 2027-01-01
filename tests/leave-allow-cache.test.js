// 白名單外假別「可以用」的答案暫存（2026-12-13；2026-12-14 起只檢查 40 分鐘、真正送出維持 10 分鐘）：真的 Code.gs 的 leaveTypeAllowedByPayroll 跑在假的 UrlFetch／CacheService／指令碼屬性上。
// 釘住：①第一次打薪酬端、TTL 內第二次不打、過期再問 ②不允許不暫存 ③錯誤（逾時、壞回應、HTTP 例外）不暫存
// ④開關 off 完全走舊路（不讀寫快取、每次都問）⑤快取讀／寫／讀開關丟例外＝與舊版回答一樣（不擋也不多放行）
// ⑥不同假別／店／主管金鑰／薪酬網址互不污染 ⑦同專案有薪資模組（光復）走直接查函式、不碰快取與網路
// ⑧沒有 CacheService／PropertiesService／Utilities 的環境（舊測試沙盒）也不丟例外
// ⑩（12/14）只檢查（第三個參數 true）認 40 分鐘、真正送出（沒傳）只認 10 分鐘；兩條路徑共用同一個鍵、值是寫入時間；薪酬端說不可以就清掉舊的允許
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
  const st = { base: 1800000000000, fetches: [], now: 0, store: new Map(), props: Object.assign({}, o.props), puts: [], removes: [], gets: 0, types: (o.types || ['補休']).slice(), mode: o.mode || 'ok' };
  const signed = (b) => (b > 127 ? b - 256 : b);
  class FakeDate extends Date { static now() { return st.base + st.now; } }   // 假時鐘：st.now（毫秒）往前撥，快取過期與讀取時的「寫入多久了」用同一個時間
  const sb = { console, Date: FakeDate, JSON, Math, String, Number, isNaN, isFinite, parseInt, parseFloat, Object, Array, RegExp, Error, Buffer };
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
    remove: (k) => { st.removes.push(k); st.store.delete(k); },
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
  sb.__run = (src) => vm.runInContext(src, sb);
  sb.setCfg = (api, store) => vm.runInContext('CONFIG.PAYROLL_API = ' + JSON.stringify(api) + '; CONFIG.PAYROLL_STORE = ' + JSON.stringify(store) + ';', sb);
  return sb;
}

ok('真正送出：第一次問薪酬端；10 分鐘內第二次不再問；過了 600 秒再問一次（與 12/13 上線版相同）', () => {
  const sb = env(), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 1);
  assert.strictEqual(st.puts.length, 1); assert.strictEqual(st.puts[0].ttl, 2400); assert.strictEqual(st.puts[0].v, String(st.base));   // 存活 40 分鐘，值＝寫入時間
  assert(st.puts[0].k.startsWith('lvok2:'));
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
ok('真正送出：先允許後被薪酬端撤掉：10 分鐘內仍回 true（已知的 10 分鐘時差），過期後回 false', () => {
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
ok('命中只認「寫入時間」純數字：快取裡是別的值（0、true、空字串、舊版的 \'1\'、未來時間、帶空白）都不算命中，兩條路徑都照問薪酬端', () => {
  [['0'], ['true'], [''], ['11'], [' 1'], ['1'], [String(1800000000000 + 3600000)], [' ' + String(1800000000000)]].forEach(([v]) => {
   [false, true].forEach((chk) => {
    const sb = env(), st = sb.__st;
    sb.leaveTypeAllowedByPayroll('補休', 'MK');
    const k = st.puts[0].k;
    st.store.set(k, { v, exp: Infinity });
    st.types = ['特休'];   // 薪酬端現在說不可以
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', chk), false, JSON.stringify(v));
    assert.strictEqual(st.fetches.length, 2, JSON.stringify(v));
   });
  });
});
// ===== 12/14：只檢查 40 分鐘、真正送出維持 10 分鐘 =====
const MIN = 60 * 1000;
ok('①只檢查：第 1 次問薪酬端；39 分鐘內同店同假別不再問；41 分鐘後再問', () => {
  const sb = env(), st = sb.__st;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), true); assert.strictEqual(st.fetches.length, 1);
  assert.strictEqual(st.puts.length, 1); assert.strictEqual(st.puts[0].ttl, 2400);
  [1, 11, 30, 39].forEach((m) => { st.now = m * MIN; assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), true, m + ' 分'); });
  assert.strictEqual(st.fetches.length, 1);
  st.now = 41 * MIN;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), true); assert.strictEqual(st.fetches.length, 2);
  // 常數與傳進來的第三個參數：只有 true 才算只檢查（字串 'true'、1、undefined、null 都當真正送出）
  assert.strictEqual(sb.__run('LEAVE_ALLOW_CACHE_CHECK_TTL_S_'), 2400); assert.strictEqual(sb.__run('LEAVE_ALLOW_CACHE_TTL_S_'), 600);
  const sb2 = env(), st2 = sb2.__st; sb2.leaveTypeAllowedByPayroll('補休', 'MK', true); st2.now = 11 * MIN;
  ['true', 1, undefined, null, false].forEach((v) => {
    const before = st2.fetches.length; sb2.leaveTypeAllowedByPayroll('補休', 'MK', v); assert.strictEqual(st2.fetches.length, before + 1, String(v));
    st2.store.clear(); sb2.leaveTypeAllowedByPayroll('補休', 'MK', true); st2.now += 11 * MIN;
  });
});
ok('①b暫存命中時 leave_allow_hit 有計數（只檢查與真正送出各自累加；沒打薪酬端所以 leave_allow 不計）', () => {
  const sb = env(), st = sb.__st;
  sb.__run('CHECK_T_ = {}; CHECK_EMP_ = 1;');
  sb.leaveTypeAllowedByPayroll('補休', 'MK', true);   // 問薪酬端
  let t = sb.__run('JSON.stringify(CHECK_T_)'); t = JSON.parse(t);
  assert.strictEqual(t.leave_allow_n, 1); assert.strictEqual(t.leave_allow_hit, undefined);
  st.now = 25 * MIN; sb.leaveTypeAllowedByPayroll('補休', 'MK', true);       // 只檢查命中
  st.now = 26 * MIN; sb.leaveTypeAllowedByPayroll('補休', 'MK', true);
  t = JSON.parse(sb.__run('JSON.stringify(CHECK_T_)'));
  assert.strictEqual(t.leave_allow_hit, 2); assert.strictEqual(t['leave_allow_hit@2'], 2); assert.strictEqual(t.leave_allow_n, 1);
});
ok('②真正送出：吃不到只檢查在 11–40 分鐘前寫入的暫存（照問薪酬端），10 分鐘內仍可用（與現況相同）', () => {
  const sb = env(), st = sb.__st;
  sb.leaveTypeAllowedByPayroll('補休', 'MK', true); assert.strictEqual(st.fetches.length, 1);   // 只檢查 t=0 寫入
  st.now = 9 * MIN; assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 1);   // 10 分鐘內＝現況
  st.now = 11 * MIN; assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), true); assert.strictEqual(st.fetches.length, 2);   // 11 分鐘前寫的＝不認、照問
  // 40 分鐘前寫的、只檢查仍認（剛過 11 分鐘的那支真正送出重寫了暫存，這裡另開環境量）
  const sb2 = env(), st2 = sb2.__st;
  sb2.leaveTypeAllowedByPayroll('補休', 'MK', true);
  [11, 20, 39].forEach((m) => { st2.now = m * MIN; assert.strictEqual(sb2.leaveTypeAllowedByPayroll('補休', 'MK', true), true); });
  assert.strictEqual(st2.fetches.length, 1);
  [11, 20, 39].forEach((m) => { const s3 = env(), t3 = s3.__st; s3.leaveTypeAllowedByPayroll('補休', 'MK', true); t3.now = m * MIN; s3.leaveTypeAllowedByPayroll('補休', 'MK'); assert.strictEqual(t3.fetches.length, 2, m + ' 分'); });
  // 真正送出的答案也能暖只檢查（同一個鍵、時間是它自己的寫入時間）
  const s4 = env(), t4 = s4.__st; s4.leaveTypeAllowedByPayroll('補休', 'MK'); t4.now = 35 * MIN;
  assert.strictEqual(s4.leaveTypeAllowedByPayroll('補休', 'MK', true), true); assert.strictEqual(t4.fetches.length, 1);
});
ok('③薪酬端回錯誤／逾時／壞回應／ok:false 不會留下「允許」的暫存（只檢查路徑，兩輪都問）；曾過期的舊允許也不會被它復活', () => {
  ['throw', 'badjson', 'notok', 'notok_types'].forEach((mode) => {
    const sb = env({ mode }), st = sb.__st;
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), false); assert.strictEqual(st.puts.length, 0);
    st.now = 5 * MIN;
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), false); assert.strictEqual(st.fetches.length, 2, mode); assert.strictEqual(st.puts.length, 0);
    st.mode = 'ok'; st.now = 6 * MIN;
    assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), true); assert.strictEqual(st.fetches.length, 3);
  });
  // 允許已存、之後薪酬端壞掉：只檢查在 40 分鐘內用舊答案（既有設計）；過了 40 分鐘問不到＝false，不會因錯誤變允許
  const sb = env(), st = sb.__st; sb.leaveTypeAllowedByPayroll('補休', 'MK', true);
  st.mode = 'throw'; st.now = 41 * MIN;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), false);
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false);
  assert.strictEqual(st.puts.length, 1); assert.strictEqual(st.removes.length, 0);   // 錯誤不清暫存（沒有明確答案）、也不寫新的
});
ok('④開關 off（含大小寫、空白）時只檢查也每次都問、不讀不寫快取', () => {
  ['off', 'OFF', ' Off '].forEach((v) => {
    const sb = env({ props: { LEAVE_ALLOW_CACHE: v } }), st = sb.__st;
    [true, true, false, true].forEach((chk) => assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', chk), true));
    assert.strictEqual(st.fetches.length, 4); assert.strictEqual(st.puts.length, 0); assert.strictEqual(st.gets, 0); assert.strictEqual(st.removes.length, 0);
  });
});
ok('⑤薪酬端從允許變不允許：只檢查最多 40 分鐘後跟上；真正送出超過 10 分鐘就跟上；薪酬端說不可以時清掉暫存、只檢查立刻跟上', () => {
  // 只檢查：40 分鐘內仍 true，過了 40 分鐘 false
  let sb = env(), st = sb.__st; sb.leaveTypeAllowedByPayroll('補休', 'MK', true); st.types = ['特休'];
  st.now = 39 * MIN; assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), true);
  st.now = 41 * MIN; assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), false);
  // 真正送出：11 分鐘後就跟上（不吃 11–40 分鐘前的答案）
  sb = env(); st = sb.__st; sb.leaveTypeAllowedByPayroll('補休', 'MK', true); st.types = ['特休'];
  st.now = 11 * MIN; assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK'), false);
  // 真正送出問到「不可以」會清掉暫存，之後只檢查不必等到 40 分鐘
  assert.strictEqual(st.removes.length, 1);
  st.now = 12 * MIN; assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), false); assert.strictEqual(st.fetches.length, 3);
  // 反過來：薪酬端補回允許後，第一次問到就重新暖
  st.types = ['補休']; st.now = 13 * MIN;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), true); st.now = 40 * MIN;
  assert.strictEqual(sb.leaveTypeAllowedByPayroll('補休', 'MK', true), true); assert.strictEqual(st.fetches.length, 4);
});
ok('handleMgrApprove 只在 dry_run === true 時把「只檢查」傳給 leaveTypeAllowedByPayroll；Requests.gs 主管代開不傳（＝真正送出）', () => {
  const calls = code.match(/leaveTypeAllowedByPayroll\([^)]*\)[^;{]*/g).filter((x) => !/^leaveTypeAllowedByPayroll\(leaveType/.test(x));
  assert(calls.some((x) => x.includes("String(body.mgr_key || ''), body.dry_run === true)")), calls.join('|'));
  const req = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Requests.gs'), 'utf8');
  assert(/leaveTypeAllowedByPayroll\(lt, b\.mgr_key\)/.test(req));
  assert.strictEqual((code.match(/leaveTypeAllowedByPayroll\(t, /g) || []).length, 1);
});
// ⑨還原用的 helpers/strip-leave-allow-cache.js 必須是精確還原：還原後與改動前（2816206）的 Code.gs 逐位元組相同；
//   Code.gs 在暫存那幾段以外被改到，這條與兩支守門測試（att-note-forget、payroll-shadow-export-w4）都會紅（要更新基準 commit）。
{
  const cp = require('child_process'), strip = require('./helpers/strip-leave-allow-cache');
  let base = null;
  try { base = cp.execFileSync('git', ['show', '2816206:apps-script/Code.gs'], { cwd: path.join(__dirname, '..'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); } catch (e) { console.log('（取不到基準 2816206 的歷史，跳過逐位元對拆）'); }
  if (base !== null) ok('strip-leave-allow-cache 還原後與 2816206 的 Code.gs 逐位元組相同；已是舊寫法則原樣', () => {
    assert.strictEqual(strip(require('./helpers/strip-precheck-timing')(require('./helpers/strip-fx1223-clk1')(require('./helpers/strip-hol-free')(require('./helpers/strip-extra-points')(require('./helpers/strip-revoke-partial').withLock(code)))))), base);      // 12/14 核定前檢查補計時（diag/lzl-precheck-slow）：先拿掉計時再還原暫存；12/23 CLK-1（B1、F4）先換回
    assert.strictEqual(strip(base), base);
    assert(!/leaveAllowCache|LEAVE_ALLOW_CACHE/.test(strip(require('./helpers/strip-precheck-timing')(require('./helpers/strip-fx1223-clk1')(require('./helpers/strip-hol-free')(require('./helpers/strip-extra-points')(require('./helpers/strip-revoke-partial').withLock(code))))))));
  });
}
console.log('\n' + n + ' 項通過');
