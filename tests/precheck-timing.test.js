/* 核定前檢查（mgr_approve_check）補計時（2026-12-14，六張犁 12/11 第 2 位同仁每次 8.5–16 秒、已計時的讀表只佔 0.3–1 秒）。
 * 這一包只加計時、不改任何判定。本檔證明三件事：
 *   一、同一份假資料，改之前（基準）與改之後的每人結果（ok／error／message／approved_hours／status_text／probs…）逐位元組相同；
 *   二、新的計時段有出現，而且記在對的那位同仁（parts 的 key@N，N＝第幾位），沒在檢查時（真送出核定、別的流程）不記、不丟錯；
 *   三、計時本身不拖慢（假資料 40 人，改之後不超過基準 2 倍加 300 毫秒）。
 * 做法：同一支場景腳本跑兩次，一次用本分支的 apps-script、一次用基準（預設 origin/main）解出來的 apps-script（環境變數 GS_ROOT 換根目錄）。
 *   PRECHK_BASE 可指定基準 commit。名字一律假名、試算表 ID 全是假的。 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');

if (process.env.PRECHK_SCEN) {   // ── 場景腳本：印一行 JSON ──
  const { make, T, R } = require('./helpers/gs-sandbox');
  const N = Number(process.env.PRECHK_N) || 3;
  const D = '2026-12-05', IDX = 6;
  const roster = [], peerRoster = [], ev = [], names = [];
  for (let i = 1; i <= N; i++) {
    const id = 'E' + ('0' + i).slice(-2), nm = '測試' + i;
    roster.push({ emp_id: id, name: nm, key: 'K' + i, device_id: 'D' + i, active: 'TRUE', line_user_id: 'U' + i });
    peerRoster.push({ emp_id: 'P' + i, name: nm, key: 'PK' + i, device_id: 'PD' + i, active: 'TRUE' });
    ev.push([D + 'T10:00:00', id, 'in']); names.push(id);
  }
  const LAT2 = Number(process.env.PRECHK_PAYLAT) || 0;   // 問薪酬端一次花幾毫秒（正式機量到 12–18 秒）
  let mref = null;
  const m = make({ now: T('2026-12-06T12:00:00'), props: { REST_CAP_ON: '1', CAP8_REST_ON: '1', REQ_BIND_FROM: 'off', LEAVE_ALLOW_CACHE: process.env.PRECHK_NOCACHE ? 'off' : undefined },
    config: { PAYROLL_API: 'https://pay.invalid/exec' },
    fetch: (url) => { if (mref) mref.setNow(mref.sb.__now + LAT2); return { ok: true, types: [{ name: '補休' }] }; },
    self: { roster, events: ev }, peers: { PEER1: { roster: peerRoster, events: [], approved: [] } } });
  mref = m;
  m.run(R('apps-script/Cap10.gs'));      // 休假日 8 小時檢查（Cap10 預設沒載入沙盒）
  m.sb.REST_PEERS_ = (m.sb.REST_PEERS_ || []).filter((p) => p.ss !== 'SELF').concat([{ code: 'gf', ss: 'SELF' }]);
  const cells = []; for (let i = 0; i < 28; i++) cells.push(i === IDX ? { t: 'H' } : { t: '' });
  const sp = m.self.insertSheet('sched_pub'); sp.appendRow(['store', 'period', 'seq', 'data', 'last_op', 'updated_at']);
  sp.appendRow(['', 'T02', 1, JSON.stringify({ start: '2026-11-29', shifts: [{ id: 'N', name: 'N', start: '08:00', end: '17:00', break_min: 0 }], rows: roster.map((r) => ({ emp_id: r.emp_id, name: r.name, cells })) }), 'op', '2026-11-28T02:00:00.000Z']);
  const rq = m.self.insertSheet('requests'); rq.appendRow(['id', 'created_at', 'emp_id', 'name', 'kind', 'date', 'leave_type', 'start', 'end', 'hours', 'miss_type', 'reason', 'attach_id', 'status', 'decided_at']);
  const v = m.self.sh.events.values; if (v[0].indexOf('source') < 0) v[0].push('source');
  names.forEach((id) => { const row = [D + 'T18:00:00+08:00', id, 'out', '', '', '', '', 'system', '', 'ok', '']; while (row.length < v[0].length - 1) row.push(''); row[v[0].indexOf('source')] = 'system_cap'; v.push(row); });
  const LAT = Number(process.env.PRECHK_LAT) || 0;      // 每次打開別家試算表沙盒時鐘快轉幾毫秒（模擬正式機開別家店很慢）
  const ob = m.sb.SpreadsheetApp.openById; let opens = 0;
  m.sb.SpreadsheetApp.openById = (id) => { if (id === 'PEER1') { opens++; m.setNow(m.sb.__now + LAT); /* 沙盒時鐘是假的：用快轉模擬等待 */ } return ob(id); };
  const items = names.map((id) => ({ emp_id: id, periods: [{ start: '10:00', end: process.env.PRECHK_END || '18:00' }], sched_day: 'H' }));
  if (process.env.PRECHK_LEAVE) items.forEach((it) => { it.leaves = [{ type: '補休', hours: 0 }]; });      // 白名單外的假別：要問薪酬端
  const t0 = Date.now();
  const out = JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify({ action: 'mgr_approve_check', mgr_key: 'AK', acting_name: '店長甲（DZY001）', date: D, items }) } }).text);
  const wall = Date.now() - t0;
  const timing = out.timing || {}; delete out.timing;
  // 沒在檢查時（單筆 dry_run、真送出）：不丟錯、不留計時狀態
  const single = JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify({ action: 'mgr_approve', mgr_key: 'AK', acting_name: '店長甲（DZY001）', date: D, emp_id: 'E01', periods: [{ start: '10:00', end: '18:00' }], sched_day: 'H', dry_run: true }) } }).text);
  console.log('SCEN' + JSON.stringify({ out, single, timing, wall, opens, after: { CHECK_T_: m.sb.CHECK_T_, CHECK_EMP_: m.sb.CHECK_EMP_ } }));
  process.exit(0);
}

