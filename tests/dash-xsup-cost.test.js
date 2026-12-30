/* 儀表板趨勢的跨店支援調整（2026-12-22 主管定案；handlePayrollTrend 的 row.xsup）
 *   2026-11 起：本店人事成本 ＝ 原 total_cost ＋ 別店同仁來本店支援的請款金額 － 本店同仁去別店支援的請款金額。
 * §1 手算對照（只有來、只有去、兩者都有、鎖定與草稿混合、跨品牌、無門市代碼、2026-10 以前不變、過期草稿、鎖定沒快照、逐筆截斷、互相支援、同店不重複加）
 *     本店沒有有效薪資但有別店來支援（has:false 帶 xsup）、選舉假過期（recalc）、nodata.billed
 * §2 過期判斷跟 paySupFlatStale_ 相同（隨機）
 * §3 隨機多店：集團守恆、逐對同數、鎖定月份跟 pnlXsupCost_ 同數
 * §4 整張讀表次數不隨月份數、店數增加；detail_json 每店每月最多解析一次
 * §5 真的算薪＋鎖月：改版前後逐人 net／gross／deduction 相同、趨勢讀到真的草稿與快照；跨品牌手填列什麼時候會留在 ot_info.xsup
 * §6 改動範圍：拿掉本功能（helpers/strip-dash-xsup）後 Payroll.gs 跟基準逐位元組相同
 * 全部虛構門市、姓名、工號、金額。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const V = require('./helpers/payroll-vm'), strip = require('./helpers/strip-dash-xsup');
const ROOT = path.join(__dirname, '..');
const NEW = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8'), OLD = strip(NEW);
let pass = 0, fail = 0;
const S = (x) => JSON.stringify(x), J = (x) => JSON.parse(JSON.stringify(x));
const chk = (n, g, w) => { const a = S(g), b = S(w), ok = a === b; ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + a + ' ← 應為 ' + b)); };

/* 甲、乙、丙、總部同一組（乙丙 grpA、總部 *）；丁是別的品牌 grpB；戊停用 */
const STORES = [
  { code: 'AAA', name: '甲店', active: 'true', support_group: 'grpA' },
  { code: 'BBB', name: '乙店', active: 'true', support_group: 'grpA' },
  { code: 'CCC', name: '丙店', active: 'true', support_group: 'grpA' },
  { code: 'HQ', name: '總部', active: 'true', support_group: '*' },
  { code: 'DDD', name: '丁店', active: 'true', support_group: 'grpB' },
  { code: 'EEE', name: '戊店', active: 'false', support_group: 'grpA' },
];
const NAME = {}; STORES.forEach((s) => { NAME[s.code] = s.name; });
const RATE = (st) => (st === 'HQ' ? 300 : 250);
const X = (st, code, hours, o) => Object.assign({ emp_id: 'x', ft: true, store: NAME[code] || code || '（未指定）', code, hours, rate: RATE(st), gapH: 0, gapRate: 0,
  amount: Math.round(hours * RATE(st) * 100) / 100, fixed: false, otH: 0, otAdd: 0 }, o || {});
const TOOL = V.load();
/* 一家店一個月：sup＝請款逐筆；lock＝鎖定（預設寫快照，snap:false＝不寫、snap:fn＝改快照的 detail） */
function world(months, opt) {
  opt = opt || {};
  const D = { store: J(opt.stores || STORES), master: [], config: [], run: [], item: [], cost_snapshot: [], hol_emp: [] };
  const ids = {};
  Object.keys(months).forEach((ym) => Object.keys(months[ym]).forEach((st) => {
    const m = months[ym][st], id = 'E-' + st;
    if (!ids[id]) { ids[id] = 1; D.master.push(V.ftEmp({ emp_id: id, name: '假' + st, store: st })); }
    const sup = (m.sup || []).map((x) => Object.assign({}, x, { emp_id: id }));
    D.run.push(Object.assign({ ym, emp_id: id, name: '假' + st, store: st, is_full_time: 'true', ratio: 1, total_hours: 160, support_hours: 0, base_hours: 160, surplus_hours: 0,
      ot_paid_hours: 0, gross: m.gross == null ? 40000 : m.gross, deduction: 0, net: 40000, status: m.lock ? 'final' : 'draft', run_at: 'x', ot_info: S({ xsup: sup }) }, m.run || {}));
    if (m.lock && m.snap !== false) {
      let d = J(TOOL.call('paySnapDetailSanitize_', { v: 1, co_auto: {}, emp: [], sup }));
      if (m.snap) d = m.snap(d);
      D.cost_snapshot.push({ ym, store: st, support_json: '{}', total: 0, detail_json: S(d) });
    }
  }));
  if (opt.patch) opt.patch(D);
  return D;
}
function load(D, src) {
  const s = V.load({ data: D, payrollSrc: src || NEW, today: '2026-12-22', now: '2026-12-22T12:00:00+08:00' });
  vm.runInContext(`checkAdmin = function () { return true; }; __SNAP = 0; payHolEmpRows_ = function () { return __DATA.hol_emp || []; };
    payCostSnapRows_ = function () { __SNAP++; return (__DATA.cost_snapshot || []).map(function (r) { return Object.assign({}, r); }); };`, s);
  s.trend = (st, ym, n) => J(s.call('handlePayrollTrend', { store: st, ym: ym || '2026-11', months: n || 1 }));
  s.row = (st, ym) => s.trend(st, ym || '2026-11', 1).months[0];
  return s;
}
const M = '2026-11';
const mk = (o, opt) => load(world({ [M]: o }, opt));
const src = (st, amount, s) => ({ store: st, name: NAME[st], amount, src: s });
const dst = (st, amount) => ({ store: st, name: NAME[st], amount });
const nod = (st, why, billed) => ({ store: st, name: NAME[st], why, billed: billed || 0 });
const nums = (r) => [r.total_cost, r.xsup.in, r.xsup.out, r.xsup.adjusted];

