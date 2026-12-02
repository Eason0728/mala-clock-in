/* 考勤管理體驗優化 第 4 批（2026-12-02 主管：「使用者操作體驗最優先…防護或審查機制可以先拿掉」；確認清單 A01／A02「全部照建議」）
 *
 * A01（REQ_RELAX_DOC，沒設＝放行）：單據跟核定細項不一致改成先放行、記進 approved 的 doc_flags（att_digest_data 帶出去給 08:50 提醒）
 *   放行（只有這三條，2026-12-02 主管「會影響薪資金額的都要擋」）：ot_slot 加班單不在核定時段內、ot_in_sched 加班單落在班表內、ot_excess 加班單比應有多超過 15 分
 *   照擋：ot_gap（放行會讓狀態寫「無打卡」→ 薪資算忘刷）、leave 假別／時數不符（含出差；扣法、扣款跟著變）
 * A02（REQ_PEND_UPPER，沒設＝放行）：營運系統伺服器擔保「這位主管審不了」的待審單（pend_upper）不擋核定；只採信個人帳號代轉；
 *   只放鎖月前擋得住的：請假單／出差單、這天沒有別張同假別的單、這次也沒登記這個假別（加班單、忘刷單照擋）
 * 開關 off＝跟改之前（基準 B4_BASE，預設 a97f70f）逐位元組相同；認不得的值、讀屬性丟錯＝現行（擋）。
 *
 * 手算對照（核定加嚴 REQ_STRICT_FROM=2026-11-01，那天 2026-11-20，正職滿 8 小時沒開；基本 8 小時）：
 *   S1 打卡 08:00–20:00、班表 08–16、加班單 18:00–20:00 2h、核定 08:00–18:00＝10h（應有加班 2h＝有 2h）→ 只有 ot_slot：關＝擋、開＝核定 10h、doc_flags ["ot_slot"]
 *   S2 打卡 09:00–20:00、班表 09–18、加班單 17:00–19:00 2h、核定 09:00–19:00＝10h → 班表內 60 分 > 15 → 只有 ot_in_sched：開＝核定 10h
 *   S3 打卡 09:00–19:00、沒帶班表時段、加班單 16:30–19:00 2.5h、核定 09:00–19:00＝10h → 2.5 > 2＋0.25 → 只有 ot_excess（rule 仍是 ot_hours）：開＝核定 10h
 *   S4 打卡 09:00–13:00、已核准事假 13–17 4h、核定 09–13 登記特休假 4h → leave 兩句：開關開也照擋、跟基準逐位元組相同
 *   S5 同上但已核准出差單 13–15 2h、登記出差 4h → 出差句照擋（開關開也擋）
 *   S6 S1 但加班單只有 18:00–19:00 1h → ot_hours（少 1h，A04 照擋）＋ot_slot：開＝只講 ot_hours、ot_slot 放 relaxed
 *   S7 打卡 09:54–14:02、16:54–21:22、核定 10–14、16:30–20:30、21:00–21:15、加班單 21:00–21:15 → ot_gap 照擋
 *   SN 跨夜：打卡 20:00–隔天 07:30、班表 20–04、加班單 05:30–07:30 2h、核定 20:00–06:00＝10h → ot_slot：開＝核定 10h
 * 名字一律假名。 */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const SB = require('./helpers/gs-sandbox');
const { make, T, check, done } = SB;
const ROOT = path.join(__dirname, '..');
const BASE = process.env.B4_BASE || 'a97f70f';

// ── 基準版沙盒：make() 讀 apps-script/*.gs 時換成基準 commit 的內容（只在記憶體，不寫檔）──
const baseSrc = {};
function makeBase(opts) {
  const real = fs.readFileSync;
  fs.readFileSync = function (p, enc) {
    const rel = path.relative(SB.ROOT, String(p));
    if (/^apps-script\/[A-Za-z]+\.gs$/.test(rel)) {
      if (!(rel in baseSrc)) baseSrc[rel] = cp.execFileSync('git', ['-C', ROOT, 'show', BASE + ':' + rel], { encoding: 'utf8' });
      return baseSrc[rel];
    }
    return real.apply(fs, arguments);
  };
  try { return make(opts); } finally { fs.readFileSync = real; }
}

const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE' };
const D = '2026-11-20', D1 = '2026-11-21';
const P = (s) => s.split(',').map((x) => ({ start: x.split('-')[0], end: x.split('-')[1] }));
const ACT = (o) => Object.assign({ mgr_key: 'AK', acting_name: '店長乙（DZY002）', sched_day: 'W' }, o || {});
function env(evs, reqs, props, opt) {
  opt = opt || {};
  const mk = opt.base ? makeBase : make;
  const m = mk({ now: T('2026-11-21T21:00:00'), props: Object.assign({ REQ_STRICT_FROM: '2026-11-01' }, props || {}), digest: true,
    self: { roster: opt.roster || [ME], events: evs.map((e) => [e[0], e[2] || 'E01', e[1]]) } });
  const sh = m.sb.reqSheet_(m.self, true);
  (reqs || []).forEach((r, i) => {
    const row = Object.assign({ id: 'R' + i, created_at: D + 'T08:00:00+08:00', emp_id: 'E01', name: '測試一', date: D, status: 'approved' }, r);
    sh.appendRow(m.sb.reqHeads_(sh).map((h) => (row[h] === undefined ? '' : row[h])));
  });
  return m;
}
const approve = (m, periods, extra) => m.sb.handleMgrApprove(Object.assign({ mgr_key: 'MK', date: D, emp_id: 'E01', periods: P(periods) }, extra || {}));
const sheetVals = (m, name) => { const sh = m.self.getSheetByName(name); return sh ? sh.getDataRange().getValues() : null; };
const rulesOf = (r) => (r.probs || []).map((p) => p.rule).join(',');
const relOf = (r) => (r.relaxed || []).map((p) => p.code).join(',');
const strip = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === 'entered_at' || k === 'asOf' ? '' : v)));   // 寫入時間每次不同

