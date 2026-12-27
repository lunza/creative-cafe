# 创想咖啡厅 Creative Café

> **AI 驱动的 SillyTavern 创意工坊** —— 角色卡、世界书、对话、群聊跑团、写作、记忆、知识库、智能体的一体化本地桌面工作台。

**当前版本：v2.12.2** ｜ Electron 桌面应用 + 局域网 API + 安卓客户端（APK 1.10.0）｜ 绿色版解压即用

---

## 这是什么

Creative Café 是一款面向 AI 角色扮演与创意写作场景的**本地桌面工具**。它把过去散落在多个脚本、多个软件里的工作——角色卡制作、世界书编写、对话试验、群聊跑团、长篇写作、资料检索——收敛到同一个界面，并且**全部数据都存在你自己的电脑上**。

- **一个角色卡库**：导入 / 编辑 / 导出标准 V2、V3 PNG 角色卡，AI 辅助补全各字段；
- **一个创作中心**：聊天模式（角色对话）、写作模式 2.0（长篇分章）、群聊模式（多角色 / 跑团）三合一；
- **一套记忆与状态**：叙事记忆（事件时间线 + 事实档案 + 分层摘要）与角色状态数值（分阶段、可回落、可卷回）；
- **一个手机端**：桌面端开 LAN API，安卓客户端连同一局域网即可对话，功能与 PC 对齐。

> **独立项目声明**：本项目为完全独立开发的创意内容管理工具，仅与 SillyTavern **共享相同的角色卡（V2/V3 PNG）与世界书（JSON）文件格式**，无其他关联。它不依赖、不修改、也不启动 SillyTavern。

---

## 功能地图

侧边栏导航：仪表盘 · 创作中心 · 世界书 · 用户人设 · 角色卡 · 记忆中心 · 风格中心 · 质检中心 · 知识库 · 智能体中心 · 提示词管理 · 测试（向量化诊断）· 设置。

### 🖥️ 仪表盘
- 角色卡 / 世界书 / 会话 / 知识库等资产总览与快捷入口；
- 最近对话、最近改动一览，点开即进入对应工作区。

### 🎭 角色卡
- **标准格式兼容**：完整支持 SillyTavern V2 / V3 PNG 角色卡（`chara` + `ccv3` tEXt chunk）；
- **可视化编辑**：名称、描述、性格、场景、首条消息、对话示例等 V3 全字段独立编辑；
- **AI 辅助创作**：按字段翻译、润色、生成；支持「AI 生成角色卡」与从漫画图片识别生成角色信息；
- **角色卡编辑智能助手**：内置对话式助手，用自然语言改卡（如「把性格改得更冷淡」）；
- **导入 / 导出**：批量导入 PNG / JPG / WebP；导出为符合 V3 规范的 PNG。

### 💬 创作中心 · 聊天模式（角色对话）
- **阅读体验可调**：字号、行距、段落间距、气泡样式、Markdown 渲染精细控制；
- **配色一键切换**：内置多套护眼配色预设（苔绿 / 米黄 / 雾蓝等），整个对话界面统一换色；
- **多会话**：同一角色卡可保存多段独立剧情，随时切换 / 新建 / 重命名 / 删除，聊天记录、角色状态、叙事记忆按会话隔离；
- **角色状态数值**：状态面板实时更新；每轮气泡下方展示「本轮数值 + 变更理由」，支持**逐项卷回**到任意历史消息（SQLite 版本库持久化）；
- **阶段瓶颈**：关系类（好感 / 信任 / 亲密）不会因日常寒暄快速涨满，跨阶段需要足够强的剧情冲击，瞬时状态（紧张 / 恐惧 / 疲惫等）无刺激时自然回落；
- **叙事记忆**：事件时间线 + 事实档案 + 分层摘要，触顶自动压缩旧事件，注入时带「当前剧情时间」锚点；
- **世界书关联（RAG）**：关键词触发 + 向量语义检索双通道注入；
- **去 AI 味**：内置 27 种 AI 写作模式识别 + 可自定义补充规则，降低对话机械感；
- **多媒体**：表情差分（自动识别 `<<<EXPRESSION>>>` 标签）、对话内图片生成与审核；
- **禁词过滤**：三级执行策略（重试并替换 / 拦截 / 仅记录）；
- **版本快照**：自动存档 + 手动快照，可整段回退对话到任意时间点；
- **推荐选项**：AI 在回复末尾给出后续行动建议，一键填入输入框。

