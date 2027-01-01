// 考勤正本搬到 mini｜A1（2026-12-05 主管定案）：正本店送來、帶正本旗標（wb_m===1）且簽名驗過的核定，Google 不再比「版本」，規則照判。
//   簽名對象＝工號|日期|m:<m_seq>；同一個 m_seq 重送不重寫（回 ok＋dup）；沒帶旗標＝與改版前逐字相同（對基準 commit 逐筆比）。
// 基準＝feat/mm-wp6 改前的頭 34ca1b4（可用 MM_A1_BASE 換）；拿不到基準時只印跳過、其餘照跑。
// 名字、金鑰都是假的。跑法：node tests/mm-a1-master-approve.test.js
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { make, T, check, done, ROOT } = require('./helpers/gs-sandbox');

const KEY = 'k'.repeat(32), STORE = 'gf';
const ROSTER = [{ emp_id: 'E01', name: '測試一', key: 'K1', active: 'TRUE', line_user_id: 'U1' }, { emp_id: 'E02', name: '測試二', key: 'K2', active: 'TRUE', line_user_id: 'U2' }];
const EVENTS = [['2026-11-09T09:00:00', 'E01', 'in'], ['2026-11-09T17:00:00', 'E01', 'out'], ['2026-11-08T09:00:00', 'E01', 'in'], ['2026-11-08T17:00:00', 'E01', 'out'], ['2026-11-09T10:00:00', 'E02', 'in'], ['2026-11-09T18:00:00', 'E02', 'out']];
const MINI = { DUTY_AUTH: 'mini', DUTY_PUSH_KEY: KEY, DUTY_PUSH_STORE: STORE };
const GOOGLE = { DUTY_PUSH_KEY: KEY, DUTY_PUSH_STORE: STORE };
const BOGUS = 'AAAAAAAAAAAAAAAA';

function world(props) {
  const m = make({ now: T('2026-11-10T10:00:00'), props: Object.assign({ REQ_CARD_REASON_FROM: 'off' }, props || {}), self: { roster: ROSTER, events: EVENTS } });
  m.post = (b) => JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text);
  m.ver = (emp) => (m.post({ action: 'mgr_day', mgr_key: 'AK', date: '2026-11-09', with_ver: true }).employees.filter((e) => e.emp_id === emp)[0] || {}).ver;
  const ss = m.sb.getSS(), sh = m.sb.reqSheet_(ss, true), HD = m.run('REQ_HEADERS_');
  m.addReq = (o) => { const r = Object.assign({ created_at: '2026-11-01T09:00:00+08:00', status: 'pending', hours: 8, emp_id: 'E01', name: '測試一', kind: 'leave', leave_type: '事假', date: '2026-11-12' }, o); sh.appendRow(HD.map((k) => (r[k] === undefined ? '' : r[k]))); };
  m.dwm = () => Object.keys(m.props).filter((k) => k.indexOf('DWM_') === 0).sort();
  return m;
}
/** 簽名：wb_m===1 用新公式（工號|日期|m:序號），其餘用舊公式（工號|日期|base_ver）。old＝強制舊公式（模擬舊版 mini 簽的） */
function sign(o, opt) {
  opt = opt || {};
  const t = o.action === 'mgr_approve'
    ? ((o.wb_m === 1 && !opt.old) ? [o.emp_id, o.date, 'm:' + o.m_seq].join('|') : [o.emp_id, o.date, o.base_ver || ''].join('|'))
    : o.id;
  const msg = ['wb', '1', opt.store || STORE, o.action, o.wb_id, String(o.wb_ts), t].join('|');
  return crypto.createHmac('sha256', opt.key || KEY).update(msg, 'utf8').digest('hex');
}
const signed = (m, o, opt) => { const b = Object.assign({ wb_id: 'wb-test-0001', wb_ts: m.sb.Date.now() }, o); b.wb_sig = sign(b, opt); return b; };
const APV = (extra) => Object.assign({ action: 'mgr_approve', mgr_key: 'AK', acting_name: '店長甲（DZY001）', date: '2026-11-09', emp_id: 'E01', periods: [{ start: '09:00', end: '17:00' }] }, extra || {});
const MAPV = (seq, extra) => APV(Object.assign({ wb_m: 1, m_seq: seq }, extra || {}));
const pick = (r) => ({ ok: r.ok, error: r.error });
const count = (m) => m.approved().length;

