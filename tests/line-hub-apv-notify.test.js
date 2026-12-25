// 2026-12-23：表單簽核「輪到你簽」LINE 私訊（打卡端；ApvNotify.gs＋LineHub.gs 一行；規格 dzy repo docs/approvals/line-notify-spec.md A.2／C）
// vm 載 SvcStaff.gs、LineHub.gs、ApvNotify.gs；假 UrlFetchApp／SpreadsheetApp／CacheService／PropertiesService。
// 全部用虛構資料：假 userId 是 U-fake-…、假工號 E901…，不是任何真人。
const assert = require('assert'); const fs = require('fs'); const vm = require('vm'); const crypto = require('crypto');
const dir = __dirname + '/../apps-script/';
const SRC = ['SvcStaff.gs', 'LineHub.gs', 'ApvNotify.gs'].map(f => fs.readFileSync(dir + f, 'utf8')).join('\n');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓ ' + name); };
const plain = (o) => JSON.parse(JSON.stringify(o));

const SVC = 's'.repeat(40);
const OP1 = 'a'.repeat(32), OP2 = 'b'.repeat(32), OP3 = 'c'.repeat(32), OP4 = 'd'.repeat(32);
const TEXT = '【表單簽核】有 1 張單輪到你簽\n・個人代墊｜某某店｜$1,250\n請到管理系統「表單簽核 → 待我簽」：\nhttps://dzy.mozhuting.com/#/approvals/sign';
const UID = { gf: 'U-fake-gf-901', hq: 'U-fake-hq-902', cf: 'U-fake-cf-903', mztjs: 'U-fake-js-904' };

// 虛構名冊：每店一份
function rosters() {
  return {
    gf: [{ emp_id: 'E901', active: 'true', line_user_id: UID.gf }, { emp_id: 'E902', active: 'true', line_user_id: '' },
         { emp_id: 'E903', active: 'false', line_user_id: 'U-fake-left-905' }, { emp_id: 'E904', active: 'true', line_user_id: UID.gf + 'b' }],
    hq: [{ emp_id: 'HQ-91', active: 'true', line_user_id: UID.hq }, { emp_id: 'HQ-92', active: 'true', line_user_id: '' }],
    cf: [{ emp_id: 'CF-91', active: 'true', line_user_id: UID.cf }],
    mztjs: [{ emp_id: 'E901', active: 'true', line_user_id: UID.mztjs }]
  };
}

function make(opts) {
  opts = opts || {};
  const props = Object.assign({ STAFF_SVC_KEY: SVC, APV_NOTIFY_ON: '1' }, opts.props || {});
  const store = {};
  const cache = { get: (k) => (k in store ? store[k] : null), put: (k, v) => { store[k] = String(v); }, remove: (k) => { delete store[k]; } };
  const fetches = [], opened = [];
  const rs = opts.rosters || rosters();
  const unreadable = opts.unreadable || {};
  const responder = opts.responder || (() => 200);
  const cfg = [
    { code: '', name: 'GF', ss_id: '', api: '' }, { code: 'mztjs', name: 'JS', ss_id: 'SS-mztjs', api: '' },
    { code: 'mztgf', name: 'MG', ss_id: 'SS-mztgf', api: '' }, { code: 'mztlzl', name: 'LZ', ss_id: 'SS-mztlzl', api: '' },
    { code: 'mztmc', name: 'MC', ss_id: 'SS-mztmc', api: '' }, { code: 'mztrg', name: 'RG', ss_id: 'SS-mztrg', api: '' },
    { code: 'mztwx', name: 'WX', ss_id: 'SS-mztwx', api: '' }, { code: 'hq', name: 'HQ', ss_id: 'SS-hq', api: '' },
    { code: 'cf', name: 'CF', ss_id: 'SS-cf', api: '' }
  ].filter((c) => !(opts.dropCodes || []).includes(c.code));
  const mkSS = (code) => ({ getSheetByName: (nm) => (nm === 'roster' ? { _rows: rs[code] || [] } : null) });
  const sb = { console, JSON, Math, String, Number, Date, Object, Array, parseInt, isFinite, isNaN, RegExp,
    LINE_HUB_STORES_CONFIG: cfg,
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); } }) },
    CacheService: { getScriptCache: () => cache },
    getSS: () => { opened.push(''); return mkSS('gf'); },
    SpreadsheetApp: { openById: (id) => {
      const code = id.replace('SS-', ''); opened.push(code);
      if (unreadable[code]) throw new Error('no access ' + id);
      return mkSS(code);
    } },
    readSheetAsObjects: (sh) => ({ rows: sh._rows.slice() }),
    UrlFetchApp: { fetch: (url, o) => {
      const call = { url, o, body: JSON.parse(o.payload) }; fetches.push(call);
      const r = responder(call, fetches.length);
      if (r instanceof Error) throw r;
      return { getResponseCode: () => r, getContentText: () => '{}' };
    } }
  };
  if (opts.token !== null) sb.LINE_HUB_BOT_TOKEN = opts.token === undefined ? 'fake-bot-token' : opts.token;
  vm.createContext(sb); vm.runInContext(SRC, sb);
  const call = (b) => plain(sb.LINE_HUB_HANDLERS.line_hub_apv_notify(b));
  return { sb, props, store, fetches, opened, call };
}
const item = (over) => Object.assign({ op: OP1, emp_no: 'DZY901', keys: ['f:APV-261223-901#1#2#DZY901'], to: [{ store: 'gf', emp_id: 'E901' }], text: TEXT }, over || {});
const req = (items, over) => Object.assign({ action: 'line_hub_apv_notify', v: 1, svc_key: SVC, items: items === undefined ? [item()] : items }, over || {});
const deepStrings = (o, acc) => { acc = acc || []; if (typeof o === 'string') acc.push(o); else if (o && typeof o === 'object') Object.values(o).forEach((v) => deepStrings(v, acc)); return acc; };

