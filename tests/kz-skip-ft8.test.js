/* 認定曠職不查「正職上班日要滿 8 小時」（2026-12-28 主管同意修）。
 * 原本：店長對正職的上班日按「認定曠職」→ 核定 0 小時 → 被滿 8 小時擋（ft8、還差 8 小時、叫人補假單）；補了假單又被「這天有請假單」擋＝走不通。
 * 規則白話：
 *   ‧伺服器確認過這筆就是認定曠職（kzApprovePre_／Post_ 通過，而且 0 小時、0 時段、假別只有曠職）→ 不查「不滿 8」。
 *   ‧其他一律照舊：一般核定不滿 8 照擋；帶 kz 卻有時數／有時段／混別的假別照擋；曠職自己的擋項（有打卡、有假單、不是上班日…）照擋。
 *   ‧ft8_revoke 掃描沒有改（2026-12-28 主管決定）：正職的純曠職日照樣被列成不滿 8，套用會把曠職認定搬走。這是已知現況，套用前要人工剔除曠職日。
 * 手算對照（12/3、正職、班表上班日）：
 *   1 曠職 8 小時班 → 核定 0、曠職 8            2 曠職 4 小時班 → 核定 0、曠職 4
 *   3 上班 5 小時沒假單 → 擋，差 8−5＝3          4 上班 5＋硬帶 kz → 照擋，差 3
 *   5 整天事假但沒有單 → 擋，差 8                6 曠職但有假單 → 擋 kz_has_req（不是 ft8）
 * 「改動前」＝把這次兩處改動換回原文（各要剛好一次，不然直接失敗）。全部虛構稱呼。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const { make, T, check, show, done, ROOT } = require('./helpers/gs-sandbox');

const CUR = fs.readFileSync(path.join(ROOT, 'apps-script/Requests.gs'), 'utf8');
const OLD = require('./helpers/strip-kz-ft8')(CUR);      // 改動前（兩處都換回原文）

console.log('══ 零、改動前的版本 ══');
try {
  const g = cp.execFileSync('git', ['-C', ROOT, 'show', 'daf41fb:apps-script/Requests.gs'], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  show('Z0', '改動前＝daf41fb 的 Requests.gs（之後別的改動進來會變 false，只供參考）', g === OLD);
} catch (e) { show('Z0', '拿不到 daf41fb（淺層複製），略過', null); }

const D = '2026-12-03';
const P = (n, nm) => ({ emp_id: 'E0' + n, name: nm, key: 'K' + n, device_id: 'D' + n, active: 'TRUE' });
const ROSTER = [P(1, '測試一'), P(2, '測試二'), P(3, '測試三'), P(4, '測試四'), P(5, '測試五'), P(6, '測試六'), P(7, '測試七')];
function env(old, o) {
  o = o || {};
  const m = make({ now: T(o.now || '2026-12-08T10:00:00'), props: Object.assign({ REQ_STRICT_FROM: '2026-11-01', KUANGZHI_FROM: '2026-11-01' }, o.props || {}), config: o.config,
    self: { roster: o.roster || ROSTER, events: o.events || [], approved: o.approved || [], leave: o.leave || [] }, peers: o.peers });
  if (old) vm.runInContext(OLD, m.sb, { filename: 'Requests.gs（改動前）' });
  const sh = m.sb.reqSheet_(m.self, true);
  (o.reqs || []).forEach((r, i) => {
    const row = Object.assign({ id: 'R' + i, created_at: D + 'T08:00:00+08:00', emp_id: 'E01', name: '測試一', date: D, status: 'approved' }, r);
    sh.appendRow(m.sb.reqHeads_(sh).map((h) => (row[h] === undefined ? '' : row[h])));
  });
  m.post = (b) => JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text);
  m.snap = () => JSON.parse(JSON.stringify({ ap: m.self.sh.approved.values.slice(1), lv: m.self.sh.leave.values.slice(1) }));
  return m;
}
const ACT = { mgr_key: 'AK', acting_name: '店長甲' };
const FT = { sched_ft: true, sched_support: false, sched_day: 'W' }, PT = { sched_ft: false, sched_support: false, sched_day: 'W' };
const KZS = (h, x) => Object.assign({ work: true, hours: h, xpunch: false, xreq: false }, x || {});
const kz = (h, who, x) => Object.assign({ action: 'mgr_approve', date: D, emp_id: 'E01', periods: [], leaves: [{ type: '曠職', hours: h }], kz_sched: KZS(h) }, ACT, who, x || {});
const work = (a, b, who, x) => Object.assign({ action: 'mgr_approve', date: D, emp_id: 'E01', periods: [{ start: a, end: b }], leaves: [] }, ACT, who, x || {});
const chk = (b) => { const it = Object.assign({}, b); ['action', 'date', 'mgr_key', 'acting_name'].forEach((k) => delete it[k]); return Object.assign({ action: 'mgr_approve_check', date: D, items: [it] }, b.acting_name === undefined ? { mgr_key: b.mgr_key } : ACT); };
const rules = (r) => ((r && r.probs) || []).map((p) => p.rule);
const brief = (r) => [r.ok === true, r.error || '', rules(r).join(',')];
const noT = (r) => { const c = JSON.parse(JSON.stringify(r)); delete c.timing; return c; };
const EV = (e, a, b) => [[D + 'T' + a + ':00', e, 'in'], [D + 'T' + b + ':00', e, 'out']];
/** 同一個請求：試算、只檢查、真送出，加上寫進去的核定列與請假列 */
const all3 = (old, o, b) => { const m = env(old, o); const r = { dry: m.post(Object.assign({}, b, { dry_run: true })), chk: noT(m.post(chk(b))), n0: m.snap(), real: m.post(b) }; r.sheets = m.snap(); return r; };

