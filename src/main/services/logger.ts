import * as fs from 'fs';
import * as path from 'path';
import { getModuleLogDir } from './logPathService';

/**
 * 统一的主进程日志服务
 * 提供 createLogger 工厂函数，按模块生成带有控制台输出与文件落盘能力的日志实例
 *
 * [2026-12-17] 性能治理：日志落盘由「逐行 statSync + appendFileSync」改为「内存缓冲 + 异步批量追加」。
 * 原实现每写一行日志都在主进程事件循环上做同步磁盘 I/O，日志文件随使用时长增大后
 * 单行写入成本上升，阻塞 IPC（页面加载/切换）响应；改为 200ms 节流批量写入，
 * 文件大小检查改为本地计数（仅首次/轮转时 statSync），退出前由 flushAllLogsSync 同步兜底。
 */

export interface Logger {
  error: (message: string, details?: string, context?: any) => void;
  warn: (message: string, details?: string, context?: any) => void;
  info: (message: string, details?: string, context?: any) => void;
  debug: (message: string, details?: string, context?: any) => void;
}

export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

// 日志文件相关配置
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const MAX_FILES = 5; // 每个模块最多保留的日志文件数量
// 缓冲刷盘间隔与立即刷盘阈值
const FLUSH_INTERVAL_MS = 200;
const FLUSH_BUFFER_BYTES = 64 * 1024;

let currentLogLevel: LogLevel = 'info';

const LOG_LEVEL_PRIORITY: Record<string, number> = {
  'DEBUG': 1,
  'INFO': 2,
  'WARN': 3,
  'ERROR': 4
};

export function setLogLevel(level: LogLevel): void {
  currentLogLevel = level;
}

// 已创建日志实例的同步刷盘函数集合，供进程退出前统一 flush
const syncFlushers = new Set<() => void>();

/**
 * 进程退出前同步刷新所有日志实例的待写缓冲，避免异步批量写入丢失尾部日志。
 */
export function flushAllLogsSync(): void {
  for (const flush of syncFlushers) {
    try {
      flush();
    } catch (e) {
      console.error('Failed to flush logs:', e);
    }
  }
}

// 将数字补齐为 2 位字符串
function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

// 生成 YYYYMMDD 格式的日期戳，用于日志文件名（按天分隔，每天一个文件）
function getFileDateStamp(date: Date): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  return `${year}${month}${day}`;
}

// 生成 YYYY-MM-DD HH:mm:ss 格式的可读时间戳，用于日志行
function getReadableTimestamp(date: Date): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

/**
 * 创建一个与指定模块绑定的日志实例
 * @param moduleName 模块名称，用于日志前缀与文件命名
 */
