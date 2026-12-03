// LINE 薪資明細：調過單位、舊主檔停用的同仁看不到已鎖定月份（2026-12-03）。
// 用九店世界（真函式＋真薪資模組）跑：同一支 LINE 綁多個帳號時挑哪個薪資身分、各月份的薪資單從哪個身分拿。
// 下面 OLD 是改版前（main afb860c）的三支原文：①證明原錯重現 ②只有一個身分的人新舊逐字相同。
'use strict';
const { buildWorld, cardText, R, H, SS } = require('./helpers/gs-world');
const { check, done, T } = H;

const OLD = `
lineHubPayPickFresh_ = function (userId) {
  var hits = [];
  var idx = null, hubOf = null, mineIdx = null;
  try { idx = lineHubIdx_(); } catch (e) { idx = null; }
  if (idx && idx.m[String(userId)]) { mineIdx = idx.m[String(userId)]; hubOf = lineHubPayHubMap_(); }
  payStoreList().forEach(function (s) {
    var code = String(s.code), rs = [];
    var hc = hubOf ? hubOf(s) : null;
    if (hc !== null) {
      mineIdx.forEach(function (x) { if (String(x.c) === hc && x.v) hits.push({ me: { emp_id: x.e, name: x.n }, store: code }); });
      return;
    }
    try { rs = payClockRead(code, 'roster'); } catch (e) { return; }
    rs.forEach(function (r) {
      if (lineHubCanView_(r) && r.line_user_id && String(r.line_user_id) === String(userId)) hits.push({ me: r, store: code });
    });
  });
  if (!hits.length) return null;
  var masterStore = {};
  payRead('master').forEach(function (m) { masterStore[String(m.emp_id)] = String(m.store || ''); });
  var pick = hits.filter(function (h) { return masterStore[String(h.me.emp_id)] !== undefined; })[0] || hits[0];
  return pick;
};
lineHubPayslipLite_ = function (pick, ym) {
  var mm = payMineMaster_(pick.me, pick.store);
  var st = payStore((mm && mm.store) || pick.store);
  var run = payRead('run').filter(function (r) {
    return String(r.ym) === ym && String(r.emp_id) === String(pick.me.emp_id) && payStore(r.store) === st;
  })[0];
  if (!run || String(run.status) !== 'final') return { ok: true, ym: ym, name: pick.me.name, ready: false, message: run ? '本月薪資結算中，尚未定案' : '本月薪資尚未結算' };
  var items = payRead('item').filter(function (i) {
    return String(i.ym) === ym && String(i.emp_id) === String(pick.me.emp_id) && payStore(i.store) === st;
  });
  return { ok: true, ym: ym, name: pick.me.name, ready: true, result: payRunItemsToResult(run, items), payday: payConfig().payday };
};
lineHubPayFinalMonths_ = function (pick) {
  var mm = payMineMaster_(pick.me, pick.store);
  var st = payStore((mm && mm.store) || pick.store), seen = {};
  return payRead('run').filter(function (r) {
    return String(r.emp_id) === String(pick.me.emp_id) && payStore(r.store) === st && String(r.status) === 'final' && /^\\d{4}-\\d{2}$/.test(String(r.ym));
  }).map(function (r) { return String(r.ym); })
    .filter(function (y) { if (seen[y]) return false; seen[y] = true; return true; })
    .sort().reverse().slice(0, LINE_HUB_PAY_MONTHS);
};`;

