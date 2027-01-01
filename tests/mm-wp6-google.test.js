// 考勤正本搬到 mini｜WP6 Google 端換版 G1–G4（2026-12-04；設計稿 design.md 第 9 節、10.2「WP6」）
//   G1 補證明收簽名（req_attach，簽名對象＝工號|申請編號|attach_id）；沒帶簽名時跟改版前逐字相同
//   G2 relay_pull 帶列＋with.m_rows:true 才多回 config.lock_rows（G_LOCK_ROWS 開關狀態＋範圍）；沒帶 m_rows（正本全關、舊版 mini）：回應逐字不變（12/05 第 5 輪）
//   G3 relay_pull 帶列＋with.m_rows:true 才多帶兩張打回留底（approved_revoked、leave_revoked）；沒帶＝整份與改版前逐字相同
//   G4 鎖月訊息：正本在 Mac mini 的店（recon.rows.src='master'）換確認頁的字；沒帶 src＝存的內容與訊息跟改版前逐字相同
// 「改版前」＝git 基準（預設 79c1b0e＝origin/main 2026-12-04，可用 MM_WP6_BASE 換）；拿不到基準時只印跳過、其餘照跑。
// 名字、金鑰都是假的。跑法：node tests/mm-wp6-google.test.js
'use strict';
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { make, T, check, done, R, ROOT } = require('./helpers/gs-sandbox');

const BASE = process.env.MM_WP6_BASE || '79c1b0e';
let baseSrc = null;
try { baseSrc = ['Requests.gs', 'DutyFeed.gs', 'RelayG.gs'].reduce((o, f) => { o[f] = execFileSync('git', ['-C', ROOT, 'show', BASE + ':apps-script/' + f], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); return o; }, {}); }
catch (e) { console.log('• 跳過「跟改版前逐字相同」那幾條：拿不到基準版本 ' + BASE); }

const KEY = 'k'.repeat(32), STORE = 'mztjs', HUB = 'https://hub.test/exec', RKEY = 'relay-key-for-tests-0123456789';
const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const YOU = { emp_id: 'E02', name: '測試二', key: 'K2', device_id: 'D2', active: 'TRUE', line_user_id: 'U2' };
const GOOGLE = { DUTY_PUSH_KEY: KEY, DUTY_PUSH_STORE: STORE };
const MINI = Object.assign({ DUTY_AUTH: 'mini' }, GOOGLE);
const LV = { kind: 'leave', leave_type: '事假', hours: 8, reason: '家裡有事', date: '2026-11-16' };
const ATT = '1AbCdEfGhIjKlMnOpQrStUvWxYz_-012', ATT2 = '1ZyXwVuTsRqPoNmLkJiHgFeDcBa_-987';
const R16 = (n) => 'r' + String(n).padStart(16, '0');

