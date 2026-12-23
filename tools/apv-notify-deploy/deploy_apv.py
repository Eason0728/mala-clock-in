#!/usr/bin/env python3
"""表單簽核 LINE 私訊＋行政群／私訊綁定（打卡端）：光復打卡 Apps Script 新增 ApvNotify.js、ApvBind.js，整檔換 AttAlert.js，LineHub.js 只多兩處。其他八店完全不動。

  deploy_apv.sh --ref <commit> [--expect-apv <來源指紋前 12 碼>]          → 只檢查（預設；唯讀）：不寫雲端、不寫 mala-gas、不建鎖
  deploy_apv.sh --ref <commit> --expect-apv <來源指紋前 12 碼> --go        → 部署（要求 ref 已合併進 origin/main、--expect-apv 必填）
  --window-ok "<主管原話>"  只把「不在允許時段、也不在硬擋時段」放行；硬擋、每月 1–5 號、別包的鎖、update-all 在跑都不放寬

步驟：1 來源（ref＋ApvNotify.gs＋LineHub.gs 那一行）2 時段＋結算期 3 鎖＋update-all 4 mala-gas 乾淨 5 三方比對（雲端 HEAD／服務中／mala-gas）
      6 服務中檔案狀況（ApvNotify.js 不存在、LineHub.js 沒有那一行）＋算出新 LineHub.js（只多一行）7 node --check
      8 [--go] push → version → redeploy → 拉回新版逐檔比對 → 複製回 mala-gas 並 commit（不 push）→ 探針（錯金鑰打新動作要回 unauthorized）。
不碰任何指令碼屬性：APV_NOTIFY_ON、APV_NOTIFY_MONTH_CAP、APV_BIND_ON 由主管在光復編輯器設；部署後開關都是關的（沒設＝新動作回 off、綁定指令不處理＝群組與私訊行為與現在相同）。
AttAlert.js 整檔換的前提：服務中那份必須是 origin/main 上某一版 AttAlert.gs；LineHub.js 不整檔換（服務中有未合併功能）。
LineHub.js 在 mini 快速通道引擎載入清單裡、ApvNotify.js 不在：部署後那邊的新動作一律回 off（沒有 ApvNotify.js），無害；
要讓 mini 引擎副本與雲端 LineHub.js 一致可照常重啟快速通道（update-all.sh --restart clock-relay），不重啟也不影響功能。
"""
import argparse, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # -I 模式不會自動加腳本資料夾
import apv_common as L

ap = argparse.ArgumentParser()
ap.add_argument('--ref', required=True)
ap.add_argument('--expect-apv', dest='expect_apv', default=None)
ap.add_argument('--go', action='store_true')
ap.add_argument('--window-ok', dest='window_ok', default=None, help='主管原話；只放行「不在允許時段、也不在硬擋時段」')
a = ap.parse_args()
if a.window_ok is not None:
    a.window_ok = ' '.join(str(a.window_ok).split())
    if not a.window_ok:
        L.say(False, '--window-ok 要寫主管原話，空白不收'); sys.exit(2)
if a.expect_apv is not None and not re.fullmatch(r'[0-9a-fA-F]{12,40}', a.expect_apv):
    L.say(False, '--expect-apv 要是「來源指紋」的前 12–40 碼（十六進位，只檢查時會印）'); sys.exit(2)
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
apv, bind, att, line, hook = SRC['apv'], SRC['bind'], SRC['att'], SRC['lh_line'], SRC['lh_hook']
for nm, b in (('ApvNotify.js', apv), ('ApvBind.js', bind), ('AttAlert.js', att)):
    okc, err = L.node_check(b, nm)
    L.say(okc, nm + ' node --check ' + ('通過' if okc else '失敗：' + err))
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

