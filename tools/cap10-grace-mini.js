#!/usr/bin/env node
/* 班表寬限（2026-11-24）mini／Google 一致性實跑：真的快速通道程式（mala-clock-relay server，只 require、不改）＋假 Google
 * （tools/fake-google.js，跑本工作區的真 Apps Script），記憶體資料庫、隨機埠，不連任何真網址、不用金鑰（全是測試假值）。
 * 驗：①兩邊都有班表 → 開頁、掃描都不寫，本人按下班照舊 19:00 一張；②Google 有、mini 還沒拉到 → mini 開頁照舊寫，Google 不寫，
 *     抄回後 Google 一張；③mini 有、Google 讀不到 → Google 掃描照舊寫，mini 開頁不寫、拉回後鎖，一張；④兩邊都讀不到 → 兩邊各寫，抄回去重後一張。
 *   ⑥（2026-11-23 審查第一輪）跨店：光復開頁、那段在金山 → 用金山班表＋金山工號；金山沒發布 → 照舊鎖。⑦ 凌晨才刷進前一天的跨夜班 → 用前一天那段。
 *   （2026-12-15 多店寬限）整份腳本跑兩遍：常數 CAP_GRACE_MULTI_ON 明確換成 false（照現狀）與 true（上線值）各一次；只有 M22 與 ⑪（M26–M31）兩遍的預期不同。
 *   ⑪ 多店情境：同仁在光復（開頁的店、mini 擋卡）與金山兩家名冊在職，光復班表沒有他、班排在金山身分 → 常數 true 不寫卡（開頁 grace、Google 掃描也不寫）、false 寫卡；
 *      金山副本沒拉到、名冊讀取失敗（capGraceRosterIds_／capGraceRosterRead_ 丟錯）、班表讀不到 → 不丟例外、照舊收卡。
 *   ⑫（2026-12-15 補強）本店班表損壞（M32：光復那一列缺 cells、cells 截短到那天不在、那一格 null、t 不認得、JSON 壞）＋金山身分確定有班 → mini 開頁、Google 掃描兩遍都照舊寫 01:30、鎖；
 *      先失敗後成功（M33：同一次判斷裡本店班表第一次讀取丟錯、打不開光復試算表、名冊第一次開表失敗，之後都正常）→ 照舊寫 01:30、鎖（不靠第二次讀取給寬限）。
 * 用法：RELAY_DIR=~/dev/mala-clock-relay/server node tools/cap10-grace-mini.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const RELAY = process.env.RELAY_DIR || path.join(os.homedir(), 'dev/mala-clock-relay/server');
const { createApp } = require(path.join(RELAY, 'index'));
const { buildConfig } = require(path.join(RELAY, 'lib/config'));
const { makeFakeGoogle, buildGasRoot } = require(path.join(RELAY, 'tools/fake-google'));
const REPO = path.join(__dirname, '..');

const KEY_GF = 'k'.repeat(32), ADMIN = 'admin-key-for-tests-0001', SUB1 = 'U' + '1'.repeat(32);
const GF = { lat: 24.7840945, lng: 121.0157448 };
const D = '2026-11-20', T = (hms) => Date.parse(D + 'T' + hms + '+08:00');
const SCHED = { start: '2026-11-01', shifts: [{ id: 'A', name: '班', start: '09:00', end: '18:00' }],
  rows: [{ emp_id: 'E01', name: '測試一', cells: Array.from({ length: 28 }, (_, i) => (i === 19 ? { t: 'W', s: 'A' } : { t: 'R' })) }] };
const SP_HEAD = ['store', 'period', 'seq', 'data', 'last_op', 'updated_at'];
/** 方案甲：產生的程式資料夾只有 1～2 家店，把 Cap10.js「REST_PEERS_ 至少 9 家」的門檻換成 1（mini 與假 Google 載同一份） */
let MULTI_ON = false;   // 這一遍多店寬限常數的值（main 兩遍：false、true）
function patchSingle(dir, stores) {
  stores.forEach((st) => { const f = path.join(dir, st.dir, 'Cap10.js'); const src = fs.readFileSync(f, 'utf8'), out = src.replace('var CAP_SINGLE_STORES = 9;', 'var CAP_SINGLE_STORES = 1;');
    if (out === src) throw new Error('找不到 CAP_SINGLE_STORES');
    const out2 = out.replace(/var CAP_GRACE_MULTI_ON = (true|false);/, 'var CAP_GRACE_MULTI_ON = ' + MULTI_ON + ';');
    if (!out2.includes('var CAP_GRACE_MULTI_ON = ' + MULTI_ON + ';')) throw new Error('找不到 CAP_GRACE_MULTI_ON');
    fs.writeFileSync(f, out2); });
}

