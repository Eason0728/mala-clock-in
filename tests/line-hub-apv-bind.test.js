// 2026-12-23：簽核通知綁定（ApvBind.gs）＋ AttAlert.gs 掛勾＋ LineHub.gs 私訊掛勾＋ ApvNotify.gs 查綁定表
// 假試算表用 tests/helpers/sheets-like.js（會像真的 Sheets 一樣轉型）；全部虛構資料（假 userId、DZY9xx 假編號）。
'use strict';
const assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
const { createSpreadsheet, Sheet } = require('./helpers/sheets-like.js');
const ROOT = path.join(__dirname, '..');
const SRC = ['Code.gs', 'Liff.gs', 'LineHub.gs', 'AttAlert.gs', 'SvcStaff.gs', 'ApvNotify.gs', 'ApvBind.gs']
  .map(f => fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8')).join('\n');
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'att-alert-contract-v1.json'), 'utf8'));
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓ ' + name); };
const plain = (o) => JSON.parse(JSON.stringify(o));

const T0 = Date.parse('2026-12-24T10:00:00+08:00');
const ATT_KEY = 'att-svc-fake', SVC = 's'.repeat(40);
const GROUP = 'Cgroup0001', OTHER_GROUP = 'Cgroup0002';
const UA = 'U-fake-aaa', UB = 'U-fake-bbb', UC = 'U-fake-ccc';
const BOUND_NOTICE = (emp) => '簽核通知：' + emp + ' 已由私訊綁定（若不是本人請通知資訊部）';

