#!/usr/bin/env python3
"""LINE 打卡頁（clock-line.html）「LINE 登入卡住／失敗」時畫面要有提示（2026-12-30）。

用法：/usr/bin/python3 e2e/line_login.py          （E2E_ENGINE=webkit 換引擎；E2E_MOCK_PORT 換埠，預設 8957）
LINE 的 SDK 網址在瀏覽器裡攔下來換成假的（不回應／載不到／init 不回應／init 被拒絕），不會連到 LINE。
每一段都跑完才結算（拿舊版頁面跑時看得到全部失敗項）。等待秒數用只在本機有效的 ?login_slow_ms=／?login_stuck_ms= 縮短。
"""
import os
import sys
import traceback

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('E2E_MOCK_PORT', '8957')
import clock_line as C  # noqa: E402

SDK = '**/liff/edge/**'
# 假的 LINE SDK：init 停著，等測試呼叫 window.__liffOk()／__liffFail()
FAKE_SDK = """
window.liff = {
  init: function () { window.__inits = (window.__inits || 0) + 1;
    return new Promise(function (res, rej) { window.__liffOk = res; window.__liffFail = function () { rej(new Error('INIT_FAILED')); };
      if (window.__autoInit === 'ok') res(); if (window.__autoInit === 'fail') rej(new Error('INIT_FAILED')); }); },
  isLoggedIn: function () { return true; }, login: function () {},
  isInClient: function () { return !!window.__inClient; },
  getIDToken: function () { return 'MOCK_ID_TOKEN_U1'; }, getDecodedIDToken: function () { return { sub: 'U1' }; },
  sendMessages: function () { return Promise.resolve(); }, closeWindow: function () {}
};
"""
# 記下 #msg 出現「定位中…」幾次（＝start() 跑幾次）
COUNT_JS = """
window.__starts = 0;
new MutationObserver(function (ms) { ms.forEach(function (m) { if (m.target.id !== 'msg') return;
  m.addedNodes.forEach(function (n) { if (n.textContent === '定位中…') window.__starts++; }); }); })
  .observe(document, { childList: true, subtree: true });
"""
SLOW, STUCK, FAST = 'LINE 登入較慢，請稍候', 'LINE 登入沒有回應', '&login_slow_ms=400&login_stuck_ms=1500'
NOT_LINE = '請從 LINE 官方帳號'
LINE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.1.0'

passed, failed = 0, []


def ok(name, cond, detail=''):
    global passed
    if not cond:
        raise AssertionError(name + ('：' + str(detail) if detail else ''))
    passed += 1
    print('✓ ' + name)


def case(name, fn, br):
    ctx = None
    try:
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
                pg.unroute_all(behavior='ignoreErrors')   # 停著沒回的 SDK 請求，關頁前放掉（不然收尾會印一堆 asyncio 訊息）
            ctx.close()


def page_url(extra=''):
    return C.BASE + '/clock-line.html?api=/api&loc=%s,%s&acc=10' % (C.HQ['lat'], C.HQ['lng']) + extra


def open_login(ctx, sdk, extra=FAST, pre=''):
    """sdk：'hang'（SDK 一直不回）、'abort'（載不到）、'fake'（假 SDK）、'empty'（載到但裡面沒東西）"""
    p = ctx.new_page()
    p.add_init_script(C.LOG_JS)
    p.add_init_script(COUNT_JS)
    if pre:
        p.add_init_script(pre)
    p.errs, p.held = [], []
    p.on('pageerror', lambda e: p.errs.append(str(e)))

    def handle(route):
        if sdk == 'hang':
            p.held.append(route)   # 不回應；測試要它晚到時再 fulfill
        elif sdk == 'abort':
            route.abort()
        else:
            route.fulfill(status=200, content_type='application/javascript', body=FAKE_SDK if sdk == 'fake' else '/* */')
    p.route(SDK, handle)
    p.goto(page_url(extra), wait_until='domcontentloaded')   # SDK 不回應時 load 事件不會來
    return p


