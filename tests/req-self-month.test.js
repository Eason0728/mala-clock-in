/* 2026-12-15 Eason：同仁「自己」補申請請假（含補休、特休）與出差，日期只要在今天所在月份（台北）就可以，
 * 或在原本 4 天內（兩者取寬）。加班單、忘打卡單不變；主管代開門檻、曠職自補期限（kzSelfUntil_）、鎖月都不變。
 * 「今天」一律用可注入的假時鐘（make({now})／直接傳 today），測試不隨執行日期壞掉。名字一律假名。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { make, T, check, done } = require('./helpers/gs-sandbox');
const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: 'U1' };
const res = (r) => (r.ok ? 'ok' : r.error);
const world = (now) => make({ now: T(now), self: { roster: [ME], events: [] } });
function submit(m, body) { m.advance(1000); return m.sb.handleReqSubmit_(Object.assign({ id_token: 'TOK_U1' }, body)); }
const L = (date, o) => Object.assign({ kind: 'leave', date, leave_type: '事假', hours: 4, reason: '家裡有事' }, o || {});
const TR = (date) => ({ kind: 'trip', date, hours: 8, place: '總部', why: '開會' });
const OT = (date) => ({ kind: 'ot', date, start: '18:00', end: '19:00', reason: '盤點' });
const MSG_L = '只能自己補申請當月份（或 4 天內）的請假，更早的請店長代開';
const MSG_T = '只能自己補申請當月份（或 4 天內）的出差，更早的請店長代開';

/* 改前的原文（origin/main 8949706 的 reqPastLimit_，連同它用到的常數與 reqDayDiff_）：拿來逐一比對回傳值沒變 */
const srcNow = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Requests.gs'), 'utf8');
const OLD_SRC = `
var REQ_LEAVE_PAST_DAYS = 4;
var REQ_MISS_DAYS = 4;
var REQ_PAST_OPEN_FROM_ = '2026-11-01';
var REQ_PAST_OPEN_TO_ = '2026-11-28';
function reqDayDiff_(a, b) {
  return Math.round((Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10)) - Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10))) / 86400000);
}
function reqPastLimit_(date, today, base) {
  var b = base == null ? REQ_LEAVE_PAST_DAYS : base;
  if (today <= REQ_PAST_OPEN_TO_ && date >= REQ_PAST_OPEN_FROM_) return Math.max(b, reqDayDiff_(today, REQ_PAST_OPEN_FROM_));
  return b;
}`;
function grab(name) {
  const i = srcNow.indexOf('function ' + name + '('); if (i < 0) throw new Error('找不到 ' + name);
  let d = 0, j = srcNow.indexOf('{', i);
  for (; j < srcNow.length; j++) { if (srcNow[j] === '{') d++; else if (srcNow[j] === '}' && --d === 0) { j++; break; } }
  return srcNow.slice(i, j);
}
const oldSb = {}; vm.createContext(oldSb); vm.runInContext(OLD_SRC, oldSb);
const newSb = {}; vm.createContext(newSb);
vm.runInContext(['REQ_LEAVE_PAST_DAYS', 'REQ_MISS_DAYS', 'REQ_PAST_OPEN_FROM_', 'REQ_PAST_OPEN_TO_'].map((k) => srcNow.match(new RegExp('var ' + k + ' = [^;]+;'))[0]).join('\n') + '\n' + ['reqDayDiff_', 'reqPastLimit_'].map(grab).join('\n'), newSb);