// ───────── 無旗標：逐字同改版前（把同一串請求在基準與現在各跑一次，整包回應＋整張核定表＋指令碼屬性逐字比） ─────────
function plainRun() {
  const out = [];
  const grab = (m, tag, r) => out.push([tag, r, m.approved(), Object.keys(m.props).sort()]);
  for (const [mode, props] of [['mini', MINI], ['google', GOOGLE], ['strict', Object.assign({ DUTY_VER_STRICT: '1' }, GOOGLE)], ['off', {}]]) {
    const m = world(props);
    const v = m.ver('E01'), v2 = m.ver('E02');
    grab(m, mode + ':dry', m.post(signed(m, APV({ base_ver: v, dry_run: true }))));
    grab(m, mode + ':nosig', m.post(APV({ base_ver: v })));
    grab(m, mode + ':nosig-nobase', m.post(APV({ emp_id: 'E02', periods: [{ start: '10:00', end: '18:00' }] })));
    grab(m, mode + ':okold', m.post(signed(m, APV({ base_ver: v }))));
    grab(m, mode + ':dup', m.post(signed(m, APV({ base_ver: v }))));
    grab(m, mode + ':stale', m.post(signed(m, APV({ base_ver: BOGUS, wb_id: 'wb-test-0002' }))));
    grab(m, mode + ':nobase', m.post(signed(m, APV({ emp_id: 'E02', wb_id: 'wb-test-0003' }))));
    const bad = signed(m, APV({ emp_id: 'E02', base_ver: v2, wb_id: 'wb-test-0004' })); bad.wb_sig = bad.wb_sig.replace(/^./, (c) => (c === 'a' ? 'b' : 'a'));
    grab(m, mode + ':badsig', m.post(bad));
    grab(m, mode + ':flag-str', m.post(signed(m, APV({ emp_id: 'E02', base_ver: BOGUS, wb_m: '1', m_seq: 5, wb_id: 'wb-test-0005' }))));      // wb_m 不是數字 1＝沒有旗標，簽名照舊公式
    grab(m, mode + ':flag-true', m.post(signed(m, APV({ emp_id: 'E02', base_ver: v2, wb_m: true, m_seq: 5, wb_id: 'wb-test-0006' }))));
    grab(m, mode + ':flag-0', m.post(signed(m, APV({ emp_id: 'E02', base_ver: v2, wb_m: 0, m_seq: 'zz', wb_id: 'wb-test-0007' }))));
    m.addReq({ id: 'P1', date: '2026-11-09', emp_id: 'E02', name: '測試二' });
    grab(m, mode + ':pending', m.post(signed(m, APV({ emp_id: 'E02', base_ver: m.ver('E02'), wb_id: 'wb-test-0008' }))));
    grab(m, mode + ':check', m.post({ action: 'mgr_approve_check', mgr_key: 'AK', date: '2026-11-09', items: [{ emp_id: 'E01', periods: [{ start: '09:00', end: '17:00' }] }] }));
  }
  return out;
}
if (process.env.A1_DUMP) { process.stdout.write(JSON.stringify(plainRun(), (k, v) => (k === 'timing' ? undefined : v))); process.exit(0); }

