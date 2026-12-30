/* 額外打卡點三處統一（2026-12-28）：後端 Code.gs、光復 LINE 入口 LineHub.gs、打卡頁 clock-line-core.js（外加本機模擬 mock/mock_server.py）。
 *   S. 同一批輸入（正常點、各種壞半徑、壞座標、怪名稱、整個欄位壞掉）：收下哪些點完全相同；任何壞資料都不丟例外、主打卡點照常
 *   C. 央廚現行設定（tools/stores.json 的 cf：原點＋第二打卡點半徑 50）：改動前後在 24,000 個固定亂數位置逐筆相同
 *      改動前＝daf41fb（三處統一之前的主線）：後端只把 clockExtraPoints_ 換回舊的那支、打卡頁整支用舊的 clock-line-core.js
 * 座標取自 tools/stores.json（輸出不印座標）；名冊一律假名。 */
'use strict';
const path = require('path'), vm = require('vm'), cp = require('child_process');
const { make, T, R, check, done } = require('./helpers/gs-sandbox');
const ROOT = path.join(__dirname, '..');
const core = require(path.join(ROOT, 'clock-line-core.js'));
const STORES = require(path.join(ROOT, 'tools', 'stores.json'));
const CF = STORES.find((s) => s.code === 'cf');
const P = CF.extra_points[0];
const BASE = 'daf41fb';
const gitShow = (f) => cp.execFileSync('git', ['show', BASE + ':' + f], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const M_LAT = 6371000 * Math.PI / 180;
const off = (p, m, deg) => { const a = deg * Math.PI / 180; return { lat: p.lat + (m * Math.cos(a)) / M_LAT, lng: p.lng + (m * Math.sin(a)) / (M_LAT * Math.cos(p.lat * Math.PI / 180)) }; };
const ME = { emp_id: 'CF01', name: '測試甲', key: 'K1', device_id: 'D1', active: 'TRUE' };

function backend(patch) {
  const m = make({ now: T('2026-12-04T09:00:00'), self: { roster: [ME], events: [] }, config: { STORE_LAT: CF.lat, STORE_LNG: CF.lng, RADIUS_M: CF.radius_m }, hub: true });
  if (patch) m.run(patch);
  return {
    m,
    set(v) { m.sb.__ep = v; m.run('CONFIG.EXTRA_POINTS = __ep;'); },   // 直接塞物件：NaN、Infinity、{toString:null} 才傳得進去
    clock(body) { m.self.sh.events.values.length = 1; m.advance(30 * 3600000); return m.sb.handleClock(Object.assign({ key: 'K1', type: 'in', device_id: 'D1' }, body)); },
  };
}
const attempt = (fn) => { try { return fn(); } catch (e) { return 'THROW ' + e.message; } };

console.log('════ S. 同一批壞資料：三處收下的點相同、不丟例外、主打卡點照常 ════');
{
  const ok = { name: '第二點', lat: P.lat, lng: P.lng, radius_m: 50 };
  const w = (o) => Object.assign({}, ok, o);
  const noR = { name: '沒寫半徑', lat: P.lat, lng: P.lng };
  const weirdName = { toString: null };
  // [說明, 整個 extra_points 欄位, 應收下的點數]
  const inputs = [
    ['正常點', [ok], 1], ['沒寫半徑（用店家半徑）', [noR], 1], ['半徑 200（上限）', [w({ radius_m: 200 })], 1],
    ['半徑 0', [w({ radius_m: 0 })], 0], ['半徑負數', [w({ radius_m: -5 })], 0], ['半徑 null', [w({ radius_m: null })], 0],
    ['半徑 200.01', [w({ radius_m: 200.01 })], 0], ['半徑 201', [w({ radius_m: 201 })], 0], ['半徑 99999', [w({ radius_m: 99999 })], 0],
    ['半徑字串', [w({ radius_m: '50' })], 0], ['半徑布林', [w({ radius_m: true })], 0], ['半徑 NaN', [w({ radius_m: NaN })], 0],
    ['半徑 Infinity', [w({ radius_m: Infinity })], 0], ['半徑是怪物件', [w({ radius_m: { toString: null } })], 0],
    ['座標字串', [w({ lat: String(P.lat), lng: String(P.lng) })], 0], ['緯度 NaN', [w({ lat: NaN })], 0], ['經度 Infinity', [w({ lng: Infinity })], 0],
    ['座標 null', [w({ lat: null })], 0], ['座標超出範圍', [w({ lat: 124 })], 0], ['少經度', [{ name: 'a', lat: P.lat, radius_m: 50 }], 0],
    ['name 是物件', [w({ name: { a: 1 } })], 1], ['name 是 {"toString":null}', [w({ name: weirdName })], 1], ['name 是數字', [w({ name: 7 })], 1],
    ['name 是陣列', [w({ name: ['x'] })], 1], ['沒寫 name', [{ lat: P.lat, lng: P.lng, radius_m: 50 }], 1],
    ['元素是 null／數字／字串／布林／陣列', [null, 1, 'a', true, []], 0], ['元素是 {"toString":null}', [{ toString: null }], 0],
    ['壞的夾好的', [null, w({ radius_m: 201 }), ok, w({ lat: 'x' })], 1],
    ['整個欄位是字串', 'abc', 0], ['整個欄位是 null', null, 0], ['整個欄位是物件', ok, 0], ['整個欄位是 {"toString":null}', { toString: null }, 0],
    ['整個欄位是數字', 5, 0], ['整個欄位沒寫', undefined, 0], ['空陣列', [], 0],
  ];
  const B = backend();
  let diff = 0, wrongCount = 0, threw = 0, mainBlocked = 0;
  const jsOut = [];
  inputs.forEach(([label, v, n]) => {
    B.set(v);
    const be = attempt(() => JSON.stringify(B.m.run('clockExtraPoints_()')));
    const hb = attempt(() => JSON.stringify(B.m.sb.lineHubExtraPoints_({ radius_m: CF.radius_m, extra_points: v })));
    const co = attempt(() => JSON.stringify(core.extraPoints({ radius_m: CF.radius_m, extra_points: v })));
    jsOut.push(hb);
    if (be !== hb || co !== hb) { diff++; console.log('  不同：' + label + ' → ' + be + ' ／ ' + hb + ' ／ ' + co); }
    if (/^THROW/.test(be + '|') || /^THROW/.test(co) || /^THROW/.test(hb)) threw++;
    else if (JSON.parse(hb).length !== n) { wrongCount++; console.log('  收下點數不對：' + label + ' → ' + hb); }
    // 主打卡點（原點旁 20 公尺）三處都要照常打得到
    const at = off(CF, 20, 30);
    const list = [Object.assign({}, CF, { extra_points: v })];
    const fix = { lat: at.lat, lng: at.lng, accuracy_m: 10 };
    const main = [attempt(() => B.clock({ lat: at.lat, lng: at.lng, accuracy: 10 }).status),
      attempt(() => B.m.sb.lineHubPickStore_(fix, list).status), attempt(() => core.pickStore(fix, list).status)];
    if (JSON.stringify(main) !== JSON.stringify(['ok', 'ok', 'ok'])) { mainBlocked++; console.log('  主打卡點受影響：' + label + ' → ' + JSON.stringify(main)); }
  });
  check('S-01', inputs.length + ' 種輸入：後端、打卡頁收下的點跟 LineHub 不同的數目', diff, 0);
  check('S-02', '收下的點數跟預期不同／丟例外的數目', [wrongCount, threw], [0, 0]);
  check('S-03', inputs.length + ' 種輸入下，主打卡點（後端、LineHub、打卡頁）打不到的數目', mainBlocked, 0);

  // 店家半徑本身超過 200、額外點沒寫半徑 → 一樣略過（三處相同）
  B.m.run('CONFIG.RADIUS_M = 300;'); B.set([noR]);
  check('S-04', '店家半徑 300、額外點沒寫半徑 → 三處都略過', [B.m.run('clockExtraPoints_()').length, B.m.sb.lineHubExtraPoints_({ radius_m: 300, extra_points: [noR] }).length, core.extraPoints({ radius_m: 300, extra_points: [noR] }).length], [0, 0, 0]);

  // 本機模擬（Python）：同一批輸入收下的點也要相同（NaN／Infinity 用 Python json 認得的寫法傳）
  const enc = (v) => {
    if (typeof v === 'number') return String(v);
    if (Array.isArray(v)) return '[' + v.map(enc).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).map((k) => JSON.stringify(k) + ':' + enc(v[k])).join(',') + '}';
    return v === undefined ? 'null' : JSON.stringify(v);
  };
  const py = 'import json,sys\nsys.path.insert(0, sys.argv[1])\nimport mock_server as m\n' +
    'print(json.dumps([m.extra_points_of(v, float(sys.argv[2])) for v in json.load(sys.stdin)], ensure_ascii=False))\n';
  const mk = JSON.parse(cp.execFileSync('python3', ['-B', '-c', py, path.join(ROOT, 'mock'), String(CF.radius_m)], { input: enc(inputs.map((x) => x[1])), encoding: 'utf8' }));
  const bad = inputs.filter((x, i) => JSON.stringify(mk[i]) !== jsOut[i]).map((x) => x[0]);
  check('S-05', 'mock_server.py extra_points_of：' + inputs.length + ' 種輸入跟 LineHub 不同的', bad, []);
}