console.log('\n══ 一、正職上班日認定曠職：成功，結果跟計時同仁一樣 ══');
[8, 4].forEach((h) => {
  const ft = all3(false, {}, kz(h, FT)), pt = all3(false, {}, kz(h, PT)), old = all3(true, {}, kz(h, FT)), no = [false, 'need_request', 'ft8'];
  check('A' + h + '-0', h + ' 小時班：改動前試算、只檢查、真送出都被 ft8 擋、沒寫入', [brief(old.dry), brief(old.chk.results[0]), brief(old.real), old.sheets], [no, no, no, { ap: [], lv: [] }]);
  check('A' + h + '-1', h + ' 小時班：試算成功、不寫入', [ft.dry.ok, ft.dry.dry_run, ft.dry.approved_hours, ft.dry.kz, ft.n0], [true, true, 0, { hours: h }, { ap: [], lv: [] }]);
  check('A' + h + '-2', h + ' 小時班：只檢查一批成功', [ft.chk.results[0].ok, ft.chk.results[0].approved_hours], [true, 0]);
  check('A' + h + '-3', h + ' 小時班：真送出＝核定 0、曠職 ' + h, [ft.real.ok, ft.real.message, ft.sheets.ap.map((r) => r.slice(0, 7)), ft.sheets.lv], [true, '已認定 12/3 曠職（' + h + ' 小時）', [[D, 'E01', '測試一', '', 0, '全天請假', '店長甲']], [[D, '測試一', '曠職', h]]]);
  check('A' + h + '-4', h + ' 小時班：三個回應與兩張表跟計時逐字相同', JSON.stringify(ft), JSON.stringify(pt));
});
[['支援身分不明', { sched_support: null }], ['支援帳號', { sched_support: true, sched_home: 'gf' }], ['沒帶 sched_day', { sched_day: undefined }]].forEach(([nm, x], i) =>
  check('A9-' + i, '正職、' + nm + '：成功', brief(all3(false, {}, kz(8, Object.assign({}, FT, x))).real), [true, '', '']));
check('A10', '核定加嚴、綁單都關（只剩滿 8 開著）也成功', brief(all3(false, { props: { REQ_STRICT_FROM: 'off', REQ_BIND_FROM: 'off' } }, kz(8, FT)).real), [true, '', '']);

