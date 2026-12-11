/**
 * 管理動作 trip_cover_set（2026-12-07）：光復指令碼屬性滿 50 個，編輯器不能新增 REQ_CARD_TRIP_COVER（出差單整段蓋住卡差就免選原因，PR 317），
 * 所以在 薪資.js（只有光復有）加一個只能切這一個屬性的管理動作，同 payroll_batch_read_set 的做法。
 *
 * 不可降的標準：
 *   一、只認總管理金鑰；帶門市範圍（scope 不是 '*'）擋；mode 只收 'on'／'off'／'get' 原字，其他一律 bad_mode、不寫。
 *   二、on＝只把 REQ_CARD_TRIP_COVER 設成 '1'；off＝刪掉；get＝只讀。其他屬性一個都不動；夾帶 key／name／value 沒作用（不是通用屬性設定器）。
 *   三、設完 Requests.gs 的 reqTripCoverOn_() 讀得到（同一個屬性名）。
 *   四、寫不進去回 set_failed、寫了讀回來不對回 not_applied、讀失敗回 read_failed（不假裝成功）；回應不含屬性值（其他值只回 other:true）。
 *   五、其餘程式跟改之前（da92b22＝光復 @372／@373 服務中的 薪資.js，sha1 79e1596bac20）逐位元組相同：拿掉新加的那支函式與掛載那一行＝基準；
 *       PAYROLL_HANDLERS 只多 trip_cover_set 這一個 key，其餘照舊。
 * 假 Apps Script＝tests/helpers/gs-sandbox.js（Code／Liff／Rest／Requests／DutyFeed＋Payroll）。全部虛構資料。
 */
'use strict';
const path = require('path'), crypto = require('crypto'), cp = require('child_process');
const H = require('./helpers/gs-sandbox');

let pass = 0, fail = 0;
const eq = (got, want, m) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); }
};
const ok = (c, m) => eq(!!c, true, m);

const K = 'ADM';
const PROP = 'REQ_CARD_TRIP_COVER';
const START = { PAY_TIMING: 'resp', DUTY_PUSH_DRY: '1', ZZ_OTHER: 'keep', PAY_BATCH_READ: 'compare' };
const mk = (props, tweak) => {
  const m = H.make({ payroll: true, props: Object.assign({}, props) });
  m.sb.console = { log: () => {}, warn: () => {}, error: () => {}, info: () => {} };
  if (tweak) tweak(m);
  m.call = (b) => JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ action: 'trip_cover_set', admin_key: K }, b)) } }).text);
  m.now = () => JSON.stringify(Object.keys(m.props).sort().map((k) => [k, m.props[k]]));
  return m;
};

/* ── 一、權限與參數 ── */
{
  const m = mk(START);
  const p0 = m.now();
  ok(JSON.parse(m.run('JSON.stringify(typeof PAYROLL_HANDLERS.trip_cover_set === "function")')), '一 PAYROLL_HANDLERS 有 trip_cover_set（doPost 走得到）');
  eq([m.call({ mode: 'on', admin_key: 'WRONG' }), m.call({ mode: 'on', admin_key: undefined }), m.call({ mode: 'get', admin_key: '' }), m.now() === p0],
    [{ ok: false, error: 'unauthorized' }, { ok: false, error: 'unauthorized' }, { ok: false, error: 'unauthorized' }, true], '一 金鑰錯／沒帶／空字串：unauthorized、屬性不動（get 也要金鑰）');
  eq([m.call({ mode: 'on', scope: ['SSLGF'] }), m.call({ mode: 'on', scope: 'SSLGF' }), m.call({ mode: 'get', scope: [] }), m.now() === p0],
    [{ ok: false, error: 'scope_forbidden', detail: '集團功能，限系統管理者' }, { ok: false, error: 'scope_forbidden', detail: '集團功能，限系統管理者' }, { ok: false, error: 'scope_forbidden', detail: '集團功能，限系統管理者' }, true],
    '一 帶門市範圍（店長／會計的範圍金鑰）：scope_forbidden、屬性不動');
  const BAD = ['ON', 'On', ' on', 'on ', 'OFF', 'Get', '1', '0', 'true', 'yes', '', 'compare', PROP, null, 1, 0, true, false, ['on'], { mode: 'on' }, undefined];
  eq([BAD.map((x) => m.call({ mode: x }).error).every((e) => e === 'bad_mode'), m.now() === p0], [true, true], '一 mode 不是 on／off／get 原字（大小寫、空白、數字、布林、陣列、物件、沒帶）共 ' + BAD.length + ' 種：一律 bad_mode、不寫');
}

