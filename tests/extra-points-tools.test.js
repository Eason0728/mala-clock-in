/* 額外打卡點的兩支工具（2026-12-03）：
 *   tools/set-extra-points.py：只在 CONFIG 的 RADIUS_M 下一行加／換／拿掉 EXTRA_POINTS；光復 LineHubConfig.js 只動那家店的 extra_points；不印設定值
 *   tools/verify-store-backends.py extra_points_problems：設定與 stores.json 一致、有額外點就要新判定
 * 用假的 clasp 資料夾（測試自己建在 tests/.tmp-extra-points，跑完刪掉），假金鑰。 */
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync, spawnSync } = require('child_process');
const { check, done } = require('./helpers/gs-sandbox');
const ROOT = path.join(__dirname, '..');
const TMP = path.join(__dirname, '.tmp-extra-points');
const STORES = require(path.join(ROOT, 'tools', 'stores.json'));
const NEW = { name: '央廚第二打卡點', lat: 24.226006126221623, lng: 120.5732824970065, radius_m: 50 };

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(path.join(TMP, 'gas', 'cf-clock-in'), { recursive: true });
fs.mkdirSync(path.join(TMP, 'gas', 'mala-clock-in'), { recursive: true });
fs.mkdirSync(path.join(TMP, 'repo', 'tools'), { recursive: true });
// 假 repo：stores.json 央廚加額外點；工具從 repo/tools 執行（它讀自己旁邊的 stores.json）
const sj = STORES.map((s) => (s.code === 'cf' ? Object.assign({}, s, { extra_points: [NEW] }) : s));
fs.writeFileSync(path.join(TMP, 'repo', 'tools', 'stores.json'), JSON.stringify(sj, null, 2));
fs.copyFileSync(path.join(ROOT, 'tools', 'set-extra-points.py'), path.join(TMP, 'repo', 'tools', 'set-extra-points.py'));
const CODE = "const CONFIG = {\n  SPREADSHEET_ID: 'FAKE_SS_123',\n  STORE_LAT: 24.1,   // 註解\n  STORE_LNG: 120.7,\n  RADIUS_M: 50,\n  ADMIN_KEY: 'FAKE_SECRET_ADMIN',\n};\nfunction x() { return CONFIG.RADIUS_M; }\n";
const codeFile = path.join(TMP, 'gas', 'cf-clock-in', '程式碼.js');
fs.writeFileSync(codeFile, CODE);
const hubArr = STORES.map((s) => ({ code: s.code, name: s.name, ss_id: 'FAKE_SS_' + (s.code || 'gf'), api: s.api, lat: s.lat, lng: s.lng, radius_m: s.radius_m }));
const HUB = '// 設定\nvar LINE_HUB_STORES_CONFIG = ' + JSON.stringify(hubArr, null, 2) + ';\nvar LINE_HUB_BOT_TOKEN = "FAKE_SECRET_TOKEN";\n';
const hubFile = path.join(TMP, 'gas', 'mala-clock-in', 'LineHubConfig.js');
fs.writeFileSync(hubFile, HUB);
const tool = (...a) => {
  const r = spawnSync('python3', [path.join(TMP, 'repo', 'tools', 'set-extra-points.py')].concat(a), { encoding: 'utf8', env: Object.assign({}, process.env, { GAS_ROOT: path.join(TMP, 'gas') }) });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};
const leak = (s) => /FAKE_SECRET|FAKE_SS|24\.1\b|120\.7\b/.test(s);

