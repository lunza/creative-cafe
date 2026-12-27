# 项目交接记忆（HANDOVER）

> **用途**：让新的 AI 会话（DSH / 任何编辑器）在不读 Trae 加密对话库的前提下，快速接手本项目。
> **生成时间**：2026-10-23
> **生成方式**：从项目自身沉淀重建（git 历史 / CHANGELOG / CODE_WIKI / 技术文档 / LEARNINGS / .trae 规格文档 / 工作区状态）。
> 这不是完整对话记录的回放，而是**当前事实状态 + 决策依据 + 踩坑清单**的提炼。

---

## 〇、接手须知（最先读这段）

1. **本文件与 `AGENTS.md` 互补**：`AGENTS.md` 是不可违背的**规则**；本文件是**现状快照与上下文**。规则优先。
2. **Trae 对话：主库读不了，但用户侧的话已恢复**（[2026-10-23] 更正）：
   - `%APPDATA%\Trae CN\ModularData\ai-agent\database.db`（2.92 GiB）**确实整体加密**（实测熵 7.959 bits/byte、无 SQLite 文件头），**AI 回复正文无法读取**。
   - **但用户输入历史有明文副本**：已从 `WorkspaceStorage/<本项目哈希>/state.vscdb` 恢复 **100 条用户原话**（2026-10-17~10-23）与 2 条草稿全文，见 **`.dsh/TRAE_CONVERSATION_HISTORY.md`**。
   - 因此：**"用户想要什么"有据可查；"助手怎么实现的"才依赖代码/git/文档**。仍严禁凭记忆推断实现细节。
3. **本项目历史教训的核心是"别信推断"**：CHANGELOG 里反复出现的结论是——静态看代码说改好了，运行时不生效。**必须拿运行时证据**（日志行 / 截图 / 测试输出 / 接口响应）。
4. **接手前先跑一次基线**（见 §八），不要凭本文件的描述直接改代码。

---

## 一、项目是什么

| 项 | 值 |
|---|---|
| 名称 | 创想咖啡厅 Creative Café（`creative-cafe`） |
| 定位 | AI 驱动的 SillyTavern 创意工坊（Electron 桌面应用 + Android 客户端） |
| 路径 | `G:\AI\creative-cafe` |
| 当前版本 | **2.12.2**（真源：`package.json` `version`）— **[2026-12-27] 【重点修复】启动期旧文件迁移误删多会话聊天记录（`isCurrentChatFileName` 不识 `_<sid>` 后缀 + 目标不存在时误 unlink），修复后会话文件启动不再被删；同日 v2.12.1 修复 STATE_UPDATE 理由含逗号导致整条解析失败，v2.12.0 落地「气泡展示本轮数值变更（变更值 + 理由）」（`stateChanges.ts` 差分、`CharacterStateService.update` 返回 `changes`、`ChatMessage.stateChanges` 持久化、PC/移动端气泡 + LAN done 下发）。上一版 2.11.0 移动端多会话，2.10.0 桌面端多会话；安卓 1.10.0 / versionCode 14（APK 已重建，v2.12.x 无需重装）；真机界面未验证** |
| 主要功能域 | 写作模式 2.0（分片流水线/章节版本）、对话模式（角色对话/表情立绘/图片生成/RAG/去AI味）、智能体中心、提示词管理、局域网 API（8787）、漫画解析、安卓客户端 |
| 仓库 | git，99 次提交，作者 `a1299021@163.com`（唯一开发者） |

### 技术栈

- **桌面**：Electron 33 + React 18 + TypeScript 5 + antd 6 + Zustand 5 + Vite 5
- **存储**：better-sqlite3 11 + sqlite-vec（向量检索）
- **编辑器**：Milkdown 7（Crepe）
- **AI**：ai / @ai-sdk/openai（v6）、gpt-tokenizer、@xenova/transformers
- **移动端**：React Native（`android-client/`，Paper UI，Jest）
- **测试**：2026-12-16 起仓库不保留任何单元测试/调试文件（见 AGENTS.md §七最新指令），
  验证手段为 `tsc --noEmit`（基线 382）+ 构建检查 + 静态审查 + 受控接口调用

### 目录骨架

```
src/
  main/        主进程
    services/  agent / ai / character / lanApiServer / manga / memory / vector / webSearchProviders / writing
  renderer/    渲染层（React）
  shared/      共享类型与常量
  test/
android-client/  安卓客户端（RN）
appData/         运行时数据（settings.json 等）
docs/            8 份文档（技术文档.md 为技术真源；FIX_RECORDS / user-manual / android-client 等，标签库 CSV 为非文档数据）
.learnings/      LEARNINGS.md（24 条经验）
.trae/           Trae 时代的规格与文档（specs / documents / debug-sections）
```

规模：`src` 701 个文件约 9.0 MB；`android-client` 25 个文件约 0.3 MB。

---

## 二、当前真实状态（最重要）

### 2.1 版本与提交状态

- `package.json` 已是 **1.12.0**，CHANGELOG 已写到 `[v1.12.0]`（下面这段是交接时的历史状态，保留以便追溯）。
- **但最后一次 commit 停在 `e5e08d5`（版本 1.1.0）**，`v1.2.0` 和 `v1.2.1` 的成果**全部还在工作区，尚未提交**。
- **[2026-10-23] 更正**：`origin/main` 与本地 `main` **完全同步**（`git rev-list --left-right --count origin/main...main` 输出 `0 0`）。即**已提交的部分都已推送**，滞留在远端的不是提交，而是上述**未提交的工作区改动**。
- **26 个未提交改动**（截至交接时的代码改动数；`git status` 会额外显示本文件 `.dsh/HANDOVER.md`，属交接产物，不计入）：

  | 类型 | 内容 |
  |---|---|
  | 已修改 | `AGENTS.md`、`CHANGELOG.md`、`package.json`、`docs/FIX_RECORDS.md`、`docs/android-client.md`、`android-client/` 7 个既有文件、`src/main/services/lanApiServer/{dialogue,server}.ts` |
  | 新增 | `android-client/src/components/{MessageActionSheet,ReadingSettingsSheet,RichMessageText}.tsx`、`android-client/src/{readingSettings,readingStore,readingTheme,recentChatsStore}.ts`、`android-client/src/utils/`、`android-client/__tests__/bedsideReading.test.ts`、`android-client/jest.setup.js`、`update.bat` |

> **接手第一件事**：这些是 v1.2.0/v1.2.1 的完整成果，**先评估并提交**，否则后续改动会与未提交内容混在一起，回滚困难。

### 2.2 最近在做什么（时间线倒序）

**[2026-12-27] v2.12.2 — 【重点修复】启动迁移误删多会话聊天记录（详见 FIX_RECORDS §7.170）**
- 现象：移动端切换会话 / 返回列表再进入反复要求「选择开局人设」，实为会话历史被启动迁移删除。
- 根因 1：`ChatStorageService.isCurrentChatFileName` 只认 `cf_<hash>.json`，不认 `cf_<hash>_<sid>.json`
  → 每次启动把会话文件当旧文件删除（或 rename 覆盖默认会话）。
- 根因 2：迁移分支在「目标不存在」时走 else `unlink(旧文件)`，注释却写「直接迁移」→ 旧聊天直接丢。
- 修复：`chatIdentity.isCurrentChatFileName` 支持 `_<sid>` 后缀并被 ChatStorageService 复用；迁移对非默认会话文件直接跳过；
  目标不存在时改为 `rename` 保留数据。
- 桌面 2.12.2；安卓 APK 无需重装；已删除的会话文件不可恢复（索引里的空会话可手动删除重建）。
- 验证：tsc 293、build EXIT=0、临时脚本 9 项断言全过（含会话文件迁移后仍可读回）。

**[2026-12-27] v2.12.1 — 【重点修复】理由含逗号导致 STATE_UPDATE 整条解析失败（详见 FIX_RECORDS §7.169）**
- 用户实测「移动端看不到数值变更」，实为 v2.12.0 引入的回归：`parseStateUpdateBody` 先按 `; , ， ；` 整体切分，
  理由里的中文逗号会把一条记录切成两半 → 0 增量 → 数值不更新、气泡无记录（PC 同样受影响）。
- 修复：改为括号深度感知扫描（括号内分隔符保留）；PC / LAN 在「标签匹配但 0 增量」时输出警告。
- 桌面 2.12.1；安卓 APK 无需重装（解析在主进程）。
- 验证：tsc 293、build EXIT=0、临时脚本 6 项断言全过（中文逗号/分号、英文、旧格式、多行、none、整段剥离）。

**[2026-12-27] v2.12.0 — 对话气泡展示本轮数值变更（变更值 + 理由）（详见 FIX_RECORDS §7.168）**
- 协议：STATE_UPDATE 支持键后括号理由 `affinity:2(你主动关心我)`；`stateTagParser` 兼容中英文括号与旧格式。
- 记录：新增 `shared/characterState/stateChanges.ts::buildStateChangeRecords`（前后快照差分 + 理由，自然回落标「自然回落」，0 变化不记录）；`CharacterStateService.update` 返回 `previousValues` / `changes`。
- 落库：`ChatMessage.stateChanges` 全链路透传（ChatStorageService / characterChatStore / hooks 保存白名单）。
- PC：`ChatMessageBubble` 正文下方「本轮数值」块（状态 + 带符号变更值 + 理由，悬停旧值→新值）。
- 移动端：`ChatMessage.stateChanges` + ChatScreen 气泡块；LAN 三条落库路径写入并在 SSE `done` 附带（实时无需刷新）。
- 提示词：`buildStateUpdateInstruction` 新增【变更理由（必填）】；PC 补发/末尾提醒、LAN 提醒、记忆协议示例同步。
- 版本：桌面 2.12.0；安卓 1.10.0 / versionCode 14，APK 已重建（61,552,113 bytes，aapt2 抽验 14/1.10.0）。
- 验证：主工程 tsc 293（零新增）、android tsc 0、vite build 通过、临时脚本 9 项断言全过；真机界面未验证。

**[2026-12-27] v2.11.0 — 移动端对话多会话 + LAN 聊天记录跟随活动会话（详见 FIX_RECORDS §7.167）**
- 根因：LAN 侧聊天记录读写仍是默认会话硬编码，而状态/记忆已按活动会话隔离 → 手机切会话「状态变了消息没变」。
- 新增 `lanApiServer/activeSessionChat.ts`（getActiveTestChat / saveActiveTestChat + 同步索引消息数与摘要），替换 LAN 全部 18 处聊天记录读写点。
- 新增 LAN 路由 `GET|POST /api/chats/:id/sessions`、`POST .../sessions/:sid/activate|rename`、`DELETE .../sessions/:sid`（默认会话 400，级联清聊天/状态/版本/记忆）。
- 移动端 `api/client.ts` 五接口 + `components/SessionSheet.tsx`；`ChatScreen` 菜单首位「对话会话」，切换/新建后重载历史（空会话进首轮人设初始化）。
- 版本：桌面 2.11.0；安卓 1.9.0 / versionCode 13，APK 已重建（`android-client/apk/creative-cafe-release.apk` 61,550,873 bytes，aapt2 抽验通过）。
- 验证：主工程 tsc 293（零新增）、android tsc 0、vite build 通过、临时脚本 15 项断言全过；**真机交互未验证（`adb devices` 无设备）**。

**[2026-12-27] v2.10.0 — 对话模式支持多会话保存与切换（详见 FIX_RECORDS §7.166）**
- 会话 = chatId 后缀：`deriveSessionChatId` / `deriveSessionChatFileKey`，默认会话沿用旧 chatId/文件名（零迁移），其余追加 `_<sessionId>`；状态/记忆/版本/向量天然隔离。
- 主进程 `dialogueSessionService.ts`（索引按角色卡 id，`data/memories/dialogue-sessions/cs_<hash>.json`）：list/create/activate/rename/remove/touch/getActiveChatId。
- `ChatStorageService` 全链路会话化；**关键修复**：保存清理范围收紧到同会话，避免误删其他会话。
- IPC `dialogueSession:*` + `characterChat:*` 会话参数；删除级联清理聊天、状态与版本、叙事记忆。
- 渲染层 `dialogueSessionStore` + hook 四个操作 + 顶栏「会话」弹窗；切换时先落盘再按新 chatId 重载，StatePanel 跟随重载；LAN 全链路跟随活动会话。
- 验证：tsc 293（比基线少 1）、build 通过、临时服务调用 12 项断言全过。

**[2026-12-27] v2.9.0 — 数值体系系统性重构：阶段瓶颈 + 死代码清理 + 阶段计算统一（详见 FIX_RECORDS §7.165）**
- 新增 `stageGate.ts`：`resolveStageGate`（缺省阶段宽度一半=5，0 关闭）+ `gateStageChange`（跨 n 阶需 n×gate；不足停在阶段边界内侧；升/降同一规则）。
- `characterStateService.update` 在 `clampDeltaForDef` 后统一过瓶颈；`applyStateDecay` 同样受约束，未破门量写 `RuntimeState.pressures` 下轮续算（避免瞬时状态卡死）。
- 新增 `CharacterStateDef.stageGate` + 面板「瓶颈」输入；提示词新增【阶段瓶颈】段并移除「日常寒暄最多 +1」。
- 删除死代码：`stateTrigger.ts`、`CharacterStateDef.worldBookPaths`、`TurnContextContext.triggeredWorldbookPrompt` 及 compilePrompt section、hooks 三处接线、`aiInitialValues.parseInitialValues`。
- 统一：`modeProfile`/`infoBroker` 委托 `stageCalc.getScale/stageIndex`；`defaultsFrom` 复用 `defaultValuesFrom`。
- 验证：tsc 294 零新增；vite build 通过；临时目录纯函数调用 16 项断言全过。

**[2026-12-24] v2.8.9 — 增减条件改为「共性判据」口径（详见 FIX_RECORDS §7.164）**
- `dialogueRules.ts::buildStateUpdateInstruction`：增减条件/条件变更注入文案改为归纳「一类行为/处境/意图」，例子只是典型示例、不是必须逐字命中的清单；同类情形即使情节不同也调整；无实质关联不得凭空增减。
- `aiAdjustRules.ts`：两个生成提示词加核心要求（必须共性判据、非剧情清单，可括号补例子，禁止只列事件/绑定一次性剧情）；示例句式改「凡属……之类的情形增加（如……）」；变体触发条件写阈值区间或处境/心态质变。
- 面板 `CharacterStateConfigPanel` 标题/占位符/Tooltip/顶部说明同步；验证 tsc 294 零新增、vite build 通过、临时目录纯函数调用 9 项断言全过。

**[2026-12-24] v2.8.8 — 增减条件新增「条件变更」（阈值/变故后规则变化甚至反转）（详见 FIX_RECORDS §7.163）**
- `CharacterStateDef.adjustRuleVariants?: Array<{condition, rule}>`；`buildStateUpdateInstruction` 追加「各数值增减条件的条件变更」段（变体优先级最高，条件成立时基础条件作废）；空白条目忽略。
- 面板：增减条件下「条件变更」区域（触发条件 + 变更后规则 + 删除 + 添加）；每状态「AI 生成」按钮一次生成基础条件与条件变更（`buildAdjustRuleVariantsPrompt` / `parseAdjustRuleVariantsResult`）。
- 透传：`modeProfile.buildStateBlock`、`infoBroker.toStateFields`、`judgeProtocol.buildParticipantsBlock`、`mergeStateDefs`、`castFactory`、`groupChat.types`。
- 验证：tsc 294 零新增；vite build 通过；临时目录纯函数调用 15 项断言全过；按 §七未启动应用/未截图。

**[2026-12-24] v2.8.7 — 增减条件支持 AI 一键生成（详见 FIX_RECORDS §7.162）**
- 新增 `src/shared/characterState/aiAdjustRules.ts`：`buildAdjustRulePrompt`（状态名/键/范围/两端阶段 + stageHint + 角色卡背景 + 现有条件；双向要求、不写点数）与 `parseAdjustRuleResult`（严格 JSON/围栏说明/键不匹配兜底/弱模型纯文本清理）。
- `CharacterStateConfigPanel` 增减条件标题旁新增「AI 生成」按钮（逐状态 loading，流式累积优先 acc，成功写回 adjustRule，失败有可见提示与日志）。
- 验证：tsc 294 零新增；vite build 通过；临时目录纯函数调用 13 项断言全过；按 §七未启动应用/未截图。

**[2026-12-23] v2.8.6 — 角色状态配置新增「增减条件」并注入对话提示词（详见 FIX_RECORDS §7.161）**
- `CharacterStateDef.adjustRule?: string`（自然语言说明何时增加/何时减少）；`CharacterStateConfigPanel` 每状态新增多行输入框与面板说明；留空不注入，旧卡不受影响。
- 注入：`buildStateUpdateInstruction`（PC/LAN/群聊共用）在【状态更新规则】追加「各数值的增减条件」段，优先级高于通用度量衡与默认方向；群聊/跑团 `modeProfile.buildStateBlock`、`infoBroker.toStateFields`、`judgeProtocol.buildParticipantsBlock` 透传；`mergeStateDefs`/`castFactory`/`groupChat.types` 继承时保留。
- 验证：tsc 294 零新增；vite build 通过；临时目录纯函数调用 10 项断言全过；按 §七未启动应用/未截图。

**[2026-12-21] v2.8.5 — docs 目录整理 + 按最新版本重写技术文档（详见 FIX_RECORDS §7.160）**
- 删除过时文档：`docs/CODE_WIKI.md`（停更于 v1.45.4）、`werewolf-game/`（14 份未落地狼人杀策划）、`debug/`、`review/`、`ai-scenarios/`、`android-client-test-report.md`、`writing-v2-integrated-e2e-test-report.md`、`对话模式功能合理性审计报告.md`、`屎山代码清除整改清单.md`、`llamacpp-model-compat-analysis.md`、`逆转裁判+狼人杀规则.txt`、`legacy/`（用户确认一并删除）。
- 保留：`user-manual.md`、`FIX_RECORDS.md`、`android-client.md`、`directory-structure.md`、`writing-pipeline-api.md`、`提示词工程.md`、`SDXL角色一致性方案.md`、标签库 CSV 数据（非文档）。
- 新建 `docs/技术文档.md`（v2.8.4/2.8.5 口径，11 章：概览/总体架构/主进程服务/IPC/数据存储/提示词管线/渲染层模块/LAN API/安卓端/构建交付/维护约定）。
- 同步：`directory-structure.md` 文档表、`android-client.md` 去记忆表格残留（3 处）、README 技术文档索引、`.gitignore` 移除 legacy 忽略、版本 patch → v2.8.5。
- 验证：tsc 294 零新增；android-client tsc 0；按 §七未启动应用/未截图。

**[2026-12-21] v2.8.4 — 重写系统内使用手册与仪表盘使用技巧（详见 FIX_RECORDS §7.159）**
- 删除 `docs/user-manual.md`（含截图占位、停留在 12-18 且缺写作2.0/群聊/跑团/风格/质检/安卓端）与 `appData/data/tips.json`（停留在 05-10，仍写「11 个核心模块 / Prompt 优化器 / 漫画识别生成角色」）。
- 全量重写 `docs/user-manual.md`（v2.8.4 口径，19 个 `#` 一级章节，无截图占位）；重写 `tips.json` 12 条并同步 `Dashboard.tsx` 内置 `defaultTips` 兜底；`ChatHeader.tsx` 快捷键提示补 `/ai-reply`。
- 核对保留：`MemoryChat/README.md`、知识库/向量测试「使用说明」、智能体 `/帮助`、安卓端斜杠命令帮助弹窗均与代码一致。
- 验证：主工程 tsc 294 零新增；android-client tsc 0；tips.json 解析通过；按 §七未启动应用/未截图。版本 patch → v2.8.4。

**[2026-12-20] v2.8.3 — 修复自驱消息重生成/失败重试卷回前一条消息（详见 FIX_RECORDS §7.158）**
- 根因：移动端 `handleRegenerate`/`retryLast` 对自驱消息也找最近 user 消息调 `rollbackChat` 整段删除并重发，导致自驱前的回复/分段被一起卷回；PC `retryMessage` 对 selfDrive 消息是原地重跑。
- 服务端：`server.ts` 读 `replaceMessageId`；`dialogue.ts` 仅允许替换既有自驱 assistant 消息、上下文只取目标之前、状态回退上一条消息时间点、落库原 id 原位替换保留前后消息。
- 移动端：`sse.ts` body 增 `replaceMessageId`；`ChatScreen` 抽 `runSelfDriveSegment` + `regenerateSelfDrive` 原地重跑；`handleRegenerate`/`retryLast` 对 selfDrive 走原地重生成；停止恢复原内容。
- 验证：主工程 tsc 294 零新增 + build；android-client tsc 0；APK 1.8.2（versionCode 12）。

**[2026-12-20] v2.8.2 — 重点：状态提示词补量表范围，修复模型误判情欲 100 封顶（详见 FIX_RECORDS §7.157）**
- 取证：卡内 `arousal min=0/max=200`（阶段 11 锚点 100 仅中段）；运行值 100（曾到 103 后回落），clamp 正常。模型推理 `assistant-1797743789693-tudy5m` 误判封顶；更早 `assistant-1797738218391-mkp12v` 误把 97/200 当 80% 顶端。
- 根因：`buildStateBehaviorPrompt` 未把 min~max 注入提示词。
- 修复：`dialogueRules.ts` 状态行带「量表范围 min~max、阶段 n/20、80% 阈值」，新增“只有达到 max 才封顶、禁止 0~100 常识假设”；更新规则键清单带范围与封顶说明。PC/LAN/群聊共用。
- 验证：自构造状态纯函数调用通过（range/max_rule/not_false_80pct）；主工程 tsc 294 零新增 + build；APK 1.8.1 通用（移动端未改）。

**[2026-12-20] v2.8.1 — 移动端残留协议标签显示修复 + 回到最新一次到底（详见 FIX_RECORDS §7.156）**
- 取证：莱西最新消息 `assistant-1797730992199-xfhmy8` 末尾为截断的 `<<<EXPRESSION>>>{JSON}<<<`，旧清洗只匹配成对标签导致直出。
- 修复：`think.ts::stripResidualProtocolTags` 支持任意负载成对 + 未闭合块 + 孤立标记/尾部 `<<<`；`tagParser.ts::parseExpressionTag` 增加任意负载/未闭合兜底并修复无捕获组抛错。
- 回底：`ChatScreen` `scrollToBottom(true)` 2s 强制窗口 + 8 次分时追补，`onContentSizeChange` 窗口内立即贴底，拖动取消追补，窗口内不显示「最新」。
- 验证：主工程 tsc 294 零新增 + build；android-client tsc 0；APK 1.8.1（versionCode 11）。

**[2026-12-19] v2.8.0 — 移动端 AI 引擎切换能力（详见 FIX_RECORDS §7.155）**
- `extras.ts`：`listAIEngines/setActiveAIEngine`（只读列表，仅写 settings.activeEngineId，不暴露密钥、无增删改）；`server.ts`：`GET /api/engines`、`POST /api/engines/active`。
- 移动端：`client.ts` 增 `fetchAIEngines/switchActiveEngine`；`ConfigSheet` 新增「AI 引擎」页签（列表/当前标记/点击切换/刷新，无编辑新增删除入口）。
- 验证：主工程 tsc 294 零新增 + build；android-client tsc 0；APK 1.8.0（versionCode 10）重建。

**[2026-12-19] v2.7.1 — 重点：移动端角色自驱空正文/标签落库修复（详见 FIX_RECORDS §7.154）**
- 取证：莱西聊天记录最新自驱消息 `assistant-1797673980993-bxh4sp` 内容仅为 `<memoryEdit>` + `<<<STATE_UPDATE>>>` 标签，无正文。
- 根因同 PC v2.4.5（§7.145）：自驱请求末尾为 assistant 被当 prefill；LAN 正文兜底回退 rawFull 把标签当正文；缺空正文保护。
- 修复：`dialogue.ts` 自驱请求级补 user 推进指令 + `finalContent` 仅取 prose + 空正文时自驱自动重试 1 次/否则 `EMPTY_PROSE` 不写状态记忆不落库；移动端失败提示不留标签碎片；小时上限统一 72。
- 验证：主工程 tsc 294 零新增 + build 成功；android-client tsc 0；APK 1.7.1（versionCode 9）重建成功；需重启 PC 并安装 APK 后复测自驱。