console.log('══ 一、簽名對象與格式 ══');
{
  const m = world(MINI);
  const t = (b) => m.sb.dutyWbTarget_('mgr_approve', b);
  check('S1', '旗標（wb_m===1）：對象＝工號|日期|m:序號，不含 base_ver', [t({ emp_id: 'E01', date: '2026-11-09', base_ver: 'V', wb_m: 1, m_seq: 12 }), t({ emp_id: 'E01', date: '2026-11-09', wb_m: 1, m_seq: '12' })], ['E01|2026-11-09|m:12', 'E01|2026-11-09|m:12']);
  check('S2', '沒旗標／旗標不是數字 1：舊公式（工號|日期|base_ver）', [t({ emp_id: 'E01', date: 'D', base_ver: 'V' }), t({ emp_id: 'E01', date: 'D', base_ver: 'V', m_seq: 3 }), t({ emp_id: 'E01', date: 'D', base_ver: 'V', wb_m: '1', m_seq: 3 }), t({ emp_id: 'E01', date: 'D', base_ver: 'V', wb_m: true, m_seq: 3 })], ['E01|D|V', 'E01|D|V', 'E01|D|V', 'E01|D|V']);
  check('S3', '其他動作的對象欄不受旗標影響', [m.sb.dutyWbTarget_('mgr_req_decide', { id: 'r1', decision: 'approve', wb_m: 1, m_seq: 1 }), m.sb.dutyWbTarget_('mgr_req_void', { id: 'r9', wb_m: 1, m_seq: 1 })], ['r1|approve', 'r9']);
  check('S4', '簽名向量（與 Node crypto 獨立算的一致）', m.sb.dutyWbSign_(m.sb.dutyWbMsg_(STORE, 'mgr_approve', { wb_id: 'wb-vec-00001', wb_ts: 1764900000000, emp_id: 'E01', date: '2026-11-09', wb_m: 1, m_seq: 7 }), KEY),
    crypto.createHmac('sha256', KEY).update('wb|1|gf|mgr_approve|wb-vec-00001|1764900000000|E01|2026-11-09|m:7').digest('hex'));
  check('S5', 'm_seq 標準化：非負整數（數字或純數字字串）才收', [0, 12, '12', '007', 1.5, -1, 'abc', '', null, undefined, {}, '1234567890123456', NaN].map((v) => m.sb.dutyMSeqOf_(v)), ['0', '12', '12', '007', '', '', '', '', '', '', '', '', '']);
}