console.log('══ 1) 手算對照 ══');
{ // 乙 → 甲 10H×250＝2,500（乙鎖定）；四家都有資料
  const s = mk({ AAA: { lock: 1 }, BBB: { lock: 1, sup: [X('BBB', 'AAA', 10)] }, CCC: { lock: 1 }, HQ: { lock: 1 } });
  const a = s.row('AAA'), b = s.row('BBB');
  chk('只有來支援：甲 40,000＋2,500＝42,500（快照與 run.ot_info 都有同一筆，只加一次）', a.xsup, { in: 2500, out: 0, adjusted: 42500, est: false, in_src: [src('BBB', 2500, 'snapshot')], out_dst: [], out_src: 'snapshot', nodata: [], nocode: [], cross: [] });
  chk('只有去支援：乙 40,000－2,500＝37,500', b.xsup, { in: 0, out: 2500, adjusted: 37500, est: false, in_src: [], out_dst: [dst('AAA', 2500)], out_src: 'snapshot', nodata: [], nocode: [], cross: [] });
  chk('total_cost 不動', [a.total_cost, b.total_cost], [40000, 40000]);
}
{ // 兩者都有＋混合：乙（草稿）→ 甲 10H＝2,500；總部（鎖定）→ 甲 4.25H×300＝1,275；甲（草稿）→ 丙 7.5H＝1,875
  const s = mk({ AAA: { sup: [X('AAA', 'CCC', 7.5)], run: { as_of: '2026-11-20' } }, BBB: { sup: [X('BBB', 'AAA', 6), X('BBB', 'AAA', 4)] }, CCC: { lock: 1 }, HQ: { lock: 1, sup: [X('HQ', 'AAA', 4.25)] } });
  const a = s.row('AAA'), c = s.row('CCC'), h = s.row('HQ');
  chk('兩者都有、鎖定與草稿混合：40,000＋3,775－1,875＝41,900', [nums(a), a.xsup.est, a.xsup.in_src, a.xsup.out_dst, a.xsup.out_src],
    [[40000, 3775, 1875, 41900], true, [src('BBB', 2500, 'draft'), src('HQ', 1275, 'snapshot')], [dst('CCC', 1875)], 'draft']);
  chk('本店鎖定、來源是草稿 → 暫估', [nums(c), c.xsup.est, c.xsup.in_src], [[40000, 1875, 0, 41875], true, [src('AAA', 1875, 'draft')]]);
  chk('本店鎖定、只有去支援 → 不是暫估', [nums(h), h.xsup.est], [[40000, 0, 1275, 38725], false]);
  chk('as_of：草稿照存的算到日；鎖定不帶', [a.as_of, 'as_of' in c], ['2026-11-20', false]);
  chk('鎖定列就算殘留 as_of 也不帶', 'as_of' in mk({ AAA: { lock: 1, run: { as_of: '2026-11-20' } } }).row('AAA'), false);
  chk('整月草稿（as_of 空白）不帶', 'as_of' in mk({ AAA: {} }).row('AAA'), false);
}
{ // 互相支援：甲→乙 8H＝2,000；乙→甲 3H＝750
  const s = mk({ AAA: { lock: 1, sup: [X('AAA', 'BBB', 8)] }, BBB: { sup: [X('BBB', 'AAA', 3)] }, CCC: { lock: 1 }, HQ: { lock: 1 } });
  chk('互相支援：甲 ＋750－2,000、乙 ＋2,000－750，合計不變', [nums(s.row('AAA')), nums(s.row('BBB'))], [[40000, 750, 2000, 38750], [40000, 2000, 750, 41250]]);
}
{ // 部分同仁 final、部分 draft＝沒鎖定，讀草稿
  const D = world({ [M]: { AAA: {}, BBB: { lock: 1, sup: [X('BBB', 'AAA', 10)] }, CCC: {}, HQ: {} } });
  D.run.push(Object.assign({}, D.run.find((r) => r.store === 'BBB'), { emp_id: 'E2', status: 'draft', ot_info: S({ xsup: [X('BBB', 'AAA', 2)] }) }));
  chk('同店有人 final 有人 draft → 整家店讀草稿（2,500＋500），不加快照', load(D).row('AAA').xsup.in_src, [src('BBB', 3000, 'draft')]);
}
{ // 跨品牌：乙 → 丁（grpB）4H＝1,000
  const s = mk({ AAA: { lock: 1 }, BBB: { sup: [X('BBB', 'DDD', 4), X('BBB', 'AAA', 2)] }, CCC: { lock: 1 }, HQ: { lock: 1 }, DDD: { lock: 1 } });
  const w = [{ store: 'BBB', name: '乙店', to: 'DDD', to_name: '丁店', amount: 1000 }];
  chk('跨品牌：派出店不扣、列出來', [nums(s.row('BBB')), s.row('BBB').xsup.cross], [[40000, 0, 500, 39500], w]);
  chk('跨品牌：打卡店不加、列出來', [nums(s.row('DDD')), s.row('DDD').xsup.cross], [[40000, 0, 0, 40000], w]);
  chk('跟這筆無關的店不列', s.row('AAA').xsup.cross, []);
  const s2 = mk({ BBB: { lock: 1, sup: [X('BBB', 'DDD', 4)] }, DDD: { lock: 1 } });
  chk('跨品牌在鎖定快照裡也一樣', [s2.row('BBB').xsup.out, s2.row('DDD').xsup.in, s2.row('DDD').xsup.cross], [0, 0, w]);
  const hq = mk({ HQ: { lock: 1, sup: [X('HQ', 'DDD', 4)] }, DDD: { lock: 1 } });
  chk('總部群組 *：到哪個品牌都算同單位，照加', [hq.row('DDD').xsup.in, hq.row('HQ').xsup.out, hq.row('DDD').xsup.cross], [1200, 1200, []]);
  const bl = mk({ AAA: { lock: 1, sup: [X('AAA', 'BBB', 4)] }, BBB: { lock: 1 } }, { patch: (D) => { D.store[0].support_group = ''; } });
  chk('有一邊沒設群組：不判跨品牌（同 payMergeSupport_），照加照扣', [bl.row('BBB').xsup.in, bl.row('AAA').xsup.out, bl.row('AAA').xsup.cross], [1000, 1000, []]);
}
{ // 無代碼、不認得的代碼
  const rows = [X('BBB', '', 3), X('BBB', 'ZZZ', 2), X('BBB', 'AAA', 10)], w = [{ store: 'BBB', name: '乙店', rows: 2, amount: 1250 }];
  [['草稿', 0], ['鎖定', 1]].forEach(([lab, lock]) => {
    const s = mk({ AAA: { lock: 1 }, BBB: { lock, sup: rows }, CCC: { lock: 1 }, HQ: { lock: 1 } });
    chk(lab + '：沒有代碼、代碼不在門市表 → 兩邊都不計、列 2 筆 1,250', [nums(s.row('BBB')), s.row('BBB').xsup.nocode], [[40000, 0, 2500, 37500], w]);
    chk(lab + '：可能是來本店的，別店也看得到提醒', [s.row('AAA').xsup.in, s.row('AAA').xsup.nocode, s.row('CCC').xsup.nocode], [2500, w, w]);
  });
  const old = mk({ AAA: { lock: 1 }, BBB: { lock: 1, sup: rows.concat(X('BBB', 'AAA', 1)), snap: (d) => { delete d.sup_code; delete d.sup_total; return d; } } });
  chk('舊快照沒有 sup_code → 逐筆加（同 pnlXsupCost_）', [old.row('AAA').xsup.in, old.row('AAA').xsup.nocode], [2750, w]);
  const nk = mk({ AAA: { lock: 1 }, BBB: { lock: 1, sup: rows, snap: (d) => { delete d.sup_code; delete d.sup_total; d.sup.forEach((x) => { delete x.code; }); return d; } } });
  chk('更舊的快照逐筆沒有 code 鍵 → 全部列 nocode', nk.row('AAA').xsup.nocode, [{ store: 'BBB', name: '乙店', rows: 3, amount: 3750 }]);
}
{ // 逐筆截斷：600 筆乙→甲 1H＝250、最後一筆沒代碼 5H＝1,250（在 500 筆之外、截斷後看不到）
  const many = Array.from({ length: 600 }, () => X('BBB', 'AAA', 1)).concat(X('BBB', '', 5));
  const D = world({ [M]: { AAA: { lock: 1 }, BBB: { lock: 1, sup: many, snap: (d) => J(TOOL.call('paySnapDetailFit_', d)) } } });
  const d = JSON.parse(D.cost_snapshot[1].detail_json), s = load(D);
  chk('（前提）快照逐筆真的被截斷、看不到沒代碼那筆', [d.sup.length < 500, d.sup_trunc, d.sup.some((x) => !x.code)], [true, 500, false]);
  chk('逐筆被截斷：來支援照 600 筆 150,000 算', [s.row('AAA').xsup.in, s.row('BBB').xsup.out], [150000, 150000]);
  chk('被截掉的沒代碼列靠 sup_total 抓得到（金額準、筆數至少 1）', s.row('BBB').xsup.nocode, [{ store: 'BBB', name: '乙店', rows: 1, amount: 1250 }]);
}
{ // 過期草稿
  const s = mk({ AAA: { lock: 1, sup: [X('AAA', 'BBB', 4)] }, BBB: { sup: [X('BBB', 'AAA', 10), X('BBB', 'CCC', 2, { rate: 200, amount: 400 })] }, CCC: { lock: 1 }, HQ: { lock: 1 }, DDD: { lock: 1 } });
  chk('過期草稿：整家店兩邊都不計、列 stale', [nums(s.row('AAA')), s.row('AAA').xsup.nodata], [[40000, 0, 1000, 39000], [nod('BBB', 'stale', 1000)]]);
  chk('本店自己過期：out＝0、nodata 含本店、別店來的照加', [nums(s.row('BBB')), s.row('BBB').xsup.out_src, s.row('BBB').xsup.nodata, s.row('BBB').xsup.est], [[40000, 1000, 0, 41000], '', [nod('BBB', 'stale')], true]);
  chk('別品牌、沒有列指向它 → 不列', s.row('DDD').xsup.nodata, []);
  const s2 = mk({ BBB: { sup: [X('BBB', 'DDD', 1, { fixed: true })] }, DDD: { lock: 1 } });
  chk('別品牌但有列指向本店 → 列出來', s2.row('DDD').xsup.nodata.filter((x) => x.store === 'BBB'), [nod('BBB', 'stale')]);
  const s3 = mk({ AAA: { lock: 1 }, BBB: { run: { ot_info: '', support_hours: 12 } }, CCC: { run: { ot_info: '' } }, HQ: { lock: 1 } });
  chk('有支援時數卻沒有請款逐筆的舊草稿 → stale；沒有支援的舊草稿不列', s3.row('AAA').xsup.nodata, [nod('BBB', 'stale')]);
}
{ // 鎖定沒快照
  const s = mk({ AAA: { lock: 1 }, BBB: { lock: 1, snap: false, sup: [X('BBB', 'AAA', 10)] }, CCC: { lock: 1, snap: () => null }, HQ: { lock: 1 }, DDD: { lock: 1 } });
  chk('鎖定沒快照（或快照沒有請款明細）：不拿草稿頂替，列 no_snapshot', [nums(s.row('AAA')), s.row('AAA').xsup.nodata], [[40000, 0, 0, 40000], [nod('BBB', 'no_snapshot'), nod('CCC', 'no_snapshot')]]);
  chk('本店鎖定沒快照：out＝0、nodata 含本店', [s.row('BBB').xsup.out, s.row('BBB').xsup.out_src, s.row('BBB').xsup.nodata.map((x) => x.store)], [0, '', ['BBB', 'CCC']]);
  chk('別品牌不列', s.row('DDD').xsup.nodata, []);
}
{ // 沒有任何 run 的店；自己指向自己；代碼正規化
  const s = mk({ AAA: { lock: 1 }, BBB: { lock: 1, sup: [X('BBB', 'BBB', 9), X('BBB', ' aaa ', 2)] } });
  chk('none：同群組、啟用、這個月沒有 run（停用的戊、別品牌的丁不列）', s.row('AAA').xsup.nodata, [nod('CCC', 'none'), nod('HQ', 'none')]);
  chk('跟 pnlXsupCost_ 的 pending 一致', s.row('AAA').xsup.nodata.map((x) => x.store), J(s.call('pnlXsupCost_', M, 'AAA').pending));
  chk('派出店＝被支援店忽略；代碼去空白轉大寫', [s.row('BBB').xsup.out, s.row('BBB').xsup.nocode, s.row('AAA').xsup.in], [500, [], 500]);
  chk('本店這個月沒有 run：照舊 has:false，不加欄位', s.row('CCC'), { ym: M, has: false });
}
{ // 本店這個月沒有 run、但有別店來支援：總部 → 丙 8H×300＝2,400、乙 → 丙 2H＝500
  const s = mk({ HQ: { lock: 1, sup: [X('HQ', 'CCC', 8)] }, BBB: { sup: [X('BBB', 'CCC', 2)] }, AAA: { lock: 1 } });
  const c = s.row('CCC'), h = s.row('HQ');
  chk('沒有 run 的店：has:false 照舊、多帶 xsup（total 當 0、合計＝來支援 2,900、暫估、nodata 含本店）', c, { ym: M, has: false,
    xsup: { in: 2900, out: 0, adjusted: 2900, est: true, in_src: [src('BBB', 500, 'draft'), src('HQ', 2400, 'snapshot')], out_dst: [], out_src: '', nodata: [nod('CCC', 'none')], nocode: [], cross: [] } });
  chk('派出店那頁：丙列 none，billed＝已扣掉、向丙請款的 2,400', [h.xsup.out, h.xsup.nodata], [2400, [nod('CCC', 'none', 2400), nod('DDD', 'none')]]);
  chk('沒有向它請款的店看丙：billed 0', s.row('AAA').xsup.nodata, [nod('CCC', 'none')]);
  chk('來源都鎖定，本店沒有 run → 還是暫估', mk({ HQ: { lock: 1, sup: [X('HQ', 'CCC', 8)] } }).row('CCC').xsup.est, true);
  const s2 = mk({ HQ: { lock: 1, sup: [X('HQ', '', 8)] }, BBB: { sup: [X('BBB', 'DDD', 2)] } });
  chk('沒有人來支援（只有沒代碼、跨品牌的列）→ 只有 {ym, has:false}', [S(s2.row('CCC')), S(s2.row('DDD'))], [S({ ym: M, has: false }), S({ ym: M, has: false })]);
}
const ELEC = (st, ids) => (ids || ['E-' + st]).map((id) => ({ ym: M, date: '2026-11-28', store: st, emp_id: id }));
{ // 選舉假名單改過的草稿：乙 → 甲 10H＝2,500（乙過期）；甲 → 乙 4H＝1,000；總部 → 乙 3H＝900
  const o = { AAA: { lock: 1, sup: [X('AAA', 'BBB', 4)] }, BBB: { sup: [X('BBB', 'AAA', 10), X('BBB', '', 1), X('BBB', 'DDD', 1)] }, CCC: { lock: 1 }, HQ: { lock: 1, sup: [X('HQ', 'BBB', 3)] }, DDD: { lock: 1 } };
  const s = mk(o, { patch: (D) => { D.hol_emp = ELEC('BBB'); } });
  chk('派出店選舉假過期：兩邊都不計（沒代碼、跨品牌的也不列）、列 recalc、billed＝本店向它請款 1,000', [nums(s.row('AAA')), s.row('AAA').xsup.nodata, s.row('AAA').xsup.nocode, s.row('AAA').xsup.cross],
    [[40000, 0, 1000, 39000], [nod('BBB', 'recalc', 1000)], [], []]);
  chk('過期的本店：has:false 帶 xsup，只有別店來的 1,900、out＝0、nodata 含本店 recalc', s.row('BBB'), { ym: M, has: false,
    xsup: { in: 1900, out: 0, adjusted: 1900, est: true, in_src: [src('AAA', 1000, 'snapshot'), src('HQ', 900, 'snapshot')], out_dst: [], out_src: '', nodata: [nod('BBB', 'recalc')], nocode: [], cross: [] } });
  chk('別品牌、草稿有列指向它 → 列 recalc', s.row('DDD').xsup.nodata, [nod('BBB', 'recalc')]);
  const same = mk(o, { patch: (D) => { D.hol_emp = ELEC('BBB'); D.run.forEach((r) => { if (r.store === 'BBB') r.elec_fp = '2026-11-28|E-BBB'; }); } });
  chk('名單跟草稿算的時候一樣 → 不算過期，照計', [same.row('AAA').xsup.in, same.row('BBB').has, same.row('BBB').xsup.out], [2500, true, 2500]);
  const both = mk({ AAA: { lock: 1 }, BBB: { sup: [X('BBB', 'AAA', 1, { rate: 200 })] } }, { patch: (D) => { D.hol_emp = ELEC('BBB'); } });
  chk('舊算法＋選舉假都過期 → 列 recalc（那頁本來就是 has:false）', both.row('AAA').xsup.nodata.filter((x) => x.store === 'BBB'), [nod('BBB', 'recalc')]);
  const lk = mk(Object.assign({}, o, { BBB: { lock: 1, sup: [X('BBB', 'AAA', 10)] } }), { patch: (D) => { D.hol_emp = ELEC('BBB'); } });
  chk('已鎖定不看名單，照快照', [lk.row('AAA').xsup.in, lk.row('BBB').has], [2500, true]);
  const alone = mk({ BBB: { sup: [X('BBB', 'AAA', 1)] } }, { patch: (D) => { D.hol_emp = ELEC('BBB'); } });
  chk('過期的本店、沒有人來支援 → 只有 {ym, has:false}', S(alone.row('BBB')), S({ ym: M, has: false }));
}
{ // 舊月份逐位元組不變
  /* HQ 11 月起沒有 run、也沒人去支援；CCC 12 月選舉假過期不成立（只有 11 月名單）→ 都走 has:false 的既有路 */
  const all = { AAA: { lock: 1 }, BBB: { sup: [X('BBB', 'AAA', 10)], run: { as_of: '2026-10-09' } }, CCC: { lock: 1, sup: [X('CCC', 'AAA', 3)] } };
  const D = world({ '2026-08': all, '2026-09': all, '2026-10': all, '2026-11': all, '2026-12': all });
  const n = load(J(D)), o = load(J(D), OLD);
  ['AAA', 'BBB', 'CCC', 'HQ'].forEach((st) => {
    const A = n.trend(st, '2026-12', 6), B = o.trend(st, '2026-12', 6);
    chk(st + '：2026-10 以前的列跟改版前逐位元組相同', S(A.months.slice(0, 4)) === S(B.months.slice(0, 4)), true);
    const drop = J(A); drop.months.forEach((r) => { delete r.xsup; delete r.as_of; });
    if (st === 'HQ') chk('HQ：沒有 run、沒人來支援 → 整份回應連新欄位都沒有', S(A) === S(B), true);
    chk(st + '：11 月起拿掉新欄位後整份回應逐位元組相同', S(drop) === S(B), true);
  });
  chk('查 2026-10 結尾：整份回應逐位元組相同', S(n.trend('BBB', '2026-10', 12)) === S(o.trend('BBB', '2026-10', 12)), true);
  const n2 = load(J(D)), o2 = load(J(D), OLD); n2.trend('BBB', '2026-10', 12); o2.trend('BBB', '2026-10', 12);
  chk('都是舊月份：不多讀任何一張表', [J(n2.__COUNT), n2.__SNAP], [J(o2.__COUNT), o2.__SNAP]);
  chk('回應沒有姓名、工號', /假|E-/.test(S(n.trend('AAA', '2026-12', 2))), false);
}

