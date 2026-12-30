/* 額外打卡點（2026-12-03）從 Code.gs 拿掉之後的原始碼：給「Code.gs 跟某個舊基準逐字相同」那幾支測試用。
 * 它們守的是別的功能沒動到 Code.gs；本功能的行為由 tests/extra-points.test.js 守（含「沒有額外點＝跟改動前一模一樣」）。
 * 原始碼裡沒有本功能＝原樣回傳；有但拿不乾淨（原句對不上）就丟錯，不會靜靜放過。 */
'use strict';
module.exports = function stripExtraPoints(src) {
  if (src.indexOf('clockExtraPoints_') < 0) return src;
  // 2026-12-28 收窄（Codex：原本中間用 [\s\S]*?，在額外點迴圈前插一行 withinRange = true; 也照樣拿掉、舊基準測試不會紅）。
  // 現在程式行要逐字相同，只有整行 // 註解（與函式前的說明註解）可以改字；本功能的程式改了，這裡要一起改。
  const lit = (lines) => lines.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\n').join('');
  const COMMENTS = '(?:[ \\t]*//[^\\n]*\\n)*';
  const FN = [
    'function clockExtraPoints_() {',
    "  const list = (typeof CONFIG !== 'undefined' && CONFIG && Array.isArray(CONFIG.EXTRA_POINTS)) ? CONFIG.EXTRA_POINTS : [];",
    '  const out = [];',
    '  list.forEach(function (p) {',
    "    if (!p || typeof p !== 'object') return;",
    "    if (typeof p.lat !== 'number' || typeof p.lng !== 'number' || !isFinite(p.lat) || !isFinite(p.lng)) return;",
    '    if (Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return;',
    '    const r = p.radius_m === undefined ? CONFIG.RADIUS_M : p.radius_m;   // 沒寫才用店家半徑；寫了 null／字串＝當成壞掉',
    "    if (typeof r !== 'number' || !isFinite(r) || r <= 0 || r > 200) return;   // 半徑上限 200 公尺（打錯成 5000 不能讓整個區域都能打卡）",
    "    out.push({ name: typeof p.name === 'string' ? p.name : '', lat: p.lat, lng: p.lng, radius_m: r });   // name 不轉型：怪物件不能讓整家店打不了卡",
    '  });',
    '  return out;',
    '}',
  ];
  // 迴圈每一行：[程式行]；行尾註解是程式行的一部分，一起逐字比
  const LOOP = [
    "  (typeof clockExtraPoints_ === 'function' ? clockExtraPoints_() : []).forEach(function (p) {",
    '    const d = Math.round(haversineM(p.lat, p.lng, lat, lng) * 10) / 10;',
    '    if (Math.max(0, Math.round((d - accuracyCredit) * 10) / 10) <= p.radius_m) withinRange = true;',
    '    if (d < distanceM) distanceM = d;',
    '  });',
  ];
  const rules = [
    [/\n  \/\/ 額外打卡點（2026-12-03，可選；沒有這行＝只有上面的原點）[^\n]*\n  \/\/ 一定要寫成單行 JSON[^\n]*\n  \/\/ EXTRA_POINTS: [^\n]*/, ''],
    [new RegExp('\\n\\n/\\*\\*\\n \\* 額外打卡點（2026-12-03）：CONFIG\\.EXTRA_POINTS(?:(?!\\*/)[^\\n])*\\n(?: \\*(?!/)(?:(?!\\*/)[^\\n])*\\n)* \\*/\\n' + lit(FN)), '\n'],
    [/\n  let distanceM = Math\.round\(haversineM\(CONFIG\.STORE_LAT/, '\n  const distanceM = Math.round(haversineM(CONFIG.STORE_LAT'],
    [new RegExp('\\n  let withinRange = effectiveDistanceM <= CONFIG\\.RADIUS_M;\\n' + COMMENTS + lit(LOOP)), '\n  const withinRange = effectiveDistanceM <= CONFIG.RADIUS_M;\n'],
  ];
  let s = src;
  rules.forEach((r) => { if (!r[0].test(s)) throw new Error('strip-extra-points：找不到要拿掉的句子 ' + r[0]); s = s.replace(r[0], r[1]); });
  if (s.indexOf('clockExtraPoints_') >= 0 || s.indexOf('EXTRA_POINTS') >= 0) throw new Error('strip-extra-points：拿不乾淨');
  return s;
};
