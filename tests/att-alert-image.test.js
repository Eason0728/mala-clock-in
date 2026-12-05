/* 行政群月結附「核定逾期次數」整理表圖片（2026-12-01 主管：「每個月一號候補出每個單位在上一個月度核定時數逾期的次數。一個單位一行。做成整理表制作成一張圖片」）。
 * mini（mala-store-ops server/att-overdue.js）產 PNG、放自己的 /store/att-img/<32 碼>.png，寄放月結時多帶 image:[網址]；這裡驗光復 AttAlert.gs：
 * 收（白名單前綴＝指令碼屬性 ATT_IMG_URL_PREFIX、32 碼 hex＋.png、每批 1 張、不合格丟掉文字照收）、旁支（不取代也不被取代、不改 ATT_RUN）、
 * 組訊息（圖片排在同一批月結文字後面、5 則上限共用）、送 image message、被截的圖記 truncated、舊版 AttAlert 讀到 image 不出錯（可退回）。
 * 共用夾具 tests/fixtures/att-alert-image-v1.json（mala-store-ops test/fixtures 同名檔逐字相同）。內容全是假的。 */
'use strict';
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const { make, T, check, done, R } = require('./helpers/gs-sandbox');
const ROOT = path.join(__dirname, '..');
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'att-alert-image-v1.json'), 'utf8'));
const PREFIX = FIX.prefix, URL0 = FIX.enqueue.image[0];
const fx = () => { const o = JSON.parse(JSON.stringify(FIX.enqueue)); delete o.action; return o; };

function world(src, props) {
  const m = make({ now: T('2026-12-01T09:00:00'), props: Object.assign({ ATT_ALERT_SVC_KEY: 'SVC', ATT_IMG_URL_PREFIX: PREFIX, ATT_GROUP_ID: 'G1' }, props || {}), fetch: (url) => (url.indexOf('/message/reply') >= 0 ? {} : undefined) });
  m.run(src || R('apps-script/AttAlert.gs'));
  m.sb.LINE_HUB_BOT_TOKEN = 'TOK';
  const sb = m.sb;
  const w = {
    m, sb,
    enq: (o) => sb.handleAttAlertEnqueue(Object.assign({ svcKey: 'SVC' }, o)),
    rows: () => sb.attAlertReadRows_(sb.attAlertSheet_()),
    sec: (s) => w.rows().filter((r) => r.section === s).map((r) => r.status),
    run: (d) => { const v = JSON.parse(m.props.ATT_STATE_RUN || '{}')[d]; return v === undefined ? null : v; },
    compose: () => JSON.parse(JSON.stringify(sb.attAlertCompose_(w.rows().filter((r) => r.status === 'pending'), {}))),
  };
  return w;
}
const ev = (id) => ({ type: 'message', replyToken: 'RT' + id, webhookEventId: 'E' + id, source: { type: 'group', groupId: 'G1', userId: 'U1' }, message: { type: 'text', text: 'hi' } });

// ── 寄放與帶出（夾具）──
{
  const w = world();
  check('I01', '夾具寄放：ok、notice 6 列＋image 1 列', [w.enq(fx()), w.sec('notice').length, w.sec('image')], [{ ok: true }, 6, ['pending']]);
  check('I02', 'image 列存網址原文', w.rows().filter((r) => r.section === 'image')[0].line, URL0);
  check('I03', '月結＋圖是旁支：不改 ATT_RUN', w.run('2026-12-01'), null);
  check('I04', '帶出內容＝夾具 expected_messages（文字一則、圖片接在後面）', w.compose(), FIX.expected_messages);
  w.sb.attAlertDeliver_(ev(1));
  const rep = w.sb.__fetches.filter((f) => f.url.indexOf('/message/reply') >= 0);
  const body = JSON.parse(rep[0].o.payload);
  check('I05', 'reply 送出：第 1 則 text、第 2 則 image message（原圖＝預覽圖）', body.messages, [{ type: 'text', text: FIX.expected_messages[0] }, FIX.expected_messages[1]]);
  check('I06', '帶出後 notice、image 都是 delivered', [...new Set(w.sec('notice')), ...w.sec('image')], ['delivered', 'delivered']);
  check('I07', '同一批重送＝dup，不會再寫一次圖', [w.enq(fx()), w.sec('image').length], [{ ok: true, dup: true }, 1]);
}

