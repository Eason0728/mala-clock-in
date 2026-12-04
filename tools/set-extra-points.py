#!/usr/bin/env python3
"""把 tools/stores.json 某家店的 extra_points（額外打卡點，2026-12-03）寫進那家店 clasp 專案的 程式碼.js CONFIG。

為什麼要有這支：各店 程式碼.js 的 CONFIG 有試算表 ID、管理金鑰，不能整份打開來手改或印出來。
這支只做一件事：在 CONFIG 區塊裡 `RADIUS_M:` 那一行的下一行，加上（或換掉）一行
    EXTRA_POINTS: [{"name": "...", "lat": ..., "lng": ..., "radius_m": ...}],
其他行一個字都不動；不印 CONFIG 的任何值（只印「加／換／拿掉」與點數）。

用法（預設只檢查，不寫檔）：
    GAS_ROOT=~/dev/mala-gas python3 tools/set-extra-points.py cf             # 看會做什麼
    GAS_ROOT=~/dev/mala-gas python3 tools/set-extra-points.py cf --apply     # 真的寫
    GAS_ROOT=~/dev/mala-gas python3 tools/set-extra-points.py cf --remove --apply   # 退回：拿掉那一行
    GAS_ROOT=~/dev/mala-gas python3 tools/set-extra-points.py cf --hub [--apply|--remove --apply]
        # 改光復 LineHubConfig.js 店家表那家店的 "extra_points"（LINE 綁定挑店用）；只動那一家那一欄，不印檔案內容
店代碼照 tools/stores.json 的 code（光復＝gf）。寫完跑 tools/verify-store-backends.py 確認一致。
這支不碰 clasp（不 pull、不 push）。
"""
import json, os, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
GAS = pathlib.Path(os.environ.get('GAS_ROOT') or (pathlib.Path.home() / 'mala-gas')).expanduser()
CONFIG_RE = re.compile(r'^const CONFIG = \{.*?^\};', re.S | re.M)


def line_for(points):
    clean = [{k: p[k] for k in ('name', 'lat', 'lng', 'radius_m') if k in p} for p in points]
    return '  EXTRA_POINTS: ' + json.dumps(clean, ensure_ascii=False) + ',   // 額外打卡點（tools/set-extra-points.py 依 tools/stores.json 寫入）'


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    apply, remove = '--apply' in argv, '--remove' in argv
    if len(args) != 1:
        sys.exit(__doc__)
    code = '' if args[0] in ('gf', '""', "''") else args[0]
    stores = json.loads((ROOT / 'tools' / 'stores.json').read_text(encoding='utf-8'))
    st = next((s for s in stores if s['code'] == code), None)
    if st is None:
        sys.exit(f'✗ tools/stores.json 沒有店代碼 {args[0]!r}')
    pts = st.get('extra_points')
    if not remove:
        if not isinstance(pts, list) or not pts:
            sys.exit(f'✗ tools/stores.json 的 {args[0]} 沒有 extra_points（要拿掉請加 --remove）')
        for p in pts:
            num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and abs(v) != float('inf')
            if not (isinstance(p, dict) and num(p.get('lat')) and num(p.get('lng'))
                    and 21 <= p['lat'] <= 26 and 119 <= p['lng'] <= 123
                    and ('radius_m' not in p or (num(p['radius_m']) and 0 < p['radius_m'] <= 200))
                    and isinstance(p.get('name', ''), str)):
                sys.exit('✗ extra_points 每一點要有數字 lat／lng（台灣範圍：緯度 21–26、經度 119–123）、radius_m 是 0～200 的數字或不寫（不能寫 null）、name 是字串')
    if '--hub' in argv:
        return hub(code, args[0], pts, apply, remove)
    f = GAS / st['gas_dir'] / '程式碼.js'
    if not f.exists():
        sys.exit(f'✗ 找不到 {f}')
    src = f.read_text(encoding='utf-8')
    m = CONFIG_RE.search(src)
    if not m:
        sys.exit('✗ 找不到 const CONFIG { ... }; 區塊，不動')
    block = m.group(0)
    has = re.findall(r'^\s*EXTRA_POINTS:.*$', block, re.M)
    if len(has) > 1:
        sys.exit('✗ CONFIG 裡有兩行以上 EXTRA_POINTS，請人工確認，不動')
    if remove:
        if not has:
            print('－ CONFIG 沒有 EXTRA_POINTS，不用拿掉'); return
        new_block = re.sub(r'^\s*EXTRA_POINTS:.*\n', '', block, count=1, flags=re.M)
        what = '拿掉 EXTRA_POINTS 那一行'
    else:
        want = line_for(pts)
        if has:
            if has[0] == want:
                print(f'✓ CONFIG 的 EXTRA_POINTS 已是 tools/stores.json 的 {len(pts)} 個點，不用改'); return
            new_block = re.sub(r'^\s*EXTRA_POINTS:.*$', lambda _: want, block, count=1, flags=re.M)
            what = f'換掉 EXTRA_POINTS 那一行（{len(pts)} 個點）'
        else:
            rm = re.search(r'^\s*RADIUS_M:.*$', block, re.M)
            if not rm:
                sys.exit('✗ CONFIG 裡找不到 RADIUS_M 那一行，不動')
            new_block = block[:rm.end()] + '\n' + want + block[rm.end():]
            what = f'在 RADIUS_M 下一行加 EXTRA_POINTS（{len(pts)} 個點）'
    new_src = src[:m.start()] + new_block + src[m.end():]
    # 自我檢查：CONFIG 以外一個字都沒變；CONFIG 裡只差那一行
    assert new_src[:m.start()] == src[:m.start()] and new_src[m.start() + len(new_block):] == src[m.end():]
    diff = set(block.splitlines()) ^ set(new_block.splitlines())
    assert all('EXTRA_POINTS:' in x for x in diff), '變動超出 EXTRA_POINTS 那一行'
    if not apply:
        print(f'（只檢查）{st["gas_dir"]}/程式碼.js：將{what}。加 --apply 才寫入。'); return
    tmp = f.with_name(f.name + '.new')
    tmp.write_text(new_src, encoding='utf-8')
    os.replace(tmp, f)
    print(f'✓ {st["gas_dir"]}/程式碼.js：已{what}。接著跑 tools/verify-store-backends.py。')


