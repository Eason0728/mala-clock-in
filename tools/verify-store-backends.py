#!/usr/bin/env python3
"""驗證各門市的 Apps Script 後端都有同一套功能。

為什麼需要這支（2026-08-23 的教訓）：
央廚／總部各有一份自己的 `程式碼.js`，改後端時要逐份套補丁。補丁腳本判斷「是否已套用」
時我用了子字串 `'isTrip' in src`，而前一步剛加的 `isTripDay` 就含這個子字串
→ 三份檔案全被誤判成已套用而跳過 → 呼叫端傳了第四個參數但函式簽名沒收
→ 出差照樣扣全勤。而 `node --check` 完全過（JS 多傳參數合法）。
是部署完逐一 grep 簽名才發現的。**這支就是把那次的 grep 變成可重跑的檢查。**

用法：
    cd ~/mala-gas/mala-clock-in && clasp pull      # 每個專案都先 pull
    python3 ~/mala-clock-in/tools/verify-store-backends.py
"""
import os, pathlib, re, sys

# 2026-11-13：Mac mini 的 clasp 專案在 ~/dev/mala-gas，用 GAS_ROOT 指定（預設仍是 ~/mala-gas）
GAS = pathlib.Path(os.environ.get('GAS_ROOT') or (pathlib.Path.home() / 'mala-gas')).expanduser()
STORES = ['mala-clock-in', 'cf-clock-in', 'hq-clock-in', 'mztjs-clock-in', 'mztgf-clock-in', 'mztlzl-clock-in', 'mztmc-clock-in', 'mztrg-clock-in', 'mztwx-clock-in']

# 每家店都必須有的 action（doPost 路由）
ACTIONS = ['clock', 'whoami', 'sync_roster', 'get_roster', 'get_events', 'approve_device',
           'my_recent', 'mgr_day', 'mgr_approve', 'mgr_pending_devices', 'mgr_device_decision',
           'set_shifts', 'mgr_add_employee', 'recent_hires', 'backfill_missing_groups']
# 每家店都必須有的函式
FUNCS = ['handleClock', 'handleMgrDay', 'handleMgrApprove', 'normShiftTime', 'isTripDay',
         'nextEmpId', 'handleSetShifts', 'handleMgrAddEmployee', 'handleRecentHires',
         'computeApprovalStatus', 'pairShifts', 'buildLatestApprovedMap',
         'recomputeApprovalStatusOf', 'backfillMissingPunchGroups', 'statusDiffIsOnlyMissingGroup',
         'breakBlocksFor_', 'unresolvedAttemptCount_',
         # 2026-11-11 B04（該段無打卡算異常）、B34（上班卡之後 16 小時內都算上班中）
         'noPunchDayAbnormal_', 'inStillWorking_', 'openInWorking_', 'markWorkingSeg_',
         'reactXbrandCheck_',   # 2026-11-13 F10：恢復在職擋跨品牌
         'leftCascadeAfter_',   # 2026-11-11 B13：設離職連帶停用別店同一支 LINE 的列（沒套到＝那家店設離職不會通知光復）
         'lateLeadOf_', 'lateLeadMerge_', 'lateLeadRecheck_', 'lateLeadBreakOk_', 'sysLateMin_',   # 2026-11-26 上午整段沒到改算遲到
         'lateLeadReqRows_',   # 2026-11-26 第三輪：每天重算讀申請表（跟核定同一個判斷）
         'lateLeadApprAtMap_',   # 2026-11-26 第三輪之二：每列的主管核定時間（換版時間判斷）
         'lateLeadDayRows_', 'lateLeadGivenOf_',   # 2026-11-26 第六輪：不變式判斷（每天重算用）
         'lateLeadOpenAt_', 'lateLeadDataAt_']   # 第九輪：核定當下還沒下班；第十輪：核定時的資料（夜間不換算法）
