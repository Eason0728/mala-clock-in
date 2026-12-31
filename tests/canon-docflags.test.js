// 核定列指紋：空的 doc_flags＝沒有這一欄（2026-12-31，RelayG.gs relayGCanon_）。
// 對照向量 fixtures/canon-docflags-v1.json 三個 repo 逐字相同（mala-store-ops test/fixtures、mala-clock-relay server/test/fixtures）；
// canon／fp 由改動前的 origin/main 算出。三份直接互比在 mala-store-ops test/server/canon-docflags.test.js。
// 名字、金鑰都是假的。跑法：node tests/canon-docflags.test.js
'use strict';
const { make, T, check, done, R } = require('./helpers/gs-sandbox');
const F = require('./fixtures/canon-docflags-v1.json').vectors;
const RKEY = 'relay-key-for-tests-0123456789';
const AH = ['date', 'emp_id', 'name', 'periods', 'approved_hours', 'status_text', 'manager_name', 'entered_at', 'dup_ignore', 'diff_reason'];
const m = make({ now: T('2026-12-22T10:00:00'), props: { REQ_BIND_FROM: 'off', RELAY_KEY: RKEY },
  self: { roster: [{ emp_id: 'E01', name: '測試一', key: 'K1', active: 'TRUE' }], events: [['2026-12-20T08:00:00', 'E01', 'in']],
    approved: [['2026-12-20', 'E01', '測試一', '09:00-18:00', 8, '正常', '值班主管', '2026-12-20T20:00:00+08:00', '', ''], ['2026-12-21', 'E01', '測試一', '09:00-18:00', 8, '正常', '值班主管', '2026-12-21T20:00:00+08:00', '', '晚到']] } });
m.run(R('apps-script/RelayG.gs'));

const by = {}; F.forEach((v) => { by[v.id] = v; });
F.forEach((v) => {
  check('V-' + v.id, '正規字串、每日指紋' + (v.same ? '跟 ' + v.same + ' 相同（空的 doc_flags＝沒有這欄）' : '跟改動前逐字相同'),
    [m.sb.relayGCanon_(v.row), m.sb.relayGFpOf_(v.sheet, [v.row])['2026-12-20'], v.same ? by[v.same].fp : v.fp], [v.canon, v.fp, v.fp]);
});

// 真的走一次：核定寫入第一次記 doc_flags → 分頁多一欄 → relay_pull 帶回的舊列指紋不變
const pull = () => { m.run('READ_MEMO_ = null;'); return JSON.parse(JSON.stringify(m.sb.handleRelayPull_({ relay_key: RKEY, with: { rows: true } }))); };
const a = pull(), sh = m.self.sh.approved;
m.sb.appendApprovedRow_(sh, ['2026-12-22', 'E01', '測試一', '09:00-18:00', 8, '正常', '值班主管', '2026-12-22T09:00:00+08:00'], [], '', '["ot_in_sched"]');
const b = pull();
check('P1', '寫入前沒有 doc_flags 欄、寫入後多這一欄（在 diff_reason 後面）', [a.rows.approved.headers, b.rows.approved.headers], [AH, AH.concat(['doc_flags'])]);
check('P2', '舊列讀回來多 doc_flags 空字串，但那幾天的指紋跟寫入前相同', [b.rows.approved.rows[0].doc_flags, b.fp.approved['2026-12-20'], b.fp.approved['2026-12-21']], ['', a.fp.approved['2026-12-20'], a.fp.approved['2026-12-21']]);
check('P3', '有記 doc_flags 的那一天：指紋含這個值（拿掉就不同）', b.fp.approved['2026-12-22'] !== m.sb.relayGFpOf_('approved', [Object.assign({}, b.rows.approved.rows[2], { doc_flags: '' })])['2026-12-22'], true);
done();
