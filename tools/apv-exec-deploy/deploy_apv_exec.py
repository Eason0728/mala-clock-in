#!/usr/bin/env python3
"""表單簽核 LINE 私訊 v1.2（招呼語開頭）：光復打卡 Apps Script **只換 ApvNotify.js**。其他八店與光復的其他檔完全不動。

  deploy_apv_exec.sh --ref <commit> [--expect-apv <ApvNotify.gs sha1 前 12 碼>] [--dry-run]   → 只檢查（預設；唯讀）：不寫雲端、不寫 mala-gas、不建鎖
  deploy_apv_exec.sh --ref <commit> --expect-apv <前 12 碼> --go                                → 部署（要求 ref 已合併進 origin/main、--expect-apv 必填）
  --window-ok "<主管原話>"  只把「不在允許時段、也不在硬擋時段」放行；硬擋、每月 1–5 號、別包的鎖、update-all 在跑都不放寬

步驟：1 來源（ref 的 ApvNotify.gs 要有 v1.2 標記）2 時段＋結算期 3 鎖＋update-all 4 mala-gas 乾淨 5 三方比對（雲端 HEAD／服務中／mala-gas）
      6 **服務中檔案要＝上一包上線的預期版**（ApvNotify.js、ApvBind.js 逐位元組、LineHub.js 仍有處理行）→ 才算出要換的 ApvNotify.js
      7 node --check 8 [--go] push → version → redeploy → 拉回新版逐檔比對（只有 ApvNotify.js 變）→ 複製回 mala-gas 並 commit（不 push）→ 探針。
不碰任何指令碼屬性（APV_NOTIFY_ON、APV_NOTIFY_MONTH_CAP、APV_BIND_ON 照舊）；部署後舊格式行為逐項不變，只多接受「招呼語＋【待辦提醒】」格式。
"""
import argparse, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # -I 模式不會自動加腳本資料夾
import apv_exec_common as L

ap = argparse.ArgumentParser()
ap.add_argument('--ref', required=True)
ap.add_argument('--expect-apv', dest='expect_apv', default=None)
ap.add_argument('--go', action='store_true')
ap.add_argument('--dry-run', dest='dry', action='store_true', help='只檢查（預設就是；加上只是寫明意圖，和 --go 不能一起用）')
ap.add_argument('--window-ok', dest='window_ok', default=None, help='主管原話；只放行「不在允許時段、也不在硬擋時段」')
a = ap.parse_args()
if a.go and a.dry:
    L.say(False, '--go 與 --dry-run 不能一起用'); sys.exit(2)
if a.window_ok is not None:
    a.window_ok = ' '.join(str(a.window_ok).split())
    if not a.window_ok:
        L.say(False, '--window-ok 要寫主管原話，空白不收'); sys.exit(2)
if a.expect_apv is not None and not re.fullmatch(r'[0-9a-fA-F]{12,40}', a.expect_apv):
    L.say(False, '--expect-apv 要是 ApvNotify.gs sha1 的前 12–40 碼（十六進位，只檢查時會印）'); sys.exit(2)
if a.go and not a.expect_apv:
    L.say(False, '--go 一定要帶 --expect-apv（先跑一次只檢查，核對印出的 sha1 再帶）'); sys.exit(2)

block = []
if a.go and not L.TEST:
    L.run(['git', '-C', str(L.REPO), 'fetch', '-q', 'origin'])    # 只有 --go 才 fetch；只檢查不動任何東西（要最新請先自己 fetch）
print('1. 來源', flush=True)
ok, msgs, SRC = L.resolve_source(a.ref, a.expect_apv)
for m in msgs:
    L.say(ok, m)
if not ok:
    sys.exit(2)
apv = SRC['apv']
okc, err = L.node_check(apv, 'ApvNotify.js')
L.say(okc, 'ApvNotify.js node --check ' + ('通過' if okc else '失敗：' + err))
if not okc:
    sys.exit(2)
if SRC['merged']:
    L.say(True, f"{SRC['full'][:12]} 已在 origin/main 裡")
else:
    L.say(False, f"{SRC['full'][:12]} 還沒合併進 origin/main（草稿／審查中可以只檢查；--go 會被擋）")
    block.append('未合併')