**[2026-12-19] v2.7.0 — 移动端对话模式全量对齐（详见 FIX_RECORDS §7.153）**
- `dialogue.ts`：`runDialogueTurn` 支持 `taskKind=continue/self_drive`（PC 同款 compilePrompt 续写模板 + buildSelfDrivePrompt）；普通/续写/自驱保存后自动建版本。
- 新增 `advanced.ts`（Token 用量/压缩/编辑/版本/质检/风格/素材信息）与 `versionAutoSave.ts`；`server.ts` 新路由：continue、self-drive、token-usage、compress、messages/:id(PUT)、versions(GET/POST/DELETE/restore)、quality-check/history/fix、style(/learn)、assets-info；`sessionConfigStore` 加 `ai_optimize_traits`。
- 移动端：ChatScreen 加 Token 条+压缩、继续生成、自驱（分段/停止/徽章）、编辑消息；新组件 `ConfigSheet.tsx`（六页签）、`VersionHistorySheet.tsx`、`QualityCheckSheet.tsx`；`MessageActionSheet` 加继续生成/编辑；斜杠命令加 `/continue` `/ai-reply`；`sse.ts` 抽出通用 openChatStream。
- 素材管理目前为只读预览（手机端无 AI 批量生成/上传编辑）；其余对话模式功能均已对齐。
- 验证：主工程 tsc 294 零新增 + build 成功；android-client tsc 0 错误；APK 重建结果见 android-client.md。

**[2026-12-19] v2.6.0 — 移动端对话模式补齐第一批（详见 FIX_RECORDS §7.152）**
- 新增 `lanApiServer/extras.ts`：状态快照/手动调整/重置、AI 代写用户回复、润色、导出 MD/JSON；`firstRound.ts` 导出 `pickActiveEngine/callEngineOnce` 复用。
- `server.ts` 新路由：`GET/PUT /state`、`POST /state/reset`、`POST /user-reply`、`POST /polish`、`GET /export`。
- 移动端：新增 `StateSheet`；ChatScreen 菜单加角色状态/导出/命令帮助，输入坞加 AI 代写/润色/命令入口，斜杠命令拦截；`stripResidualProtocolTags` 清洗残留协议标签 + 流式转圈判断修正；APK versionCode 7 / 1.6.0。
- 仍未对齐的 PC 能力（后续批次）：继续生成、上下文压缩/Token 条、角色自驱、版本历史、消息编辑、完整配置面板。
- 验证：主工程 tsc 294 零新增 + build 成功；android-client tsc 0 错误；APK 重建结果见 android-client.md。

**[2026-12-19] v2.5.0 — 移动端首轮对话完全对齐桌面端（详见 FIX_RECORDS §7.151）**
- 新增 `lanApiServer/firstRound.ts`：复用桌面端同款 shared/renderer 纯模块，主进程直接调引擎，按 PC 顺序做 人设写回 → AI 初始值 → 人设匹配 → 状态落库 → first_mes/AI 开场白 + 开场叙事记忆。
- `server.ts`：清空接口重置角色状态；`GET /api/chats/:id` 空对话不再合成问候、返回 `needsFirstRoundInit`；新增 `POST /api/chats/:id/first-round`。
- 移动端 `ChatScreen.tsx`：空对话/清空后弹出不可关闭的「选择开局人设」弹窗，确认后调首轮接口并刷新；`client.ts` 新增 `initFirstRound`；APK versionCode 6 / versionName 1.5.0。
- 验证：主工程 tsc 294 零新增 + build 成功；android-client tsc 0 错误；APK 重建成功（61,444,449 bytes，aapt2 versionCode=6/1.5.0，见 android-client.md）。真机待重启 PC + 装新 APK 实测。

**[2026-12-19] v2.4.10 —【重点】移动端清空对话后记录/配置类功能失效：会话键分裂（详见 FIX_RECORDS §7.150）**
- 现象：手机清空对话后叙事记录不自动记录、配置/记录类功能看似失效。
- 根因：B-01 统一会话键后，LAN `dialogue.ts` 仍用 `charName`（库内 `Milf_dog`）读写叙事记忆、RAG `retrieveChatHistory`、`vectorizeIncremental`；清空/预览/桌面端/状态用 `deriveChatId`=`cc_55...`；清空清掉 `cc_55...` 后手机又写回旧键 → 全部读不到。
- 修复：`charName` 后即派生 `dialogueChatId = deriveChatId(characterFilePath, charName)` 并 `renameChat(charName, dialogueChatId)` 幂等迁移旧键；上述 5 处调用全部改用 `dialogueChatId`。
- 验证：tsc 294 零新增（中途 2 条先用后声明已修）、build 成功；重启后启动迁移已把 23 条事件迁回 `cc_55...`；真机待重启实测。

**[2026-12-19] v2.4.9 — 叙事记忆自动整理：预算触顶自动压缩旧事件 + 去重注入（详见 FIX_RECORDS §7.149）**
- 用户诉求：动态扩容或像 Trae 一样预估触顶自动整理，核心是解决上下文无限膨胀。
- 修复：`renderMemoryContext` 不再注入已被 arc 覆盖的事件、摘要近期优先；`NarrativeMemoryStore` 新增 `compactOldestUpToTurn`/`getMaxTurn`；`narrativeIngest` 写入后估算注入量，`truncated || tokens ≥ budget*0.85` 时循环压窗口外旧事件（≤6 批×40 条，不调模型），返回 `autoCompacted`；hooks/dialogue/IPC/preload/类型全链路透传 `maxContextTokens`。
- 验证：tsc 294 零新增，build 成功；实际触发效果按 §七未验证。

**[2026-12-19] v2.4.8 — 叙事记忆注入预算扩容：900 → 10000 tokens（详见 FIX_RECORDS §7.148）**
- 用户反馈面板显示「注入约 897 / 900 tokens」过短。
- `memoryContextBuilder.ts`：`DEFAULT_MEMORY_BUDGET`/`MAX_MEMORY_BUDGET` 均改为 10000（`MIN_MEMORY_BUDGET` 200 不变）；`resolveMemoryBudget` 仍 `maxContextTokens*4%` 收敛到 `[200,10000]`（256k 上下文 → 10000；未传参数 → 10000）；`buildMemoryContext` 取数窗口事件 120→400、事实 80→200。
- 桌面 / LAN / 群聊 / 记忆中心预览四处共用该构建器，全部生效；tsc 294 零新增，build 成功；`docs/CODE_WIKI.md` 旧预算描述已同步。需重启 PC 端生效。

**[2026-12-19] v2.4.7 — 移动端发消息 AI 一直转圈：LAN `stop` 数组超 4 条被网关 400（详见 FIX_RECORDS §7.147）**
- 现象：手机发消息 AI 回复一直转圈，PC 聊天记录无手机消息；用户反馈「网关报 400」。
- 取证：手机 192.168.3.24:33142↔8787 与 Electron↔127.0.0.1:5000 均于 01:31:37 Established；`prompt-templates-usage.json` 同刻更新；代理只回 `: keep-alive`。对照桌面成功请求（AIService.buildRequest 重建请求体，不含 `stop`），自构造探测：桌面字段形状 0.1s 出流；**+stop(6条) HTTP 200 但 30s 无 data（精确复现）**；stop(4) 5.0s 正常、stop(单字符串) 15.1s 正常；top_k/min_p、repetition_penalty/no_repeat_ngram_size、dry_* 均正常不触发 400。
- 根因：`dialogue.ts` 发 `buildStopSequences(personaName)` 默认 6 条 `stop` 数组，超 OpenAI 兼容网关 4 条上限 → 上游 400；本地代理未透传错误持续 keep-alive，管线等到 300s 超时才 `AI_TIMEOUT`；失败前不 `saveTestChat` 故 PC 无手机消息。
- 修复：`dialogue.ts` `requestBody.stop = supportsStopArray ? stopSequences.slice(0, 4) : stopSequences[0];`；tsc 294 零新增；build 成功。
- ⚠️ 需重启 PC 端 Electron 加载新 `dist/main`（运行中 PID 43276 仍为 2.4.5 代码）；手机端无需重装。真机效果按 §七标注未验证。

**[2026-12-19] v2.4.6 — 移动端安装前更新：APK 重建 + fold 思考保留 + 最近会话语法修复（详见 FIX_RECORDS §7.146）**
- 检查发现：交付 APK 仍是 2026-10-24 的 versionCode 3 / 1.2.1 旧包（源码已到 1.44.0+ 未重打包）；移动端 fold 思考完成后丢失；`recentChatsStore.ts:83` 既有 `<` 语法损坏导致 tsc 报错。
- 修复：`sse.ts` onDone 类型加 `reasoning?`；`ChatScreen` onDone 保留 reasoning、renderItem 合并 `item.reasoning || thinkFromContent`；`think.ts` 支持 ` thinking`/`<thinking>`/`<thought>`（未闭合仅行首）；`recentChatsStore.ts:83` `new Map<` → `new Map(`；`build.gradle` versionCode 4→5 / versionName 1.3.0→1.4.0。
- 构建：android-client `npm install`（886 packages）→ `npx tsc --noEmit` 0 错误 → `gradlew assembleRelease` BUILD SUCCESSFUL（245 tasks，10m44s）→ 复制到 `android-client/apk/creative-cafe-release.apk`（61.4MB，2026-12-19 00:53）；aapt2 验证 versionCode=5/1.4.0、usesCleartextTraffic=true、19 个字体 ttf、bundle 在包内。
- 主工程 tsc 294 零新增；真机表现按 §七未验证。

**[2026-12-18] v2.4.5 — 角色自驱无文字修复（详见 FIX_RECORDS §7.145）**
- 取证：聊天记录末尾自驱消息 `status=sent` 但 `content` 长度 0；请求 `req-mxt5egw6-gavhtp` 返回 663 字符全是 `<memoryEdit>`/`STATE_UPDATE`/`SUGGESTED_OPTIONS`/`EXPRESSION` 标签，无正文；`messages` 末尾为 assistant。
- 根因：自驱无 user 消息 → 末尾 assistant 被当续写前缀，模型只补上一条缺失的末尾标签；标签剥离后正文为空，`isAsyncMode` 跳过内容保护导致空白消息落库并重复回写状态/记忆；重试路径未透传自驱指令。
- 修复：`self_drive` 且在末尾补请求级 user 推进指令（不进聊天记录/UI）；`runTagEffects` 前判定剥离标签后正文为空 → 不落库，自驱自动重试 1 次（`DedupConfig.selfDriveRetryCount`），否则 `STREAM_ERROR` 提示；合规/语音/去重重试补传 `selfDriveInstruction`；`retryMessage` 保留 `selfDrive` 标记并重建自驱指令。
- 验证：tsc 294 零新增；build 成功；临时外部脚本 12 项断言全过；实际自驱输出文字未验证。

**[2026-12-18] v2.4.4 — DeepSeek 动作/台词「八股文」排版修复（详见 FIX_RECORDS §7.144）**
- ⚠️ **用户纠偏**：v2.4.3 方向错误。真正问题是 DeepSeek 把动作与台词写成「一段动作、空行、一句台词、空行」的机械循环（八股文），与角色名前缀无关。历史取证：12 条 assistant 回复中 10 条 `detectFormulaicAlternation ≥ 0.6`。
- 提示词层：`compilePrompt.ts` 新增常驻 `rules.dialogue_layout`（含 ✗/✓ 示例、优先于 #30/#31 字面写法）；`DIALOGUE_FALLBACK_TEMPLATE` 第 3 条改写。
- 规则与方言层：`humanizerPolish.ts` #30 改为「对话与动作要融合，但不要机械轮换」、#31 注释放宽；`dialects.ts` DeepSeek 新增 `dialect.anti_formulaic_layout`；`promptTemplateService.migrateLegacyDialogueTemplate` 替换「两者可自然交替」。
- 动态规避层：`styleFingerprint.ts` 新增 `detectFormulaicAlternation` / `StyleFingerprint.formulaicAlternation`，`buildStyleAvoidancePrompt` 信号 0.5。
- 输出层：新增 `shared/prompt/layoutNormalizer.ts` `normalizeFormulaicLayout`（仅合并相邻 action↔dialogue 空行，保留文字与协议标签，幂等）；hooks `onComplete`（在标签剥离前，计入内容保护）+ 发送前历史副本 + LAN `dialogue.ts`（messages 与 finalContent）均接入。
- 验证：tsc 294 零新增；build 成功；临时外部脚本 14 项断言全过；实际文风改善未验证。
- **同日回退**：按用户选择撤销 v2.4.3 全部前缀与示例类改动（`exampleDialogueProfile.ts` 回到 HEAD、`promptCore.ts`/`AIService.ts`/`compilePrompt.ts`/`validators.ts`/`repairPolicy.ts`/hooks 对应位置还原），仅保留 `model_presets` 的 `model_series` 识别；回退后 tsc 294 零新增、build 成功。

**[2026-12-18] v2.4.3 — DeepSeek 回复生硬修复（详见 FIX_RECORDS §7.143；⚠️ 已被用户判定方向错误，前缀与示例类改动已回退）**
- `exampleDialogueProfile`：说话人正则支持带空格的角色名；口头禅过滤角色名/括号旁白；动作统计兼容全角括号；`self_check` 改为轻量 `style_note`；`promptCore` 示例使用真实人设名并注明「不要输出名字前缀」。
- hooks：本轮输出与发送前历史副本剥离行首 `角色名:` 前缀；`compilePrompt` 与 `AIService.enrichSystemPrompt` 去重引擎 system_prompt（原重复 3 次）。
- `validators` / `repairPolicy`：`protocol.memory_missing` / `memory_invalid` 降为 warn 且不触发整条重写（此前修复把文风洗成模板腔）。
- `resolveReasoningEffort` / `isHybridThinkingModelName` 纳入 `model_series`（网关别名 ProxyModel 适配）。
- 验证：tsc 294 零新增；build 成功；临时外部脚本 17 项断言全过；实际文风改善未验证。

**[2026-12-18] v2.4.2 — DeepSeek 思考过短修复：reasoning_effort（详见 FIX_RECORDS §7.142）**
- `modelParameterPresets.resolveReasoningEffort()`：仅 `deepseek` 模型本地/代理默认 `max`；官方 api.deepseek.com 跳过；非 DeepSeek 不发送（防 Qwen4 等 400）。
- `ChatEngine` / `AIService.applyThinkingParams` / LAN `dialogue.ts` 在思考开启时注入 `reasoning_effort`；`AIEngineSetting` + settingMapper + 引擎设置 UI（主表单+编辑弹窗）新增「思考强度」。
- 验证：tsc 294 零新增；build 成功；临时外部脚本 9 项断言全过；实际思考长度未验证。

**[2026-12-18] v2.4.1 — DeepSeek 折叠思考不显示修复（详见 FIX_RECORDS §7.141）**
- `modelParameterPresets.isHybridThinkingModelName()`；`chatEngineConfig` 新增 `preferThinking`：折叠展示 + 引擎思考模式自动 + DeepSeek/Qwen3/GLM 等混合思考模型 → `thinking_mode='on'`（显式 off 仍优先）；LAN `dialogue.ts` 同步。
- `ChatEngine.parseSSELineReasoning` 与 `SSEStreamParser` 兼容 `reasoning_content`/`reasoning`；`handleComplete`、hooks `onComplete`/`finalMessages` 增加 `response.reasoningContent` 兜底回填并在持久化白名单保留 reasoning。
- 校验器先剥离 think 段再判定行为/风格；DeepSeek ai_taste 违规阈值 2→4（warn 保留）。
- 验证：tsc 294 零新增；build 成功；临时外部脚本 14 项断言全过；实际折叠渲染未验证。

**[2026-12-18] v2.4.0 — 单模型自适应适配架构与 RP 提示词管线统一（详见 FIX_RECORDS §7.140）**
- 新增 `src/shared/modelAdaptation/{types,modelProfiles,matchProfile,validators,repairPolicy}.ts`、`src/shared/prompt/{sections,compilePrompt,dialects,styleArbiter,budget}.ts`、`src/shared/protocol/tagParser.ts`；单模型原则（每轮只调用 activeEngine，仅 violation 时同模型最多 1 次定向修复）。
- 桌面端 hooks 改用 TurnContext + `compilePrompt`，并行预取风格/状态/世界书/随机数/模板；LAN `dialogue.ts` 删除独立拼接与选项解析，复用同一编译器/解析器/校验器并补齐状态驱动与回写。
- 设置新增 `AppSetting.modelAdaptation` 与「模型特性适配」UI 区块；诊断摘要写 `localStorage['cc:model-adaptation:last']`；新增 `promptTemplateService.migrateLegacyDialogueTemplate` 一次性模板归一。
- 删除 `promptAssembly.ts` / `usePromptBuilder.ts` / `checkPrompts.ts` / `shared/utils/characterStylePrompt.ts` 及旧 helper（`injectDialogueFormatInstructions`、`applyMinimalDialogueRules` 等）。
- 验证：`tsc --noEmit` 294（零新增）；`npm run build` 成功；临时外部脚本 55 项断言全过；提示词长度相对旧版下降比例未做基线测量（未验证）。

**[2026-12-18] v2.3.2 — 角色卡选择器带头像（详见 FIX_RECORDS §7.139）**
- 新增 `renderer/components/Character/CharacterSelect.tsx`（`CharacterSelect` + `CharacterAvatarBubble`），头像复用 `ThumbnailImage`（≤100 条 LRU、256px 缩略图、失效订阅），禁止改用 readAsBase64 读整卡原图。
- 替换 `NarrativeMemoryPanel` / `QualityCenter` / `StyleCenter` 的角色卡 Select；`ChatHeader` 快速切换菜单项加头像与路径 title。
- 验证：`tsc --noEmit` 294（零新增）；`npm run build` 成功；按 §七未运行验证。

**[2026-12-18] v2.3.1 — 同名角色卡显示区分（详见 FIX_RECORDS §7.138）**
- 新增 `renderer/utils/characterSelectOptions.ts`：唯一名称不变；重名显示 `名称（文件名）` → `名称（父目录/文件名）` → 路径 hash6，全局唯一兜底；`matchCharacterOption` 同时匹配标签与路径。
- 接入 `NarrativeMemoryPanel`（记忆中心）、`QualityCenter`、`StyleCenter`、`ChatHeader` 快速切换、`CharacterSelectorPanel` 列表与搜索；`optionRender` 悬停显示完整路径。
- 验证：`tsc --noEmit` 294（零新增）；`npm run build` 成功；按 §七未运行验证。

**[2026-12-18] v2.3.0 — 对话模式审计整改第二轮：按顺序完成待确认项与 P2 优化（详见 FIX_RECORDS §7.137）**
- **B-01（⚠️ 破坏性 + 启动迁移）**：`shared/utils/chatIdentity.ts` 统一 `deriveChatId(cardId)` → `cc_<16hex>`（规范化斜杠与 Windows 盘符大小写），聊天文件名 `cf_<16hex>.json`；`main/services/chatIdentityMigration.ts` 在 IPC 就绪前幂等迁移旧键的聊天文件 / 叙事记忆 SQLite / 角色状态文件（改写内部 chatId）/ 状态版本；向量不迁移由增量重建；钩子 / StatePanel / MemoryConfigTab / 记忆中心 / LAN 全部改用新键。
- **B-02**：移动端 `recentChatsStore` 只存最近 3 个角色 ID（并清理旧键 `@creative_cafe/recent_chats_v1`），摘要改由新增 LAN `GET /api/chats/:id/summary` 实时拉取；`CharacterListScreen` / `ChatScreen` 相应调整。
- **D-08 / M-06**：风格学习档案经 `shared/utils/characterStylePrompt.ts` 注入桌面 hooks 与 LAN 对话 system prompt；删除素材管理弹窗重复「风格学习」Tab，风格中心为唯一入口。
- **M-05 / D-09**：`/reset` 成为 `/clear` 别名；清理 `isOrganizing` / `manualOrganizing` 死状态机（store/ChatInputBar/hooks/useReplyAssist）。
- **P2**：O-07 参数搜索补索引+滚动高亮；O-08 序号 Map 缓存；O-09 滑块松手提交；O-10 五个组件改用服务封装；O-11 内部标识符与样式类改名（持久化键不变）；O-12 快捷配置 Select 受控；O-13/O-14 文案与命令描述统一；B-04/B-05/B-08 类型契约修复。
- 验证：`tsc --noEmit` 304 → 294（零新增）；`npm run build` 成功；按 §七未启动应用/未截图/未读用户数据；安卓端未本地编译（无 node_modules）；首次真实迁移需留意启动日志。

**[2026-12-18] v2.2.4 — 对话模式（单人对话+移动端）功能合理性审计与整改（详见 FIX_RECORDS §7.136，报告 `docs/对话模式功能合理性审计报告.md`）**
- 删除占位/死代码/重复入口：斜杠 `/model`（占位提示）与 `/polish`（取不到文本）；命令面板无效「润色输入」；快捷菜单重复的 自驱/AI回复/润色；`TokenManagementPanel` 不可达的 `showAdvanced` 6 张卡片；全屏态重复退出按钮；热路径调试日志。
- 修复：`/reset` `/clear` 补二次确认；新增 `confirmClearChat` 统一头部/快捷菜单/命令面板清空确认；`/ai-reply` 不再取命令文本；命令面板「参数设置」补 `data-config-panel` 并展开面板；`ParameterPanel` 加 `key={characterCardId}` 修切换角色残留；头部帮助按钮可点击；移动端清空文案修正；用户手册记忆表格章节改写为叙事记忆并补斜杠命令清单。
- 关联模块排查（角色卡/世界书/人设/叙事记忆/知识库/状态/素材/设置/LAN/移动端）未发现链路断裂；登记待确认项：同名或前 50 字相同角色会话/记忆/状态串档（P1，需迁移）；移动端 `recentChatsStore` 本地持久化与硬约束冲突（P1，待选方案）；风格学习只学不用（D-08）；`isOrganizing` 死状态机（D-09）；`/reset` 与 `/clear` 行为完全相同（M-05）。
- 验证：`tsc --noEmit` 307 → 304（零新增）；按 §七未启动应用/未截图/未读用户数据。

**[2026-12-17] v2.2.2 — appData 全面清理 + 知识库向量去重（详见 FIX_RECORDS §7.134）**
- 永久删除 `models/embedding-reranker`（2.32GB）、`models/Xenova`（0.85GB）、`database/vectors/tag_library/242be99188bab00b`（1.03GB）+ `database/tag_rag_meta.json`；
  删除 Chromium 缓存 / thumbnails / 旧日志 / 6 个孤儿 knowledge 索引 + 2 个孤儿 worldbook 索引；小遗留（`data/memory`、`memory-tables.db*`、`games`、`game-saves`、`config.json`、`settings.json.pre-*`、`_tmp_card.txt`、空 `skills` 子目录等）送回收站。
- `data/groupchats` → `data/groupChats`（两步大小写重命名）；`memories/templates` 保留空目录；`Local Storage`、`agent/memory.db`、活跃业务数据全部保留。
- 知识库去重：`KnowledgeMetadata.vectorized` + `KnowledgeBaseService`（`toPersistedItems` / `markVectorized` / 初始化清洗 / `vectorizeAll` 与 `repairVectorRegistry` 判定）；`knowledge-base.json` 5095 条、5091 条带向量去重，120,012,498 → 8,736,960 字节。
- 迁移/备份在 `tmp/appData-cleanup-backup/`（含 `knowledge-base.json.pre-dedup`，用户确认正常后可删）。
- 验证：关键用户数据前后元数据完全一致；删除项 0 残留；`tsc --noEmit` 307（无新增）；`start.ps1 -Check -NoPause` 通过；按 §七未启动应用/未读用户内容，运行时检索待用户启动确认。

