# 薪資快速通道 C1-4：「先算期間按不動」窮舉測試（2026-12-17，feat/payfast-page）
# 先算的數字是 mini 預估、Google 還沒確認：這段期間全頁每個按鈕、欄位、下拉、連結、Enter、快捷鍵都不能寫入、匯出、列印、鎖定，
# 也不能讓畫面上的數字、狀態、儲存空間變動（只有切門市、切月份是設計內的「切走＝還原」）。
# 做法：載入 payfast-page-e2e.py 的假管理系統與假資料（真的 payroll.html 嵌在假管理系統裡、攔 /__api、虛構姓名），
#   進入先算中（重算送出＋先算結果到達、Google 那趟壓著不回），然後對每個元素依序：真滑鼠點、JS 點、填值／選項、聚焦後 Enter／空白鍵；
#   每個元素做完比對：沒有新的非讀取請求、沒有下載／列印、數字與狀態不變、先算狀態還在、儲存空間沒有先算的數字。
#   再來：整頁 Tab 走一遍每格都按 Enter、全域快捷鍵（含 Cmd/Ctrl+P）、列印樣式（Chromium 用真正的 page.pdf 列印路徑）、
#   6 個匯出函式＋printSlip 逐一呼叫（先算中全擋；Google 確認後全放行）。
# 每一步都有逾時（EX_STEP_MS，預設 3000）；整支有總時限（EX_TOTAL_S）；卡住的元素記下來繼續；整個頁面無回應則印出卡在哪個元素後收掉自己。
# 用法（repo 根目錄；跑完自己關靜態伺服器，只綁 127.0.0.1 隨機埠；外部網址一律擋掉）：
#   /usr/bin/python3 tests/ui/payfast-page-exhaust.py
# 環境變數：
#   E2E_ROOT       含 payroll.html 的資料夾（預設 repo 根目錄；放 main 的 payroll.html 就是對照組）
#   E2E_BROWSERS   chromium,webkit（預設兩個）　EX_WIDTH 視窗寬（預設 1280）
#   EX_PHASES      preview（先算中，預設）、inflight（按了重算、先算還沒到＝跟 main 同狀態的對照）；逗號分隔。main 沒有先算，只能跑 inflight
#   EX_STEP_MS     每一步逾時（預設 3000）　EX_TOTAL_S 每個瀏覽器總時限秒數（預設 1500）
#   EX_MASH_N／EX_SEED／EX_MASH_EXIT  亂按的步數（預設 600）、種子（預設 1217）、是否也按門市／月份控制項
#   EX_OUT         把統計與例外清單寫成 JSON（拿 main 與本分支各跑一次比對）
#   EX_MAIN_JSON   main 對照組的 EX_OUT 檔：本分支出現 main 沒有的頁面例外就算失敗
#   EX_PDF_DIR     列印測試的 PDF／PNG 輸出資料夾（預設暫存）
import importlib.util, os, sys, json, re, time, threading, tempfile, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('payfast_e2e', os.path.join(HERE, 'payfast-page-e2e.py'))
E = importlib.util.module_from_spec(_spec); sys.modules['payfast_e2e'] = E; _spec.loader.exec_module(E)
from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

STEP_MS = int(os.environ.get('EX_STEP_MS') or 3000)
TOTAL_S = int(os.environ.get('EX_TOTAL_S') or 1500)
WIDTH = int(os.environ.get('EX_WIDTH') or 1280)
PHASES = [p for p in (os.environ.get('EX_PHASES') or 'preview').split(',') if p]
OUT = os.environ.get('EX_OUT')
MAIN_JSON = os.environ.get('EX_MAIN_JSON')
PDF_DIR = os.environ.get('EX_PDF_DIR') or tempfile.mkdtemp(prefix='payfast-exhaust-')
BLOCK_MSG = E.BLOCK_MSG
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra)[:400] if extra != '' and not cond else ''), flush=True)
def info(msg): print('· ' + msg, flush=True)

# ───────── 看門狗：整支總時限＋單步卡死（頁面無回應）時印出卡在哪個元素 ─────────
CUR = {'step': '', 't': time.time(), 'deadline': 0, 'dump': None}
def _watch():
    while True:
        time.sleep(1)
        now = time.time()
        if CUR['deadline'] and now > CUR['deadline']:
            print('\n✗ 超過總時限，卡在：%s' % CUR['step'], flush=True); _bail(3)
        if CUR['step'] and now - CUR['t'] > STEP_MS / 1000 * 8:   # 單步超過逾時的 8 倍（Playwright 自己的逾時都沒生效）＝頁面本身無回應（同步無窮迴圈之類）
            print('\n✗ 頁面無回應（單步 %.0f 秒沒回來），卡在：%s' % (now - CUR['t'], CUR['step']), flush=True); _bail(4)
def _bail(code):
    try:
        if CUR['dump']: CUR['dump']()
    finally: os._exit(code)
threading.Thread(target=_watch, daemon=True).start()
def at(step): CUR['step'] = step; CUR['t'] = time.time()

# ───────── 頁面內的工具（每次載入頁面後注入）─────────
SW_JS = r"""(()=>{
 const Q='button,input,select,textarea,a,[onclick],[role=button],[tabindex],summary,label[for],[contenteditable=""],[contenteditable=true]';
 const S=window.__sw={Q,
  all(){ const a=[...document.querySelectorAll(Q)]; const set=new Set(a);
    document.querySelectorAll('body *').forEach(e=>{ if(set.has(e)||e.closest(Q)&&e.closest(Q)!==e&&set.has(e.closest(Q))) return; let c=''; try{ c=getComputedStyle(e).cursor; }catch(x){} if(c==='pointer'&&!e.closest('button,a,[onclick],select,label')) { a.push(e); set.add(e); } });
    return a; },
  base(e){ const p=e.closest('.panel,[role=dialog],#snapOv,#loadBar,#pvBar,#nav,.topbar'); return [e.tagName,e.id,e.type||'',e.getAttribute('onclick')||'',e.getAttribute('name')||'',e.getAttribute('href')||'',p?(p.id||p.className.toString().slice(0,16)):''].join('|'); },
  list(){ const cnt={}; return this.all().map(e=>{ const b=this.base(e); cnt[b]=(cnt[b]||0)+1; const pn=e.closest('.panel');
    return {key:b,occ:cnt[b]-1,tag:e.tagName,type:e.type||'',id:e.id,oc:(e.getAttribute('onclick')||'').slice(0,40),href:e.getAttribute('href')||'',
      label:((e.textContent||e.value||e.placeholder||e.getAttribute('aria-label')||'')+'').replace(/\s+/g,' ').trim().slice(0,24),
      dis:!!e.disabled, inert:!!(e.closest('[inert]')), panel:pn?pn.id:''}; }); },
  find(k,o){ let n=0; for(const e of this.all()){ if(this.base(e)===k){ if(n===o) return e; n++; } } return null; }};
 return true; })()"""
