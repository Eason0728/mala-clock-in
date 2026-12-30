/* 緊接忘打卡單：某晚讀不到申請表之後的補算（Code.gs missAdjRedo_，dailyMonthlyRebuild 在每天重算之後叫）。
 * 讀不到那晚：把受影響的人日記到指令碼屬性 MISS_ADJ_REDO；讀得到的那晚各算一次，套得到整段單才補寫一列。approved 不加欄。
 * 名字、工號一律假的。 */
'use strict';
const { make, T, check, done } = require('./helpers/gs-sandbox');
const D = '2026-12-10', ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE' };
const P = (s) => s.split(',').map((x) => ({ start: x.split('-')[0], end: x.split('-')[1] }));
const KEY = D + '|E01', NEW = '第一段下班無打卡', OLD = '早退60分';
console.log = ((o) => (...a) => (/^(每天重算|緊接)/.test(String(a[0])) ? undefined : o(...a)))(console.log);
/** E01：10:00–17:00、整段單 17:00–18:00、核定 10:00–18:00；people 可再加沒有單的人（打卡相同） */
function env(opt) {
  opt = opt || {};
  const people = ['E01'].concat(opt.others || []);
  const m = make({ now: T('2026-12-11T12:00:00'), payroll: true, props: opt.props || {}, self: { roster: people.map((e) => Object.assign({}, ME, { emp_id: e })), events: [].concat(...people.map((e) => [[D + 'T10:00:00', e, 'in'], [D + 'T17:00:00', e, 'out']])) } });
  const sh = m.sb.reqSheet_(m.self, true), row = { id: 'q', emp_id: 'E01', date: D, kind: 'miss', miss_type: 'both', start: '17:00', end: '18:00', status: 'approved', decided_at: D + 'T21:30:00+08:00' };
  if (!opt.noSlip) sh.appendRow(m.sb.reqHeads_(sh).map((h) => (row[h] === undefined ? '' : row[h])));
  m.sb.__rows = (n) => { const s = m.self.getSheetByName(n); return s ? m.sb.readSheetAsObjects(s).rows : []; }; m.run('payClockRead = function (s, n) { return __rows(n); };');
  people.forEach((e) => m.sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '主管乙（DZY002）', sched_day: 'W', sched_spans: P('10:00-18:00'), date: D, emp_id: e, periods: P('10:00-18:00'), diff_reason: '忘打卡單補' }));
  // 沒有單的人主管當下核不出（核定比打卡多），直接放一列「核定當下的早退」
  people.filter((e) => !m.approved().some((r) => r[1] === e)).forEach((e) => m.self.getSheetByName('approved').appendRow([D, e, '測試', '10:00-18:00', 8, opt.otherSt || '該段無打卡', 'M', D + 'T21:40:00+08:00']));
  m.sb.__keep = m.run('reqRows_');
  return m;
}
const broken = (m) => m.run('reqRows_ = function () { throw new Error("讀不到"); };');
const fixed = (m) => m.run('reqRows_ = __keep;');
/** 跑一晚（真的進入點 dailyMonthlyRebuild） */
const night = (m, day) => { m.setNow((day.length > 2 ? day : '2026-12-' + day) + 'T05:00:00'); m.sb.dailyMonthlyRebuild(); };
const of = (m, e) => m.approved().filter((r) => r[1] === (e || 'E01'));
const st = (m, e) => { const r = of(m, e); return [r.length, r[r.length - 1][5]]; };
const list = (m) => m.props.MISS_ADJ_REDO;
const pay = (m) => { const c = m.sb.payCollect('2026-12', 1, 'MZTMC', []).E01; return [c.late_min, c.early_min, c.forget_day]; };