**[2026-12-17] v2.2.1 — 根目录零散文件收敛（详见 FIX_RECORDS §7.133）**
- `.eslintrc.js` → `package.json` 的 `eslintConfig`；`.prettierrc.js` → `package.json` 的 `prettier`；
  `electron-builder.json` → `package.json` 的 `build`（已删除根文件，打包命令不变）。
- `CODE_WIKI.md` → `docs/CODE_WIKI.md`；`update.bat` / `update.sh` → `scripts/update.bat` / `scripts/update.sh`
  （bat 内路径改为 `%~dp0update.ps1`，sh 内 `cd "$(dirname "$0")/.."`，ps1 帮助文案改为 `scripts\update.bat`）。
- 根目录文件 17 → 11，仅保留 npm/Vite/TS/Git 约定入口：`.gitignore AGENTS.md CHANGELOG.md README.md index.html package.json package-lock.json start.bat start.sh tsconfig.json vite.config.ts`。
- 验证：package.json JSON 解析通过；prettier 配置从 package.json 读取；electron-builder 从 package.json `build` 成功打包 portable 2.2.1（141.1MB）；tsc 307 errors 无新增（详见 §7.133）。

**[2026-12-17] v2.2.0 — 根目录收敛（详见 FIX_RECORDS §7.132）**
- 数据区唯一根 `appData/`：原根 `database/`、`models/`（含 embedding-reranker 与原 appData/models/Xenova）、`data/`、`logs/` 全部迁入；
  `getDatabaseDir/getModelsDir` 改为 `getDataRoot()/database|models`；`logPathService` 改 `getUserDataPath()/logs`；`fileService` 改 `getUserDataPath()/data`。
- 工具/产物：`package/native-prebuilds` → `scripts/native-prebuilds`；`release/` → `.runtime/release/`（electron-builder 输出配置同步）；
  `knowledge_base`、`sillytavern-source` → `docs/legacy/`；删除根 `attachments/`、`backups/`、`.screenshots/`。
- 脚本：`start.ps1`/`start.sh` 初始化目录改为 appData 子目录；`start.sh` 日志 → `appData/logs/dev-start.log`。
- 注意：移动前 Electron 进程（含 `--user-data-dir=G:\AI\creative-cafe\appData`）已按用户确认关闭；`appData/models/embedding-reranker`（2.3GB）无代码引用，可手动删。
- 验证：`start.ps1 --check` 体检通过；`tsc --noEmit` 307（无新增）；根目录顶层目录 27 → 16 个。移动前 Electron 已按用户确认关闭，重新使用请运行 `start.bat`。

**[2026-12-17] v2.1.0 — 绿色版解压即用（详见 FIX_RECORDS §7.131）**
- 项目根新建自包含 `.venv`（Python 3.12.10 embeddable + pip 26.0.1 + modelscope 1.35.4，≈94MB，`.gitignore` 忽略但随绿色包分发）；
  调用方式统一为 `.venv\python.exe -m modelscope.cli.cli`（`.venv\Scripts\modelscope.exe` 含绝对路径，已删除）。
- `modelDownloader.ts` 只查项目 `.venv`（项目根 / `resourcesPath` / `PORTABLE_EXECUTABLE_DIR` / exe 同目录），
  彻底移除系统 PATH / LocalAppData Python 查找；缺失直接回退 HTTPS。
- `start.ps1` / `start.sh` 始终强制使用 `.runtime\node`（不再因系统 Node 达标而使用系统 Node），npm 走 `.runtime\node\npm.cmd`；
  `--check` 检测 `.venv` Python。
- 便携版数据本地化：`appPath.ts` 新增 `getPortableRoot()`/`getModelsDir()`，`index.ts` 在 `PORTABLE_EXECUTABLE_DIR`
  存在时把 `userData` 重定向到 exe 同目录 `appData/`，数据库/模型目录同目录落 `database/`、`models/`。
- `electron-builder.json` 的 `extraResources` 打包 `.venv` 到 `resources/.venv`。
- 验证：清空 PATH 后 `.venv` 的 pip 与 modelscope CLI 正常；`start.ps1 --check` 通过并显示便携 Node/Python；`tsc` 307 无新增；
  `npx electron-builder --win portable --x64 --publish never` 产出 `release/CreativeCafe-portable-2.1.0.exe`（140.6MB），
  `release/win-unpacked/resources/.venv/python.exe` 在清空 PATH 下可导入 modelscope 1.35.4。
- 注意：本机 IDE 环境带 `CI=true` 会让 electron-builder 默认尝试发布并报 `GH_TOKEN` 缺失，命令行打包需加 `--publish never`（或清 `CI`）。

**[2026-12-17] v2.0.0 — 【重点标记 - 模块下线】移除记忆表格，记忆中心收敛为叙事记忆（详见 FIX_RECORDS §7.130）**
- 不兼容旧表格配置与数据（不迁移 `memory-tables.db`）；主进程删除全部表格服务/IPC/LAN `/memory-table` 与 `onTable` SSE。
- 渲染层删除模板管理/表格面板/表格预览/整理提示词；`MemoryChatManager` 仅「叙事记忆 / 聊天记录」；
  `ChatManager` 重写为聊天记录查看/编辑/向量化/删除；配置面板仅保留叙事模式、自动记录、写入档位、摘要间隔。
- 叙事增强：`NarrativeMemoryStore.saveFact/deleteFact`、IPC `saveFact/deleteFact/compact`；
  `NarrativeMemoryView` 支持事实增删改与手动压缩旧事件；删除事实同步清理 `memory_fact_history`。
- 群聊记忆改接叙事：`resolveGroupChatMemoryId` + 叙事注入 + 回复后 `ingest`；配置面板移除模板选择。
- 保留/解耦：写作模式改用 `writing/writingTableTypes.ts` 与自身模板注册表（`tableEditParser` 保留给写作）；
  角色聊天记录管理与向量化保留；消息/状态版本回滚保留，仅去掉表格快照。
- Android：删除 `MemoryTableSheet`、`/memory-table`、`table` 模式与 `table` SSE，仅留叙事记忆预览。
- 提示词：默认模板移除 `creative-chat.async-table-instructions`、`table_edit_instruction` 与表格白名单文案。
- 验证：`tsc --noEmit` 367 → 307（无新增）；未启动应用/未截图/未读用户数据。

**[2026-12-17] v1.49.6 — 【重点标记 - 回归修复】设置页打开报错（详见 FIX_RECORDS §7.129）**
- 原因：v1.49.4 删除 `src/renderer/settings.ts` 时漏改 `Settings/hooks/useAIEngineSettings.ts` 的
  `import { AppSetting } from '../../../settings'` → 设置页加载时模块解析失败（TS2307/运行时）。
- 修复：改为 `'../../../../shared/settings'`；已全仓复查已删模块的残留导入（仅此一处）。
- 教训：删除任何模块/文件前必须做一次全仓「相对路径 / 别名 / 动态 import」复核（tsc 基线含大量存量错误，
  单看错误总数容易漏掉新增 TS2307），并在删除后 grep 文件名主干检查所有 `.ts/.tsx` 引用。
- 验证：`tsc --noEmit` 368 → 367（无新增）；按 §七未启动应用/未截图。

**[2026-12-17] v1.49.5 — 图片生成链路整改（详见 FIX_RECORDS §7.128；按用户要求不做超时相关改动）**
- 新增 `shared/utils/imageEngine.ts` 作为主进程/渲染层统一引擎归一真源；`useImageGeneration` 改为单次配置快照。
- `sdGenerationService` 增加主进程按后端 FIFO 串行队列（AsyncLocalStorage 同 key 重入），覆盖 IPC/LAN 等全部入口；
  prompt 非空校验、尺寸 64–2048/8 对齐、endpoint 协议校验、错误详情去 HTML/截断 300 字与 401/403 提示。
- 对话图片 assetId 加随机后缀；保存失败不再回退 dataURL 写入会话（桌面错误态 / LAN `ASSET_SAVE_FAILED`）；
  `assetService` 改为 tmp+rename 原子写 + manifest 串行读改写。
- LAN 图片生成改用共享 `buildConversationPrompts`（自然语言引擎走 NL 模板，修正 customNegativePrompt），
  历史项补 `engine`，会话落盘按角色加锁；仍不执行 AI 场景改写/标签优化与参考图追加。
- 对话上下文统一截断末尾 3000 字（`shared/utils/conversationContext.ts`）；MiniMax 参考图增加解码非空/25MB 上限/
  魔数识别 MIME 与扩展名；错误文本截断。
- 未做：超时/取消相关（用户要求跳过）、模型切换缓存（避免错配风险）、base64 路径化与图片压缩/保留策略。
- 验证：`tsc --noEmit` 368（基线 368，零新增）；按 §七未启动应用/未截图。

**[2026-12-17] v1.49.4 — 全量清理历史数据格式兼容代码 + 存量数据格式转换（详见 FIX_RECORDS §7.127）**
- 删除历史数据兼容层：旧 APPDATA 目录迁移、settings schema 迁移、记忆旧表格 JSON/migrateAssociations/
  processed_sessions 旧格式/narrativeMigration、旧 `test` 目录迁移、旧嵌入模型名与缓存路径迁移、
  tagRag 旧指纹迁移、storageManager 大键迁移与旧键映射、旧知识库 sourceId/`doc:` 前缀兼容、
  提示词模板 schema/内容迁移、角色特征 v1→v2 / customCategories / clothing 迁移与废弃字段、
  AIConfig legacy `settings.ai.*` 回退、旧图片消息迁移、旧 modifiedBy 归一化、两个无用兼容方法、
  `renderer/settings.ts` shim。
- **保留**：群聊 `migrateV2ToV3`（`castFactory` 新建仍写 v2，属活跃桥接）、世界书外部格式 `migrateEntry`、
  收藏 localStorage 一次性迁移、知识库缺失注册项自愈（已去旧格式解析）。
- 存量数据转换（仅元数据审计、不输出内容）：26 个 traits 全转 v2（1 个 v1、12 个 clothing）；8 个旧表格 JSON
  导入 SQLite 后清理；旧 processed_sessions.json 转 per-chat 后移除；settings/群聊/模板/关联均为最新格式。
- 验证：`tsc --noEmit` 372 → 368（零新增）；按 §七 未截图/未启动应用；临时脚本与备份已清理。

**[2026-12-17] v1.49.3 — P2 收尾：四模块去留评估 + 清理 android-client 未用依赖**
- 评估结论：tagRag / Manga / agent-learning / android-client **全部保留**（均有活跃调用链与界面入口，详见 FIX_RECORDS §7.126）。
- 删除 `android-client` 零引用依赖 `react-native-image-picker`（同步 package.json / package-lock.json）。
- 验证：主项目 `tsc --noEmit` 372（基线不变）；android-client 两个 JSON 解析通过，本地无其 node_modules 未跑独立 tsc。
- **P2 规划项已全部完成**（质检中心 → 记忆中心 → 四模块评估）。

**[2026-12-17] v1.49.2 — 代码减量第二批：引擎配置与素材缩略图去重（净减 151 行）**
- 新增 `CharacterDialogueChat/hooks/chatEngineConfig.ts`：`buildChatEngineConfig` 收口 requestAIResponse /
  generateUserReply / polishInput 三处重复的引擎配置构造与采样参数透传；顺带删除 4 条调试日志。
- 新增 `assetManager/AssetThumbnail.tsx`：统一素材缩略图容器与 hover 预览覆盖层，替换 AssetCard /
  ThreeViewTabContent / ExpressionTabContent 三处重复 JSX。
- 验证：`tsc --noEmit` 372（零新增）；`src` 226,391 → 226,240 行（-151）；按 §七 未截图/未启动应用，运行时未验证。

**[2026-12-16] v1.49.1 — 代码减量：去重、死代码清理与类型收口（净减约 570 行）**
- 合并两份提示词生成面板（删除 `assetManager/TraitPromptGenPanel.tsx`，统一到 `assetGenerate/PromptGenPanel.tsx`）；
- 向量类型收口到 `shared/types/vector.types.ts`（main/renderer 两侧改为 re-export）；
- 三个 Web 搜索 Provider 复用 `providerUtils.fetchSearchJson / normalizeJsonResults`；
- 删除 `CharacterDialogueChat.hooks.ts` 44 条 `[DEBUG-*]` 日志、零引用文件 `renderer/utils/apiUtils.ts`；
  `preloadImage` 收口到 `@shared/utils/imageUtils`。
- 验证：`tsc --noEmit` 382 → 372（零新增）；按 §七 未截图/未启动应用，运行时未验证。

**[2026-12-16] v1.49.0 — 功能级优化 P2-2：记忆双轨收口（记忆中心统一页 + 叙事记忆管理）**
- 抽出 `MemoryChat/NarrativeMemoryView.tsx`：原叙事记忆预览内容 + 管理操作（事件行内编辑 / 删除、清空记忆、
  从旧表格迁移，补齐 Spec 7.2 交互），供预览弹窗与记忆中心页共用；`NarrativeMemoryPreviewModal` 精简为只读弹窗外壳。
- `MemoryChatManager` 升级为「记忆中心」：默认 Tab「叙事记忆」（新增 `NarrativeMemoryPanel`，按角色卡选择并管理），
  旧表格模板 / 聊天记录改为「（旧版兼容）」Tab；侧边栏 label 同步「记忆中心」（key `memory` 不变）。
- 顺手清理 `MemoryChatManager` 既有类型错误并补 `electron.d.ts` 的 `memory.getMemoryDirectory` 类型。
- 验证：`tsc --noEmit` 376（基线由 382 降至 376，改动文件零错误）；按 §七 未截图/未启动应用，运行时未验证。
- 待续（P2 剩余）：评估 tagRag / Manga / agent-learning / android-client 去留。

**[2026-12-16] v1.48.0 — 功能级优化 P2-1：新增「质检中心」统一页（合并质量检查与审计入口）**
- 新增路由页 `QualityCenter`（侧边栏 `quality-center`，`src/renderer/components/QualityCenter/`）：
  顶部共享角色卡选择器 + 两个 Tab —— 「对话质量检查」（复用 `DialogueQualityCheckPanel` 内联模式，
  采纳修正写回对话记录 `characterChat.saveTestChat`）与「角色信息审计」（复用 `useCharacterInfoAudit` +
  `CharacterInfoAuditModal` 内联模式，应用后直接 `character.write` 写回角色卡）。
- 两个既有面板新增 `inline` 模式；旧入口保留并加跳转：对话质量检查弹窗底部与角色编辑弹窗审计区均新增「在质检中心打开」。
- `useCharacterInfoAudit`：`onApply` 支持异步并 await、新增 `applySuccessSuffix`、`close()` 清空 runId；切换角色时取消进行中审计。
- 验证：`tsc --noEmit` 382（基线一致）；按 §七 未截图/未启动应用，交互与写回路径未做运行时验证。
- 待续（P2 剩余）：记忆双轨收口；评估 tagRag / Manga / agent-learning / android-client 去留。

**[2026-12-16] v1.47.4 — 功能级优化 P1-3 第三批：继续拆分 3 个巨型文件（纯重构）**
- `assetManager/CharacterTraitTabContent.tsx` 2056→1518：新增 `TraitChip.tsx`、`TraitPromptGenPanel.tsx`，
  两处内联 `ragDebug` 类型改为复用 `RagDebugData`。
- `AssetGenerateModal.tsx` 2929→2436：新增 `assetGenerate/useAssetTraitEditing.tsx` 子 hook
  （临时特征编辑 / 提示词生成 / 组合方案全部逻辑）。
- `CharacterDialogueChat.hooks.ts` 4401→3881：新增 `hooks/useReplyAssist.ts`
  （`generateUserReply` + `polishInput` 两个大回调整体迁出，依赖参数注入）。
- 验证：`tsc --noEmit` 382（基线一致）；纯重构按 §七 未截图/未启动应用。
- 待续：`CharacterDialogueChat.hooks.ts` 的 `requestAIResponse`（约 2000 行闭包）与
  `AssetGenerateModal.tsx` 核心生成闭包拆分风险高，可按需再做；之后进入 P2
  （合并质量检查与审计入口、记忆双轨收口、评估 tagRag/Manga/agent-learning/android-client 去留）。

**[2026-12-16] v1.47.3 — 功能级优化 P1-3 第二批：拆分剩余 5 个巨型文件（纯重构）**
- `ConfigPanel` 1097→255、`V2TablePanel` 1014→724、`AssetGenerateModal` 5568→2929、
  `AssetManagerModal` 4801→339、`CharacterDialogueChat.hooks` 4860→4401。
- 新增模块目录：`CharacterDialogueChat/assetGenerate/`（13 文件）、`CharacterDialogueChat/assetManager/`（8 文件）、
  `CharacterDialogueChat/hooks/`（3 文件）；删除 `AssetManagerModal` 内与 `assetGenerate` 重复的权重编辑器实现，
  `AssetGenerateModal` 改用共享 `toPngDataUrl`。
- 验证：`tsc --noEmit` 382（基线一致，拆分文件零错误）；纯重构按 §七 未截图/未启动应用。
- 待续（P1-3 剩余）：`AssetGenerateModal.tsx` 核心闭包、`CharacterDialogueChat.hooks.ts` 的
  `requestAIResponse`（约 2000 行）与 `assetManager/CharacterTraitTabContent.tsx`（2056 行）可继续按子 hook 拆分；
  之后进入 P2（合并质量检查与审计入口、记忆双轨收口、评估 tagRag/Manga/agent-learning/android-client 去留）。

**[2026-12-16] v1.46.0 — 风格中心统一页（P1-1）**
- 新增「风格中心」路由页（StyleCenter），三 Tab：对话风格 / 写作风格 / 去AI味基线；
  旧入口保留并加「在风格中心打开」跳转按钮；HumanStyleCalibrationModal 支持 inline 内联模式。
- 验证：tsc 434（无新增）、vitest 19 failed/3254 passed 与基线一致。

**[2026-12-16] v1.45.9 — 功能级清理 P0**
- 删除隐藏「创意管理」遗留模块整链（14 文件：10 页面 + useCreativeAI + exportFormatters + creativeStore + creativeHandlers），
  移除 creative 路由/预取、uiStore creative 状态、preload/electron.d.ts creative API、ipc 注册。
- `writing:pipeline:*` 改为仅 `isDevRuntime()` 注册（生产包不暴露）。
- 验证：tsc 483→434（无新增），vitest 19 failed/3254 passed 与基线一致。
- 下一步（P1）：合并三套风格学习；统一提示词入口；拆 8 个巨型文件。

**[2026-12-16] v1.45.8 — 清理剩余死导出（61 + 连带 4）**
- 用 TS AST 脚本删除全部剩余「内外零引用」导出（主进程 agent/skill/vector/SSE、渲染层类型与工具、
  stMemoryTemplate、世界书类型等 65 个），并修复遗留 `singletonInstance` 变量。
- 复扫死导出 = 0；`tsc --noEmit` 483（无新增）；`vitest run` 19 failed / 3254 passed 与基线一致。

**[2026-12-16] v1.45.7 — 死代码与冗余依赖四批清理**
- 第 1 批：删 2 个零引用死文件（`useSettingChanged.ts`、`perfBaseline.ts`）、`src/test/vector/data/`、
  根目录残留（Team.md / dist-modal-extract.txt / AGENTS.md.bak）、`ChatModeCore` 5 个多余 `.gitkeep`。
- 第 2 批：`npm uninstall` 24 个无引用依赖（保留动态加载的 `sqlite-vec`/`better-sqlite3` 与 `scripts/perf` 用的 `ws`）。
- 第 3 批：删 deprecated `character-trait:list/save` IPC 通道 + `loadTraits/saveTraits` 适配层 + preload 方法 + 类型声明。
- 第 4 批：`writing.constants.ts` 剪到 5 个在用常量；删 `sendLogToRenderer`、`createAgentCore`、
  `resolveGlobalDedupeCache`、`vectorConfig.ts` 4 个导出、`worldBookUtils.ts` 4 个函数。
- 验证：`tsc --noEmit` 487→483 errors（无新增）；`vitest run` 19 failed / 3254 passed 与基线完全一致。
- 剩余待办：`src/main/debug/` 属 `npm run test:debug` 调试工具（非死代码，保留）；
  另有约 60 个「内外都零引用」的死导出未清理（见 §7.113 未列明细，可用 BFS 复扫）。

**[2026-12-16] v1.45.6 — 【重点】启动/升级脚本重写 + UTF-8 终端兼容**
- 缺陷：`.bat` 为 GBK，在代码页 65001 的终端（VS Code / Windows Terminal）下中文尾字节
  被 cmd 当成 `|`/`&` 分隔符，脚本碎裂（实测 `EINVALIDTAGNAME`）；依赖判断只看
  `node_modules/.package-lock.json` 是否存在，升级后新依赖不装；无 Unix 升级脚本。
- 修复：`.bat` 改为纯 ASCII 转发，主体迁到 `scripts/start.ps1`、`scripts/update.ps1`
  （UTF-8 BOM）；新增 `--check` / `--dry-run` / `--no-pause`；依赖新鲜度按 lock mtime 判断；
  npm 失败重试 3 次并回退；升级前 patch+stash 双备份、升级后依赖同步；
  新增 `update.sh`；`start.sh` 增加 `--check`、重试、`nohup`。
- 关键坑：PowerShell 5.1 在 `$ErrorActionPreference='Stop'` 下会把 npm/git 的 stderr
  提示当终止错误，重试逻辑不可达，必须用 `Continue` + `$LASTEXITCODE` 判断。
- 验证：`start.bat --check` 三种场景、`update.bat --dry-run`、临时克隆的升级/合并/冲突闭环、
  Git Bash 下 `start.sh --check` 与 `update.sh --dry-run`、`.ps1` 语法解析 0 错误、`bash -n` 通过。

**[2026-12-12] v1.45.5 — 【重点】settings.json 膨胀到 413MB 导致应用整体卡死**
- 用户报障「好卡啊，几乎没法用了」，确认整个应用都卡、刚启动就卡。
- 根因：`settings.json` 413.5MB —— `versions` 175MB（两份 87MB 设置快照）+
  `knowledgeBase` 87MB（5095 条知识条目内嵌 768 维向量）。设置快照只剥离 `versions`
  不剥离 `knowledgeBase`，每份快照复制一份知识库。
- 卡顿机制：`setting:load` 读 413MB 并经 IPC 传 262MB 给渲染层；
  每次保存设置/知识库写入都 `读 413MB → 合并 → 原子写回 413MB`；
  修复前日志可见 `保存设置失败: Invalid string length`（超 V8 字符串上限）。
- 修复：`knowledgeBase` 拆到 `data/knowledge-base.json`（`DEDICATED_JSON_FILES`），
  `StorageManager` 增加独立文件读写 + 幂等启动迁移（写→读回校验→备份→删原键→清快照副本），
  `StorageService` 出口剥离大键，`appendSettingSnapshot` 快照剥离 `knowledgeBase`。
- 结果：`settings.json` 413.53MB → **0.24MB**；知识库独立文件 114MB；原文件备份于
  `appData/data/backups/settings.json.bak-before-dedicated-split-*.json`。
- 验证：新增 `storageManagerDedicatedFiles.test.ts` 4/4 + `settingMapper` 新增 1 例，
  两文件 36 passed；`tsc --noEmit` 无新增错误；重启后 `设置加载成功`、无 ERROR、
  `longtask` 仅 1 条 141ms。
- ⚠️ 环境备注：本机 `llama-server` 常驻 35GB，可用内存仅 7.9GB，会放大卡顿体感。

**[2026-12-08] v1.44.0 — 移动端极简躺读重构（Spec: `redesign-mobile-minimal-chat-client`）**
- 需求：手机端只保留对话交互；角色卡编写、系统配置等全部迁回 PC，手机不提供入口；
  同局域网自动扫描发现 PC 服务并自动连接，用户不输 IP；极简、单手、躺床上玩。
- 用户确认的三个边界：自动发现失败**保留折叠兜底**；列表页**仅搜索+收藏+最近**；
  **会话配置完全移除**。