ok('LINE_HUB_HANDLERS 有掛 line_hub_apv_notify（一行），沒有 ApvNotify.gs 時回 off', () => {
  const { sb } = make();
  assert.strictEqual(typeof sb.LINE_HUB_HANDLERS.line_hub_apv_notify, 'function');
  const only = ['SvcStaff.gs', 'LineHub.gs'].map(f => fs.readFileSync(dir + f, 'utf8')).join('\n');
  const sb2 = { console, JSON, Math, String, Number, Date, Object, Array, parseInt, isFinite, isNaN, RegExp };
  vm.createContext(sb2); vm.runInContext(only, sb2);
  assert.deepStrictEqual(plain(sb2.LINE_HUB_HANDLERS.line_hub_apv_notify({})), { ok: false, error: 'off' });
});

ok('金鑰錯／沒帶／服務沒設金鑰 → unauthorized，名冊不讀、不 push', () => {
  for (const [props, body] of [[{}, req(undefined, { svc_key: 'wrong' })], [{}, req(undefined, { svc_key: undefined })],
                               [{ STAFF_SVC_KEY: '' }, req()]]) {
    const m = make({ props });
    const r = m.call(body);
    assert.strictEqual(r.ok, false); assert.strictEqual(r.error, 'unauthorized');
    assert.strictEqual(m.fetches.length, 0); assert.deepStrictEqual(m.opened, []);
  }
});

ok('版本不是 1 → bad_version', () => {
  const m = make(); const r = m.call(req(undefined, { v: 2 }));
  assert.strictEqual(r.error, 'bad_version'); assert.strictEqual(m.fetches.length, 0);
});

ok('開關沒設／不是恰好 "1" → off；不讀名冊、不 push', () => {
  for (const v of [undefined, '', '0', 'true', ' 1', '1 ', 'on', '2']) {
    const m = make({ props: { APV_NOTIFY_ON: v === undefined ? undefined : v } });
    if (v === undefined) delete m.props.APV_NOTIFY_ON;
    const r = m.call(req());
    assert.deepStrictEqual(r, { ok: false, error: 'off' }, 'value=' + JSON.stringify(v));
    assert.strictEqual(m.fetches.length, 0); assert.deepStrictEqual(m.opened, []);
  }
  const on = make({ props: { APV_NOTIFY_ON: '1' } }); assert.strictEqual(on.call(req()).ok, true);
});

ok('開關關著時，連格式錯的內容也只回 off（先看開關、不洩漏驗證細節）', () => {
  const m = make({ props: { APV_NOTIFY_ON: '0' } });
  assert.deepStrictEqual(m.call({ action: 'line_hub_apv_notify', v: 1, svc_key: SVC, items: 'x' }), { ok: false, error: 'off' });
});

ok('沒有機器人權杖 → no_token、0 次 push', () => {
  for (const tk of [null, '']) {
    const m = make({ token: tk }); const r = m.call(req());
    assert.deepStrictEqual(r, { ok: false, error: 'no_token' });
    assert.strictEqual(m.fetches.length, 0); assert.deepStrictEqual(m.opened, []);
  }
});

ok('格式錯 → bad_input、整批不發（包含同批裡本來合格的那筆）', () => {
  const long = '【表單簽核】' + 'x'.repeat(1000);
  const bads = {
    items不是陣列: req('x'), items空: req([]), items11筆: req(Array.from({ length: 11 }, (_, i) => item({ op: ('%02x'.replace('%02x', (i + 16).toString(16))).repeat(16) }))),
    op不是32hex: req([item({ op: 'abc' })]), op大寫: req([item({ op: 'A'.repeat(32) })],),
    keys空: req([item({ keys: [] })]), keys21個: req([item({ keys: Array.from({ length: 21 }, (_, i) => 'k' + i) })]),
    key超80字: req([item({ keys: ['k'.repeat(81)] })]), key空字串: req([item({ keys: [''] })]), key不是字串: req([item({ keys: [5] })]),
    emp_no沒帶: req([item({ emp_no: undefined })]), emp_no格式錯: req([item({ emp_no: 'dzy901' })]), emp_no五碼: req([item({ emp_no: 'DZY90100' })]), emp_no兩碼: req([item({ emp_no: 'DZY90' })]), emp_no不是字串: req([item({ emp_no: 901 })]),
    to7筆: req([item({ to: Array.from({ length: 7 }, () => ({ store: 'gf', emp_id: 'E901' })) })]),
    未知店代碼: req([item({ to: [{ store: 'zzz', emp_id: 'E901' }] })]), 店代碼是空字串: req([item({ to: [{ store: '', emp_id: 'E901' }] })]),
    工號空: req([item({ to: [{ store: 'gf', emp_id: ' ' }] })]), 工號不是字串: req([item({ to: [{ store: 'gf', emp_id: 901 }] })]),
    text沒前綴: req([item({ text: '有 1 張單輪到你簽 https://dzy.mozhuting.com/' })]),
    text前綴不在開頭: req([item({ text: ' 【表單簽核】x' })]),
    text超長: req([item({ text: long })]),
    含別的網址: req([item({ text: TEXT + '\nhttps://evil.example.com/x' })]),
    含http明文網址: req([item({ text: TEXT + '\nhttp://dzy.mozhuting.com/' })]),
    網址大小寫混寫: req([item({ text: '【表單簽核】HTTPS://evil.example.com/' })]),
    網址假冒前綴: req([item({ text: '【表單簽核】https://dzy.mozhuting.com.evil.example.com/' })]),
    text不是字串: req([item({ text: { a: 1 } })]),
    同批第二筆壞: req([item(), item({ op: OP2, text: 'x' })]),
    整個body沒items: { action: 'line_hub_apv_notify', v: 1, svc_key: SVC }
  };
  Object.keys(bads).forEach((name) => {
    const m = make(); const r = m.call(bads[name]);
    assert.deepStrictEqual(r, { ok: false, error: 'bad_input' }, name);
    assert.strictEqual(m.fetches.length, 0, name); assert.deepStrictEqual(m.opened, [], name);
  });
  // 邊界：剛好 1000 字、10 筆、20 個 key、6 筆 to 都合格
  const m = make();
  const edge = item({ text: '【表單簽核】' + 'x'.repeat(1000 - 6), keys: Array.from({ length: 20 }, (_, i) => 'k'.repeat(80 - 2) + (i < 10 ? '0' : '') + i), to: Array.from({ length: 6 }, () => ({ store: 'gf', emp_id: 'E901' })) });
  assert.strictEqual(m.call(req([edge])).ok, true);
  const ten = Array.from({ length: 10 }, (_, i) => item({ op: i.toString(16).repeat(32).slice(0, 32) }));
  assert.strictEqual(make().call(req(ten)).results.length, 10);
});

