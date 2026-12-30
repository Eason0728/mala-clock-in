/**
 * 自訂加扣沿用 × 主線 PAY-1（特休折算提醒 annual_check）併在一起之後的交界（2026-12-29 併主線時補）。資料全部虛構。
 *   ① 舊草稿（沒有存 annual_check）開頁補提醒 → 鎖定時後端把提醒補存進 ot_info → 結果版本跟鎖之前不同。
 *      鎖完不重讀的畫面要換成鎖定回應帶的 run_ver，不然第一次匯出、列印會被誤擋。
 *   ② 沿用清單跟畫面不同（carry_confirm）要再按一次確定時，特休折算的確認框不重問。
 *   ③ 草稿列的 ot_info 同時有 annual_check 與 carry：名稱不寫進 ot_info、管理端讀得回兩樣、同仁端不帶提醒。
 *   ④ 確認後自動再鎖的那一次在前端檢查被擋回 →「已經確認過」的記號不能留下來，下一次按鎖定照樣問特休折算。
 * 用法：node tests/custom-carry-r7.test.js
 */
'use strict';
const vm = require('vm'), crypto = require('crypto');
const { ST, J, E, row, ADD, env, browser, fnSrc } = require('./helpers/custom-carry-page');
let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const S = JSON.stringify;
const eq = (got, want, m) => { if (S(got) === S(want)) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(S(got)).slice(0, 900) + '\n   應為 ' + String(S(want)).slice(0, 900)); } };

function world() {
  // E1：2025-11-15 到職、2026-12-31 離職；11 月已鎖定、有一筆沒有年度標記的特休折算（→ 12 月出人工確認提醒），同月自訂加薪 1,000（→ 12 月沿用）
  const s = env({ master: [E('E1', { hire_date: '2025-11-15', leave_date: '2026-12-31' }), E('E2')], input: [row('2026-11', 'E1', ADD)],
    run: [{ ym: '2026-11', emp_id: 'E1', name: '代號E1', store: ST, status: 'final', ratio: 1, net: 1 }],
    item: [{ ym: '2026-11', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'annual_payout', item_label: '特休未休折算', qty: 80, rate: 162.5, amount: 13000, source: 'auto', memo: '' },
      { ym: '2026-11', emp_id: 'E1', store: ST, item_type: 'earning', item_key: 'custom_add', item_label: '津貼', qty: '', rate: '', amount: 1000, source: 'auto', memo: '' }] });
  s.Utilities = s.Utilities || {};
  s.Utilities.DigestAlgorithm = { SHA_256: 'SHA_256' }; s.Utilities.Charset = { UTF_8: 'UTF_8' };
  s.Utilities.computeDigest = (alg, str) => Array.from(crypto.createHash('sha256').update(String(str), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b));
  return s;
}
const runRow = (s) => s.__DATA.run.find((r) => r.ym === '2026-12' && r.emp_id === 'E1');
const ot = (s) => JSON.parse(runRow(s).ot_info || '{}');
/** 存一份草稿，再把 ot_info.annual_check 拿掉＝併主線前算的舊草稿 */
function oldDraft(s) {
  s.post('payroll_calc', { ym: '2026-12' });
  const o = ot(s); delete o.annual_check; runRow(s).ot_info = JSON.stringify(o);
  vm.runInContext("payInvalidate('run');", s);
}
async function page(s) {
  const p = browser(s, '2026-12'), asked = [];
  p.confirm = (t) => { asked.push(String(t)); return true; };
  vm.runInContext(['annualWarnRows', 'annualLockMsg', 'lockNoReload', 'lockPageSig'].map((n) => fnSrc(n)).join('\n'), p);
  Object.assign(p, { RUN_FP: null, LOAD_SEQ: 0, ASOF: null, BONUS: [], QUOTA: null, QUOTA_KEY: '', DIR_WARN: [], COST_SNAP: null, closeQuota() {}, renderBonus() {} });
  await p.loadMonth();
  return { p, asked };
}

