#!/usr/bin/env python3
"""表單簽核私訊上線包假跑：假 clasp、假 git repo、假 mala-gas，全在暫存資料夾；不碰 Google、不碰正式資料夾。
跑法：bash test_apv.sh        （全過印「共 N 項全過」，有失敗結束碼 1）"""
import json, os, pathlib, shutil, subprocess, sys, tempfile

PKG = pathlib.Path(__file__).resolve().parent.parent
FAKE_CLASP = PKG / 'test' / 'fake_clasp.py'
n = 0; fails = []


def check(name, cond, extra=''):
    global n
    n += 1
    if cond: print('✓', name)
    else: fails.append(name); print('✗', name, extra)


def sh(cmd, cwd=None, env=None):
    return subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True)


APV = "function apvNotifyHandle_(b) { return { ok: false, error: 'off' }; }\n"
HANDLER = "  line_hub_apv_notify: function (b) { return typeof apvNotifyHandle_ === 'function' ? apvNotifyHandle_(b) : { ok: false, error: 'off' }; },\n"
BIND = "function apvBindTry_(ev, scope) { return false; }\n"
ATT_OLD = "function attAlertDeliver_(ev) { return 1; }\n"
ATT_NEW = "function attAlertDeliver_(ev) { return 2; }\n"
HOOK = ("      // 簽核通知綁定\n      if (typeof apvBindTry_ === 'function' && apvBindTry_(ev, 'dm')) return;\n")
LH_OLD = ("var X = 1;\nvar LINE_HUB_HANDLERS = {\n  a: function () { return 1; },\n"
          "  line_hub_dzy_remind_put: function (b) { return 2; },   // 註解\n};\n"
          "function wh(ev) {\n      var text = String(ev.message.text || '').trim();\n      if (text === '打卡' || LINE_HUB_TEXT_COMMANDS[text]) { x(); }\n}\n"
          "var LIVE_ONLY_FEATURE = 'bind-home';\n")
LH_NEW_REPO = LH_OLD.replace("return 2; },   // 註解\n};", "return 2; },   // 註解\n" + HANDLER + "};").replace("trim();\n      if (text", "trim();\n" + HOOK + "      if (text")
LH_NEW_FULL = LH_NEW_REPO   # 線上（含獨有功能）插完兩處後的樣子
LH_LIVE_OLD = LH_OLD   # 線上已含另一個分支的內容（LIVE_ONLY_FEATURE），repo 主線沒有
LH_REPO = LH_NEW_REPO.replace("var LIVE_ONLY_FEATURE = 'bind-home';\n", '')
LH_REPO_OLD = LH_OLD.replace("var LIVE_ONLY_FEATURE = 'bind-home';\n", '')


import hashlib
FP = hashlib.sha1((APV + BIND + ATT_NEW).encode() + HANDLER.encode() + HOOK.encode()).hexdigest()[:12]   # 來源指紋（與 apv_common.resolve_source 同算法）


