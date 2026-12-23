"""表單簽核 LINE 私訊 v1.2（打卡端）上線包共用：光復打卡 Apps Script **只換 ApvNotify.js 一個檔**（2026-12-23 寫；只寫不執行）。
v1.2＝董事長、執行長私訊第一行可以是招呼語（apvNotifyTextOk_ 放寬；見 apps-script/ApvNotify.gs 檔頭與 tests/fixtures/apv-notify-greet-v1.json）。

做法與上一包 tools/apv-notify-deploy（光復 @395）同一套：預設只檢查（唯讀，--dry-run 是同一個意思）、--go 才推；時段、鎖、三方比對、拉回比對、退回。
差別：
  ‧只動 ApvNotify.js；LineHub.js、AttAlert.js、ApvBind.js、程式碼.js 等一個位元組都不碰（服務中的 LineHub.js 含未合併的 PR #244 內容，所以更不能整檔換）。
  ‧**先驗線上版**：服務中的 ApvNotify.js 必須剛好是上一包上線的那一版（sha1＝EXPECT_OLD_SHA1，也就是 origin/main 3e10a07 的 ApvNotify.gs），
    ApvBind.js 也要是上一包那一版，LineHub.js 要還有處理行；雲端 HEAD＝服務中＝mala-gas 三方一致。任何一項不符就停，不換。
狀態資料夾（.lock、runs）在 ~/加盟名單平台/_brain_out/apv-exec-deploy/（與上一包分開；別包掃 _brain_out/*/.lock 看得到本包的鎖）；
鏡像鎖 ~/dzy-mini-playbook/docs/clock-to-mini/apv-exec/.lock。只檢查完全不建這些、不寫 mala-gas；clasp pull 只拉到系統暫存資料夾、比完就刪。
測試：環境變數 APV_TEST=1 時所有路徑改用 APV_* 指定的假目錄、時間用 APV_NOW、探針跳過。
"""
import datetime, hashlib, json, os, pathlib, re, shutil, subprocess, sys, tempfile, time, urllib.request

TEST = os.environ.get('APV_TEST') == '1'
HOME = pathlib.Path.home()
PKG = pathlib.Path(__file__).resolve().parent
REPO = pathlib.Path(os.environ.get('APV_REPO') or (HOME / 'dev' / 'mala-clock-in'))
GAS = pathlib.Path(os.environ.get('APV_GAS') or (HOME / 'dev' / 'mala-gas'))
GDIR = 'mala-clock-in'                                    # 光復的 clasp 資料夾
PB = pathlib.Path(os.environ.get('APV_PB') or (HOME / 'dzy-mini-playbook' / 'docs'))
BRAIN_OUT = pathlib.Path(os.environ.get('APV_BRAIN_OUT') or (HOME / '加盟名單平台' / '_brain_out'))
OUT = pathlib.Path(os.environ.get('APV_OUT') or (BRAIN_OUT / 'apv-exec-deploy'))
LOCK = OUT / '.lock'
MIRROR_NAME = 'apv-exec'
MIRROR_LOCK_DIR = PB / 'clock-to-mini' / MIRROR_NAME
MIRROR_LOCK = MIRROR_LOCK_DIR / '.lock'
RUNS = OUT / 'runs'
NEW_FILE = 'ApvNotify.js'          # 唯一要換的檔（＝apps-script/ApvNotify.gs）
TOUCHED = (NEW_FILE,)
# 上一包（tools/apv-notify-deploy，來源 mala-clock-in 3e10a07，光復 @395）上線後的預期版本；sha1 取自該包 runs/gf.json 的 new_sha1
EXPECT_OLD_SHA1 = {'ApvNotify.js': 'c8c671d1584af10f1cf5eb893723040ea30109be', 'ApvBind.js': 'b0cfe1ba5e3c510e1462f2a787bcc680cf8f34fa'}
INFO_OLD_SHA1 = {'AttAlert.js': 'f59200af5064d9eca63d2e4b6dea155f35c90274', 'LineHub.js': '9d725ccfe821b96650889c9218e6765766848360'}   # 只提示，不擋（LineHub.js 可能因別包而變）
OLD_REF = '3e10a07'
if TEST:   # 假跑用：預期的舊版指紋改由測試指定（真的上線時 TEST 一定是關的）
    EXPECT_OLD_SHA1 = json.loads(os.environ.get('APV_EXPECT_OLD') or json.dumps(EXPECT_OLD_SHA1))
    INFO_OLD_SHA1 = json.loads(os.environ.get('APV_INFO_OLD') or json.dumps(INFO_OLD_SHA1))
    OLD_REF = os.environ.get('APV_OLD_REF') or OLD_REF
