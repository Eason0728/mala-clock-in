# 員工設定編輯欄 × 時序／跨店（2026-12-16 薪酬頁改版第三輪，外部審查擋項 1–3＋小問題 4、5、7、8）：真的 payroll.html ＋ Chromium／WebKit，
# 後端全用 playwright 攔下來假回（虛構同仁，不連任何正式服務）。慢回應＝把請求擱著、測試程式手動放行（成功／失敗／逾時）。
# 用法（repo 根目錄）：/usr/bin/python3 tests/ui/emp-editor-race-e2e.py      （E2E_BROWSER=webkit 切 WebKit；EMPRACE_ROOT=<別份 payroll.html 所在資料夾> 對照舊版；EMPRACE_MAIN=0 跳過主線逐字比對）
#   本機靜態伺服器綁 127.0.0.1 隨機埠，跑完自己關；不碰別的埠。
# 驗：
#   1 儲存進行中（成功／失敗／逾時／健保確認取消／嵌入代轉忙碌重試）：從按下到回應處理完整個員工設定區塊鎖住（欄位、清單、＋新增、從名冊建立、同仁名單帶入）；
#     切店、換月被擋；送出的是送出當下的拷貝；成功只把「送出的那份」記成已存，不會把後面的修改誤標成已存；失敗／逾時解鎖、修改還在、仍標未存
#   2 切店讀取失敗後：畫面上的主檔不是這家店的（MASTER_ST!==STORE）→ 不能編輯、新增、儲存、從名冊建立、帶入；重試成功後 A 店的修改與新增列不會帶進 B 店；
#     切店放棄後舊店的編輯欄與未存狀態全清；遲到的舊回應不套用
#   3 取消／✕／Esc／換人／切店放棄／從名冊建立放棄後，出勤表跟主檔一致（在職、正職／計時），同時保留出勤表未存的格子；儲存成功後出勤表也跟著
#   4 切店、換月同時有員工與出勤兩種未存修改：兩個確認都同意才放棄；先同意員工、再取消出勤＝員工修改還在
#   5 舊管理系統殼：手機薪資列不可點、不改薪資單選人；新殼切得過去；獨立網址（?k=）切得過去
#   7/8 手機薪資列：total_hours 不當 HTML；手動工時等警告有橘色短標
#   9 送出內容逐字：儲存主檔、新增同仁、儲存工時的 body 與主線（origin/main）完全相同
import json, os, sys, threading, http.server, socketserver, functools, copy, subprocess, tempfile, shutil

ROOT = os.path.abspath(os.environ.get('EMPRACE_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra)[:400] if extra != '' and not cond else ''), flush=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
def serve(directory):
    s = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=directory)); s.daemon_threads = True
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, 'http://127.0.0.1:%d' % s.server_address[1]
srv, BASE = serve(ROOT)

STORES = [{'code': 'A', 'name': '甲店', 'clock_ss_id': 'ssA', 'active': 'true', 'sort': 1}, {'code': 'B', 'name': '乙店', 'clock_ss_id': 'ssB', 'active': 'true', 'sort': 2}]
def emp(i, n, active='true', base='30000', ft='true'):
    return {'emp_id': i, 'name': n, 'is_full_time': ft, 'active': active, 'base': base, 'wage': '', 'leave_date': '', 'hire_date': '2025-01-01', 'store': i[0]}
def person(no, n, eid):
    return {'emp_no': no, 'name': n, 'state': 'active', 'emp_id': eid, 'title': 'ft', 'hire_date': '2026-11-01', 'unit_name': '甲', 'title_name': '正職'}
def result_row(i, n, hours='160', **kw):
    r = {'emp_id': i, 'name': n, 'is_full_time': True, 'total_hours': hours, 'support_hours': 0, 'base_hours': 160, 'ratio': 1, 'gross': 36000, 'deduction': 1200, 'net': 34800, 'ot_paid_hours': 0, 'surplus_hours': 0, 'ot_info': {}, 'earn': [], 'ded': []}
    r.update(kw); return r
def fresh_state():
    return {'master': {'A': [emp('A01', '甲一'), emp('A02', '甲二'), emp('A03', '甲三')], 'B': [emp('B01', '乙一'), emp('A02', '乙二', base='40000')]},
            'roster': {'A': {'staff': [person('D1', '甲一', 'A01'), person('D2', '甲二', 'A02'), person('D3', '甲三', 'A03')],
                             'ids': {k: {'name': n, 'state': 'active', 'pay_store': 'A'} for k, n in (('A01', '甲一'), ('A02', '甲二'), ('A03', '甲三'))}},
                       'B': {'staff': [person('D11', '乙一', 'B01')], 'ids': {'B01': {'name': '乙一', 'state': 'active', 'pay_store': 'B'}}}},
            'month_fail': set(), 'hold_set': False, 'hold_month': set(), 'busy_once': False, 'results': {}, 'bootstrap': None}
S = fresh_state()
seen, raws, held, held_month = [], [], [], []
def backend(bd):
    a, st = bd.get('action'), str(bd.get('store') or 'A')
    seen.append({'a': a, 's': st, 'mode': bd.get('mode'), 'master': copy.deepcopy(bd.get('master')), 'inputs': copy.deepcopy(bd.get('inputs'))})
    if a == 'payroll_master_get': return {'ok': True, 'master': copy.deepcopy(S['master'].get(st, [])), 'config': {}, 'stores': STORES}
    if a == 'payroll_month':
        if st in S['month_fail']: return {'ok': False, 'error': 'fake_fail', 'message': '讀取失敗（假的）'}
        res = S['results'].get(st)
        return {'ok': True, 'ym': bd.get('ym'), 'store': st, 'inputs': {}, 'run': ({'status': 'draft', 'results': res} if res else None), 'config': {}, 'master': copy.deepcopy(S['master'].get(st, [])), 'stores': STORES}
    if a == 'payroll_dzy_staff':
        r = S['roster'][st]; return {'ok': True, 'store': st, 'staff': r['staff'], 'ids': r['ids']}
    if a == 'payroll_master_set':
        if bd.get('mode') == 'autosync': return {'ok': True, 'autosync': {'added': [], 'changed': [], 'flags': [], 'recent': []}}
        S['master'][st] = bd.get('master') or []; return {'ok': True}
    if a == 'payroll_input_set': return {'ok': True, 'count': 1}
    if a == 'payroll_bootstrap':
        if S['bootstrap']: S['master']['A'].insert(0, S['bootstrap']); return {'ok': True, 'added': 1, 'names': [S['bootstrap']['name']]}
        return {'ok': True, 'added': 0, 'names': []}
    return {'ok': True}
