/**
 * 出勤資料「改了還沒儲存」的提醒（2027-01，feat/att-unsaved-bar）
 * 問題：會計手動改了格子，不知道要按「儲存工時」才會算進薪資（唯一的提示是表格最下面那顆鈕多一個圓點）。
 * 守的事：
 *   1 一改 → 底部提醒條出現；存成功 → 收起；存失敗 → 留著；重讀 → 收起
 *   2 存檔中按鈕停用、字跟原按鈕同步；寫入成功後還在重算時提醒條不先消失
 *   3 已鎖定：提醒條說不能儲存、不放按鈕；表單不是這個店月（attForeign）：不顯示
 *   4 進度條第 4 格在有未存修改時寫「有修改沒存」
 *   5 格子「未儲存」的比對：跟上次讀到／存好的值比
 *   6 存檔中（送出到重算結束）出勤資料整頁鎖住；成功、失敗、提早 return、丟例外都解鎖
 * 前端函式直接從 payroll.html 抓來跑，畫面用最小的假元素。資料全部虛構。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + g + '\n   應為 ' + w); }
};
const ok = (c, m) => eq(!!c, true, m);

function grabFn(head) {
  const i = HTML.indexOf(head);
  if (i < 0) return '';   // 改動前沒有的函式：留空，讓下面的斷言逐條失敗
  let d = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) { if (HTML[k] === '{') d++; else if (HTML[k] === '}') { d--; if (!d) return HTML.slice(i, k + 1); } }
  throw new Error('括號沒配對 ' + head);
}

function el(o) {
  const c = new Set();
  return Object.assign({ hidden: false, disabled: false, textContent: '', title: '', offsetHeight: 60,
    classList: { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x), toggle: (x, f) => { if (f) c.add(x); else c.delete(x); } },
    querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 0, bottom: 0 }) }, o || {});
}
const defer = () => { let res; const p = new Promise((r) => { res = r; }); return { p, res }; };
const tick = () => new Promise((r) => setImmediate(r));

function page() {
  const els = { saveAttBtn: el({ textContent: '儲存工時' }), attBar: el({ hidden: true }), attBarBtn: el(), attBarTxt: el(), attTbl: el(), supList: el(), 'p-att': el({ inert: false }) };
  const vars = {};
  const root = el({ style: { setProperty: (k, v) => { vars[k] = v; } } });
  const ctx = {
    console, Promise, JSON, Object, Array, String, Number, Math, setTimeout: (f) => { ctx.__timers.push(f); return 0; }, __timers: [],
    $: (id) => els[id] || null,
    document: { documentElement: root, activeElement: null, querySelector: () => null },
    window: { scrollBy() {} },
    n: (v) => Number(v) || 0, ym: () => ctx.__ym, __ym: '2026-11',
    STORE: 'SSLGF', STATUS: 'draft', ATT: {}, ATT0: {}, ATT_FMT: 2, ATT_VER: 'v1', ATT_KEY: 'SSLGF|2026-11', XSUP_FROM: '2026-11', CUST_VER: '',
    MASTER: [{ emp_id: 'E1', name: '林測一' }], STORE_LIST: [], AF: [['hours', '本店核定時數'], ['extra_ot', '額外加班 H']],
    loadingStop: () => false, dataStop: (f) => f, supCrossBlock: () => false, scopeLimited: () => false, toast: (t, bad) => ctx.__toasts.push([t, !!bad]), __toasts: [],
    customOn: () => false, customApply: () => {}, renderAtt: () => {}, attGuardUi: () => {}, writeFence: () => {}, calcPend: () => {},
    topUiSoon: () => { ctx.__top++; }, __top: 0, calcFailed: () => false,
    attQtrList: () => [], attSavePayload: (a) => JSON.parse(JSON.stringify(a)), attAfterSave: () => {}, supIsAuto: (s) => s.auto === true,
  };
  vm.createContext(ctx);
  const src = ['let ATT_DIRTY=false, ATT_SAVED={}, ATT_ROWS=[], ATT_SUP=[];',
    'const attForeign=()=>ATT_KEY!==STORE+"|"+ym(); const ATT_FOREIGN_MSG="讀取失敗";',
  ].concat([
    'function markAttDirty()', 'function attBtnIdle(b)', 'function clearAttDirty()', 'function attClone(o)', 'function attFmtFrom(r)', 'function attFw()',
    'async function loadAtt()', 'async function saveAtt()',
    'function attSavedSet(o)', 'function attLock(on)', 'function attSupManual(A)', 'function attSupSig(s)', 'function attSupNew(id)', 'function attOwnCustomSig(A,g)',
    'function attCellChanged(id,k)', 'function attMarkCells()', 'function attBarSync()', 'function attDirtyUi()',
  ].map(grabFn)).join('\n');
  vm.runInContext(src, ctx);
  const R = (code) => vm.runInContext(code, ctx);
  return { ctx, els, root, vars, R,
    locked: () => [els['p-att'].inert, els['p-att'].classList.contains('att-saving')],
    bar: () => ({ show: !els.attBar.hidden, btn: els.attBarBtn.hidden ? null : els.attBarBtn.textContent, off: !!els.attBarBtn.disabled }),
    load: async (inputs) => { ctx.post = async () => ({ ok: true, inputs: JSON.parse(JSON.stringify(inputs)), att_fmt: 2, att_ver: 'v1' }); await R('loadAtt()'); },
    edit: (k, v) => { ctx.ATT.E1 = ctx.ATT.E1 || {}; ctx.ATT.E1[k] = v; R('markAttDirty()'); },
    changed: (k) => R('typeof attCellChanged==="function"?attCellChanged("E1",' + JSON.stringify(k) + '):null'),
  };
}
const ROW = { E1: { hours: 160, extra_ot: 0, wage_override: 0, dorm_override: '', full_attend: false, custom_add_label: '', custom_add_amt: 0, support: [] } };

(async () => {
  /* 1 編輯 → 出現；重讀 → 收起 */
  let p = page(); await p.load(ROW);
  eq(p.bar().show, false, '剛讀進來：沒有提醒條');
  p.edit('extra_ot', 2);
  eq(p.bar(), { show: true, btn: '儲存工時', off: false }, '改一格：提醒條出現、有「儲存工時」鈕');
  ok(/還沒儲存.*才會算進薪資/.test(p.els.attBarTxt.textContent), '提醒條文字說明要按儲存工時');
  ok(p.root.classList.contains('att-bar-on') && p.vars['--att-bar-h'] === '60px', '頁面底部留白、#msg 讓位用的高度有設');
  ok(p.ctx.__top > 0, '有通知進度條重畫');
  await p.load(ROW);
  eq([p.bar().show, p.root.classList.contains('att-bar-on')], [false, false], '重讀：提醒條收起、留白拿掉');

  /* 2 存檔成功：存取中 → 重算中仍在 → ✓ 後收起 */
  p = page(); await p.load(ROW); p.edit('extra_ot', 2);
  const w = defer(), c = defer();
  p.ctx.wpost = () => w.p; p.ctx.doCalc = () => c.p;
  const done = p.R('saveAtt()');
  eq(p.bar(), { show: true, btn: '存取中…', off: true }, '存檔中：提醒條的鈕停用、字跟原按鈕一樣');
  w.res({ ok: true, count: 1, att_ver: 'v2' }); await tick();
  eq(p.bar(), { show: true, btn: '存取中…', off: true }, '寫入成功、還在重算：提醒條還在（跟原按鈕同步）');
  c.res(true); await done;
  eq([p.els.saveAttBtn.textContent, p.bar().show], ['✓ 存檔完成', false], '✓ 存檔完成：提醒條收起');
  eq(p.changed('extra_ot'), false, '存好後這一格不再算「未儲存」');
  p.ctx.__timers.forEach((f) => f());
  eq(p.bar().show, false, '按鈕恢復後提醒條仍是收起的');

  /* 3 存檔失敗：留著、可再按 */
  p = page(); await p.load(ROW); p.edit('extra_ot', 2);
  p.ctx.wpost = async () => ({ ok: false, message: '忙碌' }); p.ctx.doCalc = async () => true;
  await p.R('saveAtt()');
  eq(p.bar(), { show: true, btn: '儲存工時', off: false }, '儲存失敗：提醒條留著、鈕可再按');
  eq(p.changed('extra_ot'), true, '儲存失敗：那一格仍算「未儲存」');

  /* 3b 寫入成功但重算沒完成：工時已存 → 收起 */
  p = page(); await p.load(ROW); p.edit('extra_ot', 2);
  p.ctx.wpost = async () => ({ ok: true, count: 1 }); p.ctx.doCalc = async () => false; p.ctx.calcFailed = () => true;
  await p.R('saveAtt()');
  eq(p.bar().show, false, '工時已存、只有重算沒完成：提醒條收起（另有提示請按重新計算）');

  /* 4 清掉未存（切月份確認放棄） */
  p = page(); await p.load(ROW); p.edit('extra_ot', 2); p.R('clearAttDirty()');
  eq(p.bar().show, false, '放棄修改（clearAttDirty）：提醒條收起');

  /* 5 已鎖定、表單不是這個店月 */
  p = page(); await p.load(ROW); p.ctx.STATUS = 'final'; p.edit('extra_ot', 2);
  eq([p.bar().show, p.bar().btn], [true, null], '已鎖定：提醒條在、不放按不了的按鈕');
  ok(/已鎖定.*請先解鎖/.test(p.els.attBarTxt.textContent), '已鎖定：說明要先解鎖');
  p.ctx.STATUS = 'draft'; p.R('typeof attBarSync==="function"&&attBarSync()');
  eq(p.bar().btn, '儲存工時', '解鎖後按鈕回來');
  p.ctx.__ym = '2026-12'; p.R('typeof attBarSync==="function"&&attBarSync()');
  eq(p.bar().show, false, '表單不是畫面上這個店月：不顯示提醒條');

  /* 6 格子比對 */
  p = page(); await p.load(ROW);
  eq(['hours', 'wage_override', 'dorm_override', 'full_attend', 'custom_add', 'support'].map(p.changed), [false, false, false, false, false, false], '沒改：每一類都不算未儲存');
  p.edit('dorm_override', 0); eq(p.changed('dorm_override'), true, '宿舍費空白改成 0 算改過');
  p.edit('dorm_override', ''); eq(p.changed('dorm_override'), false, '改回空白就不算');
  p.edit('full_attend', true); eq(p.changed('full_attend'), true, '勾選');
  p.edit('custom_add_label', '獎勵'); eq(p.changed('custom_add'), true, '自訂加薪（2026-11 以前存在工時列）');
  p.edit('support', [{ code: 'SSLHQ', store: '測試二店', hours: 8, rate: 200, amount: '' }]); eq(p.changed('support'), true, '新增跨店支援列');
  p.ctx.customOn = () => true; p.ctx.customChanged = (id, g) => g === 'ded';
  eq([p.changed('custom_add'), p.changed('custom_ded')], [false, true], '2026-12 起自訂加扣用 customChanged 判斷');

  /* 7 存檔中鎖住出勤資料 */
  const ON = [true, true], OFF = [false, false];
  p = page(); await p.load(ROW); p.edit('extra_ot', 2);
  eq(p.locked(), OFF, '還沒按存檔：沒鎖');
  const w2 = defer(), c2 = defer();
  p.ctx.wpost = () => w2.p; p.ctx.doCalc = () => c2.p;
  const done2 = p.R('saveAtt()');
  eq(p.locked(), ON, '送出中：鎖住');
  w2.res({ ok: true, count: 1 }); await tick();
  eq(p.locked(), ON, '寫入成功、重算中：還鎖著');
  c2.res(true); await done2;
  eq(p.locked(), OFF, '存成功：解鎖');

  p = page(); await p.load(ROW); p.edit('extra_ot', 2);
  p.ctx.wpost = async () => ({ ok: false, message: '忙碌' }); await p.R('saveAtt()');
  eq([p.locked(), p.bar().show], [OFF, true], '存失敗（提早 return）：解鎖、提醒條還在');

  p = page(); await p.load(ROW); p.edit('extra_ot', 2);
  p.ctx.wpost = async () => { throw new Error('斷線'); };
  let err = ''; await p.R('saveAtt()').catch((e) => { err = e.message; });
  eq([err, p.locked(), p.bar()], ['斷線', OFF, { show: true, btn: '儲存工時', off: false }], 'post 丟例外：例外照樣往外丟、解鎖、鈕可再按、提醒條還在');

  p = page(); await p.load(ROW); p.edit('extra_ot', 2);
  p.ctx.wpost = async () => ({ ok: true, count: 1 }); p.ctx.doCalc = async () => { throw new Error('重算壞了'); };
  await p.R('saveAtt()').catch(() => {});
  eq([p.locked(), p.els.saveAttBtn.disabled], [OFF, false], '重算丟例外：解鎖、鈕放開');

  p = page(); await p.load(ROW); p.edit('extra_ot', 2);
  p.ctx.attQtrList = () => ['林測一「額外加班 H」填 2.1']; p.ctx.wpost = async () => { throw new Error('不該送出'); };
  await p.R('saveAtt()');
  eq([p.locked(), p.bar().show], [OFF, true], '時數格式不合（鎖住之後才 return）：解鎖、提醒條還在');

  /* 會改工時的入口都在被鎖的那一塊裡 */
  const panel = HTML.slice(HTML.indexOf('<section class="panel" id="p-att">'), HTML.indexOf('<section class="panel" id="p-emp">'));
  ok(['id="supWarn"', 'id="attTbl"', 'id="supList"', 'onclick="clearAtt()"', 'id="saveAttBtn"'].every((x) => panel.includes(x)), '表格、跨店支援、差異決定、清除鈕、儲存鈕都在出勤資料分頁裡');

  /* 8 進度條第 4 格 */
  const s = vm.createContext({});
  vm.runInContext(grabFn('function stepStates(S)'), s);
  const att = (S) => { const x = s.stepStates(S).find((y) => y.id === 'att'); return [x.text, x.cls]; };
  eq(att({ fresh: true, attDirty: true }), ['有修改沒存', 'wn'], '進度條：有未存修改');
  eq(att({ fresh: true, status: 'final', attDirty: true }), ['有修改沒存', 'wn'], '進度條：已鎖定但有未存修改也寫出來');
  eq(att({ fresh: true, status: 'final', attDirty: false }), ['已核定', 'ok'], '進度條：沒有未存修改照舊');
  ok(/attDirty:[^\n]*ATT_DIRTY/.test(grabFn('function stepsInput()')), '進度條的資料來源讀 ATT_DIRTY');

  /* 9 版面 */
  ok(/id="attBar"[^>]*hidden/.test(HTML) && /id="attBarBtn" onclick="saveAtt\(\)"/.test(HTML), '提醒條預設收起、按鈕呼叫同一支 saveAtt');
  ok(/@media print\{#attBar\{display:none!important\}/.test(HTML), '列印時不印提醒條');
  ok(/html\.att-bar-on #msg\{bottom:calc\(var\(--att-bar-h/.test(HTML), '#msg 在提醒條上方');
  ok(/data-short="[^"]*改完要按「儲存工時」/.test(HTML), '表格上方短說明有寫要按儲存工時');

  console.log(`\n${fail ? '❌' : '✅'} ${pass} 過、${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('✗ 中斷：' + (e && e.stack || e)); process.exit(1); });
