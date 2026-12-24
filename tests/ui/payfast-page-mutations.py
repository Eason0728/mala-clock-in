# 薪資快速通道 C1-4「逐道拿掉防線會紅」（2026-12-17）：把 payroll.html 的每一道防線各拿掉一次（單道），
# 複本放在自己新建的暫存資料夾，用 E2E_ROOT 指給 tests/ui/payfast-page-e2e.py 跑相關情境（Chromium、1280 寬），預期都要有紅燈；
# 有「雙重防線」（兩道守同一件事）的，單拿一道不會紅，兩道一起拿才會紅，列在 PAIRS。
# 用法（repo 根目錄）：/usr/bin/python3 tests/ui/payfast-page-mutations.py [編號,編號…]
#   MUT_TMP＝暫存資料夾（預設 /tmp 下新建一個，跑完只刪那一個）。不碰正式檔案。
import os, shutil, subprocess, sys, tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
E2E = os.path.join(os.path.dirname(__file__), 'payfast-page-e2e.py')
SRC = open(os.path.join(ROOT, 'payroll.html'), encoding='utf-8').read()

# (編號, 說明, [(舊字串, 新字串)…], 預期會紅的情境)
M = [
 ('M01', 'readBusy 不認先算狀態（存檔鈕第一層擋）', [("||(typeof PV!=='undefined'&&PV)); }   // PV＝", "); }   // PV＝")], 'S9'),
 ('M02', 'loadingStop 被擋時不講先算的原因（只說讀取中）', [("toast((typeof PV!=='undefined'&&PV)?PV_MSG:'讀取中…',true)", "toast('讀取中…',true)")], 'S8,S9'),
 ('M03', 'readExportStop 不認先算狀態（匯出、列印）', [("  if(typeof PV!=='undefined'&&PV){ toast(PV_MSG,true); return true; }   // 先算的數字還沒被 Google 確認：不匯出、不列印（先算先顯示，2026-12-17）", "")], 'S9'),
 ('M04', 'post 最低一層不擋', [("if(typeof PV!=='undefined'&&PV&&typeof pvBlocks==='function'&&pvBlocks(action)){", "if(false){")], 'S9'),
 ('M05', '出勤匯出／列印／操作紀錄匯出不擋先算狀態', [("if(typeof pvStop==='function'&&pvStop()) return;   // 先算的數字還沒被 Google 確認：不匯出\n", ""), ("if(typeof pvStop==='function'&&pvStop()) return;   // 同上：不列印\n", ""), ("if(typeof pvStop==='function'&&pvStop()) return;   // 同上：不匯出\n", "")], 'S9'),
 ('M06', 'elecBtns 先算中不停用鎖定、重新計算鈕', [("if(lb) lb.disabled=true; if(cb) cb.disabled=true; } }", "} }")], 'S1'),
 ('M07', '列印樣式：先算中整頁不印拿掉', [("html.pay-preview body{display:none!important}}", "html.pay-preview body{}}")], 'S9'),
 ('M08', '切門市不還原先算的數字', [("  if(typeof pvCancel==='function') pvCancel(true);   // 畫面上若是先算的數字", "  // pvCancel removed   // 畫面上若是先算的數字")], 'S7'),
 ('M09', '切月份不還原先算的數字', [("  if(typeof pvCancel==='function') pvCancel(true);   // 同切門市", "  // pvCancel removed   // 同切門市")], 'S6'),
 ('M10', '關頁／上一頁快取還原不清先算的數字', [("window.addEventListener('pagehide',()=>{ try{ pvCancel(true); }catch(e){} });", ""), ("if(e&&e.persisted){ try{ pvCancel(true); }catch(err){} }", "")], 'S10'),
 ('M12', '不核對來源（任何視窗、任何網址的先算結果都收）', [("if(!EMBED||e.source!==window.parent||e.origin!==DZY_ORIGIN) return;\n  const d=e.data; if(!d||d.type!=='dzy-payroll-preview'", "if(!EMBED) return;\n  const d=e.data; if(!d||d.type!=='dzy-payroll-preview'")], 'U'),
 ('M14', '先算結果不看月份', [("if(res.ym!==undefined&&String(res.ym)!==ym()) return;", "")], 'S5b'),
 ('M15', '先算結果不看單位', [("if(res.store!==undefined&&wsKey(res.store)!==wsKey(STORE)) return;", "")], 'S5b'),
 ('M16', '先算結果沒有資料時間也收', [("const t=Date.parse(dataAt); if(typeof dataAt!=='string'||!isFinite(t)) return;", "const t=Date.parse(dataAt)||Date.now();")], 'S5b'),
 ('M17', '先算結果不看成功與否／有沒有 results', [("if(!res||typeof res!=='object'||res.ok!==true||!Array.isArray(res.results)) return;", "if(!res||typeof res!=='object') return;")], 'S5b'),
 ('M18', '已經有一份在顯示還收第二份', [("if(PVH!==h||h.ended||(h.voidFor&&h.voidFor===h.id)||PV) return;", "if(PVH!==h||h.ended||(h.voidFor&&h.voidFor===h.id)) return;")], 'S5b'),
 ('M19', 'Google 失敗時不還原先算的數字', [("  if(d) pvRestore(d);   // 沒套用 Google 的結果", "  // restore removed   // 沒套用 Google 的結果")], 'S3,S4,S13'),
 ('M20', 'Google 失敗時不通知管理系統丟掉預覽', [("  if(h.recv&&!ok) pvDropSend(h);", "")], 'S3,S4,S12,S13'),
 ('M21', 'Google 不同時不提示數字已更新', [("      if(df){   // 字串 3", "      if(false){   // 字串 3")], 'S2'),
 ('M22', '比對永遠說相同', [("  return (n||flags)?{n,names,flags}:null;", "  return null;")], 'S2'),
 ('M23', 'Google 失敗時不顯示「沒有確認成功」', [("  if(d&&!ok) pvNote('fail',", "  if(false) pvNote('fail',")], 'S3,S4,S13'),
 ('M24', '先算中橫條不顯示', [("  if(PV) h='這是先算好的數字", "  if(false) h='這是先算好的數字")], 'S1'),
 ('M25', 'Google 回來後先算的橫條不收', [("function pvTake(h){ if(!PV||PV.h!==h) return null; const d=PV; PV=null; return d; }", "function pvTake(h){ if(!PV||PV.h!==h) return null; const d=PV; return d; }")], 'S1,S2'),
 ('M26', '重算不帶 preview:1（頁面沒有發起先算）', [("msg.preview=1;", "")], 'S1'),
 ('M27', '先算的結果進 localStorage', [("PV={h,key:h.key,snap,prev:res,at:t};", "PV={h,key:h.key,snap,prev:res,at:t}; try{ localStorage.setItem('pv_last',JSON.stringify(res)); }catch(e){}")], 'S11'),
 ('M28', '先算的結果印進 console', [("PV={h,key:h.key,snap,prev:res,at:t};", "PV={h,key:h.key,snap,prev:res,at:t}; console.log(JSON.stringify(res));")], 'S11'),
 ('M29', '被擋回系統忙碌時不收預覽', [("    if(pv&&typeof pvAbandon==='function') pvAbandon(pv);", "")], 'S12'),
 ('M30', 'doCalc 例外／任何出口不收尾', [("finally { pvDone(false); setBusy(false); }", "finally { setBusy(false); }")], 'U'),
 ('M31', '收到 preview_void 不處理', [("try{ if(typeof pvVoid==='function') pvVoid(pv0); }", "try{ }")], 'S13'),
 ('M32', 'preview_void 處理時不還原先算的數字', [("PV=null; pvRestore(d); pvNote('fail','Google 沒有確認成功，先算的數字已經清掉，畫面回到按重新計算之前。請再按一次「重新計算」。'); pvBarRender(); }   // 字串 4（同失敗）", "PV=null; }")], 'S13'),
 ('M33', 'preview_void 處理時不通知平台放開', [("  pvDropSend(h);\n}\n/** 切門市、切月份、關頁", "}\n/** 切門市、切月份、關頁")], 'S13'),
 ('M34', 'void 之後同一請求的先算還會收', [("||(h.voidFor&&h.voidFor===h.id)||PV) return;", "||PV) return;")], 'S13'),
 ('M35', '舊版平台沒有 void 時，失敗回應也不放開（不送 drop）', [("  if(h.recv&&!ok) pvDropSend(h);", ""), ("  pvDropSend(h);\n}\n/** 切門市、切月份、關頁", "}\n/** 切門市、切月份、關頁")], 'S13'),
 ('M36', 'preview_void 收到時不核對登記（任何 id 都處理）', [("const pv0=BR_PV[d.id]; if(!pv0||pv0.id!==d.id) return;", "const pv0=BR_PV[d.id]||{id:d.id,recv:true}; if(!pv0) return;")], 'U'),
 ('M37', '比對不看逐項費率（總額相同、只有費率不同就不提示）', [("r:pvNorm(x&&x.rate),", "")], 'S14'),
 ('M38', '比對不看扣項明細（扣項總額相同、只有拆法不同就不提示）', [(" o.ded=((r&&r.ded)||[]).map(it);", "")], 'S14'),
 ('M39', '同 M37，單元測試守（不開瀏覽器）', [("r:pvNorm(x&&x.rate),", "")], 'U'),
 ('M40', '同 M38，單元測試守（不開瀏覽器）', [(" o.ded=((r&&r.ded)||[]).map(it);", "")], 'U'),
]
# 雙重防線：單拿一道不會紅（另一道接手），兩道一起拿才紅（M11、M13 就是這種，併進 P02）
PAIRS = [
 ('P01', '先算結果「切走後才到」：頁面六道（pvCancel 清 PVH、店月核對、月資料在讀、覆蓋層、回應月份、回應單位）一起拿', [("PVH=null; pvNoteClear();\n  if(!PV)", "pvNoteClear();\n  if(!PV)"), ("if(h.key!==STORE+'|'+ym()) return;   // 切走了", ""), ("||LOAD_INFLIGHT||BOOT_BUSY||(typeof OV_ON!=='undefined'&&OV_ON)||", "||BOOT_BUSY||"), ("if(res.ym!==undefined&&String(res.ym)!==ym()) return;", ""), ("if(res.store!==undefined&&wsKey(res.store)!==wsKey(STORE)) return;", "")], 'S6'),
 ('P02', '先算比 Google 晚到：頁面四道（BR_WAIT 核對、結果回來時清登記、不是最新請求、請求已結束）一起拿', [("const pv=BR_PV[d.id]; if(!pv||!BR_WAIT[d.id]||pv.id!==d.id) return;", "const pv=BR_PV[d.id]; if(!pv||pv.id!==d.id) return;"), ("BR_WAIT[id]=r=>{ clearTimeout(t); delete BR_PV[id]; resolve(r); };", "BR_WAIT[id]=r=>{ clearTimeout(t); resolve(r); };"), ("if(PVH!==h||h.ended||(h.voidFor&&h.voidFor===h.id)||PV) return;", "if((h.voidFor&&h.voidFor===h.id)||PV) return;")], 'S5'),
]

