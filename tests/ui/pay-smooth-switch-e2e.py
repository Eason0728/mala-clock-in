# 薪酬頁切換順暢包（2026-12-07，feat/payroll-smooth-switch）：真瀏覽器（Chromium、WebKit 各一次）＋假後端（mock/mock_server.py，隨機埠、只綁 127.0.0.1）。
# 用法（repo 根目錄）：python3 tests/ui/pay-smooth-switch-e2e.py
#   假資料同 tests/ui/pay-html-followups-e2e.py（虛構同仁「測試甲～丁」），不碰正式試算表；跑完用自己的程序代號收掉假後端、刪掉 mock/mock_data.json。
# 規則：
#   A  讀取中「下個月 ›」可以按，按了就發新月份的讀取
#   D  讀取超過門檻（這裡把 SLOW_MS 調成 1.5 秒）→ 提示列「還在讀取（已等 N 秒）」＋「重試」；按重試只多送一支 payroll_month、沒有任何寫入；讀好提示收掉
#   E  切回看過的店：灰底覆蓋層＋「這是 HH:MM 看過的資料」；覆蓋層裡沒有 id／on*／name、按鈕欄位全停用、整塊 inert；真正的畫面藏起來；
#      點覆蓋層裡的「鎖定本月」「重新計算」不會送任何東西；分頁切到參數設定覆蓋層收起；新資料到了覆蓋層收掉、畫面是新資料；
#      讀取失敗覆蓋層留著＋「沒有讀取成功」＋重試，重試成功收掉；列印樣式不印覆蓋層；不寫 localStorage（只有 pay_store）
import json, os, re, shutil, socket, subprocess, sys, time, urllib.request

