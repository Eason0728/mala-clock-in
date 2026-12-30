/* 薪資頁「超時/不足」欄只改顯示（2026-12-02 主管）：
 *   不足那一側先用「可抵不足的假」補回去——補平顯示 0（不紅）、還有缺才紅字顯示剩下的；超時（原值 ≥ 0）不變。
 *   可抵假時數＝後端 ot_info.leave_offset_h（引擎同一套 offset_shortfall 判斷；補休、出差、曠職不抵），
 *   前端 shortCell() 只做加減，不另寫假別判斷；沒有這個欄位（舊月份、定案舊資料、舊後端）＝照原值。
 * 守的事：①剛好補平→0 不紅 ②部分補→剩餘紅字 ③沒有假→原值紅 ④超時→不變 ⑤補休／出差不抵
 *        ⑥後端只多一個唯讀欄位，金額、明細、其他 ot_info 欄位跟 origin/main 逐位元組相同（隨機 2000 組）
 *        ⑦CSV／Excel 匯出同欄共用 shortVal()（畫面＝匯出）；PDF／薪資單沒有這欄。
 * 期望值全部手算：2026-11 紅字 9 天 → (30−9)×8＝基本 168H。 */
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const GS = require('./helpers/strip-no-trip-meal')(fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8'));   // 2026-12-02：先換回出差餐費／伙食費預設（strip-no-trip-meal）再跟基準比（這兩項由 no-trip-meal-1202.test.js 守）
const HTML = fs.readFileSync(path.join(ROOT, 'payroll.html'), 'utf8');
let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(got) + (ok ? '' : ' ← 應為 ' + JSON.stringify(want)));
};
const engine = (src) => {
  const a = src.indexOf('function payR0'), b = src.indexOf('/* ═══════════════════ Handlers');
  const E = {};
  new Function('exports', 'function pad2(n){return ("0"+n).slice(-2)}\n' + src.slice(a, b) + '\nexports.payCalcOne=payCalcOne;exports.payLeaveTypes=payLeaveTypes;')(E);
  return E;
};
const E = engine(GS);

/* 前端 shortCell：直接從 payroll.html 抽出來跑（不是複製一份） */
const mv = HTML.match(/function shortVal\(r\)\{[\s\S]*?\n\}\n/), m = HTML.match(/function shortCell\(r\)\{[\s\S]*?\n\}\n/);
if (!mv || !m) { console.log('✗ payroll.html 找不到 shortVal()／shortCell()'); process.exit(1); }
const { shortCell, shortVal } = new Function('r2', mv[0] + m[0] + '\nreturn {shortCell,shortVal};')((v) => Math.round(v * 100) / 100);

const cfg = { daily_hours: 8, leave_div_days: 30, leave_div_hours: 8, attend_deduct_per_day: 100, sick_ratio: 0.5, late_deduct: 'true', late_div_days: 30, late_div_hours: 8 };
const FT = { emp_id: 'A', name: '正職', is_full_time: true, base: 30000, skill_allow: 2000, night_allow: 0, mgr_allow: 0, editor_allow: 0,
  attend_cap: 3000, ot_rate: 240, wage: 0, labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0, dormitory: 0,
  hire_date: '2019-01-01', leave_date: '', meal_allow: 0, active: 'true' };
const PT = Object.assign({}, FT, { emp_id: 'B', name: '計時', is_full_time: false, base: 0, skill_allow: 0, attend_cap: 0, wage: 200, hire_date: '2026-10-01' });
const ATT = (o) => Object.assign({ hours: 0, extra_ot: 0, deduct_days: 0, support: [], bonuses: [], annual: null, leave_usage: {}, late_min: 0,
  early_min: 0, personal_h: 0, sick_h: 0, annual_h: 0, menstrual_h: 0, disaster_h: 0 }, o);
