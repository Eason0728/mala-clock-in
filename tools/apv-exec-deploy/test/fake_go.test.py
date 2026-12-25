#!/usr/bin/env python3
"""表單簽核私訊 v1.2 上線包（只換 ApvNotify.js）假跑：假 clasp、假 git repo、假 mala-gas，全在暫存資料夾；不碰 Google、不碰正式資料夾。
跑法：bash test_apv_exec.sh        （全過印「共 N 項全過」，有失敗結束碼 1）"""
import hashlib, json, os, pathlib, shutil, subprocess, sys, tempfile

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


sha1 = lambda s: hashlib.sha1(s.encode()).hexdigest()
APV_OLD = "var APV_NOTIFY_TEXT_HEAD = '【表單簽核】';\nfunction apvNotifyTextOk_(t) { return t.indexOf(APV_NOTIFY_TEXT_HEAD) === 0; }\n"
APV_NEW = ("var APV_NOTIFY_TEXT_HEAD = '【表單簽核】';\nvar APV_NOTIFY_TEXT_HEAD2 = '【待辦提醒】';\n"
           "function apvNotifyTextOk_(t) { return t.indexOf(APV_NOTIFY_TEXT_HEAD) === 0 || t.split('\\n')[1] === APV_NOTIFY_TEXT_HEAD2; }\n")
BIND = "function apvBindTry_(ev, scope) { return false; }\n"
ATT = "function attAlertDeliver_(ev) { return 2; }\n"
LH = ("var LINE_HUB_HANDLERS = {\n  a: function () { return 1; },\n  line_hub_dzy_remind_put: function (b) { return 2; },\n"
      "  line_hub_apv_notify: function (b) { return apvNotifyHandle_(b); },\n};\n"
      "function wh(ev) {\n  var text = 1;\n  if (apvBindTry_(ev, 'dm')) return;\n}\nvar LIVE_ONLY_FEATURE = 'bind-home';\n")
EXPECT_OLD = json.dumps({'ApvNotify.js': sha1(APV_OLD), 'ApvBind.js': sha1(BIND)})
INFO_OLD = json.dumps({'AttAlert.js': sha1(ATT), 'LineHub.js': sha1(LH)})
FP = sha1(APV_NEW)[:12]


