# 出勤資料存檔不凍結（2026-12-01，fix/att-save-no-freeze）：真的 payroll.html ＋ 真的 Payroll.gs（假 Apps Script），Chromium、WebKit 各跑一次。
# 用法（repo 根目錄）：python3 tests/ui/att-save-no-freeze-e2e.py [A,B,C,D,E,F]
#   假後端＝tests/ui/att-save-no-freeze-server.js（隨機埠、只綁 127.0.0.1、虛構同仁「林測一～張測四」），跑完用自己的程序代號收掉。
#   E2E_ROOT＝拿別的版本跑（例：改版前的解壓目錄）——A、B、C、D 在改版前應該紅；E（舊後端）、F（守門規則）改版前後都綠。
# 規則：
#   A  只填一人的自訂加薪 → 存檔只送那一人、工時表只有那一列（時數格空白）；之後補核定 → 重新整理後其他人時數跟著增加、沒有手填標示
#   B  只改病假 → 存檔後那一格黃底、寫「手填・打卡 8・手填多 8」，時數格沒有標示；姓名底下「1 格手填・其他照打卡」
#   C  舊格式整列手填 → 姓名底下「整列手填・時數不跟打卡更新」＋「改回打卡」；按下去 ● 出現、時數換成打卡值；存檔後自訂加薪保留、時數跟打卡
#   D  開頁後別的分頁存過 → 存檔被擋（提示要重新整理）、● 還在、工時表不變；重新整理後再存成功
#   E  舊後端（回應拿掉 att_fmt／att_ver／_punch）→ 新頁面照舊存法（送全部有數字的人、不帶 att_fmt）、沒有手填標示與「改回打卡」
#   F  守門：讀取在途按儲存不送（「讀取中…」）；整批清除按鈕與確認文字講清楚會連自訂加扣一起刪，確認後清光
import json, os, shutil, socket, subprocess, sys, time, urllib.request