- 实现：
  - `src/api/discovery.ts`（新）`discoverServer()`：上次地址 health 优先 → 扫描；
    多命中按 `192.168 > 10 > 172.16-31` 排序；`DiscoveryProbe` 可注入以便单测。
  - `store.ts` 新增 `ConnectionState` 与 `discoveryProgress`；`Screen` 收敛 `connect|list|chat`。
  - `ConnectScreen` 重写为四态（**boot 启动占位** / 发现中 / 失败 / 多命中），手动地址折叠在「高级」；
    历史地址命中时全程停在 boot 占位直接进列表，不闪连接页。
  - **删除** `CharacterEditScreen.tsx`、`SessionConfigSheet.tsx`；列表页去掉编辑/新建/删除；
    ⋯ 菜单收敛为 阅读外观/叙事记忆/记忆表格/清空上下文/断开连接。
  - `client.ts` 清理移动端写接口，`getSessionConfig` 降为只读渲染。
  - 触控区 ≥48dp、图片骨架定宽高比防跳动、FlatList windowing、**列表页与对话页**均有断线状态条 + 重试
    （对话页为覆盖式，不改列表内距，避免阅读位置跳动）。
- 验证：`npx jest` **6 suites / 43 tests 全绿**（新增 discovery 8 例 + connectionState 5 例）；
  `tsc --noEmit -p android-client/tsconfig.json` **0 错误**；真机手感按 §七 未验证。
  详见 `CODE_WIKI.md §67`。
- 遗留：`android-client/package.json` 的 `react-native-image-picker` 已零引用但未删（待单独评估）。
  → [2026-12-17] 已处理：v1.49.3 从 package.json 与 package-lock.json 删除该依赖。

**[2026-12-08] v1.43.0 — 新增「角色自驱」：按时间轴让 AI 自主叙述**
- 需求：对话一直被用户消息触发，希望角色能自驱推进（如「莱西早上 6 点到 12 点的行动」）。
- 设计确认：相对时长 / 单段或多段自选 / 纯 AI 自驱（不插入用户消息）。
- 实现：`selfDrivePrompts.ts`（时长与分段规范化、分段守恒、提示词、徽章文案）；
  `buildSystemPrompt` 新增 `selfDriveInstruction` 追加在 system 最末尾；
  `requestAIResponse` 新增第 6 可选参数；`hooks.selfDrive` 复用全链路，创建带 `selfDrive`
  标记的 assistant 占位，多段串行；`ChatMessage.selfDrive` 持久化。
  UI：输入区时钟按钮 + `⚡` 菜单入口 + `SelfDriveModal` + 气泡琥珀徽章。
- 验证：`selfDrivePrompts.test.ts` 16/16；新文件 tsc 零错误。详见 `CODE_WIKI.md §66`。

**[2026-12-07] v1.42.0 — 【重点】LAN 日志 0.0.0.0 导致手机连不上 + 自动扫描**
- 用户报障：电脑端显示 `http://0.0.0.0:8787`，手机照抄连不上。
- 根因：0.0.0.0 是监听占位地址，不是可连接地址；日志未给真实 IP；手机端未拦截该值。
- 修复：新增 `lanAddress.ts` 枚举真实局域网 IPv4（192.168 > 10 > 172.16-31）并改启动日志为
  「手机端请填写：x.x.x.x:8787」；手机端 `normalizeServerAddress` 拦截 0.0.0.0/localhost/127.0.0.1；
  新增 `android-client/src/api/scan.ts` 并发探测常见网段 `/api/health`（校验 service 标识），
  连接页新增「自动扫描局域网」按钮、进度、命中 Chip 点选连接与失败排查提示。
- 验证：`lanAddress.test.ts` 6/6、`serverAddress.test.ts` 5/5、`lanScan.test.ts` 10/10；
  android-client tsc 0 错误。详见 `CODE_WIKI.md §65`。

**[2026-12-07] v1.41.1 — 【重点】AI 回复期间滚动被强制锁在底部**
- 用户报障：回复未完成时想上滑看历史，会被立刻拉回底部。
- 根因：`ChatMessageArea` 自动滚动 effect 依赖 `messages` 且无条件 `scrollIntoView`，
  流式每个 chunk 都触发一次。
- 修复：新增 `isFollowingBottomRef`（距底 >200 暂停跟随），effect 不在跟随时跳过；
  点「滚动到底部」或自己刚发送消息恢复；切换角色复位。
  新增纯函数 `distanceFromBottom` / `shouldFollowBottom` / `shouldForceFollowOnNewMessages`。
- 验证：`generatingLabel.test.ts` 8/8；tsc 无本次新增。详见 `CODE_WIKI.md §64`。

**[2026-12-07] v1.41.0 — 生成占位显示知识库命中条数**
- 需求：对话触发知识库检索时，把 `Generating...` 换成 `查询到 X 条知识库，Generating...`。
- 实现：`ChatMessage.knowledgeHits` + `chatReducer SET_KNOWLEDGE_HITS`；
  `requestAIResponse` 开始时清空、步骤 A 检索命中后写入 `vectorContextItems.length`；
  气泡占位改走纯函数 `buildGeneratingLabel`（未命中保持原文案）。
- 验证：`generatingLabel.test.ts` 5/5；tsc 无本次新增。详见 `CODE_WIKI.md §63`。

**[2026-12-07] v1.40.2 — 【重点】辅助模式选项变成角色口吻**
- 用户报障：辅助模式本应返回「用户可能发送的 3 个选项」，实际返回角色（莱西）的台词/行动。
- 根因：旧提示词格式段用“**人物**的动作/语言”，示例未标说话人；角色扮演语境下模型把“人物”
  理解成 {{char}}，且没有“禁止替角色说话”的硬约束。
- 修复：`buildAssistModePrompt(charName, userName)` 新增「视角硬约束」——选项必须由用户第一人称
  「我」说出/做出，禁止替角色说话/行动，附 ✗/✓ 对照示例；PC 注入传 `selectedPersona.name`，
  移动端传 `personaName`；末尾【系统提醒】与补发提示同步加约束。
- 验证：`dialogueRules.statePrompt.test.ts` 26/26；tsc 无本次新增。详见 `CODE_WIKI.md §62`。

**[2026-12-07] v1.40.1 — 【重点】清空对话未清空记忆表格**
- 用户报障：清空对话后，记忆表格数据仍在，下一轮继续注入。
- 根因：`clearChat` 只清消息 + 重置角色数值，从未清记忆；移动端 `/clear` 只删聊天文件；
  表格与叙事记忆是独立存储，删聊天记录不会连带删除。
- 修复：新增 `memory/conversationMemoryCleaner.ts` 一次清 `clearTableData` + `narrativeMemoryStore.clear`；
  新 IPC `memory:clearConversation` 并接线 preload/types/service；PC `clearChat` 与移动端 `handleClearChat`
  共用（LAN 先读 `characterCardName` 再删聊天文件）。
- 验证：`conversationMemoryCleaner.test.ts` 3/3；tsc 无本次新增。详见 `CODE_WIKI.md §61`。

**[2026-12-07] v1.40.0 — 角色状态只升不降：瞬时状态自动回落 + 更新规则重做**
- 用户报障：角色状态只升不降、几轮就触顶；如情欲值在无关话题时也不下降。
- 根因：提示词对无关键只要求 `none`/省略（=不变）且示例全正向；衰减默认关闭；
  旧衰减还会扣回 AI 本轮刚调整的键，并对好感度等关系类一视同仁。
- 修复：`stateDecay` 改为「只回落本轮未提及的键」；瞬时类（情欲/愤怒/疲惫/压力等）
  默认每轮回落 3，关系类（好感/信任/亲密等）默认不回落；新增 `CharacterStateDef.decayStep/decayTarget`
  与状态配置面板「回落」输入；提示词改为微调 ±0~1 / 中等 ±2~4 / 重大 ±5~上限，
  瞬时状态无刺激必须 `-1~-3`，示例改为 `affinity:1;lust:-3`。
- 验证：`stateTrigger.stateDecay.test.ts` 27/27、`dialogueRules.statePrompt.test.ts` 24/24；
  tsc 无本次新增。详见 `CODE_WIKI.md §60`。

**[2026-12-06] v1.39.2 — 【重点】冷启动慢：角色卡重解析 / dev 路由预取 / 主进程产物堆积**
- 用户报障：每次启动很慢，启动后点任何功能都要等很久。
- 取证：自构造 6MB 卡解析约 356ms/张，31 张 11.6s；原列表缓存只在内存，重启重来；
  dev 预取全部 11 路由（Vite 每页 1.4~4s）；`dist/main` 堆积 169 个入口 / 300MB。
- 修复：`characterListCache.ts` 列表元数据按**单张卡** `size|mtime` 指纹落盘（冷启动只 stat，
  未变化的卡复用，新增/修改的卡只解析自己）；首次解析 4 并发 + `setImmediate` 让出事件循环；
  dev 关闭路由预取；`predev/prebuild/preelectron:dev` 清理 dist/main。
- 验证：新增单测 10/10；dist/main 清理实测移除 1490 条目 / 300MB；改动文件 tsc 零新增。
- 注意：升级后**第一次启动仍需完整解析一次**以生成缓存，之后才快。详见 `CODE_WIKI.md §59`。
- ⚠️ 事故：`clean-dist-main.js` 在 dev 运行中执行会删掉 `preload.js`，watcher 不重建未变源文件，
  导致 `window.electronAPI` undefined（`reading 'characterInfoAudit'`）。已加 Electron 运行中跳过保护；
  已重建 `dist/main/preload.js`，重载窗口或重启 dev 恢复。**不要在 dev 运行中手动清理 dist/main。**

**[2026-12-06] v1.39.1 — 【重点】叙事记忆注入时间锚点（角色不再「深夜说早上的事」）**
- 用户报障：注入预览没有时间点，角色时间感模糊，夜深了还在接清晨的话题。
- 根因：默认 lite 协议不要求 when → story_time 恒空；注入端没有「当前时间」锚点；
  历史摘要里的时间词未提取，压缩成 arc 后时间丢失。
- 修复：新增 `shared/utils/narrativeTime.ts`（词表 + indexOf，不用正则）；
  lite/structured 的 when 改为必填；parser/store 缺失时从摘要兜底推断；
  `<memory>` 顶部注入 `【当前剧情时间】` + 延续规则，距最新事件 >6 条判过期；
  arc 保留时间跨度；预览新增「当前剧情时间」标签。
- 验证：`NarrativeMemory.test.ts` 35 + `narrativeTime.test.ts` 5 = 40/40；
  对话组件与 utils 751 通过 / 2 失败（既有 `e2e-performance` 基线）。详见 `CODE_WIKI.md §52 时间锚点`。

**[2026-12-06] v1.39.0 — 移动端对话补齐叙事记忆（数据与设置以 PC 为真源）**
- 需求：手机端作为瘦客户端，聊天/记忆/配置必须存 PC，重点补齐对话功能。
- 服务端：`characterMemorySettings.ts` 读写角色同目录 `.json` 的 4 个记忆字段；
  `sessionConfigStore.load` 以 PC 配置为记忆真源、`save` 写回；
  `dialogue.ts` narrative 模式注入预算化记忆 + 写入协议，剥离 `<memoryEdit>` 后按轮次写入（无标签走兜底事件）；
  新增 `GET /api/chats/:id/memory-narrative`；rollback 同步回退记忆（`cutoff=剩余 user+1`）。
- 共用服务：`memory/narrativeIngest.ts` 统一 IPC 与 LAN 的写入流程。
- 移动端：`fetchNarrativeMemory`；新增只读 `NarrativeMemorySheet`；`ChatScreen` 按记忆模式显示入口并提示回退条数；
  `SessionConfigSheet` 增加记忆模式/自动记录/写入档位/摘要间隔（保存写回 PC）。
- 验证：`mobileMemoryParity.test.ts` 12/12、`NarrativeMemory.test.ts` 34/34、android-client tsc 0 错误。
  按 §七：RN 视觉与真机交互未验证；LAN 端到端 SSE 未单测覆盖。详见 `CODE_WIKI.md §58`。

**[2026-12-05] v1.38.2 — 【重点】修复「吗」反复出现（正例污染）**
- 取证 `ai-service_20261205.log`：system 里同时有负向规则「连续两轮不得问句收尾」与
  去 AI 味 #30 的 ✓ 正例 `"多收一张门票？" → "多收一张门票吗？"`，模型优先模仿正例。
- 修复：#30 正例保持原问句不变；新增 `DIALOGUE_ENDING_GUARD` 放在 system 最末尾，
  明确「不为口语化加吗/呢/吧、一段最多一个问句、优先级高于语气词示例与状态描述」。
- 验证：humanizer + layering 53/53；tsc 496（基线 497）。详见 `CODE_WIKI.md §53 补充 2`。

**[2026-12-05] v1.38.1 — 叙事记忆跟随「卷回到输入框 / 重新生成」回退**
- 入口：`rollbackToMessage` 用「剩余用户数+1」、`retryMessage` 用「被重生成消息前用户数」作为 cutoff，
  调用 `memory:narrative:rollback`；非末条重生成跳过，避免误删后续轮次。
- 存储：`rollbackToTurn` 删 `turn>=cutoff` 事件、按新表 `memory_fact_history` 恢复事实旧值、
  删除覆盖已删事件的摘要；`cutoff<=0` 保护开场事件；旧库无历史时按 `updated_turn` 直接删。
- 验证：记忆单测 27/27（新增 5 例）；tsc 496（基线 497）。详见 `CODE_WIKI.md §52 补充`。

**[2026-12-04] v1.38.0 — 跑团状态属性：继承角色卡 + AI 扩展 + 人工审核**
- 需求：AI 生成设定选卡后，跑团会话要沿用卡片状态与 20 阶段，AI 再扩展，创建前人工审核。
- 实现：参考材料读入 `characterState` 并写「已有状态」；`mergeStateDefs` 卡片状态优先带 stages、
  AI 只追加最多 3 个；`buildGeneratedStateDefs` 保留完整阶段；向导新增「状态属性审核」折叠面板
  （来源标签 / 勾选剔除 / 改初始值与上下限）。
- 验证：`setupGenerator.prompt.test.ts` 8/8；tsc 496（基线 497）。详见 `CODE_WIKI.md §55`。

**[2026-12-04] v1.37.0 — 群聊 AI 生成设定支持选择角色卡 / 世界书**
- 需求：AI 生成设定原先只能手写描述，现改为可选角色卡（≤6）+ 世界书（≤3）+ 目标模式，描述可留空。
- 实现：`GroupChatGenerateSetupRequest` 增 `referenceCharacterPaths / referenceWorldBookPaths / modePreference`；
  主进程 `collectSetupReferenceContext` 读卡与世界书（预算 9000 字），提示词约束「卡必须作为 roles」「世界书为准」；
  归一化层对漏掉/改名的卡片角色强制补位；模型失败兜底也用卡片名占位。
- 验证：`setupGenerator.prompt.test.ts` 5/5；tsc 496（基线 497）；界面待用户实测。详见 `CODE_WIKI.md §54`。

**[2026-12-04] v1.36.3 — 【重点】修复勾选自动记录后仍无内容**
- 取证：`[NarrativeMemory] 注入上下文` 正常但无 `写入完成`；模型回复在 `SUGGESTED_OPTIONS` 处被截断，
  `<memoryEdit>` 从未输出（协议原先写「回复最后」，被排在状态/选项标签之后）。
- 修复：协议改为「正文 → memoryEdit → STATE_UPDATE → SUGGESTED_OPTIONS → 表情」；
  system 最末尾加顺序提醒；无标签时本地兜底写一条 `本轮：<前80字>`（importance=0）。
- 验证：记忆+风格测试 41/41；tsc 496（基线 497）。详见 `CODE_WIKI.md §53 补充`。

**[2026-12-04] v1.36.2 — 【重点】修复对话总以「吗？」结尾**
- 取证 `ai-service_20261204.log` 的 `req-mx7utnus-tk1d3e`：system 里「【剧情推进】…主动提问」+
  角色状态「羞耻心=70 阶段 18：经常使用询问句」叠加，模型把提问当成每轮固定收尾。
- 修复：重写 `buildNarrativeAgencyPrompt`（连续两轮不得问句收尾、禁止把陈述句硬改成「…吗？」、
  一段最多一个问句、状态描述不是台词模板）；`styleFingerprint` 新增连续问句收尾检测，
  最近 3 条 ≥2 条时注入一次收尾提醒。
- 验证：相关测试 31/31；tsc 496（基线 497）。详见 `CODE_WIKI.md §53`。

**[2026-12-04] v1.36.1 — 叙事记忆：自动记录开关、开场事件、按轮次摘要**
- 用户实测预览恒为 0：根因是 narrative 模式隐藏了旧记忆面板，连带把「自动整理」开关藏掉。
  现在记忆页签内直接提供「自动记录记忆（每轮）」Switch，关闭时预览顶部有橙色警告。
- 开场白（`first_mes` 或自动生成）写入一条 `turn=0` 初始事件（前 120 字，本地写入，无额外 AI 请求）。
- 摘要改为按轮次：`compactIfNeeded` 只压「最大轮次 − N」之前的事件，默认 N=10，面板可选 5/10/20/50；
  迁移后压缩走 `compactOldest`。
- 验证：单测 23/23；tsc 496（基线 497）。

**[2026-12-04] v1.36.0 — 叙事记忆（事件时间线 + 事实档案 + 分层摘要）**
- 背景：旧记忆表格要求模型输出「页签/行/字段」三层数字索引，弱模型写不对；
  单行写入 = 读全表 + 删全表重插；注入每轮全量表格且无上限。
- 落地：新增 `NarrativeMemoryStore`（`memory_events/facts/arcs/meta` 三表 + 元信息）、
  无索引写入解析器（lite/structured）、预算化注入构建器（默认 900 / 硬上限 1200；v2.4.8 已扩到 10000）、
  旧表一次性迁移、`memory:narrative:*` IPC、角色配置 `memoryMode/memoryWriteLevel` 与设置面板开关。
- 接线：narrative 模式注入 `<memory>` 叙事块；自动记忆在 system 注入协议，
  模型输出 `<memoryEdit>{...}</memoryEdit>` 后内联落库并从显示内容剥离（sync/async 同一路径）。
- 验证：新单测 20/20；记忆+对话子集 621 通过（2 个既有 `e2e-performance` 失败）；tsc 496（基线 497）；
  CDP 实测写入/去重/容错/注入 72 tokens/编辑/删除/清空全部通过。
- **未完成**：时间线可视化面板、卷回联动、安卓适配、弱模型与性能基准。
- 详见 `CHANGELOG.md` `[v1.36.0]`、`CODE_WIKI.md §52`、`.trae/specs/refactor-memory-table-to-narrative-timeline/`。

**[2026-12-02] v1.35.0 — 角色卡「角色信息 / 对话与指令」字段标题加问号与填写示例**
- 需求：每个输入框 title 旁加小问号，悬浮展示编写示例（重点：示例消息的标签格式）。
- 实现：`FieldEditor` 新增 `hint` 属性统一渲染问号；`CharacterEditModal.FIELD_HINTS`
  覆盖 16 个字段（角色信息 10 + 对话与指令 6）；文案按真实消费链路写（逗号分隔标签、空行分段、
  `{{char}}`/`<START>` 示例；未进入提示词的字段如实标注）。
- 验证：tsc 497 = 基线；CDP 实测 16 个问号，悬停「示例消息」tooltip 含 `{{char}}`、`<START>`。
- 详见 `CHANGELOG.md` `[v1.35.0]`、`CODE_WIKI.md`「角色卡字段填写提示」。

**[2026-12-02] v1.34.0 — 20 阶段「AI 生成 / AI 润色」自定义引导指令 + 失败不再静默**
- 需求：阶段编辑器的生成/润色按钮需要用户自定义引导输入框（与推荐状态按钮一致）。
- 实现：按钮行内联 Input（两个按钮共用、**仅本次弹窗有效**，不写角色卡）；
  `stagePromptUtils.buildStageCustomInstructionSection` 以【用户自定义引导指令（最高优先级）】
  注入两条链路的 system 末尾；与持久化的「数值语义引导 stageHint」分工明确。
- 同时修复：`aiGenerateStages` 由返回 null 改为 `{ stages, error }`，失败/空回复给出可见提示
  （此前表现为「按钮没反应」；实测根因之一是激活引擎 `local-llm` 依赖的 llama-server:8080 不在）。
- 验证：单测 16/16；tsc 497 = 基线；CDP 实测生成与润色请求日志均含自定义指令段；角色卡未写入。
- 详见 `CHANGELOG.md` `[v1.34.0]`、`CODE_WIKI.md`「20 阶段编辑器的自定义引导指令」。

**[2026-11-30] v1.33.1 — 引导输入按分号切分（每段一个独立状态）**
- 需求：输入框内用 `;` / `；` 隔开，每段代表单独一条状态。
- 实现：`splitGuidanceItems` 切分（空段忽略、去重；顿号/逗号不拆）；引导段改为编号清单，
  要求每项各出一条推荐、不得合并/遗漏。
- 验证：单测 11 例；tsc 497 = 基线；CDP 实测「战斗压力；羞耻心」→ 日志显示 `1.` / `2.` 两条。
- 详见 `CHANGELOG.md` `[v1.33.1]`。

**[2026-11-30] v1.33.0 — 「AI 分析角色推荐状态」支持用户引导输入**
- 需求：按钮上支持用户输入，用来引导 AI 生成哪些状态。
- 实现：按钮左侧内联 Input（上限 500、Enter 触发）；提示词抽为纯函数
  `Character/stateRecommendPrompts.ts`；非空引导以【用户引导（最高优先级）】注入 system
  （点名必须覆盖、输出 JSON 格式不变），空引导行为零变化。
- 验证：单测 6 例；tsc 497 = 基线；CDP 实测输入「战斗压力、羞耻心」→ 推荐理由含
  「对应引导中的战斗压力」，日志含引导段；验证后点取消，角色卡文件未变化。
- 详见 `CHANGELOG.md` `[v1.33.0]`、`CODE_WIKI.md`「角色状态推荐 + 用户引导」。

**[2026-11-30] v1.32.0 — 测试连通性自动探测模型元数据并回填（上下文窗口 / 最大输出 token）**
- 用户需求：点击测试连接 → 自动获取模型属性 → 填充引擎配置（如最大 token）。
- 规则（用户拍板）：**强制覆盖**；接口不暴露时**不猜并提示**；**新增 context_window 输入项**。
- 实现：`src/shared/types/aiModelMetadata.ts` + `src/main/services/ai/modelMetadataProbe.ts`
  （`/v1/models`、`/props`、`/api/v0/models`、`/api/show` 四来源）；`ai:probeCapabilities` 并行返回
  `{capabilities, metadata}`；`useAIEngineSettings.applyModelMetadata` 强制覆盖 + 主面板持久化；
  引擎弹窗只回填不落盘；`settingMapper` 补齐 context_window 映射与脏检测。
- 验证：单测 15（探测解析）+ 53（Settings 目录）；tsc 497 = 基线；
  CDP 实测真实网关（无元数据 → 提示未回填、字段未被污染）与假服务（回填 32768/4096 且标注来源）。
- 详见 `CHANGELOG.md` `[v1.32.0]`、`CODE_WIKI.md`「模型元数据探测与自动回填」。

**[2026-11-29] v1.31.3 — 修复 AI 引擎「测试连通性」404（地址已含 /v1）**
- 现象：模型列表能通，连通性测试报 `HTTP 404`，目标 `http://127.0.0.1:5000/proxy/v1`。
- 根因：端点拼接被复制 20+ 份，只有 `ai:listModels` 处理了「地址只带 `/v1`」，
  其余（设置页 testConnection / AIService / ChatEngine / 世界书 / LAN API / 记忆整理…）
  都拼成 `/proxy/v1/v1/chat/completions`。curl 实证 200 / 200 / 404。
- 修复：新增单一真源 `src/shared/utils/apiUrl.ts`（normalizeApiBaseUrl / buildChatCompletionsUrl /
  buildModelsUrl），全部入口改为委托；`AIConfigProvider` 直接返回规范化后的 baseUrl。
- 验证：`apiUrl.test.ts` 14 例 + shared/utils 130 例全绿；tsc 497 = 基线；
  CDP 驱动真实点击「测试连通性」→ 界面显示 182ms 成功。
