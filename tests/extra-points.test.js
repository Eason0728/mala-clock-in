/* 額外打卡點（2026-12-03，央廚第二打卡點）：一個單位可以有原點以外的打卡點，規則跟原點完全一樣。
 * 驗四件事：
 *   A. 沒有額外點的店：後端 handleClock、打卡頁挑店（clock-line-core.js）、LINE 挑店（LineHub.gs）回傳跟改動前（凍結在 helpers/extra-points-ref.js）一模一樣
 *   B. 有額外點的店：邊界案例（原點、新點、兩點之間、半徑邊界內外、誤差大、沒定位、別家店附近、設定壞掉）
 *   C. 三處的「格式檢查」（Code.gs clockExtraPoints_、clock-line-core.js extraPoints 逐案相同；LineHub.gs lineHubExtraPoints_ 另有三條比較嚴的規則，逐條寫明）
 *   D. 隨機 2400 個位置：後端判定、打卡頁挑店、LINE 挑店三者結論一致
 * 2026-12-28 補進主線：後端照央廚線上版（radius_m 寫 null 用店半徑、沒有半徑上限）；LineHub 在 PR 382 已是加嚴版，兩邊差異在 C 組固定下來，
 * 哪天統一了 C-02 會紅，屆時一起改。
 * 座標：店家表取自 tools/stores.json（輸出不印座標）；新點是主管給的央廚第二打卡點；名冊一律假名。 */
'use strict';
const path = require('path');
const { make, T, check, done } = require('./helpers/gs-sandbox');
const core = require(path.join(__dirname, '..', 'clock-line-core.js'));
const REF = require('./helpers/extra-points-ref.js');
const STORES = require(path.join(__dirname, '..', 'tools', 'stores.json')).map((s) => { const o = Object.assign({}, s); delete o.extra_points; return o; });   // 改動前的店家表（央廚的額外點由各測試自己加）

