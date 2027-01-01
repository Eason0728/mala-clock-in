/**
 * 自訂加薪／自訂扣款每月沿用（主管 2026-12-28 拍板；設計 docs/decisions/0007-自訂加扣每月沿用-20261228.md）
 *
 * 規則白話版：
 *   新月份自動沿用上個月的自訂加薪（含多筆）與自訂扣款，名稱、金額全部都帶，不用按儲存就算進應發／應扣。
 *   2026-12 起（11 月帶進 12 月）；2026-11 以前完全不變。當月有填用當月的；當月清掉＝當月 0、之後也不再帶。
 *   加薪、扣款各看各的。同店同工號才帶。已鎖定月份的數字不動；往前看到已鎖定的月份，用那個月真正發出去的明細。
 *
 * 手算對照（全部虛構；「應發差」＝跟「11 月什麼都沒填」的同一個人比，正職底薪 30000＋職能 3000＋夜間 3000）：
 *   A 11 月加薪「開店加給 1000」＋第二筆「種子計畫 500」、扣款「制服 200」，12 月沒有任何工時列
 *       → 12 月應發差 +1500、應扣差 +200、實付差 +1300
 *   B A 的 12 月沒人存過、12 月也沒鎖 → 2027-01 照樣 +1500／−200（沿用鏈接得下去）；2027-03 也一樣
 *   C 12 月自己填「開店加給 800」（沒填扣款）→ 12 月 +800、扣款仍沿用 200；1 月 +800／−200
 *   D 12 月把加薪清掉 → 12 月 +0、扣款 200；1 月、2 月加薪都不再出現
 *   E 10 月有填、11 月空白 → 11 月 0（不沿用）、12 月也 0（只看 11 月）
 *   F 11 月已鎖定、明細發的是 1500，之後工時列被改成 9999 → 12 月仍帶 1500（看真正發的）
 *   G 11 月金額 1000.4（明細四捨五入發 1000）→ 12 月帶 1000
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const { load, ftEmp } = require('./helpers/payroll-vm');
const GS = require('./helpers/gs-sandbox');
const { withCustom } = require('./helpers/custom-carry-page');

let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 1200) + '\n   應為 ' + String(w).slice(0, 1200)); }
};
const ok = (c, m, extra) => { if (c) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + (extra === undefined ? '' : '\n   ' + JSON.stringify(extra).slice(0, 1200))); } };
const J = (x) => JSON.parse(JSON.stringify(x));
const ROOT = path.join(__dirname, '..');
/* 改版前的薪資頁與後端（main 3b7125f：併 PAY-1 後、沒有沿用功能的那一版）：測「舊版頁面」送回來的東西、以及 11 月以前逐字不變 */
const BASE = '3b7125f';
const show = (f) => { try { return cp.execFileSync('git', ['-C', ROOT, 'show', BASE + ':' + f], { encoding: 'utf8', maxBuffer: 1 << 27, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { throw new Error('取不到比對基準 ' + BASE + '（淺層複製？請 git fetch --unshallow）'); } };
const OLD_HTML = show('payroll.html'), OLD_GS = show('apps-script/Payroll.gs'), NEW_HTML = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
if (/PAY_CARRY_FROM/.test(OLD_GS)) throw new Error('基準 ' + BASE + ' 已含本功能：基準設錯');

const ST = 'SSLGF', ST2 = 'SSLHQ';
const E = (id, o) => ftEmp(Object.assign({ emp_id: id, name: '代號' + id }, o || {}));
const row = (ym, emp, o) => Object.assign({ ym, emp_id: emp, store: ST, hours: '', extra_ot: 0, personal_h: '', sick_h: '', menstrual_h: '', disaster_h: '', annual_h: '', deduct_days: '', work_days: '', holiday_h: '',
  wage_override: 0, dorm_override: '', meal_on: 0, full_attend: 0, support: '[]', updated_at: 't', hours_manual: '2', custom_add_label: '', custom_add_amt: 0, custom_add_more: '[]', custom_ded_label: '', custom_ded_amt: 0 }, o || {});
const NOV = { custom_add_label: '開店加給', custom_add_amt: 1000, custom_add_more: '[{"label":"種子計畫","amt":500}]', custom_ded_label: '制服', custom_ded_amt: 200 };
const HOL = ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03'].map((ym) => ({ ym, red_days: 9, dates: '', note: '', store: '' }));
/** 已鎖定月份的薪資列＋明細 */
const final = (ym, emp, adds, deds) => ({ run: { ym, emp_id: emp, name: '代號' + emp, store: ST, status: 'final', gross: 1, deduction: 1, net: 1 },
  item: adds.map((x) => ({ ym, emp_id: emp, store: ST, item_type: 'earning', item_key: 'custom_add', item_label: x[0], qty: '', rate: '', amount: x[1], source: 'auto' }))
    .concat(deds.map((x) => ({ ym, emp_id: emp, store: ST, item_type: 'deduction', item_key: 'custom_ded', item_label: x[0], qty: '', rate: '', amount: x[1], source: 'auto' }))) });
function env(o) {
  o = o || {};
  const s = load({ today: o.today || '2027-03-20', payrollSrc: o.src, clock: o.clock || {}, data: { master: J(o.master || [E('E1'), E('E2')]), input: J(o.input || []), run: J(o.run || []), item: J(o.item || []),
    holiday: J(HOL), config: [], bonus: [], audit: [], leave_type: [], leave_span: [], leave_event: [], xmap: [], cost_snapshot: [],
    store: [{ code: ST, name: '甲店', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }, { code: ST2, name: '乙店', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] } });
  vm.runInContext("CONFIG.ADMIN_KEY='k'; currentYmTaipei = function () { return __TODAY.slice(0,7); }; payHolidaySync = function () { return {}; }; payReadNoCreate_ = function (k) { return payRead(k); };", s);
  s.post = (act, b) => { vm.runInContext('PAY_SF_READ_BAD = {};', s); return J(s.call('PAYROLL_HANDLERS.' + act, Object.assign({ admin_key: 'k', store: ST }, b))); };
  s.page = (act, b, clear) => s.post(act, withCustom(s.post, act, b, clear));   // 剛開頁的現行薪資頁送的格式（自訂項走 custom＝值＋指紋）
  s.calc = (ym, b) => s.post('payroll_calc', Object.assign({ ym }, b || {}));
  s.one = (ym, emp, b) => { const r = s.calc(ym, b); if (!r.ok) throw new Error(JSON.stringify(r)); return r.results.find((x) => x.emp_id === (emp || 'E1')); };
  s.inputs = (ym, b) => s.post('payroll_inputs', Object.assign({ ym, att_fmt: 2 }, b || {}));
  s.rows = (ym, emp) => s.__DATA.input.filter((r) => r.ym === ym && (!emp || r.emp_id === emp));
  return s;
}
const adds = (r) => r.earn.filter((x) => x.item_key === 'custom_add').map((x) => [x.item_label, x.amount]);
const deds = (r) => r.ded.filter((x) => x.item_key === 'custom_ded').map((x) => [x.item_label, x.amount]);
const both = (r) => [adds(r), deds(r)];
const A2 = [['開店加給', 1000], ['種子計畫', 500]], D1 = [['制服', 200]];

/* ── 前端：抓真的函式（舊版頁面＝基準、新版頁面＝現在） ── */
function grabFn(html, head) {
  const i = html.indexOf(head);
  if (i < 0) throw new Error('payroll.html 找不到 ' + head);
  let d = 0;
  for (let k = html.indexOf('{', i); k < html.length; k++) { if (html[k] === '{') d++; else if (html[k] === '}' && !--d) return html.slice(i, k + 1); }
  throw new Error('括號沒配對 ' + head);
}
const grabLine = (html, head) => { const i = html.indexOf(head); if (i < 0) throw new Error('找不到 ' + head); return html.slice(i, html.indexOf('\n', i)); };
const CUST_FN = ['customOn()', 'customApply(r)', 'customBase(id,g)', 'customVal(id,g)', 'customNow(id,g)', 'customBody(fpOnly)', 'customChanged(id,g)', 'customSet(id,g,i,k,el)', 'attNoCustom(A)', 'attStrip(att)', 'carryOff(id,g)', 'customName(v)', 'customAmt(v)', 'customOne(l,a,g)'];
const custSrc = (html) => [grabLine(html, 'let CUST0='), grabLine(html, 'const CUSTOM_KEYS='), grabLine(html, 'const customBlank='), grabLine(html, 'const CUSTOM_LABEL=')].map((x) => x.replace(/^(let|const) /, 'var ')).concat(CUST_FN.map((f) => grabFn(html, 'function ' + f)));
function page(html, resp) {
  const isNew = html.includes('function carryOff(');
  const src = [grabLine(html, 'const n=v=>'), grabLine(html, 'const ATT_PUNCH_COLS='), 'var ATT={},ATT0={},ATT_FMT=0,ATT_VER="",STATUS="draft",MASTER=[];', 'function markAttDirty(){} function renderAtt(){} function attForeign(){return false} function carryTag(){}']
    .concat(['attClone(o)', 'attFmtFrom(r)', 'attFw()', 'attLegacyRow(A)', 'attIsManual(A,k)', 'attFieldEdited(A,A0,k)', 'attHumanSet(A)', 'attSavePayload(att,att0)'].map((f) => grabFn(html, 'function ' + f)))
    .concat([grabFn(html, 'function attAfterSave(sent,ver)')])
    .concat(isNew ? custSrc(html) : []);
  const c = vm.createContext({ JSON, Math, Object, Array, String, Number, parseFloat, isNaN, isFinite });
  vm.runInContext(src.join('\n'), c);
  c.__r = J(resp);
  vm.runInContext('ATT=__r.inputs; attFmtFrom(__r);' + (isNew ? 'customApply(__r);' : ''), c);
  const cust = (o) => (isNew ? Object.assign(o, { inputs: J(vm.runInContext('attStrip', c)(o.inputs)), custom: J(vm.runInContext('customBody()', c)) }) : o);
  /* 在格子裡打字：新版走真的 customSet，舊版寫 ATT（當時的寫法） */
  const type = (id, g, i, l, a) => { c.__t = [id, g, i, l, a]; vm.runInContext("customSet(__t[0],__t[1],__t[2],0,{value:String(__t[3])}); customSet(__t[0],__t[1],__t[2],1,{value:String(__t[4])})", c); };
  return { c, isNew, get ATT() { return vm.runInContext('ATT', c); }, kind(id, g) { c.__a = [id, g]; return vm.runInContext('customBase(__a[0],__a[1]).k', c); },
    body() { return Object.assign(cust({ inputs: J(vm.runInContext('attSavePayload(ATT,ATT0)', c)), att_fmt: 2, att_ver: vm.runInContext('ATT_VER', c) }), isNew ? { att_save: 1 } : {}); },
    calcBody() { return cust({ inputs: J(this.ATT), att_fmt: 2, att_edit: {} }); },
    after(sent, r) { c.__s = sent; c.__v = r; vm.runInContext('attAfterSave(__s,__v.att_ver); customApply(__v)', c); },
    add(id, l, a, more) { if (isNew) { type(id, 'add', 0, l, a); (more || []).forEach((x, i) => type(id, 'add', i + 1, x.label, x.amt)); if (!more) for (let i = (J(vm.runInContext('customVal', c)(id, 'add')) || []).length - 1; i > 0; i--) type(id, 'add', i, '', ''); }
      else { const A = this.ATT[id]; A.custom_add_label = l; A.custom_add_amt = a || 0; A.custom_add_more = more || []; } },
    ded(id, l, a) { if (isNew) type(id, 'ded', 0, l, a); else { this.ATT[id].custom_ded_label = l; this.ATT[id].custom_ded_amt = a || 0; } },
    off(id, g) { c.__a = [id, g]; vm.runInContext('carryOff(__a[0],__a[1])', c); } };
}

console.log('\n── ① 新月份沒有任何工時列 → 沿用上個月、直接算進薪資（手算 A） ──');
{
  const z = env().one('2026-12'), s = env({ input: [row('2026-11', 'E1', NOV)] }), r = s.one('2026-12');
  eq(both(r), [A2, D1], '①-1 12 月明細帶出 11 月的兩筆加薪＋一筆扣款');
  eq([r.gross - z.gross, r.deduction - z.deduction, r.net - z.net], [1500, 200, 1300], '①-2 應發 +1500、應扣 +200、實付 +1300');
  const it = s.__DATA.item.filter((x) => x.ym === '2026-12' && x.emp_id === 'E1' && /^custom_/.test(x.item_key)).map((x) => [x.item_key, x.item_label, x.amount, x.source]);
  eq(it, [['custom_add', '開店加給', 1000, 'auto'], ['custom_add', '種子計畫', 500, 'auto'], ['custom_ded', '制服', 200, 'auto']], '①-3 寫進 payroll_item（薪資單、匯出、LINE、儀表板都讀這張）');
  eq(s.rows('2026-12').length, 0, '①-4 只是推算，沒有寫任何 12 月工時列');
  const i = s.inputs('2026-12');
  eq(i.inputs.E1._carry, { from: '2026-11', add: A2, ded: D1 }, '①-5 出勤資料回沿用旗標 _carry');
  eq([i.inputs.E1.custom_add_label, i.inputs.E1.custom_add_amt, i.inputs.E1.custom_add_more, i.inputs.E1.custom_ded_label, i.inputs.E1.custom_ded_amt], ['開店加給', 1000, [{ label: '種子計畫', amt: 500 }], '制服', 200], '①-6 欄位值＝上個月的值（畫面直接顯示）');
  eq(i.custom_carry.list, [{ emp_id: 'E1', name: '代號E1', add: A2, ded: D1 }], '①-7 本月沿用清單：誰、哪些項目、金額');
  ok(!('_carry' in (i.inputs.E2 || {})), '①-8 11 月沒填的人沒有旗標');
  const m = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 });
  eq(m.custom_carry.list.map((x) => x.emp_id), ['E1'], '①-9 payroll_month 也帶清單');
}
{ // 12 月已有工時列（存過工時、自訂欄空白、沒有記號）＝沒填過 → 沿用；'1' 整列手填、空白舊格式、'2'、'0' 都一樣
  ['1', '', '2', '0'].forEach((h) => {
    const s = env({ input: [row('2026-11', 'E1', NOV), row('2026-12', 'E1', { hours_manual: h, hours: h === '2' ? '' : 0, custom_add_more: h === '' ? '' : '[]' })] });
    eq(both(s.one('2026-12')), [A2, D1], '①-10 過渡月：12 月已有工時列（hours_manual=' + (h || '空白') + '）但自訂欄空白 → 沿用');
  });
}

console.log('\n── ② 上個月也是沿用來的 → 接得下去（手算 B） ──');
{
  const s = env({ input: [row('2026-11', 'E1', NOV)] });
  eq([both(s.one('2027-01')), both(s.one('2027-03'))], [[A2, D1], [A2, D1]], '②-1 12、1、2 月都沒人存 → 1 月、3 月照樣沿用');
  eq(s.inputs('2027-03').inputs.E1._carry.from, '2027-02', '②-2 標示寫「上個月」＝2 月');
}

console.log('\n── ③ 當月有填用當月的；加薪、扣款各看各的（手算 C） ──');
{
  const s = env({ input: [row('2026-11', 'E1', NOV), row('2026-12', 'E1', { custom_add_label: '開店加給', custom_add_amt: 800 })] });
  eq([both(s.one('2026-12')), both(s.one('2027-01'))], [[[['開店加給', 800]], D1], [[['開店加給', 800]], D1]], '③-1 12 月加薪用 800、扣款沿用 200；1 月帶 12 月的 800');
  eq(s.inputs('2026-12').inputs.E1._carry, { from: '2026-11', ded: D1 }, '③-2 只有扣款標沿用');
}

console.log('\n── ④ 存檔：沒動＝繼續沿用；改了、清掉＝當月作主（手算 D；舊版頁面與新版頁面都測） ──');
{ // 舊版頁面（改版前就開著、不送指紋）：2026-12 起同樣五種操作一律不收、一格不寫、請人重新整理（外部審查 2026-12-28 第 2 輪定案；原本是靠猜的收）
  const OPS = { '什麼都沒改': () => {}, '只改額外加班': (p) => { p.ATT.E1.extra_ot = 2; }, '改加薪金額': (p) => p.add('E1', '開店加給', 800), '清掉加薪': (p) => p.add('E1', '', ''), '兩邊都清掉': (p) => { p.add('E1', '', ''); p.ded('E1', '', ''); } };
  Object.keys(OPS).forEach((k) => {
    const s = env({ input: [row('2026-11', 'E1', NOV), row('2026-11', 'E2', { custom_add_label: '交通', custom_add_amt: 300 })] }), p = page(OLD_HTML, s.inputs('2026-12')), b4 = JSON.stringify(s.__DATA);
    OPS[k](p); const r = s.post('payroll_input_set', Object.assign({ ym: '2026-12' }, p.body()));
    eq([r.ok, /重新整理/.test(r.message), JSON.stringify(s.__DATA) === b4, both(s.one('2026-12'))], [false, true, true, [A2, D1]], '④-0 舊版頁面：' + k + '就存 → 不收、一格不寫，沿用照舊');
  });
}
[['現行頁面', NEW_HTML]].forEach(([nm, html]) => {
  const start = () => { const s = env({ input: [row('2026-11', 'E1', NOV), row('2026-11', 'E2', { custom_add_label: '交通', custom_add_amt: 300 })] }); return [s, page(html, s.inputs('2026-12'))]; };
  const save = (s, p) => s.post('payroll_input_set', Object.assign({ ym: '2026-12' }, p.body()));
  {
    const [s, p] = start(), r = save(s, p);
    eq([r.ok, s.rows('2026-12').length], [true, 0], '④-1 ' + nm + '：什麼都沒改就存 → 不會把沿用值存成當月自己的');
  }
  {
    const [s, p] = start(); p.ATT.E1.extra_ot = 2;
    const r = save(s, p), w = s.rows('2026-12');
    eq([r.ok, w.length, w[0].extra_ot, w[0].custom_add_amt, w[0].custom_add_more, w[0].custom_ded_amt, w[0].custom_own || ''], [true, 1, 2, 0, '[]', 0, ''], '④-2 ' + nm + '：只改額外加班 → 存那一格，自訂欄留空白、沒有記號');
    s.__DATA.input.find((x) => x.ym === '2026-11' && x.emp_id === 'E1').custom_add_amt = 1100;
    eq(adds(s.one('2026-12')), [['開店加給', 1100], ['種子計畫', 500]], '④-3 ' + nm + '：之後 11 月改了，12 月跟著（還是沿用）');
  }
  {
    const [s, p] = start(); p.add('E1', '開店加給', 800);
    const r = save(s, p), w = s.rows('2026-12', 'E1')[0];
    eq([r.ok, w.custom_add_amt, w.custom_own, w.hours], [true, 800, '2026-12|E1|A', ''], '④-4 ' + nm + '：改加薪金額 → 當月作主；扣款沒動仍沿用、時數仍跟打卡');
    eq([both(s.one('2026-12')), both(s.one('2027-01'))], [[[['開店加給', 800]], D1], [[['開店加給', 800]], D1]], '④-5 ' + nm + '：12 月、1 月都用 800');
  }
  {
    const [s, p] = start(); p.add('E1', '', '');
    const r = save(s, p);
    eq([r.ok, both(s.one('2026-12')), both(s.one('2027-01')), both(s.one('2027-02'))], [true, [[], D1], [[], D1], [[], D1]], '④-6 ' + nm + '：清掉加薪 → 12 月 0，1、2 月也不再帶；扣款照帶');
    const p2 = page(html, s.inputs('2026-12')); p2.ATT.E2.extra_ot = 1;
    eq([save(s, p2).ok, both(s.one('2026-12'))], [true, [[], D1]], '④-7 ' + nm + '：清掉之後重新整理、改別人再存 → 還是清掉的');
  }
  {
    const [s, p] = start(); p.add('E1', '', ''); p.ded('E1', '', '');
    const r = save(s, p), w = s.rows('2026-12', 'E1');
    eq([r.ok, w.length, w[0] && w[0].hours_manual, w[0] && w[0].custom_own, both(s.one('2026-12')), both(s.one('2027-01'))], [true, 1, '0', '2026-12|E1|AD', [[], []], [[], []]], '④-8 ' + nm + '：兩邊都清掉（頁面不會送這個人）→ 留一列記號、本店時數不凍結、之後不再帶');
    eq(adds(s.one('2026-12', 'E2')), [['交通', 300]], '④-9 ' + nm + '：別的同仁不受影響');
  }
});
{ // 整店只有一位有沿用、把他清掉
  const s = env({ input: [row('2026-11', 'E1', NOV)] }), p = page(NEW_HTML, s.inputs('2026-12'));
  p.off('E1', 'add'); p.off('E1', 'ded');
  s.post('payroll_input_set', Object.assign({ ym: '2026-12' }, p.body()));
  eq(both(s.one('2026-12')), [[], []], '④-10 新版頁面「本月不沿用」：整店只有這一位 → 照樣清得掉');
  const t = env({ input: [row('2026-11', 'E1', NOV)] }), q = page(NEW_HTML, t.inputs('2026-12'));
  q.add('E1', '', ''); q.ded('E1', '', '');
  eq(Object.keys(q.body().inputs), [], '④-10b 前提：直接把格子刪空、整店只有他 → 送出去的是空的');
  t.post('payroll_input_set', Object.assign({ ym: '2026-12' }, q.body()));
  eq(both(t.one('2026-12')), [[], []], '④-10c 新版頁面標明這是「儲存」→ 照樣清得掉，不會當成整月清除');
  s.page('payroll_input_set', { ym: '2026-12', inputs: {}, att_fmt: 2, att_ver: s.inputs('2026-12').att_ver }, true);
  eq([both(s.one('2026-12')), s.rows('2026-12').length], [[A2, D1], 0], '④-11 「清除本月全部手填」＝回到沒人動過 → 又沿用上個月（畫面文字有寫）');
}
{
  const s = env({ input: [row('2026-11', 'E1', NOV)] });
  let p = page(NEW_HTML, s.inputs('2026-12'));
  p.add('E1', '開店加給', 800); s.post('payroll_input_set', Object.assign({ ym: '2026-12' }, p.body()));
  p = page(NEW_HTML, s.inputs('2026-12')); p.add('E1', '', ''); s.post('payroll_input_set', Object.assign({ ym: '2026-12' }, p.body()));
  eq([both(s.one('2026-12')), both(s.one('2027-01'))], [[[], D1], [[], D1]], '④-12 先改成 800、再清掉 → 不會跳回 11 月的 1500');
}

console.log('\n── ⑤ 上線前就開著的舊分頁（沒看過沿用值） ──');
{
  const src = [row('2026-11', 'E1', NOV), row('2026-12', 'E2', { extra_ot: 1 })];
  const oldSrv = env({ src: OLD_GS, input: src }), tab = page(OLD_HTML, oldSrv.inputs('2026-12'));   // 舊後端給的資料
  const s = env({ input: src });
  tab.ATT.E2.extra_ot = 3; tab.ATT.E1 = Object.assign({ custom_add_label: '', custom_add_amt: 0, custom_add_more: [], custom_ded_label: '', custom_ded_amt: 0 }, tab.ATT.E1, { extra_ot: 2 });
  const r = s.post('payroll_input_set', Object.assign({ ym: '2026-12' }, tab.body()));
  eq([r.ok, r.error, s.rows('2026-12').length], [false, 'att_ver_bad', 1], '⑤-1 舊分頁存檔 → 請人重新整理、一格不寫（不會誤清沿用值）');
  ok(/重新整理/.test(r.message), '⑤-2 訊息叫人重新整理', r.message);
  s.calc('2026-12'); const b4 = JSON.stringify(s.__DATA), no = (act, b, m) => { const x = s.post(act, Object.assign({ ym: '2026-12' }, b)); eq([x.ok, /重新整理/.test(x.message), JSON.stringify(s.__DATA) === b4], [false, true, true], m); };
  no('payroll_calc', tab.calcBody(), '⑤-3 舊分頁按「重新計算」（送空白自訂欄）→ 不算、草稿不動，不會被空白蓋掉');
  no('payroll_calc', { inputs: { E1: { custom_add_label: '臨時', custom_add_amt: 50, custom_add_more: [] } } }, '⑤-4 舊分頁有填東西再重算 → 也不收（分不清是不是現在的值）');
  no('payroll_input_set', { inputs: { E1: { hours: 0, extra_ot: 2, support: [], custom_add_label: '', custom_add_amt: 0, custom_add_more: [], custom_ded_label: '', custom_ded_amt: 0 } } }, '⑤-5 不帶版本的舊存法送空白自訂欄 → 不收，不會算成清掉');
  no('payroll_input_set', { inputs: s.inputs('2026-12').inputs }, '⑤-6 不帶版本的舊存法原樣送回看到的沿用值 → 不收，不會存成當月自己的');
  const cut = J(s.inputs('2026-12').inputs); Object.assign(cut.E1, { custom_add_label: '', custom_add_amt: 0, custom_add_more: [] });
  no('payroll_input_set', { inputs: cut }, '⑤-7 不帶版本但看過沿用值、清掉 → 不收，請人重新整理後再清');
}
{
  const s = env({ input: [row('2026-11', 'E1', NOV)] }), p = page(NEW_HTML, s.inputs('2026-12')); p.add('E1', '', '');
  eq(both(s.one('2026-12', 'E1', p.calcBody())), [[], D1], '⑤-8 看過沿用值、清掉還沒存就按重新計算 → 照清掉的算');
  eq(s.post('payroll_calc', Object.assign({ ym: '2026-12' }, p.calcBody())).custom_carry.list, [{ emp_id: 'E1', name: '代號E1', ded: D1 }], '⑤-9 清單只剩真的沿用的那一邊');
}

console.log('\n── ⑥ 2026-11 以前不沿用、逐字不變（手算 E） ──');
{
  const input = [row('2026-10', 'E1', NOV), row('2026-11', 'E2', NOV)];
  const s = env({ input });
  eq([both(s.one('2026-11')), both(s.one('2026-12'))], [[[], []], [[], []]], '⑥-1 10 月有填、11 月空白 → 11 月 0，12 月也 0（只看 11 月）');
  ['2026-10', '2026-11'].forEach((ym) => {
    const a = env({ input }), b = env({ input, src: OLD_GS }), S = JSON.stringify;
    eq(S(a.inputs(ym)), S(b.inputs(ym)), '⑥-2 ' + ym + ' payroll_inputs 回應跟改版前逐字相同');
    eq(S(a.post('payroll_month', { ym, att_fmt: 2 })), S(b.post('payroll_month', { ym, att_fmt: 2 })), '⑥-3 ' + ym + ' payroll_month 回應逐字相同');
    const body = { ym, inputs: { E1: { extra_ot: 1, custom_add_label: 'x', custom_add_amt: 5, _edit: [] } }, att_fmt: 2, att_ver: b.inputs(ym).att_ver || '0-811c9dc5' };
    const run = (e) => { const w = e.post('payroll_input_set', body); return S([w, e.__DATA.input, e.calc(ym), e.__DATA.run, e.__DATA.item]); };
    eq(run(a), run(b), '⑥-4 ' + ym + ' 存檔、重算、寫進試算表的內容逐字相同');
  });
  const n = [row('2026-12', 'E1', { extra_ot: 1 })], a = env({ input: n }), b = env({ input: n, src: OLD_GS });
  /* 2026-12 起多的：custom_base（空的）、att_ver 前面的 c、custom_ver、run_ver；拿掉之後要逐字相同 */
  const bare = (r) => { const o = J(r); if (o.custom_base) { eq(o.custom_base.by, {}, '⑥-5 （前提）custom_base 是空的'); delete o.custom_base; }
    if (o.custom_ver !== undefined) { ok(/^c\d+-[0-9a-f]+$/.test(o.custom_ver) && (o.att_ver === undefined || o.att_ver === o.custom_ver), '⑥-5 （前提）custom_ver＝存檔版本'); delete o.custom_ver; }
    if (o.run_ver !== undefined) { ok(/^r1-\d+-\d+-[0-9a-f]{16}$/.test(o.run_ver), '⑥-5 （前提）run_ver＝結果版本'); delete o.run_ver; } if (o.att_ver) o.att_ver = o.att_ver.replace(/^c/, ''); return o; };
  const all = (e) => JSON.stringify([bare(e.inputs('2026-12')), bare(e.calc('2026-12')), bare(e.post('payroll_month', { ym: '2026-12', att_fmt: 2 })), e.__DATA.run, e.__DATA.item]);
  eq(all(a), all(b), '⑥-5 2026-12、沒有人有自訂項 → 回應與寫入逐字相同');
  const x = env({ input: [row('2026-11', 'E1', NOV)] });
  ['9999-12', '', '2026/12', null].forEach((v) => { vm.runInContext('PAY_CARRY_FROM = ' + JSON.stringify(v) + ';', x); eq(both(x.one('2026-12')), [[], []], '⑥-6 起算月份＝' + JSON.stringify(v) + ' → 整個不沿用（停用開關）'); });
}

console.log('\n── ⑦ 已鎖定的月份（手算 F、G） ──');
{
  const f = final('2026-11', 'E1', A2, D1);
  const s = env({ run: [f.run], item: f.item, input: [row('2026-11', 'E1', { custom_add_label: '改過', custom_add_amt: 9999 })] });
  eq(both(s.one('2026-12')), [A2, D1], '⑦-1 11 月已鎖定 → 帶真正發出去的明細，不看鎖定後被改的工時列');
  const g = final('2026-11', 'E1', [], []);
  eq(both(env({ run: [g.run], item: g.item, input: [row('2026-11', 'E1', NOV)] }).one('2026-12')), [[], []], '⑦-2 11 月已鎖定、明細沒有自訂項 → 不帶');
  const g2 = final('2026-11', 'E2', [], []);
  eq(both(env({ run: [g2.run], item: g2.item, input: [row('2026-11', 'E1', NOV)] }).one('2026-12')), [[], []], '⑦-3 11 月已鎖定、這個人沒有薪資列 → 不帶');
  const h = final('2026-11', 'E1', A2, []);
  h.item.push({ ym: '2026-11', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'custom_add', item_label: '手動明細', amount: 77, source: 'manual' });
  eq(adds(env({ run: [h.run], item: h.item }).one('2026-12')), A2, '⑦-4 手動加的明細不當成自訂加薪帶走');
  eq(adds(env({ input: [row('2026-11', 'E1', { custom_add_label: '', custom_add_amt: 1000.4 })] }).one('2026-12')), [['自訂加薪', 1000]], '⑦-5 11 月 1000.4、名稱空白 → 帶明細實際發的 1000、名稱「自訂加薪」');
}
{ // 整個流程：12 月試算 → 看清單 → 鎖定 → 之後 11 月再怎麼改，12 月不變、1 月接 12 月真正發的
  const s = env({ today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] });
  s.calc('2026-12');
  const L0 = s.page('payroll_finalize', { ym: '2026-12', lock: true });
  eq([L0.ok, L0.error, L0.list], [false, 'carry_confirm', [{ emp_id: 'E1', name: '代號E1', add: A2, ded: D1 }]], '⑦-6 鎖定前沒看過清單 → 回沿用清單、不鎖');
  ok(/代號E1（E1）：開店加給 \+1,000、種子計畫 \+500；扣 制服 200/.test(L0.message), '⑦-7 清單寫人、項目、金額', L0.message);
  eq(s.post('payroll_month', { ym: '2026-12', att_fmt: 2 }).custom_carry.sig, L0.sig, '⑦-8 開頁帶的清單指紋＝鎖定要的指紋（畫面先給人看過就不用問第二次）');
  eq(s.page('payroll_finalize', { ym: '2026-12', lock: true, confirm_carry: L0.sig + 'x' }).error, 'carry_confirm', '⑦-9 指紋不對 → 不鎖');
  const L1 = s.page('payroll_finalize', { ym: '2026-12', lock: true, confirm_carry: L0.sig });
  eq([L1.ok, L1.status], [true, 'final'], '⑦-10 看過清單 → 鎖定');
  ok(/沿用上月自訂項已確認：1 人/.test(s.__DATA.audit.map((a) => a.reason).join()), '⑦-11 操作紀錄留一句', s.__DATA.audit);
  const snap = JSON.stringify([s.__DATA.run, s.__DATA.item]);
  s.__DATA.input.find((x) => x.ym === '2026-11').custom_add_amt = 9999;
  const m = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 });
  eq([m.run.status, both(m.run.results.find((x) => x.emp_id === 'E1')), JSON.stringify([s.__DATA.run, s.__DATA.item]) === snap], ['final', [A2, D1], true], '⑦-12 鎖定後 11 月被改 → 12 月數字、試算表都不動');
  eq([m.inputs.E1.custom_add_amt, m.inputs.E1._carry], [1000, { from: '2026-11', add: A2, ded: D1 }], '⑦-13 鎖定月的出勤資料也照鎖定當時顯示');
  eq(both(s.one('2027-01')), [A2, D1], '⑦-14 1 月接 12 月真正發的，不是被改過的 11 月');
  eq(s.post('payroll_input_set', { ym: '2026-12', inputs: {} }).error, 'locked', '⑦-15 鎖定月不能存');
}
{ // 舊草稿（上線前算的，沒有沿用）→ 開頁自動重算；鎖定前也擋
  const s = env({ today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] });
  vm.runInContext("PAY_CARRY_FROM = '9999-12';", s); s.calc('2026-12'); vm.runInContext("PAY_CARRY_FROM = '2026-12';", s);
  const L = s.page('payroll_finalize', { ym: '2026-12', lock: true });
  eq([L.error, L.list.map((x) => [x.name, x.new_net - x.old_net])], ['stale_run', [['代號E1', 1300]]], '⑦-16 上線前的 12 月草稿直接鎖 → 擋下、要求重算（實付差 +1300）');
  const m = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 });
  eq([m.carry_recalc, both(m.run.results.find((x) => x.emp_id === 'E1'))], [true, [A2, D1]], '⑦-17 開頁 → 自動重算成有沿用的數字');
  ok(!('carry_recalc' in s.post('payroll_month', { ym: '2026-12', att_fmt: 2 })), '⑦-18 再開一次不重算');
  s.__DATA.input.find((x) => x.ym === '2026-11').custom_ded_amt = 300;
  eq(deds(s.post('payroll_month', { ym: '2026-12', att_fmt: 2 }).run.results.find((x) => x.emp_id === 'E1')), [['制服', 300]], '⑦-19 11 月（未鎖）改了扣款 → 12 月草稿開頁自動跟上');
}

