// 出差單蓋住卡差（2026-12-07 主管）：純函式，不碰畫面。判斷正本在打卡端（apps-script/Requests.gs reqBindCheck_ 叫同一段 tripCoverLeft_），
// 營運系統畫面只顯示打卡端回來的卡（mgr_approve_check 有卡被蓋掉時帶 cards＋trip_cover:1）；這份給示範後端（web/js/mock.js）與對照測試用。
// 下面 <trip-cover v1> 那一段跟 Requests.gs 逐字相同：test/server/trip-cover.test.js 與 mala-clock-in tests/trip-cover-diff-reason.test.js 釘同一個 sha256，
// 改了要兩邊一起改（mala-clock-in 的凍結副本 tests/fixtures/storeops-trip-cover.js 也要換成這份）。
/* <trip-cover v1> 出差單蓋住卡差（2026-12-07 主管：打卡跟核定的差距整段落在這位同仁已核准的出差單時段裡＝已說明，不用選原因）。
   這一段在打卡端 apps-script/Requests.gs 與營運系統 web/modules/duty/trip-cover.js 逐字相同，兩邊測試都釘同一個 sha256；改一邊要同步另一邊。
   cards：reqCardDiffs_／cardDiffs 算出來的卡 [{side, card:'HH:MM', core:'HH:MM', min}]。
   reqs：這位同仁這天的申請 [{kind, status, start:'HH:MM', end:'HH:MM'}]（本店＋別家都可以放）；只認 kind＝trip、status＝approved、起訖都有而且不一樣。
   差距＝卡和核定邊界之間那一段（取近的方向，同 cardLabel 的早／晚）；整段落在出差時段裡才拿掉那張卡，多張出差單相連可以接起來（剛好相接也算）。
   出差單結束比開始早＝跨午夜（加一天）；每段出差另放前一天、後一天各一份比，跨夜班的卡也對得到。
   卡的分鐘數（min）跟卡與核定兩個時間對不起來（差超過 1 分，例：差超過 12 小時）＝照舊要原因。只拿掉卡，不改卡的內容；回新的陣列，照原順序。 */
function tripCoverLeft_(cards, reqs) {
  var mm = function (s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s == null ? '' : s).trim());
    if (!m) return null;
    var h = Number(m[1]), n = Number(m[2]);
    return h < 24 && n < 60 ? h * 60 + n : null;
  };
  var sp = [];
  (reqs || []).forEach(function (r) {
    if (!r || r.kind !== 'trip' || r.status !== 'approved') return;
    var a = mm(r.start), b = mm(r.end);
    if (a == null || b == null || a === b) return;
    if (b < a) b += 1440;
    [-1440, 0, 1440].forEach(function (k) { sp.push([a + k, b + k]); });
  });
  var list = (cards || []).slice();
  if (!sp.length) return list;
  sp.sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; });
  var un = [];
  sp.forEach(function (x) {
    var l = un.length ? un[un.length - 1] : null;
    if (l && x[0] <= l[1]) { if (x[1] > l[1]) l[1] = x[1]; } else un.push([x[0], x[1]]);
  });
  return list.filter(function (c) {
    var k = c ? mm(c.card) : null, e = c ? mm(c.core) : null;
    if (k == null || e == null) return true;
    var d = ((k - e + 720) % 1440 + 1440) % 1440 - 720, len = Math.abs(d), n = Number(c.min);
    if (!(len > 0) || !isFinite(n) || Math.abs(n - len) > 1) return true;
    var lo = d < 0 ? k : e, hi = lo + len;
    return !un.some(function (u) { return u[0] <= lo && hi <= u[1]; });
  });
}
/* </trip-cover v1> */

export const tripCoverLeft = tripCoverLeft_;
