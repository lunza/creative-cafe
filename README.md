# 创想咖啡厅 Creative Café

> **AI 驱动的 SillyTavern 创意工坊** —— 角色卡、世界书、对话、写作、知识库、智能体的一体化桌面工作台。

**当前版本：v2.2.0** ｜ Electron 桌面应用 + 局域网 API + 安卓客户端（支持绿色版解压即用）

---

## 这是什么

Creative Café 是一款面向 AI 角色扮演与创意写作场景的**本地桌面工具**。它把过去散落在多个脚本、多个软件里的工作——角色卡制作、世界书编写、对话测试、长篇写作、资料检索——收敛到同一个界面，并且**全部数据都存在你自己的电脑上**。

> **独立项目声明**：本项目为完全独立开发的创意内容管理工具，仅与 SillyTavern **共享相同的角色卡（V2/V3 PNG）与世界书（JSON）文件格式**，无其他关联。它不依赖、不修改、也不启动 SillyTavern。

---

## 核心特性

### 🎭 角色卡管理
- **标准格式兼容**：完整支持 SillyTavern V2 / V3 PNG 角色卡（`chara` + `ccv3` tEXt chunk）
- **可视化编辑**：名称、描述、性格、场景、首条消息、对话示例等 V3 全字段独立编辑
- **AI 辅助创作**：按字段翻译、润色、生成；支持「AI 生成角色卡」与从漫画图片识别生成角色信息
- **导入 / 导出**：批量导入 PNG/JPG/WebP 角色卡；导出为符合 V3 规范的 PNG
- **角色卡编辑智能助手**：内置对话式助手，用自然语言改卡

### 💬 角色对话（对话模式）
- **阅读体验可调**：字号、行距、段落间距、气泡样式、Markdown 渲染精细控制
- **配色一键切换**：内置多套护眼配色预设（含苔绿 / 米黄 / 雾蓝等），**整个对话界面统一换色**
- **角色状态数值**：状态面板实时更新；数值变更经 SQLite 版本库持久化，支持**逐项卷回**到任意历史消息
- **世界书关联（RAG）**：关键词触发 + 向量语义检索双通道注入
- **去 AI 味润色**：内置 27 种模式的中文润色规则集，降低机械感
- **多媒体**：表情差分（自动识别 `<<<EXPRESSION>>>` 标签）、对话内图片生成与审核
- **禁词过滤**：三级执行策略（重试并替换 / 拦截 / 仅记录）
- **版本快照**：自动存档 + 手动快照，可整段回退对话到任意时间点

### ✍️ 写作模式 2.0
- **项目库**：与旧版共用数据，零迁移；DB 项目实体为单一真相源 + 内存投影防抖落盘
- **分片生成流水线**：`IDLE → PLANNING → STREAMING → INTEGRATING → DONE/ERROR` 状态机
- **章节版本快照**：手动快照 + 自动存档，支持恢复
- **表格整理面板**：模板绑定 → AI 整理 → 预览 → 确认 / 回滚
- **文本转写**：适配 `jialinyyzz/humanizer` 模型的整章改写

### 🎨 创作中心
- **Milkdown 编辑器**：专业 Markdown 编辑体验（Crepe 预设 + AI 工具条）
- **创意 → 结构化**：AI 将自由创意按 V3 标准拆分为字段，一键导出 PNG 角色卡
- **AI 辅助工具**：选中文本即可扩写、润色、翻译

### 📖 世界书管理
- **标准 JSON 格式**：完整兼容 SillyTavern 世界书条目结构
- **条目管理**：创建 / 编辑 / 删除，多条目批量操作
- **AI 智能生成**：辅助生成世界观、地理、势力、历史等设定
- **关系图谱**：可视化条目间关联；内置条目审计
- **世界书编写智能体**：智能体中心驱动的自动化编写

### 🧠 记忆中心
- **叙事记忆**：事件时间线 + 事实档案 + 分层摘要，支持预览、手动压缩与事实增删改（记忆表格已下线）
- **聊天记录管理**：按角色卡查看聊天记录、编辑 JSON、向量化与删除

### 📚 知识库与向量检索
- **多格式导入**：PDF、DOCX、TXT 等
- **本地向量化**：`sqlite-vec` + `better-sqlite3`，可选本地模型或远程 Embedding
- **语义检索**：对话与世界书场景直接复用检索结果

### 🤖 智能体中心
- **Skill 体系**：可注册的智能体技能（含表格整理等内置技能）
- **工具调用**：工具注册表 + 网络搜索工具组
- **Agent 生命周期管理**：多轮迭代、流式回复、`finishReason` 收敛

### ✨ 提示词管理
- **模板 CRUD**：对话 / 写作等场景的提示词模板集中管理
- **版本历史与回滚**：按 `recordId` 精确定位历史版本