// ───────── G1：補證明簽名 ─────────
/** useBase：把 Requests.gs／DutyFeed.gs 換成改版前的（其餘檔不變）。屬性讀取次數照實數。 */
function world(props, useBase) {
  const m = make({ now: T('2026-11-17T10:00:00'), props: Object.assign({ REQ_SEG2_KINDS: 'ot,leave,trip' }, props || {}),
    config: { PAYROLL_API: HUB, PAYROLL_STORE: 'MZTJS' }, self: { roster: [ME, YOU], events: [] },
    fetch: (url, opt) => {
      let b = null; try { b = JSON.parse(opt.payload); } catch (e) { return undefined; }
      if (!b || url !== HUB) return undefined;
      if (b.action === 'line_hub_pay_lock') return b.id_token === 'TOK_U1' || b.id_token === 'TOK_U2' ? { ok: true, store: 'MZTJS', ym: b.ym, locked: false } : { ok: false, error: 'invalid_id_token' };
      if (b.action === 'line_hub_req_quota') return b.id_token ? { ok: true, quota: [], annual_from: '' } : { ok: false, error: 'invalid_id_token' };
      if (b.action === 'payroll_leave_options' && b.lock_only === true) return b.mgr_key === 'AK' ? { ok: true, store: 'MZTJS', ym: b.ym, lock_only: true, locked: false } : { ok: false, error: 'unauthorized' };
      if (b.action === 'payroll_annual_from') return { ok: true, annual_from: '' };
      return { ok: false, error: 'unknown' };
    } });
  if (useBase) { m.run(baseSrc['Requests.gs']); m.run(baseSrc['DutyFeed.gs']); }
  m.sb.console = { log: () => {}, warn: () => {}, info: () => {}, error: () => {} };
  let reads = 0; const ps0 = m.sb.PropertiesService.getScriptProperties;
  m.sb.PropertiesService = { getScriptProperties: () => { const p = ps0(); return { getProperty: (k) => { reads++; return p.getProperty(k); }, getProperties: () => { reads++; return p.getProperties(); }, setProperty: p.setProperty, deleteProperty: p.deleteProperty }; } };
  m.reads = () => reads;
  m.post = (b) => { m.advance(1000); m.run('READ_MEMO_ = null;'); return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text); };
  m.rows = () => { const sh = m.self.sh.requests; if (!sh) return []; const h = sh.values[0]; return sh.values.slice(1).map((r) => { const o = {}; h.forEach((k, i) => { o[k] = r[i] === undefined ? '' : r[i]; }); return o; }); };
  m.sheets = () => JSON.stringify(Object.keys(m.self.sh).sort().map((k) => [k, m.self.sh[k].values]));
  return m;
}
const target = (b) => b.action === 'req_attach' ? [b.emp_id, b.id, b.attach_id].join('|') : b.action === 'req_cancel' ? b.emp_id + '|' + b.id : [b.emp_id, b.req_id, b.kind, b.date].join('|');
const sign = (b, opt) => crypto.createHmac('sha256', (opt && opt.key) || KEY).update(['wb', '1', (opt && opt.store) || STORE, b.action, b.wb_id, String(b.wb_ts), target(b)].join('|'), 'utf8').digest('hex');
/** 營運系統會送的補證明：簽名只綁 工號|申請編號|attach_id；opt.after＝簽完才改（模擬被竄改） */
function wbAttach(m, wbId, id, extra, opt) {
  const b = Object.assign({ action: 'req_attach', mgr_key: 'AK', id: id, attach_id: ATT, emp_id: 'E01' }, extra || {});
  b.wb_id = wbId; b.wb_ts = m.sb.Date.now() + 1000; b.wb_sig = sign(b, opt);
  if (opt && opt.after) Object.assign(b, opt.after);
  return b;
}
const submitLeave = (m, rid, extra) => m.post(Object.assign({ action: 'req_submit', id_token: 'TOK_U1', req_id: rid }, LV, extra || {}));
const attachOf = (m, id) => (m.rows().filter((r) => r.id === id)[0] || {}).attach_id;

console.log('══ G1 簽名向量（對象＝工號|申請編號|attach_id）══');
{
  const m = world(MINI);
  const b = { action: 'req_attach', wb_id: 'r0123456789abcdef', wb_ts: 1764800000000, emp_id: 'E01', id: 'r1764000000000ab', attach_id: ATT };
  check('V1', '對象欄＝工號|申請編號|attach_id；簽名＝固定向量（與獨立算的 HMAC 一致）',
    [m.sb.dutyWbTarget_('req_attach', b), m.sb.dutyWbSign_(m.sb.dutyWbMsg_('mztjs', 'req_attach', b), KEY), sign(b)],
    ['E01|r1764000000000ab|' + ATT, 'e271abedbb6ccaa961c79e8107e6dbf9ba6b3b602f2ffdd87c2fb2b1e657d40b', 'e271abedbb6ccaa961c79e8107e6dbf9ba6b3b602f2ffdd87c2fb2b1e657d40b']);
  check('V2', '舊的幾種對象欄沒被動到（送單／取消／核定／審單）', [
    m.sb.dutyWbTarget_('req_submit', { emp_id: 'E01', req_id: 'r9', kind: 'leave', date: '2026-11-16' }), m.sb.dutyWbTarget_('req_cancel', { emp_id: 'E01', id: 'r9' }),
    m.sb.dutyWbTarget_('mgr_approve', { emp_id: 'E01', date: '2026-11-16', base_ver: 'v1' }), m.sb.dutyWbTarget_('mgr_req_decide', { id: 'r9', decision: 'approve' })],
    ['E01|r9|leave|2026-11-16', 'E01|r9', 'E01|2026-11-16|v1', 'r9|approve']);
}