// ── 白名單 ──
{
  const w = world(null, { ATT_IMG_URL_PREFIX: '' });
  check('I10', '沒設 ATT_IMG_URL_PREFIX：圖丟掉、文字照收、回 image_dropped', [w.enq(fx()), w.sec('image').length, w.sec('notice').length], [{ ok: true, image_dropped: 1 }, 0, 6]);
}
{
  const w = world(null, { ATT_IMG_URL_PREFIX: 'http://example.test/store/att-img/' });
  check('I11', '前綴不是 https：一張都不收', w.enq(Object.assign(fx(), { batch_id: 'b-http', image: ['http://example.test/store/att-img/' + 'a'.repeat(32) + '.png'] })), { ok: true, image_dropped: 1 });
}
{
  const w = world();
  const bad = ['http://example.test/store/att-img/' + 'a'.repeat(32) + '.png', 'https://evil.test/store/att-img/' + 'a'.repeat(32) + '.png', PREFIX + 'A'.repeat(32) + '.png', PREFIX + 'a'.repeat(31) + '.png',
    PREFIX + 'a'.repeat(32) + '.jpg', PREFIX + 'a'.repeat(32) + '.png?x=1', PREFIX + '../' + 'a'.repeat(32) + '.png', PREFIX + 'x/' + 'a'.repeat(32) + '.png', 123, null];
  const got = bad.map((u, i) => w.enq(Object.assign(fx(), { batch_id: 'bad-' + i, image: [u] })).image_dropped || 0);
  check('I12', '不合格網址一律丟（http、別的網域、大寫、長度、副檔名、帶參數、../、子資料夾、非字串）', got, bad.map(() => 1));
  check('I13', 'image 不是陣列：丟掉、文字照收（不回 bad_input）', w.enq(Object.assign(fx(), { batch_id: 'bad-x', image: URL0 })), { ok: true, image_dropped: 1 });
  check('I14', '每批最多 1 張：第 2 張丟掉', [w.enq(Object.assign(fx(), { batch_id: 'two', image: [URL0, PREFIX + 'b'.repeat(32) + '.png'] })), w.rows().filter((r) => r.batch_id === 'two' && r.section === 'image').length], [{ ok: true, image_dropped: 1 }, 1]);
  check('I15', '這些批都沒有寫進不合格的圖', w.rows().filter((r) => r.section === 'image').map((r) => r.line), [URL0]);
}

// ── 旁支：不取代、不被取代 ──
{
  const w = world();
  w.enq({ run_date: '2026-12-01', batch_id: 'r1', seq: 5, state: [{ store: '', lines: ['測試一 本期空白 2 天'] }] });
  w.enq(Object.assign(fx(), { seq: 9 }));
  check('I20', '月結＋圖不取代當天考勤異常', w.sec('state'), ['pending']);
  w.enq({ run_date: '2026-12-02', batch_id: 'r2', seq: 20, state: [{ store: '', lines: ['測試二'] }] });
  check('I21', '隔天考勤批不取代圖', w.sec('image'), ['pending']);
  const msgs = w.compose();
  check('I22', '順序：月結文字 → 圖 → 考勤異常', [msgs.length, msgs[0] === FIX.expected_messages[0], msgs[1].type, String(msgs[2]).indexOf('【考勤異常】') === 0], [3, true, 'image', true]);
}

