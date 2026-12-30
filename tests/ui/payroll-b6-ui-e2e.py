# 薪酬計算頁第 6 批小修（2026-12-23，feat/payroll-ui-1223）：只換畫面。真的 payroll.html ＋ Chromium，後端用 playwright 攔下來假回（虛構同仁「測試甲～丁」、虛構門市、假試算表代號），不碰任何正式資料。
# 用法（repo 根目錄）：
#   /usr/bin/python3 tests/ui/payroll-b6-ui-e2e.py                      驗改版後的畫面，並把送出的請求寫到 B6_LOG
#   B6_ROOT=<改版前的樹> B6_LOG=<檔> /usr/bin/python3 tests/ui/payroll-b6-ui-e2e.py   拿改版前的 payroll.html 跑同一串操作（不跑畫面斷言，只留請求紀錄與截圖）
#   /usr/bin/python3 tests/ui/payroll-b6-ui-e2e.py --compare 改版前.json 改版後.json   逐筆比對兩份請求紀錄（送出什麼、匯出什麼）
# 環境變數：B6_PORT（本機靜態伺服器，預設 9341，只綁 127.0.0.1）、B6_OUT（截圖資料夾，不給就不拍）、B6_LOG（請求紀錄 JSON）、E2E_BROWSER（chromium／webkit）。
# 操作（請求不變守門，改版前後都能跑）：
#   獎金登記：加一筆→儲存、移除一筆→儲存、金額欄改數字→儲存；門市設定：改名稱→存、停用＋改順序→存、改收起來的欄位（編號前綴／dzy 節點）→存、改打卡試算表 ID→存、什麼都不改→存；
#   出勤紀錄表：匯出 Excel（攔下 XLSX 的內容）、匯出 PDF（攔下列印當下的畫面內容）。每一步記下頁面送出的 action 與 body。
# 拿舊版對照 3b（2026-12-24；舊版＝#369 之前的 payroll.html，78ce88d 的上一版；BEFORE 模式只跑到請求紀錄、門市表重畫不丟狀態的 7b (3b)、小標籤跟資料同步的 7b (6)，其餘畫面斷言都略過；3b 與 (6) 的結果只印「· 舊版對照 …」不算過不過）：
#   rm -rf /tmp/b6-old && mkdir -p /tmp/b6-old/assets && git show 78ce88d^:payroll.html > /tmp/b6-old/payroll.html && git show 78ce88d^:payroll-guide.html > /tmp/b6-old/payroll-guide.html && git show 78ce88d^:assets/emblem.png > /tmp/b6-old/assets/emblem.png
#   B6_ROOT=/tmp/b6-old B6_LOG=/tmp/b6-old.json /usr/bin/python3 tests/ui/payroll-b6-ui-e2e.py        舊版：預期 3b 兩行與 7b (6) 的「切走再回來」「存檔 payload」幾行印「與新版預期不同（修前行為）」（打到一半的字沒留住、小標籤沒跟著換；(6) 前置與「還沒切分頁」兩行舊版也會相同）
#   /usr/bin/python3 tests/ui/payroll-b6-ui-e2e.py                                                     新版：3b 與 7b (6) 全部 ✓
#   （路徑可自選，只要資料夾裡有 payroll.html、payroll-guide.html、assets/emblem.png；B6_PORT 預設 9341，只能用 9341–9349）
# 畫面斷言（只跑改版後）：獎金登記一排＋工具列、門市表不橫向撐開＋試算表 ID 預設不露出、匯出鈕一藍一白、操作紀錄篩選列同高＋全部月份＋操作人靠左、儀表板先選門市；
#   每一頁在 1166（嵌入電腦）／390／375／320 都沒有橫向捲動。
import json, os, sys, threading, http.server, socketserver, functools, copy

if len(sys.argv) >= 4 and sys.argv[1] == '--compare':
    a, b = json.load(open(sys.argv[2], encoding='utf-8')), json.load(open(sys.argv[3], encoding='utf-8'))
    bad = 0
    for k in sorted(set(a) | set(b)):
        same = a.get(k) == b.get(k)
        bad += 0 if same else 1
        print(('✓ ' if same else '✗ ') + k + ('' if same else '\n   改版前：' + json.dumps(a.get(k), ensure_ascii=False)[:600] + '\n   改版後：' + json.dumps(b.get(k), ensure_ascii=False)[:600]))
    print('共 %d 組，不同 %d 組' % (len(set(a) | set(b)), bad)); sys.exit(1 if bad else 0)

ROOT = os.path.abspath(os.environ.get('B6_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
BEFORE = bool(os.environ.get('B6_ROOT'))
OUT = os.environ.get('B6_OUT') or ''
LOGF = os.environ.get('B6_LOG') or ''
PORT = int(os.environ.get('B6_PORT') or 9341)
if not 9341 <= PORT <= 9349: sys.exit('埠只能用 9341–9349')
if OUT: os.makedirs(OUT, exist_ok=True)
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra) if extra != '' and not cond else ''), flush=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
socketserver.ThreadingTCPServer.allow_reuse_address = True
srv = socketserver.ThreadingTCPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=ROOT)); srv.daemon_threads = True
BASE = 'http://127.0.0.1:%d' % PORT
threading.Thread(target=srv.serve_forever, daemon=True).start()

# ── 假資料（全部虛構）──
PEOPLE = [('測試甲', 'T01', True, 88, 42000, 3120), ('測試乙', 'T02', True, 86.5, 39000, 2890), ('測試丙', 'T03', False, 64, 12544, 620), ('測試丁', 'T04', False, 72.5, 14700, 700)]
MASTER = [{'emp_id': p[1], 'name': p[0], 'is_full_time': 'true' if p[2] else 'false', 'wage': 0 if p[2] else 196, 'base': p[4] if p[2] else 0, 'ot_rate': '', 'skill_allow': 0, 'job_allow': 0, 'night_allow': 0, 'mgr_allow': 0,
           'attend_cap': 0, 'meal_allow': '', 'gap_rate': 0, 'labor_ins': 955, 'health_ins': 592, 'health_dep': '', 'group_ins': 0, 'pension': 0, 'dormitory': 0, 'co_labor': 0, 'co_health': 0, 'co_pension': 0,
           'yearend_months': 1, 'hire_date': '2023-01-15', 'leave_date': '', 'active': 'true', 'store': 'DEMO1'} for p in PEOPLE]
