import { app, BrowserWindow } from 'electron';
import path from 'path';
// ⚠️ [Spec: migrate-user-data-to-project-root] 本文件顶层只允许静态 import electron 与纯路径工具：
// 数据服务模块（./ipc 及其传递依赖）必须在 whenReady 内动态 import——模块级单例
// （CategoryDictionaryService / ThumbnailService / storageManager 等）在构造时即锁定
// userData 派生路径，若 setPath 晚于它们被 import，路径会分裂到旧 APPDATA 与新 appData 两处。
import { getDataRoot, isDevRuntime } from './utils/appPath';
import { migrateUserDataOnce } from './services/dataMigrationService';

// [2026-11-10] 启动性能埋点：以主进程模块求值时刻为 0 点输出各阶段耗时。
// 与渲染层 [perf] 日志同前缀，主进程会把渲染层的 [perf] 行转发到同一份日志里。
const __bootT0 = performance.now();
function mainPerf(name: string): void {
  console.log(
    `[perf] main:${name} ${Math.round(performance.now() - __bootT0)}ms uptime=${Math.round(process.uptime() * 1000)}ms`
  );
}
mainPerf('module-loaded');

// ========== [Spec: migrate-user-data-to-project-root] dev 模式：一次性迁移 + userData 单点重定向 ==========
// 必须在模块顶层执行（先于任何数据服务模块被 import）。迁移失败则回退旧目录，系统不中断。
// [2026-10-24] 判定由 `!app.isPackaged` 改为 `isDevRuntime()`：Electron 33 在 `electron .`
// 启动时 `app.isPackaged` 实测为 true，会让本段静默跳过 → 数据根落到空的 %APPDATA% → 资源加载不出来。
if (isDevRuntime()) {
  const mig = migrateUserDataOnce();
  if (!mig.fallback) {
    app.setPath('userData', getDataRoot());
    console.log(`[App] userData redirected (dev): ${getDataRoot()}`);
  } else {
    console.warn(`[App] userData migration failed, keeping legacy APPDATA userData: ${mig.reason}`);
  }
}

// ========== 全局异常处理器（防止未捕获的 Promise rejection / 同步异常导致主进程崩溃） ==========
// 【重点标记】修复：增量向量化等 fire-and-forget 调用若产生逃逸异常，Node.js 16+ 默认会退出进程，
// 导致 vite-plugin-electron 的 taskkill 触发超时崩溃。此处仅记录日志，不退出进程。
process.on('unhandledRejection', (reason, _promise) => {
  console.error('[Main Process] UNHANDLED REJECTION (swallowed to prevent crash):', reason);
});

process.on('uncaughtException', (error) => {
  console.error('[Main Process] UNCAUGHT EXCEPTION (swallowed to prevent crash):', error);
  // 不调用 process.exit()，让进程继续运行；真正的致命错误由 Electron 自身处理
});

if (process.platform === 'win32') {
  try {
    require('child_process').execSync('chcp 65001', { stdio: 'ignore' });
  } catch {
  }
  process.stdout.setDefaultEncoding('utf8');
  process.stderr.setDefaultEncoding('utf8');
}

const isDev = !!(process.env.VITE_DEV_SERVER_URL) || process.env.NODE_ENV === 'development';

let mainWindow: BrowserWindow | null = null;

// 数据服务句柄：whenReady 内动态 import 后赋值（避免静态 import 早于 setPath 锁定路径）
let abortAllActiveRequests: () => void = () => {};
let abortAllAIRequests: () => number = () => 0;
let startLanApiServer: () => void = () => {};
let stopLanApiServer: () => void = () => {};

export function sendLogToRenderer(message: string, type: 'error' | 'warn' | 'info' | 'debug' = 'info') {
  console.log(`[${type.toUpperCase()}] ${message}`);
}