/* ── 二、三、只動這一個屬性；Requests 讀得到 ── */
{
  const m = mk(START);
  const p0 = m.now();
  const on = () => JSON.parse(m.run('JSON.stringify(reqTripCoverOn_())'));
  eq(JSON.parse(m.run('JSON.stringify(REQ_TRIP_COVER_PROP_)')), PROP, '三 Requests.gs 的開關屬性名＝本動作寫的名字（REQ_CARD_TRIP_COVER）');
  eq([m.call({ mode: 'get' }), on(), m.now() === p0], [{ ok: true, on: false }, false, true], '二 沒設時 get：{ok, on:false}、不寫');
  eq(m.call({ mode: 'on' }), { ok: true, on_before: false, on_after: true }, '二 on：{ok, on_before:false, on_after:true}');
  const diffKeys = (before) => { const a = new Map(JSON.parse(before)), b = new Map(JSON.parse(m.now())); return Array.from(new Set([...a.keys(), ...b.keys()])).filter((k) => a.get(k) !== b.get(k)).sort(); };
  eq([diffKeys(p0), m.props[PROP]], [[PROP], '1'], '二 只動了 REQ_CARD_TRIP_COVER 這一個屬性，值＝字串 1；其他屬性原樣');
  eq(on(), true, '三 設完 Requests.gs reqTripCoverOn_() 是開');
  eq([m.call({ mode: 'get' }), m.props[PROP]], [{ ok: true, on: true }, '1'], '二 get：{ok, on:true}、不寫');
  const p1 = m.now();
  eq([m.call({ mode: 'on' }), m.now() === p1], [{ ok: true, on_before: true, on_after: true }, true], '二 已經開再送 on：不出錯、屬性一樣');
  eq(m.call({ mode: 'on', key: 'PAY_TIMING', name: 'ZZ_OTHER', prop: 'DUTY_PUSH_DRY', value: '0', val: 'x' }), { ok: true, on_before: true, on_after: true }, '二 夾帶 key／name／prop／value／val：照樣只設 REQ_CARD_TRIP_COVER');
  eq([m.props.PAY_TIMING, m.props.ZZ_OTHER, m.props.DUTY_PUSH_DRY, m.props.PAY_BATCH_READ, m.props[PROP], m.now() === p1], ['resp', 'keep', '1', 'compare', '1', true], '二 夾帶欄位沒有作用（DUTY_PUSH_DRY 等其他屬性不動；不是通用屬性設定器）');
  eq(m.call({ mode: 'off', key: 'DUTY_PUSH_DRY' }), { ok: true, on_before: true, on_after: false }, '二 off：{ok, on_before:true, on_after:false}');
  eq([PROP in m.props, m.now() === p0, on()], [false, true, false], '二 off＝屬性刪掉，全部屬性回到一開始一模一樣（DUTY_PUSH_DRY 還在）；Requests 讀到關');
  eq(m.call({ mode: 'off' }), { ok: true, on_before: false, on_after: false }, '二 已經關再送 off：不出錯');
  // 屬性數：on +1、off 回 0
  const n0 = Object.keys(m.props).length;
  m.call({ mode: 'on' }); const n1 = Object.keys(m.props).length - n0;
  m.call({ mode: 'off' }); const n2 = Object.keys(m.props).length - n0;
  eq([n1, n2], [1, 0], '二 指令碼屬性數：on +1、off 回原數');
}

/* ── 四、其他值、失敗 ── */
{
  const m = mk(Object.assign({}, START, { [PROP]: 'yes' }));
  eq([m.call({ mode: 'get' }), JSON.parse(m.run('JSON.stringify(reqTripCoverOn_())'))], [{ ok: true, on: false, other: true }, false], '四 屬性是別的值（等於關）：get 回 on:false＋other:true，不回值');
  eq(m.call({ mode: 'on' }), { ok: true, on_before: false, on_after: true }, '四 別的值時送 on：改成 1');
  m.props[PROP] = ' 1';
  eq([m.call({ mode: 'off' }), PROP in m.props], [{ ok: true, on_before: false, on_after: false }, false], '四 別的值時送 off：刪掉');
  const leak = JSON.stringify([mk({ [PROP]: 'SECRETVAL' }).call({ mode: 'get' }), mk({ [PROP]: 'SECRETVAL' }).call({ mode: 'off' })]);
  ok(leak.indexOf('SECRETVAL') < 0, '四 回應不含屬性原值');
  const props = (over) => (m2) => { const gp = m2.sb.PropertiesService.getScriptProperties; m2.sb.PropertiesService.getScriptProperties = () => Object.assign({}, gp(), over); };
  const mx = mk(START, props({ setProperty: () => { throw new Error('屬性滿了'); } }));
  eq([mx.call({ mode: 'on' }), PROP in mx.props], [{ ok: false, error: 'set_failed', on_before: false }, false], '四 寫入丟例外：set_failed（不假裝成功）');
  const my = mk(START, props({ setProperty: () => {} }));
  eq(my.call({ mode: 'on' }), { ok: false, error: 'not_applied', on_before: false, on_after: false }, '四 寫了讀回來不對：not_applied（以讀回來的為準）');
  const md = mk(Object.assign({}, START, { [PROP]: '1' }), props({ deleteProperty: () => {} }));
  eq(md.call({ mode: 'off' }), { ok: false, error: 'not_applied', on_before: true, on_after: true }, '四 刪了讀回來還在：not_applied');
  const mz = mk(START, props({ getProperty: () => { throw new Error('讀不到'); } }));
  eq(mz.call({ mode: 'get' }), { ok: false, error: 'read_failed' }, '四 讀屬性丟例外：read_failed');
}

