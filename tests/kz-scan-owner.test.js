/* ft8_revoke 掃描：曠職日「歸屬唯一確定」才不列（2026-12-28，Codex 兩輪審查後改做法）。
 * 為什麼：請假登記只有姓名、沒有工號。同名、改名、名冊查不到時，一筆曠職登記可能被兩個工號共用，不該豁免的核定就漏列。
 * 規則白話：只有「看得出這筆曠職一定是這個工號的，而且現在再認定一次也過得了」才不列；只要有一點不確定，就照改動前列出來（寧可多列給人看，不可漏列）。條件見 Requests.gs reqKzScanSure_。
 *   打卡與單據用正式認定的同一支函式判（kzApprovePre_／kzApprovePost_），九店都要讀得到（第 3 輪後）。
 * 手算對照：
 *   1 名冊只有 E11 甲、E11 核定 0、甲曠職一筆 → 不列           2 名冊 E11 乙、E12 丙，兩筆核定都寫甲、甲曠職一筆 → 兩筆都列
 *   3 名冊 E11 甲在前、E12 甲（離職）在後，只有 E11 核定 → 列    4 同上、只有 E12 核定 → 不列
 *   5 甲那天有曠職＋病假兩筆 → 列                               6 甲那天有已核准 4 小時假單 → 列
 *   7 前一天的重複下班卡落在這天 00:05（主管選了不算）→ 列      8 隔天 01:00 有被擋的下班卡 → 列；隔天 06:01 的下班卡 → 不列（算隔天）
 *   9 別店同名帳號那天有打卡、核定、單據 → 列                   10 任何一家讀不到 → 列
 * 「改動前」＝helpers/strip-kz-ft8.js。全部虛構稱呼。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { make, T, check, show, done, ROOT } = require('./helpers/gs-sandbox');
const OLD = require('./helpers/strip-kz-ft8')(fs.readFileSync(path.join(ROOT, 'apps-script/Requests.gs'), 'utf8'));

const D = '2026-12-03', AT = D + 'T21:00:00+08:00';
const who = (id, nm, on, line) => ({ emp_id: id, name: nm, key: 'K' + id, device_id: 'D' + id, active: on === false ? 'FALSE' : 'TRUE', line_user_id: line || '' });
const A = (id, nm, x) => Object.assign({ date: D, emp_id: id, name: nm, periods: '', approved_hours: 0, status_text: '全天請假', manager_name: '店長甲', entered_at: AT }, x || {});
const L = (nm, t, x) => Object.assign({ '日期': D, '姓名': nm, '假別': t || '曠職', '時數': 8 }, x || {});
const Q = (x) => Object.assign({ id: 'q1', created_at: D + 'T08:00:00+08:00', emp_id: 'E11', name: '甲', date: D, kind: 'leave', leave_type: '事假', start: '', end: '', hours: 4, status: 'approved' }, x || {});
const EV = (id, st, ts, ty) => ({ ts: /Z$|\+/.test(ts || '') || ts === '' || ts === '?' ? ts : (ts || D + 'T10:00:00') + '+08:00', emp_id: id, type: ty || 'in', status: st || 'ok' });
const D0 = '2026-12-02', D2 = '2026-12-04', PEERS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'];
const AH = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason', 'mirror_src'];
const LH = ['日期', '姓名', '假別', '時數', 'mirror_src'], VH = AH.concat(['revoked_at', 'revoke_reason']);
/** 整張表換成 list（物件陣列，欄位照 heads；沒有的欄＝空白） */
const put = (sh, heads, list) => { sh.values.length = 0; [heads].concat(list.map((o) => heads.map((h) => (o[h] === undefined ? '' : o[h])))).forEach((r) => sh.values.push(r)); };
function world(old, o) {
  o = o || {};
  const m = make({ now: T('2026-12-08T10:00:00'), props: Object.assign({ REQ_STRICT_FROM: '2026-11-01', KUANGZHI_FROM: '2026-11-01' }, o.props || {}), config: o.config, self: { roster: [] },
    peers: PEERS.slice(0, o.stores === undefined ? 8 : o.stores).reduce((a, k) => Object.assign(a, { [k]: {} }), {}) });
  if (old) vm.runInContext(OLD, m.sb, { filename: 'Requests.gs（改動前）' });
  const books = Object.assign({ SELF: m.self }, m.peers);
  Object.keys(books).forEach((k) => m.sb.reqSheet_(books[k], true));
  const RH = m.self.sh.roster.values[0].slice(), EH = m.self.sh.events.values[0].concat(['mirror_src']), QH = m.self.sh.requests.values[0].slice();
  const one = (b, w) => {
    put(b.sh.roster, RH, w.ro || []); put(b.sh.approved, AH, w.ap || []); put(b.sh.leave, LH, w.lv || []);
    put(b.sh.events, EH, w.ev || []); put(b.sh.requests, QH, w.rq || []);
    if (w.rv || b.sh.approved_revoked) { if (!b.sh.approved_revoked) b.insertSheet('approved_revoked'); put(b.sh.approved_revoked, VH, w.rv || []); }
  };
  m.fill = (w) => {
    one(m.self, w); Object.keys(m.peers).forEach((k) => one(m.peers[k], (w.pe || {})[k] || {}));
    m.sb.REQ_PEER_MEMO_ = {}; Object.keys(m.cache).forEach((k) => { delete m.cache[k]; });      // 每次都當新的一次執行
    return m;
  };
  m.sure = [];      // 每次問「確定是認定曠職嗎」的答案
  if (!old) { const f = m.sb.reqKzScanSure_; m.sb.reqKzScanSure_ = function () { const r = f.apply(this, arguments); m.sure.push(r); return r; }; }
  m.post = (b) => { m.sb.REQ_PEER_MEMO_ = {}; return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text); };
  m.rv = (items, apply) => m.post(Object.assign({ action: 'ft8_revoke', admin_key: 'ADM', items }, apply ? { apply: true } : {}));
  return m;
}
/** 走真 doPost：先試算、再套用；all＝兩個回應＋核定、請假兩張表。w.hurt＝把某張表弄壞 */
function scan(old, w) {
  const m = world(old, w).fill(w), ids = w.ask || Array.from(new Set(w.ap.map((r) => String(r.emp_id)))), q = ids.map((e) => ({ emp_id: e, date: D }));
  if (w.hurt) w.hurt(m);
  const pv = m.rv(q), ap = m.rv(q, true);
  return { ids: pv.items.map((x) => x.emp_id), moved: ap.moved, sure: m.sure.some(Boolean), all: JSON.stringify([pv, ap, m.self.sh.approved.values, m.self.sh.leave.values]) };
}
const mk = (x) => { const h = x && x.hurt, r = Object.assign({ ro: [who('E11', '甲', true, 'U11')], ap: [A('E11', '甲')], lv: [L('甲')] }, JSON.parse(JSON.stringify(x || {}))); if (h) r.hurt = h; return r; };

