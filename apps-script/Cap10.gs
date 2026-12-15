/* ══ 單日滿 10 小時：系統收卡並鎖住（2026-11-14 Eason 開工確認 A＋D；第 3 題「系統代打卡不算忘刷」，其他照推薦）══
   開工確認頁：https://claude.ai/artifact/38BQP8Q9Wg3VQzieX18o1Z
   - 同一天（段落歸上班卡那天，跨夜算開始那天）打卡累計滿 10 小時還沒下班 → 系統在「剛好滿 10 小時那一刻」寫一張下班卡
     （type out、status ok、device_id system、source system_cap），從那張卡起 11 小時內上班、下班都不能打。
   - 累計＝完整段（16 小時內配成對）＋正在上班那段＋「缺一張卡」用班表補出來的段。補不出來的孤單卡不算時數（寧可少算、不誤鎖）。
     班表補：孤單上班卡找開始時間差 2 小時內的班表時段、用它的結束；孤單下班卡找結束時間差 2 小時內的、用它的開始。只補本店的卡。
   - 跨店：照 Rest.gs 讀別家店同名在職同仁的打卡（restPeerEvents_）。正在上班那段在別家店＝那家店寫卡，這裡只擋。
   - 系統卡 status ok：配對、月表照常把那段收在第 10 小時，不算下班忘刷卡（Eason 第 3 題）。
   - 寫卡時機：①每 15 分鐘觸發器 capSweep（cap_set 開時才建）②同仁開打卡頁或按打卡的當下，所以觸發器晚一點也不會讓人多打。
   - 當天已經打滿 10 小時（自己打了下班卡）也不能再打上班卡。
   - 央廚、總部中午休息不打卡（CONFIG.NO_PUNCH_BREAK_START／END）：本店的段落扣掉休息時段再算，跟核定比對打卡時數同一套（2026-11-14 試算抓到：不扣的話做 9 小時就被收卡）。
     2026-11-23 起別家店（央廚、總部）的段落與假單也扣那家店的休息（CAP_PEER_BRK_；Codex 擋項二：原本一般門市把央廚 08–14 算 6 小時）。
   - 2026-11-23 Eason 新定義（取代 11/14「班別有輸入休息的分鐘數，也要自動扣除」）：
     「當日出勤滿十小時是有打卡的時數＋假單時數＋出差。如果班表是像央廚或總部有固定休息一小時不列入打卡就要扣除，其餘門市單位則不扣除班表的休息時間。」
     ①其他店不再扣班表休息（capDed_ 拿掉）；②加上這一天**已核准**的請假單、出差單（requests 分頁，本店工號＋別家店同名在職）；
     ③有時段的單跟打卡時段、跟前面已算過的單重疊的部分不重複算，本店的單再扣不打卡休息時段，最多算單上時數；只填時數的單照時數全算；
     ④「滿 10」含剛好 10 小時。
     ⑤即時收卡、擋上班卡只算「有時段」的單（2026-11-23 主管確認）：只填時數、沒有時段的單不知道跟打卡重不重疊，
       不計入即時收卡、也不會因此擋上班卡，只進事後的通知與清單。
       上班中才核准的單不當場收卡（CAP_LIVE_LATE_OK，預設可改、待主管決定）。
       當天還沒有任何打卡時數的人，不會因為假單被擋上班卡；假單本身就 ≥ 10 小時（資料異常，例如同一趟出差兩家店各核一次）不拿來即時收卡；
       同一筆假兩個管道各建一張且時段相同＝重疊部分只算一次。
     ⑥同一段上班只會有一張系統下班卡：寫之前看這段上班（最後一張上班卡之後）有沒有別處寫好的系統卡或本人的下班卡，有就不寫（capWrite_）。
     ⑦15 分鐘緩衝（2026-11-23 主管定 A）：每張卡各自取整到 15 分——上班卡往後進位、下班卡往前捨去到 :00／:15／:30／:45 再相減，
       跟核定頁「參考時數」同一支（Code.gs approvedHoursOfShift）；正在上班那段算到「現在」往前捨去；取整後滿 10 小時才收卡，
       系統卡寫在第一個滿 10 的刻度上（例 08:56:17–14:32:46、17:25:58 上班 → 5.5＋4.5，22:00 收；原始秒數是 21:49:29）。不需要班表。
       已知：22:00–22:14 按下班的人，按下去那一刻已滿 10，會寫 22:00 的系統卡、本人那張下班卡不收（核定一樣 10 小時、同段只有一張卡）。
       「你今天已經上班 X 小時」的 X 顯示取整後的時數（小數兩位，例 9.75）。
     設計與試算：~/加盟名單平台/_brain_out/cap10-newdef/design.md、buffer15.md
   - 總開關：指令碼屬性 REST_CAP_ON 恰為 '1'。任何一步出錯一律不擋、不寫（不能讓打卡因為這道檢查壞掉）。
   - 2026-11-24 主管定案「做系統主動代記」「可以，照算忘刷」（班表寬限，設計 docs/cap10-newdef/sched-grace.md）：
     REST_CAP_ON 恰為 '2'＝收卡照開＋這條規則；其他任何值＝跟 '1'／關著完全一樣（'2' 以外的路徑逐位元組不變）。
     ①只管「系統主動代記」：定時掃描 capSweep、開打卡頁（liff_status）兩條路，在「滿 10 小時那一刻（第一個滿 10 的 15 分刻度）
       比當天班表最後一段的下班時間晚超過 30 分鐘」時不寫系統卡、不鎖（當成忘刷下班，同仁走忘打卡單）。剛好晚 30 分照舊代記。
     ②本人按下班：照舊（寫在滿 10 那一刻、回 cap_locked）。③本人按上班（LINE、舊 liff_clock、舊連結 clock.html 同一支 capBlock_）
       而前一段開著、已滿 10、又符合①：不寫、放行這次上班（前一段照既有流程變「下班忘刷卡」）。不符合①照舊。
     ④班表：本店、本人工號（capSchedEnd_），兩段／三段取最後一段的下班，跨午夜照實際結束時刻；
       日期：上班卡落在「前一天班表最後一段跨過午夜、還沒到那段下班」→ 用前一天那段，否則用上班卡那天（2026-11-23 審查第一輪）；
       只認上班格（t＝W）；讀不到、沒排、例假、休息日、請假、國定假日、格式怪、上班卡比那天班表下班還晚 → 一律照舊代記。
     ⑤只適用「姓名只在本店名冊在職」的同仁、而且正在上班那段在本店（2026-11-23 主管定案「排除跨店的人」，capGraceSingle_）：
       姓名在兩家以上門市名冊在職、別家店名冊讀不到或是空的、那段在別家店 → 整段照 38d0340（不論開關、不論哪個入口）。
       2026-12-15 主管「照建議改」推翻這一條（多店寬限，程式常數 CAP_GRACE_MULTI_ON＝true、只在 '2'；常數 false＝上面照舊）：兩家以上名冊在職、每家至多一筆、
       本店沒排就讀他在別家店身分的班——見下方「兩家以上名冊在職的人」一節與 docs/cap10-newdef/sched-grace-multi.md。
       取整、休息、假單全部不動。寬限用的班表另有「店＋期」快取（capGraceSched_，5 分鐘，內容壞一律重讀）；2026-11-25 起補缺卡也用這套、快取另開命名空間 capfl1:（整表快取 capSchedPub_ 拿掉）。
   - 2026-11-24 跨店補時（主管「現行版本就有的跨店時數漏算。繼續做」，設計 docs/cap10-newdef/peer-fill.md）：REST_CAP_ON '3'＝收卡＋跨店補時、'4'＝再加班表寬限；
     別家店那段缺卡也用那家店的班表補（capMakeFillAll_）；只在本店那段／沒在上班時用（capFillPick_），別家店那段照 38d0340。'1'／'2' 不變。
     屬性用 REST_CAP_ON 的值（而不是新屬性）：mini 擋卡引擎的屬性只來自 relay_pull（RelayG.gs 的白名單 RELAYG_PROPS_＋CAP8_REST_ON 等幾個特例），新屬性不先加進白名單 mini 就看不到、兩邊會判得不一樣；這裡借用 REST_CAP_ON 的值是當時白名單沒有空位的做法。（2026-12-09 更正：原寫「只拉那三個屬性」已過時，白名單現有 22 個鍵。）
   - 2026-12-03 休息日／例假 8 小時（主管「排定休假加班的人在出勤時間第八個小時系統自動鎖卡（比照現行10小時）」
     「實際工時滿 8 小時（扣休息）」「班表還沒排、或系統讀不到班表時，不要鎖」；國定假日改定「國定假日是同正常出勤」＝10；設計 ~/加盟名單平台/_brain_out/cap8-1203/progress.md）：
     獨立開關 CAP8_REST_ON 恰為 '1' 才開（其他值、沒設＝關，關著跟改版前逐位元組相同）；mini 經 RELAYG_PROPS_ 拿到同一個值。
     門檻一律經 capNeedH_（8 或 10），算法、取整、假單、寬限、補時、寫卡、鎖 11 小時都跟 10 小時同一套，只有門檻不同。詳見下方「8 小時日」一節。
   九店整檔共用；動作掛在 Liff.gs LIFF_HANDLERS，不改各店 程式碼.js。 */
var CAP_H = 10;
var CAP_LOCK_H = 11;             // 跟兩班間隔 REST_GAP_H 同一個時間（Eason 第 4 題）
var CAP_PAIR_H = 16;             // 同 REST_PAIR_H
var CAP_LOOKBACK_H = 40;         // 同 REST_LOOKBACK_H
var CAP_SCHED_TOL_MIN = 120;     // 孤單卡跟班表時段差 2 小時內才拿班表補
var CAP_SRC = 'system_cap';
var CAP_SWEEP_FN = 'capSweep';
var CAP_SWEEP_MIN = 15;
var CAP_SCHED_BASE = '2026-11-01';   // 同 SchedPub.gs SCHED_PUB_BASE（營運系統期別：每期 28 天）
var CAP_SCHED_CACHE_S = 300;
var CAP_LEAVE_CACHE_S = 60;      // 申請表（已核准的請假、出差）快取秒數
// 這段上班開始之後才核准的單，算不算進即時收卡（預設 false＝不算、只進事後通知；待主管決定，true＝從核准那一刻起算、可能當場收卡）
var CAP_LIVE_LATE_OK = false;
var CAP_GRACE_MIN = 30;          // 班表寬限（2026-11-24）：滿 10 那一刻比班表下班晚「超過」這麼多分鐘，系統不主動代記
var CAP_GRACE_VAL = '2';         // REST_CAP_ON 是這個值＝收卡開著＋班表寬限

/* 屬性讀取次數（2026-11-24 #234 審查第 3 條、第二輪）：不用時間當記憶的界線，讀到的值明確往下傳。
   - capCheck_：開頭讀一次（＝#232 的 capOn_ 那一次），收卡開關、跨店補時都用這個值；寬限照 #232 在判斷當下另讀一次（capGraceOn_）。
   - handleCapSet_：判斷「收卡開著」時讀到的值，就拿來決定保留的寬限／補時；組回應時讀到的值，就拿來回 fill。
   - capTodayMs_（只有 Rest.gs 叫，而且 Rest.gs 一定是 capOn_() && … && capTodayMs_(…) 緊接著叫）：capOn_ 把讀到的值放進 CAP_PROP_TOKEN_，
     capTodayMs_ 拿來用一次就清掉；沒有就自己讀。值只留到下一個 capTodayMs_ 為止，跟時間無關；快速通道上每個請求的 Rest.gs 都會先叫 capOn_ 重新放。
   '1'／'2' 的屬性讀取次數在任何耗時下都跟 #232 一樣。 */
var CAP_PROP_TOKEN_ = null;        // {v}：capOn_ 剛讀到的值，給緊接著的 capTodayMs_ 用一次
function capPropRead_() { return PropertiesService.getScriptProperties().getProperty('REST_CAP_ON'); }
function capOnV_(v) { return v === '1' || v === CAP_GRACE_VAL || v === '3' || v === '4'; }
function capGraceV_(v) { return v === CAP_GRACE_VAL || v === '4'; }
function capFillV_(v) { return v === '3' || v === '4'; }
function capOn_() {
  try { var v = capPropRead_(); CAP_PROP_TOKEN_ = { v: v }; return capOnV_(v); } catch (e) { CAP_PROP_TOKEN_ = null; return false; }
}
/** 班表寬限開著（REST_CAP_ON 恰為 '2'，或 '4'＝寬限＋跨店補時）；讀不到＝關。 */
function capGraceOn_() {
  try { return capGraceV_(capPropRead_()); } catch (e) { return false; }
}
function capMs_(ts) { var t = new Date(String(ts)).getTime(); return isNaN(t) ? NaN : t; }
function capDay_(ms) { return Utilities.formatDate(new Date(ms), 'Asia/Taipei', 'yyyy-MM-dd'); }
function capHm_(ms) { return Utilities.formatDate(new Date(ms), 'Asia/Taipei', 'HH:mm'); }
function capMd_(ms) { return Utilities.formatDate(new Date(ms), 'Asia/Taipei', 'M/d'); }
function capIso_(ms) { return Utilities.formatDate(new Date(ms), 'Asia/Taipei', "yyyy-MM-dd'T'HH:mm:ssXXX"); }

/* ── 純判斷 ── */

/** 打卡列 → 算數的卡（非 rejected_*、in/out），依時間排。store：''＝本店，別家店是店代碼。 */
function capCounted_(evs) {
  return (evs || []).filter(function (e) {
    return (e.type === 'in' || e.type === 'out') && String(e.status || '').indexOf('rejected_') !== 0 && !isNaN(capMs_(e.ts));
  }).map(function (e) {
    return { ms: capMs_(e.ts), type: String(e.type), store: String(e.store || ''), source: String(e.source || '') };
  }).sort(function (a, b) { return a.ms - b.ms; });
}
/** 段落 [a, b] 跟每天的不打卡休息時段（brk＝{s:'12:00', e:'13:00'}）重疊幾毫秒 */
function capBreakMs_(a, b, brk) {
  if (!brk || !brk.s || !brk.e || !(b > a)) return 0;
  var sum = 0, d = capDay_(a - 86400000), stop = capDay_(b);
  for (var i = 0; i < 4 && d <= stop; i++) {
    var s = capMs_(d + 'T' + brk.s + ':00+08:00'), e = capMs_(d + 'T' + brk.e + ':00+08:00');
    if (!isNaN(s) && !isNaN(e) && e > s) sum += Math.max(0, Math.min(b, e) - Math.max(a, s));
    d = capDay_(capMs_(d + 'T12:00:00+08:00') + 86400000);
  }
  return sum;
}
/* 15 分鐘緩衝（2026-11-23 主管定 A）：每張卡各自取整到 15 分——上班卡往後進位、下班卡往前捨去到 :00／:15／:30／:45 再相減，
   取整後滿 10 小時才收卡；跟核定頁「參考 X 小時」同一套：直接呼叫 Code.gs（各店 程式碼.js）的 approvedHoursOfShift，不另寫一份取整。
   （快速通道擋卡引擎也載入 程式碼.js，兩邊一定同一支。）沒有那支函式＝丟錯，capCheck_ 接住後不擋不寫。 */
function capGridMs_(a, b) {
  if (typeof approvedHoursOfShift !== 'function') throw new Error('少了 approvedHoursOfShift（Code.gs）');
  return Math.round(approvedHoursOfShift(new Date(a).toISOString(), new Date(b).toISOString()) * 3600000);
}
/** 上班卡取整後的時刻：用台北隔天 00:00（一定在刻度上、比這張卡晚）倒推，取整規則全在 approvedHoursOfShift。 */
function capGridIn_(ms) { var g = capMs_(capDay_(ms + 86400000) + 'T00:00:00+08:00'); return g - capGridMs_(ms, g); }
/** 下班卡（或「現在」）取整後的時刻：用台北當天 00:00（在刻度上、不晚於這張卡）往後推。 */
function capGridOut_(ms) { var g = capMs_(capDay_(ms) + 'T00:00:00+08:00'); return g + capGridMs_(g, ms); }
/* 別家店的不打卡休息（2026-11-23 #223 Codex 擋項二）：一般門市判定時讀到央廚、總部的段，也要扣那家店的固定休息。
   各店的休息設定在各自 程式碼.js 的 CONFIG（別家店讀不到），跨店設定 REST_PEERS_ 只有 {code, ss}，所以這裡另存一份：
   鍵＝REST_PEERS_ 的店代碼；只有央廚、總部有。⚠ 跟 cf／hq 的 CONFIG.NO_PUNCH_BREAK_START／END 是兩份，改一邊要改另一邊
   （上線前核對指令見 docs/cap10-newdef/rollout.md）。本店的段照舊用本店 CONFIG（capBreak_），不查這張表。 */
var CAP_PEER_BRK_ = { cf: { s: '12:00', e: '13:00' }, hq: { s: '14:00', e: '15:00' } };
/** 某一段／某張單該扣的休息時段：本店（store ''）＝brk（本店設定）；別家店＝CAP_PEER_BRK_ 那家（沒有＝null 不扣）。 */
function capBrkOf_(store, brk) {
  if (!store) return brk;
  return Object.prototype.hasOwnProperty.call(CAP_PEER_BRK_, store) ? CAP_PEER_BRK_[store] : null;
}
/** 一段打卡算數的區間 {a, b, ms}：上班取整、下班取整（b ≤ a＝0）；再扣那家店的不打卡休息（央廚、總部；本店照本店設定、別家店照 CAP_PEER_BRK_；
 *  休息帶在刻度上，扣的就是取整後區間跟休息重疊的部分）。 */
function capSegSpan_(s, brk) {
  var a = capGridIn_(s.in), b = capGridOut_(s.out);
  if (!(b > a)) return { a: a, b: a, ms: 0 };
  return { a: a, b: b, ms: (b - a) - capBreakMs_(a, b, capBrkOf_(s.store, brk)) };
}
function capFillIn_(ev, nextMs, fill) {
  var end = fill ? fill('in', ev) : null;
  if (end && end > ev.ms) return { in: ev.ms, out: Math.min(end, nextMs), filled: true, store: ev.store };
  return { in: ev.ms, out: ev.ms, lone: true, store: ev.store };
}
function capFillOut_(ev, prevMs, fill) {
  var start = fill ? fill('out', ev) : null;
  if (start && start < ev.ms) return { in: Math.max(start, prevMs), out: ev.ms, filled: true, store: ev.store };
  return { in: ev.ms, out: ev.ms, lone: true, store: ev.store };
}

