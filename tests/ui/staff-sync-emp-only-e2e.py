# 同仁名單比對框（#staffSync）只在「員工設定」分頁顯示（2026-12-04，feat/staffsync-emp-only）：
# 真的 payroll.html ＋ Chromium，後端全用 playwright 攔下來假回（虛構資料，不連任何正式服務）。
# 用法（repo 根目錄）：/usr/bin/python3 tests/ui/staff-sync-emp-only-e2e.py
#   環境變數 STAFFSYNC_ROOT＝含 payroll.html 的資料夾（預設 repo 根目錄；拿改動前的檔案放別處就能比對「改回舊寫法會紅」）
#   環境變數 STAFFSYNC_DUMP＝把整段流程打出去的 API 順序寫成 JSON（用來比改動前後的 API 種類、次數）
#   本機靜態伺服器綁 127.0.0.1 隨機埠，跑完自己關；不碰別的埠。
# 驗：
#   1 開頁在儀表板、逐一切每個分頁：只有員工設定看得到這個框
#   2 在別的分頁等載入完成（含讀取中、失敗）也不會跳出來；切回員工設定內容是最新的
#   3 換門市、換月份（在別的分頁換）後切回員工設定仍正確，沒有上一家店的殘影
#   4 「看清單」「帶入」「停用」「重新比對」照常能用，自動同步的呼叫照舊
#   5 管理系統內嵌（iframe＋橋接）直接停在員工設定／別的分頁開頁都正確
#   6 列印版面不印這個框
import json, os, sys, threading, http.server, socketserver, functools, collections