console.log('\n══ 二、旗標＋簽名驗過：不比版本，規則照判 ══');
{
  const m = world(MINI);
  const n0 = count(m);
  const r1 = m.post(signed(m, MAPV(1, { base_ver: BOGUS })));
  check('F1', 'mini 模式：旗標＋簽名對＋版本對不上（亂填 base_ver）→ 寫入', [pick(r1), count(m)], [{ ok: true, error: undefined }, n0 + 1]);
  const r2 = m.post(signed(m, MAPV(2, { emp_id: 'E02', periods: [{ start: '10:00', end: '18:00' }], wb_id: 'wb-test-0002' })));
  check('F2', '旗標不帶 base_ver 也收（不再回 need_base_ver）', [pick(r2), count(m)], [{ ok: true, error: undefined }, n0 + 2]);
  // 真的版本變動：Google 多了一張那天的已核准單（衍生欄、已讀時間都會讓版本變）
  const m2 = world(MINI);
  const v = m2.ver('E01');
  m2.addReq({ id: 'A1', status: 'rejected', date: '2026-11-09', emp_id: 'E01' });   // 已駁回的單：不擋核定、但版本會變
  check('F3a', '（對照）版本確實變了：這天的版本≠原本', m2.ver('E01') !== v, true);
  const nStale = count(m2);
  const un = m2.post(signed(m2, APV({ base_ver: v, wb_id: 'wb-test-0002' })));
  check('F3b', '（對照）沒旗標、舊公式簽名、版本變了 → stale_ver、不寫', [pick(un), count(m2)], [{ ok: false, error: 'stale_ver' }, nStale]);
  const fl = m2.post(signed(m2, MAPV(3, { base_ver: v, wb_id: 'wb-test-0003' })));
  check('F3c', '旗標＋同一個舊版本 → 寫入（刻意不比版本）', [pick(fl), count(m2)], [{ ok: true, error: undefined }, nStale + 1]);
  const row = m2.approved().slice(-1)[0];
  check('F3d', '寫進去的那列內容照常（日期、工號、姓名、時段、時數、核定人）', [row[0], row[1], row[2], row[4], row[6]], ['2026-11-09', 'E01', '測試一', 8, '店長甲（DZY001）']);
  check('F4', '回應與一般核定同形（含 approved_hours、status_text、entered_at）', [typeof fl.approved_hours, typeof fl.status_text, typeof fl.entered_at, fl.dup], ['number', 'string', 'string', undefined]);
}
{
  // 規則照判：待審單、鎖月、未來日
  const m = world(MINI);
  m.addReq({ id: 'P1', date: '2026-11-09', emp_id: 'E01' });
  const n0 = count(m);
  const r = m.post(signed(m, MAPV(1, { base_ver: BOGUS })));
  check('R1', '旗標但那天有待審單 → 照舊拒收 pending_request，不是 stale_ver，不寫', [pick(r), count(m), m.dwm()], [{ ok: false, error: 'pending_request' }, n0, []]);
  const r2 = m.post(signed(m, MAPV(2, { date: '2026-11-11', wb_id: 'wb-test-0002' })));
  check('R2', '旗標但核定還沒到的日子的上班時段 → 照舊 future_date', [pick(r2), count(m)], [{ ok: false, error: 'future_date' }, n0]);
  const r3 = m.post(signed(m, MAPV(3, { base_ver: BOGUS, wb_id: 'wb-test-0003', mgr_key: 'WRONG' })));
  check('R3', '旗標但主管金鑰錯 → unauthorized（不是 stale_ver），不寫', [pick(r3), count(m)], [{ ok: false, error: 'unauthorized' }, n0]);
  const r4 = m.post(signed(m, MAPV(4, { wb_id: 'wb-test-0004', emp_id: 'E99' })));
  check('R4', '旗標但名冊沒有這個人 → 照舊 invalid_emp_id', [pick(r4), count(m)], [{ ok: false, error: 'invalid_emp_id' }, n0]);
  const rd = m.post(signed(m, MAPV(5, { wb_id: 'wb-test-0005', dry_run: true })));
  check('R5', '旗標＋dry_run（只檢查）：不寫、不記 m_seq', [rd.ok, rd.dry_run, count(m), m.dwm()], [false, undefined, n0, []], '這天有待審單所以只檢查也回 pending_request；重點是沒寫、沒記號');
  m.sb.LockService = { getScriptLock: () => ({ tryLock: () => false, releaseLock: () => {} }) };
  const m2 = world(MINI);
  m2.sb.LockService = { getScriptLock: () => ({ tryLock: () => false, releaseLock: () => {} }) };
  const nb = count(m2);
  check('R6', '旗標但鎖拿不到 → busy、不寫、不記 m_seq（照舊用同一把鎖）', [pick(m2.post(signed(m2, MAPV(1, { base_ver: BOGUS })))), count(m2), m2.dwm()], [{ ok: false, error: 'busy' }, nb, []]);
}