STATE_JS = r"""()=>{
 const g=id=>document.getElementById(id);
 return {pv:typeof PV!=='undefined'&&!!PV, res:(typeof RESULTS!=='undefined')?JSON.stringify(RESULTS):'', status:(typeof STATUS!=='undefined')?STATUS:'',
  total:(g('runStats')||{}).textContent||'', bar:(g('pvBar')||{}).textContent||'', cls:document.documentElement.classList.contains('pay-preview'),
  calcDis:!!(g('calcBtn')||{}).disabled, lockDis:!!(g('lockBtn')||{}).disabled, pc:window.__pc||0,
  ls:JSON.stringify(Object.keys(localStorage).sort().map(k=>[k,localStorage.getItem(k)])), ss:JSON.stringify(Object.keys(sessionStorage).sort().map(k=>[k,sessionStorage.getItem(k)])),
  store:(typeof STORE!=='undefined')?STORE:'', ym:(typeof ym==='function')?ym():'', url:location.href,
  toast:(g('msg')||{}).textContent||''}; }"""

FONT_RE = re.compile(r'^https://fonts\.(googleapis|gstatic)\.com/')   # 頁面載入時本來就會要網路字型（被擋掉不影響）；其他外部網址才算連外
new_ext = lambda c, n0: [u for u in c.ext[n0:] if not FONT_RE.match(u)]
EXIT_OK = lambda ent: ent['id'] in ('storeSel', 'ym') or 'stepMonth' in ent['oc'] or 'switchStore' in ent['oc']   # 設計內：切門市、切月份＝先算的數字還原
PREV_NUMS = sorted({str(r['net']) for r in E.PREV_DIFF} | {str(r['gross']) for r in E.PREV_DIFF} | {'33777', '27999'})   # 先算的數字（跟 OLD／GOOG 不重複的那幾個）

FAKE_RESP = {
    'payroll_attendance_export': {'ok': True, 'store': 'A', 'store_name': '示範一店', 'ym': '2026-11', 'generated_at': '2026-12-17T08:00:00',
        'employees': [{'emp_id': 'A01', 'name': '王小明', 'active': True, 'totals': {'approved_hours': 8, 'leave_hours': 0, 'work_days': 1},
                       'days': [{'date': '2026-11-02', 'weekday': '一', 'segments': [], 'approved_hours': 8}]}]},
    'payroll_audit_get': {'ok': True, 'total': 1, 'items': [{'ts': '2026-11-02T08:00:00', 'ym': '2026-11', 'store': 'A', 'action': 'payroll_calc', 'operator': '示範人員', 'detail': '假資料'}]},
}
POSTLOG_JS = "(()=>{window.__postLog=[];if(typeof post==='function'&&!post.__w){const _p=post;const w=function(a){window.__postLog.push(a);return _p.apply(this,arguments)};w.__w=1;post=w;}})()"   # 記下頁面呼叫 post 的動作：寫入、匯出在「送出之前」就該被各按鈕自己擋掉（第一層），不是靠 post 最低一層才擋
# 會寫入、匯出、列印、鎖定的入口（取自 e2e 的 WRITE_CLICKS）：先算中被擋時一定要講先算的原因，不能只說「存取中…／讀取中…」（那是別的原因擋的，先算狀態沒被認）
WRITE_OC = tuple(m.group(1) + '(' for m in (re.match(r'\[onclick\^="(\w+)\("\]', sel) for _, sel, _ in E.WRITE_CLICKS) if m)
WRITE_IDS = tuple(sel[1:] for _, sel, _ in E.WRITE_CLICKS if sel.startswith('#'))
SECOND_LAYER_ONLY = {'loadStaffSync(true)': {'payroll_master_set'}}   # 已知：「重新比對」會觸發同仁名單自動同步（autoSyncMaster）呼叫 post('payroll_master_set')，先算中由 post 最低一層擋掉、請求沒出去（本測試也確認）；沒有自己的第一層。不是外洩，但記在回報
POST_LOAD_OK = {'payroll_attendance_export', 'payroll_audit_get'}   # 出勤紀錄表、操作紀錄的載入本來就直接呼叫 post（先算中由最低一層擋、頁面顯示原因），不是按鈕的第一層
XLSX_STUB = "window.XLSX={utils:{book_new:()=>({}),aoa_to_sheet:()=>({}),book_append_sheet:()=>{}},writeFile:(wb,name)=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['x']));a.download=name;a.click();}}"   # 不連 CDN：先放一個假的 XLSX（頁面看到 window.XLSX 就不載入外部函式庫）

class XCtx(E.Ctx):
    """同 e2e 的 Ctx，外部網址一律擋掉（不連網路）、彈出視窗關掉、記下所有頁面例外與對外嘗試"""
    def __init__(self, pw, browser, width, on=True):
        super().__init__(pw, browser, width, on)
        self.ext = []; self.popup_urls = []; self.navs = []
        self.pg.unroute('**/*')
        inner = E.make_router(self.state)
        def router(route):
            u = route.request.url
            if not (u.startswith('http://127.0.0.1') or u.startswith('data:') or u.startswith('blob:') or u.startswith('about:')):
                self.ext.append(u[:80]); route.abort(); return
            if route.request.method == 'POST' and u.endswith('/__api'):
                try: act = json.loads(route.request.post_data or '{}').get('action')
                except Exception: act = None
                if act in FAKE_RESP:   # 匯出類的假資料（虛構姓名）：讓 Google 確認後的匯出函式能一路跑到下載／列印，才看得出「真的放行」
                    route.fulfill(status=200, content_type='application/json', body=json.dumps(FAKE_RESP[act])); return
            inner(route)
        self.pg.route('**/*', router)
        self.pg.set_default_timeout(STEP_MS); self.pg.set_default_navigation_timeout(STEP_MS * 3)
        def on_page(p): self.popup_urls.append(p.url[:80]); p.close()
        self.cx.on('page', on_page)
        self.pg.on('framenavigated', lambda f: self.navs.append(f.url[:80]))
    def open(self, *a, **k):   # 開頁（載入、開機讀取）給長一點的逾時；之後每一步回到 EX_STEP_MS
        self.pg.set_default_timeout(max(STEP_MS, 15000))
        try: super().open(*a, **k)
        finally: self.pg.set_default_timeout(STEP_MS)
    def prep(self):
        self.fr.evaluate(SW_JS); self.fr.evaluate(XLSX_STUB); self.fr.evaluate(POSTLOG_JS)
    def st(self): return self.fr.evaluate(STATE_JS)
    def acts(self): return self.pg.evaluate("PLAT.calls.map(x=>x.action)")
    def blocked(self): return self.pg.evaluate("PLAT.blocked.slice()")
    def drops(self): return len([m for m in self.msgs() if m['t'] == 'drop'])