### ✍️ 创作中心 · 写作模式 2.0
- **项目库**：项目实体为单一真相源，内存投影防抖落盘；
- **分片生成流水线**：`IDLE → PLANNING → STREAMING → INTEGRATING → DONE/ERROR` 状态机；
- **章节版本快照**：手动快照 + 自动存档，支持恢复；
- **写作模板与表格整理**：模板绑定 → AI 整理 → 预览 → 确认 / 回滚；
- **辅助能力**：大纲生成、跨章审查、逻辑检查、ID 一致性校验、整章改写（Humanizer 文本转写）。

### 🎲 创作中心 · 群聊模式 / 跑团
- **多角色同场**：从角色库组局，支持自由群聊与跑团（TRPG）两种模式切换；
- **三段式回合**：全员申报 → 法官裁决 → 发布，消息时间线完整呈现申报与发布两个阶段；
- **信息隔离**：按角色视图分发可见信息，避免私密消息串到其他角色提示词；
- **法官控制台**：状态机流转、非法裁决降级、预算与超时控制、检查点与热更新；
- **状态体系复用**：沿用角色卡自带状态配置与 20 阶段，AI 仅可追加不重复的扩展状态，并支持人工审核启用 / 修改。

### 📖 世界书
- **标准 JSON 格式**：完整兼容 SillyTavern 世界书条目结构；
- **条目管理**：创建 / 编辑 / 删除，多条目批量操作，标签多选筛选；
- **AI 智能生成**：辅助生成世界观、地理、势力、历史等设定；
- **关系图谱**：可视化条目间关联；内置条目审计；
- **世界书编写智能体**：由智能体中心驱动的自动化编写。

### 🧠 记忆中心
- **叙事记忆**：事件时间线 + 事实档案 + 分层摘要；支持预览、手动压缩、事实增删改、记忆回退；
- **聊天记录管理**：按角色卡查看聊天记录、编辑 JSON、向量化与删除；
- 清空对话会同步清理对应会话的叙事记忆，不留残留。

### 🎨 风格中心
- 从素材与历史对话中提炼**角色风格档案**（语气、用词、句长、口头禅）；
- 风格档案统一注入对话 system prompt，风格中心是唯一管理入口。

### 🧪 质检中心
- 对话质量自动检查：角色一致性、OOC 风险、重复与模板化表达提示；
- 检查结果可回看，用于迭代角色卡与提示词。

### 📚 知识库与向量检索
- **多格式导入**：PDF、DOCX、TXT 等；
- **本地向量化**：`sqlite-vec` + `better-sqlite3`，分块大小按模型输入预算自适应；
- **语义检索**：对话与世界书场景直接复用检索结果；向量化管线诊断工具收在「测试」页。

### 🤖 智能体中心 / 提示词管理 / 用户人设
- **智能体中心**：可注册的 Skill 体系、工具注册表、网络搜索工具组、多轮迭代与流式回复；
- **提示词管理**：对话 / 写作等场景模板集中管理，带版本历史与回滚；
- **用户人设**：多套 Persona（{user} 设定）统一管理，对话中随时切换。

### 🖼️ 图像生成
- **四类引擎**：SDXL、Anima（标签范式）与 Qwen-Image 2.1、MiniMax-H3（自然语言范式），参数按引擎自动映射；
- **对话内生成**：生成结果需审核后才写入对话；Qwen-Image 2.1 / MiniMax-H3 支持参考图（最多 3 张，仅取角色定妆类素材）；
- **SDXL 角色一致性**：固定 Seed + 特征 tag + IP-Adapter / ControlNet（缺失时自动降级并提示）；
- **素材库**：角色定妆图、表情差分、三视图等按角色归档，缩略图 256px LRU 缓存。

### 🌐 局域网 API + 安卓客户端
- **LAN API 服务**（默认端口 `8787`）：把桌面端的对话能力暴露到局域网；
- **安卓客户端（1.10.0）**：纯客户端形态，与 PC 对话模式对齐 —— 多会话切换、角色状态数值气泡、折叠思考块、图片生成、角色自驱、亮 / 暗主题；
- 移动端只本地保存服务器地址与主题，业务数据全部以 PC 端为唯一数据源。

