/* 總部同仁不到場選任何店：申請頁 req-line.js（設計 design.md 第 8 節 C、測試 F1–F7）。
 * 載入真的 req-line.js 到一個最小的假 DOM（只夠畫「我的申請」分頁與上面的店別下拉），假後端依 action 回應。
 * 改版前（c0b6545）的 req-line.js 用同一套假 DOM、同一個情境跑一次，整個畫面逐字比對（取不到那個 commit 時只略過逐字比對）。
 * 跑法：node tests/req-line-hqjoin.test.js（不用瀏覽器）。 */
'use strict';
const assert = require('assert');
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..');
const NEW_SRC = fs.readFileSync(path.join(ROOT, 'req-line.js'), 'utf8');
const BASE_COMMIT = 'c0b6545';
const BASE_SRC = (() => {
  try { return require('child_process').execFileSync('git', ['-C', ROOT, 'show', BASE_COMMIT + ':req-line.js'], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { return null; }
})();
if (!BASE_SRC) console.log('（取不到 ' + BASE_COMMIT + '，略過與改版前逐字比對）');
const TAIL = 'window.ReqLine = { open: open };';
const HUB = 'https://hub.test/exec';
let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log('✓ ' + name); };
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(0); };

/* ── 最小假 DOM ── */
let ROOT_NODE;
class Node_ {
  constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.attrs = {}; this.listeners = {}; this.parentNode = null; this.dataset = {}; this._value = undefined; this.hidden = false; this.nodeType = 1; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
  appendChild(c) { if (c.parentNode) c.parentNode.children = c.parentNode.children.filter((x) => x !== c); c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c) { this.appendChild(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.children = [{ nodeType: 3, textContent: String(v), parentNode: this }]; }
  set innerHTML(v) { this.children = []; }
  get innerHTML() { return this.html(); }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = String(v); }
  get isConnected() { let x = this; while (x.parentNode) x = x.parentNode; return x === ROOT_NODE; }
  contains(x) { while (x) { if (x === this) return true; x = x.parentNode; } return false; }
  get options() { return this.children.flatMap((c) => (c.tagName === 'OPTGROUP' ? c.children : [c])).filter((c) => c.tagName === 'OPTION'); }
  get selectedIndex() { const o = this.options; const i = o.findIndex((x) => 'selected' in x.attrs); return i >= 0 ? i : 0; }
  get value() { if (this._value !== undefined) return this._value; const o = this.options[this.selectedIndex]; return o ? o.attrs.value : ''; }
  set value(v) { this._value = String(v); }
  fire(ev) { (this.listeners[ev] || []).slice().forEach((f) => f({ target: this, type: ev })); }
  walk(fn) { fn(this); this.children.forEach((c) => { if (c.walk) c.walk(fn); }); }
  matches(sel) {
    const m = /^([a-z]*)((?:\.[\w-]+)*)$/.exec(sel); if (!m) throw new Error('假 DOM 不支援選擇器 ' + sel);
    if (m[1] && this.tagName !== m[1].toUpperCase()) return false;
    const cls = (this.attrs.class || '').split(/\s+/); return m[2].split('.').filter(Boolean).every((c) => cls.indexOf(c) >= 0);
  }
  querySelectorAll(sel) { const out = []; this.walk((x) => { if (x !== this && x.nodeType === 1 && x.matches(sel)) out.push(x); }); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  html() {
    const a = Object.keys(this.attrs).sort().map((k) => ' ' + k + '="' + this.attrs[k] + '"').join(''), t = this.tagName.toLowerCase();
    return '<' + t + a + '>' + this.children.map((c) => (c.nodeType === 3 ? c.textContent : c.html())).join('') + '</' + t + '>';
  }
}

const STORES_DEF = [['', '小辛辣 新竹光復'], ['hq', '鼎兆元 總部'], ['mztjs', '墨竹亭 新竹金山'], ['mztrg', '墨竹亭 新竹瑞光'], ['mztwx', '墨竹亭 新竹文心']].map((x) => ({ code: x[0], name: x[1] }));
const S = {
  hqHome: { code: 'hq', name: '鼎兆元 總部', emp_id: 'H01', emp_name: '測試甲', support: false },
  hqSup: { code: 'hq', name: '鼎兆元 總部', emp_id: 'H09', emp_name: '測試丙', support: true },
  js: { code: 'mztjs', name: '墨竹亭 新竹金山', emp_id: 'J1', emp_name: '測試甲', support: true },
  jsHome: { code: 'mztjs', name: '墨竹亭 新竹金山', emp_id: 'J9', emp_name: '測試丙', support: false },
  rg: { code: 'mztrg', name: '墨竹亭 新竹瑞光', emp_id: 'R1', emp_name: '測試甲', support: true },
  gf: { code: '', name: '小辛辣 新竹光復', emp_id: 'G1', emp_name: '測試甲', support: true },
};
const LT = { common: ['事假'], special: [] };

/** 建一個載入 req-line.js 的沙盒。opts: {src, stores（init 回的店別）, more（more 回應）, join（join 回應）, initAfterJoin, flag（HQ_LEAVE_HOME_ONLY）, confirm, postThrow(body)} */
function load(opts) {
  let code = opts.src || NEW_SRC;
  if (opts.flag !== undefined && /var HQ_LEAVE_HOME_ONLY = (true|false);/.test(code)) code = code.replace(/var HQ_LEAVE_HOME_ONLY = (true|false);/, 'var HQ_LEAVE_HOME_ONLY = ' + opts.flag + ';');
  const calls = [], alerts = [], confirms = [];
  ROOT_NODE = new Node_('div');
  const reqView = new Node_('div'); ROOT_NODE.appendChild(reqView);
  let joined = false;
  const reply = (url, body) => {
    calls.push({ url, action: body.action, body });
    switch (body.action) {
      case 'line_hub_req_init': return { ok: true, lite: true, stores: opts.stores, punch_store: null, leave_types: LT, comp: null, quota: [] };
      case 'line_hub_req_quota': return { ok: true, quota: [], comp: null };
      case 'req_info': return { ok: true, requests: [], seg2_kinds: [], day: null };
      case 'line_hub_req_more': return opts.more === undefined ? { ok: false, error: 'unknown_action' } : opts.more;
      case 'line_hub_attach_put': return { ok: true, attach_id: 'A1' };
      case 'req_attach': return { ok: true };
      case 'req_submit': return { ok: true, request: { id: 'Q1', kind: 'leave' }, summary: '事假 8 小時' };
      case 'line_hub_req_join': { const r = opts.join; if (r && r.ok === true) joined = true; return (r && r.ok === true && opts.initAfterJoin) ? Object.assign({ stores: opts.initAfterJoin }, r) : r; }   // initAfterJoin＝加入回應帶的最新店別清單（j.stores）
    }
    return { ok: false, error: 'unknown_action' };
  };
  const E = { HUB_API: HUB, MINI_REQ_API: '', REQ_MIRROR: false, STORES: STORES_DEF,
    storeApi: (d) => 'https://store.test/' + (d.code || 'gf'), relogin: () => 'stuck',
    post: (url, body) => {
      if (opts.postThrow && opts.postThrow(body)) return Promise.reject(new Error('連不上'));
      const hold = opts.hold && opts.hold[body.action];   // 暫緩某個動作的回應：hold[action] = Promise（放行後才回）
      return hold ? hold.then(() => reply(url, body)) : Promise.resolve(reply(url, body));
    },
    readRetry: (url, body) => Promise.resolve(reply(url, body)) };
  const document = { createElement: (t) => new Node_(t), createTextNode: (t) => ({ nodeType: 3, textContent: String(t), parentNode: null }),
    getElementById: (id) => (id === 'reqView' ? reqView : null), activeElement: null, body: ROOT_NODE };
  const store = {};
  const sb = { window: { ClockLineEnv: E, addEventListener() {}, confirm: (m) => { confirms.push(m); return opts.confirm === undefined ? true : opts.confirm; } },
    document, console, Promise, setTimeout, clearTimeout, Date, Math, JSON, String, Number, Object, Array, RegExp, Error, parseInt, parseFloat, isNaN, isFinite,
    alert: (m) => { alerts.push(m); }, confirm: (m) => sb.window.confirm(m),
    FileReader: class { readAsDataURL() { setTimeout(() => { this.result = 'data:application/pdf;base64,AA=='; this.onload(); }, 0); } },
    URLSearchParams, Blob: function () {}, navigator: {}, fetch: () => Promise.resolve(), location: { hostname: 'x.github.io', search: '' },
    liff: { getIDToken: () => 'TOK', getDecodedIDToken: () => ({ sub: 'U1' }), isInClient: () => false },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } } };
  sb.window.window = sb.window;
  vm.createContext(sb);
  if (code.indexOf(TAIL) < 0) throw new Error('req-line.js 檔尾的寫法變了，請更新這支測試的出口');
  vm.runInContext(code.replace(TAIL, TAIL + ' window.__t = { st: st, homeOnlyBlock: typeof homeOnlyBlock === "function" ? homeOnlyBlock : null, moreList: typeof moreList === "function" ? moreList : null, submitBtn: submitBtn, proofBox: proofBox };'), sb, { filename: 'req-line.js' });
  return { sb, reqView, calls, alerts, confirms, store, T: sb.window.__t, open: (o) => sb.window.ReqLine.open(Object.assign({ tab: 'mine' }, o || {})) };
}
const sel = (c) => c.reqView.querySelector('select.rq-store');
const selText = (c) => { const s = sel(c); return s.options[s.selectedIndex].textContent; };
const optTexts = (c) => sel(c).options.map((o) => o.textContent);
const choose = (c, v) => { const s = sel(c); s.value = v; s.fire('change'); };
const actions = (c) => c.calls.map((x) => x.action);
const gcalls = (c, a) => c.calls.filter((x) => x.action === a);
const baseHtml = async (stores) => { const b = load({ src: BASE_SRC, stores }); b.open(); await settle(); return b.reqView.html(); };