console.log('\n══ 三、簽名不對、旗標偽造 ══');
{
  const m = world(MINI);
  const n0 = count(m), v = m.ver('E01');
  const oldFormula = m.post(signed(m, MAPV(1, { base_ver: v }), { old: true }));
  check('B1', '帶旗標但用舊公式簽（工號|日期|base_ver）→ bad_sig、不寫', [pick(oldFormula), count(m)], [{ ok: false, error: 'bad_sig' }, n0]);
  const strip = signed(m, MAPV(2, { base_ver: BOGUS, wb_id: 'wb-test-0002' })); delete strip.wb_m;
  check('B2', '新公式簽完把旗標拿掉 → bad_sig（舊公式對不上）', [pick(m.post(strip)), count(m)], [{ ok: false, error: 'bad_sig' }, n0]);
  const addFlag = signed(m, APV({ base_ver: v, wb_id: 'wb-test-0003' })); addFlag.wb_m = 1; addFlag.m_seq = 9;
  check('B3', '舊公式簽完才加旗標＋序號 → bad_sig', [pick(m.post(addFlag)), count(m)], [{ ok: false, error: 'bad_sig' }, n0]);
  const seqT = signed(m, MAPV(4, { wb_id: 'wb-test-0004' })); seqT.m_seq = 5;
  check('B4', '簽完改 m_seq → bad_sig', [pick(m.post(seqT)), count(m)], [{ ok: false, error: 'bad_sig' }, n0]);
  const dayT = signed(m, MAPV(5, { wb_id: 'wb-test-0005' })); dayT.date = '2026-11-08';
  const empT = signed(m, MAPV(6, { wb_id: 'wb-test-0006' })); empT.emp_id = 'E02';
  check('B5', '簽完改日期／工號 → bad_sig', [pick(m.post(dayT)).error, pick(m.post(empT)).error, count(m)], ['bad_sig', 'bad_sig', n0]);
  check('B6', '金鑰錯／店代碼錯 → bad_sig', [m.post(signed(m, MAPV(7, { wb_id: 'wb-test-0007' }), { key: 'x'.repeat(32) })).error, m.post(signed(m, MAPV(7, { wb_id: 'wb-test-0008' }), { store: 'mztjs' })).error], ['bad_sig', 'bad_sig']);
  const noSeq = [undefined, -1, 1.5, 'abc', '', null, '1234567890123456'].map((s, i) => m.post(signed(m, APV({ wb_m: 1, m_seq: s, wb_id: 'wb-seq-000' + i }))).error);
  check('B7', '旗標配的 m_seq 缺／負／小數／文字／空／null／太長 → bad_wb、不寫', [noSeq, count(m)], [['bad_wb', 'bad_wb', 'bad_wb', 'bad_wb', 'bad_wb', 'bad_wb', 'bad_wb'], n0]);
  check('B8', '以上全部失敗，沒留下任何 m_seq 記號', m.dwm(), []);
}
{
  // 沒簽名就帶旗標：不能拿來跳版本
  for (const [tag, props, exp] of [['mini', MINI, 'moved_to_mini'], ['google', GOOGLE, 'stale_ver'], ['strict', Object.assign({ DUTY_VER_STRICT: '1' }, GOOGLE), 'stale_ver'], ['off', {}, 'stale_ver']]) {
    const m = world(props);
    const n0 = count(m);
    const r = m.post(MAPV(1, { base_ver: BOGUS }));
    check('N1-' + tag, '沒帶簽名、只有 wb_m／m_seq（' + tag + ' 模式）→ ' + exp + '，旗標不生效、沒記號', [r.error, count(m), m.dwm()], [exp, n0, []]);
  }
  // google 模式簽名不合格＝當沒帶，旗標不生效
  const g = world(GOOGLE), n0 = count(g);
  const r = g.post(signed(g, MAPV(1, { base_ver: BOGUS }), { old: true }));
  check('N2', 'google 模式：旗標＋簽名不對＝當沒帶 → 版本照比 stale_ver，旗標不生效、沒記號', [pick(r), count(g), g.dwm()], [{ ok: false, error: 'stale_ver' }, n0, []]);
  // google（非 mini）模式簽名合格＋旗標：旗標不生效（大腦 12/05：只有 DUTY_AUTH=mini 才認旗標，拿不準就比版本）
  const g2 = world(GOOGLE), m0 = count(g2);
  const r2 = g2.post(signed(g2, MAPV(1, { base_ver: BOGUS })));
  check('N3', 'google 模式：旗標＋簽名對＋版本對不上 → 旗標不生效、照舊比版本 stale_ver，不寫、不記 m_seq', [pick(r2), count(g2), g2.dwm()], [{ ok: false, error: 'stale_ver' }, m0, []]);
  const g3 = world(GOOGLE), v3 = g3.ver('E01');
  const r3 = g3.post(signed(g3, MAPV(1, { base_ver: v3 })));
  check('N4', 'google 模式：旗標＋簽名對＋版本剛好對 → 照常寫入（同一般核定），但不記 m_seq（不防重複）', [pick(r3), count(g3), g3.dwm()], [{ ok: true, error: undefined }, m0 + 1, []]);
  const gs = world(Object.assign({ DUTY_VER_STRICT: '1' }, GOOGLE));
  check('N5', 'strict（非 mini）：旗標＋簽名對＋版本對不上 → stale_ver', pick(gs.post(signed(gs, MAPV(1, { base_ver: BOGUS })))), { ok: false, error: 'stale_ver' });
}

