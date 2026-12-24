# 薪資快速通道 C1-4：薪資頁「先算先顯示、Google 確認」（2026-12-17，feat/payfast-page）
# 真的 payroll.html（嵌在假的管理系統頁裡）＋ Chromium／WebKit ＋ 假後端（playwright 攔 /__api 假回，虛構姓名與金額，不連任何正式服務）。
# 用法（repo 根目錄；跑完自己關靜態伺服器，只綁 127.0.0.1 隨機埠）：
#   /usr/bin/python3 tests/ui/payfast-page-e2e.py
# 環境變數：
#   E2E_ROOT      含 payroll.html 的資料夾（預設 repo 根目錄；拿掉防線的複本、或 main 的檔案放別處就能對照）
#   E2E_BROWSERS  chromium,webkit（預設兩個）　E2E_WIDTHS 360,768,1280（預設三個）
#   E2E_ONLY      只跑哪幾個情境，例 S1,S9（預設全部；情境編號見下）
#   E2E_SHOTS     截圖輸出資料夾（有設才存；只存 Chromium 的 360 與 1280）
#   E2E_DUMP      把「開關關著」的整段流程（送出的呼叫＋每步畫面截圖的雜湊）寫成 JSON，拿 main 與本分支各跑一次比對（S0）
# 假的管理系統（HOST）照 dzy PR 220（modules/payroll/bridge.js）的狀態機做：帶 preview:1 的重算登記成預覽、先算結果送 dzy-payroll-preview、
#   預覽顯示中擋寫入與匯出（回 preview_pending）、薪資頁送 dzy-payroll-preview-drop 才放開。先算結果由測試程式決定何時送、送什麼。
# 情境：
#   S0  開關關著（管理系統不送預覽）：沒有橫條、數字照舊；送出的呼叫跟 main 逐筆相同（只多一個 preview:1 欄位）、每一步畫面跟 main 逐位元組相同（有 E2E_DUMP 時比對）
#   S1  先算＝Google：先算中橫條（資料時間、正在跟 Google 確認）→ Google 回來橫條收掉、沒有提示、數字不變、按鈕恢復
#   S2  先算≠Google：整份換成 Google 的、橫條換成「數字已更新」（點出幾位同仁不同）、10 秒後收起
#   S3  Google 失敗：先算的數字清掉（回到按之前的畫面）、顯示既有錯誤、通知管理系統丟掉預覽、再按一次重新計算能送出
#   S4  Google 逾時：同 S3
#   S5  先算比 Google 晚到：丟掉　S5b 不是這個店月的／不是這一次請求的／缺資料時間的：丟掉
#   S6  先算中切月份：先算的數字還原、不殘留；Google 晚回來不套用到新月份
#   S7  先算中切單位：同 S6
#   S7b 先算中切月份／切單位之後，原本那趟 Google 失敗：管理系統要放開擋（再送一次 drop），存檔、鎖定不會一直被擋（資深審查 N1，2026-12-18）
#   S8  連按兩次重新計算：只送一次（先算前、先算中各試）
#   S9  先算中所有會寫入、匯出、鎖定、列印的按鈕：一個請求都不送、不下載、不列印、講原因；列印樣式整頁不印
#   S10 重新整理、離開再按上一頁：先算的數字不殘留、重新計算照常
#   S11 先算的數字不進 localStorage／sessionStorage／console／網址
#   S12 Google 回「系統忙碌」被重送：這一次的預覽收掉、重送後正常
#   S13 平台另送 preview_void（先算作廢）：先 void 後失敗、先失敗後 void、舊版平台只有失敗、只收到 void；誰先到誰做、只做一次；失敗後立刻重試試算、存檔可以按
#   S14 總額相同、只有明細不同（逐項費率、扣項明細）：Google 回來照樣出「數字已更新」並點名是哪一位（2026-12-17 驗收補的缺口）
import hashlib, json, os, sys, threading, http.server, socketserver, functools, time, re

ROOT = os.path.abspath(os.environ.get('E2E_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
BROWSERS = [b for b in (os.environ.get('E2E_BROWSERS') or 'chromium,webkit').split(',') if b]
WIDTHS = [int(w) for w in (os.environ.get('E2E_WIDTHS') or '360,768,1280').split(',') if w]
ONLY = set(x for x in (os.environ.get('E2E_ONLY') or '').split(',') if x)
SHOTS = os.environ.get('E2E_SHOTS')
DUMP = os.environ.get('E2E_DUMP')
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra)[:300] if extra != '' and not cond else ''), flush=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT)); srv.daemon_threads = True
BASE = 'http://127.0.0.1:%d' % srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

# ───────── 虛構資料（全部是假名、假金額）─────────
STORES = [{'code': 'A', 'name': '示範一店', 'clock_ss_id': 'ssA', 'active': 'true', 'sort': 1},
          {'code': 'B', 'name': '示範二店', 'clock_ss_id': 'ssB', 'active': 'true', 'sort': 2}]
def person(eid, name, base, extra, ft=True):
    ded = int(base * 0.05); gross = base + extra
    return {'emp_id': eid, 'name': name, 'is_full_time': ft, 'ratio': 1, 'total_hours': 176, 'base_hours': 176, 'surplus_hours': 0, 'ot_paid_hours': 0, 'support_hours': 0,
            'gross': gross, 'deduction': ded, 'net': gross - ded,
            'earn': [{'item_key': 'base_pay', 'item_label': '底薪', 'qty': None, 'rate': None, 'amount': base}, {'item_key': 'meal_sub', 'item_label': '伙食補助', 'qty': 22, 'rate': 100, 'amount': extra}],
            'ded': [{'item_key': 'labor_ins', 'item_label': '勞保', 'qty': None, 'rate': None, 'amount': ded}]}
def run_set(a, b, c): return [person('A01', '王小明', a, 2200), person('A02', '李小華', b, 2200), person('A03', '陳小美', c, 2200)]
OLD = run_set(31000, 28000, 26000)        # 按重新計算之前、畫面上的草稿（上一次算的）
GOOG = run_set(33333, 29000, 27000)       # Google 這次算出來的
PREV_SAME = run_set(33333, 29000, 27000)  # 先算的（跟 Google 一樣）
PREV_DIFF = run_set(33777, 29000, 27999)  # 先算的（跟 Google 不同：王小明、陳小美）
PREV_RATE = run_set(33333, 29000, 27000); PREV_RATE[0]['earn'][1]['rate'] = 99.9      # 先算的：王小明伙食費率不同（數量、金額、總額都跟 Google 一樣）
PREV_DED = run_set(33333, 29000, 27000)                                              # 先算的：李小華扣項拆成兩項（扣項總額一樣）
PREV_DED[1]['ded'] = [{'item_key': 'labor_ins', 'item_label': '勞保', 'qty': None, 'rate': None, 'amount': PREV_DED[1]['deduction'] - 100}, {'item_key': 'health_ins', 'item_label': '健保', 'qty': None, 'rate': None, 'amount': 100}]
OTHER_B = [person('B01', '趙小安', 30000, 2200)]
OCT = run_set(30500, 27500, 25500)
def net_total(rs): return sum(r['net'] for r in rs)
def nf(v): return '{:,}'.format(int(round(v)))

S = {}
def reset_state():
    S.clear(); S.update({'runs': {'A|2026-11': OLD, 'A|2026-10': OCT, 'B|2026-11': OTHER_B, 'B|2026-10': OTHER_B}, 'calc_mode': 'hold', 'calc_auto': None, 'held': [], 'seen': [], 'final': {}})
def master_of(st): return [{'emp_id': r['emp_id'], 'name': r['name'], 'is_full_time': 'true', 'active': 'true', 'base': '30000', 'store': st} for r in (OLD if st == 'A' else OTHER_B)]
def backend(bd):
    a, st = bd.get('action'), str(bd.get('store') or 'A')
    S['seen'].append({'a': a, 's': st, 'ym': bd.get('ym')})
    if a == 'payroll_master_get': return {'ok': True, 'master': master_of(st), 'config': {'payday': 5}, 'stores': STORES, 'holidays': {}}
    if a == 'payroll_month':
        ym = bd.get('ym'); key = '%s|%s' % (st, ym); rs = S['runs'].get(key)
        return {'ok': True, 'ym': ym, 'store': st, 'inputs': {}, 'master': master_of(st), 'config': {'payday': 5}, 'stores': STORES, 'holidays': {},
                'run': ({'status': 'final' if S['final'].get(key) else 'draft', 'results': rs, 'fp': 'fp-' + key} if rs else None)}
    if a == 'payroll_audit_get': return {'ok': True, 'items': [], 'total': 0}
    return {'ok': True}