- 复用入口：`CAFE_CDP_PORT=9333` 时 vite-plugin-electron 会给 Electron 开 CDP 端口
  （见 `vite.config.ts` onstart），可直接用 `Runtime.evaluate` 点按钮。
- 详见 `CHANGELOG.md` `[v1.31.3]`、`docs/FIX_RECORDS.md §7.102`、`LRN-20261129-035`。

**[2026-11-02] v1.20.1 — 修复对话模式假「响应超时」（用户两次反馈才定位）**
- 现象：对话模式反复弹「响应超时 / 重试 / 关闭」，AI 气泡为空白；用户第二次反馈「仍旧响应超时」。
- 事实：`logs/ai-service` 显示这些请求全部成功（`status=200 | total≈80-105s`，回复完整）；
  `响应超时` 文案只来自渲染层 `CharacterDialogueChat.hooks.ts` 的 300s 定时器。
- 根因：定时器只在 `onComplete/onError` 清理；`ChatEngine.cancelRequest()` 置 `isCancelled`
  使终态回调早返 → 取消路径必然泄漏定时器。5 分钟后过期定时器 `cancel` 掉**新请求**，
  智能体路径 `runViaAgentCore` 因 `isCancelled` 丢弃结果且不回调 complete → 空白气泡 + 再泄漏，自我维持。
- 修复：空闲超时（每 chunk 重置）+ `requestEpochRef` 代次守卫 + hook 级句柄全路径清理。
- 状态：代码已改、应用已重启（Vite 5174 + Electron），**尚未提交**；待用户复测确认后再提交。
- 详见 `CHANGELOG.md` `[v1.20.1]`、`CODE_WIKI.md` 末节「对话模式假响应超时与自维持故障链」。

**[2026-10-31] v1.19.3 — 角色一致性改为默认关闭（实测劣化）**
- 用户真实出图反馈：「经过实际测试，加了还不如不加」，劣化表现 = **画风、颜色、人物都不像了**。
- 处置（用户选定「默认关闭，保留能力」）：删除 `SDWebuiConfig.consistencyEnabled` 设置项与设置页开关；
  `AssetGenerateModal` 一致性开关改为本地状态、初始固定 `false`，仅弹窗内手动勾选才注入。
- 保留：IP-Adapter / ControlNet / mask / 固定 seed 全套实现与 6 个预设，手动开启仍可用；
  设置页只剩「IP-Adapter 权重」。
- **教训**：本机底模是 glitch/风格化混合模型，IPA 权重 0.62~0.8 + lineart_anime 会压过提示词，
  表现为画风被拽向参考图、颜色偏、人物走形 —— 一致性注入不适合做「默认行为」。
- 详见 `CHANGELOG.md` `[v1.19.3]`、`docs/SDXL角色一致性方案.md` §8.7。

**[2026-10-31] v1.19.2 — 修复预设 ControlNet 单元被静默跳过 + SDXL 模型落地**
- 缺陷：`resolveConsistencyRequest` 合并预设 ControlNet 单元时未解析 `model`，`buildConditioningControlNetUnits`
  对空 model 直接跳过 → 装了 SDXL ControlNet 也完全无效（`usedConditioning.controlNetUnits` 恒为 1）。
- 修复：新增 `resolveControlNetModelForModule(module, models)`（lineart→lineart/scribble/sketch/anime、
  depth→depth、canny→canny/edge、pose→openpose/dwpose/pose，无命中回退 union）；合并时写入 model。
- 回归：新增 3 条单测，一致性两文件 47 用例全绿；tsc 498 持平。
- 模型落地（本机 Forge `G:\AI\sd-webui-forge-neo`，经 hf-mirror 下载，字节已校验）：
  `models/ControlNet/ip-adapter-plus_sdxl_vit-h.safetensors`(808MiB)、
  `models/ControlNet/controlnet-depth-sdxl-1.0.safetensors`(2386MiB)、
  `models/ControlNet/controlnet-scribble-sdxl-1.0.safetensors`(2386MiB)、
  `models/ControlNetPreprocessor/CLIP-ViT-H-14.safetensors`(2411MiB)。
- **坑**：CLIP 编码器必须放 `models/ControlNetPreprocessor/`（`forge_ipadapter.py:76` 的
  `PreprocessorClipVisionForIPAdapter` 读取位置），放到 `models/clip_vision/` 不生效。
- 已验证（2026-10-31 重启后）：`/controlnet/model_list` 含 `ip-adapter-plus_sdxl_vit-h`、
  `controlnet-depth-sdxl-1.0`、`controlnet-scribble-sdxl-1.0`；`control_types` 的 IP-Adapter / Depth / Scribble
  分类均有 SDXL 项；`module_list` 含 `CLIP-ViT-H (IPAdapter)`。应用侧降级提示应自动消失。

**[2026-10-31] v1.19.1 — 场景预设下沉到生成功能（移出设置页）**
- 用户反馈：「默认场景预设不是应该在各个图片生成功能里面预置吗，不应该放在设置里」。
- 改动：删除 `SDWebuiConfig.consistencyPreset`（`renderer/types/setting.ts` + `shared/settingDefaults.ts`）
  与设置页「默认场景预设」下拉；`AssetGenerateModal.getConsistencyPresetDefaultForMode(mode)` 按模式预置
  （表情 → `edit-subtle`、三视图 → `reference-three-view`、立绘/一般图像 → `reference-fullbody`），
  由独立 effect 在 `open`/`mode` 变化时重置，弹窗内仍可单次临时切换。
- 保留在设置页的只有「启用角色一致性」与「IP-Adapter 权重」（全局偏好）。
- 验证：tsc 498（改动文件零命中）；一致性相关两文件 44 用例全绿。详见 `CHANGELOG.md` `[v1.19.1]`。

**[2026-10-30] v1.19.0 — SDXL 角色一致性管线（IP-Adapter / ControlNet / 固定 seed / 局部重绘）**
- 目标：解决 SDXL 多轮生成与二次编辑中五官、发色、服饰、画风漂移。规格：
  `.trae/specs/implement-sdxl-character-consistency-pipeline/`（spec / tasks / checklist 三件套）。
- 落地：新增 `src/main/services/sdxlConsistencyService.ts`（能力探测 + 6 预设 + 单元构建 + 按键合并脚本）、
  `src/shared/utils/sdxlPromptSpec.ts`（特征分桶/加权限幅/负面基线）；`sdGenerationService` 接入
  `consistency` 块（txt2img/img2img 注入 `alwayson_scripts`、img2img 补 `seed`/`mask`、回传
  `usedConditioning`）；`checkStatus` 回传能力；前端 `AssetGenerateModal` + `SDWebuiSettings` 接线。
- 无 SDXL IP-Adapter 时**自动降级为「固定 seed + 特征 tag」**，绝不挂 SD1.5 单元。
- 真实 Forge 实测（`127.0.0.1:7860`，`seed=20261030`）：txt2img 三张 base64 长度完全一致（种子确定）；
  img2img 23/25、局部重绘 24/25 达标；**已知偏差**：底模 `molKeunMix_deepblueV2EPS` 是 glitch 风格
  混合模型，txt2img 出故障艺术，换常规动漫 SDXL 底模后需按文档 §8.2 复评。
- 文档：新增 `docs/SDXL角色一致性方案.md`（826+ 行）；`docs/提示词工程.md` 增补角色特征锁定规范；
  `docs/user-manual.md` 增补一致性设置。
- 验证：一致性三件套单测 63 用例全绿；tsc 498 与基线持平。

**[2026-10-29] v1.17.2 — 底线规则统一更正（配合演出但不情愿 + 好感/信任大幅下降）**
- 用户反馈：v1.16.8 的「底线约束」让 AI 走向另一个极端（生硬拒演、中断场景）。
- 统一口径（五处提示词同步）：① AI **会配合演出**（不拒绝、不中断场景）；
  ② 但**明显不情愿**（抗拒/委屈/勉强/冷淡/沉默/心理代价），不得把越线写成享受；
  ③ 好感度、信任等关系类数值**必须大幅下降（单轮至少 2，通常 3~5）**，禁止上升/`none`/持平；
  ④ 80% 越线例外保留。
- 改动：`dialogueRules.buildCharacterCoreConflictRules` / `buildStateBehaviorPrompt` /
  `buildStateUpdateInstruction`、`promptCore` 裁决例外句与 `buildPersonaSection`；单测断言同步更新；
  spec 追加「统一更正」章节。
- 验证：4 个受影响测试文件 **47 用例全绿**；tsc 真实报错 **498** 与基线持平。
- 详见 `CHANGELOG.md` `[v1.17.2]`、`docs/FIX_RECORDS.md` §7.101。

**[2026-10-29] v1.17.1 — 修复智能体路径无思维链输出 + 强化回复字数下限提示**
- 用户反馈：① 部分模型忽略「对话模式 AI 参数 → 回复长度引导」（deepseek-v4.1-flash 忽略，
  gemma 系列遵循）；② deepseek-flash 把「思考内容处理」设为**折叠**却完全没有思维链输出。
- 根因 A：主进程 `AIService.callChatAPI/streamChatAPI` 思维链注入三处缺陷——判断字段
  `config.enableChainOfThought` 未被 `AIConfigProvider` 返回（恒 undefined）、参数写成**顶层**
  `enable_thinking`（llama-server 静默忽略）、不读 `thinking_mode`；取证日志
  `[ai-service] req-mvsyi382-jf7uav`（带 tools 的智能体请求）**无 `chat_template_kwargs`**。
- 根因 B：`ChatEngine.runViaAgentCore` 只订 `agent.onToken`，`delta.reasoning_content` 被丢弃，
  agent IPC 无 reasoning 通道 → 折叠块恒空。
- 修复：新增 `AIService.applyThinkingParams`（与 ChatEngine 同协议、嵌套 `chat_template_kwargs`）；
  `AIConfigProvider` 补暴露 `thinkingMode`/`capabilities`；reasoning 全链路打通
  `streamChatAPI(onReasoning)` → `AIServiceAdapter` → 新 IPC `agent:reasoning` → `preload`
  `agent.onReasoning` → `electron.d.ts` → `runViaAgentCore` 调 `reasoningCallback`（完成补 `('', true)`）。
- 字数引导按用户选择「只加强提示词」：日常模式改为「通常 X 字左右，且不得少于 X 字（硬性下限）」，
  保留反填充约束；**未做**生成后字数检测/自动续写/整条重写。
- 验证：`PromptBuilder.lengthGuidance.test.ts` 23 用例全绿；tsc 真实报错 498 与基线持平。
  ⚠️ 运行时仍需用 deepseek-flash 实际对话一轮确认折叠块有思考内容。
- 详见 `CHANGELOG.md` `[v1.17.1]`、`docs/FIX_RECORDS.md` §7.100。

**[2026-10-29] v1.17.0 — 状态配置改显 AI 定义原因、下线角色卡「世界书关联」页签**
- 用户原话：把「阶段定义」按钮后的输入框去掉，改为点击「AI 定义角色初始值」后 AI 返回的定义原因；
  并去掉「世界书关联」页签及相关代码（"没什么用"）。
- 实现：`CharacterStateDef` 新增可选 `initialValueReason`；`aiInitialValues.ts` 提示词改为
  `{ "value": n, "reason": "…" }`，新增 `parseInitialValueResults` 返回 `{values, reasons}`
  （`parseInitialValues` 保留为兼容入口）；面板与首轮对话自动补全两条链路落值+落理由；
  面板同位置渲染「AI 定义原因：…」省略号文本 + Tooltip，手动改值即清空理由。
- 下线页签：删 `WorldBookRelationPanel.tsx` 整文件 + `CharacterEditModal`/`CharacterManager` 的
  relations 状态、保存调用与 props；页签回到四个。
- **⚠️ 后端保留**：`characterService.getWorldBookRelations/setWorldBookRelations`、IPC、
  对话检索 `CharacterDialogueChat.hooks.ts:1277` 消费、`worldBookPaths` + `stateTrigger` 均未动。
- 验证：38 用例全绿；`tsc --noEmit` 498（原基线 508，无新增错误）；界面核对未强制（用户曾说"不用测了"）。
- 详见 `CHANGELOG.md` `[v1.17.0]`、`docs/FIX_RECORDS.md` §7.99。

**[2026-10-29] v1.16.8 — 修复对话模式违反角色底线时 AI 讨好配合、好感度不降反升**
- 用户反馈：对角色做违反其设定底线的事，AI 配合演出且所有数值上升
  （取证 req-ca27ffb80fef：明文底线「莱西拒绝孩子在场时的公开性关系」被违反后输出 `affinity:1`）。
- 根因四层：① 裁决顺序「示例 > 角色设定」无底线例外（该卡示例恰含孩子在场场景）；
  ② 状态更新方向由模型自由裁量；③ 高淫乱阶段行为「顺从」压制拒绝；④ 冲突规则缺明文底线锚点。
- 修复：提示词四处条款（【底线约束】段 / 裁决顺序例外句 / 底线事件方向约束「违反必降 ≥3」/
  状态驱动层按 80% 阈值动态分支）。
- **用户补充规则**：亲近类数值（好感/信任/淫乱值）超量表顶端 80%（严格 >0.8）时可越过任何底线；
  ⚠️ 例外键已按语义收窄（`BOUNDARY_EXCEPTION_LABEL_PATTERN`）——理智/疲惫/压力等键长期 200，
  若任意键可触发则底线约束永久失效。
- 验证：39 用例全绿 + tsc 508 基线；运行时对话验证经用户明确豁免（「不用测了」）。
- 详见 `CHANGELOG.md` `[v1.16.8]`、`docs/FIX_RECORDS.md` §7.98。

**[2026-10-28] v1.16.7 — 修复运行中新增的 LoRA 选不到**
- 用户反馈：`models\Lora\Qwen\adapter_model.safetensors` 放进去后应用里选不到。
- 根因（两层叠加）：① Forge **只在启动时扫描** `models/Lora`，运行中新增文件不在
  `GET /sdapi/v1/loras` 里（实测 518 条不含）；② `LoraSelectModal` 按 endpoint 缓存列表，
  endpoint 不变则整个应用生命周期不再请求。
- 修复：`loraService.fetchLoraList` 先 `POST /sdapi/v1/refresh-loras`（10s 超时、失败不阻断）；
  `LoraSelectModal` 删除 `loraCacheRef`，每次打开都重新拉取；搜索匹配 `name + alias + path`。
- 验证：真实 Forge 上跑 `fetchLoraList` → `refresh-loras status: 200`、`Got 519`、
  `hasAdapter=true`；临时测试已删除。主进程 bundle 含 `refresh-loras`，Electron 已重启。
- 详见 `CHANGELOG.md` `[v1.16.7]`。

**[2026-10-27] v1.16.6 — 修复首轮人设弹窗只剩「通用人设」**
- 用户反馈：`first_mes` 为空的卡能选全部用户人设，`first_mes` 非空只能选「通用 user」。
- 静态排查：弹窗/开场白加载链路**都不按 `first_mes` 过滤人设**，差异在"弹窗打开时 personas 是否已加载"。
- 根因：`usePersonas()` effect 依赖 `[]` 只加载一次；`[characterCardId]` reset effect 的 cleanup
  调 `endSession()` 把 `personas` 清空（`personasLoading` 置 true）→ 卡 ID 变化后列表永久为空；
  弹窗里「通用人设」是硬编码项、无 loading 占位 → 外观就是"只有通用可选"。
- 修复：`usePersonas(sessionKey)` 随角色卡 ID 重载；弹窗新增 `loading`（加载中禁用选项 + 占位 +
  空态提示）；`CharacterDialogueChat` 传 `chat.personasLoading`。
- 验证：Reina（`first_mes` 838 字、无 chat 记录）开新对话，弹窗完整列出全部用户人设（截图取证）；
  验证后已删除 `chats/Reina.json`、`chats/Reina/`、`state/Reina.json` 恢复未开局状态；tsc 508 基线一致。
- 详见 `CHANGELOG.md` `[v1.16.6]`、`docs/FIX_RECORDS.md` §7.97。

**[2026-10-26] v1.16.5 — 自动开场白同质化治理（取消示例取样，示例全量进 system）**
- 用户反馈：同一角色每次开局开场白几乎逐句重合（`"嗯，快过来，给姐姐抱抱嘛。"`），
  已从角色卡删除「慵懒」相关内容仍无改善。
- 日志取证（`logs/ai-handler/ai-handler_20261025.log`）：
  - 13 次开场白输出骨架一致（L677/L817/L1006/L1092/L1220/L1308/L1590/L1776/L1862/
    L1948/L2034/L2126/L2222/L2337）：午后阳光 → 瘫沙发 → 半闭眼 → 白T恤 → 尾巴 →
    听到开门声 → 拍拍空位 → 「快过来，让姐姐抱抱」。
  - SYSTEM(L2322) 与 USER 卡(L2326) 中 `慵懒` 均为 **0 次** → 卡已删干净，问题不在卡。
  - 根因：`buildExampleVoiceProfile` 的 `samples` 固定 `turns.slice(0, 2)`，
    24 轮 / 9 个情景里永远只取到情景一「带同学回家做客」；首条还是「空 user + `情景一：`标题」伪轮。
- 修复（用户要求「不取轮，让 AI 自由发挥，示例只作参考，全部放 system」）：
  - `exampleDialogueProfile.ts`：删除 `<sample_dialogue>` 渲染与 `samples` 取样；
    保留统计画像（句长/句尾/称呼/动作密度/反应）；示例原文 `rawSample`（≤2000）仅供语言判定。
  - `firstMessagePrompts.ts`：示例对话从 user 移到 system 的 `<example_dialogue>`（全量），
    注明「仅作说话方式与行为习惯参考，不要照抄场景/情节/台词」；规则 3 改「参考」，
    规则 9 要求开场情景由 AI 自由选择。
- 验证：`firstMessagePrompts.test.ts`(20) + `exampleDialogueProfile.test.ts`(24) +
  `voiceConsistency.test.ts`(9) + `voiceProfileInjection.test.ts`(5) 全通过；tsc 508 与基线一致。
- ⚠️ 返工教训：第一版做了「跨情景取样」，用户否掉——不要替模型挑样本，
  只给统计画像 + 全量示例作参考，模板化才会消失。
- 遗留（用户自行处理）：卡里 `干嘛`→`干什么`，即可消除画像口头禅「嘛」。
- 待用户：重载后重新开局，确认开场白不再复用"回家/进门"场景。

**[2026-10-25] v1.16.4 — 对话配色主题可读性修复（8 套配色全量校准）**
- 用户反馈：sage（绿色）主题下用户气泡文字看不清（截图：台词浅橙、动作浅蓝灰落在绿底上）。
- 实测：用户气泡沿用 `--pal-primary` 渐变，白字对比度 sage/sepia/slate 仅 1.7-3.2:1；
  气泡内语义色（`--pal-dialogue`/`--pal-action-color`）在暗色主题是浅橙/浅紫，对比度 ≤2.2。
- 修复：
  - 新增 `--pal-solid`/`--pal-solid-2`（每套配色按白字 ≥4.6:1 校准），
    统一切换用户气泡/发送按钮/配置面板选中按钮/用户头像；`--pal-primary` 不变。
  - 用户气泡内台词/动作高亮改为 `--chat-bubble-user-color` 派生（白 + 白半透明底/色条），
    不再使用只对深色助手气泡有效的浅色语义色；气泡内时间戳改 72% 白。
  - 亮色主题 `--pal-text-2`、`--pal-accent-2` 加深至 ≥4.6。
- 验证：8 套配色复算全部达标（正文 ≥9.79 / 次要 ≥4.65 / 气泡白字 ≥4.63）；
  临时 Vite 验证页（已删除）截图 8 张卡片，确认无不可见文字。
- 待用户：重载后在应用内确认 sage/sepia/slate 的亮/暗效果。

**[2026-10-25] v1.16.3 — 自动开场白 150 字过短：抬下限 + 情景三要素**
- 用户诉求：首轮（自动开场白）生成字数过少，不符合「为本轮对话中的 AI 角色和用户人设设定详细情景」。
- 日志取证：`req-1792939918725-lcvu2zoa`（22:51:58）system 1215 字符，命中旧规则「100 到 260 字」，
  实际输出 150 字符（一句招呼 + 两个动作）。
- 改动（仅 `firstMessagePrompts.ts`）：字数 100-260 → **400-700**；规则 4 改为情景三要素
  （环境细节 / 角色状态与动作 / 互动契机），禁止"只写一句招呼、一个孤立动作或纯心理独白"；
  user 末句「第一句话」→「第一条消息」。角色卡编辑页 first_mes（50-200 字）按用户选择未动。
- 验证：`firstMessagePrompts.test.ts` 19 例 + `voiceProfileInjection.test.ts` 5 例通过；
  `tsc --noEmit` 508 个 error（基线一致）；dev server 模块含新文案。
- 待用户实跑：重载后重新生成开场白，核验 400-700 字且含环境/状态/互动契机。

**[2026-10-25] v1.16.2 — 对话场景剔除 #28 补助词 / #33 加语气词（用户追加纠正）**
- 用户诉求：#28「多用口语助词」与 #33「人物对话多用语气词」不适用于 RP——有的角色爱用语气词、
  有的角色说话就是干净短句，不能一概而论；台词用不用语气词/助词**完全以角色卡示例消息为准**。
- 改动（只动对话场景）：
  - `humanizerPolish.ts` 新增 `omitZhRuleSections(text, omitIds)`（按行首 `#NN ` 切分过滤，
    找不到标记则原样返回），据此生成 `HUMANIZER_DIALOGUE_NATURAL_ZH_RULES`（剔除 [28,33]），
    块标题同时标注剔除原因与"以示例为准"；`HUMANIZER_DIALOGUE_CORE` 改用它。
  - 不复制规则文本、只做过滤，避免"改一处漏一处"的规则漂移。
  - 润色 / 世界书 / 小说 / 角色卡字段生成仍走 `HUMANIZER_RULES_CORE` 全量 #28-#40。
- 体量：对话 humanizer 块 6358 → **5605 字符**（-753）；实测标题只剩 #29-#32、#34-#40。
- ⚠️ 测试坑：`#28`/`#33` 编号仍出现在"不适用"说明里，断言必须匹配完整标题
  （`'#28 多用口语助词'` / `'#33 人物对话多用语气词'`），用 `'#28 '` 前缀会被说明文字误命中。
- 验证：`humanizerPolish.test.ts` 38 例 + `voiceConsistency.test.ts` 9 例通过；
  CharacterDialogueChat `utils/__tests__` 9 文件 148 例通过；`tsc --noEmit` 508 个 error（基线一致）。
- 待用户实跑：`Ctrl+R` 重载后发一轮对话，核验 humanizer 块只含 RP 词表 + #29-#32/#34-#40，
  回复的语气词/助词习惯跟随示例。

**[2026-10-25] v1.16.1 — 对话去AI味规则不再压制角色示例（做减法）**
- 用户诉求：对话模式《RP文本高频AI腔——发现即改写》提示词污染了角色示例消息，
  要求 AI 在符合示例的前提下兼顾去AI腔（示例是用户手工维护的权威语料）。
- 日志取证：`logs/ai-service/ai-service_20261025.log` 的 `req-mvnr4vh6-0tjli1`（19:36）是当日
  唯一同时带画像与 humanizer 的对话请求；system 24150 字符，humanizer 块 **10196 字符（42.2%）**，
  画像 1906、示例 6828；示例原文含「一丝不挂」而词表把裸「一丝」列为必改 → 规则在改写示例本身。
- 改动（不新增规则条目）：
  - `humanizerPolish.ts` 新增 `HUMANIZER_DIALOGUE_CORE`（RP 词表 + #28-#40）；
    对话变体不再注入 27 模式完整指南（约 4000 字符），其余四个场景仍用全量 `HUMANIZER_RULES_CORE`。
  - 对话块首加「适用边界｜示例优先」：示例/画像/历史对话中的用词、句长、动作密度、口头禅、
    称呼、语气词一律保留原样（固定搭配命中词表也不改），冲突时以示例为准。
  - `voiceConsistency.buildVoiceFeedback` 末尾补「示例里的说话习惯不要为了去 AI 味而改掉」。
  - 结果：humanizer 块 10196 → 6358 字符（-37.6%），对话 system 占比 42% → 约 31%。
