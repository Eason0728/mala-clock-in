/* 核定作廢留底（approved_revoked／leave_revoked）照欄名寫（2026-12-31；設計 revoked-cols-1231）。
 * 規則白話：
 *   ‧搬去留底的每一格都放在同名欄底下（原列各欄＋revoked_at＋revoke_reason；假別另加 emp_id），對不到的格留空。
 *   ‧留底缺的欄補在「整張分頁有資料的最右邊」再右一格起，不是表頭的最右邊（舊版照位置寫的列，尾端落在沒表頭的格）。
 *   ‧舊列一格都不動；分頁在但完全空白＝表頭從第 1 欄寫起。
 *   ‧中途任何一次寫入失敗＝原列都還在、沒有多出留底列；再做一次跟一次成功逐格相同。
 *   ‧例外：刪列丟例外但其實刪掉了、或原列補不回＝那一列留底保留、回 revoke_partial（原列與留底不可兩邊都沒）。
 *   ‧搬列一律在指令碼鎖裡（撤銷曠職在 REQ_PEND_BLOCK=off 時也拿），倒回才不會收掉別人搬過去的列。
 *   ‧照欄名搬會丟值（有內容沒欄名、欄名重複內容會被蓋掉）＝什麼都不寫、單子狀態不變，回白話訊息。
 *     重複欄「內容一樣」連型別都要一樣（false 與 "false"、1 與 "1"、差幾毫秒的日期都算不一樣）。
 *   ‧欄名叫 __proto__、constructor、toString 只是一般欄位。
 * 四個入口：作廢申請、補單打回、撤銷認定曠職、bind_revoke。全部虛構姓名工號。 */
'use strict';
const { make, T, check, done } = require('./helpers/gs-sandbox');

const J = (x) => JSON.parse(JSON.stringify(x));
const AH10 = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason'];
const AH11 = AH10.concat(['doc_flags']);
const AH8 = AH10.slice(0, 8);
const LH4 = ['日期', '姓名', '假別', '時數'];
const LH5 = LH4.concat(['mirror_src']);
const AX = ['revoked_at', 'revoke_reason'];
const LX = ['emp_id', 'revoked_at', 'revoke_reason'];
const OLD_AT = '2026-10-01T09:00:00+08:00';

/* 舊版寫出來的留底：表頭是「建分頁當時」的欄，列是「寫入當時」的原列照位置接上時間、原因 */
const oldA = (head, now) => [head.concat(AX),
  now.map((h, i) => ({ date: '2026-09-01', emp_id: 'Z1', name: '舊甲', periods: '09:00-17:00', approved_hours: 8, status_text: '正常', manager_name: '店長', entered_at: '2026-09-01T20:00:00+08:00' }[h] || '')).concat([OLD_AT, '舊的作廢甲']),
  now.map((h) => ({ date: '2026-09-02', emp_id: 'Z2', name: '舊乙', approved_hours: 4 }[h] || '')).concat([OLD_AT, '舊的作廢乙'])];
const oldL = (head, now) => [head.concat(LX), now.map((h) => ({ '日期': '2026-09-01', '姓名': '舊甲', '假別': '事假', '時數': 2 }[h] || '')).concat(['Z1', OLD_AT, '舊的作廢甲'])];
const GAP2 = ['', ''];

/* 型態：ap／lv＝現在的原表表頭；ab／lb＝改之前的留底分頁（null＝沒有這張）；abHead／lbHead＝預期的最後表頭 */
const SHAPES = {
  aligned: { ap: AH10, lv: LH4, ab: oldA(AH10, AH10), lb: oldL(LH4, LH4), abHead: AH10.concat(AX), lbHead: LH4.concat(LX) },
  less1: { ap: AH10, lv: LH5, ab: oldA(AH10.slice(0, 9), AH10), lb: oldL(LH4, LH5),
    abHead: AH10.slice(0, 9).concat(AX, [''], ['diff_reason']), lbHead: LH4.concat(LX, [''], ['mirror_src']) },
  less2: { ap: AH10, lv: LH4, ab: oldA(AH8, AH10), lb: null, abHead: AH8.concat(AX, GAP2, ['dup_ignore', 'diff_reason']), lbHead: LH4.concat(LX) },
  none: { ap: AH10, lv: LH4, ab: null, lb: null, abHead: AH10.concat(AX), lbHead: LH4.concat(LX) },
  none8: { ap: AH8, lv: LH4, ab: null, lb: null, abHead: AH8.concat(AX), lbHead: LH4.concat(LX) },
  blank: { ap: AH10, lv: LH4, ab: [], lb: [], abHead: AH10.concat(AX), lbHead: LH4.concat(LX) },
  docflags: { ap: AH11, lv: LH4, ab: oldA(AH10, AH10), lb: oldL(LH4, LH4), abHead: AH10.concat(AX, ['doc_flags']), lbHead: LH4.concat(LX) },
  docflags_less2: { ap: AH11, lv: LH4, ab: oldA(AH8, AH10), lb: null, abHead: AH8.concat(AX, GAP2, ['dup_ignore', 'diff_reason', 'doc_flags']), lbHead: LH4.concat(LX) },
  docflags_has: { ap: AH11, lv: LH4, ab: oldA(AH11, AH11), lb: oldL(LH4, LH4), abHead: AH11.concat(AX), lbHead: LH4.concat(LX) },
};

const ROSTER = [{ emp_id: 'E01', name: '測試甲', key: 'K1', active: 'TRUE' }, { emp_id: 'E02', name: '測試乙', key: 'K2', active: 'TRUE' }];
const rowOf = (head, o) => head.map((h) => (o[h] === undefined ? '' : o[h]));
/* 把原表換成這個型態的表頭（已有的列照欄名重排），並放好改之前的留底分頁 */
function shape(m, s) {
  [['approved', s.ap], ['leave', s.lv]].forEach(([nm, head]) => {
    const v = m.self.sh[nm].values, h0 = v[0].slice(), rows = v.slice(1).map((r) => { const o = {}; h0.forEach((h, i) => { o[h] = r[i]; }); return rowOf(head, o); });
    v.length = 0; v.push(head.slice(), ...rows);
  });
  [['approved_revoked', s.ab], ['leave_revoked', s.lb]].forEach(([nm, vals]) => { if (vals) m.self.insertSheet(nm).values.push(...J(vals)); });
}
/* 原表放進列：欄位值盡量填滿，才看得出有沒有放錯格 */
const apRec = (date, emp, name, x) => Object.assign({ date, emp_id: emp, name, periods: '10:00-13:00', approved_hours: 3, status_text: '正常', manager_name: '店長丙',
  entered_at: date + 'T21:00:00+08:00', dup_ignore: '["' + date + 'T10:01:00+08:00"]', diff_reason: '原因字', doc_flags: '["D1"]' }, x || {});
const lvRec = (date, name, type, hours) => ({ '日期': date, '姓名': name, '假別': type, '時數': hours });
function seed(m, s, recs, leaves) {
  shape(m, s);
  recs.forEach((r) => m.self.sh.approved.values.push(rowOf(s.ap, r)));
  leaves.forEach((r) => m.self.sh.leave.values.push(rowOf(s.lv, r)));
}

/* ── 四個入口 ── */
const PU = { pay_unlocked: ['2026-11', '2026-12'], pay_unlocked_at: T('2026-11-28T10:00:00') };
function addReq(m, q) {
  const sh = m.sb.reqSheet_(m.sb.getSS(), true), r = Object.assign({ created_at: '2026-11-27T09:00:00+08:00', emp_id: 'E01', name: '測試甲', kind: 'trip', leave_type: '出差', hours: 8 }, q);
  sh.appendRow(m.run('REQ_HEADERS_').map((k) => (r[k] === undefined ? '' : r[k])));
}
function world(props, events) {
  return make({ now: T('2026-11-28T10:00:00'), props: Object.assign({ REQ_BIND_FROM: 'off' }, props || {}), self: { roster: ROSTER, events: events || [], approved: [], leave: [] } });
}
const D = '2026-11-20';
const OTHER = () => apRec(D, 'E02', '測試乙');
const propsOf = (m) => m.sb.PropertiesService.getScriptProperties();
const marks = (m) => Object.keys(propsOf(m).getProperties()).filter((k) => k.indexOf('REVPART') === 0).sort();
/* 某人日的記號鍵：一律向程式要（工號怎麼編由程式決定） */
const pk = (m, date, emp) => m.sb.reqPartKey_(date, emp);
/* 清掉全部部分失敗記號（走清除動作；改之前的程式沒有這支＝什麼都不做） */
function unmark(m) {
  const keys = typeof m.sb.reqPartList_ === 'function' ? m.sb.reqPartList_().map((x) => x.key) : [];
  if (keys.length && typeof m.sb.handleRevokePartialClear_ === 'function') m.sb.handleRevokePartialClear_({ admin_key: 'ADM', keys });
}
const ENTRIES = {
  void: { label: '作廢申請', emp: 'E01', date: D, leave: true,
    mk: (s) => { const m = world(); seed(m, s, [OTHER(), apRec(D, 'E01', '測試甲')], [lvRec(D, '測試乙', '事假', 1), lvRec(D, '測試甲', '出差', 8)]); addReq(m, { id: 'V1', date: D, status: 'approved' }); return m; },
    act: (m) => J(m.sb.handleMgrReqVoid_({ mgr_key: 'MK', id: 'V1', reason: '改單' })), ok: (r) => r.ok === true && r.status === 'voided' },
  reopen: { label: '補單打回', emp: 'E01', date: D, leave: true,
    mk: (s) => { const m = world({ REQ_REOPEN_ON: '1' }); seed(m, s, [OTHER(), apRec(D, 'E01', '測試甲')], [lvRec(D, '測試乙', '事假', 1), lvRec(D, '測試甲', '事假', 2)]); addReq(m, { id: 'R1', date: D, status: 'pending' }); return m; },
    act: (m) => J(m.sb.handleMgrReqDecide_(Object.assign({ mgr_key: 'MK', id: 'R1', decision: 'approve' }, PU))), ok: (r) => r.ok === true && r.reopened === true },
  kz: { label: '撤銷認定曠職', emp: 'E01', date: D, leave: true,
    mk: (s) => { const m = world({ KUANGZHI_FROM: '2026-11-01' }); seed(m, s, [OTHER(), apRec(D, 'E01', '測試甲', { periods: '', approved_hours: 0, status_text: '曠職' })], [lvRec(D, '測試乙', '事假', 1), lvRec(D, '測試甲', '曠職', 8)]); return m; },
    act: (m) => J(m.sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '店長乙', date: D, emp_id: 'E01', periods: [], leaves: [], late_min: '' })), ok: (r) => r.ok === true && r.kz_revoked === true },
  bind: { label: 'bind_revoke', emp: 'E01', date: '2026-11-02', leave: false,
    mk: (s) => { const m = world({ REQ_BIND_FROM: '2026-10-01', REQ_STRICT_FROM: '2026-11-08' }, [['2026-11-02T10:00:00', 'E01', 'in']]);
      seed(m, s, [apRec('2026-11-02', 'E01', '測試甲', { dup_ignore: '' })], []); return m; },
    act: (m) => J(m.sb.handleBindRevoke_({ admin_key: 'ADM', from: '2026-11-01', to: '2026-11-07', apply: true })), ok: (r) => r.ok === true && r.moved === 1 },
};

const fill = (row, n) => Array.from({ length: Math.max(n, row ? row.length : 0) }, (_, i) => (!row || row[i] === undefined ? '' : row[i]));
const vals = (m, nm) => (m.self.sh[nm] ? m.self.sh[nm].values : null);
const objs = (v) => v.slice(1).map((r) => { const o = {}; v[0].forEach((h, i) => { o[h] = r[i]; }); return o; });
const mine = (m, nm, e) => objs(vals(m, nm) || [[]]).filter((o) => (nm === 'approved' ? o.date === e.date && o.emp_id === e.emp : o['日期'] === e.date && o['姓名'] === '測試甲'));