# 窮舉測試（payfast-page-exhaust.py）自己也要抓得到：拿掉這幾道防線，窮舉測試要紅（跑得久，每道約 3–4 分鐘，Chromium）
XM = [('X-' + m[0], m[1] + '（窮舉測試要紅）', m[2], 'X') for m in M if m[0] in ('M01', 'M03', 'M04', 'M05', 'M06', 'M07')]

def run(mid, desc, edits, only):
    d = tempfile.mkdtemp(prefix='payfast-mut-', dir=TMP)
    try:
        s = SRC
        for old, new in edits:
            if old not in s: return mid, desc, 'SKIP(找不到要改的字)', None
            s = s.replace(old, new, 1)
        open(os.path.join(d, 'payroll.html'), 'w', encoding='utf-8').write(s)
        for n in ('assets',):
            if os.path.exists(os.path.join(ROOT, n)): os.symlink(os.path.join(ROOT, n), os.path.join(d, n))
        if only == 'U':   # 單元測試守的（不開瀏覽器）
            env = dict(os.environ, PAY_HTML_ROOT=d)
            p = subprocess.run(['node', os.path.join(ROOT, 'tests', 'payfast-page.test.js')], env=env, capture_output=True, text=True, timeout=300)
            reds = [l for l in p.stdout.splitlines() if l.startswith('✗')]
            return mid, desc, ('紅 %d 項（單元測試）' % len(reds)) if p.returncode != 0 else '沒變紅！', reds[:2]
        if only == 'X':   # 窮舉測試（先算中、Chromium）
            env = dict(os.environ, E2E_ROOT=d, E2E_BROWSERS='chromium', EX_PHASES='preview', EX_TOTAL_S='600', EX_PDF_DIR=os.path.join(d, 'pdf'))
            p = subprocess.run([sys.executable, os.path.join(os.path.dirname(__file__), 'payfast-page-exhaust.py')], env=env, capture_output=True, text=True, timeout=900)
            reds = [l for l in p.stdout.splitlines() if l.startswith('✗')]
            return mid, desc, ('紅 %d 項' % len(reds)) if p.returncode != 0 else '沒變紅！', reds[:2]
        env = dict(os.environ, E2E_ROOT=d, E2E_BROWSERS='chromium', E2E_WIDTHS='1280', E2E_ONLY=only)
        p = subprocess.run([sys.executable, E2E], env=env, capture_output=True, text=True, timeout=900)
        reds = [l for l in p.stdout.splitlines() if l.startswith('✗')]
        return mid, desc, ('紅 %d 項' % len(reds)) if p.returncode != 0 else '沒變紅！', reds[:2]
    finally:
        shutil.rmtree(d, ignore_errors=True)

if __name__ == '__main__':
    want = set((sys.argv[1] if len(sys.argv) > 1 else '').split(',')) - {''}
    TMP = os.environ.get('MUT_TMP') or tempfile.mkdtemp(prefix='payfast-mut-root-')
    own = not os.environ.get('MUT_TMP')
    bad = 0
    try:
        for mid, desc, edits, only in M + PAIRS + XM:
            if want and mid not in want: continue
            r = run(mid, desc, edits, only)
            print('%s %s → %s %s' % (r[0], r[1], r[2], ('｜' + r[3][0][:90]) if r[3] else ''), flush=True)
            if not str(r[2]).startswith('紅'): bad += 1
    finally:
        if own: shutil.rmtree(TMP, ignore_errors=True)
    print('\n%s' % ('✅ 每一道拿掉都會紅' if not bad else '❌ %d 道拿掉沒變紅（或找不到要改的字）' % bad))
    sys.exit(1 if bad else 0)
