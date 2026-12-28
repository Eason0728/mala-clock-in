// 光復 LineHub.gs 挑店認得額外打卡點（LineHubConfig 店家表的 extra_points；挑店規則同打卡頁 clock-line-core.js）。
// 只測光復這一段；央廚後端 handleClock 的額外點在 PR 289。座標取自 tools/stores.json，其他全是假資料。
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const core = require(ROOT + '/clock-line-core.js');
const STORES = require(ROOT + '/tools/stores.json');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(ROOT + '/apps-script/LineHub.gs', 'utf8'), ctx);

const CF = STORES.find((s) => s.code === 'cf');
const P = CF.extra_points[0];
const north = (p, m) => ({ lat: p.lat + m / 111195, lng: p.lng });
const hub = (p, acc) => ctx.lineHubPickStore_({ lat: p.lat, lng: p.lng, accuracy_m: acc }, STORES);
const page = (p, acc) => core.pickStore({ lat: p.lat, lng: p.lng, accuracy_m: acc }, STORES);
const brief = (r) => [r.status, r.store && r.store.code, r.nearest && r.nearest.code, r.distance_m,
  r.point && r.point.name, r.nearest_point && r.nearest_point.name];
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓ ' + name); };

ok('央廚原點與第二點都挑到央廚；第二點帶出 point', () => {
  assert.strictEqual(hub(CF, 10).store.code, 'cf');
  assert.strictEqual(hub(CF, 10).point, undefined);
  assert.strictEqual(hub(P, 10).store.code, 'cf');
  assert.strictEqual(hub(P, 10).point.name, P.name);
});
ok('離兩點都遠 → none，nearest 是央廚、距離取最近的點', () => {
  const r = hub(north(P, 2000), 10);
  assert.deepStrictEqual([r.status, r.nearest.code, r.distance_m, r.nearest_point.name], ['none', 'cf', 2000, P.name]);
});
ok('跟打卡頁挑店結果一致（各點周邊、各種定位誤差）', () => {
  const anchors = STORES.concat([P]);
  for (const a of anchors) for (const m of [0, 30, 49, 55, 60, 149, 155, 2000]) for (const acc of [undefined, 10, 100, 5000]) {
    const p = north(a, m);
    assert.deepStrictEqual(brief(hub(p, acc)), brief(page(p, acc)), (a.code || a.name) + ' +' + m + ' acc ' + acc);
  }
});
ok('沒有 extra_points 的店家表：第二點照舊挑不到，回傳不多欄位', () => {
  const plain = STORES.map((s) => { const o = Object.assign({}, s); delete o.extra_points; return o; });
  const r = ctx.lineHubPickStore_({ lat: P.lat, lng: P.lng, accuracy_m: 10 }, plain);
  assert.strictEqual(r.status, 'none');
  assert.deepStrictEqual(Object.keys(r), ['status', 'nearest', 'distance_m']);
});
ok('壞掉的額外點略過、原點照常', () => {
  const bad = [null, { lat: '24', lng: 120 }, { lat: P.lat, lng: P.lng, radius_m: null }, { lat: P.lat, lng: P.lng, radius_m: 201 }];
  const list = [Object.assign({}, CF, { extra_points: bad })];
  assert.strictEqual(ctx.lineHubPickStore_({ lat: P.lat, lng: P.lng, accuracy_m: 10 }, list).status, 'none');
  assert.strictEqual(ctx.lineHubPickStore_({ lat: CF.lat, lng: CF.lng, accuracy_m: 10 }, list).status, 'ok');
});
ok('打卡畫面狀態與失敗畫面的地圖座標用最近那個點，店名照舊', () => {
  ctx.lineHubStores_ = () => STORES;
  ctx.lineHubSS_ = () => ({});
  ctx.lineHubSheetRows_ = () => [{ line_user_id: 'U1', name: '測試甲', emp_id: 'CF01' }];
  ctx.lineHubActive_ = () => true;
  ctx.liffEvents_ = () => [];
  ctx.liffStatusSince_ = () => 0;
  ctx.verifyLineIdToken_ = () => 'U1';
  ctx.lineHubThrottled_ = () => false;
  ctx.lineHubGuard_ = () => ({});
  ctx.normShiftTime = (v) => v || '';
  ctx.Utilities = { formatDate: () => '2026-12-28' };
  const s = ctx.handleLineHubStatus_({ lat: P.lat, lng: P.lng, accuracy: 10 }).store;
  assert.deepStrictEqual([s.code, s.name, s.lat, s.lng], ['cf', CF.name, P.lat, P.lng]);
  const far = north(P, 2000);
  const f = ctx.handleLineHubStatus_({ lat: far.lat, lng: far.lng, accuracy: 10 }).result;
  assert.deepStrictEqual([f.code, f.nearest.name, f.nearest.lat, f.nearest.lng], ['out_of_range', CF.name, P.lat, P.lng]);
});
console.log(n + ' 項全部通過');