export function createLogger(moduleName: string): Logger {
  // 当前日志实例正在写入的文件路径，首次写入或轮转时创建
  let currentLogPath: string | null = null;
  // 当前日志文件大小（上次 statSync 结果 + 本进程已入队/已写入字节数），避免每行 statSync
  let currentLogSize = 0;
  // 待写入缓冲与节流状态
  let buffer: string[] = [];
  let bufferBytes = 0;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let flushing = false;

  // 根据当前日期生成日志文件路径：moduleName_YYYYMMDD.log（每天一个文件，同一天内持续追加）
  // 若当日文件已存在且达到大小上限，则追加序号（_1、_2…）避免覆盖当日数据
  function createNewLogFile(): string {
    const dateStamp = getFileDateStamp(new Date());
    const baseName = `${moduleName}_${dateStamp}`;
    const logDir = getModuleLogDir(moduleName);
    let fileName = `${baseName}.log`;
    let seq = 1;
    try {
      while (fs.existsSync(path.join(logDir, fileName)) && fs.statSync(path.join(logDir, fileName)).size >= MAX_FILE_SIZE) {
        fileName = `${baseName}_${seq}.log`;
        seq++;
      }
    } catch (e) {
      // 忽略文件系统异常，回退使用基础文件名
    }
    return path.join(logDir, fileName);
  }

  // 清理旧日志文件，为新文件腾出空间，保留最多 MAX_FILES 个
  function cleanupOldLogFiles(): void {
    try {
      const logDir = getModuleLogDir(moduleName);
      const prefix = `${moduleName}_`;
      const files = fs.readdirSync(logDir)
        .filter(file => file.startsWith(prefix) && file.endsWith('.log'))
        .sort()
        .reverse(); // 最新的排在前面

      // 删除最旧的文件，直到数量少于上限，为新文件留出位置
      while (files.length >= MAX_FILES) {
        const oldest = files.pop();
        if (oldest) {
          fs.unlinkSync(path.join(logDir, oldest));
        }
      }
    } catch (e) {
      console.error('Failed to cleanup old log files:', e);
    }
  }

  // 确保存在可写的日志文件，必要时执行轮转（仅首次与轮转时做一次 statSync）
  function ensureLogFile(): string {
    if (currentLogPath) {
      if (currentLogSize >= MAX_FILE_SIZE) {
        currentLogPath = createNewLogFile();
        cleanupOldLogFiles();
        try {
          currentLogSize = fs.statSync(currentLogPath).size;
        } catch {
          currentLogSize = 0;
        }
      }
      return currentLogPath;
    }

    // 首次写入：创建新文件
    currentLogPath = createNewLogFile();
    cleanupOldLogFiles();
    try {
      currentLogSize = fs.statSync(currentLogPath).size;
    } catch {
      currentLogSize = 0;
    }
    return currentLogPath;
  }

  // 异步批量刷盘：把当前缓冲合并后一次性 append，写失败仅记录控制台错误
  function flushAsync(): void {
    if (flushing || buffer.length === 0) return;
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const chunks = buffer.join('');
    const bytes = Buffer.byteLength(chunks, 'utf8');
    buffer = [];
    bufferBytes = 0;
    try {
      const logPath = ensureLogFile();
      currentLogSize += bytes;
      flushing = true;
      fs.promises.appendFile(logPath, chunks, 'utf8')
        .catch((e) => {
          console.error('Failed to write to log file:', e);
        })
        .finally(() => {
          flushing = false;
          // 写入期间又有新日志入队时继续调度
          if (buffer.length > 0 && !flushTimer) {
            scheduleFlush();
          }
        });
    } catch (e) {
      flushing = false;
      console.error('Failed to write to log file:', e);
    }
  }

  function scheduleFlush(): void {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushAsync();
    }, FLUSH_INTERVAL_MS);
    // 不因日志定时器阻止进程退出
    if (typeof (flushTimer as any).unref === 'function') {
      (flushTimer as any).unref();
    }
  }

  // 同步刷盘：进程退出前兜底，确保缓冲不丢
  function flushSync(): void {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (buffer.length === 0) return;
    const chunks = buffer.join('');
    const bytes = Buffer.byteLength(chunks, 'utf8');
    buffer = [];
    bufferBytes = 0;
    try {
      const logPath = ensureLogFile();
      currentLogSize += bytes;
      fs.appendFileSync(logPath, chunks, 'utf8');
    } catch (e) {
      console.error('Failed to write to log file:', e);
    }
  }

  syncFlushers.add(flushSync);

  // 核心写入逻辑：同时输出到控制台与内存缓冲（由异步批量刷盘落文件）
  function writeLog(level: string, message: string, details?: string, context?: any): void {
    // 日志级别过滤：仅输出配置级别及以上级别的日志
    const logPriority = LOG_LEVEL_PRIORITY[level] || 0;
    const configuredPriority = LOG_LEVEL_PRIORITY[currentLogLevel.toUpperCase()] || 0;
    if (logPriority < configuredPriority) {
      return;
    }

    // 控制台输出：使用 [moduleName] 前缀与对应级别的 console 方法
    const consoleMessage = `[${moduleName}] ${message}`;
    switch (level) {
      case 'ERROR':
        console.error(consoleMessage);
        break;
      case 'WARN':
        console.warn(consoleMessage);
        break;
      case 'INFO':
        console.info(consoleMessage);
        break;
      case 'DEBUG':
        console.debug(consoleMessage);
        break;
    }

    // 拼装日志行并放入内存缓冲
    try {
      const timestamp = getReadableTimestamp(new Date());

      // 行格式：[YYYY-MM-DD HH:mm:ss] [LEVEL] [moduleName] message
      let logLine = `[${timestamp}] [${level}] [${moduleName}] ${message}`;

      // 追加 details，缩进 2 个空格
      if (details) {
        logLine += `\n  ${details.split('\n').join('\n  ')}`;
      }

      // 追加 context（对象），以 JSON 格式缩进 2 个空格
      if (context && typeof context === 'object') {
        const contextStr = JSON.stringify(context, null, 2);
        logLine += `\n  ${contextStr.split('\n').join('\n  ')}`;
      }

      // 条目之间以 \n 分隔
      const line = logLine + '\n';
      buffer.push(line);
      bufferBytes += Buffer.byteLength(line, 'utf8');
      if (bufferBytes >= FLUSH_BUFFER_BYTES) {
        flushAsync();
      } else {
        scheduleFlush();
      }
    } catch (e) {
      console.error('Failed to write to log file:', e);
    }
  }

  return {
    error: (message, details, context) => writeLog('ERROR', message, details, context),
    warn: (message, details, context) => writeLog('WARN', message, details, context),
    info: (message, details, context) => writeLog('INFO', message, details, context),
    debug: (message, details, context) => writeLog('DEBUG', message, details, context),
  };
}