MAX_DIFF = 120                     # 新舊 ApvNotify 差異行數上限（超過＝跟預期差太多，停）
NEW_MARK = 'APV_NOTIFY_TEXT_HEAD2'     # 新版一定要有的標記（確認拿到的是 v1.2）
HANDLER_KEY = 'line_hub_apv_notify:'   # 服務中 LineHub.js 要還有這一行（上一包插的）
HOOK_KEY = 'apvBindTry_('
TPE = datetime.timezone(datetime.timedelta(hours=8))

# ---------------- 時段（台北，分鐘；照上一包與九店上線包同一套）----------------
ALLOWED = ((1 * 60, 3 * 60 + 15, '每天 01:00–03:15'), (14 * 60, 16 * 60 + 30, '每天 14:00–16:30'))
HARD_BLOCKS = ((3 * 60 + 20, 4 * 60 + 50, '快速通道禁止時段（04:30 打卡備份、05:00 每天重算前後）'),
               (5 * 60 + 25, 7 * 60 + 10, '光復 06:00 薪資草稿重算（跑雲端 HEAD）'),
               (8 * 60 + 25, 11 * 60, '光復 09:00 排程、上午打卡尖峰、08:50 考勤摘要（含 08:25–09:20）'),
               (19 * 60 + 50, 22 * 60, '打烊打卡尖峰'))
LEAD_MIN = 5              # 硬擋開始前幾分鐘就不能部署（換版約 4 分鐘，不可跨進去）
SETTLE_DAYS = 5           # 每月 1–5 號（薪資結算期）--go 一律拒絕
WINDOW_MARGIN_MIN = 15    # 帶 --window-ok 放寬時，距下一個硬擋開始不到這麼多分鐘就仍拒絕


def say(ok, msg):
    print(('✅ ' if ok else '❌ ') + msg, flush=True)


def note(msg):
    print('   ' + msg, flush=True)


def sha1(b):
    return hashlib.sha1(b).hexdigest()


def run(cmd, cwd=None, inp=None, timeout=None):
    return subprocess.run(cmd, cwd=str(cwd) if cwd else None, capture_output=True, text=True, input=inp, timeout=timeout)


def now_tpe():
    if TEST and os.environ.get('APV_NOW'):
        return datetime.datetime.fromisoformat(os.environ['APV_NOW']).astimezone(TPE).replace(tzinfo=None)
    return datetime.datetime.now(TPE).replace(tzinfo=None)


def hm_txt(m):
    m %= 1440
    return f'{m // 60:02d}:{m % 60:02d}'