# 精確片段：只查函式名會被子字串誤判，這些要比對完整寫法
EXACT = {
    # 2026-11-20 多一個 gapLate 參數（二段班中途離開比照遲到）；沒套到＝那家店核定狀態照舊、待審單不擋
    # 2026-11-26 再多 lateLead（上午整段沒到改算遲到）；沒套到＝那家店 11/1 起的這種日子照舊要 2 張忘打卡單，跟 Mac mini 判得不一樣
    'computeApprovalStatus 有 isTrip＋休息帶＋gapLate＋lateLead 參數': 'hadUnrecordedAttempts, isTrip, breakWindow, gapLate, lateLead, segOff_)',
    '待審單不能核定（打卡後端）':            'const pendBlock = reqPendBlock_(reqRowsAll, String(body.emp_id), date);',
    '考勤第 4 批 A01：放行的單據不符記進核定列': "rawPeriods.length && typeof reqCleanDiffReason_ === 'function' ? reqCleanDiffReason_(body.diff_reason) : '', docFlags);",
    '中途離開比照遲到：只有個人帳號＋二段班才套': 'reqMgrActing_(mgr, body) && reqGapLateDay_(date, body.sched_spans),',
    '中途離開比照遲到：每天重算看原狀態':      "st0.split('、').some(function (x) { return x.indexOf(GAP_LATE_NOTE) === 0; })];",
    '上午整段沒到改算遲到：核定與綁單同一個判斷': 'late_lead: lateLead,',
    '上午整段沒到改算遲到：每天重算不換算法（用核定時的資料重做核定判斷，第十輪）': "const llMode = llRows ? lateLeadRecheck_(date, st0, periods, llRows, String(empId), eventRows, apprAt, casArgs.slice(2)) : 'off';",
    '上午整段沒到改算遲到：不變式（新規則判不過、主線判得過＝照主線，第六輪）': "&& !reqLateLeadKeep_(date, periods, llSegsMs, noPunchBreakWindow(date), lateLeadDayRows_(reqRowsAll, body.emp_id, date), '')) lateLead = false;",
    '上午整段沒到改算遲到：還沒下班照主線（第九輪方案 B）': 'llOpen = lateLead && typeof reqLateLeadOpen_ === \'function\' && reqLateLeadOpen_(punchWithMs, lateLeadDayRows_(reqRowsAll, body.emp_id, date), date);',
    '上午整段沒到改算遲到：不變式的保險（綁單照主線過得了就照主線）': "const bind0 = reqBindCheck_(ss, String(body.emp_id), date, approvedHours, periodsMs, punchMs, noPunchBreakWindow(date), Object.assign({}, bindOpt, { late_lead: false, relaxed_out: rel0 }));",      # 2026-12-02 第 4 批多帶 relaxed_out
    '上午整段沒到改算遲到：每天重算走同一個不變式判斷（核定時的資料）': "if (typeof reqLateLeadKeep_ === 'function' && !reqLateLeadKeep_(date, periods, d.segs, bw, d.ok, '')) return 'off';",
    '上午整段沒到改算遲到：換版前核定的列夜裡照舊（第三輪之二）': "const llAfter = typeof reqLateLeadAfterCutover_ === 'function' && reqLateLeadAfterCutover_(apprAt);",
    '上午整段沒到改算遲到：休息帶設定不完整不套': 'function lateLeadBreakOk_() {',
    # 2027-01-02 休息回來時上班按錯成下班：只換 Requests.js 漏換 程式碼.js＝按錯的卡晚於第二段開始時誤寫「早退N分」、會扣薪 → 兩個檔一定要同一批換
    '休息回來按錯成下班：核定狀態不誤寫早退': "typeof reqWrongKeyStatusSegs_ === 'function' ? reqWrongKeyStatusSegs_(stSegs, reqRowsAll, body.emp_id, date, periods) : stSegs,",
    '休息回來按錯成下班：每天重算同一個判斷': 'const casArgs = [periods, wkFix(punchWithMs),',
    '休息回來按錯成下班：打卡段標記（Requests.js 只認這個，漏換程式碼.js＝整條不啟用）': "if (typeof wrongKeyMark_ === 'function') wrongKeyMark_(segments, paired, evs, dateStr);",
    '休息回來按錯成下班：標記不進版本號（不然換版有先後時核定一直被退「資料有變動」）': "if (s.wk_ok === true) { delete s.wk_ok; marked.push(s); }",
    '休息回來按錯成下班：申請表讀不到就不改狀態': "out.skip = 'req_read_failed'; return out; }",
    '休息回來按錯成下班：核定後打卡或單子變了，每天重算留名單': "out.wrong_key_changed_list = wkChanged; }",
    '出差在假別白名單':                      "'出差'",
    '名冊有 shift_in／shift_out':            "'shift_in', 'shift_out'",
    '名冊有 created_at／created_by':         "'created_at', 'created_by'",
    'CONFIG 有 DEFAULT_SHIFT_IN':            'DEFAULT_SHIFT_IN',
    # 2026-08-23 審查修正批：出差空時段硬擋＋假別白名單外查薪酬表
    '出差沒填時數要擋（2026-10-02 起）':      "error: 'trip_needs_hours'",
    '白名單外查薪酬假別表':                  'function leaveTypeAllowedByPayroll',
    'CONFIG 有 PAYROLL_API':                 'PAYROLL_API',
    # 2026-09-21 少刷一組卡 → 2026-09-29 改「逐段標缺卡」（第N段下班無打卡／第N+1段上班無打卡）。
    # 片段缺任一個，那家店就是沒套到這批。
    '缺卡：常數':                            "const MISSING_GROUP_PREFIX = '第'",
    # 2026-11-10 #96 改寫成一行一個 add(...)，原本比對的那一行已不存在（九家店全部誤報 ✗），2026-11-11 改成現在的寫法。
    '缺卡：逐段標註（前一段下班）':          "add(segMissNote(prevNo, SEG_MISS_OUT));",
    '缺卡：逐段標註（這一段上班）':          "add(segMissNote(inNo[pi], SEG_MISS_IN));",
    '缺卡：列入異常分類':                    "{ key: '段內無打卡', prefixes: [MISSING_GROUP_PREFIX] }",
    '缺卡：回填預設 dry-run':                'body.apply === true',
    '缺卡：休息帶排除':                      'gapExplainedByBreak(maxEnd, o.p.startMs, breakWindow)',
    '缺卡：休息帶由呼叫端算好傳入':          'noPunchBreakWindow(date)',
    # 2026-11-11 B01：休息帶隔開的兩段，午休照樣打卡的人不併（沒套到＝四張卡準時也標早退 300 分）
    '休息帶：核定狀態改用 breakBlocksFor_':   'breakBlocksFor_(sortedP, punchSegments, legacy ? null : breakWindow)',
    # 2026-11-11 B04：整天沒打卡、主管補核定的那天，月表也算異常 1 天（2026-11-01 起）
    '該段無打卡：月表算異常':                'noPunchDayAbnormal_(c.date, rec && rec.status_text)',
    '該段無打卡：生效日':                    "const NO_PUNCH_ABNORMAL_FROM = '2026-11-01'",
    # 2026-11-11 B34：上班卡之後 16 小時內都算上班中（沒套到＝跨夜班過了午夜就被標下班忘刷卡）
    '上班中：月表看 16 小時':                'if (d === todayStr || openInWorking_(paired, e)) {',
    '上班中：核定狀態不標忘刷':              'add(c.working ? WORKING_NOTE : (multi ? segMissNote(outNo[pi], SEG_FORGOT_OUT)',
    '上班中：每日重算會回頭改':              'statusText.indexOf(WORKING_NOTE) === -1) return;',
}