async function setup(cap) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap10-grace-mini-'));
  const stores = [{ code: '', dir: 'fake-gf', ss: 'SS_GF', lat: GF.lat, lng: GF.lng, radius_m: 20, relayKey: KEY_GF }];
  buildGasRoot(REPO, dir, stores); patchSingle(dir, stores);
  let now = T('08:00:00');
  const g = makeFakeGoogle({ gasRoot: dir, stores, now, tokens: { TOK1: SUB1 }, seed: {
    gf: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: SUB1 }],
          events: [{ ts: D + 'T08:55:00+08:00', emp_id: 'E01', type: 'in', lat: GF.lat, lng: GF.lng, distance_m: 0, within_range: true, device_id: 'D1', device_match: true, status: 'ok', accuracy_m: 5 }],
          props: { REQ_BIND_FROM: 'off', REST_CAP_ON: cap } } } });
  const port = await g.listen(0), base = 'http://127.0.0.1:' + port;
  const cfg = buildConfig({ STORE_GF_URL: base + '/s/gf', STORE_GF_RELAY_KEY: KEY_GF, LINE_CHANNEL_ID: '2011292256', ADMIN_KEY: ADMIN, G_ENABLED: '1', G_GAS_ROOT: dir },
    [{ code: '', name: '光復', lat: GF.lat, lng: GF.lng, radius_m: 20, gas_dir: 'fake-gf' }]);
  const app = createApp(cfg, { dbPath: ':memory:', gDbPath: ':memory:', gasRoot: dir, now: () => now, verifyUrl: base + '/line/verify', snapDir: path.join(dir, 'snap'),
    backupDir: path.join(dir, 'bak'), log: () => {}, remoteOpts: { tries: 1, timeoutMs: 5000, echoMs: 10, retryMs: 10 } });
  const p = app.primary, gsb = g.eng.sandbox('');
  const book = gsb.SpreadsheetApp.openById('SS_GF');
  const w = {
    p, g, gsb,
    at: (hms) => { now = hms.length > 8 ? Date.parse(hms) : T(hms); g.setNow(now); },   // 'HH:MM:SS'＝11/20；完整 ISO＝那個時刻
    gSched: (on) => book.setSheet('sched_pub', on ? [SP_HEAD, ['', 'T01', 1, JSON.stringify(SCHED), 'op', '']] : [SP_HEAD]),
    gSweep: () => gsb.capSweep(),
    gCaps: () => g.events('').filter((e) => String(e.source) === 'system_cap').map((e) => String(e.ts).slice(11, 16)),
    mCaps: () => p.gs.all('').filter((r) => String(r.data.source || '') === 'system_cap').map((r) => String(r.data.ts).slice(11, 16)),
    status: () => p.handleStatus({ store: 'gf', id_token: 'TOK1' }),
    punch: (type, n) => p.handlePunch({ id_token: 'TOK1', store: 'gf', lat: GF.lat, lng: GF.lng, accuracy: 8, type, req_id: 'r' + String(n).padStart(16, '0'), confirm_same: true }),
    close: async () => { await app.stop(); await g.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
  return w;
}
const out = [];
const ok = (id, label, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); out.push(pass); console.log((pass ? '✓ ' : '✗ ') + '[多店常數 ' + MULTI_ON + '] ' + id + ' ' + label + '\n    實際=' + JSON.stringify(got) + (pass ? '' : '\n    預期=' + JSON.stringify(want))); };

