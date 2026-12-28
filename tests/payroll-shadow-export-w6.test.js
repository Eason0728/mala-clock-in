/* 薪資影子匯出 w6（2026-12-28；主管同日「薪資影子同步也一起做」；docs/decisions/0007 薪資影子同步一節）
 * w6＝w5＋一張表 custom_carry（自訂加扣沿用自上個月、判定後的有效金額）。守的事：
 *   1. 2026-11 以前：custom_carry 是空表，拿掉它、版本改回 w5 後與 w5 回應逐字相同；w1～w5 自己與改版前（8710df3）逐字相同。
 *   2. 2026-12 起：custom_carry 的金額＝同一份試算表真的跑薪資試算、實際多算進去的沿用金額（沿用、連兩個月沿用、當月作主、只填名稱、清掉、上月已鎖定、當月已鎖定、手動明細、跨店、新進）。
 *   3. 不該出去的不出去：自訂項名稱、custom_own、上個月的工時列金額；w5／w6 的 run.ot_info 裡沿用名稱清空、金額留著。
 *   4. 誰能呼叫、唯讀：同 w5。
 * 假資料全部虛構；「機密」開頭的名稱是用來抓外洩的記號。 */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const GSB = require('./helpers/gs-sandbox');
const { ftEmp } = require('./helpers/payroll-vm');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const chk = (n, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want), ok = g === w; ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900))); };
const J = (x) => JSON.parse(JSON.stringify(x));
const ST = 'SSLGF', ST2 = 'SSLHQ';
const E = (id, o) => ftEmp(Object.assign({ emp_id: id, name: '代號' + id }, o || {}));
const row = (ym, emp, o) => Object.assign({ ym, emp_id: emp, store: ST, hours: '', extra_ot: 0, wage_override: 0, support: '[]', updated_at: 't', hours_manual: '2', custom_add_label: '', custom_add_amt: 0, custom_add_more: '[]', custom_ded_label: '', custom_ded_amt: 0 }, o || {});
const NOV = { custom_add_label: '機密加給甲', custom_add_amt: 1111, custom_add_more: '[{"label":"機密計畫乙","amt":555}]', custom_ded_label: '機密制服丙', custom_ded_amt: 222 };
const HOL = ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02'].map((ym) => ({ ym, red_days: 9, dates: '', note: '', store: '' }));
const runRow = (ym, emp, o) => Object.assign({ ym, emp_id: emp, name: '代號' + emp, store: ST, status: 'final', gross: 1, deduction: 1, net: 1, ot_info: '' }, o || {});
const item = (ym, emp, k, amt, o) => Object.assign({ ym, emp_id: emp, store: ST, item_type: k === 'custom_add' ? 'earning' : 'deduction', item_key: k, item_label: '機密明細名', qty: '', rate: '', amount: amt, source: 'auto', memo: '' }, o || {});

function mk(o, base) {
  const old = process.env.GS_ROOT;
  const m = GSB.make({ payroll: true, now: GSB.T(o.now || '2027-01-05T10:00:00'), self: { roster: [], approved: [], events: [], leave: [] } });
  m.sb.console = { log() {}, warn() {}, error() {}, info() {} };
  if (base) m.run(base);
  const meta = JSON.parse(m.run('JSON.stringify({n:PAY_SHEET_NAME,s:PAY_SHEETS})'));
  const put = (k, rs) => { const sh = m.self.insertSheet(meta.n[k]); sh.values.push(meta.s[k].slice()); (rs || []).forEach((r) => sh.values.push(meta.s[k].map((x) => (r[x] === undefined ? '' : r[x])))); };
  put('master', o.master || [E('E1'), E('E2')]); put('holiday', HOL); put('config', []); put('run', o.run); put('item', o.item); put('input', o.input);
  put('store', [{ code: ST, name: '甲店', active: 'true', support_group: 'sxl' }, { code: ST2, name: '乙店', active: 'true', support_group: 'sxl' }]);
  m.names = meta.n;
  m.snap = () => JSON.stringify(Object.keys(m.self.sh).map((k) => [k, m.self.sh[k].values]));
  m.post = (b) => { m.run('PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {};'); return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(Object.assign({ admin_key: 'ADM' }, b)) } }).text); };
  m.exp = (ver, ym, b) => m.post(Object.assign({ action: 'payroll_shadow_export', whitelist_version: ver, ym }, b || {}));
  m.calc = (ym, st) => m.post({ action: 'payroll_calc', ym, store: st || ST, dry_run: true });
  if (old !== undefined) process.env.GS_ROOT = old;
  return m;
}
const C = (r) => r.tables.custom_carry.map((x) => [x.store, x.emp_id, x.side, x.amount]);