console.log('\n════ C. 央廚現行設定：改動前後逐筆相同 ════');
{
  check('C-00', '現行設定：央廚一個第二打卡點、半徑 50', [CF.extra_points.length, P.radius_m], [1, 50]);
  const oldGs = gitShow('apps-script/Code.gs');
  const oldFn = /^function clockExtraPoints_\(\) \{\n[\s\S]*?\n\}$/m.exec(oldGs)[0];
  check('C-01', '改動前的 clockExtraPoints_ 跟現在不同（真的在比舊版）', R('apps-script/Code.gs').indexOf(oldFn), -1);
  const oldCoreSb = { module: { exports: {} } };
  vm.createContext(oldCoreSb);
  vm.runInContext(gitShow('clock-line-core.js'), oldCoreSb);
  const oldCore = oldCoreSb.module.exports;

  const Bn = backend(), Bo = backend(oldFn);
  Bn.set(CF.extra_points); Bo.set(CF.extra_points);
  let rs = 20261228;
  const rnd = () => { rs = (rs + 0x6D2B79F5) >>> 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const N = 24000;
  let dBe = 0, dCore = 0, dHub = 0, okN = 0, outN = 0, atExtra = 0;
  for (let i = 0; i < N; i++) {
    const base = pick([CF, P, P, CF, pick(STORES)]);
    const p = off(base, pick([rnd() * 60, 50 + (rnd() - 0.5) * 2, 150 + (rnd() - 0.5) * 2, rnd() * 400, rnd() * 5000, 0]), rnd() * 360);
    const acc = pick([undefined, -3, 0, rnd() * 30, rnd() * 150, 100, 2000]);
    const body = Object.assign({ lat: p.lat, lng: p.lng }, acc === undefined ? {} : { accuracy: acc });
    const whole = (bb) => { const r = bb.clock(body); return JSON.stringify([r, bb.m.self.sh.events.values.slice(1)]); };
    const a = whole(Bn), b = whole(Bo);
    if (a !== b) dBe++;
    if (JSON.parse(a)[0].status === 'ok') { okN++; if (base === P) atExtra++; } else outN++;
    const fix = { lat: p.lat, lng: p.lng, accuracy_m: acc };
    const c = core.pickStore(fix, STORES);
    if (JSON.stringify(c) !== JSON.stringify(oldCore.pickStore(fix, STORES))) dCore++;
    // LineHub 這次沒改：拿它當基準，打卡頁的挑店要跟它一致
    const h = Bn.m.sb.lineHubPickStore_(fix, STORES);
    if (h.status !== c.status || (h.store && h.store.code) !== (c.store && c.store.code) || h.distance_m !== c.distance_m) dHub++;
  }
  check('C-02', '後端：' + N + ' 個位置，完整回應＋events 整列與改動前不同的筆數', dBe, 0);
  check('C-03', '打卡頁挑店：' + N + ' 個位置，回傳與改動前不同的筆數', dCore, 0);
  check('C-04', '打卡頁挑店跟 LineHub 不一致的筆數（' + N + ' 個位置）', dHub, 0);
  check('C-05', '樣本夠分散：在範圍 ' + okN + '（其中第二打卡點附近 ' + atExtra + '）、不在範圍 ' + outN, okN >= 3000 && outN >= 3000 && atExtra >= 1000, true);
}
done();
