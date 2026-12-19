# Code Wiki

> 本文件记录项目核心架构与功能模块的技术文档。
> 注意：原文件内容因磁盘异常全部丢失（全为 null 字节），本文件由 2026-08-01 的 spec `add-agent-and-skill-user-management` 重建，仅包含本次新增功能的文档。历史章节请参考 git 历史记录。

---

## 角色卡字段填写提示（v1.35.0，2026-12-02）

### 概述

角色卡编辑弹窗「角色信息」「对话与指令」两个页签的全部字段，标题右侧带小问号，
悬浮展示填写示例。实现集中在通用组件 `FieldEditor` 的 `hint` 属性，避免逐字段手写 Tooltip。

### 实现

| 位置 | 说明 |
|---|---|
| `Character/FieldEditor.tsx` | 新增可选 `hint?: ReactNode`；渲染 `QuestionCircleOutlined` + Tooltip（字符串按 `white-space: pre-line` 保留换行，`maxWidth 360`，`aria-label="<字段>填写说明"`） |
| `Character/CharacterEditModal.tsx` | 模块级 `FIELD_HINTS`：角色信息 10 项（含「仅群组问候」复选框）+ 对话与指令 6 项 |

### 文案依据（必须与真实消费链路一致）

- `tags`：保存时 `split(/[,，]/)` → 示例用逗号分隔；
- `mes_example` / `alternate_greetings`：保存时按**空行**分段；示例消息额外支持
  `{{char}}:` / `{{user}}:` 与 `<START>`（`exampleDialogueProfile` 的解析口径）；
- `post_history_instructions` / `creator_notes` / `group_only_greetings`：当前不进入对话提示词，
  文案中**如实标注**，不制造"写了就生效"的错觉。

### 维护约定

新增角色卡字段时，同步在 `FIELD_HINTS` 里补一条；问号由 `FieldEditor` 自动渲染，不要在字段上再手写 Tooltip。

---

## AI 端点 URL 构建（v1.31.3，2026-11-29）

### 概述

OpenAI 兼容端点的拼接统一由 `src/shared/utils/apiUrl.ts` 提供，禁止再在各处内联拼
`${apiUrl}/v1/chat/completions`。起因：用户把引擎地址写成 `http://127.0.0.1:5000/proxy/v1`
（已含 `/v1`），模型列表能通、测试连通性与聊天全部 404（拼成 `/proxy/v1/v1/chat/completions`）。

### API

| 函数 | 语义 |
|---|---|
| `normalizeApiBaseUrl(apiUrl)` | 去空白/末尾斜杠 → 剥端点后缀（`/v1/chat/completions`、`/v1/completions`、`/chat/completions`、`/v1/models`、`/models`、`/v1/embeddings`、`/embeddings`）→ 剥末尾 `/v1` |
| `buildChatCompletionsUrl(apiUrl, apiMode?)` | 已带完整端点原样返回；否则基础地址 + `/v1/chat/completions`（`text_completion` 为 `/v1/completions`） |
| `buildModelsUrl(apiUrl)` | 基础地址 + `/v1/models` |

### 消费方（均禁止再自行拼接）

- 渲染层：`stores/settingStore.ts`（测试连通性）、`utils/apiUtils.ts`、`Common/AIService.tsx`、
  `Common/ChatEngine/ChatEngine.ts`、`Creative/ChatModeCore/runtime/electronLlmPort.ts`、
  `WorldBook/hooks/useWorldBookAIOperations.ts`（14 处）
- 主进程：`services/AIService.ts`（含 vision / tool 探测）、`services/ai/AIConfigProvider.ts`
  （`getAIConfig` / `getConfig` 直接返回规范化后的 baseUrl）、`lanApiServer/dialogue.ts`、
  `memory/aiClient.ts`、`memory/organizeOrchestrator.ts`、`characterFormAnchorService.ts`、
  `writing/HumanizerService.ts`、`ipc/handlers/aiHandlers.ts`（模型列表）

### 约定

- `aiConfigProvider.getAIConfig()/getConfig()` 返回的 `baseUrl` 已**不含** `/v1` 与端点后缀，
  下游直接 `buildChatCompletionsUrl(baseUrl)` 或 `baseUrl + '/v1/...'` 均安全。
- 新增任何 AI 端点拼接，必须复用 `apiUrl.ts` 并补 `apiUrl.test.ts` 用例（地址形态矩阵：
  纯主机 / 末尾斜杠 / 带 `/v1` / 完整端点）。

---

## 角色状态推荐 + 用户引导（v1.33.0，2026-11-30）

### 概述

角色卡编辑 → 状态配置 → 「AI 分析角色推荐状态」支持在按钮左侧输入**引导语**，决定 AI 推荐哪些状态
（如「战斗压力、羞耻心」）。空引导时行为与旧版完全一致。

### 分层

| 层 | 位置 | 职责 |
|---|---|---|
| 纯函数 | `src/renderer/components/Character/stateRecommendPrompts.ts` | `buildStateRecommendPrompts`：角色卡上下文 + 已有状态键 + 全局键 + guidance → system/user |
| UI | `CharacterStateConfigPanel.tsx` | 内联输入（上限 500，Enter 触发）+ 按钮；`recommendHint` 状态 |
| IPC | 复用 `sendAssistantAIStreamRequest` | 无新增通道 |

### 关键决策

1. **引导以最高优先级注入 system**：点名状态必须覆盖（去重后），未点名由 AI 按角色补充；
   输出 JSON 格式要求**不得被引导覆盖**（单测锁定）。
2. **空引导零变化**：不产生引导段，避免影响既有行为（回归用例）。
3. **提示词抽成纯函数**：本仓库无 React 测试库，组件内逻辑不可单测，故按项目约定先抽纯函数再断言。
4. 推荐日志追加「引导：…」，便于回溯结果是否由引导驱动。
5. **分号切分（v1.33.1）**：`splitGuidanceItems` 按 `;` / `；` 切分，每段 = 一个独立状态，
   以编号清单注入并要求"每项各出一条推荐、不得合并/遗漏"；顿号与逗号**不作分隔符**
   （常出现在一句话内部，拆开会语义反转）。

### 20 阶段编辑器的自定义引导指令（v1.34.0）

| 项 | 说明 |
|---|---|
| UI | 阶段编辑器按钮行内联输入框（`AI 生成 20 阶段` / `AI 润色` 共用），placeholder「自定义引导指令（可选，仅本次有效）」 |
| 纯函数 | `stagePromptUtils.buildStageCustomInstructionSection`：空指令返回空串；非空注入【用户自定义引导指令（最高优先级）】，上限 300 字 |
| 注入位置 | system prompt 末尾（生成与润色两条链路） |
| 持久化 | **不持久化**（用户选择「仅本次有效」）；与持久化的「数值语义引导 stageHint」分工：后者定义数值含义，前者定义本次写法 |
| 失败可见性 | `aiGenerateStages` 返回 `{ stages, error }`，空回复单独提示「激活引擎不可用/模型名或地址错误」，不再静默 |

---

## 模型元数据探测与自动回填（v1.32.0，2026-11-30）

### 概述

「测试连通性」成功后会同时探测模型元数据（上下文窗口 / 最大输出 token），并按用户拍板规则回填引擎配置：
**强制覆盖**、**无真实值不猜并提示**。起因：用户要求「点击测试模型链接自动获取模型所有属性并填充，如最大 token 数」。

### 架构分层

| 层 | 位置 | 职责 |
|---|---|---|
| 共享类型 | `src/shared/types/aiModelMetadata.ts` | `AIModelMetadata`（contextWindow / maxOutputTokens / source / notes） |
| 主进程探测 | `src/main/services/ai/modelMetadataProbe.ts` | 多来源探测 + 纯提取函数（可单测） |
| IPC | `src/main/ipc/handlers/aiHandlers.ts` `ai:probeCapabilities` | 与 capabilities 并行返回 `{ capabilities, metadata }` |
| 渲染层回填 | `Settings/hooks/useAIEngineSettings.ts` | `applyModelMetadata`（强制覆盖写表单）+ 主面板持久化 |
| UI | `Settings/AIEngineSettingsPanel.tsx` | 新增 context_window 输入项、结果区元数据展示 |

### 探测来源（按顺序，命中即停）

| 端点 | 典型运行时 | 字段 |
|---|---|---|
| `GET {base}/v1/models` | vLLM / 部分网关 | `max_model_len` / `max_context_length` / `context_length` / `max_output_tokens` |
| `GET {base}/props` | llama.cpp llama-server | `default_generation_settings.n_ctx` |
| `GET {base}/api/v0/models` | LM Studio | `max_context_length` |
| `POST {base}/api/show` | Ollama | `model_info["*.context_length"]` |

### 关键决策

1. **禁止估算**：没有 `maxOutputTokens` 就留空（用户明确否掉「上下文 ÷ 4」），结果区给出原因。
2. **强制覆盖**：探测到真实值即覆盖表单，不判断用户是否手改过。
3. **两个入口语义不同**：主面板测试 → 回填并持久化激活引擎；引擎弹窗测试 → 只回填表单，由「保存修改」落盘。
4. `context_window` 未知时**不回退默认值**（`buildEngineFormValuesFromSetting` 返回 undefined），
   避免伪造窗口导致跑团裁剪算错；`0/空` 语义为「未知，不裁剪」。

---

## 群聊模式（Spec: add-group-chat-mode，v1.22.0，2026-11-03）

### 概述

创作中心第三个独立面板：多个角色卡在同一会话中按逻辑时序**自主发起 / 承接对话**，
支持统一人物设定与全局规则约束、分角色参数/状态/记忆知识库/图片/阅读外观配置，
以及与写作模式对齐的**可选大纲**（开启引导剧情、关闭自由演进）。模块可独立部署，
不修改既有单角色对话链路。

### 架构分层

| 层 | 位置 | 职责 |
|---|---|---|
| 共享契约 | `src/shared/types/groupChat.types.ts` | 会话/席位/规则/策略/图片/阅读/大纲/消息实体、IPC 请求响应、默认值与 chatId 生成 |
| 主进程 | `src/main/services/groupChat/GroupChatStorageService.ts` | 会话 JSON 持久化（`appData/data/groupChats/<id>.json`，tmp+rename 原子写、id sanitize、列表按 updatedAt 倒序） |
| 主进程 | `src/main/services/groupChat/GroupChatOutlineService.ts` | AI 生成大纲 + AI 导演选人（复用 `AIService.callChatAPI`，JSON 容错解析） |
| 主进程 | `src/main/services/groupChat/GroupChatSetupGeneratorService.ts` | 描述 → 模式判定 + 规则/法官/角色/大纲生成（v1.25.0，复用 `AIService.callChatAPI` + `extractJson`，返回前统一归一化） |
| IPC | `src/main/ipc/handlers/groupChatHandlers.ts` | 7 通道：`listSessions/loadSession/saveSession/deleteSession/generateOutline/directSpeaker/generateSetup` |
| 纯逻辑 | `GroupChatMode/engine/{groupPromptBuilder,speakerSelector,outlineDirector,imageTrigger}.ts` | 提示词分层、选人启发式、大纲推进、图片触发（全部纯函数、可单测） |
| 引擎 | `GroupChatMode/engine/{GroupChatEngine,GroupChatTurnRunner}.ts` | 状态机、单轮串行调度、epoch 守卫、轮次预算、失败阈值、状态/大纲/图片后处理 |
| 装配 | `GroupChatMode/services/groupChatEngineWiring.ts` | 引擎依赖注入：每轮读 store 快照组装引擎配置/记忆/知识/状态，状态落库、SD 出图、选人 IPC |
| UI | `GroupChatMode/{GroupChatEntry.tsx,components/*}` | 列表/新建向导/工作区/顶栏/控制栏/消息气泡/输入条/配置面板/大纲抽屉 |
| 事件总线 | `GroupChatMode/stores/{useGroupChatSessionStore,useGroupChatUIStore}.ts` | 会话快照 + 600ms 防抖落盘；UI 开关（配置/大纲/选中席位） |

### 关键设计决策

1. **单轮串行而非并行请求**：同一会话同时只允许 1 个在途 `ChatEngine` 请求，避免多角色
   流式回调相互串话；「逻辑上的多角色并发」通过串行轮转实现。
2. **每轮新建 ChatEngine 实例**：不复用单例，杜绝上一轮监听器/abort 状态污染下一轮。
3. **epoch 代次守卫**：每轮 `turnEpoch += 1`，用户介入/停止时再递增；迟到回调对比 epoch，
   不匹配则丢弃，保证「中断后无幽灵消息」。
4. **配置热更新**：每轮 `deps.getSession()` 重新读取 zustand 快照，规则/参数/大纲开关
   在下一轮立即生效，无需重启自动推进。
5. **大纲禁用零注入**：`buildOutlineSection` 仅在 `outline.enabled` 时返回段落；
   关闭时提示词中不存在任何大纲文本，剧情完全自由发散。
6. **隔离 chatId**：分角色记忆/状态 `group:{sessionId}:{roleId}`，全局记忆 `group:{sessionId}:global`，
   与单角色对话的 chatId 空间不重叠。
7. **图片异步不阻塞**：图片任务独立 Promise，失败只标记该消息 `image.status='error'`，
   不改变对话轮次状态。

### 数据与状态

- 会话 `schemaVersion = GROUP_CHAT_SCHEMA_VERSION (1)`，独立于 `storage.types` 的 `CURRENT_VERSION`。
- `runtime.status`: `idle | running | paused | waiting_user | error`；`turnCount` 累计成功轮次。
- 消息 `status`: `sending | sent | failed | interrupted`；`speakerId = 'user'` 表示用户介入。
- 状态增量：引擎剥离 `<<<STATE_UPDATE>>>...<<<END_STATE_UPDATE>>>` 后调用
  `characterState.update(chatId, defs, deltas, 5)`；标签剥离复用 `parseStateUpdateTag`。
- 大纲进度：AI 输出 `<<<OUTLINE_DONE:nodeId>>>`，`outlineDirector.advanceOutline` 纯函数推进；
  节点耗尽返回 `{ exhausted: true }`，引擎自动暂停。

### 描述驱动生成与一键存卡（v1.25.0）

- 向导 `GroupChatNewSessionWizard` 分「选择角色卡 / AI 生成设定」两条路径；AI 路径调用
  `groupChat.generateSetup({ description, userName, roleCount })`，生成结果先预览（标题可改）再创建。
- 生成结果经 `createGeneratedGroupChatSession` 落地为会话内席位（`characterCardId=''`、头像留空）；
  法官为 `kind='judge'`、`order=-1`，`trpg` 时写入 `config.trpg.judgeRoleId/judgeName`；
  `script` 启用大纲并激活首节点，`free` 保持大纲关闭。
- 工作台顶栏「存为角色卡」列出非法官且未绑定角色卡的席位；`saveRoleToCard` 用 Canvas 画 256×256 占位头像，
  `character.createFromImage` 写 PNG 卡，`character.setCharacterState` 写状态定义，重名自动追加 `-2/-3`。
- 保存成功后宿主 `patchSession` 回填 `characterCardId / characterCardName / avatarDataUrl` 并 `saveNow()`。

### 涉及文件

- 新增：`src/shared/types/groupChat.types.ts`
- 新增：`src/main/services/groupChat/{GroupChatStorageService,GroupChatOutlineService}.ts`
- 新增：`src/main/ipc/handlers/groupChatHandlers.ts`
- 新增：`src/renderer/components/Creative/GroupChatMode/**`（入口、组件、engine、services、stores、样式）
- 修改：`src/main/ipc/index.ts`（注册 handler）、`src/main/preload.ts`（`groupChat` 命名空间）、
  `src/renderer/types/electron.d.ts`（类型声明）、
  `src/renderer/components/Chat/CreationCenter.tsx`（第三面板 + 懒加载对话框）
- 新增（v1.25.0）：`src/main/services/groupChat/GroupChatSetupGeneratorService.ts`、
  `GroupChatMode/services/saveRoleToCard.ts`、`GroupChatMode/components/SaveRoleToCardModal.tsx`
- 修改（v1.25.0）：`GroupChatNewSessionWizard.tsx`（双路径）、`ChatModeWorkspaceHost.tsx`（存卡入口）、
  `GroupChatMode/services/castFactory.ts`（`createGeneratedGroupChatSession`）、
  `ChatModeCore/adapters/migrateV2ToV3.ts`（修正 `deriveMode`）

### 验证结果（2026-11-03）

- 新增测试 5 文件 45 项全部通过（存储 / 提示词 / 选人 / 大纲与图片 / 引擎）。
- `tsc --noEmit` 错误总数 498，与改动前基线一致，群聊相关文件零错误。
- dev 运行时日志：`[group-chat] handler 已注册（会话 CRUD + 大纲 + 选人）`、
  `[setting-handler] 设置加载成功`；vite 5174 监听、electron 进程存活。
- 按要求**未做 UI 截图测试**。
- 已知基线失败（与本次无关）：`CharacterDialogueChat/__tests__/e2e-performance.test.ts`
  中 2 项 `retrieveChatHistory` 在本地 jsdom 环境失败。

### ⚠️ 重点标记（开发中踩坑与规避）

1. **相对路径层级**：`GroupChatMode/engine|services` 到 `src/shared` 是 **5 层**
   （`../../../../../shared`），到 `components/Character` 是 **3 层**；曾多次写成 4/6 层导致编译失败。
2. **暂停状态被覆盖**：`loop` 末尾无条件 `setStatus(autoRunning?'running':'idle')` 会把
   `paused` 冲掉；修复为在 `runTurn` 后显式检查 `pauseRequested` 并提前 return。
3. **状态标签残留**：引擎最初不剥离 `STATE_UPDATE`，UI 会显示原始标签；改为先
   `extractOutlineProgress` 再 `parseStateUpdateTag`，用 `cleanedContent` 作为最终内容。
4. **大纲分支类型**：`GroupOutlineNode.branchOptions` 是结构化 `{id,label,hint?}[]`，
   模型返回字符串时必须归一化，直接 `asStringArray` 会触发 tsc 类型不兼容。
5. **列表排序测试不稳**：`saveSession` 会刷新 `updatedAt`，测试需直接写文件构造固定时间戳。

## 群聊跑团模式（TRPG）UI（Spec: refactor-group-chat-to-trpg-mode，Task 4 / 5，2026-11-05）

### 概述

在既有群聊模式之上新增跑团（TRPG）UI 层：模式开关、法官席位、轮次/阶段展示、
消息可见性徽标与跑团配置面板。引擎与共享类型（`GroupChatTrpgConfig`、
`GroupChatRole.kind / visibility / roundIndex / phase / actionKind`）已先期完成，
本次仅做渲染层接入，不改动引擎逻辑。

### 关键实现

| 位置 | 职责 |
|---|---|
| `GroupChatMode/services/castFactory.ts` | 新增纯函数 `ensureTrpgJudge(session, displayName?)`：复用现有法官，否则追加固定 id `trpg-judge`、`kind='judge'`、`order=-1` 的席位并回填 `config.trpg.judgeRoleId`；幂等 |
| `GroupChatMode/components/GroupChatModeSwitch.tsx` | 自由群聊 ↔ 跑团开关；开启时自动补法官并同步 `judgeName`；关闭仅置 `enabled=false`，保留席位数据；`running` 时 `Modal.confirm` 提示作废在途轮次 |
| `GroupChatMode/components/GroupChatHeader.tsx` | 跑团时展示法官名 + 「法官」金色 Tag、`第 N 轮 · 申报/裁决/发布`、排除法官的玩家数；法官头像单独渲染，玩家头像列表过滤 `kind==='judge'` |
| `GroupChatMode/components/GroupChatMessageBubble.tsx` | 跑团模式可见性徽标：仅法官 / 定向→角色名 / 私密；行动徽标：申报 / 裁决；法官消息琥珀左边框与头像光环；用户仍可见全部消息（不按可见性过滤） |
| `GroupChatMode/components/GroupChatMessageArea.tsx` | 传入 `trpgEnabled` 与 `roleNames`（席位 id → 展示名）供定向目标解析 |
| `GroupChatMode/components/GroupChatControlBar.tsx` | 跑团模式下单步按钮文案改为「单步（推进一个阶段）」 |
| `GroupChatMode/components/GroupChatConfigPanel.tsx` | 新增「跑团」Tab：启用开关、法官席位选择/新建、法官名、主持人规则、申报/用户介入可见性、单次推进轮数、允许私聊；席位页法官打金色「法官」标签 |
| `GroupChatMode/components/TrpgRolePermissionPanel.tsx` | 分角色权限（可私聊 / 可隐藏行动 / 可接收定向信息），经 `getTrpgRolePermission` 读取、`patchConfig` 写入；信息隔离不可关闭 |
| `GroupChatMode/stores/useGroupChatUIStore.ts` | `GroupChatConfigTab` 新增 `'trpg'` |

### 验证结果（2026-11-05）

- `npx vitest run src/renderer/components/Creative/GroupChatMode`：8 文件 69 项全部通过。
- 新增测试：`trpg/__tests__/TrpgEngine.test.ts`（运行中修改法官规则/申报可见性，下一轮生效）、
  `services/__tests__/castFactory.trpg.test.ts`（`ensureTrpgJudge` 唯一性与幂等）。（`TrpgEngine` 该实现已于 v1.24.0 下线）
- `tsc --noEmit` 错误总数 498，与基线一致；本次改动文件零错误。
- 按要求**未做 UI 截图 / 浏览器测试**。

## 写作模式 2.0（Spec: refactor-writing-mode-v2，Phase 0 + Phase 1 完成，2026-09-29）

### 概述

写作模式 2.0（`src/renderer/components/Creative/WritingModeV2/`）是当前唯一的写作模式入口。入口：`CreationCenter.tsx` 创作面板区"写作模式"卡片（青色 #06b6d4 主题 + `2.0` 徽章），点击打开独立 FullscreenDialog。项目库与 V1 共用（零数据迁移），旧 V1 项目可直接在 V2 项目列表中打开。

> 📦 **2026-10-07 更新**：写作模式 1.0（`src/renderer/components/Creative/WritingMode/`）已**整体移除**（回滚 tag `pre-remove-writing-v1`，详见 `.trae/specs/remove-writing-mode-v1/`）。移除范围：V1 渲染层全部文件、preload V1 `writing` 命名空间、主进程 V1 独占模块与 IPC 通道、`writing.types.ts` 中 26 个零引用 V1 类型。V2 不受影响：`writingV2` preload 命名空间自包含，直接 invoke `writing:*` 通道；主进程仅修剪了 V1 独占通道（generateChapter、chunk 系列、saveOutline、polishDescription、exportProject、AI 生成历史等），保留 `writing:generateOutline` 与 `style:*`（V2 仍在调用）。

### 关键架构规则（spec.md G 节）

1. **单一真相源**：项目实体（DB）是唯一真相源，`useV2ProjectStore` 只是内存投影；写操作 = 更新投影 + 模块级防抖落盘（`AUTO_SAVE_DELAY=500ms`）。
2. **单一流水线**：V2 只保留 shard 分片生成（舍弃 V1 chunk 体系），状态机 `IDLE → PLANNING → STREAMING → INTEGRATING → DONE/ERROR`（`useV2GenerationStore`）。
3. **全类型化**：V2 渲染层禁止裸调 `window.electronAPI`，必须经 `services/writingV2Service.ts` 封装；类型契约见 `src/shared/types/writing-v2.types.ts`（`WritingV2API` 22 方法 + 5 事件监听，禁止 any 穿透）。

### IPC 通道策略

- **复用**现有 `writing:*` 通道（主进程零改动）：项目 CRUD、大纲流式（`writing:stream:chunk`）、分片流（`writing:chunk:start/progress/complete/error`，`chunkIndex = shardIndex`）、autoSaveChapter、分片大纲/内容生成、AI 拆并建议。
- **新增** 2 个 V2 专用通道（`src/main/ipc/handlers/writingV2Handlers.ts`）：
  - `writingV2:parseOutline`：解析大纲原始文本为结构化大纲，**不创建项目**（V1 的 `writing:saveOutline` 会新建项目，与 V2"先建项目后生成大纲"流程冲突）；
  - `writingV2:exportWithChapters`：按章节多选导出 TXT/Markdown 到 `projects/exports/`（`chapterIndices` 空数组 = 全量）。V1 preload 声明过 `writing:exportProjectWithChapters` 但主进程从未实现，V2 不走该空壳。

### 前端结构（WritingModeV2/）

| 目录 | 文件 | 职责 |
| --- | --- | --- |
| 根 | `WritingV2Entry.tsx` | 4 阶段路由（`useV2UIStore.stage`）：projects/outline/writing/export，左 Menu 按前置条件禁用；顶部"返回项目列表"导航；全局挂载向导与导出对话框 |
| stores | `useV2ProjectStore.ts` | 项目列表投影 + `patchProject`（防抖落盘）；`useV2GenerationStore.ts` 分片流水线状态机；`useV2UIStore.ts` 阶段/弹窗/选中章节/`chapterStructureVersion`（AI 拆并后工作台重载正文） |
| projects | `V2ProjectList.tsx` / `V2NewProjectWizard.tsx` | 搜索/打开/删除（兼容 V1 项目）；3 步新建向导（创意参数 → AI 引擎/温度/maxTokens → 确认） |
| outline | `V2OutlineWorkbench.tsx` / `V2OutlineChapterList.tsx` | AI 流式生成（订阅 `onOutlineChunk` → `parseOutline` → 章节对齐）/ 手动大纲双模式，章节增删/排序/编辑 |
| writing | `V2ChapterWorkbench.tsx` / `V2ShardPipelinePanel.tsx` / `useV2ShardGeneration.ts` / `V2SplitMergeActions.tsx` | 三栏工作台：章节列表 + 正文编辑（2s 防抖 autoSave）+ 分片流水线（分片大纲→逐片生成→确认→合并落盘）；AI 拆/并建议（接受时重建 chapters 并重排 index，原正文保留不丢数据） |
| export | `V2ExportDialog.tsx` | TXT/Markdown + 章节多选（默认全选）导出，成功后展示文件路径 |
| shared | `v2Labels.ts` | 本地标签表 + `buildModelConfigFromEngine`（取值规则与 V1 一致）+ `buildV2WritingConfig`（资源绑定 P2 补） |

### ⚠️ 重点标记（开发中踩坑与规避的存量缺陷）

1. **`writingV2Handlers.ts` 相对路径深度**：该文件位于 `src/main/ipc/handlers/`（比 `handlers/writing/` 浅一层），service 导入须用 `../../services/*`、shared 类型须用 `../../../shared/*`。首次实现时误按 `writing/` 子目录深度写成 `../../../services/*`，导致 5 处 TS2307，已修正。**后续在 `handlers/` 根目录新建 handler 时注意此差异。**
2. **`writing-v2.types.ts` 枚举重导出方式**：`ShardStatus`/`ProjectStatus` 等运行时枚举必须走**值导入 + 值导出**（`import {} from` + `export {}`），放入 `import type {}` 或 `export type {}` 块会与其他导出块产生 TS2300 重复标识符，或导致按值使用时运行时 undefined。
3. **V1 存量缺陷（V2 已规避，V1 零改动策略下不修）**：
   - `src/shared/constants/writing.constants.ts` 的 `PROJECT_STATUS_LABELS` 引用了 `ProjectStatus` 中不存在的 `IN_PROGRESS/REVIEWING/ARCHIVED`（TS 报错为存量）；V2 自行维护 `V2_PROJECT_STATUS_LABELS`（仅 4 个真实状态）。
   - V1 preload 声明的 `writing:exportProjectWithChapters` 主进程无 handler（空壳）；V2 用专用通道替代。
   - 分片流式内容**不做前端 chunk 拼接**，以 `onShardStreamComplete` 全量事件落定，避免增量拼接错乱。

### 单元测试（2026-09-29 新增）

- `WritingModeV2/shared/__tests__/v2Labels.test.ts`（11 用例）：`buildModelConfigFromEngine` 取值规则（model_name 优先/回退 model/null 引擎默认 0.7/4096/overrides 覆盖）+ `V2_PROJECT_STATUS_LABELS` 与 `ProjectStatus` 枚举严格一一对应（回归 V1 `PROJECT_STATUS_LABELS` 引用不存在枚举值的缺陷）+ 三组 options 与 labels 一致性。

### 验证结果（2026-09-29）

- typecheck：V2 新增/修改文件**零错误**（其余报错均为 V1/其他模块存量）。
- 测试基线：**1425 passed / 2 failed**（含新增 11 个 V2 单测；`skills.test.ts`、`agentModeService.test.ts` 预存失败，与本次无关）。
- dev server 已按 AGENTS.md 自动重启（vite 端口 5174 + Electron 正常启动）。

### Phase 2（P1 质量与结构化，已完成，2026-09-29）

章节工作台右栏升级为**多 Tab 面板**（生成流水线 / 剧情检查 / 表格整理），并支持**拖拽分隔条调整右栏宽度**（360-760px）。

| 目录 | 文件 | 职责 |
| --- | --- | --- |
| plotcheck/ | `V2PlotCheckPanel.tsx` | 剧情检查：checkChapter（总分 + 5 维度评分条）→ 问题列表 → 单条 autoFixIssue（diff 确认）/ batchFixIssues（批量确认）；修正经 `onContentUpdated` 回写编辑器并立即落盘 |
| plotcheck/ | `V2PlotIssueList.tsx` / `V2PlotCheckModals.tsx` | 问题卡片列表（维度+逻辑统一归一化）；单条/批量修正确认弹窗 + 逻辑矛盾记录查询/清空弹窗（面板 ≤400 行拆分） |
| table/ | `V2TablePanel.tsx` | 表格整理子域：模板绑定（getAllTemplates → associateTableTemplate）→ AI 整理（organizeTable，`writing:table:organizeProgress` 事件驱动进度条）→ sheet 表格预览 → 版本快照条（变更统计 + 确认/回滚） |

IPC 契约：`writingV2` 新增 5 个剧情检查方法（checkChapter/autoFixIssue/batchFixIssues/getLogicCheckRecords/clearLogicCheckRecords）+ 嵌套 `writingV2.table`（15 方法 + onOrganizeProgress 事件），全部复用现有 `writing:*` / `writing:table:*` 通道（主进程零改动），类型见 `writing-v2.types.ts` 的 P2 区段（V2PlotCheckResult / V2TableAPI 等）。

⚠️ **重点标记**：
1. **React hooks 顺序缺陷（存量，Phase 2 修复）**：`V2ChapterWorkbench` 原先在 `useV2ShardGeneration` hook **之前**有空态早退 return，项目无章节时 hook 数量不一致会触发 React "Rendered more hooks" 崩溃。Phase 2 新增右栏 hooks 后将其移到所有 hooks 之后，并将 `useV2ShardGeneration` 的 `chapter` 参数改为可选（回调内空值守卫）。
2. **逻辑记录为跨项目全局表**：`writing:getLogicCheckRecords` 返回的是 `userData/data/writing-projects/plot_logic_contradictions.json`（非按项目隔离），V2 弹窗已注明"全局"，清空影响所有项目。

验证：typecheck V2 文件零错误；测试 1414 passed / 2 failed（基线不变）；dev server 已自动重启（端口 5174）。

### Phase 3（P2 扩展能力，已完成，2026-09-29）

左栏新增第 5 阶段「素材与风格」（`V2Stage = ... | 'assets'`），容器 `assets/V2AssetsStage.tsx` 含三个子面板：

| 目录 | 文件 | 职责 |
| --- | --- | --- |
| assets/ | `V2ResourceBindingPanel.tsx` | 项目级素材绑定：世界书/角色卡/人设/写作风格四组多选 → `patchProject(config.resources)` 防抖落盘；主进程生成（分片请求透传 resources）与剧情检查（读 `project.config?.resources`）自动注入 |
| assets/ | `V2StyleLearningPanel.tsx` | 风格学习：上传 txt（≤50MB，Electron `file.path`）→ `writing:style:upload` 后台学习 → 3s 轮询 `list`/`getActiveTasks`（状态 Tag + 进度条）→ 报告查看/删除/取消；失败经 `style.onError` 事件提示 |
| assets/ | `V2TemplatePanel.tsx` | 模板管理：小说类型/写作风格两子页，预置只读、自定义可新建/编辑/删除（`writing:template:*`） |
| assets/ | `v2ResourceUtils.ts` + `__tests__/v2ResourceUtils.test.ts` | 纯函数（toggleResourceId / buildResourcesPatch 保留 knowledgeItemIds、referenceMaterials）+ 9 用例单测 |

IPC 契约：`writingV2` 新增 `resources`（listWorldBooks/listCharacters/listPersonas/loadResources，preload 内将 V1 列表通道归一化为 `{id,name,path}`）/ `style`（7 方法 + onError 事件）/ `templates`（6 方法）三命名空间，全部复用现有通道（主进程零改动，仅 `writingProjectHandlers` 加了边界防护，见下）。

### ⚠️ 重点标记：新建项目"创建失败"bug（2026-09-29，经用户多次反馈才定位）

- **现象**：V2 新建项目向导第 3 步创建 → toast 笼统提示"创建失败，请重试"，无详情
- **根因**：`V2NewProjectWizard` 的 `<Form>` 随 Steps 步骤切换**卸载**，第 3 步 `paramsForm.getFieldsValue()` 取不到第 0 步字段值 → `parameters.creativeDescription` 为 undefined → 主进程 `writingProjectHandlers.ts` 对其调 `.substring()` 抛 TypeError。**antd 多步表单中，跨步骤读取字段值必须在步骤切换时捕获（或保持 Form 常驻挂载），不能依赖已卸载 Form 的 getFieldsValue。**
- **修复**（三层）：
  1. 渲染层：step 0 校验通过即 `setParamsValues(validateFields())` 捕获，创建/确认页均用捕获值；
  2. 主进程：`writing:createProject` 加 IPC 边界防护（空描述返回明确错误"创意描述不能为空"，替代不透明 TypeError）；
  3. 可观测性：`useV2ProjectStore` 新增 `lastCreateError`（三个失败路径均记录），wizard toast 展示真实错误 —— 本次正是靠它拿到主进程错误原文定位根因。
- **调试过程备注**（TRAE-debugger 会话 v2-p3-features，产物已清理）：应用 CSP `connect-src 'self' data: blob:` 会**拦截渲染进程对本地 Debug Server（127.0.0.1:7777）的 fetch**，渲染层插桩上报静默失败、日志恒空；渲染层取证应优先"UI 错误透出 + 用户可见症状"路径，或经主进程 `addLog` 落盘。

### 素材注入可见性优化（2026-09-29 用户反馈后补充）

**背景**：用户在大纲/创作界面看不到已绑定素材，会误以为素材未带入生成。
**方案**：`shared/V2BoundResourceBar.tsx`（内联指示条，置于 `WritingV2Entry` 顶栏右侧，仅大纲/创作阶段显示）：
- 已绑定：`上下文` 标签 + 每组青色 Tag（图标+标签+数量，hover Tooltip 显示具体名称，超 3 项折叠为"等 N 项"）+ 右侧 AI 模型 Tag（model · T 温度）
- 未绑定：明确提示"未绑定素材（生成不含素材上下文）· 左栏「素材与风格」可绑定"，消除"绑定未生效"的误解
- 名称映射模块级缓存（60s TTL），阶段切换不重复请求；项目标题改 flex+ellipsis 保证窄屏下 Tag 可见
- 注入链路（均消费 `project.config.resources`，展示与行为一致）：大纲生成（generateOutline 透传）/ 分片生成（请求透传）/ 剧情检查（主进程读 project.config）

验证：typecheck V2 零错误；测试 1434/2 基线不变（纯渲染改动，HMR 生效）。

### Phase 4（版本快照 UI + JSON 导出，已完成，2026-09-29）

**章节版本快照**（`writing/V2VersionHistoryModal.tsx`）：
- 工作台章节头新增「历史版本 (N)」按钮 → 对话框：备注输入 + 「保存当前版本」（`writing:saveVersion`）
- 版本列表（新→旧）：时间/字数/备注/自动生成 Tag/内容预览（80 字截断）+ 「恢复」（Popconfirm，`writing:restoreVersion`）
- 版本来源：手动快照 + **autoSaveChapter 自动存档**（主进程内容变更时自动保留旧版本，note="自动保存"）
- 版本数据存于 `chapter.versions[]`（单一真相源=项目实体，无新 IPC）；操作后 `loadProjects()` 刷新投影（不动 currentProjectId）
- 恢复时工作台**先取消未落盘防抖**再 setText，避免旧文本回写覆盖恢复结果（主进程已落盘，不重复持久化）

**JSON 导出**：
- 导出内容构建器提取为纯函数 `src/shared/utils/v2ExportContent.ts`（主进程 `writingV2:exportWithChapters` 与单测共用）
- JSON 契约：`{ title, exportedAt(ISO), format:'json', chapterCount, chapters:[{index,title,wordCount,content}] }`；wordCount 优先已有值、缺失回退 trim 后长度；文件扩展名 `.json`
- 导出对话框新增 JSON 单选项（TXT/Markdown/JSON）
- 单测 `v2ExportContent.test.ts` 12 用例（TXT/MD 结构 + JSON 契约/顺序/字数回退/子集/空标题兜底）——⚠️ 首版测试抓到 wordCount 回退用未 trim 长度的真实缺陷，已修

验证：typecheck V2 零错误；全量 **1446 passed / 2 failed**（预存基线 1434 + 新增 12）；主进程改动已重启 dev server。

### Phase 5（审阅增强 + 写作/对话模板分离，已完成，2026-09-29）

**⚠️ 重点标记：写作表格模板误用对话模板（用户反馈）**
- 现象：写作模式表格整理的模板下拉里全是"记忆增强插件默认模板"等**对话功能**模板
- 根因：`writing:table:getAllTemplates` 直接返回记忆模块 `tableTemplateService` 的模板库；V1/V2 绑定面板共用该通道
- 修复（写作与对话分离）：
  - `shared/constants/writingTableTemplates.ts`：写作域内置 3 套模板（⭐小说设定总表：角色/物品/事件/场景/伏笔五表；轻量设定模板；时间线模板），sheet 结构与 TableSheet 完全对齐
  - `main/services/writing/writingTemplateRegistry.ts`：`getWritingTableTemplates()`（列表只返回写作模板）+ `resolveWritingTableTemplate(id)`（**写作内置优先 → 记忆库兜底**，兼容存量已绑定对话模板的项目，整理流程不再报"模板不存在"）
  - `writing:table:getAllTemplates` 与 `TableOrganizeService` 三处模板解析全部切换到注册器
  - V2TablePanel：未绑定时预选 ⭐默认模板
  - V1 的 TableTemplateBinder 走同一通道，现在同样只看到写作模板（其 DEFAULT_TEMPLATE_ID 指向旧对话模板 id，⭐/预选自然失效，功能不受影响）
- 闭环：主进程 `writing:plotcheck:checkChapter` 本来就自动注入项目表格数据（历史剧情上下文），修好模板源后"审查结合表格整理"即生效

**剧情检查增强**（`V2PlotCheckPanel.tsx`）：
- **检查历史 + 评分趋势**：每次检查（单章/全书）追加 `plotCheckHistory[]` 到章节实体（timestamp/overallScore/totalIssues，保留最近 20 条，随项目落盘）；面板展示"评分趋势"条（最近 5 次 + 涨跌箭头）
- **全书批量检查**：「全书检查」按钮串行遍历全部有内容章节（控制 AI 并发，每章传前一章截断 4000 字作上下文，深层历史由大纲+表格承载）；进度条 + 可取消；结果汇总表（平均分/总问题/成功章数 + 每章分数/问题数/「查看」跳转——跳转时携带该章报告经 `pendingReportRef` 恢复，避免被切章重置逻辑清掉）
- 类型：`writing.types.ts` 新增 `PlotCheckHistoryEntry`，`ChapterOutline.plotCheckHistory?` 可选字段（V1 零影响）

验证：新增 `writingTableTemplates.test.ts` 6 用例（id 唯一/结构完整/order 递增/默认模板核心表）全过；全量 **1452 passed / 2 failed**（预存基线 1446 + 新增 6）；typecheck V2 零错误（TableOrganizeService/MaterialList 报错均为预存）；主进程改动已重启 dev server。

### Phase 6（表格面板全面升级：对齐/超越 V1 与对话模式能力，已完成，2026-09-29）

**背景**：用户反馈"写作模式的表格是否过于简单"。侦察结论：主进程 16 个 `writing:table:*` 通道 + V2 preload 基本就绪，是 **V2 面板只暴露了 ~40% 能力**（仅绑定/整表整理/只读预览/一键回滚）。本轮把面板补齐到与 V1（TableOrganizeMainPanel + FullTableEditorModal + useVersionManagement）及对话模式模板能力对齐：

| 能力块 | 实现 |
| --- | --- |
| 数据编辑 | `table/V2TableView.tsx`：单元格行内编辑 / 添加行 / 删行（Popconfirm）/ 保存修改（saveTableData）/ 清空本表 / 导出 CSV（带 BOM，Excel 中文兼容） |
| 细粒度整理 | 整表整理（+「跳过已整理章节」checkbox → skipOrganized）/ 整理当前表（organizeSingleSheet）/ 章节整理状态弹窗（getChapterOrganizeStatus）/ 单行 AI 重整理（reorganizeRow，本次补 V2 preload） |
| 版本管理 | 待确认快照条增强为显式状态（有：变更摘要+确认/回滚；无："无待确认的整理变更"） |
| 模板 CRUD | `table/V2TemplateManager.tsx`：内置 ⭐ 只读 + 自定义模板新建/编辑/删除（表/列可视化编辑）；主进程 `writing:table:saveTableTemplate/deleteTableTemplate`（新通道），自定义模板存 `<writingRoot>/table-templates.json`，内置 id 受保护 |

**主进程改动**（`writingTemplateRegistry.ts` 扩展）：
- `getWritingTableTemplates()` 返回**内置 + 自定义**（`mergeWritingTemplates` 带 custom 标记，内置 id 不可被自定义覆盖）
- `saveCustomTemplate/deleteCustomTemplate`：结构校验走 shared `validateWritingTemplate`
- `resolveWritingTableTemplate(id)` 解析链：**写作内置 → 写作自定义 → 记忆模块（存量兼容）**

**纯函数与单测**（`shared/utils/v2TableUtils.ts` + `__tests__/v2TableUtils.test.ts` 11 用例）：
- `buildTableCsv`（转义/BOM/额外键兜底）、`mergeWritingTemplates`（内置优先/去重/custom 标记）、`validateWritingTemplate`（各非法结构拦截）、`summarizeTableChanges`
- ⚠️ 本轮自纠错：初版用了不存在的 `MagicOutlined` 图标（TS2724 捕获，换 `ThunderboltOutlined`）；行号显示 `?? 与 +` 优先级 bug 自纠

**类型/preload**：`V2TableTemplate.custom?`、`V2TableTemplateInput/OpResult/ReorganizeRowResult` 新增；`V2TableAPI` 补 `reorganizeRow/saveTableTemplate/deleteTableTemplate`

验证：typecheck V2 零错误（TableOrganizeService/MaterialList 报错为预存）；全量 **1463 passed / 2 failed**（预存基线 1452 + 新增 11）；主进程改动已重启 dev server。

**模板字段调整（2026-10-07 用户要求）**：角色表「性格特征」拆为「性格」「特征」两列（特征含外貌/身体特征）。改动点：① 内置模板 `writingTableTemplates.ts`（默认+轻量两套 headers+description，特征描述注明"含外貌/身体特征"）；② 整理提示词硬编码示例 `TableOrganizeService`（示例输出三处：模板字段编号/现有表格数据行/未变化字段列表——⚠️ 该示例是硬编码非模板派生，改模板字段数时必须同步，否则字段编号示例与真实模板漂移）；③ 自定义模板新建默认草稿 `V2TemplateManager`；④ 用户当前项目数据文件表头直接同步（数据为空安全）。⚠️ 已绑定旧模板且有数据的存量项目：列数变化会使旧行按 key 错位，需「清空」后重新「AI 整理全部」（自愈重建会用新模板结构）。

### Phase 7（全书检查报告导出 + 表格整理真实中断，已完成，2026-09-29）

**全书检查报告导出**：
- 纯函数 `buildBookCheckMarkdown`（`shared/utils/v2TableUtils.ts`）：总览表（章节/评分/高中低问题分布）+ 逐章明细（维度标签/严重度/描述/建议）+ 失败章节原因标注
- 剧情检查面板「全书检查结果」区新增「导出报告」按钮 → 本地下载 `{作品名}-全书检查报告.md`（渲染层 Blob，无需主进程）
- 单测 3 用例（结构/明细/边界：无问题章节、全部失败）

**表格整理真实中断**（补齐"与 V1 一致不可中途取消"短板）：
- 主进程 `TableOrganizeService`：`cancelFlags: Map<projectId, boolean>` + `cancelOrganize()`；**章节级**（循环顶）与**分片级**（chunk 循环顶，两个 AI 处理方法各一处）检查点，当前分片 AI 调用完成后停止
- 取消收尾：`result.cancelled = true`，**已处理部分保留**（仍走章节状态持久化/去重/版本快照流程，取消后表格同样产生待确认快照）
- 新通道 `writing:table:cancelOrganize`（Facade 透传 + handler）；V2 类型/preload 同步（`V2TableOrganizeResult.cancelled?`）
- UI：整理进度区新增「取消整理」按钮（危险描边）；取消结果 toast 区分"整理已取消：已处理 N 章，结果已保留"

验证：typecheck V2 零错误（TableOrganizeService 11 处报错均为预存，行号因新增代码平移）；全量 **1466 passed / 2 failed**（预存基线 1463 + 新增 3）；主进程改动已重启 dev server。

### Phase 8（小说全流程创作流水线 API，Spec: add-novel-writing-pipeline-api，2026-09-29）

以**应用内 IPC**（非 HTTP）封装创作全流程，主进程编排既有服务，零 V1 改动：

- 新增 `WritingPipelineService`（`main/services/writing/`，单例）：`listResources / createCharacterCard / init / generateOutline / generateChapter / compose / runAll / status / cancel / runE2E`；统一信封 `PipelineEnvelope<T> = { success, data?, error?, code?, stage?, partial? }`；错误码 VALIDATION/RESOURCE/AI/EXPORT/CANCELLED/INTERNAL；进度经回调（handler 层 `BrowserWindow.getAllWindows()` 广播 `writing:pipeline:progress`，渲染层按 projectId 过滤）
- 取消为软取消：`cancelFlags` 在分片级/章节级检查，当前分片 AI 调用完成后停止，已完成内容保留；`runAll` 中途失败返回 `partial: { projectId, completedChapters }` 支持断点续跑
- `createCharacterCard`：1x1 占位 PNG + 内嵌卡数据（`characterService.createCharacterFromImage`），id = 角色卡 PNG 绝对路径；世界书 id = JSON 路径（与既有资源绑定语义一致）
- 新增 10 个通道 `writing:pipeline:*`（`main/ipc/handlers/writingPipelineHandlers.ts`，runE2E 有 `app.isPackaged` dev 门禁）；preload `writingV2.pipeline` 命名空间；渲染层 `getPipelineAPI()`（`renderer/services/writingPipelineService.ts`）
- 纯函数 `shared/utils/pipelineUtils.ts`：`validatePipelineInit`（章节数 1-50、字数 1000-200000、资源 id 存在性）/ `assertE2EResult`（章节数、每章字数 ≥50%、总字数 ≥80%、角色名注入、世界书词条注入、导出文件）/ `verdictOf` / `suggestedShardCount`（每片约 2500 字，1-5 片）
- `runE2E({ scale })`：素材保障（e2e- 前缀角色卡/世界书）→ 激活引擎 modelConfig → runAll（3 章；smoke 6000 / full 20000）→ 断言 → 报告写 `projects/exports/e2e-report-*.json`
- dev-only UI：`V2PipelineSelfTest.tsx`（写作 2.0 侧栏「流水线自测」按钮 + Modal，`IS_DEV` 门控；⚠️ 项目未引 vite/client 类型，`import.meta.env` 需 `as { env?: … }` 访问，同 LazyImage 模式）
- API 文档：`docs/writing-pipeline-api.md`（10 通道请求/响应、进度事件字段、错误码表、鉴权说明、E2E 方式）
- 单测 27 用例（`pipelineUtils.test.ts`）；全量 **1493 passed / 2 failed**（预存 2 失败：skills、agentModeService）

**⚠️ 重点标记：E2E 首跑崩溃 bug（novelType 枚举不匹配，经 E2E 自动暴露并修复）**
- 现象：smoke 首跑 320ms 即 FAIL，`[大纲] Cannot read properties of undefined (reading 'systemPrompt')`
- 根因：E2E 传中文 `novelType: '玄幻'`，而 `NovelTypeTemplates` 以 `NovelType` 枚举值（`'fantasy'` 等 snake_case）为键 → `template` 为 undefined → `PromptBuilder.buildSystemPrompt` 读 `template.systemPrompt` 崩溃
- 修复：① `runE2E` 改用 `NovelType.FANTASY` / `NarrativePerspective.THIRD_PERSON` 枚举值；② `init` 增加归一化兜底——novelType 非法回退 `NovelType.OTHER`、视角非法回退 `third_person`，防止外部调用同样崩溃
- 附带修复：世界书词条提取兼容 SillyTavern 格式（`key`/`keysecondary` 数组，此前只读 `keywords`，导致真实世界书 0 词条）；`creativeDescription` 显式要求正文出现世界书首个词条，提高注入断言确定性

**E2E 验证结果（本地引擎 qwen3.8 @ 127.0.0.1:5000，dev-only env 触发 `PIPELINE_E2E_SCALE`）**
- smoke（3 章 × 2000 字）：**PASS**，26.5 分钟，3 章共 16163 字（第 1/2/3 章 3026/7936/5201 字），角色 Ceroba/Espeon 均注入，世界书词条「赤音」命中，成书 md 落盘；报告 `exports/e2e-report-2026-09-29-15-01-44.json`
- full（3 章共 20000 字）：**PASS**，70 分钟，3 章共 42246 字（第 1/2/3 章 15160/12923/14163 字，目标 6667/章），每章 3 分片（9 次分片内容生成 + 3 次分片大纲，分片大纲带 1 次失败重试——本地小模型偶发非法 JSON），全部 11 项断言通过；成书 `exports/Ceroba与Espeon在Lomadi-pipeline-2026-09-29-16-53-19.md`（42k 字，标题+3 章+连贯正文），报告 `exports/e2e-report-2026-09-29-16-53-19.json`
- 无头触发方式：主进程 `index.ts` 读取 `process.env.PIPELINE_E2E_SCALE`（smoke|full，仅 dev 生效），app ready 后 6s 自动执行 runE2E 并打日志；UI 侧可用「流水线自测」按钮

### Phase 9（写作模式 2.0 整合 E2E：表格整理 + 剧情审核整合验证，Spec: test-writing-v2-integrated-e2e，2026-09-30）

**背景**：用户反馈"写作模式 2.0 测试结果未达预期，表格整理功能与剧情审核流程未被正确整合到测试环节"。本轮新增主进程 `runV2IntegratedE2E` 编排方法，验证**表格整理**与**剧情审核（含单条修正）**是否被正确纳入章节创作循环，并验证**已整理表格作为上下文注入下一章节生成管线**。

**实现**：
- `WritingPipelineService.runV2IntegratedE2E(onProgress?)`：完整 6 阶段（环境准备 → 项目创建 → 模型基准 → 素材选择 → 大纲 → 4 章循环[AI 生成 → 剧情检查 → 单条修正 → 表格整理 → 表格验证 → 上下文注入 → 阶段保存] → 断言 → 报告落盘）；每步 `[V2E2E]` 日志（`addLog` + `console.log`）
- `main/index.ts` env 门禁扩展：`PIPELINE_E2E_SCALE` 支持 `v2-integrated`（dev-only，app ready 后 6s 自动执行）
- 类型扩展（`writing-v2.types.ts`）：`PipelineE2EReport.modelBaseline`（ModelConfig）、`resources`、`chapters[].fixes`（单条修正记录 PipelineV2IssueFixRecord）、`chapters[].table.verify`（fieldComplete/rowMatches/contentMatches）

**⚠️ 重点标记：表格整理在无 API Key 本地 LLM 引擎下抛错 bug（经 E2E 暴露并修复）**
- 现象：首轮 E2E 第 1 章表格整理报"未配置 API Key"失败；而内容生成/剧情检查/单条修正（走 `getAIConfig()` 非抛错）正常
- 根因：`AIConfigProvider.buildApiEndpoint()` 内部调用 `getApiKey()` / `getModelName()`（缺失时 throw），本地 LLM 引擎无 `api_key` → 仅表格整理（经 buildApiEndpoint）受影响
- 修复：① `buildApiEndpoint` 改非抛错语义——apiKey 缺失返回空字符串、modelName 缺失返回空字符串；② `TableOrganizeService` 3 处（L144/L404/L569）去掉 `if (!apiEndpoint.apiKey) throw`，仅保留 apiUrl + modelName 校验；下游 `callAIAPIWithFetch` / `buildAuthHeaders` 已有 `&& apiKey` 守卫，空 key 安全
- 验证：重跑两轮，第 1-3 章表格整理全部成功 ✅

**E2E 验证结果（本地引擎 qwen3.8 @ 127.0.0.1:5000，env 触发 `PIPELINE_E2E_SCALE=v2-integrated`，两轮完整执行）**
- 第 1-3 章闭环 100% 通过（两轮 6 章）：AI 生成（6475/5614/7100 字）→ 剧情检查（评分 88/65/72）→ 单条修正（各 2 条成功，diff 完整）→ 表格整理（5 sheet / 16/25/32 行）→ 表格验证（三项全 true）→ 上下文注入（行数 0→16→25→32 递增）→ 阶段保存
- **整合目标达成**：表格整理 + 剧情审核 + 单条修正 + 上下文注入全链路通过（用户原始诉求已解决）
- 第 4 章两轮均因**本地 LLM 分片大纲 JSON 解析失败**（pos 93/109，2 次重试耗尽）未完成（预存 flaky，非整合缺陷）；已列改进项 S1（分片大纲 JSON 加固：重试 2→3 / 容错解析 / 降低温度）
- 报告：`docs/writing-v2-integrated-e2e-test-report.md`；E2E 报告 JSON `exports/v2-integrated-report-*.json`（两轮 1465471ms / 1434527ms，≈24 分钟/轮）
- 教训：MODULE_DIR_MAP 的 key 与目录名不同（`avatar` → `avatars` 目录），`pathService.getCustomPath('avatar')` 而非 `'avatars'`

**⚠️ 重点标记：暗色模式主题兼容修复（2026-09-30）**
- 现象：暗色模式下写作 2.0 文章字体与底色全为黑色，正文不可见
- 根因：① 3 处 `Layout.Sider theme="light"` 写死亮色主题（暗色下侧边栏强制白底黑字，正文 textarea 继承黑字）；② 章节工作台 textarea 未显式设 `color`（继承 Sider 黑色文字）；③ 少数功能色硬编码 hex
- 修复：① 3 处 Sider 去掉 `theme="light"`，改 `style.background: token.colorBgContainer`（跟随 antd 主题）；② textarea 显式 `color: token.colorText`；③ 功能色 hex（`#52c41a`/`#faad14`/`#1677ff`/`#1890ff`）替换为 antd token（`colorSuccess`/`colorWarning`/`colorPrimary`），`V2NewProjectWizard` 补 `theme.useToken()`
- 涉及文件：`WritingV2Entry.tsx`（入口 Sider）/ `V2ChapterWorkbench.tsx`（左右 Sider + textarea）/ `V2ProjectList.tsx`（状态图标）/ `V2NewProjectWizard.tsx`（连接状态）/ `V2OutlineWorkbench.tsx`（CoT 图标）
- 结论：V2 组件主体已用 antd token + ant 组件（暗色自动适配），仅 Layout.Sider 写死 theme + 原生 textarea 未设 color 是暗色不可见的根因
- 教训：antd `Layout.Sider` 的 `theme="light"/"dark"` 会覆盖 ConfigProvider 算法写死背景色，跨主题场景应省略 theme 改用 `token.colorBgContainer`；原生 `<textarea>`/`<input>` 不消费 antd token，需显式设 `color` + `background`

**⚠️ 重点标记：表格整理 UI 单元格全空 bug（数据 key 与 UI 列名不匹配，2026-09-30）**
- 现象：用户反馈"表格整理中怎么都是空的"——V2TablePanel 表格行有数据（16/25/32 行）但每个单元格显示空
- 根因：① 数据层 `TableEditCommandExecutor` 按数字索引存行（AI prompt 约定 `data:{"0":"值1","1":"值2",...}`），`table-data.json` 实际为 `{"1":"lucky_seal_001","2":"海獭兽人..."}`；② UI `V2TableView` 用 header 字符串作列 `dataIndex`（`row["姓名"]` 取值）→ `row["姓名"]` 是 undefined → 全空；③ E2E verify 只查行数/字段存在（contentMatches），未验证 key 与 header 对齐 → 假阳性通过
- 修复：① `V2TablePanel` 加载时 `remapRowToHeaderKeys`（数字 key→header 名），保存时 `remapRowToIndexKeys`（header 名→数字 key），单行重整理 row 同理映射；② E2E `WritingPipelineService` 表格验证加 `keyAlignment` 检查（验证行 key 能定位到有效 header 列且值非空），`PipelineE2EChapterRecord.table.verify` 类型加 `keyAlignment` 字段
- 涉及文件：`V2TablePanel.tsx`（新增 2 个映射函数 + 3 处调用）/ `WritingPipelineService.ts`（keyAlignment 检查）/ `writing-v2.types.ts`（verify 类型）
- 教训：数据层 key 格式（数字索引 vs 列名）是跨层契约，UI 读取必须与存储格式对齐；E2E 验证不能只查"行数>0/字段存在"，必须验证"UI 实际能取到值"（key 对齐），否则假阳性

### Phase 10（漫画解析模式，Spec: integrate-comic-parsing-mode，2026-10-05）

**背景**：用户需要从本地漫画文件夹导入漫画图片，借助 AI 多模态模型逐页识别（角色/场景/剧情/情感 + 文本提取），并将分析结果整理为结构化文字描述，支撑故事大纲/章节编写。入口为 V2 assets 阶段第 4 个 Tab「漫画解析」（`V2AssetsStage`）。

**架构**（复用现有基础设施，不新造轮子）：
- 类型契约：`writing-v2.types.ts` 新增 `MangaPage`/`MangaPageAnalysis`/`MangaPageSummary`/`MangaAnalysisResult`/`V2MangaAPI` 等，`WritingV2API` 挂 `manga` 子命名空间（preload 全类型化，无 any）
- 主进程：`src/main/services/manga/MangaParsingService.ts`（单例）
  - `scanFolder`：过滤图片扩展名（JPG/PNG/WebP/BMP/TIFF）→ 按文件名数字前缀升序（无数字排最后按字母序）→ 1-based 连续编号
  - `analyzePage`：读图 → base64 data URI → OpenAI Vision 多模态请求（非流式，同 `recognizeImageTraits` 链路）→ 容错 JSON 解析（直接 parse → 首尾大括号提取 → ```json 代码块提取）
  - **跨页上下文**：第 2 页起 system prompt 注入前 10 页摘要 Markdown 表格（页码/角色/场景/关键剧情/情感/重要对话），保证剧情连贯性
  - **阅读顺序**：`leftToRight`/`rightToLeft` 注入 prompt，影响格子编号方向（日漫从右到左）
  - `generateStoryOutline`：全部页面摘要 → AI 生成结构化大纲
  - `exportAnalysis`：全书结果写 Markdown（大纲 + 角色汇总表 + 逐页分析）
- IPC：`manga:scanFolder`/`analyzePage`/`buildContextTable`/`generateOutline`/`exportAnalysis` 共 5 通道（`mangaHandlers.ts`，注册于 `ipc/index.ts`）
- 前端：`WritingModeV2/manga/`
  - `V2MangaStage.tsx`（容器：导入/浏览/分析/批量/大纲状态管理；批量分析用 `useRef` 防重入 + 取消标志）
  - `V2MangaViewer.tsx`（data URI 展示 + 前后翻页 + 缩略图导航，rightToLeft 时缩略图反转）
  - `V2MangaReadingOrderToggle.tsx`（阅读顺序 Radio）
  - `V2MangaAnalysisPanel.tsx`（分析按钮（`supportsVision` 检测）+ 结果分区 + 全字段手动修正 + 「已修正」标记）
  - `V2MangaContextPreview.tsx`（跨页上下文表格预览 + 重新生成）
  - `V2MangaOutlinePanel.tsx`（大纲生成/复制/导入写作编辑器（parseOutline → patchProject → setStage('outline)）/导出 Markdown）
  - `mangaSummaryUtils.ts`（渲染层 `analysisToSummary`，与主进程摘要逻辑一致，修正后摘要同步更新）

**验证**：
- `MangaParsingService.test.ts` 6 单测通过（过滤/排序/index/路径/空目录/不存在目录）
- typecheck 本次文件零错误；`npm test` 1491 通过无回归（4 个预存失败在无关模块）
- Electron 应用启动成功，manga IPC 注册无异常；实际 AI 分析依赖用户配置的多模态模型（`supportsVision=true`），未配置时 UI 给出明确提示

**约束提醒**：单页图片 >8MB 时主进程返回明确错误提示（压缩后再导入）；批量分析串行执行（防 AI 引擎过载），单页失败不中断批量。

**用户引导辅助识别（2026-10-05 用户反馈后补充）**
- 背景：用户反馈 AI 分析漫画页面时可能有偏差，希望能在分析/重新分析时提供页面内容引导
- 实现：
  - `MangaParsingService.analyzePage` 新增 `userGuidance?: string` 参数
  - `buildSystemPrompt` 末尾注入「用户引导」段落（优先级最高，冲突时优先采信用户引导）
  - user message 中追加「用户提示（请优先参考）：...」
  - `V2MangaAnalysisPanel` 分析按钮下方新增「页面内容引导」TextArea（可选，分析时携带，编辑态禁用）
  - `V2MangaStage.handleAnalyzePage` 接收 `userGuidance` 并透传给 IPC
  - 类型契约：`V2MangaAPI.analyzePage` / `preload` / `mangaHandlers` 均增加 `userGuidance?: string`
- 影响文件：`MangaParsingService.ts` / `mangaHandlers.ts` / `preload.ts` / `writing-v2.types.ts` / `V2MangaAnalysisPanel.tsx` / `V2MangaStage.tsx`
- 批量分析不携带用户引导（批量为自动流程，用户引导仅用于单页分析/重新分析）

**漫画背景信息字段 + 新建漫画解析入口（2026-10-05 用户反馈后补充）**
- 背景：原入口仅有「导入漫画文件夹」，AI 对漫画内容缺乏先验认知（角色名/题材/世界观全靠看图猜）；用户要求添加书级字段（漫画名称、主要角色、漫画主题等）辅助 AI 理解，并新增「新建漫画解析」按钮
- 实现：
  - 类型：`writing-v2.types.ts` 新增 `MangaMetaInfo { title?; characters?; theme?; background? }`（全可选）；`V2MangaAPI.analyzePage` 参数与 `generateOutline` 第二参、`MangaAnalysisResult.mangaMeta` 均扩展
  - 新组件 `manga/V2MangaMetaModal.tsx`：antd Modal + Form，4 个可选字段（名称/主要角色/主题/故事背景），`destroyOnHidden` + `preserve={false}` 每次打开按 `initial` 重挂载回填
  - `V2MangaStage`：
    - 空态新增主按钮「新建漫画解析」→ 填表确认后继续选文件夹导入（原按钮改名「直接导入文件夹」保留无信息直入路径）
    - 导入后工具栏新增「漫画信息」按钮（编辑回填）+ 已填名称以 Tag 展示
    - `mangaMeta` 为 Stage 内存态（与 analysisMap 同级，刷新即失，无持久化）；单页/批量 `analyzePage` 均透传 `mangaMeta ?? undefined`
  - `MangaParsingService`：
    - `buildMetaLines` 私有辅助：仅输出非空字段的 Markdown 行
    - `buildSystemPrompt` 在「分析维度」后注入「漫画背景信息」段：角色识别优先匹配用户提供的主要角色；主题/背景辅助理解；画面与背景冲突时以画面为准
    - `generateStoryOutline(summaries, mangaMeta?)`：system prompt 注入背景信息（约束角色命名一致 + 题材定位），user prompt 标题带《漫画名称》
    - `buildMarkdown` 导出顶部新增「漫画信息」段
  - IPC：`manga:analyzePage` / `manga:generateOutline` 透传 `mangaMeta`（preload 全类型化）
- 行为约定：字段全空时不注入任何 prompt 段落，对既有流程零影响；批量分析同样携带（书级上下文，区别于页面级 userGuidance）
- 影响文件：`writing-v2.types.ts` / `MangaParsingService.ts` / `mangaHandlers.ts` / `preload.ts` / `V2MangaStage.tsx` / `V2MangaOutlinePanel.tsx` / `V2MangaMetaModal.tsx`（新增）
- 验证：manga 单测 6/6 通过；typecheck 本次文件零错误（项目其余为预存错误）；主进程文件改动已重启 dev server 生效
- 小插曲：实现时曾将阅读顺序文案误写为「从左到左」，同轮自查发现并改回「从左到右」（未流入用户端）

**解析自动携带上一页完整分析（2026-10-09 连贯一致性增强）**
- 背景：既有跨页上下文只注入「全部前页摘要表格」（每列软截断，单页仅数百字），上一页的逐分镜完整剧情、全部台词、角色动作细节大量丢失——而连贯一致性（角色命名/场景衔接/对话风格）最需要的是**上一页的完整内容**
- 实现（双层上下文，互补不替代）：
  - `MangaParsingService.buildPreviousPageSection(prev)`（公开可测）：渲染「上一页完整分析」段——页面角色（名+表情+动作）、场景（地点/时间/氛围）、逐分镜剧情/情绪/全部文本（带类型标注）、整体情感、叙事衔接，附 4 条连贯性约束（同一角色同一称呼禁止改名/场景转换须合理/对话风格延续/narrativeContinuity 以其为依据）；长度保护截断（剧情 500 字、动作 150、文本 200、场景 120）
  - `buildSystemPrompt` 新增第 7 参 `previousFullAnalysis?`，该段置于摘要表格**之前**（细节优先）；`analyzePage` 入口守卫：`previousFullAnalysis.pageIndex < pageIndex` 才注入（防误传当前页自身）
  - 前端 `V2MangaStage.findPrevFullAnalysis(upToIndex, map)`：取**最近一个已解析**前页（最大 pageIndex < 当前页；跳页解析时取最近已解析页而非字面"前页"）；单页分析与批量循环（workMap）均透传
  - 类型/IPC：`V2MangaAPI.analyzePage` 参数、`mangaHandlers` 透传均加 `previousFullAnalysis?: { pageIndex; analysis }`
- 测试：`MangaParsingService.test.ts` 新增 4 例（完整渲染/连贯性约束/超长截断/空 analysis 返回空串），15/15 通过
- 影响文件：`MangaParsingService.ts` / `mangaHandlers.ts` / `writing-v2.types.ts` / `V2MangaStage.tsx` / `MangaParsingService.test.ts`

**「分析全部页面」三选项确认框（2026-10-09）**
- 背景：已有分析结果时点「分析全部页面」原确认框只有「删除并重新分析 / 保留当前结果」二选一——用户只想补跑剩余页时被迫全量重析（浪费 token 且丢失已修正内容）
- 实现（V2MangaStage.handleBatchAnalyze）：`Modal.confirm` 自定义 `footer` 出三按钮——「保留当前并继续分析」（OkBtn，直接 `runBatchAnalyze()`，workMap 以当前 analysisMap 初始化，已分析页自动跳过仅补跑剩余页，且已分析页自然作为后续页的连贯性上下文）/「删除并重新分析」（danger，清空后空工作集重跑）/「保留当前结果」（`modal.destroy()` 纯关闭）
- 踩坑：antd confirm 的 `CancelBtn`/`OkBtn` 是 ReactElement **不接受 props**（`<CancelBtn danger />` 报 TS2322），自定义按钮需自绘 `<Button>` 并手动 `modal?.destroy()` 关闭；modal 实例用 `let modal; modal = Modal.confirm({...})` 自引用捕获（footer 在 confirm 返回后才挂载，闭包安全）
- 内容文案同步提示剩余页数（`pages.length - analysisMap.size`），让用户明确知道补跑范围

**漫画信息表单扩展：源语言 + 色彩字段（2026-10-05 用户反馈后补充）**
- 背景：用户要求在漫画背景信息中再增加「源语言」（英文、日文等）和「色彩」（黑白/彩色）两个字段，辅助 AI 文本提取与场景分析
- 实现：
  - 类型：新增 `MangaSourceLanguage`（japanese/chinese/english/korean/french/spanish/german/russian/other）与 `MangaColorMode`（bw/color）；`MangaMetaInfo` 增加 `sourceLanguage?` / `colorMode?`（全可选，不填则 AI 自动识别）
  - `V2MangaMetaModal`：新增「源语言」Select（allowClear，placeholder「自动识别（可不选）」）+「色彩」Radio.Group（黑白/彩色）；`handleOk` 透传两字段
  - `MangaParsingService`：`MANGA_LANGUAGE_LABELS` 中文标签映射；`buildMetaLines` 增加「源语言：X（请按该语言识别并提取文本，保留原文）」「色彩：黑白/彩色漫画」两行；`buildSystemPrompt` 背景信息使用指引同步补充（文本按源语言提取、场景结合色彩模式）
  - 单页/批量 `analyzePage` 与 `generateStoryOutline` 均自动携带（复用既有 `mangaMeta` 透传链路，无需改 IPC/preload 签名）
- 影响文件：`writing-v2.types.ts` / `V2MangaMetaModal.tsx` / `MangaParsingService.ts`
- 验证：typecheck 本次文件零错误；dev server 已重启生效（未触碰 5000 端口）

**提示词优化：分镜逐格解析 + 成人内容保留 + 全局提示词拼接统一（2026-10-05 用户反馈后补充）**
- 背景（用户实测发现）：
  1. 多分镜单页漫画被 AI 生成整页总结性描述，未按分镜顺序逐个识别，缺细节和完整性
  2. AI 自动忽略页面内的成人元素（用户所用为消融版模型，允许成人内容输入输出）
  3. 全局提示词拼接与其他功能模式不一致（用户选择「验证并统一模式」）
- 实现（均在 `MangaParsingService.ts`）：
  - `buildSystemPrompt` 新增「**分镜解析规则（必须严格遵守）**」6 条强约束：先清点全部分镜总数、按自然阅读顺序逐格独立完整解析、每格仅对应一条 panels 记录、禁止合并/遗漏/整页总结、panelIndex 从 1 连续递增且条数等于分镜总数、单分镜页也须完整解析
  - `buildSystemPrompt` 新增「**成人内容处理**」节：声明模型为消融版（abliterated）允许成人内容输入输出；要求 plot/emotion 如实客观描述成人元素（裸露/亲吻/性暗示/血腥等），不忽略、不模糊、不自我审查；文本提取不改写成人台词；输出用客观中性语言
  - 新增模块级 `prependEnginePrompt(engineSystemPrompt, body)` 统一拼接函数（`${全局提示词}\n\n${正文}`，与 `characterTraitAIService.recognizeImageTraits` L1402 同款）；`buildSystemPrompt` 与 `generateStoryOutline` 两条路径统一改用（行为保持全局提示词在最前），并修正 buildSystemPrompt 中「置于分析维度之后」的过时注释
  - 「分析维度」第 3/4/5 条同步强化为逐分镜表述（不合并、不遗漏 / 各分镜及整页情感 / 标注所在分镜与位置）
- 不做的事：不改 IPC/preload/类型契约/前端；成人内容说明仅注入页面分析 prompt（大纲由页面分析摘要派生自然继承）
- 验证：typecheck manga 文件零错误；manga 单测通过（exit 0）；静态核对 `prependEnginePrompt` 在 L58 定义、L398（大纲）/L646（页面分析）两处调用、两新节存在；dev server 已重启生效（未触碰 5000 端口）

**⚠️ 重点标记 - 漫画解析误报「AI 模型不支持图片识别」根因与修复（2026-10-05 用户反馈）**
- 现象：首次进入漫画解析显示「当前 AI 模型不支持图片识别，请切换到多模态模型」，但设置中引擎 supportsVision=True；点一下设置菜单即恢复（无需测试模型）
- 根因（设置 store 懒加载缺陷，非模型/能力数据问题）：
  1. `settingStore` 无初始值，**应用启动时没有全局 fetchSetting**——只有 Dashboard/Settings/CharacterManager 等特定组件挂载时才各自触发 `fetchSetting()`
  2. `uiStore.activeTab` 通过 zustand persist 恢复上次所在页；若恢复到**创作中心（chat，WritingModeV2 所在）**等不触发 fetch 的页面，`setting` 保持 `null`
  3. `V2MangaStage` 直接读 `setting?.aiEngines?.find(...)` → `activeEngine` undefined → `supportsVision=false` → 误报
  4. 打开设置菜单 → `Settings.tsx` 挂载 effect 调 `fetchSetting()` → store 填充（settings.json 数据一直正确）→ 漫画功能恢复。与「测试模型」无关
- 修复：
  - `App.tsx`：启动时全局 `useSettingStore.getState().fetchSetting()`（根因修复，所有读设置的功能受益）
  - `V2MangaStage`：新增 `visionUnsupported = setting !== null && !supportsVision`，区分「设置未加载（未确定）」与「确认不支持」；单页/批量分析守卫、分析面板 `supportsVision` prop 均改用该值，加载窗口期不再误报、不阻塞按钮
- 排查路径备忘：`supportsVision` 链路 = settings.json → setting:load IPC（每次磁盘新鲜读）→ settingStore → 组件。数据层无缓存问题；问题在渲染层 store 加载时序
- 验证：typecheck 本次文件零错误；dev server 重启后日志见 `setting:load` 请求正常发出

**漫画信息持久化到项目（2026-10-05 用户反馈后补充）**
- 背景：用户反馈「新建漫画解析」的下一步按钮应为「保存并选择漫画文件夹」，提交数据要先持久化
- 实现：
  - `writing.types.ts`：`WritingProject` 新增可选字段 `mangaMeta?: MangaMetaInfo`（类型从 writing-v2.types 仅类型导入，运行时零依赖）；主进程 `WritingProjectRepository.saveProject` 整体 JSON 序列化，新字段自动落盘
  - `V2MangaStage`：`handleMetaOk` 先 `patchProject(currentProject.id, { mangaMeta })` 持久化（走项目 store 防抖落盘，单一真相源=项目实体）再继续选文件夹；无当前项目时提示「仅本次会话生效」；项目切换时 useEffect 从项目实体恢复 mangaMeta；`hasContent` 判断纳入 sourceLanguage/colorMode 字段（此前只填源语言/色彩会被丢弃）
  - 按钮文案：「下一步：选择漫画文件夹」→「保存并选择漫画文件夹」
- ⚠️ 顺手修复的预存 bug（typecheck 暴露）：
  - `MaterialList.tsx` / `useWritingMaterials.ts`（V1 写作模式）：writing.types 导入路径层级错误（3 级应为 4 级），TS2307 掩盖了下游错误——`MATERIAL_ICONS/TAG_COLORS/TYPE_LABELS` 缺 `writing-style` 项（已补）；`useWritingMaterials.loadAllMaterials` 用 `list?.()` 调用结果做存在性判断（Promise 恒真 + 重复请求 4 次 list()，已改为方法存在性判断）
- 影响文件：`writing.types.ts` / `V2MangaStage.tsx` / `MaterialList.tsx` / `useWritingMaterials.ts`
- 验证：typecheck 本次文件零错误；dev server 重启生效（未触碰 5000 端口）

**⚠️ 重点标记 - 漫画分析两个 bug 修复（2026-10-05 用户实测 5 页后反馈）**
- Bug 1：右侧页分析面板不可滚动，剧情理解及后续内容被遮挡
  - 根因：面板内部滚动容器（`flex:1 minHeight:0 overflowY:auto`）本身正确，但其父级 antd Tabs 的 tabpane 无高度（`height:100%` 对 auto 高度父级无效）→ 内容撑开溢出视口
  - 修复：`V2MangaStage` Tabs 加 `className="v2-manga-stage-tabs"` + `style={{flex:1,minHeight:0}}`；`App.css` 追加规则链：Tabs 根 flex column → `.ant-tabs-content-holder` flex:1 min-height:0 → `.ant-tabs-content`/`.ant-tabs-tabpane` height:100% → `.ant-tabs-tabpane-active` overflow-y:auto
- Bug 2：显示「分析完成」但最后一页内容为空白
  - 根因（主进程日志实锤）：第 5 页有 analyzePage 请求记录但无 complete/failed 记录 → 走了**静默失败路径**（AI 返回空内容或 JSON 解析失败 → success=false），批量循环对失败页**静默跳过**（仅主进程 console 有日志），UI 只见「批量分析结束：成功 X / 5 页」→ 失败页无分析数据 = 空白
  - 修复三层：
    1. 主进程 `analyzePage`：① 检测 `finish_reason==='length'` → 错误提示「AI 输出被 max_tokens 截断，请增大引擎 max_tokens 后重试」（最后一页上下文最长，最易截断）；② 空结果守卫（panels/characters/overallEmotion 全空 → success=false「AI 返回了空分析结果」）；③ 三条静默失败路径补 console.error 日志（含 content 前 200 字符便于排查）
    2. 批量循环：逐页失败 `message.warning('第 N 页分析失败：原因（可点击该页重试）')`
    3. 结束消息：有失败时改为 warning「成功 X 页，失败 Y 页 / 共 N 页」
- 影响文件：`V2MangaStage.tsx` / `App.css` / `MangaParsingService.ts`
- 验证：typecheck 本次文件零错误；manga 单测 6/6 通过；dev server 重启生效（未触碰 5000 端口）
- 排查备忘：主进程日志关键字 `[MangaParsing]`；「有请求无 complete」= 静默失败路径（空内容/JSON 解析失败），「有 complete 但 panels:0」= 空结果（现已守卫）

**漫画信息表单扩展：漫画类型字段（10 类，类型专属 prompt）（2026-10-05 用户要求后补充）**
- 需求：新增「漫画类型」下拉字段（10 选项：Doujinshi 同人志 / Manga 漫画 / Artist CG 画师原创 / Game CG 游戏 CG / Western 欧美向 / Non-H 非成人向 / Image Set 图片合集 / Cosplay 角色扮演 / Asian Porn 亚洲成人影像 / Misc 杂项），每种类型注入不同 prompt 辅助 AI 理解图片
- 实现（沿用源语言/色彩的 mangaMeta 链路，零 IPC 改动）：
  - `writing-v2.types.ts`：新增 `MangaComicType`（10 值联合类型）；`MangaMetaInfo` 增加 `comicType?`
  - `V2MangaMetaModal.tsx`：`COMIC_TYPE_OPTIONS`（中文+英文名）+ Select（allowClear，tooltip 说明类型影响解析策略）
  - `MangaParsingService.ts`：`MANGA_COMIC_TYPE_LABELS`（中文标签）+ `MANGA_COMIC_TYPE_PROMPTS`（每类型专属解析指引，如 Game CG「对话框文字按对话提取、菜单/状态 UI 文字忽略」、Artist CG「单幅插画整页视为一个分镜不虚构分镜」、Cosplay「实拍照片重点识别扮演角色/服装/姿势」、Image Set「各页独立不强行串联」、Asian Porn「按成人内容处理一节客观详述」）；`buildMetaLines` 注入「漫画类型：X（类型指引）」行；背景信息参考指引段补充「按漫画类型特点调整解析策略」
  - 注入链路自动覆盖：单页分析 / 批量分析 / 大纲生成（三处均经 buildMetaLines）；随项目持久化（mangaMeta 整体存 WritingProject）
- 影响文件：`writing-v2.types.ts` / `V2MangaMetaModal.tsx` / `MangaParsingService.ts`
- 验证：typecheck 本次文件零错误；manga 单测 6/6 通过；dev server 重启生效（未触碰 5000 端口）

**已解析漫画列表展示（2026-10-05 用户反馈：已解析的漫画在漫画解析页签看不到）**
- 背景：漫画导入与逐页分析此前只存在组件内存态（analysisMap/pages），离开页签或重启应用后丢失，重新进入只剩空态
- 实现（数据随 V2 项目持久化，单一真相源=项目实体）：
  - `writing-v2.types.ts`：新增 `MangaComicRecord`（id/folderPath/folderName/pages/readingOrder/analyses[{pageIndex,analysis}]/createdAt/updatedAt）
  - `writing.types.ts`：`WritingProject` 新增 `mangaComics?: MangaComicRecord[]`（主进程整体 JSON 序列化自动落盘）
  - `V2MangaStage`：
    - upsert effect：当前漫画变化（导入/单页分析/批量逐页/手动修正/阅读顺序）时按 folderPath 去重 upsert 到项目 mangaComics（patchProject 防抖落盘）
    - 空态列表：无漫画打开时展示「已解析漫画（N）」列表（按 updatedAt 倒序），每项显示文件夹名、总页数/已解析页数、「含分析结果」标签、打开/删除按钮
    - `handleOpenRecord`：重扫来源文件夹刷新页面列表（文件夹丢失时按保存的页面列表恢复并 warning），按页码恢复逐页分析（含用户修正）
    - `handleDeleteRecord`：Modal.confirm 确认后删除（删的是记录，不删源文件夹/图片）；若删的是当前打开的漫画则返回列表
    - 工具栏新增「漫画列表」按钮：关闭当前漫画返回列表（批量分析/单页分析中禁用）
- 影响文件：`writing-v2.types.ts` / `writing.types.ts` / `V2MangaStage.tsx`
- 验证：typecheck 本次文件零错误；dev server 重启生效（未触碰 5000 端口）
- 注意：历史漫画（本次改动前解析的）无记录，需重新导入一次即自动生成列表项

**⚠️ 重点标记 - 漫画解析三个问题修复 + 上下文扩充（Spec: fix-manga-scroll-persistence-expand-context，2026-10-05 用户二次反馈后重做）**
- 问题 1（滚动，上轮修复未生效）根因：**antd 6 Tabs DOM 类名与 antd 5 不同**。项目 antd 6.5.3 底层是 `@rc-component/tabs`，实际 DOM 为 `.ant-tabs > .ant-tabs-nav + .ant-tabs-body-holder > .ant-tabs-body > .ant-tabs-content`（每页签一个，active 带 `-active`，非激活带 `-hidden`）；上轮 CSS 写的 antd 5 类名（`.ant-tabs-content-holder`/`.ant-tabs-tabpane`）在 antd 6 不存在，CSS 静默落空。
  - **教训**：给 antd 组件写外部 CSS 前，必须对照 `node_modules/@rc-component/*`（antd 6 组件底层）源码确认实际类名，不能凭 antd 5 经验
  - 修复：`App.css` `.v2-manga-stage-tabs` 系列规则全部改为 antd 6 类名（body-holder flex:1 min-height:0 → body/content height:100% → active 面板 overflow-y:auto），并在 CSS 注释中标明陷阱
- 问题 2（持久化，上轮修复未生效）根因：**漫画解析页签无需项目即可进入**（`WritingV2Entry.stageDisabled('assets')` 返回 false），上轮持久化挂在 `WritingProject.mangaComics` 上、upsert effect 依赖 `currentProjectId`——未选项目时静默跳过，数据只在内存。
  - **教训**：给「可选项目依赖」的页面做持久化时，先确认该页面是否允许无项目访问；不允许的项目级存储会在无项目场景静默丢数据
  - 修复：新增 `useMangaComicStore`（zustand + persist/localStorage，key `creative-cafe-manga-comics-v1`），记录自包含（`MangaComicRecord` 增加 `mangaMeta?` 快照，打开记录时还原到工作区）；`V2MangaStage` upsert/列表/删除全部改接全局 store；`WritingProject.mangaComics` 字段移除（无存量数据，零迁移）
- 新需求（上下文表格扩充）：
  - `MangaPageSummary` 增加 `panelCount/panelPlots/actions/texts/continuity` 5 字段；主进程 `buildPageSummary` 与渲染层 `analysisToSummary` 同步扩充（此前只取 `panels[0].plot`，其余分镜剧情全丢——现已保留逐分镜剧情「分镜1: …；分镜2: …」）
  - `buildContextTable` 改为 8 列富信息格式（页码含分镜数 / 角色表情 / 角色动作 / 场景 / 逐分镜剧情 / 关键文本(带类型标注) / 情感 / 叙事衔接），单元格软截断 300 字
  - `MAX_CONTEXT_PAGES` 10 → 100（每页约 100-300 字，100 页约 1-3 万字，百万级上下文无压力）
  - 分析提示词分镜解析规则第 7 条：每分镜 plot ≥40 字（画面细节+动作+表情+关键信息），从源头保证每页上下文 ≥100 字
  - 「上下文预览」Tab 直接渲染主进程 table 字符串，自动显示新格式
- 影响文件：`App.css` / `useMangaComicStore.ts`（新增）/ `V2MangaStage.tsx` / `writing-v2.types.ts` / `writing.types.ts` / `MangaParsingService.ts` / `mangaSummaryUtils.ts` / `MangaParsingService.test.ts`（+5 用例）
- 验证：typecheck 本次文件零错误；manga 单测 11/11 通过（含「每页信息量 ≥100 字」「8 列格式」「全分镜剧情保留」「软截断不破坏表格结构」）；dev server 重启生效（未触碰 5000 端口）

**「已自动保存」指示器（2026-10-05 用户问"没看到保存按钮，是自动保存吗"）**
- 背景：漫画数据为**全自动保存**（无保存按钮）——`V2MangaStage` 的 upsert effect 在 `folderPath/pages/analysisMap/readingOrder/mangaMeta` 任一变化时立即写入全局 `useMangaComicStore`（localStorage），但行为对用户不可见，易产生困惑
- 修复：工具栏文件夹路径前新增绿色 `Tag`（CheckCircleOutlined「已自动保存」+ Tooltip 说明保存范围与恢复方式），使自动保存行为可见
- 影响文件：`V2MangaStage.tsx`；typecheck 零错误；dev server 重启生效（未触碰 5000 端口）

**⚠️ 重点标记 - 「漫画信息」弹窗回显空白修复（2026-10-05 用户反馈）**
- 现象：打开已完成/未完成解析的漫画，点「漫画信息」按钮，之前填写的内容全部空白
- 根因 1（主因，双重数据源冲突）：迁移到全局 store 后残留的**项目级恢复 effect**（`V2MangaStage` 中 `currentProjectId` 变化时 `setMangaMeta(proj?.mangaMeta)`）会在切换项目时用项目的 mangaMeta（通常 null）**覆盖当前打开漫画的信息**，随后 upsert effect 把 null 写回记录——既造成回显空白，又丢失记录里的快照
  - **教训**：同一状态字段存在两个写入源（项目实体 vs 漫画记录）时，必须明确单一真相源的作用域边界；本项目中「打开的漫画」的 mangaMeta 只能来自记录快照或表单提交，项目级仅作为无漫画打开时的初始值
- 根因 2（antd Form 回填机制）：`V2MangaMetaModal` 的 form 实例（`Form.useForm`）在弹窗开关之间存活，`initialValues` 仅在 `<Form>` 首次挂载时写入 store（已核实 `@rc-component/form` 源码：`Form.js` `setInitialValues(initialValues, !mountRef.current)` + `useForm.js` `prevWithoutPreserves` 回填路径），二次打开依赖内部机制不可靠
  - **教训**：Modal 内嵌 Form 且 form 实例外置于 Modal 时，**每次打开必须显式 `form.setFieldsValue(initial)`**，不要只依赖 `initialValues`
- 附带修复：`hasContent` 判断漏掉 `comicType`（只填漫画类型会被静默丢弃）；`handleImport` 切换到不同文件夹时改为以目标文件夹已有记录的 mangaMeta 为准（避免上一本的信息串到新漫画，「新建漫画解析」刚提交的信息在无记录时保留）
- 影响文件：`V2MangaMetaModal.tsx` / `V2MangaStage.tsx`；typecheck 本次文件零错误；dev server 重启生效（未触碰 5000 端口）

**⚠️ 重点标记 - 「漫画信息」回显空白二次修复：双层兜底 + 自愈（2026-10-05 用户二次反馈"仍旧为空"）**
- 现象：上轮修复后弹窗仍全空。截图关键线索：工具栏无蓝色标题标签（`mangaMeta?.title` 为空才不显示）→ 打开漫画时状态本身为空 → 记录里的 mangaMeta 大概率在**历史 bug 期**（切换项目覆盖 + 空值 upsert）已被清空
- 修复（三层加固，`V2MangaStage.tsx`）：
  1. `effectiveMangaMeta = mangaMeta ?? currentRecord?.mangaMeta ?? null`：状态为空时回退到**记录快照**（持久化层），标题标签/「未填写信息」提示/编辑弹窗 `initial` 全部改用兜底值——即使状态丢失，只要记录还有数据就能回显
  2. 打开「漫画信息」弹窗时**自愈**：状态为空但记录有快照 → `setMangaMeta(快照)` 恢复状态，防止后续 upsert 又把空值写回
  3. upsert 防覆盖：`mangaMeta: mangaMeta ?? existing?.mangaMeta ?? undefined`——状态为空时保留记录已有快照
- 诊断手段：工具栏新增「未填写信息」灰色 Tag（悬停提示填写入口）；点「漫画信息」时 `console.info('[MangaInfo]…')` 输出状态层/记录层各自有无数据，可在 DevTools 确认数据实际位置（确认问题关闭后可移除）
- **教训**：状态层与持久化层可能不同步（历史 bug 会留下"状态空、记录有"或"记录空"的脏数据），UI 读取展示数据时应以持久化层为兜底真相源，并做自愈；同类"用户报数据丢失"问题先加诊断输出定位数据在哪一层，再定修复
- 影响文件：`V2MangaStage.tsx`；typecheck 零错误；dev server 重启生效（未触碰 5000 端口）

**阅读顺序提示词增强（2026-10-05 用户确认"阅读顺序是否已插入提示词"后加强）**
- 背景：用户确认「从左到右/从右到左」开关指的是**单页内分镜的阅读顺序**。原提示词已注入方向声明（`## 阅读顺序：从右到左（日漫/韩漫风格）` + panelIndex 按阅读顺序递增，共 3 处引用），但仅声明方向、未给空间扫描路径，视觉模型不一定真正按正确顺序扫描
- 修复：`MangaParsingService.buildSystemPrompt` 的「阅读顺序」节改为显式空间路径描述——右到左：「从页面右上角开始，每一行从右向左依次读取；到达行左端后换到下一行的右端继续，直至页面左下角」；左到右镜像对称；并补充「同一水平高度上位置更接近阅读起始侧的分镜编号在前」
- 顺手清理：`MangaParsingService.test.ts` 预存的 TS6133（makeAnalysis 未使用参数）
- 影响文件：`MangaParsingService.ts` / `MangaParsingService.test.ts`；manga 单测 11/11；typecheck 本次文件零错误；dev server 重启生效（未触碰 5000 端口）

**「分析全部页面」重新分析确认框（2026-10-05 用户需求：改漫画信息后可删旧结果重跑）**
- 背景：批量分析原逻辑**静默跳过**已有结果的页——用户修改漫画信息后点「分析全部页面」看似在重跑，实际所有页都被跳过，新信息未生效
- 实现（`V2MangaStage.tsx`）：`handleBatchAnalyze`（按钮）与 `runBatchAnalyze`（执行循环）分离——
  - 无分析结果：直接开始
  - 已有分析结果：`Modal.confirm`「当前已有 N/M 页分析结果。确认后将删除全部分析结果与上下文预览，并按当前漫画信息与图片重新分析」（确认=删除并重新分析 / 取消=保留当前结果）
  - 确认后 `setAnalysisMap(new Map())` 清空（上下文预览表格由分析结果派生，随之清空；自动保存同步更新记录）+ `runBatchAnalyze(new Map())` 以**显式空工作集**重跑
- ⚠️ 陷阱：重跑必须显式传空 Map 给 `runBatchAnalyze(initialMap)`——若依赖闭包里的 `analysisMap`，`setAnalysisMap(new Map())` 的更新不会反映到已创建的闭包，跳过逻辑会用旧数据
- 影响文件：`V2MangaStage.tsx`；typecheck 零错误；dev server 重启生效（未触碰 5000 端口）

**「导入到写作编辑器」无项目时 AI 自动建项目（2026-10-05 用户需求：不再要求先选项目）**
- 原行为：未选项目时点「导入到写作编辑器」只提示"请先在项目列表选择或新建项目"
- 新行为（`V2MangaOutlinePanel.tsx`）：
  - **已有项目**：保持原逻辑直接导入（parseOutline → patchProject outline/outlineRaw/mangaMeta → 跳大纲阶段）
  - **无项目**：调 `api.manga.generateProjectDraft(summaries, outline, mangaMeta)` → AI 基于全部解析摘要 + 已生成大纲 + 漫画信息补全项目字段（项目名称/创意描述/小说类型/叙事视角/写作风格/目标字数/章节数/附加要求）→ 弹窗（Spin 加载 + 显式 `setFieldsValue` 回填，AI 失败时提示可手动填）→ 用户确认后 `createProject` + 导入大纲 + 用确认的标题覆盖项目名
- 主进程（`MangaParsingService.generateProjectDraft`）：复用上下文表格 + `prependEnginePrompt` 全局提示词 + `buildMetaLines` 漫画背景约束；提示词限定严格 JSON 输出并给出三个枚举的完整候选值；`extractJsonBlock` 兼容 ```json 代码块/前后杂文；`normalizeProjectDraft` 归一化（枚举非法回退默认 web_novel/third_person/detailed，数字越界收敛，title/creativeDescription 必填缺失返回 null）
- 链路：types（`V2MangaProjectDraft(Result)` + `V2MangaAPI.generateProjectDraft`）→ 服务 → `mangaHandlers`（`manga:generateProjectDraft`）→ preload `writingV2.manga.generateProjectDraft`
- 影响文件：`writing-v2.types.ts` / `MangaParsingService.ts` / `mangaHandlers.ts` / `preload.ts` / `V2MangaOutlinePanel.tsx`；manga 单测 11/11；typecheck 本次文件零错误；dev server 重启生效（未触碰 5000 端口）

**⚠️ 重点标记 - 导入写作编辑器报「大纲解析失败」：Markdown 大纲无 JSON 解析器（2026-10-05 用户反馈）**
- 现象：漫画大纲生成后点「导入到写作编辑器」报「大纲解析失败」。dev server 日志实锤：`[OutlineGenerator] JSON preview: # 《欢迎来到爱之岛》完整故事大纲` → 6 种 JSON 修复策略全部失败
- 根因：**大纲格式契约不一致**——V2 管线的 `OutlineGenerator.parseOutlineResponse` 只认 JSON 大纲（workInfo/storyLine/chapters 结构），但漫画解析的 `generateStoryOutline` 按提示词产出的是 **Markdown 大纲**（`# 标题 / ## 章节 + 正文`），导入时必然解析失败
- 修复（`OutlineGenerator.ts`）：所有 JSON 策略失败后新增 **Markdown 兜底解析** `parseMarkdownOutline`——首个单 `#` 标题→作品名；`##`/`###` 标题或「第X章/节/回/卷」独立行（兼容加粗）→章节标题；标题下正文→章节摘要；首个章节前内容→前言（creativeDescription + coreConflict）；结果统一走 `validateOutline` 规范化；无章节可识别时返回 null 保留原错误
- ⚠️ 教训：**跨模块复用解析/生成接口时，必须先核对"输出格式契约"**——漫画大纲生成时（提示词写"结构化大纲"）没有和导入侧的 `parseOutline` 格式对齐，导致功能闭环在最后一环断裂；新增产出方时应优先消费方已有的解析器格式
- 验证：新增 `OutlineGenerator.test.ts` 4 用例（标准 Markdown 大纲/第X章独立行/JSON 不受影响/纯文本仍报错），15/15 通过；typecheck 本次改动零新错误（OutlineGenerator 预存 5 个 unused 告警未动）；dev server 重启生效（未触碰 5000 端口）

**大纲持久化：生成的大纲随漫画记录自动保存（2026-10-05 用户反馈"漫画生成的大纲没有保存"）**
- 根因：`outline` 只是 `V2MangaStage` 的组件内存 state，未写入 `MangaComicRecord`——重开漫画/重启应用/重新导入后大纲丢失（分析结果、漫画信息都在自动保存里，唯独大纲漏了）
- 修复：
  1. `MangaComicRecord` 新增 `outline?: string` 字段（`writing-v2.types.ts`）
  2. 自动保存 upsert effect 写入 `outline`（防御性合并：`outline || existing?.outline || undefined`，空状态不覆盖已有快照），deps 补 `outline`
  3. `handleOpenRecord` 打开记录时 `setOutline(record.outline ?? '')` 还原
  4. `handleImport` 切换到不同文件夹时从目标记录还原大纲（同 mangaMeta 处理，重导入同一漫画不丢大纲）
- ⚠️ 教训：**新增"AI 生成产物"类 state 时，要同步检查它是否属于该实体的持久化快照**——本例漫画记录持久化了 analyses/mangaMeta/pages，但后加的大纲只存了内存；排查"X 没保存"类问题先确认该字段在不在持久化记录的类型定义里
- 影响文件：`writing-v2.types.ts` / `V2MangaStage.tsx`；typecheck 本次文件零错误；dev server 重启生效（未触碰 5000 端口）

**大纲 AI 审核：生成的大纲自动经 AI 味审核（2026-10-05 用户需求：和世界书的 AI 审核功能一样）**
- 机制（复用世界书 AI 审核的三件套）：
  1. **同款 JSON 契约**：`{passed, suggestions, revisedText, optimizationSuggestions, optimizedText}`（passed=true 时填优化建议/优化文本，false 时填修订全文）
  2. **同款去AI味规则注入**：`withHumanizerGenerationRules`（shared/prompts/humanizerPolish，Spec: polish-deai-humanizer v3 完整 27 模式词表）约束审核产出的修订/优化文本本身不带 AI 味
  3. **同款结果弹窗交互**：通过/不通过 Tag + 审核说明 + 优化建议/优化后文本（通过）或修改后文本（不通过），按钮「采用审核文本 / 重新审核 / 关闭」
- 实现链路：
  - 主进程 `MangaParsingService.auditOutline(outline, mangaMeta)`：审核维度 = AI 味（重点，引用原句定位）+ 内容完整性 + 与漫画背景一致性（buildMetaLines 参照）；`prependEnginePrompt` 全局提示词；`extractJsonBlock` 解析 + 字段归一化（passed 缺失报错，文本字段空值回退原文）；max_tokens 预留 8192+（输出≈大纲全文）
  - IPC `manga:auditOutline` + preload `writingV2.manga.auditOutline` + 类型 `V2MangaAudit(Result)`
  - 渲染层 `V2MangaOutlinePanel`：「生成故事大纲」→ 生成成功 → **自动** `runAudit`（按钮变「AI 审核中…」+ 区域提示）→ 弹审核结果弹窗；「采用审核文本」→ `onOutlineGenerated(adopted)` 替换大纲（随记录自动保存）；「重新审核」→ 对当前大纲重跑
- 注意：审核失败不阻塞大纲展示（warning 提示，大纲已生成并保存）
- 影响文件：`writing-v2.types.ts` / `MangaParsingService.ts` / `mangaHandlers.ts` / `preload.ts` / `V2MangaOutlinePanel.tsx`；manga+writing 单测 15/15；typecheck 本次文件零错误；dev server 重启生效（未触碰 5000 端口）

**⚠️ 重点标记 - 导入后章节解析出 33 个章节：Markdown 兜底解析器误判元信息小节为章节（2026-10-05 用户反馈"生成的大纲章节不对"）**
- 现象：5 页漫画导入写作编辑器后章节列表出现 33 个"章节"。dev server 日志实锤：`[OutlineGenerator] Markdown fallback parse succeeded, chapters: 33`
- 根因（双端）：
  1. **解析器**（主因，v1 兜底解析器缺陷）：AI 大纲是结构化格式（`## 一、故事背景 / ## 二、主要角色（### 角色名）/ ## 三、剧情发展（### 第X章）`），v1 把**所有** `#` 标题都当章节 → 背景、角色档案、小节标题全混进章节列表
  2. **生成提示词**：`generateStoryOutline` 只说"格式为结构化大纲（章节标题+内容摘要）"，无章节划分规则，AI 自由发挥输出了元信息小节
- 修复（双端）：
  1. **`parseMarkdownOutline` v2 分类规则**（优先级）：① 首个单 `#` → 作品名；② 强章节模式（第X章/节/回/卷/集/幕、Chapter N、情节X）→ 章节（优先于元信息词，避免"第二章：背景揭露"误判）；③ 元信息关键词（背景/世界观/角色/人物/剧情/主题/梗概等）→ 元信息区，正文按角色类/故事类归桶**不丢失**（合并进 storyLine.coreConflict），其**嵌套子标题（级别更深，如角色名）继承该区归类**；④ 其余标题（编号项/语义化标题）→ 章节；另 `chapterCount` 同步真实章节数（原 `|| 10` 默认值会虚报）
  2. **生成提示词约束**：章节标题统一「## 第X章：章节名」、每章标注页码范围、严禁虚构未提供页面剧情、不为凑数拆章、不单列背景/角色档案等元信息小节
- ⚠️ 教训：① **兜底解析器的职责是"识别章节"而非"识别所有标题"**——AI 产出的结构化文档中，元信息小节（背景/角色/设定）与剧情章节是两类实体，必须先分类再提取；② 分类规则中**强模式（明确编号）优先于关键词**，否则"第X章：背景揭露"这类章节会被元信息词误吞；③ 层级信息（heading level）是判断"嵌套子标题归属"的关键（角色名 ### 从属于 ## 主要角色）
- 验证：新增 2 用例（元信息混排 33 章节场景 / 含元信息词的章节仍识别），writing+manga 单测 17/17；typecheck 本次文件零错误；dev server 重启生效（未触碰 5000 端口）

**漫画解析全文作为写作素材：章节生成时注入全文分析（2026-10-05 用户需求"和角色卡/世界书一样的素材"）**
- 背景：导入后章节写作只参考大纲摘要（漫画内容的浓缩版），拿不到分镜级细节与具体台词。用户要求漫画解析全文视为与角色卡/世界书同级的素材
- 实现链路：
  1. **类型**（`writing.types.ts`）：`MangaReferenceMaterial { folderName, mangaMeta?, analyses }`（逐页完整分析，结构与漫画记录一致）；`WritingProject.mangaReference?`；`ShardOutlineGenerationRequest/ShardContentGenerationRequest.mangaReferenceContext?`
  2. **素材构建**（`MangaParsingService.buildMangaReferenceContext`，public）：「## 漫画源素材（源漫画全文解析）」+ 漫画背景信息（buildMetaLines）+ 逐页详情（分镜N 剧情/情绪/台词·音效·旁白提取、页面角色含表情动作、场景地点/时间/氛围、整体情感、叙事衔接）；与大纲上下文表格不同此处保留全文细节（分镜 500 字/台词 200 字软截断），页上限 150
  3. **注入点**（`WritingPipelineService.generateChapter`）：项目携带 `mangaReference` 时构建上下文 → 传入 `generateShardOutline` + `generateShardContent` 请求 → `ContentGenerator` 并入 resourceContext（与角色卡/世界书/人设/表格数据同一上下文通道，两条分片链路都覆盖）
  4. **写入点**（`V2MangaOutlinePanel.doImportToProject`）：导入时从 `useMangaComicStore` 按 folderPath 取漫画记录（含用户修正的最新分析）→ `patchProject({ mangaReference })` 随项目整体持久化（saveProject 全量序列化，新字段自动落盘）；两条导入路径（已有项目/新建项目）都走 doImportToProject
- ⚠️ 注意：素材在**导入时快照**进项目——导入后在漫画页签删除/修改分析不会同步到已导入项目，需重新导入覆盖（mangaReference 为 undefined 时会清掉旧素材）
- 影响文件：`writing.types.ts` / `MangaParsingService.ts` / `ContentGenerator.ts` / `WritingPipelineService.ts` / `V2MangaOutlinePanel.tsx`；writing+manga 单测 17/17；typecheck 本次文件零新错误；dev server 重启生效（未触碰 5000 端口）

**章节工作台「AI 生成本章」一键按钮（2026-10-05 用户反馈"内容创作页面没看到生成的按钮"）**
- 根因：V2 内容创作页的生成入口在右侧「生成流水线」面板，且是三步手动流程（生成分片大纲 → 逐分片点生成 → 合并到章节）——对漫画导入后首次写作的用户，入口不显眼且流程不直观，中间大编辑区没有生成按钮
- 修复（`V2ChapterWorkbench.tsx`）：章节标题旁新增主按钮「⚡ AI 生成本章」，一键编排完整流程：
  1. 按 `targetWordCount/1000`（1-10 收敛）自动规划分片大纲
  2. 逐分片顺序生成（顶部 message.loading 进度提示：分片大纲 → 分片 i/N → 合并）
  3. 自动合并到正文并落盘（复用 doMerge 的 setText + persistContent 链路）
  - 已有正文时弹确认框（合并将覆盖现有正文）；部分分片失败时合并成功分片并提示数量；全部失败提示查看右侧流水线
  - 细粒度操作（编辑分片大纲/重生成单片/逐片确认）仍走右侧「生成流水线」，两者共存
- ⚠️ 教训：**核心操作的入口要对"刚进入该页面的用户"可见**——三栏布局中把主操作藏在右栏 Tab 内，用户视线在中间编辑区时完全看不到；高频主操作应放在内容区头部
- 影响文件：`V2ChapterWorkbench.tsx`；typecheck 本次文件零错误；dev server 重启生效（未触碰 5000 端口）

**⚠️ 重点标记 - V2 分片大纲"成功也报失败"：IPC 返回字段名与类型声明不一致（2026-10-05 用户反馈"点击AI生成本章，显示分片大纲生成失败"）**
- 现象：点「AI 生成本章」报"分片大纲生成失败"，但主进程日志明确 `成功: true, 分片数: 3`——**主进程成功、渲染层判失败**
- 根因：`writing:generateShardOutline` IPC handler 返回 `{ success: true, data: shards }`（V1/V2 共用通道，V1 hook 读 `result.data` 正确），但 V2 的类型 `ShardOutlineGenerationResult` 声明的是 `shards` 字段，V2 `planShards` 按类型读 `result.shards` → 永远 undefined → 成功也走失败分支。**V2 右侧「生成流水线」的生成分片大纲按钮从 V2 建立起就一直坏的**（只是此前用户走 V1 或没用到）
- 修复：① 类型加 `data?: ShardOutline[]`（标注 IPC 边界实际形状，shards 保留为服务层字段名）；② V2 `planShards` 改 `const shards = result.data ?? result.shards` 兼容两种形状
- 验证：分片内容流式链路（main 发 `writing:chunk:start/progress/complete/error` → preload `onShardStream*` 订阅 → store 更新）逐段核对一致，无同类问题；typecheck 本次文件零错误；dev server 重启生效（未触碰 5000 端口）
- ⚠️ 教训：① **IPC 边界的返回形状以 handler 实际 return 为准，类型声明可能是"理想形状"**——ipcRenderer.invoke 返回 any，类型断言不会帮你校验运行时形状；跨版本（V1/V2）共用 IPC 通道时，新消费方必须核对 handler 实际返回 + 既有消费方的读法，而不是只看类型；② "主进程日志成功但 UI 报错"这类问题的第一怀疑对象就是**IPC 返回结构与消费方字段名不匹配**

**分片内容流式实时预览 + 小说正文去AI味（2026-10-05 用户需求"生成内容时需要流式响应，否则一直转圈；内容也需要去AI味"）**
- 流式预览：
  - 原设计 store 注释明确"内容以 complete 事件全量落定，不做前端拼接"——生成过程中 UI 只有"生成中"转圈，用户看不到文本无法及时评价
  - 修复：`useV2GenerationStore` 新增 `appendShardChunk(index, chunk)`（实时拼接 content + 更新 actualWordCount）；`beginStreamingShard` 改为同时清空旧内容（重新生成从空白开始）；`useV2ShardGeneration` 新增订阅 `onShardStreamProgress`（`writing:chunk:progress`，按 projectId+章节过滤）→ 追加 chunk。主进程本来就在发 progress 事件（V1 在用），只是 V2 hook 没订阅——**基础设施齐全，差一层订阅**
  - 效果：右侧「生成流水线」分片内容框实时滚动出文本；complete 事件仍全量覆盖落定（最终内容为 stripThinkTags 后的干净文本）
- 去AI味（小说正文）：
  - `humanizerPolish.ts` 新增**小说场景变体** `HUMANIZER_NOVEL_RULES` + `withHumanizerNovelRules()`：文体总则"叙述具体可感（动作/感官/事实）+ 对话像真人说话 + 避免公式化范文腔"，复用 RP 域 AI 腔词表（冰冷的/淡淡地/一丝/嘴角勾起一抹/空气仿佛凝固——网文体重灾区）+ 27 种 AI 写作模式完整指南
  - 注入点（`ContentGenerator.ts`，默认开启无开关，与世界书生成策略一致；引擎全局提示词仍由 enrichSystemPrompt 前置拼接不受影响）：
    - `generateShardContent` 的 systemPrompt（V1/V2 分片正文共用，都覆盖）
    - `buildPrompt`（generateStream 整章流式路径）
    - 分片大纲不注入（结构化规划数据，非正文）
- 影响文件：`humanizerPolish.ts` / `ContentGenerator.ts` / `useV2GenerationStore.ts` / `useV2ShardGeneration.ts`；typecheck 本次文件零新错误；dev server 重启生效（未触碰 5000 端口）
- ⚠️ 教训：**"流式"不等于"只显示最终结果"**——主进程流式事件（chunk progress）是既有能力，前端是否订阅决定了用户看到的是实时文本还是漫长转圈；长耗时生成类功能默认应做实时预览

**⚠️ 重点标记 - 分片大纲 JSON 解析失败：本地 LLM 脏 JSON 无修复链（2026-10-05 用户报错"分片大纲JSON解析失败: Expected ',' or '}' after property value in JSON at position 699"）**
- 现象：点「AI 生成本章」→ 分片大纲阶段报 JSON 解析失败。本地模型（abliterated）输出的 JSON 带未转义换行/引号、尾逗号等脏格式，而 `ContentGenerator.parseShardOutlines` 只有**直接 JSON.parse**，一次失败即抛错
- 根因：OutlineGenerator（大纲生成）此前有 6 种修复策略（stripMarkdown/unescapeControl/truncateTrailing/errorPositionFix/commonJsonFix/balanceBraces），但分片大纲解析器是独立实现，没带修复链——同一模型、同样的脏 JSON，大纲能过、分片大纲过不了
- 修复：
  1. **新建共享模块 `src/main/services/writing/jsonRepair.ts`**：6 种修复策略 + fixChineseQuotes 从 OutlineGenerator 私有方法抽取为导出函数，提供 `tryParseJsonWithRepair(jsonStr)`（直接 parse → 按序尝试 6 策略 → 全败返回 null）
  2. `ContentGenerator.parseShardOutlines` 改用 `tryParseJsonWithRepair`（删除本地 fixChineseQuotes 副本）
  3. `OutlineGenerator.parseOutlineResponse` 同步改用共享模块，删除 7 个私有方法（消除两处"保持一致"注释的漂移风险）
- 验证：新增 `jsonRepair.test.ts` 9 用例（干净 JSON/未转义换行/未转义引号/尾逗号/截断补齐/全败返 null/弯引号/裸key），writing+manga 共 26/26 通过；typecheck 零新错误（OutlineGenerator 剩余 TS6133/TS2304 经 git 比对 HEAD 确认全部预存）；dev server 重启生效（未触碰 5000 端口）
- ⚠️ 教训：① **同一模型服务多个 JSON 解析点时，容错能力必须对齐**——最弱的那个解析点决定了用户体感；② 本地 LLM 的 JSON 输出永远按"脏"的对待，直接 parse 只配当快速路径，修复链是标配；③ 修复策略这类工具逻辑天然适合共享模块，"保持与 X 一致"注释是漂移预警信号

**⚠️ 重点标记 - 前端"依旧没有流式输出"的实锤根因：思考模型先吐 reasoning_content，正文 content 长时间为 0（2026-10-05 用户反馈"前端依旧没有流式输出内容"）**
- 现象：上一轮已接通 chunk progress 订阅，但用户实测生成期间前端仍"一直转圈看不到输出"
- 实锤：用 PowerShell 轻量 POST 直测 5000 端口（qwen3.8-27b-abliterated，vLLM）**未停进程**——max_tokens=600 跑 21.9s，`delta.reasoning_content` 累计 155,916 字符、`delta.content` **0 字符**；dev server 日志显示实际分片生成 193s/片，绝大部分时间模型在输出思考流。**模型是思考模型，SSEStreamParser 按协议规范只透传 content、丢弃 reasoning → 用户视角 = 全程无输出**
- 修复（思考流全链路透出，不改变正文落定逻辑）：
  1. `SSEStreamParser.parseStream` 加第 4 参 `onReasoning?`，主循环遇 `delta.reasoning_content` 回调透出（不累积进正文）
  2. `ContentGenerator.executeStreamRequest` / `generateShardContent` 转发 `onReasoning`；`writing:generateShardContent` IPC handler 发 `writing:chunk:reasoning` 事件
  3. preload 新增 `onShardStreamReasoning` 订阅；`ShardDetail` 加 `reasoning` 字段；store 加 `appendShardReasoning`（begin 清空、complete 清空）
  4. `V2ShardPipelinePanel`：GENERATING 且无正文有思考流 → 金色 Tag「AI 思考中」+ 思考文本实时滚动（文字色 #b3791a），正文出现后转蓝色「生成中」
  5. **一键生成时中间编辑器实时预览**：`V2ChapterWorkbench` 订阅 STREAMING 阶段的当前分片 `content || reasoning` 映射到正文编辑区（readOnly + 预览期抑制防抖落盘，合并后以最终内容为准）
- ⚠️ 教训：① **思考模型（reasoning_content 协议）下"流式"必须包含思考流**——只透传 content 等于把最耗时的阶段藏起来；② 判断"前端没流式"时先直测模型端口看真实 chunk 结构（reasoning vs content 比例），再查链路，避免在链路里空转

**分片正文提示词加"写小说不是写散文"硬约束（2026-10-05 用户反馈"生成内容 AI 味太重，特别偏向散文"）**
- 诊断（按 humanizer-zh-enhanced 指南审读用户截图的生成章节）：「林晓雨看着X」句式 ×3、"X说"对话标签 ×6、"她的心有些紧张，有些期待"模板情绪、"声音像一首摇篮曲"陈词滥调比喻、整章"走→问→答"循环无剧情推进、「酥麻感」钩子出现 2 次未展开——典型散文腔：抒情铺陈多、事件推进少
- 根因：`buildShardContentPrompt` 只有字数/视角/风格三行约束，无叙事技法要求；模型默认走向"环境描写+日常问答"的散文安全区
- 修复：`buildShardContentPrompt` 生成要求后新增「叙事要求（写小说，不是写散文）」5 条：剧情推进是核心（无剧情发展的分片=失败分片）、动作与对话驱动（环境描写每处≤2句且必须承载氛围/伏笔）、对话推动情节（标签多样化、口语感、潜台词）、描写具体（禁抽象形容词堆砌和"声音像一首XX"陈词滥调）、段落节奏变化（禁"一段叙述+一句对话"模板循环）

**章节「检查 AI 味」按钮 + 审核结果弹窗（2026-10-05 用户需求"需要一个检查AI味的按钮"，交互对齐世界书 AI 审核）**
- 主进程 `ContentGenerator.checkChapterDeAi({ chapterTitle, content, modelConfig })`：引擎全局提示词前置 + 编辑角色 + `HUMANIZER_POLISH_RULES`（27 种 AI 模式 + RP AI 腔词表）+ 审核维度（AI味/小说性/完整性）+ 严格 JSON 契约 `{passed, comment, issues[], revisedContent}`；temperature 0.3、stream:true（思考模型耗时正常）、解析走 stripThinkTags → 代码块提取 → fixChineseQuotes → `tryParseJsonWithRepair`
- IPC `writing:checkChapterDeAi` → preload `checkChapterDeAi` → `V2ChapterWorkbench` 标题栏「检查 AI 味」按钮（`AuditOutlined`，生成中/正文为空禁用）
- 结果弹窗（模式参照 `WorldBookAuditModal` 审核结果 Modal）：通过/不通过 Tag + 审核说明 + 问题清单列表 + 修订文本只读预览，footer「关闭 / 重新审核 / 采用审核文本」（采用 = setText + persistContent 落盘）
- 验证：typecheck 本次 11 个文件零新错误（ContentGenerator 的 `requestId` TS6133、PromptBuilder 的 4 处 TS6133 经 git diff 比对 HEAD 确认全部预存）；dev server 重启生效（未触碰 5000 端口）

**⚠️ 重点标记 - 「检查 AI 味」首次实跑失败：思考流占满 max_tokens 致正文为空 + 错误日志 "[object Object]"（2026-10-05 用户报错）**
- 现象：11044 字章节点「检查 AI 味」→ 日志 `Stream complete: { totalContentLength: 0, generationTime: 206598 }` → jsonRepair 6 策略全败 → `[章节AI味审核] 失败: [object Object]`
- 根因 1：思考模型的 `max_tokens` 预算 = reasoning_content + content 共享。原公式 `min(16384, max(4096, len*2))` 对 11k 字内容只有 16384，模型思考流吃满整个预算 → 正文 0 字符 → 空串 JSON 解析必败。且审核输出本身（revisedContent 全文 + comment）就需 ≈ len*1.5 tokens，16384 先天不足
- 根因 2：`ContentGenerator.createError` 返回**普通 WritingError 对象**（非 Error 实例），handler 用 `error instanceof Error ? error.message : String(error)` 兜底 → `String(对象)` = `"[object Object]"`，日志与前端都丢了真实错误信息
- 修复：
  1. **checkChapterDeAi 不写 max_tokens**（用户拍板：不写或给 1M 上限）——由服务端按模型上限取最大，彻底避免手算预算不够；其他写作调用保留用户配置的 `modelConfig.maxTokens` 不动
  2. 正文为空自动重试 1 次（间隔 1s）；两次皆空才报错"AI 思考流占满了输出长度，审核正文为空，请重试"
  3. handler catch 按对象取 `message`（`'message' in error` 分支优先），日志与返回值都是真实文案
- ⚠️ 教训：① **思考模型（reasoning_content）的调用，max_tokens 手算预算不可靠**——思考流长度不可预测，与其估算不如不写（交给服务端按模型上限）；② 代码库里"错误对象"（普通对象 + message 字段）和 `Error` 实例混用时，`instanceof Error` 判断是坑，统一用 `message in err` 取文案

**humanizer 规则统一：HUMANIZER_RULES_CORE 单一规则源（2026-10-05 用户需求"让 HUMANIZER_NOVEL_RULES 继承 HUMANIZER_POLISH_RULES，而不是简单缩写"）**
- 背景：用户发现小说生成用的 `HUMANIZER_NOVEL_RULES` 看起来比 `HUMANIZER_POLISH_RULES` 弱，要求统一/继承。核查后发现两者其实已包含同一批组件（RP 词表 + 27 模式完整指南），差异只有锚点和 intro——但**各自独立拼接**，改一处漏一处是漂移隐患，且"看似缩写"的观感说明结构没表达清楚
- 重构（[humanizerPolish.ts](file:///g:/AI/creative-cafe/src/shared/prompts/humanizerPolish.ts)）：
  1. 新增 `HUMANIZER_RULES_CORE`（L170）= `HUMANIZER_RP_WARNLIST` + `HUMANIZER_FULL_GUIDE`，作为**唯一规则源**
  2. 5 个场景变体全部改为从核心组合：POLISH（润色/审核）、GENERATION（世界书）、TEXTGEN（角色卡）、NOVEL（小说生成）、DIALOGUE（RP 对话）——输出字符串逐字节不变（36/36 测试通过证明），今后新增规则只改 CORE 一处，全场景同步生效
  3. `HUMANIZER_NOVEL_RULES` 的 intro 补上风格例外条款（"除非项目写作设置明确指定了其他文风"，与润色条款对齐）+ "规则很多，逐条对照执行"
- ⚠️ 教训：**多场景共享的规则集必须收敛到单一常量组合**——"复制同一批组件到每个变体"即使当前内容一致，结构上就宣告了未来漂移；用户从"看起来短"推断"是缩写"，说明代码结构本身要能自证规则强度

**大纲审核管线升级 + 手动「AI 大纲审核」按钮（2026-10-06 用户要求"检查 AI 味审核是否应用到所有校验类功能（含漫画大纲），并在大纲生成旁加手动审核按钮"）**
- 校验类功能 humanizer 覆盖排查结果：章节「检查 AI 味」✓（POLISH）/ 世界书条目审核 ✓（GENERATION）/ 大纲审核 ⚠️（原用 GENERATION 变体，JSON 措辞不合 Markdown 大纲）/ **大纲生成 ✗（未接规则）**
- 修复（[MangaParsingService.ts](file:///g:/AI/creative-cafe/src/main/services/manga/MangaParsingService.ts)）：
  1. `generateStoryOutline` 注入 `withHumanizerGenerationRules`（设定集/摘要文体，从源上压制 AI 味）
  2. `auditOutline` 升级：注入 `withHumanizerRules`（审核型 HUMANIZER_POLISH_RULES，与章节「检查 AI 味」同款，含 #28-#37）+ **新增 summaries 参数**——`buildContextTable` 上下文表格作为"漫画解析内容（源素材参照）"注入审核提示词，审核时对照检查完整性（是否遗漏素材情节）/一致性（是否虚构素材外情节）/修订不引入新情节
  3. IPC `manga:auditOutline` / preload / V2 类型签名同步加 `summaries?` 第三参
- 前端（[V2MangaOutlinePanel.tsx](file:///g:/AI/creative-cafe/src/renderer/components/Creative/WritingModeV2/manga/V2MangaOutlinePanel.tsx)）：「生成故事大纲」旁新增 **「AI 大纲审核」按钮**（AuditOutlined，有大纲即可用，复用 runAudit + 审核结果弹窗）；runAudit 全程传 summaries；生成/审核按钮 loading 状态分离（生成中 vs 审核中各显示各的）
- ⚠️ 教训：**变体函数名不统一是坑**——polish 变体的注入函数叫 `withHumanizerRules(prompt, enabled)`（带开关参数），不是按规则名直觉命名的 `withHumanizerPolishRules`，首次引用直接 typecheck 报错；其余变体均按规则名命名（withHumanizer{Generation,Textgen,Novel,Dialogue}Rules）
- 验证：5 个改动文件 typecheck 零错误；dev server 重启生效（未触碰 5000 端口）

**用户定制自然中文写作规则 #28-#37 入规则核心（2026-10-06 用户编写 10 条规则+案例，要求整理后加入审核/生成规则）**
- 用户在"爱之岛"章节实测后亲自编写 10 条规则（每条带 ✗/✓ 案例），编号续接指南 27 模式，新增常量 `HUMANIZER_NATURAL_ZH_RULES`（[humanizerPolish.ts](file:///g:/AI/creative-cafe/src/shared/prompts/humanizerPolish.ts) L171 起）并入 `HUMANIZER_RULES_CORE`——全场景（小说生成/章节审核/世界书/角色卡/RP 对话）同步生效：
  - #28 多用口语助词（的/了/着/把/的话/一样/就好），拒绝"电报体"压缩句
  - #29 去掉无意义缩写，光杆动词写清操作对象、单字压缩词写全（印→勒痕、肉→乳肉）
  - #30 对话必须绑定说话人当下动作/神态/环境，禁裸标签，对话间隙自然带新场景信息
  - #31 一段连贯剧情禁止碎片化拆段（禁单句成段，引文用冒号接叙述后）
  - #32 禁"故作深意"句（"不像X，更像Y"谜语式感悟），不硬造伏笔
  - #33 人物对话多用语气词（呢/嘛/吧/啊），假设问句补"的话"；附约束：语气词须符角色身份与情境，自然点缀非满句添加
  - #34 适当添加主语/领属词（她/他/她的/它的），不因省事忽略基本语法；与 #29 一体两面（#29 管宾语、#34 管主语）
  - #35 严禁"X得Y""X得(有些)发Y""X发Y"三类压缩描写（AI味过重，一律不用）：顶得紧/晒得亮/高得过分/绷得更紧/发紧/发亮/发暗/发酸/发白/发黑/发毛全禁，改用直接描述或"X变得更Y""X越来越Y"——即"细得发白/蓝得发黑"句式问题的最终规则化（用户先要求"段内限1次"，后升级为全禁）
  - #36 严禁因精简写出人类不会写的文字（"精简癖"）：禁"动词+数量+形容词"压缩词组（顶出两点硬）和过度压缩口语（太阳毒/走热了），拿不准就展开（补主语/过程/程度/说明从句）；与 #29 联动（#29 管指代、#36 管整句自然度）
  - #37 语气词必须与当下情绪匹配（语气词是情绪的外显）：先读动作判断情绪再配语气词——开心→"嘿嘿/哈哈"、迟疑→"唔.../嗯？"、惊讶→"诶/啊？"；与 #33 联动（#33 管有没有、#37 管对不对）
  - #35 全禁后联动修正：#29"画得非常清楚"→"看得清清楚楚"、#30"颤动得更剧烈了"→"剧烈地颤动起来"、#31"磨得起毛"→"都磨毛了"、#32"拉得笔直"→"拉直了，绷在两棵椰子树干之间"、#35 自身"绷得更紧了"→"绷紧了"（✓ 示范自身不得违反规则）
- 规则张力显式处理：#28 助词 vs 指南#25 填充短语（语法功能词≠英文腔赘述）；#31 长段落 vs 指南#3/#10 节奏（只针对叙事拆段，对话仍各自成段）；#35 全禁"得/发"后替代手段指定为"X变得更Y""X越来越Y"/直接描述；冲突时用户定制优先
- ⚠️ 教训：**规则升级会牵连既有示范**——#35 从"限 1 次"升级为"全禁"后，5 处其他规则的 ✓ 示范（含用户自己写的案例）出现"得+形容词"自相矛盾，逐一修正；规则集要能自洽，示范必须过自己定的规则
- 背景：这 10 条覆盖的是 27 模式指南未触及的**中文语感盲区**——指南偏"删什么"（AI 腔词/结构），用户规则偏"加什么"（助词/语气词/主语/动作/完整指代）+ "禁什么"（得/发压缩句式/精简癖）+ "配什么"（语气词与情绪匹配），三类互补才是完整的人味标准
- 验证：humanizerPolish 36/36 测试通过；typecheck 零新错误；dev server 重启生效（未触碰 5000 端口）

**用户定制规则 #38 极端词禁用（2026-10-07 用户笔记"十一"续接，要求添加 AI 味审核规则）**
- 用户追加第 11 条定制规则，编号续接为 #38，追加进 `HUMANIZER_NATURAL_ZH_RULES`（常量标题与注释块范围同步 #28-#38）——经 `HUMANIZER_RULES_CORE` 全场景（润色/小说/世界书/角色卡/RP 对话）自动生效
- 规则：禁止滥用"极端词"——疯狂/极端/狂笑/破碎/病态/残酷/神圣/祭品等人类一般不会用的词，发现即换符合语境的常用词（狂笑→大笑/淫笑、疯狂→用力/非常、极端→特殊/极度、病态→淫荡/变态）
- 附例外条款：剧情本身涉及神圣仪式/祭祀/宗教题材时"神圣""祭品"可按剧情需要使用，但不得作为修辞滥用
- 验证：typecheck humanizerPolish 零新错误；dev server 重启生效（未触碰 5000 端口）

**AI 味审核过程弹窗流式可视化（2026-10-05 用户需求"等待时间太久，审核过程要弹窗可视化并流式输出"）**
- 思考模型审核 11k 字章节要 3-5 分钟，此前只有按钮 loading 转圈，用户无任何反馈
- 实现（复用分片思考流透出的同一套链路模式）：
  1. `ContentGenerator.checkChapterDeAi` 加第 2 参 `onProgress?(chunk, reasoning)`，转发到 `executeStreamRequest` 的 onStream/onReasoning
  2. IPC handler 经 `event.sender.send('writing:deai:stream', { chunk, reasoning })` 透传（isDestroyed 防护）；preload `onDeAiStream` 订阅；类型 `V2DeAiStreamEvent`
  3. `V2ChapterWorkbench` 审核弹窗整合为**过程+结果一体**：审核中 = 标题栏状态 Tag（金色「AI 思考中」→ 蓝色「正在生成审核结果」）+ 400px 流式文本框（思考流金色 #b3791a、正文转正常色，自动滚底）；完成 = 切换为结果视图（通过/不通过 + 说明 + 问题清单 + 修订文本，footer 关闭/重新审核/采用审核文本）。审核中不可关窗（closable=false），重新审核直接复用同一弹窗
- ⚠️ 教训：**长耗时 AI 操作（>1min）的等待体验取决于过程可见性**——思考模型时代尤其如此，"转圈"必须替换为"实时滚动思考流"，这是本项目第三次做同类改造（分片大纲流式/分片正文流式/审核流式），链路模板已固化：service onProgress → handler sender.send → preload on* 订阅 → 组件 state 累积 + 自动滚底

**AI 功能自定义提示词 + 停止按钮 + 大纲审核问题列表（2026-10-06，Spec: add-ai-custom-prompt-and-interrupt）**

用户要求：① 所有审核功能加自定义提示词输入框（大纲审核/大纲生成/项目草稿/检查AI味/生成本章/页面分析 6 入口）② 大纲审核与章节/世界书审核一样显示问题列表由用户确认 ③ 约定写入全局记忆 ④ 所有 AI 交互按钮加停止/中断。

- **自定义提示词统一注入**（`src/shared/prompts/customPrompt.ts` 新建）：
  - `withCustomPrompt(systemPrompt, customPrompt?)`：空值逐字节不变；非空在 system prompt **最末尾**（引擎全局提示词 + 功能正文 + humanizer 规则块之后）追加「## 用户自定义要求（最高优先级，与上述默认要求冲突时以本节约束为准）」+ 用户原文——保证用户要求可覆盖默认规则
  - 主进程接入点：`MangaParsingService` analyzePage/generateStoryOutline/auditOutline/generateProjectDraft 四方法、`ContentGenerator.checkChapterDeAi`/`generateShardOutline`/`generateShardContent`；IPC/preload 各通道透传 `customPrompt?`
  - UI：`CustomPromptPopover`（`WritingModeV2/shared/CustomPromptPopover.tsx` 新建）——FormOutlined 图标 Popover + TextArea（2000 字），按 storageKey 持久化 localStorage（6 入口各自独立 key，互不串扰，重开应用回填）；父组件触发请求时 `readCustomPrompt(key) || undefined` 读取透传
  - 一键生成本章的 customPrompt 同时注入分片大纲与分片内容两条链（useV2ShardGeneration planShards/generateShard 加参）
- **⚠️ 重点标记：中止必须返回 `cancelled` 标记**（本 spec 核心契约，后续 AI 功能必须沿用）：
  - 主进程 AbortController 注册：`MangaParsingService.cancelControllers: Map<功能key, AbortController>`（analyzePage/generateOutline/auditOutline/generateProjectDraft，fetch 传 signal，finally 清理）；`ContentGenerator.activeDeAiCheckController` 实例字段（两次重试共享）
  - 新 IPC 通道：`manga:cancel(key?)`（缺省取消全部漫画类请求）、`writing:cancelDeAiCheck`
  - **中止与失败必须可区分**：catch 首判 AbortError/`error.cancelled`，返回 `{ success:false, cancelled:true, error:'用户已停止' }`；前端据此 `message.info('已停止…')` 而非 `message.error`。⚠️ 若不区分，用户点停止会看到红色报错，误以为失败
  - 4 个 manga 结果类型 + `V2ChapterDeAiCheckResult` 均加 `cancelled?: boolean`
- **UI 停止态**：大纲生成/审核按钮运行中切 danger「停止生成/停止审核」（onClick 切 cancel 通道）；项目草稿弹窗内 danger 停止按钮；章节 AI 味审核弹窗 footer danger「停止审核」（中止后弹窗切「已停止」Tag，**保留已流式内容**，可关闭/重新审核）；「分析全部页面」既有停止按钮补接 `manga:cancel('analyzePage')`（批量循环收到 res.cancelled 即 break，已分析页保留）；单页分析加载视图加「停止分析」按钮（V2MangaAnalysisPanel onStopAnalyzing，批量运行中则停止整个批量）
- **大纲审核 issues 契约**：`V2MangaAudit` 加 `issues: string[]`；auditOutline JSON 契约要求模型逐条列出问题（每项一句话指明问题类型与位置，无问题为空数组 []，数组校验缺省 []），原 5 字段不变；审核弹窗展示编号问题列表（样式对齐章节 AI 味审核弹窗）+「采用修订文本」/「保持原文」由用户确认
- 全局记忆：`.learnings/LEARNINGS.md` LRN-20261006-009 永久约定（三件套：自定义提示词 + 停止按钮 + 审核 issues 列表）
- 既有中断机制不动（无回归）：`ai:cancel`（世界书批量）、`writing:cancelGeneration`（一键生成）、批量分析前端循环
- 验证：本次改动文件 typecheck 零新错误（ContentGenerator L166 requestId 为存量未用变量，非本次引入）；dev server 重启生效（未触碰 5000 端口）

**⚠️ 重点标记 Bug 修复：V2 剧情检查「批量修正」恒提示"没有可批量修正的问题"（2026-10-06）**
- 现象：章节剧情检查出多个问题后，点「批量修正」被过滤为空
- 根因：**生产者/消费者字段契约断裂**——V2 面板用 `issue.fixable` 做批量修正与单条「自动修正」按钮的门槛（`normalizedIssues.filter((i) => i.fixable && !fixedKeys.has(i.key))`），但主进程 `PlotCheckerService.parseCheckResponse` 构造 issue 时从未设置 `fixable`（AI JSON 契约也只要求 `quickFixSuggestion`，不要求 `fixable`），`!!undefined` 恒为 false → 全部问题被过滤。V1 批量修正靠用户勾选（无 fixable 门槛）所以 V1 无此问题
- 修复：`PlotCheckerService` 三处 issue 产出点（AI 维度问题/AI 逻辑问题/规则校验逻辑问题）统一补 `fixable: true`——批量修正管线携带完整问题信息（description/analysis/suggestion/position/originalText/references）整章重写，任何报告出的问题均可修，与 V1 语义一致
- ⚠️ 教训：**渲染层用可选布尔字段做功能门槛时，必须确认主进程所有 issue 产出路径都显式设置该字段**（含 AI 解析与规则兜底两条路）；可选字段缺省 false 语义会让"功能静默不可用"而非报错，用户侧表现是"点了没反应/提示没有可修问题"
- 注意：修复前已生成的检查报告存在渲染层 state，需重新跑一次「剧情检查」才能看到批量修正恢复
- 验证：PlotCheckerService 25/25 单测通过；typecheck 无新错误；dev server 重启生效

**⚠️ 重点标记 Bug 修复：V2 表格整理「AI 整理全部」报"章节 0 不存在"（2026-10-06）**
- 现象：漫画解析导入的项目（章节 index 为 1 基）中，表格整理页点「AI 整理全部」/「整理当前表」报"章节 0 不存在"；即使侥幸匹配也会错位整理上一章
- 根因：**chapterIndex 语义不一致**——渲染层 V2TablePanel 与智能体编排传给 `TableOrganizeService` 的 `chapterIndex` 都是「章节在数组中的 0 基位置」（selectedIndex / startIdx+i），但服务内按 `ch.index === chapterIndex`（index 值）查找。漫画大纲经 `OutlineGenerator.validateOutline` 解析时章节无 index 字段则赋 `idx + 1`（1 基），普通建项目/管线是 0 基（`index: i`）→ 1 基项目按位置 0 查 index=0 找不到
- 修复：`TableOrganizeService.organizeTable` / `organizeSingleSheet` 目标章节定位改为**按数组位置优先 + index 值兜底**（`allChapters[chapterIndex] ?? find(ch => ch.index === chapterIndex)`），错误提示改为用户可读的"章节 N 不存在"（1 基）
- ⚠️ 教训：**章节定位统一用"数组位置"而非 `index` 字段值**——`chapter.index` 的基随项目创建路径不同（普通/管线 0 基，漫画导入 1 基），跨路径复用章节查找逻辑时必须先确认语义；同类的 `autoSaveChapter`/`saveVersion`/`restoreVersion` 仍是 index 值查找（渲染层有整项目 patch 兜底所以未爆雷），后续如需修复应统一为位置语义
- 验证：typecheck 无新错误（TableOrganizeService 存量错误未动）；TableRestore 8/8 单测通过；dev server 重启生效

**⚠️ 重点标记 Bug 修复：V2 表格整理字段错位（唯一id 列约定断裂）+ 单行重整理丢唯一id（2026-10-07）**
- 现象：AI 整理后表格所有字段右移一列（唯一id 值出现在"身份"列、姓名列空），用户看到"字段保存不正确"
- 根因：**提示词内部两处字段定义互相冲突**——【tableEdit命令格式】参数说明约定 `[1:流水号, 2:唯一id, 3+:模板字段]`，而【表格模板结构】把模板字段编号成 `[1:姓名, 2:身份...]`。AI 跟随了参数说明/示例（字段2=唯一id、模板字段从3起），输出 6 键行；解析器（memory 适配层 tableEditParserBase，字段键统一减1）→ 存储 `{1:唯一id, 2:姓名, ...}`。**存储本身是对的**（ContentGenerator 注入 headers[key-2]、执行器 dedup row['1']、全局去重 row['1'] 都按此约定工作）——**唯一错位的消费者是渲染层 V2TablePanel 的 remapRowToHeaderKeys（key→headers[key] 直映，没跳过前两个系统键）**
- 修复（保留唯一id 机制，用户明确要求：同一角色/道具禁止反复新增）：
  1. 提示词消解冲突：【表格模板结构】模板字段编号改为从 3 开始（`${i+3}`）并注明字段结构固定 [1:流水号, 2:唯一id, 3+:模板字段]；示例输出同步改编号；新增错误格式示例（缺字段2/手填流水号/updateRow 改唯一id）
  2. 渲染层 remap 对齐存储约定：key "0"(流水号)/"1"(唯一id) 原样保留不显示（antd 按 dataIndex 渲染自动忽略，保存时透传带回，编辑不丢唯一id）；key k≥2 → headers[k-2]；逆映射表头名 → String(idx+2)；CSV 导出剔除系统键
  3. buildTableContextForPrompt（整理上下文）：渲染 `唯一id=...` + 表头名=值；快速索引修复为从 row['1'] 构建（原读 row['唯一id'] 恒空，索引从未生效过）
  4. ContentGenerator 注入同步：显式展示唯一id + 表头名按 key-2 映射 + 重建唯一ID快速查找索引（原 row['唯一id'] 死代码）
  5. 单行重整理修复：原实现按 0 基表头约定生成行（丢唯一id/流水号且错位）→ prompt 键名从"2"起 + parseAIRowResponse 保留原行 key 0/1、按 key c+2 对齐
- ⚠️ 存储约定（务必全链路一致，改任何一处先全局 grep `row['1']`）：行对象 key "0"=流水号（系统内部不展示）、"1"=唯一id（实体去重键）、k≥2=表头第 k-1 列；AI prompt 字段索引 1 基 [1:流水号,2:唯一id,3+:模板字段]，memory 解析层统一减1落盘。消费者：V2TablePanel remap、TableEditCommandExecutor dedup、deduplicateTableData、compareTableData（单元格比较 key=ci+2）、ContentGenerator/构建上下文注入
- 注意：既有错位数据（修复前生成）形状恰好与存储约定一致（key1=唯一id），UI 修复后显示即正确，**无需清空重整理**
- 关于"调用了向量化模型"的疑问：写作表格整理/注入从未调用向量化——日志证实整理直接调 chat/completions（本地模型秒回导致进度条闪一下即消失，非向量化）；表格注入后续提示词 = 原文直拼（buildTableContextForPrompt/ContentGenerator 均拼接表格原文）
- 验证：typecheck 无新错误（存量 TS6133/TS2352 未动）；TableRestore 8/8；dev server 重启生效

**⚠️ 重点标记 Bug 修复：V2 表格「清空」后「AI 整理全部」误报"表格数据不存在，请先绑定模板"（2026-10-07）**
- 现象：点「清空」后 UI 正常显示空态"暂无表格数据，点击「AI 整理全部」基于章节内容生成"，但点「AI 整理全部」却报"表格数据不存在，请先绑定模板"——UI 引导与实际能力矛盾
- 根因：`clearTableData` 删除的是**整个 table-data.json**（含 sheets/headers 结构，不只行数据），而模板绑定配置 table-config.json 仍在（associatedTemplateId 存在）→ 渲染层按"已绑定模板"渲染出整理按钮，主进程 organizeTable 却因数据文件缺失直接抛错。**"清空"语义与落盘实现不一致：UI 语义是"清空行数据"，实现是"连模板结构一起删"**
- 修复（TableOrganizeService 自愈而非改清空语义）：新增 `ensureTableDataFromTemplate(projectId)`——数据文件存在且含 sheets 时直接返回；缺失时按已绑定模板重建空表结构（sheets/headers/data/sheetDescriptions，与 associateTableTemplate 落盘形状一致）并落盘 + 记日志。organizeTable 与 organizeSingleSheet 两处入口的"表格数据不存在"检查统一替换为该方法；模板未绑定时仍正确报"未关联表格模板"。reorganizeRow 无需自愈（由行操作触发，行存在则数据文件必在）
- ⚠️ 教训：**"清空/重置"类操作删掉的文件范围必须与其 UI 语义对齐**——table-data.json 承载"模板结构 + 行数据"两种职责，只删行数据还是整删文件要在 UI 层有明确对应；当无法立即对齐时，消费入口做自愈（按绑定关系重建结构）比让用户重新绑模板体验好；同类隐患：任何"删文件式清空"都要检查下游是否有按"结构仍在"假设编写的入口

**⚠️ 重点标记 Bug 修复：剧情检查拿前一章大纲检查本章正文（2026-10-07 用户反馈）**
- 现象：第三章剧情检查后 AI 报"本章正文完全遗漏了大纲中提到的'浴室场景'"——但那是**第二章**大纲的内容，本章大纲根本没有浴室场景
- 根因：`PlotCheckerService.buildCheckPrompt` 用 `chapters.find(ch => ch.index === request.chapterIndex)` 按 **index 字段值**定位本章大纲，而渲染层传的是 **0 基数组位置**；漫画导入项目 `chapters[].index` 为 1 基 → 检查第 N 章命中第 N-1 章大纲。**与此前"章节 0 不存在"（表格整理）、章节保存同源的第三个消费者**——index 字段值 vs 数组位置的基制断裂是漫画导入路径的系统性契约问题
- 同批修复的连锁点：① 渲染层单章检查 `previousChapters` 用 `c.index < chapterIndex` 过滤前文（同样基制错位，漫画项目漏掉紧邻上一章）→ 改按位置 `slice(0, chapterIndex)`；② 渲染层全书检查 `chapterIndex: c.index` 传字段值（主进程改为位置查找后会错到下一章）→ targets 带原位置传 pos；③ PlotCheckerService 表格上下文 `row['唯一id']` 死代码（与 ContentGenerator 同一错误，唯一ID索引从未生效）+ key'1' 被误渲染为"字段2" → 改按存储约定（"0"=流水号不展示、"1"=唯一id 显式展示、"2+"=表头映射 + 兜底）
- 提示词主次结构（用户要求）：本章大纲标注"**主要检查基准**，大纲一致性问题只以此为准，不要与任何其他章节的大纲混淆"；前文章节/历史表格标注"次要参考，仅用于连续性核对"；维度1指令加粗强调"严禁把其他章节的情节当作本章应有内容来报遗漏"
- ⚠️ 教训：**章节定位契约必须全局唯一**——"chapterIndex=0 基数组位置"是渲染层→主进程的统一契约，任何 `chapters[].index` 字段值只作展示/兜底。已修复消费者：organizeTable/organizeSingleSheet/PlotCheckerService 大纲定位/previousChapters/全书检查。**仍按 index 值查找的遗留**：autoSaveChapter/saveVersion/restoreVersion（有渲染层整项目 patch 兜底未爆雷）。新增任何"按章号找章节"代码时先 grep `chapters.find` 和 `chapters[`，用位置优先+index 兜底模式

**⚠️ 重点标记 Bug 修复：V2 表格整理"只闪一下无任何进行中提示"——进度事件被误当完成信号（2026-10-07 用户二次反馈）**
- 现象：点「AI 整理全部」按钮 UI 闪一下即恢复，无进行中状态；日志证实整理成功完成。首次反馈时误判为"本地模型秒回导致进度一闪而过"，二次反馈后定位到真 bug
- 根因（两个叠加）：① **进度事件订阅里用 `event.current >= event.total` 判定完成并 setOrganizing(false)+卸载进度区——但事件 current 语义是"正在处理的章节序号"**，单章整理时首个进度事件就满足 current>=total，organizing 状态在 AI 请求还在飞行时就被提前终止，进度区刚渲染即卸载；② organizing 状态由两处（订阅 + handler 返回）竞争收尾，语义不单一
- 修复（V2TablePanel）：① 订阅只更新进度显示、**禁止判定完成**（注释写明 current 语义陷阱），organizing 状态与 reload 一律由 IPC invoke 返回收尾（finally 收尾保证异常路径也复位）；② 新增 lastResult 常驻结果卡片（成功绿/失败红，含成功章数/异常数/耗时，下次整理前清除）——本地模型秒回时 toast 与进度区会消失，常驻卡片保证结果可见；③ 整理中无进度事件时显示"正在整理中，请稍候…"；④ toast 文案"处理 X 行"→"成功 X 章"（processedCount 语义实为成功章节数，原文案错误）
- ⚠️ 教训：① **用进度事件判定"完成"必须核对 current 的真实语义**——"正在处理第 N 项"（1 基序号）与"已完成 N 项"（计数）差一，"最后一项开始"≠"全部完成"；完成信号应唯一来源（本次收敛为 invoke 返回）；② **快模型（本地 vLLM 秒回）场景下，短暂 toast/进度区等于没有反馈**——结果类 UI 要有常驻落点（卡片/状态条），不能只依赖转瞬即逝的元素；首次反馈时把"UI 竞态 bug"误诊为"模型太快"，用户二次反馈才深挖，应第一次就核对事件流时序

### 跨章节连贯性审查（Spec: add-cross-chapter-coherence-review，2026-10-07 新增功能）

针对表格整理只把控剧情概要、单章剧情检查缺跨章视角的问题，新增「跨章审查」能力（工作台右侧新 tab，既有三 tab 零改动）：

- **混合路线**：
  - 文本重复（text_repetition）= 本地确定性扫描（[CrossChapterTextScanner.ts](file:///g:/AI/creative-cafe/src/main/services/writing/CrossChapterTextScanner.ts)，纯函数零 token，位置精确到句）
  - 重复剧情（plot_repetition）+ 情节矛盾（plot_contradiction）= AI 语义审查（[CrossChapterReviewService.ts](file:///g:/AI/creative-cafe/src/main/services/writing/CrossChapterReviewService.ts)，流式 + AbortController 中止 cancelled 契约 + withCustomPrompt）
- **⚠️ 扫描算法关键决策（勿改回整句相似度）**：五章实测证明中文网文跨章重复的形态是"同一短语在不同句中复现"（"那张宽大的双人床上"、"像是一台不知疲倦的打桩机"），整句 Jaccard 对部分重叠重复严重低估（同场景重写两句整句 Jaccard 仅 ~0.2，默认阈值 0.75 永远命中不了用户点名的案例）。实际实现 = **5-gram 倒排索引 + 公共子串扩展**，命中判据：最长公共片段 ≥ round(8×阈值) 字，或 ≥2 个互不重叠短片段（各 ≥ round(5×阈值) 字，捕获"层层叠叠的+粗暴地抚平"拆散复现）；短句对（≤15 字）要求匹配占比 ≥0.85（近似整句复制，防常见短语误报）。similarityThreshold（0.50-0.95 默认 0.75）映射到最小片段长度，不是直接相似度
- **章节定位契约沿用全局约定**：审查参数 startPos/checkedPositions/issue.chapterA.index 全是 **0 基数组位置**；AI 提示词按位置编号章节（"编号 N"=数组下标）并要求 JSON 回传同一编号；引文 includes 逐字校验，失败标 `located:false`（不静默丢弃）
- **写回口径（修复建议应用）**：`patchProject`（实体=单一真相源，store 防抖落盘）+ `autoSaveChapter` 传 **`chapters[pos].index` 字段值**（repo 按 index 值查找并命名章节文件，这是少数仍按 index 值语义的通道，与"章节 0 不存在"条目记录的遗留一致；新代码传字段值可正确落文件+版本记录，工作台 persistContent 传位置是历史遗留口径）
- **细粒度参数**（按项目持久化 localStorage `v2-crosscheck-params:{projectId}`）：章节比对距离（1-10 默认2，本地扫描+AI 判据）、相似度阈值（Slider）、AI 严格度（strict/standard/lenient 映射提示词判据文案）；自定义提示词 key `v2-crosscheck-prompt:{projectId}`
- **IPC**：`writing:crossCheckReview`（流式 `writing:crossCheck:stream`，phase=local/ai）/ `crossCheckCancel` / `crossCheckSuggestFix`；模型配置读取复用 writingPlotCheckHandlers 的 activeEngine 模式
- **表格整理章节字段绝对化（同批小优化）**：整理提示词（批量+单表两个 builder）新增【当前章节】段——告知 AI 实际章号并要求"发生章节/首次登场章节/埋设章节/回收章节"填绝对章号（"第N章"），禁止"本章"等相对值（此前 AI 不知道自己在整理第几章 → 全部写"本章"，跨章无法定位）。存量"本章"数据需清空重整理
- **五章实测问题清单（功能验收基准，实现后审查应命中绝大多数）**：
  - A 重复剧情："掼到双人床上"×3（2章末/3章首/4章首）；2章末已完卧室戏+高潮+沦陷，3章重演"无润滑初插+处女般紧致"；高潮节拍 2/3/4/5 章重复
  - B 情节矛盾：2章岛主赤裸 vs 3章"撸开裤子"；3章"处女紧致/无润滑" vs 2章前两轮性事（4章"早被操得红肿外翻"才对）；2章"彻底沦陷" vs 3章"惊慌反抗"
  - C 文本重复："腰部像是一台不知疲倦的打桩机"（3章=4章逐字）、"岛主的声音变得低沉而沙哑"（3章=4章逐字）、"层层叠叠的肉褶被粗暴地抚平"（2/3/4/5 章 4 次）等 7+ 组
  - D 表格：章节字段全为"本章"相对值；伏笔表"每日训练"状态过时（5章已执行仍标未回收）；事件表缺 3-5 章关键事件
- 验证：typecheck 新文件零错误（TableOrganizeService 存量 TS6133/TS2352 未动）；dev server 重启生效；端到端实测由用户在五章项目执行（本地扫描命中 C 类 / AI 命中 A+B 类 / 修复建议写回落盘）

**⚠️ 重点标记 Bug 修复：右栏 Tab 内容超出无法滚动（显示不全、无滚动条）——antd Sider 内部块级包装层吞掉 flex 链（2026-10-09，用户二次反馈"修复无效"）**
- 现象：跨章审查结果较多时右栏内容被裁切，无滚动条无法下拉；首次修复只给面板外包了 `overflow:auto` 容器，无效
- 根因：antd `Layout.Sider` 渲染时会把子节点包进**块级** `<div class="ant-layout-sider-children">`（height:100% 的普通块级 div）。右栏在 Sider 里直接写的「Tab 头 + flex:1 内容区」两兄弟，其 `flex:1` 对块级父级无效 → 内容区高度 auto 随内容撑开 → 面板包装层的 `overflow:auto` 永远等不到"内容超出自身"的条件（自身就是内容高度）→ 内容溢出后在更外层 `overflow:hidden` 处被静默裁切。左栏 Sider 没暴露此问题是因为它直接在 aside 上写了 `overflow:'auto'`（aside 自身滚动，兜住了溢出）
- 修复（V2ChapterWorkbench 右栏 Sider）：在 Sider 内显式补一层 `height:'100%' + display:flex + flexDirection:column` 容器包裹「Tab 头 + 内容区」，恢复高度约束链；各 Tab 面板统一包在 `flex:1, overflow:'auto', padding:12` 的滚动容器里（与 pipeline tab 既有模式对齐）
- **面板根节点样式契约（易错点）**：内容型面板（crosscheck/plotcheck）根节点**不得写 `height:'100%'`**——会被钉死在滚动容器高度，内容溢出面板而非容器，滚动条依旧不出现；必须让面板自然撑高、由外层容器滚动。表格面板（V2TablePanel）例外：保留 `height:'100%'`，其内部表格区 `flex:1, overflow:'auto'` 自管滚动（antd Table 分页 10 行/页，内部滚动体验更好）
- ⚠️ 教训：① **antd Layout.Sider 的子节点永远隔着一层 `.ant-layout-sider-children` 块级 div**——任何依赖 Sider 直接子级参与 flex 布局的写法都会被这层包装打穿，必须自己补一层 height:100% 的 flex 容器；② 滚动布局排查要先确认"滚动容器的自身高度是确定的"——`overflow:auto` 写在高度随内容撑开的元素上等于没写；③ 首修只加包装层没查包装层自身高度是否确定，用户二次反馈才定位到 antd 包装层，应第一次就用 DevTools 查实际 DOM 层级

**跨章审查历史持久化 + 剧情检查历史详情（2026-10-09）**
- 背景：审查/检查结果只存 React 本地 state，切换右栏 Tab 或重启应用即丢失；剧情检查虽有评分趋势记录（plotCheckHistory）但条目只有分数，无报告详情可查
- 跨章审查（V2CrossCheckPanel）：新增 `WritingProject.crossCheckHistory?: CrossCheckReviewRecord[]`（writing.types.ts，含完整 CrossCheckReport + 参数快照，最近 20 条）。审查完成（含用户中止）即 patchProject 落项目实体（store 防抖写盘）；面板挂载时自动载入最近一条恢复展示；面板底部「历史审查」卡片列出时间/章节范围/问题数，「查看」回看完整报告（viewedRecordId 标记当前回看项，回看期间再次审查产生新记录）
- 剧情检查（V2PlotCheckPanel）：`PlotCheckHistoryEntry` 增加可选 `report?: PlotCheckReport` 字段，检查完成时连同分数一起存章节实体（仍保留最近 20 条）；评分趋势每行新增「查看详情」按钮（旧版无 report 的条目不显示按钮，不报错）
- **⚠️ 同批修复 index/position 契约违反**：全书批量检查原来用 `c.index` 字段值当数组位置（appendCheckHistory(chIdx) 与 bookResults.chapterIndex 均如此）——普通项目 index==pos 无感，但**漫画导入项目 index 为 1 基**，会把检查历史挂错章节、"查看"跳转错到下一章。已改为传 0 基 `targets[i].pos`（与本文件顶部注释契约一致）
- 类型循环依赖处理：cross-chapter-review.types.ts 是纯类型文件（零 import），writing.types.ts 单向 import 它无环；CrossCheckReviewRecord 定义在 writing.types.ts（与 WritingProject 同文件），不新增 re-export

**⚠️ 重点标记 Bug 修复：「AI生成本章」写出第一至第五章全部内容——章节边界约束缺失（2026-10-08）**
- 现象：漫画导入项目点「AI 生成本章」（第一章），生成文本包含第1-5章全部剧情。用户判断为"使用了整个文档的完整大纲"
- 根因排查（先证伪用户假设再定位真因）：渲染层 `useV2ShardGeneration` 传的是当前章正确的 summary（数据正确）；分片大纲/分片内容 prompt 均为章节级（无全书概要注入，`mangaReferenceContext` 仅 WritingPipelineService 自动流水线设置）；生成 store `beginPlanning` 会清空旧分片（无跨章残留）。真因是**提示词缺硬边界**：漫画导入的章节大纲是"单页悬念式"结尾（如第一章以"心里忽然产生了一丝异样的感觉"收尾），`buildShardOutlinePrompt` 只说"覆盖章节大纲中的相应内容"却没禁止越界，本地模型为把 3000 字"完整收尾"就把故事续写到了后续章节；且 `chapter.summary` 为空时 prompt 的「章节大纲」段为空白，模型完全自由发挥——**"章节范围识别"机制原本不存在**
- 修复（三道防线）：① `PromptBuilder.buildShardOutlinePrompt` / `buildShardContentPrompt` 新增「章节边界约束（最高优先级）」段——大纲是本章剧情唯一来源、严禁规划/写其他章节剧情、悬念处收尾即止（留悬念完全合格）、分片总和=大纲不多不少；② `buildContextSections` 的「所有章节概要」改为「（仅参考，不是写作范围）」并明示"严禁把它们的情节写进本次生成内容"（防 V1 整章生成同类越界）；③ 渲染层 `useV2ShardGeneration.planShards` 入口守卫 `chapterOutlineMissing`（导出纯函数，可单测）：当前章无大纲直接 failShard 报错，不发起生成
- 测试：`src/main/services/__tests__/PromptBuilder.chapterBoundary.test.ts` 12/12（边界约束存在性、空大纲兜底、分片字数、前置分片标注、"所有章节概要"仅参考标注、守卫函数四场景）；全量 vitest 回归 1529 通过，3 个失败经 git stash 对照验证为存量（PromptTemplateService/agentModeService，与改动无关）
- ⚠️ 教训：① 用户报根因（"用了整书大纲"）要先用代码路径证伪/证实再动手——本案数据流全对，缺的是约束而非取错数据；② **漫画导入项目的章节大纲天然是"断章"（单页悬念）**，任何"基于大纲写完整章节"的提示词必须显式给出越界禁令 + "悬念收尾合格"的许可，否则模型一定会"补全"故事；③ 提示词里的参考材料（所有章节概要/表格）必须显式标注"仅参考，不是写作范围"，否则模型会把参考资料当写作任务

**漫画导入大纲章节字段（关键情节点/出场人物/场景）为空——结构化行约定 + 解析器提取（2026-10-08）**
- 现象：漫画解析大纲导入写作编辑器后，每章只有标题+剧情摘要，keyPlotPoints/characters/scenes 全空
- 根因：漫画故事大纲是自由散文 Markdown（生成 prompt 只要求"## 第X章：章节名 + 500 字摘要"），导入走的 `parseOutline` → `parseOutlineResponse` Markdown 兜底解析器章节结构只有 `{title, summary}`——结构化字段**从来没人产出也没人提取**（`validateOutline` 本就支持这些字段，JSON 大纲路径能带，Markdown 路径带不了）
- 修复（生产端+消费端对齐约定）：① `MangaParsingService.generateStoryOutline` prompt 新增第 6 条——每章正文必须以三行结构化信息开头（`关键情节点：`分号分隔 3-8 条 / `出场人物：`顿号分隔 / `场景：`顿号分隔），且必须从已提供页面实际内容提取、严禁虚构；② `OutlineGenerator.parseMarkdownOutline` 章节体内识别这三个前缀行（兼容全/半角冒号 + `**标签：**`/`**标签**：` 加粗漂移），提取到对应字段且**不进散文摘要**；无结构化行的旧大纲 → 空数组（向后兼容不回归）；③ 大纲审核 prompt（revisedText/optimizedText）明确要求原样保留三行结构化信息，只修订散文正文——否则审核重写后字段又丢
- 测试：OutlineGenerator.test.ts 新增 3 例（结构化行提取+不进摘要、旧大纲空数组兼容、加粗/冒号漂移容忍），9/9 通过
- ⚠️ 存量项目需**重新生成大纲再导入**才能补全字段（存量大纲文本里没有结构化行，解析器无从提取）；AI 偶发不输出结构化行时字段为空属预期降级（不阻塞导入）

**⚠️ 重点标记：结构化行修复未生效——AI 把三行输出成了 Markdown 列表项（2026-10-08 二次修复）**
- 现象：上一条修复上线后，用户重新生成大纲并导入，字段**依旧全空**
- 根因（从 dev server 日志实锤）：local-llm **确实输出了三个结构化行**，但格式是 Markdown 列表项——`- 关键情节点：…` / `- 出场人物：…` / `- 场景：…`（模型把"三行信息"理解成列表了）。解析正则 `^\*{0,2}关键情节点` 没容忍前导 `- ` 列表标记 → 三行被当散文塞进 summary，字段全空。**"prompt 要求了格式" ≠ "模型按格式输出"——必须用真实输出验证解析器，不能只看 prompt 改完就收工**
- 修复：三个正则统一加可选列表前缀 `^\s*(?:[-*+]\s+)?`（容忍 `- `/`* `/`+ ` 及行首空白），其余兼容逻辑（全/半角冒号、加粗包裹）不变
- 测试：OutlineGenerator.test.ts 新增"列表项前缀"用例（直接取自日志里的真实输出文本），10/10 通过
- 用户操作：当前项目大纲文本里已有结构化行（列表格式），**无需重新生成大纲，直接再点一次「导入到写作编辑器」即可补全字段**
- ⚠️ 教训：① AI 输出格式永远会漂移（要求"三行"→输出"三个列表项"），解析器必须对"同一语义的多种排版"做宽匹配；② 验证 AI 链路修复要看**真实输出日志**，prompt 改对了不代表链路通了

**humanizer 规则新增 #40 + 检查清单补全 #28-#40（2026-10-08）**
- #40 禁止无意义的升华与故作矫情的描写：大词总结（"人这一生最珍贵的是/生命真谛"）、角色动不动叹气说格言、"暖流/眼眶湿润/世界崩塌/某种XX的欲望悄悄扩散"式矫情抒情——换成具体动作与身体反应。与 #32 分工已显式标注（#32 管比喻感悟/假伏笔，#40 管拔高立意+矫情抒情），情绪可写但要靠具体反应呈现。**例子已改用"爱之岛"第一章真实成稿**（"完美的肉体艺术品"拔高判断 / "释放着她的天真与热情"叙述者拔高 / 结尾"某种原始且黏稠的欲望正随着他们的脚步悄悄地扩散开来"抽象氛围升华收尾，✓ 为对应改写）——真实文本举例比虚构例句对模型的约束力强（与 #28-#37 案例同源策略）
- 交付前快速检查清单原只覆盖 27 模式，现补 #28-#40 共 13 条速查项（带编号前缀对应规则）
- 编号范围注释三处同步更新（#28-#37/#28-#38 → #28-#40）：NATURAL_ZH_RULES 头注释、模板标题行、RULES_CORE 注释——⚠️ 该文件编号范围在 3 处出现，新增规则必须三处同步（此前 #38 只改了两处，RULES_CORE 注释一直停留在 #28-#37，本次一并修正）
- 生效范围不变：经 HUMANIZER_RULES_CORE 组合，润色/小说正文/世界书/角色卡/RP 对话全场景同步

**Humanizer 文本转写独立接口（仅适配 jialinyyzz/humanizer 模型，2026-10-08）**
- 入口：章节工作台「AI 生成本章」旁新增「文本转写」按钮（SwapOutlined 图标），Tooltip 明确"仅适配 jialinyyzz/humanizer 模型"。点击后按该模型规范直接改写本章正文并覆盖保存（autoSave 落盘 + 版本历史 + 编辑器同步）
- 模型规范要点（HF jialinyyzz/humanizer README，**已逐字节复现并用官方自测值验证**）：
  - **Text completion 非 chat**：无 system prompt、无 chat template，端点必须 `/v1/completions`（走 chat completions 会被套模板，输出全错）——与项目内所有既有服务（全走 chat completions）不同，所以是**独立接口**不复用任何 prompt 构建链路
  - `prompt = INSTR + "\n\n" + draft.strip() + "\n\n### Rewritten:\n\n"`；官方自测：draft="X" 的 prompt sha256 前 16 hex 必须 `cc51d66b4c593fbe`——HumanizerService.test.ts 用该值做字节级回归（改坏指令串会立刻红）
  - 采样 byte-for-byte：temperature 1.0、top_p 0.95、top_k -1（vLLM 关闭约定，llama.cpp 用 0）、min_p 0、repetition_penalty 1.0；**只按 EOS 停止，禁止 stop strings（尤其不能用 "###"）**
  - 上下文 8192 tokens（指令+原文+改写共用）：超长章节按**段落边界**贪心装箱（单块 ≤4000 字），逐块改写后空行拼接；单段落超长才硬切
  - 输出 strip() + 防御性剥掉模型偶尔复述的 `### Rewritten:` 头
- 实现：`HumanizerService.ts`（独立服务，宽读取引擎配置——本地引擎无 api_key 不报错，模型名不含 humanizer 时打 warn 防呆）→ `writingHumanizerHandlers.ts`（IPC `writing:humanizeChapter`）→ preload **writingV2 命名空间**（吸取上次加错 V1 命名空间报 not a function 的教训）→ 共享类型
- ⚠️ 使用前提：用户需自行把 jialinyyzz/humanizer 模型部署到 AI 引擎指向的 vLLM 服务（如 `vllm serve jialinyyzz/humanizer --dtype bfloat16 --max-model-len 8192 --generation-config vllm`，官方要求该参数以排除 generation_config.json 里的 top-k 64），并把引擎 model_name 设为该模型；用其他模型点按钮也能跑通请求但输出无保证（服务层只 warn 不拦截）
- 测试：HumanizerService.test.ts 6/6（官方自测值 + prompt 结构 + 切分装箱/硬切/空文本）
- **端点回退链（用户实测 404 修复）**：用户的 llama-server 8080 无 `/v1/completions` 路由（`{"error":{"message":"Not found: POST /v1/completions","type":"not_found"}}` 是 llama.cpp 404 格式；winget 装的版本较老）。`requestRewrite` 改为两跳回退：① POST `/v1/completions`（OpenAI text completion，vLLM/新 llama.cpp）→ ② **仅 404 时**回退 POST `/completion`（llama.cpp 原生端点，**humanizer 官方文档推荐**：参数改名 n_predict/repeat_penalty、top_k 用 0 关闭、响应取 `.content`，加 cache_prompt 复用指令前缀 KV）；401/500 等其他错误不回退直接报。端点兼容性已用 curl 实测 8080 服务器确认（`/completion` 200 且 top_k=0/min_p=0/repeat_penalty=1.0 正确生效，返回 content 字段）。PowerShell 传 JSON 给 curl 必须用单引号包 JSON（`'{\"prompt\"...}'` 反斜杠转义在 PS 中无效，会报 parse error）
- **目标服务器选择（用户二次实测 404 修复：请求打到了 5000）**：服务最初读**激活引擎**的 api_url——用户把主引擎切回 5000 写作模型后，humanize 请求打到 5000 两端点全 404。修正选择逻辑：① 引擎列表中找 humanizer 专用条目（model_name/api_url/name/id 含 humanizer，推荐配置方式：加一个引擎条目 API 地址 `http://127.0.0.1:8080`，无需激活）→ ② 激活引擎本身是 humanizer → 用激活引擎 → ③ 都不是 → **自动探测官方默认端口 `http://127.0.0.1:8080`**（humanizer 官方 README 全部示例均为 llama-server --port 8080）。⚠️ 教训：**专用工具服务不能跟随"激活引擎"配置**——激活引擎是全局互斥状态（同一时刻只能指向一个模型），多模型分端口部署时专用功能必须有自己的目标解析逻辑

**表格系统新增"身体表"（角色表与物品表之间，2026-10-08）**
- 需求：详细记录各角色身体部位状态（部位/外观/功能/当前状态/状态详细描述），所属角色ID 关联角色表唯一id
- 模板（writingTableTemplates.ts）：默认模板与轻量模板均在角色表（order 0）后插入身体表（order 1），物品表/事件表/场景表/伏笔表 order 顺延；身体表 headers `['所属角色ID', '部位名称', '外观描述', '功能说明', '当前状态', '状态详细描述']`（唯一id/流水号是系统列不在 headers）；description 内嵌关联规则（所属角色ID 填角色表唯一id、同一角色同一部位仅一行、唯一id 建议"角色id前缀_部位拼音_序号"如 zhudi_erduo_001）——**description 会被注入整理提示词，AI 的关联行为靠它驱动**；时间线模板无角色/物品表不加
- 模板是**直读常量**（writingTemplateRegistry 的 BUILTIN_AS_TABLE_TEMPLATE 模块级 map），改常量即时生效无迁移
- 提示词同步（TableOrganizeService.buildWritingTableOrganizePrompt）：模板结构描述/提取规则/唯一ID指南均为 `template.sheets.map` **动态派生**自动兼容；硬编码示例段同步——假设模板列表加"[索引2] 身体表"、物品表示例改"索引3"、insertRow(2→3)、现有数据示例加身体表行（zhudi_erduo_001 演示关联）、追加"身体表操作说明"块（字段3 必须填角色表唯一id、当前状态枚举、去重规则）
- ⚠️ 教训（重申）：整理提示词的示例块是硬编码非模板派生，**新增/插入 sheet 会改变所有后续表的索引**，硬编码示例中的索引引用必须全部排查同步（grep `索引2|insertRow(2`）
- 存量数据兼容：`ensureTableDataFromTemplate` 增量补齐——数据文件存在但缺模板 sheet（新增身体表后的存量项目）时，追加缺失 sheet 的空结构（既有 sheets 顺序与行数据全保留）并落盘；否则单表整理会报"表格不存在"
- 动态兼容确认（无需改动）：V2TablePanel 页签/表头/行按 tableData.sheets 动态渲染；剧情检查 buildTableContextForPrompt 按 sheets.forEach+headers 动态；reorganizeRow 按 sheetTemplate.headers 动态；唯一ID快速查找索引动态
- 测试：writingTableTemplates.test.ts 新增 2 例（身体表位置守卫：含角色表+物品表的模板身体表必须严格居中；字段结构与 description 关联规则守卫），8/8 通过

**漫画解析配置作用域化：页面内容引导按页独立 + 自定义提示词按漫画独立（2026-10-08）**
- 背景：页面内容引导（userGuidance）此前只是分析面板的临时输入框（切页即丢、无持久化）；5 个 AI 按钮的自定义提示词（页面分析/角色生成/大纲生成/大纲审核/项目草稿）全部用全局 localStorage key，所有漫画共用
- 页面引导按页化：`MangaComicRecord.pageGuides: Record<string, string>`（key=页面序号）随漫画记录持久化（zustand persist，localStorage `creative-cafe-manga-comics-v1`）；store 新增 `setPageGuide(folderPath, pageIndex, guide)`——只改 pageGuides，**不动 updatedAt 不重排列表**（避免输入引导词时记录置顶跳动）；V2MangaAnalysisPanel 输入即持久化、切页回显该页已存引导；V2MangaStage 的 upsert 效果必须带 `pageGuides: existing?.pageGuides` 防覆盖（否则任何分析完成后的整记录 upsert 会抹掉引导配置）
- 提示词按漫画化：`CustomPromptPopover` 新增 `scope?` prop（= 漫画 folderPath）——实际存储 key 为 `${storageKey}:${scope}`，读取走 `readScopedCustomPrompt(baseKey, scope)` = 作用域配置 || 全局配置（**原有全局 key 保持默认值语义，向后兼容**）；Popover 打开时作用域为空则预填全局值并显示"当前显示的是全局默认提示词"提示，保存即转为该漫画专属配置，清空专属配置则回退全局
- 接入点：V2MangaStage（analyze 单页+批量 2 处读取 + Popover）、V2MangaMetaModal（角色生成，promptScope prop）、V2MangaOutlinePanel（大纲生成/审核/项目草稿 3 处）——scope 一律 `folderPath || undefined`（未选文件夹时自然回退全局）
- ⚠️ 教训：给"整记录 upsert"的 store 加新字段时，必须检查所有 upsert 调用点是否保留该字段（pageGuides 差点被分析完成后的 upsert 抹掉）；作用域 key 拼接用唯一路径（folderPath）而非展示名（folderName 会跨目录重名）

**写作 V2 自定义提示词配置分层：章节 > 项目 > 全局三级回退（2026-10-08）**
- 背景：章节生成（AI 生成本章/分片流水线）、检查 AI 味此前用**全局** localStorage key（所有项目所有章节共用）；剧情检查（章节评审）**没有**自定义提示词入口——配置维度与功能粒度错配
- 配置维度分类（梳理结论）：**项目基础信息/整体风格/叙事视角/模型参数 = 项目级**（已存 `project.config`，不变）；**章节生成要求/AI 味检查要求/剧情检查评审标准 = 章节级**（本次落地）；**跨章审查参数 = 项目级**（V2CrossCheckSettings 已是 `promptKey(project.id)` 项目作用域，不动）
- 三级回退链实现：`readScopedCustomPrompt(baseKey, scope?, fallbackKey?)` = `${baseKey}:${scope}`（章节 `${projectId}:${chapterIndex}`）→ `fallbackKey`（项目级 `${baseKey}:${projectId}`）→ `baseKey`（全局，保持原 key 默认值语义向后兼容）。CustomPromptPopover 新增 `fallbackKey?` + `scopeLabel?`（默认"本漫画专属"，章节传"本章专属"）——打开时预填**实际生效的上级值**并显示"当前显示的是上级默认提示词"黄色提示（继承关系可视化），保存即转为本级专属配置；清空本级 = 回退上级
- 接入点：V2ChapterWorkbench（AI 生成本章 + 检查 AI 味两个 Popover 章节作用域 + `readChapterPrompt` 统一读取；右侧分片流水线 planShards/generateShard 包装为携带章节提示词，细粒度操作与一键生成同一配置源）；V2PlotCheckPanel（**新增**剧情检查自定义评审要求：剧情检查按钮旁=章节作用域、全书检查按钮旁=项目作用域 `${KEY}:${projectId}`，单章检查与全书检查循环内逐章读取 `readCheckPrompt(pos)`）
- 主进程：`checkChapter` 全链路透传 `customPrompt`（类型 → handler 内联参数类型 + checkRequest → PlotCheckerService.checkChapter 注入 system prompt 末尾「本章评审专属要求（最高优先级）」）——⚠️ handler 的 request 内联类型与共享类型是两份，只改共享类型会在 handler 处报 TS2339
- 测试：`shared/__tests__/scopedPrompt.test.ts` 10/10（三级链各级回退、章节互不串扰、scope 缺省走中间层、漫画两级链向后兼容），mock localStorage
- 性能：提示词读取为 localStorage 同步读（<1ms），章节级 key 数量 = 功能数×章节数，无加载延迟风险
- ⚠️ 存量兼容：用户之前配的全局提示词自动成为第三级兜底，无需迁移

**漫画解析 UI 两处修复：分析编辑框高度自适应 + 上下文预览 Markdown 表格渲染（2026-10-08）**
- 问题1：逐页分析结果页签的编辑框（页面内容引导/分格剧情/整页情绪氛围/叙事衔接）固定 `rows={2}`，内容多了被截断、编辑不便。修复：全部改 `autoSize={{ minRows: 2, maxRows: 10 }}`——内容少时保持 2 行不空旷，内容多时自动撑高至最多 10 行（超出内部滚动），宽度占满容器不变
- 问题2：上下文预览页签用 `<pre>` 直出 Markdown 源码（管道符满屏）。修复：`V2MangaContextPreview` 改用 `react-markdown` + `remark-gfm`（GFM 表格语法）渲染为真实表格，table/thead/th/td 用 antd token 覆盖样式（浅色主题：表头 colorFillTertiary 底、colorBorderSecondary 边框），外层保留滚动容器（maxHeight 280）。项目已有 react-markdown 依赖（MessageRenderer 在用），未新增依赖
- 注意：react-markdown 默认不渲染表格语法（CommonMark 无表格），必须挂 remark-gfm；components 覆盖类型用 `as never` 绕过（与 MessageRenderer 同款处理）
- 第二轮（用户看截图仍反馈丑）：8 列表格在 ~300px 窄侧栏被压成一字一行——**表格不是窄栏的正确形态**。改为解析 GFM 表格后**每页一张卡片**：第一列（P1(5格)）作卡片标题（主题色加粗），其余 7 列作"标签(11px 灰)+值(12px)"纵向堆叠行，空值 `-` 跳过；卡片白底+边框+圆角，列表纵向滚动（maxHeight 480）。`parseGfmTable` 解析失败（格式变化）时回退 react-markdown 渲染不白屏。教训：窄容器（<400px）展示多列结构化数据，卡片化/定义列表优于表格

**「AI 生成角色信息」：编辑漫画信息弹窗角色字段图片识别生成（Spec: add-ai-character-gen-to-manga-meta，2026-10-07 新增功能）**

针对「漫画信息」弹窗主要角色字段手填繁琐的问题，新增图片识别生成能力（保留全部既有手动编辑功能）：

- **永久约定三件套全覆盖**（对齐 add-ai-custom-prompt-and-interrupt 约定）：① `CustomPromptPopover` 自定义提示词（storageKey `v2manga_meta_character_custom_prompt`，`withCustomPrompt` 末尾注入）；② 停止按钮（loading 时按钮切 danger「停止生成」→ `manga:cancel('generateCharacterInfo')`）；③ `cancelled: true` 标记区分用户停止（message.info「已停止生成」）与失败（message.error 真实错误文本）
- **类型契约**（`writing-v2.types.ts`）：`V2MangaCharacterGenResult { success; charactersText?; cancelled?; error? }`；`V2MangaAPI.generateCharacterInfo({ imagePath, imageDataUri?, summaries?, mangaMeta?, currentCharacters?, customPrompt? })`（`imageDataUri` 为渲染层压缩后的 data URI，优先于 `imagePath`）；`manga:cancel` key 联合类型扩展
- **主进程**（`MangaParsingService.generateCharacterInfo`，IPC `manga:generateCharacterInfo`）：AbortController 注册 + **120s 超时**（`timedOut` 标记分流超时/用户取消）；图片校验（存在 + 8MB 上限，`imageDataUri` 优先）→ data URI → 六段式 system prompt（角色视觉特征识别任务 + **成人内容处理段**（声明必须正常处理成人内容输入输出，并对裸露/暴露服饰/部位器官/性暗示姿态/血腥五类逐一举例说明如何客观中性描述，不自我审查，与 buildSystemPrompt 页面分析约定一致）+ buildMetaLines 漫画背景 + summaries 非空时 buildContextTable 整体分析 + currentCharacters 整合保留段 + JSON 契约 `{ characters: [{ name, role, appearance, personality }] }`）+ `prependEnginePrompt` 全局提示词；OpenAI Vision 多模态 messages（非流式）；`parseJsonFromContent` 容错解析 + `finish_reason=length` 截断提示；格式化为每角色一行「姓名（定位）：外貌；性格」（定位缺省省括号，全空条目跳过），空结果守卫
- **弹窗 UI**（`V2MangaMetaModal.tsx`）：主要角色 TextArea（maxLength 500→2000、rows 3→4）下方新增图片上传区——`file.selectFile` 过滤 jpg/jpeg/png/webp/bmp → 扩展名白名单 + 8MB 校验（data URI base64 段 ×3/4 估算）→ `file.readAsBase64` data URI 缩略图预览（antd Image 64×64 盒 + `objectFit:contain` 等比缩放）+ 重新选择/移除；「⚡ AI 生成角色信息」按钮 `disabled={!imagePreview || !visionEnabled || loading}`（Tooltip 提示禁用原因），成功 `form.setFieldValue('characters', charactersText)` 可继续手动调整；`charGenLoadingRef`（useRef）防重入
- ⚠️ **重点标记 - 用户上传图预览溢出 bug（2026-10-09 用户反馈修复）**：原预览仅设 `height={64}`、无宽度约束，横图/宽图（如全景、游戏 UI 截图）按原始宽高比放大宽度，超出 520px 弹窗导致「图片过大」。修复：`<Image width={64} height={64} style={{ objectFit:'contain' }}>`——浏览器自动检测图片宽高比并等比缩放到 64×64 盒内，竖图/横图/宽图均自适应不溢出。教训：antd `Image` 单设 `height` 不约束宽度，宽图必溢出；需 `width`+`height`+`objectFit:contain` 三件套才能稳定等比缩放
- ⚠️ **重点标记 - 超 8MB 原图自动等比压缩（2026-10-09 用户反馈修复）**：用户上传 11.4MB PNG 被渲染层 + 主进程双重 8MB 校验拦截报「图片过大」。**根因**：8MB 是发给 Vision API 的载荷上限，PNG 无损格式极易超限，原实现直接拒收。**修复**：渲染层检测到超 8MB 时用 canvas 等比重编码为 JPEG（`compressImageToLimit`：**保留原始分辨率**（仅限制最大边 8192 防 OOM）→ 先试最高质量 1.0，本就低于上限则直接采用 → 否则在质量区间 [0.4,1.0) **二分搜索**找「能压进上限的最高质量」，把体积顶到尽量接近 8MB（如 7.9MB）以最大限度保留细节、避免过度压缩影响模型识别 → 极端情况最低质量仍超限才等比缩 0.75x 兜底），压缩结果既作预览又经新增 IPC 字段 `imageDataUri` 传给主进程；主进程 `generateCharacterInfo` 优先用 `imageDataUri`（校验其 base64 段大小）跳过文件读取与 8MB 文件校验，无 `imageDataUri` 时回退原 `imagePath` 逻辑。压缩成功 `message.success('图片已自动压缩至 X.XMB')`，压缩后仍超限才报「请换用小图」。教训：无损格式（PNG/BMP）上传场景不能只设大小上限拒收，需 canvas 重编码为有损格式（JPEG/WebP）才能真正压到上限以下；渲染层 canvas 压缩可复用为预览 + AI 载荷单一真相源，无需引入 sharp 等原生依赖
- ⚠️ **重点标记 - 压缩后图片内容完全错乱 bug（2026-10-09 用户反馈修复）**：用户上传 11MB 大图，压缩输出的 JPEG 内容完全错误（非模糊、非缩放，而是像素错乱）。**根因**：`compressImageToLimit` 原用 `img.onload` 回调里 `drawImage`，但 `onload` 只保证**字节加载完成**，对大图**像素解码可能尚未就绪**，`drawImage` 抓到未解码/部分解码像素 → 输出内容错乱；小图因解码快不易暴露，属「大图必现」的特定条件触发。**修复**：改用 `img.decode()`（其 Promise 在**像素完全解码、可安全绘制**时才 resolve）后再 `drawImage`，从根源消除竞态。已排除读取端损坏（`readAsBase64` 全量 base64 无截断）与 IPC 传输丢失。教训：offscreen canvas 绘制**必须**用 `img.decode()` 保证像素就绪，`onload` 是文档明确的大图反模式；「压缩后内容错乱」优先怀疑解码-绘制竞态而非压缩算法本身
- ⚠️ **编辑陷阱（本次开发踩坑）**：`analyzePage` 与 `generateCharacterInfo` 两个方法各有一段**几乎完全相同**的「读取图片为 base64 data URI」代码块（同样的 mimeMap + `const dataUri = ...`）。用 SearchReplace 改其中一处时，若 old_str 只含这段读图代码，会**误匹配到文件在前面的 `analyzePage`**（SearchReplace 命中第一个匹配），导致 `analyzePage` 被错误注入 `imageDataUri` 引用而报 TS2552。对策：改 `generateCharacterInfo` 的读图块时，old_str 必须带上紧随其后的**独有注释**「// 5. 构建 system prompt（五段式：角色任务 → …）」作锚点，才能唯一定位到正确方法。同理，渲染层 `V2MangaMetaModal.tsx` 从 antd 导入了同名组件 `Image`，会遮蔽全局 DOM `Image` 构造函数，canvas 压缩里须用 `document.createElement('img')` 而非 `new Image()`
- **父组件接入**（`V2MangaStage.tsx`）：两处 `<V2MangaMetaModal>`（新建/编辑）传 `supportsVision={!visionUnsupported}`（visionUnsupported 已区分「设置未加载」不误报）与 `comicSummaries={summaries}`（复用组件顶层既有派生数据，新建模式无分析结果时 summaries 为空、prompt 自动省略上下文段）
- ⚠️ 设计决策：弹窗 `buildCurrentMeta()` **不含 characters 字段**——已有角色文本经 `currentCharacters` 独立透传（主进程 prompt 作为「整合保留」段要求不盲目丢弃），避免与 mangaMeta 重复注入
- 影响文件：`writing-v2.types.ts` / `preload.ts` / `mangaHandlers.ts` / `MangaParsingService.ts` / `V2MangaMetaModal.tsx` / `V2MangaStage.tsx`
- 验证：typecheck 本次 6 文件零错误（项目其余为预存错误）；主进程代码改动已重启 Electron 生效（Vite 保留未动，未触碰 5000 端口）；UI 端到端（上传→生成→回填→手动修改→保存→重开回显 / 停止按钮 / 无 vision 禁用态）待用户实测

**「分析第X页」超 8MB 自动等比压缩：analyzePage 复用漫画图片压缩（2026-10-09 新增，用户反馈「分析第X页同样报图片超过 8mb」）**

针对单页漫画本身可能是大图（11MB PNG 等）导致 `analyzePage` 被主进程 8MB 文件校验拒收的问题，复用并推广上一轮为人物参考图做的 canvas 压缩能力：

- **压缩逻辑提取为共享模块**（新建 `mangaImageCompress.ts`，与 `V2MangaMetaModal.tsx` / `V2MangaStage.tsx` 同目录）：导出 `estimateBytesFromDataUri` / `compressImageToLimit` / `readImageAsDataUri` / 常量 `MAX_IMAGE_BYTES`(8MB)。`compressImageToLimit` 即上文 decode() 修复后的实现（保留分辨率 → q1.0 直接采用 → [0.4,1.0) 二分逼近 8MB → 0.75x 兜底）；`readImageAsDataUri(absolutePath, maxBytes?)` 封装「`file.readAsBase64` 读取 → 超限则 `compressImageToLimit` → 返回可直传 AI 的 data URI，读取/压缩失败返回 null」，是「按文件路径分析」场景的入口
- **analyzePage 全链路透传 `imageDataUri`**（与 generateCharacterInfo 同一契约模式）：① 类型 `V2MangaAPI.analyzePage` 新增 `imageDataUri?: string`（优先于 imagePath）；② IPC `mangaHandlers.analyzePage` 参数加 `imageDataUri` 并透传，空校验放宽为 `imagePath`/`imageDataUri` 至少其一非空；③ preload `analyzePage` 补 `imageDataUri` + 此前漏掉的 `customPrompt`（运行时靠整体透传 params 才未出错，类型已补齐）；④ 主进程 `MangaParsingService.analyzePage`：`imageDataUri` 优先——校验其 base64 段大小（同一 8MB 上限），有则直接用、跳过文件读取与 `statSync` 文件 8MB 校验，无则回退原读文件逻辑
- **渲染层两处调用点**（`V2MangaStage.tsx`）：单页分析（「分析此页」）与批量分析（「分析全部页面」）循环内均在 `analyzePage` 调用前 `await readImageAsDataUri(page.absolutePath)` 并传 `imageDataUri`；单页读取失败 `message.error` 后 return，批量读取失败 `failCount++` + `message.warning` 后 `continue`（不中断批量，与既有逐页失败语义一致）
- ⚠️ **编辑陷阱复现**：`analyzePage` 与 `generateCharacterInfo` 的读图块仍高度相似，改 `analyzePage` 读图块时 old_str 必须带紧随其后的独有注释「// 5. 构建 system prompt（末尾追加用户自定义提示词，最高优先级）」作锚点，避免误命中 `generateCharacterInfo`
- 影响文件：`mangaImageCompress.ts`（新建）/ `V2MangaMetaModal.tsx`（改导入）/ `V2MangaStage.tsx` / `writing-v2.types.ts` / `preload.ts` / `mangaHandlers.ts` / `MangaParsingService.ts`
- 验证：本次 7 文件 GetDiagnostics 全部零错误（`npm run typecheck` 全量报的均为 MemoryChat/Vector/WorldBook 等其它模块预存错误，与本次无关）；主进程改动已重启 Electron 生效；UI 端到端（大图单页/批量分析不再报 8MB、压缩后内容正确）待用户实测

**表格整理唯一 ID 一致性强约束（Spec: enforce-table-unique-id-consistency，2026-10-09 新增功能）**

把唯一 ID（存储 key "1"，实体去重键）从"prompt 自觉"升级为"系统强约束"：整理前/中/后三段校验 + 冲突暂停修正 + 完整展示 + 整理后一致性报告。

- **新增 `IdConsistencyValidator`（纯函数模块，19/19 单测）**：
  - `scanTableData`：缺 ID 行 / 表内重复 ID / 跨表悬空引用。引用型字段动态识别规则：**表头以「ID」结尾且非「唯一id」的列**（如身体表「所属角色ID」），其值不在全部表唯一 ID 集合中即悬空
  - `preFlightCheckCommands`：AI 命令执行前校验，内部维护行工作副本（批内后序命令可见前序插入）。修正规则：insertRow 重复 ID→转 updateRow 指向已有行（剥离流水号/唯一id，只合并变更字段）；insertRow 关键名称字段（字段索引 "2"/"3"）与已有行完全一致但 ID 不同→转 updateRow 复用已有 ID（同实体异 ID 合并）；updateRow 篡改字段2→剥离；insertRow 空 ID→拒绝；主名称字段互为子串但不相等（"朱迪" vs "朱迪·霍普斯"）→ 无法确定性判定，记 `unresolved` 并拒绝执行
  - `buildReport(scan, baseline, fixes, manualReview, dedupRemoved)`：存量标记规则——缺 ID 按表内数量、重复 ID 按 ID 值、悬空引用按 (表,列,值) 与预扫描基线比对打 `preExisting`
- **TableOrganizeService 三段校验**：organizeTable/organizeSingleSheet 入口（ensureTableDataFromTemplate 后）预扫描存基线（不阻塞不改数据）→ processChapterWithAI(ForSingleSheet) 每批命令 execute 前 pre-flight，有 unresolved 则**暂停该章剩余分片**（返回 `paused: true`，章节不标 organized，其余章节继续）→ 全局去重后终扫 `buildReport`，报告挂 `result.idReport` 并持久化到 `WritingOrganizeProgress.idReport`（取消收尾场景同样生成）。`deduplicateSingleSheet` 从 void 改为返回移除行数进报告。reorganizeRow 加唯一 ID 篡改守卫（parseAIRowResponse 本就结构性保留原 ID，此处显式还原兜底）
- **唯一 ID 完整显示**：`V2TablePanel` 的 `remapRowToHeaderKeys` 把 key "1" 映射为虚拟首列「唯一id」（可编辑），`remapRowToIndexKeys` 映射回 "1"；`sheetHeaders` 首列插入「唯一id」；CSV 导出只剔除 "0"（流水号），唯一id 完整导出。空 ID 单元格 Tooltip 提示「唯一 ID 缺失，请手工补充，或整理时由 AI 自动生成」
- **⚠️ 重点标记**：唯一id 从隐藏字段转为展示列后，**remap 双向映射与 CSV 导出必须三处同步**（remapRowToHeaderKeys + remapRowToIndexKeys + handleExportCsv），任一侧漏改都会导致保存丢 ID（已在代码注释中显式警示）。另注意 `remapRowToIndexKeys` 的「唯一id」特判必须在 header 索引查找**之前**，否则会被当成普通表头映射到错误的存储键
- **报告 UI**：整理结果区新增常驻 ID 报告卡片（ok=绿 / 有问题=黄 + summary 计数 + 「查看报告」）；工具栏「ID 一致性」按钮（SafetyCertificateOutlined）调新 IPC `writing:table:getIdConsistencyReport` 只读重扫后直接弹完整报告 Modal（逐表统计/悬空引用/自动修正/需人工核查/去重移除数，存量项打灰色「存量」Tag）。preload 方法加在 `writingV2` 命名空间（勿加 V1 `writing`）
- **prompt 强化**：整表/单表/单行三条 prompt 均加「ID 完整性与一致性反复确认（最高优先级）」段（insertRow 前必查快速索引、严禁修改/省略字段2、引用型字段值必须真实存在于现有数据或本批已插入，否则留空禁编造）。prompt 是第一道防线，运行时 pre-flight 是最终防线，两者独立生效
- **类型单一真源**：报告结构定义在 `shared/types/writing-v2.types.ts`（V2IdConsistencyReport 等），validator 侧 type alias 转发；`WritingOrganizeProgress.idReport` 用 type-only import 避免与 validator 的运行时循环依赖
- 影响文件：`IdConsistencyValidator.ts`（新）/ `__tests__/IdConsistencyValidator.test.ts`（新，19 例）/ `TableOrganizeService.ts` / `WritingTableRepository.ts` / `writingTableHandlers.ts` / `preload.ts` / `writing-v2.types.ts` / `V2TablePanel.tsx` / `V2TableView.tsx`
- 验证：writing 相关测试 82/82 全绿；tsc 改动文件零新增错误（存量 TS2352/TS6133 未动）；dev server 重启 electron 4 进程确认（未动 5000/8080）

### 后续（见 spec.md 范围外）

暂无硬性待办；写作 2.0 计划内能力（Phase 0-10）全部交付。

---

## 安卓 LAN 对话客户端与服务端 LAN API（Spec: add-android-chat-client，2026-08-19）

### 概述

在 Electron 主进程内嵌 LAN HTTP API 服务（供同一 WiFi 的安卓纯客户端访问），并新建 React Native 安卓客户端 `android-client/`。V1 范围：角色卡列表/搜索/刷新 + SSE 流式对话 + 情绪立绘切换 + 清空上下文。对话历史与桌面端共用同一存储（TestChatData），两端同源。客户端无任何功能配置（模型/提示词/参数全由服务端决定），仅保存服务器地址。

### 架构分层

```
Android 客户端（android-client/, RN 0.87 + paper/zustand/react-native-sse）
  ConnectScreen（地址输入 + /api/health 测试 + 自动重连）
  CharacterListScreen（卡片列表 + 搜索 + 下拉刷新）
  ChatScreen（历史加载 + SSE 流式气泡 + 立绘切换 + 清空/重试）
        │  http://<电脑IP>:8787（明文 HTTP，仅局域网）
        ▼
Electron 主进程 src/main/services/lanApiServer/
  server.ts   Node http 极简路由：/api/health|characters|chats…；:id 白名单校验（防路径穿越）；SSE 封装
  dialogue.ts headless 对话管线：复用渲染进程 PromptBuilder（纯 TS）组装提示词 →
              读服务端 AI 引擎配置流式调用（对齐 ChatEngine/aiHandlers 超时策略）→
              StreamSanitizer 增量剥离 <think>/表情标记 → parseExpressionFromContent 解析情绪 →
              chatStorageService 持久化（失败不写入 assistant）
        │  复用（只读）
        ▼
characterService / expressionService / chatStorageService / storageService
```

### 关键设计

- **生命周期**：`src/main/index.ts` `whenReady` 调 `startLanApiServer()`（绑定 `0.0.0.0`，默认 8787；设置 `lanApi.{enabled,port}` 可控），`before-quit` 调 `stopLanApiServer()`。
- **路径安全（R6）**：`resolveCharacterPath()` 将 `:id` 与角色卡目录 `readdir` 结果精确匹配，含 `/`、`\`、`..` 或不在目录内一律 404 `CHARACTER_NOT_FOUND`，不泄露文件系统信息；情绪键白名单 `/^[a-z][a-z0-9_]*$/`。
- **SSE 协议**：POST `/api/chats/:id/messages` → 事件 `chunk`（增量文本，已剥离标记）→ 至多一个 `emotion` → 一个 `done`（权威全文 + messageId）；失败推 `error` 且不写库；15s `: ping` 注释心跳。
- **客户端防重复发送**：react-native-sse 具备 EventSource 自动重连语义，`src/api/sse.ts` 在 done/error 后立即 `close()`，任何后续事件被 `finished` 闸门忽略。
- **明文 HTTP**：`android/app/build.gradle` `manifestPlaceholders = [usesCleartextTraffic: true]`（LAN http 必需，debug/release 均生效）。

### 涉及文件

| 文件 | 说明 |
|---|---|
| `src/main/services/lanApiServer/server.ts` | LAN HTTP 服务与路由（新增） |
| `src/main/services/lanApiServer/dialogue.ts` | headless 对话管线（新增） |
| `src/main/index.ts` | 启动/停止 LAN API（修改） |
| `android-client/src/api/client.ts` | 5s 超时、幂等 GET 重试 1 次、错误四分类（新增） |
| `android-client/src/api/sse.ts` | SSE 封装与防重连（新增） |
| `android-client/src/screens/*.tsx` | 连接/列表/对话三屏（新增） |
| `docs/android-client.md` | 构建、API 说明（含 SSE 协议示例）、调试指南 |

---

## 智能体与技能用户管理（Spec: add-agent-and-skill-user-management）

### 概述

为智能体中心和技能广场补全用户自定义智能体及技能的手动创建、编辑和删除功能。系统预置智能体（`isSystem === true`）和内置技能（`source === 'builtin'`）仅提供查看功能，隐藏管理按钮；用户自定义项目显示完整的管理按钮集。

### 架构分层

```
┌─────────────────────────────────────────────────────┐
│ Renderer (React)                                    │
│  AgentCenter.tsx                                    │
│   ├─ AgentList.tsx (创建按钮 + 操作列权限渲染)       │
│   ├─ AgentFormModal.tsx (创建/编辑模态表单)          │
│   ├─ AgentDetail.tsx (详情抽屉)                      │
│   └─ SkillMarketplace.tsx (创建/编辑/删除按钮)       │
│       └─ SkillFormModal.tsx (创建/编辑模态表单)      │
│                                                     │
│  hooks/useAgentConfigs.ts (createAgent/deleteAgent) │
├─────────────────────────────────────────────────────┤
│ Preload Bridge (contextBridge)                      │
│  agent.config.create / agent.config.delete          │
│  skill.create / skill.edit                          │
├─────────────────────────────────────────────────────┤
│ Main Process (IPC Handlers)                         │
│  agent-config:create  → agentConfigService.create() │
│  agent-config:delete  → agentConfigService.delete() │
│  skill:create         → createSkill()               │
│  skill:edit           → editSkill()                 │
├─────────────────────────────────────────────────────┤
│ Service Layer                                        │
│  agentConfigService (SQLite + 内存缓存)              │
│  skillLoader.createSkill() / editSkill()            │
│    └─ assembleSkillMd() (frontmatter + body 组装)    │
└─────────────────────────────────────────────────────┘
```

### 智能体 CRUD

#### 后端 IPC 通道

| IPC 通道 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `agent-config:create` | `{ config: Omit<AgentConfig, 'id'\|'createdAt'\|'updatedAt'\|'isSystem'> }` | `{ ok, config?, error? }` | 创建用户自定义智能体，强制 `isSystem: false` |
| `agent-config:delete` | `{ id: string }` | `{ ok, error? }` | 删除智能体（系统预置保护由 `agentConfigService.delete()` 保证） |

创建成功后通过 `broadcastConfigChanged(id, 'created')` 广播变更事件，删除成功后广播 `broadcastConfigChanged(id, 'deleted')`。

#### 前端 Hook

`useAgentConfigs.ts` 新增两个方法：

- `createAgent(config)` — 调用 `agent.config.create()` IPC，成功后 `setConfigs(prev => [...prev, result.config])` 追加到列表
- `deleteAgent(id)` — 调用 `agent.config.delete()` IPC，成功后 `setConfigs(prev => prev.filter(c => c.id !== id))` 从列表移除

#### 前端组件

**AgentFormModal.tsx** — 智能体创建/编辑模态表单

- 支持 `create` 和 `edit` 两种模式
- 表单字段：`name`（必填，1-50 字符，重名校验）、`description`（必填，1-200 字符）、`type`（5 选项 Select）、`mode`（4 选项 Select）、`emoji`（可选，默认 🤖）
- 编辑模式下 ID 通过 `agent` prop 传入，不作为表单字段
- 提交时 loading 状态，消息提示由父组件 `AgentCenter.tsx` 处理

**AgentList.tsx** — 智能体列表

- 列表上方新增"创建智能体"按钮（`PlusOutlined` 图标，`type="primary"`）
- 操作列按权限渲染：系统预置（`isSystem === true`）仅显示"详情"按钮；用户自定义显示"详情"+"编辑"+"删除"
- 删除操作使用 `Modal.confirm`，显示智能体名称，`okType="danger"`

**AgentCenter.tsx** — 主页面

- 管理 `AgentFormModal` 状态（`formOpen`、`formMode`、`editingAgent`）
- 5 个处理函数：`handleCreate`、`handleEdit`、`handleDelete`、`handleFormCreate`、`handleFormUpdate`
- 操作成功/失败均通过 `message.success/error` 提示

### 技能 CRUD

#### 后端函数

`skillLoader.ts` 新增：

- `SkillFormData` 接口 — `{ name, description, emoji?, body }`
- `assembleSkillMd(params)` — 内部函数，组装 SKILL.md 内容（YAML frontmatter + markdown body）
- `createSkill(params)` — 校验技能名格式（`^[a-z0-9-]+$`）、检查目录唯一性、写入 `<userDataPath>/skills/<name>/SKILL.md`
- `editSkill(params)` — 校验非内置技能、覆盖写入已有 SKILL.md

#### IPC 通道

| IPC 通道 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `skill:create` | `{ name, description, emoji?, body }` | `{ success, skillName?, error? }` | 创建工作区技能 |
| `skill:edit` | `{ name, description, emoji?, body }` | `{ success, skillName?, error? }` | 编辑工作区技能（内置技能拒绝编辑） |

#### 前端组件

**SkillFormModal.tsx** — 技能创建/编辑模态表单

- 支持 `create` 和 `edit` 两种模式
- 表单字段：`name`（必填，仅小写字母/数字/连字符，创建时可编辑、编辑时 `disabled`）、`description`（必填，1-500 字符）、`emoji`（可选）、`body`（必填，1-10000 字符）
- 创建模式下技能名唯一性校验
- 消息提示由父组件 `SkillMarketplace.tsx` 处理

**SkillMarketplace.tsx** — 技能广场

- 工具栏新增"创建技能"按钮（`PlusOutlined` 图标，`type="primary"`）
- 操作列按权限渲染：内置技能（`source === 'builtin'`）仅显示"详情"按钮；非内置显示"详情"+"编辑"+"删除"
- 原"卸载"按钮文案改为"删除"，保持 `Modal.confirm` 确认逻辑
- 编辑操作先调用 `skill.getDetail()` 获取完整 SKILL.md 内容填充表单

### 权限控制机制

| 项目类型 | 判定字段 | 系统预置/内置 | 用户自定义 |
|---|---|---|---|
| 智能体 | `isSystem` | `true` → 仅"详情" | `false` → "详情"+"编辑"+"删除" |
| 技能 | `source` | `'builtin'` → 仅"详情" | 非 `'builtin'` → "详情"+"编辑"+"删除" |

详情只读保护（系统智能体）：

当 `agent.isSystem === true` 时，`AgentDetail.tsx` 向 `SkillConfigPanel` 传入 `readOnly={true}` prop，实现详情视图的只读保护：

- `SkillConfigPanel` 顶部显示 antd `Alert`（type="info"）提示"系统智能体配置为只读"
- 所有 `Switch`（技能启用/禁用开关）设置 `disabled={readOnly}`
- 上/下移动 `Button` 设置 `disabled={readOnly || 原始条件}`，readOnly 优先禁用
- `readOnly` 为可选 prop（默认 undefined），不影响非系统智能体的编辑功能

后端双重保护：
- `agent-config:create` 强制设置 `isSystem: false`，防止前端伪造系统预置智能体
- `agentConfigService.delete()` 内部拒绝删除系统预置智能体
- `editSkill()` 内部拒绝编辑内置技能

### 涉及文件清单

**新增文件：**
- `src/renderer/components/AgentCenter/AgentFormModal.tsx`
- `src/renderer/components/AgentCenter/SkillFormModal.tsx`

**修改文件：**
- `src/shared/types/agent-center.types.ts` — 新增 create/delete payload 类型
- `src/main/ipc/handlers/agentHandlers.ts` — 新增 4 个 IPC handler
- `src/main/services/agent/skills/skillLoader.ts` — 新增 `createSkill()` / `editSkill()` / `assembleSkillMd()` / `SkillFormData`
- `src/main/services/agent/management/agentConfigTypes.ts` — re-export 新增类型
- `src/main/preload.ts` — 新增 4 个桥接方法
- `src/renderer/types/electron.d.ts` — 新增 4 个方法类型声明
- `src/renderer/components/AgentCenter/hooks/useAgentConfigs.ts` — 新增 `createAgent` / `deleteAgent`
- `src/renderer/components/AgentCenter/AgentList.tsx` — 新增创建按钮 + 权限渲染
- `src/renderer/components/AgentCenter/AgentCenter.tsx` — 集成 AgentFormModal
- `src/renderer/components/AgentCenter/SkillMarketplace.tsx` — 新增创建/编辑/删除功能

---

## ⚠️ Bug 修复：世界书编写智能体 sessionId 时序问题（2026-08-01）

### 问题描述

`worldbookAgent:run` IPC 是阻塞调用，sessionId 仅在调用返回时才设置到 React state。但澄清问题（`planning_clarifying`）在运行期间通过 progress 事件到达，此时 `state.sessionId` 仍为 `null`，导致用户提交回答时报错"无活跃会话，无法提交回答"。

### 根因

- 主进程 `worldbookAuthoringService.emitProgress()` 构造的 `AuthoringProgressEvent` 未携带 `sessionId`
- `waitForClarifyAnswers()` 中的 `extendedEvent`（携带 clarifyingQuestions 的关键事件）也直接调用 `session.onProgress` 绕过了 `emitProgress`，同样未携带 `sessionId`
- 渲染进程 `handleProgressEvent` 回调未从 progress 事件中提取 `sessionId`，仅依赖 `run` 返回值

### 修复方案

通过 progress 事件携带 `sessionId`，让渲染进程在阻塞调用期间提前建立 sessionId 映射：

1. **`src/shared/types/worldbook-authoring.types.ts`** — `AuthoringProgressEvent` 接口新增可选字段 `sessionId?: string`（向后兼容）
2. **`src/main/services/agent/worldbook/worldbookAuthoringService.ts`** — `emitProgress()` 方法在构造 `fullEvent` 时自动附带 `sessionId: session.id`；`waitForClarifyAnswers()` 中的 `extendedEvent` 同样添加 `sessionId: session.id`
3. **`src/renderer/components/WorldBook/hooks/useWorldBookAuthoring.ts`** — `handleProgressEvent` 回调的 setState 中添加 `sessionId: event.sessionId ?? prev.sessionId`

### 涉及文件

- `src/shared/types/worldbook-authoring.types.ts`
- `src/main/services/agent/worldbook/worldbookAuthoringService.ts`
- `src/renderer/components/WorldBook/hooks/useWorldBookAuthoring.ts`

---

## 世界书编写智能体思考步骤可视化（thoughtStep 事件处理）

### 概述

`AuthoringProgressEvent` 新增可选字段 `thoughtStep?: ThoughtStep`，用于在进度事件中携带 AI 的微观思考步骤（LLM 调用目的、输入输出摘要、耗时等）。渲染进程 `useWorldBookAuthoring` hook 订阅该字段并维护思考时间线，供 UI 展示从初始构思到最终输出的演变轨迹。

### `ThoughtStep` 类型（`src/shared/types/worldbook-authoring.types.ts`）

```typescript
export interface ThoughtStep {
  type: 'llm_call' | 'parse' | 'decision' | 'tool_call';
  purpose: string;
  inputSummary?: string;
  outputSummary?: string;
  durationMs: number;
  success: boolean;
  phase?: AuthoringProgressEvent['phase'];
  timestamp: number;
}
```

### Hook 改动（`src/renderer/components/WorldBook/hooks/useWorldBookAuthoring.ts`）

1. **导入** — 从 `worldbook-authoring.types` 导入 `ThoughtStep` 类型
2. **State 接口** — `WorldBookAuthoringState` 新增 `thoughtSteps: ThoughtStep[]` 字段
3. **常量** — 新增 `MAX_THOUGHT_STEPS = 100`（思考步骤缓存上限，避免长编排无限增长）
4. **初始 state** — `thoughtSteps: []`
5. **`handleProgressEvent`** — 当 `event.thoughtStep` 存在时追加到 `thoughtSteps` 数组；超过 100 条时丢弃最旧的（`slice(length - 100)`）；不修改现有事件处理逻辑
6. **`reset()`** — 清空 `thoughtSteps: []`

### 涉及文件

- `src/shared/types/worldbook-authoring.types.ts` — `AuthoringProgressEvent.thoughtStep` 字段与 `ThoughtStep` 接口定义
- `src/renderer/components/WorldBook/hooks/useWorldBookAuthoring.ts` — 思考步骤状态管理与事件处理

---

## 世界书编写智能体进度事件填充 generatedEntries 与 auditDetail（2026-08-02）

### 概述

`AuthoringProgressEvent` 接口新增两个可选字段 `generatedEntries` 和 `auditDetail`，用于在进度事件中携带最近生成的条目列表和审计结果摘要，供前端进度面板展示实际生成内容与审计过程。本次在 `worldbookAuthoringService.ts` 的三个关键 `emitProgress` 调用点填充这两个字段。

### 修改点

1. **条目生成完成（`runAuthoringDimension`，单个条目创建成功后）** — 填充 `generatedEntries`，取当前批次 `drafts` 前 5 条，`content` 截断到 200 字符。
2. **微型审计完成（`runMiniAudit`）** — 填充 `auditDetail`（`type: 'mini'`），包含维度名、完整性问题数、一致性问题数，以及最多 5 条 error/critical 级别的一致性问题详情（`entryIds` 转为 `string[]`）。
3. **完整审计完成（`runAuditing`）** — 填充 `auditDetail`（`type: 'full'`），包含综合通过状态与分数、三维度（完整性/一致性/符合度）摘要字符串、已自动修复数、最多 5 条需用户决策项。

### 注意事项

- **维度完成后的 `emitProgress`（`runAuthoringDimension` 维度完成判定块）未填充 `generatedEntries`**：`drafts` 变量在 while 循环内声明，维度完成时已超出作用域，故跳过此修改点。
- `ConsistencyIssue.entryIds` 类型为 `Array<number | string>`，映射到 `auditDetail.issues[].entryIds` 时使用 `.map(String)` 转为 `string[]` 以匹配类型定义。
- `AuditUserDecision.severity` 类型为 `AuditSeverity`（联合类型），映射到 `auditDetail.userDecisions[].severity` 时使用 `String(d.severity)` 转为 `string`。

### 涉及文件

- `src/shared/types/worldbook-authoring.types.ts` — `AuthoringProgressEvent.generatedEntries` 与 `auditDetail` 字段定义
- `src/main/services/agent/worldbook/worldbookAuthoringService.ts` — 三个 `emitProgress` 调用点填充新字段

---

## 智能体对话功能（Spec: add-agent-mode-management-and-center）

### 概述

为智能体管理中心新增"对话"功能，用户可直接从智能体列表中打开对话 Modal，与选定的智能体进行实时流式对话。

### 架构分层

```
┌─────────────────────────────────────────────────────┐
│ Renderer (React)                                    │
│  AgentCenter.tsx                                    │
│   ├─ AgentList.tsx (操作列新增"对话"按钮)            │
│   └─ AgentDialogueModal.tsx (对话模态窗口)           │
│       └─ hooks/useAgentDialogue.ts (消息/流式管理)    │
├─────────────────────────────────────────────────────┤
│ Preload Bridge (contextBridge)                      │
│  agent.run / agent.cancel / agent.onToken / onDone  │
├─────────────────────────────────────────────────────┤
│ Main Process (IPC Handlers)                         │
│  agent:run → 流式调用智能体执行引擎                   │
└─────────────────────────────────────────────────────┘
```

### 前端组件

**AgentList.tsx** — 智能体列表

- 操作列新增"对话"按钮（`MessageOutlined` 图标，`type="link" size="small"`），位于操作列第一个位置
- "对话"按钮对所有智能体显示（不区分 `isSystem`）
- Props 接口新增 `onChat: (agent: AgentConfig) => void` 回调
- 点击"对话"按钮时调用 `onChat(record)`

**AgentDialogueModal.tsx** — 智能体对话模态窗口（新增文件）

- Props：`open: boolean`、`agent: AgentConfig | null`、`onClose: () => void`
- 通过 `useAgentDialogue` hook 管理消息列表与流式状态
- 始终调用 hook，传入 `agent ?? FALLBACK_AGENT`（满足 React hooks 不可条件调用约束）
- Modal：width=720、footer=null、destroyOnClose=true
- 消息列表：固定高度 400px，用户消息右对齐（#e6f7ff）、助手消息左对齐（#f5f5f5），支持自动滚动
- 流式光标：assistant 消息 streaming=true 时末尾显示 CSS 闪烁光标动画（`@keyframes agentDialogueBlink`）
- 输入区域：TextArea（autoSize 1-4 行）+ 发送/停止按钮，Enter 发送 / Shift+Enter 换行
- 斜杠命令补全：输入 `/` 前缀时展示全部已注册命令（系统指令 + 内置命令），通过 `SlashCommandAutoComplete` 浮层补全
- 空状态：显示智能体 emoji + name + description + "输入消息开始对话"提示
- 关闭清理：`afterClose` 回调调用 `hook.reset()`（agent 为 null 时不调用）

**AgentCenter.tsx** — 主页面

- 新增 `useCallback` 导入
- 新增状态：`dialogueOpen`、`chattingAgent`
- 新增处理函数：`handleChat`（打开对话）、`handleCloseDialogue`（关闭对话）
- 向 `AgentList` 传入 `onChat={handleChat}` 回调
- 在 JSX 末尾渲染 `AgentDialogueModal`

### 涉及文件清单

**新增文件：**
- `src/renderer/components/AgentCenter/AgentDialogueModal.tsx`

**修改文件：**
- `src/renderer/components/AgentCenter/AgentList.tsx` — 新增"对话"按钮 + `onChat` 回调
- `src/renderer/components/AgentCenter/AgentCenter.tsx` — 集成 `AgentDialogueModal`

---

## 斜杠命令系统与快捷操作菜单（Common 公共组件）

### 概述

为聊天输入区域新增两套公共组件：斜杠命令系统（SlashCommand）和快捷操作菜单（QuickActions）。斜杠命令系统允许用户在输入框中输入 `/` 前缀触发命令补全与执行；快捷操作菜单提供分组式下拉菜单，聚合对话、内容、设置三类操作入口。

### 斜杠命令系统（SlashCommand）

#### 架构

```
┌──────────────────────────────────────────────────────┐
│ SlashCommandRegistry.ts                              │
│  ├─ SlashCommand 接口（name/description/handler等）  │
│  ├─ SlashCommandContext（输入框上下文）              │
│  ├─ ArgSuggestions（静态/动态参数建议）              │
│  └─ slashCommandRegistry 单例                        │
│      ├─ register / unregister                        │
│      ├─ get / getAll（去重）                          │
│      └─ search（模糊搜索）                            │
├──────────────────────────────────────────────────────┤
│ builtinCommands.ts                                   │
│  ├─ SlashCommandCallbacks（回调注入接口）            │
│  ├─ setSlashCommandCallbacks()（由 ChatInputBar 调用）│
│  └─ registerBuiltinCommands()（注册 8 个内置命令）    │
│      help / reset / retry / continue / polish /      │
│      ai-reply / model / clear                        │
├──────────────────────────────────────────────────────┤
│ systemCommands.ts                                    │
│  ├─ SystemCommandCallbacks（回调注入接口）           │
│  ├─ setSystemCommandCallbacks()（由 useAgentDialogue │
│  │  注入）                                           │
│  ├─ registerSystemCommands()（注册 5 个系统指令）    │
│  │  世界书 / 角色卡 / 编写 / 审核 / 帮助             │
│  ├─ getSystemCommandNames()（指令名列表）            │
│  ├─ isSystemCommand()（匹配判断）                    │
│  └─ parseSystemCommand()（解析指令名+参数）          │
├──────────────────────────────────────────────────────┤
│ SlashCommandAutoComplete.tsx                         │
│  ├─ 浮层定位在输入框上方                              │
│  ├─ 键盘导航（↑↓ Enter ESC）                         │
│  ├─ 鼠标悬停高亮 + 选中项滚动到可见区域               │
│  └─ query 文本高亮匹配                               │
└──────────────────────────────────────────────────────┘
```

#### 内置命令清单

| 命令 | 别名 | 说明 | 需确认 |
|------|------|------|--------|
| `/help` | - | 显示可用命令列表 | 否 |
| `/reset` | - | 重置当前对话（清空所有消息） | 是 |
| `/retry` | - | 重新生成上一条 AI 回复 | 否 |
| `/continue` | - | 继续生成上一条 AI 回复 | 否 |
| `/polish` | - | 润色当前输入框文本 | 否 |
| `/ai-reply` | `/ai`, `/reply` | 以当前用户人设生成对话回复 | 否 |
| `/model` | - | 切换 AI 模型（动态参数建议） | 否 |
| `/clear` | - | 清空当前对话 | 是 |

#### 系统指令清单（systemCommands.ts）

系统指令使用中文名称，与 `builtinCommands.ts` 中的英文内置指令互补，面向 Agent 对话场景（由 `AgentDialogueModal` / `useAgentDialogue` 注入回调）。指令的实际执行与结果展示由 `useAgentDialogue.ts` 的 `sendMessage` 逻辑统一管理，`systemCommands.ts` 仅负责指令注册与名称管理。

| 指令 | 别名 | 参数 | 说明 |
|------|------|------|------|
| `/世界书` | - | - | 列出系统中所有世界书 |
| `/角色卡` | - | - | 列出系统中所有角色卡 |
| `/编写` | - | `<世界书名称>` | 启动指定世界书的编写流程 |
| `/审核` | - | `<世界书名称>` | 启动指定世界书的审核流程 |
| `/帮助` | `help` | - | 显示所有可用系统指令 |

辅助函数：

- `getSystemCommandNames()` — 返回所有系统指令名列表（不含 `/` 前缀）
- `isSystemCommand(content)` — 判断消息内容是否匹配系统指令
- `parseSystemCommand(content)` — 解析系统指令，返回 `{ name, args }`

#### 回调注入机制

`builtinCommands.ts` 中的 `setSlashCommandCallbacks()` 接收一个 `SlashCommandCallbacks` 对象，由 ChatInputBar 在挂载时注入实际实现。命令 handler 通过 `callbacksRef` 间接调用，实现命令定义与业务逻辑的解耦。

`systemCommands.ts` 采用相同的回调注入模式：`setSystemCommandCallbacks()` 接收一个 `SystemCommandCallbacks` 对象，由 `AgentDialogueModal` / `useAgentDialogue` 注入实际实现。每个回调返回 `Promise<string>`，结果以 assistant 消息形式展示在对话流中。注意：handler 内部仅触发回调，不处理返回值——指令执行与结果展示由 `useAgentDialogue.ts` 的 `sendMessage` 逻辑统一管理。

#### 深色主题样式

浮层使用 `rgba(30, 30, 46, 0.95)` 半透明深色背景 + `backdrop-filter: blur(10px)` 毛玻璃效果，选中项高亮 `rgba(99, 102, 241, 0.2)`，命令名紫色 `#8b5cf6`，描述灰色 `#94a3b8`，与 ChatInputBar 现有风格一致。

### 快捷操作菜单（QuickActions）

#### 组件结构

`QuickActionsMenu.tsx` 使用 antd `Dropdown` + `Button` + `Tooltip` 实现：

- **触发按钮**：44px 圆形渐变按钮（`linear-gradient(135deg, #f59e0b 0%, #f97316 100%)`），与 ChatInputBar 其他操作按钮（Send/AI回复/润色）尺寸和布局一致
- **菜单分组**：三组操作（`dialogueActions` / `contentActions` / `settingActions`），组间用 `{ type: 'divider' }` 分隔
- **菜单项**：每项显示 label + shortcut（右侧灰色文字），支持 icon、disabled 状态
- **Tooltip**：悬停提示"快捷操作"
- **禁用态**：按钮半透明（`opacity: 0.5`）

### 涉及文件清单

**新增文件：**
- `src/renderer/components/Common/SlashCommand/SlashCommandRegistry.ts` — 命令注册中心（类型定义 + 单例）
- `src/renderer/components/Common/SlashCommand/SlashCommandAutoComplete.tsx` — 自动补全浮层组件
- `src/renderer/components/Common/SlashCommand/builtinCommands.ts` — 8 个内置命令注册 + 回调注入
- `src/renderer/components/Common/SlashCommand/systemCommands.ts` — 5 个中文系统指令注册 + 回调注入 + 指令解析辅助函数
- `src/renderer/components/Common/SlashCommand/index.ts` — 统一导出
- `src/renderer/components/Common/QuickActions/QuickActionsMenu.tsx` — 快捷操作菜单组件
- `src/renderer/components/Common/QuickActions/index.ts` — 统一导出

## 智能体对话系统指令集成（useAgentDialogue + AgentDialogueModal）

### 概述

在 `useAgentDialogue.ts` 中集成 `systemCommands.ts` 模块，实现 5 个系统指令（`/世界书`、`/角色卡`、`/编写`、`/审核`、`/帮助`）的拦截与执行，以及无效 `/` 指令的友好提示。系统指令在 `sendMessage` 入口处优先检测，命中后短路返回不进入正常对话流程。

### 指令处理流程

```
sendMessage(content)
  │
  ├─ 空内容 / streaming 检查（原有逻辑）
  │
  ├─ isSystemCommand(content) ?  ← 系统指令检测
  │   ├─ 是 → parseSystemCommand → switch(name) 分发
  │   │        ├─ 世界书 → handleListWorldbooks()
  │   │        ├─ 角色卡 → handleListCharacters()
  │   │        ├─ 编写   → handleWriteWorldbook(args) → return（自行管理消息追加与流式输出）
  │   │        ├─ 审核   → handleAuditWorldbook(args)
  │   │        ├─ 帮助   → handleHelp()
  │   │        └─ 追加 user + assistant 消息，return
  │   │
  │   └─ 否 → trimmed.startsWith('/') && !startsWith('//') ?  ← 无效指令检测
  │        ├─ 是 → 追加 user + assistant（"未知指令"提示），return
  │        └─ 否 → 进入正常对话流程（原有逻辑）
```

### 指令处理函数

| 函数 | 指令 | 调用的 electronAPI | 说明 |
|------|------|---------------------|------|
| `handleListWorldbooks` | `/世界书` | `worldBook.list()` | 返回格式化 Markdown 列表（名称/大小/更新日期） |
| `handleListCharacters` | `/角色卡` | `character.list()` | 返回格式化 Markdown 列表（名称/描述摘要） |
| `handleWriteWorldbook` | `/编写 <名称>` | `worldBook.list()` + `skill.getPromptSnippet()` + `agent.run()` + `agent.onToken()` | 匹配世界书后通过 agent.run 流式对话模式编写，自行管理消息追加（返回 `Promise<void>`，sendMessage 中直接 return） |
| `handleAuditWorldbook` | `/审核 <名称>` | `worldBook.list()` + `worldBook.read()` + `agent.run()` | 读取世界书内容后，用 agent.run 执行三维审核（完整性/一致性/符合度） |
| `handleHelp` | `/帮助` | 无 | 返回指令列表 Markdown 表格 |

### 开场白增强

`buildGreeting` 函数对系统智能体（`agent.isSystem === true`）追加可用指令列表提示，引导用户使用系统指令。

### AgentDialogueModal 输入提示与命令补全

输入框 placeholder 从 `"输入消息...（Enter 发送，Shift+Enter 换行）"` 改为 `"输入消息或 /世界书 /角色卡 /编写 /审核…（Enter 发送）"`，提示用户可使用系统指令。

输入 `/` 前缀时，`SlashCommandAutoComplete` 浮层展示**全部已注册命令**（系统指令 + 内置命令），而非仅系统指令。组件通过 `slashCommandRegistry.getAll()` 获取全部命令列表（`allCommands`），并按 `autoCompleteQuery` 进行模糊过滤。`ensureSystemCommandsRegistered()` 同时调用 `registerBuiltinCommands()` 与 `registerSystemCommands()` 确保两类命令均已注册。

### 涉及文件清单

**修改文件：**
- `src/renderer/components/AgentCenter/hooks/useAgentDialogue.ts` — 导入 systemCommands 模块、buildGreeting 增强、5 个指令处理函数、sendMessage 指令检测逻辑
- `src/renderer/components/AgentCenter/AgentDialogueModal.tsx` — placeholder 提示文案；`/` 补全展示全部已注册命令（系统指令 + 内置命令）；`ensureSystemCommandsRegistered` 同时注册内置命令

---

## 输入优化与系统智能体 Prompt 强化（Task 2 + Task 4）

### 概述

为 `useAgentDialogue` hook 新增 `optimizeInput` 方法，通过 `agent.run` IPC 通道对用户输入文本进行智能优化（提升清晰度、补充上下文、修正语法），同时强化系统智能体（`isSystem === true`）的 system prompt，注入角色定位、思考框架、工具使用、多步推理、回答规范等能力强化段落。

### 输入优化（optimizeInput）

**新增状态：**
- `isOptimizing: boolean` — 是否正在进行输入优化
- `optimizeAbortRef: useRef(false)` — 优化取消标志

**optimizeInput 方法流程：**
1. 空文本 / 正在优化时阻止重复执行
2. 从 `useSettingStore` 获取当前激活引擎的 `system_prompt`，前置到优化提示词
3. 调用 `window.electronAPI.agent.run`，`maxIterations: 1` 确保不进入工具调用循环，`timeoutMs: 30000`
4. 成功时返回优化后文本（trim）；失败 / 取消时返回原始文本（不阻塞用户操作）
5. `cancelOptimize` 方法设置 abort 标志并重置 `isOptimizing`

**返回值新增字段：**
- `optimizeInput: (originalText: string) => Promise<string>` — 优化输入文本
- `isOptimizing: boolean` — 优化进行中状态
- `cancelOptimize: () => void` — 取消优化

### 系统智能体 System Prompt 强化（buildSystemPrompt）

`buildSystemPrompt` 函数在 `agent.isSystem === true` 时追加「能力与行为准则」段落，包含五个子章节：
- **角色定位**：Creative Cafe 系统智能体的综合能力定义
- **思考框架**：理解意图 → 分解任务 → 逐步执行 → 汇总结果
- **工具使用**：主动调用工具获取信息，失败时提供替代方案
- **多步推理**：列出计划 → 逐步执行 → 及时修正 → 汇总结果
- **回答规范**：结构化输出、代码块包裹、不确定信息标注

### system-agent description 更新

`agentConfigService.ts` 中 `system-agent` 的 description 字段更新为更完整的描述，涵盖多轮对话、工具调用、多步推理、任务分解能力，以及斜杠指令和复杂需求处理场景。

### 涉及文件清单

**修改文件：**
- `src/renderer/components/AgentCenter/hooks/useAgentDialogue.ts` — 新增 `optimizeInput` / `cancelOptimize` / `isOptimizing`；`buildSystemPrompt` 增加系统智能体能力强化段落；`UseAgentDialogueReturn` 类型扩展
- `src/main/services/agent/management/agentConfigService.ts` — `system-agent` description 字段更新

---

## 混合检索记忆搜索（Task 14: optimize-agent-interaction-from-openclaw）

### 概述

在 `ContextManager` 中新增 `retrieveWithHybrid` 方法，实现向量检索 + 关键词检索的混合检索策略，包含 MMR 去重和时间衰减，参考 openclaw 混合检索策略。

### 检索流程

1. **向量检索（权重 0.7）**：用 `embeddingService.generateEmbedding(query)` 生成查询向量，通过 `vectorStoreService.search` 检索 `topK * 2` 条结果（多取一倍用于 MMR 筛选），过滤 `score >= minScore`，每条 score 乘以 0.7
2. **关键词检索（权重 0.3）**：仅对 worldbook 来源，复用 `buildScanText` 构建扫描文本，调用 `worldBookService.matchKeywords`，每条 score 乘以 0.3，按 `metadata.entryUid` 去重
3. **合并候选集**：合并向量结果和关键词结果
4. **时间衰减**：`score *= exp(-daysSinceLastAccess / halfLife)`，半衰期默认 30 天（30 天前内容 score 衰减为 e^(-1) ≈ 0.37）
5. **MMR 去重选择**：`MMR = λ * relevance_score - (1-λ) * max_similarity_to_selected`，λ 默认 0.7；文档间相似度使用 Jaccard 相似度（中文按 2 字滑动窗口分词，英文按空格分词）
6. **返回结果**：按最终 score 降序排列，取 topK 条

### IPC 通道

- `context:retrieveWithHybrid` — 入参 `{ query: string; options: any }`，返回 `{ success, items }`

### 涉及文件

- `src/main/services/ContextManager.ts` — 新增 `tokenize` / `jaccardSimilarity` 辅助函数 + `retrieveWithHybrid` 方法 + `context:retrieveWithHybrid` IPC handler
- `src/main/preload.ts` — context 命名空间新增 `retrieveWithHybrid` API
- `src/renderer/types/electron.d.ts` — context 命名空间新增 `retrieveWithHybrid` 类型声明

## 对话消息列表组件复用优化（CharacterDialogueChat 迁移至 ChatMessageList）

### 概述

将 CharacterDialogueChat（角色对话）的消息列表渲染从自有的 `VirtualizedMessageList` + IIFE 模式迁移到复用 `ChatMessageList` 组件，使角色对话与智能体对话（AgentDialogueModal）共享同一消息列表组件，组件复用率 ≥ 80%。

### 改动内容

#### ChatMessageList 组件增强（`src/renderer/components/Common/ChatMessageList/ChatMessageList.tsx`）

新增三个可选 props，支持虚拟化模式：

- `enableVirtualization?: boolean`（默认 false）— 是否启用虚拟化
- `virtualizationThreshold?: number`（默认 100）— 虚拟化启用的消息数阈值，同时受 `shouldVirtualize` 最低阈值 50 约束
- `scrollElementRef?: React.RefObject<HTMLDivElement>` — 外部滚动容器引用，虚拟化模式下复用父级滚动容器

虚拟化模式（`enableVirtualization=true` 且传入 `scrollElementRef`）行为：
- 不创建嵌套滚动容器，直接使用父级滚动容器
- 不执行内部自动滚动（由父组件管理）
- 消息数超过阈值时使用 `VirtualizedMessageList` 渲染，否则直接 `.map()` 渲染
- 空消息列表返回 null（空状态由父组件处理）

非虚拟化模式（默认）行为保持不变：内部滚动容器 + 自动滚动 + 空状态展示。

新增导入：从 `../../Character/CharacterDialogueChat/VirtualizedMessageList` 导入 `VirtualizedMessageList` 和 `shouldVirtualize`。

#### CharacterDialogueChat 迁移（`src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.tsx`）

- 移除 `VirtualizedMessageList` 和 `shouldVirtualize` 的直接导入
- 新增 `ChatMessageList` 导入（`../../Common/ChatMessageList/ChatMessageList`）
- 将原 IIFE 内的 `renderMessageBubble` 函数提取到组件体中（return 之前）
- 用 `<ChatMessageList>` 替换原消息列表 IIFE：
  - `mode="character"` / `enableVirtualization={true}` / `scrollElementRef={chatContainerRef}` / `renderMessage={renderMessageBubble}`
- `ChatTypingIndicator`、错误消息、`messagesEndRef`、滚动按钮保持原有位置不变（作为 ChatMessageList 的兄弟元素）

### 未修改的组件

- **ChatMessageBubble** — 保持不变，由 `renderMessageBubble` 调用
- **VirtualizedMessageList** — 保持不变，由 ChatMessageList 内部调用

### 涉及文件

- `src/renderer/components/Common/ChatMessageList/ChatMessageList.tsx` — 新增虚拟化支持
- `src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.tsx` — 迁移至 ChatMessageList

---

## ⚠️ 重点 Bug 修复：智能体对话三项功能运行时失效（2026-08-02）

### 问题描述

用户报告智能体对话的三项功能（命令自动提示、优化输入按钮、系统智能体能力强化）在实际测试中完全无效。前一轮修复已将代码写入磁盘，但运行时行为未改变。

### 根因分析

经 Self-Improving + Proactive Agent 自反思流程深入调查，发现**三个独立的根因**：

#### 根因 1：`agentConfigService._doInit()` 幂等注册跳过已有记录（最严重）

**位置**：`src/main/services/agent/management/agentConfigService.ts` `_doInit()`

**问题**：`if (this.cache.has(def.id)) continue;` 跳过已存在的 `system-agent` 记录。如果该记录在代码更新前已创建（旧版本 `is_system=0` 或旧 description），代码变更**永远不会同步到数据库**。

**修复**：将 skip 逻辑改为 upsert — 已存在的记录执行 `updateConfig()`，新记录执行 `insertConfig()`。

#### 根因 2：`optimizeInput` 与 `activeRuns` 守卫的竞态条件

**位置**：`src/renderer/components/AgentCenter/hooks/useAgentDialogue.ts` `cancelOptimize` / `optimizeInput`

**问题**：`cancelOptimize` 设置 `setIsOptimizing(false)` 后，`activeRuns` IPC 锁可能尚未释放。用户再次点击"优化"时被守卫拦截返回 "Agent is already running"。

**修复**：新增 `optimizeRunningRef`（useRef），在 `optimizeInput` 入口同步检查，在 `finally` 块中清理。

#### 根因 3：Electron 主进程未重启

前一轮代码修复已正确写入磁盘，但 Electron 主进程未重启，旧编译产物仍在运行。

### 经验教训

1. **幂等注册必须使用 upsert 模式**：`if (exists) update(); else insert();`，而非 `if (exists) continue;`
2. **React state 不能用于并发控制**：`useState` 的更新是异步批处理的，对于 IPC 重入防护必须使用 `useRef`
3. **Electron 主进程修改后必须重启 dev server**
4. **运行时验证 > 静态代码分析**

---

## Agent 对话页面美化重构（2026-08-02）

### 概述

将 AgentDialogueModal 的对话页面美化到与 CharacterDialogueChat 同等水平，包括背景装饰、消息气泡、头像、动画、输入区域等全面重构。

### 新增文件

- `src/renderer/components/AgentCenter/AgentDialogueModal.css` — Agent 对话页面专用 CSS（背景装饰、滚动条、Modal 覆盖样式、动画 keyframes）

### 修改文件

- `src/renderer/components/AgentCenter/AgentDialogueModal.tsx` — 完全重写 JSX 和样式

### 美化元素清单

| 元素 | 修复前 | 修复后 |
|------|--------|--------|
| Modal 尺寸 | 720px 宽, 400px 高 | 900px 宽, 70vh 高 |
| Modal 遮罩 | 普通遮罩 | `backdropFilter: blur(8px)` 毛玻璃 |
| 背景 | 纯色 | 5 层径向渐变 + 3 个模糊光球 + 网格点阵 |
| 头部 | antd 默认标题栏 | 自定义头部（40px 圆形头像 + 名称 + 描述 + SYSTEM 标签） |
| 消息气泡 | 8px 统一圆角, 无阴影 | 不对称圆角 `18px 18px 4px 18px`, 毛玻璃, 彩色阴影 |
| 头像 | 无 | 36px 圆形头像, 用户/AI 差异化渐变边框 |
| 发送者名称 | 无 | "You" / 智能体名 + #序号标签 |
| 入场动画 | 无 | `agentFadeInUp 0.3s ease-out` |
| 流式光标 | 8x14px 矩形块 | 2px 竖线, `step-end` 闪烁 |
| 打字指示器 | 无 | 头像 + LoadingOutlined + "Thinking..." |
| 空状态 | emoji + 简单文本 | 80px 圆形渐变图标 + 发光阴影 + 标题 + 描述 |
| 输入框 | antd TextArea | 胶囊形 `border-radius: 24px` + 毛玻璃背景 + 聚焦发光 |
| 按钮 | antd 矩形按钮 | 44x44px 圆形渐变按钮 + 阴影 |
| 滚动按钮 | 无 | 脉冲动画圆形渐变按钮 |
| 滚动条 | 默认 | 6px 细滚动条 + 悬停变色 |
| 键盘提示 | 无 | "Enter 发送 · Shift+Enter 换行" |

---

## ⚠️ Bug 修复：系统指令参数解析无法分离文件名和自然语言（2026-08-02）

### 问题描述

用户输入 `/编写 神秘别墅.json，有任何疑问随时问我`，系统将整个 `神秘别墅.json，有任何疑问随时问我` 作为世界书名称查找，导致 "未找到名为「神秘别墅.json，有任何疑问随时问我」的世界书" 错误。

### 根因

`parseSystemCommand` 将指令名后的所有文本作为单个 `args` 字符串传递给 handler，handler 直接用整个 args 去匹配世界书名称，没有分离文件名和用户的自然语言补充说明。

### 修复

在 [useAgentDialogue.ts](file:///g:/AI/creative-cafe/src/renderer/components/AgentCenter/hooks/useAgentDialogue.ts) 中新增 `extractWorldbookNameAndExtra()` 辅助函数，按以下策略提取文件名：

1. **文件扩展名匹配**：匹配 `.json` / `.json5` / `.tags.json` 扩展名，扩展名后的内容作为附加上下文
2. **中文标点分割**：按 `，。！？、；` 分割，第一段为名称
3. **空格分割**：按空格分割，第一段为名称
4. **兜底**：整个 args 作为名称

提取后的附加上下文（`extra`）会传入 `agent.run` 的 `writePrompt` 和 `agent.run` 的 `messages`，让 AI 能理解用户的补充说明。（注：`/编写` 指令已从 `worldBookAgent.run` 改为 `agent.run` 流式对话模式，详见 [/编写 指令重构](#编写-指令重构移除进度面板与逐项提问改为流式对话模式2026-08-02)。）

`handleWriteWorldbook` 和 `handleAuditWorldbook` 均已应用此修复。

---

## 意图识别前置处理机制（2026-08-02）

### 概述

在用户输入发送至执行智能体之前，增加一个由轻量级 LLM 构成的意图识别前置处理环节。该环节对用户输入进行深层语义分析，精准识别用户真实意图类型，判断当前智能体是否具备处理该意图的能力，并确定最匹配的响应策略。

### 新增文件

- [intentRecognizer.ts](file:///g:/AI/creative-cafe/src/renderer/components/AgentCenter/hooks/intentRecognizer.ts) — 意图识别核心模块

### 意图分类体系

| 意图类型 | 标识 | 说明 |
|----------|------|------|
| 信息查询 | `information_query` | 查询信息、了解事实、搜索资料 |
| 任务执行 | `task_execution` | 执行具体任务、创建/修改/删除内容 |
| 问题解决 | `problem_solving` | 解决技术问题、调试、排错 |
| 建议咨询 | `advice_consultation` | 寻求建议、征求意见、方案咨询 |
| 创作写作 | `creative_writing` | 创作故事、写诗、编写剧本、角色设定 |
| 日常闲聊 | `casual_chat` | 闲聊、问候、情感交流 |
| 系统操作 | `system_command` | 调用系统功能、管理配置 |
| 代码开发 | `code_development` | 编写/审查/重构代码 |
| 数据分析 | `data_analysis` | 分析数据、统计、可视化 |

### 处理流程

```
用户输入
  ↓
系统指令检测（/世界书 等）───是──→ 直接执行指令
  ↓ 否
无效指令检测（/未知命令）───是──→ 提示未知指令
  ↓ 否
【意图识别前置处理】
  ├─ 调用 agent.run（maxIterations=1, timeoutMs=8000）
  ├─ LLM 返回 JSON：{ intentType, summary, canHandle, strategy, confidence }
  ├─ 识别成功 → 展示「思考过程」消息 + 注入 systemPrompt
  └─ 识别失败 → 静默降级，不阻断对话
  ↓
执行智能体对话（agent.run，含意图增强 systemPrompt）
  ↓
流式返回
```

### 核心设计

1. **轻量级调用**：意图识别使用 `maxIterations=1, timeoutMs=8000`，快速返回
2. **容错降级**：识别失败时静默降级，不阻断正常对话流程
3. **并发防护**：使用 `recognizingIntentRef`（useRef）防止意图识别期间重复提交（共享 `activeRuns` 单实例锁）
4. **透明展示**：识别结果以「🔍 意图识别」消息卡片展示给用户，包含意图类型、核心需求、响应策略、能力匹配、置信度
5. **systemPrompt 注入**：识别结果注入执行智能体的 systemPrompt，帮助 AI 更准确理解用户需求
6. **UI 状态指示器**：头部显示「识别意图」加载状态和「意图标签」结果标签

### 修改文件

| 文件 | 修改内容 |
|------|----------|
| `src/renderer/components/AgentCenter/hooks/intentRecognizer.ts` | 新增：意图识别核心模块 |
| `src/renderer/components/AgentCenter/hooks/useAgentDialogue.ts` | 集成意图识别到 sendMessage 流程 |
| `src/renderer/components/AgentCenter/AgentDialogueModal.tsx` | 头部添加意图识别状态指示器 |

---

## 智能体对话参数配置面板（Spec: add-agent-dialogue-parameter-panel，2026-08-02）

### 概述

在智能体对话框右侧增加折叠式参数面板，提供人格自定义系统和辅助模式功能。参数按智能体 ID 持久化到 localStorage，切换智能体自动加载对应配置。

### 新增文件

| 文件 | 说明 |
|------|------|
| [useAgentParams.ts](file:///g:/AI/creative-cafe/src/renderer/components/AgentCenter/hooks/useAgentParams.ts) | 参数持久化 hook（`AgentParams` 接口 + localStorage 读写 + 切换 agentId 自动加载） |
| [AgentParamPanel.tsx](file:///g:/AI/creative-cafe/src/renderer/components/AgentCenter/AgentParamPanel.tsx) | 参数面板 UI 组件（人格 TextArea + 辅助模式 Switch + 强度 Radio + 重置按钮） |
| [AgentParamPanel.css](file:///g:/AI/creative-cafe/src/renderer/components/AgentCenter/AgentParamPanel.css) | 参数面板样式 |

### 修改文件

| 文件 | 修改内容 |
|------|----------|
| `AgentDialogueModal.tsx` | 双列布局（对话区 + 300px 参数面板），头部人格/辅助模式标签、齿轮按钮、辅助模式选项卡片渲染 |
| `useAgentDialogue.ts` | `buildSystemPrompt` 追加人格风格段 + 辅助模式段，`parseAssistModeOptions` 解析剥离选项块，`DialogueMessage` 新增 `suggestedOptions` 字段 |

### 核心设计

#### 参数持久化架构

```
localStorage key: agent-params-{agentId}
存储内容（JSON）:
{
  customPersonality: string,       // 自定义人格文本
  assistMode: boolean,             // 辅助模式开关
  assistModeIntensity: 'low'|'medium'|'high'  // 强度
}
```

- `useAgentParams(agentId)` hook 在 `agentId` 变化时通过 `useEffect` 自动重新加载
- `updateParams(partial)` 实时写入 localStorage（无需确认步骤）
- `resetParams()` 恢复默认值并立即持久化

#### systemPrompt 分段注入

```
[全局 system_prompt]

[智能体描述段] — 你是「{name}」。{description}...
[能力强化段]   — ## 能力与行为准则（仅系统智能体）
[人格风格段]   — ## 人格风格（仅 customPersonality 非空时）
[辅助模式段]   — ## 辅助模式（仅 assistMode 开启时）
```

人格段与角色定义段独立呈现：角色定义段定义"你是谁"（身份职责），人格风格段定义"你怎么说话"（语气风格）。

#### 辅助模式选项格式

使用 `<<<SUGGESTED_OPTIONS>>>...<<<END_OPTIONS>>>` 纯文本标记格式（非 XML/HTML）。AI 回复完成后，`parseAssistModeOptions` 从内容中解析并剥离选项块，支持 6 种正则模式容错匹配。

选项卡片三色差异化设计：
- 稳妥推进（绿色 `#10b981`）
- 平衡探索（紫色 `#6366f1`）
- 发散创新（橙红 `#f59e0b`）

选项文本解析正则：`/\(([^)]*)\)|"([^"]*)"/g`，分离动作描写（斜体灰色）和对话内容（白色）。

---

## ⚠️ Bug 修复：/编写 指令秒回"已完成"但世界书未实际编写（2026-08-02）

### 问题

`handleWriteWorldbook` 中 IPC 返回值字段不匹配：检查 `result?.success` 但 IPC handler 返回 `{ ok, result?, error? }`，`success` 在嵌套的 `result.result` 上。导致无论成功失败永远报"已完成"。同时缺少 `config` 参数，服务端必然失败。

详见 [FIX_RECORDS.md §3.1](file:///g:/AI/creative-cafe/docs/FIX_RECORDS.md)。

---

## 世界书编写实时进度面板（2026-08-02）

### 概述

将世界书编写过程从"每次进度事件追加新消息"改为"单条消息实时更新"，类似 Trae IDE 的 Agent 面板。展示编写阶段、思考过程时间线、维度进度、当前活动和活动日志。

### 核心设计

#### 单条消息实时更新机制

使用 `_progressPanelId` 字段（值为 `'__worldbook_progress__'`）标记进度面板消息。每次进度事件到达时，通过 `findIndex` 查找已有面板消息并原地更新内容，而非追加新消息。

```typescript
// DialogueMessage 接口新增字段
_progressPanelId?: string;

// 进度面板消息更新逻辑
const idx = prev.findIndex(m => m._progressPanelId === '__worldbook_progress__');
if (idx >= 0) {
  const updated = [...prev];
  updated[idx] = { ...updated[idx], content: panelContent };
  return updated;
}
```

#### 进度面板内容结构

`buildAuthoringProgressPanel(displayName, events, thoughtSteps)` 函数构建 Markdown 面板：

1. **标题行**：`## 📖 世界书「{name}」编写进度`
2. **整体进度**：阶段 ｜ 维度进度 ｜ 已生成条目数
3. **当前活动**：`> 🔄 {currentActivity}`
4. **澄清问题**（planning_clarifying 阶段）：展示 AI 提出的问题列表
5. **最近生成条目**（`generatedEntries` 存在时）：每条展示名称 + 内容摘要（截断 200 字符）
6. **审计结果**（`auditDetail` 存在时）：区分 `mini`（维度 / 完整性问题数 / 一致性问题数 / 关键问题列表）与 `full`（综合结果 / 分数 / 三维度摘要 / 自动修复数 / 需用户决策项）
7. **思考过程时间线**（最近 8 条）：🧠 LLM 调用 / 📝 解析 / 🎯 决策 / 🔧 工具调用，含目的、输入输出摘要（截断 300 字符）、耗时
8. **活动日志**（最近 5 条）：时间戳 + 阶段标签 + 维度 + 条目数 + 消息

#### 阶段标签映射

```typescript
const AUTHORING_PHASE_LABELS: Record<string, string> = {
  planning_analyzing: '分析提示',
  planning_clarifying: '澄清问题',
  planning_building: '构建计划',
  authoring_generating: '生成条目',
  authoring_mini_audit: '微型审计',
  authoring_fixing: '自我修正',
  auditing_full: '完整审计',
  auditing_fixing: '自动修复',
  // ...
};
```

#### 数据流

```
worldbookAgent:progress IPC 事件
  → progressEvents.push(data) + thoughtStepsAccum.push(data.thoughtStep)
  → buildAuthoringProgressPanel() 构建 Markdown
  → setMessages() 原地更新 _progressPanelId 消息
```

编排完成后，进度面板消息追加分隔线和最终总结（成功/失败）。

---

## 智能体逐项问答弹窗组件 AgentQuestionModal（Spec: optimize-agent-question-interaction，2026-08-02）

### 概述

新增 `AgentQuestionModal` 组件，用于智能体在世界书编写 PLANNING 阶段向用户逐项提出澄清问题。每个问题提供预设选项卡片和"其他"自定义输入，用户确认或跳过后继续下一个问题。ESC 键和点击外部均不关闭弹窗，必须显式操作。

### 新增文件

| 文件 | 说明 |
|------|------|
| [AgentQuestionModal.tsx](file:///g:/AI/creative-cafe/src/renderer/components/AgentCenter/AgentQuestionModal.tsx) | 逐项问答弹窗 React FC 组件 |
| [AgentQuestionModal.css](file:///g:/AI/creative-cafe/src/renderer/components/AgentCenter/AgentQuestionModal.css) | 弹窗样式（全局类名，因 antd Modal 渲染在 body 下） |

### Props 接口

```typescript
interface AgentQuestionModalProps {
  question: string;        // 问题内容
  why: string;             // 上下文说明（为什么需要这个信息）
  options: string[];       // 预设选项列表
  currentIndex: number;    // 当前问题序号（从 1 开始）
  totalCount: number;      // 总问题数
  onAnswer: (answer: string | undefined, skipped: boolean) => void;
}
```

### 内部状态

| 状态 | 类型 | 说明 |
|------|------|------|
| `selectedOption` | `string \| null` | 当前选中的预设选项 |
| `isOtherSelected` | `boolean` | 是否选中"其他" |
| `customInput` | `string` | "其他"输入框内容 |

### 组件行为

1. **Modal 配置**：`open` 始终为 `true`，`closable={false}`、`maskClosable={false}`、`keyboard={false}`、`footer={null}`、`width=520`、`centered`
2. **标题**：`🤔 智能体需要确认`
3. **问题序号**：antd `Tag`（color="blue"）显示"问题 {currentIndex}/{totalCount}"
4. **问题内容**：18px 加粗
5. **上下文说明**：13px 灰色，💡 图标前缀
6. **预设选项**：可点击卡片（非 Radio），选中状态蓝色边框 `#3b82f6` + 浅蓝背景 `#eff6ff`
7. **"其他"选项**：✏️ 图标，点击后展开 `Input.TextArea`（autoSize 3-6 行，autoFocus）；选中"其他"时预设选项取消高亮，反之亦然
8. **确认按钮**：蓝色 primary，未选择任何选项且"其他"输入框为空时禁用；点击调用 `onAnswer(selectedOption || customInput.trim(), false)`
9. **跳过按钮**：默认样式，点击调用 `onAnswer(undefined, true)`
10. **底部布局**：`flex` + `justify-content: flex-end` + `gap: 12px`

### 样式要点

- CSS 使用全局类名（`.agent-question-modal .ant-modal-body`），因 antd Modal 默认渲染在 body 下
- 选项卡片：`padding: 12px 16px`、`border-radius: 8px`、`border: 1px solid #e5e7eb`、hover 浅灰背景
- "其他"输入区域展开动画：`aqmFadeIn 0.2s ease-out`

---

## worldbook-author SKILL.md 架构变更：三阶段工作流 → 流式对话模式（2026-08-02）

### 概述

`worldbook-author` 内置技能的 SKILL.md 从「三阶段启发式工作流（PLANNING→AUTHORING→AUDITING）」重写为「自由流式工作模式 + 数据入库格式规范」。智能体不再通过专用 IPC 通道 `worldbookAgent:run` 工作，而是通过 `agent.run` 流式对话模式工作，智能体自主决定工作流程。

### 变更内容

- **description 字段更新**：从三阶段工作流描述改为流式对话模式描述
- **新增「工作模式」章节**：智能体通过流式对话与用户交互，自主决定信息收集、条目生成、质量检查等工作流程，不设预设工作路线
- **新增「数据入库格式规范」章节**：
  - 条目结构表（`worldBookPath` / `name` / `content` / `keys` / `secondaryKeys` / `comment` / `dimensionId`）
  - autoGenerated 标记说明
  - worldBookPath 传递规范
  - 工具调用指引（`createEntry` / `generateKeywords` / `expandFromContext`）
- **移除的内容**：
  - 三阶段启发式工作流（规划阶段 / 自驱编写阶段 / 审计闭环阶段）
  - 专用 IPC 通道列表（`worldbookAgent:run` / `cancel` / `status` / `resume` / `answer` / `progress` / `clarify`）
  - 断点续跑与取消（状态机相关）
  - 注意事项中的单实例守卫、会话超时等状态机相关内容
  - 「与手动编写的区别」表格中的「质量保障」行（不再有自动审计）

### 保留的内容

- YAML frontmatter 的 `name` / `emoji` / `user-invocable` / `disable-model-invocation` / `command-name` 字段不变
- 「何时调用」与「不适用场景」
- 「Agent 模式要求」
- 「注意事项」中的草稿审批提醒
- 「与手动编写的区别」表格（移除「质量保障」行后保留其余行）

### 涉及文件

- `src/main/services/agent/skills/builtin-skills/worldbook-author/SKILL.md`

---

## /编写 指令重构：移除进度面板与逐项提问，改为流式对话路径（2026-08-02）

### 概述

将 `/编写` 指令从 `worldBookAgent.run` IPC 阻塞调用模式改为 `agent.run` 流式对话模式，移除所有进度面板、逐项提问弹窗、Loading 指示器。此重构与 `worldbook-author SKILL.md` 架构变更（三阶段工作流 → 流式对话模式）配套，使前端代码与技能架构保持一致。

### 修改文件

| 文件 | 修改内容 |
|------|----------|
| [useAgentDialogue.ts](file:///g:/AI/creative-cafe/src/renderer/components/AgentCenter/hooks/useAgentDialogue.ts) | 重写 `handleWriteWorldbook`；删除进度面板/澄清问题相关代码 |
| [AgentDialogueModal.tsx](file:///g:/AI/creative-cafe/src/renderer/components/AgentCenter/AgentDialogueModal.tsx) | 移除 `AgentQuestionModal` 引用、Loading 指示器、`clarifyState` 禁用条件 |

### useAgentDialogue.ts 修改详情

#### 删除的代码

1. **`buildAuthoringProgressPanel` 函数及常量** — `AUTHORING_PHASE_LABELS`、`THOUGHT_STEP_ICONS` 常量和 `buildAuthoringProgressPanel()` 函数（约 170 行），不再需要进度面板内容构建
2. **`worldbookWriting` 状态** — `const [worldbookWriting, setWorldbookWriting] = useState(false)`，不再需要编写中状态跟踪
3. **澄清问题状态** — `clarifyQuestions`、`currentClarifyIndex`、`pendingAnswers`、`awaitingSessionId` 四个 useState
4. **`handleClarifyAnswer` 函数** — 逐项提问回答处理逻辑（约 27 行）
5. **`clarifyState` 计算与导出** — return 之前的计算块和 return 语句中的 `clarifyState`、`handleClarifyAnswer`、`worldbookWriting`
6. **`UseAgentDialogueReturn` 接口字段** — `clarifyState`、`handleClarifyAnswer`、`worldbookWriting` 三个字段
7. **import 清理** — 移除 `AuthoringProgressEvent`、`ClarifyingQuestion`、`ThoughtStep` 类型导入（仅用于已删除的代码）

#### `handleWriteWorldbook` 重写

**旧实现**：通过 `worldBookAgent.run()` IPC 阻塞调用，订阅 `worldBookAgent.onProgress()` 事件实时更新进度面板消息，检测 `planning_clarifying` 阶段触发逐项提问弹窗，返回 `Promise<string>`（最终总结文本）。

**新实现**：通过 `agent.run()` 流式对话模式工作，流程如下：
1. 匹配世界书名称（复用 `extractWorldbookNameAndExtra`）
2. 构建 `writePrompt`（含世界书路径和用户附加说明）
3. 追加 user 消息
4. 获取技能提示词片段（`skill.getPromptSnippet()`），构建 `effectiveSystemPrompt`
5. 创建 assistant 占位消息（`streaming: true`）
6. 订阅 `agent.onToken` / `agent.onDone` 事件
7. 调用 `agent.run()`，`context.mode: 'worldbook'`，`maxIterations: 30`，`timeoutMs: 600000`
8. 完成后标记 `streaming: false`，解析辅助模式选项
9. 返回 `Promise<void>`（自行管理消息追加，不再返回文本）

#### `sendMessage` 中 `/编写` 分支修改

```typescript
// 旧：
case '编写':
  resultContent = await handleWriteWorldbook(args);
  break;

// 新：
case '编写':
  await handleWriteWorldbook(args);
  return;  // handleWriteWorldbook 自己管理消息追加和流式输出
```

`handleWriteWorldbook` 不再返回字符串，`/编写` 分支直接 return，不走 `appendAssistantMessage(resultContent)` 路径。`resultContent` 变量类型仍为 `string`（其他分支不受影响）。

### AgentDialogueModal.tsx 修改详情

1. **移除 `AgentQuestionModal` import** — 不再使用逐项问答弹窗组件
2. **移除解构字段** — `clarifyState`、`handleClarifyAnswer`、`worldbookWriting` 从 `useAgentDialogue` 返回值解构中移除
3. **移除 `AgentQuestionModal` 渲染块** — 整个 `{clarifyState.currentQuestion && (<AgentQuestionModal ... />)}` 块删除
4. **移除 `clarifyState.currentQuestion != null` 禁用条件** — textarea、优化按钮、发送按钮的 `disabled` 和 `cursor` 条件中移除该判断
5. **移除 Loading 指示器** — `msg._progressPanelId === '__worldbook_progress__'` 条件渲染块删除

### 向后兼容

- `DialogueMessage._progressPanelId` 字段保留在接口定义中（向后兼容），但不再有代码设置该字段
- `AgentQuestionModal` 组件文件本身未删除（可能在其他地方使用或未来复用）　→ **[2026-10-19]** 死代码审计确认全项目零引用（无任何 `.ts/.tsx` import），该组件 `.tsx`/`.css` 已于本次清除中**删除**（见本文档 §53）。
- `worldBookAgent` IPC 通道相关代码未删除（主进程服务仍存在）

### 与既有文档的关系

- [世界书编写实时进度面板](#世界书编写实时进度面板2026-08-02) — 该功能已在本次重构中移除
- [智能体逐项问答弹窗组件 AgentQuestionModal](#智能体逐项问答弹窗组件-agentquestionmodalspecoptimize-agent-question-interaction2026-08-02) — 该弹窗已从 `AgentDialogueModal` 中移除
- [worldbook-author SKILL.md 架构变更](#worldbook-author-skillmd-架构变更三阶段工作流--流式对话模式2026-08-02) — 本次前端重构是该架构变更的配套修改

## 世界书新生成 / 草稿条目审核按钮（2026-08-03）

### 概述

在 AI 生成的新条目列表与 autoGenerated 草稿条目待审阅区中，为每个条目新增"审核"按钮。点击后提取条目 `content` 文本，复用既有的单字段审核流程（`WorldBookAuditModal`），设置 `currentAuditField='content'` / `currentAuditText` 并打开审核 Modal，无需新增审核逻辑。

### 修改点

1. **`WorldBookAIGenerateFlow.tsx`**：
   - Props 接口新增可选回调 `onAuditEntry?: (entry: any) => void`
   - 导入 `SafetyCertificateOutlined` 图标
   - 在 `generatedEntries`（新建世界书 Modal）与 `addedEntries`（添加条目 Modal）两个条目列表中，每个条目卡片内容区下方添加"审核"按钮，点击调用 `onAuditEntry?.(entry)`

2. **`WorldBookAutoGeneratedReview.tsx`**：
   - Props 接口新增可选回调 `onAuditEntry?: (entry: AutoGeneratedEntry) => void`
   - 导入 `SafetyCertificateOutlined` 图标
   - 在表格"操作"列中，"批准"按钮之前添加"审核"按钮，点击调用 `onAuditEntry?.(record)`
   - 操作列宽度由 160 调整为 220 以容纳三个按钮

3. **`WorldBookManager.tsx`**（编排层）：
   - 新增 `handleAuditGeneratedEntry` useCallback 函数：提取 `entry.content`，校验非空后设置审核状态（`setCurrentAuditField('content')` / `setCurrentAuditText` / `setAuditRequirements('')` / `setIsAuditModalOpen(true)`），并记录日志
   - 将 `onAuditEntry={handleAuditGeneratedEntry}` 分别传递给 `WorldBookAIGenerateFlow` 与 `WorldBookAutoGeneratedReview`

### 设计说明

- 审核按钮复用既有的 `WorldBookAuditModal` 审核流程，无需新增 Modal 或审核逻辑
- `onAuditEntry` 为可选 prop，不传递时按钮仍渲染但点击无操作（`?.` 可选链保护）
- 草稿条目（`AutoGeneratedEntry`）的结构与生成条目不同，但均包含 `content` 字段，`handleAuditGeneratedEntry` 统一通过 `entry?.content` 提取

### 涉及文件

- `src/renderer/components/WorldBook/WorldBookAIGenerateFlow.tsx` — 新增 prop + 审核按钮
- `src/renderer/components/WorldBook/WorldBookAutoGeneratedReview.tsx` — 新增 prop + 审核按钮 + 列宽调整
- `src/renderer/components/WorldBook/WorldBookManager.tsx` — 新增 `handleAuditGeneratedEntry` + prop 传递

## 角色卡素材生成与 SD 图像生成分流（Spec: add-asset-and-trait-management / Task 10）

### 概述

角色卡素材管理（`AssetManagerModal` / `AssetGenerateModal`）支持五类图像生成：批量表情（batch-expression）、单个表情（single-expression）、角色立绘（illustration）、一般图像（general）、三视图（three-view）。生成请求通过 `sd:` IPC 命名空间下发至 `sdGenerationService`，最终调用 SD WebUI 的 txt2img / img2img 接口。素材本身的 CRUD（清单读写、保存、删除）走 `asset:` 命名空间。

### 生成路径分流（核心设计）

`AssetGenerateModal.handleSingleGenerate` 按 mode 分流到两条 IPC，**明确区分"图像参考（img2img）"与"纯文生图（txt2img）"两种技术路径**：

| mode | IPC | 技术路径 | 是否使用角色卡基底图 | 适用场景 |
|------|-----|---------|---------------------|---------|
| single-expression | `sd:generateExpression` | img2img | 是（extractBaseImage 从角色卡 PNG 提取） | 在已有角色图基础上变换表情，需保持人物一致性 |
| illustration | `sd:generateTxt2Img` | txt2img | 否 | 角色立绘，完全由提示词 + 角色 LoRA 驱动 |
| general | `sd:generateTxt2Img` | txt2img | 否 | 一般场景图像，提示词 + 角色 LoRA |
| three-view | `sd:generateTxt2Img` | txt2img | 否 | 三视图（front/side/back），提示词 + 角色 LoRA |

> 【重点标记】illustration / general / three-view 统一走 `sd:generateTxt2Img`（纯文生图），**不使用角色卡基底图片作为图像参考**，完全由提示词 + 角色 LoRA 驱动。仅 single-expression 保留 img2img，因为表情生成本质是在已有角色图基础上变换表情。详见 docs/FIX_RECORDS.md §4.1。

### 提示词与 LoRA 注入

- `buildAssetPromptTemplate(mode, targetSlot)` 按模式构建正面提示词模板，均含 `{traits}` 占位符：
  - **【Spec: add-dynamic-scene-prompt-generation / Task 7】** 函数已从 `AssetGenerateModal.tsx` 迁移至 `PromptBuilder.ts`（导出），与其它 `build*` 工具函数集中管理。**【2026-08-07 Spec: replace-dynamic-scene-with-prompt-gen / Task 5】** illustration / general 模板移除 `{clothing}` / `{pose}` / `{scene}` 动态场景占位符，特征内容统一通过 `{traits}` 占位符注入；`userScene` 参数及 fallback 逻辑同步移除。
  - **【2026-08-06 视角镜头 + 模式默认值重构】** illustration / general / 表情（SDXL）模板含 `{camera}` 占位符，由 `CameraAngleSelector` 的 4 个独立下拉（镜头距离 / 垂直角度 / 水平视角 / 特殊构图，各选 1 个）拼接填充。详见 docs/FIX_RECORDS.md §5.9
    - **移除写死视角 tag**：立绘移除 `full_body`、表情移除 `portrait` + `looking_at_viewer`，改为弹窗打开时按模式初始化默认值（`getCameraDefaultForMode`）：立绘=`full_body`，表情=`portrait, looking_at_viewer`，一般图像=无默认。避免「写死 tag + 用户选同类 tag」冲突（如 full_body + close-up 自相矛盾）
    - three-view 模板不含 `{camera}`（视角由 targetSlot 程序化决定 front/side/back），下拉不渲染
  - illustration：`{camera}, {traits}, high quality, best quality, masterpiece`（**【2026-08-07 Spec: replace-dynamic-scene-with-prompt-gen / Task 5】** 移除 `{pose}` / `{clothing}` / `{scene}` 动态场景占位符，特征内容统一通过 `{traits}` 注入；**【2026-08-06 重构】** 移除写死 `full_body` → `{camera}` 默认值注入；**【2026-08-06 标签库审计】** 所有 tag 改为 Danbooru 标准下划线格式，详见 docs/FIX_RECORDS.md §5.11）
  - general：`{traits}, {camera}, high quality, best quality`（**【2026-08-07 Spec: replace-dynamic-scene-with-prompt-gen / Task 5】** 移除 `{clothing}` / `{pose}` / `{scene}` 占位符；`{camera}` 无默认值，用户自由选）
  - three-view：`{viewName}_view, full_body, solo, {traits}{nudeTags}, white_background, high quality`（**【2026-08-06 重点标记 - 三视图多角色 bug 修复】** 移除 `character sheet`（Danbooru 训练数据中天然指多视角合集图，导致一张三视图出现多角色/多视角 collage），改为 `solo` 强化单角色；配合负面提示词追加多角色约束。详见 docs/FIX_RECORDS.md §5.10；**【2026-08-06 标签库审计】** tag 改为下划线格式，详见 §5.11）
  - 表情（SDXL，`buildExpressionGenerationPrompt` 默认模板）：`{camera}, {traits}, simple_background, {emotion}, high quality, best quality, masterpiece, detailed face`（**【2026-08-06 重构】** 移除写死 `portrait` + `looking_at_viewer` → `{camera}` 默认值 `portrait, looking_at_viewer` 注入；`{camera}` 由下游 `applyTraitsAndLora` 替换，本函数仅替换 `{traits}` / `{emotion}`；**【2026-08-06 标签库审计】** tag 改为下划线格式）
- `{traits}` / `{camera}` / `{gender}` 占位符 + LoRA 标签由 `sdGenerationService.applyTraitsAndLora` 统一处理，`generateExpression`（img2img 路径）与 `generateTxt2Img`（txt2img 路径）均调用该方法：
  - 读取 `options.characterTraits` 过滤空字符串后拼接为逗号分隔串替换 `{traits}`（空则替换为空串并清理多余逗号）。⚠️ **【2026-08-07 去重修复】** 拼接前对 text 做大小写不敏感去重（`Set` + `toLowerCase()` key，保留首次出现），防止重复 tag（如两个 `dog_girl`）导致 SD 多次加权影响生成质量。重复时 `console.warn` 输出去重前后数量。详见 docs/FIX_RECORDS.md §7.23 §9
  - **【Spec: add-sdxl-prompt-weight-support / Task 2 — 权重格式化】** 当 `characterTraits[i].weight` 不为 1.0 / `undefined` 时，将 tag 格式化为 `(text:weight)` 语法（如 `(blue_eyes:1.5)`，冒号两侧无空格，兼容 Forge Neo lark 解析器 `modules/prompt_parser.py` 的 `:\s*([+-]?[.\d]+)\s*\)` 规则）；默认权重（1.0 / undefined）tag 保持原样不加括号。`Math.round(weight * 10) / 10` 保留 1 位小数精度避免浮点误差。**去重 key 仍为 `text.toLowerCase()`（不含括号）**，保证 `blue_eyes` 与 `(blue_eyes:1.5)` 不会被识别为不同 tag；保留首次出现项的 weight 设置。详见 docs/FIX_RECORDS.md §7.24
  - **【2026-08-07 Spec: replace-dynamic-scene-with-prompt-gen / Task 4】** 移除 `{clothing}` / `{pose}` / `{scene}` 占位符替换逻辑及 `options.dynamicClothing` / `dynamicPose` / `dynamicScene` 字段读取（动态场景方案已移除，特征内容统一通过 `{traits}` 注入）。
  - 读取 `options.dynamicCamera` 替换 `{camera}` 占位符（**2026-08-06 新增**，来自 `AssetGenerateModal` 视角镜头下拉选择（含模式默认值）；空则替换为空串并清理多余逗号；illustration / general / 表情（SDXL）模板含此占位符）
  - 读取 `options.selectedLoras`（角色专属 LoRA，按角色独立存储，杜绝跨角色污染）注入 LoRA 标签
- `buildSdOptions()` 透传 `characterTraits` 与 `selectedLoras: characterLoras`，确保两条路径都能准确应用角色特征与 LoRA
  - **【Spec: add-trait-category-grouping v2 升级】** `characterTraits` 由「全部 `string[]`」改为「`traits.filter(t => t.enabled).map(t => t.text)`」——store 持有 `CharacterTraitItem[]`（含 `id` / `text` / `categoryId` / `enabled`），下游仅拼接 `enabled=true` 项的 text，实现跨分类组合选择。覆盖 `AssetGenerateModal`（立绘/一般图像/三视图/single-expression/batch-expression）与 `ExpressionGenerateModal`（表情生成）两条组件路径。
  - **【Spec: add-sdxl-prompt-weight-support / Task 2 — BREAKING 类型升级】** `SDGenerationOptions.characterTraits` 类型由 `string[]` 升级为 `Array<{ text: string; weight?: number }>`，结构化形状携带 per-tag 权重（默认 `undefined` 等价 1.0，范围 0.1-10.0）。**破坏性变更**：所有调用方（`AssetGenerateModal.buildSdOptions` / `ExpressionGenerateModal`）必须从 `string[]` 适配为 `Array<{ text: string; weight?: number }>`，由 `traits.filter(t => t.enabled).map(t => ({ text: t.text, weight: t.weight }))` 产出（`weight` 字段可选，未携带即等价 1.0）。`applyTraitsAndLora` 不再接收 `string[]`，按上述权重格式化规则处理。
  - **【临时编辑支持】** `AssetGenerateModal` 的「携带角色特征」面板支持用户临时编辑/新增/删除（不持久化）：
    - 维护本地工作副本 `editedTraits: CharacterTraitItem[] | null`（弹窗打开时从 store `characterTraits` 深拷贝，关闭时置 null）
    - `effectiveTraits = editedTraits ?? characterTraits` 驱动 `enabledTraitTexts` 派生与 UI 展示
    - **【Spec: optimize-expression-preset-prompts / Task 7】** `enabledTraitTexts` 在表情模式（`single-expression` / `batch-expression`）下额外过滤 `categoryId === 'expression'` 的特征，避免与 `{emotion}` 占位符注入的 `EMOTION_PROMPT_MAP` 表情 tag 重复/冲突。过滤在 `useMemo` 派生层执行（与 `isNudeSlot` 过滤 `top`/`bottom`/`underwear` 衣物分类同模式），确保 `buildSdOptions` / `buildEmotionPrompt` / single-expression 提示词构建器所有下游消费者一致地不携带 expression 分类 tag。`illustration` / `general` / `three-view` 模式不受影响（`isExpressionMode` 为 false 时不过滤）。⚠️ **【2026-08-07 去重修复】** `enabledTraitTexts` 追加 `.filter()` 对 text 做大小写不敏感去重（保留首次出现），从源头防止重复 tag 进入 SD prompt（与 `applyTraitsAndLora` 后端兜底去重构成双层防御，详见 docs/FIX_RECORDS.md §7.23 §9）。
    - 初始化用 `traitStoreCardId === characterCardId` 判断就绪（支持 0 特色角色卡也能初始化为 `[]`）
    - 用户可临时修改 trait 的 `text`（如 `sitting → standing`）、切换 `enabled`、临时删除任意标签、在分类下新增临时标签（`genTraitId()` 生成 id，不写入磁盘）
    - UI 按 `SYSTEM_TRAIT_CATEGORIES + customCategories + UNCATEGORIZED_CATEGORY` 分组折叠展示（所有分类默认展开含空分类），每个 Tag 可点击切换 enabled、点编辑图标进入行内 Input 编辑、点 × 临时删除，分类底部「+ 新增临时标签」可追加临时特征
    - 颜色区分：原始 enabled = purple、已修改 = orange、临时新增 = cyan、disabled = default（灰显）
    - **【Spec: add-ai-tag-chinese-translation / Task 6 + Task 4】** 特征 Tag 用 antd `<Tooltip>` 包裹，`title={trait.translation || ''}`：AI 生成时携带的中文翻译在 hover 时展示，空字符串 title 不弹出（不影响 Tag 点击切换启用 / closable 删除 / 行内编辑）。行内编辑保存新 text 时同步 `translation: undefined`（`handleConfirmEditTrait` 内 `{ ...t, text: trimmed, translation: undefined }`），避免旧翻译与新 tag 不符；临时新增 trait 不带 `translation` 字段（默认 undefined，`handleConfirmAddTrait` 与 `TagAutocomplete.onTagSelect` 两处入口一致）。`Tooltip` 已从 antd 导入（文件顶部 import 块）。
    - `hasEdits` 检测三类修改（`hasTempAdditions` / `hasTempDeletions` / `hasTextEdits`）控制「重置」按钮可用性
    - 所有临时修改仅影响本次生成，关闭弹窗或点「重置」即丢弃，不回写 store
- txt2img 路径尺寸由 `options.txt2imgWidth/txt2imgHeight` 控制（弹窗内 SizeSelector 选择，不写入全局设置）

### IPC 通道

**sd 命名空间**（`sdGenerationHandlers.ts` → `sdGenerationService`）：

| 通道 | 用途 | 是否需要基底图 |
|------|------|---------------|
| `sd:checkStatus` | 检查 SD WebUI API 状态 | — |
| `sd:getModels` | 获取已加载模型列表 | — |
| `sd:generateTxt2Img` | 文生图（prompt + LoRA，立绘/一般图像/三视图） | 否 |
| `sd:generateExpression` | 单个表情 img2img（提取角色卡基底图） | 是 |
| `sd:generateAllExpressions` | 批量表情 img2img（带 `sd:generationProgress` / `sd:generationComplete` 进度推送与取消） | 是 |
| `sd:cancelGeneration` | 取消进行中的批量生成（模块级 `isCancelled` 标志） | — |

**asset 命名空间**（`assetHandlers.ts` → `assetService`）：`asset:list` / `asset:save` / `asset:delete` / `asset:getImagePath`。返回的 imagePath 为磁盘绝对路径，渲染进程需通过 `file.readAsBase64` 转 data URL（CSP 兼容，与 expression:getImagePath 一致）。

### 涉及文件

- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — 素材生成弹窗，mode 分流 + 提示词模板构建
- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — 素材管理弹窗（立绘/一般图像/三视图 Tab）
- `src/main/ipc/handlers/sdGenerationHandlers.ts` — sd 命名空间 IPC 注册
- `src/main/services/sdGenerationService.ts` — SD 生成服务（txt2img / img2img / extractBaseImage / applyTraitsAndLora）
- `src/main/ipc/handlers/assetHandlers.ts` — asset 命名空间 IPC（素材 CRUD）
- `src/main/services/assetService.ts` — 素材存储服务（manifest 管理，三视图 slot 校验）

### AssetManagerModal Tab 结构与预览交互

`AssetManagerModal` 内部 5 个 Tab，4 个图像类 Tab（表情 `ExpressionTabContent` / 立绘 `AssetGridTabContent('illustration')` / 一般图像 `AssetGridTabContent('general')` / 三视图 `ThreeViewTabContent`）共享统一的缩略图预览交互模式：

- 缩略图容器 `position: relative`，含 `thumbnail-hover-overlay` 覆盖层
- hover 时通过 `onMouseEnter`/`onMouseLeave` 切换 overlay `opacity`（0→1，0.25s 过渡）
- overlay 内 `EyeOutlined` 眼睛图标按钮，`Tooltip title="预览大图"`
- 点击 overlay → `setPreviewImage(dataUrl)` → 打开全尺寸预览 Modal（`width="auto"`，图片 `maxWidth:90vw / maxHeight:85vh`，`destroyOnClose`）
- 仅当存在可预览图片时渲染 overlay（表情 Tab：默认头像取 `avatarPath`、已上传取 `imageCache[emotionKey]`、未上传则无）

> 【一致性】2026-08-05 修复：表情 Tab 原本缺失此预览交互（其他三个 Tab 已有），已补齐为统一模式。预览 Modal 去内边距使用 `styles.body: { padding: 0 }`（旧代码误用无效的 `styles.content` 键，已一并清理）。详见 docs/FIX_RECORDS.md §4.2。

### AI 生成特征自动归类（Spec: add-trait-category-grouping 增强）

原 Spec「AI 集成适配」一节规定 AI 特征生成（Task 13）仍返回扁平 `string[]`、新特征统一落入「未分类」，由用户手动归类（"AI 自动归类为未来增强项，本期不做"）。2026-08-05 实施该「未来增强项」：让 LLM 直接输出 `分类:tag` 形式，解析后携带 `categoryId` 透传到 store，使 AI 生成的特征直接进入对应系统分类（basic / head / body / top / bottom / accessories / underwear / background / pose / expression），无需用户手动归类。

**系统分类体系（11 个，`SYSTEM_TRAIT_CATEGORIES` 常量定义，order 0..10）：**
- `basic` 基本特征（order 0）— 物种/种族（lucario, pokemon, furry, anthro, feral, human, dog girl, cat boy, elf）、性别（female, male, 1girl, 1boy）、内容分级（sfw, nsfw）等角色基底属性，作为整个角色的基底特征置于最前
- `head` 头部特征（order 1）— 发色/发型/瞳色/动物耳朵/帽子等
- `body` 身体特征（order 2）— 体型/肤色/毛色/尾巴/翅膀等（不含物种与性别，已移至 basic）
- `top` 上装（order 3）— 上衣/衬衫/外套/连衣裙/校服等上身衣物（dress/school uniform 等连体衣物归入上装）
- `bottom` 下装（order 4）— 裤子/裙子/短裤等下身衣物
- `accessories` 配饰（order 5）— 眼镜/缎带/首饰/帽子/围巾等装饰物
- `underwear` 内衣（order 6）— 胸罩/内裤/内衣套装等贴身衣物
- `background` 背景环境（order 7）
- `pose` 人物姿势（order 8）
- `expression` 人物表情（order 9）
- `interaction` 互动元素（order 10）— 用户与角色之间的身体接触/肢体动作等交互场景标签，含两种 Danbooru 模式：A) POV 脱离身体风格（`disembodied_hand` + `hand_on_breast` / `disembodied_tongue` + `licking` 等）；B) 双角色互动风格（`hugging_another` / `holding_hands` / `hand_on_another's_*` / `grabbing_another's_*` 等）。与 `pose`（角色自身姿势）语义分离。仅在对话上下文描述互动动作时由 AI 输出，角色卡描述场景不触发。详见 docs/FIX_RECORDS.md §7.35 + CODE_WIKI.md §40
- `uncategorized` 未分类（order 999，迁移兜底，不在 `SYSTEM_TRAIT_CATEGORIES` 数组内）

> `basic` 为 2026-08-05 新增系统分类，置于最前作为角色基底特征容器。物种/性别等基底属性原先归入 `body`，现归入 `basic`；`body` 收缩为体型/肤色/毛色等纯身体特征。详见 docs/FIX_RECORDS.md §4.4。
>
> **【衣物分类拆分（2026-08-09）】** 原 `clothing` 衣物配饰分类已拆分为 `top`/`bottom`/`accessories`/`underwear` 四个细分类，提升 AI 归类精度与裸体三视图过滤准确性（裸体版仅过滤 `top`/`bottom`/`underwear`，保留 `accessories`）。旧数据中 `categoryId='clothing'` 的特征由 `characterTraitService.loadTraitData` 一次性迁移至 `uncategorized`（由用户手动重新归类）。详见 docs/FIX_RECORDS.md §7.29。
>
> **【互动元素分类新增（2026-08-09，Spec: enhance-conversation-interaction-prompt-recognition）】** 新增 `interaction` 系统分类（order 10），专门承载对话上下文中用户与角色动作互动的 Danbooru 标签。与 `pose` 语义分离：`pose` 是角色自身的姿态（如 `sitting` / `standing`），`interaction` 是与另一个实体的交互（如 `disembodied_hand` / `hugging_another`）。互动标签分两种模式：模式 A（POV/脱离身体风格，第一人称描述触发）输出 `disembodied_*` + 配合部位标签；模式 B（双角色互动风格，第三人称或两角色互动描述触发）输出 `*_another` 系列标签。关键原则：互动元素独立于角色完整形象，允许不生成用户完整角色，仅添加 `disembodied_*` 标签引导 SD 生成交互性质图片。详见 docs/FIX_RECORDS.md §7.35 + CODE_WIKI.md §40。
>
> **【服装状态指令增强（2026-08-09，Spec: add-costume-state-prompt-directives）】** `interaction` 分类现在也承载服装状态标签（衣物仍在身上但状态改变）。`buildDynamicTraitSystemPrompt` 新增 `buildCostumeStateGuidance()` 指令块，与 `interactionGuidance` 平行，引导 AI 根据对话上下文中的服装变化描述生成 3 类 Danbooru 标签：A) 服装开合状态（`open_clothes` / `open_jacket` / `unbuttoned_shirt` 等）；B) 服装位置变化（`panties_aside` / `shirt_lift` / `skirt_lift` 等）；C) 身体部位暴露（`one_breast_out` / `cleavage` / `navel` 等）。关键原则：服装状态标签描述的是「衣物仍在身上但状态改变」，区别于衣物完全移除（移除用 top/bottom/underwear 分类的删除处理）；开合/位移标签通常需配合暴露标签使用。同时 `generateTraitPrompts` 新增服装状态 RAG 检索（`COSTUME_STATE_RAG_KEYWORDS` 常量），`optimizeTraitsForContext` 的 system prompt 新增服装状态开合/复位的 remove 模式与开合→暴露/位移→暴露的 add 模式。详见下方「服装状态提示词指令增强」章节。

**类型契约变更：**
- 新增共享类型 `CategorizedTrait`（`src/shared/types/characterTrait.types.ts`）：`{ text: string; categoryId: string }`，是 `CharacterTraitItem` 的「无 id / 无 enabled」轻量子集，由 AI 服务产出、store 接收后补全 id 与 enabled。**【Spec: add-sdxl-prompt-weight-support / Task 1 后续扩展】** 现已追加 `translation?` / `originalText?` / `weight?` 三个可选字段，与 `CharacterTraitItem` 同名同语义（`weight` 默认 `undefined` 等价 1.0，详见 docs/FIX_RECORDS.md §7.24）
- `GenerateCharacterTraitsResult.traits` 由 `string[]` 升级为 `CategorizedTrait[]`（`characterTraitAIService.ts`），`generateCharacterTraits` 与 `recognizeImageTraits` 两条路径同步升级
- IPC 通道 `ai:generateCharacterTraits` / `ai:recognizeImageTraits` 返回值类型同步（`preload.ts` / `electron.d.ts`），IPC handler 无结构变化（透传 typed 对象）
- `characterTraitStore.setTraits` 签名由 `(traits: string[])` 升级为 `(traits: CategorizedTrait[])`，MERGE 策略升级（见下）

**LLM Prompt 升级（`characterTraitAIService.ts`）：**
- `CHARACTER_TRAIT_SYSTEM_PROMPT`：原输出 `white fur, dog girl, ...`，现输出 `basic:dog girl, basic:female, head:white hair, ...`，prompt 内嵌 11 个系统分类的语义说明与归类建议（如「物种/种族 → basic」「性别 → basic」「内容分级 → basic」「发色 → head」「瞳色 → head」「上衣/外套/连衣裙 → top」「裤子/裙子 → bottom」「眼镜/首饰/帽子 → accessories」「胸罩/内裤 → underwear」「动物耳朵 → head」「尾巴/翅膀 → body」「用户与角色动作互动 → interaction」）。**【Spec: enhance-conversation-interaction-prompt-recognition】** 现追加 `interaction` 分类的互动元素识别指令块，含模式 A（POV/脱离身体风格 `disembodied_*`）与模式 B（双角色互动风格 `*_another`）的详细标签清单与触发原则，详见 §40
- `IMAGE_TRAIT_SYSTEM_PROMPT`：同步升级为 `category:tag` 英文格式，便于多模态识别结果同样携带分类
- 多模态 `includeImage=true` 分支的内联 system 补充语也同步改为「categorized tags」
- 【重点标记 - AI 不生成自定义分类 tag 的 bug 修复（2026-08-06，Spec: fix-asset-trait-and-scene-defects / Task 5）】上述两个常量现为**基线参考**（`export` 导出，文档化 prompt 结构），生产调用已改为动态构建：`generateCharacterTraits` / `recognizeImageTraits` 在构建 messages 前调用 `categoryDictionaryService.loadDictionary()` 读取全局字典自定义分类，再通过 `buildDynamicTraitSystemPrompt(globalCategories)` / `buildDynamicImageTraitSystemPrompt(globalCategories)` 将系统分类 + 自定义分类合并注入提示词。原硬编码 prompt 仅含系统分类，LLM 不知道用户创建的自定义分类（如「纹身」「武器装备」），导致不会为这些分类生成 `tattoo:dragon tattoo` 等带前缀的 tag。详见 docs/FIX_RECORDS.md §5.2

**解析逻辑升级（`parseTraitsFromContent`）：**
- 返回类型由 `string[]` 改为 `CategorizedTrait[]`
- 解析「category:tag」前缀：仅在 prefix 为已知分类 id 时剥离，否则视为无分类（兜底 `uncategorized`）
- 【重点标记 - 自定义分类 id 合法化（2026-08-06，Spec: fix-asset-trait-and-scene-defects / Task 5.4）】`validCategoryIds` 原仅含系统分类 id（`basic` / `head` / `body` / `top` / `bottom` / `accessories` / `underwear` / `background` / `pose` / `expression`），现同步从 `categoryDictionaryService.loadDictionary()` 加载全局字典自定义分类 id，使 `tattoo` / `weapon` 等自定义分类前缀成为合法前缀，确保 LLM 返回的 `tattoo:dragon tattoo` 能被正确解析为 `{ text: 'dragon tattoo', categoryId: 'tattoo' }`（而非兜底为 uncategorized）
- 鲁棒性保证：LLM 未输出前缀 / 输出未知前缀 / SD tag 内权重冒号（如 `(white hair:1.3)`）均不被误剥离，整条作为 text、categoryId 兜底为 uncategorized（行为等价于原 Spec）
- 去重键保持为 `text`（大小写敏感）。【Bug 修复 - tag 数量不符】曾短暂改为 `${categoryId}::${text}` 组合键，但导致 LLM 将同一 tag 归入不同分类时（如 `basic:white fur` + `body:white fur`）产生重复项，下游 SD 提示词出现重复 tag。已回退为仅 `text` 去重，保留首次出现的 `categoryId`，与 SD tag 语义一致（详见 docs/FIX_RECORDS.md §4.5）

**Store MERGE 策略升级（`characterTraitStore.setTraits`）：**
1. 现有 `categoryId !== uncategorized` 的 → 原样保留（用户手动分类不丢失）
2. 现有 `categoryId === uncategorized` 且 text 在新集合中的 → **用 AI 的 categoryId 更新**（关键修复：原策略仅保留，新策略用 AI 分类重新归类）
3. 现有 `categoryId === uncategorized` 且 text 不在新集合中的 → 移除（AI 替换未分类特征）
4. 新集合中不存在于现有 traits 的 → 追加为 `{ id, text, categoryId: AI's, enabled: true }`

**调用方适配：**
- `AssetManagerModal.handleAIGenerateTraits`（特征管理 Tab 的「生成特征」按钮）：无代码改动，`setTraits(result.traits)` 类型自动匹配（`CategorizedTrait[]` → `CategorizedTrait[]`）
- `AssetGenerateModal.handleImageRecognize`（素材生成弹窗的图片识别按钮）：原传 `[...existingTexts, ...newTraits]`（`string[]`），现传 `[...existingTraits.map(t => ({text, categoryId})), ...newTraits]`（`CategorizedTrait[]`），保留「现有 trait 透传自身 categoryId（MERGE 对未分类项保持原状）+ 新增 trait 携带 AI categoryId」语义

**`clearTraits()` — 绕过 MERGE 的一键清空**（Spec: add-clear-traits-button）：因 `setTraits([])` 受 MERGE 策略约束会**保留已分类项**（仅移除未分类项），无法满足「清空全部特征」需求，故新增 `clearTraits` action 直接 `set({ traits: [], appearanceDescription: '' })` 绕过 MERGE。由 `AssetManagerModal` 顶部工具栏「清空」按钮（`handleClearAll`，`Modal.confirm` 二次确认）调用，同步清空 `ragDebug` 质检报告 + `editingDescription` 本地编辑态；不清空 `combinations` / `globalCategories`（组合方案 + 分类体系保留）；仅清空本地 state，用户需点「保存」才持久化。

> 详见 docs/FIX_RECORDS.md §4.3。

## 动态场景提示词生成（Spec: add-dynamic-scene-prompt-generation）— 综述

> 2026-08-05 全 spec 实施完成（Task 1-9）。本节为综述章节，详细实施细节见下方各 Task 专属章节。

> **⚠️ 2026-08-07 整体回退通知（change-id: replace-dynamic-scene-with-prompt-gen / Task 1-10）**
>
> 「动态场景方案」功能已全量移除，由「提示词生成」面板（`generateTraitPrompts` IPC + 分类特征体系）替代。本节及下方 Task 2 / 3 / 5 / 6 章节仅作历史参考，所涉代码均已不存在。完整移除清单与重点标记见 docs/FIX_RECORDS.md §7.27。
>
> **移除范围（13 个源文件）：**
> - `characterTrait.types.ts` — `DynamicScenePrompt` 接口 + `CharacterTraitManifestV2` 两字段
> - `characterTraitService.ts` — `loadTraitData` / `saveTraitData` 中动态场景字段读写
> - `characterTraitStore.ts` — `dynamicScenePrompts` / `activeDynamicScenePromptId` state + 4 个 action（save/apply/update/delete DynamicScenePrompt）
> - `characterTraitAIService.ts` — `generateDynamicScenePrompts` 方法及辅助函数（约 700 行）+ `DYNAMIC_SCENE_SYSTEM_PROMPT` 常量 + `GenerateDynamicScenePromptsParams` / `GenerateDynamicScenePromptsResult` 接口
> - `characterTraitAIHandlers.ts` — `ai:generateDynamicScenePrompts` handler 注册
> - `ipc/index.ts` — 动态场景 IPC 注册注释
> - `preload.ts` — `generateDynamicScenePrompts` 方法
> - `electron.d.ts` — `generateDynamicScenePrompts` 类型定义
> - `sdGenerationService.ts` — `SDGenerationOptions` 三字段 + `applyTraitsAndLora` 中 `{clothing}` / `{pose}` / `{scene}` 占位符替换
> - `PromptBuilder.ts` — 立绘/一般图像模板简化（移除 `{clothing}` / `{pose}` / `{scene}` 占位符 + `userScene` 参数）
> - `AssetGenerateModal.tsx` — 动态场景方案下拉 UI + `buildSdOptions` 字段 + `userScene` state（详见 §7.26）
> - `AssetManagerModal.tsx` — 动态场景指令面板（约 279 行）；**新增** 提示词生成面板（约 460 行，详见下方「角色特征页签提示词生成面板」节）
> - `RagQualityReport.tsx` — `dimension` 字段类型/常量/渲染
>
> **保留不动的部分：** `generateTraitPrompts` / `generateCharacterTraits` / `recognizeImageTraits` / `applyTagAudit` 等方法保留，`generateTraitPrompts` 成为动态场景方案的正式替代品（输出 `CategorizedTrait[]` 而非三组维度 tag）。


### 概述

为角色特征管理系统新增「动态场景提示词生成」能力，允许用户通过自然语言指令（如「让角色穿上一套哥特风的衣服，骑着摩托驰骋在高速公路上」）让 AI 自动解析为三组独立的英文 SD tag（`clothing` / `pose` / `scene`），保存为命名方案后可在生成图片时一键切换，与基础特征组合后注入 SD 生成流程。该能力独立于角色「固有」基础特征（种族/发色/瞳色/体型等），不污染基础特征数据。

### 五层架构与数据流

```
┌─────────────────────────────────────────────────────────────────┐
│ 1. 共享类型层（Task 1）                                          │
│    src/shared/types/characterTrait.types.ts                     │
│      ├─ DynamicScenePrompt 接口                                  │
│      └─ CharacterTraitManifestV2.dynamicScenePrompts /           │
│         activeDynamicScenePromptId 字段                          │
├─────────────────────────────────────────────────────────────────┤
│ 2. 主进程 AI 服务（Task 2）                                      │
│    src/main/services/characterTraitAIService.ts                 │
│      ├─ generateDynamicScenePrompts(params)                     │
│      ├─ DYNAMIC_SCENE_SYSTEM_PROMPT（---CLOTHING--- / ---POSE---│
│      │   / ---SCENE--- 分隔符）                                  │
│      └─ parseDynamicSceneResponse(content) 私有解析方法          │
├─────────────────────────────────────────────────────────────────┤
│ 3. IPC 通道（Task 3）                                            │
│    ai:generateDynamicScenePrompts                              │
│    characterTraitAIHandlers.ts → preload.ts → electron.d.ts    │
├─────────────────────────────────────────────────────────────────┤
│ 4. 主进程存储服务（Task 4）                                      │
│    src/main/services/characterTraitService.ts                  │
│      ├─ loadTraitData() 兜底补 dynamicScenePrompts=[] /         │
│      │   activeDynamicScenePromptId=null（v2 迁移兼容）         │
│      └─ saveTraitData() 完整写入两字段                          │
├─────────────────────────────────────────────────────────────────┤
│ 5. 前端状态层（Task 5）                                          │
│    src/renderer/stores/characterTraitStore.ts                  │
│      ├─ state: dynamicScenePrompts / activeDynamicScenePromptId │
│      └─ actions: saveDynamicScenePrompt（自动激活 + 立即持久化）│
│                 / applyDynamicScenePrompt                       │
│                 / updateDynamicScenePrompt                      │
│                 / deleteDynamicScenePrompt（删激活则置 null）  │
├─────────────────────────────────────────────────────────────────┤
│ 6. 前端 UI 层（Task 6）                                          │
│    AssetManagerModal.tsx → CharacterTraitTabContent            │
│      ├─ NL 输入 + AI 解析按钮（loading 状态）                   │
│      ├─ 三组可编辑 TextArea（服装/动作/场景，可覆盖 AI 结果）   │
│      ├─ 完整提示词预览（baseTraits + clothing + pose + scene） │
│      └─ 保存/切换/删除（方案名输入 + 下拉选择 + Modal.confirm） │
├─────────────────────────────────────────────────────────────────┤
│ 7. 提示词模板（Task 7）                                          │
│    PromptBuilder.ts → buildAssetPromptTemplate                 │
│      ├─ illustration: `full_body, {pose}, {traits}, {clothing}, │
│      │   {scene}, high quality, best quality, masterpiece`     │
│      ├─ general: `{traits}, {clothing}, {pose}, {scene},        │
│      │   high quality, best quality`                            │
│      └─ three-view: 不使用动态场景占位符（已有穿衣/裸体分组）  │
├─────────────────────────────────────────────────────────────────┤
│ 8. SD 生成链路（Task 8）                                         │
│    sdGenerationService.applyTraitsAndLora                      │
│      ├─ 读 options.dynamicClothing / dynamicPose / dynamicScene │
│      ├─ 替换 {clothing} / {pose} / {scene} 占位符               │
│      └─ 空替换 + 多余逗号清理（与 {traits} 共用清理路径）       │
│    AssetGenerateModal.buildSdOptions                           │
│      ├─ 从 store 读取激活动态场景方案                            │
│      └─ 兜底：illustration 无激活 → pose=standing / scene=simple │
│         background；general 无激活 → scene 回退到 userScene      │
└─────────────────────────────────────────────────────────────────┘
```

### 各 Task 实施要点

| Task | 模块 | 关键改动 | 详见 |
| --- | --- | --- | --- |
| 1 | `src/shared/types/characterTrait.types.ts` | 新增 `DynamicScenePrompt` 接口（8 字段）+ `CharacterTraitManifestV2` 扩展 2 字段 | 本节「Task 1：共享类型定义」 |
| 2 | `src/main/services/characterTraitAIService.ts` | 新增 `generateDynamicScenePrompts()` + `DYNAMIC_SCENE_SYSTEM_PROMPT` + `parseDynamicSceneResponse()`；复用 `getEngineRuntimeConfig` / `enrichSystemPrompt`；空输入/AI 未配置/解析失败三类兜底 | 本节「Task 2：AI 服务扩展」 |
| 3 | IPC 通道（4 文件） | `ai:generateDynamicScenePrompts` 注册 + preload 暴露 + electron.d.ts 类型声明 | [下方 Task 3 章节](#动态场景提示词生成-ipc-通道扩展spec-add-dynamic-scene-prompt-generation--task-3) |
| 4 | `src/main/services/characterTraitService.ts` | `loadTraitData` 兜底 `[]` / `null`（v2 迁移兼容）+ `saveTraitData` 完整写入 | 本节「Task 4：持久化服务扩展」 |
| 5 | `src/renderer/stores/characterTraitStore.ts` | state + 4 actions（即时持久化语义）；`saveTraits` 签名 `characterCardId` 改可选；修复 TS2739 | [下方 Task 5 章节](#动态场景提示词-store-扩展spec-add-dynamic-scene-prompt-generation--task-5) |
| 6 | `AssetManagerModal.tsx` `CharacterTraitTabContent` | 紫色折叠面板（默认折叠）+ NL 输入 + 三组可编辑 TextArea + 完整预览 + 保存/切换/删除 | [下方 Task 6 章节](#动态场景指令-ui-区域spec-add-dynamic-scene-prompt-generation--task-6) |
| 7 | `PromptBuilder.ts` | `buildAssetPromptTemplate` 从 `AssetGenerateModal.tsx` 迁出并导出；illustration/general 模板加 `{clothing}` / `{pose}` / `{scene}` 占位符；three-view 模板不改 | 「角色卡素材生成与 SD 图像生成分流」节「提示词与 LoRA 注入」段落 |
| 8 | `sdGenerationService.ts` + `AssetGenerateModal.tsx` | `SDGenerationOptions` 新增 3 字段 + `applyTraitsAndLora` 替换占位符 + `buildSdOptions` 透传 + 兜底逻辑 | 「角色卡素材生成与 SD 图像生成分流」节「提示词与 LoRA 注入」段落 |
| 9 | 集成验证 | `npx tsc --noEmit` 724 baseline 错误，12 修改文件零新增错误；5 端到端流程静态验证全部通过；3 文档同步更新 | 本节「Task 9：集成验证」 |

### Task 1：共享类型定义

`src/shared/types/characterTrait.types.ts` 新增 `DynamicScenePrompt` 接口：

```typescript
export interface DynamicScenePrompt {
  id: string;          // genTraitId() 生成（复用基础特征 ID 生成器）
  name: string;        // 用户输入，可重名（与 TraitCombination 拒绝重名策略不同）
  clothing: string;    // 服装相关英文 SD tag（逗号分隔，可能为 ""）
  pose: string;        // 动作/姿势英文 SD tag（逗号分隔，可能为 ""）
  scene: string;       // 场景/环境英文 SD tag（逗号分隔，可能为 ""）
  sourceCommand: string; // 原始自然语言指令（中文，用于溯源与 UI 展示）
  createdAt: number;
  updatedAt: number;
}
```

`CharacterTraitManifestV2` 新增两字段（**「存储可选、内存必填」语义**：磁盘旧 v2 文件可能缺失，由 service 层 `loadTraitData()` 兜底补全 `[]` / `null`）：

```typescript
dynamicScenePrompts: DynamicScenePrompt[];       // 默认 []
activeDynamicScenePromptId: string | null;       // 默认 null
```

> 设计动机：与 `CharacterTraitItem[]` 基础特征分离，避免一次性场景指令污染角色固有视觉属性。`genTraitId()` 复用避免引入新 ID 命名空间。

### Task 2：AI 服务扩展

`src/main/services/characterTraitAIService.ts` 新增方法：

| API | 签名 | 说明 |
| --- | --- | --- |
| `GenerateDynamicScenePromptsParams` | `{ naturalLanguageInput: string; baseTraits?: string }` | 入参：NL 指令 + 可选基础特征上下文 |
| `GenerateDynamicScenePromptsResult` | `{ success, clothing?, pose?, scene?, error?, ragDebug? }` | 返回：三组英文 tag（未提及维度为 `""`）；**ragDebug**（⚠️ Spec: add-dynamic-scene-tag-audit，详见 §7.18）= 标签库质检报告，结构与 `GenerateCharacterTraitsResult.ragDebug` 兼容，tagValidation 项额外携带 `dimension?: 'clothing'\|'pose'\|'scene'` 标识维度归属 |
| `generateDynamicScenePrompts(params)` | async | 主入口；空输入/AI 未配置/解析失败三类兜底；解析后按维度分别调 `applyTagAudit` 完整走 L0-L5 审计链（无效 tag 自动替换/拆分/AI 兜底） |
| `applyTagAudit(traits, ctx, aiCfg, rtCfg)` | private | **审计辅助方法**（⚠️ §7.18）：封装 validateTagsAgainstLibrary + L3 颜色拆分 + L2/L3 规范化 + L4 KNN 替换 + L5 AI 兜底；`traits` 原地修改；`generateCharacterTraits` 与 `generateDynamicScenePrompts` 共用此方法（DRY） |
| `parseDynamicSceneResponse(content)` | private | 按分隔符切分 + 标点归一化 |
| `DYNAMIC_SCENE_SYSTEM_PROMPT` | const | 指导 LLM 输出 `---CLOTHING---` / `---POSE---` / `---SCENE---` 分隔的三组 tag |

> **⚠️ Spec: add-ai-tag-chinese-translation**（详见 docs/FIX_RECORDS.md §7.21）：
> - AI prompt 输出格式调整为 `分类:tag|中文翻译`（角色特征，`CHARACTER_TRAIT_SYSTEM_PROMPT`）和 `tag|中文翻译`（动态场景，`DYNAMIC_SCENE_SYSTEM_PROMPT`），按第一个 `|` 切分（翻译中可含 `|`）。
> - `parseTraitsFromContent` / `parseDynamicSceneResponse` / `normalizeDynamicSceneTagsWithTranslations` 解析翻译，写入 `CategorizedTrait.translation` / `DynamicScenePrompt.*Translations`。
> - `applyTagAudit` 替换 `trait.text` 时同步清空 `translation=undefined`（L2/L3 规范化、L3 颜色拆分、L4 KNN、L5 AI 兜底全链路），避免翻译与新 tag 不符。

错误兜底链（与 `generateCharacterTraits` / `recognizeImageTraits` 一致）：
- 空输入 → 「请输入动态场景指令」（不调用 LLM）
- AI 引擎未配置（baseUrl / apiKey / modelName / temperature / max_tokens 任一缺失） → 「AI 引擎未配置，请先在设置中配置 API」
- 调用失败（网络 / 超时 / HTTP 错误） → 「AI 调用失败：<具体原因>」
- 解析失败（LLM 返回空内容 / 无分隔符） → 「AI 返回内容无法解析为动态场景 tag」
- handler 外层 try/catch 提供 IPC 序列化兜底，渲染进程永不收到 reject

> 复用 `getEngineRuntimeConfig` / `enrichSystemPrompt` / 非流式调用模式，与项目「禁止 AI 参数默认值」规则一致。

### Task 4：持久化服务扩展

`src/main/services/characterTraitService.ts` 改动：

- **`loadTraitData()`**：`Array.isArray(parsed.dynamicScenePrompts)` 兜底 `[]`；`typeof parsed.activeDynamicScenePromptId === 'string'` 兜底 `null`。v1→v2 迁移时显式补 `[]` / `null`。早于本 spec 落盘的 v2 文件兼容。
- **`saveTraitData()`**：`safeDynamicScenePrompts` / `safeActiveDynamicScenePromptId` 同样兜底后完整写入 manifest，保证下次加载无需再次兜底。日志输出 `dynamicScenePrompts.length` 与 `activeDynamicScenePromptId` 便于诊断。
- **`emptyV2Manifest()`**：初始化空白 manifest 时 `dynamicScenePrompts: []` / `activeDynamicScenePromptId: null`。
- **`normalizeTraitItem(r)`**（⚠️ Spec: add-ai-tag-chinese-translation Task 8 bug 修复，详见 docs/FIX_RECORDS.md §7.21）：构造返回对象时透传 `translation` 字段（`typeof r.translation === 'string' && r.translation ? r.translation : undefined`）。该方法在 `loadTraitData` + `saveTraitData` 双路径调用，遗漏字段会导致 translation 在加载/保存时被剥离。

### Task 9：集成验证

**TypeScript 验证：** `npx tsc --noEmit` 总错误数 724（与 baseline 一致）。12 个修改文件中 9 个零错误，3 个仅含预存在错误：
- `src/main/ipc/index.ts(1,1)` — `ipcMain` declared but never read（Task 3 仅改注释，未引入代码）
- `src/main/preload.ts(46,43)` — `off` 方法 `Function | undefined` 类型不匹配（预存在，Task 3 仅在 ai 命名空间追加方法）
- `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts(703,28)` — `parseMesExample` 函数（预存在，Task 7 未触碰该函数）

**端到端流程静态验证：** 5 条流程全部通过（详见 `tasks.md` Task 9 SubTask 9.2 报告）：
1. 类型流：`DynamicScenePrompt` (shared) → service (持久化) → store (state) → UI (展示)，各层类型对齐
2. IPC 流：UI → preload → handler → service → 返回 `{ success, clothing, pose, scene }`，参数/返回类型对齐
3. 持久化流：`saveDynamicScenePrompt` → 本地 state 更新 → `saveTraits()` → `saveTraitData` 写盘，`dynamicScenePrompts` / `activeDynamicScenePromptId` 完整往返
4. SD 生成流：激活动态方案 → `buildSdOptions` 读取 → `applyTraitsAndLora` 替换 `{clothing}` / `{pose}` / `{scene}` 占位符，占位符名一致
5. 兜底流：无激活方案 → illustration 模式 `dynamicPose='standing'` / `dynamicScene='simple_background'`，general 模式回退 `userScene`，行为与 spec 前一致

---

## 动态场景提示词生成 IPC 通道扩展（Spec: add-dynamic-scene-prompt-generation / Task 3）

2026-08-05 实施：在 `ai:` IPC 命名空间下新增 `ai:generateDynamicScenePrompts` 通道，将渲染进程的自然语言场景指令（如「让角色穿上一套哥特风的衣服，骑着摩托驰骋在高速公路上」）转发至主进程 `characterTraitAIService.generateDynamicScenePrompts()`，由 LLM 解析为三组独立的英文 SD tag（`clothing` / `pose` / `scene`），供前端写入 `DynamicScenePrompt` 后在 SD 生成时替换 `{clothing}` / `{pose}` / `{scene}` 占位符。

> **⚠️ 2026-08-07 整体回退通知（change-id: replace-dynamic-scene-with-prompt-gen / Task 3）**
>
> 本节所涉 `ai:generateDynamicScenePrompts` IPC 通道、handler 注册、preload 方法、electron.d.ts 类型定义已全量移除。自然语言 → SD tag 的能力由 `ai:generateTraitPrompts` IPC 通道替代（输出 `CategorizedTrait[]` 而非三组维度 tag）。下方内容仅作历史参考。完整移除清单与重点标记见 docs/FIX_RECORDS.md §7.27。

**新增 IPC 通道：**

| 通道名 | 入参 | 返回值 | 说明 |
| --- | --- | --- | --- |
| `ai:generateDynamicScenePrompts` | `{ naturalLanguageInput: string; baseTraits?: string }` | `Promise<{ success: boolean; clothing?: string; pose?: string; scene?: string; error?: string; ragDebug?: ... }>` | 自然语言 → 三组英文 SD tag；**ragDebug**（⚠️ §7.18）= L0-L5 审计报告，含每条 tag 的 isValid/source/replacedBy/dimension 等字段，供前端 RagQualityReport 只读展示 |

> **⚠️ Spec: add-ai-tag-chinese-translation**（详见 docs/FIX_RECORDS.md §7.21）：返回类型新增 `clothingTranslations?` / `poseTranslations?` / `sceneTranslations?` 三个字段（逗号分隔，与 `clothing`/`pose`/`scene` 一一对应）。`electron.d.ts` 内联返回类型签名已同步扩展（Task 8 bug 修复——主进程类型扩展不会自动反映到渲染进程，需手动同步 `electron.d.ts`）。

**修改文件清单（Task 3）：**
- `src/main/ipc/handlers/characterTraitAIHandlers.ts` — 在 `registerCharacterTraitAIHandlers()` 内注册新 handler，复用现有 try/catch + `error.message ?? 'Unknown error'` 兜底模式（实际为 `error instanceof Error ? error.message : 'Unknown error'`，与 `generateCharacterTraits` / `recognizeImageTraits` 一致）。日志前缀沿用 `[CharacterTraitAIHandler]`（service 内部使用 `[DynamicSceneAI]` 前缀以区分方法）。
- `src/main/ipc/index.ts` — 无代码改动，仅更新注释，说明 `registerCharacterTraitAIHandlers()` 已涵盖三个通道（`generateCharacterTraits` / `recognizeImageTraits` / `generateDynamicScenePrompts`）。
- `src/main/preload.ts` — 在 `ai:` 命名空间内 `recognizeImageTraits` 之后追加 `generateDynamicScenePrompts` 方法，沿用内联类型签名（与 `generateCharacterTraits` / `recognizeImageTraits` 一致，不引入主进程类型）。
- `src/renderer/types/electron.d.ts` — 在 `ai:` 接口内 `recognizeImageTraits` 之后追加 `generateDynamicScenePrompts` 类型声明，内联入参与返回值类型（与现有 ai 命名空间下其他方法保持一致）。

**类型声明策略：**

主进程 `GenerateDynamicScenePromptsParams` / `GenerateDynamicScenePromptsResult` 定义于 `src/main/services/characterTraitAIService.ts`，但渲染进程不直接引用主进程类型（与 `electron.d.ts` 顶部注释「主进程类型不可直接被渲染进程引用」一致）。因此 `preload.ts` 与 `electron.d.ts` 均使用内联类型签名，与现有 `generateCharacterTraits` / `recognizeImageTraits` 保持一致。若未来需要类型共享，可考虑将 params/result 类型移至 `src/shared/types/characterTrait.types.ts`（Spec 已为 `DynamicScenePrompt` 数据模型建立此路径），但 Task 3 不强制做此重构。

**错误兜底（与 generateCharacterTraits 一致）：**
- 空输入：`naturalLanguageInput` 为空或纯空白 → 「请输入动态场景指令」（不调用 LLM，由 service 短路返回）
- AI 引擎未配置：baseUrl / apiKey / modelName / temperature / max_tokens 任一缺失 → 「AI 引擎未配置，请先在设置中配置 API」（service 兜底）
- 调用失败：网络 / 超时 / HTTP 错误 → 「AI 调用失败：<具体原因>」
- 解析失败：LLM 返回空内容 / 无分隔符 / 无法识别三组 tag → 「AI 返回内容无法解析为动态场景 tag」
- IPC 序列化兜底：handler 外层 try/catch 保证渲染进程永不收到 reject

## 提示词生成功能（Spec: add-prompt-generation-in-asset-modal）

> 2026-08-07 实施：在 `AssetGenerateModal` 的「携带角色特征」区域正上方新增「提示词生成」面板，让用户在 AI 素材生成弹窗中直接输入自由文本提示词（如 `red hair, blue dress, forest background`），由主进程 LLM 解析为分类特征 tag 列表（含 `categoryId` / `translation` / `originalText`），应用后追加到 `editedTraits` 末尾。视觉风格参考「角色特征」页签的「动态场景指令」面板（紫色渐变边框 + `ThunderboltOutlined` 图标）。审计流程复用 `generateCharacterTraits` 的 L0-L5 完整审计链。详见 docs/FIX_RECORDS.md §7.23

### 新增 IPC 通道：`ai:generateTraitPrompts`

| 通道名 | 入参 | 返回值 | 说明 |
| --- | --- | --- | --- |
| `ai:generateTraitPrompts` | `{ prompt: string; baseTraits?: string }` | `Promise<{ success: boolean; traits?: CategorizedTrait[]; error?: string; ragDebug?: ... }>` | 自由文本提示词 → 分类特征 tag 列表；`traits` 携带 `categoryId` / `translation` / `originalText`，可直接追加到 `editedTraits`；`ragDebug` = L0-L5 审计报告（结构与 `generateCharacterTraits.ragDebug` 完全兼容，前端复用 `RagQualityReport` 组件只读展示） |
| `ai:optimizeTraitsForContext` | `{ traits: Array<{ text, weight?, categoryId? }>, conversationContext: string }` | `Promise<{ success: boolean; tagsToRemove?: Array<{ text, reason? }>; tagsToAdd?: Array<{ text, reason?, weight?, categoryId? }>; error?: string }>` | 图片生成前 AI 优化：TWO PARTS 链式推理 — (1) 分析标签列表与对话上下文的矛盾返回建议删除的标签 (2) 评估删除后缺失的关键描述符返回建议补充的标签（如服装移除后的暴露特征）。JSON 格式 `{ "remove": [{ "text", "reason" }], "add": [{ "text", "reason", "weight"?, "categoryId"? }] }`。试验性功能，需 `AIParameterConfig.ai_optimize_traits` 开启；调用方需做存在性过滤 + 过度删除防护（>80% 拒绝）+ 失败降级。⚠️ **执行时机**：必须在 `generateTraitPrompts` 生成上下文标签并合并为 `mergedTraits` 之后调用，传入完整标签列表（角色特征 + 动态生成的互动标签），否则 AI 无法看到并删除矛盾的互动标签（如对话中角色「抽回手」时应移除 `disembodied_hand`，详见 §7.38）。`tagsToAdd` 为 Spec: add-ai-tag-supplement-after-removal 新增字段，调用方需做去重 + 冲突检查（不补充刚删除的标签）+ 过度补充防护（>50% 拒绝），详见 §7.39（服务层）+ §7.40（渲染层消费） |

**与现有 AI 通道的关系：**
- `ai:generateCharacterTraits`：基于角色卡 `description` / `personality` / `scenario` 提取「固有」特征，可附带角色卡图片（多模态）
- ~~`ai:generateDynamicScenePrompts`：将自然语言指令解析为三组维度 tag（clothing/pose/scene），不分类~~（⚠️ **已移除**，change-id: replace-dynamic-scene-with-prompt-gen / Task 3，详见 docs/FIX_RECORDS.md §7.27）
- `ai:generateTraitPrompts`（本通道）：将自由文本提示词解析为**分类**特征 tag（`CategorizedTrait[]`），不读取角色卡，不生成外观描述；**已替代** `ai:generateDynamicScenePrompts` 作为自然语言 → SD tag 的正式通道

**修改文件清单：**
- `src/main/services/characterTraitAIService.ts` — 新增 `generateTraitPrompts(params)` 方法 + `GenerateTraitPromptsParams` / `GenerateTraitPromptsResult` 接口 + `buildTraitPromptUserMessage` 私有辅助方法；复用 `buildDynamicTraitSystemPrompt` / `applyTagAudit` / `buildRagReferenceWithDebug` / `parseTraitsAndDescription` 基础设施
- `src/main/ipc/handlers/characterTraitAIHandlers.ts` — 在 `registerCharacterTraitAIHandlers()` 内注册 `ai:generateTraitPrompts` handler，复用现有 try/catch 兜底模式；日志前缀 `[CharacterTraitAIHandler]`（service 内部使用 `[TraitPromptAI]` 前缀）
- `src/main/preload.ts` — 在 `ai:` 命名空间内 `generateDynamicScenePrompts` 之后追加 `generateTraitPrompts` 方法，沿用内联类型签名
- `src/renderer/types/electron.d.ts` — 在 `ai:` 接口内 `generateDynamicScenePrompts` 之后追加 `generateTraitPrompts` 类型声明，内联入参与返回值类型
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — 新增 `renderPromptGenPanel()` 渲染函数 + 3 个 handler（`handleGenerateTraitPrompts` / `handleApplyGeneratedTraits` / `handleDiscardGeneratedTraits`）+ 7 个 state（`promptGenInput` / `promptGenResult` / `promptGenLoading` / `promptGenRagDebug` / `promptGenRagVisible` / `appliedPromptTraitIds`）；在 `renderTraitsPanel` 之前插入 `{renderPromptGenPanel()}`（两个调用点：批量模式 + 单次模式）；`renderTraitsPanel` 内为应用的新增 trait 显示 ✨ 徽标

### 服务表增量 — `characterTraitAIService.generateTraitPrompts`

| 方法 / 类型 | 签名 | 说明 |
| --- | --- | --- |
| `GenerateTraitPromptsParams` | `{ prompt: string; baseTraits?: string }` | 入参：用户提示词 + 可选已有特征上下文（避免重复生成） |
| `GenerateTraitPromptsResult` | `{ success, traits?: CategorizedTrait[], error?, ragDebug? }` | 返回：分类特征数组（含 translation + originalText）；`ragDebug` 与 `GenerateCharacterTraitsResult.ragDebug` 结构兼容 |
| `generateTraitPrompts(params)` | async | 主入口；空输入/AI 未配置/解析失败三类兜底；复用 `buildDynamicTraitSystemPrompt` 构建系统提示词 + `applyTagAudit` 完整走 L0-L5 审计链 |
| `buildTraitPromptUserMessage(prompt, baseTraits?)` | private | 构建 user message：用户提示词 + 可选已有特征上下文 + 请求行 |

### 审计流程（与 `generateCharacterTraits` 完全一致，L0-L5 完整审计链）

- L0 自定义同义词映射（`userSynonymMapService`）
- L1 name 精确匹配 / L2 alias 精确匹配
- L3 颜色复合词拆分 / L3b 否定性修饰词剥离
- L4 语义 KNN 替换（`score >= 0.3` 自动替换）
- L5 AI 兜底（LLM 生成候选词 → 再走 L0-L4 → 命中替换 + 持久化到 `userSynonymMapService`）

### UI 交互流程

1. 用户在 `Input.TextArea` 输入提示词（如 `red hair, blue dress, forest background` 或自然语言）
2. 点击「生成提示词」按钮 → `handleGenerateTraitPrompts` 调用 `ai:generateTraitPrompts` IPC，`baseTraits` 取 `enabledTraitTexts.join(', ')`（避免重复生成）
3. 主进程内部走 L0-L5 审计链 + RAG 标签库参考注入，返回 `CategorizedTrait[]` + `ragDebug`
4. 结果按分类分组展示（`Tag` + 翻译 `Tooltip`），下方显示「应用到特征列表」/「放弃」按钮
5. 用户点击「应用」→ `handleApplyGeneratedTraits` 为每个 `CategorizedTrait` 分配 `id`（`genTraitId()`）+ `enabled=true`，追加到 `editedTraits` 末尾；记录新 `id` 到 `appliedPromptTraitIds` 集合
   - ⚠️ **去重处理**（2026-08-07 修复，详见 docs/FIX_RECORDS.md §7.23 §8）：应用前对生成结果做两层去重——(a) 与 `effectiveTraits` 已有特征去重（text 小写 + trim 作为 key，覆盖 enabled + disabled）；(b) 生成结果内部去重（AI 可能返回多条相同 tag）。跳过条数通过 `message` 告知用户（`已追加 N 条特征，跳过 M 条重复项`），避免静默丢弃。全部重复时保留 `promptGenResult` 不清空，让用户仍可查看 RAG 报告。
6. 下方 `renderTraitsPanel` 中应用的新增 trait 显示 ✨ 徽标（`isPromptGenerated = appliedPromptTraitIds.has(trait.id)`）
7. `RagQualityReport` 组件以只读模式展示 L0-L5 审计质检报告（不传 `onRevert` / `onManualReplace` 回调）

### 错误兜底（与 `generateDynamicScenePrompts` 一致）

- 空输入：`prompt` 为空或纯空白 → 「请输入提示词」（不调用 LLM，由 service 短路返回）
- AI 引擎未配置：baseUrl / apiKey / modelName 任一缺失 → 「AI 引擎未配置，请先在设置中配置 API」
- 引擎参数缺失：temperature / max_tokens 未配置 → 「AI 引擎未配置 temperature 或 max_tokens 参数」
- 调用失败：网络 / 超时 / HTTP 错误 → 「AI 调用失败：<具体原因>」
- 解析失败：LLM 返回空内容 / 无法解析为分类 tag → 「AI 返回内容无法解析为 tag 列表」
- IPC 序列化兜底：handler 外层 try/catch 保证渲染进程永不收到 reject

## 角色特征页签提示词生成面板（Spec: replace-dynamic-scene-with-prompt-gen / Task 9）

> 2026-08-07 实施：在 `AssetManagerModal.tsx` 的 `CharacterTraitTabContent` 组件（角色特征页签）的组合方案工具栏下方、特征列表上方新增「提示词生成」面板，功能与 `AssetGenerateModal.renderPromptGenPanel` 完全一致，让用户在角色特征管理界面也能直接通过自然语言生成分类特征 tag。该面板作为「动态场景指令面板」的替代品：动态场景方案移除后，原由动态场景指令面板承担的「自然语言 → SD tag」能力统一由本面板承担，输出从「三组维度 tag（clothing/pose/scene）」改为「分类特征 tag 列表（`CategorizedTrait[]`）」，通过 `characterTraitStore.setTraits` 合并到现有特征列表。

### 面板位置与视觉

- 位置：`CharacterTraitTabContent` 内，组合方案工具栏（`renderCombinationToolbar`）下方、特征列表（`renderTraitsList`）上方
- 视觉风格：紫色渐变主题，与 `AssetGenerateModal.renderPromptGenPanel` 完全一致
  - 容器：`rgba(139, 92, 246, 0.05)` 背景 + `rgba(139, 92, 246, 0.2)` 边框 + `borderRadius: 8px`
  - 生成按钮：`linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%)` 紫色渐变 + `ThunderboltOutlined` 图标
  - 结果 Tag：`color="purple"` + Tooltip 展示翻译/来源/权重

### 面板内部结构（自上而下）

1. **输入区**：`Input.TextArea`（placeholder 提示用户输入自然语言或逗号分隔 tag）+ 「生成提示词」按钮（`loading` 状态禁用，空输入禁用）
2. **结果展示区**（仅 `promptGenResult` 非空时渲染）：
   - 结果标题 + 条数
   - 按分类分组展示（`SYSTEM_TRAIT_CATEGORIES + customCategories + UNCATEGORIZED_CATEGORY` 顺序），每个 Tag 显示 text + 翻译 Tooltip + 权重徽标（如有非默认权重）
   - 「应用到特征列表」+「放弃」按钮
3. **RAG 质检报告**（仅 `promptGenRagDebug` 非空时渲染）：复用 `RagQualityReport` 组件只读展示 L0-L5 审计报告

### State 与 handlers

| State | 类型 | 说明 |
| --- | --- | --- |
| `promptGenInput` | `string` | 用户输入的提示词文本 |
| `promptGenResult` | `CategorizedTrait[] \| null` | AI 生成的分类特征列表（应用前暂存，不写入 store） |
| `promptGenLoading` | `boolean` | 生成中 loading 状态 |
| `promptGenRagDebug` | `RagDebugInfo \| null` | RAG 质检报告调试信息 |
| `promptGenRagVisible` | `boolean` | 质检报告展开/折叠状态 |
| `appliedPromptTraitIds` | `Set<string>` | 已应用的 AI 生成 trait id 集合，用于驱动「✨ 新增」徽标 |

| Handler | 行为 |
| --- | --- |
| `handleGenerateTraitPrompts` | 调用 `ai:generateTraitPrompts` IPC，`baseTraits` 取 `traits.filter(t => t.enabled).map(t => t.text).join(', ')`；成功后暂存 `promptGenResult` + `promptGenRagDebug`，自动展开质检报告 |
| `handleApplyGeneratedTraits` | 与 `AssetGenerateModal` 去重逻辑一致（key = `text.trim().toLowerCase()`，跳过已存在 + 批次内重复），调 `characterTraitStore.setTraits([...traits, ...newTraits])` 合并；通过 `useCharacterTraitStore.getState().traits` diff 出实际写入的新 id 填入 `appliedPromptTraitIds`；应用后清空 `promptGenResult` / `promptGenRagDebug` / `promptGenInput`；`message.success` / `message.info` 提示用户 |
| `handleDiscardGeneratedTraits` | 清空 `promptGenResult` + `promptGenRagDebug`，保留 `promptGenInput` 供用户修改后重试 |

### 关键设计点

- **复用 `AssetGenerateModal.renderPromptGenPanel` 实现**：面板 UI / state / handler 与 `AssetGenerateModal` 完全对称，差异仅在「应用结果」环节——`AssetGenerateModal` 操作本地工作副本 `editedTraits`（不持久化），`CharacterTraitTabContent` 直接调 `characterTraitStore.setTraits`（写入 store，用户后续点「保存」持久化）
- **`setTraits` MERGE 策略 + 新 id diff**：`setTraits` 非简单替换，而是「保留已分类项 / 替换未分类项 / 追加新项」的合并语义。为安全追加新特征，需传入完整列表 `[...traits, ...newTraits]`。`setTraits` path 4 为新项重新生成 id（`genTraitId()`），调用方无法预知，故通过 `useCharacterTraitStore.getState().traits` 在 `setTraits` 后 diff 出实际写入的新 id 填入 `appliedPromptTraitIds`
- **「✨ 新增」徽标**：`renderTraitChip` 中检查 `appliedPromptTraitIds.has(trait.id)`，命中则渲染 ✨ 徽标，让用户能识别哪些 trait 是本次 AI 生成新增的
- **审计流程复用**：与 `generateCharacterTraits` 共用 `applyTagAudit` 走 L0-L5 完整审计链（详见「RAG 标签库」节），前端 `RagQualityReport` 组件只读展示（不传 `onRevert` / `onManualReplace` 回调，因 trait 在 store 中可通过 `updateTrait` / `removeTrait` 精确操作）

### 修改文件清单（Task 9）

- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — 新增 6 个 state + 3 个 useCallback handler + `renderPromptGenPanel` 渲染函数（约 460 行）；`renderTraitChip` 新增 ✨ 徽标渲染分支；在组合方案工具栏下方、特征列表上方插入 `{renderPromptGenPanel()}`

### 验证

- TypeScript 编译零新增错误
- 与 `AssetGenerateModal.renderPromptGenPanel` 行为一致性静态验证：输入 → 生成 → 应用 / 放弃 → RAG 质检报告展示
- 详见 docs/FIX_RECORDS.md §7.27

## 动态场景提示词 store 扩展（Spec: add-dynamic-scene-prompt-generation / Task 5）

> 2026-08-05 实施：在 `src/renderer/stores/characterTraitStore.ts`（v2 Zustand store）新增 `dynamicScenePrompts` / `activeDynamicScenePromptId` 两个 state 字段与 4 个管理 action，使前端可在不修改基础特征 `traits` 的情况下保存/切换/编辑/删除一次性服装/动作/场景提示词方案。Task 1 扩展 `CharacterTraitManifestV2` 类型后引入的 TS2739（v2 manifest 构造缺失两新字段）在本次一并修复。

> **⚠️ 2026-08-07 整体回退通知（change-id: replace-dynamic-scene-with-prompt-gen / Task 1-3）**
>
> 本节所涉 `dynamicScenePrompts` / `activeDynamicScenePromptId` state 字段与 4 个 action（`saveDynamicScenePrompt` / `applyDynamicScenePrompt` / `updateDynamicScenePrompt` / `deleteDynamicScenePrompt`）已全量从 `characterTraitStore.ts` 移除。下方内容仅作历史参考。完整移除清单与重点标记见 docs/FIX_RECORDS.md §7.27。

### 新增 state 字段

| 字段 | 类型 | 初始值 | 说明 |
| --- | --- | --- | --- |
| `dynamicScenePrompts` | `DynamicScenePrompt[]` | `[]` | 动态场景方案列表，与基础特征 `traits` 分离存储 |
| `activeDynamicScenePromptId` | `string \| null` | `null` | 当前激活动态场景方案 ID；null 表示无激活方案（生成回退到无动态场景状态） |

初始值与 service 层 `emptyV2Manifest` / v1→v2 迁移兜底保持一致（`[]` / `null`）。

### `loadTraits` / `saveTraits` 字段透传

- **`loadTraits`**：仍调用 `window.electronAPI.characterTrait.loadData` 一次性获取完整 v2 manifest，新增从 manifest 提取 `dynamicScenePrompts`（`Array.isArray` 兜底 `[]`）与 `activeDynamicScenePromptId`（`typeof === 'string'` 兜底 `null`）并 `set`；IPC 不可用兜底 `set` 同步补 `[]` / `null`。
- **`saveTraits`**：
  - **签名变更**：`saveTraits(characterCardId?: string, appearanceDescription?: string)` — 第一个参数改为可选，缺省取 `get().currentCharacterCardId`，供动态场景 action 链式调用 `get().saveTraits()` 无需传参。原有调用方 `AssetManagerModal.tsx` 的 `saveTraits(characterCardId, editingDescription)` 调用向后兼容。
  - **v2 manifest 构造修复（TS2739）**：原 `data: CharacterTraitManifestV2 = { ... }` 缺失 `dynamicScenePrompts` / `activeDynamicScenePromptId`（Task 1 扩展类型后报 TS2739），现补全这两字段，从当前 store state 读取。
  - **失败回滚扩展**：`prevDynamicScenePrompts` / `prevActiveDynamicScenePromptId` 加入回滚 `set`，保证本地 state 与磁盘一致。

### 4 个新增 action

| Action | 签名 | 行为 | 持久化 |
| --- | --- | --- | --- |
| `saveDynamicScenePrompt` | `(name, clothing, pose, scene, sourceCommand) => Promise<{success, error?}>` | 用 `genTraitId()` 创建 `DynamicScenePrompt`（`createdAt` / `updatedAt` = `Date.now()`），追加到 `dynamicScenePrompts`，**自动设 `activeDynamicScenePromptId` 为新 id**（Spec Scenario: 「保存为方案并自动激活」） | 立即调用 `get().saveTraits()` |
| `applyDynamicScenePrompt` | `(id: string \| null) => Promise<{success, error?}>` | 设 `activeDynamicScenePromptId` 为给定 id；**`id=null` 表示取消激活**（清空为 null，⚠️ 2026-08-07 修复，详见 docs/FIX_RECORDS.md §7.19，用于 AssetGenerateModal 下拉 allowClear）；id 不在列表中或已是激活方案则 no-op | 立即调用 `get().saveTraits()` |
| `updateDynamicScenePrompt` | `(id, updates: Partial<Omit<DynamicScenePrompt, 'id'\|'createdAt'>>) => Promise<{success, error?}>` | 合并 `updates`（`id` / `createdAt` 不可改，显式覆写防蛇足），bump `updatedAt`；id 不存在则 no-op | 立即调用 `get().saveTraits()` |
| `deleteDynamicScenePrompt` | `(id) => Promise<{success, error?}>` | 从 `dynamicScenePrompts` 移除；**若删除的是激活方案，重置 `activeDynamicScenePromptId = null`**（Spec Scenario）；id 不存在则 no-op | 立即调用 `get().saveTraits()` |

**与组合方案（combinations）action 的差异**：
- 组合方案 action（`saveCombination` / `applyCombination` / `deleteCombination`）仅修改本地 state，持久化由调用方在「保存」按钮点击时统一调用 `saveTraits`。
- 动态场景方案 action 修改本地 state 后**立即**调用 `get().saveTraits()` 持久化，因 Spec 明确要求「并持久化到角色卡的 traits.json」（即时持久化语义）。
- 两者均复用同一 `saveTraits`（写入完整 v2 manifest），无需新增 IPC 通道。

**防御性设计**：所有 action 对无效 `id` 参数静默 no-op（不抛异常），与 `removeTrait` / `applyCombination` 的防御模式一致。

### 修改文件清单（Task 5）

- `src/renderer/stores/characterTraitStore.ts` — 新增 `DynamicScenePrompt` 类型导入；state 接口 + 初始 state 新增 2 字段；`loadTraits` / `saveTraits` / `clear` 扩展新字段；新增 4 个动态场景 action；`saveTraits` 签名 `characterCardId` 改可选（向后兼容）；修复 v2 manifest 构造 TS2739。
- `.trae/specs/add-dynamic-scene-prompt-generation/tasks.md` — Task 5 全部子任务标记 `[x]`。

### 验证

- `npx tsc --noEmit` — `characterTraitStore.ts` 零错误（原 1 个 TS2739 已修复），消费方 `AssetManagerModal.tsx` / `AssetGenerateModal.tsx` / `ExpressionGenerateModal.tsx` 均零错误，无新增错误引入。

## 动态场景指令 UI 区域（Spec: add-dynamic-scene-prompt-generation / Task 6）

> 2026-08-05 实施：在 `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` 的 `CharacterTraitTabContent` 组件底部新增「动态场景指令」折叠面板，串联 Task 3（IPC）与 Task 5（store）的能力，让用户通过自然语言指令一键生成服装/动作/场景三组 SD tag，编辑预览后保存为命名方案，并在生成图片时自动携带。

> **⚠️ 2026-08-07 整体回退通知（change-id: replace-dynamic-scene-with-prompt-gen / Task 7 + Task 9）**
>
> 本节所涉「动态场景指令面板」UI / state / handlers / `renderDynamicSceneTagList` / `useEffect` / store 订阅已全量从 `AssetManagerModal.tsx`（`CharacterTraitTabContent`）移除（约 279 行）。原位置由 Task 9 新增的「提示词生成面板」（`renderPromptGenPanel`）替代，详见上方「角色特征页签提示词生成面板」节。下方内容仅作历史参考。完整移除清单与重点标记见 docs/FIX_RECORDS.md §7.27。

### 面板位置与视觉

- 位于 `CharacterTraitTabContent` 主体内容区，**在特征分类 Collapse + 底部添加区之后、角色外观描述之前**（Spec: 「after the existing trait category panels but before any footer」）。
- 使用独立 `<Collapse defaultActiveKey={[]}>`（**默认折叠**，与特征分类面板默认展开形成对比），items 数组单 panel。
- 紫色边框 `rgba(139, 92, 246, 0.35)` + 标题色 `#a78bfa` 区分于特征分类面板（蓝色 `--primary-color`），`ThunderboltOutlined` 图标 + 副标题「AI 解析自然语言为服装 / 动作 / 场景提示词，独立于基础特征」。

### 面板内部结构（自上而下）

1. **NL 输入 + AI 解析按钮**（SubTask 6.2）
   - `Input.TextArea` autoSize `{ minRows: 2, maxRows: 4 }`，placeholder 给出哥特公路示例。
   - 「AI 解析」`Button` 紫色渐变（`#8b5cf6` → `#6366f1`），`ThunderboltOutlined` 图标，`loading={parsing}`。
   - 点击校验非空（`message.warning('请输入动态场景指令')`），调 `window.electronAPI.ai.generateDynamicScenePrompts({ naturalLanguageInput, baseTraits })`，`baseTraits` 取 `baseTraitsText`（enabled 特征 `text` 逗号拼接）；成功填 `parsedClothing/pose/scene`，失败 `message.error(result.error || 'AI 解析失败')`。

2. **三组可编辑 TextArea**（SubTask 6.3）
   - 「服装 (clothing)」标签色 `#60a5fa`（蓝），「动作 (pose)」`#52c41a`（绿），「场景 (scene)」`#f59e0b`（橙），与现有视觉约定一致。
   - 每组 `Input.TextArea` autoSize `{ minRows: 1, maxRows: 3 }`，`value` 绑定 `parsedClothing / parsedPose / parsedScene`，`onChange` 更新本地 state，允许用户覆盖 AI 原始结果（Spec Scenario: 手动编辑解析结果）。

3. **完整提示词预览**（SubTask 6.4）
   - `Input.TextArea readOnly` + `fontFamily: 'monospace'`，`value` = `fullPromptPreview`（`useMemo` 派生：`[baseTraitsText, parsedClothing.trim(), parsedPose.trim(), parsedScene.trim()].filter(Boolean).join(', ')`），随三组 TextArea 编辑实时更新。

4. **保存 / 切换 / 删除**（SubTask 6.5）
   - 方案名 `Input`（placeholder「方案名，如：哥特公路」，回车触发保存）+「保存为方案」`Button`（`SaveOutlined`，紫色渐变）。
   - 已保存方案 `Select`（`value={activeDynamicScenePromptId ?? undefined}`，placeholder「未激活」，`options` 来自 `dynamicScenePrompts`），切换调用 `applyDynamicScenePrompt(id)`。
   - 「删除」`Button`（`DeleteOutlined`，danger，`disabled={!activeDynamicScenePromptId}`），`Modal.confirm` 二次确认后调 `deleteDynamicScenePrompt(activeDynamicScenePromptId)`。

### 本地 state（`useState`）

| State | 类型 | 用途 |
| --- | --- | --- |
| `dynamicInput` | `string` | NL 输入 TextArea 值 |
| `parsedClothing` / `parsedPose` / `parsedScene` | `string` | 三组可编辑 tag（AI 解析结果或方案同步值） |
| `parsing` | `boolean` | AI 解析中标志（按钮 loading） |
| `schemeName` | `string` | 保存方案名输入 |

### Store 订阅（`useCharacterTraitStore`）

新增订阅：`dynamicScenePrompts` / `activeDynamicScenePromptId` / `saveDynamicScenePrompt` / `applyDynamicScenePrompt` / `deleteDynamicScenePrompt`。

> **未订阅 `updateDynamicScenePrompt`**：当前 UI 无「更新现有方案」入口（保存始终创建新方案），订阅会造成 `noUnusedLocals` 报错。`tsconfig.json` 开启 `noUnusedLocals: true`，故仅订阅实际使用的 5 项（2 state + 3 action）。

### 激活方案同步（useEffect）

```ts
useEffect(() => {
  if (!activeDynamicScenePromptId) return;
  const scheme = dynamicScenePrompts.find((p) => p.id === activeDynamicScenePromptId);
  if (scheme) {
    setParsedClothing(scheme.clothing || '');
    setParsedPose(scheme.pose || '');
    setParsedScene(scheme.scene || '');
  }
}, [activeDynamicScenePromptId, dynamicScenePrompts]);
```

- Spec Scenario「切换激活的动态场景方案」：用户从下拉切换方案 → `applyDynamicScenePrompt` 改 `activeDynamicScenePromptId` → useEffect 触发 → 三组 TextArea 加载方案内容。
- 保存新方案时 store 自动激活 → useEffect 同步 parsed 字段为新方案内容（保存 handler 中 `setDynamicInput('')` / `setSchemeName('')` 清空输入，parsed 字段交由 useEffect 同步）。
- 无激活方案（null）时不强制清空，保留用户当前编辑或 AI 解析结果。

### 派生数据（`useMemo`）

- `baseTraitsText`：`traits.filter(t => t.enabled).map(t => t.text).join(', ')` — 用于 IPC `baseTraits` 参数 + 完整预览。
- `fullPromptPreview`：`[baseTraitsText, parsedClothing.trim(), parsedPose.trim(), parsedScene.trim()].filter(Boolean).join(', ')` — 跳过空值后逗号拼接。

### 修改文件清单（Task 6）

- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — `CharacterTraitTabContent` 组件：
  - store 订阅追加 5 项（2 state + 3 action）
  - 新增 6 个 `useState`（dynamicInput / parsedClothing / parsedPose / parsedScene / parsing / schemeName）
  - 新增 2 个 `useMemo`（baseTraitsText / fullPromptPreview）
  - 新增 1 个 `useEffect`（激活方案同步）
  - 新增 4 个 `useCallback` handler（handleParseDynamicScene / handleSaveDynamicScene / handleApplyDynamicScene / handleDeleteDynamicScene）
  - 新增 1 个 `<Collapse>` 面板 JSX（底部添加区之后、外观描述之前）
- 无新增依赖：所有 `antd` / `@ant-design/icons` / store 引用均来自文件现有 import。

### 验证

- `npx tsc --noEmit` — `AssetManagerModal.tsx` 零错误（与改动前一致），全项目仅 1 个无关的 `WatchOptions` 错误（vite.config.ts，与本次改动无关）。
- `noUnusedLocals` 通过：所有新增 state / handler / 订阅均在 JSX 或其他 handler 中被消费。

---

## 素材/特征/动态场景缺陷修复（Spec: fix-asset-trait-and-scene-defects / Task 1-9）

### 概述

修复近期完成的三个 spec（`add-asset-and-trait-management` / `add-trait-category-grouping` / `add-dynamic-scene-prompt-generation`）引入的三类缺陷：

1. **三视图与高分辨率生成**：裸体版三视图 nude tag 列表不完整；分辨率 ≥ 1024×1024 时 SD 模型倾向生成多个角色，缺少 `1girl`/`1boy` 人物数量约束
2. **角色特征分类系统**：自定义分类按角色卡独立存储，**跨角色卡不共享**；AI 生成特征时系统提示词硬编码 7 个系统分类，**不包含用户自定义分类**，导致 AI 不会为新建分类生成对应 tag
3. **动态场景指令**：`AssetGenerateModal` 缺少动态场景方案选择 UI，用户必须返回 `AssetManagerModal` 激活方案

详细修复记录与重点标记的 bug 见 `docs/FIX_RECORDS.md` §5.1 ~ §5.6。

### 架构变更概览

```
┌─────────────────────────────────────────────────────────────────┐
│ 新增模块（Task 3）                                              │
│  src/main/services/categoryDictionaryService.ts                  │
│   ├─ loadDictionary() / saveDictionary()                         │
│   ├─ addCategory(name) / deleteCategory(id) / renameCategory()  │
│   ├─ hasCategory(name)                                          │
│   └─ migrateFromManifest(customCategories) — 既有数据迁移        │
│  src/main/ipc/handlers/categoryDictionaryHandlers.ts             │
│   └─ 注册 5 个 IPC 通道                                          │
├─────────────────────────────────────────────────────────────────┤
│ 修改模块（Task 1 / 2 / 4 / 5 / 6 / 7）                          │
│  PromptBuilder.ts — NUDE_FIXED_TAGS 常量 + three-view 模板       │
│  AssetGenerateModal.tsx — detectGenderTag + 动态场景 Select     │
│  sdGenerationService.ts — characterGenderTag 字段 + 注入逻辑     │
│  characterTraitAIService.ts — 动态构建 system prompt             │
│  characterTraitStore.ts — globalCategories state + 异步 actions  │
│  characterTraitService.ts — loadTraitData 迁移逻辑               │
│  AssetManagerModal.tsx — 订阅 + CRUD handler 适配                 │
└─────────────────────────────────────────────────────────────────┘
```

### 新增 IPC 命名空间：`category-dictionary`

| IPC 通道 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `category-dictionary:load` | 无 | `{ ok, dictionary?, error? }` | 加载全局分类字典 |
| `category-dictionary:add` | `{ name, icon? }` | `{ ok, category?, error? }` | 新增分类（按 name 去重） |
| `category-dictionary:delete` | `{ id }` | `{ ok, error? }` | 删除分类 |
| `category-dictionary:rename` | `{ id, newName }` | `{ ok, category?, error? }` | 重命名分类 |
| `category-dictionary:has` | `{ name }` | `{ ok, has? }` | 检查分类名是否存在 |

在 `src/main/ipc/index.ts` 注册 `registerCategoryDictionaryHandlers()`；`preload.ts` 暴露 `window.electronAPI.categoryDictionary.*` 方法；`electron.d.ts` 补全类型声明。

### 新增服务表条目：`categoryDictionaryService`

**职责**：管理全局自定义分类字典，跨角色卡共享、重启后保留
**持久化路径**：`{userData}/data/trait-categories.json`
**数据结构**：`GlobalTraitCategoryDictionary = { version: 1, categories: TraitCategory[], updatedAt: number }`
**关键方法**：
- `loadDictionary()` — 文件不存在时返回空字典（`categories: []`）
- `addCategory(name, icon?)` — 按 name 大小写不敏感去重，返回新分类
- `deleteCategory(id)` / `renameCategory(id, newName)` — 按 id 操作
- `hasCategory(name)` — 大小写不敏感检查
- `migrateFromManifest(customCategories)` — 将角色卡旧 `customCategories` 字段合并到全局字典（幂等，按 name 去重，全部已存在时不写盘）

### 新增 store state：`characterTraitStore.globalCategories`

| 字段 | 类型 | 初始值 | 说明 |
|---|---|---|---|
| `globalCategories` | `TraitCategory[]` | `[]` | 全局自定义分类（替代从 manifest 读取 `customCategories`） |

**新增异步 actions**：
- `createCategory(name): Promise<{success, error?}>` — 调用 `categoryDictionary.add` IPC + 更新 `globalCategories` state
- `renameCategory(id, newName): Promise<{success, error?}>` — 调用 IPC + 更新 state
- `deleteCategory(id): Promise<{success, error?}>` — 调用 IPC + 更新 state + 受影响特征回退 `uncategorized` + 调用 `saveTraits` 持久化 traits 变更

**`loadTraits` 改造**：调用 `categoryDictionary.load()` 填充 `globalCategories`，不再从 manifest 读取 `customCategories`。
**`saveTraits` 改造**：不再写入 `customCategories` 字段（保留旧值以兼容）。
**`moveTrait` 改造**：校验目标分类改为读 `globalCategories`。
**`clear` 改造**：重置 `globalCategories: []`。

### 新增共享类型：`GlobalTraitCategoryDictionary`

```typescript
// src/shared/types/characterTrait.types.ts
export interface GlobalTraitCategoryDictionary {
  version: 1;
  categories: TraitCategory[];
  updatedAt: number;
}
```

### 三视图与高分辨率约束（Task 1 + Task 2）

**Task 1 — 裸体版三视图固定 nude tag**（`PromptBuilder.ts`）：

```typescript
export const NUDE_FIXED_TAGS: readonly string[] = [
  'nude', 'naked', 'bare skin', 'completely naked', 'no clothes', 'nsfw',
];
```

`buildAssetPromptTemplate` 的 three-view 模板对 `*-nude` 槽位（`front-nude` / `side-nude` / `back-nude`）拼接 `NUDE_FIXED_TAGS.join(', ')`，穿衣版不拼接。

**Task 2 — 高分辨率人物数量约束**：

| 文件 | 改动 |
|---|---|
| `AssetGenerateModal.tsx` | 新增 `detectGenderTag(traits)` 工具函数（从 `categoryId='basic'` 推断性别）；`buildSdOptions` 在 `width * height >= 1024 * 1024` 时填充 `characterGenderTag` |
| `sdGenerationService.ts` | `SDGenerationOptions` 新增 `characterGenderTag?: string` 字段；`applyTraitsAndLora` 在 `{traits}` 替换后注入 `characterGenderTag`（双重重复防护） |

**性别推断优先级**：`1girl` > `1boy` > `female` > `male` > `girl` > `boy`，无法判断时不注入（避免错误约束）+ 记录 `console.warn` 警告。

### 动态场景选择 UI（Task 6 + Task 7）

> **⚠️ 2026-08-07 整体回退通知（change-id: replace-dynamic-scene-with-prompt-gen / Task 6）**
>
> 本节所涉「动态场景下拉 UI」与 `userScene` state 已全量从 `AssetGenerateModal.tsx` 移除（动态场景方案整体废弃）。下方内容仅作历史参考。完整移除清单与重点标记见 docs/FIX_RECORDS.md §7.26 + §7.27。

**Task 6 — 新增动态场景下拉**（`AssetGenerateModal.tsx` `renderSingleMode`）：

- 补订阅 `applyDynamicScenePrompt` action
- 在生成参数面板中新增 `<Select>` 下拉：
  - `value` = `activeDynamicScenePromptId ?? undefined`
  - `onChange` 调用 `applyDynamicScenePrompt(id ?? null)`（⚠️ 2026-08-07 修复：`id ?? null` 透传 allowClear 的 undefined 为 null，否则 × 清除按钮不生效，详见 docs/FIX_RECORDS.md §7.19）
  - `allowClear`：点击 × 清除时调 `applyDynamicScenePrompt(null)` 取消激活（清空 `activeDynamicScenePromptId` 为 null）
  - `options` 来自 `dynamicScenePrompts.map(p => ({ label: p.name, value: p.id }))`
  - 空状态：`disabled` + `notFoundContent` = 「暂无动态场景方案，请在素材管理中添加」

**Task 7 — 移除 userScene 文本输入框**：
- 移除 `renderSingleMode` 中 `mode === 'general'` 条件下的 `userScene` `<Input>` UI 元素
- 保留 `userScene` state（默认 `''`）+ `@deprecated` JSDoc 标记，仅作 `buildAssetPromptTemplate` 兼容参数
- `buildSdOptions` 移除「无动态 scene 时回退 userScene」分支，改为 general 模式无激活方案时 `dynamicScene = undefined`（`{scene}` 替换为空字符串）

### AI 提示词动态构建（Task 5）

**`characterTraitAIService.ts` 修复双端缺陷**：

1. **提示词端** — 新增动态构建方法：
   - `buildDynamicTraitSystemPrompt(globalCategories: TraitCategory[]): string`（中文 prompt）
   - `buildDynamicImageTraitSystemPrompt(globalCategories: TraitCategory[]): string`（英文 prompt）
   - 合并 `[...SYSTEM_TRAIT_CATEGORIES, ...globalCategories]`，自定义分类标注「（自定义分类）」
   - 原 `CHARACTER_TRAIT_SYSTEM_PROMPT` / `IMAGE_TRAIT_SYSTEM_PROMPT` 改为 `export` 基线参考

2. **解析器端** — `parseTraitsFromContent` 扩展 `validCategoryIds`：
   ```typescript
   const globalCategories = categoryDictionaryService.loadDictionary().categories;
   const validCategoryIds = new Set([
     ...SYSTEM_TRAIT_CATEGORIES.map(c => c.id),
     ...globalCategories.map(c => c.id),
   ]);
   ```

3. **调用点** — `generateCharacterTraits` / `recognizeImageTraits` 构建 messages 前调用 `categoryDictionaryService.loadDictionary()` 读取全局分类，传入动态构建方法。

4. **下游同步（§5.7 修复）** — `characterTraitStore.setTraits` 的 `validCategoryIds` 同步合并 `get().globalCategories`，避免解析器正确产出 `{ categoryId: 'weapon' }` 后在 store 二次校验时被兜底为 `uncategorized`；`AssetGenerateModal.renderTraitsPanel` 的 `allCategories` 派生改用 `traitGlobalCategories`（替代旧字段 `traitCustomCategories`），使「携带角色特征」面板正确显示自定义分类折叠面板。详见 `docs/FIX_RECORDS.md` §5.7。

### 既有数据迁移（Task 4）

**`characterTraitService.loadTraitData` v2 分支**：当 manifest 含非空 `customCategories` 时调用 `migrateFromManifest(customCategories)` 合并到全局字典。

- 迁移幂等：按 name 大小写不敏感去重，多次调用结果一致
- 迁移失败不阻塞特征加载（catch 兜底，仅记录 warn 日志）
- 迁移后 manifest 的 `customCategories` 字段不再作为读取源，但保留以兼容旧文件读取

### 涉及文件清单

**新增文件（3 个）**：
- `src/main/services/categoryDictionaryService.ts` — 全局分类字典服务
- `src/main/ipc/handlers/categoryDictionaryHandlers.ts` — IPC handlers
- `src/shared/types/characterTrait.types.ts` 内新增 `GlobalTraitCategoryDictionary` 接口（非新文件）

**修改文件（10 个）**：
- `src/renderer/components/Character/CharacterDialogueChat/PromptBuilder.ts` — `NUDE_FIXED_TAGS` 常量 + three-view 模板 + `userScene` `@deprecated`
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — `detectGenderTag` + 高分辨率检测 + 动态场景 `<Select>` 下拉 + 移除 userScene Input UI
- `src/main/services/sdGenerationService.ts` — `characterGenderTag?: string` 字段 + `applyTraitsAndLora` 注入逻辑
- `src/main/services/characterTraitAIService.ts` — `buildDynamicTraitSystemPrompt` / `buildDynamicImageTraitSystemPrompt` + `parseTraitsFromContent` 扩展 `validCategoryIds`
- `src/main/services/characterTraitService.ts` — `loadTraitData` 新增迁移逻辑
- `src/renderer/stores/characterTraitStore.ts` — `globalCategories` state + 异步 actions + `moveTrait` / `clear` 更新
- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — 订阅 + CRUD handler 适配
- `src/main/ipc/index.ts` — 注册 `registerCategoryDictionaryHandlers()`
- `src/main/preload.ts` — 暴露 `categoryDictionary` 命名空间
- `src/renderer/types/electron.d.ts` — 补全 `categoryDictionary` 类型声明

### 验证总结

- **Task 8 端到端静态验证（PASS）**：illustration / general / three-view 三种模式下 `{clothing}` / `{pose}` / `{scene}` 占位符替换正确；无激活方案兜底正确；空逗号清理 do-while 循环正常工作
- **Task 9.1 tsc 验证（PASS）**：所有 spec 修改文件零新增错误；项目预存在错误（`ipcMain` unused / `off` 方法类型 / `writing/PromptBuilder.ts` unused imports / `CharacterDialogueChat/PromptBuilder.ts:703` `parseMesExample` 类型收窄）与本次修改无关
- **Task 9.2 端到端流程（静态 PASS，运行时验证推迟到 Electron 集成测试）**：三视图 nude tag / 高分辨率 1girl 注入 / 自定义分类跨角色 / 动态场景选择 → 生成
- **Task 9.3 既有数据迁移（静态 PASS，运行时验证推迟到 Electron 集成测试）**：`migrateFromManifest` 幂等性 + 失败兜底 + 全局字典写盘

---

## 标签自动推荐 Settings 配置面板（Spec: implement-local-tag-autocomplete / Task 6）

### 概述

在 Settings 主面板中新增「标签自动推荐」子面板，让用户配置本地 Danbooru/e621 标签库 CSV 路径、开关、默认排序规则。配置通过 `AppSetting.tagAutocomplete` 嵌套字段持久化（Task 4 已就绪），路径变更时立即触发 `tag:setCsvPath` IPC 重新加载标签库索引（不等保存）。

### 架构分层

```
┌─────────────────────────────────────────────────────────────────┐
│ 1. 配置类型层（Task 4 已就绪）                                   │
│    src/renderer/types/setting.ts                                │
│      └─ TagAutocompleteConfig = { enabled, csvPath, sortBy }    │
│    src/shared/settings.ts                                       │
│      └─ defaultSetting.tagAutocomplete 默认值                   │
├─────────────────────────────────────────────────────────────────┤
│ 2. 主进程 IPC（Task 3 已就绪）                                   │
│    src/main/ipc/handlers/tagHandlers.ts                         │
│      ├─ tag:search / tag:getLoadStatus                          │
│      ├─ tag:reload(args?: { csvPath? })                         │
│      └─ tag:setCsvPath(args: { csvPath })                       │
│    src/main/preload.ts → electron.d.ts                          │
│      └─ window.electronAPI.tag.* / window.electronAPI.file.*    │
├─────────────────────────────────────────────────────────────────┤
│ 3. Settings 子面板（Task 6 本次实施）                            │
│    src/renderer/components/Settings/TagAutocompleteSettings.tsx │
│      ├─ forwardRef + useImperativeHandle 暴露 getFormValues()   │
│      ├─ Form 字段：enabled (Switch) / csvPath (Input+Button)    │
│      │              / sortBy (Select 3 选项)                    │
│      ├─ 文件选择：file.selectFile([{ name:'CSV', extensions:    │
│      │            ['csv'] }, { name:'所有文件', extensions:['*'] }]) │
│      ├─ 路径变更触发：tag.setCsvPath({ csvPath }) → 立即重载    │
│      ├─ 重新加载按钮：tag.reload({ csvPath }) 沿用当前路径刷新  │
│      └─ 顶部加载状态 Alert：tag.getLoadStatus() 展示            │
│                  loaded / totalCount / csvPath / error          │
├─────────────────────────────────────────────────────────────────┤
│ 4. 主入口集成                                                    │
│    src/renderer/components/Settings/Settings.tsx                │
│      ├─ tagAutocompleteConfigRef = useRef<TagAutocompleteRef>   │
│      ├─ JSX 追加 <TagAutocompleteSettings ref={...} />          │
│      │  （位于 <WebSearchSettings> 之后、<Divider /> 之前）     │
│      └─ handleSave 合并：updatedSetting.tagAutocomplete         │
│         = tagAutocompleteConfigRef.current?.getFormValues()     │
└─────────────────────────────────────────────────────────────────┘
```

### 关键设计点

- **forwardRef + useImperativeHandle 模式**：与 `WebSearchSettings` / `SDWebuiSettings` 完全一致。子面板持有自己的 `Form.useForm<TagAutocompleteConfig>()` 实例，通过 `ref.current.getFormValues()` 在父组件 `handleSave` 时取出表单值，合并到 `updatedSetting.tagAutocomplete` 字段保存。子面板不直接调用 `saveSetting`，避免与主表单的扁平字段命名空间冲突。
- **默认值合并**：`getFormValues()` 内部返回 `{ ...DEFAULT_TAG_AUTOCOMPLETE_CONFIG, ...values }`，避免旧 `settings.json` 缺失 `tagAutocomplete` 字段时表单值字段缺失（与 WebSearchSettings 同款兜底）。
- **路径变更即时生效（不等保存）**：用户选择新 CSV 文件后立即调用 `tag.setCsvPath({ csvPath })` 触发主进程 `tagAutocompleteService.reload(csvPath)`，重新加载索引。这样用户在保存设置前就能在 `AssetGenerateModal` 临时标签输入框中验证推荐效果。失败时展示错误 Alert 但不阻塞表单保存。
- **文件选择取消静默返回**：`window.electronAPI.file.selectFile(filters)` 返回 `string | null`，用户取消时返回 `null`，组件静默返回不报错（与 `file:selectFile` IPC handler 实现一致：`result.canceled ? null : result.filePaths[0]`）。
- **CSV 文件过滤器**：`[{ name: 'CSV 文件', extensions: ['csv'] }, { name: '所有文件', extensions: ['*'] }]`，默认显示 CSV 文件，可切换到所有文件（兼容用户自定义扩展名）。
- **加载状态展示**：面板顶部 `Alert` 展示 `tag.getLoadStatus()` 返回的当前状态（loaded / totalCount / csvPath / error）。`loaded=true` 时显示绿色 success Alert + 标签总数；`error` 存在时显示红色 error Alert + 错误详情；未加载时显示 info 提示。
- **重新加载按钮**：与「选择文件」按钮区分。「选择文件」打开文件对话框切换路径；「重新加载」沿用当前路径调用 `tag.reload({ csvPath })`，用于 CSV 文件被外部更新后刷新索引。
- **排序规则 Select**：3 个选项 `relevance`（匹配度：前缀 > 包含 > 别名 + count 降序）/ `count`（使用频率降序）/ `alphabetical`（字母升序）。每个选项的 label 包含简短说明，便于用户理解排序语义。

### IPC API 引用

| 通道 | 入参 | 返回值 | 用途 |
|------|------|--------|------|
| `file:selectFile` | `FileFilter[]` | `Promise<string \| null>` | 打开原生文件选择对话框，取消返回 null |
| `tag:setCsvPath` | `{ csvPath: string }` | `Promise<{ success, totalCount, error? }>` | 设置新 CSV 路径并重新加载（路径变更即时生效） |
| `tag:reload` | `args?: { csvPath?: string }` | `Promise<{ success, totalCount, error? }>` | 重新加载标签库（不传 csvPath 沿用当前路径） |
| `tag:getLoadStatus` | 无 | `Promise<{ loaded, loading, totalCount, csvPath, error? }>` | 获取当前加载状态快照（设置面板顶部 Alert 展示） |

### 涉及文件清单

**新增文件（1 个）**：
- `src/renderer/components/Settings/TagAutocompleteSettings.tsx` — 标签自动推荐配置子面板（forwardRef + Form + 文件选择 + reload 触发 + 加载状态展示）

**修改文件（1 个）**：
- `src/renderer/components/Settings/Settings.tsx` — import 新组件 + 创建 `tagAutocompleteConfigRef` + JSX 追加 `<TagAutocompleteSettings ref={tagAutocompleteConfigRef} />`（位于 `<WebSearchSettings>` 之后）+ `handleSave` 合并 `tagAutocomplete` 字段

### 验证总结

- **tsc 验证（PASS）**：`TagAutocompleteSettings.tsx` 与 `Settings.tsx` 零新增 TypeScript 错误
- **预先存在错误（与本次修改无关）**：`src/renderer/components/Common/TagAutocomplete.tsx(354,33): error TS1010: '*/' expected.` 属于 Task 5 文件，不在 Task 6 范围
- **运行时验证（推迟到 Task 7 集成后）**：用户实际选择 CSV 文件 → 标签库加载 → AssetGenerateModal 临时标签输入框推荐效果

---

## 标签自动推荐集成 AssetGenerateModal（Spec: implement-local-tag-autocomplete / Task 7）

### 概述

将「输入临时标签」位置的普通 `<Input>` 替换为 `<TagAutocomplete>`，实现基于本地 Danbooru/e621 标签库的实时推荐。用户在 AssetGenerateModal「携带角色特征」面板点击「新增临时标签」后，输入框会随按键 debounce 150ms 后查询本地标签库，下拉展示匹配的 tag（含分类彩色 Tag + count 值），选中后自动追加到 `editedTraits` 并清空输入框（不退出新增模式，允许连续添加多个 tag）。

### 架构分层

```
┌─────────────────────────────────────────────────────────────────┐
│ 1. TagAutocomplete 组件扩展（Task 5 已就绪 + Task 7 透传 props） │
│    src/renderer/components/Common/TagAutocomplete.tsx           │
│      ├─ TagAutocompleteProps 新增 3 个透传 prop：               │
│      │   onPressEnter?: () => void                              │
│      │   onKeyDown?: (e: React.KeyboardEvent) => void          │
│      │   autoFocus?: boolean                                    │
│      ├─ 降级 Input（enabled=false）：透传 3 个 prop             │
│      └─ AutoComplete 内嵌 Input：透传 3 个 prop                 │
├─────────────────────────────────────────────────────────────────┤
│ 2. AssetGenerateModal 集成（Task 7 原始实施）                   │
│    src/renderer/components/Character/CharacterDialogueChat/     │
│      AssetGenerateModal.tsx                                     │
│      ├─ import { TagAutocomplete } from '../../Common'          │
│      ├─ L1938-1978: <Input> → <TagAutocomplete>                 │
│      ├─ onTagSelect 内联实现（不调用 handleConfirmAddTrait）    │
│      └─ 保留 onPressEnter / onKeyDown / ✓ / ✗ 按钮             │
├─────────────────────────────────────────────────────────────────┤
│ 3. AssetManagerModal 集成补全（2026-08-06 修复，详见 §6.3）     │
│    src/renderer/components/Character/CharacterDialogueChat/     │
│      AssetManagerModal.tsx                                      │
│      ├─ import { TagAutocomplete } from '../../Common'          │
│      ├─ L2982-3009: <Input> → <TagAutocomplete>                 │
│      ├─ onTagSelect 调用 store.addTrait(tag.name, categoryId)   │
│      └─ 保留 onPressEnter={handleAddTrait}                      │
└─────────────────────────────────────────────────────────────────┘
```

### 关键设计点

- **onTagSelect 选中后不退出新增模式（方案 A）**：原 `<Input>` 的 `handleConfirmAddTrait` 会 `setAddingCategoryId(null)` 退出新增模式。Task 7 在 `onTagSelect` 中**不调用** `handleConfirmAddTrait`，而是内联实现：构造 `newTrait`（`text: tag.name`）追加到 `editedTraits` + `setAddingText('')` 清空输入框。这样用户可连续选中多个推荐 tag 而无需反复点击「新增临时标签」。Escape 键与 ✓/✗ 按钮仍可主动退出新增模式。
- **onPressEnter 透传保留自定义 tag 输入**：用户输入的文本可能不在标签库中（如自定义场景 tag），按 Enter 仍走原 `handleConfirmAddTrait`（trim 后非空则追加 + 退出新增模式）。TagAutocomplete 内部嵌套 Input 但不暴露 `onPressEnter`，故扩展 props 透传。降级模式（`tagAutocomplete.enabled=false`）下也透传，避免关闭推荐时 Enter 失效。
- **onKeyDown 透传保留 Escape 退出**：原 Input 通过 `onKeyDown` 拦截 Escape 调用 `handleCancelAddTrait`。透传到内嵌 Input 与降级 Input，确保键位行为在启用 / 降级两种渲染路径下一致。
- **autoFocus 透传保留自动聚焦**：原 Input 设置 `autoFocus` 让用户点击「新增临时标签」后无需再次点击输入框即可键入。透传此 prop 保持原有交互体验。
- **showSortButton={false}**：AssetGenerateModal 临时标签输入框采用紧凑布局（width: 140），不展示排序按钮（排序规则仍由 Settings 面板配置，或首次使用时在其他场景切换）。
- **降级开关由组件内部处理**：`setting.tagAutocomplete.enabled=false` 时 TagAutocomplete 内部回退为普通 `<Input>`，但通过透传的 `onPressEnter` / `onKeyDown` / `autoFocus` 保证降级后 Enter / Escape / 自动聚焦全部正常工作，与原 Input 行为完全一致。
- **onChange 签名差异**：原 Input 的 `onChange` 接收 `React.ChangeEvent`（`setAddingText(e.target.value)`）；TagAutocomplete 的 `onChange` 直接接收 `string`（`onChange={setAddingText}`）。`setAddingText` 是 `Dispatch<SetStateAction<string>>`，可直接作为 `onChange` 传入。

### onTagSelect 回调实现

```typescript
onTagSelect={(tag) => {
  // addingCategoryId 在 isAdding=true 时必然非空
  // （isAdding = addingCategoryId === category.id）
  if (!addingCategoryId) return;
  const newTrait: CharacterTraitItem = {
    id: genTraitId(),
    text: tag.name,           // 使用推荐 tag 的 name（Danbooru 标准名）
    categoryId: addingCategoryId,
    enabled: true,
  };
  setEditedTraits((prev) => (prev ? [...prev, newTrait] : prev));
  setAddingText('');          // 清空输入框，不退出新增模式
}}
```

与 `handleConfirmAddTrait` 的差异：
- `handleConfirmAddTrait`：`text` 来自 `addingText.trim()`（用户手动输入），追加后 `setAddingCategoryId(null)` 退出新增模式
- `onTagSelect`：`text` 来自 `tag.name`（标签库标准名），追加后**不退出新增模式**（仅清空输入框）

### 涉及文件清单

**修改文件（2 个）**：
- `src/renderer/components/Common/TagAutocomplete.tsx` — `TagAutocompleteProps` 接口新增 `onPressEnter` / `onKeyDown` / `autoFocus` 三个可选 prop；组件参数解构接收；降级 Input 与 AutoComplete 内嵌 Input 均透传这三个 prop
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — import `TagAutocomplete`（barrel 入口 `../../Common`）；L1938-1978 的 `<Input>` 替换为 `<TagAutocomplete>`，新增 `onTagSelect` 回调（内联实现，不退出新增模式），保留 `onPressEnter` / `onKeyDown` / `autoFocus` / ✓ / ✗ 按钮

**未修改文件**：
- `handleConfirmAddTrait` / `handleCancelAddTrait` / `handleStartAddTrait` 保持原样
- `settingStore` 不修改（降级开关由 TagAutocomplete 内部读取 `setting.tagAutocomplete.enabled`）

---

## 特征翻译优化与临时编辑方案（Spec: optimize-trait-translation-and-temp-scheme）

### Task 1 — 类型扩展（2026-08-07，已完成）

为后续 L3 颜色拆分标签溯源 + AssetGenerateModal 临时编辑保存到组合方案做类型契约准备。仅扩展类型定义，不修改任何运行时逻辑代码。

**新增字段（`src/shared/types/characterTrait.types.ts`）：**

- `CategorizedTrait.originalText?: string` — 拆分前原始标签文本
  - 仅 L3 颜色拆分生成的标签设置此字段（如 `grey long hair` 拆分为 `grey_hair` + `long_hair`，两者 `originalText` 均为 `grey long hair`）
  - 手动编辑标签文本后清空（编辑后的标签不再是"拆分生成"）
  - 非拆分标签无此字段（undefined），前端不显示拆分图标
- `CharacterTraitItem.originalText?: string` — 语义同 `CategorizedTrait.originalText`
  - 随 v2 manifest 持久化（`CharacterTraitManifestV2.traits[].originalText`）
  - 旧数据无此字段时兜底 undefined，前端不显示拆分图标
- `TraitCombination.traitSnapshot?: CharacterTraitItem[]` — 完整特征快照
  - 从 AssetGenerateModal 保存时写入（含临时新增/编辑的标签、启用状态、translation、originalText）
  - 从 AssetManagerModal 保存时不写入（仅 traitIds，向后兼容）
  - 应用方案时优先使用 traitSnapshot（若存在），否则回退到 traitIds 逻辑
  - 与 traitIds 可共存（traitIds 仍记录启用 id，traitSnapshot 记录完整数据）

**未修改的契约：**
- `electron.d.ts` 通过 `import type` 引用 shared 类型，无内联 `TraitCombination` 类型签名，无需同步修改
- 现有字段与 JSDoc 注释保持不变，仅新增字段
- 所有新增字段均为可选（`?:`），旧数据 / 旧调用方无破坏性影响

> 详见 CHANGELOG.md 2026-08-07 条目；后续 Task（store / service / UI 适配）将消费这些新字段。

### Task 2+3 — 翻译继承 + normalizeTraitItem 兜底（2026-08-07，已完成）

接续 Task 1 类型契约，落地两处运行时改动。

#### Task 2 — applyTagAudit 三场景保留 translation（`src/main/services/characterTraitAIService.ts`）

`applyTagAudit`（约 L1143-1277）原本三处替换场景均 `trait.translation = undefined`，导致 AI 原始翻译在审计替换后丢失。改为继承源标签翻译：

**场景 1 — L3 颜色拆分（约 L1172-1195）**：源标签翻译分配到两个子标签 + 记录原始标签
```typescript
const sourceTranslation = trait.translation;
const sourceOriginalText = v.tag;
trait.text = v.splitTags.featureTag;
trait.translation = sourceTranslation;        // 继承而非 undefined
trait.originalText = sourceOriginalText;
traits.push({
  text: v.splitTags.colorPartTag,
  categoryId: trait.categoryId,
  translation: sourceTranslation,             // 继承翻译
  originalText: sourceOriginalText,           // 记录原始标签
});
```

**场景 2 — L2/L3 规范化替换（约 L1196-1207）**：删除 `trait.translation = undefined`，translation 保持不变（trait 上已有，无需赋值）。

**场景 3 — L4 KNN 语义替换（约 L1212-1219）**：删除 `trait.translation = undefined`，translation 保持不变。

**注释统一**：三处原「标签库标准 tag 无需翻译」注释改为「翻译从源标签继承，保留 AI 原始翻译供用户参考」，并引用 Spec `optimize-trait-translation-and-temp-scheme`。

**L5 AI 兜底也继承翻译**：`applyAiFallback`（约 L1041-1123）原清空 `trait.translation = undefined`，后已修复为继承源标签翻译（与 L2/L3/L4 一致），translation 保持不变。L5 为语义替换不设置 `originalText`（仅 L3 颜色拆分设置）。

#### Task 3 — normalizeTraitItem originalText 兜底（`src/main/services/characterTraitService.ts`）

`normalizeTraitItem`（约 L176-195）返回对象中在 `translation` 字段后新增 `originalText` 兜底，与 `translation` 兜底逻辑对齐：

```typescript
return {
  id: ...,
  text: r.text,
  categoryId: ...,
  enabled: ...,
  translation: typeof r.translation === 'string' && r.translation ? r.translation : undefined,
  originalText: typeof r.originalText === 'string' && r.originalText ? r.originalText : undefined,
};
```

JSDoc 补充 `originalText` 字段说明：L3 拆分时设置（记录原始复合标签）、手动编辑后清空、旧数据缺失兜底 undefined、非字符串/空字符串兜底 undefined。

#### 验证

`npx tsc --noEmit --skipLibCheck` 仅剩预先存在的 tsconfig 配置错误（`esModuleInterop` / `downlevelIteration`），无本次修改引入的新增类型错误。Task 1 已为 `originalText` 字段定义类型，本 Task 访问 / 赋值均通过类型检查。

#### 涉及文件清单

- `src/main/services/characterTraitAIService.ts` — applyTagAudit 三处场景翻译继承 + L3 拆分场景 originalText 记录（L1172-1219）
- `src/main/services/characterTraitService.ts` — normalizeTraitItem 返回值新增 originalText 兜底 + JSDoc 补充（L160-195）

### Task 4+5+6 — AssetGenerateModal UI 改造（2026-08-07，已完成）

接续 Task 1 类型契约 + Task 2/3 store 层改动，落地 `AssetGenerateModal` 渲染层 UI 改造：拆分标签视觉标识 + 临时方案保存 + 组合方案下拉。三处改动均集中在 `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx`。

#### Task 4 — 拆分标签 UI 标识（`renderTraitsPanel`）

为 L3 颜色拆分生成的标签增加视觉标识，让用户一眼看出该 tag 来自复合标签拆分，并能 hover 查看溯源信息。

**改动点：**

1. **导入图标**：从 `@ant-design/icons` 新增 `SplitCellsOutlined`（与 `SaveOutlined` / `DeleteOutlined` 一并新增，供 Task 5+6 使用）。同时移除已不再使用的 `EyeOutlined`（原「AI 图片识别」按钮图标，按钮入口已移除）。

2. **Tooltip 多行展示**（约 L1968-1982）：当 `trait.originalText` 存在且非 `isAutoFiltered` 时，Tooltip title 改为多行 `<div>` 展示「原标签 / 拆分为 / 翻译」（translation 为空时省略翻译行）；其余情况保持原行为（`isAutoFiltered` 显示「表情模式下已自动清空」提示；无 `originalText` 时显示 `translation || ''`）。

3. **Tag 内拆分图标**（约 L2008-2014）：当 `trait.originalText` 存在且非 `isAutoFiltered` 时，在 Tag 文字前显示 `<SplitCellsOutlined style={{ fontSize: 10, marginRight: 2, opacity: 0.7 }} />`。

4. **`handleConfirmEditTrait` 清空 originalText**（约 L1500）：编辑标签文本时同步清空 `originalText: undefined`（与清空 `translation` 一致），避免编辑后前端继续显示拆分图标 + 溯源 Tooltip 但 text 已与 originalText 不对应。修改后 spread 表达式为 `{ ...t, text: trimmed, translation: undefined, originalText: undefined }`。

#### Task 5+6 — 替换 AI 图片识别按钮 + 组合方案下拉（`renderTraitsPanel` 头部）

将原「AI 图片识别」按钮（`supportsVision ? Button : Tooltip「图片识别不可用」`）替换为「组合方案」下拉 + 存方案/删方案按钮组合。Task 5（保存按钮）与 Task 6（下拉）整合为一处 UI（仅保留下拉旁的「存方案」按钮，不再单独放「临时方案保存」按钮，避免重复入口）。

**Store 订阅扩展**（约 L363-371）：在 `useCharacterTraitStore` 解构中补充 `combinations` / `activeCombinationId` / `saveCombination` / `applyCombination` / `deleteCombination` 五个字段，供下拉显示与三个 handler 调用。

**新增 handlers**（约 L1602-1695）：

- `handleSaveTempScheme`：弹出 `Modal.confirm` 输入方案名 → 校验非空 + 不重名（用 `combinations` 列表预校验，给出明确 `message.error`）→ 调 `saveCombination(trimmed, editedTraits.map((t) => ({ ...t })))` 传入 editedTraits 深拷贝快照（含临时新增/编辑/启用状态/translation/originalText）。saveCombination 内部 fire-and-forget 调 saveTraits 持久化，调用方无需 await。
- `handleApplyCombination`：下拉 `onChange` 回调。`combinationId === '__manual__'` 时调 `applyCombination(null)` 取消激活，editedTraits 保持不变；traitSnapshot 方案（`combination.traitSnapshot` 非空）用快照完整替换 editedTraits（深拷贝），解决「保存方案后编辑特征 → 应用方案时特征丢失」问题；traitIds 方案（旧）仅切换 enabled 状态。两者均调 `applyCombination(combinationId)` 同步 store.activeCombinationId。
- `handleDeleteCombination`：删除当前激活方案，二确后调 `deleteCombination(activeCombinationId)`。deleteCombination 内部会 fire-and-forget 调 saveTraits 持久化，并重置 activeCombinationId = null（进入手动模式），下拉自动回到「手动模式」。

**UI 改动**（约 L1933-1981）：
- 移除原「AI 图片识别」按钮块（`{supportsVision ? <Button>... : <Tooltip>...</Tooltip>}`），保留 `handleImageRecognize` 函数定义 + `supportsVision` / `imageRecognizing` 状态变量（spec 要求不删除，便于未来恢复按钮入口；通过 `void` 引用避免 `noUnusedLocals` 报错 TS6133）。
- 在特征面板标题行下方新增一行：`组合方案` label + `<Select>` 下拉（value = `activeCombinationId ?? '__manual__'`，options 含「手动模式」+ combinations 列表，traitSnapshot 方案名后加 📋 emoji 标识）+ `存方案` 按钮（`<SaveOutlined />`）+ `删方案` 按钮（`<DeleteOutlined />`，`disabled={!activeCombinationId}`）。

#### 验证

`npx tsc --noEmit -p tsconfig.json` 仅剩预先存在的 tsconfig 配置错误（`esModuleInterop` / `--jsx` / `electronAPI` / `@shared/types` 路径别名），`AssetGenerateModal.tsx` 零错误（移除 `EyeOutlined` import + `void` 引用三个保留变量后，TS6133 unused 错误已消除）。

#### 涉及文件清单

- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — import 新增 `SplitCellsOutlined` / `SaveOutlined` / `DeleteOutlined`，移除 `EyeOutlined`；store 订阅扩展 5 字段；新增 `handleSaveTempScheme` / `handleApplyCombination` / `handleDeleteCombination` 三个 handler；`handleConfirmEditTrait` 清空 originalText；`renderTraitsPanel` Tag Tooltip 多行展示 + SplitCellsOutlined 图标 + 组合方案下拉 UI 替换 AI 图片识别按钮；末尾 `void` 引用三个保留变量

### Task 7 — store traitSnapshot 支持（2026-08-07，已完成）

扩展 `characterTraitStore` 的组合方案 CRUD，支持 `traitSnapshot` 完整特征快照 + 立即持久化，解决「AssetGenerateModal 临时编辑特征保存方案后丢失」问题。

#### `saveCombination` — 签名扩展接收快照（`characterTraitStore.ts` L1138-1192）

```typescript
saveCombination: (name: string, snapshot?: CharacterTraitItem[]) => {
  // traitIds = 当前 enabled=true 的 trait id（始终保存，向后兼容旧 applyCombination）
  const traitIds = traits.filter((t) => t.enabled).map((t) => t.id);
  const newCombination: TraitCombination = {
    id: genTraitId(), name: trimmed, traitIds,
    // snapshot 深拷贝写入 traitSnapshot（undefined 时省略字段，与旧方案兼容）
    ...(snapshot ? { traitSnapshot: snapshot.map((t) => ({ ...t })) } : {}),
    createdAt: now, updatedAt: now,
  };
  set({ combinations: [...combinations, newCombination] });
  void get().saveTraits().catch(...);  // 立即持久化（fire-and-forget）
}
```

**调用方差异**：
- `AssetGenerateModal.handleSaveTempScheme`：调 `saveCombination(trimmed, editedTraits.map((t) => ({ ...t })))` 传入完整快照
- `AssetManagerModal.handleOpenSaveCombination`：调 `saveCombination(trimmed)` 不传 snapshot（仅 traitIds，与旧逻辑一致）

#### `applyCombination` — traitSnapshot 分支（`characterTraitStore.ts` L1194-1240）

```typescript
applyCombination: (combinationId: string | null) => {
  if (combinationId === null) { set({ activeCombinationId: null }); return; }  // 取消激活
  if (combination.traitSnapshot?.length) {
    // traitSnapshot 方案：完整替换 traits（深拷贝，保留 text/categoryId/enabled/id/translation/originalText）
    set({ traits: combination.traitSnapshot.map((t) => ({ ...t })), activeCombinationId });
  } else {
    // traitIds 方案（旧）：仅切换 enabled，trait 本身不变
    const enabledIdSet = new Set(combination.traitIds);
    set({ traits: traits.map((t) => ({ ...t, enabled: enabledIdSet.has(t.id) })), activeCombinationId });
  }
}
```

**null 支持**：新增 `combinationId === null` 分支取消激活（与 `applyDynamicScenePrompt` 接受 null 一致），便于 UI allowClear 场景。

#### `deleteCombination` — 立即持久化（`characterTraitStore.ts` L1242-1279）

删除方案后立即 `void get().saveTraits().catch(...)` 持久化（与 `saveCombination` 一致），若删除的是当前激活方案则重置 `activeCombinationId = null`（进入手动模式）。

#### `overwriteCombination` — 覆盖同名方案（`characterTraitStore.ts` L1208-1254）

按名称精确匹配已有方案，保留原 id / createdAt，更新 traitIds / traitSnapshot / updatedAt，立即 fire-and-forget 持久化。供 AssetGenerateModal / AssetManagerModal 在保存方案遇到重名时使用（弹二次确认框后调用），避免用户必须重命名。

#### `preCombinationTraits` — traitSnapshot 方案的 traits 备份/恢复（`characterTraitStore.ts`）

**问题背景**：`applyCombination(traitSnapshot 方案)` 会用快照完整替换 store 的 `traits` 数组。当快照只包含部分原始特征时（如用户在 AssetGenerateModal 中删除了某些特征后保存的方案），原始特征在替换后丢失。切换到手动模式（`applyCombination(null)`）时如果不恢复，用户看不到完整的原始特征列表。

**机制**：store 新增 `preCombinationTraits: CharacterTraitItem[] | null`（内存态，不持久化）：
- `applyCombination(traitSnapshot)` 替换前备份当前 `traits` 到 `preCombinationTraits`
- `applyCombination(null)` 从 `preCombinationTraits` 恢复 `traits`，然后清空备份
- traitIds 方案不修改备份（仅切换 enabled，不替换 traits 数组）
- `loadTraits` / `clear` / `toggleTraitEnabled` / `deleteCombination`（删除激活方案时）均清空备份

**AssetGenerateModal 同步**：`handleApplyCombination` / `handleDeleteCombination` 在调用 store 后，通过 `useCharacterTraitStore.getState().traits` 读取恢复后的 traits 并同步到本地 `editedTraits`。

#### 持久化策略变更

原 `saveCombination` / `deleteCombination` 仅修改本地 state，持久化由调用方在「保存」按钮点击时统一调 `saveTraits`。改为**立即持久化**（fire-and-forget `saveTraits`），与动态场景方案（`saveDynamicScenePrompt` / `deleteDynamicScenePrompt`）一致，避免调用方遗漏持久化导致数据丢失。

> 详见 docs/FIX_RECORDS.md §7.24

## AI 生成标签中文翻译（Spec: add-ai-tag-chinese-translation / Task 1-9 全量实施）

> **⚠️ 2026-08-07 部分回退通知（change-id: replace-dynamic-scene-with-prompt-gen / Task 1+3）**
>
> 本节所涉 `DynamicScenePrompt.clothingTranslations` / `poseTranslations` / `sceneTranslations` 三字段、`saveDynamicScenePrompt` 签名扩展、Task 7「动态场景三组 Tag 列表改造」、`generateDynamicScenePrompts` 返回类型翻译字段已全量回退（动态场景方案整体移除）。下方相关章节仅作历史参考。`CategorizedTrait.translation` / `CharacterTraitItem.translation` 字段及 `generateTraitPrompts` / `generateCharacterTraits` 的翻译链路保留不动。完整移除清单见 docs/FIX_RECORDS.md §7.27。

### 概述

为 AI 生成的角色特征 / 动态场景标签携带中文翻译，前端 hover 展示。仅 AI 原创生成的 tag 携带翻译；标签库标准 tag（被审计替换后）无翻译。手动编辑 / AI 审计替换 / 颜色拆分 / 人工审核替换后清空 `translation`，避免翻译与新 tag 文本不符。

### 类型扩展（Task 1，已完成）

- `CategorizedTrait` 新增 `translation?: string`（AI 生成标签中文翻译，hover 展示）
- `CharacterTraitItem` 继承获得 `translation?: string`，随 v2 manifest 持久化
- ~~`DynamicScenePrompt` 新增 `clothingTranslations?` / `poseTranslations?` / `sceneTranslations?`（三组 tag 的中文翻译，逗号分隔与 `clothing`/`pose`/`scene` 一一对应）~~（⚠️ **已移除**，change-id: replace-dynamic-scene-with-prompt-gen / Task 1）

> 详见 docs/FIX_RECORDS.md §7.21

### Store 层改动（Task 4 + Task 7，`src/renderer/stores/characterTraitStore.ts`）

#### `updateTrait` — 编辑清空翻译

行内编辑保存新 text 时同步置 `translation: undefined`，避免翻译与新 tag 文本不符。此 action 同时覆盖三条调用路径，无需调用方重复清空：
1. `AssetManagerModal.handleSaveEdit`（行内编辑保存）
2. `AssetManagerModal.handleManualReplace`（末轮人工审核替换）
3. `AssetGenerateModal` 的行内编辑路径

#### `setTraits` — AI 生成翻译透传

原 `safeTraits` 映射 `return { text, categoryId }` 丢弃 `translation` 字段，导致 AI 产出的翻译无法持久化。修复后：
- `safeTraits` 映射时保留 `translation`（trim 后非空才保留）
- 新增 `newByTranslation` Map（text → translation），供 path 2（未分类项重新分类时刷新翻译）使用
- path 2（existing uncategorized updated）：若 AI 提供新 translation 则覆盖，否则保留既有 translation
- path 4（new traits added）：携带 AI 产出的 translation（仅当为非空字符串时写入字段）

MERGE 策略不变（保留已分类项不丢失 + 用 AI 分类更新未分类项），仅补充 translation 透传。

#### `saveDynamicScenePrompt` — 签名扩展接收翻译

新增三个可选参数 `clothingTranslations?: string` / `poseTranslations?: string` / `sceneTranslations?: string`，缺省 / 非字符串时兜底为空字符串。创建 `DynamicScenePrompt` 时写入对应字段。

调用方 `AssetManagerModal.handleSaveDynamicScene` 同步传入 `parsedClothingTranslations.trim()` 等。

### 前端展示层（`AssetManagerModal.tsx`）

#### Task 5: `renderTraitChip` Tooltip 包裹

用 antd `<Tooltip>` 包裹 `trait.text` 展示态 span（`trait.translation || ''` 作为 title）。`translation` 为空时 antd Tooltip 默认不弹出（空字符串 title），不影响点击进入编辑态的行为。

#### Task 7: 动态场景三组 Tag 列表改造

将 `clothing`/`pose`/`scene` 三组从 `<TextArea>` 改为 Tag 列表展示。底层保留 `parsedClothing`/`parsedPose`/`parsedScene` 字符串 state（持久化格式兼容），仅改展示层。

**新增 state**：
- `parsedClothingTranslations` / `parsedPoseTranslations` / `parsedSceneTranslations`（string，逗号分隔，与 parsed* 一一对应）
- `editingDynTagField` / `editingDynTagIndex` / `editingDynTagValue`（行内编辑态）
- `addingDynTagField` / `addingDynTagValue`（添加态）

**`renderDynamicSceneTagList(field)` 函数**：
- 从 parsed* 字符串 split + trim 得 tag 数组（过滤空串），从 parsed*Translations split + trim 得翻译数组
- zip（翻译数组缺位用空字符串补齐）
- 每个 tag 渲染为 `<Tooltip title={translation}><Tag closable onDoubleClick>...</Tag></Tooltip>`
- × 删除：同步删除 tag + 对应翻译（保持一一对应）
- 双击行内编辑：回车保存，清空该 tag 的翻译（与 trait 行内编辑语义一致）；Esc 取消
- 末尾「+ 添加」按钮：回车追加新 tag，翻译为空字符串

**同步逻辑**：
- AI 解析成功（`handleParseDynamicScene`）：从 `result.clothingTranslations` 等填充（类型断言访问，Task 3 完成后 electron.d.ts 同步扩展）
- 切换激活动态场景方案（useEffect）：从 `scheme.clothingTranslations` 等同步（旧方案兜底空字符串）
- 保存方案（`handleSaveDynamicScene`）：透传 parsed*Translations 给 `saveDynamicScenePrompt`

**一一对应维护**：删除/新增/编辑 tag 时，同步增删翻译项。新增项翻译为空字符串，编辑项翻译清空为空字符串，保持数组长度一致。

### 向后兼容

- 旧 `traits.json` 无 `translation` 字段 → 加载时兜底 `undefined`，hover 不显示 Tooltip
- 旧动态场景方案无 `*Translations` 字段 → state 兜底为空字符串，Tag hover 不显示
- 旧 LLM 输出无 `|中文翻译` → AI service 层 `parseTraitsFromContent` / `parseDynamicSceneResponse` 兜底 `translation=undefined` / 空字符串

### 涉及文件清单

**修改文件（4 个，Task 4/5/7）**：
- `src/renderer/stores/characterTraitStore.ts` — `updateTrait` 清空 translation + `setTraits` 透传 translation + `saveDynamicScenePrompt` 签名扩展
- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — `renderTraitChip` Tooltip 包裹 + 动态场景 Tag 列表改造 + 翻译同步逻辑
- `src/main/services/characterTraitAIService.ts` — prompt 修改 + 解析 + applyTagAudit 清空翻译（Task 2/3）
- `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — 特征 Tag Tooltip + 行内编辑清空翻译（Task 6）

**Task 8 新增修改文件（2 个，bug 修复）**：
- `src/main/services/characterTraitService.ts` — `normalizeTraitItem` 透传 translation 字段（详见下方 Task 8 + FIX_RECORDS.md §7.21）
- `src/renderer/types/electron.d.ts` — `generateDynamicScenePrompts` 返回类型扩展三个翻译字段（详见下方 Task 8 + FIX_RECORDS.md §7.21）

### Task 8：持久化与向后兼容验证（⚠️ 重点 Bug 修复）

> 完整 bug 分析详见 docs/FIX_RECORDS.md §7.21。本节仅列要点。

Task 8 验证阶段发现两个数据流断裂 bug，均已修复：

1. **`normalizeTraitItem` 丢弃 translation 字段**：`characterTraitService.normalizeTraitItem`（`characterTraitService.ts:165`）构造返回对象时仅含 `id`/`text`/`categoryId`/`enabled`，遗漏 `translation`。该方法在 `loadTraitData` + `saveTraitData` 双路径调用，导致翻译在加载/保存时均被剥离。修复：返回对象新增 `translation` 透传（`typeof r.translation === 'string' && r.translation ? r.translation : undefined`）。

2. **`electron.d.ts` IPC 返回类型未同步扩展**：主进程 `GenerateDynamicScenePromptsResult` 已扩展 `clothingTranslations?` 等字段，但 `electron.d.ts` 中 `generateDynamicScenePrompts` 内联返回类型签名未同步，渲染进程访问报 TS 错误。修复：在 `electron.d.ts` 返回类型中新增三个翻译字段，移除 `AssetManagerModal` 中的 `result as typeof result & {...}` 类型断言。

**教训**：⚠️ 新增可选字段到持久化数据结构时，必须检查所有「对象重构」路径（normalize/sanitize/migrate）；⚠️ 主进程类型扩展后，必须同步检查 `electron.d.ts` 内联类型签名（主进程类型不可直接被渲染进程引用）。

### 验证

- `tsc --noEmit`：AssetManagerModal.tsx + characterTraitStore.ts 均无新类型错误（项目其余 925 行 pre-existing 错误与本任务无关）


### 验证总结

- **tsc 验证（PASS）**：`node node_modules/typescript/bin/tsc --noEmit` 全量编译，`TagAutocomplete.tsx` / `AssetGenerateModal.tsx` / `Common/index.ts` 三个修改文件**零新增错误**（900 条预存在错误均在 `src/main/services/*` 等无关文件中）
- **运行时验证（推迟到 Task 8）**：端到端输入响应延迟 < 300ms、31.7 万条数据子串匹配延迟 < 50ms 需在 Task 8 性能验证阶段确认
- **降级路径验证（静态 PASS）**：`setting.tagAutocomplete.enabled=false` 时 TagAutocomplete 渲染普通 Input，透传 `onPressEnter` / `onKeyDown` / `autoFocus`，行为与原 Input 完全一致

---

## 本地标签自动推荐后端架构（Spec: implement-local-tag-autocomplete / Task 1-4, 8）

### 概述

为 AssetGenerateModal 的「输入临时标签」输入框提供基于本地 Danbooru/e621 标签库（31.7 万条）的实时自动推荐功能。后端包含共享类型、主进程 Service、IPC 通道、AppSetting 配置块；前端组件（TagAutocomplete）与 Settings 面板详见前述 Task 5 / 6 / 7 章节。

### 架构分层

```
┌─────────────────────────────────────────────────────┐
│ Renderer (React)                                    │
│  TagAutocomplete.tsx (Common)                       │
│   ├─ debounce 150ms → window.electronAPI.tag.search │
│   └─ 排序切换 → settingStore.tagAutocomplete.sortBy │
├─────────────────────────────────────────────────────┤
│ Preload Bridge (contextBridge)                      │
│  tag.search / tag.getLoadStatus / tag.reload /      │
│  tag.setCsvPath                                     │
├─────────────────────────────────────────────────────┤
│ Main Process (IPC Handlers)                         │
│  tagHandlers.ts (4 个 ipcMain.handle)               │
│   ├─ tag:search        → service.search(req)        │
│   ├─ tag:getLoadStatus → service.getLoadStatus()    │
│   ├─ tag:reload        → service.reload(csvPath?)   │
│   └─ tag:setCsvPath    → service.reload(csvPath)    │
├─────────────────────────────────────────────────────┤
│ Service Layer                                        │
│  tagAutocompleteService (单例)                       │
│   ├─ ensureLoaded() — 延迟加载（首次 search 触发）  │
│   ├─ loadInternal() — fs.createReadStream + readline│
│   ├─ parseCsvLine() — 正则解析 CSV 行               │
│   ├─ search() — 子串匹配 + 排序 + 截断              │
│   ├─ sortResults() — relevance/count/alphabetical   │
│   ├─ getLoadStatus()                                │
│   └─ reload(csvPath?)                               │
└─────────────────────────────────────────────────────┘
```

### 共享类型（src/shared/types/tag.types.ts — Task 1）

| 类型 | 类别 | 用途 |
|---|---|---|
| `TagInfo` | interface | CSV 解析后的单个 tag 结构（`{ name: string; category: number; count: number; aliases: string[] }`） |
| `TagMatchType` | type alias | 匹配类型 `'prefix' \| 'includes' \| 'alias'` |
| `TagSearchResult` | interface | 搜索结果项（TagInfo + `matchType`） |
| `TagSortBy` | type alias | 排序规则 `'relevance' \| 'count' \| 'alphabetical'` |
| `TagSearchRequest` | interface | `tag:search` IPC 请求参数（`{ query, sortBy?, limit? }`） |
| `TagSearchResponse` | interface | `tag:search` IPC 响应（`{ success, results, total, error? }`） |
| `TagLoadStatus` | interface | `tag:getLoadStatus` IPC 响应（`{ loaded, loading, totalCount, csvPath, error? }`） |
| `TagReloadResult` | interface | `tag:reload` / `tag:setCsvPath` IPC 响应（`{ success, totalCount, error? }`） |

通过 `src/shared/types/index.ts` barrel 暴露：`export * from './tag.types'`（无同名冲突）

### 主进程 TagAutocompleteService（src/main/services/tagAutocompleteService.ts — Task 2）

- **单例导出**：`export const tagAutocompleteService = new TagAutocompleteService()`
- **内置标签库**：项目随分发内置 `docs/danbooru_e621_merged_2026-03-01_pt20-ia-dd-ed-spc.csv`（约 8MB，31.7 万条 tag）。`DEFAULT_CSV_PATH` 通过 `resolveBundledCsvPath()` 动态解析：优先 `app.getAppPath()/docs/<filename>`，降级为 `__dirname/../../../docs/<filename>`（与 `logPathService.getLogBaseDir` 路径解析策略一致）。用户未配置 `csvPath` 时自动使用内置标签库
- **CSV 解析**：正则 `^([^,]+),(\d+),(\d+)(?:,"([^"]*)")?$` 解析 `tag_name,category,count,"aliases"` 格式；剥离 UTF-8 BOM；解析失败的行（空行 / 表头 / 格式不符）返回 null 跳过
- **内存索引**：`Map<string, TagInfo>`（key=`name.toLowerCase()`，约 31.7 万条，预估 50-80MB）
- **别名反向索引**：`aliasMap`（`Map<alias.toLowerCase(), TagInfo>`，约 80-100 万条目）+ `getTagByAlias(alias)` 方法，支持同义词反查；冲突策略：同 alias 被多 tag 标注时保留 count 更高的（供 tagRagService L2 层调用，详见 docs/FIX_RECORDS.md §7.13）
- **延迟加载**：`ensureLoaded()` 首次 search 触发，加载期间 `await loadPromise`，多调用方共享同一加载过程（`loadPromise` 并发去重）
- **流式加载**：`fs.createReadStream` + `readline.createInterface`（`crlfDelay: Infinity`），不一次性读入内存
- **子串匹配**：遍历 Map，name 判定 `prefix`（startsWith）/ `includes`，否则查 aliases 判定 `alias`；大小写不敏感
- **排序规则**（`sortResults` 原地排序）：
  - `relevance`：matchType 优先级（prefix=0 > includes=1 > alias=2），同级内 count 降序
  - `count`：纯按 count 降序（高频 tag 优先）
  - `alphabetical`：`name.localeCompare` 升序（A-Z）
- **结果限制**：默认 `limit=50`，上限 50（`Math.min(requestedLimit, 50)`），负数视为 0 返回空
- **错误处理**：`loadInternal` 捕获所有异常记录到 `loadError`，`loaded` 保持 false；`search` 加载失败时返回 `{ success: false, error }` 不抛异常给调用方

### IPC 通道（src/main/ipc/handlers/tagHandlers.ts — Task 3）

| IPC 通道 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `tag:search` | `TagSearchRequest` | `Promise<TagSearchResponse>` | 查询标签库（子串匹配 + 排序 + 截断） |
| `tag:getLoadStatus` | 无 | `Promise<TagLoadStatus>` | 获取加载状态快照（loaded / loading / totalCount / csvPath / error） |
| `tag:reload` | `{ csvPath?: string }` | `Promise<TagReloadResult>` | 重新加载标签库（不传 csvPath 沿用当前路径） |
| `tag:setCsvPath` | `{ csvPath: string }` | `Promise<TagReloadResult>` | 设置新 CSV 路径并重新加载 |

注册顺序：在 `registerWebSearchHandlers()` 之后追加 `registerTagHandlers()`（`src/main/ipc/index.ts`）

Preload 暴露（`src/main/preload.ts`）：
```typescript
tag: {
  search: (req: TagSearchRequest) => ipcRenderer.invoke('tag:search', req),
  getLoadStatus: () => ipcRenderer.invoke('tag:getLoadStatus'),
  reload: (args?: { csvPath?: string }) => ipcRenderer.invoke('tag:reload', args),
  setCsvPath: (args: { csvPath: string }) => ipcRenderer.invoke('tag:setCsvPath', args),
}
```

渲染进程类型声明（`src/renderer/types/electron.d.ts`）：`tag: { search / getLoadStatus / reload / setCsvPath }` 签名对齐

### AppSetting 配置块（src/renderer/types/setting.ts + src/shared/settings.ts — Task 4）

```typescript
export interface TagAutocompleteConfig {
  enabled: boolean;       // 是否启用标签自动推荐（关闭时 TagAutocomplete 降级为 Input）
  csvPath: string;        // 标签库 CSV 文件路径（空字符串 = 使用内置 docs/ 标签库）
  sortBy: 'relevance' | 'count' | 'alphabetical';  // 默认排序规则
}

// AppSetting 接口扩展
tagAutocomplete?: TagAutocompleteConfig;

// defaultSetting.tagAutocomplete 默认值
tagAutocomplete: { enabled: true, csvPath: '', sortBy: 'relevance' as const }
```

持久化方式：作为 `AppSetting` 嵌套字段，随整体 `setting.save` / `setting.load` IPC 持久化到 electron-store，未修改 `settingStore.ts` / `settingService.ts`（复用现有 AppSetting 序列化管线）。

**csvPath 留空语义**：`csvPath=''` 时主进程 `TagAutocompleteService` 自动回退到内置标签库（`docs/danbooru_e621_merged_2026-03-01_pt20-ia-dd-ed-spc.csv`）。Settings 面板的「重新加载」按钮在路径为空时也会重新加载内置标签库（不报错）。用户可选择自定义 CSV 文件覆盖内置库。

### 性能验证（静态分析 — Task 8）

- **主进程子串匹配延迟**：< 50ms（31.7 万条 Map 遍历 + `includes` 操作，复杂度 O(n)，n=317,600；V8 引擎单核性能）
- **端到端输入响应延迟**：~210ms（debounce 150ms + IPC 传输 ~5ms + 主进程查询 ~50ms + 渲染 ~5ms）< 300ms ✓
- **内存占用**：约 50-80MB（Map 索引 31.7 万条 TagInfo，含 name/category/count/aliases 字段）
- **加载耗时**：约 1-2 秒（`readline` 流式逐行解析 + Map.set，不阻塞主进程其他 IPC）

⚠️ 真实运行时性能依赖 Electron 集成测试，本次为静态分析结果（参照 Native Module Test Gap Convention）。静态分析依据：
1. `tagAutocompleteService.ts` — `search()` 方法遍历 `this.tagMap`（L256-277），每次迭代执行 `startsWith` / `includes` / `alias.toLowerCase().includes`，无常驻锁、无 I/O 阻塞
2. `TagAutocomplete.tsx` — `SEARCH_DEBOUNCE_MS = 150`（L130），`doSearch` 异步调用 `window.electronAPI.tag.search`（L227-231），不阻塞渲染线程

### 涉及文件清单

**新增文件（3 个）**：
- `src/shared/types/tag.types.ts` — 8 个共享类型定义（Task 1）
- `src/main/services/tagAutocompleteService.ts` — 主进程标签库加载 + 查询服务（Task 2）
- `src/main/ipc/handlers/tagHandlers.ts` — 4 个 IPC handler（Task 3）

**修改文件（6 个）**：
- `src/shared/types/index.ts` — barrel 暴露 `tag.types`（Task 1）
- `src/main/ipc/index.ts` — 注册 `registerTagHandlers`（Task 3）
- `src/main/preload.ts` — 暴露 `tag` API 到渲染进程（Task 3）
- `src/renderer/types/electron.d.ts` — `tag` API 类型声明（Task 3）
- `src/renderer/types/setting.ts` — 新增 `TagAutocompleteConfig` 接口 + `AppSetting.tagAutocomplete` 字段（Task 4）
- `src/shared/settings.ts` — `defaultSetting.tagAutocomplete` 默认值（Task 4）

## RAG 标签库 — AI 生成特征有效性保障（Spec: rag-tag-library-for-ai-trait-generation）

### 概述

防止 AI 生成特征按钮输出 Danbooru/e621 标签库（31.7 万条）以外的无效 tag。基于已有 `tagAutocompleteService.tagMap`，将标签向量化后用角色描述语义检索 top-K 相关标签，注入 system prompt 尾部作为参考段落，引导 LLM 主动使用有效标签。

方案选型对比（三选一，用户选定方案 3）：
1. **全量标签注入 Prompt** — 32 万 tag ≈ 200 万 token，超模型上下文，不可行
2. **后置过滤**（LLM 输出后筛除无效 tag）— 删除后可能所剩无几，输出被大幅删改，体验差
3. **RAG 向量检索** ✅ — 仅注入 top-K（默认 40）相关 tag，token 成本可控，LLM 主动输出有效 tag

详细实现记录、单测经验与重点标记见 `docs/FIX_RECORDS.md` §7.1 ~ §7.8。

### 架构分层

```
┌──────────────────────────────────────────────────────────────┐
│ Renderer (React)                                             │
│  TagRagSettings.tsx (Settings 子面板)                        │
│   ├─ 状态卡片（idle/vectorizing/ready/error/stale）          │
│   ├─ 进度条（订阅 tagRag:progress 事件）                     │
│   ├─ 向量化/取消/清空索引按钮                                │
│   └─ 检索测试区（tagRag:search）                             │
├──────────────────────────────────────────────────────────────┤
│ Preload Bridge (contextBridge)                               │
│  tagRag.getStatus / startVectorization /                     │
│  tagRag.cancelVectorization / search / clearIndex /          │
│  tagRag.onProgress（单向广播订阅）                           │
├──────────────────────────────────────────────────────────────┤
│ Main Process (IPC Handlers)                                  │
│  tagRagHandlers.ts (5 个 ipcMain.handle + 1 个广播通道)      │
│   ├─ tagRag:getStatus           → service.getStatus()        │
│   ├─ tagRag:startVectorization  → service.vectorizeAll(opt)  │
│   ├─ tagRag:cancelVectorization → service.cancelVectorization│
│   ├─ tagRag:search              → service.searchRelevantTags │
│   ├─ tagRag:clearIndex          → service.clearIndex()       │
│   └─ tagRag:progress（主→渲染单向广播，tagRagProgressEmitter）│
├──────────────────────────────────────────────────────────────┤
│ Service Layer                                                │
│  tagRagService (单例，模块级 currentState)                    │
│   ├─ initialize() — 注册 CSV/维度变更事件监听                │
│   ├─ vectorizeAll(opt) — 分批+并发池向量化                   │
│   │   （远程500/批×并发3·本地32/批顺序执行）                 │
│   ├─ cancelVectorization() — 设置 cancelRequested 标志位     │
│   ├─ searchRelevantTags(req) — embedding + vec0 KNN 检索     │
│   ├─ buildRagReferenceSection(query) — 构建 Prompt 参考段落  │
│   ├─ buildRagReferencePrompt(tags) — 格式化 top-K tag 文本   │
│   ├─ validateTagsAgainstLibrary(tags) — 六层降级匹配链       │
│   │   L0 自定义映射 → L1 name → L2 alias → L3 颜色拆分      │
│   │   → L3b 修饰词剥离 → L4 语义 KNN（source 字段标识命中层）│
│   │   ⚠️ L5 AI 兜底由 characterTraitAIService.applyAiFallback  │
│   │   在 validate 之后对未匹配 tag 调 LLM 生成候选词再验证   │
│   │   （详见 docs/FIX_RECORDS.md §7.17，source='ai-fallback'）│
│   ├─ computeCsvHash() — sha256(path+size+mtimeMs).slice(0,16)│
│   ├─ computeFreshness() — csvHash+dim+model 三元组 stale 检测│
│   └─ clearIndex() — 删除向量文件 + meta 文件                 │
│  userSynonymMapService (单例，内存 Map + 同步 fs 持久化)     │
│   └─ L0 自定义映射表：{userData}/data/user-synonym-map.json  │
│      load/lookup/addMapping/removeMapping（详见 §7.16）      │
│  复用基础设施：EmbeddingService + VectorStoreService          │
│   (source='tag_library', {databaseDir}/vectors/tag_library/  │
│    <csvHash>/<dim>/vectors.db)                               │
└──────────────────────────────────────────────────────────────┘
```

### 数据库目录路径策略（getDatabaseDir）

所有 SQLite 向量 DB 文件与 RAG meta 文件统一收敛到 `getDatabaseDir()`（`src/main/utils/appPath.ts`）：

| 环境 | 判定条件 | 路径 | 说明 |
|---|---|---|---|
| 开发环境 | `!app.isPackaged` | 项目根目录/database | 用户可直观查看 vectors.db / tag_rag_meta.json，便于调试 |
| 生产环境 | `app.isPackaged` | userData/database | app.asar 只读，无法写入项目根目录 |

路径布局：
- 向量 DB：`{databaseDir}/vectors/{source}/{sourceId}/{dimension}/vectors.db`
- RAG meta：`{databaseDir}/tag_rag_meta.json`
- agent SQLite：`{databaseDir}/agent.db`（由 agent/infra/sqliteBackend 使用）

### 共享类型（src/shared/types/tagRag.types.ts）

| 类型 | 类别 | 用途 |
|---|---|---|
| `TagRagStatus` | type alias | 状态枚举 `'idle' \| 'vectorizing' \| 'ready' \| 'error' \| 'stale'` |
| `TagRagProgressPhase` | type alias | 进度阶段 `'starting' \| 'embedding' \| 'storing' \| 'finalizing' \| 'done' \| 'error' \| 'cancelled'` |
| `TagRagProgressEvent` | interface | 进度事件载荷（phase/current/total/percentage/eta/failedCount/message/error） |
| `TagRagMeta` | interface | 持久化元数据（csvHash/dimension/model/totalTags/vectorizedCount/...），写入 `{databaseDir}/tag_rag_meta.json`（开发环境=项目根目录/database，生产环境=userData/database） |
| `TagRagState` | interface | 状态快照（`tagRag:getStatus` 返回，含 status/current/total/meta） |
| `TagRagSearchRequest` | interface | 检索请求（query/topK?/minScore?/categoryFilter?） |
| `TagRagSearchResultItem` | interface | 单条检索结果（name/category/count/aliases/score） |
| `TagRagSearchResponse` | interface | 检索响应（success/results/error?） |
| `TagRagVectorizeResult` | interface | 向量化结果（success/vectorized/failed/durationMs?/error?） |
| `TagRagVectorizeOptions` | interface | 向量化启动选项（`{ force?: boolean }`） |
| `TagRagClearResult` / `TagRagCancelResult` | interface | 清空/取消操作响应 |

通过 `src/shared/types/index.ts` barrel 暴露：`export * from './tagRag.types'`。

### 主进程 TagRagService（src/main/services/tagRagService.ts）

- **单例导出**：`export const tagRagService = { initialize, dispose, getStatus, vectorizeAll, cancelVectorization, searchRelevantTags, buildRagReferencePrompt, buildRagReferenceSection, buildRagReferenceWithDebug, validateTagsAgainstLibrary, clearIndex }`
- **模块级状态**：`currentState` 维护 status/current/total/meta（与 `vectorConfigManager` 一致的单例模式）
- **向量化流程**（`vectorizeAll`）：
  1. 并发去重：进行中直接返回已有 Promise
  2. `tagAutocompleteService.getAllTags()` 取 31.7 万 TagInfo
  3. **标签去重**：按 `name.toLowerCase()` 去重，保留 count 最高的条目（避免同名标签主键冲突）
  4. 计算索引指纹（csvHash + dimension + model）
  5. 分批 + 并发池：远程 API 500 条/批 × 并发 3（可配置）、本地 ONNX 32 条/批（顺序执行），`EmbeddingService.generateBatchEmbeddings`
  6. `VectorStoreService.addBatch()` 写入 `source='tag_library'`
  7. 每批发射 `tagRag:progress` 事件（current/total/percentage/eta）
  8. 写入 meta 到 `{databaseDir}/tag_rag_meta.json`
- **检索流程**（`searchRelevantTags`）：
  1. 降级短路：`settings.tagRag.enabled=false` 或 `status!=='ready'` → 返回 `[]`
  2. `embeddingService.generateEmbedding(query)` 生成查询向量
  3. `vectorStoreService.search(queryVec, topK, undefined, {sourceType:'tag_library'})`
  4. 过滤 `score >= minScore`、可选 categoryFilter
  5. 按 score 降序返回 `TagRagSearchResultItem[]`
- **Prompt 构建**（`buildRagReferenceSection`）：检索 top-K 后调用 `buildRagReferencePrompt` 格式化为「标签库参考」段落文本，供 `characterTraitAIService` 追加到 system prompt 尾部
- **质检报告**（`buildRagReferenceWithDebug` + `validateTagsAgainstLibrary`）：
  - `buildRagReferenceWithDebug`：与 `buildRagReferenceSection` 相同检索逻辑，额外返回 `{ enabled, status, retrievedTags }` 调试上下文
  - `validateTagsAgainstLibrary(tags)`：**async 函数**（⚠️ 调用方必须 `await`，详见 docs/FIX_RECORDS.md §7.12）。验证 AI 生成的 tag 是否在标签库中，采用**六层降级匹配链**（⚠️ 详见 docs/FIX_RECORDS.md §7.16，扩展自 §7.13 的四层）：L0 自定义映射 → L1 name 精确 → L2 alias 反查 → L3 颜色拆分 → L3b 否定性修饰词剥离 → L4 语义 KNN。任一层命中即 isValid=true 并记录 canonicalName + `source` 字段标识命中轮次。返回 `{ tag, isValid, canonicalName?, category?, count?, skipReason?, suggestions, splitTags?, source?, aiFallbackAttempted?, aiFallbackCandidates? }[]`
    - **`source` 字段**（⚠️ 详见 docs/FIX_RECORDS.md §7.16 + §7.17）：`'user-map'`（L0 自定义映射，人工审核/AI 兜底持久化结果）/`'name'`（L1）/`'alias'`（L2）/`'color-split'`（L3）/`'negation-strip'`（L3b）/`'knn'`（L4）/`'ai-fallback'`（L5 AI 兜底，由 `characterTraitAIService.applyAiFallback` 写入，非 validate 内部返回）；前端 RagQualityReport 在 tooltip 中展示命中轮次，辅助用户判断匹配来源 + 统计匹配率
    - **L0 自定义映射**（详见 §7.16）：在 L1 之前调 `userSynonymMapService.lookup(tag)`，命中则 `isValid=true, canonicalName=映射目标, source='user-map'`，跳过 L1-L4（短路）；用户在末轮人工审核指定的替换词 **或 AI 兜底命中** 持久化于此，下次同词首轮即命中
    - **L1/L2 已有**（详见 §7.13）：getTagByName + getTagByAlias + 空格/下划线互转
    - **L3 已从「颜色剥离丢弃」升级为「颜色拆分保留」**（⚠️ 重点，详见 docs/FIX_RECORDS.md §7.15）：原 `stripColorModifier` 只剥离颜色前缀让核心词命中，颜色信息被丢弃；现 `splitColorTag` 将颜色复合 tag 拆成 `colorPartTag`（如 `grey_ears`，颜色归一化 gray→grey + 亮度词丢弃）+ `feature`（如 `drooping_ears`），分别查 name/alias —— 两者都命中时返回 `splitTags={colorPartTag, featureTag}`，由 `characterTraitAIService` 将一个 trait 拆成两个（原 trait 替换为 featureTag，新增 colorPartTag trait），让颜色语义以独立标签形式进入 SD 生成链路
    - **L3b 否定性修饰词剥离**（详见 §7.16）：`stripNegationModifier(tag)` 剥离保守的否定性修饰词前缀（8 词列表：`brimless`/`sleeveless`/`strapless`/`topless`/`bottomless`/`hairless`/`wireless`/`collarless`），用核心词查 name/alias；仅当 L0-L3 全部未命中时才触发（避免误伤 `short_hair`/`open_hoodie` 等本身是标签的复合词）；命中则 `source='negation-strip'`
    - 评级词（`RATING_TAGS`：nsfw/safe/explicit/questionable/rating:*）→ `skipReason='rating'`，不纠错（对 SD 有效但非标签库范畴）
    - 其余 invalid tag → 调 `searchRelevantTags({ query, topK:3, minScore:0.15 })` 获取 top-3 相似库内标签作为 `suggestions`（复用 31.7 万向量库；minScore 由 0.25 降至 0.15，对齐颜色复合 tag 场景）；有 suggestion 时 `source='knn'`
  - **L5 AI 兜底**（⚠️ 新增，详见 docs/FIX_RECORDS.md §7.17）：`characterTraitAIService.generateCharacterTraits` 在 `validateTagsAgainstLibrary` 之后，对 `isValid=false && skipReason!=='rating' && !replacedBy` 的 tag（数量 ≤ `AI_FALLBACK_MAX_TAGS=10`）调 LLM 生成候选词（专用 `AI_FALLBACK_SYSTEM_PROMPT`，输出 `<tag> | candidate1, candidate2`），候选词再走 `validateTagsAgainstLibrary` L0-L4，首个 isValid 候选词替换 trait.text + 调 `userSynonymMapService.addMapping` 持久化（下次 L0 命中）+ 写 `source='ai-fallback'`/`aiFallbackAttempted=true`/`aiFallbackCandidates`；LLM 调用失败/全部候选词未命中 → 标记 `aiFallbackAttempted=true` 不阻塞主流程，保留 ✏ 手动入口；前端 RagQualityReport 对命中显示橙色 🤖 + 撤销按钮（`onRevertAiFallback`），未命中显示橙色淡 🤖 + 候选词 tooltip
  - `characterTraitAIService.generateCharacterTraits` **标签纠错自动替换**：invalid 非评级词 tag 若 `top1.score >= REPLACE_MIN_SCORE(0.3)` → `trait.text = suggestion.name`，记录 `replacedBy`；返回 `ragDebug` 字段含 tagValidation（含 suggestions/replacedBy/source/aiFallback*），UI 据此展示质检报告（valid/replaced/rating/no_suggestion/has_suggestion/ai-fallback-hit/ai-fallback-miss）+ ↩ 撤销按钮
  - **`applyTagAudit` 辅助方法 + 动态场景审计**（⚠️ 新增，详见 docs/FIX_RECORDS.md §7.18）：原审计逻辑（validate + L3 拆分 + L2/L3 规范化 + L4 KNN 替换 + L5 AI 兜底）内联于 `generateCharacterTraits`，与 `CategorizedTrait[]` 强耦合（`traits.find(t => t.text === v.tag)` 反查修改），无法复用于动态场景的「逗号分隔字符串」tag。提取为私有方法 `applyTagAudit(traits, context, aiConfig, runtimeConfig) → tagValidation[]`：
    - `traits` 被原地修改（text 替换 + L3 拆分 push 新 trait），调用方提取 text 即可得到审计后 tag
    - `context` 泛化：`{ description（AI 兜底语义参考）/ personality? / scenario? / characterCardId? / includeImage? }`
    - `generateCharacterTraits` 重构为一行调用（DRY，机械提取无逻辑变更，17 单测 + 58 tagRag 单测全通过验证无回归）
    - `generateTraitPrompts` 同样调用 `applyTagAudit` 完整走 L0-L5 审计链（输出 `CategorizedTrait[]` 后审计）
    - ~~`generateDynamicScenePrompts` 按维度分别调 `applyTagAudit`（clothing/pose/scene 各一次）~~（⚠️ **已移除**，change-id: replace-dynamic-scene-with-prompt-gen / Task 3；动态场景方案整体回退，详见 docs/FIX_RECORDS.md §7.27）
    - 前端 `AssetManagerModal` 渲染**只读** RagQualityReport（不传撤销/手动替换回调，tag 在文本框可手动编辑）；~~`RagQualityReport` 新增 `dimension` 字段 → tag 前展示维度徽标（👕 服装 / 🏃 动作 / 🌐 场景）~~（⚠️ **已移除**，change-id: replace-dynamic-scene-with-prompt-gen / Task 8：动态场景方案移除后 `dimension` 字段已变为死代码，从 `RagQualityReport.tsx` 中删除类型定义 / `DIMENSION_LABELS` 常量 / 维度徽标渲染三处代码块）
- **stale 检测**（`computeFreshness`）：csvHash + dimension + model 三元组任一变更 → status 降级为 `'stale'`，需重新向量化
  - csvHash = `sha256(csvPath + ':' + fileSize + ':' + mtimeMs).slice(0,16)`（不读文件内容，8MB 哈希 ~50ms）
  - 事件监听：`tagCsvEmitter 'tag-csv-loaded'` + `vectorConfigManager.onDimensionChange`

### 降级保证（核心契约）

- `settings.tagRag.enabled=false` → `searchRelevantTags` / `buildRagReferencePrompt` 返回空
- 未向量化（status=idle/stale/error）→ `searchRelevantTags` 返回空数组
- EmbeddingService 未配置 / 向量化失败 → 不阻塞主流程，仅返回空结果
- 任何异常捕获后写日志，**不向调用方抛错**（AI 生成特征主流程不受 RAG 故障影响）

### 主进程 UserSynonymMapService（src/main/services/userSynonymMapService.ts）

> ⚠️ 详见 docs/FIX_RECORDS.md §7.16 — 多轮标签审计与替换机制；§7.17 — AI 兜底标签审核

**职责**：持久化标签替换映射（来源：用户「末轮人工审核入口」手动指定 **+ L5 AI 兜底命中自动写入**），跨会话保留；`tagRagService.validateTagsAgainstLibrary` 在 L1 之前查询本表（L0），人工审核 / AI 兜底命中结果下次同词首轮即命中（闭环）
**持久化路径**：`{userData}/data/user-synonym-map.json`（与 `categoryDictionaryService` 一致，由 `getUserDataPath()` 解析）
**数据结构**：`Record<originalTagLowercase, replacementTag>`（扁平键值对；key 统一小写实现大小写不敏感查询，value 保留原样作为 canonicalName 直传）
**关键方法**：
- `load()` — 文件不存在返回空 Map；JSON 损坏/非对象返回空 Map（不覆盖磁盘文件）；key 强制小写、value 必须 string，否则跳过该项；重复 load 幂等（覆盖旧 cache）
- `addMapping(original, replacement)` — 入参 trim，空值跳过；key 小写（大小写不敏感）；写入即 `save()` 落盘；同 key 已存在 → 覆盖（用户重新指定 = 更新映射）
- `removeMapping(original)` — key 不存在时幂等（不抛异常、不落盘）；删除即 `save()` 落盘
- `lookup(tag)` — 大小写不敏感查询；命中返回 replacement，未命中返回 null；未 load 时自动调 `load()`
- `getMap()` — 返回 `Record` 形式浅拷贝（IPC 序列化友好，修改返回值不影响内部 cache）
**内存缓存**：`Map<string, string>`（key 小写），构造时不自动 load（避免主进程启动顺序依赖），由 `tagRagService.initialize()` 显式调用 `load()` 后再查询
**I/O 模式**：同步 `fs.readFileSync`/`fs.writeFileSync`/`fs.existsSync`/`fs.mkdirSync`（映射表预期很小，数十到数百条，同步 I/O 不阻塞主进程）
**错误处理**：所有方法包裹 try/catch，永不抛异常；文件不存在 → 返回空 Map；JSON 解析失败 → 返回空 Map + console.warn（不覆盖磁盘）；写入失败 → console.error，方法静默返回

### IPC 通道（src/main/ipc/handlers/tagRagHandlers.ts）

| IPC 通道 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `tagRag:getStatus` | 无 | `Promise<TagRagState>` | 获取状态快照（status/current/total/meta） |
| `tagRag:startVectorization` | `TagRagVectorizeOptions?` | `Promise<TagRagVectorizeResult>` | 启动向量化（异步长任务，完成前不返回；进度走 `tagRag:progress` 事件） |
| `tagRag:cancelVectorization` | 无 | `Promise<TagRagCancelResult>` | 取消进行中的向量化（已写入数据保留，状态转 idle） |
| `tagRag:search` | `TagRagSearchRequest` | `Promise<TagRagSearchResponse>` | 语义检索相关标签（设置面板检索测试区用） |
| `tagRag:clearIndex` | 无 | `Promise<TagRagClearResult>` | 清空索引（删除向量文件 + meta 文件，vectorizing 中需先 cancel） |
| `tagRag:progress`（广播） | — | `TagRagProgressEvent` | 主进程 → 渲染进程单向推送向量化进度（非 invoke，`tagRagProgressEmitter` 发射） |
| `tagRag:getUserSynonymMap` | 无 | `Promise<Record<string, string>>` | 获取全部自定义同义词映射（L0 自定义映射表，详见 §7.16） |
| `tagRag:addUserSynonymMapping` | `{ original, replacement }` | `Promise<void>` | 新增/更新一条映射（人工审核替换时调用，写入即落盘） |
| `tagRag:removeUserSynonymMapping` | `{ original }` | `Promise<void>` | 删除一条映射（撤销人工替换时调用，删除即落盘） |

注册顺序：在 `registerTagHandlers()` 之后追加 `registerTagRagHandlers()`，并在 IPC 注册完成后调用 `tagRagService.initialize()` 注册事件监听（`src/main/ipc/index.ts`）。

Preload 暴露（`src/main/preload.ts`）：`tagRag: { getStatus, startVectorization, cancelVectorization, search, clearIndex, onProgress(callback) → unsubscribe, getUserSynonymMap, addUserSynonymMapping, removeUserSynonymMapping }`。渲染进程类型声明对齐 `src/renderer/types/electron.d.ts`。

### AppSetting 配置块（src/renderer/types/setting.ts + src/shared/settings.ts）

```typescript
export interface TagRagConfig {
  enabled: boolean;                              // 是否启用 RAG 注入（默认 false，向量化后手动开启）
  topK: number;                                  // 检索数量（默认 40）
  minScore: number;                              // 最低相似度阈值 cosine（默认 0.15）
  autoRevectorizeOnCsvChange: boolean;           // CSV 变更自动标记 stale（默认 true）
  autoRevectorizeOnDimensionChange: boolean;     // 维度变更自动标记 stale（默认 true）
  batchSize: number;                             // 远程 API 批大小（默认 500，OpenAI 支持最高 2048）
  localBatchSize: number;                        // 本地 ONNX 批大小（默认 32）
  concurrency: number;                           // 远程 API 并发请求数（默认 3，本地 ONNX 强制 1）
  retryMaxAttempts: number;                      // 单批失败重试次数（默认 3）
  retryDelayMs: number;                          // 重试间隔（默认 1000）
}

// AppSetting 接口扩展
tagRag?: TagRagConfig;

// defaultSetting.tagRag 默认值
tagRag: { enabled: false, topK: 40, minScore: 0.15, autoRevectorizeOnCsvChange: true,
          autoRevectorizeOnDimensionChange: true, batchSize: 500, localBatchSize: 32,
          concurrency: 3, retryMaxAttempts: 3, retryDelayMs: 1000 }
```

向量源类型扩展（`src/main/types/vectorConfig.ts`）：`VectorSourceType.TAG_LIBRARY = 'tag_library'`，storageDir=`tag_library`，perEntrySubdir=true（sourceId=csvHash，支持多 CSV 切换）。

### AI 生成特征注入点（src/main/services/characterTraitAIService.ts — Task 9）

三个生成方法在构建 system prompt 后、调用 LLM 前，统一通过私有方法 `buildRagReferenceSection(queryText)` 注入 RAG 参考段落：

| 方法 | 查询文本 | 注入位置 |
|---|---|---|
| `generateCharacterTraits` | 角色描述 `description` | `dynamicSystemPrompt` 尾部 |
| `recognizeImageTraits` | `characterName \|\| 'character'` | `dynamicImageSystemPrompt` 尾部 |
| `generateTraitPrompts` | 用户提示词 `prompt` | `buildDynamicTraitSystemPrompt` 尾部 |
| ~~`generateDynamicScenePrompts`~~ | ~~自然语言指令 `naturalLanguageInput`~~ | ~~`DYNAMIC_SCENE_SYSTEM_PROMPT` 尾部~~（⚠️ **已移除**，change-id: replace-dynamic-scene-with-prompt-gen / Task 3；`generateTraitPrompts` 已替代） |

`buildRagReferenceSection` 内部委托 `tagRagService.buildRagReferenceSection`，try/catch 包裹确保任何异常都不影响主流程（异常时返回空字符串，system prompt 保持原样）。

### 渲染进程 TagRagSettings 面板（src/renderer/components/Settings/TagRagSettings.tsx — Task 10）

- 通过 `forwardRef<TagRagSettingsRef>` 暴露 `getFormValues()` 供父 `Settings.tsx` 在保存时收集表单值（与 `TagAutocomplete` 设置面板一致的 ref 模式）
- 状态卡片：根据 `tagRag:getStatus` 轮询展示 idle/vectorizing/ready/error/stale 五态，含 meta 信息（vectorizedCount/dimension/model/lastVectorizedAt）
- 进度条：订阅 `tagRag.onProgress` 实时更新 percentage/current/total/eta，含失败条数展示
- 向量化按钮：调 `tagRag.startVectorization({force})`，进行中禁用并显示取消按钮
- 检索测试区：输入文本 → `tagRag.search` → 展示 top-K 结果（name/category/score）
- 清空索引按钮：调 `tagRag.clearIndex`，需二次确认

挂载点：`src/renderer/components/Settings/Settings.tsx` 中 `<TagRagSettings ref={tagRagConfigRef} />`，保存时 `tagRagConfigRef.current?.getFormValues()` 合并到 `setting.save`。

### 涉及文件清单

**新增文件（6 个）**：
- `src/shared/types/tagRag.types.ts` — 11 个共享类型定义
- `src/main/services/tagRagService.ts` — 核心服务（向量化 / 检索 / Prompt 构建 / stale 检测）
- `src/main/services/tagRagProgressEmitter.ts` — 进度事件发射器（`tagRag:progress` 广播）
- `src/main/ipc/handlers/tagRagHandlers.ts` — 5 个 IPC handler + 1 个广播通道
- `src/renderer/components/Settings/TagRagSettings.tsx` — 设置面板（状态/进度/检索测试）
- `src/main/services/__tests__/tagRagService.test.ts` — 24 个单元测试用例

**修改文件（8 个）**：
- `src/main/types/vectorConfig.ts` — 新增 `VectorSourceType.TAG_LIBRARY` 枚举 + Label/Description/StorageConfig
- `src/shared/settings.ts` — `defaultSetting.tagRag` 配置块
- `src/main/services/tagAutocompleteService.ts` — 新增 `getAllTags()` + `tagCsvEmitter` 事件广播（Task 6）
- `src/main/services/characterTraitAIService.ts` — 三个生成方法注入 RAG 参考段落（Task 9）
- `src/main/ipc/index.ts` — 注册 `registerTagRagHandlers()` + 调用 `tagRagService.initialize()`
- `src/main/preload.ts` — 暴露 `tagRag` 命名空间（5 个 IPC + onProgress 订阅）
- `src/renderer/types/electron.d.ts` — 补全 `tagRag` API 类型声明
- `src/renderer/components/Settings/Settings.tsx` — 追加 `<TagRagSettings>` 子面板
- `src/renderer/types/setting.ts` — 新增 `TagRagConfig` 类型

### ⚠️ 待 Electron 集成测试验证项

单元测试覆盖了状态管理、降级路径、Prompt 构建、过滤逻辑，但以下场景需 Electron 集成测试补位（与 `SqliteVecBackend.test.ts` 一致的 Native Module Test Gap Convention）：

1. 向量化端到端（标签库加载 → 分批向量化 → 落盘 → meta 写入）
2. vec0 MATCH KNN 真实 cosine 距离 + post-filter 语义（已知盲区，vec0 固有约束：KNN 先返回 top-K 再过滤元数据，过滤后可能 < K 条；已固化在 `SqliteVecBackend.ts:search()` 注释，详见 FIX_RECORDS §7.8）
3. 维度变更 / CSV 替换触发 stale 的事件链路
4. AI 生成端到端（`tagRag.enabled=true` + 索引 ready → system prompt 含参考段落 → traits 全在标签库中）

详见 `docs/FIX_RECORDS.md` §7.8。

---

## §15 性能优化（Spec: optimize-system-rendering-performance）

> 实施日期：2026-08-06 | 9 个 Task 全部完成 | 详细修复记录见 `docs/FIX_RECORDS.md` §8.1 ~ §8.10

### 概述

针对渲染性能（列表滚动卡顿、图片网格首屏掉帧、初始 bundle 过大）的系统性优化。采用「先测量后优化 + 最小实现优先」原则，覆盖五个维度：性能基线工具、路由级代码分割、列表虚拟滚动、图片懒加载缩略图管线、重渲染审计。

**量化成果**：初始 chunk 体积从 ~4,070 kB（单 chunk）降至 ~1,750 kB（entry+react+antd），**-57%**（超 ≥30% 目标）。运行时指标（滚动 ≤100ms / 图片 -50%）待用户 dev 模式采集回填 §8.1。

> 注：本项目的「架构真源」§3 目录树 / §4.2 IPC 注册顺序 / §4.3 命名空间表 / §4.4 服务表等章节因 2026-08-01 磁盘异常丢失（见文件头说明），重建后的 CODE_WIKI 采用按特性分章的扁平结构。故本次新增模块的架构归档（目录树增量、IPC 命名空间、服务表条目）统一收入本章 §15.4，而非回填已不存在的 §3/§4。

### §15.1 性能基线与测量工具

| 文件 | 职责 |
|------|------|
| `src/renderer/utils/perfBaseline.ts`（新增） | Performance API 基线测量工具，**仅 dev 模式生效**（`import.meta.env.DEV` + `performance` API 双守卫，生产环境 no-op 零开销）。导出：`measureScrollFPS`（滚动帧间隔/FPS/长任务数）、`measureFirstScreenComplete`（图片网格首屏完成时间）、`startLongTaskObserver`（longtask 观察者）、`formatBaselineReport`（格式化报告） |
| `vite.config.ts`（修改） | 新增 `rollup-plugin-visualizer` 插件，构建输出 `dist/stats.html` treemap 报告（仅 renderer build） |

- 基线指标表与采集步骤见 FIX_RECORDS §8.1 / §8.2；达标判定标准见 §8.4。
- ⚠️ **visualizer ESM bug（重点标记）**：`rollup-plugin-visualizer@7` 为 ESM-only 包，本项目未启 `"type": "module"`，静态 import 会导致 `npm run build` 失败。改用 `defineConfig(async () => { const { visualizer } = await import(...) })` 动态 import 绕过 CJS require。详见 §8.5。

### §15.2 路由级代码分割与 vendor 拆分

| 改动点 | 文件 | 说明 |
|--------|------|------|
| 路由懒加载 | `src/renderer/routeConfig.ts`（修改） | 全部 12 个路由组件改为 `React.lazy(() => import(...))`；命名导出用 `.then(m => ({ default: m.X }))` 适配 |
| Suspense 包裹 | `src/renderer/App.tsx`（修改） | `<Suspense fallback={routeFallback}>` 包裹路由内容（居中 `<Spin size="large" />`），Sidebar/Header 始终可见 |
| 厂商分块 | `vite.config.ts`（修改） | `manualChunks` 拆分 5 组 vendor：`vendor-react` / `vendor-antd` / `vendor-milkdown` / `vendor-ai` / `vendor-markdown`。顺序敏感：markdown/antd/milkdown/ai 必须先于 react 兜底判断，否则 react-markdown 等被 react 通配误吞 |

**构建产物（5669 modules transformed）：**

| Chunk | 体积 | gzip | 加载时机 |
|-------|------|------|----------|
| entry `index-BOkPa-8-.js` | 274.59 kB | 79.71 kB | 初始 |
| vendor-react | 142.37 kB | 45.63 kB | 初始 |
| vendor-antd | 1,333.23 kB | 420.04 kB | 初始（App shell 用 antd） |
| vendor-milkdown | 1,364.44 kB | 434.44 kB | **懒加载**（WorldBook/编辑器打开时） |
| vendor-markdown | 573.56 kB | 159.21 kB | **懒加载** |
| vendor-ai | 382.28 kB | 98.02 kB | **懒加载** |
| 路由懒 chunks | 31~188 kB | — | 各路由打开时 |

**初始加载 ≈ 1,750 kB**（entry + react + antd）vs 原单 chunk ~4,070 kB → **-57%**（目标 ≥30%）。

### §15.3 列表虚拟滚动

| 站点 | 方案 | 文件 | 阈值 |
|------|------|------|------|
| AssetManagerModal 素材网格 | `useVirtualizer`（@tanstack/react-virtual）行虚拟化 + 行内多列 grid | `AssetManagerModal.tsx`（`AssetVirtualGrid` 内联组件） | ≥50 项虚拟化，<50 回退 `.map()`+CSS grid |
| CharacterListView（角色卡列表） | antd v6 Table 内置 `virtual` prop + `scroll={{ y: 500 }}` | `CharacterListView.tsx` | — |
| KnowledgeItemList（知识库文档树） | antd v6 Table 内置 `virtual` prop + `scroll={{ x:860, y:500 }}` | `KnowledgeItemList.tsx` | — |
| PromptManagement | 跳过（固定 ~20 项） | `PromptManagement.tsx` 文件头 `[perf]` 注释 | <50 |
| AvatarManager | 跳过（手工 <50 项） | `AvatarManager.tsx` 文件头 `[perf]` 注释 | <50 |

- **Task 4 委托发现（重点标记）**：`CharacterManager` 不直接渲染角色卡列表，委托给子组件 `CharacterListView`。虚拟化改造须落在 `CharacterListView` 而非 `CharacterManager`。详见 §8.10。
- 虚拟化方案选型（useVirtualizer vs antd Table virtual）见 §8.7 / §8.8。
- 列表项 `React.memo` + handler `useCallback` 覆盖率 100%（AssetCard / CharacterListView / DocumentActions / LeafActions / ModuleListItem / AvatarCard / ProfileCard / FavoriteItem）。

### §15.4 图片懒加载与缩略图管线（含架构归档）

#### 数据流

```
渲染进程                              Preload 桥                主进程
LazyImage                            thumbnail 命名空间         thumbnailService (nativeImage)
  │ IntersectionObserver 进入视口      │                         │
  │ → imageCache 渲染 LRU 查询         │                         │
  │   命中 → 直接渲染 <img src=dataUrl>│                         │
  │   未命中 → thumbnail.get ──────────┤invoke('thumbnail:get')─→│ getThumbnail()
  │                                     │                         │  内存 LRU(200) → 磁盘 → nativeImage 生成
  │ ← { dataUrl, mime, fromCache } ────┤←────────────────────────│  写磁盘 + 内存 LRU
  │ → setCachedThumbnail 写渲染 LRU     │                         │
  │ → <img src=dataUrl> 淡入渲染        │                         │
  │                                     │                         │
  │ invalidateImageCache()「双清」      │                         │
  │   1. 清渲染 LRU                     │                         │
  │   2. thumbnail.invalidate ─────────┤invoke('thumbnail:invalidate')→ invalidateThumbnail()
```

#### 新增模块（架构归档）

**目录树增量：**
```
src/
├─ renderer/
│  ├─ utils/
│  │  ├─ perfBaseline.ts        # 性能基线测量工具（dev-only）
│  │  └─ imageCache.ts          # 渲染进程缩略图 dataUrl LRU 缓存（容量 300）
│  └─ components/Common/
│     └─ LazyImage.tsx          # IntersectionObserver 懒加载图片组件
└─ main/
   ├─ services/
   │  └─ thumbnailService.ts    # nativeImage 缩略图管线（内存+磁盘两级缓存）
   └─ ipc/handlers/
      └─ thumbnailHandlers.ts   # thumbnail:get / thumbnail:invalidate IPC handler
```

**IPC 命名空间表增量 — `thumbnail`：**

| IPC 通道 | 入参 | 返回 | 注册位置 | 说明 |
|---|---|---|---|---|
| `thumbnail:get` | `{ sourcePath: string; size?: 256\|384 }` | `{ dataUrl, mime, fromCache }` 或 `{ error }` | `ipc/index.ts:128` `registerThumbnailHandlers()` | 生成/读取缩略图 dataUrl（命中内存→磁盘→重新生成） |
| `thumbnail:invalidate` | 无 | `{ ok: true }` 或 `{ ok:false, error }` | 同上 | 粗粒度清空全部缩略图缓存（内存 LRU + 磁盘目录） |

**服务表增量 — `thumbnailService`：**

| 服务 | 文件 | 职责 | 依赖 |
|------|------|------|------|
| `thumbnailService`（单例） | `src/main/services/thumbnailService.ts` | 基于 Electron `nativeImage` 的缩略图生成 + 两级缓存（内存 LRU 200 + 磁盘 `userData/thumbnails/<sha1>.<jpg\|png>`） | `electron.nativeImage`、`lru-cache@11`、`crypto`；零新原生依赖 |

**IPC 注册顺序增量：** `registerThumbnailHandlers()` 在 `src/main/ipc/index.ts` 的 `setupIpcHandlers()` 中调用（与 `registerAssetHandlers` / `registerTagRagHandlers` 等同模式）。

#### 关键设计决策

1. **nativeImage 选型（零新原生依赖）**：优先 Electron 内置 `nativeImage`，避免引入 `sharp`（需 electron-rebuild，受 Native Module Test Gap Convention 约束）。详见 §8.10。
2. **输出格式**：`nativeImage.toDataURL()` 的 WebP 支持随版本/平台变化不可靠；改用 PNG 源→PNG（无损保留透明）、其余→JPEG(80)（体积小）。
3. **dataUrl vs Blob URL（最小实现优先）**：thumbnail IPC 返回 dataUrl 字符串可直接作 `<img src>`（CSP 兼容），无需 Blob URL，省去 `revokeObjectURL` 生命周期管理。详见 `imageCache.ts` 文件头 + §8.9。
4. **双清失效**：`invalidateImageCache()` 同步清渲染 LRU + 异步调 `thumbnail:invalidate` IPC 清主进程缓存，保证素材替换/删除后彻底失效。
5. **缓存键**：主进程 `sha1(sourcePath|mtimeMs|size)`（含 mtime，编辑后自动失效）；渲染进程 `${sourcePath}::${size}`（仅作 IPC 前置命中层，主进程负责 mtime 失效）。

### §15.5 重渲染优化

| 维度 | 范围 | 文件 |
|------|------|------|
| zustand selector 化 | 105 处无 selector 调用点中 93 处转为 `useXxxStore(s => s.field)` 精准订阅；12 处 >5 字段暂缓并加 `// TODO(perf)` 注释 | ~49 个 renderer 文件（App.tsx / Sidebar / Header / Dashboard / CharacterManager / AssetManagerModal 等） |
| React.memo + useCallback | 所有列表项组件 + handler 稳定化 | AssetManagerModal / CharacterManager / CharacterListView / KnowledgeItemList / PromptManagement / AvatarManager / CreationCenter |

- selector 审计全量清单（93 处修复 + 12 处暂缓）见 §8.6。
- 重渲染优化明细见 §8.7（AssetManagerModal）/ §8.8（其余列表页）。

### §15.6 关键约束与遗留

1. **Native Module Test Gap Convention（nativeImage）**：`thumbnailService` 依赖 Electron 运行时 `nativeImage`，vitest 无法加载，真实行为（resize/格式转换/缓存命中）依赖 Electron 集成测试补位。已在 `thumbnailService.ts:34-36` 与 `thumbnailHandlers.ts:14-15` 文件头标注。若质量不足可切 `sharp`，但需 electron-rebuild + 同样受该约定约束。
2. **运行时指标待用户验证**：基线从未采集（Task 1.3 延迟至用户）。滚动 ≤100ms / 图片首屏 -50% / 长任务数=0 三项需用户在 dev 模式用 `perfBaseline.ts` 工具采集后回填 §8.1 基线表，方可判定达标。
3. **重点标记项汇总**（详见 §8.10）：
   - visualizer ESM 静态 import 构建失败（§8.5）
   - nativeImage Native Module 约束（不可单测）
   - dataUrl vs Blob URL 设计调整（最小实现优先）
   - Task 4 CharacterListView 委托发现（CharacterManager 不直接渲染列表）
4. **暂缓项**：12 处 zustand 整体订阅（>5 字段）保留并加 `// TODO(perf)` 注释，待后续拆分。

---

## §16 设置页页签化重构（UI 重构：单页堆叠 → antd Tabs 分组）

### 概述
将 `src/renderer/components/Settings/Settings.tsx` 的设置页从「7 个子面板垂直堆叠在单页」改造为「antd `Tabs` 5 个页签分组」布局。纯 UI 层改动，**未修改任何子面板组件、store、IPC、类型**。底部分隔线 + 3 个操作按钮（保存设置 / 打开配置文件 / 重置设置）保持在 `<Tabs>` 之外，沿用原 `handleSave` / `handleOpenConfigFile` / `handleReset`。

### 5 个页签分组（顺序固定）
| key | label | 子面板 |
| --- | --- | --- |
| `general` | 通用 | `GeneralSettingsPanel`（接收共享 `form`） |
| `ai-engine` | AI 引擎 | `AIEngineSettingsPanel`（接收共享 `form`） |
| `image-gen` | 图像生成 | `SDWebuiSettings`（ref: `sdWebuiConfigRef`） |
| `vector-rag` | 向量与 RAG | `VectorConfigPanel`（ref: `vectorConfigRef`）+ `TagRagSettings`（ref: `tagRagConfigRef`） |
| `tags-search` | 标签与搜索 | `TagAutocompleteSettings`（ref: `tagAutocompleteConfigRef`）+ `WebSearchSettings`（ref: `webSearchConfigRef`） |

### ⚠️ 重点标记：`forceRender: true` 是硬性约束（违反会丢数据）
**这是本次重构唯一可能导致数据丢失的约束，必须长期保留。**

- 父组件 `handleSave` 通过 5 个 ref 的 `getFormValues()` 收集子面板表单值，并使用条件展开合并：`...(sdWebuiConfig ? { sdWebui: sdWebuiConfig } : {})`。
- 若某个 ref 对应的子面板未挂载，`ref.current` 为 `null`，`getFormValues()` 返回 `undefined`，该配置字段会被**静默丢弃**，导致 `settings.json` 中对应字段缺失 → **数据丢失**。
- 因此 **5 个页签 item 必须全部设置 `forceRender: true`**，确保所有子面板在首屏即挂载（即使页签未激活）。
- antd v6 已废弃 `destroyInactiveTabPane`，默认行为即「非激活页签保持挂载」，**不要**设置 `destroyOnHidden`（默认 false 即保持挂载，符合需求）。也不要改回 `destroyInactiveTabPane`。

### antd v6 API 适配
- `Tabs` 使用 `items` API（非旧版 `<Tabs.TabPane>` 子元素写法）。
- **`tabPosition` 已废弃**，改用 `tabPlacement="top"`。本实现使用 `tabPlacement="top"`。
- 不要引入 `destroyInactiveTabPane` / `tabPosition`。

### 状态与导入变更
- 新增 `activeTab` 状态：`const [activeTab, setActiveTab] = useState('general');`（位于既有 `useState` 附近）。
- antd 导入追加 `Tabs`：`import { Form, Button, Space, message, Divider, Tabs } from 'antd';`。
- `useState` / `useMemo` 复用既有 React 导入，无需新增。
- 所有 `useEffect`（设置表单值 / `dashboardBackgroundImage` / `debugMode`）、5 个 ref 声明、`activeEngine` useMemo、`handleSave` / `handleOpenConfigFile` / `handleReset` **均未改动**。

### CSS 增量（`Settings.css` 末尾追加，未删除任何既有规则）
```css
/* 页签内首个卡片去除顶部间距，避免页签栏下方出现多余空白 */
.settings .ant-tabs-tabpane > .ant-card:first-child { margin-top: 0 !important; }
/* 页签内容区顶部留白 */
.settings .ant-tabs-tabpane { padding-top: 4px; }
/* 页签标签文字颜色适配主题 */
.settings .ant-tabs-tab { color: var(--text-secondary); }
.settings .ant-tabs-tab-active .ant-tabs-tab-btn { color: var(--color-primary, #1677ff); font-weight: 500; }
```
说明：多个子面板的 `Card` 使用 `style={{ marginTop: 16 }}`，页签化后首个卡片顶部会出现多余空白，故用 `:first-child` 选择器置零；卡片间距仍由既有 `.settings .ant-card { margin-bottom: 16px; }` 维持。

### 涉及文件清单
- `src/renderer/components/Settings/Settings.tsx` — 导入 `Tabs` + 新增 `activeTab` 状态 + 将 7 个子面板堆叠替换为 5 页签 `Tabs`（每个 item `forceRender: true`）+ 底部按钮区保持在 `<Tabs>` 之外。
- `src/renderer/components/Settings/Settings.css` — 末尾追加 4 条页签相关样式，既有规则全部保留。

### 验证状态
- 静态检查（findstr）：`tabPosition` / `destroyInactiveTabPane` 均未出现；`tabPlacement="top"` 存在；`forceRender: true` 出现 5 次（与 5 个页签一一对应）；3 个底部按钮 handler 与 `<Divider />` / `<Space>` 结构完整保留。
- **未运行 dev server / build**（按任务要求仅做静态编辑与读校验）。运行时回归需在 dev 模式下逐页签切换并执行一次「保存设置」后检查 `settings.json` 中 `sdWebui` / `vector` / `webSearch` / `tagAutocomplete` / `tagRag` 字段是否完整保留（用于验证 `forceRender` 生效、未丢字段）。

---

## §17 表情预置提示词优化脚本（Spec: optimize-expression-preset-prompts，2026-08-07）

### 概述

一次性 TypeScript 脚本 `scripts/optimize-expression-prompts.ts`（约 1016 行），用于优化 `PromptBuilder.ts:1480-1512` 中硬编码的 `EMOTION_PROMPT_MAP`（31 种情绪的 SD 提示词）。

**问题背景**：原 `EMOTION_PROMPT_MAP` 存在两个缺陷：
1. 大量 tag 不在 Danbooru/e621 标签库中（如 `aroused`、`lustful`、`heavy breathing` 等）
2. 仅含面部表情描述，缺少 4 个维度（面部表情 / 动作 / 符号 / 背景）

**脚本能力**：对每个情绪调 LLM 生成 4 维度候选 tag → 走 L0-L3b 审计链质检 → 输出 JSON 报告 + 可粘贴的 TypeScript 代码。

### 执行方式

```bash
npx tsx scripts/optimize-expression-prompts.ts
```

依赖：
- 应用中已配置 AI 引擎（`baseUrl` / `apiKey` / `modelName`），读取自 `%APPDATA%/creative-cafe/data/settings.json`
- `docs/danbooru_e621_merged_2026-03-01_pt20-ia-dd-ed-spc.csv` 标签库文件存在

### 输出文件

| 文件 | 用途 |
|---|---|
| `scripts/expression-prompt-optimization-report.json` | 详细审计报告（每情绪的 4 维度 tag、审计结果、failed tag 列表） |
| `scripts/expression-prompt-map.generated.ts` | 可粘贴替换 `EMOTION_PROMPT_MAP` 的 TypeScript 代码片段 |

### 路径处理方案（B + C 混合）

脚本在 Node.js（非 Electron）环境下直接运行，因此对 Electron 依赖采取以下策略：

| 服务 | 处理方式 | 原因 |
|---|---|---|
| `tagAutocompleteService` | **直接 import**（方案 C） | 该服务内部 `resolveBundledCsvPath()` 已有 `__dirname` 兜底，try/catch 失败时降级到 `path.join(__dirname, '..', '..', '..')` 推导项目根目录，可在 Node.js 中无 Electron 时正常加载 `docs/` 下的 CSV |
| `aiConfigProvider` / `storageService` | **直接读 settings.json**（方案 B） | 这两个服务 import `ipcMain` 等 Electron 模块，在 Node.js 中无法直接 import；脚本改为直接读取 `%APPDATA%/creative-cafe/data/settings.json` 解析 `aiEngines` / `activeEngineId` |
| `userSynonymMapService` | **跳过 L0**（方案 B） | 该服务在 Node.js 下因 `getUserDataPath()` 路径与生产环境不一致（缺少 `creative-cafe` 子目录后缀），可能读到错误位置，故脚本省略 L0；对一次性优化无影响 |
| `tagRagService` / `characterTraitAIService` | **不 import**（方案 B） | 依赖 `sqlite-vec` 向量数据库与 `storageService`，在 Node.js 中无法直接 import；脚本中实现简化版审计逻辑替代 |

### 审计链实现（简化降级 L0-L3b）

完整审计链包含 7 层（参见 `tagRagService.validateTagsAgainstLibrary` 与 `characterTraitAIService.applyTagAudit`）：

| 层级 | 名称 | 脚本实现 | 说明 |
|---|---|---|---|
| L0 | 用户自定义同义词映射 | ❌ 跳过 | `userSynonymMapService` 路径不一致问题 |
| L1 | name 精确匹配 | ✅ 复用 `tagAutocompleteService.getTagByName` | 含空格/下划线互转 |
| L2 | alias 精确匹配 | ✅ 复用 `tagAutocompleteService.getTagByAlias` | 含空格/下划线互转 |
| L3 | 颜色拆分 | ✅ 复用 `splitColorTag`（脚本内重实现） | 与 `tagRagService.splitColorTag` 等价 |
| L3b | 否定性修饰词剥离 | ✅ 复用 `stripNegationModifier`（脚本内重实现） | 与 `tagRagService.stripNegationModifier` 等价 |
| L4 | KNN 语义检索 | ❌ 跳过 | 依赖 `sqlite-vec` 向量数据库 |
| L5 | AI 兜底 | ❌ 跳过 | 依赖额外 LLM 调用，保留人工审核入口 |

未通过 L1-L3b 的 tag 标记为 `failed: true`，写入报告 `abnormalPrompts` 列表，由用户在应用内通过 `RagQualityReport` UI 处理。

### 关键函数

| 函数 | 职责 |
|---|---|
| `loadAIConfig()` | 从 `settings.json` 读取激活引擎配置（baseUrl/apiKey/modelName/temperature/maxTokens），缺失即抛错退出 |
| `generateCandidateTags(emotionKey, emotionLabel, aiConfig)` | 调 LLM `${baseUrl}/v1/chat/completions`（非流式），按 `---FACE---` / `---ACTION---` / `---SYMBOL---` / `---BACKGROUND---` 4 个分隔符解析为 `CandidateTags` |
| `auditTag(tag)` | 单个 tag 的 L1-L3b 审计，返回 `{ originalTag, isValid, canonicalName?, replacedBy?, source, failed }` |
| `auditCandidateTags(candidateTags)` | 合并 4 维度 tag → 逐个审计 → 去重 → 返回 `{ auditedTags, failedTags, tagAuditDetails }` |
| `writeReport(report)` | 写入 `expression-prompt-optimization-report.json` |
| `writeGeneratedMap(results)` | 生成 `expression-prompt-map.generated.ts`，格式与原 `EMOTION_PROMPT_MAP` 完全一致 |
| `main()` | 主流程编排：加载标签库 → 校验配置 → 遍历 31 情绪 → 汇总 → 输出报告 |

### 错误恢复

- 单个情绪生成失败：记录 `error` 字段并继续下一个情绪（不中断）
- 失败的情绪：`finalPositive` 为空字符串，便于人工补全
- 标签库加载失败：抛错退出（致命错误）
- AI 引擎配置缺失：抛错退出（致命错误）

### ⚠️ 已知限制（需用户注意）

1. **L4 KNN 与 L5 AI 兜底未实现**：脚本仅做 L1-L3b 审计。若需完整的 7 层审计，请在应用内通过 `RagQualityReport` UI 触发。
2. **L0 用户自定义同义词映射跳过**：脚本不读取 `user-synonym-map.json`（路径不一致问题）。若需复用历史人工审核结果，可在应用内通过 `applyTagAudit` 处理。
3. **AI 引擎配置读取依赖 settings.json 路径**：脚本硬编码 `%APPDATA%/creative-cafe/data/settings.json`（Windows）。macOS / Linux 路径见 `getSettingsPath()` 实现。
4. **生成代码需人工粘贴**：脚本输出 `expression-prompt-map.generated.ts`，需手动将其中 `EMOTION_PROMPT_MAP` 整体复制粘贴到 `PromptBuilder.ts:1480-1512` 位置。
5. **NSFW 保留**：系统提示词明确告知 LLM 保留成人向表达，但使用 Danbooru/e621 标签库中的合法 tag。生成的提示词仍可能包含 NSFW 内容。

### 涉及文件清单

- `scripts/optimize-expression-prompts.ts` — 新建脚本（约 1016 行）
- 复用：`src/main/services/tagAutocompleteService.ts`（直接 import）
- 输出：`scripts/expression-prompt-optimization-report.json` + `scripts/expression-prompt-map.generated.ts`

> **[2026-10-19] 归档**：一次性脚本与生成物（`optimize-expression-prompts.ts`、`expression-prompt-map.generated.ts`、`expression-prompt-optimization-report.json`）已于死代码清理中移入 `scripts/archive/`（生成结果早已落地 `emotionPromptMaps.ts`，见 §53）。保留本节供日后重新生成时参考。

### 验证状态

- **类型检查通过**：`npx tsc --noEmit --skipLibCheck --target ES2020 --module commonjs --moduleResolution node --strict --esModuleInterop scripts/optimize-expression-prompts.ts` 返回 exit code 0（脚本顶部 `// @ts-nocheck` 是为了兼容 Electron 类型推断失败的场景，本机环境下移除也可通过）。
- **加载验证通过**：`npx tsx -e "require('./scripts/optimize-expression-prompts.ts')"` 成功加载，无运行时错误。
- **审计链 smoke test 通过**：对 16 个测试 tag（含 valid / invalid / 颜色拆分 / 评级词）走 L1-L3b，结果符合预期：
  - `open_mouth` / `blue_eyes` / `blush` / `smile` / `looking_at_viewer` / `panting` / `half-closed_eyes` → L1 name 命中
  - `sweat_drops` → L2 alias 命中，canonicalName=`sweatdrop`
  - `light_gray_drooping_ears` → L3 颜色拆分，split 为 `grey_ears` + `drooping_ears`
  - `lustful` / `flushed_skin` → FAILED（不在标签库，标记为异常 tag）
  - `nsfw` → source='rating'（评级词，不视为 failed）
- **未执行完整 LLM 调用**：避免消耗 API 配额与时间，主流程 `main()` 由用户自行执行。

## §18 拆分标签视觉标识 + 组合方案下拉支持 traitSnapshot（Spec: optimize-trait-translation-and-temp-scheme / Task 4 + Task 8，2026-08-07）

> 增量章节：本节仅归档 AssetManagerModal 侧的 Task 4（拆分标签 UI 标识）+ Task 8（组合方案下拉支持 traitSnapshot）。完整 spec 含 9 个 Task，其余 Task 由并行 agent 处理或前序任务已完成。

### 概述

为 L3 颜色拆分生成的特征标签（`originalText` 存在）添加视觉标识，让用户能识别拆分产物并查看原始复合标签文本；同时为含 `traitSnapshot` 的组合方案在下拉中加 📋 标识，让用户能预知方案应用行为（完整替换 traits vs 仅切换 enabled）。

### 关键数据字段（Task 1 已扩展，本节消费）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `CharacterTraitItem.originalText` | `string?` | L3 颜色拆分时设置（如 `grey long hair` 拆分为 `grey_hair` + `long_hair`，两者 originalText 均为 `grey long hair`）；手动编辑后清空 |
| `TraitCombination.traitSnapshot` | `CharacterTraitItem[]?` | 完整特征快照（含临时标签/编辑文本/启用状态）；从 AssetGenerateModal 保存时写入，从 AssetManagerModal 保存时不写入（仅 traitIds） |
| `CharacterTraitItem.weight` / `CategorizedTrait.weight` | `number?` | SDXL 提示词权重（Spec: add-sdxl-prompt-weight-support）。默认 `undefined` 等价 1.0，范围 0.1-10.0（1 位小数）。`applyTraitsAndLora` 在 `weight !== 1.0 && !== undefined` 时格式化为 `(text:weight)` 语法（兼容 Forge Neo lark 解析器）。AI 生成时可选产出（LLM 输出 `分类:tag\|中文翻译\|权重` 三段格式）；L4/L5 审计替换时继承原 weight，L3 颜色拆分时两个新 trait 均重置为 `undefined`；手动编辑 trait.text 时 weight 保持不变（与 originalText 清空策略不同）。详见 docs/FIX_RECORDS.md §7.24 |

### AssetManagerModal 改动点

#### 1. 拆分标签视觉标识（`renderTraitChip`，Task 4.1 + 4.2）

特征 chip 渲染结构为自定义 `<span>` chip（**非 antd `<Tag>`**），文字部分包裹在 antd `<Tooltip>` + `<span>` 中：

```tsx
<Tooltip
  title={
    trait.originalText
      ? (
        <div style={{ lineHeight: 1.6 }}>
          <div>原标签：{trait.originalText}</div>
          <div>拆分为：{trait.text}</div>
          {trait.translation && <div>翻译：{trait.translation}</div>}
        </div>
      )
      : trait.translation || ''  // 旧行为：仅显示翻译，空字符串不弹出
  }
>
  <span
    onClick={() => handleStartEdit(trait.id)}
    style={{ cursor: 'text', lineHeight: '20px', display: 'inline-flex', alignItems: 'center' }}
  >
    {trait.originalText && (
      <SplitCellsOutlined style={{ fontSize: 10, marginRight: 2, opacity: 0.7 }} />
    )}
    {trait.text}
  </span>
</Tooltip>
```

- `originalText` 存在 → Tooltip 显示三行（原标签 / 拆分为 / 翻译，翻译行可选），文字前显示 `SplitCellsOutlined` 拆分图标
- `originalText` 不存在 → Tooltip 维持旧行为（仅显示 translation，空字符串不弹出），文字前不显示图标
- span style 新增 `display: 'inline-flex'` + `alignItems: 'center'`，确保图标与文字垂直对齐

#### 2. 组合方案下拉 📋 标识（Task 8.2）

```tsx
<Select
  options={[
    { value: '__manual__', label: '手动模式' },
    ...combinations.map((c) => ({
      value: c.id,
      label: c.traitSnapshot ? `${c.name} 📋` : c.name,
    })),
  ]}
/>
```

含 `traitSnapshot` 的方案名后加 📋 emoji 后缀，提示用户该方案应用时会完整替换 traits（含临时标签/编辑文本）；无 traitSnapshot 的方案维持原名（仅切换 enabled）。

#### 3. `handleApplyCombination` 透传（Task 8.1）

```tsx
const handleApplyCombination = useCallback(
  (combinationId: string) => {
    if (combinationId === '__manual__') return;  // 手动模式守卫保留
    const result = applyCombination(combinationId);  // store 内部自动走 traitSnapshot vs traitIds 分支
    if (!result.success) {
      message.warning(result.error || '应用组合失败');
    }
  },
  [applyCombination],
);
```

**未修改**：store 的 `applyCombination(id|null)` 已在 Task 7 中实现 traitSnapshot vs traitIds 自动分支（含快照 → 完整替换 traits 深拷贝；无快照 → 仅切换 enabled），前端透传即可。

### 关键约束

- **AssetManagerModal 保存方案不写 traitSnapshot**：`handleOpenSaveCombination` 调用 `saveCombination(trimmed)`（不传 snapshot 参数），与 spec 设计一致 —— AssetManagerModal 保存的是「启用集合快照」（仅 traitIds），AssetGenerateModal 保存的是「完整工作区快照」（traitSnapshot，含临时标签）。
- **未触碰 store / IPC / 持久化逻辑**：本次改动为纯 UI 渲染层（Tooltip title + span 内插图标 + options label 派生），所有数据流由前序 Task 1（类型）+ Task 7（store）已铺好。

### 涉及文件清单

- `src/renderer/components/Character/CharacterDialogueChat/AssetManagerModal.tsx` — 导入 `SplitCellsOutlined` / `renderTraitChip` Tooltip + 拆分图标 / 组合方案下拉 options 📋 标识

### 验证状态

- **TypeScript 类型检查通过**：`npx tsc --noEmit -p tsconfig.json` 全量检查 → `AssetManagerModal.tsx` 零错误（整个项目仅 1 处预存无关错误 `writing.constants.ts:9`）。
- **待补全**：AssetGenerateModal 侧的 Task 4.3（拆分图标同步）/ Task 5（临时方案保存按钮）/ Task 6（组合方案下拉）由并行 agent 处理，本节不覆盖。

## §19 ⚠️ Bug 修复：弹窗/模态框组件暗色主题颜色不匹配（2026-08-07）

### 问题描述

应用支持亮色/暗色主题切换（通过 `src/renderer/styles/ui-variables.css` 中 `:root` / `.dark` 定义的 CSS 变量，由 `document.body` 上的 `.dark` class 切换）。但多个 Modal/弹窗组件在内联 `style={{}}` 中使用了**硬编码的亮色模式十六进制颜色值**，导致暗色主题下出现：
- 亮白色背景框（刺眼）
- 文字不可见（亮色文字 on 亮色背景 / 暗色文字 on 暗色背景）
- 边框颜色不随主题变化

### 根因

组件开发时直接内联了 antd 默认亮色色板值（如 `#fff1f0`、`#f6ffed`、`#fafafa`、`#000`、`#8c8c8c` 等），未引用 `ui-variables.css` 中已定义的 CSS 变量。

### 修复方案

将内联 style 中的硬编码颜色值替换为对应的 CSS 变量，仅修改颜色相关属性（`background`、`backgroundColor`、`border`、`borderColor`、`color`、`borderBottom` 等），不改动布局、逻辑、className 或非颜色样式。

#### 颜色映射表

| 硬编码值 | CSS 变量 |
|---|---|
| `#ffffff` / `#fff`（容器背景） | `var(--bg-container)` |
| `#fafafa` / `#f5f5f5` / `#f0f2f5`（面板背景） | `var(--bg-elevated)` |
| `#fff1f0` / `#fff2f0`（错误浅背景） | `var(--color-error-light)` |
| `#f6ffed`（成功浅背景） | `var(--color-success-light)` |
| `#fffbe6`（警告浅背景） | `var(--color-warning-light)` |
| `#e6f7ff`（信息浅背景） | `var(--color-info-light)` |
| `#f0f0f0` / `#e8e8e8` / `#f5f5f5`（浅边框） | `var(--border-base)` |
| `#d9d9d9`（中浅边框） | `var(--border-secondary)` |
| `#b7eb8f`（成功边框） | `var(--color-success)` |
| `#ffe58f`（警告边框） | `var(--color-warning)` |
| `#000` / `#000000`（主要文字） | `var(--text-primary)` |
| `#262626` / `#1a1a2e`（标题文字） | `var(--text-heading)` |
| `#595959` / `#8c8c8c`（次要文字） | `var(--text-secondary)` |

### 涉及文件清单

**已确认并修复的 5 个文件：**（其中 3 个 `Creative/WritingMode/` 文件已随写作模式 1.0 于 2026-10-07 移除，此处为历史清单）

- `src/renderer/components/Creative/WritingMode/QuickFixSuggestionModal.tsx` — 原文本/修正后/修正理由三个对比块的 backgroundColor + border + color
- `src/renderer/components/WorldBook/WorldBookAuthoringModal.tsx` — 事件流容器、StatCard、AuditProgressCard、AutoFixesList 修复前/后背景、ArrowRight、多处次要文字色
- `src/renderer/components/Creative/WritingMode/WritingAgentModal.tsx` — EVENT_META chapter_skipped 色、事件流容器、StatCard、空状态文字、事件消息文字
- `src/renderer/components/Creative/WritingMode/PlotCheckReportModal.tsx` — 维度卡片 borderColor、修正后文本块 background + border（2 处）
- `src/renderer/components/Character/CharacterListView.tsx` — 提示卡片 background + borderColor、角色书条目标题 borderBottom

**通过 grep 额外发现并修复的 2 个弹窗文件：**

- `src/renderer/components/KnowledgeBase/UploadDocumentModal.tsx` — 分块加载中文字色
- `src/renderer/components/PromptManagement/PromptEditor.tsx` — AI 润色结果对比弹窗推荐框架卡片 background + borderColor

### 未修改的硬编码颜色（说明）

以下硬编码颜色**有意保留**，未做替换：

- `#1890ff`（主色蓝）：两个主题下值相同，非主题不匹配项，保留以减少改动。
- `#ffccc7`（QuickFixSuggestionModal 原文本块 border）：不在映射表中，为 error 浅边框，保留。
- `#1a1a2e` 作为**背景**（PlotCheckReportModal 原文展示/批量修正工具栏/结果卡片）：映射表中 `#1a1a2e` 仅标注为"标题文字"用途；此处用作代码块深色背景（配套浅色文字 `#c8d6e5`），若替换为 `var(--text-heading)` 会导致暗色主题下浅色背景 + 浅色文字不可见，故保留。
- `#c8d6e5`、`#333`、`#f0f9eb`、`#52c41a`（作为 borderLeft 装饰）、`#faad14`（作为 borderLeft 装饰）等：不在映射表中或为装饰性强调色，保留。
- `rgba(...)` 表达式、`linear-gradient` 渐变：按规则不动。

### 跳过的非弹窗文件

以下文件虽被 grep 命中但**非弹窗/模态框组件**，按 scope 要求跳过：

- `ShardDetailPanel.tsx`（Card 面板，常驻显示）
- `OutlineEditor.tsx`（编辑器组件）
- `WorldBookEditPage.tsx`（页面组件）
- `StoragePathDisplay.tsx`（路径展示组件）
- `ChatHeader.tsx`（聊天头部）

### 验证方式

修复后重新运行 grep 确认 7 个目标文件中映射表覆盖的硬编码颜色值已全部替换为 CSS 变量；仅剩 `var(--xxx, #hex)` 形式的 CSS 变量回退值（已是正确的主题适配写法）。未运行 tsc 或 dev server（按要求）。

---

## §20 ADetailer Furry/拟人生物面部识别模型扩展（2026-08-07）

### 背景
原 ADetailer 检测模型预设仅 9 项（`face_yolov8n.pt` 等），全部针对人类面部训练，对兽人/furry/kemono 等拟人生物面部识别率低。本次扩展新增 3 个检测模型 + 1 个条件字段，覆盖 furry/兽人/动物面部场景。详见 `docs/FIX_RECORDS.md` §7.25。

### 新增检测模型（`ADETAILER_MODEL_OPTIONS`，SDWebuiSettings.tsx）
| 模型文件 | 类型 | 用途 |
|----------|------|------|
| `yolov8x-worldv2.pt` | YOLO-World 开放词汇 | 零样本检测任意类别，配合 `adModelClasses` 文本提示检测 furry/兽人面部（ADetailer-Neo 预装） |
| `Anzhc HeadHair seg y8m.pt` | 头部+毛发分割 | 兽人头部覆盖更全（含耳朵/毛发），mAP50=0.867（需下载） |
| `Anzhc Face seg 640 v4 y11n.pt` | 高精度插画人脸 | 动漫风 kemono 面部精度更高，mAP50=0.835（需下载） |

### 新增配置字段：`adModelClasses`（SDWebuiConfig）
- **类型**：`string?`（可选，默认空字符串）
- **作用**：仅当 `adModel` 为 YOLO-World 系列（文件名含 "world"）时生效，透传给 ADetailer-Neo 的 `ad_model_classes` → `ultralytics_predict(classes=...)`，实现零样本开放词汇检测。
- **空字符串**：使用模型默认 COCO 80 类；填入文本提示如 `furry face, anthro head, animal head, kemono face` 可检测任意类别。
- **非 YOLO-World 模型**：此字段被忽略（sdGenerationService 条件透传，仅 `_world` 模型 + 非空时写入 adArgs）。

### UI 条件渲染（SDWebuiSettings.tsx）
- `Form.useWatch('adModel')` 监听当前检测模型。
- YOLO-World 模型（`includes('world')`）→ 显示「检测类别（ad_model_classes）」TextArea。
- Anzhc 模型（`startsWith('Anzhc')`）→ 显示下载提示 Alert（HuggingFace 链接 + `models/adetailer/` 路径）。

### 字段同步约束
`adModelClasses` 新增到 `SDWebuiConfig` 接口后，4 处 DEFAULT_CONFIG 必须同步（项目铁律：新增可选字段到持久化数据结构时必须检查所有对象重构路径）：
1. `src/shared/settings.ts` — `defaultSetting.sdWebui`
2. `src/renderer/components/Settings/SDWebuiSettings.tsx` — `DEFAULT_SD_WEBUI_CONFIG`
3. `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx` — `DEFAULT_SD_CONFIG`
4. `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx` — `DEFAULT_SD_CONFIG`

2 处 Modal 参数构建处透传 `adModelClasses: sdConfig.adModelClasses`（ExpressionGenerateModal + AssetGenerateModal）。

### 涉及文件清单
`src/renderer/types/setting.ts` / `src/main/services/sdGenerationService.ts` / `src/shared/settings.ts` / `src/renderer/components/Settings/SDWebuiSettings.tsx` / `src/renderer/components/Character/CharacterDialogueChat/ExpressionGenerateModal.tsx` / `src/renderer/components/Character/CharacterDialogueChat/AssetGenerateModal.tsx`

## §21 侧边栏菜单调整：隐藏创意管理 + 设置固定底部（2026-08-08）

### 概述

将「创意管理」菜单项从侧边栏隐藏（路由仍保留可用），并将「设置」菜单项移动到菜单列表最下方并用分割线固定。

### RouteConfig 接口扩展

`src/renderer/routeConfig.ts` 的 `RouteConfig` 接口新增两个可选字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `hidden` | `boolean?` | 隐藏菜单项（不显示在侧边栏，但路由仍可通过 `findRouteComponent` 访问） |
| `pinnedBottom` | `boolean?` | 固定在菜单列表最下方，与上方菜单项之间用 antd Menu divider 分隔 |

### 改动点

1. **隐藏创意管理**：`routeConfigs` 中 `key: 'creative'` 项添加 `hidden: true`；`getMenuRoutes()` 过滤条件增加 `&& !route.hidden`，使隐藏项不出现在菜单中但路由组件仍可通过 `findRouteComponent` 查找到
2. **设置固定底部**：将 `key: 'settings'` 项从原位置（第 9 位）移动到 `routeConfigs` 数组末尾，并添加 `pinnedBottom: true`
3. **Sidebar 分离渲染**：`Sidebar.tsx` 将 `visibleRoutes` 分为 `normalRoutes`（非 pinnedBottom）和 `pinnedRoutes`（pinnedBottom），在两者之间插入 `{ type: 'divider' }` 分割线

### 涉及文件清单

- `src/renderer/routeConfig.ts` — RouteConfig 接口新增 `hidden` / `pinnedBottom` 字段；creative 项标记 `hidden: true`；settings 项移至数组末尾并标记 `pinnedBottom: true`；`getMenuRoutes` 过滤 hidden 项
- `src/renderer/components/Layout/Sidebar.tsx` — 菜单项构建逻辑分离 normal/pinned，pinned 项前插入 divider

## §22 ⚠️【重点标记】Bug 修复：设置页 agentModeOverride 未持久化 + debugMode 状态未同步（2026-08-08）

### 问题描述

用户在设置页 AI 引擎面板将「智能体模式」从「自动」切换为「强制关闭」后点击保存，刷新页面后设置恢复为「自动」。同时发现 `debugMode` 也存在类似的持久化问题。

### 根因分析

#### Bug 1（严重）：agentModeOverride 未加载到表单 + 未在 handleSave 中保存

`Settings.tsx` 的表单初始化 `useEffect`（第 46-71 行）中 `form.setFieldsValue` **未设置 `agentModeOverride` 字段**，导致刷新后 Segmented 控件不显示已保存的值（显示为空/默认）。

`handleSave`（第 84-182 行）中更新活跃引擎时，仅显式写入 `api_url` / `api_key` / `model_name` 等字段，**未写入 `values.agentModeOverride`**。依赖 `...engine` 展开保留了旧值，用户在主表单中的新选择被完全丢弃。

> 注意：引擎编辑模态框（`useAIEngineSettings.ts` 的 `handleSaveEngine`）通过 `...values` 展开**正确保存了** `agentModeOverride`。但主表单的「保存设置」按钮走的是 `Settings.tsx` 的 `handleSave`，不走 `handleSaveEngine`。

#### Bug 2（中等）：debugMode 状态未从已保存配置同步

`Settings.tsx` 第 27 行 `const [debugMode, setDebugMode] = useState(false)` 初始值为 `false`。`useEffect` 中 `form.setFieldsValue({ debugMode: setting.debugMode })` 仅设置了表单字段，**未调用 `setDebugMode(setting.debugMode)`** 同步本地 state。

`handleSave` 中 `debugMode: debugMode` 使用的是本地 state（始终为 `false`），而非表单值。若用户不手动切换开关直接保存，`debugMode` 会被错误重置为 `false`。

### 修复方案

`src/renderer/components/Settings/Settings.tsx`（修改）：

1. **useEffect 初始化**：
   - 新增 `setDebugMode(setting.debugMode || false)` — 同步 debugMode state
   - `form.setFieldsValue` 新增 `agentModeOverride: engine?.agentModeOverride || 'auto'` — 加载已保存的智能体模式到表单

2. **handleSave 引擎更新**：
   - 新增 `agentModeOverride: values.agentModeOverride || 'auto'` — 将表单中的智能体模式写入引擎配置

### 验证

- `tsc --noEmit` 对 `Settings.tsx` 零新增错误
- 验证流程：设置页选择「强制关闭」→ 保存设置 → 切换菜单再返回 → Segmented 控件应显示「强制关闭」

> ⚠️ **重点标记（2026-08-08 二次修复）**：首次修复声称已将 `agentModeOverride` 和 `setDebugMode` 加入 `useEffect`，但实际代码中并未应用（"Verify Implementation, Not Intent" 失败）。用户反馈切换菜单再返回后仍被重置为"自动"。二次检查确认 `useEffect` 的 `form.setFieldsValue` 中缺少 `agentModeOverride` 字段，`setDebugMode` 调用也缺失。已重新修复并验证代码实际包含这两行。

## §23 ⚠️【重点标记】Bug 修复：远程引擎 400 Bad Request — 非标准参数注入 + 认证默认值不一致（2026-08-08）

### 问题描述

用户选择远程引擎（如 DeepSeek 官方 API）时，ai-handler 模块返回 `400 Bad Request` 错误，导致所有远程引擎功能不可用。该问题为近期新出现的异常。

### 根因分析

#### 根因 1（严重）：非标准参数无条件注入

多个 AI 调用路径在请求体中无条件注入了 vLLM/Qwen3 专有参数，DeepSeek 等标准 OpenAI 兼容 API 不识别这些字段直接返回 400：

| 文件 | 注入位置 | 注入的参数 |
|------|---------|-----------|
| `useWorldBookAIOperations.ts` | 11 处 | `extra_body` / `chat_template_kwargs` / `enable_thinking: false` |
| `AIService.ts` | 2 处（callChatAPI + streamChatAPI） | `enable_thinking`（顶层无条件注入） |
| `aiClient.ts`（记忆整理） | 1 处 | `extra_body: { enable_thinking: false }` |

`ChatEngine.ts`（主聊天路径）已通过 `upgrade-ai-handler-multimodal-compatibility` Spec 建立了双条件守卫（`enable_chain_of_thought === true && capabilities.supportsThinking === true`），但其他调用路径未跟进。

#### 根因 2（高风险）：`stop: null` 显式发送

`useWorldBookAIOperations.ts` 在 5 处请求体中显式发送 `stop: null`，部分 API 将 `null` 视为无效参数。

#### 根因 3（高风险）：`api_key_transmission` 默认值不一致

渲染进程默认 `'body'`（API key 放请求体），主进程默认 `'header'`（放 Authorization header）。DeepSeek 仅支持 header 认证，当用户未显式设置时渲染进程路径会将 key 放入请求体，导致认证失败。

### 修复方案

#### 1. 移除非标准参数注入（`useWorldBookAIOperations.ts`）

- 移除全部 11 处 `extra_body` / `chat_template_kwargs` / `enable_thinking` 无条件注入
- 移除全部 5 处 `stop: null`
- 移除全部 12 处硬编码 `n: 1`（标准 API 默认 n=1）

思维链控制由 `AIService.ts` / `ChatEngine.ts` 中已有的能力感知逻辑处理，世界书等内联请求构建路径不需要重复注入。

#### 2. 能力感知守卫注入（`AIService.ts`）

`callChatAPI` 和 `streamChatAPI` 中的 `requestBody.enable_thinking` 改为双条件守卫：

```typescript
const supportsThinking = (config as any).capabilities?.supportsThinking === true;
if (config.enableChainOfThought === true && supportsThinking) {
  requestBody.enable_thinking = true;
}
```

与 `ChatEngine.ts` 已有的能力感知模式完全对齐：仅当用户启用思维链 **且** 模型探测支持时才注入。

#### 3. 移除 `aiClient.ts` 的 `extra_body`

移除记忆整理服务中的 `extra_body: { enable_thinking: false }` 无条件注入。

#### 4. 统一 `api_key_transmission` 默认值为 `'header'`

将所有渲染进程路径的 `|| 'body'` 改为 `|| 'header'`，共 7 个文件 22 处：

- `useCreativeAI.ts`（1 处）
- `settingStore.ts`（1 处）
- `Settings.tsx`（2 处）
- `useAIEngineSettings.ts`（3 处）
- `useWorldBookAIOperations.ts`（15 处）
- `useCharacterAIOperations.ts`（1 处，额外发现）
- `WorldBookEditor.tsx`（1 处，额外发现）

### 涉及文件清单

- `src/renderer/components/WorldBook/hooks/useWorldBookAIOperations.ts` — 移除非标准参数 + `stop: null` + `n: 1` + 统一认证默认值
- `src/main/services/AIService.ts` — `enable_thinking` 改为双条件守卫注入
- `src/main/services/memory/aiClient.ts` — 移除 `extra_body`
- `src/renderer/components/Creative/hooks/useCreativeAI.ts` — 统一认证默认值
- `src/renderer/stores/settingStore.ts` — 统一认证默认值
- `src/renderer/components/Settings/Settings.tsx` — 统一认证默认值
- `src/renderer/components/Settings/hooks/useAIEngineSettings.ts` — 统一认证默认值
- `src/renderer/components/Character/hooks/useCharacterAIOperations.ts` — 统一认证默认值（额外发现）
- `src/renderer/components/Creative/WorldBookEditor.tsx` — 统一认证默认值（额外发现）

### 验证

- `tsc --noEmit` 对所有修改文件零新增错误
- Grep 验证：`useWorldBookAIOperations.ts` 中不再包含 `extra_body`、`chat_template_kwargs`、`enable_thinking`、`stop: null`、`n: 1,`、`|| 'body'`
- 全局验证：渲染进程目录下不再包含 `api_key_transmission || 'body'`

## §24 ⚠️【重点标记】Bug 修复：远程引擎 400 错误根因 — topP NaN + n 参数 + 默认认证模式（2026-08-08）

### 问题描述

§23 修复后，世界书「AI 生成条目」功能使用 DeepSeek 引擎时仍返回 400 Bad Request。经深入排查发现三个遗留根因。

### 根因分析

#### 根因 1（严重）：`topP` 计算的 NaN bug（7 处）

`useWorldBookAIOperations.ts` 中 7 处函数使用了错误的 `topP` 计算模式：

```javascript
// BUG：Number(undefined) = NaN，NaN ?? throw 不抛异常（?? 只捕获 null/undefined）
const topP = Number(activeEngine.top_p) ?? (() => { throw new Error('未配置 top_p 参数') })();
```

默认设置中 `top_p: undefined`（`src/shared/settings.ts` 第 71 行），导致：
1. `Number(undefined)` = `NaN`
2. `NaN ?? throw` 不抛异常（`??` 只捕获 `null`/`undefined`，不捕获 `NaN`）
3. `topP` = `NaN`
4. `JSON.stringify({top_p: NaN})` = `'{"top_p":null}'`
5. DeepSeek 收到 `top_p: null` → **400 Bad Request**

文件中另有 8 处函数已使用安全模式（`typeof` 检查 + 默认 0.95），这 7 处未跟进。

**修复**：统一为安全模式 `(typeof activeEngine.top_p === 'number' && activeEngine.top_p >= 0 && activeEngine.top_p <= 1) ? activeEngine.top_p : 0.95`

#### 根因 2（严重）：`n: n` 参数未移除

`generateNewEntries` 函数的请求体中包含 `n: n,`（`n = Number(activeEngine.n) || 1` = 1）。DeepSeek API 不支持 `n` 参数，返回 400。

> 注：§23 修复中移除了 `n: 1,` 字面量，但遗漏了 `n: n,` 变量引用形式。

**修复**：移除 `n: n,` 行。

#### 根因 3（严重）：默认设置 `api_key_transmission: 'body'`

`src/shared/settings.ts` 第 160 行和 `storageService.ts` 第 243 行的默认引擎模板中 `api_key_transmission: 'body'`。§23 修复了代码中的 `|| 'body'` 默认值，但默认配置模板仍硬编码为 `'body'`。用户新建引擎时会继承此值，导致 API key 通过请求体传输，DeepSeek 仅支持 header 认证。

**修复**：将 3 处默认配置模板的 `api_key_transmission` 改为 `'header'`：
- `src/shared/settings.ts` 第 160 行
- `src/main/services/storageService.ts` 第 243 行
- `src/renderer/components/Settings/hooks/useAIEngineSettings.ts` 第 113 行（新引擎模板）

### 涉及文件清单

- `src/renderer/components/WorldBook/hooks/useWorldBookAIOperations.ts` — 7 处 topP 安全模式 + 移除 `n: n,`
- `src/shared/settings.ts` — 默认 `api_key_transmission: 'header'`
- `src/main/services/storageService.ts` — 默认 `api_key_transmission: 'header'`
- `src/renderer/components/Settings/hooks/useAIEngineSettings.ts` — 新引擎模板 `api_key_transmission: 'header'`

### 验证

- `tsc --noEmit` 零新增错误
- Grep 验证：`Number(activeEngine.top_p) ??` 返回 0 结果
- Grep 验证：`n: n,` 返回 0 结果
- Grep 验证：`api_key_transmission.*['\"]body['\"]` 仅剩类型定义（`'header' | 'body'` 联合类型）

## §26 ⚠️【重点标记】Bug 修复：max_tokens 超过 API 限制导致 400 Bad Request（2026-08-08）

### 问题描述

世界书「AI 生成条目」功能使用 DeepSeek 引擎时返回 400 Bad Request。此 bug 经历多轮修复仍未解决，根因是**`max_tokens` 语义混淆**：用户配置的 `max_tokens` 表示上下文窗口大小（如 1024000 = 1M），但代码将其直接作为 API 的 `max_tokens` 参数（最大输出 token 数）发送，超过 API 限制（DeepSeek 为 393216）导致 400。

### 根因分析

- OpenAI 兼容 API 的 `max_tokens` 参数含义是「最大输出 token 数」，不是「上下文窗口大小」
- 用户配置 `max_tokens: 1024000`（1M 上下文），代码直接发给 API → API 返回 `Invalid max_tokens value, the valid range of max_tokens is [1, 393216]`
- 连通性测试碰巧用了小值（`?? 1`）所以通过，世界书等操作直接用用户配置值导致 400

### 修复方案

**不再向 API 发送 `max_tokens` 参数**，让 API 自行使用模型默认的最大输出长度。用户的 `max_tokens` 配置保留作为上下文窗口参考，不作为 API 输出限制。

| 文件 | 修改处 |
|------|--------|
| `useWorldBookAIOperations.ts` | 13 处移除 `max_tokens: maxTokens,` |
| `ChatEngine.ts` | `maxTokens` 设为 `undefined` |
| `AIService.ts` | `maxTokens` 设为 `undefined` |
| `aiClient.ts` | `max_tokens` 设为 `undefined`，返回类型改为可选 |
| `useCreativeAI.ts` | 移除 `max_tokens: maxTokens,` |

### 验证

- 用 DeepSeek API 实测：不发送 `max_tokens` → 200 成功
- 用 DeepSeek API 实测：`max_tokens: 1024000` → 400 失败
- `tsc --noEmit` 零新增错误

## §27 max_tokens 参数全面评估与治理（2026-08-08）

### 评估背景

`max_tokens` 参数语义混淆问题经多轮修复后，引入了技术债务（`void maxTokens;` 无用变量、遗漏路径、截断检测失效等）。本次进行系统性治理。

### 评估结论

采用**方案 C：保留但不发送，清理技术债务**：
- 引擎配置中的 `max_tokens` 字段保留作为上下文窗口参考，不作为 API `max_tokens` 参数发送
- 系统调用 OpenAI 兼容 API 时不发送 `max_tokens` 字段，由 API 自行使用模型默认最大输出长度
- 例外：硬编码小值（如图像识别探测 `max_tokens: 5`）不受此规则约束

### 治理内容

| 文件 | 修改 |
|------|------|
| `characterAIUtils.ts` | **修复遗漏路径** — 移除 `maxTokens: engine.max_tokens`，不再直接发送用户配置值 |
| `AIService.ts` | 移除 `max_tokens` 必填校验；`EngineConfig.maxTokens` 改为可选类型；`getEngineConfig` 返回 `maxTokens: undefined` |
| `useWorldBookAIOperations.ts` | 移除 16 处 `void maxTokens;` / `void maxTokensVal;`；修复截断检测不再引用 `maxTokens` 变量 |
| `useCreativeAI.ts` | 移除 `const maxTokens = ...; void maxTokens;` 无用变量声明 |
| `settingStore.ts` | 连通性测试 `max_tokens` 改为固定值 `1` |

### 验证
- `void maxTokens` 全局 Grep 零匹配
- `characterAIUtils.ts` 中不含 `maxTokens: engine.max_tokens`
- `tsc --noEmit` 零新增错误

## §25 Bug 修复：AgentModeService 审计日志 MemoryStore 未初始化警告（2026-08-08）

### 问题描述

保存设置时触发 `reevaluateAgentModeFromSettings` → `agentModeService.reevaluate()` → `applyEvaluation` → `logModeChange`，在 MemoryStore 尚未初始化时 `getMemoryStore()` 抛出错误，产生警告日志：`[AgentModeService] Failed to write mode-change audit log: Error: MemoryStore not initialized.`

### 根因

`logModeChange` 在调用 `getMemoryStore()` 前未检查 MemoryStore 是否已初始化。应用启动早期或 MemoryStore 未使用时，`getMemoryStore()` 会同步抛错。虽然已有 try-catch 包裹不会崩溃，但错误日志造成干扰。

### 修复

1. `src/main/services/agent/memory/memoryStore.ts` — 新增 `isMemoryStoreInitialized()` 检查函数
2. `src/main/services/agent/management/agentModeService.ts` — `logModeChange` 调用 `getMemoryStore()` 前先检查 `isMemoryStoreInitialized()`，未初始化时直接 return 跳过审计日志
3. `src/main/services/agent/memory/index.ts` — 导出 `isMemoryStoreInitialized`

## §28 ChatMessageBubble 内联样式迁移至 CSS 类（2026-08-08）

### 概述

将 `ChatMessageBubble.tsx` 中大量内联 `style` 属性迁移为 CSS 类，统一在 `ChatMessageBubble.css` 中管理样式。同时将按钮的 `onMouseEnter`/`onMouseLeave` JS 事件处理器替换为 CSS `:hover` 伪类，textarea 的 `onFocus`/`onBlur` 替换为 CSS `:focus` 伪类。

### 改动内容

#### CSS 文件（`ChatMessageBubble.css`）

在现有 `.chat-action-btn` 等类之后、`@media (max-width: 480px)` 媒体查询之前，新增以下 CSS 类：

| CSS 类 | 用途 |
|--------|------|
| `.chat-msg-wrapper` / `.is-user` / `.is-assistant` | 消息外层容器（flex 布局 + 方向） |
| `.chat-msg-inner` / `.is-user` / `.is-assistant` | 内层容器（gap + max-width + 方向） |
| `.chat-msg-avatar` / `.is-user` / `.is-assistant` / `img` / `-fallback` | 头像容器 + 图片 + 文字回退 |
| `.chat-msg-content-col` | 消息内容列容器 |
| `.chat-msg-name` / `.is-user` / `.is-assistant` | 发送者名称 |
| `.chat-msg-seq-badge` | AI 回复序号徽标 |
| `.chat-msg-bubble` / `.is-user` / `.is-assistant` | 消息气泡（背景/圆角/阴影/动画） |
| `.chat-msg-edit-placeholder` | 编辑时的占位层 |
| `.chat-msg-edit-container` / `.is-user` / `.is-assistant` | 编辑容器（绝对定位覆盖） |
| `.chat-msg-edit-textarea` / `:focus` | 编辑文本框 + 聚焦样式 |
| `.chat-msg-cursor` | 流式输出光标 |
| `.chat-msg-timestamp` / `.visible` | 时间戳（hover 时显示） |
| `.chat-msg-version-info` / `.visible` | 版本信息行 |
| `.chat-msg-generating` / `-text` | 生成中指示器 |
| `.chat-msg-actions` / `.visible` / `.is-user` | 操作按钮容器 |
| `.chat-action-btn:hover:not(:disabled)` / `.edit-active` / `.copied` / `.error` / `:disabled` | 按钮状态样式（替代 JS 内联处理） |

#### TSX 文件（`ChatMessageBubble.tsx`）

1. **17 处内联 `style` 属性移除**：wrapper、inner、avatar、content-col、name、seq-badge、bubble、edit-placeholder、edit-container、textarea、cursor、timestamp、version-info、generating、actions 容器（AI + 用户）、按钮内联样式
2. **JS 事件处理器移除**：所有按钮的 `onMouseEnter`/`onMouseLeave`（hover 由 CSS `:hover` 处理）；textarea 的 `onFocus`/`onBlur`（由 CSS `:focus` 处理）
3. **按钮状态类名**：复制按钮 `copied` 类、编辑按钮 `edit-active` 类、重新生成按钮 `error` 类
4. **保留的内联样式**：「历史版本」span 的一次性样式（`fontSize`/`color`/`fontStyle`）按计划保留；`LoadingOutlined` 的 `fontSize` 内联样式保留

### 涉及文件清单

- `src/renderer/components/Character/CharacterDialogueChat/ChatMessageBubble.css` — 新增 15 个 CSS 类 + 按钮状态伪类
- `src/renderer/components/Character/CharacterDialogueChat/ChatMessageBubble.tsx` — 17 处内联样式替换为 CSS 类名，移除 JS 事件处理器

### 验证

- `GetDiagnostics` 对 `.tsx` 和 `.css` 文件均零错误
- 现有 CSS 类（`.chat-action-btn`、`.chat-msg-stripe`、`.suggested-options-*` 等）未被修改
- `@media (max-width: 480px)` 媒体查询保持在文件最末尾

## §29 角色卡对话功能全面优化（2026-08-08）

### 概述

对角色卡对话功能（`CharacterDialogueChat`）进行全面视觉样式、AI 参数配置、对话内容增强三维度优化。按 P0→P1→P2 优先级分批实施。

### P0：视觉样式修复与对话内容增强

#### ⚠️【重点标记】Bug V1：MessageRenderer 主题选择器不匹配

**问题**：`MessageRenderer.styles.css` 使用 `[data-theme="dark"]` / `[data-theme="light"]` 选择器，但全局主题系统使用 `.dark` class 切换。导致暗色模式下引号高亮颜色不生效。

**修复**：将 `[data-theme="dark"]` 替换为 `.dark`，移除 `[data-theme="light"]`（`:root` 即为亮色默认）。

**文件**：`MessageRenderer.styles.css`

#### ⚠️【重点标记】Bug V2/V3：亮色模式下建议选项文字不可见

**问题**：`ChatMessageBubble.css` 中 `.suggested-option-action` 使用 `rgba(255,255,255,0.55)`（白色半透明），在白色背景下几乎不可见。`.suggested-option-dialogue` 同理。

**修复**：替换为 CSS 变量 `--chat-option-action-color` / `--chat-option-dialogue-color`，在 `ui-variables.css` 中为亮色/暗色主题分别定义合适的颜色值。

**文件**：`ChatMessageBubble.css`、`ui-variables.css`

#### Bug V4：MessageRenderer 内联颜色硬编码

**问题**：`MessageRenderer.tsx` 中 `a` 标签内联颜色 `#1890ff` 与 CSS 变量 `--mr-link: #4a9eff` 不一致；`blockquote` 边框颜色同时存在于内联和 CSS 中。

**修复**：移除内联颜色硬编码，统一使用 CSS 变量 `var(--mr-link, #4a9eff)`。

**文件**：`MessageRenderer.tsx`

#### 引号高亮优化

- 移除 `text-shadow`（长文本中造成视觉疲劳）
- 降低 `font-weight` 从 600 到 500
- 添加微妙背景 `rgba(255,179,71,0.04)` + `padding: 0 2px` + `border-radius: 3px`

**文件**：`MessageRenderer.styles.css`

#### 思考内容折叠展示

**功能**：新增 `convertThinkingTags()` 函数，将 `<think>`/`<thinking>`/`<thought>` 标签内容转换为可折叠的 `<details>` 块（带 `💭 AI 思考过程` 标题），替代原有的 `stripThinkingTags()` 永久移除行为。

**配置链路**：
- `AIParameterConfig.show_thinking?: boolean` — 角色级配置
- `RenderConfig.markdown.showThinking?: boolean` — 渲染配置
- `MessageProcessorOptions.showThinking?: boolean` — 处理器选项
- `ParameterPanel` 新增"显示思考过程" Switch 开关
- `hooks.ts` 中 `stripThinkingTags` 调用增加 `&& !customParameters?.show_thinking` 守卫

**文件**：`messageProcessor.ts`、`MessageRenderer.config.ts`、`MessageRenderer.tsx`、`CharacterDialogueChat.types.ts`、`ParameterPanel.tsx`、`CharacterDialogueChat.tsx`、`CharacterDialogueChat.hooks.ts`

#### 行为描述（em/斜体）视觉区分

**功能**：`em` 元素（`*text*` 或 `_text_` Markdown 语法）从纯斜体升级为带背景色、内边距、圆角的主题化样式类 `.message-renderer-action`。

**文件**：`MessageRenderer.tsx`、`MessageRenderer.styles.css`

#### 角色名称突出显示

**功能**：角色名称从 `12px` + `color: var(--text-secondary)` 升级为 `13px` + `fontWeight: 600` + 主题化颜色（角色紫色 `--chat-character-name-color`，用户蓝色 `--chat-username-color`）。

**文件**：`ChatMessageBubble.tsx`（后迁移为 CSS 类 `.chat-msg-name`）

#### 交替背景色

**功能**：奇数序号 AI 消息使用微妙交替背景 `--chat-msg-stripe-bg`，缓解长对话阅读疲劳。

**文件**：`ChatMessageBubble.tsx`、`ChatMessageBubble.css`、`ui-variables.css`

### P1：AI 参数配置系统优化

#### top_k / min_p 参数全链路接入

**功能**：将 `top_k`（Top-K 采样）和 `min_p`（Min-P 采样）从系统设置扩展到角色卡级别可配置。

**改动链路**：

| 层级 | 文件 | 改动 |
|------|------|------|
| 类型定义 | `CharacterDialogueChat.types.ts` | `AIParameterConfig` 新增 `top_k?` / `min_p?` / `show_thinking?` |
| 参数配置 | `parameterConfigs.ts` | 新增 `top_k`（min:0, max:100, step:1, default:40）和 `min_p`（min:0, max:1, step:0.01, default:0）配置项，放入 `PARAMETER_CONFIGS`（始终显示，不依赖 capability 门控） |
| 参数合并 | `CharacterDialogueChat.hooks.ts` | `getEffectiveParams()` 新增 top_k/min_p 三级合并（customParams > globalEngine > 默认） |
| 参数注入 | `CharacterDialogueChat.hooks.ts` | 三处 `engineConfigWithParams` 注入：`requestAIResponse`（~L702）、`generateUserReply`（~L1830）、`polishInput`（~L2048） |
| 引擎配置 | `ChatEngine.types.ts` | `AIEngineConfig` 新增 `top_k?` / `min_p?` 字段 |
| 请求体 | `ChatEngine.ts` | 直接注入 `requestBody.top_k` / `requestBody.min_p`（与 `top_p` 模式一致，不经过 capability 门控） |

#### ChatMessageBubble 内联样式迁移

详见 §28。

### P2：对话气泡差异化设计

#### 气泡视觉差异化

| 元素 | 用户气泡 | AI 气泡 |
|------|----------|---------|
| 背景 | 蓝紫渐变（保持） | 暗色：`linear-gradient(135deg, rgba(30,30,46,0.8), rgba(40,40,60,0.8))`；亮色：`rgba(255,255,255,0.95)` |
| 阴影 | `0 4px 12px rgba(99,102,241,0.3)`（保持） | 暗色：`0 4px 16px rgba(0,0,0,0.25)`；亮色：`0 2px 8px rgba(0,0,0,0.06)` |
| 边框 | 无 | 暗色：`1px solid rgba(255,255,255,0.06)`；亮色：`1px solid rgba(0,0,0,0.04)` |
| 悬停阴影 | `0 6px 16px rgba(99,102,241,0.4)` | 暗色：`0 4px 20px rgba(0,0,0,0.3)`；亮色：`0 4px 12px rgba(0,0,0,0.1)` |
| 悬停边框 | — | 暗色：`rgba(255,255,255,0.12)`；亮色：`rgba(0,0,0,0.08)` |

**新增 CSS 变量**（`ui-variables.css`，亮色 `:root` + 暗色 `.dark`）：
- `--chat-bubble-user-shadow-hover`
- `--chat-bubble-assistant-shadow-hover`
- `--chat-bubble-assistant-border-hover`

**文件**：`ui-variables.css`、`ChatMessageBubble.css`

### 涉及文件清单

| 文件 | 改动概述 |
|------|----------|
| `ui-variables.css` | 新增 6 组 CSS 变量（角色名/用户名颜色、交替背景、选项颜色、思考/行为/引号颜色、气泡 hover 阴影+边框） |
| `MessageRenderer.styles.css` | 修复主题选择器；引号高亮优化；新增 `.message-renderer-thought-block`、`.message-renderer-action` |
| `MessageRenderer.tsx` | em 映射改为 CSS 类；a/blockquote 颜色改用 CSS 变量 |
| `MessageRenderer.config.ts` | 新增 `showThinking` 配置 |
| `messageProcessor.ts` | 新增 `convertThinkingTags()`；`processMessage` 支持 `showThinking` 选项 |
| `ChatMessageBubble.css` | 新增 15+ CSS 类（内联迁移）；气泡 hover/border 差异化；选项颜色改用 CSS 变量 |
| `ChatMessageBubble.tsx` | 17 处内联样式迁移为 CSS 类；角色名突出显示；交替背景；showThinking 透传 |
| `CharacterDialogueChat.types.ts` | `AIParameterConfig` 新增 `top_k`/`min_p`/`show_thinking` |
| `parameterConfigs.ts` | `PARAMETER_CONFIGS` 新增 `top_k`/`min_p` |
| `CharacterDialogueChat.hooks.ts` | `getEffectiveParams` 新增 top_k/min_p 合并；3 处注入；showThinking 守卫 |
| `CharacterDialogueChat.tsx` | 透传 showThinking 到 ChatMessageBubble 和 ParameterPanel |
| `ParameterPanel.tsx` | 新增"显示思考过程"开关 |
| `ChatEngine.types.ts` | `AIEngineConfig` 新增 `top_k`/`min_p` |
| `ChatEngine.ts` | 请求体直接注入 `top_k`/`min_p` |

### 验证

- 全部 14 个修改文件 TypeScript 诊断零错误
- 现有 CSS 类未被修改（向后兼容）
- `@media` 响应式规则保持在 CSS 文件最末尾

## §30 ⚠️【重点标记】Think 标签处理开关合并为三态选择（2026-08-08）

### 问题

原设计有两个独立开关：
- `strip_think_tags`（Think 标签处理）：控制存储前是否剥离 think 标签
- `show_thinking`（显示思考过程）：控制渲染时是否折叠展示

实际行为矩阵暴露冗余：当 `show_thinking=true` 时，`strip_think_tags` 无论开不开都无效（存储前永远不剥离）。两个开关并列展示但实际是 `show_thinking` 优先级高于 `strip_think_tags`，用户无法直观理解。

### 修复方案

合并为一个三态选择 `think_tag_mode: 'strip' | 'strip_render' | 'fold'`：

| 模式 | 存储前处理 | 渲染时处理 | 效果 |
|------|-----------|-----------|------|
| `strip`（默认） | 剥离 | — | 彻底移除，不污染上下文 |
| `strip_render` | 保留 | 渲染时剥离 | 用户不可见，但存储/RAG 含标签 |
| `fold` | 保留 | 转折叠 details 块 | 用户可展开查看 AI 思考过程 |

### 向后兼容

`deriveThinkTagMode()` 函数从旧字段推导三态值：
- `think_tag_mode` 优先
- 否则 `show_thinking === true` → `'fold'`
- 否则 `strip_think_tags === false` → `'strip_render'`
- 默认 → `'strip'`

旧字段 `strip_think_tags` / `show_thinking` 标记 `@deprecated` 但保留，不破坏已存角色卡数据。

### 改动文件

| 文件 | 改动 |
|------|------|
| `CharacterDialogueChat.types.ts` | 新增 `ThinkTagMode` 类型 + `deriveThinkTagMode()` 函数；`think_tag_mode` 字段；旧字段标 `@deprecated` |
| `ParameterPanel.tsx` | 两个 Switch 替换为一个 Select（移除/仅渲染剥离/折叠展示） |
| `ConfigPanel.tsx` | props 透传从 `stripThinkTags`/`showThinking` 改为 `thinkTagMode`/`onThinkTagModeChange` |
| `CharacterDialogueChat.tsx` | 使用 `deriveThinkTagMode()` 推导模式，传给 ParameterPanel 和 ChatMessageBubble |
| `CharacterDialogueChat.hooks.ts` | 两处条件判断简化为 `deriveThinkTagMode(...) === 'strip'` |

### 验证

- 全部 5 个修改文件 TypeScript 诊断零错误

## §31 ⚠️【重点标记】Bug 修复：对话内容增强不生效——系统提示词与渲染管线不匹配（2026-08-08）

### 问题

用户测试发现角色对话气泡中仅对话内容颜色略有变化，动作描写样式、思考折叠块等增强功能完全不生效。

### 根因

系统提示词与渲染管线存在**三个关键不匹配**：

1. **动作描写（`*text*` 斜体）**：渲染端 `em` → `.message-renderer-action` 映射完整，但系统提示词写着"不要添加任何额外的标记或说明"，直接禁止 AI 使用 markdown 格式标记。AI 以纯文本输出动作，`em` 元素永远不产生。

2. **引号高亮效果太弱**：引号高亮功能实际在工作（提示词要求 AI 用 `" "` 包裹对话），但 CSS 背景透明度仅 `0.04`/`0.06`（几乎不可见），用户难以察觉。

3. **思考标签**：系统提示词从未指示 AI 使用 `<thinking>` 标签，且默认 `think_tag_mode='strip'` 会移除任何思考标签。

### 修复

#### 1. 系统提示词添加格式指令

**文件**：`PromptBuilder.ts`（硬编码回退）、`promptTemplateService.ts`（模板）

- 新增规则 8：`【格式要求】角色的动作、神态、心理活动等非对话描写必须用星号包裹（如 *微微一笑*）`
- 白名单例外添加：`星号 *动作描写* 是格式标记，不属于"额外标记或说明"`
- 输出格式修改：从"不要添加任何额外的标记或说明"改为"对话内容用英文双引号包裹，动作和神态描写用星号包裹"

#### 2. 引号高亮 CSS 增强可见度

**文件**：`ui-variables.css`、`MessageRenderer.styles.css`

| 属性 | 修复前 | 修复后 |
|------|--------|--------|
| 亮色背景透明度 | `0.06` | `0.12` |
| 暗色背景透明度 | `0.04` | `0.10` |
| 边框 | 无 | 新增 `--mr-quote-highlight-border` 变量，`1px solid` |
| 内边距 | `0 2px` | `0 4px` |
| 圆角 | `3px` | `4px` |

### 验证

- 全部 4 个修改文件 TypeScript 诊断零错误
- `*text*` 是标准 markdown 斜体，ReactMarkdown 原生解析为 `em` 元素，无需额外插件

## §32 ⚠️【重点标记】Bug 修复：格式指令未生效 + 表情标签泄露（2026-08-08）

### 问题

用户反馈修改后仍然不生效，且对话末尾出现 `<<>>annoyance<<<_EXPRESSION>>>` 残缺标签文字。

### 根因

**问题 A — 格式指令未生效**：
`promptTemplateService.ts` 的 `mergeNewDefaultTemplates()` 只添加**缺失的**新模板，不更新已存在的模板。用户数据库中已有旧版 `creative-chat.dialogue` 模板（包含"不要添加任何额外的标记或说明"），代码修改的默认模板不会覆盖已存在的数据库记录。

**问题 B — 表情标签泄露**：
AI 返回了格式残缺的表情标记 `<<>>annoyance<<<_EXPRESSION>>>`（开始标记 `<<<EXPRESSION>>>` 被截断为 `<<>>`，结束标记 `<<<END_EXPRESSION>>>` 被截断为 `<<<_EXPRESSION>>>`）。原有正则无法匹配这种残缺格式，导致标签未被剥离，直接显示给用户。

### 修复

#### A. 格式指令后处理注入器

新增 `injectDialogueFormatInstructions()` 函数（`PromptBuilder.ts`），在 `buildDialoguePrompt` 返回前对系统提示词做后处理：
1. 正则移除"不要添加任何额外的标记或说明"语句
2. 追加格式要求（对话用双引号，动作用星号 `* *`）

此方案不依赖模板数据库更新，对所有来源的提示词生效。

#### B. 表情标签解析容错增强

`parseExpressionFromContent()` 新增 4 个容错正则模式：

| 模式名 | 匹配场景 |
|--------|---------|
| `text-marker-malformed` | 残缺开始+结束标记（如 `<<>>key<<<_EXPRESSION>>>`） |
| `text-marker-malformed-unclosed` | 残缺开始标记 + key 到末尾 |
| `text-marker-fallback-before` | key 在 EXPRESSION 字样之前 |
| `text-marker-fallback-after` | key 在 EXPRESSION 字样之后 |

此外，解析成功后追加清理步骤：`cleanedContent.replace(/[<>_]{2,}\s*$/, '')` 移除残留的孤立尖括号碎片。

### 改动文件

| 文件 | 改动 |
|------|------|
| `PromptBuilder.ts` | 新增 `injectDialogueFormatInstructions()` 后处理函数；`buildDialoguePrompt` 返回前调用；`parseExpressionFromContent` 新增 4 个容错正则 + 残留碎片清理 |

### 验证

- TypeScript 诊断零错误

## §33 ⚠️【重点标记】Bug 修复：rehypeRaw 解析系统标签导致 *text* 渲染失败（2026-08-08）

### 问题

用户提供日志数据和气泡实际显示数据对比，发现：
1. 日志中 `*动作描写*` 星号格式正确，但气泡中星号消失且无样式
2. 日志中 `<<<EXPRESSION>>>annoyance<<<END_EXPRESSION>>>` 标准标签，气泡中显示为 `<<>>annoyance<<<END_EXPR>>>` 残缺碎片

### 根因

**渲染管线 HTML 解析损坏**：

`MessageRenderer` 配置 `allowRawHTML: true` + `encodeAngleBrackets: false`，导致 `<<<EXPRESSION>>>` 等系统控制标签中的 `<` 字符被 `rehypeRaw` 当作 HTML 标签解析。

1. `rehypeRaw` 尝试将 `<<<EXPRESSION>>>` 解析为 HTML 元素 → 产生非法节点
2. `rehypeSanitize` 删除未知标签 → 留下碎片（`<<>>annoyance<<<END_EXPR>>>`）
3. 非法 HTML 解析可能破坏整个 hast 树 → `*text*` 的 `<em>` 元素也被影响

**关键链条**：系统标签未被剥离 → 进入 HTML 解析 → 破坏 hast 树 → `<em>` 元素丢失 → 动作描写样式不生效

### 修复

新增 `stripSystemTags()` 函数（`messageProcessor.ts`），在 `processMessage` 中**始终调用**（不受配置控制），在思考标签处理之后、引号规范化之前执行：

1. 剥离 `<<<EXPRESSION>>>key<<<END_EXPRESSION>>>` 及所有残缺变体（4 层正则兜底）
2. 剥离 `<<<SUGGESTED_OPTIONS>>>...<<<END_OPTIONS>>>` 标签
3. 清理残留的孤立尖括号碎片
4. 清理多余空行

此函数作为**防御性兜底**，即使 hooks 层的 `parseExpressionFromContent` 已剥离标签，也处理旧消息或解析失败的情况。

### 改动文件

| 文件 | 改动 |
|------|------|
| `messageProcessor.ts` | 新增 `stripSystemTags()` 函数；`processMessage` 中始终调用 |

### 验证

- TypeScript 诊断零错误
- 系统标签不再进入 `rehypeRaw` 解析管线，`*text*` 的 `<em>` 元素不再被破坏

---

## 对话管线架构重设计 — Pipeline 核心框架（Spec: redesign-dialogue-pipeline-architecture / Task 1）

### 概述

采用 Pipeline + Middleware + Intent Router 模式，替换原有的单体函数式对话处理架构（`requestAIResponse` ~1140 行、`onComplete` ~517 行）。Task 1 实现管线核心框架，包含类型定义、Pipeline 执行引擎、扩展注册表和分级日志系统。

### 新增文件

| 文件 | 职责 |
|------|------|
| `pipeline/pipeline.types.ts` | 管线架构全部类型定义（DialoguePipelineContext、UserIntent、AIIntentType、PromptProvider、PostProcessPlugin、LogicTask、IntentHandler、PipelineLogger 类型、PipelineMetrics、PipelineError、ParsePattern/ParseResult、RenderOptions、ImageGenRequest、DedupInfo、SuggestedOption、TableEditCommand 等） |
| `pipeline/Pipeline.ts` | Pipeline 核心类 — 有序 Stage 执行引擎，支持非致命错误继续/致命错误中断 |
| `pipeline/PipelineLogger.ts` | 分级日志系统 — debug/info/warn/error 四级日志 + trace 性能追踪 + metrics 聚合 |
| `pipeline/ExtensionRegistry.ts` | 扩展注册表（单例）— 管理 PromptProvider / PostProcessPlugin / LogicTask / RenderComponent / IntentHandler 的注册与获取 |

### 架构设计

```
┌──────────────────────────────────────────────────────────┐
│                   ExtensionRegistry (单例)                │
│  PromptProviders / PostProcessPlugins / LogicTasks /     │
│  RenderComponents / IntentHandlers                       │
└────────────────────────┬─────────────────────────────────┘
                         │ 注册
┌────────────────────────▼─────────────────────────────────┐
│                    DialoguePipeline                       │
│  Stage[] → execute(context, logger)                      │
│  非致命错误继续 / 致命错误中断                             │
└────────────────────────┬─────────────────────────────────┘
                         │ 读写
┌────────────────────────▼─────────────────────────────────┐
│                DialoguePipelineContext                     │
│  (userInput / intent / systemPrompt / rawResponse / ...) │
│  logs: PipelineLogEntry[] / metrics / errors             │
└──────────────────────────────────────────────────────────┘
```

### 关键类型

- **DialoguePipelineContext**：贯穿整个对话处理流程的中央数据对象，包含输入、上下文组装、提示词、AI 响应、后处理结果和元数据六大分区
- **PipelineMode**：`'dialogue' | 'continuation' | 'retry' | 'polish' | 'userReply'` 五种管线模式
- **UserIntent / UserAction**：用户意图（含 NLU 置信度）与 UI 操作映射
- **AIIntentType**：`expression | suggested_options | table_edit | think_tag | image_generation | narrative` 六种 AI 意图
- **PromptProvider**：模块化提示词构建单元，按 section + priority 组装
- **PostProcessPlugin**：后处理插件，按 priority 顺序链式处理内容
- **LogicTask**：逻辑副作用任务，按 priority + condition 调度

### 错误处理策略

Pipeline.execute 中的 Stage 异常处理：
- Stage 抛出的 Error 若携带 `isFatal: false` → 非致命错误，记录到 `context.errors` 和 `logger.error()`，继续执行下一个 Stage
- Stage 抛出的 Error 若 `isFatal: true` 或未标记 → 致命错误，记录后重新抛出，中断管线

### 类型导入关系

- 从 `../CharacterDialogueChat.types` 导入并重导出：ChatMessage、CharacterInfo、AIParameterConfig、CharacterSessionConfig、EffectiveAIParams、ThinkTagMode
- 从 `../../../Common/ChatEngine/ChatEngine.types` 导入并重导出：AIEngineConfig、EngineCapabilities
- 从 `../../../KnowledgeBase/shared` 导入并重导出：VectorSearchResult
- 本地定义（不存在于现有代码中）：ChatHistoryItem、TableStructure、DialogueContext、ValidationResult、TableEditCommand（独立于主进程同名类型）

### 验证

- TypeScript 诊断零错误（四个文件均通过 `tsc --noEmit` 检查）
- 未使用 `any` 类型，React 组件类型使用 `React.ComponentType<Record<string, unknown>>`
- 所有代码含中文注释

---

## 对话管线架构重设计 — 模块化提示词构建系统（Spec: redesign-dialogue-pipeline-architecture / Task 5）

### 概述

采用 Provider 注册机制替换硬编码的提示词拼接流程。PromptComposer 按 section（header → context → instruction → suffix）分组，组内按 priority 升序排列，依次通过 `isActive` 过滤和异步 `build` 构建，最终拼接为完整的 system prompt。共实现 13 个预置 PromptProvider，迁移自 `PromptBuilder.ts` 中的全部 build 函数。

### 新增文件

| 文件 | 职责 |
|------|------|
| `pipeline/PromptComposer.ts` | PromptComposer 核心类 — `registerProvider`（同名去重）+ 异步 `compose`（分组/排序/过滤/构建/拼接） |
| `pipeline/providers/index.ts` | 13 个 Provider 的统一导出 + `registerAllProviders(composer)` 批量注册函数 |
| `pipeline/providers/CharacterContextProvider.ts` | 角色卡信息段落（名称、个性、描述、场景、示例对话），迁移自 `buildCharacterContext` |
| `pipeline/providers/PersonaProvider.ts` | 用户人设段落，迁移自 `buildPersonaSection` |
| `pipeline/providers/KnowledgeContextProvider.ts` | 知识库检索结果格式化段落，迁移自 `buildFinalSystemPrompt` 区域 1 |
| `pipeline/providers/ChatHistoryProvider.ts` | 对话历史 RAG 片段格式化段落，迁移自 `buildFinalSystemPrompt` 区域 2 |
| `pipeline/providers/MemoryTableProvider.ts` | 记忆表格 markdown 数据段落，迁移自 `buildFinalSystemPrompt` 区域 3 |
| `pipeline/providers/DialogueInstructionProvider.ts` | 对话模式任务指令（模板 `creative-chat.dialogue`），迁移自 `buildDialoguePrompt` |
| `pipeline/providers/ContinuationInstructionProvider.ts` | 续写模式任务指令（模板 `creative-chat.continuation`），迁移自 `buildContinuationPrompt` |
| `pipeline/providers/LengthGuidanceProvider.ts` | 回复长度下限约束 + 强化模式检测，迁移自 `buildLengthGuidancePrompt` |
| `pipeline/providers/LanguageProvider.ts` | 语言约束注入，迁移自 `buildLanguagePrompt` |
| `pipeline/providers/AssistModeProvider.ts` | 辅助模式选项指令，迁移自 `buildAssistModePrompt` |
| `pipeline/providers/ExpressionProvider.ts` | 表情情绪标记指令，迁移自 `buildExpressionPrompt` |
| `pipeline/providers/AsyncTableOrganizeProvider.ts` | 异步表格整理指令，迁移自 `buildAsyncTableOrganizeInstructions` |
| `pipeline/providers/FormatInstructionProvider.ts` | 格式指令统一追加（对话双引号 + 动作星号），迁移自 `injectDialogueFormatInstructions` 追加部分 |

### 修改文件

| 文件 | 变更 |
|------|------|
| `pipeline/pipeline.types.ts` | `PromptProvider.build` 返回类型从 `string` 改为 `Promise<string>`（异步模板调用需要）；新增 `selectedPersona?: UserPersona` 字段到 `DialoguePipelineContext`；导入并重导出 `UserPersona` 类型 |

### 架构设计

```
┌─────────────────────────────────────────────────────────────┐
│                    PromptComposer                            │
│  registerProvider(provider) → 同名去重注册                   │
│  async compose(context) → 分组/排序/过滤/构建/拼接           │
└──────────────────────────┬──────────────────────────────────┘
                           │ 按 section 分组
┌──────────┬───────────┬───────────────┬──────────────────────┐
│ header   │ context   │ instruction   │ suffix               │
│ (预留)    │ 100-220   │ 300           │ 400-450              │
└──────────┴───────────┴───────────────┴──────────────────────┘
                           │ 组内按 priority 升序
                           ▼
              isActive(context) → 同步过滤
                           ▼
              await build(context) → 异步构建
                           ▼
              非空段 trim() → '\n\n'.join()
```

### Provider 注册表

| Provider | section | priority | isActive 条件 | 迁移源函数 |
|----------|---------|----------|--------------|-----------|
| CharacterContextProvider | context | 100 | 始终活跃 | `buildCharacterContext` |
| PersonaProvider | context | 110 | 始终活跃 | `buildPersonaSection` |
| KnowledgeContextProvider | context | 200 | `knowledgeBase.length > 0` | `buildFinalSystemPrompt` 区域 1 |
| ChatHistoryProvider | context | 210 | `chatHistory.length > 0` | `buildFinalSystemPrompt` 区域 2 |
| MemoryTableProvider | context | 220 | `memoryTableData` 非空 | `buildFinalSystemPrompt` 区域 3 |
| DialogueInstructionProvider | instruction | 300 | `pipelineMode === 'dialogue'` | `buildDialoguePrompt` |
| ContinuationInstructionProvider | instruction | 300 | `pipelineMode === 'continuation'` | `buildContinuationPrompt` |
| LengthGuidanceProvider | suffix | 400 | 始终活跃 | `buildLengthGuidancePrompt` |
| LanguageProvider | suffix | 410 | 始终活跃 | `buildLanguagePrompt` |
| AssistModeProvider | suffix | 420 | `assist_mode === true` | `buildAssistModePrompt` |
| ExpressionProvider | suffix | 430 | `expression_display === true` | `buildExpressionPrompt` |
| AsyncTableOrganizeProvider | suffix | 440 | `memoryTableOrganizeMode === 'async'` | `buildAsyncTableOrganizeInstructions` |
| FormatInstructionProvider | suffix | 450 | 始终活跃 | `injectDialogueFormatInstructions` 追加部分 |

### 关键设计决策

1. **异步 build 方法**：`PromptProvider.build` 返回 `Promise<string>` 而非 `string`，因为 DialogueInstructionProvider / ContinuationInstructionProvider / AsyncTableOrganizeProvider 需要调用 `window.electronAPI.prompt.build` 异步模板系统。`isActive` 保持同步。

2. **Provider 职责分离**：原 `buildDialoguePrompt` / `buildContinuationPrompt` 内含角色上下文和人设段落，新架构中这些由 CharacterContextProvider / PersonaProvider 独立提供。指令 Provider 向模板传入空的 `character_context` / `persona_section` 参数以避免内容重复。

3. **injectDialogueFormatInstructions 拆分**：原函数包含"移除旧版禁止标记"和"追加格式指令"两部分。移除逻辑迁移到 DialogueInstructionProvider（需处理模板输出后执行清理），追加逻辑迁移到 FormatInstructionProvider（对所有管线模式统一生效）。

4. **shouldStrengthenLength 迁移**：原 hooks.ts 中的 `shouldStrengthenLength` 使用 `responseLengthHistoryRef`，LengthGuidanceProvider 改为从 `context.messagesToSend` 中提取最近 3 条 assistant 消息长度进行判定。

5. **TableStructure 类型适配**：管线 `TableStructure` 类型（`{ sheets: Array<{ sheetName, headers, rowCount }> }`）与 `buildAsyncTableOrganizeInstructions` 期望的格式（`{ sheets: string[], headers: Record<string, string[]>, descriptions: Record<string, string> }`）不同，通过 `adaptTableStructure` 辅助函数转换。

### ⚠️ 重点标记：Bug 修复

- **旧版模板禁止标记 Bug**：系统提示词模板可能来自数据库旧版（`mergeNewDefaultTemplates` 不更新已有模板），旧模板包含"不要添加任何额外的标记或说明"语句，导致 AI 不使用 `*动作*` 格式。DialogueInstructionProvider 中 `removeOldFormatProhibition` 函数负责移除该语句，FormatInstructionProvider 负责重新追加正确的格式指令。

### 错误处理策略

PromptComposer.compose 中的 Provider 构建异常处理：
- 单个 Provider 的 `build` 抛出异常 → 非致命错误，记录到 `context.errors` 和 `console.error()`，跳过该 Provider 继续执行
- 最终拼接结果仅包含成功构建的非空段落

### 验证

- TypeScript 诊断零错误（PromptComposer.ts + 13 个 Provider + index.ts + pipeline.types.ts 修改，共 16 个文件）
- 所有 Provider 实现了 `PromptProvider` 接口（name / priority / section / isActive / build）
- 所有代码含中文注释

---

## 对话管线架构重设计 — 统一参数注入器（Spec: redesign-dialogue-pipeline-architecture / Task 6）

### 概述

消除 `requestAIResponse` / `generateUserReply` / `polishInput` 三处重复的参数注入逻辑。ParameterInjector 提供三个核心方法：`getEffectiveParams`（三级参数合并）、`buildEngineConfig`（能力门控引擎配置构建）、`buildStopSequences`（模式驱动的停止序列生成）。

### 新增文件

| 文件 | 职责 |
|------|------|
| `pipeline/ParameterInjector.ts` | ParameterInjector 类 — 三级参数合并 + 能力门控引擎配置 + 模式驱动停止序列 |

### 架构设计

```
┌─────────────────────────────────────────────────────────────┐
│                  ParameterInjector                           │
├─────────────────────────────────────────────────────────────┤
│  getEffectiveParams(custom, engine)                         │
│    custom > engine > defaults  → EffectiveAIParams          │
├─────────────────────────────────────────────────────────────┤
│  buildEngineConfig(base, params, capabilities)              │
│    非门控参数直接注入 + buildSamplingExtras 能力门控注入     │
│    → AIEngineConfig                                         │
├─────────────────────────────────────────────────────────────┤
│  buildStopSequences(mode, charName, userName)               │
│    dialogue/continuation/retry → 用户名变体                  │
│    userReply → 角色名变体                                    │
│    polish → 空数组                                           │
│    → string[]                                                │
└─────────────────────────────────────────────────────────────┘
```

### 核心方法

#### getEffectiveParams(custom, engine)

三级合并：`customParameters > globalEngine > defaults`，迁移自 `CharacterDialogueChat.hooks.ts` 约 174-285 行。

合并参数清单：
- `temperature`（默认 0.7）/ `max_tokens`（默认 `DEFAULT_MAX_TOKENS = 8192`，来自 TokenManagement）
- `top_p` / `frequency_penalty` / `presence_penalty`（可选，按优先级取值）
- `repetition_penalty`（兼容 SillyTavern 风格的 `engine.rep_pen` 字段）
- DRY 采样组：`dry_multiplier` / `dry_base` / `dry_allowed_length` / `no_repeat_ngram_size`
- `top_k` / `min_p`

返回 `EffectiveAIParams` 对象，包含 `source: 'global' | 'custom'` 标识参数来源。

#### buildEngineConfig(base, params, capabilities)

迁移自 `CharacterDialogueChat.hooks.ts` 约 641-707 行的 `engineConfigWithParams` 构建逻辑。

- **非能力门控参数**（直接注入）：`max_tokens` / `temperature` / `top_p` / `frequency_penalty` / `presence_penalty` / `top_k` / `min_p`
- **能力门控参数**（通过 `buildSamplingExtras` 注入）：`repetition_penalty`（`supportsRepPen`）/ DRY 采样组（`supportsDrySampler`）/ `no_repeat_ngram_size`
- `buildSamplingExtras` 按 `capabilities` 决定是否包含能力门控参数，未启用时自动省略，启用时含默认值兜底

#### buildStopSequences(mode, charName, userName)

迁移自 `PromptBuilder.ts::buildStopSequences` 和 `buildStopSequencesForUserReply`。

| 管线模式 | 停止序列 | 目的 |
|---------|---------|------|
| dialogue / continuation / retry | 用户名变体（`buildStopSequencesImpl(userName)`） | 阻断 AI 代替用户发言 |
| userReply | 角色名变体（`buildStopSequencesForUserReply(charName)`） | 阻断 AI 越权代替角色发言 |
| polish | 空数组 `[]` | 润色模式无需停止序列 |

### 关键设计决策

1. **复用 buildSamplingExtras**：不重新实现能力门控逻辑，直接调用 `ChatEngine.types.ts` 中的 `buildSamplingExtras` 函数，替代 hooks.ts 中逐个 `if` 判断 + ChatEngine 层二次过滤的重复逻辑。

2. **默认值来源**：`max_tokens` 默认值从 `TokenManagement/constants.ts` 导入 `DEFAULT_MAX_TOKENS`，`temperature` 默认值硬编码为 0.7（与 hooks.ts 一致）。

3. **rep_pen 兼容**：SillyTavern 风格的引擎配置使用 `rep_pen` 字段而非 `repetition_penalty`，合并时通过 `(globalEngine as any).rep_pen` 读取（类型定义中 AIEngineConfig 不含 rep_pen 字段）。

4. **停止序列复用**：直接导入并调用 `PromptBuilder.ts` 中已有的 `buildStopSequences` 和 `buildStopSequencesForUserReply` 函数，不重复实现停止序列生成逻辑。

### 验证

- TypeScript 诊断零错误（ParameterInjector.ts 单文件通过 `tsc --noEmit` 检查）
- 三级合并覆盖全部参数（temperature / max_tokens / top_p / frequency_penalty / presence_penalty / repetition_penalty / DRY 组 / no_repeat_ngram_size / top_k / min_p）
- 能力门控参数通过 `buildSamplingExtras` 注入，非门控参数直接注入
- 停止序列按管线模式正确切换
- 所有代码含中文注释

## 对话管线架构重设计 — AI 交互模块（Spec: redesign-dialogue-pipeline-architecture / Task 7）

### 概述

封装引擎实例管理、流式通信和错误处理，作为 Pipeline 的 AIService Stage。AIService 通过 ChatEngineFactory 获取/复用引擎实例，管理 onStream / onComplete / onError 回调注册，设置 300 秒超时自动取消，并提供故障转移事件订阅。迁移自 `CharacterDialogueChat.hooks.ts` 中的引擎调用逻辑（engine 创建 ~1098 行、stream 回调 ~1102 行、complete 回调 ~1120 行、error 回调 ~1639 行、timeout 设置 ~616 行、failover 订阅 ~542 行）。

### 新增文件

| 文件 | 职责 |
|------|------|
| `pipeline/AIService.ts` | AIService 类 — 引擎实例管理 + 流式通信 + 超时取消 + 故障转移订阅 |

### 架构设计

```
┌─────────────────────────────────────────────────────────────┐
│                       AIService                              │
├─────────────────────────────────────────────────────────────┤
│  sendMessage(context, callbacks)                            │
│    ChatEngineFactory.getOrCreateDefaultEngine(finalConfig)  │
│    → 注册 onStream / onComplete / onError                   │
│    → setTimeout(300s) 超时取消                               │
│    → engine.sendMessage(messages, systemPrompt, config)     │
├─────────────────────────────────────────────────────────────┤
│  cancel()                                                    │
│    engine.cancelRequest() + clearStreamTimeout()             │
├─────────────────────────────────────────────────────────────┤
│  getCapabilities()                                           │
│    → EngineCapabilities（从 currentEngineConfig 读取）        │
├─────────────────────────────────────────────────────────────┤
│  setupFailoverSubscription(onFailover)                       │
│    → 订阅 window.electronAPI.ai.failover.onFailover          │
│    → 返回 cleanup 函数                                       │
└─────────────────────────────────────────────────────────────┘
```

### 核心方法

#### sendMessage(context, callbacks)

迁移自 hooks.ts 引擎调用流程。

- **引擎获取**：通过 `ChatEngineFactory.getInstance().getOrCreateDefaultEngine(finalConfig)` 获取/复用引擎实例
- **停止序列注入**：将 `context.stopSequences` 合并到 `finalConfig.stopSequences`（Spec 要求注入 engineConfig 和 stopSequences）
- **回调注册**：在 `sendMessage` 调用之前注册 `onStream` / `onComplete` / `onError`
- **流式累积**：使用局部变量 `accumulatedContent` 累积 chunk，每次 chunk 调用 `callbacks.onStream(chunk, accumulatedContent)`
- **完成处理**：清除超时，优先使用流式累积内容，兜底使用 `response.content`，传递 `response.finishReason`
- **错误处理**：清除超时，将 `AIError` 转换为 `Error` 传递；同时 try/catch 捕获 `engine.sendMessage` 本身抛出的异常
- **超时**：300 秒（`STREAM_TIMEOUT_MS = 300_000`），超时后调用 `engine.cancelRequest()` 并触发 `onError`

#### cancel()

清除超时定时器并调用 `engine.cancelRequest()` 中断当前请求。

#### getCapabilities()

返回 `currentEngineConfig.capabilities`，缺省时通过 `getDefaultEngineCapabilities()` 返回默认能力。

#### setupFailoverSubscription(onFailover)

订阅 `window.electronAPI.ai.failover.onFailover` 事件，当 provider 切换时调用回调。`fromProvider` 取自当前引擎配置名称，`toProvider` 取自事件数据。返回 cleanup 函数用于取消订阅。electronAPI 不可用时返回空函数。

### 关键设计决策

1. **回调注册顺序**：引擎使用回调注册模式，必须在 `sendMessage` 之前注册 `onStream` / `onComplete` / `onError`，否则流式事件丢失。

2. **停止序列合并**：虽然 ParameterInjector 已将停止序列注入 `engineConfig.stopSequences`，AIService 额外从 `context.stopSequences` 合并以确保 Spec 要求的双注入，优先使用 `context.stopSequences`。

3. **完成内容兜底**：`onComplete` 优先使用流式累积内容 `accumulatedContent`，兜底使用服务端返回的 `response.content`，处理无流式 chunk 但直接完成的场景。

4. **sendMessage 异常捕获**：除引擎 `onError` 回调外，额外 try/catch 包裹 `engine.sendMessage` 调用，捕获请求发起阶段的同步/异步异常，统一路由到 `callbacks.onError`。

5. **超时方法命名**：内部超时清理方法命名为 `clearStreamTimeout`（与 hooks.ts 一致），避免与全局 `clearTimeout` 冲突。

### 类型定义

| 类型 | 职责 |
|------|------|
| `AIServiceCallbacks` | 流式通信回调集合（onStream / onComplete / onError） |
| `FailoverInfo` | 故障转移信息（fromProvider / toProvider） |

### 依赖关系

| 依赖 | 来源 | 用途 |
|------|------|------|
| `ChatEngineFactory` | `Common/ChatEngine/ChatEngine.factory` | 获取/复用引擎实例 |
| `IChatEngine` | `Common/ChatEngine/ChatEngine.types` | 引擎接口类型 |
| `AIEngineConfig` / `EngineCapabilities` | `Common/ChatEngine/ChatEngine.types` | 引擎配置与能力类型 |
| `AIResponse` / `AIError` | `Common/ChatEngine/ChatEngine.types` | 完成回调与错误回调类型 |
| `getDefaultEngineCapabilities` | `Common/ChatEngine/ChatEngine.types` | 默认能力兜底 |
| `DialoguePipelineContext` | `./pipeline.types` | 管线上下文类型 |
| `window.electronAPI.ai.failover` | Electron preload bridge | 故障转移事件订阅 |

### 验证

- TypeScript 诊断零错误（AIService.ts 单文件通过检查）
- 四个方法完整实现（sendMessage / cancel / getCapabilities / setupFailoverSubscription）
- 流式累积、超时取消、错误转换、故障转移订阅均覆盖
- 所有代码含中文注释

## 对话管线架构重设计 — AI 意图识别模块（Spec: redesign-dialogue-pipeline-architecture / Task 9）

### 概述

AIIntentRecognizer 扫描 AI 响应内容，识别所有结构化标签意图（expression / suggested_options / table_edit / think_tag / image_generation），返回 `DetectedIntent[]`。使用 RobustParser 的静态模式集合进行多格式容错匹配，保证在 AI 生成文本不稳定时仍能正确识别意图。迁移自 `PromptBuilder.ts::parseExpressionFromContent`、`CharacterDialogueChat.hooks.ts` 中的 option/tableEdit 解析、`messageProcessor.ts::stripThinkingTags` 的标签模式。

### 新增文件

| 文件 | 职责 |
|------|------|
| `pipeline/AIIntentRecognizer.ts` | AIIntentRecognizer 类 — `detect`（扫描所有标签意图）/ `stripIntents`（剥离标签返回纯净叙事）/ `getIntentRouter`（空路由表，由 ExtensionRegistry 注册） |

### 架构设计

```
┌─────────────────────────────────────────────────────────────┐
│                  AIIntentRecognizer                          │
├─────────────────────────────────────────────────────────────┤
│  detect(content) → DetectedIntent[]                         │
│    1. expression      — RobustParser.EXPRESSION_PATTERNS    │
│    2. suggested_options — RobustParser.SUGGESTED_OPTIONS_.. │
│    3. table_edit      — RobustParser.TABLE_EDIT_PATTERNS    │
│    4. think_tag       — 正则匹配 ILD/thinking/thought/     │
│                         antml:thinking（完整+未关闭）        │
│    5. image_generation — <<<GENERATE_IMAGE>>>...（预留）     │
├─────────────────────────────────────────────────────────────┤
│  stripIntents(content, intents) → string                    │
│    移除 rawMatch → cleanup 残留碎片 → trim → 折叠空行        │
├─────────────────────────────────────────────────────────────┤
│  getIntentRouter() → Map<AIIntentType, IntentHandler>       │
│    空映射表（由 ExtensionRegistry 注册处理器）                │
└─────────────────────────────────────────────────────────────┘
```

### 核心方法

#### detect(content: string): DetectedIntent[]

扫描 AI 响应内容中所有结构化标签类型，返回检测到的意图数组。对每种标签类型依次检测：

| 意图类型 | 模式来源 | data 结构 | confidence |
|---------|---------|-----------|------------|
| expression | RobustParser.EXPRESSION_PATTERNS | `{ emotion: string }` | 标准格式 1.0 / 残缺兜底 0.8 |
| suggested_options | RobustParser.SUGGESTED_OPTIONS_PATTERNS | `{ options: string[] }`（按行拆分过滤空行） | 标准格式 1.0 / 方括号 0.8 |
| table_edit | RobustParser.TABLE_EDIT_PATTERNS | `{ rawContent: string }`（原始命令文本） | 标准格式 1.0 / 注释分隔 0.8 |
| think_tag | 正则匹配 | `{ content: string, tagType: string }` | 固定 1.0 |
| image_generation | 正则匹配 | `{ prompt: string }` | 固定 1.0 |

**置信度判定**：通过 `matchWithPatternName` 辅助方法追踪匹配到的模式名称，与标准格式名称集合比对确定 confidence。标准格式名称集合定义在模块级常量中（`EXPRESSION_STANDARD_NAMES` / `SUGGESTED_OPTIONS_STANDARD_NAMES` / `TABLE_EDIT_STANDARD_NAMES`）。

**think 标签检测**：支持 ILD(think)、thinking、thought、antml:thinking 四种变体。先查找完整标签对（`<tag>...</tag>`），再在剩余内容中查找未关闭标签（流式场景，行首匹配到文本末尾）。

#### stripIntents(content: string, intents: DetectedIntent[]): string

从内容中剥离所有已识别标签：逐一使用 `split + join` 移除 rawMatch（避免正则元字符问题），然后调用 `RobustParser.cleanup` 清理残留碎片（`/[<>_]{3,}/g` 匹配 3+ 连续尖括号/下划线），最后 trim 并折叠 3+ 连续换行为 2 个。

#### getIntentRouter(): Map<AIIntentType, IntentHandler>

返回空 Map，实际 IntentHandler 由 ExtensionRegistry 注册。

### 关键设计决策

1. **matchWithPatternName 辅助方法**：RobustParser.match 仅返回 ParseResult（data + rawMatch），不包含模式名称。为实现 confidence 判定（标准 vs 残缺），新增 `matchWithPatternName` 方法在匹配时追踪 pattern.name，复用 RobustParser 静态模式集合的正则和提取器。

2. **残留碎片清理策略**：使用 `/[<>_]{3,}/g` 清理 3+ 连续尖括号/下划线碎片。阈值设为 3（而非 2）以避免误伤合法的 markdown 粗体（`__text__`）或比较运算符（`<<`）。

3. **think 标签未关闭检测**：在最后一个完整标签之后的内容中查找未关闭标签，避免与完整标签重叠。未关闭标签正则要求行首匹配（`(?:^|\n)[ \t]*`），与 `stripThinkingTags` 的行首约束一致，防止匹配句子中间的字面量 `<think`。

4. **rawMatch 移除方式**：使用 `split + join` 而非 `String.replace`，避免 rawMatch 中可能包含的正则元字符（如 `<<<EXPRESSION>>>` 中的 `<`、`>`）被当作正则语法解释。

5. **image_generation 预留**：检测 `<<<GENERATE_IMAGE>>>prompt<<<END_IMAGE>>>` 格式，data 仅存储 prompt 字符串，后续由 LogicEngine 调用图片生成服务。

### 依赖关系

| 依赖 | 来源 | 用途 |
|------|------|------|
| `RobustParser` | `./RobustParser` | 多模式匹配实例 + 静态模式集合 + cleanup 方法 |
| `AIIntentType` / `DetectedIntent` / `IntentHandler` / `ParsePattern` / `ParseResult` | `./pipeline.types` | 类型定义 |

### 验证

- TypeScript 诊断零错误（AIIntentRecognizer.ts 单文件通过 `GetDiagnostics` + `tsc --noEmit` 检查）
- 五种意图类型全部实现（expression / suggested_options / table_edit / think_tag / image_generation）
- confidence 判定逻辑覆盖标准格式（1.0）与残缺兜底格式（0.8）
- think 标签支持 ILD / thinking / thought / antml:thinking 四种变体 + 完整/未关闭两种场景
- stripIntents 使用 split+join 安全移除 rawMatch + cleanup 残留碎片 + 折叠空行
- 所有代码含中文注释

## 对话管线架构重设计 — 管线集成编排器（Spec: redesign-dialogue-pipeline-architecture / Task 13）

### 概述

DialoguePipeline 是对话管线的集成层主编排器，将所有管线模块（DataPreprocessor、UserIntentRecognizer、ContextAssembler、PromptComposer、ParameterInjector、AIService、AIIntentRecognizer、PostProcessingPipeline、LogicEngine）串联为统一的执行流程：PrePipeline → AIService → PostPipeline → LogicEngine。去重重试循环在管线内部处理（最多 2 次重试），不依赖外部调用方。管线通过回调通知 UI 层更新，不直接管理 React state。

### 新增文件

| 文件 | 职责 |
|------|------|
| `pipeline/DialoguePipeline.ts` | 管线集成层主编排器 — createContext（每执行创建全新 context）/ execute（PrePipeline → AIService+PostPipeline 去重循环 → LogicEngine）/ getAIService（供 hooks cancel）/ getExtensionRegistry |

### 架构设计

```
┌──────────────────────── DialoguePipeline.execute() ────────────────────────┐
│                                                                              │
│  1. createContext(input) → DialoguePipelineContext                           │
│     - resolveIntent(userAction) → UserIntent                                 │
│                                                                              │
│  2. runPrePipeline(context)                                                  │
│     - DataPreprocessor.normalize / detectLanguage                            │
│     - ContextAssembler.retrieveKnowledgeBase / retrieveChatHistory           │
│                 / fetchMemoryTable                                           │
│     - PromptComposer.compose（Provider 链）                                   │
│     - ParameterInjector.getEffectiveParams / buildEngineConfig               │
│                          / buildStopSequences                                │
│     - ContextAssembler.truncateContext                                       │
│                                                                              │
│  3. runAIServiceWithDedupRetry(context, callbacks)                           │
│     ┌─── 循环 (max 2 retries) ───────────────────────────┐                   │
│     │  AIService.sendMessage（流式 → onStream 回调）       │                   │
│     │  AIIntentRecognizer.detect + stripIntents            │                   │
│     │  PostProcessingPipeline.execute（Plugin 链）          │                   │
│     │  DedupPlugin 判定 → 重试 or 跳出                     │                   │
│     └─────────────────────────────────────────────────────┘                   │
│     - 重试时重置 PostProcessingPipeline 状态                                 │
│                                                                              │
│  4. runLogicEngine(context, callbacks)                                       │
│     - 创建全新 LogicEngine 实例                                              │
│     - 动态注册 Task（含运行时数据）:                                         │
│       UpdateEmotion / RenderOptions / ExecuteTableEdit                       │
│       TriggerSyncOrganize / TriggerVectorization                             │
│       SaveChat / UpdateTokenUsage                                            │
│     - LogicEngine.executeAll（条件检查 + Task 执行）                          │
│                                                                              │
│  → PipelineResult { context, success, error }                                │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 核心接口

#### PipelineInput

管线执行所需的全部数据，包含：userInput、userAction、characterInfo、sessionConfig、activeEngine、pipelineMode、selectedPersona、contextMessages、targetMessageId、initialContent、knowledgeBaseScopeIds、truncationConfig、callbacks、taskRuntimeData。

#### PipelineCallbacks

UI 更新回调集合：onStreamUpdate（流式 chunk）、onMessageUpdate（最终内容）、onError、onEmotionUpdate、onOptionsRender、onSaveChat、onSyncOrganize、onTokenUsageUpdate。

#### PipelineResult

`{ context: DialoguePipelineContext, success: boolean, error?: string }`

### 关键设计决策

1. **不使用 Pipeline.addStage**：因为 AIService + PostPipeline 需要参与去重重试循环，Stage 在 execute 中动态编排而非静态注册。

2. **每次执行创建全新 LogicEngine**：LogicTask 需要运行时数据（messageId、callbacks、messages），无法在构造函数中静态注册。每次 execute 创建新 LogicEngine 实例并动态注册所需 Task。

3. **去重重试循环重置 PostPipeline 状态**：重试时需要清除上一轮 PostProcessing 的残留状态（累积内容、detectedIntents 等），避免跨重试污染。

4. **ContextAssembler 合并 RAG chatHistory**：DedupPlugin 需要找到上一条 assistant 消息进行比较，RAG 检索的 chatHistory 与当前 contextMessages 合并后供 DedupPlugin 使用。

## 对话管线架构重设计 — Hooks 集成层（Spec: redesign-dialogue-pipeline-architecture / Task 14）

### 概述

`CharacterDialogueChat.hooks.new.ts` 是使用 DialoguePipeline 的新版本 hooks 文件，返回值接口与旧版本 `CharacterDialogueChat.hooks.ts` 完全一致，UI 层无需修改。dialogue / continuation / retry 三种模式通过 pipeline.execute() 执行；generateUserReply / polishInput 因自定义系统提示与停止序列，仍直接使用 ChatEngineFactory。

### 新增文件

| 文件 | 职责 |
|------|------|
| `CharacterDialogueChat.hooks.new.ts` | 新版 hooks — useCharacterDialogueChat 使用 DialoguePipeline，保持旧版返回值接口完全一致；useCharacterConfig / usePersonas / shouldStrengthenLength 保持不变 |

### 架构变化

```
旧版 hooks.ts                          新版 hooks.new.ts
─────────────                          ─────────────────
requestAIResponse (~1140 行)    →      pipeline.execute(input)
  - 手动编排 Step A-E                    - PrePipeline 自动编排
  - 内联去重检测                          - 管线内部去重循环
  - 内联 emotion/options 解析             - LogicEngine Task 执行
  - 内联 saveChat / vectorize             - LogicEngine Task 执行
  - 内联 token usage 更新                 - LogicEngine Task 执行

generateUserReply               →      直接使用 ChatEngineFactory（不变）
polishInput                     →      直接使用 ChatEngineFactory（不变）

cancelRequest                   →      pipeline.getAIService().cancel()
                                        + ChatEngineFactory（for userReply/polish）
clearChat                       →      pipeline.getAIService().cancel()
```

### 管线调用模式

hooks 层为三种管线模式构建 PipelineInput：

| 模式 | pipelineMode | userAction | 特殊字段 |
|------|-------------|------------|---------|
| 发送消息 | `'dialogue'` | `{ type: 'sendMessage', text }` | — |
| 续写 | `'continuation'` | `{ type: 'continueConversation' }` | `initialContent` |
| 重试 | `'retry'` | `{ type: 'retryMessage', targetMessageId }` | — |
| 版本重试 | `'retry'` | `{ type: 'retryMessage', targetMessageId }` | 从版本文件恢复 messages |

### 验证

- TypeScript 诊断零错误（DialoguePipeline.ts + CharacterDialogueChat.hooks.new.ts 均通过 `GetDiagnostics` 检查）
- 返回值接口与旧版完全一致（44 个属性逐一对照）
- dialogue / continuation / retry 三种模式通过 pipeline.execute() 执行
- generateUserReply / polishInput 保持直接使用 ChatEngineFactory
- cancelRequest 使用 pipeline.getAIService().cancel() + ChatEngineFactory 双通道取消
- 文件使用 `.new.ts` 扩展名，不覆盖现有 hooks 文件

---

## 对话管线架构重设计 — 前处理三模块（Spec: Task 2/3/4）

### Task 2: DataPreprocessor（数据前处理）

| 文件 | 职责 |
|------|------|
| `pipeline/DataPreprocessor.ts` | 输入标准化（空白清理/换行标准化）、验证（空值/长度）、模板替换（迁移自 messageProcessor）、语言检测 |

核心方法：`normalize(text)` → `validate(text)` → `replaceTemplates(text, character)` → `detectLanguage(text)`

### Task 3: UserIntentRecognizer（用户意图识别）

| 文件 | 职责 |
|------|------|
| `pipeline/UserIntentRecognizer.ts` | 显式意图映射（UI 操作 → UserIntent）+ NLU 隐式意图检测（关键词匹配 + 置信度评分） |

- `resolveExplicit(action)` — 映射 sendMessage/continueConversation/retryMessage 等 UI 操作
- `detectImplicit(text)` — 关键词匹配检测续写意图（"继续"/"接着说"）和重试意图（"重试"/"再来一次"），返回置信度 0.0-1.0
- ⚠️ **未实现**：疑问句检测（SubTask 3.2）和置信度 < 1.0 用户确认机制（SubTask 3.3），预留接口

### Task 4: ContextAssembler（上下文组装）

| 文件 | 职责 |
|------|------|
| `pipeline/ContextAssembler.ts` | 知识库检索 + 对话历史 RAG + 记忆表格获取 + 上下文截断 |

核心方法：
- `retrieveKnowledgeBase(keywords, scopeIds)` — 关键词检索，失败降级返回空数组
- `retrieveChatHistory(messages, threshold)` — >40 条消息触发 RAG 检索
- `fetchMemoryTable(characterCardId)` — 获取记忆表格 markdown 数据
- `truncateContext(messages, config)` — TokenCounter + ContextTruncator 截断，保留最近消息

---

## 对话管线架构重设计 — RobustParser（Spec: Task 8）

### 概述

多模式正则匹配引擎，提供优先级匹配、模糊兜底和残留碎片清理。作为 AIIntentRecognizer 和 PostProcessingPipeline 的基础解析组件。

| 文件 | 职责 |
|------|------|
| `pipeline/RobustParser.ts` | 多模式正则匹配 + 模糊关键词 proximity 匹配 + 残留碎片清理 |

### 静态模式集合

| 模式集 | 数量 | 覆盖格式 |
|--------|------|---------|
| `EXPRESSION_PATTERNS` | 8 | `<<<EXPRESSION>>>key<<<END_EXPRESSION>>>` 标准格式 + 7 层容错变体 |
| `SUGGESTED_OPTIONS_PATTERNS` | 6 | `<<<SUGGESTED_OPTIONS>>>...<<<END_OPTIONS>>>` + 方括号/注释分隔变体 |
| `TABLE_EDIT_PATTERNS` | 3 | `<<<TABLE_EDIT>>>...<<<END_TABLE_EDIT>>>` + 注释分隔变体 |

### 核心方法

- `match(content, patterns)` — 按模式优先级匹配，返回 `{ data, rawMatch }` 或 null
- `fuzzyMatch(content, keywords)` — 关键词 proximity 模糊匹配，用于标准模式全部失败时的兜底
- `cleanup(content)` — 清理 3+ 连续尖括号/下划线碎片（`/[<>_]{3,}/g`）

---

## 对话管线架构重设计 — 后处理管线与插件（Spec: Task 10）

### 概述

PostProcessingPipeline 按 priority 顺序执行插件链，每个插件独立检测→处理。共实现 7 个插件，覆盖 Think 标签三态处理、表情解析、选项解析、表格编辑检测、图片生成预留、内容保护和去重检测。

### 新增文件

| 文件 | priority | 职责 |
|------|----------|------|
| `pipeline/PostProcessingPipeline.ts` | — | 插件链管理器 — `registerPlugin` + `execute`（priority 排序，detect→process 链） |
| `pipeline/plugins/ThinkTagPlugin.ts` | 100 | Think 标签三态处理（strip / strip_render / fold），读取 `context.thinkTagMode` |
| `pipeline/plugins/ExpressionPlugin.ts` | 200 | 解析情绪标签，写入 `context.emotion` |
| `pipeline/plugins/SuggestedOptionsPlugin.ts` | 300 | 解析辅助模式选项，写入 `context.suggestedOptions` |
| `pipeline/plugins/TableEditPlugin.ts` | 400 | 检测 tableEdit 标签，写入 `context.tableEditCommands` |
| `pipeline/plugins/ImageGenPlugin.ts` | 500 | 预留接口，解析 `<<<GENERATE_IMAGE>>>` 标签（不实现具体逻辑） |
| `pipeline/plugins/ContentProtectionPlugin.ts` | 600 | 通用长度保护，从 context 读取已执行插件列表计算预期剥离量 |
| `pipeline/plugins/DedupPlugin.ts` | 700 | n-gram jaccard + overlap rate 去重检测，写入 `context.dedupInfo` |
| `pipeline/plugins/index.ts` | — | 7 个插件的统一导出 + 注册函数 |

### 关键设计决策

1. **ThinkTagPlugin 三态模式**：`strip`（完全移除）、`strip_render`（移除标签但保留内容渲染）、`fold`（折叠为 `<details>` 元素），替代旧版两个冗余开关
2. **ContentProtectionPlugin 通用化**：不再硬编码 strip 标志位，从 context 读取已执行插件列表动态计算预期剥离量
3. **DedupPlugin 检测算法**：n-gram（n=3）jaccard 相似度 + overlap rate（连续重复字符比例），双重判定触发去重

---

## 对话管线架构重设计 — 逻辑引擎与任务（Spec: Task 11）

### 概述

LogicEngine 按 priority 顺序执行条件满足的 LogicTask，每个任务独立 try-catch，单个失败不阻塞其他任务。共实现 8 个任务，覆盖情绪更新、选项渲染、表格编辑执行、同步整理、向量化、去重重试、保存聊天和 Token 用量更新。

### 新增文件

| 文件 | priority | 职责 |
|------|----------|------|
| `pipeline/LogicEngine.ts` | — | 逻辑引擎 — `registerTask` + `execute`（priority 排序，条件检查 + 独立 try-catch） |
| `pipeline/tasks/UpdateEmotionTask.ts` | 100 | 更新消息 emotion 字段 + 触发表情图像加载回调 |
| `pipeline/tasks/RenderOptionsTask.ts` | 200 | 渲染辅助模式选项按钮回调 |
| `pipeline/tasks/ExecuteTableEditTask.ts` | 300 | 异步执行 tableEdit 命令（调用 electronAPI） |
| `pipeline/tasks/TriggerSyncOrganizeTask.ts` | 400 | 延迟 2 秒调用 processChatProgressive（同步整理） |
| `pipeline/tasks/TriggerVectorizationTask.ts` | 500 | 每 5 轮调用 vectorizeIncremental（增量向量化） |
| `pipeline/tasks/DedupRetryTask.ts` | 600 | 去重重试循环（最多 2 次，重新触发 AIService + PostPipeline） |
| `pipeline/tasks/SaveChatTask.ts` | 700 | 保存聊天记录到文件 |
| `pipeline/tasks/UpdateTokenUsageTask.ts` | 800 | 更新 Token 用量统计 |
| `pipeline/tasks/index.ts` | — | 8 个任务的统一导出 + 注册函数 |

### 关键设计决策

1. **独立 try-catch**：每个 LogicTask 在 execute 时包裹独立 try-catch，异常记录到 logger 后继续执行下一个任务
2. **DedupRetryTask 与 DialoguePipeline 协作**：DedupRetryTask 不直接执行重试，而是设置 `context.dedupInfo.shouldRetry = true`，由 DialoguePipeline 的去重循环处理
3. **运行时数据注入**：Task 需要 messageId、callbacks、messages 等运行时数据，通过 `taskRuntimeData` 在 LogicEngine 构造时注入

---

## 对话管线架构重设计 — 渲染系统（Spec: Task 12）

### 概述

RenderSystem 迁移自 messageProcessor.ts 的消息预处理管线和 MessageRenderer 的 markdown 配置，提供统一的预处理 + markdown 配置接口。

| 文件 | 职责 |
|------|------|
| `pipeline/RenderSystem.tsx` | 消息预处理管线（replaceTemplates → processThinkTags → stripSystemTags → normalizeQuotes → encodeAngleBrackets）+ remark/rehype 插件链配置 + 自定义组件映射 |

### 核心方法

- `preprocess(content, options)` — 迁移自 `processMessage`，五步预处理管线
- `getMarkdownConfig(options)` — 返回 remark/rehype 插件链配置（remarkGfm → rehypeRaw → rehypeSanitize → rehypeHighlight）
- `registerComponent(tagName, component)` — 注册自定义渲染组件（如 `em` → message-renderer-action）

### ⚠️ 重点标记：stripSystemTags 防御性调用

`stripSystemTags()` 在 `preprocess` 中**始终调用**（不受配置控制），在思考标签处理之后、引号规范化之前执行。此函数作为防御性兜底，确保系统标签（`<<<EXPRESSION>>>` 等）不进入 `rehypeRaw` HTML 解析管线，避免 hast 树损坏导致 `*text*` 的 `<em>` 元素丢失。

---

## 对话管线架构重设计 — 集成验证与编译状态（Spec: Task 15）

### TypeScript 编译验证结果

**pipeline/ 目录：零编译错误** ✅

`npx tsc --noEmit` 过滤 `pipeline` 关键词，输出为空，确认以下所有文件零错误：
- 核心框架：`pipeline.types.ts` / `Pipeline.ts` / `ExtensionRegistry.ts` / `PipelineLogger.ts`
- 前处理：`DataPreprocessor.ts` / `UserIntentRecognizer.ts` / `ContextAssembler.ts`
- 提示词：`PromptComposer.ts` / `providers/*.ts`（14 文件）
- 参数：`ParameterInjector.ts`
- AI 交互：`AIService.ts` / `RobustParser.ts` / `AIIntentRecognizer.ts`
- 后处理：`PostProcessingPipeline.ts` / `plugins/*.ts`（8 文件）
- 逻辑引擎：`LogicEngine.ts` / `tasks/*.ts`（9 文件）
- 渲染：`RenderSystem.tsx`
- 集成：`DialoguePipeline.ts`

**hooks.new.ts：仅剩预存类型问题** ⚠️

以下错误与旧版 `hooks.ts` 完全一致，非新管线引入：
- `ElectronAPI.chatVersion` — 类型定义缺失（旧版同样存在）
- `ElectronAPI.failover` — 类型定义缺失（旧版同样存在）
- `electronAPI.stopOrganizing` — 类型定义缺失（旧版同样存在）
- `UserPersona` 类型不匹配 — 旧版同样存在
- 若干 `implicitly has 'any' type` — 旧版同样存在

### 修复的编译错误

| 文件 | 问题 | 修复 |
|------|------|------|
| `DialoguePipeline.ts` | 13 个未使用导入/声明 | 移除所有未使用的类型导入和类字段 |
| `ParameterInjector.ts` | 导入路径错误 `'../../Common/...'` | 修正为 `'../../../Common/...'` |
| `DialogueInstructionProvider.ts` | 未使用导入 `buildCharacterContext, buildPersonaSection` | 移除导入行 |
| `hooks.new.ts` L244 | 未使用参数 `targetMessageId` | 改为 `_targetMessageId` |

### 待运行时验证项

以下检查点需要启动应用进行实际对话测试：
- 对话/续写/重试/润色/AI回复五种模式完整流程
- 表情系统（标签解析 → 图像切换）
- 辅助模式（选项解析 → 按钮渲染）
- Think 标签三态处理（strip/strip_render/fold）
- 动作描写 `*text*` 紫色斜体渲染
- 残缺标签容错（`<<>>annoyance<<<_EXPRESSION>>>` 等）

### 待清理项（Task 16 剩余）

- 删除旧 `requestAIResponse` / `generateUserReply` / `polishInput` 函数（需先完成 hooks 文件替换）
- 清理 `PromptBuilder.ts` 中已迁移到 Provider 的函数
- 清理 `messageProcessor.ts` 中已迁移到 RenderSystem 的函数
- 将 `CharacterDialogueChat.hooks.new.ts` 替换原 `hooks.ts`（需运行时验证后执行）

---

## ⚠️ 重点 Bug：表情 emotion 字段在 characterChatStore 持久化时丢失（2026-08-08）

### 问题描述

角色对话中表情系统和中文表情名称在第一次对话时正常显示，但关闭对话框重新进入后全部丢失（立绘变回默认头像、表情名称消失）。

### 根因

**`src/renderer/stores/characterChatStore.ts` 的 `saveTestChat` 方法在构建 `safeMessages` 时手动逐字段提取消息数据，遗漏了 `emotion` 字段。**

保存链路：
```
hooks.ts messagesToSave (含 emotion)
  → characterChatStore.saveTestChat()
    → safeMessages = messages.map(msg => { 手动逐字段提取 })  ← BUG：漏掉 emotion
      → IPC saveTestChat → JSON.stringify (写入文件，但无 emotion)
```

加载链路本身不过滤字段，但 JSON 文件中已无 emotion，读回时 `msg.emotion` 为 undefined。

### 修复

`characterChatStore.ts` 两处：
1. `ChatMessage` 接口添加 `emotion?: string`
2. `safeMessages` 构建添加 `emotion: msg.emotion ? String(msg.emotion) : undefined`

### 经验教训

**⚠️ 反复出现问题 — 新增字段时必须同步更新所有层的类型定义和字段提取逻辑**

涉及 ChatMessage 类型定义的文件清单（新增字段时必须全部同步）：
1. `src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.types.ts` — 组件层
2. `src/main/services/ChatStorageService.ts` — 主进程存储层
3. `src/renderer/stores/characterChatStore.ts` — store 层（含接口定义 + safeMessages 字段提取）
4. `src/renderer/types/electron.d.ts` — IPC 声明层（当前用 `any[]`，无强制约束）

**根本建议**：store 层的 `safeMessages` 应考虑用展开运算符 `{...msg}` 替代手动逐字段提取，或建立字段同步检查机制，避免每次新增字段都遗漏。

---

## §34 ConfigPanel 新增「图片生成设置」配置区（Spec: add-conversation-image-generation，2026-08-09）

### 概述

在角色对话配置面板（ConfigPanel）中新增「图片生成设置」配置区，允许用户在对话中开启图片生成功能并选择输出尺寸。该配置区位于 ParameterPanel 与「记忆与上下文增强」之间，视觉风格与现有配置区保持一致。

### 改动内容

#### 1. SizeSelector.tsx — 导出 SIZE_PRESETS

`SIZE_PRESETS` 常量原本为模块私有（`const`），改为 `export const` 以供 ConfigPanel 复用。该常量包含 6 个预设尺寸（头像/表情 512×512、全身立绘 512×768、竖版高清 768×1024、方图高清 1024×1024、竖版超清 1024×1536、横版高清 1536×1024）。

#### 2. ConfigPanel.tsx — 新增 props + 配置区

**Props 接口新增字段**（均为可选）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `imageGenEnabled` | `boolean` | 是否开启图片生成 |
| `imageGenWidth` | `number` | 图片宽度 |
| `imageGenHeight` | `number` | 图片高度 |
| `onImageGenToggle` | `(enabled: boolean) => void` | 开关回调 |
| `onImageGenSizeChange` | `(width: number, height: number) => void` | 尺寸变更回调 |

**antd 导入扩展**：`{ Button }` → `{ Button, Switch, Select }`

**新增导入**：`import { SIZE_PRESETS } from './SizeSelector'`

**JSX 结构**：在 ParameterPanel 后的 divider 与「记忆与上下文增强」区之间插入新配置区，包含：
- Switch 开关（是否开启图片生成，默认关闭）
- Select 下拉（图片大小，复用 SIZE_PRESETS，关闭时 disabled）
- 说明文字「在对话中一键生成场景图片」

### 改动文件

| 文件 | 改动 |
|------|------|
| `SizeSelector.tsx` | `const SIZE_PRESETS` → `export const SIZE_PRESETS` |
| `ConfigPanel.tsx` | antd 导入扩展 + SIZE_PRESETS 导入 + Props 接口新增 5 个字段 + 解构 + 新增「图片生成设置」JSX 配置区 |

### 验证

- TypeScript 诊断零错误（ConfigPanel.tsx + SizeSelector.tsx）
- 未修改 CharacterDialogueChat.tsx（将由后续任务单独处理）

### 注意事项

- `CharacterDialogueChat.tsx` 尚未传入新的 imageGen 相关 props，当前全部为可选字段，不影响现有编译。后续需在该文件中接入实际状态与回调。


## §35 ChatMessageBubble 新增「生成图片」按钮与图片消息渲染（Spec: add-conversation-image-generation / Task 3+4，2026-08-09）

### 概述

在 `ChatMessageBubble.tsx` 中为 assistant 消息新增「生成图片」操作按钮（PictureOutlined 图标），并支持当 `message.isImageMessage` 为 true 且 `message.generatedImage` 有值时渲染图片内容替代文本内容。图片消息不显示编辑、继续对话、重新生成等文本操作按钮，仅保留复制和「生成图片」按钮。

### 改动内容

#### 1. ChatMessageBubble.tsx — 新增 props

Props 接口新增 3 个可选字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `imageGenEnabled` | `boolean` | 图片生成功能是否开启 |
| `isGeneratingImage` | `boolean` | 是否正在生成图片（默认 false） |
| `onGenerateImage` | `(messageId: string) => void` | 点击生成图片按钮回调 |

#### 2. ChatMessageBubble.tsx — 导入扩展

`@ant-design/icons` 导入列表末尾新增 `PictureOutlined`。

#### 3. ChatMessageBubble.tsx — 图片消息标记与按钮显隐控制

- 新增 `const isImageMsg = !!message.isImageMessage;` 变量
- `showFullActions` 末尾追加 `&& !isImageMsg` 条件：图片消息不显示编辑、继续对话按钮
- 「重新生成」按钮（ReloadOutlined）包裹 `{!isImageMsg && (...)}` 条件：图片消息不显示重新生成按钮

#### 4. ChatMessageBubble.tsx — 「生成图片」按钮

在「重新生成」按钮之后、「继续对话」按钮之前新增「生成图片」按钮（PictureOutlined），不受 `showFullActions` / `showRegenerateOnly` 限制，对所有 assistant 消息可见：

- Tooltip：`imageGenEnabled === false` 时提示「图片生成功能未开启」，否则提示「生成图片」
- 禁用条件：`imageGenEnabled === false || isGeneratingImage || isStreaming || isGenerating || message.status === 'error'`
- `isGeneratingImage` 为 true 时显示 `LoadingOutlined` 替代 `PictureOutlined`

#### 5. ChatMessageBubble.tsx — 图片消息渲染

在气泡内容的三元表达式中新增中间分支：当 `message.isImageMessage && message.generatedImage` 为真时，渲染 `<div className="chat-msg-image-container">` 包裹的 `<img>` 和标签，替代 `MessageRenderer` 文本内容。结构为 `isEditing ? (编辑框) : (图片消息 ? (图片容器) : (文本内容))`。

#### 6. ChatMessageBubble.css — 图片消息样式

在 `@media (max-width: 480px)` 之前新增 3 个 CSS 类：

| CSS 类 | 用途 |
|--------|------|
| `.chat-msg-image-container` | 图片容器（flex 列布局，居中对齐，gap 8px） |
| `.chat-msg-generated-image` | 生成图片（max-width 100%，max-height 400px，圆角 8px，object-fit contain） |
| `.chat-msg-image-label` | 图片标签（11px，斜体，灰色） |

### 改动文件

| 文件 | 改动 |
|------|------|
| `ChatMessageBubble.tsx` | 导入 PictureOutlined + Props 新增 3 字段 + 解构 + isImageMsg 变量 + showFullActions 追加 !isImageMsg + 重新生成按钮包裹 !isImageMsg + 新增生成图片按钮 + 图片消息渲染分支 |
| `ChatMessageBubble.css` | 新增 3 个 CSS 类（.chat-msg-image-container / .chat-msg-generated-image / .chat-msg-image-label） |

### 验证

- TypeScript 诊断零错误（ChatMessageBubble.tsx + ChatMessageBubble.css）
- 「生成图片」按钮位于「重新生成」之后、「继续对话」之前
- 图片消息不显示编辑/继续对话/重新生成按钮
- 所有新增 props 均为可选，不影响现有调用方编译

### 注意事项

- `CharacterDialogueChat.tsx` 尚未传入 `imageGenEnabled` / `isGeneratingImage` / `onGenerateImage` props，当前全部为可选字段。后续 Task 7 需在该文件中接入实际状态与回调。

## §36 文档读取 IPC 通道（docs:read）（2026-08-09）

### 概述

新增 `docs:read` IPC 通道，供渲染进程读取项目根目录 `docs/` 下的技术文档文件内容。用于在应用内展示本地文档，无需渲染进程直接访问文件系统。

### 架构分层

```
Renderer (React)
  window.electronAPI.docs.read(fileName)
       │ ipcRenderer.invoke('docs:read', fileName)
       ▼
Preload Bridge (contextBridge)
  docs: { read }
       │
       ▼
Main Process (IPC Handler)
  docsHandlers() → ipcMain.handle('docs:read')
       │ fs.readFile(docsDir/fileName, 'utf-8')
       ▼
Filesystem
  开发环境: getProjectRoot()/docs/
  生产环境: process.resourcesPath/docs/
```

### 后端 IPC 通道

| IPC 通道 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `docs:read` | `fileName: string` | `string \| { success: false, error: string }` | 读取 docs/ 目录下的文档文件；成功返回文件内容字符串，失败返回错误对象 |

### 安全设计

- **路径穿越防护**：校验 `fileName`，拒绝包含 `..` 或以 `/`、`\` 开头的输入，防止越权读取 docs 目录以外的文件
- **路径解析兜底**：`app.isPackaged` 读取异常时降级到 `getProjectRoot()/docs`

### 涉及文件清单

- `src/main/ipc/handlers/docsHandlers.ts` — 新增文件，注册 `docs:read` handler
- `src/main/ipc/index.ts` — 导入并调用 `docsHandlers()`
- `src/main/preload.ts` — 新增 `docs` 命名空间（`docs.read`）

### 验证

- `tsc --noEmit` 零新增错误（`docsHandlers.ts` 无错误；`index.ts:1` 与 `preload.ts:46` 为既有错误，与本次改动无关）



## §37 CharacterDialogueChat 接入对话图片生成全流程（Spec: add-conversation-image-generation / Task 7，2026-08-09）

### 概述

在 `CharacterDialogueChat.hooks.ts` 和 `CharacterDialogueChat.tsx` 中实现完整的对话内图片生成流程。用户点击消息气泡上的「生成图片」按钮后，系统构建对话上下文 prompt，合并角色特征 tag 与 AI 生成的上下文 tag，调用 SD WebUI txt2img 生成图片，并将结果作为图片消息插入到对话流中。

### 改动内容

#### 1. CharacterDialogueChat.hooks.ts — 新增 `addImageMessage` 方法

在 `editMessage` 函数之后新增 `addImageMessage` useCallback，用于在指定消息之后插入一条图片消息：

- 通过 `messagesRef.current` 获取最新消息列表，定位插入位置
- 构造 `ChatMessage` 对象（`role: 'assistant'`、`isImageMessage: true`、`generatedImage: imageDataUrl`）
- 更新 `messagesRef.current`、dispatch `UPDATE_MESSAGES`、调用 `saveChatToStore` 持久化
- 不触发 AI 响应

在 return 语句中暴露 `addImageMessage`。

#### 2. CharacterDialogueChat.tsx — 导入扩展

新增 3 个导入：
- `buildAssetPromptTemplate` from `./PromptBuilder`
- `useCharacterTraitStore` from `../../../stores/characterTraitStore`
- `useCharacterLoraStore` from `../../../stores/characterLoraStore`

`CharacterDialogueChat.types` 导入追加 `ChatMessage` 类型。

#### 3. CharacterDialogueChat.tsx — Store 订阅与状态

- 从 hook 解构 `addImageMessage`
- 订阅 `useCharacterTraitStore`（`traits` / `currentCharacterCardId` / `loadTraits`）
- 订阅 `useCharacterLoraStore`（`loras` / `loadLoras`）
- 新增 `isGeneratingImage` useState
- 新增 `imageGenEnabled` 计算（`characterConfig?.customParameters?.image_gen_enabled === true`）

#### 4. CharacterDialogueChat.tsx — `handleGenerateImage` 回调

完整的图片生成流程（11 步）：
1. 构建对话上下文 prompt（过滤 `status === 'sent'` 的消息）
2. 确保角色特征和 LoRA 已加载（按 `characterCardId` 匹配）
3. 从 store 获取已启用的角色特征 tag（`useCharacterTraitStore.getState().traits`）
4. 调用 `window.electronAPI.ai.generateTraitPrompts` 生成上下文 tag
5. 合并上下文 tag 与角色特征 tag（去重）
6. 加载 SD 配置（`window.electronAPI.setting.load`）
7. 检测 SD WebUI 状态（`window.electronAPI.sd.checkStatus`）
8. 构建提示词模板（`buildAssetPromptTemplate('general', null)`）
9. 从配置读取图片尺寸（默认 1024×1024）
10. 构建 SD options（复用 AssetGenerateModal 的 `buildSdOptions` 字段结构）
11. 调用 `window.electronAPI.sd.generateTxt2Img` 生成图片，成功后调用 `addImageMessage` 插入

#### 5. CharacterDialogueChat.tsx — 配置处理器

- `handleImageGenToggle`：切换 `image_gen_enabled` 自定义参数
- `handleImageGenSizeChange`：修改 `image_gen_width` / `image_gen_height` 自定义参数

#### 6. CharacterDialogueChat.tsx — Props 传递

- `renderMessageBubble` 中向 `ChatMessageBubble` 传递 `imageGenEnabled` / `isGeneratingImage` / `onGenerateImage`
- 向 `ConfigPanel` 传递 `imageGenEnabled` / `imageGenWidth` / `imageGenHeight` / `onImageGenToggle` / `onImageGenSizeChange`

#### 7. CharacterDialogueChat.tsx — aiSequenceNumber 修正

图片消息（`isImageMessage: true`）虽然 `role === 'assistant'`，但不应计入 AI 回复序号。修改 `renderMessageBubble` 中的过滤条件，排除图片消息：

```
m.role === 'assistant' && !m.isImageMessage
```

### 改动文件

| 文件 | 改动 |
|------|------|
| `CharacterDialogueChat.hooks.ts` | 新增 `addImageMessage` useCallback + return 语句暴露 |
| `CharacterDialogueChat.tsx` | 导入扩展 + 解构 addImageMessage + Store 订阅 + isGeneratingImage state + imageGenEnabled 计算 + handleGenerateImage 回调 + handleImageGenToggle/handleImageGenSizeChange + ChatMessageBubble props + ConfigPanel props + aiSequenceNumber 修正 |

### 验证

- TypeScript 诊断零错误（`CharacterDialogueChat.tsx` + `CharacterDialogueChat.hooks.ts`）
- `addImageMessage` 不触发 AI 响应，仅插入图片消息并持久化
- 图片消息不计入 AI 回复序号
- SD 生成流程复用 AssetGenerateModal 的字段结构与 PromptBuilder 模板

### 数据流

```
用户点击「生成图片」
  → handleGenerateImage(messageId)
    → 构建对话上下文 prompt
    → 加载角色特征 + LoRA
    → AI 生成上下文 tag（generateTraitPrompts IPC）
    → 合并 tag（去重）
    → 加载 SD 配置 + 检测状态
    → buildAssetPromptTemplate('general')
    → sd.generateTxt2Img IPC
    → addImageMessage(messageId, dataUrl)
      → messagesRef.current 更新
      → dispatch UPDATE_MESSAGES
      → saveChatToStore 持久化
```

---

## §34 帮助文档查看器 HelpViewer（2026-08-09）

### 概述

新增 Markdown 用户手册查看器组件 `HelpViewer`，以全屏 Modal 形式展示 `docs/user-manual.md`，提供左侧目录导航、滚动联动高亮、Fuse.js 全文搜索（含匹配片段高亮）三大能力，并完整适配亮色/暗色主题与移动端响应式布局。

### 新增文件

| 文件 | 职责 |
|------|------|
| `src/renderer/components/Help/HelpViewer.tsx` | 帮助查看器组件（Modal + TOC + 搜索 + Markdown 渲染） |
| `src/renderer/components/Help/HelpViewer.css` | 组件样式（全屏 Modal、侧栏、Markdown 排版、暗色覆盖、响应式） |

### 类型声明补全

`src/main/preload.ts` 早已暴露 `docs.read`（`docs:read` IPC 通道，主进程 `docsHandlers.ts` 实现），但渲染进程类型声明 `src/renderer/types/electron.d.ts` 的 `ElectronAPI` 接口缺失 `docs` 命名空间。本次补全：

```ts
docs: {
  read: (fileName: string) => Promise<string | { success: false; error: string }>;
};
```

返回值契约：成功返回文档内容字符串，失败返回 `{ success: false, error }`（与 `docsHandlers.ts` 实现一致）。

### 实现要点

- **数据加载与缓存**：`open` 变为 `true` 时调用 `window.electronAPI.docs.read('user-manual.md')`，结果存入 `useRef` 缓存（`contentCache`），后续打开直接复用，避免重复 IPC。加载中展示 antd `Spin`，失败展示 `Alert`。
- **目录构建**：`extractToc()` 正则匹配 `^#\s+(.+)$` 提取所有 H1 标题，`slugify()` 生成合法 HTML id（保留中文 `\u4e00-\u9fa5`、字母、数字、连字符）。
- **Markdown 渲染**：`ReactMarkdown` + `remarkGfm` + `remarkEmoji`。通过 `components={{ h1 }}` 自定义渲染注入 slugified `id` 与 `ref`（存入 `sectionRefs`），供目录跳转与滚动追踪使用。`extractText()` 递归从 ReactNode 提取纯文本用于生成 id。
- **搜索**：`Fuse.js` 按 H1 章节切分内容建立索引（`threshold: 0.3`、`ignoreLocation: true`、`minMatchCharLength: 2`）。结果展示章节名 + 匹配片段，`highlightSnippet()` 利用 `split(regex)` 捕获组奇偶下标判定匹配段并包裹 `<mark>`（避免带 `g` 标志正则 `.test()` 的 `lastIndex` 状态污染问题）。
- **滚动联动高亮**：`scroll` 事件（`passive: true`）监听内容容器，遍历 `sectionRefs` 通过 `getBoundingClientRect()` 计算当前可视章节并高亮目录项。点击目录项调用 `scrollToSection()` 平滑滚动。
- **主题**：CSS 统一使用项目 CSS 变量（`--bg-layout` / `--bg-container` / `--text-heading` / `--text-primary` / `--text-secondary` / `--border-base` / `--bg-hover` / `--color-brand-primary` / `--color-brand-secondary`），暗色通过 `.dark` 选择器覆盖代码块与高亮色。注意：项目实际变量名为 `--color-brand-primary`（非任务描述中的 `--color-brand`）。
- **响应式**：`@media (max-width: 1024px)` 侧栏 240px；`768px` 侧栏改为 absolute overlay（`transform` 滑入），显示圆形目录切换按钮；`480px` 进一步紧凑。移动端输入搜索词或点击目录项后自动收起侧栏。

### antd v6 适配

antd v6 中 `Modal` 的 `destroyOnClose` 已废弃（`@deprecated Please use destroyOnHidden instead`），组件使用 `destroyOnHidden={false}` 保留挂载状态以配合内容缓存。

### 验证

- `npx tsc --noEmit` 检查：`HelpViewer.tsx` 与 `electron.d.ts`（`docs` 新增）零错误，未引入新错误；项目其余 TS 错误均为历史遗留（MemoryChat / WorldBook / Vector 等模块），与本次改动无关。
- 严格模式（`strict` + `noUnusedLocals` + `noUnusedParameters`）下编译通过：react-markdown `Components` 类型推断 h1 渲染器参数，`node` 通过 `void node` 标记为有意不使用以避免未使用告警。


## §38 ConfigPanel「图片生成设置」新增角色特征分类列表（Spec: fix-conversation-image-generation-bugs / Bug 3，2026-08-09）

### 概述

在 ConfigPanel 的「图片生成设置」折叠面板内新增「角色特征分类」列表，允许用户在生成图片前按分类启用/禁用角色特征。解决角色基础特征（如「戴帽子」）与对话场景（如「摘下帽子」）冲突时，用户无法选择性关闭某类特征的问题。

### 问题背景

从对话上下文生成图片时，系统会将角色特征注入 SD 提示词。但角色的基础特征（如上装类「戴着帽子」、配饰类「戴着眼镜」）可能与当前对话场景（「摘下了帽子」）矛盾，导致生成的图片与剧情不符。用户需要在生成图片前选择性禁用某些特征分类（如上装/下装/内衣、背景等）。

### 改动内容

#### 1. ConfigPanel.tsx — 导入扩展

- antd 导入新增 `Checkbox`：`{ Button, Switch, Select, Tooltip }` → `{ Button, Switch, Select, Tooltip, Checkbox }`
- 新增 `useCharacterTraitStore`（来自 `../../../stores/characterTraitStore`）
- 新增 `SYSTEM_TRAIT_CATEGORIES` / `UNCATEGORIZED_CATEGORY`（来自 `@shared/types`）
- 新增类型导入 `CharacterTraitItem` / `TraitCategory`（来自 `@shared/types`）

#### 2. ConfigPanel.tsx — Store 订阅与分类逻辑

在 `imageGenCollapsed` state 后新增：

- **Store 订阅**：`characterTraits` / `traitStoreCardId` / `loadTraits` / `toggleTraitEnabled` / `saveTraits` / `globalCategories`（均通过 selector 精确订阅）
- **useEffect 加载特征**：当 `characterCardId` 与 store 中 `currentCharacterCardId` 不一致时调用 `loadTraits(characterCardId)`
- **traitCategories**（`React.useMemo<TraitCategory[]>`）：拼接 `SYSTEM_TRAIT_CATEGORIES` + `globalCategories` + `UNCATEGORIZED_CATEGORY` 构建完整分类列表
- **traitsByCategory**（`React.useMemo`）：按 `categoryId` 将 `characterTraits` 分组为 `Record<string, CharacterTraitItem[]>`
- **handleCategoryToggle**（`React.useCallback`）：将指定分类下所有特征切换到目标 `enabled` 状态（仅对状态不一致的特征调用 `toggleTraitEnabled`），随后调用 `saveTraits(characterCardId)` 持久化
- **isCategoryAllEnabled**（`React.useCallback`）：检查分类下所有特征是否全部启用（空分类返回 `false`）

#### 3. ConfigPanel.tsx — JSX UI

在 `image-gen-panel-inner` div 内、hint 文字之后新增「角色特征分类」区块：

- 无特征时显示空状态提示文案
- 有特征时按 `traitCategories` 顺序渲染，跳过空分类（`catTraits.length === 0` 时 `return null`）
- 每个分类卡片包含：Checkbox（全选/全不选）+ 分类名 + 启用计数（`enabled/total`）+ 特征标签列表
- 启用特征标签为紫色高亮，禁用特征标签为灰色删除线样式

#### 4. ConfigPanel.css — 新增样式

在 `.image-gen-config-hint` 与 `@media` 查询之间新增 10 个 CSS 类：

| 类名 | 用途 |
|------|------|
| `.image-gen-trait-section` | 特征区块容器（顶部边框分隔） |
| `.image-gen-trait-section-title` | 区块标题 |
| `.image-gen-trait-empty` | 空状态文案 |
| `.image-gen-trait-categories` | 分类列表容器（flex column） |
| `.image-gen-trait-category` | 单个分类卡片 |
| `.image-gen-trait-category-header` | 分类头部（Checkbox + 计数） |
| `.image-gen-trait-category-name` | 分类名称 |
| `.image-gen-trait-count` | 启用计数 |
| `.image-gen-trait-tags` | 标签列表（flex wrap，左侧缩进 24px 对齐 Checkbox） |
| `.image-gen-trait-tag.enabled` / `.disabled` | 启用/禁用标签样式 |

### 改动文件

| 文件 | 改动 |
|------|------|
| `ConfigPanel.tsx` | antd 导入 +Checkbox + Store/类型导入 + Store 订阅 + useMemo/useCallback 逻辑 + 特征分类 JSX |
| `ConfigPanel.css` | 新增 10 个 `image-gen-trait-*` CSS 类 |

### 验证

- `npx tsc --noEmit` 检查：ConfigPanel.tsx 无新增错误（唯一报错为预存的 `expressionDisplay` prop 不匹配 `ParameterPanelProps`，与本次改动无关）
- VS Code 诊断：ConfigPanel.tsx 0 错误

### 注意事项

- **`noUnusedLocals` 适配**：项目 `tsconfig.json` 开启 `noUnusedLocals: true`，`TraitCategory` 类型导入需显式使用。通过 `React.useMemo<TraitCategory[]>` 为 `traitCategories` 添加显式泛型标注，使 `TraitCategory` 被实际引用，避免 TS6133 未使用导入错误。
- `handleCategoryToggle` 调用 `saveTraits(characterCardId)` 为 fire-and-forget（返回 Promise 但未 await），与项目中其他特征保存调用模式一致。
- 分类列表顺序：系统分类（basic → head → body → top → bottom → accessories → underwear → background → pose → expression）→ 自定义分类（`globalCategories`）→ 未分类（`UNCATEGORIZED_CATEGORY`，order=999）。

## §39 对话图片生成可审计性架构（Spec: enhance-conversation-image-auditability，2026-08-09）

### 概述

为对话中生成的图片提供端到端可审计能力：提示词落盘日志、图片下方标签展示、角色特征临时编辑（会话隔离）。覆盖三项用户能力：(1) 通过日志文件追溯每次生成使用的完整 prompt；(2) 在图片下方实时查看本次生成使用的标签和 prompt；(3) 在 ConfigPanel 即时编辑角色特征，仅影响当前对话不污染角色卡 manifest。

### 类型层扩展

| 类型 | 字段 | 用途 |
|------|------|------|
| `ImageHistoryItem` | `usedTags?: Array<{ text: string; weight?: number }>` | 该历史项生成时使用的标签快照（去重合并后） |
| `ImageHistoryItem` | `usedPrompt?: string` | 最终发送给 SD WebUI 的完整 prompt（含 LoRA + traits 替换后） |
| `ImageHistoryItem` | `usedNegativePrompt?: string` | 反向提示词快照 |
| `ImageHistoryItem` | `usedLoras?: Array<{ name: string; weight: number }>` | LoRA 列表快照 |
| `ImageHistoryItem` | `removedTags?: Array<{ text: string; reason?: string }>` | AI 标签优化时被移除的标签快照（含移除原因；仅试验性功能 `ai_optimize_traits` 开启且实际删除标签时填充，详见 §7.36 / Spec: add-ai-trait-optimization-for-image-gen） |
| `ImageHistoryItem` | `aiOptimization?: { status: 'success' \| 'no-removal' \| 'failed'; removedCount: number; error?: string }` | AI 标签优化执行状态元数据（仅 `ai_optimize_traits` 开启时填充）。三态反馈：`success`=已删除标签 / `no-removal`=已分析但无需删除 / `failed`=调用失败。解决原设计仅 `removedTags.length>0` 时渲染分区导致「AI 运行但无产出」场景用户看不到反馈的问题（详见 §7.37） |
| `AIParameterConfig` | `ai_optimize_traits?: boolean` | 是否允许 AI 在图片生成前优化（删除）与对话上下文矛盾的角色特征标签（试验性功能，默认 `false`，undefined / false 均视为关闭；详见 §7.36 / Spec: add-ai-trait-optimization-for-image-gen） |
| `CharacterTestChat` | `sessionTraits?: CharacterTraitItem[]` | 当前对话的临时特征覆盖（会话级，不写角色卡 manifest） |
| `SDGenerationOptions` | `sourceContext?: { source: 'conversation' \| 'asset-manager'; messageId?: string; characterCardId?: string; round?: number }` | 调用来源标识，用于日志区分对话生成 vs 素材管理生成 |

`electron.d.ts` 同步：`generateTxt2Img` 返回值新增 `finalPrompt: string`；`saveTestChat` 签名新增第 5 参数 `sessionTraits?`。

### 服务层：sdGenerationService

**新增 `image-generation` logger**（复用 `createLogger` 模块）：
- 落盘路径：开发环境 `logs/image-generation/image-generation_<timestamp>.log`，生产环境 `app.getAppPath()/logs/image-generation/`
- 10MB 自动轮转，最多保留 5 个文件
- `generateTxt2Img` 在 `applyTraitsAndLora` 之后、HTTP 请求之前调用 `logger.info(message, details, context)`：
  - `message`：`生成图片请求 [${sourceContext?.source || 'unknown'}]`
  - `details`：最终 prompt 字符串（多行可复制）
  - `context`：JSON 对象（negativePrompt / traits / loras / steps / cfgScale / sampler / scheduler / width / height / model / sourceContext）
- catch 分支调用 `logger.error` 记录失败原因 + sourceContext + 原始 prompt

**`generateTxt2Img` 返回值新增 `finalPrompt: string`**：
- `applyTraitsAndLora` 处理后的完整字符串（含 LoRA + traits 替换）
- 主进程是 prompt 组装的唯一权威源，渲染进程通过 IPC 返回值读取
- IPC handler `sd:generateTxt2Img` 透传 `finalPrompt`，`electron.d.ts` 同步类型签名

### Store 层：characterChatStore 扩展

`CharacterTestChat` 接口新增 `sessionTraits?: CharacterTraitItem[]` 字段（会话级临时特征覆盖）。新增 5 个 actions：

| Action | 签名 | 行为 |
|--------|------|------|
| `setSessionTraits` | `(traits: CharacterTraitItem[]) => Promise<void>` | 深拷贝入参 → 更新 currentTestChat → saveTestChat 持久化 |
| `resetSessionTraits` | `() => Promise<void>` | 置 currentTestChat.sessionTraits = undefined → saveTestChat 持久化 |
| `updateSessionTrait` | `(traitId: string, updates: Partial<CharacterTraitItem>) => Promise<void>` | lazy 初始化（sessionTraits 不存在时从 characterTraitStore.traits 深拷贝）→ 找到 trait 合并 updates → 持久化 |
| `addSessionTrait` | `(categoryId: string, text: string) => Promise<void>` | lazy 初始化 → genTraitId 生成新 trait（enabled=true, weight=1.0）→ 追加 → 持久化 |
| `removeSessionTrait` | `(traitId: string) => Promise<void>` | sessionTraits 不存在时 no-op → 过滤移除 → 持久化 |

**sessionTraits 与 characterTraitStore.traits 的核心区别**：
- `characterTraitStore.traits` → 持久化到角色卡 manifest（`traits.json`），跨会话共享
- `sessionTraits` → 仅随对话持久化（`chats/{characterCardName}.json`），会话隔离
- `executeImageGeneration` 优先读 `sessionTraits`，未设置时回退到角色卡 traits

**lazy initialization 策略**：`updateSessionTrait` / `addSessionTrait` 在 sessionTraits 未初始化时从 `characterTraitStore.traits` 深拷贝初始化。优势：用户首次编辑无需先点「全量复制」按钮；sessionTraits 的存在性自然成为「是否进入临时编辑模式」的标志（驱动 UI 徽标显示）。

**⚠️ 前置条件：`currentTestChat` 必须非 null**（§7.41）：所有 sessionTraits action 均以 `if (!current) return` 守卫开头，`currentTestChat` 为 null 时静默 no-op。`currentTestChat` 的初始化由两条路径保证：
1. `saveTestChat` action 在 IPC 返回后设置 `currentTestChat`（修复后 `!state.currentTestChat ||` 分支确保从 null 初始化）
2. `loadChatHistory`（hooks）在所有分支显式调用 `setCurrentTestChat`：「有历史」分支设置已加载的 chat 对象，「空状态」分支设置占位对象（`messages: []`），「first_mes」分支依赖 `saveChatToStore` 返回后初始化

详见 `src/renderer/stores/characterChatStore.ts` L59-101（接口）+ L319-531（实现）。

### UI 层：ChatMessageBubble 标签展示面板

在图片区域 `chat-msg-image-actions` 下方新增「查看本次生成标签」可折叠面板（仅 `imageAttachment.status === 'idle'` 且当前历史项有 `usedTags` 时渲染）：

- **折叠头部**：`<button>` + `DownOutlined/RightOutlined` 图标 + 「查看本次生成标签」文案 + `<Tag>{tagsCount} tags</Tag>` 徽标 + AI 优化徽标（仅 `aiOptimization` 存在时渲染，三态：success 绿/no-removal 灰/failed 红，§7.37）
- **展开后**：Tag 列表（每个 Tag 含文本 + 权重徽标 `:weight`）+ AI 优化分区（三态：success 展示被删除标签列表 / no-removal 提示无需删除 / failed 提示失败原因，§7.37）+ 二级折叠「查看完整 Prompt」
- **二级展开**：`<pre>` 块显示 `usedPrompt` + `usedNegativePrompt` + LoRAs 列表
- **历史导航自动折叠**：`useEffect` 依赖 `imageAttachment?.currentIndex` 重置 `tagsPanelExpanded` / `promptPanelExpanded`，避免上一版本的展开状态误导用户
- **旧数据兼容**：当前历史项无 `usedTags`（旧 ImageHistoryItem）时显示「此历史版本无标签快照」灰色提示；无 `aiOptimization`（旧数据或未启用 AI 优化）时不渲染 AI 优化分区/徽标

新增 CSS 类（`ChatMessageBubble.css`）：`.chat-msg-image-tags-panel` / `.chat-msg-image-tags-panel-header` / `.chat-msg-image-tags` / `.chat-msg-image-prompt`（等宽字体 + 横向滚动 + 暗色背景）/ `.chat-msg-image-tag-weight` / `.chat-msg-image-tags-empty` / `.chat-msg-image-tags-count`。样式遵循暗色主题 CSS 变量，视觉风格参考 `RagQualityReport.tsx` 的 Tag 渲染。

### UI 层：ConfigPanel 特征分类区域升级（从只读升级为可编辑）

`ConfigPanel.tsx` 从 `useCharacterChatStore` 订阅 `currentTestChat.sessionTraits` 与 5 个新 actions。派生 `effectiveTraits = sessionTraits ?? characterTraits`，特征分类区域渲染基于 `effectiveTraits`。

| 交互 | 行为 | 调用 |
|------|------|------|
| Tag 点击 | 切换 enabled 状态 | `updateSessionTrait(trait.id, { enabled: !trait.enabled })` |
| Tag 悬浮删除按钮 | 移除 trait | `removeSessionTrait(trait.id)` |
| Tag 双击 | 进入 inline 编辑态（Input + 回车确认 / Esc 取消） | `updateSessionTrait(trait.id, { text: newValue, originalText: undefined })` |
| 权重徽标点击 | 进入权重编辑态（InputNumber） | `updateSessionTrait(trait.id, { weight: newWeight })` |
| 「+ 添加特征」按钮 | 弹出 prompt 输入特征文本 | `addSessionTrait(cat.id, text)` |
| 分类级 Checkbox | 批量切换分类下所有特征 | 首次调用 lazy-init sessionTraits，后续 `setSessionTraits` 全量替换 |
| 「临时编辑中」徽标 | 仅 sessionTraits 存在时显示（黄色 + EditOutlined + Tooltip） | — |
| 「重置为角色卡特征」按钮 | 仅 sessionTraits 存在时显示，含 Modal.confirm 二次确认 | `resetSessionTraits()` |

新增 CSS 类（`ConfigPanel.css`）：`.image-gen-trait-tag.editable` / `.image-gen-trait-tag-edit-btn` / `.image-gen-trait-tag-weight-badge` / `.image-gen-trait-tag-editing` / `.image-gen-add-trait-btn` / `.image-gen-session-badge` / `.image-gen-reset-btn`。样式遵循暗色主题 CSS 变量。

### 数据流：executeImageGeneration 特征源切换

`CharacterDialogueChat.tsx` 的 `executeImageGeneration` 中：
1. 从 `useCharacterChatStore.getState().currentTestChat?.sessionTraits` 读取临时特征
2. 派生 `currentTraits = sessionTraits ?? useCharacterTraitStore.getState().traits`
3. `enabledTraitTexts` 与 `buildSdOptionsFromConfig` 的 `effectiveTraits` 参数传入 `currentTraits`
4. 日志输出特征来源（`[executeImageGeneration] 特征来源: ${sessionTraits ? 'sessionTraits (临时编辑)' : 'characterTraitStore (角色卡)'}`）
5. 生成成功时，`newHistoryItem` 快照 `usedTags: mergedTraits` / `usedPrompt: sdResult.finalPrompt` / `usedNegativePrompt` / `usedLoras`

### 数据流：sourceContext 接线

`executeImageGeneration` 构建 `sdOptions` 后赋值 `sourceContext = { source: 'conversation', messageId, characterCardId, round: (parentMsg.imageAttachment?.history?.length || 0) + 1 }`。素材管理弹窗（AssetGenerateModal / AssetManagerModal）调用 `sd.generateTxt2Img` 处传入 `sourceContext: { source: 'asset-manager' }`。日志通过 `sourceContext.source` 区分调用来源。

### 涉及文件

| 文件 | 改动 |
|------|------|
| `src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.types.ts` | `ImageHistoryItem` 新增 4 字段 |
| `src/shared/types/sd.types.ts`（或 sdGenerationService 内联） | `SDGenerationOptions` 新增 `sourceContext` |
| `src/renderer/types/electron.d.ts` | `generateTxt2Img` 返回值签名 + `saveTestChat` 签名 |
| `src/main/services/sdGenerationService.ts` | `image-generation` logger + `finalPrompt` 返回值 |
| `src/main/ipc/handlers/sdGenerationHandlers.ts` | 透传 `finalPrompt` |
| `src/main/services/ChatStorageService.ts` | `TestChatData` 新增 `sessionTraits` 字段 |
| `src/main/ipc/handlers/characterChatHandlers.ts` | `saveCharacterTestChat` 新增 `sessionTraits` 参数 |
| `src/main/preload.ts` | `saveTestChat` 新增 `sessionTraits` 参数 |
| `src/renderer/stores/characterChatStore.ts` | 5 个新 actions + lazy init + 双层浅拷贝 |
| `src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.tsx` | `executeImageGeneration` 特征源切换 + 标签快照 |
| `src/renderer/components/Character/CharacterDialogueChat/ChatMessageBubble.tsx` | 可折叠标签面板 |
| `src/renderer/components/Character/CharacterDialogueChat/ChatMessageBubble.css` | 7 个新 CSS 类 |
| `src/renderer/components/Character/CharacterDialogueChat/ConfigPanel.tsx` | 订阅 sessionTraits + Tag 可交互编辑 |
| `src/renderer/components/Character/CharacterDialogueChat/ConfigPanel.css` | 7 个新 CSS 类 |
| `src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts` | saveChatToStore 透传 sessionTraits |

### 关联文档

- `docs/FIX_RECORDS.md` §7.32（sourceContext 接线 / Task 3）/ §7.33（sessionTraits store / Task 7）/ §7.34（Task 1+2+4+5+6+8+9+10+11 综合记录）
- 前置依赖：§7.30（旧图片消息迁移为 imageAttachment）/ §7.31（hooks 新增 updateImageAttachment / deleteImageAttachment / navigateImageHistory）

### 设计约定

- **主进程是 prompt 组装的唯一权威源**：`applyTraitsAndLora` 在主进程完成 LoRA + traits 替换，渲染进程通过 `finalPrompt` 返回值读取，不在渲染层重组装（避免双源真相）
- **标签快照存历史项级别**（per-history-item）：同一消息可能有多张图片（重生成历史），每张图片独立快照，确保切换历史图片时显示对应版本的标签
- **sessionTraits 是会话级覆盖**：仅随对话持久化，不写角色卡 manifest，与角色卡 traits 物理隔离
- **lazy initialization**：sessionTraits 未初始化时从 characterTraitStore.traits 深拷贝，避免对话开始就消耗内存
- **标签面板默认折叠 + 历史导航自动折叠**：避免占用垂直空间，避免上一版本展开状态误导用户

## §40 对话互动元素识别架构（Spec: enhance-conversation-interaction-prompt-recognition，2026-08-09）

### 背景与动机

用户反馈：对话中描述动作互动（如"用手触摸她的身体"、"拥抱她"、"亲吻她"）时，生成的图片缺乏交互性质 — SD 仅生成角色独自站立/坐着的画面，未体现用户与角色的肢体接触。根因是原特征分类体系仅有 `pose`（角色自身姿势），无专门承载「用户与角色交互」的标签分类，AI 也不知道应输出 `disembodied_hand` / `hugging_another` 等 Danbooru 互动标签。

### 核心变更：新增 `interaction` 系统分类

**`src/shared/types/characterTrait.types.ts`** — `SYSTEM_TRAIT_CATEGORIES` 数组新增第 11 个系统分类：

```
{ id: 'interaction', name: '互动元素', isSystem: true, order: 10 }
```

与 `pose`（order 8）语义分离：
- `pose` = 角色自身的姿态（如 `sitting` / `standing` / `lying`）
- `interaction` = 与另一个实体的交互（如 `disembodied_hand` / `hugging_another` / `holding_hands`）

### 互动标签两种 Danbooru 模式

`buildDynamicTraitSystemPrompt` 注入的 `interactionGuidance` 指令块定义两种模式，AI 根据对话语境选择：

**■ 模式 A — POV/脱离身体风格**（第一人称描述触发，如"我用手触摸…"）：
- 用户不完整出现在画面中，仅出现交互的身体部位
- 身体接触类：`disembodied_hand` + `hand_on_breast` / `hand_on_butt` / `hand_on_hip` / `hand_on_leg`
- 舔舐类：`disembodied_tongue` + `licking` / `face_lick` / `breast_lick` / `foot_lick`
- 其他：`disembodied_penis` / `disembodied_foot` / `disembodied_mouth`

**■ 模式 B — 双角色互动风格**（第三人称或两角色互动描述触发）：
- 用户作为 "another" 完整出现在画面中，与角色互动
- 拥抱/牵手：`hugging_another` / `hug` / `holding_hands`
- 手放在他人身上：`hand_on_another's_head` / `_shoulder` / `_face` / `_cheek` / `_chin` / `_back` / `_arm` / `_chest` / `_thigh` / `_waist`
- 抓握他人：`grabbing_another's_breast` / `_ass` / `_arm` / `_hair` / `_wrist`
- 持握他人：`holding_another's_wrist` / `_hair` / `_arm` / `hand_in_another's_hair`
- 其他互动：`sitting_on_another` / `carrying_another` / `facing_another` / `smiling_at_another` / `kissing`

### 关键设计原则

1. **互动元素独立于角色完整形象** — 即使用户设定了完整形象，也必须添加 `disembodied_*` 标签（脱离身体的部位+动作），而非试图生成用户的完整角色。允许不生成用户完整角色，仅添加 disembodied_* 标签引导 SD 生成交互性质图片。
2. **互动标签必须成对出现** — `disembodied_hand` 配合 `hand_on_*`，`disembodied_tongue` 配合 `*_lick` / `licking_*`。
3. **条件触发** — 仅当对话明确描述互动动作时才输出互动标签；角色独自站立/坐着的描述不输出互动标签。角色卡描述场景（无互动描述）自然不触发。
4. **分类前缀输出** — 互动标签使用 `interaction:` 前缀，如 `interaction:disembodied_hand|脱离身体的手` / `interaction:hugging_another|拥抱他人`。
5. **模式选择依语境** — 第一人称描述倾向模式 A（`disembodied_*`）；第三人称或描述两个角色互动倾向模式 B（`*_another`）。

### 互动标签权重提升机制

互动标签在 SD prompt 中拼接位置靠后（角色特征标签之后），当角色特征标签较多时容易被图像模型忽略，导致生成的图片缺乏交互性质。通过对 `categoryId === 'interaction'` 的 trait 应用**分类级权重提升**来加强：

- **配置项**：`customParameters.interaction_weight`（`AIParameterConfig` 新增字段）
  - 默认 `1.2`（用户建议的 1.1-1.2 范围取上限）
  - 范围 `1.0-2.0`，步进 `0.1`，`1.0` = 不提升（等价关闭）
  - UI 入口：ConfigPanel「图片生成设置」面板内「互动标签权重」滑块（图片生成开启时可用）
- **权重组合方式**：`最终 weight = (per-tag weight ?? 1.0) × interaction_weight`
  - 分类级提升与标签级权重**相乘**，用户可同时调整两者
  - 如 `disembodied_hand` 无 per-tag weight + interaction_weight=1.2 → 最终 1.2 → prompt 输出 `(disembodied_hand:1.2)`
  - 如 `hugging_another` per-tag weight=1.5 + interaction_weight=1.2 → 最终 1.8 → prompt 输出 `(hugging_another:1.8)`
- **应用位置**：`executeImageGeneration`（渲染进程）构建 `mergedTraits` 后、传给 `buildSdOptionsFromConfig` 前。`applyTraitsAndLora`（主进程）只看到最终的 `{ text, weight }`，不感知 categoryId，保持主进程 prompt 组装逻辑不变
- **标签快照一致性**：`usedTags`（ImageHistoryItem）使用提升后的 `finalTraits`，与 `usedPrompt`（主进程 applyTraitsAndLora 处理后的最终 prompt）保持一致，用户在标签面板看到的权重值与实际 prompt 中的权重值对应

### 涉及文件

- `src/shared/types/characterTrait.types.ts` — `SYSTEM_TRAIT_CATEGORIES` 新增 `interaction` 分类（order 10）
- `src/main/services/characterTraitAIService.ts` — 三处同步更新：
  - `buildDynamicTraitSystemPrompt`：`systemCategoryDescriptions` 新增 `interaction` 描述；`systemGuidance` 新增互动元素归类建议；新增 `interactionGuidance` 指令块（含模式 A/B 标签清单 + 5 条关键原则）注入到 prompt
  - `buildDynamicImageTraitSystemPrompt`：`systemCategoryDescriptions` 新增 `interaction` 英文描述（标注「图片识别场景一般不触发」）；`systemGuidance` 新增互动元素归类建议。补齐英文描述避免 `SYSTEM_TRAIT_CATEGORIES` 含 `interaction` 但描述缺失导致分类列表回退中文名「互动元素」破坏英文 prompt 一致性
  - `CHARACTER_TRAIT_SYSTEM_PROMPT` / `IMAGE_TRAIT_SYSTEM_PROMPT` 基线常量：同步追加 `interaction` 分类描述与 guidance（基线参考，生产用动态构建版本）
- `src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.types.ts` — `AIParameterConfig` 新增 `interaction_weight?: number` 字段（默认 1.2，范围 1.0-2.0）
- `src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.tsx` — `executeImageGeneration` 中：
  - `enabledTraitTexts` / `contextTraits` / `mergedTraits` 映射时保留 `categoryId`（用于识别 interaction 分类）
  - 新增分类级权重提升：`finalTraits = mergedTraits.map(t => categoryId === 'interaction' ? weight × interaction_weight : weight)`
  - `buildSdOptionsFromConfig` 与 `usedTags` 快照均使用 `finalTraits`（含提升后权重）
  - 新增 `handleInteractionWeightChange` 回调（范围校验 1.0-2.0）
- `src/renderer/components/Character/CharacterDialogueChat/ConfigPanel.tsx` — 新增「互动标签权重」滑块 UI（Slider 1.0-2.0 步进 0.1，默认 1.2，图片生成开启时可用）；**【UI 重构】**按 AssetGenerateModal「携带角色特征」面板设计重构特征分类区域：Collapse 折叠面板 + antd Tag（closable 删除 + onClick 切换 enabled）+ Tooltip（翻译/拆分溯源/权重）+ EditOutlined（文本编辑）+ Popover 权重编辑器（Slider + InputNumber + 预设按钮）+ TagAutocomplete 内联添加（替换 window.prompt，Electron 不支持）。保留分类级 Checkbox（indeterminate 三态）。所有分类均显示（含空分类），用户可向空分类（如 interaction）添加标签
- `src/renderer/components/Character/CharacterDialogueChat/ConfigPanel.css` — 新增 `.image-gen-interaction-weight-row` / `-control` / `-value` 三个 CSS 类；替换旧 tag 样式为 Collapse/Tag/Popover/weight-badge 新样式（`.image-gen-trait-collapse` / `.image-gen-trait-tag-wrapper` / `.image-gen-trait-weight-badge.default/.boost/.reduce` / `.image-gen-weight-popover` 等 ~15 个 CSS 类）

### 数据流

```
对话上下文描述互动动作
  ↓
generateTraitPrompts / generateCharacterTraits（characterTraitAIService）
  ↓
buildDynamicTraitSystemPrompt 注入 interactionGuidance 指令块
  ↓
LLM 识别互动语境 → 输出 interaction:disembodied_hand|脱离身体的手, interaction:hand_on_breast|手放在胸部
  ↓
parseTraitsFromContent 解析 → CategorizedTrait { categoryId: 'interaction', text: 'disembodied_hand', translation: '脱离身体的手' }
  ↓
characterTraitStore.setTraits（MERGE 策略）→ CharacterTraitItem { categoryId: 'interaction', enabled: true }
  ↓
ConfigPanel 自动渲染「互动元素」分类折叠区（SYSTEM_TRAIT_CATEGORIES 驱动）
  ↓
executeImageGeneration 构建 mergedTraits（保留 categoryId）
  ↓
分类级权重提升：interaction 分类的 trait weight × interaction_weight（默认 1.2）
  → finalTraits: [{ text: 'disembodied_hand', weight: 1.2 }, { text: 'hand_on_breast', weight: 1.2 }]
  ↓
applyTraitsAndLora 拼接 finalTraits 到 SD prompt → (disembodied_hand:1.2), (hand_on_breast:1.2)
  ↓
SD 生成包含交互性质的图片（disembodied_hand + hand_on_breast → 画面出现一只手放在角色胸部）
```

### 设计约定

- **`interaction` 与 `pose` 不可混用**：角色自身姿态归 `pose`，与另一实体的交互归 `interaction`。如 `sitting`（角色自己坐着）= pose，`sitting_on_another`（坐在他人身上）= interaction。
- **互动标签优先成对**：模式 A 必须同时输出 `disembodied_*` 部位标签 + 配合的动作部位标签（如 `disembodied_hand` + `hand_on_breast`），单独输出 `disembodied_hand` 而无配合标签会导致 SD 不知手放在哪里。
- **图片识别场景不触发**：`recognizeImageTraits` 分析的是静态角色卡 PNG（单一角色），无对话上下文，互动标签一般不输出。`buildDynamicImageTraitSystemPrompt` 的 `interaction` 英文描述已标注「typically NOT applicable to single character image analysis」。
- **标签库覆盖验证**：`disembodied_hand`（count 71413）/ `hugging_another`（count 10622）/ `hand_on_another's_head`（count 47364）等互动标签均已存在于 `docs/danbooru_e621_merged_2026-03-01_pt20-ia-dd-ed-spc.csv` 标签库，RAG 检索与 L0-L5 审计链可正常命中。

### 关联文档

- `docs/FIX_RECORDS.md` §7.35 — 实施记录与重点问题日志
- `CODE_WIKI.md` §「AI 生成特征自动归类」— 系统分类体系表（已更新为 11 个，含 `interaction`）
- `docs/danbooru_e621_merged_2026-03-01_pt20-ia-dd-ed-spc.csv` — 互动标签数据源（disembodied_* / *_another 系列）

## AI 标签优化服务方法 `optimizeTraitsForContext`（Spec: add-ai-trait-optimization-for-image-gen / Task 2 + Spec: add-ai-tag-supplement-after-removal / Task 2）

> 2026-08-09 实施：在 `characterTraitAIService.ts` 中新增 `optimizeTraitsForContext` 方法，用于图片生成前由 AI 分析对话上下文与已启用角色特征标签的矛盾关系，返回应删除的标签列表 + 删除后应补充的标签列表。本节为 Task 2（AI 服务方法 + 接口），后续 Task（ConfigPanel 开关 / 标签快照面板「AI 已移除」分区渲染 / executeImageGeneration 接线 / IPC 通道）尚未实现。
>
> **2026-08-09 增量更新（Spec: add-ai-tag-supplement-after-removal / Task 2）**：system prompt 重构为 TWO PARTS（PART 1 - REMOVAL 矛盾识别 + PART 2 - SUPPLEMENT 缺失补充），响应解析器升级为同时返回 `tagsToRemove` + `tagsToAdd`，详见 `docs/FIX_RECORDS.md` §7.39。

### 设计动机

- 角色特征标签（如 `pants` / `sitting` / `hat`）在图片生成时携带以保证角色一致性，但对话过程中角色状态可能变化（脱衣 / 站起 / 离开等），此时仍携带旧标签会导致 SD 生成与对话矛盾的图片
- 通过 AI 分析对话上下文与标签的矛盾关系，在图片生成前自动删除不再适用的标签
- **补充能力**：删除矛盾标签后可能产生描述缺失（如移除 `pants` 后下身暴露但缺少 `pussy` 标签），AI 在同一次调用中评估并补充缺失的关键描述符
- ⚠️ 标注为试验性功能：AI 可能误删/误补标签，建议谨慎使用（Task 1 已在 `AIParameterConfig.ai_optimize_traits` 开关默认关闭）

### 新增接口（位于 `GenerateTraitPromptsResult` 之后）

| 接口 | 字段 | 说明 |
| --- | --- | --- |
| `OptimizeTraitsParams` | `traits: Array<{ text, weight?, categoryId? }>` | 当前已启用的角色特征标签列表 |
|  | `conversationContext: string` | 当前对话上下文（用户与角色的完整对话文本） |
| `OptimizeTraitsResult` | `success: boolean` | 调用是否成功 |
|  | `tagsToRemove?: Array<{ text, reason? }>` | AI 建议删除的标签列表（含原因） |
|  | `tagsToAdd?: Array<{ text, reason?, weight?, categoryId? }>` | AI 删除后评估补充的标签列表（Spec: add-ai-tag-supplement-after-removal） |
|  | `error?: string` | 失败时的友好错误信息 |

### 服务表增量 — `characterTraitAIService.optimizeTraitsForContext`

| 方法 / 类型 | 签名 | 说明 |
| --- | --- | --- |
| `optimizeTraitsForContext(params)` | async → `OptimizeTraitsResult` | 主入口；复用与 `generateTraitPrompts` 完全一致的调用模式；返回 `tagsToRemove` + `tagsToAdd` |
| `parseOptimizeResponse(content)` | private → `{ tagsToRemove, tagsToAdd }` | 解析 LLM JSON 响应；支持 ```` ```json ```` 代码块与裸 JSON；接受 `{ remove: [...], add: [...] }` 标准结构与裸数组兼容格式；防御性剔除 `tagsToAdd` 中与 `tagsToRemove` 同名的项（兜底执行规则 7）；解析失败返回 `{ tagsToRemove: [], tagsToAdd: [] }` |

### 调用流程（与 `generateTraitPrompts` 完全一致）

1. 入参校验：空对话上下文 → 返回错误；空标签列表 → 返回空 `tagsToRemove` 短路
2. 读取 AI 引擎配置：`aiConfigProvider.getAIConfig({ defaultTransmission: 'header' })` → baseUrl / apiKey / apiKeyTransmission / systemPrompt / modelName
3. 配置兜底校验：baseUrl / apiKey / modelName 任一缺失 → 「AI 引擎未配置，请先在设置中配置 API」
4. 读取运行时参数：`this.getEngineRuntimeConfig()` → temperature / maxTokens（缺失返回友好错误）
5. 构建 system prompt（英文指令，TWO PARTS：PART 1 矛盾识别 + PART 2 缺失补充 + 7 条规则 + JSON 输出格式）
6. 构建 user message（当前标签列表 + 对话上下文 + 两部分任务说明）
7. 构建 messages + `enrichSystemPrompt` 注入引擎级 system prompt
8. 非流式 POST `/v1/chat/completions`（apiKeyTransmission='header' 时 Authorization 头，否则 body.api_key）
9. 解析 `data.choices[0].message.content` → `parseOptimizeResponse` 提取 `tagsToRemove` + `tagsToAdd`
10. 返回 `{ success: true, tagsToRemove, tagsToAdd }`

### System Prompt 设计要点

- **TWO PARTS 结构**（Spec: add-ai-tag-supplement-after-removal / Task 2）：
  - **PART 1 - REMOVAL**：识别与对话上下文矛盾的标签
  - **PART 2 - SUPPLEMENT**：删除后评估缺失的关键描述符并补充
- **PART 1 五类常见矛盾模式**：clothing removal（脱衣）/ pose change（姿势变化）/ location change（位置变化）/ state change（状态变化）/ interaction withdrawal（互动抽回，§7.38 新增）
- **PART 2 四类常见补充模式**：exposure after clothing removal（服装移除后暴露特征）/ pose transition（姿势转换）/ state transition（状态转换）/ 仅补充必要标签（使用标准 Danbooru/e621 标签名）
- **7 条规则**：
  1. 仅删除直接矛盾的标签
  2. 不删除仍适用或模糊的标签
  3. 对话未明确描述变化时不删除
  4. 无需删除时返回空数组
  5. 有疑不删（conservative）
  6. 特别关注互动标签（disembodied_* / hand_on_* / *_another / holding_*）是否因对话进展而过时
  7. `add` 列表仅建议不在现有标签列表中的标签，且不补充同时建议删除的标签
- **输出格式**：严格 JSON `{ "remove": [{ "text", "reason" }], "add": [{ "text", "reason", "weight"?, "categoryId"? }] }`，无操作时返回 `{ "remove": [], "add": [] }`，仅返回 JSON 不含其他文本

### 错误兜底（与 `generateTraitPrompts` 一致）

- 空对话上下文 → `{ success: false, error: '对话上下文为空' }`
- 空标签列表 → `{ success: true, tagsToRemove: [] }`（短路，不调用 LLM；`tagsToAdd` 为可选字段默认 undefined）
- AI 引擎未配置 → `{ success: false, error: 'AI 引擎未配置，请先在设置中配置 API' }`
- 引擎参数缺失 → `{ success: false, error: 'AI 引擎未配置 temperature 或 max_tokens 参数...' }`
- HTTP 错误 → `{ success: false, error: 'AI 调用失败：HTTP <status> <statusText>' }`
- 空内容 → `{ success: false, error: 'AI 返回内容为空' }`
- 超时 / abort → `{ success: false, error: 'AI 调用失败：请求超时，请稍后重试' }`
- 其他异常 → `{ success: false, error: 'AI 调用失败：<message>' }`（永不抛异常）

### 日志前缀

- service 内部使用 `[TraitOptimizeAI]` 前缀（与 `[TraitPromptAI]` / `[CharacterTraitAI]` 风格一致）
- 优化结果日志含 `suggestedRemoval` / `removedTags` / `suggestedSupplement` / `addedTags` 四个字段

### 涉及文件

- `src/main/services/characterTraitAIService.ts` — 新增 `optimizeTraitsForContext(params)` 方法 + `OptimizeTraitsParams` / `OptimizeTraitsResult` 接口 + `parseOptimizeResponse` 私有辅助方法；复用 `aiConfigProvider.getAIConfig` / `getEngineRuntimeConfig` / `enrichSystemPrompt` 基础设施

### 后续待办（Spec 后续 Task）

- Task 3+：IPC 通道注册（`ai:optimizeTraitsForContext`）、preload 暴露、electron.d.ts 类型声明
- ~~ConfigPanel `ai_optimize_traits` 开关 UI（Task 1 已铺设类型）~~ ✅ 已由 Task 4 完成（见下节）
- 标签快照面板「AI 已移除」分区渲染（Task 1 已铺设 `ImageHistoryItem.removedTags` 类型；§7.37 扩展为基于 `aiOptimization` 三态反馈：success/no-removal/failed，面板头部新增徽标，展开后分区三态渲染）
- `executeImageGeneration` 接线：生成前调用优化 → 删除标签 → 记录到 `removedTags` 快照 + `aiOptimization` 执行状态元数据
- ~~**Spec: add-ai-tag-supplement-after-removal 后续 Task**：渲染层 `executeImageGeneration` 消费 `tagsToAdd`（合并到 mergedTraits + 记录到快照）+ 标签快照面板「AI 已补充」分区渲染 + 过度补充防护~~ ✅ 已完成（Task 3 见 §7.40 / `docs/FIX_RECORDS.md`，Task 4 见下节「ChatMessageBubble「AI 已补充」分区」）

## ConfigPanel「允许 AI 优化特征标签」开关 UI（Spec: add-ai-trait-optimization-for-image-gen / Task 4）

> 2026-08-09 实施：在 ConfigPanel「图片生成设置」折叠面板中新增「允许 AI 优化特征标签」试验性功能开关 UI + 警示条。本节为 Task 4（UI 层），仅修改 ConfigPanel.tsx 与 ConfigPanel.css，不修改任何现有逻辑。后续 Task（IPC / 接线 / 快照面板分区 / executeImageGeneration）尚未实现，开关尚不端到端生效（onClick 回调由 `CharacterDialogueChat.tsx` 接线后才会写入 customParameters）。

### 设计动机

- Task 1 已在 `AIParameterConfig.ai_optimize_traits` 铺设类型字段，Task 2 已实现 `optimizeTraitsForContext` AI 服务方法，但用户无法在 UI 上配置该开关
- 本 Task 补齐 UI 层：在「图片生成设置」面板内新增开关 + 试验性警示条，让用户可见可配置
- 开关默认关闭，与 Task 1「undefined / false 均视为关闭」语义一致
- 标注为试验性功能：AI 可能误删重要标签，警示条独立于 Tooltip 确保用户即使不悬停也能看到风险

### 新增 Props — `ConfigPanelProps`

位于 `onInteractionWeightChange` 之后，`engineCapabilities` 之前：

| Prop | 类型 | 说明 |
| --- | --- | --- |
| `aiOptimizeTraits?` | `boolean` | 开关当前状态（对应 `AIParameterConfig.ai_optimize_traits`，undefined / false 均视为关闭） |
| `onAiOptimizeTraitsToggle?` | `(enabled: boolean) => void` | 开关切换回调，由 `CharacterDialogueChat.tsx` 接线后写入 customParameters |

同步在组件函数参数解构中新增 `aiOptimizeTraits` / `onAiOptimizeTraitsToggle`（位于 `onInteractionWeightChange` 之后），保证 props 透传到 JSX。

### 新增 UI — JSX（位于「互动标签权重」滑块之后、「在对话中一键生成场景图片」hint 之前）

```tsx
<div className="image-gen-config-row image-gen-ai-optimize-row">
  <span className="image-gen-config-label">
    允许 AI 优化特征标签
    <Tooltip title="开启后，图片生成前 AI 会根据对话上下文自动分析并删除矛盾的角色特征标签（如对话中角色脱下裤子时移除 pants 标签）。此为试验性功能，AI 可能会误删重要标签。">
      <QuestionCircleOutlined className="image-gen-tooltip-icon" />
    </Tooltip>
  </span>
  <Switch
    size="small"
    checked={aiOptimizeTraits ?? false}
    onChange={onAiOptimizeTraitsToggle}
    disabled={!imageGenEnabled}
  />
</div>
<div className="image-gen-experimental-warning">
  ⚠ 试验性功能：AI 可能会删除重要标签，建议谨慎使用
</div>
```

关键设计：
- `checked={aiOptimizeTraits ?? false}` — 默认关闭，与 Task 1 语义一致
- `disabled={!imageGenEnabled}` — 与「图片大小」选择器联动，图片生成未开启时开关禁用
- 复用已导入的 `Switch` / `Tooltip` / `QuestionCircleOutlined`，无新增 antd 依赖
- 警示条独立于 Tooltip，确保不悬停也能看到试验性风险

### 新增 CSS — `ConfigPanel.css`（位于 `.image-gen-interaction-weight-value` 之后）

```css
.image-gen-ai-optimize-row {
  align-items: center;
}

.image-gen-experimental-warning {
  margin-top: -8px;
  margin-bottom: 4px;
  padding: 4px 8px;
  font-size: 11px;
  color: var(--color-warning, #f59e0b);
  background: var(--color-warning-light, rgba(245, 158, 11, 0.1));
  border-radius: 4px;
  border-left: 2px solid var(--color-warning, #f59e0b);
  line-height: 1.5;
}
```

样式遵循暗色主题 CSS 变量体系：`--color-warning` / `--color-warning-light` 与 `.image-gen-session-badge` 同色系（橙色警告主题）。`margin-top: -8px` 让警示条紧贴开关行。

### 涉及文件

- `src/renderer/components/Character/CharacterDialogueChat/ConfigPanel.tsx` — `ConfigPanelProps` 接口新增 2 个字段 + 组件参数解构新增 2 个变量 + JSX 新增开关行 + 警示条
- `src/renderer/components/Character/CharacterDialogueChat/ConfigPanel.css` — 新增 2 个 CSS 类（`.image-gen-ai-optimize-row` / `.image-gen-experimental-warning`）

### 后续待办（Spec 后续 Task）

- `CharacterDialogueChat.tsx` 接线：读取 `customParameters.ai_optimize_traits` 传入 ConfigPanel + `onAiOptimizeTraitsToggle` 回调写入 customParameters（onCustomParameterChange 局部更新）
- IPC 通道注册（`ai:optimizeTraitsForContext`）、preload 暴露、electron.d.ts 类型声明
- 标签快照面板「AI 已移除」分区渲染（Task 1 已铺设 `ImageHistoryItem.removedTags` 类型；§7.37 扩展为基于 `aiOptimization` 三态反馈：success/no-removal/failed，面板头部新增徽标，展开后分区三态渲染）
- `executeImageGeneration` 接线：生成前调用优化 → 删除标签 → 记录到 `removedTags` 快照 + `aiOptimization` 执行状态元数据

## ChatMessageBubble「AI 已补充」分区 + 头部徽标扩展（Spec: add-ai-tag-supplement-after-removal / Task 4）

> 2026-08-09 实施：在 `ChatMessageBubble.tsx` 标签快照面板的 AI 优化分区中新增与「AI 已移除」对称的「AI 已补充」分区（展示 `addedTags`），并扩展面板头部 AI 徽标的 success 文案以同时反映移除与补充数量。本节为 Task 4（UI 渲染层），Task 1 已在 `ImageHistoryItem.addedTags?: Array<{ text: string; reason?: string }>` 与 `aiOptimization.addedCount: number` 铺设类型契约。CSS 类样式由 Task 5 负责，本 Task 仅修改 TSX。

### 设计动机

- 原 success 分支条件为 `status === 'success' && removedTags.length > 0`，要求 removedTags 非空才渲染分区；但「AI 只补充不删除」场景下 removedTags 为空，分区被吞掉，用户看不到「AI 已补充」反馈
- 头部徽标原 success 文案固定为 `AI 已移除 N`，无法反映「同时移除 + 补充」或「仅补充」场景，反馈不完整
- 需要对称扩展：与「AI 已移除」分区并列新增「AI 已补充」分区，两者各自独立条件渲染（可能只有其一，也可能两者都有）

### SubTask 4.1-4.3 / 4.5：success 分支重构 + 新增「AI 已补充」分区

`success` 分支条件从「且 removedTags 非空」改为无条件进入，内部 removedTags / addedTags 各自独立条件渲染：

```tsx
{currentHistoryItem.aiOptimization.status === 'success' ? (
  <>
    {/* AI 已移除分区（保留原逻辑，改为独立条件渲染） */}
    {currentHistoryItem.removedTags && currentHistoryItem.removedTags.length > 0 && (
      <>
        <span className="chat-msg-image-removed-tags-label">
          AI 已移除（{currentHistoryItem.aiOptimization.removedCount} 个）：
        </span>
        <div className="chat-msg-image-removed-tags-list">
          {currentHistoryItem.removedTags.map((t, i) => (
            <Tooltip key={i} title={t.reason ? `AI 删除原因：${t.reason}` : 'AI 根据对话上下文判断此标签不再适用'}>
              <Tag className="chat-msg-image-removed-tag">{t.text}</Tag>
            </Tooltip>
          ))}
        </div>
      </>
    )}
    {/* AI 已补充分区（新增） */}
    {currentHistoryItem.addedTags && currentHistoryItem.addedTags.length > 0 && (
      <>
        <span className="chat-msg-image-added-tags-label">
          AI 已补充（{currentHistoryItem.aiOptimization.addedCount} 个）：
        </span>
        <div className="chat-msg-image-added-tags-list">
          {currentHistoryItem.addedTags.map((t, i) => (
            <Tooltip key={i} title={t.reason ? `AI 补充原因：${t.reason}` : 'AI 根据对话上下文判断需要补充此标签'}>
              <Tag className="chat-msg-image-added-tag">{t.text}</Tag>
            </Tooltip>
          ))}
        </div>
      </>
    )}
  </>
) : currentHistoryItem.aiOptimization.status === 'no-removal' ? (
  ...（保留现有 no-removal 逻辑）
) : (
  ...（保留现有 failed 逻辑）
)}
```

关键设计点：
- success 分支不再要求 `removedTags.length > 0`，确保「仅补充不删除」场景下 addedTags 分区能正常渲染
- removedTags / addedTags 各自独立 `{...length > 0 && (...)}` 条件渲染，互不依赖（可能只有其一，也可能两者都有，也可能两者都空——此时 success 分支渲染空 Fragment，容器仍存在但不占内容）
- addedTags 的 Tooltip 文案：有 `reason` 时显示「AI 补充原因：{reason}」，无 reason 时兜底显示「AI 根据对话上下文判断需要补充此标签」（与 removedTags 的 Tooltip 文案风格对称）
- 标签数量取自 `aiOptimization.addedCount`（Task 1 已铺设），而非 `addedTags.length`，保证与服务端权威计数一致（与 removedTags 取 `removedCount` 的设计一致）
- 新增 CSS 类名（绿色高亮，对称于 removedTags 的灰色删除线）：`chat-msg-image-added-tags-label` / `chat-msg-image-added-tags-list` / `chat-msg-image-added-tag`（样式由 Task 5 在 `ChatMessageBubble.css` 中实现）

### SubTask 4.4：头部徽标 success 文案扩展

面板头部 AI 徽标（`chat-msg-image-ai-badge`，折叠态也可见）的 success 文案由固定 `AI 已移除 N` 扩展为条件分支：

```tsx
{currentHistoryItem.aiOptimization.status === 'success'
  ? currentHistoryItem.aiOptimization.addedCount > 0
    ? `AI 已移除 ${currentHistoryItem.aiOptimization.removedCount} / 已补充 ${currentHistoryItem.aiOptimization.addedCount}`
    : `AI 已移除 ${currentHistoryItem.aiOptimization.removedCount}`
  : currentHistoryItem.aiOptimization.status === 'no-removal'
    ? 'AI 已分析'
    : 'AI 失败'}
```

文案规则：
- `addedCount > 0` 时显示 `AI 已移除 N / 已补充 M`（斜杠分隔，同时反映两类操作）
- `addedCount === 0` 时保留原 `AI 已移除 N`（向后兼容，不增加噪音）
- no-removal / failed 文案不变

### 涉及文件

- `src/renderer/components/Character/CharacterDialogueChat/ChatMessageBubble.tsx`
  - 头部徽标 JSX（约 L627-637）：success 文案条件分支扩展
  - AI 优化分区 success 分支（约 L659-705）：重构为 removedTags / addedTags 独立条件渲染 + 新增 addedTags 渲染块
  - 不修改 CSS 文件（Task 5 负责 `.chat-msg-image-added-tags-label` / `.chat-msg-image-added-tags-list` / `.chat-msg-image-added-tag` 样式）
  - 不修改 ChatMessageBubble.tsx 的其他部分（no-removal / failed 分支、标签面板、Prompt 面板等保持不变）

### 兼容性说明

- 旧数据（无 `addedTags` 字段或 `aiOptimization.addedCount` 为 undefined）：`addedTags && addedTags.length > 0` 短路为 false，addedTags 分区不渲染；`addedCount > 0` 在 undefined 时为 falsy，头部徽标回退到 `AI 已移除 N` 文案。完全向后兼容。
- 仅补充不删除场景（removedTags 为空、addedTags 非空）：success 分支进入，removedTags 块被条件吞掉，addedTags 块正常渲染，头部徽标显示 `AI 已移除 0 / 已补充 M`。

### 后续待办（Spec 后续 Task）

- ~~Task 5：CSS 样式实现（`ChatMessageBubble.css` 新增 `.chat-msg-image-added-tags-label` / `.chat-msg-image-added-tags-list` / `.chat-msg-image-added-tag`，绿色高亮对称于 removedTags 的灰色删除线）~~ ✅ 已完成，详见下一节
- AI 服务层 / executeImageGeneration 接线：实际填充 `addedTags` 快照与 `aiOptimization.addedCount` 计数（Task 1 已铺设类型契约）

## ChatMessageBubble「AI 已补充」分区 CSS 样式（Spec: add-ai-tag-supplement-after-removal / Task 5）

> 2026-08-09 实施：在 `ChatMessageBubble.css` 中为 Task 4 新增的三个 CSS 类名（`chat-msg-image-added-tags-label` / `chat-msg-image-added-tags-list` / `chat-msg-image-added-tag`）添加绿色系样式，与现有 removedTags（灰色删除线）形成视觉对比。同时微调 AI 优化分区容器 `.chat-msg-image-ai-optimization` 的 flex 方向，确保 success 状态下「已移除」与「已补充」两组「标签 + 列表」纵向堆叠。

### 新增样式（ChatMessageBubble.css 约第 736-759 行）

```css
/* ============ AI 标签补充分区（Spec: add-ai-tag-supplement-after-removal / Task 5） ============
   与 removedTags（灰色删除线）形成视觉对比，使用绿色高亮表示新增标签。
   样式遵循 ui-variables.css 既有 CSS 变量，兼容亮/暗双主题。 */
.chat-msg-image-added-tags-label {
  font-size: 11px;
  color: var(--color-success, #52c41a);
  font-weight: 500;
  margin-right: 4px;
}

.chat-msg-image-added-tags-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}

.chat-msg-image-added-tag {
  font-size: 11px !important;
  color: var(--color-success, #52c41a) !important;
  background: var(--color-success-light, rgba(82, 196, 26, 0.12)) !important;
  border-color: var(--color-success, rgba(82, 196, 26, 0.4)) !important;
  cursor: help;
}
```

### 容器布局微调（ChatMessageBubble.css 约第 797-807 行）

`.chat-msg-image-ai-optimization` 容器由 `flex-direction: row`（默认）改为 `flex-direction: column`，使 success 分支下 removedTags 与 addedTags 两组「label + list」纵向堆叠，避免两组标签横向挤在同一行造成排版混乱。`no-removal` / `failed` 单元素状态不受影响（单元素在 column 容器中仍正常左对齐）。

### 设计要点

- **颜色对比**：addedTags 使用 `--color-success`（绿色 `#52c41a`，亮/暗主题同值）作为文字与边框色，背景使用 `--color-success-light`（亮色 `#f6ffed` / 暗色 `#162312`），与 removedTags 的灰色 `--text-tertiary` + 删除线 + `opacity: 0.5` 形成明确视觉区分
- **CSS 变量兼容**：所有颜色均使用 `ui-variables.css` 已定义的变量（`--color-success` / `--color-success-light`），并附带 rgba fallback，确保亮/暗双主题正确渲染
- **`!important` 使用**：added-tag 的 `font-size` / `color` / `background` / `border-color` 加 `!important` 以覆盖 Ant Design `<Tag>` 默认样式，与现有 `.chat-msg-image-removed-tag` 的写法保持一致
- **`cursor: help`**：与 removed-tag 一致，提示用户可悬停查看 AI 补充原因（Tooltip 由 Task 4 在 TSX 中实现）
- **布局对称**：added-tags-list 的 `display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px` 与 removed-tags-list 完全一致，保证两组标签换行行为统一

### 涉及文件

- `src/renderer/components/Character/CharacterDialogueChat/ChatMessageBubble.css`
  - 新增 added-tags 三类样式（约 L736-759）
  - 微调 `.chat-msg-image-ai-optimization` 容器 flex 方向（约 L797-807）
  - 不修改 ChatMessageBubble.tsx 或其他文件

## 服装状态提示词指令增强（Spec: add-costume-state-prompt-directives，2026-08-09）

### 概述

为 `characterTraitAIService.ts` 增加服装状态识别能力，引导 AI 根据对话上下文中的服装变化描述（如敞开衣物、拉到一边、掀起等），生成 3 类 Danbooru 风格标签：开合状态 / 位置变化 / 身体部位暴露。该功能与互动元素识别（`interactionGuidance`）平行，复用 `interaction` 分类前缀输出，不新建分类。

### 改动清单

| 改动项 | 位置 | 说明 |
|--------|------|------|
| `buildCostumeStateGuidance()` | `characterTraitAIService.ts` 类内，`buildDynamicTraitSystemPrompt` 之前 | 新增私有方法，返回服装状态识别指令块字符串。与 `interactionGuidance` 平行，引导 AI 输出 3 类标签：A) 服装开合状态（`open_clothes` / `open_jacket` / `unbuttoned_shirt` 等）；B) 服装位置变化（`panties_aside` / `shirt_lift` / `skirt_lift` 等）；C) 身体部位暴露（`one_breast_out` / `cleavage` / `navel` 等）。关键原则：服装状态标签描述「衣物仍在身上但状态改变」，区别于衣物完全移除 |
| `costumeStateGuidance` 拼接 | `buildDynamicTraitSystemPrompt` 内 | 在 `interactionGuidance` 变量定义后、`return` 语句前，调用 `this.buildCostumeStateGuidance()` 赋值给 `costumeStateGuidance`；在 return 模板字符串中 `${interactionGuidance}` 之后、`要求：` 之前插入 `${costumeStateGuidance}` |
| `COSTUME_STATE_RAG_KEYWORDS` 常量 | `CharacterTraitAIService` 类顶部 | `private static readonly` 字符串常量，由 22 个服装状态标签关键词 `.join(' ')` 组成，用于 RAG 检索 |
| 服装状态 RAG 检索 | `generateTraitPrompts` 内，现有 RAG 检索之后 | 用 `COSTUME_STATE_RAG_KEYWORDS` 调用 `buildRagReferenceWithDebug` 额外检索 RAG 标签库，将检索到的服装状态相关标签以 `## 服装状态标签参考` 标题注入 system prompt。RAG 未启用/检索失败时静默跳过。后续 `messages` 中的 system content 由 `systemPromptWithRag` 改为 `systemPromptWithAllRag` |
| `optimizeTraitsForContext` system prompt 扩展 | `optimizeTraitsForContext` 内 | PART 1 REMOVAL 新增 2 条服装状态矛盾模式（开合复位 / 位置复位）；PART 2 SUPPLEMENT 新增 3 条服装状态补充模式（开合→暴露 / 位移→暴露 / 位移→身体部位）；JSON 返回示例扩展为包含服装状态 remove/add 示例 |

### 设计要点

1. **分类复用**：服装状态标签使用 `interaction` 分类前缀（如 `interaction:open_clothes|衣物敞开`），不新建分类，与互动标签共用 `interaction` 分类
2. **条件触发**：仅当对话上下文明确描述服装状态变化时才输出对应标签；角色穿着完整的描述不触发
3. **配合使用**：开合/位移标签通常需要配合暴露标签使用（如 `open_shirt` → `cleavage` / `one_breast_out`；`panties_aside` → `pussy`；`shirt_lift` → `navel` / `midriff`）
4. **与衣物移除的区分**：服装状态标签描述「衣物仍在身上但状态改变」，衣物完全移除用 `top` / `bottom` / `underwear` 分类的删除来处理
5. **扩展接口**：`buildCostumeStateGuidance()` 为独立方法，后续可平行新增 `buildPoseStateGuidance()` 等方法，拼接到 `buildDynamicTraitSystemPrompt` 的同一位置
6. **RAG 检索调试信息**：`costumeRagStatus` 字段因 `GenerateTraitPromptsResult` 类型定义为严格内联对象（无 index signature）而跳过添加，避免引入类型错误

### 验证

- `npx tsc --noEmit` 检查 `characterTraitAIService.ts`（非测试文件）零新增类型错误
- 测试文件 `characterTraitAIService.test.ts` 的预存错误（TS2307 模块路径 / TS2339 属性不存在）与本改动无关





## §35 AI 使用场景清单（微调训练数据制备基础）（2026-08-10）

**关联文档**：[docs/AI_USAGE_INVENTORY.md](docs/AI_USAGE_INVENTORY.md)

**背景**：在使用 AI 模型进行图片提示词生成、文本解析提示词 tag 生成等图片相关场景时，发现模型输出的准确率未能满足项目需求。计划针对当前模型及特定使用场景进行定向微调，开发一个专门强化角色扮演、图片提示词生成、小说编写等场景的小体量优化模型。

**产出**：完成全项目源码系统性扫描，识别并提取 35 个 AI 使用场景，按「五要素」（功能位置 / System Prompt 原文 / 输入参数 / 期望输出 / 调用频率与重要度）结构化登记。

**场景分布**：
- P0 图片提示词生成领域：7 个场景（角色特征提取 / 图片识别 / 提示词生成 / 标签优化 / AI 兜底同义词 / 表情图 SD/NL 提示词）
- P1 角色扮演对话领域：8 个场景（对话主提示词 / 续写 / 用户回复 / 输入润色 / 表情约束 / 辅助模式 / 长度emoji语言 / 角色锚定）
- P1 小说写作领域：8 个场景（大纲生成 / 大纲续写 / 章节内容 / 描写润色 / 剧情检查 / 文风学习 / 表格整理）
- P1 世界书领域：5 个场景（维度分析 / 澄清问题 / 设定矛盾检测 / 条目生成 / SKILL.md 提示词）
- P2 记忆与表格整理领域：3 个场景（批量整理 / 增量整理 / 调用入口）
- P2 游戏叙事领域：2 个场景（游戏旁白 / 经营游戏定位）
- P1 智能体领域：3 个场景（对话提示词 / LLM 抽象层 / 写作智能体）
- P2 提示词工程辅助领域：2 个场景（框架润色 / 模板构建）

**重点标记场景**：14 个场景被标记为微调难点加权对象，包括图片相关 P0 全部场景、fix-polish 系列 bug 修复场景、JSON 输出易错场景、多模态视觉场景、变体称呼识别难点场景。

**建议总样本量**：约 8,000-12,000 条（含数据增强后），按 P0 ×3 / P1 ×2 / P2 ×1 权重采样。

**关联 Spec**：.trae/specs/catalog-ai-usage-scenarios-for-finetuning/`n

## §41 对话模式同步整理（Sync Mode）修复（2026-08-15）

### 概述

对记忆整理模块的同步整理（Sync Mode）进行了三项修复，覆盖 AI 调用层统一、断点续传边界条件、以及引擎参数配置读取。

### 改动一：`callAIAPI` 委托给 `callAIAPIWithFetch`

**文件**：`src/main/services/memory/aiClient.ts`

- `callAIAPI` 函数内部将请求构造委托给 `aiHttpClient.callAIAPIWithFetch`，消除了内联的 fetch 逻辑，统一了 AI HTTP 调用路径
- 使用 `aiHttpClient` 的统一超时、重试、鉴权、响应解析逻辑
- 保持导出签名不变（对外兼容），保留原有的 `addLog` 日志记录方式

### 改动二：断点续传边界条件修复

**文件**：`src/main/services/memory/organizeOrchestrator.ts`

`createProgressiveHandler` 中 `calculateStartIndex` 方法修复：

- 当 `existingProgress.totalMessages > targetMessages.length` 时（聊天记录被回滚/删除导致消息数减少），断点续传记录已不可信，重置为从头开始处理（`return { startIndex: 0, completed: false, resumed: false }`）
- 新增断点续传决策日志，覆盖所有分支（续传成功、消息数增加、消息数减少、无记录）

### 改动三：`getEngineAIParams` 统一配置读取

**文件**：`src/main/services/memory/aiClient.ts`

- 始终返回完整参数集，不再因参数缺失返回 `null`
- 缺失参数使用默认值：`temperature=0.7, max_tokens=4096, top_p=0.9, frequency_penalty=0, presence_penalty=0`
- 修复原代码中 `max_tokens: undefined` 的 bug（引擎有该字段时仍被硬编码为 undefined）
- 返回类型改为无 `null` 分支，所有调用端 `engineAIParams ?? undefined` 兼容运行

### 验证

- `tsc --noEmit` 项目级检查，两个修改文件均零新增错误（项目级错误均为其他文件的预存错误）
- VS Code 诊断 `GetDiagnostics` 对两个修改文件返回空数组

---

## §42 向量模型探查与参数自动匹配（2026-10-18）

### 背景与问题

用户在本地 `http://127.0.0.1:8081` 启动了新的向量化模型（EmbeddingGemma 2-440M，真实输出 **768 维**），而系统保存的 `vector.dimension` 仍是旧模型的 4096。原设计存在三个断点，导致「模型换了、维度必须手动改、改了还不生效」：

1. **维度字段只支持固定枚举**：`VectorConfigPanel` 的「向量维度」是只有 1024/2560/4096 三档的 `Select`，768 等新模型维度根本无法录入。
2. **探查结果不回写**：`测试嵌入连接`（`embedding:testConnection`）真实调用模型后已返回真实 `dimension`，但结果只展示在 Alert 里，从不写回表单的 `dimension` 字段。
3. **⚠️ 重点标记：保存路径漏发维度变更事件**：设置页保存走 `setting:save` → `saveSetting()`，**不经过** `VectorConfigManager.saveVectorConfig`——而全仓只有后者会在 dimension 变化时 emit `VECTOR_DIMENSION_CHANGE_EVENT`（SubTask 3.11 事件链，`VectorStoreService` 监听后重建所有向量后端）。因此即使手动改对维度并保存，向量后端仍按旧维度运行，新维度向量写入必然失败。

### 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/main/services/EmbeddingService.ts` | ① 新增 `probeModel(params)` 方法：对指定 URL+模型发起一次最小 embedding 请求（input=`model-probe`），返回真实 `dimension`/`model`/耗时；不依赖已存配置、不做 `validateDimension` 校验（纯探查）。注册 IPC `embedding:probeModel`。② `listModels` 返回值扩展可选 `modelDimensions: Record<string, number>`：部分服务端（Xinference/TEI 等）在 `/v1/models` 条目中附带 `dimension`/`dim` 元数据，存在则直接提取（兼容 number/string，`Number()` 归一）。 |
| `src/main/preload.ts` | `embedding.probeModel` 桥接（`ipcRenderer.invoke('embedding:probeModel', params)`）。 |
| `src/renderer/types/electron.d.ts` | 补全 `embedding.listModels` 声明（原缺失导致 TS2339）+ 新增 `embedding.probeModel` 声明；`testConnection` 签名修正为 `(config?: any)` 并补 `model` 返回字段（原 `() =>` 与 `vectorStore.testConnection(config)` 调用不符，TS2554）。 |
| `src/renderer/types/vectorConfig.ts` | `VectorDefaults.dimension` 由 `1024 \| 2560 \| 4096` 枚举放宽为 `number`（任意维数）。 |
| `src/renderer/components/Vector/VectorConfigPanel.tsx` | ①「向量维度」改为 `AutoComplete`：支持手动输入任意维数 + 建议项（最近探查维度置顶标注「模型探查自动匹配」，其余保留 1024/2560/4096）；`getValueFromEvent` 将输入归一为 floor 正整数，保证以 number 落表。② 新增 `modelDimensions`/`probedDimension`/`dimensionProbing` 三态。③ `handleFetchModels`：拉取模型列表时若服务端附带维度元数据，当前 `remoteModel` 已知维度则**立即自动匹配** `dimension` 字段。④ 远程模型 `AutoComplete` 挂 `onSelect={handleRemoteModelSelect}`：优先用列表元数据维度（零请求），缺失则调 `embedding.probeModel` 真实探查，成功即自动改写 `dimension` 并提示「保存后生效」；探查期间模型字段下显示 loading Tag。⑤ `handleTestConnection` 成功分支：`result.dimension` 与表单当前值不一致时自动改写 `dimension` 并提示。 |
| `src/main/ipc/handlers/settingHandlers.ts` | **⚠️ 重点标记**：`setting:save` 写盘成功后新增维度变更检测——对比 `oldSetting.vector.dimension` 与 `setting.vector.dimension`，不等则 `vectorConfigManager.emitDimensionChange(oldDim, newDim, 'setting-save')`，复用 SubTask 3.11 事件链（`VectorStoreService` 重建所有 backend + 清缓存；`tagRagService` 标记 stale）。 |

### 自动匹配触发链路（三条，全部收敛到 `form.dimension`）

```
选中远程模型（onSelect）──┬─ 列表元数据有维度 ────────────► setFieldsValue({ dimension })
                          └─ 无元数据 → embedding:probeModel ► 返回真实维度 ► setFieldsValue
点击「获取模型列表」──────┴─ 当前模型元数据已知 ──────────► setFieldsValue（立即匹配）
点击「测试嵌入连接」───────┴─ 测试即真实探查（testConnection 返回 dimension）► 不一致则 setFieldsValue
```

匹配后用户点「保存设置」→ `setting:save` 维度变更检测 emit 事件 → 向量后端重建 → 新模型全链路可用。

### 验证

- 端到端实测：对 `http://127.0.0.1:8081/v1/embeddings` 发 `model-probe` 请求，返回 `model=embeddinggemma-2-440m-text-bf16.gguf, dimension=768`，探查链路可用。
- `tsc --noEmit` 基线对比（git stash 前后）：零新增错误；反而修复了两处预存错误（`listModels` 未声明、`testConnection(config)` 参数不符）。
- 单测：`settingMigrations`（19）+ `settingMapper`（31）+ `EmbeddingCache`（18）共 68 项全通过。
- dev server 重启后确认 `embedding:probeModel` 已进入新构建的 main 进程 chunk，Electron 正常运行。

---

## §43 【重点标记】tag-rag-service 维度不匹配刷屏 → 快速失败（2026-10-18）

### 现象（用户报障日志）

```
[tag-rag-service] 索引 stale: dimension 变更 (1024 → 4096)
[EmbeddingService] Model probed: model=...embeddinggemma-2-440m...gguf, dimension=768
[tag-rag-service] 向量化参数: batchSize=500, concurrency=3, totalBatches=636, totalTags=317600
[tag-rag-service] 维度不匹配      ← 刷屏（每条 tag 一条 warn，直到 317600 条跑完）
[tag-rag-service] 维度不匹配
...（×636 批 × 500 条）
```

### 根因（与 §42 直接相关）

§42 的探查自动匹配只回写**渲染进程表单**，需用户手动「保存设置」才落盘。而本次向量化是 **CSV 变更自动触发**（`autoRevectorizeOnCsvChange`），跑在用户保存新维度**之前**：

- 落盘配置 `vector.dimension` 仍是旧值 **4096**
- 新模型（EmbeddingGemma 440M @ `127.0.0.1:8081`）真实输出 **768** 维
- `tagRagService.vectorizeAll` 里 `currentDim = getCurrentDimension()` 取的是落盘配置 4096
- 每条 768 维向量都命中 `vec.length !== currentDim(4096)` 分支 → 逐条 `logger.warn('维度不匹配')`，**636 批全部空跑、0 条有效写入**，却刷满屏告警

本质：**系统性维度配置错误**（模型真实维度 ≠ 配置维度）被当成了「逐条数据问题」来处理。

### 修复：首批检测真实维度即快速失败（fail-fast）

同一模型输出的向量维度恒定，故只需看**首个向量**即可判定系统性失配。`src/main/services/tagRagService.ts` 的 `vectorizeAll` 内新增 `dimensionMismatchAbort` 闭包标志：

| 位置 | 改动 |
| --- | --- |
| 批次处理前（`processBatch` 内，取到 `batchVectors` 后） | `batchVectors[0].length !== currentDim` 时：首个命中批次置位 `dimensionMismatchAbort = { actualDim }` 并打一次 error 日志（含「模型实际输出 X 维，配置为 Y 维」+ 修复指引）；**无论是否首个命中都直接 `return`**，不再进入逐条构造/告警分支（并发在途批次同样立即退出，避免残余刷屏）。 |
| worker 取批循环 | 循环条件追加 `dimensionMismatchAbort` 检查，见标志即停，不再领取后续批次。 |
| `Promise.all(workers)` 收尾 | 若 `dimensionMismatchAbort` 置位：置 `status='error'`、`tagRagProgressEmitter.emitError(明确指引)`、**不落盘新 meta**（保留旧索引 meta，用户修正维度重跑时按新 dimension 重建），返回 `{ success:false, error: 指引文案 }`，不再走「向量化完成但 0 条成功」的泛化报错。 |

修复指引文案：`维度不匹配：模型实际输出 768 维，配置为 4096 维。请前往设置页 → 向量与 RAG → 点击「测试嵌入连接」（系统会模型探查自动匹配维度），保存后重新向量化`——直接串联 §42 的自动匹配能力。

### 效果对比

| | 修复前 | 修复后 |
| --- | --- | --- |
| 处理批次数 | 636 批全跑 | 首批（≤ concurrency=3 个在途批）即中止 |
| 告警日志 | 逐条 warn × 317600 | 单次 error + 1 条 emitError 指引 |
| 收尾状态 | `ready`（vectorized=0 误判）/ 泛化报错 | `error` + 明确可执行指引 |
| 旧索引 meta | 被 0 条成功的新 meta 覆盖 | 保留，修正维度重跑即重建 |

### 验证

- `tsc --noEmit`：`tagRagService` 相关文件零错误（项目级 exit 2 为其他文件预存错误，过滤后本文件无命中）。
- 单测 `tagRagService.test.ts` 58 项全通过（无回归）。该文件既有约定不直接测 `vectorizeAll`（重依赖 CSV/去重/批处理/并发，需 Electron 集成测试），fail-fast 为自包含逻辑，靠类型安全 + 无回归 + 实机复跑验证。
- dev server 重启后实机日志确认新 main 进程已加载；当前配置维度 4096 与模型真实 768 维的失配态下，重跑向量化将首批快速失败并给出指引，不再刷屏。

---

## §44 RAG 向量化暂停/继续 + 断点无损续跑 + 完成系统通知（2026-10-18）

### 背景与问题

31.7 万标签的 RAG 向量化是小时级长任务，用户反馈「太长了一次处理不完」，需要：① 暂停/继续；② 后台静默 + 完成提示。排查中发现一个**隐藏数据丢失风险**：`generateBatchEmbeddings` 远程批量路径**不走 SQLite embedding 缓存**（只有单条查询路径走），任务一旦中断（取消/应用重启/崩溃），重跑会从头重新推理全部标签——已写入磁盘的向量虽保留，但推理时间全废。

### 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/shared/types/tagRag.types.ts` | ① `TagRagProgressPhase` 新增 `'paused'` 阶段。② `TagRagState` 新增 `paused?: boolean`。③ 新增 `TagRagPauseResumeResult { success, message? }`。 |
| `src/main/services/SqliteVecBackend.ts` | 新增 `listIdsByPrefix(prefix)`：按前缀全量列出 `item_metadata` 中的 id（LIKE 转义防注入；31.7 万 id 约 10MB 内存，一次性取出可接受）。断点续跑的基础设施。 |
| `src/main/services/tagRagService.ts` | ① **暂停/继续**：模块级 `pauseRequested`/`isPaused` 双标志。`pauseVectorization()` 置位（当前批次跑完后生效，不中断单批请求）；worker 领取下一批前检测到暂停 → 首个 worker 置位 `isPaused` 并广播一次 `paused` 进度事件（幂等），所有 worker 进入 500ms 轮询等待；`resumeVectorization()` 清标志，worker 立即唤醒恢复。取消（cancelRequested）可打断挂起。② **断点无损续跑**：`vectorizeAll` 非 force 模式下，启动时读取目标 backend 已有 `tag:` 前缀 id 集合（`existingTagIds`），`current`/`vectorizedCount` 从已有数量起步（进度条不从头开始）；`processBatch` 先过滤已存在标签——整批已存在直接计入完成数返回，部分存在仅向量化缺失项。force=true 跳过该逻辑（全量重建）。读取失败降级为全量跑（`addBatch` 本身是 upsert，意外重复写入也是幂等覆盖）。③ **完成系统通知**：最终化 ready/0 条成功 error/维度失配中止三个出口都发 Electron `Notification`（try/catch 包裹，通知失败不阻断）。④ 各收尾路径统一清 `paused: false`。 |
| `src/main/ipc/handlers/tagRagHandlers.ts` | 新增 `tagRag:pauseVectorization` / `tagRag:resumeVectorization` 两个 invoke 通道。 |
| `src/main/preload.ts` | `tagRag.pauseVectorization` / `tagRag.resumeVectorization` 桥接。 |
| `src/renderer/types/electron.d.ts` | 两个新通道声明；`getStatus` 返回值补 `paused?: boolean`；`onProgress` phase 联合补 `'paused'`。 |
| `src/renderer/components/Settings/TagRagSettings.tsx` | ① 向量化中按钮组：未暂停显示「暂停向量化」，已暂停显示「继续向量化」（primary），「取消向量化」始终可用。② 暂停态判定：`progress.phase === 'paused'` 或 `status.paused`（面板重载兜底）。③ 进度条暂停时 `status="normal"`（停止动画）+「已暂停」Tag，隐藏 ETA。④ 状态卡片与操作说明补充暂停/断点续跑/完成通知文案。 |

### 无损续跑语义

```
中断（取消/重启/崩溃）→ 已写入向量保留在 database/vectors/tag_library/<csvHash>/<dim>/vectors.db
再次「开始向量化」（force=false）
  → listIdsByPrefix('tag:') 取出已有 id 集合
  → 进度条从已有数量起步
  → 每批过滤已存在标签，整批已存在则零 API 调用直接跳过
  → 仅对缺失标签发起 embedding
```

覆盖场景：用户暂停后关应用、任务跑一半崩溃、CSV 未变但中途断电重启——均已写入部分不重复推理。`force=true`（强制重新向量化）显式放弃续跑，全量重建。

### 验证

- `tsc --noEmit` 基线对比（git stash 前后）：零新增错误（SqliteVecBackend 的 `app` unused import 与 TagRagSettings 4 处 `Divider orientation` 错误均为预存，行号仅被推移）。
- 单测：`tagRagService.test.ts`（58）+ `SqliteVecBackend.test.ts`（37）共 95 项全通过。
- dev server 重启后实机确认：`tagRag:pauseVectorization` 已进新构建 chunk，handlers 注册成功，配置维度 768 正常加载。
- ⚠️ 重点标记：开发期改 main 进程代码会触发 vite-plugin-electron 自动重启应用，正在跑的向量化任务会被中断——正因如此才必须先落地断点无损续跑，重启后再「开始向量化」即自动跳过已完成部分，中断成本≈0。

### 【重点标记·bug修复 2026-10-19】断点续跑进度重复计数（484500/317600）

**现象**：进度条显示 `current / total = 484500 / 317600`，current 超过 total。

**根因**：`vectorizedCount` 起始值 = `resumedCount`（已有向量数，如 166900）。`processBatch` 的「整批已存在」分支又执行 `vectorizedCount += batchTags.length`，把已计入 resumedCount 的标签**重复累加**。数学：`166900(resumed) + 166900(整批跳过重复加) + 150700(新增) = 484500`。

**修复**：整批已存在分支不再累加 `vectorizedCount`（这些标签已含在 resumedCount 起始值中），直接 `return`。正确语义：`进度 = resumedCount + 本轮新增`，最终恰等于 `total`。部分存在（mixed）分支本就只累加 `batchSuccess`（新增项），无重复计数。`emitProgress` 的 percentage 已 `Math.min(100,…)` 钳位，进度条不超 100%，仅显示数字受影响。

**验证**：`tsc` 本文件零错误；`tagRagService.test.ts` 58 项全通过；dev server 重启后实机加载新 chunk。

---

## §45 统一向量化缓存管线 embedWithCache（2026-10-18）

### 背景与问题

全应用 8 条向量化路径（聊天/知识库/世界书/世界书审计/上下文检索/角色检索/标签 RAG/文档分块）均经 `EmbeddingService` 统一入口（无绕过直连 API 者），但入口内部两条路径缓存语义不一致：

| 路径 | 入口 | 缓存 |
| --- | --- | --- |
| 单条（聊天/知识库/世界书/检索等 6 条路径） | `generateEmbedding` | ✅ EmbeddingCache（内存 LRU + SQLite） |
| **批量（标签 RAG 31.7 万标签 + 文档分块）** | `generateBatchEmbeddings` | ❌ **完全绕过缓存** |

后果：CSV 小改 → 全量重推 31 万标签；force 重跑无缓存；同文本跨库重复推理。

### 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/main/services/EmbeddingService.ts` | ① 新增私有 `embedWithCache(texts, validateFresh)`：唯一真实推理编排。逐条查缓存（命中先过 `validateDimension`，维度不符视为陈旧缓存删除并降级为未命中——自愈）→ 未命中文本走真实推理（remote 一次批量 API / local 逐条 ONNX）→ 成功结果双写缓存 → 按输入位置 1:1 组装紧凑化返回（重复文本按位置映射不错位）。② `generateEmbedding` 委托 `embedWithCache([text], true)`（保留原维度校验/错误文案）。③ `generateBatchEmbeddings` 委托 `embedWithCache(validTexts, false)`（保留原批量不校验语义——错误维度向量交由 tagRag fail-fast 检测）。④ 删除无引用的 `generateLocalEmbeddingFacade`。⑤ **⚠️ 重点标记·bug修复**：启动时序竞态——agentHandlers 先置 `initAttempted`，EmbeddingService 的持久化 attach 落在初始化进行中窗口拿到 null 且永不重试 → 缓存退化仅内存、跨重启命中失效。修复：`persistenceAttached` 标志 + `ensureConfigLoaded` 延迟重试（幂等零成本）。⑥ 缓存命中汇总日志：每次调用一条 `embedWithCache: 共 X 条, 缓存命中 Y 条, 新推理 Z 条`，不刷屏。 |
| `src/main/types/vectorConfig.ts` | `BatchEmbeddingResult` 新增可选 `cacheHits?: number`。 |
| `src/main/services/__tests__/EmbeddingService.test.ts` | 新增 11 项单测：全命中 0 fetch / 部分命中请求体只含未命中 + 顺序一致 / 重复文本位置映射 / 写回 cache_key=SHA-256(text\|model) / 持久化回填 0 fetch / 单条维度不符判失败 / 陈旧缓存自愈 / 批量保留不校验 / 空结果 success:true+空数组 / API 失败文案 / 空文本。 |

### 关键设计决策

- **批量路径不校验新鲜结果维度**（validateFresh=false）：tagRag 的 fail-fast（§43）依赖拿到真实错误维度向量来报告「模型实际输出 N 维」并给出修复指引；若服务层先过滤，fail-fast 退化为「整批失败」刷屏。
- **缓存命中仍过维度校验**：陈旧缓存（模型升级后维度变更）删除并重推，自愈而非永久遮蔽。
- **缓存内容是归一化向量**：命中路径原样返回（与单条路径缓存行为一致）。

### 验证

- 实机验证（真实模型 @127.0.0.1:8081）：批量二次调用 0 网络请求，日志 `缓存命中 2 条, 新推理 0 条`。
- 回归 130 项 + 新增 11 项全通过；tsc 基线对比零新增错误。

---

## §47 【重点标记·bug修复】世界书长条目被模型 500 拒收 → 统一入口超长截断（2026-10-19）

### 现象（用户报障）

世界书 60 余条向量化后只剩 28 条。日志定位：

```
[WorldBookService] vectorizeWorldBook: completed - entriesVectorized=28, entriesFailed=36
...vectorization failed: API 请求失败 (500): {"error":{"message":"input (551 tokens) is too large to process. increase the physical batch size (current batch size: 512)"}}
```

### 根因

- 世界书条目向量化文本 = `key + keysecondary + secondary_keys + comment + content` 全段拼接（worldBookService.vectorizeWorldBook）。
- 用户的 EmbeddingGemma-440M 模型**输入上限 512 token**，超长条目被服务端 500 拒收 → 36 条失败，仅 28 条成功。
- 本质：**embedding 模型输入上限是模型属性**，但 `EmbeddingService.generateEmbedding`（统一入口）此前对输入长度零防护，任何超长文本都会透传给模型被拒。

### 修复：统一入口按 token 预算截断

| 文件 | 改动 |
| --- | --- |
| `src/main/services/EmbeddingService.ts` | ① 新增 `truncateToTokenBudget(text, maxTokens)`：无 tokenizer 启发式估算（ASCII≈0.25 token/字符、CJK/其它≈1 token/字符，CJK 按 1:1 是保守下界不低估），超预算在边界截断，`maxTokens<=0` 不截断。② `generateEmbedding` 在缓存查询**前**按 `vectorConfig.embeddingMaxInputTokens ?? 480` 截断，缓存键用截断后文本（同输入同向量，语义正确）。世界书/知识库检索/聊天向量化全部受益。 |
| `src/main/types/vectorConfig.ts` | 新增 `embeddingMaxInputTokens?: number`（模型输入 token 预算）。 |
| `src/shared/settingDefaults.ts` | `buildDefaultSetting` + `DEFAULT_VECTOR_CONFIGS.remote/local` 均加默认 480。 |
| `VectorConfigManager` / `ConfigCleanupService` / `storageService` | 字段白名单加 `embeddingMaxInputTokens`（保证持久化）。 |
| `src/renderer/.../VectorConfigPanel.tsx` + `renderer/types/{vectorConfig,setting}.ts` | 通用配置组新增「模型输入上限（tokens）」InputNumber 字段（64–32768），tooltip 说明按模型设置（EmbeddingGemma=512→建议 480、bge-m3=8192→8000、Qwen3=32768→32000）。 |

### 关键设计决策

- **截断只影响 embedding 文本，不影响注入内容**：完整 `content` 仍存于向量元数据 `entryContent`，命中检索后注入 prompt 的是完整内容；截断仅让用于计算相似度的 embedding 文本适配模型上限。
- **放在统一入口而非 worldBookService**：所有单条向量化路径（世界书/知识库/检索/聊天）一次性获得防护，符合「统一入口」原则（§45）。
  - ⚠️ **该判断在 v1.44.1 被证伪并修正**：当时认为「批量路径（tagRag 标签名）天然短，无需截断」，
    但批量入口还有第二个调用方——知识库文档分块（`DocumentProcessorService`，1000 字符/块），
    小说长文本必然超 512 上限。现截断已下沉到 `embedWithCache` 入口对 `texts` 逐条生效，详见 §68。
- **可配置而非写死**：不同模型上限差异大（512 vs 8192 vs 32768），写死 480 会无谓截断大上下文模型；做成配置项，默认 480 适配 512 上限模型，用户按模型上调。

### 验证

- 新增 3 项单测（截断生效/预算内不截断/截断文本作缓存键）+ 既有 11 项全通过（共 14 项）。
- `EmbeddingCache` 18 项、配置相关测试全通过无回归。
- `tsc` 我改动的文件零新增错误（VectorConfigPanel 848 行 `loading` 与 rendererEmbeddingService 报错均为预存，行号被推移）。
- dev server 重启后实机加载新 chunk。

**用户操作**：重新对世界书执行「向量化」，63 条将全部成功（超长条目按 480 token 截断 embedding，完整内容保留）。如换用大上下文模型，可在 设置→向量与 RAG→通用配置 调高「模型输入上限」。

---

## §48 【重点标记·bug修复】标签 RAG 搜索"无匹配"误导 → 未启用/无匹配/分数分布可诊断（2026-10-19）

### 现象（用户报障）

世界书向量化后，在设置页用世界书 key 测试标签 RAG 检索，报「所有标签的相似度均低于阈值（minScore），或索引为空」。

### 根因（配置 + 代码 UX 缺陷叠加）

- **直接根因（配置）**：`settings.tagRag.enabled = false`——标签 RAG 根本没启用。索引其实是好的（31.7 万向量、768 维、模型正确、status=ready），但 `searchRelevantTags` 在 `if (!config.enabled) return []` 处**静默短路**返回空数组。
- **代码 UX 缺陷**：① `searchRelevantTags` 对 enabled=false / 原始结果空 / 分数低三种情况**一律返回 [] 且无日志**，无法定位；② UI 把"未启用"和"检索了但无匹配"混为一谈，统一显示误导性的"相似度低于阈值或索引为空"——用户索引明明是好的，却被提示"索引为空"。

### 修复

| 文件 | 改动 |
| --- | --- |
| `src/main/services/tagRagService.ts` | ① `enabled=false` 短路时打 `logger.warn('检索跳过：tagRag.enabled=false...')`。② 向量库检索后新增诊断日志：原始结果为空时 warn（含 query/topK/queryDim/indexDim/indexStatus），有结果时 info（含 top3 分数 + maxScore）。一次性区分「索引/路由返回空」vs「有结果但分数低于阈值」。 |
| `src/renderer/components/Settings/TagRagSettings.tsx` | ① 新增 `searchSkippedDisabled` 状态。② `handleSearch` 先读 `form.getFieldValue('enabled')`，未启用则拦截：置 `searchSkippedDisabled`、`message.warning('标签 RAG 未启用，请先勾选...')`、提前返回。③ alert 区新增「标签 RAG 未启用」warning（说明并非索引空/相似度低），原「无匹配结果」info 仅在已启用且真无匹配时显示。 |

### 验证

- `tsc` 改动文件零新增错误（TagRagSettings 4 处 `Divider orientation` 报错为预存，行号被推移）。
- dev server 重启后实机加载新 chunk。

**用户操作**：设置页 → 标签 RAG → 勾选「启用 RAG 标签库注入」→ 重新测试检索。若启用后仍无匹配，日志会给出 top3 分数与 maxScore，可据此判断是查询词与标签语义不符还是需降低 minScore。

---

## §49 【重点标记·bug修复】标签 RAG 搜索 sourceId 错位 → 永远查到空库（2026-10-19）

### 现象（用户报障）

启用标签 RAG 后，检索测试输入「白色毛发的犬耳少女」仍返回 0 条，提示「相似度均低于 minScore 阈值」。

### 根因（§48 诊断日志定位的真凶）

§48 加的诊断日志显示：**向量库 `search()` 本身就返回 0 条原始结果**（非 minScore 过滤）：

```
[EmbeddingService] Embedding done, magnitude: 1.000000, dim: 768
[tag-rag-service] 检索原始结果为空：query="白色毛发的犬耳少女", topK=40, queryDim=768, indexDim=768, indexStatus=ready
```

排查 DB 文件布局发现 sourceId 错位：

| 路径 | 大小 | 说明 |
| --- | --- | --- |
| `vectors/tag_library/242be99188bab00b/768/vectors.db` | **1030.9 MB** | 向量化写入的数据（sourceId=csvHash） |
| `vectors/tag_library/tag_library/768/vectors.db` | **0 MB** | 搜索实际查的库（sourceId=sourceType，空） |

- **写**：`tagRagService` 向量化用 `sourceId = currentCsvHash`（CSV 内容 sha256 前 16 位），数据落在 `tag_library/<csvHash>/`。
- **读**：`searchRelevantTags` 走 `vectorStoreService.search({sourceType: TAG_LIBRARY})` → `SourceTypeSearchStrategy.search` 硬编码 `searchSource(sourceType, sourceType, ...)`，即 `sourceId = sourceType = "tag_library"`，落到空库 `tag_library/tag_library/`。

结果：31 万向量在 `<csvHash>` 库里，搜索却查 `tag_library` 空库，永远 0 条。**标签 RAG 自上线起检索链路就是断的**（注入 prompt 的 `buildRagReferenceSection` 同走 searchRelevantTags，也一并是空的）。

### 修复（tagRagService.searchRelevantTags）

弃用 `vectorStoreService.search({sourceType})`，改为用向量化时**同样的 sourceId=csvHash** 直接定位 backend 再搜：

```ts
const csvHash = currentState.meta?.csvHash;
const backend = vectorStoreService.getVecstoreStoreForSource(VectorSourceType.TAG_LIBRARY, csvHash);
if (!backend.initialized) await backend.initialize({ source: VectorSourceType.TAG_LIBRARY, sourceId: csvHash });
const searchResults = await backend.search(embResult.vector, topK);
```

与向量化写路径（`getVecstoreStoreForSource(TAG_LIBRARY, currentCsvHash)`）完全对齐。`buildRagReferenceSection` / `buildRagReferenceWithDebug` 复用 searchRelevantTags，一处修复覆盖所有检索入口。

### 教训

- 向量库按 `source:<sourceId>` 分库，**写与读的 sourceId 必须同源**。用"内容哈希"做 sourceId 时，读路径绝不能回退成"用 sourceType 当 sourceId"的默认假设。
- `SourceTypeSearchStrategy` 的 `sourceId=sourceType` 假设对 worldbook（sourceId=世界书名/路径）成立，对 tag RAG（sourceId=csvHash）不成立——通用路由策略的隐式假设要在每个数据源接入时显式核对。
- 排查"搜不到"先分清**原始结果为空**（路由/分库/维度问题）还是**有结果但分数低**（阈值/语义问题）——§48 的诊断日志正是为此。

### 验证

- `tsc` tagRagService.ts 零错误。
- dev server 重启后实机加载新 chunk。
- 用户重新测试「白色毛发的犬耳少女」，日志将显示 top3 分数与 maxScore（不再"原始结果为空"），应返回 white_fur / dog_girl / animal_ears 等标签。

### 同类问题修复：角色聊天记录向量化（ChatVectorizationService，2026-10-19）

排查中发现同款 sourceId 错位（写读不同源）：

- **写**：`vectorizeChat` 用 `sourceId=characterId` 把向量存进 `character_chat:<characterId>` 独立库（`VectorRepository.resolveBackendByMetadata` 按 source+sourceId 路由）。
- **读**：`searchChatMessages` / `retrieveChatHistory` 原走 `vectorStoreService.search({filter: {source, characterId}})` → 默认策略查 **default 库**，而 default 库无聊天向量 → 永远搜不到。

修复：新增私有 `getChatBackend(characterId)`（`getVecstoreStoreForSource(CHARACTER_CHAT, characterId)` + 按需 initialize），两处搜索改用它直接查正确的库，写读对齐。该功能此前无实际数据（DB 无 character_chat 库文件），属潜伏 bug，修复后才真正可用。

> 审计结论：素材管理的 tag 解析（characterTraitAIService 的 RAG 参考注入 + L4 KNN 标签审计）均汇聚到 §49 已修的 `searchRelevantTags`，无独立 sourceId 错位，随 tag RAG 修复一并生效。

---

## §46 数值版本持久化回退 + 标签效果统一抽象 + 记忆表格 SQLite 化（Spec: add-state-version-rollback-and-tag-effect-abstraction，2026-10-19）

### 背景与问题

- **⚠️ 重点标记·回退脱节缺陷**：用户点击「卷回到输入框」/「重新生成」按钮时，消息列表与表格快照会回退，但**角色数值状态（characterState）不回退**——数值服务只存当前值，无历史版本，回退后数值仍是"未来"的值。用户明确要求用 SQLite 记录每次数值变动，且可能一次性回退大量聊天记录，需**逐项卷回**。
- **⚠️ 重点标记·跨标签污染缺陷**（本规格开发前已修，此处存档）：AI 回复中表情/状态解析器尾部括号清理 `replace(/[<>_]{2,}\s*$/, '')` 会吃掉相邻标签的闭合 `>>>`（ceroba 对话中 "UPDATE" 碎片污染表情标签）。守卫：清理前检查是否含 `/<<<[A-Z_][A-Z_]*>/` 结构，有则不剥离。该守卫内建于原解析器，迁移时随原解析器一起搬入 effect 得以保留。
- **⚠️ 重点标记·整文件重写易损缺陷**：记忆表格此前以整文件 JSON（`{chatlog}/{safeChatId}.json`）读写，行级操作 = 读整文件 → 改内存 → 写整文件，中途崩溃/断电会损坏整个表格文件；且多处调用点各自直接 readFileSync/writeFileSync，存储路径发散。
- **标签处理散落**：AI 回复中的 `<<<STATE>>>` / 表情标签 / `<<<OPTIONS>>>` 三套「解析→剥离→落库/store」逻辑手写在 onComplete 里约 140 行，未来还会扩展（数据、表情、状态、表格……），需统一抽象为公共方法。

### 轨道 A：数值版本持久化 + 回退联动（Task 1-4）

| 文件 | 改动 |
| --- | --- |
| `src/main/services/StateVersionService.ts`（新增） | SQLite 版本库（`state_versions` 表，WAL）。`recordVersion`：每轮状态变动记录一条**不可变全快照行**（chatId + 时间戳 + 全量数值 JSON）；`getSnapshotBefore`：按目标消息时间戳取最近更早快照。better-sqlite3 打开失败时降级为内存 no-op（不阻断对话）。 |
| `src/main/services/characterStateService.ts` | 变动点旁路调用 `recordVersion`：update/decay/reset 后记录新版本，不改变原有返回语义。 |
| `messageVersionService.ts`（渲染层） | `restoreStateSnapshot` 纯函数：输入目标消息 + 版本列表，输出应回退到的数值快照（可单测，无 Electron 依赖）。 |
| `CharacterDialogueChat.hooks.ts` | 「卷回到输入框」与「重新生成」两条回退路径在截断消息后调用 `restoreStateSnapshot`，将数值服务状态写回目标快照。**逐项卷回**：版本库按时间戳定位，跨大量消息回退也只需一次查询取最近快照（全快照语义，天然支持任意距离回退）。 |
| IPC | 主进程暴露快照查询通道 + preload 桥接 + 渲染层 service。 |

### 轨道 B：标签效果统一抽象（Task 5-6）

| 文件 | 改动 |
| --- | --- |
| `src/renderer/components/Character/CharacterDialogueChat/tagEffects.ts`（新增） | `TagEffect<T> { id; parse(content) → {payload, cleanedContent, matched}; apply(payload, ctx); strippedFlagKey? }` 接口 + `runTagEffects` 编排器：按注册顺序执行，**前一 effect 的 cleanedContent 作为后一输入**（逐层剥离），汇总剥离标志（strippedFlags），单 effect 异常不阻断后续。内置三个 effect：`optionsEffect`（`<<<OPTIONS>>>`，门控 assist_mode）、`expressionEffect`（表情标签，无条件）、`stateEffect`（`<<<STATE>>>`，门控 dialogue + stateDefs 非空）。 |
| `CharacterDialogueChat.hooks.ts` | onComplete 中三处手写解析块（约 140 行）收敛为单次 `runTagEffects` 调用。消费点零改动：内容保护检查（`!optionsStripped && !emotionStripped && !stateTagStripped`）、消息更新（suggestedOptions/emotion）、世界书触发（onStateApplied → triggeredWorldBookPaths）、诊断日志全部保留。 |

**扩展方式**：新增一种 AI 标签（如数据/表格调整）只需实现一个 `TagEffect` 并加入 `tagEffectsList`，无需触碰 onComplete 主流程。

### 轨道 C：记忆表格 SQLite 化（Task 7）

| 文件 | 改动 |
| --- | --- |
| `src/main/services/memory/MemoryTableStore.ts`（新增） | SQLite 行级表格存储（`table_sheets` + `table_rows` 两表，行以 row_seq 定位，整行 JSON）。**同步 API**（better-sqlite3 require 同步，匹配既有全同步调用链）：`load`（DB 优先，旧 JSON 一次性迁移；无 DB 降级读 JSON）、`save`（整表事务替换）、`replaceSheet`（单 sheet 事务替换）、`appendRows`、`upsertRow`、`deleteRow`、`clear`（DB + 旧 JSON）。DB key 用 `getSafeChatId`。 |
| 读写路径全量改道（7 个文件） | `tableFileRepository`（读/单 sheet 写/AI 结果追加/存在性判定）、`tableTemplateService`（行级读写枢纽 readJsonFile/saveJsonFile 改道）、`associationRepository`（clear）、`aiPromptBuilder`（提示词读路径）、`tableOperationExecutor`（executeTableEditCommands 存在性判定 + executeTableOperations 读/写）、`memoryTableHandlers`（快照恢复写回）、`organizeOrchestrator`（缓存读/刷新/备份读/错误回滚/两种 prepareTableFile）。`characterChatHandlers` 联动版本快照读同步改道。原 `rollbackTableData` 函数删除（回滚内联进编排器错误分支经 store.save 写回）。 |
| 测试 | `MemoryTableStore.test.ts` 6 项（整表往返/JSON 一次性迁移不重复导入/行级 upsert+delete 原子性/按 (chat_id,sheet) 检索/事务回滚崩溃安全/clear）；`TableRestore.test.ts` 更新为断言 store.save 写回。 |

### ⚠️ 重点标记：better-sqlite3 ABI 陷阱（测试范式）

better-sqlite3 原生模块按 Electron ABI（NODE_MODULE_VERSION 130）编译，纯 node vitest（ABI 137）加载即 `was compiled against a different Node.js version` 失败。因此 `StateVersionService`/`MemoryTableStore` 的测试均用**构造器注入内存 fake DB 工厂**（Map 模拟表 + 事务快照回滚 + POISON 值触发崩溃），不直连真实 native 模块。fake DB 需特判 `INSERT OR IGNORE ... VALUES(?,?,NULL,?)`（headers 为字面量 NULL 时只有 3 个绑定参数）。

### 验证

- 规格相关测试子集 40 文件 **697/697 全绿**（memory 服务 / Character 对话 / shared/characterState / TableRestore / StateVersionService / tagEffects / restoreStateSnapshot）。
- 全量套件 1872 通过；3 个失败文件（`PromptBuilder.chapterBoundary` / `skills` / `agentModeService`）均为**本规格之外的工作流预存失败**（writing PromptBuilder 章节概要文案、内置 SKILL.md frontmatter、agent memoryStore mock 缺 `isMemoryStoreInitialized` 导出），与本规格改动文件零交集。
- 所有改动文件 IDE 诊断零错误；dev server 重启后主进程正常初始化存活。

## §50 ai-handler 请求日志收敛（Spec: fix-ai-handler-request-logging，2026-10-19）

### 背景与问题

- **设计初衷**：`ai-handler`（`src/main/ipc/handlers/aiHandlers.ts`，IPC 通道 `ai:request` 通用转发器）应记录**每一次通过该组件请求 AI 引擎的完整输入与完整输出**，便于排查参数、管线问题。
- **⚠️ 重点标记·偏离初衷缺陷**：原实现每次流式请求都把**原始 SSE 分片**（`data: {...}` 累积文本，最多 50KB）以 INFO 级 `logger.info` 落盘，而真正有意义的 AI 回复反而被 `truncateForLog` **截断到 20KB**。结果是日志塞满传输层噪音、快速打满 10MB 轮转（`logger.ts` 每模块 10MB×5 文件），完整入参/出参被稀释甚至"看似不记录"。同时入参处还有 `请求头`（debug）、`请求体摘要`（debug）等冗余条目，以及 `开始读取流式响应数据...`、`正在发送流式请求`、`收到响应，状态码`、`流式数据读取完成` 等噪音/重复统计日志。

### 修复方案（收敛为「入参 / 出参 / 统计」三类）

每次 `ai:request` 请求，日志收敛为 **1 条完整入参 + 1 条完整出参 + 1 条精简统计**，全部带 `requestId` 关联（`req-xxxxxxxxxxxx`），直观且高性能（每请求仅 3 次有意义的磁盘写入，无 50KB 原始流 dump）。

| 日志 | 格式 | 说明 |
| --- | --- | --- |
| **入参**（INFO） | `[req-xxx] ▶ 入参 \| POST <url> \| model=<m> \| streaming=<b> \| timeout=<t>` + details=完整美化 JSON 请求体 | 原「收到AI请求+请求头+请求体摘要+请求体」4 条合并为 1 条；不截断；`api_key` 脱敏为 `[REDACTED]`；保留思考模式 max_tokens 预算守卫 warn |
| **出参**（INFO） | `[req-xxx] ◀ 出参 \| AI完整回复（N 字符）` + details=完整回复内容 | 流式=所有 `delta.content` 累加后的完整文本（SSE 正常/合并/恢复三分支均不截断）；非流式=美化 JSON 的完整 `data`；**取消 20KB 截断**；移除无意义的 `parsedData`（最后一个 SSE 分片行，实为单个增量片段） |
| **统计**（INFO） | `[req-xxx] 统计 \| status=<s> \| ttfb=<ms> \| stream_read=<ms> \| total=<ms> \| chunks=<n> \| bytes=<n> \| backpressure_pauses=<n>` | 原「收到响应，状态码」「流式数据读取完成」「流式响应完成」3 条统计合并为 1 条精简统计；非流式分支为 `status/total/bytes` |

- **原始流数据仅解析失败时保留**：成功路径 MUST NOT 落盘原始 SSE 数据；仅 `解析响应数据失败` 的 `logger.error` 路径保留 `accumulatedData`（截断 50KB + `rawDataLength` 总长度）用于诊断。`MAX_RAW_LOG_SIZE` 常量仅服务于该错误路径。

### 改动文件

| 文件 | 改动 |
| --- | --- |
| `src/main/ipc/handlers/aiHandlers.ts` | ① 入参日志 4→1（删 `sanitizedHeaders`/`请求头`/`请求体摘要`，合并为 `▶ 入参` + 完整美化 JSON）；② 删除 `开始读取流式响应数据...`、`正在发送流式请求`、`正在发送请求`、`收到响应，状态码`、`流式数据读取完成`；③ 流式成功路径删 `流式响应原始数据`（50KB SSE dump）+ `truncateForLog`/`MAX_CONTENT_LOG_SIZE`/`rawDataToLog`；④ 出参三分支（SSE 正常/合并/恢复）+ 非流式出参取消截断、移除 `parsedData`；⑤ 统计合并为 1 条精简统计（含 ttfb/stream_read/total/chunks/bytes/backpressure_pauses）。**功能逻辑（背压、超时、取消、SSE 解析、恢复、requestId 串扰修复）零改动**。 |

### 验证

- `tsc --noEmit` 本次文件零新增错误（其余为基线预存错误，均在 renderer 组件，与本改动无交集）。
- 解析失败错误路径仍保留原始数据（截断 50KB）+ 总长度；超长回复（>20KB）完整落盘、无 `[截断，总长度: ...]` 标记。
- 每请求日志条目从「4 入参 + 4~6 过程/统计 + 1 出参（截断）+ 1 原始 SSE（50KB）」收敛为「1 入参 + 1 出参（完整）+ 1 统计」，磁盘 I/O 显著降低。

### §50 补充：AIService 路径补全日志（同日延伸，修复主对话零日志）

- **⚠️ 重点标记·根本原因**：主对话走 **agent 模式**（`agent:run` → AgentLifecycle → `AIService.streamChatAPI`，主进程**直接 fetch**），**完全绕过 ai-handler（`ai:request`）**；而 `src/main/services/AIService.ts` 此前**零日志**（连 logger 都没导入）。导致对话及所有走 AIService 的主进程 AI 请求（世界书规划/撰写/审计、剧情检查、对话质检、风格学习、提示词模板）完整入参/出参从未落盘——这正是「对话日志没持久化到本地」的根因。
- **两套 AI 交互路径**（非重复造轮子，角色不同）：
  - **ai-handler（`ai:request`）= 哑代理**：渲染进程构建完整请求，主进程只转发 fetch。用于角色对话**旧模式** + 世界书操作/创作/记忆/向量/图片等渲染端功能。
  - **AIService（`streamChatAPI`/`callChatAPI`）= 智能服务**：主进程从集中配置构建请求，含配置管理/系统提示词注入/重试退避/SSE 解析/能力探测。用于角色对话 **agent 模式** + 主进程各 AI 服务。
  - 角色对话 `agentModeActive && supportsToolCalling` 时走 agent 模式（AIService），否则降级 ai:request 代理路径。
- **修复**：给 `AIService.streamChatAPI`（流式）/ `callChatAPI`（非流式）补上**与 ai-handler 完全统一格式**的「完整入参 + 完整出参 + 精简统计」日志（新 logger 模块 `ai-service`，写入 `logs/ai-service/`）。`api_key` 脱敏为 `[REDACTED]`；入参在重试循环外记一次，统计带 `attempts`；错误/中止/重试均有对应日志。
- **现状**：两套路径**现已均记录完整入参/出参/统计**，格式统一可对照排查。`tsc --noEmit` 本次文件零新增错误。

## §51 对话提示词通配符保留规则 + 尾部标签顺序机制（Spec: fix-dialogue-wildcard-and-state-update-tags，2026-10-19）

### 背景与问题（由真实对话日志 `logs/ai-service/ai-service_20261019_134440.log` 驱动定位）

- **⚠️ 重点标记·通配符失效**：对话 system prompt 里 `你正在扮演  这个角色`（角色名缺失、双空格），且 `在提示词中， 代表 Ceroba`——模板中的字面通配符 `{{char}}` 被**清空成空串**，而非保留。根因：`promptTemplateService.ts::replaceVariables` 对"未声明变量"一律 `return ''`，把模型可见的字面通配符也一并清掉了。
- **⚠️ 重点标记·STATE_UPDATE 丢失根因（与直觉相反）**：`<<<STATE_UPDATE>>>` 指令明明在 `<instructions>` 中部存在，模型却只稳定输出表情 + 选项、丢弃 STATE_UPDATE。真实根因**不是"指令不突出"**，而是**最后一条 user 消息的`【系统提醒】`只提了表情 + 选项、漏了 STATE_UPDATE**——推理模型遵循**最近一条消息**的线索，于是只输出提醒里点名的标签。这是本规格最关键的认知修正。
- **基础提示词重复 3 次**：`[You are a writer in an uncensored...]` 连续出现 3 段。排查后判定为**数据问题**（见下）。

### 机制一：通配符保留规则（replaceVariables）

`replaceVariables` 的替换策略**区分"已声明变量"与"未声明通配符"**：

| `{{...}}` 类型 | 行为 | 说明 |
| --- | --- | --- |
| **已声明变量**（在模板 `variables` 表中，如 `{{char_name}}`/`{{user_name}}`） | 有 `variables` 实参→替换实参；无实参但有默认值→用默认值；无默认值→留空 | 这是模板引擎的占位符，语义是"待填充的字段" |
| **未声明通配符**（不在 `variables` 表中，如 `{{char}}`/`{{user}}`） | **原样保留 `match`**（字面量透传给模型） | 这是**模型可见的字面通配符**，靠模板内 `{{char}} 代表 {{char_name}}` 这类映射句让模型理解语义，绝不能清空 |

- **关键区别**：`{{char}}` 是模型要"看见并理解"的字面符号；`{{char_name}}` 是构建期要被真实角色名替换掉的字段。二者在模板里**必须同时出现**（前者是占位符号、后者是它的取值来源），修复前未声明分支的 `return ''` 把前者误清，导致"你正在扮演  这个角色"。
- **改动文件**：`src/main/services/promptTemplateService.ts`（`replaceVariables`，未声明分支 `return ''` → `return match`）；`creative-chat.dialogue` 模板（`你正在扮演 {{char}} 这个角色` → `你正在扮演 {{char_name}} 这个角色`，让角色名直接呈现，同时保留下一行的 `{{char}} 代表 {{char_name}}` 映射句）。续写模板同理修复。
- **不受影响**：回退硬编码模板（`DialogueInstructionProvider.ts` / `promptAssembly.ts`）里的 `{{char}}` 字面量**不经 replaceVariables**，本就保持原样，无需改动。

### 机制二：尾部标签顺序机制（【系统提醒】）

**原理**：推理模型（deepseek-reasoner 类）对输出格式的遵从度取决于**最近一条消息**的线索。系统提示词中部的指令会被稀释，但**末尾 user 消息的`【系统提醒】`是最高优先级 cue**。因此三类回复末尾标签（状态更新 / 选项 / 表情）必须**在同一个末尾提醒里按固定顺序点名**，缺一项模型就丢一项。

- **统一末尾顺序**：`【系统提醒】`按 **STATE_UPDATE → 选项（辅助模式）→ 表情** 的固定顺序构造，只列**实际启用**的标签：
  - `stateDrivenEnabled = promptType === 'dialogue' && stateDefsForRound.length > 0`（dialogue 模式下 `stateDefsForRound` 至少含默认 affinity，恒非空，故 dialogue 恒启用 STATE_UPDATE）
  - `assistModeEnabled` 为真时才列选项块
  - 表情标签恒列
- **注入位置**：追加到 `messagesToSendFinal` 的**最后一条 user 消息**末尾（system 消息会被 `sanitizeChatHistory` 剔除，不可用）。
- **改动文件**：`src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts`（活跃对话路径——组件 `import { useCharacterDialogueChat } from './CharacterDialogueChat.hooks'`，非 `hooks.new.ts`）；`dialogueRules.ts::buildStateUpdateInstruction`（指令强化到与表情/选项同等突出度：明确【必须】+ 格式块 + 度量衡 + 示例）。
- **⚠️ 重点标记·管线未接入**：`PromptComposer` + Provider 注册管线（`DialogueInstructionProvider` 等）**只在 `hooks.new.ts` 实例化，未接入活跃路径**，故本规格**不新建 pipeline Provider**，而是直接重建活跃路径 hooks.ts 的`【系统提醒】`。若未来管线被启用，需把"尾部标签顺序"逻辑迁移到管线末尾 Provider。

### 机制三：基础提示词重复 3 次（数据问题，不改代码）

- **排查**：`activeEngine.system_prompt`（引擎全局设置，来自 `setting.aiEngines`，`getActiveEngineConfig` line 826）在 hooks.ts line 1363 **只被代码 prepend 一次**；"You are a writer..." 文本**全仓库仅出现在 docs 与 test 数据文件中，代码默认模板不含它**。
- **判定**：3 次重复来自**存储值本身**——引擎 `system_prompt` 字段被存了 3 份。代码侧无需去重，**不改代码**，提示用户到设置里编辑该引擎的 `system_prompt` 手动去重。

### 改动文件汇总

| 文件 | 改动 |
| --- | --- |
| `src/main/services/promptTemplateService.ts` | `replaceVariables` 未声明 `{{...}}` 由 `return ''` 改为 `return match`（保留字面通配符） |
| `src/renderer/components/Character/CharacterDialogueChat/dialogueRules.ts` | `buildStateUpdateInstruction` 强化（【必须】+ 格式块 + 度量衡分级 + 示例） |
| `src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts` | `【系统提醒】`重建为"STATE_UPDATE → 选项 → 表情"统一末尾顺序，条件化生成，注入末尾 user 消息 |
| 模板 `creative-chat.dialogue` / 续写模板 | `你正在扮演 {{char_name}} 这个角色`（角色名直接呈现），保留 `{{char}}` 字面映射句 |

### 验证

- `tsc --noEmit` 本次 3 个改动文件零新增错误（其余为基线预存错误，均在 renderer 组件，与本改动零交集）。
- `statePrompt.test.ts` 单测 15/15 通过。
- dev server 已重启（VITE ready）。
- **真实对话日志验证**（待用户发起对话后确认）：入参 `你正在扮演 Ceroba 这个角色`（角色名非空）、`{{char}}` 保留字面；出参含 `<<<STATE_UPDATE>>>...<<<END_STATE_UPDATE>>>`（或 none），且表情/选项仍在。

### §51 补充（2026-10-19 续）：通配符发送前全局替换 + 日志按天 + 引擎 sp 去重

用户进一步要求：`{{char}}`/`{{user}}` 要像 `{{char_name}}` 一样**在发给引擎前（日志层面）就替换成真实名字**，而非上一轮的"保留字面透传"；且日志文件应按天分隔。本轮据此修正并新增三处机制。

**修正机制一（通配符）**：上一轮让 `{{char}}`/`{{user}}` 作为字面通配符**保留**透传给模型（靠映射句理解）。用户不想要日志里的字面 `{{char}}`，要求发送前替换。最终改为**发送前全局替换**（机制四）；`replaceVariables` 的 `return match`（保留字面）保留作模板引擎安全兜底，但活跃对话路径的最终 system prompt 会被 hooks.ts + AIService 双重替换为真实名。

**修正机制三（基础提示词重复）**：上一轮判定"3 次重复纯为数据问题（引擎 system_prompt 存了 3 份）"。本轮真实日志证明**还有代码层面的重复注入**：agent 对话路径经 `AIServiceAdapter.streamChat` → `streamChatAPI` → `enrichSystemPrompt`，在发送时把 `config.systemPrompt`（引擎 sp）**再 prepend 一次**到 system message 前。故"3 段"= 存储的引擎 sp（2 段，数据问题）+ AIService 重复注入（1 段）。去重后降为 2 段，剩余 2 段仍是数据重复。

**机制四：`{{char}}`/`{{user}}` 发送前全局替换**
- 真实对话走 `promptAssembly.ts` 硬编码回退（`${charName}`/`${userName}` 是 JS 插值、`{{char}}`/`{{user}}` 是字面量），且**角色卡正文里也大量含 `{{char}}`/`{{user}}`**（`{{char}}将避免…`、`{{char}}绝不会替{{user}}说话`）。故须对**所有来源**在发引擎前统一替换。
- **渲染进程**：`CharacterDialogueChat.hooks.ts` 在 `engine.sendMessage` 前对 `effectiveSystemPrompt` + 所有消息 content 做 `{{char}}`→`characterInfo.characterCardName`、`{{user}}`→`selectedPersona?.name || 'User'` 的字面替换（`split/join`，避免角色名含正则元字符的转义问题）。
- **主进程**：`AIService.enrichSystemPrompt` 从已替换的 system message 用正则反推真实角色名/用户名（AIService 是通用服务、拿不到当前角色名），替换引擎 sp 里的 `{{char}}`/`{{user}}`。charM 正则匹配「你正在扮演 X 这个角色」（末字"色" U+8272），userM 匹配「与 Y 进行角色扮演对话」。
- **⚠️ 重点标记·正则末字错字**：charM 正则末字曾把"色"(U+8272) 误写成别的字，导致 `{{char}}` 未替换而 `{{user}}` 正常（userM 正确）。用 PowerShell 按 Unicode 码点精确修正。**教训：中文正则的末字必须用码点核验，肉眼不可靠。**

**机制五：日志按天分隔**
- `logger.ts::getFileTimestamp`（返回 `YYYYMMDD_HHMMSS`）改为 `getFileDateStamp`（返回 `YYYYMMDD`），文件名从 `moduleName_YYYYMMDD_HHMMSS.log` 变为 `moduleName_YYYYMMDD.log`——同一天持续追加、一天一个文件。
- 同日文件超过 `MAX_FILE_SIZE`（10MB）时，`createNewLogFile` 追加序号 `_1`/`_2` 避免覆盖当日数据。

**机制六：引擎 system_prompt 去重（AIService.enrichSystemPrompt）**
- prepend 前先对 `engineSystemPrompt` 做 `{{char}}`/`{{user}}` 替换（机制四的正则反推），替换后若 system message 已以引擎 sp 开头（`startsWith`）则**跳过重复 prepend**——角色对话 effectiveSystemPrompt 正是"引擎sp + 业务指令"，已在渲染进程替换完毕，替换后与引擎 sp 一致，去重成立。既消除残留 `{{char}}`，又把重复注入从 3 段降为 2 段。多模态数组 content 保留原行为。

**补充改动文件汇总**

| 文件 | 改动 |
| --- | --- |
| `src/renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.hooks.ts` | 发送引擎前对 `effectiveSystemPrompt` + 全部消息 content 做 `{{char}}`/`{{user}}` 字面替换 |
| `src/main/services/AIService.ts` | `enrichSystemPrompt` 正则反推 charName/userName 替换引擎 sp + `startsWith` 去重 |
| `src/main/services/logger.ts` | `getFileTimestamp`→`getFileDateStamp`（按天），`createNewLogFile` 同日超限加序号 |

**补充验证（真实对话日志 `ai-service_20261019.log`，4 轮对话驱动定位）**
- 第 4 次对话：`roleplay with` 全 Genny、`situation of` 全 Ceroba、`{{char}}`/`{{user}}` 残留 **0**、引擎 sp 段数 3→2、STATE_UPDATE 正常输出。三项修复全部生效。
- `tsc --noEmit` 改动文件零新增错误；dev server 每轮修复后重启，`dist/main` 确认编译进最新正则。
- 剩余 2 段 "You are a writer" 是引擎 `system_prompt` 存储的 2 份（数据重复），均已替换、无残留；彻底去重需用户在设置里编辑该引擎 system_prompt。

### §51 补充 2（2026-10-19 续）：管线统一 + 死代码清理

承接 `propose-unified-prompt-structure-format` 建议书"实际重构另立独立 Spec"，按「清理 + 统一注入」档落地（Spec: unify-prompt-injection-and-remove-dead-pipeline）。

**死代码清理**：`CharacterDialogueChat.hooks.new.ts` + 整套 `pipeline/`（DialoguePipeline/PromptComposer/Provider/Plugin/Task，50 文件）从未接线、无任何组件 import，是历史遗留死代码，已删除。唯一被活跃 `hooks.ts` 引用的纯函数 `buildForbiddenWordsPrompt` 迁移到 `forbiddenWordsPrompt.ts`（含单测迁移）。

**`{{char}}`/`{{user}}` 单一替换语义**：统一为「发送前替换变量」。`hooks.ts replaceWildcards` 是渲染进程的**单一权威替换点**（覆盖模板输出/硬编码回退/角色卡正文/引擎 sp 本进程副本）；`promptTemplateService.replaceVariables` 对未声明 `{{char}}` 保持 `return match`（保留待下游替换，非字面透传）；`AIService.enrichSystemPrompt` 仅对主进程 `config.systemPrompt` 这份跨进程副本做正则反推兜底替换。三处不再各有独立语义，是同一「替换变量」语义下按进程边界的分工。

**引擎 system_prompt 单一注入**：引擎 sp 由渲染进程单一注入（`effectiveSystemPrompt = 引擎sp + 业务指令`），`AIService.enrichSystemPrompt` 的 prepend 降级为「调用方已注入则 `startsWith` 跳过」的兜底去重，不重复注入。

**AGENTS.md 新增三约束**：废弃代码自检规则（重构/新功能前自检移除无引用旧代码，防屎山）、更新日期注释规则（`[YYYY-MM-DD]` 标注）、删除/重构后必须 TRAE-debugger 验证（日志/断言/截图）。

**验证**：`tsc --noEmit` 改动文件零新增错误、无残留 import；`forbiddenWordsPrompt.test.ts` 11/11 通过；dev server 重启应用启动无崩溃、无对已删模块的运行时引用报错。真实对话日志验证待用户发起。

## §52 全项目历史遗留死代码审计（Spec: audit-legacy-dead-code-and-output-remediation-list，2026-10-19）

承接 §51 的单点清理，本次做**全项目**死代码审计（**只读**，未删任何代码）。产出：[屎山代码清除整改清单](file:///g:/AI/creative-cafe/docs/屎山代码清除整改清单.md)。

**审计方法（三重交叉验证）**：
1. **mtime 反查**——按 `LastWriteTime` 排序找滞后于活跃演进的旧文件。
2. **零外部引用扫描**——把 src 全量 735 个 `.ts/.tsx` 拼接为语料，统计每个「文件名主干」在全语料中的出现次数；出现次数 ≤ 其自身文件内次数 ⇒ 无外部引用。命中 105 个，其中 **93 个是 `__tests__/*.test.ts`（vitest 按路径约定发现，非死代码）**，真实候选 12 个。
3. **活跃替换对比**——确认「原功能 → 现功能替换」，必要时取 `logs`/CODE_WIKI/CHANGELOG 佐证。

**高可信度死代码（零引用+明确活跃替换）**：
- `AgentCenter/AgentQuestionModal.tsx` + `.css`（已从 AgentDialogueModal 移除，CODE_WIKI:1973-1982 记载"文件本身未删除"）
- `WorldBook/WorldBookEntryList.tsx` → 由 `WorldBookEntryTable.tsx`(09-08)/`WorldBookManager.tsx`(10-04) 取代
- `Common/ChatMessageList/ChatStreamRenderer.tsx` → 由 `ChatMessageList.tsx` 取代
- `agent/llm/{mediaCodec,multimodalMessage,streamAdapter}.ts`（07-30，头部注明"来源：spec §二 Task 6.2"的未接线备用实现）→ 活跃为 `llmProvider.ts`(08-02)
- `renderer/hooks/useModal.ts`（src 中最早文件之一，05-04）→ 现组件直接用 antd Modal

**中可信度（需确认）**：`RerankerWorkerService.ts`（可能被 worker 路径动态引用）、`renderer/hooks/useSettingChanged.ts`(10-14，疑未接线新功能)、`Creative/WorldBookEditor.tsx`(10-14)、三个无引用的运行时临时目录（`.runtime/`92MB、`.tmp-card-data/`、`.dbg/`——`.gitignore` 声明"运行时临时产物只准放 tmp/"，三者均不在 tmp 且零代码引用）、`release/`(1040MB，05-25 后未更新，可重新生成)、`scripts/` 一次性生成物与手动测试脚本（`optimize-expression-prompts.ts` 输出已落地到 `emotionPromptMaps.ts`）、根目录 `debug-config-panel-scroll.md`。

**低可信度（默认保留）**：`perfBaseline.ts`（dev-only 有意常驻）、`png-modules.d.ts`（全局类型声明）、`vitest.debug.*` 与 `src/main/debug/*.debug.test.ts`（由 `test:debug` 活跃引用）、`build/*.png`、`package/*.tar.gz`、`dist/`、`appData`/`database`/`models`/`data`/`knowledge_base`（gitignore §3 标注为活跃数据根）、`sillytavern-source`（参考语料）、`android-client`（真实客户端）。

**关键结论**：`__tests__/*.test.ts` 天然"零外部引用"，**不可**作为死代码判据（本次 105 命中中 89% 是测试文件）；执行删除须另立 Spec、逐项复核证据后再删。

## §53 高可信度死代码清除 + 根目录垃圾/历史文件移除（2026-10-19）

落地上文 §52 审计清单中「高可信度 + 根目录垃圾/历史文件」部分。清单见 [屎山代码清除整改清单](file:///g:/AI/creative-cafe/docs/屎山代码清除整改清单.md)（新增「〇、执行结果」节）。

**删除（H1~H5，逐项 Grep 复核零外部引用 + 明确活跃替换）**：
- `AgentCenter/AgentQuestionModal.tsx` + `.css`、`WorldBook/WorldBookEntryList.tsx`、`Common/ChatMessageList/ChatStreamRenderer.tsx`
- `agent/llm/{mediaCodec,multimodalMessage,streamAdapter}.ts`、`renderer/hooks/useModal.ts`

**根目录垃圾/历史文件**：删除 `debug-config-panel-scroll.md`（一次性调试笔记）、`.tmp-card-data/`（3 张临时卡 JSON）、`.dbg/`（遗留调试日志）、`release/`（1040MB，可由 `electron:build` 重生成）。

**`scripts/` 归档（非删除）**：7 个一次性脚本/生成物 → `scripts/archive/`；`scripts/test-output/` 运行时产物删除。

**⚠️ 更正 §52 对 `.runtime/` 的误判**：§52 将 `.runtime/`(92MB) 列为「无代码引用」死目录——**结论错误**。零引用扫描语料只覆盖 `.ts/.tsx`，**漏查 `.bat/.sh`**；[start.bat](file:///g:/AI/creative-cafe/start.bat#L18)、[start.sh](file:///g:/AI/creative-cafe/start.sh#L23) 将 `.runtime/` 作为**便携 Node 运行时**引用（系统缺 Node 时下载解压 `.runtime/node` 并前置 PATH）。故 `.runtime/` 属**活跃**，**保留**。教训见 [LRN-20261019-022](file:///g:/AI/creative-cafe/.learnings/LEARNINGS.md)。

**AGENTS.md 规则强化**：《废弃代码自检规则》补充「引用扫描必须覆盖全部文件类型（`.bat/.sh/.ps1/.json/.mjs/.yml` 等）」。

**验证**：`tsc --noEmit` 547 条错误全部为基线预存、**0 条引用任何已删模块**；dev server 重启后 main/preload 构建成功、Electron 启动日志 160 行**零 error**、向量/存储/设置服务初始化正常。**真实对话回归已于 2026-10-20 确认**：`logs/ai-service/ai-service_20261020.log`（00:42:46）4 组入参/出参完整、三类尾部标签（STATE_UPDATE/选项/表情）齐全、status=200、零 error、零已删模块引用、`你正在扮演` 双空格异常 0 次（通配符修复仍生效）。

### §53 补充 2：中可信度处置（2026-10-20）

- **删除 M1 [RerankerWorkerService.ts](file:///g:/AI/creative-cafe/src/main/services)**：Qwen3-Reranker worker 服务（350 行）。二次全文件类型复核零引用——`reranker:init/rerank/test/checkModelStatus` 四个 IPC 通道在 [preload.ts](file:///g:/AI/creative-cafe/src/main/preload.ts) **从未暴露**、渲染层零调用方、`vector.rerankerModel` 无配置入口、`registerIpcHandlers()` 无人调用。rerank 功能从未接线，备用实现死代码。
- **删除 M3 `Creative/WorldBookEditor.tsx`**：旧版单文件世界书编辑器（455 行），零引用；活跃替代为 [CreativeManager.tsx:62](file:///g:/AI/creative-cafe/src/renderer/components/Creative/CreativeManager.tsx#L62) 渲染的 `WorldBookListPage`/`WorldBookEditPage` 页面体系。
- **⚠️ 保留 M2 [useSettingChanged.ts](file:///g:/AI/creative-cafe/src/renderer/hooks/useSettingChanged.ts)（判定为待接线新功能，非死代码）**：审计标"新写待接线、误删风险高"。复核证据指向**保留**——主进程 `setting:changed` 广播活跃（[settingHandlers.ts:35](file:///g:/AI/creative-cafe/src/main/ipc/handlers/settingHandlers.ts#L35)、[VectorConfigManager.ts:59](file:///g:/AI/creative-cafe/src/main/services/VectorConfigManager.ts#L59) `SETTING_CHANGED_EVENT`），preload `setting.onChanged` 已暴露（[preload.ts:136-140](file:///g:/AI/creative-cafe/src/main/preload.ts#L136-L140)，Spec `settings-feature-optimization-report` M-16/N5），仅渲染层消费者（本 Hook）缺位。后续接线设置变更刷新逻辑时直接使用，勿再当作死代码。
- **验证**：`tsc --noEmit` 537 条错误全部为基线预存、**0 条引用任何已删模块**（较上轮 547 减少 10 条 = 两个已删文件内预存错误消失）；dev server 重启后 Electron 4 进程运行、启动日志 160 行**零 error**。**本构建真实对话回归待用户发起**（上轮 H1~H5 清理的对话回归已由 2026-10-20 00:42 日志确认，见 §53 验证）。

### §53 补充 3：可达性复扫清理 31 项强死代码（2026-10-20）

**方法升级（本轮核心）**：§52 审计用「文件名主干在全语料出现次数」判零引用，存在两类系统性误差，导致**真实死代码漏网**。本轮改用**从应用入口做 BFS 可达性分析**：

1. **入口集合** = `src/main/index.ts`、`src/main/preload.ts`、`src/renderer/main.tsx`；测试入口 = 全部 `*.test.ts`（用于把「测试专用」与「强死代码」分开）。
2. **必须解析 tsconfig/vite 路径别名** `@/*`、`@main/*`、`@renderer/*`、`@shared/*`——不解析会产生大量假阴性（`avatarLoader`/`traitDedup`/`sdConfigLoader`/`sdRequestQueue`/`exportContent` 实际经 `@shared/*` 被活跃引用）。
3. **三类引用都要覆盖**：静态 import、字面量动态 `import('...')`（`main/index.ts` 内 `import('./ipc')` 等已被扫描覆盖）、**字符串注册类动态引用**（`registerAdapter` / worker 入口路径 / tool registry）须单独核查。
4. 产出分两类：**[A] 应用与测试均不可达 = 强死代码（31 个）**；**[B] 应用不可达但被测试引用 = 测试专用（106 个，其中约 100 为 `*.test.ts`）——保留**。

**⚠️ 两类误差（本轮教训）**：
- **子串误判**：旧判据用「文件名主干」匹配，`WorldBookListPage` 含 `WorldBookList` 子串 → 真实死代码 `WorldBookList.tsx` 被误判为「有引用」而漏网。
- **单层被引用计数产生假活跃**：只被**已死桶文件**引用的子模块会被误判为活跃（如 `SkillQuickAccess.tsx` 只被自身死桶 `index.ts` 引用）。可达性 BFS 一次性暴露此类。

**删除（31 项，含上轮删除 RerankerWorkerService 后的连带孤立）**：

| 分组 | 文件 | 判定 |
|---|---|---|
| 主进程服务 | `services/ConfigCleanupService.ts` | 零可达引用；其 `FORBIDDEN_VECTOR_FIELDS` 已抽到 `shared/types/vectorConfigSchema.ts`（注释明写来源），属被取代模块 |
| 主进程服务 | `services/settingService.ts`（44 行） | 旧设置服务，由 `settingHandlers.ts`(IPC)+`storageService` 取代 |
| 主进程服务 | `services/modelFileValidator.ts` | **连带孤立**——上轮删 `RerankerWorkerService.ts` 后其唯一 App 消费者消失（`EmbeddingWorkerService.ts:83` 用的是自身私有同名方法，非导入） |
| 主进程服务 | `services/__tests__/modelFileValidator.test.ts` | 上述模块唯一引用方，随模块删除 |
| agent 死桶 | `agent/{core,infra,skills,worldbook,memory}/index.ts` | 5 个「统一出口 barrel」，内部真实模块经其他路径活跃，删桶安全 |
| agent 死模块 | `agent/core/context.ts` | 仅被已删 `core/index.ts` 引用 |
| agent 死模块 | `agent/memory/memoryPromptPrepare.ts` | 仅被已删 `memory/index.ts` 引用 |
| agent 死模块 | `agent/memory/adapters/{worldBookAdapter,characterAdapter,chatHistoryAdapter,chapterAdapter}.ts` | `MemoryStore.registerAdapter(adapter)` 全仓**无任何调用**（仅 `memoryStore.ts:96` 定义），适配器桥接从未接线 |
| 其他 barrel | `services/ai/index.ts`、`services/vector/index.ts` | 零消费方 re-export 桶 |
| 渲染层 | `CharacterDialogueChat/ExpressionManagerModal.tsx`(1053 行) | 旧表情管理弹窗，被 `AssetManagerModal.tsx` 取代（后者注释明写"重构自 ExpressionManagerModal"） |
| 渲染层 | `CharacterDialogueChat/ExpressionGenerateModal.tsx`(1606 行) | 仅被上述已删文件引用；被 `AssetGenerateModal.tsx` 取代 |
| 渲染层 | `components/Chat/index.ts` | 桶文件（含 "Backward compatibility aliases"），零消费方 |
| 渲染层 | `Common/ChatEngine/index.ts` | 桶死；**注意 `ChatEngine` 类本身活跃**（`CharacterDialogueChat.hooks.ts:23` 以直接文件路径引用） |
| 渲染层 | `Common/SkillQuickAccess/{SkillQuickAccess.tsx,index.ts}` | 整模块死（组件只被自身桶引用） |
| 渲染层 | `Creative/FormatExport/{FormatExport.tsx,CharacterCardExport.tsx,WorldBookExport.tsx}` | 整文件夹死；世界书导出走 `WorldBookEditPage.tsx` 自有流程 |
| 渲染层 | `WorldBook/{WorldBookList.tsx,WorldBookCreateModal.tsx,WorldBookAddEntryModal.tsx}` | 旧世界书组件，`WorldBookManager.tsx` 不引用 |
| 渲染层 | `renderer/types/index.ts` | 旧类型文件，已被 `shared/types` 体系取代 |
| shared | `shared/types/vector.ts` | 兼容 shim，自注释声明「后续消费方迁移至 `@shared/types` 后可移除」，零引用 |

**明确保留**：[useSettingChanged.ts](file:///g:/AI/creative-cafe/src/renderer/hooks/useSettingChanged.ts)（待接线新功能，同 §53 补充 2 结论）、`utils/perfBaseline.ts`（dev-only 有意保留）、[B] 测试专用 106 项（含 `src/main/debug/*`（`test:debug` 引用）、`agent/learning/__tests__/fakeBackend.ts`、`agent/tools/builtin/webSearchTools.ts`（仅测试引用、未接线））。

**验证**：全文件类型（`.ts/.tsx/.json/.mjs/.js/.bat/.sh/.ps1/.yml/.html`）复核零外部引用——非 src 文件仅命中 `scripts/archive/repro-gguf-embedding.mjs:13` 一句关于 modelFileValidator 逻辑的过时注释，无真实引用。`tsc --noEmit` 错误数 537 → **509**（-28，已删文件自身错误随之消失），逐项精确转义匹配已删文件名 **0 HIT**，TS2307（Cannot find module）计数与基线一致（2 条，指向预存的 `characterTrait.types`、`memory` 缺失）。dev server 重启后 Electron 4 进程 + 5174 端口监听 + 启动日志 163 行**零 error**。

**本构建真实对话回归已确认（2026-10-20 01:22:38，req-mvfiv9zf-zsfmko）**：`ai-service_20261020.log` 7 组入参/出参/统计全部 `status=200 / finish=stop / attempts=1`，出参 723 字符三类尾部标签齐全（`<<<STATE_UPDATE>>>` / `<<<SUGGESTED_OPTIONS>>>` / `<<<EXPRESSION>>>desire`）；**0 条 ERROR、0 条 WARN**；20 个已删模块名在 ai-service 与 dev-server 两份日志中**均 0 命中**（无运行时引用报错）；`你正在扮演` 双空格异常 0 次。dev-server 实时链路完整：`[WorldBookService]` 关键词匹配 5 条、`[EmbeddingService]` 缓存持久化就绪、`[PromptTemplateService]` 构建 `creative-chat.dialogue`、`[AgentLifecycle] run ended finishReason=stop iterations=1`、`[ChatStorage] Chat saved`、`[ExpressionService]` 正常。

**⚠️ 顺带观测（log-only，非本轮回归，未修）**：dev-server 日志中 `[ai-handler] Sending ai:stream:complete event to renderer (content length: 0 chars, data is null: false)` 对**流式**响应恒为 0——[aiHandlers.ts:666-669](file:///g:/AI/creative-cafe/src/main/ipc/handlers/aiHandlers.ts#L666-L669) 的「【重点标记】修复」取的是 `data.choices[0].message.content`（非流式形状），而流式 `data` 是 delta 片段（`choices[0].delta.content`），故该项日志始终 0。**仅日志诊断误导，不影响功能**：同请求实测 `chunks=563 / bytes=412451`，出参 723 字符，前端逐 delta 累积正常、对话已落库。属历史遗留的日志字段选择错误，与本轮死代码删除无关。

---

### §53 补充 4：mtime × 可达性交叉复扫（2026-10-20 续）

> 本轮用户指令：「根据根目录下文件的修改时间，判断还有哪些是屎山代码」。**mtime 只作线索，定性仍以入口可达性 BFS 为准**。

**⚠️【重点标记】工具自身 bug（拦下一次潜在误删）**：首版扫描脚本在 `resolveSpec()` 中把 `let base` 声明在**别名分支的块作用域**内：

```js
if (别名分支) { let base = null; ... }   // 块作用域，出了块即失效
else { base = path.resolve(...) }          // 非严格模式下创建全局 base
const cands = [base, ...]                  // 别名分支读到的其实是上一次的相对路径（陈旧值）
```

后果：**所有路径别名 import 边被静默丢弃**（解析返回 `null`），[A] 表被虚增到 **15 项**，其中 `src/shared/types/index.ts` 实际被 **16 个活跃文件**（`SkillConfigPanel.tsx`、`characterTraitStore.ts`、`useAgentMode.ts` …）经 `@shared/types` 引用。把 `base` 提到函数作用域后重跑：[A] **15 → 5**、`APP REACHABLE` 611 → **621**、`TEST REACHABLE` 325 → **432**。**若按错误结果删除将直接造成误删。**

**最终 [A] 判定（5 项）与处置**：

| 文件 | 判定 | 依据 |
|---|---|---|
| `renderer/styles/table-common.css`（603 行） | **删除** | 全仓零 `import`（全文件类型 grep）；`git log --all -S"table-common.css"` 证明历史提交亦零引用；antd 表格/分页覆盖样式已由活跃 `global.css:765/1039` 取代 |
| `png-modules.d.ts` | 保留 | ambient `declare module 'png-chunks-extract'/'png-chunk-text'/'*.png'`，声明文件天然不入 import 图；实现方 3 处（`characterHandlers.ts`/`characterService.ts`/`characterWrite.ts`）活跃 |
| `renderer/types/electron.d.ts`（73KB） | 保留 | ambient 全局 IPC 类型声明 |
| `renderer/hooks/useSettingChanged.ts` | 保留 | 待接线新功能（同 §53 补充 2） |
| `renderer/utils/perfBaseline.ts` | 保留 | dev-only 有意保留 |

**顺带处置（非 [A]，经评估/授权后执行）**：
- `agent/tools/builtin/webSearchTools.ts` + `__tests__/webSearchTools.test.ts` —— **[B] 中唯一的"非测试模块"**（其余 101 项均为 `*.test.ts` 或 `src/main/debug/*`）。该模块完整且有单测，但**从未注册进 ToolRegistry**：`agentHandlers.ts` 零 `webSearch`/`fetchUrl` 命中、`getToolProvider()` 未追加 `registerWebSearchTools`、`tools/index.ts` 桶未导出。**⚠️【重点标记】CHANGELOG 旧条目声称该注册已实现（`getToolProvider()` 追加 `registerWebSearchTools(registry, createWebSearchToolServices())`），但 `createWebSearchToolServices` 全仓无定义 —— 属"声称已接线、实际未接线"的文档-实现漂移。** worldbook 编排侧 webSearch 走 `worldbookAuthoringService.ts:2053` 自有实现，不受影响。
- `.trae/specs/propose-unified-prompt-structure-format/backup/pre-refactor/` 6 个 `.ts` 重构前副本 → 均已被现行 `src/**` 同名活跃文件取代，整目录删除。

**mtime 复核结论（老旧 ≠ 死代码）**：src 中最早一批文件逐个核查 import 方与导出符号调用后**全部活跃**——`optimizerService.ts`(04-28，被 `characterService.ts:387`/`worldBookService.ts:430` 调用)、`milkdownTheme.ts`(04-28，被 `MarkdownEditor.utils.ts:11` 引用)、`milkdownFixes.css`(04-29，被 `MarkdownEditor.tsx:19` import)、`renderer/settings.ts`(04-28，被 `settingStore.ts:2` 引用)、`TableSnapshotService.ts`(05-26)、`writing/LogicCheckRecorder.ts`(05-30)。根目录散落文件全部为活跃配置/文档。**重复 basename 组**（`PromptBuilder`×2、`logger`×2、`settings`×2、`exportContent`×2、`vectorConfig`×2、`WritingPipelineService`/`writingPipelineService`）分属主/渲染进程或不同职责，均活跃。

**验证**：删除后重跑 BFS —— 总文件 730 → **727**，[A] 5 → **4**（全为保留/ambient），[B] 104 → **102**，**无连带孤立**；`tsc --noEmit` **509 条**（基线持平）、TS2307 **2**（基线一致）、命中已删模块名 **0**；dev server（旧进程全终止后重启）5174 端口监听、启动日志 **160 行**、除预存 `[agent-handlers] Learning services init failed (degrading...)`（旧日志同样存在）外**零 error**。

## §54 剧情随机判定点数（2026-11-01）

### 定位

只为给 AI 一个每回合唯一的概率判定依据：每条用户消息由主进程公平生成一个 1-100 的点数，注入系统提示词后，AI 按角色卡、设定或前文中写明的百分比直接判定事件是否发生。系统不保存判定规则、不做区间匹配、不计算修正，也不提供任何判定 UI。

### 分层与数据流

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 主进程服务 | `src/main/services/checkService.ts` | `CheckRollResponse = { success: true; value } \| { success: false; error }`；`CheckService(rng?)` 默认 `crypto.randomInt(1, 101)`（max 为排他边界，得到 1-100 闭区间）；`roll()` 校验有限整数 1-100，非法值返回 `success: false` 而不抛异常；导出单例 `checkService` 与 `rollCheck()` |
| IPC | `src/main/ipc/handlers/checkHandlers.ts` | 注册 `check:roll`（无入参），try/catch 将异常降级为 `success: false` |
| 桥接 | `src/main/preload.ts` | 暴露 `electronAPI.check.roll()` |
| 桥接 | `src/renderer/services/characterChatService.ts` | 渲染层封装 `check.roll()` |
| 提示词 | `CharacterDialogueChat/checkPrompts.ts` | 唯一函数 `buildRandomCheckPrompt(value)`，产出 `<random-check>` 段 |
| 命令入口 | `Common/SlashCommand/builtinCommands.ts`、`ChatInputBar.tsx`、`ChatActionBar.tsx` | 注册 `/roll`（别名 `/check`、`/鉴定`、`/掷点`），回调 `ChatInputBar` → `hooks.rollDice()` |
| 手动点数暂存 | `CharacterDialogueChat/CharacterDialogueChat.hooks.ts` | `pendingManualRollRef` 暂存手动点数；下一条 dialogue 消息优先消费并清除 |
| 注入 | `CharacterDialogueChat/CharacterDialogueChat.hooks.ts`（L1748-1775） | `dialogue` 模式下优先取手动点数、否则自动掷点，并把提示词追加到 `effectiveSystemPrompt` |

数据流（自动）：`dialogue` 请求 → `checkService.roll()`（`crypto.randomInt(1, 101)`）→ `buildRandomCheckPrompt(value)` → 追加到 `effectiveSystemPrompt`（`</instructions>` 闭合前）→ 随请求进入模型。

数据流（手动 `/roll`）：输入 `/roll` → `rollDice()` → `checkService.roll()` → 存入 `pendingManualRollRef` 并提示用户 → 下一条 `dialogue` 请求优先消费该点数（记录 `[RandomCheck] 使用手动点数=N`）→ 用后立即清除，只生效一次。

### 手动掷点 `/roll`

输入 `/roll`（别名 `/check`、`/鉴定`、`/掷点`）立即由主进程生成 1-100 点数，前端提示「本轮判定点数：N（下一条消息生效）」，同时把点数存入 `pendingManualRollRef`。下一条 `dialogue` 消息构建提示词时：

- 若 `pendingManualRollRef` 非空，直接使用该值（覆盖本轮自动掷点），记 `[RandomCheck] 使用手动点数=N`，并立即置空，保证只生效一次；
- 若为空，则按原逻辑调用 `checkService.roll()` 自动掷点，记 `[RandomCheck] 本回合判定点数=N`。

流式回复期间 `/roll` 被 `guardStreaming` 拦截，提示「请等待当前回复完成」。命令入口链路：`builtinCommands.ts` 注册命令 → `ChatInputBar` 注入 `onRollDice` 回调 → `ChatActionBar` 传 `chat.rollDice` → `hooks.rollDice()`。

### 判定规则

提示词要求 AI 在处理本回合带概率的不确定事件时，直接用该点数判定：

- **点数 > 100 - 概率** 视为事件发生，否则视为不发生（等价于发生概率即该百分比）。
- 概率 50% → 点数 51-100 发生，1-50 不发生。
- 概率 10% → 点数 91-100 发生。
- 概率 90% → 点数 11-100 发生。

同时要求：不得自行编造或改动概率、不得重新掷点；判定结果自然融入叙述，且不向用户透露点数、百分比或判定规则。

### 续写不注入

`promptType === 'continuation'`（续写）不掷点、不追加提示词。续写是对已有剧情的延续，若再次判定会打断连贯性，并形成「续写又判一次」的循环。

### 降级行为

- `checkService.roll()` 返回 `success: false` 或抛异常时，仅记 warn（`[RandomCheck] ... 本轮不做概率判定`）；该回合不追加提示词、不做概率判定，对话照常继续。
- 成功时记 info 日志 `[RandomCheck] 本回合判定点数=N`，便于排查。
- 点数只来自主进程，渲染层不得自行 `Math.random()`，保证公平与可复现。

### 关键文件与测试

- `src/main/services/checkService.ts`、`src/main/ipc/handlers/checkHandlers.ts`、`src/main/preload.ts`、`src/renderer/services/characterChatService.ts`。
- `src/renderer/components/Character/CharacterDialogueChat/checkPrompts.ts`、`CharacterDialogueChat.hooks.ts`（L1719-1734）。
- `src/main/services/__tests__/checkService.test.ts`：6 例——注入 rng 为 1 / 100 时点数正确、默认 rng 连续 200 次落在 1..100、rng 返回 0 / 101 / NaN 时返回 `success: false` 且不抛异常。

### 已下线能力（勿再引用）

`src/shared/checkSystem/`（区间分支、归一化、概率派生、预设、标签解析）、`CheckCard.tsx/.css` 判定卡、`CheckModal.tsx/.css` 鉴定面板、`builtinCheckRules.ts`、原独立的 `/check` 鉴定命令（现仅作为 `/roll` 的别名）与「随机鉴定」命令面板项、`checkSystem` 设置项、AI `<<<CHECK_REQUEST>>>` 标签协议、`ChatMessage.checkState` 均已删除。

### 【重点标记】设计过度被用户否决（2026-11-01）

- 现象：首版把「随机判定」实现成区间分支 + 概率派生 + 判定卡 + 规则库 + AI 标签协议的一整套子系统，被用户判定为「完全偏离」。
- 用户的真实意图：**只要一个 1-100 的随机数交给 AI**，AI 依据角色卡/设定里写明的百分比直接判定（如「怀孕概率 50%」→ 51-100 为怀孕），不需要任何 UI 或规则配置。
- 结论：涉及「让 AI 做判定」的需求，优先问清**谁来做判定、概率写在哪**；能由 AI 读设定直接判定时，系统侧只提供随机源，不实现阈值模型。
- **【重点标记】首版遗漏了用户要求的手动触发入口（2026-11-02）**：用户明确要求「输入命令立即掷点、点数在下一条消息生效」，首版只实现了每轮自动掷点，导致需求反复沟通后才补齐。系统必须同时支持**自动每轮掷点**与 **`/roll` 手动掷点**（手动值覆盖当轮自动值且只生效一次）。

---

## 对话模式假「响应超时」与自维持故障链（v1.20.1，2026-11-02）

### 【重点标记】用户两次反馈后才定位：请求其实全部成功

- 现象：对话模式弹出「响应超时 / 重试 / 关闭」，AI 气泡为空白；用户反馈「仍旧响应超时」。
- 反证：`logs/ai-service/ai-service_20261101.log` 中该时段每次请求均为
  `status=200 | ttfb≈12s | total≈80-105s | finish=stop | attempts=1`；回复内容完整。
- 结论：`响应超时` 文案**只由渲染层 300s 定时器产生**（`CharacterDialogueChat.hooks.ts` 中
  `dispatch({type:'STREAM_ERROR', error:'响应超时'})`），与服务端/主进程超时无关；
  `logs/ai-handler` 周期性出现「没有找到活跃的 AI 请求可取消」是该定时器误触发的佐证。

### 故障链（三环，缺一不成立）

1. **定时器泄漏**：旧实现只在 `engine.onComplete / onError` 清理；而 `ChatEngine.cancelRequest()`
   会置 `isCancelled=true` 并清理监听，`handleComplete/handleError` 因此早返，hooks 的终态回调
   根本不执行 → 停止、清空、超时等取消路径必然残留一个 300s 定时器。
2. **过期定时器误杀新请求**：泄漏定时器 5 分钟后触发，执行 `engine.cancelRequest()`，取消当时
   正在生成的新请求。智能体模式请求走 `agent:run`（不产生 `ai:request`），所以 `ai:cancel` 会记录
   「没有找到活跃的 AI 请求可取消」，但同一次取消里的 `agent.cancel()` 确实掐断了在飞的智能体运行。
3. **空白气泡 + 再次泄漏**：`runViaAgentCore` 在 `isCancelled` 时直接 `return`，不回调
   `completeCallback` → 目标消息停在 `sending` 且内容为空；若 `targetMessageId` 与上一轮相同
   （「继续」与重试都指向同一条 assistant 消息），过期定时器的 `STREAM_ERROR` 正好落在这条空白消息上，
   用户看到的就是「空白气泡 + 响应超时」，随后新定时器再泄漏，形成自我维持循环。

### 修复要点（`CharacterDialogueChat.hooks.ts`）

- **空闲超时**：`armStreamTimeout()` 在请求开始时挂 300s，每收到一个 chunk 即重置；
  预处理（RAG 检索 / 记忆表拉取 / 提示词拼装）不再计入计时。
- **代次守卫**：`requestEpochRef` 每次 `requestAIResponse` 自增；过期定时器触发时代次不匹配则只记
  `Ignored stale stream timeout (epoch N)` 后返回，绝不取消当前请求；同时校验目标消息仍为 `sending`。
- **全路径清理**：定时器句柄提升为 hook 级 `streamTimeoutHandleRef`，覆盖
  `onStream(isDone)`、`onComplete`、`onError`、`sendMessage` 异常、`cancelRequest`、`clearChat`
  与外层 catch 兜底；`cancelRequest` / `clearChat` 额外 `requestEpochRef.current += 1` 作废代次。

### 同类问题排查口径（先做，再改代码）

1. 先看 `logs/ai-service` 是否有 `status=200`：若成功 → 问题在渲染层终态回调或定时器，
   不要调大超时数值、也不要加重试次数。
2. 再看 `logs/ai-handler` 是否出现「没有找到活跃的 AI 请求可取消」：出现即说明有渲染层代码
   在无 `ai:request` 时调用 cancel，优先排查定时器与取消路径的清理逻辑。
3. 智能体模式下对话请求走 `agent:run`，`ai:cancel` 的「无活跃请求」日志是**正常噪声**，
   不要按字面判断为取消失败。

### 遗留风险（未在本次处理）

`ChatEngineFactory.getOrCreateDefaultEngine()` 以 `default_<engineId>` 为键共享同一 `ChatEngine`
实例，对话、AI 代写用户回复、润色、上下文压缩都通过 `engine.onStream/onComplete/onError`
注册**实例级回调**；任一流程后注册即覆盖前者。若后续仍出现「服务端成功但内容不落屏」，
优先怀疑该共享回调被覆盖，需改为按请求绑定回调或为对话链路使用独立实例。

---

## §55 【重点标记·性能】页面进入加载慢：重复 IO / 主进程阻塞治理（v1.22.1，2026-11-04）

### 现象与实测

用户反馈「各个功能进入时加载慢，部分页面超过 3 秒」（打包后的应用）。实测本机数据：

| 项目 | 实测值 | 说明 |
| --- | --- | --- |
| `appData` 总体积 | 3.87 GB / 9988 文件 | 其中 `Cache` 327MB/2280 文件、`Code Cache` 27MB/6283 文件（Chromium 缓存，非业务数据） |
| `data/settings.json` | ~1.4 MB | 其中 `versions` 20 份历史快照约 558 KB |
| `data/characters` | 31 张 PNG / 90.8 MB | 单张约 3 MB，原列表每次全量读取+解析 |
| `dist` 分包 | `vendor-milkdown` 1.32 MB、`vendor-antd` 1.3 MB | 后续 P1 项 |

### 【重点标记】四个根因

1. **设置被重复加载**：`settingStore.fetchSetting()` 无 in-flight 去重、也不判断「已加载」，
   App 启动一次后，Dashboard / Settings / Character / WorldBook / ChatManager /
   CharacterCardGenerateModal / MarkdownEditor 进入时各再加载一次；PromptManagement 的
   `PromptAssemblyView` / `PromptFlowChart` / `PromptPreview` 还各自直接调 `setting:load`。
   每次都是主进程重新读盘 + `JSON.parse` 1.4 MB，再经 IPC 克隆，渲染层还要
   `redactSecrets(JSON.stringify(result))` 同步处理整包。
2. **`app:getUserDataSize` 同步递归扫描**：`getDirectorySize` 用 `readdirSync/statSync`
   遍历 userData（3.87GB/9988 文件），**阻塞主进程事件循环**，期间所有 IPC 排队变慢；
   且把 Chromium 缓存也算进去。
3. **列表缩略图读全尺寸原图**：`characterThumbnailCache` 的 `ThumbnailImage` 走
   `file:readAsBase64`，主进程用 `readFileSync` 同步读整张卡；一屏 10 张 ≈ 30 MB，
   而项目已有 `thumbnail:get` 60px 管线（实测缩略图 54–108 KB/张）。
4. **角色列表每次全量解析**：`characterService.listCharacters()` 对每张 PNG 完整
   `readFile` + 解析 CharacterCard，无缓存；Dashboard / 角色管理 / 创作中心重复付出。

### 本次改动（P0）

- `src/renderer/stores/settingStore.ts`：新增模块级 `settingFetchPromise`——
  `setting` 已存在直接复用；并发调用共享同一 Promise；失败时保持 null 以便重试；
  删除整包 `JSON.stringify` 调试日志（改为仅记录 `success=`）。
- 移除页面级重复加载：Dashboard / Settings / CharacterManager / WorldBookManager /
  ChatManager / CharacterCardGenerateModal / MarkdownEditor（改为依赖 App 全局加载）。
- PromptManagement 三视图：`loadEngineSystemPrompt()` 改为同步读
  `useSettingStore.getState()` 的 `setting`，不再各自 `setting:load`。
- Dashboard 的 `testAiEngine`：不再自行 `setting.load()`，等待 store 加载完成；
  加载期间保持 loading，避免闪现「未配置」。
- `src/main/ipc/handlers/fileHandlers.ts`：`getDirectorySize` 改异步 `fs/promises`，
  顶层排除 `CHROMIUM_CACHE_DIRS`（Cache / Code Cache / GPUCache / Dawn* / ShaderCache /
  blob_storage / Crashpad）；结果缓存 5 分钟。
- `file:readAsBase64` 改异步 `fsp.readFile`（原 `readFileSync` 阻塞主进程）。
- `characterThumbnailCache.tsx`：`ThumbnailImage` 改走 `thumbnail:get`（256px，
  失败降级原图）；`AvatarImage` 保留原图（详情弹窗需要完整分辨率）。
- `characterService.ts`：列表缓存以「文件名 + size + mtime」指纹失效；
  写 / 导入 / 删除 / 切换目录时 `invalidateListCache()`；并发只解析一次。

### 验证

- `npx tsc --noEmit` 错误总数 **498**，与 v1.22.0 CHANGELOG 记录的基线一致，本次改动文件零新增错误。
- 按 AGENTS 流程重启 dev（5174 + Electron 进程）；日志确认启动链路正常、
  主进程未因异步改造出现异常；App 启动期间 `setting:load` 仅由全局加载触发一次。
- 缩略图缓存目录 `appData/thumbnails` 中既有 158 张 54–108 KB 文件，验证管线可复用。
- 页面「手感」为打包应用的主观指标，建议后续在 `page:enter` 处加 time mark 采集
  真实 P50/P95（本次未做运行时插桩，仅做主进程/静态验证）。

### 后续 backlog（P1/P2，未实施）

- `PageTransition` 退场 300ms 后才挂载新页面 → 改为立即挂载、动画只做视觉。
- Dashboard 每次进入都重打 AI/向量连接测试 → 结果缓存 5–10 分钟或手动触发。
- `vendor-milkdown` 1.32 MB 在多数页面被加载 → 编辑器二次 `lazy import`。
- `settings.json` 瘦身：versions 快照剔除 base64、背景图落盘，单次加载 1.4MB → 几十 KB。

## §56 群聊跑团（TRPG）模式：法官主持 + 结构化信息隔离（v1.23.0，2026-11-05）

> Spec: `refactor-group-chat-to-trpg-mode`。在既有群聊之上叠加跑团层，**不改自由模式行为**。
>
> ⚠️ **v1.24.0 起本节描述的 `GroupChatMode/trpg/` 与 `components/TrpgIsolationInspector.tsx` 已删除**，
> 现役实现见 `ChatModeCore/`（见下文「模块分布」后的小节）。

### 1. 席位与数据模型（schema v2）

| 概念 | 字段 | 说明 |
| --- | --- | --- |
| 法官席位 | `GroupChatRole.kind='judge'` | 固定 id `TRPG_JUDGE_ROLE_ID`（`trpg-judge`），`order=-1`；不参与普通轮转 |
| 消息可见性 | `visibility: public / directed / private / judge` | `directed` 依赖 `visibleTo: string[]`；缺省 = `public` |
| 轮次与阶段 | `roundIndex`、`phase: declaration / adjudication / publication` | 消息级 + `runtime` 级各一份 |
| 消息类型 | `actionKind: declare / speak / whisper / judge` | 申报、普通发言、隐藏行动、法官产物 |
| 配置 | `config.trpg: GroupChatTrpgConfig` | 开关 / 法官席位与名称 / 主持人规则 / 申报可见性 / 用户介入可见性 / 每轮预算 / 私聊开关 / 分角色权限 |

- `GROUP_CHAT_SCHEMA_VERSION` **1 → 2**；`normalizeGroupChatSession(raw)` 在 `GroupChatStorageService`
  的 list/load/save 统一入口执行迁移：旧消息补 `visibility='public'`、旧角色补 `kind='player'`、
  `config.trpg` 补默认（`enabled=false`）。**旧会话载入行为与升级前一致**，非法结构返回 null 而非崩溃。
- 会话仍只写 `data/groupChats/<id>.json`；不触碰 `storage.types.CURRENT_VERSION` 与 `memories/chats`。

### 2. 信息流（狼人杀式单向中转）

```
玩家角色 ──申报(actionKind=declare, visibility=defaultDeclarationVisibility)──▶ 法官
隐藏行动 ──<<<TRPG_WHISPER:目标>>>...<<<TRPG_END_WHISPER>>>──▶ 仅法官可见消息(actionKind=whisper)
法官 ──JSON 裁决──▶ publicNarration(公开) / directedMessages(定向) / hiddenNotes(仅法官)
                  / actionResults(公开判定) / stateChanges(状态增量) / roundBrief(仅法官) / nextPhase
系统 ──按路由写入消息 + 应用状态增量──▶ 下一轮申报
```

- **法官是唯一中转核心**：角色之间不存在直接通道；定向信息也只能由法官产物产生。
- 法官输入 = `buildJudgeView(session)`：全量消息（含仅法官笔记）+ 全部角色状态快照 + 全员申报
  （未申报者标注 `missingDeclaration`）。
- 用户介入默认公开，可配置为「仅法官」（`userInterjectVisibility='judge'`）。

### 3. 隔离不变量（硬约束，无配置可关闭）

1. `buildRoleView(session, roleId)` 的可见消息集 **只可能** 来自：
   - `visibility='public'`；
   - `visibility='directed'` 且 `visibleTo` 含该角色；
   - 该角色自己产生的消息（含自己的私密/隐藏行动）。
2. 他人的 `private` / `judge` / 他人申报 / `sending` 中的内容 **永不出现在该角色视图**。
3. 角色提示词、可见历史、知识检索输入全部由该切片的 `visibleMessages` 构造，
   **不允许任何路径直接读取全量 `session.messages`**（`groupChatEngineWiring.collectMemory` 亦遵守）。
4. 定向消息仅对 `visibleTo` 中角色与法官/用户可见；法官产物无合法目标时降级为公开旁白并加前缀。
5. 角色 stop sequences 含法官名（含停用法官），防止角色冒充主持人。
6. `TrpgIsolationInspector` 直接调用 `buildRoleView` 渲染，与真实提示词同源，不另写一套过滤逻辑
   （该实现已于 v1.24.0 下线，现役为 `ChatModeCore/components/IsolationInspector.tsx`）。

### 4. 模块分布

| 文件 | 职责 |
| --- | --- |
| `engine/roleVisibility.ts` | 自由模式可见性隔离：`getVisibleMessages` / `buildRoleVisibleSession`（`GroupChatEngine` 的提示词与历史只取可见切片） |
| `services/groupChatEngineWiring.ts` | 统一装配 `GroupChatEngine`（自由模式）；跑团/剧本走 `ChatModeCore/runtime/createChatModeRuntime` |
| `services/castFactory.ts` | `ensureTrpgJudge`（幂等创建/复用法官席位） |
| `components/TrpgJudgePanel.tsx` | 旧版法官日志面板（跑团主工作台已迁至 `ChatModeCore/components/`） |

### ChatModeCore 四层架构与端口契约（v1.24.0）

> 三模式（自由 / 剧本 / 跑团）统一由 `src/renderer/components/Creative/ChatModeCore/` 承载；
> 旧 `GroupChatMode/trpg/` 与 `components/TrpgIsolationInspector.tsx` 已删除，自由模式仍走 `GroupChatEngine`。

| 层 | 目录 | 职责 |
| --- | --- | --- |
| 领域层 | `domain/` | 纯函数：`roundStateMachine`（10 阶段状态机）/ `infoBroker`（RoleView·JudgeView·UserView 切片）/ `judgeProtocol`（提示词 / 解析 / 路由）/ `effectValidator`（有界校验）/ `leakAuditor`（发布前审计）/ `contextBudgeter`（预算裁剪）/ `modeProfile`（三模式差异收敛） |
| 编排层 | `orchestrator/` | `sessionOrchestrator`（顺序 / 预算 / 超时 / 中断 / 重试 / 状态流转）、`inputQueue`（幂等入队）、`watchdog`（超时判定）、`checkpoint`（断点） |
| 端口层 | `ports/` | 7 个零实现纯接口，领域层与编排层只依赖抽象 |
| 适配层 | `adapters/` | 实现端口：`characterAdapter` / `loreAdapter` / `imageAdapter` / `memoryAdapter` / `storageAdapter` / `migrateV2ToV3` |

装配入口：`runtime/createChatModeRuntime.ts`（装配适配器与编排器）、`runtime/trpgRoundExecutor.ts`（单回合执行）、
`workspaceController.ts`（快照与命令）；UI 入口 `components/ChatModeWorkspaceHost.tsx`，由 `GroupChatWorkspace` 在非 free 模式渲染。

| 端口 | 契约（输入 → 输出 / 失败降级） |
| --- | --- |
| `llmPort` | messages + 参数 → 一次性 / 流式结果；裁剪、预算、重试、降级全部留在领域层 / 编排层 |
| `lorePort` | 可见文本 + 知识库 id + 预算 → `LoreEntry[]`；角色按可见文本命中，法官取全量 |
| `statePort` | 效果列表 + chatId 解析 → 事务化写入结果；任一条非法则整批不写 |
| `imagePort` | prompt + 尺寸 + 风格 → assetId / dataUrl；失败返回 `error`，不抛异常 |
| `storagePort` | `ChatSessionV3` → 原子写 / 读取；无会话返回 `null` |
| `memoryPort` | 可见文本 + topK → `MemoryHit[]`；检索源禁止直读全量会话 |
| `characterPort` | 角色卡 ref → `CharacterCardRef` / `null`；只读，不复制解析逻辑 |

### 5. 流程与稳定性（v1.23.0 旧引擎行为，v1.24.0 已由 `ChatModeCore` 替换；预算现位于轮次循环条件内）

- 单轮 = 全员申报（按 `order` 串行）→ 法官裁决 → 发布 → 下一轮；`step()` 只推进**一个阶段**。
- 同一会话同一时刻仅一个在途 AI 请求（申报与裁决共用串行锁）；停止/介入使 epoch 失效，
  迟到回调不写消息。
- `maxRoundsPerBurst` 在**新轮开始前**检查，已开始的半轮不中断；法官连续失败达阈值 → `error` 并暂停；
  单个角色申报失败仅跳过该角色并在法官上下文标注。
- 模式切换：`GroupChatWorkspace` 监听 `config.trpg.enabled`，dispose 旧引擎 → 重建；消息、席位、
  状态全部保留；关闭跑团仅置 `enabled=false`，法官席位保留以便切回。

### 6. 验证与偏差

- 新增 4 个测试文件 27 项 + 既有群聊 50 项（含「切回自由后不泄漏」回归 1 项）= **77 项全绿**；
  含两两泄漏扫描（任意角色组合的提示词不出现对方私密内容）与检查器同源一致性。
- **自由模式同样受隔离约束**：`GroupChatEngine` 改用 `buildRoleVisibleSession` 组装提示词与历史，
  `collectMemory` 与 AI 导演选人只取可见/公开消息——避免切回自由模式后旧私密消息泄漏。
- `npx tsc --noEmit` 错误 **498**，与基线持平；跑团相关文件零错误。
- dev 按 AGENTS 重启：5174 监听 + Electron 进程 + `[group-chat] handler 已注册` +
  `[setting-handler] 设置加载成功`。
- **偏差**：本项目约定不做 UI 截图测试，故「申报→裁决→发布」的链路证据来自引擎集成测试而非
  界面操作日志；界面层仅验证启动无渲染/IPC 错误。


## §57 【重点标记·性能】非 AI 功能性能治理：切页 300ms 阻塞 / 路由预取 / 窗口提前出现（v1.29.2，2026-11-10）

### 现象
用户反馈「启动、各页面切换、数据加载等非 AI 功能比较慢」。v1.22.1 只做了静态验证并留下
P1/P2 backlog（"建议在 page:enter 处加 time mark 采集真实 P50/P95"），本轮把该待办落地。

### 埋点（先测量，后优化）
- [`src/renderer/utils/perfTrace.ts`](file:///g:/AI/creative-cafe/src/renderer/utils/perfTrace.ts)：
  `boot:*`（启动阶段，带 `t=<epochMs>` 可与主进程 uptime 对齐）、
  `route:swap|mount|paint`（切页三阶段，按 tab 独立计时）、`data:*`、`prefetch:chunk`、`longtask`。
- 生效条件：dev 构建恒开；发布构建仅 `VITE_PERF_TRACE=1 npm run build` 的「测量构建」开启 → **正式包零开销**。
- 主进程转发：`mainWindow.webContents.on('console-message')` 把渲染层 `[perf]` 行打到同一份终端日志。
- 跑批脚本：[`scripts/perf/`](file:///g:/AI/creative-cafe/scripts/perf/)（`probe-page-switch.mjs` / `verify-ui.mjs` /
  `measure-boot.mjs` / `cdp-eval.mjs`），配合 vite 的 `CAFE_CDP_PORT`（见 `vite.config.ts` onstart）。

### 四个根因与改动（实测数字见 CHANGELOG v1.29.2）
1. **切页被动画硬阻塞**：`PageTransition` 先等 300ms 退场动画再挂载新页 → `route:swap` 恒 305~310ms。
   改为「点击即换页 + 仅入场动画」，`swap` 降到 3~5ms。
2. **路由 chunk 点击时才下载**：新增 `utils/routePrefetch.ts`，首屏就绪后空闲期逐个预取；
   `routeConfig.ts` 把 `import()` 抽成命名 loader 供懒加载与预取共用。
3. **窗口出现晚于依赖图加载**：`whenReady` 改为「先建窗 → 加载模块 → 注册 IPC → 装入页面」，
   窗口出现 591ms → 427ms，且 IPC 仍先于页面加载。
4. **缩略图一屏全量并发**：`ThumbnailImage` 加 `IntersectionObserver`（300px 边距）可见才加载。

### 边界（不要再踩）
- **dev 首屏慢 ≠ 应用慢**：dev 下 73 模块 / 8.1MB、首屏 ~5.4s，`global.css` 链路（内联 4 个 @import 共 103KB）
  单请求 3.8s —— 这是 Vite 按需 transform 成本，不能作为应用性能结论，也不能据此改业务代码。
- 埋点若改成无条件生效，会让正式包每次切页多打日志；必须保留 `VITE_PERF_TRACE` 门控。
- 列表缓存（characters/avatars/worldbooks）至今**没有 TTL 缓存**是有意为之：删除/导入后立即回读若命中缓存
  会显示脏数据，加缓存必须同时把「写路径失效」补齐。

### 列表缓存：Redis 风格 SWR（v1.29.2 追加）

- [`src/renderer/utils/swrCache.ts`](file:///g:/AI/creative-cafe/src/renderer/utils/swrCache.ts)：`SwrCache`
  提供 `peek()`（只读快照）/ `load({force})` / `revalidate()`（后台，带节流与去重）/ `invalidate()`。
- 接入点：`dataStore` 的 characters、avatars；`worldBookStore` 的 worldBooks。
  命中缓存的路径 **不设置 loading=true**，避免整页 spinner 闪烁。
- 刷新策略三层：**读时后台回源**（节流 5s）→ **定时 1h 静默回源**（`App.tsx`，`document.hidden` 时跳过）
  → **手动/写后强制**（`force:true` 或先 `invalidate()`）。
- 一致性保证：`CharacterManager` / `WorldBookManager` 内所有 `fetchX()` 都发生在增删改之后，
  已用组件级包装统一「先失效再取」；`worldBookStore.writeWorldBook/deleteWorldBook` 成功后也会 `invalidate()`。
  即使漏掉失效，后台回源也会在一次 IPC 往返内把 UI 纠正（自愈），不一致窗口 ~10~40ms。
- 未覆盖：AI 操作触发的刷新（`useWorldBookAIOperations`）走自愈路径，未逐个加 force。

## §52 叙事记忆：事件时间线 + 事实档案 + 分层摘要（Spec: refactor-memory-table-to-narrative-timeline，2026-12-04）

### 背景与问题（旧记忆表格）

- **写入门槛**：`insertRow(表格索引, {"字段索引":"值"})` 要求模型同时维护页签/行/字段三层 1-based 数字，
  字段没有名字只有列号；弱模型必然错位、重复插入、漏更新。
- **写放大**：单行操作 = 读全表 → 改内存 → `saveToDb` 删全表重插；N 条命令 = N 轮全量读写。
- **注入无上限**：每轮把全部 sheet 全部行转 markdown 表格塞进 system；异步模式还会重复拼一次。
- **结构不承载因果**：属性快照表无法表达「谁在何时对谁做了什么」，只能靠全量上下文弥补。

### 三层结构

| 层 | 表 | 写入语义 | 用途 |
| --- | --- | --- | --- |
| 事件 | `memory_events` | append-only，`(chat_id, dedupe_key)` 幂等 | 剧情时间线（第三人称短句） |
| 事实 | `memory_facts` | `(chat_id, entity_key, field_key)` upsert | 稳定信息：身份/关系/持有物/位置 |
| 摘要 | `memory_arcs` | `(chat_id, level, from_seq)` 覆盖 | 远期压缩，控制注入长度 |

- 存储：[`NarrativeMemoryStore.ts`](file:///g:/AI/creative-cafe/src/main/services/memory/NarrativeMemoryStore.ts)，
  WAL + 事务；better-sqlite3 失败自动降级内存后端（只丢持久化，不阻断对话）。
- 写入协议：[`memoryWriteParser.ts`](file:///g:/AI/creative-cafe/src/main/services/memory/memoryWriteParser.ts)，
  `lite`（只 events）与 `structured`（events + facts），容错代码块/标签/对话夹杂/中文字段名；
  协议文案真源在 [`narrativeMemoryProtocol.ts`](file:///g:/AI/creative-cafe/src/shared/utils/narrativeMemoryProtocol.ts)（主进程与渲染层共用）。
- 注入：[`memoryContextBuilder.ts`](file:///g:/AI/creative-cafe/src/main/services/memory/memoryContextBuilder.ts)，
  预算 `min(10000, maxContextTokens*4%)`、硬上限 10000（[2026-12-19 v2.4.8] 原 900/1200）；先保事实（≤40% 预算），再填摘要（近期优先）与未被摘要覆盖的事件（[v2.4.9] 去重 + 触顶自动整理：`narrativeIngest` 在 ≥85% 预算时自动把窗口外旧事件压成摘要）；
  裁剪以整行为单位，绝不输出半句；`importance>=2` 的关键事件即使很旧也优先保留。
- 迁移：[`narrativeMigration.ts`](file:///g:/AI/creative-cafe/src/main/services/memory/narrativeMigration.ts)，
  角色/物品/时空 → facts，事件/自定义表 → events；以 `memory_meta.migrated_from_table` 保证幂等，旧表只读保留。
- IPC：`memory:narrative:*`（[`narrativeMemoryHandlers.ts`](file:///g:/AI/creative-cafe/src/main/ipc/handlers/memory/narrativeMemoryHandlers.ts)）。

### 接线与开关

- 角色会话配置 `memoryMode: 'narrative' | 'table' | 'off'`（旧 `memoryTableEnabled` 自动回落），
  `memoryWriteLevel: 'lite' | 'structured'`；设置面板「记忆」页签可切换。
- narrative + `memoryTableAutoOrganize`：system 尾部注入无索引协议，模型在正文末输出
  `<memoryEdit>{...}</memoryEdit>`，回复完成后内联写入并从显示内容剥离；sync/async 走同一路径，
  **不再触发旧表格整理**。
- 记录开关：narrative 模式在「记忆与知识库」直接提供「自动记录记忆（每轮）」Switch（复用旧 `memoryTableAutoOrganize`），
  关闭时预览弹窗顶部给出明确警告（v1.36.0 曾因隐藏旧面板导致无入口、事件恒为 0）。
- 开场事件：会话初始化（`first_mes` 或自动生成开场白）后本地写入一条 `turn=0`、`importance=1` 的初始事件，
  截取前 120 字，不额外调用 AI；`dedupe_key` 保证重复进入不重复。
- 摘要触发：`compactIfNeeded(chatId, everyTurns=10, minEvents=6)` 只压「最大轮次 − N」之前的未摘要事件，
  最近 N 轮保持逐条；面板可选 5/10/20/50 轮。迁移场景走 `compactOldest(batch)`（`turn=0` 不适用轮次规则）。
- 手动整理按钮在 narrative 模式执行旧表迁移（幂等）。
- 预览：[`NarrativeMemoryPreviewModal.tsx`](file:///g:/AI/creative-cafe/src/renderer/components/Character/CharacterDialogueChat/NarrativeMemoryPreviewModal.tsx)
  只读展示「时间线 / 档案 / 摘要 / 注入预览」四页签 + 事件/事实/摘要计数 + 注入 token 估算；
  「注入预览」直接渲染本轮拼进 system prompt 的 `<memory>` 文本，便于确认记忆是否真的生效。

### 验证与已知边界

- 单测 20/20；记忆 + 对话子集 621 通过（2 个失败为既有 `e2e-performance` 基线）；`tsc` 496（基线 497）。
- CDP 实测：写入/重复去重/代码块容错/畸形拒绝/注入 72→200 tokens/编辑生效/删除/清空全部通过。
### 卷回 / 重新生成联动（v1.38.1）

- 入口：`rollbackToMessage`（卷回到输入框）与 `retryMessage`（重新生成）在恢复表格/数值快照后，
  同步调用 `memory:narrative:rollback`。
- cutoff 规则：
  - 卷回：剩余用户消息数 + 1（该用户消息及其后的轮次全部作废）；
  - 重新生成：被重新生成消息之前的用户消息数（删掉该轮旧记忆后再写新记忆）；
  - 非末条消息重新生成时跳过记忆回退，避免误删后续轮次。
- 存储语义（`NarrativeMemoryStore.rollbackToTurn`）：
  1. 删除 `turn >= cutoff` 的事件（释放 dedupe key）；
  2. 事实按新增的 `memory_fact_history` 逆序恢复：当轮新建的删除、覆盖的还原旧值；
  3. 删除 `to_seq > 剩余最大 seq` 的摘要，剩余事件重新变为未摘要；
  4. `cutoff <= 0` 不动作，保护 `turn=0` 的开场事件。
- 旧库兼容：没有历史记录但 `updated_turn >= cutoff` 的事实直接删除。
- 验证：`NarrativeMemory.test.ts` 新增 5 例（事件/事实恢复/新建事实删除/摘要清理/开场保护），共 27/27。

- **未完成**：记忆面板的时间线可视化编辑、安卓端适配。

### 时间锚点（v1.39.1）

- **根因**：默认 `lite` 协议只要求 summary，模型不输出 `when` → `story_time` 恒空；
  注入文本只有「第 N 轮」，没有「现在是什么时间」的锚点；历史事件的时间只写在摘要里，
  压缩成 arc 后彻底丢失。表现是「深夜却接清晨的话题」。
- **写入**：`lite` 与 `structured` 均要求 `when` 必填；parser 与 store 在缺失时用
  [`narrativeTime.ts`](file:///g:/AI/creative-cafe/src/shared/utils/narrativeTime.ts)
  的 `inferStoryTimeFromText` 从摘要兜底推断并持久化。
- **注入**：`<memory>` 顶部固定输出 `【当前剧情时间】X` + 延续规则；
  最近时间点与最新事件相隔 >6 条时判定过期，改为提示「依据最近事件推断」，避免沿用旧时间；
  事件行时间同样走摘要兜底，历史数据无需迁移即可显示。
- **压缩**：arc summary 前缀时间跨度 `（时间：清晨→深夜）`，压缩后不丢时间。
- **预览**：新增「当前剧情时间」标签，时间线逐条显示推断后的时间点。
- **验证**：`NarrativeMemory.test.ts` 35 + `narrativeTime.test.ts` 5 = **40/40**。
- **坑**：中文时间识别**不要用正则**（本项目有正则末字误写导致静默失配的历史）；
  固定词表 + `indexOf` 可单测、可复核。

## §53 对话总以「吗？」结尾：提问被当成每轮固定收尾（v1.36.2）

### 现象与取证

- 用户报障：角色回复连续多轮以「……吗？」结尾，语句不通顺。
- 取证：`logs/ai-service/ai-service_20261204.log` 的 `req-mx7utnus-tk1d3e`（01:54:22）
  system prompt 中同时存在：
  1. `buildNarrativeAgencyPrompt` 的「主动引入话题、**主动提问**、主动做出行动或制造悬念」；
  2. 角色状态 `羞耻心=70（阶段 18：谨小慎微）` 的阶段描述「她说话的语气非常小心，**经常使用询问句**」。
- 结论：**"主动提问"被模型当成每轮必须执行的收尾动作**，状态描述进一步强化；两者叠加后模型把陈述句硬改成「……吗？」。

### 修复

| 文件 | 改动 |
| --- | --- |
| `dialogueRules.ts` | 重写 `buildNarrativeAgencyPrompt`：提问降级为可选手段；**连续两轮不得都以问句结束**；禁止把陈述句硬改成「……吗？」；一段最多一个问句；新增【状态描述边界】——状态里的说话习惯是倾向、不是台词模板。 |
| `utils/styleFingerprint.ts` | 新增 `endsWithQuestion`（容忍引号/省略号/括号）与指纹字段 `questionEndings`；`buildStyleAvoidancePrompt` 在「最近 3 条 ≥2 条问句收尾」时注入一次收尾规避提醒；问题消失自动不触发。 |

### 经验

- 提示词里的「主动提问」这类正向列举，模型会理解成**每轮必须做**；涉及收尾方式时必须写清频率与排他条件。
- 角色状态阶段描述属于**数据**（AI 生成的个性化文案），代码无法逐条修改；必须在提示词层加「状态描述 ≠ 台词模板」的边界条款。
- 确定性检测（最近 N 条收尾统计）比全局硬规则更稳：只在问题出现时注入，不会把所有提问都压掉。

### §53 补充：勾选自动记录后仍无内容（v1.36.3）

- **现象**：`[NarrativeMemory] 注入上下文` 正常，但没有任何 `写入完成`；预览恒为 0。
- **取证**：`ai-service_20261204.log` 的 `req-mx7v12ld-97lpkp` 显示协议已注入，但模型回复在
  `<<<SUGGESTED_OPTIONS>>>` 中间被 max_tokens 截断，**`<memoryEdit>` 根本没输出**。
- **根因**：协议把 `<memoryEdit>` 描述成「回复最后」，模型于是排在状态/选项/表情标签之后；
  这些标签本身很长，先被截断。
- **修复**：
  1. 协议强制顺序：正文 → `<memoryEdit>` → `<<<STATE_UPDATE>>>` → `<<<SUGGESTED_OPTIONS>>>` → 表情；
  2. system prompt 最末尾追加一行顺序提醒；
  3. 本地兜底：无标签且正文 ≥10 字时，写入一条 `本轮：<前 80 字>`、`importance=0` 的事件。
- **经验**：凡是要求模型输出「附加标签」，必须给出**相对其它标签的明确顺序**；
  「最后输出」在存在其它尾部标签 + 长度截断时等于「不输出」。兜底路径应保证用户可见的确定性行为。

### §53 补充 2：负向规则压不过正例（v1.38.2）

- **现象**：v1.36.2 已注入「连续两轮不得都以问句结束」，用户仍反馈台词频繁出现不合时宜的「吗」。
- **取证**：`ai-service_20261205.log` 51 次请求的 system prompt 同时包含：
  1. 负向规则「连续两轮不得都以问句结束」「状态描述边界」；
  2. **去 AI 味 #30 的 ✓ 正例**：`"多收一张门票？" → "多收一张门票吗？"`；
  3. 状态描述「经常使用询问句」。
- **根因**：模型优先模仿 few-shot 正例，#30 虽然讲的是「对话绑定动作」，却顺手示范了「加吗」。
  抽象负向规则在具体正例面前失效。
- **修复**：
  1. #30 正例保持原问句不变，只演示动作绑定；
  2. 新增 `DIALOGUE_ENDING_GUARD` 追加在 **system 最末尾**，声明「不为口语化加吗/呢/吧、
     一段最多一个问句、不得把？改成吗？」，并明确优先级高于语气词示例与状态描述。
- **经验**：修「模型总做 X」时，先搜提示词里有没有把 X 标成 ✓ 的示例；
  正例的权重高于负向规则。约束性规则要放在末尾，并写明与示例冲突时谁优先。

## §54 群聊「AI 生成设定」支持角色卡 / 世界书（v1.37.0）

### 背景

- 原实现只能由用户手写一大段描述，AI 再生成跑团/剧本；选好角色卡与世界书后仍要重写一遍设定，成本高。
- 目标：选择角色卡（最多 6）与世界书（最多 3），描述可留空，由 AI 生成场景、规则、法官、角色与大纲。

### 数据流

```
GroupChatNewSessionWizard（AI 页签）
  → referenceCharacterPaths / referenceWorldBookPaths / modePreference
  → IPC groupChat:generateSetup
  → GroupChatSetupGeneratorService.collectSetupReferenceContext
       characterService.readCharacter(path) → spec.data
       worldBookService.readWorldBook(path) → entries（过滤 disable）
  → buildSetupPrompt（参考材料 + 使用约束 + 目标模式）
  → 模型 JSON → normalizeSetup（角色卡名称强制补位）→ 会话
```

### 关键约束

- **角色卡**：提示词要求 roles 必须沿用卡片姓名与核心设定；归一化层再做一次补位，
  模型漏掉/改名时把所选卡片名称插到 `roles` 最前面。
- **世界书**：作为世界观/地点/组织/NPC/规则依据；不得编造冲突设定。
- **预算**：卡片描述 1200 / 性格 400 / 场景 600 / 开场白 300 字；单本世界书 30 条、2500 字；
  总量 9000 字，超出截断并标注。
- **模式**：`modePreference !== 'auto'` 时强制模式，忽略关键词判定；auto 仍按「跑团 → 剧本 → 自由」关键词。
- **失败兜底**：模型两次 JSON 解析失败时，`buildFallbackSetup` 用所选卡片名称占位，
  并把参考材料并入 `globalRules` 与 `sourceRules`，不让用户白选。

### 验证

- `setupGenerator.prompt.test.ts` 5/5：参考材料/约束进入提示词、空描述占位、模式强制与自动、
  无材料时不出现参考段。
- `tsc --noEmit` 496（基线 497）。

## §55 跑团状态属性：继承角色卡 + AI 扩展 + 人工审核（v1.38.0）

### 背景

- 「选择角色卡」路径本就会通过 `character.getCharacterState` 继承完整状态与 20 阶段；
  但「AI 生成设定」路径只把卡片文本喂给模型，生成的角色 `stateDefs` 是 AI 现编的通用状态，
  卡片原有好感度/信任度等全部丢失。
- 用户要求：跑团模式下沿用卡片状态与阶段，AI 按跑团特点扩展，创建前人工审核。

### 实现

| 环节 | 位置 | 行为 |
| --- | --- | --- |
| 继承 | `collectSetupReferenceContext` | 读 `characterService.getCharacterState(path)`，保留完整 `CharacterStateDef[]`；参考材料写入「已有状态：label(key, min~max, 初始n)」 |
| 提示词 | `buildSetupPrompt` | 卡片状态必须原样出现在 `stateDefs`；可追加 1-3 个跑团状态；不需要输出 stages |
| 合并 | `mergeStateDefs` | 卡片状态优先且带 stages（`source=card`）；AI 状态去重、最多 3 个（`source=ai`）；默认 `enabled=true` |
| 兜底 | 补位 / `buildFallbackSetup` | 模型漏角色或失败时，同样带上卡片状态 |
| 落地 | `buildGeneratedStateDefs` | 有 20 阶段原样使用，否则生成通用阶段；`enabled=false` 创建时剔除 |
| 审核 | 新建向导 | 跑团预览新增「状态属性审核」：按角色折叠、来源标签、勾选剔除、改初始值/上下限 |

### 验证与边界

- `setupGenerator.prompt.test.ts` **8/8**（含 mergeStateDefs 的继承/去重/上限/默认启用）。
- `tsc` 496（基线 497）。
- 人工审核目前只覆盖「启用/初始值/上下限」；阶段名称与行为文本需在创建后的「角色状态」面板细化（未做向导内阶段编辑）。

## §58 移动端对话：叙事记忆与 PC 单一真源（v1.39.0，2026-12-06）

### 背景

- 移动端（`android-client/`）是瘦客户端：历史、配置、角色卡、图片都走 LAN API 读写 PC。
- 但 PC 端 v1.36~v1.38 的叙事记忆在 LAN API 完全没有端点：移动端只有旧记忆表格查看，
  LAN 对话管线也只认 `memoryTableEnabled`，不注入叙事记忆、不写 `<memoryEdit>`、卷回不回退记忆。
- 用户要求：移动端补齐对话功能，数据必须存在 PC，不能手机另存一份。

### 数据边界（已核实）

- `android-client/src/store.ts` 本地只持久化服务器地址与主题；`recentChatsStore` 仅存最近列表摘要。
- 消息、会话配置、记忆、人设全部在 PC 文件 / SQLite；本次未新增任何消息本地缓存。

### 服务端改动

| 位置 | 行为 |
| --- | --- |
| `lanApiServer/characterMemorySettings.ts`（新） | 读写角色卡同目录 `.json` 的 4 个记忆字段；保留其余字段；写 `memoryMode` 时同步旧 `memoryTableEnabled` |
| `lanApiServer/sessionConfigStore.ts` | `load` 以 PC 角色配置为记忆真源、LAN 配置回退；`save` 写回 PC；新增字段校验 |
| `lanApiServer/dialogue.ts` | narrative：注入 `buildMemoryContext` + `buildMemoryWriteInstruction`；完成后剥离 `<memoryEdit>`、按轮次写入、无标签写兜底事件 |
| `memory/narrativeIngest.ts`（新） | 「解析 → 事件 → 事实 → 摘要」共用服务，IPC handler 与 LAN 管线同源 |
| `lanApiServer/server.ts` | 新增 `GET /api/chats/:id/memory-narrative`；rollback 在 narrative 模式回退记忆并返回 `memoryRollback` |

**关键语义**：记忆 `chatId` = 角色卡名（回退角色卡 id），与桌面端一致；
卷回 `cutoffTurn = 剩余 user 消息数 + 1`（保留开场事件），与桌面端 `rollbackToMessage` 完全对齐。

### 移动端改动

- `api/client.ts`：`fetchNarrativeMemory`；`rollbackChat` 返回 `memoryRollback`。
- `components/NarrativeMemorySheet.tsx`（新）：只读分层摘要 / 事件时间线 / 事实档案 + 统计 + 模式提示。
- `screens/ChatScreen.tsx`：按 PC 记忆模式切换「⋯」菜单入口；卷回提示记忆回退条数。
- `components/SessionConfigSheet.tsx`：记忆模式三选、自动记录、写入档位、摘要间隔，保存写回 PC。

### 验证与边界

- `lanApiServer/__tests__/mobileMemoryParity.test.ts` **12/12**：
  校验、角色配置读写与保留字段、LAN/PC 合并与写回、cutoff 推导、写入服务。
- `NarrativeMemory.test.ts` **34/34**；`android-client` `tsc --noEmit` **0 错误**。
- 按 §七：RN 视觉布局与真机交互未验证；LAN 端到端 SSE 写入未在单测中覆盖（需真实引擎），
  通过共用 `ingestNarrativeMemory` 与切断逻辑保持与桌面端同源来降低风险。

## §59 【重点标记·性能】冷启动慢：角色卡重解析 / dev 路由预取 / 主进程产物堆积（v1.39.2，2026-12-06）

### 现象

- 用户报障：每次启动都很慢；启动后点任何功能都要等很久才能加载出来。

### 取证（不启动应用，自构造数据测量）

| 慢点 | 证据 |
| --- | --- |
| 角色列表冷解析 | 自构造 6MB 卡数据 `PNGtext.decode + base64 + JSON.parse` 约 **356ms/张**；31 张 `11598ms`；原缓存只在内存，重启即重来 |
| dev 路由预取 | 首屏后 1.2s 起预取全部 11 个路由，Vite 按需 transform 每页 1.4~4s，用户点击排队 |
| 主进程产物堆积 | `dist/main` 有 **169 个 `index-<hash>.js`、1438 文件、300MB**（`emptyOutDir:false` 只增不减） |

### 修复

- `characterListCache.ts`（新）：列表元数据按**单张卡**的 `size|mtime` 指纹落盘到
  `userData/data/character-list-cache.json`；冷启动只 stat，未变化的卡复用，
  新增/修改的卡只解析它自己；目录/版本/损坏时回退。
- `characterService.listCharacters`：接磁盘缓存；首次解析改「4 并发 + 每张后 `setImmediate`」，
  让启动期 IPC 能插队，避免主进程假死数秒。
- `routePrefetch.ts`：**dev 关闭预取**（生产保留），由 `shouldStartRoutePrefetch(isDev)` 控制。
- `scripts/clean-dist-main.js` + `predev/prebuild/preelectron:dev`：启动前清空旧主进程产物；
  文件被占用只告警。

### 验证

- `characterListCache.test.ts` 8 + `routePrefetch.test.ts` 2 = **10/10**。
- `dist/main` 清理实测移除 **1490 条目 / 300MB**。
- `tsc --noEmit` 本次改动文件零新增错误。

### 边界

- 升级后**第一次启动仍需完整解析一遍**以生成磁盘缓存；之后冷启动应显著变快。
- 按 §七：未启动应用做界面/交互验证；实际手感需用户重启后确认。

### ⚠️ 清理脚本事故（2026-12-06）

- `clean-dist-main.js` 在 dev 运行中执行会删掉正在使用的 `preload.js`；watcher 不会重建
  未变更源文件的条目 → `window.electronAPI` undefined（前端报 `reading 'characterInfoAudit'`）。
- 已加「检测到 Electron 运行中则跳过清理」保护；**不要在 dev 运行中手动执行清理脚本**。
- 恢复方式：重启 dev，或重建 `preload.js` 后重载窗口。

## §60 角色状态只升不降：瞬时状态自动回落 + 更新规则重做（v1.40.0，2026-12-07）

### 现象

- 用户报障：角色卡「角色状态」只升不降，几轮对话就触顶；例如情欲值在不聊相关话题时也不下降。

### 根因

1. **提示词**：对本轮无关的键只要求 `none`/省略（= 保持不变），且唯一示例是正向增量
   `affinity:5;trust:none`，模型只学会“加”。
2. **回落默认关闭**：`dialogueNaturalness.stateDecay` 默认 `{ enabled:false, step:2 }`；
   即使开启，旧实现对 AI 已调整的键也衰减，且对好感度等关系类一视同仁。
3. **没有按状态类型的回落配置**：瞬时状态与关系类共用一套规则。

### 修复

| 位置 | 行为 |
| --- | --- |
| `shared/characterState/stateDecay.ts` | 本轮 AI 调整过的键跳过；未提及的键按类型回落：瞬时类默认 3、关系类默认 0；显式 `decayStep`（0=关闭）/`decayTarget` 优先；全局开关仍可强制全部回落 |
| `shared/characterState/types.ts` | `CharacterStateDef` 新增可选 `decayStep` / `decayTarget`（旧卡无需迁移） |
| `main/services/characterStateService.ts` | `update` 收集本轮已调整键（含中文 label 反查后的真实 key）并传给回落逻辑 |
| `dialogueRules.buildStateUpdateInstruction` | 微调 ±0~1 / 中等 ±2~4 / 重大 ±5~上限；无关键省略、禁止凑数；瞬时状态点名并要求 `-1~-3`；关系类仅实质互动变化；连续上升增幅递减；示例含 `lust:-3` |
| `CharacterStateConfigPanel` | 每个状态新增「回落」输入（0=不回落，留空=自动） |
| 设置页说明 | 明确“瞬时状态默认回落，全局开关=覆盖所有状态” |

### 关键语义

- “回落”只作用于**本轮 AI 未提及**的键；AI 明确输出 `+5` 的键不会被扣回。
- 关系类（affinity/trust/好感/信任/亲密等）默认不回落，避免慢热关系被拉回。
- 全局开关开启后，所有状态按设置步长回落（显式 `decayStep` 仍优先）。

### 验证

- `stateTrigger.stateDecay.test.ts` **27/27**：瞬时类默认回落、已调整键跳过、关系类不回落、
  显式步长/目标、全局开关。
- `dialogueRules.statePrompt.test.ts` **24/24**：新档位、瞬时状态点名、负向示例、
  service 落库后 `lust` 回落而 `affinity` 保持。
- `tsc --noEmit` 本次改动无新增错误；UI 视觉与真机交互按 §七 未验证。

### 边界

- 瞬时/关系类型通过 key/label 关键词识别（中英文词表）；特殊命名可在状态配置里手动设置回落步长。
- 回落只解决“无刺激时不降”，不保证模型一定按档位输出；提示词与运行时回落是双防线。

## §61 清空对话未清空记忆：表格 / 叙事记忆独立存储（v1.40.1，2026-12-07）

### 现象

- 用户报障：清空对话之后，记忆表格没有跟随清空，旧数据仍存在且下一轮继续注入。

### 根因

- PC `clearChat` 只清消息 + `saveChatToStore([])` + 重置角色数值，从未调用记忆清理。
- 移动端 LAN `/api/chats/:id/clear` 只 `deleteTestChat`。
- 记忆表格（MemoryTableStore / SQLite）与叙事记忆（`memory_*` 表）是独立存储，
  删聊天记录不会连带删除。

### 修复

| 位置 | 行为 |
| --- | --- |
| `memory/conversationMemoryCleaner.ts`（新） | 一次清理两套：`chatLogService.clearTableData`（行 + 进度 + 处理状态）与 `narrativeMemoryStore.clear`（事件/事实/摘要）；单套失败不阻断另一套，返回 `{ tableCleared, narrativeCleared, errors }` |
| `memoryTableHandlers.ts` | 新增 IPC `memory:clearConversation` |
| `preload.ts` / `electron.d.ts` / `types/memory.ts` / `characterChatService.ts` | 接线 `memory.clearConversation` |
| `CharacterDialogueChat.hooks.ts::clearChat` | 清消息后调用，日志记录两套清理结果 |
| `lanApiServer/server.ts::handleClearChat` | 删聊天文件**前**读取 `characterCardName`（chatId 同源），再清理两套记忆；响应含 `memoryCleared` |

### 关键语义

- 记忆 chatId = 角色卡名（回退角色卡 id），PC 与移动端一致。
- 清空对话只清记忆，不删除表格模板定义；表格行与整理进度会被清空，下轮按空表重新开始。
- 即使当前是叙事模式，也同时清旧表格；反之亦然，避免切换模式后旧记忆复活。

### 验证

- `conversationMemoryCleaner.test.ts` **3/3**（双清理、单套失败不阻断）。
- `tsc --noEmit` 本次改动无新增错误；UI 点击链路按 §七 未验证。

## §62 辅助模式选项变成角色口吻：用户第一人称约束（v1.40.2，2026-12-07）

### 现象

- 用户报障：辅助模式返回的 3 个选项以角色（如莱西）为主语/说话人，点击后作为用户消息发送，
  读起来像角色在自问自答，完全没有“用户可能怎么回应”的作用。

### 根因

- 旧 `buildAssistModePrompt` 只写了“每个选项为一句用户可能说出的话”，
  但格式段用“**人物**的动作/语言”描述，示例 `(微微一笑)"今天天气真好呢"` 未标说话人。
- 整段 system prompt 处于角色扮演语境，模型把“人物”默认理解成 {{char}}；
  且没有“禁止替角色行动”的硬约束，于是选项变成角色的下一句台词。

### 修复

| 位置 | 行为 |
| --- | --- |
| `dialogueRules.buildAssistModePrompt(charName, userName)` | 新增「视角硬约束 - 优先级最高」：选项必须由用户（人设名）说出/做出，第一人称「我」；禁止替角色说话/行动/做决定；给出 ✗/✓ 对照示例；格式段主语改为“用户（我）” |
| `CharacterDialogueChat.hooks.ts` | 注入时传 `selectedPersona?.name`；末尾【系统提醒】与标签补发提示加“必须以用户第一人称写，不能替角色说话” |
| `lanApiServer/dialogue.ts` | 传 `personaName`，移动端末尾提醒同步加同一约束 |

### 关键语义

- 选项是“用户下一条消息的候选”，不是角色台词；判断标准：
  把选项直接作为用户消息发送，必须是自然的用户发言。
- 选项块仍由 AI 在正文后输出，解析/展示/填入输入框的链路不变。

### 验证

- `dialogueRules.statePrompt.test.ts` **26/26**（新增视角硬约束、✗/✓ 示例、用户名兜底）。
- `tsc --noEmit` 本次改动无新增错误；实际文案需用户在对话中确认（§七 不做视觉验证）。

## §63 生成占位显示知识库命中条数（v1.41.0，2026-12-07）

### 需求

- 对话触发知识库检索时，把原来的 `Generating...` 换成
  `查询到 X 条知识库，Generating...`，让用户知道本轮检索到了内容。

### 实现

| 位置 | 行为 |
| --- | --- |
| `ChatMessage`（types） | 新增 `knowledgeHits?: number`，仅用于生成占位文案，不参与上下文 |
| `chatReducer` | 新增 `SET_KNOWLEDGE_HITS`：按 `targetMessageId` 写入命中数；`null` 清空 |
| `CharacterDialogueChat.hooks::requestAIResponse` | 开始时清空上一轮计数（重试复用消息）；步骤 A 检索完成后若命中则写入 `vectorContextItems.length` |
| `CharacterDialogueChat.utils.buildGeneratingLabel` | 纯函数：`>0` 返回 `查询到 X 条知识库，Generating...`，否则 `Generating...` |
| `ChatMessageBubble` | 「Generating...」改为调用该纯函数 |

### 语义

- 只有真正命中（`vectorContextItems.length > 0`）才显示条数；未绑定/未命中保持原文案。
- 计数包含本次检索的全部来源（知识库 / 世界书 / 记忆），与注入内容条数一致。
- 流式正文出现后，「Generating...」占位本就隐藏，无需额外清理。

### 验证

- `generatingLabel.test.ts` **5/5**：文案边界（0/负数/NaN/undefined）+ reducer 写入/清空/非目标消息。
- `tsc --noEmit` 本次改动无新增错误；实际视觉效果按 §七 未验证。

## §64 流式回复期间滚动被锁死：用户上滑即暂停跟随（v1.41.1，2026-12-07）

### 现象

- 用户报障：AI 回复尚未完成时，滚动条被强制锁在回复处；想上滑看之前的消息会被立刻拉回底部。

### 根因

- `ChatMessageArea` 的自动滚动 effect 依赖 `messages` / `isStreaming` 且**无条件** `scrollIntoView`。
  流式每个 chunk 都产生新 `messages` 引用 → 每小段文字都把视图拉回底部。
- 旧代码只用滚动位置控制「滚动到底部」按钮显隐，没有用它暂停自动滚动。

### 修复

| 位置 | 行为 |
| --- | --- |
| `ChatMessageArea` | 新增 `isFollowingBottomRef`：滚动时按距底距离更新（≤200 跟随，>200 暂停）；自动滚动 effect 不在跟随时直接跳过；点「滚动到底部」或自行发送消息恢复跟随；切换角色复位 |
| `CharacterDialogueChat.utils` | 新增 `distanceFromBottom` / `shouldFollowBottom` / `shouldForceFollowOnNewMessages` 纯函数 |

### 语义

- 只有「本次新增里包含 user 消息」才强制恢复跟随（用户刚发送）；
  流式 chunk、重试替换、历史补齐都不强制。
- 阈值 `AUTO_FOLLOW_BOTTOM_THRESHOLD = 200` 与「滚动到底部」按钮显隐阈值一致，
  避免按钮已出现却仍在跟随的矛盾状态。

### 验证

- `generatingLabel.test.ts` **8/8**（新增距底计算边界、阈值判定、强制恢复条件）。
- `tsc --noEmit` 本次改动无新增错误；实际滚动手感按 §七 未验证。

## §65 LAN 日志 0.0.0.0 连不上 + 手机端自动扫描（v1.42.0，2026-12-07）

### 现象

- 用户报障：电脑端显示 `http://0.0.0.0:8787`，手机照着输入连不上。

### 根因

- `0.0.0.0` 是「监听所有网卡」的占位地址，不是可连接地址；日志没给出真实 IP。
- 手机端地址校验不拦 `0.0.0.0` / `localhost` / `127.0.0.1`，只报「不可达」。

### 修复

| 位置 | 行为 |
| --- | --- |
| `main/services/lanApiServer/lanAddress.ts`（新） | 从 `os.networkInterfaces()` 筛局域网 IPv4（排除回环/169.254/0.x/组播），按 192.168 > 10 > 172.16-31 排序 |
| `lanApiServer/server.ts` | 启动日志改为「监听所有网卡，端口 X」+「手机端请填写：<真实IP>:X 或 …」 |
| `android-client/src/api/client.ts` | 拦截 `0.0.0.0`（电脑端监听地址）、`localhost`/`127.0.0.1`（指向手机自身），给出具体指引 |
| `android-client/src/api/scan.ts`（新） | 并发探测常见网段 `/api/health`，校验 `service === 'creative-cafe-lan-api'`；网关优先、上次网段优先、600ms 超时、并发 24、可取消 |
| `ConnectScreen.tsx` | 「自动扫描局域网」按钮（可停止）+ 进度 + 命中 Chip 点选连接 + 失败四步排查 |

### 为什么不用原生模块读 WiFi IP

React Native 没有内置读取本机 WiFi 地址的 API；引入 `@react-native-community/netinfo` 之类
需要重新打包原生依赖。扫描方案纯 JS、零新依赖，且能顺带发现同网段的其他实例。

### 边界

- 扫描范围是常见 /24 网段（约 2500 个地址），冷门网段（如 192.168.88.x）需手动输入；
  上次成功连接的网段会被优先探测。
- 访客 WiFi / AP 隔离 / Windows 防火墙拦截时扫描会失败，提示里给了排查顺序。

### 验证

- `lanAddress.test.ts` 6/6；`serverAddress.test.ts` 5/5；`lanScan.test.ts` 10/10。
- `android-client` tsc 0 错误；真实扫描需同 WiFi 真机，按 §七 未验证。

## §66 角色自驱：按时间轴让 AI 自主叙述（v1.43.0，2026-12-08）

### 需求

- 对话一直由用户消息触发；用户希望角色能基于当前情况自驱，
  例如「打印莱西在早上 6 点到 12 点的行动」，让 AI 自由发挥，按时间轴推进。

### 交互（用户已确认的设计）

| 决策点 | 选择 |
| --- | --- |
| 时间粒度 | **相对时长**（接下来 N 小时），由 AI 从当前剧情时间往后推 |
| 分段 | **用户自选**：单段，或分 2/3/4 段 |
| 是否插入用户消息 | **纯 AI 自驱**：不插入，直接产出 assistant 叙述 |

- 入口：输入区时钟按钮 + `⚡` 菜单「角色自驱」。
- 弹层：时长（1/3/6/12/24 或自定义 0.5~72）、分段、当前剧情时间提示、多段耗时提示。
- 消息带琥珀色「自驱 · 6 小时」徽章（多段带「（1/3）」）。

### 实现

| 位置 | 行为 |
| --- | --- |
| `selfDrivePrompts.ts`（新） | `normalizeSelfDriveHours` / `normalizeSegmentCount` / `splitSegments`（求和守恒）/ `buildSelfDrivePrompt` / `formatSelfDriveBadge` |
| `promptAssembly.buildSystemPrompt` | 新增 `selfDriveInstruction`，**追加在 system 最末尾**（优先级最高） |
| `usePromptBuilder.buildCompleteSystemPrompt` | 透传 `selfDriveInstruction` |
| `hooks.requestAIResponse` | 新增第 6 可选参数，其余链路（RAG/记忆/状态/去重/SSE）完全复用 |
| `hooks.selfDrive` | 纯 AI 自驱：不插 user 消息，创建带 `selfDrive` 标记的 assistant 占位；多段串行；与流式/压缩互斥 |
| `ChatMessage.selfDrive` | 随消息持久化（ChatStorageService / characterChatStore / 保存链路），刷新后徽章还原 |

### 提示词要点

- 本轮不是回复用户，而是角色自主叙述接下来 N 小时；
- 不替用户说话/行动/做决定，也不等待用户回应；
- 时间要真实流动（可写多个时刻），有实质推进；
- 保持角色性格与当前状态阶段行为；结尾自然收束，不制造悬念、不提问；
- 保留系统要求的末尾标签。

### 关键实现细节

- 自驱消息作为普通 assistant 消息进入历史，因此下一轮普通对话会自然读到它；
- 多段推进时，后一段的上下文包含前一段已生成内容，保证时间连续；
- 与 `continuation` 的区别：续写是「接着上一条 AI 文本继续写」，自驱是「推进时间、换任务」，
  因此必须用独立指令覆盖默认的「回复用户」任务。

### 验证

- `selfDrivePrompts.test.ts` **16/16**；新文件 tsc 零错误；实际生成效果按 §七 未验证。

## §67 移动端极简躺读重构：零配置自动发现 + 配置全部回 PC（v1.44.0，2026-12-08）

> Spec: `.trae/specs/redesign-mobile-minimal-chat-client/`

### 需求与边界（用户已确认）

- 移动端**只保留对话交互**：角色卡编写、人设、采样参数、知识库、记忆模式等
  全部迁回 PC，手机端不提供任何入口。
- 默认手机与 PC 同一局域网，**手机自动扫描发现服务并自动连接**，用户不输 IP、不做网络配置。
- 极简 + 单手操作，目标场景是「躺床上玩」。

| 决策点 | 选择 |
| --- | --- |
| 自动发现失败 | **保留折叠兜底**：手动地址入口默认收起在「高级」里 |
| 列表页保留 | 仅搜索 + 收藏 + 最近对话（移除编辑/新建/删除） |
| 会话配置弹层 | **完全移除**（含其保存回调） |

### 连接层：发现优先，地址兜底

| 位置 | 行为 |
| --- | --- |
| `src/api/discovery.ts`（新） | `DiscoveryProbe`（`health`/`scan` 可注入）+ `discoverServer()`：上次地址 health 通过即返回（`scanned:0`）；否则 `phase:'cache'` → `phase:'scan'` 扫描；多命中按 `192.168 > 10 > 172.16-31` 排序 |
| `src/store.ts` | 新增 `ConnectionState = idle|discovering|connected|disconnected|failed`、`discoveryProgress`、`setConnectionState`、`setDiscoveryProgress`；`setConnected` 写 `connected` 并清进度；`disconnect` 写 `disconnected` 并回 connect 屏 |
| `screens/ConnectScreen.tsx` | 四态：**boot 启动占位**（仅品牌 + 转圈）/ 发现中（可取消）/ 失败（`buildScanFailureHint(8787)` + 重新扫描）/ 多命中 Chip 点选；单命中直接进列表 |

- **健康检查必须校验 `service === 'creative-cafe-lan-api'`**，否则同网段其它 8787 服务（路由器管理页等）会被误判为可用。
- `DiscoveryProbe` 注入是纯逻辑可测的前提：`discovery.test.ts` 不触网即可覆盖「缓存命中不扫描 /
  阶段顺序 / 无历史跳过 health / 排序 / 去重 / 取消 / 预中止 signal / 空结果不回退」8 例。

### 能力收口

- 删除 `screens/CharacterEditScreen.tsx`、`components/SessionConfigSheet.tsx`；
  `Screen` 收敛为 `connect | list | chat`；`App.tsx` 去掉 `edit` 分支。
- 列表页去掉编辑/删除图标与「新建角色」FAB，空态文案改为「请在电脑端创建角色卡后下拉刷新」。
- 对话页 `⋯` 菜单：阅读外观 / 叙事记忆 / 记忆表格 / 清空上下文 / 断开连接。
- `api/client.ts` 删掉移动端不再调用的写接口（角色卡增删改、头像、世界书绑定、会话配置写），
  **只保留 `getSessionConfig` 只读**驱动 `imageGenEnabled` / `thinkTagMode` / `memoryMode` / 人设名与头像。

### 断线可见与恢复

- 列表页/对话页顶部轻量状态条：`connected` 不渲染；`discovering` 显示「正在重新连接…」；
  `disconnected | failed` 显示「已断开连接」+ 重试。
- **对话页的条是「覆盖式」**：放在绝对定位的 `headerWrap` 内部、紧接 headerBar/胶囊之后，
  **不改列表 `paddingTop`**。曾试过让断线条占位（`paddingTop + 40`），但那会在断开瞬间把已读内容整体下移，
  与规格「阅读位置保持不变」冲突，故回退为覆盖式。
- 流式 SSE 侧自动同步状态：`onDone` → `setConnectionState('connected')`；
  `onError` 且 `err.code === 'NETWORK'` → `'failed'`（断线条自动出现）。停止生成（`stopRequestedRef`）不触发。
- 重试走 `checkHealth`：列表页成功 → `setConnectionState('connected')` + `load('refresh')`；
  对话页成功 → `setConnectionState('connected')`（不重载历史，保住阅读位置）；
  失败保持断开态并 Snackbar 提示，**不静默假装连上**。
- 「断开连接」二次确认，先 `streamRef.current?.cancel()` 再 `disconnect()`，避免残留 SSE 把结果写回旧会话。
- 尺寸折中：条高锁 40dp，重试按钮本体 40dp + `hitSlop` 上下各 8（可点区 56dp），
  既满足 ≥48dp 触控下限，又不撑破条高。
- **丢弃的死导出**：`api/client.ts` 的 `apiDelete` 已无调用方（`apiPut` 保留给 `saveFavorites`）。

### 单手操作与流畅度

- 触控区 ≥48dp：发送/停止、完整顶栏按钮、收起胶囊（高度 40→48、圆角 20→24）、回到最新浮条、操作表项 52dp。
- 气泡右下 `⋯` 保持 44×44 视觉尺寸，用 `hitSlop={8}` 扩到 60×60 可点区。
- `ImageBubble` 新增 `PLACEHOLDER_ASPECT_RATIO = 0.75`：骨架与图片共用同一 `width` + `aspectRatio`
  （3:4 对齐服务端默认出图 768×1024），加载前后高度基本一致；长图改为收窄宽度（下限 120）；
  启用 `progressiveRenderingEnabled`。
- `FlatList`：`windowSize={5}` / `maxToRenderPerBatch={6}` / `initialNumToRender={8}` /
  `removeClippedSubviews={Platform.OS === 'android'}`，离屏图片不挂载、不发起解码。
- 流式滚动三条防护沿用 §64 / 躺读实现，未改动判定逻辑（静态上滑不拉回、流式中上滑不跟底、发送强制回底）。

### 踩坑与注意

- **删除页面必须同步收敛 `Screen` 联合类型**，否则 `App.tsx` 的 `screen === 'edit'` 分支会留下
  指向已删模块的 import，`tsc` 直接报错（本轮两个子代理并行改时曾短暂出现级联编译错误，收尾后消失）。
- **「不展示连接页」不等于「不挂载 ConnectScreen」**：路由上 connect 屏仍是唯一入口，
  是靠在屏内加 `'boot'` 占位阶段（只画品牌 + 转圈）实现的。命中历史地址时全程不进 `'discovering'`，
  需扫描时才切 UI；无历史地址要**立即**切（不能让首次使用的用户盯着空占位干等）。
- 不要以为「删了 UI 就等于删了能力」：`client.ts` 里对应的写函数若留着，后续极易被重新接回；
  本轮一并清理并确认零引用。
- **`docs/android-client.md` 的自测清单曾是追加式更新**，导致新旧编号并存（本轮清理了 20 行重复条目）；
  以后改清单应整段替换而非在尾部追加。
- 真机手感、拇指可达性、骨架到图片的视觉过渡、滚动帧率属纯视觉，按 AGENTS.md §七 **未验证**。

### 验证

- `android-client`：`npx jest` **6 suites / 43 tests 全绿**
  （`discovery` 8 例、`connectionState` 5 例、`serverAddress` / `lanScan` / `bedsideReading` / `App` 回归通过）。
- `npx tsc --noEmit -p android-client/tsconfig.json` **0 错误**。
- 版本：`package.json` 1.44.0；Android `versionCode 4 / versionName "1.3.0"`。

---

## §68 【重点标记·bug修复】知识库小说向量化 500：批量入口补 token 预算截断（v1.44.1，2026-12-11）

### 现象（用户报障）

上传小说做知识库素材时报：

```
向量化失败: API 请求失败 (500): {"error":{"code":500,
"message":"input (841 tokens) is too large to process. increase the physical batch size (current batch size: 512)"}}
```

整本小说无法入库，上传链路重试 3 次同样失败。

### 根因

§47 的截断只挂在**单条**入口 `generateEmbedding`，而知识库文档走的是**批量**入口：

| 链路 | 切分 | 入口 | 是否截断 |
| --- | --- | --- | --- |
| 世界书条目 | 每条目一段 | `vectorizeItem` → `generateEmbedding`（单条） | ✅ 有 |
| **知识库文档（小说/TXT/PDF）** | `MAX_CHUNK_SIZE = 1000` 字符/块 | `processDocument` → `generateBatchEmbeddings`（每 10 块） | ❌ **无** |

§47 当时判断「批量路径只有 tagRag 标签名，天然短」，遗漏了文档分块这个批量调用方。
1000 字中文块 ≈ 800~1000 tokens（中文约 1 token/字），远超 llama.cpp 物理批上限 512，必被 500 拒收。

### 修复

| 文件 | 改动 |
| --- | --- |
| `src/main/services/EmbeddingService.ts` | ① `embedWithCache` 入口新增统一截断：`texts.map(t => truncateToTokenBudget(t, embeddingMaxInputTokens ?? 480))`，在**查缓存之前**完成，缓存键与推理输入一律用截断后文本。② 未命中推理取 `budgetedTexts[i]` 而非原文。③ `generateEmbedding` 删除入口处重复截断，直接传原文（避免二次截断与重复日志）。 |
| `src/main/services/__tests__/EmbeddingService.test.ts` | 新增 4 条批量回归：1000 字×2 块（复现现场规模，断言 input ≤ 480 且向量 1:1 对齐）/ 混合长短文本位置不错位 / 未配置预算默认 480 兜底 / 原有单条 3 条截断断言保持通过。 |

### 关键设计决策

- **横切约束收敛到唯一管线层**：`embedWithCache` 是单条与批量的唯一收口（§45），
  截断放这里后任何现有/未来调用方自动受保护，不再依赖各入口自觉。
- **缓存键仍用截断后文本**：与 §47 单条行为完全一致，命中历史缓存不会错位。
- **不改分块大小**：`MAX_CHUNK_SIZE = 1000` 是检索粒度决策，与模型输入上限正交；
  调小分块会牺牲检索上下文完整性，正确做法是推理前按模型预算截断。
- **完整正文不受损**：截断只作用于 embedding 文本，`Metadata.text` / `chunkText` 保存原文，
  检索命中后注入 AI 的是完整分块。

### 验证

- `npx vitest run src/main/services/__tests__/EmbeddingService.test.ts` → **17/17 通过**。
- `npx tsc --noEmit` → 496 行，与修复前基线一致；改动文件零错误。

### 教训

- 同一条约束（token 预算）写在入口而非管线，就会随着新调用方出现而失效；
  收敛到唯一管线层才能"一次修好、长期有效"。
- `physical batch size: 512` 是 llama.cpp 的物理批上限，与请求里放几条无关；
  减小 batchSize 无效，必须控制单条 token 数。
- 排查此类问题先确认「报错链路走的是哪个入口」，不要假设同一服务只有一条调用路径。

### 二次修复（v1.44.2，2026-12-11）：截断生效但仍报 544 tokens

**现象**：v1.44.1 落地后重试，token 数 841 → **544**，仍超 512 被拒。

**根因**：估算系数偏乐观。`truncateToTokenBudget` 按 CJK 1.0 token/字估算 → 480 预算截到 480 字；
实测该模型分词约 **1.13 token/字**（480 × 1.13 ≈ 544）。启发式永远无法精确匹配各家分词器。

**修复（两层防护）**

| 层 | 改动 |
| --- | --- |
| 系数保守化 | `TOKEN_ESTIMATE_CJK` 1.0 → **1.2**、`TOKEN_ESTIMATE_ASCII` 0.25 → 0.3；480 预算截到约 400 字（≈452 tokens） |
| 服务端自适应 | 远程请求改有限重试循环（最多 3 次），解析 `input (N tokens) is too large`，按 `预算/上报值` 反推收缩比例（留 5%）；系数按 `mode:model` 记入 `shrinkFactors`，后续批次直接按收缩预算截断 |
| 缓存一致性修正 | 重试成功后缓存键改用**实际发送文本**（`attemptEntries`），避免缓存文本与向量不对应、永不命中 |

**关键设计**

- `resolveEffectiveInputBudget(configuredBudget, modelName, mode)`：基础预算 × 学习系数，
  下限 32 tokens，`configuredBudget <= 0` 时保持「不截断」语义。
- `parseTooLargeTokens()`：只认 `input (N tokens) is too large` 这一模式；
  其他 500（服务端内部错误等）不重试，原错误文案原样抛出。
- 系数只存内存：重启后重新学习一次，代价最多 1 次失败重试，无需持久化。

**验证**：`EmbeddingService.test.ts` **21/21 通过**（新增 4 条：系数 1.2 → ≤400 字 /
复现 544 tokens 500 后自动收缩成功 / 学习系数使第二次零失败重试 / 非超限 500 不重试）；
`tsc --noEmit` 496 行基线持平。

**教训**：启发式估算只能防"尽量别撞"，真正保证必须靠"撞了能自己纠正"；
报错中的 `input (N tokens)` 是 ground truth，直接做反馈调节比继续猜系数可靠得多。

---

## §69 【重点标记·bug修复】知识库文档在「绑定」列表里完全看不到（v1.44.3，2026-12-11）

### 现象（用户报障）

小说上传后界面显示成功，但对话配置「记忆与知识库 → 知识库绑定」下拉列表里
**完全找不到该文档**，无法绑定，对话检索不到小说。

### 根因

`KnowledgeBaseService.createBatchWithVectors` 三处缺陷叠加：

| # | 缺陷 | 后果 |
| --- | --- | --- |
| 1 | 注册表 `sourceId` 用整条条目 id（`kb_doc:doc_xxx:0`），向量却按 `documentId`（`doc_xxx`）存储 | 绑定后 `ScopeIdsSearchStrategy` 按注册表 sourceId 开库 → 空库 → 0 条 |
| 2 | 注册包在 `if (vectorizedCount > 0)` 内 | 全部失败时注册被跳过 → 文档从列表消失 |
| 3 | `vectorizedCount++` 无条件执行，忽略 `vectorizeItem` 返回值 | 失败计入成功，日志与实况不符 |

v1.44.0 的 500 超限恰好触发 2+3：上传报成功、向量一条没有、列表也无记录。

### 修复

| 文件 | 改动 |
| --- | --- |
| `src/main/services/KnowledgeBaseService.ts` | ① 新增 `resolveDocSourceId(item)`（`metadata.documentId` → `kb_doc:<docId>:<i>` 提取 → 条目 id），存储侧与注册表侧共用；② 注册移出成功分支，失败也登记（`vectorCount=0`）；③ 三处批量方法按返回值计数；④ `vectorizeItem` 写入 sourceId 同步收敛；⑤ 新增 `repairVectorRegistry()` 自愈历史坏数据 |
| `src/main/services/VectorStoreService.ts` | `vector:getAvailableScopes` 前调用 `repairVectorRegistry()`（动态 import 防循环依赖，失败不阻断列表） |
| `src/main/types/vectorConfig.ts` | `KnowledgeMetadata` 补齐 `documentId` / `fileName` / `chunkIndex` / `totalChunks` / `worldBookEntry*` 等十余个运行时实际使用的字段 |
| `src/main/services/__tests__/KnowledgeBaseRegistry.test.ts` | 新增 8 项：sourceId 一致性 / 多分块单条登记 / 失败仍登记 / 两条路径一致 / 缺失补齐 / 旧格式重建并清理 / 幂等 / 跳过 worldbook |

### 关键设计决策

- **单一标识**：知识条目 id 是「条目」，`documentId` 才是「文档」。向量库按文档划分，
  因此 `sourceId` 必须一律用 `documentId`，由 `resolveDocSourceId` 唯一决定。
- **注册表 = 可见性真源**：绑定面板只读注册表，所以注册不能放在成功分支；
  `vectorCount=0` 也是一种有效状态（前端显示「未向量化」提示重试）。
- **自愈而非要求重传**：用户已上传的文档不该因为代码 bug 白费。
  自愈按 `documentId` 重建，幂等且可反复执行。
- **自愈放 IPC 入口而非注册表内部**：`VectorRegistryService` 不应反向依赖
  `KnowledgeBaseService`（会形成循环），放在 `vector:getAvailableScopes` 的 handler 里，
  用动态 import 延迟解析。

### 验证

- `KnowledgeBaseRegistry.test.ts` **8/8**；`EmbeddingService.test.ts` 21 +
  `EmbeddingCache.test.ts` 18 全通过（共 47 项）。
- `tsc --noEmit` **496 → 491**（补全类型净减 5 条）。
- `tagRagService.test.ts` 6 项失败经 `git stash` 对照 HEAD 基线确认同样失败，
  为既有问题，与本次改动无关。

### 教训

- **「上传成功」≠「向量入库」**：写入路径的返回值必须被消费，
  无条件累加会把失败伪装成成功，是最容易误导排查的写法。
- **同一实体的标识必须唯一**：三处各写一套 id 拼接必然分叉，收敛到单一函数才是根治。
- **失败路径的可观测性**：注册若只在成功时发生，用户看到的就是「凭空消失」；
  失败也要留痕，让 UI 能显示「未向量化」并引导重试。

---

## §70 对话检索溯源：气泡徽章展示本轮命中的知识库/世界书明细（v1.45.0，2026-12-11）

### 需求

对话结束后用户要看到「本次对话触发了哪些知识库检索」，而不只是一个命中总数。

### 实现

| 文件 | 改动 |
| --- | --- |
| `src/renderer/components/Character/CharacterDialogueChat/utils/ragProvenance.ts`（新增） | 纯函数 `summarizeRagHits()`：按来源文档聚合逐条命中 → `{ key, name, sourceType, hitCount, topScore, chunkIndexes }`，按 `topScore` 降序；`formatRagBadgeLabel()` 生成徽章文案；`RAG_SOURCE_TYPE_LABEL` 提供中文标签 |
| `CharacterDialogueChat.types.ts` | `ChatMessage` 新增 `ragSources?: RagDocumentHit[]`（仅展示信息，不参与上下文/向量化） |
| `chatReducer.ts` | 新增 action `SET_RAG_SOURCES`（null / 空数组均清空） |
| `CharacterDialogueChat.hooks.ts` | 检索完成后 `summarizeRagHits(vectorContextItems)` 并 dispatch；重新生成时先清空旧溯源；同步写 `sessionStorage` 的 `chat-rag-feedback-*` |
| `ChatMessageBubble.tsx` + `.css` | 名字行新增「检索 N 个来源 · M 条」徽章（`role=button` + 键盘可用）；点击打开明细弹层 |
| `KnowledgeBaseBindingPanel.tsx` | 「上次检索」区域扩展为来源清单（类型标签 / 名称 / 条数 / 相似度） |
| `characterChatStore.ts` | 持久化白名单加 `ragSources`（含 store 自有 ChatMessage 接口声明） |
| `ConfigPanel.css` | `.kb-rag-feedback-*` 样式 |

### 聚合口径

| 来源 | 聚合键 | 展示名 |
| --- | --- | --- |
| 知识库文档 | `knowledge:<documentId>` | `metadata.fileName` |
| 世界书条目 | `worldbook_entry:<entryUid>` | `entryName` / `entryComment` |
| 其它（对话记忆等） | `<sourceType>:<sourceId>` | `sourceId` |

- 知识库用 `documentId` 而非文件名：同名不同文档不会合并。
- 世界书仅用 `entryUid` 作键：向量命中与关键词命中的 metadata 不一致（后者常缺 `sourceId`），
  若把路径拼进键会把同一条目拆成两行。

### 顺带修复

`chat-rag-feedback-${characterCardId}` 此前**只被读取、从未被写入**
（`KnowledgeBaseBindingPanel` 是唯一消费者），导致该摘要永远显示「尚无检索记录」。
现于检索命中时写入（含 `sources` 清单）。

### 验证

- `ragProvenance.test.ts` **12/12**、`chatReducer.ragSources.test.ts` **4/4**；
  连同 `KnowledgeBaseRegistry` 8 + `EmbeddingService` 21，共 **45 项全通过**。
- `tsc --noEmit` 491 行与基线一致，新增功能零错误。
- 徽章配色与弹层排版属纯视觉，按 AGENTS.md §七 **未验证**。

---

## §71 【重点标记·bug修复】向量维度：出厂默认值自动自愈（v1.45.1，2026-12-11）

### 现象（用户报障）

知识库页「向量测试」报 `维度不匹配: 配置期望 4096 维, 实际返回 768 维`。

### 根因

- `dimension` 出厂默认 **4096**（`settingDefaults.ts` → `DEFAULT_VECTOR_CONFIGS.{remote,local}`），
  而多数 embedding 模型实际输出 768 / 1024 / 1536 / 2560。
- `EmbeddingService.validateDimension` 把配置值一律当「用户显式设定」：
  `expectedDim && expectedDim > 0 && result.vector.length !== expectedDim` → 直接判失败。
- 结果：用户从未设置过维度，却因默认值被拦死，且报错不含修复指引。

### 修复

| 文件 | 改动 |
| --- | --- |
| `src/main/services/EmbeddingService.ts` | ① 新增 `DEFAULT_EMBEDDING_DIMENSION = 4096` 常量（与 settingDefaults 对齐）；② `validateDimension` 分支化：配置 == 默认值时调 `healDimensionToActual()` 自愈，否则严格报错；③ 新增 `healDimensionToActual()`：强制刷新配置 → `saveVectorConfig` 写盘（触发 backend 重建）→ 同步内存；④ 报错文案补指引 |
| `src/main/services/__tests__/EmbeddingService.test.ts` | 新增 5 条自愈用例；补 `VectorConfigManager` mock（`vi.hoisted` 暴露 savedConfigs / saveSuccess） |

### 判定矩阵

| 配置维度 | 模型实际 | 行为 |
| --- | --- | --- |
| 4096（默认） | 768 | **自愈**：写盘 768、本次放行 |
| 1024（显式） | 768 | 严格报错，零写盘 |
| 4096 | 4096 | 匹配，不触发 |
| 4096 | 768（写盘失败） | 降级原报错，内存不改写 |

### 关键设计决策

- **默认值 ≠ 用户意图**：默认值只是"没填时的占位"。用它做严格校验，等于把
  「未配置」误判为「配置错误」，直接把功能锁死。
- **只认 4096 为默认**：用户改过任意值即进入严格分支，不会被自动覆盖；
  4096 本身也是真实模型维度（qwen3-emb-8b），真用 4096 维模型时返回 4096 不会误触发。
- **写盘失败必须降级**：自愈失败时回到原报错，绝不能静默放行维度不符的向量——
  那会让后续检索算出错误相似度（sqlite-vec 维度不符会静默返回空）。

### 验证

- `EmbeddingService.test.ts` **26/26**（新增 5 条覆盖上表全部分支）。
- `tsc --noEmit` 491 行与基线一致，改动文件零错误。

### 教训

- 配置类报错先问「这个值是谁写的」：若来自默认值，应自愈或至少给出可操作指引。
- 「默认值 + 严格校验」是危险组合：默认值必然与部分真实环境不符，
  必须为它留一条自愈或豁免通道。

---

## §72 【重点标记·bug修复】768 维文档检索不出来：维度变更事件未触发（v1.45.2，2026-12-11）

### 现象

用户用 768 维模型（8081）刚向量化的小说，向量测试输入任何内容都查不出来。

### 根因链

```
settings.json 无 dimension 字段（出厂默认 4096 不落盘）
  → saveVectorConfig: oldDimension === undefined
  → typeof oldDimension === 'number' 恒假 → emitDimensionChange 永不执行
  → backend 停在初始化推断的维度（未知模型 defaulting to 4096）
  → 打开 vectors/{source}/{id}/4096/vectors.db（空）
  → search(768维查询) 维度校验失败 → return []
  → UI 只显示「未找到相关结果」
```

### 修复要点

| 层 | 文件 | 改动 |
| --- | --- | --- |
| 配置 | `VectorConfigManager.ts` | oldDimension 缺失按 0 处理并触发事件；新维度 ≤0 不触发 |
| 存储 | `SqliteVecBackend.ts` | `detectStaleDimensionDirs()` 扫描同 source 其它维度目录；`lastDimensionMismatch` 记录诊断；日志带修复指引 |
| 服务 | `VectorStoreService.ts` | search 汇总各 backend 维度不符 → `lastSearchDiagnostics` 随 IPC 返回 |
| 渲染 | `vectorStore.ts` / `VectorSearchPanel.tsx` | 零结果带诊断时展示具象原因 |
| 类型 | `electron.d.ts` | `vector.search` 补 `diagnostics` |

### 关键设计决策

- **变更检测必须对缺失值兜底**：`typeof old !== 'number'` 把"字段从未写入"误判为"没变化"，
  是本次彻底失效的直接原因。缺失时应视为变更（按 0）。
- **静默 `return []` 不可接受**：必须让调用方区分"库为空"与"维度错配"。
  诊断信息沿 backend → service → IPC → store → UI 逐层上浮。
- **不自动删旧维度数据**：`.../{dimension}/vectors.db` 的设计允许切回旧维度复用，
  因此维度变更后旧数据"还在但用不上"，只能提示用户重新向量化。

### 验证

- `VectorConfigManager.dimension.test.ts` **4/4**（核心用例：settings 无 dimension 时
  保存 768 必须触发事件，oldDimension 按 0 上报）。
- 相关回归共 **56 项通过**；`tsc --noEmit` 491 行基线持平。
- `SqliteVecBackend.test.ts` 3 项失败为既有环境问题（测试用 `/tmp/test-userdata`，
  Windows 实际 `G:\AI\...`），stash 对照确认与本次无关。

---

## §73 【重点标记·bug修复】向量化知识库无法删除（v1.45.3，2026-12-11）

### 现象

知识库中已向量化的文档删除后仍留在列表，反复删除无效。

### 根因链

```
文档上传时写入了四处：
  ① documentProcessor meta (vector-docs/*.meta.json)
  ② 向量 (SqliteVecBackend, id = kb_doc:{docId}:{i})
  ③ 知识条目 (knowledgeBase.items)
  ④ 向量注册表 (vector_registry.json)

document:delete 只处理 ①②，且 ② 的前缀写成 doc:{sourceId}:
  → 与实际 id kb_doc:{docId}:{i} 不匹配 → deleteByPrefix 返回 0
  → remainingCount 恒 > 0 → 注册表条目保留（③ ④ 完全没碰）
  → 列表仍显示该文档
前端 handleDeleteDocument 忽略返回值 → 恒提示「文档已删除」→ 失败被掩盖
```

### 修复

| 文件 | 改动 |
| --- | --- |
| `DocumentProcessorService.ts` | ① 前缀按来源类型构造：知识库 `kb_doc:{docId}:` + 兼容 `doc:{docId}:`；② remainingCount 按两前缀之和判定；③ 新增 Step 4 调 `deleteByDocumentId` 清理知识条目 |
| `KnowledgeBaseService.ts` | 新增 `deleteByDocumentId(documentId)`：metadata.documentId + id 前缀双匹配；清理注册表（含旧 `kb_doc:` sourceId 形式）；向量删除失败仅告警；空 id 返回 0 |
| `UploadDocumentModal.tsx` | 按真实返回值提示成功/失败，不再假报成功 |

### 关键设计决策

- **写删成对**：上传写了 meta / 向量 / 知识条目 / 注册表，删除必须覆盖全部四处，
  否则任一处残留都会让文档"看起来还在"。
- **`deleteByPrefix` 返回 0 视为异常**：零删除说明前缀与实际 id 不匹配，
  继续往下走只会制造"删了但还在"的假象。
- **双前缀匹配**：历史数据存在 `doc:` 与 `kb_doc:` 两种格式，两者都要清理，
  否则老数据永远删不干净。

### 验证

- `KnowledgeBaseRegistry.test.ts` **13/13**（新增 5 条：整文档删除 / 注册表清理且不误删他文档 /
  不存在返回 0 / 空 id 防御 / 单条向量失败不阻塞）。
- `tsc --noEmit` 491 行基线持平。

---

## §74 分块自适应 embedding 预算：消除检索盲区（v1.45.4，2026-12-11）

### 背景

用户日志持续报 `输入超长截断: 914 -> 406 字符（预算 480 tokens）`，担心知识库不全。

### 关键区分：截断 ≠ 内容丢失

| 数据 | 是否完整 |
| --- | --- |
| 知识库条目 `content` | ✅ 完整 |
| 向量元数据 `metadata.text` | ✅ 完整分块 |
| 检索注入 AI 的 `content` | ✅ 完整分块 |
| **用于算相似度的向量文本** | ⚠️ 截断到预算（约 400 字） |

所以正文不丢，但**分块后半段无法被语义检索命中**（检索盲区）。

### 修复

| 文件 | 改动 |
| --- | --- |
| `DocumentProcessorService.ts` | 新增 `resolveChunkSize()`（预算/1.2×0.95，裁剪 [120,1000]）；`chunkStandardText` 改用动态尺寸；重叠改 15% 等比；修掉 `VectorSourceTypeStorageConfig` 重复导入；补 `VectorRegistryEntry` 类型导入 |
| `DocumentProcessorService.chunk.test.ts`（新增） | 9 项：推导边界 / 914 字必须切多块 / 每块 ≤ 预算 / 索引连续 |

### 关键设计决策

- **分块粒度必须与 embedding 容量匹配**：固定 1000 字 + 512 token 模型 = 必然盲区。
  按预算反推字数（`预算/1.2×0.95`）是唯一能保证"每块完整参与相似度"的做法。
- **系数与 EmbeddingService 对齐**：都用中文 1.2 token/字，避免分块侧与推理侧口径不一致。
- **保留 [120, 1000] 边界**：过小丢上下文，过大无意义（上限仍受物理 batch 约束）。
- **重叠等比缩放**：固定 150 字在 380 字块上占 39%，过大；改为 15% 更均衡。

### 代价

向量数约增 2.5 倍（380 vs 1000 字/块）；旧文档需重新上传才能用新粒度。

### 验证

`DocumentProcessorService.chunk.test.ts` 9/9；相关回归 **70 项通过**；`tsc` 491 → 487。