def arm(c, phase):
    """按重新計算 → 先算送出（preview）或不送（inflight）；Google 那趟壓著不回"""
    c.open(); c.prep()
    c.press_calc()
    if not c.wait_held(1): raise RuntimeError('重新計算沒送出')
    if phase == 'preview':
        if not c.preview(E.PREV_DIFF) or not c.in_preview(): raise RuntimeError('進不了先算中')
    c.pg.wait_for_timeout(150)

# ───────── 一個元素：真滑鼠、JS 點、填值／選項、聚焦 Enter／空白 ─────────
VALS = {'number': '12345', 'text': '測試字串', 'month': '2026-10', 'date': '2026-10-05', 'time': '08:30', 'search': 'x', 'tel': '0912', 'email': 'a@b.c', 'url': 'http://127.0.0.1/', 'password': 'p', 'textarea': '備註'}
def exercise(c, ent, h, stats, diag):
    """回傳這個元素實際做過的動作清單；每個動作各自逾時，卡住記下來繼續"""
    done = []
    def step(name, fn):
        at('%s | %s | %s' % (ent['key'][:70], ent['label'], name)); t0 = time.time()
        try:
            fn(); done.append(name)
        except PWTimeout as e:
            stats['stuck'].append({'key': ent['key'], 'label': ent['label'], 'op': name, 'why': str(e).split('\n')[0][:120], 'alive': _alive(c)})
        except Exception as e:
            m = str(e).split('\n')[0][:120]
            if 'closed' in m.lower() or 'crash' in m.lower(): raise
            stats['harness'].append({'key': ent['key'], 'label': ent['label'], 'op': name, 'why': m})
        stats['ms'] = stats.get('ms', 0) + (time.time() - t0)
    try: h.evaluate("e=>e.scrollIntoView({block:'center',inline:'center'})")
    except Exception: pass
    vis = h.evaluate("e=>!!(e.offsetParent||e.getClientRects().length)&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('[inert]')")
    reach = h.evaluate("e=>{const r=e.getBoundingClientRect();if(!r.width||!r.height)return null;const t=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!t&&(t===e||e.contains(t)||t.contains(e))}") if vis else None
    tag, typ = ent['tag'], ent['type']
    # 1 真滑鼠點（使用者真正做得到的路徑：滑鼠落在哪裡、那裡的元素收不收得到）
    if vis:
        box = h.bounding_box()
        if box and box['width'] > 0 and box['height'] > 0:
            if typ == 'file': pass
            else: step('滑鼠點', lambda: c.pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)); stats['mouse'] += 1
        # 診斷（上一位測試卡住的原因）：Playwright 的 locator.click 在「重算還在途中」（Google 還沒回）時會卡在「scrolling into view」直到逾時——main（沒有先算先顯示）一模一樣，頁面本身沒卡（evaluate、滑鼠、鍵盤都正常）。每個階段只試前 3 個，記下耗時與原因，跟 main 對照
        if diag['n'] < 3 and typ != 'file' and not ent['dis']:
            diag['n'] += 1; t0 = time.time()
            try: h.click(timeout=1500); diag['rows'].append({'key': ent['key'], 'result': 'clicked', 's': round(time.time() - t0, 2)})
            except PWTimeout as e: diag['rows'].append({'key': ent['key'], 'result': 'timeout', 's': round(time.time() - t0, 2), 'why': str(e).strip().split('\n')[-1].strip()[:100]})
            except Exception as e: diag['rows'].append({'key': ent['key'], 'result': 'err', 'why': str(e)[:100]})
    # 2 JS 點／填值／選項（不管看不看得到、點不點得到都送：等於使用者用開發者工具或螢幕閱讀器也一樣擋）
    if ent['dis']:
        # 停用的鈕：真人點不下去。先確認它在先算期間確實是停用；再強制拿掉 disabled 直接送 click（第二層擋）
        step('強制解除停用後點', lambda: h.evaluate("e=>{e.disabled=false;e.click()}")); stats['forced'] += 1
        step('停用復原', lambda: h.evaluate("e=>{e.disabled=true}"))
    elif tag == 'SELECT':
        vals = h.evaluate("e=>[...e.options].map(o=>o.value).slice(0,6)")
        for v in vals: step('選項 ' + str(v)[:10], lambda v=v: h.evaluate("(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))}", v)); stats['js'] += 1
    elif tag == 'INPUT' and typ in ('checkbox', 'radio'):
        step('JS 點', lambda: h.evaluate("e=>e.click()")); stats['js'] += 1
        step('JS 再點', lambda: h.evaluate("e=>e.click()")); stats['js'] += 1
    elif tag == 'INPUT' and typ == 'file':
        step('選檔', lambda: h.set_input_files({'name': 'x.txt', 'mimeType': 'text/plain', 'buffer': b'x'}, timeout=STEP_MS)); stats['js'] += 1
    elif tag in ('INPUT', 'TEXTAREA') and typ not in ('button', 'submit', 'reset', 'image', 'hidden', 'range', 'color'):
        v = VALS.get(typ if tag == 'INPUT' else 'textarea', '1')
        step('填值', lambda: h.evaluate("(e,v)=>{e.focus();e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));e.blur()}", v)); stats['js'] += 1
    else:
        step('JS 點', lambda: h.evaluate("e=>e.click()")); stats['js'] += 1
        if tag == 'A': pass
    # 3 鍵盤：聚焦後 Enter、空白鍵（欄位填字後 Enter）
    foc = False
    def focus():
        nonlocal foc
        foc = h.evaluate("e=>{e.focus();return document.activeElement===e}")
    if vis and not ent['dis']:
        step('聚焦', focus)
        if foc:
            if tag in ('INPUT', 'TEXTAREA') and typ not in ('checkbox', 'radio', 'button', 'submit', 'file'):
                step('打字＋Enter', lambda: (c.pg.keyboard.type('7'), c.pg.keyboard.press('Enter'))); stats['kbd'] += 1
                step('Escape', lambda: c.pg.keyboard.press('Escape')); stats['kbd'] += 1
            else:
                step('Enter', lambda: c.pg.keyboard.press('Enter')); stats['kbd'] += 1
                step('空白鍵', lambda: c.pg.keyboard.press('Space')); stats['kbd'] += 1
        else: stats['nofocus'] += 1
    return done, vis, reach
def _alive(c):
    t0 = time.time()
    try: c.pg.evaluate("1+1"); return round(time.time() - t0, 2)
    except Exception as e: return 'dead:' + str(e)[:40]