{ // 自訂加扣沿用值過期（2026-12 起，payRunCarryStale_）：同選舉假過期——派出店自己那頁沒有有效薪資，別店也不能照它的舊草稿加
  const D12 = '2026-12', K = { from: '2026-11', add: [['開店加給', 1000]] };
  const w = (carry, lock) => load(world({ [D12]: { AAA: { lock: 1, sup: [X('AAA', 'BBB', 4)] }, BBB: { lock, sup: [X('BBB', 'AAA', 10)] }, CCC: { lock: 1, sup: [X('CCC', 'BBB', 7.6)] }, HQ: { lock: 1 } } }, { patch: (D) => {
    D.input = [{ ym: '2026-11', store: 'BBB', emp_id: 'E-BBB', custom_add_label: '開店加給', custom_add_amt: 1000 }];
    const r = D.run.find((x) => x.store === 'BBB'), o = JSON.parse(r.ot_info); if (carry) { o.carry = carry; D.item = (D.item || []).concat([{ ym: D12, store: 'BBB', emp_id: r.emp_id, item_type: 'earning', item_key: 'custom_add', item_label: '開店加給', amount: 1000, source: 'auto' }]); } r.ot_info = S(o); } }));   // 真的草稿一定有對應的明細列
  const good = w(K), bad = w(null), fin = w(null, 1);
  chk('沿用值是新的：乙的 2,500 照加、沒有 nodata', [good.row('AAA', D12).xsup.in, good.row('AAA', D12).xsup.nodata, good.row('BBB', D12).has], [2500, [], true]);
  chk('沿用值過期：甲不加乙的 2,500、列 carry、本店請款 1,000 已扣', [bad.row('AAA', D12).xsup.in, bad.row('AAA', D12).xsup.out, bad.row('AAA', D12).xsup.nodata], [0, 1000, [nod('BBB', 'carry', 1000)]]);
  chk('過期的本店：has:false 帶 xsup，只有別店來的 2,900、out＝0、nodata 含本店 carry', [bad.row('BBB', D12).has, bad.row('BBB', D12).xsup.in, bad.row('BBB', D12).xsup.out, bad.row('BBB', D12).xsup.nodata], [false, 2900, 0, [nod('BBB', 'carry')]]);
  chk('已鎖定：讀快照、不看過期', [fin.row('AAA', D12).xsup.in, fin.row('BBB', D12).has], [2500, true]);
  chk('帳本跟該店自己那頁同一個判斷', [good, bad, fin].map((s) => { const L = s.call('payDashXsupLedger_', s.call('payDashXsupCtx_', {}), D12).find((x) => x.store === 'BBB'); return (L.why === 'carry') === !s.row('BBB', D12).has; }), [true, true, true]);
}

