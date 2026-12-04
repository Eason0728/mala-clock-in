/* 跨店支援成本兩邊顯示＋派出店鎖月擋項（2026-12-03 主管定案「乙」、Q1–Q4 甲；原文見 _brain_out/xsup-cost-design-1203/design.md）
 *   被支援門市加（他店支援人力成本／轉入）、派出門市扣（支援他店／轉出），集團合計不變。
 *   兩邊同一份資料：派出門市已鎖＝鎖定時存的請款明細；未鎖＝派出門市目前草稿存的請款，標「暫估」。
 *   鎖月擋項：②支援那天主管沒核定、③打卡帳號對照沒確認、④支援列沒填門市，在派出門市鎖月時擋；①派出門市還沒鎖只提示。
 * 本檔：§1 design.md 七組手算對照；§2 不變式（任意鎖月順序、互相支援、截斷快照、沒快照、草稿事後變動，集團加總互相抵銷、兩邊逐對同數）；
 *       §3 一邊鎖了另一邊時數才變（數字照鎖定、兩邊同一則差額提示）；§4 擋項函式（開關開／關／填錯值、四種漏法）；§5 費率表；§6 前端呈現與可見字串。
 * 全部虛構姓名、工號、金額。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const V = require('./helpers/payroll-vm.js');
const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
let pass = 0, fail = 0;
const chk = (n, g, w) => { const a = JSON.stringify(g), b = JSON.stringify(w), ok = a === b; ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + ': ' + a + (ok ? '' : ' ← 應為 ' + b)); };
const YM = '2026-11';

const STORES = () => [
  { code: 'HQ', name: '鼎兆元總部', clock_ss_id: 'ck-hq', active: 'true', support_group: '*' },
  { code: 'MZTHQ', name: '墨竹亭總部', clock_ss_id: 'ck-hq', active: 'true', support_group: 'mzt' },
  { code: 'MZTGF', name: '墨竹亭光復', clock_ss_id: 'ck-gf', active: 'true', support_group: 'mzt' },
  { code: 'MZTJS', name: '墨竹亭金山', clock_ss_id: 'ck-js', active: 'true', support_group: 'mzt' },
  { code: 'MZTLZL', name: '墨竹亭六張犁', clock_ss_id: 'ck-lzl', active: 'true', support_group: 'mzt' },
  { code: 'SSLGF', name: '小辛辣光復', clock_ss_id: '', active: 'true', support_group: 'sxl' },
];
const EMP = (id, store, o) => V.ftEmp(Object.assign({ emp_id: id, name: '假' + id, store }, o || {}));
const MASTER = () => [EMP('Q01', 'MZTHQ'), EMP('Q02', 'MZTHQ'), EMP('G01', 'MZTGF'), EMP('J01', 'MZTJS'), EMP('L01', 'MZTLZL'), EMP('S01', 'SSLGF')];
const RATE = (st) => (['HQ', 'MZTHQ', 'SSLHQ'].indexOf(st) >= 0 ? 300 : 250);
const cents = (h, rt) => Math.round(h * rt * 100);   // 測試用：時數都是 0.25 的倍數、費率整數，乘出來剛好是分
const XS = (emp, from, code, h, o) => Object.assign({ emp_id: emp, ft: true, store: (STORES().find((s) => s.code === code) || {}).name || '', code, hours: h, rate: RATE(from), gapH: 0, gapRate: 0, amount: cents(h, RATE(from)) / 100, fixed: false, otH: 0, otAdd: 0 }, o || {});
/* 世界：runs＝{門市: {status, emps:{工號:[xsup...]}}}；snaps＝{門市: 'snap'|'none'|'trunc'|'nodetail'}（只對 final） */
function mk(runs, snaps, opt) {
  opt = opt || {};
  const run = [], snap = [];
  Object.keys(runs).forEach((st) => {
    const R = runs[st];
    Object.keys(R.emps).forEach((id) => run.push({ ym: YM, emp_id: id, store: st, status: R.status, name: '假' + id, support_hours: R.emps[id].reduce((t, x) => t + x.hours, 0), ot_info: JSON.stringify({ xsup: R.emps[id] }) }));
    const kind = (snaps || {})[st] || 'snap';
    if (R.status === 'final' && kind !== 'none') {
      const all = [].concat.apply([], Object.keys(R.emps).map((id) => R.emps[id]));
      let d = { v: 1, co_auto: {}, emp: [], sup: all };
      const sc = {}; all.forEach((x) => { if (x.code) sc[x.code] = Math.round(((sc[x.code] || 0) + x.amount) * 100) / 100; });
      d.sup_code = sc;
      if (kind === 'trunc') d = Object.assign({}, d, { sup: all.slice(0, 1), sup_trunc: all.length });
      if (kind === 'nodetail') d = null;
      snap.push({ ym: YM, store: st, detail_json: d ? JSON.stringify(d) : '', support_json: '{}' });
    }
  });
  const sb = V.load({ today: opt.today || '2026-12-03', props: opt.props || {},
    data: { run, store: STORES(), master: opt.master || MASTER(), xmap: opt.xmap || [] }, clock: opt.clock || {} });
  sb.__SNAP = snap;
  vm.runInContext('payCostSnapRows_ = function(){ return JSON.parse(JSON.stringify(__SNAP)); };', sb);
  sb.view = (st, drift) => JSON.parse(JSON.stringify(sb.call('payXsupCostView_', YM, st, !!drift)));
  return sb;
}
const C = (v) => Math.round(v * 100);
const fromOf = (v, s) => (v.in.from.find((f) => f.store === s) || null);

