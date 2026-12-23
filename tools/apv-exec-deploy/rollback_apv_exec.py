#!/usr/bin/env python3
"""表單簽核 LINE 私訊 v1.2（打卡端）退回：光復服務中版本＋雲端 HEAD＋~/dev/mala-gas 一起回到上線前（ApvNotify.js 回上一包的版本）。

  rollback_apv_exec.sh                  → 只看（預設）：印服務中版號、HEAD／mala-gas 目前狀況、要做哪幾步（唯讀；clasp pull 只拉到暫存）
  rollback_apv_exec.sh --go             → 做（回 runs/gf.json 的上線前版號）
  rollback_apv_exec.sh --to 395 [--go]  → 指定回哪個版號（要是上一包上線後的版本，ApvNotify.js 必須是預期的舊版）

不受時段限制（出事要能馬上退）。退回只動 ApvNotify.js；若上線後別包又推了別的檔（HEAD 與上線前版本除了這個檔還有差），不整份退回，停下回報。
退回後 mini 的 APV_EXEC_GREET_FIRST 要先改回 0（否則招呼語開頭的私訊會被打卡端擋成 bad_input）。已送出的 LINE 訊息收不回來。
"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_exec_common as L

ap = argparse.ArgumentParser()
ap.add_argument('--go', action='store_true')
ap.add_argument('--to', default=None)
a = ap.parse_args()
if a.to is not None and not str(a.to).isdigit():
    L.say(False, '--to 要填版號數字'); sys.exit(2)
st = L.load_run() or {}
if a.to is None and not st.get('before'):
    L.say(False, 'runs/gf.json 沒有紀錄（沒跑過 --go）：不知道上線前是哪一版，不動。真的要退請用 --to 395（上一包上線後的版本）或人工看 clasp list-deployments'); sys.exit(2)
dep, api = L.gf_dep_id()
before = str(a.to) if a.to is not None else str(st['before'])
cur = L.serving(dep)
tmp, cdir = L.pull()
srv, sdir = L.pull(before)
H, B = L.files_of(tmp), L.files_of(srv)
L.rm(srv, sdir)
try:
    loc = (L.GAS / L.GDIR / L.NEW_FILE).read_bytes() if (L.GAS / L.GDIR / L.NEW_FILE).exists() else None
    tag = lambda b: '（沒有）' if b is None else L.sha1(b)[:12]
    print(f'上線前 @{before}（ApvNotify.js {tag(B.get(L.NEW_FILE))}）；服務中 @{cur}；雲端 HEAD（{tag(H.get(L.NEW_FILE))}）；mala-gas（{tag(loc)}）', flush=True)
    if B.get(L.NEW_FILE) is None or L.sha1(B[L.NEW_FILE]) != L.EXPECT_OLD_SHA1['ApvNotify.js']:
        L.say(False, f'@{before} 的 ApvNotify.js 不是上一包上線的版本（{L.EXPECT_OLD_SHA1["ApvNotify.js"][:12]}）：這不是「本包上線前」的版本，停'); sys.exit(2)
    others = sorted(f for f in set(H) | set(B) if f != L.NEW_FILE and H.get(f) != B.get(f))
    if others:
        L.say(False, f'雲端 HEAD 跟 @{before} 除了 ApvNotify.js 還差 {others}：別人也推了東西，不能整份退回，停下回報'); sys.exit(3)
    head_diff = H.get(L.NEW_FILE) != B.get(L.NEW_FILE)
    loc_diff = loc != B.get(L.NEW_FILE)
    plan = []
    if cur != before:
        plan.append(f'redeploy 回 @{before}')
    if head_diff:
        plan.append('雲端 HEAD 的 ApvNotify.js 推回上線前那份')
    if loc_diff:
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
        if head_diff:
            (tmp / L.NEW_FILE).write_bytes(B[L.NEW_FILE])
            r = L.clasp(['push', '-f'], cdir)
            L.say(r.returncode == 0, '雲端 HEAD 的 ApvNotify.js 推回上線前那份')
            if r.returncode:
                sys.exit(4)
        if loc_diff:
            (L.GAS / L.GDIR / L.NEW_FILE).write_bytes(B[L.NEW_FILE])
            L.run(['git', '-C', str(L.GAS), 'add', L.GDIR + '/' + L.NEW_FILE])
            cm = L.run(['git', '-C', str(L.GAS), 'commit', '-q', '-m', f'表單簽核LINE私訊 v1.2：退回（光復 ApvNotify.js 回 @{before} 那份）'])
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