const { check: check0, done } = require('./helpers/gs-sandbox');
const check = (id, label, a, b) => { if (b === null) return; check0(id, label, a, b); };      // b 是 null＝基準取不到、略過
const ROOT = path.join(__dirname, '..');
const BASE = process.env.PRECHK_BASE || 'origin/main';
// 2026-12-15：「基準沒有計時段」只有在計時還沒進主線的那個 commit 才成立。PR 343 把計時併進 origin/main 之後，預設基準（origin/main）本身就有計時，
// P05／P07／P16 的「改之前沒有」會永遠不符。所以這三項改對固定的「計時之前」commit（PR 339 合併點），不跟著主線移動；
// 其餘「結果跟基準相同」「不拖慢」仍對 BASE（預設 origin/main），繼續擋之後的判定被改掉。PRECHK_PRE 可指定別的「計時之前」commit。
const PRE = process.env.PRECHK_PRE || '0b6a68e';
const extract = (ref) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prechk-base-'));
  try { execFileSync('sh', ['-c', 'set -e; git -C "$1" archive "$2" apps-script | tar -x -C "$3"', 'sh', ROOT, ref, dir], { stdio: 'pipe' }); if (!fs.existsSync(path.join(dir, 'apps-script', 'Code.gs'))) throw new Error('no base'); } catch (e) { console.log('（基準 ' + ref + ' 取不到，略過跟它對照的項目）'); return null; }
  return dir;       // CI 淺層複製拿不到基準 commit 時回 null：略過「跟基準相同」的對照，其餘（計時有沒有記、記給誰）照跑
};
const baseDir = extract(BASE), preDir = extract(PRE);
const haveBase = !!baseDir, havePre = !!preDir;
const run = (root, env) => {
  const o = execFileSync('node', [__filename], { encoding: 'utf8', env: Object.assign({}, process.env, { PRECHK_SCEN: '1', GS_ROOT: root }, env || {}) });
  return JSON.parse(o.split('\n').filter((l) => l.startsWith('SCEN'))[0].slice(4));
};
const strip = (r) => JSON.stringify({ out: r.out, single: r.single });
const nb = haveBase ? run(baseDir) : null, nn = run(ROOT), np = havePre ? run(preDir) : null;
check('P01', '3 人：改之後每人結果跟基準逐位元組相同（含 probs、message）', strip(nn), nb && strip(nb));
check('P02', '場景有效：每人都走到休假日 8 小時檢查且過（ok）', nn.out.results.map((x) => x.ok), [true, true, true]);
const bad = { PRECHK_END: '18:30' };
const bb = haveBase ? run(baseDir, bad) : null, bn = run(ROOT, bad);
check('P03', '核定超過系統卡（被擋）：每人被擋的結果跟基準相同', strip(bn), bb && strip(bb));
check('P04', '被擋的場景有效：每人 cap8_over', bn.out.results.map((x) => x.error), ['cap8_over', 'cap8_over', 'cap8_over']);
const P = nn.timing.parts;
check('P05', '計時之前（PRECHK_PRE）沒有新計時段；改之後有 cap8、cap8_ev、pre_bind、bind_total（cap8_sched 只在那天沒有系統卡時才有，這個場景不走）', [np ? Object.keys(np.timing.parts).some((k) => /^(cap8|pre_bind|bind_total|rest_peer)/.test(k)) : false, ['cap8', 'cap8_ev', 'pre_bind', 'bind_total'].every((k) => k in P)], [false, true]);
check('P06', '每位同仁各有自己的 key@N（N＝第幾位，從 1 數）', [1, 2, 3].map((i) => ['cap8@' + i, 'bind_total@' + i].every((k) => k in P)), [true, true, true]);
check('P07', '新計時段不重複算進舊的 key（舊 key 集合是新的子集、沒有被改名）', np ? Object.keys(np.timing.parts).filter((k) => !(k in P) && k !== 'peer_given') : [], []);
// 模擬開別家店很慢（每次 40 毫秒）：慢要記在 cap8_peers，而且是每位同仁各開一次（不共用）
const slow = run(ROOT, { PRECHK_LAT: '40', PRECHK_N: '3' });
const SP = slow.timing.parts;
check('P08', '開別家店慢：cap8_peers 記到、每人各一次（cap8_peers_n＝3）、每人開一次別家表、總時間 ≥ 3×40', [SP.cap8_peers_n, SP.cap8_peers >= 120, slow.opens >= 3], [3, true, true]);
check('P09', '慢的時間歸到對的人：cap8_peers@1／@2／@3 都有、每人 ≥ 40 毫秒', [1, 2, 3].map((i) => (SP['cap8_peers@' + i] || 0) >= 40), [true, true, true]);
check('P10', '計時總和不會超過每人實際花的時間（cap8 ≤ 每人毫秒加總）', SP.cap8 <= slow.timing.per_emp_ms.reduce((a, b) => a + b, 0), true);
check('P11', '單筆 dry_run（沒有在檢查）：不丟錯、不留計時狀態', [nn.single.ok, nn.after.CHECK_T_, nn.after.CHECK_EMP_], [true, null, null]);
// 12/14 實測原因：白名單外假別（補休）每次問薪酬端 12–18 秒，沒計時。模擬每次 15 秒、關掉 10 分鐘暫存＝每人各問一次
const lv0 = { PRECHK_LEAVE: '1', PRECHK_PAYLAT: '15000', PRECHK_NOCACHE: '1' };
const lb = haveBase ? run(baseDir, lv0) : null, ln = run(ROOT, lv0), lp = havePre ? run(preDir, lv0) : null;
check('P14', '帶補休、問薪酬端 15 秒：改之後每人結果跟基準相同', strip(ln), lb && strip(lb));
const LP = ln.timing.parts;
check('P15', '問薪酬端的時間有記：leave_allow＝3×15000、問了 3 次、每位同仁各 15000', [LP.leave_allow, LP.leave_allow_n, [1, 2, 3].map((i) => LP['leave_allow@' + i])], [45000, 3, [15000, 15000, 15000]]);
check('P16', '計時之前（PRECHK_PRE）看不出這段（沒有 leave_allow）、但每人毫秒確實各 ≥ 15 秒：證明改之前這段沒進計時', [lp ? Object.keys(lp.timing.parts).some((k) => /^leave_allow/.test(k)) : false, lp ? lp.timing.per_emp_ms.every((x) => x >= 15000) : true], [false, true]);
// 暫存開著（預設）：第 1 位問、第 2、3 位吃暫存
const lc = run(ROOT, { PRECHK_LEAVE: '1', PRECHK_PAYLAT: '15000' });
check('P17', '暫存開著：只問 1 次（15000），其餘 2 位算 leave_allow_hit', [lc.timing.parts.leave_allow, lc.timing.parts.leave_allow_n, lc.timing.parts.leave_allow_hit], [15000, 1, 2]);
check('P18', '暫存開著跟關掉結果相同（暫存不改判定）', strip(lc), strip(ln));
// 效能：40 人，改之後不超過基準 2 倍加 300 毫秒
const b40 = haveBase ? run(baseDir, { PRECHK_N: '40' }) : null, n40 = run(ROOT, { PRECHK_N: '40' });
check('P12', '40 人：結果相同', strip(n40), b40 && strip(b40));
check('P13', '40 人：改之後花的時間不超過基準 2 倍加 300 毫秒（實測 基準 ' + (b40 && b40.wall) + ' 毫秒／改後 ' + n40.wall + ' 毫秒）', b40 ? n40.wall <= b40.wall * 2 + 300 : true, true);
[baseDir, preDir].forEach((d) => { if (d) fs.rmSync(d, { recursive: true, force: true }); });
done();
