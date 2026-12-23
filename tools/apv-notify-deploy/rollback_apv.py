#!/usr/bin/env python3
"""表單簽核 LINE 私訊（打卡端）退回：光復服務中版本＋雲端 HEAD＋~/dev/mala-gas 一起回到上線前（ApvNotify.js 移除、LineHub.js 回舊內容）。

  rollback_apv.sh                  → 只看（預設）：印服務中版號、HEAD／mala-gas 目前狀況、要做哪幾步（唯讀；clasp pull 只拉到暫存）
  rollback_apv.sh --go             → 做（回 runs/gf.json 的上線前版號）
  rollback_apv.sh --to 390 [--go]  → 指定回哪個版號（要是這包上線前的版本）

不受時段限制（出事要能馬上退）。但**先關開關**更快：請主管在光復編輯器刪掉指令碼屬性 APV_NOTIFY_ON（立刻生效，不用部署）。
已送出的 LINE 訊息收不回來。若上線後別包又推了別的檔（HEAD 與上線前版本除了這兩檔還有差），不整份退回，停下回報。
"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_common as L

ap = argparse.ArgumentParser()
ap.add_argument('--go', action='store_true')
ap.add_argument('--to', default=None)
a = ap.parse_args()
if a.to is not None and not str(a.to).isdigit():
    L.say(False, '--to 要填版號數字'); sys.exit(2)
st = L.load_run() or {}
if a.to is None and not st.get('before'):
    L.say(False, 'runs/gf.json 沒有紀錄（沒跑過 --go）：不知道上線前是哪一版，不動。真的要退請人工看 clasp list-deployments'); sys.exit(2)
dep, api = L.gf_dep_id()
before = str(a.to) if a.to is not None else str(st['before'])
cur = L.serving(dep)
tmp, cdir = L.pull()
srv, sdir = L.pull(before)
H, B = L.files_of(tmp), L.files_of(srv)
L.rm(srv, sdir)
try:
    loc = {f: (L.GAS / L.GDIR / f).read_bytes() if (L.GAS / L.GDIR / f).exists() else None for f in (L.NEW_FILE, L.LH)}
    tag = lambda b: '（沒有）' if b is None else L.sha1(b)[:12]
    print(f'上線前 @{before}（ApvNotify.js {tag(B.get(L.NEW_FILE))}／LineHub.js {tag(B.get(L.LH))}）；服務中 @{cur}；'
          f'雲端 HEAD（ApvNotify.js {tag(H.get(L.NEW_FILE))}／LineHub.js {tag(H.get(L.LH))}）；mala-gas（{tag(loc[L.NEW_FILE])}／{tag(loc[L.LH])}）', flush=True)
    if B.get(L.NEW_FILE) is not None:
        L.say(False, f'@{before} 本來就有 ApvNotify.js：這不是「上線前」的版本，停'); sys.exit(2)
    others = sorted(f for f in set(H) | set(B) if f not in (L.NEW_FILE, L.LH) and H.get(f) != B.get(f))
    if others:
        L.say(False, f'雲端 HEAD 跟 @{before} 除了這兩檔還差 {others}：別人也推了東西，不能整份退回，停下回報'); sys.exit(3)
    plan = []
    if cur != before:
        plan.append(f'redeploy 回 @{before}')
    if H.get(L.NEW_FILE) is not None or H.get(L.LH) != B.get(L.LH):
        plan.append('雲端 HEAD 推回上線前那份（移除 ApvNotify.js、LineHub.js 回舊內容）')
    if loc[L.NEW_FILE] is not None or loc[L.LH] != B.get(L.LH):
        plan.append('mala-gas 換回並 commit')
    if not plan:
        L.say(True, '不用退（服務中、HEAD、mala-gas 都是上線前那份）'); sys.exit(0)
    print('要做：' + '；'.join(plan), flush=True)
    if not a.go:
        print('只看，沒有動。加 --go 才退。'); sys.exit(0)
    lok, lmsg = L.acquire_lock()
    if not lok:
        L.say(False, lmsg); sys.exit(6)
    try:
        if cur != before:
            r = L.clasp(['redeploy', dep, '-V', before], cdir)
            L.say(r.returncode == 0, f'redeploy 回 @{before}')
            if r.returncode:
                sys.exit(4)
        if H.get(L.NEW_FILE) is not None or H.get(L.LH) != B.get(L.LH):
            (tmp / L.NEW_FILE).unlink(missing_ok=True)
            (tmp / L.LH).write_bytes(B[L.LH])
            r = L.clasp(['push', '-f'], cdir)
            L.say(r.returncode == 0, '雲端 HEAD 推回上線前那份')
            if r.returncode:
                sys.exit(4)
        if loc[L.NEW_FILE] is not None or loc[L.LH] != B.get(L.LH):
            (L.GAS / L.GDIR / L.NEW_FILE).unlink(missing_ok=True)
            (L.GAS / L.GDIR / L.LH).write_bytes(B[L.LH])
            L.run(['git', '-C', str(L.GAS), 'add', '-A', L.GDIR + '/' + L.NEW_FILE, L.GDIR + '/' + L.LH])
            cm = L.run(['git', '-C', str(L.GAS), 'commit', '-q', '-m', f'表單簽核LINE私訊：退回（光復回 @{before}）'])
            L.say(cm.returncode == 0, 'mala-gas 換回並 commit（接著 git -C ~/dev/mala-gas push）')
        g, gdir = L.pull()
        G = L.files_of(g); L.rm(g, gdir)
        okall = L.serving(dep) == before and all(G.get(f) == B.get(f) for f in set(G) | set(B))
        st['state'] = 'rolled_back' if okall else 'rollback-check-failed'; st['rolled_back_to'] = before; L.save_run(st)
        L.say(okall, f'回讀：服務中 @{L.serving(dep)}、雲端 HEAD ' + ('＝' if okall else '≠') + f' @{before}')
        sys.exit(0 if okall else 5)
    finally:
        L.release_lock()
finally:
    L.rm(tmp, cdir)
