/* 本人查特休時剛好跨過台北時間月底午夜（2026-12-31 外部審查第 4 輪；紅燈：誰看得到誰的資料）。
 * 同店同工號兩列（舊人離職、工號給了新人用）。lineHubPayAnnualRaw_ 原本分兩次取「現在月份」：第一次認人（12 月，舊人還在離職當月、排最後一列 → 給看），
 * 第二次算特休（1 月，舊人已離職 → 資料換成新人那一列）→ 舊人看到現職那位的時數與到期日。改成只取一次現在時間，認人、快取鍵、算特休共用。
 * 引擎＝真程式（payroll-vm＋LineHub.gs），只有時鐘是假的：前 k 次讀「現在」是 2026-12-31 23:59:59，之後是 2027-01-01 00:00:01；k 從 0 掃到讀完為止，
 * 所以不管程式在哪兩次讀時間中間跨月都驗得到。姓名、工號、店皆虛構。
 * 手算：舊人 2023-12-15 到職、2026-12-31 離職 → 12 月已滿 3 年 14 天＝112H、年度到 2027-12-15；新人 2025-02-10 到職 → 1 月在滿 1 年那期 7 天＝56H、到 2027-02-10。
 * 用法：node tests/fx1231-annual-cross-midnight.test.js（HUB_SRC=<檔>：改拿別版 LineHub.gs 來跑，證明修之前會紅） */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = require('./helpers/payroll-vm');
const HUB = fs.readFileSync(process.env.HUB_SRC || path.join(__dirname, '../apps-script/LineHub.gs'), 'utf8');
const J = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };
const ST = 'SSLGF', NEW = '新人', EX = '舊人', DEC = Date.parse('2026-12-31T23:59:59+08:00'), JAN = Date.parse('2027-01-01T00:00:01+08:00');
const OWN = { [EX]: [112, '2027-12-15'], [NEW]: [56, '2027-02-10'] };
const holiday = []; for (let y = 2025; y <= 2028; y++) for (let m = 1; m <= 12; m++) holiday.push({ ym: y + '-' + String(m).padStart(2, '0'), red_days: 9, note: '', dates: '', store: '' });
const emp = (name, hire, leave) => H.ftEmp({ emp_id: 'X', name, health_ins: 0, store: ST, hire_date: hire, leave_date: leave });
const cur = emp(NEW, '2025-02-10', ''), ex = emp(EX, '2023-12-15', '2026-12-31');
const ORDER = { 舊人在後: [cur, ex], 舊人在前: [ex, cur] };

/** 一個世界（快取用真的 Map）。s.at(k)＝接下來前 k 次讀「現在」在午夜前、之後在午夜後；s.reads()＝讀了幾次。 */
function world(order) {
  const data = { master: J(ORDER[order]), holiday, config: [], run: [], item: [], input: [], bonus: [], audit: [], leave_type: [], xmap: [], leave_span: [], leave_event: [], cost_snapshot: [],
    store: [{ code: ST, name: '甲店（虛構）', clock_ss_id: '', emp_prefix: '', active: 'true', support_group: 'sxl' }] };
  const clock = { [ST]: { roster: [EX, NEW].map((name) => ({ emp_id: 'X', name, active: true })), approved: [], events: [], leave: [], requests: [] } };
  const s = H.load({ data, clock, today: '2026-12-31', now: '2026-12-31T23:59:59+08:00' });
  vm.runInContext(HUB, s, { filename: 'LineHub.gs' });
  s.__C = {};
  vm.runInContext('CacheService = { getScriptCache: function () { return { get: function (k) { return k in __C ? __C[k] : null; }, put: function (k, v) { __C[k] = v; } }; } }; var __WHO = null; lineHubPayPick_ = function () { return __WHO; };', s);
  let n = 0, k = 0;
  s.__CLK = () => (n++ < k ? DEC : JAN);
  vm.runInContext(`Date = (function (D) { function F() { return arguments.length ? new (Function.prototype.bind.apply(D, [null].concat([].slice.call(arguments))))() : new D(__CLK()); }
    F.prototype = D.prototype; F.now = function () { return __CLK(); }; F.UTC = D.UTC; F.parse = D.parse; return F; })(Date);`, s);
  s.at = (x) => { n = 0; k = x; }; s.reads = () => n;
  const pick = (name) => ({ me: { emp_id: 'X', name }, store: ST });
  const out = (a) => (a ? [a.left_h, a.pe] : null);
  s.card = (name) => out(J(s.call('lineHubPayAnnualRaw_', pick(name))));                       // LINE 薪資卡的剩餘特休
  s.quota = (name) => { s.__WHO = pick(name); const j = J(s.call('lineHubPayslipFor_', 'U')); return out(j && j.annual); };   // LINE 假別額度、特休到期提醒（同一支）
  return s;
}
const ALL = 99;   // 每一次都在午夜前