ok('九個店代碼都認；gf 對到設定裡 code 為空字串（getSS 本機試算表），其他走 openById', () => {
  const m = make();
  const r = m.call(req([item({ to: [{ store: 'gf', emp_id: 'E901' }] })]));
  assert.strictEqual(r.results[0].result, 'sent');
  assert.deepStrictEqual(m.opened, ['']);           // 光復＝getSS，沒有 openById
  const m2 = make({ props: {} });
  const r2 = m2.call(req([item({ to: [{ store: 'hq', emp_id: 'HQ-91' }] })]));
  assert.strictEqual(r2.results[0].result, 'sent');
  assert.deepStrictEqual(m2.opened, ['hq']);         // 總部走 openById
  assert.strictEqual(m2.fetches[0].body.to, UID.hq);
  ['gf', 'mztjs', 'mztgf', 'mztlzl', 'mztmc', 'mztrg', 'mztwx', 'hq', 'cf'].forEach((st) => {
    const mm = make(); const rr = mm.call(req([item({ to: [{ store: st, emp_id: 'NOBODY' }] })]));
    assert.strictEqual(rr.ok, true, st); assert.strictEqual(rr.results[0].result, 'no_line', st);
  });
});

ok('設定裡沒有那家店（例：沒有 hq 的設定）→ unreadable，不是 no_line', () => {
  const m = make({ dropCodes: ['hq'] });
  const r = m.call(req([item({ to: [{ store: 'hq', emp_id: 'HQ-91' }] })]));
  assert.strictEqual(r.results[0].result, 'unreadable'); assert.strictEqual(m.fetches.length, 0);
});

ok('名冊讀不到（openById 丟例外）→ unreadable；另一家有綁就仍然送', () => {
  const m = make({ unreadable: { hq: true } });
  const r = m.call(req([item({ to: [{ store: 'hq', emp_id: 'HQ-91' }] })]));
  assert.deepStrictEqual(r.results, [{ op: OP1, result: 'unreadable' }]); assert.strictEqual(m.fetches.length, 0);
  const m2 = make({ unreadable: { hq: true } });
  const r2 = m2.call(req([item({ to: [{ store: 'hq', emp_id: 'HQ-91' }, { store: 'gf', emp_id: 'E901' }] })]));
  assert.strictEqual(r2.results[0].result, 'sent'); assert.strictEqual(m2.fetches[0].body.to, UID.gf);
});

ok('to 可以是空陣列（沒有打卡對照的人）：沒有綁定表可查 → no_line、不 push', () => {
  const m = make(); const r = m.call(req([item({ to: [] })]));
  assert.deepStrictEqual(r.results, [{ op: OP1, result: 'no_line' }]); assert.strictEqual(m.fetches.length, 0); assert.deepStrictEqual(m.opened, []);
});

ok('對照查不到名冊列（工號不在名冊）→ no_line、不 push', () => {
  const m = make(); const r = m.call(req([item({ to: [{ store: 'gf', emp_id: 'E999' }, { store: 'hq', emp_id: 'HQ-99' }] })]));
  assert.deepStrictEqual(r.results, [{ op: OP1, result: 'no_line' }]); assert.strictEqual(m.fetches.length, 0);
});

ok('名冊列沒有 line_user_id → no_line；離職列（有 userId）不算 → no_line', () => {
  const m = make();
  assert.strictEqual(m.call(req([item({ to: [{ store: 'gf', emp_id: 'E902' }] })])).results[0].result, 'no_line');
  assert.strictEqual(m.call(req([item({ op: OP2, to: [{ store: 'gf', emp_id: 'E903' }] })])).results[0].result, 'no_line');
  assert.strictEqual(m.fetches.length, 0);
});

ok('正常 push：URL、標頭（Bearer、X-Line-Retry-Key＝op 轉 UUID）、body 收件人來自名冊、文字照原樣', () => {
  const m = make();
  const op = '0123456789abcdef0123456789abcdef';
  // 請求裡塞一個假的 to_user／line_user_id 欄位，證明收件人不會取自請求
  const it = item({ op, line_user_id: 'U-from-request-evil', userId: 'U-from-request-evil2' }); it.to[0].line_user_id = 'U-from-request-evil3';
  const r = m.call(req([it]));
  assert.deepStrictEqual(r, { ok: true, results: [{ op, result: 'sent', http: 200 }] });
  assert.strictEqual(m.fetches.length, 1);
  const f = m.fetches[0];
  assert.strictEqual(f.url, 'https://api.line.me/v2/bot/message/push');
  assert.strictEqual(f.o.method, 'post'); assert.strictEqual(f.o.muteHttpExceptions, true);
  assert.strictEqual(f.o.headers.Authorization, 'Bearer fake-bot-token');
  assert.strictEqual(f.o.headers['X-Line-Retry-Key'], '01234567-89ab-cdef-0123-456789abcdef');
  assert.deepStrictEqual(f.body, { to: UID.gf, messages: [{ type: 'text', text: TEXT }] });
  assert.ok(!f.o.payload.includes('U-from-request'));
});