### 👤 用户人设
- 创建与管理多套个人对话人设（Persona），统一配置存储路径

### 🌐 局域网 API + 安卓客户端
- **LAN API 服务**（默认端口 `8787`）：把桌面端的对话能力暴露到局域网
- **安卓客户端**：纯客户端形态，功能完全由服务端决定，支持亮/暗主题、移动端角色卡编辑

### 🎛️ 系统设置
- **多 AI 引擎**：配置多个 API 引擎并切换，支持备用引擎（fallback）
- **主题**：亮色 / 暗色 / 跟随系统；侧边栏 `v1.1.0` 版本号实时取自 package.json
- **路径管理**：各模块存储路径一键打开对应文件夹

---

## 技术栈

| 层级 | 技术选型 |
|------|----------|
| 桌面框架 | Electron 33（Chromium 130） |
| 前端 | React 18 · TypeScript · Ant Design 6 · Zustand 5 |
| 构建 | Vite 5（dev server 端口 `5174`）· electron-builder |
| Markdown | Milkdown 7（Crepe） |
| 向量检索 | sqlite-vec · better-sqlite3 · @xenova/transformers |
| AI 集成 | AI SDK V6 · OpenAI SDK |
| 角色卡读写 | @lenml/char-card-reader · png-chunks-extract · png-chunk-text |
| 安卓客户端 | React Native |
| 测试 | Vitest（`npm test`）· TypeScript 严格模式 |
| 日志 | 统一分级日志系统（error / warn / info / debug） |

---

## 快速开始

### 绿色版（解压即用，不依赖本机环境）

项目所有运行时都放在项目目录内，**不要求本机安装 Node.js / npm / Python**：

| 目录 | 用途 |
|---|---|
| `.runtime/node/` | 便携 Node.js v22.14.0（含 npm/npx），启动脚本始终强制使用它 |
| `.venv/` | 自包含 Python 3.12 运行时 + `modelscope`（仅 ModelScope 模型下载加速用，缺失时自动走内置 HTTPS 下载） |
| `node_modules/` | 前端与 Electron 依赖（绿色包内已随附；缺失时才会联网安装） |
| `scripts/native-prebuilds/` | `better-sqlite3` 预编译原生模块（无需 VS 构建工具） |

**使用方式**：解压后双击根目录 **`start.bat`**（Windows）或执行 **`start.sh`**（macOS / Linux）。
脚本会忽略系统 Node/npm，强制使用 `.runtime/node`，自动完成：环境检测 → 依赖检查 → 原生模块部署 → 启动 Vite → 拉起 Electron。**零配置、无需 Visual Studio、无需管理员权限。**

- 首次运行若目录缺少 `.runtime/node`，脚本会自动从国内镜像下载到项目目录；
- 运行数据全部写在项目根 `appData/` 下：`data/`、`database/`、`models/`、`logs/`。

### Portable 单文件版（绿色 exe）

```bash
npm run electron:build   # 输出 .runtime/release/CreativeCafe-portable-2.2.0.exe
```

- 便携版通过 `PORTABLE_EXECUTABLE_DIR` 识别自身，数据写在 **exe 同目录** 的 `appData/`（内含 `data/`、`database/`、`models/`、`logs/`），不再写 `%APPDATA%`。
- 打包时 `.venv` 通过 `extraResources` 一并带入 `resources/.venv`，模型下载仍优先使用内置 `.venv`。

### 手动启动（开发）

```bash
.runtime\node\npm.cmd install   # 安装依赖（或直接用系统 npm）
.runtime\node\npm.cmd run dev   # 启动开发环境（Vite + Electron）

npm run build            # 构建生产包
npm run electron:build   # 打包安装程序（NSIS + portable）
npm run typecheck        # 类型检查（tsc --noEmit）

./scripts/update.sh      # 升级源码（macOS/Linux）；Windows 用 scripts\update.bat
```

---

## 目录结构