console.log('\n── ⑬ 重算失敗（carry_stale）、解鎖後重算、每日草稿重算 ──');
{ // 開頁自動重算失敗 → 標 carry_stale；試算表不動；直接鎖也擋得住；重算成功後標記消失
  const s = env({ today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] });
  vm.runInContext("PAY_CARRY_FROM = '9999-12';", s); s.calc('2026-12'); vm.runInContext("PAY_CARRY_FROM = '2026-12';", s);
  vm.runInContext("var __realCalc = handlePayrollCalc, __calcN = 0; handlePayrollCalc = function () { __calcN++; return { ok: false, error: 'locked' }; };", s);
  const before = JSON.stringify([s.__DATA.run, s.__DATA.item]);
  const m = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 });
  eq([m.ok, m.carry_stale, 'carry_recalc' in m, vm.runInContext('__calcN', s)], [true, true, false, 1], '⑬-1 開頁重算失敗 → 回 carry_stale、只試一次');
  eq(JSON.stringify([s.__DATA.run, s.__DATA.item]) === before, true, '⑬-2 失敗那次不動薪資列與明細');
  vm.runInContext("handlePayrollCalc = function () { throw new Error('x'); };", s);
  eq(s.post('payroll_month', { ym: '2026-12', att_fmt: 2 }).carry_stale, true, '⑬-3 重算丟例外也一樣標');
  vm.runInContext('handlePayrollCalc = __realCalc;', s);
  eq(s.page('payroll_finalize', { ym: '2026-12', lock: true }).error, 'stale_run', '⑬-4 這時直接送鎖定 → 後端擋 stale_run');
  const m2 = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 });
  eq(['carry_stale' in m2, m2.carry_recalc, both(m2.run.results.find((x) => x.emp_id === 'E1'))], [false, true, [A2, D1]], '⑬-5 之後重算成功 → 標記消失、數字有沿用');
}
{ // 前面「算到哪天」那次重算已經失敗：不再試第二次，但也不可以當作沒事
  const s = env({ today: '2026-12-20', input: [row('2026-11', 'E1', NOV)] });
  vm.runInContext("PAY_CARRY_FROM = '9999-12';", s); s.calc('2026-12'); vm.runInContext("PAY_CARRY_FROM = '2026-12';", s);
  s.__DATA.run.forEach((r) => { r.as_of = '2026-12-10'; });
  vm.runInContext("var __calcN = 0; handlePayrollCalc = function () { __calcN++; return { ok: false, error: 'locked' }; };", s);
  const m = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 });
  eq([m.carry_stale, vm.runInContext('__calcN', s)], [true, 1], '⑬-6 前一段重算已失敗 → 照樣標 carry_stale、不重複試');
}
{ // 解鎖後重算：不再看鎖定當時記的，改照現在的 11 月往前推
  const s = env({ today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] });
  s.calc('2026-12');
  const sig = s.page('payroll_finalize', { ym: '2026-12', lock: true }).sig;
  s.page('payroll_finalize', { ym: '2026-12', lock: true, confirm_carry: sig });
  s.__DATA.input.find((x) => x.ym === '2026-11').custom_ded_amt = 300;
  eq(deds(s.post('payroll_month', { ym: '2026-12', att_fmt: 2 }).run.results.find((x) => x.emp_id === 'E1')), [['制服', 200]], '⑬-7 鎖定中：11 月改成 300，12 月仍是 200');
  const u = s.post('payroll_finalize', { ym: '2026-12', lock: false, reason: '測試解鎖' });
  eq([u.ok, u.status], [true, 'draft'], '⑬-8 解鎖');
  eq(both(s.one('2026-12')), [A2, [['制服', 300]]], '⑬-9 解鎖後重算 → 照現在的 11 月（300），不留鎖定當時的 200、也不重複加');
  const L = s.page('payroll_finalize', { ym: '2026-12', lock: true, confirm_carry: sig });
  eq([L.error, L.list[0].ded], ['carry_confirm', [['制服', 300]]], '⑬-10 金額變了 → 舊的確認不算數，要重新看清單才能鎖');
}
{ // 每日草稿重算（payAsOfDaily）：沒有畫面、沒帶 inputs，也要照樣沿用；已鎖定的店不動
  const s = env({ today: '2026-12-20', input: [row('2026-11', 'E1', NOV)] });
  vm.runInContext("PAY_CARRY_FROM = '9999-12';", s); s.calc('2026-12'); vm.runInContext("PAY_CARRY_FROM = '2026-12'; CONFIG.ADMIN_KEY='k';", s);
  const sheetOf = () => ['custom_add', 'custom_ded'].map((k) => s.__DATA.item.filter((x) => x.ym === '2026-12' && x.emp_id === 'E1' && x.item_key === k).map((x) => x.amount));
  eq(sheetOf(), [[], []], '⑬-11 起點：上線前的 12 月草稿沒有自訂項');
  const d = J(s.call('payAsOfDaily'));
  eq([d.done.indexOf(ST + ' 2026-12') >= 0, d.fails], [true, []], '⑬-12 每日重算跑到這家店、沒有失敗');
  eq(sheetOf(), [[1000, 500], [200]], '⑬-13 重算後草稿明細就有沿用的三筆');
  s.call('payAsOfDaily');
  eq(sheetOf(), [[1000, 500], [200]], '⑬-14 再跑一次不會累加');
  eq(s.rows('2026-12').length, 0, '⑬-15 每日重算不替人存工時列（下個月照樣往前接）');
}