ok('依 to 的順序取第一個在職且已綁 LINE 的列；一個人只發一則；同店名冊只讀一次', () => {
  const m = make();
  const r = m.call(req([item({ to: [{ store: 'hq', emp_id: 'HQ-92' }, { store: 'mztjs', emp_id: 'E901' }, { store: 'gf', emp_id: 'E901' }] }),
                        item({ op: OP2, to: [{ store: 'gf', emp_id: 'E901' }] }), item({ op: OP3, to: [{ store: 'gf', emp_id: 'E904' }] })]));
  assert.deepStrictEqual(r.results.map((x) => x.result), ['sent', 'sent', 'sent']);
  assert.strictEqual(m.fetches.length, 3);
  assert.strictEqual(m.fetches[0].body.to, UID.mztjs);        // hq 那列沒綁 → 下一個 mztjs
  assert.strictEqual(m.fetches[1].body.to, UID.gf);
  assert.strictEqual(m.fetches[2].body.to, UID.gf + 'b');
  assert.deepStrictEqual(m.opened.slice().sort(), ['', 'hq', 'mztjs']);   // 每家只開一次（gf 兩個人、一次 getSS）
});

ok('LINE 回 400／403 → push_rejected（不重送）；401／404／500 → push_error；例外 → push_error', () => {
  const codes = { 400: 'push_rejected', 403: 'push_rejected', 401: 'push_error', 404: 'push_error', 500: 'push_error', 503: 'push_error' };
  Object.keys(codes).forEach((c) => {
    const m = make({ responder: () => Number(c) });
    const r = m.call(req());
    assert.deepStrictEqual(r.results, [{ op: OP1, result: codes[c], http: Number(c) }], c);
    assert.strictEqual(m.store['apvn:' + OP1], undefined, '失敗不寫去重');
    assert.strictEqual(m.props['APV_NOTIFY_N_' + m.sb.apvNotifyMonth_()], undefined, '失敗不計數');
  });
  const m = make({ responder: () => new Error('timeout talking to U-fake-gf-901') });
  const r = m.call(req());
  assert.deepStrictEqual(r.results, [{ op: OP1, result: 'push_error' }]);
  assert.ok(!JSON.stringify(r).includes('U-fake'));
});

ok('LINE 回 429 → quota（不計數、不寫去重）', () => {
  const m = make({ responder: () => 429 });
  const r = m.call(req());
  assert.deepStrictEqual(r.results, [{ op: OP1, result: 'quota', http: 429 }]);
  assert.strictEqual(m.store['apvn:' + OP1], undefined);
  const key = 'APV_NOTIFY_N_' + m.sb.apvNotifyMonth_(); assert.strictEqual(m.props[key], undefined);
});

ok('LINE 回 409（同一個重試鍵已受理）→ sent、寫去重、不計入每月則數', () => {
  const m = make({ responder: () => 409 });
  const r = m.call(req());
  assert.deepStrictEqual(r.results, [{ op: OP1, result: 'sent', http: 409 }]);
  assert.strictEqual(m.store['apvn:' + OP1], '1');
  assert.strictEqual(m.props['APV_NOTIFY_N_' + m.sb.apvNotifyMonth_()], undefined);
});

ok('同一個 op 送成功後第二次 → dup、0 次 push；失敗過的 op 可以再送', () => {
  const m = make();
  assert.strictEqual(m.call(req()).results[0].result, 'sent');
  const r2 = m.call(req());
  assert.deepStrictEqual(r2.results, [{ op: OP1, result: 'dup' }]);
  assert.strictEqual(m.fetches.length, 1);
  // 同一批裡出現兩次同一個 op：第二筆 dup
  const m2 = make(); const r3 = m2.call(req([item(), item()]));
  assert.deepStrictEqual(r3.results.map((x) => x.result), ['sent', 'dup']); assert.strictEqual(m2.fetches.length, 1);
  // 失敗後同 op 再來要真的再送
  let first = true; const m3 = make({ responder: () => { const c = first ? 500 : 200; first = false; return c; } });
  assert.strictEqual(m3.call(req()).results[0].result, 'push_error');
  assert.strictEqual(m3.call(req()).results[0].result, 'sent');
  assert.strictEqual(m3.fetches.length, 2);
  assert.strictEqual(m3.fetches[0].o.headers['X-Line-Retry-Key'], m3.fetches[1].o.headers['X-Line-Retry-Key']);   // 重試用同一把鍵
});

ok('去重存 6 小時（21600 秒）', () => {
  const m = make(); const puts = [];
  const orig = m.sb.CacheService.getScriptCache;
  m.sb.CacheService.getScriptCache = () => { const c = orig(); return { get: c.get, put: (k, v, ttl) => { puts.push([k, ttl]); c.put(k, v); } }; };
  m.call(req());
  assert.deepStrictEqual(puts, [['apvn:' + OP1, 21600]]);
});

ok('每月上限：程式預設 60；已滿 → cap、不 push；沒綁的人不吃額度；沒設 cap 屬性用預設', () => {
  const m = make();
  const key = 'APV_NOTIFY_N_' + m.sb.apvNotifyMonth_();
  m.props[key] = '59';
  assert.strictEqual(m.call(req()).results[0].result, 'sent');
  assert.strictEqual(m.props[key], '60');
  const r = m.call(req([item({ op: OP2 })]));
  assert.deepStrictEqual(r.results, [{ op: OP2, result: 'cap' }]);
  assert.strictEqual(m.fetches.length, 1);
  // 沒綁 LINE 的人在額度滿時仍回 no_line（不是 cap）
  assert.strictEqual(m.call(req([item({ op: OP3, to: [{ store: 'gf', emp_id: 'E902' }] })])).results[0].result, 'no_line');
});