HOST = r"""<!doctype html><meta charset=utf-8><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100vh;display:block}</style>
<iframe id=f src="/payroll.html?embed=dzy"></iframe>
<script>
/* 假的管理系統。預覽狀態機＝dzy modules/payroll/bridge.js createPreviewTracker（PR 220）的逐字複本 */
function createPreviewTracker() {
  const waiting = new Map(); const tokens = new Map(); const shown = new Set(); const stale = new Map(); let seq = 0;
  const mine = (id, token) => token === undefined || tokens.get(id) === token;
  return {
    start(id, key) { waiting.set(id, typeof key === 'string' ? key : String(id)); seq += 1; tokens.set(id, seq); return seq; },
    inflight(id) { return waiting.has(id); },
    release(key) { if (typeof key === 'string') for (const [sid, k] of Array.from(stale.entries())) if (k === key) stale.delete(sid); },
    canPreview(id, token) { return waiting.has(id) && !shown.has(id) && mine(id, token); },
    markShown(id, token) { if (waiting.has(id) && mine(id, token)) shown.add(id); },
    finish(id, key, ok, token) {
      if (mine(id, token)) { if (shown.has(id) && !ok) stale.set(id, waiting.get(id) || key); waiting.delete(id); shown.delete(id); tokens.delete(id); }
      if (ok && typeof key === 'string') for (const [sid, k] of Array.from(stale.entries())) if (k === key) stale.delete(sid);
    },
    drop(id) { stale.delete(id); },
    reset() { waiting.clear(); tokens.clear(); shown.clear(); stale.clear(); },
    holding() { return shown.size > 0 || stale.size > 0; },
    staleCount() { return stale.size; }
  };
}
const READS = ['payroll_month','payroll_get','payroll_group','payroll_trend','payroll_inputs','payroll_punch','payroll_master_get','payroll_store_get','payroll_leave_type_get','payroll_leave_event_get','payroll_leave_options','payroll_attach_get','payroll_audit_get','payroll_xmap_get','payroll_status','payroll_net_list','payroll_bank_reveal','payroll_bank_get','payroll_dzy_staff','payroll_dzy_xmap'];   // 同 dzy PR 220 blockedWhileHolding：PLATFORM_ROUTES（payroll_dzy_staff／payroll_dzy_xmap）預覽期間不擋
const f = document.getElementById('f');
const PLAT = window.PLAT = { on: __ON__, calls: [], msgs: [], blocked: [], tr: createPreviewTracker(), tok: {}, shown: {}, voidMode: 'before', calcInflight: 0 };   // voidMode：before＝先送 preview_void 再回失敗；after＝先回失敗再送 void；none＝舊版平台（沒有 preview_void）
PLAT.sendPreview = (id, result, dataAt) => {   // 照轉接：偷看先回、正式結果還沒回、還沒送過 → 才送
  if (!PLAT.on || !PLAT.tr.canPreview(id, PLAT.tok[id])) return false;
  PLAT.tr.markShown(id, PLAT.tok[id]); PLAT.shown[id] = true;
  f.contentWindow.postMessage({ type: 'dzy-payroll-preview', v: 1, id, result, cached_at: Date.now(), data_at: dataAt }, location.origin); return true;
};
PLAT.sendVoid = (id) => f.contentWindow.postMessage({ type: 'dzy-payroll-preview', v: 1, id, preview_void: true }, location.origin);   // 平台：這一筆先算作廢
PLAT.raw = (msg) => f.contentWindow.postMessage(msg, location.origin);   // 不經狀態機直接送（測「雙保險」：轉接漏擋時頁面自己也要丟掉）
window.addEventListener('message', async e => {
  if (e.source !== f.contentWindow) return;
  const d = e.data || {};
  if (d.type === 'dzy-payroll-ready') { PLAT.tr.reset(); PLAT.msgs.push({ t: 'ready' }); return; }
  if (d.type === 'dzy-payroll-preview-drop') { PLAT.tr.drop(d.id); PLAT.msgs.push({ t: 'drop', id: d.id }); return; }
  if (d.type !== 'dzy-payroll-call') return;
  const key = d.action + '|' + JSON.stringify(d.body || {});
  const call = { id: d.id, action: d.action, body: d.body, preview: d.preview, keys: Object.keys(d).sort() }; PLAT.calls.push(call);
  const reply = r => f.contentWindow.postMessage({ type: 'dzy-payroll-result', v: 1, id: d.id, result: r }, location.origin);
  const calcOk = d.action === 'payroll_calc' && PLAT.calcInflight === 0;   // 平台新規則：沒有 Google 重算在途時，重新按試算一定放行
  if (PLAT.tr.holding() && !calcOk && !(READS.indexOf(d.action) >= 0 && d.action !== 'payroll_attendance_export')) { PLAT.blocked.push(d.action); reply({ ok: false, error: 'preview_pending', message: '正在更新最新資料，請稍候再按一次' }); return; }
  let reg = false, tok;
  if (PLAT.on && d.preview === 1 && d.action === 'payroll_calc' && !PLAT.tr.inflight(d.id)) { tok = PLAT.tr.start(d.id, key); PLAT.tok[d.id] = tok; reg = true; call.registered = true; }
  if (d.action === 'payroll_calc') PLAT.calcInflight++;
  let r; try { r = await fetch('/__api', { method: 'POST', body: JSON.stringify(Object.assign({ action: d.action }, d.body)) }).then(x => x.json()); } catch (err) { r = { ok: false, error: 'network' }; }
  if (d.action === 'payroll_calc') PLAT.calcInflight--;
  const good = !!(r && r.ok === true);
  const doVoid = reg && !good && PLAT.shown[d.id] && PLAT.voidMode !== 'none';
  if (reg) PLAT.tr.finish(d.id, key, good, tok); else if (good && PLAT.tr.staleCount() > 0) PLAT.tr.release(key);
  if (doVoid && PLAT.voidMode === 'before') PLAT.sendVoid(d.id);
  reply(r);
  if (doVoid && PLAT.voidMode === 'after') PLAT.sendVoid(d.id);
});
</script>"""

def make_router(state):
    def router(route):
        req = route.request
        url = req.url
        if url.endswith('/__host.html'):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=HOST.replace('__ON__', 'true' if state['on'] else 'false')); return
        if req.method != 'POST' or not url.endswith('/__api'):
            route.continue_(); return
        try: bd = json.loads(req.post_data or '{}')
        except Exception: bd = {}
        if bd.get('action') == 'payroll_calc':
            S['seen'].append({'a': 'payroll_calc', 's': str(bd.get('store')), 'ym': bd.get('ym')})
            if S['calc_mode'] == 'hold':
                S['held'].append({'route': route, 'body': bd}); return
            route.fulfill(status=200, content_type='application/json', body=json.dumps(S['calc_auto'](bd))); return
        route.fulfill(status=200, content_type='application/json', body=json.dumps(backend(bd)))
    return router

def calc_resp(rs, st='A', ym='2026-11', **extra):
    d = {'ok': True, 'ym': ym, 'store': st, 'results': rs, 'config': {'payday': 5}, 'red_days': 9, 'collected': {}}
    d.update(extra); return d
def iso_ago(sec):
    return time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(time.time() - sec))

try:
    from playwright.sync_api import sync_playwright
except Exception as e:
    print('✗ 沒有 playwright：' + str(e)); sys.exit(2)

