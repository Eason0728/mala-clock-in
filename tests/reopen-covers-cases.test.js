/**
 * 「核定已包含這張單」打卡端（Requests.gs reqDayCovers_）與營運系統舊案工具（mala-store-ops server/tools/late-slip-scan.js covers）同一口徑的交叉比對（2026-11-26 獨立審查第 1 項）。
 * 共用案例檔 fixtures/reopen-covers-cases-v2.json：兩個 repo 各放一份、必須逐字相同（下面釘 sha256）；這裡用打卡端真函式驗每一案的 expect，
 * mala-store-ops test/server/late-slip-scan.test.js 用同一份驗掃描工具。案例＝手寫 34 案＋固定種子亂數 400 案（沒有班表）＋亂數 300 案（帶班表日別、出差、跨店；expect 由打卡端算出後凍結）。
 * v2（2026-12-17）：加班單「核定已包含」改看班別（休息日／例假整天算加班）、出差日不比時段、正職跨店照分到這家的加班；案例多一欄 ctx（同 reqReopenCtx_ 的形狀，peer 只給測試）。
 * 重產：REOPEN_COVERS_GEN=1 node tests/reopen-covers-cases.test.js（會覆寫案例檔；之後要同步到 mala-store-ops 並改兩邊的 sha256）。
 */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const H = require('./helpers/gs-sandbox');
const { make, T, check, done } = H;
const FILE = path.join(__dirname, 'fixtures', 'reopen-covers-cases-v2.json');
const SHA = '8717129f5c38fd418ffb55e86fb08b56d3e0cf3aa021c45d4d81375314f0b98f';
const AH = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason', 'mirror_src'];
const D = '2026-11-20', EMP = 'E07', NAME = '示意甲';

