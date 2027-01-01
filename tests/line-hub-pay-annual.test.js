// 2026-12-10：LINE「薪資明細」卡片（與文字備用版）加一列「剩餘特休（截至今日）」，與網頁「我的薪資」一致。純顯示，不動薪資／特休計算。
// 取法：lineHubPayAnnualRaw_(pick) → payAnnualInfo(查詢當下的月份, 店)[本人工號]；每人每天快取；失敗／沒資料＝不列那一行、薪資明細照常。
const assert = require('assert'); const fs = require('fs'); const vm = require('vm');
const ROOT = __dirname + '/..';
const PAYSRC = fs.readFileSync(ROOT + '/apps-script/Payroll.gs', 'utf8');
function extract(src, name) {
  const i = src.indexOf('function ' + name + '('); if (i < 0) throw new Error('找不到 ' + name);
  let d = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) { j++; break; } }
  return src.slice(i, j);
}
const SRC = ['Liff.gs', 'LineHub.gs'].map(f => fs.readFileSync(ROOT + '/apps-script/' + f, 'utf8')).join('\n')
  + '\n' + extract(PAYSRC, 'payMineMaster_') + '\n' + extract(PAYSRC, 'payDayBefore');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓ ' + name); };
const texts = (o) => { const out = []; (function walk(x) { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') { if (x.type === 'text') out.push(x.text); Object.values(x).forEach(walk); } })(o); return out; };

const PAY = { ok: true, ready: true, payday: '5', result: { total_hours: 160, gross: 30000, deduction: 1000, net: 29000,
  earn: [{ item_key: 'base', item_label: '底薪', amount: 30000 }], ded: [{ item_key: 'labor', item_label: '勞保自付', amount: 1000 }] } };
const run = (ym, status) => ({ emp_id: 'E1', store: '', ym, status: status || 'final' });
// opts.today 台北日期；opts.annualInfo(ym, st) 取代 payAnnualInfo；opts.runs 薪資列
function make(opts) {
  const cache = {}, calls = { annual: [], ttl: [] };
  const sb = { console, JSON, Math, String, Number, Date, Object, Array, parseInt, isFinite, RegExp,
    CacheService: { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put: (k, v, ttl) => { cache[k] = v; calls.ttl.push([k, ttl]); }, remove: (k) => { delete cache[k]; }, removeAll: () => {} }) },
    Utilities: { formatDate: () => sb.__today },
    currentYmTaipei: () => sb.__today.slice(0, 7),
    prevYm: () => '2026-09',
    payStore: (v) => String(v || ''),
    payRead: (k) => k === 'master' ? [{ emp_id: 'E1', store: '' }] : k === 'item' ? [] : (opts.runs || []),
    payMyPayslipFor_: () => { throw new Error('薪資卡不該再走 payMyPayslipFor_'); },
    payRunItemsToResult: () => PAY.result,
    payConfig: () => ({ payday: '5' }),
    pad2: (v) => ('0' + v).slice(-2), payDateStr: (v) => String(v),
    payAnnualInfo: (ym, st) => { calls.annual.push([ym, st]); return opts.annualInfo(ym, st); },
  };
  sb.__today = opts.today || '2026-10-09';
  vm.createContext(sb); vm.runInContext(SRC, sb);
  sb.lineHubPayPick_ = () => ({ me: { emp_id: 'E1', name: '甲' }, store: '' });
  sb.lineHubMine_ = () => [{ st: { code: '', name: '小辛辣 新竹光復' }, row: { emp_id: 'E1' } }];
  return { sb, calls, cache };
}
const ANNUAL = { E1: { days: 10, quota_h: 80, used_h: 68, left_h: 12, ps: '2026-03-01', pe: '2027-03-01' },
                 E2: { days: 7, quota_h: 56, used_h: 0, left_h: 56, ps: '2026-05-01', pe: '2027-05-01' } };
const LABEL = '剩餘特休（截至今日）';

ok('① 已定案卡片：有「剩餘特休（截至今日）」、時數 12 H、到期日 2/28；實付照常；只取本人（不帶別人的 56 H）', () => {
  const { sb, calls } = make({ runs: [run('2026-09')], annualInfo: () => ANNUAL });
  const c = sb.lineHubPayCard_('U1'); const t = texts(c);
  assert.strictEqual(c.type, 'flex');
  assert(t.includes(LABEL), t); assert(t.includes('12 H')); assert(t.includes('2/28 到期'));
  assert(t.includes('NT$ 29,000')); assert(!t.includes('56 H'));
  assert.deepStrictEqual(calls.annual, [['2026-10', '']], '以查詢當下的月份、本人那家店取');
  assert(!/\d{3}/.test(c.altText.replace(/\d+ 月/, '')), '推播預覽不露數字：' + c.altText);
});
ok('① 看歷月（薪資明細 2026-08）也是「截至今日」的特休', () => {
  const { sb } = make({ runs: [run('2026-09'), run('2026-08')], annualInfo: () => ANNUAL });
  const t = texts(sb.lineHubPayCard_('U1', '2026-08'));
  assert(t.includes('8 月薪資') && t.includes(LABEL) && t.includes('12 H'));
});
ok('② payAnnualInfo 拋錯 → 卡片照常有實付、沒有特休列、沒有錯誤字', () => {
  const { sb } = make({ runs: [run('2026-09')], annualInfo: () => { throw new Error('讀不到各店 leave 分頁'); } });
  const c = sb.lineHubPayCard_('U1'); const t = texts(c);
  assert.strictEqual(c.type, 'flex');
  assert(t.includes('NT$ 29,000') && t.includes('核定工時') && t.includes('扣項'));
  assert(!t.some(x => /特休/.test(x)) && !t.some(x => /讀不到|錯誤|Error/.test(x)), t);
});
ok('③ 無特休資料（本人是 null／不在名單／沒有到職日區間／left_h 不是數字）→ 沒有特休列', () => {
  [{ E1: null }, {}, { E1: { left_h: 5, quota_h: 40, pe: null } }, { E1: { left_h: undefined, pe: '2027-03-01' } }, { E1: { left_h: 'x', pe: '2027-03-01' } }].forEach((info) => {
    const { sb } = make({ runs: [run('2026-09')], annualInfo: () => info });
    const t = texts(sb.lineHubPayCard_('U1'));
    assert(t.includes('NT$ 29,000') && !t.some(x => /特休/.test(x)), JSON.stringify(info));
  });
});
ok('③ 剩 0 小時（用完）仍照實顯示 0 H', () => {
  const { sb } = make({ runs: [run('2026-09')], annualInfo: () => ({ E1: { left_h: 0, quota_h: 80, pe: '2027-03-01' } }) });
  const t = texts(sb.lineHubPayCard_('U1')); assert(t.includes(LABEL) && t.includes('0 H'), t);
});
ok('④ 同一人同一天第二次呼叫 → payAnnualInfo 只呼叫一次（快取命中）；快取鍵含工號、店、日期；TTL 不超過 6 小時', () => {
  const { sb, calls, cache } = make({ runs: [run('2026-09')], annualInfo: () => ANNUAL });
  const a = texts(sb.lineHubPayCard_('U1')), b = texts(sb.lineHubPayCard_('U1'));
  assert.strictEqual(calls.annual.length, 1);
  assert(a.includes('12 H') && b.includes('12 H'));
  assert.deepStrictEqual(Object.keys(cache), ['payann:E1::2026-10-09']);
  assert(!/56/.test(cache['payann:E1::2026-10-09']), '快取只放本人那一筆');
  assert(calls.ttl[0][1] >= 60 && calls.ttl[0][1] <= 21600, String(calls.ttl[0][1]));
});
ok('④ 隔天（日期變了）→ 重新取一次', () => {
  const { sb, calls } = make({ runs: [run('2026-09')], annualInfo: () => ANNUAL });
  sb.lineHubPayCard_('U1'); sb.__today = '2026-10-10'; sb.lineHubPayCard_('U1');
  assert.strictEqual(calls.annual.length, 2);
});
ok('④ 沒有特休資料也記（同一天不再重算）；取失敗短暫記住（不是每按一次都再慢一次）', () => {
  const m1 = make({ runs: [run('2026-09')], annualInfo: () => ({}) });
  m1.sb.lineHubPayCard_('U1'); m1.sb.lineHubPayCard_('U1'); assert.strictEqual(m1.calls.annual.length, 1);
  const m2 = make({ runs: [run('2026-09')], annualInfo: () => { throw new Error('x'); } });
  m2.sb.lineHubPayCard_('U1'); m2.sb.lineHubPayCard_('U1'); assert.strictEqual(m2.calls.annual.length, 1);
  assert.strictEqual(m2.calls.ttl[0][1], 600);
});
ok('④ 快取壞掉（get／put 拋錯）→ 仍照常出卡、特休照樣顯示', () => {
  const { sb } = make({ runs: [run('2026-09')], annualInfo: () => ANNUAL });
  sb.CacheService = { getScriptCache: () => ({ get: () => { throw new Error('cache down'); }, put: () => { throw new Error('cache down'); } }) };
  const t = texts(sb.lineHubPayCard_('U1')); assert(t.includes('NT$ 29,000') && t.includes('12 H'));
});
ok('⑤ 未定案：一個月都沒定案（尚未定案提示卡）也有特休列', () => {
  const { sb } = make({ runs: [run('2026-10', 'draft')], annualInfo: () => ANNUAL });
  const c = sb.lineHubPayCard_('U1'); const t = texts(c);
  assert(t.some(x => /還沒有已定案的薪資單/.test(x)));
  assert(t.includes(LABEL) && t.includes('12 H') && t.includes('2/28 到期'));
  assert.strictEqual(c.contents.footer, undefined);
});
ok('⑤ 未定案：要看的月份還沒定案／太舊的提示卡也有特休列；特休取不到時提示卡照舊', () => {
  const { sb } = make({ runs: [run('2026-09')], annualInfo: () => ANNUAL });
  const t = texts(sb.lineHubPayCard_('U1', '2026-10')); assert(t.some(x => /還沒定案/.test(x)) && t.includes(LABEL) && t.includes('12 H'));
  const e = make({ runs: [run('2026-10', 'draft')], annualInfo: () => { throw new Error('x'); } });
  const te = texts(e.sb.lineHubPayCard_('U1')); assert(te.some(x => /尚未結算|還沒有已定案/.test(x)) && !te.some(x => /特休/.test(x)));
});
ok('⑥ 文字備用版：已定案與未定案都有「剩餘特休（截至今日）」；沒有特休資料就不列', () => {
  const { sb } = make({ annualInfo: () => ANNUAL });
  const ready = sb.lineHubPayText_('U1', Object.assign({ ym: '2026-09', annual: ANNUAL.E1 }, PAY));
  assert(ready.indexOf('實付：29,000 元') >= 0 && ready.indexOf('剩餘特休（截至今日）：12 H（2/28 到期）') >= 0, ready);
  const notReady = sb.lineHubPayText_('U1', { ok: true, ready: false, ym: '2026-10', message: '本月薪資尚未結算', annual: ANNUAL.E1 });
  assert(notReady.indexOf('剩餘特休（截至今日）：12 H') >= 0 && notReady.indexOf('尚未結算') >= 0, notReady);
  const none = sb.lineHubPayText_('U1', Object.assign({ ym: '2026-09', annual: null }, PAY));
  assert(none.indexOf('特休') < 0 && none.indexOf('實付：29,000 元') >= 0);
});
ok('⑥ lineHubPayMessage_（備用入口）已定案走 Flex、未定案走文字，兩邊都帶特休', () => {
  const { sb } = make({ annualInfo: () => ANNUAL });
  sb.lineHubPayslipFor_ = () => Object.assign({ ym: '2026-09', annual: ANNUAL.E1 }, PAY);
  assert(texts(sb.lineHubPayMessage_('U1')).includes(LABEL));
  sb.lineHubPayslipFor_ = () => ({ ok: true, ready: false, ym: '2026-10', message: '本月薪資尚未結算', annual: ANNUAL.E1 });
  assert(/剩餘特休（截至今日）：12 H/.test(sb.lineHubPayMessage_('U1')));
});
ok('⑤ 已離職、工號給了別人用（payAnnualNotMine_）→ 不列特休，就算今天的快取已經有現職那位的；薪資明細照常、不寫快取', () => {
  const { sb, calls, cache } = make({ runs: [run('2026-09')], annualInfo: () => ANNUAL });
  assert(texts(sb.lineHubPayCard_('U1')).includes('12 H'));   // 現職那位先查過 → 快取有值
  const before = JSON.stringify(cache), asked = [];
  sb.payAnnualNotMine_ = (me, st, ym) => { asked.push([me.emp_id, me.name, st, ym]); return true; };
  const t = texts(sb.lineHubPayCard_('U1'));
  assert(!t.includes(LABEL) && !t.includes('12 H') && t.includes('NT$ 29,000'), t);
  assert.strictEqual(JSON.stringify(cache), before); assert.strictEqual(calls.annual.length, 1);
  assert.deepStrictEqual(asked, [['E1', '甲', '', '2026-10']]);
  sb.payAnnualNotMine_ = () => false;
  assert(texts(sb.lineHubPayCard_('U1')).includes('12 H'));
});
ok('Flex 裡沒有空字串（LINE 會整則拒收）', () => {
  const { sb } = make({ runs: [run('2026-09')], annualInfo: () => ANNUAL });
  assert(texts(sb.lineHubPayCard_('U1')).every(x => typeof x === 'string' && x.length > 0));
});
console.log('\n' + n + ' 項全過');
