/**
 * 薪酬頁字體大小（2026-12-05，第 2 批；約定同第 1 批 dzy#170／mala-store-ops#473）：
 *   fz＝1 標準／2 大／3 特大，--fz＝1／1.15／1.3，密集表格 --fz-tbl 特大時停在 1.15；
 *   只有嵌入（html.embed）才放大、列印固定標準、匯出 Excel 的檔案內容不受影響；只換畫面字級，不碰任何計算。
 * 靜態檢查 payroll.html 的 CSS／行內樣式，並用 vm 跑接收字級的那一小段（從字面定位抽出，不另寫一份邏輯）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'payroll.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS: ' + m); } else { fail++; console.log('FAIL: ' + m); } };

// ── CSS 倍率區塊 ──
ok(/html\{--fz:1;--fz-tbl:1\}/.test(html), '預設（標準、獨立網址）--fz:1、--fz-tbl:1');
ok(/html\.embed\[data-fz="2"\]\{--fz:1\.15;--fz-tbl:1\.15\}/.test(html), '大：--fz 1.15、--fz-tbl 1.15');
ok(/html\.embed\[data-fz="3"\]\{--fz:1\.3;--fz-tbl:1\.15\}/.test(html), '特大：--fz 1.3、表格 --fz-tbl 停在 1.15');
ok(/@media print\{html,html\.embed\[data-fz\]\{--fz:1!important;--fz-tbl:1!important\}\}/.test(html), '列印固定標準（兩個倍率都壓回 1）');
ok(!/(^|[^.])\[data-fz="[23]"\]/.test(html.replace(/html\.embed\[data-fz="[23]"\]/g, '')), '只有 html.embed 下的 data-fz 才改倍率（獨立網址手動塞屬性也不生效）');
ok(/\ntable\{--fz:var\(--fz-tbl\);/.test(html), '密集表格：table 根元素把 --fz 換成 --fz-tbl，裡面所有字自動停在表格倍率');

// ── 畫面字級都乘了 --fz（列印專用區塊除外）──
const pi = html.indexOf('\n@media print{.sidebar');
const pe = html.indexOf('@page attpage');
ok(pi > 0 && pe > pi, '找得到列印規則區塊');
const screen = html.slice(0, pi) + html.slice(pe);
const raw = [...screen.matchAll(/font-size:\s*[0-9.]+px/g)].map((m) => m[0]);
ok(raw.length === 0, '畫面（非列印）沒有剩下的寫死 px 字級：' + raw.slice(0, 3).join('、'));
const calcN = (screen.match(/font-size:calc\([0-9.]+px \* var\(--fz\)\)/g) || []).length;
ok(calcN >= 150, '畫面字級改成 calc(原本px * var(--fz)) 共 ' + calcN + ' 處');
const printBlk = html.slice(pi, pe);
ok(!/var\(--fz/.test(printBlk) && /font-size:9px/.test(printBlk), '列印專用區塊沒動（沒有 var(--fz)，px 照舊）');
// 標準段：把 calc 拿掉要還原成整數／小數 px（--fz=1 時算出來跟改之前相同）
ok([...screen.matchAll(/calc\(([0-9.]+)px \* var\(--fz\)\)/g)].every((m) => Number.isFinite(Number(m[1])) && Number(m[1]) > 0), '每個 calc 的底數都是原本的 px 數字');

// ── 匯出檔案內容不受影響（Excel／CSV 的 HTML 不能出現 var(--fz)）──
const xa = html.indexOf('const html=`<html xmlns:x="urn:schemas-microsoft-com:office:excel">');
const xb = html.indexOf("new Blob(['\\ufeff'+html]", xa) > 0 ? html.indexOf("new Blob(['\\ufeff'+html]", xa) : html.indexOf('application/vnd.ms-excel', xa);
ok(xa > 0 && xb > xa, '找得到匯出 Excel 的檔案內容');
ok(!/var\(--fz/.test(html.slice(xa, xb)), '匯出 Excel 的檔案內容沒有 var(--fz)（開在 Excel 裡沒有這個變數，會變預設字級）');

// ── 接收端 ──
const a = html.indexOf('function fzClean(v)');
const b = html.indexOf("if(EMBED) fzApply(new URLSearchParams(location.search).get('fz'));");
ok(a > 0 && b > a, '找得到字級接收程式段');
const seg = html.slice(a, html.indexOf('\n', b) + 1);
const ma = html.indexOf("window.addEventListener('message',e=>{   // 字體大小");
const mb = html.indexOf('\n});', ma) + 4;
ok(ma > 0 && mb > ma, '找得到 dzy-fz 訊息監聽');
const lis = html.slice(ma, mb);

function load({ embed, search, origin = 'https://dzy.mozhuting.com' }) {
  const attrs = {}, urls = [], listeners = [];
  const parent = {};
  const win = { addEventListener: (t, f) => { if (t === 'message') listeners.push(f); }, parent };
  const ctx = {
    EMBED: embed, DZY_ORIGIN: origin, URL, URLSearchParams,
    window: win,
    location: { href: 'https://eason0728.github.io/mala-clock-in/payroll.html' + search, search },
    history: { state: null, replaceState: (_s, _t, u) => urls.push(u) },
    document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
  };
  vm.createContext(ctx);
  vm.runInContext(seg + '\n' + lis + '\n;this.__x={fzClean,fzApply};', ctx);
  return { x: ctx.__x, attrs, urls, fire: (e) => listeners.forEach((f) => f(e)), parent };
}
{
  const c = load({ embed: true, search: '?embed=dzy&ui=new&fz=3' });
  ok(c.attrs['data-fz'] === '3', '嵌入、網址 fz=3 → html data-fz=3');
  const c2 = load({ embed: true, search: '?embed=dzy&ui=new' });
  ok(c2.attrs['data-fz'] === '1', '嵌入、沒帶 fz → 1（標準）');
  const c3 = load({ embed: true, search: '?embed=dzy&fz=9' });
  ok(c3.attrs['data-fz'] === '1', '網址 fz=9（非法）→ 1');
  const c4 = load({ embed: false, search: '?k=ADM&fz=3' });
  ok(!('data-fz' in c4.attrs), '獨立網址（非嵌入）帶 fz=3：不設 data-fz，永遠標準');
  // 訊息
  const m = (data, over) => Object.assign({ source: c.parent, origin: 'https://dzy.mozhuting.com', data }, over || {});
  c.fire(m({ type: 'dzy-fz', fz: 2 })); ok(c.attrs['data-fz'] === '2', '收到 {dzy-fz, fz:2} → 2');
  c.fire(m({ type: 'dzy-fz', v: 1, fz: 3 })); ok(c.attrs['data-fz'] === '3', '帶 v:1 也收');
  c.fire(m({ type: 'dzy-fz', v: 2, fz: 1 })); ok(c.attrs['data-fz'] === '3', 'v:2 不收');
  c.fire(m({ type: 'dzy-fz', fz: '2' })); ok(c.attrs['data-fz'] === '2', "fz:'2'（字串）也收");
  c.fire(m({ type: 'dzy-fz', fz: 7 })); ok(c.attrs['data-fz'] === '1', '非法值 7 → 1');
  c.fire(m({ type: 'dzy-fz', fz: 3 }));
  c.fire(m({ type: 'dzy-fz', fz: 1 }, { origin: 'https://evil.example' })); ok(c.attrs['data-fz'] === '3', '來源網域不對不理');
  c.fire(m({ type: 'dzy-fz', fz: 1 }, { source: {} })); ok(c.attrs['data-fz'] === '3', 'source 不是父頁不理');
  c.fire(m({ type: 'other', fz: 1 })); ok(c.attrs['data-fz'] === '3', '別種訊息不理');
  const last = c.urls[c.urls.length - 1];
  ok(/fz=3/.test(last) && /embed=dzy/.test(last), '收到新值後網址的 fz= 跟著改、其他參數留著：' + last);
  c.fire(m({ type: 'dzy-fz', fz: 1 }));
  ok(!/fz=/.test(c.urls[c.urls.length - 1]) && /embed=dzy/.test(c.urls[c.urls.length - 1]), '回標準時網址的 fz= 拿掉');
  const e = load({ embed: false, search: '?k=ADM' });
  e.fire({ source: e.parent, origin: 'https://dzy.mozhuting.com', data: { type: 'dzy-fz', fz: 3 } });
  ok(!('data-fz' in e.attrs), '非嵌入收到 {dzy-fz} 也不理');
}

console.log((fail ? 'FAIL ' : '全部通過 ') + pass + '/' + (pass + fail));
process.exit(fail ? 1 : 0);