if not a.expect_apv:
    L.note(f"下一步 --go 要帶：--expect-apv {SRC['fp'][:12]}")

print('2. 時段', flush=True)
lvl, tmsg = L.time_gate(window_ok=a.window_ok)
L.say(lvl in ('ok', 'wok'), tmsg)
if lvl not in ('ok', 'wok'):
    block.append('時段')
sb = L.settle_block()
L.say(sb is None, sb or '不在每月 1–5 號結算期')
if sb:
    block.append('結算期')

print('3. 鎖與其他部署', flush=True)
others = L.other_locks()
mine = L.LOCK.exists() or L.MIRROR_LOCK.exists()
if others:
    L.say(False, '別包的鎖在：' + '、'.join(f'{k}（{v}）' for k, v in others.items()) + '——不可交錯')
    block.append('別包鎖')
elif mine:
    L.say(False, f'本包的鎖在（{L.LOCK} 或 {L.MIRROR_LOCK}）：上次沒清乾淨或正在跑'); block.append('本包鎖')
else:
    L.say(True, '沒有任何部署包的鎖')
ua = L.update_all_running()
L.say(not ua, 'update-all 沒在跑' if not ua else 'update-all 在跑：' + '；'.join(ua))
if ua:
    block.append('update-all')

print('4. mala-gas', flush=True)
gok, gmsg = L.gas_clean()
L.say(gok, gmsg)
if not gok:
    block.append('mala-gas')

print('5. 三方比對（雲端 HEAD／服務中／~/dev/mala-gas）', flush=True)
dep, api = L.gf_dep_id()
try:
    tri, before, H, msgs, dirs = L.three_way(dep)
except RuntimeError as e:
    L.say(False, str(e)); sys.exit(3)
for m in msgs:
    L.say(tri, m)
if not tri:
    L.rm(*(dirs or ())); sys.exit(3)
tmp, cdir = dirs