/* 一張留底分頁：表頭、舊列、新列 */
function judge(tag, m, nm, before, orig, head, extra) {
  const old = before ? before.slice(1) : [];
  const v = vals(m, nm);
  if (!orig.length) { check(tag + '-none', nm + ' 沒有要搬的列 → 跟原本一樣', J(v), J(before)); return; }
  check(tag + '-head', nm + ' 表頭（缺的欄補在有資料的最右邊再右一格）', fill(v[0], head.length), head);
  const widest = before ? Math.max(0, ...before.map((r) => r.length)) : 0;
  const added = head.filter((h) => h && (!before || !before[0] || before[0].indexOf(h) < 0));
  check(tag + '-pos', nm + ' 新欄名都在舊資料最右邊之後', added.filter((h) => v[0].indexOf(h) < widest), []);
  check(tag + '-old', nm + ' 舊列逐格不變、順序不變', J(v.slice(1, 1 + old.length)), J(old));
  const want = orig.map((o) => head.map((h) => (h === '' ? '' : extra[h] !== undefined ? extra[h] : o[h] === undefined ? '' : o[h])));
  check(tag + '-new', nm + ' 新列每格照欄名取出＝原列＋時間＋原因', v.slice(1 + old.length).map((r) => fill(r, head.length)).map((r) => r.map((x, i) => (head[i] === 'revoke_reason' ? String(x).length > 0 : x))),
    want.map((r) => r.map((x, i) => (head[i] === 'revoke_reason' ? true : x))));
}

console.log('══ 一、每種表頭型態 × 四個入口 ══');
Object.keys(SHAPES).forEach((sk) => {
  const s = SHAPES[sk];
  Object.keys(ENTRIES).forEach((ek) => {
    const e = ENTRIES[ek], tag = sk + '/' + ek, m = e.mk(s);
    const ap0 = mine(m, 'approved', e), lv0 = mine(m, 'leave', e), before = { a: J(vals(m, 'approved_revoked')), l: J(vals(m, 'leave_revoked')) };
    const r = e.act(m);
    check(tag, e.label + '（' + sk + '）成功、原列搬走', [e.ok(r), mine(m, 'approved', e).length, e.leave ? mine(m, 'leave', e).length : 0], [true, 0, 0], e.ok(r) ? '' : JSON.stringify(r));
    const stamp = { revoked_at: '2026-11-28T10:00:00+08:00' };
    judge(tag + '/核定', m, 'approved_revoked', before.a, ap0, s.abHead, stamp);
    judge(tag + '/假別', m, 'leave_revoked', before.l, e.leave ? lv0 : [], s.lbHead, Object.assign({ emp_id: 'E01' }, stamp));
  });
});

console.log('\n══ 二、中途第 N 次寫入失敗 → 原列都在、沒有多出留底列 → 再做一次＝跟一次成功逐格相同 ══');
{
  // 寫入＝插分頁、加列、刪列、寫表頭
  function hook(m, failAt) {
    const st = { n: 0, fired: false };
    const hit = () => { if (++st.n === failAt && !st.fired) { st.fired = true; throw new Error('注入失敗 #' + failAt); } };
    const wrap = (sh) => {
      if (sh.__hooked) return sh; sh.__hooked = true;
      const ap = sh.appendRow, dl = sh.deleteRow, gr = sh.getRange;
      sh.appendRow = (row) => { hit(); return ap(row); };
      sh.deleteRow = (r) => { hit(); return dl(r); };
      sh.getRange = (...a) => { const rng = gr(...a); if (/_revoked$/.test(sh.__name) && a[0] === 1) { const sv = rng.setValues; rng.setValues = (x) => { hit(); return sv(x); }; } return rng; };
      return sh;
    };
    Object.keys(m.self.sh).forEach((k) => { m.self.sh[k].__name = k; wrap(m.self.sh[k]); });
    const ins = m.self.insertSheet;
    m.self.insertSheet = (nm) => { hit(); const sh = ins(nm); sh.__name = nm; return wrap(sh); };
    return st;
  }
  const rows = (v) => (v ? v.slice(1).map((r) => JSON.stringify(r)).sort() : []);
  const live = (m) => JSON.stringify([rows(vals(m, 'approved')), rows(vals(m, 'leave'))]);
  const bakData = (m) => JSON.stringify(['approved_revoked', 'leave_revoked'].map((nm) => (vals(m, nm) || []).slice(1)));
  const all = (m) => JSON.stringify(Object.keys(m.self.sh).sort().map((k) => [k, k === 'approved' || k === 'leave' ? [vals(m, k)[0], rows(vals(m, k))] : vals(m, k).map((r) => fill(r, 0))]));
  ['less1', 'less2', 'none', 'blank'].forEach((sk) => {
    Object.keys(ENTRIES).forEach((ek) => {
      const e = ENTRIES[ek], s = SHAPES[sk];
      const ref = e.mk(s), cnt = hook(ref, Infinity), r0 = e.act(ref), N = cnt.n, bad = [];
      for (let k = 1; k <= N; k++) {
        const m = e.mk(s), live0 = live(m), bak0 = bakData(m), had = ['approved_revoked', 'leave_revoked'].map((nm) => !!m.self.sh[nm]), h = hook(m, k);
        let r1;
        try { r1 = e.act(m); } catch (err) { r1 = { ok: false, thrown: true }; }
        const clean = !e.ok(r1) && h.fired && live(m) === live0 && bakData(m) === bak0 && JSON.stringify(['approved_revoked', 'leave_revoked'].map((nm) => !!m.self.sh[nm])) === JSON.stringify(had);
        const r2 = e.act(m);
        const same = e.ok(r2) && all(m) === all(ref);
        if (!clean || !same) bad.push({ k, clean, same });
      }
      check('fail/' + sk + '/' + ek, e.label + '（' + sk + '）第 1～' + N + ' 次寫入各失敗一次', [e.ok(r0), N > 0, bad], [true, true, []]);
    });
  });
}

console.log('\n══ 三、撤銷曠職 REQ_PEND_BLOCK=off 也拿指令碼鎖：兩人同時撤銷、一方中途失敗，不會收掉另一方搬過去的列 ══');
/* 一次只有一個拿得到的鎖（像真的指令碼鎖）；回狀態給檢查用 */
function mutex(m) {
  const st = { held: false, tries: 0 };
  m.sb.LockService = { getScriptLock: () => {
    let my = false;
    const take = () => { st.tries++; if (st.held) return false; st.held = my = true; return true; };
    return { tryLock: take, waitLock: () => { if (!take()) throw new Error('busy'); }, releaseLock: () => { if (my) st.held = my = false; } };
  } };
  return st;
}
{
  const s = SHAPES.less2, e = ENTRIES.kz;
  const kzAp = (emp, name) => apRec(D, emp, name, { periods: '', approved_hours: 0, status_text: '曠職' });
  ['off', 'on'].forEach((pend) => {
    [false, true].forEach((boom) => {
      const tag = 'lk/' + pend + (boom ? '/甲寫表頭失敗' : '');
      const m = world({ KUANGZHI_FROM: '2026-11-01', REQ_PEND_BLOCK: pend });
      // 甲的列排在乙上面：乙刪自己的列不會動到甲的列號
      seed(m, s, [kzAp('E01', '測試甲'), kzAp('E02', '測試乙')], [lvRec(D, '測試甲', '曠職', 8), lvRec(D, '測試乙', '曠職', 8)]);
      mutex(m);
      const revoke = (emp) => J(m.sb.handleMgrApprove({ mgr_key: 'AK', acting_name: '店長乙', date: D, emp_id: emp, periods: [], leaves: [], late_min: '' }));
      const ab = m.self.sh.approved_revoked, gr = ab.getRange, before = J(ab.values);
      let inner = null;
      ab.getRange = (...a) => {
        const rng = gr(...a);
        if (a[0] === 1) { const sv = rng.setValues; rng.setValues = (x) => { if (inner) return sv(x); inner = 'running'; inner = revoke('E02'); if (boom) throw new Error('注入失敗'); return sv(x); }; }
        return rng;
      };
      let outer;
      try { outer = revoke('E01'); } catch (err) { outer = { ok: false, thrown: true }; }
      const where = (emp) => [objs(vals(m, 'approved')).some((o) => o.emp_id === emp), objs(vals(m, 'approved_revoked')).some((o) => o.emp_id === emp)];
      check(tag + '/busy', '甲還沒做完時乙拿不到鎖（回 busy、什麼都不寫）', inner && inner.error, 'busy');
      check(tag + '/甲', boom ? '甲失敗：原列在、沒有留底' : '甲成功：搬到留底', [e.ok(outer), where('E01')], boom ? [false, [true, false]] : [true, [false, true]]);
      check(tag + '/乙', '乙的核定列沒有不見', where('E02'), [true, false]);
      const again = revoke('E02');
      check(tag + '/retry', '乙再做一次＝成功搬走、舊列不變', [e.ok(again), where('E02'), J(ab.values.slice(1, before.length))], [true, [false, true], before.slice(1)]);
      check(tag + '/head', '表頭沒有重複、位置同單獨做', fill(ab.values[0], s.abHead.length), s.abHead);
    });
  });

  // 每個入口：原表與留底的每一次寫入都在鎖裡（倒回靠這件事認「後面的列是我寫的」）
  Object.keys(ENTRIES).forEach((ek) => ['off', 'on'].forEach((pend) => {
    const e2 = ENTRIES[ek], m = e2.mk(SHAPES.less2), held = [], st = mutex(m);
    m.sb.PropertiesService.getScriptProperties().setProperty('REQ_PEND_BLOCK', pend);
    const wrap = (sh) => {
      ['appendRow', 'deleteRow'].forEach((k) => { const f = sh[k]; sh[k] = (x) => { held.push(st.held); return f(x); }; });
      const gr = sh.getRange;
      sh.getRange = (...a) => { const rng = gr(...a), sv = rng.setValues; rng.setValues = (x) => { held.push(st.held); return sv(x); }; return rng; };
      return sh;
    };
    ['approved', 'leave', 'approved_revoked', 'leave_revoked'].forEach((nm) => { if (m.self.sh[nm]) wrap(m.self.sh[nm]); });
    const ins = m.self.insertSheet;
    m.self.insertSheet = (nm) => { held.push(st.held); return wrap(ins(nm)); };
    const r = e2.act(m);
    check('held/' + ek + '/' + pend, e2.label + '（REQ_PEND_BLOCK=' + pend + '）寫入全在鎖裡', [e2.ok(r), held.length > 0, held.filter((h) => !h).length, st.held], [true, true, 0, false]);
  }));
}