# ───────── 整輪（一個瀏覽器、一個階段）─────────
def run_phase(pw, br, phase, has_pv, report):
    bn = br.browser_type.name; tag = '[%s %s] ' % (bn, phase)
    strict = (phase == 'preview' and has_pv)
    stats = {'enum': 0, 'covered': 0, 'mouse': 0, 'js': 0, 'kbd': 0, 'forced': 0, 'nofocus': 0, 'stuck': [], 'harness': [], 'skipped': [], 'exits': [], 'viol': [], 'errors': [], 'blockmsg': 0, 'dialogs': 0, 'writes_seen': [], 'hostblocked': [], 'reads': {}, 'vis': 0, 'unreach': 0}
    diag = {'n': 0, 'rows': []}
    report[bn + '/' + phase] = stats
    c = XCtx(pw, br, WIDTH, True); box = {'c': c}
    arm(c, phase)
    allowed = set(c.fr.evaluate("typeof PV_READS!=='undefined'?PV_READS:[]"))
    c.fr.evaluate("window.__pc=0")
    base_state = c.st()
    if strict: ok(tag + '前提：先算中——畫面是先算的數字、頂部橫條在、重新計算鈕與鎖定鈕停用、列印旗標在', base_state['pv'] and base_state['calcDis'] and base_state['lockDis'] and base_state['cls'] and '先算好的數字' in base_state['bar'] and E.mark(E.PREV_DIFF) in base_state['total'], base_state)
    # 動態逐分頁掃：每個分頁切過去、重新列舉、挑一個還沒做的元素做、做完再重新列舉（做的過程中畫面會重畫、長出新元素——額度視窗、證明檢視、新增一列…），直到這個分頁沒有新的
    tabs = c.fr.evaluate("[...document.querySelectorAll('#nav button')].map(b=>b.dataset.p)")
    processed = set(); seen = {}
    def handle(ent):
        k = (ent['key'], ent['occ'])
        if True:
            processed.add(k)
            c = box['c']
            try:
                at('定位 ' + ent['key'][:70]); c.tab(ent['tab'])
                hh = c.fr.evaluate_handle("([k,o])=>__sw.find(k,o)", [ent['key'], ent['occ']]); h = hh.as_element()
                if h is None:
                    stats['skipped'].append({'key': ent['key'], 'label': ent['label'], 'why': '前面的操作讓畫面重畫、這個元素消失（動態重畫；下一輪重新列舉會再找）'}); return
                pl0 = c.fr.evaluate("window.__postLog.length"); s0 = c.st(); a0 = len(c.acts()); b0 = len(c.blocked()); d0 = len(c.downloads); e0 = len(c.errs); dl0 = len(c.dialogs); dr0 = c.drops(); held0 = len(E.S['held']); x0 = len(c.ext); p0 = len(c.popup_urls)
                done, vis, reach = exercise(c, ent, h, stats, diag)
                c.pg.wait_for_timeout(60)
                at('比對 ' + ent['key'][:70])
                s1 = c.st(); new = c.acts()[a0:]; nb = c.blocked()[b0:]
                stats['covered'] += 1; stats['vis'] += 1 if vis else 0; stats['unreach'] += 1 if reach is False else 0
                for a in new: stats['reads'][a] = stats['reads'].get(a, 0) + 1
                if BLOCK_MSG in s1['toast'] or BLOCK_MSG in str(s0['toast']): pass
                if BLOCK_MSG in s1['toast']: stats['blockmsg'] += 1
                stats['dialogs'] += len(c.dialogs) - dl0
                for m_ in c.dialogs[dl0:]:
                    if m_[:40] not in stats.setdefault('dialog_msgs', []): stats['dialog_msgs'].append(m_[:40])   # 彈窗一律「確定」（最壞情況：使用者按了確定，也不能寫入）
                for er in c.errs[e0:]: stats['errors'].append({'phase': phase, 'key': ent['key'], 'label': ent['label'], 'msg': re.sub(r'\s+@ .*$', '', er, flags=re.S)[:160]})
                nonread = [a for a in new if a not in allowed]
                plall = [a for a in c.fr.evaluate("(n)=>window.__postLog.slice(n)", pl0) if a not in allowed and a not in POST_LOAD_OK] if not ent['key'].endswith('|nav') else []
                plnew = [a for a in plall if a not in SECOND_LAYER_ONLY.get(ent['oc'], ())]
                if len(plall) != len(plnew) and s0['pv']: stats.setdefault('second_layer_only', {})[ent['oc']] = sorted(set(plall) - set(plnew))
                if nonread: stats['writes_seen'].append({'key': ent['key'], 'label': ent['label'], 'actions': nonread})
                if nb: stats['hostblocked'].append({'key': ent['key'], 'label': ent['label'], 'actions': nb})
                if not strict: return
                v = lambda kind, detail: stats['viol'].append({'key': ent['key'], 'label': ent['label'], 'kind': kind, 'detail': str(detail)[:200]})
                exited = (not s1['pv']) and s0['pv']
                if nonread: v('送出了非讀取請求', nonread)
                if (ent['oc'].startswith(WRITE_OC) or ent['id'] in WRITE_IDS) and s0['pv'] and not exited and BLOCK_MSG not in s1['toast']: v('寫入／匯出／列印鈕被擋時沒有講先算的原因', s1['toast'][:30])
                if plnew and s0['pv']: v('按鈕沒有在 post 之前擋（只靠 post 最低一層）', plnew)
                if nb: v('請求到了管理系統才被擋（頁面自己這一層沒擋住）', nb)
                if len(c.downloads) > d0: v('下載了檔案', c.downloads[d0:])
                if s1['pc'] > s0['pc']: v('呼叫了列印', s1['pc'] - s0['pc'])
                if new_ext(c, x0): v('嘗試連外部網址', new_ext(c, x0))
                bad_pop = [u for u in c.popup_urls[p0:] if not re.search(r'/payroll-guide\.html', u)]   # 「在新分頁開啟手冊」開靜態手冊頁是設計內；其他新視窗不行
                if bad_pop: v('開了新視窗', bad_pop)
                if len(E.S['held']) != held0 and not exited: v('壓著的 Google 那趟被動到', (held0, len(E.S['held'])))
                if exited:
                    if not EXIT_OK(ent): v('先算狀態被非設計內的元素結束', ent['label'])
                    else:
                        stats['exits'].append({'key': ent['key'], 'label': ent['label'], 'drop': c.drops() - dr0})
                        if E.mark(E.OLD) not in s1['total'] and s1['store'] == s0['store'] and s1['ym'] == s0['ym']: v('切走後畫面沒有還原成按之前', s1['total'])
                        if s1['cls'] or '先算好的數字' in s1['bar']: v('切走後先算標示還在', s1['bar'])
                        if c.drops() - dr0 != 1: v('切走後沒有恰好送 1 次 drop', c.drops() - dr0)
                else:
                    for f in ('pv', 'res', 'status', 'total', 'bar', 'cls', 'calcDis', 'lockDis', 'store', 'ym'):
                        if s0[f] != s1[f]: v('先算期間狀態變了：' + f, '%s → %s' % (str(s0[f])[:60], str(s1[f])[:60]))
                    if s1['ls'] != s0['ls'] or s1['ss'] != s0['ss']:
                        blob = s1['ls'] + s1['ss']
                        hit = [n for n in PREV_NUMS if n in blob]
                        if hit: v('先算的數字進了儲存空間', hit)
                        else: stats.setdefault('storage_changed', []).append(ent['label'])
                if exited:   # 重來：換一個全新頁面再進先算中，後面的元素才有先算期間可驗
                    box['c'].close(); box['c'] = XCtx(pw, br, WIDTH, True); arm(box['c'], phase); box['c'].fr.evaluate("window.__pc=0")
            except Exception as ex:
                m = str(ex).split('\n')[0][:140]
                stats['harness'].append({'key': ent['key'], 'label': ent['label'], 'op': '外層', 'why': m})
                if 'closed' in m.lower() or 'crash' in m.lower(): raise
    CUR['deadline'] = time.time() + TOTAL_S
    def dump(): report['_partial'] = True; _write(report)
    CUR['dump'] = dump
    def sweep_tab(t, want, cap=500):
        n = 0
        while n < cap:
            if t: box['c'].tab(t)
            lst = box['c'].fr.evaluate("__sw.list()")
            pend = None
            for e in lst:
                k = (e['key'], e['occ'])
                if k in processed or not want(e): continue
                seen[k] = e; pend = e; break
            if pend is None: break
            e = pend; e['tab'] = t or 'run'
            if e['inert'] and not e['dis']:
                processed.add((e['key'], e['occ'])); stats['skipped'].append({'key': e['key'], 'label': e['label'], 'why': 'inert（容器被鎖，真人點不到）'}); n += 1; continue
            handle(e); n += 1
        if n >= cap: stats['harness'].append({'key': t, 'label': '', 'op': '分頁上限', 'why': '單一分頁做到 %d 個還沒完（可能每按一個又長出新的）' % cap})
    pn = lambda t: (lambda e: e['panel'] == 'p-' + t)
    glob = lambda e: e['panel'] == '' and not EXIT_OK(e)
    for t in tabs:
        info('%s分頁 %s' % (tag, t)); sweep_tab(t, pn(t))
    sweep_tab('run', glob)                       # 分頁外的（頂端列、側欄、跳出的視窗）
    for t in tabs: sweep_tab(t, pn(t))           # 第二輪：前面的操作長出來的新元素
    sweep_tab('run', glob)
    stats['enum'] = len(processed)
    box['exit_pass'] = True
    sweep_tab('run', lambda e: EXIT_OK(e))       # 設計內會結束先算狀態的（切門市、切月份）放最後
    stats['enum'] = len(processed)
    c = box['c']
    gone = []
    stats['unprocessed'] = []
    # 結果
    info('%s涵蓋 %d/%d 個元素（真滑鼠 %d 次、JS 點／填值／選項 %d 次、鍵盤 %d 次、強制解除停用後點 %d 次）；看得到 %d 個、其中滑鼠點不到 %d 個' % (tag, stats['covered'], stats['enum'], stats['mouse'], stats['js'], stats['kbd'], stats['forced'], stats['vis'], stats['unreach']))
    info('%s略過 %d：%s' % (tag, len(stats['skipped']), '; '.join('%s（%s）' % (s['label'] or s['key'][:30], s['why'][:18]) for s in stats['skipped'][:8])))
    info('%s逾時卡住 %d 個、測試端出錯 %d 個、設計內切走 %d 個、被擋時有講原因 %d 個、彈窗 %d 個（一律按確定：%s）、頁面例外 %d 筆' % (tag, len(stats['stuck']), len(stats['harness']), len(stats['exits']), stats['blockmsg'], stats['dialogs'], ' / '.join(stats.get('dialog_msgs', [])) or '無', len(stats['errors'])))
    if diag['rows']: info('%s診斷（Playwright 的 click 等「元素可點」）：%s' % (tag, json.dumps(diag['rows'], ensure_ascii=False)[:500]))
    stats['diag'] = diag['rows']
    if strict:
        ok(tag + '每個元素都做完、沒有卡住（逾時 %d）' % len(stats['stuck']), not stats['stuck'], stats['stuck'][:3])
        ok(tag + '沒有任何元素被漏掉（列舉 %d、涵蓋 %d、略過 %d）' % (stats['enum'], stats['covered'], len(stats['skipped'])), stats['covered'] + len(stats['skipped']) >= stats['enum'] - len(gone) and not stats['unprocessed'], stats['unprocessed'][:5])
        ok(tag + '先算期間每個元素都沒有送出非讀取請求（讀取只有：%s）' % ','.join(sorted(stats['reads'])), not stats['writes_seen'], stats['writes_seen'][:3])
        ok(tag + '頁面自己這一層就擋掉（沒有任何請求到了管理系統才被擋）', not stats['hostblocked'], stats['hostblocked'][:3])
        ok(tag + '先算期間狀態不變／沒下載／沒列印／沒連外／儲存空間沒有先算的數字（違規 %d）' % len(stats['viol']), not stats['viol'], stats['viol'][:4])
        ok(tag + '設計內切走（切門市、切月份）還原畫面、各送 1 次 drop（%d 個）' % len(stats['exits']), len(stats['exits']) >= 1)
    return c

