// 正職國定假日當天、假沒有移走：不滿 8 小時不用補假單（2026-12-26 主管）。
// 營運系統（個人帳號代轉）多帶 sched_hol_free:true，reqFt8_ 只跳過「不滿 8 小時要補假單」那一段；超過 8 小時、跨店加班歸屬、休息日／例假照舊。
// 走真 doPost（mgr_approve 試算、一批只檢查、真送出），拿「改動前」（拿掉 HOL 那個條件，要剛好出現一次）逐字比對。
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { make, T, check, done, ROOT } = require('./helpers/gs-sandbox');

const HOL = "  if (opt.sched_hol_free === true) { out.probs = out.probs.filter(function (p) { return p.rule !== 'ft8'; }); out.gap = 0; }\n";
const CUR = fs.readFileSync(path.join(ROOT, 'apps-script/Requests.gs'), 'utf8');
const n = CUR.split(HOL).length - 1;
if (n > 1) { console.error('那一行出現 ' + n + ' 次，改動前的版本做不出來'); process.exit(1); }
const OLD = CUR.split(HOL).join('');      // 0 次＝那一行被拿掉（變異驗證）：下面放行的測試會紅

const D = '2026-12-25';
const NOW = T('2026-12-26T10:00:00');
const ACT = { mgr_key: 'AK', acting_name: '店長甲（DZY001）' };
const ev = (emp, a, b) => [[D + 'T' + a + ':00', emp, 'in'], [D + 'T' + b + ':00', emp, 'out']];
/** E01 09:00–14:00（5 小時）、E03 09:00–19:00（10 小時）、E04 跨店甲 17:00–22:00（5 小時）；別家 PEER1 的 P01 同名，已核定到 o.peer */
function env(old, o) {
  o = o || {};
  const m = make({ now: NOW, props: {},
    self: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', active: 'TRUE', line_user_id: 'U1' }, { emp_id: 'E03', name: '測試三', key: 'K3', active: 'TRUE', line_user_id: 'U3' },
      { emp_id: 'E04', name: '跨店甲', key: 'K4', active: 'TRUE', line_user_id: 'U4' }], events: [].concat(ev('E01', '09:00', '14:00'), ev('E03', '09:00', '19:00'), ev('E04', '17:00', '22:00')) },
    peers: o.peer ? { PEER1: { roster: [{ emp_id: 'P01', name: '跨店甲', key: 'KP', active: 'TRUE', line_user_id: '' }],
      approved: [[D, 'P01', '跨店甲', '[{"start":"09:00","end":"' + o.peer + '"}]', Number(o.peer.slice(0, 2)) - 9, '正常', '值班主管', D + 'T19:00:00+08:00', '', '']] } } : undefined });
  if (old) vm.runInContext(OLD, m.sb, { filename: 'Requests.gs（改動前）' });
  return { m, post: (b) => JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text) };
}
const FREE = { sched_hol_free: true };
const item = (emp, a, b, x) => Object.assign({ emp_id: emp, periods: [{ start: a, end: b }], sched_ft: true, sched_day: 'W' }, x || {});
const approve = (e, it, extra) => e.post(Object.assign({ action: 'mgr_approve', date: D }, ACT, it, extra || {}));
const batch = (e, items) => e.post(Object.assign({ action: 'mgr_approve_check', date: D, items: items }, ACT));
const isFt8 = (r) => /正職上班日要滿 8 小時/.test(String(r && r.message || '')) || ((r && r.probs) || []).some((p) => p.rule === 'ft8');