const CASES = {
  S1: [[[D + 'T08:00:00', 'in'], [D + 'T20:00:00', 'out']], [{ kind: 'ot', start: '18:00', end: '20:00', hours: 2 }], '08:00-18:00', ACT({ sched_spans: [{ start: '08:00', end: '16:00' }], diff_reason: '下班卡 20:00：臨時調班' })],
  S2: [[[D + 'T09:00:00', 'in'], [D + 'T20:00:00', 'out']], [{ kind: 'ot', start: '17:00', end: '19:00', hours: 2 }], '09:00-19:00', ACT({ sched_spans: [{ start: '09:00', end: '18:00' }], diff_reason: '下班卡 20:00：臨時調班' })],
  S3: [[[D + 'T09:00:00', 'in'], [D + 'T19:00:00', 'out']], [{ kind: 'ot', start: '16:30', end: '19:00', hours: 2.5 }], '09:00-19:00', ACT({ sched_spans: [] })],
  S4: [[[D + 'T09:00:00', 'in'], [D + 'T13:00:00', 'out']], [{ kind: 'leave', leave_type: '事假', start: '13:00', end: '17:00', hours: 4 }], '09:00-13:00', ACT({ leaves: [{ type: '特休假', hours: 4 }] })],
  S5: [[[D + 'T09:00:00', 'in'], [D + 'T13:00:00', 'out']], [{ kind: 'trip', start: '13:00', end: '15:00', hours: 2 }], '09:00-13:00', ACT({ leaves: [{ type: '出差', hours: 4 }] })],
  S6: [[[D + 'T08:00:00', 'in'], [D + 'T20:00:00', 'out']], [{ kind: 'ot', start: '18:00', end: '19:00', hours: 1 }], '08:00-18:00', ACT({ sched_spans: [{ start: '08:00', end: '16:00' }], diff_reason: '下班卡 20:00：臨時調班' })],
  S7: [[[D + 'T09:54:00', 'in'], [D + 'T14:02:00', 'out'], [D + 'T16:54:00', 'in'], [D + 'T21:22:00', 'out']], [{ kind: 'ot', start: '21:00', end: '21:15', hours: 0.25 }], '10:00-14:00,16:30-20:30,21:00-21:15', ACT({ sched_spans: [{ start: '10:00', end: '14:00' }, { start: '16:30', end: '20:30' }], diff_reason: 'x' })],
  SN: [[[D + 'T20:00:00', 'in'], [D1 + 'T07:30:00', 'out']], [{ kind: 'ot', start: '05:30', end: '07:30', hours: 2 }], '20:00-06:00', ACT({ sched_spans: [{ start: '20:00', end: '04:00' }], diff_reason: '下班卡 07:30：臨時調班' })],
};
const runCase = (k, props, opt, extra) => { const c = CASES[k]; const m = env(c[0], c[1], props, opt); return { m, r: approve(m, c[2], Object.assign({}, c[3], extra || {})) }; };

