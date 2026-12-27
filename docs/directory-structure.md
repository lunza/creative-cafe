# 项目目录分区规范

> 本文件定义 creative-cafe 的目录分区、各目录用途与存放规范。
> 配套 `.gitignore` 使用：凡「跟踪策略 = 忽略」的目录，克隆后不存在，由运行时自动创建。
> 原则：**根目录不堆放分区归属明确的文件**——任何新文件必须先判断它属于哪一区。

## 总览

```
creative-cafe/
├── 代码区        src/  scripts/（含 native-prebuilds/）  android-client/
├── 文档区        docs/（含 docs/技术文档.md、docs/user-manual.md、docs/FIX_RECORDS.md 等）  README.md  CHANGELOG.md  AGENTS.md
├── 运行时        .runtime/node/（便携 Node）  .runtime/release/（打包产物）  .venv/（便携 Python）
├── 数据区        appData/  ← 唯一数据根：data/ database/ models/ logs/
├── 构建/依赖     dist/  build/（图标）  node_modules/  .venv/
└── 临时区        tmp/   scripts/test-output/
```

## 1. 代码区（跟踪）

| 目录/文件 | 用途 |
|---|---|
| `src/main/` | Electron 主进程：服务、IPC handler、preload、工具 |
| `src/renderer/` | 渲染层：React 组件、hooks、页面 |
| `src/shared/` | 主/渲染共享类型与工具 |
| `scripts/` | 构建辅助与开发脚本（启动/升级脚本、图标生成、提示词优化、冒烟测试等） |
| `scripts/native-prebuilds/` | `better-sqlite3` 预编译原生模块（启动脚本自动部署，原 `package/` 已迁入） |
| `scripts/update.bat` / `scripts/update.sh` | 一键升级脚本入口（原根目录 `update.*` 已迁入） |
| `android-client/` | Android 聊天客户端（React Native，独立 package.json） |
| `package.json` / `package-lock.json` | 依赖声明与锁定（**lock 必须入库**）；`package.json` 同时是版本真源，含 `build`（electron-builder，输出 `.runtime/release`）、`eslintConfig`、`prettier` 配置 |
| `tsconfig.json` / `vite.config.ts` | 编译、构建配置（约定必须在根目录） |
| `start.bat` / `start.sh` | 一键启动入口（分别在 `scripts/start.ps1` 与自身实现） |

**规范**：源码只进 `src/`；一次性调试脚本不落在根目录（见临时区）。

## 2. 文档区（跟踪）

| 目录/文件 | 用途 |
|---|---|
| `docs/技术文档.md` | 最新技术文档（架构、模块、数据存储、IPC/LAN、构建交付，随版本维护） |
| `docs/user-manual.md` | 系统内使用手册（顶栏「帮助」HelpViewer 同源） |
| `docs/FIX_RECORDS.md` | 缺陷修复记录与根因分析（按 §章节编号引用） |
| `docs/android-client.md` | 安卓客户端开发与集成文档 |
| `docs/writing-pipeline-api.md` | 写作模式 2.0 管线 API |
| `docs/提示词工程.md` | 提示词工程实践笔记 |
| `docs/SDXL角色一致性方案.md` | SDXL 角色一致性调研与方案 |
| `docs/directory-structure.md` | 本文件：目录分区规范 |
| `docs/danbooruE621AutocompleteTag_22122024Refined/` | Danbooru/e621 标签库 CSV 数据（非文档，数据文件保留；内置标签库文件名另见 `tagAutocompleteService.ts`) |
| `README.md` | 项目入口说明（根目录约定） |
| `CHANGELOG.md` | 版本变更日志（根目录约定） |
| `AGENTS.md` | AI 代理工作区规则（根目录约定） |
| `index.html` | Vite 渲染进程入口（根目录约定） |
| `.gitignore` | Git 忽略规则（必须根目录） |

**规范**：新文档按主题归入 `docs/` 子目录，不散落根目录。

## 3. 数据区（忽略，运行时创建）——统一收口到 appData/