def hub(code, label, pts, apply, remove):
    """光復 LineHubConfig.js：在 "code": "<code>" 那個物件裡加／拿掉 "extra_points"。檔案含試算表 ID 與機器人 token：只在記憶體裡處理、不印。"""
    f = GAS / 'mala-clock-in' / 'LineHubConfig.js'
    if not f.exists():
        sys.exit(f'✗ 找不到 {f}')
    src = f.read_text(encoding='utf-8')
    m = re.search(r'var LINE_HUB_STORES_CONFIG = (\[.*?\]);', src, re.S)
    if not m:
        sys.exit('✗ 讀不到 LINE_HUB_STORES_CONFIG，不動')
    arr_txt = m.group(1)
    try:
        arr = json.loads(arr_txt)
    except ValueError:
        sys.exit('✗ LINE_HUB_STORES_CONFIG 不是 JSON，不動（請人工處理）')
    hits = [i for i, x in enumerate(arr) if x.get('code') == code]
    if len(hits) != 1:
        sys.exit(f'✗ LINE_HUB_STORES_CONFIG 裡店代碼 {label!r} 有 {len(hits)} 筆，不動')
    cur = arr[hits[0]].get('extra_points')
    # 找那家店物件的大括號範圍（用 JSON 字串位置 + 括號配對；字串裡不會有大括號——店名、網址、ID 都沒有）
    key = re.search(r'"code"\s*:\s*' + re.escape(json.dumps(code)), arr_txt)
    start = arr_txt.rfind('{', 0, key.start())
    depth, end = 0, None
    for j in range(start, len(arr_txt)):
        if arr_txt[j] == '{': depth += 1
        elif arr_txt[j] == '}':
            depth -= 1
            if depth == 0: end = j; break
    obj = arr_txt[start:end + 1]
    if remove:
        if cur is None:
            print('－ 這家店沒有 extra_points，不用拿掉'); return
        new_obj = re.sub(r',\s*"extra_points"\s*:\s*\[.*?\]', '', obj, count=1, flags=re.S)
        what = '拿掉 extra_points'
    else:
        want = [{k: p[k] for k in ('name', 'lat', 'lng', 'radius_m') if k in p} for p in pts]
        if cur == want:
            print(f'✓ LineHubConfig.js 的 {label} 已有同樣 {len(want)} 個額外打卡點，不用改'); return
        if cur is not None:
            sys.exit('✗ LineHubConfig.js 這家店已有不同的 extra_points：先 --remove --apply 再加')
        body = obj[:-1].rstrip()
        new_obj = body + ', "extra_points": ' + json.dumps(want, ensure_ascii=False) + obj[len(body):]
        what = f'加 extra_points（{len(want)} 個點）'
    new_arr_txt = arr_txt[:start] + new_obj + arr_txt[end + 1:]
    new_arr = json.loads(new_arr_txt)   # 改完還是合法 JSON
    for i, (x, y) in enumerate(zip(arr, new_arr)):   # 只有那家店的 extra_points 變了
        xx, yy = dict(x), dict(y)
        if i == hits[0]: xx.pop('extra_points', None); yy.pop('extra_points', None)
        assert xx == yy, '變動超出 extra_points'
    assert len(arr) == len(new_arr)
    new_src = src[:m.start(1)] + new_arr_txt + src[m.end(1):]
    if not apply:
        print(f'（只檢查）mala-clock-in/LineHubConfig.js：{label} 將{what}。加 --apply 才寫入。'); return
    tmp = f.with_name(f.name + '.new')
    tmp.write_text(new_src, encoding='utf-8')
    os.replace(tmp, f)
    print(f'✓ mala-clock-in/LineHubConfig.js：{label} 已{what}。接著跑 tools/verify-store-backends.py。')


if __name__ == '__main__':
    main(sys.argv[1:])