# ───────── 亂按：固定種子的隨機操作（上一位驗收員亂按時看到「MASTER 未定義」「run.p 為 null」例外，要跟 main 同樣的亂按對照）─────────
MASH_N = int(os.environ.get('EX_MASH_N') or 600)   # 亂按步數；EX_SEED 換種子；EX_MASH_EXIT=1 讓亂按也按門市、月份控制項
MASH_EXIT = bool(os.environ.get('EX_MASH_EXIT'))
def mash(c, phase, has_pv, report, tag):
    import random
    rnd = random.Random(int(os.environ.get('EX_SEED') or 1217))
    st = report[c.b.browser_type.name + '/' + phase]; strict = (phase == 'preview' and has_pv)
    tabs = c.fr.evaluate("[...document.querySelectorAll('#nav button')].map(b=>b.dataset.p)")
    pv_reads = set(c.fr.evaluate("typeof PV_READS!=='undefined'?PV_READS:[]"))
    n_ok = 0; ended = None; ops = {}; exits = 0; bad = []; errs = []
    def base():   # 一段（從進入先算中到切走或結束）的起點
        return {'s': c.st(), 'a': len(c.acts()), 'd': len(c.downloads), 'e': len(c.errs), 'x': len(c.ext)}
    b0 = base()
    def close_seg(final, upto=None):   # 一段結束：比對這一段有沒有送非讀取請求、下載、列印、改數字（upto＝切走那一步之前；切走那一步之後的請求是先算結束後的正常讀取，不算）
        s1 = c.st(); nonread = [a for a in c.acts()[b0['a']:upto] if a not in pv_reads]
        errs.extend(re.sub(r'\s+@ .*$', '', x, flags=re.S)[:160] for x in c.errs[b0['e']:])
        if nonread: bad.append(('非讀取請求', nonread))
        if len(c.downloads) > b0['d']: bad.append(('下載', c.downloads[b0['d']:]))
        if s1['pc'] > b0['s']['pc']: bad.append(('列印', s1['pc']))
        if new_ext(c, b0['x']): bad.append(('連外', new_ext(c, b0['x'])))
        if final and (not s1['pv'] or s1['res'] != b0['s']['res'] or s1['total'] != b0['s']['total']): bad.append(('先算狀態或數字變了', (s1['pv'], s1['total'][:40])))
    KEYS = ['Enter', 'Space', 'Escape', 'Tab', 'Shift+Tab', 'Delete', 'Control+p', 'Meta+p', 'Control+s', 'Control+Enter']
    for i in range(MASH_N):
        at('亂按第 %d 步' % i); a_prev = len(c.acts())
        try:
            if rnd.random() < 0.12: c.tab(rnd.choice(tabs)); a_prev = len(c.acts())
            lst = [e for e in c.fr.evaluate("__sw.list()") if (MASH_EXIT or not EXIT_OK(e)) and e['type'] != 'file']
            if not lst: continue
            e = rnd.choice(lst); op = rnd.choice(['click', 'js', 'js', 'fill', 'enter', 'space', 'key', 'mouse'])
            h = c.fr.evaluate_handle("([k,o])=>__sw.find(k,o)", [e['key'], e['occ']]).as_element()
            if h is None: continue
            ops[op] = ops.get(op, 0) + 1
            if op == 'key': c.pg.keyboard.press(rnd.choice(KEYS))
            elif op == 'js': h.evaluate("el=>el.click()")
            elif op == 'fill' and e['tag'] in ('INPUT', 'TEXTAREA', 'SELECT') and e['type'] not in ('checkbox', 'radio', 'button', 'submit'):
                h.evaluate("(el,v)=>{ if(el.tagName==='SELECT'){ const o=el.options; if(o.length) el.value=o[%d %% o.length].value; } else el.value=v; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); }" % rnd.randrange(8), str(rnd.randrange(100000)))
            elif op in ('enter', 'space'):
                h.evaluate("el=>{ try{ el.focus(); }catch(x){} }"); c.pg.keyboard.press('Enter' if op == 'enter' else 'Space')
            else:
                h.evaluate("el=>el.scrollIntoView({block:'center'})"); b = h.bounding_box()
                if b and b['width'] > 0: c.pg.mouse.click(b['x'] + b['width'] / 2, b['y'] + b['height'] / 2)
            n_ok += 1
            if strict:
                cur = c.st()
                if not cur['pv']:
                    if cur['store'] != b0['s']['store'] or cur['ym'] != b0['s']['ym']:   # 亂按的 Tab／Enter 剛好落在門市、月份的控制項上：設計內切走，重新進先算中接著按
                        exits += 1; close_seg(False, a_prev); c.close(); c = XCtx(E.pw_, c.b, WIDTH, True); arm(c, 'preview'); b0 = base()
                    else: ended = (i, e['key'], op); break
        except PWTimeout: st['stuck'].append({'key': 'mash#%d' % i, 'label': '', 'op': 'mash', 'why': 'timeout', 'alive': _alive(c)})
        except Exception as ex:
            m = str(ex).split('\n')[0][:100]
            if 'closed' in m.lower() or 'crash' in m.lower(): raise
    c.pg.wait_for_timeout(200)
    close_seg(strict)
    st['mash_errors'] = [{'phase': phase, 'key': 'mash', 'label': '亂按', 'msg': m} for m in errs]
    st['errors'] = st['errors'] + st['mash_errors']
    info('%s亂按 %d 步（%s）：頁面例外 %d 筆%s%s' % (tag, n_ok, '、'.join('%s %d' % kv for kv in sorted(ops.items())), len(errs), '；亂按途中落在門市／月份控制項而設計內切走 %d 次（已重新進先算中）' % exits if exits else '', '：' + ' / '.join(sorted(set(errs))[:4]) if errs else ''))
    if strict:
        ok(tag + '亂按 %d 步（固定種子，滑鼠／JS 點／填值／Enter／空白／快捷鍵混著來）：沒有非讀取請求、沒下載、沒列印、沒連外、先算狀態與數字不變、除設計內切走外沒結束先算（切走 %d 次）' % (n_ok, exits), not bad and not ended, (bad, ended))
    return c