console.log('\n══ 十、刪原列丟例外但其實已經刪掉（拋錯不代表沒生效）：原列與留底不可兩邊都沒 ══');
{
  const PART = '這天的資料只搬了一部分，原本的內容還保留在留底分頁、沒有遺失；請先不要重按，通知資訊部處理';
  const rowsIn = (m, nm, e) => objs(vals(m, nm) || [[]]).filter((o) => (/^approved/.test(nm) ? o.date === e.date && o.emp_id === e.emp : o['日期'] === e.date && o['姓名'] === '測試甲')).length;
  const count = (m, e) => [rowsIn(m, 'approved', e), rowsIn(m, 'approved_revoked', e), rowsIn(m, 'leave', e), rowsIn(m, 'leave_revoked', e)];
  // 撤銷曠職走正式入口 reqMgrApproveHome_（搬列的例外在那裡轉成回應）
  const act = (e, m) => (e === ENTRIES.kz ? J(m.sb.reqMgrApproveHome_({ mgr_key: 'AK', acting_name: '店長乙', date: D, emp_id: 'E01', periods: [], leaves: [], late_min: '' })) : e.act(m));
  const tryAct = (e, m) => { try { return act(e, m); } catch (err) { return { ok: false, thrown: true }; } };
  const bakData = (m) => JSON.stringify(['approved_revoked', 'leave_revoked'].map((nm) => (vals(m, nm) || []).slice(1).map((r) => JSON.stringify(fill(r, 0))).sort()));

  Object.keys(ENTRIES).forEach((ek) => {
    const e = ENTRIES[ek];
    (e.leave ? ['approved', 'leave'] : ['approved']).forEach((nm) => ['blank', 'less2'].forEach((sk) => {
      const tag = 'gone/' + ek + '/' + sk + '/' + nm, ref = e.mk(SHAPES[sk]), m = e.mk(SHAPES[sk]), c0 = count(m, e);
      const sh = m.self.sh[nm], del = sh.deleteRow;
      let fired = false;
      sh.deleteRow = (n) => { del(n); if (!fired) { fired = true; throw new Error('注入失敗'); } };
      const r = tryAct(e, m);
      // 沒了的那張：原表 0、留底 1；另一張沒刪到（或刪了補回）：原表 1、留底 0
      const want = nm === 'approved' ? [0, 1, c0[2], 0] : [c0[0], 0, 0, 1];
      check(tag, e.label + '：刪「' + nm + '」已生效又丟例外 → 回部分失敗、每筆剛好在原表或留底其中一邊',
        [fired, r.ok, r.error, r.message, count(m, e)], [true, false, 'revoke_partial', PART, want]);
      if (ek === 'void') {
        unmark(m);      // 2027-01-02 起部分失敗會留記號、擋住重送（見十二），資訊部清掉後才能再做
        const r0 = e.act(ref), r2 = e.act(m);
        check(tag + '/retry', e.label + '：清記號後再做一次＝留底跟一次成功一樣、沒有重複', [e.ok(r0), e.ok(r2), count(m, e), bakData(m) === bakData(ref)], [true, true, count(ref, e), true]);
      }
    }));
  });

  // 刪第二張失敗（沒生效）、補回第一張的原列也失敗 → 第一張的留底要留著
  ['void', 'reopen', 'kz'].forEach((ek) => {
    const e = ENTRIES[ek], m = e.mk(SHAPES.blank);
    m.self.sh.leave.deleteRow = () => { throw new Error('注入失敗'); };
    m.self.sh.approved.appendRow = () => { throw new Error('注入失敗'); };
    const r = tryAct(e, m);
    check('restorefail/' + ek, e.label + '：原列補不回 → 那一列留底保留、回部分失敗', [r.error, count(m, e)], ['revoke_partial', [0, 1, 1, 0]]);
  });

  // 刪列丟例外、接著原表也讀不到 → 一律當不在、留底保留
  ['void', 'kz'].forEach((ek) => {
    const e = ENTRIES[ek], m = e.mk(SHAPES.blank);
    const sh = m.self.sh.approved, gd = sh.getDataRange;
    let broken = false;
    sh.deleteRow = () => { broken = true; throw new Error('注入失敗'); };
    sh.getDataRange = () => { if (broken) { broken = false; throw new Error('讀不到'); } return gd(); };
    const r = tryAct(e, m);
    check('readfail/' + ek, e.label + '：讀不到就當不在 → 留底保留', [r.error, count(m, e)], ['revoke_partial', [1, 1, 1, 0]]);
  });

  // 兩列逐格相同的假別：照列數判，沒刪到不誤報、刪到了認得出來
  [[false, 'revoke_failed', [1, 0, 2, 0]], [true, 'revoke_partial', [1, 0, 1, 1]]].forEach(([effective, err, want]) => {
    const e = ENTRIES.void, m = e.mk(SHAPES.blank), sh = m.self.sh.leave, del = sh.deleteRow;
    sh.values.push(sh.values[sh.values.length - 1].slice());
    let fired = false;
    sh.deleteRow = (n) => { if (effective) del(n); if (!fired) { fired = true; throw new Error('注入失敗'); } };
    const r = tryAct(e, m);
    check('same/' + (effective ? 'gone' : 'still'), '兩列一模一樣、' + (effective ? '刪掉了才丟例外' : '沒刪到就丟例外'), [r.error, count(m, e)], [err, want]);
  });

  // 批次核准、舊資料清理也帶得出部分失敗的錯誤碼
  {
    const m = ENTRIES.reopen.mk(SHAPES.blank), sh = m.self.sh.approved, del = sh.deleteRow;
    sh.deleteRow = (n) => { del(n); throw new Error('注入失敗'); };
    const r = J(m.sb.handleMgrReqDecideBatch_(Object.assign({ mgr_key: 'MK', ids: ['R1'], decision: 'approve' }, PU)));
    check('partial/batch', '批次：那一筆略過、帶 revoke_partial', [r.ok, r.done, r.skipped], [true, [], [{ id: 'R1', reason: PART, error: 'revoke_partial' }]]);
  }
  {
    const m = world();
    seed(m, SHAPES.aligned, [], [lvRec(D, '測試甲', '事假', 8)]);
    addReq(m, { id: 'O1', date: D, status: 'voided', voided_at: '2026-11-27T10:00:00+08:00' });
    const sh = m.self.sh.leave, del = sh.deleteRow;
    sh.deleteRow = (n) => { del(n); throw new Error('注入失敗'); };
    let r;
    try { r = J(m.sb.handleFinalOrphanScan_({ admin_key: 'ADM', from: '2026-11-01', to: '2026-11-30', apply: true, keys: [D + '|E01'] })); } catch (err) { r = { ok: false, thrown: true }; }
    check('partial/orphan', '舊資料清理：那一天列在 skipped、帶 revoke_partial、假別在留底',
      [r.ok, r.skipped, sh.values.length, objs(vals(m, 'leave_revoked')).filter((o) => o['日期'] === D).length], [true, [{ key: D + '|E01', reason: PART, error: 'revoke_partial' }], 1, 1]);
  }
}

console.log('\n══ 十一、原表表頭有 null：留底不會多出叫 "null" 的欄 ══');
Object.keys(ENTRIES).forEach((ek) => {
  const e = ENTRIES[ek], m = e.mk(SHAPES.none);
  m.self.sh.approved.values.forEach((row, i) => row.push(i === 0 ? null : ''));
  const r = e.act(m);
  check('null/' + ek, e.label + '：成功、留底表頭沒有 "null"', [e.ok(r), (vals(m, 'approved_revoked') || [[]])[0].indexOf('null')], [true, -1]);
});

console.log('\n══ 四、格線欄數不夠先補欄 ══');
if (typeof world().sb.reqBakHeads_ !== 'function') check('grid-0', '有照欄名寫留底的 reqBakHeads_', false, true);
else {
  const m = world();
  let max = 10; const calls = [];
  const sh = m.self.insertSheet('approved_revoked');
  sh.values.push(...oldA(AH8, AH10));
  sh.getMaxColumns = () => max;
  sh.insertColumnsAfter = (at, n) => { calls.push([at, n]); max += n; };
  const heads = J(m.sb.reqBakHeads_(sh, AH10.concat(AX)));
  check('grid-1', '有資料到第 12 欄、格線只有 10 欄 → 先補到 14 欄再寫表頭', [calls, heads], [[[10, 4]], AH8.concat(AX, GAP2, ['dup_ignore', 'diff_reason'])]);
  m.sb.reqBakHeads_(sh, AH10.concat(AX));
  check('grid-2', '欄都在了 → 不再補', calls.length, 1);
}

