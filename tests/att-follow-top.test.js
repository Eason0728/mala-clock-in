/* 出勤紀錄表的門市與月份跟著頁面最上方（payroll.html，2026-12-04）——不開瀏覽器，抓真檔的函式原文丟進 vm 實跑。
 * 原本「出勤紀錄匯出」自己有一組門市（#axStore）與月份（#axYm），跟最上方的 STORE／ym() 不連動，主管容易選錯；
 * 現在拿掉，只剩「同仁」。驗：
 *   一、畫面：兩個選單不見、說明文字改了、整份檔沒有任何地方還讀 axStore／axYm
 *   二、載入：用 STORE／ym() 打 payroll_attendance_export；等 BOOT_P；已鎖定月份照樣打
 *   三、最上方換門市／月份：在出勤分頁→舊表立刻清掉、載入新的；快速連切以最後一次為準；不在出勤分頁→不打 API、切回來才載入
 *   四、同仁選單：新單位沒有原本那位→回到「全部」；同單位換月份留著
 *   五、使用者在「未存變更」確認按取消→出勤表不動（真的 switchStore、真的 ym 監聽器）
 *   六、沒有打卡系統的單位→提示、不打 API、匯出不會匯出舊資料
 * 改回舊寫法（下方選單）這支會紅。用法：node tests/att-follow-top.test.js（PAY_HTML_ROOT＝拿別的版本的 payroll.html 對照） */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = fs.readFileSync(path.join(process.env.PAY_HTML_ROOT || path.join(__dirname, '..'), 'payroll.html'), 'utf8');
let pass = 0, fail = 0, finished = false;
process.on('exit', () => { if (!finished) { console.error('✗ 測試沒有跑到最後'); process.exitCode = 3; } });
const ok = (c, n, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra))); };
function fnSrc(name) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(H);
  if (!m) return '';
  let d = 0, j = H.indexOf('{', m.index);
  for (; j < H.length; j++) { if (H[j] === '{') d++; else if (H[j] === '}' && --d === 0) break; }
  return H.slice(m.index, j + 1);
}
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

/* ═════ 一、畫面與原始碼 ═════ */
console.log('══ 一、畫面 ══');
const panel = (H.match(/<section class="panel" id="p-attexp">[\s\S]*?<\/section>/) || [''])[0];
ok(panel.length > 100, '找得到出勤紀錄表分頁');
ok(!/id="axStore"/.test(H) && !/id="axYm"/.test(H), '下方的門市、月份選單已拿掉');
ok(!/axStore|axYm/.test(H), '整份 payroll.html 沒有任何地方還讀 axStore／axYm（Excel 檔名、PDF、附件證明都走 d.store_name／d.ym）');
ok(/id="axWho"/.test(panel) && /重新載入/.test(panel) && /id="axXlsx"/.test(panel) && /id="axPdf"/.test(panel), '同仁選單、重新載入、匯出 Excel、匯出 PDF 都還在');
ok(/門市與月份跟著頁面最上方/.test(panel) && !/選門市與月份，再選一位同仁/.test(panel), '說明文字改成「門市與月份跟著頁面最上方」');
ok(/onchange="renderAttExp\(\)"/.test(panel), '換同仁只重畫，不打 API');

