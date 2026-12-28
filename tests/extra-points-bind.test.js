/* 額外打卡點（2026-12-05）：未綁定央廚 LINE 的人，在央廚「第二打卡點」第一次綁定、第一次打卡（PR 289 的 LineHub.gs＋光復 LineHubConfig 店家表要帶 cf 的 extra_points）。
 * 九店世界（helpers/gs-world.js，真的 Code.gs／Liff.gs／LineHub.gs 整檔載入）：
 *   ① 光復店家表有 cf 額外點：在新點輸入全名 → 綁定成功（光復挑到 cf、寫進央廚名冊 line_user_id）→ 在新點打卡成功
 *   ② 光復店家表沒有 cf 額外點（＝服務中現況，只換 LineHub.js 不換店家表）→ 挑不到店、回 not_at_store（綁定框到不了）
 *   ③ 改動前的 LineHub 挑店（helpers/extra-points-ref.js）就算店家表有額外點也挑不到＝要換 LineHub.js 才行
 *   ④ 央廚原點的綁定流程不受影響（原點綁定跟以前一樣）
 * 名冊、LINE 帳號全部假的；座標取自 tools/stores.json。 */
'use strict';
const path = require('path');
const { check, done } = require('./helpers/gs-sandbox');
const { buildWorld, R, STORES } = require('./helpers/gs-world');
const REF = require('./helpers/extra-points-ref.js');
const FULL = require(path.join(__dirname, '..', 'tools', 'stores.json'));
const CFX = FULL.find((s) => s.code === 'cf');
if (!CFX.extra_points || !CFX.extra_points.length) throw new Error('tools/stores.json 的 cf 沒有 extra_points，這支測試要先有');
const P = CFX.extra_points[0];
const fixP = { lat: P.lat, lng: P.lng, accuracy: 10 };
const fixO = { lat: CFX.lat, lng: CFX.lng, accuracy: 10 };

function world(withHubExtra) {
  const w = buildWorld({ rosters: { cf: [R({ emp_id: 'CF01', name: '測試甲', key: 'K1' })] } });
  // 打卡頁、央廚後端、光復店家表三處都帶額外點（光復店家表可選擇不帶＝服務中現況）
  w.stores.cf.run('CONFIG.EXTRA_POINTS = ' + JSON.stringify(CFX.extra_points) + ';');
  if (withHubExtra) w.hub.sb.LINE_HUB_STORES_CONFIG.filter((s) => s.code === 'cf')[0].extra_points = CFX.extra_points;
  return w;
}
const bound = (w) => w.roster('cf')[0].line_user_id;

console.log('\n════ 新點第一次綁定 ════');
{
  const w = world(true);
  const open = w.hubPost(Object.assign({ action: 'line_hub_status', id_token: 'TOK_U1' }, fixP));
  check('Q-01', '新點開頁（沒綁過）→ 光復挑到央廚、請輸入全名（not_bound，不是 out_of_range）', [open.ok, open.result && open.result.code, open.result && open.result.store_name], [true, 'not_bound', CFX.name]);
  const b = w.bind('TOK_U1', fixP, '測試甲');
  check('Q-02', '新點輸入全名 → 綁定成功（央廚名冊寫進 line_user_id）', [b.first.ok, b.first.store_name, bound(w)], [true, CFX.name, 'U1']);
  // 打卡頁：用真的 clock-line-core.js 挑店（店家表帶額外點，跟 clock-line.html 內建的一樣），再打央廚後端 liff_punch
  const pg = w.Core.pickStore({ lat: P.lat, lng: P.lng, accuracy_m: 10 }, STORES.map((s) => (s.code === 'cf' ? Object.assign({}, s, { extra_points: CFX.extra_points }) : s)));
  const ct = w.post(pg.store.code, Object.assign({ action: 'liff_punch', id_token: 'TOK_U1', type: 'in' }, fixP));
  check('Q-03', '綁定後在新點打卡 → 打卡頁挑到央廚、央廚後端收卡', [pg.status, pg.store.code, ct.ok], ['ok', 'cf', true]);
  check('Q-04', '央廚事件表多一筆、距離是數字', [w.events('cf').length, typeof w.events('cf')[0].distance_m], [1, 'number']);
}
console.log('\n════ 光復店家表沒帶額外點（服務中現況）＝綁定框到不了 ════');
{
  const w = world(false);
  const open = w.hubPost(Object.assign({ action: 'line_hub_status', id_token: 'TOK_U1' }, fixP));
  const b = w.bind('TOK_U1', fixP, '測試甲');
  check('Q-10', '光復店家表沒有 cf 額外點：新點開頁 → out_of_range；輸入全名 → not_at_store；央廚名冊沒綁', [open.result && open.result.code, b.first.error, bound(w)], ['out_of_range', 'not_at_store', '']);
}
console.log('\n════ 改動前的 LineHub 挑店（凍結版）就算有店家表也挑不到新點 ════');
{
  const ST = STORES.map((s) => (s.code === 'cf' ? Object.assign({}, s, { extra_points: CFX.extra_points }) : s));
  const old = REF.lineHubPickStore_({ lat: P.lat, lng: P.lng, accuracy_m: 10 }, ST);
  check('Q-20', '改動前的 lineHubPickStore_ 在新點 → none（要換 LineHub.js 才認得）', old.status, 'none');
}
console.log('\n════ 央廚原點綁定不受影響 ════');
{
  const w = world(true);
  const b = w.bind('TOK_U1', fixO, '測試甲');
  check('Q-30', '原點輸入全名 → 綁定成功', [b.first.ok, b.first.store_name, bound(w)], [true, CFX.name, 'U1']);
}
done();
