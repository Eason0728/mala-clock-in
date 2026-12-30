/* 集團總覽下的「同仁剩餘特休」＋匯出（2026-12-30）。從 payroll.html 抽出整段用 vm 實跑（不另寫一份邏輯）；
 * 後端那段用真的 Payroll.gs（tests/helpers/payroll-vm）。全部虛構資料。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { load } = require('./helpers/payroll-vm');
const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
let pass = 0, fail = 0;
const eq = (g, w, name) => { const c = JSON.stringify(g) === JSON.stringify(w); c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + name + (c ? '' : '  ' + JSON.stringify({ got: g, want: w }))); };
const ok = (c, name) => eq(!!c, true, name);

const begin = H.indexOf('/* ═════ 集團總覽下的「同仁剩餘特休」'), end = H.indexOf('/* ═════ 獎金登記 ═════ */');
const SRC = H.slice(begin, end);
const line = (re) => { const m = re.exec(H); if (!m) throw new Error('payroll.html 找不到 ' + re); return m[0]; };
const block = (head) => { const i = H.indexOf(head), j = H.indexOf('\n', H.indexOf('return', H.indexOf('return', i) + 1)); return H.slice(i, j); };
const HELPERS = [line(/^const n=v=>.*$/m), line(/^const r1=v=>.*$/m), line(/^const esc=[\s\S]*?;[^\n]*\n(?=\S)/m), line(/^const oplogCell=.*$/m), block('function elecLeaveYmd(')].join('\n');

const emp = (id, name, extra) => Object.assign({ emp_id: id, name, is_full_time: 'true', active: 'true', hire_date: '2020-01-01', leave_date: '', labor_ins: '', co_labor: '' }, extra || {});
const left = (days, used_h, left_h) => ({ days, used_h, left_h, left_days: Math.round(left_h / 8 * 10) / 10, pe: '' });
const STORES = [{ code: 'AA', name: '甲店' }, { code: 'BB', name: '乙店' }, { code: 'CC', name: '丙店' }];
const WORLD = () => ({
  AA: { master: [emp('a1', '測試甲'), emp('a2', '測試乙'), emp('a3', '測試丙'), emp('a4', '測試丁'),
      emp('a5', '計時戊', { is_full_time: 'false', labor_ins: 500 }), emp('a6', '到職缺', { hire_date: '' }),
      emp('a7', '停用人', { active: 'false' }), emp('a8', '離職人', { leave_date: '2026-12-29' }), emp('a9', '今天走', { leave_date: '2026-12-30' }),
      emp('a10', '未投保計時', { is_full_time: 'false' }), emp('a11', '投保缺到職', { is_full_time: 'false', co_labor: 800, hire_date: '' }),
      emp('a12', 'ISO離職', { leave_date: '2026-12-28T16:00:00.000Z' })],
    annual: { a1: left(7, 12, 44), a2: left(3, 2.5, 21.5), a3: left(7, 60, -4), a4: left(0, 0, 0), a5: left(3, 0, 13.8), a6: null,
      a7: left(7, 0, 56), a8: left(7, 0, 56), a9: left(7, 0, 56), a10: null, a11: null, a12: left(7, 0, 56) } },
  BB: { master: [emp('b1', '測試甲'), emp('b2', '=1+1')], annual: { b1: left(10, 0, 80), b2: left(14, 8, 104) } },
  CC: { master: [emp('c1', '停用人', { active: 'false' })], annual: {} },
});

