# 打卡紀錄分頁「同仁」下拉換單位不更新（2026-12-05，fix/punch-who-stale）：
# 真的 payroll.html ＋ Chromium，後端全用 playwright 攔下來假回（虛構資料，不連任何正式服務）。
# 用法（repo 根目錄）：/usr/bin/python3 tests/ui/punch-who-stale-e2e.py
#   環境變數 PUNCHWHO_ROOT＝含 payroll.html 的資料夾（預設 repo 根目錄；放改動前的檔案就能驗「改回舊寫法會紅」）
#   本機靜態伺服器綁 127.0.0.1 隨機埠，跑完自己關；不碰別的埠。
# 驗：
#   1 甲店→乙店（人數剛好相同）：下拉換成乙店名單、選取回到「全部同仁」
#   2 同單位換月份、名單沒變：選了甲二仍是甲二、查詢帶甲二的工號
#   3 同單位換月份、名單多一人：選項更新、甲二仍被選
#   4 選了甲二再換單位：下拉回「全部同仁」、查詢不帶上一個單位的工號、畫面不是空的
#   5 「重新整理」「全部同仁」切換照常
import json, os, sys, threading, http.server, socketserver, functools

ROOT = os.path.abspath(os.environ.get('PUNCHWHO_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra) if extra != '' and not cond else ''), flush=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT)); srv.daemon_threads = True
BASE = 'http://127.0.0.1:%d' % srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

STORES = [{'code': 'A', 'name': '甲店', 'clock_ss_id': 'ssA', 'active': 'true', 'sort': 1},
          {'code': 'B', 'name': '乙店', 'clock_ss_id': 'ssB', 'active': 'true', 'sort': 2}]
ROSTER = {'A': [('A01', '甲一'), ('A02', '甲二'), ('A03', '甲三')],
          'B': [('B01', '乙一'), ('B02', '乙二'), ('B03', '乙三')]}     # 人數相同、內容不同
EXTRA_A_1212 = ('A04', '甲四')                                           # 2026-12 甲店多一人
punch_calls = []
def roster_for(st, ym):
    r = list(ROSTER[st])
    if st == 'A' and ym == '2026-12': r.append(EXTRA_A_1212)
    return r
def emp(i, n): return {'emp_id': i, 'name': n, 'is_full_time': 'true', 'active': 'true', 'base': '30000', 'store': i[0]}
def backend(bd):
    a, st = bd.get('action'), str(bd.get('store') or 'A')
    if a == 'payroll_master_get': return {'ok': True, 'master': [emp(i, n) for i, n in ROSTER.get(st, [])], 'config': {}, 'stores': STORES}
    if a == 'payroll_month':
        return {'ok': True, 'ym': bd.get('ym'), 'store': st, 'inputs': {}, 'run': None, 'config': {}, 'master': [emp(i, n) for i, n in ROSTER.get(st, [])], 'stores': STORES}
    if a == 'payroll_punch':
        ym, who = bd.get('ym'), bd.get('emp_id') or ''
        punch_calls.append({'store': st, 'ym': ym, 'who': who})
        ro = roster_for(st, ym)
        shown = [(i, n) for i, n in ro if not who or i == who]
        rows = [{'date': ym + '-02', 'emp_id': i, 'name': n, 'punches': [], 'approved_hours': 8, 'status_text': '', 'periods': '09-17', 'manager_name': 'm'} for i, n in shown]
        summ = [{'name': n, 'hours': 8, 'abnormal': 0, 'leave_h': 0, 'miss': 0, 'late': 0, 'early': 0} for i, n in shown]
        return {'ok': True, 'roster': [{'emp_id': i, 'name': n} for i, n in ro], 'rows': rows, 'summary': summ}
    return {'ok': True}
def router(route):
    req = route.request
    if req.method != 'POST': route.continue_(); return
    try: bd = json.loads(req.post_data or '{}')
    except Exception: bd = {}
    route.fulfill(status=200, content_type='application/json', body=json.dumps(backend(bd)))

try:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        pg = b.new_page(viewport={'width': 1360, 'height': 900})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('dialog', lambda d: d.accept())
        pg.route('**/*', router)
        opts = lambda: pg.evaluate("[...document.querySelectorAll('#punchWho option')].map(o=>o.textContent)")
        val = lambda: pg.evaluate("document.getElementById('punchWho').value")
        body = lambda: pg.evaluate("document.getElementById('punchBody').textContent")
        def settle(): pg.wait_for_timeout(900)
        def pick_store(c): pg.select_option('#storeSel', c); settle()
        def set_ym(v): pg.fill('#ym', v); pg.dispatch_event('#ym', 'change'); settle()
        def pick_who(v): pg.select_option('#punchWho', v); settle()

        pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
        pg.evaluate("localStorage.setItem('pay_store','A')"); pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
        set_ym('2026-11')
        pg.click('button[data-p="punch"]'); settle()
        ok('0 前提：甲店名單載入（全部同仁＋甲一～甲三）', opts() == ['全部同仁', '甲一', '甲二', '甲三'], opts())

        # 1 人數相同的單位互換
        pick_store('B')
        ok('1 甲店→乙店（同樣 3 人）：下拉換成乙店名單', opts() == ['全部同仁', '乙一', '乙二', '乙三'], opts())
        ok('1 選取回到「全部同仁」', val() == '', val())
        ok('1 畫面內容是乙店', '乙一' in body() and '甲一' not in body(), body()[:60])
        pick_store('A')
        ok('1 乙店→甲店：下拉換回甲店名單', opts() == ['全部同仁', '甲一', '甲二', '甲三'], opts())

        # 2 同單位換月份、名單沒變
        pick_who('A02')
        ok('2 選甲二：查詢帶甲二工號、畫面只有甲二', punch_calls[-1]['who'] == 'A02' and '甲二' in body() and '甲一' not in body(), punch_calls[-1])
        set_ym('2026-10')
        ok('2 換到 10 月（名單沒變）：仍選甲二', val() == 'A02', val())
        ok('2 換月份的查詢帶甲二工號', punch_calls[-1]['who'] == 'A02' and punch_calls[-1]['ym'] == '2026-10', punch_calls[-1])

        # 3 同單位換月份、名單多一人
        set_ym('2026-12')
        ok('3 換到 12 月（甲店多甲四）：選項更新', opts() == ['全部同仁', '甲一', '甲二', '甲三', '甲四'], opts())
        ok('3 甲二還在：保留選取', val() == 'A02', val())
        ok('3 查詢帶甲二工號', punch_calls[-1]['who'] == 'A02' and punch_calls[-1]['ym'] == '2026-12', punch_calls[-1])

        # 4 選了人再換單位
        n0 = len(punch_calls)
        pick_store('B')
        ok('4 選了甲二再換乙店：下拉換成乙店名單、回「全部同仁」', opts() == ['全部同仁', '乙一', '乙二', '乙三'] and val() == '', (opts(), val()))
        ok('4 換單位的查詢沒帶上一個單位的工號', all(c['who'] == '' for c in punch_calls[n0:]) and len(punch_calls) > n0, punch_calls[n0:])
        ok('4 畫面不是空的（顯示乙店三位）', '乙一' in body() and '乙三' in body(), body()[:60])

        # 5 一般操作照常
        pick_who('B02')
        ok('5 選乙二：只剩乙二', '乙二' in body() and '乙一' not in body())
        pick_who('')
        ok('5 回「全部同仁」：三位都在', '乙一' in body() and '乙三' in body())
        n1 = len(punch_calls); pg.click('#p-punch button:text-is("重新整理")'); settle()
        ok('5 「重新整理」重查一次', len(punch_calls) == n1 + 1, len(punch_calls) - n1)
        ok('無頁面錯誤（與打卡紀錄有關的）', not [e for e in errs if 'punch' in e.lower() or 'roster' in e.lower()], errs[:3])
        b.close()
finally:
    srv.shutdown()

bad = [n for n, c in results if not c]
print('\n%d 項，通過 %d，失敗 %d' % (len(results), len(results) - len(bad), len(bad)))
sys.exit(1 if bad else 0)