console.log('\n══ G1 補證明：簽名寫回 ══');
for (const [tag, props] of [['mini', MINI], ['google', GOOGLE]]) {
  const m = world(props);
  const s = submitLeave(m, R16(1)); const id = s.request && s.request.id;
  const r = m.post(wbAttach(m, R16(21), id));
  check('A01' + tag, '簽名對＋代管主管金鑰對＋工號在職有綁、沒有 token（' + tag + ' 模式）：附件 ID 寫進那張單、回申請內容', [s.ok, r.ok, r.dup, attachOf(m, id)], [true, true, undefined, ATT], r.ok ? '' : r.error + '｜' + r.message);
  const b = m.post(wbAttach(m, R16(21), id));
  const c = (Object.keys(m.cache).forEach((k) => delete m.cache[k]), m.post(wbAttach(m, R16(21), id)));
  check('A02' + tag, '同一個 wb_id 重送：dup:true 不多寫；暫存區清掉再送也一樣（同附件，結果不變）', [b.ok, b.dup, c.ok, attachOf(m, id), m.rows().length], [true, true, true, ATT, 1]);
  const d = m.post(wbAttach(m, R16(22), id, { attach_id: ATT2 }));
  check('A03' + tag, '換一張證明（新 wb_id、新 attach_id）：改成新的（主管看最新的）', [d.ok, attachOf(m, id)], [true, ATT2]);
}
{
  const m = world(MINI), g = world(GOOGLE);
  const id = submitLeave(m, R16(1)).request.id, gid = submitLeave(g, R16(1)).request.id;
  const t1 = m.post(wbAttach(m, R16(31), id, null, { after: { attach_id: ATT2 } }));
  const t2 = m.post(wbAttach(m, R16(32), id, null, { after: { id: 'rOther' } }));
  const t3 = m.post(wbAttach(m, R16(33), id, null, { after: { emp_id: 'E02' } }));
  const t4 = m.post(wbAttach(m, R16(34), id, null, { key: 'x'.repeat(32) }));
  const t5 = m.post(wbAttach(m, R16(35), id, null, { store: 'other' }));
  const t6 = m.post(Object.assign(wbAttach(m, R16(36), id), { wb_sig: 'zz' }));
  check('A04', '簽完才改附件 ID／申請編號／工號、金鑰錯、店別錯、簽名格式錯（mini 模式）：回 bad_sig／bad_wb、不寫', [t1.error, t2.error, t3.error, t4.error, t5.error, t6.error, attachOf(m, id)], ['bad_sig', 'bad_sig', 'bad_sig', 'bad_sig', 'bad_sig', 'bad_wb', '']);
  const u1 = g.post(wbAttach(g, R16(31), gid, null, { after: { attach_id: ATT2 } }));
  check('A05', 'google 模式簽名不合格＝當沒帶（照以前用 id_token）→ 沒有 token＝invalid_id_token，不寫', [u1.error, attachOf(g, gid)], ['invalid_id_token', '']);
  const u2 = g.post(Object.assign(wbAttach(g, R16(37), gid, null, { after: { attach_id: ATT2 } }), { id_token: 'TOK_U1' }));
  check('A05b', 'google 模式簽名被竄改、但帶了本人的 token：照 id_token 那條寫（這是以前就有的路，只認 token 的人）', [u2.ok, attachOf(g, gid)], [true, ATT2]);
}
{
  const m = world(MINI);
  const id = submitLeave(m, R16(1)).request.id;
  const r1 = m.post(wbAttach(m, R16(41), id, { mgr_key: 'WRONG' }));
  const r2 = m.post(wbAttach(m, R16(42), id, { mgr_key: 'MK' }));
  const r3 = m.post(wbAttach(m, R16(43), id, { mgr_key: '' }));
  check('A06', '主管金鑰錯／一般值班主管金鑰（不是營運系統代管那把）／空白：unauthorized，不寫', [r1.error, r2.error, r3.error, attachOf(m, id)], ['unauthorized', 'unauthorized', 'unauthorized', '']);
}
{
  const m = world(MINI);
  const id = submitLeave(m, R16(1)).request.id;
  const yid = m.post(Object.assign({ action: 'req_submit', id_token: 'TOK_U2', req_id: R16(2) }, LV, { date: '2026-11-17' })).request.id;
  const r1 = m.post(wbAttach(m, R16(51), yid));                                        // E01 簽名、別人的單
  const r2 = m.post(wbAttach(m, R16(52), 'rNOPE'));                                    // 沒有這張單
  const r3 = m.post(wbAttach(m, R16(53), id, { attach_id: 'x y' }));                  // 附件 ID 格式不對（簽名是對的）
  const r4 = m.post(wbAttach(m, R16(54), id, { emp_id: 'E99' }));                     // 名冊沒有
  const r5 = m.post(wbAttach(m, R16(55), id, { emp_id: '' }));
  check('A07', '別人的單／不存在的單／附件 ID 格式錯／名冊沒有的工號／空工號：not_found、not_found、bad_attach、not_bound、not_bound，都不寫',
    [r1.error, r2.error, r3.error, r4.error, r5.error, attachOf(m, yid), attachOf(m, id)], ['not_found', 'not_found', 'bad_attach', 'not_bound', 'not_bound', '', '']);
}
{
  const m = world(MINI);
  const ot = m.post(Object.assign({ action: 'req_submit', id_token: 'TOK_U1', req_id: R16(3) }, { kind: 'ot', date: '2026-11-16', start: '18:00', end: '20:00', reason: '加班' }));
  const lv = submitLeave(m, R16(4), { date: '2026-11-15' });
  m.post({ action: 'req_cancel', id_token: 'TOK_U1', id: lv.request && lv.request.id });
  const a = ot.request && ot.request.id, b = lv.request && lv.request.id;
  const r1 = a ? m.post(wbAttach(m, R16(61), a)) : { error: 'no_ot' };
  const r2 = m.post(wbAttach(m, R16(62), b));
  check('A08', '加班單補證明＝not_leave；已取消的請假單補證明＝not_pending；都不寫（原本的規則照舊）', [ot.ok, r1.error, r2.error, attachOf(m, a), attachOf(m, b)], [true, 'not_leave', 'not_pending', '', '']);
}
{
  const m = world(MINI);
  const id = submitLeave(m, R16(1)).request.id;
  const r1 = m.post(wbAttach(m, R16(71), id, { id_token: 'TOK_U2' }));
  const r2 = m.post(wbAttach(m, R16(72), id, { id_token: 'TOK_U1' }));
  check('A09', '簽名工號 E01、帶 E02 的 token：line_emp_mismatch 不寫；帶自己的 token 照寫', [r1.error, r2.ok, attachOf(m, id)], ['line_emp_mismatch', true, ATT]);
}
{
  const m = world(GOOGLE);
  const id = submitLeave(m, R16(1)).request.id;
  const r1 = m.post({ action: 'req_attach', id, attach_id: ATT, emp_id: 'E01', who: { me: ME, ss: 'x' }, wbWho: { me: ME, userId: 'U1' }, tokenless: true });
  check('A10', '外部請求想自己塞「已認好的人」（who／wbWho／emp_id／tokenless）：不採用，沒有 token＝invalid_id_token，不寫', [r1.error, attachOf(m, id)], ['invalid_id_token', '']);
}
{
  const m = world(MINI);
  const id = submitLeave(m, R16(1)).request.id;
  const r1 = m.post({ action: 'req_attach', id_token: 'TOK_U1', id, attach_id: ATT });
  const r2 = m.post({ action: 'req_attach', id_token: 'TOK_U2', id, attach_id: ATT2 });
  check('A11', '沒帶簽名（舊手機、mini 停機改送 Google）：照以前用 id_token 認人——本人寫得進去、別人 not_found（DUTY_AUTH=mini 也不擋，刻意放行）', [r1.ok, r2.error, attachOf(m, id)], [true, 'not_found', ATT]);
}