(async () => {
  console.log('── ③ 同一列有 annual_check 與 carry ──');
  {
    const s = world(); s.post('payroll_calc', { ym: '2026-12' });
    const o = ot(s), r = s.post('payroll_month', { ym: '2026-12', att_fmt: 2 }).run.results.find((x) => x.emp_id === 'E1');
    eq([/特休折算/.test(o.annual_check || ''), o.carry.add, /津貼/.test(runRow(s).ot_info)], [true, [['', 1000]], false], '③ 草稿列 ot_info 有提醒、有沿用金額、沒有沿用名稱');
    eq([/特休折算/.test(r.annual_check || ''), r.ot_info.carry.add, 'annual_check' in r.ot_info], [true, [['津貼', 1000]], false], '③ 管理端開頁：提醒在每人最上層、沿用名稱補得回來');
    const my = J(s.call('payRunItemsToResult', runRow(s), []));
    eq(['annual_check' in my, !!(my.ot_info && 'annual_check' in my.ot_info)], [false, false], '③ 同仁端（不帶 forAdmin）沒有提醒');
  }
  console.log('── ① 鎖定時補存提醒後的結果版本 ──');
  {
    const s = world(); oldDraft(s);
    const { p } = await page(s);
    const before = p.RESULTS.ver;
    eq([/特休折算/.test((p.RESULTS.find((x) => x.emp_id === 'E1') || {}).annual_check || ''), 'annual_check' in ot(s), !!before], [true, false, true], '① 前提：舊草稿沒存提醒、開頁補得出來、畫面有版本');
    let res = null; const post0 = p.post; p.post = async (a, b) => { const r = await post0(a, b); if (a === 'payroll_finalize') res = r; return r; };
    await p.toggleLock();
    const st = s.post('payroll_status', { ym: '2026-12' });
    eq([res && res.ok, /特休折算/.test(ot(s).annual_check || ''), st.run_ver !== before], [true, true, true], '① 前提：鎖定成功、提醒補存進草稿列、版本因此改變');
    eq(res && res.run_ver, st.run_ver, '① 鎖定回應帶鎖進去那份的版本');
    // 鎖完不重讀：畫面沿用同一份 RESULTS，版本要換成回應帶的
    const s2 = world(); oldDraft(s2);
    const { p: q } = await page(s2);
    const m = s2.post('payroll_month', { ym: '2026-12', att_fmt: 2 });
    q.setResults(m.run.results, ST); q.RESULTS.ver = m.run_ver;
    const key = ST + '|2026-12';
    q.RUN_FP = { key, fp: 'same', res: q.RESULTS, json: JSON.stringify(q.RESULTS), page: q.lockPageSig() };
    const went = q.lockNoReload({ ok: true, status: 'final', run_fp: 'same', cost_snap: {}, run_ver: 'r1-new' }, key, 0, true);
    eq([went, q.RESULTS.ver], [true, 'r1-new'], '① 鎖完不重讀：畫面版本換成鎖定回應的 run_ver');
  }
  console.log('── ② 特休折算確認框只問一次 ──');
  {
    const s = world(); const { p, asked } = await page(s); await p.doCalc();
    p.CARRY = null;   // 畫面沒有沿用清單 → 後端回 carry_confirm，確認後再送一次
    await p.toggleLock();
    eq([asked.filter((t) => /特休折算/.test(t)).length, s.__DATA.run.some((r) => r.ym === '2026-12' && r.status === 'final'), asked.length], [1, true, 2], '② 特休確認 1 次＋沿用清單 1 次，最後鎖定成功');
  }
  console.log('── ④ 再鎖那一次被前端擋回，下一次照樣問特休折算 ──');
  /* first＝第一次送出鎖定後要人確認的原因；block／unblock＝在那個確認框按確定的同時，讓再鎖那一次被某一關擋回 */
  const blocked = async (first, block, unblock) => {
    const s = world(); const { p, asked } = await page(s); await p.doCalc();
    const sent = [], post0 = p.post;
    p.post = async (a, b) => {
      if (a !== 'payroll_finalize') return post0(a, b);
      sent.push(J(b));
      if (first === 'health_changed' && sent.length === 1) return { ok: false, error: 'health_changed', sig: 'H1', message: '健保變動' };
      return post0(a, b);
    };
    if (first === 'carry_confirm') p.CARRY = null;
    const trigger = first === 'carry_confirm' ? /沿用/ : /健保變動/;
    let armed = true;
    p.confirm = (t) => { asked.push(String(t)); if (armed && !/特休折算/.test(t) && trigger.test(t)) { armed = false; block(p); } return true; };
    if (first === 'health_changed') p.CARRY = Object.assign({}, p.CARRY, { list: [] });   // 不跳沿用清單，只走健保那一路
    await p.toggleLock();
    const before = [sent.length, asked.filter((t) => /特休折算/.test(t)).length, armed];
    unblock(p); asked.length = 0;
    await p.toggleLock();
    return [before, asked.filter((t) => /特休折算/.test(t)).length];
  };
  const CASES = [
    ['沿用清單', 'carry_confirm', '沿用值過期', (p) => { p.CARRY_STALE = true; }, (p) => { p.CARRY_STALE = false; }],
    ['沿用清單', 'carry_confirm', '月資料正在讀', (p) => { p.LOAD_INFLIGHT = { key: 'x' }; }, (p) => { p.LOAD_INFLIGHT = null; }],
    ['健保變動', 'health_changed', '存過還沒重算', (p) => { p.CALC_STALE = true; }, (p) => { p.CALC_STALE = false; }],
  ];
  for (const [name, first, why, block, unblock] of CASES) {
    eq(await blocked(first, block, unblock), [[1, 1, false], 1], '④ ' + name + '確認後再鎖被擋（' + why + '）→ 下一次鎖定仍問特休折算');
  }
  finished = true;
  console.log('\n通過 ' + pass + '、失敗 ' + fail);
  if (fail) process.exit(1);
})().catch((e) => { console.error(e); process.exit(2); });