def time_gate(now=None, window_ok=None, margin=True):
    """回 (等級, 說明)：'ok' 在允許時段；'hard' 硬擋（含開始前 LEAD_MIN 分，不可放寬）；'out' 不在允許時段也不在硬擋（--go 拒絕）；
    帶 window_ok（主管原話）時 'out' 可變 'wok'（放行）或 'tight'（距下一個硬擋開始不到 WINDOW_MARGIN_MIN 分，仍拒絕）。"""
    now = now or now_tpe()
    hm = now.hour * 60 + now.minute
    txt = now.strftime('%m/%d %H:%M')
    for a, b, why in HARD_BLOCKS:
        if a - LEAD_MIN <= hm < b:
            return 'hard', f'現在 {txt}（台北）在硬性拒絕時段 {hm_txt(a - LEAD_MIN)}–{hm_txt(b)}（{why}，含開始前 {LEAD_MIN} 分）' + ('；帶了時段放寬也不放行' if window_ok else '')
    for a, b, nm in ALLOWED:
        if a <= hm < b:
            return 'ok', f'現在 {txt}（台北）在允許時段（{nm}）'
    base = f'現在 {txt}（台北）不在允許時段（每天 01:00–03:15、每天 14:00–16:30）：--go 會拒絕'
    if not window_ok:
        return 'out', base
    nxt = min((a - LEAD_MIN - hm) % 1440 for a, b, why in HARD_BLOCKS)
    if margin and nxt < WINDOW_MARGIN_MIN:
        return 'tight', f'{base}；帶了時段放寬，但距下一個硬擋開始（{hm_txt(hm + nxt)}）只剩 {nxt} 分：--go 仍拒絕'
    return 'wok', f'現在 {txt}（台北）不在允許時段，時段放寬：{window_ok}（距下一個硬擋開始 {hm_txt(hm + nxt)} 還有 {nxt} 分）'


def settle_block(now=None):
    now = now or now_tpe()
    if now.day <= SETTLE_DAYS:
        return f'今天是每月 1–{SETTLE_DAYS} 號（薪資結算期）：打卡後端不上線（沒有放寬參數；6 號以後再來）'
    return None


def update_all_running():
    """正在跑的 update-all（只回 pid 與指令前 80 字；不用 pgrep -f）。"""
    if TEST:
        p = OUT / 'ps.txt'
        txt = p.read_text(encoding='utf-8') if p.exists() else ''
    else:
        txt = run(['ps', '-axo', 'pid=,command='], timeout=20).stdout
    rx = re.compile(r'(?:^|[\s/])update-all\.(?:sh|js)(?:\s|$)')
    out = []
    for ln in txt.splitlines():
        ln = ln.strip()
        if ln and str(os.getpid()) != ln.split()[0] and rx.search(ln):
            out.append(ln[:80])
    return out


# ---------------- 鎖 ----------------

def other_locks():
    """別包的鎖（存在才回 {名稱: 路徑}）：_brain_out 深度 1–4、playbook clock-to-mini/*、att179。本包自己的不算；work／test-tmp 底下的不算。"""
    out = {}
    own = OUT.resolve()
    for pat in ('*/.lock', '*/*/.lock', '*/*/*/.lock', '*/*/*/*/.lock'):
        for lk in sorted(BRAIN_OUT.glob(pat)):
            rel = lk.relative_to(BRAIN_OUT).parts
            if lk.parent.resolve() != own and 'work' not in rel and not any(x.endswith('test-tmp') for x in rel):
                out['_brain_out/' + '/'.join(rel[:-1])] = lk
    for lk in sorted((PB / 'clock-to-mini').glob('*/.lock')):
        if lk.parent.name != MIRROR_NAME:
            out['clock-to-mini/' + lk.parent.name] = lk
    a = PB / 'att179' / '.lock'
    if a.exists():
        out['att179'] = a
    return out


def acquire_lock():
    try:
        OUT.mkdir(parents=True, exist_ok=True)
        LOCK.mkdir()
    except FileExistsError:
        return False, f'本包的鎖在（{LOCK}）：deploy／rollback 正在跑。確定沒有在跑再 rmdir 它。'
    try:
        MIRROR_LOCK_DIR.mkdir(parents=True, exist_ok=True)
        MIRROR_LOCK.mkdir()
    except FileExistsError:
        LOCK.rmdir()
        return False, f'本包的鏡像鎖在（{MIRROR_LOCK}）：上次沒清乾淨或正在跑。確定沒有在跑再 rmdir 它。'
    except OSError as e:
        LOCK.rmdir()
        return False, f'建不了鏡像鎖（{type(e).__name__}）'
    return True, ''