const DAYS = Array.from({ length: 30 }, (_, i) => '2026-11-' + ('0' + (i + 1)).slice(-2));
const DAILY = { dates: DAYS, sched: {}, day_h: {}, day_leave: {}, hol: {}, until: '2026-11-30', manual_sup_h: 0 };
/* 假別帶法同引擎 payAttLeaves：特休、事假、病假、生理、天災走 *_h 欄，其他走 leaves（直接放 leaves 裡的特休會被當 0 蓋掉） */
const LEG = { annual: 'annual_h', personal: 'personal_h', sick: 'sick_h', menstrual: 'menstrual_h', disaster: 'disaster_h' };
const calc = (Eng, e, o) => {
  const a = Object.assign({ daily: DAILY }, o), lv = {};
  Object.keys(o.leaves || {}).forEach((c) => { if (LEG[c]) a[LEG[c]] = o.leaves[c]; else lv[c] = o.leaves[c]; });
  a.leaves = lv;
  return Eng.payCalcOne(e, '2026-11', ATT(a), cfg, 9, Eng.payLeaveTypes(''));
};
const cell = (r) => shortCell(r);
const off = (r) => ((r.ot_info || {}).leave_offset_h === undefined ? 0 : r.ot_info.leave_offset_h);   // 沒帶＝0（只有「上班不足、又有可抵假」才帶）
const isRed = (h) => /class="bad"/.test(h);
const txt = (h) => h.replace(/<[^>]+>/g, '');

console.log('══ 1) 五種情境（後端算出 → 前端顯示）══');
let r = calc(E, FT, { hours: 160, leaves: { annual: 8 } });
chk('①剛好補平：上班 160（差 8）＋特休 8 → 0 H、不紅', [r.surplus_hours, off(r), txt(cell(r)), isRed(cell(r))], [-8, 8, '0 H', false]);
r = calc(E, FT, { hours: 159.25, leaves: { annual: 0.75 } });
chk('②部分補：差 8.75、特休 0.75 → 紅字 -8 H', [r.surplus_hours, off(r), txt(cell(r)), isRed(cell(r))], [-8.75, 0.75, '-8 H', true]);
r = calc(E, FT, { hours: 160 });
chk('③沒有假：差 8 → 原值紅字 -8 H', [r.surplus_hours, off(r), txt(cell(r)), isRed(cell(r))], [-8, 0, '-8 H', true]);
r = calc(E, FT, { hours: 170 });
chk('④超時：+2 H 不變（不紅）', [r.surplus_hours, txt(cell(r)), isRed(cell(r))], [2, '+2 H', false]);
r = calc(E, FT, { hours: 170, leaves: { annual: 8 } });
chk('④b 超時又有可抵假：+2 H 仍照原值（不把假加進超時）', [r.surplus_hours, txt(cell(r))], [2, '+2 H']);
r = calc(E, FT, { hours: 160, leaves: { comp: 8 } });
chk('⑤補休不抵：差 8、補休 8 → 仍 -8 H 紅', [off(r), txt(cell(r)), isRed(cell(r))], [0, '-8 H', true]);
r = calc(E, FT, { hours: 160, leaves: { trip: 8 } });
chk('⑤出差不抵：差 8、出差 8 → 仍 -8 H 紅', [off(r), txt(cell(r)), isRed(cell(r))], [0, '-8 H', true]);
r = calc(E, FT, { hours: 150, leaves: { annual: 4, comp: 8, trip: 2 } });
chk('混合：差 18、特休 4（補休、出差不抵）→ 剩 -14 H 紅', [off(r), txt(cell(r)), isRed(cell(r))], [4, '-14 H', true]);
r = calc(E, FT, { hours: 160, leaves: { annual: 12 } });
chk('假比不足多：差 8、特休 12 → 0 H（不顯示正數，超時不靠假撐出來）', [txt(cell(r)), isRed(cell(r))], ['0 H', false]);
r = calc(E, FT, { hours: 160, leaves: { sick: 8 } });
chk('病假（假別表可抵不足）8 → 0 H', [off(r), txt(cell(r))], [8, '0 H']);
r = calc(E, FT, { hours: 168 });
chk('剛好 0（原值 0）：統一顯示 0 H（跟補平一樣）、不紅', [txt(cell(r)), isRed(cell(r))], ['0 H', false]);
chk('提示文字（title）：上班差 X H、已用可抵假 Y H 補', /title="上班差 8 H，已用可抵假 8 H 補"/.test(cell(calc(E, FT, { hours: 160, leaves: { annual: 8 } }))), true);

