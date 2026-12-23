"""表單簽核 LINE 私訊（打卡端）上線包共用：光復打卡 Apps Script 只新增 ApvNotify.js、LineHub.js 只多一行（2026-12-23；只寫不執行）。

做法與 line-bind-home／req-self-month-1215 同一套：預設只檢查（唯讀）、--go 才推；時段、鎖、三方比對、拉回比對、退回。
差別（重要）：**不整檔換 LineHub.js**。2026-12-23 查：光復服務中的 LineHub.js 比 origin/main 的 LineHub.gs 多了
「不到場加綁主店（line-bind-home，PR #244 未合併）」約 350 行。整檔換成主線版會把它退掉。所以這包只把
`line_hub_apv_notify` 那一行插進「服務中」的 LineHub.js（錨點＝ line_hub_dzy_remind_put 那行的下一行），其餘一個位元組不動。
那一行本身從 --ref 的 LineHub.gs 取出（必須剛好一行），不是寫死在這裡。

狀態資料夾（.lock、runs）在 ~/加盟名單平台/_brain_out/apv-notify-deploy/（不在 repo 裡；別包掃 _brain_out/*/.lock 看得到本包的鎖）；
鏡像鎖 ~/dzy-mini-playbook/docs/clock-to-mini/apv-notify/.lock。只檢查（預設）完全不建這些、不寫 mala-gas；
clasp pull 只拉到系統暫存資料夾、比完就刪。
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
OUT = pathlib.Path(os.environ.get('APV_OUT') or (BRAIN_OUT / 'apv-notify-deploy'))
LOCK = OUT / '.lock'
MIRROR_NAME = 'apv-notify'
MIRROR_LOCK_DIR = PB / 'clock-to-mini' / MIRROR_NAME
MIRROR_LOCK = MIRROR_LOCK_DIR / '.lock'
RUNS = OUT / 'runs'
NEW_FILE = 'ApvNotify.js'          # 新增的檔（＝apps-script/ApvNotify.gs）
LH = 'LineHub.js'                  # 只插一行（＝apps-script/LineHub.gs 裡 line_hub_apv_notify 那一行）
HANDLER_KEY = 'line_hub_apv_notify:'
ANCHOR_KEY = 'line_hub_dzy_remind_put:'   # 插在這一行的下一行（LINE_HUB_HANDLERS 表的最後一項）
PUSH_EXT = ('.js', '.gs', '.json', '.html')
TPE = datetime.timezone(datetime.timedelta(hours=8))

# ---------------- 時段（台北，分鐘；照 req-self-month-1215 同一套）----------------
ALLOWED = ((1 * 60, 3 * 60 + 15, '每天 01:00–03:15'), (14 * 60, 16 * 60 + 30, '每天 14:00–16:30'))
HARD_BLOCKS = ((3 * 60 + 20, 4 * 60 + 50, '快速通道禁止時段（04:30 打卡備份、05:00 每天重算前後）'),
               (5 * 60 + 25, 7 * 60 + 10, '光復 06:00 薪資草稿重算（跑雲端 HEAD）'),
               (8 * 60 + 25, 11 * 60, '光復 09:00 排程、上午打卡尖峰、08:50 考勤摘要'),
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
    帶 window_ok（主管原話）時 'out' 可變 'wok'（放行）或 'tight'（距下一個硬擋不到 WINDOW_MARGIN_MIN 分，仍拒絕）。"""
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


