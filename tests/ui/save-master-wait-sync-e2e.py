# 儲存主檔遇到背景同仁名單自動同步（2026-12-04，fix/save-master-wait-sync）：本機假後端＋Playwright Chromium。
# 用法（repo 根目錄）：python3 tests/ui/pay-html-followups-e2e.py [A,B,C,D,E]
#   同 tests/ui/elec-unsaved-recalc-e2e.py 的假資料（虛構同仁「測試甲～丁」）與假後端（mock/mock_server.py，隨機埠、只綁 127.0.0.1），不碰正式試算表。
#   跑完用自己的程序代號收掉假後端，並刪掉 mock/mock_data.json。
#   E2E_ROOT＝拿別的版本的 payroll.html 跑（例：改版前 origin/main 的解壓目錄）——A、B、C、E 在改版前應該紅（D 是補的守門測試，改版前後都綠）。
#   ⚠ 假後端的 payroll_calc 會把送來的 inputs 存進工時表（正式 handlePayrollCalc 不會存，只拿來算）：這裡送給假後端前拿掉 inputs，只記下前端送了什麼。
#   ⚠ 假後端的 payroll_input_set 不落地：D 自己記一份「正本」（存檔送出的內容），重新載入時用它換掉 payroll_month 回的 inputs。
# 規則：
#   A  ①讀取失敗後存到錯月份：切月份讀取失敗 → 出勤表單收起來＋提示；「儲存工時」、差異逐筆決定都不送；重新計算不送上個月的表單（送 {}）；
#      開頁第一次就讀取失敗也不能存（改版前會送空白表單＝清掉這個月的手動工時）；重新載入成功 → 表單回來、是這個月的資料、可以存
#   B  ②工時存檔失敗 → 「儲存工時 ●」回來、再編輯也還在；存好後 1.8 秒內又編輯 → 按鈕放開時有 ●
#   C  ③待辦 17（5A）：鎖定被擋 → 要按「知道了」才關的視窗（按外圍、Esc 不關），字句照後端；衝突、對不上、還沒回報三種後面加「請把這個畫面截圖傳給資訊部。」
#   D  ④補測試：存檔成功後正本與草稿一致（重算用的工時＝存進去的工時、重新載入讀回同一份）；存檔成功但重算失敗；存檔、重算成功但重新載入失敗
#   E  ⑤鎖定結果不明、狀態查詢回 mixed 之後：重新載入成功但 payroll_status 仍是 mixed → 照擋；查不到 → 照擋；草稿／舊後端 → 解開
#   G  Codex #221 審查補強：開頁就讀不到主檔 → 出勤卡片收起來、clearAtt 不送；切月份讀取未回，鍵盤 Tab＋Enter 按鎖定／重算不送
#   F  同一類的其他資料（驗收補）：獎金（切月份讀取失敗／開頁就失敗）收起來＋不送；切門市讀取失敗 → 主檔、參數、假別設定、事件日、獎金、工時都不送（後端都是整份取代）
import json, os, shutil, socket, subprocess, sys, time, urllib.request

