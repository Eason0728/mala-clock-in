// 作廢同步（fix/revoke-clear-mirror，2026-12-03）測試用的「央廚＋總部」世界：
//   兩個（或三個）獨立沙盒＝各自的 Apps Script 專案，各自載入真 Code/Liff/Rest/Requests/DutyFeed＋Mirror.gs。
//   央廚（CF_SS）＝來源、被抄；總部（HQ_SS）＝抄入方，Mirror.gs 每天 04:00 從央廚「拉」；可選第二個抄入方（HQ2_SS）。
//   互開試算表（SpreadsheetApp.openById）拿到對方沙盒「同一份」記憶體試算表。名字、ID、金鑰全部是假的。
// 檔案從 GS_ROOT（預設 repo 根目錄）讀，所以同一組情境可以拿舊版程式碼跑來逐位元組比對。
'use strict';
const vm = require('vm');
const H = require('./gs-sandbox');

const D = '2026-12-01', D2 = '2026-12-02', DA = '2026-11-20';
const NOW = '2026-12-03T10:00:00';
const AP = (date, emp, name, periods, hours, status, at) => [date, emp, name, periods, hours, status, '值班主管', at || '2026-12-02T09:00:00+08:00', '', ''];
const CF_ROSTER = [
  { emp_id: 'CF01', name: '測試一', key: 'K1', active: 'TRUE' },
  { emp_id: 'HQ-01', name: '測試甲', key: 'K3', active: 'TRUE' },
];
const HQ_ROSTER = [
  { emp_id: 'HQ-01', name: '測試甲', key: 'KK1', active: 'FALSE' },   // 總部名冊的 HQ-01 停用（同正式）
  { emp_id: 'HQ-02', name: '測試乙', key: 'KK2', active: 'TRUE' },
];
const CF_AP = [
  AP(DA, 'HQ-01', '測試甲', '', 0, '全天請假', '2026-11-21T09:00:00+08:00'),
  AP(D, 'HQ-01', '測試甲', '', 0, '全天請假'),
  AP(D2, 'HQ-01', '測試甲', '09:00-18:00', 8, '正常', '2026-12-03T09:00:00+08:00'),
  AP(D, 'CF01', '測試一', '09:00-17:00', 8, '正常'),
];
const CF_LV = [[DA, '測試甲', '特休假', 8], [D, '測試甲', '特休假', 8], [D, '測試一', '事假', 2]];
const HQ_AP = [AP(D, 'HQ-02', '測試乙', '09:00-18:00', 9, '正常')];
const HQ_LV = [[D, '測試乙', '事假', 2]];
const REQ_A = { id: 'rA', emp_id: 'HQ-01', name: '測試甲', kind: 'leave', date: D, leave_type: '特休假', hours: 8, reason: '家裡有事' };
const REQ_C = { id: 'rC', emp_id: 'CF01', name: '測試一', kind: 'leave', date: D, leave_type: '事假', hours: 2, reason: '私事' };

/** 計數：每家店每種讀寫各幾次（作廢耗時對照用）。 */
function instrumentBook(bk, tag, cnt) {
  const inc = (k) => { cnt[tag + '.' + k] = (cnt[tag + '.' + k] || 0) + 1; };
  const patch = (sh) => {
    if (!sh || sh.__inst) return sh;
    sh.__inst = true;
    if (!sh.deleteRows) sh.deleteRows = (n, k) => { sh.values.splice(n - 1, k); };   // gs-sandbox 沒有 deleteRows（Mirror.gs 用）
    const wrap = (name, key) => { const f = sh[name]; sh[name] = function () { inc(key || name); return f.apply(sh, arguments); }; };
    wrap('getDataRange'); wrap('appendRow'); wrap('deleteRow'); wrap('deleteRows');
    const gr = sh.getRange;
    sh.getRange = function () {
      const rng = gr.apply(sh, arguments);
      if (typeof arguments[0] === 'string') return rng;
      ['getValues', 'setValues', 'setValue'].forEach((m) => { const f = rng[m]; if (f) rng[m] = function () { inc('range.' + m); return f.apply(rng, arguments); }; });
      return rng;
    };
    return sh;
  };
  Object.keys(bk.sh).forEach((k) => patch(bk.sh[k]));
  const ins = bk.insertSheet;
  bk.insertSheet = (nm) => { inc('insertSheet'); return patch(ins(nm)); };
  return bk;
}

function addReqs(m, list) {
  const HEAD = m.run('REQ_HEADERS_').slice();
  let sh = m.self.sh.requests;
  if (!sh) { sh = m.self.insertSheet('requests'); sh.values.push(HEAD); }
  list.forEach((o) => {
    const x = Object.assign({ created_at: '2026-11-28T10:00:00+08:00', status: 'approved', decided_at: '2026-11-28T11:00:00+08:00', decided_by: '值班主管' }, o);
    sh.values.push(HEAD.map((h) => (x[h] === undefined ? '' : x[h])));
  });
}

