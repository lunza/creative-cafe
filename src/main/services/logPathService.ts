import * as fs from 'fs';
import * as path from 'path';
import { getUserDataPath } from '../utils/appPath';

/**
 * 日志根目录统一收口到数据区：appData/logs（开发/便携）、userData/logs（安装版）。
 */
function getLogBaseDir(): string {
  return path.join(getUserDataPath(), 'logs');
}

export function getLogDir(): string {
  const logBaseDir = getLogBaseDir();
  if (!fs.existsSync(logBaseDir)) {
    fs.mkdirSync(logBaseDir, { recursive: true });
  }
  return logBaseDir;
}

/**
 * 获取模块专属日志目录：logs/<moduleName>/
 * 按模块分目录存放日志文件，避免所有日志散落在 logs 根目录
 */
export function getModuleLogDir(moduleName: string): string {
  const moduleDir = path.join(getLogDir(), moduleName);
  if (!fs.existsSync(moduleDir)) {
    fs.mkdirSync(moduleDir, { recursive: true });
  }
  return moduleDir;
}