# 各店 Requests.js 必須有的精確片段（2026-11-26 驗收第 4 項：只換 程式碼.js、漏換 Requests.js 時，上午整段沒到改算遲到會靜默不啟用）
REQ_EXACT = {
    '休息回來按錯成下班：共用判斷（2027-01-02）': 'function reqWrongKeyHits_(cards, breaks) {',
    '休息回來按錯成下班：回來要在當天、休息滿 30 分': 'var fits = e < d0 + D && e - s - inBand(s, e, x.d) >= REQ_STRICT_DIFF_MIN * M;',
    '休息回來按錯成下班：只認打卡端的標記': 'n.virtual || n.ok !== true ||',
    '休息回來按錯成下班：之後又補按到上班就照舊（⑥）': "return c.type === 'in' && !c.virtual && c.t < d0 + D; })) continue;      // ⑥",
    '休息回來按錯成下班：收不下時講得出原因':  'function reqWrongKeyWhy_(c, date, out, inn, other) {',
    '休息回來按錯成下班：叫人做的事先試過才講':  'function reqWrongKeyTry_(c, date, b, out, back) {',
    '休息回來按錯成下班：核定狀態用的打卡段':  'function reqWrongKeyStatusSegs_(segs, rows, empId, date, periods) {',
    '上午整段沒到改算遲到：生效日常數':       "var REQ_LATE_LEAD_FROM_ = '2026-11-01';",
    # 換版時間（2026-11-26 第三輪之二）：＝九店換版那一晚的 01:00；換版改期要跟 Requests.gs 那一行一起改（bughunt-t02 拿這裡對 repo 的 Requests.gs）
    '上午整段沒到改算遲到：換版時間常數':     "var REQ_LATE_LEAD_CUTOVER_ = '2026-11-30T01:00:00+08:00';",
    '上午整段沒到改算遲到：換版時間判斷':     'function reqLateLeadAfterCutover_(enteredAt) {',
    '上午整段沒到改算遲到：不變式判斷（第六輪）': 'function reqLateLeadKeep_(date, periods, segs, breakWindow, okRows, lateMin) {',
    '上午整段沒到改算遲到：不變式那兩條（第六輪）': 'function reqLateLeadCoreOk_(date, periods, segs, breakWindow, okRows, lateMin, lateLead) {',
    '上午整段沒到改算遲到：判斷入口':         'function reqLateLeadOn_(rows, empId, date, periods, segs, breakWindow) {',
    '上午整段沒到改算遲到：還沒下班的判斷（第九輪方案 B，不看現在時間）': 'function reqLateLeadOpen_(segs, okRows, date) {',
    '上午整段沒到改算遲到：新規則路徑不看上班中（第九輪）': 'function reqLateLeadSegs_(segs) {',
    '上午整段沒到改算遲到：忘打卡單優先':     'return !!ll && !reqLeadMissForm_(rows, empId, date, ll.lead);',
    '上午整段沒到改算遲到：綁單用其餘段':     "var lead = opt.late_lead === true && typeof lateLeadOf_ === 'function' ? lateLeadOf_(periods, segs || [], breakWindow) : null;",
    '上午整段沒到改算遲到：缺卡張數用其餘段': 'var miss = bindOn ? reqBindMissCards_(bindPeriods, reqWorkingSegs_(segs, date), breakWindow) : 0;',
    '上午整段沒到改算遲到：核定比打卡多帶前導段': 'reqGapLateMs_(date, bindPeriods, segsMiss, opt.sched_spans, breakWindow, ok), leadMs) : null;',
    '上午整段沒到改算遲到：reqOverCreditMin_ 收前導段分鐘': 'function reqOverCreditMin_(periods, segs, breakWindow, lateGiven, backs, starts, gapMs, leadMs) {',
    # 2026-12-02 考勤第 4 批：只換 程式碼.js 漏換 Requests.js＝程式碼.js 叫不到這幾支（typeof 防住、不放寬），Mac mini 與 Google 判得不一樣
    '考勤第 4 批：放寬開關的讀法':           'function reqRelaxOn_(key) {',
    '考勤第 4 批 A01：可先放行的規則':       "var REQ_RELAX_RULES_ = ['ot_slot', 'ot_in_sched', 'ot_excess'];",
}

