#!/usr/bin/env python3
"""檢查九店 程式碼.js 裡「白名單外假別答案暫存」那段與 repo 的 apps-script/Code.gs 一模一樣（2026-12-13）。

只比這段的 SHA-1：leaveTypeAllowedByPayroll／leaveAllowCacheKey_／leaveAllowCacheHit_／leaveAllowCachePut_／leaveAllowCacheDrop_
五個函式＋四個常數（LEAVE_ALLOW_CACHE_PROP_／_PREFIX_／_TTL_S_／_CHECK_TTL_S_）。輸出只有雜湊前 12 碼，不印任何內容。
另外印每店 `const CONFIG = {…};` 區塊的 SHA-1 前 12 碼（各店不同、不可被部署動到；用兩次——部署前後各跑一次，逐店相同才算沒動 CONFIG）。

用法：
    GAS_ROOT=~/dev/mala-gas python3 tools/check-leave-allow-cache.py            # 只印雜湊
    python3 tools/check-leave-allow-cache.py --gas-root <資料夾> --expect-same   # 九店這段都要＝repo，否則結束碼 1
"""
import argparse, hashlib, os, pathlib, re, sys

STORES = ['mala-clock-in', 'cf-clock-in', 'hq-clock-in', 'mztjs-clock-in', 'mztgf-clock-in', 'mztlzl-clock-in', 'mztmc-clock-in', 'mztrg-clock-in', 'mztwx-clock-in']
FUNCS = ['leaveTypeAllowedByPayroll', 'leaveAllowCacheKey_', 'leaveAllowCacheHit_', 'leaveAllowCachePut_', 'leaveAllowCacheDrop_']
CONSTS = ['LEAVE_ALLOW_CACHE_PROP_', 'LEAVE_ALLOW_CACHE_PREFIX_', 'LEAVE_ALLOW_CACHE_TTL_S_', 'LEAVE_ALLOW_CACHE_CHECK_TTL_S_']
CONFIG_RE = re.compile(r'^const CONFIG = \{.*?^\};', re.S | re.M)


def func_text(src, name):
    m = re.search(rf'^function {name}\(', src, re.M)
    if not m:
        return None
    i = src.index('{', m.end()); depth = 0
    for j in range(i, len(src)):
        c = src[j]
        if c == '{': depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0:
                return src[m.start():j + 1]
    return None


def block_of(src):
    """這段的正規化內容：函式＋常數那幾行；缺任何一個回 None。"""
    parts = []
    for f in FUNCS:
        t = func_text(src, f)
        if t is None: return None
        parts.append(t)
    for c in CONSTS:
        m = re.search(rf'^var {c} = .*$', src, re.M)
        if not m: return None
        parts.append(m.group(0))
    return '\n'.join(parts)


def h(s):
    return hashlib.sha1(s.encode('utf-8')).hexdigest()[:12]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--gas-root', default=os.environ.get('GAS_ROOT') or str(pathlib.Path.home() / 'mala-gas'))
    ap.add_argument('--expect-same', action='store_true', help='九店都要與 repo 的 Code.gs 相同，否則結束碼 1')
    a = ap.parse_args()
    root = pathlib.Path(a.gas_root).expanduser()
    repo = pathlib.Path(__file__).resolve().parent.parent / 'apps-script' / 'Code.gs'
    ref = block_of(repo.read_text(encoding='utf-8'))
    if ref is None:
        print('✗ repo Code.gs 找不到這段'); return 1
    print(f'repo Code.gs 這段 sha1={h(ref)}')
    bad = 0
    for st in STORES:
        f = root / st / '程式碼.js'
        if not f.exists():
            print(f'✗ {st}：找不到程式碼.js'); bad += 1; continue
        src = f.read_text(encoding='utf-8')
        b = block_of(src)
        cm = CONFIG_RE.search(src)
        cfg = h(cm.group(0)) if cm else '無CONFIG區塊'
        if b is None:
            print(f'－ {st}：還沒有這段　CONFIG sha1={cfg}'); bad += 1
        else:
            same = b == ref
            print(f'{"✓" if same else "✗"} {st}：這段 sha1={h(b)}（{"＝repo" if same else "≠repo"}）　CONFIG sha1={cfg}')
            if not same: bad += 1
    if a.expect_same:
        print('\n' + ('✅ 九店這段都與 repo 相同' if bad == 0 else f'❌ {bad} 家不同或缺'))
        return 1 if bad else 0
    return 0


sys.exit(main())