class Ctx:
    """一個情境一個全新的頁面（乾淨的 localStorage／記憶體／假管理系統狀態）"""
    def __init__(self, pw, browser, width, on=True):
        self.b = browser; self.width = width; self.state = {'on': on}
        reset_state()
        self.cx = browser.new_context(viewport={'width': width, 'height': 900 if width > 700 else 780}, accept_downloads=True)
        self.pg = self.cx.new_page()
        self.errs, self.logs, self.dialogs, self.downloads = [], [], [], []
        self.pg.on('pageerror', lambda e: self.errs.append(str(e) + ' @ ' + str(getattr(e, 'stack', ''))[:300]))
        self.pg.on('console', lambda m: self.logs.append(m.text))
        self.pg.on('download', lambda d: self.downloads.append(d.suggested_filename))
        def on_dialog(d): self.dialogs.append(d.message); d.accept('原因') if d.type == 'prompt' else d.accept()
        self.pg.on('dialog', on_dialog)
        self.pg.route('**/*', make_router(self.state))
    @property
    def fr(self): return [f for f in self.pg.frames if f != self.pg.main_frame][0]
    def open(self, store='A', ym='2026-11'):
        self.pg.goto(BASE + '/__host.html', wait_until='load')
        self.fr.wait_for_function("typeof boot==='function'&&document.getElementById('storeSel')")
        self.pg.evaluate("localStorage.setItem('pay_store','%s')" % store)
        # 第一次載入用的是今天的月份；把門市、月份設好再重讀
        self.pg.goto(BASE + '/__host.html', wait_until='load')
        self.wait_idle()
        self.set_ym(ym)
        self.tab('run')
        self.fr.evaluate("window.print=()=>{window.__pc=(window.__pc||0)+1}")
    def wait_idle(self, ms=15000):
        self.fr.wait_for_function("!LOAD_INFLIGHT&&!BOOT_BUSY&&BUSY_N===0&&typeof RESULTS!=='undefined'", timeout=ms)
        self.pg.wait_for_timeout(150)
    def set_ym(self, v, wait=True):
        self.fr.evaluate("(v)=>{const e=document.getElementById('ym');e.value=v;e.dispatchEvent(new Event('change'));}", v)
        if wait: self.wait_idle()
        else: self.pg.wait_for_timeout(250)
    def pick_store(self, code, wait=True):
        self.fr.evaluate("(c)=>switchStore(c)", code)
        if wait: self.wait_idle()
        else: self.pg.wait_for_timeout(250)
    def tab(self, p): self.fr.evaluate("(p)=>{const b=document.querySelector('#nav button[data-p=\"'+p+'\"]');if(b&&!b.classList.contains('on'))b.click()}", p); self.pg.wait_for_timeout(120)
    def jsclick(self, sel): return self.fr.evaluate("(s)=>{const e=document.querySelector(s);if(!e)return 'none';e.click();return 'ok'}", sel)
    def total(self): return self.fr.evaluate("(document.getElementById('runStats')||{}).textContent||''")
    def bar(self): return self.fr.evaluate("(document.getElementById('pvBar')||{}).textContent||''")
    def bar_vis(self): return self.fr.evaluate("(()=>{const e=document.getElementById('pvBar');return !!e&&e.offsetParent!==null})()")
    def toasts(self): return self.fr.evaluate("(document.getElementById('msg')||{}).textContent||''")
    def calls(self, action=None):
        c = self.pg.evaluate("PLAT.calls")
        return [x for x in c if (action is None or x['action'] == action)]
    def msgs(self): return self.pg.evaluate("PLAT.msgs")
    def held(self): return len(S['held'])
    def wait_held(self, n=1, ms=5000):
        t0 = time.time()
        while len(S['held']) < n and time.time() - t0 < ms / 1000: self.pg.wait_for_timeout(50)
        return len(S['held']) >= n
    def give(self, resp, idx=0):
        h = S['held'].pop(idx); h['route'].fulfill(status=200, content_type='application/json', body=json.dumps(resp)); self.pg.wait_for_timeout(250); return h
    def calc_id(self):
        c = self.calls('payroll_calc'); return c[-1]['id'] if c else None
    def preview(self, rs, ago=300, **kw):
        cid = self.calc_id(); r = calc_resp(rs, **kw)
        sent = self.pg.evaluate("([id,r,t])=>PLAT.sendPreview(id,r,t)", [cid, r, iso_ago(ago)]); self.pg.wait_for_timeout(250); return sent
    def press_calc(self): return self.fr.evaluate("(()=>{const b=document.getElementById('calcBtn');if(!b)return 'none';b.click();return 'ok'})()")
    def in_preview(self): return self.fr.evaluate("typeof PV!=='undefined'&&!!PV")
    def shot(self, name):
        if SHOTS and self.b.browser_type.name == 'chromium' and self.width in (360, 1280):
            os.makedirs(SHOTS, exist_ok=True)
            self.fr.evaluate("document.querySelectorAll('#msg').forEach(e=>e.style.display='none')")
            self.pg.screenshot(path=os.path.join(SHOTS, '%s-%s.png' % ('手機' if self.width == 360 else '電腦', name)))
    def close(self): self.cx.close()

def mark(rs): return nf(net_total(rs))

def scenario(name, fn, pw, br, width, on=True):
    if ONLY and name.split()[0] not in ONLY: return
    cx = Ctx(pw, br, width, on)
    tag = '[%s %d] ' % (br.browser_type.name, width)
    try:
        fn(cx, lambda n, c, e='': ok(tag + n, c, e))
        errs = [e for e in cx.errs if '__host.html' not in e]   # 假管理系統頁自己的 fetch 在換頁瞬間被取消（WebKit 偶發 access control checks）不算薪資頁的錯
        ok(tag + name + '：沒有 JS 例外', not errs, errs[:2])
    except Exception as e:
        import traceback; ok(tag + name + '：情境本身出錯', False, traceback.format_exc()[-400:])
    finally:
        try: cx.close()
        except Exception: pass

# ───────── 情境 ─────────
BLOCK_MSG = '先算的數字還在跟 Google 確認，確認完成後才能操作'
def start_preview(c, chk, rs=PREV_SAME):
    """按重新計算 → 送先算的 → 畫面進入「先算中」；回 True＝成功進入"""
    c.press_calc(); c.wait_held(1)
    sent = c.preview(rs)
    return sent and c.in_preview()

def s1(c, chk):
    c.open(); chk('S1 前提：按之前畫面是上一次的草稿（本月實付 %s）' % mark(OLD), mark(OLD) in c.total(), c.total())
    c.shot('00-按之前')
    c.press_calc(); c.wait_held(1)
    chk('S1 按重新計算：送了一次 payroll_calc、帶 preview:1', len(c.calls('payroll_calc')) == 1 and c.calls('payroll_calc')[0]['preview'] == 1, c.calls('payroll_calc'))
    chk('S1 先算還沒到：沒有橫條、畫面還是舊的', not c.bar_vis() and mark(OLD) in c.total())
    sent = c.preview(PREV_SAME)
    chk('S1 管理系統送出先算的結果', sent)
    chk('S1 先算中：畫面換成先算的數字', mark(PREV_SAME) in c.total() and c.in_preview(), c.total())
    b = c.bar()
    chk('S1 橫條：寫了先算好的數字、資料時間、正在跟 Google 確認、確認前不能做的事', '先算好的數字' in b and '資料時間' in b and re.search(r'\d{1,2}:\d{2}', b) and '正在跟 Google 確認' in b and '不能儲存、重新計算、鎖定、匯出或列印' in b, b)
    chk('S1 橫條看得到（不是 0 高度）', c.bar_vis())
    c.shot('01-先算中')
    chk('S1 先算中：重新計算鈕與鎖定鈕停用', c.fr.evaluate("document.getElementById('calcBtn').disabled&&document.getElementById('lockBtn').disabled"))
    chk('S1 先算中：沒有同仁名字以外的來源標記被動到（ATT_KEY／MASTER_ST／BONUS_KEY 不變）', c.fr.evaluate("ATT_KEY==='A|2026-11'&&BONUS_KEY==='A|2026-11'&&MASTER_ST==='A'"))
    c.give(calc_resp(GOOG))
    chk('S1 Google 回來（相同）：橫條收掉', not c.bar_vis() and c.bar() == '', c.bar())
    chk('S1 相同：沒有「數字已更新」提示、數字是 Google 的', '數字已更新' not in c.bar() and mark(GOOG) in c.total())
    chk('S1 確認完成：不再是先算狀態、按鈕恢復', not c.in_preview() and c.fr.evaluate("!document.getElementById('calcBtn').disabled&&!document.documentElement.classList.contains('pay-preview')"))
    chk('S1 沒有送 drop（成功不用丟）', not [m for m in c.msgs() if m['t'] == 'drop'], c.msgs())
    c.shot('02-確認相同')
    # 確認完成後，會寫入的按鈕恢復可用：再按一次重新計算，會送出
    c.press_calc(); chk('S1 確認完成後：再按重新計算能送出（第 2 次）', c.wait_held(1) and len(c.calls('payroll_calc')) == 2)
    c.give(calc_resp(GOOG))

