/* 離職同仁：離職當月（含）以前的月份，薪酬計算的出勤資料、獎金、跨店支援都要看得到；離職後的月份不列。
 * 規則跟後端計薪名冊同一條（payInRosterYm_＝前端 elecInRoster：在職，或已停用但離職日在該月或之後；離職日空白的停用者不列）。
 * 實際執行 payroll.html 的函式接真的後端；資料全部虛構。CC_REF=<git 版本> 可改用舊版跑（確認改版前會紅）。 */
'use strict';
const vm = require('vm');
const { E, J, ST, row, env, browser, fnSrc, line, HTML } = require('./helpers/custom-carry-page');

let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const eq = (got, want, m) => { const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + '\n   實際 ' + String(g).slice(0, 900) + '\n   應為 ' + String(w).slice(0, 900)); } };

/* E1 在職；L1 停用、12/29 離職；N1 停用、沒填離職日；L2 停用、12/29 離職、每個月都有存過的手填列 */
const MASTER = () => [E('E1', { name: '甲同仁' }), E('L1', { name: '乙同仁', active: 'false', leave_date: '2026-12-29' }),
  E('N1', { name: '丙同仁', active: 'false', leave_date: '' }), E('L2', { name: '丁同仁', active: 'false', leave_date: '2026-12-29' })];
const MONTHS = ['2026-10', '2026-11', '2026-12'];
const INPUT = () => MONTHS.map((ym) => row(ym, 'L2', { hours: 40, extra_ot: 2, hours_manual: ym === '2026-10' ? '' : '1' }));