console.log('══ §0 改動範圍：Payroll.gs 拿掉本功能（helpers/strip-xsup-cost）後跟 afb860c 逐位元組相同 ══');
{
  let base = null;
  try { base = require('child_process').execFileSync('git', ['show', 'afb860c:apps-script/Payroll.gs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) {}
  chk('拿掉後跟 afb860c 逐位元組相同（新增的只有 XSUPCOST 區塊、三行插入、費率表）', base !== null && require('./helpers/strip-xsup-cost')(fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8')) === base, true);
}
console.log('══ §1 design.md 七組手算對照 ══');
{ // 1：總部→墨竹亭光復 84.5H×300，總部已鎖
  const w = mk({ MZTHQ: { status: 'final', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 84.5)] } } });
  const gf = w.view('MZTGF'), hq = w.view('MZTHQ');
  chk('例 1 墨竹亭光復 轉入＋25,350、總部 轉出 25,350、集團 0', [gf.in.total, hq.out.total, C(gf.in.total) - C(hq.out.total)], [25350, 25350, 0]);
  chk('例 1 轉入明細：姓名、來源單位、時數 × 費率、金額、正式', [fromOf(gf, 'MZTHQ').rows[0].name, fromOf(gf, 'MZTHQ').store_name, fromOf(gf, 'MZTHQ').rows[0].hours, fromOf(gf, 'MZTHQ').rows[0].rate, fromOf(gf, 'MZTHQ').rows[0].amount, fromOf(gf, 'MZTHQ').status], ['假Q01', '墨竹亭總部', 84.5, 300, 25350, 'final']);
}
{ // 2：金山→墨竹亭光復 38.75H×250（金山草稿）＋例 1
  const w = mk({ MZTHQ: { status: 'final', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 84.5)] } }, MZTJS: { status: 'draft', emps: { J01: [XS('J01', 'MZTJS', 'MZTGF', 38.75)] } } });
  const gf = w.view('MZTGF'), js = w.view('MZTJS');
  chk('例 2 金山 轉出 9,687.5（暫估）、墨竹亭光復 轉入合計 35,037.5', [js.out.total, js.out.status, gf.in.total], [9687.5, 'draft', 35037.5]);
  chk('例 2 金山那組標暫估（status draft）', fromOf(gf, 'MZTJS').status, 'draft');
}
{ // 3：互相支援 金山→光復 10H、光復→金山 4H（都 250）
  const w = mk({ MZTJS: { status: 'final', emps: { J01: [XS('J01', 'MZTJS', 'MZTGF', 10)] } }, MZTGF: { status: 'draft', emps: { G01: [XS('G01', 'MZTGF', 'MZTJS', 4)] } } });
  const gf = w.view('MZTGF'), js = w.view('MZTJS');
  chk('例 3 光復 ＋2,500−1,000＝＋1,500；金山 −2,500＋1,000＝−1,500；集團 0', [gf.in.total - gf.out.total, js.in.total - js.out.total, C(gf.in.total - gf.out.total + js.in.total - js.out.total)], [1500, -1500, 0]);
}
{ // 4：墨竹亭光復已鎖、總部未鎖 → 暫估 25,350
  const w = mk({ MZTGF: { status: 'final', emps: { G01: [] } }, MZTHQ: { status: 'draft', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 84.5)] } } });
  const gf = w.view('MZTGF');
  chk('例 4 暫估 25,350（總部未鎖）', [gf.in.total, fromOf(gf, 'MZTHQ').status, fromOf(gf, 'MZTHQ').store_name], [25350, 'draft', '墨竹亭總部']);
}
// 例 5 在 §3（要打卡核定資料）
{ // 6：一人單位整月 176H 支援（前端淨額，§6 驗畫面）；這裡驗後端 轉出 52,800
  const w = mk({ MZTHQ: { status: 'final', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 176)] } } });
  chk('例 6 轉出 176H×300＝52,800', w.view('MZTHQ').out.total, 52800);
}
{ // 7：取到分 38.75×250＋12.25×300
  const w = mk({ MZTJS: { status: 'final', emps: { J01: [XS('J01', 'MZTJS', 'MZTGF', 38.75)] } }, MZTHQ: { status: 'final', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 12.25)] } } });
  const gf = w.view('MZTGF');
  chk('例 7 9,687.5＋3,675＝13,362.5；兩邊逐筆同一份', [gf.in.total, w.view('MZTJS').out.total + w.view('MZTHQ').out.total], [13362.5, 13362.5]);
}