console.log('\n══ G1 沒帶簽名＝跟改版前逐字相同 ══');
if (baseSrc) {
  const run = (useBase, props) => {
    const m = world(props, useBase), out = [];
    const rec = (label, b) => { const n0 = m.reads(); const r = m.post(b); out.push([label, r, m.reads() - n0]); return r; };
    const id = rec('送單', Object.assign({ action: 'req_submit', id_token: 'TOK_U1', req_id: R16(1) }, LV)).request.id;
    const yid = rec('別人送單', Object.assign({ action: 'req_submit', id_token: 'TOK_U2', req_id: R16(2) }, LV, { date: '2026-11-17' })).request.id;
    const ot = rec('加班單', { action: 'req_submit', id_token: 'TOK_U1', req_id: R16(3), kind: 'ot', date: '2026-11-16', start: '18:00', end: '20:00', reason: '加班' }).request;
    rec('補證明（本人）', { action: 'req_attach', id_token: 'TOK_U1', id, attach_id: ATT });
    rec('再補一張', { action: 'req_attach', id_token: 'TOK_U1', id, attach_id: ATT2 });
    rec('補別人的單', { action: 'req_attach', id_token: 'TOK_U1', id: yid, attach_id: ATT });
    rec('不存在的單', { action: 'req_attach', id_token: 'TOK_U1', id: 'rNOPE', attach_id: ATT });
    rec('附件 ID 格式錯', { action: 'req_attach', id_token: 'TOK_U1', id, attach_id: 'a b' });
    rec('沒有附件 ID', { action: 'req_attach', id_token: 'TOK_U1', id });
    rec('加班單補證明', { action: 'req_attach', id_token: 'TOK_U1', id: ot && ot.id, attach_id: ATT });
    rec('token 壞', { action: 'req_attach', id_token: 'BAD', id, attach_id: ATT });
    rec('沒有 token', { action: 'req_attach', id, attach_id: ATT });
    rec('塞已認好的人', { action: 'req_attach', id, attach_id: ATT, who: { me: ME }, wbWho: { me: ME } });
    m.post({ action: 'req_cancel', id_token: 'TOK_U1', id });
    rec('已取消再補', { action: 'req_attach', id_token: 'TOK_U1', id, attach_id: ATT });
    return { out, sheets: m.sheets(), cacheKeys: Object.keys(m.cache).sort(), reads: m.reads() };
  };
  for (const [tag, props] of [['A', {}], ['B', MINI]]) {
    const a = run(true, props), b = run(false, props);
    // 2027-01-02 部分失敗記號：真的會寫入的補附（這兩筆）寫入前多讀 1 次總記號，其餘逐字相同
    const plus1 = (x) => (x[0] === '補證明（本人）' || x[0] === '再補一張' ? [x[0], x[1], x[2] + 1] : x);
    a.out.forEach((x, i) => check('S' + tag + String(i + 1).padStart(2, '0'), (tag === 'B' ? '［mini＋金鑰］' : '') + x[0] + '：回應相同、屬性讀取次數相同（成功補附多 1 次總記號）', b.out[i], plus1(x)));
    check('S' + tag + '90', '試算表最後內容相同（全部分頁）', b.sheets, a.sheets);
    check('S' + tag + '91', '暫存區鍵相同（沒帶簽名＝不留 dwb: 記號）', b.cacheKeys, a.cacheKeys);
    // 2027-01-02 部分失敗記號：本人取消、補附寫入前各多讀 1 次總記號 REVPART_ANY（語料裡成功取消 1 次、成功補附 2 次）
    check('S' + tag + '92', '屬性讀取總次數：只比改版前多成功取消 1 次＋成功補附 2 次', b.reads, a.reads + 3);
    check('S' + tag + '93', '對照組有效：語料裡有成功補附、也有被規則擋', [a.out.some((x) => x[0] === '補證明（本人）' && x[1].ok === true), a.out.some((x) => x[1].error === 'not_leave'), a.out.some((x) => x[1].error === 'not_pending')], [true, true, true]);
  }
}