// ── 5 則上限 ──
{
  const w = world();
  const long = (n) => Array.from({ length: n }, (_, i) => `第 ${i} 行 ${'字'.repeat(60)}`);
  w.enq({ run_date: '2026-12-01', batch_id: 'monthly-2026-11', seq: 9, notice: ['▍月結', ...long(160)], image: [URL0] });   // 3 則文字
  w.enq({ run_date: '2026-12-01', batch_id: 'comp-1', seq: 10, comp: ['【加班補休】測試'] });
  w.enq({ run_date: '2026-12-01', batch_id: 'r1', seq: 11, state: [{ store: '', lines: ['測試一 本期空白 2 天'] }] });
  const pend = w.rows().filter((r) => r.status === 'pending');
  const msgs = w.sb.attAlertCompose_(pend, {});
  const types = msgs.map((x) => (typeof x === 'string' ? (x.indexOf('【加班補休】') === 0 ? 'comp' : x.indexOf('【考勤異常】') === 0 ? 'alert' : 'notice') : x.type));
  check('I30', '月結 3 則＋圖＋加班補休＝5 則，考勤異常被截', types, ['notice', 'notice', 'notice', 'image', 'comp']);
  const hid = w.sb.attAlertHiddenIds_(pend, msgs, {});
  check('I31', '沒印出：考勤異常那列記 truncated；圖片有送不算', [hid.length, pend.filter((r) => hid.indexOf(r.id) >= 0).map((r) => r.section)], [1, ['state']]);
}
{
  const w = world();
  const long = (n) => Array.from({ length: n }, (_, i) => `第 ${i} 行 ${'字'.repeat(60)}`);
  w.enq({ run_date: '2026-12-01', batch_id: 'monthly-2026-11', seq: 9, notice: ['▍月結', ...long(400)], image: [URL0] });   // 文字就超過 5 則
  const pend = w.rows().filter((r) => r.status === 'pending');
  const msgs = w.sb.attAlertCompose_(pend, {});
  check('I32', '文字已滿 5 則：圖被截掉', [msgs.length, msgs.some((x) => x && x.type === 'image')], [5, false]);
  check('I33', '被截的圖記 truncated（不重發）', w.sb.attAlertHiddenIds_(pend, msgs, {}).map((id) => pend.find((r) => r.id === id).section), ['image']);
}
{
  const w = world();
  w.enq({ run_date: '2026-12-01', batch_id: 'only-img', seq: 3, image: [URL0] });
  w.enq({ run_date: '2026-12-01', batch_id: 'n1', seq: 4, notice: ['公告一'] });
  check('I34', '沒有文字的批的圖放在所有公告後面', w.compose(), ['・公告一', FIX.expected_messages[1]]);
  w.m.props.ATT_IMG_URL_PREFIX = 'https://other.test/x/';
  const pend = w.rows().filter((r) => r.status === 'pending');
  const msgs = w.sb.attAlertCompose_(pend, {});
  check('I35', '寄放後前綴改了（網址不再合格）：圖不送、記 truncated', [msgs, w.sb.attAlertHiddenIds_(pend, msgs, {}).map((id) => pend.find((r) => r.id === id).section)], [['・公告一'], ['image']]);
}

{
  const w = world();
  w.enq({ run_date: '2026-12-01', batch_id: 'monthly-2026-11', seq: 3, notice: ['月結'], image: [URL0] });
  w.enq({ run_date: '2026-12-01', batch_id: 'n2', seq: 4, notice: ['另一則公告'] });
  check('I36', '兩批公告：圖緊接在自己那批文字後面，不是排到最後', w.compose(), ['・月結', FIX.expected_messages[1], '・另一則公告']);
}

// ── 退回：舊版 AttAlert.gs ──
{
  const BASE = process.env.ATT_IMG_BASE || '491c23e';
  let old = null;
  try { old = execFileSync('git', ['show', BASE + ':apps-script/AttAlert.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 << 20 }); } catch (e) { old = null; }
  if (old && old.indexOf('ATT_IMG_URL_PREFIX') < 0) {
    const n = world();
    n.enq(fx());   // 新版寫了 image 列
    const o = world(old);
    // 把新版寫好的列（含 image）原樣搬到舊版的分頁
    const sh = o.sb.attAlertSheet_();
    const src = n.sb.attAlertSheet_();
    sh.getRange(1, 1, src.getLastRow(), 12).setValues(src.getRange(1, 1, src.getLastRow(), 12).getValues());
    let msgs = null, err = null;
    try { msgs = o.sb.attAlertCompose_(o.rows().filter((r) => r.status === 'pending'), {}); } catch (e) { err = String(e); }
    check('I40', '舊版讀到 image 列不出錯，照樣帶出月結文字（圖不送）', [err, msgs], [null, [FIX.expected_messages[0]]]);
    const o2 = world(old);
    check('I41', '舊版收到帶 image 的寄放：文字照收、image 忽略', [o2.enq(fx()), o2.rows().map((r) => r.section).filter((s) => s !== 'notice')], [{ ok: true }, []]);
  } else check('I40', `取不到舊版 ${BASE}（略過）`, true, true);
}
done();
