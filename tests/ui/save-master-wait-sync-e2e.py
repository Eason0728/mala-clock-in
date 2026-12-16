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
        for bname in ('chromium', 'webkit'):
            b = getattr(pw, bname).launch()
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
                pg.click('button[data-p="emp"]'); pg.wait_for_timeout(300); pg.evaluate('empOpen(0)'); pg.wait_for_timeout(100)   # 2026-12-16 改版：先打開第一位的編輯欄，「儲存」鈕在編輯欄底部
            saves = lambda: [x for x in seen if x.get('action') == 'payroll_master_set' and x.get('mode') != 'autosync']
            syncs = lambda: [x for x in seen if x.get('action') == 'payroll_master_set' and x.get('mode') == 'autosync']
            sbtn = lambda: pg.locator('#p-emp .emp-card:not([hidden]) [data-act=save]').first
            def edit_first_id(v):
                return pg.evaluate("""(v)=>{ const el=[...document.querySelectorAll('#p-emp input')].find(x=>(x.getAttribute('onchange')||'').indexOf('.emp_id=')>=0);
                  if(!el) return null; const old=el.value; el.value=v; el.dispatchEvent(new Event('change',{bubbles:true})); return old; }""", v)
            # ── 1 同步中按儲存：等同步完才送、只送一次、內容含編輯與新人 ──
            fresh(True)
            ok(bname + ' E1 開頁後同步已送出、回應還在途（背景同步進行中）', len(syncs()) == 1 and len(held) == 1 and pg.evaluate('WRITING') == 1, (len(syncs()), len(held)))
            old = edit_first_id('E777')
            ok(bname + ' E2 畫面上改了第一位的編號', old is not None and pg.evaluate('MASTER[0].emp_id') == 'E777', old)
            pg.evaluate("$('msg').textContent=''; 0")
            sbtn().click(); pg.wait_for_timeout(400)
            t_mid = sbtn().inner_text(); d_mid = sbtn().is_disabled()
            ok(bname + ' E3 同步中按「儲存主檔」：按鈕停用、字樣「存取中…」、還沒送出儲存', t_mid == '存取中…' and d_mid and len(saves()) == 0, (t_mid, d_mid, len(saves())))
            pg.evaluate("saveMaster(null); saveMaster(null); 0"); pg.wait_for_timeout(300)   # 連按（鍵盤、程式觸發）
            ok(bname + ' E4 連按也不會多送', len(saves()) == 0, len(saves()))
            held[0].fulfill(status=200, content_type='application/json', body=json.dumps(SYNC)); pg.wait_for_timeout(1200)
            s = saves()
            ids = [m.get('emp_id') for m in (s[0].get('master') or [])] if s else []
            ok(bname + ' E5 同步完成後只送一次儲存', len(s) == 1, len(s))
            ok(bname + ' E6 送出的主檔含使用者改的編號 E777 與同步帶入的新人 T901', 'E777' in ids and 'T901' in ids and old not in ids, ids)
            t_end = sbtn().inner_text()
            ok(bname + ' E7 完成後按鈕顯示「✓ 存檔完成」、提示「主檔已儲存」', t_end == '✓ 存檔完成' and pg.inner_text('#msg') == '主檔已儲存', (t_end, pg.inner_text('#msg')))
            pg.wait_for_timeout(2200)
            ok(bname + ' E8 1.8 秒後按鈕還原「儲存主檔」可再按', sbtn().inner_text() == '儲存' and not sbtn().is_disabled(), sbtn().inner_text())
            # ── 2 等待中切門市 → 不送、按鈕還原、有提示 ──
            fresh(True)
            edit_first_id('E778'); sbtn().click(); pg.wait_for_timeout(300)
            pg.evaluate("STORE='TESTB'; 0")
            held[0].fulfill(status=200, content_type='application/json', body=json.dumps(SYNC)); pg.wait_for_timeout(1000)
            ok(bname + ' E9 等待中切了門市：不送、按鈕還原、提示既有的「先不能儲存…請重新整理」字句',
               len(saves()) == 0 and (sbtn().count() == 0 or (sbtn().inner_text() == '儲存' and not sbtn().is_disabled())) and ('先不能儲存' in pg.inner_text('#msg') or '別家店' in pg.inner_text('#msg')), (len(saves()), sbtn().count(), pg.inner_text('#msg')))   # 後面那句是重讀時 empCarry 的提示（舊店編輯欄的修改沒帶過來）   # 2026-12-16：這裡直接改 STORE 假裝切店，之後的重讀是「別家店」→ 舊店的編輯欄依規則關掉（sbtn 不在了也算還原）
            # E9 補強（外部審查第 2 輪小問題 4）：放寬的只有「儲存鈕可以不在、提示可以是別家店」；其餘都要驗——沒送出、全部解鎖、編輯欄是正常關閉、頁頂與重新讀取入口點得到
            st9 = pg.evaluate("[EMP_SAVING===null, MASTER_WAIT===false, LK_N===0, MASTER_LK===false, EMP_OPEN===-1, EMP_SNAP===null, document.querySelectorAll('#p-emp .emp-card:not([hidden])').length===0]")
            def tclick(sel):
                try: pg.click(sel, timeout=1500, trial=True); return True
                except Exception: return False
            ok(bname + ' E9b 等待中切了門市：沒送出主檔（連一次 master_set 都沒有）、EMP_SAVING===null、MASTER_WAIT===false、LK_N===0、MASTER_LK===false',
               len(saves()) == 0 and st9[0] and st9[1] and st9[2] and st9[3], (len(saves()), st9))
            ok(bname + ' E9c 編輯欄是「正常關閉」（EMP_OPEN=-1、EMP_SNAP=null、畫面上沒有開著的編輯卡），不是整個員工設定區消失', st9[4] and st9[5] and st9[6] and pg.evaluate("!!document.getElementById('p-emp')&&document.querySelectorAll('#empList').length===1"), st9)
            ok(bname + ' E9d 頁頂導覽（門市選單、月份按鈕）點得到；主檔不是這家店的時，鎖之外有「重試」入口', tclick('#storeSel') and tclick('.hd-month .mstep >> nth=0') and (pg.evaluate('MASTER_ST===STORE') or tclick('#loadRetryBtn')), (tclick('#storeSel'), pg.evaluate('[MASTER_ST,STORE]')))
            # E9e 單獨檢查「先不能儲存」提示：同步結果不明（回應壞掉）→ 不送、顯示既有的「先不能儲存」那句，沒有別的句子蓋掉
            fresh(True)
            edit_first_id('E781'); sbtn().click(); pg.wait_for_timeout(300)
            held[0].fulfill(status=200, content_type='text/plain', body='<html>oops</html>'); pg.wait_for_timeout(500)
            for r_ in held[1:]: r_.fulfill(status=200, content_type='text/plain', body='<html>oops</html>')   # 壞掉的回應會自動重送一次
            pg.wait_for_timeout(900)
            m9 = pg.inner_text('#msg')
            ok(bname + ' E9e 同步結果不明：不送主檔、提示就是「先不能儲存」那句、解鎖旗標全歸零（MASTER_ST 作廢或已重讀回來都行）',
               len(saves()) == 0 and '先不能儲存' in m9 and pg.evaluate("(MASTER_ST===''||MASTER_ST===STORE)&&EMP_SAVING===null&&MASTER_WAIT===false&&LK_N===0&&MASTER_LK===false"), (len(saves()), m9, pg.evaluate("[MASTER_ST,STORE,EMP_SAVING,MASTER_WAIT,LK_N,MASTER_LK]")))
            # ── 3 沒有同步在跑：與以前一樣直接存 ──
            fresh(False); cfg['sync_resp'] = None
            pg.wait_for_timeout(500)
            edit_first_id('E779'); sbtn().click(); pg.wait_for_timeout(1200)
            ok(bname + ' E10 沒有同步在跑：按一下就送一次、顯示「✓ 存檔完成」', len(saves()) == 1 and sbtn().inner_text() == '✓ 存檔完成', (len(saves()), sbtn().inner_text()))
            # ── 4 外部審查第三輪：同步中按「＋ 新增同仁」撞上同步要帶入的編號 → 不送（免得蓋掉後端剛新增的人） ──
            fresh(True)
            new_id = pg.evaluate("addEmpRow(); MASTER[MASTER.length-1].emp_id")
            sbtn().click(); pg.wait_for_timeout(300)
            resp = {'ok': True, 'store': 'SSLGF', 'autosync': {'added': [{'emp_id': new_id, 'name': '測試新人甲', 'is_full_time': 'true', 'hire_date': '2026-12-01'}], 'changed': [], 'flags': [], 'recent': []}}
            held[0].fulfill(status=200, content_type='application/json', body=json.dumps(resp)); pg.wait_for_timeout(1000)
            ok(bname + ' E11 同步中按「＋ 新增同仁」、編號撞上同步新人：不送儲存、按鈕還原、提示「先不能儲存」', len(saves()) == 0 and sbtn().inner_text() == '儲存' and '先不能儲存' in pg.inner_text('#msg'), (len(saves()), sbtn().inner_text(), pg.inner_text('#msg')))
            # ── 5 同步中改了離職日、同步要寫別的值 → 不送、不蓋掉使用者打的字、不顯示存檔完成 ──
            fresh(True)
            who = pg.evaluate("({id: MASTER[0].emp_id, name: MASTER[0].name})")
            pg.evaluate("""()=>{ const el=[...document.querySelectorAll('#p-emp input[type=date]')].find(x=>(x.getAttribute('onchange')||'').indexOf("MASTER[0]['leave_date']")>=0);
              el.value='2026-12-20'; el.dispatchEvent(new Event('change',{bubbles:true})); }""")
            sbtn().click(); pg.wait_for_timeout(300)
            resp = {'ok': True, 'store': 'SSLGF', 'autosync': {'added': [], 'changed': [{'emp_id': who['id'], 'name': who['name'], 'kind': 'leave', 'leave_date': '2026-12-03', 'old': ''}], 'flags': [], 'recent': []}}
            held[0].fulfill(status=200, content_type='application/json', body=json.dumps(resp)); pg.wait_for_timeout(1000)
            # 注意：同步併入時 writeFence 會讓進行中的月資料重讀、之後畫面主檔會被後端的值換回來（主線既有機制），所以這裡不看畫面上的日期（單元測試看）；看的是「沒送、沒謊報已存」
            ok(bname + ' E12 同步中改了離職日、同步要寫別的值：不送儲存、按鈕還原、提示「先不能儲存」、沒有顯示「✓ 存檔完成」',
               len(saves()) == 0 and sbtn().inner_text() == '儲存' and '先不能儲存' in pg.inner_text('#msg'), (len(saves()), sbtn().inner_text(), pg.inner_text('#msg')))
            # ── 6 外部審查第四輪：等同步期間鎖住員工設定（inert），打字不會被重畫吃掉 ──
            INERT = "document.getElementById('p-emp').hasAttribute('inert') || document.getElementById('staffSync').hasAttribute('inert')"
            def release(resp=SYNC): held[0].fulfill(status=200, content_type='application/json', body=json.dumps(resp)); pg.wait_for_timeout(1000)
            base_box = lambda: pg.evaluate("""()=>{ const el=[...document.querySelectorAll('#p-emp input')].find(x=>(x.getAttribute('onchange')||'').indexOf("MASTER[0]['base']")>=0);
              const r=el.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2, v:el.value}; }""")
            fresh(True)
            sbtn().click(); pg.wait_for_timeout(300)
            bx = base_box(); pg.mouse.click(bx['x'], bx['y']); pg.keyboard.type('999'); pg.wait_for_timeout(200)
            ok(bname + ' E13 等待中：員工設定區塊被鎖（inert）、點欄位打字進不去（欄位值沒變、焦點不在員工設定欄位）',
               pg.evaluate(INERT) and base_box()['v'] == bx['v'] and not pg.evaluate("!!document.activeElement && document.activeElement.closest && !!document.activeElement.closest('#empList')"), (bx['v'], base_box()['v']))
            ok(bname + ' E13b 看起來像鎖住（灰階）', pg.evaluate("getComputedStyle(document.getElementById('p-emp')).opacity") == '0.6', pg.evaluate("getComputedStyle(document.getElementById('p-emp')).opacity"))
            pg.evaluate("renderEmp()")
            ok(bname + ' E14 等待中重畫（renderEmp 重建欄位）後仍然鎖著', pg.evaluate(INERT) and pg.evaluate("document.querySelectorAll('#empList input').length") > 0)
            release()
            ok(bname + ' E15 存完解鎖、灰階還原，可以再點欄位輸入', not pg.evaluate(INERT) and pg.evaluate("getComputedStyle(document.getElementById('p-emp')).opacity") == '1' and sbtn().inner_text() in ('✓ 存檔完成', '儲存主檔') and len(saves()) == 1,
               (pg.evaluate(INERT), sbtn().inner_text(), len(saves())))
            bx = base_box(); pg.mouse.click(bx['x'], bx['y']); pg.keyboard.type('7')
            ok(bname + ' E15b 解鎖後欄位可輸入', pg.evaluate("!!document.activeElement.closest('#empList')"))
            # 每條「不送」的路徑都要解鎖
            paths = [
                ('同步逾時（結果不明）', lambda: held[0].fulfill(status=200, content_type='application/json', body=json.dumps({'ok': False, 'error': 'timeout', 'message': '等候逾時，請稍後再試'})), None),
                ('同步連線失敗（結果不明）', lambda: (held[0].abort(), pg.wait_for_timeout(400), [r.abort() for r in held[1:]]), None),   # 直連斷線會自動重送一次，兩次都斷
                ('等待中切門市', lambda: (pg.evaluate("STORE='TESTB'; 0"), held[0].fulfill(status=200, content_type='application/json', body=json.dumps(SYNC))), None),
                ('撞編號（不送）', lambda: held[0].fulfill(status=200, content_type='application/json', body=json.dumps(dict(SYNC, autosync=dict(SYNC['autosync'], added=[dict(SYNC['autosync']['added'][0], emp_id=NEWID[0])])))), 'addrow'),
            ]
            NEWID = ['']
            for nm, fire, pre in paths:
                fresh(True)
                if pre == 'addrow': NEWID[0] = pg.evaluate("addEmpRow(); MASTER[MASTER.length-1].emp_id")
                sbtn().click(); pg.wait_for_timeout(300)
                locked = pg.evaluate(INERT)
                fire(); pg.wait_for_timeout(1200)
                ok(bname + ' E16 不送的路徑「' + nm + '」：等待時有鎖、結束後解鎖、沒送儲存', locked and not pg.evaluate(INERT) and len(saves()) == 0, (locked, pg.evaluate(INERT), len(saves())))
            # 等待中切分頁：鎖不會卡住
            fresh(True); sbtn().click(); pg.wait_for_timeout(300)
            pg.click('button[data-p="cfg"]'); pg.wait_for_timeout(300)
            release(); pg.click('button[data-p="emp"]'); pg.wait_for_timeout(300)
            ok(bname + ' E16b 等待中切分頁（開參數頁會讀假別＝讀取在途，所以可能照舊擋掉不送）：回來時已解鎖、按鈕沒卡在「存取中…」', not pg.evaluate(INERT) and sbtn().inner_text() != '存取中…', (pg.evaluate(INERT), sbtn().inner_text(), len(saves())))
            # 按下前最後打的字：欄位還有焦點、change 還沒觸發（Safari 點按鈕的情形）——用 JS click 不會離焦
            fresh(True)
            pg.evaluate("""()=>{ const el=[...document.querySelectorAll('#p-emp input')].find(x=>(x.getAttribute('onchange')||'').indexOf("MASTER[0]['base']")>=0); el.focus(); }""")
            pg.keyboard.type('4'); pg.keyboard.press('Control+A') if False else None
            pg.evaluate("""()=>{ const el=document.activeElement; el.select(); }"""); pg.keyboard.type('12345')
            still_focus = pg.evaluate("document.activeElement.tagName") == 'INPUT' and pg.evaluate("MASTER[0].base") != 12345
            pg.evaluate("document.querySelector('#p-emp .emp-card:not([hidden]) [data-act=save]').click()"); pg.wait_for_timeout(300)
            release(); s_ = saves()
            ok(bname + ' E17 按下儲存時欄位還有焦點（沒離焦、change 還沒觸發）：最後打的字有存到、新人也在', still_focus and len(s_) == 1 and s_[0]['master'][0]['base'] == 12345 and any(m.get('emp_id') == 'T901' for m in s_[0]['master']),
               (still_focus, len(s_), s_[0]['master'][0]['base'] if s_ else None))
            # 鍵盤：欄位打字後 Tab 到按鈕再按 Enter
            fresh(True)
            pg.evaluate("""()=>{ const el=[...document.querySelectorAll('#p-emp input')].find(x=>(x.getAttribute('onchange')||'').indexOf("MASTER[0]['base']")>=0); el.focus(); el.select(); }""")
            pg.keyboard.type('23456')
            pg.evaluate("document.querySelector('#p-emp .emp-card:not([hidden]) [data-act=save]').focus()"); pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
            release(); s_ = saves()
            ok(bname + ' E18 鍵盤（打字→移到按鈕→Enter）：最後打的字有存到', len(s_) == 1 and s_[0]['master'][0]['base'] == 23456, (len(s_), s_[0]['master'][0]['base'] if s_ else None))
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