console.log('\n══ 二、不放寬 ══');
const LV = { kind: 'leave', leave_type: '事假', start: '', end: '', hours: 8 };
const W5 = { events: EV('E01', '10:00', '15:00') };
[
  ['一般核定 5 小時、沒假單（差 3）', W5, work('10:00', '15:00', FT), [false, 'need_request', 'ft8']],
  ['請求自己塞 kz:true、5 小時（差 3）', W5, work('10:00', '15:00', FT, { kz: true }), [false, 'need_request', 'ft8']],
  ['請求塞 kz:true＋整天事假但沒有單', {}, kz(8, FT, { kz: true, leaves: [{ type: '事假', hours: 8 }] }), [false, 'need_request', 'leave,ft8']],
  ['曠職＋上班時段（kz_mixed）', W5, kz(8, FT, { kz: true, periods: [{ start: '10:00', end: '15:00' }] }), [false, 'kz_mixed', '']],
  ['曠職＋事假（kz_mixed）', {}, kz(8, FT, { leaves: [{ type: '曠職', hours: 4 }, { type: '事假', hours: 4 }] }), [false, 'kz_mixed', '']],
  ['已有核准假單（kz_has_req）', { reqs: [LV] }, kz(8, FT), [false, 'kz_has_req', '']],
  ['有待審假單（kz_has_req）', { reqs: [Object.assign({}, LV, { status: 'pending' })] }, kz(8, FT), [false, 'kz_has_req', '']],
  ['別家有單 xreq（kz_has_req）', {}, kz(8, FT, { kz_sched: KZS(8, { xreq: true }) }), [false, 'kz_has_req', '']],
  ['有打卡（kz_has_punch）', { events: [[D + 'T10:00:00', 'E01', 'in']] }, kz(8, FT), [false, 'kz_has_punch', '']],
  ['別家有打卡 xpunch（kz_has_punch）', {}, kz(8, FT, { kz_sched: KZS(8, { xpunch: true }) }), [false, 'kz_has_punch', '']],
  ['班表不是上班日（kz_not_workday）', {}, kz(8, FT, { kz_sched: KZS(8, { work: false }) }), [false, 'kz_not_workday', '']],
  ['沒帶班表事實、塞 kz:true（kz_not_workday）', {}, kz(8, FT, { kz: true, kz_sched: undefined }), [false, 'kz_not_workday', '']],
  ['那天已有核定（kz_day_done）', { approved: [[D, 'E01', '測試一', '10:00-18:00', 8, '正常', '店長甲', D + 'T20:00:00+08:00', '', '']] }, kz(8, FT), [false, 'kz_day_done', '']],
  ['還沒下班（kz_too_early）', { now: D + 'T12:00:00' }, kz(8, FT, { kz_sched: KZS(8, { end: T(D + 'T19:00:00') }) }), [false, 'kz_too_early', '']],
  ['門市共用登入（bad_leave_type）', {}, kz(8, FT, { acting_name: undefined, kz: true }), [false, 'bad_leave_type', '']],
  ['曠職開關關（bad_leave_type）', { props: { KUANGZHI_FROM: '' } }, kz(8, FT, { kz: true }), [false, 'bad_leave_type', '']],
].forEach(([nm, o, b, want], i) => {
  const c = all3(false, o, b), p = all3(true, o, b);
  check('B' + i, nm + '：照擋、沒多寫', [brief(c.real), JSON.stringify(c.sheets) === JSON.stringify(c.n0)], [want, true]);
  check('B' + i + 'b', nm + '：試算、只檢查、真送出跟改動前逐字相同', JSON.stringify(c) === JSON.stringify(p), true);
});
{
  const o = { reqs: [{ kind: 'ot', start: '19:00', end: '20:00', hours: 1 }] }, r = [all3(false, o, kz(8, FT)), all3(true, o, kz(8, FT)), all3(false, o, kz(8, PT))].map((x) => rules(x.real));
  check('B20', '曠職那天有已核准加班單：別的擋項照擋，跟改動前只少 ft8、跟計時相同', [r[0].length > 0, r[0], r[0]], [true, r[1].filter((x) => x !== 'ft8'), r[2]]);
  check('B21', '一般 5 小時還差 3', env(false, W5).post(work('10:00', '15:00', FT)).need.leave_hours, 3);
}
// 直接叫 reqBindCheck_（伺服器內部誤傳 kz 的情形）
{
  const m = env(false), t = (s) => T(D + 'T' + s + ':00'), kl = [{ type: '曠職', hours: 8 }];
  const call = (h, ps, x) => {
    const r = m.sb.reqBindCheck_(m.self, 'E01', D, h, ps, [], null, Object.assign({ kz: true, leaves: kl, trip_hours: 0, name: '測試一', rows: [], sched_ft: true, sched_support: false, sched_day: 'W', acting: true, preview: true }, x || {}));
    return r.probs.some((p) => p.rule === 'ft8');
  };
  const p5 = [{ startMs: t('10:00'), endMs: t('15:00') }];
  check('C1', 'kz＋0 小時＋只有曠職＝不查', call(0, []), false);
  check('C2', 'kz＋核 5 小時有時段＝照查', call(5, p5), true);
  check('C3', 'kz＋5 小時沒時段＝照查', call(5, []), true);
  check('C4', 'kz＋0 小時但有時段＝照查', call(0, p5), true);
  check('C5', 'kz＋假別沒有曠職／混病假／空的＝照查', [call(0, [], { leaves: [{ type: '病假', hours: 8 }] }), call(0, [], { leaves: kl.concat([{ type: '病假', hours: 4 }]) }), call(0, [], { leaves: [] })], [true, true, true]);
  check('C6', 'kz 不是真的 true（字串、1、沒帶）＝照查', [call(0, [], { kz: 'true' }), call(0, [], { kz: 1 }), call(0, [], { kz: undefined })], [true, true, true]);
  check('C7', 'kz＋出差時數＝照查', call(0, [], { trip_hours: 4 }), true);
  // Codex 第 1 輪第 2 項：異常數值一律不豁免＝回傳跟改動前逐字相同（NaN、undefined 是滿 8 小時算法原本就不擋的，也一樣照原本）
  const o = env(true), raw = (e, h, trip, del) => {
    const x = { kz: true, leaves: [{ type: '曠職' }], trip_hours: trip, rows: [], name: '測試一', sched_ft: true, sched_day: 'W', preview: false };
    if (del) delete x.trip_hours;
    return e.sb.reqBindCheck_(e.self, 'E01', D, h, null, [], null, x);
  };
  [['0／-1', 0, -1], ['0／bad', 0, 'bad'], ['null／0', null, 0], ["''／0", '', 0], ["'0'／0", '0', 0], ["0／'4'", 0, '4'], ['-1／0', -1, 0], ['1e-10／0', 1e-10, 0], ["0／'0'", 0, '0'], ["0／''", 0, ''], ['0／null', 0, null], ['0／NaN', 0, NaN], ['0／undefined', 0, undefined], ['0／沒帶', 0, 0, true], ['false／0', false, 0], ['[]／0', [], 0]].forEach(([nm, h, tr, del], i) => {
    const a = raw(m, h, tr, del), b = raw(o, h, tr, del);
    check('C8-' + i, '核定／出差＝' + nm + '：照擋（ft8），跟改動前逐字相同', [rules(a).indexOf('ft8') >= 0, JSON.stringify(a) === JSON.stringify(b)], [true, true]);
  });
  [['NaN／0', NaN], ['undefined／0', undefined]].forEach(([nm, h], i) => check('C9-' + i, '核定／出差＝' + nm + '：跟改動前相同（原本就不擋）', [raw(m, h, 0), raw(o, h, 0)], [null, null]));
  check('C10', '對照組：數值 0／數值 0＝放行、改動前擋', [raw(m, 0, 0), rules(raw(o, 0, 0))], [null, ['ft8']]);
}
// 正式呼叫端實際帶進來的值：核定（試算、只檢查、真送出）都是數值 0；掃描不帶 kz
{
  const e = env(false), seen = [], orig = e.sb.reqBindCheck_;
  e.sb.reqBindCheck_ = function () { const x = arguments[7]; seen.push(['kz' in x ? x.kz : '沒帶', typeof arguments[3], arguments[3], typeof x.trip_hours, x.trip_hours]); return orig.apply(this, arguments); };
  const b = kz(8, FT);
  e.post(Object.assign({}, b, { dry_run: true })); e.post(chk(b)); e.post(b);
  e.post({ action: 'ft8_revoke', admin_key: 'ADM', items: [{ emp_id: 'E01', date: D }] });
  check('C11', '試算、只檢查、真送出：kz＝true、核定與出差都是數值 0；掃描：沒帶 kz', seen, [true, true, true, '沒帶'].map((k) => [k, 'number', 0, 'number', 0]));
}