const PAYSTORES = [
  { code: 'SSLGF', name: '小辛辣 新竹光復', clock_ss_id: '', active: 'true', sort: 1, brand: 'sxl' },
  { code: 'MZTJS', name: '墨竹亭 金山', clock_ss_id: SS('mztjs'), active: 'true', sort: 3, brand: 'mzt' },
  { code: 'MZTGF', name: '墨竹亭 光復', clock_ss_id: SS('mztgf'), active: 'true', sort: 4, brand: 'mzt' },
  { code: 'MZTLZL', name: '墨竹亭 六張犁', clock_ss_id: SS('mztlzl'), active: 'true', sort: 5, brand: 'mzt' },
  { code: 'SSLHQ', name: '總部甲', clock_ss_id: SS('hq'), active: 'true', sort: 6, brand: '' },   // 三個薪資單位共用總部打卡表
  { code: 'MZTHQ', name: '總部乙', clock_ss_id: SS('hq'), active: 'true', sort: 7, brand: '' },
  { code: 'HQ', name: '總部丙', clock_ss_id: SS('hq'), active: 'true', sort: 0, brand: '' },
];
const MH = ['emp_id', 'name', 'is_full_time', 'base', 'hire_date', 'active', 'store'];
const RH = ['ym', 'emp_id', 'name', 'is_full_time', 'gross', 'deduction', 'net', 'status', 'store'];
const IH = ['ym', 'emp_id', 'item_type', 'item_key', 'item_label', 'qty', 'rate', 'amount', 'source', 'memo', 'store'];
const M = (emp_id, name, store, active, ft) => ({ emp_id, name, store, active: active !== false, is_full_time: ft !== false, base: 30000, hire_date: '2024-01-01' });
const run = (ym, emp_id, name, store, net, status) => ({ ym, emp_id, name, store, net, gross: net, deduction: 0, is_full_time: true, status: status || 'final' });
const NOW = T('2026-12-03T14:00:00');

/** o: rosters, master, runs, now；old＝換成改版前的三支 */
function world(o, old) {
  const w = buildWorld({ now: o.now || NOW, payroll: true, payStores: PAYSTORES, rosters: o.rosters });
  const put = (nm, h, rows) => w.addSheet('', nm, [h].concat((rows || []).map((r) => h.map((k) => (r[k] === undefined ? '' : r[k])))));
  put('payroll_master', MH, o.master);
  put('payroll_run', RH, o.runs);
  put('payroll_item', IH, (o.runs || []).map((r) => ({ ym: r.ym, emp_id: r.emp_id, store: r.store, item_type: 'earning', item_key: 'base', item_label: '底薪', amount: r.net })));
  if (old) w.hub.run(OLD);
  w.reset = () => w.hub.run('PAY_READ_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {};');
  w.clear = () => { Object.keys(w.hub.cache).forEach((k) => delete w.hub.cache[k]); w.reset(); };
  w.pick = (u) => { w.clear(); return JSON.parse(w.hub.run('JSON.stringify(lineHubPayPickFresh_("' + u + '"))')); };
  w.card = (u, ym) => { w.reset(); return w.hub.run('JSON.stringify(lineHubPayCard_("' + u + '"' + (ym ? ',"' + ym + '"' : '') + '))'); };
  return w;
}
const net = (card) => { const m = /NT\$ ([\d,]+)/.exec(card); return m ? Number(m[1].replace(/,/g, '')) : null; };
const title = (card) => { const t = cardText(JSON.parse(card)); const m = /(\d+) 月薪資/.exec(t); return m ? Number(m[1]) : t; };
const months = (card) => { const s = []; card.replace(/"text":"薪資明細 (\d{4}-\d{2})"/g, (_, y) => s.push(y)); return s; };
const modes = [['對照表命中', () => {}], ['對照表不能用（逐店讀名冊）', (w) => w.hub.run('lineHubIdx_ = function () { return null; };')]];

console.log('════ 1. 原錯：金山舊主檔停用、墨竹亭光復新主檔使用中 ════');
const MOVED = {
  rosters: { mztjs: [R({ emp_id: 'J01', name: '測試甲', key: 'K1', line_user_id: 'U1' })], mztgf: [R({ emp_id: 'G04', name: '測試甲', key: 'K2', line_user_id: 'U1' })] },
  master: [M('J01', '測試甲', 'MZTJS', false), M('G04', '測試甲', 'MZTGF')],
  runs: [run('2026-11', 'G04', '測試甲', 'MZTGF', 31000)],
};
{
  const c = world(MOVED, true).card('U1');
  check('1-舊', '改版前：顯示 12 月尚未定案、沒有月份可選（重現原錯）', [title(c), net(c), months(c)], [12, null, []]);
}
modes.forEach(([nm, off], i) => {
  const w = world(MOVED); off(w);
  check('1-' + i + 'a', nm + '：挑到使用中主檔的帳號', [w.pick('U1').store, w.pick('U1').me.emp_id], ['MZTGF', 'G04']);
  const c = w.card('U1');
  check('1-' + i + 'b', nm + '：看得到 11 月薪資單', [title(c), net(c)], [11, 31000]);
  const c2 = w.card('U1');
  check('1-' + i + 'c', nm + '：第二次（每人快取命中）一樣', c2, c);
});