/** 正式認定曠職的請求（只檢查） */
function formal(emp) { return { action: 'mgr_approve', mgr_key: 'AK', acting_name: '店長甲', date: D, emp_id: emp, periods: [], leaves: [{ type: '曠職', hours: 8 }], kz_sched: { work: true, hours: 8, xpunch: false, xreq: false }, sched_ft: true, sched_support: false, sched_day: 'W', dry_run: true }; }

console.log('══ 一、歸屬唯一確定的純曠職日：不列、不搬（改動前會列、會搬）══');
[
  ['名冊有名、唯一', {}],
  ['名冊同一工號重複兩列', { ro: [who('E11', '甲'), who('E11', '甲')] }],
  ['名冊工號是數字 11、核定是文字', { ro: [who(11, '甲')], ap: [A('11', '甲')] }],
  ['名冊、核定、登記的姓名前後有空白', { ro: [who('E11', ' 甲 ')], ap: [A('E11', '甲 ')], lv: [L(' 甲')] }],
  ['同一工號那天重核過、也打回過', { ap: [A('E11', '甲', { entered_at: D + 'T20:00:00+08:00' }), A('E11', '甲')], rv: [A('E11', '甲')] }, 2],
  ['已離職、名冊唯一', { ro: [who('E11', '甲', false)] }],
  ['同名在職在前、離職在後：離職那位是擁有者、只有他有核定', { ro: [who('E10', '甲'), who('E11', '甲', false)] }],
  ['別人同日用別的名字請假', { ro: [who('E11', '甲'), who('E12', '乙')], ap: [A('E11', '甲'), A('E12', '乙')], lv: [L('甲'), L('乙', '事假')], ask: ['E11'] }],
  ['別的日子有同名的核定與登記', { ap: [A('E11', '甲'), A('E12', '甲', { date: '2026-12-04' })], lv: [L('甲'), L('甲', '病假', { '日期': '2026-12-04' })], ask: ['E11'] }],
  ['那天的假單已退回', { rq: [Q({ status: 'rejected' })] }],
  ['那天的忘打卡單核准後已作廢', { rq: [Q({ kind: 'miss', miss_type: 'in', start: '10:00', voided_at: D + 'T20:00:00+08:00' })] }],
  ['隔天 06:01 的下班卡、隔天凌晨的上班卡（正式認定也算隔天的）', { ev: [EV('E11', 'ok', D2 + 'T06:01:00', 'out'), EV('E11', 'ok', D2 + 'T01:00:00', 'in')] }],
  ['前一天正常上下班、那天別人有打卡', { ro: [who('E11', '甲'), who('E12', '乙')], ev: [EV('E11', 'ok', D0 + 'T10:00:00'), EV('E11', 'ok', D0 + 'T18:00:00', 'out'), EV('E12')] }],
  ['別店有同名帳號、那天什麼都沒有', { pe: { S1: { ro: [who('P1', '甲')], ev: [EV('P1', 'ok', D0 + 'T10:00:00')], ap: [A('P1', '甲', { date: D0 })] } } }],
  ['別店那天有別人的打卡、核定、請假、單', { pe: { S1: { ro: [who('P2', '乙', true, 'U99')], ev: [EV('P2')], ap: [A('P2', '乙', { approved_hours: 8 })], lv: [L('乙', '事假')], rq: [Q({ emp_id: 'P2', name: '乙' })] } } }],
  ['總部抄了這筆曠職過去（鏡像列）', { pe: { S8: { ro: [who('HQ1', '乙')], ap: [A('E11', '甲', { mirror_src: 'cf' })], lv: [L('甲', '曠職', { mirror_src: 'cf' })] } } }],
].forEach(([nm, x, n], i) => { const a = scan(false, mk(x)), b = scan(true, mk(x)); check('S' + i, nm, [a.ids, a.moved, a.sure, b.ids.length, b.moved], [[], 0, true, 1, n || 1]); });      // n＝改動前搬走幾列（同一天有舊核定列會一起搬）