console.log('════ 一、A01 五條（四條放行）：開關開（沒設）＝放行並記錄 ════');
{
  const EXP = { S1: ['ot_slot', 10], S2: ['ot_in_sched', 10], S3: ['ot_excess', 10], SN: ['ot_slot', 10] };
  for (const k of Object.keys(EXP)) {
    const dry = runCase(k, {}, null, { dry_run: true }).r;
    check('A01-' + k + '-dry', k + ' 只檢查：放行、doc_flags＝' + EXP[k][0] + '、relaxed 有原句', [dry.ok, JSON.stringify(dry.doc_flags), (dry.relaxed || []).length > 0, !!(dry.relaxed || [])[0] && typeof dry.relaxed[0].text === 'string'], [true, JSON.stringify([EXP[k][0]]), true, true]);
    const { m, r } = runCase(k, {});
    const ap = sheetVals(m, 'approved'), head = ap[0].map(String), last = ap[ap.length - 1];
    check('A01-' + k, k + ' 送出：核定 ' + EXP[k][1] + ' 小時、approved 新列 doc_flags 欄＝["' + EXP[k][0] + '"]、回應帶 doc_flags',
      [r.ok, r.approved_hours, last[head.indexOf('doc_flags')], JSON.stringify(r.doc_flags)], [true, EXP[k][1], JSON.stringify([EXP[k][0]]), JSON.stringify([EXP[k][0]])]);
  }
  const s4 = runCase('S4', {}), s4b = runCase('S4', {}, { base: true });
  check('A01-S4', 'S4 假別不符（特休假 vs 事假）：開關開仍擋 leave、不寫核定與請假登記', [s4.r.ok, rulesOf(s4.r), relOf(s4.r), sheetVals(s4.m, 'approved').length, sheetVals(s4.m, 'leave').length], [false, 'leave,leave', '', 1, 1]);
  check('A01-S4-base', 'S4 假別不符：開關開跟基準逐位元組相同（回應、approved、leave）', JSON.stringify([strip(s4.r), strip(sheetVals(s4.m, 'approved')), sheetVals(s4.m, 'leave')]), JSON.stringify([strip(s4b.r), strip(sheetVals(s4b.m, 'approved')), sheetVals(s4b.m, 'leave')]));
  {
    const evs = [[D + 'T09:00:00', 'in'], [D + 'T13:00:00', 'out']], rq = [{ kind: 'leave', leave_type: '事假', start: '13:00', end: '17:00', hours: 4 }];
    const a = env(evs, rq, {}), b = env(evs, rq, {}, { base: true });
    const body = ACT({ leaves: [{ type: '事假', hours: 2 }] });
    const ra = approve(a, '09:00-13:00', body), rb = approve(b, '09:00-13:00', body);
    check('A01-S4h', '假別一樣、時數不符（事假登記 2h、單 4h）：開關開仍擋、跟基準相同', [ra.ok, rulesOf(ra), JSON.stringify(strip(ra)) === JSON.stringify(strip(rb))], [false, 'leave', true]);
  }
  const s3 = runCase('S3', {}, null, { dry_run: true }).r;
  check('A01-S3-rule', 'S3 加班單太多：relaxed 的 rule 仍是 ot_hours（營運系統顯示不變），代碼 ot_excess', [s3.relaxed[0].rule, s3.relaxed[0].code, /比應有的 2 小時多超過 15 分鐘/.test(s3.relaxed[0].text)], ['ot_hours', 'ot_excess', true]);
}

console.log('\n════ 二、照擋的：ot_gap、出差、混合時只講要擋的 ════');
{
  const s5 = runCase('S5', {}).r;
  check('A01-S5', '出差登記 4h、出差單 2h：開關開仍擋（出差時數直接進核定時數）', [s5.ok, s5.error, rulesOf(s5), relOf(s5), /出差核定登記 4 小時，已核准的單是 2 小時/.test(s5.message)], [false, 'need_request', 'leave', '', true]);
  const s7 = runCase('S7', {}).r;
  check('A01-S7', '加班單沒接上（ot_gap）：開關開仍擋（放行會讓狀態寫無打卡 → 薪資算忘刷）', [s7.ok, rulesOf(s7), relOf(s7)], [false, 'ot_gap', '']);
  const s6 = runCase('S6', {}).r;
  check('A01-S6', '混合：缺加班單（A04）照擋，訊息只講缺單；不在核定時段那句放 relaxed、不寫進 probs', [s6.ok, rulesOf(s6), relOf(s6), /不在核定時段內/.test(s6.message), /超過 8 小時的 2 小時要有加班單（已核准 1 小時）/.test(s6.message), s6.need_doc], [false, 'ot_hours', 'ot_slot', false, true, true]);
  const s6off = runCase('S6', { REQ_RELAX_DOC: 'off' }).r;
  check('A01-S6-off', '混合、開關關：兩句都在（同改之前）', [rulesOf(s6off), 'relaxed' in s6off], ['ot_hours,ot_slot', false]);
}

console.log('\n════ 三、開關關／認不得／讀不到＝跟基準逐位元組相同 ════');
for (const k of Object.keys(CASES)) {
  for (const sw of ['off', 'OFF ', '0', '關', 'xyz']) {
    const a = runCase(k, { REQ_RELAX_DOC: sw, REQ_PEND_UPPER: sw });
    const b = runCase(k, {}, { base: true });
    check('OFF-' + k + '-' + JSON.stringify(sw), k + ' 開關＝' + JSON.stringify(sw) + '：回應、approved、leave 跟基準相同',
      JSON.stringify([strip(a.r), strip(sheetVals(a.m, 'approved')), sheetVals(a.m, 'leave')]), JSON.stringify([strip(b.r), strip(sheetVals(b.m, 'approved')), sheetVals(b.m, 'leave')]));
  }
  const a = runCase(k, { REQ_RELAX_DOC: 'off' }, null, { dry_run: true }).r, b = runCase(k, {}, { base: true }, { dry_run: true }).r;
  check('OFF-' + k + '-dry', k + ' 只檢查、開關關：跟基準相同', JSON.stringify(a), JSON.stringify(b));
}
{
  // 讀屬性丟錯＝現行（擋）：只讓 REQ_RELAX_DOC 這一個鍵丟錯
  const c = CASES.S1, m = env(c[0], c[1], {});
  const real = m.sb.PropertiesService.getScriptProperties;
  m.sb.PropertiesService.getScriptProperties = () => { const p = real(); return Object.assign({}, p, { getProperty: (k) => { if (k === 'REQ_RELAX_DOC') throw new Error('讀不到'); return p.getProperty(k); } }); };
  const r = approve(m, c[2], Object.assign({ dry_run: true }, c[3]));
  check('OFF-throw', 'REQ_RELAX_DOC 讀屬性丟錯 → 照現行擋 ot_slot', [r.ok, rulesOf(r)], [false, 'ot_slot']);
  for (const sw of ['on', 'TRUE', '1', '開', ' yes ']) {
    const x = runCase('S1', { REQ_RELAX_DOC: sw }, null, { dry_run: true }).r;
    check('ON-' + JSON.stringify(sw), '開關＝' + JSON.stringify(sw) + ' → 放行', [x.ok, JSON.stringify(x.doc_flags)], [true, '["ot_slot"]']);
  }
}