console.log('════ 2. 調單位：新舊身分的已鎖定月份合併；同一月兩個身分都有＝使用中主檔的 ════');
const MERGE = Object.assign({}, MOVED, { runs: [
  run('2026-09', 'J01', '測試甲', 'MZTJS', 29000), run('2026-10', 'J01', '測試甲', 'MZTJS', 12000),
  run('2026-10', 'G04', '測試甲', 'MZTGF', 18000), run('2026-11', 'G04', '測試甲', 'MZTGF', 31000), run('2026-12', 'G04', '測試甲', 'MZTGF', 1, 'draft') ] });
modes.forEach(([nm, off], i) => {
  const w = world(MERGE); off(w);
  const c = w.card('U1');
  check('2-' + i + 'a', nm + '：預設 11 月，按鈕有 10、9 月', [title(c), months(c)], [11, ['2026-10', '2026-09']]);
  check('2-' + i + 'b', nm + '：9 月＝舊工號那張', net(w.card('U1', '2026-09')), 29000);
  check('2-' + i + 'c', nm + '：10 月兩邊都有＝使用中主檔那張', net(w.card('U1', '2026-10')), 18000);
  w.clear(); w.card('U1');
  check('2-' + i + 'd', nm + '：快取命中後一樣', [net(w.card('U1', '2026-09')), net(w.card('U1', '2026-10'))], [29000, 18000]);
  // 新身分那個月還是草稿、舊身分已定案 → 給已定案的那張
  const w2 = world(Object.assign({}, MERGE, { runs: [run('2026-10', 'G04', '測試甲', 'MZTGF', 18000, 'draft'), run('2026-10', 'J01', '測試甲', 'MZTJS', 12000)] })); off(w2);
  check('2-' + i + 'e', nm + '：新身分那月是草稿、舊身分已定案 → 給已定案的', net(w2.card('U1')), 12000);
});
{
  // 改版前看得到的月份，改版後都還看得到
  const o = world(MERGE, true), n = world(MERGE), all = (w) => { const c = w.card('U1'); return ['2026-' + title(c)].concat(months(c)); };
  const before = ['2026-10', '2026-09'];
  check('2-f', '改版前看得到的是舊工號的 10、9 月', all(o), before);
  check('2-g', '改版後一個都沒少', before.every((y) => all(n).indexOf(y) >= 0), true);
  // 總部三個薪資單位共用打卡表、工號相同：舊單位停用、新單位使用中
  const w = world({ rosters: { hq: [R({ emp_id: 'H02', name: '測試乙', key: 'K1', line_user_id: 'U2' })] },
    master: [M('H02', '測試乙', 'MZTHQ', false), M('H02', '測試乙', 'HQ')], runs: [run('2026-10', 'H02', '測試乙', 'MZTHQ', 40000), run('2026-11', 'H02', '測試乙', 'HQ', 41000)] });
  check('2-h', '總部同工號換薪資單位：11 月（新單位）與 10 月（舊單位）都在', [net(w.card('U2')), net(w.card('U2', '2026-10'))], [41000, 40000]);
  const many = []; for (let i = 1; i <= 10; i++) many.push(run('2025-' + String(i).padStart(2, '0'), 'J01', '測試甲', 'MZTJS', i), run('2026-' + String(i).padStart(2, '0'), 'G04', '測試甲', 'MZTGF', 100 + i));
  check('2-i', '合併後仍最多 12 個月、新到舊', (() => { const c = world(Object.assign({}, MOVED, { runs: many })).card('U1'); return [months(c).length + 1, months(c)[0]]; })(), [12, '2026-09']);
}