console.log('\n══ 二、有一點不確定：照列、照搬，試算／套用／表跟改動前逐字相同 ══');
[
  ['名冊找不到歷史姓名、兩個工號同名核定、一筆曠職（Codex 第 2 輪）', { ro: [who('E11', '乙'), who('E12', '丙')], ap: [A('E11', '甲'), A('E12', '甲')] }, 2],
  ['名冊找不到這個姓名、只有一個工號', { ro: [who('E11', '乙')] }],
  ['名冊是空的', { ro: [] }],
  ['改名後新人用了舊名：兩個工號都有同名核定', { ro: [who('E11', '乙'), who('E12', '甲')], ap: [A('E11', '甲'), A('E12', '甲')] }, 2],
  ['改名後新人用了舊名：只有改名那位有核定', { ro: [who('E11', '乙'), who('E12', '甲')] }],
  ['同名在職／離職都有核定（擁有者那筆也照列）', { ro: [who('E11', '甲'), who('E12', '甲', false)], ap: [A('E11', '甲'), A('E12', '甲')] }, 2],
  ['同名、這筆不是名冊最後一位的（Codex 第 1 輪）', { ro: [who('E11', '甲'), who('E12', '甲', false)] }],
  ['另一個工號同名的核定已被後來那筆（新名字）蓋掉', { ro: [who('E11', '甲'), who('E12', '丙')], ap: [A('E11', '甲'), A('E12', '甲'), A('E12', '丙', { entered_at: D + 'T22:00:00+08:00' })], ask: ['E11'] }],
  ['另一個工號同名的核定已打回到留底分頁', { rv: [A('E12', '甲')] }],
  ['總部：別店抄來的鏡像核定列同名', { ap: [A('E11', '甲'), A('CF05', '甲', { mirror_src: 'cf' })], ask: ['E11'] }],
  ['總部：曠職登記是別店抄來的鏡像列', { lv: [L('甲', '曠職', { mirror_src: 'cf' })] }],
  ['同日兩筆曠職登記同名', { lv: [L('甲'), L('甲')] }],
  ['同日曠職＋病假', { lv: [L('甲'), L('甲', '病假')] }],
  ['同日另有姓名只差中間空白的登記', { ro: [who('E11', '甲乙')], ap: [A('E11', '甲乙')], lv: [L('甲乙'), L('甲 乙', '病假')] }],
  ['同日另一個工號的核定姓名只差全形空白', { ro: [who('E11', '甲乙')], ap: [A('E11', '甲乙'), A('E12', '甲\u3000乙')], lv: [L('甲乙')], ask: ['E11'] }],
  ['姓名空白', { ro: [who('E11', '')], ap: [A('E11', '')], lv: [L('')] }],
  ["前導零：名冊 11、核定 '011'", { ro: [who(11, '甲')], ap: [A('011', '甲')] }],
  ["前導零：同日 '011' 與 11 都帶同名", { ro: [who('011', '甲')], ap: [A('011', '甲'), A(11, '甲')], ask: ['011'] }],
  ['同日另有工號空白的同名核定', { ap: [A('E11', '甲'), A('', '甲')], ask: ['E11'] }],
  ['核定時數空白', { ap: [A('E11', '甲', { approved_hours: '' })] }],
  ['核定時段那格有怪字', { ap: [A('E11', '甲', { periods: ',' })] }],
  ['那天有打卡', { ev: [EV('E11')] }],
  ['那天有被擋的打卡', { ev: [EV('E11', 'rejected_out_of_range')] }],
  ['那天有已核准的 4 小時假單', { rq: [Q()] }],
  ['那天有待審的忘打卡單', { rq: [Q({ kind: 'miss', leave_type: '', miss_type: 'in', start: '10:00', hours: '', status: 'pending' })] }],
  ['曠職開關關', { props: { KUANGZHI_FROM: '' } }],
  ['日期在曠職生效日前', { props: { KUANGZHI_FROM: '2026-12-15' } }],
].forEach(([nm, x, n], i) => { const a = scan(false, mk(x)), b = scan(true, mk(x)); check('U' + i, nm, [a.ids.length, a.moved, a.sure, a.all === b.all], [n || 1, n || 1, false, true]); });

