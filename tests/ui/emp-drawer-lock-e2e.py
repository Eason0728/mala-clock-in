# 員工設定編輯欄抽屜 × 各種鎖 × 「整頁還有沒有入口」（2026-12-16 薪酬頁改版第 2 輪外部審查：1 個擋項＋小問題 1、2、3）
# 真的 payroll.html ＋ Chromium＋WebKit，後端全用 playwright 攔下來假回（虛構同仁，不連任何正式服務）。
# 用法（repo 根目錄）：/usr/bin/python3 tests/ui/emp-drawer-lock-e2e.py   （DRAWER_BROWSERS=chromium 只跑一種；DRAWER_ROOT=<別份 payroll.html 所在資料夾> 對照舊版，舊版應該紅）
#   本機靜態伺服器綁 127.0.0.1（8951–8959 找空的），跑完自己關。
# 驗：
#   R  審查報告的重現步驟：窄視窗（手機／平板）、背景同步在途時開編輯抽屜、改底薪、按儲存（等同步），同步逾時／斷線／回應壞掉／正常
#      → 儲存流程結束後：沒送主檔、EMP_SAVING／MASTER_WAIT／LK_N／MASTER_LK 全歸零、頁頂門市選單與月份按鈕點得到、有「重試」入口、
#        提示字與按鈕一致；按「重試」→ 重讀成功、員工設定解鎖、沒有任何 inert 殘留、沒存的修改還在
#   B  開頁主檔讀取失敗：不一直寫「正在讀取」、有重試入口、重試成功解鎖
#   W  切店讀取失敗：員工設定鎖住、有重試入口、重試成功解鎖
#   O  一般儲存（成功／失敗／逾時）在手機抽屜：結束後可操作、無 inert 殘留
#   M  不變式矩陣：MASTER_LK、手機抽屜、EMP_FOREIGN、BOOT_BUSY、讀取中、儲存中 六種鎖的 64 種組合 × 兩種放開順序 ×
#      手機／平板抽屜／電腦並排 ×（獨立網址、嵌入有進度條）：任何時候頁頂門市選單、月份按鈕、進度條至少能點（抽屜本身開著且可操作者除外）；
#      主檔不是這家店的、沒有讀取在途時一定有點得到的「重試」；全部放開後沒有 inert 殘留、旗標歸零
import json, os, sys, threading, http.server, socketserver, functools, copy

ROOT = os.path.abspath(os.environ.get('DRAWER_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
BROWSERS = (os.environ.get('DRAWER_BROWSERS') or 'chromium,webkit').split(',')
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra)[:500] if extra != '' and not cond else ''), flush=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
def serve(directory):
    last = None
    for port in range(8951, 8960):
        try:
            s = socketserver.ThreadingTCPServer(('127.0.0.1', port), functools.partial(Quiet, directory=directory)); break
        except OSError as e: last = e
    else: raise last
    s.daemon_threads = True
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, 'http://127.0.0.1:%d' % s.server_address[1]
srv, BASE = serve(ROOT)

STORES = [{'code': 'A', 'name': '甲店', 'clock_ss_id': 'ssA', 'active': 'true', 'sort': 1}, {'code': 'B', 'name': '乙店', 'clock_ss_id': 'ssB', 'active': 'true', 'sort': 2}]
def emp(i, n, base='30000'):
    return {'emp_id': i, 'name': n, 'is_full_time': 'true', 'active': 'true', 'base': base, 'wage': '', 'leave_date': '', 'hire_date': '2025-01-01', 'store': i[0]}
def fresh_state():
    return {'master': {'A': [emp('A01', '甲一'), emp('A02', '甲二'), emp('A03', '甲三')], 'B': [emp('B01', '乙一'), emp('B02', '乙二')]},
            'hold_sync': False, 'hold_set': False, 'master_get_fail': False, 'month_fail': set()}
