/* 支援門市（別家店）的「忘刷卡」也算忘刷（主管 2026-12-05「是同一人，要修」，2026-11 薪資起）
 * 起因：墨竹亭總部一位正職（以下稱 Q 君）11 月在六張犁打卡，核定狀態有 4 天忘刷：
 *   11/11「第二段下班忘刷卡」、11/14「第一段上班忘刷卡」、11/16「第一段上班無打卡、第一段下班無打卡」、11/30「第二段上班忘刷卡」。
 *   薪資端支援門市只認「…無打卡」→ 只算 1 天，沒達到「忘刷 3 天整筆歸零」，績效照發。本店打卡的路徑（孤卡就算）會算 4 天。
 * 判斷只有一支：payXsupForgetCards_（paySupportAutoCore_ 用它；損益估算也經 paySupportAutoCore_）。
 * 全部虛構門市代號以外的同仁與資料。 */
const fs = require('fs'), vm = require('vm');
const ROOT = require('path').join(__dirname, '..');
const P = fs.readFileSync(ROOT + '/apps-script/Payroll.gs', 'utf8');
const C = fs.readFileSync(ROOT + '/apps-script/Code.gs', 'utf8');
function makeSb() {
  const sb = { console, SpreadsheetApp: { flush: () => {}, getActive: () => ({ getSheetByName: () => null }), openById: () => ({ getSheetByName: () => null }) },
    Utilities: { formatDate: (d) => { const p = n => ('0' + n).slice(-2); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); } },
    Logger: { log() {} }, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) } };
  vm.createContext(sb); vm.runInContext(C + '\n' + P, sb);
  return sb;
}
const sb = makeSb();
const call = (fn, ...a) => vm.runInContext(fn, sb)(...a);
let p = 0, f = 0;
const chk = (n, g, w) => { const ok = JSON.stringify(g) === JSON.stringify(w); ok ? p++ : f++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(g) + (ok ? '' : ' ← 應為 ' + JSON.stringify(w))); };

// ───────── 判斷本身 ─────────
const fc = (st, ym) => call('payXsupForgetCards_', st, ym || '2026-11');
chk('常數＝2026-11', vm.runInContext('PAY_XSUP_FORGET_CARD_FROM', sb), '2026-11');
[['上班忘刷卡', 1], ['下班忘刷卡', 1], ['第一段上班忘刷卡', 1], ['第二段下班忘刷卡', 1], ['第三段上班忘刷卡', 1], ['第10段下班忘刷卡', 1],
 ['遲到3分、下班忘刷卡', 1], ['上班忘刷卡、早退12分', 1], ['第一段下班忘刷卡、第二段上班忘刷卡', 2], [' 下班忘刷卡 ', 1],
 ['第一段上班無打卡', 1], ['第一段上班無打卡、第一段下班無打卡', 2], ['該段無打卡', 2],
 ['第一段上班無打卡、第一段下班無打卡、第二段下班忘刷卡', 3], ['該段無打卡、下班忘刷卡', 3],
].forEach(function (x) { chk('算忘刷：「' + x[0] + '」→ ' + x[1] + ' 張', fc(x[0]), x[1]); });
[['打卡未入帳，主管補登', 0], ['出差', 0], ['上班中', 0], ['正常', 0], ['遲到5分', 0], ['早退12分', 0], ['有多出的打卡段', 0],
 ['中途離開5分', 0], ['主管認定不計遲到', 0], ['主管說下班忘刷卡', 0], ['下班忘刷卡（已補單）', 0], ['上班忘刷卡補登', 0],
 ['少刷1組卡', 0], ['', 0], [null, 0], [undefined, 0],
].forEach(function (x) { chk('不算忘刷：「' + x[0] + '」', fc(x[0]), x[1]); });
chk('2026-10：「…忘刷卡」不算（照改動前）', fc('下班忘刷卡', '2026-10'), 0);
chk('2026-10：「…無打卡」照舊算', fc('第一段上班無打卡、第二段下班忘刷卡', '2026-10'), 1);
chk('2026-12 也算', fc('第二段上班忘刷卡', '2026-12'), 1);

// ───────── ① Q 君情境：墨竹亭總部發薪、在六張犁打卡 ─────────
const STORES = [
  { code: 'MZTHQ', clock_ss_id: 'ck-hq', support_group: 'mzt' }, { code: 'HQ', clock_ss_id: 'ck-hq', support_group: '*' },
  { code: 'MZTLZL', clock_ss_id: 'ck-lzl', support_group: 'mzt' },
  { code: 'SSLGF', clock_ss_id: 'ck-gf', support_group: 'sxl' }, { code: 'SSLHQ', clock_ss_id: 'ck-shq', support_group: 'sxl' },
  { code: 'MZTJS', clock_ss_id: 'ck-js', support_group: 'mzt' }];