ok('每月上限：APV_NOTIFY_MONTH_CAP 可調；不合法的值回到預設；0＝全部 cap', () => {
  const run = (capVal, used) => {
    const props = capVal === undefined ? {} : { APV_NOTIFY_MONTH_CAP: capVal };
    const m = make({ props }); m.props['APV_NOTIFY_N_' + m.sb.apvNotifyMonth_()] = String(used);
    return m.call(req()).results[0].result;
  };
  assert.strictEqual(run('5', 4), 'sent'); assert.strictEqual(run('5', 5), 'cap');
  assert.strictEqual(run('0', 0), 'cap');
  assert.strictEqual(run('200', 100), 'sent');
  assert.strictEqual(run('abc', 59), 'sent'); assert.strictEqual(run('abc', 60), 'cap');
  assert.strictEqual(run('-3', 60), 'cap'); assert.strictEqual(run('', 60), 'cap');
  assert.strictEqual(run(undefined, 60), 'cap'); assert.strictEqual(run(undefined, 59), 'sent');
});

ok('每月上限：台北月份換月就從 0 算（UTC 月底 16:00 起已是台北下個月）', () => {
  const RealDate = Date;
  try {
    const m = make();
    const at = (iso) => { global.__t = new RealDate(iso).getTime(); };
    m.sb.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [global.__t])); } static now() { return global.__t; } };
    at('2026-12-31T15:59:00Z'); assert.strictEqual(m.sb.apvNotifyMonth_(), '202612');
    at('2026-12-31T16:00:00Z'); assert.strictEqual(m.sb.apvNotifyMonth_(), '202701');
    m.props['APV_NOTIFY_N_202612'] = '60';
    at('2026-12-31T15:00:00Z'); assert.strictEqual(m.call(req()).results[0].result, 'cap');
    at('2026-12-31T16:30:00Z'); assert.strictEqual(m.call(req([item({ op: OP2 })])).results[0].result, 'sent');
    assert.strictEqual(m.props['APV_NOTIFY_N_202701'], '1');
  } finally { delete global.__t; }
});

ok('一次多筆部分成功：每筆各自一個結果，順序與請求相同，且互不影響', () => {
  const codes = [200, 403, 429, 500];
  const m = make({ responder: (c, i) => codes[i - 1] });
  const items = [item({ op: OP1 }), item({ op: OP2, to: [{ store: 'hq', emp_id: 'HQ-91' }] }), item({ op: OP3, to: [{ store: 'cf', emp_id: 'CF-91' }] }),
                 item({ op: OP4, to: [{ store: 'gf', emp_id: 'E902' }] }),   // 沒綁 → no_line（不打 LINE）
                 item({ op: 'e'.repeat(32), to: [{ store: 'gf', emp_id: 'E904' }] })];
  const r = m.call(req(items));
  assert.deepStrictEqual(r, { ok: true, results: [
    { op: OP1, result: 'sent', http: 200 }, { op: OP2, result: 'push_rejected', http: 403 }, { op: OP3, result: 'quota', http: 429 },
    { op: OP4, result: 'no_line' }, { op: 'e'.repeat(32), result: 'push_error', http: 500 }] });
  assert.strictEqual(m.fetches.length, 4);
  assert.deepStrictEqual(m.fetches.map((f) => f.body.to), [UID.gf, UID.hq, UID.cf, UID.gf + 'b']);
  assert.strictEqual(m.props['APV_NOTIFY_N_' + m.sb.apvNotifyMonth_()], '1');
});

ok('回應整份 JSON 與所有字串都不含任何 userId（成功、失敗、例外、名冊讀不到各情境）', () => {
  const all = Object.values(UID).concat(['U-fake-left-905', UID.gf + 'b', 'fake-bot-token', SVC]);
  const scenes = [
    make(), make({ responder: () => 403 }), make({ responder: () => 409 }), make({ responder: () => new Error('boom ' + UID.gf) }),
    make({ unreadable: { hq: true } }), make({ props: { APV_NOTIFY_ON: '0' } }), make({ token: null }), make({ props: { STAFF_SVC_KEY: 'other' } })
  ];
  scenes.forEach((m, i) => {
    const r = m.call(req([item(), item({ op: OP2, to: [{ store: 'hq', emp_id: 'HQ-91' }] }), item({ op: OP3, to: [{ store: 'gf', emp_id: 'E903' }] })]));
    const text = JSON.stringify(r);
    all.forEach((u) => assert.ok(!text.includes(u), '情境 ' + i + ' 含 ' + u));
    deepStrings(r).forEach((s) => all.forEach((u) => assert.ok(!s.includes(u))));
    assert.ok(!/user_?id|line_user/i.test(text), '情境 ' + i);
    assert.ok(!/E90\d|HQ-9\d|CF-9\d/.test(text), '回應不帶工號');
  });
});

ok('回應只有規定的欄位：ok／error／message（svcAuth_）／results[{op,result,http?}]', () => {
  const m = make(); const r = m.call(req([item(), item({ op: OP2, to: [{ store: 'gf', emp_id: 'E902' }] })]));
  assert.deepStrictEqual(Object.keys(r), ['ok', 'results']);
  r.results.forEach((x) => Object.keys(x).forEach((k) => assert.ok(['op', 'result', 'http'].includes(k), k)));
});

