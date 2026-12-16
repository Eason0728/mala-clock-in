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
#   （第二輪 2026-12-16）
#   7 月中試算黃框：手機 320、390 × 字體 1／2／3，「算到 12/15，整月過完才能鎖定」與「怎麼算的 ›」不重疊、字不切開、不超出框；390 標準字級仍一行
#   8 有未存修改切到別的分頁：進度條第 1 格＝橘色「有修改沒存」（取消或存了就恢復原字；不多發任何請求）
#   9 切店、換月：同一個動作裡（不等計時器）八格狀態字就已經是「—」
#  10 五個摘要數字一條列：嵌入時 iframe 寬 964（外殼 1280 視窗）與 1066（1384 視窗）都五格同一列、七位數金額放得下不斷行；fz 3 才允許換行
#  11 手機 390／320：小連結列與下面內容之間的空白收到約 8～20px
#  12 員工設定編輯欄的切換點（嵌在新外殼＝iframe 寬 1000 以下是抽屜、1001 以上並排）；並排時清單七欄都看得到、不橫向捲動、不切字；頁面左右留白縮到 6px
#  13 新外觀的主要按鈕滑過去不變橘紅（#c92f0a）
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
STORES2 = STORES + [{'code': 'SS', 'name': '示範二店', 'clock_ss_id': 'demo2', 'emp_prefix': 'SS', 'active': 'true', 'support_group': '*'}]
STATE = {'two': False}   # True＝後端假裝有兩家門市（第 9 項切店用）
CALLS = []               # 頁面送出的每一個請求的 action（第 8 項數請求用）
CONFIG = {'daily_hours': 8, 'leave_div_days': 30, 'leave_div_hours': 8, 'late_div_days': 30, 'late_div_hours': 8, 'meal_min_hours': 6, 'payday': 5, 'yearend_months': 1}
STATE_BIG = {'on': False}   # True＝金額放大成七位數（第 10 項）
def results_for(scale):
    if STATE_BIG['on']: scale = scale * 14
    out = []
    for p in PEOPLE:
        net = round(p[4] * scale) - p[5]
        out.append({'emp_id': p[1], 'name': p[0], 'is_full_time': p[2], 'ratio': 1, 'gross': round(p[4] * scale), 'deduction': p[5], 'net': net, 'total_hours': p[3], 'support_hours': 0, 'surplus_hours': 2.8 if p[2] else None,
                    'ot_paid_hours': None, 'base_hours': 176 if p[2] else None, 'ot_info': {'ot_h': 0, 'missing': []}, 'earn': [], 'ded': [], 'pt_attend': None})
    return out