/** 卡＋現在 → {segs, open, lastSys}：段落（完整段、缺卡用班表補的段、補不出來的孤單卡 lone）、正在上班那張上班卡、最後一張系統卡。
 *  （2026-11-23 從 capJudge_ 拆出來，判斷與試算共用；內容與拆之前逐行相同。） */
function capSegs_(evs, nowMs, fill) {
  var list = capCounted_(evs).filter(function (e) { return e.ms <= nowMs; });
  var lastSys = null;
  list.forEach(function (e) { if (e.source === CAP_SRC) lastSys = e; });
  var segs = [], open = null, prev = -Infinity;
  list.forEach(function (e) {
    if (e.type === 'in') {
      if (open) segs.push(capFillIn_(open, e.ms, fill));   // 上一張上班卡沒打下班
      open = e;
    } else if (open && e.ms - open.ms <= CAP_PAIR_H * 3600000) {
      segs.push({ in: open.ms, out: e.ms, store: open.store }); open = null;
    } else {
      if (open) { segs.push(capFillIn_(open, e.ms, fill)); open = null; }
      segs.push(capFillOut_(e, prev, fill));                // 前面沒有上班卡
    }
    prev = e.ms;
  });
  if (open && nowMs - open.ms > CAP_PAIR_H * 3600000) { segs.push(capFillIn_(open, nowMs, fill)); open = null; }
  return { segs: segs, open: open, lastSys: lastSys };
}

/** 卡＋現在 → 判斷結果：
 *  {lock:true, sys, until}            11 小時內有系統卡（sys＝系統卡時間）
 *  {due:{at, store}}                   正在上班那段已經滿 10 小時（at＝剛好滿 10 小時那一刻；store＝那段在哪家店）
 *  {open:{in, store}, reach}           正在上班、還沒滿（reach＝幾點會滿）
 *  {open:null}                         沒在上班
 *  每種都帶 today_ms＝今天已完成的出勤（打卡＋算數的假單）、today_punch_ms＝其中打卡的部分（顯示、擋上班卡的前提用）。
 *  fill(kind, ev)：缺卡用班表補（'in'→回結束 ms、'out'→回開始 ms，補不出來回 null）。
 *  brk：本店不打卡休息時段 {s, e}（沒有就 null），本店的段落扣掉。
 *  leaves：已核准的請假、出差（capLeaveItems_ 的結果；沒有給 [] 或省略），先經 capLiveLeaves_ 篩（見檔頭⑤）。
 *  due.at＝剛好滿 10 小時那一刻（打卡＋算數的假一起算）；due.in＝這段上班的上班卡時間（capWrite_ 判斷「同一段」用）。 */
function capJudge_(evs, nowMs, fill, brk, leaves, needOf) {
  var g = capSegs_(evs, nowMs, fill), segs = g.segs, open = g.open, lastSys = g.lastSys, out = { today_ms: 0, today_punch_ms: 0 };
  var today = capDay_(nowMs);
  var td = capDayMs_(segs, null, nowMs, today, brk, capLiveLeaves_(leaves, today, null, brk));
  out.today_ms = td.total; out.today_punch_ms = td.punch;
  if (lastSys && nowMs < lastSys.ms + CAP_LOCK_H * 3600000) {
    out.lock = true; out.sys = lastSys.ms; out.until = lastSys.ms + CAP_LOCK_H * 3600000;
    if (needOf) out.lock_need = capLockNeedH_(needOf, segs, lastSys, brk, leaves);   // 8 小時日：字句講「已滿 8 小時」（只影響字，不影響鎖）
    return out;
  }
  // 8 小時日（2026-12-03）：今天（擋上班卡用）的門檻；needOf 沒給＝10（跟改版前一樣，也不讀任何東西）
  if (needOf) out.today_need = capNeedH_(needOf, today, nowMs, '');   // 沒給 needOf：回傳物件跟改版前逐鍵相同（不多欄位）
  if (!open) { out.open = null; return out; }
  var day = capDay_(open.ms), o = { ms: open.ms, store: open.store }, lv = capLiveLeaves_(leaves, day, open.ms, brk);
  // 正在上班那段的門檻：用那段上班卡那天、那段所在的店（別家店那段＝10，見 capNeedH_）
  var needH = capNeedH_(needOf, day, open.ms, open.store), need = needH * 3600000;
  if (needOf) out.need = needH;
  var tot = function (t) { return capDayMs_(segs, o, t, day, brk, lv).total; };
  var jumps = lv.filter(function (l) { return l.dec > open.ms; }).map(function (l) { return l.dec; });
  var reach = capReach_(tot, open.ms, jumps, need);
  if (tot(nowMs) >= need) {
    out.due = { at: (reach !== null && reach <= nowMs) ? reach : nowMs, in: open.ms, store: open.store };
    return out;
  }
  out.open = { in: open.ms, store: open.store }; out.reach = reach;
  return out;
}

/** 即時收卡、擋上班卡要算的單（檔頭⑤）：那天、有時段的單（只填時數的不算，主管 2026-11-23 確認）；
 *  openMs（正在上班那段的上班卡時間，沒有給 null）之後才核准的看 CAP_LIVE_LATE_OK；
 *  剩下的單本身（不看打卡）就 ≥ 10 小時＝資料異常（重複核定之類），一張都不拿來即時收卡（少算＝不誤收）。 */
function capLiveLeaves_(leaves, day, openMs, brk) {
  var l = (leaves || []).filter(function (x) {
    if (!x || x.day !== day) return false;
    if (x.a === null || x.b === null) return false;
    if (openMs !== null && x.dec > openMs && !CAP_LIVE_LATE_OK) return false;
    return true;
  });
  if (l.length && capLeaveMs_(l, day, [], brk, Infinity) >= CAP_LEAVE_ODD_H * 3600000) return [];
  return l;
}

/** 第一個「當日出勤 ≥ 10 小時」的時刻。打卡取整到 15 分（2026-11-23 緩衝 A）之後，tot 是階梯：只在 15 分刻度（正在上班那段的下班取整往前進一格）
 *  和假單核准那一刻（jumps）會變，其他時間不動；只增不減，從 t 到 T 最多增「T 取整 − t 取整」（碰到不打卡休息、假單時段重疊會增得更少）。
 *  所以下一個可能滿的時刻＝「t 取整＋還差多少」再進位到刻度，中間碰到核准時刻就先停在那裡再算；不會跳過第一個滿 10 的刻度。
 *  （原本「往後跳還差多少」在階梯上會跳過頭，2026-11-23 改。）200 次還沒到回 null（不收卡，下次再算）。 */
function capReach_(tot, from, jumps, need) {
  if (!(need > 0)) need = capNeedH_(null) * 3600000;   // 沒給門檻（舊呼叫）＝10 小時
  var t = from;
  for (var i = 0; i < 200; i++) {
    var v = tot(t);
    if (v >= need) return t;
    var nt = capGridIn_(capGridOut_(t) + (need - v)), j = null;
    if (!(nt > t)) nt = t + 60000;   // 保險：一定往後走
    (jumps || []).forEach(function (d) { if (d > t && d <= nt && (j === null || d < j)) j = d; });
    t = j !== null ? j : nt;
  }
  return null;
}

/** 某一天到 t 為止的出勤（2026-11-23 新定義）→ {punch, leave, total}（毫秒）。
 *  segs＝已完成的段（孤單卡不算），open＝正在上班那段 {ms, store}（算到 t；沒有給 null）。
 *  punch：每段取整到 15 分（capSegSpan_，正在上班那段的「下班」＝t 往前捨去），本店的段扣不打卡休息時段（央廚、總部），其他店不扣班表休息；
 *  leave：capLeaveMs_，跟打卡重疊用的是取整後真正算進去的區間（沒算進去的零頭不拿來扣假單，核定＝參考時數＋請假時數）。 */
function capDayMs_(segs, open, t, day, brk, leaves) {
  var punch = 0, work = [];
  var add = function (s) { var g = capSegSpan_(s, brk); punch += g.ms; if (g.b > g.a) work.push([g.a, g.b]); };
  segs.forEach(function (s) {
    if (s.lone || s.out > t || capDay_(s.in) !== day) return;
    add(s);
  });
  if (open && t > open.ms && capDay_(open.ms) === day) add({ in: open.ms, out: t, store: open.store });
  var leave = capLeaveMs_(leaves, day, work, brk, t);
  return { punch: punch, leave: leave, total: punch + leave };
}

/* ── 已核准的請假、出差（2026-11-23）── */

/** 區間 [[a,b],…] → 照開始排、相接或重疊的合併 */
function capUnion_(list) {
  var l = list.filter(function (x) { return x[1] > x[0]; }).sort(function (p, q) { return p[0] - q[0]; }), out = [];
  l.forEach(function (x) {
    var last = out[out.length - 1];
    if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
    else out.push([x[0], x[1]]);
  });
  return out;
}
/** [a,b] 扣掉 used（已合併）之後剩下的區間 */
function capMinus_(a, b, used) {
  var out = [], cur = a;
  used.forEach(function (u) {
    if (u[1] <= cur || u[0] >= b) return;
    if (u[0] > cur) out.push([cur, Math.min(u[0], b)]);
    cur = Math.max(cur, u[1]);
  });
  if (cur < b) out.push([cur, b]);
  return out;
}
/** 某一天、到 t 為止已核准（dec ≤ t）的請假、出差算多少毫秒。work＝那天的打卡區間（正在上班那段算到 t）。
 *  有時段的單（照開始時間先後）：時段扣掉打卡區間、扣掉前面已算過的單（重疊不重複算，同一筆假重複建單也只算一次）；
 *  再扣那家店的不打卡休息時段（本店照本店設定、別家店照 CAP_PEER_BRK_）；最多算單上時數。只填時數的單不在這裡算（capLiveLeaves_ 已排除；傳進來就略過）。
 *  perMin（只有核定合計 capApproveCap8_ 給 true）：每張單算出來的量先四捨五入成整數分鐘再加（12/05 第 3 輪後擋項 2：原本先加總才取整，三張 61.8 分＝185.4→185 少算 1 分）；
 *  鎖卡（capDayMs_ 等）不給＝跟原本一字不差。 */
function capLeaveMs_(leaves, day, work, brk, t, perMin) {
  var list = (leaves || []).filter(function (l) { return l && l.day === day && l.ms > 0 && !(l.dec > t); });
  if (!list.length) return 0;
  list.sort(function (p, q) { return (p.a === null ? Infinity : p.a) - (q.a === null ? Infinity : q.a); });
  var used = capUnion_(work.slice()), sum = 0;
  list.forEach(function (l) {
    if (l.a === null || l.b === null) return;
    var len = 0;
    capMinus_(l.a, l.b, used).forEach(function (f) { len += (f[1] - f[0]) - capBreakMs_(f[0], f[1], capBrkOf_(l.store, brk)); });
    var c = Math.min(l.ms, Math.max(0, len));
    sum += perMin ? Math.round(c / 60000) * 60000 : c;
    used = capUnion_(used.concat([[l.a, l.b]]));
  });
  return sum;
}
/** 'HH:MM'／'H:MM'（或 Sheets 轉成的日期物件）→ 當天第幾分鐘；不合法回 null。
 *  整格要剛好是時:分（2026-11-23 Codex 審查殘餘風險）：'06:00x' 這種壞格式原本取前綴當 06:00、可能誤收；現在回 null＝當成沒填時段（不進即時收卡）。
 *  正式資料只有 Sheets 時間物件、'HH:MM'、空白三種（11/23 唯讀查 mini 申請副本 591 列），都照收。 */
function capHmMin_(v) {
  if (v === null || v === undefined || v === '') return null;
  if (Object.prototype.toString.call(v) === '[object Date]') v = Utilities.formatDate(v, 'Asia/Taipei', 'HH:mm');
  var m = /^(\d{1,2}):(\d{2})$/.exec(String(v).trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return (+m[1]) * 60 + (+m[2]);
}
/** 申請表的列 → 已核准的請假、出差 [{day, a, b, ms, store, kind, dec}]（給 capJudge_）。
 *  只收：status＝approved、kind＝leave／trip、工號在 ids 裡、日期在 days 裡、時數 > 0。
 *  a／b＝時段起訖毫秒（結束 ≤ 開始＝跨夜到隔天，同核定）；只填時數的單 a＝b＝null。store：''＝本店，別家店是店代碼。
 *  dec＝核准時間（decided_at）毫秒；沒有或讀不懂＝nowMs（當成現在才知道，不往回算）。 */
function capLeaveItems_(rows, ids, store, days, nowMs) {
  var out = [];
  (rows || []).forEach(function (r) {
    if (!r || String(r.status) !== 'approved') return;
    var kind = String(r.kind);
    if ((kind !== 'leave' && kind !== 'trip') || ids.indexOf(String(r.emp_id)) < 0) return;
    var d = (typeof normCellDate === 'function') ? normCellDate(r.date) : String(r.date || '').slice(0, 10);
    if (days.indexOf(d) < 0) return;
    var h = Number(r.hours);
    if (r.hours === '' || r.hours === null || !isFinite(h) || h <= 0) return;
    var s = capHmMin_(r.start), e = capHmMin_(r.end), a = null, b = null;
    if (s !== null && e !== null && s !== e) {
      if (e <= s) e += 1440;
      var base = capMs_(d + 'T00:00:00+08:00');
      if (!isNaN(base)) { a = base + s * 60000; b = base + e * 60000; }
    }
    var dec = capMs_((typeof normCellTs === 'function') ? normCellTs(r.decided_at) : r.decided_at);
    out.push({ day: d, a: a, b: b, ms: Math.round(h * 3600000), store: store, kind: kind, type: String(r.leave_type || ''), dec: isNaN(dec) ? (nowMs || Date.now()) : dec });
  });
  return out;
}
/** 一家店申請表裡、某幾天已核准的請假與出差（精簡列，快取 CAP_LEAVE_CACHE_S 秒）。沒有 requests 分頁（mini 擋卡引擎）回 []。
 *  fresh（只有核定檢查乙、真的要寫入時給 true）：不用快取、直接讀表（讀完照樣重寫快取）；12/05 第 3 輪後擋項 4。 */
function capReqRows_(ss, days, fresh) {
  var cache = CacheService.getScriptCache(), ck = 'caplv1:' + String(ss.getId()).slice(-12) + ':' + days.join(',');
  if (!fresh) try { var hit = cache.get(ck); if (hit) return JSON.parse(hit); } catch (e) {}
  var sh = ss.getSheetByName('requests'), out = [];
  if (!sh) return out;
  readSheetAsObjects(sh).rows.forEach(function (r) {
    if (String(r.status) !== 'approved' || (String(r.kind) !== 'leave' && String(r.kind) !== 'trip')) return;
    var d = (typeof normCellDate === 'function') ? normCellDate(r.date) : String(r.date || '').slice(0, 10);
    if (days.indexOf(d) < 0) return;
    var hm = function (v) { var m = capHmMin_(v); return m === null ? '' : ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); };
    out.push({ emp_id: String(r.emp_id), kind: String(r.kind), leave_type: String(r.leave_type || ''), status: 'approved', date: d, start: hm(r.start), end: hm(r.end), hours: r.hours,
               decided_at: (typeof normCellTs === 'function') ? normCellTs(r.decided_at) : String(r.decided_at || '') });
  });
  try { cache.put(ck, JSON.stringify(out), CAP_LEAVE_CACHE_S); } catch (e) {}
  return out;
}
/** 這個人昨天、今天已核准的請假與出差：本店（工號）＋別家店同名在職（同 restPeerEvents_ 的名冊快取）。出錯回 []（少算＝不誤收）。
 *  hits（選填陣列，2026-12-15 多店寬限 B1）：順手記下「rpr: 名冊裡有這個姓名」的別家店代碼——這裡本來就逐家讀 rpr:，不多讀任何東西；
 *  capCheck_ 拿來當多店寬限的門檻（沒有任何別家店有他＝不進多店那條，單店者讀取跟改版前逐次相同）。 */
function capLeavesFor_(ss, me, nowMs, hits) {
  var days = [capDay_(nowMs - 86400000), capDay_(nowMs)], out = [];
  try { out = capLeaveItems_(capReqRows_(ss, days), [String(me.emp_id)], '', days, nowMs); } catch (e) { Logger.log('CAP 讀本店申請失敗（不算）：' + e); }
  var nm = (typeof restName_ === 'function') ? restName_(me.name) : '';
  if (!nm || typeof REST_PEERS_ === 'undefined' || !REST_PEERS_.length) return out;
  var selfId = '';
  try { selfId = ss.getId(); } catch (e) { selfId = ''; }
  var cache = CacheService.getScriptCache();
  REST_PEERS_.forEach(function (p) {
    if (!p || !p.ss || p.ss === selfId) return;
    try {
      var pss = null, ck = 'rpr:' + p.ss.slice(-12), hit = cache.get(ck), roster = hit ? JSON.parse(hit) : null;
      if (!roster) {   // 同 restPeerEvents_：名冊快取 6 小時、格式 [[姓名去空白, 工號]]
        pss = SpreadsheetApp.openById(p.ss);
        roster = readSheetAsObjects(pss.getSheetByName('roster')).rows
          .filter(function (r) { return String(r.active).toLowerCase() === 'true'; })
          .map(function (r) { return [restName_(r.name), String(r.emp_id)]; });
        try { cache.put(ck, JSON.stringify(roster), REST_PEER_CACHE_S); } catch (e) {}
      }
      var ids = roster.filter(function (r) { return r[0] === nm; }).map(function (r) { return r[1]; });
      if (!ids.length) return;
      if (hits) hits.push(String(p.code));
      pss = pss || SpreadsheetApp.openById(p.ss);
      out = out.concat(capLeaveItems_(capReqRows_(pss, days), ids, p.code, days, nowMs));
    } catch (e) { Logger.log('CAP 讀別家店 ' + p.code + ' 申請失敗（不算）：' + e); }
  });
  return out;
}

/* ── 班表（營運系統發布在光復試算表 sched_pub；只有光復部署 SchedPub.gs，這裡自己讀）── */