console.log('\n════ reqPastLimit_ 與改前原文逐一相同（曠職期限靠它，不准變） ════');
{
  const todays = ['2026-10-31', '2026-11-01', '2026-11-14', '2026-11-28', '2026-11-29', '2026-12-02', '2026-12-10', '2026-12-15', '2026-12-31', '2027-01-02', '2027-01-10', '2027-02-28'];
  const dates = ['2026-10-20', '2026-10-31', '2026-11-01', '2026-11-15', '2026-11-28', '2026-12-01', '2026-12-14', '2026-12-31', '2027-01-01', '2027-01-09'];
  let n = 0, bad = [];
  todays.forEach((t) => dates.forEach((d) => [undefined, null, 4, 7].forEach((b) => {
    n++;
    const a = oldSb.reqPastLimit_(d, t, b), c = newSb.reqPastLimit_(d, t, b);
    if (a !== c) bad.push([d, t, b, a, c]);
  })));
  check('LIM-01', '12 個今天 × 10 個日期 × 4 種 base ＝ ' + n + ' 組，回傳值與改前相同', bad, []);
  check('LIM-02', 'REQ_LEAVE_PAST_DAYS 仍是 4、REQ_MISS_DAYS 仍是 4', [vm.runInContext('REQ_LEAVE_PAST_DAYS', newSb), vm.runInContext('REQ_MISS_DAYS', newSb)], [4, 4]);
  check('LIM-03', 'reqPastLimit_ 函式本文與改前原文逐字相同', grab('reqPastLimit_').replace(/\s+/g, ' '), OLD_SRC.slice(OLD_SRC.indexOf('function reqPastLimit_')).replace(/\s+/g, ' ').trim());
}

console.log('\n════ reqSelfPastLimit_：請假、出差當月；加班、忘打卡等於 reqPastLimit_ ════');
{
  const sb = world('2026-12-15T10:00:00').sb;
  const f = (t, d, today) => sb.reqSelfPastLimit_(t, d, today);
  check('SL-01', '12/15 請假：12/1 → 14；12/14 → 14（與 4 天取大）', [f('leave', '2026-12-01', '2026-12-15'), f('leave', '2026-12-14', '2026-12-15')], [14, 14]);
  check('SL-02', '12/15 請假：11/30（上月）→ 4（照 reqPastLimit_）', f('leave', '2026-11-30', '2026-12-15'), 4);
  check('SL-03', '加班、忘打卡、其他單種 → 跟 reqPastLimit_ 一樣', ['ot', 'miss', 'x', undefined].map((t) => f(t, '2026-12-01', '2026-12-15')), [4, 4, 4, 4]);
  check('SL-04', '1/2 請假：12/30 → 4、1/1 → 1 以上；1/10 補 12/20 → 4', [f('leave', '2026-12-30', '2027-01-02'), f('trip', '2027-01-01', '2027-01-02'), f('leave', '2026-12-20', '2027-01-10')], [4, 4, 4]);
  check('SL-05', '月底 12/31 出差補 12/1 → 30', f('trip', '2026-12-01', '2026-12-31'), 30);
  check('SL-06', '2 月底 2/28 補 2/1 → 27', f('leave', '2027-02-01', '2027-02-28'), 27);
}