const M = (id, st) => ({ emp_id: id, store: st, active: 'true' });
const X = (no, pay, acct, id) => ({ emp_no: no, pay_store: pay, acct_store: acct, emp_id: id, state: 'confirmed', not_support: 'false', synced_at: '2026-12-01' });
const AP = (h, st) => ({ approved_hours: h, status_text: st, periods: '', manager_name: '' });
function qMonth(ym) {
  const D = n => ym + '-' + ('0' + n).slice(-2);
  const o = {};
  o[D(3)] = { L11: AP(8, '正常') };
  o[D(11)] = { L11: AP(8, '第二段下班忘刷卡') };
  o[D(14)] = { L11: AP(8, '第一段上班忘刷卡') };
  o[D(16)] = { L11: AP(8, '第一段上班無打卡、第一段下班無打卡') };
  o[D(20)] = { L11: AP(8, '打卡未入帳，主管補登') };
  o[D(30)] = { L11: AP(8, '第二段上班忘刷卡') };
  return o;
}
const APPROVED = { MZTHQ: {}, HQ: {}, MZTLZL: Object.assign({}, qMonth('2026-11'), qMonth('2026-10')) };
const dQ = { stores: STORES, master: [M('QX-01', 'MZTHQ')], xmap: [X('Q', 'MZTHQ', 'MZTHQ', 'QX-01'), X('Q', 'MZTHQ', 'MZTLZL', 'L11')],
  approvedMap: c => APPROVED[c] || {}, events: () => [], tsDate: s => String(s).slice(0, 10), today: '2026-12-05', days: false };
const autoQ = call('paySupportAutoCore_', '2026-11', 'MZTHQ', dQ);
const rowQ = autoQ.byEmp['QX-01'].stores[0];
chk('Q 君：六張犁同組帶入', [rowQ.code, rowQ.hours], ['MZTLZL', 48]);
chk('Q 君：忘刷日 4 天（11/11、11/14、11/16、11/30；11/20 打卡未入帳不算）', rowQ.forget_dates, ['2026-11-11', '2026-11-14', '2026-11-16', '2026-11-30']);
chk('Q 君：忘刷張數 1＋1＋2＋1＝5', rowQ.forget_cards, 5);
const xpQ = call('payXsupPerf_', autoQ.byEmp['QX-01'], { abs_dates: [], forget_dates: [] }, true);
chk('Q 君：併績效 forget_day＝4（非小辛辣，缺勤天數不加）', xpQ, { deduct_days: 0, forget_day: 4, forget_punch: 5 });

const cfg = Object.assign({}, vm.runInContext('(function(){var o={};PAY_CONFIG_DEFAULT.forEach(function(d){o[d[0]]=d[1]});return o})()', sb));
const hqCfg = Object.assign({}, cfg, { attend_void_forget: 3, attend_deduct_basis: 'leave' });
const FT = { emp_id: 'QX-01', store: 'MZTHQ', is_full_time: true, base: 33000, night_allow: 0, attend_cap: 3000, ot_rate: 240, meal_allow: 0, hire_date: '2024-01-01' };
const run = (e, ym, att, cf) => call('payCalcOne', e, ym, Object.assign({ hours: 176, deduct_days: 0, late_min: 0, early_min: 0, support: [], bonuses: [], leave_usage: {} }, att), cf, 4, []);
const bonus = r => { const x = r.earn.find(i => i.item_key === 'attend_bonus'); return x ? [x.item_label, x.amount] : null; };
chk('Q 君：MZTHQ 忘刷 ≥3 天整筆歸零 → 績效獎金 0', bonus(run(FT, '2026-11', { xsup_forget_day: xpQ.forget_day, xsup_forget_punch: xpQ.forget_punch }, hqCfg)), ['績效獎金（忘刷4天）', 0]);

// 同一份資料用「改動前」的判斷（常數推到 9999-12＝只認無打卡）＝原本的 1 天、績效照發
{ const sb2 = makeSb(); vm.runInContext("PAY_XSUP_FORGET_CARD_FROM = '9999-12';", sb2);
  const call2 = (fn, ...a) => vm.runInContext(fn, sb2)(...a);
  const a2 = call2('paySupportAutoCore_', '2026-11', 'MZTHQ', dQ);
  const x2 = call2('payXsupPerf_', a2.byEmp['QX-01'], { abs_dates: [], forget_dates: [] }, true);
  chk('退回開關（9999-12）：回到改動前 1 天 2 張', [a2.byEmp['QX-01'].stores[0].forget_dates, x2], [['2026-11-16'], { deduct_days: 0, forget_day: 1, forget_punch: 2 }]);
  chk('退回開關：績效照發 3000', bonus(run(FT, '2026-11', { xsup_forget_day: x2.forget_day, xsup_forget_punch: x2.forget_punch }, hqCfg)), ['績效獎金', 3000]); }

