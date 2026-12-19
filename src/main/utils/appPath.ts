/**
 * Electron app 路径获取工具
 * 解决 Vite 打包后 electron.app 未定义的问题
 */

import { app as electronApp } from 'electron';
import path from 'path';

// 安全地获取 electron app 对象
// 在 Vite 打包后的环境中，直接导入的 app 可能为 undefined
export const app = electronApp || (() => {
  try {
    const electron = require('electron');
    return electron?.app;
  } catch {
    return null;
  }
})();

/**
 * 安全地获取 Electron app 路径
 * @param type - 路径类型 (appData, userData, temp 等)
 * @returns 路径字符串
 */
export function getAppPath(type: string): string {
  try {
    // 优先使用安全获取的 app 对象
    if (app && typeof app.getPath === 'function') {
      return app.getPath(type);
    }
  } catch (e) {
    // 静默失败，使用兜底方案
  }
  
  // 最终兜底：使用环境变量
  switch (type) {
    case 'appData':
    case 'userData':
      return process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
    case 'temp':
      return process.env.TEMP || process.env.TMP || path.join(process.env.USERPROFILE || '', 'AppData', 'Local', 'Temp');
    default:
      return process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
  }
}

/**
 * 获取应用数据目录
 */
export function getAppDataPath(): string {
  return getAppPath('appData');
}

/**
 * 获取用户数据目录
 */
export function getUserDataPath(): string {
  return getAppPath('userData');
}
/**
 * 获取项目根目录
 * 优先使用 Electron 的 app.getAppPath()（开发环境返回项目根，含 package.json 的目录），
 * 失败时降级到 process.cwd()（与 fileService 等模块一致）。
 */
export function getProjectRoot(): string {
  try {
    if (app && typeof app.getAppPath === 'function') {
      return app.getAppPath();
    }
  } catch {
    // 静默失败，使用兜底方案
  }
  return process.cwd();
}

/**
 * 是否开发运行时（[2026-10-24] 新增，修复「重启后资源加载不出来」）
 *
 * ⚠️ 不要再用 `app.isPackaged` 判断开发/生产：在本项目实测中，用
 * `electron .`（默认应用模式）启动时 Electron 33 的 `app.isPackaged` 返回 **true**
 * （`process.defaultApp === true` 却 `isPackaged === true`），导致：
 *  - `index.ts` 的 dev userData 重定向整段被跳过 → 数据根落到 `%APPDATA%\creative-cafe`
 *    （空的旧目录），而真实数据在 `项目根/appData` → 角色/素材/设置全部「加载不出来」；
 *  - `getDatabaseDir()` 同样把向量库写到 `%APPDATA%` 而不是项目根 `database/`。
 * 因此统一以「开发服务器环境变量 / defaultApp / packaged 兜底」联合判定。
 */
export function isDevRuntime(): boolean {
  if (process.env.VITE_DEV_SERVER_URL) return true;
  if (process.env.NODE_ENV === 'development') return true;
  if (process.defaultApp === true) return true;
  try {
    if (app && typeof app.isPackaged === 'boolean') return !app.isPackaged;
  } catch {
    // 忽略
  }
  return true;
}

/**
 * 便携版（绿色版）根目录：electron-builder portable 构建会注入 PORTABLE_EXECUTABLE_DIR。
 * 存在时所有可写数据落在 exe 同目录，不再写 %APPDATA%。
 */
export function getPortableRoot(): string | null {
  const dir = process.env.PORTABLE_EXECUTABLE_DIR;
  return dir && dir.trim() ? dir : null;
}

/**
 * 获取数据库文件存储目录。
 *
 * 统一收口到数据根下的 `database/`：
 * - 开发环境：项目根/appData/database
 * - 便携版：exe 同目录/appData/database
 * - 安装版：userData/database
 *
 * 用于 SqliteVecBackend 的向量 DB 文件路径 + tagRagService 的 meta 文件路径。
 */
export function getDatabaseDir(): string {
  return path.join(getDataRoot(), 'database');
}

/**
 * 获取本地模型缓存目录（embedding 模型下载位置）。
 *
 * 统一收口到数据根下的 `models/`：
 * - 开发环境：项目根/appData/models
 * - 便携版：exe 同目录/appData/models
 * - 安装版：userData/models
 */
export function getModelsDir(): string {
  return path.join(getDataRoot(), 'models');
}

/**
 * 获取统一数据根目录（Spec: migrate-user-data-to-project-root）。
 *
 * - 开发环境（isDevRuntime）：项目根目录/appData
 * - 便携版（PORTABLE_EXECUTABLE_DIR）：exe 同目录/appData（绿色版解压即用）
 * - 安装版或兜底：userData（%APPDATA%\creative-cafe，app.asar 只读）
 *
 * 本函数是「重定向目标」的单一事实来源；index.ts 在 dev / 便携版据此调用
 * app.setPath('userData', getDataRoot())，全部既有路径引用自动跟随。
 */
export function getDataRoot(): string {
  if (isDevRuntime()) {
    return path.join(getProjectRoot(), 'appData');
  }
  const portableRoot = getPortableRoot();
  if (portableRoot) {
    return path.join(portableRoot, 'appData');
  }
  return getAppPath('userData');
}

/**
 * 将 __USER_DATA__ 占位符替换为实际用户数据路径
 * 仅当路径以 __USER_DATA__ 开头时执行替换，否则原样返回。
 * @param dir - 可能包含 __USER_DATA__ 占位符的路径
 * @returns 解析后的实际路径
 */
export function resolveUserDataPlaceholder(dir: string): string {
  if (dir.startsWith('__USER_DATA__')) {
    return dir.replace('__USER_DATA__', getUserDataPath());
  }
  return dir;
}