console.log('\n── ⑧ 跨店、離職、新進、同工號換人 ──');
{
  const s = env({ master: [E('E1'), E('E1', { store: ST2 }), E('E3', { store: ST2 })], input: [row('2026-11', 'E1', NOV), row('2026-11', 'E3', NOV)] });
  eq([both(s.one('2026-12', 'E1')), both(s.one('2026-12', 'E1', { store: ST2 })), both(s.one('2026-12', 'E3', { store: ST2 }))], [[A2, D1], [[], []], [[], []]], '⑧-1 同工號在別家店、列在別家店 → 都不帶（只認同店同工號）');
  eq(s.inputs('2026-12', { store: ST2 }).custom_carry, undefined, '⑧-2 別家店的沿用清單是空的');
  const before = JSON.stringify(s.__DATA.input), p = page(NEW_HTML, s.inputs('2026-12')); p.off('E1', 'add');
  s.post('payroll_input_set', Object.assign({ ym: '2026-12' }, p.body()));
  eq(JSON.stringify(s.__DATA.input.filter((x) => x.ym !== '2026-12')), before, '⑧-3 存 12 月不動其他月份、其他店的列');
}
{
  const mk = (o) => env({ master: [E('E1', o), E('E2')], input: [row('2026-11', 'E1', NOV)] });
  const has = (s, ym) => { const r = s.calc(ym).results.find((x) => x.emp_id === 'E1'); return r ? both(r) : null; };
  eq(has(mk({ active: 'false', leave_date: '2026-11-30' }), '2026-12'), null, '⑧-4 11/30 離職、已停用 → 12 月沒有這個人');
  { // 改版前這種人會冒出一列只有特休未休折算（2026-12-30 起離職月之後不再折算 → 整列沒有）：其他人跟改版前的後端逐字相同，證明沿用沒有多給一毛
    const d = { master: [E('E1', { leave_date: '2026-11-30' }), E('E2')], input: [row('2026-11', 'E1', NOV)] };
    const x = env(Object.assign({}, d)).calc('2026-12'), y = env(Object.assign({ src: OLD_GS }, d)).calc('2026-12');
    eq(JSON.stringify(x.results), JSON.stringify(y.results.filter((r) => r.emp_id !== 'E1')), '⑧-5 11/30 離職、主檔忘了停用（在職 0 天）→ 12 月沒有這個人的列、不帶；其他人跟改版前逐字相同');
  }
  eq(has(mk({ active: 'false', leave_date: '2026-12-10' }), '2026-12'), [A2, D1], '⑧-6 12/10 離職 → 12 月還在計薪名單，照帶（自訂項本來就不按天數折算）');
  eq(has(mk({ active: 'false', leave_date: '2026-12-10' }), '2027-01'), null, '⑧-7 12/10 離職 → 1 月不帶');
  const s = mk({ hire_date: '2026-12-11' });
  eq(has(s, '2026-12'), [[], []], '⑧-8 主檔到職日 12/11（同工號換人／重新到職）→ 11 月的值不是這個人的，不帶');
  eq(s.inputs('2026-12').custom_carry.skipped, [{ emp_id: 'E1', name: '代號E1', from: '2026-11', hire_date: '2026-12-11', add: A2, ded: D1 }], '⑧-9 有值但沒帶 → 列出來讓會計看（不默默少）');
}