console.log('\n══ 四、同一個 m_seq 重送不重寫 ══');
{
  const m = world(MINI);
  const n0 = count(m);
  const a = m.post(signed(m, MAPV(11, { base_ver: BOGUS })));
  check('D1', '第一次寫入、記下 m_seq', [pick(a), count(m), m.dwm(), JSON.parse(m.props['DWM_2026-11-09'])], [{ ok: true, error: undefined }, n0 + 1, ['DWM_2026-11-09'], ['E01:11']]);
  const b = m.post(signed(m, MAPV(11, { base_ver: BOGUS })));
  check('D2', '同 wb_id 重送（暫存區）→ dup:true、不重寫', [b.ok, b.dup, b.wb_id, count(m)], [true, true, 'wb-test-0001', n0 + 1]);
  m.advance(6 * 3600000 + 60000);   // 6 小時過了，暫存區的「已寫好」記號沒了
  check('D3a', '（前提）6 小時後暫存區記號已過期', m.sb.dutyWbGet_('mgr_approve', 'wb-test-0001'), null);
  const c = m.post(signed(m, MAPV(11, { base_ver: BOGUS, wb_id: 'wb-test-0002' })));
  check('D3', '超過 6 小時、新 wb_id、同 m_seq 重送 → 回 ok＋dup:true，不多寫一列', [c.ok, c.dup, c.m_seq, count(m)], [true, true, 11, n0 + 1]);
  check('D4', 'dup 回應帶那人那天最新一筆核定的欄位（姓名、核定時數、狀態、核定人、時間）', [c.emp_id, c.date, c.name, c.approved_hours, c.status_text === a.status_text, c.manager_name, c.entered_at === a.entered_at], ['E01', '2026-11-09', '測試一', a.approved_hours, true, '店長甲（DZY001）', true]);
  const d = m.post(signed(m, MAPV(11, { wb_id: 'wb-test-0003' })));
  check('D5', '重送沒帶 base_ver、同 m_seq → 一樣 dup', [d.ok, d.dup, count(m)], [true, true, n0 + 1]);
  check('D6', '同 m_seq 但不同人 → 照寫（序號配工號、日期一起記）', [m.post(signed(m, MAPV(11, { emp_id: 'E02', periods: [{ start: '10:00', end: '18:00' }], wb_id: 'wb-test-0004' }))).dup, count(m)], [undefined, n0 + 2]);
  const e = m.post(signed(m, MAPV(12, { wb_id: 'wb-test-0005' })));
  check('D7', '同人同日、新 m_seq、內容相同（主管再核一次）→ 照寫新一列（不是 dup）', [e.ok, e.dup, count(m), JSON.parse(m.props['DWM_2026-11-09'])], [true, undefined, n0 + 3, ['E01:11', 'E02:11', 'E01:12']]);
  const f = m.post(signed(m, MAPV(11, { wb_id: 'wb-test-0006' })));
  check('D8', '舊序號 11 在新序號 12 之後才重送 → 仍是 dup、不蓋掉新的', [f.ok, f.dup, count(m)], [true, true, n0 + 3]);
  // 之後多了待審單：已寫過的序號重送仍回 ok（不是 pending_request），新序號照規則擋
  m.addReq({ id: 'P1', date: '2026-11-09', emp_id: 'E01' });
  const g = m.post(signed(m, MAPV(11, { wb_id: 'wb-test-0007' })));
  const h = m.post(signed(m, MAPV(13, { wb_id: 'wb-test-0008' })));
  check('D9', '寫過之後才冒出待審單：舊序號重送 → ok＋dup；新序號 → pending_request', [g.ok, g.dup, h.error, count(m)], [true, true, 'pending_request', n0 + 3]);
  // 記號跟著日期分開放；只有成功才記
  const m2 = world(MINI);
  m2.post(signed(m2, MAPV(1, { date: '2026-11-08', wb_id: 'wb-day-00001' })));
  check('D10', '記號依日期分開放（11/08 的核定記在 DWM_2026-11-08）', m2.dwm(), ['DWM_2026-11-08']);
}
{
  // 記號清理與上限
  const m = world(MINI);
  m.props['DWM_2026-08-01'] = '["E01:1"]'; m.props['DWM_2026-10-20'] = '["E01:2"]'; m.props['DWM_junk'] = 'x'; m.props['OTHER'] = 'y';
  m.post(signed(m, MAPV(21, {})));
  check('P1', '新增一天的記號時順手清掉超過 60 天的（8/1 沒了、10/20 還在、不像日期記號的不碰）', [m.props['DWM_2026-08-01'], m.props['DWM_2026-10-20'], m.props.DWM_junk, m.props.OTHER, m.props['DWM_2026-11-09']], [undefined, '["E01:2"]', 'x', 'y', '["E01:21"]']);
  const m2 = world(MINI);
  m2.props['DWM_2026-11-09'] = JSON.stringify(Array.from({ length: 400 }, (_, i) => 'E77:' + i));
  m2.post(signed(m2, MAPV(500, {})));
  const l = JSON.parse(m2.props['DWM_2026-11-09']);
  check('P2', '一天最多留 400 筆（滿了丟最舊的，新的在最後）', [l.length, l[0], l[399]], [400, 'E77:1', 'E01:500']);
  const m3 = world(MINI);
  m3.props['DWM_2026-11-09'] = '不是 JSON';
  const r = m3.post(signed(m3, MAPV(1, {})));
  check('P3', '記號壞掉（不是 JSON）→ 當沒寫過、照常寫入並重建記號', [r.ok, r.dup, JSON.parse(m3.props['DWM_2026-11-09'])], [true, undefined, ['E01:1']]);
  const m4 = world(MINI);
  m4.sb.PropertiesService = { getScriptProperties: () => ({ getProperty: () => { throw new Error('prop down'); }, getProperties: () => Object.assign({}, MINI), setProperty: () => { throw new Error('prop down'); }, deleteProperty: () => {} }) };
  const nn = count(m4);
  const r4 = m4.post(signed(m4, MAPV(1, {})));
  // 2027-01-02 部分失敗記號（PR 411）改的行為：屬性讀不到就查不了記號，一律不寫、回忙線讓呼叫端重送（原本是當沒寫過、照寫）
  check('P4', '指令碼屬性讀寫都壞掉 → 回忙線、不寫（查不了部分失敗記號）', [r4.ok, r4.error, count(m4)], [false, 'busy', nn]);
}