/** 一案在打卡端判：'covered'／'reopen' */
function judge(c) {
  const m = make({ now: T('2026-11-28T10:00:00'), props: { REQ_BIND_FROM: 'off', REQ_REOPEN_ON: '1' }, self: { roster: [{ emp_id: EMP, name: NAME, key: 'K', active: 'true' }], events: [], approved: [], leave: [] } });
  const ap = m.self.sh.approved.values; ap[0] = AH.slice();
  ap.push([D, EMP, NAME, c.approved.periods, c.approved.approved_hours, '正常', '店長', D + 'T21:00:00+08:00', '', '', '']);
  const lv = m.self.sh.leave.values; lv[0] = ['日期', '姓名', '假別', '時數', 'mirror_src'];
  c.leaves.forEach((l) => lv.push([D, NAME, l.type, l.hours, l.mirror || '']));
  const sh = m.sb.reqSheet_(m.sb.getSS(), true), HD = m.run('REQ_HEADERS_');
  c.slips.forEach((q) => { const r = Object.assign({ created_at: '2026-11-27T09:00:00+08:00', emp_id: EMP, name: NAME, date: D }, q); sh.appendRow(HD.map((k) => (r[k] === undefined ? '' : r[k]))); });
  const r = m.sb.reqRows_(m.sb.getSS()).find((x) => String(x.id) === c.target);
  return m.sb.reqReopenJudge_(m.sb.getSS(), r, {}, c.ctx || null).act;
}
const S = (id, kind, x) => Object.assign({ id, kind, status: 'approved', leave_type: kind === 'trip' ? '出差' : '', start: '', end: '', hours: '' }, x || {});
const HAND = [
  { note: '出差 8＝登記 8', approved: { periods: '', approved_hours: 8 }, slips: [S('t', 'trip', { hours: 8, status: 'pending' })], target: 't', leaves: [{ type: '出差', hours: 8 }] },
  { note: '第二張出差 2：合計 4≠登記 2（審查重現）', approved: { periods: '12:00-18:00', approved_hours: 6 }, slips: [S('a', 'trip', { start: '09:00', end: '11:00', hours: 2 }), S('t', 'trip', { start: '14:00', end: '16:00', hours: 2, status: 'pending' })], target: 't', leaves: [{ type: '出差', hours: 2 }] },
  { note: '兩張出差合計 4＝登記 4', approved: { periods: '', approved_hours: 4 }, slips: [S('a', 'trip', { hours: 2 }), S('t', 'trip', { hours: 2, status: 'pending' })], target: 't', leaves: [{ type: '出差', hours: 4 }] },
  { note: '鏡像登記不算', approved: { periods: '', approved_hours: 2 }, slips: [S('t', 'trip', { hours: 2, status: 'pending' })], target: 't', leaves: [{ type: '出差', hours: 2, mirror: 'CF' }] },
  { note: '事假 4＝登記事假 4', approved: { periods: '09:00-13:00', approved_hours: 4 }, slips: [S('t', 'leave', { leave_type: '事假', hours: 4, status: 'pending' })], target: 't', leaves: [{ type: '事假', hours: 4 }] },
  { note: '事假時數空白（算 0）≠登記 4', approved: { periods: '09:00-13:00', approved_hours: 4 }, slips: [S('t', 'leave', { leave_type: '事假', status: 'pending' })], target: 't', leaves: [{ type: '事假', hours: 4 }] },
  { note: '加班 2＝應有 2、在時段內', approved: { periods: '12:00-22:00', approved_hours: 10 }, slips: [S('t', 'ot', { start: '20:00', end: '22:00', hours: 2, status: 'pending' })], target: 't', leaves: [] },
  { note: '兩張加班合計 2', approved: { periods: '12:00-22:00', approved_hours: 10 }, slips: [S('a', 'ot', { start: '20:00', end: '21:00', hours: 1 }), S('t', 'ot', { start: '21:00', end: '22:00', hours: 1, status: 'pending' })], target: 't', leaves: [] },
  { note: '加班合計 4 比應有 2 多', approved: { periods: '12:00-22:00', approved_hours: 10 }, slips: [S('a', 'ot', { start: '20:00', end: '22:00', hours: 2 }), S('t', 'ot', { start: '18:00', end: '20:00', hours: 2, status: 'pending' })], target: 't', leaves: [] },
  { note: '加班超出時段 16 分', approved: { periods: '12:00-22:00', approved_hours: 10 }, slips: [S('t', 'ot', { start: '20:00', end: '22:16', hours: 2.27, status: 'pending' })], target: 't', leaves: [] },
  { note: '核定 8 小時有加班單', approved: { periods: '10:00-18:00', approved_hours: 8 }, slips: [S('t', 'ot', { start: '17:00', end: '18:00', hours: 1, status: 'pending' })], target: 't', leaves: [] },
  { note: '跨夜加班在時段內', approved: { periods: '16:00-02:00', approved_hours: 10 }, slips: [S('t', 'ot', { start: '00:00', end: '02:00', hours: 2, status: 'pending' })], target: 't', leaves: [] },
  // ── v2（2026-12-17）班別、出差日、跨店。手算見各案 note ──
  { note: '休息日 H：核定 4.5 全是加班＝加班單 4.5', ctx: { sched_day: 'H' }, approved: { periods: '08:00-12:30', approved_hours: 4.5 }, slips: [S('t', 'ot', { start: '08:00', end: '12:30', hours: 4.5, status: 'pending' })], target: 't', leaves: [] },
  { note: '例假 R：核定 5 全是加班、加班單 3 不夠', ctx: { sched_day: 'R' }, approved: { periods: '10:00-15:00', approved_hours: 5 }, slips: [S('t', 'ot', { start: '10:00', end: '13:00', hours: 3, status: 'pending' })], target: 't', leaves: [] },
  { note: '休息日 H：兩張加班 4.25＋3.75＝核定 8', ctx: { sched_day: 'H' }, approved: { periods: '09:00-13:15,14:15-18:00', approved_hours: 8 }, slips: [S('a', 'ot', { start: '09:00', end: '13:15', hours: 4.25 }), S('t', 'ot', { start: '14:15', end: '18:00', hours: 3.75, status: 'pending' })], target: 't', leaves: [] },
  { note: '同上但工作日 W：核定 8 應有加班 0', ctx: { sched_day: 'W' }, approved: { periods: '09:00-13:15,14:15-18:00', approved_hours: 8 }, slips: [S('a', 'ot', { start: '09:00', end: '13:15', hours: 4.25 }), S('t', 'ot', { start: '14:15', end: '18:00', hours: 3.75, status: 'pending' })], target: 't', leaves: [] },
  { note: '國定假日（L）照一般日：核定 10、加班 2', ctx: { sched_day: 'L' }, approved: { periods: '12:00-22:00', approved_hours: 10 }, slips: [S('t', 'ot', { start: '20:00', end: '22:00', hours: 2, status: 'pending' })], target: 't', leaves: [] },
  { note: '國定假日（L）照一般日：加班單 10 比應有 2 多', ctx: { sched_day: 'L' }, approved: { periods: '12:00-22:00', approved_hours: 10 }, slips: [S('t', 'ot', { start: '12:00', end: '22:00', hours: 10, status: 'pending' })], target: 't', leaves: [] },
  { note: '班表查不到（空白）＝一般日：休息日那種整天加班單算太多', ctx: { sched_day: '' }, approved: { periods: '08:00-12:30', approved_hours: 4.5 }, slips: [S('t', 'ot', { start: '08:00', end: '12:30', hours: 4.5, status: 'pending' })], target: 't', leaves: [] },
  { note: '出差日沒有時段、休息日：登記出差 8、加班 5＋3', ctx: { sched_day: 'H' }, approved: { periods: '', approved_hours: 8 }, slips: [S('p', 'trip', { hours: 8 }), S('a', 'ot', { start: '09:00', end: '14:00', hours: 5 }), S('t', 'ot', { start: '14:00', end: '17:00', hours: 3, status: 'pending' })], target: 't', leaves: [{ type: '出差', hours: 8 }] },
  { note: '出差日沒有時段、工作日：核定 8 應有加班 0', ctx: { sched_day: 'W' }, approved: { periods: '', approved_hours: 8 }, slips: [S('p', 'trip', { hours: 8 }), S('t', 'ot', { start: '17:00', end: '18:00', hours: 1, status: 'pending' })], target: 't', leaves: [{ type: '出差', hours: 8 }] },
  { note: '出差 1 小時沒有時段、休息日：加班 1', ctx: { sched_day: 'H' }, approved: { periods: '', approved_hours: 1 }, slips: [S('p', 'trip', { hours: 1 }), S('t', 'ot', { start: '10:00', end: '11:00', hours: 1, status: 'pending' })], target: 't', leaves: [{ type: '出差', hours: 1 }] },
  { note: '沒有出差也沒有時段、休息日：時段讀不到＝不包含', ctx: { sched_day: 'H' }, approved: { periods: '', approved_hours: 4 }, slips: [S('t', 'ot', { start: '10:00', end: '14:00', hours: 4, status: 'pending' })], target: 't', leaves: [] },
  { note: '登記出差 6＋時段 4：加班單在時段外也不比時段', ctx: { sched_day: 'W' }, approved: { periods: '09:00-13:00', approved_hours: 10 }, slips: [S('p', 'trip', { hours: 6 }), S('t', 'ot', { start: '20:00', end: '22:00', hours: 2, status: 'pending' })], target: 't', leaves: [{ type: '出差', hours: 6 }] },
  { note: '出差登記是鏡像列（別家）：照樣比時段', ctx: { sched_day: 'W' }, approved: { periods: '09:00-13:00', approved_hours: 10 }, slips: [S('t', 'ot', { start: '20:00', end: '22:00', hours: 2, status: 'pending' })], target: 't', leaves: [{ type: '出差', hours: 6, mirror: 'HQ' }] },
  { note: '跨店支援帳號吸收：這家 3＋原單位 5.5＝8.5 → 這家 0.5', ctx: { sched_day: 'W', sched_ft: true, sched_support: true, sched_home: 'hq', peer: { worked: true, pending: false, failed: false, work: 5.5, leave: 0, ot: 0, names: ['hq'], by: { hq: { work: 5.5, ot: 0, pending: false, fs: 540 } } } }, approved: { periods: '10:00-13:00', approved_hours: 3 }, slips: [S('t', 'ot', { start: '12:30', end: '13:00', hours: 0.5, status: 'pending' })], target: 't', leaves: [] },
  { note: '同上但加班單 1 小時：比 0.5 多超過 15 分', ctx: { sched_day: 'W', sched_ft: true, sched_support: true, sched_home: 'hq', peer: { worked: true, pending: false, failed: false, work: 5.5, leave: 0, ot: 0, names: ['hq'], by: { hq: { work: 5.5, ot: 0, pending: false, fs: 540 } } } }, approved: { periods: '10:00-13:00', approved_hours: 3 }, slips: [S('t', 'ot', { start: '12:00', end: '13:00', hours: 1, status: 'pending' })], target: 't', leaves: [] },
  { note: '跨店原單位：這家 10＋支援店 1＝11 → 這家 2', ctx: { sched_day: 'W', sched_ft: true, sched_support: false, sched_home: '', peer: { worked: true, pending: false, failed: false, work: 1, leave: 0, ot: 1, names: ['mztjs'], by: { mztjs: { work: 1, ot: 1, pending: false, fs: 1200 } } } }, approved: { periods: '09:00-19:00', approved_hours: 10 }, slips: [S('t', 'ot', { start: '17:00', end: '19:00', hours: 2, status: 'pending' })], target: 't', leaves: [] },
  { note: '支援帳號、別家有卡還沒核定：正本不看這家加班時數＝拿不準', ctx: { sched_day: 'W', sched_ft: true, sched_support: true, sched_home: 'hq', peer: { worked: true, pending: true, failed: false, work: 0, leave: 0, ot: 0, names: ['hq'], by: { hq: { work: 0, ot: 0, pending: true, fs: null } } } }, approved: { periods: '10:00-20:00', approved_hours: 10 }, slips: [S('t', 'ot', { start: '18:00', end: '20:00', hours: 2, status: 'pending' })], target: 't', leaves: [] },
  { note: '正職跨店但這天休息日 H：照休息日整天算', ctx: { sched_day: 'H', sched_ft: true, sched_support: true, sched_home: 'hq', peer: { worked: true, pending: false, failed: false, work: 5.5, leave: 0, ot: 0, names: ['hq'], by: { hq: { work: 5.5, ot: 0, pending: false, fs: 540 } } } }, approved: { periods: '10:00-13:00', approved_hours: 3 }, slips: [S('t', 'ot', { start: '10:00', end: '13:00', hours: 3, status: 'pending' })], target: 't', leaves: [] },
  { note: '別家讀不到：照單店一般日', ctx: { sched_day: 'W', sched_ft: true, sched_support: true, sched_home: 'hq', peer: { worked: true, pending: false, failed: true, work: 0, leave: 0, ot: 0, names: [], by: {} } }, approved: { periods: '12:00-22:00', approved_hours: 10 }, slips: [S('t', 'ot', { start: '20:00', end: '22:00', hours: 2, status: 'pending' })], target: 't', leaves: [] },
  { note: '支援帳號、別家支援店較長吸收：這家應有 0', ctx: { sched_day: 'W', sched_ft: true, sched_support: true, sched_home: 'hq', peer: { worked: true, pending: false, failed: false, work: 10, leave: 0, ot: 4, names: ['hq', 'mztgf'], by: { hq: { work: 4, ot: 0, pending: false, fs: 480 }, mztgf: { work: 6, ot: 4, pending: false, fs: 600 } } } }, approved: { periods: '20:00-22:00', approved_hours: 2 }, slips: [S('t', 'ot', { start: '21:00', end: '22:00', hours: 1, status: 'pending' })], target: 't', leaves: [] },
  { note: '不是正職上班日（sched_ft 沒帶）：照單店', ctx: { sched_day: 'W', sched_support: true, sched_home: 'hq', peer: { worked: true, pending: false, failed: false, work: 5.5, leave: 0, ot: 0, names: ['hq'], by: { hq: { work: 5.5, ot: 0, pending: false, fs: 540 } } } }, approved: { periods: '10:00-13:00', approved_hours: 3 }, slips: [S('t', 'ot', { start: '12:30', end: '13:00', hours: 0.5, status: 'pending' })], target: 't', leaves: [] },
  { note: '休息日的請假單：班別不影響假別比對', ctx: { sched_day: 'H' }, approved: { periods: '09:00-13:00', approved_hours: 4 }, slips: [S('t', 'leave', { leave_type: '事假', hours: 4, status: 'pending' })], target: 't', leaves: [{ type: '事假', hours: 4 }] },
];
const HAND_EXPECT = [true, false, true, false, true, false, true, true, false, false, false, true,
  true, false, true, false, true, false, false, true, false, true, false, true, false, true, false, true, false, true, true, false, false, true];