ROOT = os.path.abspath(os.environ.get('E2E_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
MOCK = os.path.join(ROOT, 'mock'); DATA = os.path.join(MOCK, 'mock_data.json')
NODE = shutil.which('node') or os.path.expanduser('~/.local/node/bin/node')

SEEDJS = r'''
const path = require('path'), fs = require('fs');
const T = fs.readFileSync(path.join(process.argv[1], 'tests/election-day-emp.test.js'), 'utf8');
const cut = T.indexOf("const BASE_REF");
const mod = { exports: {} };
const req = require('module').createRequire(path.join(process.argv[1], 'tests', 'election-day-emp.test.js'));   // 讓那支測試裡的 require('./helpers/…') 找得到（直接傳 require 會從目前目錄找）
new Function('require', 'module', '__dirname', T.slice(0, cut).replace("'use strict';", '') + '\nmodule.exports = { world };')(req, mod, path.join(process.argv[1], 'tests'));
const w = mod.exports.world({ elec: ['a', 'b', 'g'], only: ['a', 'b', 'e', 'g'] });
const res = w.F('handlePayrollCalc')({ admin_key: 'x', ym: '2026-11', store: 'SSLGF' });
const names = ['測試甲', '測試乙', '測試丙', '測試丁'];
const master = w.DB.master.map((m, i) => Object.assign({}, m, { name: names[i] }));
const results = res.results.map((r, i) => Object.assign({}, r, { name: names[i], ym: '2026-11', status: 'draft' }));
process.stdout.write(JSON.stringify({ master, results }));
'''
sd = json.loads(subprocess.run([NODE, '-e', SEEDJS, ROOT], capture_output=True, text=True, check=True).stdout)

s = socket.socket(); s.bind(('127.0.0.1', 0)); PORT = s.getsockname()[1]; s.close()
proc = subprocess.Popen([sys.executable, 'mock_server.py'], cwd=MOCK, env=dict(os.environ, MOCK_PORT=str(PORT), MOCK_NODE=NODE), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
BASE = 'http://localhost:%d' % PORT
import faulthandler, threading
def _watchdog():
    print('⚠ 超過時間，卡住的位置：', flush=True); faulthandler.dump_traceback(all_threads=True)
    try: proc.terminate()
    except Exception: pass
    try: os.remove(DATA)
    except Exception: pass
    os._exit(3)
_wd = threading.Timer(int(os.environ.get('E2E_WATCHDOG', '600')), _watchdog); _wd.daemon = True; _wd.start()
def api(action, **b):
    req = urllib.request.Request(BASE + '/api', data=json.dumps(dict(action=action, admin_key='test-admin', **b)).encode(), headers={'Content-Type': 'text/plain'})
    return json.loads(urllib.request.urlopen(req, timeout=10).read())
def seed():
    d = json.load(open(DATA, encoding='utf-8'))
    p = d.setdefault('payroll', {})
    p['master'] = sd['master'] + [dict(m, store='TESTB', emp_id='B' + str(m['emp_id'])) for m in sd['master'][:2]]
    p['hol_emp'] = []
    p['run'] = [dict(r, status='draft') for r in sd['results']]
    p['holiday'] = [{'ym': '2026-11', 'red_days': 9, 'note': '', 'dates': '', 'store': ''}, {'ym': '2026-12', 'red_days': 9, 'note': '', 'dates': '', 'store': ''}]
    p['store'] = [{'code': 'SSLGF', 'name': '測試店', 'active': True}, {'code': 'TESTB', 'name': '測試二店', 'active': True}]
    json.dump(d, open(DATA, 'w', encoding='utf-8'), ensure_ascii=False)
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + (' ' + str(extra) if extra and not cond else ''))
def act(route):
    try: return json.loads(route.request.post_data or '{}')
    except Exception: return {}
def fulfill(route, obj): route.fulfill(status=200, content_type='application/json', body=json.dumps(obj))
FAIL = {'ok': False, 'error': 'server_error', 'message': '讀取失敗（測試）'}
WRITE = re.compile(r'(_set|_finalize|_calc|_decide|_bootstrap|_clear)$')
try:
    for _ in range(50):
        try: urllib.request.urlopen(BASE + '/payroll.html', timeout=1); break
        except Exception: time.sleep(0.2)
    api('payroll_master_get')
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        for bname in ('chromium', 'webkit'):
            b = pw.__getattribute__(bname).launch()
            pg = b.new_page(viewport={'width': 1280, 'height': 900})
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('dialog', lambda d: d.accept())
            seen, cfg, held = [], {}, []
            def router(route):
                if route.request.method != 'POST': route.continue_(); return
                bd = act(route); a = bd.get('action'); seen.append(bd)
                if a == 'payroll_month' and bd.get('store') in cfg.get('fail_store', ()): fulfill(route, FAIL); return
                if a == 'payroll_month' and (bd.get('store'), bd.get('ym')) in cfg.get('hold', ()): held.append(route); return
                route.continue_()
            def release():
                for r in list(held): r.continue_()
                del held[:]
            seed()
            pg.goto(BASE + '/payroll.html?k=test-admin', wait_until='networkidle')
            pg.evaluate("localStorage.setItem('pay_store','SSLGF')")
            pg.route('**/*', router)
            pg.goto(BASE + '/payroll.html?k=test-admin', wait_until='networkidle'); pg.wait_for_timeout(1500)
            pg.evaluate("$('ym').value='2026-11'; $('ym').dispatchEvent(new Event('change'))"); pg.wait_for_timeout(2500)
            pg.evaluate("window.__ls=[]; const _s=localStorage.setItem.bind(localStorage); localStorage.setItem=function(k,v){ window.__ls.push(k); return _s(k,v); }; 0")
            pg.click('button[data-p="run"]'); pg.wait_for_timeout(300)
            pg.evaluate("window.__pr=0; window.print=function(){ window.__pr++; }; window.open=function(){ window.__pr++; return null; }; 0")
            dls = []; dlobj = []; pg.on('download', lambda d: (dls.append(d.suggested_filename), dlobj.append(d)))
            # 夾具（第 2 輪）：薪資計算頁放一組同名 radio（勾 a）＋同名欄位，記進複本——覆蓋層若留著 name，放進畫面時會把真正那組的勾選搶走
            pg.evaluate("""()=>{ const c=document.querySelector('#p-run .card'); const d=document.createElement('div'); d.id='fxr';
                d.innerHTML='<input type="radio" name="fxgrp" value="a" checked><input type="radio" name="fxgrp" value="b"><input type="text" name="fxname" value="x">';
                c.appendChild(d); snapTake(['run']); return 0; }""")
            ok(bname + ' 前提：SSLGF 2026-11 讀好、薪資計算有表格', pg.evaluate("STORE==='SSLGF'&&RESULTS.length>0&&!LOAD_INFLIGHT"), pg.evaluate("[STORE,RESULTS.length]"))
            # 第一次去 TESTB：沒有覆蓋層
            cfg['hold'] = (('TESTB', '2026-11'),)
            pg.evaluate("window.__sw=switchStore('TESTB'); 0"); pg.wait_for_timeout(500)
            ok(bname + ' E 第一次去 TESTB（沒看過）：沒有覆蓋層', pg.evaluate("!document.getElementById('snapOv')&&!OV_ON"))
            ok(bname + ' G 切換當下左上品牌名就換成測試二店（月資料還沒回來）', pg.inner_text('#brandName') == '測試二店' and pg.evaluate('!!LOAD_INFLIGHT'), pg.inner_text('#brandName'))
            pg.evaluate("$('msg').textContent=''; window.__ex=[]; ['exportCSV','exportExcel','exportPDF','printSlip'].forEach(n=>{ try{ window[n](); }catch(e){ window.__ex.push(n+':'+e.message); } }); 0"); pg.wait_for_timeout(800)
            ok(bname + ' F 第一次去 TESTB、新資料還沒回來：匯出 Excel／CSV／PDF、列印都不出（不會出上一家店的金額）、提示「讀取中…」', pg.evaluate('window.__pr') == 0 and not dls and pg.inner_text('#msg') == '讀取中…' and not pg.evaluate('window.__ex'), (pg.evaluate('window.__pr'), dls, pg.inner_text('#msg'), pg.evaluate('window.__ex')))
            release(); pg.wait_for_timeout(2500)
            # 切回 SSLGF：覆蓋層
            cfg['hold'] = (('SSLGF', '2026-11'),)
            k = len(seen)
            pg.evaluate("window.__sw=switchStore('SSLGF'); 0"); pg.wait_for_timeout(500)
            ov = pg.evaluate("""()=>{ const o=document.getElementById('snapOv'), m=document.querySelector('main'), bar=document.getElementById('loadBar');
                const ctl=o?[...o.querySelectorAll('input,select,textarea,button')]:[];
                return { has: !!o, vis: o?getComputedStyle(o).display!=='none':false, mainHidden: getComputedStyle(m).display==='none', mainInert: m.hasAttribute('inert'),
                  bodyInert: !!(o&&o.querySelector('.snap-body[inert]')), ids: o?o.querySelectorAll('[id]').length:-1,
                  on: o?[...o.querySelectorAll('*')].filter(e=>[...e.attributes].some(a=>/^on/i.test(a.name))).length:-1,
                  names: o?o.querySelectorAll('[name]').length:-1, ctl: ctl.length, enabled: ctl.filter(e=>!e.disabled).length,
                  text: o?o.innerText.slice(0,4000):'', bar: bar?bar.innerText:'', filter: o?getComputedStyle(o.querySelector('.snap-body')).filter:'',
                  dupLock: document.querySelectorAll('[id="lockBtn"]').length, lockVisible: !!(document.getElementById('lockBtn')&&document.getElementById('lockBtn').offsetParent) }; }""")
            ok(bname + ' E 切回看過的 SSLGF：覆蓋層出現、真正畫面藏起來且 inert', ov['has'] and ov['vis'] and ov['mainHidden'] and ov['mainInert'] and ov['bodyInert'], ov)
            ok(bname + ' E 覆蓋層是上次的薪資表（有同仁姓名）', '測試甲' in ov['text'], ov['text'][:200])
            ok(bname + ' E 提示列「這是 HH:MM 看過的資料（灰色、不能操作）。正在讀取最新資料，讀好會自動換上。」', re.search(r'這是 \d{2}:\d{2} 看過的資料（灰色、不能操作）。正在讀取最新資料，讀好會自動換上。', ov['bar']) is not None, ov['bar'])
            ok(bname + ' E 覆蓋層消毒：沒有 id、沒有 on* 事件、沒有 name；欄位按鈕 %d 個全停用' % ov['ctl'], ov['ids'] == 0 and ov['on'] == 0 and ov['names'] == 0 and ov['ctl'] > 0 and ov['enabled'] == 0, ov)
            ok(bname + ' E 夾具：覆蓋層裡的同名 radio／欄位沒有 name，真正那組 radio 的勾選沒被搶走（仍勾 a）', pg.evaluate("document.querySelectorAll('#snapOv [name]').length===0 && document.querySelectorAll('#snapOv input[type=radio]').length===2 && document.querySelector('#p-run input[name=fxgrp][value=a]').checked===true"),
               pg.evaluate("[document.querySelectorAll('#snapOv [name]').length, document.querySelector('#p-run input[name=fxgrp][value=a]').checked]"))
            ok(bname + ' G 覆蓋層期間左上品牌名是切到的測試店', pg.inner_text('#brandName') == '測試店', pg.inner_text('#brandName'))
            pg.evaluate("$('msg').textContent=''; window.__ex=[]; ['exportCSV','exportExcel','exportPDF','printSlip'].forEach(n=>{ try{ window[n](); }catch(e){ window.__ex.push(n+':'+e.message); } }); 0"); pg.wait_for_timeout(800)
            ok(bname + ' F 覆蓋層顯示中：匯出、列印都不出、提示「讀取中…」', pg.evaluate('window.__pr') == 0 and not dls and pg.inner_text('#msg') == '讀取中…', (pg.evaluate('window.__pr'), dls, pg.inner_text('#msg')))
            ok(bname + ' E 灰底（grayscale）＋真正的鎖定鈕只有一顆且看不到', 'grayscale' in ov['filter'] and ov['dupLock'] == 1 and not ov['lockVisible'], ov)
            # 點覆蓋層裡的按鈕：什麼都不送
            k2 = len(seen)
            for label in ('鎖定本月', '重新計算'):
                try: pg.click('#snapOv button:has-text("%s")' % label, timeout=800, force=True)
                except Exception: pass
            pg.keyboard.press('Enter'); pg.wait_for_timeout(600)
            ok(bname + ' E 點覆蓋層裡的「鎖定本月」「重新計算」、按 Enter：沒有送出任何寫入', not [x for x in seen[k2:] if WRITE.search(x.get('action') or '')], [x.get('action') for x in seen[k2:]])
            pg.evaluate("toggleLock(); doCalc(); saveBonus(null); 0"); pg.wait_for_timeout(600)
            ok(bname + ' E 從程式直接呼叫鎖定／重算／存獎金：覆蓋層期間也不送（提示讀取中…）', not [x for x in seen[k2:] if WRITE.search(x.get('action') or '')] and pg.inner_text('#msg') == '讀取中…', ([x.get('action') for x in seen[k2:]], pg.inner_text('#msg')))
            # 列印樣式
            pg.emulate_media(media='print')
            pr = pg.evaluate("[getComputedStyle(document.getElementById('snapOv')).display, document.getElementById('loadBar')?getComputedStyle(document.getElementById('loadBar')).display:'none']")
            pg.emulate_media(media='screen')
            ok(bname + ' E 列印（含 Ctrl+P）不印覆蓋層與提示列', pr == ['none', 'none'], pr)
            # 分頁
            pg.click('button[data-p="cfg"]'); pg.wait_for_timeout(300)
            ok(bname + ' E 切到參數設定（沒記複本）：覆蓋層收起', pg.evaluate("!document.getElementById('snapOv')&&!OV_ON"))
            pg.click('button[data-p="run"]'); pg.wait_for_timeout(300)
            ok(bname + ' E 切回薪資計算：覆蓋層回來', pg.evaluate("!!document.getElementById('snapOv')&&OV_ON"))
            # A：讀取中下個月可以按
            k3 = len(seen)
            pg.click('button.mstep[onclick="stepMonth(1)"]', timeout=2000); pg.wait_for_timeout(500)
            ok(bname + ' A 讀取中按「下個月 ›」：可以按、發 12 月的讀取', pg.evaluate("$('ym').value") == '2026-12' and any(x.get('action') == 'payroll_month' and x.get('ym') == '2026-12' for x in seen[k3:]), [x.get('action') + ':' + str(x.get('ym')) for x in seen[k3:]])
            pg.wait_for_timeout(2500)
            pg.click('button.mstep[onclick="stepMonth(-1)"]'); pg.wait_for_timeout(400)
            ok(bname + ' A 再按回 11 月（11 月那支舊讀取還卡著）：又是覆蓋層', pg.evaluate("$('ym').value==='2026-11'&&OV_ON"))
            release(); pg.wait_for_timeout(3000)
            st = pg.evaluate("""()=>({ ov: !!document.getElementById('snapOv'), main: getComputedStyle(document.querySelector('main')).display, inert: document.querySelector('main').hasAttribute('inert'),
                bar: !!document.getElementById('loadBar'), loading: document.body.classList.contains('loading'), key: STORE+'|'+ym(), att: ATT_KEY, lockOk: !!document.getElementById('lockBtn').offsetParent })""")
            pg.evaluate("printSlip(); 0"); pg.wait_for_timeout(300)
            ok(bname + ' F 對照：新資料到了之後列印照常', pg.evaluate('window.__pr') == 1, pg.evaluate('window.__pr'))
            # 第 3 輪：同店同月背景對照同步後的重讀在途 → 匯出放行、內容＝畫面上（最後一次成功套用）的月結；重讀期間切店 → 擋；清除工時後的重讀 → 擋
            pg.wait_for_timeout(1500)
            cfg['hold'] = (('SSLGF', '2026-11'),)
            want = pg.evaluate("RESULTS.map(r=>[r.name, String(Math.round(r.net))])")
            pg.evaluate("window.__rl=loadMonth(undefined,undefined,undefined,{invalidate:'att',expOk:true}); 0"); pg.wait_for_timeout(500)
            n0 = len(dlobj)
            with pg.expect_download(timeout=5000) as dinfo: pg.evaluate("exportCSV(); 0")
            txt = open(dinfo.value.path(), encoding='utf-8-sig').read()
            ok(bname + ' H 背景對照同步後的同店同月重讀在途：CSV 照出、每人實付＝畫面上最後一次讀到的月結', pg.evaluate('!!LOAD_INFLIGHT') and want and all(('"%s"' % nm) in txt and ('"%s"' % net) in txt for nm, net in want), (want, txt[:300]))
            cfg['hold'] = (('SSLGF', '2026-11'), ('TESTB', '2026-11'))
            pg.evaluate("$('msg').textContent=''; window.__sw=switchStore('TESTB'); 0"); pg.wait_for_timeout(300)
            k5 = len(dlobj); pg.evaluate("exportCSV(); printSlip(); 0"); pg.wait_for_timeout(800)
            ok(bname + ' H 重讀期間切到別家店：匯出、列印都擋', len(dlobj) == k5 and pg.inner_text('#msg') == '讀取中…', (len(dlobj) - k5, pg.inner_text('#msg')))
            cfg['hold'] = (); release(); pg.wait_for_timeout(2500)
            pg.evaluate("window.__sw=switchStore('SSLGF'); 0"); pg.wait_for_timeout(3000)
            cfg['hold'] = (('SSLGF', '2026-11'),)
            pg.evaluate("$('msg').textContent=''; window.__ca=clearAtt(); 0"); pg.wait_for_timeout(1500)
            k6 = len(dlobj); pr0 = pg.evaluate('window.__pr'); pg.evaluate("exportCSV(); printSlip(); 0"); pg.wait_for_timeout(800)
            ok(bname + ' H 清除工時存好後的重讀（畫面不是存後的值）：匯出、列印都擋', pg.evaluate('!!LOAD_INFLIGHT') and len(dlobj) == k6 and pg.evaluate('window.__pr') == pr0, (pg.evaluate('!!LOAD_INFLIGHT'), len(dlobj) - k6))
            cfg['hold'] = (); release(); pg.wait_for_timeout(2500)
            ok(bname + ' E 新資料到了：覆蓋層、提示列收掉，真正畫面回來可以按', not st['ov'] and st['main'] != 'none' and not st['inert'] and not st['bar'] and not st['loading'] and st['att'] == 'SSLGF|2026-11' and st['lockOk'], st)
            # D：讀取過久＋重試
            pg.evaluate("SLOW_MS=1500; 0")
            cfg['hold'] = (('TESTB', '2026-11'),)
            k4 = len(seen)
            pg.evaluate("window.__sw=switchStore('TESTB'); 0"); pg.wait_for_timeout(2600)
            bar = pg.evaluate("(()=>{ const b=document.getElementById('loadBar'), r=document.getElementById('loadRetryBtn'); return { t: b?b.innerText:'', r: !!(r&&r.offsetParent) }; })()")
            ok(bname + ' D 超過門檻：「還在讀取（已等 N 秒），Google 回應比較慢。可以繼續等、按「重試」，或先切到別的門市／月份。」＋重試鈕', re.search(r'還在讀取（已等 \d+ 秒），Google 回應比較慢。可以繼續等、按「重試」，或先切到別的門市／月份。', bar['t']) and bar['r'], bar)
            n_before = len([x for x in seen[k4:] if x.get('action') == 'payroll_month'])
            pg.click('#loadRetryBtn'); pg.wait_for_timeout(500)
            n_after = len([x for x in seen[k4:] if x.get('action') == 'payroll_month'])
            ok(bname + ' D 按重試：多送一支 payroll_month、提示秒數歸零（先收起來）', n_after == n_before + 1 and 'Google 回應比較慢' not in (pg.evaluate("document.getElementById('loadBar')?document.getElementById('loadBar').innerText:''")), (n_before, n_after))
            release(); pg.wait_for_timeout(3000)
            ok(bname + ' D 原請求與重試都回來：畫面是 TESTB、提示收掉、整段沒有送任何寫入', pg.evaluate("ATT_KEY==='TESTB|2026-11'&&!document.getElementById('loadBar')&&!LOAD_INFLIGHT") and not [x for x in seen[k4:] if WRITE.search(x.get('action') or '') and not (x.get('action') == 'payroll_master_set' and x.get('mode') == 'autosync')],
               [x.get('action') for x in seen[k4:]])
            pg.evaluate("SLOW_MS=20000; 0"); cfg['hold'] = ()
            # 讀取失敗：覆蓋層留著＋重試
            pg.evaluate("switchStore('SSLGF')"); pg.wait_for_timeout(3000)
            cfg['fail_store'] = ('TESTB',)
            pg.evaluate("window.__sw=switchStore('TESTB'); 0"); pg.wait_for_timeout(2500)
            f = pg.evaluate("(()=>{ const b=document.getElementById('loadBar'), r=document.getElementById('loadRetryBtn'); return { ov: !!document.getElementById('snapOv'), t: b?b.innerText:'', r: !!(r&&r.offsetParent), mu: !!MON_UNSURE['TESTB|2026-11'] }; })()")
            ok(bname + ' E 讀取失敗：覆蓋層留著、「最新資料沒有讀取成功，下面是 HH:MM 看過的資料（灰色、不能操作）…」＋重試、讀取失敗旗標照舊', f['ov'] and re.search(r'最新資料沒有讀取成功，下面是 \d{2}:\d{2} 看過的資料（灰色、不能操作）。', f['t']) and f['r'] and f['mu'], f)
            cfg['fail_store'] = ()
            pg.click('#loadRetryBtn'); pg.wait_for_timeout(3000)
            ok(bname + ' E 重試讀成功：覆蓋層收掉、畫面是 TESTB', pg.evaluate("!document.getElementById('snapOv')&&ATT_KEY==='TESTB|2026-11'&&!OV_ON"),
               pg.evaluate("[!!document.getElementById('snapOv'),ATT_KEY,OV_ON,OV_KEY,OV_FAIL,!!LOAD_INFLIGHT,STORE]") + [x.get('action') + ':' + str(x.get('store')) for x in seen[-6:]])
            ok(bname + ' E 整段沒有把資料寫進 localStorage（只有原本的 pay_store）', all(x == 'pay_store' for x in pg.evaluate('window.__ls')), pg.evaluate('window.__ls'))
            ok(bname + ' 整段沒有頁面錯誤', not errs, errs[:3])
            # 手機寬度：覆蓋層不撐破
            pg.set_viewport_size({'width': 390, 'height': 800})
            cfg['hold'] = (('SSLGF', '2026-11'),)
            pg.evaluate("window.__sw=switchStore('SSLGF'); 0"); pg.wait_for_timeout(600)
            mw = pg.evaluate("(()=>{ const o=document.getElementById('snapOv'); return { ov: !!o, w: o?o.getBoundingClientRect().width:0, vw: innerWidth }; })()")
            ok(bname + ' E 手機寬度：覆蓋層在畫面寬度內', mw['ov'] and mw['w'] <= mw['vw'] + 1, mw)
            if os.environ.get('E2E_SHOT'):
                pg.set_viewport_size({'width': 1280, 'height': 900}); pg.wait_for_timeout(200)
                pg.screenshot(path=os.path.join(os.environ['E2E_SHOT'], bname + '-overlay.png'), full_page=False)
            release(); pg.wait_for_timeout(2000)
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