def text(p, sel):
    return p.inner_text(sel)


def wait_text(p, needle, timeout=4000):
    try:
        p.wait_for_function('(s) => (document.getElementById("msg").textContent + document.getElementById("hint").textContent).indexOf(s) >= 0',
                            arg=needle, timeout=timeout)
    except Exception:
        raise AssertionError('等不到「%s」，畫面是 %r／店名 %r' % (needle, C.msg(p), text(p, '#storeName')))


def reload_shown(p):
    return p.locator('#btnReload').count() == 1 and p.is_visible('#btnReload')


def keys_off(p):
    return p.is_disabled('#btnIn') and p.is_disabled('#btnOut')


def n_status(p):
    return sum(1 for c in C.calls(p) if c.get('action') == 'liff_status')


def logged_in_ok(p, label):
    p.wait_for_function('(n) => document.getElementById("storeName").textContent === n', arg=C.HQ['name'], timeout=8000)
    p.wait_for_function('!document.getElementById("btnIn").disabled || !document.getElementById("btnOut").disabled', timeout=8000)
    p.wait_for_timeout(1900)   # 超過 ?login_stuck_ms：計時器沒收掉的話這時會蓋掉畫面
    m = C.msg(p)
    ok(label + '：店名、按鍵照常', text(p, '#storeName') == C.HQ['name'], (text(p, '#storeName'), m))
    ok(label + '：沒有登入提示、沒有「重新載入」鍵', 'LINE 登入' not in m and '重新載入' not in m and p.is_hidden('#btnReload'), m)
    ok(label + '：start() 只跑一次、只問一次開頁狀態', p.evaluate('window.__starts') == 1 and n_status(p) == 1, (p.evaluate('window.__starts'), n_status(p)))
    ok(label + '：沒有 JS 錯誤', not p.errs, p.errs)


def waiting(p, label):
    """登入中 → 8 秒提示 → 20 秒提示（秒數用參數縮短）"""
    p.wait_for_timeout(100)
    ok(label + '：登入完成前店名欄是「LINE 登入中…」，不寫「定位中…」', text(p, '#storeName') == 'LINE 登入中…' and '定位中' not in C.msg(p),
       (text(p, '#storeName'), C.msg(p)))
    wait_text(p, SLOW)
    ok(label + '：較慢提示附換網路說明與「重新載入」鍵、上下班鍵不亮', '換 Wi‑Fi' in C.msg(p) and '行動網路' in C.msg(p) and reload_shown(p) and keys_off(p)
       and p.is_hidden('#btnRetry') and p.is_hidden('#btnHelp'), C.msg(p))
    wait_text(p, STUCK)
    ok(label + '：更久 → 說明關掉重開／告知主管，「重新載入」鍵還在', '從選單按「打卡」重開' in C.msg(p) and '告知主管' in C.msg(p) and reload_shown(p) and keys_off(p), C.msg(p))


def bind_u1(br):
    """mock 剛起來時 U1 還沒綁定：先綁在總部，之後的「登入成功」段落才會走到可以打卡的畫面。"""
    ctx = br.new_context()
    try:
        p = ctx.new_page()
        p.goto(C.url((C.HQ['lat'], C.HQ['lng'])))
        p.wait_for_selector('#bindBox:not([hidden])', timeout=10000)
        p.fill('#bindName', '測試一')
        p.click('#btnBind')
        p.wait_for_function('document.getElementById("who").textContent === "測試一"', timeout=10000)
    finally:
        ctx.close()


def c_sdk_hang(ctx):
    p = open_login(ctx, 'hang')
    waiting(p, 'SDK 不回應')
    ok('SDK 不回應：沒有打任何後端', n_status(p) == 0 and len(p.held) == 1, (C.calls(p), len(p.held)))
    p.held[0].fulfill(status=200, content_type='application/javascript', body='window.__autoInit = "ok";' + FAKE_SDK)
    logged_in_ok(p, 'SDK 晚到')