console.log('\n── ⑨ 自訂加薪 JSON 壞掉 ──');
['{oops', '"abc"'].forEach((bad) => {
  const s = env({ today: '2027-01-05', input: [row('2026-11', 'E1', Object.assign({}, NOV, { custom_add_more: bad }))] });
  const i = s.inputs('2026-12'), r = s.one('2026-12');
  ok(/2026-11 的自訂加薪在試算表裡格式壞了/.test(i.inputs.E1._carry.err.add) && i.custom_carry.errors.length === 1, '⑨-1 上個月壞掉（' + bad + '）→ 出勤資料回錯誤', i.inputs.E1._carry);
  eq(both(r), [[], D1], '⑨-2 壞掉的那一邊整個不帶（不帶一半）；扣款照帶');
  ok(!s.rows('2026-12').length && s.rows('2026-11')[0].custom_add_more === bad, '⑨-3 不改試算表的原始資料');
  const L = s.page('payroll_finalize', { ym: '2026-12', lock: true });
  eq([L.ok, L.error, L.list.map((x) => x.emp_id)], [false, 'custom_add_broken', ['E1']], '⑨-4 鎖定 → 擋（不可以少發錢鎖進去）');
  const p = page(OLD_HTML, i); p.ATT.E1.full_attend = 1;   // 不用工時欄：填了工時就會要求 12 月班表，跟這裡要測的無關
  eq([s.post('payroll_input_set', Object.assign({ ym: '2026-12' }, p.body())).ok, !!s.inputs('2026-12').inputs.E1._carry.err], [false, true], '⑨-5 舊版頁面存別的欄位 → 不收，錯誤還在');
  const pn = page(NEW_HTML, i); pn.ATT.E1.full_attend = 1;
  eq([s.post('payroll_input_set', Object.assign({ ym: '2026-12' }, pn.body())).ok, s.rows('2026-12', 'E1')[0].full_attend, !!s.inputs('2026-12').inputs.E1._carry.err], [true, 1, true], '⑨-5b 現行頁面存別的欄位 → 存得進去、錯誤還在，不會被當成「確定沒有」');
  const q = page(NEW_HTML, s.inputs('2026-12')); q.off('E1', 'add'); s.post('payroll_input_set', Object.assign({ ym: '2026-12' }, q.body())); s.calc('2026-12');
  eq([s.page('payroll_finalize', { ym: '2026-12', lock: true }).error, deds(s.one('2026-12'))], ['carry_confirm', D1], '⑨-6 按「本月不沿用」→ 錯誤解除，走到看清單那一步');
});
{
  const s = env({ today: '2027-01-05', input: [row('2026-11', 'E1', NOV), row('2026-12', 'E1', { custom_add_label: 'a', custom_add_amt: 10, custom_add_more: '{x' })] });
  s.calc('2026-12');
  eq([s.inputs('2026-12').inputs.E1.custom_add_more_error, s.page('payroll_finalize', { ym: '2026-12', lock: true }).error, both(s.one('2027-01'))[0]], ['無法解析', 'custom_add_broken', []], '⑨-7 當月自己的壞掉 → 不拿上個月蓋、鎖定擋、下個月也不帶壞值');
  const f = final('2026-11', 'E1', [['開店加給', 1000]], []), t = env({ run: [f.run], item: f.item, input: [row('2026-11', 'E1', Object.assign({}, NOV, { custom_add_more: '{x' }))] });
  eq([both(t.one('2026-12'))[0], t.inputs('2026-12').custom_carry.errors.length], [[], 1], '⑨-8 11 月鎖定時就是壞的（只發了第一筆）→ 12 月報錯，不默默只帶一筆');
}