class World:
    def __init__(self, base):
        self.root = pathlib.Path(tempfile.mkdtemp(dir=base))
        r = self.root
        self.repo, self.gas, self.pb, self.bo, self.out, self.bin = r / 'repo', r / 'gas', r / 'pb', r / 'brain_out', r / 'brain_out' / 'apv-exec-deploy', r / 'bin'
        for d in (self.pb / 'clock-to-mini', self.bo, self.bin): d.mkdir(parents=True)
        self.repo.mkdir(); self.git(self.repo, 'init', '-q', '-b', 'main')
        (self.repo / 'apps-script').mkdir(); (self.repo / 'tools').mkdir()
        (self.repo / 'tools' / 'stores.json').write_text(json.dumps([{'code': '', 'api': 'https://script.google.com/macros/s/DEPGF/exec'}]))
        (self.repo / 'apps-script' / 'ApvNotify.gs').write_text(APV_OLD)
        self.git(self.repo, 'add', '-A'); self.git(self.repo, 'commit', '-q', '-m', 'old')
        self.oldref = self.git(self.repo, 'rev-parse', 'HEAD').stdout.strip()
        (self.repo / 'apps-script' / 'ApvNotify.gs').write_text(APV_NEW)
        self.git(self.repo, 'add', '-A'); self.git(self.repo, 'commit', '-q', '-m', 'new')
        self.git(self.repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
        self.ref = self.git(self.repo, 'rev-parse', 'HEAD').stdout.strip()
        self.files = {'程式碼.js': 'code\n', 'LineHub.js': LH, 'AttAlert.js': ATT, 'ApvBind.js': BIND, 'ApvNotify.js': APV_OLD, 'appsscript.json': '{}\n'}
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

    def set_serving(self, **changed):
        """改線上（雲端 HEAD＋服務中版本＋mala-gas 一起改，維持三方一致），用來測「線上不是預期版」。"""
        s = self.cl(); s['head'].update(changed); s['versions']['10'] = dict(s['head']); self.state.write_text(json.dumps(s))
        for k, v in changed.items(): (self.gas / 'mala-clock-in' / k).write_text(v)
        self.git(self.gas, 'commit', '-qam', 'live change')

    def env(self, now='2026-12-24T02:00:00+08:00', **extra):
        e = dict(os.environ, APV_TEST='1', APV_REPO=str(self.repo), APV_GAS=str(self.gas), APV_PB=str(self.pb), APV_BRAIN_OUT=str(self.bo),
                 APV_OUT=str(self.out), APV_NOW=now, FAKE_CLASP_STATE=str(self.state), TMPDIR=str(self.root / 'tmp'),
                 APV_EXPECT_OLD=EXPECT_OLD, APV_INFO_OLD=INFO_OLD, APV_OLD_REF=self.oldref)
        (self.root / 'tmp').mkdir(exist_ok=True)
        e['PATH'] = str(self.bin) + ':' + e['PATH']
        e.update(extra); return e

    def run(self, script, *args, **env):
        return sh(['/usr/bin/python3', '-I', str(PKG / script)] + list(args), env=self.env(**env))

    def cl(self): return json.loads(self.state.read_text())
    def tree(self):
        out = {}
        for base in (self.gas, self.out, self.pb, self.bo):
            for p in sorted(base.rglob('*')):
                if '.git/' in str(p) or p.name == '.git': continue
                out[str(p)] = p.stat().st_size if p.is_file() else -1
        return out
    def gas_head(self): return self.git(self.gas, 'rev-parse', 'HEAD').stdout.strip()


D, RB = 'deploy_apv_exec.py', 'rollback_apv_exec.py'
base = tempfile.mkdtemp(prefix='apvexectest-')
try:
    # 1 --dry-run：全綠、結束碼 0、什麼都沒寫
    w = World(base); before_tree = w.tree(); gh = w.gas_head()
    r = w.run(D, '--ref', w.ref, '--dry-run')
    check('--dry-run：結束碼 0、說明只換 ApvNotify.js、其他檔不動、只換光復', r.returncode == 0 and 'ApvNotify.js' in r.stdout and '其餘 5 檔一個位元組都不動' in r.stdout and '其他八店' in r.stdout, r.stdout[-900:] + r.stderr[-300:])
    check('--dry-run：線上版比對結果印出（ApvNotify.js、ApvBind.js＝上一包版本）', 'ApvNotify.js sha1' in r.stdout and 'ApvBind.js sha1' in r.stdout and 'LineHub.js 仍有處理行' in r.stdout, r.stdout)
    check('--dry-run：沒有 push／version／redeploy', not any(l.split()[0] in ('push', 'version', 'redeploy') for l in w.cl().get('log', []) if l.split()), str(w.cl().get('log')))
    check('--dry-run：mala-gas、狀態資料夾、鎖都沒變；暫存資料夾都刪了', w.tree() == before_tree and w.gas_head() == gh and not w.out.exists() and not any((w.root / 'tmp').iterdir()))
    check('--dry-run：印出 --go 要帶的 --expect-apv（ApvNotify.gs sha1 前 12 碼）', f'--expect-apv {FP}' in r.stdout, r.stdout)
    r = w.run(D, '--ref', w.ref)
    check('不帶 --dry-run 預設也只檢查（結果相同）', r.returncode == 0 and '只檢查' in r.stdout)
    r = w.run(D, '--ref', w.ref, '--go', '--dry-run', '--expect-apv', FP)
    check('--go 與 --dry-run 一起用 → 2、沒動', r.returncode == 2 and len(w.cl()['versions']) == 1)

    # 2 時段／結算期
    r = w.run(D, '--ref', w.ref, now='2026-12-24T09:00:00+08:00')
    check('硬擋時段（09:00，含光復 08:25–09:20）→ 6', r.returncode == 6 and '硬性拒絕時段' in r.stdout, r.stdout[-300:])
    r = w.run(D, '--ref', w.ref, now='2026-12-24T05:30:00+08:00')
    check('光復 05:25–07:10 薪資重算時段（05:30）→ 6', r.returncode == 6 and '硬性拒絕時段' in r.stdout)
    r = w.run(D, '--ref', w.ref, '--window-ok', '主管說現在上', now='2026-12-24T09:00:00+08:00')
    check('硬擋時段帶 --window-ok 也不放行', r.returncode == 6 and '不放行' in r.stdout)
    r = w.run(D, '--ref', w.ref, now='2026-12-24T12:00:00+08:00')
    check('不在允許時段（12:00）→ 6', r.returncode == 6 and '不在允許時段' in r.stdout)
    r = w.run(D, '--ref', w.ref, '--window-ok', '主管說現在上', now='2026-12-24T12:00:00+08:00')
    check('不在允許時段帶 --window-ok（距硬擋夠遠）→ 放行 0', r.returncode == 0 and '時段放寬' in r.stdout, r.stdout[-400:])
    r = w.run(D, '--ref', w.ref, now='2026-12-03T02:00:00+08:00')
    check('每月 1–5 號結算期 → 6', r.returncode == 6 and '結算期' in r.stdout)
    r = w.run(D, '--ref', w.ref, now='2026-12-24T15:00:00+08:00')
    check('14:00–16:30 允許時段 → 0', r.returncode == 0)
    r = w.run(D, '--ref', w.ref, now='2026-12-25T01:30:00+08:00')
    check('01:00–03:15 允許時段 → 0', r.returncode == 0)

    # 3 --go 前置
    r = w.run(D, '--ref', w.ref, '--go')
    check('--go 沒帶 --expect-apv → 2、沒動', r.returncode == 2 and len(w.cl()['versions']) == 1)
    r = w.run(D, '--ref', w.ref, '--expect-apv', '0' * 12)
    check('--expect-apv 對不上 → 2', r.returncode == 2 and '≠' in r.stdout)
    w.git(w.repo, 'update-ref', 'refs/remotes/origin/main', w.ref + '^')
    r = w.run(D, '--ref', w.ref)
    check('ref 還沒合併進 origin/main → 只檢查 6、說明未合併', r.returncode == 6 and '還沒合併' in r.stdout)
    r = w.run(D, '--ref', w.ref, '--go', '--expect-apv', FP)
    check('未合併時 --go 被擋、沒動', r.returncode == 6 and len(w.cl()['versions']) == 1)
    w.git(w.repo, 'update-ref', 'refs/remotes/origin/main', w.ref)
    r = w.run(D, '--ref', w.oldref)
    check('ref 是舊版（沒有 v1.2 標記）→ 2', r.returncode == 2 and 'v1.2' in r.stdout)

    # 4 別包鎖、update-all、mala-gas 不乾淨
    (w.bo / 'other-pkg' / 'deploy').mkdir(parents=True); (w.bo / 'other-pkg' / 'deploy' / '.lock').mkdir()
    r = w.run(D, '--ref', w.ref)
    check('別包的鎖在 → 6', r.returncode == 6 and 'other-pkg/deploy' in r.stdout)
    shutil.rmtree(w.bo / 'other-pkg')
    w.out.mkdir(parents=True); (w.out / 'ps.txt').write_text('123 /bin/bash /x/kit/bin/update-all.sh --dry-run\n')
    r = w.run(D, '--ref', w.ref)
    check('update-all 在跑 → 6', r.returncode == 6 and 'update-all 在跑' in r.stdout)
    shutil.rmtree(w.out)
    (w.gas / 'mala-clock-in' / '程式碼.js').write_text('local edit\n')
    r = w.run(D, '--ref', w.ref)
    check('mala-gas 有未提交改動／跟雲端不同 → 擋（6 或 3）', r.returncode in (3, 6) and 'mala-gas' in r.stdout)
    (w.gas / 'mala-clock-in' / '程式碼.js').write_text(w.files['程式碼.js'])

    # 5 線上版不是上一包的預期版 → 不換
    w = World(base); w.set_serving(**{'ApvNotify.js': APV_OLD + '// hand edit\n'})
    r = w.run(D, '--ref', w.ref)
    check('線上 ApvNotify.js 不是預期版（被手改過）→ 3、不換', r.returncode == 3 and '不是上一包上線後的預期版' in r.stdout, r.stdout[-500:])
    w = World(base); w.set_serving(**{'ApvBind.js': BIND + '// other\n'})
    r = w.run(D, '--ref', w.ref)
    check('線上 ApvBind.js 不是預期版 → 3', r.returncode == 3 and 'ApvBind.js' in r.stdout)
    w = World(base); w.set_serving(**{'LineHub.js': 'var LINE_HUB_HANDLERS = {\n  a: 1,\n};\n'})
    r = w.run(D, '--ref', w.ref)
    check('線上 LineHub.js 沒有上一包的處理行／攔截 → 3', r.returncode == 3 and 'LineHub.js' in r.stdout)
    w = World(base); w.set_serving(**{'LineHub.js': LH + '// later pr\n', 'AttAlert.js': ATT + '// later\n'})
    r = w.run(D, '--ref', w.ref)
    check('線上 LineHub.js／AttAlert.js 只是跟上一包不同（別包動過）→ 只提示、不擋，結束碼 0', r.returncode == 0 and '提示：LineHub.js' in r.stdout and '提示：AttAlert.js' in r.stdout, r.stdout[-600:])
    w = World(base); w.set_serving(**{'ApvNotify.js': APV_NEW})
    r = w.run(D, '--ref', w.ref)
    check('線上已經是新版 → 不用部署（0）', r.returncode == 0 and '不用部署' in r.stdout)
    w = World(base); s = w.cl(); s['versions']['10']['程式碼.js'] = 'other\n'; w.state.write_text(json.dumps(s))
    r = w.run(D, '--ref', w.ref)
    check('雲端 HEAD 與服務中版本不同（有未上線改動）→ 3', r.returncode == 3 and '還沒上線' in r.stdout)

    # 6 --go 整套
    w = World(base); gh = w.gas_head()
    r = w.run(D, '--ref', w.ref, '--go', '--expect-apv', FP)
    cl = w.cl(); head = cl['head']
    check('--go：結束碼 0、服務中 @11', r.returncode == 0 and cl['deployments']['DEPGF'] == '11', r.stdout[-700:] + r.stderr[-300:])
    check('--go：只有 ApvNotify.js 變成新版，其餘每個檔逐字不動（含線上獨有的 LineHub 內容）', head['ApvNotify.js'] == APV_NEW and all(head[k] == v for k, v in w.files.items() if k != 'ApvNotify.js') and set(head) == set(w.files))
    check('--go：mala-gas 只同步 ApvNotify.js 並本機 commit（未 push）', (w.gas / 'mala-clock-in' / 'ApvNotify.js').read_text() == APV_NEW and w.git(w.gas, 'status', '--porcelain').stdout.strip() == '' and w.gas_head() != gh
          and w.git(w.gas, 'show', '--stat', '--format=', 'HEAD').stdout.count('|') == 1)
    check('--go：鎖已釋放、runs 紀錄 verified', not w.out.joinpath('.lock').exists() and not (w.pb / 'clock-to-mini' / 'apv-exec').exists() and json.loads((w.out / 'runs' / 'gf.json').read_text())['state'] == 'verified')
    r2 = w.run(D, '--ref', w.ref)
    check('再跑只檢查：已經是新版，不用部署（0）', r2.returncode == 0 and '不用部署' in r2.stdout, r2.stdout[-300:])

    # 7 退回
    r = w.run(RB)
    check('退回預設只看：列出要做的步驟、沒動', r.returncode == 0 and '只看' in r.stdout and w.cl()['deployments']['DEPGF'] == '11', r.stdout[-400:])
    r = w.run(RB, '--go')
    cl = w.cl()
    check('退回 --go：服務中回 @10、ApvNotify.js 回舊內容、其餘不動', r.returncode == 0 and cl['deployments']['DEPGF'] == '10' and cl['head'] == w.files, r.stdout[-500:])
    check('退回：mala-gas 也回去並 commit', (w.gas / 'mala-clock-in' / 'ApvNotify.js').read_text() == APV_OLD and w.git(w.gas, 'status', '--porcelain').stdout.strip() == '')
    r = w.run(RB, '--go')
    check('退回第二次：不用退', r.returncode == 0 and '不用退' in r.stdout)
    r = w.run(RB, '--to', '11')
    check('--to 指到不是上一包預期版的版號（@11 的 ApvNotify.js 是新版）→ 2、不動', r.returncode == 2 and '不是上一包上線的版本' in r.stdout, r.stdout[-300:])

    # 8 失敗路徑
    w = World(base)
    r = w.run(D, '--ref', w.ref, '--go', '--expect-apv', FP, FAKE_CLASP_FAIL='push')
    check('push 失敗 → 4、提示退回、鎖已釋放', r.returncode == 4 and 'rollback_apv_exec.sh' in r.stdout and not w.out.joinpath('.lock').exists())
    w = World(base)
    r = w.run(D, '--ref', w.ref, '--go', '--expect-apv', FP, FAKE_CLASP_FAIL='corrupt')
    check('部署後拉回內容不對 → 5、不記 mala-gas', r.returncode == 5 and (w.gas / 'mala-clock-in' / 'ApvNotify.js').read_text() == APV_OLD, r.stdout[-300:])
    w = World(base)
    r = w.run(D, '--ref', w.ref, '--go', '--expect-apv', FP, APV_PROBE='unknown_action')
    check('探針不是 unauthorized → 5', r.returncode == 5 and 'unknown_action' in r.stdout)
    w = World(base)
    r = w.run(D, '--ref', w.ref, '--go', '--expect-apv', FP, now='2026-12-24T12:00:00+08:00')
    check('--go 不在允許時段（沒帶 --window-ok）→ 6、完全沒動', r.returncode == 6 and len(w.cl()['versions']) == 1 and not w.out.exists())

    # 9 單元：時段
    sys.path.insert(0, str(PKG)); os.environ['APV_TEST'] = '1'
    import apv_exec_common as L, datetime
    T = lambda h, m: datetime.datetime(2026, 12, 24, h, m)
    check('time_gate：01:00 ok、03:14 ok、03:15 hard、14:00 ok、16:30 out、19:45 hard、22:00 out、05:20 hard、08:20 hard',
          [L.time_gate(T(*x))[0] for x in ((1, 0), (3, 14), (3, 15), (14, 0), (16, 30), (19, 45), (22, 0), (5, 20), (8, 20))] == ['ok', 'ok', 'hard', 'ok', 'out', 'hard', 'out', 'hard', 'hard'])
    check('settle_block：每月 1–5 號擋、6 號不擋', L.settle_block(datetime.datetime(2027, 1, 5, 2, 0)) is not None and L.settle_block(datetime.datetime(2027, 1, 6, 2, 0)) is None)
finally:
    shutil.rmtree(base, ignore_errors=True)

print(f'\n共 {n} 項' + ('全過' if not fails else f'，{len(fails)} 項失敗：{fails}'))
sys.exit(1 if fails else 0)
