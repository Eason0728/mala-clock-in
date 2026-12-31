// run-all.js 的重跑規則（2026-12-31）：用假測試檔實跑 run-all（RUN_ALL_DIR 指到暫存資料夾）。
// 假的「崩掉」用 SIGKILL 模擬（同樣是訊號結束、沒有結束碼；不會在系統留當機報告）。
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + n + (ok ? '' : '｜實際 ' + JSON.stringify(got) + '｜應為 ' + JSON.stringify(want))); };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-all-retry-'));
// 每個假測試檔自己數被跑了幾次
const COUNT = "const fs=require('fs');fs.appendFileSync(__filename+'.n','x');const n=fs.readFileSync(__filename+'.n','utf8').length;\n";
function suite(name, files) {
  const d = path.join(root, name); fs.mkdirSync(d);
  Object.keys(files).forEach((f) => fs.writeFileSync(path.join(d, f), COUNT + files[f]));
  const r = spawnSync('node', [path.join(__dirname, 'run-all.js')], { encoding: 'utf8', maxBuffer: 1 << 26, env: Object.assign({}, process.env, { RUN_ALL_DIR: d }) });
  const runs = (f) => fs.readFileSync(path.join(d, f + '.n'), 'utf8').length;
  const lines = r.stdout.trim().split('\n');
  if (process.env.RUN_ALL_SHOW === '1') console.log('--- ' + name + '（結束碼 ' + r.status + '）\n' + lines.slice(-5).join('\n'));
  return { code: r.status, out: r.stdout, err: r.stderr, last: lines[lines.length - 1], runs };
}
const crashOnce = "console.log('✓ 做到一半'); if(n===1) process.kill(process.pid,'SIGKILL'); console.log('✓ 做完');";

let s = suite('crash-once', { 'a.test.js': crashOnce, 'b.test.js': "console.log('✓ 好');" });
eq('1 崩掉一次、重跑通過：整套綠', [s.code, s.last], [0, '✅ 2 個測試檔全部通過']);
eq('1 只重跑崩掉的那支', [s.runs('a.test.js'), s.runs('b.test.js')], [2, 1]);
eq('1 印出結束碼與訊號', s.out.includes('⚠ a.test.js 第一次結束碼 137（訊號 SIGKILL）、被訊號中斷，重跑一次'), true);
eq('1 總結列出重跑才過', /\n⚠ 重跑才過：a\.test\.js（1 支/.test(s.out), true);

// 一般結束碼非 0：不論輸出長怎樣都不重跑（第二次會過也一樣）
const exited = {
  silent: "console.log('✓ 上傳失敗 3 次後停下'); if(n===1) process.exit(7);",
  typeError: "if(n===1) null.x; console.log('✓ 做完');",
  wrong: "if(n===1){ console.log('結果不對'); process.exit(1); } console.log('✓ 做完');",
  rejected: "if(n===1) Promise.reject(new TypeError('偶發')); else console.log('✓ 做完');",
};
Object.keys(exited).forEach((k) => {
  const t = suite('exit-' + k, { 'a.test.js': exited[k] });
  eq('2 一般非 0 結束（' + k + '）、第二次會過 → 仍不重跑、整套紅', [t.code, t.runs('a.test.js'), t.out.includes('重跑'), t.last], [1, 1, false, '❌ 1/1 個測試檔失敗：a.test.js']);
});

// run-all 自己砍的（輸出超過 execFileSync 上限 → SIGTERM＋ENOBUFS）不是崩潰
s = suite('too-much-output', { 'a.test.js': "if(n===1) process.stdout.write('x'.repeat(3e6)); else console.log('✓ 做完');" });
eq('2 輸出超過上限被砍 → 不重跑、整套紅', [s.code, s.runs('a.test.js'), s.out.includes('⚠ a.test.js 沒過：結束碼 143（訊號 SIGTERM、ENOBUFS）')], [1, 1, true]);

const asserted = {
  mark: "console.log('✗ 一項不符'); process.exitCode=1;",
  count: "console.log('3 過、2 失敗'); process.exitCode=1;",
  count2: "console.log('── 小計：相符 3、不符 1 ──'); process.exitCode=1;",
  assert: "require('assert').strictEqual(1,2);",
  sandbox: "console.log('✗ 一項不符'); process.kill(process.pid,'SIGKILL');",
};
Object.keys(asserted).forEach((k) => {
  const t = suite('asserted-' + k, { 'a.test.js': asserted[k] });
  eq('3 有失敗斷言（' + k + '）→ 不重跑、整套紅', [t.code, t.runs('a.test.js'), t.out.includes('重跑一次'), t.last], [1, 1, false, '❌ 1/1 個測試檔失敗：a.test.js']);
});

s = suite('crash-always', { 'a.test.js': "process.kill(process.pid,'SIGKILL');", 'b.test.js': crashOnce });
eq('4 重跑仍失敗 → 紅、只重跑一次', [s.code, s.runs('a.test.js'), s.last], [1, 2, '❌ 1/2 個測試檔失敗：a.test.js']);
eq('4 紅的時候也照樣列出重跑才過的那支', /\n⚠ 重跑才過：b\.test\.js（1 支/.test(s.out), true);
eq('4 第二次失敗也印原因', s.out.includes('⚠ a.test.js 沒過：結束碼 137（訊號 SIGKILL）'), true);

s = suite('empty', {});
eq('6 RUN_ALL_DIR 裡沒有測試檔 → 失敗並講原因', [s.code, s.err.includes('沒有任何 *.test.js'), s.out.includes('全部通過')], [1, true, false]);

// done()：有不符時前面的輸出要完整寫出去（讀端晚 1 秒才讀），結束碼 1；有沒收掉的計時器也照樣結束
const big = path.join(root, 'done.js');
fs.writeFileSync(big, "const H=require(" + JSON.stringify(path.join(__dirname, 'helpers', 'gs-sandbox')) + ");"
  + "for(let i=0;i<20000;i++) console.log('line '+i); H.check('X','故意不符',1,2); setInterval(()=>{},1000); H.done();");
const d = spawnSync('/bin/sh', ['-c', 'node "$1" | (sleep 1; cat)', 'sh', big], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 60000 });
eq('5 done()：讀端慢也印得到小計', [d.status, d.stdout.includes('── 小計：相符 0、不符 1 ──')], [0, true]);
const d2 = spawnSync('node', [big], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 60000 });
eq('5 done()：有不符時結束碼 1', d2.status, 1);

fs.rmSync(root, { recursive: true, force: true });
console.log('\n' + (fail ? '❌' : '✅') + ' run-all 重跑規則：' + pass + ' 過、' + fail + ' 失敗');
process.exitCode = fail ? 1 : 0;
