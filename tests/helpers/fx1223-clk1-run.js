// CLK-1（2026-12-23 B1 短空檔＋F4 夜間重算）修正前後對照的單一版本執行器：tests/fx1223-clk1-diff.test.js 用 GS_ROOT 指到哪一版就跑哪一版。
// 不是測試本身（run-all 只跑 *.test.js）。輸入 FX_IN＝情境 JSON 檔（陣列，欄位同 helpers/late-lead-flow.js 的情境），輸出 stdout JSON 陣列。
// 每筆回：flow（核定 → 事後補卡 → 05:00 重算整段流程，late-lead-flow.js 的結果）、cas（最後的打卡直接叫 computeApprovalStatus 的 6 種參數組合）、
//   b1（這一版有 shortGapChain_ 時：核定時段裡有沒有一段打卡被接成一串；舊版＝null）、
//   rule（不叫程式、照主管 12/24 白話規則自己算：某段核定時段打卡 ≥2 段、每個空檔 ≤15 分、合計 ≤15 分、空檔不碰休息帶）、
//   cumOnly（某段核定時段每個空檔都 ≤15 分、但合計 >15 分＝主管 12/24 累計門檻擋下的那種）。只用假資料、不連網路。
'use strict';
const fs = require('fs');
const { make, T } = require('./gs-sandbox');
const { flow } = require('./late-lead-flow');
const ME = { emp_id: 'E01', name: '測試一', key: 'K1', device_id: 'D1', active: 'TRUE' };
const nextDay = (d) => new Date(Date.parse(d + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);

function direct(sc, evList) {
  const D = sc.date, D1 = nextDay(D);
  const ts = (hm) => { const m = Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)); return (m >= 1440 ? D1 + 'T' + String(Math.floor((m - 1440) / 60)).padStart(2, '0') + hm.slice(2) : D + 'T' + hm) + ':00'; };
  const evs = evList.slice().sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map((e) => [ts(e[0]), 'E01', e[1]]);
  const m = make({ now: T(sc.recheckAt), config: sc.brk ? { NO_PUNCH_BREAK_START: sc.brk.start, NO_PUNCH_BREAK_END: sc.brk.end } : {}, self: { roster: [ME], events: evs } });
  const sb = m.sb;
  const pms = sc.periods.map((p) => { const s = sb.hmToMs(D, p.start); let e = sb.hmToMs(D, p.end); if (e <= s) e += 86400000; return { start: p.start, end: p.end, startMs: s, endMs: e }; });
  const ev = sb.readSheetAsObjects(m.self.getSheetByName('events')).rows.map((e) => { e.ts = sb.normCellTs(e.ts); return e; });
  const segs = sb.dayPunchSegments(ev, 'E01', D).segments.map((s) => ({ in: s.in, out: s.out, inMs: s.in ? sb.hmToMs(D, s.in) : null, outMs: s.out ? sb.hmToMs(s.cross ? D1 : D, s.out) : null }));
  const bw = sb.noPunchBreakWindow(D);
  const cas = [];
  [[false, false], [true, false], [false, true]].forEach(([unrec, trip]) => [false, true].forEach((ll) => {
    try { cas.push(sb.computeApprovalStatus(pms, segs.map((x) => Object.assign({}, x)), unrec, trip, bw, false, ll)); } catch (e) { cas.push('throw:' + String(e.message).slice(0, 60)); }
  }));
  let b1 = null;
  const gapsOf = (p) => {      // 白話規則：跟核定時段有重疊的完整段照時間排，每個空檔（分鐘）；碰到休息帶＝null
    const h = segs.filter((s) => s.inMs != null && s.outMs != null && Math.min(p.endMs, s.outMs) - Math.max(p.startMs, s.inMs) > 0).sort((a, b) => a.inMs - b.inMs || a.outMs - b.outMs);
    if (h.length < 2) return [];
    let o = h[0].outMs; const g = [];
    for (let k = 1; k < h.length; k++) { const x = h[k]; if (x.inMs > o) { if (bw && o < bw.endMs && x.inMs > bw.startMs) return null; g.push((x.inMs - o) / 60000); } if (x.outMs > o) o = x.outMs; }
    return g;
  };
  const pb = pms.concat(sb.breakBlocksFor_(pms.slice().sort((a, b) => a.startMs - b.startMs), segs, bw));
  const sum = (g) => g.reduce((a, x) => a + x, 0);
  const inDay = (p) => { const d0 = Math.floor((p.startMs + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000; return p.startMs >= d0 + 6 * 3600000 && p.endMs <= d0 + 86400000; };      // 12/24 B02：跨午夜／06:00 前開始＝不接
  const rule = pb.filter(inDay).some((p) => { const g = gapsOf(p); return !!g && g.length > 0 && g.every((x) => x <= 15) && sum(g) <= 15; })
    || pb.filter(inDay).some((p) => { const g = gapsOf(p); return !!g && segs.filter((s) => s.inMs != null && s.outMs != null && Math.min(p.endMs, s.outMs) - Math.max(p.startMs, s.inMs) > 0).length >= 2 && g.length === 0; });
  const cumOnly = pb.some((p) => { const g = gapsOf(p); return !!g && g.length > 1 && g.every((x) => x <= 15) && sum(g) > 15; });
  if (typeof sb.shortGapChain_ === 'function') {
    const full = segs.filter((s) => s.inMs != null && s.outMs != null);
    const blocks = sb.breakBlocksFor_(pms.slice().sort((a, b) => a.startMs - b.startMs), segs, bw);
    b1 = pms.concat(blocks).some((p) => {
      let bi = -1, bo = 0;
      full.forEach((s, i) => { const o = Math.min(p.endMs, s.outMs) - Math.max(p.startMs, s.inMs); if (o > bo) { bo = o; bi = i; } });
      return bi >= 0 && !!sb.shortGapChain_(p, full, bi, bw);
    });
  }
  return { cas, b1, rule, cumOnly };
}

const list = JSON.parse(fs.readFileSync(process.env.FX_IN, 'utf8'));
process.stdout.write(JSON.stringify(list.map((sc) => {
  let f;
  try { f = flow(sc); } catch (e) { f = { throw: String(e.message).slice(0, 80) }; }
  const fin = direct(sc, (sc.before || []).concat(sc.after || [])), at = direct(sc, sc.before || []);
  return { flow: f, cas: fin.cas, b1: fin.b1 === null ? null : (fin.b1 || at.b1), rule: fin.rule || at.rule, cumOnly: fin.cumOnly || at.cumOnly };
})));