def release_lock():
    shutil.rmtree(MIRROR_LOCK, ignore_errors=True)
    try:
        MIRROR_LOCK_DIR.rmdir()
    except OSError:
        pass
    shutil.rmtree(LOCK, ignore_errors=True)


# ---------------- 來源（git，唯讀）----------------

def git_show(ref, path):
    r = run(['git', '-C', str(REPO), 'show', f'{ref}:{path}'])
    return r.stdout.encode('utf-8') if r.returncode == 0 else None


def resolve_source(ref, expect):
    """回 (ok, 說明清單, 資料 dict)。讀 ref 的 ApvNotify.gs；要含 v1.2 標記；來源指紋＝它的 sha1（--expect 比對前綴）。"""
    r = run(['git', '-C', str(REPO), 'rev-parse', '--verify', '-q', ref + '^{commit}'])
    if r.returncode:
        return False, [f'找不到 commit {ref}（先 git -C {REPO} fetch origin）'], None
    full = r.stdout.strip()
    apv = git_show(full, 'apps-script/ApvNotify.gs')
    if apv is None:
        return False, [f'{full[:12]} 讀不到 apps-script/ApvNotify.gs'], None
    if NEW_MARK.encode() not in apv:
        return False, [f'{full[:12]} 的 ApvNotify.gs 沒有 {NEW_MARK}：這不是 v1.2 招呼語版'], None
    fp = sha1(apv)
    if expect and not fp.startswith(expect.lower()):
        return False, [f'{full[:12]} 的 ApvNotify.gs 指紋 {fp[:12]} ≠ --expect-apv {expect}：來源不是你核對過的那一版'], None
    old = git_show(OLD_REF, 'apps-script/ApvNotify.gs')
    msgs = [f'來源 {full[:12]}：ApvNotify.gs sha1 {fp[:12]}（{len(apv.splitlines())} 行）']
    if old is not None:
        okold = sha1(old) == EXPECT_OLD_SHA1['ApvNotify.js']
        msgs.append(f'上一包來源 {OLD_REF} 的 ApvNotify.gs sha1 {sha1(old)[:12]} ' + ('＝預期的線上版' if okold else '≠ 預期的線上版（程式裡的常數需要人工核對）'))
        if not okold:
            return False, msgs, None
    merged = run(['git', '-C', str(REPO), 'merge-base', '--is-ancestor', full, 'origin/main']).returncode == 0
    return True, msgs, {'full': full, 'apv': apv, 'old_repo': old, 'merged': merged, 'fp': fp}


def diff_stat(old, new):
    import difflib
    d = [l for l in difflib.unified_diff(old.decode().splitlines(), new.decode().splitlines(), lineterm='', n=0) if l[:1] in '+-' and l[:3] not in ('+++', '---')]
    return sum(1 for l in d if l[0] == '+'), sum(1 for l in d if l[0] == '-')


def node_check(b, name):
    d = tempfile.mkdtemp()
    try:
        p = pathlib.Path(d) / name
        p.write_bytes(b)
        r = run(['node', '--check', str(p)])
        return r.returncode == 0, (r.stderr or '')[-200:]
    finally:
        shutil.rmtree(d, ignore_errors=True)


