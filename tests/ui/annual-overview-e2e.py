# 集團總覽「同仁剩餘特休」（2026-12-30）：真的 payroll.html ＋ Chromium、WebKit，後端全用 playwright 攔下來假回（虛構資料，不連任何正式服務）。
# 用法（repo 根目錄）：/usr/bin/python3 tests/ui/annual-overview-e2e.py [截圖資料夾]
#   本機靜態伺服器綁 127.0.0.1 隨機埠，跑完自己關。匯出那段要連得到 cdnjs（跟現有匯出一樣的 Excel 元件）。
# 驗：按了才讀；失敗單位標「讀取失敗」、重試恢復；只有讀取請求；下載的 xlsx 列與畫面同序同值、失敗時檔名與第一列有標；
#     390／320 寬不橫向溢出、按鈕點得到且夠高。
import functools, http.server, io, json, os, re, socketserver, sys, threading, zipfile
from xml.etree import ElementTree as ET

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra) if extra != '' and not cond else ''), flush=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT)); srv.daemon_threads = True
BASE = 'http://127.0.0.1:%d' % srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

STORES = [{'code': c, 'name': n, 'clock_ss_id': 'ss' + c, 'active': 'true'} for c, n in
          (('A', '小辛辣測試光復'), ('B', '墨竹亭測試台中美村'), ('C', '測試央廚'))]
def emp(i, name, **kw):
    return dict({'emp_id': i, 'name': name, 'store': i[0], 'is_full_time': 'true', 'active': 'true', 'hire_date': '2020-01-01', 'leave_date': ''}, **kw)
MASTER = {'A': [emp('A1', '測試同仁甲甲甲'), emp('A2', '=1+1'), emp('A3', '計時同仁', is_full_time='false', labor_ins=500)],
          'B': [emp('B1', '測試同仁甲甲甲'), emp('B2', '超休同仁', hire_date='')],
          'C': [emp('C1', '央廚同仁')]}
def left(days, used, rest): return {'days': days, 'used_h': used, 'left_h': rest, 'left_days': round(rest / 8 * 10) / 10, 'pe': ''}
ANNUAL = {'A': {'A1': left(7, 12, 44), 'A2': left(7, 60, -4), 'A3': left(3, 0, 13.8)}, 'B': {'B1': left(14, 0, 112), 'B2': None}, 'C': {'C1': left(30, 0, 240)}}

def xlsx_rows(path):
    z = zipfile.ZipFile(path); ns = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    shared = [''.join(t.text or '' for t in si.iter(ns + 't')) for si in ET.fromstring(z.read('xl/sharedStrings.xml')).iter(ns + 'si')] if 'xl/sharedStrings.xml' in z.namelist() else []
    out = []
    for row in ET.fromstring(z.read('xl/worksheets/sheet1.xml')).iter(ns + 'row'):
        cells = {}
        for c in row.iter(ns + 'c'):
            col = 0
            for ch in re.match(r'[A-Z]+', c.get('r')).group(0): col = col * 26 + ord(ch) - 64
            v = c.find(ns + 'v'); t = c.get('t')
            if c.find(ns + 'f') is not None: val = '<formula>'
            elif t == 's': val = shared[int(v.text)]
            elif t == 'str': val = v.text or ''
            elif t == 'inlineStr': val = ''.join(x.text or '' for x in c.iter(ns + 't'))
            elif v is None: val = ''
            else: val = float(v.text); val = int(val) if val == int(val) else val
            cells[col] = val
        out.append([cells.get(i, '') for i in range(1, (max(cells) if cells else 0) + 1)])
    return out

try:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        for bname in ('chromium', 'webkit'):
            b = getattr(pw, bname).launch()
            for width in (390, 320, 1280):
                tag = '%s %d' % (bname, width)
                ctx = b.new_context(viewport={'width': width, 'height': 800}, accept_downloads=True)
                pg = ctx.new_page(); errs, seen, cfg = [], [], {'fail': {'B'}}
                pg.on('pageerror', lambda e: errs.append(str(e)))
                def router(route):
                    req = route.request
                    if req.method != 'POST': route.continue_(); return
                    bd = json.loads(req.post_data or '{}'); a = bd.get('action'); st = bd.get('store'); seen.append(bd)
                    def send(j): route.fulfill(status=200, content_type='application/json', body=json.dumps(j))
                    if a == 'payroll_master_get': send({'ok': True, 'store': st or 'A', 'master': MASTER.get(st or 'A', []), 'config': {}, 'stores': STORES})
                    elif a == 'payroll_annual_left':
                        if st in cfg['fail']: send({'ok': False, 'error': 'server_error', 'message': '讀取失敗（測試）'})
                        else: send({'ok': True, 'store': st, 'ym': '2026-12', 'annual': ANNUAL[st]})
                    elif a == 'payroll_month': send({'ok': True, 'ym': bd.get('ym'), 'store': st, 'inputs': {}, 'run': None, 'config': {}})
                    else: send({'ok': True})
                pg.route(BASE + '/**', router)
                pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
                al = lambda: [x for x in seen if x.get('action') == 'payroll_annual_left']
                pg.click('#nav button[data-p="group"]'); pg.wait_for_timeout(500)
                ok(tag + ' 開集團總覽不自動讀', len(al()) == 0 and pg.locator('#alLoadBtn').is_visible())
                n0 = len(seen)
                pg.click('#alLoadBtn')
                pg.wait_for_function("document.querySelector('#alStat').textContent.includes('已讀 3／3') && !document.querySelector('#alStat').textContent.includes('讀取中')", timeout=15000)
                ok(tag + ' 只送兩支讀取', sorted({x['action'] for x in seen[n0:]}) == ['payroll_annual_left', 'payroll_master_get'], {x['action'] for x in seen[n0:]})
                screen = lambda: [r.strip() for r in pg.locator('.al-tbl tbody tr').all_inner_texts()]
                s = screen()
                ok(tag + ' 失敗單位置頂標讀取失敗、可重試', '墨竹亭測試台中美村' in s[0] and '讀取失敗' in s[0] and pg.locator('button[data-al="B"]').is_visible(), s[:1])
                over = pg.evaluate("""() => { const d = document.documentElement, s = document.querySelector('#alBody .scroll');
                    const btns = ['#alLoadBtn', '#alStore', '#alSort', '#alXlsxBtn', 'button[data-al="B"]'].map(q => { const r = document.querySelector(q).getBoundingClientRect(); return {q, h: r.height, l: r.left, r: r.right}; });
                    return {page: d.scrollWidth - d.clientWidth, table: s.scrollWidth - s.clientWidth, vw: d.clientWidth, btns}; }""")
                ok(tag + ' 頁面與表格不橫向溢出', over['page'] <= 0 and over['table'] <= 1, over)   # WebKit 在 body zoom:1.25 下 scrollWidth 有 1px 進位誤差（表格與容器寬度相同）
                ok(tag + ' 按鈕在畫面內、至少 44px 高', all(x['l'] >= 0 and x['r'] <= width and x['h'] >= 44 for x in over['btns']), over['btns'])
                if SHOTS and bname == 'chromium':
                    os.makedirs(SHOTS, exist_ok=True); pg.locator('#alStat').scroll_into_view_if_needed()
                    pg.screenshot(path=os.path.join(SHOTS, 'annual-%d.png' % width), full_page=True)
                def export():
                    with pg.expect_download(timeout=30000) as dl: pg.click('#alXlsxBtn')
                    d = dl.value; p = d.path()
                    return d.suggested_filename, xlsx_rows(p)
                name, x = export()
                ok(tag + ' 失敗時檔名標【不完整】', name.startswith('【不完整】同仁剩餘特休_') and name.endswith('.xlsx'), name)
                ok(tag + ' 失敗時第一列寫哪個單位', x[0] == ['不完整資料：以下單位讀取失敗 — 墨竹亭測試台中美村'], x[0])
                ok(tag + ' 失敗單位逐格讀取失敗', x[6][:9] == ['墨竹亭測試台中美村'] + ['讀取失敗'] * 8, x[6])
                cfg['fail'] = set()
                pg.click('button[data-al="B"]')
                pg.wait_for_function("!document.querySelector('#alBody').textContent.includes('讀取失敗') && !document.querySelector('#alXlsxBtn').disabled", timeout=15000)
                ok(tag + ' 重試成功後恢復', any('超休同仁' in r for r in screen()))
                pg.select_option('#alSort', 'asc')
                s = screen(); name, x = export()
                head = next(i for i, r in enumerate(x) if r and r[0] == '單位')
                body = x[head + 1:]
                ok(tag + ' 檔名不再標不完整', name.startswith('同仁剩餘特休_'), name)
                ok(tag + ' 檔案列數與順序同畫面', len(body) == len(s) and all(r[1].lstrip("'") in t and r[0] in t for r, t in zip(body, s)), (body, s))
                nums = lambda t: re.findall(r'(-?[\d.]+) (?:H|天)', t)
                ok(tag + ' 檔案數字同畫面', all([str(v) for v in r[3:9] if v != '—'] == nums(t) for r, t in zip(body, s)), [(r[3:9], nums(t)) for r, t in zip(body, s)])
                ok(tag + ' =1+1 是文字不是公式', any(r[1] == "'=1+1" for r in body) and not any('<formula>' in r for r in body), body)
                pg.select_option('#alStore', 'C')
                ok(tag + ' 篩單位', len(screen()) == 1 and '央廚同仁' in screen()[0], screen())
                ok(tag + ' 沒有前端錯誤', not errs, errs)
                ctx.close()
            b.close()
finally:
    srv.shutdown()

bad = [n for n, c in results if not c]
print('\n%d 通過、%d 失敗' % (len(results) - len(bad), len(bad)))
sys.exit(1 if bad or not results else 0)