console.log('══ §2 不變式：任意鎖月順序、互相支援、截斷／沒快照、草稿事後變動 ══');
{
  let seed = 20261203;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const ST = ['MZTHQ', 'MZTGF', 'MZTJS', 'MZTLZL'], EM = { MZTHQ: ['Q01', 'Q02'], MZTGF: ['G01'], MZTJS: ['J01'], MZTLZL: ['L01'] };
  const genRows = (st, id) => {
    const out = [], k = Math.floor(rnd() * 3);
    for (let i = 0; i < k; i++) {
      const others = ST.filter((x) => x !== st), r = rnd();
      const code = r < 0.07 ? '' : others[Math.floor(rnd() * others.length)];
      out.push(XS(id, st, code, Math.round(rnd() * 60 * 4) / 4));
    }
    return out;
  };
  const V2 = { sum: 0, pair: 0, steps: 0, est: 0, kinds: {} };
  for (let it = 0; it < 300; it++) {
    const runs = {}, snaps = {};
    ST.forEach((st) => { if (rnd() < 0.1) return; runs[st] = { status: 'draft', emps: {} }; EM[st].forEach((id) => { runs[st].emps[id] = genRows(st, id); }); });
    const order = Object.keys(runs).sort(() => rnd() - 0.5);
    for (let step = 0; step <= order.length; step++) {
      if (step > 0) { const s = order[step - 1]; runs[s].status = 'final'; snaps[s] = ['snap', 'snap', 'snap', 'none', 'trunc'][Math.floor(rnd() * 5)]; V2.kinds[snaps[s]] = (V2.kinds[snaps[s]] || 0) + 1; }
      // 還沒鎖的店草稿事後變動（重算了）
      Object.keys(runs).forEach((s) => { if (runs[s].status === 'draft' && rnd() < 0.3) EM[s].forEach((id) => { runs[s].emps[id] = genRows(s, id); }); });
      const w = mk(runs, snaps), views = {};
      ST.forEach((s) => { views[s] = w.view(s); });
      V2.steps++;
      const so = ST.reduce((t, s) => t + C(views[s].out.total), 0), si = ST.reduce((t, s) => t + C(views[s].in.total), 0);
      if (so !== si) V2.sum++;
      ST.forEach((S) => ST.forEach((X) => {
        if (S === X) return;
        const outSX = views[S].out.rows.filter((r) => r.to === X).reduce((t, r) => t + C(r.amount), 0);
        const g = fromOf(views[X], S), inSX = g ? C(g.total) : 0;
        if (outSX !== inSX) V2.pair++;
        if (g && g.status !== (runs[S] ? runs[S].status : 'none')) V2.pair++;   // 暫估標記跟派出門市的鎖定狀態一致
        if (g && g.status === 'draft') V2.est++;
      }));
    }
  }
  chk('§2 每一步：各店轉出合計＝各店轉入合計（整數分），違反', V2.sum, 0);
  chk('§2 每一步：每一對（派出 S → 被支援 X）兩邊同一個數、暫估標記跟 S 的鎖定狀態一致，違反', V2.pair, 0);
  chk('§2 涵蓋：步數、出現暫估、四種鎖定形態（有快照／沒快照／截斷）都出現', [V2.steps > 1000, V2.est > 100, ['snap', 'none', 'trunc'].every((k) => V2.kinds[k] > 20)], [true, true, true]);
}
{ // 沒有門市代碼的列：兩邊都不算（不扣也不加），派出門市列出來
  const w = mk({ MZTHQ: { status: 'draft', emps: { Q01: [XS('Q01', 'MZTHQ', '', 8), XS('Q01', 'MZTHQ', 'MZTGF', 2)] } } });
  const hq = w.view('MZTHQ');
  chk('沒有門市代碼：轉出只算有代碼的 600、nocode 列出 8H', [hq.out.total, hq.out.nocode.length, hq.out.nocode[0].hours], [600, 1, 8]);
}
{ // 快照沒有逐筆（舊格式）：照實標明
  const w = mk({ MZTHQ: { status: 'final', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 8)] } } }, { MZTHQ: 'nodetail' });
  const gf = w.view('MZTGF');
  chk('快照沒有逐筆：轉入 0、pending no_detail', [gf.in.total, gf.in.pending.map((x) => x.why)], [0, ['no_detail']]);
}
{ // 截斷快照：只有門市合計
  const w = mk({ MZTHQ: { status: 'final', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 8), XS('Q01', 'MZTHQ', 'MZTGF', 2), XS('Q01', 'MZTHQ', 'MZTJS', 1)] } } }, { MZTHQ: 'trunc' });
  const gf = w.view('MZTGF'), hq = w.view('MZTHQ');
  chk('截斷快照：轉入 3,000（門市合計）、store_only、派出 轉出 3,300', [gf.in.total, fromOf(gf, 'MZTHQ').store_only, hq.out.total], [3000, true, 3300]);
}
{ // 2026-10 以前：回 null（回應形狀不變）
  const w = mk({});
  chk('2026-10 回 null', w.call('payXsupCostView_', '2026-10', 'MZTGF', true), null);
}