console.log('\n══ 五、照欄名搬會丟值＝整個不做（有內容沒欄名、欄名重複內容會被蓋掉）══');
{
  const post = (m, b) => JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text);      // 走正式路由（撤銷曠職的正式入口是 reqMgrApproveHome_）
  const BODY = {
    void: { action: 'mgr_req_void', mgr_key: 'MK', id: 'V1', reason: '改單' },
    reopen: Object.assign({ action: 'mgr_req_decide', mgr_key: 'MK', id: 'R1', decision: 'approve' }, PU),
    batch: Object.assign({ action: 'mgr_req_decide_batch', mgr_key: 'MK', ids: ['R1'], decision: 'approve' }, PU),
    kz: { action: 'mgr_approve', mgr_key: 'AK', acting_name: '店長乙', date: D, emp_id: 'E01', periods: [], leaves: [], late_min: '' },
    bind: { action: 'bind_revoke', admin_key: 'ADM', from: '2026-11-01', to: '2026-11-07', apply: true },
  };
  const BASE = { void: 'void', reopen: 'reopen', batch: 'reopen', kz: 'kz', bind: 'bind' };
  const failMsg = (ek, r) => (ek === 'batch' ? (r.ok === true && r.done.length === 0 && r.skipped.length === 1 ? r.skipped[0].reason : '') : (r.ok === false && r.error === 'revoke_failed' ? r.message : ''));
  const passed = (ek, r) => (ek === 'batch' ? r.ok === true && r.done.length === 1 && r.skipped.length === 0 : ENTRIES[BASE[ek]].ok(r));
  const snap = (m) => JSON.stringify(Object.keys(m.self.sh).sort().map((nm) => [nm, m.self.sh[nm].values]));
  /* 在原表右邊多加欄：cols＝[欄名, …]，cell(列物件, 第幾個新欄)＝要放的值 */
  const widen = (m, nm, cols, cell) => {
    const v = m.self.sh[nm].values, h0 = v[0].slice();
    v.forEach((row, i) => {
      if (i === 0) { row.push(...cols); return; }
      const o = {}; h0.forEach((h, c) => { o[h] = row[c]; });
      cols.forEach((_, k) => row.push(cell(o, k)));
    });
  };
  const target = (nm, e) => (o) => (nm === 'approved' ? o.date === e.date && o.emp_id === e.emp : o['日期'] === e.date && o['姓名'] === '測試甲');
  const WHERE = { approved: '核定資料', leave: '假別登記' };
  const NOHEAD = '沒有欄名卻有內容', DUP = '欄名重複、內容會被蓋掉';
  const tail = '，為避免資料遺失先不處理，請通知資訊部';
  /* 擋的情形：[名稱, 欄名, 要搬那列在各新欄的值, 出問題的是第幾個新欄（0 起）, 訊息] */
  const BLOCK = [
    ['沒欄名有字', [''], ['手打字'], 0, NOHEAD],
    ['沒欄名有 0', [''], [0], 0, NOHEAD],
    ['重複欄名、後面空白', ['備註', '備註'], ['手打字', ''], 0, DUP],
    ['重複欄名、兩邊不同', ['備註', '備註'], ['甲', '乙'], 0, DUP],
    ['撞到留底專用欄', ['revoked_at'], ['手打字'], 0, DUP],
    ['重複欄名、false 與 "false"', ['備註', '備註'], [false, 'false'], 0, DUP],
    ['重複欄名、1 與 "1"', ['備註', '備註'], [1, '1'], 0, DUP],
    ['重複欄名、日期差不到一秒', ['備註', '備註'], [new Date(1001), new Date(1999)], 0, DUP],
    ['重複欄名、日期與它的文字', ['備註', '備註'], [new Date(1000), String(new Date(1000))], 0, DUP],
    ['重複 __proto__ 兩邊不同', ['__proto__', '__proto__'], ['甲', '乙'], 0, DUP],
  ];
  /* 照常搬的情形：要搬的列在那些欄都空白、或重複欄內容一樣、或只有後面那欄有字（值帶得走） */
  const PASS = [
    ['沒欄名但要搬的列空白', [''], ['']],
    ['重複欄名都空白', ['備註', '備註'], ['', '']],
    ['重複欄名內容一樣', ['備註', '備註'], ['同', '同']],
    ['重複欄名只有後面有字', ['備註', '備註'], ['', '後']],
    ['重複欄名都是 false', ['備註', '備註'], [false, false]],
    ['重複欄名都是數字 1', ['備註', '備註'], [1, 1]],
    ['重複欄名同一時間的兩個日期物件', ['備註', '備註'], [new Date(1001), new Date(1001)]],
  ];
  Object.keys(BODY).forEach((ek) => {
    const e = ENTRIES[BASE[ek]], sheets = e.leave ? ['approved', 'leave'] : ['approved'];
    ['less2', 'none'].forEach((sk) => sheets.forEach((nm) => {
      BLOCK.forEach(([label, cols, put, at, why]) => {
        const m = e.mk(SHAPES[sk]), col = m.self.sh[nm].values[0].length + at + 1;
        widen(m, nm, cols, (o, k) => (target(nm, e)(o) ? put[k] : ''));
        const before = snap(m), r = post(m, BODY[ek]);
        check('loss/' + ek + '/' + sk + '/' + nm + '/' + label, '回失敗＋白話訊息；原表、留底分頁、申請單逐格不變',
          [failMsg(ek, r), snap(m) === before], [WHERE[nm] + '第 ' + col + ' 欄' + why + tail, true], failMsg(ek, r) ? '' : JSON.stringify(r));
      });
    }));
    sheets.forEach((nm) => PASS.forEach(([label, cols, put]) => {
      // 別人的列（不搬）在那些欄有字：不影響
      const m = e.mk(SHAPES.less2), ref = e.mk(SHAPES.less2);
      widen(m, nm, cols, (o, k) => (target(nm, e)(o) ? put[k] : '別人的字'));
      const r = post(m, BODY[ek]), r0 = post(ref, BODY[ek]);
      const moved = (w) => ['approved_revoked', 'leave_revoked'].map((b) => (vals(w, b) ? objs(vals(w, b)).map((o) => { const x = Object.assign({}, o); delete x['備註']; delete x['']; delete x.undefined; return JSON.stringify(Object.keys(x).sort().filter((h) => x[h] !== '' && x[h] !== undefined).map((h) => [h, x[h]])); }) : null));
      const carried = put.filter((x) => x !== '').pop();
      const kept = carried === undefined ? true : objs(vals(m, nm === 'approved' ? 'approved_revoked' : 'leave_revoked')).some((o) => o['備註'] === carried);
      check('keep/' + ek + '/' + nm + '/' + label, '照常搬、其餘內容跟沒多這些欄一樣、有字的值帶得走',
        [passed(ek, r), passed(ek, r0), mine(m, nm, e).length, JSON.stringify(moved(m)) === JSON.stringify(moved(ref)), kept], [true, true, 0, true, true], passed(ek, r) ? '' : JSON.stringify(r));
    }));
  });

  console.log('\n══ 七、欄名剛好是物件內建名稱（__proto__、constructor、toString）＝一般欄位，值照搬 ══');
  Object.keys(BODY).forEach((ek) => {
    const e = ENTRIES[BASE[ek]], sheets = e.leave ? ['approved', 'leave'] : ['approved'];
    sheets.forEach((nm) => ['__proto__', 'constructor', 'toString', 'hasOwnProperty'].forEach((col) => {
      [['數字', 1], ['日期', new Date(1001)], ['空白', '']].forEach(([label, v]) => {
        const m = e.mk(SHAPES.less2);
        widen(m, nm, [col], (o) => (target(nm, e)(o) ? v : ''));
        const r = post(m, BODY[ek]), bak = vals(m, nm === 'approved' ? 'approved_revoked' : 'leave_revoked');
        const at = bak ? bak[0].indexOf(col) : -1, got = at < 0 ? undefined : fill(bak[bak.length - 1], bak[0].length)[at];
        check('name/' + ek + '/' + nm + '/' + col + '/' + label, '照常作廢、值放在同名欄',
          [passed(ek, r), mine(m, nm, e).length, at >= 0, got === v], [true, 0, true, true], passed(ek, r) ? '' : JSON.stringify(r));
      });
    }));
  });

  /* 下面兩段的共同底線：失敗後再做一次，留底資料跟一次成功完全一樣（沒多、沒少），原列不在原表 */
  const bakRows = (m) => JSON.stringify(['approved_revoked', 'leave_revoked'].map((nm) => (vals(m, nm) || []).slice(1).map((r) => fill(r, 0))));
  const gone = (m, e) => [mine(m, 'approved', e).length, e.leave ? mine(m, 'leave', e).length : 0];
  const tryPost = (m, b) => { try { return post(m, b); } catch (err) { return { ok: false, thrown: true }; } };

  console.log('\n══ 八、申請單逐格寫到第 N 格失敗（搬列已完成）══');
  /* 現況：第 1 格（status）就失敗＝再做一次會成功；第 2 格以後失敗＝狀態已改、其餘欄沒寫完，再按一次會被拒（舊版同行為，沒有倒回）。
     所以第 2 格以後只守「留底不重複、不遺失」。 */
  ['void', 'reopen', 'batch'].forEach((ek) => {
    const e = ENTRIES[BASE[ek]];
    const hookReq = (m, failAt) => {
      const st = { n: 0 }, sh = m.self.sh.requests, gr = sh.getRange;
      sh.getRange = (...a) => { const rng = gr(...a), sv = rng.setValue; rng.setValue = (x) => { if (++st.n === failAt) throw new Error('注入失敗'); return sv(x); }; return rng; };
      return st;
    };
    const ref = e.mk(SHAPES.blank), cnt = hookReq(ref, Infinity), r0 = post(ref, BODY[ek]), N = cnt.n, bad = [];
    for (let k = 1; k <= N; k++) {
      const m = e.mk(SHAPES.blank), h = hookReq(m, k), r1 = tryPost(m, BODY[ek]), fired = h.n >= k, r2 = tryPost(m, BODY[ek]);
      const ok = fired && !passed(ek, r1) && JSON.stringify(gone(m, e)) === JSON.stringify(gone(ref, e)) && bakRows(m) === bakRows(ref)
        && (k > 1 || (r2.ok === true && snap(m) === snap(ref)));      // 補單打回：列第一次就搬走了，重試的回應不再帶 reopened，只看 ok＋最後內容
      if (!ok) bad.push({ k, r1, r2 });
    }
    check('reqfail/' + ek, e.label + '（' + ek + '）申請單第 1～' + N + ' 格各失敗一次', [passed(ek, r0), N > 1, bad], [true, true, []]);
  });

  console.log('\n══ 九、留底分頁本來就在但完全空白，刪原列時失敗 ══');
  ['void', 'reopen', 'kz'].forEach((ek) => {
    const e = ENTRIES[BASE[ek]], ref = e.mk(SHAPES.blank), m = e.mk(SHAPES.blank), before = [mine(m, 'approved', e).length, mine(m, 'leave', e).length];
    const lsh = m.self.sh.leave, del = lsh.deleteRow;
    let fired = false;
    lsh.deleteRow = (n) => { if (!fired) { fired = true; throw new Error('注入失敗'); } return del(n); };
    const r0 = post(ref, BODY[ek]), r1 = tryPost(m, BODY[ek]);
    // 倒回後：分頁還在、沒有任何資料列、補好的第 1 列表頭留著（兩張的表頭都是刪原列之前就寫好的）
    const empty = [['approved_revoked', SHAPES.blank.abHead], ['leave_revoked', SHAPES.blank.lbHead]]
      .map(([nm, head]) => { const v = vals(m, nm); return !!v && v.length === 1 && JSON.stringify(fill(v[0], head.length)) === JSON.stringify(head); });
    check('blankfail/' + ek + '/rollback', e.label + '：失敗、原列都在、空白留底只剩表頭',
      [fired, passed(ek, r1), [mine(m, 'approved', e).length, mine(m, 'leave', e).length], empty], [true, false, before, [true, true]]);
    const r2 = post(m, BODY[ek]);
    const bak = (w) => JSON.stringify([vals(w, 'approved_revoked'), vals(w, 'leave_revoked')]);
    check('blankfail/' + ek + '/retry', e.label + '：再做一次＝表頭與資料跟一次成功一樣', [passed(ek, r0), passed(ek, r2), bak(m) === bak(ref)], [true, true, true]);
  });
}

console.log('\n══ 六、舊資料清理：會丟值的那一天略過、列在 skipped ══');
{
  const m = world();
  seed(m, SHAPES.aligned, [], [lvRec(D, '測試甲', '事假', 8), lvRec('2026-11-21', '測試甲', '事假', 8)]);
  const lv = m.self.sh.leave.values;
  lv[0].push(''); lv[1].push('手打字'); lv[2].push('');
  const q = { admin_key: 'ADM', from: '2026-11-01', to: '2026-11-30' };
  addReq(m, { id: 'O1', date: D, status: 'voided', voided_at: '2026-11-27T10:00:00+08:00' });
  addReq(m, { id: 'O2', date: '2026-11-21', status: 'voided', voided_at: '2026-11-27T10:00:00+08:00' });
  const r = J(m.sb.handleFinalOrphanScan_(Object.assign({ apply: true, keys: [D + '|E01', '2026-11-21|E01'] }, q)));
  check('orphan', '有問題那天略過、另一天照清、原列還在', [r.ok, r.skipped, r.done.map((x) => x.key), lv.slice(1).map((x) => x[0])],
    [true, [{ key: D + '|E01', reason: '假別登記第 5 欄沒有欄名卻有內容，為避免資料遺失先不處理，請通知資訊部', error: 'revoke_failed' }], ['2026-11-21|E01'], [D]]);
}