console.log('════ 3. 工號跨店撞號、工號給了別人：絕不看到別人的 ════');
modes.forEach(([nm, off], i) => {
  // 甲：金山 E01（沒有主檔）＋墨竹亭光復 G04；別人在六張犁也叫 E01（使用中）
  let w = world({ rosters: { mztjs: [R({ emp_id: 'E01', name: '測試甲', key: 'K1', line_user_id: 'U1' })], mztgf: [R({ emp_id: 'G04', name: '測試甲', key: 'K2', line_user_id: 'U1' })],
      mztlzl: [R({ emp_id: 'E01', name: '測試丙', key: 'K3', line_user_id: 'U3' })] },
    master: [M('E01', '測試丙', 'MZTLZL'), M('G04', '測試甲', 'MZTGF')], runs: [run('2026-10', 'E01', '測試丙', 'MZTLZL', 99999), run('2026-11', 'G04', '測試甲', 'MZTGF', 31000)] }); off(w);
  check('3-' + i + 'a', nm + '：別店同工號的主檔不算甲的；只看得到自己的 11 月', [net(w.card('U1')), months(w.card('U1'))], [31000, []]);
  check('3-' + i + 'b', nm + '：丙自己照樣看得到', net(w.card('U3')), 99999);
  // 甲離職過的總部工號 H14 後來給了別人（同店同工號、姓名不同）：兩種順序都不可以看到
  ['SSLGF 在前', '只剩那個帳號'].forEach((t, k) => {
    const ro = { hq: [R({ emp_id: 'H14', name: '測試甲', key: 'K1', line_user_id: 'U1', active: 'FALSE', removed_at: '2026-11-25T10:00:00+08:00' })] };
    if (!k) ro[''] = [R({ emp_id: 'E02', name: '測試甲', key: 'K2', line_user_id: 'U1' })];
    w = world({ rosters: ro, master: [M('E02', '測試甲', 'SSLGF'), M('H14', '測試丁', 'MZTHQ')],
      runs: [run('2026-11', 'H14', '測試丁', 'MZTHQ', 88888), run('2026-10', 'H14', '測試丁', 'SSLHQ', 77777), run('2026-09', 'E02', '測試甲', 'SSLGF', 30000)] }); off(w);
    const all = w.card('U1') + w.card('U1', '2026-11') + w.card('U1', '2026-10') + w.card('U1', '2026-09');
    check('3-' + i + 'c' + k, nm + '／' + t + '：工號給了別人 → 看不到別人的薪資單', /88,888|77,777/.test(all), false);
    if (!k) check('3-' + i + 'd', nm + '：自己的 9 月看得到', net(w.card('U1')), 30000);
  });
});

console.log('════ 4. 只有一個身分：新舊逐字相同 ════');
{
  const cases = {
    '使用中主檔＋已定案': [[M('J01', '測試甲', 'MZTJS')], [run('2026-11', 'J01', '測試甲', 'MZTJS', 31000), run('2026-10', 'J01', '測試甲', 'MZTJS', 30000)]],
    '停用主檔': [[M('J01', '測試甲', 'MZTJS', false)], [run('2026-11', 'J01', '測試甲', 'MZTJS', 31000)]],
    '主檔掛在別店（同工號同姓名）': [[M('J01', '測試甲', 'MZTGF')], [run('2026-11', 'J01', '測試甲', 'MZTGF', 31000)]],
    '沒有主檔、沒有薪資單': [[], []],
    '沒有主檔、有薪資單': [[], [run('2026-11', 'J01', '測試甲', 'MZTJS', 31000)]],
    '只有草稿': [[M('J01', '測試甲', 'MZTJS')], [run('2026-12', 'J01', '測試甲', 'MZTJS', 31000, 'draft')]],
    '計時': [[M('J01', '測試甲', 'MZTJS', true, false)], [run('2026-11', 'J01', '測試甲', 'MZTJS', 31000)]],
  };
  const ros = { 在職: {}, '離職 60 天內': { active: 'FALSE', removed_at: '2026-10-10T10:00:00+08:00' }, '離職超過 60 天': { active: 'FALSE', removed_at: '2026-09-01T10:00:00+08:00' } };
  Object.keys(cases).forEach((c) => Object.keys(ros).forEach((r) => modes.forEach(([nm, off]) => {
    const o = { rosters: { mztjs: [R(Object.assign({ emp_id: 'J01', name: '測試甲', key: 'K1', line_user_id: 'U1' }, ros[r]))] }, master: cases[c][0], runs: cases[c][1] };
    const a = world(o, true), b = world(o); off(a); off(b);
    const all = (w) => { const p = w.pick('U1'); w.clear(); const x = [p, w.card('U1'), w.card('U1'), w.card('U1', '2026-10'), w.card('U1', '2026-11')];
      w.clear(); x.push(w.hubPost({ action: 'line_hub_req_init', id_token: 'TOK_U1' }), w.hubPost({ action: 'line_hub_req_quota', id_token: 'TOK_U1' }), w.hub.run('JSON.stringify(lineHubLeaveCard_("U1"))'));
      return JSON.stringify(x); };
    const ra = all(a), rb = all(b);
    check('4-' + c + '-' + r + '-' + nm, '挑選、薪資卡、申請頁、額度、假別卡逐字相同', rb === ra, true);
    if (c === '使用中主檔＋已定案') check('4-60-' + r + '-' + nm, r + '：' + (r === '離職超過 60 天' ? '看不到' : '看得到'), net(b.card('U1')), r === '離職超過 60 天' ? null : 31000);
  })));
}