console.log('══ §3 一邊鎖了、另一邊時數才變：數字照鎖定、兩邊同一則差額提示（例 5）══');
{
  const xmap = [
    { emp_no: '1', pay_store: 'MZTHQ', acct_store: 'MZTHQ', emp_id: 'Q01', state: 'confirmed', not_support: 'false' },
    { emp_no: '1', pay_store: 'MZTHQ', acct_store: 'MZTGF', emp_id: 'G901', state: 'confirmed', not_support: 'false' },
  ];
  const ap = (hs) => hs.map((h, i) => ({ date: '2026-11-' + ('0' + (i + 1)).slice(-2), emp_id: 'G901', name: '假', approved_hours: h, status_text: '正常', periods: '', entered_at: '2026-11-30T22:00:00+08:00', manager_name: '' }));
  const base = { MZTHQ: { status: 'final', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 84.5)] } }, MZTGF: { status: 'draft', emps: { G01: [] } } };
  const same = mk(base, {}, { xmap, clock: { MZTGF: { approved: ap([8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 4.5]) } } });   // 84.5
  chk('核定跟鎖定一樣（84.5）：兩邊都沒有差額提示', [same.view('MZTGF', true).drift.length, same.view('MZTHQ', true).drift.length], [0, 0]);
  const chg = mk(base, {}, { xmap, clock: { MZTGF: { approved: ap([8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8]) } } });   // 88
  const gf = chg.view('MZTGF', true), hq = chg.view('MZTHQ', true);
  chk('事後改成 88H：數字仍照鎖定 25,350（兩邊）', [gf.in.total, hq.out.total], [25350, 25350]);
  chk('事後改成 88H：兩邊同一則提示（84.5→88，差 1,050）', [gf.drift, hq.drift].map((d) => d.map((x) => [x.from, x.name, x.at, x.locked_h, x.now_h, x.diff])), [[['MZTHQ', '假Q01', 'MZTGF', 84.5, 88, 1050]], [['MZTHQ', '假Q01', 'MZTGF', 84.5, 88, 1050]]]);
  const drf = mk({ MZTHQ: { status: 'draft', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 84.5)] } } }, {}, { xmap, clock: { MZTGF: { approved: ap([8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8]) } } });
  chk('派出門市還沒鎖：不列差額（暫估本來就會跟著重算）', drf.view('MZTGF', true).drift.length, 0);
  chk('payroll_calc 回應用的版本不算差額（withDrift false）', chg.view('MZTGF', false).drift.length, 0);
  // 還沒算薪資的派出門市：本店有他的核定時數 → pending no_run
  const nr = mk({ MZTGF: { status: 'draft', emps: { G01: [] } } }, {}, { xmap, clock: { MZTGF: { approved: ap([8]) } } });
  chk('總部這個月連草稿都沒有、但在本店有核定時數 → pending no_run', nr.view('MZTGF').in.pending.map((x) => [x.store, x.why]), [['MZTHQ', 'no_run']]);
}