let partCases = [];      // 十二節的全部入口，十三節的記號讀取拋錯也用
console.log('\n══ 十二、部分失敗記號：做到一半之後，自動重送與手動重按一律不寫 ══');
{
  const crypto = require('crypto');
  const MSG = '這筆上次處理到一半，請先不要重按，並通知資訊部處理';
  const KEY = 'k'.repeat(32), STORE = 'gf';
  const post = (m, b) => { try { return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text); } catch (err) { return { ok: false, thrown: String(err) }; } };
  const snap = (m) => JSON.stringify(Object.keys(m.self.sh).sort().map((nm) => [nm, m.self.sh[nm].values]));
  const setMark = (m, date, emp) => { propsOf(m).setProperty('REVPART_ANY', '1'); propsOf(m).setProperty(pk(m, date, emp), JSON.stringify({ at: '2026-11-27T10:00:00+08:00', from: 'x' })); };
  const DEC = Object.assign({ action: 'mgr_req_decide', mgr_key: 'MK', id: 'R1', decision: 'approve' }, PU);
  const BAT = Object.assign({ action: 'mgr_req_decide_batch', mgr_key: 'MK', ids: ['R1'], decision: 'approve' }, PU);
  const KZ = { action: 'mgr_approve', mgr_key: 'AK', acting_name: '店長乙', date: D, emp_id: 'E01', periods: [], leaves: [], late_min: '' };
  const VOID = { action: 'mgr_req_void', mgr_key: 'MK', id: 'V1', reason: '改單' };
  const blocked = (r) => r.ok === false && r.error === 'revoke_partial' && r.message === MSG;
  const skippedOne = (r, id) => r.ok === true && r.done.length === 0 && r.skipped.length === 1 && r.skipped[0].id === id && r.skipped[0].error === 'revoke_partial' && r.skipped[0].reason === MSG;

  /* 全部入口：[名稱, 造資料, 呼叫, 日期, 成功判斷, 有記號時的回應判斷] */
  const ft8World = (s) => { const m = world({ REQ_BIND_FROM: '2026-10-01', REQ_FT8_FROM: '2026-11-01' }, [['2026-11-02T10:00:00', 'E01', 'in'], ['2026-11-02T13:00:00', 'E01', 'out']]);
    seed(m, s, [apRec('2026-11-02', 'E01', '測試甲', { dup_ignore: '' })], []); return m; };
  const orphanWorld = (s) => { const m = world(); seed(m, s, [], [lvRec(D, '測試甲', '事假', 8)]); addReq(m, { id: 'O1', date: D, status: 'voided', voided_at: '2026-11-27T10:00:00+08:00' }); return m; };
  const CASES = [
    ['作廢', ENTRIES.void.mk, (m) => post(m, VOID), D, (r) => r.ok === true && r.status === 'voided', blocked],
    ['單筆核准打回', ENTRIES.reopen.mk, (m) => post(m, DEC), D, (r) => r.ok === true && r.reopened === true, blocked],
    ['單筆核准（打回開關關著）', (s) => { const m = ENTRIES.reopen.mk(s); propsOf(m).deleteProperty('REQ_REOPEN_ON'); return m; }, (m) => post(m, DEC), D, (r) => r.ok === true && r.status === 'approved', blocked],
    ['批次核准打回', ENTRIES.reopen.mk, (m) => post(m, BAT), D, (r) => r.ok === true && r.done.length === 1, (r) => skippedOne(r, 'R1')],
    ['舊資料清理', orphanWorld, (m) => post(m, { action: 'final_orphan_scan', admin_key: 'ADM', from: '2026-11-01', to: '2026-11-30', apply: true, keys: [D + '|E01'] }), D,
      (r) => r.ok === true && r.done.length === 1, (r) => r.ok === true && r.done.length === 0 && r.skipped.length === 1 && r.skipped[0].error === 'revoke_partial' && r.skipped[0].reason === MSG],
    ['撤銷曠職', ENTRIES.kz.mk, (m) => post(m, KZ), D, (r) => r.ok === true && r.kz_revoked === true, blocked],
    ['重新核定', ENTRIES.void.mk, (m) => post(m, Object.assign({}, KZ, { periods: [{ start: '10:00', end: '13:00' }], leaves: [{ type: '事假', hours: 1 }] })), D, (r) => r.ok === true, blocked],
    ['bind_revoke', ENTRIES.bind.mk, (m) => post(m, { action: 'bind_revoke', admin_key: 'ADM', from: '2026-11-01', to: '2026-11-07', apply: true }), '2026-11-02',
      (r) => r.ok === true && r.moved === 1, (r) => blocked(r) && r.partial.length === 1 && r.partial[0].emp_id === 'E01'],
    ['ft8_revoke', ft8World, (m) => post(m, { action: 'ft8_revoke', admin_key: 'ADM', items: [{ emp_id: 'E01', date: '2026-11-02' }], apply: true }), '2026-11-02',
      (r) => r.ok === true && r.moved === 1, (r) => blocked(r) && r.partial.length === 1 && r.partial[0].date === '2026-11-02'],
  ];
  partCases = CASES;
  CASES.forEach(([label, mk, act, date, ok, isBlocked]) => {
    const tag = 'part/' + label;
    const m = mk(SHAPES.less2), ref = mk(SHAPES.less2);
    setMark(m, date, 'E01');
    const before = snap(m), r = act(m);
    check(tag, label + '：有記號 → 回 revoke_partial、各分頁逐格不變', [isBlocked(r), snap(m) === before], [true, true], isBlocked(r) ? '' : JSON.stringify(r));
    // 清記號後可正常完成，內容跟從來沒有記號一樣
    const c = post(m, { action: 'revoke_partial_clear', admin_key: 'ADM', keys: [date + '|E01'] });
    const r2 = act(m), r0 = act(ref);
    check(tag + '/clear', label + '：清記號後照常完成', [c.cleared, c.remaining, marks(m), ok(r0), ok(r2), snap(m) === snap(ref)], [[date + '|E01'], 0, [], true, true, true], ok(r2) ? '' : JSON.stringify(r2));
    // 沒有記號：部分失敗記號只多讀總記號一次
    const n = mk(SHAPES.less2), reads = [], ps0 = n.sb.PropertiesService.getScriptProperties;
    n.sb.PropertiesService = { getScriptProperties: () => { const p = ps0(); return Object.assign({}, p, { getProperty: (k) => { if (String(k).indexOf('REVPART') === 0) reads.push(k); return p.getProperty(k); } }); } };
    const rn = act(n);
    check(tag + '/reads', label + '：沒有任何記號時只多讀一次總記號', [ok(rn), reads], [true, ['REVPART_ANY']]);
  });

  /* 正本店：做到一半之後，同一個單號（wb_id）簽名重送 3 次 */
  const sign = (m, b) => {
    const t = b.action === 'mgr_approve' ? [b.emp_id, b.date, 'm:' + b.m_seq].join('|') : b.action === 'mgr_req_decide' ? b.id + '|' + b.decision
      : b.action === 'mgr_req_decide_batch' ? b.ids.join(',') + '|' + b.decision : b.id;
    const hmac = (parts) => crypto.createHmac('sha256', KEY).update(parts.join('|'), 'utf8').digest('hex');
    const o = Object.assign({}, b, { wb_id: 'wb-part-0001', wb_ts: m.sb.Date.now() });
    o.wb_sig = hmac(['wb', '1', STORE, o.action, o.wb_id, String(o.wb_ts), t]);
    if (o.pay_unlocked) o.pay_unlocked_sig = hmac(['pul', '1', STORE, o.action, t, o.pay_unlocked.join(','), String(o.pay_unlocked_at)]);      // 有寫回金鑰的店：沒鎖證明也要簽
    return o;
  };
  const MASTER = [
    ['mgr_req_void', 'void', VOID, (r) => r.ok === false && r.error === 'revoke_partial', blocked],
    ['mgr_req_decide', 'reopen', DEC, (r) => r.ok === false && r.error === 'revoke_partial', blocked],
    ['mgr_req_decide_batch', 'reopen', BAT, (r) => r.ok === true && r.skipped.length === 1 && r.skipped[0].error === 'revoke_partial', (r) => skippedOne(r, 'R1')],
    ['mgr_approve_kz_revoke', 'kz', Object.assign({ wb_m: 1, m_seq: 7 }, KZ), (r) => r.ok === false && r.error === 'revoke_partial', blocked],
  ];
  MASTER.forEach(([from, ek, body, first, again]) => {
    ['approved', 'leave'].forEach((nm) => {
      const e = ENTRIES[ek], m = e.mk(SHAPES.less2), tag = 'resend/' + from + '/' + nm;
      [['DUTY_AUTH', 'mini'], ['DUTY_PUSH_KEY', KEY], ['DUTY_PUSH_STORE', STORE]].forEach(([k, v]) => propsOf(m).setProperty(k, v));
      const sh = m.self.sh[nm], del = sh.deleteRow;
      let fired = false;
      sh.deleteRow = (n) => { del(n); if (!fired) { fired = true; throw new Error('注入失敗'); } };
      // 批次：寫回的簽名與回應暫存照 ids 算；第一次回 ok:true（那一筆略過），拿新的 wb_id 重送才會真的再跑
      const r1 = post(m, sign(m, body));
      const key = pk(m, D, 'E01');
      const val = JSON.parse(propsOf(m).getProperty(key) || '{}');
      check(tag + '/mark', from + '（刪 ' + nm + ' 生效又丟例外）：回部分失敗、記下人日（值只有時間、入口名、姓名指紋）',
        [first(r1), marks(m), Object.keys(val).sort(), val.from, val.at, JSON.stringify(val).indexOf('測試甲') < 0], [true, [key, 'REVPART_ANY'].sort(), ['at', 'from', 'lv'], from, '2026-11-28T10:00:00+08:00', true], JSON.stringify(r1));
      const before = snap(m), got = [];
      for (let k = 0; k < 3; k++) {
        m.sb.CacheService.getScriptCache().remove('dwb:' + body.action + ':wb-part-0001');      // 暫存過期後的重送（ok:false 的本來就不留）
        const r = post(m, sign(m, body));
        got.push(again(r) && snap(m) === before);
      }
      check(tag + '/x3', from + '：同單號重送 3 次，都回部分失敗、各分頁逐格不變', got, [true, true, true]);
    });
  });

  /* 留底與原表「兩邊都有」的三種：一樣記記號，重按不會多一份留底 */
  const BOTH = {
    '讀不到原表': (m) => { const sh = m.self.sh.approved, gd = sh.getDataRange, del = sh.deleteRow; let broken = false, fired = false;
      sh.deleteRow = (n) => { if (fired) return del(n); fired = broken = true; throw new Error('注入失敗'); };
      sh.getDataRange = () => { if (broken) { broken = false; throw new Error('讀不到'); } return gd(); }; },
    '補回寫入後又丟例外': (m) => { const a = m.self.sh.approved, l = m.self.sh.leave, ap = a.appendRow, del = l.deleteRow; let f1 = false, f2 = false;
      l.deleteRow = (n) => { if (f1) return del(n); f1 = true; throw new Error('注入失敗'); };
      a.appendRow = (row) => { ap(row); if (!f2) { f2 = true; throw new Error('注入失敗'); } }; },
    '刪完後 flush 一直丟例外': (m) => { const l = m.self.sh.leave, del = l.deleteRow; let dead = false;
      l.deleteRow = (n) => { del(n); dead = true; };
      m.sb.SpreadsheetApp.flush = () => { if (dead) throw new Error('flush 失敗'); }; },
  };
  Object.keys(BOTH).forEach((name) => {
    [['void', VOID], ['reopen', DEC], ['kz', KZ]].forEach(([ek, body]) => {
      const e = ENTRIES[ek], m = e.mk(SHAPES.blank), tag = 'both/' + name + '/' + ek;
      const flush0 = m.sb.SpreadsheetApp.flush;
      BOTH[name](m);
      const r1 = post(m, body);
      m.sb.SpreadsheetApp.flush = flush0;
      const twice = [mine(m, 'approved', e).length, objs(vals(m, 'approved_revoked')).filter((o) => o.date === D && o.emp_id === 'E01').length];
      const before = snap(m), r2 = post(m, body);
      check(tag, e.label + '（' + name + '）：兩邊都有、記了記號；重按回部分失敗、留底沒多一份',
        [r1.error, twice, marks(m), blocked(r2), snap(m) === before], ['revoke_partial', [1, 1], [pk(m, D, 'E01'), 'REVPART_ANY'].sort(), true, true], blocked(r2) ? '' : JSON.stringify([r1, r2]));
    });
  });

  /* 批次：只略過有記號的那一筆（人），其餘照做 */
  {
    const m = ENTRIES.reopen.mk(SHAPES.less2);
    addReq(m, { id: 'R2', emp_id: 'E02', name: '測試乙', date: D, status: 'pending' });
    setMark(m, D, 'E01');
    const a0 = JSON.stringify(mine(m, 'approved', ENTRIES.reopen));
    const r = post(m, Object.assign({}, BAT, { ids: ['R1', 'R2'] }));
    check('mix/batch', '批次：有記號的略過並標明、另一筆照核准', [r.ok, r.done, r.skipped, JSON.stringify(mine(m, 'approved', ENTRIES.reopen)) === a0],
      [true, ['R2'], [{ id: 'R1', reason: MSG, error: 'revoke_partial' }], true]);
  }
  {
    // 同一批裡才出事：同人日不在打回組裡的忘打卡單也不核准
    const m = ENTRIES.reopen.mk(SHAPES.less2), sh = m.self.sh.approved, del = sh.deleteRow;
    addReq(m, { id: 'M1', date: D, status: 'pending', kind: 'miss', leave_type: '', hours: '', start: '10:00' });
    sh.deleteRow = (n) => { del(n); throw new Error('注入失敗'); };
    const r = post(m, Object.assign({}, BAT, { ids: ['R1', 'M1'] }));
    check('mix/batch-now', '批次：打回做到一半，同人日的忘打卡單也略過', [r.ok, r.done, (r.skipped || []).map((x) => [x.id, x.error])], [true, [], [['R1', 'revoke_partial'], ['M1', 'revoke_partial']]]);
  }
  {
    const m = world();
    seed(m, SHAPES.aligned, [], [lvRec(D, '測試甲', '事假', 8), lvRec('2026-11-21', '測試甲', '事假', 8)]);
    addReq(m, { id: 'O1', date: D, status: 'voided', voided_at: '2026-11-27T10:00:00+08:00' });
    addReq(m, { id: 'O2', date: '2026-11-21', status: 'voided', voided_at: '2026-11-27T10:00:00+08:00' });
    setMark(m, D, 'E01');
    const r = post(m, { action: 'final_orphan_scan', admin_key: 'ADM', from: '2026-11-01', to: '2026-11-30', apply: true, keys: [D + '|E01', '2026-11-21|E01'] });
    check('mix/orphan', '舊資料清理：有記號那天略過、另一天照清', [r.ok, r.skipped, (r.done || []).map((x) => x.key), m.self.sh.leave.values.slice(1).map((x) => x[0])],
      [true, [{ key: D + '|E01', reason: MSG, error: 'revoke_partial' }], ['2026-11-21|E01'], [D]]);
  }
  {
    const m = world({ REQ_BIND_FROM: '2026-10-01', REQ_STRICT_FROM: '2026-11-08' }, [['2026-11-02T10:00:00', 'E01', 'in'], ['2026-11-03T10:00:00', 'E01', 'in']]);
    seed(m, SHAPES.aligned, [apRec('2026-11-02', 'E01', '測試甲', { dup_ignore: '' }), apRec('2026-11-03', 'E01', '測試甲', { dup_ignore: '' })], []);
    setMark(m, '2026-11-02', 'E01');
    const r = post(m, { action: 'bind_revoke', admin_key: 'ADM', from: '2026-11-01', to: '2026-11-07', apply: true });
    check('mix/bind', 'bind_revoke：有記號那天不搬並標明、另一天照搬', [r.ok, r.moved, r.partial, m.self.sh.approved.values.slice(1).map((x) => x[0])],
      [true, 1, [{ date: '2026-11-02', emp_id: 'E01', error: 'revoke_partial', message: MSG }], ['2026-11-02']]);
  }

  /* 清單與清除 */
  {
    const m = world();
    const empty = post(m, { action: 'revoke_partial_list', admin_key: 'ADM' });
    setMark(m, D, 'E01'); setMark(m, '2026-11-21', 'E02');
    propsOf(m).setProperty('OTHER', 'y');
    const all0 = JSON.stringify(propsOf(m).getProperties());
    const l = post(m, { action: 'revoke_partial_list', admin_key: 'ADM' });
    check('admin/list', '清單：沒記號＝空；有記號列日期、工號、時間、入口；只讀', [empty, l.ok, l.items, JSON.stringify(propsOf(m).getProperties()) === all0],
      [{ ok: true, items: [] }, true, [{ key: D + '|E01', date: D, emp_id: 'E01', prop: pk(m, D, 'E01'), at: '2026-11-27T10:00:00+08:00', from: 'x' }, { key: '2026-11-21|E02', date: '2026-11-21', emp_id: 'E02', prop: pk(m, '2026-11-21', 'E02'), at: '2026-11-27T10:00:00+08:00', from: 'x' }], true]);
    const bad = [undefined, '', 'MK', 'nope'].map((k) => [post(m, { action: 'revoke_partial_list', admin_key: k }).error, post(m, { action: 'revoke_partial_clear', admin_key: k, keys: [D + '|E01'] }).error]);
    check('admin/auth', '沒有管理金鑰（含主管金鑰）＝unauthorized、記號不動', [bad, JSON.stringify(propsOf(m).getProperties()) === all0], [Array(4).fill(['unauthorized', 'unauthorized']), true]);
    const c0 = post(m, { action: 'revoke_partial_clear', admin_key: 'ADM' });
    const c1 = post(m, { action: 'revoke_partial_clear', admin_key: 'ADM', keys: [D + '|E01', D + '|E09'] });
    const mid = marks(m);
    const c2 = post(m, { action: 'revoke_partial_clear', admin_key: 'ADM', keys: ['2026-11-21|E02'] });
    check('admin/clear', '清除要指定；清一筆還有別筆＝總記號留著，全清完才拿掉', [c0.error, c1, mid, c2.remaining, marks(m), propsOf(m).getProperty('OTHER')],
      ['no_keys', { ok: true, cleared: [D + '|E01'], not_found: [D + '|E09'], remaining: 1 }, [pk(m, '2026-11-21', 'E02'), 'REVPART_ANY'], 0, [], 'y']);
  }
}