# 各店專屬設定：CONFIG 的不打卡休息帶必須與 tools/build-store-pages.py 的 mgr_break 一致。
# 只改一邊＝核定頁照樣挖缺口、後端卻把那個缺口當漏刷（或反過來，真的漏刷抓不到）。
STORE_BREAK = {
    'mala-clock-in':  ('', ''),            # 光復：排班浮動，沒有固定不打卡休息
    'cf-clock-in':    ('12:00', '13:00'),  # 央廚：規定中午休息不打卡
    'hq-clock-in':    ('14:00', '15:00'),  # 總部：2026-11-09 Eason 定案 14:00–15:00 休息不打卡（畫面在營運系統，所以 build-store-pages 沒有 mgr_break）
    'mztjs-clock-in': ('', ''),            # 金山：Eason 2026-09-08 指定不設
    'mztgf-clock-in': ('', ''),            # 墨竹亭光復：2026-09-30 同金山不設
    'mztlzl-clock-in': ('', ''),           # 墨竹亭六張犁：2026-10-09 同金山不設
    'mztmc-clock-in': ('', ''),            # 墨竹亭台中美村：2026-10-29 同金山不設
    'mztrg-clock-in': ('', ''),            # 墨竹亭內湖瑞光：2026-11-01 同金山不設
    'mztwx-clock-in': ('', ''),            # 墨竹亭台中文心：2026-11-04 同金山不設
}

import json


EXTRA_LOGIC = [   # 有額外打卡點的店，程式碼.js 必須有這兩段（Code.gs handleClock 與 clockExtraPoints_）
    'function clockExtraPoints_() {',
    "(typeof clockExtraPoints_ === 'function' ? clockExtraPoints_() : []).forEach(function (p) {",
]