// 本店也有忘刷的同一天：不重複
chk('本店 11/14 也忘刷 → 同一天不重複，支援門市多 3 天', call('payXsupPerf_', autoQ.byEmp['QX-01'], { abs_dates: ['2026-11-14'], forget_dates: ['2026-11-14'] }, true).forget_day, 3);

// ───────── ② 2026-10 同資料＝改動前 ─────────
chk('2026-10：自動帶入不動作（core 回 null，跟改動前相同）', call('paySupportAutoCore_', '2026-10', 'MZTHQ', dQ), null);
chk('2026-10：payCalcOne 不併支援門市忘刷（就算有欄位；10 月名稱是「全勤獎金」）', bonus(run(FT, '2026-10', { xsup_forget_day: 4 }, hqCfg)), ['全勤獎金', 3000]);

// ───────── ③ 同一天多項只算 1 天 ─────────
{ const AP3 = { MZTHQ: {}, HQ: {}, MZTLZL: {
    '2026-11-05': { L11: AP(8, '第一段上班無打卡、第二段下班忘刷卡') },
    '2026-11-06': { L11: AP(8, '上班忘刷卡、早退20分') } } };
  const a3 = call('paySupportAutoCore_', '2026-11', 'MZTHQ', Object.assign({}, dQ, { approvedMap: c => AP3[c] || {} }));
  const r3 = a3.byEmp['QX-01'].stores[0];
  chk('③ 同一天「上班無打卡、下班忘刷卡」只算 1 天（2 張）；早退那天也算 1 天', [r3.forget_dates, r3.forget_cards], [['2026-11-05', '2026-11-06'], 3]);
  chk('③ 早退分鐘照舊另計', r3.early_min, 20);
  chk('③ 併績效 forget_day＝2', call('payXsupPerf_', a3.byEmp['QX-01'], {}, true).forget_day, 2); }

// ───────── ④ 打卡未入帳、上班中、出差不算 ─────────
{ const AP4 = { MZTHQ: {}, HQ: {}, MZTLZL: {
    '2026-11-05': { L11: AP(8, '打卡未入帳，主管補登') }, '2026-11-06': { L11: AP(8, '上班中') },
    '2026-11-07': { L11: AP(8, '出差') }, '2026-11-08': { L11: AP(8, '主管說下班忘刷卡') } } };
  const r4 = call('paySupportAutoCore_', '2026-11', 'MZTHQ', Object.assign({}, dQ, { approvedMap: c => AP4[c] || {} })).byEmp['QX-01'].stores[0];
  chk('④ 打卡未入帳／上班中／出差／自由文字都不算忘刷、也不算缺勤日', [r4.forget_dates, r4.forget_cards, r4.abs_dates], [[], 0, []]); }

