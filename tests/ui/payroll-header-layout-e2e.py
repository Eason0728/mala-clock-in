# 薪酬頁頂與進度條的版面守門（2026-12-16 改版第一輪修正）：真的 payroll.html ＋ Chromium，外框頁假裝管理系統（握手：ready → steps → nav），後端用 playwright 攔下來假回（虛構同仁「測試一…」，不連任何正式服務）。
# 用法（repo 根目錄）：/usr/bin/python3 tests/ui/payroll-header-layout-e2e.py
#   本機靜態伺服器綁 127.0.0.1 隨機埠，跑完自己關；不碰別的埠。
# 驗（螢幕上看到的寬度＝iframe 寬；頁面本身有 body zoom 1.25，所以 iframe 1166／1062 是電腦版視窗 1384／1280 扣掉側欄）：
#   1 電腦 1166、1062：頁頂第一行（門市｜‹ 月份 ›｜狀態｜右邊 5 個小連結）一列放完；月份顯示「2026 年 12 月」、原本的月份欄疊在上面透明可點；沒有「門市」字（aria-label 還在）
#   2 進度條八格：每格狀態字一行、不超出格子；八格標題上緣對齊；整頁沒有橫向溢出
#   3 字體特大（fz=3）：允許換列，但整頁仍沒有橫向溢出
#   4 手機 390：薪資計算先列 6 人＋「看全部 N 人 ›」（按了展開全部）；小連結單列可左右滑（不折行）；月中試算黃框一行短句；整頁沒有橫向溢出
#   5 ui-new 配色：表頭與合計列底色 #fafafa；員工設定編輯欄的數字欄（含健保眷屬人數）一律靠右
#   6 上月小字：沒看過上個月不顯示；看過同店上個月才顯示「上月 N」（全部同仁實付加總）
import json, os, sys, threading, http.server, socketserver, functools