function capSchedPeriod_(d) {
  var ms = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)), base = Date.UTC(2026, 10, 1);
  var k = Math.round((ms - base) / 86400000);
  if (k < 0) return null;
  var n = Math.floor(k / 28) + 1;
  return { p: 'T' + ('0' + n).slice(-Math.max(2, String(n).length)), idx: k % 28 };
}
/** 這家店在 REST_PEERS_ 的代碼（光復＝'gf'）與光復試算表 ID。 */
function capSelf_() {
  var peers = (typeof REST_PEERS_ === 'undefined') ? [] : REST_PEERS_, selfId = '', code = null, gf = null;
  try { selfId = getSS().getId(); } catch (e) { selfId = ''; }
  peers.forEach(function (p) { if (p.ss === selfId) code = p.code; if (p.code === 'gf') gf = p.ss; });
  return { code: code, gfSs: gf, isGf: code === 'gf' };
}
/** 這個人某天在本店班表上的上班時段 [[startMs, endMs]]（跨夜的結束 +1 天）；沒排、讀不到回 []。 */
function capSchedSegs_(pub, storeAlias, empId, d) {
  var pi = capSchedPeriod_(d);
  if (!pub || !pi) return [];
  var data = pub[storeAlias + '|' + pi.p];
  if (!data || !data.rows) return [];
  var row = null;
  data.rows.forEach(function (r) { if (String(r.emp_id) === String(empId)) row = r; });
  var sh = capSchedShiftOf_(data, row, pi.idx);
  if (!sh) return [];
  var parts = sh.segs ? sh.segs.map(function (x) { return [x.start, x.end]; }) : [[sh.start, sh.end]];
  var base = capMs_(d + 'T00:00:00+08:00'), out = [];
  parts.forEach(function (x) {
    var a = +String(x[0]).slice(0, 2) * 60 + +String(x[0]).slice(3, 5), b = +String(x[1]).slice(0, 2) * 60 + +String(x[1]).slice(3, 5);
    if (isNaN(a) || isNaN(b)) return;
    if (b <= a) b += 1440;
    out.push([base + a * 60000, base + b * 60000]);
  });
  return out;
}
function capSchedShiftOf_(data, row, idx) {
  var cell = row && row.cells ? row.cells[idx] : null;
  if (!cell || !cell.s) return null;
  var sh = null;
  (data.shifts || []).forEach(function (x) { if (x.id === cell.s) sh = x; });
  return sh && sh.start && sh.end ? sh : null;
}
/** fill(kind, ev) 給 capJudge_：只補本店的卡（ev.store ''）；班表第一次用到才讀。
 *  （2026-11-23 起不再扣班表休息分鐘，原本的 fill.schedBrk／capSchedBreak_ 拿掉。）
 *  2026-11-25 起班表改讀 capGraceSched_（店＋期分塊快取，補缺卡自己的命名空間 CAP_FILL_CK）＝capMakeFillAll_ 的「只補本店」：原本的整表快取（capSchedPub_、鍵 capsched:v1）
 *  整張超過 90000 字就不快取、每次重讀整張 sched_pub；舊期不清、估 12 月到明年 1 月超過（docs/cap10-newdef/fill-chunk-cache.md）。補法一個字沒改。 */
function capMakeFill_(empId) {
  // 第二個參數 true（只補本店）在這裡功能上多餘：沒傳 name，capPeerId_ 本來就配不到別家店的工號；留著是把「'1'／'2' 不補別家店」寫明，別刪。
  var all = capMakeFillAll_({ emp_id: empId }, true, CAP_FILL_CK);
  return function (kind, ev) {
    // 這行只影響開試算表次數、不影響結果：別家店的卡在這裡先擋就不叫 capSelf_（getSS），跟原本第一行一樣；
    // 拿掉的話第一次遇到別家店的卡會多開一次試算表（tests/cap10-peer-fill.test.js P8 會紅），別刪。
    try { if (ev.store) return null; } catch (e) { return null; }
    return all(kind, ev);
  };
}

/* ── 跨店補時（2026-11-24 主管「現行版本就有的跨店時數漏算。繼續做」；REST_CAP_ON '3'／'4'）──
   38d0340 用班表補缺卡只補本店的卡（capMakeFill_ 的 if (ev.store) return null）：同仁在 B 店上班、忘刷下班、再到 A 店上班，
   A 店把 B 店那張沒下班的上班卡當孤單卡、不計時數，可以再上滿 10 小時。開關開著時：
   ①補缺卡改成本店、別家店的卡都用「那家店」的已發布班表補（判法跟 capMakeFill_ 一樣：孤單上班卡找開始差 2 小時內的時段、用它的結束；
     孤單下班卡找結束差 2 小時內的、用它的開始；凌晨 06:00 以前的下班卡算前一天）。
   ②別家店的工號：那家店名冊同名在職只有一個工號才補（rpr: 名冊快取＝restPeerEvents_ 依姓名挑那家店打卡列用的同一份）；同名多人、名冊／班表讀不到 → 不補（＝現狀）。
   ③班表一律讀 capGraceSched_（店＋期快取），本店的卡、別家店的卡同一種讀法 → 兩家店對同一張卡補出同一個時間。
   ④只有「正在上班那段在本店」（本店會寫系統卡）或「沒有正在上班」（只決定本店擋不擋上班）時才用補過的結果；
     正在上班那段在別家店（本店只擋不寫）時照 38d0340 算——寫卡的那家店開著才會寫，本店只照舊擋，所以兩家店開關不同時不會比現在多出「沒卡卻鎖」。 */
var CAP_FILL_A = '3';            // 收卡＋跨店補時
var CAP_FILL_B = '4';            // 收卡＋班表寬限＋跨店補時
/** 跨店補時開著（REST_CAP_ON 恰為 '3' 或 '4'）；讀不到＝關。 */
function capFillOn_() {
  try { return capFillV_(capPropRead_()); } catch (e) { return false; }
}
/** '4' 不給寬限的條件（#234 審查殘餘）：今天在別家店有本人有效的打卡（上班／下班、不是退回、不是系統卡）。
 *  系統卡不算：那是規則自己寫的（可能是昨天那段延續下來），不代表今天人在那家店；退回、作廢的不算；別家店的鏡像列 capEventsFor_ 已排除。 */
function capPeerPunchToday_(ev, nowMs) {
  var today = capDay_(nowMs);
  return (ev || []).some(function (e) {
    if (!e || !e.store || (e.type !== 'in' && e.type !== 'out') || String(e.status || '').indexOf('rejected_') === 0 || String(e.source || '') === CAP_SRC) return false;
    var ms = capMs_(e.ts);
    return !isNaN(ms) && ms <= nowMs && capDay_(ms) === today;
  });
}
/** 別家店（REST_PEERS_ 代碼 code）名冊裡跟這個姓名同名在職的唯一工號；沒有、不只一個、讀不到 → null（不補）。memo：同一個補缺卡函式內記住。 */
function capPeerId_(code, name, memo) {
  if (Object.prototype.hasOwnProperty.call(memo, code)) return memo[code];
  var id = null;
  try {
    var nm = restName_(name), p = null;
    (typeof REST_PEERS_ === 'undefined' ? [] : REST_PEERS_).forEach(function (x) { if (x && x.code === code) p = x; });
    if (nm && p && p.ss) {
      var cache = CacheService.getScriptCache(), ck = 'rpr:' + p.ss.slice(-12), hit = cache.get(ck), roster = hit ? JSON.parse(hit) : null;
      if (!Array.isArray(roster)) {   // 同 restPeerEvents_：名冊快取 6 小時、格式 [[姓名去空白, 工號]]
        roster = readSheetAsObjects(SpreadsheetApp.openById(p.ss).getSheetByName('roster')).rows
          .filter(function (r) { return String(r.active).toLowerCase() === 'true'; })
          .map(function (r) { return [restName_(r.name), String(r.emp_id)]; });
        try { cache.put(ck, JSON.stringify(roster), REST_PEER_CACHE_S); } catch (e) {}
      }
      var ids = roster.filter(function (r) { return Array.isArray(r) && r[0] === nm; }).map(function (r) { return String(r[1]); });
      if (ids.length === 1) id = ids[0];
    }
  } catch (e) { id = null; }
  memo[code] = id;
  return id;
}
/** fill(kind, ev) 給 capJudge_（跨店補時版）：本店的卡用本人工號、別家店的卡用 capPeerId_；班表讀 capGraceSched_。補不出來回 null。
 *  ownOnly＝只補本店的卡（＝38d0340 的補法，但班表一樣讀 capGraceSched_：#234 審查第 4 條，開了跨店補時不可因為整表快取放不下而每次重讀整張表）。
 *  ck：只有 capMakeFill_（'1'／'2'）給 CAP_FILL_CK＝讀補缺卡自己的命名空間；'3'／'4' 不給＝照 #234 讀 capgr1:。 */
function capMakeFillAll_(me, ownOnly, ck) {
  var self = null, ids = {}, got = {};
  return function (kind, ev) {
    try {
      if (self === null) self = capSelf_();
      var code, empId;
      if (!ev.store) { if (!self.code) return null; code = self.code; empId = String(me.emp_id); }
      else if (ownOnly) return null;
      else { code = ev.store; empId = capPeerId_(code, me.name, ids); if (!empId) return null; }
      var alias = code === 'gf' ? '' : code;
      var d = (kind === 'out' && capHm_(ev.ms) <= '06:00') ? capDay_(ev.ms - 86400000) : capDay_(ev.ms);
      var pi = capSchedPeriod_(d);
      if (!pi) return null;
      var data, gk = alias + '|' + pi.p;
      if (!ck) data = capGraceSched_(alias, pi.p);   // 跨店補時（'3'／'4'）：照 #234，一個字沒改
      else if (Object.prototype.hasOwnProperty.call(got, gk)) data = got[gk];
      else data = got[gk] = capGraceSched_(alias, pi.p, ck);   // '1'／'2' 補缺卡：自己的命名空間；同一個補缺卡函式內同一店＋期只讀一次快取（同原本 pub 只讀一次）
      if (!data) return null;
      var pub = {};
      pub[alias + '|' + pi.p] = data;
      var segs = capSchedSegs_(pub, alias, empId, d), tol = CAP_SCHED_TOL_MIN * 60000, best = null;
      segs.forEach(function (s) {
        var diff = Math.abs((kind === 'in' ? s[0] : s[1]) - ev.ms);
        if (diff <= tol && (!best || diff < best.diff)) best = { diff: diff, v: kind === 'in' ? s[1] : s[0] };
      });
      return best ? best.v : null;
    } catch (e) { return null; }
  };
}
/** 跨店補時：r0＝只補本店（38d0340 的補法）、r1＝本店＋別家店都補。
 *  時數（today_ms、today_punch_ms）一律用 r1——兩家店對同一個人算出同一個數字（#234 審查第 1 條：已收卡之後也一樣）。
 *  只有「已滿 10、正在上班那段在別家店」（本店只擋不寫）時，判斷（due／open／reach）照 r0：寫卡的店開著才會寫，本店只照舊擋，開關不同步不會多出沒卡卻鎖。
 *  鎖住（11 小時內有系統卡）兩者的鎖相同，用 r1（時數是補過的）。 */
function capFillPick_(r0, r1) {
  if (!r1) return r0;
  if (!r1.lock && r1.due && r1.due.store) {
    var o = { today_ms: r1.today_ms, today_punch_ms: r1.today_punch_ms };
    ['lock', 'sys', 'until', 'due', 'open', 'reach'].forEach(function (k) { if (Object.prototype.hasOwnProperty.call(r0, k)) o[k] = r0[k]; });
    ['today_need', 'need', 'lock_need'].forEach(function (k) { if (Object.prototype.hasOwnProperty.call(r1, k)) o[k] = r1[k]; });   // 8 小時日（2026-12-03）：兩份用同一個 needOf，門檻相同
    return o;
  }
  return r1;
}

/* ── 班表寬限（2026-11-24，檔頭④）── */

/** 'HH:MM'（00:00～24:00）→ 第幾分鐘；不合法回 NaN。 */
function capGraceHm_(v) {
  var m = /^(\d{1,2}):(\d{2})$/.exec(String(v === null || v === undefined ? '' : v).trim());
  if (!m || +m[2] > 59 || +m[1] * 60 + +m[2] > 1440) return NaN;
  return +m[1] * 60 + +m[2];
}
/* 寬限用的班表（2026-11-23 審查第一輪第 3 條）：不用原本 capSchedPub_ 那份「整張一個快取鍵」（整份超過單鍵上限就每次重讀整張表），
   改成「店＋期」一鍵、只留判斷用得到的欄位（工號、每格 t／s、班別 id／start／end／segs），一期還是太大就照人切成幾塊；
   另存一個目錄鍵（有哪些店＋期、各幾塊）。快取時間同 CAP_SCHED_CACHE_S（5 分鐘）。
   快取寫不進去（Google 單鍵上限、快取服務出錯）→ 記 log＋同一次執行記在 CAP_GRACE_MEMO_，同一次執行不重讀。
   （mini 擋卡引擎的 CacheService 是記憶體 Map、沒有大小上限、寫入不會失敗，所以 mini 不會用到 CAP_GRACE_MEMO_；
    它的 status／punch 不會在每次之間把全域變數放回初值，所以這個記憶只在快取寫入失敗時才設，而且帶到期時間。）
   2026-11-25 起 capMakeFill_（補缺卡，'1'／'2' 走）也用這套讀寫，但快取在自己的命名空間（CAP_FILL_CK，見下）；原本的整表快取 capSchedPub_ 拿掉。 */
var CAP_GRACE_CK = 'capgr1:';
var CAP_GRACE_CHUNK_B = 90000;   // 一個快取值的上限（UTF-8 位元組；Google 單鍵 100KB，留餘裕）
var CAP_GRACE_MEMO_ = null;      // {exp, idx, objs}：快取寫不進去時同一次執行用
/* '1'／'2' 補缺卡（capMakeFill_）自己的命名空間（2026-11-25 #238 審查第 1 輪擋項）：讀寫跟寬限同一套（下面的函式多帶 ck），
   但快取鍵、到期時間、快取寫不進去時的記憶都分開，只由補缺卡第一次要用時載入——寬限（定時掃描、別人開頁）暖起的 capgr1: 不會被補缺卡拿來用，
   跟原本整表快取 capsched:v1「由補缺卡自己暖起、5 分鐘」的新鮮度一樣（整張不到 90000 字時逐情境相同；超過時原本不快取、現在 5 分鐘）。
   沒帶 ck＝寬限（#232）、跨店補時（#234）原本的 capgr1:，鍵與行為都沒變。 */
var CAP_FILL_CK = 'capfl1:';
var CAP_FILL_MEMO_ = null;       // 同 CAP_GRACE_MEMO_，補缺卡那份

/* 快取格式（2026-11-23 第二輪驗收擋項 2：內容壞掉一律當沒有快取、重讀一次）：
   目錄 capgr1:i ＝ {v:1, k:{'店|期': 塊數}}；資料塊 capgr1:d:<店|期>:<第幾塊> ＝ {v:1, k:'店|期', i, n, shifts:[…], rows:[…]}（rows 不是陣列＝壞，含 null）。
   讀回來解析失敗、型別不對、缺欄、塊數或編號跟目錄對不上 → 重讀 sched_pub 並重寫快取；只有重讀本身失敗（丟錯／打不開光復試算表）或真的沒發布才「照舊代記」。 */