console.log('\n════ 四、必須維持的規則（開關開＝沒設）每條各一個：仍擋、且跟基準相同 ════');
{
  const REG = [
    ['A04-ot_hours', '超過 8 小時沒加班單', [[D + 'T09:00:00', 'in'], [D + 'T19:00:00', 'out']], [], '09:00-19:00', ACT({ sched_spans: [] }), 'need_request', 'ot_hours'],
    ['A05-miss', '少卡沒忘刷單', [[D + 'T09:00:00', 'in']], [], '09:00-17:00', ACT({ sched_spans: [{ start: '09:00', end: '17:00' }] }), 'need_request', 'miss'],
    ['A45-over_credit', '核定比打卡多 30 分以上（中間 15:00–15:40 沒打卡也核進去）', [[D + 'T09:00:00', 'in'], [D + 'T14:00:00', 'out'], [D + 'T15:40:00', 'in'], [D + 'T18:00:00', 'out']], [], '09:00-14:00,15:00-18:00', ACT({ sched_spans: [{ start: '09:00', end: '18:00' }], diff_reason: '上班卡 15:40：臨時調班' }), 'need_request', 'over_credit'],
    ['A45-leave_overlap', '核定上班跟已核准假單重疊', [[D + 'T09:00:00', 'in'], [D + 'T17:00:00', 'out']], [{ kind: 'leave', leave_type: '事假', start: '13:00', end: '14:00', hours: 1 }], '09:00-17:00', ACT({ leaves: [{ type: '事假', hours: 1 }], sched_spans: [{ start: '09:00', end: '17:00' }] }), 'need_request', 'leave_overlap'],
    ['B29-ot_void', '核定沒超過 8 小時卻有已核准加班單', [[D + 'T09:00:00', 'in'], [D + 'T17:00:00', 'out']], [{ kind: 'ot', start: '15:00', end: '17:00', hours: 2 }], '09:00-17:00', ACT({ sched_spans: [] }), 'need_request', 'ot_void'],
    ['ot_punch', '加班單沒有打卡紀錄', [[D + 'T09:00:00', 'in'], [D + 'T19:00:00', 'out']], [{ kind: 'ot', start: '19:00', end: '21:00', hours: 2 }], '09:00-19:00', ACT({ sched_spans: [] }), 'need_request', 'ot_punch'],
    ['A44-ft8', '正職上班日不滿 8 小時（只上 4 小時、沒有假單）', [[D + 'T09:00:00', 'in'], [D + 'T13:00:00', 'out']], [], '09:00-13:00', ACT({ sched_ft: true, sched_spans: [{ start: '09:00', end: '18:00' }], diff_reason: '下班卡 13:00：臨時調班' }), 'need_request', 'ft8'],
    ['A03-need_diff_reason', '卡差 30 分以上沒選原因（營運系統預設帶原因，打卡端照擋空白）', [[D + 'T08:00:00', 'in'], [D + 'T17:00:00', 'out']], [], '09:00-17:00', ACT({ sched_spans: [{ start: '09:00', end: '17:00' }] }), 'need_diff_reason', ''],
  ];
  for (const x of REG) {
    const a = env(x[2], x[3], {}), b = env(x[2], x[3], {}, { base: true });
    const ra = approve(a, x[4], x[5]), rb = approve(b, x[4], x[5]);
    check('KEEP-' + x[0], x[1] + '：開關開仍擋 ' + x[6] + (x[7] ? '／' + x[7] : ''), [ra.ok, ra.error, rulesOf(ra).split(',').includes(x[7]) || !x[7]], [false, x[6], true]);
    if (x[0] === 'ot_punch') {   // 這張加班單同時不在核定時段內：ot_slot 那句改放 relaxed，ot_punch 照擋；開關關才跟基準逐位元組相同
      const rc = approve(env(x[2], x[3], { REQ_RELAX_DOC: 'off' }), x[4], x[5]);
      check('KEEP-ot_punch-rel', '加班單沒打卡：開關開時 ot_slot 移到 relaxed、ot_punch 照擋', [rulesOf(ra), relOf(ra)], ['ot_punch', 'ot_slot']);
      check('KEEP-ot_punch-base', '加班單沒打卡：開關關跟基準逐位元組相同', JSON.stringify(strip(rc)), JSON.stringify(strip(rb)));
      continue;
    }
    check('KEEP-' + x[0] + '-base', x[1] + '：開關開跟基準逐位元組相同', JSON.stringify(strip(ra)), JSON.stringify(strip(rb)));
  }
  // A46 一天最多 10 小時：卡在營運系統與打卡端 Cap10（system 收卡）；核定 10.5 小時直送也照基準
  {
    const evs = [[D + 'T08:00:00', 'in'], [D + 'T19:00:00', 'out']];
    const a = env(evs, [{ kind: 'ot', start: '17:00', end: '19:00', hours: 2.5 }], {}), b = env(evs, [{ kind: 'ot', start: '17:00', end: '19:00', hours: 2.5 }], {}, { base: true });
    const ra = approve(a, '08:00-18:30', ACT({ sched_spans: [{ start: '08:00', end: '16:00' }], dry_run: true, diff_reason: '下班卡 19:00：臨時調班' })), rb = approve(b, '08:00-18:30', ACT({ sched_spans: [{ start: '08:00', end: '16:00' }], dry_run: true, diff_reason: '下班卡 19:00：臨時調班' }));
    check('KEEP-A46-note', '10.5 小時這類（A46 由營運系統／Cap10 收卡擋）：打卡端核定結果只差在先放行的單據不符', [ra.ok === rb.ok || (ra.ok && (ra.doc_flags || []).length > 0)], [true]);
  }
  // A49 權限：不是主管鑰匙
  {
    const c = CASES.S1, a = env(c[0], c[1], {}), b = env(c[0], c[1], {}, { base: true });
    const ra = approve(a, c[2], Object.assign({}, c[3], { mgr_key: 'NOPE' })), rb = approve(b, c[2], Object.assign({}, c[3], { mgr_key: 'NOPE' }));
    check('KEEP-A49', '權限：錯的主管鑰匙照擋 unauthorized、跟基準相同', [ra.error, JSON.stringify(ra) === JSON.stringify(rb)], ['unauthorized', true]);
  }
  // A50／A51 假別檢查：不在清單的假別、同假別兩列、生理假超過 8 小時
  for (const [id, leaves, err] of [['A50-type', [{ type: '亂寫假', hours: 1 }], 'bad_leave_type'], ['A50-dup', [{ type: '事假', hours: 1 }, { type: '事假', hours: 1 }], 'dup_leave_type'], ['A51-mens', [{ type: '生理假', hours: 9 }], 'menstrual_over_8']]) {
    const evs = [[D + 'T09:00:00', 'in'], [D + 'T13:00:00', 'out']];
    const a = env(evs, [], {}), b = env(evs, [], {}, { base: true });
    const ra = approve(a, '09:00-13:00', ACT({ leaves })), rb = approve(b, '09:00-13:00', ACT({ leaves }));
    check('KEEP-' + id, '假別檢查 ' + err + '：照擋、跟基準相同', [ra.error, JSON.stringify(ra) === JSON.stringify(rb)], [err, true]);
  }
}