console.log('\n══ 三、ft8_revoke 掃描：這次沒改，結果跟改動前逐字相同（已知現況：純曠職日照列、套用照搬）══');
{
  const A = (n, nm, ps, h) => [D, 'E0' + n, nm, ps, h, ps ? '正常' : '全天請假', '店長甲', D + 'T21:00:00+08:00', '', ''];
  const o = { approved: [A(1, '測試一', '', 0), A(2, '測試二', '', 0), A(3, '測試三', '10:00-15:00', 5), A(4, '測試四', '', 0), A(5, '測試五', '10:00-14:00', 4), A(6, '測試六', '', 0), A(7, '測試七', '10:00-18:00', 8)],
    leave: [[D, '測試一', '曠職', 8], [D, '測試二', '曠職', 4], [D, '測試四', '事假', 4], [D, '測試五', '曠職', 4], [D, '測試六', '曠職', 4], [D, '測試六', '病假', 4]],
    events: [].concat(EV('E03', '10:00', '15:00'), EV('E05', '10:00', '14:00'), EV('E07', '10:00', '18:00')) };
  const items = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ emp_id: 'E0' + n, date: D, support: false })), rv = (m, x) => m.post(Object.assign({ action: 'ft8_revoke', admin_key: 'ADM', items }, x || {}));
  const ids = (r) => r.items.map((x) => x.emp_id);
  const p = env(true, o), c = env(false, o), before = c.snap();
  const rp = rv(p), rc = rv(c);
  check('D1', '試算：曠職日（E01 8 小時班、E02 4 小時班）照樣列成不滿 8；滿 8 的 E07 不列', [rc.scanned, ids(rc)], [7, ['E01', 'E02', 'E03', 'E04', 'E05', 'E06']]);
  check('D2', '試算不寫；回應跟改動前逐字相同', [JSON.stringify(c.snap()) === JSON.stringify(before), JSON.stringify(noT(rc)) === JSON.stringify(noT(rp))], [true, true]);
  const ap = rv(c, { apply: true }), ap0 = rv(p, { apply: true });
  check('D3', '套用：曠職兩筆照樣被搬走（共 6 筆，只剩 E07）、請假登記不動', [ap.moved, c.snap().ap.map((r) => r[1]), JSON.stringify(c.snap().lv) === JSON.stringify(before.lv)], [6, ['E07'], true]);
  check('D4', '套用的回應、核定、請假、留底三張表跟改動前逐字相同', JSON.stringify([noT(ap), c.snap(), c.self.sh.approved_revoked.values]) === JSON.stringify([noT(ap0), p.snap(), p.self.sh.approved_revoked.values]), true);
  const f = env(false); f.post(kz(8, FT));
  const one = { items: [{ emp_id: 'E01', date: D }] }, had = f.snap().ap.length, pv = ids(rv(f, one)), mv = rv(f, Object.assign({ apply: true }, one)).moved;
  check('D5', '走真流程剛認定完的正職曠職日：掃描會列、套用會搬走（所以套用前要人工剔除）', [had, pv, mv, f.snap().ap.length], [1, ['E01'], 1, 0]);
}
// 隨機掃描：試算與套用，新版跟改動前零差異（回應、核定、請假、留底四樣都比）
{
  const N = Number(process.env.KZ_SCAN_N) || 20000;
  let seed = 1228;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };      // 固定種子，錯了可重現
  const pick = (a) => a[Math.floor(rnd() * a.length)], one = (p) => rnd() < p, many = (a) => Array.from({ length: pick(a) }, (_, k) => k);
  const D0 = '2026-12-02', D2 = '2026-12-04', NM = ['甲', '甲', '乙', '丙', '甲 ', ''], ID = ['E11', 'E12', 'E13', '011', 11];
  const AH = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason', 'mirror_src'], LH = ['日期', '姓名', '假別', '時數', 'mirror_src'];
  const put = (sh, heads, list) => { sh.values.length = 0; [heads].concat(list.map((o) => heads.map((h) => (o[h] === undefined ? '' : o[h])))).forEach((r) => sh.values.push(r)); };
  const Y = env(false), X = env(true), RH = Y.self.sh.roster.values[0].slice(), EH = Y.self.sh.events.values[0].slice(), QH = Y.self.sh.requests.values[0].slice();
  const st = { 列入筆數: 0, 套用搬走列數: 0, 列入的純曠職日: 0, 有列入的組: 0 }; let diff = 0;
  for (let i = 0; i < N; i++) {
    const ro = many([1, 2, 3, 4]).map(() => { const id = pick(ID); return { emp_id: id, name: pick(NM), key: 'K' + id, device_id: 'D' + id, active: one(0.8) ? 'TRUE' : 'FALSE' }; });
    const ap = many([1, 2, 2, 3, 4]).map((k) => {
      const r = one(0.6) ? pick(ro) : { emp_id: pick(ID), name: pick(NM) }, h = one(0.65) ? 0 : pick([4, 8, '', 'bad', '0']);
      return { date: one(0.9) ? D : D0, emp_id: r.emp_id, name: r.name, approved_hours: h, periods: h === 4 ? '10:00-14:00' : h === 8 ? '10:00-18:00' : '', status_text: '', manager_name: '店長甲', entered_at: D + 'T2' + k + ':00:00+08:00', mirror_src: one(0.05) ? 'cf' : '' };
    });
    const lv = ap.filter(() => one(0.75)).map((r) => ({ '日期': r.date, '姓名': r.name, '假別': one(0.8) ? '曠職' : pick(['病假', '事假', '出差']), '時數': pick([4, 8, '']), mirror_src: one(0.05) ? 'cf' : '' }));
    const ev = one(0.35) ? many([1, 2, 3]).map(() => ({ ts: pick([D0 + 'T23:55', D + 'T00:05', D + 'T10:00', D + 'T18:00', D2 + 'T00:30', D2 + 'T06:01']) + ':00+08:00', emp_id: pick(ID), type: pick(['in', 'out']), status: pick(['ok', 'ok', 'blocked', 'rejected_duplicate', 'pending_device_approval']) })) : [];
    if (ev.length && one(0.3)) pick(ap).dup_ignore = JSON.stringify([pick(ev).ts]);
    const rq = one(0.2) ? [{ id: 'q', created_at: D + 'T08:00:00+08:00', emp_id: pick(ID), name: pick(NM), date: D, kind: pick(['leave', 'trip', 'miss', 'ot']), leave_type: '事假', hours: pick([4, 8]), status: pick(['approved', 'pending', 'rejected']) }] : [];
    const items = [], seen = {};
    ap.forEach((r) => { const k = r.date + '|' + r.emp_id; if (!seen[k]) { seen[k] = 1; items.push(Object.assign({ emp_id: String(r.emp_id), date: r.date }, one(0.5) ? { support: one(0.3) } : {})); } });
    const run = (m) => {
      put(m.self.sh.roster, RH, ro); put(m.self.sh.approved, AH, ap); put(m.self.sh.leave, LH, lv); put(m.self.sh.events, EH, ev); put(m.self.sh.requests, QH, rq);
      if (m.self.sh.approved_revoked) m.self.sh.approved_revoked.values.length = 1;      // 留表頭，清掉上一組搬過來的
      m.sb.REQ_PEER_MEMO_ = {};
      const q = { action: 'ft8_revoke', admin_key: 'ADM', items }, pv = m.post(q), ok = m.post(Object.assign({ apply: true }, q));
      return { pv, ok, all: JSON.stringify([noT(pv), noT(ok), m.self.sh.approved.values, m.self.sh.leave.values, m.self.sh.approved_revoked ? m.self.sh.approved_revoked.values.slice(1) : []]) };
    };
    const a = run(X), b = run(Y);
    if (a.all !== b.all) diff++;
    const got = b.pv.items || [];
    st.列入筆數 += got.length; st.套用搬走列數 += b.ok.moved || 0; if (got.length) st.有列入的組++;
    st.列入的純曠職日 += got.filter((x) => { const l = lv.filter((r) => r['日期'] === x.date && r['姓名'].trim() === x.name); return x.hours === 0 && l.length && l.every((r) => r['假別'] === '曠職'); }).length;
  }
  show('D6', N + ' 組掃描', st);
  check('D7', N + ' 組試算與套用跟改動前逐字相同，不同的組數', diff, 0);
  check('D8', '對照有效：有列入、有搬走、有純曠職日被列', [st.有列入的組 * 4 >= N, st.套用搬走列數 * 4 >= N, st.列入的純曠職日 * 10 >= N], [true, true, true]);
}

