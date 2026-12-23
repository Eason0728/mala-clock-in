#!/usr/bin/env python3
"""假 clasp（只給 表單簽核私訊上線包假跑用）：狀態放 FAKE_CLASP_STATE（JSON）；FAKE_CLASP_FAIL=push|version|redeploy|pull 模擬失敗。"""
import json, os, pathlib, sys
S = pathlib.Path(os.environ['FAKE_CLASP_STATE'])
st = json.loads(S.read_text())
args = sys.argv[1:]
fail = os.environ.get('FAKE_CLASP_FAIL', '')
def save(): S.write_text(json.dumps(st))
def root():
    c = json.loads(pathlib.Path('.clasp.json').read_text())
    return pathlib.Path(c.get('rootDir') or '.')
cmd = args[0] if args else ''
st.setdefault('log', []).append(' '.join(args)); save()
if cmd == fail:
    print('fake failure'); sys.exit(1)
if cmd == 'list-deployments':
    lag = st.get('lag')
    for d, v in st['deployments'].items():
        if lag and lag['left'] > 0 and d == lag['dep']: print(f"- {d} @{lag['old']}")   # 清單延遲：redeploy 後前 N 次還回舊版號
        else: print(f'- {d} @{v}')
    if lag and lag['left'] > 0: lag['left'] -= 1; save()
    sys.exit(0)
if cmd == 'pull':
    files = st['versions'][args[args.index('--versionNumber') + 1]] if '--versionNumber' in args else st['head']
    r = root(); r.mkdir(parents=True, exist_ok=True)
    for f in r.iterdir():
        if f.is_file(): f.unlink()
    for k, v in files.items(): (r / k).write_text(v, encoding='utf-8')
    sys.exit(0)
if cmd == 'push':
    r = root()
    st['head'] = {f.name: f.read_text(encoding='utf-8') for f in r.iterdir() if f.is_file() and not f.name.startswith('.') and f.suffix in ('.js', '.json', '.html', '.gs')}
    save(); print('Pushed'); sys.exit(0)
if cmd == 'version':
    n = str(max(int(k) for k in st['versions']) + 1); st['versions'][n] = dict(st['head'])
    if fail == 'corrupt':   # 建出來的版本跟推上去的不一樣（測部署後拉回比對）
        st['versions'][n]['LineHub.js'] = st['versions'][n].get('LineHub.js', '') + '\n// corrupt\n'
    save()
    print(f'Created version {n}'); sys.exit(0)
if cmd == 'redeploy':
    if os.environ.get('FAKE_CLASP_LAG'):   # FAKE_CLASP_LAG=N：redeploy 之後前 N 次 list-deployments 回舊版號（模擬 Google 清單延遲）
        st['lag'] = {'dep': args[1], 'old': st['deployments'][args[1]], 'left': int(os.environ['FAKE_CLASP_LAG'])}
    st['deployments'][args[1]] = args[args.index('-V') + 1]; save(); print('Deployed'); sys.exit(0)
print('unknown'); sys.exit(2)