console.log('\n══ 三、有出勤跡象、或查不到：不豁免，試算／套用／表跟改動前逐字相同（Codex 第 3 輪後）══');
const DUP = { ev: [EV('E11', 'ok', D0 + 'T18:00:00'), EV('E11', 'ok', D0 + 'T23:55:00', 'out'), EV('E11', 'ok', D + 'T00:05:00', 'out')],
  ap: [A('E11', '甲', { date: D0, periods: '18:00-23:55', approved_hours: 5.92, dup_ignore: JSON.stringify([D + 'T00:05:00+08:00']) }), A('E11', '甲')] };
const boom = (f) => (m) => { f(m).getDataRange = () => { throw new Error('讀不到'); }; };
[
  ['反例 A：前一天的重複下班卡落在這天 00:05、主管選了不算', DUP],
  ['反例 B：隔天 01:00 被擋下的下班卡', { ev: [EV('E11', 'blocked', D2 + 'T01:00:00', 'out')] }],
  ['隔天剛好 06:00 的下班卡', { ev: [EV('E11', 'ok', D2 + 'T06:00:00', 'out')] }],
  ['那天 00:05 的下班卡（前一天跨夜班）', { ev: [EV('E11', 'ok', D0 + 'T18:00:00'), EV('E11', 'ok', D + 'T00:05:00', 'out')] }],
  ['新手機待核准的卡（LINE 或網頁）', { ev: [EV('E11', 'pending_device_approval')] }],
  ['裝置被拒絕、作廢的卡', { ev: [EV('E11', 'rejected_device')] }],
  ['連按被擋的卡', { ev: [EV('E11', 'rejected_duplicate')] }],
  ['沒寫入成功的卡', { ev: [EV('E11', 'not_written')] }],
  ['系統補的下班卡（滿 10 小時收卡、補缺卡）', { ev: [EV('E11', 'ok', D + 'T20:00:00', 'out')] }],
  ['有一張看不懂時間的卡', { ev: [EV('E11', 'ok', '?')] }],
  ['有一張時間不是台北格式的卡（UTC，台北是這天）', { ev: [EV('E11', 'ok', D0 + 'T20:00:00Z')] }],
  ['那天有已核准的加班單', { rq: [Q({ kind: 'ot', leave_type: '', start: '19:00', end: '20:00', hours: 1 })] }],
  ['那天有待審的加班單', { rq: [Q({ kind: 'ot', leave_type: '', start: '19:00', end: '20:00', hours: 1, status: 'pending' })] }],
  ['那天有已核准的出差單', { rq: [Q({ kind: 'trip', leave_type: '' })] }],
  ['那天有主管補登的忘打卡單', { rq: [Q({ kind: 'miss', leave_type: '', miss_type: 'both', start: '10:00', end: '18:00' })] }],
  ['別店同名帳號那天有打卡', { pe: { S1: { ro: [who('P1', '甲')], ev: [EV('P1')] } } }],
  ['別店同名帳號那天有被擋的打卡', { pe: { S3: { ro: [who('P1', '甲')], ev: [EV('P1', 'rejected_out_of_range')] } } }],
  ['別店同名帳號隔天凌晨的下班卡', { pe: { S8: { ro: [who('P1', '甲')], ev: [EV('P1', 'ok', D2 + 'T02:00:00', 'out')] } } }],
  ['別店同名帳號已離職、那天有打卡', { pe: { S1: { ro: [who('P1', '甲', false)], ev: [EV('P1')] } } }],
  ['別店同名帳號那天有核定', { pe: { S1: { ro: [who('P1', '甲')], ap: [A('P1', '甲', { approved_hours: 4, periods: '10:00-14:00' })] } } }],
  ['別店同名帳號那天的核定已打回', { pe: { S1: { ro: [who('P1', '甲')], rv: [A('P1', '甲', { approved_hours: 4 })] } } }],
  ['別店那天有同名請假登記', { pe: { S1: { ro: [who('P1', '甲')], lv: [L('甲', '事假')] } } }],
  ['別店同名帳號那天有待審假單', { pe: { S1: { ro: [who('P1', '甲')], rq: [Q({ emp_id: 'P1', status: 'pending' })] } } }],
  ['支援帳號：別店名字不同、同一個 LINE、那天有打卡', { pe: { S2: { ro: [who('P1', '甲支援', true, 'U11')], ev: [EV('P1')] } } }],
  ['支援帳號：別店名字不同、同一個 LINE、那天有請假登記', { pe: { S2: { ro: [who('P1', '甲支援', true, 'U11')], lv: [L('甲支援', '事假')] } } }],
  ['別店名冊已改名、以前用這個姓名核定過的工號那天有打卡', { pe: { S1: { ro: [who('P1', '丁')], ap: [A('P1', '甲', { date: '2026-11-20' })], ev: [EV('P1')] } } }],
  ['本店另一個帳號（同一個 LINE、別的名字）那天有打卡', { ro: [who('E11', '甲', true, 'U11'), who('E15', '甲二', true, 'U11')], ev: [EV('E15')] }],
  ['本店另一個帳號（同一個 LINE、別的名字）那天有核定', { ro: [who('E11', '甲', true, 'U11'), who('E15', '甲二', true, 'U11')], ap: [A('E11', '甲'), A('E15', '甲二', { approved_hours: 8, periods: '10:00-18:00' })], ask: ['E11'] }],
  ['本店同名離職帳號那天有打卡', { ro: [who('E10', '甲', false), who('E11', '甲')], ev: [EV('E10')] }],
  ['九店清單只有八家', { stores: 7 }],
  ['九店清單只有本店', { stores: 0 }],
  ['某一家打不開', { hurt: (m) => { const f = m.sb.SpreadsheetApp.openById; m.sb.SpreadsheetApp.openById = (id) => { if (id === 'S5') throw new Error('沒權限'); return f(id); }; } }],
  ['某一家打卡分頁讀取丟例外', { hurt: boom((m) => m.peers.S4.sh.events) }],
  ['某一家缺打卡分頁', { hurt: (m) => { delete m.peers.S4.sh.events; } }],
  ['某一家打卡分頁整張空白（連表頭都沒有）', { hurt: (m) => { m.peers.S4.sh.events.values.length = 0; } }],
  ['某一家名冊缺姓名欄', { hurt: (m) => { m.peers.S4.sh.roster.values[0][1] = 'xx'; } }],
  ['某一家核定分頁空白', { hurt: (m) => { m.peers.S4.sh.approved.values.length = 0; } }],
  ['本店名冊讀取丟例外', { hurt: boom((m) => m.self.sh.roster) }],
  ['本店名冊空白', { hurt: (m) => { m.self.sh.roster.values.length = 0; } }],
  ['本店打回留底分頁讀取丟例外', { rv: [], hurt: boom((m) => m.self.sh.approved_revoked) }],
  ['本店打回留底分頁空白', { rv: [], hurt: (m) => { m.self.sh.approved_revoked.values.length = 0; } }],
  ['正式認定那支函式丟例外', { hurt: (m) => { m.sb.kzApprovePost_ = () => { throw new Error('壞了'); }; } }],
  ['瑞光、文心打卡正式上線前（正式認定不收）', { config: { PAYROLL_STORE: 'MZTRG' } }],
].forEach(([nm, x], i) => { const a = scan(false, mk(x)), b = scan(true, mk(x)); check('W' + i, nm, [a.sure, a.all === b.all, a.ids.length === b.ids.length], [false, true, true]); });
{
  const ids = (r) => r.items.map((x) => x.date), q = [{ emp_id: 'E11', date: D }], q0 = [{ emp_id: 'E11', date: D0 }];
  const m = world(false).fill(mk(DUP)), a = ids(m.rv(q)), s1 = m.rv(q0, true).moved, b = ids(m.rv(q)), s2 = m.rv(q, true).moved;
  check('W-A', '反例 A 三步：直接試算這天＝列；先套用前一天（搬 1）；再試算、套用這天＝還是列、搬 1', [a, s1, b, s2], [[D], 1, [D], 1]);
  const f = world(false).fill({ ro: mk().ro, ap: [], lv: [], ev: [EV('E11', 'blocked', D2 + 'T01:00:00', 'out')] });
  check('W-B', '反例 B：正式認定回 kz_has_punch', f.post(formal('E11')).error, 'kz_has_punch');
}