console.log('\n════ 五、A02：這位主管審不了的待審單不擋（只限個人帳號代轉＋伺服器給的單號）════');
{
  const evs = [[D + 'T09:00:00', 'in'], [D + 'T17:00:00', 'out']];
  const PEND = [{ id: 'U1', kind: 'leave', leave_type: '事假', start: '18:00', end: '19:00', hours: 1, status: 'pending' }];
  const PEND2 = PEND.concat([{ id: 'M1', kind: 'ot', start: '17:00', end: '18:00', hours: 1, status: 'pending' }]);
  const base = ACT({ sched_spans: [{ start: '09:00', end: '17:00' }] });
  const go = (reqs, props, extra, opt) => { const m = env(evs, reqs, props, opt); return { m, r: approve(m, '09:00-17:00', Object.assign({}, base, extra || {})) }; };
  let x = go(PEND, {}, { pend_upper: ['U1'] });
  check('A02-1', '待審單 U1 由伺服器標「審不了」→ 可以先核定（8 小時）', [x.r.ok, x.r.approved_hours, sheetVals(x.m, 'approved').length], [true, 8, 2]);
  x = go(PEND, {}, { pend_upper: ['U1'], dry_run: true });
  check('A02-1d', '只檢查也放行', [x.r.ok, x.r.dry_run], [true, true]);
  x = go(PEND, {}, { pend_upper: [] });
  check('A02-2', '沒帶單號（主管自己審得了，清單 A41）→ 照擋「請先審單」', [x.r.ok, x.r.error, x.r.message, x.r.pending], [false, 'pending_request', '這天還有待審的申請，請先審單（審完才能核定）', 1]);
  x = go(PEND2, {}, { pend_upper: ['U1'] });
  check('A02-3', '兩張待審、只有一張審不了 → 照擋，pending＝1', [x.r.ok, x.r.error, x.r.pending], [false, 'pending_request', 1]);
  x = go(PEND, {}, { pend_upper: ['U1'], mgr_key: 'MK', acting_name: undefined });
  check('A02-4', '門市共用登入（不是個人帳號代轉）帶單號 → 不採信、照擋', [x.r.ok, x.r.error], [false, 'pending_request']);
  for (const sw of ['off', 'nope']) {
    x = go(PEND, { REQ_PEND_UPPER: sw }, { pend_upper: ['U1'] });
    check('A02-5-' + sw, 'REQ_PEND_UPPER＝' + sw + ' → 照擋', [x.r.ok, x.r.error], [false, 'pending_request']);
  }
  for (const [id, bad] of [['obj', [{ id: 'U1' }]], ['str', 'U1'], ['many', Array.from({ length: 51 }, (_, i) => i ? 'Z' + i : 'U1')]]) {
    x = go(PEND, {}, { pend_upper: bad });
    check('A02-6-' + id, '單號格式不對（' + id + '）→ 照擋', [x.r.ok, x.r.error], [false, 'pending_request']);
  }
  x = go(PEND, {}, { pend_upper: ['R-other'] });
  check('A02-7', '單號對不上這天這人的待審單 → 照擋', [x.r.ok, x.r.error], [false, 'pending_request']);
  // 開關關：跟基準逐位元組相同（含帶了 pend_upper）
  const a = go(PEND, { REQ_PEND_UPPER: 'off' }, { pend_upper: ['U1'] }), b = go(PEND, {}, { pend_upper: ['U1'] }, { base: true });
  check('A02-off', '開關關＝跟基準相同', JSON.stringify(strip(a.r)), JSON.stringify(strip(b.r)));
  // 單審完時打卡端本來就回「已經核定過，請重新核定一次」（假單、加班單）
  x = go(PEND, {}, { pend_upper: ['U1'] });
  // 只放鎖月前擋得住的：加班單、忘刷單照擋；同假別還有別張單、或這次核定登記了同假別也照擋；出差單可以
  for (const [id, reqs, extra, want] of [
    ['A02-9-ot', [{ id: 'O1', kind: 'ot', start: '17:00', end: '18:00', hours: 1, status: 'pending' }], { pend_upper: ['O1'] }, false],
    ['A02-9-miss', [{ id: 'S1', kind: 'miss', miss_type: 'out', end: '17:00', status: 'pending' }], { pend_upper: ['S1'] }, false],
    ['A02-10-same', PEND.concat([{ id: 'L2', kind: 'leave', leave_type: '事假', start: '19:00', end: '20:00', hours: 1, status: 'approved' }]), { pend_upper: ['U1'] }, false],
    ['A02-10-pend2', PEND.concat([{ id: 'L3', kind: 'leave', leave_type: '事假', start: '20:00', end: '21:00', hours: 1, status: 'pending' }]), { pend_upper: ['U1', 'L3'] }, false],
    ['A02-11-reg', PEND, { pend_upper: ['U1'], leaves: [{ type: '事假', hours: 1 }] }, false],
    ['A02-12-trip', [{ id: 'T1', kind: 'trip', start: '18:00', end: '20:00', hours: 2, status: 'pending' }], { pend_upper: ['T1'] }, true],
    // 變異守門（2026-12-02 驗收）：只靠「單別只收請假／出差」擋的——加班單、忘刷單就算資料裡帶了假別欄也照擋（拿掉 REQ_PEND_UPPER_KINDS_ 會紅）
    ['A02-13-ot-typed', [{ id: 'O2', kind: 'ot', leave_type: '事假', start: '17:00', end: '18:00', hours: 1, status: 'pending' }], { pend_upper: ['O2'] }, false],
    ['A02-13-miss-typed', [{ id: 'S2', kind: 'miss', miss_type: 'out', leave_type: '事假', end: '17:00', status: 'pending' }], { pend_upper: ['S2'] }, false],
    // 變異守門：只靠「同日他張同假別單」擋的——出差兩張（一張已核准、一張待審）照擋（拿掉同假別檢查會紅）
    ['A02-14-trip2', [{ id: 'T2', kind: 'trip', start: '18:00', end: '19:00', hours: 1, status: 'pending' }, { id: 'T3', kind: 'trip', start: '19:00', end: '20:00', hours: 1, status: 'approved' }], { pend_upper: ['T2'] }, false],
    ['A02-14-trip2p', [{ id: 'T4', kind: 'trip', start: '18:00', end: '19:00', hours: 1, status: 'pending' }, { id: 'T5', kind: 'trip', start: '19:00', end: '20:00', hours: 1, status: 'pending' }], { pend_upper: ['T4', 'T5'] }, false],
    ['A02-12-rejected', PEND.concat([{ id: 'L4', kind: 'leave', leave_type: '事假', hours: 1, status: 'rejected' }]), { pend_upper: ['U1'] }, true],
  ]) {
    x = go(reqs, {}, Object.assign({ dry_run: true }, extra));
    check(id, id + '：' + (want ? '放行' : '照擋'), x.r.ok === true || x.r.error !== 'pending_request', want);
  }
  x = go(PEND, {}, { pend_upper: ['U1'] });
  const dec = x.m.sb.handleMgrReqDecide_({ mgr_key: 'AK', acting_name: '區督導丙（DZY009）', id: 'U1', decision: 'approve' });
  // 原核定主管看得到：那天已核定、事假單之後才核准、沒登記 → att_digest_data 的 days 帶 leave_unreg（08:50 提醒列「假單已核准、核定還沒登記」）；鎖月 payLeaveMismatch_ 同一個比法會擋
  const dgU = x.m.sb.handleAttDigestData({ mgr_key: 'MK', from: '2026-11-15', to: '2026-11-21', since: '2026-11-21T00:00:00+08:00', until: '2026-11-21T23:00:00+08:00' });
  const rowU = (dgU.days || []).find((y) => y.date === D && y.emp_id === 'E01');
  check('A02-8u', '上層核准後：提醒資料那天帶 leave_unreg ["事假"]', rowU && JSON.stringify(rowU.leave_unreg), '["事假"]');
  check('A02-8', '先核定後，上層核准那張事假 → 回 already_approved_day＋「11/20 已經核定過，請重新核定一次，假別才會寫進薪資」', [dec.ok, dec.warn, dec.message], [true, 'already_approved_day', '11/20 已經核定過，請重新核定一次，假別才會寫進薪資']);
}