ok('本檔沒有新增試算表寫入／分頁：ApvNotify.gs 不呼叫任何寫入或建分頁函式', () => {
  const src = fs.readFileSync(dir + 'ApvNotify.gs', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ['insertSheet', 'appendRow', 'setValue', 'setValues', 'deleteSheet', 'LockService', 'sendEmail', 'MailApp'].forEach((w) => assert.ok(!src.includes(w), w));
  assert.ok(!/\.setProperty\(/.test(src.replace(/props\.setProperty\(countKey/, '')), '只有每月則數那一處寫指令碼屬性');
});

// ═══ 契約 v1.1（與 dzy-minikit 同名檔逐字相同）═══
const CF = __dirname + '/fixtures/apv-notify-contract-v1.json';
const CONTRACT = JSON.parse(fs.readFileSync(CF, 'utf8'));
ok('契約檔 sha256 釘住（逐字等於 dzy-minikit 那一份）', () => {
  assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(CF)).digest('hex'), '4da11d6b6354cc741b471c75620ddebfd11f90e371d7a6fd2eed55d2ac125e3a');
});

ok('契約：request_example 照原樣送進 handler → 回應形狀同 response_example（欄位、結果代碼、http）', () => {
  const rq = plain(CONTRACT.request_example), op = rq.items[0].op;
  const rs = rosters(); rs.hq = [{ emp_id: 'HQ-09', active: 'true', line_user_id: UID.hq }];
  const m = make({ rosters: rs, props: { STAFF_SVC_KEY: rq.svc_key } });
  const r = m.call(rq);
  assert.deepStrictEqual(r, { ok: true, results: [{ op, result: 'sent', http: 200 }] });
  assert.deepStrictEqual(Object.keys(r), Object.keys(CONTRACT.response_example)); assert.deepStrictEqual(r, plain(CONTRACT.response_example));
  assert.strictEqual(m.fetches[0].body.messages[0].text, rq.items[0].text);
  const j = JSON.stringify(r); CONTRACT.response_must_not_contain.forEach((w) => assert.ok(!new RegExp('"' + w + '"', 'i').test(j) && !j.includes(UID.hq), w));
});

ok('契約：limits 與程式一致（items／keys／to／emp_no／op／text／網址前綴／店代碼）', () => {
  const L = CONTRACT.limits, ok1 = (x) => make().call(req(x)).ok === true, bad = (x) => make().call(req(x)).error === 'bad_input';
  const mk = (i) => item({ op: i.toString(16).padStart(2, '0').repeat(16) });
  assert.ok(ok1(Array.from({ length: L.items.max }, (_, i) => mk(i)))); assert.ok(bad(Array.from({ length: L.items.max + 1 }, (_, i) => mk(i)))); assert.ok(bad([]));
  assert.ok(ok1([item({ keys: Array.from({ length: L.keys.max }, (_, i) => 'k' + i) })])); assert.ok(bad([item({ keys: Array.from({ length: L.keys.max + 1 }, (_, i) => 'k' + i) })])); assert.ok(bad([item({ keys: [] })]));
  assert.ok(ok1([item({ keys: ['k'.repeat(L.keys.maxLen)] })])); assert.ok(bad([item({ keys: ['k'.repeat(L.keys.maxLen + 1)] })]));
  assert.ok(ok1([item({ to: [] })])); assert.ok(ok1([item({ to: Array.from({ length: L.to.max }, () => ({ store: 'gf', emp_id: 'E901' })) })])); assert.ok(bad([item({ to: Array.from({ length: L.to.max + 1 }, () => ({ store: 'gf', emp_id: 'E901' })) })]));
  const rx = new RegExp(L.empNoPattern);
  ['DZY901', 'DZY0901', 'DZY001'].forEach((v) => { assert.ok(rx.test(v)); assert.ok(ok1([item({ emp_no: v })]), v); });
  ['DZY90', 'DZY90123', 'dzy901', 'DZY90a'].forEach((v) => { assert.ok(!rx.test(v)); assert.ok(bad([item({ emp_no: v })]), v); });
  assert.ok(bad([item({ op: 'A'.repeat(32) })])); assert.ok(new RegExp(L.opPattern).test(OP1));
  assert.ok(ok1([item({ text: L.textPrefix + 'x'.repeat(L.textMax - L.textPrefix.length) })])); assert.ok(bad([item({ text: L.textPrefix + 'x'.repeat(L.textMax - L.textPrefix.length + 1) })]));
  assert.ok(bad([item({ text: '有單 ' + L.urlPrefix })])); assert.ok(ok1([item({ text: L.textPrefix + L.urlPrefix + 'x' })])); assert.ok(bad([item({ text: L.textPrefix + 'http://dzy.mozhuting.com/x' })]));
  CONTRACT.stores.forEach((st) => assert.ok(ok1([item({ to: [{ store: st, emp_id: 'NOBODY' }] })]), st));
  assert.ok(bad([item({ to: [{ store: 'zzz', emp_id: 'E901' }] })]));
});

ok('契約：整批錯碼（off／unauthorized／bad_version／no_token／bad_input）名稱與形狀照契約；每筆結果代碼都在 item_results 裡', () => {
  assert.deepStrictEqual(make({ props: { APV_NOTIFY_ON: undefined } }).call(req()), plain(CONTRACT.batch_error_example));
  const errs = { off: make({ props: { APV_NOTIFY_ON: '0' } }).call(req()), unauthorized: make().call(req(undefined, { svc_key: 'x' })), bad_version: make().call(req(undefined, { v: 2 })),
    no_token: make({ token: null }).call(req()), bad_input: make().call(req([])) };
  Object.keys(errs).forEach((k) => { assert.ok(CONTRACT.batch_errors.includes(k), k); assert.strictEqual(errs[k].ok, false); assert.strictEqual(errs[k].error, k); });
  const seen = new Set();
  [200, 409, 400, 403, 429, 500].forEach((c) => make({ responder: () => c }).call(req()).results.forEach((x) => seen.add(x.result)));
  const mm = make(); mm.call(req()); seen.add(mm.call(req()).results[0].result);                      // dup
  seen.add(make().call(req([item({ to: [{ store: 'gf', emp_id: 'E902' }] })])).results[0].result);    // no_line
  seen.add(make({ props: { APV_NOTIFY_MONTH_CAP: '0' } }).call(req()).results[0].result);               // cap
  seen.add(make({ unreadable: { hq: true } }).call(req([item({ to: [{ store: 'hq', emp_id: 'HQ-91' }] })])).results[0].result);   // unreadable
  seen.forEach((r) => assert.ok(CONTRACT.item_results.includes(r), r));
  assert.deepStrictEqual(Array.from(seen).sort(), CONTRACT.item_results.slice().sort());
});

// ═══ v1.2 招呼語開頭（2026-12-23；董事長、執行長私訊第一行是招呼語；規則範例檔以本 repo 這份為正本；dzy-minikit、dzy 的副本必須與它逐字相同，三處各自釘同一個 sha256）═══
const GF = __dirname + '/fixtures/apv-notify-greet-v1.json';
const GREET = JSON.parse(fs.readFileSync(GF, 'utf8'));
const U1 = 'https://dzy.mozhuting.com/#/todo';
const GT = (greet, tail) => greet + '\n【待辦提醒】表單簽核 1 張\n請到管理系統查看：\n' + (tail === undefined ? U1 : tail);
const badText = (t) => { const m = make(); const r = m.call(req([item({ text: t })])); return { r, m }; };

ok('招呼語規則檔 sha256 釘住（本 repo 為正本；dzy-minikit、dzy 的副本必須逐字等於這份，三處釘同一個值）；契約 v1 檔沒動', () => {
  assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(GF)).digest('hex'), '8d6fda6d181ee8fc4871dc66c9d72376aba414c77d2443c16f4fcec32a4c6c67');
  assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(CF)).digest('hex'), '4da11d6b6354cc741b471c75620ddebfd11f90e371d7a6fd2eed55d2ac125e3a');
  assert.strictEqual(GREET.contract, 'apv-notify-greet-v1'); assert.strictEqual(GREET.accept.length, 6); assert.ok(GREET.reject.length >= 6);
});

