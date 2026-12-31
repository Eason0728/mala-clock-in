const {execFileSync}=require('child_process');
const fs=require('fs'),path=require('path'),os=require('os');
// RUN_ALL_DIR：改掃別的資料夾（run-all-retry.test.js 用假測試檔驗下面的重跑規則）；平常不用設。
const dir=process.env.RUN_ALL_DIR?path.resolve(process.env.RUN_ALL_DIR):__dirname;
const files=fs.readdirSync(dir).filter(f=>f.endsWith('.test.js')).sort();
// 2026-12-04：每段輸出都等它真的寫出去（write 的 callback）才跑下一支。
// 原因：stdout 接到 pipe（GitHub Actions）時，一次寫超過 64KB 讀的那頭沒馬上收，Node 會把剩下的排隊等事件迴圈；
// 舊寫法整段都是同步（execFileSync 一支接一支），事件迴圈到最後才轉，接著 process.exit() 把排隊的輸出整段丟掉。
// 症狀：GitHub 紀錄停在 gate-holes-mini（第一支輸出超過 64KB 的測試）之後，連最後「✅／❌ N 個測試檔」都沒印，看起來像卡住，其實後面都有跑完。
// 指定了資料夾卻一支都沒掃到（路徑打錯之類）不能當成「0 支全部通過」。
if(process.env.RUN_ALL_DIR && !files.length){ console.error('❌ RUN_ALL_DIR 指到的資料夾沒有任何 *.test.js：'+dir); process.exit(1); }
const out=(s)=>new Promise((res)=>process.stdout.write(s+'\n',()=>res()));

// 2026-12-31：node v24.21 偶發在 V8 垃圾回收時 SIGSEGV（下面那個旗標沒有完全擋住，當天兩次整套紅都是它），
// 崩掉的那支沒有任何失敗訊息、stderr 是空的。所以：一定印出結束碼／訊號；只有「被訊號結束」的自動重跑一次並在總結列名。
// 一般結束碼非 0（exit 1、未捕捉例外…）一律不重跑：偶發的真錯（時序、競態）不能被第二次剛好通過蓋掉。
// 被訊號結束但輸出已有失敗斷言（行首 ✗ ❌ ✘ FAIL、總結的失敗數大於 0、AssertionError）的也不重跑。
// e.code 有值＝是 run-all 自己砍的（例如輸出超過上限 ENOBUFS 送 SIGTERM），不是崩潰，不重跑。
const crashed=(e)=>!!e.signal && !e.code;
const failedAssert=(text)=>/AssertionError|ERR_ASSERTION/.test(text) || text.split('\n').some((l)=>{
  if(/^\s*(✗|❌|✘|FAIL\b|not ok\b)/.test(l)) return true;
  if(/^\s*(✓|✅|PASS\b|•)/.test(l)) return false;   // 通過行的說明文字常有「失敗 1 次」之類
  return /[、，,／/]\s*[1-9]\d*\s*(項|個|案|組)?\s*(失敗|failed)/.test(l) || /[、，,]\s*(失敗|不符)\s*[1-9]/.test(l) || /[1-9]\d*\s*項失敗|^\s*不符\s*[1-9]/.test(l);
});
const why=(e)=>e.signal ? '結束碼 '+(128+(os.constants.signals[e.signal]||0))+'（訊號 '+e.signal+(e.code?'、'+e.code:'')+'）' : '結束碼 '+e.status+(e.code?'（'+e.code+'）':'');
// 跑一支：通過回 null，沒過回錯誤物件（輸出在這裡印掉）
async function run(f){
  // --no-concurrent-marking：避開 node v24.21 偶發 SIGSEGV（V8 垃圾回收掃 Sparkplug frame 時崩，exit 139；payroll-shadow-export、xstore-lock-flow 都實測崩過，2026-11-28）。只關 GC 並行標記，不改 JS 語意與斷言。
  try{ await out(execFileSync('node',['--no-concurrent-marking',path.join(dir,f)],{encoding:'utf8'})); return null; }
  catch(e){ await out(e.stdout||''); console.error(e.stderr||''); return e; }
}
(async()=>{
  let fail=0; const bad=[], retried=[];
  for(const f of files){
    await out('\n' + '═'.repeat(60) + '\n▶ ' + f + '\n' + '═'.repeat(60));
    const t0=Date.now();
    let e=await run(f);
    if(e && crashed(e) && !failedAssert((e.stdout||'')+'\n'+(e.stderr||''))){
      await out('⚠ '+f+' 第一次'+why(e)+'、被訊號中斷，重跑一次');
      e=await run(f);
      if(!e){ retried.push(f); await out('⚠ '+f+' 重跑通過'); }
    }
    if(e){ fail++; bad.push(f); await out('⚠ '+f+' 沒過：'+why(e)); }
    await out('（' + f + '：' + ((Date.now()-t0)/1000).toFixed(1) + ' 秒）');
  }
  if(retried.length) await out('\n⚠ 重跑才過：'+retried.join('、')+'（'+retried.length+' 支第一次被訊號中斷；原因看上面各支的結束碼／訊號）');
  await out('\n' + (fail? `❌ ${fail}/${files.length} 個測試檔失敗：${bad.join('、')}` : `✅ ${files.length} 個測試檔全部通過`));
  process.exitCode=fail?1:0;
})();