- 验证：4 个测试文件 87 例通过；`tsc --noEmit` 508 行（基线一致，改动文件 0 错误）；
  dev server 已重启，5174 模块含新常量与声明。
- 未做（另立后续）：画像 `<example>` 切分修复、humanizer 注入位置前移。
- 待用户实跑：发一轮对话后核验新请求的 humanizer 块只剩词表 + #28-#40，回复保留示例短句。

**[2026-10-25] v1.16.0 — 图片生成「反馈驱动的智能重生成」**
- 用户诉求：素材生成弹窗的「重新生成」不要直接重跑，先弹居中模态收集「哪里不满意」，
  由 AI 依据「用户反馈 + 原始生成参数 + 上一次提示词」修正提示词后再出图。
- 实现：
  - `AssetGenerateModal.tsx`：新增 `feedbackOpen` / `feedbackText` / `feedbackLoading` / `feedbackPromptRef`；
    `handleRegenerate` 有结果时只开弹窗（无结果仍直接重试，首次生成路径零改动）；
    `handleConfirmFeedback` 拼参数串 → 调 `characterForm.revise` → 写一次性 ref → 复用 `handleSingleGenerate`；
    居中 Modal（TextArea 5 行 / maxLength 500 / showCount / autoFocus，取消 + 确认重生成），
    遮罩 / 取消 / ESC 可关，空输入 `message.warning`，修正中禁用关闭与输入。
  - 主进程 `characterFormAnchorService.revisePrompt` + `buildRevisionSystemPrompt`：
    三段输入（上一次提示词 / 原始参数 / 用户反馈），只改反馈涉及部分，其余保持；
    `promptFormat` 双格式 —— Qwen `natural`（中文自然语言）/ SDXL `tags`（英文 Danbooru 标签）。
  - 通道：`character-form:revise`（handlers / preload / electron.d.ts）。
- **⚠️ 关键决策**：反馈重生成**跳过第 ③ 步 `composePrompt` 融合** —— 融合会整段重写提示词，
  把用户要求的修改覆盖掉；代价是本次不重新分析参考图（沿用上一版已写入的形态 / 画风锚点）。
- 验证：临时 vitest 2 条（system/user prompt 内容 + 空反馈短路，已删除）；`tsc --noEmit` 613 行基线、
  本功能 0 错误；`dist/main/index-*.js` 含 `character-form:revise` / `Danbooru`；Electron 已重启；
  Vite 5174 提供含 `promptFormat` 与「确认重生成」的渲染层代码。
- **仍需用户实跑**：填「腿太粗了」→ 确认重生成 → 控制台 `[AssetGenerateModal] 反馈修正后的提示词:`
  应显示腿部描述被改写、其余保持，且新图替换展示。

**[2026-10-25] v1.15.2 — 初始消息两条路径同步「示例对话画像」约束**
- 用户诉求：v1.15.0 的一致性逻辑也要覆盖初始消息 —— ① 角色卡内置 `first_mes`；② 内置为空时自动生成。
- 实现：
  - `utils/exampleDialogueProfile.ts`：`buildExampleVoiceProfile` 新增 `firstMessage` 入参（按空行切段、
    剥离「角色名：」前缀后并入角色台词统计）；动作密度分母 = 轮数 + 开场白段数；新增 `firstMessageIncluded`，
    画像头 `source` 动态 `mes_example` / `mes_example+first_mes`。
  - 内置路径：`promptCore.ts`（`buildCharacterContext` 接收 `first_mes`）+ `promptTypes.ts` +
    `usePromptBuilder.ts`（`mapCharacterInfoToPromptInfo` 透传并纳入依赖）。
  - 自动生成路径：`firstMessagePrompts.ts`（system 最前部注入画像块、规则 3 改「严格遵循」）+
    `characterFirstMessageAI.ts`（生成后 `checkVoiceConsistency`，命中硬违规最多重写 1 次）。
- 验证：`exampleDialogueProfile`(23) / `firstMessagePrompts`(18) / `voiceConsistency`(9) /
  `voiceProfileInjection`(5) 全通过；`PromptBuilder.*` + `e2e-character-consistency` 186 通过；
  `tsc --noEmit` 508 行（基线一致，改动文件 0 错误）。
- 真实角色卡取证（PNG chara → 真实装配函数）：`Loona` 内置 `first_mes` 路径 → `source="mes_example+first_mes"`；
  `Lynne`（空 `first_mes`）自动生成路径 → system 含最高优先级画像块；`神秘别墅`（两者皆空）→ 无画像块（回退旧行为）。
- ⚠️ 未做：实际调用本地引擎生成开场白（两条路径各需一次），需用户实跑确认日志
  `[VoiceConsistency] round=… violations=… result=…`。

**[2026-10-25] v1.15.1 — 修复「无初始消息自动开场白」完全不生效**
- 根因（⚠️ 重点）：`buildFirstMessagePrompt` 对 `mesExample` 直接 `.trim()`，而 v2/v3 卡的
  `mes_example` 运行时是 **`string[]`** → `TypeError` 在 `try` 之外抛出，被只有 `finally` 的回调吞掉，
  表现为「选完人设、弹窗关闭、既无开场白也无报错」。修复：新增 `toText()` 归一化；提示词构建移入 `try`。
- 详见 `docs/FIX_RECORDS.md` §7.88（编号重复，内容对应 v1.15.1）。

**[2026-10-25] v1.15.0 — 示例对话画像：角色一致性四层防线（对话示例权重高于描述性设定）**
- 用户诉求：AI 回复严重偏离角色卡示例对话，出现角色割裂/出戏。要求从 `mes_example` 提炼说话方式、
  动作习惯、反应逻辑，并以**高于通用角色描述**的优先级注入；同时验证"系统提示字段 vs 历史后指令字段"载体。
- 根因（4 条，⚠️ 重点）：① 原 `<example_dialogue style_only="true">` 把示例降权为"只学语气"；
  ② `<priority_note>` 裁决顺序里没有示例；③ `post_history_instructions` 从未进入对话链路（0 引用）；
  ④ `ContextTruncator` 的 depth=4 锚定是 `role:'system'`，被 `ChatEngine.sanitizeChatHistory` 无条件剔除
  → **从未送达模型**（本次只在调用点加注释留痕，不修）。
- 载体结论：`system_prompt` = 主载体；**最后一条 user 消息副本** = 唯一可靠历史后载体；
  历史内 system 消息 / `post_history_instructions` 均不采用。
- 实现（4 层）：`utils/exampleDialogueProfile.ts`（解析 + 确定性画像 + 块渲染 ≤1200 / 锚定 ≤160）；
  `promptCore.ts` 把 `<character_voice_profile priority="highest">` 放在 `<role_identity>` 之前 +
  `priority_note` 改为「示例对话特征 > 角色设定 > …」+ 原始示例去 `style_only`；
  `hooks.ts` 每轮在最后一条 user 消息副本追加 `[角色语音提醒]`；
  `utils/voiceConsistency.ts` 生成后硬违规校验 + 最多 1 次纠正重试（检测顺序：禁词合规 → 一致性 → 去重）。
- 取证点：`[VoiceProfile] 示例画像已构建…` / `[VoiceProfile] 语音提醒已注入…` /
  `[VoiceConsistency] round=… violations=… retries=… result=…`。
- 验证：新增 31 条测试 + 相关既有 64 条全绿；`tsc --noEmit` 508 行（低于 614 基线，新增文件 0 错误）；
  Vite 5174 实例对两个新模块与 `promptCore.ts` / `hooks.ts` 均返回 200（真实 transform 通过），
  Electron 已随本次 `npm run dev` 重启。
- **真实模型冒烟（2026-10-25，不写用户聊天记录）**：真实卡 `Loona`（`mes_example` 为 307 项数组）+
  真实组装链路直连 `127.0.0.1:5000` 跑 2 轮 → 画像 `examples=27/avgLineChars=7`，两轮 `clean=true`
  （仅软 `length-drift`，不重试），回复带「嗯——」「呼——呼——」「啧」、短句 + 动作、称「你」、
  犬齿/尾巴/红巩膜等卡面细节。
- **仍需用户实跑**：App 内真实对话观察 `[VoiceProfile]` / `[VoiceConsistency]` 三条日志
  （日志只在 App 对话链路产生）。

**[2026-10-25] v1.14.0 — first_mes 为空时自动生成开场白 + 首轮人设选择框 UI 修复**
- 角色卡 `first_mes` 为空（含纯空白）时，首轮选人设后自动生成开场白并落库
  （`firstMessagePrompts.ts` + `characterFirstMessageAI.ts`，超时/失败不落半截文本）；
  开场白初始态度与人设匹配基调一致。
- UI：首轮人设选项由 antd `Button` 改为可点击 div（Button 的 `white-space: nowrap` 导致长文本溢出、弹窗撑爆）。
- 验证：`firstMessagePrompts.test.ts` 13 用例；`tsc` 509 基线不变。

**[2026-10-25] v1.13.4 — 一般图像允许 AI 润色用户描述**
- 用户要求：general 模式下用户填了补充描述时，AI 可润色背景/动作/表情（洗澡 → 卫生间里洗澡）。
- 改动：`ComposePromptParams.allowEnrich`（仅 general）切换融合规则 #1 为「保留核心意图 + 允许补充细节」；
  取消该类角色「无增量不融合」早退；general framing 同步写入润色许可；preload/electron.d.ts/两处调用点贯通。
- 验证：4 个相关测试文件 75 条全绿，`tsc --noEmit` 614 行基线不变；`dist/main/index-*.js` 含新规则
  且 Electron 于 00:45:32 重启；Vite 已提供 `allowEnrich`（2 处调用）。
- 待用户实跑：general 填「角色正在洗澡」看是否自动补出卫生间/水汽等细节。

**[2026-10-25] v1.13.3 — 一般图像解除「半身景别 / 面部重点」约束**
- 用户纠正：general 模式仍写死「半身景别…面部表情是画面的重点」，要求未填描述时由 AI 随机设计场景与动作。
- 根因：`buildQwenSceneSpec('general')` 的 framing 误带了 expression 的景别约束。
- 修复：general framing 改为开放描述（景别/视角/构图/动作不限，有补充描述则照它、没有则自行设计）；
  intent/background 不变。极简模式空描述兜底由「图中的动作」改为「自由设计一个自然的场景与动作」。
- 验证：5 个相关测试文件 90 条全绿；`tsc --noEmit` 614 行基线不变；临时 dump 确认旧句子已消失、用户描述仍追加在末尾。

**[2026-10-25] v1.13.2 — 表情符号提示统一化为通用句式**
- 用户要求：各表情的符号提示统一改为「适合于 XX 表情的符号，如没有可以不添加」。
- `buildQwenSceneSpec('expression')`：符号句改为 `画面中可以添加适合「{中文表情名}」表情的符号，如没有可以不添加。`；
  第 4 参 `emotionKey` → `emotionLabel`（无 label 退化为「适合当前表情的符号」）。
- 删除 `qwenEmotionSymbols.ts` + 其测试（引用扫描后生产代码零引用），符号有无交还模型。
- 验证：35 个测试文件 551 条通过（仅 `e2e-performance` 2 条因 better-sqlite3 原生模块加载失败，
  基线即红、与本次无关）；`tsc --noEmit` 614 行基线不变。

**[2026-10-24] v1.13.1（工作区，未提交）— 【重点】表情提示词补表情名称 + 「31 张表情是同一张脸」**
- 用户严批：表情提示词里**没有表情名称**，模型不知道要画哪种情绪。根因：`describeEmotion` 命中
  `EMOTION_ZH_PHRASE` 时把 `label` 整个丢弃 → 改为 `表情是「{名称}」，{神态描写}`（自定义情绪保留兜底）。
- 用户要求逐项审核 Lynne 全部 31 张表情（`appData/data/character-expressions/0ec945bef7d3235b/`，
  20:39–23:41 生成，早于名称修复）：达标 10 / 部分达标 10 / 不达标 11；共通病灶是**同一张半闭眼闭嘴脸**，
  只靠问号/爱心/汗滴区分。画风与角色一致性正常。
- 根因 A（决定性）：表情提示词最后一句「幅度克制，不要夸张地睁大眼睛、不要做出与这一基调不符的表情」
  把 `personaClause`（Lynne：懒散、总是半闭眼）当硬约束，压平所有情绪。已重写为「气质只定浓度，不得削平面部动作」。
- 根因 B：`EMOTION_ZH_PHRASE` 31 条只写「神情/眼神」，无嘴形与眉毛 → 全部补写「眼睛开合/眉毛方向/嘴形」三要素。
- 根因 C：expression framing 新增区分度约束——嘴形与眉眼必须随情绪变化，仅靠符号区分不算数。
- 验证：4 文件 74 条测试全绿；`e2e-performance` P95 基线即失败（环境噪声，无关）。
  生效判据（需实跑）：重生成 anger / grief / joy，不看符号也能读对情绪。

**[2026-10-24] v1.13.0（工作区，未提交）— 批量表情生成同步单张管线 + 全选 + 生成中实时预览**
- `handleBatchStart` 重写：渲染层逐张循环，Qwen 走 `compose` 融合 → `generateQwenWithReferences`
  （参考图 + 画风锁 + seed），非 Qwen 走 `generateExpression`；全选 = 31 预置 + 自定义。
- 新增 `BatchItem` / `batchItems` / `batchCancelRef`，生成中显示缩略图网格（三态），完成态保留。
- 已删除死代码：`sd:generateAllExpressions` / `sd:cancelGeneration` / 进度事件 / `isCancelled` /
  `safeSend` / preload 与 d.ts 声明 / 组件卸载清理监听器 effect。
- 坑：`buildQwenReferences` 声明在 `handleBatchStart` 之后，放依赖数组会 TS2448（已用注释 + eslint-disable 规避）。

**[2026-10-24] v1.12.9（工作区，未提交）— 【重点】极简生成：负面词无效 + 立绘被当成图片补全**
- 根因 1（负面词无效）：`G:\AI\sd-webui-forge-neo\backend\diffusion_engine\qwen21.py:60-87`——开启参考图后
  正/负 prompt 都走 `get_learned_conditioning_with_image`，文本由 Qwen3-VL 8B 当「指令」编码，**无独立排除通道**。
  → 极简模式删除 `QWEN_MINIMAL_NEGATIVE_PROMPT`，`negativePrompt: ''`，文字压制写进正面句末。
- 根因 2（图片补全）：Qwen 2.1 参考图模式本质是 **Edit**（`qwen21.py:125-131` + `78-87` 把 ref latent 拼进 DiT 序列；
  `shared_options.py:264` info = "enable Edit ; disable img2img"）。「将图中角色替换为全身立绘」是编辑指令 →
  保留上半身、补画下半身。
  → 立绘/三视图/一般图像改为「参考外貌与画风，重新绘制全新…，从头到脚完整可见」；表情保留编辑语义。
- 残留限制：半身参考图下 Edit 仍倾向沿用取景，最有效的替代是让**全身参考图**当极简模式第一张。

**[2026-10-24] v1.12.8（工作区，未提交）— 极简生成补「压制文字与文本框」负面词**
- 用户要求：「极简模式下再加上不携带文字和文本框的负面提示词限制」。
- 新增 `QWEN_MINIMAL_NEGATIVE_PROMPT`（`AssetGenerateModal` 顶部）：文字/文本/文字框/文本框/对话框/
  对话气泡/字幕/标题字/水印/签名/logo/漫画分镜框；`handleMinimalGenerate` 的 `negativePrompt` 由空串改用它。
- 只压制文字类元素，不追加角色/质量类负面词（保持对照基线纯净）；按钮 Tooltip 同步说明。

**[2026-10-24] v1.12.6（工作区，未提交）— 【修复】极简生成输出多个角色**
- 现象：极简模式输出 4 个人（勾了 4 张参考图）。
- 根因：`buildQwenReferences()` 把多张图全部交给 ImageStitch → 拼成一张画布 → 极简指令无构图约束，
  模型照抄拼接画布的角色数量。**不是参数发错**。
- 修复：`handleMinimalGenerate` 内 `const qwenRefs = allRefs.slice(0, 1)`（极简模式只取第一张参考图）；
  正式四步管线与 `qwen21ReferenceBuilder` 的拼接/去重逻辑未动。
- 日志：`references` 字段标注「仅取第一张，已忽略 N 张」。

**[2026-10-24] v1.12.5（工作区，未提交）— 素材生成「极简生成」对照按钮**
- 用户要求：「在生成按钮旁边设置一个极简生成的按钮…简单的提示词：将图中角色替换为 XX 表情/XX 动作…
  不添加其他说明和后续的 AI 分析等逻辑，我想试试这种效果如何」。
- `AssetGenerateModal.renderParamsColumn()` 生成按钮右侧新增「极简生成」（仅 `useQwen` 渲染）。
- 按模式拼一句指令，跳过四步管线 ②③、不注入特征/性格/画风锁/负面词、不带 LoRA
  （`selectedLoras: []`），直接调 `sd.generateQwenWithReferences` 只发「该句 + 参考图」。
- 无参考图 → `message.warning` 中止；结果复用 `generatedImages` / `sentPrompts` / `sentSeeds`；
  日志 `[AssetGenerateModal] 极简生成完成: {minimalPrompt, references, requestedSeed, actualSeed}`。
- 踩坑：`singleEmotionLabel` / `threeViewSlotLabel` 声明在回调之后，放进 useCallback 依赖会触发 TS2448（TDZ），
  故在回调内内联解析。
- 详见 `CHANGELOG.md` `[v1.12.5]`、`.trae/documents/技术文档.md`「v1.12.5 补丁」。

**[2026-10-24] v1.12.4（工作区，未提交）— 角色素材生成：seed 回显 + 按角色卡固定画风**
- 用户诉求：「seed 值对角色素材图片的生成影响甚远……每次生成完毕后显示本次 seed，挑选合适的保存到
  本角色卡素材管理中，来固定画风，未配置 seed 值则随机 -1」。
- 主进程：`sdGenerationService` 的 `SDGenerationOptions.seed` / `SDGenerationResult.seed`，两处请求体
  都带 `seed`（缺省 `-1`），私有 `extractSeed` 解析响应 `info.seed` 得**实际值**（失败为 undefined，不伪造）。
- 持久化：`assetService.getGenerationSettings` / `saveGenerationSettings` → 
  `{userData}/data/character-assets/<hash>/generation-settings.json`（**hash 根目录，跨 assetType 共用**）；
  配套 IPC `asset:getGenerationSettings` / `asset:saveGenerationSettings` + preload + `electron.d.ts`。
- 渲染层 `AssetGenerateModal`：参数栏 Seed 输入（`-1`=随机）+「恢复随机」（写回 -1）；结果区显示
  「本次 Seed：xxx」+「保存为固定 seed」按钮（成功后打「已固定为本角色卡 seed」标签）；切图时 seed 联动，关弹窗清空。
- 已知边界：`single-expression` 走 `generateExpression`（img2img）**未**透传 seed → 该模式显示「未回传」，属预期。
- 详见 `CHANGELOG.md` `[v1.12.4]`、`.trae/documents/技术文档.md`「v1.12.4 补丁」小节。

**[2026-10-24] v1.12.3（工作区，未提交）— 生成结果下方回显最终提示词**
- 用户要求「在生成图片完毕后的下方展示最终发给 qwen-image 的提示词，我要检查」。
- `AssetGenerateModal` 新增 `sentPrompts`（与 `generatedImages` 一一对齐，成功分支写入 `promptToUse` = 融合产物），
  成功态 Alert 下方渲染只读面板（等宽字体 / 可滚动 / 可选中 / 复制按钮），左右切图时同步切换，关弹窗清空。
- 预览入口：`RenderSuccess` 分支约 L4188-4237；复制 handler 在 `handleCopySentPrompt`（约 L1891）。

**[2026-10-24] v1.12.2（工作区，未提交）— 【重点】视觉能力探测用损坏 PNG，导致引擎没有视觉徽章**
- 用户反馈：「我在修改引擎时里面的 deepseek 提示没有视觉的标志」。
- 根因：`AIService.probeVisionCapability` 的测试图常量是被截断的 base64（66 字节、无 IEND）→ 服务端 400
  `unsupported image` → 探测判成「不支持视觉」并写回 `supportsVision=false` → 绿色眼睛徽章消失，
  连带漫画分析 / 多模态特征提取 / Header 眼睛图标等门禁全部降级。
- 实测：原常量 400；合法 1×1 也 400（该供应商拒绝 1px）；8×8 起 200。改为合法 32×32 PNG，`max_tokens` 5→16。
- 运行时证据（临时 Electron 探针调真实方法）：`engine=Deepseek | stored supportsVision=false` → `probeVisionCapability()=true`。
- **待用户操作**：设置 → AI 引擎 → 编辑该引擎 → 点「测试连通性」（或保存），自检会回写 capabilities，徽章才会出现。
- 详见 `CHANGELOG.md` `[v1.12.2]`、`.trae/documents/技术文档.md` 能力探测小节。

**[2026-10-24] v1.12.1（工作区，未提交）— 【重点】画风分析从未执行：`supportsVision` 静态门禁误杀激活引擎**
- 用户报障（v1.12.0 后仍复现）：「仍旧不行画风差太多了」；并纠正「我现在用的是 deepseek v4.1 flash 是有视觉能力的」。
- 根因：`getVisionEngineCandidates` 只收 `capabilities.supportsVision === true`，而该字段默认模板就是 `false`
  且设置页无编辑入口 → **激活引擎被排除，`analyze` 从未走到视觉分支**（画风句永远是「沿用参考图相同的勾线方式…」套话，
  `form-anchor.json` 缓存全空即为反证）。同类坑 v1.11.1 已在 `characterInfoAuditService` 踩过一次。
- 修复：① 候选顺序改为「激活引擎无条件首位 + flagged + 其余」，真实请求失败才降级；② 参考图 MIME 按 base64 魔数判定；
  ③ 新增画风 `background` 维度（实测参考图偏暗、生成图偏亮）；④ 融合规则第 8/9 条（背景写明度色调、替换笼统技法句）；
  ⑤ `CACHE_VERSION` 1→2。
- 运行时证据（真实激活引擎 `Deepseek`/`deepseek-flash`，标记 `supportsVision=false`）：`visionUsed=true`、`fused=true`、
  `background='暗棕灰到灰褐的柔和渐变背景，带颗粒与暗角，可见床铺褶皱和阴影，无明亮光斑'`，且分析含「漫画式拟声字与对话框」
  「汗滴高光」等只看图才有的细节。单测 17/17、tsc 614 基线不变。
- 详见 `CHANGELOG.md` `[v1.12.1]`、`.trae/documents/技术文档.md` 的「v1.12.1 补丁」小节。

**[2026-10-24] v1.12.0（工作区，未提交）— 【重点】兽人被画成人脸 → 点击生成时的四步动态提示词管线**
- 用户报障：「对 Milf dog 生成立绘/素材，没改任何内容，图里却是人类的脸」。
- 根因：`identityFromReference=true` 时 `qwenPromptBuilder` 把 `basic/head/body` 整组丢弃 → 提示词物种词 **0 处**；
  参考图缩到 1024 后头部仅 ~100px，犬吻/兽耳/黑鼻头被糊；末尾人类母亲叙事近因效应拉回人脸。
- 用户两次纠正方向：① 不能写死物种/画风表，必须动态分析角色卡 + 参考图；② 触发时机必须是**点击生成按钮时**。
- 实现：`src/shared/utils/characterFormAnchor.ts`（锚点解析/文案纯函数）+ `characterFormAnchorService.ts`
  （`analyze` 视觉优先→纯文本降级→缓存；`composePrompt` 融合）+ IPC `character-form:compose` +
  `AssetGenerateModal` 的 `analyzing` 阶段。四步 = 画面描述 → AI 分析（参考图+描述+性格，产出 form/style）→
  AI 融合成完整提示词 → 完整提示词 + 参考图交 Qwen。任一步失败只降级不阻断出图。