def after_sweep(c, br, tag, has_pv):
    """整頁 Tab 走一遍每格按 Enter、全域快捷鍵、Cmd/Ctrl+P、列印樣式、匯出函式；需要先算中的頁面"""
    bn = br.browser_type.name
    c.fr.evaluate("window.__pc=0")
    # ① Tab 走一遍（鍵盤使用者的路徑）：每個分頁從頭 Tab 到焦點繞回來；焦點到的按鈕／連結按 Enter、勾選框按空白鍵；設計內會切走的（門市、月份）只經過不按
    a0 = len(c.acts()); d0 = len(c.downloads); s0 = c.st(); steps = 0; uniq = set(); lost = []; pv_reads = set(c.fr.evaluate("PV_READS"))
    FOC = "(()=>{const e=document.activeElement;if(!e||e===document.body)return '';return [e.tagName,e.id,e.type||'',e.getAttribute('onclick')||'',((e.textContent||e.value||'')+'').trim().slice(0,10)].join('|')})()"
    for t in ['run', 'att', 'bonus', 'cfg', 'emp', 'slip', 'export', 'attexp', 'oplog', 'punch', 'dash', 'group', 'guide']:
        c.tab(t); c.fr.evaluate("document.activeElement&&document.activeElement.blur()"); first = None
        for i in range(160):
            at('Tab 走 %s 第 %d 格' % (t, i)); c.pg.keyboard.press('Tab'); steps += 1
            f = c.fr.evaluate(FOC)
            if not f or f == first: break
            first = first or f; uniq.add(t + '/' + f)
            tg, fid, typ, oc, _ = (f.split('|', 4) + ['', '', '', '', ''])[:5]
            if fid in ('storeSel', 'ym') or 'stepMonth' in oc: continue
            if tg in ('BUTTON', 'A', 'SUMMARY') or (tg == 'INPUT' and typ in ('button', 'submit')): c.pg.keyboard.press('Enter'); steps += 1
            elif tg == 'INPUT' and typ in ('checkbox', 'radio'): c.pg.keyboard.press('Space'); steps += 1
            if has_pv and not c.st()['pv']: lost.append((t, f)); break
    s1 = c.st(); nonread = [a for a in c.acts()[a0:] if a not in pv_reads]
    ok(tag + 'Tab 走遍各分頁、焦點到的按鈕按 Enter、勾選框按空白（%d 次按鍵、%d 個不同的焦點）：沒有非讀取請求、沒下載、先算狀態與數字不變' % (steps, len(uniq)), (not has_pv) or (not nonread and len(c.downloads) == d0 and s1['pv'] and s1['res'] == s0['res'] and s1['status'] == s0['status'] and s1['total'] == s0['total'] and not lost), (nonread, lost, c.downloads[d0:]))
    # ② 全域快捷鍵（焦點在頁面空白處）
    if not c.st()['pv'] and has_pv:   # 保險：Tab 走的途中不該結束先算；真的結束就重來
        c.close(); c = XCtx(E.pw_, br, WIDTH, True); arm(c, 'preview'); c.fr.evaluate("window.__pc=0")
    c.tab('run'); c.fr.evaluate("document.activeElement&&document.activeElement.blur()")
    keys = ['Enter', 'Space', 'Escape', 'Delete', 'Backspace', 'Tab', 'Shift+Tab', 'ArrowDown', 'ArrowUp', 'Control+s', 'Meta+s', 'Control+Enter', 'Meta+Enter', 'Control+z', 'Meta+z', 'Control+p', 'Meta+p', 'Control+Shift+p', 'Control+e', 'Meta+e', 'Control+r_skip', 'F1', 'F2', 'F4', 'F6', 'F8', 'F9', 'F10', 'F12', 'Control+d', 'Meta+d', 'Control+k', 'Alt+Enter', 'Control+Shift+s']
    a1 = len(c.acts()); d1 = len(c.downloads); s2 = c.st(); pc_before = s2['pc']; keyset = []
    skipped_keys = []
    for k in keys:
        if k.endswith('_skip'): continue
        if k == 'Backspace' and bn == 'webkit': skipped_keys.append('Backspace（Playwright 的 WebKit 把它當「上一頁」，整頁離開；離開頁面與上一頁還原見 e2e S10）'); continue
        at('快捷鍵 ' + k)
        try: c.pg.keyboard.press(k); keyset.append(k)
        except Exception as e: ok(tag + '快捷鍵 %s 按得下去' % k, False, str(e)[:100])
        c.pg.wait_for_timeout(40)
    s3 = c.st(); nr = [a for a in c.acts()[a1:] if a not in set(c.fr.evaluate("PV_READS"))]
    ok(tag + '全域快捷鍵（%d 組含 Cmd/Ctrl+P、Cmd/Ctrl+S、Ctrl+Enter%s）：沒有非讀取請求、沒下載、沒呼叫列印、數字與狀態不變' % (len(keyset), '；略過 ' + '、'.join(skipped_keys) if skipped_keys else ''), not nr and len(c.downloads) == d1 and s3['pc'] == pc_before and s3['res'] == s2['res'] and s3['pv'] == s2['pv'] and s3['total'] == s2['total'], (nr, c.downloads[d1:], s3['pc']))
    ok(tag + '快捷鍵之後還是先算中（Cmd/Ctrl+P 沒有讓畫面離開先算狀態）', s3['pv'] or not has_pv, s3['bar'])
    # ③ 列印樣式（Cmd/Ctrl+P 在真瀏覽器會用的版面）
    out = {}
    c.pg.emulate_media(media='print'); c.pg.wait_for_timeout(120)
    disp = c.fr.evaluate("({d:getComputedStyle(document.body).display, h:document.body.getBoundingClientRect().height})")
    c.pg.emulate_media(media='null')
    ok(tag + '列印樣式（先算中）：整頁不印（body display:none、高 0）', (disp['d'] == 'none' and disp['h'] == 0) or not has_pv, disp)
    pdf_blank = None
    if bn == 'chromium':
        try:
            at('page.pdf（先算中）'); pb = c.pg.pdf(width='210mm', height='297mm', print_background=True)
            pdf_blank = _pdf_blank(pb, os.path.join(PDF_DIR, 'preview'))
            ok(tag + '真正的 Chromium 列印輸出（page.pdf，先算中）：整頁空白（%s）' % pdf_blank['desc'], pdf_blank['blank'] or not has_pv, pdf_blank)
        except Exception as e: ok(tag + 'page.pdf 可用', False, str(e)[:200])
    return c, pdf_blank

