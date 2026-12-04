// clock-line.html 內建的店家表必須與 tools/stores.json 一致（方案 C：畫面自己挑店、直接打那家店）。
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
execFileSync('python3', [path.join(ROOT, 'tools', 'build-line-page.py'), '--check'], { stdio: 'pipe' });
const html = fs.readFileSync(path.join(ROOT, 'clock-line.html'), 'utf8');
const blk = html.slice(html.indexOf('STORES:BEGIN'), html.indexOf('STORES:END'));
if (/ss_id|ADMIN|KEY|spreadsheet/i.test(blk)) throw new Error('店家表不可含試算表 ID 或金鑰');
// 2026-12-05：載入 core 要帶版本參數（內容雜湊），否則新 HTML 可能配到快取的舊 core（舊 core 不認額外打卡點）
const ver = (html.match(/<script src="clock-line-core\.js\?v=([0-9a-f]+)"><\/script>/) || [])[1];
if (!ver) throw new Error('沒載入 clock-line-core.js，或沒帶版本參數（?v=內容雜湊）');
const sha = require('crypto').createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'clock-line-core.js'))).digest('hex');
if (sha.slice(0, ver.length) !== ver) throw new Error('clock-line-core.js 版本參數跟檔案內容對不上，請跑 python3 tools/build-line-page.py');
console.log('✅ 打卡畫面店家表與 stores.json 一致、不含試算表 ID／金鑰');