ASOF = {'as_of': '2026-12-15', 'days_elapsed': 15, 'days_in_month': 31, 'run_at': '2026-12-16T01:00:00.000Z', 'unapproved': []}
def backend(bd):
    a = bd.get('action'); ymv = bd.get('ym') or '2026-12'; CALLS.append(a)
    STORES = STORES2 if STATE['two'] else globals()['STORES']; stv = (bd.get('store') or 'CF') if STATE['two'] else 'CF'
    if a in ('payroll_master_get',): return {'ok': True, 'master': MASTER, 'config': CONFIG, 'stores': STORES, 'holidays': [{'ym': '2026-12', 'red_days': 8, 'dates': '', 'note': ''}, {'ym': '2026-11', 'red_days': 9, 'dates': '', 'note': ''}], 'scope': '*'}
    if a == 'payroll_month':
        cur = ymv == '2026-12'
        return {'ok': True, 'ym': ymv, 'store': stv, 'inputs': {}, 'att_fmt': 2, 'bonuses': [], 'annual': {}, 'master': MASTER, 'config': CONFIG, 'holidays': [{'ym': '2026-12', 'red_days': 8, 'dates': '', 'note': ''}, {'ym': '2026-11', 'red_days': 9, 'dates': '', 'note': ''}],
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
        b = getattr(pw, os.environ.get('E2E_BROWSER', 'chromium')).launch()   # E2E_BROWSER=webkit 也可跑
        def open_page(w, p='run', fz='1', h=1400):
            ctx = b.new_context(viewport={'width': w, 'height': h}, locale='zh-TW'); pg = ctx.new_page()
            pg.on('dialog', lambda d: d.accept())   # 儲存主檔的確認框一律按確定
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

        # 7 月中試算黃框（手機）：不重疊、不切字、不超出框
        ASOF_JS = """()=>{ const r=e=>e.getBoundingClientRect(); const row=document.querySelector('.asof-line .asof-row'), bt=row.querySelector('.hint-btn');
          const sv=[...row.querySelectorAll('.asof-s span')].find(x=>x.offsetParent!==null); const tn=sv.firstChild; const rg=document.createRange(); const rb=r(bt), rr=r(row);
          const lines=[], ch=[]; for(let i=0;i<tn.length;i++){ rg.setStart(tn,i); rg.setEnd(tn,i+1); const q=rg.getClientRects()[0]; if(q) ch.push({c:tn.data[i],t:Math.round(q.top),l:q.left,r:q.right,b:q.bottom}); }
          const overlap=ch.some(q=>q.l<rb.right-0.5&&q.r>rb.left+0.5&&q.t<rb.bottom-0.5&&q.b>rb.top+0.5);
          const breaks=ch.filter((q,i)=>i>0&&q.t>ch[i-1].t).map(q=>ch[ch.indexOf(q)-1].c);   // 換行前的最後一個字
          return {overlap, outside: Math.max.apply(null,ch.map(q=>q.r))>rr.right+0.5||Math.min.apply(null,ch.map(q=>q.l))<rr.left-0.5, breaks, nlines:new Set(ch.map(q=>q.t)).size, btnOutside: rb.right>rr.right+0.5, rowH:rr.height, txt:tn.data, docOk:document.documentElement.scrollWidth<=document.documentElement.clientWidth}; }"""
        for w in (390, 320):
            for fz in ('1', '2', '3'):
                pg, fr, errs = open_page(w, 'run', fz); m = fr.evaluate(ASOF_JS)
                ok('7 手機 %d、字體 %s：「怎麼算的 ›」不壓到黃框的字、字沒有超出框、整頁無橫向溢出' % (w, fz), not m['overlap'] and not m['outside'] and not m['btnOutside'] and m['docOk'], m)
                ok('7 手機 %d、字體 %s：字不被切開（要換行只能換在「，」後面）' % (w, fz), all(c == '，' for c in m['breaks']), m)
                if w == 390 and fz == '1': ok('7 手機 390、標準字級：維持一行', m['nlines'] == 1 and m['rowH'] < 60, m)
                pg.context.close()

        # 8 有未存修改切到別的分頁：第 1 格橘色「有修改沒存」
        BASEF = '.emp-card:not([hidden]) input[onchange*="\'base\'"]'
        def small0(fr): return fr.evaluate("document.querySelector('.stp[data-go=emp] small').textContent.replace(/\\u00a0/g,' ')")
        def go(pg, fr, pid): fr.evaluate("(p)=>document.querySelector('.stp[data-go='+p+']').click()", pid); pg.wait_for_timeout(500)
        def edit_base(pg, fr, v): fr.fill(BASEF, str(v)); fr.dispatch_event(BASEF, 'change'); pg.wait_for_timeout(100)
        pg, fr, errs = open_page(1166, 'emp'); orig = small0(fr)
        del CALLS[:]; go(pg, fr, 'run'); clean_calls = list(CALLS); pg.context.close()   # 對照組：同樣的切換、沒有未存修改
        pg, fr, errs = open_page(1166, 'emp')
        ok('8 沒有未存修改：第 1 格是原字（%s）' % orig, orig and orig != '有修改沒存', orig)
        fr.evaluate('empOpen(0)'); pg.wait_for_timeout(150)
        ok('8 只是開了編輯欄、沒改東西：切走也不會寫「有修改沒存」', (go(pg, fr, 'run') or True) and small0(fr) == orig, small0(fr)); go(pg, fr, 'emp')
        edit_base(pg, fr, 55555)
        ok('8 在員工設定頁本身：不改進度條（編輯欄自己有「有未儲存的修改」標籤）', small0(fr) == orig and fr.is_visible('.emp-card:not([hidden]) [data-role=emp-dirty]'), small0(fr))
        del CALLS[:]; go(pg, fr, 'run')
        cls = fr.evaluate("document.querySelector('.stp[data-go=emp]').className"); col = fr.evaluate("getComputedStyle(document.querySelector('.stp[data-go=emp] small')).color")
        ok('8 有未存修改、切到薪資計算：第 1 格寫「有修改沒存」、橘色（class wn、字色 #8a4f00）', small0(fr) == '有修改沒存' and 'wn' in cls and col == 'rgb(138, 79, 0)', (small0(fr), cls, col))
        ok('8 狀態字還是一行、沒超出格子', fr.evaluate("(()=>{ const s=document.querySelector('.stp[data-go=emp] small'); return s.scrollWidth<=s.clientWidth+1&&s.getBoundingClientRect().height<30; })()"))
        ok('8 切換分頁沒有多發請求（跟「沒有未存修改」的同一個切換發的請求逐項相同）', CALLS == clean_calls, (CALLS, clean_calls))
        go(pg, fr, 'cfg'); ok('8 再切到別的分頁仍在', small0(fr) == '有修改沒存', small0(fr))
        go(pg, fr, 'emp'); fr.click('.emp-card:not([hidden]) [data-act=cancel]'); pg.wait_for_timeout(200); go(pg, fr, 'run')
        ok('8 放棄（取消）後切走：恢復原字', small0(fr) == orig, small0(fr))
        go(pg, fr, 'emp'); edit_base(pg, fr, 66666); go(pg, fr, 'run'); dirty_again = small0(fr)
        go(pg, fr, 'emp'); fr.click('.emp-card:not([hidden]) [data-act=save]'); pg.wait_for_timeout(900); go(pg, fr, 'run')
        ok('8 再改一次→切走又出現→回去按儲存→切走：恢復原字（存了就不算沒存）', dirty_again == '有修改沒存' and small0(fr) == orig, (dirty_again, small0(fr)))
        ok('無錯誤（8）', not errs, errs[:3]); pg.context.close()

        # 9 切店、換月：同一個動作裡就清成「—」（不等計時器）
        STATE['two'] = True
        SNAP = "()=>[...document.querySelectorAll('#stepBar small')].map(s=>s.textContent)"
        pg, fr, errs = open_page(1166, 'run'); before = fr.evaluate(SNAP)
        ok('9 前提：載好之後八格有真的字（不是全「—」）', sum(1 for t in before if t != '—') >= 4, before)
        same = fr.evaluate("(()=>{ const snap=%s; const e=document.getElementById('ym'); e.value='2026-11'; e.dispatchEvent(new Event('change')); return snap(); })()" % SNAP)
        ok('9 換月：change 事件處理完的同一個同步動作裡，八格都已經是「—」', same == ['—'] * 8, same)
        pg.wait_for_timeout(1500)
        same = fr.evaluate("(()=>{ const snap=%s; const s=document.getElementById('storeSel'); s.value='SS'; s.dispatchEvent(new Event('change')); return [snap(), STORE]; })()" % SNAP)
        ok('9 切店：change 事件處理完的同一個同步動作裡，八格都已經是「—」', same[1] == 'SS' and same[0] == ['—'] * 8, same)
        pg.wait_for_timeout(1500)
        after = fr.evaluate(SNAP); ok('9 載完後換成新店月的字（不是卡在「—」）', sum(1 for t in after if t != '—') >= 3, after)
        ok('無錯誤（9）', not errs, errs[:3]); pg.context.close(); STATE['two'] = False

        # 10 五個摘要數字一條列
        SUM_JS = """()=>{ const cs=[...document.querySelectorAll('#runStats .rs-c')].filter(e=>e.offsetParent!==null), r=e=>e.getBoundingClientRect();
          return {n:cs.length, tops:new Set(cs.map(e=>Math.round(r(e).top))).size, fit:cs.every(c=>[...c.children].every(k=>k.scrollWidth<=c.clientWidth-parseFloat(getComputedStyle(c).paddingLeft)-parseFloat(getComputedStyle(c).paddingRight)+1)),
            vals:[...document.querySelectorAll('#runStats .rs-v')].map(e=>e.textContent.trim()), oneLine:[...document.querySelectorAll('#runStats .rs-v')].every(e=>r(e).height<40*1.3), doc:document.documentElement.scrollWidth<=document.documentElement.clientWidth, iw:innerWidth}; }"""
        for big in (False, True):
            STATE_BIG['on'] = big
            for w in (1066, 964):
                pg, fr, errs = open_page(w); m = fr.evaluate(SUM_JS)
                ok('10 iframe %d%s：五個摘要數字排成一列、每個數字一行放得下' % (w, '（七位數金額）' if big else ''), m['n'] == 5 and m['tops'] == 1 and m['fit'] and m['oneLine'] and m['doc'], m)
                if big: ok('10 iframe %d：金額確實是七位數（測試資料有效）' % w, any(__import__('re').search(r'\d,\d{3},\d{3}', v) for v in m['vals']), m['vals'])
                pg.context.close()
        STATE_BIG['on'] = False
        pg, fr, errs = open_page(1066, fz='3'); m = fr.evaluate(SUM_JS)
        ok('10 字體特大（fz=3）：允許換行，但整頁無橫向溢出、數字不被切', m['doc'] and m['fit'], m); pg.context.close()

        # 11 手機：小連結列與內容的空白
        GAP_JS = """()=>{ const lk=document.getElementById('hdLinks2'); let bot=0; lk.querySelectorAll('.hlk:not(.hlk-i)').forEach(a=>{ const rg=document.createRange(); rg.selectNodeContents(a); bot=Math.max(bot,rg.getBoundingClientRect().bottom); });
          const first=document.querySelector('.panel.on > *:not([hidden])'); return {gap:Math.round((first.getBoundingClientRect().top-bot)*10)/10, bot, top:first.getBoundingClientRect().top}; }"""
        for w in (390, 320):
            pg, fr, errs = open_page(w); m = fr.evaluate(GAP_JS)
            ok('11 手機 %d：小連結字的下緣到下面第一塊內容只有約 8～20px（現在 %.0f）' % (w, m['gap']), 8 <= m['gap'] <= 20, m); pg.context.close()

        # 12 編輯欄切換點與並排版面（嵌在新外殼，頁面有 steps-on）
        EMP_JS = """()=>{ const c=document.querySelector('.emp-card:not([hidden])'), t=document.querySelector('.emp-tbl'), sc=t.closest('.scroll'), m=document.querySelector('main');
          return {pos:getComputedStyle(c).position, role:c.getAttribute('role'), inert:document.querySelectorAll('[inert]').length, scroll:sc.scrollWidth>sc.clientWidth+1, doc:document.documentElement.scrollWidth<=document.documentElement.clientWidth, padL:getComputedStyle(m).paddingLeft,
            cols:[...t.querySelectorAll('thead th')].filter(e=>e.offsetParent!==null).length, cut:[...t.querySelectorAll('th,td')].filter(e=>e.scrollWidth>e.clientWidth+1).length, listW:sc.clientWidth, cardW:Math.round(c.getBoundingClientRect().width), steps:document.documentElement.classList.contains('steps-on')}; }"""
        for w in (1066, 1001):
            pg, fr, errs = open_page(w, 'emp'); fr.evaluate('empOpen(0)'); pg.wait_for_timeout(300); m = fr.evaluate(EMP_JS)
            ok('12 iframe %d（新外殼）：編輯欄並排（不是蓋住清單的抽屜）、不是對話框、沒有 inert、無橫向捲動' % w, m['steps'] and m['pos'] != 'fixed' and m['role'] is None and m['inert'] == 0 and not m['scroll'] and m['doc'], m)
            ok('12 iframe %d：清單七欄都看得到、沒有被切字；頁面左右留白縮到 6px；編輯欄寬 %d 以上' % (w, 390), m['cols'] == 7 and m['cut'] == 0 and m['padL'] == '6px' and m['cardW'] >= 390, m); pg.context.close()
        for w in (1000, 964):
            pg, fr, errs = open_page(w, 'emp'); fr.evaluate('empOpen(0)'); pg.wait_for_timeout(300); m = fr.evaluate(EMP_JS)
            ok('12 iframe %d（新外殼）：維持抽屜（fixed）、是對話框、背景 inert、無橫向溢出' % w, m['pos'] == 'fixed' and m['role'] == 'dialog' and m['inert'] >= 3 and m['doc'], m); pg.context.close()
        # 抽屜與並排之間來回改視窗：鎖跟著放開／套上
        pg, fr, errs = open_page(964, 'emp'); fr.evaluate('empOpen(0)'); pg.wait_for_timeout(300)
        pg.set_viewport_size({'width': 1066 + 40, 'height': 1400}); fr = [x for x in pg.frames if 'payroll.html' in x.url][0]
        pg.evaluate("document.getElementById('f').style.width='1066px'"); pg.wait_for_timeout(500); m = fr.evaluate(EMP_JS)
        ok('12 iframe 由 964 變 1066：抽屜的鎖放開（沒有 inert、不是對話框）', m['pos'] != 'fixed' and m['role'] is None and m['inert'] == 0, m)
        pg.evaluate("document.getElementById('f').style.width='964px'"); pg.wait_for_timeout(500); m = fr.evaluate(EMP_JS)
        ok('12 iframe 由 1066 變回 964：重新鎖上', m['pos'] == 'fixed' and m['role'] == 'dialog' and m['inert'] >= 3, m); pg.context.close()

        # 13 按鈕滑過去不變橘紅
        pg, fr, errs = open_page(1166, 'emp'); pg.mouse.move(0, 0)
        bgs = fr.evaluate("(()=>{ const b=document.getElementById('empAddBtn'); return getComputedStyle(b).backgroundColor; })()")
        box = fr.evaluate("(()=>{ const r=document.getElementById('empAddBtn').getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]; })()")
        fo = pg.evaluate("(()=>{ const q=document.getElementById('f').getBoundingClientRect(); return [q.x,q.y]; })()")
        pg.mouse.move(fo[0] + box[0], fo[1] + box[1]); pg.wait_for_timeout(400)
        hov = fr.evaluate("getComputedStyle(document.getElementById('empAddBtn')).backgroundColor")
        ok('13 新外觀「＋ 新增同仁」：平時藍（%s）、滑過去仍是藍系、不是橘紅 rgb(201, 47, 10)' % bgs, bgs == 'rgb(0, 102, 204)' and hov != 'rgb(201, 47, 10)' and hov.startswith('rgb(0,'), (bgs, hov)); pg.context.close()
        b.close()
finally:
    srv.shutdown()
print('結果：%d 過、%d 失敗' % (sum(1 for _, c in results if c), sum(1 for _, c in results if not c)))
sys.exit(1 if any(not c for _, c in results) else 0)