ROOT = os.path.abspath(os.environ.get('LAYOUT_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra) if extra != '' and not cond else ''), flush=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT)); srv.daemon_threads = True
BASE = 'http://127.0.0.1:%d' % srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

PEOPLE = [('測試一', 'CF01', True, 85.2, 52000, 4833), ('測試二', 'CF02', True, 88, 43000, 3120), ('測試三', 'CF03', True, 88, 41000, 3010), ('測試四', 'CF04', True, 42.5, 19800, 1450),
          ('測試五', 'CF05', False, 96.5, 19497, 900), ('測試六', 'CF06', False, 64, 12544, 620), ('測試七', 'CF07', True, 80, 38200, 2890), ('測試八', 'CF08', False, 72.5, 14700, 700)]
MASTER = [{'emp_id': p[1], 'name': p[0], 'is_full_time': 'true' if p[2] else 'false', 'wage': 0 if p[2] else 196, 'base': p[4] if p[2] else 0, 'ot_rate': '', 'skill_allow': 0, 'job_allow': 0, 'night_allow': 0, 'mgr_allow': 0,
           'attend_cap': 0, 'meal_allow': '', 'gap_rate': 0, 'labor_ins': 955, 'health_ins': 592, 'health_dep': '' if i else 1, 'group_ins': 0, 'pension': 0, 'dormitory': 0, 'co_labor': 0, 'co_health': 0, 'co_pension': 0,
           'yearend_months': 1, 'hire_date': '2023-01-15', 'leave_date': '', 'active': 'true', 'store': 'CF'} for i, p in enumerate(PEOPLE)]
STORES = [{'code': 'CF', 'name': '中央廚房', 'clock_ss_id': 'demo', 'emp_prefix': 'CF', 'active': 'true', 'support_group': '*'}]
CONFIG = {'daily_hours': 8, 'leave_div_days': 30, 'leave_div_hours': 8, 'late_div_days': 30, 'late_div_hours': 8, 'meal_min_hours': 6, 'payday': 5, 'yearend_months': 1}
def results_for(scale):
    out = []
    for p in PEOPLE:
        net = round(p[4] * scale) - p[5]
        out.append({'emp_id': p[1], 'name': p[0], 'is_full_time': p[2], 'ratio': 1, 'gross': round(p[4] * scale), 'deduction': p[5], 'net': net, 'total_hours': p[3], 'support_hours': 0, 'surplus_hours': 2.8 if p[2] else None,
                    'ot_paid_hours': None, 'base_hours': 176 if p[2] else None, 'ot_info': {'ot_h': 0, 'missing': []}, 'earn': [], 'ded': [], 'pt_attend': None})
    return out
ASOF = {'as_of': '2026-12-15', 'days_elapsed': 15, 'days_in_month': 31, 'run_at': '2026-12-16T01:00:00.000Z', 'unapproved': []}
def backend(bd):
    a = bd.get('action'); ymv = bd.get('ym') or '2026-12'
    if a in ('payroll_master_get',): return {'ok': True, 'master': MASTER, 'config': CONFIG, 'stores': STORES, 'holidays': [{'ym': '2026-12', 'red_days': 8, 'dates': '', 'note': ''}, {'ym': '2026-11', 'red_days': 9, 'dates': '', 'note': ''}], 'scope': '*'}
    if a == 'payroll_month':
        cur = ymv == '2026-12'
        return {'ok': True, 'ym': ymv, 'store': 'CF', 'inputs': {}, 'att_fmt': 2, 'bonuses': [], 'annual': {}, 'master': MASTER, 'config': CONFIG, 'holidays': [{'ym': '2026-12', 'red_days': 8, 'dates': '', 'note': ''}, {'ym': '2026-11', 'red_days': 9, 'dates': '', 'note': ''}],
                'stores': STORES, 'has_clock': True, 'ot_period': {}, 'same_name': [], 'roster_mismatch': [], 'run': {'status': 'draft', 'results': results_for(1 if cur else 1.1), 'fp': 'fp'}, 'asof': ASOF if cur else None, 'hol_emp': [], 'config_src': {}}
    if a == 'payroll_dzy_staff': return {'ok': True, 'store': 'CF', 'staff': [], 'ids': {}}
    if a == 'payroll_bank_get': return {'ok': True, 'rows': []}
    if a == 'payroll_master_set': return {'ok': True, 'autosync': {'added': [], 'changed': [], 'flags': [], 'recent': []}}
    return {'ok': True}

HOST = """<!doctype html><meta charset=utf-8><body style="margin:0"><iframe id=f style="border:0;display:block"></iframe>
<script>
const Q=new URLSearchParams(location.search), W=+Q.get('w'), P=Q.get('p')||'run', FZ=Q.get('fz')||'1', f=document.getElementById('f');
f.style.width=W+'px'; f.style.height='1400px'; f.src='/payroll.html?embed=dzy&ui=new'+(FZ!=='1'?'&fz='+FZ:'');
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

MEAS = """()=>{
 const r=e=>e.getBoundingClientRect(), vis=e=>e&&e.offsetParent!==null;
 const kids=[...document.querySelectorAll('#hdr1 #storeSel, #hdr1 .mstep, #hdr1 .mcur, #hdr1 #lock .tag, #hdr1 .hd-links .hlk')].filter(vis);
 const mids=kids.map(e=>r(e).top+r(e).height/2);
 const bar=document.getElementById('stepBar');
 const smalls=[...document.querySelectorAll('.stp small')].map(s=>({fit:s.scrollWidth<=s.clientWidth+1,h:r(s).height,w:r(s).width,cw:r(s.closest('.stp')).width}));
 const tops=[...new Set([...document.querySelectorAll('.stp b')].map(b=>Math.round(r(b).top)))];
 const lk2=document.getElementById('hdLinks2');
 return {n:kids.length, spread:Math.max.apply(null,mids)-Math.min.apply(null,mids), links:[...document.querySelectorAll('#hdr1 .hd-links .hlk')].filter(vis).length,
   smallsFit:smalls.every(s=>s.fit&&s.w<=s.cw+1), oneLine:new Set(smalls.map(s=>Math.round(s.h))).size===1, titleTops:tops.length,
   barScroll:bar.scrollWidth>bar.clientWidth+1, doc:document.documentElement.scrollWidth<=document.documentElement.clientWidth,
   storeLbl:!!document.querySelector('#hdr1 .hd-store .ml'), storeAria:document.getElementById('storeSel').getAttribute('aria-label'),
   mtxt:document.getElementById('ymTxt').textContent, ymOpacity:getComputedStyle(document.getElementById('ym')).opacity, ymBox:(()=>{const a=r(document.getElementById('ym')),b=r(document.getElementById('ymTxt'));return a.width>=b.width-1&&a.height>=b.height-1;})(),
   mobRows:document.querySelectorAll('#runMob .mr').length, mobShown:[...document.querySelectorAll('#runMob .mr')].filter(vis).length, more:!!document.querySelector('#runMob .mr-more'),
   lk2Wrap:lk2?getComputedStyle(lk2).flexWrap:'', lk2Scroll:lk2?lk2.scrollWidth>lk2.clientWidth:false, lk2H:lk2?r(lk2).height:0,
   asofH:(document.querySelector('.asof-line .asof-row')||{getBoundingClientRect:()=>({height:0})}).getBoundingClientRect().height, asofTxt:(document.querySelector('.asof-line .asof-s')||{innerText:''}).innerText}
}"""

try:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def open_page(w, p='run', fz='1', h=1400):
            ctx = b.new_context(viewport={'width': w, 'height': h}, locale='zh-TW'); pg = ctx.new_page()
            errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
            pg.route('**/__host.html*', lambda route: route.fulfill(status=200, content_type='text/html', body=HOST))
            pg.route('**/__api', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps(backend(json.loads(route.request.post_data or '{}')))))
            pg.goto(BASE + '/__host.html?w=%d&p=%s&fz=%s' % (w, p, fz), wait_until='networkidle'); pg.wait_for_timeout(1800)
            fr = [x for x in pg.frames if 'payroll.html' in x.url][0]
            return pg, fr, errs
        for w in (1166, 1062):
            pg, fr, errs = open_page(w); m = fr.evaluate(MEAS)
            ok('1 iframe %d：頁頂第一行一列放完（%d 個元件、垂直中心差 %.0f）' % (w, m['n'], m['spread']), m['n'] >= 10 and m['spread'] <= 6 and m['links'] == 6, m)   # 6＝5 個小連結＋手冊旁的 ⓘ 提示
            ok('1 iframe %d：月份顯示「2026 年 12 月」、原月份欄疊在上面透明可點、沒有「門市」字（aria-label 還在）' % w, m['mtxt'] == '2026 年 12 月' and m['ymOpacity'] == '0' and m['ymBox'] and not m['storeLbl'] and m['storeAria'] == '門市', m)
            ok('2 iframe %d：狀態字都在一行、沒超出格子、八格標題上緣對齊、無橫向溢出' % w, m['smallsFit'] and m['oneLine'] and m['titleTops'] == 1 and m['doc'], m)
            ok('2 iframe %d：進度條不用捲動就看得到八格' % w, not m['barScroll'], m)
            ok('無錯誤（%d）' % w, not errs, errs[:3]); pg.context.close()
        pg, fr, errs = open_page(1166, fz='3'); m = fr.evaluate(MEAS)
        ok('3 字體特大（fz=3）：允許換列，整頁無橫向溢出', m['doc'] and m['smallsFit'], m); pg.context.close()
        for w in (390, 320):
            pg, fr, errs = open_page(w); m = fr.evaluate(MEAS)
            ok('4 手機 %d：薪資計算先列 6 人＋「看全部 N 人 ›」' % w, m['mobShown'] == 6 and m['more'] and m['mobRows'] == 8, m)
            fr.click('#runMob .mr-more'); pg.wait_for_timeout(200)
            ok('4 手機 %d：按「看全部」展開全部 8 人' % w, fr.evaluate("[...document.querySelectorAll('#runMob .mr')].filter(e=>e.offsetParent!==null).length") == 8)
            ok('4 手機 %d：小連結單列（不折行）、整頁無橫向溢出' % w, m['lk2Wrap'] == 'nowrap' and m['doc'] and m['lk2H'] < 60, m)
            if w == 390:
                ok('4 手機 390：月中試算黃框一行短句「算到 12/15，整月過完才能鎖定」', m['asofTxt'].strip() == '算到 12/15，整月過完才能鎖定' and m['asofH'] < 60, m)
                ok('4 手機 390：全文（怎麼算的）還在展開裡', fr.evaluate("document.querySelector('.asof-full').textContent.includes('正職本薪與津貼照已過天數折算，加班、扣款、計時時數只算主管已核定的。整個月過完後自動改成整月數字，才能鎖定。')"))
            ok('無錯誤（%d）' % w, not errs, errs[:3]); pg.context.close()
        # 5 配色與編輯欄靠右（電腦）
        pg, fr, errs = open_page(1166, 'run')
        bg = fr.evaluate("(()=>{ const c=e=>getComputedStyle(e).backgroundColor; return {th:c(document.querySelector('#runTbl th')), tot:c(document.querySelector('#runTbl tr.tot td'))}; })()")
        ok('5 ui-new：表頭與合計列底色 #fafafa（rgb 250,250,250）', bg['th'] == 'rgb(250, 250, 250)' and bg['tot'] == 'rgb(250, 250, 250)', bg)
        hh = fr.evaluate("(()=>{ const t=[...document.querySelectorAll('#runTbl tbody tr')].map(r=>r.children[2].textContent.trim()+'|'+r.children[3].textContent.trim()+'|'+r.children[4].textContent.trim()); return t; })()")
        ok('5 支援時數、超時／不足、計薪加班三欄：有值的都帶 H、沒有的是「—」', all((c == '—' or c.endswith(' H')) for r in hh for c in r.split('|')), hh)
        # 6 上月小字
        sub = lambda: fr.evaluate("[...document.querySelectorAll('.rs-s')].map(e=>e.textContent)")
        ok('6 沒看過上個月：沒有「上月」小字', not any('上月' in t for t in sub()), sub())
        fr.click('button[aria-label="上個月"]'); pg.wait_for_timeout(1200); fr.click('button[aria-label="下個月"]'); pg.wait_for_timeout(1200)
        exp = sum(round(p[4] * 1.1) - p[5] for p in PEOPLE)
        ok('6 看過上個月之後：「上月 %s」（全部同仁實付加總，不是人均）' % format(exp, ','), any(t == '上月 ' + format(exp, ',') for t in sub()), sub())
        fr.evaluate("document.querySelector('.stp[data-go=emp]').click()"); pg.wait_for_timeout(100)
        pg.context.close()
        pg, fr, errs = open_page(1166, 'emp')
        fr.evaluate('empOpen(0)'); pg.wait_for_timeout(200)
        al = fr.evaluate("""(()=>{ const q=k=>document.querySelector('.emp-card:not([hidden]) input[onchange*="\\''+k+'\\'"]'); return ['base','job_allow','labor_ins','health_ins','health_dep','co_labor'].map(k=>[k,getComputedStyle(q(k)).textAlign]); })()""")
        ok('5 編輯欄的數字欄（含健保眷屬人數）一律靠右', all(a == 'right' for _, a in al), al)
        bg2 = fr.evaluate("getComputedStyle(document.querySelector('.emp-tbl th')).backgroundColor")
        ok('5 員工設定清單表頭 #fafafa', bg2 == 'rgb(250, 250, 250)', bg2)
        ok('無錯誤（emp）', not errs, errs[:3]); pg.context.close()
        b.close()
finally:
    srv.shutdown()
print('結果：%d 過、%d 失敗' % (sum(1 for _, c in results if c), sum(1 for _, c in results if not c)))
sys.exit(1 if any(not c for _, c in results) else 0)