console.log('════ 5. 兩個身分、離職 60 天內；都沒有使用中主檔＝照現行順序 ════');
modes.forEach(([nm, off], i) => {
  const left = (d) => ({ active: 'FALSE', removed_at: d });
  const o = (dj, dg) => ({ rosters: { mztjs: [R(Object.assign({ emp_id: 'J01', name: '測試甲', key: 'K1', line_user_id: 'U1' }, left(dj)))], mztgf: [R(Object.assign({ emp_id: 'G04', name: '測試甲', key: 'K2', line_user_id: 'U1' }, left(dg)))] },
    master: [M('J01', '測試甲', 'MZTJS', false), M('G04', '測試甲', 'MZTGF', false)], runs: [run('2026-10', 'J01', '測試甲', 'MZTJS', 29000), run('2026-11', 'G04', '測試甲', 'MZTGF', 31000)] });
  const IN = '2026-11-30T10:00:00+08:00', OUT = '2026-09-01T10:00:00+08:00';
  let w = world(o(IN, IN)), old = world(o(IN, IN), true); off(w); off(old);
  check('5-' + i + 'a', nm + '：都停用 → 挑選順序同改版前', [w.pick('U1').store, w.pick('U1').me.emp_id], [old.pick('U1').store, old.pick('U1').me.emp_id]);
  check('5-' + i + 'b', nm + '：兩邊月份都看得到', [net(w.card('U1')), net(w.card('U1', '2026-10'))], [31000, 29000]);
  w = world(o(OUT, IN)); off(w);
  check('5-' + i + 'c', nm + '：舊帳號離職超過 60 天 → 那邊的月份不給看', [net(w.card('U1')), months(w.card('U1')), net(w.card('U1', '2026-10'))], [31000, [], null]);
  w = world(o(OUT, OUT)); off(w);
  check('5-' + i + 'd', nm + '：都超過 60 天 → 沒有身分', w.pick('U1'), null);
});

console.log('════ 6. 額度、補休、申請頁跟著使用中主檔走；快取鍵 ════');
{
  const o = Object.assign({}, MOVED, { master: [M('J01', '測試甲', 'MZTJS', false, false), M('G04', '測試甲', 'MZTGF')] });
  const q = (w) => { w.clear(); return w.hubPost({ action: 'line_hub_req_quota', id_token: 'TOK_U1' }); };
  const a = q(world(o, true)), w = world(o), b = q(w);
  check('6-a', '舊主檔計時停用、新主檔正職：改版前當計時（ft=false、補休不給）→ 改版後當正職', [a.ft, a.comp.allowed, b.ft, b.comp.allowed], [false, false, true, true]);
  check('6-b', '假別額度：改版前沒有 → 改版後有', [a.quota.length, b.quota.length > 0], [0, true]);
  w.card('U1');
  const k = () => Object.keys(w.hub.cache).filter((x) => /^lhp/.test(x)).sort();
  check('6-c', '快取用新鍵（不沿用改版前的 lhp2／lhpa）', k(), ['lhp3:U1', 'lhpb:U1']);
  w.hub.run('lineHubForget_("U1")');
  check('6-d', 'lineHubForget_ 清得掉', k(), []);
  w.hub.run('CacheService.getScriptCache().put("lhp2:U1", JSON.stringify({ me: { emp_id: "J01", name: "測試甲" }, store: "MZTJS" }), 300)');
  check('6-e', '上線當下留著改版前的快取 → 不採用', net(w.card('U1')), 31000);
}