function gen() {
  let seed = 20261126; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const out = [];
  for (let i = 0; i < 400; i++) {
    const per = pick([['12:00-22:00', 10], ['10:00-18:00', 8], ['09:00-13:00,14:00-20:00', 10], ['', 8], ['16:00-02:00', 10], ['12:00-21:00', 9]]);
    const slips = [], n = 1 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) {
      const kind = pick(['ot', 'trip', 'leave']), last = k === n - 1;
      const x = { status: last ? 'pending' : pick(['approved', 'approved', 'pending', 'rejected']) };
      if (kind === 'ot') Object.assign(x, pick([{ start: '20:00', end: '22:00', hours: 2 }, { start: '21:00', end: '22:00', hours: 1 }, { start: '20:00', end: '21:00', hours: 1 }, { start: '18:00', end: '20:00', hours: 2 }, { start: '00:00', end: '02:00', hours: 2 }, { start: '20:00', end: '22:15', hours: 2.25 }]));
      if (kind === 'trip') Object.assign(x, { hours: pick([2, 4, 8, '']) });
      if (kind === 'leave') Object.assign(x, { leave_type: pick(['事假', '特休假']), hours: pick([2, 4, '']) });
      slips.push(S('s' + k, kind, x));
    }
    const leaves = [], nl = Math.floor(rnd() * 3);
    for (let k = 0; k < nl; k++) leaves.push({ type: pick(['出差', '事假', '特休假']), hours: pick([2, 4, 8, '']), mirror: rnd() < 0.2 ? 'CF' : '' });
    out.push({ note: 'rand' + i, approved: { periods: per[0], approved_hours: per[1] }, slips, target: 's' + (n - 1), leaves });
  }
  return out;
}
/** v2 亂數：帶班表日別、出差登記、跨店摘要（加班單為主） */
function gen2() {
  let seed = 20261217; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const out = [];
  for (let i = 0; i < 300; i++) {
    const per = pick([['12:00-22:00', 10], ['10:00-18:00', 8], ['09:00-13:00,14:00-20:00', 10], ['', 8], ['', 4], ['08:00-12:30', 4.5], ['10:00-13:00', 3], ['16:00-02:00', 10]]);
    const ctx = { sched_day: pick(['', 'W', 'W', 'H', 'R', 'L']) };
    if (rnd() < 0.4) {
      Object.assign(ctx, { sched_ft: rnd() < 0.8, sched_support: pick([true, false, null]), sched_home: pick(['hq', '', 'gf']) });
      const w = pick([0, 2, 5.5, 6]), w2 = pick([0, 0, 3]);
      const by = {}; if (w) by.hq = { work: w, ot: pick([0, 1]), pending: false, fs: pick([480, 600, null]) }; if (w2) by.mztgf = { work: w2, ot: 0, pending: false, fs: 720 };
      ctx.peer = { worked: w + w2 > 0 || rnd() < 0.2, pending: rnd() < 0.15, failed: rnd() < 0.1, work: w + w2, leave: 0, ot: 0, names: Object.keys(by), by };
    }
    const slips = [];
    if (rnd() < 0.25) slips.push(S('p', 'trip', { hours: pick([1, 4, 8]) }));
    // 一半照核定時段配好的加班單（休息日剛好整天、一般日剛好超過 8 的部分、跨店 0.5），一半亂配
    const fit = { '12:00-22:00': [[{ start: '20:00', end: '22:00', hours: 2 }], [{ start: '12:00', end: '17:00', hours: 5 }, { start: '17:00', end: '22:00', hours: 5 }]], '10:00-18:00': [[{ start: '10:00', end: '18:00', hours: 8 }]],
      '09:00-13:00,14:00-20:00': [[{ start: '18:00', end: '20:00', hours: 2 }], [{ start: '09:00', end: '13:00', hours: 4 }, { start: '14:00', end: '20:00', hours: 6 }]], '': [[{ start: '09:00', end: '13:00', hours: 4 }], [{ start: '09:00', end: '17:00', hours: 8 }]],
      '08:00-12:30': [[{ start: '08:00', end: '12:30', hours: 4.5 }]], '10:00-13:00': [[{ start: '10:00', end: '13:00', hours: 3 }], [{ start: '12:30', end: '13:00', hours: 0.5 }]], '16:00-02:00': [[{ start: '00:00', end: '02:00', hours: 2 }]] };
    const set = rnd() < 0.5 ? pick(fit[per[0]]) : Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick([{ start: '20:00', end: '22:00', hours: 2 }, { start: '08:00', end: '12:30', hours: 4.5 }, { start: '10:00', end: '13:00', hours: 3 }, { start: '12:30', end: '13:00', hours: 0.5 }, { start: '12:00', end: '18:00', hours: 6 }, { start: '00:00', end: '02:00', hours: 2 }, { start: '14:00', end: '18:00', hours: 4 }]));
    const n = set.length;
    set.forEach((o, k) => slips.push(S('s' + k, 'ot', Object.assign({ status: k === n - 1 ? 'pending' : pick(['approved', 'approved', 'approved', 'pending']) }, o))));
    const leaves = [];
    if (slips[0].kind === 'trip' && rnd() < 0.8) leaves.push({ type: '出差', hours: pick([slips[0].hours, 2]), mirror: rnd() < 0.15 ? 'HQ' : '' });
    out.push({ note: 'ctx' + i, ctx, approved: { periods: per[0], approved_hours: per[1] }, slips, target: 's' + (n - 1), leaves });
  }
  return out;
}