function make(opts) {
  opts = opts || {};
  const props = Object.assign({ ATT_ALERT_SVC_KEY: ATT_KEY, ATT_GROUP_ID: GROUP, APV_BIND_ON: '1', STAFF_SVC_KEY: SVC, APV_NOTIFY_ON: '1' }, opts.props || {});
  Object.keys(props).forEach((k) => { if (props[k] === undefined) delete props[k]; });
  const net = { replies: [], pushes: [], replyCodes: [], throwReply: false };
  const lock = { calls: [], failOn: [] };
  const logs = { errors: [] }, cache = {};
  const sb = {
    console: { log() {}, warn() {}, error: (...a) => logs.errors.push(a.join(' ')) },
    JSON, Math, String, Number, Object, Array, isNaN, isFinite, parseInt, RegExp, Boolean,
    LINE_HUB_BOT_TOKEN: 'BOT_TOKEN_FAKE',
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); },
      deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props) }) },
    LockService: { getScriptLock: () => ({
      tryLock: (ms) => { lock.calls.push(ms); return lock.failOn.indexOf(ms) < 0; }, releaseLock: () => {} }) },
    CacheService: { getScriptCache: () => ({ get: k => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = String(v); }, remove: k => { delete cache[k]; } }) },
    ContentService: { createTextOutput: s => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    Logger: { log() {} },
    UrlFetchApp: { fetch: (url, o) => {
      if (url.indexOf('api.line.me/v2/bot/info') >= 0) return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ userId: 'BOTU' }) };
      if (url.indexOf('/message/reply') >= 0) {
        net.replies.push({ body: JSON.parse(o.payload) });
        if (net.throwReply) throw new Error('Timeout: fake');
        const code = net.replyCodes.length ? net.replyCodes.shift() : 200;
        return { getResponseCode: () => code, getContentText: () => '{}' };
      }
      if (url.indexOf('/message/push') >= 0) { net.pushes.push(JSON.parse(o.payload)); return { getResponseCode: () => 200, getContentText: () => '{}' }; }
      throw new Error('unexpected fetch ' + url);
    } },
    Utilities: {
      formatDate: (d, tz, fmt) => {
        const t = new Date(d.getTime() + 8 * 3600000), p = x => ('0' + x).slice(-2);
        const ymd = `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
        if (fmt === 'yyyy-MM-dd') return ymd;
        return `${ymd}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}+08:00`;
      }, getUuid: () => '1234abcd-0000-4000-8000-000000000000', sleep() {} },
  };
  sb.CONFIG = { LINE_CHANNEL_ID: '0000000000', ALTERNATION_LOOKBACK_HOURS: 12 };
  vm.createContext(sb);
  const ss = createSpreadsheet({ DateCtor: vm.runInContext('Date', sb) });
  ss.seed('roster', [['emp_id', 'name', 'key', 'active', 'line_user_id'], ['E901', '王小明', 'k1', 'true', UA], ['E902', '陳小華', 'k2', 'true', '']]);
  ss.seed('events', [['ts', 'emp_id', 'type', 'status'], ['2026-12-23T09:00:00+08:00', 'E901', 'in', 'ok']]);
  sb.SpreadsheetApp = { openById: () => ss };
  vm.runInContext(SRC, sb);
  sb.__now = T0;
  vm.runInContext('getSS = function () { return SpreadsheetApp.openById("x"); }; attAlertNow_ = function () { return new Date(__now); }; LINE_HUB_STORES_CONFIG = [{ code: "", name: "GF", ss_id: "", api: "" }];', sb);
  const c = { sb, props, net, lock, logs, ss,
    hook: (events) => { sb.__w = JSON.stringify({ destination: 'BOTU', events }); return vm.runInContext('handleLineWebhook_(JSON.parse(__w))', sb); },
    enqueue: () => { const r = JSON.parse(JSON.stringify(fixture.att_alert_enqueue_request)); delete r.action; r.svcKey = ATT_KEY; r.seq = 100; sb.__a = JSON.stringify(r); return JSON.parse(vm.runInContext('JSON.stringify(handleAttAlertEnqueue(JSON.parse(__a)))', sb)); },
    status: () => { const sh = ss.getSheetByName('att_alert_queue'); return sh ? sh.getDataRange().getValues().slice(1).map(r => r[4] + ':' + r[7]) : null; },
    bind: () => { const sh = ss.getSheetByName('apv_line_bind'); return sh ? sh.getDataRange().getValues() : null; },
    notices: () => JSON.parse(props.APV_BIND_NOTICE || '[]'),
    notify: (items) => plain(sb.LINE_HUB_HANDLERS.line_hub_apv_notify({ action: 'line_hub_apv_notify', v: 1, svc_key: SVC, items })),
  };
  return c;
}
let evSeq = 0;
const gmsg = (text, userId, group) => { const id = 'G' + (++evSeq); return { type: 'message', replyToken: 'RT-' + id, webhookEventId: id, source: Object.assign({ type: 'group', groupId: group || GROUP }, userId === null ? {} : { userId: userId || UA }), message: { type: 'text', text } }; };
const dmsg = (text, userId) => { const id = 'D' + (++evSeq); return { type: 'message', replyToken: 'RT-' + id, webhookEventId: id, source: { type: 'user', userId: userId || UA }, message: { type: 'text', text } }; };
const texts = (r) => r.body.messages.map(m => m.text);
const OP = (i) => String(i).repeat(32).slice(0, 32);
const nitem = (over) => Object.assign({ op: OP(1), emp_no: 'DZY901', keys: ['k1'], to: [{ store: 'gf', emp_id: 'E901' }], text: '【表單簽核】有單輪到你簽 https://dzy.mozhuting.com/#/approvals/sign' }, over || {});
const activeRows = (c) => (c.bind() || []).slice(1).filter(r => String(r[3]).toLowerCase() === 'true').map(r => r[0] + ':' + r[1]);

// ═══════════ 群組綁定 ═══════════
ok('群組：綁定成功 → 一則 reply（只寫編號）、新分頁欄位正確、reply 用該事件的 replyToken', () => {
  const c = make(); const ev = gmsg('綁定簽核通知 DZY901');
  c.hook([ev]);
  assert.strictEqual(c.net.replies.length, 1); assert.strictEqual(c.net.replies[0].body.replyToken, ev.replyToken);
  assert.deepStrictEqual(texts(c.net.replies[0]), ['已綁定簽核通知：DZY901。之後有單等這位簽核時會私訊通知；請先把本帳號加為好友才收得到。']);
  const b = c.bind();
  assert.deepStrictEqual(b[0], ['emp_no', 'line_user_id', 'bound_at', 'active', 'replaced_at']);
  assert.deepStrictEqual([b[1][0], b[1][1], String(b[1][3]).toUpperCase(), b[1][4]], ['DZY901', UA, 'TRUE', '']);
  assert.ok(/^2026-12-24T10:00:00\+08:00$/.test(String(b[1][2])), String(b[1][2]));
  assert.strictEqual(c.net.pushes.length, 0);
});

ok('群組：指令格式變體（空白有無、全形、大小寫、前後空白）都認，記成 DZY901', () => {
  ['綁定簽核通知DZY901', '綁定簽核通知 DZY901', '綁定簽核通知　ＤＺＹ９０１', '  綁定簽核通知  dzy901  ', '綁定簽核通知 Dzy 901', '\t綁定簽核通知 DZY901\n'].forEach((t) => {
    const c = make(); c.hook([gmsg(t)]);
    assert.deepStrictEqual(activeRows(c), ['DZY901:' + UA], JSON.stringify(t));
  });
  ['綁定簽核通知 DZY', '綁定簽核通知 DZY12', '綁定簽核通知 901', '綁定簽核通知 DZY901 謝謝', '請綁定簽核通知 DZY901', '綁定簽核通知', '綁定考勤提醒 123456', '解除簽核通知 DZY901'].forEach((t) => {
    const c = make(); c.hook([gmsg(t)]);
    assert.strictEqual(c.bind(), null, JSON.stringify(t));
  });
});

ok('群組：不是已綁定的行政群 → 不處理（不回覆、不建分頁）；行政群沒綁也不處理', () => {
  const c = make(); c.hook([gmsg('綁定簽核通知 DZY901', UA, OTHER_GROUP)]);
  assert.deepStrictEqual([c.net.replies.length, c.bind()], [0, null]);
  const d = make({ props: { ATT_GROUP_ID: undefined } }); d.hook([gmsg('綁定簽核通知 DZY901')]);
  assert.deepStrictEqual([d.net.replies.length, d.bind()], [0, null]);
  const e = make({ props: { ATT_ALERT_SVC_KEY: undefined } }); e.hook([gmsg('綁定簽核通知 DZY901')]);
  assert.deepStrictEqual([e.net.replies.length, e.bind()], [0, null]);
});

ok('群組：重綁同一個 DZY（別人）＝舊列停用、新列生效，回覆多一句「原本的綁定已取代」；一個 DZY 永遠只有一列 active', () => {
  const c = make(); c.hook([gmsg('綁定簽核通知 DZY901', UA)]); c.hook([gmsg('綁定簽核通知 DZY901', UB)]);
  assert.deepStrictEqual(activeRows(c), ['DZY901:' + UB]);
  assert.strictEqual(c.bind().length, 3);
  assert.ok(/\n原本的綁定已取代$/.test(texts(c.net.replies[1])[0]) && !/取代/.test(texts(c.net.replies[0])[0]));
  assert.ok(String(c.bind()[1][4]).startsWith('2026-12-24T'), '舊列有 replaced_at');
});

ok('群組：同一個 userId 改綁別的 DZY ＝ 他原本那列停用；同一個人同一個 DZY 再輸入一次不新增列', () => {
  const c = make(); c.hook([gmsg('綁定簽核通知 DZY901', UA)]); c.hook([gmsg('綁定簽核通知 DZY902', UA)]);
  assert.deepStrictEqual(activeRows(c), ['DZY902:' + UA]);
  assert.ok(!/取代/.test(texts(c.net.replies[1])[0]));
  c.hook([gmsg('綁定簽核通知 DZY902', UA)]);
  assert.strictEqual(c.bind().length, 3); assert.strictEqual(texts(c.net.replies[2])[0].indexOf('已綁定簽核通知：DZY902'), 0);
});

ok('群組：解除簽核通知 ＝ 只停用發話人自己的；沒有綁定的人解除回「沒有綁定」；其他人的不受影響', () => {
  const c = make(); c.hook([gmsg('綁定簽核通知 DZY901', UA)]); c.hook([gmsg('綁定簽核通知 DZY902', UB)]);
  c.hook([gmsg('解除簽核通知', UA)]);
  assert.deepStrictEqual(activeRows(c), ['DZY902:' + UB]); assert.deepStrictEqual(texts(c.net.replies[2]), ['已解除簽核通知綁定。']);
  c.hook([gmsg('解除簽核通知', UA)]); assert.deepStrictEqual(texts(c.net.replies[3]), ['你目前沒有簽核通知的綁定。']);
  c.hook([gmsg('解除簽核通知', UC)]); assert.deepStrictEqual(activeRows(c), ['DZY902:' + UB]);
  const d = make(); d.hook([gmsg('解除簽核通知')]);
  assert.strictEqual(d.bind(), null, '沒綁過就解除：不建分頁');
});

ok('群組：拿不到 userId → 回「請先把本帳號加為好友再輸入一次」、不寫分頁', () => {
  const c = make(); c.hook([gmsg('綁定簽核通知 DZY901', null)]);
  assert.deepStrictEqual(texts(c.net.replies[0]), ['請先把本帳號加為好友再輸入一次']); assert.strictEqual(c.bind(), null);
});

ok('群組：拿不到鎖 → 回「系統忙碌，請再輸入一次」、不寫分頁、不寄放', () => {
  const c = make(); c.lock.failOn = [3000]; c.hook([gmsg('綁定簽核通知 DZY901')]);
  assert.deepStrictEqual(texts(c.net.replies[0]), ['系統忙碌，請再輸入一次']); assert.strictEqual(c.bind(), null);
});

ok('群組：寫分頁丟例外 → 回「系統忙碌」、不外拋', () => {
  const c = make(); c.ss.insertSheet = () => { throw new Error('quota'); };
  c.hook([gmsg('綁定簽核通知 DZY901')]);
  assert.deepStrictEqual(texts(c.net.replies[0]), ['系統忙碌，請再輸入一次']);
});

ok('開關 APV_BIND_ON 沒設／不是恰好 1：群組與私訊行為與沒有綁定功能時相同（不回覆、不建分頁、不寄放）；群組訊息照常帶出考勤提醒', () => {
  [undefined, '', '0', 'true', ' 1', '1 ', 'on'].forEach((v) => {
    const c = make({ props: { APV_BIND_ON: v } });
    c.enqueue();
    c.hook([gmsg('綁定簽核通知 DZY901')]);
    assert.strictEqual(c.bind(), null, JSON.stringify(v));
    assert.ok(texts(c.net.replies[0])[0].indexOf('【考勤異常】') === 0, '群組訊息照常帶出考勤提醒');
    assert.strictEqual(c.net.replies.length, 1);
    c.hook([dmsg('綁定簽核通知 DZY901'), dmsg('解除簽核通知')]);
    assert.deepStrictEqual([c.net.replies.length, c.bind(), c.notices()], [1, null, []]);
  });
});

ok('寄放的考勤提醒不被綁定指令吃掉：指令那一則只回綁定回覆，下一則群組訊息才照常帶出', () => {
  const c = make(); c.enqueue();
  const before = c.status();
  c.hook([gmsg('綁定簽核通知 DZY901')]);
  assert.strictEqual(c.net.replies.length, 1); assert.strictEqual(texts(c.net.replies[0])[0].indexOf('已綁定簽核通知'), 0);
  assert.deepStrictEqual(c.status(), before); assert.strictEqual(c.props.ATT_HAS_PENDING, '1');
  c.hook([gmsg('早安')]);
  assert.strictEqual(c.net.replies.length, 2); assert.ok(texts(c.net.replies[1])[0].indexOf('【考勤異常】') === 0);
  assert.ok(c.status().every(s => /:delivered$/.test(s)), c.status().join());
  // 解除也一樣
  const d = make(); d.enqueue(); d.hook([gmsg('解除簽核通知')]);
  assert.strictEqual(d.props.ATT_HAS_PENDING, '1'); assert.ok(d.status().every(s => /:pending$/.test(s)));
});

// ═══════════ 私訊綁定 ═══════════
ok('私訊：綁定成功 → 在私訊用該則 replyToken 回（不提醒加好友）、寫綁定表、寄放公告一則、不 push 群組', () => {
  const c = make(); const ev = dmsg('綁定簽核通知 DZY901', UB);
  c.hook([ev]);
  assert.strictEqual(c.net.replies.length, 1); assert.strictEqual(c.net.replies[0].body.replyToken, ev.replyToken);
  assert.deepStrictEqual(texts(c.net.replies[0]), ['已綁定簽核通知：DZY901。之後有單等這位簽核時會私訊通知。']);
  assert.deepStrictEqual(activeRows(c), ['DZY901:' + UB]);
  assert.deepStrictEqual(c.notices(), [BOUND_NOTICE('DZY901')]);
  assert.strictEqual(c.net.pushes.length, 0);
});

ok('私訊：公告在下一則行政群訊息用 reply 帶出（沒有考勤提醒時只帶公告），帶出後清空；再下一則不重複', () => {
  const c = make(); c.hook([dmsg('綁定簽核通知 DZY901', UB)]);
  const ev = gmsg('早安'); c.hook([ev]);
  assert.strictEqual(c.net.replies.length, 2); assert.strictEqual(c.net.replies[1].body.replyToken, ev.replyToken);
  assert.deepStrictEqual(texts(c.net.replies[1]), [BOUND_NOTICE('DZY901')]);
  assert.deepStrictEqual(c.notices(), []); assert.strictEqual(c.props.APV_BIND_NOTICE, undefined);
  c.hook([gmsg('午安')]); assert.strictEqual(c.net.replies.length, 2);
});

ok('私訊：取代別人的綁定也寄放；重複輸入同樣的綁定、解除都不寄放', () => {
  const c = make(); c.hook([dmsg('綁定簽核通知 DZY901', UA)]); c.props.APV_BIND_NOTICE = undefined; delete c.props.APV_BIND_NOTICE;
  c.hook([dmsg('綁定簽核通知 DZY901', UB)]);
  assert.deepStrictEqual(c.notices(), [BOUND_NOTICE('DZY901')]); assert.ok(/原本的綁定已取代$/.test(texts(c.net.replies[1])[0]));
  assert.deepStrictEqual(activeRows(c), ['DZY901:' + UB]);
  delete c.props.APV_BIND_NOTICE;
  c.hook([dmsg('綁定簽核通知 DZY901', UB)]); assert.deepStrictEqual(c.notices(), [], '一模一樣不寄放');
  c.hook([dmsg('解除簽核通知', UB)]); assert.deepStrictEqual(c.notices(), [], '解除不寄放');
  assert.deepStrictEqual(texts(c.net.replies[3]), ['已解除簽核通知綁定。']); assert.deepStrictEqual(activeRows(c), []);
});

ok('私訊：行政群沒綁／考勤提醒沒啟用 → 拒絕私訊綁定（留不了公開痕跡），不寫表、不寄放', () => {
  [{ ATT_GROUP_ID: undefined }, { ATT_ALERT_SVC_KEY: undefined }].forEach((p) => {
    const c = make({ props: p }); c.hook([dmsg('綁定簽核通知 DZY901')]);
    assert.deepStrictEqual(texts(c.net.replies[0]), ['目前無法在私訊綁定，請改在行政群輸入。']);
    assert.deepStrictEqual([c.bind(), c.notices()], [null, []]);
  });
});

ok('私訊：綁定表寫入失敗 → 公告收回（不留下沒有綁定的公告）', () => {
  const c = make(); c.ss.insertSheet = () => { throw new Error('quota'); };
  c.hook([dmsg('綁定簽核通知 DZY901')]);
  assert.deepStrictEqual(texts(c.net.replies[0]), ['系統忙碌，請再輸入一次']); assert.deepStrictEqual(c.notices(), []);
});

ok('私訊：公告已寄放後，寫綁定列才失敗 → 公告收回、回「系統忙碌」、表不變', () => {
  const c = make(); c.hook([gmsg('綁定簽核通知 DZY901', UA)]);
  const before = JSON.stringify(c.bind());
  const sh = c.ss.getSheetByName('apv_line_bind'), orig = sh.getRange.bind(sh);
  let armed = true; sh.getRange = (a, b, cc, d) => { if (armed && a === 3) throw new Error('write fail'); return orig(a, b, cc, d); };   // 第 3 列＝要新增的那一列
  c.hook([dmsg('綁定簽核通知 DZY902', UB)]);
  assert.deepStrictEqual(texts(c.net.replies[1]), ['系統忙碌，請再輸入一次']);
  assert.deepStrictEqual(c.notices(), []); armed = false; assert.strictEqual(JSON.stringify(c.bind()), before);
});

ok('私訊：既有流程不變（攔截只在文字完全符合兩個指令時）：開關開著與關著，其他私訊的 reply 逐字相同', () => {
  const others = ['加班請假', '打卡', '出勤紀錄 2026-12', '薪資明細 2026-12', '建議：多一點椅子', '申請已送出：加班', '打卡求助', '綁定簽核通知', '綁定簽核通知 DZY901 好嗎', '解除簽核通知嗎', '你好'];
  others.forEach((t) => {
    const on = make({ props: { APV_BIND_ON: '1' } }), off = make({ props: { APV_BIND_ON: undefined } });
    const a = dmsg(t, UB), b = dmsg(t, UB); b.replyToken = a.replyToken;
    on.hook([a]); off.hook([b]);
    assert.strictEqual(JSON.stringify(on.net.replies), JSON.stringify(off.net.replies), JSON.stringify(t));
    assert.deepStrictEqual([on.bind(), on.notices()], [null, []], JSON.stringify(t));
  });
});

ok('私訊：掛勾位置在「讀出文字之後、第一個指令判斷之前」（LineHub.gs），沒有 ApvBind.gs 時整段略過', () => {
  const lh = fs.readFileSync(path.join(ROOT, 'apps-script', 'LineHub.gs'), 'utf8').split('\n');
  const hook = lh.findIndex(l => l.indexOf("apvBindTry_(ev, 'dm')") >= 0), txt = lh.findIndex(l => l.indexOf("var text = String(ev.message.text || '').trim();") >= 0);
  const first = lh.findIndex((l, i) => i > txt && l.indexOf("text === '打卡' || LINE_HUB_TEXT_COMMANDS[text]") >= 0);
  assert.ok(txt >= 0 && hook === txt + 2 && first === hook + 1, [txt, hook, first].join());
  assert.ok(/typeof apvBindTry_ === 'function'/.test(lh[hook]));
  console.log('   攔截點：LineHub.gs:' + (hook + 1) + '（私訊）；AttAlert.gs 群組掛勾見 attAlertOnEvent_');
});

// ═══════════ 公告與考勤提醒同則帶出 ═══════════
ok('公告與考勤提醒同時存在：同一則 reply 一起帶出（考勤提醒在前、公告在後），考勤提醒狀態 delivered、公告清空', () => {
  const c = make(); c.enqueue(); c.hook([dmsg('綁定簽核通知 DZY901', UB)]);
  const solo = make(); solo.enqueue(); solo.hook([gmsg('早安')]);
  const ev = gmsg('早安'); c.hook([ev]);
  const got = texts(c.net.replies[1]);
  assert.deepStrictEqual(got, texts(solo.net.replies[0]).concat([BOUND_NOTICE('DZY901')]));
  assert.strictEqual(c.net.replies.length, 2);
  assert.ok(c.status().every(s => /:delivered$/.test(s))); assert.deepStrictEqual(c.notices(), []);
});

ok('考勤提醒已占滿 5 則：公告留到下一則（不蓋掉、不弄丟考勤提醒）', () => {
  const c = make(); c.enqueue(); c.hook([dmsg('綁定簽核通知 DZY901', UB)]);
  vm.runInContext('attAlertCompose_ = function () { return ["m1", "m2", "m3", "m4", "m5"]; };', c.sb);
  c.hook([gmsg('早安')]);
  assert.strictEqual(texts(c.net.replies[1]).length, 5); assert.deepStrictEqual(c.notices(), [BOUND_NOTICE('DZY901')]);
  c.hook([gmsg('午安')]);
  assert.deepStrictEqual(texts(c.net.replies[2]), [BOUND_NOTICE('DZY901')]); assert.deepStrictEqual(c.notices(), []);
});

ok('reply 沒送成功（4xx／5xx／例外）：公告放回、考勤提醒維持原本的狀態判定', () => {
  [[{ replyCodes: [500] }, 'noonly'], [{ replyCodes: [400] }, 'noonly'], [{ throwReply: true }, 'noonly']].forEach(([net]) => {
    const c = make(); c.hook([dmsg('綁定簽核通知 DZY901', UB)]); Object.assign(c.net, net);
    c.hook([gmsg('早安')]);
    assert.deepStrictEqual(c.notices(), [BOUND_NOTICE('DZY901')], JSON.stringify(net));
  });
  const d = make(); d.enqueue(); d.hook([dmsg('綁定簽核通知 DZY901', UB)]); d.net.replyCodes = [400];
  d.hook([gmsg('早安')]);
  assert.deepStrictEqual(d.notices(), [BOUND_NOTICE('DZY901')]);
  assert.ok(d.status().every(s => /:pending$/.test(s)), '4xx：考勤提醒回 pending（原本行為）');
  d.hook([gmsg('午安')]);
  assert.ok(d.status().every(s => /:delivered$/.test(s))); assert.deepStrictEqual(d.notices(), []);
});

ok('開關關掉後：寄放的公告不再帶出（群組行為與沒有功能時相同），考勤提醒照常', () => {
  const c = make(); c.hook([dmsg('綁定簽核通知 DZY901', UB)]); delete c.props.APV_BIND_ON; c.enqueue();
  c.hook([gmsg('早安')]);
  const solo = make({ props: { APV_BIND_ON: undefined } }); solo.enqueue(); solo.hook([gmsg('早安')]);
  assert.deepStrictEqual(texts(c.net.replies[1]), texts(solo.net.replies[0]));   // 與完全沒有公告時逐字相同
  assert.deepStrictEqual(c.notices(), [BOUND_NOTICE('DZY901')]);
});

// ═══════════ 發私訊：名冊 → 綁定表 → no_line ═══════════
ok('發私訊四種情況：名冊有／名冊沒有但綁定表有／兩者都沒有／無打卡對照但綁定表有', () => {
  const c = make();
  c.hook([gmsg('綁定簽核通知 DZY902', UB)]);          // 綁定表：DZY902 ↔ UB
  c.hook([gmsg('綁定簽核通知 DZY903', UC)]);          // DZY903 ↔ UC（下面用「無對照」）
  const r = c.notify([
    nitem({ op: OP(1), emp_no: 'DZY901', to: [{ store: 'gf', emp_id: 'E901' }] }),   // 名冊有（UA）
    nitem({ op: OP(2), emp_no: 'DZY902', to: [{ store: 'gf', emp_id: 'E902' }] }),   // 名冊列沒有 line_user_id，但綁定表有（UB）
    nitem({ op: OP(3), emp_no: 'DZY999', to: [{ store: 'gf', emp_id: 'E902' }] }),   // 兩者都沒有
    nitem({ op: OP(4), emp_no: 'DZY903', to: [] })                                    // 完全沒有打卡對照，綁定表有（UC）
  ]);
  assert.deepStrictEqual(r.results.map(x => x.result), ['sent', 'sent', 'no_line', 'sent']);
  assert.deepStrictEqual(c.net.pushes.map(p => p.to), [UA, UB, UC]);
  const j = JSON.stringify(r); [UA, UB, UC].forEach(u => assert.ok(!j.includes(u), '回應不含 userId'));
});

ok('名冊有時優先用名冊（不看綁定表）；名冊對不到又沒綁定表分頁 → no_line（不建分頁）；解除後不再收到', () => {
  const c = make(); c.hook([gmsg('綁定簽核通知 DZY901', UB)]);
  assert.strictEqual(c.notify([nitem()]).results[0].result, 'sent'); assert.strictEqual(c.net.pushes[0].to, UA, '名冊優先');
  const d = make();
  assert.strictEqual(d.notify([nitem({ emp_no: 'DZY902', to: [{ store: 'gf', emp_id: 'E902' }] })]).results[0].result, 'no_line');
  assert.strictEqual(d.bind(), null, '發送端只讀、不建分頁');
  const e = make(); e.hook([gmsg('綁定簽核通知 DZY902', UB)]);
  assert.strictEqual(e.notify([nitem({ op: OP(5), emp_no: 'DZY902', to: [] })]).results[0].result, 'sent');
  e.hook([gmsg('解除簽核通知', UB)]);
  assert.strictEqual(e.notify([nitem({ op: OP(6), emp_no: 'DZY902', to: [] })]).results[0].result, 'no_line');
});

ok('發送端只認 active 列；重綁後只發給新的人；APV_BIND_ON 關掉後已綁的人仍收得到（發送開關另一把）', () => {
  const c = make(); c.hook([gmsg('綁定簽核通知 DZY902', UB)]); c.hook([gmsg('綁定簽核通知 DZY902', UC)]);
  delete c.props.APV_BIND_ON;
  const r = c.notify([nitem({ emp_no: 'DZY902', to: [] })]);
  assert.strictEqual(r.results[0].result, 'sent'); assert.strictEqual(c.net.pushes[0].to, UC);
});

ok('綁定表讀不到（表頭被改壞）→ unreadable（重試）；emp_no 格式不對 → bad_input；to 空又沒有 emp_no → bad_input；emp 別名可用', () => {
  const c = make(); c.hook([gmsg('綁定簽核通知 DZY902', UB)]);
  c.ss.getSheetByName('apv_line_bind').getRange(1, 1).setValue('壞掉');
  assert.strictEqual(c.notify([nitem({ emp_no: 'DZY902', to: [] })]).results[0].result, 'unreadable');
  const d = make();
  ['dzy901', 'DZY1', 'DZY901x', 5, {}].forEach((v) => assert.deepStrictEqual(d.notify([nitem({ emp_no: v })]), { ok: false, error: 'bad_input' }, JSON.stringify(v)));
  assert.deepStrictEqual(d.notify([nitem({ emp_no: undefined, to: [] })]), { ok: false, error: 'bad_input' });
  const e = make(); const it = nitem({ to: [] }); it.emp = it.emp_no; delete it.emp_no; e.hook([gmsg('綁定簽核通知 DZY901', UB)]);
  assert.strictEqual(e.notify([it]).results[0].result, 'sent');
  assert.strictEqual(d.net.pushes.length, 0);
});

ok('只新增 apv_line_bind 一張分頁：沒碰 roster／events／att_alert_queue 的內容（綁定與解除前後逐格相同）', () => {
  const c = make(); c.enqueue();
  const snap = () => ['roster', 'events', 'att_alert_queue'].map(nm => JSON.stringify(c.ss.getSheetByName(nm).getDataRange().getValues()));
  const before = snap();
  c.hook([gmsg('綁定簽核通知 DZY901', UB)]); c.hook([dmsg('綁定簽核通知 DZY902', UC)]); c.hook([gmsg('解除簽核通知', UB)]);
  assert.deepStrictEqual(snap(), before);
  assert.deepStrictEqual(c.ss.getSheets().map(s => s.name).sort(), ['apv_line_bind', 'att_alert_queue', 'events', 'roster']);
});

console.log('\n共 ' + n + ' 項全過');
