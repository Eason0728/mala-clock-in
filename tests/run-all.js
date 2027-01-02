const {execFileSync}=require('child_process');
const fs=require('fs'),path=require('path');
const dir=__dirname;
const files=fs.readdirSync(dir).filter(f=>f.endsWith('.test.js')).sort();
// 2026-12-04：每段輸出都等它真的寫出去（write 的 callback）才跑下一支。
// 原因：stdout 接到 pipe（GitHub Actions）時，一次寫超過 64KB 讀的那頭沒馬上收，Node 會把剩下的排隊等事件迴圈；
// 舊寫法整段都是同步（execFileSync 一支接一支），事件迴圈到最後才轉，接著 process.exit() 把排隊的輸出整段丟掉。
// 症狀：GitHub 紀錄停在 gate-holes-mini（第一支輸出超過 64KB 的測試）之後，連最後「✅／❌ N 個測試檔」都沒印，看起來像卡住，其實後面都有跑完。
const out=(s)=>new Promise((res)=>process.stdout.write(s+'\n',()=>res()));
(async()=>{
  let fail=0; const bad=[];
  for(const f of files){
    await out('\n' + '═'.repeat(60) + '\n▶ ' + f + '\n' + '═'.repeat(60));
    const t0=Date.now();
    // --no-concurrent-marking：避開 node v24.21 偶發 SIGSEGV（V8 垃圾回收掃 Sparkplug frame 時崩，exit 139；payroll-shadow-export、xstore-lock-flow 都實測崩過，2026-11-28）。只關 GC 並行標記，不改 JS 語意與斷言。
    try{ await out(execFileSync('node',['--no-concurrent-marking',path.join(dir,f)],{encoding:'utf8'})); }
    catch(e){ fail++; bad.push(f); await out(e.stdout||''); console.error(e.stderr||''); if(e.signal) await out('⚠ '+f+'：node 被系統訊號 '+e.signal+' 中止（不是斷言失敗），上面的輸出可能不完整，請單獨重跑這一支'); }
    await out('（' + f + '：' + ((Date.now()-t0)/1000).toFixed(1) + ' 秒）');
  }
  await out('\n' + (fail? `❌ ${fail}/${files.length} 個測試檔失敗：${bad.join('、')}` : `✅ ${files.length} 個測試檔全部通過`));
  process.exitCode=fail?1:0;
})();