- 证据：单测 16/16；真实引擎 harness 产物写出「牧羊犬兽耳 / 犬吻 / 黑鼻头 / 犬齿 / 毛发 / 尾巴」；
  视觉离线时 `styleClause=''` 且不自创画风。**第 4 步真实 Qwen 出图尚未验证**（需 SD WebUI 运行）。
- 详见 `CHANGELOG.md` `[v1.12.0]`、`.trae/documents/技术文档.md` 同名章节。

**[2026-10-24] v1.11.4（工作区，未提交）— 应用审核建议改为「AI 自然融合」**
- 用户要求：点「应用 X 条到角色信息」时不能简单替换，要由 AI 把确认项自然融进角色信息。
- 新增主进程 `mergeSuggestions()` + `buildMergePrompt`（120s 超时）、IPC `character-info-audit:merge`、
  shared `parseMergedFields`（契约校验）；渲染层新增 `merging` 阶段与 `applyWarning`。
- 本地 `applyAcceptedSuggestions` 降级为**兜底**（AI 失败才用），`apply` 审计日志新增 `strategy`。
- 真实引擎 harness 证据：输入「身材苗条…栗色短发…喜欢安静地待在主人身边」→ 输出自然改写且保留性格句，
  tags 同步更新（见 `CHANGELOG.md` `[v1.11.4]`）；单测 25/25、tsc 509。

**[2026-10-24] v1.11.3（工作区，未提交）— 【重点】重启后资源加载不出来：`app.isPackaged` 判定失效**
- 用户反馈：「每次你重启后资源都加载不出来，每次都要我再手动重启一次」。
- 根因（Electron 探针实测）：`electron .` 下 `app.isPackaged === true`（`process.defaultApp === true`），
  于是 `index.ts` 的 dev userData 重定向整段被跳过 → 数据根落到空的
  `%APPDATA%\creative-cafe`（settings 5KB），真实数据留在 `项目根/appData`（settings 1.3MB）→ 角色/素材全空。
  向量库同样误写到 APPDATA。
- 修复：`appPath.ts` 新增 `isDevRuntime()`（`VITE_DEV_SERVER_URL` → `NODE_ENV` → `process.defaultApp` →
  `!isPackaged` 兜底），替换 `getDataRoot` / `getDatabaseDir` / `index.ts` / `docsHandlers` /
  `writingPipelineHandlers` 共 5 处开发判定。
- 证据：修复后启动日志 `[App] userData redirected (dev): G:\AI\creative-cafe\appData`、
  StorageManager 指向 G、向量库指向项目 `database/`；三个 Electron 子进程 `--user-data-dir` 均为 G；
  `tsc` 509（基线不变）。详见 `docs/FIX_RECORDS.md §7.87`。
- **教训**：不要用 `app.isPackaged` 判断 dev（会静默跳过且无日志）；环境判定必须打印最终生效路径。

**[2026-10-24] v1.11.2（工作区，未提交）— 【重点】角色信息审计：4 张图却 0 条建议 → AI 并集聚合**
- 用户反馈：「检查完了一条都没有？不可能吧，看看日志发生了什么」（有效图片 4 张 / 冲突 0 / 缺失 0）。
- 根因（`audit.jsonl` 证据）：v1.11.0 用代码对 6 个固定键做**整串精确相等**计票（≥2 张且 ≥50%），
  而 4 张图的发色被模型写成「紫红色马尾，齐刘海」/「紫色长直发，齐刘海」/「紫色长发高马尾」/
  「紫红色长发双马尾」→ 各 1 票，永远不达阈值 → `consensus/suggestions` 恒为空。
- 用户三次追加要求：① 分析**全身所有可见特征**（各部位、高矮胖瘦、配饰）；② 逐图结果**全部交给 AI 聚合**，
  不许代码去重；③ 聚合是**并集**（多图共性 + 仅部分图片出现的独立特征，如 3 张裸体 + 1 张穿衣）；
  ④ 不得忽略成人元素，正常输出即可。
- 修复：逐图 prompt 扩为 **16 个部位**且 `parseFeatures` 不限定固定键；新增 `summarizeWithAI()`
  一次性提交全部特征由模型输出 `{consensus, suggestions}`；**删除** `aggregateImageFeatures`/
  `buildFieldSuggestions`/颜色词匹配；代码只保留 `parseAggregationResponse` 契约校验（含 `dropped` 计数）。
- 证据（真实模型 `deepseek-v4-pro` + 真实角色卡 4 张素材）：4/4 success、每张 16 键、
  `suggestions` **6 条**（修复前 0），其中「黑衣 / 长筒袜 / 尾巴」为**证据仅 1 张**的并集项；
  特征原文含成人内容未被过滤；`characterInfoAudit.test.ts` 19/19；`tsc` **509**（基线不变）。
  详见 `docs/FIX_RECORDS.md §7.86`。
- **教训**：代码不能理解自由文本 —— 「精确相等分组/计票」在模型输出上必然退化为零结果；
  阈值过滤还会静默丢掉单图独立特征，与「并集由人决策」的需求直接冲突。

**[2026-10-24] v1.11.1（工作区，未提交）— 【重点】修复「模型支持视觉却被拦」**
- 用户反馈：点按钮即提示「当前 AI 引擎不支持图片理解」，但「我当前模型是支持视觉的」。
- 根因：`settings.aiEngines[].capabilities.supportsVision` 由 `settingDefaults.buildDefaultEngine()` 初始化为
  `false`，**设置页只展示、无编辑入口**；v1.11.0 在服务端与前端两处拿它做硬前置门禁，
  把 `deepseek-v4-pro`（用户当前引擎）直接误杀，连请求都没发出。
- 修复：删除主进程 `isVisionExplicitlyUnsupported()` 与 hook 内同款拦截（连带清掉无用的 `activeEngine` 选项）；
  视觉能力改由服务端真实响应判定（400/415/422 + image/vision 字样）。
- 证据：同引擎（标记仍为 false）mock 200 → `success:true` + 6 条建议；mock 400 → 切换模型提示；
  参数缺失提示未回归。详见 `docs/FIX_RECORDS.md §7.84`。
- **教训**：静态能力标记在「可能过期 + 用户无法纠正」时只能用于展示，不能当请求门禁。

**[2026-10-24] v1.11.0（工作区，未提交）— 角色信息反向生成：图片素材审校「角色信息」页签**
- 用户：在角色卡编辑页「角色信息」页签字段区末尾加按钮「通过已有的图片素材反向生成、审核和修改角色信息」，
  逐张分析该角色卡关联的全部图片素材，聚合共性后与已填字段比对，输出「原有内容 / 建议内容 / 差异说明」审核列表。
- **用户追加硬约束（最高优先级）**：「仅修复冲突项 + 添加缺失项，如果原本描述的内容在图片里没有则不影响，不进行删除」。
  初版有三处违反并被纠正：① 冲突项 `original` 取 ±6 字上下文 → 改精确到冲突词；
  ② 颜色词全文扫描把「黑色长裙」误判为发色 → 加 `findColorTermsNear` + `FEATURE_NOUNS` 部位锚定；
  ③ 「黑色长发」→「银色长发」拼成「银色长发长发」→ 加 `buildReplacement` 只替换差异部分。
- 新增：`shared/utils/characterInfoAudit.ts`（聚合/比对/合并）、`main/services/characterInfoAuditService.ts`
  （收集 + 逐图多模态 + 90s 单图超时 + 取消 + JSONL 审计日志）、`characterInfoAuditHandlers.ts`、
  `hooks/useCharacterInfoAudit.ts`、`CharacterInfoAuditModal.tsx`，并在 `CharacterEditModal` 挂入口。
- 关键行为：共性阈值 **≥2 张且 ≥50%**；视觉引擎不支持时**直接失败不产生半成品建议**；
  素材文件缺失记 `skipped` 不中断；应用**只写 `formValues` 不落盘角色卡**（可撤销）。
- 验证：`characterInfoAudit.test.ts` **26/26**；真实 Electron 主进程 harness（仅 mock `fetch`）跑通
  进度 N/M、建议带 evidence、`CARD_UNCHANGED true`、JSONL runId 一致、取消 `/` 无视觉 `/` 素材缺失三条异常；
  `tsc` **509**（基线不变）；harness 与测试数据已删除。详见 `docs/FIX_RECORDS.md §7.83`。

**[2026-10-24] v1.10.0（工作区，未提交）— Qwen 角色个性注入泛化：任意角色卡 × 全部图片类型**
- 用户：「关于 Lynne 的提示词是写死的，我一旦切换一个角色卡就不生效了，能不能把角色的客制化性格
  自动融合到角色的各种图片生成中」。
- **根因是「隐性写死」**：v1.9.0 的关键词表（半闭/懒/慵）是照着 Lynne 挑的，换「傲娇/毒舌/清冷」卡命中为 0；
  且注入只在 `expression`，立绘/三视图/一般图像完全没有；对话内自动出图连 personality 都没传。
- **修复**：新建 `qwenPersonaCues.ts`（三遍跨字段提取：显式字段行 → 90+ 通用关键词 → 干净短字段兜底；
  不做成人词过滤（用户 2026-10-24 要求）+ 爱好/身世词排除；候选 2→3 防止「半闭」被弱线索挤掉），删除 `qwenExpressionDemeanor.ts`；
  `qwenPromptBuilder` 的 `personaClause` 改为四模式分支（expression 神态 / three-view 平静中性 /
  illustration 气质 / general 气质），仍固定为**最后一句**；`AssetGenerateModal` 三处 build 调用 +
  `useImageGeneration.buildConversationPrompts` 全部接线。
- 验证：`qwenPersonaCues.test.ts` 16 条（含 Lynne/Ceroba/Judy 真实卡片片段）；真实 Forge 换卡实测 —
  Ceroba 立绘 40.9s、Lynne 表情 42.5s，PNG `parameters` 正向末句均为对应角色个性句；
  `tsc` 509（不变）；全量 **2085 tests / 16 failed / 6 文件**（基线不变）。
- 教训：`LRN-20261024-027` **按单个样本挑的常量表 = 隐性写死**；提取器应「先定兜底，再定关键词」，
  验收必须覆盖「换角色卡 + 换图片类型」。

**[2026-10-23] v1.9.0（工作区，未提交）— Qwen 表情：删除手部动作 + 头肩景别 + 角色神态基调**
- **这是 v1.8.0 第 3 点的定向回退 + 加固**。用户实测 v1.8.0 的「上半身 + 逐情绪手部动作」后，三个问题反而更重：
  画风不符、人物性格不符（lynne 写「慵懒、总是半闭着眼」却完全没体现）、手部影响过大。
- **删除而不是改动作**：`qwenEmotionGestures.ts`（action + symbol）→ `qwenEmotionSymbols.ts`（只留 symbol），
  31 个情绪的手部动作清零。`intent` 不再把「面部与手部动作」并列；`framing` 改头肩/胸像（不再写死手部禁令）；
  新增负向 `QWEN_EXPRESSION_NEGATIVE`。教训：**对 Qwen 这类自然语言模型「提到即加权」，
  负向里反复写「手指」也是加注意力；换一种动作只是把问题挪位置，维度还在。**
- **人设必须显式进提示词**：`AssetGenerateModal` 以前只收到 `characterCardPath`/`characterName`，
  personality/description 一个字都没传。新增 `qwenExpressionDemeanor.ts`（纯函数，≤90 字，
  过滤性癖/露骨词），`buildQwenAssetPrompt` 只在 expression 模式作为**最后一句**注入。
  Lynne 实测基调：`聪明，大大咧咧，懒散，随性，喜欢双关，让人捉摸不透，爱弟弟，总是半闭着眼睛仿佛没睡醒的样子`。
- **画风结论（与 v1.8.0 的 §7.83 呼应）**：画风一致靠**同构图**，不是靠画风文本。
  同构图全身 vs 成功立绘指标几乎重合（217/0.0097/0.1179 vs 182/0.0113/0.0990）；
  跨景别（全身参考→半身输出）就必然重算构图、画法不再跟参考图。
- **「先全身再裁上半身」评估（不采用为主方案）**：用瞳孔包围盒量化 —
  原生半身 1024² = 249×59px；全身 1536² 裁上半身 = 83×27px；全身 1024² = 71×17px。
  要追平需全身图约 3072px（3 倍线性/9 倍像素），且 Qwen 分支刻意不注入 ADetailer。
  **反向做法明显更好**：把成功立绘裁出上半身当参考图再原生生成半身表情（249×15、半闭明显、无手）。
- 验证：定向测试 74 条全过；`tsc --noEmit` 509 条（基线同值，改动文件 0 条）；全量 **2079 tests / 16 failed / 6 文件**（基线不变）；
  真实 Forge 出图 5 情绪（35–39s/张）：**0/5 有手**、5/5 头肩、5/5 半闭眼、符号无串味。
  2026-10-24 按用户要求删除手部禁令后重跑 2 张复核：仍头肩、半闭眼、无多余肢体。
- **未验证**：Electron GUI 按钮链路的抓屏（用真实构建器 + Forge API 直连）；批量表情未抽查。
- **遗留**：Qwen **批量**表情仍走 SDXL img2img（`sd:generateAllExpressions` → `generateExpression`），
  本次只统一了提示词构建，未改通道。

**[2026-10-23] v1.8.0（工作区，未提交）— Qwen 参考图来源扩到三视图/一般图像（上限 5）、超时 300s、表情图改上半身**
- 来源 5 类，顺序即优先级：角色卡图片 → 立绘 → 三视图 → 一般图像 → 手动追加；超额从尾部截断。
- **上限 3→10→5**：用户在生产参数下 6 张即 120s 超时，拍板上限 5、超时放宽到 300s
  （`QWEN_REFERENCE_TIMEOUT_MS`，Qwen 路径不再共用 SDXL 的 120s）。
- **干净串行实测**（1024×1024/steps=32，测量前确认队列空闲）：
  0/1/3/5 张 → **16.0/35.2/85.5/145.5s**，约 **+23s/张**。
  **教训：参考图条件按去噪步数计费，步数 6→32 让单张成本从 +5.4s 涨到 +23s；
  上一轮用 steps=6 测出「+6.5s/张、10 张 70s」是玩具配置数据，据此定上限 10 是错的。**
  另：第一次测量 1 张显示 87s 是因为前一个 10 张请求还在跑 —— **测耗时必须先确认队列空闲**。
- **三视图按裸体状态挑槽位**：裸体只取 `*-nude`（无则回退衣着）、穿衣只取非 nude、两套不混搭。
- **表情景别改为上半身**（原面部特写）：SDXL 的 `A portrait of a character` 本身就含上半身与手部；
  保留「不要全身像/不要照搬参考图构图」的强约束（防退回照抄角色卡全身坐姿照的老 bug）。
- **表情必须「逐情绪」写，不能用通用列举**：第一版写「（例如托腮、握拳、比心、挥手）」
  「（例如汗滴、怒气符号、爱心、惊叹号）」，用户实测「钦佩」跑偏成双拳 + 怒气符号 + 惊叹号。
  根因：模型把「例如 A、B、C」当成「这些都允许」，自由组合。
  新增 `qwenEmotionGestures.ts`（31 情绪逐条 action + symbol，SDXL EMOTION_PROMPT_MAP 的中文姊妹版），
  自定义情绪只写景别不喂清单。已真出图对比：钦佩=双手交握仰望+星光（36.1s，无怒气符号）；
  愤怒=抱胸握拳+井字怒气符号（38.7s，无爱心）。
- **画风锁（v1.8.0 第四点）**：用户「特征正确但画风不对」→ 正向 `STYLE_FROM_REFERENCE_STATE`
  （技法维度 + 同作品锚点 + 否掉光泽高光/光斑虚化/立体打光 + 否掉写实三维）
  + 负向 `QWEN_STYLE_NEGATIVE_CLAUSE`（`applyQwenStyleGuard` 幂等追加），仅有参考图时注入。
  真实素材 A/B：立绘几乎无差（像素差 1.01，5 张参考图本身已锁住风格）；
  **表情**组色块数 148→131（参考图 118）、线条更硬，方向正确但**未能完全等同参考图**。
  ⇒ 若还要更强，需另立方案（运行期分析参考图风格 / 风格参考图 img2img），本次未做。
- 顺手修：面板原先 `getState()` 读缓存不重渲染 → 计数显示旧值，改为 selector 订阅。
- 验证：`tsc` 509→509；全量 **2054 passed / 16 failed**（基线 6 文件）；应用已重启。
- **未验证**：GUI 里 5 张参考图的完整链路（需用户点一次，确认约 2.5 分钟且不超时）；
  其余 27 个情绪未逐一真出图（只核对了钦佩/愤怒）；三视图/场景模式未做画风 A/B。

**[2026-10-23] v1.7.0（工作区，未提交）— 手动上传立绘/一般图像不再裁剪**
- 需求：「手动上传一般图像和角色立绘时，改为不进行裁剪，此条同时适用于素材管理，
  以及 qwen 和 sdxl 系列的图片参考。」
- `AssetGridTabContent`（立绘 + 一般图像）去掉 `ImageCropperModal`，原图 data URL 直接入库。
- **裁剪弹窗有两个副作用，不只是裁剪**：① `aspect={1}` 方形裁剪（竖版立绘丢头脚）；
  ② `MAX_LONG_SIDE = 512` 压缩 —— 而 Qwen 参考图编码上限是 **1024**，等于参考图长期只有一半分辨率。
- 新增 `assetUploadPayload.ts`（纯函数），契约「dataUrl 逐字透传」由 9 条单测锁定，防回退。
- 表情（1:1 头像）与三视图（同尺寸对照）**仍裁剪**。
- 下游复核：Qwen 手动参考图 / Qwen 参考编码（等比）/ SDXL img2img（按原图宽高比）/
  「设为角色卡图片」**均无额外裁剪**。
- **坑**：缩略图的 `objectFit: 'cover'` 是显示层行为，看着像裁剪但不是；
  判断是否裁剪只能看磁盘文件实际像素尺寸。
- 验证：`tsc` 509→509；新增 9 条测试；全量 **2019 passed / 16 failed**（基线 6 文件）；
  HMR 已推送 + 整体重启生效（5174 / 5 个 electron / 设置加载成功）。
- **未验证**：GUI 内实际上传行为（需用户点一次上传确认不弹裁剪框）。