let seed = 20261222;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

console.log('══ 2) 過期判斷跟 paySupFlatStale_ 相同 ══');
{
  const master = [{ emp_id: 'E1', store: 'HQ' }, { emp_id: 'E1', store: 'AAA' }, { emp_id: 'E2', store: 'SSLHQ' }, { emp_id: 'E3', store: '' }, { emp_id: 4, store: 'MZTHQ' }, { emp_id: 'E1', store: 'HQ' }];
  const s = load({ store: J(STORES), master, run: [], cost_snapshot: [] });
  const ctx = s.call('payDashXsupCtx_', {});
  let diff = 0; const seen = { t: 0, f: 0 };
  const one = () => (rnd() < 0.03 ? null : { rate: pick([250, 300, '300', 250, 300, 200]), fixed: rnd() < 0.05, fixedAmt: pick([undefined, 0, undefined, 0, 5]), otAdd: pick([0, 0, 0, 0, 1]), otH: pick([0, 0, 0, 0, 1]), gapH: pick([0, 0, 0, 0, 1]) });
  for (let i = 0; i < 6000; i++) {
    const st = pick(['HQ', 'AAA', 'SSLHQ', 'SSLGF', 'MZTHQ']), emp = pick(['E1', 'E2', 'E3', '4', 'E9']), ym = pick(['2026-10', '2026-11', '2026-12']);
    const k = pick([undefined, 'x', {}, 0, 1, 2, 3]), xs = typeof k === 'number' ? Array.from({ length: k }, one) : k;
    const a = s.call('paySupFlatStale_', ym, pick([{ xsup: xs }, S({ xsup: xs })]), emp, st);
    const b = s.call('payDashXsupStale_', ym, xs, ctx.emp[st + '|' + emp]);
    if (a) seen.t++; else seen.f++;
    if (a !== b) diff++;
  }
  chk('隨機 6,000 組判斷全部相同（過期 ' + seen.t + '、沒過期 ' + seen.f + '）', [diff, seen.t > 1000, seen.f > 1000], [0, true, true]);
}