开发环境为项目根 `appData/`，便携版为 exe 同目录 `appData/`，安装版为 `%APPDATA%\creative-cafe\`；
三者的相对子目录结构一致：

| 子目录 | 用途 | 创建方 |
|---|---|---|
| `appData/data/` | 业务用户数据（设置、角色、世界书、记忆、Agent、Dashboard tips.json 等） | 各数据服务 + `fileService` |
| `appData/database/` | 活跃向量库（sqlite-vec，`database/vectors/...`） | `SqliteVecBackend` |
| `appData/models/` | 本地嵌入模型缓存（按设置由 `ModelDownloadService` 自动下载，如 `onnx-community/Qwen3-Embedding-0.6B-ONNX`） | `EmbeddingWorkerService` / `ModelDownloadService` |
| `appData/logs/` | 运行日志，按模块分子目录（`logs/<module>/`）与启动日志 `dev-start.log` | `logPathService` / 启动脚本 |
| `appData/attachments/` | 附件数据 | 存储服务 |
| `appData/backups/` | 升级本地备份 | update 脚本 |

**`appData/` 三类内容边界**（同一目录混放，清理时须区分）：

| 类别 | 内容 | 清理策略 |
|---|---|---|
| 业务数据 | `data/`、`database/vectors/`、`agent/memory.db*`、`character-favorites.json`、`vector_registry.json`、`logs/` 当日日志 | **保留**，删除即丢用户数据 |
| 应用缓存 | `thumbnails/*`（可重建）、`models/`（可重新下载）、`database/vectors/tag_library/`（配置 CSV 后可重扫）、孤儿向量目录、旧日期日志 | 白名单内可清 |
| Chromium 运行时 | `Local Storage/`、`Session Storage/`、`Network/`、`Preferences`、`Local State`、`SharedStorage*`、`WebStorage/`、`blob_storage/` 与可重建的 `Cache/`、`Code Cache/`、`GPUCache/`、`Dawn*Cache/` | **`Local Storage` 等必须保留**；仅可清缓存类 |

**可清缓存白名单**（应用关闭后）：`appData/Cache/`、`appData/Code Cache/`、`appData/GPUCache/`、`appData/DawnGraphiteCache/`、`appData/DawnWebGPUCache/`、`appData/DevToolsActivePort`、`appData/thumbnails/*`、`appData/logs/*/*_<旧日期>.log`、`appData/models/*`（按需重下）、`appData/database/vectors/tag_library/*`（须同时删 `database/tag_rag_meta.json`）。

**存储规范**：
- **知识库向量唯一存储位置**：`appData/database/vectors/<sourceType>/<sourceId>/<dim>/vectors.db`；`data/knowledge-base.json` 只存文本与 `metadata.vectorized` 标记，不再内嵌 `vector` 数组（瞬态预计算输入用完即删）。
- **群聊目录**：统一为 `data/groupChats/`（与 `GroupChatStorageService` 一致），不存在 `group-chats/`、`groupchats/` 变体。
- **记忆目录**：活跃数据只看 `data/memories/`（`chats/`、`state/`、`chatlog/`、`narrative-memory.db`、`state-versions.db`）；`data/memory/`（单数）与 `memory-tables.db` 属已下线记忆表格遗留，不再使用。
- `Local Storage/` 承载渲染层收藏、UI 偏好、阅读排印等用户配置，**禁止当作缓存删除**。
- `agent/memory.db*` 是活跃 Agent 记忆/用量/定时任务/审计库，不是缓存。

**规范**：代码路径一律经 `appPath.ts`（`getDataRoot` / `getDatabaseDir` / `getModelsDir`）与 `getUserDataPath()` 推导，禁止硬编码。数据区目录可整体删除重建（会丢用户数据，勿在生产环境删）。

## 4. 日志（已并入数据区）

| 目录 | 用途 |
|---|---|
| `appData/logs/` | 运行日志，按模块分子目录（`appData/logs/<module>/`）；启动脚本日志 `appData/logs/dev-start.log` |

**规范**：日志只经 `logPathService.getLogDir()` / `getModuleLogDir()` 写入，禁止在根目录或其他位置落 `.log` 文件。

## 5. 临时区与运行时（忽略）

| 目录 | 用途 |
|---|---|
| `tmp/` | **所有**运行时临时产物唯一存放地：调试截图、UI 树 dump、tsc/eslint 错误快照、一次性脚本、中间 JSON |
| `.runtime/node/` | 便携 Node.js（启动脚本始终使用，不依赖系统 Node） |
| `.runtime/release/` | `electron-builder` 打包输出（portable exe / NSIS / win-unpacked） |
| `.venv/` | 项目根自包含 Python 3.12 + modelscope（绿色包随包分发，不入库） |

**规范**：
- 任何临时文件（`.tmp-*`、`*.png` 调试截图、`*-errors*.txt`、一次性 `tmp-*.js`）只准写 `tmp/`，禁止落项目根
- `tmp/` 内容可随时整体清空，无任何保留价值
- 由 `.gitkeep` 占位保证目录存在

## 6. 测试数据区（忽略）

| 目录 | 用途 |
|---|---|
| `scripts/test-output/` | 测试脚本运行时输出（PNG / log 产物） |

**规范**：测试脚本的输出统一写这里，不进 `tmp/`（测试产物需要可追溯，临时产物不需要）。

## git 跟踪策略汇总

| 跟踪 | 忽略 |
|---|---|
| 代码区全部、文档区全部 | 数据区（appData/）、临时/运行时区（tmp/、.runtime/、.venv/）、测试数据区（scripts/test-output/） |
| | 依赖（node_modules）、构建产物（dist/build）、IDE 工作区（.trae/.dbg/.learnings/.vscode）、环境敏感（.env*/*.local/*.keystore）、OS 文件（Thumbs.db/.DS_Store） |
