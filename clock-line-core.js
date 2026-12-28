/* LINE 打卡頁的挑店規則（2026-10-08，規格 mala-clock-liff/docs/spec.md §3）。
 * 瀏覽器載入後掛在 window.ClockLineCore；node 測試用 require。
 * 有效距離公式必須與各店後端 handleClock 相同：max(0, 距離 − min(誤差, 100))，沒回報誤差＝折抵 0。
 * 兩家以上同時符合＝定位不夠準、分不出來 → 一律擋（ambiguous），不取最近、不猜。 */
(function (root) {
  var ACCURACY_CREDIT_CAP_M = 100;   // 與各店後端 CONFIG 同值；改這裡要一起改後端
  var R = 6371000;

  function distanceM(lat1, lng1, lat2, lng2) {
    var toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // 後端先把距離與誤差各四捨五入到 0.1m 再比（handleClock），這裡照做，邊界才不會差那 0.05m（P1 審查 #8）
  function r1(v) { return Math.round(v * 10) / 10; }
  function effectiveDistance(d, accuracy) {
    var acc = (typeof accuracy === 'number' && isFinite(accuracy) && accuracy >= 0) ? r1(accuracy) : 0;
    return Math.max(0, r1(r1(d) - Math.min(acc, ACCURACY_CREDIT_CAP_M)));   // 相減後再取到 0.1：32.2 − 12.2 才會剛好是 20（2026-11-11 B20，後端同步）
  }

  /* 額外打卡點（2026-12-03，例：央廚第二打卡點）：店家表某一家多一欄 extra_points:[{name,lat,lng,radius_m}]。
     格式正確的點才算；單一點壞掉只略過那一點（原點照常）；radius_m 沒寫＝用那家店的 radius_m（寫了 null 算壞掉）；
     半徑超過 200 公尺略過；name 不是字串＝空字串。
     與後端 Code.gs clockExtraPoints_、LineHub.gs lineHubExtraPoints_、mock/mock_server.py extra_points_of 同一套檢查（快速通道 predict.js 不認額外點）。 */
  function extraPoints(s) {
    var list = s && Array.isArray(s.extra_points) ? s.extra_points : [], out = [];
    list.forEach(function (p) {
      if (!p || typeof p !== 'object') return;
      if (typeof p.lat !== 'number' || typeof p.lng !== 'number' || !isFinite(p.lat) || !isFinite(p.lng)) return;
      if (Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return;
      var r = p.radius_m === undefined ? s.radius_m : p.radius_m;   // 沒寫才用店家半徑；null 算壞掉（同後端）
      if (typeof r !== 'number' || !isFinite(r) || r <= 0 || r > 200) return;   // 半徑上限 200 公尺（同後端）
      out.push({ name: typeof p.name === 'string' ? p.name : '', lat: p.lat, lng: p.lng, radius_m: r });
    });
    return out;
  }

  function pickStore(fix, stores) {
    if (!fix || typeof fix.lat !== 'number' || typeof fix.lng !== 'number' ||
        !isFinite(fix.lat) || !isFinite(fix.lng)) return { status: 'no_fix' };
    var hits = [], nearest = null, nearestD = Infinity, nearestPt = null;
    (stores || []).forEach(function (s) {
      var d = distanceM(fix.lat, fix.lng, s.lat, s.lng);
      var ok = effectiveDistance(d, fix.accuracy_m) <= s.radius_m, pt = null;
      // 額外打卡點：每個點同一條算式，任一點過＝這家店過（同一家店只算一次，不會變成「兩家都符合」）；距離取最近那個點
      extraPoints(s).forEach(function (p) {
        var dp = distanceM(fix.lat, fix.lng, p.lat, p.lng);
        if (effectiveDistance(dp, fix.accuracy_m) <= p.radius_m) ok = true;
        if (dp < d) { d = dp; pt = p; }
      });
      if (d < nearestD) { nearestD = d; nearest = s; nearestPt = pt; }
      if (ok) hits.push({ store: s, d: d, pt: pt });
    });
    var res;
    if (hits.length === 1) {
      res = { status: 'ok', store: hits[0].store, distance_m: Math.round(hits[0].d * 10) / 10 };
      if (hits[0].pt) res.point = hits[0].pt;   // 最近的是額外點才帶（地圖圈畫在這裡）；沒有額外點＝回傳跟以前一模一樣
      return res;
    }
    if (hits.length > 1) return { status: 'ambiguous', candidates: hits.map(function (h) { return h.store.code; }) };
    res = { status: 'none', nearest: nearest, distance_m: nearest ? Math.round(nearestD) : null };
    if (nearestPt) res.nearest_point = nearestPt;
    return res;
  }

  var api = { pickStore: pickStore, distanceM: distanceM, effectiveDistance: effectiveDistance, extraPoints: extraPoints,
              ACCURACY_CREDIT_CAP_M: ACCURACY_CREDIT_CAP_M };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ClockLineCore = api;
})(this);