(async () => {
  /* F1：沒有總部原單位列 → 不送 more，下拉跟改版前逐字相同 */
  await ok('F1 沒有總部原單位列（門市原單位、總部只是支援列、舊後端沒有 support 欄位）：不送 line_hub_req_more，畫面與改版前逐字相同', async () => {
    const cases = { 門市兩家: [S.jsHome, S.hqSup], 總部支援列在前: [S.hqSup, S.jsHome], 只綁門市: [S.jsHome],
      舊後端沒有support欄位: [{ code: 'hq', name: '鼎兆元 總部', emp_id: 'H01', emp_name: '測試甲' }, S.js] };
    for (const k of Object.keys(cases)) {
      const c = load({ stores: cases[k], more: { ok: true, more: [{ code: 'mztrg', name: '墨竹亭 新竹瑞光' }] } }); c.open(); await settle();
      assert.strictEqual(gcalls(c, 'line_hub_req_more').length, 0, k);
      assert.strictEqual(c.T.moreList().length, 0, k);
      assert.strictEqual(c.reqView.querySelectorAll('optgroup').length, 0, k);
      if (BASE_SRC) assert.strictEqual(c.reqView.html(), await baseHtml(cases[k]), k + '：整個畫面要跟改版前逐字相同');
    }
    // 只綁總部一家（原單位）、後端沒回清單：還是只顯示店名文字、沒有下拉（跟改版前一樣）
    const one = load({ stores: [S.hqHome], more: { ok: true, more: [] } }); one.open(); await settle();
    assert.strictEqual(gcalls(one, 'line_hub_req_more').length, 1); assert.strictEqual(sel(one), null);
    if (BASE_SRC) assert.strictEqual(one.reqView.html(), await baseHtml([S.hqHome]));
  });

  /* F2：more 回 unknown_action／錯誤／格式怪／連不上／空 → 下拉不變（後端還沒上時前端不會壞） */
  await ok('F2 後端不認得新動作（unknown_action＝舊光復）、回錯誤、格式怪、連不上、空清單 → 畫面與改版前逐字相同、沒有多餘呼叫', async () => {
    const replies = { 舊光復unknown_action: undefined, 回錯誤: { ok: false, error: 'too_many' }, 空清單: { ok: true, more: [] }, 沒有more欄位: { ok: true }, more不是陣列: { ok: true, more: 'x' },
      清單裡全是怪東西: { ok: true, more: [null, 5, { code: 1, name: 'x' }, { code: 'hq', name: '總部' }, { code: 'mztrg' }, { code: 'nostore', name: '不存在的店' }] },
      已在名單的店: { ok: true, more: [{ code: 'mztjs', name: '墨竹亭 新竹金山' }] } };
    const baseH = BASE_SRC ? await baseHtml([S.hqHome, S.js]) : null;
    for (const k of Object.keys(replies)) {
      const c = load({ stores: [S.hqHome, S.js], more: replies[k] }); c.open(); await settle();
      assert.strictEqual(gcalls(c, 'line_hub_req_more').length, 1, k);
      assert.strictEqual(c.reqView.querySelectorAll('optgroup').length, 0, k);
      if (baseH) assert.strictEqual(c.reqView.html(), baseH, k);
      assert.strictEqual(gcalls(c, 'line_hub_req_join').length, 0, k);
    }
    const t = load({ stores: [S.hqHome, S.js], postThrow: (b) => b.action === 'line_hub_req_more' }); t.open(); await settle();   // 連線失敗
    assert.strictEqual(t.reqView.querySelectorAll('optgroup').length, 0); assert.deepStrictEqual(t.alerts, []);
    assert.deepStrictEqual(optTexts(t), ['鼎兆元 總部', '墨竹亭 新竹金山']);
    if (baseH) assert.strictEqual(t.reqView.html(), baseH);
  });

  const MORE = { ok: true, more: [{ code: 'mztrg', name: '墨竹亭 新竹瑞光' }, { code: '', name: '小辛辣 新竹光復' }, { code: 'mztwx', name: '墨竹亭 新竹文心' }] };
  const JOIN_RG = { ok: true, store: { code: 'mztrg', name: '墨竹亭 新竹瑞光', emp_id: 'R1', emp_name: '測試甲', support: true } };

  /* F3 */
  await ok('F3 出現「其他單位」群組（原本的選項不變、群組在後面）；選了按取消 → 選擇改回原店、不送 join', async () => {
    const c = load({ stores: [S.hqHome, S.js], more: MORE, confirm: false }); c.open(); await settle();
    const g = c.reqView.querySelectorAll('optgroup'); assert.strictEqual(g.length, 1);
    assert.strictEqual(g[0].attrs.label, '其他單位（第一次選會幫你加入）');
    assert.deepStrictEqual(optTexts(c), ['鼎兆元 總部', '墨竹亭 新竹金山', '墨竹亭 新竹瑞光', '小辛辣 新竹光復', '墨竹亭 新竹文心']);
    assert.deepStrictEqual(sel(c).options.slice(0, 2).map((o) => o.attrs.value), ['0', '1']);   // 原本的選項值不變
    const before = selText(c);
    choose(c, 'm0'); await settle();
    assert.strictEqual(c.confirms.length, 1); assert.strictEqual(c.confirms[0], '要把你加入「墨竹亭 新竹瑞光」的打卡名冊（支援），之後才能送申請到那裡。確定嗎？');
    assert.strictEqual(gcalls(c, 'line_hub_req_join').length, 0, '取消不送 join');
    assert.strictEqual(selText(c), before, '選擇改回原本那家'); assert.strictEqual(c.T.st.store.code, 'hq');
    assert.strictEqual(c.reqView.querySelectorAll('.rq-joining').length, 0);
  });

  /* F4 */
  await ok('F4 join 成功 → 用加入回應帶的最新店別清單（不再打 req_init）、新店被選上、接著讀那家的「我的申請」；加入的店從「其他單位」移到上面', async () => {
    const c = load({ stores: [S.hqHome, S.js], more: MORE, join: JOIN_RG, initAfterJoin: [S.hqHome, S.js, S.rg] }); c.open(); await settle();
    choose(c, 'm0');
    assert.strictEqual(c.reqView.querySelectorAll('.rq-joining').length, 1, '加入中…'); assert(/加入「墨竹亭 新竹瑞光」中…/.test(c.reqView.querySelector('.rq-joining').textContent));
    assert.strictEqual(sel(c).attrs.disabled, '', '加入中下拉不可再動');
    await settle();
    const j = gcalls(c, 'line_hub_req_join'); assert.strictEqual(j.length, 1); assert.strictEqual(j[0].body.store, 'mztrg'); assert.strictEqual(j[0].url, HUB);
    const ji = actions(c).indexOf('line_hub_req_join');
    assert.strictEqual(gcalls(c, 'line_hub_req_init').length, 1, '加入後不再打 line_hub_req_init（服務中那份的 req_init 會進 #244 加綁掛勾）；店別清單用加入回應帶的 stores');
    assert.strictEqual(c.calls[ji + 1].action, 'req_info', '加入後直接讀新店的「我的申請」');
    assert.strictEqual(c.T.st.store.code, 'mztrg'); assert.strictEqual(selText(c), '墨竹亭 新竹瑞光');
    const last = c.calls.filter((x) => x.action === 'req_info').pop(); assert.strictEqual(last.url, 'https://store.test/mztrg', 'loadInfo 打到新店');
    assert.strictEqual(c.reqView.querySelectorAll('.rq-joining').length, 0); assert.strictEqual(sel(c).attrs.disabled, undefined);
    assert.deepStrictEqual(optTexts(c), ['鼎兆元 總部', '墨竹亭 新竹金山', '墨竹亭 新竹瑞光', '小辛辣 新竹光復', '墨竹亭 新竹文心']);
    assert.strictEqual(c.reqView.querySelectorAll('optgroup')[0].children.length, 2, '其他單位只剩兩家');
    assert(c.T.st.init.fresh > 0, 'st.init 換成最新的（送出前確認不會要求再按一次）'); assert.deepStrictEqual(c.alerts, []);
    assert.strictEqual(c.T.st.storeManual, true);
    // 加入回應沒帶 stores（或帶的不含新店）：用目前清單補一家，照樣選到新店
    const c2 = load({ stores: [S.hqHome, S.js], more: MORE, join: JOIN_RG }); c2.open(); await settle();
    choose(c2, 'm0'); await settle(); assert.strictEqual(c2.T.st.store.code, 'mztrg'); assert.strictEqual(selText(c2), '墨竹亭 新竹瑞光');
    // 加入回的是「已經加入」（already）一樣處理；只綁總部一家的人有「其他單位」就有下拉
    const c3 = load({ stores: [S.hqHome], more: MORE, join: Object.assign({ already: true }, JOIN_RG), initAfterJoin: [S.hqHome, S.rg] }); c3.open(); await settle();
    assert(sel(c3), '只綁總部的人有「其他單位」就要有下拉'); choose(c3, 'm0'); await settle(); assert.strictEqual(c3.T.st.store.code, 'mztrg');
  });

  /* F5 */
  await ok('F5 join 失敗（被拒、回怪東西、連不上）→ 跳出訊息、選擇改回原店、沒有重讀清單', async () => {
    const GEN = '加入沒有成功，請稍後再試；一直不行請找店長。';
    const fails = [{ r: { ok: false, error: 'duplicate_name', message: '名冊已經有同名的同仁，請店長協助。' }, msg: '名冊已經有同名的同仁，請店長協助。' },
      { r: { ok: false, error: 'not_hq' }, msg: GEN }, { r: { ok: true }, msg: GEN }, { r: null, msg: GEN }];
    for (const f of fails) {
      const c = load({ stores: [S.hqHome, S.js], more: MORE, join: f.r }); c.open(); await settle();
      choose(c, 'm0'); await settle();
      assert.deepStrictEqual(c.alerts, [f.msg]); assert.strictEqual(selText(c), '鼎兆元 總部'); assert.strictEqual(c.T.st.store.code, 'hq');
      assert.strictEqual(gcalls(c, 'line_hub_req_init').length, 1, '只有開頁那一次'); assert.strictEqual(c.reqView.querySelectorAll('.rq-joining').length, 0);
      assert.strictEqual(sel(c).attrs.disabled, undefined); assert.strictEqual(c.reqView.querySelectorAll('optgroup').length, 1, '清單還在，可以再試');
    }
    const t = load({ stores: [S.hqHome, S.js], more: MORE, join: JOIN_RG, postThrow: (b) => b.action === 'line_hub_req_join' }); t.open(); await settle();
    choose(t, 'm0'); await settle(); assert.deepStrictEqual(t.alerts, ['加入沒有成功，請檢查網路後再試。']); assert.strictEqual(selText(t), '鼎兆元 總部');
  });

  /* F6 */
  await ok('F6 光復（代碼 \'\'）與手動選店都正常：加入「其他單位」裡的光復＝join store \'\'；原本清單裡的光復用索引切換、打到光復後端；記住的清單先畫也只問一次 more', async () => {
    const c = load({ stores: [S.hqHome, S.js], more: MORE, join: { ok: true, store: { code: '', name: '小辛辣 新竹光復', emp_id: 'G1', emp_name: '測試甲', support: true } }, initAfterJoin: [S.hqHome, S.js, S.gf] });
    c.open(); await settle(); choose(c, 'm1'); await settle();
    const j = gcalls(c, 'line_hub_req_join')[0]; assert.strictEqual(j.body.store, '', '光復代碼是空字串，不能被當成沒有');
    assert.strictEqual(c.T.st.store.code, ''); assert.strictEqual(selText(c), '小辛辣 新竹光復');
    assert.strictEqual(c.calls.filter((x) => x.action === 'req_info').pop().url, 'https://store.test/gf');
    const d = load({ stores: [S.hqHome, S.js, S.gf], more: MORE }); d.open(); await settle();
    choose(d, '2'); await settle(); assert.strictEqual(d.T.st.store.code, ''); assert.strictEqual(d.T.st.storeManual, true);
    assert.strictEqual(d.calls.filter((x) => x.action === 'req_info').pop().url, 'https://store.test/gf'); assert.strictEqual(gcalls(d, 'line_hub_req_join').length, 0);
    choose(d, '1'); await settle(); assert.strictEqual(d.T.st.store.code, 'mztjs');
    const e0 = load({ stores: [S.hqHome, S.js], more: MORE }); e0.open(); await settle();   // 第一次開頁：存下手機記住的清單
    const e = load({ stores: [S.hqHome, S.js], more: MORE }); Object.assign(e.store, e0.store); e.open(); await settle();
    assert.strictEqual(e.reqView.querySelectorAll('optgroup').length, 1); assert.strictEqual(gcalls(e, 'line_hub_req_more').length, 1, '記住的與光復最新的都到了也只問一次');
  });

  /* F7 */
  await ok('F7 HQ_LEAVE_HOME_ONLY：上線檔案預設 false；false＝請假、出差分頁不被取代；true＝總部同仁在支援店的請假、出差顯示「請送總部」＋切換鈕，加班、忘打卡、總部原單位、非總部同仁不受影響', async () => {
    assert(/\n  var HQ_LEAVE_HOME_ONLY = false;\n/.test(NEW_SRC), '上線檔案預設 false');
    const off = load({ stores: [S.hqHome, S.js] }); off.open({ tab: 'mine' }); await settle(); choose(off, '1'); await settle();
    off.T.st.tab = 'leave'; assert.strictEqual(off.T.homeOnlyBlock(), null); off.T.st.tab = 'trip'; assert.strictEqual(off.T.homeOnlyBlock(), null);
    const on = load({ stores: [S.hqHome, S.js], flag: true }); on.open({ tab: 'mine' }); await settle(); choose(on, '1'); await settle();
    assert.strictEqual(on.T.st.store.code, 'mztjs');
    for (const tab of ['leave', 'trip']) { on.T.st.tab = tab; const b = on.T.homeOnlyBlock(); assert(b && b.code === 'hq', tab); }
    on.T.st.tab = 'ot'; assert.strictEqual(on.T.homeOnlyBlock(), null, '加班照常'); on.T.st.tab = 'miss'; assert.strictEqual(on.T.homeOnlyBlock(), null, '忘打卡照常');
    on.T.st.tab = 'mine'; assert.strictEqual(on.T.homeOnlyBlock(), null);
    // 實際畫面（請假分頁）：只有提示與切換鈕，沒有請假表單
    on.reqView.querySelectorAll('button').filter((x) => x.attrs['data-tab'] === 'leave')[0].fire('click');
    assert.strictEqual(on.reqView.querySelectorAll('.rq-home-only').length, 1); assert(/總部同仁的請假請送總部/.test(on.reqView.querySelector('.rq-home-only').textContent));
    assert.strictEqual(on.reqView.querySelectorAll('.rq-dpick').length, 0, '沒有請假表單');
    on.reqView.querySelector('.rq-home-switch').fire('click'); await settle();
    assert.strictEqual(on.T.st.store.code, 'hq');
    // 總部原單位：true 也不動
    const hqSide = load({ stores: [S.hqHome, S.js], flag: true }); hqSide.open({ tab: 'mine' }); await settle(); hqSide.T.st.tab = 'leave'; assert.strictEqual(hqSide.T.homeOnlyBlock(), null);
    // 非總部同仁（只有總部支援列）：true 也不動
    const nonHq = load({ stores: [S.jsHome, S.hqSup], flag: true }); nonHq.open({ tab: 'mine' }); await settle(); choose(nonHq, '1'); nonHq.T.st.tab = 'leave';
    assert.strictEqual(nonHq.T.homeOnlyBlock(), null, '非總部同仁不受影響');
  });

  /* 送出途中切店（審查 A-7b）*/
  const LEAVE_BODY = () => ({ kind: 'leave', leave_type: '事假', date: '2026-12-20', hours: 8, reason: 'x' });
  const defer = () => { let go; const p = new Promise((r) => { go = r; }); return { p, go }; };
  const mkBtn = (c, build) => { const out = new Node_('div'); const reset = () => {}; return { out, btn: c.T.submitBtn(out, build, reset) }; };
  await ok('R-A7b join 進行中：送出鈕停用、按了也不送（不組資料、不送 req_submit）；join 放行後店別是新店、再送就送新店', async () => {
    const hold = defer(), c = load({ stores: [S.hqHome], more: MORE, join: JOIN_RG, initAfterJoin: [S.hqHome, S.rg], hold: { line_hub_req_join: hold.p } }); c.open(); await settle();
    choose(c, 'm0'); await settle(); assert.strictEqual(c.T.st.joining, '墨竹亭 新竹瑞光');
    let built = 0; const { btn } = mkBtn(c, () => { built++; return Promise.resolve(LEAVE_BODY()); });
    assert.strictEqual(btn.attrs.disabled, '', '加入中新建的送出鈕是停用的');
    btn.fire('click'); await settle(); assert.strictEqual(built, 0); assert.strictEqual(gcalls(c, 'req_submit').length, 0, '加入進行中按送出不送');
    assert.strictEqual(sel(c).attrs.disabled, '', '加入進行中下拉也停用');
    hold.go(); await settle(); assert.strictEqual(c.T.st.store.code, 'mztrg'); assert.strictEqual(c.T.st.joining, null);
    const b2 = mkBtn(c, () => Promise.resolve(LEAVE_BODY())).btn; b2.fire('click'); await settle();
    assert.strictEqual(gcalls(c, 'req_submit').pop().url, 'https://store.test/mztrg');
  });
  await ok('R-A7b 送出進行中（附件上傳還沒回來）：店別下拉停用、選「其他單位」不送 join；就算店別被改（模擬舊版會中招的時序），req_submit 仍送到「送出開始時」的那家', async () => {
    const up = defer(), c = load({ stores: [S.hqHome, S.js], more: MORE, join: JOIN_RG }); c.open(); await settle();
    assert.strictEqual(c.T.st.store.code, 'hq');
    const { btn } = mkBtn(c, () => up.p.then(() => LEAVE_BODY()));   // 組資料＝等附件上傳
    btn.fire('click'); await settle();
    assert.strictEqual(sel(c).disabled, true, '送出進行中下拉停用');
    choose(c, 'm0'); await settle();   // 就算硬要選「其他單位」
    assert.strictEqual(gcalls(c, 'line_hub_req_join').length, 0, '送出進行中不開始加入'); assert.strictEqual(c.confirms.length, 0);
    assert.strictEqual(sel(c).value, '0', '選擇改回原店'); assert.strictEqual(sel(c).disabled, true, '下拉仍然停用');
    // 模擬舊版的毛病：上傳期間店別被換成別家
    c.T.st.store = c.T.st.init.stores.filter((x) => x.code === 'mztjs')[0];
    up.go(); await settle();
    const sent = gcalls(c, 'req_submit'); assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].url, 'https://store.test/hq', '送到送出開始時的那家（總部），不是中途變的店');
    // 失敗路徑也要放開下拉
    const f = load({ stores: [S.hqHome, S.js], more: MORE }); f.open(); await settle();
    const bb = mkBtn(f, () => Promise.reject(new Error('組資料失敗'))).btn; bb.fire('click'); await settle();
    assert(!sel(f).disabled, '失敗後下拉放開');
  });

  /* 補附證明途中切店（複驗 B1）*/
  const PROOF_REQ = { id: 'R9', kind: 'leave', status: 'pending', need_proof: true, leave_type: '病假', date: '2026-12-10', hours: 8 };
  const pickFile = (c, box) => { const fi = box.querySelectorAll('input')[0]; fi.files = [{ type: 'application/pdf', size: 10, name: 'a.pdf' }]; fi.fire('change'); };
  await ok('R-B1 補附證明：按下當下鎖定店；上傳還沒回來時下拉停用、選其他單位不開始加入；就算店別被改，req_attach 仍送原店；成功／失敗都放開', async () => {
    const up = defer(), c = load({ stores: [S.hqHome, S.js], more: MORE, join: JOIN_RG, hold: { line_hub_attach_put: up.p } }); c.open(); await settle();
    assert.strictEqual(c.T.st.store.code, 'hq');
    c.T.st.info = { ok: true, requests: [PROOF_REQ] };
    const box = c.T.proofBox(PROOF_REQ); pickFile(c, box); await settle();
    assert.strictEqual(c.T.st.busy, true); assert.strictEqual(sel(c).disabled, true, '補附上傳中下拉停用');
    assert(/上傳中…/.test(box.textContent), '補附上傳中畫面要有「上傳中…」（曾被行尾註解吃掉）');
    choose(c, 'm0'); await settle(); assert.strictEqual(gcalls(c, 'line_hub_req_join').length, 0, '補附進行中不開始加入'); assert.strictEqual(c.confirms.length, 0);
    choose(c, '1'); await settle(); assert.strictEqual(c.T.st.store.code, 'hq', '普通店別下拉在 busy 時也不動作');
    c.T.st.store = c.T.st.init.stores.filter((x) => x.code === 'mztjs')[0];   // 模擬舊版會中招的時序：上傳期間店別被換成別家
    up.go(); await settle();
    const att = gcalls(c, 'req_attach'); assert.strictEqual(att.length, 1); assert.strictEqual(att[0].url, 'https://store.test/hq', '補附送到按下當下的店');
    assert.strictEqual(att[0].body.id, 'R9'); assert.strictEqual(c.T.st.busy, false); assert.strictEqual(c.T.st.lockedStore, null); assert(!sel(c).disabled);
    // 失敗（上傳失敗）也放開
    const f = load({ stores: [S.hqHome, S.js], more: MORE, postThrow: (b) => b.action === 'line_hub_attach_put' }); f.open(); await settle();
    f.T.st.info = { ok: true, requests: [PROOF_REQ] }; pickFile(f, f.T.proofBox(PROOF_REQ)); await settle();
    assert.strictEqual(f.T.st.busy, false); assert.strictEqual(f.T.st.lockedStore, null); assert(!sel(f).disabled); assert.strictEqual(gcalls(f, 'req_attach').length, 0);
    // join 進行中不能開始補附
    const hold = defer(), j = load({ stores: [S.hqHome], more: MORE, join: JOIN_RG, initAfterJoin: [S.hqHome, S.rg], hold: { line_hub_req_join: hold.p } }); j.open(); await settle();
    choose(j, 'm0'); await settle(); j.T.st.info = { ok: true, requests: [PROOF_REQ] }; pickFile(j, j.T.proofBox(PROOF_REQ)); await settle();
    assert.strictEqual(gcalls(j, 'line_hub_attach_put').length, 0, '加入進行中不補附'); hold.go(); await settle();
  });

  console.log('\n通過 ' + n + ' 條，失敗 0');
})().catch((e) => { console.error(e); process.exit(1); });