console.log('\n── ⑩ 記號綁月份與工號、版本 ──');
{
  const s = env({ input: [row('2026-11', 'E1', NOV), row('2026-12', 'E1', { custom_own: '2026-12|E2|AD' }), row('2027-01', 'E1', { custom_own: '2026-12|E1|AD' })] });
  eq([both(s.one('2026-12')), both(s.one('2027-01'))], [[A2, D1], [A2, D1]], '⑩-1 記號的月份或工號跟那一列不同（退回舊版存過檔造成的錯位）→ 不認，照沿用');
  const t = env({ input: [row('2026-11', 'E1', NOV)] }), p = page(NEW_HTML, t.inputs('2026-12'));
  t.__DATA.input[0].custom_add_amt = 1200;
  eq(t.post('payroll_input_set', Object.assign({ ym: '2026-12' }, p.body())).error, 'att_conflict', '⑩-2 開頁後 11 月被改 → 存檔請人重新整理（不會把舊的沿用值存成當月自己的）');
  const u = env({ input: [row('2026-11', 'E1', NOV)] }), q = page(NEW_HTML, u.inputs('2026-12')); q.add('E1', '開店加給', 700);
  const b1 = q.body(), r1 = u.post('payroll_input_set', Object.assign({ ym: '2026-12' }, b1));
  eq([r1.ok, r1.att_ver, r1.custom_base, r1.custom_base.by.E1.ded.v, r1.custom_base.by.E1.add.k], [true, u.inputs('2026-12').att_ver, u.inputs('2026-12').custom_base, D1, 'own'], '⑩-3 存完回新版本與重讀的現況（跟重新開頁拿到的一樣）');
  q.after(b1.inputs, r1); q.ATT.E1.extra_ot = 1;
  const r2 = u.post('payroll_input_set', Object.assign({ ym: '2026-12' }, q.body()));
  eq([r2.ok, both(u.one('2026-12')), q.kind('E1', 'add'), q.kind('E1', 'ded')], [true, [[['開店加給', 700]], D1], 'own', 'carry'], '⑩-4 同一頁連存兩次 → 不誤判衝突、標示跟著更新');
}
{
  const s = env({ input: [row('2026-11', 'E1', NOV), row('2026-12', 'E1', { hours_manual: '0', custom_own: '2026-12|E1|AD', support: '[{"code":"SSLHQ","hours":3}]' })] });
  const r = s.post('payroll_support_decide', { ym: '2026-12', emp_id: 'E1', code: ST2, choice: 'auto' });
  eq([r.ok, both(s.one('2026-12'))], [true, [[], []]], '⑩-5 刪掉手填支援後記號還在 → 仍然不沿用');
}