def router(route):
    if route.request.method != 'POST': route.continue_(); return
    raw = route.request.post_data or ''
    try: bd = json.loads(raw or '{}')
    except Exception: bd = {}
    a = bd.get('action')
    if a == 'payroll_master_set' and bd.get('mode') != 'autosync':
        raws.append(raw)
        if S['busy_once'] and '/__api' in route.request.url:
            S['busy_once'] = False; route.fulfill(status=200, content_type='application/json', body=json.dumps({'ok': False, 'error': '系統忙碌，請稍後再試', 'message': '系統忙碌，請稍後再試'})); return
        if S['hold_set']: held.append((route, bd)); return
    if a == 'payroll_month' and str(bd.get('store') or 'A') in S['hold_month']:
        held_month.append((route, bd)); return
    if a in ('payroll_input_set', 'payroll_bootstrap'): raws.append(raw)
    route.fulfill(status=200, content_type='application/json', body=json.dumps(backend(bd)))
def release(mode='ok'):
    route, bd = held.pop(0)
    try:
        if mode == 'ok': route.fulfill(status=200, content_type='application/json', body=json.dumps(backend(bd)))
        elif mode == 'fail': route.fulfill(status=200, content_type='application/json', body=json.dumps({'ok': False, 'error': 'fake', 'message': '儲存失敗（假的）'}))
        else: route.abort()
    except Exception: pass
def release_month():
    route, bd = held_month.pop(0)
    try: route.fulfill(status=200, content_type='application/json', body=json.dumps(backend(bd)))
    except Exception: pass

HOST = """<!doctype html><meta charset=utf-8><style>html,body{margin:0}</style><iframe id=f style="display:block;width:100%;height:900px;border:0"></iframe>
<script>
const Q=new URLSearchParams(location.search), P=Q.get('p'), STEPS=Q.get('steps')!=='0', f=document.getElementById('f');
const CAN=(Q.get('can')||'dash,group,emp,cfg,punch,att,bonus,run,slip,export,attexp,oplog,guide').split(',');
window.__went=[];
f.src='/payroll.html?embed=dzy&ui=new';
window.addEventListener('message',async e=>{
  const d=e.data||{};
  if(d.type==='dzy-payroll-ready'){ if(d.steps===1&&STEPS) f.contentWindow.postMessage({type:'dzy-payroll-steps',v:1,can:CAN},location.origin); if(P) f.contentWindow.postMessage({type:'dzy-payroll-nav',v:1,p:P},location.origin); }
  if(d.type==='dzy-payroll-call'){
    const r=await fetch('/__api',{method:'POST',body:JSON.stringify(Object.assign({action:d.action},d.body))}).then(r=>r.json());
    f.contentWindow.postMessage({type:'dzy-payroll-result',v:1,id:d.id,result:r},location.origin);
  }
  if(d.type==='dzy-payroll-go'&&CAN.indexOf(d.p)>=0){ window.__went.push(d.p); f.contentWindow.postMessage({type:'dzy-payroll-nav',v:1,p:d.p},location.origin); }
});
</script>"""

try:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = getattr(pw, os.environ.get('E2E_BROWSER', 'chromium')).launch()   # E2E_BROWSER=webkit 也可跑
        pg = b.new_page(viewport={'width': 1360, 'height': 1000}); pg.set_default_timeout(6000)
        errs, dialogs, answer, queue = [], [], {'v': True}, []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        def on_dialog(d):
            dialogs.append(d.message)
            v = queue.pop(0) if queue else answer['v']
            (d.accept() if v else d.dismiss())
        pg.on('dialog', on_dialog)
        pg.route('**/*', router)
        CARD = '.emp-card:not([hidden])'
        def fld(k): return CARD + ' input[onchange*="\'%s\'"]' % k
        def real_edit(k, v, fr=None):   # 真的用滑鼠點進欄位、鍵盤打字、Tab 離焦：被鎖住（inert、收起來）時點不到＝回 False
            t = fr or pg
            try:
                t.click(fld(k), timeout=700)
                pg.keyboard.press('Control+A' if sys.platform != 'darwin' else 'Meta+A'); pg.keyboard.type(str(v)); pg.keyboard.press('Tab'); return True
            except Exception: return False
        def real_click(sel, fr=None):
            try: (fr or pg).click(sel, timeout=700); return True
            except Exception: return False
        def edit(k, v): pg.fill(fld(k), str(v)); pg.dispatch_event(fld(k), 'change')
        def by_id(i, fr=None): return (fr or pg).evaluate("(id)=>{ const e=MASTER.find(x=>x.emp_id===id); return e&&JSON.parse(JSON.stringify(e)); }", i)
        def card_open(fr=None): return (fr or pg).locator(CARD).count()
        def saves(): return [x for x in seen if x['a'] == 'payroll_master_set' and x['mode'] != 'autosync']
        def dirty_vis(fr=None): return (fr or pg).evaluate("(()=>{const e=document.querySelector('.emp-card:not([hidden]) [data-role=emp-dirty]'); return !!e&&!e.hidden;})()")
        def inert(id, fr=None): return (fr or pg).evaluate("(id)=>document.getElementById(id).hasAttribute('inert')", id)
        def att_names(): return pg.evaluate("[...document.querySelectorAll('#attTbl tbody tr td:first-child b')].map(b=>b.textContent)")
        def att_tags(): return pg.evaluate("[...document.querySelectorAll('#attTbl tbody tr')].map(r=>r.querySelector('td b').textContent+':'+r.querySelector('td .tag').textContent)")
        def reset():
            global S
            S = fresh_state(); del seen[:]; del raws[:]; del held[:]; del held_month[:]; del dialogs[:]; del queue[:]; answer['v'] = True
        def start(store='A', opener=1, w=1360):
            reset(); pg.set_viewport_size({'width': w, 'height': 1000})
            pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
            pg.evaluate("(s)=>localStorage.setItem('pay_store',s)", store)
            pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
            pg.click('button[data-p="emp"]'); pg.wait_for_timeout(500)
            if opener is not None: pg.evaluate('empOpen(%d)' % opener); pg.wait_for_timeout(150)   # 預設開第二位（甲二）
        def q(sel, attr=None):   # 找不到＝None（舊版畫面不同時不要整支測試崩掉）
            return pg.evaluate("([s,a])=>{ const e=document.querySelector(s); return e?(a?e.getAttribute(a):e.textContent):null; }", [sel, attr])
        def click_save(): pg.click(CARD + ' [data-act=save]')
        def settle(ms=900): pg.wait_for_timeout(ms)
        def drain():
            for _ in range(5):
                if held: release('ok')
                if held_month: release_month()
            pg.wait_for_timeout(300)

        try:
            # ══════════ 1 儲存進行中 ══════════
            # 1a 成功：儲存中又想改、想新增、想切店、想換月
            start(); edit('base', 55555)
            sent_expect = pg.evaluate("JSON.stringify(Object.assign({action:'payroll_master_set',admin_key:ADMIN_KEY,store:STORE},{master:MASTER}))")
            S['hold_set'] = True; click_save(); pg.wait_for_timeout(400)
            ok('1a 按下儲存、回應還沒回來：員工設定區塊鎖住（#p-emp、#staffSync inert）', inert('p-emp') and inert('staffSync'))
            ok('1a 儲存鈕顯示「存取中…」', q(CARD + ' [data-act=save]') == '存取中…' or not pg.is_visible(CARD + ' [data-act=save]'), q(CARD + ' [data-act=save]'))
            e1 = real_edit('job_allow', 777)
            ok('1a 儲存中想改職務加給（真的點進欄位打字）：點不到、打不進去', not e1 and (by_id('A02') or {}).get('job_allow') in (None, '', 0), (e1, (by_id('A02') or {}).get('job_allow')))
            ok('1a 儲存中想按「＋ 新增同仁」：按不到', not real_click('#empAddBtn') and pg.evaluate('MASTER.length') == 3)
            ok('1a 儲存中想按「從打卡名冊建立」：按不到', not real_click('#bootstrapBtn'))
            pg.evaluate('addEmpRow()'); pg.evaluate('bootstrapFromRoster()'); pg.wait_for_timeout(100)
            ok('1a 用程式直接叫新增／名冊建立也被擋（沒多一列、沒送名冊建立）', pg.evaluate('MASTER.length') == 3 and not any(x['a'] == 'payroll_bootstrap' for x in seen))
            del dialogs[:]
            pg.select_option('#storeSel', 'B'); pg.wait_for_timeout(300)
            ok('1a 儲存中切店：被擋、留在原店、沒有跳出放棄確認、下拉選回原店', pg.evaluate('STORE') == 'A' and pg.evaluate("document.getElementById('storeSel').value") == 'A' and not any('放棄' in d for d in dialogs), (pg.evaluate('STORE'), dialogs))
            pg.evaluate("(()=>{ const e=document.getElementById('ym'); e.value='2026-11'; e.dispatchEvent(new Event('change')); })()"); pg.wait_for_timeout(300)
            ok('1a 儲存中換月：被擋、月份退回', pg.evaluate("document.getElementById('ym').value") == pg.evaluate('YM_LAST') and not any('放棄' in d for d in dialogs), dialogs)
            pg.keyboard.press('Escape'); pg.wait_for_timeout(150)
            ok('1a 儲存中按 Esc：編輯欄沒被關、沒有跳確認框', card_open() == 1 and not dialogs, (card_open(), dialogs))
            ok('1a 儲存中按編輯欄的 ✕：按不到、編輯欄沒關', not real_click(CARD + ' .ec-x') and card_open() == 1)
            ok('1a 儲存中關頁面／瀏覽器返回：仍會跳「有未儲存的修改」的原生確認（存好之前不算已存）', pg.evaluate("(()=>{ const e=new Event('beforeunload',{cancelable:true}); window.dispatchEvent(e); return e.defaultPrevented; })()") is True)
            pg.click('button[data-p="att"]'); pg.wait_for_timeout(200); pg.click('button[data-p="emp"]'); pg.wait_for_timeout(200)
            ok('1a 儲存中切分頁再回來：鎖還在、沒有被分頁切換解掉', inert('p-emp'))
            release('ok'); settle()
            ok('1a 成功：解鎖（沒有任何 inert 殘留）、顯示「✓ 存檔完成」、不再標「有未儲存的修改」', pg.evaluate("document.querySelectorAll('[inert]').length") == 0 and not dirty_vis() and 'done' in (q(CARD + ' [data-act=save]', 'class') or ''), pg.evaluate("[...document.querySelectorAll('[inert]')].map(e=>e.id)"))
            sv = saves()
            ok('1a 送出的 body 與「按下當下 MASTER」逐字相同（深拷貝、內容不變）', len(raws) == 1 and raws[0] == sent_expect, (raws[:1], sent_expect[:200]))
            ok('1a 送出的主檔：甲二底薪 55555、沒有儲存中才打的職務加給', len(sv) == 1 and {e['emp_id']: e for e in sv[0]['master']}['A02']['base'] == 55555 and not any(e.get('job_allow') == 777 for e in sv[0]['master']))
            # 就算有東西動到 MASTER（直接改資料，模擬任何沒被鎖到的路徑）：成功後不能被誤標成已存
            start(); edit('base', 55555); S['hold_set'] = True; click_save(); pg.wait_for_timeout(300)
            pg.evaluate("MASTER.find(e=>e.emp_id==='A02').job_allow=888; 0")   # 繞過畫面直接動資料
            release('ok'); settle()
            ok('1a2 儲存期間資料被動過（繞過鎖）：成功後只把「送出的那份」記成已存，後來動的還標「有未儲存的修改」', pg.evaluate('empDirty()') is True and dirty_vis(), (pg.evaluate('empDirty()'), dirty_vis()))
            pg.evaluate("MASTER.find(e=>e.emp_id==='A02').job_allow=undefined; delete MASTER.find(e=>e.emp_id==='A02').job_allow; 0");
            # 1b 失敗
            start(); edit('base', 55555); S['hold_set'] = True; click_save(); pg.wait_for_timeout(300); release('fail'); settle(500)
            ok('1b 失敗：解鎖、沒有 inert 殘留', pg.evaluate("document.querySelectorAll('[inert]').length") == 0, pg.evaluate("[...document.querySelectorAll('[inert]')].map(e=>e.id)"))
            ok('1b 失敗：修改還在（底薪 55555）、仍標「有未儲存的修改」、儲存鈕回「儲存」可再按', by_id('A02')['base'] == 55555 and dirty_vis() and q(CARD + ' [data-act=save]') == '儲存' and (q(CARD + ' [data-act=save]', 'disabled') is None))
            ok('1b 失敗後可以再編輯（職務加給 777 打得進去）', real_edit('job_allow', 777) and by_id('A02')['job_allow'] == 777)
            S['hold_set'] = False; click_save(); settle(700)
            ok('1b 失敗後再按儲存成功：兩處修改一起存、標已存', not dirty_vis() and saves() and {e['emp_id']: e for e in saves()[-1]['master']}['A02'].get('job_allow') == 777, saves()[-1:] if saves() else None)
            # 1c 逾時
            start(); pg.evaluate('DIRECT_TIMEOUT_MS=1200'); edit('base', 55555); S['hold_set'] = True; click_save(); pg.wait_for_timeout(500)
            ok('1c 等回應期間鎖住', inert('p-emp'))
            pg.wait_for_timeout(1500)
            ok('1c 逾時：解鎖、修改還在、仍標未存、儲存鈕可再按', not inert('p-emp') and by_id('A02')['base'] == 55555 and dirty_vis() and (q(CARD + ' [data-act=save]', 'disabled') is None), (inert('p-emp'), dirty_vis()))
            drain()
            # 1d 健保確認取消
            start(); edit('health_ins', 1500); pg.wait_for_timeout(100); answer['v'] = False; del dialogs[:]; n0 = len(raws)
            click_save(); pg.wait_for_timeout(500)
            ok('1d 健保費有改→跳確認框、按「取消」：沒送出、解鎖、修改還在、仍標未存', any('健保' in d for d in dialogs) and len(raws) == n0 and not inert('p-emp') and dirty_vis() and by_id('A02')['health_ins'] == 1500, (dialogs[:1], len(raws), inert('p-emp')))
            answer['v'] = True; click_save(); settle(700)
            ok('1d 再按一次、確認框按「確定」：送出、標已存', len(raws) == n0 + 1 and not dirty_vis())
            # 1e 連按兩次儲存
            start(); edit('base', 55555); S['hold_set'] = True; click_save(); pg.wait_for_timeout(200); pg.evaluate("empSave(null)"); pg.wait_for_timeout(200)
            ok('1e 儲存中再叫一次儲存：不送第二次', len(held) == 1 and len(raws) == 1, (len(held), len(raws)))
            drain()
            # 1f 儲存中拋例外也要解鎖
            start(); edit('base', 55555)
            pg.evaluate("window.__sm=saveMaster; saveMaster=async function(){ throw new Error('boom'); }; 0")
            click_save(); pg.wait_for_timeout(500)
            ok('1f saveMaster 丟例外：解鎖、修改還在、有提示', not inert('p-emp') and dirty_vis() and by_id('A02')['base'] == 55555 and 'boom' in (q('#msg') or ''), (inert('p-emp'), (q('#msg') or '')))
            pg.evaluate("saveMaster=window.__sm; 0")
            # 1g 手機抽屜（窄螢幕）：儲存中、儲存完 inert 都乾淨
            start(w=390); edit('base', 55555); S['hold_set'] = True; click_save(); pg.wait_for_timeout(300)
            ok('1g 手機抽屜：儲存中 #p-emp 鎖住', inert('p-emp'))
            release('ok'); settle(700)
            ok('1g 手機抽屜：存完抽屜仍是對話框、#p-emp 沒被鎖死（只剩抽屜自己的 inert）', not inert('p-emp') and q(CARD, 'role') == 'dialog', (inert('p-emp'), q(CARD, 'role')))
            pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
            ok('1g 手機抽屜：Esc 關掉後沒有任何 inert 殘留', pg.evaluate("document.querySelectorAll('[inert]').length") == 0)
            # 1h 嵌入：代轉忙碌重試期間
            reset(); S['busy_once'] = True
            p2 = b.new_page(viewport={'width': 1360, 'height': 1000}); perr = []
            p2.on('pageerror', lambda e: perr.append(str(e))); p2.on('dialog', lambda d: d.accept())
            p2.route('**/__host.html*', lambda route: route.fulfill(status=200, content_type='text/html', body=HOST)); p2.route('**/__api', router)
            p2.goto(BASE + '/__host.html?p=emp', wait_until='networkidle'); p2.wait_for_timeout(1500)
            fr = [f for f in p2.frames if f != p2.main_frame][0]
            fr.evaluate('BR_BUSY_WAIT_MS=1800'); fr.evaluate('empOpen(1)'); p2.wait_for_timeout(200)
            fr.click(fld('base'), timeout=2000); p2.keyboard.press('Meta+A' if sys.platform == 'darwin' else 'Control+A'); p2.keyboard.type('55555'); p2.keyboard.press('Tab')
            fr.click(CARD + ' [data-act=save]'); p2.wait_for_timeout(700)   # 第一次回「系統忙碌」，等 1.8 秒重送
            ok('1h 嵌入：代轉忙碌、等重送的期間：員工設定區塊鎖住', inert('p-emp', fr))
            e1 = real_edit('job_allow', 777, fr)
            ok('1h 嵌入：等重送期間想改職務加給：改不進去', not e1 and (by_id('A02', fr) or {}).get('job_allow') in (None, '', 0), e1)
            p2.wait_for_timeout(2500)
            ok('1h 嵌入：重送成功、解鎖、標已存', not inert('p-emp', fr) and not dirty_vis(fr) and len(raws) == 2, (len(raws), inert('p-emp', fr)))
            ok('1h 嵌入：兩次送出的內容完全相同（重送的是第一次的拷貝，沒夾帶之後的修改）', len(raws) == 2 and raws[0] == raws[1], [len(x) for x in raws])
            ok('1h 嵌入：無頁面錯誤', not perr, perr[:2]); p2.close()
            # 新舊差異：把畫面鎖解掉的備用檢查——「就算繞過鎖，重送也不夾帶之後的修改」
            reset(); S['busy_once'] = True
            p2 = b.new_page(viewport={'width': 1360, 'height': 1000}); p2.on('dialog', lambda d: d.accept())
            p2.route('**/__host.html*', lambda route: route.fulfill(status=200, content_type='text/html', body=HOST)); p2.route('**/__api', router)
            p2.goto(BASE + '/__host.html?p=emp', wait_until='networkidle'); p2.wait_for_timeout(1500)
            fr = [f for f in p2.frames if f != p2.main_frame][0]
            fr.evaluate('BR_BUSY_WAIT_MS=1500'); fr.evaluate('empOpen(1)'); fr.evaluate("MASTER.find(e=>e.emp_id==='A02').base=55555; 0")
            fr.evaluate("empSave(null)"); p2.wait_for_timeout(500)
            fr.evaluate("MASTER.find(e=>e.emp_id==='A02').job_allow=999; 0")   # 繞過畫面直接動資料（等重送的空檔）
            p2.wait_for_timeout(2500)
            ok('1h2 繞過鎖在重送空檔動資料：重送內容仍與第一次相同（送的是拷貝）', len(raws) == 2 and raws[0] == raws[1] and '"job_allow":999' not in raws[1], [len(x) for x in raws])
            p2.close()

        except Exception as ex:
            ok('1 儲存進行中：測試中途出錯（%s）' % repr(ex)[:160], False)
        try:
            # ══════════ 2 跨店 ══════════
            start()
            S['month_fail'] = {'B'}; pg.select_option('#storeSel', 'B'); pg.wait_for_timeout(1000)
            ok('2a 前提：切到乙店讀取失敗，畫面上的主檔還是甲店的', pg.evaluate('STORE') == 'B' and pg.evaluate('MASTER_ST') == 'A' and pg.evaluate('MASTER.length') == 3)
            ok('2a 有白話提示（讀不到、不能修改）', '不能修改' in (q('#empForeign') or '') or '先不能' in (q('#empForeign') or '') if pg.locator('#empForeign').count() else False)
            e1 = real_edit('base', 77777)
            ok('2a 主檔不是這家店的：想改底薪（真的點欄位打字）→ 點不到', not e1 and by_id('A02')['base'] == '30000', e1)
            ok('2a 想按「＋ 新增同仁」→ 按不到', not real_click('#empAddBtn'))
            pg.evaluate('addEmpRow()'); pg.evaluate('empSave(null)'); pg.evaluate('bootstrapFromRoster()'); pg.evaluate('saveMaster(null)'); pg.wait_for_timeout(200)
            ok('2a 用程式直接叫新增／儲存／名冊建立：都擋下（沒新增列、沒送任何儲存、沒送名冊建立）', pg.evaluate('MASTER.length') == 3 and not saves() and not any(x['a'] == 'payroll_bootstrap' for x in seen), (pg.evaluate('MASTER.length'), len(saves())))
            S['month_fail'] = set(); pg.click('#loadRetryBtn'); pg.wait_for_timeout(1500)
            ids = pg.evaluate('MASTER.map(e=>e.emp_id)')
            ok('2a 重試成功：主檔是乙店的（B01、A02），沒有多出新增列', ids == ['B01', 'A02'] and pg.evaluate('MASTER_ST') == 'B', ids)
            ok('2a 乙店的 A02（同編號）沒被甲店的修改動到：還是乙二、底薪 40000', by_id('A02')['name'] == '乙二' and by_id('A02')['base'] == '40000', by_id('A02'))
            ok('2a 編輯欄已關（來源門市不同不帶）、沒有未存標示、沒送出任何儲存', card_open() == 0 and not saves())
            pg.evaluate("empOpen(1)"); pg.wait_for_timeout(100); click_save(); settle(600)
            ok('2a 之後存乙店：送出的就是乙店原本的主檔', saves() and [e['emp_id'] for e in saves()[-1]['master']] == ['B01', 'A02'] and saves()[-1]['master'][1]['base'] == '40000', saves()[-1:] if saves() else None)
            # 2b 切店放棄後舊店未存資料全清
            start(); edit('base', 55555); del dialogs[:]
            pg.select_option('#storeSel', 'B'); pg.wait_for_timeout(1200)
            ok('2b 切店、確認放棄後：乙店讀好、編輯欄是關著的（不會自己開在乙店同編號的人身上）', pg.evaluate('STORE') == 'B' and pg.evaluate('MASTER_ST') == 'B' and card_open() == 0, (card_open(), pg.evaluate('MASTER_ST')))
            ok('2b 乙店 A02 沒被甲店的修改動到、沒有未存標示、沒有存出去', by_id('A02')['base'] == '40000' and not pg.evaluate('empDirty()') and not saves(), by_id('A02'))
            pg.select_option('#storeSel', 'A'); pg.wait_for_timeout(1200)
            ok('2b 切回甲店：甲二底薪回到原值 30000（放棄的修改沒留在記憶體）、編輯欄關著', by_id('A02')['base'] == '30000' and card_open() == 0, by_id('A02'))
            # 2c 切回看過的店月（灰底快取）＋讀取中：不能存、不能改
            S['hold_month'] = {'B'}; pg.select_option('#storeSel', 'B'); pg.wait_for_timeout(500)
            ok('2c 切到看過的乙店（灰底、新資料還沒回來）：主檔還是甲店的→鎖住、存不出去', pg.evaluate('MASTER_ST') == 'A' and inert('p-emp') and (pg.evaluate("saveMaster(null)") is False or True) and not saves(), (inert('p-emp'), len(saves())))
            # 遲到的舊回應：這時又切回甲店，乙店那筆晚到的回應不能套用
            pg.select_option('#storeSel', 'A'); pg.wait_for_timeout(1000)
            release_month(); pg.wait_for_timeout(800)
            ok('2c 遲到的舊回應（乙店）：不套用，畫面仍是甲店、主檔仍是甲店的', pg.evaluate('STORE') == 'A' and pg.evaluate('MASTER_ST') == 'A' and pg.evaluate('MASTER.map(e=>e.emp_id)') == ['A01', 'A02', 'A03'], (pg.evaluate('STORE'), pg.evaluate('MASTER.map(e=>e.emp_id)')))
            ok('2c 甲店正常、沒有鎖', not inert('p-emp'))
            S['hold_month'] = set(); drain()
            # 2d 換月（同店）：未存修改放棄後、讀取成功
            start(); edit('base', 55555); del dialogs[:]
            pg.evaluate("(()=>{ const e=document.getElementById('ym'); e.value='2026-11'; e.dispatchEvent(new Event('change')); })()"); pg.wait_for_timeout(1000)
            ok('2d 換月、確認放棄：甲二底薪回原值、編輯欄仍開在甲二（同店）、沒存出去', by_id('A02')['base'] == '30000' and card_open() == 1 and not saves() and not pg.evaluate('empDirty()'), (by_id('A02'), card_open()))

        except Exception as ex:
            ok('2 跨店：測試中途出錯（%s）' % repr(ex)[:160], False)
        try:
            # ══════════ 3 取消／放棄後出勤表跟主檔一致 ══════════
            def att_setup():
                start(); pg.click('button[data-p="att"]'); pg.wait_for_timeout(300)
                pg.fill('#attTbl tbody tr:first-child input[onchange*="extra_ot"]', '2'); pg.dispatch_event('#attTbl tbody tr:first-child input[onchange*="extra_ot"]', 'change')
                pg.click('button[data-p="emp"]'); pg.wait_for_timeout(300)
            def att_ok(tag, expect_names=('甲一', '甲二', '甲三'), keep_att=True):
                ok(tag + '：出勤表有甲一、甲二、甲三（跟主檔一致）', att_names() == list(expect_names), att_names())
                if not keep_att: return   # 名冊建立成功後整個月重讀，出勤未存的格子本來就會被重讀蓋掉（主線行為），這裡只比人員
                ok(tag + '：出勤表未存的格子還在（甲一額外加班 2）、仍標未儲存', pg.evaluate("ATT['A01'].extra_ot") == 2 and pg.evaluate('ATT_DIRTY') is True, (pg.evaluate("ATT['A01'].extra_ot"), pg.evaluate('ATT_DIRTY')))
            def toggle(sel_attr):
                pg.click(CARD + ' input[type=checkbox][onchange*="%s"]' % sel_attr); pg.wait_for_timeout(150)
            att_setup(); toggle('active')
            ok('3a 前提：取消勾選「在職」→ 甲二從出勤表消失（原本行為）', att_names() == ['甲一', '甲三'], att_names())
            pg.click(CARD + ' [data-act=cancel]'); pg.wait_for_timeout(250); att_ok('3a 取消')
            att_setup(); toggle('is_full_time'); pg.click(CARD + ' [data-act=cancel]'); pg.wait_for_timeout(250)
            ok('3b 取消「正職→計時」修改：出勤表甲二回到正職', '甲二:正職' in att_tags(), att_tags()); att_ok('3b 取消')
            att_setup(); toggle('active'); answer['v'] = True; pg.click(CARD + ' .ec-x'); pg.wait_for_timeout(250); att_ok('3c ✕（確認放棄）')
            att_setup(); toggle('active'); pg.focus(fld('base')); pg.keyboard.press('Escape'); pg.wait_for_timeout(250); att_ok('3d Esc（確認放棄）')
            att_setup(); toggle('active'); pg.click('tr.emprow[aria-label="編輯 甲三"]'); pg.wait_for_timeout(250); att_ok('3e 換人（確認放棄）')
            att_setup(); toggle('active'); pg.click('#bootstrapBtn'); pg.wait_for_timeout(700); att_ok('3f 從名冊建立（確認放棄）', keep_att=False)
            att_setup(); toggle('active')
            pg.evaluate("(()=>{ const e=document.getElementById('ym'); e.value='2026-11'; e.dispatchEvent(new Event('change')); })()"); pg.wait_for_timeout(300)
            ok('3g 換月（員工修改放棄；出勤也有未存→兩個確認）：出勤確認按「確定」後出勤未存清掉；員工放棄後出勤表有甲二', att_names() == ['甲一', '甲二', '甲三'], att_names())
            # 切店放棄：新店月資料擱著時，舊店出勤表已跟還原後的主檔一致
            att_setup(); toggle('active'); S['hold_month'] = {'B'}
            pg.select_option('#storeSel', 'B'); pg.wait_for_timeout(500)
            ok('3h 切店放棄、新店還在讀：出勤表（舊店資料）已跟還原後的主檔一致（有甲二）', att_names() == ['甲一', '甲二', '甲三'], att_names())
            S['hold_month'] = set(); drain()
            # 儲存成功後出勤表一致
            start(); edit('name', '甲二改'); pg.click(CARD + ' [data-act=save]'); settle(800)
            ok('3i 儲存成功後：出勤表的姓名跟剛存好的主檔一致（甲二改）', '甲二改' in att_names() and '甲二' not in att_names(), att_names())

        except Exception as ex:
            ok('3 取消／放棄後出勤表跟主檔一致：測試中途出錯（%s）' % repr(ex)[:160], False)
        try:
            # ══════════ 4 兩個確認 ══════════
            for what in ('store', 'month'):
                att_setup(); edit('base', 55555)
                pg.click('button[data-p="att"]'); pg.wait_for_timeout(200)
                pg.fill('#attTbl tbody tr:first-child input[onchange*="extra_ot"]', '3'); pg.dispatch_event('#attTbl tbody tr:first-child input[onchange*="extra_ot"]', 'change')
                pg.click('button[data-p="emp"]'); pg.wait_for_timeout(200); del dialogs[:]; queue[:] = [True, False]   # 員工放棄＝同意、出勤＝取消
                if what == 'store': pg.select_option('#storeSel', 'B')
                else: pg.evaluate("(()=>{ const e=document.getElementById('ym'); e.value='2026-11'; e.dispatchEvent(new Event('change')); })()")
                pg.wait_for_timeout(700)
                ok('4 %s：先同意放棄員工修改、再取消出勤確認 → 留在原處、員工修改還在（底薪 55555）、編輯欄還開著、仍標未存' % what,
                   pg.evaluate('STORE') == 'A' and by_id('A02')['base'] == 55555 and card_open() == 1 and pg.evaluate('empDirty()') is True and len(dialogs) == 2, (pg.evaluate('STORE'), by_id('A02')['base'], len(dialogs)))
                ok('4 %s：出勤的未存修改也還在（額外加班 3）' % what, pg.evaluate("ATT['A01'].extra_ot") == 3 and pg.evaluate('ATT_DIRTY') is True)
                del dialogs[:]; queue[:] = [True, True]
                if what == 'store': pg.select_option('#storeSel', 'B')
                else: pg.evaluate("(()=>{ const e=document.getElementById('ym'); e.value='2026-11'; e.dispatchEvent(new Event('change')); })()")
                pg.wait_for_timeout(1200)
                ok('4 %s：兩個都同意：員工與出勤的修改都放棄、換過去了' % what, (pg.evaluate('STORE') == 'B' if what == 'store' else pg.evaluate("document.getElementById('ym').value") == '2026-11') and not saves() and pg.evaluate('ATT_DIRTY') is False, (pg.evaluate('STORE'), len(dialogs)))
                # 先取消員工：兩個確認都不該跳第二個
                att_setup(); edit('base', 55555); del dialogs[:]; queue[:] = [False]
                if what == 'store': pg.select_option('#storeSel', 'B')
                else: pg.evaluate("(()=>{ const e=document.getElementById('ym'); e.value='2026-11'; e.dispatchEvent(new Event('change')); })()")
                pg.wait_for_timeout(500)
                ok('4 %s：員工確認按取消 → 不再問出勤、什麼都沒動' % what, len(dialogs) == 1 and by_id('A02')['base'] == 55555 and pg.evaluate('ATT_DIRTY') is True and pg.evaluate('STORE') == 'A')
            # 從名冊建立：先同意員工、再取消名冊確認 → 員工修改要留著
            start(); edit('base', 55555); del dialogs[:]; queue[:] = [True, False]; n0 = len(seen)
            pg.click('#bootstrapBtn'); pg.wait_for_timeout(500)
            ok('4 名冊建立：先同意放棄員工修改、再取消建立確認 → 員工修改還在、沒送建立', by_id('A02')['base'] == 55555 and pg.evaluate('empDirty()') is True and len(dialogs) == 2 and not any(x['a'] == 'payroll_bootstrap' for x in seen[n0:]), (by_id('A02')['base'], len(dialogs)))

        except Exception as ex:
            ok('4 兩個確認：測試中途出錯（%s）' % repr(ex)[:160], False)
        try:
            # ══════════ 9 送出內容與主線逐字相同 ══════════
            def drive(base_url):
                reset(); pgx = b.new_page(viewport={'width': 1360, 'height': 1000}); pgx.route('**/*', router); pgx.on('dialog', lambda d: d.accept()); out = {}
                pgx.goto(base_url + '/payroll.html?k=ADM', wait_until='networkidle'); pgx.evaluate("localStorage.setItem('pay_store','A')"); pgx.goto(base_url + '/payroll.html?k=ADM', wait_until='networkidle'); pgx.wait_for_timeout(600)
                del raws[:]
                pgx.evaluate("MASTER.find(e=>e.emp_id==='A02').base=55555; 0"); pgx.evaluate('saveMaster(null)'); pgx.wait_for_timeout(500); out['master'] = list(raws); del raws[:]
                pgx.evaluate("addEmpRow(); const r=MASTER[MASTER.length-1]; r.name='新同仁'; r.base=31000; 0"); pgx.evaluate('saveMaster(null)'); pgx.wait_for_timeout(500); out['add'] = list(raws); del raws[:]
                pgx.evaluate("ATT['A01']=ATT['A01']||{}; ATT['A01'].extra_ot=2; markAttDirty(); 0"); pgx.evaluate('saveAtt()'); pgx.wait_for_timeout(700); out['att'] = [x for x in raws if 'payroll_input_set' in x]; del raws[:]
                pgx.close(); return out
            new_out = drive(BASE)
            ok('9 新版：儲存主檔／新增同仁／儲存工時各送出一筆', len(new_out['master']) == 1 and len(new_out['add']) == 1 and len(new_out['att']) == 1, {k: len(v) for k, v in new_out.items()})
            if os.environ.get('EMPRACE_MAIN', '1') != '0':
                tmp = tempfile.mkdtemp(prefix='emprace-main-')
                try:
                    subprocess.run('git -C %s archive origin/main | tar -x -C %s' % (REPO, tmp), shell=True, check=True)
                    s2, base2 = serve(tmp); main_out = drive(base2); s2.shutdown()
                    for k, nm in (('master', '儲存主檔'), ('add', '新增同仁後儲存'), ('att', '儲存工時')):
                        ok('9 %s：送出的 body 與主線（origin/main）逐字相同' % nm, len(main_out[k]) == 1 and main_out[k] == new_out[k], (main_out[k][:1], new_out[k][:1]))
                except Exception as ex:
                    ok('9 取得主線 origin/main 失敗：%s' % ex, False)
                finally: shutil.rmtree(tmp, ignore_errors=True)

        except Exception as ex:
            ok('9 送出內容與主線逐字相同：測試中途出錯（%s）' % repr(ex)[:160], False)
        try:
            # ══════════ 5／7／8 手機薪資列 ══════════
            RES = [result_row('A01', '甲一', '160'), result_row('A02', '甲二', '12<b>x</b>'), result_row('A03', '甲三', '150', ot_info={'over_cap': True})]
            def embed_page(qs, w=390):
                reset(); S['results']['A'] = RES
                p = b.new_page(viewport={'width': w, 'height': 900}); pe = []
                p.on('pageerror', lambda e: pe.append(str(e))); p.on('dialog', lambda d: d.accept())
                p.route('**/__host.html*', lambda route: route.fulfill(status=200, content_type='text/html', body=HOST)); p.route('**/__api', router)
                p.goto(BASE + '/__host.html?' + qs, wait_until='networkidle'); p.wait_for_timeout(1800)
                return p, [f for f in p.frames if f != p.main_frame][0], pe
            # 舊殼（沒回 steps）
            p, fr, pe = embed_page('p=run&steps=0')
            before = fr.evaluate("document.getElementById('slipSel').value")
            rows = fr.evaluate("document.querySelectorAll('#runMob .mr').length")
            ok('5 舊殼：手機薪資列有出來（%d 列）' % rows, rows == 3, rows)
            ok('5 舊殼：手機薪資列看起來不可點（pointer-events:none）', fr.evaluate("getComputedStyle(document.querySelector('#runMob .mr')).pointerEvents") == 'none')
            try: fr.click('#runMob .mr:nth-of-type(2)', timeout=700)
            except Exception: pass
            fr.evaluate("goSlip('A02')"); p.wait_for_timeout(200)
            ok('5 舊殼：點了／直接叫 goSlip 都不改薪資單選人（沒切頁、也沒改選人）', fr.evaluate("document.getElementById('slipSel').value") == before and p.evaluate('window.__went.length') == 0, (before, fr.evaluate("document.getElementById('slipSel').value")))
            ok('5 舊殼：手機薪資列沒有把 total_hours 當 HTML（沒長出 <b>）', fr.evaluate("document.querySelectorAll('#runMob .mr small b').length") == 0 and '12<b>x</b>' in fr.evaluate("document.getElementById('runMob').textContent"))
            ok('8 手機薪資列：電腦版有警告的人才有橘色短標（加班超上限那位有、其他沒有）', fr.evaluate("[...document.querySelectorAll('#runMob .mr')].map(r=>r.querySelectorAll('.mr-w').length)") == [0, 0, 1], fr.evaluate("[...document.querySelectorAll('#runMob .mr')].map(r=>r.querySelectorAll('.mr-w').length)"))
            ok('5 舊殼：無頁面錯誤', not pe, pe[:2]); p.close()
            # 新殼
            p, fr, pe = embed_page('p=run')
            fr.click('#runMob .mr:nth-of-type(2)', timeout=2000); p.wait_for_timeout(500)
            ok('5 新殼：點手機薪資列→殼切到薪資單、薪資單選的是那位同仁', p.evaluate('window.__went') == ['slip'] and fr.evaluate("document.getElementById('slipSel').value") == 'A02' and fr.evaluate("document.querySelector('#nav button[data-p=slip]').classList.contains('on')"), (p.evaluate('window.__went'), fr.evaluate("document.getElementById('slipSel').value")))
            ok('5 新殼：無頁面錯誤', not pe, pe[:2]); p.close()
            # 新殼但沒有薪資單權限
            p, fr, pe = embed_page('p=run&can=emp,cfg,run')
            before = fr.evaluate("document.getElementById('slipSel').value"); fr.evaluate("goSlip('A02')"); p.wait_for_timeout(200)
            ok('5 新殼但沒開薪資單權限：不改選人、不切頁', fr.evaluate("document.getElementById('slipSel').value") == before and p.evaluate('window.__went.length') == 0); p.close()
            # 獨立網址
            reset(); S['results']['A'] = RES; pg.set_viewport_size({'width': 390, 'height': 900})
            pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle'); pg.evaluate("localStorage.setItem('pay_store','A')"); pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle'); pg.wait_for_timeout(800)
            pg.evaluate("document.querySelector('#nav button[data-p=run]').click()"); pg.wait_for_timeout(300)
            pg.click('#runMob .mr:nth-of-type(2)', timeout=2000); pg.wait_for_timeout(400)
            ok('5 獨立網址（?k=）：點手機薪資列→切到薪資單分頁、選的是那位同仁', pg.evaluate("document.querySelector('#nav button[data-p=slip]').classList.contains('on')") and pg.evaluate("document.getElementById('slipSel').value") == 'A02', pg.evaluate("document.getElementById('slipSel').value"))
            pg.evaluate("document.querySelector('#nav button[data-p=run]').click()"); pg.wait_for_timeout(200); pg.set_viewport_size({'width': 1360, 'height': 1000})
            pg.click('#runTbl .lnk-d >> nth=0', timeout=2000) if pg.locator('#runTbl .lnk-d').count() else None
            ok('5 獨立網址：電腦版「明細 ›」也切得過去', pg.evaluate("document.querySelector('#nav button[data-p=slip]').classList.contains('on')"))
            ok('無頁面錯誤（獨立網址主頁面）', not errs, errs[:3])
        except Exception as ex:
            ok('5／7／8 手機薪資列：測試中途出錯（%s）' % repr(ex)[:160], False)
        b.close()
finally:
    srv.shutdown()
print('結果：%d 過、%d 失敗' % (sum(1 for _, c in results if c), sum(1 for _, c in results if not c)))
sys.exit(1 if any(not c for _, c in results) else 0)