/* ═════ 假環境 ═════ */
function makeEnv(o) {
  o = o || {};
  const log = [];            // {a, store, ym}
  const holds = [];          // 手動放行的回應
  const el = (v) => ({ value: v || '', innerHTML: '', textContent: '', style: {}, disabled: false });
  const els = { axBody: el(), axStat: el(), axWho: el(), axXlsx: el(), axPdf: el() };
  els.axWho.innerHTML = '<option value="">全部</option>';
  const toasts = [];
  const ctx = {
    STORE: o.store || 'A', STORE_LIST: o.stores || [
      { code: 'A', name: '甲店', clock_ss_id: 'ssA' }, { code: 'B', name: '乙店', clock_ss_id: 'ssB' }, { code: 'C', name: '丙店（無打卡）', clock_ss_id: '' }],
    MASTER: null, MASTER_ST: '', STATUS: o.status || 'draft', MONTH: o.ym || '2026-11',
    ym: () => ctx.MONTH,
    esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    toast: (t, bad) => toasts.push({ t, bad }),
    $: (id) => { if (!els[id]) throw new Error('讀了不存在的元素 ' + id); return els[id]; },
    BOOT_P: o.bootP || Promise.resolve(),
    attLeftMark: () => '', renderAttExpHook: null,
    document: { querySelector: (q) => (q === '#nav button.on' ? { dataset: { p: ctx.TAB } } : null) },
    TAB: o.tab || 'attexp',
    post: (a, b) => {
      log.push({ a, store: b.store, ym: b.ym });
      if (a === 'payroll_master_get') return Promise.resolve({ ok: true, master: [] });
      const rsp = { ok: true, store: b.store, store_name: 'N-' + b.store, ym: b.ym, generated_at: '2026-12-04T10:00:00+08:00',
        employees: (o.emps || { A: ['a1', 'a2'], B: ['b1'], C: [] })[b.store].map((id) => ({ emp_id: id, name: 'n-' + id, active: true, days: [], totals: {} })) };
      if (o.hold) return new Promise((res) => holds.push({ b, res: () => res(rsp) }));
      return Promise.resolve(rsp);
    },
  };
  vm.createContext(ctx);
  vm.runInContext("let ATTX={key:'',data:null,master:null,prefix:''};\n" +
    ['attHasClock', 'attStoreName', 'attReset', 'attFollowTop', 'loadAttExp', 'attSelected', 'attEnsure'].map(fnSrc).join('\n') +
    '\nfunction renderAttExp(){ const d=ATTX.data; if(!d) return; const l=attSelected(); $("axStat").textContent=d.store_name+"　"+d.ym+"　"+l.length; $("axBody").innerHTML=l.map(e=>e.emp_id).join(","); }',
    ctx);
  const sel = (v) => { els.axWho.value = v; };
  return { ctx, log, holds, els, toasts, sel, run: (s) => vm.runInContext(s, ctx), calls: (a) => log.filter((x) => x.a === (a || 'payroll_attendance_export')) };
}