SHEET1, SHEET2 = 'DEMO-SHEET-ID-FAKE-AAAA-1111', 'DEMO-SHEET-ID-FAKE-BBBB-2222'
STORES0 = [
    {'code': 'DEMO1', 'name': '示範一店', 'clock_ss_id': '', 'dzy_node': 'demo-node-1', 'emp_prefix': 'D1-', 'active': 'true', 'sort': 1, 'support_group': 'demo', 'brand': 'sxl', 'brand_en': 'Demo One', 'logo': 'demo-logo.png'},
    {'code': 'DEMO2', 'name': '示範二店', 'clock_ss_id': SHEET1, 'dzy_node': 'demo-node-2', 'emp_prefix': 'D2-', 'active': 'true', 'sort': 2, 'support_group': 'demo', 'brand': 'mzt'},
    {'code': 'DEMO3', 'name': '示範三店', 'clock_ss_id': SHEET2, 'dzy_node': '', 'emp_prefix': 'D3-', 'active': 'false', 'sort': 3, 'support_group': '*', 'brand': 'sxl'},
]
BONUS0 = [{'emp_id': 'T01', 'bonus_type': 'sales', 'label': '業績獎金', 'amount': 2000, 'memo': '12 月達標'}, {'emp_id': 'T02', 'bonus_type': 'sales', 'label': '業績獎金', 'amount': 1500, 'memo': '12 月達標'},
          {'emp_id': 'T03', 'bonus_type': 'perf', 'label': '績效獎金', 'amount': 1000, 'memo': ''}, {'emp_id': 'T04', 'bonus_type': 'project', 'label': '專案獎金', 'amount': 1000, 'memo': '介紹新同仁'}]
CONFIG = {'daily_hours': 8, 'leave_div_days': 30, 'leave_div_hours': 8, 'late_div_days': 30, 'late_div_hours': 8, 'meal_min_hours': 6, 'payday': 5, 'yearend_months': 1}
HOLS = [{'ym': '2026-12', 'red_days': 8, 'dates': '', 'note': ''}, {'ym': '2026-11', 'red_days': 9, 'dates': '', 'note': ''}]
ASOF = {'as_of': '2026-12-15', 'days_elapsed': 15, 'days_in_month': 31, 'run_at': '2026-12-16T01:00:00.000Z', 'unapproved': []}
OPITEMS = [{'ts': '2026-12-05T09:00:00+08:00', 'ym': '2026-11', 'store': 'DEMO1', 'action': 'lock', 'operator': '測試主管（demo01）（管理系統）', 'reason': '', 'detail': ''},
           {'ts': '2026-12-04T15:20:00+08:00', 'ym': '2026-12', 'store': 'DEMO2', 'action': 'unlock', 'operator': '測試會計（demo02）（管理系統）', 'reason': '補登一筆請假', 'detail': ''},
           {'ts': '2026-12-02T03:00:00+08:00', 'ym': '', 'store': '', 'action': 'holiday_sync', 'operator': 'auto', 'reason': '國定假日同步', 'detail': ''}]
def att_days():
    days = []
    for d in range(1, 32):
        wd = ['日', '一', '二', '三', '四', '五', '六'][(d + 1) % 7]   # 2026-12-01 是週二
        work = wd not in ('六', '日')
        days.append({'date': '2026-12-%02d' % d, 'weekday': wd, 'segments': [{'in': '09:00', 'out': '18:00'}] if work else [], 'invalid': [], 'approved': work, 'periods': '09:00-18:00' if work else '',
                     'approved_hours': 8 if work else None, 'status_text': '', 'manager': '測試主管', 'leave': [], 'leave_hours': 0})
    return days
ATTX = {'ok': True, 'store': 'DEMO2', 'store_name': '示範二店', 'ym': '2026-12', 'generated_at': '2026-12-23T10:00:00',
        'employees': [{'emp_id': p[1], 'name': p[0], 'active': True, 'days': att_days(), 'totals': {'approved_hours': 176, 'leave_hours': 0, 'work_days': 22, 'pending_days': 0}} for p in PEOPLE[:2]]}

STATE = {'stores': copy.deepcopy(STORES0), 'bonus': copy.deepcopy(BONUS0), 'nostore': False}
CALLS = []
def reset_state(nostore=False):
    STATE['stores'] = [] if nostore else copy.deepcopy(STORES0); STATE['bonus'] = copy.deepcopy(BONUS0); STATE['nostore'] = nostore; del CALLS[:]
def results_for(scale):
    return [{'emp_id': p[1], 'name': p[0], 'is_full_time': p[2], 'ratio': 1, 'gross': round(p[4] * scale), 'deduction': p[5], 'net': round(p[4] * scale) - p[5], 'total_hours': p[3], 'support_hours': 0,
             'surplus_hours': 2.8 if p[2] else None, 'ot_paid_hours': None, 'base_hours': 176 if p[2] else None, 'ot_info': {'ot_h': 0, 'missing': []}, 'earn': [], 'ded': [], 'pt_attend': None} for p in PEOPLE]