def _pdf_blank(pdf_bytes, stem):
    os.makedirs(os.path.dirname(stem), exist_ok=True)
    p = stem + '.pdf'; open(p, 'wb').write(pdf_bytes)
    png = stem + '.png'
    subprocess.run(['/usr/bin/sips', '-s', 'format', 'png', p, '--out', png], capture_output=True, timeout=30)
    from PIL import Image
    import numpy as np
    img = Image.open(png).convert('RGBA'); bg = Image.new('RGBA', img.size, (255, 255, 255, 255)); bg.alpha_composite(img)   # sips 轉出來的背景是透明，先墊白底
    im = np.array(bg.convert('L'))
    dark = int((im < 200).sum())
    pages = len(re.findall(rb'/Type\s*/Page[^s]', pdf_bytes))
    return {'blank': dark < 20, 'dark_pixels': dark, 'pages': pages, 'desc': '第 1 頁深色像素 %d、%d 頁' % (dark, pages)}

EXPORTS = [('exportCSV', 'csv 下載'), ('exportExcel', 'xls 下載'), ('exportPDF', '列印'), ('exportAttExcel', '出勤匯出請求'), ('exportAttPDF', '出勤匯出請求'), ('exportOplogExcel', '操作紀錄請求'), ('printSlip', '列印')]
GATE_JS = "(()=>{window.__gate=[];for(const n of ['pvStop','readExportStop','monUnsureStop']){const o=window[n];if(typeof o==='function'&&!o.__w){const w=function(){const r=o.apply(this,arguments);window.__gate.push([n,!!r]);return r};w.__w=1;window[n]=w}}})()"
def call_fn(c, f):
    c.fr.evaluate("document.getElementById('msg').textContent=''"); c.fr.evaluate(GATE_JS); c.fr.evaluate("window.__gate.length=0")
    at('呼叫 ' + f)
    c.fr.evaluate("(f)=>{try{const r=window[f]||eval(f); const p=r(); if(p&&p.catch)p.catch(()=>{})}catch(e){}}", f)
    c.pg.wait_for_timeout(350)

