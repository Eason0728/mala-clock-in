// 把 Code.gs＋Payroll.gs＋Requests.gs 整份載進 vm，資料層換成記憶體假表（只放假資料）。
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..', '..', 'apps-script');
const C = fs.readFileSync(path.join(ROOT, 'Code.gs'), 'utf8');
const P = fs.readFileSync(path.join(ROOT, 'Payroll.gs'), 'utf8');
const R = fs.readFileSync(path.join(ROOT, 'Requests.gs'), 'utf8');

// 照格式字串輸出的 Utilities.formatDate（2026-12-02 修）。以前不看格式、一律回 yyyy-MM-dd，
// 於是 currentYmTaipei()（'yyyy-MM'）在 12 月回 '2026-12-02'，'2026-12' < '2026-12-02' 成立、整月被當成已過去；11 月以前剛好沒踩到。
// 支援 apps-script 實際用到的：yyyy、MM、M、dd、d、HH、mm、ss、XXX 與單引號字面（例 yyyy-MM-dd'T'HH:mm:ssXXX、yyyyMMdd-HHmmss、M/d、HH:mm、yyyy-MM）；
// 時區只認 Asia/Taipei（+8）與 UTC／GMT（0），其他一律丟例外，不默默當台北。沒支援的符號也丟例外，不默默輸出。
function formatDate(d, tz, f) {
  const OFF = { 'Asia/Taipei': 8, UTC: 0, GMT: 0, 'Etc/UTC': 0 };
  if (!Object.prototype.hasOwnProperty.call(OFF, tz)) throw new Error('payroll-vm formatDate：不認得的時區 ' + tz);
  const off = OFF[tz], t = new Date(d.getTime() + off * 3600000), p = n => ('0' + n).slice(-2);
  const V = { yyyy: String(t.getUTCFullYear()), MM: p(t.getUTCMonth() + 1), M: String(t.getUTCMonth() + 1), dd: p(t.getUTCDate()), d: String(t.getUTCDate()),
    HH: p(t.getUTCHours()), mm: p(t.getUTCMinutes()), ss: p(t.getUTCSeconds()),
    XXX: off === 0 ? 'Z' : (off < 0 ? '-' : '+') + p(Math.abs(off)) + ':00' };
  let out = '', i = 0; f = String(f);
  while (i < f.length) {
    const c = f[i];
    if (c === "'") {   // 單引號字面；'' ＝ 一個單引號
      if (f[i + 1] === "'") { out += "'"; i += 2; continue; }
      const j = f.indexOf("'", i + 1); if (j < 0) throw new Error('payroll-vm formatDate：單引號沒收尾 ' + f);
      out += f.slice(i + 1, j); i = j + 1; continue;
    }
    if (/[A-Za-z]/.test(c)) {
      let j = i; while (j < f.length && f[j] === c) j++;
      const tok = f.slice(i, j);
      if (!Object.prototype.hasOwnProperty.call(V, tok)) throw new Error('payroll-vm formatDate：不認得的格式符號 ' + tok + '（格式 ' + f + '）');
      out += V[tok]; i = j; continue;
    }
    out += c; i++;
  }
  return out;
}