/* ── 五、其餘跟改之前逐位元組相同 ── */
{
  const ROOT = path.join(__dirname, '..');
  const BASE_REF = process.env.TC_SET_BASE || 'da92b22', BASE_SHA1 = '79e1596bac20';
  const BASE = cp.execFileSync('git', ['-C', ROOT, 'show', BASE_REF + ':apps-script/Payroll.gs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (!process.env.TC_SET_BASE && crypto.createHash('sha1').update(BASE).digest('hex').slice(0, 12) !== BASE_SHA1) throw new Error('基準內容不對');
  const NEW = require('./helpers/strip-redo-lock')(require('./helpers/strip-remit-salary')(H.R('apps-script/Payroll.gs')));   // 鎖月擋（核定之後又核准的單，2026-12-10，晚於本功能、另兩段＋另一個管理動作）也先拿掉；它自己的行為由 redo-lock.test.js 守   // 匯款清單薪資分頁（2026-12-09，晚於本功能、另一段）先換回；它自己的行為由 remit-salary.test.js 守
  const a = NEW.indexOf('/** 管理動作 trip_cover_set'), b = NEW.indexOf('\n}\n', NEW.indexOf('function handleTripCoverSet_(')) + 3;
  const HOOK = '  handlers.trip_cover_set = handleTripCoverSet_;   // 切出差單蓋住卡差開關 REQ_CARD_TRIP_COVER（2026-12-07；同上，光復屬性滿 50 個）\n';
  eq([a > 0, b > a, NEW.split(HOOK).length - 1, NEW.split('function handleTripCoverSet_(').length - 1], [true, true, 1, 1], '五 新函式與掛載各剛好一處');
  // 薪資影子匯出 w3（2026-12-07，PR 322，晚於本功能、改在 Payroll.gs 另一段）一起拿掉；w3 自己的行為由 payroll-shadow-export-w3.test.js 守
  const stripW3 = require('./helpers/strip-shadow-w3');
  eq(stripW3((NEW.slice(0, a) + NEW.slice(b)).replace(HOOK, '')) === BASE, true, '五 拿掉新函式與掛載那一行（及 w3 匯出段）＝基準 da92b22（79e1596bac20）逐位元組相同');
  ok(a > NEW.indexOf('一次讀回多張（2026-12-06，指令碼屬性 PAY_BATCH_READ）BEGIN') && b < NEW.indexOf('/* ═══════════════════ 一次讀回多張 END'), '五 新函式在一次讀回多張段落內（strip-batch-read 會一起拿掉）');
  ok(require('./helpers/strip-batch-read')(NEW) === require('./helpers/strip-batch-read')(BASE), '五 strip-batch-read 之後兩版相同（其他測試的舊基準逐字比對不受影響）');
  const keys = (src) => {
    const m = H.make({ payroll: false });
    require('vm').runInContext(src, m.sb, { filename: 'apps-script/Payroll.gs' });
    return JSON.parse(m.run('JSON.stringify(Object.keys(PAYROLL_HANDLERS))'));
  };
  const kb = keys(BASE), kn = keys(NEW);
  eq([kn.filter((k) => kb.indexOf(k) < 0), kb.filter((k) => kn.indexOf(k) < 0)], [['trip_cover_set'], []], '五 PAYROLL_HANDLERS 只多 trip_cover_set，沒少任何動作');
  const files = require('fs').readdirSync(path.join(ROOT, 'apps-script')).filter((f) => f.endsWith('.gs') && f !== 'Payroll.gs');
  const dup = files.filter((f) => /function handleTripCoverSet_\(|(?:const|let|var)\s+handleTripCoverSet_\b/.test(H.R('apps-script/' + f)));
  eq(dup, [], '五 其他 .gs 沒有同名 handleTripCoverSet_（Apps Script 共用全域，撞名會整個專案載入失敗）');
}

console.log('\n── 小計：相符 ' + pass + '、不符 ' + fail + ' ──');
if (fail) process.exit(1);
