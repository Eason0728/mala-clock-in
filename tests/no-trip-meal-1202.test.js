/* 2026-12-02 Eason：A. 出差餐費從系統拿掉（2026-11 薪資起不再產生，10 月以前照舊）；B. 伙食津貼取消，月工資的伙食費內建預設 2,000 → 0。
 *
 * 規則白話版
 *  A. 2026-11 起任何人都不會有「出差餐費」這一項，也不再列「出差沒有申請單、沒給出差餐費」的黃字提醒。
 *     出差那天的餐費補助回到一般規則：（當天核定 − 出差時數）滿門檻（預設 6H）才算一天，而且要勾「餐費補助」才給；
 *     原本「其他地點那天改領出差餐費 100、不算餐費補助」一併取消（跟出差到六個地點、跟 2026-10 以前同一套）。
 *     出差餐費本來就只在 2026-11 起才有，所以 2026-10 以前的結果一個字都不變。
 *  B. 月工資＝本薪＋職能（＋職務加給）＋夜間＋店長＋小編＋績效獎金上限＋伙食費；伙食費看參數 ot_meal_fixed，
 *     參數有填照填的（0 是合法值），空白才用內建預設，內建預設由 2,000 改成 0。月工資只有 2026-11 起的逐日加班、
 *     例假／國定假日加發、特休未休折算用到；2026-10 以前不讀，不受影響。
 *
 * 手算對照（全部寫死，不從程式反推）：
 *  正職甲：本薪 30,000＋職能 2,000＋績效上限 3,000（夜間、店長 0）
 *  B1 參數空白：M＝35,000；時薪 R＝145.8333；平日超過 2H 的 2H × 1.34R（195.42）＝390.83 → 391
 *  B2 參數 2,000：M＝37,000；R＝154.1667；2 × 206.58 ＝ 413.17 → 413
 *  B3 參數 0：同 B1 → 391
 *  B4 參數空白、例假上班：加發一日 35,000 ÷ 30 ＝ 1,166.67 → 1,167
 *  B5 參數空白、特休未休 16H：35,000 ÷ 30 ÷ 8 × 16 ＝ 2,333.33 → 2,333
 *  B6 2026-10（舊算法）：參數空白與 2,000 的整份結果相同
 *  A1 11 月：其他地點整天出差（核定 8、出差 8）→ 沒有出差餐費，餐費補助日不算（8 − 8 ＝ 0 < 6）
 *  A2 11 月：其他地點出差 1.5H＋上班 8.5H（核定 10）→ 沒有出差餐費，餐費補助日算 1（10 − 1.5 ＝ 8.5 ≥ 6）
 *  A3 11 月：六個地點出差 1.5H＋上班 8.5H → 算 1（跟改版前相同）
 *  A4 11 月：同仁一個月 2,3,4,5,6,9,10 號（見下方資料）→ 餐費補助天數 3（5、6、9 號）；勾餐費補助、每日 80 → 240；
 *     改版前＝餐費補助 2 天 160＋出差餐費 2 天 200＝360，差 −120
 *  A5 11 月 att 帶了 trip_meal_days（舊草稿或手填殘留）→ 也不出現出差餐費、實付不變
 *  A6 2026-10：payCollect、payCalcOne 跟改版前逐字相同
 * 全部虛構門市與同仁。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const H = require('./helpers/payroll-vm');
const strip = require('./helpers/strip-no-trip-meal');
const NEW = fs.readFileSync(path.join(ROOT, 'apps-script', 'Payroll.gs'), 'utf8');
const OLD = strip(NEW);   // 改版前（換回原句）

let p = 0, f = 0;
const chk = (n, g, w) => { const ok = JSON.stringify(g) === JSON.stringify(w); ok ? p++ : f++;
  console.log((ok ? '✓ ' : '✗ ') + n + ': ' + JSON.stringify(g) + (ok ? '' : ' ← 應為 ' + JSON.stringify(w))); };
const J = (x) => JSON.parse(JSON.stringify(x));

// ── 0) 改動範圍：換回原句後跟分岔點逐字相同（分岔點已含這次改動＝合併之後，就只驗換得回去） ──
{
  const git = (a) => { try { return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); } catch (e) { return null; } };
  const base = String(git(['merge-base', 'HEAD', 'origin/main']) || '').trim();
  const bs = base ? git(['show', base + ':apps-script/Payroll.gs']) : null;
  if (bs && !/PAY_TRIP_MEAL_OFF_FROM/.test(bs)) chk('換回出差餐費／伙食費預設之後，跟分岔點 ' + base.slice(0, 7) + ' 的 Payroll.gs 逐字相同（改動只有 strip 列的那幾處；同仁名單自動同步另由 strip-master-autosync 拿掉、master-autosync.test.js 守）', strip(require('./helpers/strip-master-autosync')(NEW)) === bs, true);
  else chk('換回之後沒有 PAY_TRIP_MEAL_OFF_FROM、伙食費預設回到 2000', [/PAY_TRIP_MEAL_OFF_FROM/.test(OLD), /var PAY_OT_MEAL_FIXED = 2000;/.test(OLD)], [false, true]);
}

const mk = (src, clock) => H.load({ payrollSrc: src, clock: clock || {}, today: '2026-12-02' });
const sNew = mk(NEW), sOld = mk(OLD);
chk('上線值：PAY_TRIP_MEAL_OFF_FROM＝2026-11、伙食費內建預設 0', [vm.runInContext('PAY_TRIP_MEAL_OFF_FROM', sNew), vm.runInContext('PAY_OT_MEAL_FIXED', sNew)], ['2026-11', 0]);
chk('出差餐費開關：2026-10、2026-11、2026-12、2027-06 都是關', ['2026-10', '2026-11', '2026-12', '2027-06'].map((m) => sNew.call('payTripMealOn_', m)), [false, false, false, false]);

// ── B) 伙食費預設 0 ──
console.log('\n══ B) 伙食費內建預設 0 ══');
const FT = H.ftEmp({ base: 30000, skill_allow: 2000, night_allow: 0, mgr_allow: 0, attend_cap: 3000 });
chk('月工資：參數空白＝35000、空字串＝35000、0＝35000、"0"＝35000、2000＝37000',
  [{}, { ot_meal_fixed: '' }, { ot_meal_fixed: 0 }, { ot_meal_fixed: '0' }, { ot_meal_fixed: 2000 }].map((c) => sNew.call('payOtMonthWage', FT, Object.assign({}, H.cfg, c))),
  [35000, 35000, 35000, 35000, 37000]);
chk('改版前參數空白＝37000（證明差異只在預設）', sOld.call('payOtMonthWage', FT, H.cfg), 37000);
const DAYS = Array.from({ length: 30 }, (_, i) => '2026-11-' + ('0' + (i + 1)).slice(-2));
const sched = {}; DAYS.forEach((d) => { sched[d] = { t: 'H' }; });
Object.assign(sched, { '2026-11-01': { t: 'R' }, '2026-11-02': { t: 'W', s: 'A' } });
const daily = { dates: DAYS, sched, day_h: { '2026-11-01': 4, '2026-11-02': 10 }, day_leave: {}, hol: {}, until: '2026-11-30', manual_sup_h: 0 };
const att = (o) => H.baseAtt(Object.assign({ hours: 14, daily }, o));
const it = (r, k) => { const x = [].concat(r.earn, r.ded).find((i) => i.item_key === k); return x ? [x.qty, x.rate, x.amount] : null; };
const calc = (s, e, ym, a, c) => J(s.call('payCalcOne', e, ym, a, Object.assign({}, H.cfg, c || {}), 9));
let r = calc(sNew, FT, '2026-11', att());
chk('B1 參數空白：平日 1.34 段 2H × 195.42 ＝ 391', it(r, 'ot_w43'), [2, 195.42, 391]);
chk('B4 參數空白：例假上班加發一日 35000÷30 ＝ 1167', it(r, 'ot_rdo') && it(r, 'ot_rdo')[2], 1167);
chk('B2 參數 2000：2 × 206.58 ＝ 413', it(calc(sNew, FT, '2026-11', att(), { ot_meal_fixed: 2000 }), 'ot_w43'), [2, 206.58, 413]);
chk('B3 參數 0：同 B1＝391', it(calc(sNew, FT, '2026-11', att(), { ot_meal_fixed: 0 }), 'ot_w43'), [2, 195.42, 391]);
r = calc(sNew, FT, '2026-11', att({ annual: { payout_ym: '2026-11', payout_h: 16, left_h: 16 } }));
chk('B5 參數空白：特休未休 16H × 145.83 ＝ 2333', it(r, 'annual_payout'), [16, 145.83, 2333]);
{
  const a10 = H.baseAtt({ hours: 176, extra_ot: 3 });
  const x = calc(sNew, FT, '2026-10', a10), y = calc(sNew, FT, '2026-10', a10, { ot_meal_fixed: 2000 }), z = calc(sOld, FT, '2026-10', a10);
  chk('B6 2026-10 不讀月工資：參數空白、2000、改版前三份整份相同', [JSON.stringify(x) === JSON.stringify(y), JSON.stringify(x) === JSON.stringify(z)], [true, true]);
}

// ── A) 出差餐費拿掉 ──
console.log('\n══ A) 出差餐費拿掉 ══');
const ap = (d, h, st) => ({ date: d, name: '測試一', emp_id: 'E01', approved_hours: h, status_text: st || '正常', entered_at: 'x', manager_name: 'M' });
const lv = (d, h) => ({ '日期': d, '姓名': '測試一', '假別': '出差', '時數': h });
const rq = (d, place, status, emp) => ({ kind: 'trip', emp_id: emp || 'E01', date: d, status: status || 'approved', reason: '地點：' + place + '；事由：測試' });
function clockOf(ym) {
  const D = (n) => ym + '-' + ('0' + n).slice(-2);
  return { CF: { roster: [{ emp_id: 'E01', name: '測試一', active: true, key: 'k' }], events: [],
    approved: [ap(D(2), 8, '出差'), ap(D(3), 8, '出差'), ap(D(4), 8, '出差'), ap(D(5), 10), ap(D(6), 10), ap(D(9), 8), ap(D(10), 8, '出差')],
    leave: [lv(D(2), 8), lv(D(3), 8), lv(D(4), 8), lv(D(5), 1.5), lv(D(6), 1.5), lv(D(10), 8)],
    requests: [rq(D(2), '高雄展場'), rq(D(3), '新竹金山'), /* D4 沒有申請單 */ rq(D(5), '台北車站廠商'), rq(D(6), '台中美村'),
      rq(D(10), '高雄展場', 'rejected'), rq(D(10), '高雄展場', 'approved', 'E99')] } };
}
const col = (src, ym, pre) => { const s = mk(src, clockOf(ym)); if (pre) vm.runInContext(pre, s); return J(s.call('payCollect', ym, 6, 'CF', [])['E01']); };
let cN = col(NEW, '2026-11'), cO = col(OLD, '2026-11');
chk('A1–A4 11 月：沒有出差餐費天數、沒有「沒申請單」提醒；餐費補助天數 3（5、6、9 號）', [cN.trip_meal_days, cN.trip_noform, cN.work_days], [undefined, undefined, 3]);
chk('  改版前同一份資料：出差餐費 2 天（2、5 號）、餐費補助 2 天、提醒 4、10 號', [cO.trip_meal_days, cO.work_days, cO.trip_noform], [2, 2, ['2026-11-04', '2026-11-10']]);
chk('  支援門市併績效要的本店日期照舊（②沒動）', [cN.abs_dates, cN.forget_dates], [cO.abs_dates, cO.forget_dates]);
{ const a = J(cN), b = J(cO); ['trip_meal_days', 'trip_noform', 'work_days'].forEach((k) => { delete a[k]; delete b[k]; });
  chk('  其餘歸集欄位跟改版前逐欄相同', JSON.stringify(a) === JSON.stringify(b), true); }
