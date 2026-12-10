/**
 * [2026-12-06] 启动/构建前清理主进程产物目录。
 *
 * 背景：vite-plugin-electron 的 main/preload 构建默认 `emptyOutDir: false`
 * （避免共享 dist/main 的两个构建互相删除），导致每次 dev 重启都会新增一份
 * index-<hash>.js 与若干 chunk；实测累积到 169 个入口、300MB / 1438 个文件。
 * Windows 下大量文件会拖慢写入与杀软扫描，是「启动越来越慢」的放大器。
 *
 * 本脚本在 `npm run dev` / `npm run build` 前执行一次，删除旧产物；
 * 删除失败（例如旧 Electron 仍占用文件）只告警，不阻断启动。
 *
 * ⚠️ [2026-12-06 事故保护] 不能在 dev 运行中执行：
 * 删除 dist/main 会把正在使用的 preload.js 一起删掉，而 watcher 只重建「源文件有变化」的条目，
 * preload.ts 未变就不会重建 → window.electronAPI undefined（前端报
 * `Cannot read properties of undefined (reading 'characterInfoAudit')`）。
 * 因此检测到 Electron 正在运行时直接跳过清理。
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const outDir = path.resolve(__dirname, '..', 'dist', 'main');

function isElectronRunning() {
  try {
    if (process.platform === 'win32') {
      const out = execSync('tasklist /FI "IMAGENAME eq electron.exe" /NH', {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return /electron\.exe/i.test(out);
    }
    const out = execSync('pgrep -x electron', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.trim().length > 0;
  } catch {
    return false;
  }
}

if (isElectronRunning()) {
  console.warn('[clean-dist-main] skipped: Electron is running (avoid deleting preload.js)');
} else {
  try {
    if (fs.existsSync(outDir)) {
      const before = fs.readdirSync(outDir).length;
      fs.rmSync(outDir, { recursive: true, force: true });
      console.log(`[clean-dist-main] removed ${before} entries from ${outDir}`);
    }
  } catch (error) {
    console.warn(`[clean-dist-main] skip (files may be locked): ${error && error.message ? error.message : error}`);
  }
}