console.log('\n══ 四、計時、滿 8 開關關、國定假日放行：跟改動前逐字相同 ══');
[
  ['計時認定曠職', {}, kz(8, PT)], ['計時上班 5 小時', W5, work('10:00', '15:00', PT)],
  ['REQ_FT8_FROM=off 正職認定曠職', { props: { REQ_FT8_FROM: 'off' } }, kz(8, FT)], ['REQ_FT8_FROM=off 正職 5 小時', Object.assign({ props: { REQ_FT8_FROM: 'off' } }, W5), work('10:00', '15:00', FT)],
  ['sched_hol_free 正職認定曠職', {}, kz(8, FT, { sched_hol_free: true })], ['sched_hol_free 正職 5 小時', W5, work('10:00', '15:00', FT, { sched_hol_free: true })],
].forEach(([nm, o, b], i) => { const c = all3(false, o, b); check('E' + i, nm + '：成功、跟改動前逐字相同', [c.real.ok, JSON.stringify(c) === JSON.stringify(all3(true, o, b))], [true, true]); });

console.log('\n══ 五、四家店日常樣態：一般核定跟改動前逐字相同 ══');
const two = (e, a, b, c, d) => EV(e, a, b).concat(EV(e, c, d));
[
  ['光復：兩段班各自打卡、無休息帶', { events: two('E01', '11:00', '15:00', '17:00', '21:00') }, work('', '', FT, { periods: [{ start: '11:00', end: '15:00' }, { start: '17:00', end: '21:00' }] })],
  ['央廚：中午不打卡、核定挖休息帶', { config: { NO_PUNCH_BREAK_START: '12:00', NO_PUNCH_BREAK_END: '13:00' }, events: EV('E01', '08:00', '17:00') }, work('', '', FT, { periods: [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '17:00' }] })],
  ['金山：一段到底、無休息帶', { events: EV('E01', '13:00', '21:00') }, work('13:00', '21:00', FT)],
  ['總部：14–15 不打卡', { config: { NO_PUNCH_BREAK_START: '14:00', NO_PUNCH_BREAK_END: '15:00' }, events: EV('E01', '09:00', '18:00') }, work('', '', FT, { periods: [{ start: '09:00', end: '14:00' }, { start: '15:00', end: '18:00' }] })],
].forEach(([nm, o, b], i) => {
  const c = all3(false, o, b);
  check('F' + i, nm + '：正職 8 小時核定成功、逐字相同', [c.real.ok, c.real.approved_hours, JSON.stringify(c) === JSON.stringify(all3(true, o, b))], [true, 8, true]);
  const s = Object.assign({}, b, { periods: b.periods.slice(0, 1).map((p) => ({ start: p.start, end: (Number(p.start.slice(0, 2)) + 3) + ':00' })) }), c2 = all3(false, o, s);
  check('F' + i + 'b', nm + '：只核 3 小時照擋（ft8）、逐字相同', [c2.real.ok, rules(c2.real).indexOf('ft8') >= 0, JSON.stringify(c2) === JSON.stringify(all3(true, o, s))], [false, true, true]);
});