/**
 * [2026-11-10] 创建窗口。loadContent=false 时只建窗（白底）不加载页面，
 * 由调用方在 IPC 就绪后再 loadWindowContent() —— 目的是让窗口更早出现，
 * 而不是让用户先盯着「什么都没有」等主进程把数据服务模块加载完。
 */
function createWindow(loadContent = true) {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1200,
    minHeight: 700,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      allowRunningInsecureContent: false
    },
    frame: true,
    titleBarStyle: 'default',
    backgroundColor: '#ffffff'
  });

  const scriptSrc = isDev ? "'self' 'unsafe-inline' 'unsafe-eval'" : "'self' 'unsafe-inline'";

  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; " +
            `script-src ${scriptSrc}; ` +
            "style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: blob:; " +
            "connect-src 'self' http://localhost:* http://127.0.0.1:* https://api.github.com https://raw.githubusercontent.com; " +
            "font-src 'self' data:; " +
            "media-src 'self' blob:; " +
            "worker-src 'self' blob:; " +
            "child-src 'self' blob:;"
          ]
        }
      });
    });

  if (loadContent) {
    loadWindowContent();
  }

  // [2026-11-10] 窗口可见性里程碑：did-finish-load 之前窗口只有白底，
  // ready-to-show 才是「用户能看见界面」的时刻。
  mainWindow.webContents.on('did-finish-load', () => mainPerf('renderer-did-finish-load'));
  mainWindow.once('ready-to-show', () => mainPerf('window-ready-to-show'));
  // [2026-11-10] 把渲染进程的 [perf] 单行日志转发到主进程控制台，
  // 让启动/切页/数据加载耗时与主进程日志落在同一份文件，便于脚本解析前后对比。
  mainWindow.webContents.on('console-message', (_event, _level, message) => {
    if (typeof message === 'string' && message.startsWith('[perf]')) {
      console.log(message);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Abort all active generation requests on page refresh (F5/Cmd+R) or navigation
  mainWindow.webContents.on('will-navigate', () => {
    abortAllActiveRequests();
  });
}

/** [2026-11-10] 真正把页面装进已创建的窗口（dev 走 dev server，prod 走 dist/index.html） */
function loadWindowContent(): void {
  if (!mainWindow) return;
  if (isDev) {
    const devUrl = 'http://localhost:5174';
    console.log(`Loading development URL: ${devUrl}`);
    mainWindow.loadURL(devUrl);
  } else {
    console.log('Loading production file');
    mainWindow.loadFile(path.join(__dirname, '../index.html'));
  }
}

app.whenReady().then(async () => {
  mainPerf('when-ready');
  // [2026-11-10] 先建窗（白底）再加载数据服务模块：用户更早看到应用窗口出现，
  // 而不是先盯着桌面等主进程把整条 IPC/服务依赖图加载完。页面内容在 IPC 就绪后立刻装入。
  createWindow(false);
  mainPerf('window-created-early');
  // [Spec: migrate-user-data-to-project-root] 数据服务模块必须在此动态 import：
  // setPath 已在模块顶层完成（先于一切数据服务 import），此时所有 userData 派生路径正确。
  const [ipc, writingHandlers, aiHandlers, lanServer] = await Promise.all([
    import('./ipc'),
    import('./ipc/handlers/writingHandlers'),
    import('./ipc/handlers/aiHandlers'),
    import('./services/lanApiServer/server'),
  ]);
  abortAllActiveRequests = writingHandlers.abortAllActiveRequests;
  abortAllAIRequests = aiHandlers.abortAllAIRequests;
  startLanApiServer = lanServer.startLanApiServer;
  stopLanApiServer = lanServer.stopLanApiServer;
  mainPerf('module-graph-imported');

  ipc.setupIpcHandlers();
  mainPerf('ipc-ready');

  // IPC 就绪后才装页面：保证渲染进程首个 IPC（setting:load）一定能被响应
  loadWindowContent();
  mainPerf('content-load-started');

  // dev-only：无头 E2E 自动执行（Spec: add-novel-writing-pipeline-api）
  // 通过环境变量 PIPELINE_E2E_SCALE=smoke|full|v2-integrated 触发；打包版忽略。
  // - smoke/full：runE2E，报告落盘 data/writing-projects/exports/e2e-report-*.json
  // - v2-integrated：runV2IntegratedE2E（Spec: test-writing-v2-integrated-e2e），
  //   整合剧情审核单条修正 + 表格整理 + 表格上下文注入，报告落盘 exports/v2-integrated-report-*.json
  // 完成后不退出，便于 UI 查看。
  const e2eScale = process.env.PIPELINE_E2E_SCALE;
  if (isDevRuntime() && (e2eScale === 'smoke' || e2eScale === 'full' || e2eScale === 'v2-integrated')) {
    const { writingPipelineService } = await import('./services/writing/WritingPipelineService');
    setTimeout(() => {
      const runner =
        e2eScale === 'v2-integrated'
          ? writingPipelineService.runV2IntegratedE2E()
          : writingPipelineService.runE2E({ scale: e2eScale as 'smoke' | 'full' });
      runner
        .then((res) => {
          console.log(
            `[PipelineE2E] auto-run finished success=${res.success} verdict=${res.data?.report?.verdict ?? '-'} error=${res.error ?? ''}`
          );
        })
        .catch((e) => console.error('[PipelineE2E] auto-run crashed:', e));
    }, 6000);
  }

  // 启动内嵌 LAN API 服务（供局域网安卓客户端访问；Spec: add-android-chat-client / Task 1）
  startLanApiServer();

  // 初始化向量注册表服务
  (async () => {
    try {
      const { vectorRegistryService } = await import('./services/VectorRegistryService');
      await vectorRegistryService.initialize();
      console.log('[App] VectorRegistryService initialized successfully');
    } catch (error) {
      console.error('[App] Failed to initialize VectorRegistryService:', error);
    }
  })();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      // [2026-11-10] 激活路径要「建窗 + 装页面」两步都做
      createWindow(false);
      loadWindowContent();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// 关键修复：使用事件阻止机制确保异步持久化完成后再退出
let isQuitting = false;
let hasPersisted = false;

app.on('before-quit', (event) => {
  // 如果已经持久化完成，允许退出
  if (hasPersisted || isQuitting) {
    return;
  }

  // 停止内嵌 LAN API 服务（Spec: add-android-chat-client）
  stopLanApiServer();

  // 中止所有活跃的 AI HTTP 请求（世界书翻译/润色/审核等），避免退出后孤儿请求继续执行
  const cancelledAICount = abortAllAIRequests();
  if (cancelledAICount > 0) {
    console.log(`[App] before-quit: aborted ${cancelledAICount} active AI request(s)`);
  }

  // 阻止退出，先执行异步持久化
  event.preventDefault();
  console.log('[App] before-quit: blocking quit to persist vector data...');

  // 标记正在退出，防止死循环
  isQuitting = true;
  
  // 异步执行持久化，完成后再次调用 app.quit()
  (async () => {
    try {
      const { vectorStoreService } = await import('./services/VectorStoreService');
      const { vectorRegistryService } = await import('./services/VectorRegistryService');

      // sqlite-vec 后端：SQLite 通过 WAL 自动落盘，vectorStoreService.persist() 为 no-op；
      // 但 vectorRegistryService 仍需持久化 source/scope 元数据，故无条件调用。
      console.log('[App] Persisting vector registry (sqlite-vec auto-persists)...');
      await vectorStoreService.persist();
      await vectorRegistryService.persist();
      console.log('[App] Vector registry persisted successfully');
    } catch (error) {
      console.error('[App] Failed to persist vector data before quit:', error);
    } finally {
      hasPersisted = true;
      console.log('[App] Persist complete, quitting...');
      app.quit();
    }
  })();
});