def serving_state_check(H):
    """服務中（＝雲端 HEAD）的檔是不是上一包上線後的預期版。回 (ok, 說明清單)。
    ApvNotify.js、ApvBind.js 必須逐位元組＝預期 sha1；LineHub.js 要還有處理行與私訊攔截；AttAlert.js、LineHub.js 與上一包不同只提示。"""
    msgs, ok = [], True
    for f, want in EXPECT_OLD_SHA1.items():
        b = H.get(f)
        if b is None:
            ok = False; msgs.append(f'❌服務中沒有 {f}（上一包沒上線？）')
        elif sha1(b) != want:
            ok = False; msgs.append(f'❌服務中 {f} sha1 {sha1(b)[:12]} ≠ 上一包上線的 {want[:12]}（線上被改過或不是 @395 那版）')
        else:
            msgs.append(f'{f} sha1 {want[:12]}＝上一包（3e10a07、光復 @395）上線的版本')
    lh = H.get('LineHub.js')
    if lh is None or HANDLER_KEY not in lh.decode('utf-8', 'replace') or HOOK_KEY not in lh.decode('utf-8', 'replace'):
        ok = False; msgs.append('❌服務中 LineHub.js 找不到上一包插的處理行或私訊攔截')
    else:
        msgs.append('LineHub.js 仍有處理行（line_hub_apv_notify）與私訊攔截（apvBindTry_）')
    for f, want in INFO_OLD_SHA1.items():
        b = H.get(f)
        if b is not None and sha1(b) != want:
            msgs.append(f'提示：{f} 現在 sha1 {sha1(b)[:12]} 跟上一包上線時（{want[:12]}）不同（別包動過；本包不碰它，不擋）')
    return ok, msgs


# ---------------- clasp ----------------

def stores():
    raw = git_show('origin/main', 'tools/stores.json') if not TEST else (REPO / 'tools' / 'stores.json').read_bytes()
    return json.loads(raw.decode('utf-8'))


def gf_dep_id():
    api = [s['api'] for s in stores() if s['code'] == ''][0]
    return re.search(r'/s/([^/]+)/exec', api).group(1), api


def clasp(args, cdir):
    return run(['clasp'] + args, cwd=cdir)


def serving(dep):
    for _ in range(3):
        r = clasp(['list-deployments'], GAS / GDIR)
        m = re.search(re.escape(dep) + r'\s+@(\d+)', r.stdout + r.stderr)
        if m:
            return m.group(1)
        time.sleep(0 if TEST else 3)
    return None


SERVE_STEP_S, SERVE_TOTAL_S, SERVE_TRIES_TEST = 10, 180, 19


def wait_serving(dep, want):
    """redeploy 後 Google 的 list-deployments 常慢一拍：每 10 秒重查，最多約 180 秒。回最後看到的版號。"""
    t0, n = time.time(), 0
    while True:
        n += 1
        v = serving(dep)
        if v == want:
            if n > 1:
                note(f'第 {n} 次查到服務中 @{v}（等了 {int(time.time() - t0)} 秒）')
            return v
        more = n < SERVE_TRIES_TEST if TEST else time.time() - t0 + SERVE_STEP_S <= SERVE_TOTAL_S
        if not more:
            note(f'第 {n} 次：服務中 @{v}（預期 @{want}）；已等 {int(time.time() - t0)} 秒仍不是')
            return v
        note(f'第 {n} 次：服務中 @{v}（預期 @{want}）；{SERVE_STEP_S} 秒後重查')
        time.sleep(0 if TEST else SERVE_STEP_S)


def pull(ver=None):
    """拉到系統暫存資料夾（不印內容）。回 (檔案目錄, clasp 設定目錄)。唯讀：clasp pull 只讀雲端。"""
    tmp = pathlib.Path(tempfile.mkdtemp(prefix='apvexec-')); cdir = pathlib.Path(tempfile.mkdtemp(prefix='apvexec-'))
    conf = json.loads((GAS / GDIR / '.clasp.json').read_text(encoding='utf-8')); conf['rootDir'] = str(tmp)
    (cdir / '.clasp.json').write_text(json.dumps(conf), encoding='utf-8')
    out = ''
    for _ in range(3):
        r = clasp(['pull'] + (['--versionNumber', str(ver)] if ver else []), cdir)
        if not r.returncode:
            return tmp, cdir
        out = (r.stdout + r.stderr)[-200:]
        time.sleep(0 if TEST else 5)
    raise RuntimeError('clasp pull 失敗（' + out.replace('\n', ' ') + '）')