console.log('\n══ 六、隨機對照：一般核定（不帶 kz），reqBindCheck_ 回傳逐欄相同 ══');
{
  const N = Number(process.env.KZ_FT8_N) || 30000;
  let seed = 20261228;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };      // 固定種子，錯了可重現
  const pick = (a) => a[Math.floor(rnd() * a.length)], one = (p) => rnd() < p, hm = (h) => ('0' + Math.floor(h)).slice(-2) + ':' + (h % 1 ? '30' : '00');
  const A = env(true), B = env(false), day0 = T(D + 'T00:00:00'), H = 3600000, tally = {}, diff = [];
  let ft = 0;
  const TY = ['事假', '病假', '補休', '特休', '出差', '曠職'];
  for (let i = 0; i < N; i++) {
    const ps = [], n = pick([0, 1, 1, 1, 2, 2]);
    let c = 8 + Math.floor(rnd() * 8) / 2;
    for (let k = 0; k < n; k++) { const len = pick([1, 2, 3, 3.5, 4, 4, 5, 6, 8, 9.5]); ps.push({ startMs: day0 + c * H, endMs: day0 + (c + len) * H }); c += len + pick([0.5, 1, 2]); }
    const segs = one(0.15) ? [] : ps.map((p) => ({ inMs: one(0.07) ? null : p.startMs + pick([0, 0, 0, -20, 12, 45]) * 60000, outMs: one(0.07) ? null : p.endMs + pick([0, 0, 0, -40, 10, 50]) * 60000 }));
    const rows = [];
    for (let k = pick([0, 0, 1, 1, 2]); k; k--) {
      const kind = pick(['leave', 'leave', 'ot', 'miss', 'trip']), s = pick([9, 10, 14, 17, 18, 20]), h = pick([1, 2, 3, 4, 8]);
      rows.push({ id: 'q' + i + k, emp_id: one(0.9) ? 'E01' : 'E02', name: '測試一', date: D, kind, leave_type: kind === 'leave' ? pick(TY.slice(0, 4)) : '', start: one(0.8) ? hm(s) : '', end: one(0.8) ? hm(Math.min(23, s + h)) : '', hours: h, status: pick(['approved', 'approved', 'approved', 'pending', 'rejected']), miss_type: kind === 'miss' ? pick(['in', 'out', 'both', 'break']) : '' });
    }
    const leaves = one(0.5) ? rows.filter((r) => r.kind === 'leave' && r.status === 'approved').map((r) => ({ type: r.leave_type, hours: r.hours })) : one(0.5) ? [{ type: pick(TY), hours: pick([1, 4, 8, '']) }] : [];
    const trip = leaves.reduce((a, x) => a + (x.type === '出差' ? Number(x.hours) || 0 : 0), 0);
    const apH = ps.reduce((a, p) => a + (p.endMs - p.startMs) / H, 0) + trip, isFt = one(0.6);
    if (isFt) ft++;
    const pw = pick([0, 0, 0, 3, 5, 8]), has = pw !== 0;
    const peer = { worked: has, pending: has && one(0.2), failed: one(0.05), leave: pick([0, 0, 0, 4]), ot: pick([0, 1]), work: pw, names: has ? ['p0'] : [], by: has ? { p0: { work: pw, ot: 0, pending: false, fs: 600 } } : {} };
    const x = { leaves, trip_hours: trip, rows, name: '測試一', sched_ft: isFt, peer, relaxed_out: [], sched_support: pick([true, false, null]), sched_day: pick(['W', 'W', 'W', 'H', 'R', '']), sched_hol_free: one(0.1), sched_home: pick(['', 'p0']), own_fs: ps.length ? 600 : null, acting: one(0.9), diff_reason: pick(['', '', '提早到店']), late_min: pick(['', '', 0, 20]), late_lead: one(0.05), preview: one(0.3), sched_spans: one(0.3) ? [{ start: '10:00', end: '18:00', break_min: 60 }] : [] };
    const bw = one(0.3) ? { startMs: day0 + 12 * H, endMs: day0 + 13 * H } : null;
    const oa = JSON.parse(JSON.stringify(x)), ob = JSON.parse(JSON.stringify(x));
    const ra = A.sb.reqBindCheck_(A.self, 'E01', D, apH, ps, segs, bw, oa), rb = B.sb.reqBindCheck_(B.self, 'E01', D, apH, ps, segs, bw, ob);
    if (JSON.stringify([ra, oa]) !== JSON.stringify([rb, ob])) diff.push(i);
    const key = !ra ? '通過' : ra.error || '試算';
    tally[key] = (tally[key] || 0) + 1;
    ((ra && ra.probs) || []).forEach((p) => { tally['規則 ' + p.rule] = (tally['規則 ' + p.rule] || 0) + 1; });
  }
  show('G0', N + ' 組（正職 ' + ft + '、計時 ' + (N - ft) + '），結果分布', tally);
  check('G1', N + ' 組回傳（含 opt 被改寫的部分）逐欄相同，不同的組數', diff.length, 0);
  check('G2', '對照有效：通過、被擋、滿 8 擋都有出現', ['通過', 'need_request', '規則 ft8'].map((k) => (tally[k] || 0) >= N / 100), [true, true, true]);
}
done();