const c10N = col(NEW, '2026-10'), c10O = col(OLD, '2026-10');
chk('A6 2026-10：payCollect 跟改版前逐字相同（餐費補助 3 天、沒有出差餐費欄位）', [JSON.stringify(c10N) === JSON.stringify(c10O), c10N.work_days, c10N.trip_meal_days], [true, 3, undefined]);
chk('2026-12：也沒有出差餐費', col(NEW, '2026-12').trip_meal_days, undefined);
chk('payCollect 單獨抽出來跑（沒有 PAY_TRIP_MEAL_OFF_FROM 常數）也當成關', col(NEW, '2026-11', 'PAY_TRIP_MEAL_OFF_FROM = undefined;').trip_meal_days, undefined);
chk('退回開關：PAY_TRIP_MEAL_OFF_FROM 改 9999-12 → 回到改版前（2 天、餐費補助 2 天）', (() => { const x = col(NEW, '2026-11', "PAY_TRIP_MEAL_OFF_FROM = '9999-12';"); return [x.trip_meal_days, x.work_days, x.trip_noform]; })(), [2, 2, ['2026-11-04', '2026-11-10']]);

const FM = H.ftEmp({ meal_allow: 80 });
const attOf = (c, o) => H.baseAtt(Object.assign({ hours: 160, work_days: c.work_days, meal_on: true, trip_meal_days: c.trip_meal_days, trip_noform: c.trip_noform }, o || {}));
const rN = calc(sNew, FM, '2026-11', attOf(cN)), rO = calc(sOld, FM, '2026-11', attOf(cO));
chk('A4 新：餐費補助 3 × 80 ＝ 240、沒有出差餐費', [it(rN, 'meal_sub'), it(rN, 'trip_meal')], [[3, 80, 240], null]);
chk('A4 改版前：餐費補助 2 × 80 ＝ 160＋出差餐費 2 × 100 ＝ 200', [it(rO, 'meal_sub'), it(rO, 'trip_meal')], [[2, 80, 160], [2, 100, 200]]);
chk('A4 實付差 240 − 360 ＝ −120', rN.net - rO.net, -120);
{
  const a = calc(sNew, FM, '2026-11', H.baseAtt({ hours: 160, trip_meal_days: 2 })), b = calc(sNew, FM, '2026-11', H.baseAtt({ hours: 160 }));
  chk('A5 11 月 att 殘留 trip_meal_days 2 → 不出現出差餐費、整份跟 0 天相同', [it(a, 'trip_meal'), JSON.stringify(a) === JSON.stringify(b)], [null, true]);
  const PT = H.ptEmp();
  chk('A5 計時也一樣不給', it(calc(sNew, PT, '2026-11', H.baseAtt({ hours: 50, trip_meal_days: 1 })), 'trip_meal'), null);
  chk('A5 有逐日資料時也不帶「沒申請單」提醒', (calc(sNew, FT, '2026-11', att({ trip_noform: ['2026-11-04'] })).ot_info || {}).trip_noform, undefined);
  chk('  改版前同樣輸入會帶提醒（證明這項真的有測到）', (calc(sOld, FT, '2026-11', att({ trip_noform: ['2026-11-04'] })).ot_info || {}).trip_noform, ['2026-11-04']);
}
{
  const a10 = attOf(c10N), b10 = attOf(c10O);
  chk('A6 2026-10 payCalcOne 跟改版前逐字相同', JSON.stringify(calc(sNew, FM, '2026-10', a10)) === JSON.stringify(calc(sOld, FM, '2026-10', b10)), true);
}

// ── 文件：會計看得到的說明 ──
console.log('\n══ 文件 ══');
const G = fs.readFileSync(path.join(ROOT, 'payroll-guide.html'), 'utf8');
chk('說明頁：月工資公式不再寫伙食費 2,000、沒有「出差餐費（正職、計時都給）」段落、沒有「沒給出差餐費」黃字', [/伙食費 2,000/.test(G), /出差餐費（正職、計時都給）/.test(G), /沒給出差餐費/.test(G)], [false, false, false]);

console.log(`\n${p} 過、${f} 失敗`);
if (f) process.exit(1);
