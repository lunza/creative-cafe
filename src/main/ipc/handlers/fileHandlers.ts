import { ipcMain, dialog, shell, app } from 'electron';
import { fileService } from '../../services/fileService';
import { pathService } from '../../services/pathService';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as path from 'path';

// [Spec: migrate-user-data-to-project-root] 删除死引用 getSettingData()：
// 它读取 {userData}/storage/settings.json（storage/ 目录已不存在的 v1 遗留布局），
// 且全文件无调用方。设置数据现统一由 settingHandlers/storageService 走 data/settings.json。

/**
 * Chromium 运行时缓存目录：属于浏览器自身的缓存，不是用户业务数据，统计体积时排除。
 * 背景（2026-11-04 页面进入性能）：userData 实为项目 appData（3.87GB / 9988 文件），
 * 其中 Cache 327MB/2280 文件、Code Cache 27MB/6283 文件，占文件总数 86%，
 * 把它们算进「数据占用」既无意义又让统计本身成为最重的 I/O。
 */
const CHROMIUM_CACHE_DIRS = new Set([
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'ShaderCache',
  'GrShaderCache',
  'blob_storage',
  'Crashpad',
]);

/** 数据体积统计结果缓存：避免每次进入 Dashboard 都全量遍历磁盘。 */
const DATA_SIZE_CACHE_TTL_MS = 5 * 60 * 1000;
let dataSizeCache: { size: number; expiresAt: number } | null = null;

/**
 * 异步递归统计目录体积。
 * 【重点标记 - 页面进入性能】原实现用 readdirSync/statSync 全量同步遍历，
 * 会阻塞主进程事件循环，期间所有 IPC（页面进入的数据加载）一起排队变慢。
 * 顶层目录跳过 Chromium 缓存目录；逐项 await 让出事件循环。
 */
async function getDirectorySize(dirPath: string, isRoot = false): Promise<number> {
  let totalSize = 0;
  let items: import('fs').Dirent[];
  try {
    items = await fsp.readdir(dirPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const item of items) {
    const fullPath = path.join(dirPath, item.name);
    if (item.isDirectory()) {
      if (isRoot && CHROMIUM_CACHE_DIRS.has(item.name)) continue;
      totalSize += await getDirectorySize(fullPath, false);
    } else {
      try {
        totalSize += (await fsp.stat(fullPath)).size;
      } catch {
        // skip files we can't read
      }
    }
  }
  return totalSize;
}

function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const size = bytes / Math.pow(1024, i);
  return `${size.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

export function fileHandlers() {
  ipcMain.handle('file:selectDirectory', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory']
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('file:selectFile', async (_event, filters: any[]) => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('file:exists', async (_event, path: string) => {
    return await fileService.exists(path);
  });

  ipcMain.handle('file:read', async (_event, path: string) => {
    return await fileService.readFile(path);
  });

  ipcMain.handle('file:write', async (_event, path: string, content: string) => {
    try {
      await fileService.writeFile(path, content);
      return { success: true };
    } catch (error) {
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error' 
      };
    }
  });

  ipcMain.handle('file:openFolder', async (_event, pathOrModule: string) => {
    try {
      let folderPath: string;
      
      if (pathOrModule === 'worldbook' || pathOrModule === 'worldbooks') {
        folderPath = pathService.getDefaultPath('worldbook');
      } else if (pathOrModule === 'character' || pathOrModule === 'characters') {
        folderPath = pathService.getDefaultPath('character');
      } else if (pathOrModule === 'avatar' || pathOrModule === 'avatars') {
        folderPath = pathService.getDefaultPath('avatar');
      } else if (pathOrModule === 'creative' || pathOrModule === 'creatives') {
        folderPath = pathService.getDefaultPath('creative');
      } else if (pathOrModule === 'memory' || pathOrModule === 'memories') {
        folderPath = pathService.getDefaultPath('memory');
      } else {
        folderPath = pathOrModule;
      }

      if (!fs.existsSync(folderPath)) {
        try {
          fs.mkdirSync(folderPath, { recursive: true });
          console.log(`[fileHandlers] Created directory: ${folderPath}`);
        } catch (err) {
          return { success: false, message: `无法创建目录: ${folderPath}` };
        }
      }
      
      const result = await shell.openPath(folderPath);
      return { success: true };
    } catch (error) {
      console.error('Error opening folder:', error);
      return { success: false, message: error instanceof Error ? error.message : '未知错误' };
    }
  });

  ipcMain.handle('file:openFile', async (_event, filePath: string) => {
    try {
      if (!fs.existsSync(filePath)) {
        return false;
      }
      await shell.openPath(filePath);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('file:validatePath', async (_event, targetPath: string) => {
    return pathService.validatePath(targetPath);
  });

  ipcMain.handle('file:readJson', async (_event, fileName: string) => {
    return await fileService.readJsonFile(fileName);
  });

  ipcMain.handle('file:readAsBase64', async (_event, filePath: string) => {
    try {
      // 【页面进入性能】原 readFileSync 在主进程同步读整张图（角色卡约 3MB/张），
      // 一屏 10 张即阻塞主线程 ~30MB 读盘；改为异步读，避免拖慢同时进行的其他 IPC。
      let fileBuffer: Buffer;
      try {
        fileBuffer = await fsp.readFile(filePath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return { success: false, error: 'File not found' };
        }
        throw error;
      }
      const mimeType = getMimeType(filePath);
      const base64 = fileBuffer.toString('base64');
      return { success: true, data: `data:${mimeType};base64,${base64}` };
    } catch (error) {
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error' 
      };
    }
  });

  function getMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon'
    };
    return mimeTypes[ext] || 'application/octet-stream';
  }

  ipcMain.handle('file:writeBinary', async (_event, filePath: string, content: string, isBase64: boolean = true) => {
    try {
      await fileService.writeBinaryFile(filePath, content, isBase64);
      return { success: true };
    } catch (error) {
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error' 
      };
    }
  });

  ipcMain.handle('file:copyFile', async (_event, sourcePath: string, targetPath: string) => {
    try {
      if (!fs.existsSync(sourcePath)) {
        return { success: false, error: 'Source file not found' };
      }
      const dir = path.dirname(targetPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.copyFileSync(sourcePath, targetPath);
      return { success: true };
    } catch (error) {
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error' 
      };
    }
  });

  ipcMain.handle('app:getUserDataSize', async () => {
    try {
      const now = Date.now();
      if (dataSizeCache && dataSizeCache.expiresAt > now) {
        console.log('[fileHandlers] app:getUserDataSize 命中缓存');
        return { success: true, size: dataSizeCache.size, formattedSize: formatFileSize(dataSizeCache.size) };
      }
      const userDataPath = app.getPath('userData');
      const size = await getDirectorySize(userDataPath, true);
      dataSizeCache = { size, expiresAt: now + DATA_SIZE_CACHE_TTL_MS };
      return { success: true, size, formattedSize: formatFileSize(size) };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '未知错误' };
    }
  });
}