function load(opt) {
  opt = opt || {};
  const props = opt.props || {};
  const DATA = opt.data || {};      // payRead(kind) → DATA[kind]
  const CLOCK = opt.clock || {};    // payClockRead(store, sheet) → CLOCK[store][sheet]
  const sandbox = {
    console,
    SpreadsheetApp: { getActive: () => ({ getSheetByName: () => null }), openById: () => ({ getSheetByName: () => null }), flush() {} },
    Utilities: { formatDate },
    Logger: { log() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty() {} }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
    __DATA: DATA, __CLOCK: CLOCK, __TODAY: opt.today || '2026-11-09',
    __COUNT: {},
  };
  vm.createContext(sandbox);
  vm.runInContext(C + '\n' + (opt.payrollSrc || P) + '\n' + R, sandbox, { filename: 'clock.gs' });   // payrollSrc：拿別版 Payroll.gs 對拆（2026-11-22 #210 不變量測試）
  vm.runInContext(`
    payRead = function(kind){ __COUNT['payRead:'+kind]=(__COUNT['payRead:'+kind]||0)+1; return (__DATA[kind]||[]).map(function(r){return Object.assign({},r)}); };
    payReplaceAll = function(kind, rows){ __DATA[kind]=rows.map(function(r){return Object.assign({},r)}); };
    payAppend = function(kind, rows){ __DATA[kind]=(__DATA[kind]||[]).concat(rows); };
    payWriteLocked_ = function(kinds, fn){ fn(); return true; };
    payClockRead = function(store, sheet){ __COUNT['clock:'+sheet]=(__COUNT['clock:'+sheet]||0)+1; return ((__CLOCK[store]||{})[sheet]||[]).map(function(r){return Object.assign({},r)}); };
    payHasClock = function(){ return true; };
    payEmpStoresMap = function(){ return {}; };
    todayTaipeiStr = function(){ return __TODAY; };
    nowTaipeiIso = function(){ return __TODAY+'T09:00:00+08:00'; };
    payYesterday_ = function(){ var d=new Date(__TODAY+'T00:00:00Z'); d.setUTCDate(d.getUTCDate()-1); return d.toISOString().slice(0,10); };
    schedPubLoad_ = function(){ return {}; };
  `, sandbox);
  // opt.now（台北時間 ISO，例 '2026-12-02T12:00:00+08:00'）：把 vm 裡的「現在」定住（new Date()、Date.now()），currentYmTaipei() 等才不隨真實日期漂移。沒給＝照舊用真時鐘。
  //   頭份：todayTaipeiStr／nowTaipeiIso 另由 opt.today（__TODAY）決定，兩者互不影響；要一致由呼叫端自己配。
  if (opt.now) {
    sandbox.__NOW = Date.parse(opt.now);
    if (!(sandbox.__NOW > 0)) throw new Error('payroll-vm：opt.now 不是有效時間 ' + opt.now);
    vm.runInContext(`Date = (function (D) { function F() { if (!(this instanceof F)) return new D(__NOW).toString(); return arguments.length ? new (Function.prototype.bind.apply(D, [null].concat([].slice.call(arguments))))() : new D(__NOW); }
      F.prototype = D.prototype; F.now = function () { return __NOW; }; F.UTC = D.UTC; F.parse = D.parse; return F; })(Date);`, sandbox);
  }
  sandbox.call = (fn, ...a) => vm.runInContext(fn, sandbox)(...a);
  sandbox.VmDate = vm.runInContext('Date', sandbox);
  return sandbox;
}
// 一位正職的假主檔（假姓名）
function ftEmp(over) {
  return Object.assign({ emp_id: 'E01', name: '測試甲', is_full_time: 'true', base: 30000, skill_allow: 3000, night_allow: 3000,
    mgr_allow: 0, attend_cap: 3000, ot_rate: 240, wage: 0, labor_ins: 0, health_ins: 0, group_ins: 0, pension: 0,
    dormitory: 0, hire_date: '2021-01-01', leave_date: '', meal_allow: 0, active: 'true', store: 'SSLGF' }, over || {});
}
function ptEmp(over) {
  return Object.assign(ftEmp({ emp_id: 'P01', name: '測試丙', is_full_time: 'false', base: 0, skill_allow: 0, night_allow: 0, attend_cap: 0, wage: 200 }), over || {});
}
const cfg = { daily_hours: 8, leave_div_days: 30, leave_div_hours: 8, attend_deduct_per_day: 100, sick_ratio: 0.5, late_div_days: 30, late_div_hours: 8 };
function baseAtt(over) {
  return Object.assign({ hours: 0, extra_ot: 0, personal_h: 0, sick_h: 0, menstrual_h: 0, disaster_h: 0, annual_h: 0, deduct_days: 0,
    support: [], bonuses: [], annual: null, leave_usage: {}, leaves: {}, forget_punch: 0, forget_day: 0, late_min: 0, early_min: 0, attend_void: false,
    full_attend: false, work_days: 0, wage_override: 0, dorm_override: '', meal_on: false, holiday_h: 0 }, over || {});
}
function item(r, key) { const x = [].concat(r.earn, r.ded).find(i => i.item_key === key); return x ? x.amount : 0; }
function items(r) { return [].concat(r.earn.map(i => ['+', i.item_key, i.qty, i.amount]), r.ded.map(i => ['-', i.item_key, i.qty, i.amount])); }
module.exports = { load, ftEmp, ptEmp, cfg, baseAtt, item, items };