console.log('════ 7. 讀表次數不增加 ════');
{
  const cnt = (w) => { let n = 0; const f = w.hub.sb.readSheetAsObjects; w.clear(); w.hub.sb.readSheetAsObjects = (s) => { n++; return f(s); }; w.hub.run('lineHubPayCard_("U1")'); return n; };
  const one = { rosters: { mztjs: MOVED.rosters.mztjs }, master: [M('J01', '測試甲', 'MZTJS')], runs: [run('2026-11', 'J01', '測試甲', 'MZTJS', 31000)] };
  check('7-a', '一個身分：新舊相同', cnt(world(one)), cnt(world(one, true)));
  check('7-b', '兩個身分：跟一個身分時相同（同一個請求每張分頁只讀一次）', cnt(world(MERGE)), cnt(world(one)));
}

console.log('════ 8. 同店同工號換過人、主檔已改成現任：前一位已鎖定的月份不給現任看 ════');
modes.forEach(([nm, off], i) => {
  const one = (o) => { const w = world(Object.assign({ rosters: { mztgf: [R({ emp_id: 'G04', name: '測試甲', key: 'K2', line_user_id: 'U1' })] }, master: [M('G04', '測試甲', 'MZTGF')] }, o)); off(w); return w; };
  const g = (ym, name, n, st) => run(ym, 'G04', name, 'MZTGF', n, st);
  // 前一位的 11 月比本人的 10 月新：不可以變成預設月份，也不可以出現在按鈕、打得開
  let w = one({ runs: [g('2026-11', '測試丁', 88888), g('2026-10', '測試甲', 30000), g('2026-09', '測試丁', 77777), g('2026-08', '測試甲', 29000)] });
  check('8-' + i + 'a', nm + '：預設＝本人的 10 月，按鈕只有本人的 8 月', [title(w.card('U1')), net(w.card('U1')), months(w.card('U1'))], [10, 30000, ['2026-08']]);
  check('8-' + i + 'b', nm + '：指定前一位的月份也打不開', [net(w.card('U1', '2026-11')), net(w.card('U1', '2026-09')), /88,888|77,777/.test(w.card('U1') + w.card('U1', '2026-11') + w.card('U1', '2026-09'))], [null, null, false]);
  w = one({ runs: [g('2026-11', '測試丁', 88888)] });
  check('8-' + i + 'c', nm + '：只有前一位的月份＝沒有已定案的薪資單', [title(w.card('U1')), net(w.card('U1')), months(w.card('U1'))], [12, null, []]);
  // 同一個月，本人的在另一個身分底下
  w = one({ rosters: MOVED.rosters, master: MOVED.master, runs: [g('2026-11', '測試丁', 88888), run('2026-11', 'J01', '測試甲', 'MZTJS', 29000)] });
  check('8-' + i + 'd', nm + '：同一個月前一位在新工號、本人在舊工號 → 給本人那張', net(w.card('U1')), 29000);
  // 單張薪資單（payMyPayslipFor_ 那條）
  const slip = (runs) => { const x = one({ runs }); x.clear(); return JSON.parse(x.hub.run('JSON.stringify(lineHubPayslipFor_("U1"))')); };
  const bad = slip([g('2026-12', '測試丁', 88888)]), good = slip([g('2026-12', '測試甲', 31000)]);
  check('8-' + i + 'e', nm + '：單張薪資單：前一位的不給、本人的照給；假別額度照樣回', [bad.ready, bad.result, /88888/.test(JSON.stringify(bad)), JSON.stringify(bad.leave_quota) === JSON.stringify(good.leave_quota), good.ready, good.result.net], [false, undefined, false, true, true, 31000]);
  // 姓名有全形、半形空白＝同一個人；列上沒有姓名＝看主檔
  w = world({ rosters: { mztgf: [R({ emp_id: 'G04', name: '測試　甲', key: 'K2', line_user_id: 'U1' })] }, master: [M('G04', '測 試甲', 'MZTGF')], runs: [g('2026-11', '測試甲　', 31000), g('2026-10', '測試 甲', 30000)] }); off(w);
  check('8-' + i + 'f', nm + '：姓名含全形、半形空白仍是本人', [net(w.card('U1')), net(w.card('U1', '2026-10'))], [31000, 30000]);
  check('8-' + i + 'g', nm + '：薪資列沒有姓名：有主檔看得到、沒有主檔看不到', [net(one({ runs: [g('2026-11', '', 31000)] }).card('U1')), net(one({ master: [], runs: [g('2026-11', '', 31000)] }).card('U1'))], [31000, null]);
});