const CF = STORES.find((s) => s.code === 'cf');
const NEW = { name: '央廚第二打卡點', lat: 24.226006126221623, lng: 120.5732824970065, radius_m: CF.radius_m };
const M_LAT = 6371000 * Math.PI / 180;
const off = (p, m, deg) => {   // 從 p 往 deg 方位走 m 公尺（小距離近似；判定用的是真的球面距離）
  const a = deg * Math.PI / 180;
  return { lat: p.lat + (m * Math.cos(a)) / M_LAT, lng: p.lng + (m * Math.sin(a)) / (M_LAT * Math.cos(p.lat * Math.PI / 180)) };
};
const north = (p, m) => ({ lat: p.lat + m / M_LAT, lng: p.lng });
const ME = { emp_id: 'CF01', name: '測試甲', key: 'K1', device_id: 'D1', active: 'TRUE' };
let rs = 20261203;
const rnd = () => { rs = (rs + 0x6D2B79F5) >>> 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pickOne = (a) => a[Math.floor(rnd() * a.length)];

/** 後端：同一個沙盒反覆打卡；每次清空打卡紀錄、時間往後 30 小時（避開 10 分鐘鎖與交替防呆） */
function backend(config) {
  const m = make({ now: T('2026-12-04T09:00:00'), self: { roster: [ME], events: [] }, config: Object.assign({ STORE_LAT: CF.lat, STORE_LNG: CF.lng, RADIUS_M: CF.radius_m }, config || {}), hub: true });
  if (!config || !('EXTRA_POINTS' in config)) m.run('delete CONFIG.EXTRA_POINTS;');
  return {
    m,
    clock(body) {
      m.self.sh.events.values.length = 1;
      m.advance(30 * 3600000);
      return m.sb.handleClock(Object.assign({ key: 'K1', type: 'in', device_id: 'D1' }, body));
    },
  };
}
const fixOf = (p, acc) => ({ lat: p.lat, lng: p.lng, accuracy_m: acc });
const bodyOf = (p, acc) => Object.assign({ lat: p.lat, lng: p.lng }, acc === undefined ? {} : { accuracy: acc });
const storesWith = (pts) => STORES.map((s) => (s.code === 'cf' ? Object.assign({}, s, { extra_points: pts }) : s));

console.log('════ A. 沒有額外點＝跟改動前一模一樣 ════');
{
  const B = backend();   // CONFIG 沒有 EXTRA_POINTS
  const B2 = backend({ EXTRA_POINTS: [] });   // 空陣列
  const hub = B.m.sb;
  let nB = 0, dB = 0, nCore = 0, dCore = 0, nHub = 0, dHub = 0, ex = null;
  for (let i = 0; i < 2000; i++) {
    const base = pickOne(STORES);
    const dist = pickOne([rnd() * 60, base.radius_m + (rnd() - 0.5) * 4, base.radius_m + 100 + (rnd() - 0.5) * 4, rnd() * 400, rnd() * 5000, 0]);
    const p = off(base, dist, rnd() * 360);
    const acc = pickOne([undefined, null, '', 'abc', -3, 0, rnd() * 30, rnd() * 250, 100, 100 + rnd() * 50, 2000]);
    const numAcc = typeof acc === 'number' ? acc : undefined;
    // 打卡頁挑店、LINE 挑店（九家店，原樣的店家表）
    const a1 = JSON.stringify(core.pickStore(fixOf(p, numAcc), STORES)), r1 = JSON.stringify(REF.pickStore(fixOf(p, numAcc), STORES));
    nCore++; if (a1 !== r1) { dCore++; ex = ex || ['core', i]; }
    const a2 = JSON.stringify(hub.lineHubPickStore_(fixOf(p, numAcc), STORES)), r2 = JSON.stringify(REF.lineHubPickStore_(fixOf(p, numAcc), STORES));
    nHub++; if (a2 !== r2) { dHub++; ex = ex || ['hub', i]; }
    // 後端（以央廚 CONFIG 判；隨機位置大多在別家，沒關係：比的是判定與記錄的距離）
    if (i % 4 === 0) {
      const body = bodyOf(p, acc);
      if (i % 40 === 0) { body.lat = pickOne(['', null, 'abc', undefined]); }
      const ref = REF.oldBackendRange(hub.haversineM, { STORE_LAT: CF.lat, STORE_LNG: CF.lng, RADIUS_M: CF.radius_m }, body);
      [B, B2].forEach((bb) => {
        const r = bb.clock(body);
        const row = bb.m.self.sh.events.values[1];
        const got = JSON.stringify([r.distance_m, r.within_range, r.status === 'ok' || r.status === 'rejected_out_of_range', row[5], row[6]]);
        const want = JSON.stringify([ref.distance_m, ref.within_range, true, ref.distance_m, ref.within_range]);
        nB++; if (got !== want) { dB++; ex = ex || ['backend', i, got, want]; }
      });
    }
  }
  check('A-01', '打卡頁挑店：' + nCore + ' 組隨機位置，回傳與改動前不同的組數', dCore, 0);
  check('A-02', 'LINE 挑店：' + nHub + ' 組隨機位置，回傳與改動前不同的組數', dHub, 0);
  check('A-03', '後端（CONFIG 沒有 EXTRA_POINTS／空陣列）：' + nB + ' 次打卡，距離與範圍判定（回應＋寫進 events 的兩欄）與改動前不同的次數', dB, 0, ex ? JSON.stringify(ex) : '');
}

console.log('\n════ B. 央廚加一個額外點：邊界案例 ════');
{
  const B = backend({ EXTRA_POINTS: [NEW] });
  const hub = B.m.sb;
  const ST = storesWith([NEW]);
  const run = (p, acc) => {
    const r = B.clock(bodyOf(p, acc));
    const c = core.pickStore(fixOf(p, typeof acc === 'number' ? acc : undefined), ST);
    const h = hub.lineHubPickStore_(fixOf(p, typeof acc === 'number' ? acc : undefined), ST);
    return { be: r.status, d: r.distance_m, core: c.status === 'ok' ? c.store.code : c.status, hub: h.status === 'ok' ? h.store.code : h.status };
  };
  const r0 = run(CF);
  check('B-01', '站在央廚原點 → 三處都是央廚、距離 0', [r0.be, r0.d, r0.core, r0.hub], ['ok', 0, 'cf', 'cf']);
  const r1 = run(NEW);
  check('B-02', '站在新點 → 三處都是央廚、距離記最近點（0）', [r1.be, r1.d, r1.core, r1.hub], ['ok', 0, 'cf', 'cf']);
  const mid = { lat: (CF.lat + NEW.lat) / 2, lng: (CF.lng + NEW.lng) / 2 };
  const r2 = run(mid, 30);
  check('B-03', '兩點正中間（各約 9 公里）→ 三處都不在範圍；距離記最近點（約 9 公里）', [r2.be, r2.core, r2.hub, r2.d > 8900 && r2.d < 9100], ['rejected_out_of_range', 'none', 'none', true]);
  // 半徑邊界（沒有誤差）：距離正好 50.0 過、50.1 不過（四捨五入到 0.1 公尺後比）
  const r3 = run(north(NEW, 49.96)), r4 = run(north(NEW, 50.06));
  check('B-04', '新點北方 50.0 公尺（沒回報誤差）→ 在範圍內', [r3.be, r3.d, r3.core, r3.hub], ['ok', 50, 'cf', 'cf']);
  check('B-05', '新點北方 50.1 公尺（沒回報誤差）→ 不在範圍', [r4.be, r4.d, r4.core, r4.hub], ['rejected_out_of_range', 50.1, 'none', 'none']);
  // 誤差折抵：120 公尺、誤差 70 → 50 過；誤差 69.9 → 50.1 不過；誤差 2000 只抵 100
  const p120 = north(NEW, 119.98);
  check('B-06', '新點 120 公尺、誤差 70 → 在範圍內（扣 70 剛好 50）', Object.values(run(p120, 70)), ['ok', 120, 'cf', 'cf']);
  check('B-07', '新點 120 公尺、誤差 69.9 → 不在範圍', Object.values(run(p120, 69.9)), ['rejected_out_of_range', 120, 'none', 'none']);
  const p200 = north(NEW, 200);
  check('B-08', '新點 200 公尺、誤差 2000（只抵 100）→ 不在範圍', [run(p200, 2000).be, run(p200, 2000).core], ['rejected_out_of_range', 'none']);
  const p150 = north(NEW, 149.98);
  check('B-09', '新點 150 公尺、誤差 2000（抵 100 剩 50）→ 在範圍內', [run(p150, 2000).be, run(p150, 2000).core, run(p150, 2000).hub], ['ok', 'cf', 'cf']);
  // 沒有定位
  const noFix = B.clock({ lat: '', lng: '' });
  check('B-10', '沒有定位（座標空白）→ 後端照舊判超出範圍、距離記不出來', [noFix.status, noFix.within_range, isFinite(noFix.distance_m)], ['rejected_out_of_range', false, false]);
  check('B-11', '沒有定位 → 兩處挑店都說抓不到定位', [core.pickStore({}, ST).status, hub.lineHubPickStore_({ lat: NaN, lng: NaN }, ST).status], ['no_fix', 'no_fix']);
  // 別家店附近
  const mc = STORES.find((s) => s.code === 'mztmc');
  const r5 = run(off(mc, 10, 45), 10);
  check('B-12', '站在美村店內 → 兩處挑店都是美村（不是央廚）；央廚後端判不在範圍', [r5.core, r5.hub, r5.be], ['mztmc', 'mztmc', 'rejected_out_of_range']);
  const otherOk = STORES.filter((s) => s.code !== 'cf').every((s) => { const p = off(s, 5, 90); return core.pickStore(fixOf(p, 5), ST).store.code === s.code && hub.lineHubPickStore_(fixOf(p, 5), ST).store.code === s.code; });
  check('B-13', '其他八家各站店內 5 公尺 → 挑店結果還是那家店', otherOk, true);
  // 不在任何範圍時，最近的店與距離
  const far = north(NEW, 800), fc = core.pickStore(fixOf(far, 10), ST);
  check('B-14', '新點北方 800 公尺 → 「最近的是 鼎兆元 中央廚房，約 800 公尺」（距離用最近那個點；字句不變）', [fc.status, fc.nearest.name, fc.distance_m, !!fc.nearest_point], ['none', CF.name, 800, true]);
  const okc = core.pickStore(fixOf(NEW, 5), ST);
  check('B-15', '挑到新點時回傳帶 point（地圖圈畫在新點），店還是央廚', [okc.store.code, okc.point.name, okc.point.radius_m], ['cf', NEW.name, NEW.radius_m]);
  const okm = core.pickStore(fixOf(CF, 5), ST);
  check('B-16', '挑到央廚原點時不帶 point（跟以前一樣）', ['point' in okm, 'nearest_point' in core.pickStore(fixOf(north(CF, 900), 5), ST)], [false, false]);
  // 同一家店兩個點都在範圍內＝只算一家（不會變「分不出在哪一家」）
  const near = { name: 'x', lat: north(CF, 30).lat, lng: CF.lng, radius_m: 50 };
  const STn = storesWith([near]), between = north(CF, 15);
  check('B-17', '同一家店兩點相距 30 公尺、站在中間 → 挑到央廚一次（不是 ambiguous）', [core.pickStore(fixOf(between, 5), STn).status, hub.lineHubPickStore_(fixOf(between, 5), STn).status], ['ok', 'ok']);
  // radius_m 沒寫＝用店家半徑
  const B3 = backend({ EXTRA_POINTS: [{ name: 'n', lat: NEW.lat, lng: NEW.lng }] });
  const ST3 = storesWith([{ name: 'n', lat: NEW.lat, lng: NEW.lng }]);
  check('B-18', '額外點沒寫半徑 → 用央廚半徑（49.9 過、50.1 不過）', [B3.clock(bodyOf(north(NEW, 49.9))).status, B3.clock(bodyOf(north(NEW, 50.1))).status, core.pickStore(fixOf(north(NEW, 49.9)), ST3).status, core.pickStore(fixOf(north(NEW, 50.1)), ST3).status], ['ok', 'rejected_out_of_range', 'ok', 'none']);
  // radius_m 寫 null＝用店家半徑（央廚線上版；LineHub 較嚴，見 C-02）
  const nul = { name: 'n', lat: NEW.lat, lng: NEW.lng, radius_m: null };
  const B4 = backend({ EXTRA_POINTS: [nul] });
  const ST4 = storesWith([nul]);
  check('B-20', '額外點 radius_m 寫 null → 後端與打卡頁用央廚半徑（49.9 過、50.1 不過）', [B4.clock(bodyOf(north(NEW, 49.9))).status, B4.clock(bodyOf(north(NEW, 50.1))).status, core.pickStore(fixOf(north(NEW, 49.9)), ST4).status, core.pickStore(fixOf(north(NEW, 50.1)), ST4).status], ['ok', 'rejected_out_of_range', 'ok', 'none']);
  // QR 打卡用原點座標：不受影響
  check('B-19', 'QR 打卡的座標（原點、誤差 0）→ 距離 0、在範圍內', [B.clock({ lat: CF.lat, lng: CF.lng, accuracy: 0 }).status], ['ok']);
}

console.log('\n════ B2. 設定壞掉：只略過那個點，原點照常（整家店不能打不了卡） ════');
{
  const bads = [
    ['不是陣列（字串）', 'abc'], ['不是陣列（物件）', { lat: NEW.lat, lng: NEW.lng }], ['空陣列', []], ['null', null],
    ['陣列裡是 null', [null]], ['座標是字串', [{ name: 'a', lat: String(NEW.lat), lng: String(NEW.lng), radius_m: 50 }]],
    ['少經度', [{ name: 'a', lat: NEW.lat, radius_m: 50 }]], ['緯度超出範圍', [{ name: 'a', lat: 124.2, lng: NEW.lng, radius_m: 50 }]],
    ['半徑負數', [{ name: 'a', lat: NEW.lat, lng: NEW.lng, radius_m: -5 }]], ['半徑是字串', [{ name: 'a', lat: NEW.lat, lng: NEW.lng, radius_m: '50' }]],
    ['半徑 0', [{ name: 'a', lat: NEW.lat, lng: NEW.lng, radius_m: 0 }]], ['座標 NaN', [{ name: 'a', lat: NaN, lng: NEW.lng }]],
  ];
  bads.forEach(([label, v], i) => {
    const cfg = { EXTRA_POINTS: v };
    const B = backend(cfg);
    if (Number.isNaN((v && v[0] && v[0].lat))) B.m.run('CONFIG.EXTRA_POINTS = [{ name: "a", lat: NaN, lng: ' + NEW.lng + ' }];');   // JSON 傳不了 NaN
    const ST = STORES.map((s) => (s.code === 'cf' ? Object.assign({}, s, { extra_points: v }) : s));
    const atMain = [B.clock(bodyOf(off(CF, 20, 30), 10)).status, core.pickStore(fixOf(off(CF, 20, 30), 10), ST).status, B.m.sb.lineHubPickStore_(fixOf(off(CF, 20, 30), 10), ST).status];
    const atNew = [B.clock(bodyOf(NEW, 10)).status, core.pickStore(fixOf(NEW, 10), ST).status];
    check('B2-' + String(i + 1).padStart(2, '0'), label + ' → 原點照常可打、新點不算（壞的點被略過）', [atMain, atNew], [['ok', 'ok', 'ok'], ['rejected_out_of_range', 'none']]);
  });
  // 一個壞、一個好：好的照常
  const mix = [{ name: 'bad', lat: 'x', lng: 1 }, NEW];
  const B = backend({ EXTRA_POINTS: mix });
  check('B2-20', '清單一個壞、一個好 → 好的那個點照常可打', [B.clock(bodyOf(NEW, 10)).status, core.pickStore(fixOf(NEW, 10), storesWith(mix)).store.code], ['ok', 'cf']);
}

console.log('\n════ C. 三處格式檢查逐案相同 ════');
{
  const m = make({ hub: true, self: { roster: [], events: [] }, config: { RADIUS_M: 50 } });
  const cases = [undefined, null, 'x', 5, {}, [], [null], [1], ['a'], [{}], [{ lat: 1 }], [{ lat: 1, lng: 2 }], [{ lat: 1, lng: 2, radius_m: 30, name: 'p' }],
    [{ lat: -90, lng: 180 }], [{ lat: 90.0001, lng: 0 }], [{ lat: 0, lng: -180.5 }], [{ lat: 1, lng: 2, radius_m: null }], [{ lat: 1, lng: 2, radius_m: 0 }],
    [{ lat: 1, lng: 2, radius_m: -1 }], [{ lat: 1, lng: 2, radius_m: '9' }], [{ lat: '1', lng: 2 }], [{ lat: true, lng: 2 }], [{ lat: 1, lng: 2, name: 7 }],
    [{ lat: 1, lng: 2 }, { lat: 'bad' }, { lat: 3, lng: 4, radius_m: 9 }], [{ lat: 1, lng: 2, radius_m: 1e9 }]];
  // LineHub 比後端嚴的三條（PR 382 進主線的版本）：radius_m 寫 null 略過、半徑超過 200 公尺略過、name 不是字串＝空字串
  const hubExpect = (c) => (Array.isArray(c) ? c : [])
    .filter((p) => !(p && typeof p === 'object' && (p.radius_m === null || p.radius_m > 200)))
    .map((p) => (p && typeof p === 'object' && 'name' in p && typeof p.name !== 'string' ? Object.assign({}, p, { name: '' }) : p));
  let diff = 0, diffHub = 0, known = 0;
  cases.forEach((c) => {
    const put = (v) => { m.sb.__epCase = v === undefined ? undefined : JSON.parse(JSON.stringify(v)); return JSON.stringify(m.run('CONFIG.EXTRA_POINTS = __epCase; clockExtraPoints_()')); };
    const be = put(c);
    const co = JSON.stringify(core.extraPoints({ radius_m: 50, extra_points: c }));
    const hb = JSON.stringify(m.sb.lineHubExtraPoints_({ radius_m: 50, extra_points: c }));
    if (be !== co) { diff++; console.log('  後端≠打卡頁：' + JSON.stringify(c) + ' → ' + be + ' / ' + co); }
    if (hb !== be) known++;
    const want = put(hubExpect(c));
    if (hb !== want) { diffHub++; console.log('  LineHub 有清單外的差異：' + JSON.stringify(c) + ' → ' + hb + ' / ' + want); }
  });
  check('C-01', cases.length + ' 種設定寫法：後端、打卡頁的格式檢查結果不同的數目', diff, 0);
  check('C-02', 'LineHub 與後端的差異只來自那三條（清單外差異數；實際不同的寫法數＝null 半徑、非字串 name、超大半徑各 1）', [diffHub, known], [0, 3]);
}

console.log('\n════ D. 隨機 2400 個位置：後端、打卡頁、LINE 挑店三者一致 ════');
{
  const B = backend({ EXTRA_POINTS: [NEW] });
  const ST = storesWith([NEW]);
  const mc = STORES.find((s) => s.code === 'mztmc');
  let n = 0, bad = 0, okN = 0, outN = 0, edge = 0, ex = null;
  for (let i = 0; i < 2400; i++) {
    const base = pickOne([CF, NEW, NEW, CF, mc]);
    const dist = pickOne([rnd() * 50, 50 + (rnd() - 0.5) * 2, 150 + (rnd() - 0.5) * 2, rnd() * 300, rnd() * 3000]);
    const p = off(base, dist, rnd() * 360);
    const acc = pickOne([undefined, 0, rnd() * 20, rnd() * 150, 100, 2000]);
    const r = B.clock(bodyOf(p, acc));
    const c = core.pickStore(fixOf(p, acc), ST), h = B.m.sb.lineHubPickStore_(fixOf(p, acc), ST);
    const be = r.status === 'ok', co = c.status === 'ok' && c.store.code === 'cf', hb = h.status === 'ok' && h.store.code === 'cf';
    n++; if (be) okN++; else outN++;
    if (be !== co || be !== hb) { bad++; ex = ex || { i, be, co: c.status, hb: h.status }; }
    if (be && co && Math.abs(c.distance_m - r.distance_m) > 0.11) { bad++; ex = ex || { i, d: [c.distance_m, r.distance_m] }; }
    if (base === mc && c.status === 'ok' && c.store.code === 'mztmc') edge++;
  }
  check('D-01', n + ' 個位置（在範圍 ' + okN + '、不在 ' + outN + '、其中美村店內 ' + edge + '）：三者結論不一致的數目', bad, 0, ex ? JSON.stringify(ex) : '');
  check('D-02', '兩種結論都要夠多（各 ≥ 300）', okN >= 300 && outN >= 300, true);
}
done();