```
creative-cafe/
├── src/
│   ├── main/                          Electron 主进程
│   │   ├── ipc/handlers/              IPC 通道处理器
│   │   └── services/
│   │       ├── agent/                 智能体（Skill / Tool / 记忆适配）
│   │       ├── character/             角色卡服务
│   │       ├── lanApiServer/          局域网 API（端口 8787）
│   │       ├── manga/                 漫画解析
│   │       ├── memory/                叙事记忆（SQLite）与聊天记录管理
│   │       ├── vector/                向量检索（sqlite-vec）
│   │       ├── webSearchProviders/    网络搜索提供商
│   │       └── writing/               写作模式 2.0
│   ├── renderer/                      渲染进程（前端）
│   │   ├── components/                UI 模块（按业务域分目录）
│   │   │   ├── Dashboard/             仪表盘
│   │   │   ├── Chat/                  创作中心
│   │   │   ├── Character/             角色卡 + 角色对话
│   │   │   ├── Creative/              创作 / 写作模式 2.0
│   │   │   ├── WorldBook/             世界书
│   │   │   ├── MemoryChat/            记忆管理
│   │   │   ├── KnowledgeBase/         知识库
│   │   │   ├── AgentCenter/           智能体中心
│   │   │   ├── PromptManagement/      提示词管理
│   │   │   ├── Avatar/                用户人设
│   │   │   ├── Settings/              系统设置
│   │   │   ├── Layout/                侧边栏 / 顶栏
│   │   │   └── Common/                公共组件（ChatEngine / AIService）
│   │   ├── stores/                    Zustand 状态管理
│   │   ├── styles/                    全局样式与设计 token（ui-variables.css 为单一真源）
│   │   └── types/                     TypeScript 类型
│   └── shared/                        主 / 渲染进程共享代码
├── android-client/                    安卓客户端（React Native）
├── docs/                              技术文档
├── appData/                           运行时数据（不入库，自动创建）
├── start.bat / start.sh               一键启动脚本（升级脚本在 scripts/update.bat|update.sh）
└── package.json                       版本号唯一真源（含 build / eslintConfig / prettier 配置）
```

> 目录分区规范详见 [docs/directory-structure.md](./docs/directory-structure.md)。

---

## 角色卡格式规范

Creative Café 导出的角色卡严格遵循 **SillyTavern V3 标准**：

### PNG 结构
- **图片载体**：标准 PNG（可自定义封面图）
- **`chara` chunk**（V2 兼容）：tEXt chunk，`keyword=chara`，data = base64(JSON)
- **`ccv3` chunk**（V3 标准）：tEXt chunk，`keyword=ccv3`，data = base64(V3 JSON)

### V3 数据结构
```json
{
  "spec": "chara_card_v3",
  "spec_version": "3.0",
  "data": {
    "name": "角色名称",
    "description": "角色描述",
    "personality": "性格特点",
    "scenario": "场景设定",
    "first_mes": "第一条消息",
    "mes_example": "对话示例",
    "creator_notes": "创作者备注",
    "system_prompt": "系统提示",
    "post_history_instructions": "对话后指令",
    "tags": ["标签1", "标签2"],
    "creator": "创作者",
    "character_version": "版本",
    "extensions": {}
  }
}
```

---

## 版本管理

- **唯一真源**：`package.json` 的 `version`。Electron `app.getVersion()`、打包产物名 `${version}`、局域网 API 与界面侧边栏的版本显示**全部由此读取**，不存在第二处定义。
- **发布记录**：每次发版在 [CHANGELOG.md](./CHANGELOG.md) 顶部新增 `## [vX.Y.Z] - YYYY-MM-DD - 标题` 条目。
- 版本号纪律与「应用版本 / 数据结构版本 / 业务模板版本」的区分规则见 [AGENTS.md](./AGENTS.md)。

---

## 技术文档

| 文档 | 用途 |
|------|------|
| [docs/CODE_WIKI.md](./docs/CODE_WIKI.md) | 架构真源：整体架构、模块职责、IPC、服务、状态管理 |
| [CHANGELOG.md](./CHANGELOG.md) | 版本发布日志与变更记录 |
| [docs/directory-structure.md](./docs/directory-structure.md) | 项目目录分区规范 |
| [docs/FIX_RECORDS.md](./docs/FIX_RECORDS.md) | 缺陷修复记录与根因分析 |
| [docs/user-manual.md](./docs/user-manual.md) | 用户手册（应用内「帮助」按钮同源） |
| [docs/writing-pipeline-api.md](./docs/writing-pipeline-api.md) | 写作模式 2.0 管线 API |
| [docs/android-client.md](./docs/android-client.md) | 安卓客户端开发与集成 |
| [docs/提示词工程.md](./docs/提示词工程.md) | 提示词工程实践笔记 |
| [docs/屎山代码清除整改清单.md](./docs/屎山代码清除整改清单.md) | 死代码审计与清除台账 |

---

## 开发规范

- **语言与风格**：TypeScript 严格模式，ESLint + Prettier
- **命名**：组件 PascalCase；变量 / 函数 camelCase
- **状态管理**：按业务域划分 Zustand store，禁止跨域直改
- **样式**：所有颜色 / 圆角 / 间距 / 动效 token 只在 `src/renderer/styles/ui-variables.css` 定义，组件 CSS 禁止裸 hex
- **日志**：关键操作与错误统一经日志系统记录（分级：error / warn / info / debug）
- **错误处理**：异步操作必须处理失败并给出用户可见反馈
- **AI 参数**：调用 AI 引擎时所有参数（Temperature、MaxTokens、Model 等）必须从系统设置动态获取，**禁止设置默认值**

---

## 许可证

MIT
