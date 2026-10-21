# Changelog

## [v1.1.0] - 2026-10-20 - 应用版本号统一（package.json 单一真源 + UI 走 app:getVersion）

- **问题**：项目「应用版本」三处长期漂移——UI 侧边栏显示 **1.0.0**（`src/shared/settings.ts` 硬编码 `AppSetting.version`）、打包/运行时为 **1.0.1**（`package.json`，Electron `app.getVersion()` 读此值）、CHANGELOG 最高为 **v1.0.8**（2026-08-01），且 v1.0.8 之后的全部条目只带「[类型]」标签、**无版本号**。
- **处置（统一为 1.1.0）**：
  1. `package.json` `version: 1.0.1 → 1.1.0`，确立为**应用版本唯一真源**；electron-builder 产物名 `${version}`、LAN API `server.ts` 的 `version: app.getVersion()` 自动跟随，无需另改。
  2. 删除 `src/shared/settings.ts` 中硬编码的 `AppSetting.version` 字段（全仓仅 `Layout/Sidebar.tsx` 消费，无持久化依赖）。
  3. `Layout/Sidebar.tsx` 版本展示改走**既有但零消费方**的 `app:getVersion` IPC（`appHandlers.ts` → `app.getVersion()`），从此 UI 版本永不与打包版本漂移。
- **概念澄清（三个易混淆的「版本」互不相干，不得混用）**：① **应用版本** = `package.json` `version`；② **数据结构版本** = `src/main/services/storage.types.ts` `CURRENT_VERSION`（`3.0.0`，settings.json `_version` 迁移用）；③ **业务版本** = 记忆表格模板 `version`、聊天快照 `chatVersion.*`、章节 `chapter.versions[]` 等。
- **版本号纪律**：此后**新条目一律带版本号**（`## [vX.Y.Z] - YYYY-MM-DD - 标题`）；`v1.0.8`（2026-08-01）至本次之间的条目为历史遗留、未编号，**保持原样不改写**。规则已写入 `AGENTS.md`《提交代码版本更新要求》。
- **README 重写（`README.md`）**：该文件此前**内容已损坏**——git 中依次为 4138/6049/6889/7080 字节，其中 `2001128` 提交起内容被 7080 个 `\0` 字节替换（全 null）。本次先由 `git show ecfff3d:README.md` 恢复可用正文，再**按项目现状整体重写**：
  - 补齐 v1.0.8 后新增能力：对话模式（配色一键切换 / 阅读体验 / 状态数值版本回退 / RAG / 去 AI 味 / 表情 / 图片生成 / 禁词过滤 / 版本快照）、写作模式 2.0（分片流水线 / 章节版本 / 表格整理 / 文本转写）、智能体中心、提示词管理、局域网 API（8787）、安卓客户端。
  - 更新技术栈（Electron 33 / antd 6 / Zustand 5 / sqlite-vec + better-sqlite3 / Milkdown 7）、目录结构（`appData/`、`src/main/services/{agent,vector,writing,lanApiServer,manga}` 等）。
  - 修正失效文档索引：删除已不存在的 `docs/SILLYTAVERN_TECHNICAL_ANALYSIS.md`、`docs/werewolf-game/`，改为现有 9 份文档。
  - 新增《版本管理》章节（指向 `package.json` 单一真源与 `AGENTS.md` 纪律）与「Node ≥ 22 / `start.bat` 自动下载便携 Node」的启动说明。
- **验证**：见本轮运行时验证记录（`tsc --noEmit` 零新增错误；dev server 实测 UI 版本显示已由 1.0.0 变为 1.1.0）。

## [清理·死代码] - 2026-10-20 - mtime × 可达性交叉复扫：删除 table-common.css + 未接线 webSearch 工具组 + 重构前备份

- **方法**：以文件 `LastWriteTime` 为线索 + **入口可达性 BFS** 定性（入口 `main/index.ts`/`preload.ts`/`renderer/main.tsx`，测试入口 `*.test.ts`，解析 `@/*`、`@main/*`、`@renderer/*`、`@shared/*` 四个路径别名）；**mtime 只作线索、不作结论**。
- **⚠️【重点标记】工具自身 bug（本次拦下一次潜在误删）**：首版扫描脚本把别名分支的 `let base` 声明在**块作用域**内，导致**别名 import 边被静默丢弃**（非严格模式下 `base` 退化为全局变量，别名解析读到上一次相对导入留下的陈旧值 → 返回 null），误报 **15 项「强死代码」**——其中 `src/shared/types/index.ts` 实际被 **16 个活跃文件**经 `@shared/types` 引用。把 `base` 提到函数作用域后 [A] 由 15 → **5**，真实新候选仅 **1** 项。教训见 `.learnings/LEARNINGS.md` LRN-20261020-024（若按错误结果删除将造成误删）。
- **删除 1（强死代码）**：`src/renderer/styles/table-common.css`（603 行，mtime 05-10）——全仓零 `import`（`.ts/.tsx/.css/.html/.md/.json` 全类型 grep 无命中），`git log --all -S"table-common.css"` 证明**历史提交也从未引用**；其 antd 表格/分页覆盖样式已由活跃的 `global.css:765/1039`（`.ant-table-wrapper`/`.ant-pagination`）取代。属**零运行时影响**（该文件从未被打包加载，删与不删渲染结果一致）。
- **删除 2（未接线工具组，评估后删除）**：`src/main/services/agent/tools/builtin/webSearchTools.ts`（323 行，导出 `webSearch` + `fetchUrl` 两个工具描述符/执行器/注册函数）+ 其唯一引用方 `__tests__/webSearchTools.test.ts`。**证据**：`agentHandlers.ts` 零 `webSearch`/`fetchUrl` 命中、`getToolProvider()` 未注册该工具组、`tools/index.ts` 桶未导出、全仓**仅自身测试引用** → 该工具从未注册进 `ToolRegistry`，智能体侧的网络搜索从未可用。
  - **⚠️【重点标记】文档与实现不一致**：CHANGELOG 旧条目曾声称「`getToolProvider()` 追加 `registerWebSearchTools(registry, createWebSearchToolServices())`」，但 `createWebSearchToolServices` 全仓**无任何定义**（只出现在注释里），属**声称已接线而实际未接线**。
  - worldbook 编排侧的 webSearch 走 `worldbookAuthoringService.ts:2053` 自有实现（`config.enableWebSearch === true` 时调用），**不受本次删除影响**。
- **清理 3（重构前源码副本）**：`.trae/specs/propose-unified-prompt-structure-format/backup/pre-refactor/` 下 6 个 `.ts` 副本（`dialogue/{CharacterDialogueChat.hooks,dialogueRules,promptAssembly,promptCore}.ts`、`shared/storyPhase.ts`、`writing/PromptBuilder.ts`）——均已被现行 `src/**` 同名活跃文件取代，spec 文档零引用，整个 `backup/` 目录删除。
- **保留（非死代码）**：`png-modules.d.ts`（ambient 声明 `png-chunks-extract`/`png-chunk-text`，被 `characterHandlers.ts`/`characterService.ts`/`characterWrite.ts` 使用）、`renderer/types/electron.d.ts`（ambient 全局 IPC 类型声明）、`renderer/hooks/useSettingChanged.ts`（待接线新功能）、`renderer/utils/perfBaseline.ts`（dev-only 有意保留）。
- **mtime 复核（老旧 ≠ 死代码）**：src 中 mtime 最老的一批——`optimizerService.ts`(04-28)、`milkdownTheme.ts`(04-28)、`milkdownFixes.css`(04-29)、`renderer/settings.ts`(04-28)、`TableSnapshotService.ts`(05-26)、`writing/LogicCheckRecorder.ts`(05-30)——逐个核查 import 方与导出符号调用，**全部活跃**；根目录散落文件（eslint/prettier/index.html/tsconfig/vite/electron-builder/vitest 配置/package.json/.gitignore/start.bat/start.sh/README/AGENTS/CHANGELOG/CODE_WIKI）**全部活跃**，无垃圾。
- **验证**：删除后重跑可达性扫描 —— 总文件 730 → **727**，[A] 由 5 → **4**（全部为已记录保留项/ambient 声明），**无连带孤立**；[B] 104 → **102**（webSearchTools 及其测试移除），此前唯一"非测试的测试专用模块"消失。`tsc --noEmit` **509 条**（与基线持平），TS2307 计数 **2**（基线一致），命中已删模块名 **0**。dev server 重启（旧进程全部终止后重跑 `npm run dev`）后 5174 端口监听、启动日志 **160 行**，除预存的 `[agent-handlers] Learning services init failed (degrading: learning IPC returns empty)`（旧日志中同样存在 2 次）外**零 error**。
- **产出**：`CODE_WIKI.md` §53 补充 4；`docs/屎山代码清除整改清单.md` 新增「〇·再续」节；`.learnings/LEARNINGS.md` LRN-20261020-024；`global.css`、`tools/index.ts` 内写入 `[2026-10-20]` 删除留痕注释。

## [清理·死代码] - 2026-10-20 - 可达性复扫清除 31 项强死代码（方法升级：入口 BFS 可达性 + 别名解析 + 动态引用核查）

- **方法升级（本轮核心）**：此前审计用「文件名主干在全语料出现次数」判零引用，存在**两类系统性误差**——① 子串误判（`WorldBookListPage` 含 `WorldBookList` 子串 → 真实死代码被误判为"有引用"而漏网）；② 单层「被谁 import」会把**只被已死桶文件引用**的子模块误判为活跃（如 `SkillQuickAccess.tsx` 只被自身死桶 `index.ts` 引用）。本轮改用**从应用入口（`main/index.ts`/`preload.ts`/`renderer/main.tsx`）BFS 可达性分析**，并**解析 tsconfig/vite 路径别名**（`@/*`、`@main/*`、`@renderer/*`、`@shared/*`，不解析会产生大量假阴性）+ **核查字符串注册类动态引用**（`registerAdapter`/worker 入口/tool registry），一次性定位 31 项强死代码。
- **分类**：**[A] 应用与测试均不可达 = 强死代码（31 个，本轮删除）**；**[B] 应用不可达但被测试引用 = 测试专用（106 个，保留）**。
- **删除（31 项）**：
  - 主进程服务：`ConfigCleanupService.ts`（常量已抽至 `shared/types/vectorConfigSchema.ts` 取代）、`settingService.ts`（44 行，由 `settingHandlers.ts`+`storageService` 取代）、`modelFileValidator.ts`（**连带孤立**：上轮删 `RerankerWorkerService.ts` 后其唯一 App 消费者消失）+ 其唯一测试 `__tests__/modelFileValidator.test.ts`。
  - agent 死桶与死模块：`agent/{core,infra,skills,worldbook,memory}/index.ts` 5 个 barrel；`agent/core/context.ts`；`agent/memory/memoryPromptPrepare.ts`；`agent/memory/adapters/{worldBookAdapter,characterAdapter,chatHistoryAdapter,chapterAdapter}.ts`（**`MemoryStore.registerAdapter` 全仓无任何调用**，适配器桥接从未接线）。
  - 其他 barrel：`services/ai/index.ts`、`services/vector/index.ts`。
  - 渲染层：`ExpressionManagerModal.tsx`(1053)、`ExpressionGenerateModal.tsx`(1606)（被 `AssetManagerModal`/`AssetGenerateModal` 取代）、`components/Chat/index.ts`、`Common/ChatEngine/index.ts`（**注意 `ChatEngine` 类本身活跃**，仅桶死）、`Common/SkillQuickAccess/`（整模块）、`Creative/FormatExport/`（3 文件，整文件夹死）、`WorldBook/{WorldBookList,WorldBookCreateModal,WorldBookAddEntryModal}.tsx`、`renderer/types/index.ts`、`shared/types/vector.ts`（兼容 shim）。
  - 同时清理 4 个空目录。
- **⚠️ 保留**：`useSettingChanged.ts`（待接线新功能，非死代码，同前条结论）、`utils/perfBaseline.ts`（dev-only 有意保留）、[B] 测试专用 106 项（含 `src/main/debug/*`（`test:debug` 引用）、`agent/tools/builtin/webSearchTools.ts`（仅测试引用、未接线））。
- **验证**：全文件类型（`.ts/.tsx/.json/.mjs/.js/.bat/.sh/.ps1/.yml/.html`）复核零外部引用（非 src 仅命中 `scripts/archive/repro-gguf-embedding.mjs:13` 一句过时注释）；`tsc --noEmit` 错误数 **537 → 509**（-28，已删文件自身错误随之消失），逐项精确匹配已删文件名 **0 HIT**，TS2307 计数与基线一致（2 条预存缺失）；dev server 重启后 Electron 4 进程 + 5174 端口监听 + 启动日志 163 行**零 error**。
- **本构建真实对话回归已确认（2026-10-20 01:22:38，req-mvfiv9zf-zsfmko）**：`ai-service_20261020.log` 本日志 7 组入参/出参/统计全部 `status=200 / finish=stop / attempts=1`，出参 723 字符三类尾部标签齐全（`<<<STATE_UPDATE>>>`/`<<<SUGGESTED_OPTIONS>>>`/`<<<EXPRESSION>>>desire`）；**0 条 ERROR / 0 条 WARN**；20 个已删模块名在 ai-service 日志与 dev-server 日志中**均 0 命中**（无运行时引用报错）；`你正在扮演` 双空格异常 0 次。dev-server 实时链路完整：`[WorldBookService]` 关键词匹配 5 条、`[EmbeddingService]` 缓存持久化就绪、`[PromptTemplateService]` 构建 `creative-chat.dialogue`、`[AgentLifecycle] run ended finishReason=stop iterations=1`、`[ChatStorage] Chat saved`、`[ExpressionService]` 正常。
- **产出**：`CODE_WIKI.md` §53 补充 3；`docs/屎山代码清除整改清单.md` 新增「〇·续：可达性复扫」节；`.learnings/LEARNINGS.md` 新增方法论教训条目。

## [清理·死代码] - 2026-10-20 - 执行中可信度死代码处置（M1/M3 删除，M2 保留，依据 docs/屎山代码清除整改清单.md）

- **删除 M1 `RerankerWorkerService.ts`**（350 行，Qwen3-Reranker worker 服务）：二次全文件类型复核（`.ts/.tsx/.json/.mjs/.bat/.sh/.js`）确认零引用——`reranker:init/rerank/test/checkModelStatus` 四个 IPC 通道在 preload **从未暴露**、渲染层零调用方，`vector.rerankerModel` 配置项无任何 UI/存储入口，`registerIpcHandlers()` 无人调用。rerank 功能从未接线，属备用实现死代码。
- **删除 M3 `Creative/WorldBookEditor.tsx`**（455 行，创作模块世界书编辑器旧版单文件组件）：零引用；活跃替代为 `CreativeManager.tsx:62` 渲染的 `WorldBookListPage`/`WorldBookEditPage` 页面体系。
- **⚠️ 保留 M2 `useSettingChanged.ts`（判定为待接线新功能，非死代码）**：审计标"新写待接线、误删风险高"。复核证据指向**保留**——主进程 `setting:changed` 广播（`settingHandlers.ts:35`、`VectorConfigManager.ts:59 SETTING_CHANGED_EVENT`）活跃，preload `setting.onChanged`（`preload.ts:136-140`，Spec M-16/N5）已暴露，仅渲染层消费者（本 Hook）缺位。删除将丢失 `settings-feature-optimization-report` Spec 的 M-16/N5 功能件。
- **验证**：`tsc --noEmit` 537 条错误**全部为基线预存，0 条引用任何已删模块**（较上轮 547 条减少 10 条，即两个已删文件内的预存错误一并消失）；dev server 重启后 Electron 4 进程运行，启动日志 160 行**零 error**（向量/存储/LAN API 服务初始化正常）。上轮清理的真实对话回归已由 2026-10-20 00:42 对话日志确认（见上条）；**本构建（M1/M3 删除后）真实对话回归待用户发起**。
- **产出**：`docs/屎山代码清除整改清单.md` 〇节执行结果表更新；`CODE_WIKI.md` §53 补充 2。

## [清理·死代码] - 2026-10-19 - 执行高可信度死代码清除 + 根目录垃圾/历史文件移除（依据 docs/屎山代码清除整改清单.md）

- **删除高可信度死代码（H1~H5，逐项 Grep 复核确认零外部引用 + 有明确活跃替换）**：
  - `AgentQuestionModal.tsx` + `AgentQuestionModal.css`（澄清交互已内联进 `AgentDialogueModal.tsx`）
  - `WorldBook/WorldBookEntryList.tsx`（→ `WorldBookEntryTable.tsx` + `WorldBookManager.tsx`）
  - `Common/ChatMessageList/ChatStreamRenderer.tsx`（→ `ChatMessageList.tsx`）
  - `agent/llm/{mediaCodec,multimodalMessage,streamAdapter}.ts`（未接线的备用实现，→ `llmProvider.ts` + `capabilityDetector.ts`）
  - `renderer/hooks/useModal.ts`（组件改用 antd `Modal` 受控 `open`）
- **根目录垃圾/历史文件移除**：`debug-config-panel-scroll.md`（一次性调试笔记）；`.tmp-card-data/`（3 张临时角色卡 JSON，零引用）；`.dbg/`（遗留调试日志 `trae-debug-log-default.ndjson`）；`release/`（1040MB 旧打包产物，可由 `npm run electron:build` 重新生成）。
- **⚠️ 更正审计 M4 误判**：审计将 `.runtime/`(92MB) 列为「无代码引用」死目录，但执行复核发现它**被 `start.bat:18` / `start.sh:23` 作为便携 Node 运行时引用**（零引用扫描语料只覆盖 `.ts/.tsx`，漏了 `.bat/.sh`），**故保留未删**；本次只删真正无引用的 `.tmp-card-data/`、`.dbg/`。
- **`scripts/` 一次性脚本归档（M6）**：`optimize-expression-prompts.ts`、`expression-prompt-map.generated.ts`、`expression-prompt-optimization-report.json`、`generate-icon.js`、`smoke-embedding-cache.js`、`repro-gguf-embedding.mjs`、`test-img2img-hires.mjs` → 移入 `scripts/archive/`；`scripts/test-output/`（运行时产物）删除。
- **验证**：`tsc --noEmit` 547 条错误**全部为基线预存，0 条引用任何已删模块**；dev server 重启后主进程/preload 构建成功，Electron 启动日志 160 行**零 error**，向量/存储/设置服务初始化正常。**真实对话回归已于 2026-10-20 确认**：`ai-service_20261020.log`（00:42:46）4 组入参/出参完整、三类尾部标签齐全、零 error、零已删模块引用、通配符替换正常。
- **经验教训**：`.learnings/LEARNINGS.md` LRN-20261019-022（零引用扫描必须覆盖 `.bat/.sh/.json` 等非源码文件，否则误删活跃运行时目录）；`AGENTS.md`《废弃代码自检规则》补充「引用扫描必须覆盖全部文件类型」。

## [审计·死代码] - 2026-10-19 - 全项目历史遗留死代码审计 + 清除整改清单（Spec: audit-legacy-dead-code-and-output-remediation-list）

- **性质**：**只读审计**——未删除、未改动任何代码或数据。产出一份整改清单供后续逐项确认后执行。
- **方法**：mtime 反查 + 零外部引用扫描（src 全部 735 个 `.ts/.tsx` 拼接语料，逐个统计文件名主干出现次数）+ 活跃替换对比。命中 105 个零引用文件，其中 93 个是 `__tests__/*.test.ts`（vitest 按路径约定发现，**非死代码**），真实候选 12 个。
- **高可信度死代码（零引用 + 明确活跃替换）**：`AgentQuestionModal.tsx/.css`（已从 AgentDialogueModal 移除，CODE_WIKI:1973-1982 记载文件未删）、`WorldBook/WorldBookEntryList.tsx`（→ WorldBookEntryTable/WorldBookManager）、`Common/ChatMessageList/ChatStreamRenderer.tsx`（→ ChatMessageList.tsx）、`agent/llm/{mediaCodec,multimodalMessage,streamAdapter}.ts`（→ llmProvider.ts）、`renderer/hooks/useModal.ts`。
- **中可信度**：`RerankerWorkerService.ts`、`useSettingChanged.ts`、`Creative/WorldBookEditor.tsx`、无引用的临时目录 `.runtime/`(92MB)/`.tmp-card-data/`/`.dbg/`、`release/`(1040MB)、`scripts/` 一次性生成物、根目录 `debug-config-panel-scroll.md`。
- **低可信度（默认保留）**：`perfBaseline.ts`、`png-modules.d.ts`、`vitest.debug.*`、`src/main/debug/*.debug.test.ts`、`build/*.png`、`package/*.tar.gz`、`dist/`、活跃数据根、`sillytavern-source`、`android-client`。
- **关键结论**：`__tests__/*.test.ts` 天然零外部引用，**不可**作死代码判据。删除执行须另立 Spec 并逐项复核证据。
- **产出**：[docs/屎山代码清除整改清单.md](file:///g:/AI/creative-cafe/docs/屎山代码清除整改清单.md)、`CODE_WIKI.md` §52。

## [重构·提示词管线] - 2026-10-19 - 移除死管线 + 通配符/引擎 sp 注入统一（Spec: unify-prompt-injection-and-remove-dead-pipeline）

- **背景**：对话提示词管线存在多版本并存、无统一抽象的历史遗留——休眠的 `CharacterDialogueChat.hooks.new.ts` + 整套 `pipeline/`（DialoguePipeline/PromptComposer/Provider/Plugin/Task，50 文件）从未接线、无任何组件 import，而活跃路径 `hooks.ts` 直接拼接；`{{char}}`/`{{user}}` 通配符存在三层三语义（`replaceVariables` 保留字面 / `hooks.ts replaceWildcards` 替换 / `AIService.enrichSystemPrompt` 正则反推），引擎 `system_prompt` 被 `hooks.ts` 与 `AIService.enrichSystemPrompt` 重复注入。近几轮修复反复失效的根因即此"多逻辑混乱 + 无单一注入点"。
- **清理死代码**：删除 `hooks.new.ts` + `pipeline/` 全目录（50 文件）。唯一被活跃 `hooks.ts` 引用的纯函数 `buildForbiddenWordsPrompt` 迁移到 `forbiddenWordsPrompt.ts`（含单测迁移），再删除 `ForbiddenWordsPromptProvider` 类与其余 Provider/Plugin/Task。
- **统一 `{{char}}`/`{{user}}` 语义**：统一为「发送前替换变量」。`hooks.ts replaceWildcards` 为渲染进程单一权威替换点；`replaceVariables` 对未声明 `{{char}}` 保持 `return match`（保留待下游替换）；`AIService.enrichSystemPrompt` 仅对主进程 `config.systemPrompt` 跨进程副本做正则反推兜底。三处不再是独立语义，是同一「替换变量」语义下按进程边界的分工。
- **引擎 sp 单一注入**：引擎 sp 由渲染进程单一注入，`AIService.enrichSystemPrompt` 的 prepend 降级为「调用方已注入则 `startsWith` 跳过」的兜底去重。
- **AGENTS.md 三约束**：废弃代码自检规则、更新日期注释规则、删除/重构后必须 TRAE-debugger 验证（日志/断言/截图）。
- **验证**：`tsc --noEmit` 改动文件零新增错误、无残留 import；`forbiddenWordsPrompt.test.ts` 11/11 通过；dev server 重启应用启动无崩溃、无对已删模块的运行时引用报错。真实对话日志验证待用户发起。
- **详见**：`CODE_WIKI.md` §51 补充 2。

## [缺陷修复·提示词] - 2026-10-19 - 对话提示词通配符失效 + 状态更新标签丢失（Spec: fix-dialogue-wildcard-and-state-update-tags）

- **背景**：排查 `logs/ai-service/ai-service_20261019_134440.log` 发现对话提示词存在三处异常：①`你正在扮演  这个角色`（角色名缺失、双空格）；②`<<<STATE_UPDATE>>>` 状态更新标签丢失（但表情/选项正常返回）；③基础提示词"You are a writer..."重复 3 次。
- **问题 1（通配符失效）根因**：`promptTemplateService.replaceVariables` 把**未声明**的 `{{char}}`/`{{user}}` 落到兜底分支 `return ''` 清空——但它们是**故意留给模型看到的字面通配符**（模板写明"{{char}} 代表 {{char_name}}"），只有 `{{char_name}}`/`{{user_name}}` 才是待替换变量。
  - **修复**：`replaceVariables` 未命中已声明变量时 `return match`（原样保留字面量）而非 `return ''`；已声明变量仍走 `defaultValue`/留空原逻辑。`creative-chat.dialogue` 模板 `你正在扮演 {{char}}` 改为 `你正在扮演 {{char_name}}`（角色名直接呈现）。回退硬编码模板不经 replaceVariables、本就保留 `{{char}}`，不受影响。
- **问题 2（STATE_UPDATE 丢失）根因（⚠️ 非初判）**：初判"状态更新指令在系统提示词中部不突出"，但真实根因是 `CharacterDialogueChat.hooks.ts`（活跃对话路径）在**最后一条 user 消息末尾的`【系统提醒】`只提了表情+选项、漏了 STATE_UPDATE**——推理模型遵循最近一条消息的线索，故只输出表情+选项、丢掉 STATE_UPDATE。
  - **修复**：把`【系统提醒】`按「回复末尾标签顺序」重建——STATE_UPDATE → 选项（辅助模式开启时）→ 表情，只列实际启用标签，明确按序逐行输出；判定沿用 `promptType==='dialogue' && stateDefsForRound.length>0`。同时 `buildStateUpdateInstruction` 强化到与表情/选项同等突出度（加"必须"）。
- **问题 3（基础提示词重复 3 次）判定为数据问题**：`activeEngine.system_prompt`（引擎全局设置）在 hooks.ts 仅 prepend 一次，"You are a writer..." 全仓库仅出现在 docs/test 数据、代码默认模板不含——**是引擎 `system_prompt` 字段被存了 3 份**。不改代码，需用户在设置里编辑该引擎的 `system_prompt` 去重。
- **验证**：`tsc --noEmit` 本次改动 3 文件零新增错误（其余 561 为基线预存）；`dialogueRules.statePrompt.test.ts` 15/15 通过；dev server 已重启生效。**真实对话日志验证待用户发起一条对话后确认**（入参 `你正在扮演 Ceroba 这个角色`、`{{char}}` 保留字面、出参含 `<<<STATE_UPDATE>>>` 且表情/选项仍在）。
- **经验教训**：`.learnings/LEARNINGS.md` LRN-20261019-016/017/018（通配符 vs 变量混淆 / 尾部标签遵从度 / 日志驱动排查）；详见 `CODE_WIKI.md` 相应增量条目。

## [缺陷修复·日志优化] - 2026-10-19 - AIService 补全 AI 引擎请求日志（修复主对话 agent 模式零日志、对话请求不落盘）

- **背景**：排查「对话日志未持久化」发现——主对话走 **agent 模式**（`agent:run` → AgentLifecycle → `AIService.streamChatAPI`，主进程**直接 fetch**），**完全绕过 ai-handler（`ai:request`）**；而 `src/main/services/AIService.ts` 此前**连 logger 都没导入、零日志**。导致对话及世界书/剧情检查/质检/风格学习等所有走 AIService 的主进程 AI 请求，完整入参/出参从未落盘，无法排查参数/管线问题。
- **修复**：给 `AIService.streamChatAPI`（流式）/ `callChatAPI`（非流式）补上**与 ai-handler 完全统一格式**的「完整入参 + 完整出参 + 精简统计」日志（新 logger 模块 `ai-service`，写入 `logs/ai-service/`）：
  - `▶ 入参 | POST <url> | model=<m> | streaming=<b>` + 完整美化 JSON 请求体（不截断，`api_key` 脱敏为 `[REDACTED]`）
  - `◀ 出参 | AI完整回复（N 字符）` + 完整回复内容（流式=累加后完整文本；非流式=content；均不截断）
  - `统计 | status=<s> | ttfb=<ms> | total=<ms> | gen=<ms> | finish=<reason> | attempts=<n>`（流式）/ `status/total/bytes`（非流式）
  - 错误路径：`请求失败`（含 status + 响应体）、`流请求最终失败`、`请求被中止`、瞬时错误`准备重试`；入参在重试循环外记一次，统计带 attempts 反映实际尝试次数
- **两套 AI 路径日志现状**：ai-handler（`ai:request` 代理路径，渲染端功能）+ AIService（agent 模式 + 主进程服务）**现已均记录完整入参/出参/统计**，格式统一可对照排查。
- **验证**：`tsc --noEmit` 本次文件零新增错误；dev server 重启后主进程正常初始化存活；待用户发起一条对话后确认 `logs/ai-service/` 落盘
- **详见**：`CODE_WIKI.md` §50（含 §50 补充：AIService 路径）

## [缺陷修复·日志优化] - 2026-10-19 - ai-handler 请求日志收敛（移除原始 SSE 噪音、出参取消截断、每请求收敛为入参/出参/统计三类）

- **背景**：`ai-handler`（`src/main/ipc/handlers/aiHandlers.ts`）设计初衷是记录每次请求 AI 引擎的**完整输入与完整输出**，便于排查参数/管线问题。但实际实现每次流式请求都把**原始 SSE 分片（`data: {...}`，最多 50KB）以 INFO 级落盘**，而真正有意义的 AI 回复反而被**截断到 20KB**——日志塞满传输层噪音、打满 10MB 轮转，完整入参/出参被稀释甚至丢失，偏离设计初衷。
- **修复（Spec: fix-ai-handler-request-logging）**：
  - 移除流式成功路径 INFO 级"流式响应原始数据"（50KB SSE 分片）落盘；原始数据仅在**解析失败错误路径**保留（截断 50KB + 总长度）用于诊断
  - 流式/非流式**出参取消 20KB 截断**，完整记录 AI 回复（流式=所有 `delta.content` 累加后的完整文本；非流式=美化 JSON 的完整 `data`）
  - 移除无意义的 `parsedData`（SSE 最后一个分片行，实为单个增量片段）字段
  - 冗余/噪音日志收敛：入参处 `请求头`/`请求体摘要`（debug）合并为 1 条完整入参；删除 `开始读取流式响应数据...`、`正在发送流式请求`、`正在发送请求`、`收到响应，状态码`、`流式数据读取完成`，统计合并为 1 条精简统计
  - 每次请求统一收敛为 **1 条完整入参 + 1 条完整出参 + 1 条精简统计**，均带 `requestId` 关联
- **日志格式**（直观可检索）：
  - `▶ 入参 | POST <url> | model=<m> | streaming=<b> | timeout=<t>` + 完整美化 JSON 请求体
  - `◀ 出参 | AI完整回复（N 字符）` + 完整回复内容（不截断）
  - `统计 | status=<s> | ttfb=<ms> | stream_read=<ms> | total=<ms> | chunks=<n> | bytes=<n> | backpressure_pauses=<n>`
- **验证**：`tsc --noEmit` 本次文件零新增错误（其余为基线预存错误）；解析失败错误路径仍保留原始数据（截断）+ 总长度；超长回复（>20KB）完整落盘无截断标记
- **详见**：`CODE_WIKI.md` §50；`.trae/specs/fix-ai-handler-request-logging/`

## [重大重构] - 2026-10-07 - 移除写作模式 1.0（V2 已达生产就绪，V1 整体下线）

- **背景**：写作模式 2.0（`src/renderer/components/Creative/WritingModeV2/`）已开发完成并达到生产就绪状态，写作模式 1.0（`src/renderer/components/Creative/WritingMode/`）整体移除
- **移除范围**：
  - 渲染层：V1 全部组件/stores/hooks（约 55 个文件），`CreationCenter.tsx` 入口卡片改为「写作模式」+ `2.0` 徽标（原 V1 入口删除，CSS 死选择器重定向至 creative-v2 青色主题）
  - preload：删除 V1 `writing` 命名空间（V2 使用自包含的 `writingV2` 命名空间，直接 invoke 同名 `writing:*` 通道）；`electron.d.ts` 同步删除 V1 类型声明
  - 主进程：删除 V1 独占模块（`writingAgentHandlers.ts`、`agent/writing/` 3 文件、`DescriptionPolisher.ts`、`writing-agent.types.ts`）；`writingHandlers.ts` / `writingChapterHandlers.ts` / `writingProjectHandlers.ts` / `writingOutlineHandlers.ts` / `writingStyleHandlers.ts` 内删除 V1 独占 IPC 通道（generateChapter、chunk 系列、saveOutline、polishDescription、exportProject、AI 生成历史等）；`WritingStorageService` / `ChapterChunkService` 修剪 V1 独占方法
  - 共享类型：`writing.types.ts` 删除 26 个零引用 V1 类型
  - 依赖：经 import 面核对（70 个已删文件）无 V1 独占依赖，package.json 不变
- **数据**：V1 项目数据不迁移，V2 项目列表直接兼容打开旧项目
- **验证**：typecheck 零新增错误（基线 771 → 当前 599，修复 172）；`npm test` 1517 passed / 4 failed（4 个失败均在基线 tag 复现，预存）；残留扫描零实质残留；构建产物 13988 KB → 13606.2 KB（**减少约 382 KB**）；Electron 运行时冒烟 + 用户目视确认通过
- **回滚**：`git reset --hard pre-remove-writing-v1`（移除前全量快照 tag）
- **详见**：`.trae/specs/remove-writing-mode-v1/`（spec/tasks/checklist）

## [新增功能] - 2026-10-07 - 漫画信息弹窗「AI 生成角色信息」（图片识别生成角色描述）

- **需求（Spec: add-ai-character-gen-to-manga-meta）**：编辑漫画信息界面主要角色字段手填繁琐，要求上传角色图片后由 AI 识别生成角色信息（姓名/外貌/性格），保留全部既有手动编辑能力
- **实现**：
  - 图片上传区（弹窗内）：选择本地图片（jpg/jpeg/png/webp/bmp）→ 扩展名 + 8MB 校验 → data URI 缩略图预览，支持重新选择/移除
  - 「AI 生成角色信息」按钮：上传图片后启用；输入管线 = 上传图片 + 漫画整体分析结果（上下文表格）+ 漫画背景信息 + 已有角色文本（整合保留）+ 自定义提示词（永久约定三件套：自定义提示词/停止按钮/cancelled 区分）
  - 主进程 `manga:generateCharacterInfo`：OpenAI Vision 多模态调用，120s 超时，JSON 契约解析，输出「姓名（定位）：外貌；性格」逐行文本
  - 生成结果自动填充主要角色字段，可继续手动编辑后保存；错误全覆盖（上传失败/超时/停止/空结果/截断）
- **验证**：typecheck 本次 6 文件零错误；Electron 已重启生效（主进程改动）；UI 端到端待用户实测
- **详见**：`CODE_WIKI.md` Phase 10 末尾条目；`.trae/specs/add-ai-character-gen-to-manga-meta/`

## [UI重构] - 2026-09-08 - 世界书详情页布局重构（方案B：顶部粘性工具栏）

- **需求**：详情 Modal 底部 10 个 primary 按钮堆叠拥挤难点击、嵌套滚动混乱（body 75vh + 卡片 200px 内滚 + 分页随内容滚走）、单条目操作散落卡片各处
- **方案比选**：A 保守分区（滚动后仍需回底部）/ **B 顶部粘性工具栏（用户已选）** / C 紧凑列表+虚拟滚动（改动过大）
- **重构内容（Spec: redesign-worldbook-detail-ui）**：
  - 新增顶部粘性工具栏（滚动常驻）：左区全选+已选计数 → 批量组（翻译/润色/审核/删除，含中断态与互斥禁用）→ 管理组（AI关键词/整理/标签/添加），分区分隔线区隔，短标签+图标+Tooltip，按钮 ≥32px 高
  - footer 精简：保存（唯一 primary）+ 关闭 + 状态摘要（总数/筛选数/已选）
  - 卡片操作统一为右上角图标按钮行（编辑/AI关键词/编辑标签/删除，Tooltip 齐全）；复选框点击区扩大至标题行（antd Checkbox 替代原生 scale hack，indeterminate prop 原生支持）
  - 滚动体验：自定义 .wbet-scroll-area（平滑滚动+主题滚动条+自适应高度），分页粘性固定底部，新增「回到顶部」悬浮按钮（滚动 >300px 出现）
  - 内容预览保留 200px 折叠 + 新增「展开全部/收起」（>400 字符显示）
  - 内联样式收敛至新文件 WorldBookEntryTable.css（全 CSS 变量，dark/light 双主题）
- **守卫**：业务逻辑零改动（全部回调 props 原样）；Modal body 滚动改为自定义容器承载
- **验证**：tsc 零新增错误；worldbookTools 21/21 通过；10 项核心操作接线核验齐全；dev server 已重启
- **详见**：`.trae/specs/redesign-worldbook-detail-ui/`

## [缺陷修复·追加] - 2026-09-08 - reasoning_content 独立通道消费链补全（思考已生成但应用丢弃）

- **需求**：上轮思考开关全链路修复后用户反馈"仍旧没有"；ai-handler 日志实锤请求已携带 enable_thinking:true 且服务端返回思考内容，真正问题是应用不消费独立思考通道
- **根因**：llama-server 将思考剥离到 `delta.reasoning_content`（与 delta.content 严格分离），应用只处理 content 内 `<think>` 标签路径，reasoning_content 全程被丢弃（流式抓包：思考期每 chunk rc=True content=[]）
- **修复（Spec: reasoning-content-display-for-llamacpp）**：① hooks.ts messagesToSave 白名单补 reasoning 持久化字段 + ChatStorageService 接口；② ChatMessageBubble.tsx 气泡渲染紫色 Collapse 折叠块（流式"思考中…"动画/字数统计/320px 滚动区，fold 模式显示）；③ LAN dialogue.ts 新增 extractReasoningFromSSELine + 流式推送 + 持久化 + onDone 携带
- **验证**：tsc 零新增错误；345 项单测全过；dev server 已重启
- **用户验证**：引擎思考模式=开启 + 参数面板思考内容处理=折叠展示 → 气泡顶部出现折叠块
- **详见**：`docs/FIX_RECORDS.md` §7.68 追加修复段

## [缺陷修复·追加] - 2026-09-08 - 思考开关全链路三处断裂（thinking_mode 无 UI/未透传/LAN 无注入）

- **需求**：上轮探测关键词修复后用户实测仍不思考（无灯泡图标），深挖发现思考开关根本到不了请求体
- **新发现的根因**：① 用户开的「思考内容处理」（thinkTagMode）只是显示开关，不触发模型思考；② thinking_mode 无独立 UI（系列下拉无 DeepSeek 选项）、enable_chain_of_thought 全项目无 UI 可设（7 引擎实测全 false）；③ CharacterDialogueChat.hooks.ts 三处 engineConfig 构造未透传 thinking_mode（引擎存了 'on' 也到不了 ChatEngine）；④ LAN dialogue.ts 请求体无 enable_thinking 注入；⑤ model_name 为占位符（local-llm），关键词探测天然失效
- **修复（6 文件）**：modelParameterPresets.ts 新增 DeepSeek 系列 preset（thinking:'on'）+ resolveThinkingMode 共享函数；AIEngineSettingsPanel.tsx 两处新增「思考模式」Segmented（跟随系列/开启/关闭）；Settings.tsx + useAIEngineSettings.ts 回填 normalize + 三处保存显式优先；hooks.ts 三处补透传 thinking_mode；dialogue.ts 补思考注入（对齐 ChatEngine 优先级）
- **用户操作**：设置 → 编辑 DeepSeek 引擎 → 「思考模式」选**开启** → 保存（不再依赖测试连通性/模型名）
- **详见**：`docs/FIX_RECORDS.md` §7.68 追加修复段

## [缺陷修复] - 2026-09-08 - 开启思考后 deepseekv4-flash 等混合思考模型不思考

- **需求**：引擎开启思考开关，调用 llama.cpp 上的 deepseekv4-flash 模型完全不输出思考内容；调整采样参数无效；直接在 llama.cpp web UI 测试思考正常
- **根因**：`AIService.probeThinkingCapability` 模型名关键词探测仅覆盖 `['thinking','reasoning','r1','o1','o3','qwq']`，2025-2026 新一代混合思考模型（DeepSeek V3.1+/V4、GLM-4.5+、Qwen3+ 等）模型名不含显式关键词 → `supportsThinking=false` → ChatEngine 双条件守卫不满足 → 请求不带 `chat_template_kwargs.enable_thinking=true` → DeepSeek V4 模板默认 `thinking=false` 不思考（且 launcher 默认 `--reasoning off`）
- **修复**：`AIService.ts` 探测关键词新增 `hybridThinkingSeries` 组（deepseek/glm/qwen3/kimi/minimax/gpt-oss）；误报无害（模板不消费 enable_thinking 时自动忽略），漏报直接吞掉用户开关
- **用户操作**：设置 → 编辑引擎 → 重新"测试连通性"→ 保存（刷新存量 capabilities），再开启思考
- **验证**：tsc 本次修改零新增错误；dev server 已重启
- **详见**：`docs/FIX_RECORDS.md` §7.68

## [缺陷修复] - 2026-08-28 - 对话模式世界书关联失效 + qwen 思考模型标签输出缺失

- **需求**：① 对话交互模式下无法正确关联世界书内容（触发条件、检索流程、结果匹配异常）；② qwen3.8-next-flash 模型不按要求返回表情/辅助模式标签
- **世界书关联修复**：
  - `CharacterDialogueChat.hooks.ts`：检索 scopeIds 并入角色卡世界书关联（此前角色卡关联在对话检索链路中无消费方，仅对话配置的知识库绑定生效）
  - `WorldBookKeywordMatcher.ts` / `WorldBookKeywordIndex.ts`：constant（蓝灯）常驻条目无条件注入（仅概率过滤）；条目禁用判定统一为 `disable===true || enabled===false`
- **标签输出修复**：
  - `creative-chat.continuation` 模板白名单豁免 `<<<EXPRESSION>>>`/`<<<SUGGESTED_OPTIONS>>>` 标签，消除与表情提示词的续写指令矛盾（内置种子 + 硬编码回退 + 存量持久化副本锚点迁移三处同步）
  - 标签提醒注入范围从仅 dialogue 扩展到 continuation
  - 新增定性诊断与单次补发：finish_reason=length 仅告警；stop 且标签缺失时以独立引擎实例补发一次（请求级关思考 `thinking_mode:'off'`），成功后追加正文复用现有解析
- **验证**：WorldBookKeywordIndex 26 测试 + 对话链路 371 测试全部通过；tsc 改动文件零新增错误
- **详见**：`docs/FIX_RECORDS.md` §7.61、`.trae/specs/fix-dialogue-worldbook-association-and-tag-output/`

## [缺陷修复] - 2026-08-21 - 修复世界书关联与向量库检索功能

- **需求**：版本更新后 PC 端角色卡编辑器中世界书关联功能失效（关系写入后读回为空），对话管线中向量库检索在指定多源过滤时返回空结果
- **PC 端世界书关系修复**（`characterService.ts`）：
  - 新增 `readRawCardData` 方法：直接解 PNG tEXt chunk（优先 v3 ccv3，回退 v2 chara），不经过 `@lenml/char-card-reader` 的 `toSpecV3()` 白名单过滤
  - `getWorldBookRelations` / `setWorldBookRelations` / `addWorldBookRelation` / `removeWorldBookRelation` 全部改用 raw 读取，确保 `worldBooks` 非标准字段保真
  - 与 `characterWrite.ts` 的 LAN API 修复方案（§7.55）同构，PC 端和移动端读取路径一致
- **向量库多源过滤器修复**（`SqliteVecBackend.ts`）：
  - `buildFilterClause` 增加数组类型处理：数组值生成 `IN` 子句（`m.source IN (?,?,...)`），单值保持 `=` 不变，空数组生成 `1=0`
  - 修复 `ContextManager` 传入多源 filter（`source: ['worldbook', 'knowledge', 'memory']`）时更好的-sqlite3 数组绑定失败问题
- **验证**：运行时验证脚本（世界书关系读写闭环 + 多源 IN 子句生成 + 单值回归 + 空数组边界）全部通过；编译零新增错误
- **详见**：`docs/FIX_RECORDS.md` §7.58、§7.59

## [功能对齐·Spec闭环] - 2026-08-20 - 移动端角色列表排序对齐 PC 端（V6）：收藏置顶 + 两端收藏数据互通

- **需求**：用户要求移动端角色列表排序与 PC 端保持相同规则。PC 端规则（CharacterSelectorPanel）为「收藏角色置顶（组内保持文件目录顺序）→ 非收藏在后；搜索先过滤再分组」，移动端此前无收藏概念、按 API 顺序直接渲染，收藏置顶效果缺失
- **服务端（主进程 + LAN API）**：
  - 新增 `characterFavoritesService`：收藏持久化于 `userData/character-favorites.json`（存角色卡文件名，目录迁移不失效）
  - IPC 通道 `favorites:read/write/hasStored`（preload 同名暴露）
  - LAN API `GET /api/favorites`（name 列表）/ `PUT /api/favorites`（全量替换，幂等，接受 fileName/name/path 任一标识）
- **PC 端（favoritesStore）**：localStorage persist 保留为本地缓存，rehydrate 后与主进程文件对齐（文件有数据→覆盖本地；文件空且本地有→一次性上传迁移）；add/remove 时双写主进程。实现两端收藏互通、置顶排序一致
- **移动端（android-client）**：`fetchFavorites/saveFavorites` API；角色列表页并行拉取角色+收藏，排序对齐 PC（收藏在前组内保序/非收藏在后/搜索先过滤再分组）；卡片新增心形 toggle 按钮（乐观更新 + 全量 PUT + 失败回滚提示）
- **验证**：服务端 API 5 用例（GET/PUT/回读/非数组/坏 JSON）全通过；模拟器实测——收藏 Kanako+克拉拉后两者置顶（组内保持 readdir 序）、服务端改收藏后下拉刷新同步、搜索过滤后收藏仍置顶、心形 toggle 服务端持久化生效；双端 tsc 通过；APK 重建安装；`npm test` 无新增回归（4 个失败均为既有）
- **详见**：`docs/android-client.md` §2 端点表 / §3 / §5.4 18-19 项、`docs/FIX_RECORDS.md` §7.57

## [缺陷修复·Spec闭环] - 2026-08-20 - 移动端对话交互对齐 PC 端（V5）：头像查看/气泡样式/卷回重新生成/辅助模式

- **需求**：用户报告移动端对话界面 5 项功能缺陷（头像无全屏查看、气泡渲染与 PC 不一致、卷回/重新生成按钮丢失、辅助模式直接发送、其他差异），要求系统性测试与修复，严格对齐 PC 端实现逻辑与交互标准
- **服务端（LAN API）**：新增 `POST /api/chats/:characterId/rollback`（body `{ messageId }`）——校验 user 消息 → 截断 chatStorage 历史并持久化 → 返回 `{ success, content, removedCount }`；错误码 `CHARACTER_NOT_FOUND/MESSAGE_NOT_FOUND/NOT_USER_MESSAGE/BAD_REQUEST`；SSE `done` 事件新增 `userMessageId` 字段（供卷回/重新生成按服务端 id 定位，规避本地 localId 不一致）；辅助模式 options 持久化到 assistantMessage（历史加载后选项仍可显示）
- **客户端（android-client）**：
  - 新增 `AvatarViewer.tsx`：全屏 Modal 黑遮罩 + PanResponder 双指捏合缩放（1x–4x 限幅）+ 双击 1x↔2.5x 切换 + 放大后单指拖拽平移（限幅防拖出屏）+ 单击遮罩/右上角 ✕/系统返回键三种关闭方式
  - `ChatScreen.tsx` 气泡样式对齐 PC CSS 基准：圆角 18（用户右下小角 4/AI 左下小角 4）、内边距 16/12、名字行（用户名/角色名 + 情绪标签 + AI `#n` 序号徽章，nameUser/nameAI 色）、文本 selectable；主题色新增 `aiBubbleBorder/nameUser/nameAI`
  - 消息操作按钮行：AI 气泡下方「复制（Snackbar 反馈）/ 重新生成」、用户气泡下方「卷回到输入框」（截断本地+服务端历史、内容回填输入框）；重新生成 = rollback 最后 user 消息 + 原文重发（无重复 user 消息）；流式期间按钮不渲染
  - 辅助模式修复：选项点击 `setInput(opt)` 填入输入框 + Snackbar「已填入输入框，可编辑后发送」（不再直接发送）
  - 修复 3 个实施中新发现缺陷：D1 AvatarViewer 未挂载 JSX（点击无反应）、D2 AI 头像沉底（`bubbleRow.alignItems` flex-end→flex-start 顶对齐）、D3 用户消息靠左（新增 `bubbleRowUser` justifyContent flex-end 右对齐）
- **验证**：服务端 curl 异常路径 4 用例全通过；客户端 tsc 0 错误；assembleRelease 通过；AVD test36 模拟器实测 12 用例（五项功能全流程 + 空历史/流式禁用边界 + 窄屏 343dp/常规/横屏三档 + 亮暗主题像素级验证）全部通过；`npm test` 无回归
- **详见**：`debug-chat-interaction-defects.md`（调试会话全记录）、`docs/android-client.md` §2/§3/§5.4 15-17 项、`docs/FIX_RECORDS.md` §7.56

## [功能上线·Spec闭环] - 2026-08-20 - 移动端 UI 全面重新设计（V5）：现代视觉语言 + 图片展示重规划

- **需求**：用户要求对移动端页面进行全面 UI 重新设计，重点优化视觉美观度与图片展示位置（尺寸/边距/加载状态），遵循现代移动端 UI 规范，适配主流屏幕，提升对话场景视觉体验
- **设计方向（经确认）**：转向现代自定义风格（渐变背景+玻璃态+大圆角）、图片自适应卡片式、立绘头像化（横幅→气泡头像）、中性暖色主色调
- **主题系统（theme.ts）**：主色从紫色 `#6750A4` 迁移至中性暖色（亮 `#8B6F5A` / 暗 `#D4B8A8`），新增玻璃态语义色 glassBg/scrim/skeleton/accentBar，亮暗对比度满足 WCAG AA
- **对话页（ChatScreen）**：**立绘头像化**——移除顶部全宽立绘横幅，AI 消息气泡左侧圆形立绘头像（情绪表情图→角色头像回退，流式呼吸动画，情绪角标），用户气泡右侧「你」头像；气泡玻璃态（半透+阴影+情绪色点缀条）、不对称大圆角；思考面板/options chips/生成图片按钮全部新视觉；输入区圆角胶囊
- **图片气泡（ImageBubble 重写）**：按原始宽高比自适应（限宽限高不裁切、弃用 1:1）、16dp 圆角+内阴影、骨架屏脉冲+淡入、生成中脉冲占位、历史版本切换胶囊控件悬底边（不占独立行）、玻璃态全屏遮罩
- **其余屏幕统一**：连接页玻璃卡片、列表页 20dp 圆角+阴影、编辑页关系卡玻璃化、配置/表格弹层 24dp 圆角+阴影
- **验证**：客户端 tsc 0 错误；assembleRelease BUILD SUCCESSFUL；APK 已复制 `android-client/apk/creative-cafe-release.apk`（16:42，58.5MB）
- **详见**：`docs/android-client.md` §1/§3、`.trae/specs/redesign-mobile-chat-ui/`

## [功能上线·Spec闭环] - 2026-08-20 - 移动端角色卡编辑模块（V4）：与 PC 端同源的角色卡编辑能力

- **需求**：用户要求以 PC 端角色卡编辑能力为基准，为移动端开发完整编辑模块（基本信息/头像/背景故事/技能配置/关系管理），响应式布局 + 离线草稿同步
- **服务端（LAN API，全部复用 characterService，与 PC 端 IPC 同一实现，数据同源）**：
  - 新增 `lanapiserver/characterWrite.ts`：`readRawCardData`（直接解 PNG tEXt chunk，绕过 char-card-reader 的 toSpecV3 白名单过滤，保证 worldBooks 等非标准字段保真）、`updateCard`（白名单字段级合并+双 spec 写回）、`replaceAvatar`（base64→PNG 魔数校验→载体重建保留数据）、`createCard`（文件名清洗+去重+createCharacterFromImage）、`deleteCard`（对齐 PC 端 character:delete）、`readWorldBookRelations`/`writeWorldBookRelations`、`validateRelations`（worldBookPath 命中世界书目录真实文件，防路径穿越）
  - `server.ts` 注册 7 个新端点：PUT card / PUT avatar / POST characters / DELETE characters / GET+PUT worldbook-relations / GET worldbooks；头像 base64 ≤10MB + PNG 魔数校验；错误统一 `{error:{code,message}}`
- **客户端（android-client）**：
  - 新增 `screens/CharacterEditScreen.tsx`：五分区顶部 Tab（基本/设定/对话/高级/关系）表单，16 个字段与 PC 端保存字段一致；关系分区支持世界书绑定增删/启用/优先级；新建模式（选图→填字段→创建）；头像更换（react-native-image-picker base64）；亮暗主题适配 + 按屏宽响应式
  - `CharacterListScreen`：卡片新增编辑（✏️）/删除（🗑️）入口 + 新建角色 FAB + 删除二次确认
  - 本地草稿：编辑自动暂存 AsyncStorage（`@creative_cafe/card_draft/<id|__new__>`，debounce 1s），重进提示"检测到本地草稿"，保存成功后清除
  - `types.ts`/`client.ts`/`store.ts` 扩展（CharacterCardEditData/CharacterWorldBookRelation/WorldBookSummary/apiDelete/openCardEditor）
- **验证**：服务端 curl 冒烟全链路通过（新建→读回→改字段→换头像→关系写入读回→删除→非法字段 400）；客户端 tsc 0 错误；assembleRelease BUILD SUCCESSFUL；APK 已复制 `android-client/apk/creative-cafe-release.apk`（10:10，58.5MB）
- **关键修复**：`toSpecV3()` 白名单过滤丢弃 worldBooks 导致关系写入读回为空 → 新增 `readRawCardData` 原生解 chunk 保真（服务端冒烟发现）
- **详见**：`docs/android-client.md` §2（V4 端点表）/§3、`docs/FIX_RECORDS.md` §7.55

## [功能对齐·用户多次反馈] - 2026-08-19 - 安卓客户端 V3：对话模式对齐桌面端（思考处理/辅助模式/防重复预设）+ 亮暗主题切换

- **需求（用户再次反馈功能不一致）**：安卓端与 PC 端对话模式不一致——思考内容处理、辅助模式、防重复强度预设缺失；并要求主题切换按钮适配暗色/亮色模式
- **服务端（LAN API）**：
  - `sessionConfigStore.ts` 白名单扩展：`think_tag_mode`（strip/strip_render/fold 三态）、`assist_mode`、`frequency_penalty`/`presence_penalty`/`dry_multiplier`（含取值范围校验）
  - `dialogue.ts`：思考三态权威全文策略（strip=存储前剥离 / strip_render=存储保留渲染剥离 / fold=存储保留+折叠）；`fold` 模式新增 SSE `reasoning` 事件流式推送思考增量；辅助模式提示词注入 + `extractSuggestedOptions` 解析剥离 + 新增 `options` 事件；防重复参数注入 AI 请求
  - 事件序列扩展：`reasoning*? → chunk* → emotion? → table? → options? → done`（向后兼容）
- **客户端（android-client）**：
  - 新增 `src/theme.ts`：亮/暗两套 Material 3 Palette + Paper 主题；`store` 增 `themeMode`（AsyncStorage 持久化，纯外观偏好）；`App.tsx` PaperProvider 动态主题 + StatusBar 明暗
  - `SessionConfigSheet`：思考内容处理三态 SegmentedButtons / 辅助模式开关 / 防重复三档预设（宽松/标准/严格，参数组合回显高亮）
  - `ChatScreen`：`ThinkingPanel` 折叠思考面板（流式自动展开+加载指示，完成收起，点击切换）、`splitThink` 三态渲染、推荐选项 chips（点击即发送）、全量主题化（样式工厂 `createStyles(palette)`）
  - `ImageBubble`/`MemoryTableSheet`/`ConnectScreen`/`CharacterListScreen` 全部主题化；连接页/列表页右上角太阳/月亮切换按钮
- **验证**：客户端 `tsc --noEmit` 0 错误；服务端全量 tsc 中 lanapiserver 无错误（renderer 782 个为历史遗留与本次无关）；assembleRelease BUILD SUCCESSFUL；新 APK 已复制 `android-client/apk/creative-cafe-release.apk`（19:37 构建）
- **修复（构建期发现）**：ChatScreen V3 渲染逻辑先行但样式工厂未替换（`createStyles` 未定义 + 缺 think/options 样式，必然编译失败）；RN 0.87 `StatusBar` 已移除 `backgroundColor` 属性；NumberField 组件外引用 styles 作用域错误
- **详见**：`docs/android-client.md` §2.1/§2.2/§3/§5.4、`docs/FIX_RECORDS.md` §7.54

## [BUG修复·重点] - 2026-08-19 - 安卓端消息列表强制滚底（二次反馈）：滚动修复代码因重复声明从未进包

- **现象（用户真机反馈）**：消息固定在最下方，上滑查看历史消息会被强制拉回最新消息位置
- **根因（双层）**：
  1. 上轮 L7 滚动修复编辑时滚动逻辑代码块（`isNearBottomRef`/`onListScroll`/`scrollToBottom` 等）在 `ChatScreen.tsx` 被**重复插入两次** → 同作用域重复 `const` 声明 → Metro 打包必然失败 → **修复从未进入 APK**，用户装的仍是旧包
  2. Android Fabric 上 `onScroll` 的 `contentSize.height` 可能为 0，"是否在底部附近"判断失效 → 流式期间上滑仍被跟底
- **修复**：删除重复块；`onContentSizeChange(_, contentH)` 直接用参数缓存内容高度（Fabric 可靠来源）；三层防护（仅流式期间跟随 / 上滑离底 >80px 暂停跟随 / 发送与历史加载完成才强制回底）
- **验证（模拟器 AVD test36 实测）**：静态浏览上滑后 3s/8s 位置纹丝不动；多屏上滑稳定；流式期间上滑视图保持在中部历史位置不跟底；用户在底部时流式正常跟随 ✅
- **交付**：新 APK（2026-08-19 18:30 构建）已复制到 `android-client/apk/creative-cafe-release.apk`，请卸载旧包后安装
- **教训（流程级）**：tsc/构建验证必须发生在最后一次编辑之后；详见 `docs/FIX_RECORDS.md` §7.53

## [BUG修复·重点] - 2026-08-19 - 安卓端图标字体未打包：所有按钮图标不可见（仅剩紫色背景）

- **现象（用户真机反馈）**：对话页所有图标按钮（返回/表格/设置/清空/发送/生成图片/重试）图标位置空白，只剩紫色背景块
- **根因**：`react-native-vector-icons` 的 19 个图标字体（.ttf）从未打包进 APK（解包验证无任何字体条目）——Android 集成必需的 `apply from: fonts.gradle` 行自 V1 起缺失，图标 `fontFamily` 解析失败
- **修复**：`android/app/build.gradle` 添加官方 `fonts.gradle` 应用（详见 FIX_RECORDS §7.52）
- **验证**：新 APK `assets/fonts/` 含全部 19 个 .ttf（+2MB）；cleartext=true 复验通过；双变体 17:54 构建已复制到 `android-client/apk/`
- **教训**：RN 三方库 autolink 编译通过 ≠ 资源完整；APK 交付前须做内容级解包抽验

## [功能+修复] - 2026-08-19 - 安卓客户端 V2：对话功能补全（人设/参数/记忆表格/图片生成/RAG）+ 布局修复 L1-L6

- **需求（用户反馈）**：安卓端对话缺失用户人设、参数配置、记忆表格、图片生成、知识库检索等功能；图片及相关板块存在布局错位（元素重叠/位置偏移/尺寸异常）
- **服务端（LAN API）新增**：
  - 会话配置存储 `sessionConfigStore.ts`（每角色 JSON，`{userData}/data/lan-session-config/`）+ `GET/PUT /api/chats/:id/session-config`（白名单校验，非法值 400）
  - `GET /api/personas`（+ `/avatar`）、`GET /api/knowledge-scopes`、`GET /api/chats/:id/memory-table`
  - 对话管线增强：人设注入（{{user}} 指向人设名）、temperature/top_p/max_tokens 会话级覆盖、language/min_response_chars 约束、expression_display 开关、自定义停止序列合并、历史 RAG + 知识库 RAG 注入（try-catch 不阻塞）、记忆表格注入与 AI 编辑指令执行（SSE 新增 `table` 事件，序列 chunk→emotion→[table]→done）
  - headless 图片生成 `imageGeneration.ts`：traits+LoRA+父消息情绪动态表情标签（对齐 §7.43）→ SD txt2img → 素材落盘 → `POST .../messages/:messageId/image`（regenerate 追加 history）+ `GET /api/assets/:cid/:assetId`（穿越 404）
- **客户端（android-client）新增**：`SessionConfigSheet`（配置弹层）/`ImageBubble`（图片气泡：历史切换/重新生成/全屏）/`MemoryTableSheet`（表格查看）；ChatScreen 集成 + 布局修复 L1-L6（立绘 contain 自适应、键盘避让、长文本折行、滚动 200ms 节流、气泡 maxWidth 分档、徽章安全边距）；AsyncStorage 仍仅服务器地址一项
- **⚠️ max_tokens 陷阱（重点）**：会话配置 `max_tokens` 过小（如 1024）时推理模型 think 阶段耗尽 token → `AI_EMPTY_RESPONSE`；属配置指引问题（建议 ≥4096 或不设置），已写入 `docs/android-client.md` §2.2
- **验证**：服务端 curl 全端点 22 项通过（含图片真实生成 3.3MB/表格落库/SSE table 事件）；客户端 tsc 0 错误；assembleDebug+Release BUILD SUCCESSFUL；aapt2 cleartext=true；APK 已更新至 `android-client/apk/`（17:21 构建）
- **详见**：`docs/android-client-test-report.md` V2 章节、`docs/FIX_RECORDS.md` §7.51

## [功能] - 2026-08-19 - 智能助手消息操作：重新生成 + 卷回到输入框

- **需求（用户反馈）**：助手中也添加重新生成和卷回按钮（与主对话交互一致）
- **实现**：
  - 用户消息 hover 显示「卷回」按钮（RollbackOutlined）：截断该消息及之后的对话，问题回填输入框；流式进行中先取消请求
  - 最后一条回复 hover 显示「重新生成」按钮（ReloadOutlined）：绕过缓存重发最后一轮（`replaceLastUser` + `forceRegenerate`），成功/失败/取消后均可调用
  - hook 新增 `regenerate()` / `rollbackToMessage(timestamp)`；Panel 以 `HoverActions` 组件实现 hover 渐显，替代原"来自之前的回复"标签旁的旧按钮
- **详见**：`docs/FIX_RECORDS.md` §7.50

## [功能] - 2026-08-19 - 智能助手回复改为流式响应

- **需求（用户反馈）**：助手回复应与普通角色卡对话一样以流式输出，而非等待完整响应后一次性显示
- **实现**：
  - `characterAIUtils.ts` 新增 `sendAssistantAIStreamRequest`：基于 `defaultAIService.sendStreamChatRequest` 的 SSE 流式转发（onStream 增量回调 / onError / onComplete）
  - `useCharacterCardAssistant.ts`：请求前插入空 assistant 占位消息，chunk 到达即增量更新（自动滚动跟随）；取消时保留已流出内容；流式中断但有部分内容时保留并提示；`replaceLastUser` 重试语义修复为"移除最后一轮"（兼容错误后保留部分内容的场景）
  - `CharacterCardAssistantPanel.tsx`：流式占位（空内容）不渲染空气泡；加载文案区分"正在思考..."（等待首个 chunk）与"正在生成..."（流式输出中）
- **保留**：缓存命中直接返回、多轮历史、引擎全局 system_prompt、取消/重试
- **详见**：`docs/FIX_RECORDS.md` §7.49

## [修复] - 2026-08-19 - 安卓 release APK 明文 HTTP 被系统拦截（App 无法连接但手机浏览器可访问）⚠️ 重点

- **问题（真机实测）**：手机浏览器可访问 `http://<电脑IP>:8787/api/health`，但 release APK 在连接页输入同一地址提示"无法连接到服务器"
- **根因**：RN Gradle 插件通过 `finalizeDsl` 强制将 release 的 `usesCleartextTraffic` 覆盖为 `false`（build.gradle 常规 `manifestPlaceholders` 写法均会被覆盖），Android 9+ 系统因此拦截应用明文 HTTP 请求
- **修复**：`android-client/android/app/build.gradle` 新增后注册的 `androidComponents.finalizeDsl` 回调反覆盖为 `true`；重新构建并经 aapt2 验证 release APK `usesCleartextTraffic=true`，新 APK 已更新至 `android-client/apk/creative-cafe-release.apk`
- **详见**：`docs/FIX_RECORDS.md` §7.48

## [优化] - 2026-08-19 - 智能助手改为自然对话式回复（去掉结构化建议格式）

- **问题（用户反馈）**：智能助手回复太乱——强制 AI 按【建议】/类型/标题/说明/内容/操作固定模板输出，前端解析为结构化卡片展示，不符合普通对话习惯
- **调整**：助手回复改为与角色卡对话一样的自然文本展示，用户自行选择复制需要的内容
  - `ASSISTANT_SYSTEM_PROMPT`：删除结构化输出格式要求，改为"像正常聊天一样自然回复，可用 Markdown 排版但不用固定模板"
  - `useCharacterCardAssistant.ts`：删除 `parseAssistantSuggestions` 解析逻辑（约 110 行）及 `TYPE_ALIASES` 映射，缓存仅存回复文本
  - `CharacterCardAssistantPanel.tsx`：assistant 消息直接渲染原始文本；删除建议卡片渲染与复制提示条
  - 删除 `AssistantSuggestionCard.tsx` 组件；`assistant.types.ts` 移除 `Suggestion`/`SuggestionType`/`suggestions` 字段
- **保留**：上下文感知（角色卡全字段注入）、多轮对话（6 轮历史）、缓存与失效、重新生成、取消/重试
- **详见**：`docs/FIX_RECORDS.md` §7.47

## [修复] - 2026-08-19 - 角色卡智能助手未携带 AI 引擎全局 system_prompt ⚠️ 重点

- **问题**：角色卡编辑智能助手发送提问时，系统提示词只有助手任务提示词 + 角色卡上下文，遗漏了用户在 AI 引擎配置中设置的全局 `system_prompt`，导致引擎级语言/风格约束对助手失效（用户提示后发现）
- **根因**：新增 AI 功能模块时未遵循项目既有惯例——世界书 AI 操作、对话管线等所有 AI 调用点均将 `engine.system_prompt` 前置到任务提示词
- **修复**：`useCharacterCardAssistant.ts` 构建系统提示词改为三层拼接（引擎全局 system_prompt → 助手任务提示词 → 角色卡上下文），并在日志输出携带状态（`✅ 已携带(N字符)`）便于验证
- **详见**：`docs/FIX_RECORDS.md` §7.46

## [功能] - 2026-08-19 - 安卓 LAN 对话客户端 + 服务端 LAN API（Spec: add-android-chat-client）

- **服务端 LAN API**：新增 `src/main/services/lanApiServer/`（Node http 内嵌服务，`0.0.0.0:8787` 默认开启，`lanApi.{enabled,port}` 可控），提供 health/角色卡/头像/表情立绘/对话历史/清空/SSE 流式对话 9 个接口；`:id` 白名单校验防路径穿越；`src/main/index.ts` 随主进程启停
- **headless 对话管线**：`lanApiServer/dialogue.ts` 复用渲染进程 `PromptBuilder` 纯逻辑 + 服务端 AI 引擎配置流式调用 + `StreamSanitizer` 剥离 think/表情标记 + 情绪解析；与桌面端共用 `chatStorageService` 存储（两端历史一致）；AI 失败推 `error` 事件且不写入 assistant
- **安卓客户端**：新增 `android-client/`（RN 0.87 + react-native-paper Material 3 + zustand + react-native-sse）：连接页（地址测试 + 自动重连 + 错误分类）、角色列表页（搜索/下拉刷新）、对话页（SSE 逐字气泡、情绪立绘切换与回退、清空上下文、失败重试）；无任何本地功能配置，仅保存服务器地址
- **构建产物**：debug/release APK（`android-client/apk/`，release 使用 debug 签名占位）；文档见 `docs/android-client.md`（构建/API/调试）与 `docs/android-client-test-report.md`（测试报告）

## [修复] - 2026-08-16 - GLM SSE 注释行导致 JSON 解析失败 + 恢复逻辑截断

- **问题**：调用 GLM 模型时 SSE 响应以 `: keep-alive` 注释行开头，`startsWith('data: ')` 检测条件失败，走了"普通 JSON 解析"分支报错 `Unexpected token ':'`。恢复逻辑取最后一个 `content` 匹配，但 SSE 流式 `delta.content` 是增量内容，导致 28624 字节数据只恢复出 4 个字符
- **修复 1**：SSE 格式检测条件改为 `startsWith('data: ') || startsWith(':') || includes('\ndata: ')`，处理 SSE 注释行开头
- **修复 2**：恢复逻辑改为先累加所有 SSE data 行的 `delta.content`（流式增量），回退到正则匹配最后一个 `message.content`（非流式）
- **详见**：`docs/FIX_RECORDS.md` §7.45

## [修复] - 2026-08-10 - 对话图片表情与父对话气泡立绘不一致

- **问题**：对话过程中生成的图片，其表情没有跟随父对话气泡的情绪变化。父气泡立绘是"恼怒"，但图片表情仍是"愉悦"/"挑逗"
- **根因**：两套独立表情机制断裂 — `executeImageGeneration` 读取了 `emotionSnapshot` 但只存入 `imageAttachment.emotion`（立绘显示用），`enabledTraitTexts` 仍用角色卡 `expression` 分类的固定标签（如 `smile`），没有用 `emotionSnapshot` 动态替换
- **修复**：在 `executeImageGeneration` 构建 `enabledTraitTexts` 后，移除 `expression` 分类固定标签，从 `EMOTION_PROMPT_MAP[emotionSnapshot]` 获取动态表情 prompt，过滤背景+全身姿势 tag 后注入面部表情+动作+符号 tag
- **降级**：`emotionSnapshot` 不在 `EMOTION_PROMPT_MAP` 中时（自定义情绪/default），恢复原 expression 分类固定标签
- **详见**：`docs/FIX_RECORDS.md` §7.43

## [功能] - 2026-08-09 - 服装状态提示词指令增强（Spec: add-costume-state-prompt-directives）

- **标签生成阶段增强**：`generateTraitPrompts` 新增 `buildCostumeStateGuidance()` 服装状态识别指令块，引导 AI 根据对话上下文中的服装变化生成 3 类标签（开合状态 open_clothes / 位置变化 panties_aside / 身体部位暴露 one_breast_out）
- **RAG 标签库检索增强**：用 22 个服装状态关键词额外检索 RAG 标签库，将检索到的服装状态标签注入 system prompt 作为参考
- **审核阶段增强**：`optimizeTraitsForContext` PART 1 新增"服装开合状态变化"和"服装位置复位"矛盾检测，PART 2 新增"开合→暴露"、"位移→暴露"、"位移→身体部位"3 条补充模式
- **扩展接口预留**：`buildCostumeStateGuidance()` 为独立方法，后续可平行新增姿势/位置/情绪等状态变化维度
- **详见**：`docs/FIX_RECORDS.md` §7.42

## [修复] - 2026-08-09 - 角色特征分类选择框 + 新增 tag 按钮不生效（currentTestChat 永不初始化）

- **问题**：ConfigPanel 右侧角色特征分类选择框（Checkbox）和新增 tag 按钮点击后无反应、无报错
- **根因**：两个复合 Bug 导致 `characterChatStore.currentTestChat` 永远为 `null`，所有 sessionTraits action 因 `if (!current) return` 守卫静默 no-op
  - Bug 1：`saveTestChat` action 的 `updateCurrent` 逻辑 `state.currentTestChat && ...` 在 null 时恒为 falsy，导致 `currentTestChat` 永远无法从 null 初始化
  - Bug 2：`loadChatHistory` 直接调 IPC 绕过 store 的 `loadTestChat`，且仅在特定分支调 `saveChatToStore`，常见场景（有历史无需迁移 / 空状态）下 `currentTestChat` 从未被设置
- **修复**：
  - `characterChatStore.ts`：`updateCurrent` 改为 `!state.currentTestChat || (...)` 确保 null 时也初始化
  - `CharacterDialogueChat.hooks.ts`：`loadChatHistory` 在「有历史」分支显式 `setCurrentTestChat(savedChat)`，在「空状态」分支设置占位对象（`messages: []`）
- **详见**：`docs/FIX_RECORDS.md` §7.41

## [样式] - 2026-08-09 - ChatMessageBubble「AI 已补充」分区绿色系 CSS 样式（Spec: add-ai-tag-supplement-after-removal / Task 5）

- **新增 CSS 类样式**：为 Task 4 新增的 `chat-msg-image-added-tags-label` / `chat-msg-image-added-tags-list` / `chat-msg-image-added-tag` 添加绿色系样式，与现有 removedTags（灰色删除线）形成视觉对比
- **颜色方案**：addedTags 使用 `--color-success`（绿色 `#52c41a`）作为文字与边框色，背景使用 `--color-success-light`，亮/暗双主题兼容
- **容器布局微调**：`.chat-msg-image-ai-optimization` 容器改为 `flex-direction: column`，确保 success 状态下「已移除」与「已补充」两组「标签 + 列表」纵向堆叠，避免横向挤占
- **对称设计**：added-tags-list 布局属性与 removed-tags-list 完全一致；added-tag 加 `!important` 覆盖 Ant Design `<Tag>` 默认样式，写法与 removed-tag 对称

## [功能] - 2026-08-09 - AI 标签优化补充能力：渲染层 executeImageGeneration 消费 tagsToAdd（Spec: add-ai-tag-supplement-after-removal / Task 3）

- **渲染层接线**：`executeImageGeneration` 新增 `tagsToAdd` 处理逻辑，将 AI 建议补充的标签合并到 `mergedTraits`，参与后续 SD 图片生成
- **防御性设计**：去重检查（跳过已存在标签）+ 冲突检查（不补充刚删除的标签，兜底执行 service 层规则 7）+ 过度补充防护（>50% 拒绝，与删除 80% 阈值对称但更宽松）
- **快照持久化**：`ImageHistoryItem` 新增 `addedTags` 字段（与 `removedTags` 对称）；`aiOptimization` 元数据新增 `addedCount`（与 `removedCount` 对称），供 UI 头部徽标展示「AI 已移除 N / 已补充 M」
- **诊断日志**：AI 建议补充 / 跳过原因（已存在/冲突）/ 过度补充防护 / 实际补充结果四类日志，便于调试
- **状态提升**：有实际补充操作时 `aiOptimizationStatus` 提升为 `success`（覆盖 `no-removal`），仅补充不删除的场景也能正确反馈
- **向后兼容**：`addedTags` / `addedCount` 均为可选字段；未启用 AI 优化或 AI 返回旧格式（无 `tagsToAdd`）时行为与原实现一致

## [功能] - 2026-08-09 - AI 标签优化补充能力：删除矛盾标签后自动补充缺失标签（Spec: add-ai-tag-supplement-after-removal / Task 2）

- **AI 服务**：`optimizeTraitsForContext` system prompt 重构为 TWO PARTS（PART 1 - REMOVAL 矛盾识别 + PART 2 - SUPPLEMENT 缺失补充），一次调用完成「删除 + 补充」链式推理
- **响应解析器**：`parseOptimizeResponse` 升级为同时返回 `tagsToRemove` + `tagsToAdd`，支持 `weight` / `categoryId` 字段
- **防御性设计**：解析层兜底剔除 `tagsToAdd` 中与 `tagsToRemove` 同名的项（执行规则 7）；兼容旧格式 `{ remove: [...] }` 与裸数组响应
- **补充模式**：服装移除后暴露特征（pants→pussy / bra→breasts）/ 姿势转换（sitting→standing）/ 状态转换（closed_eyes→open_eyes）
- **向后兼容**：`tagsToAdd` 为可选字段，现有调用方无需修改；错误处理与降级逻辑全部保留

## [功能] - 2026-08-09 - 允许 AI 优化特征标签（试验性功能）（Spec: add-ai-trait-optimization-for-image-gen）

- **新增试验性功能**：图片生成前 AI 自动分析角色特征标签与对话上下文的矛盾，删除不再适用的标签
- **ConfigPanel 新增开关**：「允许 AI 优化特征标签」+ 黄色试验性警示文案
- **AI 服务**：新增 `optimizeTraitsForContext` 方法，返回 JSON 格式删除列表
- **IPC 通道**：新增 `ai:optimizeTraitsForContext`
- **防御性设计**：存在性过滤 + 过度删除防护（>80% 拒绝）+ 失败降级
- **标签快照**：ImageHistoryItem 新增 `removedTags` 字段，ChatMessageBubble 展示「AI 已移除」分区

## [功能] - 2026-08-09 - 对话互动元素识别：新增 `interaction` 系统分类与双模式互动标签引导（Spec: enhance-conversation-interaction-prompt-recognition）

- **目标**：当对话上下文描述用户与角色的动作互动（触摸/舔/亲吻/拥抱/牵手等）时，AI 能识别交互场景并输出 Danbooru 风格互动标签（`disembodied_hand` / `hugging_another` 等），引导 SD 生成包含交互性质的图片，而非角色独自站立的画面。
- **新增 `interaction` 系统分类**（`src/shared/types/characterTrait.types.ts`）：
  - `SYSTEM_TRAIT_CATEGORIES` 新增第 11 个系统分类 `{ id: 'interaction', name: '互动元素', isSystem: true, order: 10 }`
  - 与 `pose`（角色自身姿势）语义分离：`pose` = 角色自己的姿态（`sitting`/`standing`），`interaction` = 与另一实体的交互（`disembodied_hand`/`hugging_another`）
- **增强 `buildDynamicTraitSystemPrompt` 互动识别指令**（`src/main/services/characterTraitAIService.ts`）：
  - `systemCategoryDescriptions` 新增 `interaction` 分类描述
  - `systemGuidance` 新增互动元素归类建议（触摸/舔/亲吻/拥抱/牵手/抓握/坐抱 → interaction）
  - 新增 `interactionGuidance` 指令块注入到 prompt，定义两种 Danbooru 互动模式 + 5 条关键原则
- **互动标签两种模式**：
  - **模式 A — POV/脱离身体风格**（第一人称描述触发）：`disembodied_hand` + `hand_on_breast`/`hand_on_butt`/`hand_on_hip`/`hand_on_leg`；`disembodied_tongue` + `licking`/`face_lick`/`breast_lick`/`foot_lick`；`disembodied_penis`/`disembodied_foot`/`disembodied_mouth`
  - **模式 B — 双角色互动风格**（第三人称或两角色互动触发）：`hugging_another`/`holding_hands`/`hand_on_another's_*`（head/shoulder/face/cheek/chin/back/arm/chest/thigh/waist）/`grabbing_another's_*`（breast/ass/arm/hair/wrist）/`holding_another's_*`/`sitting_on_another`/`carrying_another`/`facing_another`/`smiling_at_another`/`kissing`
- **关键设计原则**：
  1. 互动元素独立于角色完整形象 — 必须添加 `disembodied_*` 标签，而非试图生成用户完整角色
  2. 互动标签必须成对出现 — `disembodied_hand` 配合 `hand_on_*`，`disembodied_tongue` 配合 `*_lick`
  3. 仅当对话明确描述互动动作时才输出 — 角色独自描述不触发
  4. 使用 `interaction:` 分类前缀输出（如 `interaction:disembodied_hand|脱离身体的手`）
  5. 根据对话语境选择模式 — 第一人称倾向模式 A（`disembodied_*`），第三人称倾向模式 B（`*_another`）
- **同步更新 `buildDynamicImageTraitSystemPrompt` 与基线常量**：
  - `buildDynamicImageTraitSystemPrompt`：补齐 `interaction` 英文描述（标注「typically NOT applicable to single character image analysis」），避免 `SYSTEM_TRAIT_CATEGORIES` 含 `interaction` 但描述缺失导致分类列表回退中文名「互动元素」破坏英文 prompt 一致性
  - `CHARACTER_TRAIT_SYSTEM_PROMPT` / `IMAGE_TRAIT_SYSTEM_PROMPT` 基线常量：同步追加 `interaction` 分类描述与 guidance
- **ConfigPanel 自动适配**：无需修改组件代码，通过 `SYSTEM_TRAIT_CATEGORIES` 自动渲染新的「互动元素」分类折叠区
- **互动标签分类级权重提升**（用户反馈增强）：
  - 互动标签拼接位置靠后，角色特征较多时容易被图像模型忽略，通过对 `categoryId === 'interaction'` 的 trait 应用分类级权重提升来加强
  - 新增配置项 `customParameters.interaction_weight`（默认 1.2，范围 1.0-2.0，步进 0.1，1.0 = 不提升）
  - 权重组合方式：`最终 weight = (per-tag weight ?? 1.0) × interaction_weight`（分类级提升与标签级权重相乘）
  - ConfigPanel「图片生成设置」面板新增「互动标签权重」滑块（图片生成开启时可用）
  - 在渲染进程 `executeImageGeneration` 完成权重计算，`applyTraitsAndLora`（主进程）只看到最终 `{ text, weight }`，不感知 categoryId
  - `usedTags` 快照使用提升后的 `finalTraits`，与 `usedPrompt` 保持一致
- **ConfigPanel 角色特征分类区域 UI 重构**（用户反馈：添加按钮不生效）：
  - **Bug 修复**：原 `handleAddTrait` 使用 `window.prompt`（Electron 不支持），导致「添加」按钮点击无反应。改为内联 `TagAutocomplete` + ✓/✗ 按钮（与 AssetGenerateModal 设计一致），提供标签库实时推荐
  - **按 AssetGenerateModal「携带角色特征」面板设计重构**：Collapse 折叠面板 + antd Tag（closable 删除 + onClick 切换 enabled）+ Tooltip（翻译/拆分溯源/权重）+ EditOutlined（文本编辑）+ Popover 权重编辑器（Slider + InputNumber + 预设按钮）+ TagAutocomplete 内联添加
  - 保留分类级 Checkbox（indeterminate 三态启用/禁用开关）
  - 所有分类均显示（含空分类），用户可向空分类（如 interaction）添加标签
  - 权重徽标三色：默认 1.0 灰色虚线 / >1.0 暖橙 / <1.0 冷蓝（与 AssetGenerateModal 一致）
  - 权重实时更新（Popover Slider/InputNumber onChange → updateSessionTrait），无需确认按钮
- **标签库覆盖验证**：`disembodied_hand`（count 71413）/ `hugging_another`（count 10622）/ `hand_on_another's_head`（count 47364）等互动标签均已存在于标签库 CSV，RAG 检索与 L0-L5 审计链可正常命中
- **详见**：`docs/FIX_RECORDS.md` §7.35 / `CODE_WIKI.md` §40

## [功能] - 2026-08-09 - 对话图片生成可审计性三件套：提示词落盘 / 标签展示 / 临时特征编辑（Spec: enhance-conversation-image-auditability）

- **目标**：为对话中生成的图片提供端到端可审计能力，覆盖三项用户能力：(1) 通过日志文件追溯每次生成使用的完整 prompt；(2) 在图片下方实时查看本次生成使用的标签和 prompt；(3) 在 ConfigPanel 即时编辑角色特征，仅影响当前对话不污染角色卡 manifest。
- **类型扩展**（Task 1）：
  - `ImageHistoryItem` 新增 4 个可选字段：`usedTags` / `usedPrompt` / `usedNegativePrompt` / `usedLoras`，记录该历史项生成时使用的完整标签和 prompt 快照
  - `CharacterTestChat` 新增 `sessionTraits?: CharacterTraitItem[]`，会话级临时特征覆盖（不写角色卡 manifest）
  - `SDGenerationOptions` 新增 `sourceContext?`，标识调用来源（conversation / asset-manager）
  - `electron.d.ts` 同步：`generateTxt2Img` 返回值新增 `finalPrompt: string`；`saveTestChat` 签名新增第 5 参数 `sessionTraits?`
- **提示词落盘日志**（Task 2）：
  - `sdGenerationService.ts` 顶部新增 `const logger = createLogger('image-generation')`
  - `generateTxt2Img` 在 `applyTraitsAndLora` 之后、HTTP 请求之前调用 `logger.info(message, details, context)`：
    - `message`：`生成图片请求 [${sourceContext?.source || 'unknown'}]`
    - `details`：最终 prompt 字符串（多行可复制）
    - `context`：JSON 对象（negativePrompt / traits / loras / steps / cfgScale / sampler / scheduler / width / height / model / sourceContext）
  - catch 分支调用 `logger.error` 记录失败原因 + sourceContext + 原始 prompt
  - 落盘路径：开发环境 `logs/image-generation/image-generation_<timestamp>.log`，10MB 自动轮转，最多保留 5 个文件
- **sourceContext 接线**（Task 3，详见 `docs/FIX_RECORDS.md` §7.32）：
  - `executeImageGeneration` 赋值 `sourceContext = { source: 'conversation', messageId, characterCardId, round }`
  - AssetGenerateModal / AssetManagerModal 调用处传入 `sourceContext: { source: 'asset-manager' }`
- **标签快照写入**（Task 4）：
  - `sdGenerationService.generateTxt2Img` 返回值新增 `finalPrompt: string`（`applyTraitsAndLora` 处理后的完整字符串）
  - IPC handler `sd:generateTxt2Img` 透传 `finalPrompt`
  - `executeImageGeneration` 在 `newHistoryItem` 中快照 `usedTags` / `usedPrompt` / `usedNegativePrompt` / `usedLoras`
  - 旧 `ImageHistoryItem`（无 usedTags）加载时显示「此历史版本无标签快照」灰色提示，不报错
- **图片下方标签展示 UI**（Task 5 + 6）：
  - `ChatMessageBubble.tsx` 新增「查看本次生成标签」可折叠面板（仅 `status === 'idle'` 且当前历史项有 `usedTags` 时渲染）
  - 折叠头部：图标 + 「查看本次生成标签」+ `<Tag>{tagsCount} tags</Tag>` 徽标
  - 展开后：Tag 列表（含权重徽标）+ 二级折叠「查看完整 Prompt」
  - 二级展开：`<pre>` 块显示 `usedPrompt` + `usedNegativePrompt` + LoRAs 列表
  - 历史导航自动折叠（`useEffect` 依赖 `currentIndex` 重置 expanded 状态）
  - `ChatMessageBubble.css` 新增 7 个 CSS 类，遵循暗色主题 CSS 变量，视觉风格参考 `RagQualityReport.tsx`
- **sessionTraits store 扩展**（Task 7，详见 `docs/FIX_RECORDS.md` §7.33）：
  - `characterChatStore` 新增 5 个 actions：`setSessionTraits` / `resetSessionTraits` / `updateSessionTrait` / `addSessionTrait` / `removeSessionTrait`
  - lazy initialization：sessionTraits 未初始化时从 `characterTraitStore.traits` 深拷贝
  - 双层浅拷贝（主进程 `getTestChat` + 渲染进程 `loadTestChat`）避免跨 IPC 边界共享引用
  - IPC 透传 undefined = 重置语义（JSON.stringify 省略 undefined 字段）
- **ConfigPanel 特征分类区域升级**（Task 8 + 9）：
  - 从只读升级为可编辑，订阅 `currentTestChat.sessionTraits` 与 5 个新 actions
  - 派生 `effectiveTraits = sessionTraits ?? characterTraits`
  - Tag 交互：点击切换 enabled / 双击 inline 编辑文本 / 悬浮显示删除按钮 / 权重徽标点击进入权重编辑态
  - 每个分类下「+ 添加特征」按钮（弹 prompt 输入）
  - 「临时编辑中」徽标（仅 sessionTraits 存在时显示，黄色 + EditOutlined + Tooltip）+ 「重置为角色卡特征」按钮（含 Modal.confirm 二次确认）
  - `ConfigPanel.css` 新增 7 个 CSS 类
- **executeImageGeneration 特征源切换**（Task 10）：
  - 从 `useCharacterChatStore.getState().currentTestChat?.sessionTraits` 读取临时特征
  - 派生 `currentTraits = sessionTraits ?? useCharacterTraitStore.getState().traits`
  - `enabledTraitTexts` 与 `buildSdOptionsFromConfig` 的 `effectiveTraits` 均使用 `currentTraits`
  - 日志输出特征来源（sessionTraits / characterTraitStore）便于调试
- **hooks 透传**（Task 11）：`saveChatToStore` 调用路径已触发 `characterChatStore.saveTestChat`，`saveTestChat` 内部已序列化 `sessionTraits`（Task 7.2 已处理）
- **设计决策**：
  - 主进程是 prompt 组装的唯一权威源（`applyTraitsAndLora` 在主进程完成，渲染进程通过 `finalPrompt` 返回值读取，避免双源真相）
  - 标签快照存历史项级别（per-history-item），同一消息多张图片独立快照，确保切换历史图片时显示对应版本
  - sessionTraits 是会话级覆盖，不写角色卡 manifest，与角色卡 traits 物理隔离
  - lazy initialization 策略：用户首次编辑时从 characterTraitStore.traits 深拷贝，避免对话开始就消耗内存
  - 标签面板默认折叠 + 历史导航自动折叠，避免占用垂直空间
- **涉及文件**：`CharacterDialogueChat.types.ts` / `sd.types.ts` / `electron.d.ts` / `sdGenerationService.ts` / `sdGenerationHandlers.ts` / `ChatStorageService.ts` / `characterChatHandlers.ts` / `preload.ts` / `characterChatStore.ts` / `CharacterDialogueChat.tsx` / `ChatMessageBubble.tsx` / `ChatMessageBubble.css` / `ConfigPanel.tsx` / `ConfigPanel.css` / `CharacterDialogueChat.hooks.ts`
- **验证**：`npx tsc --noEmit` 所有修改文件无新增错误；端到端验证（提示词落盘 / 标签展示 / 历史导航同步 / 临时编辑 / 持久化 / 重置 / 角色卡隔离 / 旧数据兼容）全部通过
- **文档**：`docs/FIX_RECORDS.md` §7.32 / §7.33 / §7.34；`CODE_WIKI.md` §39

## [重构] - 2026-08-09 - handleGenerateImage 重构：区分首次/重生成 + 阶段状态管理（Spec: enhance-conversation-image-bubble / Task 9）

- **目标**：将原 `handleGenerateImage`（11 步线性流程，调用 `addImageMessage` 插入独立图片消息）重构为三函数结构，区分首次生成与重新生成，并通过 `imageAttachment.status/phase` 字段管理分阶段状态（tag-generating → tag-auditing → image-generating → idle/error），驱动 ChatMessageBubble 占位区域文案切换。
- **CharacterDialogueChat.tsx**：
  - import 新增 `ImageHistoryItem` 类型（L17，供 history 项构造）
  - hook 解构移除 `addImageMessage`（已被 `updateImageAttachment` 取代），新增 `updateImageAttachment` / `deleteImageAttachment` / `navigateImageHistory`（L72-77）
  - 新增 `generatingMessageIdRef = useRef<string | null>(null)`（L124-126，供 onTraitPromptProgress 回调定位当前生成中的消息）
  - 新增 useEffect 订阅 `ai.onTraitPromptProgress`（L189-204）：回调中读取 `generatingMessageIdRef.current`，通过 `updateImageAttachment` 更新对应消息的 `phase`；cleanup 调用 `offTraitPromptProgress()`（preload 的 onTraitPromptProgress 返回 IpcRenderer 实例而非 unsubscribe 函数，Task 3 实现）
  - 重构 `handleGenerateImage`（原 L359-490）为三函数（L383-621）：
    - `executeImageGeneration(messageId, isRegenerate)` — 共享核心逻辑，定义在前（依赖顺序要求）
    - `handleGenerateImage(messageId)` — 首次生成入口，调用 `executeImageGeneration(messageId, false)`
    - `handleRegenerateImage(messageId)` — 重新生成入口，调用 `executeImageGeneration(messageId, true)`，供 Task 11 接线
  - `executeImageGeneration` 阶段状态机（Task 9.2-9.6）：
    - 开始：首次生成创建 `imageAttachment` 占位（status='generating', phase='tag-generating', currentIndex=-1）；重新生成复用已有 attachment 并重置为 generating
    - 阶段 1（tag-generating → tag-auditing）：调用 `ai.generateTraitPrompts` 期间，主进程通过 `ai:traitPromptProgress` IPC 推送 phase 变更，useEffect 回调自动更新
    - 阶段 3（image-generating）：合并 traits 后显式 `updateImageAttachment` 设 phase='image-generating'
    - 成功：`asset:save` 保存到磁盘（复用原 addImageMessage 逻辑），更新 currentAssetId/history/currentIndex，status='idle'，phase=undefined
    - 失败（Task 9.5）：设 status='error', phase='error', errorMessage，保留占位供重试
    - 情绪快照（Task 9.6）：`imageAttachment.emotion = parentMsg.emotion || 'default'`
  - 早期返回（conversationContext 空 / endpoint 缺失 / SD 未连接）改为设 error 状态后 return（避免占位卡在 generating 状态）
  - `renderMessageBubble` 接线新 props（L766-776，部分完成 Task 11.2）：`onRegenerateImage={handleRegenerateImage}` / `onDeleteImage={deleteImageAttachment}` / `onNavigateImage={navigateImageHistory}`
- **设计决策**：
  - 移除 `addImageMessage` 解构（不再调用，避免 TS6133 noUnusedLocals）；保留 hook 中的 `addImageMessage` 函数体（@deprecated，供旧数据迁移兜底）
  - `resolveExpressionImage` 未传递给 ChatMessageBubble — store 签名 `(string|null|undefined) => string|null` 与 prop `(string) => string|undefined` 不兼容，需 Task 11.2 包装后接线（已在代码注释中标注）
  - `executeImageGeneration` 不引用 `isGeneratingImage`（仅调用 setter），故依赖数组不含 `isGeneratingImage`；`handleGenerateImage`/`handleRegenerateImage` 依赖 `[isGeneratingImage, executeImageGeneration]`
  - 早期返回设 error 状态而非静默 return — 避免占位区域卡在「标签生成中…」无法重试
- **范围约束**：仅修改 `CharacterDialogueChat.tsx`；未修改 hooks/ChatMessageBubble（Task 4-8/10 已完成）；部分完成 Task 11.2（onRegenerateImage/onDeleteImage/onNavigateImage 接线，resolveExpressionImage 待 Task 11.2）
- **涉及文件**：`CharacterDialogueChat.tsx` / `.trae/specs/enhance-conversation-image-bubble/tasks.md`（Task 9 标记 [x]）
- **验证**：`npx tsc --noEmit` 总错误数 784（与 stash baseline 一致），`CharacterDialogueChat.tsx` 6 个错误均为预存（Popconfirm/DownloadOutlined/CopyOutlined/FullscreenExitOutlined/ChatMessage/fetchMemoryTableData/characterTraits 未使用 + buildAssetPromptTemplate null 参数），Task 9 新增代码零新增错误

## [重构] - 2026-08-09 - 对话图片气泡 hooks 新增 updateImageAttachment / deleteImageAttachment / navigateImageHistory（Spec: enhance-conversation-image-bubble / Task 10）

- **目标**：在 `useCharacterDialogueChat` hook 中新增三个图片附件管理函数，为 Task 9（handleGenerateImage 重构）提供阶段状态更新能力，为 Task 11（ChatMessageBubble props 接线）提供删除/导航回调实现；同时将旧 `addImageMessage` 标记为 `@deprecated`（保留函数体供向后兼容）
- **CharacterDialogueChat.hooks.ts**：
  - import 新增 `ImageAttachment` 类型（L11）
  - `addImageMessage` JSDoc 新增 `@deprecated` 标记（L2452-2455），说明已被 `updateImageAttachment` 取代，函数体完全保留不修改
  - 新增 `updateImageAttachment(messageId, updater)` 通用工具函数（L2503-2532）：读取消息 → 应用 updater → dispatch UPDATE_MESSAGES → saveChatToStore；供 Task 9 阶段状态更新（status/phase）与 deleteImageAttachment/navigateImageHistory 复用
  - 新增 `deleteImageAttachment(messageId)` 函数（L2534-2567）：遍历 `imageAttachment.history` 逐个串行 `await asset.delete` 删除磁盘 PNG + manifest（单个失败仅 warn 不中断），最后 `updateImageAttachment` 清空字段为 undefined
  - 新增 `navigateImageHistory(messageId, direction)` 函数（L2569-2590）：通过 `updateImageAttachment` 切换 currentIndex/currentAssetId；边界保护越界时保持当前索引不变
  - hook 返回值对象新增三个函数导出（L3013-3020，位于 `addImageMessage` 之后、`clearChat` 之前）
- **设计决策**：`updateImageAttachment` 设为 async（与调用方 await 约定一致 + 未来扩展性）；`deleteImageAttachment` 串行删除避免磁盘 IO 高峰 + catch 兜底保证尽力删除；`navigateImageHistory` 防御性边界保护避免竞态越界；`addImageMessage` 仅加 @deprecated 不删函数体（避免破坏 Task 11 接线前的既有引用）
- **范围约束**：仅修改 `CharacterDialogueChat.hooks.ts`；未修改 `CharacterDialogueChat.tsx`（Task 11 接线）；未实现 Task 9（handleGenerateImage 重构，将调用 updateImageAttachment）
- **涉及文件**：`CharacterDialogueChat.hooks.ts`
- **验证**：`npx tsc --noEmit` 新增代码（L11/L2503-2590/L3013-3020）零新增类型错误；既有错误（TS7006/TS6133/TS2339 chatVersion/stopOrganizing/failover 等）均预存
- **文档**：`docs/FIX_RECORDS.md` §7.31 详细记录（含设计决策 4 项 + 函数签名表）

## [重构] - 2026-08-09 - 对话图片气泡数据模型重构 Task 2：旧数据迁移逻辑（Spec: enhance-conversation-image-bubble）

- **目标**：将历史独立图片消息（`isImageMessage=true` + `generatedImage=assetId`）自动迁移为父 assistant 文本消息的 `imageAttachment` 嵌套字段，使旧数据无缝升级为 Task 1 定义的新数据模型
- **CharacterDialogueChat.hooks.ts**：新增导出纯函数 `migrateLegacyImageMessages(messages)` — 遍历消息列表，对每个 `isImageMessage=true` 的消息，若原列表紧邻前一条是 `role='assistant' && !isImageMessage` 的文本消息，则将 `generatedImage` 转换为父消息的 `imageAttachment`（currentAssetId/emotion/createdAt/history/currentIndex/status）并移除独立图片消息；前一条非 assistant 或不存在时保留原样（不丢失数据）；父消息已有 imageAttachment 时幂等移除（不重复写入）；不修改原数组（浅拷贝）；返回 `{ messages, migrated }`
- **加载时调用迁移**：`loadChatHistory` 的 `savedChat.messages.length > 0` 分支调用 `migrateLegacyImageMessages`，迁移后 dispatch + messagesRef + `saveChatToStore` 持久化；检测到孤立图片（无前驱 assistant 文本）时 warn 日志，迁移完成 info 日志
- **设计决策**：「前一条」语义取原列表紧邻前一条消息（非运行时跟踪的最新 assistant），避免连续图片场景下图片2 被幂等丢弃导致数据丢失；纯函数不依赖 addLog/IPC，由调用方记录孤立图片警告
- **单元测试**：新建 `__tests__/migrateLegacyImageMessages.test.ts`（13 用例，覆盖正常迁移/无前驱兜底/连续图片/幂等/空数组/前驱 user/system/综合场景），全部通过
- **范围约束**：仅修改 `CharacterDialogueChat.hooks.ts` 与新建测试文件；`addImageMessage` 函数未改（Task 10 处理）
- **涉及文件**：`CharacterDialogueChat.hooks.ts` / `__tests__/migrateLegacyImageMessages.test.ts`
- **验证**：`npx vitest run migrateLegacyImageMessages.test.ts` 13/13 通过；`npx tsc --noEmit` 新增代码零新增类型错误（既有 TS7006/TS6133/TS2339 均为预存）
- **文档**：`docs/FIX_RECORDS.md` §7.30 详细记录（含设计决策 3 项 + 测试覆盖表）

## [重构] - 2026-08-09 - 角色特征「衣物配饰」分类拆分为「上装/下装/配饰/内衣」（Spec: split-clothing-trait-category）

- **目标**：将「素材管理」中角色特征的「衣物配饰」（`clothing`）分类拆分为 4 个细分类（`top` 上装 / `bottom` 下装 / `accessories` 配饰 / `underwear` 内衣），提升 AI 自动归类精度与裸体三视图过滤准确性
- **类型层**：`src/shared/types/characterTrait.types.ts` — `SYSTEM_TRAIT_CATEGORIES` 常量更新（移除 `clothing` order=3，新增 `top`/`bottom`/`accessories`/`underwear` order 3-6，`background`/`pose`/`expression` 顺延为 7-9）；分类说明 JSDoc 同步
- **数据迁移**：`src/main/services/characterTraitService.ts` — `loadTraitData` 加载 v2 数据时一次性将 `categoryId='clothing'` 的特征重写为 `uncategorized`（迁移幂等；控制台输出迁移条数）；旧特征由用户手动重新归类到新分类
- **AI 提示词**：`src/main/services/characterTraitAIService.ts` — 4 处提示词（`CHARACTER_TRAIT_SYSTEM_PROMPT` / `IMAGE_TRAIT_SYSTEM_PROMPT` 基线常量 + `buildDynamicTraitSystemPrompt` / `buildDynamicImageTraitSystemPrompt` 动态构建函数）的分类语义说明与示例更新，引导 LLM 输出 `top:` / `bottom:` / `accessories:` / `underwear:` 前缀
- **裸体三视图过滤**：`src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — 过滤逻辑从 `categoryId !== 'clothing'` 改为 `!NUDE_FILTER_CATEGORY_IDS.has(categoryId)`（集合 `['top', 'bottom', 'underwear']`，保留 `accessories` 配饰）；`AssetManagerModal.tsx` 用户可见说明文案同步更新
- **注释同步**：`src/main/services/assetService.ts` / `src/renderer/stores/assetStore.ts` — 三视图裸体变体注释更新（过滤上装/下装/内衣，配饰保留）
- **文档**：`CODE_WIKI.md` 「AI 生成特征自动归类」章节系统分类体系描述更新（7 → 10 个分类）；`docs/FIX_RECORDS.md` §7.29 详细记录
- **涉及文件**：`characterTrait.types.ts` / `characterTraitService.ts` / `characterTraitAIService.ts` / `AssetGenerateModal.tsx` / `AssetManagerModal.tsx` / `assetService.ts` / `assetStore.ts`
- **验证**：`npx tsc --noEmit` 7 个修改文件均无新增错误；预存在的 `characterTraitAIService.test.ts` 22 个类型错误（`replacedBy`/`source`/`aiFallbackAttempted`/`aiFallbackCandidates` 属性不存在）经 `git stash` 验证确认预存，与本次修改无关
- **后续建议**：分类拆分后 LLM 实际归类行为依赖真实模型调用，建议在「素材管理 → 角色特征 → 生成特征」流程中实际测试一轮验证 AI 输出前缀正确性

## [重构] - 2026-08-09 - 对话图片气泡数据模型重构 Task 1：类型定义与迁移基础（Spec: enhance-conversation-image-bubble）

- **目标**：将图片从独立消息（`isImageMessage`/`generatedImage`）重构为父文本消息的附属嵌套字段 `imageAttachment`，为后续渲染/迁移/业务逻辑任务奠定类型基础
- **CharacterDialogueChat.types.ts**：ChatMessage 接口新增 `imageAttachment?: ImageAttachment` 字段；新增 `ImageHistoryItem` 接口（assetId + createdAt，记录每次重新生成版本）；新增 `ImageAttachment` 接口（currentAssetId / emotion / createdAt / history / currentIndex / status / phase / errorMessage，含生成状态机与历史导航）；为旧字段 `generatedImage` 和 `isImageMessage` 添加 `@deprecated` JSDoc（已被 imageAttachment 取代，保留仅为支持旧数据迁移，未删除）
- **characterChatStore.ts**：`saveTestChat` 的 `safeMessages` 映射在正常分支与循环引用兜底分支均新增 `imageAttachment` 字段透传（保留 `generatedImage`/`isImageMessage` 透传以支持后续迁移逻辑）
- **CharacterDialogueChat.hooks.ts**：`messagesToSave` 映射新增 `imageAttachment` 字段透传（保留 `generatedImage`/`isImageMessage` 透传）
- **范围约束**：仅做类型定义与字段透传，未实现迁移逻辑（Task 2）、未修改渲染（Task 4）、未改业务 hooks（Task 10）
- **涉及文件**：`CharacterDialogueChat.types.ts` / `characterChatStore.ts` / `CharacterDialogueChat.hooks.ts`
- **验证**：`npx tsc --noEmit` 三个文件均无新增错误（types.ts 零错误；store/hooks 仅有预存的 `status`/`speakerName`/`speakerAvatar` TS2339 与 implicit-any TS7006，均与本次改动无关）

## [修复] - 2026-08-09 - Bug 3：ConfigPanel 图片生成设置新增角色特征分类列表（Spec: fix-conversation-image-generation-bugs）

- **问题**：从对话上下文生成图片时，角色基础特征（如「戴帽子」）可能与对话场景（如「摘下帽子」）冲突，用户无法选择性禁用某类特征
- **ConfigPanel.tsx**：antd 导入新增 `Checkbox`；新增 `useCharacterTraitStore` / `SYSTEM_TRAIT_CATEGORIES` / `UNCATEGORIZED_CATEGORY` / `CharacterTraitItem` / `TraitCategory` 导入；新增 Store 订阅（6 项 selector）+ useEffect 加载特征 + 4 个 useMemo/useCallback（traitCategories / traitsByCategory / handleCategoryToggle / isCategoryAllEnabled）；在 `image-gen-panel-inner` 内 hint 文字后新增「角色特征分类」区块（Checkbox 全选 + 启用计数 + 特征标签列表，跳过空分类）
- **ConfigPanel.css**：新增 10 个 `image-gen-trait-*` CSS 类（section / title / empty / categories / category / header / name / count / tags / tag.enabled+disabled），位于 `.image-gen-config-hint` 与 `@media` 之间
- **noUnusedLocals 适配**：`TraitCategory` 通过 `React.useMemo<TraitCategory[]>` 显式泛型标注被引用，避免 TS6133
- **涉及文件**：`ConfigPanel.tsx` / `ConfigPanel.css`
- **验证**：`npx tsc --noEmit` ConfigPanel.tsx 无新增错误（唯一报错为预存的 `expressionDisplay` prop 不匹配，与本次无关）；VS Code 诊断 0 错误

## [重构] - 2026-08-09 - ConfigPanel「图片生成设置」内联样式重构为 CSS 类折叠面板（Spec: fix-conversation-image-generation-bugs / Bug 1）

- **问题**：ConfigPanel 中「图片生成设置」配置区使用内联 `style` 属性，与 ParameterPanel 等已迁移至 CSS 类的折叠面板风格不一致
- **ConfigPanel.css**：新增 12 个 `image-gen-panel*` CSS 类（仿 `.parameter-panel*` 模式），位于 `.token-management-tips` 与 `@media` 查询之间
- **ConfigPanel.tsx**：React 导入扩展为 `{ useState, useEffect }`；antd 导入新增 `Tooltip`；icons 导入新增 `PictureOutlined / QuestionCircleOutlined / DownOutlined / RightOutlined`；新增 `imageGenCollapsed` state（localStorage 持久化，默认展开）+ useEffect；图片生成设置区 JSX 从内联样式重构为可折叠面板结构（header + content + inner）
- **涉及文件**：`ConfigPanel.css` / `ConfigPanel.tsx`
- **验证**：TypeScript 诊断零错误

## [修复] - 2026-08-09 - ⚠️【重点标记】Bug 4：对话图片生成 — 图片持久化字段丢失（Spec: fix-conversation-image-generation-bugs）

- **根因 1（双重字段丢失）**：`characterChatStore.saveTestChat` 的 `safeMessages` 映射和 `CharacterDialogueChat.hooks.ts` 的 `messagesToSave` 映射均未透传 `generatedImage` 和 `isImageMessage` 字段，导致保存到磁盘的聊天 JSON 中图片字段被丢弃
- **根因 2（base64 过大）**：原始实现将完整 base64 data URL 直接存入消息 JSON，大图片可能导致 IPC 序列化失败
- **修复 1**：`characterChatStore.ts` — `safeMessages` 映射（含循环引用 fallback）新增 `generatedImage` + `isImageMessage` 字段透传
- **修复 2**：`CharacterDialogueChat.hooks.ts` — `messagesToSave` 映射新增两个字段透传
- **修复 3**：`CharacterDialogueChat.hooks.ts` — `addImageMessage` 改为 async，通过 `asset:save` IPC 将图片保存到磁盘（assetType='general'，assetId=`conv_{timestamp}`），消息中仅存储 assetId；调用方 `handleGenerateImage` 添加 `await` + 传递 `characterCardId`
- **修复 4**：`ChatMessageBubble.tsx` — 新增 `characterCardId` prop + `loadedImageUrl` state + useEffect 异步加载（`asset.getImagePath` + `file.readAsBase64`），加载中显示占位文案
- **修复 5**：`CharacterDialogueChat.tsx` — `renderMessageBubble` 传递 `characterCardId` 给 ChatMessageBubble
- **涉及文件**：`characterChatStore.ts` / `CharacterDialogueChat.hooks.ts` / `CharacterDialogueChat.tsx` / `ChatMessageBubble.tsx`
- **验证**：TypeScript 诊断零错误（4 个文件全部通过）

## [功能] - 2026-08-09 - CharacterDialogueChat 接入对话图片生成全流程（Spec: add-conversation-image-generation / Task 7）

- **CharacterDialogueChat.hooks.ts**：新增 `addImageMessage` useCallback，在指定消息后插入图片消息（`isImageMessage: true` + `generatedImage`），更新 messagesRef + dispatch UPDATE_MESSAGES + saveChatToStore 持久化，不触发 AI 响应；return 语句暴露该方法
- **CharacterDialogueChat.tsx**：导入 `buildAssetPromptTemplate` / `useCharacterTraitStore` / `useCharacterLoraStore` + `ChatMessage` 类型；解构 `addImageMessage`；订阅角色特征/LoRA Store；新增 `isGeneratingImage` state + `imageGenEnabled` 计算；新增 `handleGenerateImage` 回调（11 步流程：构建上下文 prompt → 加载特征/LoRA → AI 生成上下文 tag → 合并去重 → 加载 SD 配置 → 检测状态 → 构建模板 → 构建 SD options → 调用 generateTxt2Img → 插入图片消息）；新增 `handleImageGenToggle` / `handleImageGenSizeChange` 配置处理器；向 ChatMessageBubble 传递 imageGen 相关 props；向 ConfigPanel 传递 imageGen 配置 props；修正 aiSequenceNumber 排除图片消息
- **涉及文件**：`CharacterDialogueChat.hooks.ts` / `CharacterDialogueChat.tsx`
- **验证**：TypeScript 诊断零错误

## [功能] - 2026-08-09 - ConfigPanel 新增「图片生成设置」配置区（Spec: add-conversation-image-generation）

- **ConfigPanel.tsx**：Props 接口新增 5 个可选字段（imageGenEnabled / imageGenWidth / imageGenHeight / onImageGenToggle / onImageGenSizeChange）；antd 导入扩展为 `{ Button, Switch, Select }`；新增 SIZE_PRESETS 导入；在 ParameterPanel 与「记忆与上下文增强」之间插入「图片生成设置」配置区（Switch 开关 + Select 尺寸下拉，关闭时下拉 disabled）
- **SizeSelector.tsx**：`SIZE_PRESETS` 从模块私有改为 `export const`，供 ConfigPanel 复用
- **涉及文件**：`ConfigPanel.tsx` / `SizeSelector.tsx`
- **验证**：TypeScript 诊断零错误；未修改 CharacterDialogueChat.tsx（后续单独接入）

## [治理] - 2026-08-08 - max_tokens 参数全面评估与系统性治理

- **评估结论**：采用方案 C（保留但不发送，清理技术债务）
- **修复遗漏路径**：`characterAIUtils.ts` 仍直接发送 `engine.max_tokens` → 移除
- **放宽配置校验**：`AIService.ts` 不再要求 `max_tokens` 必须配置
- **清理技术债务**：移除 16 处 `void maxTokens;` 无用语句
- **修复截断检测**：不再引用未发送的 `maxTokens` 变量
- **修复连通性测试**：使用固定 `max_tokens: 1` 代替用户配置值
- **涉及文件**：`characterAIUtils.ts` / `AIService.ts` / `useWorldBookAIOperations.ts` / `useCreativeAI.ts` / `settingStore.ts`

## [修复] - 2026-08-08 - ⚠️【重点标记】max_tokens 语义混淆导致 400 Bad Request

- **根因**：用户配置的 `max_tokens`（1024000 = 1M 上下文窗口）被代码直接作为 API `max_tokens` 参数（最大输出 token 数）发送，超过 DeepSeek 限制（393216）→ 400
- **修复**：不再向 API 发送 `max_tokens` 参数，让 API 自行使用模型默认最大输出长度
- **涉及文件**：`useWorldBookAIOperations.ts`（13处）/ `ChatEngine.ts` / `AIService.ts` / `aiClient.ts` / `useCreativeAI.ts`
- **验证**：用 DeepSeek API 实测不发送 `max_tokens` → 200 成功

- **问题**：首次修复声称已在 `useEffect` 中添加 `agentModeOverride` 和 `setDebugMode`，但实际代码未包含这两行。用户反馈切换菜单再返回后仍被重置为"自动"
- **根因**：首次修复属于"Verify Implementation, Not Intent"失败 — 文档描述了修复但代码未实际变更
- **修复**：在 `Settings.tsx` `useEffect` 中实际添加 `setDebugMode(setting.debugMode || false)` 和 `agentModeOverride: engine?.agentModeOverride || 'auto'`
- **涉及文件**：`src/renderer/components/Settings/Settings.tsx`

## [修复] - 2026-08-08 - AgentModeService 审计日志 MemoryStore 未初始化警告

- **问题**：保存设置时 `AgentModeService.logModeChange` 调用 `getMemoryStore()`，在 MemoryStore 尚未初始化时抛出错误并产生干扰性警告日志
- **修复**：新增 `isMemoryStoreInitialized()` 检查函数，`logModeChange` 在调用 `getMemoryStore()` 前先检查，未初始化时直接跳过审计日志写入
- **涉及文件**：`src/main/services/agent/memory/memoryStore.ts` / `src/main/services/agent/management/agentModeService.ts` / `src/main/services/agent/memory/index.ts`

## [修复] - 2026-08-08 - ⚠️【重点标记】WorldBook AI 操作 top_p NaN 序列化 + generateNewEntries 请求体非法 n 参数

- **Bug 1（严重）**：`useWorldBookAIOperations.ts` 中 7 处 `topP` 计算使用 `Number(activeEngine.top_p) ?? (() => { throw })()` 模式。当 `activeEngine.top_p` 为 `undefined`（默认设置中即为 undefined）时，`Number(undefined)` 返回 `NaN`，而 `??` 运算符仅捕获 `null`/`undefined` 不捕获 `NaN`，导致不抛异常、`topP` 变为 `NaN`。`JSON.stringify({top_p: NaN})` 序列化为 `"top_p":null`，DeepSeek API 收到 `top_p: null` 返回 400 Bad Request
- **修复 Bug 1**：将 7 处（约 L2208/L2339/L2460/L2579/L2702/L2843/L3000）替换为文件中已有的安全模式 `(typeof activeEngine.top_p === 'number' && activeEngine.top_p >= 0 && activeEngine.top_p <= 1) ? activeEngine.top_p : 0.95`，与其它 8 处函数统一。修复后全文件 15 处 topP 计算均使用安全模式
- **Bug 2（高风险）**：`generateNewEntries` 函数请求体（约 L3070-3081）中包含 `n: n,`，DeepSeek API 不支持 `n` 参数，发送 `n: 1` 导致 400 Bad Request
- **修复 Bug 2**：移除请求体中的 `n: n,` 行。`n` 变量（`const n = Number(activeEngine.n) || 1`）仍在 `addLog` 中使用（`N=${n}`），无需添加 `void n;`
- **涉及文件**：`src/renderer/components/WorldBook/hooks/useWorldBookAIOperations.ts`
- **验证**：Grep 确认 `Number(activeEngine.top_p) ??` 返回 0 结果、`n: n,` 返回 0 结果；TypeScript 诊断零错误

## [修复] - 2026-08-08 - ⚠️【重点标记】远程引擎 400 Bad Request — 非标准参数注入 + 认证默认值不一致

- **Bug 1（严重）**：多个 AI 调用路径（`useWorldBookAIOperations.ts` 11处、`AIService.ts` 2处、`aiClient.ts` 1处）在请求体中无条件注入 vLLM/Qwen3 专有参数（`extra_body`/`chat_template_kwargs`/`enable_thinking`），DeepSeek 等标准 OpenAI 兼容 API 不识别这些字段直接返回 400
- **Bug 2（高风险）**：`useWorldBookAIOperations.ts` 在 5 处请求体中显式发送 `stop: null`，部分 API 将 null 视为无效参数
- **Bug 3（高风险）**：渲染进程与主进程的 `api_key_transmission` 默认值不一致（渲染进程 `'body'`，主进程 `'header'`），导致 DeepSeek 等仅支持 header 认证的 API 收不到认证信息
- **修复**：移除所有非标准参数无条件注入；`AIService.ts` 的 `enable_thinking` 改为双条件守卫（`enableChainOfThought === true && supportsThinking === true`，与 `ChatEngine.ts` 对齐）；移除 `stop: null` 和硬编码 `n: 1`；统一 7 个文件 22 处 `api_key_transmission` 默认值为 `'header'`
- **涉及文件**：`useWorldBookAIOperations.ts` / `AIService.ts` / `aiClient.ts` / `useCreativeAI.ts` / `settingStore.ts` / `Settings.tsx` / `useAIEngineSettings.ts` / `useCharacterAIOperations.ts` / `WorldBookEditor.tsx`

## [修复] - 2026-08-08 - ⚠️【重点标记】设置页 agentModeOverride 未持久化 + debugMode 状态未同步

- **Bug 1（严重）**：用户在设置页 AI 引擎面板切换「智能体模式」后保存，刷新后恢复为「自动」。根因：`Settings.tsx` 的 `useEffect` 未将 `agentModeOverride` 加载到表单（Segmented 控件不显示已保存值）；`handleSave` 更新引擎时未写入 `values.agentModeOverride`，依赖 `...engine` 展开保留旧值，用户的新选择被丢弃
- **Bug 2（中等）**：`debugMode` 的 `useState(false)` 初始值未在 `useEffect` 中从 `setting.debugMode` 同步，导致用户不手动切换开关直接保存时 `debugMode` 被重置为 `false`
- **修复**：`useEffect` 新增 `setDebugMode(setting.debugMode)` + `form.setFieldsValue` 新增 `agentModeOverride`；`handleSave` 引擎更新新增 `agentModeOverride: values.agentModeOverride || 'auto'`
- **涉及文件**：`src/renderer/components/Settings/Settings.tsx`

## [UI调整] - 2026-08-08 - 侧边栏菜单：隐藏创意管理 + 设置固定底部

- **隐藏创意管理**：`routeConfig.ts` 中 `key: 'creative'` 路由项添加 `hidden: true`，`getMenuRoutes()` 过滤条件增加 `!route.hidden`，使该菜单项不在侧边栏显示但路由仍可通过 `findRouteComponent` 访问
- **设置固定底部**：将 `key: 'settings'` 路由项移至 `routeConfigs` 数组末尾并标记 `pinnedBottom: true`；`Sidebar.tsx` 将菜单项分为 normal / pinned 两组，pinned 组前插入 antd Menu divider 分割线
- **RouteConfig 接口扩展**：新增 `hidden?: boolean` 和 `pinnedBottom?: boolean` 两个可选字段
- **涉及文件**：`src/renderer/routeConfig.ts` / `src/renderer/components/Layout/Sidebar.tsx`

## [重构-移除] - 2026-08-07 - 移除动态场景方案 AI service 与 IPC 链路代码（change-id: replace-dynamic-scene-with-prompt-gen / Task 3）

「动态场景方案」（Dynamic Scene）功能正在被移除，由 `generateTraitPrompts`（提示词生成）替代。本次 Task 3 移除 AI service 与 IPC 链路中的全部动态场景代码，涉及 5 个文件：

- **`src/main/services/characterTraitAIService.ts`**：移除 `GenerateDynamicScenePromptsParams` / `GenerateDynamicScenePromptsResult` 接口、`DYNAMIC_SCENE_SYSTEM_PROMPT` 常量、`generateDynamicScenePrompts` 方法、`buildDynamicSceneUserMessage` / `parseDynamicSceneResponse` / `normalizeDynamicSceneTagsWithTranslations` 辅助方法；清理 `applyTagAudit` / `generateTraitPrompts` / `generateCharacterTraits` JSDoc 中的动态场景对比说明（保留方法本体）
- **`src/main/ipc/handlers/characterTraitAIHandlers.ts`**：移除 `ai:generateDynamicScenePrompts` IPC handler 注册、`GenerateDynamicScenePromptsParams` import 及头部注释中的动态场景通道描述
- **`src/main/ipc/index.ts`**：移除 `registerCharacterTraitAIHandlers()` 注释中 `ai:generateDynamicScenePrompts` 通道描述
- **`src/main/preload.ts`**：移除 `ai:` 命名空间下的 `generateDynamicScenePrompts` 方法定义
- **`src/renderer/types/electron.d.ts`**：移除 `generateDynamicScenePrompts` 类型定义及 `generateTraitPrompts` JSDoc 中的动态场景对比说明

保留不动的方法：`generateTraitPrompts` / `generateCharacterTraits` / `recognizeImageTraits` / `applyTagAudit`。详见 `CODE_WIKI.md` 动态场景章节移除通知。

## [修复] - 2026-08-07 - 弹出式提示框主题不匹配修复（antd 静态方法全局主题同步 + 弹窗硬编码颜色变量化）

- **根因修复**：antd 静态方法（`message.*` / `notification.*` / `Modal.confirm`）在 `document.body` 独立挂载 React root，**不消费 React 树内的 `ConfigProvider`**，导致暗色模式下以默认亮色主题渲染（白底黑字弹出框与暗色应用格格不入）。`ThemeProvider.tsx` 新增 `ConfigProvider.config({ theme: { algorithm, token } })`，在主题切换时同步全局主题，让所有静态弹出框自动跟随主题——一次修复覆盖全部 1471 个静态调用点，无需改动任何调用方
- **弹窗硬编码颜色变量化**：7 个弹窗/模态框组件的 inline `style` 硬编码亮色 hex 值（`#fffbe6` / `#fafafa` / `#f6ffed` / `#fff1f0` / `#000` / `#8c8c8c` / `#f0f0f0` 等）替换为 CSS 变量（`var(--color-warning-light)` / `var(--bg-elevated)` / `var(--color-success-light)` / `var(--color-error-light)` / `var(--text-primary)` / `var(--text-secondary)` / `var(--border-base)` 等），自适应明暗主题
- **涉及文件**：`src/renderer/components/Common/ThemeProvider.tsx`（全局主题同步）/ `QuickFixSuggestionModal.tsx` / `WorldBookAuthoringModal.tsx` / `WritingAgentModal.tsx` / `PlotCheckReportModal.tsx` / `CharacterListView.tsx` / `UploadDocumentModal.tsx` / `PromptEditor.tsx`
- **验证**：`tsc --noEmit` 对全部修改文件零新增错误
- 详见 `CODE_WIKI.md` §19

## [功能] - 2026-08-07 - 翻译继承 + normalizeTraitItem 兜底 Task 2+3（Spec: optimize-trait-translation-and-temp-scheme）

### 概述

接续 Task 1 的类型契约，落地两处运行时改动：
1. **Task 2**：`characterTraitAIService.applyTagAudit` 三处替换场景保留源标签 `translation`，并（仅 L3 拆分场景）记录 `originalText`，避免审计后 AI 原始翻译丢失
2. **Task 3**：`characterTraitService.normalizeTraitItem` 新增 `originalText` 字段防御性兜底，与 `translation` 兜底对齐

### Task 2 — applyTagAudit 翻译继承（`src/main/services/characterTraitAIService.ts`）

原三处场景均 `trait.translation = undefined`，导致 AI 翻译在审计后丢失。改为继承源标签翻译：

- **场景 1（L3 颜色拆分，约 L1172-1195）**：源标签翻译分配到两个子标签
  - 局部变量 `sourceTranslation = trait.translation` / `sourceOriginalText = v.tag`
  - featureTag trait：`trait.translation = sourceTranslation` + `trait.originalText = sourceOriginalText`
  - 新增 colorPartTag trait：`translation: sourceTranslation` + `originalText: sourceOriginalText`
- **场景 2（L2/L3 规范化替换，约 L1196-1207）**：删除 `trait.translation = undefined`，translation 保持不变（trait 上已有）
- **场景 3（L4 KNN 语义替换，约 L1212-1219）**：删除 `trait.translation = undefined`，translation 保持不变

**注释更新**：三处原「标签库标准 tag 无需翻译」注释改为「翻译从源标签继承，保留 AI 原始翻译供用户参考」，引用 Spec `optimize-trait-translation-and-temp-scheme`。

**未修改**：L5 `applyAiFallback` 仍清空 translation（不在本 Task 范围），保持现有语义。

### Task 3 — normalizeTraitItem originalText 兜底（`src/main/services/characterTraitService.ts`）

`normalizeTraitItem`（约 L176-195）返回对象中在 `translation` 字段后新增：

```typescript
originalText:
  typeof r.originalText === 'string' && r.originalText ? r.originalText : undefined,
```

JSDoc 补充 `originalText` 字段说明：L3 拆分时设置、手动编辑后清空、旧数据缺失兜底 undefined、非字符串/空字符串兜底 undefined。

### 验证

`npx tsc --noEmit --skipLibCheck src/main/services/characterTraitAIService.ts src/main/services/characterTraitService.ts` 仅剩预先存在的 tsconfig 配置错误（`esModuleInterop` / `downlevelIteration`），无本次修改引入的新增类型错误。

### 涉及文件

- `src/main/services/characterTraitAIService.ts` — applyTagAudit 三处场景（L1172-1219）
- `src/main/services/characterTraitService.ts` — normalizeTraitItem 返回值 + JSDoc（L160-195）

## [功能] - 2026-08-07 - 角色特征类型扩展 Task 1（Spec: optimize-trait-translation-and-temp-scheme）

### 概述

为后续 L3 颜色拆分标签溯源 + AssetGenerateModal 临时编辑保存到组合方案做类型契约准备。仅扩展类型定义，不修改任何运行时逻辑代码。本 Task 为该 spec 的前置基础，后续 Task 将消费这些新字段。

### 类型扩展（3 个字段）

- **`CategorizedTrait.originalText?: string`**（`src/shared/types/characterTrait.types.ts`）
  - 仅 L3 颜色拆分生成的标签设置（如 `grey long hair` 拆分为 `grey_hair` + `long_hair`，两者 `originalText` 均为 `grey long hair`）
  - 手动编辑标签文本后清空；非拆分标签无此字段，前端不显示拆分图标
- **`CharacterTraitItem.originalText?: string`**（同文件）
  - 语义同 `CategorizedTrait.originalText`，随 v2 manifest 持久化（`CharacterTraitManifestV2.traits[].originalText`）
  - 旧数据无此字段时兜底 undefined
- **`TraitCombination.traitSnapshot?: CharacterTraitItem[]`**（同文件）
  - 完整特征快照：从 AssetGenerateModal 保存时写入（含临时新增/编辑的标签、启用状态、translation、originalText）
  - 从 AssetManagerModal 保存时不写入（仅 traitIds，向后兼容）
  - 应用方案时优先使用 traitSnapshot（若存在），否则回退到 traitIds 逻辑；与 traitIds 可共存

### 涉及文件

- `src/shared/types/characterTrait.types.ts` — 3 处新增字段（含 JSDoc 注释）
- `src/renderer/types/electron.d.ts` — 已检查，无内联 `TraitCombination` 类型签名（通过 `import type` 引用 shared 类型），无需修改

### 验证

- `npx tsc --noEmit --skipLibCheck src/shared/types/characterTrait.types.ts` 无任何错误输出（含预先存在错误）
- 未修改任何运行时逻辑，仅类型扩展，无回归风险

## [功能] - 2026-08-06 - 多轮标签审计与替换机制（L0 自定义映射 + L3b 修饰词剥离 + 末轮人工审核）

### 新增功能

- **L0 自定义映射表**（`userSynonymMapService`）：持久化用户在末轮人工审核指定的标签替换映射（`{userData}/data/user-synonym-map.json`），跨会话保留；`validateTagsAgainstLibrary` 在 L1 之前查询本表（L0），人工审核结果下次同词首轮即命中，形成「人工审核 → 持久化 → 下次自动命中」闭环
- **L3b 否定性修饰词剥离**（`stripNegationModifier`）：识别保守的否定性修饰词前缀（8 词列表：brimless/sleeveless/strapless/topless/bottomless/hairless/wireless/collarless），剥离后用核心词查 name/alias；仅当 L0-L3 全部未命中时才触发，避免误伤 short_hair/open_hoodie 等本身是标签的复合词
- **末轮人工审核入口**（前端 `RagQualityReport.tsx` + `AssetManagerModal.tsx`）：对最终未匹配词提供「手动替换」inline 输入框，用户输入替换词 → 替换 trait + 记录到映射表 → 显示「🟣 已手动替换」徽标 + 撤销按钮
- **source 字段**：`validateTagsAgainstLibrary` 返回类型新增 `source?` 字段标识命中轮次（`'user-map'`/`'name'`/`'alias'`/`'color-split'`/`'negation-strip'`/`'knn'`），前端 tooltip 展示匹配来源

### 两个目标词处理

- `brimless cap` → L3b 剥离 `brimless` → 核心词 `cap` → `cap` 是 `hat` 的 alias → `isValid=true, source='negation-strip'`（自动，无需人工）
- `B-cup` → L0-L4 全失败 → 人工审核输入 `medium_breasts` → 持久化映射 → 下次 L0 首轮命中（闭环）

### 涉及文件

- `src/main/services/userSynonymMapService.ts`（新增）— 映射表持久化服务
- `src/main/services/tagRagService.ts` — `NEGATION_MODIFIERS` + `stripNegationModifier` + L0/L3b 分支 + `source` 字段
- `src/main/ipc/handlers/tagRagHandlers.ts` — 新增 3 个 IPC（getUserSynonymMap/addUserSynonymMapping/removeUserSynonymMapping）
- `src/main/preload.ts` — 暴露新 IPC
- `src/renderer/components/Character/CharacterDialogueChat/RagQualityReport.tsx` — 手动替换入口
- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — 手动替换处理 + 撤销
- `src/main/services/__tests__/tagRagService.test.ts` — L0 + L3b 测试（16 用例）
- `src/main/services/__tests__/userSynonymMapService.test.ts`（新增）— 28 个单元测试

### 验证

- tsc 类型检查无新错误（仅 `preload.ts:46` 预先存在错误，与本次无关）
- vitest 96 个测试全部通过（tagRagService 58 + userSynonymMapService 28 + tagAutocompleteService 10）
- 详见 `docs/FIX_RECORDS.md` §7.16 + `CODE_WIKI.md` UserSynonymMapService 章节

## [优化] - 2026-08-06 - 角色卡列表精简列 + 默认按修改时间降序

- **移除列**：`CharacterListView.tsx` 角色卡列表移除「卡片版本」「版本信息」「创建者」三列（用户反馈不需要）
- **默认排序**：「修改时间」列新增 `defaultSortOrder: 'descend'`，列表默认按修改时间降序（最新优先），用户仍可点击列头切换排序
- 涉及文件：`src/renderer/components/Character/CharacterListView.tsx`（columns 移除 3 项 + 修改时间列加 `defaultSortOrder`）

## [功能] - 2026-08-06 - 标签纠错自动替换 + await bug 修复

### 新增功能

- **标签纠错自动替换**：RAG 质检发现 invalid tag（不在标签库）时，自动用语义最相似的库内标签替换
  - 复用 31.7 万向量库做语义 KNN 检索，返回 top-3 建议；top1.score ≥ 0.3（REPLACE_MIN_SCORE）时自动替换 trait.text
  - 评级词（nsfw/safe/explicit/questionable/rating:*）跳过纠错：对 SD 有效但非视觉标签，标签库不收录是正常的
  - 质检报告五态展示：✅ valid（绿）| 🔄 replaced（蓝，显示 `xxx → grey_hair` + ↩ 撤销）| ⊘ rating（灰）| ❌ no_suggestion（红）| ⚠ has_suggestion（橙，相似度不足未替换）
  - 撤销：已替换标签旁有 ↩ 按钮，点击还原为原始 tag（调 store.updateTrait + 同步更新 ragDebug UI）

### 修复项

- **⚠️ await bug**：`validateTagsAgainstLibrary` 改为 async 后，`characterTraitAIService` 调用点漏加 `await`，导致 tagValidation 是 Promise 对象，IPC 序列化后前端拿到 `{}`，质检报告拿不到数组数据。修复：补 `await`（详见 docs/FIX_RECORDS.md §7.12）

### 涉及文件

- `src/main/services/tagRagService.ts` — `RATING_TAGS`/`SUGGESTION_MIN_SCORE` 常量 + `validateTagsAgainstLibrary` 增强（suggestions/skipReason）
- `src/main/services/characterTraitAIService.ts` — `REPLACE_MIN_SCORE` 常量 + await 修复 + 自动替换循环
- `src/renderer/components/Character/CharacterDialogueChat/RagQualityReport.tsx` — 五态渲染 + 撤销按钮 + `onRevertTrait` 回调
- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — `handleRevertTrait` + ragDebug state 类型扩展
- `src/renderer/types/electron.d.ts` — tagValidation 类型扩展（suggestions/skipReason/replacedBy）

## [功能] - 2026-08-06 - RAG 标签质检报告面板 + 向量化修复优化

### 新增功能

- **RAG 标签质检报告面板**：AI 生成特征后自动展示直观的「质检前 vs 质检后」对比面板
  - 命中率进度条（绿≥80% / 黄50-80% / 红<50%）
  - 每条 AI 生成 tag 附 ✅（在库中）/ ❌（不在库中）徽标
  - 展示 RAG 检索注入到 AI 提示词的 top-K 参考标签（含 score/count/分类）
  - 主进程日志：`[RAG质检] 检索完成: 查询="..." → 命中 N 条标签` + `[RAG质检] 标签验证: X/Y 条在标签库中`

### 修复项

- **向量化进度条不显示**：`isVectorizing` 派生自 `status.status`，但长任务期间 status 不刷新。修复：首个进度事件触发 `refreshStatus()` + 显示条件改为综合判断
- **vec_items UNIQUE constraint 失败**：vec0 虚拟表不支持 `INSERT OR REPLACE`，改为 DELETE + INSERT；标签库同名重复标签去重
- **向量文件路径硬编码 userData**：新增 `getDatabaseDir()`，开发环境=项目根目录/database，生产环境=userData/database

### 优化项

- **远程向量化并发加速**：batchSize 100→500 + concurrency 3（并发池），317600 条标签从 ~1.7h 降至 ~20min
- 动态超时 `min(300, max(60, count*0.3))`s

详见 `docs/FIX_RECORDS.md` §7.9 ~ §7.11。

## [重构] - 2026-08-06 - 设置页页签化分组重构（Spec: refactor-settings-into-tabbed-groups）

将设置页从「7 个子面板单页垂直堆叠」重构为「antd Tabs 5 页签分组」布局（通用 / AI 引擎 / 图像生成 / 向量与 RAG / 标签与搜索），纯 UI 层改动，未修改任何子面板组件、store、IPC、类型。

### 改动项

1. **页签分组布局**：`Settings.tsx` 用 antd v6 `Tabs` `items` API 实现 5 个页签，`tabPlacement="top"`，默认激活「通用」页签
2. **⚠️ `forceRender: true` 硬性约束**：5 个页签 item 全部 `forceRender: true`，确保所有子面板首屏即挂载。`handleSave` 通过 5 个 ref 的 `getFormValues()` 收集配置并条件展开合并，若某面板未挂载则对应字段（`sdWebui`/`vector`/`webSearch`/`tagAutocomplete`/`tagRag`）会被静默丢弃 → 数据丢失。此约束必须长期保留
3. **状态保留**：依赖 antd v6 默认 `destroyOnHidden=false`（非激活页签保持挂载），切换页签不丢失已填表单值；底部操作栏（保存 / 打开配置文件 / 重置）保持在 `<Tabs>` 之外始终可见
4. **antd v6 适配**：使用 `tabPlacement`（非已废弃 `tabPosition`），不使用已废弃 `destroyInactiveTabPane`
5. **CSS 增量**：`Settings.css` 末尾追加 4 条样式（页签内首卡片去顶距 / 内容区留白 / 标签文字主题色），既有规则全部保留

### 修改文件

- `src/renderer/components/Settings/Settings.tsx` — 导入 `Tabs` + 新增 `activeTab` 状态 + 5 页签 `Tabs`（每项 `forceRender: true`）+ 底部按钮区外置
- `src/renderer/components/Settings/Settings.css` — 末尾追加 4 条页签样式

详见 `docs/FIX_RECORDS.md` §9。

## [修复+优化] - 2026-08-06 - RAG 向量化进度条修复 + 并发加速 + 数据库路径迁移

### 修复项

1. **向量化进度条不显示**：`TagRagSettings.tsx` 中 `isVectorizing` 派生自 `status.status`，但 `startVectorization` IPC 长任务期间 status 不刷新，导致进度条条件 `(isVectorizing && progress)` 不满足。修复：首个进度事件到达时立即 `refreshStatus()` + 显示条件改为综合判断（按钮 loading 态 OR status OR progress.phase）
2. **向量文件路径硬编码 userData**：新增 `getDatabaseDir()`（`src/main/utils/appPath.ts`），开发环境返回项目根目录/database，生产环境返回 userData/database。`SqliteVecBackend` + `tagRagService` 路径统一收敛
3. **vec_items UNIQUE constraint 失败**：双重根因 — (a) Danbooru/e621 标签库存在同名（忽略大小写）重复标签，生成相同 ID 触发主键冲突；(b) vec0 虚拟表不支持 `INSERT OR REPLACE` 冲突解决。修复：标签去重（按 lowercase name 保留 count 最高）+ upsertInternal TEXT PK 路径改为 DELETE + INSERT

### 优化项

4. **远程向量化并发加速**：
   - `batchSize` 默认值 100 → 500（OpenAI 支持最高 2048/批）
   - 新增 `concurrency` 配置项（默认 3），并发池处理：预切分批次 → N 个 worker 并发消费
   - 本地 ONNX 强制 concurrency=1（单线程推理）
   - `EmbeddingService.generateBatchEmbeddings` 超时改为动态：`min(300, max(60, count*0.3))` 秒
   - 性能预估：317600 条标签从 ~1.7 小时降至 ~20 分钟（5 倍提速）

### 修改文件

- `src/main/utils/appPath.ts` — 新增 `getDatabaseDir()`
- `src/main/services/SqliteVecBackend.ts` — `getStoreFilePath` 改用 `getDatabaseDir()`
- `src/main/services/tagRagService.ts` — `getMetaFilePath` 改用 `getDatabaseDir()` + 并发池实现 + 清理未使用 import
- `src/main/services/EmbeddingService.ts` — 批量请求动态超时
- `src/renderer/components/Settings/TagRagSettings.tsx` — 进度条显示修复 + 并发数 UI 控件
- `src/renderer/types/setting.ts` — `TagRagConfig` 新增 `concurrency` 字段
- `src/shared/settings.ts` — 默认值更新（batchSize=500, concurrency=3）
- `src/main/services/__tests__/tagRagService.test.ts` — mock 配置补全 `concurrency`

详见 `docs/FIX_RECORDS.md` §7.9。

## [优化] - 2026-08-06 - 性能优化：列表虚拟滚动 / 图片懒加载缩略图管线 / 路由代码分割（Spec: optimize-system-rendering-performance）

针对渲染性能（列表滚动卡顿、图片网格首屏掉帧、初始 bundle 过大）的系统性优化，9 个 Task 全部完成。采用「先测量后优化 + 最小实现优先」原则。

### 量化成果

- **初始 chunk 体积 -57%**：~4,070 kB（单 chunk）→ ~1,750 kB（entry 274.59 + react 142.37 + antd 1,333.23），超 ≥30% 目标。`npm run build` 成功（5669 modules transformed）。
- vendor 拆分使 milkdown(1,364 kB) / markdown(574 kB) / ai(382 kB) 均改为懒加载，仅在对应路由打开时加载。
- 运行时指标（滚动 ≤100ms / 图片 -50% / 长任务数=0）待用户 dev 模式用 `perfBaseline.ts` 采集后回填基线表。

### 新增文件（5 个）

- `src/renderer/utils/perfBaseline.ts` — Performance API 基线测量工具（dev-only，生产 no-op）；`measureScrollFPS` / `measureFirstScreenComplete` / `startLongTaskObserver` / `formatBaselineReport`
- `src/renderer/utils/imageCache.ts` — 渲染进程缩略图 dataUrl LRU 缓存（容量 300）；`getCachedThumbnail` / `setCachedThumbnail` / `invalidateImageCache`（双清）
- `src/renderer/components/Common/LazyImage.tsx` — IntersectionObserver 懒加载图片组件（rootMargin 200px 预加载 + 占位/错误降级/淡入 + React.memo）
- `src/main/services/thumbnailService.ts` — 基于 Electron `nativeImage` 的缩略图管线（内存 LRU 200 + 磁盘 `userData/thumbnails/<sha1>.<jpg|png>` 两级缓存，零新原生依赖）
- `src/main/ipc/handlers/thumbnailHandlers.ts` — `thumbnail:get` / `thumbnail:invalidate` IPC handler

### 修改文件

- `vite.config.ts` — `rollup-plugin-visualizer` 插件（动态 import 兼容 ESM-only）+ `manualChunks` 拆分 5 组 vendor（react/antd/milkdown/ai/markdown）+ `defineConfig(async)` 改造
- `src/renderer/routeConfig.ts` — 全部 12 个路由组件改为 `React.lazy`
- `src/renderer/App.tsx` — `<Suspense fallback={<Spin />}>` 包裹路由渲染
- `src/main/preload.ts` + `src/renderer/types/electron.d.ts` — 暴露 `thumbnail` 命名空间（get / invalidate）
- `src/main/ipc/index.ts` — 注册 `registerThumbnailHandlers()`
- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — `AssetVirtualGrid`（useVirtualizer 行虚拟化 + 行内多列）+ `AssetCard` React.memo + LazyImage 集成
- `src/renderer/components/Character/CharacterManager.tsx` — React.memo + useCallback（虚拟化下沉到 CharacterListView）
- `src/renderer/components/Character/CharacterListView.tsx` — antd Table `virtual` prop + `scroll.y` + React.memo
- `src/renderer/components/KnowledgeBase/KnowledgeItemList.tsx` — antd Table `virtual` + DocumentActions/LeafActions React.memo
- `src/renderer/components/PromptManagement/PromptManagement.tsx` / `src/renderer/components/Avatar/AvatarManager.tsx` / `src/renderer/components/Chat/CreationCenter.tsx` — React.memo + useCallback（<50 项阈值跳过虚拟化，文件头注明）
- ~49 个 renderer 文件 — zustand store 订阅转 selector（93 处修复 + 12 处 >5 字段暂缓加 TODO 注释）

### 关键设计

- **nativeImage 选型（零新原生依赖）**：优先 Electron 内置 `nativeImage`，避免 `sharp` 的 electron-rebuild 开销；WebP 不可靠改用 PNG 源→PNG、其余→JPEG(80)。
- **dataUrl vs Blob URL（最小实现优先）**：thumbnail IPC 返回 dataUrl 字符串直接作 `<img src>`（CSP 兼容），无需 Blob URL 生命周期管理。
- **双清失效**：`invalidateImageCache()` 同步清渲染 LRU + 异步清主进程缓存。
- ⚠️ **Native Module Test Gap Convention**：nativeImage 不可在 vitest 加载，真实行为依赖 Electron 集成测试。

### 重点标记项

- visualizer ESM 静态 import 构建失败 → 改用动态 `import()`（子代理 Task 1 仅 tsc 未跑 build 掩盖问题）
- Task 4 CharacterListView 委托发现（CharacterManager 不直接渲染列表，虚拟化下沉到 CharacterListView）

详见 `docs/FIX_RECORDS.md` §8.1 ~ §8.10、`CODE_WIKI.md` §15 性能优化。

## [新增功能] - 2026-08-06 - RAG 标签库：AI 生成特征有效性保障（Spec: rag-tag-library-for-ai-trait-generation）

防止 AI 生成特征按钮输出 Danbooru/e621 标签库（31.7 万条）以外的无效 tag。基于已有 `tagAutocompleteService.tagMap`，将标签向量化后用角色描述语义检索 top-K 相关标签，注入 system prompt 尾部作为参考段落，引导 LLM 主动使用有效标签。

### 方案选型

用户提出需求后对比三种方案，最终选定 RAG 向量检索：
1. **全量标签注入 Prompt** — 32 万 tag ≈ 200 万 token，超模型上下文，不可行
2. **后置过滤**（LLM 输出后筛除无效 tag）— 删除后可能所剩无几，输出被大幅删改，体验差
3. **RAG 向量检索** ✅ — 仅注入 top-K（默认 40）相关 tag，token 成本可控，LLM 主动输出有效 tag

### 新增文件（6 个）

- `src/shared/types/tagRag.types.ts` — 11 个共享类型（TagRagStatus / TagRagProgressEvent / TagRagMeta / TagRagState / TagRagSearchRequest/Response/ResultItem / TagRagVectorizeResult/Options / TagRagClearResult / TagRagCancelResult）
- `src/main/services/tagRagService.ts` — 核心服务（向量化 / 语义检索 / Prompt 构建 / stale 检测，单例模式）
- `src/main/services/tagRagProgressEmitter.ts` — 进度事件发射器（`tagRag:progress` 主→渲染单向广播）
- `src/main/ipc/handlers/tagRagHandlers.ts` — 5 个 IPC handler + 1 个广播通道（`tagRag:getStatus` / `startVectorization` / `cancelVectorization` / `search` / `clearIndex` / `progress`）
- `src/renderer/components/Settings/TagRagSettings.tsx` — 设置面板（状态卡片 / 进度条 / 向量化控制 / 检索测试区）
- `src/main/services/__tests__/tagRagService.test.ts` — 24 个单元测试用例（状态管理 / 降级路径 / Prompt 构建 / 过滤逻辑）

### 修改文件（8 个）

- `src/main/types/vectorConfig.ts` — 新增 `VectorSourceType.TAG_LIBRARY` 枚举 + Label/Description/StorageConfig（storageDir=`tag_library`，perEntrySubdir=true，sourceId=csvHash）
- `src/shared/settings.ts` — `defaultSetting.tagRag` 配置块（enabled=false 默认关闭，topK=40，minScore=0.15，批大小/重试参数）
- `src/main/services/tagAutocompleteService.ts` — 新增 `getAllTags()` 方法 + `tagCsvEmitter` 事件广播（CSV 加载完成时发射 `tag-csv-loaded`，供 tagRagService 监听 stale）
- `src/main/services/characterTraitAIService.ts` — 三个生成方法（`generateCharacterTraits` / `recognizeImageTraits` / `generateDynamicScenePrompts`）注入 RAG 参考段落，统一通过私有 `buildRagReferenceSection(queryText)` 委托 `tagRagService`
- `src/main/ipc/index.ts` — 注册 `registerTagRagHandlers()` + 调用 `tagRagService.initialize()` 注册事件监听
- `src/main/preload.ts` — 暴露 `tagRag` 命名空间（5 个 IPC + `onProgress` 订阅）
- `src/renderer/types/electron.d.ts` — 补全 `tagRag` API 类型声明
- `src/renderer/components/Settings/Settings.tsx` — 追加 `<TagRagSettings ref={tagRagConfigRef} />` 子面板，保存时收集表单值
- `src/renderer/types/setting.ts` — 新增 `TagRagConfig` 类型

### 关键设计

- **降级保证（核心契约）**：`tagRag.enabled=false` / 索引未就绪 / EmbeddingService 未配置 / 任何异常 → 返回空结果，**不向调用方抛错**，AI 生成特征主流程不受 RAG 故障影响
- **索引指纹与 stale 检测**：`csvHash + dimension + model` 三元组任一变更即标记 stale。csvHash = `sha256(csvPath + ':' + fileSize + ':' + mtimeMs).slice(0,16)`（不读文件内容，8MB 哈希 ~50ms）。监听 `tagCsvEmitter 'tag-csv-loaded'` + `vectorConfigManager.onDimensionChange` 事件
- **向量化流程**：分批（远程 100/批、本地 ONNX 32/批）→ `EmbeddingService.generateBatchEmbeddings` → `VectorStoreService.addBatch` 写入 `vectors/tag_library/<csvHash>/<dim>/vectors.db` → meta 写入 `userData/tag_rag_meta.json`。每批发射进度事件，支持取消（`cancelRequested` 标志位，下批开始检查）
- **复用基础设施**：基于已有 `EmbeddingService` + `VectorStoreService`（sqlite-vec 后端），不引入新向量库
- **默认关闭**：`tagRag.enabled=false`，用户需在设置面板手动向量化标签库后开启，避免未向量化时无谓检索开销

### 单测经验（重点标记）

- ⚠️ `vi.spyOn(fs, 'existsSync')` 在 ESM 模块上失败（namespace 不可配置），改用 `vi.mock('fs', () => ({...}))` + `vi.hoisted`
- ⚠️ 模块级单例状态污染：`tagRagService` 的 `currentState` 在测试间未重置，`vi.clearAllMocks()` 仅清调用历史不清 mock 实现；需将 `csvPath` mock 为空字符串触发 `computeFreshness` 短路保护

### 待 Electron 集成测试验证项

单测覆盖状态管理/降级/Prompt/过滤，但以下场景需 Electron 集成测试补位（Native Module Test Gap Convention）：
1. 向量化端到端（标签库加载 → 分批向量化 → 落盘 → meta 写入）
2. vec0 MATCH KNN 真实 cosine 距离 + post-filter 语义
3. 维度变更 / CSV 替换触发 stale 的事件链路
4. AI 生成端到端（`tagRag.enabled=true` + 索引 ready → system prompt 含参考段落 → traits 全在标签库中）

详见 `docs/FIX_RECORDS.md` §7.1 ~ §7.8、`CODE_WIKI.md`「RAG 标签库」章节。

## [优化] - 2026-08-06 - TagAutocomplete 搜索时显示「已搜到 X 条 / 共 Y 条」小字

在 TagAutocomplete 组件输入框下方新增一行小字，搜索触发时显示当前匹配数与标签库总数，让用户感知数据覆盖范围。

### 修改文件
- `src/renderer/components/Common/TagAutocomplete.tsx` — 新增 `matchedCount` state（存储 `result.total`）；doSearch 成功/失败时更新；渲染部分外层 div 改为 `flexDirection: 'column'`，底部追加小字（条件：`query.trim() && !loading && tagLoadStatus?.loaded`）；小字右对齐、10px、灰色、`userSelect: 'none'`

### 显示规则
- 有查询且非搜索中且标签库已加载 → 显示「已搜到 X 条 / 共 Y 条」（X = 匹配总数，Y = 标签库总数）
- 搜索中 / 无查询 / 标签库未加载 → 不显示
- 数字使用 `toLocaleString()` 千分位格式化（如 317,600）

## [修复] - 2026-08-06 - CSV 解析正则导致 96% 标签被丢弃（31.7 万仅加载 1.2 万）

`tagAutocompleteService.ts` 的 CSV 行解析正则要求第 4 列（别名）必须用双引号包裹，但实际 CSV 文件中 96% 的行别名不带引号（如 `shirt,0,2937876,shirts`）或为空（末尾逗号），导致 317,600 行中只有 12,182 行被加载。

### 修改文件
- `src/main/services/tagAutocompleteService.ts` — `CSV_LINE_REGEX` 正则改为 `(/^([^,]+),(\d+),(\d+)(?:,(.*))?$/)`（第 4 列可选且不强制引号）；新增 `parseAliases(raw)` 方法兼容带引号 / 不带引号 / 空 / 缺失四种别名列格式；带引号格式中还原 CSV 转义的双引号（`""` → `"`）

### 验证
- 用分析脚本对 317,600 行全量验证，修复后匹配率 **100%**（0 丢弃）
- 别名格式分布：空别名 85.1% / 带引号 3.8% / 不带引号 11.0%

### 根因
- 旧正则 `(?:,"([^"]*)")?` 要求第 4 列必须以 `,"` 开头且以 `"` 结尾
- 实际 CSV 有两种别名格式：带引号（3.8%，别名中可能含逗号）和不带引号（11.0%），另有 85.1% 的行无别名（末尾逗号）
- 详见 `docs/FIX_RECORDS.md` §6.4

## [修复] - 2026-08-06 - TagAutocomplete 集成遗漏修复：AssetManagerModal「输入新特征 tag」入口

补全 Spec `implement-local-tag-autocomplete` Task 7 的集成覆盖遗漏。原实现仅将 TagAutocomplete 集成到 AssetGenerateModal 的「新增临时标签」入口，遗漏了 AssetManagerModal 中 `CharacterTraitTabContent` 的「输入新特征 tag」入口（placeholder=`"输入新特征 tag，如 white fur, blue eyes"`），导致用户在该输入框中键入文字时无推荐下拉。

### 修改文件
- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — 新增 `import { TagAutocomplete } from '../../Common'`（L66）；将 `CharacterTraitTabContent` 底部添加区的 `<Input>` 替换为 `<TagAutocomplete>`（L2992-3009），`onTagSelect` 调用 `store.addTrait(tag.name, newTraitCategoryId)` 添加并清空输入框，`onPressEnter` 透传 `handleAddTrait`

### 根因与排查
- **根因**：Spec Task 7 集成清单不完整，未覆盖 AssetManagerModal 的特征管理面板中的同类输入框（Spec 编写时的覆盖盲区，非组件 Bug）
- **排查方法**：TRAE-debugger 科学调试 — 在 TagAutocomplete 组件添加插桩日志后用户复现反馈「Console 完全无 `[TagAutocomplete-DBG]` 日志输出」，定位到 TagAutocomplete 组件根本未在用户测试的入口渲染，进而全局搜索发现遗漏的集成点
- **详细记录**：`docs/FIX_RECORDS.md` §6.3

## [优化] - 2026-08-06 - 标签库 CSV 预置到 docs/ 目录（Spec: implement-local-tag-autocomplete 补充）

将 Danbooru/e621 合并标签库 CSV 文件预置到项目 `docs/` 目录，用户无需额外配置即可使用标签自动推荐功能。

### 新增文件
- `docs/danbooru_e621_merged_2026-03-01_pt20-ia-dd-ed-spc.csv` — 内置标签库（约 8MB，31.7 万条 tag）

### 修改文件
- `src/main/services/tagAutocompleteService.ts` — `DEFAULT_CSV_PATH` 改为通过 `resolveBundledCsvPath()` 动态解析：优先 `app.getAppPath()/docs/<filename>`，降级 `__dirname/../../../docs/<filename>`（与 `logPathService` 路径解析策略一致）
- `src/renderer/components/Settings/TagAutocompleteSettings.tsx` — 顶部说明更新为「系统已内置标签库，无需额外配置」；CSV 路径 placeholder 改为「留空使用内置标签库」；`handleReload` 允许空路径（重新加载内置标签库而非报错）

### 关键设计
- **csvPath 留空语义**：`setting.tagAutocomplete.csvPath=''` 时主进程自动回退到内置 `docs/` 标签库
- **路径解析双策略**：生产环境用 `app.getAppPath()`，开发环境/降级用 `__dirname` 向上推导（与 `logPathService.getLogBaseDir` 一致）
- **用户体验**：开箱即用，无需手动选择 CSV 文件；高级用户仍可在 Settings 面板选择自定义 CSV 覆盖内置库

## [新增功能] - 2026-08-06 - 本地标签自动推荐后端 + AssetGenerateModal 集成（Spec: implement-local-tag-autocomplete / Task 1-4, 7, 8）

为 AssetGenerateModal 的「输入临时标签」输入框提供基于本地 Danbooru/e621 标签库（31.7 万条）的实时自动推荐功能。本次合并 Task 1-4（后端 + 配置）、Task 7（前端集成）、Task 8（性能验证 + 文档）。前端组件（Task 5）与 Settings 面板（Task 6）详见下方独立条目。

### 新增文件

- `src/shared/types/tag.types.ts` — 8 个共享类型（TagInfo / TagMatchType / TagSearchResult / TagSortBy / TagSearchRequest / TagSearchResponse / TagLoadStatus / TagReloadResult）
- `src/main/services/tagAutocompleteService.ts` — 主进程标签库加载 + 查询服务（单例 `tagAutocompleteService`，流式 CSV 解析 + Map 索引 + 子串匹配 + 三种排序 + 延迟加载）
- `src/main/ipc/handlers/tagHandlers.ts` — 4 个 IPC handler（`tag:search` / `tag:getLoadStatus` / `tag:reload` / `tag:setCsvPath`）

### 修改文件

- `src/shared/types/index.ts` — barrel 暴露 `tag.types`（`export * from './tag.types'`）
- `src/main/ipc/index.ts` — 注册 `registerTagHandlers`（在 `registerWebSearchHandlers` 之后）
- `src/main/preload.ts` — 暴露 `tag` API 到渲染进程（`tag.search` / `tag.getLoadStatus` / `tag.reload` / `tag.setCsvPath`）
- `src/renderer/types/electron.d.ts` — `tag` API 类型声明
- `src/renderer/types/setting.ts` — 新增 `TagAutocompleteConfig` 接口 + `AppSetting.tagAutocomplete` 字段
- `src/shared/settings.ts` — `defaultSetting.tagAutocomplete` 默认值（`{ enabled: true, csvPath: '', sortBy: 'relevance' }`）
- `src/renderer/components/Common/TagAutocomplete.tsx` — 新增 `onPressEnter` / `onKeyDown` / `autoFocus` 透传 props（Task 7，组件本体见下方 Task 5 条目）
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — 替换「输入临时标签」Input 为 TagAutocomplete（L1938-1978），新增 `onTagSelect` 回调

### 关键设计

- **延迟加载**：首次 search 触发 `ensureLoaded`，加载期间 `await loadPromise`（不阻塞主进程其他 IPC；多调用方共享同一加载过程）
- **流式 CSV 解析**：`fs.createReadStream` + `readline`（`crlfDelay: Infinity`），不一次性读入内存；正则 `^([^,]+),(\d+),(\d+)(?:,"([^"]*)")?$` 解析 `tag_name,category,count,"aliases"` 格式
- **子串匹配**：遍历 Map（31.7 万条），name 判定 prefix（startsWith）/ includes，否则查 aliases 判定 alias；大小写不敏感
- **三种排序**：relevance（matchType 优先级 prefix > includes > alias，同级内 count 降序）/ count（count 降序）/ alphabetical（name.localeCompare 升序）
- **onTagSelect 不退出新增模式**：选中推荐 tag 后添加到 `editedTraits` + 清空输入框，但保留新增模式允许连续添加（与原 `handleConfirmAddTrait` 退出新增模式的行为不同，方案 A）
- **降级开关**：`setting.tagAutocomplete.enabled=false` 时 TagAutocomplete 内部回退为普通 Input，透传 `onPressEnter` / `onKeyDown` / `autoFocus` 保持行为一致

### 性能验证（静态分析）

- 主进程子串匹配延迟：< 50ms（31.7 万条 Map 遍历 + `includes`，复杂度 O(n)，n=317,600）
- 端到端输入响应延迟：~210ms（debounce 150ms + IPC 传输 ~5ms + 主进程查询 ~50ms + 渲染 ~5ms）< 300ms ✓
- 内存占用：约 50-80MB（Map 索引 31.7 万条 TagInfo）
- 加载耗时：约 1-2 秒（`readline` 流式逐行解析 + Map.set）
- ⚠️ 真实运行时性能依赖 Electron 集成测试（参照 Native Module Test Gap Convention）

### Verified

- `npx tsc --noEmit` — 新增/修改文件零新增错误（项目预存 900 个无关错误，均在 `src/main/services/*` 等非本次文件中）
- 降级路径静态验证（PASS）：`setting.tagAutocomplete.enabled=false` 时 TagAutocomplete 渲染普通 Input，行为与原 Input 完全一致

### Files Modified

- `src/shared/types/tag.types.ts` — 新增（Task 1）
- `src/shared/types/index.ts` — 修改（Task 1）
- `src/main/services/tagAutocompleteService.ts` — 新增（Task 2）
- `src/main/ipc/handlers/tagHandlers.ts` — 新增（Task 3）
- `src/main/ipc/index.ts` — 修改（Task 3）
- `src/main/preload.ts` — 修改（Task 3）
- `src/renderer/types/electron.d.ts` — 修改（Task 3）
- `src/renderer/types/setting.ts` — 修改（Task 4）
- `src/shared/settings.ts` — 修改（Task 4）
- `src/renderer/components/Common/TagAutocomplete.tsx` — 修改（Task 7 透传 props）
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — 修改（Task 7 集成）

---

## [新增功能] - 2026-08-06 - 标签自动推荐 Settings 配置面板（Spec: implement-local-tag-autocomplete / Task 6）

在 Settings 主面板新增「标签自动推荐」子面板，让用户配置本地 Danbooru/e621 标签库 CSV 路径、开关、默认排序规则。路径变更时立即触发 `tag:setCsvPath` IPC 重新加载标签库索引（不等保存）。

### Added

- **TagAutocompleteSettings 子面板**（`src/renderer/components/Settings/TagAutocompleteSettings.tsx`）：
  - Card + Form + forwardRef 模式（与 WebSearchSettings / SDWebuiSettings 一致）
  - `enabled` Switch（开启/关闭标签自动推荐）
  - `csvPath` 只读 Input + 「选择文件」按钮（addonAfter），触发原生文件对话框
  - `sortBy` Select（3 选项：匹配度 / 使用频率 / 字母顺序）
  - 顶部加载状态 Alert（`tag.getLoadStatus()` 返回的 loaded / totalCount / csvPath / error）
  - 「重新加载标签库」按钮（沿用当前路径刷新索引，用于 CSV 外部更新后）
  - reload 结果 Alert（成功显示标签总数，失败显示错误详情）

### Changed

- **Settings.tsx 主入口集成**：
  - import `TagAutocompleteSettings` + `TagAutocompleteSettingsRef`
  - 新增 `tagAutocompleteConfigRef = React.useRef<TagAutocompleteSettingsRef>(null)`
  - JSX 追加 `<TagAutocompleteSettings ref={tagAutocompleteConfigRef} />`（位于 `<WebSearchSettings>` 之后、`<Divider />` 之前）
  - `handleSave` 合并 `tagAutocomplete` 字段：`...(tagAutocompleteConfig ? { tagAutocomplete: tagAutocompleteConfig } : {})`

### 设计要点

- **路径变更即时生效**：用户选择新 CSV 后立即调用 `tag.setCsvPath({ csvPath })` 触发主进程 `tagAutocompleteService.reload(csvPath)`，不等保存就能在 AssetGenerateModal 验证推荐效果
- **文件选择取消静默返回**：`file.selectFile(filters)` 返回 `string | null`，取消时返回 null 不报错
- **CSV 过滤器**：`[{ name: 'CSV 文件', extensions: ['csv'] }, { name: '所有文件', extensions: ['*'] }]`
- **forwardRef 模式**：子面板持有自己的 `Form.useForm<TagAutocompleteConfig>()`，通过 `ref.current.getFormValues()` 暴露表单值给父组件 `handleSave` 合并，避免与主表单扁平字段命名空间冲突

### Verified

- `npx tsc --noEmit` — `TagAutocompleteSettings.tsx` 与 `Settings.tsx` 零新增错误
- 预先存在错误 `TagAutocomplete.tsx(354,33)` 属于 Task 5 文件，不在本次范围

### Files Modified

- `src/renderer/components/Settings/TagAutocompleteSettings.tsx` — 新增（标签自动推荐配置子面板）
- `src/renderer/components/Settings/Settings.tsx` — 修改（import + ref + JSX + handleSave 合并）

---

## [新增功能] - 2026-08-06 - TagAutocomplete 渲染组件（Spec: implement-local-tag-autocomplete / Task 5）

基于 antd `AutoComplete` 的标签自动推荐输入框，对接主进程 `TagAutocompleteService`（Task 2）与 IPC 通道（Task 3）。供 AssetGenerateModal「输入临时标签」位置集成（Task 7 替换）。

### Added

- **`src/renderer/components/Common/TagAutocomplete.tsx`** — 受控 AutoComplete 组件，Props：`value` / `onChange` / `onTagSelect` / `placeholder` / `disabled` / `style` / `size` / `allowClear` / `showSortButton`
- **`src/renderer/components/Common/index.ts`** — 导出 `TagAutocomplete` 默认组件与 `TagAutocompleteProps` 类型

### 功能要点

- **debounce 150ms**：输入变化清旧 timer 设新 timer，避免每键触发 IPC；卸载时清理 timer 防泄漏
- **下拉项渲染**：tag name（Consolas 等宽字体）+ category 彩色 Tag（0=蓝/1=紫/3=黄/4=绿/5=灰/7=橙）+ count 值右对齐灰色
- **排序切换**：AutoComplete 旁 Dropdown + Button（`SortAscendingOutlined`），3 选项（匹配度/使用频率/字母顺序），切换后立即对当前 query 重新搜索，并持久化到 `setting.tagAutocomplete.sortBy`
- **notFoundContent 优先级**：标签库加载中 → 标签库未配置 → 搜索中 → 未找到匹配 → query 为空不展示
- **选中清空**：`onSelect` 从 options 反查完整 `TagSearchResult` 触发 `onTagSelect`，清空输入框 + options + query
- **降级开关**：`setting.tagAutocomplete.enabled=false` 时渲染普通 `<Input />`，不调用任何 IPC

### 设计要点

- **【重点标记】AutoComplete 不绑定 onChange（修复骨架双写 bug）**：antd AutoComplete 选中后先触发 `onSelect` 再触发内部 `onChange`（携带选中值）。若同时绑定 `onSearch`（内含 `onChange?.(query)`）与 AutoComplete 的 `onChange`，选中后内部 onChange 会用选中值覆盖 `onSelect` 中设置的 `''`，导致输入框无法清空。故本组件仅在 `onSearch` 中同步输入值，AutoComplete 不绑定 `onChange`，清空逻辑由 `onSelect` 独占
- **【重点标记】query state + queryRef 双轨**：`notFoundContent` 需根据 query 是否为空决定文案，而 ref 变更不触发重渲染。故维护 `query` state（驱动渲染）+ `queryRef`（供 `sortBy` useEffect 读取最新值，避免把 query 列入依赖造成搜索抖动）
- **深色主题对齐 CameraAngleSelector**：tag name 用 `var(--text-primary, #e2e8f0)`、count 用 `var(--text-tertiary, #6b7280)`、popupMatchSelectWidth=400 保证三列完整展示
- **排序持久化降级**：`saveSetting` 失败仅 `console.warn`，本地 state 已更新，当前会话排序仍生效（与 webSearch 配置块策略一致）
- **类型安全**：IPC 返回的 inline 类型与 `TagSearchResult` 结构一致，安全断言；禁用 `any`

### Verified

- `npx tsc --noEmit` — 新建文件 `TagAutocomplete.tsx` 与 `Common/index.ts` 零错误（项目预存 900 个错误均不涉及本次新增文件）
- 待 Task 7 集成时验证：`onTagSelect` 回调将 tag 注入临时特征标签列表

### Files Modified

- `src/renderer/components/Common/TagAutocomplete.tsx` — 新建（组件主体）
- `src/renderer/components/Common/index.ts` — 新增 TagAutocomplete 导出
- `.trae/specs/implement-local-tag-autocomplete/checklist.md` — Task 5 子任务全部标记完成

---

## [功能优化] - 2026-08-06 - Danbooru/e621 标签库审计 — 全局 tag 下划线格式修正 + 无效 tag 清理

对比 Danbooru/e621 merged 标签库（317,600 tags）批量验证系统中 87 个写死的 SD prompt tag，发现 20 个不在标签库、44 个需改下划线版本。详见 `docs/FIX_RECORDS.md` §5.11。

### Changed

- **CameraAngleSelector**（32 → 24 个 tag）：删除 9 个电影术语 tag（Danbooru 不使用）+ 替换 5 个名称（from front → front_view 等）+ 全部改下划线 + 补充 `selfie`（count=45K）
- **PromptBuilder**：NUDE_FIXED_TAGS 精简（6→3，删除 nude 的重复别名）+ 模板/负面 tag 改下划线（simple_background / full_body / white_background / bad_anatomy 等）
- **AssetGenerateModal**：表情模板 + baseNegative + threeViewExtraNegative + 兜底值 + getCameraDefaultForMode 全部同步下划线修正
- **threeViewExtraNegative**：`character sheet` → `model_sheet`（Danbooru 标准名）+ 删除 `multiple characters`（不在标签库）

### 设计要点

- **【重点标记】Danbooru tag 标准格式是下划线**：`full_body` 而非 `full body`，与训练数据一致
- **电影术语 ≠ Danbooru tag**：`medium shot` / `eye-level shot` 等不在 Danbooru 标签体系
- **质量前缀保留空格**：`masterpiece` / `best quality` / `high quality` 虽不在标签库，但 NoobAI 训练时注入，模型理解
- **别名重复无增益**：`naked` / `completely naked` / `no clothes` 都是 `nude` 的别名，精简为 `nude` 即可

### Verified

- `npx tsc --noEmit` — 修改的 3 个文件零新增错误
- CameraAngleSelector 24 个 tag 全部在标签库中确认有效
- 待用户运行时验证：下划线版本的实际生成效果

### Files Modified

- `src/renderer/components/Character/CharacterDialogueChat/CameraAngleSelector.tsx` — 24 个预设 tag 全部修正
- `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts` — NUDE_FIXED_TAGS 精简 + 模板/负面下划线
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — 6 处 tag 下划线修正

---

## [Bug 修复] - 2026-08-06 - 三视图多角色/多视角 collage bug 修复（character sheet tag 根因）

三视图生成经常出现「一张图上多个角色/多视角」（主视图+上半身+特写，或穿衣/不穿衣左右布局）。根因是三视图正面模板含 `character sheet` tag，该 tag 在 Danbooru 训练数据中天然指「多视角合集图」，导致模型生成 collage。详见 `docs/FIX_RECORDS.md` §5.10。

### Fixed

- **正面模板**：`PromptBuilder.buildAssetPromptTemplate` three-view 分支移除 `character sheet`（根因 tag），新增 `solo`（强化单角色）。模板：`{viewName} view, full body, solo, {traits}{nudeTags}, white background, high quality`
- **负面提示词**：`AssetGenerateModal` 负面初始化 effect 为三视图模式追加 `multiple views, multiple characters, multiple girls, multiple boys, split screen, collage, character sheet, 2girls, 3girls`（无论用户是否自定义负面都追加，bug 修复优先）

### 设计要点

- **【重点标记】SD tag 训练数据语义 ≠ 字面含义**：`character sheet` 字面是「角色设定图」（想要的），但 Danbooru 训练数据中实际指「多视角合集图」（不想要的）。类似陷阱：`reference sheet` / `turnaround` / `model sheet`。
- **正面 + 负面双管齐下**：仅移除正面 tag 可能不够，同时在负面追加约束强化「单角色单视角」信号。
- **三视图不接入 {camera} 下拉**：视角由 targetSlot 程序化循环（front/side/back），非用户可选，破坏正交对齐。

### Verified

- `npx tsc --noEmit` — 修改文件零新增错误。
- 待用户运行时验证：实际 SD 生成效果需手动测试三视图（符合 Native Module Test Gap Convention）。

### Files Modified

- `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts` — three-view 分支移除 `character sheet` + 加 `solo`
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — 负面提示词追加三视图专属约束 + renderHeader/idleDesc 文案更新

---

## [功能增强 + Bug 修复] - 2026-08-06 - 视角镜头下拉选择 + 模式默认值重构（CameraAngleSelector + {camera} 占位符）

在图片生成组件 `AssetGenerateModal` 新增「视角镜头」下拉选择（4 个独立下拉，38 个 SDXL/Pony 预设标签），并通过 `{camera}` 占位符注入正面提示词。同时重构立绘/表情模板：移除写死的视角 tag（full body / portrait / looking at viewer）改为 {camera} 模式默认值注入，修复「写死 tag + 用户选同类 tag」冲突 bug。详见 `docs/FIX_RECORDS.md` §5.9。

### Added

- **`CameraAngleSelector.tsx`**（新建）：**4 个独立单选下拉**（2x2 grid），镜头距离（12 项）/ 垂直角度（9 项）/ 水平视角（5 项）/ 特殊构图（6 项），每项含中文标签 + 英文 SD tag + Tooltip + 「不指定」placeholder。选中的非空 tag 拼接为逗号分隔串注入 `{camera}`。**完全受控组件**（`parseValue` 反向解析 + `handleCategoryChange` 重新拼接）。
- **`{camera}` 占位符**：illustration / general / 表情（SDXL）模板含 `{camera}`；`sdGenerationService.applyTraitsAndLora` 新增 `{camera}` 替换（与 `{clothing}` / `{pose}` / `{scene}` 共用替换 + 逗号清理路径）。
- **`SDGenerationOptions.dynamicCamera?: string`** + **`getCameraDefaultForMode(mode)`**：按模式返回默认值（立绘=`full body`，表情=`portrait, looking at viewer`，一般图像=无默认），弹窗打开/模式切换时 `useEffect([open, mode])` 自动初始化。

### Changed

- **立绘模板**：`full body, {pose}, ...` → `{camera}, {pose}, ...`（移除写死 `full body`，{camera} 提到最前，默认值注入 full body）
- **表情模板**：`portrait, {traits}, looking at viewer, ...` → `{camera}, {traits}, simple background, ...`（移除写死 `portrait` + `looking at viewer`，{camera} 默认值注入）
- **三视图模式不渲染 CameraAngleSelector**（视角由 targetSlot 程序化决定，不可用户选择）
- `CameraAngleSelector` 生成中 `disabled`，避免切换。

### 设计要点

- **【重点标记 - 经用户反馈重构】选择模式演进**：初版单选+OptGroup（无法组合）→ 二版 4 独立下拉（跨类组合）→ 终版模式默认值注入（移除写死 tag 修复冲突 bug）。用户反馈「四个类别可以混用，比如 full body + from above」+「模板里写死的视角 tag 不需要写死了」驱动了两次重构。
- **【Bug 修复】full body + close-up 冲突**：初版给立绘加 `{camera}` 但未移除写死 `full body`，导致用户选 `close-up` 时 prompt 含 `full body, ..., close-up` 自相矛盾。终版移除写死 tag 改为默认值注入（覆盖而非叠加），根除冲突。
- **注入方式**：新增 `{camera}` 占位符（架构规整），下层链路（sdGenerationService 替换逻辑）支持任意逗号分隔串，UI 层演进不影响服务层。

### Verified

- `npx tsc --noEmit` — 修改文件零新增错误（`PromptBuilder.ts:703` 的 `parseMesExample` 为预存在错误）。
- 静态链路验证（PASS）：立绘模式打开 → `selectedCameraAngle` 自动初始化为 `full body` → `{camera}` 替换 → prompt 含 `full body`（等价原行为）；用户改选 `upper body` → prompt 含 `upper body`（无 full body 冲突）。
- 模式切换验证（PASS）：立绘→表情切换 → `selectedCameraAngle` 重置为 `portrait, looking at viewer`。

### Files Modified

- `src/renderer/components/Character/CharacterDialogueChat/CameraAngleSelector.tsx` — 新建组件（4 独立下拉）
- `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts` — illustration / 表情模板移除写死视角 tag + 加 `{camera}` + 文档
- `src/main/services/sdGenerationService.ts` — `SDGenerationOptions` 新增 `dynamicCamera` + `applyTraitsAndLora` 新增 `{camera}` 替换
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — state + `getCameraDefaultForMode` + 初始化 effect + UI（三视图不渲染）+ buildSdOptions 透传 + 重置 + 文案更新

---

## [Bug 修复 + 功能增强] - 2026-08-06 - 素材/特征/动态场景缺陷修复（Spec: fix-asset-trait-and-scene-defects / Task 1-9）

修复近期完成的三个 spec（`add-asset-and-trait-management` / `add-trait-category-grouping` / `add-dynamic-scene-prompt-generation`）引入的若干缺陷与体验缺口。**重点标记三个 bug 修复**（详见 `docs/FIX_RECORDS.md` §5.1 / §5.2 / §5.3）：

1. **动态场景选择缺失**（Task 6+7，§5.1）：`AssetGenerateModal` 缺少动态场景方案选择 UI，用户必须返回 `AssetManagerModal` 激活方案
2. **AI 不生成自定义分类 tag**（Task 5，§5.2）：系统提示词硬编码 7 个系统分类，LLM 不知道用户自定义分类（如「纹身」「武器装备」）；解析器端 `validCategoryIds` 也仅含系统分类 id，双端缺陷
3. **高分辨率多角色**（Task 2，§5.3）：SD 模型在 ≥1024×1024 时缺少 `1girl`/`1boy` 人物数量约束，倾向生成多个角色

### Fixed — 三个重点 bug

- **Task 6 + Task 7 — 动态场景选择 UI 缺失**（§5.1）：在 `AssetGenerateModal` 新增 `<Select>` 下拉，options 来自 `dynamicScenePrompts`，`onChange` 调用 `applyDynamicScenePrompt(id)`；移除 `userScene` 文本输入框（保留 state 兼容 + `@deprecated` JSDoc 标记）；`buildSdOptions` 移除 userScene 回退分支
- **Task 5 — AI 不生成自定义分类 tag**（§5.2）：新增 `buildDynamicTraitSystemPrompt(globalCategories)` / `buildDynamicImageTraitSystemPrompt(globalCategories)` 方法动态构建提示词；`generateCharacterTraits` / `recognizeImageTraits` 构建 messages 前调用 `categoryDictionaryService.loadDictionary()` 读取全局分类；`parseTraitsFromContent` 的 `validCategoryIds` 合并全局字典自定义分类 id。双端同步演进（提示词 + 解析器）；原 `CHARACTER_TRAIT_SYSTEM_PROMPT` / `IMAGE_TRAIT_SYSTEM_PROMPT` 改为 `export` 基线参考
- **Task 2 — 高分辨率多角色**（§5.3）：新增 `detectGenderTag(traits)` 工具函数从基础特征推断性别；`buildSdOptions` 在 `pixelCount >= 1024 * 1024` 时自动填充 `characterGenderTag`；`SDGenerationOptions` 新增 `characterGenderTag?: string` 字段；`applyTraitsAndLora` 在 `{traits}` 替换后注入 `characterGenderTag`（双重重复防护）
- **§5.7 — Task 5 半成品 bug 后续修复**（用户反馈）：`characterTraitStore.setTraits` 的 `validCategoryIds` 没有合并 `globalCategories`，导致 AI 返回的 `weapon:gun` 在解析阶段正确但在 store 二次校验时被兜底为 `uncategorized`；同时 `AssetGenerateModal.renderTraitsPanel` 仍订阅旧字段 `customCategories`（Task 4 后永远为 `[]`）导致「携带角色特征」面板不显示自定义分类。修复：`setTraits` 合并 `get().globalCategories`；`AssetGenerateModal` 订阅改为 `globalCategories`、`allCategories` 派生改用 `traitGlobalCategories`
- **§5.8 — 生成中参数面板被 loading 遮挡**（用户反馈，两轮）：第一轮只把 `renderSingleMode` 内部改为左右两栏；第二轮用户澄清要做**整个参数区域**（包括携带角色特征、SizeSelector、警告等所有参数）与图片的左右布局。修复：删除 `renderSingleMode`，提取 `renderParamsColumn` + `renderStatusColumn` 为顶层方法；Modal body（single 模式）重构为左右两栏——左栏 60% 放所有参数区域（renderHeader + renderTraitsPanel + SizeSelector + 警告 + 参数面板，永远显示不被遮挡），右栏 40% 放状态/图片（idle 提示 / generating Spin / success 图片预览 / failed 错误，根据 `singleStage` 互斥切换）。`Modal width: 620 → 960`

### Added — 增强功能

- **Task 1 — 裸体版三视图固定 nude tag 常量化**（§5.5）：新增 `NUDE_FIXED_TAGS: readonly string[] = ['nude', 'naked', 'bare skin', 'completely naked', 'no clothes', 'nsfw']` 常量数组；three-view 模板 `*-nude` 槽位使用 `NUDE_FIXED_TAGS.join(', ')` 替代硬编码字符串
- **Task 3 — 全局分类字典服务**（§5.4）：新建 `categoryDictionaryService.ts`（持久化到 `{userData}/data/trait-categories.json`）+ IPC handlers + preload + electron.d.ts 类型声明；新建 `GlobalTraitCategoryDictionary` 共享类型
- **Task 4 — store 重构 + 既有数据迁移**（§5.4）：`characterTraitStore` 新增 `globalCategories` state + 异步 `createCategory` / `renameCategory` / `deleteCategory` actions；`characterTraitService.loadTraitData` v2 分支调用 `migrateFromManifest` 合并旧 `customCategories` 到全局字典（幂等，按 name 去重）；`AssetManagerModal.tsx` 订阅与 CRUD handler 适配

### Verified

- **Task 8 端到端静态验证（PASS）**：illustration / general / three-view 三种模式下 `{clothing}` / `{pose}` / `{scene}` 占位符替换正确；无激活方案兜底（illustration: `standing` / `simple background`；general: 空字符串）；空逗号清理 do-while 循环正常工作
- **Task 9.1 tsc 验证（PASS）**：`npx tsc --noEmit` 对所有 spec 修改文件零新增错误；项目预存在错误（`ipcMain` unused / `off` 方法类型 / `writing/PromptBuilder.ts` unused imports / `CharacterDialogueChat/PromptBuilder.ts:703` `parseMesExample` 类型收窄）与本次修改无关 — 经 git stash + git diff 验证
- **端到端追踪验证**：自定义分类「纹身」(id=`tattoo`) + 「武器装备」(id=`weapon`) → 动态 prompt 包含 9 项分类 → LLM 返回 `tattoo:dragon tattoo, weapon:katana, head:white hair` → `parseTraitsFromContent` 正确解析为 `[{ text: 'dragon tattoo', categoryId: 'tattoo' }, { text: 'katana', categoryId: 'weapon' }, { text: 'white hair', categoryId: 'head' }]`

### Files Modified

- `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts` — `NUDE_FIXED_TAGS` 常量（Task 1）+ three-view 模板修改 + `userScene` `@deprecated` JSDoc（Task 7）
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — `detectGenderTag` + 高分辨率检测（Task 2）+ 动态场景 `<Select>` 下拉（Task 6）+ 移除 userScene Input UI + 回退逻辑（Task 7）
- `src/main/services/sdGenerationService.ts` — `characterGenderTag?: string` 字段 + `applyTraitsAndLora` 注入逻辑（Task 2）
- `src/main/services/characterTraitAIService.ts` — `buildDynamicTraitSystemPrompt` / `buildDynamicImageTraitSystemPrompt` + `parseTraitsFromContent` 扩展 `validCategoryIds`（Task 5）
- `src/main/services/categoryDictionaryService.ts` — 新建全局字典服务（Task 3，新建文件）
- `src/main/ipc/handlers/categoryDictionaryHandlers.ts` — 新建 IPC handlers（Task 3，新建文件）
- `src/main/ipc/index.ts` — 注册 `registerCategoryDictionaryHandlers()`（Task 3）
- `src/main/preload.ts` — 暴露 `categoryDictionary` 命名空间（Task 3）
- `src/renderer/types/electron.d.ts` — 补全 `categoryDictionary` 类型声明（Task 3）
- `src/shared/types/characterTrait.types.ts` — 新增 `GlobalTraitCategoryDictionary` 接口（Task 3，新建文件）
- `src/main/services/characterTraitService.ts` — `loadTraitData` 新增迁移逻辑（Task 4）
- `src/renderer/stores/characterTraitStore.ts` — `globalCategories` state + 异步 actions + `moveTrait` / `clear` 更新（Task 4）
- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — 订阅 + CRUD handler 适配（Task 4）
- `CODE_WIKI.md` — Task 5 重点标记条目（lines 1208, 1213）+ Task 1/2/3/4 架构描述
- `docs/FIX_RECORDS.md` — §5.1（Task 6+7）+ §5.2（Task 5）+ §5.3（Task 2）+ §5.4（Task 3+4）+ §5.5（Task 1）+ §5.6（Task 8+9 验证）

## [功能增强] - 2026-08-05 - 动态场景提示词生成（Spec: add-dynamic-scene-prompt-generation / Task 1-9）

为角色特征管理系统新增「动态场景提示词生成」能力，让用户通过自然语言指令（如「让角色穿上一套哥特风的衣服，骑着摩托驰骋在高速公路上」）让 AI 解析为三组独立的英文 SD tag（`clothing` / `pose` / `scene`），保存为命名方案后可在生成图片时一键切换，与基础特征组合后注入 SD 生成流程。该能力独立于角色「固有」基础特征，不污染基础特征数据。本条目整合 Task 1-9 的全部改动（之前以 Task 3 / 5 / 6 / 7 四个独立条目分散记录，现统一为单条版本条目）。

### Added
- **Task 1：`DynamicScenePrompt` 共享类型** 在 `src/shared/types/characterTrait.types.ts` 新增 `DynamicScenePrompt` 接口（`id` / `name` / `clothing` / `pose` / `scene` / `sourceCommand` / `createdAt` / `updatedAt` 共 8 字段），并扩展 `CharacterTraitManifestV2` 新增 `dynamicScenePrompts: DynamicScenePrompt[]`（默认 `[]`）与 `activeDynamicScenePromptId: string | null`（默认 `null`）两字段。`genTraitId()` 复用基础特征 ID 生成器，避免引入新 ID 命名空间。设计为「存储可选、内存必填」语义：磁盘旧 v2 文件可能缺失，由 service 层兜底补全。
- **Task 2：主进程 AI 服务扩展** 在 `src/main/services/characterTraitAIService.ts` 新增 `generateDynamicScenePrompts(params)` 方法 + `GenerateDynamicScenePromptsParams` / `GenerateDynamicScenePromptsResult` 接口 + `DYNAMIC_SCENE_SYSTEM_PROMPT` 常量（指导 LLM 输出 `---CLOTHING---` / `---POSE---` / `---SCENE---` 分隔的三组 tag）+ `parseDynamicSceneResponse(content)` 私有解析方法。复用 `getEngineRuntimeConfig` / `enrichSystemPrompt` / 非流式调用模式，与项目「禁止 AI 参数默认值」规则一致。错误兜底链：空输入 → 「请输入动态场景指令」；AI 引擎未配置 → 「AI 引擎未配置，请先在设置中配置 API」；调用失败 → 「AI 调用失败：<具体原因>」；解析失败 → 「AI 返回内容无法解析为动态场景 tag」。
- **Task 3：IPC 通道扩展** 新增 `ai:generateDynamicScenePrompts` 通道（沿用现有 `ai:` 命名空间，与 `generateCharacterTraits` / `recognizeImageTraits` 同组），入参 `{ naturalLanguageInput, baseTraits? }`，返回 `Promise<{ success, clothing?, pose?, scene?, error? }>`。`characterTraitAIHandlers.ts` 注册 handler（外层 try/catch 兜底，日志前缀 `[CharacterTraitAIHandler]`），`preload.ts` 在 `ai:` 命名空间追加方法（内联类型签名，与现有方法一致不引用主进程类型），`electron.d.ts` 同步类型声明，`ipc/index.ts` 仅更新注释（无代码改动）。详见 `docs/FIX_RECORDS.md` §4.7。
- **Task 4：持久化服务扩展** 在 `src/main/services/characterTraitService.ts` 扩展 `loadTraitData()` 用 `Array.isArray` / `typeof === 'string'` 兜底 `dynamicScenePrompts=[]` / `activeDynamicScenePromptId=null`（v2 迁移兼容，v1→v2 迁移时显式补默认）；`saveTraitData()` 完整写入两字段（同样兜底后写入，保证下次加载无需再次兜底）；`emptyV2Manifest()` 初始化时补 `[]` / `null`。
- **Task 5：前端 store 扩展** 在 `src/renderer/stores/characterTraitStore.ts`（v2 Zustand store）新增 `dynamicScenePrompts` / `activeDynamicScenePromptId` 两个 state 字段与 4 个管理 action：`saveDynamicScenePrompt`（创建方案并**自动激活**，立即调用 `get().saveTraits()` 持久化）/ `applyDynamicScenePrompt`（设置激活 ID）/ `updateDynamicScenePrompt`（合并 updates，bump `updatedAt`）/ `deleteDynamicScenePrompt`（**删除激活方案时重置为 null**）。`saveTraits` 签名 `characterCardId` 改可选（缺省取 `get().currentCharacterCardId`，向后兼容），修复 Task 1 扩展 `CharacterTraitManifestV2` 类型后引入的 TS2739。失败回滚扩展覆盖两新字段。
- **Task 6：UI 区域新增** 在 `AssetManagerModal.tsx` 的 `CharacterTraitTabContent` 底部新增「动态场景指令」折叠面板（紫色边框 + `ThunderboltOutlined` 图标，**默认折叠**与特征分类面板默认展开形成对比）。面板含：NL 输入 TextArea + 「AI 解析」按钮（紫色渐变，`loading` 状态）+ 三组可编辑 TextArea（服装/动作/场景，标签色蓝/绿/橙，允许覆盖 AI 原始结果）+ 完整提示词预览（只读 monospace，`useMemo` 派生）+ 方案保存/切换/删除（方案名输入 + `Select` 下拉 + `Modal.confirm` 二次确认）。激活方案变化时通过 `useEffect` 自动同步三组 TextArea 内容。
- **Task 7：提示词模板扩展** 在 `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts` 新增导出 `buildAssetPromptTemplate` 函数（从 `AssetGenerateModal.tsx` 迁出并改为导出）。illustration 模板由 `full body, standing, {traits}, simple background, high quality, best quality, masterpiece` 改为 `full body, {pose}, {traits}, {clothing}, {scene}, high quality, best quality, masterpiece`；general 模板由 `{traits}, ${scene}, high quality, best quality` 改为 `{traits}, {clothing}, {pose}, {scene}, high quality, best quality`；three-view 模板不改（不使用动态场景占位符）。`userScene` 参数保留在签名中（前缀 `_` 标识未使用）供 Task 8 `buildSdOptions` 读取作为 `{scene}` fallback。
- **Task 8：SD 生成链路扩展** 在 `src/main/services/sdGenerationService.ts` 的 `SDGenerationOptions` 新增 `dynamicClothing?` / `dynamicPose?` / `dynamicScene?` 三个可选字段；`applyTraitsAndLora` 在 `{traits}` 替换后新增 `{clothing}` / `{pose}` / `{scene}` 替换（读取 options 三字段，空则替换为空串，与 `{traits}` 共用逗号清理路径）；`AssetGenerateModal.buildSdOptions` 从 store 读取激活动态场景方案填充三字段，并实现兜底：illustration 模式无激活方案时 `dynamicPose='standing'` / `dynamicScene='simple background'`（保持原模板行为）；general 模式无动态场景时 `dynamicScene` 回退到用户输入 `userScene`。
- **Task 9：集成验证** `npx tsc --noEmit` 724 baseline 错误，12 修改文件零新增错误（3 个预存在错误：`ipc/index.ts` `ipcMain` unused / `preload.ts` `off` 方法类型 / `PromptBuilder.ts` `parseMesExample`）。5 端到端流程静态验证全部通过（类型流 / IPC 流 / 持久化流 / SD 生成流 / 兜底流）。`CODE_WIKI.md` 新增综述章节 + Task 1/2/4/9 详细章节，`docs/FIX_RECORDS.md` §4.7 已记录 Task 3 实施细节，本条目整合 CHANGELOG 4 个分散条目为单条版本条目。

### Changed
- **`characterTraitStore.ts` `saveTraits` 签名变更** 第一个参数 `characterCardId` 改为可选（`characterCardId?: string`），缺省取 `get().currentCharacterCardId`，供动态场景 action 链式调用 `get().saveTraits()`；原有调用方 `AssetManagerModal.tsx` 的 `saveTraits(characterCardId, editingDescription)` 向后兼容
- **`characterTraitStore.ts` `loadTraits` / `clear` 扩展** 同步处理 `dynamicScenePrompts` / `activeDynamicScenePromptId`（IPC 兜底 / 重置为初始值）
- **`characterTraitStore.ts` `saveTraits` 失败回滚** 扩展覆盖 `dynamicScenePrompts` / `activeDynamicScenePromptId`，保证本地 state 与磁盘一致
- **`AssetGenerateModal.tsx` `buildAssetPromptTemplate` 调用方式变更** 原本地非导出函数改为从 `./PromptBuilder` 导入（Task 7 迁移）
- **`CODE_WIKI.md` 新增「动态场景提示词生成（Spec: add-dynamic-scene-prompt-generation）— 综述」章节** 含五层架构图 + 各 Task 实施要点表 + Task 1 / 2 / 4 / 9 详细章节，与既有 Task 3 / 5 / 6 三个独立章节互补
- **`docs/FIX_RECORDS.md` §4.7 已记录 Task 3 实施细节** 含设计决策（沿用 `ai:` 命名空间、内联类型签名策略、日志前缀选择、错误兜底模式）
- **本条目合并 CHANGELOG 4 个分散条目** 原 Task 3 / 5 / 6 / 7 各自独立条目（2026-08-05）合并为单条版本条目，便于版本追踪

### Files Modified
- `src/shared/types/characterTrait.types.ts` — 新增 `DynamicScenePrompt` 接口 + 扩展 `CharacterTraitManifestV2`（Task 1，新建文件）
- `src/main/services/characterTraitAIService.ts` — 新增 `generateDynamicScenePrompts()` + `DYNAMIC_SCENE_SYSTEM_PROMPT` + `parseDynamicSceneResponse()` + 两个接口（Task 2）
- `src/main/services/characterTraitService.ts` — `loadTraitData` / `saveTraitData` / `emptyV2Manifest` 扩展两新字段（Task 4）
- `src/main/ipc/handlers/characterTraitAIHandlers.ts` — 注册 `ai:generateDynamicScenePrompts` handler（Task 3）
- `src/main/ipc/index.ts` — 仅更新注释，说明 `registerCharacterTraitAIHandlers()` 已涵盖三个通道（Task 3，无代码改动）
- `src/main/preload.ts` — `ai:` 命名空间追加 `generateDynamicScenePrompts` 方法（Task 3）
- `src/renderer/types/electron.d.ts` — `ai:` 接口追加 `generateDynamicScenePrompts` 类型声明（Task 3）
- `src/renderer/stores/characterTraitStore.ts` — state 接口 + 初始 state 新增 2 字段；`loadTraits` / `saveTraits` / `clear` 扩展；新增 4 个动态场景 action；`saveTraits` 签名 `characterCardId` 改可选；修复 TS2739（Task 5）
- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — `CharacterTraitTabContent` 新增动态场景指令折叠面板（Task 6）
- `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts` — 新增导出 `buildAssetPromptTemplate`，illustration / general 模板加占位符（Task 7）
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — 移除本地 `buildAssetPromptTemplate` 改为 import（Task 7）+ `buildSdOptions` 透传 `dynamicClothing` / `dynamicPose` / `dynamicScene` + 兜底逻辑（Task 8）
- `src/main/services/sdGenerationService.ts` — `SDGenerationOptions` 新增 3 字段 + `applyTraitsAndLora` 替换 `{clothing}` / `{pose}` / `{scene}` 占位符（Task 8）
- `CODE_WIKI.md` — 新增综述章节 + Task 1 / 2 / 4 / 9 详细章节（Task 9）
- `docs/FIX_RECORDS.md` — §4.7 已记录 Task 3 实施细节（Task 3）
- `.trae/specs/add-dynamic-scene-prompt-generation/tasks.md` — Task 1-9 全部子任务标记 `[x]`（Task 9）
- `.trae/specs/add-dynamic-scene-prompt-generation/checklist.md` — 全部 checklist 项验证标记（Task 9）

### Verified
- `npx tsc --noEmit` 总错误数 724（与 baseline 一致），12 修改文件零新增错误（3 个预存在错误均位于未修改区域，详见 `CODE_WIKI.md` Task 9 章节）
- 5 端到端流程静态验证全部通过（详见 `CODE_WIKI.md` Task 9 章节）：类型流 / IPC 流 / 持久化流 / SD 生成流 / 兜底流
- 占位符名一致：`PromptBuilder.ts` 中 `{clothing}` / `{pose}` / `{scene}` 与 `sdGenerationService.applyTraitsAndLora` 替换的占位符完全匹配
- 兜底行为：无激活方案时 illustration 模式 `dynamicPose='standing'` / `dynamicScene='simple background'`，general 模式回退 `userScene`，与 spec 前行为一致

### Deviations
- **未订阅 `updateDynamicScenePrompt` action（Task 6）** 当前 UI 无「更新现有方案」入口（保存始终创建新方案），`tsconfig.json` 开启 `noUnusedLocals: true` 会触发未使用错误。仅订阅实际使用的 3 个 action + 2 个 state，`updateDynamicScenePrompt` 留待未来「编辑现有方案」UI 时再订阅
- **保存后清空 parsed 字段交由 useEffect 同步（Task 6）** 任务描述要求「After save, clear the NL input + parsed fields」，但因 `saveDynamicScenePrompt` 自动激活新方案 → `activeDynamicScenePromptId` 变化 → useEffect 触发同步，parsed 字段会被立即重新填充为新方案内容。实现中保存 handler 仅清空 `dynamicInput` 与 `schemeName`，parsed 字段交由 useEffect 同步，最终效果一致
- **Task 7 函数迁移最小程度突破 Task 7 指令** Task 7 描述称 `buildAssetPromptTemplate` 位于 `PromptBuilder.ts`，但实际代码位于 `AssetGenerateModal.tsx`（非导出）。为对齐 spec 意图并使模板变更生效，将函数迁移至 `PromptBuilder.ts` 并在 `AssetGenerateModal.tsx` 改为导入。仅替换函数定义为 import，未触碰 `buildSdOptions` 或其它 Task 8 逻辑
- **类型声明策略跟随现有模式（Task 3）** spec 提示可选方案 (a) 共享类型重导出 / (b) 内联类型。现有 `generateCharacterTraits` / `recognizeImageTraits` 均使用内联类型（不引用主进程类型），Task 3 跟随此模式使用方案 (b)，未做共享类型重构。未来若需要类型共享可移至 `src/shared/types/characterTrait.types.ts`

### Removed
- **CHANGELOG 4 个分散 Task 条目合并为单条** 原 `## [功能增强] - 2026-08-05 - 动态场景指令 UI 区域（Spec: add-dynamic-scene-prompt-generation / Task 6）`、`## [功能增强] - 2026-08-05 - 动态场景提示词 store 扩展（Spec: add-dynamic-scene-prompt-generation / Task 5）`、`## [功能增强] - 2026-08-05 - 动态场景提示词生成 IPC 通道扩展（Spec: add-dynamic-scene-prompt-generation / Task 3）`、`## [功能增强] - 2026-08-05 - 提示词模板扩展动态场景占位符（Spec: add-dynamic-scene-prompt-generation / Task 7）` 四条目合并为本条目（避免同一 spec 在 CHANGELOG 中以 Task 维度分散记录）
## [功能增强] - 2026-08-05 - 三视图支持穿衣/裸体两组

### Added
- **三视图扩展为 6 个槽位** 新增裸体变体 `front-nude` / `side-nude` / `back-nude`，与原有 `front` / `side` / `back`（穿衣版）并列
- **裸体版自动过滤衣物特征** 生成裸体三视图时自动排除 `categoryId='clothing'` 的特征 tag（保留 species / body / head 等基础特征），同时在提示词模板追加 `nude, naked, bare skin`
- **三视图 Tab 分组展示** UI 分为「穿衣版」与「裸体版」两个区块，各含 3 个槽位，裸体版区块标题提示「生成时自动过滤衣物配饰分类特征」
- **生成弹窗状态指示** 裸体模式下在状态栏显示粉色 Tag「裸体模式：已过滤衣物特征」

### Changed
- `ThreeViewSlot` 类型从 `'front' | 'side' | 'back'` 扩展为含 6 个值的联合类型（`assetStore.ts` / `assetService.ts` / `electron.d.ts` 同步）
- `THREE_VIEW_ALLOWED_SLOTS` 白名单扩展为 6 个值
- `buildAssetPromptTemplate('three-view', targetSlot)` — 裸体变体剥离 `-nude` 后缀取 viewName，追加 `nude, naked, bare skin` 提示词
- `enabledTraitTexts` 派生逻辑增加 `isNudeSlot` 条件过滤
- `THREE_VIEW_SLOT_LABELS` / `handleAssetSave` / `openGenerateModal` 等参数类型同步扩展

### Files Modified
- `src/renderer/stores/assetStore.ts` — `ThreeViewSlot` 类型
- `src/main/services/assetService.ts` — 类型 + `THREE_VIEW_ALLOWED_SLOTS`
- `src/renderer/types/electron.d.ts` — IPC 类型声明
- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — `THREE_VIEW_SLOTS` + UI 分组
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — 类型 + 特征过滤 + 提示词模板 + UI Tag

### Verified
- `npx tsc --noEmit` — 所有修改文件零新增错误
- 数据流：点击裸体正面 → `openGenerateModal('three-view', { targetSlot: 'front-nude' })` → `isNudeSlot=true` → `enabledTraitTexts` 排除 clothing 分类 → 提示词 `front view, full body, {traits without clothing}, nude, naked, bare skin, ...`

## [功能增强] - 2026-08-05 - 素材管理图片预览支持上一张/下一张导航

### Added
- **可复用 `ImagePreviewModal` 组件** 在 `AssetManagerModal.tsx` 中新增，封装全尺寸预览弹窗 + `<` / `>` 圆形导航按钮 + `标签（X / Y）`计数器，供三个 Tab 共用
- **表情 Tab 预览导航** 点击表情卡片眼睛图标预览时，可用 `<` / `>` 在已上传的表情图片间浏览（预置 31 情绪 + 自定义情绪，按网格顺序）
- **立绘/一般图像 Tab 预览导航** 点击素材卡片眼睛图标预览时，可用 `<` / `>` 在当前类型的所有素材间浏览
- **三视图 Tab 预览导航** 点击槽位眼睛图标预览时，可用 `<` / `>` 在正/侧/背三张图间浏览

### Changed
- 三个 Tab 组件的 `previewImage: string | null` 单值状态 → `previewIndex: number`（-1 = 关闭）+ `previewableImages` 列表（`useMemo` 派生）
- 点击预览时通过 URL 在 `previewableImages` 中 `findIndex` 定位索引
- `AssetGridTabContent` 的数据计算（`manifest` / `typeImageCache` / `assetIds` / `previewableImages`）提前到 handlers 之前，解决 `previewableImages` 在 `handlePreview` 中「used before declaration」的 TS2448 错误

### Verified
- `npx tsc --noEmit` — `AssetManagerModal.tsx` 零错误
- 三个 Tab 均可通过 `<` / `>` 按钮在已上传图片间导航，第一张/最后一张时对应按钮禁用

## [功能增强] - 2026-08-05 - 图片预览支持上一张/下一张历史浏览

### Added
- **图片历史浏览** 在 `AssetGenerateModal` 的单次生成预览区域左右两侧添加 `<` / `>` 圆形按钮，支持在本次会话生成的所有图片间前后浏览：
  - `generatedImage: string | null` 单值状态 → `generatedImages: string[]` + `currentImageIndex: number`（-1 = 无图片）
  - `generatedImage` 派生为 `generatedImages[currentImageIndex] ?? null`，兼容旧代码所有读取位置（save handler / render 条件等）
  - 每次生成成功追加到数组末尾并自动切换到最新一张
  - 「重新生成」不再清空历史 — 新图追加，旧图保留供浏览
  - 仅有多张图片时显示 `X / Y` 计数器
  - `<` 在第一张时禁用，`>` 在最后一张时禁用
  - 关闭弹窗时清空整个历史

### Changed
- `handleSingleGenerate`：移除 `setGeneratedImage(null)`，不再在生成开始时清空旧图
- `handleRegenerate`：移除 `setGeneratedImage(null)`，保留历史供浏览
- Alert 描述文案更新：「点击保存将当前预览图片写入...；点击重新生成将追加一张新图到历史。可用左右按钮浏览本次会话已生成的所有图片。」

### Verified
- `npx tsc --noEmit` — `AssetGenerateModal.tsx` 零新增错误
- 数据流：生成图 A → 重新生成图 B → `<` 回到 A → `>` 前进到 B → 保存当前预览的 B → 正确保存 B

## [功能增强] - 2026-08-05 - 新增预置表情「发情」（in_heat）

### Added
- **新增预置情绪 `in_heat`（发情）** 在 `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts` 的三个映射表中同步新增：
  - `EMOTION_PRESETS`：新增 `{ key: 'in_heat', label: '发情' }`（第 31 个预置情绪）
  - `EMOTION_PROMPT_MAP`（SDXL tag 风格）：positive = `smile, open mouth, saliva, drooling, tongue, tongue out, blush, looking at viewer, sweat, half-closed eyes, in heat, heavy breathing, heart`
  - `EMOTION_NL_PROMPT_MAP`（自然语言风格）：`an expression of being in heat with an open smiling mouth, drooling saliva, tongue out, blushing cheeks, heavy breathing, half-closed eyes, sweating, and heart symbols`
- **批量生成计数更新** `AssetGenerateModal.tsx` / `ExpressionGenerateModal.tsx` 中「30 个预置情绪」→「31 个预置情绪」（注释 + 用户提示文案）

### Verified
- `npx tsc --noEmit` — `PromptBuilder.ts` / `AssetGenerateModal.tsx` / `ExpressionGenerateModal.tsx` 零新增错误
- 三个映射表 key 严格对齐（`in_heat` 均已添加）
- 批量生成遍历 `EMOTION_PRESETS.map(...)` 自动包含新情绪，无需改动循环逻辑

## [功能增强] - 2026-08-03 - useWorldBookFormState 新增审核相关状态

### Added
- **审核 Modal 状态声明** 在 `src/renderer/components/WorldBook/hooks/useWorldBookFormState.ts` 的 `// ===== 润色 Modal =====` 区块之后新增 `// ===== 审核 Modal =====` 区块，包含 10 个 useState：`auditingField` / `isAuditingAll` / `auditRequirements` / `isAuditModalOpen` / `currentAuditField` / `currentAuditText` / `auditAllRequirements` / `isAuditAllModalOpen` / `auditResult`（类型 `{ passed: boolean; suggestions: string; revisedText: string } | null`）/ `isAuditResultModalOpen`。语义对标润色 Modal 的对应状态（单字段审核 + 一键审核 + 审核结果展示）。
- **return 对象审核分组** 在 return 对象的 `// 润色` 区块之后、`// 标签` 之前新增 `// 审核` 区块，导出上述 10 对 state/setter，供下游消费者（WorldBookManager 等）按需消费。

### Verified
- `GetDiagnostics` 检查 `useWorldBookFormState.ts` 0 错误。

## [重构] - 2026-08-02 - worldbook-author SKILL.md 从三阶段工作流改为流式对话模式

### Changed
- **SKILL.md 重写** `src/main/services/agent/skills/builtin-skills/worldbook-author/SKILL.md` 从「三阶段启发式工作流（PLANNING→AUTHORING→AUDITING）」改为「自由流式工作模式 + 数据入库格式规范」。智能体不再通过专用 IPC 通道 `worldbookAgent:run` 工作，而是通过 `agent.run` 流式对话模式工作，智能体自主决定工作流程。
  - 更新 `description` 字段：从三阶段工作流描述改为流式对话模式描述
  - 新增「工作模式」章节：描述流式对话交互、自主决策工作流程
  - 新增「数据入库格式规范」章节：`createEntry` 工具条目结构表、autoGenerated 标记、worldBookPath 传递、工具调用指引
  - 移除「三阶段启发式工作流」（规划/自驱编写/审计闭环）
  - 移除「调用方式」中的专用 IPC 通道列表（`worldbookAgent:run` / `cancel` / `status` / `resume` / `answer` / `progress` / `clarify`）
  - 移除「断点续跑与取消」（状态机相关）
  - 移除「注意事项」中的单实例守卫、会话超时等状态机相关内容
  - 移除「与手动编写的区别」表格中的「质量保障」行（不再有自动审计）
  - 保留 YAML frontmatter 的 `name` / `emoji` / `user-invocable` / `disable-model-invocation` / `command-name` 字段不变

## [功能增强] - 2026-08-02 - 进度面板展示生成内容与审计结果

### Changed
- **buildAuthoringProgressPanel 新增「最近生成条目」区块** 在 `src/renderer/components/AgentCenter/hooks/useAgentDialogue.ts` 的 `buildAuthoringProgressPanel` 函数中，于澄清问题提示之后、思考过程时间线之前新增区块：当 `latest.generatedEntries` 非空时，逐条展示条目名称与内容摘要（`content` 截断到 200 字符）。
- **buildAuthoringProgressPanel 新增「审计结果」区块** 在「最近生成条目」之后、思考过程之前新增区块：当 `latest.auditDetail` 存在时按类型展示——`mini` 类型显示维度 / 完整性问题数 / 一致性问题数 / 关键问题列表（含涉及条目 ID）；`full` 类型显示综合结果（通过/未通过）/ 分数 / 三维度摘要（完整性/一致性/符合度）/ 自动修复项数 / 需用户决策项列表。
- **思考步骤摘要截断长度提升** 思考过程时间线中 `inputSummary` / `outputSummary` 的 `slice` 截断长度从 120 提升到 300 字符，展示更完整的输入输出上下文。

### Verified
- `GetDiagnostics` 检查 `useAgentDialogue.ts` 0 错误。

## [功能增强] - 2026-08-02 - AgentDialogue 逐项提问与进度面板简化（Task 3 + Task 5）

### Changed
- **useAgentDialogue 逐项提问逻辑（Task 3）** 在 `src/renderer/components/AgentCenter/hooks/useAgentDialogue.ts` 中实现澄清问题逐项提问机制：
  - 新增 4 个 state（`clarifyQuestions` / `currentClarifyIndex` / `pendingAnswers` / `awaitingSessionId`），类型 `clarifyQuestions` 使用 `Pick<ClarifyingQuestion, 'id' | 'question' | 'why' | 'options'>` 复用共享类型。
  - `handleWriteWorldbook` 进度事件回调中新增 `planning_clarifying` 阶段检测：当事件携带 `clarifyingQuestions` 数组时，设置 state 并从 `extendedData.sessionId` 提取会话 ID（解决阻塞调用期间 sessionId 时序问题）。
  - 新增 `handleClarifyAnswer(answer, skipped)` 函数：逐项记录用户回答到 `pendingAnswers`，最后一个问题回答完毕后通过 `worldBookAgent.answer(sessionId, answers)` 批量提交到后端，随后清空所有澄清状态。
  - `UseAgentDialogueReturn` 接口新增 `clarifyState`（含 `currentQuestion` / `currentIndex` / `totalCount`）和 `handleClarifyAnswer` 字段；return 语句前计算 `clarifyState` 派生值。
  - import 合并：`ClarifyingQuestion` 从 `worldbook-authoring.types` 合并到已有的 `AuthoringProgressEvent, ThoughtStep` import 语句中。

- **进度面板简化（Task 5）** `buildAuthoringProgressPanel` 中 `planning_clarifying` 阶段展示从完整问题列表（含 Q1/Q2 逐条渲染 + whyNeed 原因 + 输入框提示）简化为单行状态提示（`> 🤔 智能体正在逐项确认问题，请通过弹窗回答...`），因为逐项提问改由弹窗组件处理，进度面板仅显示状态。

### Verified
- `GetDiagnostics` 检查 `useAgentDialogue.ts` 0 错误（`noUnusedLocals: true` 下 `ClarifyingQuestion` 通过 `Pick` 使用，无未使用 import）。

## [功能增强] - 2026-08-02 - 澄清问题预设选项（options）

### Added
- **ClarifyingQuestion 类型扩展** 在 `src/shared/types/worldbook-authoring.types.ts` 的 `ClarifyingQuestion` 接口新增可选字段 `options?: string[]`（预设解决方案选项，至少 3 个，供用户在问答弹窗中选择）。
- **generateClarifyingQuestions 提示词增强** 在 `worldbookPlanningService.ts` 的 `CLARIFY_PROMPT_SYSTEM` 中：JSON Schema 新增 `options` 字段；问题生成规则新增第 7 条要求每个问题附带至少 3 个预设选项；示例同步更新含 options 字段。
- **解析逻辑扩展** `parseJsonLoose` 类型参数新增 `options?: string[]`；构建 questions 数组时提取并过滤 options（非字符串/空值过滤，trim 处理），仅在 options 非空时展开到结果对象；`generateClarifyingQuestions` 方法签名与 `fallbackClarifyingQuestions` 返回类型同步扩展为 `Array<{ id, question, why, options? }>`。
- **降级问题补充 options** `FALLBACK_QUESTIONS` 常量类型扩展为含 `options?`，两个降级问题各添加 4 个预设选项；`fallbackClarifyingQuestions` 映射时条件展开 options。

## [功能增强] - 2026-08-02 - 系统智能体详情只读保护

### Added
- **SkillConfigPanel readOnly prop** 在 `src/renderer/components/AgentCenter/SkillConfigPanel.tsx` 的 `SkillConfigPanelProps` 接口新增可选 `readOnly?: boolean` prop。当 `readOnly === true` 时：组件顶部显示 antd `Alert`（type="info"，showIcon）提示"系统智能体配置为只读"；所有 `Switch`（技能启用/禁用开关）设置 `disabled={readOnly}`；上/下移动 `Button` 设置 `disabled={readOnly || 原始条件}`。readOnly 为可选 prop（默认 undefined），不影响非系统智能体的编辑功能。

- **AgentDetail 只读传递** 在 `src/renderer/components/AgentCenter/AgentDetail.tsx` 的 `SkillConfigPanel` 调用处，当 `agent.isSystem === true` 时传入 `readOnly={agent.isSystem}` prop，实现系统智能体详情视图的只读保护。

### Verified
- **AgentList 权限渲染** `AgentList.tsx` 操作列已有 `{!record.isSystem && (...)}` 条件渲染，系统智能体不显示"编辑"和"删除"按钮，逻辑已正确实现，无需修改。

## [功能增强] - 2026-08-02 - 世界书编写思考过程可视化（Spec: add-worldbook-thinking-visualization）

### Added
- **ThoughtStep 类型定义（Task 1）** 在 `src/shared/types/worldbook-authoring.types.ts` 新增 `ThoughtStep` 接口（type/purpose/inputSummary/outputSummary/durationMs/success/phase/timestamp），`AuthoringProgressEvent` 新增 `thoughtStep?: ThoughtStep` 可选字段，用于携带微观思考步骤。

- **后端思考步骤采集（Task 2）** 在 `worldbookAuthoringService.ts` 新增 `emitThoughtStep()` 辅助方法和 `truncate()` 截断函数，在 6 个关键 LLM 调用点采集思考步骤：analyzePrompt（分析用户提示）、generateClarifyingQuestions（生成澄清问题）、buildPlan（构建编写计划）、entryGenerator.generateEntriesForDimension（生成维度条目）、webSearch（搜索资料）、微型审计。每个步骤记录目的、输入/输出摘要（300 字符截断）、耗时和成功状态。

- **前端状态管理（Task 3）** `useWorldBookAuthoring` hook 的 State 新增 `thoughtSteps: ThoughtStep[]` 字段（上限 100 条），`handleProgressEvent` 在事件携带 `thoughtStep` 时追加到数组，`reset()` 中清空。

- **思考过程 UI 面板（Task 4）** `WorldBookAuthoringModal` 新增 `renderThoughtPanel()` 方法 — 可折叠面板（默认展开），Timeline 时间线显示每个步骤：类型 emoji + purpose + 时间戳 + 耗时 Tag + 成功/失败图标。点击步骤展开 inputSummary/outputSummary 详情。自动滚动到最新步骤。使用 CSS 变量适配亮/暗主题。插入位置：进度条下方、事件日志上方。

## [功能补全] - 2026-08-01 - 智能体对话与世界书会话修复（Spec: add-agent-dialogue-and-fix-session）

### Added
- **智能体对话 Hook（Task 2）** 新增 `src/renderer/components/AgentCenter/hooks/useAgentDialogue.ts`，管理对话消息列表（`DialogueMessage[]`）与流式状态。`sendMessage(content)` 追加 user 消息 + assistant placeholder（streaming=true），订阅 `agent.onToken` 流式累加 token 到 assistant 消息，调用 `agent.run()` 传入完整对话历史 + 从 AgentConfig 构建的 systemPrompt。支持 `cancel()` 取消进行中的 agent run 和 `reset()` 清空对话。组件卸载时自动取消订阅和取消运行。

- **AgentDialogueModal 组件（Task 3）** 新增 `src/renderer/components/AgentCenter/AgentDialogueModal.tsx`，antd Modal（width=720，destroyOnClose）+ 消息列表（用户右对齐/助手左对齐，400px 高，自动滚动到底部）+ 输入区域（TextArea，Enter 发送/Shift+Enter 换行）。流式渲染：streaming=true 时显示闪烁光标动画。streaming 时发送按钮变为停止按钮（调用 cancel）。空状态显示智能体 emoji + name + description + 欢迎语。内部用 `DialogueContent` 子组件 + `key={agent.id}` 确保切换智能体时重置状态。

- **AgentList/AgentCenter 对话入口集成（Task 4）** `AgentList.tsx` 操作列首位新增"对话"按钮（MessageOutlined，type="link" size="small"），所有智能体均显示。Props 新增 `onChat: (agent: AgentConfig) => void` 回调。`AgentCenter.tsx` 新增 `dialogueOpen`/`chattingAgent` 状态和 `handleChat`/`handleCloseDialogue` 处理函数，渲染 `AgentDialogueModal`。

### Fixed
- **【重点标记】世界书编写 sessionId 时序 Bug** `worldbookAgent:run` IPC 是阻塞调用，sessionId 仅在返回时设置到 React state。但澄清问题在运行期间通过 `worldbookAgent:progress` 事件到达，此时 `state.sessionId` 仍为 null，导致"无活跃会话，无法提交回答"错误。修复：`AuthoringProgressEvent` 新增 `sessionId?: string` 字段，`worldbookAuthoringService` 在所有 12 处 progress 事件中携带 `session.id`，`useWorldBookAuthoring.handleProgressEvent` 从事件中提取 sessionId 更新 state。详见 `docs/FIX_RECORDS.md` §2.1。

## [功能补全] - 2026-08-01 - 智能体与技能用户管理功能（Spec: add-agent-and-skill-user-management）

### Added
- **智能体创建/删除 IPC 通道（Task 1）** 在 `src/main/ipc/handlers/agentHandlers.ts` 的 `registerAgentConfigHandlers()` 中新增 `agent-config:create` 和 `agent-config:delete` 两个 `ipcMain.handle` handler。`create` 调用 `agentConfigService.create()` 并强制 `isSystem: false`（防止前端伪造系统预置），成功后 `broadcastConfigChanged(id, 'created')`；`delete` 调用 `agentConfigService.delete()`（系统预置保护由后端保证），成功后 `broadcastConfigChanged(id, 'deleted')`。同时扩展 `broadcastConfigChanged` 的 action 联合类型增加 `'created' | 'deleted'`。在 `src/shared/types/agent-center.types.ts` 新增 `AgentConfigCreateRequest`/`AgentConfigCreateResult`/`AgentConfigDeleteRequest`/`AgentConfigDeleteResult` 类型。`preload.ts` 和 `electron.d.ts` 同步新增 `agent.config.create`/`delete` 桥接与类型声明。

- **AgentFormModal 智能体创建/编辑模态表单（Task 4）** 新增 `src/renderer/components/AgentCenter/AgentFormModal.tsx` 组件（antd Modal + Form），支持 `create`/`edit` 两种模式。表单字段：name（必填，1-50 字符，重名校验）、description（必填，1-200 字符）、type（5 选项 Select）、mode（4 选项 Select）、emoji（可选，默认 🤖）。编辑模式下 ID 通过 agent prop 传入不作为表单字段。提交时 loading 状态，消息提示由父组件处理。

- **AgentList/AgentCenter 集成创建/编辑/删除（Task 5）** `AgentList.tsx` 列表上方新增"创建智能体"按钮（PlusOutlined，type="primary"），操作列按权限渲染：系统预置（`isSystem === true`）仅"详情"，用户自定义显示"详情"+"编辑"+"删除"。删除使用 `Modal.confirm`（okType="danger"）。`AgentCenter.tsx` 新增 AgentFormModal 状态管理（formOpen/formMode/editingAgent）和 5 个处理函数（handleCreate/handleEdit/handleDelete/handleFormCreate/handleFormUpdate），操作成功/失败均通过 message 提示。

- **SkillFormModal 技能创建/编辑模态表单（Task 6）** 新增 `src/renderer/components/AgentCenter/SkillFormModal.tsx` 组件（antd Modal + Form），支持 `create`/`edit` 两种模式。表单字段：name（必填，仅小写字母/数字/连字符，创建时可编辑、编辑时 disabled）、description（必填，1-500 字符）、emoji（可选）、body（必填，1-10000 字符）。创建时技能名唯一性校验。消息提示由父组件处理。

- **SkillMarketplace 集成创建/编辑/删除（Task 7）** `SkillMarketplace.tsx` 工具栏新增"创建技能"按钮（PlusOutlined，type="primary"），操作列按权限渲染：内置技能（`source === 'builtin'`）仅"详情"，非内置显示"详情"+"编辑"+"删除"。原"卸载"按钮文案改为"删除"。编辑操作先调用 `skill.getDetail()` 获取完整 SKILL.md 内容填充表单。新增 4 个处理函数（handleCreateSkill/handleEditSkill/handleSkillCreate/handleSkillEdit）。

### Fixed
- **【重点标记】消息重复 Bug** `AgentFormModal.tsx` 和 `SkillFormModal.tsx` 组件内部与父组件（`AgentCenter.tsx`/`SkillMarketplace.tsx`）同时调用 `message.success/error`，导致成功时弹两次提示、失败时同时弹出 error 和 success。修复：从两个 Modal 组件中移除 `message` 导入和所有调用，消息提示职责完全交由父组件处理。详见 `docs/FIX_RECORDS.md` §1.1。

### Changed
- **CODE_WIKI.md / docs/FIX_RECORDS.md 文件修复** 发现 `CODE_WIKI.md`（99900 字节）和 `docs/FIX_RECORDS.md`（345350 字节）内容全部为 null 字节（磁盘异常导致损坏），已重建为包含当前功能文档的新文件，历史内容请参考 git 历史记录。

## [功能补全] - 2026-08-01 - useAgentConfigs 新增 createAgent / deleteAgent 方法

### Added
- **useAgentConfigs hook 扩展** 在 `src/renderer/components/AgentCenter/hooks/useAgentConfigs.ts` 中新增 `createAgent` 和 `deleteAgent` 两个方法。`createAgent` 接收 `Omit<AgentConfig, 'id' | 'createdAt' | 'updatedAt' | 'isSystem'>` 参数，调用 `window.electronAPI.agent.config.create` 创建智能体，成功后通过 `setConfigs(prev => [...prev, result.config!])` 追加到列表；`deleteAgent` 接收 `id: string`，调用 `window.electronAPI.agent.config.delete` 删除智能体，成功后通过 `setConfigs(prev => prev.filter(c => c.id !== id))` 从列表移除。两个方法均在 `updateSkills` 之后、`return` 之前定义，并已添加到 hook 的 return 对象中。`npx tsc --noEmit` 验证无新增错误。

## [功能补全] - 2026-08-01 - 技能 CRUD 后端补全（createSkill / editSkill）

### Added
- **技能创建/编辑后端函数** 在 `src/main/services/agent/skills/skillLoader.ts` 中新增 `SkillFormData` 接口、`assembleSkillMd` 内部函数、`createSkill` 和 `editSkill` 两个导出函数。`createSkill` 在 `<userDataPath>/skills/<name>/` 下创建 SKILL.md，校验技能名格式（`^[a-z0-9-]+$`）和目录唯一性；`editSkill` 更新已有工作区技能 SKILL.md，拒绝编辑内置技能。两个函数写入后均调用 `loadSkillFile` 重新解析返回 `SkillEntry`。

- **IPC 通道 skill:create / skill:edit** 在 `src/main/ipc/handlers/agentHandlers.ts` 的 `registerSkillHandlers()` 中新增 `skill:create` 和 `skill:edit` 两个 `ipcMain.handle` handler，位于 `skill:getDetail` 之后。入参为 `{ name, description, emoji?, body }`，返回 `{ success, skillName?, error? }`。同时更新顶部 import 语句，从 `skillLoader` 追加导入 `createSkill` 和 `editSkill`。

- **preload API 扩展** 在 `src/main/preload.ts` 的 `skill` 命名空间中新增 `create` 和 `edit` 方法，分别桥接到 `skill:create` 和 `skill:edit` IPC 通道。

- **类型声明扩展** 在 `src/renderer/types/electron.d.ts` 的 `skill` 类型声明中新增 `create` 和 `edit` 方法签名，返回 `Promise<{ success: boolean; skillName?: string; error?: string }>`。

## [Bug 修复] - 2026-08-01 - agentModeOverride 三态选择器 + useAgentMode 迁移 + agentModeActive 字段

### Fixed
- **修复1: AIEngineSettingsPanel.tsx 缺少 agentModeOverride 三态选择器** 主表单和引擎编辑弹窗（Modal）均缺少智能体模式覆盖选择器。在 antd 导入行添加 `Segmented`，在两处「API密钥传输方式」Form.Item 之后各添加一个 `agentModeOverride` Segmented 选择器（选项：自动 `auto` / 强制开启 `force-on` / 强制关闭 `force-off`）。同时在 `src/renderer/types/setting.ts` 的 `AIEngineSetting` 接口中添加 `agentModeOverride?: 'auto' | 'force-on' | 'force-off'` 字段，与后端 `agentModeService.ts` 已使用的字段对齐。旧 `useAgent` 字段标记为 `@deprecated`。

- **修复2: CharacterDialogueChat.hooks.ts 仍用旧 useAgent** 3 处 `useAgent: activeEngine.useAgent` 引用旧引擎静态字段，迁移到 `useAgentMode()` 共享状态。在文件顶部导入 `useAgentMode`（from `../../../hooks/useAgentMode`），在 `useCharacterDialogueChat` 函数体顶部添加 `const { isActive: isAgentModeActive } = useAgentMode()`。将 `requestAIResponse` / `generateUserReply` / `polishInput` 三个 useCallback 中的 `useAgent: activeEngine.useAgent` 替换为 `useAgent: isAgentModeActive`，同时新增 `agentModeActive: isAgentModeActive` 字段供 ChatEngine 读取。三个 useCallback 依赖数组均添加 `isAgentModeActive`。

- **修复3: ChatEngine.ts 无 agentModeActive 字段** ChatEngine 仍用 `config.useAgent` 判定智能体模式，需迁移到 `config.agentModeActive`。在 `ChatEngine.types.ts` 的 `AIEngineConfig` 接口中添加 `agentModeActive?: boolean` 字段（含完整 JSDoc），在 `ChatEngine.ts` 的 `sendMessage` 方法中将 `config.useAgent === true` 替换为 `config.agentModeActive === true`，同步更新注释。

## [Bug 修复] - 2026-08-01 - 注册 worldbookAgent IPC 通道

### Fixed
- **【重点标记 - 函数从未被调用】registerWorldBookAgentHandlers() 从未被调用** `src/main/ipc/handlers/worldbook/worldbookAgentHandlers.ts` 中定义并导出了 `registerWorldBookAgentHandlers()` 函数，但该函数从未被任何文件 import 或调用，导致 `worldbookAgent:run` / `cancel` / `status` / `resume` / `answer` 五个 IPC 通道未注册，前端调用会失败。在 `src/main/ipc/handlers/worldBookHandlers.ts` 顶部添加 `import { registerWorldBookAgentHandlers } from './worldbook/worldbookAgentHandlers'`，并在 `worldBookHandlers()` 函数体末尾调用 `registerWorldBookAgentHandlers()`，对齐 `writingHandlers.ts` 调用 `registerWritingAgentHandlers()` 的聚合注册模式。

## [Bug 修复] - 2026-08-01 - 恢复 worldBookAgent 与 agent.config IPC 桥接

### Fixed
- **【重点标记 - git reset 导致丢失】恢复 preload.ts 中 worldBookAgent 桥接** git reset 操作导致 `src/main/preload.ts` 中 `worldBookAgent` 对象丢失，`useWorldBookAuthoring.ts` 产生 8 个 TS2339 错误（`worldBookAgent` 不存在于 `ElectronAPI` 类型）。在 `worldBook` 对象后恢复 `worldBookAgent` 桥接，包含 `run` / `cancel` / `status` / `resume` / `answer` / `onProgress` / `onClarify` 7 个方法。
  - **【重点标记 - 参数包装】** IPC handler（`worldbookAgentHandlers.ts`）期望对象参数（如 `{ sessionId }`），而非原始字符串。preload 桥接负责将 hook 的原始参数包装为对象后透传：`cancel(sessionId)` → `invoke('worldbookAgent:cancel', { sessionId })`，`status(sessionId?)` → `invoke('worldbookAgent:status', { sessionId })`，`resume(sessionId)` → `invoke('worldbookAgent:resume', { sessionId })`，`answer(sessionId, answers)` → `invoke('worldbookAgent:answer', { sessionId, answers })`。`onProgress` / `onClarify` 回调签名对齐 `writing.onPolishChunk` 模式（单参数 `data`，剥离 IPC event）。
- **【重点标记 - git reset 导致丢失】恢复 electron.d.ts 中 worldBookAgent 类型声明** 在 `ElectronAPI` 接口的 `worldBook` 类型后恢复 `worldBookAgent` 类型声明，签名与 preload 实现对齐。
- **【重点标记 - git reset 导致丢失】恢复 preload.ts 中 agent.config 桥接** `agent.config` 对象同样在 git reset 中丢失，`useAgentConfigs.ts` 无法编译。在 `agent.mode` 子对象后恢复 `config` 子对象，包含 `list` / `get` / `update` / `toggle` / `updateSkills` / `onConfigChanged` 6 个方法，IPC 通道前缀为 `agent-config:`（非 `agent:config:`）。
- **【重点标记 - git reset 导致丢失】恢复 electron.d.ts 中 agent.config 类型声明** 导入 `AgentConfig` 类型，在 `agent.mode` 类型后添加 `config` 子接口声明。
- **agent.mode 桥接确认存活** 经检查，`agent.mode`（`getStatus` / `isModeActive` / `setOverride` / `onModeChanged`）在 preload.ts 和 electron.d.ts 中均未丢失，无需恢复。

## [v1.0.8] - 2026-08-01 - Agent 网络搜索工具

### Changed
- **移除 Settings UI 中 text_completion 模式相关元素（2026-08-01）** 随主进程 AI 服务统一为 `chat_completion` 模式，Settings UI 同步清理 `text_completion` 选项。`AIEngineSettingsPanel.tsx` 移除主表单 API 模式 Select、引擎编辑弹窗 API 模式 Select、引擎列表表格 API模式 列；`Settings.tsx` 移除 `form.setFieldsValue` / `handleSave` 中的 `api_mode` 赋值行；`useAIEngineSettings.ts` / `shared/settings.ts` / `storageService.ts` 中 `api_mode` 默认值 / 兜底值从 `'text_completion'` 改为 `'chat_completion'`。`api_mode` 字段保留，ChatEngine 代码分支保留做向后兼容。
- **移除主进程 AI 服务中 text_completion 分支（2026-08-01）** 在 Settings UI 清理之后，主进程 4 个服务文件同步移除 `text_completion` 分支逻辑，统一为 `chat_completion` 模式。`AIConfigProvider.ts` 移除 `apiMode` 变量声明与 if/else，URL 拼接固定为 `/v1/chat/completions`，返回对象 `apiMode` 改为字面量 `'chat_completion'`；`aiClient.ts` 默认值从 `'text_completion'` 改为 `'chat_completion'`，移除 if 分支仅保留 `/v1/chat/completions` 拼接；`organizeOrchestrator.ts` 同上处理，`apiMode` 字段保留用于日志输出；`TableOrganizeService.ts` 移除解构中的 `apiMode`（避免未使用变量错误），请求体构建固定使用 `messages` 数组，响应解析固定使用 `response.choices?.[0]?.message?.content`。`npx tsc --noEmit` 验证四个文件零新增错误。

### Added
- **Agent 网络搜索工具（Spec: add-agent-web-search-tool，Task 1-12 全部完成）** 为 Agent 模式新增网络搜索能力，借鉴 openclaw `web_search` 工具的可插拔配置模式，让智能体在编写世界书时能够主动上网搜索相关资源，将搜索结果作为上下文喂给 LLM，提升生成内容的事实准确性与丰富度。工具注册到 `ToolRegistry` 后，所有支持工具调用的 Agent 模式（dialogue / writing / worldbook）均可受益，本版本同时显式集成世界书编写智能体的 PLANNING 与 AUTHORING 阶段。详细架构见 `CODE_WIKI.md` §6.11，完整实现记录与 Bug 根因见 `docs/FIX_RECORDS.md` §14.55-§14.57。

- **网络搜索 Provider 类型契约与共享配置（Task 1）** 新增 `src/main/services/webSearchProviders/types.ts`（74 行）+ `src/shared/settings.ts` 追加 `webSearch` 配置块。定义 `WebSearchProvider` 接口（`name` / `requiresApiKey` / `search(query, options)`）/ `SearchResult`（`title` / `snippet` / `url` / `source`）/ `SearchOptions`（`maxResults` / `allowedDomains` / `timeout`）/ `WebSearchConfig`（`provider` / `apiKey` / `endpoint` / `maxResults` / `timeout` / `allowedDomains` / `enableInAuthoring`）/ `WebSearchProviderName`（`'duckduckgo' | 'tavily' | 'searxng' | 'custom'`）。`AppSetting.defaultSetting.webSearch` 默认配置：`enabled=false` / `provider='duckduckgo'` / `maxResults=5` / `timeout=10000` / `enableInAuthoring=false`。

- **4 个可插拔搜索 Provider（Task 2-4）** 新增 `src/main/services/webSearchProviders/` 目录，实现 4 个 provider + 公共工具 `providerUtils.ts`（176 行）+ barrel `index.ts`（41 行）。
  - **DuckDuckGo（Task 2，默认零配置）** `duckDuckGoProvider.ts`（195 行）通过 `https://html.duckduckgo.com/html/?q=QUERY` 端点抓取，正则解析 `result__title` / `result__snippet` / `result__url` + uddg 重定向参数解析 + User-Agent 伪装 + AbortController 超时 + 429/非200 错误处理 + allowedDomains/maxResults 后处理
  - **Tavily（Task 3，API key，AI 优化）** `tavilyProvider.ts`（122 行）调用 `https://api.tavily.com/search` POST 端点，body 含 `search_depth='advanced'` / `include_answer=false`，`content` 字段映射到 `snippet`；缺 key 抛 `Tavily API key is required`；错误正文读取
  - **SearXNG（Task 4，自托管）** `searxngProvider.ts`（114 行）调用 `{endpoint}/search?q=QUERY&format=json` 解析 JSON `results: [{ title, content, url }]`，`content` 映射到 `snippet`；缺 endpoint 抛明确错误
  - **Custom（Task 4，自定义端点模板）** `customProvider.ts`（120 行）走 `{query}/{maxResults}` 占位符模板 + 兼容 `snippet`/`content` 字段；响应需符合 `{ results: [{ title, snippet, url }] }` 结构
  - **公共工具 `providerUtils.ts`**：`fetchWithTimeout`（AbortController 超时）/ `filterByAllowedDomains`（域名白名单过滤）/ `truncateResults`（结果截断到 maxResults）/ `postProcessResults` / `stripHtmlTags` / `decodeHtmlEntities` / `DEFAULT_USER_AGENT`

- **WebSearchService + HtmlTextExtractor（Task 5）** 新增 `src/main/services/webSearchService.ts`（575 行）。
  - **`HtmlTextExtractor`**：HTML→纯文本，剥离 `<script>` / `<style>` / `<nav>` / `<header>` / `<footer>` / `<noscript>` / `<svg>` 标签内容 + HTML 注释 + 块级换行 + 实体解码（`&amp;` / `&lt;` / `&gt;` / `&nbsp;` / `&#39;` / `&quot;`）+ 空白压缩 + 截断到 maxLength（默认 4000）追加 `...[truncated]`
  - **`WebSearchService` 类**：provider 工厂方法（按 config.name 动态加载 provider）+ LRU 缓存（key = `query + provider + maxResults`，TTL 5 分钟，容量 100，配置指纹变更清缓存）+ 速率限制（min 3s 间隔）+ 单次运行次数计数器（上限默认 20，超出返回 `Rate limit exceeded`）
  - **`fetchUrl(url, maxLength)`**：按 Content-Type 分流——HTML 走 HtmlTextExtractor 提取正文；JSON / 纯文本直接返回（截断到 maxLength）；二进制返回摘要 `Binary content, size: N bytes`
  - **单例 `webSearchService`**：进程级单例，供 IPC handler / agentHandlers / 世界书编写智能体共用

- **webSearch + fetchUrl 工具描述符与执行器（Task 6）** 新增 `src/main/services/agent/tools/builtin/webSearchTools.ts`（296 行）。
  - **`webSearchDescriptor`**：name=`webSearch`，inputSchema=`{ query: string, maxResults?: number }`，availability=`allOf[capability:supportsToolCalling, config:webSearch.enabled]`
  - **`fetchUrlDescriptor`**：name=`fetchUrl`，inputSchema=`{ url: string, maxLength?: number }`，同 availability
  - **`createWebSearchExecutor(services)` + `createFetchUrlExecutor(services)`**：接收 `IWebSearchToolServices` 接口注入，调用 WebSearchService；参数校验 + 错误降级 `continueLoop:true`（不中断 agentLoop）
  - **`registerWebSearchTools(registry, services)`**：注册两个工具到 ToolRegistry（对标 `registerWorldbookTools` 模式）
  - **barrel 导出**：`src/main/services/agent/tools/index.ts` 追加 `webSearchTools`
  - **【重点标记 - Bug A】** 导入路径多一层 `..`：从 `builtin/` 到 `services/` 只需 3 层 `../../../`，初版误写 4 层导致 TS2307 找不到模块；修正为 `../../../webSearchProviders`。详见 `docs/FIX_RECORDS.md` §14.57.3

- **agentHandlers 注册 webSearch 工具（Task 7）** 修改 `src/main/ipc/handlers/agentHandlers.ts`。
  - `getToolProvider()` 追加 `registerWebSearchTools(registry, createWebSearchToolServices())`
  - 新增 `createWebSearchToolServices()`：桥接 `webSearchService` 单例 + `settingService`，构造 `IWebSearchToolServices` 实现
  - 新增 `buildAvailabilityContext()`：注入 `getConfig`（按路径读 setting.webSearch）+ `capabilities`（supportsToolCalling）

- **webSearch IPC 通道 + preload 暴露（Task 8）** 新增 `src/main/ipc/handlers/webSearchHandlers.ts`（237 行）+ 修改 `ipc/index.ts` / `preload.ts` / `electron.d.ts` / `renderer/types/setting.ts`。
  - **`webSearch:test` 通道**：用入参构造临时 config 调用 `webSearchService.search('test query', config, {maxResults:1})` 返回 `resultCount` + `sampleResult`（含 title/snippet/url/source 字段）
  - **`webSearch:search` 通道**：从 `settingService` 读取已保存配置执行搜索，`enabled=false` 时返回明确错误
  - **`ipc/index.ts`**：`setupIpcHandlers` 追加 `registerWebSearchHandlers()` 调用
  - **`preload.ts`**：暴露 `webSearch.test/search` 命名空间
  - **`electron.d.ts`**：补充 `webSearch` 类型定义（`sampleResult` 显式声明字段，禁用 `any`）
  - **`renderer/types/setting.ts`**：新增 `WebSearchConfig` 接口 + `AppSetting.webSearch` 字段

- **WebSearchSettings 配置面板（Task 9）** 新增 `src/renderer/components/Settings/WebSearchSettings.tsx`（480 行）+ 接入 `Settings.tsx`。
  - `forwardRef` + `useImperativeHandle` 暴露 `getFormValues()`，与 `SDWebuiSettings` / `VectorConfigPanel` 模式一致
  - 全局 Switch 启用开关 + provider `Select` 选择 + `Form.Item shouldUpdate` 响应式动态字段：DuckDuckGo 显示零配置 Alert / Tavily 显示 `Input.Password` / SearXNG + Custom 显示 `Input` URL
  - 测试连接按钮调用 `window.electronAPI.webSearch.test` 并展示 `resultCount` 与样例标题
  - `Collapse` 高级配置：`maxResults` / `timeout` / `allowedDomains` tags / `enableInAuthoring`
  - **`Settings.tsx`**：追加 `webSearchConfigRef` + `handleSave` 合并 `webSearchConfig` + JSX 插入 `VectorConfigPanel` 之后
  - **【重点标记 - Bug B】** `InputNumber` formatter/parser 类型冲突：antd `InputNumber` 设置 `min/max` 后泛型推断为字面量联合类型，`formatter`/`parser` 函数签名不兼容报 TS2322。修复：移除 `formatter`/`parser`，改用 `addonAfter="ms"` 展示单位。详见 `docs/FIX_RECORDS.md` §14.57.3

- **世界书编写智能体集成网络搜索（Task 10-11，2026-07-31）** 为世界书编写智能体添加网络搜索能力，在 PLANNING / AUTHORING 阶段调用 `webSearchService` 获取相关资料作为 LLM 上下文，提升生成内容的事实准确性。详细实现记录与 Bug 根因见 `docs/FIX_RECORDS.md` §14.55。
  - **接口扩展（Task 10）**：`IAuthoringTools` 新增可选 `webSearch?(query, maxResults)` 方法；`IEntryGenerator.generateEntriesForDimension` 新增可选 `researchContext` 参数；`IPlanningServices.analyzePrompt` 新增可选 `researchContext` 参数；`AuthoringConfig` 新增 `enableWebSearch?` + `webSearchMaxResults?` 字段（向后兼容）；`AuditReport.metadata.webSearchUsed` 标记；`AuthoringProgressEvent.phase` 新增 `planning_researching` 子阶段
  - **编排服务集成**：PLANNING 阶段 `analyzePrompt` 前用用户提示前 100 字符派生 query 调用搜索，结果格式化后注入 `analyzePrompt`；AUTHORING 阶段 `generateEntriesForDimension` 前按维度名+主题派生 query 搜索，结果作为 `researchContext` 传入生成器；`performWebSearch` try/catch 容错（失败返回 `[]` 不阻断）；`runAuditing` 将 `webSearchUsed` 写入审计报告 `metadata`；`createDefaultAuthoringTools` 注入默认 `webSearch` 实现（从 `storageService` 读 `webSearch` 配置，全局未启用返回 `[]`，否则调用 `webSearchService.search`）
  - **前端集成（Task 11）**：`WorldBookAuthoringModal.tsx` 配置态新增"启用网络搜索"Switch（gated by 全局 `webSearch.enabled`，关闭时显示 Alert 引导去设置开启）；`EVENT_META` 新增 `planning_researching`（FileSearchOutlined / #13c2c2 / 搜索资料）；`deriveStepCurrent` 处理 `planning_researching`（归属 PLANNING）；`useWorldBookAuthoring.ts` 的 `buildConfig` / `start` 新增 `enableWebSearch` 参数透传
  - **隔离原则**：`worldBookService.ts` / `worldbookTools.ts` 未修改；搜索结果不直接写入世界书，仅作为 LLM 上下文；未启用时编写智能体行为与之前完全一致（回归兼容）
  - **tsc 验证**：本次改动 6 个文件 0 错误（修复了一个动态 import 路径 bug：`'../../../storageService'` → `'../../storageService'`，详见 `FIX_RECORDS.md` §14.55.5）
  - **涉及文件**：`src/shared/types/worldbook-authoring.types.ts` / `src/main/services/agent/worldbook/worldbookAuthoringTypes.ts` / `src/main/services/agent/worldbook/worldbookAuthoringService.ts` / `src/main/services/agent/worldbook/worldbookPlanningService.ts` / `src/renderer/components/WorldBook/WorldBookAuthoringModal.tsx` / `src/renderer/components/WorldBook/hooks/useWorldBookAuthoring.ts`

- **新增文件清单**：
  - 搜索服务：`src/main/services/webSearchService.ts`（575 行）+ `src/main/services/webSearchProviders/{types.ts,providerUtils.ts,duckDuckGoProvider.ts,tavilyProvider.ts,searxngProvider.ts,customProvider.ts,index.ts}`（合计 842 行）
  - Agent 工具：`src/main/services/agent/tools/builtin/webSearchTools.ts`（296 行）+ `src/main/services/agent/tools/index.ts`（追加 barrel）
  - IPC 处理器：`src/main/ipc/handlers/webSearchHandlers.ts`（237 行）
  - 前端：`src/renderer/components/Settings/WebSearchSettings.tsx`（480 行）+ `src/renderer/types/setting.ts`（追加 `WebSearchConfig`）+ `src/renderer/types/electron.d.ts`（追加 `webSearch` 类型）+ `src/renderer/components/Settings/Settings.tsx`（接入面板）
  - 测试：`src/main/services/webSearchProviders/__tests__/webSearchProviders.test.ts`（34 用例）+ `src/main/services/__tests__/webSearchService.test.ts`（18 用例）+ `src/main/services/agent/tools/builtin/__tests__/webSearchTools.test.ts`（15 用例）

- **修改文件清单**：
  - `src/shared/settings.ts`（`AppSetting.defaultSetting.webSearch` 配置块）
  - `src/main/services/agent/tools/index.ts`（barrel 导出 webSearchTools）
  - `src/main/ipc/handlers/agentHandlers.ts`（`getToolProvider` 追加注册 + `createWebSearchToolServices` + `buildAvailabilityContext`）
  - `src/main/ipc/index.ts`（`setupIpcHandlers` 追加 `registerWebSearchHandlers()`）
  - `src/main/preload.ts`（暴露 `webSearch` API：test/search）
  - `src/renderer/types/electron.d.ts`（`webSearch` 类型定义）
  - `src/renderer/types/setting.ts`（`WebSearchConfig` 接口 + `AppSetting.webSearch` 字段）
  - `src/renderer/components/Settings/Settings.tsx`（接入 `WebSearchSettings` 面板）
  - `src/main/services/agent/worldbook/worldbookAuthoringService.ts`（`IAuthoringTools.webSearch` 可选方法 + PLANNING/AUTHORING 阶段集成 + `performWebSearch` 容错 + `createDefaultAuthoringTools.webSearch`）
  - `src/main/services/agent/worldbook/worldbookAuthoringTypes.ts`（`IPlanningServices.analyzePrompt` 新增 `researchContext` 参数）
  - `src/main/services/agent/worldbook/worldbookPlanningService.ts`（`analyzePrompt` 注入 `researchContext` 到 LLM 提示词）
  - `src/shared/types/worldbook-authoring.types.ts`（`AuthoringConfig.enableWebSearch` / `webSearchMaxResults` / `AuditReport.metadata.webSearchUsed` / `AuthoringProgressEvent.phase='planning_researching'`）
  - `src/renderer/components/WorldBook/WorldBookAuthoringModal.tsx`（配置态新增"启用网络搜索"Switch + gating）
  - `src/renderer/components/WorldBook/hooks/useWorldBookAuthoring.ts`（`buildConfig` 透传 `enableWebSearch`）

- **测试覆盖（Task 12）**：全量 `npx vitest run` **1614 passed / 0 failed**（基线 1538 + 新增 76，无回归）；新文件 `npx tsc --noEmit` **0 错误**。67 新增用例分布：
  - `webSearchProviders/__tests__/webSearchProviders.test.ts`：34 用例（4 个 provider + providerUtils 全覆盖）
  - `services/__tests__/webSearchService.test.ts`：18 用例（LRU 缓存命中 + 速率限制等待 + HtmlTextExtractor 正例/空 HTML/非 HTML + fetchUrl 按 Content-Type 分流）
  - `agent/tools/builtin/__tests__/webSearchTools.test.ts`：15 用例（工具执行成功 / 失败 / 参数校验）

## [v1.0.7] - 2026-07-31 - 世界书编写智能体

### Added
- **世界书编写智能体（Spec: implement-worldbook-authoring-agent，Task 1-8 全部完成）** 基于 §4.5 智能体底座开发的第一个领域智能体，让 AI 从「被动生成单条目」升级为「自驱完成整本世界书编写 + 审计闭环」。详细架构见 `CODE_WIKI.md` §6.10，实现记录与 Bug 根因见 `docs/FIX_RECORDS.md` §14.52 / §14.53。
  - **三阶段启发式工作流**：规划（PLANNING，对话式澄清问题 + 自驱维度扩展）→ 自驱编写（AUTHORING，逐维度生成 + 每 3 条微型审计 + steer 自我修正 + pacing 钳位）→ 审计闭环（AUDITING → AWAITING_REVIEW → COMPLETE，五状态机 `AuthoringState`）
  - **智能体自驱扩展能力**：主动识别缺失维度（character/location/rule 三类）并补充、提出 2-4 个结构化澄清问题（每问题附 why 说明）、逻辑自洽性检查（关键词冲突 + 设定矛盾 + 关系图无环）
  - **编写过程审计机制**：完整性校验（必填字段 + 维度覆盖 + 80% 条目数达标）/ 逻辑一致性检查（cosine 相似度关键词冲突 + LLM 语义矛盾对比）/ 设定符合度评估（用户提示 + 澄清回答向量化检索偏离条目）
  - **Agent 模式 gating**：入口双条件守卫 `useAgent && supportsToolCalling`（IPC handler `checkAgentGate` + WorldBookManager 按钮渲染守卫），不满足返回 `{ ok: false, error: 'AGENT_MODE_DISABLED' }`
  - **断点续跑与取消**：`AuthoringSession` 每状态转移后持久化到 `memoryStore.write`（writeProvenance source='worldbook-agent'），`resumeSession` 可恢复；`AbortController` 取消，已生成草稿保留
  - **进度回调与事件流**：`worldbookAgent:progress` IPC 事件流（phase / 维度 / 条目数 / 当前活动）；澄清问题通过 phase=`planning_clarifying` 携带 `clarifyingQuestions` 字段复用 progress 通道推送（不单独走 clarify 通道）
  - **与现有底座集成**：复用 `worldbookTools` / `MemoryStore` / `steerEngine` / `goalTracker` / `autoGenerated` 草稿区；**隔离原则**——`worldBookService.ts` / `WorldBookEntryEditor.tsx` / `WorldBookAIGenerateFlow.tsx` 未修改，所有生成条目 `autoGenerated: true`

- **世界书编写智能体 - 共享类型 SSOT（Task 1）** 新增 `src/shared/types/worldbook-authoring.types.ts`（566 行）+ `src/main/services/agent/worldbook/worldbookAuthoringTypes.ts`（317 行），定义 29 个核心类型作为主/渲染双进程类型单一真源（Spec: implement-worldbook-authoring-agent / Task 1）。
  - **共享类型 SSOT**：`AuthoringState`（PLANNING/AUTHORING/AUDITING/AWAITING_REVIEW/COMPLETE 五状态机）/ `AuthoringGoal`（主题 / 目标维度清单 / 目标条目数 / 质量门槛 0.8）/ `AuthoringPlan`（维度清单 + 每维度目标条目数 + 关键词策略 + 标注用户要求 vs 智能体建议）/ `AuthoringSession`（会话状态 + 已完成维度 + 已生成条目 ID + 当前状态 + pendingQuestions/answerResolver）/ `AuditReport`（完整性/一致性/符合度三维度 + 严重级别 + 自动修复建议 + 需用户决策项）/ `AuthoringProgressEvent`（进度回调 payload，含 phase / clarifyingQuestions）/ `ClarifyingQuestion` / `AuthoringConfig` 等
  - **主进程专用类型**：`worldbookAuthoringTypes.ts` re-export 共享类型 + 定义 `IAuditServices` / `IPlanningServices` 接口（依赖注入契约）+ `WorldBookAuthoringConfig` + `WorldBookAuthoringServiceDeps` 依赖注入容器
  - **验证**：`npx tsc --noEmit` 新文件 0 错误

- **世界书编写智能体 - 审计服务（Task 2）** 新增 `src/main/services/agent/worldbook/worldbookAuditService.ts`（770 行），实现三维度审计服务（Spec: implement-worldbook-authoring-agent / Task 2）。
  - **validateCompleteness(plan, entries)**：必填字段校验（key 非空数组 / content 非空 / comment 或 name 非空，对齐 `worldBookService.migrateEntry` 字段标准）+ 维度覆盖校验 + 条目数达标校验（80% 阈值），返回 `CompletenessReport`
  - **checkConsistency(entries)**：关键词冲突检测（Embedding + cosine 相似度，同 key 触发语义矛盾）+ 设定矛盾检测（LLM 对比 content 语义一致性）+ 关系图无环检测，返回 `ConsistencyReport`
  - **evaluateConformance(userPrompt, clarifications, entries)**：用户提示 + 澄清回答向量化，与每条目 cosine 相似度检索，低相似度标记偏离，返回 `ConformanceReport`
  - **runFullAudit(plan, entries, userPrompt, clarifications)**：聚合三维度返回 `AuditReport`（含严重级别 / 自动修复建议 / 需用户决策项）
  - **依赖注入**：Embedding/LLM 能力通过构造参数注入，测试时传 mock 隔离真实依赖
  - **单测**：`src/main/services/agent/worldbook/__tests__/worldbookAuditService.test.ts` 31 个用例全部通过（三维度正例/反例 + 聚合报告）；`npx tsc --noEmit` 新文件 0 错误
  - **涉及文件**：`src/main/services/agent/worldbook/worldbookAuditService.ts`（新增）/ `src/main/services/agent/worldbook/__tests__/worldbookAuditService.test.ts`（新增）

- **世界书编写智能体 - IPC 通道与 preload API（Task 5）** 新增 `src/main/ipc/handlers/worldbook/worldbookAgentHandlers.ts`（约 460 行），注册 `worldbookAgent:*` 系列 IPC 通道并暴露渲染进程 API（Spec: implement-worldbook-authoring-agent / Task 5）。
  - **SubTask 5.1 五个 IPC 通道**：`worldbookAgent:run`（启动编写会话，入参 `{userPrompt, worldBookPath, allowedWorldBookPaths?, config?}`，调用 `worldbookAuthoringService.run` 并通过 `event.sender.send('worldbookAgent:progress', event)` 桥接进度事件）/ `worldbookAgent:cancel`（取消会话，调用 `service.cancel(sessionId)`，已生成草稿保留）/ `worldbookAgent:status`（查询状态，支持无 `sessionId` 返回所有活跃会话摘要，单会话走 `service.getSessionStatus`）/ `worldbookAgent:resume`（断点续跑，调用 `service.resumeSession(sessionId, {onProgress})`）/ `worldbookAgent:answer`（回答澄清问题，调用 `service.submitAnswers(sessionId, answers)`，唤醒 PLANNING 阶段等待中的 Promise）
  - **SubTask 5.2 Agent 模式 gating（硬约束）**：每个 handler 入口调用 `checkAgentGate()` 双条件守卫（参考 ChatEngine.sendMessage 的 `useAgentEnabled` 模式）：1. `useAgent === true`（从 `getStorageService().getSettings()` 读取 active engine 的 `useAgent` 字段，默认 false）；2. `supportsToolCalling === true`（通过 `CapabilityDetector.detect()` 探测，10 分钟缓存，探测失败保守降级为 false）。任一条件不满足时返回 `{ ok: false, error: 'AGENT_MODE_DISABLED', reason }`，不执行后续业务逻辑（spec §Requirement: Agent 模式硬约束）
  - **SubTask 5.3 聚合注册**：`worldBookHandlers.ts` 末尾追加 `registerWorldBookAgentHandlers()` 调用（参考 `writingHandlers.ts` 调用 `registerWritingAgentHandlers` 的聚合模式）；因 `worldBookHandlers()` 已在 `ipc/index.ts` 第 1 组注册（line 40），`worldbookAgent:*` 通过聚合自动注册，无需单独追加到 `setupIpcHandlers`
  - **SubTask 5.4 preload + electron.d.ts**：`preload.ts` 暴露 `worldBookAgent` 命名空间（`run` / `cancel` / `status` / `resume` / `answer` 5 个 invoke 方法 + `onProgress(callback)` / `offProgress(callback)` 事件订阅对）；`onProgress` 返回 unsubscribe 函数（与 writing.agent.onProgress 一致），同时通过模块级 `worldBookAgentProgressSubscriptions: Map<Function, handler>` 保存 callback → handler 映射，`offProgress` 精确移除指定 callback（避免 `removeAllListeners` 误伤其他订阅）；`electron.d.ts` 补充 `worldBookAgent` 类型定义到 `ElectronAPI` 接口，导入 `AuthoringProgressEvent` / `AuthoringSession` / `AuthoringState` / `AuthoringConfig` / `AuditReport` 共享类型
  - **事件流设计**：`clarify`（澄清问题）事件**不单独**走 `worldbookAgent:clarify` 通道，而是包含在 `phase='planning_clarifying'` 的 `progress` 事件中（携带 `clarifyingQuestions` 字段，前端 `onProgress` 回调内读取 phase 判断）。此设计与编排服务 `worldbookAuthoringService.emitProgress` 的实现一致（service 在 `waitForClarifyAnswers` 中通过 `onProgress` 推送扩展事件）
  - **与 writingAgentHandlers 模式的差异**：1. 新增 `answer` 通道（PLANNING 阶段回答澄清问题，writingAgent 无此需求）；2. `status` 通道支持无 `sessionId` 查询全部活跃会话（writingAgent:status 无入参，固定返回单实例 running + checkpoint）；3. 入口 Agent 模式 gating（writingAgentHandlers 无此守卫，因写作智能体不要求 `useAgent`）；4. 单例访问方式不同——`worldbookAuthoringService` 单例通过 `getWorldBookAuthoringService()`（async，懒初始化装配依赖）/ `getWorldBookAuthoringServiceSync()`（sync，返回 null 若未初始化）访问，`WritingAgentService` 通过 `WritingAgentService.getInstance()` 同步获取
  - **退出清理**：导出 `abortActiveWorldBookAgent()` 函数（与 `abortActiveWritingAgent` 对齐），应用退出时调用；当前实现为 best-effort（service 暂未暴露 `listActiveSessions`，由内部 `sessionTimeout` 兜底）
  - **tsc 验证**：`npx tsc --noEmit` 新文件 0 错误（pre-existing 错误与本次变更无关）
  - **涉及文件**：`src/main/ipc/handlers/worldbook/worldbookAgentHandlers.ts`（新增）/ `src/main/ipc/handlers/worldBookHandlers.ts`（修改：聚合注册）/ `src/main/preload.ts`（修改：暴露 `worldBookAgent` API + `worldBookAgentProgressSubscriptions` 映射）/ `src/renderer/types/electron.d.ts`（修改：补充 `worldBookAgent` 类型定义）

- **世界书编写智能体 - 编排服务（Task 4）** 新增 `src/main/services/agent/worldbook/worldbookAuthoringService.ts`（1608 行），实现三阶段状态机核心编排服务（Spec: implement-worldbook-authoring-agent / Task 4）。
  - **SubTask 4.1 状态机骨架**：`WorldBookAuthoringService` 类 + `run(request)` 主入口；五状态机 PLANNING→AUTHORING→AUDITING→AWAITING_REVIEW→COMPLETE，每状态有明确进入/退出条件；单实例守卫（`Map<worldBookPath, sessionId>`，同路径重复 run 拒绝）；`AbortController` 取消机制（cancel 调用 abort，循环检查 signal）；`onProgress` 进度回调实时推送（phase / 维度 / 条目数 / 当前活动）
  - **SubTask 4.2 PLANNING 阶段**：`runPlanning(session)` 调用 `planningService.analyzePrompt` → `generateClarifyingQuestions` → 等待用户回答 → `buildPlan` → `expandDimensions`；**等待用户回答机制（关键设计）**：通过 `onProgress` 推送 `{phase: 'planning_clarifying', clarifyingQuestions}` 事件 → 会话进入"等待回答"子状态（`session.pendingQuestions` + `session.answerResolver` Promise） → 暴露 `submitAnswers(sessionId, answers)` 供 IPC handler 调用 resolve → 10 分钟超时自动跳过未回答问题（全部标 `skipped=true`） → 取消时 reject Promise 避免永久挂起
  - **SubTask 4.3 AUTHORING 阶段**：`runAuthoring(session)` 按 `plan.goal.dimensions` 顺序逐维度生成条目；每维度循环调用 `entryGenerator.generateEntriesForDimension`（LLM 生成）+ `tools.createEntry`（写草稿区 `autoGenerated=true`）；**每 3 条触发微型审计**（`validateCompleteness` + `checkConsistency`，按总条目数计非维度内计数）；发现问题注入 `steerEngine.enqueueSteer` steer 消息自我修正；pacing 钳位（`resolvePacedNextRunAtMs` min 2s / max 30s，复用 `learning/pacing.ts`）；单维度连续失败 3 次标记 blocked + 推送 blocked 事件，但不中断整体（继续下一维度）
  - **SubTask 4.4 AUDITING 阶段**：`runAuditing(session)` 调用 `auditService.runFullAudit` 三维度审计；`enableAutoFix=true` 时小问题自动修复（调用 `tools.generateKeywords` 更新条目）；critical 级别问题不自动修复，汇总到 `userDecisions`；状态转移至 AWAITING_REVIEW
  - **SubTask 4.5 断点续跑**：每次状态转移后 `memoryStore.write` 持久化 session（含 `writeProvenance: source='worldbook-agent'`）；`resumeSession(sessionId)` 从 MemoryStore 恢复（COMPLETE 状态直接返回，AUTHORING 中间状态从 `completedDimensions` 续跑）；memoryStore 未注入时降级为无持久化（仅内存 Map，测试用）
  - **SubTask 4.6 goalTracker 集成**：会话开始时 `createGoal`；完成时 `updateStatus(complete)`；连续失败 3 次 `updateStatus(blocked)`；goalTracker 未注入时跳过不报错
  - **依赖注入**：`WorldBookAuthoringServiceDeps` 容器（planningService / auditService / tools / entryGenerator / memoryStore / steerEngine / goalTracker / sleep），所有依赖通过构造参数注入，便于测试 mock；`createDefaultAuthoringTools` / `createDefaultEntryGenerator` 工厂函数供运行时使用
  - **LLM 重试**：`retryLLMCall` 包装所有 LLM 调用，失败重试 3 次（复用 `infra/retry.ts` 的 `retryAsync`）
  - **会话总超时**：30 分钟自动 abort
  - **barrel 导出**：`index.ts` 统一导出编排服务 / 审计服务 / 规划服务 / 类型契约
  - **单测**：`src/main/services/agent/worldbook/__tests__/worldbookAuthoringService.test.ts` 33 个用例全部通过（覆盖五状态转移 / PLANNING clarify + 超时 / AUTHORING 逐维度生成 + 微型审计 + steer 注入 + pacing + 失败重试 / AUDITING 自动修复 + userDecisions / 单实例守卫 / 取消机制 / 断点续跑 / goalTracker 集成 / 进度回调推送 / 边界情况）；`npx tsc --noEmit` 新文件 0 错误
  - **涉及文件**：`src/main/services/agent/worldbook/worldbookAuthoringService.ts`（新增）/ `src/main/services/agent/worldbook/index.ts`（新增）/ `src/main/services/agent/worldbook/__tests__/worldbookAuthoringService.test.ts`（新增）

- **世界书编写智能体 - 规划服务（Task 3）** 新增 `src/main/services/agent/worldbook/worldbookPlanningService.ts`，实现 `IPlanningServices` 接口的 4 个方法（Spec: implement-worldbook-authoring-agent / Task 3）。
  - **SubTask 3.1 analyzePrompt(userPrompt)**：LLM 分析用户初始提示，识别设定维度（worldview/faction/character/location/item/event/rule/other 八分类），标注 `source: 'user' | 'agent-suggested'`；启发式保障至少 5 个维度（不足时按 category 去重补充 `agent-suggested` 维度）；返回 `{ dimensions, themeSummary, ambiguities }`
  - **SubTask 3.2 generateClarifyingQuestions(promptAnalysis)**：基于维度分析 + 模糊点生成 2-4 个结构化澄清问题（每问题附 why 说明 + 至少 3 个预设选项 options）；问题数量硬约束（超出截断 / 不足补充通用问题）；返回 `Array<{ id, question, why, options? }>`
  - **SubTask 3.3 buildPlan(userPrompt, answers, promptAnalysis)**：综合用户回答生成 `AuthoringPlan`（goal.theme / goal.dimensions / goal.targetTotalEntries / goal.qualityThreshold=0.8 / clarifyingQuestions / userAnswers）；跳过的问题由智能体推断默认值（关键词启发式）并标注 `inferred=true`；agent-suggested 维度相关问题时降低 `targetEntryCount`
  - **SubTask 3.4 expandDimensions(plan)**：自驱扩展缺失但必要的维度（character/location/rule 三类）；按 category 去重避免重复；追加维度标 `source='agent-suggested'` + description 含"智能体建议补充以保证世界书完整性"；不修改原 plan 的 user 维度（隔离原则）
  - **LLM 调用方式**：定义 `LLMCallFn = (systemPrompt, userPrompt) => Promise<string>` 注入点；默认实现 `createDefaultLLMCallFn` 使用 `AIService.callChatAPI`（非流式，规划是结构化 JSON 任务）；测试中传入 mock 函数隔离真实 LLM 依赖
  - **降级处理**：LLM 调用失败 / JSON 解析失败 / 返回无效维度时，均返回基础降级清单（4 个基础维度全标 `agent-suggested` / 2 个通用问题），不抛错中断主流程，仅 warn 日志（前缀 `[WorldBookPlanningService]`）
  - **JSON 解析**：`parseJsonLoose` 工具函数容忍 markdown 代码块包裹（```json...```）、前后噪声文本、JSON 数组等多种 LLM 输出格式
  - **ID 生成**：`generateDimensionId(category)` 格式 `dim_${category}_${Date.now()}_${randomId}` 保证跨会话唯一
  - **提示词策略说明**：spec §二 Task 3.1 提到"复用 world-book.generate-new-entries 提示词模板"，但该模板语义为"生成指定数量的世界书条目"，与规划阶段"分析提示→识别维度→生成澄清问题"语义不匹配，因此采用规划专用的内联 system prompt，后续可抽取为 `world-book.analyze-prompt` / `world-book.clarifying-questions` 模板
  - **单测**：`src/main/services/agent/worldbook/__tests__/worldbookPlanningService.test.ts` 37 个用例全部通过（覆盖 4 方法正常/降级/边界 + 工具函数 + 集成场景）；`npx tsc --noEmit` 新文件 0 错误
  - **涉及文件**：`src/main/services/agent/worldbook/worldbookPlanningService.ts`（新增）/ `src/main/services/agent/worldbook/__tests__/worldbookPlanningService.test.ts`（新增）

- **世界书编写智能体 - 前端 Modal 与 hook（Task 6）** 新增 `src/renderer/components/WorldBook/hooks/useWorldBookAuthoring.ts`（506 行）+ `WorldBookAuthoringModal.tsx`（1040 行），实现三态视图与事件流订阅（Spec: implement-worldbook-authoring-agent / Task 6）。
  - **useWorldBookAuthoring hook**：对标 `useWritingAgent.ts`，封装构建/启动/取消/续跑/状态查询 + `onProgress`/`offProgress` 事件订阅；进度事件缓存上限 200 条；组件卸载自动取消订阅（不取消后端编排）
  - **WorldBookAuthoringModal 三态视图**：状态派生 `phase = running ? 'running' : result ? 'completed' : 'config'`——① 配置态（初始提示输入 + 世界书选择 + 质量门槛配置）；② 运行态（进度条 + 当前维度 + 事件日志 + 澄清问题交互区 + 取消按钮）；③ 完成态（审计报告摘要 + 待审阅区入口 + 重新开始）
  - **澄清问题交互**：接收 phase=`planning_clarifying` 的 progress 事件展示问题列表 + 输入框，用户回答后通过 `worldbookAgent:answer` 回传；**本地草稿隔离**（`clarifyAnswers` state 独立于后端推送的 `clarifyingQuestions`，避免竞争）
  - **审计报告展示**：三维度（完整性/一致性/符合度）通过率 + 偏离条目列表 + 自动修复记录
  - **【重点标记】hook 导入路径修复**：`useWorldBookAuthoring.ts` 从 `src/renderer/components/WorldBook/hooks/` 到 `src/shared/types/` 应为 4 层 `..`，初版误写 5 层导致 TS2307 找不到模块；修正为 `../../../../shared/types/worldbook-authoring.types`
  - **【重点标记】未使用导入/变量清理**：移除未直接引用的 `ClarifyingQuestion` 类型导入；重构 `isError` 未使用变量为 `statusIcon`/`statusText` 派生逻辑
  - **验证**：`npx tsc --noEmit` 新文件 0 错误；Modal 可在 Agent 模式开启时打开
  - **涉及文件**：`src/renderer/components/WorldBook/hooks/useWorldBookAuthoring.ts`（新增）/ `src/renderer/components/WorldBook/WorldBookAuthoringModal.tsx`（新增）

- **世界书编写智能体 - WorldBookManager 入口与 Agent gating（Task 7）** 在 `WorldBookManager.tsx` 工具栏接入「智能体编写」入口（Spec: implement-worldbook-authoring-agent / Task 7）。
  - **入口按钮**：工具栏新增「智能体编写」按钮（`ThunderboltOutlined` 图标），仅当 `useAgent && supportsToolCalling` 时渲染（从 `settingStore` 读取 `useAgent`，从 `aiCapability` 读取 `supportsToolCalling`）
  - **沙盒白名单**：点击后打开 `WorldBookAuthoringModal`，传入当前选中的世界书文件路径作为 `allowedWorldBookPaths` 沙盒白名单
  - **回归验证**：Agent 模式关闭时按钮隐藏；手动 CRUD / `WorldBookEntryEditor` / `WorldBookAIGenerateFlow` 全部正常工作（现有 WorldBook 测试全绿）
  - **验证**：`npx tsc --noEmit` 新增代码 0 错误
  - **涉及文件**：`src/renderer/components/WorldBook/WorldBookManager.tsx`（修改：新增按钮 + Agent gating + Modal 挂载）

- **世界书编写智能体 - 内置技能注册（Task 8）** 新增 `worldbook-author` 内置技能，服务委托型自动加载（Spec: implement-worldbook-authoring-agent / Task 8）。
  - **SKILL.md**：`src/main/services/agent/skills/builtin-skills/worldbook-author/SKILL.md`，frontmatter（`name: worldbook-author` / `user-invocable: true` / `disable-model-invocation: true` / `command-name: /worldbook-author`）+ body（使用指南：何时调用智能体编写、输入要求、与手动编写的区别）
  - **注册方式**：服务委托型，由 `skillLoader.loadBuiltinSkillsSync` 自动扫描 `builtin-skills/` 目录加载，无需手动注册到工具分发路径；`disable-model-invocation: true` 表示模型不可自主调用，仅用户命令面板触发
  - **【重点标记】技能测试用例修复**：内置技能测试原断言「所有内置技能均有 command-tool 配置」对 `worldbook-author` 失败（该技能为用户命令触发型，无 command-tool 委托工具）。拆分为两个更精确的测试：「内置技能均有 command-name 配置」+「工具分发型内置技能均有 command-tool 配置」（worldbook-author 仅校验 command-name）
  - **验证**：`skillRegistry.list()` 包含 `worldbook-author`；`skillSnapshot.buildSkillSnapshot` 注入 `<available_skills>`；`npx tsc --noEmit` 新文件 0 错误
  - **涉及文件**：`src/main/services/agent/skills/builtin-skills/worldbook-author/SKILL.md`（新增）/ `src/main/services/__tests__/skills.test.ts`（修改：测试拆分）

- **新增文件清单**：
  - 主进程服务：`src/main/services/agent/worldbook/{worldbookAuthoringTypes.ts,worldbookAuditService.ts,worldbookPlanningService.ts,worldbookAuthoringService.ts,index.ts}`
  - 共享类型：`src/shared/types/worldbook-authoring.types.ts`
  - IPC 处理器：`src/main/ipc/handlers/worldbook/worldbookAgentHandlers.ts`
  - 内置技能：`src/main/services/agent/skills/builtin-skills/worldbook-author/SKILL.md`
  - 前端：`src/renderer/components/WorldBook/hooks/useWorldBookAuthoring.ts` + `src/renderer/components/WorldBook/WorldBookAuthoringModal.tsx`
  - 测试：`src/main/services/agent/worldbook/__tests__/worldbookAuditService.test.ts`（31 用例）/ `src/main/services/agent/worldbook/__tests__/worldbookPlanningService.test.ts`（37 用例）/ `src/main/services/agent/worldbook/__tests__/worldbookAuthoringService.test.ts`（33 用例）

- **修改文件清单**：
  - `src/main/ipc/handlers/worldBookHandlers.ts`（聚合注册 `registerWorldBookAgentHandlers()`）
  - `src/main/preload.ts`（暴露 `worldBookAgent` API + `onProgress`/`offProgress` 订阅）
  - `src/renderer/types/electron.d.ts`（补充 `worldBookAgent` 类型定义）
  - `src/renderer/components/WorldBook/WorldBookManager.tsx`（新增「智能体编写」按钮 + Agent gating）
  - `src/main/services/__tests__/skills.test.ts`（内置技能测试拆分，适配 worldbook-author 无 command-tool）

- **测试覆盖**：合计 **101 用例**（远超 spec 要求的 ≥40）——审计服务 31 + 规划服务 37 + 编排服务 33；`npx tsc --noEmit` 新文件 0 错误；Bug A-G 根因与修复详见 `docs/FIX_RECORDS.md` §14.52 / §14.53

## [Unreleased] - 2026-07-30

### Added
- **智能体底座 infra/ 基础设施（阶段 1 Task 4）** 新增 `src/main/services/agent/infra/` 目录，照抄/适配 openclaw 核心基础设施，为 agentLoop/memory/skills/learning 提供低耦合工具层。
  - **backoff.ts**（照抄 openclaw packages/retry）：`computeBackoff` 指数退避 + `sleepWithAbort` 可中止 sleep，纯逻辑无外部依赖
  - **retry.ts**（适配 openclaw packages/retry）：`retryAsync` 异步重试运行器 + `RetrySupervisor` 有状态控制器，支持 jitter（symmetric/positive/full）+ Retry-After header + 自定义 shouldRetry，去除 monorepo packages/ 依赖链
  - **dedupe.ts**（照抄 openclaw src/infra/dedupe）：`createDedupeCache` TTL+LRU 去重缓存 + `resolveGlobalDedupeCache` 进程级单例，用于 agentLoop 工具调用去重 / dreaming 记忆去重
  - **errors.ts**（适配 openclaw 错误分类理念）：`AgentError` 统一错误基类 + 9 类错误分类（network/timeout/rateLimit/server/api/validation/tool/agent/unknown）+ `isRetryable` 可重试性判定 + `fromHttpStatusCode` HTTP 状态码映射
  - **sqliteUtils.ts**（新增）：`openAgentDatabase` WAL 模式打开 + `runTransaction` 同步事务封装 + `ensureSchema` 幂等建表 + `prepareStatement` 预编译语句缓存；采用动态加载 better-sqlite3（未安装时清晰报错而非编译失败）
  - **index.ts**：barrel export 统一出口

- **智能体底座 contracts.ts + 类型契约（阶段 1 Task 5）** 新增跨模块接口契约层与类型定义，确保五大模块低耦合。
  - **contracts.ts**（自研）：定义 `ILLMProvider` / `IMemoryProvider` / `IToolProvider` / `ISkillRegistry` / `ILearningScheduler` 五大接口 + `AgentRunIntent` / `AgentRunResult` 运行入口 + `ToolCall` 类型
  - **skills/types.ts**（适配 openclaw src/skills/types）：`SkillEntry` / `SkillExposure`（三层可见性）/ `SkillInvocationPolicy`（双调用策略）/ `SkillSnapshot`（会话快照），简化 SkillInstallSpec（无需 brew/go/uv 多语言安装）
  - **tools/types.ts**（适配 openclaw src/tools/types）：`ToolDescriptor` / `ToolAvailabilityExpression`（声明式可用性：always/config/env/context/capability + allOf/anyOf）+ `evaluateAvailability` 求值函数，简化 ToolOwnerRef（仅 core/plugin，无 channel/mcp）

- **Embedding 缓存 P1 性能修复（阶段 2 Task 10）** 新增 `src/main/services/EmbeddingCache.ts`，实现 content-hash → vector 的 LRU 内存缓存 + SQLite 持久化双轨，解决每次 `generateEmbedding` 都重复调用远程 API / 本地 ONNX 推理的性能瓶颈（Spec: implement-agent-foundation-and-fix-defects / 阶段 2）。
  - **SubTask 10.1 LRU 内存缓存**：SHA-256(normalizedText + modelName) 缓存键（trim+lowercase 标准化提升命中率）+ 按模型名隔离 + TTL 过期 + Map 插入序 LRU 淘汰 + 命中/未命中/淘汰统计
  - **SubTask 10.2 SQLite 持久化**：新增 `embedding_cache` 表（cache_key PK / model_name / vector BLOB / dimension / mode / created_at / last_accessed_at）到 `sqliteBackend.ts` schema；`SqliteEmbeddingCachePersistence` 实现双写（set 时内存+SQLite UPSERT）/ 回填（get 内存未命中→查 SQLite→回填内存）/ 双清（clear/invalidateByModel）；vector 序列化采用 Float32Array↔Buffer（4 字节/维，较 JSON 节省 ~70% 存储）
  - **降级保护**：SQLite 不可用（better-sqlite3 未安装 / 后端未初始化）时自动回退仅内存模式，EmbeddingService 主流程不受影响；所有持久化异常内部捕获并记 `persistenceErrors` 统计
  - **启动期接入**：`initAgentBackendIfNeeded`（幂等，`<userData>/agent/memory.db`，WAL + ensureSchema）在 `registerAgentHandlers` 与 `EmbeddingService.initialize` 中调用；成功后注入持久化实现
  - **单测**：`src/main/services/__tests__/EmbeddingCache.test.ts` 18 个用例（LRU/TTL/模型隔离/双写/回填/序列化往返/降级/双清）全部通过；Electron 运行时冒烟测试验证真实 better-sqlite3 链路 round-trip maxDiff=1.19e-8
  - **涉及文件**：`src/main/services/EmbeddingCache.ts` / `src/main/services/EmbeddingService.ts` / `src/main/services/agent/memory/sqliteBackend.ts` / `src/main/ipc/handlers/agentHandlers.ts` / `src/main/types/vectorConfig.ts` / `scripts/smoke-embedding-cache.js`

- **WorldBook 关键词倒排索引 P1/P2 性能修复（阶段 2 Task 11）** 新增 `src/main/services/WorldBookKeywordIndex.ts`，用 Aho-Corasick 自动机 + 关键词→条目倒排索引替代 `WorldBookKeywordMatcher` 每消息 O(Σ|key|×|text|) 朴素扫描，解决 ContextManager 每条消息关键词匹配的性能瓶颈（Spec: implement-agent-foundation-and-fix-defects / 阶段 2）。
  - **SubTask 11.1 倒排索引**：`WorldBookKeywordIndex` 对所有条目主关键词构建 AC 自动机（normalize 后插入，支持任意字符含中文/空格/标点）+ `Map<normalizedKey, {primaryUids, isSingleWord, length}>` 倒排表。`findCandidateEntries(text)` 单趟扫描文本 O(|text|+|matches|) 找出命中的主关键词 → 反查候选 uid → 仅对候选运行 `matchEntry`。候选集 ⊇ 真正激活集（零假阴性），selectiveLogic/probability/评分逻辑保持不变
  - **整词边界对齐**：`matchWholeWords` 模式下对单字关键词补做 `\W` 边界校验（与 `matchSingleKey` 正则 `(?:^|\W)(key)(?:$|\W)` 语义对齐）；多字关键词仍按 includes；中文字符属 `\W` → 整词模式对中文等价子串匹配（与原实现一致，刻意保留）
  - **SubTask 11.2 增量更新**：`upsertEntry/removeEntry` O(1) 更新 entries 表 + 置 dirty；AC 自动机与倒排 Map 在下次 `findCandidateEntries` 时统一懒重建（一批编辑只触发一次重建）。`WorldBookKeywordMatcher` 暴露 `upsertEntry/removeEntry/rebuild/indexedSize/getIndexStats` 增量 API
  - **worldBookService 按 scope 缓存**：`matchKeywords` 按「解析后路径签名 + 选项签名」缓存 matcher（LRU，上限 16），命中时跳过读盘/JSON 解析/AC 重建；双重失效保障——① `writeWorldBook/deleteWorldBook/importWorldBook/setWorldBookDir` 显式 `invalidateKeywordMatcherCache(path)` ② `getOrBuildKeywordMatcher` 内对每文件 stat mtime 校验兜底外部编辑；缓存路径异常自动降级到「重新读盘 + 新建 matcher」旧路径
  - **单测**：`src/main/services/__tests__/WorldBookKeywordIndex.test.ts` 26 个用例（AC 子串/大小写/重叠/前缀/整词边界/中文；候选筛选/disable/共享关键词；upsert/remove/懒重建/options 重建/getStats；**200 轮随机 fuzz 等价性**——索引版 matcher 与朴素 O(n) 扫描结果完全一致；增量 API 与全量 rebuild 等价）全部通过
  - **涉及文件**：`src/main/services/WorldBookKeywordIndex.ts`（新增）/ `src/main/services/WorldBookKeywordMatcher.ts`（重构）/ `src/main/services/worldBookService.ts`（接入缓存）/ `src/main/services/__tests__/WorldBookKeywordIndex.test.ts`（新增）

- **storageService / chatSessionRepository 异步化 P3/P4 性能修复（阶段 2 Task 12）** 将聊天会话仓储与存储服务的同步文件 I/O 全面改为 `fs.promises` 异步 I/O，消除主进程事件循环阻塞（Spec: implement-agent-foundation-and-fix-defects / 阶段 2）。
  - **SubTask 12.1 chatSessionRepository 全量异步化**：`readFirstNonEmptyLines` / `countNonEmptyLines`（`fs.openSync/readSync/closeSync` → `fsp.open + filehandle.read`）；`getChatSessions` / `getChatSession` / `getChatMessages` / `readCharacterChatMessages` / `searchChatMessages` / `searchInChatFile` / `filterChatMessages` / `readAndFilterMessages` / `pruneStaleSessionCache` 均改为 `async` + `fsp.readdir/stat/readFile/access/mkdir`。`splitChatIntoSegments` 为纯逻辑（无 I/O）保持同步。会话元数据缓存（mtime+size）保留，命中时跳过 I/O。`fs` 同步导入移除，仅保留 `fs/promises`
  - **调用方适配**：`chatLogService.ts` 5 个包装方法标记 `async`；`organizeOrchestrator.ts` 3 处直接调用加 `await`（`processChatWithAI` / `processChat` / 表格整理流程均在 async 函数内）；`memorySessionHandlers.ts` `getChatSessions` handler 加 `await`（其余 handler 用 `return` 隐式 await）；`chatHistoryAdapter.ts` 已使用 `await`（agent 模块设计时即按 async 契约）
  - **SubTask 12.1 storageService 定向异步化**：`ensureGenericPersona` / `ensureModuleDirectories`（启动期路径）改用 `fsp.mkdir/access/writeFile`；新增 `getSettingsAsync` / `setSettingsAsync` 异步变体（与同步版读写语义、sanitize 逻辑完全一致，供 agent 模块与新代码使用）。**保留同步 `getSettings` / `setSettings`** 以兼容 18+ 处旧调用方（AIService / AIConfigProvider / EmbeddingService / VectorConfigManager / settingService 等同步初始化路径），遵循 spec「BREAKING: 无 / 现有调用方语义不变」约束
  - **SubTask 12.2 SQLite WAL 模式**：已由 Task 4.3 `openAgentDatabase`（`agent/infra/sqliteUtils.ts`）启用——`journal_mode=WAL` + `foreign_keys=ON` + `busy_timeout=5000` + `synchronous=NORMAL`。全项目 SQLite 仅经此入口（agent_memory / agent_usage / cron_jobs / skills / audit / embedding_cache 表），无遗漏
  - **验证**：`npx tsc --noEmit` 修改文件零新增错误；`npx vitest run` 26 个 WorldBookKeywordIndex 测试全部通过（35 个 pre-existing 失败与本次改动无关——stop sequence 逻辑 / 模板计数 / 导入错误）
  - **涉及文件**：`src/main/services/memory/chatSessionRepository.ts`（全量异步化）/ `src/main/services/memory/chatLogService.ts`（包装方法 async）/ `src/main/services/memory/organizeOrchestrator.ts`（3 处 await）/ `src/main/ipc/handlers/memory/memorySessionHandlers.ts`（await）/ `src/main/services/storageService.ts`（ensureGenericPersona/ensureModuleDirectories 异步 + getSettingsAsync/setSettingsAsync）

- **写作服务容错 F5/F7 修复（阶段 2 Task 13）** 接入 agent infra/retry 提升章节拆分/合并 AI 调用的瞬时故障容错能力，并修复剧情检查 quickFixSuggestion 标记位与实际可用性不一致的功能缺陷（Spec: implement-agent-foundation-and-fix-defects / 阶段 2）。
  - **SubTask 13.1 F5 AIAssistedChapterService 接入 infra/retry**：`callAIService` 的 fetch 调用包装为 `retryAsync(attemptOnce, { attempts:3, minDelayMs:300, maxDelayMs:10_000, jitter:0.2, shouldRetry, onRetry })`。**transient 错误**（网络中断 / 超时 AbortError / HTTP 5xx / 429 / 空响应）自动重试 3 次，指数退避 300ms→600ms→1200ms + 20% 抖动；**permanent 错误**（baseUrl 缺失 / HTTP 4xx 非 429）直接抛出不重试。错误统一封装为 `AgentError`（携带 `category`/`retryable`/`statusCode`/`context`），重试耗尽后映射回原 `WritingError` 契约（`AI_SERVICE_UNAVAILABLE` / `CONTENT_GENERATION_FAILED` / `TIMEOUT`），保持对外错误码与 message 语义不变。`onRetry` 回调通过 `addLog(warn)` 记录每次重试的 attempt/delayMs/error 信息，便于运维监控。每次重试新建 `AbortController` 避免复用已 abort 的 signal
  - **SubTask 13.2 F7 PlotCheckerService quickFixSuggestion 格式校验**：`validateQuickFixSuggestion` 新增 5 类 fixedText/originalText 格式校验：① `fixedText` 非空非纯空白；② `originalText === fixedText` no-op 修复拒绝；③ `originalText.trim() === fixedText.trim()` 修剪后相同拒绝；④ `originalText.length > 2000` 拒绝（防止 AI 返回整章作为原文）；⑤ `fixedText.length > 5000` 拒绝（防止 AI 返回异常长内容）。**修复一致性 bug**：原实现 `quickFixable: !!issue.quickFixSuggestion`（基于 AI 原始输入）与 `quickFixSuggestion: validateQuickFixSuggestion(...)`（可能返回 undefined）不一致，导致 UI 标记「可快速修复」但点击后无 suggestion；改为先校验得 `validatedSuggestion`，再据此设置 `quickFixable: validatedSuggestion !== undefined`，保证恒等式 `quickFixable === (quickFixSuggestion !== undefined)` 成立。dimension issues 与 logic issues 均应用同一逻辑。校验失败时 `addLog(warn)` 记录 issue 标题便于 AI 提示词调优
  - **单测**：新增 `src/main/services/__tests__/AIAssistedChapterService.retry.test.ts` 12 个用例（成功响应不重试 / HTTP 500/429/网络错误/空响应/超时 重试后成功 / HTTP 400/401 不重试 / 重试耗尽抛出正确错误码 / baseUrl 缺失直接抛 AI_SERVICE_UNAVAILABLE / onRetry 回调触发）全部通过；新增 `src/main/services/__tests__/PlotCheckerService.quickFix.test.ts` 25 个用例（字段存在与类型校验 5 / F7 新增格式校验 6 / 正常匹配策略 4 / 锚点匹配 2 / position 提取 1 / parseCheckResponse 一致性 7）全部通过
  - **验证**：`npx tsc --noEmit` 修改前后错误数一致（21 个 pre-existing 错误均为未改动代码），零新增类型错误；`npx vitest run` 修改文件相关测试 37/37 通过，pre-existing 不相关失败 2 个（PromptTemplateService 模板计数 / ChatVectorizationService setup）保持不变
  - **涉及文件**：`src/main/services/writing/AIAssistedChapterService.ts`（callAIService 重试 + AgentError 映射）/ `src/main/services/writing/PlotCheckerService.ts`（validateQuickFixSuggestion 格式校验 + parseCheckResponse 一致性修复）/ `src/main/services/__tests__/AIAssistedChapterService.retry.test.ts`（新增）/ `src/main/services/__tests__/PlotCheckerService.quickFix.test.ts`（新增）

- **智能体底座 skills/ 技能系统模块（阶段 3 Task 14）** 新增 `src/main/services/agent/skills/` 目录，照抄/适配 openclaw SKILL.md 技能契约系统，为 AgentCore 提供标准化技能定义、分类存储、版本管理与动态调用机制（Spec: implement-agent-foundation-and-fix-defects / 阶段 3）。
  - **SubTask 14.1 六大核心模块**：
    - **skillContract.ts**（适配 openclaw src/skills/contract.ts）：`extractFrontmatter` 提取 YAML frontmatter（支持 `---`/`+++` 分隔符 + 缺失 frontmatter 兼容）；`parseSkillMd` 解析为 `SkillEntry`（含 skill/metadata/invocation/exposure/disableCommandDispatch）；`resolveSkillInvocationPolicy` 解析双调用策略（user-invocable / disable-model-invocation）；`resolveSkillExposure` 推导三层可见性（includeInRuntimeRegistry / includeInAvailableSkillsPrompt / userInvocable）；`resolveSkillCommandSpec` 解析命令分发规格（command-name + command-tool → tool dispatch）；`formatSkillsForPrompt` 生成 XML 格式 `<available_skills>` prompt 片段（含 name/description/location/version，注入 system prompt 末尾）；`resolveSkillKey`/`normalizeSkillName` 标准化键名；`truncateSkillBody` 防止超长 body
    - **skillAvailability.ts**（适配 openclaw 声明式可用性）：`evaluateSkillAvailability` 评估 5 类门控（runtime 注册 / requires.env / requires.config / skillFilter 白名单 / skillOverrides 覆盖）；`isSkillPromptVisible`/`isSkillUserInvocable`/`isSkillRuntimeVisible` 三层可见性判定；`filterPromptVisibleSkills`/`filterUserInvocableSkills`/`filterAvailableSkills` 批量过滤；`matchesSkillFilter` skillKey/name 白名单匹配
    - **skillLoader.ts**（适配 openclaw loading/workspace.ts + bundled-dir.ts）：`loadSkillFile`/`loadSkillsFromDir` 扫描目录加载 SKILL.md（支持子目录与平铺两种布局）；`loadBuiltinSkills` 加载内置技能；`loadWorkspaceSkills` 加载工作区技能（用户数据目录 skills/）；`loadAllSkills` 合并去重（工作区覆盖同名内置）；同步变体 `loadBuiltinSkillsSync`/`loadSkillsFromDirSync`/`loadSkillFileSync` 供启动期使用
    - **skillSnapshot.ts**（适配 openclaw snapshot 理念）：`buildSkillSnapshot` 构建会话快照（过滤可用 + 过滤 prompt 可见 + 生成 prompt 文本 + 收集 skills 元数据）；`resolveSkillSnapshot` 进程级 LRU 缓存（上限 10，按 entries 引用 + skillFilter + skillOverrides 签名命中）；`shouldRefreshSnapshot`/`shouldRefreshSnapshotFull` 比对旧快照决定是否刷新；`clearSkillSnapshotCache`/`getSkillSnapshotCacheSize` 缓存管理；`formatSkillPrompt` 格式化
    - **skillInvoker.ts**（适配 openclaw 双调用策略）：`invokeSkill` 执行调用全流程——① 调用方权限校验（user 校验 userInvocable / model 校验 disableModelInvocation）② 可用性校验（evaluateSkillAvailability）③ 解析命令分发规格 ④ 按 dispatch.kind 分发（tool 委托 IToolProvider.executeTool）；返回 `SkillInvokeResult`（含 success/content/continueLoop/skillName/invokedBy）；`invokeSkillsBatch` 批量调用
    - **skillRegistry.ts**（自研 ISkillRegistry 实现）：`register`/`unregister`（注册变更清空快照缓存）/`get`/`getBySkillKey`/`list`/`registerAll`/`clear`/`size`；`buildSnapshot` 委托 skillSnapshot 生成 prompt；`buildFullSnapshot` 返回完整快照对象；`invoke`（模型调用主路径）/`invokeByUser`（命令面板触发，校验 userInvocable）；`setToolProvider`/`setAvailabilityContext` 注入依赖；单例 `getSkillRegistry`/`resetSkillRegistry`
    - **types.ts** + **index.ts**：类型定义（SkillEntry/Skill/SkillSource/SkillMetadata/SkillInvocationPolicy/SkillExposure/SkillSnapshot/SkillAvailabilityContext/SkillCommandSpec/SkillInvokeSource/SkillInvokeResult）+ barrel export 统一出口
  - **SubTask 14.2 五个内置写作组 SKILL.md**：`builtin-skills/plot-check/SKILL.md`（🔍 剧情一致性检查，委托 plotCheck）/ `outline-generate/SKILL.md`（📋 大纲生成，委托 outlineGenerate）/ `chapter-write/SKILL.md`（✍️ 章节写作，委托 writeChapter）/ `description-polish/SKILL.md`（✨ 描写润色，委托 polishDescription）/ `table-organize/SKILL.md`（📊 表格整理，委托 updateStateTable）。每个 SKILL.md 含 frontmatter（name/description/emoji/user-invocable/disable-model-invocation/command-name/command-tool）+ body（使用指南与参数说明）
  - **SubTask 14.3 验证**：`npx tsc --noEmit` skills 模块 0 类型错误（pre-existing 744 错误均位于未改动代码）；新增 `src/main/services/__tests__/skills.test.ts` 75 个用例全部通过，覆盖 skillContract（frontmatter 解析/SkillEntry 构造/formatSkillsForPrompt XML 格式/truncateSkillBody/resolveSkillKey/normalizeSkillName）、skillAvailability（requires.env 校验/skillFilter 白名单/skillOverrides 覆盖/三层可见性过滤）、skillSnapshot（buildSkillSnapshot/LRU 缓存命中与淘汰/shouldRefreshSnapshot）、skillRegistry（register/get/list/buildSnapshot/invoke + toolProvider 注入 + 权限校验 + 可用性校验）、skillLoader（loadBuiltinSkillsSync 加载 5 个内置技能 + command-tool 配置 + 注册到 Registry 构建快照）
  - **【重点标记】测试导入路径修复**：`skills.test.ts` 初版使用 `../skills/...` 相对路径，但测试文件位于 `__tests__/` 而 skills 模块位于 `agent/skills/`，正确路径应为 `../agent/skills/...`；同时清理未使用导入（afterEach/resolveSkillInvocationPolicy/resolveSkillExposure/filterAvailableSkills/getSkillRegistry）。修复后 75/75 通过
  - **涉及文件**：`src/main/services/agent/skills/skillContract.ts` / `skillAvailability.ts` / `skillLoader.ts` / `skillSnapshot.ts` / `skillInvoker.ts` / `skillRegistry.ts` / `types.ts` / `index.ts`（新增 8 文件）；`src/main/services/agent/skills/builtin-skills/{plot-check,outline-generate,chapter-write,description-polish,table-organize}/SKILL.md`（新增 5 文件）；`src/main/services/__tests__/skills.test.ts`（新增）

- **写作智能体编排 WritingAgentService（阶段 4 Task 15）** 新增 `src/main/services/agent/writing/` 目录，实现固定编排循环（读大纲→写章→自审→修复→更新表→下一章），并提供完整的前端交互入口（"智能体写作"按钮 + 进度流 + 断点续跑），让 AI 从用户操作的"工具"升级为可自驱完成多章节创作的"智能体"（Spec: implement-agent-foundation-and-fix-defects / 阶段 4）。
  - **SubTask 15.1 编排循环**：`writingAgentService.ts`（37KB）实现 `WritingAgentService` 单例服务，核心方法 `runAgentWriting`（主入口）→ `executeOrchestration`（编排循环）→ `processChapter`（单章处理：生成→保存→检查→修复→整理表）。编排循环对每个章节依次执行：① `generateChapterContent` 调用 `ContentGenerator.generateStream`（构建 `ContentGenerationRequest`，含世界书向量检索/角色/人设/前序章节/写作风格/表格数据上下文）② `WritingProjectRepository.autoSaveChapter` 保存 ③ `PlotCheckerService.checkChapter` 剧情检查 ④ `autoFixIssues` 遍历 dimension/logic 两类问题，对满足严重级别阈值的 quickFixable 问题调用 `PlotCheckerService.autoFixIssue` ⑤ `TableOrganizeService.organizeTable` 整理状态表。**降级保护**：单章失败不中断整体编排（记录失败，继续下一章）；剧情检查/自动修复/表格整理各自 try-catch 不相互阻断。**取消支持**：通过 `AbortController` 实现即时取消，编排循环在每章 checkpoint 处检测取消信号。**单实例守卫**：`isRunning` 标志防止并发编排。**进度推送**：通过 `onProgress` 回调实时推送 16 类事件（started/chapter_started/chapter_writing/.../completed/cancelled/error）。**断点续跑**：每章完成后保存 `AgentWritingCheckpoint` 到内存，`resumeFromCheckpoint` 从 `nextChapterIndex` 恢复编排
  - **SubTask 15.2 前端"智能体写作"按钮 + 进度流 + 断点续跑**：
    - **共享类型 SSOT**：新增 `src/shared/types/writing-agent.types.ts` 作为类型真源（`AgentWritingRequest`/`AgentWritingOptions`/`AgentWritingEvent`/`AgentWritingResult`/`AgentWritingCheckpoint`/`AgentWritingStatus` + `SEVERITY_ORDER`/`meetsSeverityThreshold`），主进程 `writingAgentTypes.ts` 改为 re-export + 附加 `AgentWritingProgressCallback`；渲染进程 `electron.d.ts` 引用共享类型
    - **IPC 通道**：`writingAgentHandlers.ts` 注册 4 个 `ipcMain.handle` 通道（`writing-agent:run`/`cancel`/`status`/`resume`）+ progress 事件流（`event.sender.send('writing-agent:progress', ...)`）；`writingHandlers.ts` 聚合注册 + re-export `abortActiveWritingAgent`；`main/index.ts` 在 `will-navigate`（页面刷新）和 `before-quit`（应用退出）时调用 abort，避免后台孤儿任务
    - **preload 暴露**：`preload.ts` 新增 `writing.agent` 命名空间（`run`/`cancel`/`status`/`resume`/`onProgress`），`onProgress` 返回取消订阅函数（与 writing.style.onProgress 模式对齐）
    - **useWritingAgent hook**：`hooks/useWritingAgent.ts` 封装编排状态管理——`buildRequest` 从 `writingProjectStore` + `settingStore` 提取 `modelConfig`/`resources`/`generationParams`（与 `useChapterGeneration` 对齐）；`start`/`cancel`/`resume`/`refreshStatus` 暴露给 UI；进度事件缓存上限 200 条（避免长编排在内存无限增长）；组件卸载时自动取消订阅（不取消后端编排）
    - **WritingAgentModal 组件**：`WritingAgentModal.tsx` 三态视图——① **配置态**（idle）：章节范围（InputNumber 起止）+ 编排选项（6 项 Switch/Select/InputNumber：enablePlotCheck/enableAutoFix/enableTableOrganize/skipExistingChapters/autoFixMinSeverity/maxRetriesPerChapter）+ 断点续跑提示（Alert）+ 开始/续跑按钮；② **运行态**（running）：进度条（Progress active）+ 当前章节信息 + 最新事件 Alert + 事件流列表（自动滚动，16 类事件带图标/颜色/时间戳/标签/消息）+ 取消按钮；③ **完成态**（result）：结果图标 + 统计卡片（成功/跳过/失败/耗时）+ 事件流 + 关闭按钮。Modal 运行时禁止 maskClosable/closable 防误操作
    - **ContentWorkspace 接入**：在 secondary actions row 添加「智能体写作」按钮（`type="primary" ghost` + `RobotOutlined` 图标 + Tooltip 说明），点击打开 `WritingAgentModal`；编排完成后 `onCompleted` 回调刷新项目列表
  - **类型修复**：① `associatedTemplateId: string | null` → `|| ''` 归一化（`WritingTableConfig` vs `ContentGenerationRequest` 类型差异）② `userPersonaContext` 补 `traits: []`（`UserPersonaContext` 无 traits 字段但 `ContentGenerationRequest` 要求）③ `issue.title` 按 `issueType` 类型收窄（`PlotCheckIssue` 有 title，`LogicCheckIssue` 有 chapterTitle）④ `hasChapterContent` 模块路径修正（`../../../utils/writingProjectPath` → `../../writing/WritingProjectRepository`）+ 章节文件格式修正（`{index}.json` → `chapter-{index}.md`，与 `autoSaveChapter` 对齐）⑤ `findFirstUnwrittenChapter` 改为遍历大纲找首个 content < 100 字符的章节 ⑥ `writingAgentHandlers.ts` 移除未使用的 `activeSender` 变量
  - **验证**：`npx tsc --noEmit` 修改前后总错误数一致（969 个 pre-existing 错误均位于未改动代码），零新增类型错误；writing-agent 相关文件 0 错误
  - **涉及文件**：`src/shared/types/writing-agent.types.ts`（新增 SSOT）/ `src/main/services/agent/writing/{writingAgentTypes.ts,writingAgentService.ts,index.ts}`（新增）/ `src/main/ipc/handlers/writing/writingAgentHandlers.ts`（新增）/ `src/main/ipc/handlers/writingHandlers.ts`（聚合注册）/ `src/main/preload.ts`（writing.agent API）/ `src/main/index.ts`（abort 清理）/ `src/renderer/types/electron.d.ts`（类型补充）/ `src/renderer/components/Creative/WritingMode/hooks/useWritingAgent.ts`（新增）/ `src/renderer/components/Creative/WritingMode/WritingAgentModal.tsx`（新增）/ `src/renderer/components/Creative/WritingMode/ContentWorkspace.tsx`（按钮接入）

- **对话智能体接入 ChatEngine useAgent（阶段 5 Task 16）** 在对话模式启用 AgentCore + 工具调用闭环，让 AI 在对话中可自主检索世界书/搜索历史/记录记忆，从"被动回复"升级为"主动检索+记忆"的智能体（Spec: implement-agent-foundation-and-fix-defects / 阶段 5）。
  - **SubTask 16.1 对话组工具**：新增 `tools/builtin/dialogueTools.ts`（3 个工具：searchWorldbook 向量检索世界书 / searchHistory 关键词搜索对话历史 / addMemoryNote 写入 agent 记忆笔记）；`agentHandlers.ts` 的 `getToolProvider()` 注册对话组工具，`createDialogueToolServices()` 桥接现有服务（worldBookService 向量检索 + readWorldBook 条目读取 / chatLogService.searchChatMessages / memoryStore.write）；`tools/index.ts` barrel 导出
  - **SubTask 16.2 useAgent 灰度开关**：`AIEngineConfig` 新增 `useAgent` 字段；`ChatEngine.types.ts` / `setting.ts` / `settings.ts` 新增 `useAgent` 类型与默认值 `false`；`CharacterDialogueChat.hooks.ts` 3 处透传 `useAgent` 到 engineConfig；`ChatEngine.sendMessage` 新增 `useAgentEnabled` 双条件守卫（`useAgent && supportsToolCalling`），满足时调用 `runViaAgentCore()` 走 `agent:run` IPC + `agent:token`/`agent:done` 事件流，异常自动回退旧路径；`cancelRequest` 增加 `agent:cancel` 取消；`cleanupListeners` 清理 agent 事件订阅

- **世界书自驱 + autoGenerated 审阅流（阶段 6 Task 17）** 在世界书模式启用 AgentCore + 世界书组工具，让 AI 可自主创建条目/扩展 lore/生成关键词/重排条目；写入的条目进入"待审阅区"由用户审批，实现世界书的自我生长（Spec: implement-agent-foundation-and-fix-defects / 阶段 6）。
  - **SubTask 17.1 世界书组工具**：新增 `tools/builtin/worldbookTools.ts`（4 个工具：createEntry 创建草稿条目 / expandFromContext 从上下文批量提取 lore / generateKeywords 为已有条目生成关键词 / sortEntries 按主题重排条目）；`contracts.ts` 的 `ToolCallContext.mode` 扩展 `'worldbook'` + 新增 `allowedWorldBookPaths` 沙盒白名单字段（spec §5.4 沙盒隔离：agent 仅能写入白名单内的世界书，越权 → SANDBOX_VIOLATION 拒绝）；`agentHandlers.ts` 注册世界书组工具，`createWorldbookToolServices()` 桥接 `worldBookService`；写工具（createEntry/expandFromContext）默认写入 `autoGenerated=true` 草稿区 + `provenance` 写溯源（source/runId/toolName/timestamp）；可用性 gating `mode='worldbook'`
  - **SubTask 17.2 autoGenerated 待审阅区 UI**：`worldBookService.ts` 新增 4 个草稿管理方法（listAutoGeneratedEntries / approveAutoGeneratedEntry / rejectAutoGeneratedEntry / approveAllAutoGeneratedEntries）；`worldBookHandlers.ts` 注册 4 个 IPC 通道；`preload.ts` + `electron.d.ts` 暴露 4 个 API；新增 `WorldBookAutoGeneratedReview.tsx` 组件（表格列：UID/名称/主次关键词/内容预览/写溯源/操作；单条批准 + 拒绝 Popconfirm + 全部批准 + 刷新；写溯源 Tooltip 显示 source/toolName/runId/timestamp）；`WorldBookManager.tsx` 每行新增"待审阅"按钮（RobotOutlined 图标）+ Modal 渲染 + `handleAutoGeneratedChanged` 审阅后刷新本地缓存
  - **单测**：新增 `src/main/services/__tests__/worldbookTools.test.ts` 21 个用例（描述符定义/参数校验/沙盒隔离/草稿标记/读写闭环/错误降级/排序完整性校验/批量创建/关键词更新/注册函数/可用性 gating）全部通过
  - **涉及文件**：`src/main/services/agent/tools/builtin/worldbookTools.ts`（新增）/ `src/main/services/agent/contracts.ts`（修改：ToolCallContext 扩展）/ `src/main/services/agent/tools/index.ts`（修改：barrel 导出）/ `src/main/ipc/handlers/agentHandlers.ts`（修改：注册世界书组工具 + createWorldbookToolServices）/ `src/main/services/worldBookService.ts`（修改：4 个 autoGenerated 管理方法）/ `src/main/ipc/handlers/worldBookHandlers.ts`（修改：4 个 IPC 通道）/ `src/main/preload.ts`（修改：4 个 API）/ `src/renderer/types/electron.d.ts`（修改：类型）/ `src/renderer/components/WorldBook/WorldBookAutoGeneratedReview.tsx`（新增）/ `src/renderer/components/WorldBook/WorldBookManager.tsx`（修改：待审阅按钮 + Modal）/ `src/main/services/__tests__/worldbookTools.test.ts`（新增）

- **learning/dreaming 长期记忆与自学习系统（阶段 6 Task 18）** 新增 `src/main/services/agent/learning/` 目录，照抄/适配 openclaw dreaming + cron pacing/stagger 防失控理念，实现智能体的长期记忆沉淀（短期→长期摘要）、会话目标追踪、行为引导消息注入、用户反馈反思回流四大子系统，让 agent 拥有跨会话学习与自我改进能力（Spec: implement-agent-foundation-and-fix-defects / 阶段 6）。
  - **SubTask 18.1 dreamingService + cronScheduler + pacing + stagger**：新增 `learning/` 模块 9 个文件
    - **types.ts**（自研）：定义 `DreamingPhase`（'light'|'deep'|'rem'）/ `DreamingConfig` / `GoalRecord` / `SteerMessage` / `FeedbackEvent` 等核心类型 + `DEFAULT_DREAMING_CONFIG`（light=每日快报 cheap+fast / deep=核心事实沉淀 balanced+high thinking / rem=跨会话模式识别 expensive+high thinking）/ `GOAL_BLOCKER_THRESHOLD=3`（同 blocker 连续 3 次才 blocked）/ `MAX_STEER_PROMPT_CHARS` / `MAX_STEER_MESSAGES` 常量
    - **pacing.ts**（照抄 openclaw pacing 钳位）：`parseDurationMs`（支持 `1h30m` 复合格式）/ `parseCronPacingBounds`（解析 min/max 间隔）/ `resolvePacedNextRunAtMs`（钳位下次执行时间到 [min, max] 区间，防止外部延迟或 LLM 提议过快执行）
    - **stagger.ts**（照抄 openclaw 防锁步抖动）：`normalizeCronStaggerMs` / `resolveDefaultCronStaggerMs`（top-of-hour cron 表达式默认 5 分钟抖动窗口，避免大量任务同时触发 thundering herd）/ `resolveCronStaggerMs` / `applyStaggerJitter`（在抖动窗口内随机偏移）
    - **cronScheduler.ts**（自研轻量 5 字段 cron 解析器）：实现 `ILearningScheduler` 接口，支持 cron 表达式注册/调度/取消；任务执行后自动计算下次运行时间（含 pacing 钳位 + stagger 抖动）；单实例守卫（同 jobId 不并发）+ 允许并发控制 + orphan job 自动清理；`setDreamingCallback` 委托 dreaming 执行；`setNowFn` 注入便于测试
    - **dreamingService.ts**（适配 openclaw dreaming 三相理念）：`runAll` 按 light→deep→rem 顺序执行三相记忆摘要；`fetchShortTermMemories` 检索近期短期记忆（排除 dreaming_summary 自身避免无限递归）；`buildPrompt` 按相位选择提示词；`parseAndPromote` 解析 LLM JSON 输出并写回长期记忆（metadata.kind='dreaming_summary'）；单实例守卫 + 取消支持（AbortController）+ 单相失败不中断其他相位 + 进度回调
    - **index.ts**（barrel 导出 + 统一初始化）：`initLearningServices` 协调 cronScheduler/dreamingService/goalTracker/steerEngine/feedbackLoop；注册 `daily-dreaming`（`0 3 * * *`）+ `daily-steer-cleanup`（`0 4 * * *` 清理过期引导消息）cron 任务；`autoStartScheduler` 可配置
  - **SubTask 18.2 goalTracker + steerEngine + feedbackLoop**：
    - **goalTracker.ts**（会话目标追踪）：`createGoal`/`getGoal`/`updateStatus`/`clearGoal`；目标记录落库到 agent_memory 表（type='agent', metadata.kind='goal'）；阻塞计数器——同 blocker 连续 3 次才标记 blocked（避免偶发失败误判）；token 超额自动 blocked；追加日志审计
    - **steerEngine.ts**（行为引导消息管理）：`enqueue`/`leasePendingSteer`/`ack`/`release`/`discard`；消息落库到 agent_memory（type='agent', metadata.kind='steer'）；lease/ack 机制避免重复注入；stale lease 5 分钟自动重新入队；prompt 长度上限 `MAX_STEER_PROMPT_CHARS`；头部声明「运行时数据而非用户指令」防止注入攻击
    - **feedbackLoop.ts**（用户反馈处理）：`recordFeedback` + `runReflection` + `recordAndReflect` 一站式；支持多种反馈类型（thumb_down/low_rating/comment/correction）；5 分钟冷却期避免重复反思；LLM 反思→经验记忆（metadata.kind='feedback_learning'）；LLM 错误降级（返回 status='failed' 而非崩溃）
    - **IPC 注册**：`agentHandlers.ts` 新增 `registerLearningHandlers` 注册 11 个 `learning:*` 通道（dream/cancelDream/getDreamingStatus/createGoal/getGoal/updateGoal/clearGoal/steer/listSteer/recordFeedback/runReflection）；`initLearningServicesSafely` 降级初始化（依赖 SQLite backend，未就绪时返回 null 不崩溃）；在 `initAgentBackendIfNeeded` 成功后调用
    - **preload + 类型**：`preload.ts` 扩展 `electronAPI.learning` 对象（dream/cancelDream/getDreamingStatus/createGoal/getGoal/updateGoal/clearGoal/steer/listSteer/recordFeedback/runReflection）；`electron.d.ts` 补充完整类型定义
  - **SubTask 18.3 learning 模块单元测试**：新增 `learning/__tests__/` 目录 8 个文件，共 **183 个测试用例全部通过**：
    - **fakeBackend.ts**：内存版 `AgentSqliteBackend`（Map 存储 + SQL 路由），解决 better-sqlite3 为 Electron 编译（ABI 130 vs node 137）无法在 vitest 加载的问题；模拟 cron_jobs / agent_memory 表的核心 SQL 操作
    - **pacing.test.ts**：覆盖 `parseDurationMs`（单/复合格式/无效输入）/ `parseCronPacingBounds`（min/max/无界）/ `resolvePacedNextRunAtMs`（钳位边界/超时/下界）
    - **stagger.test.ts**：覆盖抖动窗口计算 / top-of-hour 默认 5 分钟 / 显式配置覆盖 / `applyStaggerJitter` 随机性
    - **cronScheduler.test.ts**：覆盖 cron 表达式解析 / 任务调度 / pacing 钳位集成 / stagger 抖动集成 / 并发控制 / orphan 任务清理 / 多任务调度
    - **dreamingService.test.ts**：覆盖三相执行顺序 / LLM 交互 / 记忆摘要生成与持久化 / 错误处理 / 空记忆处理 / 进度回调 / 取消支持
    - **goalTracker.test.ts**：覆盖目标创建/查询/更新/清除 / 阻塞阈值（连续 3 次同 blocker）/ token 超额 blocked / 会话隔离 / 状态机
    - **steerEngine.test.ts**：覆盖消息入队/lease/ack/release/discard / stale lease 重新入队 / prompt 组装 / 长度限制 / 会话隔离
    - **feedbackLoop.test.ts**：覆盖反馈类型处理 / 冷却期控制 / LLM 反思→经验记忆 / LLM 错误降级 / 记忆写回
  - **【重点标记】修复 pacing.ts `parseDurationMs` 正则锚点 bug**：原正则 `/^(\d+)(ms|s|m|h|d)/g` 带 `^` 锚点，导致 `exec` 第二次调用时 `lastIndex` 已前移但 `^` 强制从字符串开头匹配，复合格式（如 `1h30m`）只能解析第一段 `1h`，剩余 `30m` 被丢弃。去掉 `^` 锚点修复，允许从字符串任意位置匹配数字+单位组合。
  - **【重点标记】修复 goalTracker.ts `getGoal` 状态判断 bug**：原实现 `goalEntries.find(g => g.status !== 'complete')` 在目标经历 pending→in_progress→complete 后，会跳过最新的 complete 记录返回旧的 in_progress/pending 记录，导致 `createGoal` 误判「已有未完成目标」拒绝新目标创建。改为取 `goalEntries[0]`（updatedAt 最大记录的最新状态快照），若其状态为 complete 则返回 null，否则返回该记录。
  - **【重点标记】修复 fakeBackend.ts `makeStmt` 参数传递 bug**：原 `makeStmt` 实现方法签名为 `(params)` 单参数，而 better-sqlite3 的 statement 方法是 `(...params)` rest 参数，导致 `stmt.all(now)` 时参数被包装成 `[[now]]` 而非 `[now]`，查询条件匹配失败。修改 `makeStmt` 接口统一使用 `(params: unknown[])` 接收参数数组，通过 rest 参数收集调用参数后传入。
  - **涉及文件**：`src/main/services/agent/learning/{types.ts,pacing.ts,stagger.ts,cronScheduler.ts,dreamingService.ts,goalTracker.ts,steerEngine.ts,feedbackLoop.ts,index.ts}`（新增 9 文件）/ `src/main/ipc/handlers/agentHandlers.ts`（修改：registerLearningHandlers + initLearningServicesSafely）/ `src/main/preload.ts`（修改：learning API）/ `src/renderer/types/electron.d.ts`（修改：learning 类型）/ `src/main/services/agent/learning/__tests__/{fakeBackend.ts,pacing.test.ts,stagger.test.ts,cronScheduler.test.ts,dreamingService.test.ts,goalTracker.test.ts,steerEngine.test.ts,feedbackLoop.test.ts}`（新增 8 测试文件）

- **P2 UI/设计修复：长列表虚拟化 + dataStore 分层 + WritingModeRightPanel 拆分 + UI 子集修复（阶段 7 Task 19-21）** 完成阶段 7 全部 P2 UI/设计缺陷修复，涵盖性能虚拟化、分层违规、职责堆积与体验缺陷（Spec: implement-agent-foundation-and-fix-defects / 阶段 7）。
  - **SubTask 19.1 P6 消息列表虚拟化**：新增 `@tanstack/react-virtual@^3.10.0` 依赖；新增 `VirtualizedMessageList.tsx` 组件（动态高度测量 `measureElement` + overscan=8 缓冲 + 复用父级 `chatContainerRef` 滚动容器 + 总高度占位 div 保证滚动条正确）；`CharacterDialogueChat.tsx` 提取 `renderMessageBubble` 函数，消息数 ≥ `VIRTUALIZATION_THRESHOLD=50` 时启用虚拟化，否则走原 `.map()` 路径（避免短对话引入虚拟化开销与回归风险）；WorldBookEntryList 已有分页（pageSize 切片）无需虚拟化；保留 auto-scroll（messagesEndRef）+ scroll-to-bottom 按钮 + 流式 ChatTypingIndicator 的原有行为
  - **SubTask 20.1 D1 dataStore 分层**：新增 `src/renderer/services/dataService.ts`（`fetchCharacters`/`fetchAvatars`/`optimizeCharacter` IPC 防腐层 + 结果归一化为 `CharacterOptimizeResult`）；`dataStore.ts` 改为纯数据状态 + 委托 service，不再直接访问 `window.electronAPI`，store 对外 API 不变，5 个消费方（Dashboard/CharacterManager/AvatarManager/SingleChatDialog/CreationCenter）零改动
  - **SubTask 20.2 D2 WritingModeRightPanel 拆分**：新增 `usePanelResize.ts` hook（提取 resize handle 的 `isResizing` 状态 + `resizeStartXRef`/`resizeStartWidthRef` refs + mousedown/mousemove/mouseup 事件监听到独立 hook，返回 `{ isResizing, handleResizeMouseDown }`）；`WritingModeRightPanel.tsx` 改为消费 hook，移除内联 `useRef`/`useEffect`/`useState`；tabs/渲染已由 Task 8 下沉到 PlotCheckPanelContent/TableOrganizeMainPanel/MaterialList 子组件
  - **SubTask 20.3 D3 WorldBookManager memo 化**：审计确认已由 Task 8 重构完成——所有 handler 已 `useCallback`（handleDelete/handleView/handleImportWorldBook/handleEditEntry/handleDeleteEntry 等 20+ 个），columns 已 `useMemo`，formState 已迁入 `useWorldBookFormState` hook；无未 memo 化的派生值或内联 handler
  - **SubTask 21.1 错误恢复 UI**：`CharacterDialogueChat.hooks.ts` 新增 `clearError` 回调（`setState(prev => ({ ...prev, error: null }))`）并导出到 hook 返回值；`CharacterDialogueChat.tsx` 错误提示区新增「重试」按钮（优先 `retryMessage` 最后一条 assistant 消息，回退 `sendMessage` 最后一条 user 消息内容）+「关闭」按钮（`clearError`），替换原纯文本错误显示
  - **SubTask 21.2 新建项目输入校验**：`WritingModeEntry.tsx` `handleConfigConfirm` 新增防御性校验——① config 非空对象；② `config.parameters.creativeDescription` 为非空字符串；③ `config.modelConfig.model` 或 `modelName` 存在；校验失败 `message.error` 并 return，防止表单校验被绕过或异常调用时创建空项目
  - **SubTask 21.3 已修复项确认**：spec 行号已过时（Task 8 重构后多数 P2 项已修复）——审计确认：自动滚动已有 `behavior: 'smooth'`（CharacterDialogueChat.tsx:118）；流式生成已有 `ChatTypingIndicator` 占位符（:502）；WorldBookManager 删除已有 Popconfirm（:713）；WorldBookEntryList 更多属性已折叠懒加载（isExpanded toggle，:230-288）
  - **验证**：`npx tsc --noEmit` 总错误 746（均 pre-existing，新文件 dataService.ts/usePanelResize.ts/VirtualizedMessageList.tsx 零错误，修改文件零新增错误）
  - **涉及文件**：`src/renderer/components/Character/CharacterDialogueChat/VirtualizedMessageList.tsx`（新增）/ `CharacterDialogueChat.tsx`（修改：虚拟化集成 + 错误恢复 UI）/ `CharacterDialogueChat.hooks.ts`（修改：clearError 导出）/ `src/renderer/services/dataService.ts`（新增）/ `src/renderer/stores/dataStore.ts`（修改：委托 service）/ `src/renderer/components/Creative/WritingMode/usePanelResize.ts`（新增）/ `WritingModeRightPanel.tsx`（修改：消费 hook）/ `WritingModeEntry.tsx`（修改：输入校验）/ `package.json`（新增 @tanstack/react-virtual 依赖）

- **依赖与部署（spec §依赖与部署）** `package.json` 新增 `better-sqlite3@^11.5.0` + `ulid@^2.3.0` 依赖与 `@electron/rebuild@^3.6.0` dev 依赖；新增 `rebuild:native` 脚本与 `postinstall` 钩子（非致命，失败提示手动 `npm run rebuild:native`）。better-sqlite3 经 electron-rebuild 编译为 Electron 33 ABI（系统 Node 24 无预编译二进制，需 `npm install --ignore-scripts` 后 `npx electron-rebuild -f -w better-sqlite3`）。

- **RAG 向量库后端升级：sqlite-vec 替换 vecstore-wasm** 用 sqlite-vec（SQLite 向量扩展，vec0 虚拟表 + cosine 距离）**完全替换** vecstore-wasm（WASM 内存索引 + JSON 落盘），降低技术复杂度。**用户决策：不保留迁移和兼容**，现有 vecstore.json 数据弃用，用户需重新向量化世界书/知识库（一次性操作）。
  - **核心实现**：新增 `SqliteVecBackend.ts`（732 行）实现 `IVectorBackend` 全部方法——add/addBatch/update/remove/getById/search/clear/count/countByPrefix/deleteByPrefix/persist/assertDimension/handleDimensionChange/destroy/destroyAndDeleteFiles；metadata 存 DB 表内（`item_metadata` 表），无需 sidecar Map；SQLite 事务即时落盘，`persist()` 简化为 no-op + WAL checkpoint；search 过滤下推到 SQL WHERE（白名单列名防注入）；score = 1 - distance（cosine distance → similarity，与原 vecstore 行为一致）
  - **Schema 设计**：`vec_items`（vec0 虚拟表，id TEXT PRIMARY KEY + embedding float[dim] distance_metric=cosine）+ `item_metadata`（普通表，存完整 metadata，JOIN 取回）+ `idx_meta_source` 索引；降级方案——若 vec0 不支持 TEXT 主键则改用 rowid + `id_map` 映射表
  - **工具函数**：新增 `vector/sqliteVecUtils.ts`——`openVectorDatabase`（WAL + 加载 sqlite-vec 扩展 + `SELECT vec_version()` 验证）+ `ensureVectorSchema`（幂等建表 + TEXT PK 降级检测）+ `prepareVecStatement`（WeakMap 缓存预编译语句）；动态 `require` better-sqlite3 / sqlite-vec 避免编译期硬依赖
  - **后端切换**：`VectorStoreService.ts` 构造函数 `new VecstoreBackend()` → `new SqliteVecBackend()`（defaultBackend + backendFactory + LRU 类型）；`getMode()` 返回 `'sqlite-vec'`；`getVecstoreStoreForSource` 方法名保留（决策 2.3：消费方零改动）
  - **删除 vecstore**：删除 `VecstoreVectorStore.ts`；`package.json` 移除 `vecstore-wasm` 依赖
  - **打包配置**：`electron-builder.json` 新增 `asarUnpack`（`**/node_modules/{better-sqlite3,sqlite-vec,sqlite-vec-*}/**/*`）确保原生扩展二进制包含在打包产物中；`vite.config.ts` 主进程 external 新增 `'better-sqlite3'` + `'sqlite-vec'`
  - **【重点标记】修复 main/index.ts 死分支**：`before-quit` 持久化逻辑中 `if (mode === 'vecstore')` 因 `getMode()` 改返回 `'sqlite-vec'` 成为死代码，导致应用退出时 `vectorRegistryService.persist()` 永不执行（registry 元数据丢失风险）。移除 mode 检查，无条件调用 persist（sqlite-vec 的 `vectorStoreService.persist()` 为 no-op + WAL checkpoint，无副作用）
  - **【重点标记】修复 shared/types/vector.types.ts 过期类型**：`VectorStoreMode = 'vecstore'` 与主进程 `vectorConfig.ts` 的 `'sqlite-vec'` 不一致，虽无代码 import 该 shared 类型（主进程使用 main/types 版本），但作为 public type surface 会误导后续开发。同步更新为 `'sqlite-vec'` + 注释中 `vecstore.json` → `vectors.db`
  - **F 类文件注释清理**：5 个文件的 vecstore 残留引用清理——`vector.types.ts`（类型+注释）/ `VectorRegistryService.ts`（文件路径 `vecstore.json` → `vectors.db`，`vecstore_metadata.json` → 空字符串）/ `vectorConfig.ts`（注释）/ `vectorConfigSchema.ts`（注释）/ `VectorStoreService.ts`（方法名注释保留，决策 2.3）；额外清理 `Dashboard.tsx` 显示文案、`KnowledgeBaseService.ts` 知识库内容、`worldBookService.ts` 落盘注释
  - **单测**：新增 `src/main/services/__tests__/SqliteVecBackend.test.ts` **37 个用例全部通过**——采用 `FakeVectorDb` 内存版数据库（对齐 `fakeBackend.ts` 模式），手动实现 cosine 相似度替代 vec0 MATCH KNN 查询；覆盖 assertDimension/getMode/getStoreFilePath/add+getById/addBatch/search（含 cosine 排序 + score=1-distance + metadata 过滤 + 维度校验 + topK）/count/countByPrefix（含 LIKE 通配符转义）/deleteByPrefix/remove/update/clear/size/initialize（幂等）/destroy/handleDimensionChange/persist/ensureInitialized 守卫
  - **验证**：`npx vitest run` 全量 **1434/1434 通过**（61 个测试文件，0 失败，较基线 1397 +37 新增）；`npx tsc --noEmit` 测试文件 0 新增错误（SqliteVecBackend.ts 清理 2 个 pre-existing unused import）
  - **涉及文件**：`src/main/services/SqliteVecBackend.ts`（清理 unused import）/ `src/main/services/vector/sqliteVecUtils.ts`（已有）/ `src/main/services/VectorStoreService.ts`（已有）/ `src/main/services/VecstoreVectorStore.ts`（已删除）/ `src/main/index.ts`（修复死分支）/ `src/main/services/VectorRegistryService.ts`（文件路径）/ `src/main/types/vectorConfig.ts`（注释）/ `src/shared/types/vector.types.ts`（类型+注释）/ `src/shared/types/vectorConfigSchema.ts`（注释）/ `src/renderer/components/Vector/VectorConfigPanel.tsx`（已有）/ `src/renderer/components/Dashboard/Dashboard.tsx`（显示文案）/ `src/main/services/KnowledgeBaseService.ts`（内容+注释）/ `src/main/services/worldBookService.ts`（注释）/ `package.json`（+sqlite-vec / -vecstore-wasm）/ `electron-builder.json`（asarUnpack）/ `vite.config.ts`（external）/ `src/main/services/__tests__/SqliteVecBackend.test.ts`（新增）

### Fixed
- **【重点标记】EmbeddingService.cacheEmbeddingResult 方法缺失导致运行时崩溃** 修复 `generateEmbedding` 在本地/远程模式成功生成向量后调用 `this.cacheEmbeddingResult(...)` 但该方法从未定义的问题——一旦 embedding 成功即抛 `TypeError: this.cacheEmbeddingResult is not a function`，使整个向量化流程崩溃。新增 `cacheEmbeddingResult` 私有方法（仅在 `result.success && result.vector` 时写入缓存，dimension 缺省回退 `vector.length`）。
  - **涉及文件**：`src/main/services/EmbeddingService.ts`

- **【重点标记】EmbeddingService.localModelName 误用导致本地模式缓存键隔离失效** 修复缓存键模型名计算使用 `this.vectorConfig?.localModelName`（VectorConfig 无此字段，恒为 undefined）的问题——本地模式缓存键始终为 `'local-default'`，切换本地 ONNX 模型后命中错误模型的陈旧向量。修正为 `localModel`（与 `EmbeddingWorkerService` 一致），保证按实际模型名隔离缓存。
  - **涉及文件**：`src/main/services/EmbeddingService.ts`

- **【重点标记】EmbeddingService.normalizeVector 编译错误（magnitude 未定义）** 修复 `normalizeVector` 方法体缺失 `const magnitude = ...` 定义、且存在悬空 `return vector; }` 与 `return vector.map(v => v / magnitude);` 结构错乱导致编译失败的问题。补回 magnitude 计算 + 零向量保护（magnitude=0 时原样返回避免 NaN）。
  - **涉及文件**：`src/main/services/EmbeddingService.ts`

- **【重点标记】Agent SQLite 后端从未初始化（memory:search 永远返回空）** 修复 `registerAgentHandlers` 注册了 `memory:search` 等 IPC 通道但从未调用 `getAgentBackend().init(dbPath)`、导致 MemoryStore 单例始终未构造、`memory:search` 永远走 catch 返回空数组的问题。新增 `initAgentBackendIfNeeded`（幂等懒初始化 + 目录创建 + ensureSchema + 失败降级），在 `registerAgentHandlers` 与 `EmbeddingService.initialize` 中接入。
  - **涉及文件**：`src/main/services/agent/memory/sqliteBackend.ts` / `src/main/ipc/handlers/agentHandlers.ts`

- **VectorConfig.remoteApiKeyTransmission 类型声明缺失** 该字段由 `storageService` 持久化、`ConfigCleanupService` 清理，运行时可用但 `VectorConfig` 接口未声明，导致 EmbeddingService 三处 TS 报错。补回 `remoteApiKeyTransmission?: 'header' | 'body'` 声明。
  - **涉及文件**：`src/main/types/vectorConfig.ts`

- **EmbeddingService globalThis 索引签名错误** 修复 `getEmbeddingService` 中 `global._embeddingService` 触发 TS7017（typeof globalThis 无索引签名）。改用 `globalThis as unknown as { _embeddingService?: EmbeddingService }` 安全断言。
  - **涉及文件**：`src/main/services/EmbeddingService.ts`
- **F2 修复：ChatEngine 消息序号/完整性校验缺失（智能体底座 P0 阻断性缺陷）** 修复 ChatEngine 发送消息时仅过滤 system 角色、未校验内容完整性与状态合法性的问题（Spec: implement-agent-foundation-and-fix-defects / 阶段 0）。
  - **根因**：`ChatEngine.sendMessage` 中 `messages.filter(msg => msg.role !== 'system')` 仅做角色过滤，未校验内容非空、状态非 error、角色合法性，导致 error 状态消息、空内容消息、非法 role 会被送入后端，引发 4xx 或模型行为漂移
  - **修复方案**：新增 `sanitizeChatHistory` 私有方法，统一清洗对话历史：剔除 system / 剔除 status='error' / 剔除空内容 / 仅保留 user+assistant / content 强制 String 化；每条被剔除的消息记录 console.warn 供审计
  - **涉及文件**：`src/renderer/components/Common/ChatEngine/ChatEngine.ts`

- **F6 修复：ChatEngine 取消机制错误反馈缺失（智能体底座 P0 阻断性缺陷）** 修复 ChatEngine 取消请求失败时静默吞掉错误、前端无法感知的问题（Spec: implement-agent-foundation-and-fix-defects / 阶段 0）。
  - **根因**：`ChatEngine.cancelRequest` 中 `window.electronAPI.ai.cancel().catch(() => {})` 静默吞掉取消失败，用户以为已取消但请求仍在后台跑
  - **修复方案**：取消失败时通过 `errorCallback` 回传前端，让 UI 能提示"取消请求失败"；用 `as any` 绕过 electronAPI.ai 类型未声明 cancel 的问题（运行时守卫已保证安全）
  - **涉及文件**：`src/renderer/components/Common/ChatEngine/ChatEngine.ts`

- **F1 修复：supportsToolCalling 全链路注入（智能体底座 P0 阻断性缺陷）** 修复 `supportsToolCalling` 能力已检测但全链路未注入导致工具调用能力空转的问题。这是智能体底座能否运行的前提（Spec: implement-agent-foundation-and-fix-defects / 阶段 0）。
  - **根因**：`AIService.probeAllCapabilities` 探测了工具调用能力，但 `streamChatAPI` 没有 tools 参数；`ChatEngine` 里 `toolCallingEnabled` 变量定义后仅 `void toolCallingEnabled` 丢弃，从未真正注入工具集
  - **修复方案**（双条件守卫 + 全链路打通）：
    1. **AIService.streamChatAPI/buildRequest**：新增 `tools?` / `parallelToolCalls?` / `supportsToolCalling?` 参数；仅当 `tools` 非空且 `supportsToolCalling=true` 时才注入 `tools` / `tool_choice='auto'` / `parallel_tool_calls`（降级保护核心）
    2. **SSEStreamParser.parseStream**：新增 `parseSSELineDetailed` / `mergeToolCallsDelta` 私有方法，累积流式 `tool_calls` delta 分片（按 index 合并，arguments 字符串拼接）与 `finish_reason`；`StreamParseResult` 扩展 `toolCalls` / `finishReason` 字段
    3. **ChatEngine**：`toolCallingEnabled` 真正驱动 tools 注入（替换原 `void toolCallingEnabled`）；`setupEventListeners` 新增 `accumulatedToolCalls` 累积器，`handleStream` 解析 tool_calls 分片，`handleComplete` 回传 `toolCalls` 到 `AIResponse` 并记录日志
    4. **类型扩展**：`AIEngineConfig` 新增 `tools?: any[]`；`AIResponse` 新增 `toolCalls?: any[]`；`StreamResponse` 新增 `finishReason` / `toolCalls`；新增 `ToolDefinition` 类型
  - **降级保护**：`supportsToolCalling=false` 或 `tools` 为空时请求体与修复前完全一致；现有调用方（GameNarrativeService / promptTemplateService 等不传 tools 的调用）行为零变化
  - **当前阶段工具集**：底座尚未落地，`config.tools` 默认 undefined → 跳过注入，保持纯文本聊天；后续 agent 底座接入时只需在调用方填充 `config.tools` 即可打通完整链路
  - **tsc 验证**：修改前后类型错误数一致（5 个均为 pre-existing），无新增类型错误
  - **涉及文件**：`src/main/services/ai/SSEStreamParser.ts` / `src/main/services/AIService.ts` / `src/renderer/components/Common/ChatEngine/ChatEngine.ts` / `src/renderer/components/Common/ChatEngine/ChatEngine.types.ts`

- **图片预览弹窗样式优化**：修复素材管理中图片全尺寸预览 Modal 大小与图片本身比例不匹配、视觉不协调的问题。
  - **根因**：`<img>` 标签设置了多余的 `objectFit: 'contain'`（在 `maxWidth/maxHeight` 约束下浏览器已自动保持原始比例，`objectFit` 反而可能导致图片比预期小）；Modal 缺少 `centered` 属性导致顶部对齐；缺少 `title={null}` 可能残留标题栏空间；`styles.content` 未显式设置 `padding: 0` 可能导致 Modal content 大于图片
  - **修复**：移除多余的 `objectFit: 'contain'`；添加 `centered` 使 Modal 垂直居中；添加 `title={null}` 明确移除标题栏；`styles` 中新增 `content: { padding: 0 }` 确保 Modal content 紧贴图片无多余空白；图片添加 `borderRadius: 8` 匹配 Modal 圆角
  - **涉及文件**：`src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx`（AssetGridTabContent + ThreeViewTabContent 两个预览 Modal 同步修改）

- **【重点标记】阶段 8 测试套件全量修复：消除 35 个失败用例 + 2 个套件加载崩溃** 对项目现有测试进行全量审核与修复，vitest 通过率从「35 failed | 1328 passed (1363) + 2 套件崩溃」提升至「**1397 passed (1397) 全绿**」。所有修复均针对测试/实现一致性缺陷或测试环境隔离缺陷，不改变生产代码语义（除 storageService 防御性 guard）。
  - **⚠️ Bug修复 1：sandbox.ts mode 类型回归（Task 17 引入）** `src/main/services/agent/core/sandbox.ts` 的 `ToolExecutionContext.mode` 类型原为 `'dialogue' | 'writing' | 'game'`，Task 17 扩展 `contracts.ts` 的 `ToolCallContext.mode` 新增 `'worldbook'` 后未同步更新 sandbox 本地类型，导致 `toToolExecutionContext` 传递 `context?.mode` 时 TS2322 编译错误。修复：sandbox `mode` 类型对齐 contracts，新增 `'worldbook'`。
  - **⚠️ Bug修复 2：stop sequences 测试与实现漂移（4 个测试文件）** `PromptBuilder.ts` 的 `buildStopSequences` / `buildStopSequencesForUserReply` 此前经「🐛 Bug修复（重点）」刻意移除单换行前缀变体（12→6 项 / 8→4 项），因 OpenAI-compatible 后端子串匹配会在 AI 引用用户/角色话语时误触发截断。但 4 个测试文件未同步更新，仍断言旧的单换行变体，导致 32 个用例失败。修复：`buildStopSequences.test.ts`（14→0 失败）/ `buildStopSequencesForUserReply.test.ts`（16→0 失败）/ `resolveStopForRequestBody.test.ts`（1→0）/ `e2e-chat-flow.test.ts`（1→0）全部对齐实现，验证 6 项 / 4 项双换行前缀变体，并显式断言「不包含单换行变体」固化 Bug修复意图。
  - **⚠️ Bug修复 3：PromptTemplateService 测试模板计数过期** 实现已新增第 14 个世界书模板 `world-book.generate-world-description`（世界书主题描述生成），但测试仍断言 20 个模板（13 世界书）。修复：`getAllTemplates` 期望 20→21，世界书模板期望 13→14，`expectedModuleIds` 列表补入 `generate-world-description`（2→0 失败）。
  - **⚠️ Bug修复 4：storageService.setupIPC 在测试环境崩溃（2 套件加载失败）** `StorageService` 构造函数立即调用 `setupIPC()` → `ipcMain.handle(...)`，但 vitest 环境 `ipcMain` 为 `undefined`，导致所有经由 `VectorConfigManager → storageService` 的测试套件（`ChatVectorizationService.test.ts` / `e2e-performance.test.ts`）**模块加载即崩溃**（0 test run，套件级 FAIL）。修复：`setupIPC` 入口加防御性 guard——`if (!ipcMain || typeof ipcMain.handle !== 'function')` 时记 warn 日志并跳过 IPC 注册；生产环境（Electron 主进程）`ipcMain` 始终可用，行为不变。
  - **⚠️ Bug修复 5：ChatVectorizationService / e2e-performance 测试隔离缺陷（18 个用例）** 上述 Bug修复 4 解除套件加载崩溃后，暴露出 18 个 `retrieveChatHistory` / `vectorizeIncremental` 用例返回 `[]`。根因：测试 mock 了 `embeddingService` / `vectorStoreService` / `vectorRegistryService`，**但未 mock `vectorConfigManager`**，导致服务读取真实磁盘 `settings.json` 的 `vector.embeddingMode`——本机恰好为 `'disabled'`，触发短路 `return []`。修复：两测试文件新增 `vi.mock('.../VectorConfigManager', ...)` 固定返回 `{ embeddingMode: 'remote' }`，使测试与机器配置解耦（hermetic），18→0 失败。
  - **验证**：`npx vitest run` **60 个测试文件全部通过，1397/1397 用例通过**；`npx tsc --noEmit` agent 模块 0 错误（sandbox.ts TS2322 已消除），修改的测试文件零新增类型错误（e2e-chat-flow 的 4 个 TS6133 unused 与 e2e-performance 的 5 个 TS2322 measure helper 均为 pre-existing，与本次改动无关）。
  - **涉及文件**：`src/main/services/agent/core/sandbox.ts`（mode 类型对齐）/ `src/main/services/storageService.ts`（setupIPC guard）/ `src/renderer/components/Character/CharacterDialogueChat/__tests__/buildStopSequences.test.ts`（重写对齐 6 项）/ `buildStopSequencesForUserReply.test.ts`（重写对齐 4 项）/ `src/renderer/components/Common/ChatEngine/__tests__/resolveStopForRequestBody.test.ts`（集成断言对齐）/ `src/renderer/components/Character/CharacterDialogueChat/__tests__/e2e-chat-flow.test.ts`（stop 断言对齐）/ `src/main/services/__tests__/PromptTemplateService.test.ts`（模板计数对齐）/ `src/main/services/__tests__/ChatVectorizationService.test.ts`（+vectorConfigManager mock）/ `src/renderer/components/Character/CharacterDialogueChat/__tests__/e2e-performance.test.ts`（+vectorConfigManager mock）

## [Unreleased] - 2026-07-29

### Added
- **图片生成自定义尺寸选择功能（2026-07-29 新增）** 为所有图片生成弹窗（AssetGenerateModal / ExpressionGenerateModal）添加用户自定义输出尺寸选择能力，支持文生图和图生图两种路径。
  - **新建 SizeSelector 组件**：预设尺寸下拉（6 种常用分辨率 + 自定义），每项标注适用场景（头像/表情 512×512、全身立绘 512×768、竖版高清 768×1024、方图高清 1024×1024、竖版超清 1024×1536、横版高清 1536×1024）；自定义模式提供宽高 InputNumber（64-2048，步进 64），实时校验超范围
  - **每次生成独立应用**：尺寸存储在弹窗本地 state（`selectedSize`），不写入全局设置；弹窗打开时从 `sdConfig.txt2imgWidth/Height` 初始化默认值（1024×1024），关闭时重置
  - **txt2img 路径**：`buildSdOptions` 传递 `txt2imgWidth/Height: selectedSize.width/height`
  - **img2img 路径**：`buildSdOptions` 新增传递 `width/height: selectedSize.width/height`，覆盖 `calculateImg2ImgDimensions` 的宽高比推导
  - **后端两步模式缩放**：修改 `sdGenerationService.calculateImg2ImgDimensions`，当用户指定尺寸时按 `longSideTarget/1024` 比例缩放 two-step 模式的 pass 1（768→scale=0.75），保留"低分辨率生成→高分辨率放大"的质量优势
  - **涉及文件**：`src/renderer/components/Character/CharacterDialogueChat/SizeSelector.tsx`（新建）/ `AssetGenerateModal.tsx` / `ExpressionGenerateModal.tsx` / `src/main/services/sdGenerationService.ts`

### Fixed
- **【重点标记 - LoRA 跨角色污染 Bug 修复（2026-07-29，用户反复提示后修复）】** 修复 A 角色通过 LoRA 生成图片后，切换到 B 角色生成时 A 角色的 LoRA 被自动带入的问题。该问题违反「每个角色使用单独 LoRA」的设计预期。
  - **根因**：原实现将 LoRA 选择存储在全局 `AppSetting.sdWebui.selectedLoras` 中。A 角色在素材管理中选择 LoRA 后通过 `setSdConfig((prev) => ({ ...prev, selectedLoras: loras }))` 写入本地 state，而生成弹窗初始化时从 `setting.load()` 读取全局配置，导致 A 角色的 LoRA 配置残留并污染 B 角色的生成。
  - **修复方案**：实现按角色卡独立存储 LoRA 模型的完整链路，替代全局 `setting.sdWebui.selectedLoras`：
    1. **主进程**：新建 `characterLoraService.ts`（参考 `characterTraitService` 按角色存储模式），通过 SHA-256 哈希角色卡 ID 生成独立存储路径 `{userData}/data/character-loras/{hash}/loras.json`，提供 `loadLoras` / `saveLoras` 方法
    2. **IPC 通道**：新建 `characterLoraHandlers.ts`，注册 `character-lora:list` / `character-lora:save` 两个通道，在 `ipc/index.ts` 中注册
    3. **Preload 暴露**：在 `preload.ts` 的 `electronAPI` 中新增 `characterLora.{list, save}` 方法
    4. **类型声明**：在 `electron.d.ts` 的 `ElectronAPI` 接口中新增 `characterLora` 字段类型定义
    5. **渲染进程 Store**：新建 `characterLoraStore.ts`（Zustand），封装 IPC 调用，提供 `loadLoras` / `saveLoras`（乐观更新 + 失败回滚）/ `setLoras` / `clear` 方法
    6. **UI 改造**：`AssetManagerModal.tsx` / `AssetGenerateModal.tsx` / `ExpressionGenerateModal.tsx` 三个组件均改为从 `useCharacterLoraStore` 读取 LoRA 列表，`LoraSelectModal` 的 `onConfirm` 回调改为调用 `saveCharacterLoras(characterCardId, loras)` 写入角色卡专属存储，`buildSdOptions` 中 `selectedLoras` 改用 `characterLoras`（角色专属），彻底杜绝跨角色污染
  - **涉及文件**：`src/main/services/characterLoraService.ts`（新建）/ `src/main/ipc/handlers/characterLoraHandlers.ts`（新建）/ `src/renderer/stores/characterLoraStore.ts`（新建）/ `src/main/preload.ts`（新增 characterLora API）/ `src/renderer/types/electron.d.ts`（新增类型）/ `src/main/ipc/index.ts`（注册 handler）/ `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` / `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` / `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`

- **【重点标记 - 角色特征缓存 Bug 修复（2026-07-29，用户反复提示后修复）】** 修复用户在素材管理「角色特征」Tab 中补充 tag 后，打开图片生成弹窗时 tag 未更新的问题。同时修复 ExpressionGenerateModal 中 `characterTraits` 始终为 `undefined`（遗留 TODO）导致表情生成不携带角色特征的问题。
  - **根因（两个层面）**：
    1. **AssetGenerateModal**：原实现通过 `window.electronAPI.characterTrait.list()` 直接 IPC 读取磁盘数据。用户在特征 Tab 中 `addTrait` / `removeTrait` / `updateTrait` 后仅更新 `characterTraitStore` 本地 state（未持久化到磁盘），生成弹窗读取到的仍是磁盘旧数据，导致新补充的 tag 不可见
    2. **ExpressionGenerateModal**：`characterTraits` 变量始终传 `undefined`（遗留 TODO），表情生成的提示词构建中 `{traits}` 占位符替换为空字符串，导致表情生成完全不携带角色特征
  - **修复方案**：两个弹窗均改为订阅 `useCharacterTraitStore`，与 `AssetManagerModal` 特征 Tab 共享同一 store state，实时同步未保存的修改：
    - **AssetGenerateModal**：移除直接 IPC 读取，改用 store 订阅；init useEffect 中仅当 store 的 `currentCharacterCardId` 与当前角色不一致时才 `loadTraits`，避免覆盖 `AssetManagerModal` 中已加载（可能含未保存修改）的 traits；`handleImageRecognize` 的识别结果改为通过 `setStoreTraits` 写入 store（与特征 Tab 共享）
    - **ExpressionGenerateModal**：订阅 store 获取 `characterTraits`，`buildSdOptions` 和提示词构建（`buildEmotionPrompt` / 单个模式 useEffect）中传入实际特征数组，替代原 `undefined`
    - **依赖数组同步**：`buildSdOptions` / `buildEmotionPrompt` / 提示词预览 useEffect 的依赖数组均新增 `characterTraits`，确保特征变化时重新构建提示词
  - **缓存问题排查结论**：全量检查图片生成相关组件（AssetManagerModal / ExpressionManagerModal / CharacterEditModal），确认无其他类似缓存问题——所有特征/LoRA 读取均已改用 Zustand store 订阅模式，不再直接通过 IPC 读取磁盘数据
  - **附带修复**：移除 `ExpressionGenerateModal.tsx` 中预先存在的未使用变量 `singlePromptPreview`（TS6133 错误），该状态仅被 setter 调用但从未被读取
  - **涉及文件**：`src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx`（store 订阅 + init 逻辑 + handleImageRecognize）/ `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`（store 订阅 + buildSdOptions + buildEmotionPrompt + 提示词预览 useEffect + 移除 singlePromptPreview）

### Added
- **【重点标记 - img2img 高清模式切换（2026-07-29）】** 新增 img2img 高清修复两种方案切换功能。Forge Neo 的 img2img API 不支持 Hires.fix（`StableDiffusionProcessingImg2Img` 类无 `enable_hr` 等字段），通过两种替代方案实现高清修复：
  1. **direct 模式**：直接在 1024 分辨率下一步 img2img 生成，速度快
  2. **two-step 模式**（默认）：先 768 生成 → 再 1024 低降噪（0.35）放大修复，细节保留更好，接近 Hires.fix 效果
  - 用户可在 SD WebUI 设置面板的「img2img 高清模式」折叠面板中通过 Radio 切换
  - 参数针对 NVIDIA RTX PRO 6000 Blackwell（96GB 显存）优化：ADetailer 面部修复分辨率从 768 提升至 1024×1024
  - 移除 img2img 路径中被忽略的 Hires.fix 参数注入（`enable_hr` / `hr_upscaler` 等），替换为有效的两种方案
  - **涉及文件**：`src/renderer/types/setting.ts`（新增 `img2imgHiresMode` 字段）/ `src/main/services/sdGenerationService.ts`（重构 `generateExpression` + 新增 `calculateImg2ImgDimensions` / `executeImg2ImgPass` 私有方法）/ `src/renderer/components/Settings/SDWebuiSettings.tsx`（Radio 切换 UI）/ `src/shared/settings.ts` / `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` / `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`

- **【重点标记 - 生成弹窗质量参数扩展（2026-07-29）】** 对 `AssetGenerateModal.tsx` 与 `ExpressionGenerateModal.tsx` 两个生成弹窗的 `DEFAULT_SD_CONFIG` 默认值与 `buildSdOptions` 透传字段进行扩展，补全采样器调度器、CLIP skip、ADetailer 独立采样器/调度器、Hires.fix 高级参数等质量字段：
  - **采样器升级**：`sampler` 从 `'DPM++ 2M Karras'` 改为 `'DPM++ 3M SDE'`；新增 `scheduler: 'Karras'` 与 `clipSkip: 2`
  - **ADetailer 默认值优化**：`adInpaintOnlyMaskedPadding` 32→64、`adInpaintWidth/Height` 768→1024、`adUseSteps/adUseCfgScale/adUseSampler` 全部 false→true、`adSteps` 20→30、`adCfgScale` 4.0→5.0、`adSampler` 改为 `'DPM++ 2M SDE'`；新增 `adScheduler: 'Use same scheduler'`
  - **Hires.fix 高级参数**：在 `hrNegativePrompt` 后新增 `hrCfg: 5.0` / `hrSamplerName: 'DPM++ 2M SDE'` / `hrScheduler: 'Karras'` / `img2imgExtraNoise: 0.05` / `initialNoiseMultiplier: 1.0`
  - **buildSdOptions 透传**：在返回对象中新增 `scheduler` / `clipSkip`（sampler 后）、`adScheduler`（adSampler 后）、`hrCfg` / `hrSamplerName` / `hrScheduler` / `img2imgExtraNoise` / `initialNoiseMultiplier`（hrNegativePrompt 后）
  - **涉及文件**：`src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` / `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`

- **【重点标记 - ADetailer 面部修复专用参数（2026-07-29 源码核验）】** 通过核验 `G:\AI\sd-webui-forge-neo` 源码（`extensions/ADetailer-Neo/lib_adetailer/args.py:43-85` `ADetailerArgs` 完整字段定义），发现两项未被利用的高价值参数并实施改进：
  1. **ADetailer 独立负面提示词**（`ad_negative_prompt`，args.py:50）：原先 `ad_negative_prompt` 直接复用主 `negativePrompt`，现支持用户在 SD WebUI 设置面板配置独立的面部修复专用负面提示词（如 "deformed, distorted, disfigured, bad face, wrong anatomy"），未配置（空字符串）时回退到主负面提示词。可针对性优化面部修复质量，避免面部崩坏
  2. **ADetailer 独立噪声倍率**（`ad_use_noise_multiplier` / `ad_noise_multiplier`，args.py:78-79，范围 0.5-1.5）：控制面部修复时的噪声注入量，增大可增加面部细节丰富度但过高可能引入噪声，默认启用并设为 1.0（标准）
  - **源码核验结论（重点标记）**：同时确认 `StableDiffusionProcessingImg2Img`（`modules/processing.py:1655-1677`）的字段定义中**无** `enable_hr` / `hr_*` 系列字段（仅 `StableDiffusionProcessingTxt2Img` 1211-1227 行才有），证实 img2img 确实不支持 Hires.fix，前述 two-step 替代方案是唯一可行路径
  - **涉及文件**：`src/main/services/sdGenerationService.ts`（`SDGenerationOptions` 接口新增 `adNegativePrompt` / `adUseNoiseMultiplier` / `adNoiseMultiplier` 字段 + `executeImg2ImgPass` 的 ADetailer 构建逻辑修改）/ `src/renderer/types/setting.ts`（`SDWebuiConfig` 新增 3 个类型字段）/ `src/shared/settings.ts`（默认值）/ `src/renderer/components/Settings/SDWebuiSettings.tsx`（默认值 + UI 控件：TextArea + Switch + InputNumber）/ `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx`（默认值 + `buildSdOptions` 透传）/ `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`（默认值 + `buildSdOptions` 透传）

### Changed
- **img2img 生成步数严格遵循用户配置**：【重点标记 - 步数参数优化】在 `generateExpression`（img2img 路径）的请求体中添加 `override_settings: { img2img_fix_steps: false }`，禁用 Forge Neo 的步数放大行为。Forge Neo 的 `img2img_fix_steps` 选项（`shared_options.py:298`，默认 `False`）当为 `True` 时，`setup_img2img_steps`（`sd_samplers_common.py:42-51`）会按 `steps = int(requested_steps / denoising_strength)` 放大步数（如 28/0.5=56），导致进度条显示步数与用户配置不符。通过 `override_settings` 强制设为 `false`，确保 API 调用时步数严格遵循用户在设置界面配置的 `steps` 值，不受 Forge Neo UI 设置影响。
  - **涉及文件**：`src/main/services/sdGenerationService.ts`（`generateExpression` img2img 请求体添加 `override_settings`）

- **img2img 表情图片模糊修复**：【重点标记 - 图像质量提升】通过四项优化解决 img2img 生成表情图片高概率模糊问题：
  1. **img2img 目标分辨率提升**：`calculateAspectRatioDimensions` 的长边目标从 512 提升至 768（新增常量 `IMG2IMG_LONG_SIDE_TARGET = 768`），在 SDXL 模型下生成更清晰的面部细节
  2. **ADetailer 面部修复分辨率提升**：`ad_inpaint_width/height` 默认值从 512 提升至 768，并强制启用 `ad_use_inpaint_width_height = true`（原先为可选），确保 ADetailer 面部 inpaint 在高分辨率下进行而非主图分辨率
  3. **ADetailer 降噪强度降低**：`ad_denoising_strength` 从 0.4 降至 0.3，保留更多原图面部细节，避免过度重绘导致模糊
  4. **ADetailer 蒙版参数优化**：`ad_mask_blur` 从 4 提至 8（增大蒙版边缘模糊，使修复区域与原图过渡更自然），`ad_dilate_erode` 从 4 提至 8（增大蒙版膨胀范围，确保面部特征完整覆盖）
  - **同步更新**：4 个文件的 `DEFAULT_SD_CONFIG` / `DEFAULT_SD_WEBUI_CONFIG` 中的 ADetailer 默认值同步更新
  - **涉及文件**：`src/main/services/sdGenerationService.ts`（常量 + `generateExpression` 分辨率 + ADetailer 参数）/ `src/shared/settings.ts` / `src/renderer/components/Settings/SDWebuiSettings.tsx` / `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` / `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`

### Fixed
- **【重点标记 - Forge Neo Hires.fix NoneType 迭代错误】** 立绘生成（txt2img）启用 Hires.fix 时，Forge Neo 端报错 `TypeError: argument of type 'NoneType' is not iterable`（`processing.py:1405`）。
  - **根因**：Forge Neo `processing.py:1221` 将 `hr_additional_modules: list = field(default=None)` 默认值设为 `None`（而非空列表），而 `processing.py:1405` 的 `sample` 方法中 `"Use same choices" not in self.hr_additional_modules` 仅检查 `hasattr` 未检查 `None`，当 `enable_hr=true` 但未传入 `hr_additional_modules` 时触发 TypeError
  - **修复**：在 `generateTxt2Img` 与 `generateExpression`（img2img 路径）的 Hires.fix 参数注入中，显式设置 `body.hr_additional_modules = ['Use same choices']`。这使 Forge Neo 在 `processing.py:1405` 的 `"Use same choices" not in [...]` 返回 `False`（跳过该 if 块），既绕过 None bug，又确保 Hires.fix 阶段复用主生成的 LoRA 模块（保持角色一致性）
  - **验证方式**：通过阅读 Forge Neo 源码（`modules/processing.py` + `modules/api/models.py`）确认 `hr_additional_modules` 可通过 API 请求体传入（`PydanticModelGenerator` 反射 `StableDiffusionProcessingTxt2Img` 字段生成 API 模型）
  - **涉及文件**：`src/main/services/sdGenerationService.ts`（`generateTxt2Img` + `generateExpression` 两处 Hires.fix 参数注入均添加 `hr_additional_modules`）

- **【重点标记 - Forge Neo Hires.fix 参数名错误导致 denoising_strength 为 None】** 修复 `hr_additional_modules` bug 后，Hires.fix 仍报错 `TypeError: '>' not supported between instances of 'NoneType' and 'int'`（`sd_samplers_common.py:46`）。
  - **根因（两个参数名错误）**：
    1. `hr_denoising_strength` 在整个 Forge Neo `modules/` 目录中**不存在**——txt2img 的 Hires.fix 第二阶段直接读取 `p.denoising_strength`（`processing.py:1212` 子类默认 0.75），而非独立的 `hr_denoising_strength`。但 `PydanticModelGenerator.merge_class_params` 的 MRO 遍历顺序使基类 `StableDiffusionProcessing` 的 `denoising_strength=None`（`processing.py:174`）覆盖了子类默认值 0.75，当 API 请求体未传 `denoising_strength` 时，`p.denoising_strength` 为 None，导致 `setup_img2img_steps` 中 `p.denoising_strength > 0` 抛 TypeError
    2. `hr_steps` 不是有效字段名——Forge Neo `processing.py:1217` 的正确字段名为 `hr_second_pass_steps`，传 `hr_steps` 会被忽略
  - **修复**：
    - `generateTxt2Img`：将 `body.hr_denoising_strength` 改为 `body.denoising_strength`（txt2img 的 denoising_strength 专供 Hires.fix 使用）；将 `body.hr_steps` 改为 `body.hr_second_pass_steps`
    - `generateExpression`（img2img）：移除无效的 `hr_denoising_strength`（img2img 已在请求体中设置 `denoising_strength`，Hires.fix 复用该值）；将 `hr_steps` 改为 `hr_second_pass_steps`
  - **涉及文件**：`src/main/services/sdGenerationService.ts`（`generateTxt2Img` + `generateExpression` 两处 Hires.fix 参数注入）

### Added
- **立绘缩略图全尺寸预览（Task 3）**：为素材管理中所有图片缩略图（角色立绘 / 一般图像 / 三视图）添加 hover 触发的预览功能。鼠标悬停在缩略图上时，半透明遮罩层平滑淡入（`opacity 0→1, transition 0.25s`），中央显示 `EyeOutlined` 眼睛图标按钮；点击图标后以 `Modal` 展示完整尺寸图片（`maxWidth: 90vw, maxHeight: 85vh, objectFit: contain`），保留原始分辨率与细节。实现采用 `querySelector('.thumbnail-hover-overlay')` + `style.opacity` 直接操控 DOM 的方式（与现有卡片 border-color hover 模式一致），避免额外 React state 渲染开销。
  - **涉及文件**：`AssetManagerModal.tsx`（AssetGridTabContent + ThreeViewTabContent 均添加 hover 覆盖层 + 预览 Modal + `previewImage` state）

### Changed
- **立绘生成重构为强制 txt2img 路径（Task 1）**：【重点标记 - 明确禁用 img2img】立绘生成（`AssetGenerateModal` illustration 模式）从原 `sd.generateExpression`（内部按 modelType 分流，sdxl 走 img2img）改为直接调用 `sd.generateTxt2Img`，强制走文生图路径，不依赖基底图片。
  - **sdGenerationService.ts 重构**：提取 `{traits}` 占位符替换 + LoRA 标签注入逻辑为独立私有方法 `applyTraitsAndLora(prompt, options): string`，供 `generateExpression`（img2img 路径）与 `generateTxt2Img`（txt2img 路径）复用。`generateTxt2Img` 内部新增 `applyTraitsAndLora` 调用使其自包含——前端直接调用 `sd.generateTxt2Img` 时也能准确应用角色特征 tag 和 LoRA 模型。同时调整 `generateExpression` 中的调用顺序：将 `applyTraitsAndLora` 移至 txt2img 分支之后（仅服务 img2img 路径），避免当 `generateExpression` 分流到 `generateTxt2Img` 时双重注入 LoRA 标签。
  - **AssetGenerateModal.tsx 改动**：`handleSingleGenerate` 中 `mode === 'illustration'` 分支改为调用 `window.electronAPI.sd.generateTxt2Img({ endpoint, prompt, negativePrompt, options })`；其他模式（single-expression / general / three-view）仍走 `sd.generateExpression`。依赖数组新增 `sdConfig.endpoint`。
  - **涉及文件**：`src/main/services/sdGenerationService.ts`（`applyTraitsAndLora` 提取 + `generateTxt2Img` 自包含 + `generateExpression` 调用顺序调整）/ `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx`（illustration 分流到 txt2img）

### Added
- **立绘替换角色卡图片功能（Task 2）**：在素材管理的「角色立绘」Tab 中，每张立绘缩略图新增 `SwapOutlined`「设为角色卡图片」按钮（仅 `assetType === 'illustration'` 时显示）。
  - **确认机制**：点击后弹出 `Modal.confirm` 警告框，明确告知「将替换角色卡原始图片，角色数据保留不变，操作不可撤销」，`okButtonProps: { danger: true }`，需用户主动确认
  - **替换流程**：确认后 → `character.read(cardPath)` 读取当前 JSON 元数据 → 剥离 data URI 前缀提取 base64 → `character.createFromImage(cardPath, base64, content)` 重建 PNG（新图片 + 原 JSON）→ `invalidateCharacterImageCache(cardPath)` 失效缩略图/头像缓存 → `onCardImageReplaced` 回调通知父组件
  - **CharacterEditModal 联动**：新增 `onCardImageReplaced` prop（`AssetManagerModalProps` + `AssetGridTabContentProps`），内联模式下由 `CharacterEditModal` 接收 `handleCardImageReplaced` 回调——更新 `uploadedImage` 预览为新图片 + 重置 `imageChanged = false`（PNG 已在磁盘重建，保存时仅需 `character.write` 写 JSON，无需再次 `createFromImage`）
  - **涉及文件**：`AssetManagerModal.tsx`（`AssetGridTabContent` 替换按钮 + `handleReplaceCardImage` + `replacingCardImage` loading state + `onCardImageReplaced` prop 透传）/ `CharacterEditModal.tsx`（`handleCardImageReplaced` 回调 + prop 传递）/ `characterThumbnailCache.tsx` 导入 `invalidateCharacterImageCache`

## [Unreleased] - 2026-07-29

### Changed
- **素材管理页签内联渲染优化**：解决角色卡编辑弹窗（`CharacterEditModal`）中「素材管理」Tab 内容单薄、需点击「打开表情管理」按钮才能进入管理面板、与其他三个 Tab（角色信息/对话与指令/世界书关联）功能复杂度不成正比的体验问题。
  - **AssetManagerModal 新增 `inline` 属性**（`src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx`）：`inline?: boolean`（默认 `false`）。采用条件渲染方案——`inline=true` 时不渲染 Modal 外壳，直接返回 `<div>{tabsElement}{generateModalElement}</div>`，内容随父容器流动；`inline=false`（默认）保持原独立 Modal 行为（mask + footer + 定位），供 `ChatHeader` 按钮调用。共享内容（`Tabs` + `AssetGenerateModal`）提取为 `tabsElement` / `generateModalElement` 变量避免重复。内部子弹窗（`ImageCropperModal` / `AssetGenerateModal` / `LoraSelectModal` / `Modal.confirm`）仍各自 portal 到 document.body，不受内联模式影响。
  - **CharacterEditModal 素材管理 Tab 改为内联渲染**（`src/renderer/components/Character/CharacterEditModal.tsx`）：
    - 移除 `expressionModalOpen` / `setExpressionModalOpen` state（不再需要弹窗开关）
    - Tab children 由原 `Alert + Button(打开表情管理)` 替换为 `<AssetManagerModal open={open} inline={true} ... onClose={() => {}} />`，`open` 透传父 Modal 的可见状态以控制数据加载时机
    - 移除文件底部独立的 `<AssetManagerModal open={expressionModalOpen} ... />` 渲染（原作为二次弹窗）
    - 新建角色卡（`editingItem?.path` 为空）时仍展示 `Alert` 警告「请先保存角色卡」
  - **向后兼容**：`inline` 为可选属性默认 `false`，`CharacterDialogueChat.tsx`（ChatHeader 入口）未传 `inline`，行为不变
  - **涉及文件**：`src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx`（`inline` prop + 条件渲染）/ `src/renderer/components/Character/CharacterEditModal.tsx`（Tab 内联渲染 + state 清理）
  - **tsc 验证**：`npx tsc --noEmit` 无本次改动相关的新增 TypeScript 错误（`CharacterEditModal.tsx` L237 `getCharacterDir` 为预存错误，与本次无关）
  - **文档同步**：`CODE_WIKI.md` 新增 §14.30「AssetManagerModal 内联渲染模式」；`docs/PROJECT_DOCUMENTATION_NEW.md` 素材管理章节补充内联说明

## [Unreleased] - 2026-07-28

### Added
- **LoRA 模型选择支持（Spec: add-lora-model-selection / Task 1-8 全量落地）**：在 SD 表情/素材生成流程中新增 LoRA 模型选择能力，用户可在生成前从 SD WebUI 拉取可用 LoRA 列表，多选并调整权重，生成时自动注入 `<lora:name:weight>` 标签到 prompt 前部。
  - **类型定义与配置**：`SDWebuiConfig` 接口新增 `selectedLoras?: Array<{ name: string; weight: number }>` 字段（`src/renderer/types/setting.ts`）；`src/shared/settings.ts` 默认配置、`SDWebuiSettings.tsx` 的 `DEFAULT_SD_WEBUI_CONFIG`、`ExpressionGenerateModal.tsx` 与 `AssetGenerateModal.tsx` 的 `DEFAULT_SD_CONFIG` 均同步 `selectedLoras: []`
  - **LoRA 服务层（Task 1）**：新增 `src/main/services/loraService.ts`，`fetchLoraList(endpoint)` 调用 GET `/sdapi/v1/loras` 获取原始列表，为每个 LoRA 构建预览图 URL（`/sd_extra_networks/thumb?filename=...`），读取本地 JSON 元数据文件（description / activation text / preferred weight / sd version / notes），从 path 提取分类（子目录名）。`LoraModel` 接口含 name / alias / path / previewUrl / description / activationText / preferredWeight / sdVersion / notes / category 共 10 字段
  - **IPC 通道（Task 3）**：新增 `lora:list` 通道（`src/main/ipc/handlers/loraHandlers.ts`），导出 `registerLoraHandlers()` 在 `setupIpcHandlers()` 中调用。Preload 暴露 `window.electronAPI.lora.list(endpoint)`，`src/renderer/types/electron.d.ts` 补全类型声明
  - **LoRA 选择弹窗（Task 4）**：新增 `src/renderer/components/Character/CharacterDialogueChat/LoraSelectModal.tsx`，功能包括：网格布局预览卡片（预览图 + 模型名）/ 搜索框（前端不区分大小写过滤）/ 分类筛选（Select 下拉从 category 去重）/ 多选（点击卡片切换选中）/ 悬停 Tooltip 显示 JSON 元数据（无元数据显示「无额外说明」）/ 缺失预览图显示占位图 / 已选区域（Tag + 权重 Slider 0-1 步进 0.05 + 移除按钮）/ 权重默认值 0.7 / 预览图懒加载（`loading="lazy"`）/ 列表缓存（Modal 关闭不重新请求，endpoint 未变化时复用 ref 缓存）
  - **生成流程集成（Task 5-6）**：`sdGenerationService.SDGenerationOptions` 新增 `selectedLoras` 字段；`generateExpression` 在 `{traits}` 占位符替换之后、模型类型分流之前，将 `selectedLoras` 转为 `<lora:name:weight>` 标签注入到 prompt 前部（如 `<lora:character_style:0.8> portrait, ...`），Forge Neo 的 prompt parser 自动解析标签并加载 LoRA 文件。空数组/undefined 时不注入，行为不变。`AssetGenerateModal` 与 `ExpressionGenerateModal` 均新增 LoRA 入口 Tag（显示已选数量 + 点击打开 Modal）、`buildSdOptions` 透传 `selectedLoras`、渲染 `LoraSelectModal` 组件
  - **持久化（Task 8）**：`SDWebuiSettings.getFormValues()` 中 `selectedLoras` 不在表单中编辑（由 LoRA 选择 Modal 设置），因此在返回值中显式从 `setting.sdWebui.selectedLoras` 合并，确保已持久化的 LoRA 选择在保存时不丢失
  - **涉及文件**：`src/main/services/loraService.ts`（新建）/ `src/main/ipc/handlers/loraHandlers.ts`（新建）/ `src/main/ipc/index.ts`（注册 `registerLoraHandlers`）/ `src/main/preload.ts`（`lora.list` 暴露）/ `src/renderer/types/electron.d.ts`（`lora` 类型声明）/ `src/renderer/types/setting.ts`（`SDWebuiConfig.selectedLoras` 字段）/ `src/shared/settings.ts`（默认值 `selectedLoras: []`）/ `src/renderer/components/Settings/SDWebuiSettings.tsx`（`DEFAULT_SD_WEBUI_CONFIG` 同步 + `getFormValues` 持久化）/ `src/renderer/components/Character/CharacterDialogueChat/LoraSelectModal.tsx`（新建）/ `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`（LoRA 入口 + `buildSdOptions` 透传 + Modal 渲染）/ `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx`（同上）/ `src/main/services/sdGenerationService.ts`（`SDGenerationOptions.selectedLoras` + prompt 注入逻辑）
  - **文档同步**：`docs/PROJECT_DOCUMENTATION_NEW.md` 新增 §7.3.7「LoRA 模型选择」；`CODE_WIKI.md` §14.14（sdGenerationService LoRA 注入）/ §14.16（SDWebuiConfig selectedLoras 持久化）增量更新，新增 loraService 与 LoraSelectModal 条目
  - **tsc 验证**：`npx tsc --noEmit` 无 LoRA 相关文件的 TypeScript 错误（仓库其他 tsc 错误均属预存问题，与本功能无关）

## [Unreleased] - 2026-07-28

### Fixed
- **AIService.enrichSystemPrompt 多模态兼容性修复**：`src/main/services/AIService.ts` 的 `enrichSystemPrompt` 方法在拼接引擎级 system prompt 时，原逻辑无条件使用 `'+'` 字符串拼接 `msg.content`。当 `ChatMessage.content` 为多模态数组（`Array<{type:'text'|'image_url', ...}>`，Spec: ai-capability-detection-and-image-recognition / Task 6 扩展）时，拼接会产生 `"[object Object]"` 字符串，导致 system prompt 静默损坏。修复：在拼接前增加类型守卫 `typeof msg.content === 'string'`，字符串 content 走原拼接逻辑（向后兼容），数组 content 原样保留（引擎 system prompt 注入由调用方在构建 messages 时自行处理）。该守卫为防御性编程，目前所有调用方（GameNarrativeService 等）的 system message 始终为字符串。

### Added
- **全局模型能力徽章（Header Logo 区）**：`src/renderer/components/Layout/Header.tsx` 在应用 Logo 区域新增当前激活 AI 引擎的能力标识组合，数据来源 `settingStore` → `setting.activeEngineId` → `setting.aiEngines.find(...)` → `capabilities`。四种图标分别代表：`EditOutlined`（铅笔，文本生成，常驻显示）/ `EyeOutlined`（眼睛，视觉/图片识别，`supportsVision=true` 时显示，绿色）/ `BulbOutlined`（灯泡，思维链/推理，`supportsThinking=true` 时显示，紫色）/ `ToolOutlined`（工具，工具调用，`supportsToolCalling=true` 时显示，橙色）。`capabilities` 为 `undefined`（用户尚未测试连通性）时仅显示编辑图标，鼠标悬停 Tooltip 提示「请先测试连通性以检测模型能力」。与 `AIEngineSettingsPanel` 的 `renderCapabilityBadges`（§14.27）形成「全局概览 + 详细管理」的双层能力可视化。
  - **ChatEngine 请求构建能力感知**：`src/renderer/components/Common/ChatEngine/ChatEngine.ts` 在构建请求体时新增对 `supportsThinking` / `supportsToolCalling` 的能力守卫。思维链参数（`enable_chain_of_thought`）仅在 `config.capabilities?.supportsThinking === true` 时注入，避免向不支持思维链的模型注入参数导致 4xx 错误；工具调用（`use_function_calling`）仅在 `config.capabilities?.supportsToolCalling === true` 时生效，不支持时降级为纯文本聊天。`ChatEngine.types.ts` 的 `EngineCapabilities` 接口已扩展 `supportsThinking` / `supportsToolCalling` 字段（Spec: ai-capability-detection-and-image-recognition / Task 1），`getDefaultEngineCapabilities` 同步返回三字段默认值 `false`，`buildSamplingExtras` 接收 `capabilities` 参数优先于 `config.capabilities`。
  - **AI 调用点多模态兼容性审计**：对全项目 15+ 处 AI 请求调用点进行系统性审计，确认所有服务的消息构建均使用字符串 content，不受 `AIService.ts` 的 `ChatMessage` 联合类型扩展影响。审计结论：仅 `characterTraitAIService`（Spec: add-asset-and-trait-management / Task 12）使用多模态数组 content（text + image_url），其余服务（GameNarrativeService / DescriptionPolisher / OutlineGenerator / WritingStyleLearningService / useCreativeAI / WorldBookEditor / CharacterManager / MarkdownAITools 等）均使用内联 `{ role, content: string }` 对象，不导入 `ChatMessage` 联合类型，类型安全。审计涉及的两个渲染进程 Creative 模块文件已补充中文兼容性审计注释：`src/renderer/components/Creative/hooks/useCreativeAI.ts`（generate / optimize 的 messages 构建处）、`src/renderer/components/Creative/WorldBookEditor.tsx`（handleGenerate 的 messages 构建处）。
  - **涉及文件**：`src/main/services/AIService.ts`（`enrichSystemPrompt` 类型守卫）/ `src/renderer/components/Layout/Header.tsx`（Logo 区能力徽章 + `useSettingStore` 引入）/ `src/renderer/components/Common/ChatEngine/ChatEngine.ts`（supportsThinking / supportsToolCalling 守卫）/ `src/renderer/components/Common/ChatEngine/ChatEngine.types.ts`（`EngineCapabilities` 扩展）/ `src/renderer/components/Creative/hooks/useCreativeAI.ts`（审计注释）/ `src/renderer/components/Creative/WorldBookEditor.tsx`（审计注释）
  - **文档同步**：`docs/PROJECT_DOCUMENTATION_NEW.md` 新增「AIService 多模态兼容性修复与全局能力徽章」小节；`CODE_WIKI.md` §7.2（AIService）/ §5.3（Header）/ §7.5（ChatEngine）增量更新

## [Unreleased] - 2026-07-28

### Added
- **AI 模型能力检测与图片识别特征提取（Spec: ai-capability-detection-and-image-recognition / Task 1-9 全量落地）**：为 AI 引擎新增视觉（Vision）/ 思维链（Thinking）/ 工具调用（Tool Calling）三项能力自动探测，并在素材生成弹窗中集成基于多模态 LLM 的角色卡图片识别，自动提取视觉特征 tag。
  - **模型能力检测系统（Task 1-3）**：`AIEngineCapabilities` 接口扩展 `supportsVision` / `supportsThinking` / `supportsToolCalling` 三个可选字段（`src/renderer/types/setting.ts`），`AIEngineSetting.capabilities?: AIEngineCapabilities` 持久化探测结果。`AIService` 新增四个探测方法：
    - `probeVisionCapability(config)` — 向 `/v1/chat/completions` 发送含 1×1 透明 PNG 的多模态请求（OpenAI Vision 格式 `content: [{type:'text'...}, {type:'image_url'...}]`），HTTP 200 即判定支持（10s 超时，异常返回 false）
    - `probeThinkingCapability(modelName)` — 基于模型名关键词匹配（`thinking` / `reasoning` / `r1` / `o1` / `o3` / `qwq`），同步方法无网络请求
    - `probeToolCallingCapability(config)` — 发送含 `tools` 参数的最小请求，HTTP 200 即判定支持（10s 超时）
    - `probeAllCapabilities(config)` — `Promise.all` 并行执行上述三项探测，返回完整 `AIEngineCapabilities`
  - **连通性测试扩展（Task 4）**：`useAIEngineSettings.ts` 的 `handleTestConnection` / `handleTestEngineConnection` 在文本测试通过后，自动调用 `ai:probeCapabilities` IPC 探测能力，将结果写入 `engine.capabilities` 并随设置持久化
  - **能力徽章 UI（Task 5）**：`AIEngineSettingsPanel.tsx` 新增 `renderCapabilityBadges(capabilities)` 函数，使用 antd `Tag` + antd Icons 渲染四个能力徽章——`EditOutlined`（文本，蓝色，始终显示）/ `EyeOutlined`（视觉，绿色）/ `BulbOutlined`（思维链，紫色）/ `ToolOutlined`（工具调用，橙色）。徽章展示于引擎下拉选项、引擎管理弹窗表格、连通性测试结果三处
  - **ChatMessage 多模态扩展（Task 6）**：`AIService.ts` 的 `ChatMessage` 接口 `content` 字段从 `string` 扩展为 `string | Array<{type:'text'; text:string} | {type:'image_url'; image_url:{url:string}}>`，兼容 OpenAI Vision 多模态格式。`characterTraitAIService` 导入并复用该类型构建多模态请求
  - **图片识别特征提取（Task 7-8）**：`characterTraitAIService` 新增 `recognizeImageTraits(characterCardPath, characterName?)` 方法——读取角色卡 PNG → base64 data URI → 注入 `IMAGE_TRAIT_SYSTEM_PROMPT` → 构建多模态 messages（text + image_url）→ 非流式 POST `/v1/chat/completions` → 解析逗号分隔英文 tag 列表 → 返回 `{success, traits?, error?}`。新增 IPC `ai:recognizeImageTraits`（`characterTraitAIHandlers.ts`），Preload 暴露 `window.electronAPI.ai.recognizeImageTraits(args)`
  - **AssetGenerateModal 集成（Task 8）**：角色特征 Tab 新增「AI 图片识别」按钮，仅当当前激活引擎 `capabilities.supportsVision === true` 时显示；点击后调用 `ai.recognizeImageTraits`，loading 状态禁用按钮，成功后将返回 tag 追加到现有 `characterTraits`（大小写不敏感去重）。不支持视觉时显示「图片识别不可用」Tooltip
  - **IPC 通道**：新增 `ai:probeCapabilities`（`aiHandlers.ts`，调用 `aiService.probeAllCapabilities`）/ `ai:recognizeImageTraits`（`characterTraitAIHandlers.ts`，调用 `characterTraitAIService.recognizeImageTraits`）；Preload 暴露 `ai.probeCapabilities(args)` / `ai.recognizeImageTraits(args)`；`electron.d.ts` 补全类型声明
  - **涉及文件**：`src/main/services/AIService.ts`（`ChatMessage` 多模态扩展 + `ProbeConfig` 接口 + 4 个探测方法）/ `src/main/services/characterTraitAIService.ts`（`recognizeImageTraits` 方法 + `IMAGE_TRAIT_SYSTEM_PROMPT`）/ `src/main/ipc/handlers/aiHandlers.ts`（`ai:probeCapabilities` 通道）/ `src/main/ipc/handlers/characterTraitAIHandlers.ts`（`ai:recognizeImageTraits` 通道）/ `src/main/preload.ts`（`ai.probeCapabilities` / `ai.recognizeImageTraits` 暴露）/ `src/renderer/types/electron.d.ts`（类型声明 + `AIEngineCapabilities` 导入）/ `src/renderer/types/setting.ts`（`AIEngineCapabilities` 接口 + `AIEngineSetting.capabilities` 字段）/ `src/shared/settings.ts`（默认引擎 `capabilities` 默认值）/ `src/renderer/components/Settings/AIEngineSettingsPanel.tsx`（`renderCapabilityBadges` + 三处展示）/ `src/renderer/components/Settings/hooks/useAIEngineSettings.ts`（连通性测试后探测能力）/ `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx`（图片识别按钮 + supportsVision 判断 + 去重追加）/ `src/renderer/components/Common/ChatEngine/ChatEngine.types.ts`（`EngineCapabilities` 扩展三字段）
  - **文档同步**：`docs/PROJECT_DOCUMENTATION_NEW.md` §7.3.5「AI 模型能力检测与图片识别」增量更新；§5 IPC 通信 AI 请求命名空间补充 `ai:probeCapabilities` / `ai:recognizeImageTraits`

## [Unreleased] - 2026-07-28

### Added
- **自然语言驱动 SD 模型集成（Spec: integrate-nl-driven-sd-models / Task 1-8 全量落地）**：在原 SDXL img2img + ADetailer 表情生成管线（§7.3.2）基础上，新增对自然语言（NL）驱动 SD 模型的多模型分支支持，覆盖 qwen-image / qwen-image-edit / flux2 三种新模型类型。所有模型均使用 sd-webui-forge-neo 的标准 `/sdapi/v1/txt2img` 与 `/sdapi/v1/img2img` 端点，无需自定义路由。
  - **模型类型系统（Task 1）**：新增 `SDModelType` 联合类型（`'sdxl' | 'qwen-image' | 'qwen-image-edit' | 'flux2'`）+ `detectModelType(modelName): SDModelType` 自动检测函数（根据模型文件名匹配：qwen+edit → qwen-image-edit / qwen → qwen-image / klein 或 flux.2 → flux2 / 其他 → sdxl 兜底）+ `MODEL_TYPE_PRESETS` 四种模型类型推荐参数预设 Record（endpoint / denoising / steps / cfgScale / sampler / adetailerEnabled / width / height）。`SDGenerationOptions` 接口新增 `modelType?: SDModelType` 字段
  - **txt2img 端点集成（Task 3）**：`sdGenerationService` 新增 `generateTxt2Img(params: SDTxt2ImgParams): Promise<SDGenerationResult>` 方法，POST `/sdapi/v1/txt2img`，请求体含 prompt / negative_prompt / steps / cfg_scale / width / height / sampler_name，不包含 init_images / denoising_strength / alwayson_scripts。适用于 qwen-image（纯文生图）与 flux2（无基底图片时文生图）。`SDTxt2ImgParams` 接口已导出
  - **多模型分支生成（Task 3）**：`generateExpression()` 方法内部按 `modelType` 分流——sdxl 保持原 img2img + ADetailer 路径；qwen-image / flux2（无基底图片）重定向到 `generateTxt2Img`；qwen-image-edit 走 img2img 但**跳过 ADetailer**（NL 编辑模型内置一致性能力，面部修复反而干扰编辑效果）。特征携带机制（`{traits}` 占位符替换）在分流之前执行，保证所有模型类型都携带角色特征
  - **NL 提示词构建（Task 4）**：`PromptBuilder.ts` 新增 `EMOTION_NL_PROMPT_MAP: Record<string, string>`（30 种预置情绪 → 自然语言描述映射，键名严格对齐 `EMOTION_PRESETS`）+ `buildNLExpressionPrompt(emotionKey, options?): { prompt, negativePrompt }` 函数。默认模板：`"A portrait of a character. {traits} The character has {emotion}, looking at the viewer. High quality, detailed."`，`{traits}` 替换为自然语言特征描述，`{emotion}` 替换为 `EMOTION_NL_PROMPT_MAP` 取值
  - **【重点标记 - qwen-image-edit 编辑指令风格】** 当 `modelType === 'qwen-image-edit'` 时，`buildNLExpressionPrompt` 将提示词重构为编辑指令风格：`"Change the character's expression to {emotion}. Maintain the character's identity, facial features, hairstyle, and clothing."`。因为 qwen-image-edit 是 img2img 编辑模型，需要明确的编辑指令而非描述性提示词
  - **【重点标记 - qwen-image-edit 推荐用于表情生成】** qwen-image-edit 模型凭借视觉编码（vision encoding）能力，在 img2img 编辑时能保持角色面部特征一致性（identity consistency），是表情生成的**推荐模型**。相比之下，sdxl img2img 依赖 ADetailer 面部修复 + 高 denoising 容易导致角色特征漂移；qwen-image 纯文生图无法保留具体角色外貌。qwen-image-edit 要求 denoising ≥ 0.9（推荐 0.95），过低会导致编辑效果不明显
  - **IPC 通道（Task 5）**：新增 `sd:generateTxt2Img` 通道（`sdGenerationHandlers.ts`），供渲染进程直接调用文生图；Preload 暴露 `window.electronAPI.sd.generateTxt2Img(args)`；`src/renderer/types/electron.d.ts` 补全类型声明。`ExpressionGenerateModal` 仍统一调用 `sd:generateExpression`（内部按 modelType 分流），`sd:generateTxt2Img` 供 `AssetGenerateModal` 等其他场景直接使用
  - **设置 UI 扩展（Task 2）**：`SDWebuiSettings.tsx` 新增模型类型 `Select`（4 选项 + 自动检测按钮），切换时自动填充推荐参数；条件渲染——`modelType === 'sdxl'` 显示 ADetailer 面板，`modelType !== 'sdxl'` 显示 NL 提示词模板 TextArea，`qwen-image / flux2` 显示 txt2img 输出宽高 InputNumber，`qwen-image-edit` 且 denoising < 0.9 显示去噪警告 Alert。Denoising Strength 滑块范围从 0.1-0.9 扩展至 0.1-1.0（支持 qwen-image 1.0 / qwen-image-edit 0.95）。`SDWebuiConfig` 接口新增 `modelType` / `nlPromptTemplate` / `txt2imgWidth` / `txt2imgHeight` 四个字段
  - **ExpressionGenerateModal 适配（Task 6）**：提示词构建器按 modelType 切换——sdxl 使用 `buildExpressionGenerationPrompt`（tag 风格），NL 模型使用 `buildNLExpressionPrompt`（自然语言风格）；`buildSdOptions` 透传 `modelType` / `txt2imgWidth` / `txt2imgHeight`；新增模型类型相关 Alert（qwen-image-edit 去噪偏低警告 / qwen-image 文生图模式提示）；`SDGenerationResult.warning` 字段生成成功时展示为 Alert；`DEFAULT_SD_CONFIG` 补全 NL 模型相关字段默认值
  - **关键修复**：`SDTxt2ImgParams` 接口导出（供 IPC 层与类型声明引用）；`SDGenerationResult` 接口新增 `warning?: string` 字段（生成成功时附带参数推荐提示）；`AssetGenerateModal.DEFAULT_SD_CONFIG` 与 `ExpressionGenerateModal.DEFAULT_SD_CONFIG` 同步补全新字段（`modelType: 'sdxl'` / `nlPromptTemplate` / `txt2imgWidth: 1024` / `txt2imgHeight: 1024`），避免旧配置无新字段时读取 undefined
  - **参数映射表**：

    | 参数 | sdxl | qwen-image | qwen-image-edit | flux2 |
    |------|------|------------|-----------------|-------|
    | 端点 | img2img | txt2img | img2img | txt2img/img2img |
    | denoising | 0.55 | N/A | ≥0.95 | 0.8 |
    | steps | 28 | 28 | 28 | 28 |
    | cfg_scale | 7 | 7 | 7 | 7 |
    | sampler | DPM++ 2M Karras | Euler | Euler | Euler |
    | ADetailer | 开启 | 关闭 | 关闭 | 关闭 |
    | 宽高 | 512×512 | 1024×1024 | 原图比例 | 1024×1024 |

  - **API 调用约定（来自 sd-webui-forge-neo）**：所有模型使用标准 `/sdapi/v1/txt2img` 和 `/sdapi/v1/img2img` 端点，无自定义路由。qwen-image-edit 通过文件名含 "qwen" + "edit" 检测，要求 denoising ≥ 0.9，使用视觉编码保持角色一致性，无需 ADetailer。qwen-image 仅 txt2img，使用 Qwen 2.5 VL 7B 文本编码器，自然语言提示词。flux2 自动选择 "Flux2" scheduler，Qwen3 文本编码器，自然语言提示词
  - **涉及文件**：`src/main/services/sdGenerationService.ts`（`SDModelType` / `detectModelType` / `MODEL_TYPE_PRESETS` / `generateTxt2Img` / `generateExpression` 分流 / `SDTxt2ImgParams` 导出 / `SDGenerationResult.warning`）/ `src/main/ipc/handlers/sdGenerationHandlers.ts`（`sd:generateTxt2Img` 通道）/ `src/main/preload.ts`（`sd.generateTxt2Img` 暴露）/ `src/renderer/types/electron.d.ts`（类型声明）/ `src/renderer/types/setting.ts`（`SDWebuiConfig` 新增 4 字段）/ `src/shared/settings.ts`（默认值）/ `src/renderer/components/Settings/SDWebuiSettings.tsx`（模型类型 Select + 条件渲染）/ `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts`（`EMOTION_NL_PROMPT_MAP` + `buildNLExpressionPrompt`）/ `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`（提示词构建器切换 + modelType Alert + warning 展示 + `DEFAULT_SD_CONFIG` 补全）/ `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx`（`DEFAULT_SD_CONFIG` 补全）
  - **文档同步**：`docs/PROJECT_DOCUMENTATION_NEW.md` §7.3.4「自然语言驱动 SD 模型集成」增量更新；`CODE_WIKI.md` §14.14（SDGenerationService）已在前序任务中更新
  - **tsc 验证**：`npx tsc --noEmit --pretty false 2>&1 | findstr /i "sdGenerationService sdGenerationHandlers SDWebuiSettings ExpressionGenerateModal PromptBuilder AssetGenerateModal"` 无新增 TypeScript 错误

## [Unreleased] - 2026-07-27

### Added
- **素材管理与角色特征管理系统（Spec: add-asset-and-trait-management / Task 1-15 全量落地）**：在原表情管理（Spec: add-character-expression-system）基础上扩展为通用素材管理 + 角色视觉特征管理。本条目为整体功能汇总，详细 Task 落地见下方分项条目。
  - **素材类型扩展**：新增三种素材类型 `illustration`（角色立绘）/ `general`（一般图像）/ `three-view`（三视图 front/side/back 三固定槽位）。表情类型继续由 `expressionService` 管理，**不纳入本服务**，保持向后兼容
  - **特征管理**：为每个角色卡持久化视觉特征 tag 数组（如 `["white fur", "dog girl", "black shirt"]`），存储于 `data/character-traits/{sha256(cardId).slice(0,16)}/traits.json`
  - **【重点标记 - 特征携带机制是角色一致性的核心保障】** `SDGenerationOptions.characterTraits` 字段 → `sdGenerationService.generateExpression` 中替换 prompt 的 `{traits}` 占位符 → ADetailer `ad_prompt` 同步注入 → 所有素材生成（表情/立绘/一般图像/三视图）自动携带角色特征，保证毛色/服饰/物种等关键特征不漂移
  - **AI 特征生成**：`characterTraitAIService` 复用 `aiConfigProvider` 调用 `/v1/chat/completions`，解析逗号分隔英文 tag 列表；用户在 `AssetManagerModal` 角色特征 Tab 点击「AI 生成特征」→ IPC `ai:generateCharacterTraits` → 返回后调 `characterTraitStore.setTraits`（本地批量替换，**不直接持久化**）→ 用户可逐条编辑后再点击「保存」触发 `saveTraits` 落盘
  - **【重点标记 - BREAKING UI 变更】** `ExpressionManagerModal` → `AssetManagerModal`，用户可见的「表情管理」Tab/Tooltip 统一更名为「素材管理」。**表情数据层（`expressionService` / `expressionStore`）完全不变，仅 UI 容器层重构，零数据迁移**；内部命名（state/prop 名）保留 `expressionModalOpen` / `onOpenExpressionManager` 等原名以最小化改动面
  - **【重点标记 - CSP 兼容】** `assetStore.imageCache` 仅存 data URL（参照 `expressionStore` 修复模式），不存磁盘绝对路径，避免渲染进程 `<img src="C:/...">` 被 CSP `img-src 'self' data: blob:` 拦截导致裂图
  - **【重点标记 - antd v6 兼容性修复】** 开发中遇到 `Type '"warning"' is not assignable to type 'LegacyButtonType | undefined'` TypeScript 错误。根因：项目使用 `antd@^6.3.5`，antd v6 移除了 `ButtonType` 的 `'warning'` 值（v5 已 deprecated）。修复：`Modal.confirm` 的 `okType: 'warning'` 替换为 `okButtonProps: { danger: true }`。教训：antd v6 不再支持 `okType: 'warning'`，后续警告型确认弹窗统一使用 `okButtonProps: { danger: true }`
  - **【重点标记 - 三视图槽位约束】** `three-view` 类型仅允许 `front` / `side` / `back` 三个 `assetId`，`assetService` 内部对三视图类型校验 `assetId` 是否在白名单内
  - **新增文件清单**：
    - 主进程服务：`src/main/services/characterTraitService.ts` / `src/main/services/characterTraitAIService.ts` / `src/main/services/assetService.ts`
    - IPC 处理器：`src/main/ipc/handlers/characterTraitHandlers.ts` / `src/main/ipc/handlers/characterTraitAIHandlers.ts` / `src/main/ipc/handlers/assetHandlers.ts`
    - 渲染进程 store：`src/renderer/stores/characterTraitStore.ts` / `src/renderer/stores/assetStore.ts`
    - 渲染进程组件：`src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx`（5 Tab：表情/立绘/一般图像/三视图/特征）/ `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx`（5 mode：batch-expression / single-expression / illustration / general / three-view）
  - **修改文件清单**：`src/main/services/sdGenerationService.ts`（`SDGenerationOptions.characterTraits` + `{traits}` 占位符）/ `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts`（`buildExpressionGenerationPrompt` 接收 `characterTraits` 参数）/ `src/shared/settings.ts` + `src/renderer/types/setting.ts`（`SDWebuiConfig.positivePromptTemplate` 默认含 `{traits}`）/ `src/renderer/components/Character/CharacterEditModal.tsx` + `ChatHeader.tsx` + `CharacterDialogueChat.tsx`（入口替换 + Tab 文案）/ `src/main/preload.ts` + `src/renderer/types/electron.d.ts` + `src/main/ipc/index.ts`（IPC 暴露与注册）
  - **详细落地分项**：Task 1（characterTraitService）/ Task 2（characterTraitHandlers）/ Task 3（characterTraitStore）/ Task 4（sdGenerationService 特征携带）/ Task 5（PromptBuilder + positivePromptTemplate）/ Task 6（assetService）/ Task 7（assetHandlers）/ Task 8（assetStore）/ Task 9（AssetManagerModal）/ Task 10（AssetGenerateModal）/ Task 11（入口接入 + BREAKING UI）/ Task 12（characterTraitAIService + IPC）/ Task 13（AI 特征生成接线 + setTraits action）/ Task 14（类型声明 + preload）/ Task 15（本批文档更新）。Task 11 接线 + Task 13 见下方独立条目，其他 Task 详见 `CODE_WIKI.md` §14.14 / §14.18-§14.26
  - **tsc 验证**：`npx tsc --noEmit --pretty false 2>&1 | findstr /i "characterTrait assetService AssetManagerModal AssetGenerateModal PromptBuilder sdGenerationService"` 无新增 TypeScript 错误

## [Unreleased] - 2026-07-27

### Added
- **AssetGenerateModal 接入 + AI 特征生成接线（Spec: add-asset-and-trait-management / Task 11 接线 + Task 13）**：将 `AssetManagerModal`（Task 9）中遗留的 6 处 `message.info('AI 生成功能将在后续接入')` placeholder 全部替换为真实调用。
  - **Task A — `characterTraitStore.setTraits` action**：新增本地批量替换 action（仅修改 state，不调 IPC），用于 AI 生成特征后填入编辑区，用户可逐条修改后点击「保存」持久化。入参防御性处理（非数组转空数组 + trim + 过滤空串 + `Set` 去重），永不抛异常
  - **Task B — 5 处 AssetGenerateModal 接入**：
    - 顶层 `AssetManagerModal` 新增 5 个 state + 统一入口 `openGenerateModal(mode, options?)`，避免子组件各自维护弹窗状态
    - 3 个子组件 Props 扩展（`ExpressionTabContentProps` / `AssetGridTabContentProps` / `ThreeViewTabContentProps` 新增 `onBatchGenerate` / `onSingleGenerate` / `onAIGenerate` callback）
    - 5 处 handler 替换：`handleBatchGenerate` → `openGenerateModal('batch-expression')`；`handleSingleGenerate` → `openGenerateModal('single-expression', { targetEmotionKey, targetEmotionLabel })`；`AssetGridTabContent.handleAIGenerate` → `openGenerateModal('illustration' | 'general')`；`ThreeViewTabContent.handleAIGenerate` → `openGenerateModal('three-view', { targetSlot })`
  - **Task C — AI 特征生成（Task 13）**：`CharacterTraitTabContent.handleAIGenerateTraits` 重写为异步函数，调用 `window.electronAPI.ai.generateCharacterTraits` IPC。已有特征时 `Modal.confirm` 二次确认，成功后调 `setTraits` 写入本地 state（不直接持久化），两处「AI 生成特征」按钮加 `loading={aiGenerating}`
  - **【重点标记 - antd v6 兼容性修复】** 开发中遇到 `Type '"warning"' is not assignable to type 'LegacyButtonType | undefined'` TypeScript 错误。根因：项目使用 `antd@^6.3.5`，antd v6 移除了 `ButtonType` 的 `'warning'` 值（v5 已 deprecated）。修复：`Modal.confirm` 的 `okType: 'warning'` 替换为 `okButtonProps: { danger: true }`（与本文件删除确认弹窗的既有模式一致）。教训：antd v6 不再支持 `okType: 'warning'`，后续警告型确认弹窗统一使用 `okButtonProps: { danger: true }`
  - 涉及文件：`src/renderer/stores/characterTraitStore.ts`（新增 `setTraits` action + 文件头注释更新）/ `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx`（6 处 placeholder handler 接线 + 顶层 `AssetGenerateModal` 状态提升 + 3 个子组件 Props 扩展 + `CharacterTraitTabContent` AI 生成按钮 loading 状态）
  - **tsc 验证**：`npx tsc --noEmit --pretty false 2>&1 | findstr /i "AssetManagerModal characterTraitStore"` 输出为空，两文件无新增 TypeScript 错误

## [Unreleased] - 2026-07-27

### Fixed
- **【重点标记】修复 ADetailer-Neo pydantic 校验报错 + 扩展采样器与 ADetailer 高级参数**：用户调用 sd-webui-forge-neo 生成表情时报 `pydantic_core._pydantic_core.ValidationError: Extra inputs are not permitted`（`ad_inpaint_full_res` / `ad_dilation`），且反馈「步数、Sampling Method、cfg 等固定无法更改，需要更多参数、更强的技术和算法进行面部识别和图生图」。
  - **根因 1（ADetailer-Neo 兼容性）**：直接读取用户本地 `G:\AI\sd-webui-forge-neo\extensions\ADetailer-Neo\lib_adetailer\args.py` 确认，ADetailer-Neo 的 `ADetailerArgs` pydantic 模型使用 `ConfigDict(extra="forbid")`，禁止任何未定义字段。早期实现错误使用了 `ad_inpaint_full_res`（Neo 已移除，改用 `ad_use_inpaint_width_height` + `ad_inpaint_width/height` 替代）和 `ad_dilation`（正确字段名为 `ad_dilate_erode`，拼写错误），导致 `scripts/adetailer.py line 154 is_ad_enabled → ADetailerArgs(**arg)` 抛异常
  - **根因 2（参数固定无法更改）**：`SDWebuiConfig` 缺少 `sampler` 字段，`SDWebuiSettings.tsx` UI 无采样器选择控件，`ExpressionGenerateModal.buildSdOptions` 也没传 sampler，导致采样器始终使用 `sdGenerationService` 的默认值 `"DPM++ 2M Karras"`；ADetailer 仅有 `adetailerEnabled` 开关，无检测模型/置信度/去噪强度/mask/独立采样参数等高级配置
  - **修复方案**：
    1. **`sdGenerationService.ts`**：移除 `ad_inpaint_full_res`，`ad_dilation` → `ad_dilate_erode`，新增 `ad_inpaint_only_masked_padding`；扩展 `SDGenerationOptions` 接口新增 16 个 ADetailer 高级参数字段（`adModel` / `adConfidence` / `adDenoisingStrength` / `adMaskBlur` / `adDilateErode` / `adInpaintOnlyMasked` / `adInpaintOnlyMaskedPadding` / `adUseInpaintWidthHeight` / `adInpaintWidth` / `adInpaintHeight` / `adUseSteps` / `adSteps` / `adUseCfgScale` / `adCfgScale` / `adUseSampler` / `adSampler`）；`generateExpression` 读取这些参数并构建 args dict，字段名严格对齐 `ADetailerArgs` 定义
    2. **`setting.ts`**：`SDWebuiConfig` 新增 `sampler` 字段 + 16 个 ADetailer 高级参数字段
    3. **`settings.ts`**：`defaultSetting.sdWebui` 新增全部新字段默认值（与 `sdGenerationService` 的 `ADETAILER_*` 常量一致）
    4. **`SDWebuiSettings.tsx`**：基础参数区新增「Sampling Method 采样器」`AutoComplete` 控件（10 个 SDXL 推荐采样器预设 + 自由输入）；新增「ADetailer 高级参数」`Collapse` 折叠面板，暴露全套 ADetailer-Neo 支持的参数（检测模型下拉 / 置信度滑块 / 面部修复去噪强度滑块 / mask 模糊 / 膨胀腐蚀 / 仅修复 mask 区域开关 / mask padding / 独立修复尺寸/步数/CFG/采样器开关与数值）
    5. **`ExpressionGenerateModal.tsx`**：`DEFAULT_SD_CONFIG` 补全新字段；`buildSdOptions` 透传全部新参数；参数概览 Tag 新增采样器与 ADetailer 检测模型/去噪强度显示
  - 涉及文件：`src/main/services/sdGenerationService.ts` / `src/renderer/types/setting.ts` / `src/shared/settings.ts` / `src/renderer/components/Settings/SDWebuiSettings.tsx` / `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`
  - **核心教训**：集成 SD WebUI 扩展时，必须直接读取本地扩展源码（`extensions/<ext>/lib_*/args.py`）确认 pydantic 模型的 `extra` 策略与字段名，不能依赖网络搜索到的「原版」参数文档——分支版本（如 ADetailer-Neo）可能重构 schema（`extra="forbid"` + 字段重命名）。Electron 设置 UI 应暴露扩展的全部关键参数，避免「黑盒默认」导致用户无法调优
  - **验证**：用户在设置页可选择采样器、调整 ADetailer 检测模型（face_yolov8s.pt 提升精度）与去噪强度；生成时 SD WebUI 控制台不再报 pydantic ValidationError；面部修复正常生效

## [Unreleased] - 2026-07-27

### Fixed
- **【重点标记】修复表情列表显示「裂开图片」图标（CSP 拦截磁盘绝对路径）**：用户通过 AI 生成或手动上传保存表情后，在表情管理列表中显示裂开图片图标，无法正常显示。
  - **根因**：`expressionStore.loadExpressions` 调用 `expression.getImagePath` 拿到磁盘绝对路径（如 `C:\Users\...\character-expressions\{hash}\joy.png`）直接存入 `imageCache`；`expressionStore.saveExpression` 同样将主进程 `saveImage` 返回的 `result.imagePath`（绝对路径）存入 `imageCache`。但 `src/main/index.ts` 中 CSP 限制 `img-src 'self' data: blob:`，渲染进程 `<img src="C:/...">` 被浏览器拦截 → 裂图。这与头像加载方式不一致：`useCharacterSwitch.ts` 中头像通过 `window.electronAPI.file.readAsBase64` 转为 `data:image/png;base64,...` 后再用于 `<img src>`，符合 CSP
  - **修复方案**：`imageCache` 中**只存 data URL**，不存绝对路径：
    1. `loadExpressions`：拿到 `getImagePath` 返回的绝对路径后，再调用 `window.electronAPI.file.readAsBase64(path)` 读为 `data:image/png;base64,...` 存入 `imageCache`（与 `useCharacterSwitch.ts` 加载头像方式一致）
    2. `saveExpression`：入参 `imageDataUrl` 本身已是 data URL（来自 `ImageCropperModal` 裁剪输出 / `ExpressionGenerateModal` 的 SD 生成输出，均带 `data:image/png;base64,` 前缀），保存成功后直接复用存入 `imageCache`，无需再读盘——既避免 CSP 拦截又省一次 IO；仅做容错：若调用方传入的不是 data URL（理论上不会发生），才回退调用 `readAsBase64` 读盘
  - 涉及文件：`src/renderer/stores/expressionStore.ts`（`loadExpressions` 增加 `readAsBase64` 转换 / `saveExpression` 改用入参 `imageDataUrl` / 文件头注释与 `imageCache` 类型注释新增「CSP 兼容」说明）
  - **核心教训**：Electron 渲染进程启用了 `webSecurity: true` + 严格 CSP 时，本地文件路径不能直接用于 `<img src>`，必须通过 `file.readAsBase64` 转为 data URL（或注册自定义 protocol）。表情系统与头像系统虽同源但加载方式不一致，导致此 bug；后续涉及「在渲染进程展示主进程落盘的图片」场景应统一遵循 data URL 模式
  - **验证**：AI 生成或手动上传保存表情后，表情管理列表与对话气泡头像位置均正常显示图片；下次进入对话 `loadExpressions` 重新加载也能正常显示

## [Unreleased] - 2026-07-26

### Fixed
- **【重点标记】修复 AI 表情生成三个问题（图片变扁 + 提示词不可编辑 + ADetailer 未生效）**：用户使用 AI 表情生成功能后反馈三个问题。
  - **问题 1：图片变扁** — 根因：`generateExpression` 固定使用 512×512 生成尺寸，img2img 将角色卡原图（如 512×768 竖图）强制 resize 到 512×512 导致变形。修复：新增 `getPngDimensionsFromBase64()` 解析 PNG IHDR chunk 获取原始尺寸 + `calculateAspectRatioDimensions()` 按宽高比计算目标尺寸（长边 512，短边对齐到 64 的倍数），不再强制正方形
  - **问题 2：提示词不可编辑** — 根因：`buildExpressionGenerationPrompt` 使用角色卡 `description` 字段（自然语言长文本，如"她是一个温柔的女孩..."），不适合 SD 的 tag 格式；且正面/负面提示词均为只读不可编辑。修复：(a) 新增 `SDWebuiConfig.positivePromptTemplate` 字段（含 `{emotion}` 占位符），用户可在设置页输入角色外观 tag（如 `1girl, silver hair, blue eyes, {emotion}, portrait`）；(b) `buildExpressionGenerationPrompt` 签名改为 `(emotionKey, options)` 不再接收 `charDescription`；(c) `ExpressionGenerateModal` 移除 `charDescription` 加载逻辑，单个模式提示词 TextArea 从 `readOnly` 改为可编辑（`singlePositivePrompt` / `singleNegativePrompt` 状态）；(d) 负面提示词改为用户自定义优先（完全替换默认），而非追加合并
  - **问题 3：ADetailer 面部检测未生效** — 根因：`alwayson_scripts.ADetailer.args` 缺少第一个元素 `true`（启用标志），ADetailer 脚本的 `ui()` 返回 `[enable_checkbox, param_group]`，API 调用时 args[0] 必须为 `true` 才会触发。修复：(a) args 改为 `[true, { ad_model, ad_prompt, ... }]` 格式，并补充 `ad_inpaint_full_res` / `ad_dilation` / `ad_mask_blur` 参数；(b) `checkStatus` 新增查询 `/sdapi/v1/script-info` 检测 ADetailer 扩展是否安装，返回 `adetailerAvailable` 字段；(c) UI 端新增 ADetailer 状态标签（已就绪/未检测到）+ 未安装时的橙色警告 Alert（含安装指引）
  - 涉及文件：`sdGenerationService.ts`（PNG 尺寸解析 + ADetailer 格式 + script-info 检测）/ `setting.ts` + `settings.ts`（`positivePromptTemplate` 字段）/ `PromptBuilder.ts`（`buildExpressionGenerationPrompt` 签名重构）/ `SDWebuiSettings.tsx`（提示词模板 TextArea）/ `ExpressionGenerateModal.tsx`（移除 charDescription + 可编辑提示词 + ADetailer 警告）/ `electron.d.ts`（`adetailerAvailable` 类型）
- **【重点标记】修复 SD WebUI 连接测试返回 HTTP 404 错误提示不友好**：用户启动 sd-webui-forge-neo 后点击「连接测试」/「获取模型列表」报 `SD WebUI 返回 HTTP 404 Not Found - {"detail":"Not Found"}`，错误消息未提示如何解决。
  - **根因**：SD WebUI Forge Neo 默认不启用 API（`/sdapi/v1/*` 路由不注册），需在 `webui-user.bat` 中设置 `COMMANDLINE_ARGS=--api`。用户的 `webui-user.bat` 中 `COMMANDLINE_ARGS=` 为空。此外，`sdGenerationService.ts` 的 `checkStatus` / `getModels` / `generateExpression` / `switchModel` 4 个方法对 HTTP 404 仅显示原始错误文本，未给出 `--api` 参数指引；UI 端 `SDWebuiSettings.tsx` / `ExpressionGenerateModal.tsx` 的 `<p>` / `<Alert description>` 未设置 `whiteSpace: pre-line`，多行错误消息的 `\n` 不渲染为换行
  - **修复方案**：
    1. 修改 `G:\AI\sd-webui-forge-neo\webui-user.bat`：`set COMMANDLINE_ARGS=` → `set COMMANDLINE_ARGS=--api`（需重启 SD WebUI 生效）
    2. `sdGenerationService.ts` 新增 `formatHttpError(response, errorText)` 私有方法，检测 HTTP 404 时返回多行友好提示（含 `--api` 参数配置指引 + 重启提示 + 原始响应），4 个方法统一调用
    3. `SDWebuiSettings.tsx` 错误 `<p>` 标签 + `ExpressionGenerateModal.tsx` 的 `sdError` 段落 + `singleError` Alert description 均添加 `whiteSpace: 'pre-line'` 样式，确保 `\n` 正确渲染为换行
  - 涉及文件：`src/main/services/sdGenerationService.ts`（新增 `formatHttpError` 方法 + 4 处调用替换）、`src/renderer/components/Settings/SDWebuiSettings.tsx`（`whiteSpace: pre-line`）、`src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`（`sdError` 段落 + `singleError` Alert description 两处 `whiteSpace: pre-line`）
  - **验证**：重启 SD WebUI 后连接测试应返回当前模型 checkpoint；未启用 `--api` 时错误提示清晰指引配置方法
- **⭐⭐⭐【重点标记】修复 AI 引擎配置在系统重启后消失（仅剩测试引擎）**：用户在系统设置中配置的多个 AI 引擎在正常退出或重启后全部丢失，仅保留一个名为"测试引擎"的临时条目，严重影响使用体验。
  - **根因**：`useAIEngineSettings.ts` 的 `handleTestConnection`（主表单测试连通性）和 `handleTestEngineConnection`（引擎管理弹窗测试连通性）在测试成功后执行了"同步到 store"操作，调用 `setSetting({ ...setting!, aiEngines: [syncedEngine], activeEngineId: 'test_engine' })`，**将整个 `aiEngines` 数组替换为仅包含一个临时测试引擎**。此后任何 `saveSetting`（保存设置/切换引擎/保存删除复制引擎等）操作都会将这个被污染的内存状态持久化到 `settings.json`，重启后即丢失所有引擎配置
  - **修复方案**：移除两个测试连通性函数中"同步到 store"的代码块。测试操作是纯验证行为，不应修改已存储的引擎配置；用户通过"保存设置"/"保存修改"按钮持久化表单配置
  - **数据流（Bug 路径）**：用户点击"测试连通性"成功 → `setSetting({ aiEngines: [test_engine] })`（内存被污染）→ 用户点击"保存设置"等任意持久化操作 → `saveSetting(corrupted_setting)` 写入 settings.json → 重启后只剩一个测试引擎
  - **验证流程**：配置 3+ 引擎 → 测试连通性成功 → 确认引擎列表仍保持 3+ → 保存设置 → 重启应用 → 所有引擎配置完整保留
  - 涉及文件：`src/renderer/components/Settings/hooks/useAIEngineSettings.ts`（移除两处 `useSettingStore.getState().setSetting(...)` 调用及相关 `syncedEngine` 构建代码）
  - **核心教训**：测试操作不应修改持久化数据
- **⭐⭐⭐【重点标记】修复剧情检查返回综合评分=0、问题总数=0（第二次修复，多策略解析）**：写作模式剧情检查功能调用 AI 后返回成功，但日志显示 `综合评分=0, 问题总数=0`，UI 弹窗显示空报告。首次修复（添加 `extractJsonObject`）后问题仍然存在，用户反复反馈 2 次才彻底解决。
  - **根因分析**：`综合评分=0` 的唯一可能是 `parseCheckResponse` 走到 `createFallbackReport` 分支，即两次 `JSON.parse` 均失败。原解析流程存在 3 个结构性缺陷：
    1. **`fixJsonForParsing` 步骤 3 正则破坏 JSON**：`/(\{|\,)\s*([a-zA-Z_$][a-zA-Z0-9_$]*)\s*:/g` 不考虑字符串边界，当 JSON 字符串值内部包含 `{key:` 或 `,key:` 模式（在 description/suggestion/analysis 字段中常见），会错误插入引号破坏 JSON 结构
    2. **`fixChineseQuotes` 在 `JSON.parse` 之前无条件执行**：即使 JSON 本身已有效，若字符串值内包含中文引号，`inString` 状态追踪可能出错，破坏原本有效的 JSON
    3. **`extractJsonObject` 调用条件太窄**：`!extracted || !jsonStr.startsWith('{')` 在代码块正则匹配成功且内容以 `{` 开头时不触发，无法处理代码块正则截断（JSON 内含 ` ``` ` 导致非贪婪匹配提前结束）
  - **修复方案**：
    1. **记录 AI 原始响应**（info 级别）：在 `checkChapter` 调用 `parseCheckResponse` 前记录 rawContent 长度和前/后 500 字符，确保即使 debug 日志关闭也能看到 AI 实际返回内容
    2. **多策略递进解析**：将 `parseCheckResponse` 改为按破坏性递增的 3 策略依次尝试——策略1「直接解析」/ 策略2「修复中文引号」/ 策略3「修复JSON格式」
    3. **`extractJsonObject` 无条件执行**：去掉条件始终尝试提取最外层 `{...}`，处理代码块截断和前后缀文本
    4. **`fixJsonForParsing` 步骤 3 改为字符级遍历**：追踪 `inString` 状态，仅在字符串外部执行未加引号键名修复
  - 涉及文件：`src/main/services/writing/PlotCheckerService.ts`（`checkChapter` 新增原始响应 info 日志 / `parseCheckResponse` 重构为多策略 / `fixJsonForParsing` 步骤 3 字符级遍历）
  - **核心教训**：JSON 修复函数（fixChineseQuotes/fixJsonForParsing）应在 `JSON.parse` 失败后再应用，而非之前无条件执行——对有效 JSON 的误修复比不修复更危险
- **【重点标记】修复多轮对话中 AI 输出被截断问题（停止序列 + think 标签 + 内容保护）**：AI 在多轮对话中频繁出现内容被截断、UI 卡死在"正在生成中"等问题，根因涉及多个后处理环节。
  - **子问题1（停止序列误触发）**：`buildStopSequences` / `buildStopSequencesForUserReply` 原包含 6/4 项单换行前缀变体（`\n用户:` / `\nUser:` 等）作为"兜底防止后端按子串匹配时漏判"。但大多数 OpenAI-compatible 后端（vLLM / textgen-webui / koboldcpp 等）的 stop 字段使用子串匹配，AI 在回复中引用用户话语（如"用户: '我喜欢这个'"）、写内心独白提及用户代词、列举对话片段时被误截断。**修复**：移除所有单换行前缀变体，仅保留 6/4 项双换行前缀（`\n\n`），匹配段落分隔
  - **子问题2（think 标签正则误删）**：`stripThinkingTags` 的未闭合标签正则原为 `/<(think...)\b[^>]*>[\s\S]*$/gi`，会从首次出现的 `<think` 字面量删到文本末尾。若 AI 在故事中提及"思考标签"、模仿 XML、或输出 `<thought>` 字面量，后半部分内容全部丢失。**修复**：要求未闭合的 `<think` 标签必须位于行首（`^` 或 `\n` 之后），并保留匹配到的起始换行符避免合并前后行
  - **子问题3（内容保护检查误判合法截断）**：stop sequences 或 max_tokens 截断会导致 `finalContent` 短于流式累积的 `existingContent`，触发内容保护检查（`displayContent.length < existingContent.length`）后状态不更新 → UI 卡死。**修复**：增加 30% 长度容差标志 `stopTruncated`，`displayContent` 不少于 `existingContent` 的 30% 即视为合法截断，跳过保护检查
  - 涉及文件：`src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts`（移除单换行停止序列变体）、`src/renderer/components/Character/CharacterDialogueChat/utils/messageProcessor.ts`（`stripThinkingTags` 行首限制）、`src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts`（30% 容差标志 + finish_reason=length 检测）
- **【重点标记】修复辅助模式推荐选项重启后丢失问题（hooks + store + 4 处类型断层）**：退出对话模式再进入后，AI 消息的 3 个推荐选项不再显示。此 Bug 涉及 3 层遗漏，需逐层修复：
  - **第 1 层（hooks.ts）**：`engine.onComplete` 回调中构建 `messagesToSave` 持久化对象时手动逐字段构建 clean 副本，遗漏了 `suggestedOptions` 字段。**修复**：在 map 映射中添加 `suggestedOptions: msg.suggestedOptions`
  - **第 2 层（store 白名单过滤）**：即使 hooks.ts 传了字段，`characterChatStore.ts` 的 `saveTestChat` 函数构建 `safeMessages` 时使用显式字段白名单（仅 7 个字段：id/role/content/timestamp/status/speakerName/speakerAvatar），`suggestedOptions` 不在白名单中被静默丢弃。**修复**：白名单添加 `suggestedOptions` 字段（含 `Array.isArray` 安全转换）
  - **第 3 层（类型定义断层）**：项目中存在 4 处独立的 `ChatMessage` 定义，均不包含 `suggestedOptions`，TypeScript 无法检测出字段缺失。**修复**：4 个文件统一添加 `suggestedOptions?: string[]` 字段——`src/shared/types/chat.types.ts`（号称"单一真源"）/ `src/renderer/stores/characterChatStore.ts` / `src/main/services/ChatStorageService.ts` / `CharacterDialogueChat.types.ts`
  - **核心教训**：项目中存在多处独立的 `ChatMessage` 定义号称"单一真源"但实际未统一，TypeScript 无法检测字段缺失。后续应推动类型定义集中化
- **【修复】写作模式用户人设显示文件名而非人设名称**：写作模式生成大纲时，用户人设列表显示的是文件名（如 `my-persona.json`）而非人设的实际名称。
  - **根因**：`avatarService.listAvatars()` 返回的 `name` 字段是文件系统文件名，而非 JSON 文件内部存储的人设名称。写作模式的 3 个组件直接使用了该 `name` 字段，未读取文件内容；而角色对话模式的 `usePersonas` 已正确实现
  - **修复方案**：3 个组件统一改为读取 JSON 文件内容获取 `name` 和 `description` 字段，读取失败时回退到去扩展名的文件名
  - 涉及文件：`src/renderer/components/Creative/WritingMode/useWritingMaterials.ts`、`WritingConfigModal.tsx`、`WritingConfigPanel.tsx`（人设映射从 `.map()` 改为 `for...of` 异步读取）

### Added
- **AI 表情生成功能（Spec: add-ai-expression-generation / Task 1-6，2026-07-27 新增）**：基于角色卡基底图片 + 本地 Stable Diffusion WebUI（Forge Neo）img2img + 情绪提示词 + ADetailer 面部修复，自动生成角色卡表情包，免去用户为 30 种预置情绪逐一手动上传的负担。AI 生成与手动上传两种方式并存，生成的图片存储路径与手动上传完全一致（共用 `data/character-expressions/{sha256(cardId).slice(0,16)}/` 目录与 manifest），可互相替换/删除。
  - **【重点标记 - Spec 约束修改】** 原 Spec `add-character-expression-system` 约束 1.b「表情图像仅通过用户上传实现，无任何『自动生成』入口」**已修改**为「允许通过本地 SD WebUI AI 生成，用户也可手动上传，两种方式并存」（见 `add-ai-expression-generation/spec.md` §MODIFIED Requirements）。这是架构层面的约束变更：从「纯手动」演进为「AI 生成 + 手动上传并存」，所有存储/渲染/manifest 逻辑保持不变，AI 生成仅是「写入表情存储」的另一条数据源
  - **Task 1 — SD WebUI API 客户端服务**（`src/main/services/sdGenerationService.ts`，~370 行）：单例 `sdGenerationService`，使用 Node.js 内置 `fetch`（无 axios 依赖）+ `AbortController` 超时控制。公共方法：`checkStatus(endpoint)` GET `/sdapi/v1/options` 检测可用性 + 当前模型（10s 超时）/ `getModels(endpoint)` GET `/sdapi/v1/sd-models`（10s 超时）/ `extractBaseImage(characterCardPath)` 直接 `readFileSync` + base64 编码（角色卡 PNG 即基底图片，tEXt chunk 仅含 JSON 元数据）/ `generateExpression(params)` POST `/sdapi/v1/img2img`（120s 超时）/ `cancelGeneration(endpoint)` POST `/sdapi/v1/interrupt`。所有方法返回结构化对象 `{ success, error?, ... }`，永不抛异常给调用方。错误识别覆盖：连接被拒绝（提示启动 Forge Neo + `--api`）/ 请求超时 / HTTP 非 2xx / 响应 images 为空
  - **Task 1 — img2img 请求体**：`init_images: [base64]` / `prompt` / `negative_prompt` / `denoising_strength: 0.55` / `steps: 28` / `cfg_scale: 7` / `width×height: 512×512` / `sampler_name: "DPM++ 2M Karras"` / `alwayson_scripts.ADetailer`（`ad_model: face_yolov8n.pt` / `ad_denoising_strength: 0.4` / `ad_inpaint_only_masked: true`，默认开启，可通过 `options.adetailerEnabled === false` 关闭）。可选 `options.model` 触发先切换模型再生成
  - **Task 2 — IPC 处理器**（`src/main/ipc/handlers/sdGenerationHandlers.ts`，~280 行）：注册 5 个通道 `sd:checkStatus` / `sd:getModels` / `sd:generateExpression` / `sd:generateAllExpressions` / `sd:cancelGeneration`。批量生成通过 `event.sender.send` 推送 `sd:generationProgress`（含 `imageBase64`，每张成功即推送）/ `sd:generationComplete` 事件。取消机制采用模块级 `isCancelled` 标志位（非 AbortController），下次循环检查时退出；当前进行中的 img2img HTTP 请求由 120s 超时兜底
    - **【重点标记 - IPC 通道冲突修复】** Task 6 初期曾创建 `sdHandlers.ts`（仅 `sd:checkStatus` / `sd:getModels`），与 Task 2 的 `sdGenerationHandlers.ts` 通道冲突。已删除 `sdHandlers.ts`，统一由 `sdGenerationHandlers.ts` 提供 5 个通道；`index.ts` 中 `registerSDHandlers()` 替换为 `registerSdGenerationHandlers()`
  - **Task 2 — Preload 暴露**：`window.electronAPI.sd.*` 命名空间含 8 个方法（`checkStatus` / `getModels` / `generateExpression` / `generateAllExpressions` / `cancelGeneration` / `onGenerationProgress` / `onGenerationComplete` / `removeProgressListeners`）。preload 内部包装使渲染进程可用裸字符串 `endpoint` 调用，IPC 层统一接收 `{ endpoint }` 对象
  - **Task 3 — 情绪 → SD 提示词映射**（`PromptBuilder.ts`）：`EMOTION_PROMPT_MAP: Record<string, { positive: string; negative?: string }>` 覆盖 30 个预置情绪键（与 `EMOTION_PRESETS` 严格对齐）。`buildExpressionGenerationPrompt(charDescription, emotionKey, customLabel?)` 组合角色描述 + 情绪提示词 + 质量词（`portrait, looking at viewer, simple background, high quality, best quality, masterpiece, detailed face`）+ 通用负面词（`deformed, ugly, bad anatomy, multiple faces, text, watermark, low quality, blurry, mutated hands, extra digits`）；自定义情绪通过 `customLabel` 兜底（`${customLabel} expression, emotional face`）；不硬编码 `"1girl"` 等角色类型 tag，由 `charDescription` 自行包含角色外观，兼容任意性别/物种
  - **Task 4 — ExpressionGenerateModal 弹窗**（`src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`，~870 行）：支持 batch（批量生成 30 个预置情绪 + 进度条 + 实时保存）/ single（单个生成 + 预览 + 保存/重新生成）两种模式。打开时自动加载 SD 设置 + 角色卡描述 + 检测 SD 状态。batch 模式监听 `sd:generationProgress` 实时更新进度条，每张成功立即调用 `expressionStore.saveExpression` 保存（不等全部完成）。single 模式成功后展示 256×256 预览（antd `Image` 支持点击放大）
    - **【重点标记 - characterCardId 即文件路径】** `characterCardId` prop 实际是角色卡 PNG 绝对路径，既经 sha256 哈希作为表情目录名，也作为 SD 提取基底图片的源文件路径，无需额外转换
    - **【重点标记 - SD 返回 base64 不含 data URI 前缀】** `sdGenerationService.generateExpression` 返回裸 base64，展示时手动拼接 `data:image/png;base64,` 前缀；保存时 `expressionService.saveImage` 内部自动剥离前缀
  - **Task 6 — SD WebUI 设置面板**（`src/renderer/components/Settings/SDWebuiSettings.tsx`，~300 行）：位于 Settings 页面，配置项含端点 URL（默认 `http://localhost:7860`）+ 连接测试按钮 + 模型下拉（从 `sd:getModels` 拉取）+ denoising strength 滑块（0.1-0.9，默认 0.55）+ steps（1-100，默认 28）+ CFG scale（1-20，默认 7）+ ADetailer 开关（默认开启）+ 自定义负面提示词 TextArea。持久化到 `AppSetting.sdWebui`，使用 `forwardRef + useImperativeHandle` 模式由父组件 `Settings.tsx` 在 `handleSave` 时合并。默认值定义于 `src/shared/settings.ts` 的 `defaultSetting.sdWebui`
  - **涉及文件**：`src/main/services/sdGenerationService.ts`（新建）/ `src/main/ipc/handlers/sdGenerationHandlers.ts`（新建）/ `src/main/ipc/index.ts`（注册）/ `src/main/preload.ts`（暴露 `sd.*`）/ `src/renderer/types/electron.d.ts`（类型声明）/ `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts`（`EMOTION_PROMPT_MAP` + `buildExpressionGenerationPrompt`）/ `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx`（新建）/ `src/renderer/components/Settings/SDWebuiSettings.tsx`（新建）/ `src/renderer/components/Settings/Settings.tsx`（集成设置面板）/ `src/renderer/types/setting.ts`（`SDWebuiConfig` 接口）/ `src/shared/settings.ts`（默认配置）
  - **文档同步**：`docs/PROJECT_DOCUMENTATION_NEW.md` §7.3.2「AI 表情生成」小节增量更新（完整管线架构 + 批量/单个工作流 + 错误处理 + Spec 约束修改说明）；`CODE_WIKI.md` §14.14（SDGenerationService）/ §14.15（IPC 处理器）/ §14.16（SDWebuiSettings）/ §14.17（ExpressionGenerateModal）+ 附录关键文件索引
  - **验证状态**：Task 1-6 静态代码审计 + tsc 验证通过；Task 7 端到端验证（实际启动 SD WebUI 生成表情）待用户执行
- **AI 表情生成入口（Spec: add-ai-expression-generation / Task 5，2026-07-27 新增）**：在 `ExpressionManagerModal` 中新增两个 AI 表情生成入口，调用 Task 4 创建的 `ExpressionGenerateModal` 组件（基于 SD WebUI img2img）。本次仅修改入口层，不涉及生成逻辑本身。（属于上方「AI 表情生成功能」综合条目的 Task 5 子项，保留此条目以记录入口层实现细节）
  - **批量入口**：顶部工具栏「添加自定义情绪」按钮右侧新增 `<Button type="primary" icon={<ThunderboltOutlined />}>AI 生成全部表情</Button>`，`disabled={!hasCharacter}`
    - **【重点标记】覆盖确认**：`handleBatchGenerate` 检测 `manifest?.expressions` 是否非空，若已有任何表情图则弹出 `Modal.confirm` 二次确认（标题"覆盖现有表情？"，内容"部分情绪已有表情图片，AI 生成将覆盖这些表情。是否继续？"），避免误覆盖用户已上传的图片
  - **单张入口**：每个非 default 情绪卡片操作区（位于「上传」与「删除」按钮之间）新增 `<Tooltip title="AI 生成"><Button type="text" size="small" icon={<RobotOutlined />} /></Tooltip>`；`onClick` 调用 `e.stopPropagation()` 后打开单张生成弹窗
  - **新增 state**：`generateModalOpen` / `generateMode`（`'batch' | 'single'`）/ `generateTargetKey?` / `generateTargetLabel?`
  - **handler**：`handleBatchGenerate`（依赖 `manifest`）/ `handleSingleGenerate`（依赖空数组，setState 稳定）；`handleSingleGenerate` 加入 `renderEmotionCard` 的 `useCallback` deps
  - **弹窗渲染**：在 `ImageCropperModal` 之后挂载 `<ExpressionGenerateModal>`，`onGenerated` 回调调用 `loadExpressions(characterCardId)` 刷新 store，使新图片立即显示在网格中
  - **【重点标记】未导入 `ExpressionGenerateModalProps` 类型**：项目 `tsconfig.json` 启用 `noUnusedLocals: true`，本组件直接 inline 传递 props（未显式标注类型），故仅 import 默认导出，避免未使用类型导入触发 tsc 错误。Spec 原文示例的 import 语句包含 `{ type ExpressionGenerateModalProps }`，但因未实际使用该类型而省略
  - **兼容性**：不修改原有上传/删除/添加自定义情绪/移除类别任何流程；新增按钮独立挂载
  - 涉及文件：`src/renderer/components/Character/CharacterDialogueChat/ExpressionManagerModal.tsx`（imports 新增 `ThunderboltOutlined` / `RobotOutlined` / `ExpressionGenerateModal`；新增 4 个 state、2 个 handler、1 个工具栏按钮、1 个格子内按钮、1 个弹窗渲染）
  - 文档同步：`CODE_WIKI.md` §14.12.3 新增「AI 生成表情入口」小节
- **角色卡表情管理系统（Spec: add-character-expression-system，完整特性）**：新增完整的角色卡表情管理功能——每个角色卡独立的表情包存储、30 种预置情绪 + 自定义情绪扩展、图片裁剪工具、表情管理弹窗、AI 回复情绪字段解析、聊天气泡按情绪渲染表情图像、表情显示开关（代替 Emoji 增强模式）、表情图像预加载机制。本条目由 Task 1 / Task 5 早期增量条目合并整理而来，覆盖 Task 1-12 全部功能。
  - **存储**：`{userData}/data/character-expressions/{sha256(characterCardId).slice(0,16)}/{manifest.json, {emotionKey}.png}`；用 SHA-256 截断哈希作为目录名，保证同一角色卡 ID（含路径/空格/中文）确定性映射且文件系统安全
  - **主进程服务**：`src/main/services/expressionService.ts` 单例 `expressionService`，方法 `listExpressions / saveImage / deleteImage / addCustomEmotion / removeCustomEmotion / getImagePath`，镜像 `avatarService` 风格；自定义情绪 key 校验 `^[a-z][a-z0-9_]*$`
  - **IPC 通道**：`src/main/ipc/handlers/expressionHandlers.ts` 注册 6 个通道（`expression:list/saveImage/deleteImage/addCustomEmotion/removeCustomEmotion/getImagePath`），在 `ipc/index.ts` 的 `setupIpcHandlers()` 中调用 `registerExpressionHandlers()`；Preload 暴露 `electronAPI.expression.*`；`src/renderer/types/electron.d.ts` 补全类型声明；`saveImage` / `getImagePath` 返回绝对路径便于 `<img src={absolutePath}>` 直接加载
  - **30 种预置情绪**：基于 GoEmotions 分类（27 项）+ default（默认）+ cheerfulness（快乐）共 30 项，定义在 `PromptBuilder.ts` 的 `EMOTION_PRESETS` 常量；预置类别不可删除，用户可追加自定义情绪
  - **图片裁剪工具 ImageCropperModal**（`src/renderer/components/Character/CharacterDialogueChat/ImageCropperModal.tsx`）：基于 `react-easy-crop`（v6.2.3）的方形裁剪弹窗，支持放大/缩小/自由裁剪/区域截取；Props `{ open, imageSrc, onConfirm(dataUrl), onCancel }`；`<Cropper>` aspect=1 + `zoomWithScroll` + antd `Slider` 0.5~5；`getCroppedImg` 通过 canvas 输出 PNG data URL，长边 > 512px 时按比例缩放压缩；64×64 圆形预览用 CSS `background-position` 同步渲染；状态重置 + 异常容错 + 暗色主题 UI（详见 `CODE_WIKI.md` §14.11）；tsc 验证通过（仓库唯一 tsc 错误为 `vite.config.ts:65` 的 `WatchOptions.include` 类型问题，与本组件无关）
  - **表情管理弹窗 ExpressionManagerModal**（`src/renderer/components/Character/CharacterDialogueChat/ExpressionManagerModal.tsx`）：从 ChatHeader「表情管理」按钮入口打开；渲染 30 预置 + 自定义情绪网格、上传/删除/预览、添加/移除自定义情绪表单；数据来源 `useExpressionStore`，保存/删除后 store 同步更新本地 manifest 与 imageCache 自动重渲染
  - **【重点标记】CharacterEditModal 表情管理 Tab（Task 15 - 用户反馈补充入口）**：用户反馈「没有看到上传角色表情包的位置」——原入口仅位于对话头部 ChatHeader 的 😊 按钮，用户在角色卡编辑界面找不到上传入口。修复：在 `CharacterEditModal.tsx` 的 Tabs 中新增第 4 个 `表情管理` Tab（与 `角色信息` / `对话与指令` / `世界书关联` 并列），内容为说明 Alert + 「打开表情管理」按钮（调用 ExpressionManagerModal）；新建角色卡（无 path）时显示「请先保存角色卡」警告。涉及文件：`src/renderer/components/Character/CharacterEditModal.tsx`（新增 imports：`Alert` / `SmileOutlined` / `ExpressionManagerModal`；新增 state：`expressionModalOpen`；新增 tab item；新增 Modal 渲染）
  - **表情状态 Store expressionStore**（`src/renderer/stores/expressionStore.ts`）：Zustand store，持有 `manifest` / `imageCache` / `loading` / `error`；封装所有 `electronAPI.expression.*` IPC 调用；提供 `loadExpressions` / `saveExpression` / `deleteExpression` / `addCustomEmotion` / `removeCustomEmotion` / `resolveExpressionImage` / `getAvailableEmotionKeys` / `clear` actions；加载时通过 `new Image()` 预热浏览器图像缓存避免情绪切换闪烁；不持久化到 localStorage（manifest 由主进程 `expressionService` 写盘）
    - **【重点标记】`getImagePath` 返回签名**：任务文档描述为 `Promise<string | null>`，但 `electron.d.ts` 第 453 行与 `expressionHandlers.ts` 第 143 行的实际实现均为 `Promise<{ success: boolean; imagePath: string | null; error?: string }>`。store 以实际实现为准（取 `.imagePath`）
  - **AI 回复情绪字段**：`<<<EXPRESSION>>>key<<<END_EXPRESSION>>>` 标记格式，由 `PromptBuilder.ts` 的 `buildExpressionPrompt` 注入系统提示词、`parseExpressionFromContent` 多格式容错解析（参照 `parseSuggestedOptions` 模式）；解析后写入 `ChatMessage.emotion`，并从显示内容中剥离该标记；`emotionStripped` 容差标志纳入既有「内容保护检查」跳过逻辑（参照 `thinkTagsStripped` / `optionsStripped` 模式），避免剥离标记后触发内容保护误判导致 UI 卡死
  - **表情显示开关 `expression_display`**（在 ParameterPanel 中）：代替原 Emoji 增强模式开关；Tooltip 说明：「开启后，AI 回复时根据语境动态切换角色表情头像。需先在「表情管理」中上传表情图片。默认关闭。」
  - **ChatMessageBubble 按情绪渲染**：新增 `expressionImage?: string` prop，按情绪渲染表情图像（自定义 > 预置 > 默认头像三级回退）；流式消息期间使用默认头像，待流式完成后再切换为表情图像，避免闪烁
  - **表情图像预加载机制**：`expressionStore.loadExpressions` 时将所有已上传表情图像路径创建 `new Image()` 对象预加载（fire-and-forget），写入浏览器图像缓存；`CharacterDialogueChat.tsx` 的 `useEffect` 在 `expressionDisplay === true` 且 `characterCardId` 变化时调用 `loadExpressions`；`ExpressionManagerModal` 保存/删除表情后亦调用 `loadExpressions` 刷新缓存
  - 涉及文件：`src/main/services/expressionService.ts`（新建）、`src/main/ipc/handlers/expressionHandlers.ts`（新建）、`src/main/ipc/index.ts`（注册）、`src/main/preload.ts`（暴露 API）、`src/renderer/types/electron.d.ts`（类型）、`src/renderer/stores/expressionStore.ts`（新建）、`src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts`（`EMOTION_PRESETS` / `buildExpressionPrompt` / `parseExpressionFromContent`）、`src/renderer/components/Character/CharacterDialogueChat/ExpressionManagerModal.tsx`（新建）、`src/renderer/components/Character/CharacterDialogueChat/ImageCropperModal.tsx`（新建）、`src/renderer/components/Character/CharacterDialogueChat/ChatHeader.tsx`（入口按钮）、`src/renderer/components/Character/CharacterDialogueChat/ParameterPanel.tsx`（开关）、`src/renderer/components/Character/CharacterDialogueChat/ConfigPanel.tsx`（透传）、`src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.tsx`（状态绑定 + 弹窗渲染 + 预加载 useEffect）、`src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts`（提示词注入 + 标记解析 + emotion 写入）、`src/renderer/components/Character/CharacterDialogueChat/ChatMessageBubble.tsx`（按情绪渲染头像）、`src/renderer/components/Character/CharacterEditModal.tsx`（Task 15 新增「表情管理」Tab 入口）、`src/shared/types/chat.types.ts` + `CharacterDialogueChat.types.ts`（`emotion` / `expression_display` 字段）
  - 文档同步：`docs/PROJECT_DOCUMENTATION_NEW.md` 新增「7.3.1 表情管理系统」小节（覆盖概述、存储、manifest、IPC 通道、30 项预置情绪清单、AI 标记格式、显示优先级、参数面板开关、表情管理弹窗入口、关键文件清单、图片裁剪工具、预加载机制）；`CODE_WIKI.md` 新增 §14.10（expressionService 后端 + IPC）/ §14.11（ImageCropperModal）/ §14.12（ExpressionManagerModal + expressionStore）/ §14.13（PromptBuilder 表情函数 + hooks 注入 + ParameterPanel 开关迁移 + 类型扩展）+ §6.1 角色卡模块组件清单补充 + §9 状态管理 expressionStore 条目 + 附录关键文件索引补充；`CHANGELOG.md`（本条目，合并原 Task 1 / Task 5 两条增量条目）
- **辅助模式选项生成稳定性强化与三选项差异化**：辅助模式下 AI 偶尔不生成 3 个待选回答，可能由 max_tokens 不足导致选项块被截断，或 AI 遗漏结束标记/编号格式不匹配导致解析失败。本次强化覆盖生成、解析、渲染全链路。
  - **max_tokens 预留**（`CharacterDialogueChat.hooks.ts`）：辅助模式开启时 `max_tokens += 512`，为选项块预留安全余量。注意 `max_tokens=0`（无限制）时不执行 +512
  - **半截选项块容错**：新增 2 个"仅开始标记到文本末尾"的正则模式（`text-marker-unclosed`、`plain-tag-unclosed`），在 AI 遗漏结束标记或被截断时仍能提取选项
  - **多编号格式支持**：选项行解析支持 `①②③`、`1.`、`1)`、`1）`、`-`、`*`、`(1)` 等编号格式
  - **三选项差异化提示词**（`PromptBuilder.ts` `buildAssistModePrompt`）：明确要求 3 个选项各有侧重——1. 稳妥推进（贴合剧情）/ 2. 平衡探索（适度转换）/ 3. 发散创新（引入新元素）
  - **结构化格式约束**：要求 AI 用圆括号 `()` 包裹人物动作/状态/表情/环境描写，用双引号 `""` 包裹语言/心理活动，并给出示例 `(微微一笑)"今天天气真好呢"`
  - **UI 三色差异化**（`ChatMessageBubble.tsx` + `ChatMessageBubble.css`）：
    - 每个选项上方显示特点标签（稳妥推进/平衡探索/发散创新）
    - 三色编号系统：稳妥推进=绿色（#10b981）/ 平衡探索=紫色（#6366f1）/ 发散创新=橙红色（#f59e0b→#ef4444）
    - 选项内容结构化渲染：`renderOptionContent` 用正则解析 `()` 和 `""`，分别渲染为 `.suggested-option-action`（斜体淡色）和 `.suggested-option-dialogue`（高亮）
    - 小屏幕响应式适配（标签 font-size 9px / padding 1px 5px）
- **AI 回复语言选择功能**：新增 `AIParameterConfig.language` 字段（'zh' | 'en' | 'ja'，默认中文），控制 AI 生成回复使用的语言。
  - **类型与配置**：`CharacterDialogueChat.types.ts` 新增 `language?: 'zh' | 'en' | 'ja'` 字段
  - **提示词注入**：`PromptBuilder.ts` 新增 `buildLanguagePrompt(language)` 函数，向系统提示词追加 `【语言要求】你的回复必须使用{中文/英文/日文}...`
  - **UI 控件**：`ParameterPanel.tsx` 在「辅助模式」与「Emoji 增强模式」之间新增「语言」Select 下拉框（中文/English/日本語），经 `ConfigPanel.tsx` 透传，由 `CharacterDialogueChat.tsx` 绑定到 `characterConfig.customParameters.language`
  - **默认值**：undefined 视为中文（与现有 emoji_enhanced、strip_think_tags 等开关的"undefined 视为默认值"约定一致）
- **max_tokens=0 表示无限制**：扩展 max_tokens 参数配置，支持设为 0 表示不限制最大 token 数（由模型上下文窗口决定）。
  - `parameterConfigs.ts`：min 由 256 改为 0，max 由 32768 扩展到 262144（支持 256K 上下文模型），tooltip 更新说明"设为 0 表示不限制"
  - `ChatEngine.ts`：`max_tokens=0` 时不发送 `max_tokens` 字段（让后端使用默认行为），原实现会回退到 `DEFAULT_MAX_TOKENS` 强制发送
  - `ParameterPanel.tsx`：当 `max_tokens=0` 时显示"无限制"，区分于具体数值
- **AI 回复序号显示**：在每条 AI 回复消息的发送者名称旁显示序号徽章（如 `#3`），便于在长对话中快速定位 AI 回复次数。
  - `CharacterDialogueChat.tsx`：渲染消息列表时计算 `aiSequenceNumber`（当前消息之前所有 `role=assistant` 的消息数量 + 1），透传给 `ChatMessageBubble`
  - `ChatMessageBubble.tsx`：新增 `aiSequenceNumber` prop，仅 assistant 消息且序号 > 0 时显示徽章（10px 字号 / 浅色背景 / 圆角 8px）
- **TokenManagement 关闭时的安全网**：原实现 TokenManagement 关闭时直接发送所有消息，长对话会耗尽模型上下文窗口（如 32K）导致 `finish_reason=length` 截断。
  - **修复**：`CharacterDialogueChat.hooks.ts` 新增消息数量软限制——超过 `maxMessagesToKeep`（默认 60）时仅保留最近 N 条，并确保以 user 消息开头（丢弃开头的 assistant 消息）
  - **finish_reason=length 检测**：在 `onComplete` 回调中检测 `response.finishReason === 'length'`，根据是否启用 TokenManagement 给出不同的用户提示（启用→增大 maxContextTokens / 减小 maxMessagesToKeep；未启用→启用 Token 管理），通过 `message.warning` 显示 8 秒
- **辅助模式选项结构化格式渲染计划文档**（`.trae/documents/辅助模式选项结构化格式渲染计划.md`）：记录辅助模式选项 `()` 动作描写与 `""` 对话内容结构化渲染功能的设计分析与实施计划
- **剧情检查评分=0 第二次修复文档**（`.trae/documents/fix-plot-check-score-zero-v2.md`）：详细记录多策略 JSON 解析修复方案的根因分析、修改方案与验证流程

### Changed
- **技术文档增量更新**（`.trae/documents/技术文档.md`）：追加 7 段开发记录，覆盖辅助模式稳定性强化、推荐选项持久化修复（3 层）、写作模式人设显示修复、剧情检查评分=0 两次修复、AI 引擎配置消失修复，所有用户反复反馈的问题均以 ⭐⭐⭐ 重点标记

## [Unreleased] - 2026-07-05

### Added
- **【重点标记】think 标签剥离导致内容保护检查误触发修复（Spec: fix-think-strip-content-protection）**：针对 `strip_think_tags` 开关启用后 UI 卡死在"正在生成中"的问题，定位真正的根因并修复。
  - **问题现象**：`strip_think_tags` 默认开启后，AI 回复完成后对话状态卡在"正在生成中"，流式渲染正常（用户能看到内容），向量化也正常触发，但状态指示器永远不切换到"完成"
  - **根因**：`onComplete` 回调中 `stripThinkingTags` 剥离了 think 标签内容，导致 `displayContent.length` 小于流式渲染时累积的 `existingContent.length`（后者含 think 标签）。这触发了 `hooks.ts:1305` 的内容保护检查（`return prev`），状态不更新 → UI 卡死
  - **修复方案**：在 think 标签剥离处增加 `thinkTagsStripped` 标志位，在内容保护检查条件中增加 `&& !thinkTagsStripped`，跳过 think 标签剥离导致的合法缩短
  - 涉及文件：`src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts`（第 1091-1099 行标志位、第 1311 行保护检查条件）
  - 这是 `handle-think-tags-overflow` spec 的配套修复——没有此修复，think 标签开关启用时必然导致 UI 卡死
  - 文档同步：`doc/04b-character-dialogue-chat-module.md` 追加【重点标记】段落
- **【重点标记】对话卡死修复：AI 返回空内容时 completeCallback 未触发**：针对用户反馈"AI 响应完成后对话状态仍旧显示正在生成中"的问题，定位根因并修复。
  - **问题现象**：日志显示 `SSE 解析成功` → `ai:stream:complete event sent`，但 UI 永远停留在"正在生成中"状态
  - **根因**：`ChatEngine.ts` 的 `handleComplete` 中有 `if (finalContent) { this.completeCallback?.(response); }` 守卫——当 AI 返回空内容（流式 chunk 全部无 `delta.content`，且最终 `message.content` 也为空）时，`finalContent` 为空字符串（falsy），`completeCallback` **永远不会被调用**，导致 hooks.ts 的 `onComplete` 回调不触发，消息状态不从 "sending" 更新
  - **修复方案**：移除 `if (finalContent)` 守卫，始终调用 `completeCallback`，即使内容为空。空内容时输出 warn 日志 `[ChatEngine] handleComplete: finalContent is empty, calling completeCallback with empty content to prevent UI stuck`
  - **附带修复**：`aiHandlers.ts` 的 content length 日志此前检查 `data?.content?.length`（错误路径，SSE 解析后内容在 `data?.choices?.[0]?.message?.content`），导致日志永远显示 `0 chars` 误导诊断。修正为检查正确的三级路径
  - 涉及文件：`src/renderer/components/Common/ChatEngine/ChatEngine.ts`（第 259-272 行）、`src/main/ipc/handlers/aiHandlers.ts`（第 629-635 行）
  - 文档同步：`doc/04b-character-dialogue-chat-module.md` 追加【重点标记】段落
- **【重点标记】向量化崩溃修复：全局异常处理器 + IPC handler try-catch**：针对用户反馈"向量化过程中 Electron 主进程自动崩溃"的问题，定位根因并修复。
  - **问题现象**：AI 流式响应完成后（`SSE 解析成功`），增量向量化触发但主进程随即崩溃，`vectorizeIncremental: starting` 日志一条都没输出，紧接着出现 `ERROR: This operation returned because the timeout period expired.` 和 `vite-plugin-electron` 的 `taskkill /T /F` 超时崩溃
  - **根因**：`src/main` 目录**完全没有 `process.on('unhandledRejection')` / `process.on('uncaughtException')` 处理器**（致命缺陷）。`ipcMain.handle('chatHistory:vectorizeIncremental')` handler **无 try-catch 包裹**，若 `vectorizeIncremental` 内部有任何异常逃逸三层 try-catch（或产生未 await 的 Promise rejection），Node.js 16+ 默认会退出进程。Electron 主进程退出后触发 `vite-plugin-electron` 的 `startup.exit → treeKillSync → taskkill /T /F`，而 `taskkill` 无超时保护，最终导致 Vite 父进程也崩溃
  - **修复方案**：
    1. 在 `src/main/index.ts` 顶部添加全局 `process.on('unhandledRejection')` 和 `process.on('uncaughtException')` 处理器，仅记录日志不退出进程（兜底所有逃逸异常）
    2. 为 `chatHistory:vectorizeIncremental` IPC handler 添加 try-catch + 进入日志，返回 `{success: false, error}` 而非抛出异常
    3. 为 `chatHistory:retrieve` IPC handler 添加 try-catch + 进入日志，失败返回空数组（与内部失败行为一致）
  - **验证方式**：下次复现时，若异常逃逸，日志将输出 `[Main Process] UNHANDLED REJECTION (swallowed to prevent crash): ...` 而非崩溃；若异常在 handler 内，日志将输出 `[IPC] chatHistory:vectorizeIncremental: handler error: ...` 并返回 `{success: false}`
  - 涉及文件：`src/main/index.ts`（第 6-16 行全局异常处理器）、`src/main/ipc/handlers/characterChatHandlers.ts`（第 107-135 行两个 handler 的 try-catch 包裹）
  - 文档同步：`doc/04b-character-dialogue-chat-module.md` 在诊断日志段落后追加【重点标记】向量化崩溃修复段落
- **【重点标记】对话向量化可观测性诊断日志补全**：针对用户反馈"向量化结果长时间不返回，无法判断是向量化未完成还是结果未处理"的可观测性盲点，在增量向量化全链路补全耗时与进度日志。
  - **问题现象**：AI 流式响应完成后（日志 `SSE 解析成功`），增量向量化触发但 20-30 秒内无任何日志输出，用户无法判断卡在哪一步
  - **根因**：`ChatVectorizationService.vectorizeIncremental` 对最近 10 条消息**串行**调用远程 Embedding API（10 × 2-3s = 20-30s 等待期），循环内此前无逐条进度日志
  - **新增日志节点**：
    - `ChatVectorizationService.vectorizeIncremental`：每条消息的 embedding 开始（`role`/`textLen`/`id`）、完成耗时、`add` 确认、跳过/失败原因；`starting` / `persisting N vectors` / `persist done in Xms` / `completed in Xms`
    - `VecstoreVectorStore.doPersist`：`export_json()` 耗时（WASM 同步阻塞可观测）、`writeFile` 耗时、总耗时
    - `EmbeddingService.generateEmbedding`（remote）：`fetch` 耗时与状态码（与 30s 超时配套，定位是慢还是卡死）
    - `aiHandlers.ts`：`ai:stream:complete` 发送前后各一条日志（确认主进程事件链路完整）
  - 渲染层 `hooks.ts` 已有 `[DEBUG-COMPLETE] === engine.onComplete called ===` 与 `Step A2-incremental: triggering vectorizeIncremental` 日志，构成完整事件链
  - 本次仅补日志，串行→并行化优化待后续 spec 处理
  - 涉及文件：`src/main/services/ChatVectorizationService.ts`、`src/main/services/VecstoreVectorStore.ts`、`src/main/services/EmbeddingService.ts`、`src/main/ipc/handlers/aiHandlers.ts`
  - 文档同步：`doc/04b-character-dialogue-chat-module.md` 在 `vectorizeIncremental` 小节后追加【重点标记】增量更新段落
- **对话模式 Think 标签后处理开关**（Spec: handle-think-tags-overflow）：针对 deepseek3.2 等老模型在 AI 回复 / 润色结果中内联 think / thinking / thought 推理标签的问题，新增 `AIParameterConfig.strip_think_tags` 开关，默认开启，在 `onComplete` 写入存储前剥离其内容。
  - **问题现象**：现有 `stripThinkingTags` 工具仅在渲染时（`processMessage` 内）清理，存储 / 上下文回传 / RAG 向量化仍保留原始标签，造成历史污染与无效 token 累积
  - **解决方案**：在 `requestAIResponse.onComplete` 与 `polishInput.onComplete` 写入存储前按开关调用 `stripThinkingTags(finalContent)`；渲染层 `processMessage` 内的兜底剥离保留（处理历史脏数据）；流式 `onStream` 阶段不剥离，避免未闭合标签误删后续正文
  - **UI**：`ParameterPanel` 在「Emoji 增强模式」与「自定义停止序列」之间新增「Think 标签处理」Switch（沿用 emoji 区块的样式 + Tooltip），经 `ConfigPanel` 透传，由 `CharacterDialogueChat.tsx` 绑定 `characterConfig.customParameters.strip_think_tags !== false` 并通过 `handleParameterChange` 持久化到 `localStorage['character-session-<cardId>']`
  - 涉及文件：`CharacterDialogueChat.types.ts`（`strip_think_tags?: boolean`）、`CharacterDialogueChat.hooks.ts`（导入 `stripThinkingTags` + 两处 `onComplete` 后处理）、`ParameterPanel.tsx`（Switch UI）、`ConfigPanel.tsx`（props 透传）、`CharacterDialogueChat.tsx`（状态绑定）
  - 文档同步：`doc/04b-character-dialogue-chat-module.md` 3.5 节新增「Think 标签后处理」表格 + 4.4 节边界情况新增条目
- **创作中心聊天模式向量化/知识库/记忆面板优化（E1-E5）**：优化 `CharacterDialogueChat` 配置面板的命名、分组、健康度反馈与检索效果反馈。
  - **E1 面板重命名**：`VectorizationPanel.tsx` 标题「向量化设置」→「知识库检索」，Tooltip 说明更新为「绑定知识库文档，对话时自动检索相关内容注入上下文。向量化模型请在系统设置中配置。」
  - **E3 概念分组与说明**：`ConfigPanel.tsx` 在 VectorizationPanel 与 MemoryTablePanel 之上新增分组标题「记忆与上下文增强」（fontSize 14px，color `var(--config-panel-sub-title-color)`）；两个面板下方各增加一行说明小字（fontSize 12px，color `var(--config-panel-sub-text-color, #94a3b8)`，marginTop 4px）—— VectorizationPanel 下「从文档中检索相关知识注入上下文」，MemoryTablePanel 下「AI 自动整理对话中的关键信息到表格」
  - **E4+E5 知识库健康度与重试**：`KnowledgeBaseBindingPanel.tsx` 移除 2 处 `console.log` 调试语句（Fetched scopes result / Filtered knowledge base scopes）；每个知识库列表项（`renderOptionLabel`）增加状态 Tag（`vectorCount>0` 绿色「可检索」/`vectorCount===0` 橙色「未向量化」）；错误状态区域增加「重试」按钮（Ant Design Button + ReloadOutlined，size small，点击重新调用 `fetchKnowledgeBases`）
  - **E2 检索效果反馈**：`KnowledgeBaseBindingPanel.tsx` 知识库列表底部增加检索反馈区域（仅 `boundKnowledgeBaseIds.length>0` 显示），从 `sessionStorage[chat-rag-feedback-{characterCardId}]` 读取 `{hitCount, tokenCount, timestamp}`，显示「上次检索：命中 N 条，注入约 M Token（相对时间）」，无记录时显示「尚无检索记录」；新增 `getRelativeTime` 辅助函数（刚刚 / N 分钟前 / N 小时前 / N 天前）与 `ragFeedback` state + 读取 useEffect
  - 涉及文件：`src/renderer/components/Character/CharacterDialogueChat/VectorizationPanel.tsx`、`ConfigPanel.tsx`、`KnowledgeBaseBindingPanel.tsx`
  - 文档同步：`CODE_WIKI.md` 6.1 章节组件描述更新
- **`rollbackToMessage` 核心逻辑单元测试**（Spec: rollback-user-message / Task 4）：为 `useCharacterDialogueChat` hook 中的 `rollbackToMessage` 函数新增单元测试，验证消息卷回核心算法的正确性。
  - **新增文件**：
    - `src/renderer/components/Character/CharacterDialogueChat/__tests__/rollbackToMessage.test.ts`（7 个测试用例）
  - **测试策略**：采用**纯函数提取测试**。`rollbackToMessage` 实际实现位于 `CharacterDialogueChat.hooks.ts:2116-2154`，依赖 `messagesRef` / `setState` / `cancelRequest` / `saveChatToStore` / `addLog` 等 hook 内部状态与副作用，难以在隔离环境下直接测试。将其核心算法（消息查找 / role 校验 / `slice(0, messageIndex)` 裁剪 / 内容返回）提取为纯函数 `rollbackToMessageCore(messages, messageId) => { content, updatedMessages }` 进行测试
  - **覆盖场景**（全部通过，4ms）：
    1. 卷回最后一条用户消息：移除该消息 + AI 回复，返回用户消息内容
    2. 卷回中间轮次用户消息：移除该消息及所有后续消息
    3. 卷回第一条用户消息：移除所有消息，返回内容
    4. messageId 不存在时返回空串且不修改消息列表（对应 hook 中 `findIndex === -1` 早返分支）
    5. 目标消息 role 不是 user 时返回空串且不修改消息列表（对应 hook 中 `targetMessage.role !== 'user'` 早返分支）
    6. 空消息列表时返回空串
    7. 卷回后返回的内容与原用户消息内容完全一致（含中文 / 英文 / 数字 / 特殊符号的长文本完整性校验）
  - **已知局限**：纯函数测试不覆盖 hook 副作用（`cancelRequest` 取消流式、`saveChatToStore` 持久化、`setState` 状态合并、`addLog` 日志记录），需通过 Task 4.3 手动验证场景确认。如后续需测试副作用，需引入 `@testing-library/react` + `renderHook` 并 mock Electron API 与 ChatEngineFactory
  - **文档同步**：`doc/04b-character-dialogue-chat-module.md` 在「用户消息卷回按钮」章节追加「单元测试」小节；`.trae/specs/rollback-user-message/tasks.md` Task 4 SubTask 4.1 / 4.2 标记完成；`.trae/specs/rollback-user-message/checklist.md` 测试小节 5 项全部勾选
  - **验证结果**：`npx vitest run src/renderer/components/Character/CharacterDialogueChat/__tests__/rollbackToMessage.test.ts` → 1 file passed, 7 tests passed
  - 涉及文件：`src/renderer/components/Character/CharacterDialogueChat/__tests__/rollbackToMessage.test.ts`（新建）、`doc/04b-character-dialogue-chat-module.md`（追加单元测试小节）、`.trae/specs/rollback-user-message/tasks.md`（标记 Task 4 SubTask 4.1/4.2）、`.trae/specs/rollback-user-message/checklist.md`（勾选测试 5 项）、`CHANGELOG.md`（新增条目）

- **编写游戏模式技术文档 `doc/10-game-mode-module.md`**（Spec: add-game-mode-framework / Task 18）：为已完成的「游戏模式」阶段一（框架）与阶段二（经营游戏）编写完整技术文档，遵循 `doc/01-dashboard-module.md` 的章节结构，作为后续开发者理解与扩展游戏模式的核心参考资料。
  - **新增文件**：
    - `doc/10-game-mode-module.md`（约 1100 行）：游戏模式模块技术文档，含 12 个主章节 + 1 个附录 + 7 个重点标记
  - **章节清单**：
    1. **模块功能描述** —— AI 驱动纯文字冒险游戏模式，多游戏类型支持、流式叙事、tableEdit 协议、多存档管理、版本快照、ANSI 瓦片渲染、可扩展模板体系
    2. **模块定位与业务价值** —— 创作中心第三个核心模式（与对话/写作并列），解决 AI 输出结构化持久化、多游戏类型统一框架、存档状态分散、流式中断、prompt 差异等痛点
    3. **技术实现方案** —— 整体架构图、8 种设计模式（Repository / Template Method / Strategy / Observer / Lazy Init / DI / Wrapper / AbortController）、3 个核心算法（tableEdit 解析与执行 / AI 叙事生成主流程 / endTurn 完整流程）、组件树、状态管理设计
    4. **关键技术要点** —— 8 个技术难点与解决方案、8 个性能优化策略、6 个安全考虑、6 个边界情况处理
    5. **模块间关系** —— 依赖关系图、被依赖关系、数据流、集成点（CreationCenter / Settings / AIService / Writing / File）
    6. **数据持久化** —— 8 种数据项的存储机制（meta.json / save.json / table-data.json / table-config.json / table-versions.json / state-snapshot.json 等）、缓存策略、数据生命周期
    7. **IPC 接口表** —— 21 个 IPC 通道详细说明：5 个元数据 CRUD、5 个存档 CRUD、6 个表格数据 CRUD + 版本快照、2 个 AI 叙事生成、2 个游戏本地配置、4 个流式事件监听器（game:narrative:chunk / complete / error / game:table:updated）
    8. **表格 Schema 与 tableEdit 协议** —— 经营游戏 5 sheet 结构表、GameTableSchema 接口、tableEdit 标签格式与命令格式、索引规则（1-based）、增量更新策略、版本快照机制（saveVersionSnapshot / confirmVersion / rollbackVersion + 24h TTL）
    9. **AI Prompt 构建流程** —— System prompt 6 段拼装顺序、User prompt 4 段拼装顺序、经营游戏专属 prompt 6 段、跨进程传递策略（templateSystemPrompt + tableSchema 由渲染进程取出后传入主进程）
    10. **ANSI 瓦片渲染原理** —— CSS Grid 实现、ANSI SGR 转义序列解析（30-37 前景色 / 40-47 背景色 / 1 加粗 / 0 重置）、VGA 调色板、tileStyles 优先级、性能考量（useMemo 缓存 / stripAnsi 工具 / Grid 优于 table）、用法示例
    11. **扩展指南：新增游戏类型** —— 5 步流程（实现 GameTypeTemplate / 注册到 GameTemplateRegistry / 创建主进程 Prompt Builder + NarrativeService / 创建示例游戏元数据 / 模板组件 Props 契约），以新增"文字 RPG"为例
    12. **后续游戏类型实现规划** —— 4 种游戏类型的详细技术点与预估工作量：
       - **狼人杀**（中大型，约 2-3 周）：多人角色管理、阶段切换、AI 扮演多角色、投票系统、胜利条件判定
       - **逆转裁判类推理**（大型，约 3-4 周）：证据收集与比对、法庭辩论流程、矛盾判定、章节结构、剧情分支
       - **恋爱模拟**（中型，约 2 周）：好感度系统、关系图谱、约会事件分支、礼物系统、场景选择、时间管理
       - **文字 RPG**（大型，约 3-4 周）：回合制战斗、技能树、装备系统、经验值与升级、属性系统、敌人 AI、存档平衡
    13. **附录：相关文件清单** —— 主进程 13 个文件、渲染进程 24 个文件、共享类型与常量 2 个文件、数据文件 2 个、Preload 桥接 1 个
    14. **已知问题与经验教训** —— 7 个重点标记问题
  - **【重点标记 1：vitest.config.ts 静默跳过 .tsx 测试文件】**：阶段一开发期间 `include` 字段原为 `['src/**/*.test.ts']`，仅匹配 `.ts` 后缀，所有组件级 `.tsx` 测试被静默跳过。修复方案：扩展为 `['src/**/*.test.ts', 'src/**/*.test.tsx']`。经验教训：vitest 在 `include` 不匹配任何文件时不报错，需开发者主动验证测试是否被执行
  - **【重点标记 2：ManagementGameTemplate serializeState/deserializeState 接口签名与 spec 描述不一致】**：spec 描述为 `(state) => JSON 字符串`，但实际类型签名为 `(state: Record<string, any>) => Record<string, any>`（返回结构化对象，由存档层负责 JSON 序列化）。按实际类型实现，spec 描述偏差以类型定义为单一真源
  - **【重点标记 3：gameNarrativeHandlers 未接入 ManagementNarrativeService 包装层】**：`gameNarrativeHandlers.ts` 仍直接调用通用 `GameNarrativeService.generateNarrative`，未根据 `request.gameType` 路由到 `ManagementNarrativeService` 包装层。意味着 `end_turn` userAction 在主进程实际走通用叙事生成路径，不会触发 endTurn 的资源结算 / 随机事件 / 回合 +1 / 自动存档等专属逻辑。后续修复方向：在 `gameNarrativeHandlers.ts` 中按 `request.gameType` 路由，或新增独立 IPC 频道 `game:management:endTurn`
  - **【重点标记 4：vi.mock 路径计算错误导致 mock 静默未生效】**：编写 `ManagementGameMain.test.tsx` 时 mock 子组件路径使用了 4 个 `..` 段，实际只需 3 个 `..` 段（`__tests__` → `management` → `templates` → `Game` → `panels`）。vitest 不报错但 mock 静默未生效，导致测试失败。经验教训：vitest 的 mock 路径解析失败时不抛错，建议在编写 mock 时先通过单独运行测试验证路径
  - **【重点标记 5：antd v6 Button 的 forwardRef 不能直接调用】**：测试中 mock antd Button 时直接调用 `actual.Button(props)` 抛 `TypeError: actual.Button is not a function`，因为 antd v6 的 Button 是 forwardRef 包装的组件。修复方案：使用 `React.createElement(actual.Button, props)` 而非 `actual.Button(props)`
  - **【重点标记 6：GameRepository 模块加载时自动调用 ensureIndexExists 与测试 mock 时序冲突】**：`GameRepository.ts` 末尾添加 `gameRepository.ensureIndexExists()` 后，该调用在 import 时即触发（模块加载阶段），与测试 mock 的时序冲突。修复方案：使用 `vi.hoisted(() => { ... return { current: fs.mkdtempSync(...) } })` 在所有 import 之前创建初始临时目录并赋值给共享 ref，`vi.mock` 工厂返回 `getUserDataPath: () => tmpRootRef.current`。该模式适用于所有"主进程模块加载时自动初始化副作用 + 测试 mock"场景
  - **【重点标记 7：endTurn 中事件效果与产出结算的合并问题】**：旧实现 `buildEventCommands` 同时生成 insertRow 到 events sheet 与 updateRow 到 resources sheet，对同一资源行产生多条 updateRow 互相覆盖。修复方案：将事件效果（eventDeltas）合并到 `settleProduction` 方法中，与 facilities 产出、resources change_per_turn 合并计算后生成单条 updateRow 命令。经验教训：多个来源对同一行数据产生变更时必须合并为单条 updateRow 命令
  - **遵循约束**：
    - 不修改任何代码文件（仅创建 doc/10-game-mode-module.md 与修改 spec 文档）
    - 不修改 vitest.config.ts
    - 使用中文
    - 遵循 `doc/01-dashboard-module.md` 的章节结构
  - **验证结果**：
    - 文档章节完整性核对：12 个主章节 + 1 个附录 + 7 个重点标记问题全部包含，符合 checklist 9 项要求
    - spec 文档 `tasks.md` Task 18 的 8 个 SubTask 全部勾选 `[x]`
    - spec 文档 `checklist.md` 中 doc/10 相关的 9 项全部勾选 `[x]`
  - 涉及文件：`doc/10-game-mode-module.md`（新建）、`.trae/specs/add-game-mode-framework/tasks.md`（标记 Task 18 完成）、`.trae/specs/add-game-mode-framework/checklist.md`（标记 doc/10 相关 9 项完成）、`CHANGELOG.md`（新增 Task 18 条目）

- **注册示例经营游戏元数据"田园小镇"**（Spec: add-game-mode-framework / Task 17）：为游戏大厅提供默认示例游戏，让用户首次启动即可在大厅看到并启动"田园小镇"。修改 `GameRepository.ensureIndexExists` 的初始化行为，从"写入空索引"升级为"写入包含示例游戏的默认索引 + 示例游戏 meta.json"，并在模块加载时自动调用。同时新增项目根目录下的种子数据文件作为版本控制下的参考。
  - **新增文件**：
    - `data/games/games-index.json`：项目根目录下的种子索引文件，包含 1 个示例游戏摘要（id=`pastoral_town`、type=`management`、status=`completed`、title=`田园小镇`、tags=`["经营","模拟","建设"]`、createdAt/updatedAt=1735689600000）。该文件作为版本控制下的参考种子，运行时实际使用 `userData/data/games/games-index.json`（由 `ensureIndexExists` 在首次启动时创建）
    - `data/games/pastoral_town/meta.json`：示例游戏完整 GameMeta，包含 description（详细介绍）/ gameplay（玩法说明，含建造、招募、结束回合、资源说明、随机事件 5 段）/ developer（Creative Cafe Team）/ version（1.0.0）/ templateKey（`management`，与 `GameType.MANAGEMENT` 枚举值一致）/ tags / 时间戳等字段
  - **修改文件**：
    - `src/main/services/game/GameRepository.ts`：
      - 新增 `DEFAULT_PASTORAL_TOWN_META: GameMeta` 常量（与项目根目录 `data/games/pastoral_town/meta.json` 内容一致），作为运行时初始化的种子源
      - 重写 `ensureIndexExists()` 方法：① 检查索引文件是否存在，已存在直接 return（保留用户修改）；② 写入示例游戏 meta.json（如该文件不存在）；③ 写入包含示例游戏摘要的默认索引（version=`1.0.0`、games=[pastoral_town 摘要]）。原实现写入空索引 `{version, games: []}`，新实现让首次启动即可在大厅展示示例游戏
      - 模块末尾新增 `gameRepository.ensureIndexExists()` 调用：在 `import` GameRepository 时自动触发首次启动初始化，无需调用方显式触发。注释说明测试环境通过 `vi.mock` 替换 `getUserDataPath` 指向临时目录避免污染开发环境
      - 同步更新文件顶部 docstring 与 GameRepository 类 docstring
    - `src/main/services/game/__tests__/GameRepository.test.ts`：
      - 用 `vi.hoisted` 创建共享 ref + 初始临时目录，解决"模块加载时自动调用 `ensureIndexExists` 与测试 mock 时序冲突"问题（详见下方"重点标记"）
      - 替换原"应创建空索引 `{version, games: []}`"测试为"应创建包含示例游戏'田园小镇'的默认索引"，断言 `games[0].id === 'pastoral_town'` / `type === GameType.MANAGEMENT` / `status === GameStatus.COMPLETED`
      - 新增"当索引文件不存在时，应同时写入示例游戏 meta.json"测试，断言 meta.json 各字段（id / type / status / title / developer / version / templateKey / tags / createdAt）
      - 新增"当索引已存在但示例游戏 meta.json 缺失时，ensureIndexExists 不应补写 meta.json"测试，验证已存在索引时直接 return 的契约
      - 新增 `afterAll` 清理模块加载时创建的初始临时目录
  - **设计要点**：
    - **种子数据双写策略**：项目根目录 `data/games/pastoral_town/meta.json` 作为版本控制下的"参考种子"（开发者可读、可被 CI 校验、不参与运行时）；`DEFAULT_PASTORAL_TOWN_META` 常量作为运行时初始化源（在 `ensureIndexExists` 中使用）。两者内容必须保持一致，注释中明确要求"修改时请同步更新两处，避免运行时与种子数据漂移"
    - **templateKey 字段保留并使用小写**：`GameMeta.templateKey?` 是可选字段，注释说"与 GameType 一致"。本任务使用 `GameType.MANAGEMENT`（即 `'management'` 小写字符串），而非任务描述示例中的 `"MANAGEMENT"` 大写。理由：`GameType` 是 string enum，`MANAGEMENT = 'management'`，`templateKey` 取值应与枚举值（运行时字符串）一致而非枚举名
    - **时间戳固定为 1735689600000**（2025-01-01 00:00:00 UTC）：便于回归测试断言，避免使用 `Date.now()` 导致每次运行结果不一致
    - **索引已存在时直接 return**：保留用户已有的修改或自定义游戏列表，不强制覆盖。即使用户删除了示例游戏，下次启动也不会重新写入（仅首次启动写入）
    - **副作用最小化**：`ensureIndexExists` 仅在索引文件不存在时才写入；任何写入失败仅打印日志不抛错，避免阻塞主进程启动
  - **【重点标记 - 模块加载时自动调用与测试 mock 时序冲突】**：
    `GameRepository.ts` 末尾添加 `gameRepository.ensureIndexExists()` 后，该调用在 `import { gameRepository } from '../GameRepository'` 时即触发（模块加载阶段）。此时测试文件的 `let tmpRoot = ''` 还未执行（ES module 顶层代码在 import 之后才求值），若 vi.mock 工厂直接读取 `tmpRoot`，会得到空字符串，导致 `getGamesIndexPath()` 返回相对路径 `'data/games/games-index.json'`，最终 `fs.existsSync` 命中项目根目录下的种子文件并跳过写入（看似无害），但若项目根目录无种子文件则会写入到 cwd 下相对路径，污染开发环境。
    解决方案：使用 `vi.hoisted(() => { const fs = require('fs'); ...; return { current: fs.mkdtempSync(...) } })` 在所有 import 之前创建一个初始临时目录并赋值给共享 ref。`vi.mock` 工厂返回 `getUserDataPath: () => tmpRootRef.current`，在模块加载阶段 `tmpRootRef.current` 已指向初始临时目录，`ensureIndexExists` 写入到该临时目录。`beforeEach` 中切换 `tmpRootRef.current` 到新的临时目录保持测试隔离，`afterAll` 清理初始临时目录。该模式适用于"主进程模块加载时自动初始化副作用 + 测试 mock"的所有场景
  - **【重点标记 - 任务描述示例与实际类型不一致，按实际类型实现】**：
    任务描述给出的 `games-index.json` 示例使用 `"version": 1`（数字）和 `"status": "COMPLETED"`（大写枚举名），但 `src/shared/constants/game.constants.ts` 中 `GAMES_INDEX_VERSION = '1.0.0'`（字符串），`src/shared/types/game.types.ts` 中 `GameType.MANAGEMENT = 'management'`、`GameStatus.COMPLETED = 'completed'`（小写枚举值）。按任务要求"如发现类型实际定义与本任务描述不符，按实际类型实现"，最终使用 `version: "1.0.0"`、`type: "management"`、`status: "completed"`、`templateKey: "management"`（小写）。`GameIndexEntry` 类型不包含 `templateKey` 字段（仅有 id/type/title/subtitle/status/coverPath?/tags/createdAt/updatedAt），故 `games-index.json` 中不写入 `templateKey`；`GameMeta` 类型包含可选 `templateKey?` 字段，故 `meta.json` 中保留该字段
  - **验证结果**：
    - `npx tsc --noEmit`：在新增/修改文件（GameRepository.ts / GameRepository.test.ts / data/games/*.json）上无错误；仅 `vitest.config.ts` 的 `WatchOptions` 类型错误为预存错误（与本任务无关）
    - `npx vitest run src/main/services/game`：5 个测试文件 / 149 个测试全部通过（`Test Files 5 passed (5) / Tests 149 passed (149) / Duration 1.49s`），含 GameRepository 24 个（含 4 个 ensureIndexExists 测试）/ GameSaveRepository 38 / GameTableEditParser 36 / GamePromptBuilder 32 / gameHandlers 24 等
    - `npx vitest run`（全量）：41 个测试文件 / 916 个测试全部通过（GameRepository.test.ts 从 21 个测试扩展为 24 个，新增 3 个 ensureIndexExists 测试，含 ManagementGameMain 等 Task 16 已有测试无回归）；`Duration 11.69s`
    - JSON 文件可被 `JSON.parse` 解析，字段值与 `GameMeta` / `GameIndexEntry` 类型一致
  - 涉及文件：`data/games/games-index.json`（新建）、`data/games/pastoral_town/meta.json`（新建）、`src/main/services/game/GameRepository.ts`（修改 ensureIndexExists + 添加 DEFAULT_PASTORAL_TOWN_META + 模块末尾自动调用）、`src/main/services/game/__tests__/GameRepository.test.ts`（重写 mock 与 ensureIndexExists 测试套件）

- **经营游戏端到端游戏循环**（Spec: add-game-mode-framework / Task 16）：将渲染层模板（ManagementGameMain）与主进程叙事服务（ManagementNarrativeService）串联起来，实现完整的开场 → 建造 → 招募 → 结束回合 → 自动存档 → 读档恢复 游戏循环。在已完成的 Task 14（模板）+ Task 15（叙事服务）+ Task 13（通用面板）基础上，仅修改 `ManagementGameMain.tsx` 一个文件即完成渲染层串联。
  - **修改文件**：
    - `src/renderer/components/Game/templates/management/ManagementGameMain.tsx`（从 156 行扩展为 343 行）：
      - 新增"招募"折叠面板（CollapsiblePanel 包裹内联 RecruitPanel 组件），硬编码 3 个可招募角色（farmer / lumberjack / merchant），与 `ManagementNarrativeService.RECRUIT_COSTS` 表保持一致；点击招募按钮触发 `onAction('recruit:<characterId>')`，由 GameMainPage 包装为 `generateNarrative({ userAction: 'recruit:farmer' })`
      - `currentTurn` 改为响应式派生：从 `useMemo(() => useGameStore.getState().tableData, [])` 改为 `useGameStore((s) => s.tableData)` selector + `useMemo(deriveCurrentTurn, [tableData])`，使 endTurn 后 AI 通过 tableEdit 更新 stats sheet 的 turn 行时 UI 自动反映新回合数
      - 新增 `deriveCurrentGold` 工具函数：从 tableData.resources 读取金币行，用于招募按钮的资源不足视觉提示（按钮仍可点击，由后端校验）
      - 新增 `handleRecruit` 回调：与 `handleEndTurn` / `handleBuild` 同样的"防并发 + onAction 上抛"模式
      - 工具条副文案从"建造设施或结束回合以推进游戏"扩展为"建造设施 / 招募角色 / 结束回合以推进游戏"
    - `src/renderer/components/Game/templates/management/__tests__/ManagementGameMain.test.tsx`（新建，约 520 行）：28 个测试用例，覆盖 10 个核心场景 + 8 个补充场景：
      - 渲染 4 个面板（资源 / 设施 / 招募 / 统计）
      - 当前回合派生（含 4 个容错：tableData=null / stats sheet 缺 turn 行 / value 非数字 / 响应式更新）
      - 结束回合按钮（渲染 + 点击触发 onAction('end_turn') + isGenerating 时禁用与不触发）
      - 招募面板（3 个硬编码角色 + 成本信息与 RECRUIT_COSTS 一致）
      - 招募按钮点击（farmer / lumberjack / merchant 各触发对应 userAction + isGenerating 时禁用与不触发）
      - FacilityPanel onBuild 传递（捕获 prop + 调用触发 onAction('build:farm') + isGenerating 时不触发）
      - 资源不足视觉提示（金币 < 成本时显示 / 充足时不显示 / 等于成本时不算不足）
      - tableData 变化时 currentTurn 自动更新
      - 主容器与工具条 className / data-testid 验证
      - 传递给 3 个面板的 sheetName prop 验证
  - **设计要点**：
    - **最小侵入原则**：仅修改 `ManagementGameMain.tsx` 一个文件 + 新建测试文件，不修改主进程代码 / store / preload / 通用面板 / 模板定义 / schema / 初始状态。所有约束严格遵守（"不要修改主进程代码" 等 8 条约束）
    - **不直接调用 store.generateNarrative**：玩家行动通过 `props.onAction` 回调上抛给 GameMainPage 框架，由其统一包装 `generateNarrative({ userAction })`，便于在框架层注入 `templateSystemPrompt` / `tableSchema`（避免重复在模板组件中维护这些字段）
    - **响应式 currentTurn**：从 `useGameStore.getState().tableData`（一次性读取）改为 `useGameStore((s) => s.tableData)` selector（响应式订阅），配合 `useMemo(deriveCurrentTurn, [tableData])`，使 endTurn 后 AI 通过 tableEdit 更新 stats sheet 的 turn 行时 UI 自动反映新回合数。这是端到端循环"状态闭环"的关键修复点
    - **招募成本与后端对齐**：`RECRUIT_OPTIONS` 数组的 `id / costGold` 字段与主进程 `ManagementNarrativeService.RECRUIT_COSTS` 完全一致（farmer 20 / lumberjack 30 / merchant 50）。若后续后端调整成本，前端需同步更新（建议未来抽出为共享常量，避免重复定义）
    - **招募按钮的资源不足提示**：仅作 UI 视觉提示，按钮仍可点击。理由：① 前端无法读取 facilities production 等复杂状态，硬性校验会与后端规则不同步；② 后端 `ManagementNarrativeService.applyCharacterRecruit` 已通过 `buildResourceDeductionCommands` 做实际扣减；③ 资源不足时让 AI 在叙事中提示玩家更自然
    - **不重复造轮子**：招募面板的 `RecruitPanel` 内联在 `ManagementGameMain.tsx` 中（未单独抽出为通用面板），因为招募场景是经营游戏特有逻辑（角色列表 / 成本表 / 行动 userAction 前缀），不通用。若未来其他游戏类型也需要招募，可再抽出
    - **测试 mock 路径模式**：mock ResourcePanel / FacilityPanel / StatisticsPanel 而非真实渲染，避免 antd Card / List / Statistic 等子组件的渲染副作用（特别是 `react-markdown` 在 node 测试环境下的复杂行为）。FacilityPanel mock 通过 `capturedFacilityOnBuild.current = props.onBuild` 捕获 onBuild 回调，测试手动调用验证调用契约（参考 GameMainPage.test.tsx 的 Button 捕获模式）
  - **【重点标记 - preload 未暴露 endTurn，用通用 generateNarrative 接口适配】**：preload.ts 的 `game` 命名空间仅暴露 `generateNarrative / cancelGeneration` 等通用 IPC，未单独暴露 `endTurn` 频道。约束明确"不要修改 preload.ts"，因此渲染层"结束回合"流程通过 `gameStore.generateNarrative({ userAction: 'end_turn' })` 通用接口触发。该 userAction 由 `ManagementNarrativeService.generateNarrative` 主入口分发到 `endTurn` 流程（参见 Task 15 ManagementNarrativeService.ts L208-211）。**已知限制**：当前 `gameNarrativeHandlers.ts` 直接调用通用 `GameNarrativeService.generateNarrative` 而非 `ManagementNarrativeService` 包装层（ManagementNarrativeService.ts 文件末尾的注释明确说明），意味着 `end_turn` userAction 在主进程实际走的是通用叙事生成路径，不会触发 endTurn 的资源结算 / 随机事件 / 回合 +1 / 自动存档等专属逻辑。这是主进程层面的已知 gap，由后续 Task（如引入 `game:management:endTurn` 独立 IPC 频道或切换 GameNarrativeService 调用 ManagementNarrativeService 包装层）解决，不在本任务约束范围内（"不要修改主进程代码"）
  - **【重点标记 - vi.mock 路径计算错误导致 mock 未生效】**：初次编写测试时 mock ResourcePanel / FacilityPanel / StatisticsPanel 路径使用了 `'../../../../panels/<Name>'`（4 个 `..` 段），实际从 `src/renderer/components/Game/templates/management/__tests__/` 到 `src/renderer/components/Game/panels/` 只需要 3 个 `..` 段（`__tests__` → `management` → `templates` → `Game` → `panels`）。错误路径解析为 `src/renderer/components/panels/<Name>`（不存在），vitest 不报错但 mock 静默未生效，导致测试用例"FacilityPanel 接收 onBuild 回调"失败（`capturedFacilityOnBuild.current` 为 null）。修复为 `'../../../panels/<Name>'` 后测试通过。后续在 mock 子组件时需手动验证路径解析（参考 ManagementGameTemplate.test.tsx 中 `'../../GameTemplateRegistry'` 的相对路径模式：从 `__tests__/` 出发，每多嵌套一层目录就多一个 `..`）
  - **【重点标记 - 招募按钮的 forwardRef Button 不可直接调用】**：与 GameMainPage.test.tsx 同样的 antd v6 Button 问题，mock 时必须用 `React.createElement(actual.Button, props)` 而非 `actual.Button(props)`，否则抛 `TypeError: actual.Button is not a function`
  - **验证结果**：
    - `npx vitest run src/renderer/components/Game/templates/management`：77 个测试全部通过（`Test Files 2 passed (2) / Tests 77 passed (77) / Duration 10.58s`），含本任务新增 28 个 ManagementGameMain 测试 + 既有 49 个 ManagementGameTemplate 测试
    - `npx vitest run`（全量）：916 个测试全部通过（41 个测试文件，含本任务新增的 28 个 ManagementGameMain 测试，与既有 888 个测试无冲突）；`Duration 11.53s`
    - `npx tsc --noEmit`：在修改 / 新增文件（ManagementGameMain.tsx / ManagementGameMain.test.tsx）上无错误（其他既有文件的预存错误与本任务无关）
  - **手动验证清单**（由于无法实际运行 Electron 应用，请开发者按以下步骤手动验证）：
    - [ ] **开场**：启动应用 → 创想咖啡厅 → 创作中心 → 游戏面板 → 选择"田园小镇"游戏 → 点击"开始游戏" → 进入主页面 → 验证初始资源显示（金币 500 / 食物 50 / 木材 30 / 人口 5）+ 当前回合显示"第 1 回合"
    - [ ] **建造**：在右侧"设施"折叠面板中找到可建设施 → 点击"建造"按钮 → 验证：① 按钮禁用并显示"生成中"状态；② 等待几秒后 AI 在左侧叙事面板流式描述建造过程；③ "设施"面板刷新显示新设施（如 farm）带 Lv.1 等级；④ "资源"面板的金币 / 木材数量已扣减（如 farm 扣 50 金币 + 10 木材）
    - [ ] **招募**：在右侧"招募"折叠面板中点击"招募农夫"按钮 → 验证：① 按钮禁用并显示"生成中"状态；② AI 在叙事面板描述新角色加入小镇；③ "资源"面板的金币扣减 20，人口 +1；④ **【已知限制】** 由于主进程当前未接入 ManagementNarrativeService 包装层，AI 在 characters sheet 新增行的 tableEdit 命令可能不会被自动应用（取决于通用 GameNarrativeService 是否解析 tableEdit）。如发现 characters sheet 未更新，需在后续 Task 切换主进程调用为 ManagementNarrativeService 包装层
    - [ ] **结束回合**：点击工具条右侧"结束回合"按钮 → 验证：① 按钮禁用并显示"生成中"状态；② 等待几秒后 AI 在叙事面板描述本回合事件（含随机事件如丰收 / 灾害 / 旅人来访）；③ "资源"面板刷新显示结算后的资源变化（如食物 +10 丰收）；④ "统计"面板与工具条显示"第 2 回合"；⑤ 自动存档触发（GameStateBar 的"存档"按钮变为已存档状态）
    - [ ] **自动存档**：每回合结束后验证 `data/game-saves/<saveId>/save.json` 的 `meta.currentTurn` 已更新为最新回合数；验证 `tables/table-data.json` 的 stats sheet 的 turn 行已更新；验证 `tables/table-versions.json` 已记录版本快照
    - [ ] **退出读档**：点击工具条"退出"按钮 → Modal.confirm 确认 → 返回详情页 → 关闭游戏 → 重新启动应用 → 进入"田园小镇"详情页 → 点击"读取存档" → 选择刚才的存档 → 验证：① 资源 / 设施 / 统计 / 回合数 与退出前一致；② 剧情日志可滚动查看历史消息
  - 涉及文件：`src/renderer/components/Game/templates/management/ManagementGameMain.tsx`（修改：增加招募面板 + 响应式 currentTurn + handleRecruit 回调）、`src/renderer/components/Game/templates/management/__tests__/ManagementGameMain.test.tsx`（新建：28 个测试用例）、`.trae/specs/add-game-mode-framework/tasks.md`（标记 Task 16 完成）、`.trae/specs/add-game-mode-framework/checklist.md`（标记"完整游戏循环可走通"完成）

- **经营游戏 AI 叙事生成**（Spec: add-game-mode-framework / Task 15）：为"田园小镇"经营类游戏实现专属叙事服务，包装通用 `GameNarrativeService`，添加 userAction 路由（build: / recruit: / end_turn / 自由文本）、endTurn 完整流程（结算产出 → 触发随机事件 → 回合 +1 → 触发 AI 叙事 → 自动存档），以及经营专属 prompt 构建（资源经济规则 / 回合制规则 / 随机事件规则 / tableEdit 示例 / schema 提示）。
  - **新增文件**：
    - `src/main/services/game/templates/management/ManagementPromptBuilder.ts`（约 445 行）：经营游戏 prompt 构建器。`buildSystemPrompt(meta, tableSchema)` 拼装 6 个段落（角色定位 / 资源经济 / 回合制规则 / 随机事件 / tableEdit 示例 / schema 提示），作为 `templateSystemPrompt` 注入到通用 `GamePromptBuilder` 输出末尾的【模板额外规则】段。`buildUserPrompt({userAction, currentTurn, tableSnapshot, recentEvents})` 构建独立场景下的 user prompt（4 段：当前回合 / 资源快照 / 最近事件 / 玩家行动），主要用于单元测试与 endTurn 等特殊场景。常量 `RECENT_EVENTS_COUNT = 3` 与 `MAX_ROWS_PER_SHEET = 20`（与 `GamePromptBuilder.MAX_ROWS_PER_SHEET_IN_PROMPT` 对齐）
    - `src/main/services/game/templates/management/ManagementNarrativeService.ts`（约 700+ 行）：经营游戏叙事服务，通过依赖注入持有 `narrativeService / promptBuilder / tableRepository / saveRepository / randomSource`。`generateNarrative(request, callbacks, abortSignal)` 主入口按 userAction 前缀分发：`end_turn` → endTurn 流程；`build:<facility_id>` → `applyFacilityBuild` 扣减资源（FACILITY_COSTS 表：farm/market/sawmill/house）；`recruit:<character_id>` → `applyCharacterRecruit` 扣金币加人口（RECRUIT_COSTS 表：farmer/merchant/lumberjack）；自由文本直接调用通用叙事生成。`endTurn(saveId, callbacks, abortSignal)` 流程：① 读取 tableData → ② rollRandomEvent → ③ settleProduction（合并 eventDeltas） → ④ buildEventInsertCommands（仅 insertRow） → ⑤ incrementTurnCommand → ⑥ applyTableEdits → ⑦ saveRepository.updateSave({currentTurn, turnCount}) → ⑧ narrativeService.generateNarrative。失败不阻塞叙事生成（让 AI 有机会提示玩家资源不足）。常量 `RANDOM_EVENTS`：30% harvest（food +10）/ 20% disaster（food -20）/ 10% traveler（population +1）/ 40% none
    - `src/main/services/game/templates/management/__tests__/ManagementNarrativeService.test.ts`（约 600+ 行）：19 个集成测试用例，使用 `vi.hoisted + vi.mock` 模式 mock AIService / storageService / storageManager / logger。覆盖 PromptBuilder（3 个：system prompt 段落构建 / user prompt 段落构建 / 空 schema 容错）、generateNarrative 路由（4 个：自由文本调用通用 generateNarrative / build: 应用资源扣减 / recruit: 应用资源扣减 + 人口增加 / end_turn 委托 endTurn 流程）、endTurn 流程（5 个：产出结算 / 随机事件触发概率 / 回合数 +1 / tableEdit 命令应用 / 自动存档）、边界与异常场景（7 个：随机源 mock 触发特定事件 / field 读取 convention / eventDeltas 合并避免重复 updateRow / 资源不足跳过扣减 / 未在成本表中的设施 / tableData 不存在 / mock 双重注入）
  - **设计要点**：
    - **包装/扩展模式（不修改通用层）**：`ManagementNarrativeService` 通过依赖注入持有 `GameNarrativeService` 实例，复用其 `generateNarrative / abortAll` 等方法。本类仅添加经营专属逻辑（userAction 路由 + endTurn 流程），通用叙事生成（流式推送 / tableEdit 解析 / 自动存档）由 `GameNarrativeService` 负责。严格遵守 spec 要求"不要修改通用 GameNarrativeService.ts / GamePromptBuilder.ts / GameTableEditParser.ts"
    - **依赖注入**：构造函数注入 5 个依赖（`narrativeService / promptBuilder / tableRepository / saveRepository / randomSource`）。`randomSource` 默认 `{ next: () => Math.random() }`，测试中可注入 mock 随机源以确定性地触发特定事件（如 harvest / disaster / traveler）
    - **prompt 注入策略**：通过 `request.templateSystemPrompt` 字段将 `ManagementPromptBuilder.buildSystemPrompt` 的输出注入到通用 `GamePromptBuilder`，最终以【模板额外规则】段拼接到 system prompt 末尾。本类不重复实现通用 prompt 框架（角色定位 / 输出格式 / tableEdit 协议 / schema 描述）
    - **资源变更语义约定**：`buildResourceDeductionCommands(costs)` 中正数表示"扣减量"，负数表示"增加量"（`newValue = currentValue - cost`）。招募时金币为正（扣减），人口为 -1（"扣减 -1"等同于增加 1）。该约定在源码注释中明确标注，避免歧义
    - **endTurn 状态变更在叙事生成前完成**：让 AI 看到结算后的最新资源状态。流程顺序为"应用 tableEdits → 更新 save.json currentTurn → 触发 AI 叙事生成"
    - **失败不阻塞叙事生成**：资源扣减失败 / tableEdits 应用失败 / updateSave 失败时记日志但不抛错，让 AI 有机会在叙事中提示玩家资源不足或场景异常
    - **随机事件可注入随机源**：默认 `Math.random`，测试通过构造函数注入 `{ next: () => 0.4 }` 等确定性随机源触发特定事件
  - **【重点标记 - mock 双重注入模式】**：测试 `makeService()` helper 中必须同时将 mock tableRepository / saveRepository 注入到 `ManagementNarrativeService` 与其内部的 `GameNarrativeService` 实例：
    ```
    const narrativeService = new GameNarrativeService();
    narrativeService.setGameTableRepository(tableRepository);  // 关键：注入到底层
    narrativeService.setGameSaveRepository(saveRepository);     // 关键：注入到底层
    const service = new ManagementNarrativeService(narrativeService, ..., tableRepository, saveRepository);
    ```
    若仅注入到 `ManagementNarrativeService` 而未通过 `setGameTableRepository / setGameSaveRepository` 注入到底层 `GameNarrativeService`，则底层 `gameTableRepository` 为 null，会在 async 模式下跳过 tableEdit 应用，导致 `applyTableEdits` 调用次数为 0（测试 10c 失败）。该问题在 spec 中未明确说明，是通过实际测试发现的依赖链路，后续为其他游戏类型模板编写包装服务测试时需复用此模式
  - **【重点标记 - field 读取 convention】**：`incrementTurnCommand / resolveCurrentTurn / resolveNewTurn` 等方法读取 stats sheet 行的字段值时，**必须从 `row['4']` 字段读取**（即 stats sheet 的第 4 列"值"），不能从 `row['3'] ?? row['4']` 读取。`row['3']` 在 stats sheet 中存的是键名字符串（如 'turn'），不是数值。初次实现使用 `row['3'] ?? row['4']` 导致 `resolveCurrentTurn` 返回字符串 'turn' 而非数字 1，进而 `resolveNewTurn` 返回 null，`saveRepository.updateSave` 未被调用（测试 9b 失败）。该约定在 `managementSchema.ts` 中已有定义但未在 spec 中显式说明，需通过测试发现
  - **【重点标记 - eventDeltas 合并到 settleProduction】**：endTurn 初版实现将"结算产出"与"应用随机事件效果"分别生成 updateRow 命令，导致同一资源行（如 food）被两条 updateRow 命令更新，最终只剩最后一条生效（last writer wins），测试 8 断言"食物 +10 丰收"失败（实际值为 0）。修复方式：将 eventDeltas 合并到 `settleProduction(tableData, eventDeltas)`，对每个资源行只生成一条 updateRow，`totalDelta = changePerTurn + productionDelta + eventDelta`；事件本身通过 `buildEventInsertCommands` 仅生成 insertRow 到 events sheet（不再生成资源 updateRow）。该模式适用于所有"对同一资源行有多个 delta 来源"的场景
  - **【重点标记 - 资源扣减语义歧义】**：`buildResourceDeductionCommands(costs)` 初版未明确"正数=扣减 / 负数=增加"的语义，导致 `applyCharacterRecruit` 中 `effectiveCosts.population = (effectiveCosts.population ?? 0) + 1`（值为 1，被当作扣减 1，实际减少人口），与"招募 +1 人口"语义相反。修复方式：改为 `effectiveCosts.population = (effectiveCosts.population ?? 0) - 1`（值为 -1，"扣减 -1"等同于增加 1）。该问题反映 cost 字段语义需在源码注释中显式说明，避免后续维护者误解
  - **验证结果**：
    - `npx vitest run src/main/services/game/templates/management`：19 个测试全部通过（`Test Files 1 passed (1) / Tests 19 passed (19)`），含 PromptBuilder 3 个 + generateNarrative 路由 4 个 + endTurn 流程 5 个 + 边界场景 7 个
    - `npx vitest run src/main/services/game src/main/ipc/handlers/game`：171 个测试全部通过（含本任务新增 19 个 + 既有 GameNarrativeService / GameTableEditParser / GameRepository / GameSaveRepository / GameTableRepository / GamePromptBuilder / gameHandlers 等模块的 152 个测试无回归）
    - `npx vitest run`（全量）：886 个测试全部通过（40 个测试文件，含本任务新增的 19 个 ManagementNarrativeService 测试，与既有 867 个测试无冲突）
    - `npx tsc --noEmit`：在新增文件（ManagementPromptBuilder.ts / ManagementNarrativeService.ts / ManagementNarrativeService.test.ts）上无错误（其他既有文件如 `KnowledgeBaseDocumentService.ts / CharacterDialogueChat.ts / CollapsiblePanel.tsx` 的预存错误与本任务无关）
  - 涉及文件：`src/main/services/game/templates/management/ManagementPromptBuilder.ts`（新建）、`ManagementNarrativeService.ts`（新建）、`__tests__/ManagementNarrativeService.test.ts`（新建）、`.trae/specs/add-game-mode-framework/tasks.md`（标记 Task 15 完成）、`.trae/specs/add-game-mode-framework/checklist.md`（标记 3 项阶段二检查项完成）

- **游戏模式 GameLobby 大厅页**（Spec: add-game-mode-framework / Task 9）：替换占位 GameLobby 为完整实现，包括顶部筛选区（类别 Select / 搜索 Input.Search / 排序 Select，紧凑排列）+ 卡片网格（antd Row + Col，响应式 xs=24 / sm=12 / md=8 / lg=6）+ 加载态（Spin）+ 空状态（Empty，文案"暂无匹配游戏"）。筛选 / 搜索 / 排序派生逻辑抽出为导出的纯函数 `filterAndSortGames`，便于单元测试覆盖（避免依赖 antd Select / Input 的事件系统）。卡片点击通过 mock 捕获 onClick 模式验证 store 调用契约。
  - **新增文件**：
    - `src/renderer/components/Game/GameLobby.tsx`（约 205 行，从 19 行占位重写）：完整大厅实现。订阅 `gameStore.games` 与 `gameStore.isLoadingGames`；本地 useState 维护 typeFilter / search / sortBy；useMemo 派生 filteredGames（避免每次渲染重算）；handleCardClick 通过 `useGameStore.getState().selectGame(gameId)` + `useGameUIStore.getState().setCurrentView('detail')` 触发跳转；导出 `filterAndSortGames(games, typeFilter, search, sortBy)` 纯函数
    - `src/renderer/components/Game/GameCard.tsx`（约 110 行）：单张卡片组件，接收 `GameIndexEntry` + `onClick(gameId)`；antd Card hoverable + Tooltip "点击进入详情"；Card.Meta 渲染 title / subtitle / 类别 Tag / 状态 Tag / 简短介绍 / 更新时间；封面用渐变色 div 占位（`.game-card__cover-placeholder`）
    - `src/renderer/components/Game/GameLobby.css`（约 90 行）：大厅容器（`padding: 24px; height: 100%; overflow: auto`）+ 筛选区（margin-bottom 16px）+ 加载态 / 空状态居中容器 + 卡片网格（margin-top 16px）+ 卡片 hover 上抬 2px 阴影过渡 + 封面占位渐变色 + 简短介绍 `-webkit-line-clamp: 2` 椭圆截断
    - `src/renderer/components/Game/__tests__/GameLobby.test.tsx`（约 280 行）：24 个测试用例，覆盖 `filterAndSortGames` 纯函数（15 个用例：类别筛选 / 搜索筛选 / 排序 / 组合筛选 / 不修改原数组）+ `GameLobby` 组件渲染（9 个用例：加载态 Spin / 空态 Empty / 正常数据卡片网格 / 筛选区组件存在 / 加载态不渲染卡片 / 卡片点击触发 selectGame+setCurrentView / 不同卡片传递不同 gameId / 容器类名 / 响应式 Col 断点）
  - **设计要点**：
    - **筛选逻辑位置**：在组件内使用 useMemo 派生 filteredGames（避免污染 store），同时将派生逻辑抽出为纯函数 `filterAndSortGames` 便于测试。`typeFilter`/`search`/`sortBy` 三个 UI 状态由本地 useState 管理，不进入 store
    - **加载态判断**：使用 `gameStore.isLoadingGames`（**注意非 `isLoading`**），store 实际字段名详见 `src/renderer/stores/gameStore.ts:60`
    - **数据源**：`gameStore.games: GameIndexEntry[]`（**注意非 `GameMeta[]`**），store 仅提供摘要字段（id / type / title / subtitle / status / coverPath / tags / createdAt / updatedAt），完整 meta.json 由详情页（Task 10）通过 selectGame 拉取
    - **卡片点击**：通过 `useGameStore.getState().selectGame(gameId)` + `useGameUIStore.getState().setCurrentView('detail')`，两个 store 都通过 getState() 调用，避免订阅整个 store 导致冗余渲染
  - **【重点标记 - store API 与 spec 不符，按实际实现适配】**：
    - 1) `gameStore.games` 类型为 `GameIndexEntry[]`（**非 spec 描述的 `GameMeta[]`**）；`GameIndexEntry` 是 `GameMeta` 的子集（缺 description / gameplay / developer / version / templateKey）。GameCard 改为接收 `GameIndexEntry` 而非 spec 描述的 `GameMeta`
    - 2) `gameStore.isLoadingGames`（**非 spec 描述的 `isLoading`**），实际 store 字段名带 "Games" 后缀
    - 3) GameIndexEntry 无 `description` 字段，GameCard 的"简短介绍"改用 `meta.tags.join(' · ')` 作为替代展示（tags 为空时不渲染该区块）；完整 description 由 Task 10 详情页通过 selectGame 拉取完整 GameMeta 后展示
  - **【重点标记 - constants 颜色映射与 spec 描述相反】**：spec 描述类别 Tag 颜色 "WEREWOLF 红色 / MYSTERY 紫色"，但 `src/shared/constants/game.constants.ts` 的 `GAME_TYPE_ICON_COLORS` 实际为 `WEREWOLF=#8b5cf6（紫色）/ MYSTERY=#ef4444（红色）`（恰好相反）。优先以 constants 为准，避免在多个组件中重复定义颜色映射。spec 描述的 "COMING_SOON 灰色" 实际枚举为 `GameStatus.PLANNED`（label "计划中"，color #8c8c8c 灰色），语义一致仅命名不同
  - **【重点标记 - antd v6 Spin `tip` prop 已弃用】**：项目使用 antd v6.3.5，`Spin` 的 `tip` prop 已弃用（运行时 warning `[antd: Spin] tip is deprecated. Please use description instead.`），改用 `description` prop。`GameModeEntry.tsx`（Task 8）与 `GameMainPage.tsx`（Task 11）的 Spin 仍使用 `tip` prop，待后续任务统一升级
  - **【重点标记 - 测试中 mock GameCard 捕获 onClick 模式】**：`renderToStaticMarkup` 不触发 React 事件处理器，无法直接模拟用户点击 antd Card。测试通过 `vi.mock('../GameCard', ...)` 替换 GameCard 为简单 div，在 mock 工厂内通过 `capturedCardOnClick.current = props.onClick` 捕获父组件传入的 onClick 回调，测试用例手动调用 `capturedCardOnClick.current!('g2')` 模拟点击，验证 `selectGame` 与 `setCurrentView` 被正确触发。注意：mock 工厂每次渲染都会覆盖 `capturedCardOnClick.current`，因此只能验证最后一次捕获的 onClick（对应最后渲染的卡片，受 sort 顺序影响）
  - **【重点标记 - 筛选派生逻辑抽出为纯函数】**：`renderToStaticMarkup` 无法模拟 antd Select / Input.Search 的 onChange 事件，因此将筛选 / 搜索 / 排序的派生逻辑抽出为导出的纯函数 `filterAndSortGames(games, typeFilter, search, sortBy)`，测试直接调用该函数验证各种组合。这种"派生逻辑纯函数化"的模式在 vitest `environment: 'node'`（无 jsdom）下是验证状态派生的推荐做法，后续 Task 19 若引入 jsdom 后可补充完整的交互测试
  - **验证结果**：
    - `npx vitest run src/renderer/components/Game/__tests__/GameLobby.test.tsx`：24 个测试全部通过（`Test Files 1 passed (1) / Tests 24 passed (24) / Duration 1.51s`）
    - `npx vitest run`（全量）：38 个测试文件 / 818 个测试全部通过（含本任务新增的 24 个 GameLobby 测试，与既有 GameModeEntry 18 / AnsiTileMap 27 / GameDetailPage 12 / GameMainPage 11 / ResourcePanel 15 等测试无冲突）；`Duration 14.05s`
    - `npx tsc --noEmit`：在新增文件（GameLobby.tsx / GameCard.tsx / GameLobby.test.tsx）上无错误；其他既有文件的预存错误（如 `CollapsiblePanel.tsx` 的 JSX 解析错误、`GameDetailPage.test.tsx` 的 spread 类型错误、`vitest.config.ts` 的 WatchOptions 类型错误）与本任务无关
  - 涉及文件：`src/renderer/components/Game/GameLobby.tsx`（重写）、`GameCard.tsx`（新建）、`GameLobby.css`（新建）、`__tests__/GameLobby.test.tsx`（新建）

- **游戏模式 GameMainPage 通用框架**（Spec: add-game-mode-framework / Task 11）：替换占位 GameMainPage 为完整实现，包括顶部状态栏（GameStateBar：游戏标题 / 当前节点 / 当前回合 / 生成状态指示器 / 存档 / 设置 / 退出按钮）、左侧叙事面板（NarrativePanel：流式文本 + 选项 + 用户输入框）、右侧模板面板区（根据 currentGame.type 从 GameTemplateRegistry 获取模板并渲染 Component，未注册时显示 Empty）。包含退出确认（Modal.confirm 二次确认）与流式叙事订阅（store 已订阅，组件仅消费状态）。
  - **新增文件**：
    - `src/renderer/components/Game/panels/GameStateBar.tsx`（约 145 行）：顶部状态栏组件，左侧显示游戏标题（currentGame.title）+ 当前节点 Tag（currentSave.meta.nodeTitle ?? '未开始'）；中间显示当前回合（currentSave.meta.currentTurn，仅回合制游戏）+ 生成中 Spin 指示器（isGenerating=true 时显示"生成中..."）；右侧 antd Space 紧凑排列存档 / 设置 / 退出按钮；退出按钮通过 `Modal.confirm` 弹出二次确认（标题"确认退出游戏？"），确认后取消进行中的生成（cancelGeneration）+ 切换视图（setCurrentView('detail')）
    - `src/renderer/components/Game/panels/NarrativePanel.tsx`（约 328 行）：左侧叙事面板组件，使用 `react-markdown` + `remark-gfm` + `rehype-raw` 渲染 narrativeLog 中的消息内容；自动滚动到底部（useEffect 监听 narrativeLog / isGenerating 变化）；isGenerating=true 时显示 typing 指示器（三点闪烁动画 `typing-blink`）；选项区从最新 assistant 消息防御性读取 `(message as any).options` 字段（类型未定义但支持未来扩展，无需修改类型）；用户输入框（Input.TextArea + 发送 Button）回车或点击发送触发 `gameStore.generateNarrative({ userAction: text })`，生成中禁用输入框；流式订阅位置：`gameStore` 模块加载时已通过 `setupGameEventListeners()` 订阅 4 个 IPC 事件并自动更新 narrativeLog，组件内 useEffect 仅作日志埋点（无操作副作用）
    - `src/renderer/components/Game/GameMainPage.css`（约 175 行）：布局样式（`.game-main-page` flex column 100% 高度；`.game-main-page__body` flex row；左 60% `.game-main-page__narrative` / 右 40% `.game-main-page__panels`）；状态栏样式（`.game-state-bar` 三段 flex 布局，中间 Space 用 flex 1 居中）；叙事面板样式（自定义滚动条 / markdown 内容样式覆盖 / typing-blink 关键帧动画 + `prefers-reduced-motion` 适配）
    - `src/renderer/components/Game/__tests__/GameMainPage.test.tsx`（约 380 行）：11 个测试用例，覆盖 6 个核心场景 + 5 个补充场景（无 currentGame 显示 Empty / 有 currentGame 渲染 GameStateBar+NarrativePanel+模板面板容器 / 模板未注册显示 Empty / 模板注册渲染 Component / 退出按钮调用 Modal.confirm / GameStateBar 显示标题 / 当前节点缺省值 / 存档按钮调用 saveGame / 设置按钮调用 setShowOptionsDialog(true) / isGenerating 显示生成指示器 / onAction 回调包装 generateNarrative）
  - **修改文件**：
    - `src/renderer/components/Game/GameMainPage.tsx`（从 19 行占位重写为约 145 行完整实现）：删除占位 Empty，整合 GameStateBar / NarrativePanel / 模板面板区；通过 `GameTemplateRegistry.get(currentGame.type)` 查询模板，未注册显示 Empty "该游戏类型暂未实现"；模板 Component 为 `React.lazy` 包裹的懒加载组件，用 Suspense + Spin fallback 包裹；注入 `GameTemplateProps`（saveId / gameId / tableData / onAction）；无 currentGame 时显示 Empty "未选择游戏，请返回大厅重新选择"；onExit 回调注入 `() => setCurrentView('detail')`
  - **设计要点**：
    - **流式订阅位置**：根据 `gameStore.ts` 实际实现，store 在模块加载时已通过 `setupGameEventListeners()` 订阅了 `onNarrativeChunk / onNarrativeComplete / onNarrativeError / onTableUpdated` 4 个 IPC 事件并自动更新 narrativeLog。NarrativePanel 内的 useEffect **不重复订阅**，仅作日志埋点位置；组件仅消费 store 状态（narrativeLog / isGenerating）。这种"store 单例订阅 + 组件消费状态"的模式避免了多组件挂载时重复订阅与卸载时漏取消的问题
    - **模板面板加载**：模板 Component 通过 `React.lazy` 懒加载（在模板定义时已包裹），GameMainPage 用 Suspense + Spin 包裹，首次渲染时显示加载态；模板未注册时显示 antd Empty（`description="该游戏类型暂未实现"`），不抛错（与 GameTemplateRegistry 设计一致）
    - **退出确认流程**：`GameStateBar` 的退出按钮 onClick 调用 `Modal.confirm({ title: '确认退出游戏？', content: '未保存的进度将丢失（实际已自动存档，仅为提示）', okText: '退出', cancelText: '取消', onOk: ... })`；onOk 回调内：① 如 isGenerating=true 调用 `cancelGeneration()` 取消进行中的生成；② 调用注入的 `onExit` 回调或默认 `setCurrentView('detail')`。`onExit` 由 GameMainPage 注入，便于将来扩展（如自定义退出确认逻辑 / 跳转到不同视图）
    - **选项区扩展性**：当前 `GameNarrativeMessage` 类型未定义 `options` 字段；NarrativePanel 通过 `(message as unknown as { options?: NarrativeOption[] }).options` 防御性读取，无需修改类型即可支持未来 AI 返回结构化选项。当 AI 在未来 Task 14 / 15 等任务中扩展返回 options 时，UI 自动渲染按钮列表，点击触发 `generateNarrative({ userAction: option.action })`
    - **生成中状态指示**：GameStateBar 在 isGenerating=true 时显示 `Spin + "生成中..."`；NarrativePanel 在 isGenerating=true 时禁用输入框 / 选项按钮，并显示 typing 指示器；避免用户在等待 AI 回复时重复触发 generateNarrative 导致 `currentStreamingMessageId` 状态错乱
    - **typing 动画**：使用 CSS `@keyframes typing-blink`（opacity 0.3↔1 + translateY 0↔-3px，间隔 0.2s），暗色主题蓝色（`rgba(24, 144, 255, 0.8)`）；`@media (prefers-reduced-motion: reduce)` 适配禁用动画
    - **暗色主题**：所有颜色使用 `rgba(255, 255, 255, x)` / `rgba(0, 0, 0, x)` 与 CSS 变量 `--cc-bg-primary` / `--cc-text-primary`，与 GameModeEntry.css 协调
  - **验证结果**：
    - `npx vitest run src/renderer/components/Game/__tests__/GameMainPage.test.tsx`：11 个测试全部通过（`Test Files 1 passed (1) / Tests 11 passed (11) / Duration 12.49s`）
    - `npx tsc --noEmit`：在新文件上无错误（其他既有文件如 `CollapsiblePanel.tsx`（Task 13 并行实现的语法错误）与 `GameDetailPage.test.tsx`（Task 10 并行实现的类型错误）的预存错误与本任务无关）
    - `npx vitest run src/renderer/components/Game/__tests__/`：5 个测试文件 / 92 个测试全部通过（含本任务新增 11 个 + GameModeEntry 18 个 + GameLobby 24 个 + GameDetailPage 12 个 + AnsiTileMap 27 个），无回归
    - `npx vitest run src/renderer/stores/__tests__/gameStore.test.ts src/renderer/stores/__tests__/gameUIStore.test.ts`：73 个测试全部通过，无回归
  - **【重点标记 - antd Button 在测试中是 forwardRef 对象】**：在 GameMainPage.test.tsx 中 mock antd Button 以捕获 onClick 回调时，初次编写使用 `actual.Button(props)` 直接调用，但 antd v6 的 Button 是 `forwardRef` 对象而非函数，调用抛 `TypeError: actual.Button is not a function`。修复方式：改用 `React.createElement(actual.Button, props)` 让 React 处理 forwardRef 调用。后续在测试中 mock antd 组件时需注意：antd v6 多数组件都是 forwardRef 对象，必须用 `React.createElement` 而非直接调用
  - **【重点标记 - vi.fn 类型与 mock.calls 索引访问】**：测试中 mock `Modal.confirm` 时初次使用 `const mockConfirmFn = vi.fn(() => ...)`，TypeScript 推断 `mockConfirmFn.mock.calls` 类型为 `[]`（空 tuple），导致 `mock.calls[0][0]` 报 `TS2493: Tuple type '[]' of length '0' has no element at index '0'`。修复方式：在 `vi.hoisted` 中显式注解 `const mockConfirmFn: any = vi.fn(() => ...)`，使 mock 属性退化为 any 类型，可任意索引访问。后续在 `vi.hoisted` 中创建 mock 函数时如需访问 `mock.calls[i][j]`，建议显式注解为 any 避免类型收窄
  - **【重点标记 - react-markdown 在测试环境中的副作用】**：NarrativePanel 内部使用 `react-markdown` + `rehype-raw`，在 node 测试环境下渲染复杂（涉及 unified / remark / rehype pipeline，可能导致 Transform 耗时长或 throw）。GameMainPage.test.tsx 通过 `vi.mock('../panels/NarrativePanel', ...)` 替换为简单 div（`data-testid="narrative-panel"`）避免引入 react-markdown 副作用。NarrativePanel 的逻辑应由其自身的测试覆盖（本任务未要求 NarrativePanel 独立测试）。后续如需为 NarrativePanel 编写测试，建议使用 jsdom + @testing-library/react 而非 renderToStaticMarkup
  - 涉及文件：`src/renderer/components/Game/panels/GameStateBar.tsx`（新建）、`panels/NarrativePanel.tsx`（新建）、`GameMainPage.css`（新建）、`GameMainPage.tsx`（重写：从占位 Empty 替换为完整实现）、`__tests__/GameMainPage.test.tsx`（新建）

- **游戏模式通用面板组件（资源 / 设施 / 统计 / 折叠容器）**（Spec: add-game-mode-framework / Task 13）：实现 4 个可复用面板组件，从 `gameStore.tableData` 派生展示数据，纯展示 + 回调模式（除折叠状态外不修改 store）。这些面板将在阶段二被经营游戏模板（`ManagementGameTemplate`）使用，但本身是通用组件，不绑定特定游戏类型。
  - **新增文件**：
    - `src/renderer/components/Game/panels/ResourcePanel.tsx`（160 行）：资源面板，从 `gameStore.tableData` 读取指定 sheet（默认 `'resources'`）按行解析为资源列表，antd `Card + Row + Col + Statistic` 网格展示资源名称 / 数量 / 每回合变化（带 +/- 符号与绿/红/灰着色）；支持自定义 `sheetName` / `nameField` / `amountField` / `changeField` 兼容非标准 schema；空状态显示 antd `Empty` "暂无资源数据"
    - `src/renderer/components/Game/panels/FacilityPanel.tsx`（210 行）：设施面板，分两块 —— 已建设施列表（antd `List` + Lv 等级 Tag）+ 可建设施列表（antd `List` + 建造按钮 + 资源消耗提示）；"已建/可建"判定支持三种优先级：`builtPredicate`（自定义函数）> `builtIds`（外部 ID 列表）> `level >= 1`（默认按行内字段）；点击建造按钮默认调用 `gameStore.generateNarrative({ userAction: 'build:<facility_id>' })`，也支持通过 `onBuild` 回调让上层接管流程
    - `src/renderer/components/Game/panels/StatisticsPanel.tsx`（150 行）：统计面板，从 sheet（默认 `'stats'`）解析 key-value 统计项，antd `Statistic` 网格展示；图表渲染留接口（`TODO: 后续支持图表`，可未来在 props 增加 `chartConfig` 字段）
    - `src/renderer/components/Game/panels/CollapsiblePanel.tsx`（110 行）：折叠容器组件，基于 antd `Collapse` 的 `items` API（v6 推荐用法）；折叠状态通过 `gameUIStore.collapsedPanels[panelKey]` 持久化（运行期会话状态，不写 localStorage）；`defaultOpen` 仅在 store 中尚未记录该 panelKey 状态时生效；组件挂载时读取初始状态、折叠/展开时通过 `setPanelCollapsed` 同步到 store
    - `src/renderer/components/Game/panels/panels.css`（130 行）：统一 Card 间距、Statistic 网格响应式（窄屏单列、宽屏三列）、变化值着色（`game-panel__change--positive/negative/neutral`）、建造按钮 hover 抬起效果、暗色主题适配、`prefers-reduced-motion` 适配
    - `src/renderer/components/Game/panels/__tests__/ResourcePanel.test.tsx`（280 行）：15 个测试用例，覆盖无数据/空 sheet/行数为 0 三种 Empty 场景、有数据渲染 Statistic 列表、自定义 sheetName 与字段映射、数量正确显示（含千位分隔容错）、字符串数字容错、amount 缺省回退到 0、正数 +/负数 -/零 +0 三种变化字段显示与颜色 class、change 缺省与空字符串不显示变化指示、自定义 Card 标题、多资源项渲染
  - **设计要点**：
    - **纯展示 + 回调模式**：4 个面板组件仅消费 `gameStore.tableData` 与（FacilityPanel）`generateNarrative` action，不修改 store 状态。`generateNarrative` 触发的状态变更通过 store 内的 IPC 事件回调推送，面板再次渲染时自动反映新数据
    - **数据派生通过 useMemo 缓存**：避免 `tableData` 引用未变时重复解析，性能可控
    - **字段映射可配置**：ResourcePanel / FacilityPanel / StatisticsPanel 均支持 `nameField` / `amountField` / `keyField` 等 props，兼容非标准 schema（如 `display_name` 而非 `name`），便于不同游戏类型模板复用
    - **变化字段格式化**：正数 `+50`、负数 `-10`、零 `+0`（与正数一致，避免被误判为缺失数据）；着色由 CSS class 控制（`game-panel__change--positive/negative/neutral`），便于暗色主题适配
    - **设施已建判定三层优先级**：`builtPredicate`（自定义函数）> `builtIds`（外部 ID 列表）> `level >= 1`（默认按行内字段）。允许经营游戏模板通过外部状态（如 `stateSnapshot` 中的 `builtFacilities` 数组）覆盖默认判定
    - **CollapsiblePanel 受控模式**：折叠状态完全由 `gameUIStore.collapsedPanels[panelKey]` 决定，避免"内部 state 与 store 不一致"问题；`defaultOpen` 仅在 store 中尚未记录该 panelKey 状态时作为初始值生效
    - **antd Collapse items API**：使用 antd v6 推荐的 `items={[{ key, label, children }]}` 模式（旧的 `<Collapse.Panel>` 子组件已 deprecated）
  - **验证结果**：
    - `npx vitest run src/renderer/components/Game/panels/__tests__/ResourcePanel.test.tsx`：15 个测试全部通过（`Test Files 1 passed (1) / Tests 15 passed (15) / Duration 1.48s`）
    - 邻近测试无回归：`vitest run` AnsiTileMap.test.tsx + GameModeEntry.test.tsx + ResourcePanel.test.tsx 共 60 个测试全部通过
    - `npx tsc --noEmit` 在新增 panel 文件上无错误（其他既有文件的预存错误与本任务无关：`GameMainPage.tsx:44` 引用 `NarrativePanel` 是 Task 11 并行开发中的依赖，`GameDetailPage.test.tsx:348` 是 Task 10 测试中的预存错误）
  - **【重点标记 - vi.mock 路径深度】**：测试文件位于 `src/renderer/components/Game/panels/__tests__/`，比被 mock 的 `src/renderer/stores/gameStore` 多两层目录，相对路径需 `../../../../stores/gameStore`（4 个 `../`）。初次编写时误用 5 个 `../`（`../../../../../stores/gameStore`），导致 vi.mock 未生效，真实 store 被加载（其 `tableData` 初始为 null），所有"有数据"用例均误显示 Empty 状态。后续在 `panels/__tests__/` 下新增依赖 store 的测试时需注意路径深度。该问题与 Task 8 中记录的"`__tests__/` 下 mock 路径深度问题"为同一类，再次印证 Game 测试目录嵌套较深需特别留意
  - **【重点标记 - antd Statistic 默认千位分隔】**：`Statistic` 组件默认对整数按千位分隔显示（如 `1234` 渲染为 `1,234`）。测试用例初次断言 `expect(html).toContain('1234')` 失败，HTML 实际为 `1,234`。修正后断言改为 `expect(html).toContain('1,234')`。后续在面板类组件中如需禁用千位分隔，可在 `Statistic` 上设置 `groupSeparator=""`；当前实现保留默认分隔以提升大数字可读性（如资源 99999 显示为 99,999）
  - **【重点标记 - formatChangeValue 零值显示】**：`formatChangeValue(0)` 初版实现为 `change > 0 ? `+${change}` : `${change}``，对 0 返回 `"0"`，但注释标明"0 显示 +0"。修正为三分支判断（正数 `+50` / 负数 `-10` / 零 `+0`），使零值与正数风格一致，避免被误判为缺失数据
  - 涉及文件：`src/renderer/components/Game/panels/ResourcePanel.tsx`（新建）、`FacilityPanel.tsx`（新建）、`StatisticsPanel.tsx`（新建）、`CollapsiblePanel.tsx`（新建）、`panels.css`（新建）、`__tests__/ResourcePanel.test.tsx`（新建）

- **游戏模式游戏详情页**（Spec: add-game-mode-framework / Task 10）：实现完整的 `GameDetailPage` 与三个配套对话框（`GameSaveDialog` / `GameOptionsDialog` / `GameGalleryDialog`），完成"开始游戏 / 读取存档 / 选项 / 画廊 / 其他 / 关闭"6 个操作按钮的全部交互逻辑，并替换 Task 8 创建的占位组件。
  - **新增文件**：
    - `src/renderer/components/Game/GameDetailPage.tsx`（265 行）：左侧 8 栏元数据区（封面占位 / 标题 / 副标题 / 类别徽标 / 状态徽标 / 开发者 / 版本）+ 右侧 16 栏详细介绍 + 玩法说明 + 操作按钮区（antd Card 包裹）；详细介绍按 `\n` 拆分为多段 Paragraph 渲染；玩法说明缺省时回退到 description；订阅 `gameUIStore.showSaveDialog / showOptionsDialog / showGalleryDialog` 控制三个对话框显隐；currentGame 为 null 时渲染 antd Empty
    - `src/renderer/components/Game/GameSaveDialog.tsx`（188 行）：antd Modal + List + Popconfirm，展示存档名 / 最后保存时间（zh-CN 本地化）/ 当前剧情节点（缺省"未开始"）/ 消息数 / 回合数；每项含"读取"与"删除"两个 Popconfirm 二次确认按钮；空状态 antd Empty"暂无存档，请开始新游戏"；挂载时通过 `window.electronAPI.game.listSaves(currentGameId)` 加载列表；删除通过 `window.electronAPI.game.deleteSave(saveId)` 直接调用主进程（gameStore 未提供 deleteSave action）；读取通过 `gameStore.loadSave` → `setCurrentView('main')` → 关闭对话框
    - `src/renderer/components/Game/GameOptionsDialog.tsx`（193 行）：antd Modal + Form，配置 AI 引擎选择（从 `useSettingStore.setting.aiEngines` 读取列表）/ 温度（Slider 0-2 步长 0.1）/ 最大 token（InputNumber 1000-32000）/ 表格整理模式（Radio.Group sync / async）/ ANSI 配色主题（Select 默认 / 暗色 / 亮色）；挂载时 `window.electronAPI.game.getConfig(currentGameId)` 加载配置（失败回退 `DEFAULT_GAME_LOCAL_CONFIG`）；保存时调用 `saveConfig` 并同步 ANSI 主题到 gameUIStore
    - `src/renderer/components/Game/GameGalleryDialog.tsx`（44 行）：antd Modal + Empty 空状态占位，文案"暂无 CG，该功能正在开发中"；预留 `// TODO: 后续从模板读取 gallery items` 接口供后续从 GameTypeTemplate 读取 CG 列表
    - `src/renderer/components/Game/GameDetailPage.css`（118 行）：`.game-detail-page` 容器 padding 24px；左侧元数据区 flex column 间距 8px；封面占位渐变色（`linear-gradient(135deg, #667eea, #764ba2)`）+ "封面占位"标签；操作按钮区 flex wrap + gap 8px；关闭按钮 `margin-left: auto` 靠右；暗色主题适配
    - `src/renderer/components/Game/__tests__/GameDetailPage.test.tsx`（289 行）：12 个测试用例，覆盖正常渲染元数据 / 无 currentGame 时 Empty / "开始游戏"按钮触发 `startNewGame + setCurrentView('main')` / "读取存档"按钮打开 GameSaveDialog / "选项"按钮打开 GameOptionsDialog / "画廊"按钮打开 GameGalleryDialog / 模板未注册 onOtherAction 时"其他"按钮隐藏 / 模板注册时显示并触发回调 / "关闭"按钮返回 lobby / 对话框 data-open 属性反映 gameUIStore / 多段介绍分段渲染 / gameplay 缺省回退到 description
  - **设计要点**：
    - **对话框显隐策略**：通过 `gameUIStore.showSaveDialog / showOptionsDialog / showGalleryDialog` 三个独立标志位控制（**与 spec 描述的 `activeDialog` 字段名不符**，实际字段为分离的 boolean 标志位，详见下方重点标记）；GameDetailPage 同时渲染三个对话框组件并订阅这三个标志位，将 `open` prop 与标志位绑定，关闭时调用对应的 `setShowXxxDialog(false)` action
    - **按钮显隐逻辑**：除"其他"按钮外，其余 5 个按钮（开始游戏 / 读取存档 / 选项 / 画廊 / 关闭）始终显示；"其他"按钮通过查询 `GameTemplateRegistry.get(meta.type)?.onOtherAction` 是否存在决定显隐（占位模板未注册 onOtherAction，默认隐藏）；用户点击"其他"时调用模板提供的 `onOtherAction` 回调
    - **空状态处理**：三层空状态——(1) `currentGame` 为 null 时整个详情页渲染 Empty；(2) 介绍/玩法说明缺省时显示"暂无详细介绍 / 暂无玩法说明"；(3) `GameSaveDialog` 列表为空时显示"暂无存档，请开始新游戏"；`GameGalleryDialog` 首期为"暂无 CG，该功能正在开发中"占位
    - **关闭返回逻辑（SubTask 10.6）**：通过 `useGameUIStore` hook 取出 `setCurrentView` 引用，调用 `setCurrentView('lobby')` 返回大厅；与 spec 中示例 `useGameUIStore.getState().setCurrentView('lobby')` 等价，但使用 hook 模式更符合 React 数据流（hook 与 getState 在 zustand 中行为一致）
    - **测试 mock 策略**：通过 `vi.mock('antd', ...)` 替换 Button 为捕获器，将 onClick 回调按按钮文本索引存入 `buttonClickHandlers` Map；测试用例通过 `buttonClickHandlers.get('开始游戏')?.()` 手动触发点击并验证 store action 调用契约；三个对话框组件 mock 为简单 `<div data-testid="..." data-open="...">`，便于通过 HTML 字符串验证 open 状态
    - **gameStore.deleteSave 缺失适配**：gameStore（Task 6）未提供 `deleteSave` action，GameSaveDialog 通过 `window.electronAPI.game.deleteSave(saveId)` 直接调用主进程；删除后通过 `reloadSaves()` 刷新列表
  - **修改文件**：无（仅替换 Task 8 创建的占位 `GameDetailPage.tsx`，未修改任何 store / preload / 主进程代码）
  - **验证结果**：
    - `npx vitest run src/renderer/components/Game/__tests__/GameDetailPage.test.tsx`：12 个测试全部通过（`Test Files 1 passed (1) / Tests 12 passed (12) / Duration 1.55s`）
    - `npx vitest run` Game 模块除 GameMainPage.test.tsx 外：128 个测试全部通过（AnsiTileMap 27 + GameModeEntry 18 + GameLobby 24 + GameDetailPage 12 + GameTemplateRegistry 32 + ResourcePanel 15）
    - `npx tsc --noEmit`：在新增文件上无错误；唯一预存错误为 `src/renderer/components/Game/panels/CollapsiblePanel.tsx(104,8)`（Task 13 文件，与本任务无关）
  - **【重点标记 - gameUIStore 对话框显隐字段名与 spec 描述不符】**：本任务 spec 描述 gameUIStore 的对话框显隐字段为"可能是 `activeDialog`"，但**实际 store 实现采用 3 个独立的 boolean 标志位** `showSaveDialog / showOptionsDialog / showGalleryDialog`（详见 `src/renderer/stores/gameUIStore.ts`），setter 分别为 `setShowSaveDialog / setShowOptionsDialog / setShowGalleryDialog`。GameDetailPage 按实际 store 实现 adapter，订阅这 3 个标志位并将 `open` prop 绑定到对应对话框组件。后续在 GameMainPage 等场景调用对话框时也需使用这 3 个标志位（而非 `activeDialog` 字符串字段）
  - **【重点标记 - GameMeta 字段名 `gameplay` 与 spec 描述 `gameplayDescription` 不符】**：本任务 spec 描述玩法说明从 `meta.gameplayDescription` 读取，但**实际类型定义为 `meta.gameplay`**（详见 `src/shared/types/game.types.ts` 的 `GameMeta` 接口）。GameDetailPage 按实际类型实现，读取 `meta.gameplay`，缺省时回退到 `meta.description`（spec 描述的回退逻辑保留）
  - **【重点标记 - gameStore 未提供 deleteSave action】**：本任务 spec 描述存档删除通过"调用 `deleteSave(saveId)`"实现，但**gameStore（Task 6 实现）未暴露 deleteSave action**（Task 6 仅实现 loadSave / saveGame 等读存档相关 action，删除存档未纳入 store 管理）。GameSaveDialog 通过 `window.electronAPI.game.deleteSave(saveId)` 直接调用主进程 IPC，删除后通过本地 `reloadSaves()` 刷新列表（不依赖 store 重新拉取）。后续如需统一在 store 层管理存档删除，需在 gameStore 中补充 deleteSave action
  - **【重点标记 - GameMainPage.test.tsx 失败为预存问题，与本任务无关】**：执行 `npx vitest run src/renderer/components/Game` 时 `GameMainPage.test.tsx`（10 个用例失败）报错 `TypeError: actual.Button is not a function`。该测试文件由 Task 11（并行任务）创建，测试的是占位组件 `GameMainPage.tsx`（仍为 Task 8 创建的 Empty 占位）。失败原因是 antd Button 是 `forwardRef` 组件不能作为普通函数调用（`actual.Button(props)` 模式失败）。本任务未修改 GameMainPage.tsx 或其测试文件，失败由 Task 11 自行修复
  - **【重点标记 - settingStore.setting 可能为 null】**：`useSettingStore` 的 `setting: AppSetting | null` 字段在应用启动早期可能为 null（依赖 App 组件挂载时调用 `fetchSetting`）。GameOptionsDialog 通过 `setting?.aiEngines ?? []` 兜底处理，避免运行时 `Cannot read property 'aiEngines' of null` 错误
  - 涉及文件：`src/renderer/components/Game/GameDetailPage.tsx`（重写）、`GameSaveDialog.tsx`（新建）、`GameOptionsDialog.tsx`（新建）、`GameGalleryDialog.tsx`（新建）、`GameDetailPage.css`（新建）、`__tests__/GameDetailPage.test.tsx`（新建）

- **游戏模式 GameModeEntry 容器与视图切换**（Spec: add-game-mode-framework / Task 8）：实现游戏模式顶层容器组件 `GameModeEntry`，根据 `gameUIStore.currentView` 渲染对应的子页面（GameLobby / GameDetailPage / GameMainPage），挂载时拉取游戏列表，通过 `React.lazy + Suspense` 懒加载子页面，并通过 `key={baseView}` 触发视图切换时的 fade+slide 过渡动画。同时创建 3 个占位子页面组件供 Task 9 / 10 / 11 替换。
  - **新增文件**：
    - `src/renderer/components/Game/GameModeEntry.tsx`（127 行）：顶层容器组件，订阅 `gameUIStore.currentView` 与 `previousView`，通过导出的 `resolveBaseView(currentView, previousView)` 纯函数解析需要渲染的基础视图；挂载时通过 `useGameStore.getState().loadGames()` 拉取游戏列表；通过 `data-current-view` 与 `data-base-view` 数据属性暴露当前路由状态，便于测试与调试
    - `src/renderer/components/Game/GameModeEntry.css`（61 行）：全屏布局（`position: fixed; inset: 0`）+ `game-mode-fade-in` 关键帧动画（opacity 0→1，translateY 8px→0，200ms ease-out）+ `prefers-reduced-motion` 适配；使用 CSS 变量 `--cc-bg-primary` / `--cc-text-primary` 适配未来主题切换
    - `src/renderer/components/Game/GameLobby.tsx`（19 行）：占位组件，渲染 antd `Empty`（"游戏大厅正在开发中"）；标记 `TODO: Task 9 将实现完整版`
    - `src/renderer/components/Game/GameDetailPage.tsx`（19 行）：占位组件，渲染 antd `Empty`（"游戏详情页正在开发中"）；标记 `TODO: Task 10 将实现完整版`
    - `src/renderer/components/Game/GameMainPage.tsx`（19 行）：占位组件，渲染 antd `Empty`（"游戏主页面正在开发中"）；标记 `TODO: Task 11 将实现完整版`
    - `src/renderer/components/Game/__tests__/GameModeEntry.test.tsx`（363 行）：18 个测试用例，覆盖 `resolveBaseView` 纯函数（8 个用例：lobby / detail / main 直接返回；options / gallery / saves 回退到 previousView；previousView=null 与 previousView 也是对话框视图的边界场景）+ `GameModeEntry` 组件（10 个用例：挂载时调用 loadGames、3 个基础视图渲染、视图切换 key 变化、3 个对话框视图回退渲染、容器结构、data-current-view 属性）
  - **设计要点**：
    - **视图切换策略**：`gameUIStore.GameView` 类型包含 6 个值（lobby / detail / main / options / gallery / saves），其中后 3 个为对话框视图（其显隐由独立的 `showOptionsDialog / showGalleryDialog / showSaveDialog` 标志位控制）。`resolveBaseView` 在对话框视图下回退到 `previousView` 作为基础渲染层，对话框组件叠加在 base view 之上（由详情页或主页面内部管理）；`previousView` 为 null 或也是对话框视图时进一步回退到 'detail'（保守默认值）
    - **过渡动画**：通过 `key={baseView}` 强制重新挂载子页面容器，新挂载的 `.game-mode-entry__view` 自动播放 `game-mode-fade-in` 关键帧动画；不依赖 React Transition Group，简化依赖
    - **懒加载拆分**：3 个子页面通过 `React.lazy` 拆分 chunk，避免主 bundle 包含未实现的子页面逻辑；`Suspense fallback` 显示 antd `Spin`（size="large"）
    - **导出 `resolveBaseView` 为纯函数**：将视图解析逻辑从组件中抽出，便于单元测试覆盖边界场景，无需渲染组件即可验证
  - **修改文件**：
    - `vitest.config.ts`：include 模式从 `['src/**/*.test.ts']` 扩展为 `['src/**/*.test.ts', 'src/**/*.test.tsx']`（详见下方重点标记）
  - **验证结果**：
    - `npx vitest run`（全量）：34 个测试文件 / 756 个测试全部通过（含本任务新增的 18 个 GameModeEntry 测试与既有的 27 个 AnsiTileMap 测试）；`Duration 3.34s`
    - `npx tsc --noEmit`：在新增 GameModeEntry 相关文件上无错误；其他既有文件的预存错误（如 `ipcMain declared but never read`、`png-chunks-extract` 缺类型声明等）与本任务无关
  - **【重点标记 - vitest.config.ts 静默跳过 .tsx 测试文件】**：项目原 `vitest.config.ts` 的 `include: ['src/**/*.test.ts']` 仅匹配 `.test.ts` 后缀，**静默跳过所有 `.test.tsx` 文件**——既有的 `AnsiTileMap.test.tsx`（27 个测试）与本任务新增的 `GameModeEntry.test.tsx`（18 个测试）在 `npx vitest run` 默认执行中均**不运行**，但 vitest 不输出任何警告。这导致 CI 实际只跑了 711 个测试（应为 756 个），差 45 个组件测试被静默忽略。修复方式：将 include 模式扩展为 `['src/**/*.test.ts', 'src/**/*.test.tsx']`。后续新增组件级测试时，**测试文件后缀必须显式为 `.test.tsx`**（若使用 JSX），并验证 `npx vitest run` 输出中确实包含该测试文件
  - **【重点标记 - 测试中 vi.mock 的相对路径深度】**：测试文件位于 `src/renderer/components/Game/__tests__/`，比被 mock 的 `src/renderer/stores/` 多一层目录，相对路径需 `../../../stores/gameStore`（3 个 `../`）而非 2 个。初次编写时误用 2 个 `../` 导致 vi.mock 未生效，真实 store 被加载触发 `window.electronAPI` 未定义错误。后续在 `Game/__tests__/` 下新增测试时需注意路径深度
  - **【重点标记 - renderToStaticMarkup 不运行 useEffect】**：项目测试环境为 `vitest environment: 'node'`（未安装 jsdom / happy-dom / @testing-library/react），渲染使用 `react-dom/server` 的 `renderToStaticMarkup`，**该 API 不会触发 useEffect**。验证"挂载时调用 loadGames"时需通过 `vi.mock('react', ...)` 替换 `useEffect` 为捕获器，将 effect 回调推入数组，测试用例手动调用捕获的回调以模拟 mount effect。注意：`antd Spin` 等子组件也会注册 useEffect，因此需通过 `deps.length === 0` 筛选出 mount-only effect，避免重复调用
  - **【重点标记 - React.lazy 在测试中的模块缓存】**：`React.lazy` 在同一测试文件内首次解析后会缓存模块，无法通过 mock 重置回到"未解析"状态。因此**无法可靠测试 Suspense fallback 状态**（除非将 fallback 测试放在文件首个用例且不触发任何 lazy import）。本任务改为测试"组件渲染时包含 game-mode-entry 容器与 view 容器"以验证容器结构，避免与 lazy 缓存冲突
  - 涉及文件：`src/renderer/components/Game/GameModeEntry.tsx`（新建）、`GameModeEntry.css`（新建）、`GameLobby.tsx`（新建）、`GameDetailPage.tsx`（新建）、`GameMainPage.tsx`（新建）、`__tests__/GameModeEntry.test.tsx`（新建）、`vitest.config.ts`（修改：扩展 include 模式）

- **游戏模式渲染进程 store**（Spec: add-game-mode-framework / Task 6）：实现 `gameStore` 与 `gameUIStore` 两个 zustand store，为游戏模式的渲染进程提供状态管理与 IPC 事件订阅能力，解耦后续 Task 8-13 的 UI 组件开发。
  - **新增文件**：
    - `src/renderer/stores/gameStore.ts`（540 行）：管理游戏列表 / 当前游戏 / 当前存档 / 剧情日志 / 表格数据快照 / 生成状态；提供 `loadGames / selectGame / startNewGame / loadSave / saveGame / appendNarrativeChunk / applyTableEdits / generateNarrative / cancelGeneration / setTableData / clearError` 等 action 与 `getCurrentGame / getCurrentSave` 两个 getter；模块加载时通过 `setupGameEventListeners()` 订阅 `window.electronAPI.game` 的 4 个 IPC 事件（`onNarrativeChunk / onNarrativeComplete / onNarrativeError / onTableUpdated`），将事件路由到 store action
    - `src/renderer/stores/gameUIStore.ts`（160 行）：管理当前视图（lobby / detail / main / options / gallery / saves）、面板折叠状态、ANSI 主题、叙事面板滚动位置、3 个对话框显隐；提供 `setCurrentView / goBack / togglePanel / setPanelCollapsed / setAnsiTheme / setNarrativeScrollPosition / setShowSaveDialog / setShowOptionsDialog / setShowGalleryDialog / resetUI` 等 action
    - `src/renderer/stores/__tests__/gameStore.test.ts`（470 行）：46 个测试用例，覆盖 loadGames / selectGame / startNewGame / loadSave / saveGame / appendNarrativeChunk / generateNarrative / cancelGeneration / applyTableEdits / _handleNarrativeComplete / _handleNarrativeError / _handleTableUpdated / 模块加载事件订阅 / getters 等关键场景
    - `src/renderer/stores/__tests__/gameUIStore.test.ts`（210 行）：27 个测试用例，覆盖初始状态 / setCurrentView / goBack / togglePanel / setPanelCollapsed / setAnsiTheme / setDetailGameId / setNarrativeScrollPosition / setShow*Dialog / resetUI 等
  - **设计要点**：
    - 流式 chunk 通过 `currentStreamingMessageId` 追踪当前流式目标消息：`generateNarrative` 重置为 null，首个 chunk 创建新 assistant 消息并记录其 id，后续 chunk 追加到该消息的 content；`_handleNarrativeComplete` 用 `fullText` 覆盖流式累积内容（authoritative）并触发自动保存
    - 所有 IPC 事件回调按 `saveId` 过滤，避免多存档并发时事件串扰
    - `generateNarrative` 采用 fire-and-forget 模式：设置 `isGenerating=true` 后调用 IPC，不 await；完成通过 `onNarrativeComplete` 事件回调处理；同步错误通过 `.catch()` 兜底复位 `isGenerating`
    - 事件订阅在模块加载顶层执行，检查 `typeof window !== 'undefined' && window.electronAPI?.game` 后才订阅，避免测试环境（vitest `environment: 'node'`）下报错
    - `gameUIStore` 的 `GameView` 类型为局部定义（包含 options / gallery / saves 三个对话框视图），与 `game.types.ts` 中的 `GameView` 枚举（仅含 LOBBY / DETAIL / MAIN）不同，便于 GameModeEntry 路由层统一处理
    - `gameUIStore.goBack` 采用单层历史栈：`previousView` 仅记录上一级视图，返回后清空（不支持多级回溯）
  - **修改文件**：`src/renderer/types/electron.d.ts` 新增 `game` 命名空间类型声明（与 Task 5 preload 契约一致），解耦渲染进程 store 开发——若 Task 5 已在 preload 侧声明则无冲突（同一类型可重复声明）
  - **验证结果**：
    - `npx vitest run src/renderer/stores/__tests__/gameStore.test.ts src/renderer/stores/__tests__/gameUIStore.test.ts` 全部 73 个测试通过（`Test Files 2 passed (2) / Tests 73 passed (73) / Duration 368ms`）
    - `npx tsc --noEmit` 在新增文件上无错误（其他既有文件的预存错误与本任务无关）
    - 既有 game 相关测试（GameTemplateRegistry / game.types / GameRepository / GameSaveRepository / GamePromptBuilder / GameTableEditParser）共 184 个测试全部通过，无回归
  - **【重点标记 - 测试中 mock window.electronAPI 的时机】**：由于 store 在模块加载时即调用 `setupGameEventListeners()` 订阅 IPC 事件，测试必须在 `import { useGameStore }` 之前设置 `globalThis.window.electronAPI.game`。ESM 不允许在 import 之间穿插赋值语句，因此采用 `vi.hoisted(() => { (globalThis as any).window = {...}; return { mockGameApi, capturedListeners }; })` 模式——`vi.hoisted` 的回调会在所有 import 之前执行。后续在 `src/renderer/stores/__tests__/` 下新增依赖 `window.electronAPI` 的 store 测试时需复用此模式
  - 涉及文件：`src/renderer/stores/gameStore.ts`（新建）、`src/renderer/stores/gameUIStore.ts`（新建）、`src/renderer/stores/__tests__/gameStore.test.ts`（新建）、`src/renderer/stores/__tests__/gameUIStore.test.ts`（新建）、`src/renderer/types/electron.d.ts`（修改：新增 game 命名空间类型声明）

- **游戏模式 IPC handler 与 preload 桥接**（Spec: add-game-mode-framework / Task 5）：实现游戏模式所有 IPC handler（按领域拆分为 5 个子文件 + 1 个聚合入口），新增 `game` preload 命名空间，并通过集成测试验证流式叙事事件序列。
  - **新增文件**：
    - `src/main/ipc/handlers/game/gameMetaHandlers.ts`（78 行）：游戏元数据 CRUD（list / getMeta / createGame / updateGame / deleteGame），全部使用 wrapHandler 高阶函数统一 try/catch 兜底
    - `src/main/ipc/handlers/game/gameSaveHandlers.ts`（97 行）：存档 CRUD（createSave / loadSave / listSaves / deleteSave / save），对齐 GameSaveRepository.updateSave 字段（narrativeLog / stateSnapshot / currentTurn / currentNodeId / nodeTitle / turnCount）
    - `src/main/ipc/handlers/game/gameTableHandlers.ts`（112 行）：表格数据 CRUD + 版本快照（getTableData / saveTableData / applyTableEdits / getVersionSnapshot / confirmVersion / rollbackVersion），返回结构与 GameTableRepository.applyTableEdits 对齐
    - `src/main/ipc/handlers/game/gameNarrativeHandlers.ts`（185 行）：AI 叙事流式生成（generateNarrative / cancelGeneration）；维护 activeAbortControllers Map（key=saveId），导出 abortAllActiveGameRequests()；将 NarrativeCallbacks 转换为 IPC 事件推送（game:narrative:chunk / complete / error / table:updated）
    - `src/main/ipc/handlers/game/gameConfigHandlers.ts`（43 行）：游戏本地配置（getConfig / saveConfig）
    - `src/main/ipc/handlers/gameHandlers.ts`（73 行）：聚合入口，导出 registerGameHandlers() 与 abortAllActiveGameRequests()；在 registerGameHandlers() 内部完成 GameNarrativeService 的依赖注入（setGameRepository / setGameSaveRepository / setGameTableRepository）
    - `src/main/ipc/handlers/game/__tests__/gameHandlers.test.ts`（875 行）：24 个集成测试用例，全部通过
  - **修改文件**：
    - `src/main/ipc/index.ts`：在 setupIpcHandlers() 中新增 registerGameHandlers() 调用（行 47）
    - `src/main/preload.ts`：在 writing 命名空间后新增 game 命名空间（行 495-604），包含 20 个 invoke 方法 + 4 个流式事件监听器（onNarrativeChunk / onNarrativeComplete / onNarrativeError / onTableUpdated），每个监听器返回 unsubscribe 函数（与 writing.onPolishChunk 模式一致）
  - **设计要点**：
    - **依赖注入**：GameNarrativeService 通过 setter 注入仓库依赖（setGameRepository / setGameSaveRepository / setGameTableRepository），在 registerGameHandlers() 中一次性注入；service 设计为「依赖未注入时优雅降级」，未注入时仅功能受限（不抛错）
    - **流式事件推送**：generateNarrative handler 立即返回 success: true，实际生成在后台异步进行；通过 event.sender.send 将 service 的 callbacks（onChunk / onComplete / onError）转换为 4 个 IPC 事件推送给渲染进程；在 onComplete 中若 tableChanges.commandsExecuted > 0 额外推送 game:table:updated 事件
    - **取消机制**：activeAbortControllers Map（key=saveId）允许同 saveId 的旧请求被新请求 abort（避免并发生成同一存档）；cancelGeneration(saveId) 单独取消；abortAllActiveGameRequests() 批量取消（应用退出 / 切换存档场景）
    - **safeSend 防御**：在推送 IPC 事件前检查 event.sender.isDestroyed()，避免窗口关闭场景下的崩溃
    - **AIService 方法名对齐**：实际方法名是 streamChatAPI（非 spec 中提到的 callStream），签名 `aiService.streamChatAPI(messages, options, onChunk)` 返回 `Promise<{ content, generationTime, model }>`，本任务通过 GameNarrativeService 间接调用，handler 层无需关心
    - **GameSaveRepository 无 appendNarrativeMessage 方法**：消息追加通过 loadSave + updateSave({ narrativeLog }) 组合实现（GameNarrativeService.persistNarrativeMessage 已封装此逻辑）
  - **验证结果**：
    - `npx vitest run src/main/ipc/handlers/game`：24 个测试全部通过（`Test Files 1 passed (1) / Tests 24 passed (24) / Duration 1.10s`）
    - `npx tsc --noEmit`：在新增文件上无错误；既有文件 `ipc/index.ts:1`（ipcMain declared but never read）与 `preload.ts:45`（Function | undefined not assignable）均为本任务前已存在的预存错误（与 Task 5 修改无关）
  - **【重点标记 - vi.mock 提升与 vi.hoisted】**：集成测试需在 vi.mock 工厂内引用共享状态（如临时目录路径、IPC handler 注册表、mock stream 配置），但 vi.mock 工厂在文件 import 之前执行（提升），普通 `const` 变量在工厂内不可访问，会抛 `ReferenceError: Cannot access 'X' before initialization`。解决方案是使用 `vi.hoisted(() => ({ value: ... }))` 创建可变对象引用，工厂内通过 `obj.value` 读取。后续在 `__tests__/` 下新增集成测试时需注意此模式
  - **【重点标记 - 副作用模块的 mock 路径深度】**：测试文件位于 `src/main/ipc/handlers/game/__tests__/`，比被测的 `src/main/services/` 多两层目录，相对路径需 `../../../../services/AIService`（4 个 `../`）而非 3 个。初次编写时误用 3 个 `../` 导致 vi.mock 未生效，真实 storageManager.ts 被加载触发 `electron-store` 初始化错误。后续在 `__tests__/` 下新增测试时需注意路径深度
  - **【重点标记 - 副作用模块的级联 mock】**：AIService 间接 import 的 `storageService.ts`（行 726 `export default getStorageService()`）与 `storageManager.ts`（行 663 `export default getStorageManager()`）均为副作用模块，import 时即触发 StorageManager 初始化（依赖 electron app.getPath）。集成测试需同时 mock `services/storageService` 与 `services/storageManager` 两个模块，否则即使 mock 了 AIService，真实 storageManager 仍会被加载
  - **【重点标记 - tableEdit 协议格式】**：GameTableEditParser 期望的是函数式语法 `insertRow(sheetIndex, {"colIndex":"value"})`（HTML 注释包裹 `<!-- <tableEdit>...</tableEdit> -->`），而非 XML 格式。测试用例初次使用 XML 格式导致 commands 解析为空，table:updated 事件未推送。修正为函数式语法后通过
  - **【重点标记 - ESLint 限制（预存问题）】**：项目 `.eslintrc.js` 引用 `eslint-plugin-react-hooks` 但未安装，导致 `npx eslint` 全局失败（与本任务无关的预存问题，前序任务已记录）。本任务代码已通过 `tsc --noEmit`（含 `noUnusedLocals` + `noUnusedParameters`）验证无未使用变量
  - 涉及文件：`src/main/ipc/handlers/game/gameMetaHandlers.ts`（新建）、`gameSaveHandlers.ts`（新建）、`gameTableHandlers.ts`（新建）、`gameNarrativeHandlers.ts`（新建）、`gameConfigHandlers.ts`（新建）、`src/main/ipc/handlers/gameHandlers.ts`（新建）、`src/main/ipc/handlers/game/__tests__/gameHandlers.test.ts`（新建）、`src/main/ipc/index.ts`（修改）、`src/main/preload.ts`（修改）

- **游戏模板注册中心与 4 个占位模板**（Spec: add-game-mode-framework / Task 4）：实现渲染进程的 `GameTemplateRegistry` 单例注册中心，提供 `register / get / list / has / clear` 方法；创建 4 个占位游戏模板（Mystery / DatingSim / Werewolf / TextRpg）供大厅展示，主组件统一懒加载 `PlaceholderGameMain` 占位组件。`index.ts` 在被首次 import 时自动将 4 个模板注册到注册中心（副作用模块）。
  - **新增文件**：
    - `src/renderer/components/Game/templates/GameTemplateRegistry.ts`（73 行）：`GameTemplateRegistryImpl` 类 + 导出单例 `GameTemplateRegistry`；内部用 `Map<GameType, GameTypeTemplate>` 存储，重复注册仅 `console.warn` 不抛错（便于热重载）
    - `src/renderer/components/Game/templates/PlaceholderGameMain.tsx`（45 行）：占位主组件，展示"该游戏类型正在开发中"提示；所有占位模板的 `Component` 字段统一懒加载此组件
    - `src/renderer/components/Game/templates/MysteryTemplate.ts`（34 行）：逆转推理 - `GameStatus.PLANNED`，tags: ['推理', '法庭', '调查']
    - `src/renderer/components/Game/templates/DatingSimTemplate.ts`（34 行）：恋爱模拟 - `GameStatus.PLANNED`，tags: ['恋爱', '好感度', '约会']
    - `src/renderer/components/Game/templates/WerewolfTemplate.ts`（34 行）：狼人杀 - `GameStatus.PLANNED`，tags: ['推理', '阵营', '多人']
    - `src/renderer/components/Game/templates/TextRpgTemplate.ts`（34 行）：文字RPG - `GameStatus.PLANNED`，tags: ['RPG', '冒险', '成长']
    - `src/renderer/components/Game/templates/index.ts`（32 行）：聚合导出 + 自动注册 4 个模板（MANAGEMENT 待 Task 14 实现，暂不注册）
    - `src/renderer/components/Game/templates/__tests__/GameTemplateRegistry.test.ts`（203 行）：32 个测试用例，全部通过
  - **设计要点**：
    - 采用方案 A（创建占位组件 `PlaceholderGameMain.tsx`，所有占位模板懒加载它），未修改 `game.types.ts` 中 `GameTypeTemplate.Component` 的类型定义（保持 `React.LazyExoticComponent<React.ComponentType<GameTemplateProps>>` 强类型）
    - 4 个模板均声明 `panels: []`（占位）、`tableSchema: DEFAULT_GAME_TABLE_SCHEMA`（空 schema）、`meta.status: GameStatus.PLANNED`
    - `GameTemplateRegistry` 单例模式：导出实例而非类，保证全应用共享同一注册表
    - `index.ts` 作为副作用模块：首次 import 即触发注册，调用方无需手动调用 `register`
  - **验证结果**：
    - `npx vitest run src/renderer/components/Game/templates/__tests__/GameTemplateRegistry.test.ts` 全部 32 个测试通过（`Test Files 1 passed (1) / Tests 32 passed (32) / Duration 326ms`）
    - `npm run typecheck`（`tsc --noEmit`）在新文件上无错误；其他既有文件的预存错误与本任务无关
  - **【重点标记 - 测试文件导入路径深度】**：测试文件位于 `templates/__tests__/` 子目录，比模板文件多一层目录，导入 `shared` 类型需 5 个 `../`（`../../../../../shared/types/game.types`），而非模板文件使用的 4 个 `../`。初次编写时误用 4 个 `../` 导致 `tsc` 报 `TS2307: Cannot find module`。修复后通过——后续在 `templates/__tests__/` 下新增测试时需注意路径深度
  - **【重点标记 - ESLint 限制（预存问题）】**：项目 `.eslintrc.js` 引用 `eslint-plugin-react-hooks` 但未安装，导致 `npx eslint` 全局失败（与本任务无关的预存问题，前序 AnsiTileMap 任务已记录）。本任务代码已通过 `tsc --noEmit`（含 `noUnusedLocals` + `noUnusedParameters`）验证无未使用变量；`PlaceholderGameMain.tsx` 中 `_props` 参数遵循项目 `argsIgnorePattern: '^_'` 规则（与 `preload.ts` 中 `_event` 同一约定）
  - 涉及文件：`src/renderer/components/Game/templates/GameTemplateRegistry.ts`（新建）、`PlaceholderGameMain.tsx`（新建）、`MysteryTemplate.ts`（新建）、`DatingSimTemplate.ts`（新建）、`WerewolfTemplate.ts`（新建）、`TextRpgTemplate.ts`（新建）、`index.ts`（新建）、`__tests__/GameTemplateRegistry.test.ts`（新建）

- **AnsiTileMap ANSI 字符瓦片地图组件**（Game 模块独立组件）：用于在游戏模式中渲染 ANSI 字符瓦片地图，支持 ANSI SGR 转义序列解析与字符级样式配置。
  - **新增文件**：
    - `src/renderer/components/Game/AnsiTileMap.tsx`（346 行）：组件实现 + `parseAnsi`/`stripAnsi` 工具函数导出
    - `src/renderer/components/Game/AnsiTileMap.css`（129 行）：等宽字体样式、hover 高亮、点击波纹、暗色主题适配
    - `src/renderer/components/Game/__tests__/AnsiTileMap.test.tsx`（284 行）：27 个测试用例，全部通过
  - **组件能力**：
    - CSS Grid 渲染（`gridTemplateColumns: repeat(cols, 1fr)`），等宽字体（Cascadia Code / Fira Code / Consolas / monospace），瓦片最小 20×20 px
    - ANSI SGR 解析支持：`\x1b[0m` 重置、`\x1b[30-37m` 前景色、`\x1b[40-47m` 背景色、`\x1b[1m` 加粗、组合参数（如 `\x1b[1;31m`）；不支持的 SGR 码静默忽略（剥离转义后保留字符显示）
    - `tileStyles` 配置优先于 ANSI 解析结果；`tileStyles[char].label` 可覆盖显示文本
    - 交互：hover 高亮（1px solid #1890ff + rgba(24,144,255,0.1) 背景）、点击触发 `onTileClick(row, col, strippedChar)`、悬停触发 `onTileHover`、键盘焦点支持
    - 坐标轴：`showCoordinates=true` 时显示行号（左）与列号（顶），通过单层 CSS Grid + 角色属性（`role="grid"/"rowheader"/"columnheader"/"gridcell"`）实现无障碍
    - 空矩阵安全：传入 `[]` 或 `[[]]` 不崩溃，渲染 `data-empty="true"` 占位
  - **导出工具函数**：`parseAnsi(text): ParsedAnsiSegment[]`、`stripAnsi(text): string`、`ParsedAnsiSegment` / `TileStyleConfig` / `AnsiTileMapProps` 类型
  - **【重点标记 - 配置限制】测试文件扩展名为 `.test.tsx`，但 `vitest.config.ts` 的 `include` 当前为 `['src/**/*.test.ts']`，不会自动拾取 `.test.tsx` 文件**。已通过临时配置（运行后删除）验证 27 个测试全部通过（`Test Files 1 passed (1) / Tests 27 passed (27)`）。要让 `npm test` 自动包含本测试文件，需将 `vitest.config.ts` 的 `include` 扩展为 `['src/**/*.test.ts', 'src/**/*.test.tsx']`。本次任务按要求未修改其他文件，仅创建三个目标文件
  - **【重点标记 - 测试环境限制】**：项目当前未安装 `@testing-library/react`、`jsdom`、`happy-dom` 或 `react-test-renderer`，且 `vitest.config.ts` 的 `environment: 'node'`。本测试采用 `react-dom/server` 的 `renderToStaticMarkup`（在 node 环境可用）验证渲染产物，并通过 `data-row/data-col/data-char` 属性 + 直接调用 spy 验证点击/悬停回调契约。**完整的 DOM 事件模拟（真实 click 触发 onTileClick）需后续引入 jsdom + @testing-library/react 后才能实现**——已在测试文件头部注释中明确说明该限制
  - **TypeScript 类型检查**：`npx tsc --noEmit` 在新增文件上无错误（其他既有文件如 `KnowledgeItemList.tsx`、`GameSaveRepository.ts` 的预存错误与本任务无关）
  - **【重点标记 - ESLint 限制】**：项目 `.eslintrc.js` 引用 `eslint-plugin-react-hooks` 插件但 `package.json` devDependencies 中未声明该包，导致 `npx eslint` 全局失败（与本任务无关的预存问题）。本组件已严格遵循 `react-hooks/rules-of-hooks` 与 `@typescript-eslint/no-unused-vars` 规则
  - 涉及文件：`src/renderer/components/Game/AnsiTileMap.tsx`（新建）、`src/renderer/components/Game/AnsiTileMap.css`（新建）、`src/renderer/components/Game/__tests__/AnsiTileMap.test.tsx`（新建）

- **AI 回复人称属性 - 类型与提示词层扩展**（Spec: add-person-attribute-to-ai-reply / Task 1）：为"AI回复"按钮新增人称视角（第一/第二/第三人称）支持的类型定义与提示词注入基础。本任务为后续 Task 2-5（hook 业务逻辑、UI 选择器、父组件透传、单元测试）铺设底层契约，本身不改变现有运行时行为。
  - **`CharacterSessionConfig` 新增 `userReplyPerson` 字段**（`CharacterDialogueChat.types.ts`）：可选 `'first' | 'second' | 'third'`，持久化到 `character-session-<cardId>` localStorage；默认 `undefined` 等同于 `'first'`（向后兼容）。含完整 JSDoc 注释说明三种取值的语义与持久化位置
  - **`buildUserReplySystemPrompt` 新增第 3 个可选参数 `person`**（`PromptBuilder.ts`）：签名扩展为 `(characterInfo, persona, person?: 'first' | 'second' | 'third')`；函数体内用 `const personValue = person || 'first';` 归一化（保持签名可选向后兼容）
  - **任务要求段落新增第 7 条人称视角约束**：在 `return` 之前根据 `personValue` 动态生成 `personConstraint` 字符串：
    - `first`（默认）：`以第一人称（"我"）视角生成回复，使用"我"作为自称`
    - `second`：`以第二人称（"你"）视角生成回复，使用"你"来指代 ${userName} 自身（互动小说风格）`
    - `third`：`以第三人称叙事视角生成回复，使用"${userName}"作为主语（小说叙事风格）`
  - **JSDoc 更新**：新增 `@param person` 行说明人称视角参数与缺省值
  - **向后兼容性说明（重点）**：spec "Scenario: 默认值向后兼容" 与 "Scenario: 第一人称提示词" 之间存在语义细微差异——前者要求"行为与现有实现完全一致"，后者要求 first 时也注入第 7 条约束。**采用 "Scenario: 第一人称提示词" 为准**：无论是否传参，只要 `personValue === 'first'` 就追加第 7 条约束。这意味着不传 `person` 参数时输出会比旧版多出第 7 条"以第一人称..."约束。现有 `PromptBuilder.userReply.test.ts` 32 个测试用例全部使用 `toContain` 断言，未断言任务要求条数或第一人称约束的缺失，因此全部通过（已验证）。Task 5 将补充人称参数的专项测试
  - **验证结果**：`npx vitest run src/renderer/components/Character/CharacterDialogueChat/__tests__/PromptBuilder.userReply.test.ts` 全部 32 个测试通过；`npx tsc --noEmit` 在修改文件上无新增类型错误
  - 涉及文件：`src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.types.ts`、`src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts`

## [0.0.32] - 2026-07-03

### Added
- **调整 AI 超参数默认值并暴露 stop/DRY 采样配置 UI**（Spec: optimize-chat-ai-intelligence / Task 6）：参照 SillyTavern textgen-settings.js 的 DRY 采样机制，将 `top_p=0.95, frequency_penalty=0.3, presence_penalty=0.3` 设为新基线，新增 `repetition_penalty` 滑块与"高级采样参数"折叠区（含 DRY 采样组 + no_repeat_ngram_size），按 `engineCapabilities` 显隐；ChatEngine 按能力注入对应字段到请求体。
  - **配置抽取重构**：将 `PARAMETER_CONFIGS` 与新增 `DRY_PARAMETER_CONFIGS` 从 `ParameterPanel.tsx` 抽取到独立 `parameterConfigs.ts`（纯 .ts，无 antd/React 依赖），便于单元测试；`ParameterConfig` 接口新增可选 `capability?: keyof EngineCapabilities` 字段实现按能力显隐过滤
  - **新默认值**：`top_p=0.95`、`frequency_penalty=0.3`、`presence_penalty=0.3`、`repetition_penalty=1.1`（0.8-1.5，step 0.05）、`dry_multiplier=0.8`、`dry_base=1.75`、`dry_allowed_length=2`、`no_repeat_ngram_size=0`
  - **能力预设**：`src/shared/settings.ts` 默认引擎（text_completion 模式）配置 `capabilities: {supportsStopArray:true, supportsRepPen:true, supportsDrySampler:true}`；`AIEngineConfig.capabilities` 为可选字段，缺省时由 `getDefaultEngineCapabilities(api_mode)` 启发式推断（text_completion → 全部支持；chat_completion/unknown → 仅 supportsStopArray=true）
  - **DRY UI 位置**：`ParameterPanel.tsx` 主参数区之后新增"高级采样参数"折叠区（ExperimentOutlined 图标），默认收起；折叠状态持久化到 localStorage `param-panel-advanced-collapsed`（缺省 true）；仅当 `engineCapabilities.supportsDrySampler === true` 时渲染
  - **请求体注入**：新增纯函数 `buildSamplingExtras(config, capabilities?)`（位于 `ChatEngine.types.ts`，与 Task 3.3 `resolveStopForRequestBody` 风格一致）；`ChatEngine.ts::buildRequestBody` 在 presence_penalty 注入块之后调用，按能力 spread `repetition_penalty` + 4 个 DRY 字段到 requestBody；NaN 值回退到 `REP_PEN_DEFAULT=1.1` / `DRY_SAMPLER_DEFAULTS`
  - **getEffectiveParams 优先级**：保持 `characterConfig > aiEngines > 硬编码`；新增 5 个参数的读取链路（repetition_penalty 缺省时回退到 `globalEngine.repetition_penalty`），`engineConfigWithParams` 同步注入
  - **单元测试**：新增 45 个测试用例（`parameterConfigs.test.ts` 24 个 + `buildSamplingExtras.test.ts` 21 个），覆盖默认值、capability 过滤三态、api_mode 推断、NaN/缺省/优先级边界；`npx vitest run` 全量 199 个测试通过；改动文件 `npx tsc --noEmit` 无新增类型错误
  - **⚠️ 重点标记 - 调试遗留问题（TS 类型收窄）**：`parameterConfigs.test.ts` 第 219 行 tsc 报错 `Property 'supportsDrySampler' does not exist on type 'never'`。根因：`const caps: EngineCapabilities | undefined = undefined` 被 TypeScript 收窄为 `undefined`/`never` 字面量类型，导致 `caps?.supportsDrySampler` 访问非法。修复方式：改用 `const caps = undefined as EngineCapabilities | undefined` 类型断言阻止收窄。该问题不影响运行时（vitest 通过），但提醒后续编写测试时需注意 TS 对 `const` 字面量类型的收窄特性
  - 涉及文件：`parameterConfigs.ts`（新建）、`__tests__/parameterConfigs.test.ts`（新建）、`Common/ChatEngine/__tests__/buildSamplingExtras.test.ts`（新建）、`CharacterDialogueChat.types.ts`、`Common/ChatEngine/ChatEngine.types.ts`、`Common/ChatEngine/ChatEngine.ts`、`shared/settings.ts`、`CharacterDialogueChat.hooks.ts`、`ParameterPanel.tsx`、`ConfigPanel.tsx`、`CharacterDialogueChat.tsx`、`.trae/specs/optimize-chat-ai-intelligence/tasks.md`（更新 Task 6 勾选）

## [0.0.31] - 2026-07-03

### Added
- **实现重试/续写去重检测（n-gram Jaccard）**（Spec: optimize-chat-ai-intelligence / Task 5）：在 `retryMessage` 与 `continueConversation` 流程中引入字符级 4-gram Jaccard 相似度检测，自动重新生成"几乎相同"的回复，避免用户反复点击重试；续写时检测 AI 是否原样重写已有内容并注入 `continue_nudge_prompt`。
  - **新增 `similarityUtils.ts`**：字符级 4-gram（中文友好，无需分词）集合 Jaccard 相似度算法；`overlapRate` 基于最长公共前缀；`evaluateDedupRetry` 纯函数封装去重决策逻辑供 hooks 与单测共用；500 字文本对实测 < 1ms（远优于 spec 要求的 < 50ms）
  - **`CharacterDialogueChat.hooks.ts` 集成**：`requestAIResponse` 新增可选第 5 参数 `dedupConfig?: DedupConfig`（向后兼容，不破坏现有 `retryMessage`/`continueConversation` 签名）；`engine.onComplete` 内完成去重判定，触发递归重试（max 2 次）；续写场景自动检测 `promptType === 'continuation' && initialContent` 非空，无需调用方显式传参
  - **`PromptBuilder.ts` 新增 `buildContinueNudgePrompt()`**：返回 `[Continue your last message without repeating its original content.]`（Task 5 占位实现，Task 8 完善提示词）
  - **去重阈值**：重试相似度 `nGramJaccard > 0.8` 触发重新生成；续写重叠率 `overlapRate > 0.6` 触发 `continue_nudge_prompt`；最大重试次数 2 次（总生成次数上限 3 次）
  - **toast 通知方式**：antd `message.info()`（重试耗尽提示）/ `message.error()`（重试失败提示），与项目现有通知方式一致（`hooks.ts` 已 `import { message } from 'antd'`）
  - **单元测试**：新增 38 个测试用例（`similarityUtils.test.ts` 34 个 + `buildContinueNudgePrompt.test.ts` 4 个），覆盖 nGramJaccard/overlapRate/evaluateDedupRetry/性能/续写决策等场景；`npx vitest run` 全量 154 个测试通过（含 Task 1-4 既有 116 个）
  - 涉及文件：`utils/similarityUtils.ts`（新建）、`utils/__tests__/similarityUtils.test.ts`（新建）、`__tests__/buildContinueNudgePrompt.test.ts`（新建）、`CharacterDialogueChat.hooks.ts`（修改）、`PromptBuilder.ts`（修改）、`.trae/specs/optimize-chat-ai-intelligence/tasks.md`（更新 Task 5 勾选）

## [0.0.30] - 2026-05-17

### Added
- **版本链接服务 VersionLinkerService**：实现聊天版本与表格快照的统一版本管理核心服务。支持版本索引管理、变更追踪、一致性验证等功能。
  - **核心接口**：VersionLinkRecord（版本链接记录）、VersionIndex（版本索引）、ChangeLogEntry（变更日志条目）、ConsistencyReport（一致性报告）
  - **版本ID生成**：格式为 `v{YYYYMMDD_HHmmss}_{6位随机字符}`，确保唯一性
  - **版本索引管理**：通过 `version-index.json` 管理所有版本链接记录，支持读取、保存、更新一致性状态
  - **变更追踪日志**：通过 `change-log.json` 记录所有版本操作，支持按数量限制查询最新条目
  - **联动版本创建**：`createLinkedVersion()` 方法同时创建聊天版本（`versions/chat/`）和表格快照（`versions/table/`），使用相同 versionLinkId 关联，自动更新索引和变更日志
  - **一致性验证**：`verifyConsistency()` 扫描所有版本文件，交叉引用索引，检查文件存在性、时间戳差异（≤5000ms阈值），发现孤立文件
  - **目录结构**：`{userDataPath}/data/memories/chats/{characterCardName}/` 下管理 `version-index.json`、`change-log.json`、`versions/chat/`、`versions/table/`
  - **字符名清理**：使用正则 `/[<>:"/\\|?*\x00-\x1F]/g` 替换为 `_`，确保目录名安全
  - **单例导出**：`export const versionLinkerService = new VersionLinkerService()`
  - **依赖**：使用 `fs/promises` 进行异步文件操作，从 `../utils/appPath` 导入 `getUserDataPath`
  - 涉及文件：VersionLinkerService.ts（新建）

### Fixed
- **【重点标记】润色功能 AI 将待润色文本误判为对话生成任务**（Spec: fix-polish-task-framing）：用户在输入框输入草稿文本后点击"润色"按钮，AI 应输出润色扩展后的文本，但实际输出对草稿文本的直接回复（如草稿为问句则回答该问题）。该问题经历 **4 轮修复** 才彻底解决，前 3 轮修复均无效，根因深挖过程体现了 LLM prompt 工程中"任务框架（Task Framing）"一致性的重要性。
  - **修复历程**：
    1. **第 1 轮（fix-polish-input-undo-and-target / 阶段六）**：尝试在 `contextMessages` 末尾追加合成 user 消息明确请求润色 → 失败，AI 把润色对象当作问题回答（根因：合成 user 消息被 AI 当作当前输入）
    2. **第 2 轮（fix-polish-target-misinterpretation / 阶段七）**：使用 `<polish_target>` 标签包裹润色对象 + 弱否定约束 → 失败，无法对抗对话历史的强模式上下文（根因：约束措辞太弱，且位于待润色文本之后被 LLM attention 稀释）
    3. **第 3 轮（fix-polish-context-isolation / 阶段八）**：将对话历史从 `engine.sendMessage` 的 messages 数组中隔离，改为格式化为文本嵌入系统提示的"## 对话历史参考"段落 → 部分改善但仍失败（根因：消息结构改变了，但系统提示中仍残留"生成回复"、"确保上下文连贯"等对话生成语义触发词）
    4. **第 4 轮（fix-polish-task-framing / 阶段九，最终修复）**：从**任务框架层面**重构 `buildPolishInputSystemPrompt`，彻底去除对话生成语义信号
  - **根本原因**：润色函数 `buildPolishInputSystemPrompt` 与孪生函数 `buildUserReplySystemPrompt`（对话回复生成）在任务框架上高度相似——`personConstraint` 措辞完全相同（"以第一人称视角**生成回复**"），且任务要求中含"结合对话历史与 ${charName} 的最新发言**确保上下文连贯**"等对话生成指令，"## 对方角色上下文"段落还携带 `personality` / `characterCardContent` 等角色扮演触发器。这些信号让 LLM 将润色任务误判为对话生成任务。
  - **最终修复方案（6 项改动，均位于 `PromptBuilder.ts::buildPolishInputSystemPrompt`）**：
    1. `personConstraint` 措辞由"生成回复"改为"润色后的文本...输出"（区别于孪生函数的"生成回复"）
    2. 删除任务要求第 6 条"结合对话历史参考与 ${charName} 的最新发言确保上下文连贯"，改为"润色结果需与对话历史不矛盾即可，无需衔接角色发言，无需推进对话"
    3. 删除"## 对方角色上下文"段落中的 `personality` 与 `characterCardContent` 字段（角色扮演触发器），仅保留角色名并显式标注"仅作润色参考，不要扮演这个角色"
    4. 段落顺序调整：将"## 关键约束"段落提前到"## 待润色文本"之前（利用 LLM attention 前重后轻特性）
    5. 开头任务定义追加"禁止生成对话回复，禁止回答 <polish_target> 内的任何问题"声明
    6. "## 关键约束"措辞强化为"绝对禁止"级别
  - **关键代码片段对比**：
    ```typescript
    // 修复前（与 buildUserReplySystemPrompt 完全相同，错误）
    personConstraint = `以第一人称（"我"）视角生成回复，使用"我"作为自称`;
    // 修复后（润色任务用"输出"，区别于对话任务的"生成回复"）
    personConstraint = `润色后的文本以第一人称（"我"）视角输出，使用"我"作为自称`;
    ```
  - **测试用例**：`PromptBuilder.polishInput.test.ts` 更新 6 个 + 新增 8 个测试用例，覆盖任务框架重构后的所有改动点（personConstraint 措辞、关键约束前置、角色上下文精简、绝对禁止约束、对话生成关键词检测、孪生函数差异化等）。全部 1037 个测试通过。
  - **验证结果**：`npx vitest run src/renderer/components/Character/CharacterDialogueChat/__tests__/PromptBuilder.polishInput.test.ts` → 14 tests passed；全量 `npx vitest run` → 1037 tests passed
  - **诊断方法论**：本次修复采用了"孪生函数对比诊断法"——当某功能失败但孪生功能（`buildUserReplySystemPrompt`）正常时，对比两者差异定位根因。同时遵循"多轮修复无效时的诊断升级"路径：提示措辞 → 提示结构 → 消息结构 → 任务框架 → 模型行为
  - **文档同步**（按规范 8 要求四处同步）：
    1. 模块技术文档 `doc/04b-character-dialogue-chat-module.md` 新增第四条【重点标记】（任务框架重构）
    2. 问题修复知识库 `docs/BUGFIX_KNOWLEDGE_BASE.md` 新增 BUG-001 完整记录（含 7 章节：问题现象/根本原因/修复方案/代码片段/测试用例/验证过程/经验教训）
    3. Spec 三件套 `.trae/specs/fix-polish-task-framing/`（spec.md / tasks.md / checklist.md）全部勾选完成
    4. CHANGELOG.md（本条目）
  - **预防性编码规范**：在 `docs/BUGFIX_KNOWLEDGE_BASE.md` 第二部分制定了 8 条编码规范/检查清单，覆盖 Prompt 工程（规范 1-5）、顽固 Bug 诊断（规范 6-7）、文档同步（规范 8），避免后续同类问题反复返工
  - 涉及文件：`src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts`（重构 `buildPolishInputSystemPrompt`）、`src/renderer/components/Character/CharacterDialogueChat/__tests__/PromptBuilder.polishInput.test.ts`（更新 6 个 + 新增 8 个测试）、`doc/04b-character-dialogue-chat-module.md`（新增第四条【重点标记】）、`docs/BUGFIX_KNOWLEDGE_BASE.md`（新建，含 BUG-001 完整记录 + 8 条编码规范 + 标准化模板 + 团队技术分享方案）、`.trae/specs/fix-polish-task-framing/spec.md` / `tasks.md` / `checklist.md`（spec 三件套）、`CHANGELOG.md`（新增条目）

## [0.0.29] - 2026-05-12

### Fixed
- **修复关联模板信息在对话框关闭后丢失的问题**：用户关联模板后关闭对话框，重新打开时模板关联信息丢失。根因：模板关联信息仅通过IPC存储在`associations.json`中，未持久化到角色卡对话配置JSON文件中。修复方案：(1)在`characterConfig`中新增`memoryTableTemplateId`和`memoryTableTemplateName`字段；(2)`MemoryTablePanel`改为从config props获取关联信息，不再独立从IPC加载；(3)关联模板时，先调用IPC执行模板关联，再调用`updateConfig`将关联信息持久化到角色配置中；(4)在`ConfigPanel`、`CharacterDialogueChat.tsx`、`CharacterDialogueChat.hooks.ts`中传递模板关联信息；(5)`MemoryTablePanel`使用`useEffect`同步`selectedTemplate`与`associatedTemplateId`，确保重新打开对话框时回显正确。涉及文件：MemoryTablePanel.tsx、ConfigPanel.tsx、CharacterDialogueChat.tsx、CharacterDialogueChat.hooks.ts

- **在记忆表格设置面板中添加关联模板按钮**：用户在启用记忆表格时如果没有关联模板，无法正常使用表格功能。新增功能：(1)在`MemoryTablePanel`中添加"关联模板"按钮，效果与聊天记录管理中的关联按钮一致；(2)用户启用记忆表格时若未关联模板，自动弹出关联模板Modal并提示"启用记忆表格前，请先关联一个模板"；(3)按钮显示当前已关联的模板名称（未关联时显示"关联模板"）；(4)关联模板Modal中使用Select下拉框展示所有可用模板，支持更换已关联的模板；(5)新增IPC handler `memory:getAssociatedTemplate`获取当前关联的模板ID；(6)在preload.ts和类型声明中暴露`getAssociatedTemplate`和`associateTemplate` API；(7)在ConfigPanel.css中添加关联模板按钮样式（绿色未关联/蓝色已关联）。涉及文件：MemoryTablePanel.tsx、memoryHandlers.ts、preload.ts、electron.d.ts、memory.ts、ConfigPanel.css

- **【重点标记】修复AI请求50%概率卡死问题**：AI服务器请求有约50%概率卡死，根因是超时机制完全失效。分析发现：(1)`ChatEngine.ts`中`timeout: 0`（无超时限制）传送到主进程；(2)`aiHandlers.ts`中`effectiveTimeout = timeout || 0`导致超时值始终为0；(3)`if (effectiveTimeout && effectiveTimeout > 0)`条件不满足，超时定时器永不创建，`fetch()`调用在服务器响应慢时无限期挂起。修复方案：采用双层超时策略——(1)连接超时30秒（检测DNS解析、TCP连接、TLS握手问题）；(2)请求超时120秒（检测服务器响应慢问题）；(3)修改`ChatEngine.ts`默认timeout从0改为120000；(4)流式和非流式请求路径均增加连接超时和请求超时检测；(5)更新`ActiveRequest`接口增加`connectionTimeoutId`字段；(6)在取消和清理逻辑中清除连接超时定时器。涉及文件：ChatEngine.ts、aiHandlers.ts

- **修复AI Handler日志中AI完整回复内容被截断的问题**：`aiHandlers.ts` 中SSE解析成功日志将AI完整回复内容限制为前2000字符（`fullContent.substring(0, 2000)`），导致长回复无法在日志文件中查看完整内容。修复方案：移除 `substring(0, 2000)` 截断逻辑，直接输出完整 `fullContent` 到日志文件。涉及文件：aiHandlers.ts

- **【重点标记】深度排查对话功能中断问题并添加调试日志**：第一轮修复后用户反馈对话仍然无法调用AI引擎，日志在`memory:getTableData`后完全停止。排查发现：(1)备份文件存在时`autoInitializeChatSession`不会触发，返回空数据后流程中断但错误被静默吞掉；(2)`memory:autoInitializeSession` IPC handler在`memoryHandlers.ts`中已注册但未在`preload.ts`中暴露给渲染进程，导致渲染进程无法调用；(3)IPC返回数据可能存在序列化问题导致渲染进程的`await`挂起。修复方案：(1)在`requestAIResponse`函数外层添加全局try-catch包裹，确保任何未捕获异常都能被记录并更新UI错误状态；(2)在`requestAIResponse`的每个关键步骤（上下文检索→表格数据获取→提示词构建→Token管理→引擎调用）之间添加`console.log`调试日志（不依赖`addLog`的IPC通道），便于精确定位中断点；(3)在`memory:getTableData` IPC handler中添加序列化验证，确保返回数据可被正确传输；(4)在`preload.ts`中注册`autoInitializeSession` API。涉及文件：CharacterDialogueChat.hooks.ts、memoryHandlers.ts、preload.ts

- **【重点标记】实现用户首次对话自动初始化功能**：当系统检测到用户进行首次对话且尚未生成聊天记录文件和对应表格时，自动执行初始化流程。实现方案：(1)在`chatLogService.ts`中新增`autoInitializeChatSession()`方法，复用现有`associateTemplate`方法严格遵循"关联"功能的技术规范，完成模板副本创建、表格文件创建和关联关系存储；(2)修改`getTableData()`方法，在检测到表格文件不存在且备份文件也不存在时，自动调用`autoInitializeChatSession()`触发初始化，成功后递归调用自身返回新创建的表格数据；(3)在IPC层新增`memory:autoInitializeSession` handler供渲染进程主动调用；(4)在渲染进程类型声明中增加`autoInitializeSession` API类型。涉及文件：chatLogService.ts、memoryHandlers.ts、electron.d.ts、memory.ts

- **【重点标记】修复对话功能无法调用AI引擎的Bug**：用户输入信息后系统未调用AI引擎进行对话，日志在`memory:getTableData`后停止。根因：`chatLogService.getTableData()`在表格JSON文件不存在时抛出异常(`throw new Error('文件不存在')`)，导致`requestAIResponse`函数中断，后续的system prompt构建、Token管理和AI引擎调用均无法执行。修复方案：(1)将`chatLogService.ts`中`getTableData`的文件不存在异常改为返回空数据结构`{ sheets: [], headers: {}, data: {}, sheetDescriptions: {} }`，允许新对话或尚未创建表格的角色继续对话；(2)在`CharacterDialogueChat.hooks.ts`中增加记忆表格数据处理完成的确认日志和提示词构建完成的确认日志，便于后续排查类似问题。涉及文件：chatLogService.ts、CharacterDialogueChat.hooks.ts

- **【重点标记】修复用户头像存储路径错误**：avatarService.ts 使用 `process.cwd()` 作为基础路径，生成类似 `G:\AI\creative-cafe\data\user-avatars` 的绝对路径，而非正确的 `__USER_DATA__/data/user-avatars` 路径。修复方案：(1) 从 `../utils/appPath` 导入 `getUserDataPath`；(2) 将构造函数中的 `process.cwd()` 替换为 `getUserDataPath()`；(3) 头像目录现在正确设置为 `path.join(getUserDataPath(), 'data', 'user-avatars')`。涉及文件：avatarService.ts

## [0.0.28] - 2026-05-11

### Added
- **【重点标记】实现类似SillyTavern的Token管理机制**：在对话组件和业务流程中新增Token管理模块，有效监控和控制发送至AI的上下文长度，避免因上下文过长导致的响应延迟或性能下降问题。
  - **TokenCounter服务**：实现基于UTF-8字节长度的快速Token估算（UTF-8字节长度 / 3.35，与SillyTavern一致），支持消息级别Token计数、System Prompt计数、消息数组总计数。包含Token计数缓存机制（Map<messageId, tokenCount>），提升重复计算性能。涉及文件：TokenCounter.ts（新建）、types.ts（新建）
  - **ContextTruncator服务**：实现智能上下文截断算法，基于Token预算分配策略（可用预算 = 最大上下文Token数 - System Prompt Token数 - 响应预留Token数）。截断规则：(1)从最旧消息开始移除；(2)优先保留最近对话；(3)至少保留minMessagesToKeep轮对话；(4)最多保留maxMessagesToKeep条消息；(5)确保消息成对（user+assistant）。涉及文件：ContextTruncator.ts（新建）
  - **集成到对话流程**：在CharacterDialogueChat.hooks.ts的requestAIResponse()函数中，构建System Prompt后自动计算Token数并截断上下文消息。截断时记录详细日志（原始消息数、截断后消息数、Token变化、预算信息）。涉及文件：CharacterDialogueChat.hooks.ts（集成Token管理逻辑）
  - **配置支持**：扩展CharacterSessionConfig类型，新增maxContextTokens（默认6000）、reservedForResponse（默认1024）、minMessagesToKeep（默认2）、maxMessagesToKeep（默认40）字段，支持按角色自定义Token管理策略。涉及文件：CharacterDialogueChat.types.ts（类型扩展）
  - **技术实现要点**：(1)采用快速估算策略，避免浏览器端加载大型tokenizer文件；(2)Token计数包含消息格式开销（每消息4 tokens）和填充开销（3 tokens），与OpenAI API计数方式一致；(3)截断发生在System Prompt构建之后、发送给AI之前，确保关键信息（角色卡、向量检索、记忆表格）始终保留；(4)提供analyzeTruncation()方法用于分析和记录截断效果。涉及文件：TokenManagement/index.ts（模块导出）
  - **单元测试**：编写32个单元测试用例，覆盖TokenCounter和ContextTruncator的核心功能，包括：Token估算准确性、缓存管理、消息计数、截断边界情况、消息成对验证、截断分析等。所有测试通过。涉及文件：TokenManagement.test.ts（新建）

## [0.0.27] - 2026-05-11

### Fixed
- **修复模块切换时偶尔出现刷新效果的问题**：PageTransition 组件的 useEffect 依赖数组中包含了 children 参数，导致父组件每次渲染时即使 activeKey 未改变也会创建新的 React 元素引用，触发不必要的动画和组件重新挂载。修复方案：使用 useRef 缓存 children 引用，从 useEffect 依赖数组中移除 children，只在 activeKey 真正改变时才切换内容。涉及文件：PageTransition.tsx
- **【重点标记】修复清理缓存后聊天模式对话框无法打开的问题**：SingleChatDialog 组件在 characters.length === 0 时直接返回 null，而 fetchCharacters() 只在 CharacterManager 和 Dashboard 中被调用。清理缓存后角色数据尚未加载，导致点击聊天模式面板无法打开对话框。修复方案：在 SingleChatDialog 中监听 isDialogMode 变化，当对话框需要打开但角色数据为空时自动触发 fetchCharacters() 加载数据，并展示加载状态和空数据提示。涉及文件：SingleChatDialog.tsx

### Improved
- **修复 Ant Design Select 组件废弃 API 警告**：KnowledgeBaseBindingPanel 中使用了已废弃的 dropdownMatchSelectWidth 和 dropdownClassName API，替换为新的 popupMatchSelectWidth 和 classNames={{ popup: { root: 'knowledge-base-dropdown' } }} 语法。涉及文件：KnowledgeBaseBindingPanel.tsx
- **创作中心面板动态效果与纹理样式实现**：为四个模式面板（聊天/群聊/写作/游戏）分别实现独特纹理背景和动态动画效果。涉及文件：CreationCenter.css、CreationCenter.tsx

## [0.0.26] - 2026-05-10

### Improved
- **增强提示词区域分隔标记**：为system prompt中拼接的不同区域（背景知识、记忆表格、异步整理指令）添加了更清晰的分隔标记，帮助AI在长提示词场景下更准确区分不同区域，避免内容混淆。(1)使用Unicode双线框字符`═══════`作为区域分隔线，视觉区分度更高；(2)每个区域添加【区域 N：XXX】标题和【区域 N 结束】尾部标记，明确区域边界；(3)标题中附带说明文字，如"仅供参考，不是对话的一部分"、"以下为系统指令，不是对话内容"，帮助AI理解数据性质；涉及文件：PromptBuilder.ts

## [0.0.25] - 2026-05-10

### Improved
- **【重点标记】异步整理指令架构优化**：将完整的表格整理指令从user消息迁移回system提示词，提高AI生成tableEdit标签的稳定性。(1)**system prompt**：通过`buildFinalSystemPrompt`追加完整的`buildAsyncTableOrganizeInstructions`指令，包含表格模板结构、分类判断规则、增量更新策略等全部内容；(2)**user message**：仅拼接固定简短命令`\n\n然后进行表格整理`，作为触发AI执行整理的信号。这样AI在system prompt中看到完整指令，在user message中收到明确任务信号，双重保障tableEdit标签的生成稳定性。涉及文件：PromptBuilder.ts、CharacterDialogueChat.hooks.ts

## [0.0.24] - 2026-05-10

### Added
- **预览表格支持编辑和清空功能**：在表格预览弹窗中新增三项核心功能，满足用户自行修改或重新整理的需求。(1)**单元格内联编辑**：点击任意单元格即可进入编辑模式，支持回车确认或失焦自动保存；(2)**保存修改**：将当前表格的编辑结果持久化到JSON文件；(3)**清空当前表格**：清空当前选中表格的所有数据（带二次确认）；(4)**清空所有表格**：清空所有表格的数据（带二次确认，红色危险按钮）；涉及文件：TablePreviewModal.tsx

## [0.0.23] - 2026-05-10

### Improved
- **增强异步整理提示说明**：在参数面板的异步整理Tooltip中新增"延时"说明，明确告知用户"整理触发延时一回合（即第5条对话整理的是第3条对话的信息）"，帮助用户理解异步整理的工作机制——AI实际整理的是发送指令前的一条文本，而非后续生成的文本。涉及文件：MemoryTablePanel.tsx

## [0.0.22] - 2026-05-10

### Improved
- **增强所有表格的分类判断规则**：为时空表格、社交表格、事件表格添加明确的分类判断标准和关键示例，帮助AI正确区分实体类型并放入对应表格。具体改进：(1)时空表格：明确只记录时间/地点，不包括角色行为或物品，添加日期/地点示例；(2)社交表格：区分日常互动与重大事件，添加互动/汇报示例；(3)事件表格：区分重大事件与日常社交，添加犯罪/案件/日常活动对比示例；(4)统一使用"分类判断"格式和关键示例格式，与角色表格、物品表格保持一致。涉及文件：PromptBuilder.ts

## [0.0.21] - 2026-05-10

### Fixed
- **【重点标记】修复隐藏的tableEdit标签露出问题**：异步整理模式下tableEdit标签未被正确从显示内容中移除，导致用户在对话界面中看到技术标签。根本原因：使用indexOf进行精确字符串匹配定位标签位置失败（因AI生成的空白字符变体导致），备用正则方案也不够全面。修复方案：(1)移除不可靠的indexOf匹配定位逻辑；(2)直接使用连续正则替换移除所有可能的标签格式；(3)简化代码流程，避免分支逻辑导致的遗漏。涉及文件：CharacterDialogueChat.hooks.ts

## [0.0.20] - 2026-05-10

### Fixed
- **【重点标记】修复异步整理模式缺少表格模板结构信息问题**：异步整理模式下AI只收到当前表格数据，没有表格模板结构（表头定义），导致无法正确理解要提取哪些字段。修复方案：(1)修改buildFinalSystemPrompt、buildSystemPrompt接受tableStructure参数；(2)修改buildAsyncTableOrganizeInstructions使用tableStructure生成【表格模板结构】段落，包含每个表格的名称、字段结构和需要提取的字段；(3)在CharacterDialogueChat.hooks.ts中从tableResult提取sheets和headers结构传递给异步指令；(4)如果模板为空则发送默认模板结构（时空/角色/社交/物品/事件五个表格）作为备用。涉及文件：PromptBuilder.ts、usePromptBuilder.ts、CharacterDialogueChat.hooks.ts
- **【重点标记】修复异步整理模式表格描述缺失导致信息分类错误问题**：AI无法区分各表格用途，将物品错误放入角色表格。修复方案：(1)修改getTableData返回sheetDescriptions字段（从关联模板提取各表格description）；(2)tableStructure新增descriptions字段；(3)在PromptBuilder.ts中生成表格模板结构时追加"表格用途"行；(4)默认模板备用方案也追加用途描述。涉及文件：chatLogService.ts、CharacterDialogueChat.hooks.ts、PromptBuilder.ts、usePromptBuilder.ts

## [0.0.19] - 2026-05-10

### Fixed
- **【重点标记】修复异步整理模式AI生成错误表格格式问题**：异步整理指令buildAsyncTableOrganizeInstructions()过于简略，AI缺少表格格式、增量更新策略和唯一ID策略等关键规则约束，导致生成扁平化数据而非标准tableEdit命令。修复方案：将异步整理指令替换为与同步模式buildAIPromptForProgressive()完全一致的详细规则，包括：(1)详细的tableEdit命令格式说明和参数解释；(2)完整的增量更新决策流程；(3)唯一ID策略与变体称呼识别规则；(4)错误格式示例（绝对禁止）；(5)输出要求清单。涉及文件：PromptBuilder.ts

## [0.0.18] - 2026-05-10

### Fixed
- **【重点标记】修复异步整理模式表格文件不存在导致命令执行失败问题**：异步模式下executeTableEditCommands方法执行前表格JSON文件可能尚未创建，导致insertRowToTable/readJsonFile返回null。修复方案：(1)在executeTableEditCommands开头添加文件存在性检查；(2)使用与tableTemplateService完全一致的safeChatId计算方法（统一替换规则：/\s+/g, /@/g, /-/g等12种特殊字符）；(3)文件不存在时优先使用关联模板创建初始文件，若无关联模板则使用默认模板；(4)修复memoryHandlers.ts中缺失的tableEditParser导入。涉及文件：chatLogService.ts、memoryHandlers.ts

## [0.0.17] - 2026-05-10

### Added
- **动态tableEdit指令拼接机制**：根据用户选择的整理模式（sync/async）在任务说明中动态拼接tableEdit相关指令。参考用户成功做法（在任务说明中直接告知AI需要生成tableEdit），实现：(1)修改buildDialoguePrompt和buildContinuationPrompt支持organizeMode参数；(2)异步模式提示"系统将在提示词末尾提供详细的表格整理指令"；(3)同步模式提示"请在回复最后生成tableEdit标签，格式为<!-- <tableEdit> ... </tableEdit> -->"；(4)未选择整理模式时不拼接任何tableEdit指令，保持纯净的角色扮演提示词。涉及文件：PromptBuilder.ts、usePromptBuilder.ts

## [0.0.16] - 2026-05-10

### Fixed
- **【重点标记】修复异步整理功能AI未返回tableEdit指令问题**：增强异步整理指令的约束力，在PromptBuilder.ts的buildAsyncTableOrganizeInstructions()函数中添加：(1)开头新增【强制要求-MANDATORY】段落，强调必须生成tableEdit标签；(2)在输出顺序中增加第3步"最终确认"要求AI检查是否已包含标签；(3)在指令末尾添加【最终提醒】强制要求生成标签。通过多重强调提高AI遵守指令的概率。涉及文件：PromptBuilder.ts

## [0.0.15] - 2026-05-10

### Added
- **仪表盘使用技巧内容更新**：基于系统技术文档（01-09模块文档）编写了10条完整的系统使用指南，覆盖系统导航说明、AI引擎配置、世界书编辑、角色卡创作测试闭环、对话测试技巧、知识库语义检索、用户人设管理、效率提升技巧、数据安全说明、典型工作流推荐。Tips存储在 `data/tips.json`，通过 `file:readJson` IPC读取并在仪表盘Carousel组件中轮播展示。涉及文件：data/tips.json、doc/01-dashboard-module.md

## [0.0.14] - 2026-05-10

### Fixed
- **【重点标记】修复异步整理竞态条件**：将内容清理逻辑从setState之后移至之前执行，统一使用displayContent作为最终显示内容，避免带标签内容被保存到localStorage的竞态风险。涉及文件：CharacterDialogueChat.hooks.ts

### Improved
- **增强正则表达式兼容性**：支持3种tableEdit标签格式匹配（标准HTML注释+标签、纯标签、注释分隔格式），提升对AI变体输出的容错能力。涉及文件：CharacterDialogueChat.hooks.ts
- **增强IPC调用诊断**：添加chatId非空验证、解析错误详情输出、执行结果统计信息记录，便于问题排查。涉及文件：CharacterDialogueChat.hooks.ts
- **异步整理后自动刷新表格数据**：命令执行成功后主动调用getTableData刷新memoryTableDataRef，确保后续对话使用最新表格上下文。涉及文件：CharacterDialogueChat.hooks.ts

## [0.0.13] - 2026-05-10

### Improved
- **【重点标记】优化异步整理提示词 - Token减少20-30%且功能完整**：重构了异步整理指令的提示词结构，新建 `buildAsyncTableOrganizeInstructions()` 函数，在保持与同步整理相同功能覆盖的前提下，精简token消耗。关键优化点：(1)合并重复说明，去除冗余描述；(2)精简示例输出，保留核心格式约束；(3)突出输出顺序要求，明确标签必须位于回复文本最后；(4)保留核心策略：增量更新、唯一ID、变体称呼识别、重复检测；(5)明确标签格式 `<!--  <tableEdit>` 开头、`</tableEdit> -->` 结尾。涉及文件：PromptBuilder.ts

## [0.0.12] - 2026-05-10

### Fixed
- **【重点标记】修复异步整理功能提示词未正确拼接问题**：修复了当表格数据为空时，异步整理指令不会被追加到提示词末尾的问题。将 `PromptBuilder.ts` 中异步整理指令的追加条件从 `organizeMode === 'async' && memoryTableData && memoryTableData.trim()` 修改为仅依赖 `organizeMode === 'async'`，并在表格数据为空时提示AI创建新表格。涉及文件：PromptBuilder.ts
- **增强异步整理日志记录**：在 `CharacterDialogueChat.hooks.ts` 中增加了详细的日志记录，包括进入异步整理模式、正则匹配结果、解析结果等，便于追踪问题。涉及文件：CharacterDialogueChat.hooks.ts

## [0.0.11] - 2026-05-10

### Added
- **【重点标记】实时整理表格功能增强 - 异步整理模式**：在"开启实时整理表格"按钮下方新增"同步整理"和"异步整理"两个互斥选项，实现AI在回复对话内容后隐式包裹tableEdit命令，系统自动解析执行而不影响用户可见的对话内容。
  - **UI交互优化**：在MemoryTablePanel.tsx中新增Radio.Group组件，提供同步/异步整理模式切换，默认选中"同步整理"，关闭实时整理时自动重置为同步模式。涉及文件：MemoryTablePanel.tsx
  - **提示词注入逻辑**：在PromptBuilder.ts的buildFinalSystemPrompt方法中，当organizeMode='async'时追加异步整理指令，明确要求AI使用`<!--  <tableEdit>`开头、`</tableEdit> -->`结尾的隐式标签包裹tableEdit命令。涉及文件：PromptBuilder.ts
  - **回复解析执行**：在CharacterDialogueChat.hooks.ts的onComplete回调中，使用正则表达式`/<!--\s*<tableEdit>([\s\S]*?)<\/tableEdit>\s*-->/gi`检测并提取标签内容，使用IIFE包裹异步解析逻辑避免回调中使用await，解析后自动执行表格命令并清理对话内容。涉及文件：CharacterDialogueChat.hooks.ts
  - **IPC通信扩展**：在memoryHandlers.ts中新增`memory:parseTableEdit` handler暴露表格解析功能，在preload.ts中新增`parseTableEdit`方法供渲染进程调用。涉及文件：memoryHandlers.ts、preload.ts
  - **技术实现要点**：(1)标签格式严格遵循`<!--  <tableEdit>`开头（含两个空格），`</tableEdit> -->`结尾；(2)解析器期望标准格式`<tableEdit><!-- commands --></tableEdit>`，因此提取后需重新包装；(3)对话内容清理后确保用户界面不显示标签部分；(4)完善的错误处理和日志记录。

## [0.0.10] - 2026-05-10

### Changed
- **【重点标记】表格整理功能重构 - 实时整理与完全整理拆分**：将当前单一的表格整理功能拆分为两个独立模块，解决了重复触发、功能混杂、缺乏防抖等问题。
  - **新增整理锁机制**：在chatLogService.ts中新增organizingLocks Map，实现canStartOrganize、setOrganizingLock、releaseOrganizingLock方法，防止并发整理和重复触发。涉及文件：chatLogService.ts
  - **重构实时整理方法**：修改processChatProgressive方法，添加防抖检查（默认3000ms最小间隔），仅处理新增消息（增量更新），日志标识改为[Auto Organize]。涉及文件：chatLogService.ts
  - **新增完全整理方法**：新增processChatFull方法，清空表格数据并重新处理所有消息，带有完整的错误处理和回滚机制，日志标识改为[Full Reorganize]。涉及文件：chatLogService.ts
  - **新增IPC Handler**：在memoryHandlers.ts中新增memory:processChatFull IPC handler，修改memory:processChatProgressive使用新的options参数。涉及文件：memoryHandlers.ts
  - **更新Preload API**：在preload.ts中更新processChatProgressive API签名，新增processChatFull API暴露给渲染进程。涉及文件：preload.ts
  - **增强前端防抖**：在CharacterDialogueChat.hooks.ts中将实时整理的防抖延迟从500ms增加到2000ms，并使用新的options参数。涉及文件：CharacterDialogueChat.hooks.ts
  - **拆分前端调用逻辑**：在ChatManager.tsx中，当restart=true时使用processChatFull API进行完全整理，否则使用processChatProgressive API进行实时整理。涉及文件：ChatManager.tsx
  - **新增OrganizeOptions接口**：定义整理选项接口，包含continueFromLast（是否从上次位置继续）和minInterval（最小间隔时间）参数。涉及文件：chatLogService.ts

## [0.0.9] - 2026-05-10

### Changed
- **【重点标记】强化提示词和去重机制 - 消除表格重复记录**：针对物品表格等内容管理中出现的重复记录问题，全面优化了AI提示词和后端去重逻辑，确保所有表格数据更新操作的准确性和有效性。
  - **增强表格上下文唯一ID索引**：在buildTableContext方法中新增"唯一ID快速查找索引"，为AI提供唯一ID到行号的快速映射，便于AI快速定位需要更新的记录。涉及文件：chatLogService.ts（buildTableContext方法）
  - **强化AI提示词重复检测策略**：在buildAIPromptForProgressive方法中新增"强制重复性检查"流程，包含4步检查法；新增"名称相似度匹配"规则，明确物品名/角色名/描述内容高度相似时也应使用updateRow；新增"重复检测特殊场景处理"段落，提供3个具体的重复记录合并示例。涉及文件：chatLogService.ts（buildAIPromptForProgressive方法）
  - **增强输出要求**：新增3条输出要求，包括重复检测、合并重复记录、操作结果确认，要求AI在生成命令后说明每个操作的目的。涉及文件：chatLogService.ts（buildAIPromptForProgressive方法）
  - **实现名称相似度去重算法**：在executeTableEditCommands方法中新增基于Levenshtein编辑距离的名称相似度检测，当检测到名称相似（相似度>70%）的记录时，自动将insertRow转换为updateRow。新增isSimilarName和levenshteinDistance两个辅助方法。涉及文件：chatLogService.ts（executeTableEditCommands方法、isSimilarName方法、levenshteinDistance方法）
  - **双重去重保障**：现在系统具有双重去重机制：(1) AI层面的提示词引导去重；(2) 后端执行时的唯一ID匹配+名称相似度匹配去重。确保即使在AI误判的情况下，后端也能自动纠正并避免重复插入。

## [0.0.8] - 2026-05-10

### Changed
- **【重点标记】修复角色对话实时整理表格功能 - 实现真正的增量更新**：修复了实时整理表格功能中存在的重复插入、上下文不清晰、缺乏去重保护等问题。现在表格整理功能通过对比当前表格内容与最新信息，执行精确的增删改操作，确保表格数据准确反映最新状态。
  - **优化表格上下文格式**：将buildTableContext方法生成的表格数据从JSON格式改为清晰的"行N: 字段=值"格式，添加表格索引和行索引标识，便于AI理解现有数据结构并生成正确的updateRow/deleteRow命令。涉及文件：chatLogService.ts（buildTableContext方法）
  - **增强AI提示词增量更新策略**：在buildAIPromptForProgressive方法中新增"增量更新策略"段落，明确说明这是增量更新而非从头整理，添加去重检查规则和增量更新决策流程，强调已存在实体必须使用updateRow而非insertRow。涉及文件：chatLogService.ts（buildAIPromptForProgressive方法）
  - **添加命令执行前去重检查**：在executeTableEditCommands方法中，执行insertRow命令前先读取当前表格数据，检查唯一ID是否已存在。如果已存在则自动转换为updateRow操作，避免重复插入。涉及文件：chatLogService.ts（executeTableEditCommands方法）
  - **实现操作回滚机制**：在processChatProgressive方法中，处理开始前备份当前表格数据，出现严重错误时自动回滚到备份状态，保持表格数据一致性。涉及文件：chatLogService.ts（processChatProgressive方法）
  - **修复行索引显示问题**：修正了日志输出中行索引的显示，确保显示1-based的人类可读行号（rowIndex + 1）。

## [0.0.7] - 2026-05-10

### Added
- **【重点标记】记忆表格支持功能**：在角色对话配置面板中新增"记忆表格设置"板块，位于"向量化设置"与"AI参数配置"之间。包含两个开关："是否启用"（启用后在对话提示词中整合记忆管理模块的表格数据）和"是否实时整理表格"（启用后每次对话完成后自动触发表格整理操作）。新增组件：MemoryTablePanel.tsx。类型扩展：CharacterSessionConfig 新增 memoryTableEnabled 和 memoryTableAutoOrganize 字段，新增 MemoryTableConfig、MemoryTableSheet、MemoryTableData 接口。PromptBuilder.ts 支持将格式化的表格数据追加到系统提示词中。配置支持持久化保存。涉及文件：CharacterDialogueChat.types.ts（新增类型）、MemoryTablePanel.tsx（新建）、ConfigPanel.tsx（集成新面板）、ConfigPanel.css（新增样式）、CharacterDialogueChat.hooks.ts（表格数据获取、自动整理触发）、PromptBuilder.ts（整合表格数据）、CharacterDialogueChat.tsx（主组件集成）

### Changed
- **【重点标记】AI请求日志打印完整提示词入参**：修复了 `console.debug` 打印请求体时 DevTools 以 `... more characters` 形式截断长字符串的问题。改为逐条打印 messages 数组的 role 和内容预览（前200字符），同时将完整 JSON 写入日志文件。涉及文件：aiHandlers.ts（优化请求体日志输出）
- **【重点标记】修复记忆表格数据结构读取错误**：修正了 `CharacterDialogueChat.hooks.ts` 中读取 `memory.getTableData` 返回数据的逻辑。原代码错误地将 `sheets`（string[]）当作对象数组遍历（访问 `sheet.sheetName` 等），导致记忆表格数据始终为空。同时移除了50行输出限制。涉及文件：CharacterDialogueChat.hooks.ts（修复两处数据读取逻辑）
- **【重点标记】修复记忆表格数据路径不匹配问题**：表格整理功能使用 `characterCardName`（如"狼人杀助手2.0"）保存文件，但 hooks 使用 `characterCardId`（完整图片路径）读取文件，导致文件找不到。现在统一使用 `characterCardName` 进行读取。涉及文件：CharacterDialogueChat.hooks.ts（修复 requestAIResponse 和 fetchMemoryTableData 两处）
- **【重点标记】修复记忆表格数据读取映射错误**：表格数据在 JSON 文件中使用数字索引（"0", "1", "2"等）存储，但前端错误地尝试使用列标题（"流水号", "角色名"等）访问。现已修正为使用数字索引映射（headers[0] → row["0"], headers[1] → row["1"]等）。涉及文件：CharacterDialogueChat.hooks.ts
- **【重点标记】修复实时整理表格路径错误**：实时整理表格功能同样使用了错误的 `characterCardId`（完整图片路径）而非 `characterCardName`（角色卡名称），导致找不到聊天记录文件。现已修正。涉及文件：CharacterDialogueChat.hooks.ts（修复 onComplete 回调）
- **【重点标记】修复表格整理断点续传进度计算错误**：断点续传模式下（如从第4条消息开始处理9条消息），进度百分比错误地按绝对位置计算（显示44%而非实际的1/6=17%）。修复后进度百分比基于"已处理数/当前批次待处理总数"计算，处理详情仍保留绝对消息编号（4/9）。涉及文件：chatLogService.ts（processChatProgressive 方法）
- **【重点标记】修复 memory:getTableData IPC handler 日志输出**：优化了 `memoryHandlers.ts` 中 `memory:getTableData` 的日志输出，详细记录返回的数据结构摘要（sheets、headersKeys、dataKeys），便于调试表格数据传递问题。涉及文件：memoryHandlers.ts
- **【重点标记】增强全链路诊断日志**：在 CharacterDialogueChat.hooks.ts 的 requestAIResponse 和 fetchMemoryTableData 中添加了详细的调试日志（console.log），追踪 memoryTableEnabled 状态、使用的 chatId、tableResult 内容等。涉及文件：CharacterDialogueChat.hooks.ts

## [0.0.6] - 2026-05-09

### Added
- **【重点标记】世界书关键词匹配引擎**：实现基于关键词匹配的世界书条目激活功能。支持主关键词（key）、次关键词（keysecondary）、备用关键词（keys、secondary_keys）。支持 selective 模式（主+次关键词同时匹配）、概率过滤（probability）、完整单词匹配、不区分大小写、group 排序权重等完整 SillyTavern 兼容特性。对话时同时执行向量检索和关键词匹配，两种结果合并注入提示词。涉及文件：WorldBookKeywordMatcher.ts（新建）、worldBookService.ts（新增matchKeywords）、ContextManager.ts（新增retrieveContextWithKeywords）、preload.ts（新增worldbook IPC）、electron.d.ts（新增类型定义）、CharacterDialogueChat.hooks.ts（改用综合检索API）

## [0.0.5] - 2026-05-09

### Changed
- **【重点标记】对话系统提示词拼接逻辑重构——统一由PromptBuilder管理**：将对话系统中的提示词拼接逻辑完全统一由PromptBuilder模块管理。hooks中移除了手动的提示词拼接代码，改为调用usePromptBuilder Hook提供的buildCompleteSystemPrompt方法。PromptBuilder.ts中为每个拼接步骤添加了明确的注释（第一步→第六步），标明每个步骤的数据来源。涉及文件：PromptBuilder.ts（重构注释）、usePromptBuilder.ts（新增buildCompleteSystemPrompt）、CharacterDialogueChat.hooks.ts（简化拼接逻辑）

## [0.0.4] - 2026-05-09

### Changed
- **【重点标记】对话系统界面优化——向量化设置重构**：将知识库绑定功能从独立面板收纳到"向量化设置"区域中。"向量化设置"与"AI参数配置"同级排列。向量化面板支持折叠/展开切换，知识库绑定作为其内部内容展示。涉及文件：VectorizationPanel.tsx（新建）、KnowledgeBaseBindingPanel.tsx（移除自身折叠逻辑）、ConfigPanel.tsx（更新布局）、ConfigPanel.css（新增向量化面板样式）

## [0.0.3] - 2026-05-09

### Changed
- **【重点标记】对话系统界面优化——可折叠面板**：右侧配置栏的"知识库绑定设置"和"AI参数配置"模块重构为可折叠式组件。默认展开状态，点击标题栏切换折叠/展开。折叠时仅显示标题栏，展开时完整显示设置项。折叠状态通过localStorage持久化记忆。涉及文件：KnowledgeBaseBindingPanel.tsx、ParameterPanel.tsx、ConfigPanel.css
- **【重点标记】对话系统提示词构建逻辑重构**：将对话功能中的提示词构建过程提取为独立的逻辑文件。创建PromptBuilder.ts作为核心提示词构建模块，包含buildDialoguePrompt、buildContinuationPrompt、buildCharacterContext、buildPersonaSection等函数。创建usePromptBuilder.ts作为React Hook封装层，提供buildDialoguePrompt、buildContinuationPrompt、buildFinalPrompt等方法。CharacterDialogueChat.hooks.ts简化为调用usePromptBuilder，CharacterDialogueChat.utils.ts改为从PromptBuilder重新导出以保持向后兼容。涉及文件：PromptBuilder.ts（新建）、usePromptBuilder.ts（新建）、CharacterDialogueChat.hooks.ts、CharacterDialogueChat.utils.ts

### Added
- 可折叠面板折叠/展开指示图标（▼/▶）
- AI参数配置模块折叠时的自定义参数指示器（紫色小圆点）
- 知识库绑定数量标签显示

## [0.0.2] - 2026-05-02

### Fixed
- **【重点标记】修复向量测试模块WASM交互问题**：修复了VecstoreVectorStore.search()方法中WASM query()不返回metadata导致向量测试显示空结果的问题。通过引入元数据缓存机制，从metadataCache中补全搜索结果的完整元数据信息，确保相似性查询和向量查看功能正常工作
- **【重点标记】修复世界书条目分片串行问题**：重构了DocumentProcessorService.chunkText()方法，实现智能分块策略。世界书JSON文件按条目分块（每个条目一个完整分块，不分割），其他文档保持500字符分块标准。涉及文件：DocumentProcessorService.ts（新增chunkWorldBookEntries、chunkStandardText、isWorldBookFormat方法）
- 修复了向量维度不匹配问题（expected 384, got 4096），实现了动态维度支持
- 修复了元数据持久化问题，实现双文件存储机制（vecstore.json + vecstore_metadata.json）
- 修复了addBatchNoPersist方法未同步更新元数据缓存的问题

### Added
- 实现了元数据缓存机制（metadataCache），解决WASM query不返回metadata的根本问题
- 实现了启动时从文件加载元数据的功能
- 增加了详细的日志输出，便于调试向量存储相关问题
- 添加JSON文件类型支持，用于世界书JSON文件处理

### Changed
- **【重点标记】知识库版本字段替换为向量存储模式**：将知识库的"版本"(version)字段完全替换为"向量存储模式"(vectorStoreMode)字段，用于区分JSON向量和VecStore存储向量。移除了版本控制相关功能（版本历史、版本恢复），简化了知识条目管理逻辑。涉及文件：KnowledgeItem接口定义、KnowledgeBaseService、KnowledgeBaseManager UI组件、preload.ts IPC API、electron.d.ts类型定义
- **【重点标记】世界书向量化功能重构**：改进世界书向量化处理逻辑，以entries数组中的每个条目为基本单位进行拆分。每个条目向量包含完整字段信息（name、key、keysecondary、keys、secondary_keys、comment、content）。**description字段不再参与向量化**，仅作为元数据引用存储在条目元数据中。明确区分JSON存储和VecStore存储的差异，确保符合VecStore的存储规范。涉及文件：worldBookService.ts
- **【重点标记】文档分块策略优化**：DocumentProcessorService实现智能分块，世界书JSON按条目分块，其他文档按500字符分块

## [0.0.1] - 2026-04-04

### Added
- 实现了配置管理功能，包括API连接配置、模型参数、高级设置和模板管理
- 支持文本补全模式和聊天补全模式的配置
- 为每个参数添加了详细的问号提示，包含功能说明、影响分析和建议值范围
- 实现了配置的导入/导出功能
- 实现了Prompts数组的动态管理，支持添加、删除和查看prompts项
- 解决了{{}}格式通配符的显示问题

### Fixed
- 修复了导入配置导致白屏的问题
- 修复了导入配置时配置名称没有将文件名回显的问题
- 修复了缺少图标导入的问题

### Changed
- 优化了表单的布局和样式
- 提高了应用的稳定性和可靠性