console.log('\n══ 四之二、撤銷認定曠職（kz_revoke）帶 m_seq 重送 ══');
{
  const D = '2026-12-10', KZS = { work: true, hours: 8, xpunch: false, xreq: false, end: T('2026-12-10T19:00:00') };
  const m = make({ now: T('2026-12-11T10:00:00'), props: Object.assign({ REQ_STRICT_FROM: '2026-11-01', KUANGZHI_FROM: '2026-12-01', REQ_CARD_REASON_FROM: 'off' }, MINI),
    config: { NO_PUNCH_BREAK_START: '', NO_PUNCH_BREAK_END: '' }, self: { roster: ROSTER, events: [] } });
  m.sb.reqSheet_(m.self, true);
  m.dwm = () => Object.keys(m.props).filter((k) => k.indexOf('DWM_') === 0).sort();
  m.post = (b) => { m.advance(1000); return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text); };
  const mark = () => m.sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '店長甲', date: D, emp_id: 'E01', periods: [], leaves: [{ type: '曠職', hours: 8 }], kz_sched: KZS });
  const rows = () => [m.self.sh.approved.values.slice(1).filter((r) => m.sb.normCellDate(r[0]) === D).length, m.self.sh.leave.values.slice(1).filter((r) => m.sb.normCellDate(r[0]) === D).length];
  const bak = (nm) => (m.self.sh[nm] ? m.self.sh[nm].values.length - 1 : 0);
  const rv = (id, seq) => signed(m, { action: 'mgr_approve', mgr_key: 'AK', acting_name: '店長乙', date: D, emp_id: 'E01', periods: [], leaves: [], late_min: '', wb_m: 1, m_seq: seq, wb_id: id });
  check('K1', '（前提）先認定 12/10 曠職：核定 1 列、請假 1 列', [mark().ok, rows()], [true, [1, 1]]);
  const a = m.post(rv('wb-kz-00001', 31));
  check('K2', '簽名＋旗標的空送出＝撤銷：ok、kz_revoked、整天回到未核定、留底各 1 列、記下 m_seq', [a.ok, a.kz_revoked, rows(), bak('approved_revoked'), bak('leave_revoked'), m.dwm()], [true, true, [0, 0], 1, 1, ['DWM_2026-12-10']]);
  const b = m.post(rv('wb-kz-00002', 31));
  check('K3', '同 m_seq 新 wb_id 重送 → ok＋dup，不再動作（留底沒多）', [b.ok, b.dup, b.kz_revoked, rows(), bak('approved_revoked'), bak('leave_revoked')], [true, true, undefined, [0, 0], 1, 1]);
  // 撤銷之後又重新認定了一次：舊撤銷重送不能把新的認定又撤掉
  check('K4a', '（前提）撤銷後重新認定 12/10', [mark().ok, rows()], [true, [1, 1]]);
  const c = m.post(rv('wb-kz-00003', 31));
  check('K4', '舊 m_seq 的撤銷在重新認定之後才重送 → dup，新的認定還在（不重複撤）', [c.ok, c.dup, rows(), bak('approved_revoked'), bak('leave_revoked')], [true, true, [1, 1], 1, 1]);
  const d = m.post(rv('wb-kz-00004', 32));
  check('K5', '新 m_seq（主管真的又撤一次）→ 照規則撤', [d.ok, d.kz_revoked, rows(), bak('approved_revoked'), bak('leave_revoked')], [true, true, [0, 0], 2, 2]);
}

