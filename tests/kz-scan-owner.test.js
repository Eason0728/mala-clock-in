/* ft8_revoke 掃描：曠職日「歸屬唯一確定」才不列（2026-12-28，Codex 兩輪審查後改做法）。
 * 為什麼：請假登記只有姓名、沒有工號。同名、改名、名冊查不到時，一筆曠職登記可能被兩個工號共用，不該豁免的核定就漏列。
 * 規則白話：只有「看得出這筆曠職一定是這個工號的」才不列；只要有一點不確定，就照改動前列出來（寧可多列給人看，不可漏列）。條件見 Requests.gs reqKzScanSure_。
 * 手算對照：
 *   1 名冊只有 E11 甲、E11 核定 0、甲曠職一筆 → 不列           2 名冊 E11 乙、E12 丙，兩筆核定都寫甲、甲曠職一筆 → 兩筆都列
 *   3 名冊 E11 甲在前、E12 甲（離職）在後，只有 E11 核定 → 列    4 同上、只有 E12 核定 → 不列
 *   5 甲那天有曠職＋病假兩筆 → 列                               6 甲那天有已核准 4 小時假單 → 列
 * 「改動前」＝helpers/strip-kz-ft8.js。全部虛構稱呼。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { make, T, check, show, done, ROOT } = require('./helpers/gs-sandbox');
const OLD = require('./helpers/strip-kz-ft8')(fs.readFileSync(path.join(ROOT, 'apps-script/Requests.gs'), 'utf8'));

const D = '2026-12-03', AT = D + 'T21:00:00+08:00';
const who = (id, nm, on) => ({ emp_id: id, name: nm, key: 'K' + id, device_id: 'D' + id, active: on === false ? 'FALSE' : 'TRUE' });
const A = (id, nm, x) => Object.assign({ date: D, emp_id: id, name: nm, periods: '', approved_hours: 0, status_text: '全天請假', manager_name: '店長甲', entered_at: AT }, x || {});
const L = (nm, t, x) => Object.assign({ '日期': D, '姓名': nm, '假別': t || '曠職', '時數': 8 }, x || {});
const Q = (x) => Object.assign({ id: 'q1', created_at: D + 'T08:00:00+08:00', emp_id: 'E11', name: '甲', date: D, kind: 'leave', leave_type: '事假', start: '', end: '', hours: 4, status: 'approved' }, x || {});
const EV = (id, st, ts) => ({ ts: (ts || D + 'T10:00:00') + '+08:00', emp_id: id, type: 'in', status: st || 'ok' });
const AH = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason', 'mirror_src'];
const LH = ['日期', '姓名', '假別', '時數', 'mirror_src'], VH = AH.concat(['revoked_at', 'revoke_reason']);
/** 整張表換成 list（物件陣列，欄位照 heads；沒有的欄＝空白） */
const put = (sh, heads, list) => { sh.values.length = 0; [heads].concat(list.map((o) => heads.map((h) => (o[h] === undefined ? '' : o[h])))).forEach((r) => sh.values.push(r)); };
function world(old, props) {
  const m = make({ now: T('2026-12-08T10:00:00'), props: Object.assign({ REQ_STRICT_FROM: '2026-11-01', KUANGZHI_FROM: '2026-11-01' }, props || {}), self: { roster: [] } });
  if (old) vm.runInContext(OLD, m.sb, { filename: 'Requests.gs（改動前）' });
  m.sb.reqSheet_(m.self, true);
  const RH = m.self.sh.roster.values[0].slice(), EH = m.self.sh.events.values[0].slice(), QH = m.self.sh.requests.values[0].slice();
  m.fill = (w) => {
    put(m.self.sh.roster, RH, w.ro); put(m.self.sh.approved, AH, w.ap); put(m.self.sh.leave, LH, w.lv);
    put(m.self.sh.events, EH, w.ev || []); put(m.self.sh.requests, QH, w.rq || []);
    if (w.rv) { if (!m.self.sh.approved_revoked) m.self.insertSheet('approved_revoked'); put(m.self.sh.approved_revoked, VH, w.rv); }
    return m;
  };
  m.post = (b) => JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text);
  return m;
}
/** 走真 doPost：先試算、再套用；all＝兩個回應＋核定、請假兩張表 */
function scan(old, w) {
  const m = world(old, w.props).fill(w), ids = w.ask || Array.from(new Set(w.ap.map((r) => String(r.emp_id))));
  const q = { action: 'ft8_revoke', admin_key: 'ADM', items: ids.map((e) => ({ emp_id: e, date: D })) };
  const pv = m.post(q), ap = m.post(Object.assign({}, q, { apply: true }));
  return { ids: pv.items.map((x) => x.emp_id), moved: ap.moved, all: JSON.stringify([pv, ap, m.self.sh.approved.values, m.self.sh.leave.values]) };
}
const mk = (x) => Object.assign({ ro: [who('E11', '甲')], ap: [A('E11', '甲')], lv: [L('甲')] }, JSON.parse(JSON.stringify(x || {})));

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
].forEach(([nm, x, n], i) => { const a = scan(false, mk(x)), b = scan(true, mk(x)); check('S' + i, nm, [a.ids, a.moved, b.ids.length, b.moved], [[], 0, 1, n || 1]); });      // n＝改動前搬走幾列（同一天有舊核定列會一起搬）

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
].forEach(([nm, x, n], i) => { const a = scan(false, mk(x)), b = scan(true, mk(x)); check('U' + i, nm, [a.ids.length, a.moved, a.all === b.all], [n || 1, n || 1, true]); });