{ // 選舉假過期：帳本的判斷＝payRunElecStale_＋payElecFpNow_（該店自己那頁用的那一條）
  let diff = 0; const seen = { t: 0, f: 0 }, G2 = ['AAA', 'SSLGF', 'HQ'];
  for (let i = 0; i < 1500; i++) {
    const hol = Array.from({ length: Math.floor(rnd() * 5) }, () => ({ ym: pick([M, M, '2026-12', ' 2026-11 ']), date: pick(['2026-11-28', '2026-11-28', '2026-11-29', '2026-11-31', '2026-12-05', '']), store: pick(['AAA', ' AAA ', '', 'SSLGF', 'HQ', null]), emp_id: pick(['E1', 'E2', ' E1 ', '']) }));
    const run = []; G2.forEach((st) => { const fp = pick(['', undefined, '2026-11-28|E1', '2026-11-28|E1,E2']); ['E1', 'E2'].slice(0, 1 + Math.floor(rnd() * 2)).forEach((id) => run.push({ ym: pick([M, M, '2026-12']), store: st, emp_id: id, status: pick(['draft', 'draft', 'final']), elec_fp: fp })); });
    const s = i % 50 ? null : 1; if (s) { mk.sb = load({ store: J(STORES), master: [], run: [], cost_snapshot: [], hol_emp: [] }); }
    mk.sb.__DATA.hol_emp = hol; mk.sb.__DATA.run = run;
    const ctx = mk.sb.call('payDashXsupCtx_', {});
    [M, '2026-12'].forEach((ym) => G2.forEach((st) => {
      const rs = (ctx.runBy[ym] || {})[st]; if (!rs) return;
      const a = mk.sb.call('payRunElecStale_', run, ym, st, mk.sb.call('payElecFpNow_', ym, st)), b = mk.sb.call('payDashXsupRecalc_', ctx, ym, st, rs);
      if (a) seen.t++; else seen.f++;
      if (a !== b) diff++;
    }));
  }
  chk('選舉假過期判斷隨機比對全部相同（過期 ' + seen.t + '、沒過期 ' + seen.f + '）', [diff, seen.t > 500, seen.f > 500], [0, true, true]);
}

