#!/usr/bin/env python3
"""LINE 打卡頁（clock-line.html）地圖元件（Leaflet，cdnjs）不回應／載不到／晚到時，打卡要照常（2026-12-30）。

用法：/usr/bin/python3 e2e/line_leaflet.py        （E2E_ENGINE=webkit 換引擎；E2E_MOCK_PORT 換埠，預設 8959）
cdnjs 的兩個檔在瀏覽器裡攔下來決定何時放行（放行時才真的連 cdnjs）；地圖圖磚換成空白圖，不連 OpenStreetMap。
"""
import base64
import json
import os
import sys
import traceback

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('E2E_MOCK_PORT', '8959')
import clock_line as C  # noqa: E402
from line_login import bind_u1  # noqa: E402

TILE = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=')
# 記 L.map 被呼叫幾次（＝地圖建了幾次）
COUNT_MAP = """
window.__maps = 0;
(function () { var v; Object.defineProperty(window, 'L', { configurable: true, get: function () { return v; },
  set: function (x) { v = x; var m = x.map; x.map = function () { window.__maps++; return m.apply(this, arguments); }; } }); })();
"""
# 地圖上的圓（目前位置、店家圈）相對地圖框的位置與大小：中心或縮放不同，數字就不同
SHAPES = """() => { const b = document.getElementById('map').getBoundingClientRect();
  return Array.from(document.querySelectorAll('#map .leaflet-overlay-pane path')).map(e => { const r = e.getBoundingClientRect();
    return [e.getAttribute('stroke'), Math.round(r.x - b.x), Math.round(r.y - b.y), Math.round(r.width), Math.round(r.height)]; }).sort(); }"""

passed, failed, normal = 0, [], {}


def ok(name, cond, detail=''):
    global passed
    if not cond:
        raise AssertionError(name + ('：' + str(detail) if detail else ''))
    passed += 1
    print('✓ ' + name)


def case(name, fn, br):
    ctx = None
    try:
        reset_events()
        ctx = br.new_context(viewport={'width': 390, 'height': 844}, locale='zh-TW')
        fn(ctx)
    except Exception as e:
        failed.append(name)
        print('✗ %s：%s' % (name, str(e).split('\n')[0][:300]))
        if os.environ.get('E2E_TRACE'):
            traceback.print_exc()
    finally:
        if ctx:
            for pg in ctx.pages:
                for r in getattr(pg, 'held', []):
                    r.abort()   # 停著沒回的請求先收掉，關頁時才不會印一堆 asyncio 訊息
                pg.unroute_all(behavior='ignoreErrors')
            ctx.close()


def reset_events():
    f = os.path.join(C.ROOT, 'mock', 'mock_data_hq.json')
    if os.path.exists(f):
        d = json.load(open(f, encoding='utf-8'))
        d['events'] = []
        json.dump(d, open(f, 'w', encoding='utf-8'), ensure_ascii=False)


def open_map(ctx, js='ok', css='ok', extra=''):
    """js／css：'ok' 放行、'hang' 不回應（之後可呼叫 release(p) 放行）、'abort' 載不到"""
    p = ctx.new_page()
    p.add_init_script(C.LOG_JS)
    p.add_init_script(COUNT_MAP)
    p.errs, p.held = [], []
    p.on('pageerror', lambda e: p.errs.append(str(e)))

    def handler(mode):
        def handle(route):
            if mode == 'hang':
                p.held.append(route)
            elif mode == 'abort':
                route.abort()
            else:
                route.continue_()
        return handle
    p.route('**/leaflet.min.js', handler(js))
    p.route('**/leaflet.min.css', handler(css))
    p.route('**/tile.openstreetmap.org/**', lambda r: r.fulfill(status=200, content_type='image/png', body=TILE))
    p.goto(C.url((C.HQ['lat'], C.HQ['lng']), extra=extra), wait_until='commit')   # 檔案不回應時 load 事件不會來
    return p


def release(p):
    for r in p.held:
        r.continue_()
    p.held.clear()