def c_init_hang(ctx):
    p = open_login(ctx, 'fake')
    waiting(p, 'init 不回應')
    p.evaluate('window.__liffOk()')
    logged_in_ok(p, 'init 晚到成功')
    ok('init 晚到成功：沒有自動重整、init 只呼叫一次', p.evaluate('window.__inits') == 1, p.evaluate('window.__inits'))


def c_reload(ctx):
    p = open_login(ctx, 'fake')
    wait_text(p, SLOW)
    p.evaluate('window.__mark = 1')
    with p.expect_navigation(wait_until='domcontentloaded'):
        p.click('#btnReload')
    p.wait_for_function('document.getElementById("storeName").textContent === "LINE 登入中…"', timeout=4000)
    ok('「重新載入」＝整頁重整', p.evaluate('window.__mark === undefined'))


def c_sdk_fail(ctx):
    for label, sdk in (('SDK 載入失敗', 'abort'), ('SDK 載到但沒有內容', 'empty')):
        p = open_login(ctx, sdk)
        wait_text(p, '連線失敗')
        p.wait_for_timeout(1900)
        ok(label + '：顯示連線失敗＋「重新載入」，不叫人「從 LINE 打開」、之後也不被登入較慢蓋掉',
           '連線失敗' in C.msg(p) and NOT_LINE not in C.msg(p) and SLOW not in C.msg(p) and STUCK not in C.msg(p) and reload_shown(p) and keys_off(p), C.msg(p))
        ok(label + '：店名欄不停在「登入中／定位中」', '中…' not in text(p, '#storeName'), text(p, '#storeName'))
        ok(label + '：沒有 JS 錯誤', not p.errs, p.errs)
        p.close()


def c_init_reject_line(ctx):
    p = open_login(ctx, 'fake', pre='window.__autoInit = "fail"; window.__inClient = true;')
    wait_text(p, 'LINE 登入失敗')
    p.wait_for_timeout(1900)
    ok('LINE 裡登入被拒絕：登入失敗＋「重新載入」，不叫人「從 LINE 打開」', 'LINE 登入失敗' in C.msg(p) and NOT_LINE not in C.msg(p) and reload_shown(p) and keys_off(p)
       and '中…' not in text(p, '#storeName') and STUCK not in C.msg(p), (C.msg(p), text(p, '#storeName')))
    ok('LINE 裡登入被拒絕：沒有 JS 錯誤', not p.errs, p.errs)


def c_init_reject_ua(ctx):
    br = ctx.browser
    lc = br.new_context(viewport={'width': 390, 'height': 844}, user_agent=LINE_UA)
    try:
        p = open_login(lc, 'fake', pre='window.__autoInit = "fail";')   # isInClient 回 false，只靠 userAgent 認得在 LINE 裡
        wait_text(p, 'LINE 登入失敗')
        ok('userAgent 有 Line/ 也算在 LINE 裡', reload_shown(p) and NOT_LINE not in C.msg(p), C.msg(p))
    finally:
        lc.close()


def c_init_reject_outside(ctx):
    p = open_login(ctx, 'fake', pre='window.__autoInit = "fail";')
    wait_text(p, NOT_LINE)
    p.wait_for_timeout(1900)
    ok('不在 LINE 裡登入被拒絕：維持原文案、沒有「重新載入」', NOT_LINE in C.msg(p) and p.is_hidden('#btnReload') and 'LINE 登入' not in C.msg(p)
       and '中…' not in text(p, '#storeName'), (C.msg(p), text(p, '#storeName')))


def c_normal(ctx):
    p = open_login(ctx, 'fake', pre='window.__autoInit = "ok";')
    logged_in_ok(p, '正常登入（假 SDK）')
    p.close()
    p = open_login(ctx, 'fake', extra=FAST + '&mock_uid=U1')
    logged_in_ok(p, '正常登入（mock_uid）')