console.log('\n══ 三、掃描層隨機對照 ══');
{
  const N = Number(process.env.KZ_SCAN_N) || 20000;
  let seed = 1228;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };      // 固定種子，錯了可重現
  const pick = (a) => a[Math.floor(rnd() * a.length)], one = (p) => rnd() < p, many = (a) => Array.from({ length: pick(a) }, (_, k) => k);
  const X = world(true), Y = world(false), NM = ['甲', '甲', '乙', '丙', '甲 ', '甲 乙', '甲乙', ''], ID = ['E11', 'E12', 'E13', '011', 11, '11'];
  const st = { 主線列入: 0, 新版列入: 0, 純曠職不列: 0, 同名多工號的組: 0, 名冊找不到姓名的組: 0 }, bad = { 多列: 0, 漏列: 0, 不等: 0 };
  for (let i = 0; i < N; i++) {
    const neat = one(0.3), ro = many([0, 1, 2, 3, 4]).map(() => who(pick(ID), pick(NM), one(0.7)));
    const ap = many([1, 2, 2, 3, 4]).map((k) => {
      const r = neat && ro.length ? pick(ro) : null, h = one(0.75) ? 0 : pick([4, 8, '', 'bad']);
      return A(r ? r.emp_id : pick(ID), r ? r.name : pick(NM), { approved_hours: h, periods: h === 4 ? '10:00-14:00' : h === 8 ? '10:00-18:00' : '', entered_at: D + 'T2' + k + ':00:00+08:00', mirror_src: one(0.06) ? 'cf' : '' });
    });
    const lv = [];
    ap.forEach((r) => { if (one(0.75)) lv.push(L(r.name, one(0.8) ? '曠職' : pick(['病假', '事假', '出差']), { mirror_src: one(0.05) ? 'cf' : '' })); });
    const w = { ro, ap, lv, rv: one(0.1) ? [A(pick(ID), pick(NM))] : [], ev: one(0.1) ? [EV(pick(ID), pick(['ok', 'rejected_out_of_range']))] : [],
      rq: one(0.12) ? [Q({ emp_id: pick(ID), kind: pick(['leave', 'trip', 'miss', 'ot']), status: pick(['approved', 'pending', 'rejected']) })] : [] };
    const emps = Array.from(new Set(ap.map((r) => String(r.emp_id)))), cand = {};
    emps.forEach((e) => { cand[D + '|' + e] = { support: false }; });
    const got = [X, Y].map((m) => { m.fill(w); return m.sb.bindRevokeScan_(m.self, D, D, cand).items.map((x) => JSON.stringify(x)); });
    // 對照答案另寫一套、不叫正式程式：wide＝歸屬唯一確定的純曠職（全為曠職、核定 0、名冊擁有者是他、當天同名核定只有他）；pure＝再扣掉本次多擋的不確定情形
    const flat = (v) => String(v).replace(/ /g, ''), wide = new Set(), pure = new Set();
    emps.forEach((e) => {
      const nm = ap.filter((r) => String(r.emp_id) === e).pop().name.trim(), rec = ap.filter((r) => String(r.emp_id) === e).pop(), mine = lv.filter((l) => l['姓名'].trim() === nm);
      const owner = ro.filter((r) => r.name.trim() === nm).map((r) => String(r.emp_id)).pop();
      if (!nm || rec.approved_hours !== 0 || !mine.length || mine.some((l) => l['假別'] !== '曠職') || owner !== e || ap.some((r) => r.name.trim() === nm && String(r.emp_id) !== e)) return;
      wide.add(e);
      const sure = lv.filter((l) => flat(l['姓名']) === flat(nm)).length === 1 && !mine[0].mirror_src && !ap.concat(w.rv).some((r) => flat(r.name) === flat(nm) && String(r.emp_id) !== e)
        && !w.ev.some((x) => String(x.emp_id) === e) && !w.rq.some((x) => String(x.emp_id) === e && x.kind !== 'ot' && x.status !== 'rejected');
      if (sure) pure.add(e);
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
  check('R4', '對照有效：每一類都有出現', Object.keys(st).filter((k) => st[k] * 50 < N), []);
}
done();