print('6. 服務中檔案與要換的內容', flush=True)
try:
    cur = {f: H.get(f) for f in L.TOUCHED}
    if cur[L.LH] is None or cur[L.ATT] is None:
        L.say(False, '服務中沒有 LineHub.js 或 AttAlert.js：這不是光復專案？停'); sys.exit(3)
    newlh, how = L.patch_linehub(cur[L.LH], line, hook)
    if newlh is None:
        L.say(False, how); sys.exit(3)
    want_new = {L.NEW_FILE: apv, L.BIND_FILE: bind}
    present = [f for f in L.NEW_FILES if cur[f] is not None]
    if how == 'already' and cur[L.ATT] == att and all(cur[f] == want_new[f] for f in L.NEW_FILES):
        L.say(True, f'服務中 @{before} 已經是新版（四個檔都對）：不用部署'); sys.exit(0)
    if present or how == 'already':
        L.say(False, f'服務中已有 {present or ["LineHub.js 的新增行"]} 但整套不是這一版：不是第一次部署，要人工看'); sys.exit(3)
    aok, amsg = L.att_base_check(cur[L.ATT], att)
    L.say(aok, amsg)
    if not aok:
        sys.exit(3)
    L.say(True, f'ApvNotify.js、ApvBind.js：服務中沒有 → 新增（{L.sha1(apv)[:12]}、{L.sha1(bind)[:12]}）')
    L.say(True, f'AttAlert.js：{L.sha1(cur[L.ATT])[:12]} → {L.sha1(att)[:12]}（整檔換）')
    L.say(True, f'LineHub.js：{L.sha1(cur[L.LH])[:12]} → {L.sha1(newlh)[:12]}（只在兩處多 {len(line.splitlines()) + len(hook.splitlines())} 行；其餘 {len(cur[L.LH].splitlines())} 行逐字不動）')
    refl = (L.git_show(SRC['full'], 'apps-script/LineHub.gs') or b'').decode('utf-8').splitlines()
    nl = newlh.decode('utf-8').splitlines()
    only_live, only_ref = len(set(nl) - set(refl)), len(set(refl) - set(nl))
    L.note(f'參考：部署後的 LineHub.js 跟 ref 的 LineHub.gs 不同的行數：線上獨有 {only_live}、ref 獨有 {only_ref}'
           + ('（線上有別的分支已上線但未合併的內容；本包保留它們，不整檔覆蓋）' if only_live or only_ref else '（兩份相同）'))
    L.say(True, '其餘 %d 檔不動：%s' % (len(H) - 2, '、'.join(sorted(f for f in H if f not in (L.ATT, L.LH)))))
    L.say(True, '只換光復一店；其他八店（mztjs mztgf mztlzl mztmc mztrg mztwx hq cf）不會被碰')

    print('7. node --check', flush=True)
    okl, err = L.node_check(newlh, 'LineHub.js')
    L.say(okl, '新 LineHub.js node --check ' + ('通過' if okl else '失敗：' + err))
    if not okl:
        sys.exit(3)
    NEWF = {L.NEW_FILE: apv, L.BIND_FILE: bind, L.ATT: att, L.LH: newlh}

    if not a.go:
        print('\n只檢查，沒有推、沒有寫任何東西（clasp pull 只拉到暫存資料夾，已刪）。'
              + ('（擋：' + '、'.join(block) + '；--go 會被擋）' if block else '加 --go --expect-apv <指紋> 才部署。'), flush=True)
        sys.exit(6 if block else 0)
    if block:
        L.say(False, '有擋項（' + '、'.join(block) + '），不部署'); sys.exit(6)

    lok, lmsg = L.acquire_lock()
    if not lok:
        L.say(False, lmsg); sys.exit(6)
    state = {'ref': SRC['full'], 'before': before, 'fingerprint': SRC['fp'], 'new_sha1': {f: L.sha1(b) for f, b in NEWF.items()}, 'old_sha1': {f: L.sha1(cur[f]) for f in L.TOUCHED if cur[f] is not None}, 'state': 'start'}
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
            L.say(False, 'clasp push 失敗：雲端 HEAD 可能已部分更新 → 跑 rollback_apv.sh --go'); sys.exit(4)
        state['state'] = 'pushed'; L.save_run(state)
        r = L.clasp(['version', '表單簽核LINE私訊與綁定 ' + SRC['full'][:7]], cdir)
        m = re.search(r'(\d+)', r.stdout + r.stderr)
        if r.returncode or not m:
            L.say(False, 'clasp version 失敗：雲端 HEAD 已是新版、服務中還是舊版 → 跑 rollback_apv.sh --go 把 HEAD 退回'); sys.exit(4)
        ver = m.group(1); state['version'] = ver; state['state'] = 'versioned'; L.save_run(state)
        r = L.clasp(['redeploy', dep, '-V', ver], cdir)
        if r.returncode:
            L.say(False, 'clasp redeploy 失敗 → 跑 rollback_apv.sh --go'); sys.exit(4)
        state['state'] = 'deployed'; L.save_run(state)
        g, gdir = L.pull(ver)
        G = L.files_of(g); L.rm(g, gdir)
        want = dict(H); want.update(NEWF)
        bad = [f for f in set(want) | set(G) if G.get(f) != want.get(f)]
        srv = None if bad else L.wait_serving(dep, ver)
        if bad or srv != ver:
            if bad:
                state['state'] = 'deployed-check-failed'; L.save_run(state)
                L.say(False, f'@{ver} 拉回比對不對（{sorted(bad)}）→ 跑 rollback_apv.sh --go'); sys.exit(5)
            state['state'] = 'deployed-serving-unconfirmed'; state['serving_seen'] = srv; L.save_run(state)
            L.say(False, f'@{ver} 拉回逐檔比對通過，但等了約 {L.SERVE_TOTAL_S} 秒服務中清單仍是 @{srv}。Google 清單可能延遲，請先唯讀再查一次'
                         f'（clasp list-deployments），不要直接退回；確認已是 @{ver} 就手動補收尾（mala-gas 寫入、commit、push、runs 紀錄）')
            sys.exit(5)
        for f, b in NEWF.items():
            (L.GAS / L.GDIR / f).write_bytes(b)
        L.run(['git', '-C', str(L.GAS), 'add'] + [L.GDIR + '/' + f for f in NEWF])
        cm = L.run(['git', '-C', str(L.GAS), 'commit', '-q', '-m', f"表單簽核LINE私訊與綁定：新增 ApvNotify.js、ApvBind.js、換 AttAlert.js、LineHub.js 多兩處（mala-clock-in {SRC['full'][:7]}，光復 @{ver}，開關 APV_NOTIFY_ON、APV_BIND_ON 預設關）"])
        state['gas_commit'] = cm.returncode == 0
        p = L.probe(api)
        state['probe'] = p; state['state'] = 'verified' if p == 'unauthorized' else 'deployed-probe-unexpected'; L.save_run(state)
        L.say(p == 'unauthorized', f'光復 @{before} → @{ver} 上線（拉回逐檔比對通過；探針回 {p}，unauthorized＝新動作已生效）')
        L.note('mala-gas 已在本機 commit（' + ('成功' if cm.returncode == 0 else '失敗，請手動 commit') + '），接著：git -C ~/dev/mala-gas push')
        L.note('開關仍是關的（APV_NOTIFY_ON、APV_BIND_ON 都沒設）。要開由主管在光復編輯器設。')
        if p != 'unauthorized':
            sys.exit(5)
    finally:
        L.release_lock()
finally:
    L.rm(tmp, cdir)