def exports_blocked(c, tag):
    c.fr.evaluate("window.__pc=0")
    bad = []; gates = []
    for f, what in EXPORTS:
        c.tab({'exportCSV': 'export', 'exportExcel': 'export', 'exportPDF': 'export', 'exportAttExcel': 'attexp', 'exportAttPDF': 'attexp', 'exportOplogExcel': 'oplog', 'printSlip': 'slip'}[f])
        a0 = len(c.acts()); d0 = len(c.downloads); p0 = c.fr.evaluate("window.__pc||0")
        call_fn(c, f)
        t = c.toasts(); new = c.acts()[a0:]; gate = c.fr.evaluate("window.__gate")
        gates.append('%s:%s' % (f, ','.join('%s=%s' % (n, 'true' if r else 'false') for n, r in gate)))
        if BLOCK_MSG not in t or new or len(c.downloads) > d0 or c.fr.evaluate("window.__pc||0") > p0 or not any(r for _, r in gate): bad.append((f, t, new, c.downloads[d0:], gate))
    ok(tag + '先算中逐一呼叫 %d 個匯出／列印函式：全部講原因、擋門回 true、沒請求、沒下載、沒列印（%s）' % (len(EXPORTS), '；'.join(gates)), not bad, bad)

def confirm_and_exports(c, tag, has_pv, pdf_prev):
    """Google 確認（回 Google 的數字）→ 先算狀態結束 → 7 個函式全放行"""
    c.give(E.calc_resp(E.GOOG))
    s = c.st()
    ok(tag + 'Google 確認後：先算狀態結束、數字是 Google 的、「先算好的數字」橫條收掉（只留數字已更新提示）、鈕恢復、列印樣式旗標拿掉', (not s['pv'] and E.mark(E.GOOG) in s['total'] and '先算好的數字' not in s['bar'] and not s['calcDis'] and not s['lockDis'] and not s['cls']) if has_pv else True, (s['total'], s['bar']))
    bad = []; log = []
    for f, what in EXPORTS:
        c.tab({'exportCSV': 'export', 'exportExcel': 'export', 'exportPDF': 'export', 'exportAttExcel': 'attexp', 'exportAttPDF': 'attexp', 'exportOplogExcel': 'oplog', 'printSlip': 'slip'}[f])
        c.fr.evaluate("window.__pc=0")
        a0 = len(c.acts()); d0 = len(c.downloads)
        call_fn(c, f)
        t = c.toasts(); new = c.acts()[a0:]; pc = c.fr.evaluate("window.__pc||0"); gate = c.fr.evaluate("window.__gate")
        passed = BLOCK_MSG not in t and bool(gate) and not any(r for _, r in gate)   # 擋門有被問到、全部回 false、沒有講先算的原因
        eff = ('下載 ' + ','.join(c.downloads[d0:])) if len(c.downloads) > d0 else ('列印×%d' % pc if pc else ('請求 ' + ','.join(new) if new else ('「%s」' % t if t else '無')))
        log.append('%s→擋門放行→%s' % (f, eff))
        if not passed: bad.append((f, t, new, c.downloads[d0:], pc, gate))
    ok(tag + 'Google 確認後 %d 個函式全部放行（%s）' % (len(EXPORTS), '；'.join(log)), not bad, bad)
    return c

def _write(report):
    if not OUT: return
    json.dump(report, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

def main():
    report = {}; rc = 0
    try:
        with sync_playwright() as pw:
            E.pw_ = pw
            for bn in E.BROWSERS:
                br = getattr(pw, bn).launch(); CUR['deadline'] = time.time() + TOTAL_S
                try:
                    probe = XCtx(pw, br, WIDTH, True); probe.open(); has_pv = bool(probe.fr.evaluate("typeof pvStart==='function'")); probe.close()
                    info('[%s] 頁面%s先算先顯示的程式（E2E_ROOT=%s）' % (bn, '有' if has_pv else '沒有', os.path.basename(E.ROOT.rstrip('/'))))
                    for phase in PHASES:
                        if phase == 'preview' and not has_pv: info('[%s] 沒有先算先顯示，跳過 preview 階段' % bn); continue
                        tag = '[%s %s] ' % (bn, phase)
                        c = run_phase(pw, br, phase, has_pv, report)
                        if phase == 'preview':
                            if not c.st()['pv']: c.close(); c = XCtx(pw, br, WIDTH, True); arm(c, 'preview')
                            ok(tag + '掃完全部元素後還是先算中、Google 那趟還壓著（沒有被誰送出第二趟重算）', c.st()['pv'] and len(E.S['held']) == 1 and len(c.calls('payroll_calc')) == 1, (len(E.S['held']), len(c.calls('payroll_calc'))))
                            c = mash(c, phase, has_pv, report, tag)
                            c, pdfb = after_sweep(c, br, tag, has_pv)
                            exports_blocked(c, tag)
                            c = confirm_and_exports(c, tag, has_pv, pdfb)
                            if bn == 'chromium':
                                c.tab('slip'); c.fr.evaluate("window.__pc=0")
                                pb = c.pg.pdf(width='210mm', height='297mm', print_background=True); ctrl = _pdf_blank(pb, os.path.join(PDF_DIR, 'confirmed'))
                                ok(tag + '對照組：Google 確認後同樣的列印輸出有內容（%s）' % ctrl['desc'], not ctrl['blank'], ctrl)
                            else:
                                c.pg.emulate_media(media='print'); c.pg.wait_for_timeout(100)
                                d2 = c.fr.evaluate("getComputedStyle(document.body).display"); c.pg.emulate_media(media='null')
                                ok(tag + '對照組：Google 確認後列印樣式恢復（body display=%s）' % d2, d2 != 'none')
                        else: c = mash(c, phase, has_pv, report, tag)
                        c.close()
                finally:
                    br.close()
    finally:
        E.srv.shutdown()
    # 例外與 main 對照
    if MAIN_JSON and os.path.exists(MAIN_JSON):
        mj = json.load(open(MAIN_JSON, encoding='utf-8'))
        for key, st in report.items():
            if key.startswith('_'): continue
            bn = key.split('/')[0]
            msgs_main = {e['msg'] for k2, s2 in mj.items() if not k2.startswith('_') and k2.split('/')[0] == bn for e in s2['errors']}
            new = [e for e in st['errors'] if e['msg'] not in msgs_main]
            ok('[%s] 頁面例外 %d 筆；main 沒有的新例外：%d 筆' % (key, len(st['errors']), len(new)), not new, new[:4])
    else:
        for key, st in report.items():
            if key.startswith('_'): continue
            uniq = sorted({e['msg'] for e in st['errors']})
            info('[%s] 頁面例外 %d 筆（%d 種）%s' % (key, len(st['errors']), len(uniq), '：' + ' / '.join(u[:70] for u in uniq[:4]) if uniq else ''))
    _write(report)
    bad = [n for n, c in results if not c]
    print('\n%s %d/%d' % ('✅ 全部通過' if not bad else '❌ 有失敗', len(results) - len(bad), len(results)))
    sys.exit(1 if bad else 0)

if __name__ == '__main__': main()