console.log('\n── ⑪ 真的寫試算表（gs-sandbox）：沒人需要記號就不建欄；欄位位置照表頭名字 ──');
{
  const mk = () => {
    const m = GS.make({ payroll: true, now: GS.T('2027-01-05T10:00:00'), self: { roster: [{ emp_id: 'E1', name: '代號E1', key: 'K1', active: 'TRUE' }], approved: [], events: [], leave: [] } });
    m.sb.console = { log() {}, warn() {}, error() {}, info() {} };
    const meta = JSON.parse(m.run('JSON.stringify({n:PAY_SHEET_NAME,s:PAY_SHEETS})')), cols = meta.s.input.filter((c) => c !== 'custom_own');
    const put = (k, c, rs) => { const sh = m.self.insertSheet(meta.n[k]); sh.values.push(c.slice()); rs.forEach((r) => sh.values.push(c.map((x) => (r[x] === undefined ? '' : r[x])))); };
    put('master', meta.s.master, [E('E1')]); put('holiday', meta.s.holiday, HOL); put('store', meta.s.store, [{ code: ST, name: '甲店', active: 'true' }]); put('input', cols, [row('2026-11', 'E1', NOV)]);
    m.sh = () => m.self.getSheetByName(meta.n.input).values; m.n0 = cols.length;
    m.post = (b) => { m.run('PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {};'); return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ admin_key: 'ADM', store: ST }, b)) } }).text); };
    return m;
  };
  const m = mk(), g = (ym) => m.post({ action: 'payroll_inputs', ym, att_fmt: 2 });
  let p = page(NEW_HTML, g('2026-12')); p.ATT.E1.extra_ot = 1;
  eq([m.post(Object.assign({ action: 'payroll_input_set', ym: '2026-12' }, p.body())).ok, m.sh()[0].length], [true, m.n0], '⑪-1 沒有人清掉或改過 → 試算表不多一欄（跟改版前同樣欄數）');
  p = page(NEW_HTML, g('2026-12')); p.off('E1', 'add');
  eq([m.post(Object.assign({ action: 'payroll_input_set', ym: '2026-12' }, p.body())).ok, m.sh()[0][m.n0], (m.sh().find((r) => r[0] === '2026-12') || [])[m.n0]], [true, 'custom_own', '2026-12|E1|A'], '⑪-2 清掉 → 最後面多 custom_own 欄、寫上記號');
  const i = g('2026-12').inputs.E1, j = g('2027-01').inputs.E1;
  eq([i.custom_add_amt, i._carry, j.custom_add_amt || 0, j._carry], [0, { from: '2026-11', ded: D1 }, 0, { from: '2026-12', ded: D1 }], '⑪-3 讀回來：12 月、1 月加薪都沒有，扣款照沿用');
  const x = mk(); x.sh()[0].push('custom_own', 'custom_own');
  p = page(NEW_HTML, x.post({ action: 'payroll_inputs', ym: '2026-12', att_fmt: 2 })); p.off('E1', 'add');
  const b4 = JSON.stringify(x.sh()), r = x.post(Object.assign({ action: 'payroll_input_set', ym: '2026-12' }, p.body()));
  eq([r.ok, /payroll_input/.test(r.message || ''), JSON.stringify(x.sh()) === b4], [false, true, true], '⑪-4 表頭有兩個 custom_own → 不寫、說明是工時分頁');
}