def s2(c, chk):
    c.open()
    ok_ = start_preview(c, chk, PREV_DIFF)
    chk('S2 前提：先算中（先算的與 Google 不同）', ok_ and mark(PREV_DIFF) in c.total(), c.total())
    c.give(calc_resp(GOOG))
    chk('S2 Google 回來（不同）：整份換成 Google 的數字（不是先算的）', mark(GOOG) in c.total() and mark(PREV_DIFF) not in c.total(), c.total())
    b = c.bar()
    chk('S2 橫條換成「數字已更新」＋說明畫面已換成 Google 的', '數字已更新' in b and '畫面已換成 Google 的數字' in b, b)
    chk('S2 說出幾位同仁的數字不同、列出名字（王小明、陳小美；李小華相同不列）', '2 位' in b and '王小明' in b and '陳小美' in b and '李小華' not in b, b)
    chk('S2 橫條看得到', c.bar_vis())
    chk('S2 不是先算狀態了（按鈕恢復、可以再按）', not c.in_preview() and c.fr.evaluate("!document.getElementById('calcBtn').disabled"))
    c.shot('03-換掉')
    chk('S2 沒有送 drop', not [m for m in c.msgs() if m['t'] == 'drop'])
    if c.width == 1280:
        c.pg.wait_for_timeout(10300)
        chk('S2 10 秒後提示收起', not c.bar_vis() and c.bar() == '', c.bar())

def s3(c, chk):
    c.open()
    ok_ = start_preview(c, chk, PREV_DIFF)
    chk('S3 前提：先算中', ok_ and mark(PREV_DIFF) in c.total())
    c.shot('04-失敗前')
    c.give({'ok': False, 'error': 'boom', 'message': '薪資系統暫時連不上（假的），請稍後再試'})
    chk('S3 Google 失敗：先算的數字清掉、回到按之前的畫面', mark(OLD) in c.total() and mark(PREV_DIFF) not in c.total(), c.total())
    chk('S3 顯示既有的錯誤訊息', '薪資系統暫時連不上' in c.toasts(), c.toasts())
    b = c.bar()
    chk('S3 橫條講清楚：沒有確認成功、先算的數字已清掉、可以再按重新計算', 'Google 沒有確認成功' in b and '先算的數字已經清掉' in b and '再按一次' in b, b)
    c.shot('05-失敗')
    chk('S3 通知管理系統丟掉預覽（dzy-payroll-preview-drop）', [m for m in c.msgs() if m['t'] == 'drop'] and c.pg.evaluate("PLAT.tr.holding()") is False, c.msgs())
    chk('S3 不是先算狀態、按鈕恢復', not c.in_preview() and c.fr.evaluate("!document.getElementById('calcBtn').disabled&&!document.documentElement.classList.contains('pay-preview')"))
    n0 = len(c.calls('payroll_calc'))
    c.press_calc(); chk('S3 可以重試：再按重新計算，送出新的一次（管理系統沒有繼續擋）', c.wait_held(1) and len(c.calls('payroll_calc')) == n0 + 1 and c.pg.evaluate("PLAT.blocked").count('payroll_calc') == 0, c.pg.evaluate("PLAT.blocked"))
    c.give(calc_resp(GOOG))
    chk('S3 重試成功：數字是 Google 的、橫條沒有舊提示', mark(GOOG) in c.total() and 'Google 沒有確認成功' not in c.bar(), c.bar())
    # 沒送 drop 的話管理系統會一直擋（對照：模擬沒送 drop 時，管理系統的 holding 仍為真）
def s4(c, chk):
    c.open()
    ok_ = start_preview(c, chk, PREV_DIFF)
    chk('S4 前提：先算中', ok_)
    c.give({'ok': False, 'error': 'timeout', 'message': '等候逾時，請稍後再試'})
    chk('S4 Google 逾時：先算的數字清掉、顯示既有的逾時訊息', mark(OLD) in c.total() and mark(PREV_DIFF) not in c.total() and '等候逾時' in c.toasts(), (c.total(), c.toasts()))
    chk('S4 通知管理系統丟掉預覽、可重試', [m for m in c.msgs() if m['t'] == 'drop'] and not c.in_preview())
    chk('S4 橫條：沒有確認成功', 'Google 沒有確認成功' in c.bar(), c.bar())

def s5(c, chk):
    c.open()
    c.press_calc(); c.wait_held(1)
    cid = c.calc_id()
    c.give(calc_resp(GOOG))
    chk('S5 前提：Google 先回來、數字是 Google 的', mark(GOOG) in c.total() and not c.in_preview())
    sent = c.pg.evaluate("([id,r,t])=>PLAT.sendPreview(id,r,t)", [cid, calc_resp(PREV_DIFF), iso_ago(60)])
    chk('S5 管理系統自己也不送（正式結果已回）', sent is False)
    c.pg.evaluate("([id,r,t])=>PLAT.raw({type:'dzy-payroll-preview',v:1,id:id,result:r,data_at:t})", [cid, calc_resp(PREV_DIFF), iso_ago(60)]); c.pg.wait_for_timeout(250)
    chk('S5 管理系統漏擋、硬送過來：頁面自己丟掉（畫面還是 Google 的、沒有橫條）', mark(GOOG) in c.total() and mark(PREV_DIFF) not in c.total() and not c.bar_vis() and not c.in_preview(), c.total())

def s5b(c, chk):
    c.open()
    c.press_calc(); c.wait_held(1)
    cid = c.calc_id()
    send = lambda over, id_=None, ago='x': c.pg.evaluate("([id,r,t])=>PLAT.raw({type:'dzy-payroll-preview',v:1,id:id,result:r,data_at:t})", [id_ or cid, over, iso_ago(60) if ago == 'x' else ago])
    def rejected(label, resp, id_=None, ago='x'):
        send(resp, id_, ago); c.pg.wait_for_timeout(200)
        chk('S5b ' + label + '：丟掉（畫面不變、沒有橫條）', mark(OLD) in c.total() and not c.in_preview() and not c.bar_vis(), c.total())
    rejected('別的月份', calc_resp(PREV_DIFF, ym='2026-10'))
    rejected('別的單位', calc_resp(PREV_DIFF, st='B'))
    rejected('不是這一次請求的 id', calc_resp(PREV_DIFF), id_='c999_zz')
    rejected('缺資料時間', calc_resp(PREV_DIFF), ago=None)
    rejected('資料時間格式錯', calc_resp(PREV_DIFF), ago='不是時間')
    rejected('先算的不是成功結果', {'ok': False, 'error': 'x'})
    rejected('先算沒有 results', {'ok': True, 'ym': '2026-11', 'store': 'A'})
    # 對照：同一個 id、正確內容 → 會顯示（證明上面不是因為管道壞了）
    send(calc_resp(PREV_DIFF)); c.pg.wait_for_timeout(250)
    chk('S5b 對照：正確的先算結果 → 顯示', c.in_preview() and mark(PREV_DIFF) in c.total())
    # 已經有一份在顯示：第二份丟掉
    send(calc_resp(PREV_SAME)); c.pg.wait_for_timeout(200)
    chk('S5b 已經有一份先算的在顯示：第二份丟掉（畫面還是第一份）', mark(PREV_DIFF) in c.total() and mark(PREV_SAME) not in c.total())
    c.give(calc_resp(GOOG))
    # 上一次請求的：第 1 次已結束，第 2 次進行中，第 1 次的 id 送預覽
    old_id = cid
    c.press_calc(); c.wait_held(1)
    send(calc_resp(PREV_DIFF), id_=old_id); c.pg.wait_for_timeout(200)
    chk('S5b 上一次請求（已結束）的 id：丟掉', not c.in_preview() and mark(GOOG) in c.total(), c.total())
    c.give(calc_resp(GOOG))

