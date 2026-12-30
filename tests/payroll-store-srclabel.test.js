/* 薪酬頁「門市設定」打卡來源小標籤與上方提醒（2026-12-24）——不開瀏覽器；真的按按鈕的版本是 tests/ui/payroll-b6-ui-e2e.py 的 7b (6)。
 * #369 的 stSsFlush 會把顯示中、還沒 onchange 的字寫回 STORE_LIST，但小標籤與提醒沒跟著換；本測試用假 DOM 實跑 stSsFlush／stSsMaskAll／stSsSync，驗：
 *   ①寫回資料後，同一列小標籤的文字與樣式、上方提醒跟實際值一致（含清空→未設定、補上→已設定）
 *   ②#369 的保證不變：遮住的格子不讀、遮罩文字不會被寫回；切離分頁全部遮回；STORE_LIST 內容只被改到該改的那一欄
 *   ③stSsSync 與 stSsFlush 共用同一個換小標籤的函式、同一個重算提醒的函式（原始碼檢查）；輸入框 onchange 先寫 STORE_LIST 再呼叫 stSsSync（原始碼＋把那段 onchange 實跑）；saveStores 與 renderStores 的寫入面沒有被動到 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra))); };
function fnSrc(name) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(H);
  if (!m) return '';
  let d = 0, j = H.indexOf('{', m.index);
  for (; j < H.length; j++) { if (H[j] === '{') d++; else if (H[j] === '}' && --d === 0) break; }
  return H.slice(m.index, j + 1);
}

// ── 假 DOM：一列＝{chip, inp, wrap, mask, btn}；wrap.classList 記 masked ──
function mkClass(init) { const s = new Set(init); return { add: c => s.add(c), remove: c => s.delete(c), contains: c => s.has(c), toggle(c, on) { on ? s.add(c) : s.delete(c); } }; }
function mkRow(store, shown) {
  const r = { store };
  r.chip = { textContent: '', className: '' };
  r.inp = { value: store.clock_ss_id == null ? '' : store.clock_ss_id };
  r.mask = { textContent: '（遮罩原字）' };
  r.btn = { textContent: shown ? '隱藏' : '顯示／修改' };
  r.wrap = { classList: mkClass(shown ? [] : ['masked']), querySelector(q) { return q === 'input' ? r.inp : q === '.st-mask' ? r.mask : q === '.st-ssbtn' ? r.btn : null; } };
  r.grp = { querySelector(q) { return q === '.st-src' ? r.chip : q === '.st-ss:not(.masked) input' ? (r.wrap.classList.contains('masked') ? null : r.inp) : null; } };
  return r;
}
function setup(stores, shownFlags) {
  const rows = stores.map((s, i) => mkRow(s, shownFlags[i]));
  const warnHost = { insertBefore(el) { env.els.storeWarn = el; } };
  const tbl = { id: 'storeTbl', parentNode: { parentNode: warnHost, nextSibling: null }, querySelectorAll: q => q === '.st-grp' ? rows.map(r => r.grp) : [] };
  const env = { els: { storeTbl: tbl }, rows };
  const ctx = {
    STORE_LIST: stores, ST_ROWS: stores.slice(), ST_SHOW: new WeakSet(), esc: s => String(s),
    $: id => env.els[id] || null,
    document: { createElement: () => ({ style: {}, className: '', id: '', innerHTML: '' }), querySelectorAll: q => q === '#storeTbl .st-ss' ? rows.map(r => r.wrap) : [] },
  };
  vm.createContext(ctx);
  vm.runInContext(['ssMask', 'stSrcView', 'stWarnRefresh', 'stSsSync', 'stSsFlush', 'stSsMaskAll'].map(fnSrc).join('\n') + '\nthis.ST_SHOW=ST_SHOW;', ctx);
  return { ctx, rows, env };
}
const mkStores = () => [
  { code: 'A1', name: '示範一店', clock_ss_id: '' },
  { code: 'A2', name: '示範二店', clock_ss_id: 'DEMO-FAKE-ID-AAAA-1111' },
  { code: 'A3', name: '示範三店', clock_ss_id: 'DEMO-FAKE-ID-BBBB-2222' },
];
const chipOf = r => r.chip.textContent + '|' + r.chip.className;
const ON = '已設定|tag st-src st-src-on', OFF = '未設定|tag st-src st-src-off';

console.log('══ ① stSsFlush 寫回資料後，小標籤與提醒跟著換 ══');
{
  const S = mkStores(); const { ctx, rows, env } = setup(S, [true, true, false]);
  rows[1].inp.value = '';                         // 第 2 家顯示中、清空但沒 onchange
  rows[0].inp.value = 'DEMO-FAKE-ID-NEW-9999';     // 第 1 家顯示中、補上但沒 onchange
  rows[2].inp.value = '';                         // 第 3 家是遮住的：就算輸入框被改也不能讀
  ctx.stSsFlush();
  ok(S[0].clock_ss_id === 'DEMO-FAKE-ID-NEW-9999' && S[1].clock_ss_id === '' && S[2].clock_ss_id === 'DEMO-FAKE-ID-BBBB-2222', 'flush 寫回：顯示中的兩列照輸入框、遮住的那列不動', S.map(x => x.clock_ss_id));
  ok(chipOf(rows[0]) === ON, '第 1 家補上 → 小標籤「已設定」＋ st-src-on', chipOf(rows[0]));
  ok(chipOf(rows[1]) === OFF, '第 2 家清空 → 小標籤「未設定」＋ st-src-off', chipOf(rows[1]));
  ok(chipOf(rows[2]) === '|', '遮住的第 3 家：小標籤沒被碰', chipOf(rows[2]));
  const w = env.els.storeWarn;
  ok(w && w.style.display === '' && w.innerHTML.indexOf('示範二店') > 0 && w.innerHTML.indexOf('示範一店') < 0 && w.innerHTML.indexOf('示範三店') < 0, '上方提醒只列出沒填的「示範二店」（第一家不列）', w && w.innerHTML);
}
{
  const S = mkStores(); S[1].clock_ss_id = ''; const { ctx, rows, env } = setup(S, [false, true, false]);
  ctx.stSsSync({ value: '', closest: () => null }, 1);   // 先讓提醒出現
  ok(env.els.storeWarn && env.els.storeWarn.style.display === '', '前置：提醒出現（第 2 家沒填）');
  rows[1].inp.value = 'DEMO-FAKE-ID-FILL-0001'; ctx.stSsFlush();
  ok(S[1].clock_ss_id === 'DEMO-FAKE-ID-FILL-0001' && chipOf(rows[1]) === ON && env.els.storeWarn.style.display === 'none', '補上後：小標籤「已設定」、提醒收起', [chipOf(rows[1]), env.els.storeWarn.style.display]);
}

console.log('══ ② #369 的保證不變（切離分頁）══');
{
  const S = mkStores(); const { ctx, rows } = setup(S, [true, true, true]);
  ctx.ST_SHOW.add(S[1]);
  rows[1].inp.value = '';  rows[0].inp.value = 'DEMO-FAKE-ID-TYPED-5555';
  ctx.stSsMaskAll();
  ok(rows.every(r => r.wrap.classList.contains('masked') && r.btn.textContent === '顯示／修改'), 'stSsMaskAll：全部遮回、按鈕字樣回「顯示／修改」');
  ok(S[0].clock_ss_id === 'DEMO-FAKE-ID-TYPED-5555' && S[1].clock_ss_id === '' && S[2].clock_ss_id === 'DEMO-FAKE-ID-BBBB-2222', '打到一半的字寫回資料（沒送出的字不丟）', S.map(x => x.clock_ss_id));
  ok(chipOf(rows[0]) === ON && chipOf(rows[1]) === OFF, '切離分頁後回來：小標籤與資料一致', [chipOf(rows[0]), chipOf(rows[1])]);
  ok(rows[0].mask.textContent === ssMaskExpect('DEMO-FAKE-ID-TYPED-5555') && rows[1].mask.textContent.indexOf('未設定') === 0, '遮罩文字依新值重算（只露結尾 4 碼／未設定）', [rows[0].mask.textContent, rows[1].mask.textContent]);
  ok(rows.every(r => r.mask.textContent.indexOf('DEMO-FAKE') < 0), '遮罩文字不含完整 ID');
}
function ssMaskExpect(v) { return v.length > 8 ? '已設定・結尾 ' + v.slice(-4) : '已設定'; }
{
  // 全部遮住時 flush 什麼都不寫：就算遮罩文字（不是輸入框）長得像值，也不會被寫回
  const S = mkStores(); const { ctx, rows, env } = setup(S, [false, false, false]);
  const before = JSON.stringify(S); rows.forEach(r => { r.inp.value = '被改過但遮住'; });
  ctx.stSsFlush();
  ok(JSON.stringify(S) === before && rows.every(r => chipOf(r) === '|') && !env.els.storeWarn, '全部遮住：資料、小標籤、提醒都不動');
}
{
  // 值沒變：不寫、不動提醒
  const S = mkStores(); const { ctx, rows, env } = setup(S, [true, true, true]);
  ctx.stSsFlush();
  ok(rows.every(r => chipOf(r) === '|') && !env.els.storeWarn, '顯示中但值沒變：不寫、不換小標籤、不產生提醒');
}

console.log('══ ③ 共用同一段、寫入面沒動（原始碼）══');
{
  const sync = fnSrc('stSsSync'), flush = fnSrc('stSsFlush'), rs = fnSrc('renderStores'), ssv = fnSrc('saveStores');
  ok(/stSrcView\(/.test(sync) && /stSrcView\(/.test(flush), 'stSsSync 與 stSsFlush 都呼叫 stSrcView（同一段換小標籤）');
  ok(/stWarnRefresh\(\)/.test(sync) && /stWarnRefresh\(\)/.test(flush) && /stWarnRefresh\(\)/.test(rs), 'stSsSync、stSsFlush、renderStores 都呼叫 stWarnRefresh（同一段算提醒）');
  ok((H.match(/chip\.className=/g) || []).length === 1 && (H.match(/warn\.innerHTML=/g) || []).length === 1, '換樣式與提醒文字的程式各只剩一份');
  ok(/s\.clock_ss_id=inp\.value;/.test(flush) && (flush.match(/\.clock_ss_id\s*=[^=]/g) || []).length === 1, 'flush 對資料只有一處寫入（STORE_LIST 內容的寫法與 #369 相同）');
  ok(/const r=await wpost\('payroll_store_set',\{stores:STORE_LIST\}\);/.test(ssv) && ssv.indexOf('stSs') < 0 && ssv.indexOf('stWarn') < 0, 'saveStores：送出的仍是整張 STORE_LIST，函式內沒碰任何顯示輔助函式');
  // 輸入框 onchange 的順序：一定要「先把值寫進 STORE_LIST、再呼叫 stSsSync」——stSsSync 會馬上重算上方提醒，順序反了提醒會拿舊值算（慢一拍）。
  const onch = (rs.match(/onchange="[^"]*"/g) || []).filter(a => a.indexOf('stSsSync(') >= 0);
  ok(onch.length === 1 && onch[0] === 'onchange="STORE_LIST[${i}][\'${k}\']=this.value;stSsSync(this,${i})"', 'renderStores 裡打卡試算表 ID 輸入框的 onchange 只有一個，且寫法是「先寫 STORE_LIST、再 stSsSync」（原始碼）', onch);
  {   // 同一段 onchange 真的跑一次：資料改成空白後，上方提醒必須立刻列出該店（順序反了這裡會是「沒提醒」）
    const S = mkStores(); const { ctx, env } = setup(S, [false, true, false]);
    const code = (onch[0] || 'onchange=""').slice('onchange="'.length, -1).replace(/\$\{i\}/g, '1').replace(/\$\{k\}/g, 'clock_ss_id');
    vm.runInContext('(function(){' + code + '})', ctx).call({ value: '', closest: () => null });
    ok(S[1].clock_ss_id === '' && env.els.storeWarn && env.els.storeWarn.style.display === '' && env.els.storeWarn.innerHTML.indexOf('示範二店') > 0, 'onchange 實跑：清空後資料已是空白、上方提醒馬上列出「示範二店」（提醒沒有慢一拍）', env.els.storeWarn && env.els.storeWarn.innerHTML);
  }
  ok(/stSsFlush\(\);\n\s*const more=/.test(rs), 'renderStores 一開頭仍先 stSsFlush');
  ok(/if\(b\.dataset\.p!=='cfg'\) stSsMaskAll\(\);/.test(H), '離開參數設定分頁仍呼叫 stSsMaskAll');
}
console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' 過、' + fail + ' 失敗'); process.exit(fail ? 1 : 0);
