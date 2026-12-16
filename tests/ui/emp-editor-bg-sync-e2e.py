# 員工設定編輯欄 × 背景同步／重讀（2026-12-16 薪酬頁改版第一輪修正）：真的 payroll.html ＋ Chromium，後端全用 playwright 攔下來假回（虛構同仁，不連任何正式服務）。
# 用法（repo 根目錄）：/usr/bin/python3 tests/ui/emp-editor-bg-sync-e2e.py
#   本機靜態伺服器綁 127.0.0.1 隨機埠，跑完自己關；不碰別的埠。
# 驗：
#   A 編輯欄對應的人用穩定識別（不靠列索引）：
#     A1 背景重讀、主檔最前面多了一個人（索引全部位移）：編輯欄仍然是原來那個人、未存的修改還在、改別的格子寫在他身上，不會寫到別人
#     A2 畫面上的列索引過期（主檔被插列、還沒重畫）時輸入欄位：不寫、不寫到別人身上、有提示並重畫
#     A3 沒有未存的修改時背景重讀：編輯欄維持開著、換成新讀來的同一個人
#   B 同步中按「＋ 新增同仁」：重讀後編輯欄與那一列都還在；編號被同步新人用掉＝改成下一個空號並在編輯欄寫一行說明
#   C 編輯欄開著、有未存的修改時：切分頁、切門市、換月、從打卡名冊建立、同仁名單一鍵帶入、重新比對——逐一看未存的修改「不會無聲消失、也不會無聲被一起存出去」
#   D 手機／窄螢幕（≤1100px）編輯欄是抽屜＝對話框（2026-12-16 第二輪）：
#     D1 開著時 role=dialog、aria-modal、標題關聯；以外的整頁 inert；Tab 連按 45 次（含 Shift+Tab）游標都不離開編輯欄
#     D2 Esc／✕／切分頁／視窗由窄變寬／回到窄：inert 與 role 都正確解除或重新套上，不留下整頁點不動；重畫（renderEmp）後清單也被鎖
#     D3 與儲存中的 masterEditLock 互不蓋掉（兩個順序都測）；電腦版並排（1360）不是對話框、不鎖
#   E 關編輯欄後游標回到原本那位同仁的清單列；那一列不在了（新增沒存就取消）回「＋ 新增同仁」
import json, os, sys, threading, http.server, socketserver, functools, copy