// ───────── G2、G3：relay_pull ─────────
const RH_AP = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason'];
function pullWorld(props, useBase, withRevoked) {
  const m = make({ now: T('2026-12-02T10:00:00'), props: Object.assign({ REQ_BIND_FROM: 'off', RELAY_KEY: RKEY }, props || {}),
    self: { roster: [ME, YOU], events: [['2026-12-02T08:00:00', 'E01', 'in']],
      approved: [['2026-12-01', 'E01', '測試一', '09:00-18:00', '8', '正常', '值班主管', '2026-12-01T20:00:00+08:00', '', '']],
      leave: [['2026-12-01', '測試二', '事假', '4']] } });
  m.run(useBase ? baseSrc['RelayG.gs'] : R('apps-script/RelayG.gs'));
  if (withRevoked) {   // 兩張打回留底：作廢／撤銷認定時搬去的（approved 的表頭＋revoked_at／revoke_reason；leave 的表頭＋emp_id／revoked_at／revoke_reason）
    const clone = (name, head, rows) => { const sh = m.self.insertSheet(name); sh.appendRow(head); rows.forEach((r) => sh.appendRow(r)); return sh; };
    clone('approved_revoked', RH_AP.concat(['revoked_at', 'revoke_reason']), [
      ['2026-11-30', 'E02', '測試二', '09:00-18:00', '8', '正常', '值班主管', '2026-11-30T20:00:00+08:00', '', '', '2026-12-01T09:00:00+08:00', '作廢申請'],
      ['2026-11-30', 'E01', '測試一', '09:00-18:00', '8', '正常', '值班主管', '2026-11-30T20:01:00+08:00', '', '', '2026-12-01T09:00:00+08:00', '作廢申請'],
      ['2026-12-01', 'E02', '測試二', '09:00-13:00', '4', '正常', '值班主管', '2026-12-01T20:02:00+08:00', '', '', '2026-12-02T09:00:00+08:00', '撤銷認定曠職（值班主管）']]);
    clone('leave_revoked', ['日期', '姓名', '假別', '時數', 'emp_id', 'revoked_at', 'revoke_reason'], [
      ['2026-11-30', '測試二', '事假', '4', 'E02', '2026-12-01T09:00:00+08:00', '作廢申請']]);
  }
  return m;
}
// 2026-12-09：REQ_BIND_FROM 進了 RELAYG_PROPS_（有設才帶）。這支的假店把它設成 off（夾具用），會被帶出去；這裡測的是別的東西，所以拿掉它再比，其餘逐字不變。新鍵的測試在 relay-pull-seg2-props.test.js
const pull = (m, w) => { const r = JSON.parse(JSON.stringify(m.sb.handleRelayPull_({ relay_key: RKEY, with: w }))); if (r && r.props) delete r.props.REQ_BIND_FROM; return r; };