def files_of(d):
    d = pathlib.Path(d)
    return {f.name: f.read_bytes() for f in sorted(d.iterdir()) if f.is_file() and not f.name.startswith('.')}


def rm(*dirs):
    for d in dirs:
        if d:
            shutil.rmtree(d, ignore_errors=True)


def gas_clean():
    if not (GAS / '.git').exists():
        return False, f'{GAS} 不是 git repo'
    br = run(['git', '-C', str(GAS), 'rev-parse', '--abbrev-ref', 'HEAD']).stdout.strip()
    st = run(['git', '-C', str(GAS), 'status', '--porcelain', '--', GDIR]).stdout.strip()
    if br != 'main':
        return False, f'mala-gas 不在 main（在 {br}）'
    if st:
        return False, f'mala-gas {GDIR}/ 有 {len(st.splitlines())} 個未提交改動（不印內容）'
    return True, 'mala-gas 在 main、mala-clock-in/ 乾淨'


def three_way(dep):
    """雲端 HEAD＝服務中（全部檔案）、~/dev/mala-gas/mala-clock-in＝HEAD。回 (ok, before, H, 說明清單, (tmp, cdir))。"""
    msgs = []
    before = serving(dep)
    if not before:
        return False, None, None, ['找不到光復的部署'], None
    tmp, cdir = pull()
    srv, sdir = pull(before)
    H, V = files_of(tmp), files_of(srv)
    rm(srv, sdir)
    ok = True
    if set(H) != set(V):
        ok = False; msgs.append(f'雲端 HEAD 與服務中 @{before} 的檔案清單不同：{sorted(set(H) ^ set(V))}')
    diff = sorted(f for f in H if f in V and H[f] != V[f])
    if diff:
        ok = False; msgs.append(f'雲端 HEAD 有還沒上線的改動 {diff}（redeploy 會連帶上線）：不可部署')
    ldiff = sorted(f for f in H if not (GAS / GDIR / f).exists() or (GAS / GDIR / f).read_bytes() != H[f])
    if ldiff:
        ok = False; msgs.append(f'~/dev/mala-gas/{GDIR} 跟雲端 HEAD 不同：{ldiff}')
    if ok:
        msgs.append(f'雲端 HEAD＝服務中 @{before}＝mala-gas（{len(H)} 檔）')
    return ok, before, H, msgs, (tmp, cdir)


def save_run(obj):
    RUNS.mkdir(parents=True, exist_ok=True)
    p = RUNS / 'gf.json'
    p.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding='utf-8')
    os.chmod(p, 0o600)


def load_run():
    p = RUNS / 'gf.json'
    return json.loads(p.read_text(encoding='utf-8')) if p.exists() else None


def probe(api):
    """錯的服務金鑰打服務動作：已部署的光復回 unauthorized（驗證服務還活著、新版沒把整個後端弄壞）。不帶任何真金鑰、不會發訊息。
    注意：這個探針測不出新的招呼語規則（那要真金鑰＋真收件人）；規則是否生效靠「拉回逐檔比對」確認線上檔案＝新版。"""
    if TEST:
        return os.environ.get('APV_PROBE') or 'unauthorized'
    body = json.dumps({'action': 'line_hub_apv_notify', 'v': 1, 'svc_key': 'wrong-key-probe', 'items': []}).encode()
    last = None
    for _ in range(3):
        try:
            req = urllib.request.Request(api, data=body, headers={'Content-Type': 'text/plain'})
            last = json.load(urllib.request.urlopen(req, timeout=90)).get('error')
            if last == 'unauthorized':
                return last
        except Exception as e:   # 只留種類
            last = 'ERR:' + type(e).__name__
        time.sleep(10)
    return last
