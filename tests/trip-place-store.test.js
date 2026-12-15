// 出差地點跟「單位」不同時提醒（2026-12-15）。
// 起因：2026-12-12 一位總部同仁在 LINE 申請頁送出差單，出差地點選台中美村、單位停在預設（最後一次打卡）的金山，單子進了金山。
// 前端 req-line.js：tripPlaceCodes／tripPlaceCheck（純函式）、tripPlaceGuard（送出前提醒框）、tripPlaceSameAsPunch（和 storeGuard 不重複問）、tripPlaceNote（黃字）。
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(ROOT + '/req-line.js', 'utf8');
function extract(src, name) {
  const i = src.indexOf('function ' + name + '('); if (i < 0) throw new Error('找不到 ' + name);
  let d = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) { j++; break; } }
  return src.slice(i, j);
}
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓ ' + name); };
const okA = async (name, fn) => { await fn(); n++; console.log('✓ ' + name); };
const J = (x) => JSON.parse(JSON.stringify(x));

const S = (code, name, support) => ({ code, name, support });
const GF0 = S('', '小辛辣 新竹光復', false), JS = S('mztjs', '墨竹亭 新竹金山', true), MC = S('mztmc', '墨竹亭 台中美村', true),
  GF = S('mztgf', '墨竹亭 新竹光復', true), HQ = S('hq', '鼎兆元 總部', false), LZL = S('mztlzl', '墨竹亭 台北六張犁', true);

// 純函式
const fe = {};
vm.createContext(fe);
['tripPlaceCodes', 'tripPlaceCheck', 'tripPlaceSameAsPunch'].forEach((f) => vm.runInContext(extract(SRC, f), fe));