console.log('══ §4 派出門市鎖月擋項（②③④、開關）══');
{
  const xmap = [
    { emp_no: '1', pay_store: 'MZTHQ', acct_store: 'MZTHQ', emp_id: 'Q01', state: 'confirmed', not_support: 'false' },
    { emp_no: '1', pay_store: 'MZTHQ', acct_store: 'MZTGF', emp_id: 'G901', state: 'confirmed', not_support: 'false' },
  ];
  const apr = (d, h) => ({ date: d, emp_id: 'G901', name: '假', approved_hours: h, status_text: '正常', periods: '', entered_at: d + 'T22:00:00+08:00', manager_name: '' });
  const ev = (st, id, d) => ({ ts: d + 'T10:00:00+08:00', emp_id: id, type: 'in', status: 'success' });
  const gate = (o) => {
    const w = mk({ MZTHQ: { status: 'draft', emps: { Q01: o.rows || [] } } }, {}, { xmap: o.xmap || xmap, props: o.props || {}, clock: o.clock || {} });
    return JSON.parse(JSON.stringify(w.call('payXsupLockGate_', o.ym || YM, 'MZTHQ', o.lockSup === undefined ? null : o.lockSup)));
  };
  const clean = { MZTGF: { approved: [apr('2026-11-20', 8)], events: [ev('MZTGF', 'G901', '2026-11-20')] } };
  chk('沒有漏：不擋（null）', gate({ clock: clean }), null);
  const g2c = { MZTGF: { approved: [apr('2026-11-21', 8)], events: [ev('MZTGF', 'G901', '2026-11-20'), ev('MZTGF', 'G901', '2026-11-21')] } };
  const g2 = gate({ clock: g2c });
  chk('② 11/20 在墨竹亭光復有打卡沒核定 → 擋，列出誰、哪天、哪家', [g2 && g2.error, g2 && g2.list.map((x) => [x.kind, x.name, x.code, x.dates])], ['xsup_gate', [['unapproved', '假Q01', 'MZTGF', ['2026-11-20']]]]);
  chk('② 訊息', g2 && g2.message, '下面的跨店支援資料還沒處理好，不能鎖定（會影響支援同仁的薪水，也會影響被支援門市的人事成本）：\n・假Q01：11/20 在墨竹亭光復有打卡、主管還沒核定 → 請墨竹亭光復主管先核定');
  const x3 = xmap.concat([{ emp_no: '1', pay_store: 'MZTHQ', acct_store: 'MZTJS', emp_id: 'J901', state: 'suggested', not_support: 'false' },
                          { emp_no: '1', pay_store: 'MZTHQ', acct_store: 'MZTLZL', emp_id: 'L901', state: 'suggested', not_support: 'false' }]);
  const g3 = gate({ xmap: x3, clock: Object.assign({}, clean, { MZTJS: { approved: [], events: [ev('MZTJS', 'J901', '2026-11-05')] } }) });
  chk('③ 金山帳號對照是建議狀態、本月有打卡 → 擋；六張犁的建議帳號本月沒打卡 → 不擋', g3 && g3.list.map((x) => [x.kind, x.name, x.code, x.acct]), [['unmapped', '假Q01', 'MZTJS', 'J901']]);
  chk('③ 訊息', g3 && g3.message.split('\n')[1], '・假Q01：在墨竹亭金山的打卡帳號 J901 對照還沒確認 → 請到管理系統「同仁名單 → 打卡對照」確認');
  const g4 = gate({ clock: clean, lockSup: { rows: [XS('Q01', 'MZTHQ', '', 8, { store: '（未指定）' }), XS('Q01', 'MZTHQ', '', 0, { store: '光復' }), XS('Q01', 'MZTHQ', 'MZTGF', 8)] } });
  chk('④ 有時數卻沒有門市代碼 → 擋（0 時數的空白列不算）', g4 && g4.list.map((x) => [x.kind, x.name, x.store, x.hours]), [['nocode', '假Q01', '（未指定）', 8]]);
  chk('④ 訊息', g4 && g4.message.split('\n')[1], '・假Q01：有一筆跨店支援沒有選門市（門市欄「空白」，8 小時）→ 請到「工時」的跨店支援明細選好門市、按「儲存工時」，重新計算後再鎖定');
  const g4b = gate({ clock: clean, rows: [XS('Q01', 'MZTHQ', '', 3, { store: '光復' })] });
  chk('④ 鎖定前比對沒給請款逐筆時改看草稿列', g4b && g4b.list.map((x) => [x.kind, x.store, x.hours]), [['nocode', '光復', 3]]);
  const all = { xmap: x3, clock: Object.assign({}, g2c, { MZTJS: { approved: [], events: [ev('MZTJS', 'J901', '2026-11-05')] } }), lockSup: { rows: [XS('Q01', 'MZTHQ', '', 8)] } };
  chk('②③④ 同時：三種都列', (gate(all) || { list: [] }).list.map((x) => x.kind), ['unapproved', 'unmapped', 'nocode']);
  chk('開關 off：不擋', gate(Object.assign({ props: { PAY_XSUP_LOCK_GATE: 'off' } }, all)), null);
  chk('開關 " OFF "（空白、大寫）：不擋', gate(Object.assign({ props: { PAY_XSUP_LOCK_GATE: ' OFF ' } }, all)), null);
  chk('開關填錯值（"of"、"0"、"false"、"關"）：照擋', ['of', '0', 'false', '關'].map((v) => (gate(Object.assign({ props: { PAY_XSUP_LOCK_GATE: v } }, all)) || {}).error), ['xsup_gate', 'xsup_gate', 'xsup_gate', 'xsup_gate']);
  chk('開關 on／空白：照擋', ['on', ''].map((v) => (gate(Object.assign({ props: { PAY_XSUP_LOCK_GATE: v } }, all)) || {}).error), ['xsup_gate', 'xsup_gate']);
  chk('2026-10 月份：不看（null）', gate(Object.assign({ ym: '2026-10' }, all)), null);
  // 跨品牌（墨竹亭門市同仁在小辛辣光復有建議帳號）：不由派出門市發薪，不擋
  const xc = [{ emp_no: '7', pay_store: 'MZTGF', acct_store: 'MZTGF', emp_id: 'G01', state: 'confirmed', not_support: 'false' },
              { emp_no: '7', pay_store: 'MZTGF', acct_store: 'SSLGF', emp_id: 'S901', state: 'suggested', not_support: 'false' }];
  const wc = mk({ MZTGF: { status: 'draft', emps: { G01: [] } } }, {}, { xmap: xc, clock: { SSLGF: { approved: [], events: [ev('SSLGF', 'S901', '2026-11-02')] } } });
  chk('③ 跨品牌的建議帳號：不擋', wc.call('payXsupLockGate_', YM, 'MZTGF', null), null);
}