**[2026-10-23] v1.6.0（工作区，未提交）— Qwen-Image 2.1 接入 LoRA + 修复对话模式 Qwen 采样泄漏**
- 需求：「让 qwen 也拥有和 sdxl 一样的调用 lora 的能力。」
- **前提**：LoRA 强绑定基座架构。用户提供的 `pussyV2.safetensors` 元数据为
  `base_model=Qwen/Qwen-Image-2.1`、pEFT 命名、rank 16、`trigger_word=STZK` ⇒ 是 Qwen 原生 LoRA，可用。
  已复制到 `G:\AI\sd-webui-forge-neo\models\Lora\`（83,943,904 字节，与源一致）。
- **缺陷 1**：`generateQwenWithReferences` 刻意不调用 `applyTraitsAndLora`（避免 SDXL 的 `{traits}` 语法），
  结果把 **LoRA 注入也一并绕掉了** → UI 选了 LoRA 也不生效。修复：抽出 `loraPromptTags.ts` 单一真源，
  SDXL/Qwen 共用。**教训：绕开「SDXL 专用方法」时要逐项确认被绕掉的到底是什么。**
- **缺陷 2**：对话模式 Qwen 走 `generateTxt2Img`，而该方法**无任何引擎分支**：
  SDXL 采样器/步数/CFG + `CLIP_stop_at_last_layers=2` + Hires.fix 全都泄漏给 Qwen。
  与 v1.4.2「糊团+绿斑」同类，那次只修了参考图路径。已按引擎分支修复，SDXL 逐字不变。
  **教训：同类泄漏会在多个入口各犯一次，修完要枚举该引擎的「所有入口」。**
- **方法论教训（重要）**：验证「图有没有变」**不能用字节哈希** —— Forge 把生成参数写进 PNG 文本块，
  提示词不同 → 字节不同但像素相同，会得出「不存在的 LoRA 也改变了画面」的错误结论。
  必须解码像素比较。实测：不存在的 LoRA 像素差 0.000；真实 LoRA 强度 0/0.5/1/2 → 0.196/1.749/4.438/6.537。
- 附带：触发词 `STZK` 非必需（无触发词仍有 4.84 均差）；Forge `packages/comfy/lora.py` 有
  `if "qwen" in _model_name:` 分支，`weight_adapter/lora.py` 支持 `lora_B.default.weight`。
- 验证：`tsc` 509→509；新增 `loraPromptTags.test.ts`(20) + `sdGenerationLoraAndEngine.test.ts`(6)；
  全量 **2010 passed / 16 failed**（基线 6 文件）。
- **未验证**：该 LoRA 在用户角色 + 参考图条件下的视觉细节（需实跑）。

**[2026-10-23] v1.5.0（工作区，未提交）— Qwen 模式改为「外观全交参考图」：特征提取收窄为衣物+饰品**
- **用户实测结论（推翻前几版思路）**：「Qwen 模式下不携带角色特征的提示词更好，
  因为角色卡的内容和角色卡图片的内容不一定完全一致。」
- 新分工：`basic/head/body`（外观）**不提取、不进提示词**；`top/bottom/underwear`（衣物）提取、裸体开关可关闭；
  `accessories`（饰品）提取、裸体保留；`pose/expression/background` **由用户决定**（不自动提取）。
- **要点①（重要）**：只改 prompt 不够。`applyTagAudit` 的 L3 拆分 / L5 AI 兜底会在解析后继续追加 tag，
  外观会从审计链回流。必须加**代码级后置过滤**（`QWEN_EXTRACT_TRAIT_CATEGORY_IDS`），放在**审计之后、返回之前**。
  → 通用教训：凡是「要求模型别做什么」，代码层必须再设一道闸门。
- **要点②（真 bug）**：渲染层调用 `ai:generateCharacterTraits` 时**从未传 `imageEngine`**，
  `electron.d.ts` 类型里也没有该字段 → 主进程的引擎感知分支从 v1.4.0 接入起就是**死代码**。已补齐类型与调用。
  → 通用教训：新增「引擎感知」参数要沿 **UI → preload 类型 → IPC → service** 全链路核对。
- **要点③**：新增 `identityFromReference` —— 有参考图才省略外观，无参考图退回特征描述外观。
  同时 `groupQwenTraits` 对「无 categoryId」的特征**归入外观组兜底而非丢弃**，
  否则对话模式（历史上只传 `text`）的外观会凭空消失（该回归在单测里被抓到）。
- **要点④**：删除上一版的 `inferSpeciesCoat()`。外观既已交给参考图，从 tag 猜物种就是多余的赌。
  裸体声明改为「物种/皮肤/毛发以参考图为准，不要改成人类皮肤」，并移除「解剖结构」一词。
- UI：特征面板顶部加 `外观取自参考图` / `外观取自特征` 标签；外观三分类标题加「不参与生成」标识
  （不置灰、不阻止编辑，数据保留）。
- 验证：`tsc` 509→509；新增 `qwenTraitExtractionScope.test.ts`(8)、重写 `nudeSpeciesRegression.test.ts`(15)；
  全量 `1985 passed / 16 failed`（基线 6 文件）。
- **未验证**：出图效果需实跑。验收清单见 `CHANGELOG.md` v1.5.0 条目（7 步）。

**[2026-10-23] v1.4.5（工作区，未提交）— 修复切换角色后仍生成上一个角色（参考图串号）**
- 用户实测：生成角色 A 立绘 → 关闭弹窗 → 打开另一个角色（Miif dog）→ **出图仍是 A**。
- 两处状态残留（均在参考图链路）：
  1. `avatarDataUri` 在「关闭弹窗重置」effect 里被漏清，且懒加载守卫写成
     `if (avatarDataUri) return` —— 读过一次永不重读，换角色后仍持有旧角色卡图片；
  2. `imageCache.illustration` 是按 assetType 分组的**扁平 Record，不带角色信息**，
     store 未切到当前角色时会把上一个角色的立绘全部送出。
- 关键认知：Qwen 参考图经 Qwen3-VL 编码为**文本条件**，是极强身份约束 ——
  **一张串号图就能盖掉正确提示词**，所以「提示词对、画出来是别人」。
- 修复：① 关闭弹窗归零全部参考图状态（`avatarDataUri`/`avatarSourceRef`/`manualReferences`/开关/`illustrationNude`）；
  ② 头像缓存改用**来源角色**为键（`avatarSourceRef`，注意归属记账用 `characterCardId` 而非读取路径）；
  ③ 抽出纯函数 `qwenReferenceSelection.ts`（`selectQwenReferences` / `shouldReloadAvatar`）强制校验归属。
- **工程约束（重要）**：本仓库**没有 React 测试库**（无 `@testing-library`/`jsdom`），
  组件状态与副作用无法单测；此类 UI 状态回归**必须先把判定抽成纯函数**再断言。
- 验证：`tsc` 509→509；新增 `qwenReferenceSelection.test.ts` 14 条；全量 `1973 passed / 16 failed`（基线 6 文件）。
- 另加两条诊断日志用于定位「特征 0/0」：`[AssetGenerateModal] 开始加载角色特征` / `角色特征加载完成`（含特征条数）。
- **仍未验证**：真实出图是否画对角色，需用户按 `CHANGELOG.md` v1.4.5 验收清单执行。

**[2026-10-23] v1.4.4（工作区，未提交）— 修复裸体开关把兽人毛皮「洗」成人类皮肤（v1.4.3 回归）**
- 用户实测：开裸体开关后「身上的毛没了」——头部仍兽人、身体变人类皮肤。
- 根因：v1.4.3 裸体声明用了「**解剖结构完整**」+「全身裸露」，该措辞在 Qwen 语义里强烈指向人体，
  压过参考图的物种特征；且当时特征为空，提示词里没有任何「兽人」字样。
- 修复：换中性措辞「清晰完整地呈现」；新增 `inferSpeciesCoat()` 识别物种并声明毛皮；
  **无物种信息时强制兜底**「身体与头部同一物种，不要生成人类皮肤」；
  **刻意不从发色推断毛色**（该角色金色头发 + 红棕色毛皮，推断会带错），并删除因此变死代码的 `describeHairColorWord`。
- 验证：`tsc` 509→509；新增 `nudeSpeciesRegression.test.ts` 12 条；全量 `1959 passed / 16 failed`。

**[2026-10-23] v1.4.3（工作区，未提交）— 立绘新增裸体开关（修复「下体没有生成」）**
- `illustration` 场景原本**从未声明身体状态**（三视图 nude 变体有 `bodyState`，立绘没有）。
- 新增单一真源 `NUDE_BODY_STATE`，立绘与三视图 nude 共用；立绘模式加「裸体立绘」开关（仅 Qwen 渲染，默认关）；
  开启后自动过滤上装/下装/内衣特征（避免「穿连衣裙」与「全身裸露」冲突）。

**[2026-10-23] v1.4.2（工作区，未提交）— 修复 Qwen 出图「糊成一团 + 绿色斑块」：采样参数隔离**
- **本版结论已被用户实跑证实有效**（立绘能正常出图，无糊团/色块）。
- 根因：SDXL 的 `steps/cfgScale/sampler/scheduler/clipSkip` 经 `buildSdOptionsFromConfig()` 泄漏进 Qwen 请求体。
  `options.sampler` 这类字段**名字里没有引擎前缀**，首轮审查漏掉了。
- 修复：Qwen 分支完全不读 SDXL 设置，改用 Forge 官方预设（实证 `modules_forge/presets.py`）：
  sampler `Euler` / scheduler `Simple` / steps `32` / CFG `2.5`，集中于 `qwen21ReferenceBuilder.getQwen21SamplingParams()`。
- **教训：引擎隔离必须逐字段核对整个请求体**，不能只看"明显的"字段。

**[2026-10-23] v1.4.0（工作区，未提交）— Qwen 2.1 原生参考图（图片参考/编辑）+ 素材页引擎感知**
- 需求①（用户反馈）：「进入角色卡素材管理页面发现完全没有变化」。根因：上一版只改了生成子弹窗
  `AssetGenerateModal`，主页面 `AssetManagerModal` 对引擎引用数为 0。已补主页面引擎横幅 +
  四个 Tab 的生成按钮文案切换，新增 `assetManagerEngineUi.test.ts` 5 条守护。
- 需求②：特征 Tab 的「AI 生成特征」仍产出大量标签。处理：标签保留为**外观数据源**，
  Qwen 下以「角色外观描述」为**主展示并优先入提示词**（新增 `appearanceDescription` 上下文项，
  描述为主、标签补充未覆盖项），RAG 标签库质检在 Qwen 下隐藏，主进程新增引擎感知提示词重心调整。
- 需求③（本版重点）：Qwen 2.1 **原生参考图/编辑能力**集成，并要求与 SDXL 严格隔离。
  - **推翻旧结论**：代码曾写「2.1 不支持 img2img」。实证 Forge 源码：`qwen21.py` 有
    `ref_latents`/`ini_latent` 双通道，`shared_options.py:264` 的 `qwen21_do_reference` 默认 True
    并注明 "enable Edit ; disable img2img"；API 靠内置脚本 `ImageStitch Integrated` 的
    `alwayson_scripts.args=[enable,[base64...],1024]` 传图（无 `api_info()`，顺序即 `ui()` 返回值）。
  - 新增 `src/main/services/qwen21ReferenceBuilder.ts`（data URI 剥离 / 指纹去重 / 脚本参数构建 /
    引擎隔离闸门 `shouldUseQwenReference` / 日志安全摘要）。
  - 新增 `sdGenerationService.generateQwenWithReferences()` + 独立参数类型 `SDQwenReferenceParams`
    + 独立 IPC `sd:generateQwenWithReferences`。**SDXL img2img 分支零改动**（关键字出现次数实测 0）。
  - UI：素材生成弹窗新增「角色参考图」面板（仅 Qwen 渲染）：总开关 / 角色卡图片 / 已上传立绘 / 手动追加（上限 3）。
  - **修掉一个真实缺陷**：去重键原为「长度 + 前 64 字符」，因 PNG base64 头部固定，
    尺寸相同的两张不同图会被静默去重。改为多点采样指纹，并补测试守护。
- 验证：`tsc --noEmit` 509 → 509 零新增；新增 24 条断言（相关 4 文件共 66 条全通过）；
  全量 `1925 passed / 16 failed`，失败文件与既有基线完全一致。
- **未验证**：真实 GPU 下的参考图视觉一致性（身份锁定效果、多图权重）+ GUI 实际表现。
  验收清单见 `CHANGELOG.md` v1.4.0 条目（7 步）。
- **尚未提交**：沙箱内 `git commit` 因 `.git/index.lock` 权限被拒，须用户在真实终端提交
  （身份只允许 `a1299021@163.com`，禁止任何 AI 署名）。

**[2026-10-23] v1.3.0（工作区，未提交）— 两个出图功能按引擎切换提示词范式**
- 需求：设置里选 Qwen-Image 2.1 时，「角色卡素材管理」与「对话模式图片生成」的提示词与 UI 必须整体切换（2.1 是自然语言控制，不是 SDXL 标签控制）。
- 新模块（渲染层）：`CharacterDialogueChat/imageEngine.ts`（引擎判定单一真源）、`qwenPromptBuilder.ts`（自然语言构建，不 import 任何标签构建器）。
- 主进程新增 `ai:rewriteSceneAsNaturalLanguage`（对话上下文 → 中文画面描述，失败降级为原对话摘录）。
- `buildNLExpressionPrompt` 已删除（旧「标签模板外包一句英文」方案，与自然语言路径冲突）。
- 验证：`tsc --noEmit` 509 → 509 零新增；`qwenPromptBuilder` 21 断言全通过（esbuild 打包 + node 直跑，绕开沙箱 vitest `spawn EPERM`）。
- **未验证**：GUI 实际表现与出图效果（沙箱无法起 vite/vitest 子进程），验收清单见 `CHANGELOG.md` v1.3.0 条目。

**v1.2.1（2026-10-23）— 安卓端 UI 错位/显示不全修复（7 处）**
- 顶栏高度翻倍（SafeAreaView 与 Paper Appbar 双重叠加安全区）
- 底部弹层半透底导致文字重叠（`glassBg` → 不透明 `surface`）
- 对话页正文画到状态栏上
- 角色卡标签被裁切、末卡被 FAB 遮挡
- 搜索框内嵌直角白块、弹层滚动失效
- 验证：release APK + 模拟器逐屏截图 + 像素采样（`docs/FIX_RECORDS.md §7.75`）

**v1.2.0（2026-10-22）— 安卓客户端躺读体验重构**
- 目标："躺在床上也能用手机和角色对话"
- 对话页重写：顶栏滚动收起为 40dp 悬浮胶囊、底部输入坞、⋯ 菜单、长按 400ms 底部操作表
- 阅读外观：字号/行距/段距/行宽/字体/主题/调暗/高亮，AsyncStorage 持久化
- **停止生成走服务端真中止**（`externalSignal`）
- 阅读进度按角色记录并恢复
- 规格：`.trae/specs/refactor-mobile-bedside-chat-ux`（40 项任务全部完成）

**v1.1.0（2026-10-20）— 应用版本号统一**
- `package.json` 确立为版本唯一真源，UI 走 `app:getVersion` IPC
- 澄清四类"版本"互不相干（应用/数据结构/业务/依赖）
- README 重写（原文件曾被 `\0` 字节损坏）

**更早**：无 VS 电脑全功能启动（better-sqlite3 预编译内置）、死代码清除（两轮，共删 30+ 项）、提示词管线统一重构、sqlite-vec 向量库升级。

---

## 三、未完成的事（接手后可继续的 backlog）

### 3.1 【未开始】设置功能优化建议报告

- 位置：`.trae/specs/settings-feature-optimization-report/`
- 状态（**[2026-10-23] 已核实并更正**）：`tasks.md` 中 **5 个顶层 Task 已全部勾选**，未勾的是 16 个 SubTask；
  且产出物齐全：`scans/` 下 7 份文件（agent-a~d 扫描报告 + cross-check + issue-list + review）、
  `设置功能优化建议报告.md`(75KB)、`checklist.md` 显示「审核 Agent 三项审核全部通过、数据溯源抽查 38 处无失实项」。
  → **结论：实质工作已完成**，只剩 SubTask 勾选框未同步。**无需重做**，若需要只需回填勾选状态。
  （原判断「全部未勾选、需确认是否已完成」是基于顶层 Task 行的误读，已更正。）
- 内容：配置数据模型审计、全系统配置消费地图、UI/稳定性/性能审计、跨模式能力对照，产出「现状基线 / 问题诊断 / 优化方案 / 新增建议 / 落地路径」五模块报告。
- 任务要求采用 **4 个扫描 Agent + 交叉比对 + 三轮审核（完整性/可行性/数据溯源，抽查≥15 处路径行号）**。
- 深层顽疾（重要，后续任何重构都会碰到）：
  - **配置生命周期**不清晰
  - **默认值三重散落**（UI 层 / 保存映射层 / 服务消费层，如 `max_tokens 10240`、`temperature 0.7`、`connection_timeout 120000`、`request_timeout 300000` 多处硬编码）
  - **配置传播时延**（哪些改完要重启才生效）
  - **持久化原子性**、**类型安全**、**双真相源**

### 3.2 其他已知技术债（散落在 CHANGELOG 与规范中）

- `agent/memory` 的 `MemoryStore.registerAdapter` **全仓无调用**，适配器桥接从未接线
- `webSearchTools.ts` 曾"声称已接线而实际未接线"，已在 2026-10-20 删除；worldbook 侧的 webSearch 走 `worldbookAuthoringService.ts` 自有实现
- `renderer/hooks/useSettingChanged.ts` 是**待接线**的新功能（非死代码）
- `renderer/utils/perfBaseline.ts` 为 dev-only 有意保留
- 启动日志中存在预存告警 `[agent-handlers] Learning services init failed (degrading: learning IPC returns empty)`
- `tsc --noEmit` 基线**294 条错误**（历史遗留，不是零基线；2026-12-16 为 372，v2.2.4 为 304，v2.3.0 修复部分类型契约后 294）；改动后判断标准是"零**新增**"
- 2026-12-16 起单元测试文件已全部删除（见 AGENTS.md §七），无 vitest/jest 可跑；验证只能依赖
  `tsc --noEmit`、构建检查与静态审查。

### 3.3 【2026-10-23 新增】Qwen 引擎两项未完成

- **【未定性·高优先级】角色卡「携带角色特征」显示 `0/0`**
  - 用户确认角色卡里有大量特征，但 `AssetGenerateModal` 的特征 Tag 与各分类均显示 `0/0`，
    且**两个不同角色都是 0/0**。
  - `0/0` 说明 `effectiveTraits`（= `editedTraits ?? characterTraits`）本身就是空数组，
    即 store 里 `characterTraits` 为空 —— 不是"有特征但都被禁用"（那会显示 `0/12`）。
  - 已加诊断日志：`[AssetGenerateModal] 开始加载角色特征` / `角色特征加载完成`（打印 store 内角色、
    特征条数、外观描述长度）/ `跳过特征加载（store 已是当前角色）`。
  - **待验证假设**：角色卡自带的 tag 与本应用的「角色特征」（`traits.json`）是**两套数据**，
    不会自动导入 → 若日志显示"条数 0"即为该原因，需要做导入功能而不是修加载逻辑。
  - 影响：这是所有「外观保真」问题的放大器 —— 特征为空时提示词里没有任何外观约束。
- **【未开始】Qwen 侧局部重绘（替代 SDXL 的 ADetailer）**
  - 症状：乳头「像融化」、嘴巴两侧不协调。根因是 **1024 全身上图时面部/乳头仅 3~5px，属分辨率物理限制**，
    提示词无法解决。
  - SDXL 靠 ADetailer 自动检测面部/手部区域放大重绘；**Qwen 路径目前没有任何局部重绘**。
  - 方向：参考图 + 局部 inpaint，或区域裁切后二次生成再拼接。属独立功能，需先出方案再动手。
- **【待清理】沙箱无法删除的临时文件**（需用户在真实终端删除）：
  - `src/renderer/components/Character/CharacterDialogueChat/__tests__/tmp-debug.test.ts`（`describe.skip` 桩）
  - `src/renderer/components/Character/CharacterDialogueChat/__tests__/tmp-nude-debug.test.ts`（`describe.skip` 桩）
  - `vitest.tmp-sandbox.config.ts`（沙箱内跑测试用；正式提交前应删除）

---

## 四、必须继承的踩坑清单（LEARNINGS 精华）

这些是花了很多轮才修好、**极易复发**的坑。改相关代码前务必先读。

### 4.1 中文正则陷阱（高危，已复发过一次）

- **中文正则的末字必须用 Unicode 码点核验**。肉眼/输入法会把形近字写错，导致正则**静默失配**。
  - 实例：`你正在扮演\s+(\S+)\s+这个故事` 的末字写错 → `{{char}}` 静默不替换、`{{user}}` 正常 → 现象是"一半替换一半残留"，极具迷惑性。
  - 修正方式：PowerShell `[System.IO.File]::ReadAllText` + 按码点精确替换（角 U+89D2 色 U+8272）。
- **改注释也可能引入回归**：编辑工具 `new_str` 里若包含含中文的正则行，末字会被输入端混淆，**把已修正的正则又改回错字**。改完必须复核。

### 4.2 提示词变量语义

- `{{char}}` / `{{user}}` 是**故意留给模型看到的字面通配符**；`{{char_name}}` / `{{user_name}}` 才是待替换变量。
- `replaceVariables` **绝不能把未声明的 `{{...}}` 清空**（曾导致"你正在扮演  这个角色"双空格）。
- `AIService.enrichSystemPrompt` 会在代码层**再 prepend 一次**引擎 system_prompt——排查"重复注入"时不能只看数据。

### 4.3 SSE 断连判断

- **不能用 `req.on('close')` 判断客户端断连**：`req` 在请求体读完约 2ms 就触发 close，会导致每一轮生成被立刻中止。
- 必须用 `res.on('close')` + `!res.writableEnded`。这是实测确认的。

### 4.4 运行时验证的前提

- `npm run electron:prod` 加载的是 `dist/main/*` **不是** `src/`。**改完必须 `npm run build`** 才有真实行为，否则测的是旧包。
- 验证生成类功能要看真实日志：`ai-service_<日期>.log`，确认 `status=200 / finish=stop / attempts=1`、尾部标签（`<<<STATE_UPDATE>>>`/`<<<SUGGESTED_OPTIONS>>>`/`<<<EXPRESSION>>>`）齐全、无 ERROR/WARN。

### 4.5 死代码判定（三轮踩坑后的最终方法）

- **必须用「从应用入口 BFS 可达性」**，不能用「文件名主干出现次数」（子串误判：`WorldBookListPage` 含 `WorldBookList`），也不能用单层「被谁 import」（只被已死桶文件引用的子模块会被误判为活跃）。
- **必须解析路径别名** `@/*`、`@main/*`、`@renderer/*`、`@shared/*`，否则别名 import 边被丢弃 → 大批活跃模块被误报为死代码（曾一次误报 15 项，其中 `src/shared/types/index.ts` 实际被 16 个活跃文件引用）。
- **必须核查字符串注册类动态引用**（`registerAdapter` / worker 入口 / tool registry）。
- **扫描语料必须覆盖全部文件类型**：`.ts/.tsx` 之外还有 `.bat/.sh/.ps1/.json/.mjs/.yml`。曾险些误删被 `start.bat:18`/`start.sh:23` 引用的 `.runtime/`。
- **脚本内跨分支共用的解析基准变量必须声明在函数作用域**，写在 `if` 块内会因块作用域失效。
- **删除后必须重跑一次扫描**（会出现"连带孤立"）。

### 4.6 提示词边界

- 「基于大纲写完整章节」必须带**显式章节边界禁令**，否则模型会把断章大纲"补全"成整书。

### 4.7 用户报障的根因可能不是真根因

- 实例：用户报"用了整书大纲"，实际根因是"提示词缺边界约束"。**先按用户假设排查，证伪后再定位**，不要直接否定用户的观察。

### 4.8 SDXL 角色一致性五坑（2026-10-30 真实 Forge 实测，全部已修）

1. **`/controlnet/control_types` 响应外包一层**：真实形态是 `{ "control_types": { "IP-Adapter": {...} } }`。
   直接当分类表解析 → 只会看到唯一键 `control_types` → 装了 SDXL 模型也永远判「缺失」→ 永远降级、IPA 永不生效。
   已兼容两种形态（有该键则解包）。
2. **`All` 聚合分类假阳性**：`All` 是所有模型的合集，会把 `ip-adapter-plus_sdxl_vit-h` 算进 ControlNet，
   造成"ControlNet 已就绪"的误判。已显式跳过 `key === 'all'`。
3. **兽人 / 拟人不可用 InsightFace 系**：InstantID / IP-Adapter FaceID / PuLID 依赖人脸检测，兽脸召回为 0，
   请求 200 但完全不起作用。只能走 IP-Adapter Plus（CLIP 图像嵌入，不依赖人脸）。
4. **SD1.5 条件模型绝不能挂到 SDXL**：本机 IP-Adapter 只有 `ip-adapter-plus_sd15`；
   缺 SDXL 模型时必须降级为「固定 seed + 特征 tag」，挂 SD1.5 单元只会报错或出废图。
5. **img2img 带 mask 必须显式传 `inpainting_fill = 1`**：Forge API 默认 `0`（fill），
   大面积/全白蒙版会输出 95% 近黑图（请求 200，极具迷惑性）。对照实验已确认；`inpaint_full_res` 与 `mask_blur` 不影响该结论。
   顺带：`alwayson_scripts` 必须**按键合并**，改造前的整体赋值会把 ADetailer 顶掉。

---

## 五、协作偏好（来自 AGENTS.md 与 LEARNINGS）

- **禁止自动启动子代理**；子代理耗 token 且用户看不见中间过程。仅当用户明确要求或输出必然超长时才用。
- **改完代码必须自己让它生效**：HMR 未生效或需重编译 → 自己终止进程并重启 dev server，**不要要求用户手动操作**。
- **完成后必须用运行时证据验证**（真实日志/截图/测试输出），拿不出就明说"未验证"。
- **删除/重构旧代码后同样必须做运行时验证**，不能以"编译通过"作为结论。
- 改动留痕：模块头部或关键点标注 `[YYYY-MM-DD]` 与原因；删除时在关联位置留痕。
- 提交纪律：改代码即升版本（`package.json` 单一真源）+ 同步 CHANGELOG；**commit 的 author/committer 必须都是 `a1299021@163.com`，禁止任何 AI 署名**（IDE 会注入 `GIT_COMMITTER_NAME=trae-solo-agent`，提交前必须显式覆盖并事后核验）。
- 提交信息风格：`feat:` / `fix:` / `chore:` / `docs:` / `refactor:` + 中文描述。

---

## 六、关键文档地图（按用途）

| 想知道什么 | 去哪看 |
|---|---|
| 规则与纪律 | `AGENTS.md`（项目根） |
| 每个版本改了什么、为什么 | `CHANGELOG.md`（带重点标记与验证记录） |
| 踩过的坑与方法论 | `.learnings/LEARNINGS.md`（按 LRN-日期-序号 编号） |
| 架构与技术真源（首选） | `docs/技术文档.md`（v2.8.5 全量重写：架构/模块/数据/IPC/LAN/构建） |
| 缺陷修复的详细证据 | `docs/FIX_RECORDS.md`（按 §章节编号引用，如 §7.158/§7.159） |
| 用户手册 | `docs/user-manual.md`（应用内「帮助」同源） |
| 提示词工程 | `docs/提示词工程.md` |
| 写作管线 API | `docs/writing-pipeline-api.md` |
| 安卓客户端 | `docs/android-client.md` |
| SDXL 角色一致性方案 | `docs/SDXL角色一致性方案.md` |
| 规格与任务分解 | `.trae/specs/<spec-name>/{spec.md,tasks.md}` |

**定位技巧**：CHANGELOG 的条目常直接引用 `docs/FIX_RECORDS.md §7.xx`，顺着编号能拿到完整证据链。这是本项目最有价值的检索路径。

---

## 七、接手后的推荐动作（按顺序）

1. **确认工作区那 26 个改动是什么**：`git -C G:\AI\creative-cafe diff --stat` 通读，评估是否能直接作为 v1.2.1 提交（CHANGELOG 已写好，说明作者认为已完成）。
2. **跑基线**：`npx tsc --noEmit`（记住当前错误数，作为"零新增"基准）、`npm test`。
3. **确认 v1.2.1 的验证是否真的做过**：CHANGELOG 声称"release APK + 模拟器逐屏截图 + 像素采样"——若无证据文件，按未验证对待。
4. **确认 `settings-feature-optimization-report` 的真实状态**：报告 75KB 已存在，判断是"已完成待勾选"还是"部分完成"。若已完成，至少在 `tasks.md` 里反映真实状态。
5. 之后再谈新功能。

---

## 八、环境与启动

- **Node ≥ 22**；`start.bat` 会自动下载便携 Node（`.runtime/`，**不可删**，被启动脚本引用）。
- 桌面开发：`npm run dev`（Vite，5174 端口）；生产验证必须先 `npm run build` 再 `npm run electron:prod`。
- 安卓：`android-client/`，`npx tsc --noEmit` + `npm test`（Jest）；release APK 与模拟器截图用于 UI 验证。
- 局域网 API：8787 端口（`src/main/services/lanApiServer/`）。
- 原生模块：`better-sqlite3` 需 `npm run rebuild:native`；仓库已内置预编译二进制，无 Visual Studio 的机器也能跑。

---

## 九、本文件的维护约定

- 当发生**版本发布、重大架构调整、新的高危踩坑**时更新本文件对应章节。
- 新增经验优先写入 `.learnings/LEARNINGS.md`（追加 LRN 条目），本文件只保留"接手必读"的精华。
- 规则类内容应写入 `AGENTS.md`，不要写在这里（避免两处规则冲突）。