console.log('\n══ 四、掃描層隨機對照（打卡含跨午夜、重複卡、被擋、隔天凌晨；含別店）══');
{
  const N = Number(process.env.KZ_SCAN_N) || 20000;
  let seed = 1228;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };      // 固定種子，錯了可重現
  const pick = (a) => a[Math.floor(rnd() * a.length)], one = (p) => rnd() < p, many = (a) => Array.from({ length: pick(a) }, (_, k) => k);
  const X = world(true), Y = world(false), NM = ['甲', '甲', '乙', '丙', '甲 ', '甲 乙', '甲乙', ''], ID = ['E11', 'E12', 'E13', '011', 11, '11'];
  const st = { 主線列入: 0, 新版列入: 0, 純曠職不列: 0, 因打卡或單據照列: 0, 因別店照列: 0, 同名多工號的組: 0, 名冊找不到姓名的組: 0 }, bad = { 多列: 0, 漏列: 0, 不等: 0 };
  const TS = [[D0, '23:55'], [D, '00:05'], [D, '05:00'], [D, '10:00'], [D2, '00:30'], [D2, '06:00'], [D2, '06:01'], [D2, '10:00']];
  const anEv = (id) => { const t = pick(TS); return EV(id, pick(['ok', 'ok', 'blocked', 'rejected_duplicate', 'pending_device_approval']), t[0] + 'T' + t[1] + ':00', pick(['in', 'out'])); };
  const worked = (list, e) => list.some((x) => String(x.emp_id) === e && (x.ts.slice(0, 10) === D || (x.ts.slice(0, 10) === D2 && x.type === 'out' && x.ts.slice(11, 16) <= '06:00')));
  for (let i = 0; i < N; i++) {
    const neat = one(0.3), ro = many([0, 1, 2, 3, 4]).map(() => who(pick(ID), pick(NM), one(0.7)));
    const ap = many([1, 2, 2, 3, 4]).map((k) => {
      const r = neat && ro.length ? pick(ro) : null, h = one(0.75) ? 0 : pick([4, 8, '', 'bad']);
      return A(r ? r.emp_id : pick(ID), r ? r.name : pick(NM), { approved_hours: h, periods: h === 4 ? '10:00-14:00' : h === 8 ? '10:00-18:00' : '', entered_at: D + 'T2' + k + ':00:00+08:00', mirror_src: one(0.06) ? 'cf' : '' });
    });
    const lv = [];
    ap.forEach((r) => { if (one(0.75)) lv.push(L(r.name, one(0.8) ? '曠職' : pick(['病假', '事假', '出差']), { mirror_src: one(0.05) ? 'cf' : '' })); });
    const w = { ro, ap, lv, rv: one(0.1) ? [A(pick(ID), pick(NM))] : [], ev: one(0.35) ? many([1, 2, 3]).map(() => anEv(pick(ID))) : [],
      pe: one(0.6) ? { [pick(PEERS)]: { ro: [who('P1', one(0.7) ? pick(ap).name : pick(NM)), who('P2', '戊')], ev: one(0.6) ? [anEv(pick(['P1', 'P2']))] : [], ap: one(0.2) ? [A('P1', '己', { date: pick([D, D0]) })] : [], rq: one(0.2) ? [Q({ emp_id: 'P1', status: pick(['approved', 'rejected']) })] : [] } } : {},
      rq: one(0.12) ? [Q({ emp_id: pick(ID), kind: pick(['leave', 'trip', 'miss', 'ot']), status: pick(['approved', 'pending', 'rejected']) })] : [] };
    if (one(0.2) && w.ev.length) { const x = pick(w.ev); ap.unshift(A(x.emp_id, '甲', { date: D0, approved_hours: 5, periods: '18:00-23:00', dup_ignore: JSON.stringify([x.ts]) })); }      // 前一天的核定把這張卡認定成重複
    const emps = Array.from(new Set(ap.filter((r) => r.date === D).map((r) => String(r.emp_id)))), cand = {};
    emps.forEach((e) => { cand[D + '|' + e] = { support: false }; });
    const got = [X, Y].map((m) => { m.fill(w); return m.sb.bindRevokeScan_(m.self, D, D, cand).items.map((x) => JSON.stringify(x)); });
    // 對照答案另寫一套、不叫正式程式：wide＝歸屬唯一確定的純曠職（全為曠職、核定 0、名冊擁有者是他、當天同名核定只有他）；pure＝再扣掉本次多擋的不確定情形
    const flat = (v) => String(v).replace(/ /g, ''), wide = new Set(), pure = new Set();
    const today = ap.filter((r) => r.date === D);
    emps.forEach((e) => {
      const rec = today.filter((r) => String(r.emp_id) === e).pop(), nm = rec.name.trim(), mine = lv.filter((l) => l['姓名'].trim() === nm);
      const owner = ro.filter((r) => r.name.trim() === nm).map((r) => String(r.emp_id)).pop();
      if (!nm || rec.approved_hours !== 0 || !mine.length || mine.some((l) => l['假別'] !== '曠職') || owner !== e || today.some((r) => r.name.trim() === nm && String(r.emp_id) !== e)) return;
      wide.add(e);
      const alias = (list, aps) => list.filter((r) => flat(r.name) === flat(nm)).concat(aps.filter((r) => flat(r.name) === flat(nm) && !r.mirror_src)).map((r) => String(r.emp_id));
      const slip = (list, id) => list.some((x) => String(x.emp_id) === id && x.status !== 'rejected');
      if (lv.filter((l) => flat(l['姓名']) === flat(nm)).length !== 1 || mine[0].mirror_src || today.concat(w.rv).some((r) => flat(r.name) === flat(nm) && String(r.emp_id) !== e)) return;
      const here = [e].concat(alias(ro, ap.concat(w.rv)));
      const others = here.filter((id) => id !== e);
      if (here.some((id) => worked(w.ev, id) || slip(w.rq, id)) || today.concat(w.rv).some((r) => others.indexOf(String(r.emp_id)) >= 0 && !r.mirror_src)) { st.因打卡或單據照列++; return; }
      if (Object.keys(w.pe).some((k) => { const b = w.pe[k]; return alias(b.ro, b.ap).some((id) => worked(b.ev, id) || slip(b.rq, id) || b.ap.some((r) => r.date === D && r.emp_id === id)); })) { st.因別店照列++; return; }
      pure.add(e);
    });
    const idOf = (x) => JSON.parse(x).emp_id, main = got[0], now = got[1];
    if (now.some((x) => main.indexOf(x) === -1)) bad.多列++;
    if (main.some((x) => !wide.has(idOf(x)) && now.indexOf(x) === -1)) bad.漏列++;
    if (JSON.stringify(now) !== JSON.stringify(main.filter((x) => !pure.has(idOf(x))))) bad.不等++;
    st.主線列入 += main.length; st.新版列入 += now.length; st.純曠職不列 += main.length - now.length;
    if (ap.some((r) => ap.some((q) => q.name.trim() === r.name.trim() && String(q.emp_id) !== String(r.emp_id)))) st.同名多工號的組++;
    if (ap.some((r) => !ro.some((q) => q.name.trim() === r.name.trim()))) st.名冊找不到姓名的組++;
  }
  show('R0', N + ' 組', st);
  check('R1', '新版列入 ⊆ 主線列入（多列的組數）', bad.多列, 0);
  check('R2', '新版列入 ⊇ 主線列入 − 歸屬唯一確定的純曠職日（漏列的組數）', bad.漏列, 0);
  check('R3', '新版剛好＝主線拿掉該豁免的、每筆內容相同（不符的組數）', bad.不等, 0);
  check('R4', '對照有效：每一類都有出現', Object.keys(st).filter((k) => st[k] * 200 < N), []);
}