ROOT = os.path.abspath(os.environ.get('EMPEDIT_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra) if extra != '' and not cond else ''), flush=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT)); srv.daemon_threads = True
BASE = 'http://127.0.0.1:%d' % srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

STORES = [{'code': 'A', 'name': '甲店', 'clock_ss_id': 'ssA', 'active': 'true', 'sort': 1}, {'code': 'B', 'name': '乙店', 'clock_ss_id': 'ssB', 'active': 'true', 'sort': 2}]
def emp(i, n, active='true', base='30000'):
    return {'emp_id': i, 'name': n, 'is_full_time': 'true', 'active': active, 'base': base, 'wage': '', 'leave_date': '', 'hire_date': '2025-01-01', 'store': i[0]}
def person(no, n, eid):
    return {'emp_no': no, 'name': n, 'state': 'active', 'emp_id': eid, 'title': 'ft', 'hire_date': '2026-11-01', 'unit_name': '甲', 'title_name': '正職'}
def fresh_state():
    return {'master': {'A': [emp('A01', '甲一'), emp('A02', '甲二'), emp('A03', '甲三')], 'B': [emp('B01', '乙一')]},
            'roster': {'A': {'staff': [person('D1', '甲一', 'A01'), person('D2', '甲二', 'A02'), person('D3', '甲三', 'A03'), person('D9', '甲九', 'A09')],
                             'ids': {k: {'name': n, 'state': 'active', 'pay_store': 'A'} for k, n in (('A01', '甲一'), ('A02', '甲二'), ('A03', '甲三'), ('A09', '甲九'))}},
                       'B': {'staff': [person('D11', '乙一', 'B01')], 'ids': {'B01': {'name': '乙一', 'state': 'active', 'pay_store': 'B'}}}},
            'autosync_changed': [], 'bootstrap': None}
S = fresh_state()
seen = []
def backend(bd):
    a, st = bd.get('action'), str(bd.get('store') or 'A')
    seen.append({'a': a, 's': st, 'mode': bd.get('mode'), 'master': copy.deepcopy(bd.get('master'))})
    if a == 'payroll_master_get': return {'ok': True, 'master': copy.deepcopy(S['master'].get(st, [])), 'config': {}, 'stores': STORES}
    if a == 'payroll_month': return {'ok': True, 'ym': bd.get('ym'), 'store': st, 'inputs': {}, 'run': None, 'config': {}, 'master': copy.deepcopy(S['master'].get(st, [])), 'stores': STORES}
    if a == 'payroll_dzy_staff':
        r = S['roster'][st]; return {'ok': True, 'store': st, 'staff': r['staff'], 'ids': r['ids']}
    if a == 'payroll_master_set':
        if bd.get('mode') == 'autosync':
            ch, S['autosync_changed'] = S['autosync_changed'], []
            for x in ch:
                for e in S['master'].get(st, []):
                    if e['emp_id'] == x['emp_id'] and x.get('kind') == 'leave': e['leave_date'] = x['leave_date']
            return {'ok': True, 'autosync': {'added': [], 'changed': ch, 'flags': [], 'recent': []}}
        S['master'][st] = bd.get('master') or []; return {'ok': True}
    if a == 'payroll_bootstrap':
        if S['bootstrap']: S['master']['A'].insert(0, S['bootstrap']); return {'ok': True, 'added': 1, 'names': [S['bootstrap']['name']]}
        return {'ok': True, 'added': 0, 'names': []}
    return {'ok': True}
def router(route):
    if route.request.method != 'POST': route.continue_(); return
    try: bd = json.loads(route.request.post_data or '{}')
    except Exception: bd = {}
    route.fulfill(status=200, content_type='application/json', body=json.dumps(backend(bd)))

try:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = getattr(pw, os.environ.get('E2E_BROWSER', 'chromium')).launch()   # E2E_BROWSER=webkit 也可跑
        pg = b.new_page(viewport={'width': 1360, 'height': 1000})
        errs, dialogs, answer = [], [], {'v': True}
        pg.on('pageerror', lambda e: errs.append(str(e)))
        def on_dialog(d):
            dialogs.append(d.message); (d.accept() if answer['v'] else d.dismiss())
        pg.on('dialog', on_dialog)
        pg.route('**/*', router)
        CARD = '.emp-card:not([hidden])'
        def fld(k): return CARD + ' input[onchange*="\'%s\'"]' % k
        def edit(k, v): pg.fill(fld(k), str(v)); pg.dispatch_event(fld(k), 'change')
        def row(i): return pg.evaluate("(i)=>MASTER[i]&&JSON.parse(JSON.stringify(MASTER[i]))", i)
        def by_id(i): return pg.evaluate("(id)=>{ const e=MASTER.find(x=>x.emp_id===id); return e&&JSON.parse(JSON.stringify(e)); }", i)
        def card_title(): return pg.evaluate("(document.querySelector('.emp-card:not([hidden]) .ec-t b')||{}).textContent||''")
        def card_open(): return pg.locator(CARD).count()
        def saves(): return [x for x in seen if x['a'] == 'payroll_master_set' and x['mode'] != 'autosync']
        def start(store='A'):
            global S
            S = fresh_state(); del seen[:]; del dialogs[:]; answer['v'] = True
            pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
            pg.evaluate("(s)=>localStorage.setItem('pay_store',s)", store)
            pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
            pg.click('button[data-p="emp"]'); pg.wait_for_timeout(500)
            pg.evaluate('empOpen(1)'); pg.wait_for_timeout(150)   # 開第二位（甲二）
        def reread(): pg.evaluate('loadMonth()'); pg.wait_for_timeout(500)

        # ── A 穩定識別 ──
        start()
        ok('A0 前提：編輯欄開在甲二', '甲二' in card_title() and card_open() == 1, card_title())
        edit('base', 55555)
        ok('A0 前提：改了底薪、編輯欄標示有未儲存的修改', by_id('A02')['base'] == 55555 and pg.is_visible(CARD + ' [data-role=emp-dirty]'))
        S['master']['A'].insert(0, emp('A00', '新前一'))   # 背景重讀時主檔最前面多一個人：所有列的索引都往後移一格
        reread()
        ok('A1 背景重讀、最前面多了一個人：編輯欄仍然開在甲二（不是原本索引 1 的那一位）', '甲二' in card_title() and card_open() == 1, card_title())
        ok('A1 未存的修改（底薪 55555）還在甲二身上', by_id('A02')['base'] == 55555, by_id('A02'))
        ok('A1 沒有寫到別人身上：新前一、甲一、甲三底薪都還是原值', all(by_id(i)['base'] == '30000' for i in ('A00', 'A01', 'A03')), [by_id(i)['base'] for i in ('A00', 'A01', 'A03')])
        ok('A1 重讀後仍標示有未儲存的修改', pg.is_visible(CARD + ' [data-role=emp-dirty]'))
        edit('job_allow', 777)
        ok('A1 重讀後再改別的格子（職務加給）：寫在甲二身上、沒有寫到索引 1 的那位（甲一）', by_id('A02')['job_allow'] == 777 and by_id('A01').get('job_allow') in (None, '', 0), (by_id('A02').get('job_allow'), by_id('A01').get('job_allow')))
        pg.click(CARD + ' [data-act=save]'); pg.wait_for_timeout(800)
        sv = saves()
        sm = {e['emp_id']: e for e in (sv[-1]['master'] if sv else [])}
        ok('A1 按儲存：送出的主檔裡甲二是改過的、其他人（含新前一）全都沒動', len(sv) == 1 and sm.get('A02', {}).get('base') == 55555 and sm.get('A02', {}).get('job_allow') == 777
           and all(sm.get(i, {}).get('base') == '30000' and not sm.get(i, {}).get('job_allow') for i in ('A00', 'A01', 'A03')), sm)

        # A2 畫面上的列索引過期：主檔被插列、還沒重畫就輸入
        start()
        pg.evaluate("MASTER.unshift({emp_id:'A00',name:'新前一',is_full_time:'true',active:'true',base:'30000',store:'A'}); 0")   # 只動資料、沒重畫（模擬背景插列的空檔）
        edit('base', 99999)
        ok('A2 列索引過期時輸入：誰都沒被改（不會寫到現在站在那個索引上的人，也沒有寫進甲二）', all(by_id(i)['base'] == '30000' for i in ('A00', 'A01', 'A02', 'A03')), [by_id(i)['base'] for i in ('A00', 'A01', 'A02', 'A03')])
        ok('A2 有提示、並重畫（編輯欄仍開在甲二）', '沒有套用' in pg.inner_text('#msg') and '甲二' in card_title(), (pg.inner_text('#msg'), card_title()))

        # A3 沒有未存修改：背景重讀後編輯欄維持開著、跟著同一個人
        start()
        S['master']['A'].insert(0, emp('A00', '新前一'))
        reread()
        ok('A3 沒有未存修改、最前面多了一個人：編輯欄維持開著、還是甲二', '甲二' in card_title() and card_open() == 1, card_title())
        ok('A3 沒有顯示「有未儲存的修改」', not pg.is_visible(CARD + ' [data-role=emp-dirty]'))
        ok('A3 清單裡「目前這一列」標在甲二那一列', pg.evaluate("(document.querySelector('tr.emprow.cur .rn b')||{}).textContent") == '甲二')

        # ── B 新增同仁 ──
        start()
        pg.evaluate('addEmpRow()'); pg.wait_for_timeout(200)
        nid = pg.evaluate('MASTER[MASTER.length-1].emp_id')
        ok('B0 前提：按「＋ 新增同仁」編輯欄開在新的那一列（編號 %s）' % nid, card_open() == 1 and pg.evaluate("EMP_SNAP&&EMP_SNAP.isNew"), nid)
        reread()
        ok('B1 背景重讀後：編輯欄還開著、新增的那一列還在（沒有無聲消失）', card_open() == 1 and pg.evaluate("MASTER.length") == 4 and pg.evaluate("MASTER[3].emp_id") == nid, (card_open(), pg.evaluate("MASTER.length")))
        edit('name', '新同仁甲')
        ok('B1 重讀後在編輯欄打的名字寫在新的那一列', pg.evaluate("MASTER[3].name") == '新同仁甲' and all(by_id(i).get('name') != '新同仁甲' for i in ('A01', 'A02', 'A03')))
        # 編號被同步帶入的新人用掉
        start()
        pg.evaluate('addEmpRow()'); pg.wait_for_timeout(200)
        nid = pg.evaluate('MASTER[MASTER.length-1].emp_id')
        S['master']['A'].append(emp(nid, '同步新人'))   # 重讀回來的主檔裡，這個編號已經是別人
        reread()
        nid2 = pg.evaluate('MASTER[MASTER.length-1].emp_id')
        ok('B2 編號被別人用掉：新增的那一列改成下一個空號（%s → %s），沒有兩列同編號' % (nid, nid2), nid2 != nid and len(set(x['emp_id'] for x in pg.evaluate('MASTER'))) == len(pg.evaluate('MASTER')), (nid, nid2))
        ok('B2 編輯欄上方寫了一行說明（不是無聲改編號）', pg.is_visible(CARD + ' [data-role=emp-note]') and nid in pg.inner_text(CARD + ' [data-role=emp-note]'), pg.inner_text(CARD) [:120])

        # ── C 有未存修改時的各種離開動作 ──
        def dirty_start():
            start(); edit('base', 55555)
            assert by_id('A02')['base'] == 55555
        def state():
            return {'dirty_val': (by_id('A02') or {}).get('base'), 'open': card_open(), 'saves': len(saves()),
                    'sent_dirty': any(55555 == (m or {}).get('base') for x in saves() for m in (x['master'] or []))}
        # C1 切分頁
        dirty_start()
        pg.click('button[data-p="cfg"]'); pg.wait_for_timeout(400); pg.click('button[data-p="run"]'); pg.wait_for_timeout(300); pg.click('button[data-p="emp"]'); pg.wait_for_timeout(300)
        s = state(); ok('C1 切分頁再回來：未存的修改還在編輯欄、沒有被存出去', s['dirty_val'] == 55555 and s['open'] == 1 and s['saves'] == 0, s)
        # C2 切門市（取消／確定）
        dirty_start(); answer['v'] = False
        pg.select_option('#storeSel', 'B'); pg.wait_for_timeout(600)
        s = state(); ok('C2a 切門市、確認框按「取消」：留在原店、修改與編輯欄都還在、沒存', pg.evaluate('STORE') == 'A' and s['dirty_val'] == 55555 and s['open'] == 1 and s['saves'] == 0 and any('尚未儲存' in d for d in dialogs), (s, dialogs))
        answer['v'] = True
        pg.select_option('#storeSel', 'B'); pg.wait_for_timeout(900)
        ok('C2b 切門市、確認框按「確定」：有明講「會放棄這些修改」才放棄；放棄的修改沒有被存出去', pg.evaluate('STORE') == 'B' and any('放棄' in d for d in dialogs) and state()['saves'] == 0 and not state()['sent_dirty'], (pg.evaluate('STORE'), dialogs, state()))
        # C3 換月
        dirty_start(); answer['v'] = False; del dialogs[:]
        pg.evaluate("(()=>{ const e=document.getElementById('ym'); e.value='2026-11'; e.dispatchEvent(new Event('change')); })()"); pg.wait_for_timeout(600)
        s = state(); ok('C3a 換月、按「取消」：月份退回、修改與編輯欄都在、沒存', pg.evaluate("document.getElementById('ym').value") == pg.evaluate('YM_LAST') and s['dirty_val'] == 55555 and s['open'] == 1 and s['saves'] == 0 and any('尚未儲存' in d for d in dialogs), (s, dialogs))
        answer['v'] = True
        pg.evaluate("(()=>{ const e=document.getElementById('ym'); e.value='2026-11'; e.dispatchEvent(new Event('change')); })()"); pg.wait_for_timeout(900)
        ok('C3b 換月、按「確定」：有明講放棄；放棄的修改沒被存出去', any('放棄' in d for d in dialogs) and state()['saves'] == 0 and not state()['sent_dirty'], (dialogs, state()))
        # C4 從打卡名冊建立
        dirty_start(); answer['v'] = False; del dialogs[:]
        pg.click('#bootstrapBtn'); pg.wait_for_timeout(500)
        s = state(); ok('C4a 從打卡名冊建立、第一個確認框按「取消」：什麼都沒發生、修改還在', s['dirty_val'] == 55555 and s['open'] == 1 and not any(x['a'] == 'payroll_bootstrap' for x in seen) and any('尚未儲存' in d for d in dialogs), (s, dialogs))
        answer['v'] = True; S['bootstrap'] = emp('A10', '打卡新人')
        pg.click('#bootstrapBtn'); pg.wait_for_timeout(1500)
        ok('C4b 按「確定」：明講放棄才放棄；建立成功、新人進來；放棄的修改沒被存出去', any('放棄' in d for d in dialogs) and any(x['a'] == 'payroll_bootstrap' for x in seen) and by_id('A10') is not None and state()['saves'] == 0 and not state()['sent_dirty'], (dialogs, state()))
        # C5 同仁名單一鍵帶入：編輯欄修改要留在編輯欄，不能被存進去
        dirty_start(); del dialogs[:]
        pg.click('#staffSync >> text=看清單'); pg.wait_for_timeout(300)
        pg.click('#staffSync button:text-is("帶入")'); pg.wait_for_timeout(1500)
        wr = [x for x in saves()]
        sm = {e['emp_id']: e for e in (wr[-1]['master'] if wr else [])}
        ok('C5a 帶入：寫進後端的是「後端讀回來的那份＋新人」，沒有把編輯欄未存的底薪 55555 一起存出去', len(wr) == 1 and 'A09' in sm and sm['A02']['base'] == '30000', {k: v.get('base') for k, v in sm.items()})
        ok('C5b 帶入完成後：編輯欄仍開在甲二、未存的修改還在（沒有無聲消失）', '甲二' in card_title() and by_id('A02')['base'] == 55555 and pg.is_visible(CARD + ' [data-role=emp-dirty]'), (card_title(), by_id('A02')))
        ok('C5c 確認框的字沒有再說「會被蓋掉」', all('會被重新載入蓋掉' not in d for d in dialogs) and any('不會跟著存進去' in d for d in dialogs), dialogs)
        # C6 重新比對（背景自動同步剛好填了甲二的離職日）
        dirty_start(); S['autosync_changed'] = [{'emp_id': 'A02', 'name': '甲二', 'kind': 'leave', 'leave_date': '2026-12-03', 'old': ''}]
        pg.click('#staffSync button:text-is("重新比對")'); pg.wait_for_timeout(1500)
        ok('C6a 重新比對、同步填了甲二的離職日：未存的底薪還在、編輯欄還開著、沒存出去', by_id('A02')['base'] == 55555 and by_id('A02')['leave_date'] == '2026-12-03' and card_open() == 1 and not saves(), (by_id('A02'), card_open(), len(saves())))
        pg.click(CARD + ' [data-act=cancel]'); pg.wait_for_timeout(400)
        ok('C6b 按「取消」只還原使用者改的底薪；同步剛填的離職日不被改回去', by_id('A02')['base'] == '30000' and by_id('A02')['leave_date'] == '2026-12-03', by_id('A02'))
        # ── D 手機抽屜＝對話框 ──
        INERT = "document.querySelectorAll('[inert]').length"
        INERT_IDS = "[...document.querySelectorAll('[inert]')].map(e=>e.id||e.className)"
        def drawer_state():
            return pg.evaluate("""(()=>{ const c=document.querySelector('.emp-card:not([hidden])'); if(!c) return null; const t=c.querySelector('.ec-t b');
              return {role:c.getAttribute('role'), modal:c.getAttribute('aria-modal'), lbl:c.getAttribute('aria-labelledby'), lblTxt:(document.getElementById(c.getAttribute('aria-labelledby')||'x')||{}).textContent, title:t&&t.textContent,
                inert:[...document.querySelectorAll('[inert]')].map(e=>e.id||e.className||e.tagName)}; })()""")
        def active_in_card():
            return pg.evaluate("(()=>{ const a=document.activeElement; return !!(a&&a.closest&&a.closest('.emp-card:not([hidden])')); })()")
        def tab_stays(n, shift=False):
            seen_out = []
            for i in range(n):
                pg.keyboard.press('Shift+Tab' if shift else 'Tab')
                if not active_in_card(): seen_out.append((i + 1, pg.evaluate("(document.activeElement.id||document.activeElement.tagName)+'|'+(document.activeElement.className||'')")))
            return seen_out
        for W, H in ((390, 800), (1000, 800)):
            pg.set_viewport_size({'width': W, 'height': H})
            start(); pg.wait_for_timeout(200)
            d = drawer_state()
            ok('D1 寬 %d：編輯欄開著＝role=dialog、aria-modal=true、aria-labelledby 指到標題（甲二）' % W, d and d['role'] == 'dialog' and d['modal'] == 'true' and d['lbl'] and d['lblTxt'] == d['title'] and '甲二' in d['title'], d)
            ok('D1 寬 %d：頁面其他部分（清單、頁頂、同仁名單比對）都 inert' % W, d and 'staffSync' in d['inert'] and any('emp-listcard' in x for x in d['inert']) and any('emp-top' in x for x in d['inert']) and any('topbar' in x for x in d['inert']), d)
            ok('D1 寬 %d：游標一開始就在編輯欄裡' % W, active_in_card())
            out = tab_stays(45); ok('D1 寬 %d：連按 Tab 45 次（超過編輯欄所有可按的東西）游標都沒跑到編輯欄外' % W, not out, out[:3])
            out = tab_stays(45, True); ok('D1 寬 %d：連按 Shift+Tab 45 次也沒跑出去' % W, not out, out[:3])
            # D2 重畫後仍鎖住新的清單
            pg.evaluate('renderEmp(); empSync()'); pg.wait_for_timeout(100)
            ok('D2 寬 %d：整個重畫（renderEmp）後，新畫的清單也 inert、編輯欄仍是對話框' % W, pg.evaluate("document.querySelector('.emp-listcard').hasAttribute('inert')") and drawer_state()['role'] == 'dialog', drawer_state())
            pg.evaluate('renderEmp()'); pg.wait_for_timeout(100)   # 只重畫、不呼叫 empSync：靠重畫偵測也要鎖
            ok('D2 寬 %d：只呼叫 renderEmp（背景重讀就是這樣）也一樣鎖住新畫的清單' % W, pg.evaluate("document.querySelector('.emp-listcard').hasAttribute('inert')"))
            # Esc 關
            pg.keyboard.press('Escape'); pg.wait_for_timeout(150)
            ok('D2 寬 %d：Esc 關掉後：沒有任何 inert 殘留、沒有任何 role=dialog' % W, pg.evaluate(INERT) == 0 and pg.evaluate("document.querySelectorAll('.emp-card[role]').length") == 0, pg.evaluate(INERT_IDS))
            ok('D2 寬 %d：關掉後頁面真的點得到（點清單裡甲一那一列開得起來）' % W, (pg.click('tr.emprow[aria-label="編輯 甲一"]') or True) and '甲一' in card_title(), card_title())
            # 切分頁
            pg.evaluate("document.querySelector('#nav button[data-p=cfg]').click()"); pg.wait_for_timeout(200)
            ok('D2 寬 %d：編輯欄開著時切到別的分頁：沒有任何 inert 殘留（頁面點得動）' % W, pg.evaluate(INERT) == 0, pg.evaluate(INERT_IDS))
            pg.evaluate("document.querySelector('#nav button[data-p=emp]').click()"); pg.wait_for_timeout(200)
            d = drawer_state(); ok('D2 寬 %d：切回員工設定（編輯欄還開著）又鎖上' % W, d and d['role'] == 'dialog' and len(d['inert']) >= 3, d)
            # 視窗由窄變寬 → 解除；再變窄 → 重新鎖
            pg.set_viewport_size({'width': 1360, 'height': H}); pg.wait_for_timeout(250)
            d = drawer_state(); ok('D2 寬 %d → 1360：視窗變寬（並排顯示）：不再是對話框、沒有 inert 殘留、編輯欄仍開著' % W, d and d['role'] is None and d['modal'] is None and not d['inert'], d)
            pg.set_viewport_size({'width': W, 'height': H}); pg.wait_for_timeout(250)
            d = drawer_state(); ok('D2 1360 → %d：視窗再變窄：重新鎖上' % W, d and d['role'] == 'dialog' and len(d['inert']) >= 3, d)
            # D3 與 masterEditLock 互不蓋掉
            pg.evaluate('masterEditLock(true)'); pg.evaluate('masterEditLock(false)'); pg.wait_for_timeout(50)
            d = drawer_state(); ok('D3 寬 %d：抽屜開著時儲存中鎖上又放開：抽屜的鎖還在（同仁名單比對區仍 inert）、p-emp 沒被鎖死' % W, d and 'staffSync' in d['inert'] and 'p-emp' not in d['inert'], d)
            pg.evaluate('masterEditLock(true)'); pg.evaluate('empClose()'); pg.wait_for_timeout(100)
            d = pg.evaluate("[...document.querySelectorAll('[inert]')].map(e=>e.id)")
            ok('D3 寬 %d：儲存中鎖著、這時抽屜關了：儲存的鎖（p-emp、staffSync）沒被抽屜解掉' % W, sorted(d) == ['p-emp', 'staffSync'], d)
            pg.evaluate('masterEditLock(false)'); pg.wait_for_timeout(50)
            ok('D3 寬 %d：儲存的鎖放開後：沒有任何 inert 殘留' % W, pg.evaluate(INERT) == 0, pg.evaluate(INERT_IDS))
        pg.set_viewport_size({'width': 1360, 'height': 1000}); start(); pg.wait_for_timeout(200)
        d = drawer_state(); ok('D3 電腦版並排（1360）：編輯欄不是對話框（沒有 role／aria-modal）、不鎖任何東西', d and d['role'] is None and d['modal'] is None and not d['inert'], d)
        pg.focus('.emp-card:not([hidden]) input'); out = []
        for i in range(60):
            pg.keyboard.press('Tab')
            if not active_in_card(): out.append(i); break
        ok('D3 電腦版：Tab 可以離開編輯欄（沒有被鎖在裡面）', len(out) == 1, out)

        # ── E 關閉後游標回到清單那一列 ──
        def active_desc(): return pg.evaluate("(()=>{ const a=document.activeElement; if(!a) return ''; const r=a.closest&&a.closest('tr.emprow'); return r?('row:'+r.getAttribute('aria-label')):(a.id||a.tagName); })()")
        for W in (1360, 390):
            pg.set_viewport_size({'width': W, 'height': 900})
            start(); pg.focus(CARD + ' input'); pg.keyboard.press('Escape'); pg.wait_for_timeout(150)
            ok('E 寬 %d：Esc 關編輯欄 → 游標回到「甲二」那一列' % W, active_desc() == 'row:編輯 甲二', active_desc())
            pg.evaluate('empOpen(2)'); pg.wait_for_timeout(100); pg.click('.emp-card:not([hidden]) .ec-x'); pg.wait_for_timeout(150)
            ok('E 寬 %d：✕ 關編輯欄 → 游標回到「甲三」那一列' % W, active_desc() == 'row:編輯 甲三', active_desc())
            # 新增同仁後取消：那一列整個拿掉 → 回「＋ 新增同仁」
            pg.evaluate('addEmpRow()'); pg.wait_for_timeout(150); pg.click('.emp-card:not([hidden]) [data-act=cancel]'); pg.wait_for_timeout(200)
            ok('E 寬 %d：新增同仁後按「取消」（那一列整個拿掉）→ 游標回「＋ 新增同仁」' % W, active_desc() == 'empAddBtn' and card_open() == 0, (active_desc(), card_open()))
            # 開著的人：改了再取消／儲存（編輯欄重畫，按鈕被換掉）
            pg.evaluate('empOpen(1)'); pg.wait_for_timeout(100); edit('base', 41111)
            pg.click('.emp-card:not([hidden]) [data-act=cancel]'); pg.wait_for_timeout(200)
            if W >= 1100: ok('E 寬 %d：（並排）取消 → 游標回「甲二」那一列、不是掉到頁面最上面' % W, active_desc() == 'row:編輯 甲二', active_desc())
            else: ok('E 寬 %d：（抽屜還開著）取消 → 游標留在編輯欄的「取消」鈕、不是掉到頁面最上面' % W, active_in_card() and pg.evaluate("document.activeElement.dataset.act") == 'cancel', active_desc())
            edit('base', 42222); pg.click('.emp-card:not([hidden]) [data-act=save]'); pg.wait_for_timeout(900)
            if W >= 1100: ok('E 寬 %d：（並排）儲存後 → 游標回「甲二」那一列' % W, active_desc() == 'row:編輯 甲二', active_desc())
            else: ok('E 寬 %d：（抽屜還開著）儲存後 → 游標留在編輯欄的「儲存」鈕' % W, active_in_card() and pg.evaluate("document.activeElement.dataset.act") == 'save', active_desc())
            ok('E 寬 %d：儲存確實送出了（只送一次、甲二底薪 42222）' % W, len(saves()) == 1 and {e['emp_id']: e for e in saves()[0]['master']}['A02']['base'] == 42222, len(saves()))
        # ── F 員工設定頁列印：編輯欄不印、清單照印 ──
        for W in (1360, 390):
            pg.set_viewport_size({'width': W, 'height': 900}); start()
            pg.emulate_media(media='print')
            r = pg.evaluate("(()=>{ const c=document.querySelector('.emp-card:not([hidden])'), t=document.querySelector('.emp-tbl'), bk=document.querySelector('.emp-back'); return {card:getComputedStyle(c).display, back:getComputedStyle(bk).display, tbl:getComputedStyle(t).display, tblW:t.getBoundingClientRect().width, vw:document.documentElement.clientWidth}; })()")
            ok('F 寬 %d：列印（員工設定頁，編輯欄開著）：編輯欄與遮罩 display:none、清單照印、清單沒有被留一欄空白擠窄' % W, r['card'] == 'none' and r['back'] == 'none' and r['tbl'] != 'none' and r['tblW'] > r['vw'] * 0.5, r)
            pg.emulate_media(media='screen')
        ok('無頁面錯誤', not errs, errs[:3])
        b.close()
finally:
    srv.shutdown()
print('結果：%d 過、%d 失敗' % (sum(1 for _, c in results if c), sum(1 for _, c in results if not c)))
sys.exit(1 if any(not c for _, c in results) else 0)