if (process.env.REOPEN_COVERS_GEN === '1') {
  const cases = HAND.concat(gen(), gen2()).map((c) => Object.assign({}, c, { expect: judge(c) === 'covered' }));
  fs.writeFileSync(FILE, JSON.stringify({ version: 2, date: D, emp_id: EMP, name: NAME, cases }, null, 1) + '\n');
  console.log('寫好 ' + cases.length + ' 案；sha256＝' + crypto.createHash('sha256').update(fs.readFileSync(FILE)).digest('hex'));
  process.exit(0);
}
const raw = fs.readFileSync(FILE);
check('cv-sha', '案例檔跟 mala-store-ops 那份逐字相同（sha256 釘住）', crypto.createHash('sha256').update(raw).digest('hex'), SHA);
const F = JSON.parse(raw);
const bad = F.cases.filter((c) => (judge(c) === 'covered') !== c.expect).map((c) => c.note);
check('cv-all', '打卡端 reqDayCovers_ 對 ' + F.cases.length + ' 案的結論全部等於案例檔', bad.slice(0, 5), []);
const hand = F.cases.slice(0, HAND.length).map((c) => c.expect);
check('cv-hand', '手寫 ' + HAND.length + ' 案的手算結論（v2 加的 22 案：班別、出差日、跨店）', hand, HAND_EXPECT);
check('cv-ctx', '帶班表的亂數案例兩種結論都有', [F.cases.some((c) => c.ctx && /^ctx/.test(c.note) && c.expect), F.cases.some((c) => c.ctx && /^ctx/.test(c.note) && !c.expect)], [true, true]);
check('cv-mix', '亂數案例有涵蓋兩種結論', [F.cases.some((c) => c.expect), F.cases.some((c) => !c.expect)], [true, true]);
done();