console.log('══ 3) 隨機多店 ══');
{
  const bad = { sum: 0, pair: 0, pnl: 0, est: 0, shape: 0, billed: 0 }, n = { pairs: 0, est: 0, lockAll: 0, none: 0, recalc: 0, only: 0, billed: 0, sets: 0 }, G = ['AAA', 'BBB', 'CCC', 'HQ', 'DDD'];
  const c = (v) => Math.round(v * 100);
  for (let it = 0; it < 400; it++) {
    /* 每家店的狀態：鎖定／草稿／沒有 run／選舉假過期。allLock＝全部鎖定（跟 pnlXsupCost_ 整個 in 比） */
    const allLock = rnd() < 0.3, mo = {}, state = {}, hol = [];
    G.forEach((st) => {
      const to = G.filter((x) => x !== st && (x === 'HQ' || st === 'HQ' || (x !== 'DDD' && st !== 'DDD')));   // 同單位（含總部）
      state[st] = allLock ? 'lock' : pick(['lock', 'lock', 'draft', 'draft', 'none', 'recalc']);
      if (state[st] === 'none') { n.none++; return; }
      if (state[st] === 'recalc') { n.recalc++; hol.push(...ELEC(st)); }
      mo[st] = { lock: state[st] === 'lock', gross: 30000 + Math.floor(rnd() * 50000), sup: Array.from({ length: Math.floor(rnd() * 5) }, () => X(st, pick(to), Math.round(rnd() * 5000) / 100)) };
    });
    if (!Object.keys(mo).length) continue;   // 五家都沒有 run
    n.sets++;
    const s = mk(mo, { patch: (D) => { D.hol_emp = hol; } }), R = {};
    const NONE = { in: 0, out: 0, adjusted: 0, est: true, in_src: [], out_dst: [], nodata: [] };   // 沒有人來支援的 has:false 列沒有 xsup＝全部當 0
    G.forEach((st) => {
      const r = s.row(st), valid = state[st] === 'lock' || state[st] === 'draft';
      if (r.has !== valid || (!valid && r.xsup && !(r.xsup.in > 0 && r.xsup.out === 0 && r.xsup.adjusted === r.xsup.in && r.xsup.est && r.xsup.nodata.some((x) => x.store === st && x.why === state[st])))) bad.shape++;
      if (!valid && r.xsup) n.only++;
      R[st] = { total_cost: valid ? r.total_cost : 0, xsup: r.xsup || NONE };
    });
    if (G.reduce((t, g) => t + c(R[g].xsup.adjusted), 0) !== G.reduce((t, g) => t + c(R[g].total_cost), 0)) bad.sum++;
    G.forEach((g) => {
      const x0 = R[g].xsup;
      x0.out_dst.forEach((d) => { n.pairs++; const h = R[d.store].xsup.in_src.filter((x) => x.store === g); if (h.length !== 1 || h[0].amount !== d.amount || h[0].src !== x0.out_src) bad.pair++; });
      x0.in_src.forEach((x) => { if (!R[x.store].xsup.out_dst.some((d) => d.store === g && d.amount === x.amount)) bad.pair++; });
      x0.nodata.forEach((d) => { if (d.billed) n.billed++; const h = x0.out_dst.filter((x) => x.store === d.store)[0]; if (d.billed !== (h ? h.amount : 0)) bad.billed++; });
      if (x0.est !== (state[g] !== 'lock' || x0.in_src.some((x) => x.src === 'draft'))) bad.est++;
      if (x0.est) n.est++;
      const pnl = s.call('pnlXsupCost_', M, g).amount;
      if (x0.in_src.filter((x) => x.src === 'snapshot').reduce((t, x) => t + c(x.amount), 0) !== c(pnl)) bad.pnl++;
      if (allLock && x0.in !== pnl) bad.pnl++;
    });
    if (allLock) n.lockAll++;
  }
  chk('集團 adjusted 合計＝total_cost 合計（' + n.sets + ' 組，含沒有 run ' + n.none + ' 店次、選舉假過期 ' + n.recalc + ' 店次）', [bad.sum, n.none > 100, n.recalc > 100], [0, true, true]);
  chk('沒有有效薪資的店：has:false、有人來支援才帶 xsup（' + n.only + ' 列）', [bad.shape, n.only > 100], [0, true]);
  chk('nodata.billed＝本店扣掉、向那家請款的金額（' + n.billed + ' 筆不是 0）', [bad.billed, n.billed > 50], [0, true]);
  chk('每一筆在一家加、在另一家扣，金額相同（' + n.pairs + ' 對）', [bad.pair, n.pairs > 2000], [0, true]);
  chk('鎖定來源的 in ＝ pnlXsupCost_ 的 amount（全鎖 ' + n.lockAll + ' 組，整個 in 相同）', [bad.pnl, n.lockAll > 80], [0, true]);
  chk('est 判斷（暫估 ' + n.est + ' 列）', bad.est, 0);
}