def _same_points(a, b):
    """兩份額外點清單一樣：點數、順序、name、radius_m 相同，座標差 1e-9 內。"""
    if not isinstance(a, list) or not isinstance(b, list) or len(a) != len(b):
        return False
    for x, y in zip(a, b):
        if not isinstance(x, dict) or not isinstance(y, dict):
            return False
        if x.get('name') != y.get('name') or x.get('radius_m') != y.get('radius_m'):
            return False
        for k in ('lat', 'lng'):
            if not isinstance(x.get(k), (int, float)) or not isinstance(y.get(k), (int, float)) or abs(x[k] - y[k]) > 1e-9:
                return False
    return True


def extra_points_problems(src, want):
    """回傳問題清單（只有說明、不含座標值）。want＝stores.json 那家店的 extra_points（沒有＝None）。"""
    lines = [m_.group(1) for m_ in re.finditer(r'^\s*EXTRA_POINTS:\s*(.*?)\s*,?\s*(?://.*)?$', src, re.M)]
    if not want:
        if lines and lines[0].strip() != '[]':
            return ['程式碼.js 有 EXTRA_POINTS，tools/stores.json 這家店沒有 extra_points']
        return []
    probs = []
    if not lines:
        probs.append(f'tools/stores.json 有 {len(want)} 個額外打卡點，程式碼.js 沒有 EXTRA_POINTS（用 tools/set-extra-points.py 加）')
    elif len(lines) > 1:
        probs.append('程式碼.js 有兩行以上 EXTRA_POINTS')
    else:
        try:
            got = json.loads(lines[0])
        except ValueError:
            got = None
            probs.append('程式碼.js 的 EXTRA_POINTS 不是單行 JSON（用 tools/set-extra-points.py 重寫）')
        if got is not None and not _same_points(got, want):
            probs.append('程式碼.js 的 EXTRA_POINTS 與 tools/stores.json 的 extra_points 不一致')
    miss = [x for x in EXTRA_LOGIC if x not in src]
    if miss:
        probs.append('有額外打卡點但程式碼.js 是舊判定（缺 clockExtraPoints_），要先換新版 程式碼.js')
    return probs


STORES_JSON = {x['gas_dir']: x for x in json.loads(
    (pathlib.Path(__file__).parent / 'stores.json').read_text(encoding='utf-8'))}

bad = 0
for st in STORES:
    f = GAS / st / '程式碼.js'
    if not f.exists():
        print(f'✗ {st}：找不到 {f}'); bad += 1; continue
    src = f.read_text(encoding='utf-8')
    miss_a = [a for a in ACTIONS if not re.search(rf'^\s*{a}:', src, re.M)]
    miss_f = [x for x in FUNCS if f'function {x}' not in src]
    miss_e = [k for k, v in EXACT.items() if v not in src]
    ok = not (miss_a or miss_f or miss_e)
    msgs = []
    if miss_a: msgs.append(f'    缺 action：{"、".join(miss_a)}')
    if miss_f: msgs.append(f'    缺函式：{"、".join(miss_f)}')
    if miss_e: msgs.append(f'    缺片段：{"、".join(miss_e)}')
    want_bs, want_be = STORE_BREAK.get(st, ('', ''))
    for key, want in (('NO_PUNCH_BREAK_START', want_bs), ('NO_PUNCH_BREAK_END', want_be)):
        m = re.search(rf"^\s*{key}: '([^']*)'", src, re.M)
        got = m.group(1) if m else None
        if got != want:
            msgs.append(f'    ⚠ {key} ＝ {got!r}，應為 {want!r}'
                  f'（要與 build-store-pages.py 的 mgr_break 一致）'); ok = False

    # 2026-10-08：座標／半徑必須與 tools/stores.json（LINE 打卡頁挑店用的正本）一致，
    # 否則頁面挑到 A 店、A 店後端卻判超出範圍（或反過來）。
    sj = STORES_JSON.get(st)
    if sj is None:
        msgs.append('    ⚠ tools/stores.json 沒有這家店'); ok = False
    else:
        for key, want in (('STORE_LAT', sj['lat']), ('STORE_LNG', sj['lng']), ('RADIUS_M', sj['radius_m'])):
            m = re.search(rf'^\s*{key}: (-?[0-9.]+)', src, re.M)
            got = float(m.group(1)) if m else None
            if got is None or abs(got - float(want)) > 1e-9:
                msgs.append(f'    ⚠ {key} ＝ {got}，tools/stores.json 是 {want}'); ok = False
        # 2026-12-03 額外打卡點：CONFIG.EXTRA_POINTS 要與 stores.json 的 extra_points 逐點一致（只說哪裡不一致，不印座標）；
        # 有額外點的店，程式碼.js 一定要有新判定，不然設定寫了也不會生效（頁面挑到、後端擋）。沒有額外點的店兩邊都不寫＝照舊。
        for m_ in extra_points_problems(src, sj.get('extra_points')):
            msgs.append('    ⚠ ' + m_); ok = False

    # Requests.js（2026-11-26）：跟 程式碼.js 要同一批換，缺片段＝那家店新規則靜默不啟用
    rf = GAS / st / 'Requests.js'
    if not rf.exists():
        msgs.append(f'    ⚠ 找不到 {rf.name}'); ok = False
    else:
        rsrc = rf.read_text(encoding='utf-8')
        miss_r = [k for k, v in REQ_EXACT.items() if v not in rsrc]
        if miss_r: msgs.append(f'    缺 Requests.js 片段：{"、".join(miss_r)}'); ok = False

    # 機敏值必須是真值不是佔位符（覆蓋錯會把正式金鑰洗掉）
    if 'PASTE_' in src:
        msgs.append('    ⚠ 有 PASTE_ 佔位符——這份檔案不能推上去，會洗掉正式金鑰'); ok = False
    print(f'{"✓" if ok else "✗"} {st}')
    for m_ in msgs: print(m_)
    if not ok: bad += 1