def s6(c, chk):
    c.open()
    ok_ = start_preview(c, chk, PREV_DIFF)
    chk('S6 前提：先算中（2026-11）', ok_ and mark(PREV_DIFF) in c.total())
    c.set_ym('2026-10', wait=False)   # 重算（寫入）還在途，新月份的讀取要等它（規則二）：這時畫面是按重算之前的樣子
    chk('S6 先算中切月份：先算的數字不殘留（還原成按之前的畫面）、橫條沒了、不是先算狀態', mark(PREV_DIFF) not in c.total() and not c.in_preview() and not c.bar_vis() and mark(OLD) in c.total(), c.total())
    chk('S6 切走後：樣式旗標拿掉（可以列印、按鈕沒有被先算狀態卡住）', c.fr.evaluate("!document.documentElement.classList.contains('pay-preview')&&!(typeof PV!=='undefined'&&PV)"))
    chk('S6 切走後：通知管理系統丟掉預覽', [m for m in c.msgs() if m['t'] == 'drop'], c.msgs())
    c.give(calc_resp(GOOG)); c.wait_idle()
    chk('S6 Google 晚回來（2026-11 的）：不套用到 2026-10，畫面是 2026-10 的資料', mark(OCT) in c.total() and mark(GOOG) not in c.total() and not c.bar_vis(), c.total())
    chk('S6 沒有被管理系統一直擋', c.pg.evaluate("PLAT.tr.holding()") is False, c.msgs())
    # 先算晚到：切月份後才送（管理系統會因為 id 還在等而送出；頁面要丟掉）
    c.set_ym('2026-11')
    c.press_calc(); c.wait_held(1); cid = c.calc_id()
    c.set_ym('2026-10', wait=False)
    c.pg.evaluate("([id,r,t])=>PLAT.sendPreview(id,r,t)", [cid, calc_resp(PREV_DIFF), iso_ago(60)]); c.pg.wait_for_timeout(250)
    chk('S6 切走之後才到的先算結果：丟掉', mark(PREV_DIFF) not in c.total() and not c.in_preview() and not c.bar_vis())
    c.give(calc_resp(GOOG)); c.wait_idle()

def s7(c, chk):
    c.open()
    ok_ = start_preview(c, chk, PREV_DIFF)
    chk('S7 前提：先算中（示範一店）', ok_ and mark(PREV_DIFF) in c.total())
    c.pick_store('B', wait=False)
    chk('S7 先算中切單位：先算的數字不殘留、橫條沒了、不是先算狀態', mark(PREV_DIFF) not in c.total() and not c.in_preview() and not c.bar_vis(), c.total())
    c.give(calc_resp(GOOG)); c.wait_idle()
    chk('S7 Google 晚回來（示範一店的）：不套用到示範二店，畫面是示範二店的資料', mark(OTHER_B) in c.total() and mark(GOOG) not in c.total() and not c.bar_vis(), c.total())
    chk('S7 沒有被管理系統一直擋', c.pg.evaluate("PLAT.tr.holding()") is False, c.msgs())

def s7b(c, chk):
    """資深審查 N1：先算顯示中切走（頁面已送過一次 drop，那時平台還在等 Google＝沒做事）→ 之後 Google 失敗、平台送 void → 頁面要再送一次 drop，否則平台一直擋"""
    FAIL = {'ok': False, 'error': 'boom', 'message': '薪資系統暫時連不上（假的），請稍後再試'}
    def drops(): return [m for m in c.msgs() if m['t'] == 'drop']
    def can_save(tag):
        c.tab('bonus'); n1 = len(c.pg.evaluate("PLAT.calls")); c.jsclick('[onclick^="saveBonus("]'); c.pg.wait_for_timeout(500)
        acts = [x['action'] for x in c.pg.evaluate("PLAT.calls")[n1:]]
        chk('S7b %s：存檔請求送到平台、平台沒擋' % tag, 'payroll_bonus_set' in acts and 'payroll_bonus_set' not in c.pg.evaluate("PLAT.blocked") and 'preview_pending' not in c.toasts(), (acts, c.pg.evaluate("PLAT.blocked"), c.toasts()))
        c.tab('run')
    # a 切月份
    c.open()
    chk('S7ba 前提：先算中', start_preview(c, chk, PREV_DIFF))
    c.set_ym('2026-10', wait=False)
    chk('S7ba 切月份：先送了第 1 次 drop、平台還在等 Google 所以仍擋著（這是正常的、等 Google 結果）', len(drops()) == 1 and c.pg.evaluate("PLAT.tr.holding()") is True, c.msgs())
    c.give(FAIL); c.wait_idle()
    chk('S7ba 切走後 Google 失敗：頁面再送第 2 次 drop、平台不再擋', len(drops()) == 2 and c.pg.evaluate("PLAT.tr.holding()") is False, (c.msgs(), c.pg.evaluate("PLAT.tr.holding()")))
    chk('S7ba 畫面是 2026-10 的資料、沒有先算狀態', mark(OCT) in c.total() and not c.in_preview() and not c.bar_vis(), c.total())
    can_save('S7ba 切月份後')
    # b 切單位
    c.open()
    c.pg.evaluate("PLAT.msgs.length=0; PLAT.blocked.length=0")
    chk('S7bb 前提：先算中', start_preview(c, chk, PREV_DIFF))
    c.pick_store('B', wait=False)
    chk('S7bb 切單位：先送了第 1 次 drop、平台仍擋著', len(drops()) == 1 and c.pg.evaluate("PLAT.tr.holding()") is True, c.msgs())
    c.give(FAIL); c.wait_idle()
    chk('S7bb 切走後 Google 失敗：頁面再送第 2 次 drop、平台不再擋', len(drops()) == 2 and c.pg.evaluate("PLAT.tr.holding()") is False, (c.msgs(), c.pg.evaluate("PLAT.tr.holding()")))
    chk('S7bb 畫面是示範二店的資料、沒有先算狀態', mark(OTHER_B) in c.total() and not c.in_preview() and not c.bar_vis(), c.total())
    can_save('S7bb 切單位後')

def s8(c, chk):
    c.open()
    r = c.fr.evaluate("(()=>{const b=document.getElementById('calcBtn');b.click();b.click();b.click();return 1})()")
    c.wait_held(1); c.pg.wait_for_timeout(400)
    chk('S8 先算前連按三次：只送一次 payroll_calc', len(c.calls('payroll_calc')) == 1, c.calls('payroll_calc'))
    c.preview(PREV_DIFF)
    n0 = len(c.calls('payroll_calc'))
    c.fr.evaluate("(()=>{const b=document.getElementById('calcBtn');b.click();b.click()})()")
    c.pg.wait_for_timeout(300)
    chk('S8 先算中再連按兩次：沒有再送（重新計算鈕已停用，原因寫在頂部橫條）', len(c.calls('payroll_calc')) == n0 and c.fr.evaluate("document.getElementById('calcBtn').disabled") and '正在跟 Google 確認' in c.bar(), (len(c.calls('payroll_calc')), c.bar()))
    c.fr.evaluate("document.getElementById('msg').textContent=''"); c.fr.evaluate("doCalc()"); c.pg.wait_for_timeout(200)
    chk('S8 先算中直接呼叫重新計算（不經按鈕，例如程式觸發）：沒有再送、講原因', len(c.calls('payroll_calc')) == n0 and BLOCK_MSG in c.toasts(), (len(c.calls('payroll_calc')), c.toasts()))
    chk('S8 先算的數字還在、只有一份', mark(PREV_DIFF) in c.total() and c.in_preview())
    c.give(calc_resp(GOOG))
    chk('S8 Google 回來後只套一次、不是先算狀態', mark(GOOG) in c.total() and not c.in_preview() and c.held() == 0)
    # 鍵盤也一樣：Tab 到按鈕按 Enter（不經滑鼠）
    c.press_calc(); c.wait_held(1); c.preview(PREV_DIFF)
    n1 = len(c.calls('payroll_calc'))
    c.fr.evaluate("document.getElementById('calcBtn').focus()"); c.pg.keyboard.press('Enter'); c.pg.wait_for_timeout(250)
    chk('S8 先算中用鍵盤按重新計算：沒有再送', len(c.calls('payroll_calc')) == n1)
    c.give(calc_resp(GOOG))