console.log('\n══ 十三、部分失敗記號的四個漏洞（2027-01-02 外部審查第 3 輪 B1–B4）══');
{
  const MSG = '這筆上次處理到一半，請先不要重按，並通知資訊部處理';
  const post = (m, b) => { try { return JSON.parse(m.sb.doPost({ postData: { contents: JSON.stringify(b) } }).text); } catch (err) { return { ok: false, thrown: String(err) }; } };
  const snap = (m) => JSON.stringify(Object.keys(m.self.sh).sort().map((nm) => [nm, m.self.sh[nm].values]));
  const setMark = (m, date, emp) => { propsOf(m).setProperty('REVPART_ANY', '1'); propsOf(m).setProperty(pk(m, date, emp), JSON.stringify({ at: '2026-11-27T10:00:00+08:00', from: 'x' })); };
  const blocked = (r) => r.ok === false && r.error === 'revoke_partial' && r.message === MSG;
  const skipKeys = (r) => (r.skipped || []).map((x) => [x.key || x.id, x.error]);
  /* 刪列生效後丟例外一次 */
  const boomDelete = (sh) => { const del = sh.deleteRow; let fired = false; sh.deleteRow = (n) => { del(n); if (!fired) { fired = true; throw new Error('注入失敗'); } }; };
  const who = (m, i) => ({ me: ROSTER[i || 0], ss: m.sb.getSS() });
  const oneWorld = (emp, props, events) => make({ now: T('2026-11-28T10:00:00'), props: Object.assign({ REQ_BIND_FROM: 'off' }, props || {}),
    self: { roster: [{ emp_id: emp, name: '測試甲', key: 'K1', active: 'TRUE' }], events: events || [], approved: [], leave: [] } });

  /* B1：工號含 |，舊資料清理部分失敗後原封不動重送 */
  const ORPHAN = (k) => ({ action: 'final_orphan_scan', admin_key: 'ADM', from: '2026-11-01', to: '2026-11-30', apply: true, keys: [k] });
  const BIND = { action: 'bind_revoke', admin_key: 'ADM', from: '2026-11-01', to: '2026-11-07', apply: true };
  const BINDP = { REQ_BIND_FROM: '2026-10-01', REQ_STRICT_FROM: '2026-11-08' };
  const SPECIAL = ['E|01', 'E\n01', '測01', ' E01 ', 'E 01'];
  SPECIAL.forEach((EMP) => {
    const tag = JSON.stringify(EMP), K = D + '|' + EMP;
    {
      const m = oneWorld(EMP);
      seed(m, SHAPES.aligned, [], [lvRec(D, '測試甲', '事假', 2), lvRec(D, '測試甲', '病假', 3)]);
      boomDelete(m.self.sh.leave);
      const r1 = post(m, ORPHAN(K)), before = snap(m), r2 = post(m, ORPHAN(K));
      check('b1/resend/' + tag, '舊資料清理部分失敗後重送：略過回 revoke_partial、不寫任何一格', [skipKeys(r1), skipKeys(r2), (r2.done || []).length, snap(m) === before],
        [[[K, 'revoke_partial']], [[K, 'revoke_partial']], 0, true], JSON.stringify([r1, r2]));
    }
    /* B2：bind_revoke 部分失敗後重送；清不存在的鍵不能把保護拿掉 */
    {
      const m = oneWorld(EMP, BINDP, [['2026-11-02T10:00:00', EMP, 'in']]), rec = apRec('2026-11-02', EMP, '測試甲', { dup_ignore: '' });
      seed(m, SHAPES.aligned, [rec, rec], []);
      boomDelete(m.self.sh.approved);
      const r1 = post(m, BIND), before = snap(m);
      const l = post(m, { action: 'revoke_partial_list', admin_key: 'ADM' });
      post(m, { action: 'revoke_partial_clear', admin_key: 'ADM', keys: ['bogus'] });
      const r2 = post(m, BIND);
      check('b2/resend/' + tag, 'bind_revoke 部分失敗後重送：回 revoke_partial、不搬；清單列得出這位', [r1.error, (l.items || []).map((x) => x.emp_id), r2.error, r2.moved, snap(m) === before],
        ['revoke_partial', [EMP], 'revoke_partial', undefined, true], JSON.stringify([r1, l, r2]));
      post(m, { action: 'revoke_partial_clear', admin_key: 'ADM', keys: [l.items && l.items[0] && l.items[0].key] });
      const r3 = post(m, BIND);
      check('b2/cleared/' + tag, '照清單的鍵清掉後照常處理', [marks(m), r3.ok], [[], true], JSON.stringify(r3));
    }

    /* 有記號 → 各入口都擋；沒有記號 → 照常寫入 */
    const reqWorld = (status) => { const m = oneWorld(EMP); seed(m, SHAPES.aligned, status === 'approved' ? [apRec(D, EMP, '測試甲')] : [], []); addReq(m, { id: 'Q1', emp_id: EMP, date: D, status: status }); return m; };
    const ENT = [
      ['void', () => reqWorld('approved'), (m) => post(m, { action: 'mgr_req_void', mgr_key: 'MK', id: 'Q1', reason: '改單' }), (r) => r.ok === true && r.status === 'voided', blocked],
      ['approve-req', () => reqWorld('pending'), (m) => post(m, Object.assign({ action: 'mgr_req_decide', mgr_key: 'MK', id: 'Q1', decision: 'approve' }, PU)), (r) => r.ok === true, blocked],
      ['reject', () => reqWorld('pending'), (m) => post(m, { action: 'mgr_req_decide', mgr_key: 'MK', id: 'Q1', decision: 'reject', reason: '不行' }), (r) => r.ok === true, blocked],
      ['batch', () => reqWorld('pending'), (m) => post(m, Object.assign({ action: 'mgr_req_decide_batch', mgr_key: 'MK', ids: ['Q1'], decision: 'approve' }, PU)), (r) => r.ok === true && r.done.length === 1, (r) => r.ok === true && r.done.length === 0 && skipKeys(r)[0][1] === 'revoke_partial'],
      ['cancel', () => reqWorld('pending'), (m) => J(m.sb.handleReqCancel_({ id: 'Q1' }, { me: { emp_id: EMP, name: '測試甲' }, ss: m.sb.getSS() })), (r) => r.ok === true, blocked],
      ['approve-day', () => oneWorld(EMP), (m) => post(m, { action: 'mgr_approve', mgr_key: 'MK', date: D, emp_id: EMP, periods: [{ start: '10:00', end: '13:00' }], leaves: [] }), (r) => r.ok === true, blocked],
    ];
    ENT.forEach(([nm, mk, act, ok, isBlocked]) => {
      const m = mk(); setMark(m, D, EMP);
      const before = snap(m), r = act(m);
      check('emp/marked/' + tag + '/' + nm, '有記號 → 擋、逐格不變', [isBlocked(r), snap(m) === before], [true, true], JSON.stringify(r));
      const n = mk(), b0 = snap(n), reads = [], ps0 = n.sb.PropertiesService.getScriptProperties;
      n.sb.PropertiesService = { getScriptProperties: () => { const p = ps0(); return Object.assign({}, p, { getProperty: (k) => { if (String(k).indexOf('REVPART') === 0) reads.push(k); return p.getProperty(k); } }); } };
      const r0 = act(n);
      check('emp/free/' + tag + '/' + nm, '沒有記號 → 照常寫入、只多讀一次總記號', [ok(r0), snap(n) !== b0, reads], [true, true, ['REVPART_ANY']], JSON.stringify(r0));
    });
  });
  {
    /* 記號鍵只有英數（總記號前綴與日期除外）、解得回原字；有記號的只是那一位，不連累長得像的工號 */
    const m = world(), emps = ['E|01', 'E\n01', '測 01', ' E01 ', '😀', ''];
    m.sb.reqPartMark_(emps.map((e) => ({ date: D, emp: e })), 'x');
    const l = post(m, { action: 'revoke_partial_list', admin_key: 'ADM' });
    check('key/enc', '記號鍵＝日期＋英數；清單解回原工號並附原始鍵',
      [marks(m).filter((k) => k !== 'REVPART_ANY').every((k) => /^REVPART_2026-11-20_[0-9a-z]*$/.test(k)), (l.items || []).map((x) => x.emp_id).sort(), (l.items || []).every((x) => marks(m).indexOf(x.prop) >= 0)],
      [true, emps.slice().sort(), true], JSON.stringify(l));
    check('key/exact', '不 trim、不拆字：E01、E 、E|0 都沒有記號', ['E01', 'E', 'E|0', ' E01'].map((e) => !!m.sb.reqPartBlocked_(D, e)), [false, false, false, false]);
  }
  {
    /* 解不開的鍵照原樣列、照原始鍵清；還有個別記號時不拿掉總記號 */
    const m = world(), raw = ['REVPART_2026-11-20_E01', 'REVPART_junk'];
    propsOf(m).setProperty('REVPART_ANY', '1');
    raw.forEach((k) => propsOf(m).setProperty(k, '不是 JSON'));
    const l = post(m, { action: 'revoke_partial_list', admin_key: 'ADM' });
    const c0 = post(m, { action: 'revoke_partial_clear', admin_key: 'ADM', keys: ['bogus'] });
    const c1 = post(m, { action: 'revoke_partial_clear', admin_key: 'ADM', keys: [raw[0]] });
    const mid = propsOf(m).getProperty('REVPART_ANY');
    const c2 = post(m, { action: 'revoke_partial_clear', admin_key: 'ADM', keys: [raw[1]] });
    check('key/raw', '解不開的鍵：列原樣、照原始鍵清', [(l.items || []).map((x) => [x.key, x.prop, x.emp_id]), c0.remaining, c1.cleared, c1.remaining, mid, c2.remaining, marks(m)],
      [[[raw[0], raw[0], ''], [raw[1], raw[1], '']], 2, [raw[0]], 1, '1', 0, []], JSON.stringify([l, c0, c1, c2]));
  }

  /* 日期：照現有正規化；認不得的（手改怪格式）一律擋、訊息另一句 */
  {
    const DMSG = '這筆的日期格式無法辨識，先不處理，請通知資訊部';
    const odd = (status) => { const m = ENTRIES.void.mk(SHAPES.aligned), sh = m.self.sh[m.run('REQ_SHEET_')];
      sh.values[1][sh.values[0].indexOf('date')] = '2026/11/20'; sh.values[1][sh.values[0].indexOf('status')] = status; return m; };
    const dm = (r) => r.ok === false && r.error === 'revoke_partial' && r.message === DMSG;
    [['void', 'approved', (m) => post(m, { action: 'mgr_req_void', mgr_key: 'MK', id: 'V1', reason: '改單' }), dm],
      ['reject', 'pending', (m) => post(m, { action: 'mgr_req_decide', mgr_key: 'MK', id: 'V1', decision: 'reject', reason: '不行' }), dm],
      ['batch', 'pending', (m) => post(m, Object.assign({ action: 'mgr_req_decide_batch', mgr_key: 'MK', ids: ['V1'], decision: 'approve' }, PU)), (r) => r.ok === true && r.done.length === 0 && r.skipped[0].error === 'revoke_partial' && r.skipped[0].reason === DMSG],
      ['cancel', 'pending', (m) => J(m.sb.handleReqCancel_({ id: 'V1' }, who(m))), dm],
    ].forEach(([nm, status, act, isBlocked]) => {
      const m = odd(status), before = snap(m), r = act(m);
      check('date/odd/' + nm, '日期認不得（沒有記號）→ 擋、訊息講日期、逐格不變', [isBlocked(r), snap(m) === before], [true, true], JSON.stringify(r));
    });
  }

  /* B3：補單打回部分失敗後，本人取消、主管退回都不可改那張申請 */
  {
    const m = ENTRIES.reopen.mk(SHAPES.less2);
    boomDelete(m.self.sh.approved);
    const r1 = post(m, Object.assign({ action: 'mgr_req_decide', mgr_key: 'MK', id: 'R1', decision: 'approve' }, PU));
    const before = snap(m);
    const c = J(m.sb.handleReqCancel_({ id: 'R1' }, who(m)));
    check('b3/cancel', '部分失敗後本人取消：回 revoke_partial、申請不動', [r1.error, blocked(c), snap(m) === before], ['revoke_partial', true, true], JSON.stringify([r1, c]));
    const j = post(m, { action: 'mgr_req_decide', mgr_key: 'MK', id: 'R1', decision: 'reject', reason: '不行' });
    check('b3/reject', '部分失敗後主管退回：回 revoke_partial、申請不動', [blocked(j), snap(m) === before], [true, true], JSON.stringify(j));
  }
  /* 沒有記號：本人取消、退回照常，記號只多讀總記號一次 */
  {
    [['cancel', (m) => J(m.sb.handleReqCancel_({ id: 'R1' }, who(m)))], ['reject', (m) => post(m, { action: 'mgr_req_decide', mgr_key: 'MK', id: 'R1', decision: 'reject', reason: '不行' })]].forEach(([nm, act]) => {
      const m = ENTRIES.reopen.mk(SHAPES.less2), reads = [], ps0 = m.sb.PropertiesService.getScriptProperties;
      m.sb.PropertiesService = { getScriptProperties: () => { const p = ps0(); return Object.assign({}, p, { getProperty: (k) => { if (String(k).indexOf('REVPART') === 0) reads.push(k); return p.getProperty(k); } }); } };
      const r = act(m);
      check('b3/' + nm + '/reads', nm + '：沒有記號照常完成、只多讀一次總記號', [r.ok, reads], [true, ['REVPART_ANY']], JSON.stringify(r));
    });
  }

  /* B4：同名兩人（E01 非在職、E02 在職），假別算給 E02 */
  const NAMES = [{ emp_id: 'E01', name: '測試乙', key: 'K1', active: 'FALSE' }, { emp_id: 'E02', name: '測試乙', key: 'K2', active: 'TRUE' }];
  const dup = () => make({ now: T('2026-11-28T10:00:00'), props: { REQ_BIND_FROM: 'off' }, self: { roster: NAMES, events: [], approved: [], leave: [] } });
  const approve = (m, emp, leaves) => post(m, { action: 'mgr_approve', mgr_key: 'MK', date: D, emp_id: emp, periods: [{ start: '10:00', end: '13:00' }], leaves: leaves });
  const lv = (m) => m.self.sh.leave.values.slice(1).map((r) => [r[0], r[1], r[2], r[3]]);
  {
    const m = dup();
    seed(m, SHAPES.aligned, [apRec(D, 'E02', '測試乙')], [lvRec(D, '測試乙', '事假', 1)]);
    addReq(m, { id: 'V2', emp_id: 'E02', name: '測試乙', date: D, status: 'approved' });
    boomDelete(m.self.sh.approved);
    const r1 = post(m, { action: 'mgr_req_void', mgr_key: 'MK', id: 'V2', reason: '改單' });
    const before = snap(m), r2 = approve(m, 'E01', [{ type: '事假', hours: 4 }]);
    check('b4/write', 'E02 有記號：E01 核定帶假別（會改寫 E02 的假別）→ 擋、逐格不變', [r1.error, marks(m), blocked(r2), snap(m) === before],
      ['revoke_partial', [pk(m, D, 'E02'), 'REVPART_ANY'], true, true], JSON.stringify([r1, r2]));
    const r3 = approve(m, 'E01', []);
    check('b4/delete', 'E02 有記號：E01 核定不帶假別（會刪掉 E02 的假別）→ 擋、逐格不變', [blocked(r3), snap(m) === before], [true, true], JSON.stringify(r3));
  }
  {
    const m = dup();
    seed(m, SHAPES.aligned, [], []);
    setMark(m, D, 'E02');
    const r = approve(m, 'E01', []);
    check('b4/untouched', 'E02 有記號但那天沒有假別、E01 也沒送假別（碰不到）→ 照常核定', [r.ok, m.self.sh.approved.values.length], [true, 2], JSON.stringify(r));
  }
  {
    const cases = [['E01（不是假別歸屬人）有記號，E02 核定', D, 'E01', 'E02'], ['E02 別天有記號，E01 同天核定', '2026-11-21', 'E02', 'E01'], ['不相干的人有記號，E01 核定', D, 'E09', 'E01']];
    cases.forEach(([label, date, marked, emp]) => {
      const m = dup();
      seed(m, SHAPES.aligned, [], [lvRec(D, '測試乙', '事假', 1)]);
      setMark(m, date, marked);
      const r = approve(m, emp, [{ type: '事假', hours: 4 }]);
      check('b4/free/' + marked + '→' + emp, label + ' → 不誤擋、假別照常改寫', [r.ok, lv(m)], [true, [[D, '測試乙', '事假', 4]]], JSON.stringify(r));
    });
  }

  /* ── 系統重算、少刷回填：有記號的人日不追加核定列 ── */
  const countReads = (m) => { const reads = [], ps0 = m.sb.PropertiesService.getScriptProperties;
    m.sb.PropertiesService = { getScriptProperties: () => { const p = ps0(); return Object.assign({}, p, { getProperty: (k) => { if (String(k).indexOf('REVPART') === 0) reads.push(k); return p.getProperty(k); } }); } };
    return reads; };
  const rowsOf = (m, emp) => m.self.sh.approved.values.slice(1).filter((r) => r[0] === D && r[1] === emp).length;
  [['recheck', { action: 'recheck_approvals', admin_key: 'ADM' }, { status_text: '第一段下班無打卡' }, '10:00', '13:00'],
    ['backfill', { action: 'backfill_missing_groups', admin_key: 'ADM', from: D, to: D, apply: true }, { periods: '09:00-12:00,13:00-18:00', approved_hours: 8 }, '09:00', '18:00'],
  ].forEach(([nm, body, rec, tin, tout]) => {
    const mk = () => {
      const ev = []; ['E01', 'E02'].forEach((e) => ev.push([D + 'T' + tin + ':00', e, 'in'], [D + 'T' + tout + ':00', e, 'out']));
      const m = world({}, ev); const x = Object.assign({ dup_ignore: '' }, rec);
      seed(m, SHAPES.aligned, [apRec(D, 'E01', '測試甲', x), apRec(D, 'E02', '測試乙', x)], []); return m;
    };
    const m = mk(); setMark(m, D, 'E01');
    const r = post(m, body), sk = (r.skipped || []).filter((s) => s.error === 'revoke_partial');
    check(nm + '/skip', nm + '：有記號的人日不追加、記一筆略過；沒記號的照算', [r.ok, r.fixed, rowsOf(m, 'E01'), rowsOf(m, 'E02'), sk.map((s) => [s.date, s.emp_id, s.reason])],
      [true, 1, 1, 2, [[D, 'E01', MSG]]], JSON.stringify(r));
    const n = mk(), reads = countReads(n), rn = post(n, body);
    check(nm + '/reads', nm + '：沒有任何記號＝照舊兩筆都寫、整趟只讀一次總記號', [rn.fixed, rowsOf(n, 'E01'), rowsOf(n, 'E02'), reads], [2, 2, 2, ['REVPART_ANY']], JSON.stringify(rn));
  });

  /* ── 記號帶姓名指紋：名冊之後加同名者、有記號者改名都擋得到 ── */
  const failVoid = (roster, leaves) => {      // E02（測試乙的假別歸屬人）作廢時刪列生效又丟例外＝真的留下記號
    const m = make({ now: T('2026-11-28T10:00:00'), props: { REQ_BIND_FROM: 'off' }, self: { roster: J(roster || NAMES), events: [], approved: [], leave: [] } });
    seed(m, SHAPES.aligned, [apRec(D, 'E02', '測試乙')], leaves || [lvRec(D, '測試乙', '事假', 1)]);
    addReq(m, { id: 'V2', emp_id: 'E02', name: '測試乙', date: D, status: 'approved' });
    boomDelete(m.self.sh.approved);
    const r = post(m, { action: 'mgr_req_void', mgr_key: 'MK', id: 'V2', reason: '改單' });
    return { m, r };
  };
  const addPerson = (m, emp, name) => { const h = m.self.sh.roster.values[0]; m.self.sh.roster.values.push(h.map((k) => ({ emp_id: emp, name, key: 'K-' + emp, active: 'TRUE' }[k] || ''))); };
  const rename = (m, emp, name) => { const v = m.self.sh.roster.values, h = v[0]; v.forEach((row) => { if (row[h.indexOf('emp_id')] === emp) row[h.indexOf('name')] = name; }); };
  {
    const { m, r } = failVoid(), val = propsOf(m).getProperty(pk(m, D, 'E02'));
    check('fp/value', '記號值帶姓名指紋（不存姓名）', [r.error, /^[0-9a-f]{64}$/.test(JSON.parse(val).lv || ''), val.indexOf('測試乙') < 0], ['revoke_partial', true, true], val);
    addPerson(m, 'E03', '測試乙');
    const s = snap(m), a = approve(m, 'E03', [{ type: '事假', hours: 4 }]), b = approve(m, 'E03', []);
    check('fp/added', '有記號後名冊新增同名者：改寫、刪除那個姓名的假別都擋', [blocked(a), blocked(b), snap(m) === s], [true, true, true], JSON.stringify([a, b]));
    addReq(m, { id: 'V3', emp_id: 'E03', name: '測試乙', date: D, status: 'approved' });
    const s2 = snap(m), c = post(m, { action: 'mgr_req_void', mgr_key: 'MK', id: 'V3', reason: '改單' });
    check('fp/added-void', '新增的同名者作廢（會搬走那個姓名的假別）→ 擋、逐格不變', [blocked(c), snap(m) === s2], [true, true], JSON.stringify(c));
  }
  {
    const { m } = failVoid();
    rename(m, 'E02', '測試丙');
    const s = snap(m), a = approve(m, 'E01', [{ type: '事假', hours: 4 }]), b = approve(m, 'E01', []);
    check('fp/renamed', '有記號的人改名後，舊同名者核定會動到那些假別 → 擋、逐格不變', [blocked(a), blocked(b), snap(m) === s], [true, true, true], JSON.stringify([a, b]));
  }
  {
    const { m } = failVoid(NAMES.concat([{ emp_id: 'E05', name: '測試丁', key: 'K5', active: 'TRUE' }]), [lvRec(D, '測試乙', '事假', 1), lvRec(D, '測試丁', '事假', 2)]);
    const a = approve(m, 'E05', [{ type: '事假', hours: 4 }]);
    check('fp/other-name', '不同名的人（有假別可改寫）不誤擋', [a.ok, lv(m).filter((x) => x[1] === '測試丁')], [true, [[D, '測試丁', '事假', 4]]], JSON.stringify(a));
  }
  {
    const { m } = failVoid();
    m.self.sh.leave.values.length = 1;      // 那天沒有任何假別列
    const a = approve(m, 'E01', []);
    check('fp/no-leave', '同名但這次不會動到任何假別列 → 不誤擋', [a.ok, rowsOf(m, 'E01')], [true, 1], JSON.stringify(a));
  }

  /* ── 記號讀取拋錯＝當成沒有記號、照常寫入、不丟例外（已知例外：屬性服務一壞不可以連核定都吞掉） ── */
  const THROWS = { all: () => true, any: (k) => k === 'REVPART_ANY', one: (k) => k !== 'REVPART_ANY' };
  /* list＝逐筆讀得到、整份列（getProperties）讀不到：從讀過記號之後才丟（之前的整份讀是別的設定用的） */
  const breakReads = (m, mode) => { const ps0 = m.sb.PropertiesService.getScriptProperties; let seen = false;
    m.sb.PropertiesService = { getScriptProperties: () => { const p = ps0(); return Object.assign({}, p, {
      getProperty: (k) => { if (String(k).indexOf('REVPART') === 0) { seen = true; if (THROWS[mode] && THROWS[mode](k)) throw new Error('屬性讀取失敗'); } return p.getProperty(k); },
      getProperties: () => { if (mode === 'list' && seen) throw new Error('屬性讀取失敗'); return p.getProperties(); } }); } }; };
  const attachWorld = () => { const m = world(); addReq(m, { id: 'L1', kind: 'leave', leave_type: '病假', hours: 3, date: D, status: 'pending' }); return m; };
  const ATT = (m) => J(m.sb.handleReqAttach_({ id: 'L1', attach_id: 'ATTACH_ID_0001' }, who(m)));
  const MORE = [
    ['本人取消', () => ENTRIES.reopen.mk(SHAPES.less2), (m) => J(m.sb.handleReqCancel_({ id: 'R1' }, who(m))), D],
    ['主管退回', () => ENTRIES.reopen.mk(SHAPES.less2), (m) => post(m, { action: 'mgr_req_decide', mgr_key: 'MK', id: 'R1', decision: 'reject', reason: '不行' }), D],
    ['補附證明', attachWorld, ATT, D],
  ];
  const ALL = partCases.map(([label, mk, act, date]) => [label, () => mk(SHAPES.less2), act, date]).concat(MORE);
  const safe = (act, m) => { try { return act(m); } catch (e) { return { ok: false, thrown: String(e) }; } };
  /* 跟「沒有任何記號、讀取正常」的對照組比：回應與各分頁逐格相同 */
  const likeClean = (tag, title, mk, act, date, mode) => {
    const ref = mk(), m = mk(), fresh = snap(m);
    setMark(m, date, 'E01');      // 要寫的那一人日本來有記號
    breakReads(m, mode);
    const r0 = safe(act, ref), r = safe(act, m);
    check(tag, title, [!r.thrown, JSON.stringify(r) === JSON.stringify(r0), snap(m) === snap(ref), snap(ref) !== fresh], [true, true, true, true], JSON.stringify([r, r0]));
  };
  ALL.forEach(([label, mk, act, date]) => {
    Object.keys(THROWS).forEach((mode) => {
      // bind／ft8 是整份列記號（不逐筆讀），只壞逐筆讀取時照樣列得到它的記號，不屬於這一類
      if (mode === 'one' && /revoke$/.test(label)) return;
      likeClean('throw/' + mode + '/' + label, label + '（記號讀取拋錯：' + mode + '）→ 照常寫入、不丟例外', mk, act, date, mode);
    });
  });
  partCases.filter(([label]) => /revoke$/.test(label)).forEach(([label, mk, act, date]) => {
    likeClean('throw/list/' + label, label + '（記號清單讀取拋錯）→ 照常寫入、不丟例外', () => mk(SHAPES.less2), act, date, 'list');
  });
  {
    const { m } = failVoid(); addPerson(m, 'E03', '測試乙'); breakReads(m, 'list');
    const r = approve(m, 'E03', [{ type: '事假', hours: 4 }]);
    check('throw/list/name', '同名指紋要列記號時拋錯 → 照常核定、不丟例外', [r.ok, r.thrown, lv(m)], [true, undefined, [[D, '測試乙', '事假', 4]]], JSON.stringify(r));
  }
  {
    const m = world(), keep = m.sb.PropertiesService;
    m.sb.PropertiesService = undefined;
    const got = m.sb.reqPartBlocked_(D, 'E01');
    m.sb.PropertiesService = keep;
    check('throw/no-service', '沙盒完全沒有 PropertiesService（正式環境一定有）＝當成沒有記號', got, '');
  }

  /* ── 同一次呼叫裡：第一位剛留下記號，後面的同名者（名冊上已沒有這個姓名）也要擋（第 4 輪 N1） ── */
  const gone = (props) => {
    const m = make({ now: T('2026-11-28T10:00:00'), props: Object.assign({ REQ_BIND_FROM: 'off' }, props || {}),
      self: { roster: [{ emp_id: 'E09', name: '測試丁', key: 'K9', active: 'TRUE' }], events: [], approved: [], leave: [] } });
    seed(m, SHAPES.aligned, [apRec(D, 'E01', '測試乙'), apRec(D, 'E02', '測試乙')], [lvRec(D, '測試乙', '事假', 1), lvRec(D, '測試乙', '病假', 2)]);
    return m;
  };
  const moved = (m) => JSON.stringify(['approved', 'leave', 'approved_revoked', 'leave_revoked'].map((nm) => vals(m, nm)));
  [['舊資料清理', {}, { status: 'voided', voided_at: '2026-11-27T10:00:00+08:00' }, ['V1', 'V2'],
    (ids) => ({ action: 'final_orphan_scan', admin_key: 'ADM', from: '2026-11-01', to: '2026-11-30', apply: true, keys: ids.map((id) => D + (id === 'V1' ? '|E01' : '|E02')) }),
    (r) => [r.done.length, r.skipped.map((s) => [s.key, s.error])], [0, [[D + '|E01', 'revoke_partial'], [D + '|E02', 'revoke_partial']]]],
  ['批次核准打回', { REQ_REOPEN_ON: '1' }, { status: 'pending' }, ['R1', 'R2'],
    (ids) => Object.assign({ action: 'mgr_req_decide_batch', mgr_key: 'AK', acting_name: '店長乙', ids, decision: 'approve' }, PU),
    (r) => [r.done.length, r.skipped.map((s) => [s.id, s.error])], [0, [['R1', 'revoke_partial'], ['R2', 'revoke_partial']]]],
  ].forEach(([label, props, st, ids, body, got, want]) => {
    const mk = () => { const m = gone(props); addReq(m, Object.assign({ id: ids[0], emp_id: 'E01', name: '測試乙', date: D }, st)); addReq(m, Object.assign({ id: ids[1], emp_id: 'E02', name: '測試乙', date: D }, st));
      boomDelete(m.self.sh.leave); return m; };
    const ref = mk(); post(ref, body([ids[0]]));      // 對照：只做第一位
    const m = mk(), r = post(m, body(ids));
    check('samecall/' + label, label + '：第一位部分失敗後，同一次呼叫裡後面的同名者被擋、假別列不動',
      [vals(ref, 'leave').length, got(r), moved(m) === moved(ref)], [2, want, true], JSON.stringify(r));
  });

  /* ── 補附證明也不寫有記號的人日 ── */
  {
    const m = attachWorld(); setMark(m, D, 'E01');
    const s = snap(m), r = ATT(m);
    check('attach/mark', '有記號 → 補附證明回 revoke_partial、申請不動', [blocked(r), snap(m) === s], [true, true], JSON.stringify(r));
    const n = attachWorld(), reads = countReads(n), rn = ATT(n);
    check('attach/reads', '沒有記號 → 照常補附、只多讀一次總記號', [rn.ok, reads], [true, ['REVPART_ANY']], JSON.stringify(rn));
  }
}

done();