r = calc(E, FT, { hours: 170, leaves: { annual: 8 } });
chk('回應形狀：沒有「上班不足」時不帶 leave_offset_h（超時有假也不帶）', 'leave_offset_h' in r.ot_info, false);
r = calc(E, FT, { hours: 160 });
chk('回應形狀：不足但沒有可抵假時不帶 leave_offset_h', 'leave_offset_h' in r.ot_info, false);

console.log('\n══ 2) 沒有可抵假資料時照原值（舊月份、舊後端、定案舊資料）══');
chk('沒有 ot_info → 原值紅字', [txt(shortCell({ surplus_hours: -8.5 })), isRed(shortCell({ surplus_hours: -8.5 }))], ['-8.5 H', true]);
chk('ot_info 沒有 leave_offset_h → 原值紅字', txt(shortCell({ surplus_hours: -8.5, ot_info: { ot_h: 0 } })), '-8.5 H');
chk('surplus_hours 是 null（計時）→ —', shortCell({ surplus_hours: null }), '—');
chk('leave_offset_h 是壞值（NaN／字串）→ 原值', [txt(shortCell({ surplus_hours: -8, ot_info: { leave_offset_h: 'x' } })), txt(shortCell({ surplus_hours: -8, ot_info: { leave_offset_h: null } }))], ['-8 H', '-8 H']);
r = calc(E, PT, { hours: 80 });
chk('計時：surplus_hours 本來就沒有 → —、後端也不帶 leave_offset_h', [r.surplus_hours, 'leave_offset_h' in (r.ot_info || {}), shortCell(r)], [null, false, '—']);
r = E.payCalcOne(FT, '2026-10', ATT({ hours: 150, annual_h: 8 }), cfg, 11, E.payLeaveTypes(''));
chk('舊算法月份（2026-10，沒有逐日資料）：沒有 ot_info → 原值紅字', [!!r.ot_info, isRed(cell(r))], [false, true]);

console.log('\n══ 3) 只多唯讀欄位：金額與其他欄位跟 6d760db（#270 前）逐位元組相同（隨機）══');
let OLD = null;
/* 2026-12-02：比對基準釘在 6d760db（#270 開工與審查時的 origin/main，15b2e54b29ac）。原本用 origin/main，#270 合併後 origin/main 自己就有 leave_offset_h，
   別的分支（例 PR 269 merge 主線後）跑這段會把「基準本來就有的欄位」算成差異（2000 組紅 1253）。 */