S = fresh_state()
seen, raws, held_sync, held_set = [], [], [], []
def backend(bd):
    a, st = bd.get('action'), str(bd.get('store') or 'A')
    seen.append({'a': a, 's': st, 'mode': bd.get('mode')})
    if a == 'payroll_master_get':
        if S['master_get_fail']: return {'ok': False, 'error': 'fake_fail', 'message': '讀取主檔失敗（假的）'}
        return {'ok': True, 'master': copy.deepcopy(S['master'].get(st, [])), 'config': {}, 'stores': STORES}
    if a == 'payroll_month':
        if st in S['month_fail'] or (S['master_get_fail'] and False): return {'ok': False, 'error': 'fake_fail', 'message': '讀取失敗（假的）'}
        return {'ok': True, 'ym': bd.get('ym'), 'store': st, 'inputs': {}, 'run': None, 'config': {}, 'master': copy.deepcopy(S['master'].get(st, [])), 'stores': STORES}
    if a == 'payroll_dzy_staff':
        return {'ok': True, 'store': st, 'staff': [], 'ids': {}}
    if a == 'payroll_master_set':
        if bd.get('mode') == 'autosync': return {'ok': True, 'autosync': {'added': [], 'changed': [], 'flags': [], 'recent': []}}
        S['master'][st] = bd.get('master') or []; return {'ok': True}
    return {'ok': True}
def fulfill(route, obj): route.fulfill(status=200, content_type='application/json', body=json.dumps(obj))
def router(route):
    if route.request.method != 'POST': route.continue_(); return
    raw = route.request.post_data or ''
    try: bd = json.loads(raw or '{}')
    except Exception: bd = {}
    a = bd.get('action')
    if a == 'payroll_master_set' and bd.get('mode') == 'autosync' and S['hold_sync']:
        seen.append({'a': a, 's': str(bd.get('store') or 'A'), 'mode': 'autosync'}); held_sync.append(route); return
    if a == 'payroll_master_set' and bd.get('mode') != 'autosync':
        raws.append(raw)
        if S['hold_set']:
            seen.append({'a': a, 's': str(bd.get('store') or 'A'), 'mode': None}); held_set.append((route, bd)); return
    fulfill(route, backend(bd))

HOST = """<!doctype html><meta charset=utf-8><style>html,body{margin:0}</style><iframe id=f style="display:block;width:100%;height:900px;border:0"></iframe>
<script>
const Q=new URLSearchParams(location.search), P=Q.get('p'), f=document.getElementById('f');
const CAN='dash,group,emp,cfg,punch,att,bonus,run,slip,export,attexp,oplog,guide'.split(',');
f.src='/payroll.html?embed=dzy&ui=new';
window.addEventListener('message',async e=>{
  const d=e.data||{};
  if(d.type==='dzy-payroll-ready'){ if(d.steps===1) f.contentWindow.postMessage({type:'dzy-payroll-steps',v:1,can:CAN},location.origin); if(P) f.contentWindow.postMessage({type:'dzy-payroll-nav',v:1,p:P},location.origin); }
  if(d.type==='dzy-payroll-call'){
    const r=await fetch('/__api',{method:'POST',body:JSON.stringify(Object.assign({action:d.action},d.body))}).then(r=>r.json());
    f.contentWindow.postMessage({type:'dzy-payroll-result',v:1,id:d.id,result:r},location.origin);
  }
  if(d.type==='dzy-payroll-go'){ f.contentWindow.postMessage({type:'dzy-payroll-nav',v:1,p:d.p},location.origin); }
});
</script>"""