// 1. 有記號、不滿 8：放行（試算、只檢查、真送出同結論）；改動前照擋
{
  const o = env(true), e = env(false), it = item('E01', '09:00', '14:00', FREE);
  const ro = approve(o, it, { dry_run: true });
  check('H01', '改動前（舊打卡端收到新記號）：照擋、要補 3 小時', [ro.ok, isFt8(ro), ro.need && ro.need.leave_hours], [false, true, 3]);
  check('H02', '試算放行', approve(e, it, { dry_run: true }).ok, true);
  check('H03', '一批只檢查放行', batch(e, [it]).results.map((x) => [x.emp_id, x.ok]), [['E01', true]]);
  const n0 = e.m.approved().length, w = approve(e, it);
  check('H04', '真送出：寫一筆、核定 5 小時', [w.ok, e.m.approved().length - n0, (e.m.approved().slice(-1)[0] || [])[4]], [true, 1, 5]);
}
// 2. 跨店合計不滿 8（5＋2＝7）：有記號放行
{
  const it = item('E04', '17:00', '22:00', Object.assign({ sched_support: true, sched_home: 'hq' }, FREE));
  check('H10', '跨店合計 7：改動前擋、改動後放行', [approve(env(true, { peer: '11:00' }), it, { dry_run: true }).ok, approve(env(false, { peer: '11:00' }), it, { dry_run: true }).ok], [false, true]);
}
// 2b. 別家名冊快取是這個人加入之前建的：有記號也要照樣不用快取重查一次，跨店 5＋6 超過 8 照擋（試算、只檢查、真送出；跟改動前同結論）
[['支援店核定（自己 5＋原單位 6）', { sched_support: true, sched_home: 'hq' }], ['原單位核定（自己 5＋支援店 6）', { sched_support: false }]].forEach(([name, x], i) => {
  const run = (old) => {
    const e = env(old, { peer: '15:00' }), it = item('E04', '17:00', '22:00', Object.assign({}, x, FREE));
    const stale = () => e.m.sb.CacheService.getScriptCache().put('rpr:PEER1', '[]', 21600);   // 名冊快取鍵 rpr:＋試算表代號後 12 碼
    stale(); const a = approve(e, it, { dry_run: true });
    stale(); const b = batch(e, [it]);
    stale(); const n0 = e.m.approved().length, c = approve(e, it);
    const rules = (r) => (r.probs || []).map((p) => p.rule).sort();
    return { dry: [a.ok, rules(a)], chk: b.results.map((y) => [y.ok, rules(y)]), real: [c.ok, rules(c), e.m.approved().length - n0] };
  };
  const cur = run(false), old = run(true);
  check('H1' + (i + 1), '舊快取＋' + name + '：照擋、沒寫入', [cur.dry[0], cur.chk[0][0], cur.real[0], cur.real[2], cur.dry[1].length > 0], [false, false, false, 0, true]);
  check('H1' + (i + 1) + 'b', '舊快取＋' + name + '：擋的規則跟改動前相同', JSON.stringify(cur), JSON.stringify(old));
});
// 3. 其他情況：跟改動前逐字相同（含有記號但超過 8 的）
const SAME = [
  ['有記號、單店 10 小時沒加班單（照擋）', {}, item('E03', '09:00', '19:00', FREE), false],
  ['有記號、支援店 5＋原單位 6＝11 沒加班單（照擋，跨店加班歸屬照舊）', { peer: '15:00' }, item('E04', '17:00', '22:00', Object.assign({ sched_support: true, sched_home: 'hq' }, FREE)), false],
  ['有記號、從原單位看 5＋支援店 6＝11（照舊）', { peer: '15:00' }, item('E04', '17:00', '22:00', Object.assign({ sched_support: false }, FREE)), null],
  ['沒有記號 5 小時（照擋）', {}, item('E01', '09:00', '14:00'), false],
  ['記號是字串 true（不算，照擋）', {}, item('E01', '09:00', '14:00', { sched_hol_free: 'true' }), false],
  ['記號 false（照擋）', {}, item('E01', '09:00', '14:00', { sched_hol_free: false }), false],
  ['有記號、這家班表休息日 H（全算加班，照擋）', {}, item('E01', '09:00', '14:00', Object.assign({}, FREE, { sched_day: 'H' })), false],
  ['有記號、這家班表例假 R（照擋）', {}, item('E01', '09:00', '14:00', Object.assign({}, FREE, { sched_day: 'R' })), false],
  ['有記號、不是正職（照舊）', {}, item('E01', '09:00', '14:00', Object.assign({}, FREE, { sched_ft: false })), null],
];
SAME.forEach((c, i) => {
  const o = env(true, c[1]), e = env(false, c[1]);
  const a = [approve(o, c[2], { dry_run: true }), batch(o, [c[2]]), approve(o, c[2])], b = [approve(e, c[2], { dry_run: true }), batch(e, [c[2]]), approve(e, c[2])];
  check('H2' + i, c[0] + '：試算、只檢查、真送出跟改動前逐字相同', [JSON.stringify(a) === JSON.stringify(b), JSON.stringify(o.m.approved()) === JSON.stringify(e.m.approved()), c[3] == null || b[2].ok === c[3]], [true, true, true]);
});
// 4. 門市共用登入（沒帶 acting_name）送記號：綁定時不採信
{
  const seen = [], e = env(false), orig = e.m.sb.reqBindCheck_;
  e.m.sb.reqBindCheck_ = function () { seen.push(arguments[7] && arguments[7].sched_hol_free); return orig.apply(this, arguments); };
  const body = Object.assign({ action: 'mgr_approve', date: D, mgr_key: 'AK', dry_run: true }, item('E01', '09:00', '14:00', FREE));
  e.post(body); approve(e, item('E01', '09:00', '14:00', FREE), { dry_run: true });
  check('H30', '沒有 acting_name＝記號不採信（false）；有＝true', seen, [false, true]);
}
// 5. ft8_revoke 認不出國定假日放行：照列（掃描邏輯沒改），回應帶警告；沒有列出任何一天＝不帶
{
  const e = env(false);
  approve(e, item('E01', '09:00', '14:00', FREE)); approve(e, item('E03', '09:00', '19:00', { sched_ft: false }));
  const rv = (emp) => e.post({ action: 'ft8_revoke', admin_key: 'ADM', items: [{ emp_id: emp, date: D }] });
  const a = rv('E01'), b = rv('E03');
  check('H40', '放行的 5 小時仍被列出，回應帶 DUTY_HOL_FT8=1 警告', [a.ok, a.items.map((x) => x.emp_id), /DUTY_HOL_FT8=1/.test(a.warn || '')], [true, ['E01'], true]);
  check('H41', '沒列出任何一天＝沒有 warn 欄', [b.ok, b.items.length, 'warn' in b], [true, 0, false]);
}
// 6. 那一行只拿掉「不滿 8」(ft8) 這一條：前面如果有別的問題，要留著（用夾具在那一行前面塞一條假的）
{
  const e = env(false), fake = "  out.probs.push({ rule: 'zz', text: '夾具：別的問題' });\n";
  vm.runInContext(CUR.split(HOL).join(fake + HOL), e.m.sb, { filename: 'Requests.gs（夾具）' });
  const r = approve(e, item('E01', '09:00', '14:00', FREE), { dry_run: true });
  check('H50', '別的問題不被一起清掉、不滿 8 那條拿掉', [r.ok, (r.probs || []).map((p) => p.rule)], [false, ['zz']]);
}
done();