ROOT = os.path.abspath(os.environ.get('E2E_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
MOCK = os.path.join(ROOT, 'mock'); DATA = os.path.join(MOCK, 'mock_data.json')
NODE = shutil.which('node') or os.path.expanduser('~/.local/node/bin/node')
ONLY = set(sys.argv[1].split(',')) if len(sys.argv) > 1 else None

def _m(i, name, ft):   # 虛構同仁（測試甲～丙），金額隨便給
    return {'emp_id': 'E%02d' % i, 'name': name, 'is_full_time': 'true' if ft else 'false', 'base': 30000 if ft else '', 'wage': '' if ft else 200, 'ot_rate': 200,
            'skill_allow': 0, 'job_allow': 0, 'night_allow': 0, 'mgr_allow': 0, 'attend_cap': 0, 'meal_allow': 0, 'gap_rate': '',
            'labor_ins': 0, 'health_ins': 0, 'group_ins': 0, 'pension': 0, 'dormitory': 0, 'co_labor': 0, 'co_health': 0, 'co_pension': 0,
            'hire_date': '2020-01-01', 'leave_date': '', 'active': 'true', 'store': 'SSLGF'}
sd = {'master': [_m(1, '測試甲', True), _m(2, '測試乙', True), _m(3, '測試丙', False)], 'results': []}

s = socket.socket(); s.bind(('127.0.0.1', 0)); PORT = s.getsockname()[1]; s.close()
proc = subprocess.Popen([sys.executable, 'mock_server.py'], cwd=MOCK, env=dict(os.environ, MOCK_PORT=str(PORT), MOCK_NODE=NODE),
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
BASE = 'http://localhost:%d' % PORT
import faulthandler, threading
def _watchdog():
    print('⚠ 超過時間，卡住的位置：', flush=True); faulthandler.dump_traceback(all_threads=True)
    try: proc.terminate()
    except Exception: pass
    try: os.remove(DATA)
    except Exception: pass
    os._exit(3)
_wd = threading.Timer(int(os.environ.get('E2E_WATCHDOG', '900')), _watchdog); _wd.daemon = True; _wd.start()
def api(action, **b):
    req = urllib.request.Request(BASE + '/api', data=json.dumps(dict(action=action, admin_key='test-admin', **b)).encode(), headers={'Content-Type': 'text/plain'})
    return json.loads(urllib.request.urlopen(req, timeout=10).read())
def seed():
    d = json.load(open(DATA, encoding='utf-8'))
    p = d.setdefault('payroll', {})
    p['master'] = sd['master']; p['hol_emp'] = []
    p['run'] = []
    p['holiday'] = [{'ym': '2026-11', 'red_days': 9, 'note': '', 'dates': '', 'store': ''}]
    p['store'] = [{'code': 'SSLGF', 'name': '測試店', 'active': True}, {'code': 'TESTB', 'name': '測試二店', 'active': True}]
    p['input'] = []
    json.dump(d, open(DATA, 'w', encoding='utf-8'), ensure_ascii=False)
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + (' ' + str(extra) if extra and not cond else ''))
def act(route):
    try: return json.loads(route.request.post_data or '{}')
    except Exception: return {}
def fulfill(route, obj): route.fulfill(status=200, content_type='application/json', body=json.dumps(obj))
SYNC = {'ok': True, 'store': 'SSLGF', 'autosync': {'added': [{'emp_id': 'T901', 'name': '測試新人甲', 'is_full_time': 'true', 'hire_date': '2026-12-01'}], 'changed': [], 'flags': [], 'recent': []}}
try:
    for _ in range(50):
        try: urllib.request.urlopen(BASE + '/payroll.html', timeout=1); break
        except Exception: time.sleep(0.2)
    api('payroll_master_get')
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        pg = b.new_page(viewport={'width': 1280, 'height': 900})
        pg.on('dialog', lambda d: d.accept())
        seen, held, cfg = [], [], {}
        def router(route):
            bd = act(route); a = bd.get('action'); seen.append(bd)
            if a == 'payroll_master_set' and bd.get('mode') == 'autosync' and cfg.get('hold'):
                held.append(route); return   # 同步的回應先扣住，測試決定何時放
            if a == 'payroll_master_set' and bd.get('mode') == 'autosync' and cfg.get('sync_resp'):
                fulfill(route, cfg['sync_resp']); return
            route.continue_()
        def fresh(hold):
            seed(); cfg.clear(); del seen[:]; del held[:]; cfg['hold'] = hold
            pg.unroute('**/*')
            pg.goto(BASE + '/payroll.html?k=test-admin', wait_until='networkidle')
            pg.evaluate("localStorage.setItem('pay_store','SSLGF')")
            pg.route('**/*', router)
            pg.goto(BASE + '/payroll.html?k=test-admin', wait_until='load'); pg.wait_for_timeout(2500)   # 同步回應被扣住時不會 networkidle
            pg.click('button[data-p="emp"]'); pg.wait_for_timeout(300)
        saves = lambda: [x for x in seen if x.get('action') == 'payroll_master_set' and x.get('mode') != 'autosync']
        syncs = lambda: [x for x in seen if x.get('action') == 'payroll_master_set' and x.get('mode') == 'autosync']
        sbtn = lambda: pg.locator('#p-emp button[onclick="saveMaster(this)"]').first
        def edit_first_id(v):
            return pg.evaluate("""(v)=>{ const el=[...document.querySelectorAll('#p-emp input')].find(x=>(x.getAttribute('onchange')||'').indexOf('.emp_id=')>=0);
              if(!el) return null; const old=el.value; el.value=v; el.dispatchEvent(new Event('change',{bubbles:true})); return old; }""", v)
        # ── 1 同步中按儲存：等同步完才送、只送一次、內容含編輯與新人 ──
        fresh(True)
        ok('E1 開頁後同步已送出、回應還在途（背景同步進行中）', len(syncs()) == 1 and len(held) == 1 and pg.evaluate('WRITING') == 1, (len(syncs()), len(held)))
        old = edit_first_id('E777')
        ok('E2 畫面上改了第一位的編號', old is not None and pg.evaluate('MASTER[0].emp_id') == 'E777', old)
        pg.evaluate("$('msg').textContent=''; 0")
        sbtn().click(); pg.wait_for_timeout(400)
        t_mid = sbtn().inner_text(); d_mid = sbtn().is_disabled()
        ok('E3 同步中按「儲存主檔」：按鈕停用、字樣「存取中…」、還沒送出儲存', t_mid == '存取中…' and d_mid and len(saves()) == 0, (t_mid, d_mid, len(saves())))
        pg.evaluate("saveMaster(null); saveMaster(null); 0"); pg.wait_for_timeout(300)   # 連按（鍵盤、程式觸發）
        ok('E4 連按也不會多送', len(saves()) == 0, len(saves()))
        held[0].fulfill(status=200, content_type='application/json', body=json.dumps(SYNC)); pg.wait_for_timeout(1200)
        s = saves()
        ids = [m.get('emp_id') for m in (s[0].get('master') or [])] if s else []
        ok('E5 同步完成後只送一次儲存', len(s) == 1, len(s))
        ok('E6 送出的主檔含使用者改的編號 E777 與同步帶入的新人 T901', 'E777' in ids and 'T901' in ids and old not in ids, ids)
        t_end = sbtn().inner_text()
        ok('E7 完成後按鈕顯示「✓ 存檔完成」、提示「主檔已儲存」', t_end == '✓ 存檔完成' and pg.inner_text('#msg') == '主檔已儲存', (t_end, pg.inner_text('#msg')))
        pg.wait_for_timeout(2200)
        ok('E8 1.8 秒後按鈕還原「儲存主檔」可再按', sbtn().inner_text() == '儲存主檔' and not sbtn().is_disabled(), sbtn().inner_text())
        # ── 2 等待中切門市 → 不送、按鈕還原、有提示 ──
        fresh(True)
        edit_first_id('E778'); sbtn().click(); pg.wait_for_timeout(300)
        pg.evaluate("STORE='TESTB'; 0")
        held[0].fulfill(status=200, content_type='application/json', body=json.dumps(SYNC)); pg.wait_for_timeout(1000)
        ok('E9 等待中切了門市：不送、按鈕還原、提示既有的「先不能儲存…請重新整理」字句',
           len(saves()) == 0 and sbtn().inner_text() == '儲存主檔' and not sbtn().is_disabled() and '先不能儲存' in pg.inner_text('#msg'), (len(saves()), sbtn().inner_text(), pg.inner_text('#msg')))
        # ── 3 沒有同步在跑：與以前一樣直接存 ──
        fresh(False); cfg['sync_resp'] = None
        pg.wait_for_timeout(500)
        edit_first_id('E779'); sbtn().click(); pg.wait_for_timeout(1200)
        ok('E10 沒有同步在跑：按一下就送一次、顯示「✓ 存檔完成」', len(saves()) == 1 and sbtn().inner_text() == '✓ 存檔完成', (len(saves()), sbtn().inner_text()))
        # ── 4 外部審查第三輪：同步中按「＋ 新增同仁」撞上同步要帶入的編號 → 不送（免得蓋掉後端剛新增的人） ──
        fresh(True)
        new_id = pg.evaluate("addEmpRow(); MASTER[MASTER.length-1].emp_id")
        sbtn().click(); pg.wait_for_timeout(300)
        resp = {'ok': True, 'store': 'SSLGF', 'autosync': {'added': [{'emp_id': new_id, 'name': '測試新人甲', 'is_full_time': 'true', 'hire_date': '2026-12-01'}], 'changed': [], 'flags': [], 'recent': []}}
        held[0].fulfill(status=200, content_type='application/json', body=json.dumps(resp)); pg.wait_for_timeout(1000)
        ok('E11 同步中按「＋ 新增同仁」、編號撞上同步新人：不送儲存、按鈕還原、提示「先不能儲存」', len(saves()) == 0 and sbtn().inner_text() == '儲存主檔' and '先不能儲存' in pg.inner_text('#msg'), (len(saves()), sbtn().inner_text(), pg.inner_text('#msg')))
        # ── 5 同步中改了離職日、同步要寫別的值 → 不送、不蓋掉使用者打的字、不顯示存檔完成 ──
        fresh(True)
        who = pg.evaluate("({id: MASTER[0].emp_id, name: MASTER[0].name})")
        pg.evaluate("""()=>{ const el=[...document.querySelectorAll('#p-emp input[type=date]')].find(x=>(x.getAttribute('onchange')||'').indexOf("MASTER[0]['leave_date']")>=0);
          el.value='2026-12-20'; el.dispatchEvent(new Event('change',{bubbles:true})); }""")
        sbtn().click(); pg.wait_for_timeout(300)
        resp = {'ok': True, 'store': 'SSLGF', 'autosync': {'added': [], 'changed': [{'emp_id': who['id'], 'name': who['name'], 'kind': 'leave', 'leave_date': '2026-12-03', 'old': ''}], 'flags': [], 'recent': []}}
        held[0].fulfill(status=200, content_type='application/json', body=json.dumps(resp)); pg.wait_for_timeout(1000)
        # 注意：同步併入時 writeFence 會讓進行中的月資料重讀、之後畫面主檔會被後端的值換回來（主線既有機制），所以這裡不看畫面上的日期（單元測試看）；看的是「沒送、沒謊報已存」
        ok('E12 同步中改了離職日、同步要寫別的值：不送儲存、按鈕還原、提示「先不能儲存」、沒有顯示「✓ 存檔完成」',
           len(saves()) == 0 and sbtn().inner_text() == '儲存主檔' and '先不能儲存' in pg.inner_text('#msg'), (len(saves()), sbtn().inner_text(), pg.inner_text('#msg')))
        b.close()
finally:
    proc.terminate()
    try: proc.wait(timeout=5)
    except Exception: proc.kill()
    try: os.remove(DATA)
    except Exception: pass
print('假後端埠', PORT, '程序', proc.pid, '結束碼', proc.returncode)
print('結果：%d 過、%d 失敗' % (sum(1 for _, c in results if c), sum(1 for _, c in results if not c)))
sys.exit(1 if any(not c for _, c in results) else 0)
