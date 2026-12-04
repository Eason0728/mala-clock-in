# 出勤紀錄表的門市與月份跟著頁面最上方（2026-12-04，feat/att-follow-top）：真的 payroll.html ＋ Chromium，後端全用 playwright 攔下來假回（虛構資料，不連任何正式服務）。
# 用法（repo 根目錄）：/usr/bin/python3 tests/ui/att-follow-top-e2e.py [截圖資料夾]
#   本機靜態伺服器綁 127.0.0.1 隨機埠，跑完自己關；不碰別的埠。
# 驗：
#   1 下方沒有門市／月份選單，只剩同仁；開出勤紀錄表＝最上方的門市與月份
#   2 在出勤分頁換最上方門市／月份（含上個月、下個月按鈕）→ 表自動換、請求帶新的店月
#   3 快速連切、舊回應晚到不蓋掉新的
#   4 不在出勤分頁換 → 不多打出勤 API，切回來才打一次
#   5 未存變更確認按取消 → 出勤表不動、不多打 API
#   6 沒有打卡系統的單位 → 提示、匯出不會匯出舊資料；選回有打卡的恢復
#   7 同仁選單：同單位換月份保留、換到沒有這位的單位回「全部」
#   8 已鎖定月份照樣看、照樣能匯出（PDF 按鈕掛上列印版面）
import json, os, re, sys, threading, http.server, socketserver, functools

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra) if extra != '' and not cond else ''), flush=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
Handler = functools.partial(Quiet, directory=ROOT)
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), Handler); srv.daemon_threads = True
BASE = 'http://127.0.0.1:%d' % srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

STORES = [{'code': 'A', 'name': '甲店', 'clock_ss_id': 'ssA', 'active': 'true', 'sort': 1},
          {'code': 'B', 'name': '乙店', 'clock_ss_id': 'ssB', 'active': 'true', 'sort': 2},
          {'code': 'C', 'name': '丙店（沒有打卡）', 'clock_ss_id': '', 'active': 'true', 'sort': 3}]
EMPS = {'A': [('A1', '甲一'), ('A2', '甲二')], 'B': [('B1', '乙一')]}
LOCKED = {'2026-10'}

def export_rsp(store, ym):
    import calendar
    y, m = int(ym[:4]), int(ym[5:])
    days = [{'date': '%s-%02d' % (ym, d), 'weekday': '一', 'segments': [], 'invalid': [], 'approved': False, 'periods': '', 'approved_hours': None, 'status_text': '', 'leave': [], 'leave_hours': 0}
            for d in range(1, calendar.monthrange(y, m)[1] + 1)]
    emps = [{'emp_id': i, 'name': n, 'active': True, 'days': days, 'totals': {'approved_hours': 0, 'leave_hours': 0, 'work_days': 0, 'pending_days': 0}} for i, n in EMPS[store]]
    return {'ok': True, 'store': store, 'store_name': {s['code']: s['name'] for s in STORES}[store], 'ym': ym, 'generated_at': '2026-12-04T10:00:00+08:00', 'employees': emps}

try:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        pg = b.new_page(viewport={'width': 1360, 'height': 900})
        errs, seen, hold, dialogs = [], [], {}, []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        dec = {'accept': True}
        def on_dialog(d):
            dialogs.append(d.message); (d.accept() if dec['accept'] else d.dismiss())
        pg.on('dialog', on_dialog)
        pg.add_init_script("window.print=function(){ window.__printed=(window.__printed||0)+1 }")
        def router(route):
            req = route.request
            if req.method != 'POST':
                route.continue_(); return
            try: bd = json.loads(req.post_data or '{}')
            except Exception: bd = {}
            a = bd.get('action'); seen.append(bd)
            def send(j): route.fulfill(status=200, content_type='application/json', body=json.dumps(j))
            if a == 'payroll_master_get': send({'ok': True, 'master': [], 'config': {}, 'stores': STORES})
            elif a == 'payroll_month':
                send({'ok': True, 'ym': bd.get('ym'), 'store': bd.get('store'), 'inputs': {}, 'run': {'status': 'final', 'results': []} if bd.get('ym') in LOCKED else None, 'config': {}})
            elif a == 'payroll_attendance_export':
                if bd.get('store') in hold and hold[bd['store']] == 'wait':
                    hold[bd['store']] = route; return   # 先擱著，測試程式手動放行
                send(export_rsp(bd['store'], bd['ym']))
            else: send({'ok': True})
        pg.route('**/*', router)
        exp = lambda: [x for x in seen if x.get('action') == 'payroll_attendance_export']
        stat = lambda: pg.inner_text('#axStat')
        body = lambda: pg.inner_text('#axBody')
        def pick_store(code):
            pg.select_option('#storeSel', code); pg.wait_for_timeout(600)
        def set_ym(v):
            pg.fill('#ym', v); pg.dispatch_event('#ym', 'change'); pg.wait_for_timeout(600)

        pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
        pg.evaluate("localStorage.setItem('pay_store','A')"); pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
        set_ym('2026-11')
        pg.click('button[data-p="attexp"]'); pg.wait_for_selector('.att-sheet', timeout=10000)

        # 1
        ok('1 下方沒有門市／月份選單，只剩同仁', pg.locator('#axStore, #axYm').count() == 0 and pg.locator('#axWho').count() == 1)
        ok('1 說明文字改成跟著最上方', '門市與月份跟著頁面最上方' in pg.inner_text('#p-attexp .hint'))
        ok('1 開出勤紀錄表＝最上方的甲店 2026-11', '甲店' in stat() and '2026-11' in stat() and exp()[-1]['store'] == 'A' and exp()[-1]['ym'] == '2026-11', exp()[-1:])
        if SHOTS:
            os.makedirs(SHOTS, exist_ok=True)
            pg.evaluate('window.scrollTo(0,0)'); pg.wait_for_timeout(200)
            pg.screenshot(path=os.path.join(SHOTS, 'att-follow-top.png'), full_page=False)

        # 7 同仁：選甲二，同單位換月份保留
        pg.select_option('#axWho', 'A2'); pg.wait_for_timeout(200)
        ok('7 選一位同仁只顯示他', pg.locator('.att-sheet').count() == 1)
        # 2 月份（按鈕）
        n0 = len(exp())
        pg.click('button.mstep[onclick="stepMonth(-1)"]'); pg.wait_for_timeout(900)
        ok('2 按「上個月」：自動載入 2026-10 的表', len(exp()) == n0 + 1 and exp()[-1]['ym'] == '2026-10' and '2026-10' in stat(), exp()[-1:])
        ok('7 同單位換月份：同仁選擇保留', pg.input_value('#axWho') == 'A2' and pg.locator('.att-sheet').count() == 1)
        # 8 已鎖定月份（2026-10）
        ok('8 已鎖定月份照樣顯示出勤表', pg.locator('.att-sheet').count() >= 1 and pg.inner_text('#nav button.on').strip() != '')
        pg.evaluate("window.__printed=0")
        pg.click('#axPdf'); pg.wait_for_timeout(400)
        ok('8 已鎖定月份照樣可以匯出 PDF（列印版面已掛上）', pg.evaluate('window.__printed') == 1)
        pg.evaluate("document.body.classList.remove('att-printing')")
        pg.click('button.mstep[onclick="stepMonth(1)"]'); pg.wait_for_timeout(900)
        ok('2 按「下個月」：回到 2026-11', exp()[-1]['ym'] == '2026-11' and '2026-11' in stat())
        # 2 門市
        n0 = len(exp()); pick_store('B')
        ok('2 換最上方門市為乙店：自動載入乙店、請求帶 B', len(exp()) == n0 + 1 and exp()[-1]['store'] == 'B' and '乙店' in stat() and '乙一' in body(), (exp()[-1:], stat()))
        ok('7 換到沒有這位同仁的單位：同仁選單回到「全部」', pg.input_value('#axWho') == '' and '全部' in pg.inner_text('#axWho'))

        # 3 快速連切、舊回應晚到
        hold['A'] = 'wait'; n0 = len(exp())
        pick_store('A')                      # 甲店的回應被擱著
        pick_store('B')                      # 乙店馬上回
        ok('3 前提：甲店請求在途、乙店表已顯示', hold['A'] != 'wait' and '乙一' in body())
        r = hold['A']; hold['A'] = None
        r.fulfill(status=200, content_type='application/json', body=json.dumps(export_rsp('A', '2026-11'))); pg.wait_for_timeout(600)
        ok('3 快速連切：甲店舊回應晚到，不蓋掉乙店（最後一次為準）', '乙店' in stat() and '乙一' in body() and '甲一' not in body(), stat())
        del hold['A']

        # 4 不在出勤分頁
        pg.click('button[data-p="dash"]'); pg.wait_for_timeout(500)
        n0 = len(exp()); pick_store('A'); set_ym('2026-12')
        ok('4 不在出勤分頁切門市＋月份：沒有多打出勤 API', len(exp()) == n0, exp()[n0:])
        pg.click('button[data-p="attexp"]'); pg.wait_for_selector('.att-sheet', timeout=10000); pg.wait_for_timeout(300)
        ok('4 切回出勤紀錄表才載入一次，且是最上方的甲店 2026-12', len(exp()) == n0 + 1 and exp()[-1]['store'] == 'A' and exp()[-1]['ym'] == '2026-12' and '甲店' in stat() and '2026-12' in stat(), exp()[n0:])

        # 5 未存變更確認取消
        pg.evaluate("markAttDirty()")
        n0 = len(exp()); before = body(); dec['accept'] = False; del dialogs[:]
        pg.select_option('#storeSel', 'B'); pg.wait_for_timeout(700)
        ok('5 上方換門市時按取消：確認框有跳、門市選回、出勤表沒換、沒多打 API', len(dialogs) == 1 and pg.input_value('#storeSel') == 'A' and body() == before and len(exp()) == n0 and '甲店' in stat(), (dialogs, stat()))
        pg.fill('#ym', '2026-11'); pg.dispatch_event('#ym', 'change'); pg.wait_for_timeout(700)
        ok('5 上方換月份時按取消：月份選回、出勤表沒換、沒多打 API', pg.input_value('#ym') == '2026-12' and body() == before and len(exp()) == n0 and '2026-12' in stat(), stat())
        dec['accept'] = True
        pg.fill('#ym', '2026-11'); pg.dispatch_event('#ym', 'change'); pg.wait_for_timeout(900)
        ok('5 按確定之後：出勤表換成新月份', '2026-11' in stat() and exp()[-1]['ym'] == '2026-11')

        # 6 沒有打卡系統
        n0 = len(exp()); pick_store('C')
        ok('6 選到沒有打卡系統的單位：看得懂的提示、舊表清掉、不打出勤 API', '沒有接打卡系統' in stat() and '丙店' in stat() and body().strip() == '' and len(exp()) == n0, stat())
        ok('6 提示不是紅色錯誤', pg.locator('#axStat .bad').count() == 0)
        pg.evaluate("document.body.classList.remove('att-printing')"); pg.evaluate("window.__printed=0")
        pg.click('#axPdf'); pg.wait_for_timeout(300)
        ok('6 按匯出 PDF：不會列印舊資料', pg.evaluate('window.__printed||0') == 0 and 'att-printing' not in pg.evaluate("document.body.className") and len(exp()) == n0)
        pg.click('#axXlsx'); pg.wait_for_timeout(400)
        ok('6 按匯出 Excel：只跳「沒有可匯出的資料」', '沒有可匯出' in pg.inner_text('#msg') and len(exp()) == n0)
        if SHOTS:
            pg.screenshot(path=os.path.join(SHOTS, 'att-follow-top-nopunch.png'), full_page=False)
        pick_store('A')
        ok('6 選回有打卡的單位：表回來', pg.locator('.att-sheet').count() >= 1 and '甲店' in stat())

        ok('全程沒有 JavaScript 錯誤', not errs, errs[:3])
        b.close()
finally:
    srv.shutdown()
bad = [n for n, c in results if not c]
print('\n%s %d 通過／%d 失敗' % ('❌' if bad else '✅', len(results) - len(bad), len(bad)))
sys.exit(1 if bad else 0)