def trend():
    months = []
    for i, ymv in enumerate(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']):
        months.append({'ym': ymv, 'has': i < 5, 'total_cost': 150000 + i * 4000, 'salary_cost': 120000 + i * 3000, 'company_cost': 30000 + i * 1000, 'overtime': 6000 + i * 300, 'overtime_local': 6000 + i * 300, 'overtime_support': 0,
                       'bonus': 5500, 'people': 4, 'ft': 2, 'pt': 2, 'hours': 311, 'avg_net': 28000 + i * 300, 'avg_hours': 77.8, 'ot_ratio': 5.1, 'ot_ratio_local': 5.1, 'status': 'final'})
    return months
def backend(bd):
    a = bd.get('action'); ymv = bd.get('ym') or '2026-12'
    rec = {k: v for k, v in bd.items() if k not in ('admin_key', 'action')}
    CALLS.append({'action': a, 'body': rec})
    stores = STATE['stores']; stv = bd.get('store') or (stores[0]['code'] if stores else '')
    if a == 'payroll_master_get': return {'ok': True, 'master': MASTER, 'config': CONFIG, 'stores': stores, 'holidays': HOLS, 'scope': '*'}
    if a == 'payroll_store_get': return {'ok': True, 'stores': stores}
    if a == 'payroll_month':
        return {'ok': True, 'ym': ymv, 'store': stv, 'inputs': {}, 'att_fmt': 2, 'bonuses': copy.deepcopy(STATE['bonus']), 'annual': {}, 'master': MASTER, 'config': CONFIG, 'holidays': HOLS, 'stores': stores, 'has_clock': True,
                'ot_period': {}, 'same_name': [], 'roster_mismatch': [], 'run': {'status': 'draft', 'results': results_for(1), 'fp': 'fp'}, 'asof': ASOF, 'hol_emp': [], 'config_src': {}}
    if a == 'payroll_trend': return {'ok': True, 'months': trend()}
    if a == 'payroll_audit_get': return {'ok': True, 'items': OPITEMS, 'truncated': False}
    if a == 'payroll_attendance_export': return ATTX
    if a == 'payroll_dzy_staff': return {'ok': True, 'store': stv, 'staff': [], 'ids': {}}
    if a == 'payroll_bank_get': return {'ok': True, 'rows': []}
    if a == 'payroll_bonus_set': return {'ok': True, 'count': len(bd.get('bonuses') or [])}
    if a == 'payroll_store_set': return {'ok': True, 'count': len(bd.get('stores') or [])}
    if a == 'payroll_master_set': return {'ok': True, 'autosync': {'added': [], 'changed': [], 'flags': [], 'recent': []}}
    return {'ok': True}

HOST = """<!doctype html><meta charset=utf-8><body style="margin:0"><iframe id=f style="border:0;display:block"></iframe>
<script>
const Q=new URLSearchParams(location.search), W=+Q.get('w'), P=Q.get('p')||'bonus', f=document.getElementById('f');
f.style.width=W+'px'; f.style.height='1500px'; f.src='/payroll.html?embed=dzy&ui=new';
const ALL=['dash','group','emp','cfg','punch','att','bonus','run','slip','export','attexp','oplog','guide'];
function nav(p){ f.contentWindow.postMessage({type:'dzy-payroll-nav',v:1,p},location.origin); }
window.addEventListener('message',async e=>{
  const d=e.data||{}; if(e.source!==f.contentWindow) return;
  if(d.type==='dzy-payroll-ready'){ if(d.steps===1) f.contentWindow.postMessage({type:'dzy-payroll-steps',v:1,can:ALL},location.origin); nav(P); }
  if(d.type==='dzy-payroll-call'){ const r=await fetch('/__api',{method:'POST',body:JSON.stringify(Object.assign({action:d.action},d.body))}).then(r=>r.json());
    f.contentWindow.postMessage({type:'dzy-payroll-result',v:1,id:d.id,result:r},location.origin); }
  if(d.type==='dzy-payroll-go'&&ALL.indexOf(d.p)>=0) nav(d.p);
});
</script>"""
# 攔下匯出：XLSX 換成假的（記下每個工作表的內容與檔名），window.print 記下列印當下 body 的 class 與出勤表的文字
INIT = """
window.__xl=[]; window.__printed=[];
window.XLSX={utils:{book_new:()=>({sheets:[]}),aoa_to_sheet:a=>({aoa:a}),book_append_sheet:(wb,ws,name)=>wb.sheets.push({name,aoa:ws.aoa})},writeFile:(wb,fn)=>window.__xl.push({fn,sheets:wb.sheets})};
window.print=()=>{ const b=document.getElementById('axBody'); window.__printed.push({cls:document.body.className,text:b?b.innerText:'',html_len:b?b.innerHTML.length:0}); };
"""
WIDTHS = [(1166, '1384'), (390, '390'), (375, '375'), (320, '320')]   # 嵌在管理系統時 iframe 比視窗窄一個側欄（1384 視窗 → iframe 1166）；手機沒有側欄
OVER = "()=>({doc:document.documentElement.scrollWidth<=document.documentElement.clientWidth, sw:document.documentElement.scrollWidth, cw:document.documentElement.clientWidth})"
LOG = {}

try:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = getattr(pw, os.environ.get('E2E_BROWSER', 'chromium')).launch()
        def open_page(w, p, mode='embed', nostore=False, h=1500):
            reset_state(nostore)
            ctx = b.new_context(viewport={'width': w if mode == 'solo' else max(w, 320), 'height': h}, locale='zh-TW'); pg = ctx.new_page()
            pg.on('dialog', lambda d: d.accept())
            errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
            ctx.add_init_script(INIT)
            pg.route('**/__host.html*', lambda route: route.fulfill(status=200, content_type='text/html', body=HOST))
            pg.route('**/__api', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps(backend(json.loads(route.request.post_data or '{}')))))
            if mode == 'solo':
                def solo(route):
                    if route.request.method == 'POST': route.fulfill(status=200, content_type='application/json', body=json.dumps(backend(json.loads(route.request.post_data or '{}'))))
                    else: route.continue_()
                pg.route(lambda u: u.rstrip('/') == BASE, solo)
                pg.goto(BASE + '/payroll.html?k=demo&store=' + ('' if nostore else 'DEMO1'), wait_until='networkidle'); pg.wait_for_timeout(1500)
                fr = pg.main_frame
                fr.evaluate("(p)=>{ const b=document.querySelector('#nav button[data-p=\"'+p+'\"]'); if(b) b.click(); }", p)
            else:
                pg.goto(BASE + '/__host.html?w=%d&p=%s' % (w, p), wait_until='networkidle'); pg.wait_for_timeout(1800)
                fr = [x for x in pg.frames if 'payroll.html' in x.url][0]
            pg.wait_for_timeout(1200)
            return pg, fr, errs
        def shot(pg, name, sub=''):
            if not OUT: return
            d = os.path.join(OUT, sub) if sub else OUT
            os.makedirs(d, exist_ok=True); pg.screenshot(path=os.path.join(d, name), full_page=True)
        tag = lambda mode: '' if mode == 'embed' else '_獨立開啟'

        # ═══ 1 每個改到的頁：四種寬度截圖＋橫向捲動 ═══
        PAGES = [('bonus', '6獎金登記'), ('cfg', '7參數設定'), ('attexp', '8出勤紀錄表'), ('oplog', '9操作紀錄'), ('dash', '10儀表板')]
        for p, nm in PAGES:
            for w, lab in WIDTHS:
                pg, fr, errs = open_page(w, p)
                if p == 'cfg': fr.evaluate("document.getElementById('storeCard').scrollIntoView()")
                m = fr.evaluate(OVER); LOG['over_%s_%s' % (p, lab)] = m['doc']
                if not BEFORE: ok('%s 嵌入 %s：沒有橫向捲動' % (nm, lab), m['doc'] and pg.evaluate(OVER)['doc'], m)
                shot(pg, '%s_%s.png' % (nm, lab), '改版前' if BEFORE else '')
                ok('無錯誤 %s %s' % (nm, lab), not errs, errs[:3]) if not BEFORE else None
                pg.context.close()
            for w, lab in [(1384, '1384'), (390, '390')]:
                pg, fr, errs = open_page(w, p, 'solo')
                if p == 'cfg': fr.evaluate("document.getElementById('storeCard').scrollIntoView()")
                m = fr.evaluate(OVER); LOG['over_solo_%s_%s' % (p, lab)] = m['doc']
                if not BEFORE: ok('%s 獨立開啟 %s：沒有橫向捲動' % (nm, lab), m['doc'], m)
                shot(pg, '%s_%s_獨立開啟.png' % (nm, lab), '改版前' if BEFORE else '')
                pg.context.close()
        # 門市表展開＋顯示試算表 ID 的樣子（只有改版後有這兩個狀態；改版前拍同一區當對照）
        for w, lab in WIDTHS:
            pg, fr, errs = open_page(w, 'cfg')
            if fr.locator('.st-more').count():
                fr.locator('.st-more').first.click(); fr.locator('.st-ssbtn').first.click(); pg.wait_for_timeout(200)
                fr.evaluate("document.getElementById('storeCard').scrollIntoView()")
                m = fr.evaluate(OVER)
                if not BEFORE: ok('7 門市表展開並顯示試算表 ID %s：沒有橫向捲動' % lab, m['doc'], m)
                shot(pg, '7參數設定_展開_%s.png' % lab)
            pg.context.close()

        # ═══ 2 獎金登記：請求不變＋畫面 ═══
        def bonus_save(fr, pg):
            del CALLS[:]; fr.click('#saveBonusBtn'); pg.wait_for_timeout(1200)
            return [c for c in CALLS if c['action'] in ('payroll_bonus_set',)]
        for mode in ('embed', 'solo'):
            pg, fr, errs = open_page(1166 if mode == 'embed' else 1384, 'bonus', mode)
            if not BEFORE:
                m = fr.evaluate("""()=>{ const r=e=>e.getBoundingClientRect(); const ids=['bnWho','bnType','bnLabel','bnAmt'].map(i=>r(document.getElementById(i))); const btn=r(document.querySelector('.bn-add .btn'));
                  return {tops:Math.max(...ids.map(x=>x.top),btn.top)-Math.min(...ids.map(x=>x.top),btn.top), hs:ids.map(x=>Math.round(x.height)).concat([Math.round(btn.height)]), btnRight:btn.left>ids[3].left,
                          tool:document.getElementById('bnTool').textContent, total:document.getElementById('bnTotal')&&document.getElementById('bnTotal').textContent}; }""")
                ok('6 %s 電腦：四個欄位與「加入」同一排、等高' % mode, m['tops'] <= 2 and max(m['hs']) - min(m['hs']) <= 1 and m['btnRight'], m)
                ok('6 %s 工具列「本月 4 筆・共 5,500 元」、表尾合計一致' % mode, m['tool'] == '本月 4 筆・共 5,500 元' and m['total'] == '5,500', m)
            LOG['bonus_add_%s' % mode] = None
            fr.select_option('#bnWho', 'T02'); fr.select_option('#bnType', 'perf'); fr.fill('#bnLabel', '測試加一筆'); fr.fill('#bnAmt', '777'); fr.click('.bn-add .btn, button[onclick="addBonus()"]'); pg.wait_for_timeout(300)
            if not BEFORE: ok('6 %s 加入一筆後工具列「本月 5 筆・共 6,277 元」' % mode, fr.evaluate("document.getElementById('bnTool').textContent") == '本月 5 筆・共 6,277 元', fr.evaluate("document.getElementById('bnTool').textContent"))
            LOG['bonus_add_%s' % mode] = bonus_save(fr, pg)
            pg.context.close()
            pg, fr, errs = open_page(1166 if mode == 'embed' else 1384, 'bonus', mode)
            fr.locator('#bonusList tbody tr').first.locator('button', has_text='移除').click(); pg.wait_for_timeout(300)
            if not BEFORE: ok('6 %s 移除一筆後工具列「本月 3 筆・共 3,500 元」' % mode, fr.evaluate("document.getElementById('bnTool').textContent") == '本月 3 筆・共 3,500 元', fr.evaluate("document.getElementById('bnTool').textContent"))
            LOG['bonus_remove_%s' % mode] = bonus_save(fr, pg)
            pg.context.close()
            pg, fr, errs = open_page(1166 if mode == 'embed' else 1384, 'bonus', mode)
            amt = fr.locator('#bonusList tbody tr').nth(1).locator('input[type=number]'); amt.fill('2500'); amt.press('Tab'); pg.wait_for_timeout(200)
            if not BEFORE: ok('6 %s 金額欄改數字後工具列跟著算（本月 4 筆・共 6,500 元）' % mode, fr.evaluate("document.getElementById('bnTool').textContent") == '本月 4 筆・共 6,500 元', fr.evaluate("document.getElementById('bnTool').textContent"))
            LOG['bonus_edit_%s' % mode] = bonus_save(fr, pg)
            pg.context.close()
        for w, lab in WIDTHS[1:]:   # 手機：加一筆表單放得下、沒有欄位被切掉
            pg, fr, errs = open_page(w, 'bonus')
            if not BEFORE:
                m = fr.evaluate("()=>{ const r=e=>e.getBoundingClientRect(); const box=r(document.querySelector('.bn-addbox')); return ['bnWho','bnType','bnLabel','bnAmt'].map(i=>r(document.getElementById(i))).every(x=>x.left>=box.left-1&&x.right<=box.right+1&&x.width>60); }")
                ok('6 手機 %s：四個欄位都在表單框內、有寬度' % lab, m)
            pg.context.close()

        # ═══ 3 門市設定：請求不變＋畫面 ═══
        SFK = ['code', 'name', 'clock_ss_id', 'dzy_node', 'emp_prefix', 'sort', 'support_group']
        LABEL = {'code': '門市代碼', 'clock_ss_id': '打卡試算表 ID', 'dzy_node': 'dzy 節點', 'emp_prefix': '編號前綴', 'support_group': '支援同組'}
        def store_input(fr, i, key):
            if fr.locator('#storeTbl .st-grp').count():
                g = fr.locator('#storeTbl .st-grp').nth(i)
                if key == 'name': return g.locator('.st-nm input')
                if key == 'sort': return g.locator('.st-so input')
                if g.locator('tr.st-det[hidden]').count(): g.locator('.st-more').click()
                if key == 'clock_ss_id' and g.locator('.st-ss.masked').count(): g.locator('.st-ssbtn').click()
                return g.locator('[aria-label="%s"]' % LABEL[key])
            return fr.locator('#storeTbl tbody tr').nth(i).locator('td').nth(SFK.index(key)).locator('input')
        def store_active(fr, i):
            return fr.locator('#storeTbl .st-grp').nth(i).locator('.st-sw input') if fr.locator('#storeTbl .st-grp').count() else fr.locator('#storeTbl tbody tr').nth(i).locator('input[type=checkbox]')
        def store_save(fr, pg):
            del CALLS[:]; fr.click('#saveStoreBtn'); pg.wait_for_timeout(1000)
            return [c for c in CALLS if c['action'] == 'payroll_store_set']
        def edit(loc, v): loc.fill(v); loc.press('Tab'); loc.page.wait_for_timeout(100)
        SC = [('改名稱（常改欄位）', lambda fr: edit(store_input(fr, 1, 'name'), '示範二店（改名）')),
              ('停用一家＋改順序（常改欄位）', lambda fr: (store_active(fr, 0).click(), edit(store_input(fr, 0, 'sort'), '9'))),
              ('改收起來的欄位：編號前綴＋dzy 節點', lambda fr: (edit(store_input(fr, 1, 'emp_prefix'), 'ZZ-'), edit(store_input(fr, 2, 'dzy_node'), 'demo-node-3'))),
              ('改打卡試算表 ID', lambda fr: edit(store_input(fr, 1, 'clock_ss_id'), 'DEMO-SHEET-ID-FAKE-CCCC-3333')),
              ('改品牌', lambda fr: fr.locator('#storeTbl select').nth(0).select_option('mzt')),
              ('清空打卡試算表 ID', lambda fr: edit(store_input(fr, 2, 'clock_ss_id'), '')),
              ('什麼都不改直接存檔', lambda fr: None)]
        for mode in ('embed', 'solo'):
            for si, (nm, act) in enumerate(SC):
                pg, fr, errs = open_page(1166 if mode == 'embed' else 1384, 'cfg', mode)
                act(fr); LOG['store_%s_%d_%s' % (mode, si, nm)] = store_save(fr, pg)
                pg.context.close()
        # 新增門市（新列帶出展開）
        pg, fr, errs = open_page(1166, 'cfg')
        fr.click('button[onclick="addStoreRow()"]'); pg.wait_for_timeout(200)
        n = fr.locator('#storeTbl tbody tr').count() if not fr.locator('#storeTbl .st-grp').count() else fr.locator('#storeTbl .st-grp').count()
        edit(store_input(fr, 3, 'code'), 'DEMO4'); edit(store_input(fr, 3, 'name'), '示範四店')
        LOG['store_embed_new_row'] = store_save(fr, pg)
        if not BEFORE: ok('7 新增門市：新列直接展開、代碼可填（共 %d 列）' % n, n >= 4)
        pg.context.close()
        if not BEFORE:
            pg, fr, errs = open_page(1166, 'cfg')
            m = fr.evaluate("""()=>{ const c=document.getElementById('storeCard'); const t=document.getElementById('storeTbl'); const sc=t.parentNode;
              const vis=e=>e&&e.offsetParent!==null; const heads=[...t.querySelectorAll('thead th')].filter(vis).map(x=>x.textContent.trim()).filter(Boolean);
              return {txt:c.innerText, heads, detHidden:[...t.querySelectorAll('tr.st-det')].every(x=>!vis(x)), fit:sc.scrollWidth<=sc.clientWidth+1, rows:t.querySelectorAll('tr.st-main').length, inputs:[...t.querySelectorAll('input[type=text],input[type=number]')].filter(vis).length}; }""")
            ok('7 門市表電腦版只留門市、狀態、順序、品牌、打卡來源（不用左右捲）', m['heads'] == ['門市', '狀態', '順序', '品牌', '打卡來源'] and m['fit'] and m['detHidden'], m['heads'])
            ok('7 試算表 ID 預設不露出（頁面文字找不到任何一段 ID）', SHEET1 not in m['txt'] and SHEET2 not in m['txt'] and 'DEMO-SHEET' not in m['txt'], '')
            fr.locator('.st-more').nth(1).click(); fr.locator('.st-ssbtn').nth(1).click(); pg.wait_for_timeout(150)
            v = fr.evaluate("(()=>{ const i=document.querySelectorAll('.st-ss input')[1]; return {vis:i.offsetParent!==null, val:i.value}; })()")
            ok('7 按「顯示／修改」才看得到輸入框、值是原本的', v['vis'] and v['val'] == SHEET1, v['vis'])
            fr.locator('.st-ssbtn').nth(1).click(); pg.wait_for_timeout(100)
            ok('7 再按一次「隱藏」又遮住、遮住的字只有結尾 4 碼', fr.evaluate("(()=>{ const w=document.querySelectorAll('.st-ss')[1]; return w.classList.contains('masked')&&/^已設定・結尾 1111$/.test(w.querySelector('.st-mask').textContent.trim()); })()"))
            pg.context.close()
            for w, lab in WIDTHS[1:]:
                pg, fr, errs = open_page(w, 'cfg')
                m = fr.evaluate("()=>{ const t=document.getElementById('storeTbl'); return {fit:t.parentNode.scrollWidth<=t.parentNode.clientWidth+1, inputsFit:[...t.querySelectorAll('tr.st-main input,tr.st-main select')].filter(e=>e.offsetParent).every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=document.documentElement.clientWidth+1;})}; }")
                ok('7 手機 %s：門市列一張卡、欄位都在畫面內、不用左右捲' % lab, m['fit'] and m['inputsFit'], m)
                pg.context.close()

        # ═══ 3b 門市表重畫不丟狀態（2026-12-23 追加）：顯示試算表 ID、展開更多設定，移除／新增別列後仍在；離開分頁回來全部遮住 ═══
        def st_state(fr):   # 每列：{shown:輸入框是否可見, open:更多設定是否展開, id:輸入框裡的字}
            return fr.evaluate("""()=>[...document.querySelectorAll('#storeTbl .st-grp')].map(g=>{ const w=g.querySelector('.st-ss'), i=w.querySelector('input'), d=g.querySelector('tr.st-det');
                return {shown:!w.classList.contains('masked')&&i.offsetParent!==null, open:!d.hidden, id:i.value, btn:w.querySelector('.st-ssbtn').textContent.trim(), nm:g.querySelector('.st-nm input').value}; })""")
        def st_open_show(fr, i):
            g = fr.locator('#storeTbl .st-grp').nth(i)
            if g.locator('tr.st-det[hidden]').count(): g.locator('.st-more').click()
            g.locator('.st-ssbtn').click()
        def st_rm(fr, i): fr.locator('#storeTbl .st-grp').nth(i).locator('.st-rm button').click()
        visible = "()=>document.getElementById('storeCard').innerText"
        def chk(name, cond, extra=''):   # 舊版對照模式（BEFORE）：照樣執行並印出實際結果，但不算過／不過（舊版本來就不保留顯示狀態）；新版照常斷言
            if BEFORE: print('· 舊版對照 ' + name + '：' + ('與新版預期相同' if cond else '與新版預期不同（修前行為）') + ('' if cond or extra == '' else '  ' + str(extra)), flush=True)
            else: ok(name, cond, extra)
        if not BEFORE:
            # (1) 第 2 家按顯示→移除第 1 家→原第 2 家（現在是第 1 列）仍顯示，沒有別家被打開
            pg, fr, errs = open_page(1166, 'cfg'); st_open_show(fr, 1); st_rm(fr, 0); pg.wait_for_timeout(150)
            S = st_state(fr)
            ok('7b (1) 第 2 家按顯示→移除第 1 家：原第 2 家仍顯示、值沒變、只有它顯示', len(S) == 2 and S[0]['nm'] == '示範二店' and S[0]['shown'] and S[0]['id'] == SHEET1 and not S[1]['shown'], S)
            ok('7b (1) 原第 3 家的 ID 沒被露出（遮住時畫面文字不含）', SHEET2 not in fr.evaluate(visible), '')
            pg.context.close()
            # (2) 第 1 家按顯示→移除第 1 家→沒有任何一家是顯示
            pg, fr, errs = open_page(1166, 'cfg'); st_open_show(fr, 0); st_rm(fr, 0); pg.wait_for_timeout(150)
            S = st_state(fr)
            ok('7b (2) 第 1 家按顯示→移除第 1 家：剩下兩家全部遮住', len(S) == 2 and not any(x['shown'] for x in S) and all(x['btn'] == '顯示／修改' for x in S), S)
            t = fr.evaluate(visible)
            ok('7b (2) 畫面文字不含任何完整 ID', SHEET1 not in t and SHEET2 not in t and 'DEMO-SHEET' not in t, '')
            pg.context.close()
            # (3) 第 2 家按顯示並打字（不離開欄位）→ 用程式呼叫 addStoreRow（不經滑鼠、不會觸發 blur）新增一家 → 字還在，存檔 payload 含新值
            pg, fr, errs = open_page(1166, 'cfg'); st_open_show(fr, 1)
            inp = fr.locator('#storeTbl .st-grp').nth(1).locator('.st-ss input'); inp.click(); inp.fill('DEMO-SHEET-ID-FAKE-TYPED-9999')
            fr.evaluate("addStoreRow()"); pg.wait_for_timeout(150)
            S = st_state(fr)
            ok('7b (3) 打字不離開欄位時新增一家：字還在輸入框、仍是顯示、新列在最後', len(S) == 4 and S[1]['shown'] and S[1]['id'] == 'DEMO-SHEET-ID-FAKE-TYPED-9999' and not S[0]['shown'] and not S[2]['shown'], S)
            ok('7b (3) 「打卡來源」小標籤與資料一致（第 2 家已設定）', fr.evaluate("document.querySelectorAll('#storeTbl .st-src')[1].textContent.trim()") == '已設定')
            edit(store_input(fr, 3, 'code'), 'DEMO4'); edit(store_input(fr, 3, 'name'), '示範四店')
            calls = store_save(fr, pg)
            sent = (calls[0]['body']['stores'] if calls else [])
            ok('7b (3) 存檔 payload 含剛打的新值、其他店的 ID 不變', len(sent) == 4 and sent[1].get('clock_ss_id') == 'DEMO-SHEET-ID-FAKE-TYPED-9999' and sent[2].get('clock_ss_id') == SHEET2 and sent[0].get('clock_ss_id') == '', [x.get('clock_ss_id') for x in sent])
            pg.context.close()
        # (3b) 打字後直接移除別列（程式呼叫，不經 blur）：字也要留住。舊版對照（B6_ROOT）下也會跑：只印實際結果、不算過不過
        pg, fr, errs = open_page(1166, 'cfg'); st_open_show(fr, 2)
        inp = fr.locator('#storeTbl .st-grp').nth(2).locator('.st-ss input'); inp.click(); inp.fill('DEMO-SHEET-ID-FAKE-TYPED-8888')
        fr.evaluate("STORE_LIST.splice(0,1);renderStores()"); pg.wait_for_timeout(150)
        S = st_state(fr)
        chk('7b (3b) 打字不離開欄位時移除第 1 家：字還在、仍顯示（移到第 2 列）', len(S) == 2 and S[1]['shown'] and S[1]['id'] == 'DEMO-SHEET-ID-FAKE-TYPED-8888' and not S[0]['shown'], S)
        calls = store_save(fr, pg); sent = (calls[0]['body']['stores'] if calls else [])
        chk('7b (3b) 存檔 payload：剩兩家，第 2 家是新值', len(sent) == 2 and sent[1].get('clock_ss_id') == 'DEMO-SHEET-ID-FAKE-TYPED-8888' and sent[0].get('clock_ss_id') == SHEET1, [x.get('clock_ss_id') for x in sent])
        pg.context.close()
        if not BEFORE:
            # (4) 展開「更多設定」後移除別家店，展開狀態保留（沒展開的仍收著）
            pg, fr, errs = open_page(1166, 'cfg'); fr.locator('#storeTbl .st-grp').nth(2).locator('.st-more').click(); st_rm(fr, 0); pg.wait_for_timeout(150)
            S = st_state(fr)
            ok('7b (4) 展開第 3 家後移除第 1 家：第 3 家（現第 2 列）仍展開、另一家仍收起', len(S) == 2 and S[1]['open'] and not S[0]['open'] and S[1]['nm'] == '示範三店', S)
            fr.locator('#storeTbl .st-grp').nth(1).locator('.st-more').click(); fr.evaluate("addStoreRow()"); pg.wait_for_timeout(150)
            S = st_state(fr)
            ok('7b (4) 收起後新增一家：收起的仍收起、新列展開', len(S) == 3 and not S[1]['open'] and S[2]['open'], S)
            pg.context.close()
            # (5) 切到別的分頁再回來：全部遮住（含輸入框裡打了字沒離開的情況，字保留在資料裡）
            pg, fr, errs = open_page(1166, 'cfg'); st_open_show(fr, 0); st_open_show(fr, 1)
            fr.evaluate("document.querySelector('#nav button[data-p=\"bonus\"]').click()"); pg.wait_for_timeout(150)
            fr.evaluate("document.querySelector('#nav button[data-p=\"cfg\"]').click()"); pg.wait_for_timeout(150)
            S = st_state(fr)
            ok('7b (5) 切到別的分頁再回來：全部遮住、按鈕字樣回「顯示／修改」、值沒變', len(S) == 3 and not any(x['shown'] for x in S) and all(x['btn'] == '顯示／修改' for x in S) and S[1]['id'] == SHEET1, S)
            ok('7b (5) 回來後畫面文字不含完整 ID', 'DEMO-SHEET' not in fr.evaluate(visible), '')
            ok('7b (5) 再按顯示仍可看到、且是原值', (st_open_show(fr, 1), st_state(fr)[1]['shown'] and st_state(fr)[1]['id'] == SHEET1)[1])
            pg.context.close()
            # (5b) 重讀門市資料（換新物件）：全部遮住
            pg, fr, errs = open_page(1166, 'cfg'); st_open_show(fr, 1)
            fr.evaluate("(async()=>{ const r=await post('payroll_store_get',{}); STORE_LIST=r.stores; renderStores(); })()"); pg.wait_for_timeout(500)
            S = st_state(fr)
            ok('7b (5b) 重新載入門市資料：全部遮住', len(S) == 3 and not any(x['shown'] for x in S), S)
            pg.context.close()
        # (6) 2026-12-24：改值但「沒有 change」就直接切分頁再回來：「打卡來源」小標籤與上方提醒要跟資料一致（#369 的 stSsFlush 寫回資料時要一起換）。舊版對照（B6_ROOT）下也會跑，做法與 (3b) 一致：只印「· 舊版對照 …」實際結果、不算過不過。
        # 為什麼不用 fill()＋click()：fill() 之後去點另一家的輸入框，前一家會失焦、瀏覽器補送 change → stSsSync 當場換掉小標籤，等於只有最後那一家真的走到「沒有 change 就切分頁」這條路（第一版的 (6) 因此幾乎必紅，也只測到一家）。
        # 這裡兩家都改成「直接設輸入框的 value（不聚焦、不點、不送任何事件）」→ 只可能有 flush 寫回；切分頁也用 JS click（不移動焦點）。這樣兩家都確定沒有 change，「還沒切分頁：照舊」才有意義。
        # 兩家先後獨立判斷（各自一個斷言），哪一家沒換一眼看得出來。
        pg, fr, errs = open_page(1166, 'cfg')
        chips = lambda: fr.evaluate("[...document.querySelectorAll('#storeTbl .st-src')].map(e=>e.textContent.trim()+'|'+e.className)")
        warn_txt = lambda: fr.evaluate("(()=>{ const w=document.getElementById('storeWarn'); return w&&w.style.display!=='none'?w.innerText:''; })()")
        ON_, OFF_ = '已設定|tag st-src st-src-on', '未設定|tag st-src st-src-off'
        chk('7b (6) 前置：第 1 家未設定、第 2、3 家已設定、沒有提醒', chips() == [OFF_, ON_, ON_] and warn_txt() == '', chips())
        st_open_show(fr, 0); st_open_show(fr, 1)
        set_quiet = lambda i, v: fr.evaluate("([i,v])=>{ document.querySelectorAll('#storeTbl .st-grp')[i].querySelector('.st-ss input').value=v; }", [i, v])   # 只改 value：不聚焦、不送 input／change 事件
        set_quiet(0, 'DEMO-SHEET-ID-FAKE-TYPED-6001')   # 第 1 家：補上
        set_quiet(1, '')                                # 第 2 家：清空
        chk('7b (6) 還沒切分頁：兩列小標籤照舊（證明 change 真的沒觸發，兩家都一樣）', chips() == [OFF_, ON_, ON_], chips())
        fr.evaluate("document.querySelector('#nav button[data-p=\"bonus\"]').click()"); pg.wait_for_timeout(150)
        fr.evaluate("document.querySelector('#nav button[data-p=\"cfg\"]').click()"); pg.wait_for_timeout(150)
        c6 = chips()
        chk('7b (6) 切走再回來：第 1 家（補上）小標籤「已設定」、文字與樣式都對', c6[:1] == [ON_], c6)
        chk('7b (6) 切走再回來：第 2 家（清空）小標籤「未設定」、文字與樣式都對；第 3 家不變', c6[1:] == [OFF_, ON_], c6)
        chk('7b (6) 上方提醒列出第 2 家（沒填）、不含第 1、3 家', '示範二店' in warn_txt() and '示範一店' not in warn_txt() and '示範三店' not in warn_txt(), warn_txt())
        S = st_state(fr)
        chk('7b (6) 回來後全部遮住、畫面文字不含完整 ID（遮住行為沒變）', len(S) == 3 and not any(x['shown'] for x in S) and 'DEMO-SHEET' not in fr.evaluate(visible), S)
        calls = store_save(fr, pg); sent = (calls[0]['body']['stores'] if calls else [])
        chk('7b (6) 存檔 payload：第 1 家是剛補的值、第 2 家空白、第 3 家不變', len(sent) == 3 and sent[0].get('clock_ss_id') == 'DEMO-SHEET-ID-FAKE-TYPED-6001' and sent[1].get('clock_ss_id') == '' and sent[2].get('clock_ss_id') == SHEET2, [x.get('clock_ss_id') for x in sent])
        pg.context.close()
        if not BEFORE:
            # 截圖（假資料）：顯示中的第 2 家，新增別家店前後各一張；獨立開啟 1384、手機 390
            if OUT:
                for w, mode, lab in ((1384, 'solo', '1384'), (390, 'solo', '390')):
                    pg, fr, errs = open_page(w, 'cfg', mode); st_open_show(fr, 1); fr.evaluate("document.getElementById('storeCard').scrollIntoView()"); pg.wait_for_timeout(150)
                    shot(pg, '門市表_按顯示第2家_新增前_%s.png' % lab, '重畫保留狀態'); fr.evaluate("addStoreRow()"); pg.wait_for_timeout(200)
                    fr.evaluate("document.getElementById('storeCard').scrollIntoView()"); shot(pg, '門市表_新增別家店後_第2家仍顯示_%s.png' % lab, '重畫保留狀態')
                    pg.context.close()

        # ═══ 4 出勤紀錄表：兩種匯出各按一次 ═══
        for mode in ('embed', 'solo'):
            pg, fr, errs = open_page(1166 if mode == 'embed' else 1384, 'attexp', mode)
            fr.wait_for_function("document.querySelectorAll('#axBody table, #axBody .att-sheet, #axBody > *').length>0", timeout=8000)
            if not BEFORE:
                c = fr.evaluate("()=>({x:getComputedStyle(document.getElementById('axXlsx')).backgroundColor, p:getComputedStyle(document.getElementById('axPdf')).backgroundColor, pc:getComputedStyle(document.getElementById('axPdf')).color})")
                ok('8 %s 匯出出勤 Excel＝主色底（嵌入＝藍、獨立開啟＝品牌色）、匯出出勤 PDF＝白底' % mode, (c['x'] == 'rgb(0, 102, 204)' if mode == 'embed' else c['x'] != 'rgb(255, 255, 255)') and c['p'] == 'rgb(255, 255, 255)' and c['pc'] != 'rgb(255, 255, 255)', c)
                ok('8 %s 兩顆鈕底色不同（不再是同樣重）' % mode, c['x'] != c['p'], c)
            del CALLS[:]; fr.click('#axXlsx'); pg.wait_for_timeout(600)
            LOG['attexp_xlsx_%s' % mode] = {'xl': fr.evaluate('window.__xl'), 'calls': [c['action'] for c in CALLS]}
            del CALLS[:]; fr.click('#axPdf'); pg.wait_for_timeout(600)
            LOG['attexp_pdf_%s' % mode] = {'printed': fr.evaluate('window.__printed'), 'calls': [c['action'] for c in CALLS]}
            pg.context.close()

        # ═══ 5 操作紀錄 ═══
        for mode in ('embed', 'solo'):
            pg, fr, errs = open_page(1166 if mode == 'embed' else 1384, 'oplog', mode)
            fr.wait_for_selector('#olTbl tbody tr', timeout=8000)
            m = fr.evaluate("""()=>{ const r=e=>e.getBoundingClientRect(); const els=[...document.querySelectorAll('#p-oplog .row .fld select, #p-oplog .row .fld input, #p-oplog .row>.btn')];
              const hs=els.map(e=>Math.round(r(e).height*10)/10); const tx=document.querySelector('.ol-ymtxt'); const ym=document.getElementById('olYm');
              const line0=Math.min(...els.map(e=>r(e).top)), l1=els.filter(e=>r(e).top<line0+20), lines=new Set(els.map(e=>Math.round(r(e).top/20))).size;
              const th=[...document.querySelectorAll('#olTbl th')].find(x=>x.textContent==='操作人'); const idx=[...th.parentNode.children].indexOf(th);
              return {hs, lines, tops:Math.max(...l1.map(e=>r(e).bottom))-Math.min(...l1.map(e=>r(e).bottom)), ymtxt:tx&&getComputedStyle(tx).display!=='none'?tx.textContent:'', ymval:ym.value,
                      who:[th,...[...document.querySelectorAll('#olTbl tbody tr')].map(t=>t.children[idx])].map(e=>getComputedStyle(e).textAlign)}; }""")
            LOG['oplog_state_%s' % mode] = {'ymval': m['ymval']}
            if not BEFORE:
                ok('9 %s 篩選列：欄位與按鈕同高（%s）、同一行底邊對齊' % (mode, m['hs']), max(m['hs']) - min(m['hs']) <= 1 and m['tops'] <= 1 and (m['lines'] == 1 or mode == 'solo'), m)   # 嵌在管理系統（iframe 1166）一整排放得下；獨立開啟主區較窄，最後一顆鈕可以掉到下一行
                ok('9 %s 月份空白時寫「全部月份」，欄位值仍是空字串' % mode, m['ymtxt'] == '全部月份' and m['ymval'] == '', m)
                ok('9 %s 操作人欄（表頭與每一列）靠左' % mode, all(x in ('left', 'start') for x in m['who']), m['who'])
                fr.fill('#olYm', '2026-12'); pg.wait_for_timeout(600)
                ok('9 %s 選了月份就不蓋「全部月份」' % mode, fr.evaluate("(()=>{ const t=document.querySelector('.ol-ymtxt'); return getComputedStyle(t).display==='none'; })()"))
                ok('9 %s 選了月份：送出的是 payroll_audit_get 帶 ym' % mode, any(c['action'] == 'payroll_audit_get' and c['body'].get('ym') == '2026-12' for c in CALLS), CALLS[-3:])
            pg.context.close()
        pg, fr, errs = open_page(1166, 'oplog'); fr.wait_for_selector('#olTbl tbody tr', timeout=8000)
        del CALLS[:]; fr.fill('#olYm', '2026-12'); fr.press('#olYm', 'Tab'); pg.wait_for_timeout(600); LOG['oplog_pick_month'] = [c for c in CALLS if c['action'] == 'payroll_audit_get']
        del CALLS[:]; fr.click('#olXlsx'); pg.wait_for_timeout(600); LOG['oplog_xlsx'] = {'xl': fr.evaluate('window.__xl')}
        pg.context.close()

        # ═══ 6 儀表板沒有門市 ═══
        for mode in ('embed', 'solo'):
            pg, fr, errs = open_page(1166 if mode == 'embed' else 1384, 'dash', mode, nostore=True)
            m = fr.evaluate("""()=>{ const vis=e=>e.offsetParent!==null; const p=document.getElementById('p-dash'); const kids=[...p.children].filter(vis);
              return {n:kids.length, txt:kids.map(k=>k.innerText.trim()).join('|'), cards:kids.filter(k=>k.classList.contains('card')).length, store:(window.STORE===undefined?'?':window.STORE)}; }""")
            LOG['dash_nostore_%s' % mode] = {'calls': sorted(set(c['action'] for c in CALLS))}
            if not BEFORE: ok('10 %s 沒選門市：只有一句「先選門市」，沒有三張空卡' % mode, m['n'] == 1 and m['txt'].startswith('先選門市'), m)
            shot(pg, '10儀表板_沒選門市_%s.png' % ('1384' if mode == 'embed' else '1384_獨立開啟'), '改版前' if BEFORE else '')
            pg.context.close()
        for w, lab in WIDTHS[1:]:
            pg, fr, errs = open_page(w, 'dash', 'embed', nostore=True)
            shot(pg, '10儀表板_沒選門市_%s.png' % lab, '改版前' if BEFORE else '')
            if not BEFORE: ok('10 手機 %s 沒選門市：沒有橫向捲動' % lab, fr.evaluate(OVER)['doc'])
            pg.context.close()
        pg, fr, errs = open_page(1166, 'dash')   # 有門市：儀表板照舊
        if not BEFORE: ok('10 有門市時儀表板照舊（磚、趨勢圖都在、沒有「先選門市」）', fr.evaluate("(()=>{ const p=document.getElementById('p-dash'); return !p.classList.contains('no-store')&&document.getElementById('dashStats').children.length>0&&document.getElementById('dashPick').offsetParent===null; })()"))
        pg.context.close()
        b.close()
except Exception as ex:
    import traceback; traceback.print_exc(); ok('腳本沒當掉', False, repr(ex))
finally:
    srv.shutdown()

if LOGF:
    json.dump(LOG, open(LOGF, 'w', encoding='utf-8'), ensure_ascii=False, indent=1, sort_keys=True)
bad = [n for n, c in results if not c]
print('\n%s：%d 項，未過 %d 項' % ('改版前（只留紀錄與截圖）' if BEFORE else '改版後', len(results), len(bad)))
sys.exit(0 if (BEFORE or not bad) else 1)