try { OLD = execFileSync('git', ['-C', ROOT, 'show', '6d760dbb741c7b127e1eab012b6f7e891a53c90f:apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 }); } catch (e) { console.log('  （讀不到 origin/main，跳過對拆）'); }
if (OLD && OLD !== GS) {
  const O = engine(OLD);
  let seed = 20261202;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const codes = ['annual', 'sick', 'personal', 'comp', 'trip', 'menstrual', 'disaster', 'family', 'official'];
  let diff = 0, withField = 0;
  for (let i = 0; i < 2000; i++) {
    const leaves = {}; codes.forEach((c) => { if (rnd() < 0.3) leaves[c] = Math.round(rnd() * 40) / 4; });
    const o = { hours: Math.round(rnd() * 800) / 4, extra_ot: rnd() < 0.2 ? Math.round(rnd() * 8) / 4 : 0, leaves };
    const e = rnd() < 0.8 ? FT : PT;
    const a = JSON.parse(JSON.stringify(calc(O, e, o))), b = JSON.parse(JSON.stringify(calc(E, e, o)));
    if (b.ot_info && 'leave_offset_h' in b.ot_info) { withField++; delete b.ot_info.leave_offset_h; }
    if (a.ot_info) delete a.ot_info.leave_offset_h;   // 2026-12-02：本欄合併進 origin/main 後，基準也帶這欄；兩邊都拿掉再比（之後別的 PR 改 Payroll.gs 這段才不會假紅）
    if (JSON.stringify(a) !== JSON.stringify(b)) { diff++; if (diff < 3) console.log('  差異', JSON.stringify(o)); }
  }
  chk('2000 組：移掉 leave_offset_h 後整份結果（金額、明細、ot_info）與 6d760db（#270 前）逐字相同', diff, 0);
  chk('有帶欄位的組數 > 0（比對不是空轉）', withField > 1000, true);
} else if (OLD) console.log('  （本版與 origin/main 的 Payroll.gs 相同，跳過）');

console.log('\n══ 4) 匯出與畫面共用 shortVal（畫面＝CSV＝Excel）══');
/* 畫面的數字（去掉 H、正號、標籤）必須等於匯出值；null → 畫面「—」、匯出空字串 */
const shown = (x) => { const t = txt(shortCell(x)).replace(' H', '').replace('+', ''); return t === '—' ? null : Number(t); };
const cases = [
  ['補平', calc(E, FT, { hours: 160, leaves: { annual: 8 } }), 0],
  ['部分補', calc(E, FT, { hours: 159.25, leaves: { annual: 0.75 } }), -8],
  ['無可抵假（沒欄位）', calc(E, FT, { hours: 160 }), -8],
  ['超時', calc(E, FT, { hours: 170 }), 2],
  ['原值 0', calc(E, FT, { hours: 168 }), 0],
  ['假比不足多', calc(E, FT, { hours: 160, leaves: { annual: 12 } }), 0],
  ['計時（null）', calc(E, PT, { hours: 80 }), null],
];
cases.forEach(([n, x, want]) => {
  chk('匯出值 ' + n, shortVal(x), want);
  chk('畫面值＝匯出值 ' + n, shown(x), shortVal(x));
});
chk('匯出值：舊資料沒有 ot_info → 原值 -8.5', shortVal({ surplus_hours: -8.5 }), -8.5);
chk('匯出值：leave_offset_h 壞值 → 原值', [shortVal({ surplus_hours: -8, ot_info: { leave_offset_h: 'x' } }), shortVal({ surplus_hours: -8, ot_info: { leave_offset_h: null } })], [-8, -8]);
chk('匯出值：surplus_hours undefined → null（匯出 ??\'\' 成空字串）', shortVal({}), null);
chk('匯出值：不用 -8.75+0.75 的浮點雜訊（補平回 0 不是 -0）', Object.is(shortVal({ surplus_hours: -8.75, ot_info: { leave_offset_h: 8.75 } }), 0), true);
const uses = []; const re = /shortCell\(/g; let mm;
while ((mm = re.exec(HTML))) uses.push(HTML.slice(0, mm.index).split('\n').length);
chk('shortCell 只在定義與畫面表格各出現一次（共 2 處）', uses.length, 2);
const fnBody = (n) => { const i = HTML.search(new RegExp('function ' + n + '\\s*\\(')); return i < 0 ? null : HTML.slice(i, i + 6000); };
chk('exportCSV／exportExcel 的超時/不足欄走 shortVal、不再直接放 surplus_hours', ['exportCSV', 'exportExcel'].map((n) => { const b = fnBody(n); return !!b && /shortVal\(r\)\?\?''/.test(b) && !/\.surplus_hours/.test(b); }), [true, true]);
chk('exportPDF／printSlip 沒有用 shortCell／shortVal（沒有這欄、不動）', ['exportPDF', 'printSlip'].every((n) => { const b = fnBody(n); return !!b && !/shortCell|shortVal/.test(b); }), true);

console.log('\n' + (fail ? '❌ ' + fail + ' 項失敗' : '✅ ' + pass + ' 項全過'));
process.exit(fail ? 1 : 0);