console.log('\n══ G3 帶列多帶兩張打回留底 ══');
{
  const m = pullWorld({}, false, true), r = pull(m, { rows: true, fp: true, m_rows: true });
  check('B01', '帶列：rows、fp 都是五張（核定、請假、申請＋兩張留底）', [Object.keys(r.rows).sort(), Object.keys(r.fp).sort()],
    [['approved', 'approved_revoked', 'leave', 'leave_revoked', 'requests'], ['approved', 'approved_revoked', 'leave', 'leave_revoked', 'requests']]);
  check('B02', 'approved_revoked：3 列、日期用 date 欄分組（11/30 兩列、12/01 一列）、列內有 revoked_at／revoke_reason、有 __row', [r.rows.approved_revoked.total, Object.keys(r.fp.approved_revoked).sort(), r.fp.approved_revoked['2026-11-30'].split(':')[0], r.fp.approved_revoked['2026-12-01'].split(':')[0],
    r.rows.approved_revoked.headers.slice(-2), r.rows.approved_revoked.rows.map((x) => x.__row)], [3, ['2026-11-30', '2026-12-01'], '2', '1', ['revoked_at', 'revoke_reason'], [2, 3, 4]]);
  check('B03', 'leave_revoked：1 列、日期用「日期」欄分組、指紋＝同一套算法（relayGFpOf_）', [r.rows.leave_revoked.total, Object.keys(r.fp.leave_revoked), r.fp.leave_revoked['2026-11-30'] === m.sb.relayGFpOf_('leave_revoked', [{ '日期': '2026-11-30', '姓名': '測試二', '假別': '事假', '時數': '4', emp_id: 'E02', revoked_at: '2026-12-01T09:00:00+08:00', revoke_reason: '作廢申請' }])['2026-11-30']], [1, ['2026-11-30'], true]);
  const w = pull(m, { fp: true, m_rows: true });
  check('B04', '只帶 fp：同樣五張指紋、沒有 rows', [Object.keys(w.fp).sort().length, 'rows' in w], [5, false]);
}
{
  const m = pullWorld({}, false, false), r = pull(m, { rows: true, fp: true, m_rows: true });
  check('B05', '兩張留底分頁不存在（沒人被打回過）：回空表（headers 空、0 列）、指紋空物件、不報錯', [r.ok, r.rows.approved_revoked, r.rows.leave_revoked, r.fp.approved_revoked, r.fp.leave_revoked, 'rows_error' in r], [true, { headers: [], total: 0, rows: [] }, { headers: [], total: 0, rows: [] }, {}, {}, false]);
}
{
  const m = pullWorld({}, false, true);
  m.self.sh.approved_revoked.getDataRange = () => { throw new Error('Exception: 服務發生錯誤 SECRET-INTERNAL'); };
  const r = pull(m, { rows: true, fp: true, m_rows: true });
  check('B06', '留底分頁讀不了：只那張標失敗（rows_error 只有它、fp 為 null），核定、請假、申請與另一張留底照常；回應不含內部訊息',
    [r.ok, r.rows_error, r.fp.approved_revoked, r.rows.approved_revoked, r.rows.approved.total, r.rows.leave_revoked.total, JSON.stringify(r).indexOf('SECRET') < 0],
    [true, { approved_revoked: 'read_failed' }, null, { error: 'read_failed' }, 1, 1, true]);
}