/* 開一個薪資頁：載入該月後，照 loadMonth 的順序畫出勤資料（含跨店支援）與獎金下拉 */
async function open(ym, opt) {
  opt = opt || {};
  const s = env({ master: opt.master || MASTER(), input: opt.input || INPUT(), run: opt.run || [] });
  const p = browser(s, ym);
  const els = { attTbl: { innerHTML: '' }, supList: { innerHTML: '' }, bnWho: { innerHTML: '' } };
  Object.assign(p.els, els);
  Object.assign(p, { ANNUAL: {}, SUPA: null, SUP_OPEN: {}, renderSupWarn() {}, supCrossList: () => [], storeOptions: () => '', supDaysHtml: () => '' });
  vm.runInContext([HTML.slice(HTML.indexOf('const AF='), HTML.indexOf('];', HTML.indexOf('const AF=')) + 2).replace(/^const /, 'var '),
    line('const r2=v=>'), 'var esc=s=>String(s==null?"":s), jsa=v=>JSON.stringify(String(v));', line('const isFT='), line('const SUP_CLAIM_FROM=')]
    .concat(['elecLeaveYmd', 'elecInRoster', 'rosterYm', 'leftNote', 'attNoBlankLeft', 'attMark', 'attManTag', 'customCell', 'customAddCell', 'renderSup', 'renderAtt', 'bonusWhoOptions'].map((f) => fnSrc(f))).join('\n'), p);
  await p.loadMonth();
  p.show = () => { p.renderAtt(); p.bonusWhoOptions(); };
  p.att = () => MASTER().map((m) => m.emp_id).filter((id) => els.attTbl.innerHTML.includes(`openQuota("${id}")`));
  p.opts = (id) => [...els[id].innerHTML.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  p.html = (id) => els[id].innerHTML;
  p.server = () => J(s.__DATA.input).map((r) => { delete r.updated_at; return r; }).sort((a, b) => (a.ym + a.emp_id).localeCompare(b.ym + b.emp_id));
  p.sent = (act) => p.log.posts.filter((x) => x[0] === act).map((x) => x[1]);
  p.sheet = s;
  return p;
}

(async () => {
  console.log('── 1. 哪些月份列誰（出勤資料、跨店支援下拉、獎金下拉）');
  for (const [ym, want] of [['2026-11', ['E1', 'L1', 'L2']], ['2026-12', ['E1', 'L1', 'L2']], ['2027-01', ['E1']]]) {
    const p = await open(ym); p.show();
    eq(p.att(), want, ym + ' 出勤資料');
    eq([p.opts('supList'), p.opts('bnWho')], [want, want], ym + ' 跨店支援、獎金下拉同一條規則');
  }
  {
    const p = await open('2026-12'); p.show();
    eq([/乙同仁<\/b>[^\n]*?12\/29 離職/.test(p.html('attTbl')), /甲同仁<\/b> <span class="tag ft">正職<\/span><br>/.test(p.html('attTbl')), p.html('bnWho').includes('乙同仁（12/29 離職）'), p.html('supList').includes('乙同仁（12/29 離職）')],
      [true, true, true, true], '離職者名字旁有「12/29 離職」，在職者沒有');
  }

  console.log('── 2. 切月份途中：名單跟著「畫面上那份資料的月份」，不跟月份選單跑');
  {
    const p = await open('2026-12'); p.__ym = '2027-01'; p.show();
    eq([p.att(), p.opts('bnWho')], [['E1', 'L1', 'L2'], ['E1', 'L1', 'L2']], '資料還是 12 月（1 月還沒讀回來）＝照 12 月列');
    const q = await open('2027-01'); q.__ym = '2026-12'; q.show();
    eq([q.att(), q.opts('bnWho')], [['E1'], ['E1']], '資料還是 1 月＝照 1 月列');
  }

  console.log('── 3. 沒改任何格子就儲存：有沒有列出離職同仁，試算表結果一樣（不多寫空白列、不改既有列）');
  for (const ym of MONTHS) {
    // 對照組＝改版前的畫面：只畫在職的人（畫完把主檔放回完整名單，儲存時的主檔兩邊一樣）
    const hidden = await open(ym); const all = hidden.MASTER; hidden.MASTER = all.filter((m) => m.active === 'true'); hidden.show(); hidden.MASTER = all; await hidden.saveAtt();
    const shown = await open(ym); shown.show(); await shown.saveAtt();
    eq([shown.sent('payroll_input_set').length, shown.server().filter((r) => r.emp_id === 'L1').length], [1, 0], ym + ' 有送出儲存、沒替離職同仁多寫一列');
    eq(shown.server(), hidden.server(), ym + ' 試算表跟沒列出他們時逐欄相同');
    eq(shown.server().filter((r) => r.emp_id === 'L2' && r.ym === ym).map((r) => [r.hours, r.extra_ot]), [[40, 2]], ym + ' 離職同仁原本存的工時還在');
  }

  console.log('── 4. 只改在職者就重算：送出的內容不帶離職同仁的空格子');
  for (const ym of MONTHS) {
    const p = await open(ym); p.show(); p.edit('E1', { extra_ot: 1 }); await p.doCalc();
    const b = p.sent('payroll_calc')[0] || {};
    eq([Object.keys(b.inputs || {}).includes('E1'), Object.keys(b.inputs || {}).includes('L1'), Object.keys(b.att_edit || {}).includes('L1')], [true, false, false], ym + ' 重算');
  }

  console.log('── 5. 幫離職同仁填了東西：照常存');
  for (const ym of MONTHS) {
    const p = await open(ym); p.show(); p.edit('L1', { extra_ot: 2 }); await p.saveAtt();
    eq(p.server().filter((r) => r.emp_id === 'L1').map((r) => [r.ym, r.extra_ot]), [[ym, 2]], ym + ' 儲存');
  }

  {
    const p = await open('2026-12'); p.show(); p.edit('L1', { custom_add_label: '津貼', custom_add_amt: 100 }); await p.saveAtt();
    eq(p.server().filter((r) => r.emp_id === 'L1').map((r) => [r.ym, r.custom_add_label, r.custom_add_amt]), [['2026-12', '津貼', 100]], '2026-12 只填自訂加薪也存得進去');
  }

  console.log('── 6. 已鎖定月份：看得到、不能存');
  {
    const p = await open('2026-12'); p.STATUS = 'final'; p.show(); p.edit('L1', { extra_ot: 2 }); await p.saveAtt();
    eq([p.att().includes('L1'), p.sent('payroll_input_set').length, p.server().filter((r) => r.emp_id === 'L1').length], [true, 0, 0], '鎖定月份按儲存不送出');
  }

  console.log('── 7. 填了、存了、再改回 0，沒再儲存就重算／鎖定：不可以拿先前存的數字算');
  /* L1 改成計時（時薪 200），金額才看得出時數 */
  const PT = () => MASTER().map((m) => m.emp_id === 'L1' ? Object.assign(m, { is_full_time: 'false', base: 0, skill_allow: 0, night_allow: 0, attend_cap: 0, wage: 200 }) : m);
  const gross = (p) => J(p.sheet.__DATA.run).filter((r) => r.emp_id === 'L1').reduce((a, r) => a + Number(r.gross || 0), 0);
  for (const ym of MONTHS) {
    const p = await open(ym, { master: PT() }); p.show(); p.edit('L1', { hours: 20 }); await p.saveAtt();
    const before = gross(p);
    p.edit('L1', { hours: 0 }); await p.doCalc();
    eq([before > 0, gross(p)], [true, 0], ym + ' 20 小時 → 儲存 → 改 0 → 重算');
    await p.toggleLock();
    eq([J(p.sheet.__DATA.run).some((r) => r.ym === ym && r.status === 'final'), gross(p)], [true, 0], ym + ' 接著鎖定');
  }
  { // 後端其實寫進去了、回應沒回來（舊格式月份）
    const p = await open('2026-10', { master: PT() }); p.show(); p.edit('L1', { hours: 20 });
    const real = p.post; p.post = async (a, b) => { const r = await real(a, b); return a === 'payroll_input_set' ? { ok: false, error: 'timeout' } : r; };
    await p.saveAtt(); p.post = real;
    eq(p.server().filter((r) => r.emp_id === 'L1').map((r) => r.hours), [20], '（前提）後端已寫入 20 小時、畫面顯示儲存失敗');
    p.edit('L1', { hours: 0 }); await p.doCalc();
    eq(gross(p), 0, '2026-10 儲存回應遺失 → 改 0 → 重算');
  }
  for (const ym of MONTHS) { // 支援列：加上、儲存、移除、重算
    const p = await open(ym, { master: PT() }); p.show(); await p.doCalc(); const none = gross(p);
    p.edit('L1', { support: [{ code: 'SSLHQ', store: '乙店', hours: 10, rate: 200, amount: '' }] }); await p.saveAtt();
    const withSup = gross(p);
    p.ATT.L1.support = []; p.ATT_DIRTY = true; await p.doCalc();
    eq([withSup > none, gross(p)], [true, none], ym + ' 支援 10 小時 → 儲存 → 移除 → 重算');
  }
  { // 儲存明確失敗（後端沒寫）：沒填過東西的離職同仁仍不送
    const p = await open('2026-10'); p.show(); p.edit('E1', { extra_ot: 1 }); p.__fail = { payroll_input_set: { ok: false, error: 'busy' } }; await p.saveAtt();
    await p.doCalc();
    eq(Object.keys((p.sent('payroll_calc')[0] || {}).inputs || {}).includes('L1'), false, '儲存失敗後重算，沒碰過的離職同仁照舊不送');
  }

  console.log('── 8. 只有一筆手填支援的離職同仁：加上、儲存沒成功、再移除');
  const sup = (h) => ({ support: [{ code: 'SSLHQ', store: '乙店', hours: h, rate: 200, amount: '' }] });
  const saved = (p, ym) => p.server().filter((r) => r.emp_id === 'L1' && r.ym === ym).map((r) => JSON.parse(r.support || '[]').reduce((a, x) => a + Number(x.hours || 0), 0));
  const remove = (p) => { p.ATT.L1.support = []; p.ATT_DIRTY = true; };
  for (const ym of ['2026-10', '2026-12']) {
    { // 後端寫進去了、回應沒回來
      const p = await open(ym, { master: PT() }); p.show(); await p.doCalc(); const none = gross(p);
      p.edit('L1', sup(10)); const real = p.post; p.post = async (a, b) => { const r = await real(a, b); return a === 'payroll_input_set' ? { ok: false, error: 'timeout' } : r; };
      await p.saveAtt(); p.post = real;
      eq(saved(p, ym), [10], ym + '（前提）後端已寫入 10 小時支援');
      remove(p); await p.doCalc();
      eq(gross(p), none, ym + ' 回應遺失 → 移除支援 → 重算：不含那筆支援');
      await p.toggleLock();
      eq([J(p.sheet.__DATA.run).some((r) => r.ym === ym && r.status === 'final'), gross(p)], [true, none], ym + ' 接著鎖定');
    }
    { // 後端拒絕、沒寫入：改時數再存、再移除
      const p = await open(ym, { master: PT() }); p.show(); await p.doCalc(); const none = gross(p);
      p.edit('L1', sup(10)); p.__fail = { payroll_input_set: { ok: false, error: 'busy' } }; await p.saveAtt(); p.__fail = null;
      eq(saved(p, ym), [], ym + '（前提）儲存被拒絕、後端沒寫入');
      p.edit('L1', sup(4)); await p.saveAtt();
      eq([saved(p, ym), gross(p) - none], [[4], 800], ym + ' 拒絕後改 4 小時再存');
      remove(p); await p.doCalc();
      eq(gross(p), none, ym + ' 再移除、重算');
    }
    { // 後端拒絕後直接移除：重算、儲存都沒有那筆支援
      const p = await open(ym, { master: PT() }); p.show(); await p.doCalc(); const none = gross(p);
      p.edit('L1', sup(10)); p.__fail = { payroll_input_set: { ok: false, error: 'busy' } }; await p.saveAtt(); p.__fail = null;
      remove(p); await p.doCalc(); const calc = gross(p); await p.saveAtt();
      eq([calc, gross(p), saved(p, ym).reduce((a, h) => a + h, 0)], [none, none, 0], ym + ' 拒絕後直接移除 → 重算、儲存');
    }
  }

  finished = true;
  console.log(`\n${fail ? '❌ 有失敗' : '✅ 全部通過'}（${pass}/${pass + fail}）`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error(e); finished = true; process.exitCode = 1; });