// ───────── ⑤ 小辛辣（純遞減）：支援門市忘刷卡每天倒扣 ─────────
{ const AP5 = { SSLGF: {}, SSLHQ: {
    '2026-11-03': { H1: AP(8, '下班忘刷卡') }, '2026-11-04': { H1: AP(8, '第二段上班忘刷卡') },
    '2026-11-05': { H1: AP(8, '遲到6分') }, '2026-11-06': { H1: AP(8, '正常') } } };
  const d5 = { stores: STORES, master: [M('A', 'SSLGF')], xmap: [X('1', 'SSLGF', 'SSLGF', 'A'), X('1', 'SSLGF', 'SSLHQ', 'H1')],
    approvedMap: c => AP5[c] || {}, events: () => [], tsDate: s => String(s).slice(0, 10), today: '2026-12-05', days: false };
  const a5 = call('paySupportAutoCore_', '2026-11', 'SSLGF', d5);
  const r5 = a5.byEmp.A.stores[0];
  chk('⑤ 小辛辣支援門市：缺勤日 3 天（忘刷 11/3、11/4、遲到 11/5）', r5.abs_dates, ['2026-11-03', '2026-11-04', '2026-11-05']);
  const x5 = call('payXsupPerf_', a5.byEmp.A, { abs_dates: [], forget_dates: [] }, false);
  chk('⑤ 小辛辣：deduct_days 3、forget_day 2', x5, { deduct_days: 3, forget_day: 2, forget_punch: 2 });
  const FTS = Object.assign({}, FT, { emp_id: 'A', store: 'SSLGF' });
  const sslCfg = Object.assign({}, cfg);
  chk('⑤ 小辛辣：績效 3000 − 3 天 × 100 ＝ 2700', bonus(run(FTS, '2026-11', { xsup_deduct_days: x5.deduct_days, xsup_forget_day: x5.forget_day, xsup_forget_punch: x5.forget_punch }, sslCfg)), ['績效獎金', 2700]);
  // 改動前只算到遲到那 1 天
  const sb5 = makeSb(); vm.runInContext("PAY_XSUP_FORGET_CARD_FROM = '9999-12';", sb5);
  const old5 = vm.runInContext('payXsupPerf_', sb5)(vm.runInContext('paySupportAutoCore_', sb5)('2026-11', 'SSLGF', d5).byEmp.A, { abs_dates: [], forget_dates: [] }, false);
  chk('⑤ 改動前：只扣遲到那 1 天（2900）→ 改動後多扣 2 天 200', [old5, bonus(run(FTS, '2026-11', { xsup_deduct_days: old5.deduct_days }, sslCfg))[1]], [{ deduct_days: 1, forget_day: 0, forget_punch: 0 }, 2900]);
  chk('⑤ 本店 11/3 也有缺勤 → 那天不重複扣', call('payXsupPerf_', a5.byEmp.A, { abs_dates: ['2026-11-03'], forget_dates: ['2026-11-03'] }, false), { deduct_days: 2, forget_day: 1, forget_punch: 2 }); }

// ───────── ⑥ 跨品牌（小辛辣↔墨竹亭）照舊不帶 ─────────
{ const AP6 = { SSLGF: {}, MZTJS: { '2026-11-03': { J1: AP(8, '下班忘刷卡') }, '2026-11-04': { J1: AP(8, '第一段上班忘刷卡') } },
    MZTLZL: { '2026-11-05': { L9: AP(8, '上班忘刷卡') } } };
  const d6 = { stores: STORES, master: [M('A', 'SSLGF'), M('QX-02', 'MZTHQ')],
    xmap: [X('1', 'SSLGF', 'SSLGF', 'A'), X('1', 'SSLGF', 'MZTJS', 'J1'), X('9', 'MZTHQ', 'MZTHQ', 'QX-02'), X('9', 'MZTHQ', 'SSLGF', 'G9')],
    approvedMap: c => AP6[c] || {}, events: () => [], tsDate: s => String(s).slice(0, 10), today: '2026-12-05', days: false };
  const a6 = call('paySupportAutoCore_', '2026-11', 'SSLGF', d6);
  chk('⑥ 小辛辣同仁在墨竹亭金山忘刷：跨品牌不帶入（stores 空、列在 cross）', [a6.byEmp.A.stores.length, a6.byEmp.A.cross.length], [0, 1]);
  chk('⑥ 跨品牌不併績效', call('payXsupPerf_', a6.byEmp.A, {}, false), { deduct_days: 0, forget_day: 0, forget_punch: 0 });
  const AP6b = { MZTHQ: {}, HQ: {}, SSLGF: { '2026-11-03': { G9: AP(8, '下班忘刷卡') } } };
  const a6b = call('paySupportAutoCore_', '2026-11', 'MZTHQ', Object.assign({}, d6, { approvedMap: c => AP6b[c] || {} }));
  chk('⑥ 墨竹亭同仁在小辛辣忘刷：跨品牌不帶入、不併績效', [a6b.byEmp['QX-02'].stores.length, call('payXsupPerf_', a6b.byEmp['QX-02'], {}, true).forget_day], [0, 0]); }

// ───────── 判斷只有一支：paySupportAutoCore_ 不再就地判斷 ─────────
{ const a = P.indexOf('function paySupportAutoCore_'), b = P.indexOf('\nfunction ', a + 10);
  const body = P.slice(a, b);
  chk('paySupportAutoCore_ 只呼叫 payXsupForgetCards_、不再直接用 payMissingCards／該段無打卡', [/payXsupForgetCards_\(/.test(body), /payMissingCards\(/.test(body), /該段無打卡'/.test(body)], [true, false, false]); }
// payMissingCards 不變（本店 payCollect 也用，改了會跟孤卡重複算）
chk('payMissingCards 不認「…忘刷卡」（本店路徑不變）', call('payMissingCards', '下班忘刷卡、第二段上班忘刷卡'), 0);

console.log(`\n${p} 過、${f} 失敗`);
if (f) process.exit(1);