console.log('\n── ⑭ carry_stale 用在每一個 elec_stale 用到的地方（payroll_status、趨勢、集團總覽、鎖定寫鎖內；跨店支援帳見 dash-xsup-cost） ──');
{
  const mk = (o) => { const s = env(Object.assign({ today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] }, o || {})); vm.runInContext('payReadNoCreate_ = function (k) { return payRead(k); };', s); s.calc('2026-12'); return s; };
  const nov = (s) => s.__DATA.input.find((x) => x.ym === '2026-11' && x.emp_id === 'E1');
  const tr = (s, ym) => s.post('payroll_trend', { ym: ym || '2026-12', months: 1 }).months[0];
  const gp = (s, ym) => { const g = s.post('payroll_group', { ym: ym || '2026-12' }); return { row: g.rows.find((x) => x.store === ST), sum: g.sum }; };
  const stt = (s, ym) => s.post('payroll_status', { ym: ym || '2026-12' });
  const all = (s) => [stt(s).carry_stale, tr(s).has, gp(s).row.has];
  const s = mk(), g0 = gp(s);
  eq(all(s), [false, true, true], '⑭-1 剛算好 → 都不算過期');
  eq([g0.row.gross, g0.sum.gross > 0], [s.__DATA.run.filter((r) => r.ym === '2026-12').reduce((a, r) => a + r.gross, 0), true], '⑭-2 （前提）集團總覽有算進這家店');
  nov(s).custom_add_amt = 1200;   // 上個月改過，12 月還沒重算
  const before = JSON.stringify(s.__DATA);
  eq(all(s), [true, false, false], '⑭-3 上個月改過、草稿還是舊的 → 三個地方都算過期');
  eq([tr(s), gp(s).sum.gross, gp(s).sum.people], [{ ym: '2026-12', has: false }, 0, 0], '⑭-4 趨勢只剩 {ym, has:false}、集團合計不含這家的舊金額（同選舉假名單改過）');
  eq([stt(s).status, stt(s).elec_stale, JSON.stringify(s.__DATA) === before], ['draft', false, true], '⑭-5 payroll_status 照舊回 draft／elec_stale；三支都是唯讀');
  const m = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 });
  eq([m.carry_recalc, all(s)], [true, [false, true, true]], '⑭-6 開頁重算後 → 三個地方都恢復');
  eq(gp(s).row.gross - g0.row.gross, 200, '⑭-7 恢復後是新的數字（1000 → 1200，＋200）');
  nov(s).custom_add_label = '改名'; eq(all(s), [true, false, false], '⑭-8 只改名稱（金額一樣）也算過期（薪資單上的字會不同）');
}
{ // 三處的判斷跟開頁同一套：隨便改一個來源，payRunCarryStale_ 跟 payroll_month 有沒有重算要一致
  const cases = { '沒改': () => {}, '上個月金額': (D) => { D.input[0].custom_ded_amt = 1; }, '上個月清掉': (D) => { D.input[0] = row('2026-11', 'E1'); }, '本月不沿用': (D) => { D.input.push(row('2026-12', 'E1', { custom_own: '2026-12|E1|AD' })); },
    '到職日改晚': (D) => { D.master[0].hire_date = '2026-12-01'; }, '別人的列': (D) => { D.input.push(row('2026-11', 'E9', NOV)); }, '別家店的列': (D) => { D.input.push(row('2026-11', 'E1', { store: ST2, custom_add_label: 'x', custom_add_amt: 9 })); },
    '新的人有沿用': (D) => { D.input.push(row('2026-11', 'E2', NOV)); }, '上個月鎖定且明細不同': (D) => { const f = final('2026-11', 'E1', [['開店加給', 700]], []); D.run.push(f.run); D.item = D.item.concat(f.item); }, '上個月格式壞掉': (D) => { D.input[0].custom_add_more = '{'; } };
  const got = {}, want = {};
  Object.keys(cases).forEach((k) => { const s = env({ today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] }); s.calc('2026-12'); cases[k](s.__DATA);
    got[k] = s.call('payRunCarryStale_', s.__DATA.run, '2026-12', ST); want[k] = !!s.post('payroll_month', { ym: '2026-12', att_fmt: 2 }).carry_recalc; });
  eq(got, want, '⑭-9 十種情況：過期的判斷跟開頁要不要自動重算完全一致');
  eq(Object.keys(got).filter((k) => !got[k]), ['沒改', '別人的列', '別家店的列'], '⑭-10 其中該過期的 7 種都是 true（不是兩邊一起漏）');
}
{ // 已鎖定、起算月之前：不算過期、不多讀表、回應形狀不變
  const s = env({ today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] }); vm.runInContext('payReadNoCreate_ = function (k) { return payRead(k); };', s);
  s.calc('2026-12'); s.__DATA.run.forEach((r) => { r.status = 'final'; }); s.__DATA.input[0].custom_add_amt = 9999;
  eq([s.post('payroll_status', { ym: '2026-12' }).carry_stale, s.post('payroll_trend', { ym: '2026-12', months: 1 }).months[0].has, s.post('payroll_group', { ym: '2026-12' }).rows[0].has], [false, true, true], '⑭-11 已鎖定 → 上個月怎麼改都不算過期');
  const run = (src, act, b) => { const x = env({ src, today: '2026-12-05', input: [row('2026-10', 'E1', NOV)] }); vm.runInContext('payReadNoCreate_ = function (k) { return payRead(k); };', x); x.calc('2026-11'); x.__DATA.input[0].custom_add_amt = 5; vm.runInContext('__COUNT = {};', x); return [x.post(act, b), J(vm.runInContext('__COUNT', x))]; };
  [['payroll_status', { ym: '2026-11' }], ['payroll_trend', { ym: '2026-11', months: 12 }], ['payroll_group', { ym: '2026-11' }]].forEach(([a, b]) => { const n = run(null, a, b), o = run(OLD_GS, a, b); eq(n, o, '⑭-12 ' + a + ' 看 2026-11：回應與讀表次數跟改版前相同'); });
}
{ // payroll_status 讀不到表 → 查不到（不可以當成沒過期）
  const s = env({ today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] }); s.calc('2026-12');
  vm.runInContext("payReadNoCreate_ = function (k) { if (k === 'input') throw new Error('x'); return payRead(k); };", s);
  eq(s.post('payroll_status', { ym: '2026-12' }), { ok: false, error: 'status_read_failed' }, '⑭-13 payroll_status 讀工時分頁失敗 → status_read_failed');
}
{ /* 鎖定：鎖外比對過了、等寫鎖的時候來源被改 → 不鎖。payRead 換成「同一次請求只讀一次」（跟正式版一樣有快取），鎖內沒有重讀就抓不到 */
  const CACHE = `(function () { var C = {}, R = payRead, W = payReplaceAll; payRead = function (k) { return C[k] || (C[k] = R(k)); }; payReplaceAll = function (k, r) { delete C[k]; W(k, r); }; payInvalidate = function (k) { delete C[k]; };
    payWriteLocked_ = function (kinds, fn) { __atLock(); kinds.forEach(payInvalidate); fn(); return true; }; __newReq = function () { C = {}; }; })();`;
  const pf = (post, b) => post('payroll_finalize', withCustom(post, 'payroll_finalize', b));
  const lock = (change, src) => {
    const s = env({ src, today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] }); s.__atLock = () => {}; vm.runInContext('var __newReq; ' + CACHE, s);
    const post = (a, b) => { vm.runInContext('__newReq()', s); return s.post(a, b); };
    post('payroll_calc', { ym: '2026-12' });
    const sig = pf(post, { ym: '2026-12', lock: true }).sig;
    s.__atLock = () => change(s.__DATA);
    const r = pf(post, { ym: '2026-12', lock: true, confirm_carry: sig });
    s.__atLock = () => {};
    return { r, st: s.__DATA.run.filter((x) => x.ym === '2026-12').map((x) => x.status), aud: s.__DATA.audit.length, again: () => { post('payroll_calc', { ym: '2026-12' }); const q = pf(post, { ym: '2026-12', lock: true }); return q.ok ? q : pf(post, { ym: '2026-12', lock: true, confirm_carry: q.sig }); } };
  };
  const good = lock(() => {});
  eq([good.r.ok, good.st, good.aud], [true, ['final', 'final'], 1], '⑭-14 （對照）等鎖的時候沒人改 → 照樣鎖得下去');
  const CH = { '上個月金額': (D) => { D.input[0].custom_add_amt = 1200; }, '本月按了不沿用': (D) => { D.input.push(row('2026-12', 'E1', { custom_own: '2026-12|E1|AD' })); }, '主檔到職日': (D) => { D.master[0].hire_date = '2026-12-01'; },
    '上個月被鎖定、明細不同': (D) => { const f = final('2026-11', 'E1', [['開店加給', 700]], []); D.run.push(f.run); D.item = D.item.concat(f.item); } };
  Object.keys(CH).forEach((k) => { const x = lock(CH[k]); eq([x.r.ok, x.r.error, /沿用的自訂加薪／扣款有改過/.test(x.r.message), x.st, x.aud], [false, 'stale_run', true, ['draft', 'draft'], 0], '⑭-15 等鎖時改了「' + k + '」→ 不鎖、狀態與稽核都沒動'); });
  eq(lock(CH['上個月金額']).again().ok, true, '⑭-16 重新計算、看過新清單 → 鎖得下去（不會卡死）');
  /* 重算途中來源被改：不寫這份舊草稿（同選舉假名單的 hol_emp_changed） */
  const calcMid = (change, src) => {
    const s = env({ src, today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] }); s.__atLock = () => {}; vm.runInContext('var __newReq; ' + CACHE, s);
    const post = (a, b) => { vm.runInContext('__newReq()', s); return s.post(a, b); };
    post('payroll_calc', { ym: '2026-12' }); const b4 = JSON.stringify([s.__DATA.run, s.__DATA.item]);
    s.__atLock = () => change(s.__DATA); const r = post('payroll_calc', { ym: '2026-12' }); s.__atLock = () => {};
    return { r, same: JSON.stringify(s.__DATA.run) === JSON.stringify(JSON.parse(b4)[0]), again: () => post('payroll_calc', { ym: '2026-12' }), post };
  };
  Object.keys(CH).filter((k) => !/鎖定/.test(k)).forEach((k) => { const x = calcMid(CH[k]); eq([x.r.ok, x.r.error, x.same, x.again().ok], [false, 'carry_changed', true, true], '⑭-21 重算途中改了「' + k + '」→ carry_changed、草稿沒動；再算一次就好'); });
  { const x = calcMid(CH['上個月被鎖定、明細不同']); eq([x.r.error, both(x.again().results.find((p) => p.emp_id === 'E1'))[0]], ['carry_changed', [['開店加給', 700]]], '⑭-22 重算途中上個月被鎖定 → 同上，再算一次用真正發的 700'); }
  eq(calcMid((D) => { D.input.push(row('2026-11', 'E9', NOV)); }).r.ok, true, '⑭-23 途中改的是不相干的人 → 照樣寫得進去');
  { // 寫的順序：明細先、彙總（帶 ot_info.carry）最後 → 寫到一半斷掉仍判過期
    const ord = (ym) => { const s = env({ today: '2027-01-05', input: [row('2026-11', 'E1', NOV)] }); s.__ord = []; vm.runInContext('payReplaceMany_ = (function (R) { return function (P) { P.forEach(function (p) { __ord.push(p[0]); }); return R(P); }; })(payReplaceMany_);', s); s.calc(ym); return s.__ord.slice(); };
    eq([ord('2026-12'), ord('2026-11')], [['item', 'run'], ['run', 'item']], '⑭-24 12 月起先寫明細、最後寫彙總；11 月以前照舊');
  }
  const NEW_GS = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8'), INV = "['input', 'item', 'master'].forEach(payInvalidate); ";
  ok(NEW_GS.split(INV).length === 2, '⑭-17 （前提）鎖內重讀那一句在');
  eq(lock(CH['上個月金額'], NEW_GS.replace(INV, '')).r.ok, true, '⑭-18 （反證）拿掉鎖內重讀 → 就會用舊資料鎖下去，上面那幾條真的抓得到');
}

{ // payroll_status 用真的試算表讀法（gs-sandbox）：不建分頁、不寫格子（明細分頁還不存在也一樣），判斷跟上面相同
  const m = GS.make({ payroll: true, now: GS.T('2027-01-05T10:00:00'), self: { roster: [{ emp_id: 'E1', name: '代號E1', key: 'K1', active: 'TRUE' }], approved: [], events: [], leave: [] } });
  m.sb.console = { log() {}, warn() {}, error() {}, info() {} };
  const meta = JSON.parse(m.run('JSON.stringify({n:PAY_SHEET_NAME,s:PAY_SHEETS})'));
  const put = (k, rs) => { const c = meta.s[k], sh = m.self.getSheetByName(meta.n[k]) || m.self.insertSheet(meta.n[k]); sh.values.length = 0; sh.values.push(c.slice()); rs.forEach((r) => sh.values.push(c.map((x) => (r[x] === undefined ? '' : r[x])))); };
  const runRow = (carry) => ({ ym: '2026-12', emp_id: 'E1', name: '代號E1', store: ST, status: 'draft', run_at: 't', ot_info: JSON.stringify(carry ? { carry } : {}) });
  const ask = () => { m.run('PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {};'); return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify({ admin_key: 'ADM', store: ST, action: 'payroll_status', ym: '2026-12' }) } }).text); };
  const snap = () => JSON.stringify(Object.keys(m.self.sh).map((k) => [k, m.self.sh[k].values]));
  put('master', [E('E1')]); put('input', [row('2026-11', 'E1', NOV)]); put('run', [runRow({ from: '2026-11', add: A2, ded: D1 })]);
  let b = snap(); const r1 = ask();
  eq([r1.status, r1.carry_stale, snap() === b, !!m.self.getSheetByName(meta.n.item)], ['draft', true, true, false], '⑭-19 真的試算表：彙總說有沿用、明細分頁卻不存在（寫到一半）→ 過期；沒有建分頁、沒有寫格子');
  put('item', A2.map((x) => ['custom_add', 'earning', x]).concat(D1.map((x) => ['custom_ded', 'deduction', x])).map((x) => ({ ym: '2026-12', emp_id: 'E1', store: ST, item_type: x[1], item_key: x[0], item_label: x[2][0], amount: x[2][1], source: 'auto' })));
  b = snap(); eq([ask().carry_stale, snap() === b], [false, true], '⑭-19b 明細也對得上 → 沒過期；一樣唯讀');
  put('run', [runRow(null)]); b = snap();
  eq([ask().carry_stale, snap() === b], [true, true], '⑭-20 真的試算表：草稿沒記到沿用值 → 過期；一樣唯讀');
}