ok('招呼語規則檔的數字與程式常數一致（oldHead、head2、greetMax、textMax、urlPrefix）', () => {
  const { sb } = make(), R = GREET.rule;
  assert.strictEqual(R.oldHead, sb.APV_NOTIFY_TEXT_HEAD); assert.strictEqual(R.head2, sb.APV_NOTIFY_TEXT_HEAD2);
  assert.strictEqual(R.greetMax, sb.APV_NOTIFY_GREET_MAX); assert.strictEqual(R.textMax, sb.APV_NOTIFY_TEXT_MAX);
  assert.strictEqual(R.urlPrefix, sb.APV_NOTIFY_URL_PREFIX); assert.strictEqual(R.oldHead, CONTRACT.limits.textPrefix);
});

ok('招呼語範例檔：每個接受例照原樣送進 handler → sent、push 一次、送出的字與請求逐字相同', () => {
  GREET.accept.forEach((c) => {
    const m = make(); const r = m.call(req([item({ text: c.text })]));
    assert.deepStrictEqual(r, { ok: true, results: [{ op: OP1, result: 'sent', http: 200 }] }, c.name);
    assert.strictEqual(m.fetches.length, 1, c.name); assert.strictEqual(m.fetches[0].body.messages[0].text, c.text, c.name);
  });
});

ok('招呼語範例檔：每個拒絕例 → bad_input、UrlFetch 0 次、名冊一本都沒開', () => {
  GREET.reject.forEach((c) => {
    const { r, m } = badText(c.text);
    assert.deepStrictEqual(r, { ok: false, error: 'bad_input' }, c.name);
    assert.strictEqual(m.fetches.length, 0, c.name); assert.strictEqual(m.opened.length, 0, c.name);
  });
});

ok('招呼語長度：40 字過、41 字 bad_input；1 字過；全空白（含全形空白）bad_input', () => {
  assert.strictEqual(make().call(req([item({ text: GT('乙'.repeat(40)) })])).ok, true);
  assert.strictEqual(badText(GT('乙'.repeat(41))).r.error, 'bad_input');
  assert.strictEqual(make().call(req([item({ text: GT('乙') })])).ok, true);
  assert.strictEqual(badText(GT(' ')).r.error, 'bad_input'); assert.strictEqual(badText(GT('\u3000\u3000')).r.error, 'bad_input');
  assert.strictEqual(badText('\n【待辦提醒】x\n' + U1).r.error, 'bad_input');             // 第一行是空的
});

ok('招呼語含換行以外的控制字元／零寬字元（tab、\\r、NUL、DEL、U+0085、零寬空白、行分隔、BOM、RLO）→ bad_input；一般標點與全形空白可以', () => {
  ['\t', '\r', '\u0000', '\u007f', '\u0085', '\u200b', '\u2028', '\ufeff', '\u202e', '\u2060'].forEach((c) => {
    const { r, m } = badText(GT('董事長' + c + '您好')); assert.strictEqual(r.error, 'bad_input', JSON.stringify(c)); assert.strictEqual(m.fetches.length, 0);
  });
  assert.strictEqual(badText('董事長您好\r\n【待辦提醒】x\n' + U1).r.error, 'bad_input');      // CRLF
  assert.strictEqual(make().call(req([item({ text: GT('董事長\u3000您好！(12/24)、Hi') })])).ok, true);
});

ok('招呼語含「【」「】」或 http／://（大小寫混寫、全形冒號以外）→ bad_input', () => {
  ['【', '】', 'http', 'HTTP', 'hTtPs://x', '://', 'a://b'].forEach((c) => assert.strictEqual(badText(GT('您好' + c)).r.error, 'bad_input', c));
});

