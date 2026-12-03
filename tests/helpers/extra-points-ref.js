/* 額外打卡點（2026-12-03）對照用：改動前（afb860c）的挑店／範圍判定原文，凍結在這裡。
 * tests/extra-points.test.js 拿「沒有額外點的店」逐案比對：新版的回傳必須跟這份一模一樣。
 * ⚠ 不要跟著主程式改這份；之後挑店規則真的要改（例如誤差折抵上限），連同這份與比對一起改並寫明原因。 */
'use strict';
var ACCURACY_CREDIT_CAP_M = 100, R = 6371000;
function distanceM(lat1, lng1, lat2, lng2) {
  var toRad = Math.PI / 180;
  var dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad;
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}
function r1(v) { return Math.round(v * 10) / 10; }
function effectiveDistance(d, accuracy) {
  var acc = (typeof accuracy === 'number' && isFinite(accuracy) && accuracy >= 0) ? r1(accuracy) : 0;
  return Math.max(0, r1(r1(d) - Math.min(acc, ACCURACY_CREDIT_CAP_M)));
}
function pickStore(fix, stores) {
  if (!fix || typeof fix.lat !== 'number' || typeof fix.lng !== 'number' ||
      !isFinite(fix.lat) || !isFinite(fix.lng)) return { status: 'no_fix' };
  var hits = [], nearest = null, nearestD = Infinity;
  (stores || []).forEach(function (s) {
    var d = distanceM(fix.lat, fix.lng, s.lat, s.lng);
    if (d < nearestD) { nearestD = d; nearest = s; }
    if (effectiveDistance(d, fix.accuracy_m) <= s.radius_m) hits.push({ store: s, d: d });
  });
  if (hits.length === 1) return { status: 'ok', store: hits[0].store, distance_m: Math.round(hits[0].d * 10) / 10 };
  if (hits.length > 1) return { status: 'ambiguous', candidates: hits.map(function (h) { return h.store.code; }) };
  return { status: 'none', nearest: nearest, distance_m: nearest ? Math.round(nearestD) : null };
}

var LINE_HUB_ACC_CAP_M = 100;
function lineHubDistanceM_(lat1, lng1, lat2, lng2) {
  var toRad = Math.PI / 180, R = 6371000;
  var dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad;
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}
function lineHubPickStore_(fix, stores) {
  if (!fix || typeof fix.lat !== 'number' || typeof fix.lng !== 'number' ||
      !isFinite(fix.lat) || !isFinite(fix.lng)) return { status: 'no_fix' };
  var r1 = function (v) { return Math.round(v * 10) / 10; };
  var acc = (typeof fix.accuracy_m === 'number' && isFinite(fix.accuracy_m) && fix.accuracy_m >= 0) ? r1(fix.accuracy_m) : 0;
  var hits = [], nearest = null, nearestD = Infinity;
  (stores || []).forEach(function (s) {
    if (typeof s.lat !== 'number') return;
    var d = lineHubDistanceM_(fix.lat, fix.lng, s.lat, s.lng);
    if (d < nearestD) { nearestD = d; nearest = s; }
    if (Math.max(0, r1(r1(d) - Math.min(acc, LINE_HUB_ACC_CAP_M))) <= s.radius_m) hits.push({ store: s, d: d });   // 相減後再取到 0.1（B20，同 Code.gs handleClock）
  });
  if (hits.length === 1) return { status: 'ok', store: hits[0].store, distance_m: Math.round(hits[0].d * 10) / 10 };
  if (hits.length > 1) return { status: 'ambiguous', candidates: hits.map(function (h) { return h.store.code; }) };
  return { status: 'none', nearest: nearest, distance_m: nearest ? Math.round(nearestD) : null };
}

/** 改動前 Code.gs handleClock 的範圍判定（795–806 行原文邏輯）：回 {distance_m, within_range}。haversineM 用主程式同一支（沒改）。 */
function oldBackendRange(haversineM, cfg, body) {
  var lat = parseFloat(body.lat), lng = parseFloat(body.lng);
  var distanceM = Math.round(haversineM(cfg.STORE_LAT, cfg.STORE_LNG, lat, lng) * 10) / 10;
  var rawAccuracy = parseFloat(body.accuracy);
  var accuracyM = isFinite(rawAccuracy) && rawAccuracy >= 0 ? Math.round(rawAccuracy * 10) / 10 : '';
  var accuracyCredit = accuracyM === '' ? 0 : Math.min(accuracyM, 100);
  var effectiveDistanceM = Math.max(0, Math.round((distanceM - accuracyCredit) * 10) / 10);
  return { distance_m: distanceM, within_range: effectiveDistanceM <= cfg.RADIUS_M };
}
module.exports = { pickStore: pickStore, lineHubPickStore_: lineHubPickStore_, oldBackendRange: oldBackendRange };