ok('地點→店代碼：六個地點的對照（光復兩家、代碼大小寫照 stores.json）', () => {
  assert.deepStrictEqual(J(fe.tripPlaceCodes('總部辦公室')), ['hq']);
  assert.deepStrictEqual(J(fe.tripPlaceCodes('新竹金山')), ['mztjs']);
  assert.deepStrictEqual(J(fe.tripPlaceCodes('台北六張犁')), ['mztlzl']);
  assert.deepStrictEqual(J(fe.tripPlaceCodes('台北瑞光')), ['mztrg']);
  assert.deepStrictEqual(J(fe.tripPlaceCodes('台中美村')), ['mztmc']);
  assert.deepStrictEqual(J(fe.tripPlaceCodes('新竹光復')), ['', 'mztgf']);
});
ok('地點→店代碼：每個代碼都真的在 tools/stores.json 裡（防大小寫寫錯）', () => {
  const codes = JSON.parse(fs.readFileSync(ROOT + '/tools/stores.json', 'utf8')).map((s) => s.code);
  ['總部辦公室', '新竹光復', '新竹金山', '台北六張犁', '台北瑞光', '台中美村'].forEach((p) => fe.tripPlaceCodes(p).forEach((c) => assert.ok(codes.indexOf(c) >= 0, p + ' → ' + c)));
});
ok('地點：其他、沒選、不認得、物件內建屬性名 → null（不對照）', () => {
  ['其他', '', undefined, null, '台中央廚', 'constructor', 'toString', '__proto__'].forEach((v) => assert.strictEqual(fe.tripPlaceCodes(v), null, String(v)));
});
ok('單位金山＋地點美村：不一致、要確認、綁了美村 → 可改送美村', () => {
  const r = J(fe.tripPlaceCheck('台中美村', JS, [GF0, JS, MC]));
  assert.strictEqual(r.mismatch, true); assert.strictEqual(r.confirm, true); assert.strictEqual(r.switchTo.code, 'mztmc');
});
ok('單位金山（支援）＋地點美村、沒綁美村 → 要確認、沒有改送捷徑', () => {
  const r = J(fe.tripPlaceCheck('台中美村', JS, [GF0, JS]));
  assert.strictEqual(r.mismatch, true); assert.strictEqual(r.confirm, true); assert.strictEqual(r.switchTo, null);
});
ok('單位總部（原單位 support:false）＋地點美村：只有提醒（mismatch）、不確認', () => {
  const r = J(fe.tripPlaceCheck('台中美村', HQ, [HQ, MC]));
  assert.strictEqual(r.mismatch, true); assert.strictEqual(r.confirm, false);
});
ok('support 沒給（舊後端 undefined）、或不是 true → 不確認（只黃字）', () => {
  assert.strictEqual(fe.tripPlaceCheck('台中美村', { code: 'mztjs', name: 'x' }, []).confirm, false);
  assert.strictEqual(fe.tripPlaceCheck('台中美村', { code: 'mztjs', name: 'x', support: 'true' }, []).confirm, false);
});
ok('兩家光復：小辛辣光復（空字串代碼）算相符，不提醒', () => {
  const r = J(fe.tripPlaceCheck('新竹光復', GF0, [GF0, JS]));
  assert.strictEqual(r.mismatch, false);
});
ok('兩家光復：墨竹亭光復 mztgf 也算相符', () => {
  assert.strictEqual(J(fe.tripPlaceCheck('新竹光復', GF, [GF0, GF])).mismatch, false);
});
ok('空字串店代碼不能用 truthy 判斷：單位金山＋地點光復、兩家光復都綁 → 不一致、要確認、沒有改送捷徑', () => {
  const r = J(fe.tripPlaceCheck('新竹光復', JS, [GF0, GF, JS]));
  assert.strictEqual(r.mismatch, true); assert.strictEqual(r.confirm, true); assert.strictEqual(r.switchTo, null); assert.strictEqual(r.bound.length, 2);
});
ok('單位金山＋地點光復、只綁小辛辣光復（空字串）一家 → 可改送，改送的代碼是空字串', () => {
  const r = J(fe.tripPlaceCheck('新竹光復', JS, [GF0, JS]));
  assert.strictEqual(r.switchTo.code, '');
});
ok('單位小辛辣光復（空字串）＋地點金山 → 不一致（空字串單位不會被當成「沒選」）；支援旗標 false → 不確認', () => {
  const r = J(fe.tripPlaceCheck('新竹金山', GF0, [GF0, JS]));
  assert.strictEqual(r.mismatch, true); assert.strictEqual(r.confirm, false);
});
ok('地點「其他」或沒選 → null，不提醒', () => {
  assert.strictEqual(fe.tripPlaceCheck('其他', JS, [GF0, JS]), null);
  assert.strictEqual(fe.tripPlaceCheck('', JS, [GF0, JS]), null);
});
ok('只綁一家且相符 → 不一致為 false', () => {
  assert.strictEqual(J(fe.tripPlaceCheck('新竹金山', JS, [JS])).mismatch, false);
  assert.strictEqual(J(fe.tripPlaceCheck('總部辦公室', HQ, [HQ])).mismatch, false);
});
ok('沒有目前單位 → null', () => { assert.strictEqual(fe.tripPlaceCheck('台中美村', null, [MC]), null); });
ok('tripPlaceSameAsPunch：地點店＝他打卡的店 → 同一件事；沒有重疊、沒給 → 不是；空字串代碼照樣比', () => {
  assert.strictEqual(fe.tripPlaceSameAsPunch(['mztmc'], ['mztmc']), true);
  assert.strictEqual(fe.tripPlaceSameAsPunch(['', 'mztgf'], ['']), true);
  assert.strictEqual(fe.tripPlaceSameAsPunch(['mztmc'], ['mztjs']), false);
  assert.strictEqual(fe.tripPlaceSameAsPunch(null, ['mztjs']), false);
  assert.strictEqual(fe.tripPlaceSameAsPunch(['mztmc'], []), false);
});

// 送出前的提醒框（tripPlaceGuard）：用假的 pgAsk 回「按了哪顆」
function mkCtx(opts) {
  const asked = [], switched = [];
  const stores = opts.stores;
  const sel = { value: '' };
  const ctx = {
    asked, switched, sel, refreshed: 0, answer: opts.answer,
    st: { init: { stores }, picked: {}, storeManual: false },
    tp: { pick: opts.pick },
    $root: { querySelector: (q) => (q === 'select.rq-store' ? sel : null) },
    E: { pgAsk: (spec) => { asked.push(J(spec)); return Promise.resolve(ctx.answer); } },
    window: { confirm: () => { throw new Error('不該用 confirm'); } },
    switchStore: (code) => { switched.push(code); },
    tripNoteRefresh: () => { ctx.refreshed++; },
    Promise, Error, String, Object, Array,
  };
  vm.createContext(ctx);
  ['tripPlaceCodes', 'tripPlaceCheck', 'tripPlaceAsk', 'tripPlaceGuard'].forEach((f) => vm.runInContext(extract(SRC, f), ctx));
  return ctx;
}
const body = { kind: 'trip', date: '2026-12-15', place: '台中美村', why: '支援' };