/* 今天 → [當月 1 號, 上月最後一天, 上月 20 號, 4 天前, 5 天前（同月）] 各情境 */
console.log('\n════ 請假、出差：自己送單（真的跑 handleReqSubmit_） ════');
const KINDS = [['請假', (d) => L(d), MSG_L], ['出差', TR, MSG_T]];
KINDS.forEach(([name, mk, msg]) => {
  const run = (now, date) => { const m = world(now); return submit(m, mk(date)); };
  // 月中 15 號
  check('S-' + name + '-01', '今天 12/15：補 12/1 → 可送', res(run('2026-12-15T10:00:00', '2026-12-01')), 'ok');
  check('S-' + name + '-02', '今天 12/15：補 12/14、12/7 → 可送', [res(run('2026-12-15T10:00:00', '2026-12-14')), res(run('2026-12-15T10:00:00', '2026-12-07'))], ['ok', 'ok']);
  const e1 = run('2026-12-15T10:00:00', '2026-11-30');
  check('S-' + name + '-03', '今天 12/15：補上月最後一天 11/30（15 天前）→ too_old，訊息正確', [e1.error, e1.message], ['too_old', msg]);
  const e2 = run('2026-12-15T10:00:00', '2026-11-20');
  check('S-' + name + '-04', '今天 12/15：補上月 20 號 → too_old，訊息正確', [e2.error, e2.message], ['too_old', msg]);
  // 月初 2 號
  check('S-' + name + '-05', '今天 12/2：補 12/1 → 可送；補 11/30（2 天前）→ 可送（4 天內）；補 11/28（4 天前）→ 可送', [res(run('2026-12-02T10:00:00', '2026-12-01')), res(run('2026-12-02T10:00:00', '2026-11-30')), res(run('2026-12-02T10:00:00', '2026-11-28'))], ['ok', 'ok', 'ok']);
  check('S-' + name + '-06', '今天 12/2：補 11/27（5 天前、上月）→ too_old', res(run('2026-12-02T10:00:00', '2026-11-27')), 'too_old');
  // 月初 10 號
  check('S-' + name + '-07', '今天 12/10：補 12/1（9 天前）→ 可送；補 12/6（4 天前）→ 可送', [res(run('2026-12-10T10:00:00', '2026-12-01')), res(run('2026-12-10T10:00:00', '2026-12-06'))], ['ok', 'ok']);
  check('S-' + name + '-08', '今天 12/10：補 11/30（上月、10 天前）→ too_old', res(run('2026-12-10T10:00:00', '2026-11-30')), 'too_old');
  // 月底
  check('S-' + name + '-09', '今天 12/31：補 12/1（30 天前）→ 可送；補 11/30 → too_old', [res(run('2026-12-31T10:00:00', '2026-12-01')), res(run('2026-12-31T10:00:00', '2026-11-30'))], ['ok', 'too_old']);
  // 跨年 1/2
  check('S-' + name + '-10', '今天 1/2：補 12/30（3 天前）、12/29（4 天前）→ 可送；補 12/28（5 天前）→ too_old', [res(run('2027-01-02T10:00:00', '2026-12-30')), res(run('2027-01-02T10:00:00', '2026-12-29')), res(run('2027-01-02T10:00:00', '2026-12-28'))], ['ok', 'ok', 'too_old']);
  check('S-' + name + '-11', '今天 1/2：補 1/1 → 可送', res(run('2027-01-02T10:00:00', '2027-01-01')), 'ok');
  // 今天 1/10 補 12/20 被擋
  const e3 = run('2027-01-10T10:00:00', '2026-12-20');
  check('S-' + name + '-12', '今天 1/10：補 12/20 → too_old，訊息正確', [e3.error, e3.message], ['too_old', msg]);
  check('S-' + name + '-13', '今天 1/10：補 1/1 → 可送', res(run('2027-01-10T10:00:00', '2027-01-01')), 'ok');
  // 鎖月：當月日期仍被 pay_locked 擋
  const m = world('2026-12-15T10:00:00');
  m.sb.payLockedBlock_ = () => ({ ok: false, error: 'pay_locked', message: '這個月薪資已經結算鎖定' });
  const pl = submit(m, mk('2026-12-07'));
  check('S-' + name + '-14', '今天 12/15：補 12/7，但該月薪資已鎖 → pay_locked', [res(pl), pl.message], ['pay_locked', '這個月薪資已經結算鎖定']);
  // 未來 90 天上限不變
  check('S-' + name + '-15', '未來日期：90 天後可、91 天後 bad_date', [res(run('2026-12-15T10:00:00', '2027-03-15')), run('2026-12-15T10:00:00', '2027-03-16').error], ['ok', 'bad_date']);
});

console.log('\n════ 補休、特休也是請假：同樣放寬 ════');
{
  const run = (type, date) => { const m = world('2026-12-15T10:00:00'); return submit(m, L(date, { leave_type: type, hours: 4 })); };
  check('C-01', '補休：12/7 → 不是 too_old（可能被補休餘額擋，但不能是日期規則）', run('補休', '2026-12-07').error !== 'too_old', true);
  check('C-02', '特休假：12/7 → 不是 too_old、也不是 bad_leave_type（假別名稱要對）', [run('特休假', '2026-12-07').error !== 'too_old', run('特休假', '2026-12-07').error !== 'bad_leave_type'], [true, true]);
  check('C-03', '補休、特休：11/20 → too_old', [run('補休', '2026-11-20').error, run('特休假', '2026-11-20').error], ['too_old', 'too_old']);
}