try {
  let r = tool('cf');
  check('T-01', '只檢查：說要加一行、檔案沒變、不印設定值', [r.code, /將在 RADIUS_M 下一行加 EXTRA_POINTS（1 個點）/.test(r.out), fs.readFileSync(codeFile, 'utf8') === CODE, leak(r.out)], [0, true, true, false]);
  r = tool('cf', '--apply');
  const after = fs.readFileSync(codeFile, 'utf8');
  const added = after.split('\n').filter((l) => !CODE.split('\n').includes(l));
  check('T-02', '--apply：只多一行 EXTRA_POINTS、位置在 RADIUS_M 下一行、不印設定值', [r.code, added.length, /^  EXTRA_POINTS: \[/.test(added[0] || ''), after.split('\n')[after.split('\n').indexOf('  RADIUS_M: 50,') + 1] === added[0], leak(r.out)], [0, 1, true, true, false]);
  // 加進去的那一行要能被 JS 讀成同樣的點（含後面的註解）
  const cfgVal = new Function(after.replace(/function x[\s\S]*$/, '') + '; return CONFIG.EXTRA_POINTS;')();
  check('T-03', '寫進去的 EXTRA_POINTS 在 JS 裡就是 stores.json 那個點', cfgVal, [NEW]);
  r = tool('cf', '--apply');
  check('T-04', '再跑一次：不用改', [r.code, /不用改/.test(r.out), fs.readFileSync(codeFile, 'utf8') === after], [0, true, true]);
  // verify 的比對函式（從 verify-store-backends.py 取出 extra_points_problems 那段單獨跑）
  const vsrc = fs.readFileSync(path.join(ROOT, 'tools', 'verify-store-backends.py'), 'utf8');
  const fnSrc = vsrc.slice(vsrc.indexOf('EXTRA_LOGIC = ['), vsrc.indexOf('\nSTORES_JSON = '));
  fs.writeFileSync(path.join(TMP, 'vfn.py'), 'import json, re, sys\n' + fnSrc + '\nsrc = open(sys.argv[1], encoding="utf-8").read()\nwant = json.loads(sys.argv[2])\nprint(json.dumps(extra_points_problems(src, want), ensure_ascii=False))\n');
  const vp = (file, want) => JSON.parse(execFileSync('python3', [path.join(TMP, 'vfn.py'), file, JSON.stringify(want)], { encoding: 'utf8' }));
  const p1 = vp(codeFile, [NEW]);
  check('T-05', 'verify：設定一致但程式是舊判定 → 報「要先換新版 程式碼.js」（不印座標）', [p1.length, /舊判定/.test(p1.join()), leak(p1.join())], [1, true, false]);
  const withLogic = path.join(TMP, 'gas', 'cf-clock-in', 'logic.js');
  fs.writeFileSync(withLogic, after + "\nfunction clockExtraPoints_() {\n}\n  (typeof clockExtraPoints_ === 'function' ? clockExtraPoints_() : []).forEach(function (p) {\n");
  check('T-06', 'verify：設定一致＋新判定 → 沒問題', vp(withLogic, [NEW]), []);
  check('T-07', 'verify：stores.json 的半徑不同 → 報不一致', vp(withLogic, [Object.assign({}, NEW, { radius_m: 30 })]).length, 1);
  check('T-08', 'verify：stores.json 沒有額外點、程式碼.js 卻有 → 報錯', vp(withLogic, null).length, 1);
  const oldFile = path.join(TMP, 'gas', 'cf-clock-in', 'old.js');
  fs.writeFileSync(oldFile, CODE);
  fs.writeFileSync(path.join(TMP, 'gas', 'cf-clock-in', 'empty.js'), CODE.replace('  RADIUS_M: 50,\n', '  RADIUS_M: 50,\n  EXTRA_POINTS: [],\n'));
  check('T-09', 'verify：兩邊都沒有（其他八家；舊程式、新程式、寫成空陣列）→ 都沒問題', [vp(oldFile, null), vp((fs.writeFileSync(path.join(TMP, 'gas', 'cf-clock-in', 'newnopts.js'), fs.readFileSync(withLogic, 'utf8').replace(/^\s*EXTRA_POINTS:.*\n/m, '')), path.join(TMP, 'gas', 'cf-clock-in', 'newnopts.js')), null), vp(path.join(TMP, 'gas', 'cf-clock-in', 'empty.js'), null)].map((x) => x.length), [0, 0, 0]);
  r = tool('cf', '--remove', '--apply');
  check('T-10', '--remove --apply：檔案回到原本一模一樣', [r.code, fs.readFileSync(codeFile, 'utf8') === CODE], [0, true]);
  // 光復 LineHubConfig.js
  r = tool('cf', '--hub');
  check('T-11', 'LineHubConfig 只檢查：檔案沒變、不印內容', [r.code, fs.readFileSync(hubFile, 'utf8') === HUB, leak(r.out)], [0, true, false]);
  r = tool('cf', '--hub', '--apply');
  const hub2 = fs.readFileSync(hubFile, 'utf8');
  const arr2 = JSON.parse(/var LINE_HUB_STORES_CONFIG = (\[[\s\S]*?\]);/.exec(hub2)[1]);
  const others = arr2.filter((x) => x.code !== 'cf');
  check('T-12', 'LineHubConfig --apply：只有央廚多 extra_points、其他店與 token 一字不變、不印內容',
    [r.code, arr2.find((x) => x.code === 'cf').extra_points, JSON.stringify(others) === JSON.stringify(hubArr.filter((x) => x.code !== 'cf')), hub2.endsWith('var LINE_HUB_BOT_TOKEN = "FAKE_SECRET_TOKEN";\n'), leak(r.out)],
    [0, [NEW], true, true, false]);
  r = tool('cf', '--hub', '--remove', '--apply');
  check('T-13', 'LineHubConfig --remove --apply：回到原本一模一樣', [r.code, fs.readFileSync(hubFile, 'utf8') === HUB], [0, true]);
  // 設定工具擋壞資料（2026-12-03 審查）：每種寫一次 stores.json、跑只檢查，都要拒絕且不動檔
  const badPts = [['半徑 500', Object.assign({}, NEW, { radius_m: 500 })], ['半徑寫 null', Object.assign({}, NEW, { radius_m: null })],
    ['半徑是布林', Object.assign({}, NEW, { radius_m: true })], ['緯度不在台灣', Object.assign({}, NEW, { lat: 2.4 })], ['經度不在台灣', Object.assign({}, NEW, { lng: 12.05 })],
    ['座標是布林', Object.assign({}, NEW, { lat: true })], ['name 不是字串', Object.assign({}, NEW, { name: 5 })]];
  const sjPath = path.join(TMP, 'repo', 'tools', 'stores.json'), sjKeep = fs.readFileSync(sjPath, 'utf8');
  const refused = badPts.filter(([, pt]) => {
    fs.writeFileSync(sjPath, JSON.stringify(STORES.map((s) => (s.code === 'cf' ? Object.assign({}, s, { extra_points: [pt] }) : s)), null, 2));
    const rr = tool('cf', '--apply');
    return rr.code !== 0 && fs.readFileSync(codeFile, 'utf8') === CODE;
  }).length;
  fs.writeFileSync(sjPath, sjKeep);
  check('T-15', '設定工具：' + badPts.map((x) => x[0]).join('、') + ' 都拒絕、不動檔', refused, badPts.length);
  r = tool('mztmc');
  check('T-14', '沒有 extra_points 的店：工具拒絕（不動檔）', r.code !== 0 && /沒有 extra_points/.test(r.out), true);
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
done();