(async () => {
  await okA('提醒框：單位金山（支援）、地點美村、綁了美村 → 三個選項；選「改送」→ 店換成美村、picked／storeManual／下拉同步', async () => {
    const c = mkCtx({ stores: [GF0, JS, MC], pick: '台中美村', answer: 'main' });
    const g = await c.tripPlaceGuard(body, JS);
    assert.strictEqual(c.asked.length, 1);
    const q = c.asked[0];
    assert.strictEqual(q.main, '改送到「墨竹亭 台中美村」'); assert.strictEqual(q.sub, '照樣送到「墨竹亭 新竹金山」'); assert.strictEqual(q.cancel, '取消');
    assert.ok(q.msg.indexOf('出差地點是「台中美村」，但這張單會送到「墨竹亭 新竹金山」') >= 0, q.msg);
    assert.strictEqual(g.store.code, 'mztmc'); assert.strictEqual(g.merge, null);
    assert.deepStrictEqual(J(c.switched), ['mztmc']); assert.strictEqual(c.st.picked['2026-12-15'], 'mztmc'); assert.strictEqual(c.st.storeManual, true);
    assert.strictEqual(c.sel.value, '2'); assert.strictEqual(c.refreshed, 1);
  });
  await okA('提醒框：選「照樣送」→ 店不變、不切換、帶回地點店代碼給 storeGuard 合併', async () => {
    const c = mkCtx({ stores: [GF0, JS, MC], pick: '台中美村', answer: 'sub' });
    const g = await c.tripPlaceGuard(body, JS);
    assert.strictEqual(g.store.code, 'mztjs'); assert.deepStrictEqual(J(g.merge), ['mztmc']); assert.strictEqual(c.switched.length, 0);
    assert.deepStrictEqual(J(c.st.picked), {});
  });
  await okA('提醒框：取消（null）→ 丟錯、不切換', async () => {
    const c = mkCtx({ stores: [GF0, JS, MC], pick: '台中美村', answer: null });
    await assert.rejects(c.tripPlaceGuard(body, JS), /沒有送出/);
    assert.strictEqual(c.switched.length, 0);
  });
  await okA('提醒框：沒綁美村 → 只有「照樣送／取消」（main 空）', async () => {
    const c = mkCtx({ stores: [GF0, JS], pick: '台中美村', answer: 'sub' });
    const g = await c.tripPlaceGuard(body, JS);
    assert.strictEqual(c.asked[0].main, ''); assert.ok(c.asked[0].msg.indexOf('請先取消，再改最上面的單位') >= 0);
    assert.strictEqual(g.store.code, 'mztjs');
  });
  await okA('提醒框：沒綁美村時就算誤回 main 也不會切店（當作取消）', async () => {
    const c = mkCtx({ stores: [GF0, JS], pick: '台中美村', answer: 'main' });
    await assert.rejects(c.tripPlaceGuard(body, JS), /沒有送出/);
    assert.strictEqual(c.switched.length, 0);
  });
  await okA('提醒框：兩家光復都綁、地點光復、單位金山 → 不給改送捷徑，只有照樣送／取消', async () => {
    const c = mkCtx({ stores: [GF0, GF, JS], pick: '新竹光復', answer: 'sub' });
    await c.tripPlaceGuard(Object.assign({}, body, { place: '新竹光復' }), JS);
    assert.strictEqual(c.asked[0].main, '');
  });
  await okA('提醒框：地點是空字串代碼那家（只綁小辛辣光復）→ 改送後 picked 記的是空字串、切店代碼是空字串', async () => {
    const c = mkCtx({ stores: [GF0, JS], pick: '新竹光復', answer: 'main' });
    const g = await c.tripPlaceGuard(body, JS);
    assert.strictEqual(g.store.code, ''); assert.deepStrictEqual(J(c.switched), ['']); assert.strictEqual(c.st.picked['2026-12-15'], '');
  });
  await okA('不跳框：目前單位是原單位（support:false）＋地點別家', async () => {
    const c = mkCtx({ stores: [HQ, MC], pick: '台中美村', answer: 'sub' });
    const g = await c.tripPlaceGuard(body, HQ);
    assert.strictEqual(c.asked.length, 0); assert.strictEqual(g.store, HQ); assert.strictEqual(g.merge, null);
  });
  await okA('不跳框：單位與地點相符、地點是「其他」、不是出差單', async () => {
    let c = mkCtx({ stores: [GF0, JS, MC], pick: '新竹金山', answer: 'sub' });
    await c.tripPlaceGuard(body, JS); assert.strictEqual(c.asked.length, 0);
    c = mkCtx({ stores: [GF0, JS, MC], pick: '其他', answer: 'sub' });
    await c.tripPlaceGuard(body, JS); assert.strictEqual(c.asked.length, 0);
    c = mkCtx({ stores: [GF0, JS, MC], pick: '台中美村', answer: 'sub' });
    await c.tripPlaceGuard({ kind: 'ot', date: '2026-12-15' }, JS); assert.strictEqual(c.asked.length, 0);
    const g = await c.tripPlaceGuard(null, JS); assert.strictEqual(g.body, null);
  });
  await okA('沒有 pgAsk（單獨載入）→ 退回瀏覽器 confirm：先問改送、再問照樣送', async () => {
    const c = mkCtx({ stores: [GF0, JS, MC], pick: '台中美村', answer: 'sub' });
    const seq = []; c.E = {}; c.window = { confirm: (m) => { seq.push(m); return seq.length === 2; } };
    const g = await c.tripPlaceGuard(body, JS);
    assert.strictEqual(seq.length, 2); assert.strictEqual(g.store.code, 'mztjs'); assert.deepStrictEqual(J(g.merge), ['mztmc']);
  });

  // 原始碼層：接線沒有被改掉（storeGuard 規則與字句、送出流程、黃字用 textContent）
  ok('storeGuard 原字句仍在、合併只加在 confirm 條件上', () => {
    assert.ok(SRC.indexOf("'你是在' + names + '打卡，確定要送到「' + store.name + '」嗎？'") >= 0);
    assert.ok(SRC.indexOf("throw new Error('沒有送出：請在上面改成要送的店')") >= 0);
    assert.ok(/expect\.indexOf\(store\.code\) === -1 && !tripPlaceSameAsPunch\(placeCodes, expect\)/.test(SRC));
  });
  ok('送出流程：tripPlaceGuard 在 storeGuard 之前，改送後 sentStore／sentCode／lockedStore 一起換', () => {
    const i = SRC.indexOf('return tripPlaceGuard(body, sentStore)'), j = SRC.indexOf('return storeGuard(g.body, sentStore, g.merge)');
    assert.ok(i > 0 && j > i);
    const mid = SRC.slice(i, j);
    assert.ok(mid.indexOf('sentStore = g.store') >= 0 && mid.indexOf('sentCode = sentStore ? sentStore.code : null') >= 0 && mid.indexOf('st.lockedStore = sentStore') >= 0);
  });
  ok('黃字用 textContent，沒有 innerHTML 塞變數', () => {
    const f = extract(SRC, 'tripPlaceNote');
    assert.ok(f.indexOf('box.textContent = \'出差地點是「\' + tp.pick') >= 0); assert.ok(f.indexOf('innerHTML') < 0);
    assert.ok(extract(SRC, 'tripPlaceGuard').indexOf('innerHTML') < 0);
  });
  ok('請假、加班、忘打卡分頁沒有接黃字或出差提醒', () => {
    ['renderLeave', 'renderOt', 'renderMiss'].forEach((f) => { const t = extract(SRC, f); assert.ok(t.indexOf('tripPlace') < 0, f); });
  });
  console.log('\n✅ trip-place-store：' + n + ' 項通過');
})().catch((e) => { console.error('✗', e && e.stack || e); process.exit(1); });