console.log('\n════ 加班、忘打卡不變 ════');
{
  const m = world('2026-12-15T10:00:00');
  const o5 = submit(m, OT('2026-12-10'));
  check('N-01', '加班：12/15 補 12/10（5 天前）仍 too_old，訊息照舊', [o5.error, o5.message], ['too_old', '超過 4 天不能自己申請加班，請店長代開']);
  check('N-02', '加班：12/15 補 12/11（4 天前）→ 不是 too_old', submit(world('2026-12-15T10:00:00'), OT('2026-12-11')).error !== 'too_old', true);
  const m2 = world('2026-12-15T10:00:00');
  const ms = submit(m2, { kind: 'miss', date: '2026-12-01', miss_type: 'out', end: '18:00', reason: '忘記按' });
  check('N-03', '忘打卡：12/15 補 12/1 仍 too_old，訊息照舊', [ms.error, ms.message], ['too_old', '超過 4 天不能自己申請，請店長代開']);
  const m3 = world('2027-01-02T10:00:00');
  check('N-04', '加班：1/2 補 12/29（4 天前）不是 too_old；12/28 too_old', [submit(m3, OT('2026-12-29')).error !== 'too_old', submit(world('2027-01-02T10:00:00'), OT('2026-12-28')).error], [true, 'too_old']);
}

console.log('\n════ 主管代開門檻不變（用 reqPastLimit_） ════');
{
  const PX = (now, date, o) => { const m = world(now); return m.sb.handleMgrReqProxy_(Object.assign({ mgr_key: 'AK', acting_name: '店長甲', emp_id: 'E01', kind: 'leave', date, leave_type: '事假', hours: 4, reason: '補單' }, o || {})); };
  ['leave', 'trip'].forEach((k) => {
    const body = k === 'trip' ? { kind: 'trip', place: '總部', why: '開會', leave_type: undefined } : {};
    check('P-' + k + '-01', '今天 12/15：代開 12/12（3 天前）→ not_old（照舊擋）', res(PX('2026-12-15T10:00:00', '2026-12-12', body)), 'not_old');
    check('P-' + k + '-02', '今天 12/15：代開 12/11（4 天前）→ not_old', res(PX('2026-12-15T10:00:00', '2026-12-11', body)), 'not_old');
    check('P-' + k + '-03', '今天 12/15：代開 12/10（5 天前）→ 不是 not_old（可代開）', res(PX('2026-12-15T10:00:00', '2026-12-10', body)) !== 'not_old', true);
    check('P-' + k + '-04', '今天 12/15：代開 12/1（當月 14 天前）→ 不是 not_old', res(PX('2026-12-15T10:00:00', '2026-12-01', body)) !== 'not_old', true);
  });
  const r = PX('2026-12-15T10:00:00', '2026-12-12');
  check('P-msg', '代開被擋的訊息（請假）講清楚新規則', r.message, '這張請假請同仁自己在 LINE「加班請假」申請（請假、出差：當月 1 日以後或 4 天內；加班、忘打卡：4 天內）；超過 4 天或同仁沒綁 LINE 才能由主管代開');
  const r2 = PX('2026-12-15T10:00:00', '2026-12-12', { kind: 'ot', start: '18:00', end: '19:00', reason: '盤點' });
  check('P-msg-ot', '代開被擋的訊息（加班）照舊', r2.message, '4 天內請同仁自己在 LINE「加班請假」申請；超過 4 天或同仁沒綁 LINE 才能由主管代開');
}

console.log('\n════ 曠職自補期限 kzSelfUntil_ 的結果不變 ════');
{
  const sb = world('2026-12-15T10:00:00').sb;
  const cases = [['2026-12-14', '2026-12-15'], ['2026-12-01', '2026-12-15'], ['2026-11-30', '2026-12-15'], ['2026-12-29', '2027-01-02'], ['2026-11-15', '2026-11-20'], ['2026-12-10', '2026-12-31']];
  // 預期值＝用改前的 reqPastLimit_ 算：max(4 天、忘打卡 4 天) → 日期＋4 天（T01 期間放寬）
  const addDays = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 86400000).toISOString().slice(0, 10);
  const want = cases.map(([d, t]) => addDays(d, Math.max(oldSb.reqPastLimit_(d, t), oldSb.reqPastLimit_(d, t, 4))));
  check('KZ-01', 'kzSelfUntil_ 每組都等於「改前 reqPastLimit_ 算的日期」（當月 1 日以後的日子沒有被放寬）', cases.map(([d, t]) => sb.kzSelfUntil_(d, t)), want);
}

done();