WRITE_CLICKS = [   # (分頁, 選取器, 說明)：全部是會寫入、匯出、鎖定、列印、重算的入口
    ('run', '#calcBtn', '重新計算（停用）'), ('run', '#lockBtn', '鎖定本月（停用）'),
    ('att', '#saveAttBtn', '儲存工時'), ('att', '[onclick^="clearAtt("]', '清除工時'),
    ('bonus', '[onclick^="saveBonus("]', '儲存獎金'), 
    ('cfg', '[onclick^="saveCfg("]', '儲存參數'), ('cfg', '[onclick^="saveLeaveTypes("]', '儲存假別'), ('cfg', '[onclick^="saveLeaveEvents("]', '儲存事件日'),
    ('cfg', '[onclick^="saveStores("]', '儲存門市表'), ('cfg', '[onclick^="resetLeaveTypes("]', '還原假別'),
    ('emp', '[onclick^="bootstrapFromRoster("]', '從打卡名冊建立'),
    ('slip', '[onclick^="printSlip("]', '列印薪資單'),
    ('export', '[onclick^="exportExcel("]', '匯出 Excel'), ('export', '[onclick^="exportPDF("]', '匯出／列印明細'),
    ('attexp', '[onclick^="exportAttExcel("]', '匯出出勤 Excel'), ('attexp', '[onclick^="exportAttPDF("]', '列印出勤紀錄'),
    ('oplog', '[onclick^="exportOplogExcel("]', '匯出操作紀錄'),
]
WRITE_ACTIONS_RE = re.compile(r'^payroll_(calc|finalize|bootstrap|master_set|config_set|holiday_sync|input_set|bonus_set|store_set|leave_type_set|leave_event_set|xmap_set|support_decide|hol_emp_set|bank_set|attendance_export)$')

def s9(c, chk):
    c.open()
    ok_ = start_preview(c, chk, PREV_DIFF)
    chk('S9 前提：先算中', ok_ and c.in_preview())
    c.fr.evaluate("(()=>{ window.__pc=0; window.__postLog=[]; const _p=post; post=function(a){ window.__postLog.push(a); return _p.apply(this,arguments); }; })()")
    n_calls = len(c.pg.evaluate("PLAT.calls")); d0 = len(c.downloads)
    miss, notoast, postwr = [], [], []
    for tab, sel, label in WRITE_CLICKS:
        c.tab(tab)
        c.fr.evaluate("document.getElementById('msg').textContent=''; window.__postLog.length=0")
        if label.endswith('（停用）'):   # 停用的鈕按不下去；原因在頂部橫條（S1 檢查），直接呼叫對應函式要講原因
            dis = c.fr.evaluate("(s)=>document.querySelector(s).disabled", sel)
            if not dis: notoast.append((label, '沒有停用'))
            continue
        r = c.jsclick(sel)
        if r != 'ok': miss.append(label); continue
        c.pg.wait_for_timeout(120)
        t = c.toasts()
        pl0 = [a for a in c.fr.evaluate("window.__postLog") if WRITE_ACTIONS_RE.match(a)]
        if pl0: postwr.extend(pl0)
        if BLOCK_MSG not in t: notoast.append((label, t))
    c.pg.wait_for_timeout(300)
    new = c.pg.evaluate("PLAT.calls")[n_calls:]
    wr = [x['action'] for x in new if WRITE_ACTIONS_RE.match(x['action'])]
    chk('S9 所有會寫入、匯出、鎖定、列印的按鈕都找得到（%d 個）' % len(WRITE_CLICKS), not miss, miss)
    chk('S9 先算中按這些按鈕：沒有送出任何寫入或匯出的請求', not wr, wr)
    chk('S9 第一層：按鈕在送出之前就被擋（連 post 都沒有呼叫到）', not postwr, postwr)
    fn = []
    for f_ in ('doCalc', 'toggleLock', 'exportCSV', 'exportExcel', 'exportPDF', 'printSlip', 'saveAtt', 'saveBonus', 'saveMaster'):
        c.fr.evaluate("document.getElementById('msg').textContent=''; window.__postLog.length=0")
        try: c.fr.evaluate("(f)=>{try{const r=window[f]||eval(f); const p=r(); if(p&&p.catch)p.catch(()=>{})}catch(e){}}", f_)
        except Exception: pass
        c.pg.wait_for_timeout(120)
        if BLOCK_MSG not in c.toasts() or [a for a in c.fr.evaluate("window.__postLog") if WRITE_ACTIONS_RE.match(a)]: fn.append((f_, c.toasts()))
    chk('S9 直接呼叫各個寫入／匯出／鎖定／列印函式（不經按鈕）：全部講原因、沒有送出任何寫入', not fn, fn)
    chk('S9 先算中按這些按鈕：沒有下載、沒有列印', len(c.downloads) == d0 and c.fr.evaluate("window.__pc||0") == 0, (c.downloads, c.fr.evaluate("window.__pc||0")))
    chk('S9 每個按鈕被擋時都講原因（「%s」）' % BLOCK_MSG, not notoast, notoast)
    chk('S9 先算的數字、橫條都還在（被擋不影響確認）', c.in_preview() and c.bar_vis())
    # 最低一層：就算有人繞過按鈕直接呼叫 post，寫入也送不出去
    n2 = len(c.pg.evaluate("PLAT.calls"))
    c.fr.evaluate("window.__postLog.length=0")
    res = c.fr.evaluate("""(async()=>{ const o=[]; for(const a of ['payroll_bonus_set','payroll_master_set','payroll_input_set','payroll_finalize','payroll_config_set','payroll_attendance_export','payroll_calc']){ const r=await post(a,{ym:'2026-11'},{noToast:true}); o.push([a,r&&r.error]); } return o; })()""")
    chk('S9 最低一層：直接呼叫 post 送寫入／匯出也全部被擋（preview_pending）', all(e == 'preview_pending' for _, e in res), res)
    chk('S9 最低一層：沒有任何請求送出去', len(c.pg.evaluate("PLAT.calls")) == n2)
    r2 = c.fr.evaluate("(async()=>{const r=await post('payroll_trend',{ym:'2026-11'},{noToast:true}); return r&&r.ok})()")
    chk('S9 讀取不擋（儀表板等唯讀照常）', r2 is True, r2)
    # 列印樣式：整頁不印
    c.pg.emulate_media(media='print'); c.pg.wait_for_timeout(100)
    disp = c.fr.evaluate("getComputedStyle(document.body).display")
    chk('S9 列印樣式（Ctrl+P）：先算中整頁不印', disp == 'none', disp)
    c.pg.emulate_media(media='screen')
    c.give(calc_resp(GOOG))
    c.pg.emulate_media(media='print'); c.pg.wait_for_timeout(100)
    disp2 = c.fr.evaluate("getComputedStyle(document.body).display")
    c.pg.emulate_media(media='screen')
    chk('S9 確認完成後：列印樣式恢復', disp2 != 'none', disp2)
    # 確認完成後同一批按鈕恢復（不被永久鎖住）：重新計算、鎖定鈕可用
    chk('S9 確認完成後：重新計算鈕可用', c.fr.evaluate("!document.getElementById('calcBtn').disabled"))
    c.tab('export'); c.fr.evaluate("window.__pc=0"); c.jsclick('[onclick^="exportPDF("]'); c.pg.wait_for_timeout(200)
    chk('S9 確認完成後：匯出／列印恢復', c.fr.evaluate("window.__pc||0") == 1)