ROOT = os.path.abspath(os.environ.get('STAFFSYNC_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
DUMP = os.environ.get('STAFFSYNC_DUMP')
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
          {'code': 'C', 'name': '丙店', 'clock_ss_id': 'ssC', 'active': 'true', 'sort': 3}]
def emp(i, n, active='true'):
    return {'emp_id': i, 'name': n, 'is_full_time': 'true', 'active': active, 'base': '30000', 'store': i[0]}
def person(no, n, eid, title='pt'):
    return {'emp_no': no, 'name': n, 'state': 'active', 'emp_id': eid, 'title': title, 'hire_date': '2026-11-01', 'unit_name': '甲', 'title_name': '計時'}
def fresh_state():
    return {
        'master': {'A': [emp('A01', '甲一'), emp('A02', '甲二'), emp('A03', '甲三')], 'B': [emp('B01', '乙一')], 'C': [emp('C01', '丙一')]},
        'roster': {
            'A': {'staff': [person('D1', '甲一', 'A01'), person('D2', '甲二', 'A02'), person('D9', '甲九', 'A09')],
                  'ids': {'A01': {'name': '甲一', 'state': 'active', 'pay_store': 'A'}, 'A02': {'name': '甲二', 'state': 'active', 'pay_store': 'A'},
                          'A03': {'name': '甲三', 'state': 'disabled', 'pay_store': 'A'}, 'A09': {'name': '甲九', 'state': 'active', 'pay_store': 'A'}}},
            'B': {'staff': [person('D11', '乙一', 'B01'), person('D15', '乙五', 'B05')],
                  'ids': {'B01': {'name': '乙一', 'state': 'active', 'pay_store': 'B'}}},
        },
        'flags': {'A': [{'name': '待確認甲', 'emp_no': 'D1', 'msg': '要人工確認的原因'}], 'B': []},
        'recent': {'A': [{'ts': '2026-11-20T09:00:00', 'ym': '2026-11', 'action': 'master_auto_add', 'reason': 'r1'},
                         {'ts': '2026-11-21T09:00:00', 'ym': '2026-11', 'action': 'master_auto_stop', 'reason': 'r2'},
                         {'ts': '2026-12-02T09:00:00', 'ym': '2026-12', 'action': 'master_auto_leave', 'reason': 'r3'}], 'B': []},
    }
S = fresh_state()
seen = []
def backend(bd):
    a, st = bd.get('action'), str(bd.get('store') or 'A')
    seen.append({'a': a, 's': st, 'ym': bd.get('ym'), 'mode': bd.get('mode')})
    if a == 'payroll_master_get': return {'ok': True, 'master': S['master'].get(st, []), 'config': {}, 'stores': STORES}
    if a == 'payroll_month':
        return {'ok': True, 'ym': bd.get('ym'), 'store': st, 'inputs': {}, 'run': None, 'config': {}, 'master': S['master'].get(st, []), 'stores': STORES}
    if a == 'payroll_dzy_staff':
        if st == 'C': return {'ok': False, 'message': '連線失敗（假的）'}
        r = S['roster'][st]; return {'ok': True, 'store': st, 'staff': r['staff'], 'ids': r['ids']}
    if a == 'payroll_master_set':
        if bd.get('mode') == 'autosync':
            return {'ok': True, 'autosync': {'added': [], 'changed': [], 'flags': S['flags'].get(st, []), 'recent': S['recent'].get(st, [])}}
        S['master'][st] = bd.get('master') or []; return {'ok': True}
    return {'ok': True}

def make_router():
    def router(route):
        req = route.request
        if req.method != 'POST':
            route.continue_(); return
        try: bd = json.loads(req.post_data or '{}')
        except Exception: bd = {}
        if hold.get('dzy_staff_B') == 'arm' and bd.get('action') == 'payroll_dzy_staff' and str(bd.get('store')) == 'B':
            seen.append({'a': bd['action'], 's': 'B', 'ym': None, 'mode': None}); hold['dzy_staff_B'] = route; return   # 先擱著，測試程式手動放行
        route.fulfill(status=200, content_type='application/json', body=json.dumps(backend(bd)))
    return router
hold = {}

HOST = """<!doctype html><meta charset=utf-8><iframe id=f src="/payroll.html?embed=dzy" style="width:1300px;height:880px;border:0"></iframe>
<script>
const P=new URLSearchParams(location.search).get('p'), f=document.getElementById('f');
window.addEventListener('message',async e=>{
  const d=e.data||{};
  if(d.type==='dzy-payroll-ready'&&P) f.contentWindow.postMessage({type:'dzy-payroll-nav',v:1,p:P},location.origin);
  if(d.type==='dzy-payroll-call'){
    const r=await fetch('/__api',{method:'POST',body:JSON.stringify(Object.assign({action:d.action},d.body))}).then(r=>r.json());
    f.contentWindow.postMessage({type:'dzy-payroll-result',v:1,id:d.id,result:r},location.origin);
  }
  if(d.type==='__nav') f.contentWindow.postMessage({type:'dzy-payroll-nav',v:1,p:d.p},location.origin);
});
</script>"""

TABS = ['dash', 'group', 'emp', 'cfg', 'punch', 'att', 'bonus', 'run', 'slip', 'export', 'attexp', 'oplog', 'guide']
try:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = getattr(pw, os.environ.get('E2E_BROWSER', 'chromium')).launch()   # E2E_BROWSER=webkit 也可跑
        pg = b.new_page(viewport={'width': 1360, 'height': 900})
        errs, dialogs = [], []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        def on_dialog(d):
            dialogs.append(d.message); (d.accept('2026-11-30') if d.type == 'prompt' else d.accept())
        pg.on('dialog', on_dialog)
        pg.route('**/*', make_router())
        box = pg.locator('#staffSync')
        vis = lambda: box.is_visible()
        txt = lambda: pg.evaluate("document.getElementById('staffSync').textContent")
        def tab(p): pg.click('button[data-p="%s"]' % p); pg.wait_for_timeout(250)
        def wait_box(sub, timeout=8000):
            pg.wait_for_function("s=>document.getElementById('staffSync').textContent.includes(s)", arg=sub, timeout=timeout)
        def pick_store(code): pg.select_option('#storeSel', code); pg.wait_for_timeout(700)
        def set_ym(v): pg.fill('#ym', v); pg.dispatch_event('#ym', 'change'); pg.wait_for_timeout(700)

        pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
        pg.evaluate("localStorage.setItem('pay_store','A')"); pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle')
        set_ym('2026-11')
        wait_box('同仁名單 3 人／薪資主檔 3 人')

        # 1 逐一切分頁（資料已載好，框裡有內容）
        ok('1 前提：載入完成、框裡有內容（在儀表板）', '同仁名單 3 人' in txt())
        ok('1 儀表板不顯示', not vis())
        bad = []
        for p in TABS:
            tab(p)
            if vis() != (p == 'emp'): bad.append((p, vis()))
        ok('1 逐一切 13 個分頁：只有員工設定看得到這個框', not bad, bad)
        ok('1 員工設定：框裡是甲店 3 人／3 人、新人 1・該停用 1', (tab('emp') or True) and vis() and '同仁名單 3 人／薪資主檔 3 人' in txt() and '新人 1' in txt() and '該停用 1' in txt(), txt()[:80])
        ok('1 員工設定：不是空白框（有字、有高度）', len(txt().strip()) > 20 and box.bounding_box()['height'] > 30)

        # 2 在別的分頁等載入完成（含讀取中）
        tab('attexp')
        hold['dzy_staff_B'] = 'arm'
        pick_store('B')
        ok('2 在出勤紀錄表換成乙店、名單讀取中：看不到框', hold['dzy_staff_B'] != 'arm' and not vis() and '讀取中' in txt(), (vis(), txt()[:40]))
        r = hold['dzy_staff_B']; hold['dzy_staff_B'] = None
        r.fulfill(status=200, content_type='application/json', body=json.dumps(backend({'action': 'payroll_dzy_staff', 'store': 'B'}) if False else {'ok': True, 'store': 'B', 'staff': S['roster']['B']['staff'], 'ids': S['roster']['B']['ids']}))
        wait_box('同仁名單 2 人／薪資主檔 1 人')
        pg.wait_for_timeout(500)
        ok('2 在別的分頁等載入完成：不會跳出來', not vis())
        tab('emp')
        ok('2 切回員工設定：乙店內容（2 人／1 人），沒有甲店殘影', vis() and '同仁名單 2 人／薪資主檔 1 人' in txt() and '3 人' not in txt(), txt()[:80])

        # 3 換門市、換月份（在別的分頁）
        tab('punch'); pick_store('A')
        ok('3 在打卡紀錄換回甲店：看不到框；資料換成甲店', not vis() and '同仁名單 3 人／薪資主檔 3 人' in txt(), txt()[:60])
        tab('emp')
        ok('3 切回員工設定：甲店內容、要人工確認 1', vis() and '同仁名單 3 人／薪資主檔 3 人' in txt() and '要人工確認 1' in txt() and '本月自動異動 2' in txt(), txt()[:140])
        tab('att'); set_ym('2026-12')
        ok('3 在出勤資料換月份：看不到框', not vis())
        tab('emp')
        ok('3 切回員工設定：月份跟著變（本月自動異動 1）', vis() and '本月自動異動 1' in txt(), txt()[:140])
        set_ym('2026-11')
        ok('3 在員工設定直接換回 11 月：本月自動異動 2', vis() and '本月自動異動 2' in txt(), txt()[:140])
        tab('run'); pick_store('C')
        ok('3 丙店名單讀取失敗：在薪資計算看不到框', not vis() and '暫時讀不到' in txt(), txt()[:60])
        tab('emp')
        ok('3 切到員工設定：看得到失敗說明（不是空白框）', vis() and '暫時讀不到' in txt() and '連線失敗' in txt(), txt()[:60])
        tab('slip'); pick_store('A'); tab('emp')
        ok('3 回甲店：失敗說明換成甲店名單', vis() and '同仁名單 3 人' in txt() and '暫時讀不到' not in txt())

        # 4 看清單／帶入／停用／重新比對
        ok('4 「看清單」展開', (pg.click('#staffSync >> text=看清單') or True) and pg.wait_for_timeout(300) is None and '① 新人' in txt() and '② 該停用' in txt())
        n_set = lambda: [x for x in seen if x['a'] == 'payroll_master_set' and x['mode'] != 'autosync']
        n0 = len(n_set()); d0 = len(dialogs)
        pg.click('#staffSync button:text-is("帶入")'); pg.wait_for_timeout(1200)
        ok('4 「帶入」：確認框＋寫入一次、主檔多一位（甲九）', len(n_set()) == n0 + 1 and len(dialogs) == d0 + 1 and any(e['emp_id'] == 'A09' for e in S['master']['A']), (len(dialogs) - d0, len(n_set()) - n0))
        ok('4 帶入後框內更新：提示列有內容（不是空白）、而且沒有寫新人數字（改版後新人是 0 就不寫那一段）', len(txt().strip()) > 0 and not __import__('re').search(r'新人\s*\d', txt()), txt()[:80])
        pg.click('#staffSync button:text-is("停用")'); pg.wait_for_timeout(1200)
        ok('4 「停用」：寫入、甲三停用', len(n_set()) == n0 + 2 and next(e for e in S['master']['A'] if e['emp_id'] == 'A03')['active'] == 'false', len(n_set()) - n0)
        ok('4 停用後框內：✓ 對得上', '✓ 對得上' in txt(), txt()[:80])
        c0 = collections.Counter(x['a'] + ('/auto' if x['mode'] == 'autosync' else '') for x in seen)
        pg.click('#staffSync button:text-is("重新比對")'); pg.wait_for_timeout(1000)
        c1 = collections.Counter(x['a'] + ('/auto' if x['mode'] == 'autosync' else '') for x in seen)
        ok('4 「重新比對」：再讀名單一次、再自動同步一次（各 +1）', c1['payroll_dzy_staff'] == c0['payroll_dzy_staff'] + 1 and c1['payroll_master_set/auto'] == c0['payroll_master_set/auto'] + 1, (c0, c1))

        # 6 列印版面
        pg.emulate_media(media='print')
        ok('6 列印（員工設定頁）不印這個框', not vis())
        pg.emulate_media(media='screen')
        # 假後端對沒設計過的動作一律回 {ok:true}，少數分頁的載入程式讀不到欄位會丟錯；這與框的位置無關，只印出來、改動前後要一樣多
        print('  （資訊）direct 頁面錯誤 %d 筆：%s' % (len(errs), sorted(set(errs))))
        ok('無頁面錯誤（direct，只算跟名單比對框有關的）', not [e for e in errs if 'sync' in e.lower() or 'SYNC' in e], errs[:3])

        direct_seen = list(seen)
        if DUMP:
            with open(DUMP, 'w') as f: json.dump([[x['a'], x['s'], x['ym'], x['mode']] for x in direct_seen], f, ensure_ascii=False)

        # 5 內嵌（管理系統 iframe＋橋接）
        def embed_case(start):
            del seen[:]
            global S
            S = fresh_state()
            p2 = b.new_page(viewport={'width': 1360, 'height': 900}); perr = []
            p2.on('pageerror', lambda e: perr.append(str(e)))
            p2.route('**/__host.html*', lambda route: route.fulfill(status=200, content_type='text/html', body=HOST))
            p2.route('**/__api', make_router())
            p2.goto(BASE + '/__host.html?p=' + start, wait_until='networkidle')
            fr = p2.frame_locator('#f'); bx = fr.locator('#staffSync')
            p2.wait_for_function("()=>{const d=document.getElementById('f').contentDocument; return d&&d.getElementById('staffSync')&&d.getElementById('staffSync').textContent.includes('同仁名單 3 人')}", timeout=10000)
            p2.wait_for_timeout(500)
            return p2, fr, bx, perr
        p2, fr, bx, perr = embed_case('emp')
        on = p2.frame('f') if False else None
        ok('5 內嵌直接停在員工設定：看得到、有內容', bx.is_visible() and '同仁名單 3 人／薪資主檔 3 人' in bx.text_content(), bx.text_content()[:60])
        ok('5 內嵌：停在員工設定的分頁按鈕亮著', 'on' in (fr.locator('#nav button[data-p="emp"]').get_attribute('class') or ''))
        emb_a = collections.Counter(x['a'] + ('/auto' if x['mode'] == 'autosync' else '') for x in seen)
        p2.evaluate("window.postMessage({type:'__nav',p:'att'},'*')"); p2.wait_for_timeout(500)
        ok('5 內嵌：管理系統切到出勤資料 → 看不到', not bx.is_visible())
        p2.evaluate("window.postMessage({type:'__nav',p:'emp'},'*')"); p2.wait_for_timeout(500)
        ok('5 內嵌：切回員工設定 → 看得到', bx.is_visible() and '同仁名單 3 人' in bx.text_content())
        ok('5 內嵌：自動同步在開頁時只跑一次（員工設定分頁開頁）', emb_a['payroll_master_set/auto'] == 1 and emb_a['payroll_dzy_staff'] == 1, emb_a)
        p2.close()
        p3, fr, bx, perr3 = embed_case('att')
        ok('5 內嵌直接停在出勤資料：框已載好但看不到', not bx.is_visible() and '同仁名單 3 人' in bx.text_content())
        emb_b = collections.Counter(x['a'] + ('/auto' if x['mode'] == 'autosync' else '') for x in seen)
        ok('5 內嵌停在出勤資料：自動同步照樣跑一次（沒有因為藏起來少同步）', emb_b['payroll_master_set/auto'] == 1 and emb_b['payroll_dzy_staff'] == 1, emb_b)
        p3.evaluate("window.postMessage({type:'__nav',p:'emp'},'*')"); p3.wait_for_timeout(500)
        ok('5 內嵌：再切到員工設定 → 看得到、不多打 API', bx.is_visible() and collections.Counter(x['a'] + ('/auto' if x['mode'] == 'autosync' else '') for x in seen)['payroll_dzy_staff'] == 1)
        ok('無頁面錯誤（embed）', not perr and not perr3, (perr + perr3)[:3])
        p3.close()
        b.close()
finally:
    srv.shutdown()

bad = [n for n, c in results if not c]
print('\n%d 項，通過 %d，失敗 %d' % (len(results), len(results) - len(bad), len(bad)))
sys.exit(1 if bad else 0)