ROOT = os.path.abspath(os.environ.get('E2E_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
HERE = os.path.abspath(os.path.dirname(__file__))
NODE = shutil.which('node') or os.path.expanduser('~/.local/node/bin/node')
ONLY = set(sys.argv[1].split(',')) if len(sys.argv) > 1 else None

proc = subprocess.Popen([NODE, os.path.join(HERE, 'att-save-no-freeze-server.js'), '0'], env=dict(os.environ, GS_ROOT=ROOT),
                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
line = proc.stdout.readline().strip()
assert line.startswith('READY '), line
PORT = int(line.split()[1]); BASE = 'http://127.0.0.1:%d' % PORT
import faulthandler, threading
def _watchdog():
    print('⚠ 超過時間，卡住的位置：', flush=True); faulthandler.dump_traceback(all_threads=True)
    try: proc.terminate()
    except Exception: pass
    os._exit(3)
_wd = threading.Timer(int(os.environ.get('E2E_WATCHDOG', '900')), _watchdog); _wd.daemon = True; _wd.start()

def t(cmd, **b):
    req = urllib.request.Request(BASE + '/__t', data=json.dumps(dict(cmd=cmd, **b)).encode(), headers={'Content-Type': 'text/plain'})
    return json.loads(urllib.request.urlopen(req, timeout=60).read())
rows11 = lambda: [r for r in t('rows')['rows'] if str(r.get('ym')) == '2026-11']
OLD_E3 = {'ym': '2026-11', 'emp_id': 'E3', 'store': 'SSLGF', 'hours': 50, 'extra_ot': 0, 'personal_h': 0, 'sick_h': 0, 'annual_h': 0, 'deduct_days': 0, 'support': '[]',
          'updated_at': '2026-11-20T10:00:00+08:00', 'menstrual_h': 0, 'disaster_h': 0, 'full_attend': 0, 'work_days': 9, 'wage_override': 0, 'dorm_override': 1500, 'meal_on': 1,
          'custom_add_label': '舊加給', 'custom_add_amt': 300, 'custom_ded_label': '', 'custom_ded_amt': 0, 'holiday_h': 0, 'custom_add_more': '[]', 'hours_manual': '1'}
CONFLICT = '有人改過這個月的出勤資料'
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + ('  ' + str(extra) if extra != '' and not cond else ''))

try:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        for bname in ('chromium', 'webkit'):
            b = getattr(pw, bname).launch()
            pg = b.new_page(viewport={'width': 1400, 'height': 900})
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            dialogs = []
            def on_dialog(d):
                dialogs.append(d.message); d.accept()
            pg.on('dialog', on_dialog)
            seen, cfg = [], {}
            def router(route):
                try: bd = json.loads(route.request.post_data or '{}')
                except Exception: bd = {}
                a = bd.get('action')
                if route.request.method == 'POST' and a: seen.append(bd)
                if a == 'payroll_month' and cfg.get('hold'):
                    time.sleep(0.05); cfg['held'] = route; return
                if a == 'payroll_month' and cfg.get('legacy'):   # 舊後端：拿掉新增的欄位
                    resp = route.fetch(); j = resp.json()
                    j.pop('att_fmt', None); j.pop('att_ver', None)
                    for v in (j.get('inputs') or {}).values():
                        for k in ('_punch', '_fmt', '_hm'): v.pop(k, None)
                    route.fulfill(status=200, content_type='application/json', body=json.dumps(j)); return
                route.continue_()
            def openp(input_rows=None, reset=True):
                if reset: t('reset', input=input_rows or [])
                del seen[:]; del dialogs[:]
                pg.unroute('**/*'); pg.route('**/*', router)
                pg.goto(BASE + '/payroll.html?k=ADM', wait_until='networkidle'); pg.wait_for_timeout(800)
                pg.evaluate("localStorage.setItem('pay_store','SSLGF')")
                pg.evaluate("$('ym').value='2026-11'; $('ym').dispatchEvent(new Event('change'))"); pg.wait_for_timeout(2500)
                pg.click('button[data-p="att"]'); pg.wait_for_timeout(300)
            msg = lambda: pg.inner_text('#msg')
            def setf(emp, field, val):   # 照人操作：改值並發 input／change（同貼上）
                return pg.evaluate("""([id,f,v])=>{ const el=[...document.querySelectorAll('#p-att input')].find(x=>{const o=x.getAttribute('onchange')||''; return (o.indexOf("['"+f+"']=")>=0||o.indexOf('.'+f+'=')>=0)&&o.indexOf('ATT['+JSON.stringify(id)+']')>=0;});
                    if(!el) return false; el.value=String(v); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); return true; }""", [emp, field, val])
            def cell(emp, field):
                return pg.evaluate("""([id,f])=>{ const el=[...document.querySelectorAll('#p-att input')].find(x=>{const o=x.getAttribute('onchange')||''; return (o.indexOf("['"+f+"']=")>=0||o.indexOf('.'+f+'=')>=0)&&o.indexOf('ATT['+JSON.stringify(id)+']')>=0;});
                    if(!el) return null; const td=el.closest('td'); const pn=td.querySelector('.att-pn'); return {v:el.value, man:td.classList.contains('att-man'), note:pn?pn.textContent:''}; }""", [emp, field])
            def nametag(emp):
                return pg.evaluate("""(id)=>{ const tr=[...document.querySelectorAll('#attTbl tbody tr')].find(r=>(r.querySelector('button.lnk')||{}).getAttribute&&r.querySelector('button.lnk').getAttribute('onclick').indexOf(JSON.stringify(id))>=0);
                    if(!tr) return null; const tg=tr.querySelector('.att-mtag'); const rv=[...tr.querySelectorAll('button.lnk')].find(x=>x.textContent==='改回打卡'); return {tag:tg?tg.textContent:'', revert:!!rv}; }""", emp)
            def save():
                k = len(seen); pg.click('#saveAttBtn'); pg.wait_for_timeout(3500)
                return [x for x in seen[k:] if x.get('action') == 'payroll_input_set']
            att = lambda emp, k: pg.evaluate("(ATT[%s]||{})[%s]" % (json.dumps(emp), json.dumps(k)))
            btn = lambda: pg.inner_text('#saveAttBtn')

            # ── A 只填一人的自訂加薪 ──
            if not ONLY or 'A' in ONLY:
                openp()
                h0 = {e: att(e, 'hours') for e in ('E1', 'E2', 'E3', 'E4')}
                ok(bname + ' A 前提：4 人都有打卡時數、沒有手填標示', all(h0[e] for e in h0) and not pg.query_selector('#attTbl td.att-man') and not pg.query_selector('#attTbl .att-mtag'), h0)
                setf('E1', 'custom_add_label', '加給'); setf('E1', 'custom_add_amt', 500)
                ok(bname + ' A 改了自訂加薪 → 「儲存工時 ●」', '●' in btn(), btn())
                sv = save()
                ins = (sv[0].get('inputs') or {}) if sv else {}
                ok(bname + ' A 存檔只送 E1、帶 att_fmt=2 與版本、E1 沒有手填格', sv and list(ins.keys()) == ['E1'] and sv[0].get('att_fmt') == 2 and sv[0].get('att_ver') and ins['E1'].get('_edit') == [],
                   [(list(x.get('inputs', {}).keys()), x.get('att_fmt')) for x in sv])
                r = rows11()
                ok(bname + ' A 工時表只有 E1 一列、hours_manual=2、時數格空白、自訂加薪 500', [(x['emp_id'], str(x['hours_manual']), x['hours'], x['custom_add_amt']) for x in r] == [('E1', '2', '', 500)], r)
                ok(bname + ' A 存好後「✓ 存檔完成」→ 沒有 ●', '●' not in btn(), btn())
                t('approve', d='2026-11-23', id='E2', h=8); t('approve', d='2026-11-24', id='E2', h=8)
                openp(reset=False)
                ok(bname + ' A 補核定 E2 16H 後重新整理：E2 時數＋16、E1 時數不變（照打卡）、自訂加薪還在', att('E2', 'hours') == h0['E2'] + 16 and att('E1', 'hours') == h0['E1'] and att('E1', 'custom_add_amt') == 500,
                   (att('E2', 'hours'), h0['E2'], att('E1', 'custom_add_amt')))
                c = cell('E2', 'hours')
                ok(bname + ' A E2 時數格沒有手填標示、輸入框顯示新時數', c and not c['man'] and float(c['v']) == h0['E2'] + 16, c)
                ok(bname + ' A E1 姓名底下沒有手填說明（只填自訂加薪不算手填）', (nametag('E1') or {}).get('tag') == '', nametag('E1'))
                ok(bname + ' A 沒有頁面錯誤', not errs, errs[:3])

            # ── B 只改病假 ──
            if not ONLY or 'B' in ONLY:
                openp()
                setf('E2', 'sick_h', 16)
                sv = save()
                ins = (sv[0].get('inputs') or {}) if sv else {}
                ok(bname + ' B 只送 E2、_edit＝病假', sv and list(ins.keys()) == ['E2'] and ins['E2'].get('_edit') == ['sick_h'], [x.get('inputs') for x in sv][:1])
                cs, ch = cell('E2', 'sick_h'), cell('E2', 'hours')
                ok(bname + ' B 存檔後（不用重新整理）：病假格黃底、寫「手填・打卡 8・手填多 8」；時數格沒有標示', cs and cs['man'] and cs['note'] == '手填・打卡 8・手填多 8' and ch and not ch['man'], (cs, ch))
                ok(bname + ' B 姓名底下「1 格手填・其他照打卡」＋「改回打卡」', nametag('E2') == {'tag': '1 格手填・其他照打卡', 'revert': True}, nametag('E2'))
                openp(reset=False)
                cs = cell('E2', 'sick_h')
                ok(bname + ' B 重新整理後標示一樣', cs and cs['man'] and cs['note'] == '手填・打卡 8・手填多 8', cs)
                k = len(seen); pg.click('button[data-p="run"]'); pg.wait_for_timeout(300)
                ok(bname + ' B 薪資計算頁：E2 不標「手動工時・沒跟考勤連動」（時數仍跟打卡）', '手動工時・沒跟考勤連動' not in pg.inner_text('#runTbl'), pg.inner_text('#runTbl')[:200])
                pg.click('button[data-p="att"]'); pg.wait_for_timeout(300)

            # ── C 舊格式整列手填 → 改回打卡 ──
            if not ONLY or 'C' in ONLY:
                openp([OLD_E3])
                ok(bname + ' C 舊格式列 E3：時數 50、姓名底下「整列手填・時數不跟打卡更新」＋「改回打卡」', att('E3', 'hours') == 50 and nametag('E3') == {'tag': '整列手填・時數不跟打卡更新', 'revert': True}, (att('E3', 'hours'), nametag('E3')))
                c = cell('E3', 'hours'); punch = att('E3', '_punch') or {}
                ok(bname + ' C 時數格黃底、寫打卡多少、手填少多少', c and c['man'] and c['note'] == '手填・打卡 %g・手填少 %g' % (punch.get('hours'), round(punch.get('hours') - 50, 2)), (c, punch.get('hours')))
                pg.click('button[data-p="run"]'); pg.wait_for_timeout(300)
                ok(bname + ' C 薪資計算頁：E3 標「手動工時・沒跟考勤連動」（改版前就有的提醒）', '手動工時・沒跟考勤連動' in pg.inner_text('#runTbl'))
                pg.click('button[data-p="att"]'); pg.wait_for_timeout(300)
                k = len(seen)
                pg.evaluate("[...document.querySelectorAll('#attTbl button.lnk')].find(x=>x.textContent==='改回打卡'&&x.getAttribute('onclick').indexOf('\"E3\"')>=0).click()"); pg.wait_for_timeout(300)
                c = cell('E3', 'hours')
                ok(bname + ' C 按「改回打卡」：沒有送任何請求、時數換成打卡值、黃底拿掉、出現 ●、提示要按儲存', len(seen) == k and c and float(c['v']) == punch.get('hours') and not c['man'] and '●' in btn() and '儲存工時' in msg(), (c, btn(), msg()))
                sv = save()
                ins = (sv[0].get('inputs') or {}) if sv else {}
                ok(bname + ' C 存檔送 E3、_edit 空、自訂加薪與宿舍費還在', sv and ins.get('E3', {}).get('_edit') == [] and ins['E3'].get('custom_add_amt') == 300 and ins['E3'].get('dorm_override') == 1500, ins.get('E3'))
                r = rows11()
                ok(bname + ' C 工時表 E3：hours_manual=2、時數空白、自訂加薪 300、宿舍費 1500、餐費勾選 1', [(x['emp_id'], str(x['hours_manual']), x['hours'], x['custom_add_amt'], x['dorm_override'], x['meal_on']) for x in r] == [('E3', '2', '', 300, 1500, 1)], r)
                t('approve', d='2026-11-23', id='E3', h=8)
                openp(reset=False)
                ok(bname + ' C 補核定 8H 後重新整理：E3 時數＝打卡值＋8、沒有手填說明', att('E3', 'hours') == punch.get('hours') + 8 and (nametag('E3') or {}).get('tag') == '', (att('E3', 'hours'), nametag('E3')))

            # ── D 別的分頁先存 ──
            if not ONLY or 'D' in ONLY:
                openp()
                ver = t('post', body={'action': 'payroll_month', 'ym': '2026-11', 'inputs': {}, 'att_fmt': 2})['att_ver']
                other = t('post', body={'action': 'payroll_input_set', 'ym': '2026-11', 'att_fmt': 2, 'att_ver': ver, 'inputs': {'E4': {'custom_add_label': '別人', 'custom_add_amt': 99, '_edit': []}}})
                ok(bname + ' D 前提：另一個分頁存了 E4', other.get('ok') and [x['emp_id'] for x in rows11()] == ['E4'], other)
                setf('E1', 'custom_ded_label', '借支'); setf('E1', 'custom_ded_amt', 100)
                sv = save()
                ok(bname + ' D 這個分頁再存：被擋、提示要重新整理、● 還在、工時表沒變（E4 那筆沒被蓋掉）', sv and CONFLICT in msg() and '●' in btn() and [x['emp_id'] for x in rows11()] == ['E4'], (msg(), btn(), rows11()))
                pg.evaluate('ATT_DIRTY=false; 0')   # 模擬使用者選擇放棄、重新整理
                openp(reset=False)
                setf('E1', 'custom_ded_label', '借支'); setf('E1', 'custom_ded_amt', 100)
                save()
                ok(bname + ' D 重新整理後再存：成功，E1、E4 都在', sorted(x['emp_id'] for x in rows11()) == ['E1', 'E4'], rows11())
                setf('E1', 'custom_ded_amt', 120); save()
                ok(bname + ' D 不重新整理再改再存：成功（用存檔回的新版本）', [x['custom_ded_amt'] for x in rows11() if x['emp_id'] == 'E1'] == [120], rows11())

            # ── E 舊後端 ──
            if not ONLY or 'E' in ONLY:
                cfg['legacy'] = True
                openp([OLD_E3])
                ok(bname + ' E 舊後端：沒有手填標示、沒有「改回打卡」', not pg.query_selector('#attTbl td.att-man') and not pg.query_selector('#attTbl .att-mtag'))
                setf('E1', 'custom_add_amt', 500)
                sv = save()
                ins = (sv[0].get('inputs') or {}) if sv else {}
                ok(bname + ' E 舊後端：照舊存法（送所有有數字的人、不帶 att_fmt／版本、沒有 _edit）', sv and sorted(ins.keys()) == ['E1', 'E2', 'E3', 'E4'] and 'att_fmt' not in sv[0] and not any('_edit' in v for v in ins.values()),
                   [(sorted(x.get('inputs', {}).keys()), x.get('att_fmt')) for x in sv])
                cfg.pop('legacy', None)

            # ── F 守門 ──
            if not ONLY or 'F' in ONLY:
                openp([OLD_E3])
                ok(bname + ' F 整批清除按鈕文字', pg.inner_text('button[onclick="clearAtt()"]') == '清除本月全部手填（連自訂加扣一起刪，還原成打卡歸集）', pg.inner_text('button[onclick="clearAtt()"]'))
                setf('E1', 'custom_add_amt', 10)
                cfg['hold'] = True
                pg.evaluate("ATT_DIRTY=false; loadMonth(); 0"); pg.wait_for_timeout(400)
                k = len(seen); pg.evaluate("$('msg').textContent=''; saveAtt(); 0"); pg.wait_for_timeout(600)
                ok(bname + ' F 讀取在途按儲存：不送、提示「讀取中…」', not [x for x in seen[k:] if x.get('action') == 'payroll_input_set'] and msg() == '讀取中…', msg())
                cfg['hold'] = False; held = cfg.pop('held', None)
                if held: held.continue_()
                pg.wait_for_timeout(2500)
                del dialogs[:]; k = len(seen)
                pg.click('button[onclick="clearAtt()"]'); pg.wait_for_timeout(3500)
                cl = [x for x in seen[k:] if x.get('action') == 'payroll_input_set']
                ok(bname + ' F 整批清除：確認框講清楚會一起刪自訂加扣、可改按「改回打卡」', dialogs and '自訂加薪、自訂扣款' in dialogs[0] and '改回打卡' in dialogs[0], dialogs[:1])
                ok(bname + ' F 確認後：送空的工時（帶版本）、11 月工時列清光', cl and cl[0].get('inputs') == {} and cl[0].get('att_ver') and rows11() == [], (cl[:1], rows11()))
            # ── G 外部審查第一輪擋項 1＋主管規則「時數只認整數或 .25、.5、.75」（第二輪）；存後重算不送畫面舊值 ──
            if not ONLY or 'G' in ONLY:
                openp()
                h0 = att('E1', 'hours'); h2 = att('E2', 'hours')
                setf('E1', 'hours', round(h0 + 0.004, 3))
                ok(bname + ' G 改成 +0.004：輸入當下紅色提示時數規則', '時數只能填整數或 .25、.5、.75' in msg(), msg())
                setf('E1', 'custom_add_label', '加給'); setf('E1', 'custom_add_amt', 500)
                sv = save()
                ok(bname + ' G 按儲存：不送、提示「無法儲存」並點名那一格、沒有「存檔完成」、● 還在、工時表沒動', not sv and '無法儲存：時數只能填整數或 .25、.5、.75' in msg() and '本店核定時數' in msg() and '存檔完成' not in btn() and '●' in btn() and rows11() == [],
                   (msg(), btn(), rows11()))
                t('approve', d='2026-11-23', id='E2', h=8)   # 開頁之後 E2 補核定 8H（畫面上還是舊值）
                setf('E1', 'hours', h0 + 0.25)
                k = len(seen); sv = save()
                calc = [x for x in seen[k:] if x.get('action') == 'payroll_calc']
                r = rows11()
                ok(bname + ' G 改成 +0.25：照存，工時表 E1 時數＝畫面上的值（手填）、加薪 500', sv and sv[0]['inputs']['E1'].get('_edit') == ['hours'] and [(x['emp_id'], x['hours'], x['custom_add_amt']) for x in r] == [('E1', h0 + 0.25, 500)], r)
                ok(bname + ' G 存後重算送 {}（試算表是正本，不拿畫面上開頁時的出勤值去算）', calc and calc[0].get('inputs') == {}, [c.get('inputs') for c in calc][:1])
                th = pg.evaluate("(RESULTS.find(x=>String(x.emp_id)==='E2')||{}).total_hours")
                ok(bname + ' G 存後重算的 E2 時數＝最新打卡（開頁後補核定的 8H 有算進去）', th == h2 + 8, (th, h2))
                ok(bname + ' G 沒有頁面錯誤、● 已消失', not errs and '●' not in btn(), (btn(), errs[:3]))
            # ── H 外部審查第二輪擋項 2：畫面未存的不合規則時數，「重新計算」「鎖定本月」不送 ──
            if not ONLY or 'H' in ONLY:
                openp()
                h0 = att('E1', 'hours')
                setf('E1', 'hours', h0 + 0.1)
                k = len(seen); pg.evaluate("$('msg').textContent=''; doCalc(); 0"); pg.wait_for_timeout(1500)
                ok(bname + ' H 未存 +0.1 按「重新計算」：不送 payroll_calc、紅字提示時數規則', not [x for x in seen[k:] if x.get('action') == 'payroll_calc'] and '時數只能填整數或 .25、.5、.75' in msg(), msg())
                k = len(seen); pg.evaluate("$('msg').textContent=''; toggleLock(); 0"); pg.wait_for_timeout(1500)
                ok(bname + ' H 未存 +0.1 按「鎖定本月」：不送 payroll_finalize、提示時數規則', not [x for x in seen[k:] if x.get('action') == 'payroll_finalize'] and '時數只能填整數或 .25、.5、.75' in msg(), msg())
                setf('E1', 'hours', h0 + 0.25)
                k = len(seen); pg.evaluate("doCalc(); 0"); pg.wait_for_timeout(3000)
                calc = [x for x in seen[k:] if x.get('action') == 'payroll_calc']
                ok(bname + ' H 改成 +0.25 再重算：送出（帶 att_fmt 2、att_edit 標 E1 時數）', calc and calc[0].get('att_fmt') == 2 and (calc[0].get('att_edit') or {}).get('E1') == ['hours'] and calc[0]['inputs']['E1']['hours'] == h0 + 0.25, [ (c.get('att_fmt'), (c.get('att_edit') or {}).get('E1')) for c in calc][:1])
                ok(bname + ' H 沒有頁面錯誤', not errs, errs[:3])
                pg.evaluate('ATT_DIRTY=false; 0')
            b.close()
finally:
    try: proc.terminate(); proc.wait(timeout=10)
    except Exception: pass
n_ok = sum(1 for _, c in results if c); n_bad = len(results) - n_ok
print('\n小計：通過 %d、失敗 %d' % (n_ok, n_bad))
sys.exit(1 if n_bad else 0)