console.log('\n══ 五、無旗標：與改版前（基準）逐字相同 ══');
{
  const BASE = process.env.MM_A1_BASE || '34ca1b4';
  let baseDir = null;
  try {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a1-base-'));
    const tar = execFileSync('git', ['-C', ROOT, 'archive', BASE, 'apps-script'], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });
    execFileSync('tar', ['-x', '-C', baseDir], { input: tar });
  } catch (e) { baseDir = null; console.log('• 跳過「跟改版前逐字相同」：拿不到基準版本 ' + BASE); }
  if (baseDir) {
    const run = (root) => JSON.parse(execFileSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { A1_DUMP: '1', GS_ROOT: root }), maxBuffer: 1 << 28 }).toString());
    const now = run(ROOT), base = run(baseDir);
    const diffs = now.map((x, i) => (JSON.stringify(x) === JSON.stringify(base[i]) ? null : x[0])).filter(Boolean);
    check('E1', '沒旗標的 ' + now.length + ' 筆請求（mini／google／strict／off 四種模式，含 wb_m 填別的值）：回應、核定表、指令碼屬性逐字相同', [now.length === base.length, diffs], [true, []]);
    const kinds = {}; now.forEach((x) => { const k = x[1].error || (x[1].dup ? 'dup' : x[1].ok ? 'ok' : '?'); kinds[k] = (kinds[k] || 0) + 1; });
    console.log('    （這串請求涵蓋的結果：' + JSON.stringify(kinds) + '）');
    check('E2', '這串請求確實碰到各種結果（ok、dup、stale_ver、moved_to_mini、need_base_ver、bad_sig、pending_request）', ['ok', 'dup', 'stale_ver', 'moved_to_mini', 'need_base_ver', 'bad_sig', 'pending_request'].map((k) => !!kinds[k]), [true, true, true, true, true, true, true]);
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
}

done();