console.log('\n── ⑫ 薪資頁：標示、清單、鎖定前看清單（從 payroll.html 抓真的函式） ──');
const uiDone = (async () => {
  const box = { innerHTML: '' }, asks = [], sent = [];
  const c = vm.createContext({ JSON, Math, Object, Array, String, Number, Promise, NaN, Date, console: { warn() {} }, setInterval: () => 1, clearInterval() {}, alert() {}, prompt: () => 'x' });
  vm.runInContext([grabLine(NEW_HTML, 'const n=v=>'), grabLine(NEW_HTML, 'const carryMd='), grabLine(NEW_HTML, 'const CARRY_OK='),
    "var STORE='" + ST + "',STATUS='draft',ASOF=null,LOCK_BUSY=false,RESULTS=[{}],CARRY=null,ATT={},MON_UNSURE={};",
    "const nf=x=>Number(x).toLocaleString('en-US'); const esc=s=>String(s).replace(/[&<>\"]/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[m])); const jsa=s=>\"'\"+esc(String(s))+\"'\";",
    "function ym(){return '2026-12'} function loadingStop(){return false} function monBlocked(){return false} function attQtrStop(){return false} function attCalcBody(){return [{}]} function CALC_INPUTS(){return {}} function costTotals(){return {}} function costStable(){return {}} function costDetail(){return {}} function toast(){} function lockBlockedBox(){} function renderRun(){} function elecBtns(){} function loadMonth(){return Promise.resolve(true)}",
  ].concat(custSrc(NEW_HTML).filter((x) => !/^function carryOff/.test(x))).concat(['function carryTagHtml(id,g)', 'function carryPart(x)', 'function renderCarry()', 'function carryAsk(C)', 'async function toggleLock()'].map((h) => grabFn(NEW_HTML, h))).join('\n'), c);
  c.$ = (id) => (id === 'carryBox' ? box : null);
  c.confirm = (m) => { asks.push(m); return c.__yes !== false; };
  c.wpost = async (act, b) => { sent.push(J(b)); return c.__resp.length ? c.__resp.shift() : { ok: true, status: 'final' }; };
  const LIST = { from: '2026-11', list: [{ emp_id: 'E1', name: '甲<b>', add: A2, ded: D1 }], errors: [], sig: 'S1' };
  const lock = async (carry, resp, yes) => { asks.length = 0; sent.length = 0; c.CARRY = carry; c.__resp = resp || []; c.__yes = yes; c.STATUS = 'draft'; vm.runInContext("STATUS='draft'; toggleLock.carry=null; toggleLock.hchg=null;", c); await vm.runInContext('toggleLock()', c); await new Promise((r) => setTimeout(r, 0)); };

  /* base＝後端給的現況、edit＝人改過的格子 */
  const tag = (base, g, edit) => { c.__b = { custom_base: { none: 'n', by: { E1: Object.assign({ add: { fp: 'n', k: 'none', v: [] }, ded: { fp: 'n', k: 'none', v: [] } }, base) } } }; c.__e = edit; return vm.runInContext("customApply(__b); if (__e) CUST.E1." + g + "=__e; carryTagHtml('E1','" + g + "')", c); };
  const same = { add: { fp: 'a', k: 'carry', v: A2, from: '2026-11' }, ded: { fp: 'd', k: 'carry', v: D1, from: '2026-11' } }, err = { add: { fp: 'e', k: 'err', v: null, from: '2026-11', why: 'x' } };
  ok(/沿用上月.*11 月.*本月不沿用/.test(tag(same, 'add')) && /沿用上月/.test(tag(same, 'ded')), '⑫-1 沒動過 → 標「沿用上月（11 月）」＋「本月不沿用」');
  ok(/已改成這個月自己的/.test(tag(same, 'add', [['開店加給', 900], ['種子計畫', 500]])), '⑫-2 改了金額 → 標示跟著變');
  ok(/^本月不沿用，按/.test(tag(same, 'add', [])) && /沿用上月/.test(tag(same, 'add', J(A2))), '⑫-2b 清空 → 寫本月不沿用；改回原來的數字 → 又是沿用上月');
  ok(/讀不出來/.test(tag(err, 'add')), '⑫-3 上個月壞掉 → 紅字說沒有算進去');
  eq([tag({}, 'add'), tag({ ded: same.ded }, 'add'), tag({ add: { fp: 'o', k: 'own', v: A2 } }, 'add')], ['', '', ''], '⑫-4 沒有沿用、或當月自己的 → 什麼都不多');
  vm.runInContext('CUST0=null; CUST={};', c);
  c.CARRY = LIST; vm.runInContext('renderCarry()', c);
  ok(/本月沿用清單/.test(box.innerHTML) && /甲&lt;b&gt;<\/b>：開店加給 \+1,000、種子計畫 \+500；扣 制服 200/.test(box.innerHTML), '⑫-5 薪資計算頁列出誰、項目、金額（名字有跳脫）', box.innerHTML);
  c.CARRY = null; vm.runInContext('renderCarry()', c);
  eq(box.innerHTML, '', '⑫-6 沒有沿用（含 2026-11 以前）→ 不顯示');

  /* carry_stale：同 elec_stale，畫面不留舊數字；鎖定鈕按了也不送 */
  vm.runInContext("var CARRY_STALE=true, __toasts=[]; toast=function(t){__toasts.push(t)}; " + grabLine(NEW_HTML, 'const CARRY_STALE_MSG=').replace('const ', 'var '), c);
  await lock(LIST, [], true);
  eq([asks.length, sent.length, vm.runInContext('__toasts', c).map((t) => /請按「重新計算」/.test(t))], [0, 0, [true]], '⑫-13 沿用值過期 → 按鎖定不送出、提示先重新計算');
  vm.runInContext('CARRY_STALE=false;', c);
  const stLine = grabLine(NEW_HTML, 'CARRY_STALE=!!r.carry_stale');
  const st = (r, status) => { const v = { r, STATUS: status, RESULTS: [{ net: 1 }], CARRY: LIST, CARRY_STALE: null }; vm.createContext(v); vm.runInContext(stLine, v); return [v.CARRY_STALE, v.RESULTS.length, v.CARRY === null]; };
  eq([st({ carry_stale: true }, 'draft'), st({}, 'draft'), st({ carry_stale: true }, 'final')], [[true, 0, true], [false, 1, false], [false, 1, false]], '⑫-14 開頁：過期 → 舊數字與舊清單都不顯示（匯出、列印、薪資單看 RESULTS 就擋下）；沒過期、已鎖定照舊');
  ok(['async function doCalc(', 'async function autoCalc('].every((h) => /ELEC_STALE=false;CARRY_STALE=false;/.test(grabFn(NEW_HTML, h))), '⑫-15 重算成功（手動、存檔後自動）都會清掉過期記號');
  ok(['function exportExcel(', 'function exportPDF('].every((h) => /if\(!RESULTS\.length/.test(grabFn(NEW_HTML, h))), '⑫-16 匯出 Excel、列印都以 RESULTS 是空的擋下');

  await lock(null);
  eq([asks.length, sent.length, 'confirm_carry' in (sent[0] || {})], [0, 1, false], '⑫-7 沒有沿用 → 鎖定照舊，不多問、不多送欄位');
  await lock(LIST, [], true);
  eq([asks.length, sent.length, sent[0].confirm_carry, /種子計畫 \+500/.test(asks[0])], [1, 1, 'S1', true], '⑫-8 有沿用 → 先看清單、按確定才送並帶指紋');
  await lock(LIST, [], false);
  eq([asks.length, sent.length], [1, 0], '⑫-9 按取消 → 不鎖');
  await lock(LIST, [{ ok: false, error: 'carry_confirm', sig: 'S2', message: '新清單' }], true);
  eq([asks.length, sent.map((x) => x.confirm_carry), /^新清單/.test(asks[1])], [2, ['S1', 'S2'], true], '⑫-10 後端清單不同 → 看最新的再鎖一次');
  await lock(LIST, [{ ok: false, error: 'health_changed', sig: 'H1', message: '健保' }], true);
  eq(sent.map((x) => [x.confirm_carry, x.confirm_health]), [['S1', null], ['S1', 'H1']].map((x) => [x[0], x[1] === null ? undefined : x[1]]), '⑫-11 健保也要確認 → 兩個確認都帶著，不會來回問');
  await lock(null, [{ ok: false, error: 'health_changed', sig: 'H1', message: '健保' }, { ok: false, error: 'carry_confirm', sig: 'S2', message: '新清單' }], true);
  eq(sent.map((x) => [x.confirm_carry || '', x.confirm_health || '']), [['', ''], ['', 'H1'], ['S2', 'H1']], '⑫-12 先健保、再沿用 → 第三次兩個都帶');
})();

uiDone.then(() => {
finished = true;
console.log('\n' + pass + ' 通過，' + fail + ' 失敗');
if (fail) process.exitCode = 1;
}).catch((e) => { console.error(e); process.exitCode = 1; });