class World:
    def __init__(self, base):
        self.root = pathlib.Path(tempfile.mkdtemp(dir=base))
        r = self.root
        self.repo, self.gas, self.pb, self.bo, self.out, self.bin = r / 'repo', r / 'gas', r / 'pb', r / 'brain_out', r / 'brain_out' / 'apv-notify-deploy', r / 'bin'
        for d in (self.pb / 'clock-to-mini', self.bo, self.bin): d.mkdir(parents=True)
        # repo：main 上有 ApvNotify.gs＋LineHub.gs（含那一行）、tools/stores.json
        self.repo.mkdir(); self.git(self.repo, 'init', '-q', '-b', 'main')
        (self.repo / 'apps-script').mkdir(); (self.repo / 'tools').mkdir()
        (self.repo / 'tools' / 'stores.json').write_text(json.dumps([{'code': '', 'api': 'https://script.google.com/macros/s/DEPGF/exec'}]))
        (self.repo / 'apps-script' / 'AttAlert.gs').write_text(ATT_OLD)
        (self.repo / 'apps-script' / 'LineHub.gs').write_text(LH_REPO_OLD)
        self.git(self.repo, 'add', '-A'); self.git(self.repo, 'commit', '-q', '-m', 'base')
        (self.repo / 'apps-script' / 'ApvNotify.gs').write_text(APV)
        (self.repo / 'apps-script' / 'ApvBind.gs').write_text(BIND)
        (self.repo / 'apps-script' / 'AttAlert.gs').write_text(ATT_NEW)
        (self.repo / 'apps-script' / 'LineHub.gs').write_text(LH_REPO)
        self.git(self.repo, 'add', '-A'); self.git(self.repo, 'commit', '-q', '-m', 'x')
        self.git(self.repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
        self.ref = self.git(self.repo, 'rev-parse', 'HEAD').stdout.strip()
        # 假 mala-gas：服務中檔案
        self.files = {'程式碼.js': 'code\n', 'LineHub.js': LH_LIVE_OLD, 'AttAlert.js': ATT_OLD, 'appsscript.json': '{}\n'}
        (self.gas / 'mala-clock-in').mkdir(parents=True)
        self.git(self.gas, 'init', '-q', '-b', 'main')
        for k, v in self.files.items(): (self.gas / 'mala-clock-in' / k).write_text(v)
        (self.gas / 'mala-clock-in' / '.clasp.json').write_text(json.dumps({'scriptId': 'S', 'rootDir': '.'}))
        self.git(self.gas, 'add', '-A'); self.git(self.gas, 'commit', '-q', '-m', 'init')
        self.state = r / 'clasp_state.json'
        self.state.write_text(json.dumps({'deployments': {'DEPGF': '10'}, 'head': dict(self.files), 'versions': {'10': dict(self.files)}}))
        (self.bin / 'clasp').write_text(f'#!/bin/sh\nexec /usr/bin/python3 {FAKE_CLASP} "$@"\n'); (self.bin / 'clasp').chmod(0o755)

    def git(self, cwd, *a):
        return sh(['git', '-C', str(cwd), '-c', 'user.email=t@t', '-c', 'user.name=t'] + list(a))

    def env(self, now='2026-12-24T02:00:00+08:00', **extra):
        e = dict(os.environ, APV_TEST='1', APV_REPO=str(self.repo), APV_GAS=str(self.gas), APV_PB=str(self.pb), APV_BRAIN_OUT=str(self.bo),
                 APV_OUT=str(self.out), APV_NOW=now, FAKE_CLASP_STATE=str(self.state), TMPDIR=str(self.root / 'tmp'))
        (self.root / 'tmp').mkdir(exist_ok=True)
        e['PATH'] = str(self.bin) + ':' + e['PATH']
        e.update(extra); return e

    def run(self, script, *args, **env):
        return sh(['/usr/bin/python3', '-I', str(PKG / script)] + list(args), env=self.env(**env))

    def cl(self): return json.loads(self.state.read_text())
    def tree(self):   # 檔案系統快照（路徑＋大小），檢查「只檢查」沒寫任何東西
        out = {}
        for base in (self.gas, self.out, self.pb, self.bo):
            for p in sorted(base.rglob('*')):
                if '.git/' in str(p) or p.name == '.git': continue
                out[str(p)] = p.stat().st_size if p.is_file() else -1
        return out
    def gas_head(self): return self.git(self.gas, 'rev-parse', 'HEAD').stdout.strip()


base = tempfile.mkdtemp(prefix='apvtest-')
try:
    # 1 只檢查：全綠、結束碼 0、什麼都沒寫
    w = World(base); before_tree = w.tree(); gh = w.gas_head()
    r = w.run('deploy_apv.py', '--ref', w.ref)
    check('只檢查：結束碼 0、說明只換光復、LineHub 只多兩處', r.returncode == 0 and '只在兩處多' in r.stdout and '其他八店' in r.stdout, r.stdout[-800:] + r.stderr[-300:])
    check('只檢查：沒有 push／version／redeploy', not any(l.split()[0] in ('push', 'version', 'redeploy') for l in w.cl().get('log', []) if l.split()), str(w.cl().get('log')))
    check('只檢查：mala-gas、狀態資料夾、鎖都沒變', w.tree() == before_tree and w.gas_head() == gh and not w.out.exists())
    check('只檢查：暫存資料夾都刪了', not any((w.root / 'tmp').iterdir()))
    check('只檢查：印出 ApvNotify.gs 的 sha1 前 12 碼供 --go 核對', 'sha1' in r.stdout and '--expect-apv' in r.stdout)
    check('只檢查：服務中 LineHub 比 ref 多的內容被說明（不整檔覆蓋）', '線上獨有' in r.stdout and '不整檔覆蓋' in r.stdout, r.stdout)

    # 2 時段／結算期：只檢查照跑但會標擋、結束碼 6
    r = w.run('deploy_apv.py', '--ref', w.ref, now='2026-12-24T09:00:00+08:00')
    check('硬擋時段（09:00）→ 結束碼 6、--go 會被擋', r.returncode == 6 and '硬性拒絕時段' in r.stdout, r.stdout[-300:])
    r = w.run('deploy_apv.py', '--ref', w.ref, '--window-ok', '主管說現在上', now='2026-12-24T09:00:00+08:00')
    check('硬擋時段帶 --window-ok 也不放行', r.returncode == 6 and '不放行' in r.stdout)
    r = w.run('deploy_apv.py', '--ref', w.ref, now='2026-12-24T12:00:00+08:00')
    check('不在允許時段（12:00）→ 6', r.returncode == 6 and '不在允許時段' in r.stdout)
    r = w.run('deploy_apv.py', '--ref', w.ref, '--window-ok', '主管說現在上', now='2026-12-24T12:00:00+08:00')
    check('不在允許時段帶 --window-ok（距硬擋夠遠）→ 放行、結束碼 0', r.returncode == 0 and '時段放寬' in r.stdout, r.stdout[-400:])
    r = w.run('deploy_apv.py', '--ref', w.ref, '--window-ok', '主管說現在上', now='2026-12-24T08:15:00+08:00')
    check('帶 --window-ok 但距下一個硬擋太近（08:15）→ 6', r.returncode == 6, r.stdout[-300:])
    r = w.run('deploy_apv.py', '--ref', w.ref, now='2026-12-03T02:00:00+08:00')
    check('每月 1–5 號結算期 → 6', r.returncode == 6 and '結算期' in r.stdout)
    r = w.run('deploy_apv.py', '--ref', w.ref, now='2026-12-24T15:00:00+08:00')
    check('14:00–16:30 允許時段 → 0', r.returncode == 0)

    # 3 --go 的前置：一定要 --expect-apv；錯的碼擋；未合併擋
    r = w.run('deploy_apv.py', '--ref', w.ref, '--go')
    check('--go 沒帶 --expect-apv → 2、沒動', r.returncode == 2 and len(w.cl()['versions']) == 1)
    r = w.run('deploy_apv.py', '--ref', w.ref, '--expect-apv', '0' * 12)
    check('--expect-apv 對不上 → 2', r.returncode == 2 and '≠' in r.stdout)
    w.git(w.repo, 'update-ref', 'refs/remotes/origin/main', w.ref + '^')   # 主線還在合併前那一版
    r = w.run('deploy_apv.py', '--ref', w.ref)
    check('ref 還沒合併進 origin/main → 只檢查結束碼 6、說明未合併', r.returncode == 6 and '還沒合併' in r.stdout, r.stdout[-300:])
    r = w.run('deploy_apv.py', '--ref', w.ref, '--go', '--expect-apv', FP)
    check('未合併時 --go 被擋、沒動', r.returncode == 6 and len(w.cl()['versions']) == 1)
    w.git(w.repo, 'update-ref', 'refs/remotes/origin/main', w.ref)

    # 4 別包鎖、update-all、mala-gas 不乾淨、三方不一致
    (w.bo / 'other-pkg' / 'deploy').mkdir(parents=True); (w.bo / 'other-pkg' / 'deploy' / '.lock').mkdir()
    r = w.run('deploy_apv.py', '--ref', w.ref)
    check('別包的鎖在 → 6', r.returncode == 6 and 'other-pkg/deploy' in r.stdout)
    shutil.rmtree(w.bo / 'other-pkg')
    w.out.mkdir(parents=True); (w.out / 'ps.txt').write_text('123 /bin/bash /x/kit/bin/update-all.sh --dry-run\n')
    r = w.run('deploy_apv.py', '--ref', w.ref)
    check('update-all 在跑 → 6', r.returncode == 6 and 'update-all 在跑' in r.stdout)
    shutil.rmtree(w.out)
    (w.gas / 'mala-clock-in' / '程式碼.js').write_text('local edit\n')
    r = w.run('deploy_apv.py', '--ref', w.ref)
    check('mala-gas 有未提交改動／跟雲端不同 → 擋（6 或 3）', r.returncode in (3, 6) and ('mala-gas' in r.stdout))
    (w.gas / 'mala-clock-in' / '程式碼.js').write_text(w.files['程式碼.js'])

    # 5 服務中結構不對：沒有錨點
    s = w.cl(); bad = dict(s['head']); bad['LineHub.js'] = 'var LINE_HUB_HANDLERS = {\n  a: 1,\n};\n'
    s['head'] = bad; s['versions']['10'] = dict(bad); w.state.write_text(json.dumps(s)); (w.gas / 'mala-clock-in' / 'LineHub.js').write_text(bad['LineHub.js']); w.git(w.gas, 'commit', '-qam', 'weird')
    r = w.run('deploy_apv.py', '--ref', w.ref)
    check('服務中 LineHub.js 找不到錨點 → 3、不敢自動插', r.returncode == 3 and '錨點' in r.stdout)

    # 6 --go 整套
    w = World(base); sha = FP
    r = w.run('deploy_apv.py', '--ref', w.ref, '--go', '--expect-apv', sha)
    cl = w.cl(); head = cl['head']
    check('--go：結束碼 0、服務中 @11', r.returncode == 0 and cl['deployments']['DEPGF'] == '11', r.stdout[-700:] + r.stderr[-300:])
    check('--go：新增 ApvNotify.js／ApvBind.js、AttAlert.js 整檔換、LineHub.js 只多兩處、其他檔逐字不動', head.get('ApvNotify.js') == APV and head.get('ApvBind.js') == BIND and head['AttAlert.js'] == ATT_NEW and head['LineHub.js'] == LH_NEW_FULL and head['程式碼.js'] == w.files['程式碼.js'] and head['appsscript.json'] == w.files['appsscript.json'])
    check('--go：線上獨有的內容（未合併功能）還在', 'LIVE_ONLY_FEATURE' in head['LineHub.js'])
    check('--go：mala-gas 已同步並本機 commit（未 push）', (w.gas / 'mala-clock-in' / 'ApvNotify.js').read_text() == APV and (w.gas / 'mala-clock-in' / 'ApvBind.js').read_text() == BIND and (w.gas / 'mala-clock-in' / 'AttAlert.js').read_text() == ATT_NEW and w.git(w.gas, 'status', '--porcelain').stdout.strip() == '' and w.gas_head() != gh)
    check('--go：鎖已釋放、runs 紀錄 verified', not w.out.joinpath('.lock').exists() and not (w.pb / 'clock-to-mini' / 'apv-notify').exists() and json.loads((w.out / 'runs' / 'gf.json').read_text())['state'] == 'verified')
    r2 = w.run('deploy_apv.py', '--ref', w.ref)
    check('再跑只檢查：已經是新版，不用部署（0）', r2.returncode == 0 and '不用部署' in r2.stdout, r2.stdout[-300:])

    # 7 退回
    r = w.run('rollback_apv.py')
    check('退回預設只看：列出要做的步驟、沒動', r.returncode == 0 and '只看' in r.stdout and w.cl()['deployments']['DEPGF'] == '11', r.stdout[-400:])
    r = w.run('rollback_apv.py', '--go')
    cl = w.cl()
    check('退回 --go：服務中回 @10、HEAD 沒有 ApvNotify.js／ApvBind.js、AttAlert.js 與 LineHub.js 回舊內容', r.returncode == 0 and cl['deployments']['DEPGF'] == '10' and 'ApvNotify.js' not in cl['head'] and 'ApvBind.js' not in cl['head'] and cl['head']['LineHub.js'] == LH_LIVE_OLD and cl['head']['AttAlert.js'] == ATT_OLD, r.stdout[-500:])
    check('退回：mala-gas 也回去並 commit', not (w.gas / 'mala-clock-in' / 'ApvNotify.js').exists() and not (w.gas / 'mala-clock-in' / 'ApvBind.js').exists() and (w.gas / 'mala-clock-in' / 'AttAlert.js').read_text() == ATT_OLD and (w.gas / 'mala-clock-in' / 'LineHub.js').read_text() == LH_LIVE_OLD and w.git(w.gas, 'status', '--porcelain').stdout.strip() == '')
    r = w.run('rollback_apv.py', '--go')
    check('退回第二次：不用退', r.returncode == 0 and '不用退' in r.stdout)

    # 8 失敗路徑
    w = World(base)
    r = w.run('deploy_apv.py', '--ref', w.ref, '--go', '--expect-apv', sha, FAKE_CLASP_FAIL='push')
    check('push 失敗 → 4、提示退回、鎖已釋放', r.returncode == 4 and 'rollback_apv.sh' in r.stdout and not w.out.joinpath('.lock').exists())
    w = World(base)
    r = w.run('deploy_apv.py', '--ref', w.ref, '--go', '--expect-apv', sha, FAKE_CLASP_FAIL='corrupt')
    check('部署後拉回內容不對 → 5、不記 mala-gas', r.returncode == 5 and not (w.gas / 'mala-clock-in' / 'ApvNotify.js').exists(), r.stdout[-300:])
    w = World(base)
    r = w.run('deploy_apv.py', '--ref', w.ref, '--go', '--expect-apv', sha, APV_PROBE='unknown_action')
    check('探針回 unknown_action（新動作沒生效）→ 5', r.returncode == 5 and 'unknown_action' in r.stdout)

    # 8b AttAlert.js 不是 origin/main 的版本 → 擋
    w = World(base); st_ = w.cl(); st_['head']['AttAlert.js'] = 'function other() {}\n'; st_['versions']['10']['AttAlert.js'] = 'function other() {}\n'; w.state.write_text(json.dumps(st_))
    (w.gas / 'mala-clock-in' / 'AttAlert.js').write_text('function other() {}\n'); w.git(w.gas, 'commit', '-qam', 'other')
    r = w.run('deploy_apv.py', '--ref', w.ref)
    check('服務中 AttAlert.js 不是 origin/main 任何一版 → 3、不整檔覆蓋', r.returncode == 3 and 'AttAlert' in r.stdout, r.stdout[-300:])
    w = World(base); r = w.run('deploy_apv.py', '--ref', w.ref)
    check('只檢查：印出 AttAlert 整檔換與 LineHub 兩處、其餘不動、只換光復', r.returncode == 0 and 'AttAlert.js' in r.stdout and '兩處' in r.stdout and 'ApvBind.js' in r.stdout, r.stdout[-900:])

    # 9 單元：時段
    sys.path.insert(0, str(PKG)); os.environ['APV_TEST'] = '1'
    import apv_common as L, datetime
    T = lambda h, m: datetime.datetime(2026, 12, 24, h, m)
    check('time_gate：01:00 ok、03:14 ok、03:15 hard、14:00 ok、16:30 out、19:45 hard、22:00 out',
          [L.time_gate(T(*x))[0] for x in ((1, 0), (3, 14), (3, 15), (14, 0), (16, 30), (19, 45), (22, 0))] == ['ok', 'ok', 'hard', 'ok', 'out', 'hard', 'out'])
    nb, how = L.insert_handler(LH_OLD.replace("   // 註解", "").encode(), HANDLER)
    check('insert_handler：錨點行逗號後面沒註解也能插', how == 'inserted' and nb.decode().replace(HANDLER, '') == LH_OLD.replace("   // 註解", ""))
    nb, how = L.patch_linehub(LH_OLD.encode(), HANDLER, HOOK)
    check('patch_linehub：錨點行逗號後有 // 註解也能插、兩處插入、其餘逐字不動', how == 'inserted' and nb.decode() == LH_NEW_FULL and nb.decode().replace(HANDLER, '').replace(HOOK, '') == LH_OLD)
    check('patch_linehub：兩處都已經有 → already；只有一處有 → 停', L.patch_linehub(LH_NEW_FULL.encode(), HANDLER, HOOK)[1] == 'already'
          and L.patch_linehub(LH_OLD.replace("return 2; },   // 註解\n};", "return 2; },   // 註解\n" + HANDLER + "};").encode(), HANDLER, HOOK)[0] is None)
    check('patch_linehub：私訊錨點行不見／下一行不是「打卡」判斷 → 不敢插', L.patch_linehub(LH_OLD.replace("var text = String(ev.message.text || '').trim();", "var t2 = 1;").encode(), HANDLER, HOOK)[0] is None
          and L.patch_linehub(LH_OLD.replace("if (text === '打卡'", "if (text === 'x'").encode(), HANDLER, HOOK)[0] is None)
    check('extract_hook：從 ref 的 LineHub.gs 取出夾在兩行之間的攔截（含 apvBindTry_）；沒有就 None', L.extract_hook(LH_REPO.encode()) == HOOK and L.extract_hook(LH_REPO_OLD.encode()) is None)
finally:
    shutil.rmtree(base, ignore_errors=True)

print(f'\n共 {n} 項' + ('全過' if not fails else f'，{len(fails)} 項失敗：{fails}'))
sys.exit(1 if fails else 0)