ok('第二行規則：不是【待辦提醒】開頭（含前面多空白、多空行、改成【表單簽核】、只有一行）→ bad_input', () => {
  ['您好\n 【待辦提醒】x\n' + U1, '您好\n\n【待辦提醒】x\n' + U1, '您好\n【表單簽核】x\n' + U1, '您好\n待辦提醒 x\n' + U1, '您好 【待辦提醒】x ' + U1, '您好\n' + U1].forEach((t) =>
    assert.strictEqual(badText(t).r.error, 'bad_input', JSON.stringify(t)));
});

ok('招呼語格式一定要有限定網址：沒有網址、只有別的網址、一個合格＋一個不合格、合格網址用大小寫混寫 → bad_input；舊開頭不要求網址（照舊）', () => {
  assert.strictEqual(badText(GT('您好', '請到管理系統查看')).r.error, 'bad_input');
  assert.strictEqual(badText(GT('您好', 'https://example.com/x')).r.error, 'bad_input');
  assert.strictEqual(badText(GT('您好', U1 + ' http://example.com/x')).r.error, 'bad_input');
  assert.strictEqual(badText(GT('您好', U1 + '　HTTPS://evil.example/x')).r.error, 'bad_input');
  assert.strictEqual(badText(GT('您好', 'http://dzy.mozhuting.com/x')).r.error, 'bad_input');
  assert.strictEqual(make().call(req([item({ text: '【表單簽核】沒有網址也照舊可以送' })])).ok, true);
});

ok('招呼語格式也受 1000 字上限：剛好 1000 過、1001 bad_input', () => {
  const head = '您好\n【待辦提醒】', tail = '\n' + U1;
  const t1000 = head + 'x'.repeat(1000 - head.length - tail.length) + tail, t1001 = head + 'x'.repeat(1001 - head.length - tail.length) + tail;
  assert.strictEqual(t1000.length, 1000); assert.strictEqual(t1001.length, 1001);
  assert.strictEqual(make().call(req([item({ text: t1000 })])).ok, true); assert.strictEqual(badText(t1001).r.error, 'bad_input');
});

ok('舊格式逐字照舊：【表單簽核】開頭的各種寫法與 v1.1 結果相同（含沒有網址、後面有別的網址仍擋）', () => {
  assert.strictEqual(make().call(req()).ok, true);                                                   // TEXT 本身
  assert.strictEqual(badText('【表單簽核】請看 http://example.com').r.error, 'bad_input');
  assert.strictEqual(badText('有單 ' + U1).r.error, 'bad_input');                                    // 沒有任何合格開頭
  assert.strictEqual(badText('【表單簽核】請看 HTTPS://evil.example').r.error, 'bad_input');
  assert.strictEqual(badText('【表單簽核').r.error, 'bad_input');                                      // 少一個括號不算舊開頭
  assert.strictEqual(make().call(req([item({ text: '【表單簽核】董事長您好，目前有以下事項等您處理：\n待辦：出勤申請 1 件\n' + U1 })])).ok, true);   // 過渡格式
});

ok('新格式走同一套後續檢查：6 小時內同 op 第二次 dup、本月上限 0 → cap、名冊沒綁 LINE → no_line、回應不帶 userId', () => {
  const t = GREET.accept[2].text, m = make();
  assert.strictEqual(m.call(req([item({ text: t })])).results[0].result, 'sent'); assert.strictEqual(m.call(req([item({ text: t })])).results[0].result, 'dup'); assert.strictEqual(m.fetches.length, 1);
  assert.strictEqual(make({ props: { APV_NOTIFY_MONTH_CAP: '0' } }).call(req([item({ text: t })])).results[0].result, 'cap');
  assert.strictEqual(make().call(req([item({ text: t, to: [{ store: 'gf', emp_id: 'E902' }] })])).results[0].result, 'no_line');
  assert.strictEqual(make({ props: { APV_NOTIFY_ON: '0' } }).call(req([item({ text: t })])).error, 'off');
  assert.ok(!JSON.stringify(m.call(req([item({ text: t })]))).includes(UID.gf));
});

// ═══ 招呼語第一行判定表（2026-12-24 三端對齊；正本是這份，dzy-minikit、dzy 的副本逐字相同並各自釘 sha256）═══
// 每筆 line 接在固定的第二行（【待辦提醒】…）與限定網址之後組成全文，ok＝本檔 ApvNotify.gs 的判定。平台（dzy）apvNotifyGreetOk_ 與 mini（dzy-minikit）greetFirstOk 對每一筆都必須給出同樣的判定。
const LF = __dirname + '/fixtures/apv-greet-line-cases-v1.json';
const LINES = JSON.parse(fs.readFileSync(LF, 'utf8'));
ok('第一行判定表 sha256 釘住（本 repo 為正本；dzy-minikit、dzy 的副本必須逐字等於這份）', () => {
  assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(LF)).digest('hex'), 'c296673a3b64a50db554bf729e9da151afcfbbf3efdbee5e20c95a433e5940e9');
  assert.ok(LINES.cases.length >= 40); assert.ok(LINES.cases.some((c) => c.ok) && LINES.cases.some((c) => !c.ok));
});

ok('第一行判定表：每一筆的 ok 與 apvNotifyGreetOk_／apvNotifyTextOk_ 相同；整份送進 handler，ok→sent、不 ok→bad_input 且 UrlFetch 0 次', () => {
  const { sb } = make();
  LINES.cases.forEach((c) => {
    const t = c.line + LINES.tail;
    assert.strictEqual(sb.apvNotifyGreetOk_(t), c.ok, c.name); assert.strictEqual(sb.apvNotifyTextOk_(t), c.ok, c.name);
    const { r, m } = badText(t);
    if (c.ok) { assert.strictEqual(r.ok, true, c.name); assert.strictEqual(m.fetches.length, 1, c.name); }
    else { assert.deepStrictEqual(r, { ok: false, error: 'bad_input' }, c.name); assert.strictEqual(m.fetches.length, 0, c.name); }
  });
});

console.log('\n共 ' + n + ' 項全過');