console.log('══ 1. 前提：沒有跨月時誰看得到什麼（時鐘真的有生效） ══');
const PURE = { 舊人在後: { [EX]: [OWN[EX], null], [NEW]: [null, OWN[NEW]] }, 舊人在前: { [EX]: [null, null], [NEW]: [OWN[NEW], OWN[NEW]] } };   // [12 月查, 1 月查]
Object.keys(ORDER).forEach((o) => [EX, NEW].forEach((who) => ['card', 'quota'].forEach((fn) => {
  const f = (k) => { const s = world(o); s.at(k); return s[fn](who); };
  eq(`${o}、${who}、${fn}：[12 月查, 1 月查]`, [f(ALL), f(0)], PURE[o][who]);
})));

console.log('\n══ 2. 查詢途中跨過月底午夜：在每一次讀時間之間都切一次 ══');
{ const s = world('舊人在後'); s.at(1); eq('審查反例：舊人列排後面、第一次讀時間後跨月、沒有快取 → 舊人拿到自己的 112H，不是現職的 56H', s.card(EX), OWN[EX]); }
Object.keys(ORDER).forEach((o) => [EX, NEW].forEach((who) => ['card', 'quota'].forEach((fn) => {
  const bad = []; let k = 0, reads = 0;
  do { const s = world(o); s.at(k); const r = s[fn](who); reads = s.reads(); const ok = r === null || JSON.stringify(r) === JSON.stringify(OWN[who]); if (!ok) bad.push([k, r]); k++; } while (k <= reads);
  eq(`${o}、${who}、${fn}（切點 0～${k - 1}）：只會是自己的或不顯示`, bad, []);
})));

console.log('\n══ 3. 快取：跨月的查詢不可讀到、也不可留下另一個月份的資料 ══');
Object.keys(ORDER).forEach((o) => {
  const hit = [], left = [];
  for (let k = 0; k <= 4; k++) {
    const a = world(o); a.at(0); a.card(NEW); a.at(k);   // 現職那位剛過午夜先查過（1/1 的快取已經有他的），舊人的查詢午夜前開始
    const r = a.card(EX); if (r !== null && JSON.stringify(r) !== JSON.stringify(OWN[EX])) hit.push([k, r]);
    const b = world(o); b.at(k); b.card(EX); b.at(0);    // 反過來：舊人跨月查完，現職 1/1 再查
    const w = b.card(NEW); if (JSON.stringify(w) !== JSON.stringify(OWN[NEW])) left.push([k, w]);
  }
  eq(`${o}：現職 1/1 先查過，舊人跨月查也看不到現職的`, hit, []);
  eq(`${o}：舊人跨月查過之後，現職 1/1 查到的還是自己的 56H`, left, []);
});

console.log(fail ? `\n❌ ${fail} 項失敗（通過 ${pass}）` : `\n✅ 跨月底午夜查特休不會看到別人的 (${pass}/${pass})`);
process.exit(fail ? 1 : 0);