function env(opt) {
  opt = opt || {};
  const world = opt.world || WORLD();
  const els = {};
  const el = (id) => els[id] || (els[id] = { id, value: '', innerHTML: '', textContent: '', disabled: id === 'alXlsxBtn', dataset: {}, classList: { contains: () => ctx.tabOn } });
  const posts = [], files = [], toasts = [];
  let inflight = 0, maxInflight = 0;
  const ctx = {
    console, Intl, Date, Math, JSON, Map, Array, Object, String, Number, Promise, setTimeout,
    $: el, tabOn: true, posts, files, toasts, els, world, ymNow: '2026-12', over: opt.over || {},
    STORE_LIST: STORES.slice(), BOOT_P: Promise.resolve(), SCOPE: opt.scope || '*', EMBED: true,
    toast: (t) => toasts.push(t), attLoadXlsxLib: async () => {},
    post: async (action, body, o) => {
      posts.push({ action, store: body.store, opt: o });
      inflight++; maxInflight = Math.max(maxInflight, inflight);
      await new Promise((r) => setTimeout(r, 1));
      inflight--;
      if (ctx.onPost) ctx.onPost(action, body.store);
      const over = ctx.over[action + ':' + body.store];
      if (over) return typeof over === 'function' ? over() : over;
      const w = world[body.store];
      if (action === 'payroll_master_get') return { ok: true, store: body.store, master: w.master };
      return { ok: true, store: body.store, ym: ctx.ymNow, annual: w.annual };
    },
  };
  ctx.window = ctx;
  ctx.XLSX = {
    utils: { aoa_to_sheet: (aoa) => ({ aoa }), book_new: () => ({ s: [] }), book_append_sheet: (wb, ws, n) => wb.s.push([n, ws]) },
    writeFile: (wb, name) => files.push({ name, aoa: wb.s[0][1].aoa }),
  };
  vm.createContext(ctx);
  // 「今天」固定 2026-12-30（台北）
  vm.runInContext(`Date=(function(D){ const NOW=D.parse('2026-12-30T10:00:00+08:00'); function F(){ return arguments.length?new (Function.prototype.bind.apply(D,[null].concat([].slice.call(arguments))))():new D(NOW); } F.prototype=D.prototype; F.now=()=>NOW; F.parse=D.parse; return F; })(Date);`, ctx);
  vm.runInContext(HELPERS + '\nfunction scopeLimited(){ return !!EMBED && Array.isArray(SCOPE); }\n' + SRC
    + '\nthis.api={loadAnnualAll,alRows,alRun,alClick,exportAnnualAll,alUnitRows,getAL:()=>AL};', ctx);
  ctx.maxInflight = () => maxInflight;
  return ctx;
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const rowsOf = (t) => plain(t.api.alRows());
const byName = (rows, unit, name) => rows.find((r) => r.unit === unit && r.name === name);
const retry = async (t, code) => { t.api.alClick({ target: { closest: () => ({ dataset: { al: code } }) } }); while (t.api.getAL().busy) await new Promise((r) => setTimeout(r, 2)); };

(async () => {
  ok(begin > 0 && end > begin, '找得到特休總覽那一段');
  /* 1 換算（設計檔的六種）與誰要列 */
  let t = env();
  await t.api.loadAnnualAll();
  let rows = rowsOf(t);
  const v = (name) => (byName(rows, '甲店', name) || {}).v;
  eq(v('測試甲'), [56, 7, 12, 1.5, 44, 5.5], '正職 days7／used12／left44 → 56(7)、12(1.5)、44(5.5)');
  eq(v('測試乙'), [24, 3, 2.5, 0.3, 21.5, 2.7], '正職 days3／used2.5／left21.5 → 24(3)、2.5(0.3)、21.5(2.7)');
  eq(v('測試丙'), [56, 7, 60, 7.5, -4, -0.5], '休超過 → 照實負數');
  eq(v('測試丁'), [0, 0, 0, 0, 0, 0], '未滿半年 → 0');
  eq(byName(rows, '甲店', '測試丁').note, '未滿半年', '未滿半年有備註');
  eq([v('計時戊'), byName(rows, '甲店', '計時戊').type], [[13.8, 1.7, 0, 0, 13.8, 1.7], '計時'], '投保計時：額度＝剩餘＋已用，標「計時」');
  eq([v('到職缺'), byName(rows, '甲店', '到職缺').note], [['—', '—', '—', '—', '—', '—'], '缺到職日或讀不到'], '正職 null → —＋備註，不是 0');
  eq([byName(rows, '甲店', '投保缺到職').type, v('投保缺到職')[4]], ['計時', '—'], '投保計時但後端 null → 照列、顯示 —');
  eq(['停用人', '離職人', 'ISO離職', '未投保計時'].map((nm) => !!byName(rows, '甲店', nm)), [false, false, false, false], '停用、已離職（含 UTC 寫法的昨天 12/29）、未投保計時不列');
  ok(byName(rows, '甲店', '今天走'), '離職日是今天 → 還列');
  eq(byName(rows, '丙店', '沒有啟用中的同仁').kind, 'empty', '沒有啟用中的人 → 不是失敗、單位不消失');
  /* 2 跨店同名 */
  eq([byName(rows, '甲店', '測試甲').note, byName(rows, '乙店', '測試甲').note], ['另在乙店也有同名', '另在甲店也有同名'], '跨店同名：兩列都在、各自標註');
  eq(rows.filter((r) => r.name === '測試甲').map((r) => r.v[4]), [44, 80], '同名不合併、不加總');
  t.els.alStore.value = 'BB';
  eq(byName(rowsOf(t), '乙店', '測試甲').note, '另在甲店也有同名', '篩一個單位仍標得出同名');
  t.els.alStore.value = '';
  /* 3 排序 */
  t.els.alSort.value = 'desc';
  let l = rowsOf(t).filter((r) => r.kind === 'row').map((r) => r.v[4]);
  eq(l.slice(0, 3), [104, 80, 56], '剩餘多到少');
  eq(l.slice(-3), [-4, '—', '—'], '多到少：負數在數字最後、「—」墊底');
  t.els.alSort.value = 'asc';
  l = rowsOf(t).filter((r) => r.kind === 'row').map((r) => r.v[4]);
  eq([l[0], l[1], l.slice(-2)], [-4, 0, ['—', '—']], '剩餘少到多：「—」仍墊底');
  t.els.alSort.value = '';
  /* 4 讀取行為 */
  eq([...new Set(t.posts.map((p) => p.action))].sort(), ['payroll_annual_left', 'payroll_master_get'], '只送兩支讀取，沒有 payroll_month、沒有任何寫入');
  eq(t.maxInflight(), 2, '同時最多兩支（一次一個單位）');
  eq(t.posts.map((p) => p.store), ['AA', 'AA', 'BB', 'BB', 'CC', 'CC'], '依序一個單位一個單位');
  ok(t.els.alXlsxBtn.disabled === false && /已讀 3／3 個單位・以 2026-12 計算/.test(t.els.alStat.innerHTML), '讀完：匯出可按、寫出月份與進度');
  ok(t.els.alBody.innerHTML.includes('class="al-neg"') && t.els.alBody.innerHTML.includes('-4 H'), '負數紅字');

  /* 5 匯出＝畫面 */
  t.els.alStore.value = 'BB'; t.els.alSort.value = 'asc';
  await t.api.exportAnnualAll();
  let f = t.files[0];
  ok(/^同仁剩餘特休_20261230_1000\.xlsx$/.test(f.name), '檔名帶日期時間：' + f.name);
  eq(f.aoa.slice(0, 4), [['資料時間', '2026-12-30 10:00'], ['計算月份', '2026-12'], ['篩選', '乙店'], ['排序', '剩餘少到多']], '檔頭：資料時間、月份、篩選、排序');
  eq(f.aoa[4], ['單位', '姓名', '型態', '額度(小時)', '額度(天)', '已用(小時)', '已用(天)', '剩餘(小時)', '剩餘(天)', '備註'], '欄名');
  eq(f.aoa.slice(5), [['乙店', '測試甲', '正職', 80, 10, 0, 0, 80, 10, '另在甲店也有同名'], ['乙店', "'=1+1", '正職', 112, 14, 8, 1, 104, 13, '']], '列＝畫面同篩選同排序；=1+1 補引號不變公式');
  const html = t.els.alBody.innerHTML;
  t.els.alStore.value = 'BB';
  ok(html.length > 0, '畫面有表');

  /* 6 一個單位失敗：各種壞法 */
  const bads = {
    '回 ok:false': { ok: false, error: 'server_error' },
    '逾時': { ok: false, error: 'timeout' },
    '回別的單位': { ok: true, store: 'AA', ym: '2026-12', annual: {} },
    '沒有 annual': { ok: true, store: 'BB', ym: '2026-12' },
    '月份格式不對': { ok: true, store: 'BB', ym: '', annual: {} },
    '數字不是數字': { ok: true, store: 'BB', ym: '2026-12', annual: { b1: { days: 7, used_h: null, left_h: 56, left_days: 7 } } },
    'read_bad 非空': { ok: true, store: 'BB', ym: '2026-12', annual: WORLD().BB.annual, read_bad: ['clockerr|BB|leave'] },
    'read_bad 物件': { ok: true, store: 'BB', ym: '2026-12', annual: WORLD().BB.annual, read_bad: { leave: true } },
  };
  for (const [name, resp] of Object.entries(bads)) {
    const e = env({ over: { 'payroll_annual_left:BB': resp } });
    await e.api.loadAnnualAll();
    const r = rowsOf(e);
    eq([r[0].unit, r[0].name, r[0].v, r.filter((x) => x.unit === '乙店').length, r.filter((x) => x.unit === '甲店').length > 0],
      ['乙店', '讀取失敗', Array(6).fill('讀取失敗'), 1, true], name + ' → 乙店整列「讀取失敗」置頂、不是 0，別的單位照常');
  }
  { const e = env({ over: { 'payroll_master_get:BB': { ok: false, error: 'x' } } }); await e.api.loadAnnualAll(); eq(rowsOf(e)[0].kind, 'fail', '名單那支失敗 → 同樣整個單位讀取失敗'); }
  { const e = env({ over: { 'payroll_annual_left:BB': { ok: true, store: 'BB', ym: '2026-12', annual: WORLD().BB.annual, read_bad: [] } } }); await e.api.loadAnnualAll(); ok(!rowsOf(e).some((r) => r.kind === 'fail'), 'read_bad 空陣列 → 正常'); }

  /* 7 失敗時的畫面與匯出；重試 */
  t = env({ over: { 'payroll_annual_left:BB': { ok: false, error: 'x' } } });
  await t.api.loadAnnualAll();
  ok(/乙店<\/b><\/td><td colspan="3"><span class="al-bad">讀取失敗/.test(t.els.alBody.innerHTML) && t.els.alBody.innerHTML.includes('data-al="BB"'), '畫面：讀取失敗＋重試鈕');
  ok(t.els.alStat.innerHTML.includes('1 個單位讀取失敗'), '狀態列寫失敗家數');
  t.els.alStore.value = 'AA';
  await t.api.exportAnnualAll();
  f = t.files[0];
  ok(f.name.startsWith('【不完整】同仁剩餘特休_'), '檔名標【不完整】（就算篩的那家成功）：' + f.name);
  eq(f.aoa[0], ['不完整資料：以下單位讀取失敗 — 乙店'], '第一列寫明哪個單位');
  t.els.alStore.value = '';
  await t.api.exportAnnualAll();
  eq(t.files[1].aoa.find((r) => r[0] === '乙店'), ['乙店', '讀取失敗', '讀取失敗', '讀取失敗', '讀取失敗', '讀取失敗', '讀取失敗', '讀取失敗', '讀取失敗', ''], '失敗單位逐格「讀取失敗」');
  delete t.over['payroll_annual_left:BB'];
  const before = t.posts.length;
  await retry(t, 'BB');
  eq([t.posts.length - before, t.posts.slice(before).map((p) => p.store)], [2, ['BB', 'BB']], '重試只重讀那一個單位');
  ok(!rowsOf(t).some((r) => r.kind === 'fail') && byName(rowsOf(t), '乙店', '測試甲'), '重試成功後恢復');

  /* 8 讀取中不能匯出；切走停下、切回接著讀 */
  t = env();
  t.onPost = (a, s) => { if (s === 'AA') t.tabOn = false; };
  const p = t.api.loadAnnualAll();
  await new Promise((r) => setTimeout(r, 0));
  await t.api.exportAnnualAll();
  eq(t.files.length, 0, '讀取中匯出不動作');
  await p;
  eq([t.posts.map((x) => x.store), t.els.alXlsxBtn.disabled], [['AA', 'AA'], true], '離開分頁：不送下一個單位、匯出停用');
  ok(t.els.alStat.innerHTML.startsWith('讀取中・已讀 1／3'), '狀態列寫讀到哪');
  await t.api.exportAnnualAll();
  eq(t.files.length, 0, '沒讀完不能匯出');
  t.onPost = null; t.tabOn = true;
  await t.api.alRun();
  eq([t.posts.length, t.els.alXlsxBtn.disabled], [6, false], '切回來接著讀完、不重讀已讀的');

  /* 9 跨月 */
  t = env();
  t.onPost = (a, s) => { if (s === 'BB') t.ymNow = '2027-01'; };
  await t.api.loadAnnualAll();
  eq([t.api.getAL().ym, t.posts.filter((x) => x.store === 'AA').length, rowsOf(t).some((r) => r.kind === 'fail')], ['2027-01', 4, false], '讀到一半跨月 → 整份重讀，不混兩個月');
  t = env({ over: { 'payroll_annual_left:BB': { ok: true, store: 'BB', ym: '2026-11', annual: WORLD().BB.annual } } });
  await t.api.loadAnnualAll();
  eq([rowsOf(t)[0].unit, rowsOf(t)[0].kind], ['乙店', 'fail'], '某單位一直回別的月份 → 重來一次後標讀取失敗（不無限重讀）');

  /* 10 權限：有門市範圍的人不送任何請求、匯出不動作 */
  t = env({ scope: ['AA'] });
  await t.api.loadAnnualAll(); await t.api.alRun(); await t.api.exportAnnualAll();
  eq([t.posts.length, t.files.length], [0, 0], '有門市範圍：零請求、零匯出');

  /* 11 姓名與單位名一律跳脫 */
  const w = WORLD(); w.BB.master = [emp('b1', '<img src=x onerror=1>')];
  t = env({ world: w });
  await t.api.loadAnnualAll();
  ok(!t.els.alBody.innerHTML.includes('<img') && t.els.alBody.innerHTML.includes('&lt;img'), '姓名跳脫');

  /* 12 真的 Payroll.gs：門市範圍守門＋端點數字接上本頁換算 */
  const KEY = 'test-admin-key';
  const master = [{ emp_id: 'E1', name: '測試甲', store: 'SSLGF', active: 'true', is_full_time: 'true', hire_date: '2024-03-01', leave_date: '', labor_ins: 500 }];
  const s = load({ data: { master, input: [], run: [], item: [] }, clock: { SSLGF: { leave: [{ '姓名': '測試甲', '假別': '特休', '日期': '2026-06-10', '時數': 12 }] } }, today: '2026-12-30' });
  vm.runInContext(`CONFIG.ADMIN_KEY = ${JSON.stringify(KEY)};`, s);
  const guard = (sc, store) => { const r = s.call('payScopeGuard_', 'payroll_annual_left', { scope: sc, store }); return r ? r.error : null; };
  eq([guard(['CF'], 'SSLGF'), guard([], 'SSLGF'), guard(['CF'], 'CF'), guard('*', 'SSLGF')], ['scope_forbidden', 'scope_forbidden', null, null], '後端：範圍外／空範圍擋下，範圍內與 * 放行');
  eq(s.call('handlePayrollAnnualLeft', { store: 'SSLGF' }).error, 'unauthorized', '後端：沒金鑰 → unauthorized');
  const a = plain(s.call('handlePayrollAnnualLeft', { admin_key: KEY, store: 'SSLGF', ym: '2026-12' }));
  const got = t.api.alUnitRows('SSLGF', a, { ok: true, store: 'SSLGF', master }, '2026-12-30');
  eq(plain(got[0].v), [80, 10, 12, 1.5, 68, 8.5], '真端點（滿兩年 10 天、休 12H）→ 80、12、68');
  const info = plain(s.call('payAnnualInfo', '2026-12', 'SSLGF')).E1;
  eq([got[0].v[0], got[0].v[2], got[0].v[4]], [info.quota_h, info.used_h, info.left_h], '跟薪資頁用的 payAnnualInfo 同數字');

  console.log(`\n${pass} 通過、${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})();