function capGraceBytes_(s) { return encodeURIComponent(s).replace(/%[0-9A-F]{2}/g, 'x').length; }
function capGraceObj_(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
function capGraceParse_(s) { if (typeof s !== 'string' || !s) return undefined; try { return JSON.parse(s); } catch (e) { return undefined; } }
function capGraceIdxOk_(x) {
  if (!capGraceObj_(x) || x.v !== 1 || !capGraceObj_(x.k)) return false;
  return Object.keys(x.k).every(function (k) { var n = x.k[k]; return typeof n === 'number' && n >= 1 && n <= 1000 && Math.floor(n) === n; });
}
/* 內層也要合格（2026-11-23 審查第二輪第 4 條；#232 審查第一輪第 1 條改成「下游實際會用到的欄位都要在、型別要對」）：
   capGraceSlim_ 一定產出下面的形狀，快取裡只要有一處不是，就是被改壞了 → 重讀。必要欄位從下游反推（capGraceDayEnd_、capSchedShiftOf_）：
   - 格：t（字串；capGraceDayEnd_ 比 'W'）；t＝'W' 時 s（非空字串或非 0 數字；capSchedShiftOf_ 用 !cell.s 擋、用 x.id === cell.s 找班別）。
     發布資料本身 W 格缺 s → 正規化成 {t:'W', bad:1}（下游 !cell.s＝讀不到＝照舊）；不是 W 的格 s 可有可無（基本值）。
   - 班別：id（非空字串或非 0 數字）、start、end（非空字串；capSchedShiftOf_ 要 sh.start && sh.end、capGraceHm_ 解析）；
     有 segs 時是陣列、每段 start、end 都是非空字串。發布資料本身缺任何一項 → 正規化成 {id?, bad:1}（下游找到也是讀不到＝照舊）。
   - 列：emp_id 字串、cells 陣列；資料塊：v、k、i、n、shifts 陣列、rows 陣列。
   所以「被改壞」（缺欄、錯型別）一定不合格 → 重讀；「發布資料本身缺」在快取裡是帶 bad 的合法形狀 → 不會每次重讀、判斷照舊。 */
function capGracePrim_(v) { return v === undefined || v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'; }
function capGraceStr_(v) { return typeof v === 'string' && v !== ''; }
function capGraceKey_(v) { return capGraceStr_(v) || (typeof v === 'number' && isFinite(v) && v !== 0); }
function capGraceSegsOk_(segs) { return Array.isArray(segs) && segs.every(function (g) { return capGraceObj_(g) && capGraceStr_(g.start) && capGraceStr_(g.end); }); }
function capGraceShiftOk_(x) {
  if (!capGraceObj_(x)) return false;
  if (x.bad === 1) return (x.id === undefined || capGraceKey_(x.id)) && Object.keys(x).every(function (k) { return k === 'id' || k === 'bad'; });
  return x.bad === undefined && capGraceKey_(x.id) && capGraceStr_(x.start) && capGraceStr_(x.end) && (x.segs === undefined || capGraceSegsOk_(x.segs));
}
function capGraceCellOk_(c) {
  if (c === null) return true;
  if (!capGraceObj_(c) || typeof c.t !== 'string') return false;
  if (c.t === 'W') return (c.bad === undefined && capGraceKey_(c.s)) || (c.bad === 1 && c.s === undefined);
  return c.bad === undefined && capGracePrim_(c.s);
}
function capGraceChunkOk_(x, k, i, n) {
  if (!capGraceObj_(x) || x.v !== 1 || x.k !== k || x.i !== i || x.n !== n || !Array.isArray(x.shifts) || !x.shifts.every(capGraceShiftOk_)) return false;
  return Array.isArray(x.rows) && x.rows.every(function (r) {
    return capGraceObj_(r) && typeof r.emp_id === 'string' && Array.isArray(r.cells) && r.cells.every(capGraceCellOk_);
  });
}
/** sched_pub 一格（一店一期）→ 只留判斷用的欄位 {shifts, rows|null}；不是物件回 null（同原本 capSchedPub_ 的 !data）。
 *  一律正規化成 capGraceChunkOk_ 認得的形狀：發布資料本身缺必要欄位的班別／W 格標 bad（下游判斷＝讀不到＝照舊，跟原本一樣），免得每次都被當壞快取重讀。
 *  班次清單有不是物件的 → 整期當讀不到（原本讀 null.id 丟錯＝照舊）。 */
function capGraceSlim_(data) {
  if (!capGraceObj_(data)) return null;
  if (Array.isArray(data.shifts) && !data.shifts.every(capGraceObj_)) return { shifts: [], rows: null };
  var pv = function (v) { return capGracePrim_(v) ? v : undefined; };
  var shifts = Array.isArray(data.shifts) ? data.shifts.map(function (x) {
    var segsOk = !x.segs || capGraceSegsOk_(x.segs);
    if (!capGraceKey_(x.id) || !capGraceStr_(x.start) || !capGraceStr_(x.end) || !segsOk) return capGraceKey_(x.id) ? { id: x.id, bad: 1 } : { bad: 1 };
    var o = { id: x.id, start: x.start, end: x.end };
    if (x.segs) o.segs = x.segs.map(function (g) { return { start: g.start, end: g.end }; });
    return o;
  }) : [];
  var rows = Array.isArray(data.rows) ? data.rows.map(function (r) {
    return { emp_id: String(r && r.emp_id), cells: r && Array.isArray(r.cells) ? r.cells.map(function (c) {
      if (!capGraceObj_(c)) return null;
      var t = c.t === undefined || c.t === null ? '' : String(c.t);
      if (t === 'W') return capGraceKey_(c.s) ? { t: t, s: c.s } : { t: t, bad: 1 };
      return { t: t, s: pv(c.s) };
    }) : [] };
  }) : null;
  return { shifts: shifts, rows: rows };
}
/** 精簡後的一期 → 資料塊物件陣列（放不進一鍵就照列切塊，每塊都帶 shifts 與 k／i／n）。 */
function capGraceSplit_(k, slim) {
  var groups = [slim.rows];
  if (slim.rows && slim.rows.length > 1 && capGraceBytes_(JSON.stringify(slim)) > CAP_GRACE_CHUNK_B - 200) {
    groups = [];
    var cur = [], head = capGraceBytes_(JSON.stringify({ v: 1, k: k, i: 0, n: 0, shifts: slim.shifts, rows: [] })) + 40, size = head;
    slim.rows.forEach(function (r) {
      var b = capGraceBytes_(JSON.stringify(r)) + 1;
      if (cur.length && size + b > CAP_GRACE_CHUNK_B) { groups.push(cur); cur = []; size = head; }
      cur.push(r); size += b;
    });
    if (cur.length) groups.push(cur);
  }
  return groups.map(function (rows, i) { return { v: 1, k: k, i: i, n: groups.length, shifts: slim.shifts, rows: rows }; });
}
/** 讀一次 sched_pub（光復試算表）→ {idx:{'店|期': 塊數}, objs:{快取鍵: 資料塊}}，順便寫快取；打不開光復試算表回 null，讀表丟錯往外丟。
 *  ck：快取鍵前綴（沒給＝寬限的 capgr1:；補缺卡給 CAP_FILL_CK）。 */
function capGraceLoad_(ck) {
  ck = ck || CAP_GRACE_CK;
  var me = capSelf_(), ss = null;
  try { ss = me.isGf ? getSS() : (me.gfSs ? SpreadsheetApp.openById(me.gfSs) : null); } catch (e) { ss = null; }
  if (!ss) { CAP_GRACE_RD_ERR_++; return null; }   // 打不開＝讀取失敗（多店寬限 RARE-3：同一次判斷出過錯就照舊；只記次數、不改回傳）
  var sh = ss.getSheetByName('sched_pub'), idx = {}, objs = {};
  if (sh) {
    var vals = sh.getDataRange().getValues();
    for (var r = 1; r < vals.length; r++) {
      var d = String(vals[r][3] || ''), data = null;
      if (!d) continue;
      try { data = JSON.parse(d); } catch (e) { continue; }
      var slim = capGraceSlim_(data);
      if (!slim || !slim.rows) continue;   // rows 不是陣列（資料本身壞）＝當成沒發布這期（同 capSchedEnd_ 原本的 !data.rows → 照舊）
      var k = String(vals[r][0]) + '|' + String(vals[r][1]), parts = capGraceSplit_(k, slim);
      idx[k] = parts.length;
      parts.forEach(function (o) { objs[ck + 'd:' + k + ':' + o.i] = o; });
    }
  }
  var put = {}, bad = 0, cache = CacheService.getScriptCache();
  put[ck + 'i'] = JSON.stringify({ v: 1, k: idx });
  Object.keys(objs).forEach(function (key) { put[key] = JSON.stringify(objs[key]); });
  try { cache.putAll(put, CAP_SCHED_CACHE_S); } catch (e) {
    Object.keys(put).forEach(function (key) { try { cache.put(key, put[key], CAP_SCHED_CACHE_S); } catch (x) { bad++; } });
  }
  if (bad) {
    Logger.log('CAP 寬限班表快取寫不進去 ' + bad + ' 鍵（這次執行內記住，下一次執行會再讀一次 sched_pub）');
    var memo = { exp: Date.now() + CAP_SCHED_CACHE_S * 1000, idx: idx, objs: objs };
    if (ck === CAP_GRACE_CK) CAP_GRACE_MEMO_ = memo; else CAP_FILL_MEMO_ = memo;
  }
  return { idx: idx, objs: objs };
}
function capGraceJoin_(objs) {
  var rows = [];
  objs.forEach(function (o) { rows = rows.concat(o.rows); });
  return { shifts: objs[0].shifts, rows: rows };
}
function capGracePick_(L, k, ck) {
  if (!Object.prototype.hasOwnProperty.call(L.idx, k)) return null;
  var objs = [];
  for (var i = 0; i < L.idx[k]; i++) objs.push(L.objs[(ck || CAP_GRACE_CK) + 'd:' + k + ':' + i]);
  return capGraceJoin_(objs);
}
/** 某店（sched_pub 的店別：光復＝''）某期精簡後的班表 {shifts, rows}；沒發布回 null。重讀 sched_pub 丟的錯往外丟（呼叫端＝照舊）。
 *  ck：快取鍵前綴（沒給＝寬限、跨店補時的 capgr1:；'1'／'2' 補缺卡給 CAP_FILL_CK，兩份各自載入、各自到期）。 */
function capGraceSched_(alias, period, ck) {
  ck = ck || CAP_GRACE_CK;
  var k = alias + '|' + period, cache = CacheService.getScriptCache(), m = ck === CAP_GRACE_CK ? CAP_GRACE_MEMO_ : CAP_FILL_MEMO_;
  if (m && m.exp > Date.now()) return capGracePick_(m, k, ck);
  var idx;
  try { idx = capGraceParse_(cache.get(ck + 'i')); } catch (e) { idx = undefined; }
  if (capGraceIdxOk_(idx)) {
    if (!Object.prototype.hasOwnProperty.call(idx.k, k)) return null;
    var n = idx.k[k], keys = [], got = null;
    for (var i = 0; i < n; i++) keys.push(ck + 'd:' + k + ':' + i);
    try { got = cache.getAll(keys); } catch (e) { got = null; }
    var objs = keys.map(function (x) { return got && Object.prototype.hasOwnProperty.call(got, x) ? capGraceParse_(got[x]) : undefined; });
    if (objs.every(function (o, j) { return capGraceChunkOk_(o, k, j, n); })) return capGraceJoin_(objs);
    if (objs.some(function (o) { return o !== undefined; })) Logger.log('CAP 寬限班表快取內容不對（' + k + '），重讀 sched_pub');
  } else if (idx !== undefined) Logger.log('CAP 寬限班表快取目錄不對，重讀 sched_pub');
  var L = capGraceLoad_(ck);
  return L ? capGracePick_(L, k, ck) : null;
}
/** 本人這一段（本店）在班表上的某天最後一段下班時刻（毫秒，跨午夜照實際）；只認上班格 t＝W；
 *  分段照順序接（下一段開始早於上一段結束＝過了午夜、加一天；結束不晚於開始＝跨午夜、加一天）。沒排、讀不到、格式怪 → null。 */
function capGraceDayEnd_(alias, empId, d) {
  var pi = capSchedPeriod_(d);
  if (!pi) return null;
  var data = capGraceSched_(alias, pi.p);
  if (CAP_GRACE_SEEN_) CAP_GRACE_SEEN_[d] = data;   // 多店寬限：記下這次讀到的班表（只存參照，不多讀、不改回傳；只有 capSchedEndR_ 執行期間不是 null）
  if (!data || !data.rows) return null;
  var base = capMs_(d + 'T00:00:00+08:00');
  if (isNaN(base)) return null;
  var row = null;
  data.rows.forEach(function (r) { if (String(r.emp_id) === String(empId)) row = r; });
  var cell = row && row.cells ? row.cells[pi.idx] : null;
  if (!cell || String(cell.t) !== 'W') return null;
  return capGraceRowEnd_(data, row, pi.idx, base);
}
/** 一列（已確定那一格是 W）→ 那天最後一段下班時刻（毫秒）；班別找不到、格式怪 → null。capGraceDayEnd_ 與多店寬限的 capGraceDayInfo_ 共用（同一套算法）。 */
function capGraceRowEnd_(data, row, idx, base) {
  var sh = capSchedShiftOf_(data, row, idx);
  if (!sh) return null;
  var parts = sh.segs ? sh.segs.map(function (x) { return [x.start, x.end]; }) : [[sh.start, sh.end]];
  if (!parts.length) return null;
  var prev = -Infinity, end = null;
  for (var i = 0; i < parts.length; i++) {
    var a = capGraceHm_(parts[i][0]), b = capGraceHm_(parts[i][1]);
    if (isNaN(a) || isNaN(b) || a === b) return null;
    if (a < prev) a += 1440;
    if (a < prev) return null;
    while (b <= a) b += 1440;
    prev = b; end = b;
  }
  return end === null ? null : base + end * 60000;
}
/** 這段上班（本店、上班卡 inMs）對到的班表下班時刻（毫秒）；任何不確定回 null（＝照舊代記）。
 *  日期歸屬（2026-11-23 審查第一輪第 2 條）：上班卡那天的「前一天」班表最後一段跨過午夜、且上班卡早於那段下班 → 用前一天那段；
 *  否則用上班卡那天的班表，且上班卡要早於那天班表下班（不然這段不是那個班＝null）。 */
function capSchedEnd_(empId, inMs) {
  try {
    var me = capSelf_();
    if (!me.code) return null;
    var alias = me.code === 'gf' ? '' : me.code;
    var d = capDay_(inMs), base = capMs_(d + 'T00:00:00+08:00');
    if (isNaN(base)) return null;
    var prev = capGraceDayEnd_(alias, empId, capDay_(base - 43200000));
    if (prev !== null && prev > base && inMs < prev) return prev;
    var end = capGraceDayEnd_(alias, empId, d);
    return end !== null && inMs < end ? end : null;
  } catch (e) { CAP_GRACE_RD_ERR_++; return null; }
}
/** 寬限班表讀取出錯的累計次數（只增不減；capSchedEnd_ 吞掉的例外、capGraceLoad_ 打不開光復試算表）。
 *  只拿來比「同一次判斷前後有沒有變」（多店寬限 RARE-3：本店班表讀取只要出過錯，該次判斷就照舊收卡）；不影響任何既有回傳值。 */
var CAP_GRACE_RD_ERR_ = 0;
/** capSchedEndR_ 執行期間＝{日期: 那次 capGraceSched_ 回的班表}（capGraceDayEnd_ 記下）；其他時候 null。 */
var CAP_GRACE_SEEN_ = null;
/** capSchedEnd_＋這次讀取有沒有出過錯＋同一份班表的嚴格判定 → {end, err, strict}。讀取（開表、快取鍵、順序）跟 capSchedEnd_ 完全相同。
 *  strict＝capGraceAtStrict_ 的結果，但只用這次 capSchedEnd_ 已讀到的班表算（不多讀任何東西；那天沒讀到＝bad）。
 *  只有多店寬限（capGraceMulti_）看 strict：寬鬆讀法對到班、嚴格判不了（cells 截短但那格還在、同工號多列）→ 照舊（2b 節）。11/23 那條路不看。 */
function capSchedEndR_(empId, inMs) {
  var e0 = CAP_GRACE_RD_ERR_, seen = {}, end;
  CAP_GRACE_SEEN_ = seen;
  try { end = capSchedEnd_(empId, inMs); } finally { CAP_GRACE_SEEN_ = null; }
  var strict;
  try {
    strict = capGraceAtStrictBy_(function (d) {
      return Object.prototype.hasOwnProperty.call(seen, d) ? capGraceDayInfoOf_(seen[d], empId, d) : { k: 'bad' };
    }, inMs);
  } catch (e) { strict = { k: 'bad' }; }
  return { end: end, err: CAP_GRACE_RD_ERR_ !== e0, strict: strict };
}
/** 滿 10 那一刻 atMs 比班表下班晚超過 CAP_GRACE_MIN 分鐘 → true（系統不主動代記）；讀不到班表＝false（照舊）。
 *  out（選填物件，2026-12-15 多店寬限）：填入這次讀本店班表的 {end, err}（capSchedEndR_），多店那條沿用、不重讀（B1）、出過錯就不給（RARE-3）。讀取跟原本完全相同。 */
function capGraceLate_(empId, inMs, atMs, out) {
  var r = capSchedEndR_(empId, inMs), end = r.end;
  if (out) { out.end = end; out.err = r.err; out.strict = r.strict; }
  return end !== null && atMs - end > CAP_GRACE_MIN * 60000;
}

/* 只在一家門市名冊在職（2026-11-23 主管定案「排除跨店的人」，方案甲）：寬限只給「姓名只在本店名冊在職」的同仁。
   「在職」＝打卡端同一個條件 String(active).toLowerCase() === 'true'（Liff.gs liffRosterByLine_、Code.gs findRosterByKey、Rest.gs restPeerEvents_）；
   姓名比法＝restName_（去掉所有空白，同 restPeerEvents_ 依姓名合併別家店的卡）。
   判定單店的條件（任何一條不成立＝判不了＝照舊代記，＝38d0340 行為）：
   ①REST_PEERS_（各店 RestConfig）至少列了 CAP_SINGLE_STORES 家不同的試算表，而且認得出本店（清單漏列別家店時會把跨店的人當單店，所以少於預期就照舊）；
   ②每一家店（含本店）的名冊都「讀取成功」：打得開試算表、有 roster 分頁、讀回來是列陣列。讀到 0 位在職＝成功（那家店沒人，例：瑞光、文心目前沒人用打卡）；
   ③本店在職名單裡有這個姓名；④其他每一家店的在職名單裡都沒有這個姓名。同一家店兩位同名＝還是只在一家（只看別家店有沒有）。
   名冊快取：只快取讀取成功的結果（鍵 cgs:<完整試算表 ID>＝{v, store, n, names}，CAP_SINGLE_CACHE_S 秒；內容不對＝重讀）；讀取失敗不快取（下一次執行重試）並記 log；
   同一次執行內成功、失敗都記住（CAP_SINGLE_MEMO_，60 秒到期）。
   （不用 rpr: 那份 6 小時快取：它分不出空名冊與讀取失敗，而且別家店剛把人加進名冊時，6 小時內兩店會一邊判單店、一邊判多店；10 分鐘把這個窗口縮小。）
   只有「滿 10、晚超過 30 分、本店那一段、開頁／掃描／按上班」才會走到這裡（capCheck_ 裡排在班表判斷之後），平常打卡不讀別家店名冊。 */
var CAP_SINGLE_CACHE_S = 600;
var CAP_SINGLE_STORES = 9;         // 九店：REST_PEERS_ 少於這麼多家不同的試算表＝清單不齊＝照舊（加開門市時要一起改）
var CAP_SINGLE_MEMO_MS = 60000;    // 同一次執行內記住各店名冊結果（成功、失敗都記）；快速通道的全域變數不會在請求之間歸零，所以帶 60 秒到期
var CAP_SINGLE_MEMO_ = null;       // {exp, m:{試算表 ID: {ok:[姓名]}|{err:'…'}}}
/** 快取裡這家店的名冊（不開試算表）：同一次執行的記憶（成功的）或跨執行快取（內容要合格）；沒有回 null，記憶裡是失敗就丟錯。
 *  跨執行快取：鍵 cgs:<完整試算表 ID>，值 {v:1, store:<完整試算表 ID>, n, names:[非空字串]}（#232 審查第一輪第 2 條：不再只用後 12 碼）。 */
function capGraceRosterCached_(ssId) {
  var now = Date.now();
  if (!CAP_SINGLE_MEMO_ || !(CAP_SINGLE_MEMO_.exp > now)) CAP_SINGLE_MEMO_ = { exp: now + CAP_SINGLE_MEMO_MS, m: {} };
  var mm = CAP_SINGLE_MEMO_.m;
  if (Object.prototype.hasOwnProperty.call(mm, ssId)) { if (mm[ssId].err) throw new Error(mm[ssId].err); return mm[ssId].ok; }
  try {
    var hit = CacheService.getScriptCache().get('cgs:' + ssId), v = hit ? JSON.parse(hit) : null;
    if (v && typeof v === 'object' && v.v === 1 && v.store === String(ssId) && Array.isArray(v.names) && v.n === v.names.length &&
        v.names.every(function (x) { return typeof x === 'string' && x !== ''; })) { mm[ssId] = { ok: v.names }; return v.names; }
  } catch (e) {}
  return null;
}
/** 一家店在職姓名清單（去空白、去掉空名字）；讀取失敗丟例外（呼叫端＝照舊）。
 *  讀取成功＝打得開、有 roster 分頁、表頭有 name 與 active（#232 審查殘餘：誤填成別份試算表或表頭改名不可當成「0 人」）、讀回來是列；0 位在職也是成功。
 *  成功才寫跨執行快取（CAP_SINGLE_CACHE_S）；成功、失敗都記在同一次執行的記憶（一次掃描對每家店最多開一次）。 */
function capGraceRosterNames_(ssId) {
  var hit = capGraceRosterCached_(ssId);
  if (hit) return hit;
  return capGraceRosterRead_(ssId, false).names;
}
/** 開試算表讀一家店名冊 → {names, ids}（在職、姓名去空白、去掉空名字；ids＝同位置的工號字串）。讀取成功的條件同 capGraceRosterNames_；失敗丟例外。
 *  原本的 cgs:（只有姓名）內容、鍵、時間一字不改；multi（多店寬限 capGraceRosterIds_ 叫的）才多寫一鍵 cgm:<完整試算表 ID>＝{v:1, store, n, names, ids}
 *  ——11/23 那條路不多寫任何快取鍵（cap8-equiv E01：開關關時快取鍵要跟主線相同）。 */
function capGraceRosterRead_(ssId, multi) {
  if (!CAP_SINGLE_MEMO_ || !(CAP_SINGLE_MEMO_.exp > Date.now())) CAP_SINGLE_MEMO_ = { exp: Date.now() + CAP_SINGLE_MEMO_MS, m: {} };
  var mm = CAP_SINGLE_MEMO_.m;
  try {
    var sh = SpreadsheetApp.openById(ssId).getSheetByName('roster');
    if (!sh) throw new Error('沒有 roster 分頁：' + String(ssId).slice(-6));
    var res = readSheetAsObjects(sh), heads = (res && res.headers) || [];
    if (heads.indexOf('name') < 0 || heads.indexOf('active') < 0) throw new Error('roster 表頭缺 name／active：' + String(ssId).slice(-6));
    if (!Array.isArray(res.rows)) throw new Error('roster 讀回來不是列：' + String(ssId).slice(-6));
    var pairs = res.rows.filter(function (r) { return r && String(r.active).toLowerCase() === 'true'; })
      .map(function (r) { return [restName_(r.name), String(r.emp_id === undefined || r.emp_id === null ? '' : r.emp_id)]; })
      .filter(function (x) { return x[0] !== ''; });
    var names = pairs.map(function (x) { return x[0]; }), ids = pairs.map(function (x) { return x[1]; });
    mm[ssId] = { ok: names, ids: ids };
    try { CacheService.getScriptCache().put('cgs:' + ssId, JSON.stringify({ v: 1, store: String(ssId), n: names.length, names: names }), CAP_SINGLE_CACHE_S); } catch (e) {}
    if (multi) try { CacheService.getScriptCache().put(CAP_MULTI_CK + ssId, JSON.stringify({ v: 1, store: String(ssId), n: names.length, names: names, ids: ids }), CAP_SINGLE_CACHE_S); } catch (e) {}
    return { names: names, ids: ids };
  } catch (e) { mm[ssId] = { err: String(e && e.message || e) }; throw e; }
}
var CAP_MULTI_CK = 'cgm:';
/** 一家店在職 {names, ids}（多店寬限用）：同一次執行的記憶（失敗＝丟錯；成功而且有工號＝用）→ 跨執行快取 cgm:（內容要合格）→ 開試算表重讀。
 *  合格＝{v:1, store:<完整 ID>, n, names:[非空字串], ids:[字串]}、兩個陣列長度都是 n；不合格一律重讀。 */
function capGraceRosterIds_(ssId) {
  var now = Date.now();
  if (!CAP_SINGLE_MEMO_ || !(CAP_SINGLE_MEMO_.exp > now)) CAP_SINGLE_MEMO_ = { exp: now + CAP_SINGLE_MEMO_MS, m: {} };
  var mm = CAP_SINGLE_MEMO_.m;
  if (Object.prototype.hasOwnProperty.call(mm, ssId)) {
    if (mm[ssId].err) throw new Error(mm[ssId].err);
    if (Array.isArray(mm[ssId].ids)) return { names: mm[ssId].ok, ids: mm[ssId].ids };
  }
  try {
    var hit = CacheService.getScriptCache().get(CAP_MULTI_CK + ssId), v = hit ? JSON.parse(hit) : null;
    if (v && typeof v === 'object' && v.v === 1 && v.store === String(ssId) && Array.isArray(v.names) && Array.isArray(v.ids) &&
        v.n === v.names.length && v.n === v.ids.length &&
        v.names.every(function (x) { return typeof x === 'string' && x !== ''; }) && v.ids.every(function (x) { return typeof x === 'string'; })) {
      mm[ssId] = { ok: v.names, ids: v.ids };
      return { names: v.names, ids: v.ids };
    }
  } catch (e) {}
  return capGraceRosterRead_(ssId, true);
}
/** 快取已經確定是多店（別家店的快取名冊裡有這個姓名）→ true；不開任何試算表，不確定就 false。
 *  capCheck_ 先問這個：多店者有快取時就不用讀班表（單店者多的只是幾次快取讀取）。 */
function capGraceMultiCached_(me) {
  try {
    var nm = (typeof restName_ === 'function') ? restName_(me && me.name) : '';
    if (!nm || typeof REST_PEERS_ === 'undefined' || !Array.isArray(REST_PEERS_)) return false;
    var selfId = getSS().getId();
    return REST_PEERS_.some(function (p) {
      if (!p || !p.ss || p.ss === selfId) return false;
      try { var names = capGraceRosterCached_(p.ss); return !!names && names.indexOf(nm) !== -1; } catch (e) { return false; }
    });
  } catch (e) { return false; }
}
function capGraceSingle_(me) {
  try {
    var nm = (typeof restName_ === 'function') ? restName_(me && me.name) : '';
    if (!nm || typeof REST_PEERS_ === 'undefined' || !Array.isArray(REST_PEERS_)) return false;
    var selfId = getSS().getId(), seen = {}, n = 0, selfIn = false;
    for (var i = 0; i < REST_PEERS_.length; i++) {
      var p = REST_PEERS_[i];
      if (!p || !p.ss) return false;
      if (seen[p.ss]) continue;
      seen[p.ss] = true; n++;
      var has = capGraceRosterNames_(p.ss).indexOf(nm) !== -1;
      if (p.ss === selfId) selfIn = has;
      else if (has) return false;
    }
    if (n < CAP_SINGLE_STORES) { Logger.log('CAP 寬限：REST_PEERS_ 只有 ' + n + ' 家（少於 ' + CAP_SINGLE_STORES + '），照舊'); return false; }
    return selfIn;
  } catch (e) { Logger.log('CAP 寬限讀名冊失敗（照舊）：' + e); return false; }
}

/* ── 班表寬限：兩家以上名冊在職的人（2026-12-15 主管「照建議改」，推翻 11/23「排除跨店的人」；設計 docs/cap10-newdef/sched-grace-multi.md）──
   起因：11/06 起跨店支援第一次打卡會自動在支援店名冊加一筆，約 17 人兩家名冊都在職；他們忘刷下班一律被寫系統卡，主管看不到忘刷。
   開關：程式常數 CAP_GRACE_MULTI_ON 恰為 true（九店整檔共用、一起生效），而且那家店 REST_CAP_ON 恰為 '2'。
   常數 false、REST_CAP_ON 是 '1'／'3'／'4' → 跟改版前逐位元組相同，連屬性讀取、讀表、快取鍵都相同（'4' 的「今天有別家店的卡就不給寬限」維持不變，主管 12/15 規格第 6 點）。
   為什麼不用指令碼屬性：判斷「關著」本身就要多讀一次屬性，tests/cap8-equiv.test.js E01（開關關＝主線逐位元組、屬性只多讀 CAP8_REST_ON）會紅；
   常數也讓九店與 mini（載入同一份 Cap10.js）不會一店開一店關（docs/cap10-newdef/sched-grace-multi.md 第 6、7 節）。
   只在 11/23 那條路（capGraceSingle_）不給的時候才走到這裡；給寬限要全部成立，任何一條不成立、任何讀取出錯 → 照舊收卡：
   ⓪門檻（2026-12-15 外部審查 B1：單店者的讀取要跟改版前逐次相同）：capCheck_ 本來就逐家讀 rpr: 名冊（capLeavesFor_），順手記下有這個姓名的別家店（peerHit）；
     peerHit 空、而且 capGraceMultiCached_ 也沒認出是多店 → 不進多店這條（不多開任何試算表、不多讀任何快取鍵）。門檻只會讓人「不進來」＝照舊收卡，不會多給。
   ①名冊（capGraceRosterMap_）：REST_PEERS_ 至少 CAP_SINGLE_STORES 家不同的試算表、每一家都有代碼、本店在裡面；九家名冊都讀取成功；
     這個姓名在每一家店都「至多一筆在職」，本店恰一筆而且就是本人工號；至少一家別店也有（只在本店的人＝11/23 那條路，這裡一律不給，行為逐案不變）。
   ②班表：先看本店、本人工號（同 capSchedEnd_ 的日期歸屬）。11/23 那條路已經讀過本店班表：讀取出過錯 → 照舊（RARE-3）；對到班 → 沿用、不重讀（B1），晚超過 30 分時還要同一份已讀到的班表嚴格判定也對到同一個下班（capSchedEndR_ 的 strict；截短但那格還在、同工號多列＝判不了＝照舊）。
     本店對到班 → 用它；本店「有排」但對不到（例假、休息、請假、上班卡比下班晚）→ 照舊；
     本店「確定完全沒排」（這期確定有發布、而且沒有這個工號的列，或那一格確定空白）→ 改看名冊對到的每一家別店、用那家店的工號查（同一套日期歸屬），恰好一家對到班才用；零家、兩家以上 → 照舊。
     判不了（RARE-1，capGraceDayInfo_ 回 bad）＝照舊：這期沒發布或快取索引沒有這期、那列的格子不是 28 格、格子不是物件或 t 不認得、W 班別找不到或格式怪、同工號多列、讀表出錯；
     本店、別家店都一樣（任何一家別店判不了＝整個照舊，2026-12-15 大腦定案審查疑問 3）。
   ③滿 10 那一刻比②的下班晚超過 CAP_GRACE_MIN 分鐘（同 11/23）。
   同一人認定＝restName_ 姓名去空白（同 restPeerEvents_）；兩個不同的人同名、各在一家店各一筆時分不出來，會拿到對方的班表判斷（主管 12/15 接受的殘餘風險）。 */
var CAP_GRACE_MULTI_ON = true;   // 多店寬限總開關（2026-12-15 大腦決定：出貨 true、九店只換版一次；部署＝九店 Cap10.js＋mala-gas、重啟快速通道）；退回＝換回上一版 Cap10.js，或改成 false 再換版
var CAP_SCHED_DAYS = 28;         // 一期幾格（SchedPub.gs 發布時擋 cells.length !== 28；capSchedPeriod_ 也是 28）
var CAP_SCHED_T_ = { '': 1, R: 1, H: 1, W: 1, L: 1 };   // 發布資料認得的格子（SchedPub.gs schedPubClean_：不認得的清成 ''）
/** 多店寬限用的嚴格版（RARE-1）：某店（班表店別 alias）某工號某天 →
 *  {k:'w', end}＝W 對到班別、算得出下班；{k:'none'}＝確定沒排（這期有發布、沒有這個工號的列，或那一格 t 空）；{k:'other'}＝有排但不是上班（R／H／L）；
 *  {k:'bad'}＝判不了（這期沒發布或快取沒有這期〔分不出來〕、列的格子不是 28 格〔缺、截短〕、格子不是物件、t 不認得、W 班別找不到／格式怪、同工號多列）。讀表丟錯往外丟。 */
function capGraceDayInfo_(alias, empId, d) {
  var pi = capSchedPeriod_(d);
  if (!pi) return { k: 'bad' };
  return capGraceDayInfoOf_(capGraceSched_(alias, pi.p), empId, d);
}
/** capGraceDayInfo_ 的判定部分（不讀表）：data＝那天那一期的班表（capGraceSched_ 回的）。capSchedEndR_ 用它對已讀到的班表做嚴格判定。 */
function capGraceDayInfoOf_(data, empId, d) {
  var pi = capSchedPeriod_(d);
  if (!pi) return { k: 'bad' };
  if (!data || !Array.isArray(data.rows)) return { k: 'bad' };
  var base = capMs_(d + 'T00:00:00+08:00');
  if (isNaN(base)) return { k: 'bad' };
  var row = null, n = 0;
  data.rows.forEach(function (r) { if (r && String(r.emp_id) === String(empId)) { row = r; n++; } });
  if (!row) return { k: 'none' };
  if (n > 1 || !Array.isArray(row.cells) || row.cells.length !== CAP_SCHED_DAYS) return { k: 'bad' };
  var cell = row.cells[pi.idx];
  if (!capGraceObj_(cell) || typeof cell.t !== 'string' || !Object.prototype.hasOwnProperty.call(CAP_SCHED_T_, cell.t)) return { k: 'bad' };
  if (cell.t === '') return { k: 'none' };
  if (cell.t !== 'W') return { k: 'other' };
  var end = capGraceRowEnd_(data, row, pi.idx, base);
  return end === null ? { k: 'bad' } : { k: 'w', end: end };
}
/** capSchedEnd_ 的「指定店、指定工號、嚴格」版（日期歸屬一字不差）：{k:'w', end}＝對到；{k:'none'}＝確定沒排（前一天、當天都確定）；
 *  {k:'other'}＝有排但對不到（R／H／L、上班卡不早於下班）；{k:'bad'}＝前一天或當天判不了。讀表丟錯往外丟（呼叫端＝照舊）。 */
function capGraceAtStrict_(alias, empId, inMs) {
  return capGraceAtStrictBy_(function (d) { return capGraceDayInfo_(alias, empId, d); }, inMs);
}
/** capGraceAtStrict_ 的日期歸屬部分：info(日期)＝那天的 capGraceDayInfo_ 結果（讀表或用已讀到的班表）。 */
function capGraceAtStrictBy_(info, inMs) {
  var d = capDay_(inMs), base = capMs_(d + 'T00:00:00+08:00');
  if (isNaN(base)) return { k: 'bad' };
  var P = info(capDay_(base - 43200000));
  if (P.k === 'bad') return P;
  if (P.k === 'w' && P.end > base && inMs < P.end) return P;
  var D = info(d);
  if (D.k === 'w') return inMs < D.end ? D : { k: 'other' };
  return D;
}
/** 九家名冊對這個姓名的判定 → {peers:[{code, id}]}（姓名在職的別家店、那家店唯一的工號）；判不了回 null（見上方①）。
 *  跟 capGraceSingle_ 不同：不在第一家有同名的別店就停，九家一律讀完（任何一家讀取失敗、同名多筆都要看到）。 */
function capGraceRosterMap_(me) {
  try {
    var nm = (typeof restName_ === 'function') ? restName_(me && me.name) : '';
    if (!nm || typeof REST_PEERS_ === 'undefined' || !Array.isArray(REST_PEERS_)) return null;
    var selfId = getSS().getId(), seen = {}, n = 0, selfOk = false, peers = [];
    for (var i = 0; i < REST_PEERS_.length; i++) {
      var p = REST_PEERS_[i];
      if (!p || !p.ss || !p.code) return null;
      if (seen[p.ss]) continue;
      seen[p.ss] = true; n++;
      var R = capGraceRosterIds_(p.ss), hit = [];
      R.names.forEach(function (x, j) { if (x === nm) hit.push(j); });
      if (hit.length > 1) { Logger.log('CAP 多店寬限：' + p.code + ' 同名在職 ' + hit.length + ' 筆，照舊'); return null; }
      if (p.ss === selfId) {
        if (hit.length !== 1 || R.ids[hit[0]] !== String(me.emp_id)) return null;
        selfOk = true;
      } else if (hit.length === 1) {
        if (!R.ids[hit[0]]) return null;   // 名冊那一筆沒有工號：查不了班表
        peers.push({ code: String(p.code), id: R.ids[hit[0]] });
      }
    }
    if (n < CAP_SINGLE_STORES) { Logger.log('CAP 多店寬限：REST_PEERS_ 只有 ' + n + ' 家（少於 ' + CAP_SINGLE_STORES + '），照舊'); return null; }
    return selfOk ? { peers: peers } : null;
  } catch (e) { Logger.log('CAP 多店寬限讀名冊失敗（照舊）：' + e); return null; }
}
/** 多店寬限判斷（上方①②③）：給寬限回 true；其他一律 false（＝照舊收卡）。due＝capJudge_ 的 r.due（本店那一段：in 上班卡、at 滿 10 那一刻）。
 *  own＝11/23 那條路讀本店班表的結果 {end, err}（capSchedEndR_）；那條路沒讀（capGraceMultiCached_ 已認出多店）＝null，這裡自己讀。
 *  讀取順序（省讀取）：本店（沿用 own；沒對到才用嚴格版重讀）→ 本店有班沒晚 30、有排對不到、判不了就停 → 名冊（10 分鐘快取）→ 本店確定沒排才讀別家店班表。
 *  這段期間寬限班表讀取只要出過錯（CAP_GRACE_RD_ERR_ 變了）＝照舊。 */
function capGraceMulti_(me, due, own) {
  var e0 = CAP_GRACE_RD_ERR_, lim = CAP_GRACE_MIN * 60000;
  try {
    if (own && own.err) return false;                                     // RARE-3：11/23 那條路讀本店班表出過錯 → 不靠第二次讀取給寬限
    var end = own ? own.end : null;
    if (end !== null && !(due.at - end > lim)) return false;              // B1：本店有班、沒晚超過 30 分 → 沿用那次結果，不重讀
    if (end !== null && !(own.strict && own.strict.k === 'w' && own.strict.end === end)) return false;   // 2b：寬鬆讀到班、同一份班表嚴格判不了（截短但那格還在、同工號多列）→ 照舊
    if (end === null) {
      var self = capSelf_();
      if (!self.code) return false;
      var o = capGraceAtStrict_(self.code === 'gf' ? '' : self.code, me.emp_id, due.in);
      if (o.k === 'w') { end = o.end; if (!(due.at - end > lim)) return false; }
      else if (o.k !== 'none') return false;                              // 有排對不到、判不了（RARE-1）→ 照舊、不看別家店
    }
    var map = capGraceRosterMap_(me);
    if (!map || !map.peers.length) return false;
    if (end === null) {
      var found = [];
      for (var i = 0; i < map.peers.length; i++) {
        var p = map.peers[i], x = capGraceAtStrict_(p.code === 'gf' ? '' : p.code, p.id, due.in);
        if (x.k === 'bad') { Logger.log('CAP 多店寬限：' + p.code + ' 班表判不了，照舊'); return false; }
        if (x.k === 'w') found.push(x.end);
      }
      if (found.length !== 1) { if (found.length > 1) Logger.log('CAP 多店寬限：' + found.length + ' 家別店都對到班，照舊'); return false; }
      end = found[0];
    }
    if (CAP_GRACE_RD_ERR_ !== e0) return false;
    return due.at - end > lim;
  } catch (e) { Logger.log('CAP 多店寬限判斷失敗（照舊）：' + e); return false; }
}
/** capCheck_ 的寬限判斷：先走 11/23 那條路（順序、讀取一個字沒改：capGraceMultiCached_ → capSchedEnd_ → 比 30 分 → capGraceSingle_）；
 *  不給時，CAP_GRACE_MULTI_ON 恰為 true、REST_CAP_ON 恰為 '2'、而且有機會是多店（peerHit 有別家店，或 capGraceMultiCached_ 已認出）才看多店。
 *  peerHit＝capLeavesFor_ 順手記下的「rpr: 名冊有這個姓名的別家店代碼」（沒帶＝當成沒有＝不進多店）。 */
function capGraceOk_(me, due, cv, peerHit) {
  var own = {}, mc = capGraceMultiCached_(me);
  if (!mc && capGraceLate_(me.emp_id, due.in, due.at, own) && capGraceSingle_(me)) return true;
  if (CAP_GRACE_MULTI_ON !== true || cv !== CAP_GRACE_VAL) return false;
  if (!mc && !(Array.isArray(peerHit) && peerHit.length)) return false;   // B1 門檻：單店者到這裡就停（不多讀）
  return capGraceMulti_(me, due, Object.prototype.hasOwnProperty.call(own, 'end') ? own : null);   // 沒讀（mc）＝null：多店那條自己用嚴格版讀
}

/* ── 8 小時日：休息日、例假（2026-12-03）──
   主管原話：「我要同仁是排定休假加班的人在出勤時間第八個小時系統自動鎖卡（比照現行10小時），做得到嗎」
            「實際工時滿 8 小時（扣休息）。」「班表還沒排、或系統讀不到班表時，不要鎖。」
            休息：「鎖卡要依照打卡紀錄」（讀法二：兩條都只照打卡紀錄，不看班別休息分鐘）。
            國定假日：一度說「國定假日出勤算在內」，改定「國定假日是同正常出勤」＝國定假日照 10。
   規則（一句話）：開關開著、本店那段上班卡那天在本店已發布班表上那一格是休息日 H 或例假 R → 門檻 8 小時；其他（上班 W、請假 L 含 L國、空白）一律 10。
     已達時數跟 10 小時同一個算法、同一支函式（capDayMs_：打卡每張取整 15 分＋已核准請假／出差；央廚、總部扣固定不打卡休息；門市不另扣）。
   ①開關：指令碼屬性 CAP8_REST_ON 恰為 '1'（屬「新增限制」：沒設、填錯＝關）。只在 REST_CAP_ON 開著時才讀（capCheck_），關著＝needOf 不給＝逐位元組跟改版前一樣。
     mini 經 RelayG.gs RELAYG_PROPS_ 拿到同一個值（mini 擋卡引擎的屬性只有那幾個）。
   ②哪天：看「那段上班卡那天」（跨午夜算開始那天，同收卡）；擋上班卡（沒在上班）看今天。只看本店（REST_PEERS_ 本店代碼）本人工號的已發布班表格子。
     別家店的那段＝10（寫卡的是那家店、它自己判；本店只照它寫的卡擋，兩家店開關或班表不同步時不會多出「沒卡卻鎖」）。
   ③班表要「穩定」：那期發布時間（sched_pub updated_at）要早於「那段上班卡（擋上班卡時＝現在）」至少 CAP8_STABLE_MIN 分鐘。
     當天中途才發布、或剛重發 → 這段照 10（不追溯鎖）；也讓 mini（班表副本最多晚約 10 分）跟 Google 看到同一版才生效。
   ④讀不到、沒發布、沒有這個人、格子空白、updated_at 讀不懂 → 10。
   ⑤國定假日剛好排成 H 或 R → 照格子（8）；國定假日排上班、排 L國 卻來上班 → 10。不讀薪資的國定假日清單。 */
var CAP_REST_H = 8;
var CAP8_PROP = 'CAP8_REST_ON';
var CAP8_STABLE_MIN = 20;          // ③：Google 快取 5 分；mini 班表副本 5 分＋快取 5 分；留餘裕
var CAP_LEAVE_ODD_H = 10;          // 假單本身 ≥ 這麼多小時＝資料異常（capLiveLeaves_）；是資料檢查界線，不是門檻，不隨 8 小時日變（變了反而讓 8 小時日少算假單、可能比 10 小時晚鎖）
var CAP8_CK = 'cap8s1:';           // 8 小時日用的班表快取（只留格子種類、發布時間；跟寬限 capgr1:／補缺卡 capfl1: 分開，'1'／'2' 的快取一個字不動）

/** 門檻（小時）：所有用到門檻的地方都經這裡（tests/cap8-restday.test.js 掃原始碼鎖住）。
 *  needOf 沒給＝10；別家店那段（store 有值）＝10；needOf 回的不是 8 一律 10；任何錯＝10。 */
function capNeedH_(needOf, day, refMs, store) {
  if (typeof needOf !== 'function' || store) return CAP_H;
  try { return needOf(day, refMs) === CAP_REST_H ? CAP_REST_H : CAP_H; } catch (e) { return CAP_H; }
}
/** 鎖住時字句要講幾小時（不影響鎖）：照那張系統卡本身推——那一刻那天的時數沒滿 10 就是 8 小時日收的。
 *  不重讀班表（審查第 1 輪殘餘：班表重發後同一張卡會改講別的門檻）；卡列不另記門檻（不改試算表欄位）。 */
function capLockNeedH_(needOf, segs, lastSys, brk, leaves) {
  try {
    var s = null;
    segs.forEach(function (x) { if (!x.lone && x.out === lastSys.ms) s = x; });
    if (!s) return CAP_H;
    var day = capDay_(s.in);
    // 假單照寫卡當時的篩法（capJudge_ 正在上班那段＝capLiveLeaves_(…, 那段上班卡, …)）：上班後才核准的假單寫卡時沒算，這裡也不算（2026-12-04，不然 8 小時日收的卡會被講成 10）
    return capDayMs_(segs, null, lastSys.ms, day, brk, capLiveLeaves_(leaves, day, s.in, brk)).total < CAP_H * 3600000 ? CAP_REST_H : CAP_H;
  } catch (e) { return CAP_H; }
}
/** 開關值 → needOf(day, refMs)（回 8 或 10）或 null（關）。同一個 needOf 內同一天、同一個參考時刻只算一次。 */
function capMakeNeed_(me, v8, fresh) {
  if (v8 !== '1') return null;
  var memo = {}, self = null, pubs = {};   // pubs：同一個 needOf 內同一店＋期只讀一次（fresh 也是：一次判斷重讀一次）
  return function (day, refMs) {
    var mk = day + '|' + refMs;
    if (Object.prototype.hasOwnProperty.call(memo, mk)) return memo[mk];
    var h = CAP_H;
    try {
      if (self === null) self = capSelf_();
      if (self.code) h = capRestDayH_(self.code === 'gf' ? '' : self.code, String(me.emp_id), day, refMs, fresh, pubs);
    } catch (e) { h = CAP_H; }
    memo[mk] = h;
    return h;
  };
}
/** 本店（班表店別 alias）本人某天的門檻：8（休息日 H、例假 R）或 10。 */
function capRestDayH_(alias, empId, day, refMs, fresh, pubs) {
  var pi = capSchedPeriod_(day);
  if (!pi) return CAP_H;
  var pk = alias + '|' + pi.p, data;
  if (pubs && Object.prototype.hasOwnProperty.call(pubs, pk)) data = pubs[pk];
  else { data = capRestSched_(alias, pi.p, fresh); if (pubs) pubs[pk] = data; }
  if (!data || typeof data.u !== 'number' || !(data.u + CAP8_STABLE_MIN * 60000 <= refMs)) return CAP_H;   // ③④
  var cells = Object.prototype.hasOwnProperty.call(data.e, empId) ? data.e[empId] : null;
  if (typeof cells !== 'string' || cells.length <= pi.idx) return CAP_H;
  var c = cells.charAt(pi.idx);
  return (c === 'R' || c === 'H') ? CAP_REST_H : CAP_H;                    // 上班、請假（含 L國）、空白、不認得＝10
}
/** sched_pub 一格 → 一個字：R／H／W／L（含 L國）、其他（空白、壞）＝'_'。 */
function capRestCellCh_(c) {
  if (!capGraceObj_(c) || typeof c.t !== 'string') return '_';   // t 一定要是字串（["H"] 這種不認，審查第 1 輪）
  var t = c.t;
  return (t === 'R' || t === 'H' || t === 'W' || t === 'L') ? t : '_';
}
/** sched_pub 一列 → {u: 發布時間毫秒|null, e:{工號: 28 個字}}；資料壞或沒發布（墓碑）回 null。 */
function capRestSlim_(dataStr, updatedAt) {
  if (!dataStr) return null;
  var data;
  try { data = JSON.parse(String(dataStr)); } catch (e) { return null; }
  if (!capGraceObj_(data) || !Array.isArray(data.rows)) return null;
  var u = capMs_(String(updatedAt === null || updatedAt === undefined ? '' : (Object.prototype.toString.call(updatedAt) === '[object Date]' ? updatedAt.toISOString() : updatedAt)));
  // 發布時間取到秒（審查第 1 輪：Sheets 若存成帶毫秒的日期物件，relay_pull 會截到秒；兩邊一律取到秒才會算出同一個結果）
  var out = { u: isNaN(u) ? null : Math.floor(u / 1000) * 1000, e: {} }, BAD = new Array(29).join('_');
  data.rows.forEach(function (r) {
    if (!capGraceObj_(r)) return;
    var cells = Array.isArray(r.cells) ? r.cells : [], ch = '', id = String(r.emp_id);
    for (var i = 0; i < 28; i++) ch += capRestCellCh_(cells[i]);
    // 同一個工號兩列：內容一樣照用；不一樣＝不確定 → 整列當空白（＝10）（審查第 1 輪：原本後面那列為準，[W, H] 會用 H）
    out.e[id] = Object.prototype.hasOwnProperty.call(out.e, id) && out.e[id] !== ch ? BAD : ch;
  });
  return out;
}
function capRestOk_(x) {
  return capGraceObj_(x) && x.v === 1 && (x.u === null || typeof x.u === 'number') && capGraceObj_(x.e) &&
    Object.keys(x.e).every(function (k) { return typeof x.e[k] === 'string' && /^[RHWL_]{28}$/.test(x.e[k]); });
}
/** 某店某期（8 小時日用的精簡版）；沒發布回 null。讀 sched_pub（光復試算表）丟的錯往外丟（呼叫端＝10）。快取 CAP_SCHED_CACHE_S。 */
function capRestSched_(alias, period, fresh) {
  var k = alias + '|' + period, cache = CacheService.getScriptCache(), idx;
  try { idx = fresh ? undefined : capGraceParse_(cache.get(CAP8_CK + 'i')); } catch (e) { idx = undefined; }   // fresh＝寫卡、擋卡前確認：不用快取（讀完照樣重寫快取）
  if (capGraceObj_(idx) && idx.v === 1 && capGraceObj_(idx.k)) {
    if (!Object.prototype.hasOwnProperty.call(idx.k, k)) return null;
    var hit;
    try { hit = capGraceParse_(cache.get(CAP8_CK + 'd:' + k)); } catch (e) { hit = undefined; }
    if (capRestOk_(hit)) return hit;
  }
  var me = capSelf_(), ss = null;
  try { ss = me.isGf ? getSS() : (me.gfSs ? SpreadsheetApp.openById(me.gfSs) : null); } catch (e) { ss = null; }
  if (!ss) return null;
  var sh = ss.getSheetByName('sched_pub'), all = {}, put = {}, ik = {}, seen = {};
  if (sh) {
    var vals = sh.getDataRange().getValues();
    for (var r = 1; r < vals.length; r++) {
      var kk = String(vals[r][0]) + '|' + String(vals[r][1]);
      // 同一店＋期出現兩列（正常一店一期一列，SchedPub.gs 就地更新）＝不確定 → 當沒發布（＝10）；墓碑、壞資料也是沒發布（審查第 1 輪：舊 H 列＋後面墓碑時舊 H 不可再用）
      var slim = seen[kk] ? null : capRestSlim_(vals[r][3], vals[r][5]);
      seen[kk] = true;
      if (!slim) { delete all[kk]; delete ik[kk]; delete put[CAP8_CK + 'd:' + kk]; continue; }
      slim.v = 1; all[kk] = slim; ik[kk] = 1;
      put[CAP8_CK + 'd:' + kk] = JSON.stringify(slim);
    }
  }
  put[CAP8_CK + 'i'] = JSON.stringify({ v: 1, k: ik });
  try { cache.putAll(put, CAP_SCHED_CACHE_S); } catch (e) { Logger.log('CAP8 班表快取寫不進去（下次再讀）：' + e); }
  return Object.prototype.hasOwnProperty.call(all, k) ? all[k] : null;
}
/* ── 8 小時日：核定不能超過系統下班卡（2026-12-04 外部審查第 1 輪擋項 4）──
   主管原話：審查規則題「1 甲、2 甲」＝「不可以補，休假日上限就是 8 小時，超過的不計」；「文字照這個，已鎖卡後班表改回維持不解除」
            ＝核定擋下的字「休假日出勤上限 8 小時，核定不能超過系統下班卡 HH:MM」（一字不改）。
            12/05「休假日鎖卡兩題都選甲」：題 2 甲＝沒有系統鎖卡的休假日，主管核定也擋在 8 小時內（合計規則同有鎖卡日，字句用合計那句）。
   為什麼要這道：現行核定綁單（Requests.gs reqBindCheck_）超過系統卡不到 30 分（例 18:15）會過、該店 REQ_BIND_FROM=off 全放，
            主管就能把被收掉的時數核回來。入口四條（Code.gs router、Liff mgr_approve、mgr_approve_check、DUTY_AUTH 寫回）都經 reqBindCheck_，
            所以由它開頭呼叫這支；Google 與 mini 擋卡引擎載入同一份 Cap10／Requests。
   規則：開關 CAP8_REST_ON 恰為 '1'、核定有上班時段或表單出差欄時數 > 0（整天出差），而且那天是下面兩種之一：
     甲、本店打卡紀錄那天有「8 小時日收的系統下班卡」→ 任一核定時段結束晚於那張卡（取到分鐘）＝擋；或合計超過 8 小時＝擋。
       「8 小時日收的」只照卡本身判（跟鎖卡字句同一支 capLockNeedH_：那一刻那天出勤含已核准請假／出差未滿 10 小時），
       不重讀班表 → 鎖卡後班表改回上班日照樣擋（＝維持不解除）。
     乙、（12/05 題 2 甲）本店那天沒有任何系統卡，而收卡開著（REST_CAP_ON）、本店已發布班表那天是休息日 H／例假 R（跟鎖卡同一支 capRestDayH_，
       快取說是 H／R 再略過快取重讀確認；穩定的參考時刻＝那天本店第一張上班卡、核定最早開始，取較早的，都沒有＝那天 00:00）→ 合計超過 8 小時＝擋。
       那天有系統卡但都是 10 小時日收的＝當時就是照 10 鎖的日子，不走乙（照卡判，同甲）。
   合計（甲、乙同一套；每一項先換成整數分鐘再加，超過 480 分＝擋；12/05 審查第 2 輪擋項 3：原本本店用未取整分鐘、別家用已取整到 0.01 小時的核定值，
     正好 8 小時被誤擋。核定時段都是 HH:MM＝整數分鐘，存進 approved_hours 取到 0.01 小時誤差不到 0.3 分，換回分鐘四捨五入就是原本的分鐘）：
     本次核定各段（照填）＋表單出差欄（＝approved_hours 的口徑，薪資照這個付；12/05 擋項 1：原本漏了出差欄）
     ＋本店已核准請假（有時段：扣掉跟核定時段重疊的、扣不打卡休息帶、重疊的單只算一次；只填時數：照單上時數）
     ＋本店已核准出差單（同請假；表單出差欄有填時數＝核定已含出差，出差單不再另加，同 Requests.gs reqPeerOne_）
     ＋別家店那天最新核定 approved_hours＋別家已核准請假（別家已核定就不加它的出差單）。
   不擋（照現行）：開關不是 '1'（不讀任何表）、沒有上班時段也沒有出差時數、那天的系統卡是 10 小時日收的、乙的班表不是 H／R、沒發布、不穩定、讀不到、收卡關著，
     資料不完整（讀表出錯、那天在系統卡之前有配不成段的卡、要看別家店卻沒有姓名或別家讀不到）——拿不準不擋，跟「讀不到班表不要鎖」同方向。
   別家店那段的系統卡寫在那家店（capWrite_ 只寫本店段落），由那家店核定時擋；這家店核定只加別家的核定時數，不讀別家的系統卡。 */
var CAP8_APPROVE_ERR = 'cap8_over';
var CAP8_AP_NOTE_ = null;   // 這次核定的查核標記（別家店讀不到放行＝'peer_unread'）；Requests.gs reqMgrApproveHomeIn_ 每次核定前清掉、核定後帶進回應 cap8_note（不顯示給主管）
var CAP8_AP_DRY_ = false;   // 這次核定是不是只檢查（dry_run）：Requests.gs reqMgrApproveHomeIn_ 照 body.dry_run 設、結束歸 false。沒設（Code.gs router 直進 handleMgrApprove 等）＝當成真的寫入（乙一律重讀，寧慢不漏）
var CAP8_AP_MEMO_ = (typeof WeakMap === 'function') ? new WeakMap() : null;   // 同一次核定（handleMgrApprove 最多叫 3 次 reqBindCheck_）共用讀到的資料；鍵＝那次讀的申請表陣列，下一次核定是新陣列＝不會沿用
/** 核定檢查：回 null（不擋）或擋下的回應 {ok:false, error:'cap8_over', message, probs, need_doc:false, sys_hm}（乙沒有系統卡：sys_hm null）。
 *  periods：[{startMs, endMs}]（Code.gs handleMgrApprove 算好的，跨夜 end +1 天）；name：名冊姓名（讀別家店用，沒有＝要讀別家時不擋）；
 *  rows：這次核定已讀好的申請表（reqBindCheck_ 的 opt.rows；有給就不再讀 requests、也拿來當同一次核定的快取鍵；沒給＝自己讀）；
 *  tripH：核定表單出差欄的時數（reqBindCheck_ 的 opt.trip_hours＝Code.gs tripHours；沒給＝0）。
 *  apH：這次要寫進 approved 的 approved_hours（reqBindCheck_ 第 4 個參數＝Code.gs approvedHours＝時段＋出差欄、取到 0.01）。
 *    本次核定（時段＋出差欄）這一項就用它換分鐘：Math.round(apH × 60)，跟別家 approved_hours 換分鐘同一支算法（12/05 第 3 輪後擋項 1：
 *    原本時段分鐘＋出差欄×60 分開取整，475 分＋0.09 小時＝480 放行、實際寫 8.01；別家讀 8.01 也是 481）。沒給或不是數字＝照原本時段＋出差欄算；兩者取較大。 */
function capApproveCap8_(ss, empId, date, periods, name, rows, tripH, apH) {
  var v8;
  try { v8 = PropertiesService.getScriptProperties().getProperty(CAP8_PROP); } catch (e) { return null; }
  if (v8 !== '1') return null;                                         // 關：什麼表都不讀、不擋
  var trip = Number(tripH);
  if (!(isFinite(trip) && trip > 0)) trip = 0;
  if (!Array.isArray(periods) || !(periods.length || trip > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return null;
  try {
    var st0 = null;
    periods.forEach(function (p) { var a = Number(p && p.startMs); if (isFinite(a) && (st0 === null || a < st0)) st0 = a; });
    var mk = String(empId) + '|' + date + '|' + st0, memo = null, d;
    if (CAP8_AP_MEMO_ && Array.isArray(rows)) { memo = CAP8_AP_MEMO_.get(rows); if (!memo) { memo = {}; CAP8_AP_MEMO_.set(rows, memo); } }
    if (memo && Object.prototype.hasOwnProperty.call(memo, mk)) d = memo[mk];
    else { d = capApproveCard_(ss, String(empId), date, name, rows, st0, CAP8_AP_DRY_ !== true); if (memo) memo[mk] = d; }
    if (d && d.unread) { CAP8_AP_NOTE_ = 'peer_unread'; Logger.log('CAP8 核定檢查：別家店讀不到，放行（回應帶 cap8_note）'); return null; }
    if (!d) return null;                                                 // 不是休假日（沒有 8 小時日收的系統卡、乙也不成立）或拿不準
    var text = null;
    if (d.sys !== null && periods.some(function (p) { return p && Number(p.endMs) > Math.floor(d.sys / 60000) * 60000; })) {   // 取到分鐘（字句也只講到分）
      text = '休假日出勤上限 8 小時，核定不能超過系統下班卡 ' + capHm_(d.sys);
    } else {
      // 合計：每一項先換成整數分鐘（見節首「合計」）
      var work = [], min = 0, own = 0, lv = d.lv.filter(function (l) { return !(trip > 0 && l.kind === 'trip' && !l.store); });   // 表單出差欄有時數：本店出差單不另加
      periods.forEach(function (p) { var a = Number(p && p.startMs), b = Number(p && p.endMs); if (b > a) { work.push([a, b]); own += Math.round((b - a) / 60000); } });
      own += Math.round(trip * 60);
      // 照要寫進去的 approved_hours（擋項 1）。取兩者較大：正常呼叫（Code.gs approvedHours＝round2(時段＋出差欄)）較大的一定是它
      //（窮舉 0–720 分×出差欄 0–10 小時：時段＋出差欄分開取整 > 480 而寫入值 ≤ 8.00 的組合 0 組）；沒給、不是數字或比時段還小（呼叫端傳錯）＝不比原本鬆
      var ah = Number(apH);
      min += (apH !== '' && apH !== null && apH !== undefined && isFinite(ah) && ah >= 0) ? Math.max(own, Math.round(ah * 60)) : own;
      min += Math.round(capLeaveMs_(lv, date, work, d.brk, Infinity, true) / 60000);   // 每張單先換整數分鐘（擋項 2）
      lv.forEach(function (l) { if (l.day === date && (l.a === null || l.b === null) && l.ms > 0) min += Math.round(l.ms / 60000); });
      min += Math.round((d.peerWork || 0) / 60000);
      var sum = min * 60000;
      // 結束時間沒晚於系統卡（或乙沒有系統卡）、合計超過（主管 12/04「都照推薦」A）：N 取到小數一位、整數不帶 .0；無條件進位，免得超過一點點卻顯示「合計 8 小時」
      if (min > CAP_REST_H * 60) text = '休假日出勤上限 8 小時，這次核定合計 ' + String(Math.ceil(sum / 360000 - 1e-9) / 10) + ' 小時，請調整到 8 小時內';
    }
    if (text === null) return null;
    return { ok: false, error: CAP8_APPROVE_ERR, message: text, probs: [{ rule: CAP8_APPROVE_ERR, text: text }], need_doc: false, sys_hm: d.sys !== null ? capHm_(d.sys) : null };
  } catch (e) { Logger.log('CAP8 核定檢查讀不到資料（不擋）：' + e); return null; }
}
/** 那天是不是要擋的休假日 → {sys: 系統卡時間（乙＝null）, lv: 那天已核准請假／出差（本店＋別家，別家已核定的不含出差單）, brk, peerWork: 別家那天核定時數（毫秒，整數分鐘）}；
 *  不是或拿不準回 null；要看別家店卻讀不到回 {unread:true}。st0＝核定最早開始（乙的參考時刻用；沒有時段＝null）。讀表丟錯往外丟（呼叫端＝不擋）。
 *  fresh：真的要寫入（不是 dry_run）＝別家申請表略過快取直接讀（甲、乙都是；只在要讀別家時才讀，12/05 第 3 輪後擋項 4＋補修 2）；
 *    乙的班表見 capApproveRestDay_（快取說不是 H／R 時，參考時刻已過就照快取、還沒到才重讀）。 */
function capApproveCard_(ss, emp, date, name, rows, st0, fresh) {
  var day0 = capMs_(date + 'T00:00:00+08:00');
  if (isNaN(day0)) return null;
  var since = day0 - CAP_LOOKBACK_H * 3600000;
  var tEv0 = Date.now();      // 只檢查分段計時（2026-12-14）：本店 events 從最底下往上讀（不走 READ_MEMO_，每人都重讀）
  var evRows = readEventsSince(ss.getSheetByName('events'), since).rows;
  if (typeof chkTE_ === 'function') chkTE_('cap8_ev', Date.now() - tEv0);
  var own = evRows
    .filter(function (e) { return String(e.emp_id) === emp && !String(e.mirror_src || ''); })
    .map(function (e) { return { ts: normCellTs(e.ts), type: String(e.type), status: String(e.status), source: String(e.source || ''), store: '' }; });
  var counted = capCounted_(own), cards = counted.filter(function (e) { return e.source === CAP_SRC && e.type === 'out'; });   // 由早到晚
  var brk = capBreak_(), leaves = capLeaveItems_(Array.isArray(rows) ? rows : capReqRows_(ss, [date]), [emp], '', [date], Date.now());
  var peers = typeof REST_PEERS_ !== 'undefined' && REST_PEERS_.length;
  var peer = null, dayCard = false;   // peer：要的時候才讀別家店 {ev, lv, lvSum, work}；讀不到＝false。dayCard：那天那段有系統卡（不論 8／10）
  for (var i = 0; i < cards.length; i++) {
    var S = cards[i].ms, h = capApproveCardH_(own, S, date, brk, leaves);
    if (h === 0) continue;                                             // 不是這天那段的卡
    dayCard = true;
    if (h === null) return null;                                       // 拿不準
    if (h !== CAP_REST_H) continue;                                    // 10 小時日收的（CAP_H）
    var lvSum = leaves, pw = 0;
    if (peers) {                                                       // 本店看起來未滿 10：別家店的時數、請假也要算進去才知道
      if (peer === null) peer = capApprovePeers_(String(name || ''), since, date, false, fresh);   // 真寫入：別家申請表不用快取（12/05 補修 2）
      if (peer === false) return { unread: true };                     // 別家店讀不到：放行，回應帶標記（reqMgrApproveHomeIn_）
      if (peer.ev.length || peer.lv.length) h = capApproveCardH_(own.concat(peer.ev), S, date, brk, leaves.concat(peer.lv));
      if (h !== CAP_REST_H) { if (h === null) return null; continue; }
      lvSum = leaves.concat(peer.lvSum); pw = peer.work;
    }
    return { sys: S, lv: lvSum, brk: brk, peerWork: pw };
  }
  if (dayCard) return null;                                            // 那天的系統卡都是 10 小時日收的＝照 10 鎖的日子
  // 乙（12/05 題 2 甲）：那天沒有系統卡 → 看本店已發布班表
  var ref = st0;
  counted.forEach(function (e) { if (e.type === 'in' && capDay_(e.ms) === date && (ref === null || e.ms < ref)) ref = e.ms; });
  if (!capApproveRestDay_(emp, date, ref === null ? day0 : ref, fresh)) return null;
  if (!peers) return { sys: null, lv: leaves, brk: brk, peerWork: 0 };
  var pr = capApprovePeers_(String(name || ''), since, date, true, fresh);
  if (pr === false) return { unread: true };
  return { sys: null, lv: leaves.concat(pr.lvSum), brk: brk, peerWork: pr.work };
}
/** 乙：收卡開著（REST_CAP_ON，同 capCheck_）而且本店已發布班表那天是 H／R、在 refMs 之前已穩定（跟鎖卡同一支 capMakeNeed_／capRestDayH_）。出錯＝false。
 *  一律先用快取判；快取說是 H／R → 略過快取重讀一次確認（同 capCheck_ 寫卡前那道），重讀後不是就不擋。
 *  快取說不是 H／R：
 *    參考時刻 refMs 已經過了（≤ 現在；事後核定、當天核定幾乎都是）→ 照快取，不重讀（上班日核定跟 9006570 一樣快，12/05 補修 1）。
 *      為什麼快取這時跟重讀一定同結果：快取最多是 CAP_SCHED_CACHE_S（5 分）前讀的；之後才發布的班表 updated_at ＞ 現在−5 分（mini 副本再晚約 5–10 分），
 *      要算「穩定」得 updated_at＋20 分 ≤ refMs ≤ 現在 → 發布要早於現在−20 分，比快取讀的時間還早＝快取裡已經有它。所以 refMs 已過時，快取漏掉的發布一定還不穩定、重讀也是 10。
 *    refMs 還沒到（事先核定未來的日子，12/05 第 3 輪後擋項 3 的例子）而且是真的要寫入（fresh）→ 略過快取重讀班表判。dry_run 照快取。 */
function capApproveRestDay_(emp, date, refMs, fresh) {
  var t0 = Date.now();      // 只檢查分段計時（2026-12-14）：班表快取沒中時會去讀 sched_pub（光復試算表）
  try { return capApproveRestDayRaw_(emp, date, refMs, fresh); } finally { if (typeof chkTE_ === 'function') chkTE_('cap8_sched', Date.now() - t0); }
}
function capApproveRestDayRaw_(emp, date, refMs, fresh) {
  try {
    if (!capOnV_(capPropRead_())) return false;
    if (capNeedH_(capMakeNeed_({ emp_id: emp }, '1'), date, refMs, '') !== CAP_REST_H && !(fresh && refMs > Date.now())) return false;
    return capNeedH_(capMakeNeed_({ emp_id: emp }, '1', true), date, refMs, '') === CAP_REST_H;
  } catch (e) { return false; }
}
/** 系統卡 S 是哪一種：CAP_REST_H＝8 小時日收的、CAP_H＝10 小時日收的、0＝不是 date 那天那段的卡、null＝拿不準（那天 S 之前有配不成段的卡）。 */
function capApproveCardH_(evs, S, date, brk, leaves) {
  var segs = capSegs_(evs, S, null).segs, seg = null, lone = false;
  segs.forEach(function (x) {
    if (x.lone) { if (capDay_(x.in) === date && x.in <= S) lone = true; return; }
    if (x.out === S && !x.store) seg = x;
  });
  if (!seg || capDay_(seg.in) !== date) return 0;
  if (lone) return null;
  return capLockNeedH_(null, segs, { ms: S }, brk, leaves) === CAP_REST_H ? CAP_REST_H : CAP_H;
}
/** 別家店（REST_PEERS_，同名在職）這段期間的卡（ev）＋那天已核准請假／出差（lv：判卡用；lvSum：核定合計用，那家已核定就不含它的出差單）＋那天核定時數（work，毫秒）；
 *  任何一家讀不到回 false（拿不準）。有別家店卻沒有姓名也回 false。noEv：不讀別家的卡（乙只要核定時數與請假，ev 回 []）。
 *  work：每筆 approved_hours 先換成整數分鐘再加（見節首「合計」）。fresh：別家申請表略過快取直接讀（乙真的要寫入時，12/05 第 3 輪後擋項 4）。 */
function capApprovePeers_(name, sinceMs, date, noEv, fresh) {
  var t0 = Date.now();      // 只檢查分段計時（2026-12-14）：只量時間、不改任何結果
  try { return capApprovePeersRaw_(name, sinceMs, date, noEv, fresh); } finally { if (typeof chkTE_ === 'function') { chkTE_('cap8_peers', Date.now() - t0); chkTE_('cap8_peers_n', 1); } }
}
function capApprovePeersRaw_(name, sinceMs, date, noEv, fresh) {
  var selfId = '', ev = [], lv = [], lvSum = [], work = 0, bad = false;
  try { selfId = getSS().getId(); } catch (e) { selfId = ''; }
  var others = REST_PEERS_.filter(function (p) { return p && p.ss && p.ss !== selfId; });
  if (!others.length) return { ev: ev, lv: lv, lvSum: lvSum, work: 0 };   // 沒有別家店
  var nm = (typeof restName_ === 'function') ? restName_(name) : '';
  if (!nm) return false;
  var cache = CacheService.getScriptCache();
  others.forEach(function (p) {
    if (bad) return;
    try {
      var pss = null, ck = 'rpr:' + p.ss.slice(-12), hit = cache.get(ck), roster = hit ? JSON.parse(hit) : null;
      if (!roster) {   // 同 restPeerEvents_：名冊快取 6 小時、格式 [[姓名去空白, 工號]]
        pss = SpreadsheetApp.openById(p.ss);
        roster = readSheetAsObjects(pss.getSheetByName('roster')).rows
          .filter(function (r) { return String(r.active).toLowerCase() === 'true'; })
          .map(function (r) { return [restName_(r.name), String(r.emp_id)]; });
        try { cache.put(ck, JSON.stringify(roster), REST_PEER_CACHE_S); } catch (e) {}
      }
      var ids = roster.filter(function (r) { return r[0] === nm; }).map(function (r) { return r[1]; });
      if (!ids.length) return;
      pss = pss || SpreadsheetApp.openById(p.ss);
      if (!noEv) readEventsSince(pss.getSheetByName('events'), sinceMs).rows.forEach(function (e) {
        if (ids.indexOf(String(e.emp_id)) >= 0 && !String(e.mirror_src || '')) ev.push({ ts: normCellTs(e.ts), type: String(e.type), status: String(e.status), source: String(e.source || ''), store: p.code });
      });
      var items = capLeaveItems_(capReqRows_(pss, [date], fresh === true), ids, p.code, [date], Date.now());
      lv = lv.concat(items);
      // 核定合計用（主管 12/04「都照推薦」B：別家店同一天的核定時數也算）：那家那天最新的核定（不算總部鏡像列）approved_hours；
      // 那家已核定＝核定時數已含登記的出差，那家的出差單不再另加（同 Requests.gs reqPeerOne_）；沒核定＝出差單照假單那樣算
      var day = buildLatestApprovedMap(readSheetAsObjects(pss.getSheetByName('approved')).rows.filter(function (r) { return !String(r.mirror_src || '').trim(); }))[date] || {};
      var recs = ids.map(function (id) { return day[id]; }).filter(Boolean);
      recs.forEach(function (r) { work += Math.round((Number(r.approved_hours) || 0) * 60); });
      lvSum = lvSum.concat(recs.length ? items.filter(function (l) { return l.kind !== 'trip'; }) : items);
    } catch (e) { Logger.log('CAP8 核定檢查讀別家店 ' + p.code + ' 失敗（不擋）：' + e); bad = true; }
  });
  return bad ? false : { ev: ev, lv: lv, lvSum: lvSum, work: work * 60000 };
}

/* ── 讀寫 ── */

/** 本店不打卡休息時段（央廚 12:00–13:00、總部 14:00–15:00；其他店空白＝null） */
function capBreak_() {
  try {
    var s = String(CONFIG.NO_PUNCH_BREAK_START || ''), e = String(CONFIG.NO_PUNCH_BREAK_END || '');
    return /^\d\d:\d\d$/.test(s) && /^\d\d:\d\d$/.test(e) && e > s ? { s: s, e: e } : null;
  } catch (x) { return null; }
}

/** 本店 events（已讀好的列，或 null＝自己讀）＋別家店（已讀好的 restPeerEvents_ 結果，或省略＝自己讀）→ 這個人的卡 */
function capEventsFor_(ss, me, nowMs, ownRows, peerEvs) {
  var since = nowMs - CAP_LOOKBACK_H * 3600000;
  var rows = ownRows || readEventsSince(ss.getSheetByName('events'), since).rows;
  // 總部從央廚抄來的鏡像列（mirror_src 有值）是別家店的卡的複本，不算（不然同一段班算兩次）
  var mine = rows.filter(function (e) { return String(e.emp_id) === String(me.emp_id) && !String(e.mirror_src || ''); }).map(function (e) {
    return { ts: normCellTs(e.ts), type: String(e.type), status: String(e.status), source: String(e.source || ''), store: '' };
  });
  var peers = (peerEvs || ((typeof restPeerEvents_ === 'function') ? restPeerEvents_(me.name, since) : [])).filter(function (e) { return !e.mirror; });
  return mine.concat(peers);
}

/** 毫秒 → 小時，取到小數兩位（取整到 15 分後一定是 .25 的倍數：9.75、10、8.5） */
function capH2_(ms) { return Math.round(ms / 36000) / 100; }
/** 「已經上班 X 小時」那句（擋上班卡、Rest.gs 提醒共用；2026-11-23 改字，待主管看）：X＝取整後打卡時數；有算進去的請假／出差就講出來，
 *  不然打卡 8＋假 2 會只看到「已經上班 8 小時」卻不能打卡、不知道原因。 */
function capDayText_(punchMs, leaveMs, needH) {
  return '你今天已經上班 ' + capH2_(punchMs) + ' 小時' + (leaveMs > 0 ? '，加上已核准的請假／出差 ' + capH2_(leaveMs) + ' 小時' : '') + '，已滿 ' + (needH === CAP_REST_H ? CAP_REST_H : CAP_H) + ' 小時';
}

/** 打卡頁提醒（Rest.gs restCheckIn_）用：這個人今天已完成的出勤（新定義，跟收卡同一支 capJudge_ 算）→ {total, punch}（毫秒）。
 *  Rest.gs 只在 REST_CAP_ON 開著時叫（關著＝提醒跟改版前一樣）；出錯回 null（Rest.gs 退回原本的打卡加總）。 */
function capTodayMs_(ss, me, nowMs, ownRows, peerEvs) {
  try {
    var ev = capEventsFor_(ss, me, nowMs, ownRows, peerEvs), brk = capBreak_(), lv = capLeavesFor_(ss, me, nowMs);
    var tk = CAP_PROP_TOKEN_; CAP_PROP_TOKEN_ = null;
    var fillOn = tk ? capFillV_(tk.v) : capFillOn_();   // Rest.gs 緊接著 capOn_ 叫：用那次讀到的值、用過就清（不靠時間）
    var r = capJudge_(ev, nowMs, fillOn ? capMakeFillAll_(me, true) : capMakeFill_(me.emp_id), brk, lv);
    if (fillOn) r = capFillPick_(r, capJudge_(ev, nowMs, capMakeFillAll_(me), brk, lv));   // 跨店補時（'3'／'4'）
    return { total: r.today_ms, punch: r.today_punch_ms };
  } catch (e) { Logger.log('CAP 今日出勤計算失敗（提醒改用打卡加總）：' + e); return null; }
}

/** 寫系統下班卡（剛好滿 10 小時那一刻）。回 {at}＝這次有寫；{sys}＝這段上班已經有系統卡（別處寫的，回那張的時間）；
 *  {closed:true}＝這段上班已經有本人的下班卡（剛同步進來）；false＝拿不到鎖。
 *  inMs＝這段上班的上班卡時間（2026-11-23）：上班卡之後已有任何算數的下班卡（系統或本人、不論幾點）就不寫——
 *  同一段上班不會有兩張系統卡（mini 與 Google 各算一張、規則版本不同時間差超過 1 分鐘也一樣），也不會系統卡記在本人下班卡之後。
 *  沒給 inMs（舊呼叫）＝照舊：前後 1 分鐘內已有系統卡才不寫。 */
function capWrite_(ss, empId, atMs, inMs) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return false;
  try {
    var sh = ss.getSheetByName('events');
    var seg = typeof inMs === 'number' && isFinite(inMs) && inMs < atMs;
    var read = readEventsSince(sh, Math.min(atMs - 3600000, seg ? inMs : Infinity));
    var sys = null, closed = false;
    read.rows.forEach(function (e) {
      if (String(e.emp_id) !== String(empId) || String(e.type) !== 'out' || String(e.status || '').indexOf('rejected_') === 0 || String(e.mirror_src || '')) return;
      var ms = capMs_(normCellTs(e.ts)), isSys = String(e.source || '') === CAP_SRC;
      if (isNaN(ms)) return;
      if (seg ? ms > inMs : (isSys && Math.abs(ms - atMs) <= 60000)) {
        if (isSys) sys = (sys === null || ms < sys) ? ms : sys;
        else closed = true;
      }
    });
    if (sys !== null) return { sys: sys };
    if (closed) return { closed: true };
    var heads = read.headers.slice();
    if (heads.indexOf('source') < 0) {   // 舊表沒有 source 欄：補在最後（readSheetAsObjects 照表頭取值，舊程式不受影響）
      heads.push('source');
      sh.getRange(1, heads.length).setValue('source');
    }
    var val = { ts: capIso_(atMs), emp_id: empId, type: 'out', lat: '', lng: '', distance_m: '', within_range: '',
                device_id: 'system', device_match: '', status: 'ok', accuracy_m: '', source: CAP_SRC };
    if (typeof empIdColText_ === 'function') { try { empIdColText_(sh); } catch (e) {} }
    sh.appendRow(heads.map(function (h) { return val.hasOwnProperty(h) ? val[h] : ''; }));
    SpreadsheetApp.flush();
    return { at: atMs };
  } finally { lock.releaseLock(); }
}

/** 這個人現在的狀態（必要時順便寫系統卡）→ null（開關關著或出錯）或
 *  {locked, sys, until, in_block, today_h, reason, hint}。locked＝上下班都不能打；in_block＝只擋上班卡。
 *  mode（2026-11-24 班表寬限）：'auto'＝系統主動代記（掃描、開頁）、'in'／'out'＝本人按上班／下班；沒給＝跟改版前一樣。
 *  寬限開著、mode 是 auto 或 in、滿 10 那一刻晚於「那段所在門市」班表下班超過 30 分 → 不寫、不鎖，回的 st 多 grace（滿 10 那一刻）。 */
function capCheck_(ss, me, nowMs, ownRows, mode) {
  var cv;
  try { cv = capPropRead_(); } catch (e) { return null; }   // 這次請求讀一次（＝#232 的 capOn_），往下傳
  if (!capOnV_(cv)) return null;
  try {
    var now = nowMs || Date.now();
    var peerHit = [];   // 2026-12-15 多店寬限門檻（capLeavesFor_ 順手記、不多讀）
    var ev = capEventsFor_(ss, me, now, ownRows), brk = capBreak_(), lv = capLeavesFor_(ss, me, now, peerHit);
    var fillOn = capFillV_(cv);
    // 8 小時日（2026-12-03）：收卡開著才讀這個開關；不是 '1'＝needOf null＝門檻一律 10、不扣班別休息、不多讀任何表（跟改版前一樣）
    var v8 = null;
    try { v8 = PropertiesService.getScriptProperties().getProperty(CAP8_PROP); } catch (e) { v8 = null; }
    var judge = function (nf) {
      var x = capJudge_(ev, now, fillOn ? capMakeFillAll_(me, true) : capMakeFill_(me.emp_id), brk, lv, nf);
      if (fillOn) x = capFillPick_(x, capJudge_(ev, now, capMakeFillAll_(me), brk, lv, nf));   // 跨店補時（'3'／'4'，見 capFillPick_）
      return x;
    };
    var r = judge(capMakeNeed_(me, v8));
    // 8 小時日寫卡、擋卡之前再確認一次（2026-12-03 外部審查擋項 2）：快取裡的班表可能還是重發前的 H／R。
    // 會用 8 做決定（正在上班那段用 8 而且到了、或擋上班卡靠 8）→ 不用快取、當下重讀已發布班表再判一次；重讀後不是 8 就照 10（讀不到也是 10）。
    // mini 擋卡引擎：重讀的是它的班表副本（略過 Cap10 自己的 5 分鐘快取）。
    if (r.need === CAP_REST_H && r.due || (!r.lock && !r.open && r.today_need === CAP_REST_H && r.today_ms >= CAP_REST_H * 3600000 && r.today_punch_ms > 0)) r = judge(capMakeNeed_(me, v8, true));
    // today_h 是畫面上「你今天已經上班 X 小時」的 X：打卡時數取整到 15 分後的小時數（2026-11-23 主管：顯示取整後的時數，跟核定參考時數一樣，例 9.75）；
    // 判斷用 today_ms＝含假單的新定義
    var st = { locked: false, in_block: false, today_h: capH2_(r.today_punch_ms) };
    var sys = null, needH = CAP_H;
    if (r.lock) { sys = r.sys; needH = r.lock_need === CAP_REST_H ? CAP_REST_H : CAP_H; }
    else if (r.due) {
      // 班表寬限（檔頭①③⑤）：只停「系統主動代記」（auto 掃描／開頁、in 按上班）；只對本店那一段、而且姓名只在本店名冊在職的同仁；
      // 寬限關著時這行永遠不成立（capGraceOn_ 在前、只讀屬性）。其他情況（含跨店、多店名冊）下面整段跟 38d0340 一樣。
      // '4'（寬限＋補時）：有別家店的卡＝多店，不給寬限（兩份名冊快取版本不同時偏安全；#234 審查殘餘）
      // 8 小時日不給寬限（2026-12-03 外部審查殘餘：前一天跨夜上班格會讓休息日借到寬限）；r.need 只有開關開才有值，關著這個條件永遠成立
      // 2026-12-15 多店寬限（CAP_GRACE_MULTI_ON，只在 '2'）：capGraceOk_ 先照 11/23 判，不給才看多店（capGraceMulti_）
      if ((mode === 'auto' || mode === 'in') && !r.due.store && r.need !== CAP_REST_H && capGraceOn_() && !(fillOn && capPeerPunchToday_(ev, now)) && capGraceOk_(me, r.due, cv, peerHit)) {
        st.grace = r.due.at;
        return st;
      }
      sys = r.due.at; needH = r.need === CAP_REST_H ? CAP_REST_H : CAP_H;
      if (!r.due.store) {   // 正在上班那段在別家店：那家店寫，這裡只擋
        var w = capWrite_(ss, me.emp_id, r.due.at, r.due.in);
        if (w && w.closed) return st;          // 這段上班已經有本人的下班卡（判斷之後才同步進來）：不收、不鎖
        if (w && w.sys) sys = w.sys;           // 這段上班已經有別處寫的系統卡：照那一張
      }
    }
    if (sys !== null) {
      var until = sys + CAP_LOCK_H * 3600000;
      st.locked = true; st.sys = sys; st.until = until;
      if (needH === CAP_REST_H) st.need_h = CAP_REST_H;   // 8 小時日：開頁回 cap_h（capStatusFor_）
      var sysHm = (capDay_(sys) === capDay_(now) ? '' : capMd_(sys) + ' ') + capHm_(sys);   // 跨日才加「月/日 」（跟 10 小時同一套）
      // 8 小時日的字句（2026-12-04 主管定案「文字照這個」，原文一字不改，HH:MM＝系統卡時間）；10 小時日照舊（逐字跟改版前相同）
      st.reason = needH === CAP_REST_H ? '今天是休假日，出勤上限 8 小時（含已核准請假、出差），系統在 ' + sysHm + ' 幫你記了下班卡，超過的時數不計'
                                       : '今天出勤（含已核准請假、出差）已滿 ' + needH + ' 小時，系統在 ' + sysHm + ' 幫你記了下班卡';
      st.hint = (capDay_(until) === capDay_(now) ? '' : capMd_(until) + ' ') + capHm_(until) + ' 以後才能再打卡';
      return st;
    }
    var tNeed = r.today_need === CAP_REST_H ? CAP_REST_H : CAP_H;
    if (!r.open && r.today_ms >= tNeed * 3600000 && r.today_punch_ms > 0) {   // 今天還沒有任何打卡時數＝不會因為假單擋上班卡
      st.in_block = true;
      if (tNeed === CAP_REST_H) st.need_h = CAP_REST_H;
      st.reason = capDayText_(r.today_punch_ms, r.today_ms - r.today_punch_ms, tNeed);
      st.hint = '今天不能再打上班卡';
    }
    return st;
  } catch (e) { Logger.log('CAP 檢查失敗（不擋）：' + e); return null; }
}

/** 打卡前的檢查：擋＝{reason, hint, until}，放行＝null。 */
function capBlock_(ss, me, type, ownRows) {
  var st = capCheck_(ss, me, Date.now(), ownRows, type === 'in' || type === 'out' ? type : undefined);
  if (!st) return null;
  if (st.locked) return { reason: st.reason, hint: st.hint, until: st.until };
  if (type === 'in' && st.in_block) return { reason: st.reason, hint: st.hint, until: null };
  return null;
}

/** liff_status 用：{locked, in_block, reason, hint, until, sys_hm} 或 {locked:false}。
 *  班表寬限沒代記時多 grace_hm＝滿 10 那一刻（'HH:MM'，按下班會記在這個時間；畫面要不要顯示、字怎麼寫待主管確認，clock-line.html 現在不讀）。 */
function capStatusFor_(ss, me, ownRows) {
  var st = capCheck_(ss, me, Date.now(), ownRows, 'auto');
  if (st && st.grace && !st.locked && !st.in_block) {
    var gr = { locked: false, in_block: false, grace_hm: capHm_(st.grace) };
    if (st.need_h === CAP_REST_H) gr.cap_h = CAP_REST_H;   // 8 小時日才帶（10 小時日回應跟改版前逐字相同）
    return gr;
  }
  if (!st || (!st.locked && !st.in_block)) return { locked: false, in_block: false };
  var o = { locked: st.locked, in_block: st.in_block, reason: st.reason, hint: st.hint, until: st.until || null,
            sys_hm: st.sys ? capHm_(st.sys) : null };
  if (st.need_h === CAP_REST_H) o.cap_h = CAP_REST_H;   // 8 小時日（2026-12-03）：打卡頁上班鍵「今天已滿 8 小時」用；10 小時日不帶（回應跟改版前逐字相同）
  return o;
}

/** 舊連結 clock.html 的 clock 動作（Liff.gs LIFF_HANDLERS 覆蓋）：擋下回跟 handleClock 被休息規則擋一樣的形狀，不寫列。 */
function capClockWrapped_(body) {
  try {
    if (capOn_() && (body.type === 'in' || body.type === 'out')) {
      var ss = getSS(), me = findRosterByKey(readSheetAsObjects(ss.getSheetByName('roster')).rows, body.key);
      if (me && String(me.active).toLowerCase() === 'true') {
        var b = capBlock_(ss, me, body.type, null);
        if (b) return { ok: true, status: 'rejected_rest', name: me.name, type: body.type,
                        rest: { code: 'cap10', reason: b.reason, hint: b.hint, until: b.until } };
      }
    }
  } catch (e) { Logger.log('CAP 舊連結檢查失敗（不擋）：' + e); }
  return handleClock(body);
}

/** 觸發器：每 15 分鐘掃一次正在上班的人，滿 10 小時就寫系統卡（開打卡頁、按打卡時也會寫，這裡補沒再碰手機的人）。 */
function capSweep() {
  if (!capOn_()) return;
  try {
    var ss = getSS(), now = Date.now();
    var rows = readEventsSince(ss.getSheetByName('events'), now - CAP_LOOKBACK_H * 3600000).rows;
    var last = {};
    rows.forEach(function (e) {
      if ((e.type !== 'in' && e.type !== 'out') || String(e.status).indexOf('rejected_') === 0 || String(e.mirror_src || '')) return;
      var ms = capMs_(normCellTs(e.ts));
      if (isNaN(ms)) return;
      var k = String(e.emp_id);
      if (!last[k] || ms >= last[k].ms) last[k] = { ms: ms, type: String(e.type) };
    });
    var cand = Object.keys(last).filter(function (k) { return last[k].type === 'in' && now - last[k].ms <= CAP_PAIR_H * 3600000; });
    if (!cand.length) return;
    var roster = readSheetAsObjects(ss.getSheetByName('roster')).rows;
    cand.forEach(function (id) {
      var me = null;
      roster.forEach(function (r) { if (String(r.emp_id) === id) me = r; });
      if (!me) me = { emp_id: id, name: '' };
      capCheck_(ss, me, now, rows, 'auto');   // 系統主動代記（班表寬限套用；寬限關著＝跟改版前一樣）
    });
  } catch (e) { Logger.log('CAP 掃描失敗：' + e); }
}

/** {action:'cap_set', admin_key, on?:true|false} → 開／關這家店的滿 10 小時收卡（指令碼屬性 REST_CAP_ON＋觸發器 capSweep）。
 *  不帶 on＝只查。管理金鑰空字串一律擋。
 *  班表寬限（2026-11-24）：grace:true|false。帶 on:true 時一起決定寫 '2'（寬限）或 '1'；沒帶 on、收卡開著時只改這一項（不動觸發器）；
 *  收卡關著時帶 grace 不會打開收卡。沒帶 grace 的 on:true 照舊寫 '1'（＝寬限關掉）。回應只在請求帶了 grace 鍵時多 grace 欄（只查：帶 grace:null）。 */
function handleCapSet_(body) {
  if (!body.admin_key || !checkAdmin(body)) return { ok: false, error: 'unauthorized' };
  var props = PropertiesService.getScriptProperties();
  // 屬性值＝(寬限, 跨店補時)：'1' 都關、'2' 寬限、'3' 補時、'4' 兩者（2026-11-24 跨店補時加 fill）
  var val = function (g, f) { return g ? (f ? CAP_FILL_B : CAP_GRACE_VAL) : (f ? CAP_FILL_A : '1'); };
  var hasG = body.grace === true || body.grace === false, hasF = body.fill === true || body.fill === false;
  if (body.on === true || body.on === false) {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === CAP_SWEEP_FN) ScriptApp.deleteTrigger(t); });
    if (body.on) {
      props.setProperty('REST_CAP_ON', val(body.grace === true, body.fill === true));
      ScriptApp.newTrigger(CAP_SWEEP_FN).timeBased().everyMinutes(CAP_SWEEP_MIN).create();
    } else props.deleteProperty('REST_CAP_ON');
  } else if (hasG || hasF) {
    var cur = null;
    try { cur = capPropRead_(); } catch (e) { cur = null; }   // 判斷「收卡開著」的這一次讀取（＝#232 的 capOn_），也拿來決定保留的寬限／補時
    if (capOnV_(cur)) props.setProperty('REST_CAP_ON', val(hasG ? body.grace : capGraceV_(cur), hasF ? body.fill : capFillV_(cur)));
  }
  var n = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === CAP_SWEEP_FN; }).length;
  var now2 = null;
  try { now2 = capPropRead_(); } catch (e) { now2 = null; }   // 組回應的這一次讀取（＝#232 的 capOn_），也拿來回 fill
  var out = { ok: true, on: capOnV_(now2), trigger: n };
  if (Object.prototype.hasOwnProperty.call(body, 'grace')) out.grace = capGraceOn_();
  if (Object.prototype.hasOwnProperty.call(body, 'fill')) out.fill = capFillV_(now2);     // 帶了 fill 鍵才多回（2026-11-24 跨店補時）   // 只有請求帶了 grace 鍵才多回（沒帶＝跟 38d0340 逐字相同；#232 審查第一輪第 4 條）
  return out;
}

/** mgr_day 回應加上系統卡：每人 cap_sys＝['19:00']（那天 00:00 到隔天 06:00 的系統卡），考勤管理拿來標示。 */
function capAnnotateDay_(body, res) {
  try {
    if (!res || !res.ok || !res.employees || !body.date) return res;
    var from = capMs_(body.date + 'T00:00:00+08:00'), to = from + 30 * 3600000;
    if (isNaN(from)) return res;
    var sh = getSS().getSheetByName('events');
    if (sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].indexOf('source') < 0) return res;   // 從沒寫過系統卡（沒有 source 欄）：不多讀
    var rows = readEventsSince(sh, from).rows, by = {};
    rows.forEach(function (e) {
      if (String(e.source || '') !== CAP_SRC) return;
      var ms = capMs_(normCellTs(e.ts));
      if (isNaN(ms) || ms < from || ms >= to) return;
      (by[String(e.emp_id)] = by[String(e.emp_id)] || []).push(capHm_(ms));
    });
    res.employees.forEach(function (p) { if (by[String(p.emp_id)]) p.cap_sys = by[String(p.emp_id)]; });
  } catch (e) { Logger.log('CAP mgr_day 標示失敗：' + e); }
  return res;
}