console.log('══ 4) 讀表次數 ══');
{
  /* 真的 payRead／paySheet／payCostSnapRows_，底下是會計數的假試算表 */
  const realRead = /\nfunction payRead\(kind\) \{[\s\S]*?\n\}\n/.exec(NEW)[0].trim().replace(/^function payRead/, 'function');
  const run = (nStore, nMonth, gs) => {
    const stores = Array.from({ length: nStore }, (_, i) => ({ code: 'S' + i, name: '店' + i, active: 'true', support_group: 'g' })), yms = [], mo = {};
    for (let i = 0; i < nMonth; i++) yms.push((2026 + Math.floor((10 + i) / 12)) + '-' + ('0' + ((10 + i) % 12 + 1)).slice(-2));   // 2026-11 起
    yms.forEach((ym) => { mo[ym] = {}; stores.forEach((x, i) => { mo[ym][x.code] = { lock: i % 2, sup: [X('x', 'S' + ((i + 1) % nStore), 2)] }; }); });
    const D = world(mo, { stores }), reads = {}, parsed = { n: 0 };
    D.hol_emp = stores.map((x) => ({ ym: M, date: '2026-11-28', store: x.code, emp_id: 'nobody' })); D.run.forEach((r) => { r.elec_fp = r.ym === M ? '2026-11-28|nobody' : ''; });
    const raw = V.load({ payrollSrc: gs || NEW });
    vm.runInContext(`checkAdmin = function () { return true; }; spreadsheetId = function () { return 'x'; }; payRead = (${realRead});`, raw);   // helper 把 payRead 換成假的，這裡換回真的那支
    const names = vm.runInContext('PAY_SHEET_NAME', raw), kinds = {}; Object.keys(names).forEach((k) => { kinds[names[k]] = k; });
    raw.SpreadsheetApp.openById = () => ({ getSheetByName: (nm) => {
      const k = kinds[nm], rows = D[k];
      const cols = Object.keys((rows || []).reduce((o, r) => Object.assign(o, r), {}));
      return { getDataRange: () => ({ getValues: () => { reads[k] = (reads[k] || 0) + 1; return [cols].concat((rows || []).map((r) => cols.map((c) => (r[c] === undefined ? '' : r[c])))); } }) };
    } });
    raw.__seen = (t) => { if (String(t).includes('"co_auto"')) parsed.n++; };   // 只有快照 detail_json 有 co_auto
    vm.runInContext('(function () { var p = JSON.parse; JSON.parse = function (t) { __seen(t); return p.apply(JSON, arguments); }; })();', raw);
    const r = J(raw.call('handlePayrollTrend', { store: 'S0', ym: yms[yms.length - 1], months: nMonth }));
    return { reads, parse: parsed.n, r, locked: nMonth * Math.floor(nStore / 2) };
  };
  const a = run(2, 1), b = run(12, 1), c = run(12, 12);
  chk('（前提）12 店 12 月每一列都有來有去', c.r.months.every((m) => m.has && m.xsup.in > 0 && m.xsup.out > 0), true);
  chk('run／master／store／快照／選舉假名單各只讀一次', [a, b, c].map((x) => [x.reads.run, x.reads.master, x.reads.store, x.reads.cost_snapshot, x.reads.hol_emp]), [[1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [1, 1, 1, 1, 1]]);
  /* 2026-12 起的草稿要看自訂加扣的沿用值有沒有過期（payRunCarryStale_）：工時分頁多讀一次——不隨店數、月份數增加 */
  const noIn = (x) => { const o = J(x.reads); delete o.input; return S(o); }, c2 = run(2, 2), c3 = run(12, 3);
  chk('整張讀表次數：2 店 1 月＝12 店 1 月＝12 店 12 月（工時分頁另看）', [S(b.reads) === S(a.reads), noIn(c) === S(a.reads)], [true, true]);
  chk('工時分頁：只看 11 月不讀；有 12 月以後的月份＝不管幾店幾月都只讀一次', [a, b, c2, c3, c].map((x) => x.reads.input || 0), [0, 0, 1, 1, 1]);
  chk('快照 detail_json 每店每月只解析一次', [a, b, c].map((x) => [x.parse, x.locked]), [[1, 1], [6, 6], [72, 72]]);
  const o = run(12, 12, OLD);
  chk('比改版前只多讀一張門市表（自訂加扣沿用另多讀一次工時）', Object.keys(c.reads).filter((k) => c.reads[k] !== o.reads[k]), ['store', 'input']);
}

console.log('══ 5) 真的算薪、鎖月 ══');
{
  const base = () => ({
    store: J(STORES), config: [], run: [], item: [], bonus: [], audit: [], leave_type: [], leave_span: [], leave_event: [], cost_snapshot: [], hol_emp: [],
    xmap: [{ emp_no: '9', pay_store: 'CCC', acct_store: 'CCC', emp_id: 'C1', state: 'confirmed', not_support: 'false', synced_at: '2026-11-05' }],
    holiday: [{ ym: '2026-11', red_days: 9, note: '', dates: '', store: '' }],
    master: [V.ftEmp({ emp_id: 'A1', name: '假甲一', store: 'AAA' }), V.ptEmp({ emp_id: 'A2', name: '假甲二', store: 'AAA' }), V.ftEmp({ emp_id: 'B1', name: '假乙一', store: 'BBB', ot_rate: 260 }),
      V.ftEmp({ emp_id: 'C1', name: '假丙一', store: 'CCC' }), V.ptEmp({ emp_id: 'H1', name: '假總一', store: 'HQ' })],
    input: [['A1', 'AAA', 160, [['BBB', 8]]], ['A2', 'AAA', 90, []], ['B1', 'BBB', 150, [['AAA', 12.25], ['DDD', 4]]], ['C1', 'CCC', 168, []], ['H1', 'HQ', 80, [['AAA', 5.5], ['', 2]]]]
      .map(([emp_id, store, hours, sup]) => ({ ym: M, emp_id, store, hours, extra_ot: 0, deduct_days: 0, hours_manual: '1', support: S(sup.map(([c, h]) => ({ code: c, store: NAME[c] || '不知道哪家', hours: h, rate: 200, amount: '' }))) })),
  });
  const flow = (gs, noMap) => {
    const D = base(); if (noMap) D.xmap = [];
    const s = V.load({ data: D, payrollSrc: gs, today: '2026-12-05', now: '2026-12-05T12:00:00+08:00' });
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script', 'SchedPub.gs'), 'utf8'), s);
    s.__PUB = {};   // 已發布班表（虛構）：每人每天都排到班，鎖月才過得了「班表查不到」
    ['aaa', 'bbb', 'ccc', 'hq'].forEach((k) => ['T01', 'T02'].forEach((p) => { s.__PUB[k + '|' + p] = { rows: D.master.map((m) => ({ emp_id: m.emp_id, name: m.name, cells: Array(28).fill({ t: 'W', s: 'A' }) })) }; }));
    vm.runInContext(`schedPubLoad_ = function () { return __PUB; }; checkAdmin = function () { return true; }; payHolidaySync = function () {};
      payCostSnapRows_ = function () { return (__DATA.cost_snapshot || []).map(function (r) { return Object.assign({}, r); }); };`, s);
    const calc = {}, fin = {};
    ['AAA', 'BBB', 'CCC', 'HQ'].forEach((st) => { calc[st] = J(s.call('handlePayrollCalc', { ym: M, store: st, inputs: {} })); });
    const money = J(s.__DATA.run.map((r) => [r.store, r.emp_id, r.gross, r.deduction, r.net]));
    ['BBB', 'CCC'].forEach((st) => { fin[st] = J(s.call('handlePayrollFinalize', { ym: M, store: st, lock: true, cost_snapshot: { total: 1, support: {}, detail: { v: 1, co_auto: {}, emp: [], sup: [] } } })); });
    return { s, calc, fin, money, DB: s.__DATA };
  };
  const n = flow(NEW), o = flow(OLD);
  chk('（前提）算得出 5 人、乙丙鎖得下去', [n.money.length, n.fin.BBB.ok, n.fin.CCC.ok, n.money.every((x) => x[4] > 0)], [5, true, true, true]);
  chk('改版前後：逐人 gross／deduction／net 相同', S(n.money) === S(o.money), true);
  chk('改版前後：handlePayrollCalc 回應、run、item、快照逐位元組相同', [S(n.calc) === S(o.calc), S(n.DB.run) === S(o.DB.run), S(n.DB.item) === S(o.DB.item), S(n.DB.cost_snapshot) === S(o.DB.cost_snapshot)], [true, true, true, true]);
  const db = () => S([n.DB.run, n.DB.item, n.DB.cost_snapshot, n.DB.master, n.DB.audit]), before = db();
  const t = {}; ['AAA', 'BBB', 'CCC', 'HQ'].forEach((st) => { t[st] = J(n.s.call('handlePayrollTrend', { store: st, ym: M, months: 1 })).months[0]; });
  chk('趨勢唯讀：run／item／快照／主檔／稽核沒動', db() === before, true);
  chk('甲：乙（鎖定）12.25H×250＝3,062.5、總部（草稿）5.5H×300＝1,650；去乙 8H＝2,000', [t.AAA.xsup.in_src, t.AAA.xsup.out_dst, t.AAA.xsup.adjusted],
    [[src('BBB', 3062.5, 'snapshot'), src('HQ', 1650, 'draft')], [dst('BBB', 2000)], Math.round((t.AAA.total_cost + 2712.5) * 100) / 100]);
  chk('總部那筆沒有門市代碼的 2H＝600 列出來', t.HQ.xsup.nocode, [{ store: 'HQ', name: '總部', rows: 1, amount: 600 }]);
  const sum = (f) => Object.values(t).reduce((a, r) => a + Math.round(f(r) * 100), 0);
  chk('四家 adjusted 合計＝total_cost 合計', sum((r) => r.xsup.adjusted), sum((r) => r.total_cost));
  /* 跨品牌查證：手填的跨品牌列，打卡對照已同步 → payMergeSupport_ 剔除，不會進 ot_info.xsup；
     對照是空的（dropCross＝false）→ 會留在 ot_info.xsup。所以「可能出現」，趨勢要自己再擋一次。 */
  const has = (w) => w.DB.run.some((r) => r.store === 'BBB' && (JSON.parse(r.ot_info).xsup || []).some((x) => x.code === 'DDD'));
  const n2 = flow(NEW, true), x2 = J(n2.s.call('handlePayrollTrend', { store: 'BBB', ym: M, months: 1 })).months[0].xsup;
  chk('跨品牌手填列：對照已同步＝不在 xsup；對照空的＝留在 xsup', [has(n), has(n2)], [false, true]);
  chk('留在 xsup 的那筆（4H＝1,000）不扣、列 cross', [t.BBB.xsup.cross, x2.out, x2.cross], [[], 3062.5, [{ store: 'BBB', name: '乙店', to: 'DDD', to_name: '丁店', amount: 1000 }]]);
}

console.log('══ 6) 改動範圍 ══');
{
  /* 基準＝跟 origin/main 的分岔點；合併之後那一版已含本功能 → 兩邊都拿掉再比 */
  const git = (a) => { try { return cp.execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); } catch (e) { return ''; } };
  const ref = process.env.DASH_XSUP_BASE || git(['merge-base', 'HEAD', 'origin/main']).trim() || '6c470fa';
  const base = git(['show', ref + ':apps-script/Payroll.gs']);
  chk('找得到基準 ' + ref.slice(0, 7), !!base, true);
  chk('拿掉本功能後 Payroll.gs 跟基準逐位元組相同', !!base && OLD === strip(base), true);
  chk('舊寫法原樣回傳', strip(OLD) === OLD, true);
  let threw = false; try { strip(NEW.replace('      if (ao) rowT.as_of = ao;\n', '')); } catch (e) { threw = true; }
  chk('只剩一部分改動 → 丟錯', threw, true);
}

console.log('\n' + (fail ? '❌ ' : '✅ ') + '儀表板跨店支援調整：' + pass + ' 過、' + fail + ' 失敗');
process.exit(fail ? 1 : 0);