def s10(c, chk):
    c.open()
    ok_ = start_preview(c, chk, PREV_DIFF)
    chk('S10 前提：先算中', ok_ and c.in_preview())
    c.pg.reload(wait_until='load'); c.wait_idle()
    chk('S10 重新整理：沒有橫條、不是先算狀態、畫面是 Google 回的月資料（不是先算的）', not c.in_preview() and not c.bar_vis() and mark(PREV_DIFF) not in c.total(), c.total())
    chk('S10 重新整理：頁面剛載入就送 ready，管理系統放開擋', c.pg.evaluate("PLAT.tr.holding()") is False)
    S['held'].clear()
    c.set_ym('2026-11'); c.tab('run')
    c.press_calc(); chk('S10 重新整理後：重新計算照常送出', c.wait_held(1))
    c.preview(PREV_DIFF)
    chk('S10 再次先算中', c.in_preview())
    # 關頁（pagehide）與從上一頁／下一頁的快取回來（pageshow persisted）：事件一來就還原
    c.fr.evaluate("window.dispatchEvent(new Event('pagehide'))"); c.pg.wait_for_timeout(150)
    chk('S10 pagehide：先算的數字還原、橫條沒了、通知管理系統丟掉', not c.in_preview() and not c.bar_vis() and mark(OLD) in c.total() and [m for m in c.msgs() if m['t'] == 'drop'], (c.total(), c.msgs()))
    c.give(calc_resp(GOOG))
    c.press_calc(); c.wait_held(1); c.preview(PREV_DIFF)
    chk('S10 又一次先算中', c.in_preview())
    c.fr.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))"); c.pg.wait_for_timeout(150)
    chk('S10 pageshow（快取回來）：先算的數字還原', not c.in_preview() and not c.bar_vis(), c.total())
    c.give(calc_resp(GOOG))
    c.press_calc(); c.wait_held(1); c.preview(PREV_DIFF)
    c.fr.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:false}))"); c.pg.wait_for_timeout(100)
    chk('S10 pageshow（不是快取回來）：不動作', c.in_preview())
    S['held'].clear()
    c.pg.goto('about:blank'); c.pg.wait_for_timeout(300)
    c.pg.go_back(wait_until='load'); c.pg.wait_for_timeout(800)
    try: c.wait_idle()
    except Exception: pass
    chk('S10 離開再按上一頁：沒有殘留先算的數字、橫條', c.fr.evaluate("typeof PV==='undefined'||!PV") and not c.bar_vis() and mark(PREV_DIFF) not in c.total(), c.total())
    chk('S10 按上一頁後：按鈕沒有被擋住', c.fr.evaluate("!readBusy()&&!document.documentElement.classList.contains('pay-preview')"))

def s11(c, chk):
    c.open()
    # 用一組特別的先算數字（其他地方不會出現）
    SENT = run_set(94242, 29000, 27000)
    c.press_calc(); c.wait_held(1); c.preview(SENT)
    chk('S11 前提：先算中（顯示 94242 的那組）', c.in_preview() and mark(SENT) in c.total())
    def scan():
        s = c.pg.evaluate("JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage),location.href])") + c.fr.evaluate("JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage),location.href])")
        return ('94242' in s or '94,242' in s or '96442' in s), s
    hit, s = scan()
    chk('S11 先算中：localStorage／sessionStorage／網址沒有先算的數字', not hit, s[:200])
    chk('S11 先算中：console 沒有輸出任何東西', not c.logs, c.logs[:3])
    c.give(calc_resp(GOOG))
    hit, s = scan()
    chk('S11 確認完成後：同樣沒有', not hit, s[:200])
    chk('S11 console 還是沒有輸出', not c.logs, c.logs[:3])
    chk('S11 Google 的數字也沒進儲存空間（對照：存在的只有門市選擇）', set(k for k, _ in c.fr.evaluate("Object.entries(localStorage)")) <= {'pay_store', 'pay_fz', 'dzy_fz'}, c.fr.evaluate("Object.keys(localStorage)"))

def s12(c, chk):
    c.open()
    c.fr.evaluate("BR_BUSY_WAIT_MS=150"); c.pg.evaluate("PLAT.voidMode='none'")   # 舊版平台：沒有 preview_void，只靠頁面自己收掉
    c.press_calc(); c.wait_held(1); c.preview(PREV_DIFF)
    chk('S12 前提：先算中', c.in_preview())
    c.give({'ok': False, 'error': '系統忙碌，請稍後再試', 'message': '系統忙碌，請稍後再試'})
    c.wait_held(1, 3000)
    chk('S12 被擋回「系統忙碌」：這一次的預覽收掉（還原、通知管理系統丟掉）', not c.in_preview() and [m for m in c.msgs() if m['t'] == 'drop'] and mark(OLD) in c.total(), (c.msgs(), c.total()))
    chk('S12 自動重送了一次、管理系統沒有因為舊預覽而擋', len(c.calls('payroll_calc')) == 2 and c.pg.evaluate("PLAT.blocked").count('payroll_calc') == 0, c.pg.evaluate("PLAT.blocked"))
    c.preview(PREV_SAME)
    chk('S12 重送之後新的預覽正常顯示', c.in_preview() and mark(PREV_SAME) in c.total())
    c.give(calc_resp(GOOG))
    chk('S12 最後 Google 的數字', mark(GOOG) in c.total() and not c.in_preview())

