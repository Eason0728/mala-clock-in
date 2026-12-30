/* 儀表板人事成本加計跨店支援（前端，2026-12-22）
 *
 * 規則：2026-11 起 本店人事成本＝原 total_cost＋別店來支援－向別店請款。後端在那些月份多回 row.xsup／row.as_of；
 *   沒有 row.xsup（2026-10 以前或舊後端）的月份照舊用 total_cost。
 * 這支從 payroll.html 抽真的函式跑（bars、dash*、renderDash、loadDash），不另寫一份。全部虛構門市與金額。
 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');

let pass = 0, fail = 0;
const ok = (c, name, got) => { c ? pass++ : fail++; console.log(`${c ? '✓' : '✗'} ${name}${c ? '' : '  ← ' + JSON.stringify(got)}`); };
const eq = (got, want, name) => ok(JSON.stringify(got) === JSON.stringify(want), name, got);

const cut = (a, b) => { const i = H.indexOf(a), j = H.indexOf(b, i); if (i < 0 || j < 0) throw new Error('抽不到 ' + a); return H.slice(i, j); };
const line = re => { const m = H.match(re); if (!m) throw new Error('抽不到 ' + re); return m[0]; };
const helpers = [
  line(/^const n=v=>.*$/m), line(/^const r2=v=>.*$/m), line(/^const nf=v=>.*$/m), line(/const esc=s=>[\s\S]*?;\n/),
  line(/^const mdOf=d=>.*$/m), line(/^const COST_LIVE_TAG=.*$/m),
].join('\n');
const SRC = helpers + '\n' + cut('function bars(data,', '/* ═════ 打卡紀錄');

const STORES = [{ code: 'AAA', name: '甲店' }, { code: 'BBB', name: '乙店' }, { code: 'CCC', name: '丙店' }, { code: 'DDD', name: '丁店' }];
function render(months, opt = {}) {
  const els = {};
  if (opt.staleNote) els.dashOtNote = { innerHTML: opt.staleNote, textContent: '', className: '' };   // 切店前留在畫面上的字
  const ctx = { console, DASH: months, OT_LOCAL: opt.local ? 1 : 0, STORE: 'AAA', STORE_LIST: opt.stores || STORES,
    $: id => els[id] || (els[id] = { innerHTML: '', textContent: '', className: '' }) };
  vm.createContext(ctx);
  vm.runInContext(SRC + '\nrenderDash();', ctx);
  return { ctx, stats: ctx.$('dashStats').innerHTML, card: ctx.$('dashXsup').innerHTML, chart: ctx.$('dashCost').innerHTML,
    otNote: ctx.$('dashOtNote').innerHTML, ot: ctx.$('dashOt').innerHTML, tbl: ctx.$('dashTbl').innerHTML, hint: ctx.$('dashCostHint').textContent,
    note: ctx.$('dashTblNote').textContent };
}

/* 一列趨勢資料（欄位照 handlePayrollTrend） */
const base = (ym, total, more = {}) => Object.assign({ ym, has: true, salary_cost: total - 100, company: 100, ins_self: 0,
  total_cost: total, overtime: 50, overtime_support: 0, overtime_local: 50, support_hours: 0, bonus: 0,
  people: 5, ft: 3, pt: 2, hours: 800, ot_ratio: 5.5, ot_ratio_local: 5.5, avg_hours: 160, avg_net: 30000, status: 'final' }, more);
const X = (total, more = {}) => {
  const x = Object.assign({ in: 0, out: 0, est: false, in_src: [], out_dst: [], out_src: 'snapshot', nodata: [], nocode: [], cross: [] }, more);
  if (x.adjusted === undefined) x.adjusted = Math.round((total + x.in - x.out) * 100) / 100;
  return x;
};
const row = (ym, total, xs, more) => base(ym, total, Object.assign({ xsup: X(total, xs) }, more));
const src = (store, name, amount, s = 'snapshot') => ({ store, name, amount, src: s });