# 2026-10-08 方案 C：光復 LineHubConfig.js（綁定、webhook 用）的店家表必須與 tools/stores.json（打卡畫面挑店用）一致，
# 否則畫面挑 A 店、光復綁到 B 店。只印店代碼與欄位名，不印內容（檔案含試算表 ID 與機器人 token）。
cfg_file = GAS / 'mala-clock-in' / 'LineHubConfig.js'
if cfg_file.exists():
    src = cfg_file.read_text(encoding='utf-8')
    m = re.search(r'var LINE_HUB_STORES_CONFIG = (\[.*?\]);', src, re.S)
    hub = {x['code']: x for x in json.loads(m.group(1))} if m else None
    probs = []
    if hub is None:
        probs.append('讀不到 LINE_HUB_STORES_CONFIG')
    else:
        sj_by_code = {x['code']: x for x in STORES_JSON.values()}
        for code in sorted(set(sj_by_code) | set(hub)):
            if code not in hub or code not in sj_by_code:
                probs.append(f'店代碼 {code!r} 只在一邊'); continue
            for k in ('name', 'api', 'lat', 'lng', 'radius_m'):
                if hub[code].get(k) != sj_by_code[code].get(k):
                    probs.append(f'{code or "光復"} 的 {k} 不一致')
            # 2026-12-03 額外打卡點：兩邊都沒有＝照舊；有一邊有就要逐點一致（不印座標）
            ha, sa = hub[code].get('extra_points'), sj_by_code[code].get('extra_points')
            if (ha or sa) and not _same_points(ha or [], sa or []):
                probs.append(f'{code or "光復"} 的 extra_points 不一致')
        # 有任何一家帶額外打卡點：光復 LineHub.js 要是認得額外點的版本，不然綁定時在額外點會被說「不在範圍」
        if any(x.get('extra_points') for x in hub.values()):
            lh = GAS / 'mala-clock-in' / 'LineHub.js'
            if not lh.exists() or 'function lineHubExtraPoints_(s) {' not in lh.read_text(encoding='utf-8'):
                probs.append('LineHubConfig.js 有 extra_points，但光復 LineHub.js 是舊版（缺 lineHubExtraPoints_）')
    print(('✓' if not probs else '✗') + ' LineHubConfig.js 店家表與 tools/stores.json')
    for x in probs: print('    ⚠ ' + x)
    if probs: bad += 1
else:
    print('－ 沒有 ~/mala-gas/mala-clock-in/LineHubConfig.js，略過店家表比對')

print('\n' + ('✅ 各門市後端功能一致' if bad == 0 else f'❌ {bad} 家有問題'))
sys.exit(1 if bad else 0)
