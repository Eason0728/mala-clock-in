/* 額外打卡點（2026-12-03，央廚第二打卡點）打卡頁部分：clock-line-core.js pickStore 與 clock-line.html 店家表。
 * 後端（Code.gs handleClock）、LINE 挑店（LineHub.gs）、三方一致另見 tests/extra-points.test.js（feat/extra-clock-points）。
 * 只用 tools/stores.json（輸出不印座標）；新點是主管給的央廚第二打卡點。 */
'use strict';
const fs = require('fs'), path = require('path');
const { check, done } = require('./helpers/gs-sandbox');
const core = require(path.join(__dirname, '..', 'clock-line-core.js'));
const REF = require('./helpers/extra-points-ref.js');
const STORES = require(path.join(__dirname, '..', 'tools', 'stores.json'));
const PLAIN = STORES.map((s) => { const o = Object.assign({}, s); delete o.extra_points; return o; });   // 改動前的店家表（沒有額外點）
const CF = STORES.find((s) => s.code === 'cf');
const NEW = { name: '央廚第二打卡點', lat: 24.226006126221623, lng: 120.5732824970065, radius_m: CF.radius_m };
const M_LAT = 6371000 * Math.PI / 180;
const off = (p, m, deg) => { const a = deg * Math.PI / 180; return { lat: p.lat + (m * Math.cos(a)) / M_LAT, lng: p.lng + (m * Math.sin(a)) / (M_LAT * Math.cos(p.lat * Math.PI / 180)) }; };
const north = (p, m) => ({ lat: p.lat + m / M_LAT, lng: p.lng });
const fx = (p, acc) => ({ lat: p.lat, lng: p.lng, accuracy_m: acc });
let rs = 1203;
const rnd = () => { rs = (rs + 0x6D2B79F5) >>> 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pickOne = (a) => a[Math.floor(rnd() * a.length)];

console.log('════ 店家表 ════');
check('P-01', 'tools/stores.json：只有央廚有 extra_points，內容是主管給的那一點、半徑＝央廚半徑', [STORES.filter((s) => s.extra_points).map((s) => s.code), CF.extra_points], [['cf'], [NEW]]);
const html = fs.readFileSync(path.join(__dirname, '..', 'clock-line.html'), 'utf8');
const block = /var STORES = (\[[\s\S]*?\n  \]);/.exec(html)[1];
const pageStores = JSON.parse(block);
check('P-02', 'clock-line.html 的 STORES：央廚那列帶同一個額外點，其他八家沒有這欄', [pageStores.find((s) => s.code === 'cf').extra_points, pageStores.filter((s) => 'extra_points' in s).length], [[NEW], 1]);

console.log('\n════ 沒有額外點的店：挑店結果跟改動前一模一樣 ════');
{
  let diff = 0, n = 0;
  for (let i = 0; i < 3000; i++) {
    const base = pickOne(STORES);
    const p = off(base, pickOne([rnd() * 60, base.radius_m + (rnd() - 0.5) * 4, base.radius_m + 100 + (rnd() - 0.5) * 4, rnd() * 400, rnd() * 5000, 0]), rnd() * 360);
    const acc = pickOne([undefined, null, -3, 0, rnd() * 30, rnd() * 250, 100, 2000]);
    n++;
    if (JSON.stringify(core.pickStore(fx(p, acc), PLAIN)) !== JSON.stringify(REF.pickStore(fx(p, acc), PLAIN))) diff++;
  }
  check('P-03', '九家原樣店家表、' + n + ' 組隨機位置：回傳跟改動前不同的組數', diff, 0);
  // 加上央廚額外點之後：只要位置不在新點附近（>1 公里），回傳也跟改動前一模一樣
  let diff2 = 0, n2 = 0;
  for (let i = 0; i < 3000; i++) {
    const base = pickOne(PLAIN.filter((s) => s.code !== 'cf'));
    const p = off(base, rnd() * 400, rnd() * 360), acc = pickOne([undefined, 0, rnd() * 150, 2000]);
    n2++;
    if (JSON.stringify(core.pickStore(fx(p, acc), STORES)) !== JSON.stringify(REF.pickStore(fx(p, acc), PLAIN))) diff2++;
  }
  check('P-04', '加了央廚額外點、站在其他八家附近 ' + n2 + ' 組：挑店回傳跟改動前不同的組數', diff2, 0);
}

console.log('\n════ 央廚額外點邊界 ════');
{
  const st = (p, acc) => { const r = core.pickStore(fx(p, acc), STORES); return r.status === 'ok' ? r.store.code : r.status; };
  check('P-10', '原點／新點 → 央廚', [st(CF), st(NEW)], ['cf', 'cf']);
  check('P-11', '兩點正中間（各約 9 公里）→ 不在範圍', st({ lat: (CF.lat + NEW.lat) / 2, lng: (CF.lng + NEW.lng) / 2 }, 30), 'none');
  check('P-12', '新點 50.0／50.1 公尺（沒回報誤差）→ 過／不過', [st(north(NEW, 49.96)), st(north(NEW, 50.06))], ['cf', 'none']);
  check('P-13', '新點 120 公尺、誤差 70／69.9 → 過／不過', [st(north(NEW, 119.98), 70), st(north(NEW, 119.98), 69.9)], ['cf', 'none']);
  check('P-14', '新點 150／200 公尺、誤差 2000（只抵 100）→ 過／不過', [st(north(NEW, 149.98), 2000), st(north(NEW, 200), 2000)], ['cf', 'none']);
  check('P-15', '沒有定位 → no_fix', core.pickStore({}, STORES).status, 'no_fix');
  const r = core.pickStore(fx(NEW, 5), STORES), r0 = core.pickStore(fx(CF, 5), STORES);
  check('P-16', '挑到新點：店＝央廚、帶 point（地圖圈）；挑到原點：不帶 point', [r.store.code, r.point && r.point.name, 'point' in r0], ['cf', NEW.name, false]);
  const far = core.pickStore(fx(north(NEW, 800), 10), STORES);
  check('P-17', '新點北方 800 公尺 → 「最近的是 鼎兆元 中央廚房，約 800 公尺」（字句不變、距離用最近點）', [far.status, far.nearest.name, far.distance_m], ['none', CF.name, 800]);
  const bad = ['abc', null, [], [null], [{ lat: '24.2', lng: 120.5 }], [{ lat: NEW.lat, lng: NEW.lng, radius_m: -1 }], [{ lat: 124, lng: NEW.lng }]];
  const okMain = bad.every((v) => { const S = PLAIN.map((s) => (s.code === 'cf' ? Object.assign({}, s, { extra_points: v }) : s)); return core.pickStore(fx(off(CF, 20, 30), 10), S).status === 'ok' && core.pickStore(fx(NEW, 10), S).status === 'none'; });
  check('P-18', '額外點設定壞掉（' + bad.length + ' 種）→ 原點照常、新點不算', okMain, true);
}
done();