console.log('══ 1) 白名單、2026-11 以前逐字不變 ══');
{
  const m = mk({});
  const W5 = JSON.parse(m.run('JSON.stringify(PAY_SHADOW_W5_)')), W6 = JSON.parse(m.run('JSON.stringify(PAY_SHADOW_W6_)'));
  chk('W6＝W5＋custom_carry 五欄，其他表與順序不變', W6, Object.assign({}, W5, { custom_carry: ['ym', 'emp_id', 'store', 'side', 'amount'] }));
  /* 改版前那份（8710df3）整份換進同一個沙盒路徑比：用暫存資料夾裝舊的 apps-script */
  const os = require('os'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'w6base-'));
  fs.mkdirSync(path.join(tmp, 'apps-script'));
  fs.readdirSync(path.join(ROOT, 'apps-script')).filter((f) => /\.gs$/.test(f)).forEach((f) => {
    let t = null; try { t = cp.execFileSync('git', ['-C', ROOT, 'show', '8710df3:apps-script/' + f], { encoding: 'utf8', maxBuffer: 1 << 27, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { t = null; }
    if (t !== null) fs.writeFileSync(path.join(tmp, 'apps-script', f), t);
  });
  const code = `const G=require(${JSON.stringify(path.join(ROOT, 'tests/helpers/gs-sandbox'))});`;
  fs.writeFileSync(path.join(tmp, 'run.js'), code + `
    const a=JSON.parse(require('fs').readFileSync(${JSON.stringify(path.join(tmp, 'in.json'))},'utf8'));
    const m=G.make({payroll:true,now:G.T(a.now),self:{roster:[],approved:[],events:[],leave:[]}}); m.sb.console={log(){},warn(){},error(){},info(){}};
    a.sheets.forEach(([k,v])=>{const s=m.self.getSheetByName(k)||m.self.insertSheet(k); s.values.length=0; v.forEach(r=>s.values.push(r));});
    process.stdout.write(JSON.stringify(a.reqs.map(b=>{m.run('PAY_READ_CACHE = {}; PAY_RAW_CACHE = {}; PAY_SS_CACHE = {}; PAY_CLOCK_CACHE = {};'); return m.sb.doPost({postData:{contents:JSON.stringify(b)}}).text;})));`);
  const input = [row('2026-10', 'E1', NOV), row('2026-11', 'E1', NOV), row('2026-11', 'E2', { hours_manual: '0' }), row('2026-12', 'E1', { custom_add_label: '機密丁', custom_add_amt: 9 })];
  const n = mk({ now: '2026-12-20T10:00:00', input, run: [runRow('2026-10', 'E1'), runRow('2026-11', 'E1', { status: 'draft', ot_info: '{"ot_h":1.5}' })], item: [item('2026-10', 'E1', 'custom_add', 1111), item('2026-11', 'E1', 'custom_add', 1111)] });
  const reqs = []; ['w1', 'w2', 'w3', 'w4', 'w5'].forEach((v) => ['2026-09', '2026-10', '2026-11'].forEach((ym) => reqs.push({ admin_key: 'ADM', action: 'payroll_shadow_export', whitelist_version: v, ym })));
  fs.writeFileSync(path.join(tmp, 'in.json'), JSON.stringify({ now: '2026-12-20T10:00:00', sheets: Object.keys(n.self.sh).map((k) => [k, n.self.sh[k].values]), reqs }));
  const oldOut = JSON.parse(cp.execFileSync(process.execPath, [path.join(tmp, 'run.js')], { encoding: 'utf8', maxBuffer: 1 << 27, env: Object.assign({}, process.env, { GS_ROOT: tmp }) }));
  const cut = (t) => t.replace(/"(generated_at|exported_at|at)":"[^"]*"/g, '"$1":""');
  reqs.forEach((b, i) => {
    const now = n.post(b), was = JSON.parse(oldOut[i]);
    chk(b.whitelist_version + ' ' + b.ym + '：回應與改版前（8710df3）逐字相同', [was.ok, cut(JSON.stringify(now)) === cut(JSON.stringify(was))], [true, true]);
  });
  ['2026-09', '2026-10', '2026-11'].forEach((ym) => {
    const a = n.exp('w6', ym), b = n.exp('w5', ym), rows = a.tables.custom_carry, cn = a.counts.custom_carry;
    delete a.tables.custom_carry; delete a.counts.custom_carry; const v = a.whitelist_version; a.whitelist_version = 'w5';
    chk('w6 ' + ym + '：custom_carry 空表；拿掉它、版本改回 w5 後與 w5 逐字相同', [v, rows, cn, cut(JSON.stringify(a)) === cut(JSON.stringify(b))], ['w6', [], 0, true]);
  });
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('══ 2) 內容＝真的試算多算進去的沿用 ══');
{
  /** 同一份試算表：匯出的 custom_carry 與試算結果比。試算結果裡，某人某邊的自訂項＝沿用時應逐筆相同；沒沿用時匯出不該有列 */
  const same = (m, ym, lab, want) => {
    const x = m.exp('w6', ym), got = C(x);
    chk(lab, got, want);
    const calc = [];
    [ST, ST2].forEach((st) => { const r = m.calc(ym, st); (r.results || []).forEach((p) => {
      const own = m.self.sh[m.names.input].values, h = own[0], me = own.find((v) => v[h.indexOf('ym')] === ym && v[h.indexOf('emp_id')] === p.emp_id && v[h.indexOf('store')] === st);
      const g = (k) => (me ? me[h.indexOf(k)] : '');
      const mine = { add: !!(g('custom_add_label') || Number(g('custom_add_amt')) || (g('custom_add_more') && g('custom_add_more') !== '[]') || /\|A/.test(g('custom_own'))), ded: !!(g('custom_ded_label') || Number(g('custom_ded_amt')) || /\|A?D$/.test(g('custom_own'))) };
      if (!mine.add) p.earn.filter((i) => i.item_key === 'custom_add').forEach((i) => calc.push([st, p.emp_id, 'add', i.amount]));
      if (!mine.ded) p.ded.filter((i) => i.item_key === 'custom_ded').forEach((i) => calc.push([st, p.emp_id, 'ded', i.amount]));
    }); });
    chk('  ＝試算實際算進去的沿用', got, calc);
    return x;
  };
  const e1 = [[ST, 'E1', 'add', 1111], [ST, 'E1', 'add', 555], [ST, 'E1', 'ded', 222]];
  same(mk({ input: [row('2026-11', 'E1', NOV)] }), '2026-12', '12 月沒有工時列 → 兩筆加薪、一筆扣款', e1);
  same(mk({ input: [row('2026-11', 'E1', NOV)] }), '2027-01', '連兩個月沒人填（12 月也是沿用）→ 1 月照樣', e1);
  same(mk({ input: [row('2026-11', 'E1', NOV), row('2026-12', 'E1', { hours_manual: '0' })] }), '2026-12', '12 月有自動列但沒有自訂項 → 照樣', e1);
  same(mk({ input: [row('2026-11', 'E1', NOV), row('2026-12', 'E1', { custom_add_label: '機密丁', custom_add_amt: 9 })] }), '2026-12', '12 月自己填了加薪 → 只剩扣款沿用', [e1[2]]);
  same(mk({ input: [row('2026-11', 'E1', NOV), row('2026-12', 'E1', { custom_ded_label: '機密戊' })] }), '2026-12', '12 月扣款只填名稱 → 視為有填，扣款不沿用', e1.slice(0, 2));
  same(mk({ input: [row('2026-11', 'E1', NOV), row('2026-12', 'E1', { custom_own: '2026-12|E1|AD' })] }), '2026-12', '12 月清掉過（custom_own）→ 都不沿用', []);
  same(mk({ input: [row('2026-11', 'E1', Object.assign({}, NOV, { custom_add_amt: 9999 }))], run: [runRow('2026-11', 'E1')], item: [item('2026-11', 'E1', 'custom_add', 1111), item('2026-11', 'E1', 'custom_ded', 222), item('2026-11', 'E1', 'custom_add', 77, { source: 'manual' })] }),
    '2026-12', '11 月已鎖定 → 用真正發的明細；鎖後改的 9999 與手動明細都不算', [e1[0], e1[2]]);
  same(mk({ master: [E('E1'), E('E1', { store: ST2 }), E('E2', { store: ST2 })], input: [row('2026-11', 'E1', NOV), row('2026-11', 'E2', NOV)] }), '2026-12', '跨店：同工號在乙店、列在別家店 → 都不帶過去', e1);
  same(mk({ master: [E('E1', { hire_date: '2026-12-10' })], input: [row('2026-11', 'E1', NOV)] }), '2026-12', '12 月才到職 → 不帶', []);
  { // 已鎖定的請求月：照鎖定當時記的
    const ot = JSON.stringify({ carry: { from: '2026-11', add: [['機密加給甲', 1111]], ded: [['機密制服丙', 222]], off: ['ded'] } });
    const m = mk({ input: [row('2026-11', 'E1', Object.assign({}, NOV, { custom_add_amt: 8 }))], run: [runRow('2026-12', 'E1', { ot_info: ot })] });
    const x = m.exp('w6', '2026-12');
    chk('12 月已鎖定 → 照鎖定當時記的（之後 11 月被改不影響；當時按過不沿用的那邊不出）', C(x), [[ST, 'E1', 'add', 1111]]);
    chk('  run.ot_info 的沿用名稱清空、金額留著', JSON.parse(x.tables.run[0].ot_info), { carry: { from: '2026-11', add: [['', 1111]], ded: [['', 222]], off: ['ded'] } });
    chk('  w5 也一樣清空', JSON.parse(m.exp('w5', '2026-12').tables.run[0].ot_info), { carry: { from: '2026-11', add: [['', 1111]], ded: [['', 222]], off: ['ded'] } });
    const bad = mk({ run: [runRow('2026-12', 'E1', { ot_info: '{"carry":{"add":[["機密壞掉' })] });
    chk('  ot_info 有沿用卻壞掉 → 空字串，不帶原文', [bad.exp('w5', '2026-12').tables.run[0].ot_info, bad.exp('w6', '2026-12').tables.run[0].ot_info], ['', '']);
  }
}

{ /* 已知限制（0007「已知限制」）：匯出的工時、已鎖定明細只往回讀 12 個月；從填的那個月起連續超過 12 個月都沒鎖定，匯出就看不到源頭。
     正式計薪讀整張表、不受影響。這裡把邊界釘住：剛好 12 個月還帶得到、第 13 個月帶不到（影子會報差異，不會靜靜當成對）。中間只要鎖定過一個月就沒有這件事。 */
  const HOL2 = ['2027-10', '2027-11', '2027-12'].map((ym) => ({ ym, red_days: 9, dates: '', note: '', store: '' }));
  const mk2 = (o) => { const m = mk(Object.assign({ now: '2028-01-05T10:00:00', input: [row('2026-11', 'E1', NOV)] }, o)); HOL2.forEach((h) => m.self.sh[m.names.holiday].values.push(m.self.sh[m.names.holiday].values[0].map((k) => (h[k] === undefined ? '' : h[k])))); return m; };
  const paid = (m, ym) => { const p = m.calc(ym).results.find((x) => x.emp_id === 'E1'); return p.earn.filter((i) => i.item_key === 'custom_add').map((i) => [ST, 'E1', 'add', i.amount]).concat(p.ded.filter((i) => i.item_key === 'custom_ded').map((i) => [ST, 'E1', 'ded', i.amount])); };
  const e1 = [[ST, 'E1', 'add', 1111], [ST, 'E1', 'add', 555], [ST, 'E1', 'ded', 222]], far = mk2({});
  chk('一整年都沒鎖定：隔 12 個月（2027-11）匯出＝計薪', [C(far.exp('w6', '2027-11')), paid(far, '2027-11')], [e1, e1]);
  chk('隔 13 個月（2027-12）：計薪照帶、匯出帶不到（已知限制）', [C(far.exp('w6', '2027-12')), paid(far, '2027-12')], [[], e1]);
  const lk = mk2({ run: [runRow('2027-10', 'E1')], item: [item('2027-10', 'E1', 'custom_add', 1111), item('2027-10', 'E1', 'custom_add', 555), item('2027-10', 'E1', 'custom_ded', 222)] });
  chk('中間有鎖定過（2027-10）→ 2027-12 匯出＝計薪', [C(lk.exp('w6', '2027-12')), paid(lk, '2027-12')], [e1, e1]);
}

console.log('══ 3) 不該出去的不出去、權限、唯讀 ══');
{
  const m = mk({ input: [row('2026-11', 'E1', NOV), row('2026-11', 'E2', { custom_add_label: '機密己', custom_add_amt: 4321, custom_own: '2026-11|E2|A' }), row('2026-12', 'E2', { custom_add_label: '機密庚', custom_add_amt: 8765 })] });
  m.post({ action: 'payroll_calc', ym: '2026-12', store: ST });   // 真的寫一份草稿（ot_info 有沿用名稱、明細有名稱）
  const wrote = m.self.sh[m.names.run].values.map((r) => r.join()).join();
  const b4 = m.snap(), x = m.exp('w6', '2026-12'), t = JSON.stringify(x);
  chk('前提：試算表裡的草稿真的有記沿用名稱', /機密加給甲/.test(wrote), true);
  chk('自訂項名稱、custom_own 都沒出現在 w6／w5 回應', [/機密/.test(t), /custom_own/.test(t), /機密|custom_own/.test(JSON.stringify(m.exp('w5', '2026-12')))], [false, false, false]);
  chk('上個月的工時列沒有自訂金額（4321 是 E2 11 月填的、12 月自己有填所以不沿用）', [/4321/.test(t), x.tables.input.filter((r) => r.ym !== '2026-12').some((r) => 'custom_add_amt' in r || 'custom_ded_amt' in r || 'custom_add_more' in r)], [false, false]);
  chk('唯讀：匯出前後試算表逐格相同', m.snap() === b4, true);
  const col = Object.keys(x.tables.custom_carry[0]);
  chk('custom_carry 只有五欄', col, ['ym', 'emp_id', 'store', 'side', 'amount']);
  chk('錯金鑰、門市範圍、不認得的版本 → 拒絕、沒有資料', [m.exp('w6', '2026-12', { admin_key: 'X' }), m.exp('w6', '2026-12', { scope: [ST] }).error, m.exp('w7', '2026-12').error], [{ ok: false, error: 'unauthorized' }, 'scope_forbidden', 'whitelist_version_mismatch']);
  const off = mk({ input: [row('2026-11', 'E1', NOV)] }); off.run("PAY_CARRY_FROM = '9999-12'");
  chk('沿用開關關掉（退回用）→ 空表', C(off.exp('w6', '2026-12')), []);
}

console.log((fail ? '❌ ' : '✅ ') + 'payroll-shadow-export-w6：' + pass + ' 過、' + fail + ' 失敗');
process.exitCode = fail ? 1 : 0;