async function main(on) {
  MULTI_ON = on;
  // ① 兩邊都有班表
  {
    const w = await setup('2');
    w.gSched(true);
    await w.p.pull('', { full: true }); await w.p.setPrimary(true, ['']);
    w.at('19:04:00'); await w.p.pull('', { sheets: true });
    w.at('19:05:00');
    const s = await w.status();
    w.gSweep();
    ok('M1', '兩邊都有班表：mini 開頁不鎖（grace_hm 19:00）、Google 掃描不寫', [s.role, s.cap.locked, s.cap.grace_hm, w.mCaps(), w.gCaps()], ['primary', false, '19:00', [], []]);
    w.at('20:10:00'); await w.p.pull('');
    const r = await w.punch('out', 1);
    await w.p.pushAll(); await w.p.pull('', { full: true });
    w.gSweep();
    ok('M2', '本人在 mini 按下班 20:10 → cap_locked、系統卡 19:00；抄回 Google 後兩邊各一張', [r.status, w.mCaps(), w.gCaps()], ['cap_locked', ['19:00'], ['19:00']]);
    await w.close();
  }
  // ② Google 有班表、mini 還沒拉到
  {
    const w = await setup('2');
    w.gSched(false);
    await w.p.pull('', { full: true }); await w.p.setPrimary(true, ['']);
    w.at('19:04:00'); await w.p.pull('', { sheets: true });   // mini 拿到的是「沒有班表」
    w.gSched(true);                                             // 19:04:30 營運系統發布班表（mini 下次帶 sheets 前不知道）
    w.at('19:05:00'); await w.p.pull('');                       // 增量拉回（5 分鐘內不帶 sheets）
    const s = await w.status();
    ok('M3', 'mini 讀不到班表：開頁照舊寫 19:00、鎖', [s.cap.locked, s.cap.sys_hm, w.mCaps()], [true, '19:00', ['19:00']]);
    w.gSweep();
    ok('M4', 'Google 有班表：掃描不寫（抄回前 Google 0 張）', w.gCaps(), []);
    await w.p.pushAll(); w.gSweep(); await w.p.pull('', { full: true });
    ok('M5', '抄回後：Google 一張 19:00、mini 一張，再掃描也不多', [w.gCaps(), w.mCaps()], [['19:00'], ['19:00']]);
    await w.close();
  }
  // ③ mini 有班表、Google 讀不到（例：Google 端快取／發布被取消）
  {
    const w = await setup('2');
    w.gSched(true);
    await w.p.pull('', { full: true }); await w.p.setPrimary(true, ['']);
    w.at('19:04:00'); await w.p.pull('', { sheets: true });   // mini 拿到班表
    w.gSched(false);                                            // Google 那邊班表取消發布
    w.at('19:05:00'); await w.p.pull('');
    const s = await w.status();
    ok('M6', 'mini 有班表：開頁不寫、不鎖', [s.cap.locked, s.cap.grace_hm, w.mCaps()], [false, '19:00', []]);
    w.gSweep();
    ok('M7', 'Google 讀不到：掃描照舊寫 19:00', w.gCaps(), ['19:00']);
    w.at('19:06:00'); await w.p.pull('');
    const s2 = await w.status();
    ok('M8', 'mini 拉回後：看到 Google 那張、鎖住、正本一張', [s2.cap.locked, s2.cap.sys_hm, w.mCaps(), w.gCaps()], [true, '19:00', ['19:00'], ['19:00']]);
    await w.close();
  }
  // ④ 兩邊都讀不到 → 兩邊各寫，抄回去重
  {
    const w = await setup('2');
    w.gSched(false);
    await w.p.pull('', { full: true }); await w.p.setPrimary(true, ['']);
    w.at('19:05:00'); await w.p.pull('', { sheets: true });
    const s = await w.status();
    w.gSweep();
    ok('M9', '兩邊都讀不到：mini 開頁、Google 掃描各寫一張 19:00', [s.cap.sys_hm, w.mCaps(), w.gCaps()], ['19:00', ['19:00'], ['19:00']]);
    await w.p.pushAll(); await w.p.pull('', { full: true });
    ok('M10', '抄回去重後兩邊都只有一張', [w.gCaps(), w.mCaps()], [['19:00'], ['19:00']]);
    await w.close();
  }
  // ⑤ 開關 '1'（寬限關）：兩邊都有班表也照舊寫
  {
    const w = await setup('1');
    w.gSched(true);
    await w.p.pull('', { full: true }); await w.p.setPrimary(true, ['']);
    w.at('19:05:00'); await w.p.pull('', { sheets: true });
    const s = await w.status();
    ok('M11', "REST_CAP_ON='1'：mini 開頁照舊寫 19:00（引擎拉到的屬性是 '1'）", [s.cap.sys_hm, w.mCaps()], ['19:00', ['19:00']]);
    await w.close();
  }
  // ⑥ 兩店世界（方案甲，2026-11-23 主管定案「排除跨店的人」）：同仁姓名同時在光復與金山名冊在職＝多店 → 不論金山班表，一律照 38d0340：
  //   光復（mini）開頁鎖 19:00（卡由金山寫）；M15／M19 同名兩人（上班差 15 分／同一秒）也一樣。M21：只在光復名冊（金山名冊只有別人）→ 光復照寬限。
  for (const [id, withSched, want, twin, single] of [['M12', true, [true, null, '19:00', [], []]], ['M13', false, [true, null, '19:00', [], []]], ['M15', true, [true, null, '19:00', [], []], true],
    ['M19', true, [true, null, '19:00', [], []], 'same'], ['M21', true, [false, '19:00', null, [], []], false, true]]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap10-grace-mini-x-'));
    const JS = { lat: 25.2, lng: 121.6 }, KEY_JS = 'j'.repeat(32);
    const stores = [{ code: '', dir: 'fake-gf', ss: 'SS_GF', lat: GF.lat, lng: GF.lng, radius_m: 20, relayKey: KEY_GF },
      { code: 'mztjs', dir: 'fake-js', ss: 'SS_JS', lat: JS.lat, lng: JS.lng, radius_m: 20, relayKey: KEY_JS }];
    buildGasRoot(REPO, dir, stores); patchSingle(dir, stores);
    let now = T('08:00:00');
    const bSched = { start: '2026-11-01', shifts: SCHED.shifts.concat([{ id: 'C', name: '晚', start: '10:00', end: '20:00' }]), rows: [{ emp_id: 'B07', name: '測試一', cells: SCHED.rows[0].cells }] };
    if (twin) bSched.rows.push({ emp_id: 'B08', name: '測試一', cells: SCHED.rows[0].cells.map((c) => (c.t === 'W' ? { t: 'W', s: 'C' } : c)) });
    const g = makeFakeGoogle({ gasRoot: dir, stores, now, tokens: { TOK1: SUB1 }, seed: {
      gf: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: SUB1 }],
            events: single ? [{ ts: D + 'T08:55:00+08:00', emp_id: 'E01', type: 'in', lat: GF.lat, lng: GF.lng, distance_m: 0, within_range: true, device_id: 'D1', device_match: true, status: 'ok', accuracy_m: 5 }] : [],
            props: { REQ_BIND_FROM: 'off', REST_CAP_ON: '2' } },
      mztjs: single ? { roster: [{ emp_id: 'X99', name: '別人', key: 'KX', device_id: 'DX', active: 'TRUE' }], events: [], props: { REQ_BIND_FROM: 'off', REST_CAP_ON: '2' } } : {
               roster: [{ emp_id: 'B07', name: '測試一', key: 'KB', device_id: 'DB', active: 'TRUE' }].concat(twin ? [{ emp_id: 'B08', name: '測試 一', key: 'KB8', device_id: 'DB8', active: 'TRUE' }] : []),
               events: [{ ts: D + 'T09:00:00+08:00', emp_id: 'B07', type: 'in', lat: JS.lat, lng: JS.lng, distance_m: 0, within_range: true, device_id: 'DB', device_match: true, status: 'ok', accuracy_m: 5 }]
                 .concat(twin === 'same' ? [{ ts: D + 'T09:00:00+08:00', emp_id: 'B08', type: 'in', lat: JS.lat, lng: JS.lng, distance_m: 0, within_range: true, device_id: 'DB8', device_match: true, status: 'ok', accuracy_m: 5 }] : []),
               props: { REQ_BIND_FROM: 'off', REST_CAP_ON: '2' } } } });
    const port = await g.listen(0), base = 'http://127.0.0.1:' + port;
    const cfg = buildConfig({ STORE_GF_URL: base + '/s/gf', STORE_GF_RELAY_KEY: KEY_GF, STORE_MZTJS_URL: base + '/s/mztjs', STORE_MZTJS_RELAY_KEY: KEY_JS,
      LINE_CHANNEL_ID: '2011292256', ADMIN_KEY: ADMIN, G_ENABLED: '1', G_GAS_ROOT: dir },
      [{ code: '', name: '光復', lat: GF.lat, lng: GF.lng, radius_m: 20, gas_dir: 'fake-gf' }, { code: 'mztjs', name: '金山', lat: JS.lat, lng: JS.lng, radius_m: 20, gas_dir: 'fake-js' }]);
    const app = createApp(cfg, { dbPath: ':memory:', gDbPath: ':memory:', gasRoot: dir, now: () => now, verifyUrl: base + '/line/verify', snapDir: path.join(dir, 'snap'),
      backupDir: path.join(dir, 'bak'), log: () => {}, remoteOpts: { tries: 1, timeoutMs: 5000, echoMs: 10, retryMs: 10 } });
    const p = app.primary, book = g.eng.sandbox('').SpreadsheetApp.openById('SS_GF');
    book.setSheet('sched_pub', single ? [SP_HEAD, ['', 'T01', 1, JSON.stringify(SCHED), 'op', '']] : withSched ? [SP_HEAD, ['mztjs', 'T01', 1, JSON.stringify(bSched), 'op', '']] : [SP_HEAD]);
    await p.pull('', { full: true }); await p.pull('mztjs', { full: true }); await p.setPrimary(true, ['', 'mztjs']);
    now = T('19:05:00'); g.setNow(now); await p.pull('', { sheets: true }); await p.pull('mztjs', { sheets: true });
    const s = await p.handleStatus({ store: 'gf', id_token: 'TOK1' });
    const caps = (c) => g.events(c).filter((e) => String(e.source) === 'system_cap').length ? ['x'] : [];
    ok(id, single ? '單店者（只在光復名冊、金山名冊只有別人）：光復（mini）開頁照寬限 grace_hm 19:00' : (twin === 'same' ? '多店者、金山同名兩人同一秒上班' : twin ? '多店者、金山同名兩人上班差 15 分' : withSched ? '多店者、金山班表 09–18（單店者會判寬限）' : '多店者、金山沒發布') + '：光復（mini）開頁照 38d0340 鎖 19:00（卡由金山寫）',
      [s.cap && s.cap.locked, s.cap && s.cap.grace_hm || null, s.cap && s.cap.sys_hm || null, caps(''), caps('mztjs')], want);
    if (withSched && !single) {   // M17／M18／M20：多店者在光復（mini）按下班／上班 → 照 38d0340：cap_locked、光復不寫；抄回後金山（Google）掃描寫 19:00 一張；再按仍擋
      now = T('19:10:00'); g.setNow(now);
      const ty = twin === 'same' ? 'in' : 'out';
      const pr = (n) => p.handlePunch({ id_token: 'TOK1', store: 'gf', lat: GF.lat, lng: GF.lng, accuracy: 8, type: ty, req_id: 'r' + String(90 + n).padStart(16, '0'), confirm_same: true });
      const r1 = await pr(1);
      const mHm = () => p.gs.all('').filter((r) => String(r.data.source || '') === 'system_cap').map((r) => String(r.data.ts).slice(11, 16));
      const m1 = mHm();
      await p.pushAll(); await p.pull('', { full: true }); await p.pull('mztjs', { full: true });
      g.eng.sandbox('mztjs').capSweep();
      await p.pull('mztjs', { full: true });
      now = T('19:20:00'); g.setNow(now);
      const r2 = await pr(2);
      const s2 = await p.handleStatus({ store: 'gf', id_token: 'TOK1' });
      const gHm = (c) => g.events(c).filter((e) => String(e.source) === 'system_cap').map((e) => String(e.ts).slice(11, 16));
      ok(id === 'M12' ? 'M17' : id === 'M15' ? 'M18' : 'M20', '多店者在光復（mini）19:10 按' + (ty === 'in' ? '上班' : '下班') + ' → cap_locked、光復不寫；金山掃描' + (MULTI_ON && id === 'M12' ? '改給寬限不寫（常數 true、已知限制：光復仍擋）' : '寫 19:00（照 38d0340）') + '；19:20 再按仍擋；開頁鎖 19:00',
        [r1.status, m1, gHm(''), MULTI_ON && id === 'M12' ? gHm('mztjs').length === 0 : gHm('mztjs').length >= 1, r2.status, mHm(), s2.cap.locked, s2.cap.sys_hm], ['cap_locked', [], [], true, 'cap_locked', [], true, '19:00']);
      // 常數 true、M17（金山本店排 09–18、同名兩人都沒有 → 金山自己是多店者、本店有班晚超過 30 分）：金山掃描改給寬限、不寫卡（M18／M20 金山同名兩人 → 照 38d0340 仍寫）；
      // 光復（別家店看到那一段）照現狀擋、訊息寫「系統幫你記了下班卡」但其實沒有（設計文件第 6 節已知限制，單元測試 M17 釘住）
    }
    await app.stop(); await g.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
  // ⑨ mini 重啟與名冊副本（#232 驗收第 2 點）：多店者（光復＋金山都在職），08:55 在光復上班、光復班表 09–18，19:05 在光復（mini）開頁。
  //   M22：副本存在磁碟（gDbPath 是檔案，正式就是這樣）——拉過一次後重啟、還沒再拉，引擎從資料庫重建金山名冊 → 判多店 → 照 38d0340 鎖 19:00。
  //   M23（原本記為已知殘餘；relay 8592572〔2026-11-24〕已修）：資料庫裡金山「從沒拉成功過」（新裝、新增店、資料庫被清）→ 引擎不再預建空 roster、沒有 roster 分頁＝讀取失敗 → 照 38d0340 鎖。
  for (const [id, pullJsFirst] of [['M22', true], ['M23', false]]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap10-grace-mini-r-'));
    const JS = { lat: 25.2, lng: 121.6 }, KEY_JS = 'j'.repeat(32);
    const stores = [{ code: '', dir: 'fake-gf', ss: 'SS_GF', lat: GF.lat, lng: GF.lng, radius_m: 20, relayKey: KEY_GF },
      { code: 'mztjs', dir: 'fake-js', ss: 'SS_JS', lat: JS.lat, lng: JS.lng, radius_m: 20, relayKey: KEY_JS }];
    buildGasRoot(REPO, dir, stores); patchSingle(dir, stores);
    let now = T('08:00:00');
    const g = makeFakeGoogle({ gasRoot: dir, stores, now, tokens: { TOK1: SUB1 }, seed: {
      gf: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: SUB1 }],
            events: [{ ts: D + 'T08:55:00+08:00', emp_id: 'E01', type: 'in', lat: GF.lat, lng: GF.lng, distance_m: 0, within_range: true, device_id: 'D1', device_match: true, status: 'ok', accuracy_m: 5 }],
            props: { REQ_BIND_FROM: 'off', REST_CAP_ON: '2' } },
      mztjs: { roster: [{ emp_id: 'B07', name: '測試一', key: 'KB', device_id: 'DB', active: 'TRUE' }], events: [], props: { REQ_BIND_FROM: 'off', REST_CAP_ON: '2' } } } });
    const port = await g.listen(0), base = 'http://127.0.0.1:' + port;
    const cfg = buildConfig({ STORE_GF_URL: base + '/s/gf', STORE_GF_RELAY_KEY: KEY_GF, STORE_MZTJS_URL: base + '/s/mztjs', STORE_MZTJS_RELAY_KEY: KEY_JS,
      LINE_CHANNEL_ID: '2011292256', ADMIN_KEY: ADMIN, G_ENABLED: '1', G_GAS_ROOT: dir },
      [{ code: '', name: '光復', lat: GF.lat, lng: GF.lng, radius_m: 20, gas_dir: 'fake-gf' }, { code: 'mztjs', name: '金山', lat: JS.lat, lng: JS.lng, radius_m: 20, gas_dir: 'fake-js' }]);
    g.eng.sandbox('').SpreadsheetApp.openById('SS_GF').setSheet('sched_pub', [SP_HEAD, ['', 'T01', 1, JSON.stringify(SCHED), 'op', '']]);
    const gdb = path.join(dir, 'g.db');
    const mk = () => createApp(cfg, { dbPath: ':memory:', gDbPath: gdb, gasRoot: dir, now: () => now, verifyUrl: base + '/line/verify', snapDir: path.join(dir, 'snap'),
      backupDir: path.join(dir, 'bak'), log: () => {}, remoteOpts: { tries: 1, timeoutMs: 5000, echoMs: 10, retryMs: 10 } });
    let app = mk();
    await app.primary.pull('', { full: true }); if (pullJsFirst) await app.primary.pull('mztjs', { full: true });
    await app.primary.setPrimary(true, ['']);
    await app.stop();
    app = mk();   // 重啟：不再拉金山
    now = T('19:05:00'); g.setNow(now); await app.primary.pull('', { sheets: true });
    const s = await app.primary.handleStatus({ store: 'gf', id_token: 'TOK1' });
    ok(id, pullJsFirst ? '重啟後還沒再拉：金山名冊從磁碟重建（不是空的）→ ' + (MULTI_ON ? '多店者本店有班晚超過 30 分 → 給寬限（常數 true）' : '多店者照 38d0340 鎖 19:00') : '金山名冊從沒拉成功過：mini 沒有金山 roster 分頁＝讀取失敗 → 多店者照 38d0340 鎖（relay 8592572 已修，原本的已知殘餘；兩遍相同）',
      [s.cap && s.cap.locked, s.cap && s.cap.grace_hm || null], pullJsFirst ? (MULTI_ON ? [false, '19:00'] : [true, null]) : [true, null]);   // 常數 true：M22 光復本店有班（09–18）、多店者也給寬限（12/15 起）；false＝照 38d0340
    await app.stop(); await g.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
  // ⑩ 跨店補時（2026-11-24）：金山（mztjs，B07）09:00 上班沒打下班、金山班表 09–18；17:30 到光復（E01）上班。光復由 mini 處理。
  //   M24：光復 '3' → mini 開頁用金山的班表把那張補到 17:30 → 19:00 滿 10 → mini 寫光復 19:00、鎖；抄回後金山（Google）掃描不寫。
  //   M25：光復 '1'（38d0340）→ mini 開頁不鎖、不寫（現行缺口）。快速通道那一側有金山的打卡列副本與光復 sched_pub 副本（金山班表在裡面），夠用。
  for (const [id, cap] of [['M24', '3'], ['M25', '1']]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap10-grace-mini-f-'));
    const JS = { lat: 25.2, lng: 121.6 }, KEY_JS = 'j'.repeat(32);
    const stores = [{ code: '', dir: 'fake-gf', ss: 'SS_GF', lat: GF.lat, lng: GF.lng, radius_m: 20, relayKey: KEY_GF },
      { code: 'mztjs', dir: 'fake-js', ss: 'SS_JS', lat: JS.lat, lng: JS.lng, radius_m: 20, relayKey: KEY_JS }];
    buildGasRoot(REPO, dir, stores); patchSingle(dir, stores);
    let now = T('08:00:00');
    const ev = (ts, emp, dev, loc) => ({ ts, emp_id: emp, type: 'in', lat: loc.lat, lng: loc.lng, distance_m: 0, within_range: true, device_id: dev, device_match: true, status: 'ok', accuracy_m: 5 });
    const g = makeFakeGoogle({ gasRoot: dir, stores, now, tokens: { TOK1: SUB1 }, seed: {
      gf: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: SUB1 }], events: [ev(D + 'T17:30:00+08:00', 'E01', 'D1', GF)], props: { REQ_BIND_FROM: 'off', REST_CAP_ON: cap } },
      mztjs: { roster: [{ emp_id: 'B07', name: '測試一', key: 'KB', device_id: 'DB', active: 'TRUE' }], events: [ev(D + 'T09:00:00+08:00', 'B07', 'DB', JS)], props: { REQ_BIND_FROM: 'off', REST_CAP_ON: cap } } } });
    const port = await g.listen(0), base = 'http://127.0.0.1:' + port;
    const cfg = buildConfig({ STORE_GF_URL: base + '/s/gf', STORE_GF_RELAY_KEY: KEY_GF, STORE_MZTJS_URL: base + '/s/mztjs', STORE_MZTJS_RELAY_KEY: KEY_JS,
      LINE_CHANNEL_ID: '2011292256', ADMIN_KEY: ADMIN, G_ENABLED: '1', G_GAS_ROOT: dir },
      [{ code: '', name: '光復', lat: GF.lat, lng: GF.lng, radius_m: 20, gas_dir: 'fake-gf' }, { code: 'mztjs', name: '金山', lat: JS.lat, lng: JS.lng, radius_m: 20, gas_dir: 'fake-js' }]);
    const bSched = { start: '2026-11-01', shifts: SCHED.shifts, rows: [{ emp_id: 'B07', name: '測試一', cells: SCHED.rows[0].cells }] };
    g.eng.sandbox('').SpreadsheetApp.openById('SS_GF').setSheet('sched_pub', [SP_HEAD, ['mztjs', 'T01', 1, JSON.stringify(bSched), 'op', '']]);
    const app = createApp(cfg, { dbPath: ':memory:', gDbPath: ':memory:', gasRoot: dir, now: () => now, verifyUrl: base + '/line/verify', snapDir: path.join(dir, 'snap'),
      backupDir: path.join(dir, 'bak'), log: () => {}, remoteOpts: { tries: 1, timeoutMs: 5000, echoMs: 10, retryMs: 10 } });
    const p = app.primary;
    await p.pull('', { full: true }); await p.pull('mztjs', { full: true }); await p.setPrimary(true, ['']);
    now = T('19:05:00'); g.setNow(now); await p.pull('', { sheets: true }); await p.pull('mztjs', { sheets: true });
    const s = await p.handleStatus({ store: 'gf', id_token: 'TOK1' });
    const mHm = () => p.gs.all('').filter((r) => String(r.data.source || '') === 'system_cap').map((r) => String(r.data.ts).slice(11, 16));
    const m1 = mHm();
    await p.pushAll(); await p.pull('', { full: true }); await p.pull('mztjs', { full: true });
    g.eng.sandbox('mztjs').capSweep();
    const gHm = (c) => g.events(c).filter((e) => String(e.source) === 'system_cap').map((e) => String(e.ts).slice(11, 16));
    ok(id, cap === '3' ? "光復 '3'：mini 開頁補上金山那段 → 鎖 19:00、mini 寫光復 19:00；抄回後光復 Google 一張、金山掃描不寫" : "光復 '1'（38d0340）：mini 開頁不鎖、不寫（現行缺口）",
      [s.cap && s.cap.locked, s.cap && s.cap.sys_hm || null, m1, gHm(''), gHm('mztjs')], cap === '3' ? [true, '19:00', ['19:00'], ['19:00'], []] : [false, null, [], [], []]);
    await app.stop(); await g.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
  // ⑦ 凌晨才刷進跨夜班（審查第一輪第 2 條）：11/20 18:00–02:00、11/21 例假；11/21 00:05 上班，10:20 mini 開頁、Google 掃描
  {
    const w = await setup('2');
    const night = { start: '2026-11-01', shifts: [{ id: 'N', name: '夜', start: '18:00', end: '02:00' }], rows: [{ emp_id: 'E01', name: '測試一', cells: Array.from({ length: 28 }, (_, i) => (i === 19 ? { t: 'W', s: 'N' } : { t: 'R' })) }] };
    const bk = w.gsb.SpreadsheetApp.openById('SS_GF');
    bk.setSheet('sched_pub', [SP_HEAD, ['', 'T01', 1, JSON.stringify(night), 'op', '']]);
    const ev = bk.getSheetByName('events');
    ev.values.length = 1;   // 換掉 setup 的 08:55 上班卡
    ev.appendRow(['2026-11-21T00:05:00+08:00', 'E01', 'in', GF.lat, GF.lng, 0, true, 'D1', true, 'ok', 5]);
    await w.p.pull('', { full: true }); await w.p.setPrimary(true, ['']);
    w.at('2026-11-21T10:20:00+08:00');
    await w.p.pull('', { sheets: true });
    const s = await w.p.handleStatus({ store: 'gf', id_token: 'TOK1' });
    w.gSweep();
    ok('M14', '凌晨跨夜班：mini 開頁不鎖（grace_hm 10:15）、Google 掃描不寫', [s.cap.locked, s.cap.grace_hm || null, w.mCaps(), w.gCaps()], [false, '10:15', [], []]);
    await w.close();
  }
  // ⑧ 快取內容壞（2026-11-23 第二輪驗收擋項 2）：mini 的快取是記憶體 Map、只有程式自己寫；仍驗同一套檢查——把資料塊改壞，mini 開頁重讀、照寬限
  {
    const w = await setup('2');
    w.gSched(true);
    await w.p.pull('', { full: true }); await w.p.setPrimary(true, ['']);
    w.at('19:04:00'); await w.p.pull('', { sheets: true });
    w.at('19:05:00');
    const s1 = await w.status();
    const snap = w.p.engine.cacheSnapshot(''), k = 'capgr1:d:|T01:0', had = snap.has(k);
    if (had) snap.set(k, Object.assign({}, snap.get(k), { v: '{壞' }));
    w.p.engine.cacheRestore('', snap);
    w.at('19:06:00');
    const s2 = await w.status();
    ok('M16', 'mini 快取資料塊改壞：開頁照寬限（不鎖、grace_hm 19:00）、沒有系統卡、快取已重寫', [had, s1.cap.grace_hm, s2.cap.locked, s2.cap.grace_hm, w.mCaps(),
      String((w.p.engine.cacheSnapshot('').get(k) || {}).v || '').startsWith('{"v":1')], [true, '19:00', false, '19:00', [], true]);
    await w.close();
  }
  await multiScenarios();
}

