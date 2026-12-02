// node tests/master-autosync.test.js —— 同仁名單 → 薪資主檔 自動同步（2026-12-02 Eason：新增／離職自動帶入、自動停用）
// 後端 handlePayrollMasterAutosync（payroll_master_set mode:'autosync'）＋鎖定「金額未填」擋下 payMasterAmountMissing_。
// 整份 Code＋Payroll＋Requests 載進 vm（helpers/payroll-vm），資料層是記憶體假表。全部假資料、假姓名。
//
// 規則白話版（紅燈：薪資資料）：
//   R1 新人：名單在職、本店主檔沒有 → 加一列；工號＝本店打卡編號（名冊要有、要在職、姓名一致）；職稱 pt＝計時、其他＝正職；
//      到職日照名單；金額欄全部空白（待補）。缺職稱／缺到職日／同名／編號別店用過／別店有同名在職（調店）→ 不加、列待確認。
//   R2 離職：名單的最後上班日 → 主檔離職日（含當天）。名單已離職（日子已過）或已停用 → 再把在職取消。
//      離職當月仍在薪資名單（payInRosterYm_），底薪照 payRatio30 折到離職日、特休在離職月折算。
//   R3 已鎖定月份：離職日（舊／新）落在已鎖定月份 → 不改、列待確認。到職月已鎖定 → 照加、列提醒。
//   R4 只改自己寫的：主檔離職日是手填的、跟名單不同 → 不改、列待確認。名單撤銷離職 → 只清自動寫的日期。
//   R5 復職、沒有日期的停用、名單整批要停很多人 → 不自動做，列待確認。
//   R6 冪等：重跑沒有變動、不重複記錄；金額欄一律不碰。
//   R7 2026-12 起鎖定時：正職底薪 ≤ 0、或計時時薪 ≤ 0 且有時數（也沒填本月時薪）→ 擋，不能用 0 元定案。
//
// 手算對照（月份天數：2026-12 有 31 天；PAY_RATIO30：比例×當月天數取 2 位 ÷30）：
//   H1 底薪 30,000、12/15 離職：在職 15 天 → 15/31×31=15 → 15/30=0.5 → 底薪 15,000
//   H2 底薪 30,000、名單 12/10 預先登記最後上班日 2027-01-03：12 月整月 30,000；1 月 3/31×31=3 → 3/30=0.1 → 3,000
//   H3 自動帶入的新人 12/11 到職（會計補底薪 30,000）：在職 21 天 → 21/30=0.7 → 21,000
//   H4 同 H1 若沒有自動同步（舊流程按「停用」只取消在職、不填離職日）：12 月不在名單 → 0 元（這就是要修的漏發）
//   H5 計時時薪空白、12 月 40 小時 → 鎖定擋；填時薪 200 → 不擋；本月工時填時薪 210（wage_override）→ 不擋
//   H6 正職底薪空白 → 12 月鎖定擋；同樣資料 11 月 → 不擋（起始月份前照舊）
'use strict';
const H = require('./helpers/payroll-vm');
const vm = require('vm');
const KEY = 'test-admin-key-0123456789';
const J = (x) => JSON.parse(JSON.stringify(x));

let passed = 0, failed = 0;
function ok(c, label, extra) {
  if (c) { passed++; console.log('PASS: ' + label); }
  else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}

/** 一個世界：主檔、月結、名冊、今天。回 { S, sync(staff, extra), master(), audit() } */
function world(o) {
  o = o || {};
  const data = { master: J(o.master || []), run: J(o.run || []), audit: J(o.audit || []), input: J(o.input || []),
                 store: [{ code: 'SSLGF', name: '光復', clock_ss_id: 'x', emp_prefix: '', active: 'true' },
                         { code: 'CF', name: '央廚', clock_ss_id: 'y', emp_prefix: '', active: 'true' }] };
  const clock = { SSLGF: { roster: J(o.roster || []) }, CF: { roster: [] } };
  const S = H.load({ data, clock, today: o.today || '2026-12-20' });
  vm.runInContext('CONFIG.ADMIN_KEY = ' + JSON.stringify(KEY) + ';', S);
  const sync = (staff, extra) => J(S.call('PAYROLL_HANDLERS.payroll_master_set',
    Object.assign({ admin_key: KEY, store: 'SSLGF', mode: 'autosync', roster: { store: 'SSLGF', staff: staff } }, extra || {})));
  return { S, sync, master: () => J(S.__DATA.master), audit: () => J(S.__DATA.audit), data: S.__DATA,
           setToday: (d) => vm.runInContext('__TODAY = ' + JSON.stringify(d), S) };
}
const ft = (o) => Object.assign({ emp_id: 'E05', name: '測試乙', is_full_time: 'true', base: 30000, wage: '', ot_rate: 200, skill_allow: 1000, job_allow: 500,
  night_allow: 0, mgr_allow: 0, attend_cap: 3000, labor_ins: 700, health_ins: 400, group_ins: 0, pension: 0, dormitory: 0,
  hire_date: '2020-03-01', leave_date: '', active: 'true', store: 'SSLGF', meal_allow: 0 }, o || {});