print('6. 服務中檔案要＝上一包上線的預期版，再算要換的內容', flush=True)
try:
    cur = H.get(L.NEW_FILE)
    if cur is not None and cur == apv:
        L.say(True, f'服務中 @{before} 的 ApvNotify.js 已經是這一版（{L.sha1(apv)[:12]}）：不用部署'); sys.exit(0)
    sok, smsgs = L.serving_state_check(H)
    for m in smsgs:
        L.say(not m.startswith('❌'), m.lstrip('❌')) if not m.startswith('提示') else L.note(m)
    if not sok:
        L.say(False, '線上版不是上一包上線後的預期版：不換（要人工看是誰動過）'); sys.exit(3)
    add, rem = L.diff_stat(cur, apv)
    if add + rem > L.MAX_DIFF:
        L.say(False, f'ApvNotify.js 新舊差 +{add} −{rem}（上限 {L.MAX_DIFF} 行）：跟預期差太多'); sys.exit(3)
    L.say(True, f'ApvNotify.js：{L.sha1(cur)[:12]} → {L.sha1(apv)[:12]}（+{add} −{rem} 行）')
    L.say(True, '其餘 %d 檔一個位元組都不動：%s' % (len(H) - 1, '、'.join(sorted(f for f in H if f != L.NEW_FILE))))
    L.say(True, '只換光復一店；其他八店（mztjs mztgf mztlzl mztmc mztrg mztwx hq cf）不會被碰')

    print('7. 要換的檔（node --check 已在第 1 步通過）', flush=True)
    NEWF = {L.NEW_FILE: apv}

    if not a.go:
        print('\n只檢查（--dry-run），沒有推、沒有寫任何東西（clasp pull 只拉到暫存資料夾，已刪）。'
              + ('（擋：' + '、'.join(block) + '；--go 會被擋）' if block else '加 --go --expect-apv <指紋> 才部署。'), flush=True)
        sys.exit(6 if block else 0)
    if block:
        L.say(False, '有擋項（' + '、'.join(block) + '），不部署'); sys.exit(6)

    lok, lmsg = L.acquire_lock()
    if not lok:
        L.say(False, lmsg); sys.exit(6)
    state = {'ref': SRC['full'], 'before': before, 'fingerprint': SRC['fp'], 'new_sha1': {f: L.sha1(b) for f, b in NEWF.items()}, 'old_sha1': {L.NEW_FILE: L.sha1(cur)}, 'state': 'start'}
    if a.window_ok:
        state['window_ok'] = {'reason': a.window_ok, 'gate': tmsg}
    try:
        for f, b in NEWF.items():
            (tmp / f).write_bytes(b)
        if L.serving(dep) != before:
            L.say(False, '服務中版本剛剛跳了：有人在部署，停'); sys.exit(4)
        state['state'] = 'pushing'; L.save_run(state)
        r = L.clasp(['push', '-f'], cdir)
        if r.returncode:
            L.say(False, 'clasp push 失敗：雲端 HEAD 可能已部分更新 → 跑 rollback_apv_exec.sh --go'); sys.exit(4)
        state['state'] = 'pushed'; L.save_run(state)
        r = L.clasp(['version', '表單簽核LINE私訊招呼語開頭 ' + SRC['full'][:7]], cdir)
        m = re.search(r'(\d+)', r.stdout + r.stderr)
        if r.returncode or not m:
            L.say(False, 'clasp version 失敗：雲端 HEAD 已是新版、服務中還是舊版 → 跑 rollback_apv_exec.sh --go 把 HEAD 退回'); sys.exit(4)
        ver = m.group(1); state['version'] = ver; state['state'] = 'versioned'; L.save_run(state)
        r = L.clasp(['redeploy', dep, '-V', ver], cdir)
        if r.returncode:
            L.say(False, 'clasp redeploy 失敗 → 跑 rollback_apv_exec.sh --go'); sys.exit(4)
        state['state'] = 'deployed'; L.save_run(state)
        g, gdir = L.pull(ver)
        G = L.files_of(g); L.rm(g, gdir)
        want = dict(H); want.update(NEWF)
        bad = [f for f in set(want) | set(G) if G.get(f) != want.get(f)]
        srv = None if bad else L.wait_serving(dep, ver)
        if bad or srv != ver:
            if bad:
                state['state'] = 'deployed-check-failed'; L.save_run(state)
                L.say(False, f'@{ver} 拉回比對不對（{sorted(bad)}）→ 跑 rollback_apv_exec.sh --go'); sys.exit(5)
            state['state'] = 'deployed-serving-unconfirmed'; state['serving_seen'] = srv; L.save_run(state)
            L.say(False, f'@{ver} 拉回逐檔比對通過，但等了約 {L.SERVE_TOTAL_S} 秒服務中清單仍是 @{srv}。Google 清單可能延遲，請先唯讀再查一次'
                         f'（clasp list-deployments），不要直接退回；確認已是 @{ver} 就手動補收尾（mala-gas 寫入、commit、push、runs 紀錄）')
            sys.exit(5)
        for f, b in NEWF.items():
            (L.GAS / L.GDIR / f).write_bytes(b)
        L.run(['git', '-C', str(L.GAS), 'add'] + [L.GDIR + '/' + f for f in NEWF])
        cm = L.run(['git', '-C', str(L.GAS), 'commit', '-q', '-m', f"表單簽核LINE私訊 v1.2：光復只換 ApvNotify.js，私訊第一行可以是招呼語（mala-clock-in {SRC['full'][:7]}，光復 @{ver}；其他檔與開關不動）"])
        state['gas_commit'] = cm.returncode == 0
        p = L.probe(api)
        state['probe'] = p; state['state'] = 'verified' if p == 'unauthorized' else 'deployed-probe-unexpected'; L.save_run(state)
        L.say(p == 'unauthorized', f'光復 @{before} → @{ver} 上線（拉回逐檔比對通過，只有 ApvNotify.js 變；探針回 {p}，unauthorized＝服務正常）')
        L.note('mala-gas 已在本機 commit（' + ('成功' if cm.returncode == 0 else '失敗，請手動 commit') + '），接著：git -C ~/dev/mala-gas push')
        L.note('開關不動。接著由大腦把 mini 的 APV_EXEC_GREET_FIRST 改 1（平台端另案）。')
        if p != 'unauthorized':
            sys.exit(5)
    finally:
        L.release_lock()
finally:
    L.rm(tmp, cdir)