def s13(c, chk):
    """大腦補充規格：平台在 Google 失敗／逾時時另送 preview_void；薪資頁收到它或自己收到失敗回應，誰先到誰做、只做一次"""
    def drops(): return [m for m in c.msgs() if m['t'] == 'drop']
    def after_fail(tag, expect_note=True):
        chk('S13 %s：先算的數字清掉、回到按之前的畫面、不是先算狀態、橫條沒有「先算好」' % tag, mark(OLD) in c.total() and mark(PREV_DIFF) not in c.total() and not c.in_preview() and '先算好的數字' not in c.bar(), c.total())
        chk('S13 %s：顯示既有錯誤、只送一次 drop' % tag, '暫時連不上' in c.toasts() and len(drops()) == 1, (c.toasts(), c.msgs()))
        chk('S13 %s：按鈕恢復（重新計算鈕可按、樣式旗標拿掉）' % tag, c.fr.evaluate("!document.getElementById('calcBtn').disabled&&!document.documentElement.classList.contains('pay-preview')"))
        # 失敗後立刻重試試算
        n0 = len(c.calls('payroll_calc')); c.press_calc()
        chk('S13 %s：失敗後立刻重試試算：送得出去、平台沒擋' % tag, c.wait_held(1) and len(c.calls('payroll_calc')) == n0 + 1 and 'payroll_calc' not in c.pg.evaluate("PLAT.blocked"), c.pg.evaluate("PLAT.blocked"))
        c.give(calc_resp(GOOG))
        chk('S13 %s：重試成功、數字是 Google 的' % tag, mark(GOOG) in c.total() and not c.in_preview())
        # 失敗後存檔可以按（不被先算狀態擋、平台也放行）
        c.tab('bonus'); n1 = len(c.pg.evaluate("PLAT.calls")); c.fr.evaluate("document.getElementById('msg').textContent=''"); c.jsclick('[onclick^="saveBonus("]'); c.pg.wait_for_timeout(500)
        acts = [x['action'] for x in c.pg.evaluate("PLAT.calls")[n1:]]
        chk('S13 %s：失敗後存檔可以按：存檔請求送到平台、平台沒擋、沒有講先算的原因' % tag, 'payroll_bonus_set' in acts and 'payroll_bonus_set' not in c.pg.evaluate("PLAT.blocked") and BLOCK_MSG not in c.toasts(), (acts, c.pg.evaluate("PLAT.blocked"), c.toasts()))
        c.tab('run')
    FAIL = {'ok': False, 'error': 'boom', 'message': '薪資系統暫時連不上（假的），請稍後再試'}
    # a 平台先送 preview_void、再回失敗
    c.open(); c.pg.evaluate("PLAT.voidMode='before'")
    chk('S13a 前提：先算中', start_preview(c, chk, PREV_DIFF))
    c.give(FAIL); after_fail('a 先 void 後失敗')
    # b 先回失敗、再送 preview_void（順序相反）
    c.pg.evaluate("PLAT.msgs.length=0; PLAT.voidMode='after'")
    c.press_calc(); c.wait_held(1)
    chk('S13b 前提：先算中', c.preview(PREV_DIFF) and c.in_preview())
    c.give(FAIL)
    chk('S13b 先失敗後 void：只做一次（只送一次 drop、畫面還是按之前的）', len(drops()) == 1 and mark(GOOG) in c.total() and not c.in_preview(), (c.msgs(), c.total()))
    # c 舊版平台：沒有 preview_void，只有失敗回應
    c.pg.evaluate("PLAT.msgs.length=0; PLAT.voidMode='none'")
    c.press_calc(); c.wait_held(1)
    chk('S13c 前提：先算中', c.preview(PREV_DIFF) and c.in_preview())
    c.give(FAIL)
    chk('S13c 舊版平台（沒有 preview_void）只有失敗回應：清掉先算的、顯示錯誤、橫條講沒確認成功、送 drop、可重試', mark(GOOG) in c.total() and not c.in_preview() and '暫時連不上' in c.toasts() and 'Google 沒有確認成功' in c.bar() and len(drops()) == 1, (c.msgs(), c.toasts(), c.bar()))
    n0 = len(c.calls('payroll_calc')); c.press_calc()
    chk('S13c 可重試', c.wait_held(1) and len(c.calls('payroll_calc')) == n0 + 1)
    c.give(calc_resp(GOOG))
    # d 只收到 preview_void（失敗回應還沒到）
    c.pg.evaluate("PLAT.msgs.length=0; PLAT.voidMode='none'")
    c.press_calc(); c.wait_held(1)
    chk('S13d 前提：先算中', c.preview(PREV_DIFF) and c.in_preview())
    cid = c.calc_id(); c.pg.evaluate("(id)=>PLAT.sendVoid(id)", cid); c.pg.wait_for_timeout(250)
    chk('S13d 只收到 preview_void：先算的數字清掉、還原、橫條改成沒確認成功、送 drop', not c.in_preview() and mark(GOOG) in c.total() and mark(PREV_DIFF) not in c.total() and 'Google 沒有確認成功' in c.bar() and len(drops()) == 1, (c.total(), c.bar(), c.msgs()))
    chk('S13d 之後才到的先算（同一個請求）也丟掉', c.pg.evaluate("([id,r,t])=>{PLAT.raw({type:'dzy-payroll-preview',v:1,id:id,result:r,data_at:t}); return 1}", [cid, calc_resp(PREV_SAME), iso_ago(30)]) == 1 and (c.pg.wait_for_timeout(200) or True) and not c.in_preview())
    c.give(FAIL)
    chk('S13d 失敗回應之後到：顯示既有錯誤、不再多送 drop', '暫時連不上' in c.toasts() and len(drops()) == 1, (c.toasts(), c.msgs()))
    chk('S13d 按鈕恢復', c.fr.evaluate("!document.getElementById('calcBtn').disabled&&!readBusy()"))
    # e 沒有預覽顯示過的請求收到 void（例如先算被頁面丟掉）：只送 drop、畫面不動
    c.pg.evaluate("PLAT.msgs.length=0"); c.fr.evaluate("pvNoteClear(); pvBarRender()")
    c.press_calc(); c.wait_held(1); cid = c.calc_id()
    c.pg.evaluate("(id)=>PLAT.sendVoid(id)", cid); c.pg.wait_for_timeout(200)
    chk('S13e 沒顯示過先算就收到 void：畫面不動、不跳「沒有確認成功」', mark(GOOG) in c.total() and 'Google 沒有確認成功' not in c.bar(), c.bar())
    # f 不認得的 void（別的 id、成功之後才到）：忽略
    c.give(calc_resp(GOOG))
    c.pg.evaluate("(id)=>PLAT.sendVoid(id)", cid); c.pg.evaluate("PLAT.sendVoid('c999_zz')"); c.pg.wait_for_timeout(200)
    chk('S13f 成功之後才到的 void、不認得的 id：忽略（畫面、按鈕不變）', mark(GOOG) in c.total() and not c.bar_vis() and c.fr.evaluate("!readBusy()"))

def s14(c, chk):
    c.open()
    for tag, prev, who, other in (('a 逐項費率不同', PREV_RATE, '王小明', '李小華'), ('b 扣項明細不同（總額相同）', PREV_DED, '李小華', '王小明')):
        c.press_calc(); c.wait_held(1)
        sent = c.preview(prev)
        chk('S14%s 前提：先算中；先算的實付總額與 Google 一樣（%s）' % (tag, mark(GOOG)), sent and c.in_preview() and net_total(prev) == net_total(GOOG), c.total())
        c.give(calc_resp(GOOG))
        b = c.bar()
        chk('S14%s：Google 回來照樣出「數字已更新」、只有 1 位同仁不同、點名 %s、沒點到 %s' % (tag, who, other), '數字已更新' in b and '有 1 位同仁' in b and who in b and other not in b, b)
        chk('S14%s：畫面換成 Google 的、先算狀態結束' % tag, mark(GOOG) in c.total() and not c.in_preview(), c.total())
        c.fr.evaluate("pvNoteClear(); pvBarRender()")

SC = [('S1 先算＝Google', s1), ('S2 先算≠Google', s2), ('S3 Google 失敗', s3), ('S4 Google 逾時', s4), ('S5 先算晚到', s5), ('S5b 先算不合格', s5b),
      ('S6 先算中切月份', s6), ('S7 先算中切單位', s7), ('S7b 切走後 Google 失敗', s7b), ('S8 連按', s8), ('S9 按鈕全擋', s9), ('S10 重整與上一頁', s10), ('S11 不進儲存空間', s11), ('S12 系統忙碌重送', s12), ('S13 先算作廢', s13), ('S14 明細不同總額相同', s14)]

# S0：開關關著
def s0(c, chk):
    """管理系統不送預覽（舊版或開關關）：整段流程記下送出的呼叫與每步畫面雜湊，E2E_DUMP 有設就寫檔，拿 main 與本分支各跑一次比"""
    S['calc_mode'] = 'auto'; S['calc_auto'] = lambda bd: calc_resp(GOOG)
    c.open()
    steps = []
    def snap(label):
        c.fr.evaluate("document.querySelectorAll('#msg').forEach(e=>e.style.display='none')")
        c.pg.wait_for_timeout(150)
        steps.append([label, hashlib.sha256(c.pg.screenshot()).hexdigest()[:16]])
    snap('開頁')
    c.tab('run'); snap('月結')
    c.press_calc(); c.pg.wait_for_timeout(500); c.wait_idle(); c.pg.wait_for_timeout(3000); snap('重算後')
    c.tab('export'); snap('匯出頁'); c.tab('slip'); snap('薪資單')
    chk('S0 管理系統沒送預覽：全程沒有橫條、沒有先算狀態', not c.bar_vis() and not c.in_preview() and mark(GOOG) in c.total(), c.total())
    chk('S0 全程沒有送 drop', not [m for m in c.msgs() if m['t'] == 'drop'])
    calls = [[x['action'], json.dumps(x['body'], sort_keys=True, ensure_ascii=False)] for x in c.pg.evaluate("PLAT.calls")]
    keys = sorted(set(tuple(x['keys']) for x in c.pg.evaluate("PLAT.calls") if x['action'] != 'payroll_calc'))
    chk('S0 除了重算，每個呼叫的訊息欄位跟改版前相同（type、v、id、action、body）', keys == [('action', 'body', 'id', 'type', 'v')], keys)
    chk('S0 重算那一筆只多一個 preview:1 欄位（舊版管理系統會直接忽略）', [x['keys'] for x in c.pg.evaluate("PLAT.calls") if x['action'] == 'payroll_calc'] in ([['action', 'body', 'id', 'preview', 'type', 'v']], [['action', 'body', 'id', 'type', 'v']]))
    if DUMP:
        p = DUMP + '.%s.%d.json' % (c.b.browser_type.name, c.width)
        json.dump({'calls': calls, 'steps': steps, 'seen': S['seen']}, open(p, 'w', encoding='utf-8'), ensure_ascii=False)

def main():
    try:
        with sync_playwright() as pw:
            for bn in BROWSERS:
                br = getattr(pw, bn).launch()
                for w in WIDTHS:
                    scenario('S0 開關關著', s0, pw, br, w, on=False)
                    for name, fn in SC: scenario(name, fn, pw, br, w)
                br.close()
    finally:
        srv.shutdown()
    bad = [n for n, c in results if not c]
    print('\n%s %d/%d' % ('✅ 全部通過' if not bad else '❌ 有失敗', len(results) - len(bad), len(results)))
    sys.exit(1 if bad else 0)

if __name__=='__main__': main()