console.log('\n════ 六、紀錄：doc_flags 跟著重算、att_digest_data 帶出去 ════');
{
  const { m } = runCase('S1', {});
  const dg = m.sb.handleAttDigestData({ mgr_key: 'MK', from: '2026-11-15', to: '2026-11-21', since: '2026-11-21T00:00:00+08:00', until: '2026-11-21T23:00:00+08:00' });
  const row = (dg.days || []).find((x) => x.date === D && x.emp_id === 'E01');
  check('LOG-1', '提醒資料 days 那天帶 doc_flags ["ot_slot"]', [dg.ok, row && JSON.stringify(row.doc_flags)], [true, '["ot_slot"]']);
  // 單據補正（加班單改成 16:00–18:00，在核定時段內、班表外）後重新核定 → 最新一筆沒有 doc_flags → 提醒自然消失
  const rsh = m.self.getSheetByName('requests'), rh = rsh.getDataRange().getValues()[0].map(String);
  rsh.values[1][rh.indexOf('start')] = '16:00'; rsh.values[1][rh.indexOf('end')] = '18:00';
  const r2 = approve(m, CASES.S1[2], CASES.S1[3]);
  const dg2 = m.sb.handleAttDigestData({ mgr_key: 'MK', from: '2026-11-15', to: '2026-11-21', since: '2026-11-21T00:00:00+08:00', until: '2026-11-21T23:00:00+08:00' });
  const row2 = (dg2.days || []).find((x) => x.date === D && x.emp_id === 'E01');
  check('LOG-2', '單補正後重新核定：通過、回應沒有 doc_flags、提醒資料那天不再帶 doc_flags', [r2.ok, 'doc_flags' in r2, !!row2 && 'doc_flags' in row2], [true, false, false]);
  // 開關關：提醒資料跟基準相同（沒有 doc_flags 欄）
  const a = runCase('S2', { REQ_RELAX_DOC: 'off' }), b = runCase('S2', {}, { base: true });
  const q = { mgr_key: 'MK', from: '2026-11-15', to: '2026-11-21', since: '2026-11-21T00:00:00+08:00', until: '2026-11-21T23:00:00+08:00' };
  check('LOG-off', '開關關：att_digest_data 跟基準相同', JSON.stringify(strip(a.m.sb.handleAttDigestData(q))), JSON.stringify(strip(b.m.sb.handleAttDigestData(q))));
  // 壞掉的 doc_flags（手改試算表）→ 不帶
  check('LOG-bad', 'doc_flags 壞掉／不認得 → []', [m.sb.attDigestDocFlags_('{'), m.sb.attDigestDocFlags_('"x"'), m.sb.attDigestDocFlags_('["ot_slot","ot_slot","BAD-1",3]'), m.sb.attDigestDocFlags_('')], [[], [], ['ot_slot'], []].map((x) => x));
  // 每天重算（recheckPendingApprovalStatuses 等）改寫狀態時，doc_flags 要帶到新列
  const am = m.sb.appendApprovedRow_;
  const fake = { rows: [['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at']], getLastColumn() { return this.rows[0].length; },
    getRange(r, c) { const self = this; return { getValues: () => [self.rows[0].slice()], setValue: (v) => { self.rows[0][c - 1] = v; } }; }, appendRow(x) { this.rows.push(x); } };
  am(fake, [D, 'E01', '測試一', '08:00-18:00', 10, '', '主管', 'T'], [], '', '["ot_slot"]');
  check('LOG-col', '只有 doc_flags 時：欄位排在 diff_reason 後面（第 11 欄），dup_ignore 欄照舊建', [fake.rows[0].indexOf('doc_flags'), fake.rows[1][fake.rows[0].indexOf('doc_flags')]], [10, '["ot_slot"]']);
  const fake2 = { rows: [['date']], getLastColumn() { return 1; }, getRange() { return { getValues: () => [['date']], setValue: () => { throw new Error('不應寫表頭'); } }; }, appendRow(x) { this.rows.push(x); } };
  am(fake2, [D, 'E01', '測試一', '08:00-18:00', 10, '', '主管', 'T'], [], '', '');
  check('LOG-none', '沒有 doc_flags／原因／認定 → 跟以前一樣只 appendRow、不碰表頭', fake2.rows[1].length, 8);
  const src = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
  check('LOG-recheck', '兩條重算寫回（每天重算、手動重算）都帶 rec.doc_flags', (src.match(/String\(rec\.diff_reason \|\| ''\), String\(rec\.doc_flags \|\| ''\)\)/g) || []).length, 2);
}