console.log('\n══ 五、跟正式認定同一套判斷：這個人現在認定得過 ⇔ 掃描不列 ══');
{
  const N = Number(process.env.KZ_SAME_N) || 6000;
  let seed = 77; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, pick = (a) => a[Math.floor(rnd() * a.length)];
  const F = world(false), Y = world(false), st = {}; let diff = 0, punch = 0, slip = 0;
  const HM = ['00:00', '00:05', '05:59', '06:00', '06:01', '10:00', '18:00', '23:59'];
  for (let i = 0; i < N; i++) {
    const ev = [], rq = [];
    for (let k = pick([0, 0, 1, 2, 3]); k; k--) ev.push(EV(pick(['E11', 'E11', 'E12']), pick(['ok', 'blocked', 'rejected_duplicate', 'rejected_out_of_range', 'pending_device_approval', 'rejected_device']), pick([D0, D0, D, D2, D2]) + 'T' + pick(HM) + ':00', pick(['in', 'out'])));
    if (rnd() < 0.6) rq.push(Q({ id: 'q' + i, emp_id: pick(['E11', 'E11', 'E12']), date: pick([D, D, D0]), kind: pick(['leave', 'trip', 'miss', 'ot']), miss_type: 'in', start: '19:00', end: '20:00', hours: 1, status: pick(['approved', 'pending', 'rejected', 'cancelled']), voided_at: rnd() < 0.15 ? D + 'T20:00:00+08:00' : '' }));
    const prev = ev.length && rnd() < 0.3 ? [A('E11', '甲', { date: D0, approved_hours: 5, periods: '18:00-23:00', dup_ignore: JSON.stringify([ev[0].ts]) })] : [];
    const ro = [who('E11', '甲'), who('E12', '乙')];
    const r = F.fill({ ro, ev, rq, ap: prev, lv: [] }).post(formal('E11'));
    Y.fill({ ro, ev, rq, ap: prev.concat([A('E11', '甲')]), lv: [L('甲')] }); Y.sure.length = 0; Y.rv([{ emp_id: 'E11', date: D }]);
    const sure = Y.sure[0], k = r.ok ? '認定得過' : r.error; st[k] = (st[k] || 0) + 1;
    // 作廢過的單：正式認定的單據檢查不算它（kz_has_req 看 voided_at），待審／加班那兩關另外算；掃描照單據檢查的算法
    if (rq.some((x) => x.voided_at)) { if (r.error === 'kz_has_punch' && sure) punch++; continue; }
    if (r.ok !== sure) diff++;
    if (r.error === 'kz_has_punch' && sure) punch++;
    if (r.error === 'kz_has_req' && sure) slip++;
  }
  show('T0', N + ' 組正式認定的結果', st);
  check('T1', '正式認定過得了 ⇔ 掃描不列（不符的組數）', diff, 0);
  check('T2', '正式認定說有打卡／有單、掃描卻不列的組數', [punch, slip], [0, 0]);
  check('T3', '對照有效：過得了、有打卡、有單都有出現', ['認定得過', 'kz_has_punch', 'kz_has_req'].filter((k) => !(st[k] * 20 > N)), []);
}