### 🎛️ 系统设置
- **多 AI 引擎**：配置多个 API 引擎并切换，支持备用引擎（fallback）与连通性/模型元数据探测；
- **主题**：亮色 / 暗色 / 跟随系统；侧边栏版本号实时取自 `package.json`；
- **路径管理**：各模块存储路径一键打开对应文件夹。

---

## 技术栈

| 层级 | 技术选型 |
|------|----------|
| 桌面框架 | Electron 33（Chromium 130） |
| 前端 | React 18 · TypeScript · Ant Design 6 · Zustand 5 |
| 构建 | Vite 5（dev server 端口 `5174`）· electron-builder |
| 编辑器 | Milkdown 7（Crepe） |
| 存储 | better-sqlite3（会话 / 状态版本 / 叙事记忆）· electron-store（设置） |
| 向量检索 | sqlite-vec · better-sqlite3 · @xenova/transformers |
| AI 集成 | AI SDK V6 · OpenAI SDK（OpenAI 兼容接口） |
| 角色卡读写 | @lenml/char-card-reader · png-chunks-extract · png-chunk-text |
| 安卓客户端 | React Native |
| 类型 / 构建检查 | TypeScript 严格模式 · `tsc --noEmit` · ESLint · Prettier |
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
npm run electron:build   # 输出 .runtime/release/CreativeCafe-portable-<version>.exe
```

- 便携版通过 `PORTABLE_EXECUTABLE_DIR` 识别自身，数据写在 **exe 同目录** 的 `appData/`（内含 `data/`、`database/`、`models/`、`logs/`），不再写 `%APPDATA%`。
- 打包时通过 `extraResources` 一并带入 `docs/` 与 `.venv`，模型下载仍优先使用内置 `.venv`。

### 手动启动（开发）

```bash
.runtime\node\npm.cmd install   # 安装依赖（或直接用系统 npm）
.runtime\node\npm.cmd run dev   # 启动开发环境（Vite + Electron）

npm run build            # 构建生产包
npm run electron:build   # 打包安装程序（NSIS + portable）
npm run typecheck        # 类型检查（tsc --noEmit）

./scripts/update.sh      # 升级源码（macOS/Linux）；Windows 用 scripts\update.bat
```

### 安卓客户端

源码在 `android-client/`（React Native）。安装包位于 `android-client/apk/creative-cafe-release.apk`，首次使用在应用内填写桌面端局域网地址（如 `http://192.168.1.10:8787`）并保存即可。详见 [docs/android-client.md](./docs/android-client.md)。

---

## 目录结构

