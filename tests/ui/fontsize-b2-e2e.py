# 薪酬頁字體大小（第 2 批，2026-12-05）：假後端（mock/mock_server.py）＋Playwright，只開本機，不連任何正式服務。
# 用法：python3 tests/ui/fontsize-b2-e2e.py <截圖資料夾> [引擎 chromium|webkit]
#   環境變數 FZ2_ROOT＝含 payroll.html 與 mock/ 的資料夾（預設 repo 根目錄；指到改動前的副本就能拍「改前」截圖）
#   假資料由 tests/election-day-emp.test.js 的 world() 算出（虛構同仁「測試甲～」），單位名稱是假的；假後端開在隨機埠、只綁本機，
#   跑完用自己的程序代號收掉並刪掉 mock/mock_data.json。
# 做什麼：模擬管理系統（host 頁＋iframe＋dzy-payroll-call 橋接），網址帶 fz=1|2|3，逐一拍 儀表板／員工設定／薪資計算（含人事成本卡）／薪資單，
#   桌面 1280 與手機 375 各一輪；每張量：是否左右捲（頁面層級）、body／表格字級；有 FZ2_CHECK=1 時印出 ok／✗。
import json, os, shutil, socket, subprocess, sys, time, urllib.request

ROOT = os.path.abspath(os.environ.get('FZ2_ROOT') or os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = sys.argv[1] if len(sys.argv) > 1 else None
ENGINE = sys.argv[2] if len(sys.argv) > 2 else 'chromium'
CODE_ROOT = os.path.abspath(os.environ.get('FZ2_CODE') or os.path.join(os.path.dirname(__file__), '..', '..'))   # 假資料的產生器用目前這份 repo 的（資料與字級無關）
if OUT: os.makedirs(OUT, exist_ok=True)
MOCK = os.path.join(ROOT, 'mock'); DATA = os.path.join(MOCK, 'mock_data.json')
NODE = shutil.which('node') or os.path.expanduser('~/.local/node/bin/node')

SEEDJS = r'''
const path = require('path'), fs = require('fs');
const T = fs.readFileSync(path.join(process.argv[1], 'tests/election-day-emp.test.js'), 'utf8');
const cut = T.indexOf("const BASE_REF");
const mod = { exports: {} };
new Function('require', 'module', '__dirname', T.slice(0, cut).replace("'use strict';", '') + '\nmodule.exports = { world };')(require, mod, path.join(process.argv[1], 'tests'));
const only = 'abcdefghijklm'.split('');
const w = mod.exports.world({ elec: ['a', 'b', 'g'], only });
const res = w.F('handlePayrollCalc')({ admin_key: 'x', ym: '2026-11', store: 'SSLGF' });
const nm = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥'.split('');
const master = w.DB.master.map((m, i) => Object.assign({}, m, { name: '測試' + nm[i] }));
const results = res.results.map((r, i) => Object.assign({}, r, { name: '測試' + nm[i], ym: '2026-11', status: 'draft' }));
process.stdout.write(JSON.stringify({ master, results }));
'''
sd = json.loads(subprocess.run([NODE, '-e', SEEDJS, CODE_ROOT], cwd=os.path.join(CODE_ROOT, 'tests'), capture_output=True, text=True, check=True).stdout)

s = socket.socket(); s.bind(('127.0.0.1', 0)); PORT = s.getsockname()[1]; s.close()
proc = subprocess.Popen([sys.executable, 'mock_server.py'], cwd=MOCK, env=dict(os.environ, MOCK_PORT=str(PORT), MOCK_NODE=NODE),
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
BASE = 'http://localhost:%d' % PORT
def api(action, **b):
    req = urllib.request.Request(BASE + '/api', data=json.dumps(dict(action=action, admin_key='test-admin', **b)).encode(), headers={'Content-Type': 'text/plain'})
    return json.loads(urllib.request.urlopen(req, timeout=20).read())
def seed():
    d = json.load(open(DATA, encoding='utf-8'))
    p = d.setdefault('payroll', {})
    p['master'] = sd['master']; p['hol_emp'] = []
    p['run'] = [dict(r, status='draft') for r in sd['results']] + [dict(r, status='draft', ym='2026-10') for r in sd['results']] + [dict(r, status='draft', ym='2026-09') for r in sd['results']]
    p['holiday'] = [{'ym': '2026-11', 'red_days': 9, 'note': '', 'dates': '', 'store': ''}]
    p['store'] = [{'code': 'SSLGF', 'name': '麻的小辛辣 新竹光復店', 'active': True}]
    p.setdefault('config', {})['payday'] = 10
    json.dump(d, open(DATA, 'w', encoding='utf-8'), ensure_ascii=False)

HOST = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<style>html,body{margin:0;background:#fff}iframe{border:0;display:block;width:100%%}</style>
<iframe id=f src="/payroll.html?embed=dzy&ui=new&store=SSLGF%s" style="height:%dpx"></iframe>
<script>
const f=document.getElementById('f');
window.addEventListener('message',async e=>{
  const d=e.data||{};
  if(d.type==='dzy-payroll-call'){
    const r=await fetch('/api',{method:'POST',body:JSON.stringify(Object.assign({action:d.action,admin_key:'test-admin'},d.body))}).then(r=>r.json());
    f.contentWindow.postMessage({type:'dzy-payroll-result',v:1,id:d.id,result:r},location.origin);
  }
});
</script>"""

results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('✓ ' if cond else '✗ ') + name + (' ' + str(extra) if extra and not cond else ''), flush=True)

PANELS = [('dash', '儀表板'), ('emp', '員工設定'), ('run', '薪資計算'), ('slip', '薪資單')]
try:
    for _ in range(50):
        try: urllib.request.urlopen(BASE + '/payroll.html', timeout=1); break
        except Exception: time.sleep(0.2)
    api('payroll_master_get')
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = getattr(pw, ENGINE).launch()
        for fz in [int(x) for x in (os.environ.get('FZ2_LEVELS') or '1,2,3').split(',')]:
            for (vw, vh, tag) in ((1280, 900, 'pc'), (375, 812, 'm375')):
                seed()
                ctx = b.new_context(viewport={'width': vw, 'height': vh}, device_scale_factor=1)
                pg = ctx.new_page(); errs = []
                pg.on('pageerror', lambda e: errs.append(str(e)))
                hostq = ('&fz=%d' % fz) if fz else ''
                pg.route(BASE + '/__host', lambda route, req, hq=hostq: route.fulfill(status=200, content_type='text/html; charset=utf-8', body=HOST % (hq, vh)))
                pg.goto(BASE + '/__host', wait_until='load'); time.sleep(4)
                fr = pg.frame_locator('#f')
                frame = pg.frames[1]
                for p, label in PANELS:
                    frame.evaluate("(p)=>document.querySelector('#nav button[data-p=\"'+p+'\"]').click()", p); time.sleep(1.2)
                    if p == 'slip':
                        frame.evaluate("()=>{const s=document.getElementById('slipSel'); if(s&&s.options.length>1){s.selectedIndex=1; s.dispatchEvent(new Event('change'))}}"); time.sleep(0.5)
                    frame.evaluate("()=>{const m=document.getElementById('msg'); if(m) m.style.display='none'}")
                    m = frame.evaluate("""()=>{const h=Math.ceil(document.documentElement.getBoundingClientRect().height);
                      const cs=getComputedStyle(document.body), t=document.querySelector('.panel.on table'), tc=t&&getComputedStyle(t);
                      return {h, scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth, body: parseFloat(cs.fontSize), tbl: tc?parseFloat(tc.fontSize):null, attr: document.documentElement.getAttribute('data-fz'), embed: document.documentElement.classList.contains('embed')}}""")
                    pg.evaluate("(h)=>{document.getElementById('f').style.height=h+'px'}", m['h']); time.sleep(0.4)
                    if OUT: pg.screenshot(path=os.path.join(OUT, 'fz%d-%s-%s.png' % (fz, tag, p)), full_page=True)
                    pg.evaluate("(h)=>{document.getElementById('f').style.height=h+'px'}", vh)
                    print('  fz=%d %s %-4s body=%.2fpx tbl=%s h=%d scrollW=%d/%d data-fz=%s' % (fz, tag, p, m['body'], m['tbl'], m['h'], m['scrollW'], m['clientW'], m['attr']), flush=True)
                    ok('fz=%d %s %s 嵌入頁、沒有 JS 錯誤' % (fz, tag, p), m['embed'] and not errs, errs[:2])
                if tag == 'pc':   # 列印固定標準：不管 fz 多大，列印媒體下 body／表格字級都跟標準一樣
                    pg.emulate_media(media='print')
                    frame.evaluate("(p)=>document.querySelector('#nav button[data-p=\"'+p+'\"]').click()", 'run'); time.sleep(0.5)
                    pm = frame.evaluate("()=>({body:parseFloat(getComputedStyle(document.body).fontSize), tbl:parseFloat(getComputedStyle(document.querySelector('#runTbl')).fontSize)})")
                    ok('fz=%d 列印媒體：body 14px、表格 13px（固定標準）' % fz, abs(pm['body'] - 14) < 0.01 and abs(pm['tbl'] - 13) < 0.01, pm)
                    pg.emulate_media(media='screen')
                ctx.close()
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