def ready(p, label):
    p.wait_for_function('() => { const c = document.getElementById("clock"); return c && c.textContent !== "--:--"; }', timeout=6000)
    p.wait_for_function('(n) => document.getElementById("storeName").textContent === n', arg=C.HQ['name'], timeout=8000)
    p.wait_for_function('!document.getElementById("btnIn").disabled', timeout=8000)
    ok(label + '：時鐘、登入、定位照常，上班鍵亮', True)


def punch_in(p, label):
    p.click('#btnIn')
    C.wait_msg(p, '上班打卡成功')
    ok(label + '：打得了上班卡、沒有 JS 錯誤', not p.errs, p.errs)


def no_map(p, label):
    ok(label + '：地圖留灰、沒有建地圖', p.evaluate('window.__maps') == 0 and p.locator('#map.leaflet-container').count() == 0, p.evaluate('window.__maps'))


def drawn(p, label, n=2):
    p.wait_for_function('(n) => document.querySelectorAll("#map .leaflet-overlay-pane path").length === n', arg=n, timeout=10000)
    p.wait_for_timeout(800)   # 等縮放動畫停
    ok(label + '：地圖畫出來、只建一次、沒有 JS 錯誤', p.evaluate('window.__maps') == 1 and not p.errs, (p.evaluate('window.__maps'), p.errs))
    return p.evaluate(SHAPES)


def c_normal(ctx):
    p = open_map(ctx)
    ready(p, '正常載入')
    normal['shapes'] = drawn(p, '正常載入')
    ok('正常載入：目前位置＋店家圈', [s[0] for s in normal['shapes']] == ['#2a6b5e', '#fff'], normal['shapes'])


def c_hang(ctx):
    p = open_map(ctx, js='hang', css='hang')
    ready(p, 'cdnjs 不回應')
    punch_in(p, 'cdnjs 不回應')
    no_map(p, 'cdnjs 不回應')


def c_late(ctx):
    for label, js, css in (('兩個檔都晚到', 'hang', 'hang'), ('只有 JS 晚到', 'hang', 'ok'), ('只有 CSS 晚到', 'ok', 'hang')):
        reset_events()
        p = open_map(ctx, js=js, css=css)
        ready(p, label)
        no_map(p, label + '（還沒到）')
        release(p)
        shapes = drawn(p, label)
        ok(label + '：位置、店家圈、縮放和正常載入一樣', shapes == normal.get('shapes'), (shapes, normal.get('shapes')))
        p.close()


def c_fail(ctx):
    for label, js, css in (('兩個檔都載入失敗', 'abort', 'abort'), ('只有 JS 失敗', 'abort', 'ok'), ('只有 CSS 失敗', 'ok', 'abort')):
        reset_events()
        p = open_map(ctx, js=js, css=css)
        ready(p, label)
        punch_in(p, label)
        no_map(p, label)
        p.close()


def c_qr_late(ctx):
    p = open_map(ctx, js='hang', extra='&qr=hq~x')
    p.wait_for_function('(n) => document.getElementById("storeName").textContent === n', arg=C.HQ['name'], timeout=8000)
    release(p)
    shapes = drawn(p, 'QR 頁晚到', n=1)
    ok('QR 頁晚到：只補店家圈（沒定位）', shapes[0][0] == '#2a6b5e', shapes)


def c_sched_late(ctx):
    p = open_map(ctx, js='hang', extra='&view=sched')
    p.wait_for_selector('#schedView', state='visible', timeout=8000)
    release(p)
    p.wait_for_function('!!window.L', timeout=10000)
    p.wait_for_timeout(500)
    no_map(p, '班表頁晚到')


def main():
    proc = C.start_mock()
    engine = os.environ.get('E2E_ENGINE', 'chromium')
    try:
        with sync_playwright() as pw:
            br = getattr(pw, engine).launch()
            bind_u1(br)
            for name, fn in (('正常載入', c_normal), ('cdnjs 不回應', c_hang), ('晚到補畫', c_late), ('載入失敗', c_fail),
                             ('QR 頁晚到', c_qr_late), ('班表頁晚到', c_sched_late)):
                case(name, fn, br)
            br.close()
    finally:
        proc.kill()
    print('%s：通過 %d 項，失敗 %d 段%s' % (engine, passed, len(failed), '（%s）' % '、'.join(failed) if failed else ''))
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