{
  const m = env();
  check('M1-0', '核定：第一段下班無打卡', st(m), [1, NEW]);
  // 這一列有「第一段下班無打卡」，每天重算會挑到
  broken(m); night(m, '12');
  check('M1-1', '讀不到那晚：寫回早退、記進清單', [st(m), list(m), pay(m)], [[2, OLD], JSON.stringify([KEY]), [0, 60, 0]]);
  fixed(m); night(m, '13');
  check('M1-2', '隔晚讀得到：補寫一列回到不算早退、忘刷 1 天，清單清空', [st(m), list(m), pay(m)], [[3, NEW], '[]', [0, 0, 1]]);
  night(m, '14');
  check('M1-3', '再隔一晚：不再寫', [st(m), list(m)], [[3, NEW], '[]']);
  check('M1-4', '補算列的寫法同每天重算（主管名帶系統重算、時段時數照舊、10 欄）', [of(m)[2].slice(3, 5), /（系統重算）$/.test(of(m)[2][6]), m.self.getSheetByName('approved').values[0].length], [['10:00-18:00', 8], true, 10]);
}
{
  const m = env(); const keep = m.self.sh.requests; delete m.self.sh.requests; night(m, '12');
  const a = [st(m), list(m)]; m.self.sh.requests = keep; night(m, '13');
  check('M1-5', '申請分頁不見那晚也記；分頁回來補回', [a, st(m), list(m)], [[[2, OLD], JSON.stringify([KEY])], [3, NEW], '[]']);
}
{
  const m = env({ others: ['E02'] }); broken(m); night(m, '12');
  const a = [st(m, 'E02'), JSON.parse(list(m)).sort()]; fixed(m); night(m, '13');
  check('M1-6', '沒有整段單的人：讀不到那晚照主線早退（也會進清單），補算那晚不多寫列', [a, st(m, 'E02'), st(m), list(m)], [[[2, OLD], [KEY, D + '|E02']], [2, OLD], [3, NEW], '[]']);
}
{
  const m = env(); broken(m); night(m, '12'); night(m, '13');
  const a = [st(m), list(m)];
  check('M1-7', '連兩晚讀不到：清單保留、不重複、不多寫列', a, [[2, OLD], JSON.stringify([KEY])]);
  fixed(m); night(m, '14');
  check('M1-8', '第三晚讀得到：補回', [st(m), list(m)], [[3, NEW], '[]']);
}
{
  const m = env(); broken(m); night(m, '12'); fixed(m);
  const sh = m.self.insertSheet('payroll_run'); sh.appendRow(['ym', 'emp_id', 'status', 'store']); sh.appendRow(['2026-12', 'E01', 'final', '']);
  night(m, '13');
  check('M1-9', '那個月已鎖：不補、從清單拿掉', [m.sb.payLockedFor_(D, m.self), st(m), list(m)], [true, [2, OLD], '[]']);
}
{
  const m = env(); broken(m); night(m, '12'); fixed(m); night(m, '2027-01-19');
  const a = [st(m), list(m)];
  const n = env(); broken(n); night(n, '12'); fixed(n); night(n, '2027-01-20');
  check('M1-10', '回看 40 天：第 40 天還補、第 41 天丟棄', [a, st(n), list(n)], [[[3, NEW], '[]'], [2, OLD], '[]']);
}
{
  const m = env(); let writes = 0, reads = 0;
  const g = m.sb.PropertiesService.getScriptProperties;
  m.sb.PropertiesService.getScriptProperties = () => { const p = g(); return Object.assign({}, p, { setProperty: (k, v) => { if (k === 'MISS_ADJ_REDO') writes++; p.setProperty(k, v); } }); };
  m.sb.__r = () => { reads++; }; m.sb.__mk = m.run('missAdjRows_'); m.run('missAdjRows_ = function (a, b) { __r(); return __mk(a, b); };');
  const n0 = m.sb.missAdjRedo_();
  check('M1-11', '平常（沒失敗）：不寫屬性、不讀申請表（清單屬性本身每晚要讀一次才知道有沒有待補）', [n0, writes, reads, list(m)], [0, 0, 0, undefined]);
  night(m, '12');
  check('M1-12', '讀得到的一般晚上：屬性沒被建立', [writes, list(m)], [0, undefined]);
}
{
  const full = Array.from({ length: 300 }, (_, i) => '2026-12-01|X' + i);
  const m = env({ props: { MISS_ADJ_REDO: JSON.stringify(full) } }); broken(m); night(m, '12');
  const a = JSON.parse(list(m));
  check('M1-13', '（已知限制）清單已滿 300 又讀不到：舊的 300 筆保留、這筆記不進去；長度低於屬性 9KB 上限', [a.length, a.indexOf(KEY), JSON.stringify(a).length < 9000], [300, -1, true]);
  fixed(m); night(m, '13');
  check('M1-14', '（已知限制）讀得到那晚清單清空；沒記到的那筆不會補', [list(m), st(m)], ['[]', [2, OLD]]);
}
{
  const m = env({ props: { MISS_ADJ_REDO: '壞掉的內容' } }); broken(m); night(m, '12');
  check('M1-15', '屬性內容壞掉：當成空清單，不擋重算', [st(m), list(m)], [[2, OLD], JSON.stringify([KEY])]);
  let rebuilt = 0; m.sb.__rb = () => { rebuilt++; }; m.run('var __rm = rebuildMonth; rebuildMonth = function (ym) { __rb(); return __rm(ym); }; missAdjRedo_ = function () { throw new Error("壞"); };');
  night(m, '13');
  check('M1-16', '補算本身出錯：月彙總照常重建', rebuilt > 0, true);
}
{
  // 那天另有無打卡標記：讀得到那晚每天重算自己就改回來了，同一晚的補算不可以再寫一次
  const N5 = '第二段下班無打卡、第一段下班無打卡、第二段上班無打卡', m = env();
  m.self.getSheetByName('approved').appendRow([D, 'E01', '測試一', '10:00-13:00,14:00-18:00', 8, N5, 'M', '2026-12-11T13:00:00+08:00']);      // 要比上面核定那列新，才是「最新一列」
  broken(m); night(m, '12'); const bad = st(m); fixed(m); night(m, '13');
  check('M1-17', '每天重算已經改回來的列：同一晚補算不重複寫', [bad, st(m), list(m)], [[3, '早退60分、第一段下班無打卡、第二段上班無打卡'], [4, N5], '[]']);
}
/* 失敗那次執行結束後，全域變數就沒了（GAS 每次執行都是新的）：記在記憶體、沒寫進屬性的等於掉了 */
const newRun = (m) => m.run('MISS_ADJ_REDO_BUF_.length = 0');
{
  const m = env({ others: ['E02'], otherSt: '第一段下班無打卡' }); broken(m);
  m.sb.__ap = m.run('appendApprovedRow_'); m.sb.__n = 0; m.run('appendApprovedRow_ = function () { if (++__n === 2) throw new Error("寫入失敗"); return __ap.apply(null, arguments); };');
  let threw = false; try { night(m, '12'); } catch (e) { threw = /寫入失敗/.test(e.message); }
  m.run('appendApprovedRow_ = __ap;'); newRun(m);
  const a = [threw, st(m), JSON.parse(list(m) || '[]').sort()];
  fixed(m); night(m, '13');
  check('M1-18', '重算中途丟例外：例外照樣往外丟、清單有記到，隔晚恢復', [a, st(m), list(m)], [[true, [2, OLD], [KEY, D + '|E02']], [3, NEW], '[]']);
}
{
  const m = env(); broken(m); const r = m.sb.handleRecheckApprovals({ admin_key: 'ADM' }); newRun(m);
  const a = [r.ok, r.fixed, st(m), list(m)];
  fixed(m); night(m, '13');
  check('M1-19', '手動 recheck_approvals 讀失敗也記，隔晚恢復', [a, st(m), list(m)], [[true, 1, [2, OLD], JSON.stringify([KEY])], [3, NEW], '[]']);
}
{
  const full = Array.from({ length: 300 }, (_, i) => '2026-12-01|X' + i), logs = [];
  const m = env({ props: { MISS_ADJ_REDO: JSON.stringify(full) } }); m.sb.console = { log: (s) => logs.push(String(s)), warn() {}, error() {} }; broken(m); night(m, '12');
  const n = env(); const quiet = []; n.sb.console = { log: (s) => quiet.push(String(s)), warn() {}, error() {} }; broken(n); night(n, '12');
  const hit = (a) => a.filter((s) => /補算清單已滿/.test(s));
  check('M1-20', '清單滿 300 有丟棄：印一行 log（沒滿不印）', [hit(logs), hit(quiet)], [['緊接忘打卡單：補算清單已滿 300 筆，1 筆沒記到（要主管重新核定）'], []]);
}
/* ── 補算自己中途出錯、與手動重算重疊（2026-12-31）：清單「做完一筆才拿掉一筆」，寫清單前重讀屬性 ── */
{
  // 清單有舊項＋這晚每天重算讀不到（第 1 次讀）＋補算讀得到但準備資料時丟例外
  const m = env({ props: { MISS_ADJ_REDO: JSON.stringify(['2026-12-09|E09']) } }); let rebuilt = 0;
  m.sb.__n = 0; m.run('reqRows_ = function (ss) { if (++__n === 1) throw new Error("第一次讀不到"); return __keep(ss); };');
  m.sb.__ds = m.run('dupIgnoreSet_'); m.sb.__k = 0; m.sb.__seen = '';
  m.run('dupIgnoreSet_ = function (x) { if (++__k === 2) { __seen = PropertiesService.getScriptProperties().getProperty("MISS_ADJ_REDO"); throw new Error("補算中途出錯"); } return __ds(x); };');
  m.sb.__rb = () => { rebuilt++; }; m.run('var __rm = rebuildMonth; rebuildMonth = function (ym) { __rb(); return __rm(ym); };');
  night(m, '12'); newRun(m);
  const a = [st(m), JSON.parse(m.sb.__seen || '[]'), JSON.parse(list(m)), rebuilt > 0];
  m.run('dupIgnoreSet_ = __ds;'); fixed(m); night(m, '13');
  check('M1-21', '補算中途丟例外：這晚新記的人日在出錯前就已寫進清單、舊項保留、月彙總照常；隔晚恢復', [a, st(m), list(m)],
    [[[2, OLD], ['2026-12-09|E09', KEY], ['2026-12-09|E09', KEY], true], [3, NEW], '[]']);
}
{
  // 清單兩筆，第一筆（E02）補算時丟例外：第二筆（E01）照補、出錯那筆留著下次再補
  const m = env({ others: ['E02'] }); broken(m); night(m, '12'); newRun(m); fixed(m);
  m.props.MISS_ADJ_REDO = JSON.stringify([D + '|E02', KEY]);
  m.sb.__rc = m.run('recomputeApprovalStatusOf'); m.run('recomputeApprovalStatusOf = function (ss, ev, ro, d, e) { if (e === "E02") throw new Error("這筆算不出來"); return __rc.apply(null, arguments); };');
  const logs = []; m.sb.console = { log: (s) => logs.push(String(s)), warn() {}, error() {} };
  night(m, '13'); newRun(m);
  const a = [st(m), st(m, 'E02'), list(m), logs.filter((s) => /補算失敗/.test(s)).length];
  m.run('recomputeApprovalStatusOf = __rc;'); night(m, '14');
  check('M1-22', '一筆出錯不擋別筆：好的那筆補回並拿掉、出錯那筆留在清單（有 log），下一晚清掉', [a, st(m), st(m, 'E02'), list(m)],
    [[[3, NEW], [2, OLD], JSON.stringify([D + '|E02']), 1], [3, NEW], [2, OLD], '[]']);
}
{
  // 列已寫進去才丟例外（那筆留在清單）→ 下一晚再算一次：結果與現有列相同，不多寫
  const m = env(); broken(m); night(m, '12'); newRun(m); fixed(m);
  m.sb.__ap = m.run('appendApprovedRow_'); m.run('appendApprovedRow_ = function () { __ap.apply(null, arguments); throw new Error("寫完才出錯"); };');
  night(m, '13'); newRun(m); m.run('appendApprovedRow_ = __ap;');
  const a = [st(m), list(m)]; night(m, '14'); const b = [st(m), list(m)];
  m.props.MISS_ADJ_REDO = JSON.stringify([KEY, KEY]); night(m, '15');
  check('M1-23', '多補一次無害：補過的人日留在清單（或重複出現）再跑，不多寫列、清單清空', [a, b, st(m), list(m), pay(m)],
    [[[3, NEW], JSON.stringify([KEY])], [[3, NEW], '[]'], [3, NEW], '[]', [0, 0, 1]]);
}
{
  // 補算進行中，另一個執行（沒拿鎖的手動重算）往清單記了別的人日：寫回時不可以蓋掉
  const m = env(); broken(m); night(m, '12'); newRun(m); fixed(m);
  m.sb.__rc = m.run('recomputeApprovalStatusOf'); m.sb.__p = m.props; m.sb.__other = JSON.stringify([KEY, '2026-12-11|E77']);
  m.run('recomputeApprovalStatusOf = function () { __p.MISS_ADJ_REDO = __other; return __rc.apply(null, arguments); };');
  night(m, '13');
  check('M1-24', '與另一個執行重疊：只拿掉自己補完的那筆，別人剛記的留著', [st(m), list(m)], [[3, NEW], JSON.stringify(['2026-12-11|E77'])]);
}
{
  // 手動 recheck_approvals 本身中途丟例外：例外照樣往外丟（主線行為），但讀不到的人日要先記進清單
  const m = env(); broken(m);
  m.sb.__ap = m.run('appendApprovedRow_'); m.run('appendApprovedRow_ = function () { throw new Error("寫入失敗"); };');
  let threw = false; try { m.sb.handleRecheckApprovals({ admin_key: 'ADM' }); } catch (e) { threw = /寫入失敗/.test(e.message); }
  m.run('appendApprovedRow_ = __ap;'); newRun(m);
  const a = [threw, st(m), list(m)]; fixed(m); night(m, '13');
  check('M1-25', '手動 recheck_approvals 重算中途丟例外：例外往外丟、清單有記到（那列沒被寫壞，隔晚不用補、清單清掉）', [a, st(m), list(m)], [[true, [1, NEW], JSON.stringify([KEY])], [1, NEW], '[]']);
}
{
  const m = env(); broken(m); night(m, '12'); newRun(m); fixed(m); m.props.MISS_ADJ_REDO = JSON.stringify([KEY, KEY]); night(m, '13');
  check('M1-27', '清單裡同一人日重複出現：只補寫一列', [st(m), list(m)], [[3, NEW], '[]']);
}
{
  const m = env(); broken(m); m.run('missAdjRedo_ = function () { throw new Error("壞"); };');
  const r = m.sb.handleRecheckApprovals({ admin_key: 'ADM' });
  check('M1-26', '手動 recheck_approvals：補算本身出錯不影響回傳（同主線）', [r.ok, r.checked, r.fixed, st(m)], [true, 1, 1, [2, OLD]]);
}
/* ── 屬性讀寫本身出錯（2026-12-31）：讀不到清單一律不寫（不拿空清單蓋掉原有的）；一次執行裡只壞一次，舊項與新記的都不掉 ── */
/** 把屬性服務包起來：hit(種類, 第幾次) 回 true 就丟例外。種類 svc＝取得屬性服務、get＝讀清單、set＝寫清單 */
const propFault = (m, hit) => {
  const g = m.sb.PropertiesService.getScriptProperties, n = { svc: 0, get: 0, set: 0 };
  const bang = (kind) => { if (hit(kind, ++n[kind])) throw new Error('屬性服務暫時出錯'); };
  m.sb.PropertiesService.getScriptProperties = () => { bang('svc'); const p = g(); return Object.assign({}, p, {
    getProperty: (k) => { if (k === 'MISS_ADJ_REDO') bang('get'); return p.getProperty(k); },
    setProperty: (k, v) => { if (k === 'MISS_ADJ_REDO') bang('set'); return p.setProperty(k, v); } }); };
  return () => { m.sb.PropertiesService.getScriptProperties = g; };
};
{
  // 清單有舊項、這晚仍讀不到申請表，寫回前那次重讀屬性丟例外：不可以把清單寫成只剩新記的（或空的）
  const m = env(); broken(m); night(m, '12'); newRun(m);
  const off = propFault(m, (kind, i) => kind === 'get' && i === 2); night(m, '13'); newRun(m); off();
  const a = [st(m), list(m)]; fixed(m); night(m, '14');
  check('M1-28', '重讀清單丟例外：不寫、原有的留著；恢復正常那晚補回', [a, st(m), list(m)], [[[2, OLD], JSON.stringify([KEY])], [3, NEW], '[]']);
}
{
  // 窮舉：失敗那晚（清單有舊項＋這晚新記一筆）與補回那晚，屬性的每一次讀／寫／取得服務各壞一次
  const OLDK = '2026-12-09|E09', lostA = [], lostB = [];
  ['svc', 'get', 'set'].forEach((kind) => { for (let i = 1; i <= 4; i++) {
    const m = env({ props: { MISS_ADJ_REDO: JSON.stringify([OLDK]) } }); broken(m);
    const off = propFault(m, (k, n) => k === kind && n === i); night(m, '12'); newRun(m); off();
    const l = JSON.parse(list(m));
    if (l.indexOf(OLDK) === -1 || l.indexOf(KEY) === -1) lostA.push(kind + i + ' ' + list(m));
    const n = env(); broken(n); night(n, '12'); newRun(n); fixed(n);
    const off2 = propFault(n, (k, c) => k === kind && c === i); night(n, '13'); newRun(n); off2();
    const mid = [st(n), list(n)]; night(n, '14'); night(n, '15');
    const okMid = JSON.stringify(mid) === JSON.stringify([[2, OLD], JSON.stringify([KEY])]) || JSON.stringify(mid) === JSON.stringify([[3, NEW], JSON.stringify([KEY])]) || JSON.stringify(mid) === JSON.stringify([[3, NEW], '[]']);
    if (!okMid || JSON.stringify([st(n), list(n)]) !== JSON.stringify([[3, NEW], '[]'])) lostB.push(kind + i + ' ' + JSON.stringify([mid, st(n), list(n)]));
  } });
  check('M1-29', '屬性的讀／寫／取得服務各壞一次（每個位置都試）：失敗那晚舊項與新記的都在；補回那晚最多晚一天補、不多寫列', [lostA, lostB], [[], []]);
}
{
  // 已知限制：同一次執行裡清單一直讀不到 → 新記的記不進去（有 log），但原有的清單一個字都不動
  const m = env({ props: { MISS_ADJ_REDO: JSON.stringify(['2026-12-09|E09']) } }), logs = []; broken(m);
  m.sb.console = { log: (s) => logs.push(String(s)), warn() {}, error() {} };
  const off = propFault(m, (kind) => kind === 'get'); night(m, '12'); off();
  check('M1-30', '（已知限制）清單整晚讀不到：原有清單不動、新記的沒記到並印 log', [list(m), logs.filter((s) => /讀寫失敗，這次 1 筆沒記到/.test(s)).length],
    [JSON.stringify(['2026-12-09|E09']), 1]);
}
{
  // 補算有時間上限：超過就停，沒輪到的留在清單，下一晚接著做（不拖到後面的月彙總重建）
  const m = env({ others: ['E02'] }); broken(m); night(m, '12'); newRun(m); fixed(m); let rebuilt = 0;
  m.props.MISS_ADJ_REDO = JSON.stringify([D + '|E02', KEY]);
  m.sb.__rc = m.run('recomputeApprovalStatusOf'); m.sb.__tick = () => { m.sb.__now += 61000; };
  m.run('recomputeApprovalStatusOf = function () { __tick(); return __rc.apply(null, arguments); };');
  m.sb.__rb = () => { rebuilt++; }; m.run('var __rm = rebuildMonth; rebuildMonth = function (ym) { __rb(); return __rm(ym); };');
  night(m, '13'); newRun(m);
  const a = [st(m), list(m), rebuilt > 0]; m.run('recomputeApprovalStatusOf = __rc;'); night(m, '14');
  check('M1-31', '補算超過時間上限：做完的拿掉、沒輪到的留著、月彙總照常；下一晚補回', [a, st(m), list(m)], [[[2, OLD], JSON.stringify([KEY]), true], [3, NEW], '[]']);
}
{
  const m = env(), logs = []; broken(m); m.run('missAdjRedo_ = function () { throw new Error("壞"); };');
  m.sb.console = { log: (s) => logs.push(String(s)), warn() {}, error() {} };
  const r = m.sb.handleRecheckApprovals({ admin_key: 'ADM' });
  check('M1-32', '手動 recheck_approvals：補算本身出錯要印一行 log（回傳照舊）', [r.ok, logs.filter((s) => /^緊接忘打卡單補算失敗/.test(s)).length], [true, 1]);
}
{
  const m = env(); broken(m); night(m, '12'); newRun(m); fixed(m);
  m.props.MISS_ADJ_REDO = JSON.stringify([null, 5, { a: 1 }, KEY, ['x']]); night(m, '13');
  check('M1-33', '清單裡混進不是字串的東西：丟掉，正常的那筆照補', [st(m), list(m)], [[3, NEW], '[]']);
}
{
  // 讀表準備就花超過上限：不可以每晚一筆都做不到（時間上限只算逐筆補算）
  const m = env(), logs = []; broken(m); night(m, '12'); newRun(m); fixed(m); let slow = 0;
  m.sb.console = { log: (s) => logs.push(String(s)), warn() {}, error() {} };
  m.sb.__ds = m.run('dupIgnoreSet_'); m.sb.__tick = () => { slow++; m.sb.__now += 61000; };
  m.run('dupIgnoreSet_ = function (x) { __tick(); return __ds(x); };');
  night(m, '13');
  check('M1-34', '讀表準備花了 61 秒：清單項目照樣補、清單縮短，不印「沒輪到」', [slow > 0, st(m), list(m), logs.filter((s) => /沒輪到/.test(s)).length], [true, [3, NEW], '[]', 0]);
}
{
  // 補算途中到上限：做完的拿掉、沒輪到的留著，印一行幾筆沒輪到
  const m = env({ others: ['E02'] }), logs = []; broken(m); night(m, '12'); newRun(m); fixed(m);
  m.props.MISS_ADJ_REDO = JSON.stringify([D + '|E02', KEY, '2026-12-09|E09']);
  m.sb.console = { log: (s) => logs.push(String(s)), warn() {}, error() {} };
  m.sb.__rc = m.run('recomputeApprovalStatusOf'); m.sb.__tick = () => { m.sb.__now += 61000; };
  m.run('recomputeApprovalStatusOf = function () { __tick(); return __rc.apply(null, arguments); };');
  night(m, '13');
  check('M1-35', '補算途中到上限：做完的拿掉、沒輪到的留著，log 印沒輪到幾筆', [list(m), logs.filter((s) => /沒輪到/.test(s))],
    [JSON.stringify([KEY, '2026-12-09|E09']), ['緊接忘打卡單：補算超過時間上限，2 筆沒輪到（下次接著做）']]);
}
done();