/* ⑪ 多店情境（2026-12-15）：同仁「測試甲」在光復（E01，開頁的店、mini 擋卡）與金山（B07，名字中間有空白）名冊都在職；
 *   11/20 光復 10:53 上、13:34 下、17:52 上，之後沒刷；光復班表沒有他、金山身分 B07 排 11:30–20:30；11/21 01:45 開頁。
 *   取整 11:00–13:30＝2.5 小時＋18:00 起 7.5 小時 → 滿 10＝11/21 01:30，比 20:30 晚 5 小時。
 *   常數 true：mini 開頁不鎖（grace_hm 01:30）、不寫卡；Google 光復掃描也不寫。常數 false：mini 寫 01:30、鎖；Google 掃描也寫 01:30。 */
async function multiWorld(o) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap10-grace-mini-m-'));
  const JS = { lat: 25.2, lng: 121.6 }, KEY_JS = 'j'.repeat(32);
  const stores = [{ code: '', dir: 'fake-gf', ss: 'SS_GF', lat: GF.lat, lng: GF.lng, radius_m: 20, relayKey: KEY_GF },
    { code: 'mztjs', dir: 'fake-js', ss: 'SS_JS', lat: JS.lat, lng: JS.lng, radius_m: 20, relayKey: KEY_JS }];
  buildGasRoot(REPO, dir, stores); patchSingle(dir, stores);
  const NOW = Date.parse('2026-11-21T01:45:00+08:00');
  let now = T('08:00:00');
  const ev = (hm, type) => ({ ts: D + 'T' + hm + ':00+08:00', emp_id: 'E01', type, lat: GF.lat, lng: GF.lng, distance_m: 0, within_range: true, device_id: 'D1', device_match: true, status: 'ok', accuracy_m: 5 });
  const g = makeFakeGoogle({ gasRoot: dir, stores, now, tokens: { TOK1: SUB1 }, seed: {
    gf: { roster: [{ emp_id: 'E01', name: '測試甲', key: 'K1', device_id: 'D1', active: 'TRUE', line_user_id: SUB1 }], events: [ev('10:53', 'in'), ev('13:34', 'out'), ev('17:52', 'in')], props: { REQ_BIND_FROM: 'off', REST_CAP_ON: o.cap || '2' } },
    mztjs: { roster: [{ emp_id: 'B07', name: '測試 甲', key: 'KB', device_id: 'DB', active: 'TRUE' }], events: [], props: { REQ_BIND_FROM: 'off', REST_CAP_ON: o.cap || '2' } } } });
  const port = await g.listen(0), base = 'http://127.0.0.1:' + port;
  const cfg = buildConfig({ STORE_GF_URL: base + '/s/gf', STORE_GF_RELAY_KEY: KEY_GF, STORE_MZTJS_URL: base + '/s/mztjs', STORE_MZTJS_RELAY_KEY: KEY_JS,
    LINE_CHANNEL_ID: '2011292256', ADMIN_KEY: ADMIN, G_ENABLED: '1', G_GAS_ROOT: dir },
    [{ code: '', name: '光復', lat: GF.lat, lng: GF.lng, radius_m: 20, gas_dir: 'fake-gf' }, { code: 'mztjs', name: '金山', lat: JS.lat, lng: JS.lng, radius_m: 20, gas_dir: 'fake-js' }]);
  const cells = (c) => Array.from({ length: 28 }, (_, i) => (i === 19 ? c : { t: 'R' }));
  const bSched = { start: '2026-11-01', shifts: [{ id: 'C', name: '晚', start: '11:30', end: '20:30' }], rows: [{ emp_id: 'B07', name: '測試', cells: cells({ t: 'W', s: 'C' }) }] };
  const aSched = { start: '2026-11-01', shifts: [{ id: 'A', name: '早', start: '09:00', end: '18:00' }], rows: [{ emp_id: 'E01', name: '測試', cells: cells({ t: 'W', s: 'A' }) }] };
  // 光復這期有發布、沒有他的列（實例）；2026-12-15 審查 RARE-1 起「光復這期沒發布」＝判不了（照舊），用 o.ownUnpub 測
  const aOther = { start: '2026-11-01', shifts: [{ id: 'A', name: '早', start: '09:00', end: '18:00' }], rows: [{ emp_id: 'E77', name: '別人', cells: cells({ t: 'W', s: 'A' }) }] };
  const rows = o.noSched ? [SP_HEAD] : [SP_HEAD, ['mztjs', 'T01', 1, JSON.stringify(bSched), 'op', '']].concat(o.ownRaw !== undefined ? [['', 'T01', 1, o.ownRaw, 'op', '']] : o.ownSched ? [['', 'T01', 1, JSON.stringify(aSched), 'op', '']] : o.ownUnpub ? [] : [['', 'T01', 1, JSON.stringify(aOther), 'op', '']]);
  g.eng.sandbox('').SpreadsheetApp.openById('SS_GF').setSheet('sched_pub', rows);
  const app = createApp(cfg, { dbPath: ':memory:', gDbPath: ':memory:', gasRoot: dir, now: () => now, verifyUrl: base + '/line/verify', snapDir: path.join(dir, 'snap'),
    backupDir: path.join(dir, 'bak'), log: () => {}, remoteOpts: { tries: 1, timeoutMs: 5000, echoMs: 10, retryMs: 10 } });
  const p = app.primary;
  await p.pull('', { full: true }); if (o.pullJs !== false) await p.pull('mztjs', { full: true });
  await p.setPrimary(true, ['']);
  now = NOW; g.setNow(now); await p.pull('', { sheets: true }); if (o.pullJs !== false) await p.pull('mztjs', { sheets: true });
  const w = {
    p, g,
    status: async () => { try { const s = await p.handleStatus({ store: 'gf', id_token: 'TOK1' }); return { ok: true, s }; } catch (e) { return { ok: false, err: String(e && e.message || e) }; } },
    mCaps: () => p.gs.all('').filter((r) => String(r.data.source || '') === 'system_cap').map((r) => String(r.data.ts).slice(11, 16)),
    gCaps: () => g.events('').filter((e) => String(e.source) === 'system_cap').map((e) => String(e.ts).slice(11, 16)),
    gSweep: () => g.eng.sandbox('').capSweep(),
    close: async () => { await app.stop(); await g.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
  return w;
}
async function multiScenarios() {
  // M26 多店者、班排在金山身分
  { const w = await multiWorld({}); const r = await w.status(); w.gSweep();
    ok('M26', '多店者（光復、金山名冊都在職）、光復沒排、金山身分排 11:30–20:30：mini 開頁、Google 光復掃描 → ' + (MULTI_ON ? '都不寫卡、grace_hm 01:30' : '照現狀都寫 01:30 卡、鎖'),
      [r.ok, r.s && r.s.cap && r.s.cap.locked, r.s && r.s.cap && (r.s.cap.grace_hm || r.s.cap.sys_hm) || null, w.mCaps(), w.gCaps()],
      MULTI_ON ? [true, false, '01:30', [], []] : [true, true, '01:30', ['01:30'], ['01:30']]);
    await w.close(); }
  // M26b 光復這期沒發布（sched_pub 只有金山那列）→ 分不出沒發布與快取遺失＝判不了 → 兩遍都照舊收卡（2026-12-15 審查 RARE-1）
  { const w = await multiWorld({ ownUnpub: true }); const r = await w.status(); w.gSweep();
    ok('M26b', '多店者、光復這期沒發布（只有金山身分有班）：判不了 → mini 開頁、Google 掃描都照舊寫 01:30（兩遍相同）',
      [r.ok, r.s && r.s.cap && r.s.cap.locked, r.s && r.s.cap && r.s.cap.sys_hm || null, w.mCaps(), w.gCaps()], [true, true, '01:30', ['01:30'], ['01:30']]);
    await w.close(); }
  // M32 本店（光復）班表損壞、金山身分確定有班（11:30–20:30）：判不了 → 不借金山的班 → 兩遍都照舊（2026-12-15 審查 RARE-1）
  {
    const cells28 = (over) => Array.from({ length: 28 }, (_, i) => (Object.prototype.hasOwnProperty.call(over || {}, i) ? over[i] : { t: 'R' }));
    const raw = (row) => JSON.stringify({ start: '2026-11-01', shifts: [{ id: 'A', name: '早', start: '09:00', end: '18:00' }], rows: [row] });
    const BAD = [
      ['M32a', '光復那一列缺 cells', raw({ emp_id: 'E01', name: '測試' })],
      ['M32b', '光復那一列 cells 截短到 5 格（11/20 那一天不在）', raw({ emp_id: 'E01', name: '測試', cells: cells28().slice(0, 5) })],
      ['M32c', '光復那一天的格子是 null', raw({ emp_id: 'E01', name: '測試', cells: cells28({ 19: null }) })],
      ['M32d', '光復那一天的格子 t 不認得', raw({ emp_id: 'E01', name: '測試', cells: cells28({ 19: { t: 'X' } }) })],
      ['M32e', '光復那一期的發布資料 JSON 壞掉', '{"start":"2026-11-01","rows":[{"emp_id":"E01"'],
    ];
    for (const [id, label, ownRaw] of BAD) {
      const w = await multiWorld({ ownRaw }); const r = await w.status(); w.gSweep();
      ok(id, label + '、金山身分有班：判不了 → mini 開頁、Google 掃描都照舊寫 01:30、鎖（兩遍相同）',
        [r.ok, r.s && r.s.cap && r.s.cap.locked, r.s && r.s.cap && r.s.cap.sys_hm || null, w.mCaps(), w.gCaps()], [true, true, '01:30', ['01:30'], ['01:30']]);
      await w.close();
    }
  }
  // M33 同一次判斷先失敗後成功 → 照舊（RARE-3）：注入只失敗第一次、之後都正常（對照＝M26：不注入就給寬限）
  for (const [id, label, inject] of [
    ['M33a', '本店班表第一次讀取（capGraceSched_）丟錯', (sb) => { const o = sb.capGraceSched_; let n = 0; sb.capGraceSched_ = function (alias, p, ck) { if (!ck && n++ === 0) throw new Error('讀班表逾時（第一次）'); return o.apply(this, arguments); }; return () => n; }],
    ['M33b', '第一次打不開光復試算表（capGraceLoad_ 轉成 null）', (sb) => { const o = sb.capGraceLoad_; let n = 0; sb.capGraceLoad_ = function (ck) {
      if ((!ck || ck === 'capgr1:') && n++ === 0) { const sa = sb.SpreadsheetApp; sb.SpreadsheetApp = Object.assign({}, sa, { openById: () => { throw new Error('打不開（第一次）'); } }); try { return o.apply(this, arguments); } finally { sb.SpreadsheetApp = sa; } }
      return o.apply(this, arguments); }; return () => n; }],
    ['M33c', '名冊第一次開表失敗（capGraceRosterRead_ 內部 openById 丟錯、失敗記進同次執行記憶）', (sb) => { const o = sb.capGraceRosterRead_; let n = 0; sb.capGraceRosterRead_ = function () {
      if (n++ === 0) { const sa = sb.SpreadsheetApp; sb.SpreadsheetApp = Object.assign({}, sa, { openById: () => { throw new Error('打不開（第一次）'); } }); try { return o.apply(this, arguments); } finally { sb.SpreadsheetApp = sa; } }
      return o.apply(this, arguments); }; return () => n; }],
  ]) {
    const w = await multiWorld({}); const sb = w.p.engine.sandbox('');
    const hits = inject(sb);
    const r = await w.status();
    ok(id, label + '、之後都成功：mini 開頁不丟例外、照舊寫 01:30、鎖（兩遍相同；常數 true 時注入有被呼叫到）',
      [r.ok, r.s && r.s.cap && r.s.cap.locked, r.s && r.s.cap && r.s.cap.sys_hm || null, w.mCaps(), MULTI_ON ? hits() > 0 : true], [true, true, '01:30', ['01:30'], true]);
    await w.close();
  }
  // M27 金山副本沒拉到（mini 引擎裡沒有金山的 roster 分頁）→ 讀取失敗 → 不丟例外、照舊收卡（Google 那邊有金山名冊，兩邊不一致的窗口＝既有，這裡只看 mini）
  { const w = await multiWorld({ pullJs: false }); const r = await w.status();
    ok('M27', '金山副本沒拉到（mini 沒有金山 roster）：mini 開頁不丟例外、照舊寫 01:30、鎖（兩遍相同）', [r.ok, r.s && r.s.cap && r.s.cap.locked, r.s && r.s.cap && r.s.cap.sys_hm || null, w.mCaps()], [true, true, '01:30', ['01:30']]);
    await w.close(); }
  // M28 名冊讀取失敗：capGraceRosterIds_（多店這條的入口）、capGraceRosterRead_（試算表那一層）各丟錯一次
  for (const [id, fn] of [['M28a', 'capGraceRosterIds_'], ['M28b', 'capGraceRosterRead_']]) {
    const w = await multiWorld({}); const sb = w.p.engine.sandbox('');
    if (typeof sb[fn] !== 'function') throw new Error('mini 引擎沒有 ' + fn);
    let hits = 0; sb[fn] = function () { hits++; throw new Error('讀取失敗（測試注入）'); };
    const r = await w.status();
    ok(id, fn + ' 丟錯：mini 開頁不丟例外、照舊寫 01:30、鎖（兩遍相同；常數 true 時注入有被呼叫到）', [r.ok, r.s && r.s.cap && r.s.cap.locked, r.s && r.s.cap && r.s.cap.sys_hm || null, w.mCaps(), MULTI_ON ? hits > 0 : true], [true, true, '01:30', ['01:30'], true]);
    await w.close(); }
  // M29 班表完全讀不到（sched_pub 只有表頭）→ 照舊
  { const w = await multiWorld({ noSched: true }); const r = await w.status();
    ok('M29', '光復 sched_pub 沒有任何班表：多店也照舊寫 01:30、鎖（兩遍相同）', [r.ok, r.s && r.s.cap && r.s.cap.locked, r.s && r.s.cap && r.s.cap.sys_hm || null, w.mCaps()], [true, true, '01:30', ['01:30']]);
    await w.close(); }
  // M30 本店（光復）有排 09:00–18:00、多店者 → 用本店的班（晚超過 30 分）
  { const w = await multiWorld({ ownSched: true }); const r = await w.status();
    ok('M30', '多店者、光復自己排 09:00–18:00（金山也有班）：' + (MULTI_ON ? '用本店的班 → 給寬限（不寫、grace_hm 01:30）' : '照現狀寫 01:30、鎖'),
      [r.ok, r.s && r.s.cap && r.s.cap.locked, r.s && r.s.cap && (r.s.cap.grace_hm || r.s.cap.sys_hm) || null, w.mCaps()], MULTI_ON ? [true, false, '01:30', []] : [true, true, '01:30', ['01:30']]);
    await w.close(); }
  // M31 REST_CAP_ON '4'／'1'（寬限關或多店閘）：兩遍都照現狀
  for (const [id, cap] of [['M31a', '4'], ['M31b', '1']]) {
    const w = await multiWorld({ cap }); const r = await w.status();
    ok(id, "REST_CAP_ON '" + cap + "'：多店者照現狀寫 01:30、鎖（兩遍相同）", [r.ok, r.s && r.s.cap && r.s.cap.locked, r.s && r.s.cap && r.s.cap.sys_hm || null, w.mCaps()], [true, true, '01:30', ['01:30']]);
    await w.close(); }
}

(async () => {
  await main(false);
  await main(true);
  const bad = out.filter((x) => !x).length;
  console.log('\n── 小計（常數 false、true 各一遍）：相符 ' + (out.length - bad) + '、不符 ' + bad + ' ──');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