def resolve_source(ref, expect_apv):
    """回 (ok, 說明清單, 資料 dict)。讀 ref 的 ApvNotify.gs 與 LineHub.gs；LineHub.gs 要有剛好一行 line_hub_apv_notify:。"""
    msgs = []
    r = run(['git', '-C', str(REPO), 'rev-parse', '--verify', '-q', ref + '^{commit}'])
    if r.returncode:
        return False, [f'找不到 commit {ref}（先 git -C {REPO} fetch origin）'], None
    full = r.stdout.strip()
    apv = git_show(full, 'apps-script/ApvNotify.gs')
    lh = git_show(full, 'apps-script/LineHub.gs')
    if apv is None or lh is None:
        return False, [f'{full[:12]} 讀不到 apps-script/ApvNotify.gs 或 LineHub.gs'], None
    lines = lh.decode('utf-8').splitlines(keepends=True)
    hits = [l for l in lines if l.lstrip().startswith(HANDLER_KEY)]
    if len(hits) != 1 or not hits[0].endswith('\n'):
        return False, [f'{full[:12]} 的 LineHub.gs 裡「{HANDLER_KEY}」要剛好一行（現在 {len(hits)} 行）'], None
    if expect_apv and not sha1(apv).startswith(expect_apv.lower()):
        return False, [f'{full[:12]} 的 ApvNotify.gs sha1 {sha1(apv)[:12]} ≠ --expect-apv {expect_apv}：來源不是你核對過的那一版'], None
    msgs.append(f'來源 {full[:12]}：ApvNotify.gs sha1 {sha1(apv)[:12]}（{len(apv)} 位元組）；LineHub.gs 的處理那一行 {len(hits[0])} 字元、sha1 {sha1(hits[0].encode())[:12]}')
    merged = run(['git', '-C', str(REPO), 'merge-base', '--is-ancestor', full, 'origin/main']).returncode == 0
    return True, msgs, {'full': full, 'apv': apv, 'lh_line': hits[0], 'merged': merged}


def insert_handler(serving_lh, line):
    """把 line 插進服務中的 LineHub.js：錨點＝ ANCHOR_KEY 那行（要剛好一行、且在 LINE_HUB_HANDLERS 表裡）的下一行。
    回 (新內容 bytes 或 None, 說明)。已經有 HANDLER_KEY 那行 → 回 (原內容, 'already')。"""
    txt = serving_lh.decode('utf-8')
    lines = txt.splitlines(keepends=True)
    if any(l.lstrip().startswith(HANDLER_KEY) for l in lines):
        return serving_lh, 'already'
    idx = [i for i, l in enumerate(lines) if l.lstrip().startswith(ANCHOR_KEY)]
    if len(idx) != 1:
        return None, f'服務中的 LineHub.js 找不到唯一的錨點行「{ANCHOR_KEY}」（找到 {len(idx)} 行）'
    i = idx[0]
    start = max((j for j in range(i) if lines[j].startswith('var LINE_HUB_HANDLERS')), default=None)
    end = next((j for j in range(i + 1, len(lines)) if lines[j].startswith('};')), None)
    if start is None or end is None or end != i + 1:
        return None, '錨點行不在 LINE_HUB_HANDLERS 表的最後一項（結構跟預期不同，不敢自動插）'
    if not re.search(r',\s*(//.*)?$', lines[i].rstrip()):   # 結尾要是逗號（後面可接 // 註解）
        return None, '錨點行結尾不是逗號'
    new = ''.join(lines[:i + 1]) + line + ''.join(lines[i + 1:])
    return new.encode('utf-8'), 'inserted'


def node_check(b, name):
    d = tempfile.mkdtemp()
    try:
        p = pathlib.Path(d) / name
        p.write_bytes(b)
        r = run(['node', '--check', str(p)])
        return r.returncode == 0, (r.stderr or '')[-200:]
    finally:
        shutil.rmtree(d, ignore_errors=True)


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
    """拉到系統暫存資料夾（不印內容）。回 (檔案目錄, clasp 設定目錄)。"""
    tmp = pathlib.Path(tempfile.mkdtemp(prefix='apvdeploy-')); cdir = pathlib.Path(tempfile.mkdtemp(prefix='apvdeploy-'))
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
    """錯的服務金鑰打新動作：新版回 unauthorized；舊版（沒部署到）回 unknown_action。不帶任何真金鑰、不會發訊息。"""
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
