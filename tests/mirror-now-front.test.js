/* 薪資頁「立刻同步」前端（payroll.html MIRROR-NOW 區，2026-12-01）。
 * 從真檔抽出整段實跑（假的 $、post、confirm）：顯示條件、確認、執行中停用、等不到結果改問單子、各種回應的白話提示。 */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const H = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
let pass = 0, fail = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${n}${ok ? '' : ': ' + JSON.stringify(got) + ' ← 應為 ' + JSON.stringify(want)}`); };

const p0 = H.indexOf('/* MIRROR-NOW-PURE-BEGIN */'), p1 = H.indexOf('/* MIRROR-NOW-PURE-END */'), e1 = H.indexOf('/* MIRROR-NOW-END */');
if (p0 < 0 || p1 < 0 || e1 < 0) throw new Error('找不到 MIRROR-NOW 區');
const ESC = H.slice(H.indexOf('const esc=s=>'), H.indexOf("'&#39;');", H.indexOf('const esc=s=>')) + "'&#39;');".length);

/* ── 純函式 ── */
const sbP = {}; vm.createContext(sbP); vm.runInContext(H.slice(p0, p1) + '\nthis.F={mnResult,mnLastText,mnTicket,MN_CONFIRM,MN_HINT,MN_GIVEUP};', sbP);
const F = sbP.F;
chk('成功：時間＋提示重新載入與重新計算', F.mnResult({ ok: true, done_at: '2026-12-01T12:31:05+08:00', changed_n: 2 }),
  { kind: 'ok', text: '已同步（12:31）。請按「重新載入」看最新出勤；薪資要到「6 薪資計算」按「重新計算」才會帶入。' });
chk('成功但沒有變動', F.mnResult({ ok: true, done_at: '2026-12-01T12:31:05+08:00', changed_n: 0 }).text, '已同步（12:31），這次沒有新的打卡、核定或請假。');
chk('pending／逾時／斷線／代轉忙碌都當「還在等」', ['pending', 'timeout', 'network', 'bad_response', '系統忙碌，請稍後再試'].map(e => F.mnResult({ ok: false, error: e }).kind), ['pending', 'pending', 'pending', 'pending', 'pending']);
chk('busy', F.mnResult({ ok: false, error: 'busy' }), { kind: 'busy', text: '總部的打卡系統正在忙（有人在寫入，或自動同步正在跑），這次沒有同步。請過一分鐘再按一次。' });
chk('running', F.mnResult({ ok: false, error: 'running' }).kind, 'running');
chk('沒權限', F.mnResult({ ok: false, error: 'scope_forbidden' }), { kind: 'denied', text: '你沒有這個單位的薪資權限，不能同步。' });
chk('失敗帶代碼（沒寫入的那幾種）', F.mnResult({ ok: false, error: 'failed', code: 'mirror_plan_failed' }).text, '同步沒有成功，資料維持原樣。請稍後再試；一直不行請找資訊部（代碼：mirror_plan_failed）。');
chk('代轉層「沒有權限」（平台白名單或沒開薪酬權限）→ 白話說沒開權限', F.mnResult({ ok: false, error: '沒有權限' }), { kind: 'denied', text: '你的帳號沒有開「立刻同步」的權限（或這個單位不在你負責的範圍），不能同步。需要的話請找資訊部。' });
chk('試跑模式攔下寫入', F.mnResult({ ok: false, error: 'dryrun', message: '試跑模式，未寫入' }).text, '試跑模式不會真的同步。');
chk('代轉逾時（504）／暫時連不上（502）→ 改問單子（請求可能已到）', ['舊系統回應逾時，請稍後再試', '舊系統暫時無法連線'].map(e => F.mnResult({ ok: false, error: e }).kind), ['pending', 'pending']);
chk('登入失效、維護中各有白話', [F.mnResult({ ok: false, error: '登入已失效，請重新登入' }).text, F.mnResult({ ok: false, error: 'READONLY' }).text], ['登入已失效，請重新登入後再按一次「立刻同步」。', '系統維護中，暫時不能同步，請稍後再試。']);
chk('寫到一半出錯（apply_failed）：不說「資料維持原樣」，說可能部分更新、再按一次補齊', F.mnResult({ ok: false, error: 'failed', code: 'apply_failed' }).text, '同步做到一半出錯：有一部分出勤可能已經更新、一部分還沒有。請過一分鐘再按一次「立刻同步」把它補齊；補齊之前先不要按「重新計算」或鎖定。');
chk('確認框不寫沒量過的秒數、有提醒避開大家重算的時候', [/幾十秒/.test(F.MN_CONFIRM), /重新計算」時按/.test(F.MN_CONFIRM)], [false, true]);
chk('expired／no_ticket／not_deployed 各有白話', ['expired', 'no_ticket', 'not_deployed', 'not_available'].map(e => F.mnResult({ ok: false, error: e }).kind), ['fail', 'fail', 'fail', 'fail']);
chk('上次同步文字', [F.mnLastText({ at: '2026-12-01T04:05:09+08:00', auto: true }), F.mnLastText({ at: '2026-12-01T14:25:00+08:00', auto: false }), F.mnLastText(null)], ['上次同步：12/01 04:05（自動）', '上次同步：12/01 14:25（手動）', '']);
const tk = [F.mnTicket(), F.mnTicket()];
chk('單號 16–64 個英數、每次不同', [tk.every(t => /^[A-Za-z0-9_-]{16,64}$/.test(t)), tk[0] !== tk[1]], [true, true]);
const ALL = [F.MN_CONFIRM, F.MN_HINT, F.MN_GIVEUP].concat(['pending', 'busy', 'running', 'expired', 'no_ticket', 'unauthorized', 'not_deployed', 'not_available', '沒有權限', 'dryrun', 'READONLY', 'x'].map(e => F.mnResult({ ok: false, error: e }).text), [F.mnResult({ ok: false, error: 'failed', code: 'apply_failed' }).text]);
chk('說明行第 3 句＝主管 12/01 晚核可原文（加 23:00）', F.MN_HINT, '在央廚打卡的總部同仁，出勤每天 04:00、12:00、18:00、23:00 左右自動從央廚同步過來；要馬上看到最新的，請按「立刻同步」。');
{ const hrs = (fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Mirror.gs'), 'utf8').match(/var MIRROR_HOURS = \[([^\]]*)\]/) || [])[1];
  chk('說明行列的時段＝總部 Mirror.gs 的 MIRROR_HOURS（兩邊要一起改）', (F.MN_HINT.match(/\d{2}:00/g) || []).map(t => Number(t.slice(0, 2))).join(','), String(hrs || '').replace(/\s/g, '')); }
chk('所有提示都不含姓名或工號（只說「在央廚打卡的總部同仁」）', ALL.some(t => /HQ-\d|測試/.test(t)), false);

/* ── 整段：假的畫面 ── */
function world(replies, opt) {
  opt = opt || {};
  const els = {};
  const el = id => (els[id] = els[id] || { id, style: { display: 'none' }, disabled: false, textContent: id === 'axMirror' ? '立刻同步' : '', innerHTML: '', value: '' });
  el('axStore').value = opt.store || 'HQ';
  const calls = [];
  const sb = { setTimeout: (f) => f(), Promise, Date, Math, Uint8Array, Array, JSON, String, crypto: undefined, console,
    $: id => el(id), confirm: () => (sb.__confirms.push(1), opt.confirm !== false), __confirms: [] };
  sb.post = async (action, body, o) => { calls.push([action, JSON.parse(JSON.stringify(body)), o]); const r = replies.shift(); return typeof r === 'function' ? r(body) : (r || { ok: false, error: 'network' }); };
  vm.createContext(sb);
  vm.runInContext(ESC + '\n' + H.slice(H.indexOf('/* ═════ 立刻同步'), e1) + '\nthis.API={mirrorNowProbe,mirrorNowClick,get MN(){return MN;}}; MN_POLL_MS=0;', sb);
  return { sb, els, calls, api: sb.API, el };
}
(async () => {
  {
    const w = world([{ ok: true, available: false, reason: 'no_mirror' }]);
    await w.api.mirrorNowProbe('HQ');
    chk('不能同步的單位：按鈕與說明都藏起來', [w.els.axMirror.style.display, w.els.axMirrorStat.style.display], ['none', 'none']);
    chk('probe 用讀取動作 payroll_mirror_status、只送 store＋mode（不帶任何金鑰）、不跳錯誤提示', w.calls[0], ['payroll_mirror_status', { store: 'HQ', mode: 'probe' }, { quiet: true, noToast: true }]);
  }
  {
    const w = world([{ ok: true, available: true, last_ok: { at: '2026-12-01T12:05:09+08:00', auto: true } }]);
    await w.api.mirrorNowProbe('HQ');
    chk('能同步：顯示按鈕＋說明＋上次同步', [w.els.axMirror.style.display, w.els.axMirrorStat.style.display, /上次同步：12\/01 12:05（自動）/.test(w.els.axMirrorStat.innerHTML)], ['', '', true]);
    w.el('axStore').value = 'GF';
    vm.runInContext('mirrorNowUi()', w.sb);
    chk('出勤表下拉換到別的單位（probe 還沒回）：按鈕藏起來', w.els.axMirror.style.display, 'none');
  }
  {
    const w = world([{ ok: true, available: false }, { ok: true, available: true }], {});
    const a = w.api.mirrorNowProbe('GF'), b = w.api.mirrorNowProbe('HQ');
    await a; await b;
    chk('連換兩次單位：只採用最後一次的結果', w.api.MN.store + ':' + w.api.MN.avail, 'HQ:true');
  }
  {
    const w = world([{ ok: true, available: true }], { confirm: false });
    await w.api.mirrorNowProbe('HQ');
    await w.api.mirrorNowClick();
    chk('確認框按取消：不送出', [w.sb.__confirms.length, w.calls.length], [1, 1]);
  }
  {
    let seenDuring = null;
    const w = world([{ ok: true, available: true }, (b) => { seenDuring = [w.els.axMirror.disabled, w.els.axMirror.textContent]; return { ok: true, state: 'ok', done_at: '2026-12-01T12:31:05+08:00', changed_n: 1 }; }]);
    await w.api.mirrorNowProbe('HQ');
    await w.api.mirrorNowClick();
    chk('執行中：按鈕停用、字變「同步中…」', seenDuring, [true, '同步中…']);
    const run = w.calls[1];
    chk('執行用寫入動作 payroll_mirror_now、只送 store＋單號；不自動重送、不跳錯誤提示', [run[0], Object.keys(run[1]).sort(), /^[A-Za-z0-9_-]{16,64}$/.test(run[1].ticket), run[2].noRetry, run[2].noToast], ['payroll_mirror_now', ['store', 'ticket'], true, true, true]);
    chk('成功：按鈕恢復、提示重新載入與重新計算', [w.els.axMirror.disabled, w.els.axMirror.textContent, /重新載入/.test(w.els.axMirrorStat.innerHTML) && /重新計算/.test(w.els.axMirrorStat.innerHTML)], [false, '立刻同步', true]);
    chk('成功後「上次同步」換成剛剛（手動）', w.api.MN.last.auto, false);
  }
  {
    // 第一次回 pending → 用同一張單號問 → 第二次問到 ok
    const w = world([{ ok: true, available: true }, { ok: false, error: 'timeout' }, { ok: false, error: 'pending', state: 'running' }, { ok: true, state: 'ok', done_at: '2026-12-01T12:33:00+08:00', changed_n: 1 }]);
    await w.api.mirrorNowProbe('HQ');
    await w.api.mirrorNowClick();
    const tks = w.calls.slice(1).map(c => c[1].ticket);
    chk('逾時後改用讀取動作問 status、用同一張單號', [w.calls.slice(1).map(c => c[0] + ':' + (c[1].mode || '')), new Set(tks).size], [['payroll_mirror_now:', 'payroll_mirror_status:status', 'payroll_mirror_status:status'], 1]);
    chk('最後成功', /已同步（12:33）/.test(w.els.axMirrorStat.innerHTML), true);
  }
  {
    const w = world([{ ok: true, available: true }].concat(Array(20).fill({ ok: false, error: 'pending', state: 'running' })));
    await w.api.mirrorNowProbe('HQ');
    await w.api.mirrorNowClick();
    chk('一直等不到：問 12 次後停、給「稍後重新載入」的提示、按鈕恢復', [w.calls.length - 2, /還沒等到同步結果/.test(w.els.axMirrorStat.innerHTML), w.els.axMirror.disabled], [12, true, false]);
  }
  {
    const w = world([{ ok: true, available: true }, { ok: false, error: 'busy' }]);
    await w.api.mirrorNowProbe('HQ');
    await w.api.mirrorNowClick();
    chk('busy：紅字白話、可再按', [/class="bad"/.test(w.els.axMirrorStat.innerHTML), /正在忙/.test(w.els.axMirrorStat.innerHTML), w.els.axMirror.disabled], [true, true, false]);
  }
  {
    let release;
    const w = world([{ ok: true, available: true }, () => new Promise(r => { release = r; })]);
    await w.api.mirrorNowProbe('HQ');
    const first = w.api.mirrorNowClick();
    await w.api.mirrorNowClick();   // 執行中又按
    await w.api.mirrorNowProbe('GF');   // 執行中換單位：不改畫面
    chk('執行中再按：不會送第二次；執行中 probe 不送', w.calls.filter(c => c[0] === 'payroll_mirror_now').length + ':' + w.calls.filter(c => c[1].mode === 'probe').length, '1:1');
    release({ ok: true, state: 'ok', done_at: '2026-12-01T12:40:00+08:00', changed_n: 1 }); await first;
    chk('結束後按鈕恢復', w.els.axMirror.disabled, false);
  }
  {
    const w = world([{ ok: true, available: true }, { ok: false, error: 'unauthorized' }]);
    await w.api.mirrorNowProbe('HQ');
    await w.api.mirrorNowClick();
    chk('沒權限：說沒有薪資權限', /沒有這個單位的薪資權限/.test(w.els.axMirrorStat.innerHTML), true);
  }
  // 畫面結構
  chk('按鈕在出勤紀錄表工具列「重新載入」旁、預設藏起來', /onclick="loadAttExp\(true\)">重新載入<\/button>\s*<button class="btn ghost" id="axMirror" style="display:none" onclick="mirrorNowClick\(\)">立刻同步<\/button>/.test(H), true);
  chk('loadAttExp 換單位／月份時會 probe', /const store=\$\('axStore'\)\.value, month=\$\('axYm'\)\.value;\n  mirrorNowProbe\(store\);/.test(H), true);
  chk('立刻同步區只用 post（不碰 ADMIN_KEY、不直接 fetch）', /ADMIN_KEY|fetch\(/.test(H.slice(H.indexOf('/* ═════ 立刻同步'), e1)), false);
  console.log(`\n${fail ? '❌' : '✅'} ${pass} 通過／${fail} 失敗`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