console.log('\n══ G2 帶列回報 G_LOCK_ROWS 開關狀態 ══');
for (const [v, on] of [[undefined, false], ['', false], ['0', false], ['1', true], ['yes', true], [' 1 ', true]]) {
  const m = pullWorld(v === undefined ? {} : { G_LOCK_ROWS: v }, false, false), r = pull(m, { rows: true, m_rows: true });
  check('C01', 'G_LOCK_ROWS=' + JSON.stringify(v) + ' → config.lock_rows.on＝' + on + '（範圍 month）', [r.config.lock_rows], [{ on, scope: 'month' }]);
}
{
  const m = pullWorld({ G_LOCK_ROWS: '1' }, false, false);
  check('C02', '只帶 fp 也有；沒帶列（含只帶名冊、公告）＝config 沒有 lock_rows、一個字都不多', [pull(m, { fp: true, m_rows: true }).config.lock_rows, 'lock_rows' in pull(m, {}).config, 'lock_rows' in pull(m, { roster: true, props: true, sheets: true }).config], [{ on: true, scope: 'month' }, false, false]);
  const p = m.sb.PropertiesService.getScriptProperties();
  const before = JSON.stringify(m.props);
  pull(m, { rows: true, m_rows: true });
  check('C03', '唯讀：拉回不改指令碼屬性', JSON.stringify(m.props), before);
}

console.log('\n══ G2／G3 對舊版 mini 的影響＝沒有（跟改版前比）══');
if (baseSrc) {
  const strip = (o) => { o = JSON.parse(JSON.stringify(o)); if (o.rows) { delete o.rows.approved_revoked; delete o.rows.leave_revoked; } if (o.fp) { delete o.fp.approved_revoked; delete o.fp.leave_revoked; } if (o.config) delete o.config.lock_rows; return o; };
  for (const [tag, w] of [['不帶 with', undefined], ['名冊＋屬性＋sheets', { roster: true, props: true, sheets: true }], ['帶列＋fp', { rows: true, fp: true, roster: true, props: true, sheets: true }], ['只帶 fp', { fp: true }], ['帶 mark／changes', { rows: true, mark: 'on', changes: Date.now() }]]) {
    for (const [lk, props] of [['關', {}], ['開', { G_LOCK_ROWS: '1' }]]) {
      const a = pull(pullWorld(props, true, true), w), b = pull(pullWorld(props, false, true), w);
      // 2026-12-05 第 5 輪審查擋項 2：沒帶 with.m_rows（正本全關的快速通道、舊版 mini）＝整份回應不拿掉任何欄位也跟改版前逐字相同
      check('D01', 'relay_pull（' + tag + '，G_LOCK_ROWS ' + lk + '，沒帶 m_rows）：整份回應與改版前逐字相同', JSON.stringify(b), JSON.stringify(a));
      const wm = Object.assign({}, w || {}, { m_rows: true }), am = pull(pullWorld(props, true, true), wm), bm = pull(pullWorld(props, false, true), wm);
      check('D02', '　帶 m_rows：拿掉新欄位（兩張留底、lock_rows）後與改版前逐字相同', JSON.stringify(strip(bm)), JSON.stringify(am));
    }
  }
  const a = pull(pullWorld({}, true, true), { rows: true, fp: true, m_rows: true }), b = pull(pullWorld({}, false, true), { rows: true, fp: true, m_rows: true });
  check('D03', '對照組有效：帶 m_rows 時新版真的比舊版多（兩張留底＋lock_rows）', [Object.keys(b.rows).length - Object.keys(a.rows).length, 'lock_rows' in b.config, 'lock_rows' in a.config], [2, true, false]);
  // 舊版 mini（mala-clock-relay origin/main gstore.js／primary.js）只走它自己的 ROW_SHEETS＝['approved','leave','requests']：用同一個迴圈讀新舊兩份，結果相同
  const OLD = ['approved', 'leave', 'requests'];
  check('D04', '舊版 mini 讀法（只走自己認得的三張）：rows 與 fp 逐字相同', OLD.map((k) => [JSON.stringify(b.rows[k]), JSON.stringify(b.fp[k])]), OLD.map((k) => [JSON.stringify(a.rows[k]), JSON.stringify(a.fp[k])]));
}