/** o: now, cfRoster, hqRoster, cfAp, cfLv, hqAp, hqLv, cfReqs, hqReqs, cfProps, hqProps, sources（總部 MirrorConfig）, targets（央廚 MirrorPushConfig；null＝不放設定檔）,
 *     hq2（true＝多一個抄入方 HQ2_SS）, down（{ss_id:true}＝那份表開不起來）, mirrorFirst（預設 true：先跑一次總部重抄） */
function buildWorld(o) {
  o = o || {};
  const now = H.T(o.now || NOW);
  const cnt = {};
  const mk = (roster, ap, lv, props) => H.make({ now, props: props || {}, self: { roster, approved: ap, leave: lv } });
  const cf = mk(o.cfRoster || CF_ROSTER, o.cfAp || CF_AP, o.cfLv || CF_LV, o.cfProps);
  const hq = mk(o.hqRoster || HQ_ROSTER, o.hqAp || HQ_AP, o.hqLv || HQ_LV, o.hqProps);
  const hq2 = o.hq2 ? mk(o.hqRoster || HQ_ROSTER, o.hqAp || HQ_AP, o.hqLv || HQ_LV, o.hqProps) : null;
  const books = { CF_SS: cf.self, HQ_SS: hq.self };
  if (hq2) books.HQ2_SS = hq2.self;
  instrumentBook(cf.self, 'CF', cnt); instrumentBook(hq.self, 'HQ', cnt); if (hq2) instrumentBook(hq2.self, 'HQ2', cnt);
  const down = o.down || {};
  const MIRROR = H.R('apps-script/Mirror.gs');
  [['CF', cf], ['HQ', hq], ['HQ2', hq2]].forEach(([tag, m]) => {
    if (!m) return;
    m.sb.SpreadsheetApp = {
      openById: (id) => {
        const k = tag + '.openById(' + (id === 'SELF' ? '自己' : id) + ')';
        cnt[k] = (cnt[k] || 0) + 1;
        if (id === 'SELF') return m.self;
        if (down[id]) throw new Error('暫時無法開啟這份試算表');
        if (books[id]) return books[id];
        throw new Error('沒權限：' + id);
      },
      flush: () => {},
    };
    vm.runInContext(MIRROR, m.sb, { filename: 'apps-script/Mirror.gs' });
  });
  const sources = JSON.stringify(o.sources || [{ code: 'CF', ss_id: 'CF_SS', emp_prefix: 'HQ-' }]);
  hq.run('MIRROR_SOURCES = ' + sources + ';');
  if (hq2) hq2.run('MIRROR_SOURCES = ' + sources + ';');
  if (o.targets !== null) cf.run('MIRROR_PUSH_TARGETS = ' + JSON.stringify(o.targets || [{ label: '總部', ss_id: 'HQ_SS', codes: ['CF'], emp_prefix: 'HQ-' }]) + ';');
  addReqs(cf, o.cfReqs || [REQ_A, REQ_C]);
  if (o.hqReqs) addReqs(hq, o.hqReqs);
  const w = { cf, hq, hq2, cnt, books };
  w.mirror = (m) => (m || hq).sb.mirrorCore_(true);
  w.voidAt = (m, id, reason) => m.sb.handleMgrReqVoid_({ mgr_key: 'MK', id: id, reason: reason || '改請別的假' });
  w.sheet = (m, name) => { const sh = m.self.sh[name]; return sh ? sh.values.map((r) => r.slice()) : null; };
  /** 整份試算表快照（所有分頁、所有格）：比對「別的列有沒有被動到」 */
  w.snap = (m) => { const out = {}; Object.keys(m.self.sh).sort().forEach((k) => { out[k] = m.self.sh[k].values.map((r) => r.map((c) => (c === undefined ? '' : c))); }); return out; };
  w.resetCnt = () => { Object.keys(cnt).forEach((k) => delete cnt[k]); };
  if (o.mirrorFirst !== false) {
    const r = w.mirror(hq);
    if (!r.ok) throw new Error('先跑總部重抄失敗：' + JSON.stringify(r));
    if (hq2) { const r2 = w.mirror(hq2); if (!r2.ok) throw new Error('先跑第二個抄入方重抄失敗：' + JSON.stringify(r2)); }
  }
  w.resetCnt();
  return w;
}

module.exports = { buildWorld, addReqs, AP, D, D2, DA, NOW, CF_ROSTER, HQ_ROSTER, CF_AP, CF_LV, HQ_AP, HQ_LV, REQ_A, REQ_C, H };