const text = h => h.replace(/<br>/g, '\n').replace(/<[^>]+>/g, '');
/* 算式卡四行的數字 */
const four = card => [...card.matchAll(/<div class="dx-line[^"]*"><span>([^<]*)<\/span><b>([^<]*)<\/b>/g)].map(m => [m[1], m[2]]);
const num = s => Number(String(s).replace(/,/g, ''));
const adds = card => { const f = four(card).map(x => num(x[1])); return f.length === 4 && Math.abs(f[0] + f[1] - f[2] - f[3]) < 1e-9; };
const bigNum = stats => (stats.match(/最新月人事總成本<\/div>\s*<div class="v">NT\$ ([^<]*)</) || [])[1];
const bars = chart => [...chart.matchAll(/<rect class="(dc-\w+)"([^>]*)>/g)].map(m => m[1]);
const tblRows = tbl => [...tbl.split('<tbody>')[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => text(c[1])));
const tblHead = tbl => [...tbl.split('</thead>')[0].matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map(m => m[1]);
const sane = h => !/NaN|undefined|Infinity|\[object/.test(h) && !/(?:height|width)="-/.test(h);

console.log('══ 1) 只有來支援（.5 要看得到、手動加得起來） ══');
{
  const r = render([row('2026-11', 200000, { in: 1234.5, in_src: [src('BBB', '乙店', 1000), src('CCC', '丙店', 234.5)] })]);
  eq(four(r.card), [['本店付出', '200,000'], ['＋ 別店來支援', '1,234.5'], ['－ 向別店請款', '0'], ['＝ 合計', '201,234.5']], '四行，請款 0 也列');
  ok(adds(r.card), '本店付出＋來支援－請款＝合計');
  eq(bigNum(r.stats), '201,234.5', '主數字用 adjusted');
  ok(/乙店<\/span><span>1,000</.test(r.card) && /丙店<\/span><span>234.5</.test(r.card), '列出哪幾家各多少');
  ok(r.chart.includes('>201,234.5</text>'), '柱上數字用 adjusted');
  eq(tblHead(r.tbl).slice(0, 5), ['月份', '本店付出', '＋來支援', '－請款', '合計（人事總成本）'], '表格四個欄位');
  eq(tblRows(r.tbl)[0].slice(0, 5), ['2026-11', '200,000', '1,234.5', '0', '201,234.5'], '表格數字');
  ok(sane(r.stats + r.card + r.chart + r.tbl), '沒有 NaN／undefined');
}

console.log('\n══ 2) 只有去支援 ══');
{
  const r = render([row('2026-11', 200000, { out: 500.5, out_dst: [{ store: 'BBB', name: '乙店', amount: 500.5 }] })]);
  eq(four(r.card).map(x => x[1]), ['200,000', '0', '500.5', '199,499.5'], '來支援 0 照列、減請款');
  ok(adds(r.card) && /乙店<\/span><span>500.5</.test(r.card), '向哪家請款多少');
}

console.log('\n══ 3) 兩者都有 ══');
{
  const r = render([row('2026-11', 100000, { in: 3000, out: 1200, in_src: [src('BBB', '乙店', 3000)], out_dst: [{ store: 'CCC', name: '丙店', amount: 1200 }] })]);
  eq(four(r.card).map(x => x[1]), ['100,000', '3,000', '1,200', '101,800'], '兩邊都算');
  eq(bigNum(r.stats), '101,800', '主數字');
  ok(/2026-11 人事總成本怎麼算的/.test(r.card), '卡片寫明是哪個月');
}

console.log('\n══ 4) 鎖定與草稿混合、暫估、月中試算 ══');
{
  const months = [
    row('2026-11', 90000, { in: 100, in_src: [src('BBB', '乙店', 100)] }),
    row('2026-12', 45000, { in: 700, out: 300, est: true, out_src: 'draft', in_src: [src('BBB', '乙店', 500, 'draft'), src('CCC', '丙店', 200)],
      out_dst: [{ store: 'DDD', name: '丁店', amount: 300 }] }, { status: 'draft', as_of: '2026-12-21' }),
  ];
  const r = render(months), t = text(r.card);
  ok(t.includes('月中試算：算到 12/21') && t.includes('本店只算到 12/21，不是整月數字'), '月中試算寫算到哪天', t);
  ok(t.includes('暫估：本店、乙店還沒鎖定') && !t.includes('丙店還沒鎖定'), '暫估列出還沒鎖定的那幾家（已鎖定的不列）', t);
  ok(t.includes('乙店（草稿）') && !t.includes('丙店（草稿）'), '來源逐家標草稿');
  ok(t.includes('向別店請款（本店草稿）') && /class="tag draft">草稿</.test(r.card), '本店草稿');
  eq(bars(r.chart), ['dc-final', 'dc-open'], '已鎖定實心、草稿另一種樣式');
  ok(/stroke-dasharray="4 3"/.test(r.chart) && (r.chart.match(/stroke-opacity=".6"/g) || []).length > 3, '不只靠顏色：虛線框＋斜線');
  ok(!r.chart.includes('<pattern') && !r.chart.includes('url(#'), '斜線不靠 id（唯讀覆蓋層會拿掉 id）');
  ok(r.stats.includes('月中，不與整月比較') && !/對上月/.test(r.stats), '月中不顯示百分比', r.stats);
  eq(tblHead(r.tbl)[5], '狀態', '有跨店欄位時狀態放在合計旁邊');
  ok(tblRows(r.tbl)[0][5].includes('月中 算到 12/21') && tblRows(r.tbl)[0][5].includes('暫估'), '表格狀態欄');
  ok(tblRows(r.tbl).every(c => c.length === tblHead(r.tbl).length), '表格每列欄數與表頭一致');
  const locked = render([row('2026-11', 90000, { in: 500, est: true, in_src: [src('BBB', '乙店', 500, 'draft')] })]);
  ok(text(locked.card).includes('已鎖定') && text(locked.card).includes('暫估：乙店還沒鎖定'), '本店已鎖定、別店草稿＝暫估且只列別店');
  eq(bars(locked.chart), ['dc-open'], '暫估的已鎖定月份也不畫實心');
}

console.log('\n══ 5) 缺資料／沒填門市／跨品牌 ══');
{
  const r = render([row('2026-11', 80000, {
    nodata: [{ store: 'BBB', name: '乙店', why: 'none' }, { store: 'CCC', name: '丙店', why: 'no_snapshot' }, { store: 'AAA', name: '甲店', why: 'stale' }],
    nocode: [{ store: 'DDD', name: '丁店', rows: 2, amount: 360.5 }],
    cross: [{ store: 'BBB', name: '乙店', to: 'AAA', amount: 900 }, { store: 'CCC', name: '丙店', to: 'DDD', amount: 100 }],
  })]);
  const t = text(r.card);
  ok(t.includes('這些店還沒有可用的薪資資料：') && t.includes('乙店：還沒算過薪資，它來支援本店的金額還沒算進來'), '沒算過薪資');
  ok(!t.includes('已扣') && !t.includes('相關的支援金額沒算進去'), '舊後端沒有 billed：不寫「已扣」', t);
  ok(t.includes('丙店：已鎖定但沒有成本快照'), '沒有快照');
  ok(t.includes('本店：草稿是舊算法，要重新計算，本店向別店請款的金額還沒扣') && !t.includes('本店：草稿是舊算法，要重新計算，它'), '舊算法草稿（本店）：講的是本店這個方向', t);
  ok(t.includes('丁店派出 2 筆，共 360.5 元') && t.includes('兩邊都沒算進去'), '沒填門市');
  ok(t.includes('乙店 支援 本店，900 元') && t.includes('丙店 支援 丁店，100 元'), '跨品牌：代碼換成門市名', t);
  ok(!/AAA|BBB|CCC|DDD/.test(t), '畫面不出現門市代碼', t);
  eq(four(r.card).map(x => x[1]), ['80,000', '0', '0', '80,000'], '這些都不影響合計');
  ok(tblRows(r.tbl)[0][5].includes('缺資料') && tblRows(r.tbl)[0][5].includes('有未填門市'), '表格狀態欄標出');
  const clean = render([row('2026-11', 80000, {})]);
  ok(!/尚無資料|沒填門市|跨品牌|暫估|月中/.test(text(clean.card)), '沒有就不出現', text(clean.card));
}

{
  // 只能看自己店的帳號：門市清單只有本店；本店派出的跨品牌列 store＝本店、to＝代碼
  const own = [{ code: 'AAA', name: '甲店' }];
  const r = render([row('2026-11', 100, { in: 1, in_src: [src('BBB', '乙店', 1)], cross: [{ store: 'AAA', name: '甲店', to: 'BBB', amount: 50 }, { store: 'AAA', name: '甲店', to: 'CCC', amount: 60 }] })], { stores: own });
  const t = text(r.card);
  ok(t.includes('本店 支援 乙店，50 元') && t.includes('本店 支援 另一家店，60 元'), '本店顯示「本店」；清單沒有的店從回應裡找名稱，找不到也不露代碼', t);
}

console.log('\n══ 6) 2026-10 以前不變、漲跌百分比 ══');
{
  const r = render([base('2026-09', 100000), base('2026-10', 110000)]);
  eq(bigNum(r.stats), '110,000', '主數字照舊');
  ok(r.stats.includes('2026-10　▲ 10%（對上月）</div>'), '同算法照舊比', r.stats);
  eq(r.card, '', '沒有算式卡');
  eq(tblHead(r.tbl), ['月份', '人事總成本', '薪資費用', '公司負擔', '加班費', '獎金', '人數', '總工時', '平均實付', '狀態'], '表格欄位照舊');
  ok(tblRows(r.tbl)[0].length === 10 && tblRows(r.tbl)[0][9] === '已鎖定', '舊月份狀態仍在最後一欄', tblRows(r.tbl)[0]);
  eq(r.note, '', '沒有表格註記');
  ok(!r.chart.includes('dc-cut') && !r.hint.includes('2026-11'), '沒有分隔線與新算法說明');
  const mix = render([base('2026-09', 100000), base('2026-10', 110000), row('2026-11', 120000, { in: 1000 })]);
  eq(tblRows(mix.tbl).map(c => c.slice(0, 5)), [['2026-11', '120,000', '1,000', '0', '121,000'], ['2026-10', '110,000', '—', '—', '110,000'], ['2026-09', '100,000', '—', '—', '100,000']], '舊月份來支援／請款顯示 —');
  ok(mix.stats.includes('11 月起算法不同，不與上月比較') && !/%（對上月）/.test(mix.stats), '兩種算法不比', mix.stats);
  ok(mix.chart.includes('dc-cut') && mix.chart.includes('2026-11 起含跨店支援'), '10 月與 11 月之間分隔');
  const cx = num(mix.chart.match(/class="dc-cut" x1="([\d.]+)"/)[1]);
  const xs = [...mix.chart.matchAll(/<rect class="dc-\w+" x="([\d.]+)"/g)].map(m => num(m[1]));
  ok(xs[1] < cx && cx < xs[2], '分隔線在 10 月柱與 11 月柱之間', [xs, cx]);
  ok(mix.hint.includes('2026-10 以前只有本店付出'), '說明寫兩段算法不同');
  const two = render([row('2026-11', 100000, {}), row('2026-12', 100000, { in: 10000 })]);
  ok(two.stats.includes('▲ 10%（對上月）'), '兩個整月同為新算法＝照比（用 adjusted）', two.stats);
  const prevMid = render([row('2026-11', 100000, {}, { status: 'draft', as_of: '2026-11-20' }), row('2026-12', 100000, {})]);
  ok(prevMid.stats.includes('上月是月中數字，不比較'), '上月是半個月也不比', prevMid.stats);
}

console.log('\n══ 7) 舊後端（沒有 xsup）的 11 月以後 ══');
{
  const r = render([base('2026-10', 100000), base('2026-11', 90000, { status: 'draft' }), { ym: '2026-12', has: false }]);
  eq(bigNum(r.stats), '90,000', '用 total_cost');
  ok(r.stats.includes('▼ 10%（對上月）'), '照舊比');
  eq(r.card, '', '沒有算式卡');
  eq(tblHead(r.tbl).length, 10, '表格 10 欄照舊');
  ok(r.tbl.includes('<td colspan="9"'), '未結算列照舊');
  eq(bars(r.chart), ['dc-final', 'dc-open', 'dc-none'], '鎖定／草稿／沒資料三種');
  ok(r.chart.includes('沒有薪資資料') && r.chart.includes('草稿／月中／暫估'), '圖例');
  ok(!r.chart.includes('dc-cut'), '舊後端不宣稱含跨店支援');
  const empty = render([{ ym: '2026-12', has: false }]);
  ok(empty.card === '' && empty.stats.includes('尚無已結算的月份') && empty.chart.includes('尚無已結算的月份'), '全部沒資料');
  const gap = render([row('2026-11', 1000, {}), { ym: '2026-12', has: false }]);
  ok(gap.tbl.includes('<td colspan="12"'), '新欄位時未結算列跨滿');
}

console.log('\n══ 8) 負數、小數 ══');
{
  const r = render([base('2026-10', 50000), row('2026-11', 1000, { out: 3000.5, out_dst: [{ store: 'BBB', name: '乙店', amount: 3000.5 }] }), row('2026-12', 2000, {})]);
  ok(sane(r.chart), '負數圖不壞', r.chart.slice(0, 200));
  const rects = [...r.chart.matchAll(/<rect class="dc-\w+" x="[\d.]+" y="([\d.-]+)" width="[\d.]+" height="([\d.-]+)"/g)].map(m => [num(m[1]), num(m[2])]);
  ok(rects.length === 3 && rects.every(([y, h]) => h > 0 && y >= 0 && y + h <= 210 - 30), '柱子都在圖內', rects);
  ok(rects[1][0] >= rects[0][0] + rects[0][1] - 1, '負值往零線下畫', rects);
  ok(r.chart.includes('>-2,000.5</text>'), '負數標籤');
  ok(!r.stats.includes('%（對上月）') || !r.stats.includes('NaN'), '不算出怪百分比');
  const neg = render([row('2026-11', 1000, { out: 3000 }), row('2026-12', 2000, {})]);
  ok(!/%（對上月）/.test(neg.stats), '上月是負數不顯示百分比', neg.stats);
  const allNeg = render([row('2026-11', 1000, { out: 3000 })]);
  ok(sane(allNeg.chart) && bars(allNeg.chart).length === 1, '全部負數也可畫');
  const zero = render([base('2026-10', 0)]);
  ok(sane(zero.chart) && /y="176" width="\d+" height="2"/.test(zero.chart), '全部 0：柱貼在底線', zero.chart);
  const d = render([row('2026-11', 100, { in: 0.1, out: 0.2 })]);
  eq(four(d.card).map(x => x[1]), ['100', '0.1', '0.2', '99.9'], '浮點尾數不外露');
}

{
  ok(render([row('2026-11', 1234567, { in: 0.5 })]).stats.includes('NT$ <span class="dx-long">1,234,567.5</span>'), '百萬以上帶 .5 的主數字縮字，不超出卡片');
  ok(!render([base('2026-10', 123456789)]).stats.includes('dx-long'), '舊月份主數字照舊');
}

console.log('\n══ 8b) 缺資料分兩個方向、recalc、to_name ══');
{
  const r = render([row('2026-12', 100000, { out: 51000, out_dst: [{ store: 'BBB', name: '乙店', amount: 51000 }],
    nodata: [{ store: 'BBB', name: '乙店', why: 'none', billed: 51000 }, { store: 'CCC', name: '丙店', why: 'recalc', billed: 0 }, { store: 'DDD', name: '丁店', why: 'stale', billed: 1200.5 }],
    cross: [{ store: 'AAA', name: '甲店', to: 'ZZ', to_name: '戊店', amount: 60 }] })]);
  const t = text(r.card);
  ok(t.includes('乙店：還沒算過薪資，它來支援本店的金額還沒算進來；本店請款 51,000 已扣，會算在它那邊'), 'billed>0 寫明已扣', t);
  const ccc = [...r.card.matchAll(/<li>([^<]*)<\/li>/g)].map(m => m[1]).find(x => x.startsWith('丙店'));
  eq(ccc, '丙店：假日名單改過，薪資要重新計算，它來支援本店的金額還沒算進來', 'recalc 白話、billed 0 不寫已扣');
  const cr = render([row('2026-12', 100000, { nodata: [{ store: 'CCC', name: '丙店', why: 'carry', billed: 0 }] })]);   // 自訂加扣沿用值過期（2026-12-28）
  ok(text(cr.card).includes('丙店：沿用上個月的自訂加薪／扣款改過，薪資要重新計算，它來支援本店的金額還沒算進來'), 'carry 白話', text(cr.card));
  ok(t.includes('本店請款 1,200.5 已扣'), 'billed 小數');
  ok(t.includes('本店 支援 戊店，60 元'), 'to_name 優先', t);
  eq(four(r.card).map(x => x[1]), ['100,000', '0', '51,000', '49,000'], '四行照算');
}

console.log('\n══ 8c) 本店沒薪資但有別店來支援（has:false＋xsup） ══');
const only = (ym, amt, more = {}) => ({ ym, has: false, xsup: X(0, Object.assign({ in: amt, adjusted: amt, est: true, out_src: '',
  in_src: [src('BBB', '乙店', amt, 'draft')], nodata: [{ store: 'AAA', name: '甲店', why: 'none', billed: 0 }] }, more)) });
{
  const r = render([base('2026-10', 100000), row('2026-11', 110000, {}), only('2026-12', 51000.5)]);
  eq(bigNum(r.stats), '51,000.5', '主磚用這個月的 adjusted');
  ok(r.stats.includes('2026-12　只含別店來支援，本店還沒算薪資') && !/對上月|不與上月|不比較/.test(r.stats), '主磚標明、不比百分比', r.stats);
  ok(/2026-11　正職 3　計時 2/.test(r.stats) && r.stats.includes('2026-11　當月合計') && r.stats.includes('2026-11　平均工時') && r.stats.includes('2026-11　加班費'), '其他磚沿用有薪資的月份並標月份', r.stats);
  eq(four(r.card).map(x => x[1]), ['尚無薪資', '51,000.5', '0', '51,000.5'], '算式卡');
  ok(/2026-12 人事總成本怎麼算的/.test(r.card) && r.card.includes('本店未算薪資') && !/>草稿<|>已鎖定</.test(r.card), '卡片不冒充草稿／鎖定');
  const t = text(r.card);
  ok(t.includes('暫估：乙店還沒鎖定') && !t.includes('本店、') && t.includes('合計只含別店來支援'), '暫估只列別店', t);
  eq(bars(r.chart), ['dc-final', 'dc-final', 'dc-open'], '圖上畫斜線柱');
  ok(r.chart.includes('>51,000.5</text>') && sane(r.chart + r.stats + r.card + r.tbl), '柱上數字、沒有 NaN／undefined');
  eq(tblRows(r.tbl)[0], ['2026-12', '尚無薪資', '51,000.5', '0', '51,000.5', '本店未算薪資 暫估 缺資料', '—', '—', '—', '—', '—', '—', '—'], '表格列');
  ok(tblRows(r.tbl).every(c => c.length === tblHead(r.tbl).length), '欄數一致');
  ok(!r.ot.includes('dc-') && r.ot === render([base('2026-10', 100000), base('2026-11', 110000), { ym: '2026-12', has: false }]).ot, '加班費占比圖不變');

  const none = render([{ ym: '2026-10', has: false }, only('2026-11', 2400), only('2026-12', 51000)]);
  eq(bigNum(none.stats), '51,000', '完全沒薪資的店：主磚照顯示');
  eq([...none.stats.matchAll(/<div class="v">—<\/div>/g)].length, 4, '其他四磚顯示 —');
  ok(!/%（對上月）/.test(none.stats) && none.card.includes('尚無薪資'), '兩個都是只有來支援的月份也不比');
  eq(bars(none.chart), ['dc-none', 'dc-open', 'dc-open'], '沒支援的月份仍是灰柱');
  ok(none.tbl.includes('<td colspan="12"'), '沒支援的月份照舊「尚未結算」');

  const gap = render([row('2026-11', 100000, {}), only('2026-12', 2400), row('2027-01', 120000, {})]);
  ok(gap.stats.includes('上月本店還沒算薪資，不比較') && !/%（對上月）/.test(gap.stats), '相鄰月是只有來支援的列就不比', gap.stats);
  const older = render([row('2026-11', 100000, {}), only('2026-12', 2400), { ym: '2027-01', has: false }]);
  eq(bigNum(older.stats), '2,400', '最新一個有內容的月份');
}

console.log('\n══ 8d) 切到沒有薪資月份的店：加班費占比下方不可殘留上一家店的數字 ══');
{
  const stale = '目前顯示<b>含支援</b>：2026-12 加班費 12,345，其中支援墊高的部分約 678';
  eq(render([only('2026-11', 2400), only('2026-12', 51000)], { staleNote: stale }).otNote, '', '只有別店來支援的店：清空');
  eq(render([{ ym: '2026-11', has: false }, { ym: '2026-12', has: false }], { staleNote: stale }).otNote, '', '完全沒資料的店：清空');
  eq(render([only('2026-12', 51000)], { staleNote: stale, local: true }).otNote, '', '切在「扣除支援」時也清空');
  const has = render([base('2026-10', 100000)], { staleNote: stale }).otNote;
  ok(has.includes('2026-10 加班費 50') && !has.includes('12,345'), '有薪資的店照舊寫自己的數字', has);
}

console.log('\n══ 9) 加班費占比圖不變、文字有跳脫 ══');
{
  const months = [base('2026-10', 100000), row('2026-11', 120000, { in: 5 }, { status: 'draft', as_of: '2026-11-20' })];
  const plain = months.map(m => { const c = Object.assign({}, m); delete c.xsup; delete c.as_of; return c; });
  for (const local of [false, true]) eq(render(months, { local }).ot, render(plain, { local }).ot, '占比圖跟沒有 xsup 時相同' + (local ? '（扣除支援）' : ''));
  ok(!render(months).ot.includes('dc-'), '占比圖仍走原本的 bars()');
  const evil = '<img src=x onerror=alert(1)>';
  const r = render([row('2026-11', 100, { in: 1, out: 1, in_src: [src('ZZ', evil, 1)], out_dst: [{ store: 'ZZ', name: evil, amount: 1 }],
    nodata: [{ store: 'ZZ', name: evil, why: 'none' }], nocode: [{ store: 'ZZ', name: evil, rows: 1, amount: 1 }], cross: [{ store: 'ZZ', name: evil, to: 'YY', amount: 1 }] })]);
  ok(!r.card.includes('<img') && r.card.includes('&lt;img'), '門市名一律跳脫');
  ok(r.card.includes('支援 另一家店'), '查不到的代碼不直接顯示');
}

console.log('\n══ 9b) 缺月：不是真正的前一個月就不比 ══');
{
  const gone = ym => ({ ym, has: false });
  const gap = render([row('2026-11', 10000, {}), gone('2026-12'), row('2027-01', 12000, {})]);
  ok(!/對上月|▲|▼/.test(gap.stats), '12 月沒資料：1 月不跟 11 月比', gap.stats);
  const year = render([row('2026-12', 10000, {}), row('2027-01', 12000, {})]);
  ok(year.stats.includes('▲ 20%（對上月）'), '跨年 12→1 照比', year.stats);
  const old = render([base('2026-08', 100), gone('2026-09'), base('2026-10', 120)]);
  ok(!/對上月/.test(old.stats), '舊月份中間缺月也不比', old.stats);
  const mid = render([row('2026-10', 100, {}), gone('2026-11'), row('2026-12', 120, {}, { status: 'draft', as_of: '2026-12-21' })]);
  ok(mid.stats.includes('月中，不與整月比較'), '月中提示照舊', mid.stats);
}

console.log('\n══ 9c) 切店／換月讀取失敗：不可把上一個店月畫回來 ══');
const IDS = ['dashStats', 'dashXsup', 'dashCost', 'dashOt', 'dashOtNote', 'dashTbl', 'dashTblNote', 'dashRange', 'dashCostHint'];
const DEFAULT_HINT = '資料取自各月已計算的薪資結果，不需另外輸入。';
function app() {
  const els = {}, pend = [];
  const ctx = { console, STORE: 'AAA', STORE_LIST: STORES, MONTH: '2026-12', RESULTS: [], VCACHE: {}, VGEN: 0,
    $: id => els[id] || (els[id] = { innerHTML: '', textContent: '', className: '' }),
    post: (a, b) => new Promise(res => pend.push({ store: ctx.STORE, res })) };
  vm.createContext(ctx);
  vm.runInContext("const ym=()=>MONTH, vKey=n=>n+'|'+STORE+'|'+ym(), vGet=n=>VCACHE[vKey(n)], vSet=(n,d)=>{VCACHE[vKey(n)]=d};\n"
    + helpers + '\n' + cut('let DASH=[]', '/* ═════ 打卡紀錄'), ctx);
  const all = () => IDS.filter(id => id !== 'dashCostHint').map(id => ctx.$(id).innerHTML + ctx.$(id).textContent).join('');
  return { ctx, pend, all, load: force => vm.runInContext(`loadDash(${!!force})`, ctx),
    toggle: () => { vm.runInContext('setOtMode(1)', ctx); vm.runInContext('setOtMode(0)', ctx); },
    to: (store, month) => { ctx.STORE = store; if (month) ctx.MONTH = month; } };
}
const trend = total => ({ ok: true, months: [row('2026-11', total, {}), row('2026-12', total + 1, {})] });
const A = 777000, B = 333000, shows = (h, v) => h.includes((v + 1).toLocaleString('zh-TW'));
const loadedA = async () => { const a = app(), p = a.load(); a.pend[0].res(trend(A)); await p; return a; };
const done = (async () => {
  {
    const a = await loadedA();
    ok(shows(a.all(), A), '甲店讀成功');
    a.to('BBB'); const p = a.load();
    ok(!/777|人事總成本怎麼算的|對上月/.test(a.all()) && a.ctx.$('dashCost').innerHTML.includes('載入中'), '切店開始讀取：磚、卡、表、圖、小字全清', a.all().slice(0, 200));
    eq(['dashStats', 'dashXsup', 'dashOt', 'dashOtNote', 'dashTbl', 'dashTblNote', 'dashRange'].map(id => a.ctx.$(id).innerHTML + a.ctx.$(id).textContent), ['', '', '', '', '', '', ''], '每一塊都是空的');
    eq(a.ctx.$('dashCostHint').textContent, DEFAULT_HINT, '說明回到預設');
    a.pend[1].res({ ok: false, error: 'boom' }); await p;
    a.toggle();
    ok(!/777/.test(a.all()) && a.ctx.$('dashCost').innerHTML.includes('讀取失敗'), '讀取失敗後切占比模式：不畫回甲店', a.all().slice(0, 200));
  }
  {
    const a = await loadedA();
    a.to('AAA', '2026-11'); const p = a.load();
    ok(!/777/.test(a.all()), '同店換結束月份：讀取中不留原月份');
    a.pend[1].res({ ok: false, error: 'boom' }); await p; a.toggle();
    ok(!/777/.test(a.all()) && a.ctx.$('dashCost').innerHTML.includes('讀取失敗'), '同店換月失敗：不畫回', a.all().slice(0, 200));
    a.to('AAA', '2026-12'); a.load();
    ok(shows(a.all(), A) && a.pend.length === 2, '切回讀過的月份：用快取畫回、不重讀');
  }
  {
    const a = await loadedA();
    let p = a.load(true);
    ok(shows(a.ctx.$('dashStats').innerHTML, A), '同店同月重新整理中：原數字留著');
    a.pend[1].res(trend(A + 5)); await p;
    ok(shows(a.ctx.$('dashStats').innerHTML, A + 5), '重新整理成功換新數字');
    p = a.load(true); a.pend[2].res({ ok: false, error: 'boom' }); await p; a.toggle();
    ok(!/777/.test(a.all()) && a.ctx.$('dashCost').innerHTML.includes('讀取失敗'), '重新整理失敗：舊數字不畫回', a.all().slice(0, 200));
  }
  {
    const a = await loadedA();
    a.to('BBB'); const pB = a.load();
    a.to('AAA'); a.load();
    a.pend[1].res(trend(B)); await pB; a.toggle();
    ok(shows(a.all(), A) && !/333/.test(a.all()), '過期回應（乙店晚到）不蓋掉甲店');
    a.to('BBB'); const p2 = a.load(); a.to('AAA'); a.load(); a.pend[2].res({ ok: false, error: 'late' }); await p2;
    ok(shows(a.all(), A) && !a.ctx.$('dashCost').innerHTML.includes('讀取失敗'), '過期的失敗回應也不清掉甲店');
    a.to('CCC'); a.toggle();
    ok(a.ctx.$('dashStats').innerHTML.includes((A + 1).toLocaleString('zh-TW')) && vm.runInContext('DASH.key', a.ctx) === 'AAA|2026-12', '資料記得屬於哪個店月');
    for (const id of IDS) a.ctx.$(id).innerHTML = '';
    a.toggle();
    ok(!/777/.test(a.all()), '店別不符時重新渲染不畫', a.all().slice(0, 200));
  }
})();

console.log('\n══ 10) 讀取中／失敗不留上一家店的算式卡 ══');
done.then(async () => {
  const els = {}, el = id => els[id] || (els[id] = { innerHTML: id === 'dashXsup' ? '上一家店' : '' });
  let seen;
  const ctx = { console, STORE: 'AAA', ym: () => '2026-12', $: el, VCACHE: {}, VGEN: 0, DASH: [], RESULTS: [],
    vGet: () => null, vKey: k => k, vSet() {}, renderDash() {}, esc: String,
    post: async () => { seen = el('dashXsup').innerHTML; return { ok: false, error: 'x' }; } };
  vm.createContext(ctx);
  vm.runInContext(cut('async function loadDash(force){', 'function bars(data,') + '\nglobalThis.__p=loadDash();', ctx);
  await ctx.__p;
  ok(seen === '' && el('dashXsup').innerHTML === '', '讀取中與讀取失敗都清掉', [seen, el('dashXsup').innerHTML]);
  console.log(`\n${fail ? '❌' : '✅'} dash-xsup-front：通過 ${pass}，失敗 ${fail}`);
  if (fail) process.exit(1);
}).catch(e => { console.error(e); process.exit(1); });