console.log('══ §5 費率從某月起生效（現值 300／250 不變）══');
{
  const w = mk({});
  const r = (ym, st) => w.call('pnlSupClaimRate_', ym, {}, { store: st }, null);
  chk('2026-10 null、2026-11 總部 300／門市 250、2027-06 照最後一列', [r('2026-10', 'HQ'), r('2026-11', 'MZTHQ'), r('2026-11', 'MZTGF'), r('2027-06', 'SSLHQ'), r('2027-06', 'CF')], [null, 300, 250, 300, 250]);
  vm.runInContext("PAY_SUP_RATE_TABLE = PAY_SUP_RATE_TABLE.concat([{ from: '2027-01', hq: 320, other: 260 }]);", w);
  chk('加一列 2027-01（測試用）：2026-12 照舊 300／250、2027-01 起 320／260', [r('2026-12', 'HQ'), r('2026-12', 'MZTJS'), r('2027-01', 'HQ'), r('2027-03', 'MZTJS')], [300, 250, 320, 260]);
  const fr = {}; vm.createContext(fr);
  const i = HTML.indexOf('const SUP_CLAIM_FROM='), j = HTML.indexOf('function supXAddAll');
  vm.runInContext(HTML.slice(i, j) + ';this.f=supClaimRate;this.T=SUP_RATE_TABLE;', fr);
  chk('前端 supClaimRate 同一份表、同結果', [fr.f('2026-10', {}, { store: 'HQ' }), fr.f('2026-11', {}, { store: 'MZTHQ' }), fr.f('2026-11', {}, { store: 'MZTGF' }), JSON.stringify(fr.T)], [null, 300, 250, JSON.stringify(vm.runInContext('PAY_SUP_RATE_TABLE', mk({})))]);
}

