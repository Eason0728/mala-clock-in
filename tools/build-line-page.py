#!/usr/bin/env python3
"""把 tools/stores.json 的店家表寫進 clock-line.html（/* STORES:BEGIN */ … /* STORES:END */ 之間）。
打卡畫面用這張表自己挑店、直接打那家店的後端（方案 C，2026-10-08）。
只放代碼、名稱、座標、半徑、後端網址——網址本來就公開在各店打卡連結裡；試算表 ID、金鑰一律不放。
用法：python3 tools/build-line-page.py        # 寫入
      python3 tools/build-line-page.py --check  # 只比對，不一致就失敗（測試用）"""
import json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIELDS = ("code", "name", "lat", "lng", "radius_m", "api", "relay")   # relay：LINE 打卡快速通道開關 false／"shadow"／true（2026-10-16）


def block():
    stores = json.load(open(os.path.join(ROOT, "tools", "stores.json"), encoding="utf-8"))
    for s in stores:   # 快速通道開關只收 false／"shadow"／true；寫成 "true" 字串會被頁面當成關閉，直接擋（審查 P3 #10）
        if s.get("relay", False) not in (False, True, "shadow"):
            sys.exit("stores.json 的 relay 只能是 false、\"shadow\"、true：%r → %r" % (s.get("code"), s.get("relay")))
    rows = [{k: s.get(k, False) if k == "relay" else s[k] for k in FIELDS} for s in stores]
    # 額外打卡點（2026-12-03）：有 extra_points 的店才多這一欄（沒有的店產生的字跟以前一模一樣）；只放名稱、座標、半徑
    for r, s in zip(rows, stores):
        if "extra_points" in s:
            pts = s["extra_points"]
            if not isinstance(pts, list) or not all(isinstance(p, dict) and isinstance(p.get("lat"), (int, float)) and isinstance(p.get("lng"), (int, float)) for p in pts):
                sys.exit("stores.json 的 extra_points 要是 [{name, lat, lng, radius_m}] 陣列：%r" % s.get("code"))
            r["extra_points"] = [{k: p[k] for k in ("name", "lat", "lng", "radius_m") if k in p} for p in pts]
    body = ",\n".join("    " + json.dumps(r, ensure_ascii=False) for r in rows)
    return "/* STORES:BEGIN（tools/build-line-page.py 產生，勿手改）*/\n  var STORES = [\n" + body + "\n  ];\n  /* STORES:END */"


def main():
    path = os.path.join(ROOT, "clock-line.html")
    html = open(path, encoding="utf-8").read()
    pat = re.compile(r"/\* STORES:BEGIN.*?/\* STORES:END \*/", re.S)
    if not pat.search(html):
        sys.exit("clock-line.html 找不到 STORES:BEGIN／END 標記")
    new = pat.sub(lambda m: block(), html)
    if "--check" in sys.argv:
        if new != html:
            sys.exit("clock-line.html 的店家表與 tools/stores.json 不一致，請跑 python3 tools/build-line-page.py")
        print("店家表一致")
        return
    open(path, "w", encoding="utf-8").write(new)
    print("已寫入 %d 家店" % len(json.load(open(os.path.join(ROOT, "tools", "stores.json"), encoding="utf-8"))))


if __name__ == "__main__":
    main()