# ── 不變式：在頁面（或 iframe）裡算，回傳 dict ──
INV_JS = """()=>{
  window.scrollTo(0,0);   // 頁頂在畫面外（捲下去了）不算鎖死：使用者捲得回去
  const vis=el=>{ if(!el) return false; const r=el.getBoundingClientRect(), cs=getComputedStyle(el); return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&!el.hidden; };
  const hit=el=>{   // 真的點得到：看得見、沒被 inert、沒 disabled、沒 pointer-events:none、中心點打得到它（沒被別的東西蓋住）
    if(!vis(el)) return false;
    if(el.closest('[inert]')||el.disabled||getComputedStyle(el).pointerEvents==='none') return false;
    const r=el.getBoundingClientRect(); const x=Math.min(Math.max(r.left+r.width/2,1),innerWidth-1), y=Math.min(Math.max(r.top+r.height/2,1),innerHeight-1);
    if(r.bottom<=0||r.top>=innerHeight||r.right<=0||r.left>=innerWidth) return false;
    const t=document.elementFromPoint(x,y); return !!t&&(t===el||el.contains(t)||t.contains(el)&&t.tagName!=='BODY'&&t.tagName!=='HTML'&&t.tagName!=='MAIN'&&!t.classList.contains('main-wrap'));
  };
  const hdr=[]; const sel=document.getElementById('storeSel'); if(sel&&vis(sel)) hdr.push(['門市選單',hit(sel)]);
  document.querySelectorAll('.hd-month .mstep').forEach((b,i)=>hdr.push(['月份'+(i?'下':'上'),hit(b)]));
  const sb=document.getElementById('stepBar'); if(sb&&vis(sb)) sb.querySelectorAll('button').forEach((b,i)=>{ if(i<2) hdr.push(['進度條'+i,hit(b)]); });
  const rb=document.getElementById('loadRetryBtn'); const retryShown=!!rb&&vis(rb), retryHit=!!rb&&hit(rb);
  const card=(typeof empModalCard==='function')?empModalCard():null;
  const x=card&&card.querySelector('.ec-x'); const drawerOperable=!!card&&!card.closest('[inert]')&&!!x&&hit(x);
  return {hdr, hdrOk:hdr.every(h=>h[1]), retryShown, retryHit, drawer:!!card, drawerOperable,
    foreign:!!EMP_FOREIGN, stable:!(LOAD_INFLIGHT||BOOT_BUSY||MASTER_LK||EMP_SAVING||MASTER_WAIT), transient:!!(MASTER_LK||EMP_SAVING),
    inert:[...document.querySelectorAll('[inert]')].map(e=>e.id||e.className||e.tagName), lkn:LK_N, mlk:MASTER_LK, esv:!!EMP_SAVING, mw:MASTER_WAIT, mst:MASTER_ST, st:STORE,
    foreignMsg:(document.getElementById('empForeign')||{}).textContent||'', barTxt:(document.getElementById('loadBar')||{}).textContent||''};
}"""
def inv(t): return t.evaluate(INV_JS)
def inv_pass(v):
    """任何時候：頁頂至少能點，或抽屜開著且自己可操作；暫時性的鎖（儲存中）允許抽屜開著時整頁暫時不能點；沒有讀取在途又主檔不對＝一定要有點得到的重試"""
    why = []
    if not v['hdrOk'] and not v['drawerOperable'] and not (v['drawer'] and v['transient']): why.append('頁頂與抽屜都不能操作 %s' % v['hdr'])
    if v['foreign'] and v['stable'] and not v['retryHit']: why.append('主檔不是這家店的、沒有讀取在途，卻沒有點得到的重試')
    if v['foreign'] and not v['hdrOk'] : why.append('主檔不是這家店的時，頁頂也要能點 %s' % v['hdr'])
    return why

try:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        for bname in BROWSERS:
            b = getattr(pw, bname).launch()
            pg = b.new_page(viewport={'width': 390, 'height': 800}); pg.set_default_timeout(6000)
            errs, answer = [], {'v': True}
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('dialog', lambda d: (d.accept() if answer['v'] else d.dismiss()))
            pg.route('**/*', router)
            CARD = '.emp-card:not([hidden])'
            def reset():
                global S
                S = fresh_state(); del seen[:]; del raws[:]; del held_sync[:]; del held_set[:]
            def start(w=390, hold_sync=False, store='A', open_idx=1):
                reset(); pg.set_viewport_size({'width': w, 'height': 800})
                pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
                pg.evaluate("(s)=>localStorage.setItem('pay_store',s)", store)
                pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
                pg.evaluate("document.querySelector('#nav button[data-p=emp]').click()"); pg.wait_for_timeout(400)
                if hold_sync:
                    S['hold_sync'] = True; pg.evaluate('DIRECT_TIMEOUT_MS=1500; loadStaffSync(true); 0'); pg.wait_for_timeout(500)
                if open_idx is not None: pg.evaluate('empOpen(%d)' % open_idx); pg.wait_for_timeout(200)
            def edit(k, v):
                sel = CARD + ' input[onchange*="\'%s\'"]' % k
                pg.fill(sel, str(v)); pg.dispatch_event(sel, 'change')
            def saves(): return [x for x in seen if x['a'] == 'payroll_master_set' and x['mode'] is None]
            def settle(ms=800): pg.wait_for_timeout(ms)
            def can_click(sel, fr=None):
                try: (fr or pg).click(sel, timeout=1200, trial=True); return True
                except Exception: return False
            def try_click(sel):
                try: pg.click(sel, timeout=1500); return True
                except Exception: return False
            def flags_zero(v): return v['lkn'] == 0 and not v['mlk'] and not v['esv'] and not v['mw']

            # ══════════ R 審查報告的重現：手機抽屜＋等同步的儲存＋同步結果不明 ══════════
            for w, wn in ((390, '手機390'), (900, '平板900')):
                for mode in ('斷線', '回應壞掉', '逾時', '正常'):
                    tag = 'R %s 同步%s' % (wn, mode)
                    start(w, hold_sync=True); edit('base', 55555)
                    pg.click(CARD + ' [data-act=save]'); pg.wait_for_timeout(400)
                    v0 = inv(pg)
                    ok(tag + '：按儲存後在等同步（MASTER_WAIT、已鎖）、還沒送出', v0['mw'] and v0['lkn'] >= 1 and len(saves()) == 0, v0)
                    if mode == '斷線':
                        held_sync[0].abort(); pg.wait_for_timeout(400)
                        for r in held_sync[1:]: r.abort()   # 直連斷線會自動重送一次
                    elif mode == '回應壞掉':
                        held_sync[0].fulfill(status=200, content_type='text/plain', body='<html>oops</html>'); pg.wait_for_timeout(600)
                        for r in held_sync[1:]: r.fulfill(status=200, content_type='text/plain', body='<html>oops</html>')   # 壞掉的回應也會自動重送一次
                    elif mode == '逾時': pg.wait_for_timeout(1900)
                    else: S['hold_sync'] = False; fulfill(held_sync[0], backend({'action': 'payroll_master_set', 'mode': 'autosync', 'store': 'A'}))
                    settle(1200)
                    v = inv(pg)
                    if mode == '正常':
                        ok(tag + '：同步 ok → 照常送出一次、解鎖、無 inert 殘留', len(saves()) == 1 and flags_zero(v) and v['mst'] == 'A' and (not v['inert'] or v['drawer']), (len(saves()), v))
                        pg.keyboard.press('Escape'); settle(300); v = inv(pg)
                        ok(tag + '：Esc 關掉抽屜後沒有 inert 殘留', v['inert'] == [], v['inert'])
                        continue
                    ok(tag + '：沒送出主檔、EMP_SAVING===null、MASTER_WAIT===false、LK_N===0、MASTER_LK===false', len(saves()) == 0 and flags_zero(v), (len(saves()), v))
                    ok(tag + '：結果不明＝MASTER_ST 作廢、員工設定鎖住（EMP_FOREIGN）', v['mst'] == '' and v['foreign'], (v['mst'], v['foreign']))
                    ok(tag + '：抽屜鎖解開（抽屜不算開著），整頁沒有被抽屜鎖住的區塊', not v['drawer'] and not any(x not in ('p-emp', 'staffSync') for x in v['inert']), v)
                    ok(tag + '：頁頂門市選單、月份按鈕點得到', v['hdrOk'] and len(v['hdr']) >= 3, v['hdr'])
                    ok(tag + '：有「重試」入口、在鎖之外、點得到', v['retryShown'] and v['retryHit'], (v['retryShown'], v['retryHit']))
                    ok(tag + '：提示字講「重試」、而且按鈕就叫「重試」（字與按鈕一致）', '重試' in v['foreignMsg'] and pg.evaluate("(document.getElementById('loadRetryBtn')||{}).textContent") == '重試' and '重試' in v['barTxt'], (v['foreignMsg'], v['barTxt']))
                    ok(tag + '：不變式', not inv_pass(v), inv_pass(v))
                    ok(tag + '：真的用滑鼠點得到門市選單與「重試」', can_click('#storeSel') and can_click('#loadRetryBtn') and can_click('.hd-month .mstep >> nth=0'))
                    S['hold_sync'] = False
                    try_click('#loadRetryBtn'); settle(1200); v = inv(pg)
                    ok(tag + '：按「重試」→ 重讀成功、MASTER_ST 回來、員工設定解鎖（#p-emp 不再 inert）、旗標歸零、重試入口收起', v['mst'] == 'A' and not v['foreign'] and 'p-emp' not in v['inert'] and flags_zero(v) and v['retryShown'] is False and (not v['drawer'] or v['drawerOperable']), v)
                    ok(tag + '：沒存的修改（底薪 55555）重讀後還在、仍標有未儲存', pg.evaluate("MASTER.find(e=>e.emp_id==='A02').base") in (55555, '55555') and pg.evaluate('empDirty()') is True, pg.evaluate("MASTER.find(e=>e.emp_id==='A02').base"))
                    ok(tag + '：解鎖後可以再按儲存、送出一次', can_click(CARD + ' [data-act=save]'))
                    pg.evaluate("document.querySelector('%s [data-act=save]').click()" % CARD); settle(900)
                    ok(tag + '：重試成功後的儲存送出一次、含底薪 55555', len(saves()) == 1 and {e['emp_id']: e for e in json.loads(raws[-1])['master']}['A02']['base'] in (55555, '55555'), (len(saves()), len(raws)))
                    pg.keyboard.press('Escape'); settle(400); v = inv(pg)
                    ok(tag + '：存好、關掉抽屜後頁頂可點、沒有任何 inert 殘留、旗標全歸零', v['hdrOk'] and v['inert'] == [] and flags_zero(v) and not v['foreign'], v)
            ok('R 無頁面錯誤（%s）' % bname, not errs, errs[:3]); del errs[:]

            # ══════════ B 開頁主檔讀取失敗 ══════════
            for w in (390, 1360):
                reset(); S['master_get_fail'] = True; pg.set_viewport_size({'width': w, 'height': 800})
                pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
                pg.evaluate("(s)=>localStorage.setItem('pay_store',s)", 'A')
                pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle'); pg.wait_for_timeout(600)
                pg.evaluate("document.querySelector('#nav button[data-p=emp]').click()"); pg.wait_for_timeout(300)
                v = inv(pg); tag = 'B 開頁主檔讀取失敗 寬%d' % w
                ok(tag + '：BOOT_BUSY 歸零後提示不是「正在讀取」而是沒讀到', pg.evaluate('BOOT_BUSY') == 0 and v['foreign'] and '正在讀取' not in v['foreignMsg'] and '重試' in v['foreignMsg'], (pg.evaluate('BOOT_BUSY'), v['foreignMsg']))
                ok(tag + '：有點得到的重試入口', v['retryShown'] and v['retryHit'], v)
                ok(tag + '：不變式', not inv_pass(v), inv_pass(v))
                ok(tag + '：沒有任何東西送出主檔', len(saves()) == 0)
                S['master_get_fail'] = False
                try_click('#loadRetryBtn'); settle(1200); v = inv(pg)
                ok(tag + '：重試成功 → 解鎖、主檔是這家店的、員工清單有 3 位', v['mst'] == 'A' and not v['foreign'] and v['inert'] == [] and pg.evaluate("document.querySelectorAll('#empList tr.emprow, #empList .emp-row').length") >= 0 and pg.evaluate('MASTER.length') == 3, v)

            # ══════════ W 切店讀取失敗 ══════════
            for w in (390, 1360):
                start(w, open_idx=None); S['month_fail'] = {'B'}; tag = 'W 切店讀取失敗 寬%d' % w
                pg.select_option('#storeSel', 'B'); settle(1000); v = inv(pg)
                ok(tag + '：員工設定鎖住、有點得到的重試入口', v['foreign'] and v['retryShown'] and v['retryHit'] and '正在讀取' not in v['foreignMsg'], v)
                ok(tag + '：不變式', not inv_pass(v), inv_pass(v))
                S['month_fail'] = set()
                try_click('#loadRetryBtn'); settle(1200); v = inv(pg)
                ok(tag + '：重試成功 → 解鎖、是乙店的主檔', v['mst'] == 'B' and not v['foreign'] and v['inert'] == [], v)

            # ══════════ O 一般儲存（成功／失敗／逾時）在手機抽屜 ══════════
            for outcome in ('成功', '失敗', '逾時', '斷線'):
                start(390, open_idx=1); edit('base', 55555); tag = 'O 手機抽屜一般儲存 %s' % outcome
                S['hold_set'] = True
                if outcome == '逾時': pg.evaluate('DIRECT_TIMEOUT_MS=1200')
                pg.click(CARD + ' [data-act=save]'); pg.wait_for_timeout(400)
                v = inv(pg)
                ok(tag + '：儲存中整個抽屜與背景都鎖住（暫時）', v['mlk'] and v['esv'] and v['drawer'], v)
                if outcome == '成功': route, bd = held_set.pop(0); fulfill(route, backend(bd))
                elif outcome == '失敗': route, bd = held_set.pop(0); fulfill(route, {'ok': False, 'error': 'fake', 'message': '儲存失敗（假的）'})
                elif outcome == '斷線':
                    route, bd = held_set.pop(0); route.abort(); pg.wait_for_timeout(500)
                    for r, _ in held_set: r.abort()
                    del held_set[:]
                else: pg.wait_for_timeout(1700)
                S['hold_set'] = False; settle(1300); v = inv(pg)
                ok(tag + '：結束後旗標歸零、抽屜仍可操作（頁頂被抽屜蓋住是設計）、沒有多的 inert', flags_zero(v) and v['drawerOperable'] and v['mst'] == 'A' and not v['foreign'], v)
                ok(tag + '：不變式', not inv_pass(v), inv_pass(v))
                pg.keyboard.press('Escape'); settle(300)
                if outcome != '成功' and pg.locator(CARD).count(): pg.evaluate('empCancel()'); settle(200)
                v = inv(pg)
                ok(tag + '：關掉抽屜後頁頂可點、無 inert 殘留', v['hdrOk'] and v['inert'] == [], (v['hdr'], v['inert']))
                for r, _ in list(held_set): r.abort()
                del held_set[:]

            # ══════════ M 不變式矩陣 ══════════
            LOCKS = ['MASTER_LK', 'DRAWER', 'FOREIGN', 'BOOT', 'READ', 'SAVING']
            APPLY = {
                'MASTER_LK': "masterEditLock(true)",
                'DRAWER': "0",   # 開抽屜在 prep 做（健康狀態下才開得了）
                'FOREIGN': "MASTER_ST=''; empGuardUi()",
                'BOOT': "BOOT_BUSY++; empGuardUi()",
                'READ': "LOAD_INFLIGHT={seq:-9,key:STORE+'|'+ym(),t0:Date.now(),waitW:false}; empGuardUi()",
                'SAVING': "EMP_SAVING={st:STORE}; masterEditLock(true)",
            }
            RELEASE = {
                'MASTER_LK': "masterEditLock(false)",
                'DRAWER': "0",
                'FOREIGN': "MASTER_ST=STORE; empGuardUi()",
                'BOOT': "BOOT_BUSY=Math.max(0,BOOT_BUSY-1); empGuardUi()",
                'READ': "LOAD_INFLIGHT=null; empGuardUi()",
                'SAVING': "EMP_SAVING=null; masterEditLock(false)",
            }
            def combos():
                for mask in range(64): yield [LOCKS[i] for i in range(6) if mask >> i & 1]
            def run_matrix(t, label, widths_fn, reload_fn):
                bad = 0; n = 0
                for w in widths_fn:
                    reload_fn(w)
                    for cs in combos():
                        for order in ('正放', '倒放'):
                            n += 1
                            if 'DRAWER' in cs: t.evaluate('empOpen(1)')
                            for c in cs: t.evaluate(APPLY[c])
                            v = inv(t); why = inv_pass(v)
                            rel = cs if order == '正放' else cs[::-1]
                            for c in rel: t.evaluate(RELEASE[c])
                            t.evaluate("empGuardUi(); empModalSync(); loadBarRender(); 0")
                            if 'DRAWER' in cs: t.evaluate("EMP_OPEN=-1; EMP_SNAP=null; EMP_NOTE=null; empSync(); empModalSync(); 0")
                            v2 = inv(t)
                            after = []
                            if v2['inert']: after.append('放開後還有 inert %s' % v2['inert'])
                            if v2['lkn'] or v2['mlk'] or v2['esv'] or v2['foreign']: after.append('放開後旗標沒歸零')
                            if not v2['hdrOk']: after.append('放開後頁頂不能點')
                            if why or after:
                                bad += 1
                                if bad <= 6: print('   ✗ %s 寬%s %s %s → %s %s' % (label, w, '+'.join(cs) or '(無)', order, why, after), flush=True)
                ok('M %s：%d 種組合×放開順序全部符合不變式（頁頂可點、需要時有重試、放開後乾淨）' % (label, n), bad == 0, '%d 組不符' % bad)
            def reload_standalone(w):
                start(w, open_idx=None)
            run_matrix(pg, 'M 獨立網址 %s' % bname, (390, 900, 1360), reload_standalone)

            # 嵌入（有進度條，抽屜切換點 1000）
            def reload_embed(w):
                global p2, fr2
                try: p2.close()
                except Exception: pass
                reset(); p2 = b.new_page(viewport={'width': w, 'height': 900}); p2.on('dialog', lambda d: d.accept())
                p2.route('**/__host.html*', lambda route: route.fulfill(status=200, content_type='text/html', body=HOST)); p2.route('**/__api', router)
                p2.goto(BASE + '/__host.html?p=emp', wait_until='networkidle'); p2.wait_for_timeout(1500)
                fr2 = [f for f in p2.frames if f != p2.main_frame][0]
                globals()['EMB'] = fr2
            class FrProxy:
                def evaluate(self, *a, **k): return EMB.evaluate(*a, **k)
            for w in (390, 900):
                reload_embed(w)
                has_steps = EMB.evaluate("!document.getElementById('stepBar').hidden")
                ok('M 嵌入 寬%d：進度條有畫出來（不變式才驗得到進度條）' % w, has_steps)
                run_matrix(FrProxy(), 'M 嵌入有進度條 %s 寬%d' % (bname, w), (w,), lambda ww: None)
            try: p2.close()
            except Exception: pass
            b.close()
finally:
    srv.shutdown()
print('結果：%d 過、%d 失敗' % (sum(1 for _, c in results if c), sum(1 for _, c in results if not c)))
sys.exit(1 if any(not c for _, c in results) else 0)