// ───────── G4：鎖月訊息 ─────────
console.log('\n══ G4 鎖月訊息（正本在 Mac mini 的店）══');
const MIN = 60000, SS = 'SS1';
function lockWorld(useBase) {
  const m = make({ now: T('2026-12-02T10:00:00'), props: { REQ_BIND_FROM: 'off', RELAY_KEY: RKEY, G_LOCK_ROWS: '1' }, self: { roster: [], events: [] } });
  m.run(useBase ? baseSrc['RelayG.gs'] : R('apps-script/RelayG.gs'));
  const sb = m.sb;
  sb.__now = T('2026-11-16T01:57:00'); sb.handleRelayMode_({ relay_key: RKEY, on: true, stores: [SS] }); sb.__now = T('2026-12-02T10:00:00');
  const okRows = (over) => Object.assign({ fp: 'ok', bad: [], unwb: 0, conflict: 0, unwb_all: 0, conflict_all: 0, at: sb.__now, why: '' }, over || {});
  const recon = (rows) => sb.handleRelayMode_({ relay_key: RKEY, recon: { [SS]: { '2026-11': { ok: true, mini: 120, g: 120, at: sb.__now, rows } } } });
  const block = () => { const r = sb.payGReconBlock_('2026-11', SS); return r ? [r.error, r.message] : null; };
  const stored = () => m.props.G_RECON;
  return { m, sb, okRows, recon, block, stored };
}
const MSG = (n) => '考勤正本（Mac mini）和 Google 這個月還有 ' + n + ' 筆沒對齊，這次沒有鎖定。請找資訊部處理。';
{
  const w = lockWorld(false);
  w.recon(w.okRows({ src: 'master' })); check('E01', '正本店、全部一致：可鎖（null）', w.block(), null);
  w.recon(w.okRows({ src: 'master', unwb: 2, unwb_all: 2 })); check('E02', '正本店、2 筆還沒寫回：擋，錯誤碼不變（g_rows_unwb），字＝確認頁原字（2 筆）', w.block(), ['g_rows_unwb', MSG(2)]);
  w.recon(w.okRows({ src: 'master', conflict: 1, conflict_all: 1 })); check('E03', '正本店、1 筆衝突：g_rows_conflict、確認頁原字（1 筆）', w.block(), ['g_rows_conflict', MSG(1)]);
  w.recon(w.okRows({ src: 'master', unwb: 2, conflict: 3 })); check('E03b', '　未寫回 2＋衝突 3：算在一起（5 筆）；擋的是先判到的未寫回', w.block(), ['g_rows_unwb', MSG(5)]);
  w.recon(w.okRows({ src: 'master', fp: 'bad', bad: ['approved 11/03', 'leave 11/04'] })); check('E04', '正本店、指紋 2 天對不上：g_rows_fp、確認頁原字（2 筆）', w.block(), ['g_rows_fp', MSG(2)]);
  w.recon(w.okRows({ src: 'master', fp: 'bad', bad: ['approved 11/03'], n: 7 })); check('E05', '　mini 有給總數 n＝7：以它為準', w.block(), ['g_rows_fp', MSG(7)]);
  w.recon(w.okRows({ src: 'master', fp: 'unknown', why: '還有 3 筆正在寫回' })); check('E06', '正本店、還沒比完：照舊的「還沒比對完」字（不是沒對齊那種）', w.block()[0], 'g_rows_fp_unknown');
  w.recon(w.okRows({ src: 'master', unwb: null })); check('E07', '正本店、問不到筆數：照舊（g_rows_count_unknown）', w.block()[0], 'g_rows_count_unknown');
  w.recon(w.okRows({ src: 'master', at: w.sb.__now - 31 * MIN })); check('E08', '正本店、回報超過 30 分鐘：照舊（g_rows_stale）', w.block()[0], 'g_rows_stale');
  w.recon(undefined); check('E09', '正本店、沒回報：照舊（g_rows_missing）', w.block()[0], 'g_rows_missing');
}
if (baseSrc) {
  const cases = [{ fp: 'ok' }, { unwb: 2, unwb_all: 2 }, { conflict: 1, conflict_all: 1 }, { fp: 'bad', bad: ['approved 11/03'] }, { fp: 'unknown', why: '原因' }, { unwb: null }, { src: 'x' }, { src: 'master ' }, { src: ['master'] }, { src: 'MASTER' }, { n: 9, unwb: 1, unwb_all: 1 }];
  for (const [i, over] of cases.entries()) {
    const a = lockWorld(true), b = lockWorld(false);
    a.recon(a.okRows(over)); b.recon(b.okRows(over));
    check('F' + String(i + 1).padStart(2, '0'), '沒帶 src:master（' + JSON.stringify(over) + '）：存下的對帳內容與擋的結果／訊息跟改版前逐字相同', [b.stored(), b.block()], [a.stored(), a.block()]);
  }
  const b = lockWorld(false); b.recon(b.okRows({ src: 'master', n: 4 }));
  check('F90', '對照組有效：帶 src:master 才多存 src／n 兩格', JSON.parse(b.stored())[SS]['2026-11'].rows.src + '|' + JSON.parse(b.stored())[SS]['2026-11'].rows.n, 'master|4');
}
{
  const w = lockWorld(false);
  w.recon(w.okRows({ src: 'master', n: -1 })); const j = JSON.parse(w.stored())[SS]['2026-11'].rows;
  check('F91', 'n 不是 0 以上整數：不存', ['src' in j, 'n' in j], [true, false]);
}

done();