console.log('\n══ 六、分批一致：一次送、或先套用一部分再送，豁免的是同一批 ══');
{
  const N = Number(process.env.KZ_BATCH_N) || 3000;
  let seed = 99; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, pick = (a) => a[Math.floor(rnd() * a.length)];
  const Y = world(false); let diff = 0, exempt = 0, moved = 0;
  for (let i = 0; i < N; i++) {
    const NM = ['甲', '甲', '乙', '丙'], ro = ['E11', 'E12', 'E13'].map((id) => who(id, pick(NM), rnd() < 0.8, pick(['', 'U1', 'U2'])));
    const ev = []; for (let k = pick([0, 1, 2]); k; k--) ev.push(EV(pick(['E11', 'E12', 'E13']), pick(['ok', 'blocked']), pick([D0 + 'T18:00', D0 + 'T23:55', D + 'T00:05', D + 'T10:00', D2 + 'T01:00']) + ':00', pick(['in', 'out'])));
    const ap = [], lv = [];
    ro.forEach((r) => { if (rnd() < 0.5) ap.push(A(r.emp_id, rnd() < 0.85 ? r.name : pick(NM), { date: D0, approved_hours: 5, periods: '18:00-23:00', dup_ignore: ev.length ? JSON.stringify([pick(ev).ts]) : '' })); });
    ro.forEach((r) => { if (rnd() < 0.8) { const a = A(r.emp_id, rnd() < 0.85 ? r.name : pick(NM), { approved_hours: rnd() < 0.8 ? 0 : 4, periods: '' }); ap.push(a); if (rnd() < 0.6) lv.push(L(a.name)); } });
    const day = (d) => ap.filter((r) => r.date === d).map((r) => ({ emp_id: r.emp_id, date: d })), T1 = day(D), w = { ro, ev, ap, lv };
    if (!T1.length) continue;
    const listed = (r) => r.items.map((x) => x.emp_id).sort().join(','), all = listed(Y.fill(w).rv(T1));
    // 甲：先套用前一天，再送這天；乙：這天一個一個分開套用
    const p0 = day(D0); Y.fill(w); if (p0.length) moved += Y.rv(p0, true).moved; const a = listed(Y.rv(T1));
    Y.fill(w); const b = T1.map((q) => Y.rv([q], true).items.map((x) => x.emp_id)).reduce((x, y) => x.concat(y), []).sort().join(',');
    if (a !== all || b !== all) diff++;
    exempt += T1.length - all.split(',').filter(Boolean).length;
  }
  show('V0', N + ' 組', { 不列的筆數: exempt, 先套用前一天搬走的筆數: moved });
  check('V1', '分批結果跟一次送不同的組數', diff, 0);
  check('V2', '對照有效：有不列的、也有先搬走的', [exempt > N / 20, moved > N / 2], [true, true]);
}
done();