```
creative-cafe/
├── src/
│   ├── main/                          Electron 主进程
│   │   ├── ipc/handlers/              IPC 通道处理器
│   │   └── services/
│   │       ├── ai/                    AI 引擎配置、HTTP 客户端、流式解析、模型元数据探测
│   │       ├── agent/                 智能体（Skill / Tool / 记忆适配）
│   │       ├── character/             角色卡、角色风格学习、对话质检
│   │       ├── groupChat/             群聊 / 跑团（组局、大纲、存储）
│   │       ├── humanStyle/            去 AI 味风格分析（样本、档案、解析）
│   │       ├── lanApiServer/          局域网 API（端口 8787）
│   │       ├── manga/                 漫画解析
│   │       ├── memory/                叙事记忆（SQLite）与聊天记录管理
│   │       ├── vector/                向量检索（sqlite-vec）
│   │       ├── webSearchProviders/    网络搜索提供商
│   │       └── writing/               写作模式 2.0（大纲 / 分片 / 审查 / 模板 / 改写）
│   ├── renderer/                      渲染进程（前端）
│   │   ├── components/
│   │   │   ├── Dashboard/             仪表盘
│   │   │   ├── Chat/                  创作中心外壳（聊天 / 写作 / 群聊三模式）
│   │   │   ├── Creative/              创作中心内核
│   │   │   │   ├── ChatModeCore/      对话内核（状态机 / 信息隔离 / 回合执行）
│   │   │   │   ├── GroupChatMode/     群聊 / 跑团工作区
│   │   │   │   └── WritingModeV2/     写作模式 2.0
│   │   │   ├── Character/             角色卡 + 角色对话（含多会话、状态面板）
│   │   │   ├── WorldBook/             世界书
│   │   │   ├── MemoryChat/            记忆中心
│   │   │   ├── StyleCenter/           风格中心
│   │   │   ├── QualityCenter/         质检中心
│   │   │   ├── KnowledgeBase/         知识库
│   │   │   ├── Vector/                向量化诊断
│   │   │   ├── AgentCenter/           智能体中心
│   │   │   ├── PromptManagement/      提示词管理
│   │   │   ├── Avatar/                用户人设
│   │   │   ├── Settings/              系统设置
│   │   │   ├── Layout/                侧边栏 / 顶栏
│   │   │   ├── Help/                  帮助（与用户手册同源）
│   │   │   └── Common/                公共组件（ChatEngine / AIService / 主题）
│   │   ├── stores/                    Zustand 状态管理（按业务域）
│   │   ├── styles/                    全局样式与设计 token（ui-variables.css 为单一真源）
│   │   └── types/                     TypeScript 类型
│   └── shared/                        主 / 渲染进程共享代码（状态、提示词、协议、工具）
├── android-client/                    安卓客户端（React Native）
├── docs/                              技术与用户文档
├── scripts/                           启动 / 升级 / 构建辅助脚本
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
- **安卓客户端版本**独立维护：`android-client/android/app/build.gradle` 的 `versionName` / `versionCode`。
- **发布记录**：每次发版在 [CHANGELOG.md](./CHANGELOG.md) 顶部新增 `## [vX.Y.Z] - YYYY-MM-DD - 标题` 条目。
- 版本号纪律与「应用版本 / 数据结构版本 / 业务模板版本」的区分规则见 [AGENTS.md](./AGENTS.md)。

> 最近几条版本要点：v2.12.x 多会话聊天记录迁移修复、对话气泡展示本轮数值变更及理由、安卓端多会话对齐；v2.11.0 安卓端多会话；v2.10.0 桌面端多会话；v2.9.0 角色状态数值体系重构（阶段瓶颈 / 回落规则 / 死代码清除）。完整记录见 CHANGELOG。

---

## 文档索引

| 文档 | 用途 |
|------|------|
| [docs/技术文档.md](./docs/技术文档.md) | **架构与技术真源**：总体架构、模块职责、数据存储、IPC/LAN、构建交付（随版本维护） |
| [CHANGELOG.md](./CHANGELOG.md) | 版本发布日志与变更记录 |
| [docs/directory-structure.md](./docs/directory-structure.md) | 项目目录分区规范 |
| [docs/FIX_RECORDS.md](./docs/FIX_RECORDS.md) | 缺陷修复记录与根因分析 |
| [docs/user-manual.md](./docs/user-manual.md) | 用户手册（应用内「帮助」按钮同源） |
| [docs/writing-pipeline-api.md](./docs/writing-pipeline-api.md) | 写作模式 2.0 管线 API |
| [docs/android-client.md](./docs/android-client.md) | 安卓客户端开发与集成 |
| [docs/提示词工程.md](./docs/提示词工程.md) | 提示词工程实践笔记 |
| [docs/SDXL角色一致性方案.md](./docs/SDXL角色一致性方案.md) | SDXL 角色一致性调研与参数方案 |
| [docs/novel-rp-dataset-sop.md](./docs/novel-rp-dataset-sop.md) | 小说 / RP 训练数据制备 SOP（含精简版） |

---

## 开发规范

- **语言与风格**：TypeScript 严格模式，ESLint + Prettier
- **命名**：组件 PascalCase；变量 / 函数 camelCase
- **状态管理**：按业务域划分 Zustand store，禁止跨域直改
- **样式**：所有颜色 / 圆角 / 间距 / 动效 token 只在 `src/renderer/styles/ui-variables.css` 定义，组件 CSS 禁止裸 hex
- **日志**：关键操作与错误统一经日志系统记录（分级：error / warn / info / debug）
- **错误处理**：异步操作必须处理失败并给出用户可见反馈
- **AI 参数**：调用 AI 引擎时所有参数（Temperature、MaxTokens、Model 等）必须从系统设置动态获取，**禁止设置默认值**
- **验证**：以 `tsc --noEmit`、构建检查与受控接口调用为准；仓库不保留测试文件与调试文件

---

## 许可证

MIT