console.log('══ §6 前端呈現（成本分類三列、轉入明細、提示）══');
function front(X, opt) {
  opt = opt || {};
  const i = HTML.indexOf('/* ═══ XSUPCOST：'), j = HTML.indexOf('function costTotals(){');
  const ctx = { XSUP_COST: X, STATUS: opt.status || 'draft', STORE: X ? X.store : 'MZTGF' };
  vm.createContext(ctx);
  vm.runInContext("const n=v=>{const x=parseFloat(v);return isNaN(x)?0:x;};const r2=v=>Math.round(v*100)/100;const nf=v=>Math.round(v).toLocaleString('zh-TW');"
    + "const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));const ym=()=>" + JSON.stringify(opt.ym || YM) + ";" + HTML.slice(i, j), ctx);
  return ctx;
}
{
  const w = mk({ MZTHQ: { status: 'final', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 84.5)] } }, MZTJS: { status: 'draft', emps: { J01: [XS('J01', 'MZTJS', 'MZTGF', 38.75)] } }, MZTGF: { status: 'final', emps: { G01: [] } } });
  const F = front(w.view('MZTGF'), { status: 'final' });
  const net = F.xsupNetRows(500000), inn = F.xsupInRows();
  chk('被支援店：三列（轉入含暫估、沒有轉出、本店人事成本＝500,000＋35,037.5）', net, [['h', '跨店支援 · 成本跟著人走：在哪家做事就算哪家的成本（被支援門市加、派出門市扣，集團合計不變）'], ['m', '損益表目前仍是未含跨店支援的數字，之後接上時會另行通知。'], ['他店支援人力成本（轉入）（含暫估）', 35037.5], ['n', '本店人事成本（含跨店支援）', 535037.5]]);
  chk('被支援店：轉入明細與暫估提示', inn, [['h', '他店支援本店明細（轉入）· 計入上方「本店人事成本」（時數 × 固定費率，不含任何人的薪水）'], ['假Q01（墨竹亭總部）　84.5H × 300', 25350], ['假J01（墨竹亭金山）　38.75H × 250　暫估', 9687.5], ['s', '轉入小計', 35037.5], ['h', '暫估：墨竹亭金山 還沒鎖定，上面是那幾家目前草稿的數字，鎖定後自動換成正式數字']]);
  const H = front(w.view('MZTHQ'), { status: 'final' });
  chk('派出店：轉出負數、本店人事成本＝人事總成本 − 25,350', H.xsupNetRows(100000), [['h', '跨店支援 · 成本跟著人走：在哪家做事就算哪家的成本（被支援門市加、派出門市扣，集團合計不變）'], ['m', '損益表目前仍是未含跨店支援的數字，之後接上時會另行通知。'], ['支援他店（轉出）', -25350], ['n', '本店人事成本（含跨店支援）', 74650]]);
  const one = mk({ MZTHQ: { status: 'final', emps: { Q01: [XS('Q01', 'MZTHQ', 'MZTGF', 176)] } } });
  chk('例 6 一人單位：人事總成本 46,000、轉出 52,800 → −6,800，照實顯示負數＋說明', front(one.view('MZTHQ'), { status: 'final' }).xsupNetRows(46000).slice(-2), [['n', '本店人事成本（含跨店支援）', -6800], ['h', '本店人事成本是負數：派出支援的請款（時數 × 固定費率）比本店實際發的薪資多，照實顯示、不截成 0']]);
  chk('沒有跨店支援的店、舊月份、舊後端（null）：一列都不加', [front(mk({ MZTLZL: { status: 'draft', emps: { L01: [] } } }).view('MZTLZL')).xsupNetRows(1).length, front(null).xsupNetRows(1).length, front(null).xsupInRows().length], [0, 0, 0]);
  const dh = front(w.view('MZTHQ'), { status: 'draft' });
  chk('被支援店鎖定成功的提示（金山還沒鎖）', F.xsupLockNote(), '（墨竹亭金山 還沒鎖定，跨店支援成本先用暫估）');
  chk('派出店草稿：畫面上的請款跟已存草稿不同 → 提示；相同 → 不提示', [dh.xsupOutHint({ sup: [{ code: 'MZTGF', amount: 25000 }] }).length, dh.xsupOutHint({ sup: [{ code: 'MZTGF', amount: 25350 }] }).length], [1, 0]);
}

console.log('\n' + (fail ? '❌' : '✅') + ' 跨店支援成本兩邊顯示：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