/* ═════ 二、載入 ═════ */
(async () => {
  console.log('══ 二、載入跟著最上方 ══');
  {
    const e = makeEnv({ store: 'B', ym: '2026-10' });
    await e.ctx.loadAttExp(); await settle();
    const c = e.calls();
    ok(c.length === 1 && c[0].store === 'B' && c[0].ym === '2026-10', '用最上方的門市與月份打出勤 API（B、2026-10）', c);
    ok(e.els.axBody.innerHTML === 'b1', '畫面是乙店的表', e.els.axBody.innerHTML);
    await e.ctx.loadAttExp(); await settle();
    ok(e.calls().length === 1, '同一個店月再進分頁不重打（快取）');
  }
  {
    let rel; const bootP = new Promise((r) => { rel = r; });
    const e = makeEnv({ bootP });
    e.ctx.loadAttExp(); await settle();
    ok(e.log.length === 0, '開頁直接停在出勤紀錄表：BOOT_P 沒完成前不打任何 API（載入順序照舊）', e.log);
    rel(); await settle();
    ok(e.calls().length === 1 && e.calls('payroll_master_get').length === 1, 'BOOT_P 完成後才打：出勤＋主檔各一次（沒有多的呼叫）', e.log);
  }
  {
    const e = makeEnv({ status: 'final' });
    await e.ctx.loadAttExp(); await settle();
    ok(e.calls().length === 1 && e.els.axBody.innerHTML === 'a1,a2', '已鎖定月份照樣可以看', e.els.axBody.innerHTML);
    e.ctx.exportsGuard = null;
    const list = await e.ctx.attEnsure();
    ok(Array.isArray(list) && list.length === 2, '已鎖定月份照樣可以匯出（attEnsure 有資料）');
  }
  {
    // 主檔已經是這一家（MASTER_ST）就不多讀
    const e = makeEnv({}); e.ctx.MASTER_ST = 'A'; e.ctx.MASTER = [];
    await e.ctx.loadAttExp(); await settle();
    ok(e.calls('payroll_master_get').length === 0, '畫面上已載入的主檔就是這一家：不多讀主檔（沒增加呼叫）');
  }

  /* ═════ 三、最上方換門市／月份 ═════ */
  console.log('══ 三、換門市／月份 ══');
  {
    const e = makeEnv({}); await e.ctx.loadAttExp(); await settle();
    e.ctx.STORE = 'B'; e.ctx.attFollowTop();
    ok(e.els.axBody.innerHTML === '' && e.run('ATTX.data') === null, '換門市：舊單位的表立刻清掉、快取作廢（載入前不可匯出舊資料）');
    await settle();
    ok(e.calls().length === 2 && e.calls()[1].store === 'B', '人在出勤分頁：自動載入新單位', e.calls());
    ok(e.els.axBody.innerHTML === 'b1' && /N-B/.test(e.els.axStat.textContent), '畫面換成乙店的表');
    e.ctx.MONTH = '2026-12'; e.ctx.attFollowTop(); await settle();
    ok(e.calls().length === 3 && e.calls()[2].ym === '2026-12' && e.calls()[2].store === 'B', '換月份（含上個月／下個月按鈕，走同一個 change 監聽器）：自動載入新月份');
  }
  {
    // 快速連切：A → B → A 慢回應，以最後一次為準
    const e = makeEnv({ hold: true }); e.ctx.loadAttExp(); await settle();
    e.ctx.STORE = 'B'; e.ctx.attFollowTop(); await settle();
    e.ctx.STORE = 'A'; e.ctx.MONTH = '2026-10'; e.ctx.attFollowTop(); await settle();
    ok(e.holds.length === 3, '三次載入都發出去', e.holds.length);
    // 回應亂序：最後一次(A,2026-10)先回、前兩次(A,2026-11)(B,2026-11)後回
    e.holds[2].res(); await settle();
    const after = e.els.axStat.textContent;
    e.holds[1].res(); e.holds[0].res(); await settle();
    ok(/N-A　2026-10/.test(after) && e.els.axStat.textContent === after, '快速連切：舊回應（別的店／別的月）晚到不蓋掉最後一次的結果', [after, e.els.axStat.textContent]);
    ok(e.run('ATTX.key') === 'A|2026-10', '快取的鍵是最後一次的店月', e.run('ATTX.key'));
  }
  {
    // 不在出勤分頁：不打 API；切回來才載入
    const e = makeEnv({ tab: 'dash' }); await e.ctx.loadAttExp(); await settle();   // 先讀過一次（模擬看過出勤表）
    const base = e.calls().length;
    e.ctx.STORE = 'B'; e.ctx.attFollowTop(); await settle();
    e.ctx.MONTH = '2026-12'; e.ctx.attFollowTop(); await settle();
    ok(e.calls().length === base, '不在出勤紀錄表時切換上方門市／月份：不多打出勤 API', e.calls());
    ok(e.els.axBody.innerHTML === '' && e.run('ATTX.data') === null, '離開時舊表已清（切回來不會先閃舊單位的表）');
    e.ctx.TAB = 'attexp'; await e.ctx.loadAttExp(); await settle();   // 分頁切換處理器呼叫 loadAttExp()
    ok(e.calls().length === base + 1 && e.calls()[base].store === 'B' && e.calls()[base].ym === '2026-12', '切回出勤紀錄表才載入，且是目前最上方的店月', e.calls());
  }

  /* ═════ 四、同仁選單 ═════ */
  console.log('══ 四、同仁選單 ══');
  {
    const e = makeEnv({}); await e.ctx.loadAttExp(); await settle();
    e.sel('a2'); e.run('"x"');
    ok(e.run('attSelected().length') === 1, '前提：選了 a2 只剩一人');
    e.ctx.MONTH = '2026-12'; e.ctx.attFollowTop(); await settle();
    ok(e.els.axWho.value === 'a2', '同單位換月份：還在的同仁選擇保留', e.els.axWho.value);
  }
  {
    // 真的 DOM 行為：innerHTML 重填 option 後，value 要靠 option 存在才成立。這裡用最小 select 模擬。
    const e = makeEnv({}); await e.ctx.loadAttExp(); await settle();
    let html = ''; let val = 'a2';
    Object.defineProperty(e.els.axWho, 'innerHTML', { get() { return html; }, set(v) { html = v; const opts = [...v.matchAll(/value="([^"]*)"/g)].map((m) => m[1]); if (!opts.includes(val)) val = opts[0] || ''; } });
    Object.defineProperty(e.els.axWho, 'value', { get() { return val; }, set(v) { const opts = [...html.matchAll(/value="([^"]*)"/g)].map((m) => m[1]); val = opts.includes(v) ? v : opts[0] || ''; } });
    e.els.axWho.innerHTML = '<option value="">全部</option><option value="a1">x</option><option value="a2">y</option>'; val = 'a2';
    e.ctx.STORE = 'B'; e.ctx.attFollowTop(); await settle();
    ok(val === '', '換到沒有 a2 的新單位：同仁選單回到「全部」', val);
  }

  /* ═════ 五、未存變更確認取消 ═════ */
  console.log('══ 五、確認取消 ══');
  {
    const e = makeEnv({}); await e.ctx.loadAttExp(); await settle();
    const before = e.calls().length, body = e.els.axBody.innerHTML;
    let loadMonthCalls = 0;
    Object.assign(e.ctx, { confirmLeaveAtt: () => false, localStorage: { setItem() {} }, vClear() {}, loadMonth: async () => { loadMonthCalls++; }, loadPunch() {}, loadDash() {}, loadGroup() {}, scopeLimited: () => false,
      storeSelEl: { value: 'A' } });
    e.els.storeSel = { value: 'B' };
    vm.runInContext(fnSrc('switchStore'), e.ctx);
    await e.ctx.switchStore('B'); await settle();
    ok(e.ctx.STORE === 'A' && loadMonthCalls === 0, '上方換門市被使用者取消：STORE 沒變、不載入');
    ok(e.els.axBody.innerHTML === body && e.calls().length === before && e.run('ATTX.data') !== null, '上方換門市被取消：出勤表沒有先換掉、也沒多打 API');
    // 同意
    e.ctx.confirmLeaveAtt = () => true; e.ctx.toast = () => {};
    await e.ctx.switchStore('B'); await settle();
    ok(e.ctx.STORE === 'B' && e.calls().length === before + 1 && e.calls().slice(-1)[0].store === 'B' && e.els.axBody.innerHTML === 'b1', '同意之後：出勤表換成新單位');
  }
  {
    // 真的 ym 監聽器：抓原文
    const m = /\$\('ym'\)\.addEventListener\('change',function\(\)\{([\s\S]*?)\n\}\);/.exec(H);
    ok(!!m, '找得到最上方月份的 change 監聽器');
    const e = makeEnv({}); await e.ctx.loadAttExp(); await settle();
    const before = e.calls().length, body = e.els.axBody.innerHTML;
    let loadMonthCalls = 0, yes = false;
    e.els.ym = { value: '2026-12' };
    Object.assign(e.ctx, { confirmLeaveAtt: () => yes, loadMonth: () => { loadMonthCalls++; }, YM_LAST: '2026-11' });
    vm.runInContext('var __h=function(){' + (m ? m[1] : '') + '\n};', e.ctx);
    e.ctx.__h(); await settle();
    ok(loadMonthCalls === 0 && e.els.ym.value === '2026-11', '上方換月份被取消：月份選回去、不載入');
    ok(e.els.axBody.innerHTML === body && e.calls().length === before, '上方換月份被取消：出勤表沒有先換掉、也沒多打 API');
    yes = true; e.els.ym.value = '2026-12'; e.ctx.MONTH = '2026-12'; e.ctx.__h(); await settle();
    ok(loadMonthCalls === 1 && e.calls().length === before + 1 && e.calls().slice(-1)[0].ym === '2026-12', '同意之後：載入月資料，出勤表也換成新月份');
  }
  {
    const e = makeEnv({ tab: 'dash' }); await e.ctx.loadAttExp(); await settle();
    const before = e.calls().length;
    const m = /\$\('ym'\)\.addEventListener\('change',function\(\)\{([\s\S]*?)\n\}\);/.exec(H);
    e.els.ym = { value: '2026-12' };
    Object.assign(e.ctx, { confirmLeaveAtt: () => true, loadMonth() {}, YM_LAST: '2026-11' });
    vm.runInContext('var __h=function(){' + (m ? m[1] : '') + '\n};', e.ctx);
    e.ctx.MONTH = '2026-12'; e.ctx.__h(); await settle();
    ok(e.calls().length === before, '不在出勤分頁換月份：不多打出勤 API');
  }
  {
    // 分頁切換處理器照舊呼叫 loadAttExp（沒帶 force）；上方按鈕 stepMonth 走 change 監聽器
    ok(/if\(b\.dataset\.p==='attexp'\) loadAttExp\(\);/.test(H), '切到出勤紀錄表分頁仍呼叫 loadAttExp()');
    ok(/dispatchEvent\(new Event\('change'\)\)/.test(fnSrc('stepMonth')), '上個月／下個月按鈕走月份 change 監聽器（同一條路）');
  }

  /* ═════ 六、沒有打卡系統的單位 ═════ */
  console.log('══ 六、沒有打卡系統 ══');
  {
    const e = makeEnv({}); await e.ctx.loadAttExp(); await settle();
    const before = e.calls().length;
    e.ctx.STORE = 'C'; e.ctx.attFollowTop(); await settle();
    ok(e.calls().length === before, '上方選到沒有打卡系統的單位：不打出勤 API');
    ok(/沒有接打卡系統/.test(e.els.axStat.innerHTML) && /丙店/.test(e.els.axStat.innerHTML) && !/bad/.test(e.els.axStat.innerHTML), '顯示看得懂的提示（不是錯誤訊息）', e.els.axStat.innerHTML);
    ok(e.els.axBody.innerHTML === '' && e.run('ATTX.data') === null, '舊單位的表已清掉');
    const list = await e.ctx.attEnsure();
    ok(list === null && e.toasts.slice(-1)[0].t === '沒有可匯出的資料' && e.calls().length === before, '按匯出：不會匯出舊資料（提示沒有資料、仍不打 API）');
    e.ctx.STORE = 'A'; e.ctx.attFollowTop(); await settle();
    ok(e.els.axBody.innerHTML === 'a1,a2' && !/沒有接打卡系統/.test(e.els.axStat.textContent), '再選回有打卡的單位：恢復正常');
  }
  {
    const e = makeEnv({ store: 'C', tab: 'dash' });
    e.ctx.TAB = 'attexp'; await e.ctx.loadAttExp(); await settle();
    ok(e.log.length === 0 && /沒有接打卡系統/.test(e.els.axStat.innerHTML), '直接進出勤分頁而當下單位沒有打卡：只提示、不打 API');
    // 第一家（清單第 0 位）沒填 clock_ss_id 照舊放行（跟舊下拉的規則一樣）
    const e2 = makeEnv({ store: 'A', stores: [{ code: 'A', name: '甲', clock_ss_id: '' }, { code: 'B', name: '乙', clock_ss_id: '' }] });
    ok(e2.run("attHasClock('A')") === true && e2.run("attHasClock('B')") === false, '第一家沒填打卡表照舊放行、其餘沒填的才算沒打卡');
    ok(makeEnv({ stores: [] }).run("attHasClock('X')") === true, '門市清單還沒載入時不誤判成沒有打卡');
    const e3 = makeEnv({}); e3.ctx.MONTH = ''; await e3.ctx.loadAttExp(); await settle();
    ok(e3.log.length === 0 && /薪資月份/.test(e3.els.axStat.innerHTML), '最上方月份沒選好：提示、不打 API');
  }
  {
    // 名稱有特殊字元時提示要轉義
    const e = makeEnv({ store: 'C', stores: [{ code: 'A', name: 'a', clock_ss_id: 'x' }, { code: 'C', name: '<img src=x onerror=1>', clock_ss_id: '' }] });
    await e.ctx.loadAttExp(); await settle();
    ok(!/<img/.test(e.els.axStat.innerHTML) && /&lt;img/.test(e.els.axStat.innerHTML), '門市名稱進提示前有轉義（esc）');
  }

  finished = true;
  console.log(`\n${fail ? '❌' : '✅'} ${pass} 通過／${fail} 失敗`); process.exit(fail ? 1 : 0);
})();