console.log('════ 9. 挑身分的細節 ════');
modes.forEach(([nm, off], i) => {
  const r = (emp_id, k) => R({ emp_id, name: '測試甲', key: k, line_user_id: 'U1' });
  // 沒有使用中主檔：排前面的帳號沒有主檔 → 用有（停用）主檔的
  let w = world({ rosters: { '': [r('E09', 'K1')], mztjs: [r('J01', 'K2')] }, master: [M('J01', '測試甲', 'MZTJS', false)], runs: [] }); off(w);
  check('9-' + i + 'a', nm + '：都沒有使用中主檔 → 要有主檔的那個', w.pick('U1').me.emp_id, 'J01');
  // 三個身分：挑中光復；另外兩個同一個月都定案 → 使用中的優先（停用的排在前面的店）
  w = world({ rosters: { '': [r('E02', 'K1')], mztjs: [r('J01', 'K2')], mztgf: [r('G04', 'K3')] }, master: [M('E02', '測試甲', 'SSLGF'), M('J01', '測試甲', 'MZTJS', false), M('G04', '測試甲', 'MZTGF')],
    runs: [run('2026-09', 'J01', '測試甲', 'MZTJS', 11111), run('2026-09', 'G04', '測試甲', 'MZTGF', 22222)] }); off(w);
  check('9-' + i + 'b', nm + '：其他身分同一個月都定案 → 使用中的優先', [w.pick('U1').me.emp_id, net(w.card('U1'))], ['E02', 22222]);
  // 主檔的使用中欄是字串
  w = world(Object.assign({}, MOVED, { master: [Object.assign(M('J01', '測試甲', 'MZTJS'), { active: 'FALSE' }), Object.assign(M('G04', '測試甲', 'MZTGF'), { active: 'TRUE' })] })); off(w);
  check('9-' + i + 'c', nm + "：使用中欄是字串 'TRUE'／'FALSE'", w.pick('U1').me.emp_id, 'G04');
  // 別店同工號是別人（正職、使用中）；本人在自己店沒有主檔
  w = world({ rosters: { mztjs: [r('E01', 'K1')], mztlzl: [R({ emp_id: 'E01', name: '測試丙', key: 'K3', line_user_id: 'U3' })] },
    master: [M('E01', '測試丙', 'MZTLZL')], runs: [run('2026-11', 'E01', '測試甲', 'MZTJS', 31000), run('2026-11', 'E01', '測試丙', 'MZTLZL', 99999)] }); off(w);
  check('9-' + i + 'd', nm + '：別店同工號的主檔不會害本人的帳號被當成別人的', net(w.card('U1')), 31000);
  w.clear();
  check('9-' + i + 'e', nm + '：補休帳不拿別店同工號的主檔來算', JSON.parse(w.hub.run('JSON.stringify(lineHubCompFor_("U1"))')), { allowed: false, known: false });
  w.clear();
  check('9-' + i + 'f', nm + '：補休帳（本人有主檔）照算', JSON.parse(w.hub.run('JSON.stringify(lineHubCompFor_("U3"))')).allowed, true);
});
done();