def c_default_secs(ctx):
    p = open_login(ctx, 'fake', extra='')
    p.wait_for_timeout(6000)
    ok('預設秒數：6 秒時還沒有提示', p.is_hidden('#btnReload') and C.msg(p).strip() == '', C.msg(p))
    wait_text(p, SLOW, timeout=4000)
    ok('預設秒數：約 8 秒出現較慢提示', reload_shown(p))
    p.wait_for_timeout(9000)
    ok('預設秒數：17 秒還是較慢提示', SLOW in C.msg(p), C.msg(p))
    wait_text(p, STUCK, timeout=5000)
    ok('預設秒數：約 20 秒改成沒有回應', reload_shown(p))


def c_other_views(ctx):
    for view, box in (('req', '#reqView'), ('sched', '#schedView')):
        p = open_login(ctx, 'fake', extra=FAST + '&view=' + view)
        wait_text(p, SLOW)
        ok('%s 頁登入卡住：提示與「重新載入」看得到' % view, p.is_visible('#msg') and SLOW in text(p, '#msg') and reload_shown(p) and p.is_hidden(box), C.msg(p))
        wait_text(p, STUCK)
        ok('%s 頁登入更久：沒有回應的說明看得到' % view, p.is_visible('#msg') and STUCK in text(p, '#msg'), C.msg(p))
        p.evaluate('window.__liffOk()')
        p.wait_for_selector(box, state='visible', timeout=8000)
        ok('%s 頁晚到成功：打開該頁、打卡卡片收起' % view, p.is_hidden('#punchCard') and p.is_hidden('#btnReload') and not p.errs, p.errs)
        p.close()


def c_qr(ctx):
    p = open_login(ctx, 'fake', extra=FAST + '&qr=zzz~bad')
    wait_text(p, SLOW)
    p.evaluate('window.__liffOk()')
    wait_text(p, '看不懂這個 QR 碼')
    ok('QR 頁晚到登入：收掉提示與按鍵、店名欄沒有留下「LINE 登入中…」', p.is_hidden('#btnReload') and 'LINE 登入' not in text(p, '#storeName') + C.msg(p),
       (text(p, '#storeName'), C.msg(p)))


def c_screenshot(ctx):
    p = open_login(ctx, 'fake', extra='&login_slow_ms=300&login_stuck_ms=60000')
    wait_text(p, SLOW)
    os.makedirs(C.SHOTS, exist_ok=True)
    shot = os.path.join(C.SHOTS, 'LINE登入較慢_390.png')
    p.screenshot(path=shot)
    box = p.locator('#btnReload').bounding_box()
    ok('390 寬：「重新載入」鍵在第一屏內、沒有橫向捲動', box and box['y'] + box['height'] <= 844 and p.evaluate('document.documentElement.scrollWidth') <= 390, box)
    print('截圖：' + shot)


def main():
    proc = C.start_mock()
    engine = os.environ.get('E2E_ENGINE', 'chromium')
    try:
        with sync_playwright() as pw:
            br = getattr(pw, engine).launch()
            bind_u1(br)
            for name, fn in (('SDK 不回應', c_sdk_hang), ('init 不回應', c_init_hang), ('重新載入鍵', c_reload), ('SDK 載入失敗', c_sdk_fail),
                             ('LINE 裡被拒絕', c_init_reject_line), ('LINE UA 被拒絕', c_init_reject_ua), ('LINE 外被拒絕', c_init_reject_outside),
                             ('正常登入', c_normal), ('預設秒數', c_default_secs), ('申請／班表頁', c_other_views), ('QR 頁', c_qr), ('390 截圖', c_screenshot)):
                case(name, fn, br)
            br.close()
    finally:
        proc.kill()
    print('%s：通過 %d 項，失敗 %d 段%s' % (engine, passed, len(failed), '（%s）' % '、'.join(failed) if failed else ''))
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