console.log('\n════ 六之二、變異守門：正職滿 8 小時那幾句（reqFt8_ 的 ft8、兩家合計缺加班單、別家要開加班單）一句都不能被標成可放行 ════');
{
  const m = env([], [], {});
  const ms = (hm) => Date.parse(D + 'T' + hm + ':00+08:00');
  const PP = (a, b) => ({ startMs: ms(a), endMs: ms(b) }), SS = (a, b) => ({ inMs: ms(a), outMs: ms(b) });
  const run = (h, ps, ss, o) => m.sb.reqBindCheck_(m.sb.getSS(), 'E01', D, h, ps, ss, null, Object.assign({ sched_ft: true, sched_day: 'W', name: '測試一', rows: [] }, o));
  let r = run(4, [PP('09:00', '13:00')], [SS('09:00', '13:00')], { peer: { worked: false, pending: false, work: 0, leave: 0, ot: 0, names: [] } });
  check('MUT-ft8', '不滿 8：照擋 ft8、relaxed 沒有東西', [r && r.error, ((r || {}).probs || []).map((p) => p.rule).join(','), 'relaxed' in (r || {})], ['need_request', 'ft8', false]);
  r = run(4, [PP('17:00', '21:00')], [SS('17:00', '21:00')], { sched_support: true, peer: { worked: true, pending: false, work: 6, leave: 0, ot: 0, names: ['gf'], by: { gf: { work: 6, ot: 0, pending: false, fs: null } } } });
  check('MUT-xot', '兩家合計 10 小時、這家沒有加班單：照擋 ot_hours、relaxed 沒有東西', [r && r.error, ((r || {}).probs || []).some((p) => p.rule === 'ot_hours'), 'relaxed' in (r || {})], ['need_request', true, false]);
  r = run(6, [PP('09:00', '15:00')], [SS('09:00', '15:00')], { sched_support: false, peer: { worked: true, pending: false, work: 4, leave: 0, ot: 0, names: ['mztlzl'], by: { mztlzl: { work: 4, ot: 0, pending: false, fs: null } } } });
  check('MUT-peer', '原單位 6＋支援 4、被支援那家沒加班單：照擋 ot_peer、relaxed 沒有東西', [r && r.error, ((r || {}).probs || []).some((p) => p.rule === 'ot_peer'), 'relaxed' in (r || {})], ['need_request', true, false]);
  const src = fs.readFileSync(path.join(ROOT, 'apps-script', 'Requests.gs'), 'utf8');
  check('MUT-src', 'reqFt8_ 裡只有「加班單太多」那一句標 ot_excess（其他句都沒標）', (src.slice(src.indexOf('function reqFt8_('), src.indexOf('function reqFt8_(') + 9000).match(/reqRelTag_\(/g) || []).length, 1);
}

console.log('\n════ 七、邊界：同名、跨店太多、mini 引擎拿得到開關 ════');
{
  const ROS = [ME, { emp_id: 'E02', name: '測試一', key: 'K2', device_id: 'D2', active: 'TRUE' }];
  const c = CASES.S1, m = env(c[0], c[1], {}, { roster: ROS });
  const r = approve(m, c[2], c[3]);
  const dg = m.sb.handleAttDigestData({ mgr_key: 'MK', from: '2026-11-15', to: '2026-11-21', since: '2026-11-21T00:00:00+08:00', until: '2026-11-21T23:00:00+08:00' });
  check('EDGE-same-name', '同名兩位：doc_flags 只掛在核定的那個工號（E01），E02 沒有', [r.ok, (dg.days || []).filter((x) => x.doc_flags).map((x) => x.emp_id).join(',')], [true, 'E01']);
  // 跨店（兩家合計）太多：reqFt8_ 那句也標成可放行（不可列舉，JSON 看不到）
  const relSrc = fs.readFileSync(path.join(ROOT, 'apps-script', 'Requests.gs'), 'utf8');
  check('EDGE-cross', '兩家合計「加班單太多」那句標 ot_excess（reqRelTag_）', /小時太多，請作廢或改單[\s\S]{0,200}'ot_excess'\)\);/.test(relSrc), true);
  const p = m.sb.reqRelTag_({ rule: 'ot_hours', text: 't' }, 'ot_excess');
  check('EDGE-tag', '標記不可列舉：JSON 跟改之前一樣、讀得到 rel', [JSON.stringify(p), p.rel, m.sb.reqRelTag_({ rule: 'x', text: 't' }, 'ot_gap').rel], ['{"rule":"ot_hours","text":"t"}', 'ot_excess', undefined]);
  const rg = fs.readFileSync(path.join(ROOT, 'apps-script', 'RelayG.gs'), 'utf8');
  check('EDGE-relay', 'RelayG.gs RELAYG_PROPS_ 帶兩個開關（mini 核定引擎看同一個值）', /RELAYG_PROPS_ = \[[^\]]*'REQ_RELAX_DOC', 'REQ_PEND_UPPER'\]/.test(rg), true);
}
done();