const rr = (id, name, active) => ({ emp_id: id, name: name, active: active === false ? false : true });
const p = (o) => Object.assign({ emp_no: 'DZY100', name: '新人甲', state: 'active', emp_id: 'E12', title: 'pt', hire_date: '2026-12-11', last_day: '' }, o || {});
const by = (rows, id) => rows.filter((r) => String(r.emp_id) === id);
const cfg = H.cfg;
const base = (S, e, ym) => H.item(J(S.call('payCalcOne', e, ym, H.baseAtt({ hours: 0 }), cfg, 9)), 'base_salary');

/* ── R1 新人 ── */
{
  const w = world({ master: [ft()], roster: [rr('E05', '測試乙'), rr('E12', '新人甲')] });
  const r = w.sync([p(), { emp_no: 'DZY005', name: '測試乙', state: 'active', emp_id: 'E05', title: 'ft', hire_date: '2020-03-01', last_day: '' }]);
  const m = w.master(), add = by(m, 'E12')[0];
  ok(r.ok && r.autosync.added.length === 1 && r.autosync.added[0].emp_id === 'E12', '1a: 名單在職、主檔沒有 → 自動帶入一位', r);
  ok(add && add.name === '新人甲' && add.is_full_time === 'false' && add.hire_date === '2026-12-11' && add.active === 'true' && add.store === 'SSLGF' && add.leave_date === '',
     '1b: 新列帶編號＝打卡編號、姓名、計時（職稱 pt）、到職日、在職、門市', add);
  ok(['base', 'wage', 'ot_rate', 'skill_allow', 'job_allow', 'labor_ins', 'health_ins', 'co_labor', 'attend_cap'].every((k) => add[k] === ''), '1c: 金額欄全部空白（待補）', add);
  ok(JSON.stringify(by(m, 'E05')[0]) === JSON.stringify(ft()), '1d: 既有列一字不改（金額、職務加給都在）', by(m, 'E05')[0]);
  const au = w.audit();
  ok(au.length === 1 && au[0].action === 'master_auto_add' && au[0].ym === '2026-12' && /E12 新人甲/.test(au[0].reason) && /同仁名單自動同步/.test(au[0].operator) && au[0].store === 'SSLGF',
     '1e: 留一筆操作紀錄（誰：同仁名單自動同步；何時；改了什麼）', au);
  ok(r.autosync.recent.length === 1 && r.autosync.recent[0].action === 'master_auto_add' && !/\[leave:/.test(r.autosync.recent[0].reason), '1f: 回應帶最近自動異動清單（給薪酬頁顯示）', r.autosync.recent);
  const w2 = world({ master: [], roster: [rr('E13', '新人乙')] });
  const r2 = w2.sync([p({ emp_id: 'E13', name: '新人乙', title: 'sm' })]);
  ok(r2.autosync.added.length === 1 && by(w2.master(), 'E13')[0].is_full_time === 'true', '1g: 職稱不是 pt → 正職', w2.master());
}

/* ── R1 擋下的新人（工號＝打卡編號、跨店調動、同名、缺資料）── */
{
  const cases = [
    ['2a 沒有職稱', p({ title: '' }), [rr('E12', '新人甲')], [], /沒有職稱/],
    ['2b 沒有到職日', p({ hire_date: '' }), [rr('E12', '新人甲')], [], /沒有到職日/],
    ['2c 打卡名冊沒有這個編號（工號≠打卡編號）', p(), [rr('E99', '新人甲')], [], /打卡名冊找不到編號 E12/],
    ['2d 打卡帳號已停用（例：MZTJS01 這類停用的舊帳號）', p(), [rr('E12', '新人甲', false)], [], /已停用/],
    ['2e 打卡名冊姓名不同', p(), [rr('E12', '別人')], [], /姓名是「別人」/],
    ['2f 本店主檔已有同名在職', p(), [rr('E12', '新人甲')], [ft({ emp_id: 'E07', name: '新人甲' })], /本店主檔已有同名/],
    ['2g 別家店主檔有同名在職（跨店調動）', p(), [rr('E12', '新人甲')], [ft({ emp_id: 'CF20', name: '新人甲', store: 'CF' })], /跨店調動/],
    ['2h 編號已在別家店用過', p(), [rr('E12', '新人甲')], [ft({ emp_id: 'E12', name: '別人丙', store: 'CF' })], /已經出現在 CF/],
  ];
  cases.forEach(([label, person, roster, master, re]) => {
    const w = world({ master, roster });
    const r = w.sync([person]);
    const f = r.autosync.flags.find((x) => x.code === 'new_blocked');
    ok(r.ok && r.autosync.added.length === 0 && by(w.master(), 'E12').filter((m) => m.store === 'SSLGF').length === 0 && f && re.test(f.msg) && w.audit().length === 0,
       label + ' → 不帶入、列待確認', r.autosync.flags);
  });
  // 別家店同名但早就離職（到職月之前）→ 不是調動，照帶入
  const w = world({ master: [ft({ emp_id: 'CF20', name: '新人甲', store: 'CF', active: 'false', leave_date: '2026-05-31' })], roster: [rr('E12', '新人甲')] });
  ok(w.sync([p()]).autosync.added.length === 1, '2i: 別家店同名但早已離職 → 照常帶入');
  // 沒有打卡編號 → 等打卡帳號
  const w3 = world({ roster: [] });
  const r3 = w3.sync([p({ emp_id: '' })]);
  ok(r3.autosync.added.length === 0 && r3.autosync.flags[0].code === 'no_clock_id', '2j: 還沒有本店打卡編號 → 不帶入，提示等打卡帳號', r3.autosync.flags);
}

/* ── R1b 跨單位打卡（2026-12-03 主管：央廚打卡、總部發薪的人不要再列「還沒有本店打卡編號」）──
 *  平台 roster 在本店沒有打卡編號、但別家打卡店有 confirmed 對照 → staff 那列多帶 clock_elsewhere（打卡店代碼陣列）。
 *  有 → 不列 no_clock_id（也不帶入、不寫任何東西）；沒有欄位（舊平台）、空陣列、空字串 → 照列。 */
{
  const nc = (r) => r.autosync.flags.filter((f) => f.code === 'no_clock_id');
  const w4 = world({ roster: [] });
  const m0 = JSON.stringify(w4.master()), a0 = JSON.stringify(w4.audit());
  const r4 = w4.sync([p({ emp_id: '', emp_no: 'DZY927', name: '跨單位乙', clock_elsewhere: ['cf'] })]);
  ok(r4.ok && nc(r4).length === 0 && r4.autosync.flags.length === 0, '2k: 本店沒編號、別店有 confirmed 對照 → 不列 no_clock_id', r4.autosync.flags);
  ok(r4.autosync.added.length === 0 && r4.autosync.changed.length === 0 && JSON.stringify(w4.master()) === m0 && JSON.stringify(w4.audit()) === a0,
    '2k2: 同上：不帶入、不改主檔、不寫操作紀錄（跟改版前直接 return 一樣）');
  const w5 = world({ roster: [] });
  ok(nc(w5.sync([p({ emp_id: '', emp_no: 'DZY928', name: '完全沒帳號丙' })])).length === 1, '2l: 完全沒有任何打卡對照（舊 roster 沒有欄位）→ 照列', null);
  [[], [''], ['  '], null, 'cf', undefined].forEach((v, i) => {
    const r = world({ roster: [] }).sync([p({ emp_id: '', emp_no: 'DZY029', name: '丁', clock_elsewhere: v })]);
    ok(nc(r).length === 1, '2m' + i + ': clock_elsewhere＝' + JSON.stringify(v) + '（空陣列／空字串／null／不是陣列）→ 照列', r.autosync.flags);
  });
  // 混合名單：兩種人並存，只有「別店有對照」那位被略過；其他 flag 與 adds／sets 跟沒有這個欄位時一字不差
  const staffMix = [
    p({ emp_id: '', emp_no: 'DZY927', name: '跨單位乙', clock_elsewhere: ['cf'] }),
    p({ emp_id: '', emp_no: 'DZY928', name: '完全沒帳號丙' }),
    p({ emp_no: 'DZY005', name: '測試乙', emp_id: 'E05', title: 'ft', hire_date: '2020-03-01', state: 'left', last_day: '2026-12-15' }),
    p({ emp_no: 'DZY100', name: '新人甲', emp_id: 'E12', clock_elsewhere: ['cf'] }),   // 本店有編號時就算帶了欄位也照常帶入
    p({ emp_id: '', emp_no: 'DZY031', name: '離職丁', state: 'left', last_day: '2026-11-30', clock_elsewhere: ['cf'] })
  ];
  const mk = () => world({ master: [ft()], roster: [rr('E05', '測試乙'), rr('E12', '新人甲')] });
  const wa = mk(), wb = mk();
  const ra = wa.sync(staffMix);
  const rb = wb.sync(staffMix.map((x) => { const y = Object.assign({}, x); delete y.clock_elsewhere; return y; }));
  ok(JSON.stringify(ra.autosync.added) === JSON.stringify(rb.autosync.added) && JSON.stringify(ra.autosync.changed) === JSON.stringify(rb.autosync.changed),
    '2n: 混合名單：added／changed 跟拿掉 clock_elsewhere 欄位時完全相同（adds／sets 不變）', { a: ra.autosync, b: rb.autosync });
  ok(JSON.stringify(wa.master()) === JSON.stringify(wb.master()) && JSON.stringify(wa.audit().map((x) => x.reason)) === JSON.stringify(wb.audit().map((x) => x.reason)),
    '2n2: 混合名單：主檔與操作紀錄跟沒有欄位時完全相同（金額欄一律不碰）');
  const fa = ra.autosync.flags.map((f) => f.code + ':' + f.emp_no), fb = rb.autosync.flags.map((f) => f.code + ':' + f.emp_no);
  ok(rb.autosync.flags.filter((f) => f.code === 'no_clock_id').length === 2 && ra.autosync.flags.filter((f) => f.code === 'no_clock_id').length === 1
     && ra.autosync.flags.filter((f) => f.code === 'no_clock_id')[0].emp_no === 'DZY928', '2n3: 混合名單：在職的跨單位乙不列、完全沒帳號丙仍列（離職丁本來就不列）', { fa, fb });
  ok(JSON.stringify(fa.filter((x) => x.indexOf('no_clock_id') !== 0)) === JSON.stringify(fb.filter((x) => x.indexOf('no_clock_id') !== 0)),
    '2n4: 混合名單：除了 no_clock_id，其他 flag 完全相同', { fa, fb });
}

/* ── R2 離職月中（H1）＋特休折算 ── */
{
  const w = world({ master: [ft()], roster: [rr('E05', '測試乙')], today: '2026-12-20' });
  const r = w.sync([p({ emp_no: 'DZY005', name: '測試乙', emp_id: 'E05', title: 'ft', hire_date: '2020-03-01', state: 'left', last_day: '2026-12-15' })]);
  const e = by(w.master(), 'E05')[0];
  ok(e.leave_date === '2026-12-15' && e.active === 'false', '3a: 名單已離職 → 主檔離職日＝最後上班日、取消在職', e);
  ok(['base', 'skill_allow', 'job_allow', 'labor_ins', 'attend_cap'].every((k) => e[k] === ft()[k]), '3b: 金額欄沒動', e);
  ok(w.S.call('payInRoster_', e, 'SSLGF', '2026-12') === true && w.S.call('payInRoster_', e, 'SSLGF', '2027-01') === false, '3c: 離職月仍在薪資名單、下個月不在');
  ok(base(w.S, e, '2026-12') === 15000, 'H1: 底薪 30,000、12/15 離職 → 15,000', base(w.S, e, '2026-12'));
  const acts = w.audit().map((a) => a.action);
  ok(JSON.stringify(acts) === JSON.stringify(['master_auto_leave', 'master_auto_stop']) && w.audit().every((a) => a.ym === '2026-12'), '3d: 兩筆紀錄（填離職日、停用），月份＝離職月', w.audit());
  ok(r.autosync.changed.length === 2, '3e: 回應列出這次的變動', r.autosync.changed);
  // 特休：離職月折算
  const ann = J(w.S.call('payAnnualInfo', '2026-12', 'SSLGF'));
  ok(ann.E05 && ann.E05.payout_ym === '2026-12', '3f: 特休在離職月（2026-12）折算', ann.E05);
  // H4：舊流程只取消在職、不填離職日 → 12 月不在名單（對照組，證明自動填日期是必要的）
  const old = Object.assign({}, ft(), { active: 'false', leave_date: '' });
  ok(w.S.call('payInRoster_', old, 'SSLGF', '2026-12') === false, 'H4: 對照組：不填離職日直接停用 → 12 月整個人不見（0 元）');
}

/* ── R2 離職跨月（預先登記，H2）── */
{
  const w = world({ master: [ft()], roster: [rr('E05', '測試乙')], today: '2026-12-10' });
  const P1 = p({ emp_no: 'DZY005', name: '測試乙', emp_id: 'E05', title: 'ft', hire_date: '2020-03-01', state: 'active', last_day: '2027-01-03' });
  w.sync([P1]);
  let e = by(w.master(), 'E05')[0];
  ok(e.leave_date === '2027-01-03' && e.active === 'true', '4a: 預先登記的離職 → 先寫離職日、在職照舊', e);
  ok(base(w.S, e, '2026-12') === 30000 && base(w.S, e, '2027-01') === 3000, 'H2: 12 月 30,000、1 月 3,000', [base(w.S, e, '2026-12'), base(w.S, e, '2027-01')]);
  w.setToday('2027-01-05');
  w.sync([Object.assign({}, P1, { state: 'left' })]);
  e = by(w.master(), 'E05')[0];
  ok(e.leave_date === '2027-01-03' && e.active === 'false' && w.audit().filter((a) => a.action === 'master_auto_leave').length === 1, '4b: 日子過了 → 停用，離職日不重寫', w.audit());
}

/* ── R4 撤銷離職／手填離職日 ── */
{
  const w = world({ master: [ft()], roster: [rr('E05', '測試乙')], today: '2026-12-10' });
  const P1 = p({ emp_no: 'DZY005', name: '測試乙', emp_id: 'E05', title: 'ft', hire_date: '2020-03-01', state: 'active', last_day: '2026-12-31' });
  w.sync([P1]);
  w.sync([Object.assign({}, P1, { last_day: '' })]);
  const e = by(w.master(), 'E05')[0];
  ok(e.leave_date === '' && e.active === 'true', '5a: 名單撤銷離職 → 清掉自動寫的離職日', e);
  // 名單改了最後上班日 → 自動寫的可以跟著改
  w.sync([Object.assign({}, P1, { last_day: '2026-12-31' })]);
  w.sync([Object.assign({}, P1, { last_day: '2026-12-28' })]);
  ok(by(w.master(), 'E05')[0].leave_date === '2026-12-28', '5b: 名單改最後上班日 → 自動寫的離職日跟著改');
  // 手填的不改
  const w2 = world({ master: [ft({ leave_date: '2026-12-25' })], roster: [rr('E05', '測試乙')], today: '2026-12-10' });
  const r2 = w2.sync([Object.assign({}, P1, { last_day: '' })]);
  const r3 = w2.sync([Object.assign({}, P1, { last_day: '2026-12-31' })]);
  ok(by(w2.master(), 'E05')[0].leave_date === '2026-12-25' && r2.autosync.flags[0].code === 'leave_mismatch' && r3.autosync.flags[0].code === 'leave_mismatch' && w2.audit().length === 0,
     '5c: 主檔手填的離職日跟名單不同 → 不改、列待確認', [r2.autosync.flags, r3.autosync.flags]);
}

/* ── R5 復職、沒日期的停用、整批停用安全上限 ── */
{
  const w = world({ master: [ft({ active: 'false', leave_date: '2026-08-31' })], roster: [rr('E05', '測試乙')] });
  const r = w.sync([p({ emp_no: 'DZY005', name: '測試乙', emp_id: 'E05', title: 'ft', hire_date: '2020-03-01', state: 'active' })]);
  const e = by(w.master(), 'E05')[0];
  ok(e.active === 'false' && e.leave_date === '2026-08-31' && r.autosync.flags[0].code === 'rehire' && w.audit().length === 0, '6a: 復職 → 不自動復職（一列只有一段在職期間），列待確認', r.autosync.flags);
  const w2 = world({ master: [ft()], roster: [rr('E05', '測試乙')] });
  const r2 = w2.sync([p({ emp_no: 'DZY005', name: '測試乙', emp_id: 'E05', title: 'ft', state: 'disabled', last_day: '' })]);
  ok(by(w2.master(), 'E05')[0].active === 'true' && r2.autosync.flags[0].code === 'stop_no_date', '6b: 名單停用但沒有最後上班日 → 不自動停用（不知道算到哪天），列待確認', r2.autosync.flags);
  // 已停用、離職日空白 → 補離職日（未鎖定月份）；已停用而且已有日期 → 不動
  const w3 = world({ master: [ft({ active: 'false', leave_date: '' }), ft({ emp_id: 'E06', name: '測試丙', active: 'false', leave_date: '2026-12-01' })], roster: [] });
  w3.sync([p({ emp_no: 'DZY005', name: '測試乙', emp_id: 'E05', state: 'left', last_day: '2026-12-12' }), p({ emp_no: 'DZY006', name: '測試丙', emp_id: 'E06', state: 'left', last_day: '2026-12-09' })]);
  ok(by(w3.master(), 'E05')[0].leave_date === '2026-12-12' && by(w3.master(), 'E06')[0].leave_date === '2026-12-01', '6c: 已停用沒日期 → 補離職日；已停用有日期 → 不動', w3.master());
  // 整批：8 位在職、名單說 6 位已離職 → 全部不做
  const ms = [], st = [];
  for (let i = 1; i <= 8; i++) { ms.push(ft({ emp_id: 'E2' + i, name: '批' + i })); if (i <= 6) st.push(p({ emp_no: 'DZY2' + i, name: '批' + i, emp_id: 'E2' + i, state: 'left', last_day: '2026-12-15' })); }
  const w4 = world({ master: ms, roster: [] });
  const r4 = w4.sync(st);
  ok(w4.master().every((m) => m.active === 'true' && m.leave_date === '') && r4.autosync.flags.length === 6 && r4.autosync.flags.every((f) => f.code === 'too_many_stop') && w4.audit().length === 0,
     '6d: 一次要停用 6/8 人（超過安全上限）→ 全部不做、列待確認', r4.autosync.flags.map((f) => f.code));
}

/* ── R3 已鎖定月份 ── */
{
  const run = [{ ym: '2026-11', emp_id: 'E05', store: 'SSLGF', status: 'final' }];
  const w = world({ master: [ft()], run, roster: [rr('E05', '測試乙'), rr('E12', '新人甲')], today: '2026-12-03' });
  const r = w.sync([p({ emp_no: 'DZY005', name: '測試乙', emp_id: 'E05', title: 'ft', state: 'left', last_day: '2026-11-20' }), p({ hire_date: '2026-11-25' })]);
  const e = by(w.master(), 'E05')[0];
  ok(e.leave_date === '' && e.active === 'true' && r.autosync.flags.some((f) => f.code === 'leave_locked' && /2026-11/.test(f.msg)), '7a: 離職日落在已鎖定的 11 月 → 不改、列待確認', r.autosync.flags);
  ok(r.autosync.added.length === 1 && r.autosync.flags.some((f) => f.code === 'hire_locked'), '7b: 到職月已鎖定 → 照帶入（不改鎖定數字），列提醒', r.autosync.flags);
  ok(JSON.stringify(w.data.run) === JSON.stringify(run), '7c: 月結列（鎖定）完全沒動');
}

/* ── R6 冪等 ── */
{
  const w = world({ master: [ft(), ft({ emp_id: 'E08', name: '測試丁' })], roster: [rr('E05', '測試乙'), rr('E12', '新人甲')], today: '2026-12-20' });
  const staff = [p(), p({ emp_no: 'DZY008', name: '測試丁', emp_id: 'E08', title: 'ft', state: 'left', last_day: '2026-12-15' })];
  w.sync(staff);
  const m1 = JSON.stringify(w.master()), a1 = w.audit().length;
  const r2 = w.sync(staff), r3 = w.sync(staff);
  ok(JSON.stringify(w.master()) === m1 && w.audit().length === a1 && r2.autosync.added.length === 0 && r2.autosync.changed.length === 0 && r3.autosync.changed.length === 0,
     '8a: 重跑兩次 → 主檔、紀錄都不變（不重複帶入、不重複記錄）', [a1, w.audit().length]);
  // 會計補了金額之後再跑 → 不覆蓋
  w.data.master.forEach((m) => { if (m.emp_id === 'E12') { m.wage = 210; m.labor_ins = 300; } });
  w.sync(staff);
  const e12 = by(w.master(), 'E12')[0];
  ok(e12.wage === 210 && e12.labor_ins === 300 && by(w.master(), 'E12').length === 1, '8b: 會計手填的金額，再同步也不被覆蓋', e12);
  ok(w.sync(staff).autosync.recent.length === a1, '8c: 最近異動清單筆數＝實際變動筆數');
}
/* ── 兩台同時開：鎖外算出要加，進鎖前別台已經加好 → 鎖內重讀，不重複帶入 ── */
{
  const w = world({ master: [], roster: [rr('E12', '新人甲')] });
  vm.runInContext(`payWriteLocked_ = function (kinds, fn) {
    __DATA.master = (__DATA.master || []).concat([{ emp_id: 'E12', name: '新人甲', is_full_time: 'false', active: 'true', store: 'SSLGF', hire_date: '2026-12-11', leave_date: '', wage: 200 }]);
    fn(); return true; };`, w.S);
  const r = w.sync([p()]);
  ok(by(w.master(), 'E12').length === 1 && by(w.master(), 'E12')[0].wage === 200 && w.audit().length === 0 && r.autosync.added.length === 0, '8d: 鎖內重讀：別台剛加好 → 不重複、不記錄', w.master());
}

/* ── 手算 H3：自動帶入的新人補了底薪後的到職月 ── */
{
  const w = world({ master: [], roster: [rr('E12', '新人甲')] });
  w.sync([p({ title: 'sm' })]);
  const e = Object.assign(by(w.master(), 'E12')[0], { base: 30000 });
  ok(base(w.S, e, '2026-12') === 21000, 'H3: 12/11 到職、底薪 30,000 → 21,000', base(w.S, e, '2026-12'));
}

/* ── R7 未填金額擋鎖定（H5、H6）── */
{
  const miss = (master, rows, ym, ovr) => J(H.load({ data: {} }).call('payMasterAmountMissing_', master, rows, ym, 'SSLGF', ovr || null));
  const pt = { emp_id: 'E12', name: '新人甲', is_full_time: 'false', wage: '', store: 'SSLGF' };
  ok(miss([pt], [{ emp_id: 'E12', total_hours: 40 }], '2026-12').length === 1, 'H5a: 計時時薪空白、有 40 小時 → 擋');
  ok(miss([Object.assign({}, pt, { wage: 200 })], [{ emp_id: 'E12', total_hours: 40 }], '2026-12').length === 0, 'H5b: 時薪 200 → 不擋');
  ok(miss([pt], [{ emp_id: 'E12', total_hours: 40 }], '2026-12', () => 210).length === 0, 'H5c: 本月填了時薪（wage_override）→ 不擋');
  ok(miss([pt], [{ emp_id: 'E12', total_hours: 0 }], '2026-12').length === 0, 'H5d: 計時沒有時數 → 不擋（本來就 0 元）');
  const f0 = { emp_id: 'E13', name: '新人乙', is_full_time: 'true', base: '', store: 'SSLGF' };
  ok(miss([f0], [{ emp_id: 'E13', total_hours: 0 }], '2026-12').length === 1 && miss([f0], [{ emp_id: 'E13' }], '2026-11').length === 0, 'H6: 正職底薪空白 12 月擋、11 月不擋');
  ok(miss([Object.assign({}, f0, { base: '30,000' })], [{ emp_id: 'E13' }], '2026-12').length === 0, 'H6b: 底薪有千分位 → 照數字看，不擋');
  // 真的走鎖定：12 月有一位計時時薪空白 → master_amount_missing；補了就不是這個錯
  const mk = (wage) => {
    const w = world({ master: [Object.assign(ft({ emp_id: 'E12', name: '新人甲', is_full_time: 'false', base: '' }), { wage })],
      run: [{ ym: '2026-12', emp_id: 'E12', name: '新人甲', store: 'SSLGF', status: 'draft', total_hours: 40, net: 0 }], today: '2027-01-05' });
    let r; try { r = J(w.S.call('PAYROLL_HANDLERS.payroll_finalize', { admin_key: KEY, store: 'SSLGF', ym: '2026-12', lock: true })); } catch (e) { r = { threw: String(e && e.message || e) }; }
    return r;
  };
  const r1 = mk('');
  ok(r1.ok === false && r1.error === 'master_amount_missing' && r1.list.length === 1 && /新人甲/.test(r1.message), 'H5e: 鎖定 2026-12：時薪空白 → 擋下', r1);
  const r2 = mk(200);
  ok(r2.error !== 'master_amount_missing', 'H5f: 時薪補了 → 不再是金額未填（後面的檢查照舊）', r2.error || r2.threw || r2);
}

/* ── 守門：門市不符、門市範圍、mode 以外照舊 ── */
{
  const w = world({ master: [ft()], roster: [rr('E12', '新人甲')] });
  const r = J(w.S.call('PAYROLL_HANDLERS.payroll_master_set', { admin_key: KEY, store: 'SSLGF', mode: 'autosync', roster: { store: 'CF', staff: [p()] } }));
  ok(r.ok === false && r.error === 'roster_store_mismatch' && w.master().length === 1, '9a: 名單是別家店的 → 不同步');
  const r2 = J(w.S.call('PAYROLL_HANDLERS.payroll_master_set', { admin_key: KEY, store: 'SSLGF', mode: 'autosync', scope: ['CF'], roster: { store: 'SSLGF', staff: [p()] } }));
  ok(r2.ok === false && r2.error === 'scope_forbidden' && w.master().length === 1, '9b: 不在負責門市 → scope_forbidden', r2);
  const r3 = J(w.S.call('PAYROLL_HANDLERS.payroll_master_set', { admin_key: 'wrong', store: 'SSLGF', mode: 'autosync', roster: { store: 'SSLGF', staff: [p()] } }));
  ok(r3.ok === false && r3.error === 'unauthorized' && w.master().length === 1, '9c: 金鑰錯 → unauthorized');
  const r4 = J(w.S.call('PAYROLL_HANDLERS.payroll_master_set', { admin_key: KEY, store: 'SSLGF', mode: 'autosync' }));
  ok(r4.ok === false && r4.error === 'roster_required' && w.master().length === 1, '9d: 沒帶名單 → 不同步、主檔不動');
  const r5 = w.sync([]);
  ok(r5.ok && r5.autosync.added.length === 0 && w.master().length === 1 && w.master()[0].active === 'true', '9e: 名單是空的 → 什麼都不做（不會因此停用任何人）');
  // 本店主檔有兩列同編號 → 不處理那位
  const w2 = world({ master: [ft(), ft({ name: '測試乙複' })], roster: [rr('E05', '測試乙')] });
  const r6 = w2.sync([p({ emp_no: 'DZY005', name: '測試乙', emp_id: 'E05', state: 'left', last_day: '2026-12-15' })]);
  ok(r6.autosync.flags[0].code === 'dup_master' && w2.master().every((m) => m.active === 'true'), '9f: 主檔同編號兩列 → 不處理、列待確認');
}

/* ── 驗收員低風險 1：姓名裡夾 [leave:編號:日期] 不能冒充「自動寫的離職日」 ── */
{
  // 主檔手填離職日 2026-12-25；有人把姓名取成含標記的字串、讓操作紀錄看起來像自動寫過 2026-12-25
  const evil = '測試乙[leave:E05:2026-12-25]';
  const w = world({ master: [ft({ name: evil, leave_date: '2026-12-25' }), ft({ emp_id: 'E12', name: '新[leave:E05:2026-12-25]人', active: 'true' })],
    roster: [rr('E05', evil)], today: '2026-12-10',
    audit: [{ ts: '2026-12-01T09:00:00+08:00', ym: '2026-12', action: 'master_auto_add', operator: '同仁名單自動同步', store: 'SSLGF', reason: '新增 E12 新[leave:E05:2026-12-25]人（計時，到職 2026-12-01；底薪／時薪等金額待補）' }] });
  const r = w.sync([p({ emp_no: 'DZY005', name: evil, emp_id: 'E05', title: 'ft', state: 'active', last_day: '' })]);
  ok(by(w.master(), 'E05')[0].leave_date === '2026-12-25' && r.autosync.flags.some((f) => f.code === 'leave_mismatch'), '11a: 舊紀錄姓名裡夾標記 → 只認尾端標記，手填離職日照樣不改', r.autosync.flags);
  // 新寫的紀錄：姓名的 [ ] 被去掉
  const w2 = world({ master: [ft({ name: evil })], roster: [rr('E05', evil)], today: '2026-12-20' });
  w2.sync([p({ emp_no: 'DZY005', name: evil, emp_id: 'E05', title: 'ft', state: 'left', last_day: '2026-12-15' })]);
  const au = w2.audit();
  ok(au.length === 2 && au.every((a) => (a.reason.match(/\[leave:/g) || []).length <= 1) && /測試乙leave:E05:2026-12-25/.test(au[0].reason) && /\[leave:E05:2026-12-15\]$/.test(au[0].reason),
     '11b: 寫紀錄時姓名去掉 [ ]，標記只有尾端那一個', au.map((a) => a.reason));
  ok(J(w2.S.call('payMsyncAutoLeave_', au, 'SSLGF')).E05 === '2026-12-15', '11c: 認出來的仍是真正自動寫的日期');
}

/* ── 拿掉功能的切片（給其他「跟基準逐字相同」的測試用）真的把這個功能拿乾淨 ── */
{
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Payroll.gs'), 'utf8');
  const st = require('./helpers/strip-master-autosync')(src);
  ok(!/payMsync|MasterAutosync|payMasterAmountMissing_|PAY_MSYNC/.test(st) && /function handlePayrollMasterSet\(body\)/.test(st), '10a: strip-master-autosync 拿掉後一個自動同步的函式、常數都不剩，其他照舊');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
